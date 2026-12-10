import './style.css';
import { Chess, type Color, type Move } from 'chess.js';
import { ASSET, BoardView, type Arrow, type Dest, type Mark } from './board.ts';
import { boardFromChess, controlMap, hangingPieces, safetyMap, sqName } from './attacks.ts';
import { Engine, formatScore, toCp, winPct, type Job, type SearchResult } from './engine.ts';
import {
  PIECE_NAMES, VERDICT_GLYPH, materialDiff, moveSafety, nullMoveFen, premoveDests, sanOf, uciToMove, verdictFor,
  type Verdict,
} from './helpers.ts';
import { preload, waitForEngines } from './loader.ts';
import { play as playSound, playMove, setSoundEnabled, unlockAudio } from './sound.ts';

// ---- configuration ----------------------------------------------------------

const ENGINE_URL = `${import.meta.env.BASE_URL}engine/stockfish-19-lite-single.js`;
const ANALYSIS_DEPTH = 16;
const THREAT_DEPTH = 12;
const THREAT_MIN_GAIN = 150; // centipawns gained by the opponent if we passed

/** Opponent strength. `random` is the chance of playing a random legal move. */
const LEVELS = [
  { skill: 0, depth: 1, time: 50, random: 0.3 },
  { skill: 1, depth: 1, time: 80, random: 0.12 },
  { skill: 3, depth: 2, time: 120, random: 0.04 },
  { skill: 6, depth: 4, time: 200, random: 0 },
  { skill: 9, depth: 6, time: 350, random: 0 },
  { skill: 12, depth: 8, time: 500, random: 0 },
  { skill: 16, depth: 11, time: 900, random: 0 },
  { skill: 20, depth: 18, time: 2000, random: 0 },
];

type Settings = {
  color: 'w' | 'b' | 'random';
  level: number;
  control: boolean;
  controlNumbers: boolean;
  hanging: boolean;
  threats: boolean;
  safeMoves: boolean;
  evalBar: boolean;
  feedback: boolean;
  antiBlunder: boolean;
  strict: boolean;
  sound: boolean;
};

const DEFAULTS: Settings = {
  color: 'w', level: 3, control: true, controlNumbers: false, hanging: true, threats: true,
  safeMoves: false, evalBar: false, feedback: true, antiBlunder: true, strict: false,
  sound: true,
};

type PlyMeta = { san: string; verdict?: Verdict };
type Assists = { hints: number; takebacks: number; saved: number };
type SavedGame = { moves: string[]; meta: PlyMeta[]; userColor: Color; result: string | null; assists: Assists };

// ---- state --------------------------------------------------------------------

// Bump when the helper defaults change, so returning players get the new defaults once.
const SETTINGS_VERSION = 3;
const stored = loadJSON<Partial<Settings> & { v?: number }>('chessgy.settings', {});
const settings: Settings = { ...DEFAULTS, ...stored };
if (stored.v !== SETTINGS_VERSION) {
  for (const key of ['control', 'hanging', 'threats', 'safeMoves', 'evalBar', 'feedback', 'antiBlunder'] as const) {
    settings[key] = DEFAULTS[key];
  }
}
// Older versions stored anti-blunder as 'off' | 'warn' | 'block'.
settings.antiBlunder = settings.antiBlunder === true || (settings.antiBlunder as unknown) === 'warn' || (settings.antiBlunder as unknown) === 'block';
const chess = new Chess();
setSoundEnabled(settings.sound);
unlockAudio();
let userColor: Color = 'w';
let meta: PlyMeta[] = [];
let result: string | null = null; // set on resignation; other endings come from chess.js
let assists: Assists = { hints: 0, takebacks: 0, saved: 0 };

let epoch = 0; // bumped on every position change so stale async results are dropped
let busy = false; // a move is being checked by anti-blunder
let hintStage = 0;
let threat: Arrow | null = null;
let refutation: Arrow | null = null;
let currentEval: { fen: string; result: SearchResult } | null = null;
/** Number of plies shown while browsing the history; null follows the live game. */
let viewPly: number | null = null;
/** A move queued during the engine's turn, played as soon as it is legal. */
let premove: [string, string] | null = null;

// Download the wasm and pieces once, behind the loading screen, then hand the
// downloaded wasm to both engine workers.
const wasmUrl = await preload(
  ENGINE_URL.replace(/\.js$/, '.wasm'),
  ['w', 'b'].flatMap((color) => [...'pnbrqk'].map((type) => ASSET({ color, type }))),
);
const player = new Engine(ENGINE_URL, wasmUrl);
const analyst = new Engine(ENGINE_URL, wasmUrl);
void waitForEngines([player.ready, analyst.ready]);
/** Recent full-strength analyses by FEN, shared by the helpers. */
const analyses = new Map<string, Job>();
let threatJob: Job | null = null;
let opponentJob: Job | null = null;

// ---- DOM ------------------------------------------------------------------------

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

const board = new BoardView($('#board-wrap'), {
  dests: (from) => dests(from),
  onMove: (from, to) => {
    if (isUserTurn()) void userMove(from, to);
    else setPremove([from, to]);
  },
  // Picking up a piece, or clicking away, drops a queued premove.
  onSelect: () => setPremove(null),
});

function setPremove(m: [string, string] | null) {
  if (!m && !premove) return;
  premove = m;
  board.setPremove(m);
}

// ---- persistence ----------------------------------------------------------------

function loadJSON<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

function save() {
  localStorage.setItem('chessgy.settings', JSON.stringify({ ...settings, v: SETTINGS_VERSION }));
  const g: SavedGame = { moves: chess.history(), meta, userColor, result, assists };
  localStorage.setItem('chessgy.game', JSON.stringify(g));
}

function restore(): boolean {
  const g = loadJSON<SavedGame | null>('chessgy.game', null);
  if (!g || !Array.isArray(g.moves)) return false;
  try {
    for (const san of g.moves) chess.move(san);
  } catch {
    chess.reset();
    return false;
  }
  meta = g.meta?.length === g.moves.length ? g.meta : g.moves.map((san) => ({ san }));
  userColor = g.userColor === 'b' ? 'b' : 'w';
  result = g.result ?? null;
  assists = { hints: 0, takebacks: 0, saved: 0, ...(g.assists as Partial<Assists>) };
  return true;
}

// ---- game helpers -----------------------------------------------------------------

const isUserTurn = () => chess.turn() === userColor;
const gameOver = () => result !== null || chess.isGameOver();

/** The position on screen: the live game, or a past one while browsing. */
function shown(): Chess {
  if (viewPly === null) return chess;
  const c = new Chess();
  for (const san of chess.history().slice(0, viewPly)) c.move(san);
  return c;
}

function lastMove(pos: Chess): [string, string] | null {
  const h = pos.history({ verbose: true });
  const m = h[h.length - 1];
  return m ? [m.from, m.to] : null;
}

function checkSquare(pos: Chess): string | null {
  if (!pos.inCheck()) return null;
  const b = boardFromChess(pos);
  const i = b.findIndex((p) => p?.type === 'k' && p.color === pos.turn());
  return i >= 0 ? sqName(i) : null;
}

function gameResultText(): string | null {
  if (result) return result;
  if (chess.isCheckmate()) return chess.turn() === userColor ? 'Checkmate. You lost.' : 'Checkmate. You won!';
  if (chess.isStalemate()) return 'Draw by stalemate.';
  if (chess.isThreefoldRepetition()) return 'Draw by threefold repetition.';
  if (chess.isInsufficientMaterial()) return 'Draw by insufficient material.';
  if (chess.isDraw()) return 'Draw by the fifty-move rule.';
  return null;
}

/** Shared analysis of a position at full strength; reused by several helpers. */
function analyse(fen: string): Promise<SearchResult> {
  const cached = analyses.get(fen);
  if (cached) return cached.promise;
  const job = analyst.search(fen, `go depth ${ANALYSIS_DEPTH}`);
  analyses.set(fen, job);
  if (analyses.size > 16) analyses.delete(analyses.keys().next().value!);
  return job.promise;
}

// ---- rendering --------------------------------------------------------------------

function render(animate = false) {
  const pos = shown();
  board.setPosition(boardFromChess(pos), lastMove(pos), checkSquare(pos), animate);
  renderHelpers(pos);
  renderMaterial(pos);
  renderMoves();
  renderStatus();
  renderEval();
  renderControls();
}

function renderHelpers(pos = shown()) {
  const live = viewPly === null;
  const b = boardFromChess(pos);
  if (settings.control) {
    const counts = controlMap(b);
    board.setControl(counts, safetyMap(b, userColor, counts), settings.controlNumbers, userColor);
  } else board.setControl(null);

  const marks: Mark[] = [];
  if (settings.hanging && !(live ? gameOver() : pos.isGameOver()))
    for (const h of hangingPieces(b))
      marks.push({ sq: sqName(h.sq), kind: h.color === userColor ? 'hang-own' : 'hang-opp' });
  if (live && hintMark) marks.push({ sq: hintMark, kind: 'hint' });
  board.setMarks(marks);

  const arrows: Arrow[] = [];
  if (live) {
    if (settings.threats && threat && isUserTurn()) arrows.push(threat);
    if (refutation) arrows.push(refutation);
    if (hintArrow) arrows.push(hintArrow);
  }
  board.setArrows(arrows);
}
let hintMark: string | null = null;
let hintArrow: Arrow | null = null;

/** Pieces each side is up, and by how much, beside its end of the board. */
function renderMaterial(pos = shown()) {
  const diff = materialDiff(pos);
  const bottom = board.getOrientation();
  for (const [id, color] of [['#mat-top', bottom === 'w' ? 'b' : 'w'], ['#mat-bottom', bottom]] as const) {
    const el = $(id);
    el.textContent = '';
    const { pieces, score } = diff[color];
    let group: HTMLElement | null = null;
    pieces.forEach((t, i) => {
      if (t !== pieces[i - 1]) {
        group = document.createElement('span');
        group.className = 'mat-group';
        el.append(group);
      }
      const img = document.createElement('img');
      img.src = ASSET({ type: t, color: 'w' });
      img.alt = PIECE_NAMES[t];
      group!.append(img);
    });
    if (score) {
      const s = document.createElement('span');
      s.className = 'mat-score';
      s.textContent = `+${score}`;
      el.append(s);
    }
  }
}

function renderMoves() {
  const ol = $('#moves');
  ol.textContent = '';
  const cur = (viewPly ?? meta.length) - 1;
  let curEl: HTMLElement | null = null;
  for (let i = 0; i < meta.length; i += 2) {
    const li = document.createElement('li');
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = `${i / 2 + 1}.`;
    li.append(num);
    for (const [j, m] of meta.slice(i, i + 2).entries()) {
      const s = document.createElement('span');
      s.className = `mv ${m.verdict ?? ''}`;
      s.dataset.ply = String(i + j + 1);
      if (i + j === cur) {
        s.classList.add('cur');
        curEl = s;
      }
      s.textContent = m.san;
      if (m.verdict && VERDICT_GLYPH[m.verdict]) {
        const g = document.createElement('sup');
        g.textContent = VERDICT_GLYPH[m.verdict];
        s.append(g);
      }
      li.append(s);
    }
    ol.append(li);
  }
  // On phones the list is a horizontal strip; keep the current move in view on either axis.
  if (viewPly === null) {
    ol.scrollTop = ol.scrollHeight;
    ol.scrollLeft = ol.scrollWidth;
  } else if (curEl) {
    const top = curEl.offsetTop - ol.offsetTop;
    if (top < ol.scrollTop || top + curEl.offsetHeight > ol.scrollTop + ol.clientHeight)
      ol.scrollTop = top - ol.clientHeight / 2;
    const left = curEl.offsetLeft - ol.offsetLeft;
    if (left < ol.scrollLeft || left + curEl.offsetWidth > ol.scrollLeft + ol.clientWidth)
      ol.scrollLeft = left - ol.clientWidth / 2;
  }
  const n = meta.length, at = viewPly ?? n;
  ($('#nav-first') as HTMLButtonElement).disabled = ($('#nav-prev') as HTMLButtonElement).disabled = at === 0;
  ($('#nav-next') as HTMLButtonElement).disabled = ($('#nav-last') as HTMLButtonElement).disabled = at === n;
  $('#nav-last').classList.toggle('behind', at < n);
}

/** Show the position after `ply` half-moves; the last one returns to the live game. */
function goTo(ply: number) {
  const n = meta.length;
  const from = viewPly ?? n;
  const to = Math.max(0, Math.min(n, ply));
  if (to === from) return;
  viewPly = to === n ? null : to;
  if (viewPly !== null) setPremove(null);
  board.deselect();
  render(to === from + 1);
  if (to === from + 1) playMove(chess.history({ verbose: true })[to - 1]);
  else if (to === from - 1) playSound('move');
}

function renderStatus() {
  const el = $('#status');
  const over = gameResultText();
  if (over) el.textContent = over;
  else if (busy) el.textContent = 'Checking your move…';
  else if (isUserTurn()) el.textContent = chess.inCheck() ? 'Your move: you are in check!' : 'Your move';
  else el.textContent = 'Engine is thinking…';
  el.className = `status ${over ? 'over' : isUserTurn() ? 'you' : 'them'}`;
  $('#assists').textContent =
    `Hints ${assists.hints} · Takebacks ${assists.takebacks} · Blunders stopped ${assists.saved}`;
}

function renderEval() {
  const bar = $('#evalbar');
  bar.classList.toggle('hidden', !settings.evalBar);
  bar.classList.toggle('flipped', board.getOrientation() === 'b');
  if (!currentEval || currentEval.fen !== chess.fen()) return;
  const line = currentEval.result.lines[0];
  if (!line) return;
  const sign = chess.turn() === 'w' ? 1 : -1;
  const whiteCp = sign * toCp(line.score);
  const whiteScore = line.score.mate !== undefined ? { mate: sign * line.score.mate } : { cp: sign * (line.score.cp ?? 0) };
  if (chess.isCheckmate()) whiteScore.mate = 0;
  bar.style.setProperty('--white', `${winPct(whiteCp)}%`);
  const blackAhead = whiteScore.mate !== undefined ? whiteScore.mate < 0 || (whiteScore.mate === 0 && chess.turn() === 'w') : whiteCp < 0;
  bar.classList.toggle('black-ahead', blackAhead);
  $('#evalbar .evaltext').textContent = formatScore(whiteScore).replace('#-', '#');
}

function renderControls() {
  document.querySelectorAll<HTMLInputElement>('input[data-setting]').forEach((el) => {
    el.checked = Boolean(settings[el.dataset.setting as keyof Settings]);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-seg]').forEach((el) => {
    const key = el.dataset.seg as keyof Settings;
    el.classList.toggle('active', String(settings[key]) === el.dataset.value);
  });
  ($('#control-numbers-row') as HTMLElement).classList.toggle('disabled', !settings.control);
  ($('#strict-row') as HTMLElement).classList.toggle('disabled', !settings.antiBlunder);
  document.querySelectorAll<HTMLButtonElement>('[data-toggle]').forEach((el) => {
    const key = el.dataset.toggle as keyof Settings;
    const on = Boolean(settings[key]);
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', String(on));
  });
  const userMoved = chess.history({ verbose: true }).some((m) => m.color === userColor);
  ($('#btn-takeback') as HTMLButtonElement).disabled = busy || !userMoved;
  ($('#btn-hint') as HTMLButtonElement).disabled = busy || gameOver() || !isUserTurn();
  ($('#btn-resign') as HTMLButtonElement).disabled = gameOver() || chess.history().length < 2;
}

function setMessage(html: string, kind: 'info' | 'good' | 'warn' | 'bad' = 'info') {
  const el = $('#message');
  el.className = `message ${kind}`;
  el.innerHTML = html;
}

// ---- user moves ---------------------------------------------------------------------

function dests(from: string): Dest[] {
  if (viewPly !== null || busy || gameOver()) return [];
  if (!isUserTurn()) {
    if (chess.get(from as Move['from'])?.color !== userColor) return [];
    return premoveDests(chess, from).map((sq) => ({ sq, premove: true }));
  }
  const moves = chess.moves({ square: from as Move['from'], verbose: true });
  const seen = new Map<string, Dest>();
  const fen = chess.fen();
  for (const m of moves) {
    if (seen.has(m.to) || (m.promotion && m.promotion !== 'q')) continue;
    seen.set(m.to, { sq: m.to, safety: settings.safeMoves ? moveSafety(fen, m) : undefined });
  }
  return [...seen.values()];
}

type MoveEval = { verdict: Verdict; drop: number; bestSan: string; replyUci?: string; why: string };

/** Compare a candidate move with the engine's best move in the same position. */
async function evaluateMove(fen: string, uci: string): Promise<MoveEval | null> {
  const best = await analyse(fen);
  const bestLine = best.lines[0];
  if (!best.bestmove || !bestLine) return null;
  const bestSan = sanOf(fen, best.bestmove);
  if (uci === best.bestmove) return { verdict: 'best', drop: 0, bestSan, replyUci: bestLine.pv[1], why: '' };

  const r = await analyst.search(fen, `go depth ${ANALYSIS_DEPTH} searchmoves ${uci}`).promise;
  const line = r.lines[0];
  if (!line) return null;
  const bestCp = toCp(bestLine.score), moveCp = toCp(line.score);
  const drop = Math.max(0, winPct(bestCp) - winPct(moveCp));

  let why: string;
  const afterFen = (() => { const c = new Chess(fen); c.move(uciToMove(uci)); return c.fen(); })();
  const reply = line.pv[1] ? sanOf(afterFen, line.pv[1]) : null;
  if (line.score.mate !== undefined && line.score.mate < 0) why = `it allows mate in ${-line.score.mate}`;
  else if (bestLine.score.mate !== undefined && bestLine.score.mate > 0) why = 'it misses a forced mate';
  else why = `the evaluation goes from ${formatScore(bestLine.score)} to ${formatScore(line.score)}`;
  if (reply) why += `. Watch out for <b>${reply}</b>`;
  return { verdict: verdictFor(drop, false), drop, bestSan, replyUci: line.pv[1], why };
}

const VERDICT_TEXT: Record<Verdict, string> = {
  best: 'Best move!', good: 'Good move.', inaccuracy: 'Inaccuracy.', mistake: 'Mistake.', blunder: 'Blunder!',
};
const VERDICT_KIND: Record<Verdict, 'good' | 'info' | 'warn' | 'bad'> = {
  best: 'good', good: 'good', inaccuracy: 'info', mistake: 'warn', blunder: 'bad',
};

function feedbackMessage(ply: number, ev: MoveEval) {
  const san = meta[ply]?.san ?? '';
  const num = `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'}`;
  let text = `<b>${num} ${san}</b>: ${VERDICT_TEXT[ev.verdict]}`;
  if (ev.verdict !== 'best' && ev.verdict !== 'good') text += ` Best was <b>${ev.bestSan}</b>.`;
  setMessage(text, VERDICT_KIND[ev.verdict]);
}

/** Say the move was stopped; the reason and the refuting reply show only on hovering "Why?". */
function blockedMessage(san: string, ev: MoveEval) {
  const label = ev.verdict === 'blunder' ? 'a blunder' : 'a mistake';
  setMessage(
    `<b>${san}</b> would be ${label}. Try another move. ` +
      `<span class="why" tabindex="0">Why?<span class="tip" role="tooltip">${ev.why[0].toUpperCase()}${ev.why.slice(1)}.</span></span>`,
    'bad',
  );
  const why = $('#message .why') as HTMLElement;
  const arrow: Arrow | null = ev.replyUci
    ? { from: ev.replyUci.slice(0, 2), to: ev.replyUci.slice(2, 4), kind: 'refute' }
    : null;
  const show = (on: boolean) => {
    if (!arrow || !why.isConnected) return;
    refutation = on ? arrow : null;
    renderHelpers();
  };
  why.addEventListener('mouseenter', () => show(true));
  why.addEventListener('mouseleave', () => show(false));
  why.addEventListener('focus', () => show(true));
  why.addEventListener('blur', () => show(false));
}

/** Play the user's move; `promotion` skips the picker (premoves promote to a queen). */
async function userMove(from: string, to: string, promotion?: string) {
  const candidates = chess.moves({ square: from as Move['from'], verbose: true }).filter((m) => m.to === to);
  if (!candidates.length || busy) return render();
  let move = candidates[0];
  if (move.promotion) {
    const piece = promotion ?? await board.askPromotion(userColor, to);
    if (!piece) return render();
    move = candidates.find((m) => m.promotion === piece) ?? move;
  }
  const uci = move.from + move.to + (move.promotion ?? '');
  const fenBefore = chess.fen();
  const myEpoch = epoch;
  refutation = null;
  hintMark = null;
  hintArrow = null;
  threatJob?.cancel();

  if (settings.antiBlunder) {
    busy = true;
    renderStatus();
    renderControls();
    const ev = await evaluateMove(fenBefore, uci);
    if (epoch !== myEpoch) return;
    const limit = settings.strict ? 20 : 30;
    if (ev && ev.drop >= limit) {
      busy = false;
      assists.saved++;
      blockedMessage(move.san, ev);
      playSound('warn');
      save();
      return render();
    }
    busy = false;
    commitUserMove(move, ev);
  } else {
    commitUserMove(move, null);
    if (settings.feedback) {
      const ply = meta.length - 1;
      const e = epoch;
      void evaluateMove(fenBefore, uci).then((ev) => {
        if (!ev || !meta[ply] || meta[ply].san !== move.san || epoch < e) return;
        meta[ply].verdict = ev.verdict;
        save();
        renderMoves();
        if (epoch === e || epoch === e + 1) feedbackMessage(ply, ev);
      });
    }
  }
}

function commitUserMove(move: Move, ev: MoveEval | null) {
  playMove(chess.move({ from: move.from, to: move.to, promotion: move.promotion }));
  meta.push({ san: move.san, verdict: settings.feedback && ev ? ev.verdict : undefined });
  if (settings.feedback && ev) feedbackMessage(meta.length - 1, ev);
  else if (!settings.feedback) setMessage('');
  positionChanged(false);
}

// ---- turn flow ------------------------------------------------------------------------

function positionChanged(animate: boolean) {
  epoch++;
  hintStage = 0;
  hintMark = null;
  hintArrow = null;
  threat = null;
  threatJob?.cancel();
  save();
  render(animate && viewPly === null);

  const fen = chess.fen();
  if (gameOver()) {
    setPremove(null);
    const text = gameResultText();
    if (text) setMessage(text, chess.isCheckmate() && chess.turn() !== userColor ? 'good' : 'info');
    const won = chess.isCheckmate() && chess.turn() !== userColor;
    const lost = result !== null || chess.isCheckmate();
    setTimeout(() => playSound(won ? 'win' : lost ? 'lose' : 'draw'), 180);
    return;
  }
  void analyse(fen).then((r) => {
    if (r.cancelled || chess.fen() !== fen) return;
    currentEval = { fen, result: r };
    renderEval();
  });
  if (!isUserTurn()) void engineMove();
  else if (!playPremove()) void findThreat();
}

/** Play the queued premove if it is legal now, or drop it. */
function playPremove(): boolean {
  const p = premove;
  setPremove(null);
  if (!p || !chess.moves({ square: p[0] as Move['from'], verbose: true }).some((m) => m.to === p[1])) return false;
  void userMove(p[0], p[1], 'q');
  return true;
}

async function engineMove() {
  const e = epoch;
  const fen = chess.fen();
  const lvl = LEVELS[settings.level - 1] ?? LEVELS[2];
  const started = performance.now();
  let uci: string | null;
  if (Math.random() < lvl.random) {
    const moves = chess.moves({ verbose: true });
    const m = moves[Math.floor(Math.random() * moves.length)];
    uci = m.from + m.to + (m.promotion ?? '');
  } else {
    opponentJob = player.search(fen, `go depth ${lvl.depth} movetime ${lvl.time}`, {
      options: { 'Skill Level': lvl.skill },
    });
    const r = await opponentJob.promise;
    if (r.cancelled) return;
    uci = r.bestmove;
  }
  const wait = 450 - (performance.now() - started);
  if (wait > 0) await new Promise((res) => setTimeout(res, wait));
  if (epoch !== e || !uci) return;
  const m = chess.move(uciToMove(uci));
  playMove(m);
  meta.push({ san: m.san });
  positionChanged(true);
}

/** "What would the opponent play if it were their move again?" */
async function findThreat() {
  if (!settings.threats || chess.inCheck() || !isUserTurn() || gameOver()) return;
  const e = epoch;
  const fen = chess.fen();
  const cur = await analyse(fen);
  if (epoch !== e || cur.cancelled || !cur.lines[0]) return;
  threatJob = analyst.search(nullMoveFen(fen), `go depth ${THREAT_DEPTH}`);
  const r = await threatJob.promise;
  if (epoch !== e || r.cancelled || !r.bestmove || !r.lines[0]) return;
  const score = r.lines[0].score;
  const gain = toCp(score) + toCp(cur.lines[0].score);
  const isMate = score.mate !== undefined && score.mate > 0;
  if (!isMate && gain < THREAT_MIN_GAIN) return;
  threat = { from: r.bestmove.slice(0, 2), to: r.bestmove.slice(2, 4), kind: 'threat' };
  renderHelpers();
  const san = sanOf(nullMoveFen(fen), r.bestmove);
  if (!busy)
    appendNote(`⚠ Threat: your opponent wants to play <b>${san}</b>${isMate ? ` (mate in ${score.mate})` : ''}.`);
}

function appendNote(html: string) {
  const el = $('#message');
  const note = document.createElement('div');
  note.className = 'note';
  note.innerHTML = html;
  el.append(note);
}

// ---- actions --------------------------------------------------------------------------

function newGame() {
  epoch++;
  opponentJob?.cancel();
  threatJob?.cancel();
  for (const job of analyses.values()) job.cancel();
  analyses.clear();
  currentEval = null;
  busy = false;
  viewPly = null;
  setPremove(null);
  chess.reset();
  meta = [];
  result = null;
  refutation = null;
  assists = { hints: 0, takebacks: 0, saved: 0 };
  userColor = settings.color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : settings.color;
  board.setOrientation(userColor);
  player.newGame();
  analyst.newGame();
  setMessage(userColor === 'w' ? 'You play White. Good luck!' : 'You play Black. Good luck!');
  playSound('start');
  positionChanged(false);
}

function takeback() {
  if (busy || !chess.history({ verbose: true }).some((m) => m.color === userColor)) return;
  opponentJob?.cancel();
  setPremove(null);
  result = null;
  viewPly = null;
  do {
    chess.undo();
    meta.pop();
  } while (chess.history().length && !isUserTurn());
  assists.takebacks++;
  refutation = null;
  setMessage('Move taken back.');
  playSound('move');
  positionChanged(false);
}

async function hint() {
  if (busy || gameOver() || !isUserTurn()) return;
  const e = epoch;
  const fen = chess.fen();
  const r = await analyse(fen);
  if (epoch !== e || !r.bestmove) return;
  const from = r.bestmove.slice(0, 2), to = r.bestmove.slice(2, 4);
  hintStage = Math.min(hintStage + 1, 2);
  assists.hints++;
  if (hintStage === 1) {
    const piece = chess.get(from as Move['from']);
    hintMark = from;
    setMessage(`Hint: look at your <b>${PIECE_NAMES[piece?.type ?? 'p']}</b> on <b>${from}</b>. Press Hint again to see the move.`);
  } else {
    hintMark = null;
    hintArrow = { from, to, kind: 'hint' };
    setMessage(`Hint: the engine's best move is <b>${sanOf(fen, r.bestmove)}</b>.`);
  }
  save();
  renderHelpers();
  renderStatus();
}

function resign() {
  if (gameOver()) return;
  opponentJob?.cancel();
  setPremove(null);
  result = 'You resigned.';
  positionChanged(false);
}

async function copyPgn() {
  const c = new Chess();
  for (const m of chess.history()) c.move(m);
  c.setHeader('Event', 'Casual game');
  c.setHeader('Site', 'chessgy');
  c.setHeader('Date', new Date().toISOString().slice(0, 10).replace(/-/g, '.'));
  c.setHeader('White', userColor === 'w' ? 'You' : `Stockfish level ${settings.level}`);
  c.setHeader('Black', userColor === 'b' ? 'You' : `Stockfish level ${settings.level}`);
  try {
    await navigator.clipboard.writeText(c.pgn());
    setMessage('PGN copied to the clipboard.', 'good');
  } catch {
    setMessage(`<pre class="pgn">${c.pgn()}</pre>`);
  }
}

// ---- wiring --------------------------------------------------------------------------

function settingChanged(key: keyof Settings) {
  save();
  renderControls();
  renderHelpers();
  if (key === 'evalBar') renderEval();
  if (key === 'threats' && settings.threats) void findThreat();
  if (key === 'safeMoves') board.deselect();
  if (key === 'sound') {
    setSoundEnabled(settings.sound);
    playSound('move');
  }
}

document.querySelectorAll<HTMLInputElement>('input[data-setting]').forEach((el) => {
  el.addEventListener('change', () => {
    const key = el.dataset.setting as keyof Settings;
    (settings as Record<string, unknown>)[key] = el.checked;
    settingChanged(key);
  });
});

document.querySelectorAll<HTMLButtonElement>('[data-seg]').forEach((el) => {
  el.addEventListener('click', () => {
    const key = el.dataset.seg as keyof Settings;
    const v = el.dataset.value!;
    (settings as Record<string, unknown>)[key] = key === 'level' ? Number(v) : v;
    settingChanged(key);
  });
});

// Helper buttons in the top bar: one click toggles.
document.querySelectorAll<HTMLButtonElement>('[data-toggle]').forEach((el) => {
  el.addEventListener('click', () => {
    const key = el.dataset.toggle as keyof Settings;
    (settings as Record<string, unknown>)[key] = !settings[key];
    settingChanged(key);
  });
});

// Popovers open under the button that invoked them, kept inside the viewport.
// On phones they are bottom sheets instead, placed by the stylesheet.
const phone = matchMedia('(max-width: 860px)');
document.querySelectorAll<HTMLElement>('.pop[popover]').forEach((pop) => {
  pop.addEventListener('beforetoggle', (e) => {
    if ((e as ToggleEvent).newState !== 'open') return;
    if (phone.matches) {
      pop.style.removeProperty('width');
      pop.style.removeProperty('top');
      pop.style.removeProperty('left');
      return;
    }
    const trigger = document.querySelector(`[popovertarget="${pop.id}"]`)!;
    const anchor = (trigger.closest('.hgroup') ?? trigger).getBoundingClientRect();
    const width = Math.min(320, innerWidth - 16);
    pop.style.width = `${width}px`;
    pop.style.top = `${anchor.bottom + 6}px`;
    pop.style.left = `${Math.max(8, Math.min(anchor.left, innerWidth - width - 8))}px`;
  });
});

$('#btn-new').addEventListener('click', () => {
  $('#pop-new').hidePopover();
  newGame();
});
$('#btn-takeback').addEventListener('click', takeback);
$('#btn-hint').addEventListener('click', () => void hint());
$('#btn-flip').addEventListener('click', () => {
  board.setOrientation(board.getOrientation() === 'w' ? 'b' : 'w');
  renderHelpers();
  renderMaterial();
  renderEval();
});
$('#btn-resign').addEventListener('click', resign);
$('#btn-pgn').addEventListener('click', () => void copyPgn());

// ---- history navigation ----------------------------------------------------------------

const viewed = () => viewPly ?? meta.length;
$('#moves').addEventListener('click', (e) => {
  const mv = (e.target as HTMLElement).closest<HTMLElement>('.mv');
  if (mv?.dataset.ply) goTo(Number(mv.dataset.ply));
});
$('#nav-first').addEventListener('click', () => goTo(0));
$('#nav-prev').addEventListener('click', () => goTo(viewed() - 1));
$('#nav-next').addEventListener('click', () => goTo(viewed() + 1));
$('#nav-last').addEventListener('click', () => goTo(meta.length));

document.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if ((e.target as HTMLElement).closest('input, textarea, select, [popover]:popover-open')) return;
  const keys: Record<string, () => number> = {
    ArrowLeft: () => viewed() - 1,
    ArrowRight: () => viewed() + 1,
    ArrowUp: () => 0,
    Home: () => 0,
    ArrowDown: () => meta.length,
    End: () => meta.length,
  };
  if (e.key === 'Escape' && premove) {
    setPremove(null);
    board.deselect();
    return;
  }
  const target = keys[e.key];
  if (!target) return;
  e.preventDefault();
  goTo(target());
});

// Scrolling the wheel over the board steps through the moves.
let wheelAcc = 0;
$('#board-wrap').addEventListener('wheel', (e) => {
  e.preventDefault();
  wheelAcc += e.deltaY;
  if (Math.abs(wheelAcc) < 40) return;
  goTo(viewed() + Math.sign(wheelAcc));
  wheelAcc = 0;
}, { passive: false });

// ---- start ------------------------------------------------------------------------------

if (restore()) {
  board.setOrientation(userColor);
  setMessage('Welcome back. Your game was restored.');
  epoch++;
  positionChanged(false);
} else {
  newGame();
}
