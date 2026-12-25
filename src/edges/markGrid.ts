/**
 * Everything drawn in a view, looked up by where it is: what the plans that move a connector's words
 * (`wordsPlan.ts`, `replyLabels.ts`) ask at every place they try.
 */
import type { Rect } from './routing';

/** One thing words keep off: a stretch of a line from `a` to `b`, or a box (`a` and `b` are its own). */
export interface GridMark {
  a: { x: number; y: number };
  b: { x: number; y: number };
  box: Rect;
  /** The cells it is filed in, once it has been. */
  cells?: readonly number[];
  /** The number of the grid it is in; 0 once it has been taken out. */
  grid?: number;
}

/** Cell size, in flow units: about a caption's width. */
const CELL = 128;

/** Cells as one number, so a lookup allocates no string. Cells are far inside ±32768. */
const keyOf = (x: number, y: number) => (x + 0x8000) * 0x10000 + y + 0x8000;

function cellsOf({ a, b, box }: GridMark): number[] {
  const cells: number[] = [];
  const x1 = Math.floor((box.x + box.width) / CELL);
  // A slanting stretch is filed only in the cells it passes through, not all those of its box: two
  // shapes thousands of units apart would file it in a million.
  const slants = a !== b && box.width > CELL && box.height > CELL;
  for (let x = Math.floor(box.x / CELL); x <= x1; x += 1) {
    let [top, bottom] = [box.y, box.y + box.height];
    if (slants) {
      const at = (px: number) => a.y + ((b.y - a.y) * (Math.min(box.x + box.width, Math.max(box.x, px)) - a.x)) / (b.x - a.x);
      [top, bottom] = [Math.min(at(x * CELL), at((x + 1) * CELL)), Math.max(at(x * CELL), at((x + 1) * CELL))];
    }
    const y1 = Math.floor(bottom / CELL);
    for (let y = Math.floor(top / CELL); y <= y1; y += 1) cells.push(keyOf(x, y));
  }
  return cells;
}

let grids = 0;

export class MarkGrid<M extends GridMark> {
  private readonly cells = new Map<number, M[]>();
  private readonly number = (grids += 1);

  add(mark: M): void {
    mark.grid = this.number;
    for (const key of (mark.cells ??= cellsOf(mark))) {
      const cell = this.cells.get(key);
      if (cell) cell.push(mark);
      else this.cells.set(key, [mark]);
    }
  }

  remove(mark: M): void {
    if (!this.has(mark)) return;
    mark.grid = 0;
    for (const key of mark.cells!) {
      const cell = this.cells.get(key)!;
      cell.splice(cell.indexOf(mark), 1);
    }
  }

  has(mark: M): boolean {
    return mark.grid === this.number;
  }

  /** Whether anything near `box` answers `test`. */
  some(box: Rect, test: (mark: M) => boolean): boolean {
    return this.find(box, test) !== undefined;
  }

  /** The first thing near `box` that answers `test`; a mark in several cells may be asked more than once. */
  find(box: Rect, test: (mark: M) => boolean): M | undefined {
    const x1 = Math.floor((box.x + box.width) / CELL);
    const y1 = Math.floor((box.y + box.height) / CELL);
    for (let x = Math.floor(box.x / CELL); x <= x1; x += 1) {
      for (let y = Math.floor(box.y / CELL); y <= y1; y += 1) {
        const cell = this.cells.get(keyOf(x, y));
        if (cell) for (const mark of cell) if (test(mark)) return mark;
      }
    }
    return undefined;
  }
}
