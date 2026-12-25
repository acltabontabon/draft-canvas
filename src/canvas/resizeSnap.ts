import { familyKindOf } from '../document/dataStoreGeometry';
import { minSizeFor } from '../document/factory';
import type { DraftNode } from '../document/types';
import { naturalSequenceSizeFor, noteLayout, sizingContext } from '../nodes/describe';
import type { Rect } from '../edges/routing';
import { computeSnap, SNAP_THRESHOLD, type Guide } from './snapping';

/** Tagged notes need their tag plus one body line; the generic floor only fits a plain note. */
export function minResizeSizeFor(node: Pick<DraftNode, 'type' | 'noteKind' | 'sequence' | 'text'> & Pick<Partial<DraftNode>, 'serviceKind' | 'componentKind'>): { width: number; height: number } {
  const min = minSizeFor(node.type, familyKindOf(node));
  // A sequence resizes down to what it holds and no further.
  if (node.type === 'sequence') {
    const needed = naturalSequenceSizeFor(node, sizingContext());
    return { width: Math.max(min.width, needed.width), height: Math.max(min.height, needed.height) };
  }
  if (node.type !== 'note') return min;
  const geo = noteLayout(node);
  return { ...min, height: Math.max(min.height, Math.ceil(geo.top + geo.lineHeight + geo.bottom)) };
}

export interface SizeLimits {
  min: { width: number; height: number };
  max: { width: number; height: number };
}

/** A shape resting while another is resized or drawn. */
export interface Neighbour extends Rect {
  /** Of its own family, so it may take this one's width or height as well as line up with it. */
  peer?: boolean;
}

/** What a shape's size is compared with: a boundary with boundaries, words with words. A Junction is
 *  one size and a sequence as big as what it holds, so neither gives a size or takes one. */
function familyOf(type: DraftNode['type']): string | null {
  if (type === 'ellipse' || type === 'sequence') return null;
  return type === 'group' || type === 'text' || type === 'note' || type === 'code' ? type : 'shape';
}

/** Every other shape, as a resize or a drawing of this one meets it. */
export function neighboursOf(nodes: readonly DraftNode[], shape: Pick<DraftNode, 'id' | 'type'>): Neighbour[] {
  const family = familyOf(shape.type);
  return nodes.flatMap(({ id, type, x, y, width, height }) =>
    id === shape.id ? [] : { x, y, width, height, peer: family !== null && familyOf(type) === family });
}

/** The neighbour whose width (or height) this one is nearest to having, and what it is short of it. */
function sameSize(rect: Rect, side: 'width' | 'height', neighbours: readonly Neighbour[], limits: SizeLimits, threshold: number): { delta: number; shape: Rect } | null {
  let best: { delta: number; away: number; shape: Rect } | null = null;
  for (const shape of neighbours) {
    const delta = shape[side] - rect[side];
    if (!shape.peer || Math.abs(delta) > threshold || shape[side] < limits.min[side] || shape[side] > limits.max[side]) continue;
    const away = Math.hypot(shape.x + shape.width / 2 - rect.x - rect.width / 2, shape.y + shape.height / 2 - rect.y - rect.height / 2);
    const nearer = best ? Math.abs(delta) - Math.abs(best.delta) : -1;
    if (!best || nearer < -0.01 || (nearer < 0.01 && away < best.away)) best = { delta, away, shape };
  }
  return best;
}

/** How far outside a shape its measured size is drawn, in snap reaches: clear of the grips on its edge. */
const SIZE_MARK_OFFSET = 2.4;

/** The width (or height) both of these have, measured under (or beside) each. */
function sizeGuides(side: 'width' | 'height', shapes: readonly Rect[], threshold: number): Guide[] {
  const label = String(Math.round(shapes[0]![side]));
  const off = threshold * SIZE_MARK_OFFSET;
  return shapes.map((shape) =>
    side === 'width'
      ? { axis: 'y', kind: 'size', at: shape.y + shape.height + off, from: shape.x, to: shape.x + shape.width, label }
      : { axis: 'x', kind: 'size', at: shape.x + shape.width + off, from: shape.y, to: shape.y + shape.height, label });
}

/** Below this, an edge counts as where it started (sub-pixel noise from zoomed pointer maths). */
const MOVED = 0.5;

/**
 * A Junction pulled to a new width: it grows round its middle, which is the point every line to it
 * runs through. Grown from the far corner, as a box is, it took that point along and put a step in
 * each of them. The corner under the pointer stays under it, so the size changes by twice as much.
 */
export function aroundItsMiddle(node: Rect, width: number, limits: SizeLimits): Rect {
  const most = Math.floor((limits.max.width - node.width) / 2);
  const least = -Math.floor((node.width - limits.min.width) / 2);
  const by = Math.max(least, Math.min(most, Math.round(width - node.width)));
  return { x: node.x - by, y: node.y - by, width: node.width + 2 * by, height: node.height + 2 * by };
}

/**
 * Snaps a resize in progress. Only the edges the handle is actually moving snap — the far edges stay
 * exactly where the gesture started — found by comparing against the rect the node had when it
 * began: a top-right handle moves the top and right edges, so `x` never changes and `y` does.
 * (React Flow's own changes can't say this: it reports a position change whenever either axis
 * moves, carrying the other axis unchanged.)
 *
 * A snap that would take the size outside `limits` is dropped for that axis rather than clamped,
 * so the edge never lands short of the guide it shows. An edge already on a line shows its guide as
 * one pulled onto it does: the guide went out at the very pixel the two lined up.
 *
 * What is being changed is a size, so it also takes a neighbour's: as wide as the shape beside it, or
 * as tall, whichever of the two is nearer, that or a line to stop at. A size is shown measured on
 * both shapes.
 *
 * `threshold` is in canvas units: `snapReach(zoom).threshold`, which is the same 6 screen pixels at
 * every zoom. The default is that at zoom 1.
 */
export function snapResize(
  start: Rect,
  rect: Rect,
  statics: readonly Neighbour[],
  limits: SizeLimits,
  threshold = SNAP_THRESHOLD,
): { rect: Rect; guides: Guide[] } {
  if (statics.length === 0) return { rect, guides: [] };
  const guides: Guide[] = [];
  const snapped = { ...rect };
  const sizes: { side: 'width' | 'height'; shape: Rect }[] = [];

  for (const [axis, side] of [['x', 'width'], ['y', 'height']] as const) {
    const nearMoved = Math.abs(rect[axis] - start[axis]) > MOVED;
    const farMoved = Math.abs(rect[axis] + rect[side] - (start[axis] + start[side])) > MOVED;
    if (!nearMoved && !farMoved) continue;

    const snap = computeSnap({ ...rect, [axis]: nearMoved ? rect[axis] : rect[axis] + rect[side], [side]: 0 }, statics, threshold);
    const lines = snap.guides.filter((guide) => guide.axis === axis);
    const pull = axis === 'x' ? snap.dx : snap.dy;
    // Both are said as what they add to the size: a left or top edge drawn outwards makes it bigger.
    const toLine = nearMoved ? -pull : pull;
    const line = lines.length > 0 && rect[side] + toLine >= limits.min[side] && rect[side] + toLine <= limits.max[side] ? toLine : null;
    const match = sameSize(rect, side, statics, limits, threshold);
    const change = match && (line === null || Math.abs(match.delta) < Math.abs(line)) ? match.delta : line;
    if (change === null) continue;

    snapped[side] = rect[side] + change;
    if (nearMoved) snapped[axis] = rect[axis] - change;
    if (line !== null && Math.abs(line - change) < 0.01) guides.push(...lines);
    if (match && Math.abs(match.delta - change) < 0.01) sizes.push({ side, shape: match.shape });
  }

  for (const { side, shape } of sizes) guides.push(...sizeGuides(side, [snapped, shape], threshold));
  return { rect: snapped, guides };
}
