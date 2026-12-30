/**
 * The mark where a connector meets a Boundary: a small ring just inside its edge, at either end.
 *
 * A line that ends at a shape ends at the thing it means. One that ends at a Boundary goes in or
 * comes out, and which of the things inside it is meant is not said; without a mark it looked like
 * a line somebody let go of too soon. The ring is a way through, drawn on the inside so the arrowhead
 * keeps its own place. It is paint only: no route, anchor or hit area knows about it.
 *
 * Shared by both connector renderers (`canvas/DraftEdgeView.tsx`, `edges/describe.ts`).
 */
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
  source: Pick<DraftNode, 'type'> | undefined,
  target: Pick<DraftNode, 'type'> | undefined,
  ends: { source: End; target: End },
): { x: number; y: number }[] {
  if (source?.type !== 'group' && target?.type !== 'group') return [];
  const at = (end: End) => ({ x: end.x + INWARD[end.side].x * INSET, y: end.y + INWARD[end.side].y * INSET });
  return [...(source?.type === 'group' ? [at(ends.source)] : []), ...(target?.type === 'group' ? [at(ends.target)] : [])];
}
