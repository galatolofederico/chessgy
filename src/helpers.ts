// Training-helper logic that sits between the rules (chess.js), the static
// analysis (attacks.ts) and the engine.
import { Chess, type Move } from 'chess.js';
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
