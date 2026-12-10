// Promise-based wrapper around a Stockfish web worker speaking UCI.
// Searches run one at a time in submission order; each can be cancelled.

export type Score = { cp?: number; mate?: number };
export type Line = { multipv: number; depth: number; score: Score; pv: string[] };
export type SearchResult = { bestmove: string | null; lines: Line[]; cancelled: boolean };

export type SearchOptions = {
  multipv?: number;
  /** UCI options to set before this search, e.g. { 'Skill Level': 5 }. */
  options?: Record<string, string | number>;
};

export type Job = { promise: Promise<SearchResult>; cancel: () => void };

export class Engine {
  private worker: Worker;
  private listeners = new Set<(line: string) => void>();
  private queue: Promise<unknown>;
  /** Resolves once the engine has answered uciok and readyok. */
  readonly ready: Promise<void>;

  /** `wasmUrl` overrides where the worker fetches its wasm from. */
  constructor(url: string, wasmUrl?: string) {
    this.worker = new Worker(wasmUrl ? `${url}#${encodeURIComponent(wasmUrl)}` : url);
    this.worker.onmessage = (e) => {
      for (const l of [...this.listeners]) l(String(e.data));
    };
    this.ready = this.waitFor('uciok', 'uci').then(() => this.waitFor('readyok', 'isready')).then(() => {});
    this.queue = this.ready;
  }

  private send(cmd: string) {
    this.worker.postMessage(cmd);
  }

  private waitFor(prefix: string, cmd: string): Promise<string> {
    return new Promise((resolve) => {
      const l = (line: string) => {
        if (!line.startsWith(prefix)) return;
        this.listeners.delete(l);
        resolve(line);
      };
      this.listeners.add(l);
      this.send(cmd);
    });
  }

  /** Clear hash and history, for a new game. */
  newGame() {
    this.queue = this.queue.then(() => {
      this.send('ucinewgame');
      return this.waitFor('readyok', 'isready');
    });
  }

  /** Search `fen` with a UCI go command, e.g. "go depth 16". */
  search(fen: string, go: string, opts: SearchOptions = {}): Job {
    let cancelled = false;
    let running = false;
    const promise = (this.queue = this.queue.then(async (): Promise<SearchResult> => {
      if (cancelled) return { bestmove: null, lines: [], cancelled: true };
      running = true;
      const options = { MultiPV: opts.multipv ?? 1, ...opts.options };
      for (const [k, v] of Object.entries(options)) this.send(`setoption name ${k} value ${v}`);
      await this.waitFor('readyok', 'isready');
      if (cancelled) return { bestmove: null, lines: [], cancelled: true };

      const lines = new Map<number, Line>();
      return new Promise<SearchResult>((resolve) => {
        const l = (line: string) => {
          if (line.startsWith('info ')) {
            const info = parseInfo(line);
            if (info) lines.set(info.multipv, info);
          } else if (line.startsWith('bestmove')) {
            this.listeners.delete(l);
            const mv = line.split(' ')[1];
            resolve({
              bestmove: mv && mv !== '(none)' ? mv : null,
              lines: [...lines.values()].sort((a, b) => a.multipv - b.multipv),
              cancelled,
            });
          }
        };
        this.listeners.add(l);
        this.send(`position fen ${fen}`);
        this.send(go);
      });
    })) as Promise<SearchResult>;
    return {
      promise,
      cancel: () => {
        if (cancelled) return;
        cancelled = true;
        if (running) this.send('stop');
      },
    };
  }
}

function parseInfo(line: string): Line | null {
  const t = line.split(' ');
  let depth = 0, multipv = 1;
  let score: Score | null = null;
  let pv: string[] = [];
  for (let i = 1; i < t.length; i++) {
    switch (t[i]) {
      case 'depth': depth = +t[++i]; break;
      case 'multipv': multipv = +t[++i]; break;
      case 'score':
        score = t[i + 1] === 'cp' ? { cp: +t[i + 2] } : { mate: +t[i + 2] };
        i += 2;
        break;
      case 'pv': pv = t.slice(i + 1); i = t.length; break;
    }
  }
  if (!score) return null;
  if (!pv.length && score.mate !== 0) return null;
  return { multipv, depth, score, pv };
}

/** Score as centipawns for the side to move, mates mapped to large values. */
export function toCp(s: Score): number {
  if (s.mate !== undefined) return s.mate > 0 ? 10000 - s.mate * 10 : s.mate === 0 ? -10000 : -10000 - s.mate * 10;
  return s.cp ?? 0;
}

/** Winning chance in percent (0-100) for the side whose eval this is. */
export function winPct(cp: number): number {
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function formatScore(s: Score): string {
  if (s.mate !== undefined) return s.mate === 0 ? '#' : `#${s.mate}`;
  const v = (s.cp ?? 0) / 100;
  return (v > 0 ? '+' : '') + v.toFixed(1);
}
