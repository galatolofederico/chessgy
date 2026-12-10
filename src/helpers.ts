// Training-helper logic that sits between the rules (chess.js), the static
// analysis (attacks.ts) and the engine.
import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';
import { VALUES, boardFromChess, opp, see, sqIdx } from './attacks.ts';

export type Safety = 'good' | 'equal' | 'bad';

/**
 * Static estimate of whether a move keeps material: compares what it captures
 * with the most the opponent can then win by capturing our pieces. Threats
 * that already stood before the move (a piece left hanging as before) do not
 * count against it: only the moved piece and pieces it newly exposes do.
 */
export function moveSafety(fen: string, m: Move): Safety {
  const before = boardFromChess(new Chess(fen));
  const after = new Chess(fen);
  after.move({ from: m.from, to: m.to, promotion: m.promotion });
  if (after.isCheckmate()) return 'good';
  const b = boardFromChess(after);
  const me = m.color, them = opp(me);
  let gain = m.captured ? VALUES[m.captured] : 0;
  if (m.promotion) gain += VALUES[m.promotion] - 1;

  let risk = 0;
  let destSee: number | null = null;
  const dest = sqIdx(m.to);
  for (let sq = 0; sq < 64; sq++) {
    const p = b[sq];
    if (!p || p.color !== me || p.type === 'k') continue;
    const s = see(b, sq, them);
    if (s === null) continue;
    if (sq === dest) destSee = s;
    else if (before[sq]?.type === p.type && before[sq]?.color === me && s <= (see(before, sq, them) ?? -Infinity)) continue;
    risk = Math.max(risk, s);
  }
  const net = gain - risk;
  if (net < 0) return 'bad';
  if (net === 0 && (gain > 0 || destSee === 0)) return 'equal';
  return 'good';
}

/** The same position with the other side to move ("what if I pass?"). */
export function nullMoveFen(fen: string): string {
  const p = fen.split(' ');
  p[1] = p[1] === 'w' ? 'b' : 'w';
  p[3] = '-';
  return p.join(' ');
}

export type Verdict = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

/** Classify a move by how much winning chance (percentage points) it gives up. */
export function verdictFor(winDrop: number, isBest: boolean): Verdict {
  if (isBest) return 'best';
  if (winDrop >= 30) return 'blunder';
  if (winDrop >= 20) return 'mistake';
  if (winDrop >= 10) return 'inaccuracy';
  return 'good';
}

export const VERDICT_GLYPH: Record<Verdict, string> = {
  best: '★', good: '', inaccuracy: '?!', mistake: '?', blunder: '??',
};

export function uciToMove(uci: string): { from: string; to: string; promotion?: string } {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

/** SAN for a UCI move in a position, or the UCI string if it is not legal. */
export function sanOf(fen: string, uci: string): string {
  try {
    return new Chess(fen).move(uciToMove(uci)).san;
  } catch {
    return uci;
  }
}

export const PIECE_NAMES: Record<string, string> = {
  p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king',
};

/**
 * Squares a premove may target, as on lichess: the piece's own geometry on an
 * empty board, since by the time it is played the position will have changed.
 * Pawns may premove a diagonal capture; kings may premove castling.
 */
export function premoveDests(pos: Chess, from: string): string[] {
  const p = pos.get(from as Square);
  if (!p) return [];
  const f = from.charCodeAt(0) - 97, r = Number(from[1]) - 1;
  const out: string[] = [];
  const add = (df: number, dr: number) => {
    const x = f + df, y = r + dr;
    if (x < 0 || x > 7 || y < 0 || y > 7) return false;
    out.push(String.fromCharCode(97 + x) + (y + 1));
    return true;
  };
  const ray = (dirs: number[][]) => {
    for (const [df, dr] of dirs) for (let k = 1; add(df * k, dr * k); k++);
  };
  const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  switch (p.type) {
    case 'n':
      for (const [a, b] of [[1, 2], [2, 1]]) for (const sa of [1, -1]) for (const sb of [1, -1]) add(a * sa, b * sb);
      break;
    case 'b': ray(DIAG); break;
    case 'r': ray(ORTHO); break;
    case 'q': ray([...ORTHO, ...DIAG]); break;
    case 'k': {
      for (const [df, dr] of [...ORTHO, ...DIAG]) add(df, dr);
      const rights = pos.getCastlingRights(p.color);
      if (f === 4 && r === (p.color === 'w' ? 0 : 7)) {
        if (rights.k) add(2, 0);
        if (rights.q) add(-2, 0);
      }
      break;
    }
    case 'p': {
      const dir = p.color === 'w' ? 1 : -1;
      add(0, dir);
      if (r === (p.color === 'w' ? 1 : 6)) add(0, 2 * dir);
      add(-1, dir);
      add(1, dir);
      break;
    }
  }
  return out;
}

const MATERIAL_ORDER: PieceSymbol[] = ['q', 'r', 'b', 'n', 'p'];

/**
 * The material imbalance, as lichess shows it: for each side, the pieces it is
 * up (captures that the other side has not matched, promotions included) and
 * its lead in points, 0 when it is not ahead.
 */
export function materialDiff(pos: Chess): Record<Color, { pieces: PieceSymbol[]; score: number }> {
  const diff: Partial<Record<PieceSymbol, number>> = {};
  for (const row of pos.board())
    for (const p of row) if (p && p.type !== 'k') diff[p.type] = (diff[p.type] ?? 0) + (p.color === 'w' ? 1 : -1);
  const out = { w: { pieces: [] as PieceSymbol[], score: 0 }, b: { pieces: [] as PieceSymbol[], score: 0 } };
  let score = 0;
  for (const t of MATERIAL_ORDER) {
    const d = diff[t] ?? 0;
    score += d * VALUES[t];
    for (let i = 0; i < Math.abs(d); i++) out[d > 0 ? 'w' : 'b'].pieces.push(t);
  }
  if (score > 0) out.w.score = score;
  else out.b.score = -score;
  return out;
}
