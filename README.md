# chessgy

Chess with training wheels. Play Stockfish in your browser and switch on helpers
that teach you to see the board:

- **Square control**: tints every square by who controls it (green: you, red: your
  opponent, yellow: contested), with optional attacker counts. Counts include
  batteries (x-rays through friendly pieces) and ignore pinned pieces.
- **Hanging pieces**: rings pieces that can be won by capture (static exchange evaluation).
- **Threat detector**: asks the engine what your opponent would play if you passed,
  and draws it as an arrow when it would win something.
- **Safe-move colors**: when you pick up a piece, its targets show as safe, even trade, or losing material.
- **Anti-blunder**: every move is checked by the engine before it is played. *Warn*
  asks for confirmation; *Block* refuses the move. Optionally catches mistakes too.
- **Move feedback**, **hints** (piece first, then the move), **evaluation bar**, takebacks.

Everything runs client-side: the engine is Stockfish 19 (lite, single-threaded
WebAssembly build from [stockfish.js](https://github.com/nmrugg/stockfish.js)) in
web workers, so the site is plain static files.

## Development

```sh
npm install
npm run dev      # dev server
npm test         # unit tests for the board analysis
npm run build    # static site in dist/
```

## Deploying

Enable Pages with **Settings → Pages → Source: GitHub Actions**. The workflow in
`.github/workflows/deploy.yml` tests and builds every push to `main` and every pull
request, and publishes `dist/` only when a `v*` tag is pushed:

```sh
git tag v0.1.0
git push origin v0.1.0
```

## How the helpers decide

- Move quality is the drop in winning chance between the engine's best move and
  your move, both searched at depth 16: inaccuracy ≥ 10, mistake ≥ 20, blunder ≥ 30
  percentage points.
- Opponent levels 1–8 combine Stockfish's `Skill Level`, a search depth/time cap, and
  at the lowest levels an occasional random move.

## License

GPL-3.0-or-later. Stockfish is GPL-3.0; chess.js is BSD-2-Clause; the piece set is by
Colin M.L. Burnett (GPL / CC BY-SA 3.0).
