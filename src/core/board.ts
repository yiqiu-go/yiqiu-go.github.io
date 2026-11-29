// Board rules: placement, captures, simple ko, chains.
// Coordinates: x = column (0 = left), y = row (0 = top), same as SGF.

export type Color = 'B' | 'W';
export type Point = { x: number; y: number };

export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;

const GTP_COLS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ';

export function other(c: Color): Color {
  return c === 'B' ? 'W' : 'B';
}

export function stoneOf(c: Color): number {
  return c === 'B' ? BLACK : WHITE;
}

export function toGtp(p: Point | null, size: number): string {
  if (!p) return 'pass';
  return GTP_COLS[p.x] + String(size - p.y);
}

export function fromGtp(s: string, size: number): Point | null {
  const t = s.trim().toUpperCase();
  if (t === 'PASS') return null;
  const x = GTP_COLS.indexOf(t[0]);
  const row = Number(t.slice(1));
  if (x < 0 || x >= size || !(row >= 1 && row <= size)) throw new Error('bad GTP coordinate: ' + s);
  return { x, y: size - row };
}

export type Chain = { color: number; stones: number[]; libs: Set<number> };

export class Board {
  readonly size: number;
  readonly cells: Int8Array;
  ko: number = -1; // index of the point forbidden by simple ko, -1 if none

  constructor(size: number, cells?: Int8Array) {
    this.size = size;
    this.cells = cells ? new Int8Array(cells) : new Int8Array(size * size);
  }

  clone(): Board {
    const b = new Board(this.size, this.cells);
    b.ko = this.ko;
    return b;
  }

  idx(x: number, y: number): number {
    return y * this.size + x;
  }

  pt(i: number): Point {
    return { x: i % this.size, y: Math.floor(i / this.size) };
  }

  neighbors(i: number): number[] {
    const n = this.size;
    const x = i % n;
    const y = (i - x) / n;
    const out: number[] = [];
    if (x > 0) out.push(i - 1);
    if (x < n - 1) out.push(i + 1);
    if (y > 0) out.push(i - n);
    if (y < n - 1) out.push(i + n);
    return out;
  }

  chainAt(i: number): Chain {
    const color = this.cells[i];
    const stones: number[] = [];
    const libs = new Set<number>();
    const seen = new Set<number>([i]);
    const stack = [i];
    while (stack.length) {
      const k = stack.pop()!;
      stones.push(k);
      for (const nb of this.neighbors(k)) {
        const v = this.cells[nb];
        if (v === EMPTY) libs.add(nb);
        else if (v === color && !seen.has(nb)) { seen.add(nb); stack.push(nb); }
      }
    }
    return { color, stones, libs };
  }

  chains(): Chain[] {
    const seen = new Uint8Array(this.cells.length);
    const out: Chain[] = [];
    for (let i = 0; i < this.cells.length; i++) {
      if (this.cells[i] === EMPTY || seen[i]) continue;
      const ch = this.chainAt(i);
      for (const s of ch.stones) seen[s] = 1;
      out.push(ch);
    }
    return out;
  }

  /** Place a setup stone (no captures, no ko). */
  setup(p: Point, c: Color): void {
    this.cells[this.idx(p.x, p.y)] = stoneOf(c);
  }

  /**
   * Play a move. Returns the captured stone indices, or null if the move is illegal
   * (occupied, ko, or suicide). Passing is always legal and clears ko.
   */
  play(p: Point | null, c: Color): number[] | null {
    if (!p) { this.ko = -1; return []; }
    const i = this.idx(p.x, p.y);
    if (this.cells[i] !== EMPTY || i === this.ko) return null;
    const me = stoneOf(c);
    const opp = 3 - me;
    this.cells[i] = me;
    const captured: number[] = [];
    for (const nb of this.neighbors(i)) {
      if (this.cells[nb] !== opp) continue;
      const ch = this.chainAt(nb);
      if (ch.libs.size === 0) for (const s of ch.stones) { this.cells[s] = EMPTY; captured.push(s); }
    }
    const mine = this.chainAt(i);
    if (mine.libs.size === 0) { this.cells[i] = EMPTY; return null; }
    // Simple ko: captured exactly one stone with a lone stone that now has exactly one liberty.
    this.ko = (captured.length === 1 && mine.stones.length === 1 && mine.libs.size === 1) ? captured[0] : -1;
    return captured;
  }
}
