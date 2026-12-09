import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { boardFromChess, controlMap, hangingPieces, pins, safetyMap, see, sqIdx, sqName } from '../src/attacks.ts';
import { moveSafety, nullMoveFen } from '../src/helpers.ts';

const B = (fen: string) => boardFromChess(new Chess(fen));

test('square indexing round-trips', () => {
  assert.equal(sqIdx('a1'), 0);
  assert.equal(sqIdx('h8'), 63);
  assert.equal(sqName(sqIdx('e4')), 'e4');
});

test('see: undefended piece is won outright', () => {
  // White knight e5 hangs to the black queen on e7.
  const b = B('4k3/4q3/8/4N3/8/8/8/4K3 b - - 0 1');
  assert.equal(see(b, sqIdx('e5'), 'b'), 3);
});

test('see: pawn-defended knight is not worth taking with the queen', () => {
  const b = B('4k3/4q3/8/4N3/3P4/8/8/4K3 b - - 0 1');
  assert.equal(see(b, sqIdx('e5'), 'b'), -6);
});

test('see: x-ray battery wins the exchange', () => {
  // Black pawn d5 defended by queen d8; white attacks with rook d1 and queen d2 behind it.
  const b = B('3qk3/8/8/3p4/8/8/3Q4/3RK3 w - - 0 1');
  // Qxd5 Qxd5 Rxd5: white nets 1 + 9 - 9 = 1.
  assert.equal(see(b, sqIdx('d5'), 'w'), 1);
});

test('see: king cannot recapture on a defended square', () => {
  // Black rook takes on f2; the king may not recapture because the queen on f8 defends.
  const b = B('5q1k/8/8/8/8/8/5P2/5rK1 b - - 0 1');
  assert.equal(see(b, sqIdx('f2'), 'b'), 1);
});

test('pins: bishop pinned to the king by a rook', () => {
  const b = B('4r1k1/8/8/8/8/8/4B3/4K3 w - - 0 1');
  const p = pins(b, 'w');
  assert.ok(p.has(sqIdx('e2')));
});

test('control: pinned piece does not control off-line squares', () => {
  const b = B('4r1k1/8/8/8/8/8/4B3/4K3 w - - 0 1');
  const c = controlMap(b);
  // The pinned bishop on e2 would attack d3, but cannot move there.
  assert.equal(c[sqIdx('d3')].w, 0);
});

test('control: battery counts both rooks', () => {
  const b = B('6k1/8/8/8/8/8/R7/R5K1 w - - 0 1');
  const c = controlMap(b);
  assert.equal(c[sqIdx('a5')].w, 2);
  assert.equal(c[sqIdx('a8')].w, 2);
});

test('control: queen behind a pawn backs up its diagonal', () => {
  const b = B('6k1/8/8/8/8/8/1P6/Q5K1 w - - 0 1');
  const c = controlMap(b);
  assert.equal(c[sqIdx('c3')].w, 2);
});

test('control: starting position', () => {
  const c = controlMap(B(new Chess().fen()));
  assert.equal(c[sqIdx('e3')].w, 3); // d2 and f2 pawns, plus the c1 bishop behind d2
  assert.equal(c[sqIdx('f3')].w, 4); // e2, g2 pawns, g1 knight, d1 queen behind e2
  assert.equal(c[sqIdx('e4')].w, 0);
  assert.equal(c[sqIdx('f6')].b, 4);
});

test('hanging pieces', () => {
  const h = hangingPieces(B('4k3/4q3/8/4N3/8/8/8/4K3 w - - 0 1'));
  assert.deepEqual(h.map((x) => sqName(x.sq)), ['e5']);
});

test('moveSafety: classifies safe, trading and losing moves', () => {
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  const c = new Chess(fen);
  const m = (san: string) => c.moves({ verbose: true }).find((x) => x.san === san)!;
  assert.equal(moveSafety(fen, m('Bc4')), 'good');
  assert.equal(moveSafety(fen, m('d4')), 'equal'); // exd4 Nxd4 Nxd4 Qxd4 is an even trade
  assert.equal(moveSafety(fen, m('Nxe5')), 'bad'); // Nxe5 Nxe5 gives a knight for a pawn
  assert.equal(moveSafety(fen, m('Ba6')), 'bad');
});

test('moveSafety: a piece that was already hanging does not taint every move', () => {
  // White's bishop on d3 hangs to Qd2 whatever the queen on c6 does.
  const fen = 'rr4k1/p4p2/2Q1p1p1/3p3p/3b1P2/3B2P1/PP1q1P1P/1R3RK1 w - - 0 22';
  const c = new Chess(fen);
  const m = (san: string) => c.moves({ verbose: true }).find((x) => x.san === san)!;
  assert.equal(moveSafety(fen, m('Qa6')), 'good');
  assert.equal(moveSafety(fen, m('Qc3')), 'bad'); // ...Bxc3
  assert.equal(moveSafety(fen, m('Qxd5')), 'bad'); // ...exd5
});

test('nullMoveFen flips the side to move and clears en passant', () => {
  assert.equal(
    nullMoveFen('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2'),
    'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2',
  );
});

test('safety: a square covered by an enemy pawn is bad for my pieces', () => {
  // Four white pieces bear on e4, but a knight landing there is lost to ...dxe4.
  const b = B('r2qkb1r/1p1bpp1p/n1p3p1/p2pP3/3P4/2NB1PN1/PPP3PP/R2QK2R w KQkq - 0 11');
  const s = safetyMap(b, 'w');
  assert.equal(s[sqIdx('e4')], 'bad');
  assert.equal(s[sqIdx('e2')], 'good'); // nothing of black's reaches it
  assert.equal(s[sqIdx('f5')], 'bad'); // bishop and knight cover it, the g6 pawn takes
  assert.equal(s[sqIdx('c3')], null); // my own knight stands there
});

test('safety: starting position', () => {
  const s = safetyMap(B(new Chess().fen()), 'w');
  assert.equal(s[sqIdx('e3')], 'good'); // a pawn can step there
  assert.equal(s[sqIdx('e6')], 'bad'); // black can step there, white cannot reach it
  assert.equal(s[sqIdx('e4')], null); // a pawn push alone does not count as bearing on it
});
