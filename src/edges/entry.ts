/**
 * The mark where a connector meets a Boundary: a small ring just inside its edge, at either end.
 *
 * A line that ends at a shape ends at the thing it means. One that ends at a Boundary goes in or
 * comes out, and which of the things inside it is meant is not said; without a mark it looked like
 * a line somebody let go of too soon. The ring is a way through, drawn on the inside so the arrowhead
 * keeps its own place. It is paint only: no route, anchor or hit area knows about it. A collapsed
 * Boundary has no inside to go into: its lines end at it, and name what they lead to.
 *
 * Shared by both connector renderers (`canvas/DraftEdgeView.tsx`, `edges/describe.ts`).
 */
import { isFloor } from '../document/folding';
import type { DraftNode } from '../document/types';
import type { Side } from './routing';

export const ENTRY_RADIUS = 3.5;
export const ENTRY_WIDTH = 1.5;
/** From the edge to the ring's centre: clear of the edge's own line. */
const INSET = ENTRY_RADIUS + 3;

interface End {
  x: number;
  y: number;
  side: Side;
}

const INWARD: Record<Side, { x: number; y: number }> = {
  left: { x: 1, y: 0 },
  right: { x: -1, y: 0 },
  top: { x: 0, y: 1 },
  bottom: { x: 0, y: -1 },
};

/** The rings one connector wears, source first. None for a line between two shapes. */
export function entryRings(
  source: Pick<DraftNode, 'type' | 'folded'> | undefined,
  target: Pick<DraftNode, 'type' | 'folded'> | undefined,
  ends: { source: End; target: End },
): { x: number; y: number }[] {
  const [from, to] = [source !== undefined && isFloor(source), target !== undefined && isFloor(target)];
  if (!from && !to) return [];
  const at = (end: End) => ({ x: end.x + INWARD[end.side].x * INSET, y: end.y + INWARD[end.side].y * INSET });
  return [...(from ? [at(ends.source)] : []), ...(to ? [at(ends.target)] : [])];
}
