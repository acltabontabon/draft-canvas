/**
 * How a path held in reserve is drawn (`kind: 'failover'`): a pale lane along the connector's own
 * path with a hairline down it and an open arrowhead. The lane is the route kept open; the hairline
 * says nothing travels it yet. While an outage walk brings the path into use the hairline is drawn
 * at the weight any connector has, which is the whole of the change: the lane was there all along.
 *
 * The lane is the proposed sleeve's geometry (`edges/proposed.ts`) without its hatching: the same
 * path string the line draws, wobble and crossing bridges included, square-ended so it stops where
 * the line meets a shape, the connector's colour at an opacity so a Boundary's fill or a
 * transparent export's page shows through. No mask and no canvas-coloured stroke, for the reasons
 * that file records. A proposed connector held in reserve wears the sleeve alone: hatching over a
 * lane would be mud, and the hairline and open head still say what it is.
 *
 * Not a dash and not a colour: dashes are taken (`kindStyle.ts`), and colour is the person's.
 * Shared by both connector renderers (`canvas/DraftEdgeView.tsx`, `edges/describe.ts`) and the
 * legend.
 */
import type { DraftEdge } from '../document/types';
import { proposedSleeve } from './proposed';

/** How much of the connector's colour the lane shows. Enough to read on a tinted Boundary in both themes. */
export const RESERVE_LANE_OPACITY = 0.2;

export function heldInReserve(edge: Pick<DraftEdge, 'kind'>): boolean {
  return edge.kind === 'failover';
}

/** The lane's width for a line of `width`: the sleeve's, so the two treatments sit in one rhythm. */
export function reserveLane(width: number): number {
  return proposedSleeve(width);
}

/** The hairline's weight for a line of `width`: the reply line's, the lightest a connector is drawn. */
export function reserveLine(width: number): number {
  return Math.max(1.1, Math.round(width * 0.6 * 100) / 100);
}
