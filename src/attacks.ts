// Static board analysis: attackers, square control, pins and static exchange
// evaluation (SEE). Pure functions on a 64-square array, no engine involved.
import type { Chess, Color, PieceSymbol } from 'chess.js';

export type Piece = { type: PieceSymbol; color: Color };
/** Index = rank * 8 + file, with a1 = 0 and h8 = 63. */
export type Board = (Piece | null)[];
export type Control = { w: number; b: number };

export const VALUES: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

export const sqIdx = (s: string): number => (s.charCodeAt(1) - 49) * 8 + (s.charCodeAt(0) - 97);
export const sqName = (i: number): string =>
  String.fromCharCode(97 + (i & 7)) + String.fromCharCode(49 + (i >> 3));
export const opp = (c: Color): Color => (c === 'w' ? 'b' : 'w');

export function boardFromChess(chess: Chess): Board {
  const b: Board = new Array(64).fill(null);
  for (const row of chess.board())
    for (const cell of row) if (cell) b[sqIdx(cell.square)] = { type: cell.type, color: cell.color };
  return b;
}

type Dir = readonly [number, number];
const KNIGHT: Dir[] = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const ORTHO: Dir[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG: Dir[] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const KING: Dir[] = [...ORTHO, ...DIAG];
const RAYS: [Dir[], boolean][] = [[ORTHO, false], [DIAG, true]];

const onBoard = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;
const slides = (t: PieceSymbol, diag: boolean) => t === 'q' || (diag ? t === 'b' : t === 'r');

/** Squares holding a `color` pawn that attacks `to`. */
function pawnAttackers(b: Board, to: number, color: Color): number[] {
  const res: number[] = [];
  const tf = to & 7;
  const pr = (to >> 3) + (color === 'w' ? -1 : 1);
  for (const f of [tf - 1, tf + 1]) {
    if (!onBoard(f, pr)) continue;
    const p = b[pr * 8 + f];
    if (p && p.color === color && p.type === 'p') res.push(pr * 8 + f);
  }
  return res;
}

function leaperAttackers(b: Board, to: number, color: Color, dirs: Dir[], type: PieceSymbol): number[] {
  const res: number[] = [];
  const tf = to & 7, tr = to >> 3;
  for (const [df, dr] of dirs) {
    const f = tf + df, r = tr + dr;
    if (!onBoard(f, r)) continue;
    const p = b[r * 8 + f];
    if (p && p.color === color && p.type === type) res.push(r * 8 + f);
  }
  return res;
}

/** Direct (non x-ray) attackers of `to` belonging to `color`. */
export function attackers(b: Board, to: number, color: Color): number[] {
  const res = [
    ...pawnAttackers(b, to, color),
    ...leaperAttackers(b, to, color, KNIGHT, 'n'),
    ...leaperAttackers(b, to, color, KING, 'k'),
  ];
  const tf = to & 7, tr = to >> 3;
  for (const [dirs, diag] of RAYS)
    for (const [df, dr] of dirs) {
      for (let f = tf + df, r = tr + dr; onBoard(f, r); f += df, r += dr) {
        const p = b[r * 8 + f];
        if (!p) continue;
        if (p.color === color && slides(p.type, diag)) res.push(r * 8 + f);
        break;
      }
    }
  return res;
}

/** Pieces of `color` pinned to their own king, mapped to the pin direction. */
export function pins(b: Board, color: Color): Map<number, Dir> {
  const m = new Map<number, Dir>();
  const k = b.findIndex((p) => p?.type === 'k' && p.color === color);
  if (k < 0) return m;
  for (const [dirs, diag] of RAYS)
    for (const dir of dirs) {
      let candidate = -1;
      for (let f = (k & 7) + dir[0], r = (k >> 3) + dir[1]; onBoard(f, r); f += dir[0], r += dir[1]) {
        const p = b[r * 8 + f];
        if (!p) continue;
        if (candidate < 0) {
          if (p.color !== color) break;
          candidate = r * 8 + f;
        } else {
          if (p.color !== color && slides(p.type, diag)) m.set(candidate, dir);
          break;
        }
      }
    }
  return m;
}

/** True if `to` lies on the line through `from` with direction `dir`. */
function onLine(from: number, to: number, dir: Dir): boolean {
  const dx = (to & 7) - (from & 7), dy = (to >> 3) - (from >> 3);
  return dx * dir[1] - dy * dir[0] === 0;
}

/**
 * How many `color` pieces bear on `to`. Counts batteries (x-rays through
 * friendly pieces attacking along the same line) and ignores pinned pieces
 * that cannot actually move to the square.
 */
function countControl(b: Board, to: number, color: Color, pinned: Map<number, Dir>): number {
  const ok = (from: number) => {
    const d = pinned.get(from);
    return !d || onLine(from, to, d);
  };
  let n = 0;
  for (const s of pawnAttackers(b, to, color)) if (ok(s)) n++;
  for (const s of leaperAttackers(b, to, color, KNIGHT, 'n')) if (ok(s)) n++;
  n += leaperAttackers(b, to, color, KING, 'k').length;

  const tf = to & 7, tr = to >> 3;
  for (const [dirs, diag] of RAYS)
    for (const [df, dr] of dirs) {
      let dist = 0;
      for (let f = tf + df, r = tr + dr; onBoard(f, r); f += df, r += dr) {
        dist++;
        const p = b[r * 8 + f];
        if (!p) continue;
        if (p.color !== color) break;
        if (slides(p.type, diag)) {
          if (ok(r * 8 + f)) n++;
          continue; // look through it for a battery
        }
        // An adjacent pawn or king was already counted; a slider may stand behind it.
        const pawnHere = p.type === 'p' && diag && dist === 1 && dr === (color === 'w' ? -1 : 1);
        const kingHere = p.type === 'k' && dist === 1;
        if (!pawnHere && !kingHere) break;
      }
    }
  return n;
}

export function controlMap(b: Board): Control[] {
  const pw = pins(b, 'w'), pb = pins(b, 'b');
  const out: Control[] = [];
  for (let sq = 0; sq < 64; sq++) out.push({ w: countControl(b, sq, 'w', pw), b: countControl(b, sq, 'b', pb) });
  return out;
}

function leastAttacker(b: Board, to: number, color: Color): number {
  let best = -1, bv = Infinity;
  for (const a of attackers(b, to, color)) {
    const v = VALUES[b[a]!.type];
    if (v < bv) { bv = v; best = a; }
  }
  return best;
}

/**
 * Static exchange evaluation: material `side` nets by starting a capture
 * sequence on `to` (each side always recaptures with its least valuable piece
 * and may stop at any point). Returns null when `side` cannot capture there.
 */
export function see(board: Board, to: number, side: Color): number | null {
  const b = board.slice();
  const target = b[to];
  if (!target || target.color === side) return null;

  const kingMayTake = (from: number, color: Color) => {
    const tmp = b.slice();
    tmp[to] = tmp[from];
    tmp[from] = null;
    return leastAttacker(tmp, to, opp(color)) < 0;
  };

  let att = leastAttacker(b, to, side);
  if (att < 0) return null;
  if (b[att]!.type === 'k' && !kingMayTake(att, side)) return null;

  const gain = [VALUES[target.type]];
  let d = 0;
  b[to] = b[att];
  b[att] = null;
  let color = opp(side);
  for (;;) {
    att = leastAttacker(b, to, color);
    if (att < 0) break;
    if (b[att]!.type === 'k' && !kingMayTake(att, color)) break;
    d++;
    gain[d] = VALUES[b[to]!.type] - gain[d - 1];
    b[to] = b[att];
    b[att] = null;
    color = opp(color);
  }
  for (; d > 0; d--) gain[d - 1] = -Math.max(-gain[d - 1], gain[d]);
  return gain[0];
}

export type Hanging = { sq: number; color: Color; loss: number };

/** Pieces (kings excluded) the opponent could win material by capturing. */
export function hangingPieces(b: Board): Hanging[] {
  const res: Hanging[] = [];
  for (let sq = 0; sq < 64; sq++) {
    const p = b[sq];
    if (!p || p.type === 'k') continue;
    const s = see(b, sq, opp(p.color));
    if (s !== null && s > 0) res.push({ sq, color: p.color, loss: s });
  }
  return res;
}

/** How a square looks to one side: safe for its pieces, an even trade, or a loss. */
export type Tone = 'good' | 'equal' | 'bad';
const RANK: Record<Tone, number> = { bad: 0, equal: 1, good: 2 };
const INVERT: Record<Tone, Tone> = { good: 'bad', equal: 'equal', bad: 'good' };

/**
 * Pieces of `color` that could move to the empty square `to` (kings excluded:
 * they never step onto attacked squares). Pawns only by pushing.
 */
function movers(b: Board, to: number, color: Color, pinned: Map<number, Dir>): number[] {
  const ok = (from: number) => {
    const d = pinned.get(from);
    return !d || onLine(from, to, d);
  };
  const res = attackers(b, to, color).filter((s) => b[s]!.type !== 'p' && b[s]!.type !== 'k' && ok(s));
  const step = color === 'w' ? -8 : 8;
  const one = to + step;
  const isPawn = (s: number) => s >= 0 && s < 64 && b[s]?.type === 'p' && b[s]!.color === color;
  if (isPawn(one)) {
    if (ok(one)) res.push(one);
  } else if (!b[one] && (to >> 3) === (color === 'w' ? 3 : 4) && isPawn(one + step) && ok(one + step)) {
    res.push(one + step);
  }
  return res;
}

/** Can `side` have a piece on `to` without losing material? undefined if it cannot get one there. */
function landing(b: Board, to: number, side: Color, pinned: Map<number, Dir>): Tone | undefined {
  const p = b[to];
  const tone = (net: number): Tone => (net > 0 ? 'good' : net === 0 ? 'equal' : 'bad');
  if (p && p.color === side) {
    // Already there: is it safe where it stands?
    const s = see(b, to, opp(side));
    return s === null || s < 0 ? 'good' : s === 0 ? 'equal' : 'bad';
  }
  if (p) {
    const s = see(b, to, side);
    return s === null ? undefined : tone(s);
  }
  let best: Tone | undefined;
  for (const from of movers(b, to, side, pinned)) {
    const tmp = b.slice();
    tmp[to] = tmp[from];
    tmp[from] = null;
    const s = see(tmp, to, opp(side)); // what the opponent nets by taking it
    const t: Tone = s === null || s < 0 ? 'good' : s === 0 ? 'equal' : 'bad';
    if (best === undefined || RANK[t] > RANK[best]) best = t;
  }
  return best;
}

/**
 * Square safety from `me`'s point of view. A square is judged by whether one of
 * my pieces could stand on it without losing material; where none of mine can
 * get there, by whether the opponent's could (a square they cannot use is mine).
 * Squares neither side can reach fall back to counting attackers. Squares no
 * piece bears on, and squares holding my own pieces (nothing of mine can land
 * there; the Hanging overlay covers their safety), are null.
 */
export function safetyMap(b: Board, me: Color, counts: Control[] = controlMap(b)): (Tone | null)[] {
  const them = opp(me);
  const pinned = { w: pins(b, 'w'), b: pins(b, 'b') };
  return counts.map((c, sq) => {
    const mine = c[me], theirs = c[them];
    if (mine === 0 && theirs === 0) return null;
    if (b[sq]?.color === me) return null;
    const t = landing(b, sq, me, pinned[me]);
    if (t) return t;
    const u = landing(b, sq, them, pinned[them]);
    if (u) return INVERT[u];
    return mine > theirs ? 'good' : mine < theirs ? 'bad' : 'equal';
  });
}
