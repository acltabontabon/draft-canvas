/** A real number — not NaN, not ±Infinity, not a numeric string. For data read back from disk or a file. */
export const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** `n` held within `[min, max]`. */
export const clamp = (n: number, min: number, max: number): number => Math.max(min, Math.min(max, n));

/** An axis-aligned box: a node, a rect, a bounds, a panel on screen. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** `box` grown by `by` on every side (shrunk, for a negative `by`). */
export const inflate = (box: Box, by: number): Box => ({
  x: box.x - by,
  y: box.y - by,
  width: box.width + by * 2,
  height: box.height + by * 2,
});

/** A polyline as thin boxes, one per segment: how a line takes part in box-overlap tests. */
export function segmentBoxes(points: readonly { x: number; y: number }[], thickness: number): Box[] {
  const boxes: Box[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const x = Math.min(a.x, b.x) - thickness / 2;
    const y = Math.min(a.y, b.y) - thickness / 2;
    boxes.push({ x, y, width: Math.abs(a.x - b.x) + thickness, height: Math.abs(a.y - b.y) + thickness });
  }
  return boxes;
}

/** The middle of an axis-aligned box — a node, a rect, a bounds. */
export function centerOf(box: Box): { x: number; y: number } {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The area two axis-aligned boxes share — 0 when they only touch or don't meet at all. */
export function overlapArea(a: Box, b: Box): number {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return width * height;
}

/** Whether a point lies inside (or on the edge of) an axis-aligned box. */
export function pointInBox(point: { x: number; y: number }, box: Box): boolean {
  return point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height;
}
