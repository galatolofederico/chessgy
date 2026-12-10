// DOM board: squares, pieces, overlays, arrows, click and drag input.
import type { Color } from 'chess.js';
import type { Board, Control, Tone } from './attacks.ts';
import { sqIdx, sqName } from './attacks.ts';
import type { Safety } from './helpers.ts';

/** A target square; `premove` marks one queued for after the opponent's move. */
export type Dest = { sq: string; safety?: Safety; premove?: boolean };
export type Mark = { sq: string; kind: 'hang-own' | 'hang-opp' | 'hint' };
export type Arrow = { from: string; to: string; kind: 'threat' | 'hint' | 'refute' | 'best' };
/** A user drawing made with the right mouse button: an arrow, or a circle when from === to. */
type Brush = 'green' | 'red' | 'blue' | 'yellow';
type Shape = { from: string; to: string; brush: Brush };

/** Modifier keys pick the brush, as on lichess. */
function brushOf(e: MouseEvent): Brush {
  const mod = e.shiftKey || e.ctrlKey;
  const alt = e.altKey || e.metaKey || e.getModifierState?.('AltGraph');
  return (['green', 'red', 'blue', 'yellow'] as const)[(mod ? 1 : 0) + (alt ? 2 : 0)];
}

export type BoardHandlers = {
  /** Legal destinations for the piece on `from`, or [] if it may not move. */
  dests(from: string): Dest[];
  onMove(from: string, to: string): void;
  /** Called when a piece is picked up or the selection changes. */
  onSelect?(from: string | null): void;
};

const TONE_BG: Record<Tone | 'none', string> = {
  good: 'rgba(30, 170, 80, 0.36)',
  equal: 'rgba(235, 190, 40, 0.32)',
  bad: 'rgba(220, 50, 40, 0.36)',
  none: '',
};

export const ASSET = (p: { type: string; color: string }) =>
  `${import.meta.env.BASE_URL}pieces/${p.color}${p.type.toUpperCase()}.svg`;

export class BoardView {
  readonly el: HTMLElement;
  private squares: HTMLElement[] = [];
  private tints: HTMLElement[] = [];
  private labels: HTMLElement[] = [];
  private pieceLayer: HTMLElement;
  private svg: SVGSVGElement;
  private promo: HTMLElement;
  private pieces = new Map<number, HTMLImageElement>();
  private orientation: Color = 'w';
  private board: Board = new Array(64).fill(null);
  private selected: string | null = null;
  private currentDests: Dest[] = [];
  private drag: {
    from: string;
    img: HTMLImageElement;
    moved: boolean;
    x0: number;
    y0: number;
    /** The piece was already selected when pressed: a plain click deselects it. */
    wasSelected: boolean;
    /** Last pointer position, to carry the drag over a redraw of the pieces. */
    x: number;
    y: number;
  } | null = null;
  private lastMove: [string, string] | null = null;
  private premove: [string, string] | null = null;
  private check: string | null = null;
  private arrows: Arrow[] = [];
  private marks: Mark[] = [];
  private shapes: Shape[] = [];
  private drawing: { from: string; to: string | null; brush: Brush } | null = null;
  private control: { map: Control[]; tones: (Tone | null)[]; numbers: boolean; me: Color } | null = null;

  constructor(parent: HTMLElement, private h: BoardHandlers) {
    this.el = document.createElement('div');
    this.el.className = 'board';
    const grid = document.createElement('div');
    grid.className = 'squares';
    for (let i = 0; i < 64; i++) {
      const s = document.createElement('div');
      const t = document.createElement('div');
      t.className = 'tint';
      const l = document.createElement('div');
      l.className = 'ctl';
      s.append(t, l);
      grid.append(s);
      this.squares.push(s);
      this.tints.push(t);
      this.labels.push(l);
    }
    this.pieceLayer = document.createElement('div');
    this.pieceLayer.className = 'pieces';
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.classList.add('arrows');
    this.svg.setAttribute('viewBox', '0 0 8 8');
    this.promo = document.createElement('div');
    this.promo.className = 'promo hidden';
    this.el.append(grid, this.pieceLayer, this.svg, this.promo);
    parent.append(this.el);

    this.el.addEventListener('pointerdown', (e) => this.pointerDown(e));
    window.addEventListener('pointermove', (e) => this.pointerMove(e));
    window.addEventListener('pointerup', (e) => this.pointerUp(e));
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ---- geometry -----------------------------------------------------------

  /** Display cell (0..63, row-major from top-left) of a square index. */
  private cell(i: number): number {
    const f = i & 7, r = i >> 3;
    return this.orientation === 'w' ? (7 - r) * 8 + f : r * 8 + (7 - f);
  }

  private xy(sq: string): [number, number] {
    const c = this.cell(sqIdx(sq));
    return [c & 7, c >> 3];
  }

  private squareAt(clientX: number, clientY: number): string | null {
    const r = this.el.getBoundingClientRect();
    const col = Math.floor(((clientX - r.left) / r.width) * 8);
    const row = Math.floor(((clientY - r.top) / r.height) * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    const f = this.orientation === 'w' ? col : 7 - col;
    const rk = this.orientation === 'w' ? 7 - row : row;
    return sqName(rk * 8 + f);
  }

  // ---- public API ---------------------------------------------------------

  setOrientation(c: Color) {
    this.orientation = c;
    this.el.classList.toggle('flipped', c === 'b');
    this.setPosition(this.board, this.lastMove, this.check);
    this.drawArrows();
  }

  getOrientation(): Color {
    return this.orientation;
  }

  /** Redraw pieces. `animate` slides the piece that made `lastMove`. */
  setPosition(board: Board, lastMove: [string, string] | null, check: string | null, animate = false) {
    // Drawings belong to a position: drop them once a move changes it.
    const changed = board.some((p, i) => p?.type !== this.board[i]?.type || p?.color !== this.board[i]?.color);
    if (changed && this.shapes.length) {
      this.shapes = [];
      this.drawArrows();
    }
    // A piece picked up during the opponent's turn stays in hand if it was not
    // taken, now with its legal moves; so does one being dragged.
    const sel = this.selected;
    const keep = sel && board[sqIdx(sel)] && board[sqIdx(sel)]?.type === this.board[sqIdx(sel)]?.type
      && board[sqIdx(sel)]?.color === this.board[sqIdx(sel)]?.color ? sel : null;
    this.board = board;
    this.lastMove = lastMove;
    this.check = check;
    this.pieceLayer.textContent = '';
    this.pieces.clear();
    for (let i = 0; i < 64; i++) {
      const p = board[i];
      if (!p) continue;
      const img = document.createElement('img');
      img.src = ASSET(p);
      img.draggable = false;
      img.className = 'piece';
      this.place(img, sqName(i));
      this.pieceLayer.append(img);
      this.pieces.set(i, img);
    }
    if (animate && lastMove) {
      const img = this.pieces.get(sqIdx(lastMove[1]));
      if (img) {
        img.classList.add('no-anim');
        this.place(img, lastMove[0]);
        void img.offsetWidth;
        img.classList.remove('no-anim');
        this.place(img, lastMove[1]);
      }
    }
    this.selected = null;
    this.currentDests = [];
    const dests = keep ? this.h.dests(keep) : [];
    if (keep && dests.length) {
      this.selected = keep;
      this.currentDests = dests;
    }
    const d = this.drag;
    if (d) {
      const img = this.selected === d.from ? this.pieces.get(sqIdx(d.from)) : undefined;
      if (img) {
        d.img = img;
        if (d.moved) this.dragTo(d.x, d.y);
      } else this.drag = null;
    }
    this.drawSquares();
  }

  /** Show a queued premove, or none. */
  setPremove(m: [string, string] | null) {
    this.premove = m;
    this.drawSquares();
  }

  setControl(map: Control[] | null, tones: (Tone | null)[] = [], numbers = false, me: Color = 'w') {
    this.control = map ? { map, tones, numbers, me } : null;
    this.drawSquares();
  }

  setMarks(marks: Mark[]) {
    this.marks = marks;
    this.drawSquares();
  }

  setArrows(arrows: Arrow[]) {
    this.arrows = arrows;
    this.drawArrows();
  }

  deselect() {
    this.select(null);
  }

  /** Ask which piece to promote to; resolves null if dismissed. */
  askPromotion(color: Color, sq: string): Promise<string | null> {
    return new Promise((resolve) => {
      this.promo.textContent = '';
      this.promo.classList.remove('hidden');
      // One column over the promotion file, queen on the promotion square.
      const [col, row] = this.xy(sq);
      const down = row === 0;
      const box = document.createElement('div');
      box.className = `promo-col${down ? '' : ' up'}`;
      box.style.left = `${col * 12.5}%`;
      box.style.top = `${(down ? row : row - 3) * 12.5}%`;
      const close = (choice: string | null) => {
        this.promo.classList.add('hidden');
        this.promo.textContent = '';
        window.removeEventListener('keydown', onKey, true);
        resolve(choice);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        close(null);
      };
      window.addEventListener('keydown', onKey, true);
      const names: Record<string, string> = { q: 'Queen', n: 'Knight', r: 'Rook', b: 'Bishop' };
      for (const t of ['q', 'n', 'r', 'b']) {
        const btn = document.createElement('button');
        btn.className = 'promo-choice';
        btn.title = btn.ariaLabel = names[t];
        const img = document.createElement('img');
        img.src = ASSET({ type: t, color });
        img.alt = '';
        btn.append(img);
        btn.addEventListener('pointerdown', (e) => e.stopPropagation());
        btn.addEventListener('click', () => close(t));
        box.append(btn);
      }
      this.promo.append(box);
      (box.firstElementChild as HTMLElement).focus({ preventScroll: true });
      this.promo.onpointerdown = (e) => {
        e.stopPropagation();
        close(null);
      };
    });
  }

  // ---- drawing ------------------------------------------------------------

  private place(el: HTMLElement, sq: string) {
    const [x, y] = this.xy(sq);
    el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  private drawSquares() {
    const destMap = new Map(this.currentDests.map((d) => [d.sq, d]));
    const markMap = new Map<string, Mark['kind'][]>();
    for (const m of this.marks) markMap.set(m.sq, [...(markMap.get(m.sq) ?? []), m.kind]);

    for (let i = 0; i < 64; i++) {
      const name = sqName(i);
      const s = this.squares[this.cell(i)];
      const t = this.tints[this.cell(i)];
      const l = this.labels[this.cell(i)];
      const light = ((i & 7) + (i >> 3)) % 2 === 1;
      const cls = ['sq', light ? 'light' : 'dark'];
      if (this.lastMove?.includes(name)) cls.push('last');
      if (this.check === name) cls.push('check');
      if (this.premove?.includes(name)) cls.push('premove');
      if (this.selected === name) cls.push('selected');
      const d = destMap.get(name);
      if (d) cls.push('dest', this.board[i] ? 'dest-capture' : 'dest-empty', d.safety ? `safe-${d.safety}` : 'safe-none');
      if (d?.premove) cls.push('pre');
      for (const k of markMap.get(name) ?? []) cls.push(`mark-${k}`);
      s.className = cls.join(' ');

      // Coordinates on the edge cells.
      const c = this.cell(i);
      s.dataset.file = (c >> 3) === 7 ? name[0] : '';
      l.dataset.rank = (c & 7) === 0 ? name[1] : '';

      if (this.control) {
        const ctl = this.control.map[i];
        const mine = this.control.me === 'w' ? ctl.w : ctl.b;
        const theirs = this.control.me === 'w' ? ctl.b : ctl.w;
        t.style.background = TONE_BG[this.control.tones[i] ?? 'none'];
        l.innerHTML = this.control.numbers && (mine || theirs)
          ? `<div class="badges">${mine ? `<span class="me">${mine}</span>` : ''}${theirs ? `<span class="op">${theirs}</span>` : ''}</div>`
          : '';
      } else {
        t.style.background = '';
        l.textContent = '';
      }
    }
  }

  /**
   * One arrow as a single closed polygon (shaft + head) so the translucent
   * fill never overlaps itself and the head always matches the shaft.
   */
  private arrowPolygon(from: string, to: string, cls: string, startGap: number): SVGPolygonElement | null {
    const shaft = 0.085; // half-width of the shaft
    const head = 0.24; // half-width of the head
    const headLen = 0.36;
    const tipGap = 0.08;
    const [x1, y1] = this.xy(from);
    const [x2, y2] = this.xy(to);
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (!len) return null;
    const ux = dx / len, uy = dy / len; // along the arrow
    const nx = -uy, ny = ux; // perpendicular
    const sx = x1 + 0.5 + ux * startGap, sy = y1 + 0.5 + uy * startGap;
    const tx = x2 + 0.5 - ux * tipGap, ty = y2 + 0.5 - uy * tipGap;
    const bx = tx - ux * headLen, by = ty - uy * headLen; // head base
    const pt = (x: number, y: number) => `${x.toFixed(3)},${y.toFixed(3)}`;
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    poly.setAttribute('points', [
      pt(sx + nx * shaft, sy + ny * shaft),
      pt(bx + nx * shaft, by + ny * shaft),
      pt(bx + nx * head, by + ny * head),
      pt(tx, ty),
      pt(bx - nx * head, by - ny * head),
      pt(bx - nx * shaft, by - ny * shaft),
      pt(sx - nx * shaft, sy - ny * shaft),
    ].join(' '));
    poly.setAttribute('class', cls);
    return poly;
  }

  private drawArrows() {
    this.svg.textContent = '';
    // Keep the tail of helper arrows clear of the moving piece.
    for (const a of this.arrows) {
      const poly = this.arrowPolygon(a.from, a.to, `arrow-${a.kind}`, 0.28);
      if (poly) this.svg.append(poly);
    }
    const shapes = [...this.shapes];
    const d = this.drawing;
    if (d?.to) shapes.push({ from: d.from, to: d.to, brush: d.brush });
    shapes.forEach((s, i) => {
      const pending = i === this.shapes.length; // the one still being drawn
      const cls = `shape shape-${s.brush}${pending ? ' pending' : ''}`;
      if (s.from === s.to) {
        const [x, y] = this.xy(s.from);
        const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        c.setAttribute('cx', `${x + 0.5}`);
        c.setAttribute('cy', `${y + 0.5}`);
        c.setAttribute('r', '0.46875');
        c.setAttribute('class', cls);
        this.svg.append(c);
      } else {
        const poly = this.arrowPolygon(s.from, s.to, cls, 0);
        if (poly) this.svg.append(poly);
      }
    });
  }

  // ---- drawings (right mouse button) ---------------------------------------

  private startDrawing(e: PointerEvent) {
    const sq = this.squareAt(e.clientX, e.clientY);
    if (!sq) return;
    e.preventDefault();
    // Drawing cancels any piece selection, as on lichess.
    if (this.selected) this.select(null);
    this.drawing = { from: sq, to: sq, brush: brushOf(e) };
    this.drawArrows();
  }

  private moveDrawing(e: PointerEvent) {
    const d = this.drawing;
    if (!d) return;
    const sq = this.squareAt(e.clientX, e.clientY);
    const brush = brushOf(e);
    if (sq === d.to && brush === d.brush) return;
    d.to = sq;
    d.brush = brush;
    this.drawArrows();
  }

  private endDrawing() {
    const d = this.drawing;
    if (!d) return;
    this.drawing = null;
    if (d.to) {
      // Drawing the same shape again removes it; a new brush recolors it.
      const i = this.shapes.findIndex((s) => s.from === d.from && s.to === d.to);
      const same = i >= 0 && this.shapes[i].brush === d.brush;
      if (i >= 0) this.shapes.splice(i, 1);
      if (!same) this.shapes.push({ from: d.from, to: d.to, brush: d.brush });
    }
    this.drawArrows();
  }

  private clearShapes() {
    if (!this.shapes.length) return;
    this.shapes = [];
    this.drawArrows();
  }

  // ---- input --------------------------------------------------------------

  private select(sq: string | null) {
    this.selected = sq;
    this.currentDests = sq ? this.h.dests(sq) : [];
    this.h.onSelect?.(sq);
    this.drawSquares();
  }

  private pointerDown(e: PointerEvent) {
    if (e.button === 2) {
      this.startDrawing(e);
      return;
    }
    if (e.button !== 0) return;
    // A left click wipes the drawings.
    this.clearShapes();
    const sq = this.squareAt(e.clientX, e.clientY);
    if (!sq) return;
    if (this.selected && this.currentDests.some((d) => d.sq === sq)) {
      const from = this.selected;
      this.select(null);
      this.h.onMove(from, sq);
      return;
    }
    const dests = this.h.dests(sq);
    if (!dests.length) {
      this.select(null);
      return;
    }
    e.preventDefault();
    const wasSelected = this.selected === sq;
    if (!wasSelected) this.select(sq);
    const img = this.pieces.get(sqIdx(sq));
    if (img) this.drag = { from: sq, img, moved: false, x0: e.clientX, y0: e.clientY, wasSelected, x: e.clientX, y: e.clientY };
  }

  private pointerMove(e: PointerEvent) {
    this.moveDrawing(e);
    const d = this.drag;
    if (!d) return;
    d.x = e.clientX;
    d.y = e.clientY;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 4) return;
    d.moved = true;
    this.dragTo(e.clientX, e.clientY);
  }

  private dragTo(x: number, y: number) {
    const d = this.drag!;
    const r = this.el.getBoundingClientRect();
    const size = r.width / 8;
    d.img.classList.add('dragging');
    d.img.style.transform = `translate(${x - r.left - size / 2}px, ${y - r.top - size / 2}px)`;
  }

  private pointerUp(e: PointerEvent) {
    if (e.button === 2) {
      this.endDrawing();
      return;
    }
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    d.img.classList.remove('dragging');
    this.place(d.img, d.from);
    if (!d.moved) {
      // A click: select on the first one, deselect on a second one.
      if (d.wasSelected) this.select(null);
      return;
    }
    const sq = this.squareAt(e.clientX, e.clientY);
    const dest = sq && sq !== d.from ? this.currentDests.find((x) => x.sq === sq) : undefined;
    if (sq && dest) {
      // Show the piece on its target while the move is processed; a premove
      // leaves it where it stands, as the move is only queued.
      d.img.classList.add('no-anim');
      if (!dest.premove) this.place(d.img, sq);
      this.select(null);
      this.h.onMove(d.from, sq);
    } else if (sq !== d.from) {
      this.select(null);
    }
  }
}
