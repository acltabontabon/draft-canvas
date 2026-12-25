import type { Rect } from '../edges/routing';
import { snapResize, type Neighbour, type SizeLimits } from './resizeSnap';
import type { Guide } from './snapping';

type Point = { x: number; y: number };

/**
 * The box a drag from `from` to `to` draws. The corner it was started from stays where it was
 * pressed, and the two edges being drawn are pulled onto the lines of the shapes around, as a resize
 * of it would be. Never smaller than the shape can be resized to: it grows the way the drag went.
 */
export function drawnBox(from: Point, to: Point, limits: SizeLimits, statics: readonly Neighbour[], threshold: number): { rect: Rect; guides: Guide[] } {
  const free: Rect = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) };
  const { rect, guides } = snapResize({ x: from.x, y: from.y, width: 0, height: 0 }, free, statics, limits, threshold);
  const width = Math.min(Math.max(rect.width, limits.min.width), limits.max.width);
  const height = Math.min(Math.max(rect.height, limits.min.height), limits.max.height);
  return {
    rect: { x: to.x < from.x ? from.x - width : from.x, y: to.y < from.y ? from.y - height : from.y, width, height },
    guides,
  };
}
