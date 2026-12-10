<h1 align="center">chessgy</h1>

<p align="center">
  <b>Chess with training wheels.</b><br>
  Play Stockfish in your browser and switch on helpers that teach you to <i>see the board</i>:<br>
  who controls each square, what is hanging, what your opponent is threatening, and which of your moves are blunders.
</p>

<p align="center">
  <a href="https://galatolofederico.github.io/chessgy/"><img src="https://img.shields.io/badge/%E2%96%B6%20Play%20now-in%20your%20browser-2b2a28?style=for-the-badge&amp;labelColor=3d7fc1" alt="Play now in your browser" height="40"></a>
</p>

<p align="center">
  <a href="https://galatolofederico.github.io/chessgy/"><img src="docs/screenshots/hero.png" alt="chessgy in the middle of a Ruy Lopez: the board is tinted by square control, a red arrow shows the opponent's threat Qxc2, the bishop on c2 is ringed as hanging, and the move list marks 17. Bh6 as the best move" width="900"></a>
</p>

<p align="center">
  <sub>A Ruy Lopez with every helper on. 17. Bh6 earned a ★ (the engine's best move), but the
  threat detector has already spotted the reply: the queen wants to take on c2, and the bishop
  there is ringed as hanging.</sub>
</p>

---

Most chess apps tell you that you lost a piece *after* you lost it. chessgy shows you
the tactical geometry of the position *while you think*, and every helper is one
click away, so you can lean on them while you learn and turn them off when you no longer
need them.

- 🧠 **Stockfish 19** in your browser, with eight opponent levels, from a beginner that
  sometimes plays a random move up to full-strength Stockfish.
- 🎯 **Seven training helpers**, each a toggle in the top bar.
- 🔒 **No server, no account, no tracking.** Everything, engine included, runs
  client-side; the site is plain static files.
- 📱 **Works on phones**, with a layout built around the board.

## Contents

- [The helpers](#the-helpers)
  - [Square control](#square-control)
  - [Hanging pieces and the threat detector](#hanging-pieces-and-the-threat-detector)
  - [Safe-move colors](#safe-move-colors)
  - [Anti-blunder](#anti-blunder)
  - [Move feedback and the evaluation bar](#move-feedback-and-the-evaluation-bar)
  - [Hints](#hints)
- [Everything else](#everything-else)
- [Controls](#controls)
- [How the helpers decide](#how-the-helpers-decide)
- [How it is built](#how-it-is-built)
- [Development](#development)
- [Deploying](#deploying)
- [License and credits](#license-and-credits)

## The helpers

All helpers are toggles in the top bar. Those with a ⌄ next to them have extra options.
Your choices are remembered between visits.

| Helper | What it shows | Uses the engine? |
| --- | --- | :---: |
| **Control** | Tints every square: safe for you, losing for you, or an even trade. Optional attacker counts. | no |
| **Hanging** | Rings pieces that can be won by capture: red for yours, green for theirs. | no |
| **Threats** | An arrow for what your opponent would play if it were their move again. | yes |
| **Safe moves** | When you pick up a piece, colors its targets by what they cost you. | no |
| **Anti-blunder** | Checks each move before it is played, and refuses blunders. | yes |
| **Feedback** | Rates each of your moves and names the best one. | yes |
| **Eval bar** | Who is better, and by how much. | yes |

Helpers marked "no" are instant static analysis written for chessgy (attackers, pins,
x-ray batteries and static exchange evaluation); they never consult the engine, so they
cannot "cheat" by seeing deep tactics. They show what a careful player could work out
by counting.

### Square control

<img src="docs/screenshots/control.png" alt="Square control with counts: the white half of the board is green, the black half red, and small green and red badges in each corner count the attackers" width="900">

Every square gets a color *from your point of view*:

- 🟩 **Green**: one of your pieces could stand here without losing material, or your
  opponent's could not.
- 🟥 **Red**: a piece of yours placed here would be lost.
- 🟨 **Yellow**: an even trade.

With **Show counts** (in the ⌄ menu) each square also shows how many of your pieces
(green badge) and of your opponent's (red badge) attack it. The counts include
**batteries** (a rook behind a rook, a queen behind a bishop) and leave out **pinned
pieces**, which cannot really defend anything off their pin line.

In the screenshot White has just played 14. d5, kicking the knight back to b8. Look at
**c6**: bright green, a hole in Black's camp that no black pawn can ever cover again.

### Hanging pieces and the threat detector

<img src="docs/screenshots/threats.png" alt="Playing Black after 1. e4 e5 2. Bc4 Nc6 3. Qh5: a red arrow runs from the queen on h5 to f7, the f7 pawn is ringed in red, and the panel warns: Threat: your opponent wants to play Qxf7# (mate in 1)" width="900">

**Hanging** rings any piece that can be won by capture, using a static exchange
evaluation of the whole capture sequence on that square: red for yours, green for your
opponent's. It does not just count attackers and defenders.

**Threats** asks the engine a simple question: *"If I passed, what would my opponent
play?"* When the answer wins material, or mates, it is drawn as a red arrow and spelled
out in the panel.

Above, you are Black against the oldest trap in the book. The queen and bishop both aim
at f7, the pawn is ringed as hanging, and the threat detector names the danger:
**Qxf7#, mate in 1**.

### Safe-move colors

<img src="docs/screenshots/safe-moves.png" alt="The black queen on d8 is selected; its target dots are green on e7 and f6 and red on g5 and h4" width="900">

When you pick up a piece, its target squares stop being plain dots. They are colored by
what the move costs you:

- 🟢 **safe**: you keep your material.
- 🟡 **even trade**.
- 🔴 **loses material**, either the piece you moved or one it leaves unprotected.

Same position, with the black queen picked up: **Qe7** and **Qf6** (which also defends
f7) are safe, while **Qg5** and **Qh4** walk into the white queen.

### Anti-blunder

<img src="docs/screenshots/anti-blunder.png" alt="After trying 3... Nf6, the panel reads: Nf6 would be a blunder. Try another move. Hovering Why? reveals: It allows mate in 1. Watch out for Qxf7#, and a lighter red arrow shows the refutation on the board" width="900">

With **Anti-blunder** on, every move you make is checked by the engine *before* it is
played. If it is a blunder, the move is refused and you get to try again. The reason
stays hidden behind a **Why?**, so you can look for the problem yourself first. Hover
it to see the explanation and the refuting move drawn on the board.

Here, Black tried the natural-looking **3… Nf6??**. chessgy refused it: *"It allows mate
in 1. Watch out for Qxf7#."* Turn on **Catch mistakes too** in the ⌄ menu to have
smaller errors stopped as well. The panel footer counts how many blunders were stopped.

### Move feedback and the evaluation bar

<img src="docs/screenshots/feedback.png" alt="The panel says 17. Nxe5: Blunder! Best was Bh6. The move list shows Nxe5 in red with ??, and the evaluation bar on the left has swung to -3.3" width="900">

**Feedback** compares each of your moves with the engine's best and rates it: **★**
best, good, **?!** inaccuracy, **?** mistake or **??** blunder. When you missed something
better, it names the move. Ratings stay in the move list, so you can review the game
afterwards.

**Eval bar** shows the engine's opinion of the position next to the board.

Above, with anti-blunder switched off, White played **17. Nxe5??**: a knight for a pawn.
Feedback flags it immediately, *"Blunder! Best was Bh6"*, and the bar drops from +0.6 to
−3.3.

### Hints

<table>
  <tr>
    <td><img src="docs/screenshots/hint-piece.png" alt="First hint: the bishop on c1 is outlined in blue and the panel says Hint: look at your bishop on c1. Press Hint again to see the move."></td>
    <td><img src="docs/screenshots/hint-move.png" alt="Second hint: a blue arrow from c1 to h6 and the panel says Hint: the engine's best move is Bh6."></td>
  </tr>
  <tr>
    <td align="center"><sub>First press: <i>which piece?</i></sub></td>
    <td align="center"><sub>Second press: <i>which move?</i></sub></td>
  </tr>
</table>

Stuck? **Hint** gives the answer in two steps. The first press only points at the piece
to move, so you still have to find the idea yourself. The second press draws the move.
In the game above, after taking back Nxe5?? the hint pointed to the c1 bishop and then to
**Bh6**, hitting the rook on f8. That move became the ★ in the screenshot at the top.

Hints and takebacks are counted in the panel footer, so you know how much help you
needed.

## Everything else

<table>
  <tr>
    <td width="36%" valign="top"><img src="docs/screenshots/mobile.png" alt="chessgy on a phone: full-width board, the move list as a horizontal strip below it, then the status, buttons and helper toggles"></td>
    <td valign="top">

**On a phone**, the board takes the full width, the move list becomes a horizontal strip
under it, and the helpers sit in a grid at the bottom, within reach of your thumb.
Option menus open as bottom sheets.

<img src="docs/screenshots/new-game.png" alt="The New game popover: Play as White, Random or Black, Level 1 to 8, and a Start game button" width="100%">

**New game** lets you play as White, Black or a random color, against eight levels of
opponent.

- **Takeback** undoes your last move (and the engine's reply).
- **Flip** turns the board around.
- **Browse the history** with the arrows, the keyboard, the mouse wheel, or a click on
  any move in the list. Pieces cannot be moved until you return to the live position.
- **Draw on the board** with the right mouse button, as on lichess.
- **Copy PGN** copies the game for analysis anywhere else.
- **Sound effects**, synthesized on the fly (there are no audio files to ship), can be
  muted.
- **Your game survives a reload**: the game and your settings are kept in local storage.

</td>
  </tr>
</table>

## Controls

| Action | How |
| --- | --- |
| Move a piece | Drag it, or click it and then click the target square |
| Deselect | Click the piece again |
| Previous / next move | <kbd>←</kbd> / <kbd>→</kbd>, or scroll the mouse wheel over the board |
| First move | <kbd>↑</kbd> or <kbd>Home</kbd> |
| Back to the live position | <kbd>↓</kbd> or <kbd>End</kbd> |
| Draw an arrow / circle | Right-drag between two squares / right-click a square |
| Arrow colors | Plain: green · <kbd>Shift</kbd> or <kbd>Ctrl</kbd>: red · <kbd>Alt</kbd>: blue · both: yellow |
| Erase drawings | Draw the same shape again, or left-click the board |

## How the helpers decide

- **Move quality** is the drop in *winning chance* between the engine's best move and
  your move, both searched to depth 16. Centipawns are converted to a 0–100% winning
  chance, so the same pawn matters more in an equal position than in a won one.

  | Drop in winning chance | Verdict |
  | --- | --- |
  | below 10 points | good |
  | 10 points or more | inaccuracy **?!** |
  | 20 points or more | mistake **?** |
  | 30 points or more | blunder **??** |

- **Anti-blunder** refuses moves that are blunders by this measure (or mistakes too, with
  *Catch mistakes too* on). Allowing a mate, or missing one, costs so much winning
  chance that it is always caught.
- **Threats** searches the position with the side to move flipped (a "null move") and
  reports the reply when it gains at least 1.5 pawns over the current evaluation, or
  mates.
- **Hanging** and **Safe moves** use static exchange evaluation: they play out the
  sequence of captures on a square, cheapest attacker first, and let either side stop
  when continuing would lose. For safe-move colors, a piece that was already hanging
  before your move does not count against every other move.
- **Opponent levels 1–8** combine Stockfish's `Skill Level` (0 to 20) with a cap on search
  depth and time. Levels 1–3 also play a random legal move now and then (30%, 12% and 4%
  of the time), so a beginner can win.

## How it is built

TypeScript, [Vite](https://vite.dev), and no UI framework: the whole app is about two
thousand lines of TypeScript.

```
src/
├── main.ts     game flow, helpers, UI wiring and persistence
├── board.ts    the board view: rendering, drag & drop, arrows, drawings, promotion picker
├── attacks.ts  static analysis: attackers, pins, x-ray batteries, square control, SEE
├── helpers.ts  move safety, verdicts, null-move positions
├── engine.ts   promise-based UCI client for a Stockfish web worker, with cancellable searches
├── loader.ts   loading screen: downloads the engine once with a progress bar
└── sound.ts    sound effects synthesized with the Web Audio API
```

- **Two Stockfish workers.** One plays against you at the chosen strength; the other
  always analyses at full strength for the helpers. Your opponent's level never weakens
  the advice you get, and analysis never slows down the opponent.
- **Rules** come from [chess.js](https://github.com/jhlywa/chess.js). The engine is the
  lite, single-threaded WebAssembly build of Stockfish 19 from
  [stockfish.js](https://github.com/nmrugg/stockfish.js). It needs no special
  cross-origin headers, so it runs on any static host, GitHub Pages included.
- **Stale results are dropped.** Every position change bumps a counter, and searches
  for an old position are cancelled or ignored. Takebacks and fast clicking never show
  advice for the wrong position.

## Development

Requires Node.js 22.6 or later (the tests use its built-in TypeScript support; CI runs Node 24).

```sh
npm install
npm run dev      # dev server with hot reload
npm test         # unit tests for the board analysis
npm run build    # type-check, then build the static site into dist/
npm run preview  # serve the production build locally
```

### Updating the screenshots

After changing the UI, regenerate every image in [`docs/screenshots/`](docs/screenshots):

```sh
npx playwright install chromium   # once, to download the browser
npm run screenshots               # all of them (about a minute)
npm run screenshots -- hero       # or only some: scholar, control, feedback, hints, hero
```

[`scripts/screenshots.ts`](scripts/screenshots.ts) builds the site, serves it locally and
plays the games from this README in headless Chromium. Each game is loaded up to the
interesting moment, and the last moves are played with real mouse clicks. Everything the
helpers show comes from the real engine, whose analysis is reproducible in a fresh page.
Only the opponent's replies are scripted, since its reduced Skill Level is random by
design, so repeated runs give the same pictures. The script prints what the message panel
says in each shot, so you can check that the captions above still match. If ImageMagick is
installed, the PNGs are also recompressed losslessly.

## Deploying

The site is static: serve `dist/` from anywhere.

For GitHub Pages, enable **Settings → Pages → Source: GitHub Actions**. The workflow in
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) tests and builds every
push to `main` and every pull request, and publishes `dist/` only when a `v*` tag is
pushed:

```sh
git tag v0.1.0
git push origin v0.1.0
```

The build uses relative paths, so it works from any sub-path. The live site,
<https://galatolofederico.github.io/chessgy/>, always runs the latest `v*` tag.

## License and credits

chessgy is free software, released under the
[GNU General Public License v3.0 or later](LICENSE).

- Engine: [Stockfish](https://stockfishchess.org) 19 (GPL-3.0), via
  [stockfish.js](https://github.com/nmrugg/stockfish.js)
- Rules: [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause)
- Pieces: Colin M.L. Burnett (GPL / CC BY-SA 3.0)
