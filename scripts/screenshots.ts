// Rebuilds the README screenshots in docs/screenshots/.
//
//   npm run screenshots                  # every screenshot
//   npm run screenshots -- hero mobile   # only some of them (by name, see SHOTS)
//
// It builds the site, serves it locally and drives it in headless Chromium with
// Playwright. Each shot loads a game into localStorage (as if it had been played
// and saved), then plays the last moves with real mouse clicks.
//
// Everything the helpers show (evaluations, verdicts, threats, hints) comes from
// the real engine, and its analysis is reproducible in a fresh page. Only the
// opponent's replies are scripted, like the moves of the preloaded game: the
// opponent plays at a Skill Level below 20, which is random by design.
//
// The first time, install the browser with: npx playwright install chromium
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { Chess } from 'chess.js';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { build } from 'vite';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'docs/screenshots');

// ---- games ----------------------------------------------------------------------

type Verdict = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';
type Game = {
  /** Moves already played when the page opens. */
  moves: string[];
  /** Feedback verdicts already given, by ply (0-based). */
  verdicts?: Record<number, Verdict>;
  userColor: 'w' | 'b';
  /** Moves played during the shot: the user's, each followed by the opponent's reply. */
  then?: string[];
};

/** You play Black, and White threatens Qxf7#. */
const SCHOLAR: Game = { moves: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5'], userColor: 'b' };

/** A Ruy Lopez, White to play move 14. */
const RUY_13 = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Na5 Bc2 c5 d4 Qc7 Nbd2 cxd4 cxd4 Nc6'.split(' ');

/** The same game, White to play move 17. Ply 26 is 14. d5. */
const RUY_16 = {
  moves: [...RUY_13, 'd5', 'Nb8', 'Nf1', 'Bd7', 'Ng3', 'g6'],
  verdicts: { 26: 'good', 28: 'good', 30: 'good' } as Record<number, Verdict>,
  userColor: 'w' as const,
};

// ---- settings -----------------------------------------------------------------------

const BASE = {
  color: 'w', level: 5, control: false, controlNumbers: false, hanging: true, threats: true,
  safeMoves: true, evalBar: true, feedback: true, antiBlunder: false, strict: false, sound: false,
};
type Settings = typeof BASE;

// ---- shots --------------------------------------------------------------------------

type Ctx = { browser: Browser; url: string };
type Shot = { files: string[]; run: (c: Ctx) => Promise<void> };

const DESKTOP = { viewport: { width: 1360, height: 860 }, deviceScaleFactor: 2 };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

const SHOTS: Record<string, Shot> = {
  // Threats, then anti-blunder and safe moves in the same position.
  scholar: {
    files: ['threats.png', 'anti-blunder.png', 'safe-moves.png'],
    async run(c) {
      const settings = { ...BASE, color: 'b', level: 3, safeMoves: false, antiBlunder: true };
      await withPage(c, DESKTOP, SCHOLAR, settings, async (page) => {
        await waitForText(page, '#message', 'Threat:');
        await clearRestoreMessage(page);
        await shoot(page, 'threats.png');

        await move(page, 'g8', 'f6'); // 3... Nf6??, refused by anti-blunder
        await waitForText(page, '#message', 'would be a blunder');
        await toggle(page, 'threats');
        await page.hover('#message .why');
        await page.waitForTimeout(600); // tooltip fade-in
        await shoot(page, 'anti-blunder.png');

        await page.mouse.move(5, 5); // leave "Why?": hides the tooltip and its arrow
        await toggle(page, 'safeMoves');
        await click(page, 'd8');
        await page.mouse.move(5, 5);
        await page.waitForTimeout(300);
        await shoot(page, 'safe-moves.png');
      });
    },
  },

  control: {
    files: ['control.png'],
    async run(c) {
      const game: Game = { moves: RUY_13, userColor: 'w', then: ['d5', 'Nb8'] };
      await withPage(c, DESKTOP, game, { ...BASE, control: true, controlNumbers: true }, async (page) => {
        await play(page, game, 0);
        await settle(page);
        await shoot(page, 'control.png');
      });
    },
  },

  feedback: {
    files: ['feedback.png'],
    async run(c) {
      const game: Game = { ...RUY_16, then: ['Nxe5', 'dxe5'] };
      await withPage(c, DESKTOP, game, BASE, async (page) => {
        await play(page, game, 0);
        await settle(page);
        await shoot(page, 'feedback.png');
      });
    },
  },

  hints: {
    files: ['hint-piece.png', 'hint-move.png'],
    async run(c) {
      await withPage(c, DESKTOP, RUY_16, BASE, async (page) => {
        await page.click('#btn-hint');
        await waitForText(page, '#message', 'Hint: look at your');
        await page.mouse.move(5, 5);
        await shoot(page, 'hint-piece.png');
        await page.click('#btn-hint');
        await waitForText(page, '#message', "the engine's best move is");
        await page.mouse.move(5, 5);
        await shoot(page, 'hint-move.png');
      });
    },
  },

  // The hero shot, then the same game on a phone and the New game popover.
  hero: {
    files: ['hero.png', 'mobile.png', 'new-game.png'],
    async run(c) {
      const settings = { ...BASE, control: true };
      const game: Game = { ...RUY_16, then: ['Bh6', 'Rc8'] };
      let saved = '';
      await withPage(c, DESKTOP, game, settings, async (page) => {
        await play(page, game, 0);
        await waitForText(page, '#message', 'Threat:');
        await settle(page);
        await shoot(page, 'hero.png');
        saved = await page.evaluate(() => localStorage.getItem('chessgy.game') ?? '');
      });

      // Reopen the game exactly as the hero shot left it.
      const g = JSON.parse(saved) as { moves: string[]; meta: { verdict?: Verdict }[] };
      const after: Game = {
        moves: g.moves,
        verdicts: Object.fromEntries(g.meta.flatMap((m, i) => (m.verdict ? [[i, m.verdict]] : []))),
        userColor: 'w',
      };
      await withPage(c, PHONE, after, settings, async (page) => {
        await waitForText(page, '#message', 'Threat:');
        await clearRestoreMessage(page);
        await settle(page);
        await shoot(page, 'mobile.png');
      });
      await withPage(c, DESKTOP, after, settings, async (page) => {
        await page.click('.newgame');
        await page.waitForSelector('#pop-new:popover-open');
        await page.waitForTimeout(300);
        await page.locator('#pop-new').screenshot({ path: join(OUT, 'new-game.png') });
        console.log('  ✓ new-game.png');
      });
    },
  },
};

// ---- page helpers ----------------------------------------------------------------------

/** Opponent replies for `game.then`, keyed by the position (placement and side to move). */
function scriptedReplies(game: Game): Record<string, string> {
  const chess = new Chess();
  for (const san of game.moves) chess.move(san);
  const replies: Record<string, string> = {};
  (game.then ?? []).forEach((san, i) => {
    const key = chess.fen().split(' ').slice(0, 2).join(' ');
    const m = chess.move(san);
    if (i % 2 === 1) replies[key] = m.from + m.to + (m.promotion ?? '');
  });
  return replies;
}

/** Open the site with `game` and `settings` already saved, run `fn`, close the page. */
async function withPage<T>(
  c: Ctx, options: Parameters<Browser['newContext']>[0], game: Game, settings: Settings,
  fn: (page: Page) => Promise<T>,
): Promise<T> {
  const context: BrowserContext = await c.browser.newContext(options);
  try {
    const saved = {
      moves: game.moves,
      meta: game.moves.map((san, i) => ({ san, verdict: game.verdicts?.[i] })),
      userColor: game.userColor,
      result: null,
      assists: { hints: 0, takebacks: 0, saved: 0 },
    };
    await context.addInitScript(([g, s, replies]) => {
      // Seed storage once, before the app's first load; it saves over it afterwards.
      if (!sessionStorage.getItem('seeded')) {
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('chessgy.game', g);
        localStorage.setItem('chessgy.settings', s);
      }
      // Script the opponent: the engine worker that gets a Skill Level answers
      // with the listed reply in those positions. The analysis worker is untouched.
      const forced = JSON.parse(replies) as Record<string, string>;
      const Base = window.Worker;
      window.Worker = class extends Base {
        private opponent = false;
        private fen = '';
        postMessage(msg: unknown, ...rest: never[]) {
          if (typeof msg === 'string') {
            if (msg.startsWith('setoption name Skill Level')) this.opponent = true;
            if (msg.startsWith('position fen ')) this.fen = msg.slice(13).split(' ').slice(0, 2).join(' ');
            const reply = this.opponent && msg.startsWith('go') ? forced[this.fen] : undefined;
            if (reply) {
              setTimeout(() => this.onmessage?.(new MessageEvent('message', { data: `bestmove ${reply}` })), 50);
              return;
            }
          }
          super.postMessage(msg, ...rest);
        }
      };
    }, [JSON.stringify(saved), JSON.stringify(settings), JSON.stringify(scriptedReplies(game))] as const);
    const page = await context.newPage();
    await page.goto(c.url);
    await page.waitForFunction(() => !document.getElementById('loader'), null, { timeout: 60_000 });
    await waitForText(page, '#status', 'Your move');
    return await fn(page);
  } finally {
    await context.close();
  }
}

/** Centre of a square on screen, in page coordinates. */
async function squareXY(page: Page, sq: string): Promise<[number, number]> {
  return page.evaluate((sq) => {
    const el = document.querySelector('#board-wrap > *')!;
    const r = el.getBoundingClientRect();
    const flipped = el.classList.contains('flipped');
    const f = sq.charCodeAt(0) - 97, rk = Number(sq[1]) - 1;
    const col = flipped ? 7 - f : f, row = flipped ? rk : 7 - rk;
    return [r.left + ((col + 0.5) * r.width) / 8, r.top + ((row + 0.5) * r.height) / 8] as [number, number];
  }, sq);
}

async function click(page: Page, sq: string) {
  const [x, y] = await squareXY(page, sq);
  await page.mouse.click(x, y);
}

async function move(page: Page, from: string, to: string) {
  await click(page, from);
  await click(page, to);
}

/**
 * Play the user's move `game.then[i]` by clicking it, then wait until the
 * opponent has replied and the feedback on the move is shown.
 */
async function play(page: Page, game: Game, i: number) {
  const chess = new Chess();
  for (const san of [...game.moves, ...(game.then ?? []).slice(0, i)]) chess.move(san);
  const m = chess.move(game.then![i]);
  await move(page, m.from, m.to);
  await page.mouse.move(5, 5);
  const moveNo = `${Math.floor((game.moves.length + i) / 2) + 1}.`;
  await page.waitForFunction(
    ([n, plies]) => document.querySelector('#status')?.textContent === 'Your move' &&
      Boolean(document.querySelector('#message')?.textContent?.includes(n)) &&
      document.querySelectorAll('#moves .mv').length === plies,
    [moveNo, game.moves.length + i + 2] as const, { timeout: 60_000 },
  );
}

function waitForText(page: Page, selector: string, text: string, timeout = 60_000) {
  return page.waitForFunction(
    ([sel, t]) => Boolean(document.querySelector(sel)?.textContent?.includes(t)),
    [selector, text] as const, { timeout },
  );
}

async function toggle(page: Page, helper: string) {
  await page.click(`[data-toggle="${helper}"]`);
}

/** Drop the "Welcome back. Your game was restored." line, keeping any notes after it. */
async function clearRestoreMessage(page: Page) {
  await page.evaluate(() => {
    const m = document.querySelector('#message')!;
    for (const n of [...m.childNodes]) if (n.nodeType === Node.TEXT_NODE) n.remove();
  });
}

/** Give the background analysis time to update the evaluation bar and arrows. */
async function settle(page: Page) {
  await page.mouse.move(5, 5);
  await page.waitForTimeout(3000);
}

async function shoot(page: Page, file: string) {
  await page.waitForTimeout(500); // let CSS transitions (eval bar, arrows) finish
  await page.screenshot({ path: join(OUT, file) });
  // Print what the panel says, to check the README captions against.
  const msg = await page.evaluate(() => document.querySelector('#message')?.textContent?.trim() ?? '');
  console.log(`  ✓ ${file}${msg ? `  "${msg}"` : ''}`);
}

// ---- build and serve -------------------------------------------------------------------

const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.png': 'image/png',
};

function serve(dir: string): Promise<Server> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const file = join(dir, normalize(path.endsWith('/') ? `${path}index.html` : path));
    try {
      if (!file.startsWith(dir) || !statSync(file).isFile()) throw new Error();
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
      res.end(readFileSync(file));
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

/** Recompress the PNGs losslessly if ImageMagick is installed. */
function optimize(files: string[]) {
  for (const f of files) {
    const path = join(OUT, f);
    const r = spawnSync('magick', [path, '-strip', '-define', 'png:compression-level=9',
      '-define', 'png:compression-filter=5', path]);
    if (r.error) return console.log('ImageMagick not found: PNGs left uncompressed.');
  }
}

async function main() {
  const wanted = process.argv.slice(2);
  const unknown = wanted.filter((n) => !SHOTS[n]);
  if (unknown.length) {
    console.error(`Unknown shot(s): ${unknown.join(', ')}. Available: ${Object.keys(SHOTS).join(', ')}`);
    process.exit(1);
  }
  const names = wanted.length ? wanted : Object.keys(SHOTS);

  process.chdir(ROOT);
  const dist = mkdtempSync(join(tmpdir(), 'chessgy-shots-'));
  console.log('Building the site…');
  await build({ logLevel: 'warn', build: { outDir: dist, emptyOutDir: true } });
  const server = await serve(dist);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const browser = await chromium.launch();
  try {
    for (const name of names) {
      console.log(`${name}:`);
      await SHOTS[name].run({ browser, url });
      optimize(SHOTS[name].files);
    }
  } finally {
    await browser.close();
    server.close();
    rmSync(dist, { recursive: true, force: true });
  }
  console.log(`Done: ${OUT}`);
}

await main();
