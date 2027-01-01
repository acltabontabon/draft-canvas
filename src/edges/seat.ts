import { bandOf, bandPoint } from '../document/queueGeometry';
import type { DraftDocument, DraftEdge, DraftNode, DraftPoint } from '../document/types';
import { bendsRound } from './bends';
import { connectorRoutes } from './connectorRoutes';
import { flattenPath } from './routing';

/** Halfway along a connector as it is drawn: where a step goes on one somebody bent by hand. */
export function middleOfLine(doc: DraftDocument, edge: DraftEdge): DraftPoint | undefined {
  const path = connectorRoutes(edge, doc, 'transient')?.request.d;
  if (!path) return undefined;
  const points = flattenPath(path);
  const lengths = points.slice(1).map((point, index) => Math.hypot(point.x - points[index]!.x, point.y - points[index]!.y));
  let left = lengths.reduce((sum, length) => sum + length, 0) / 2;
  for (const [index, length] of lengths.entries()) {
    if (left <= length && length > 0) {
      const [a, b] = [points[index]!, points[index + 1]!];
      return { x: a.x + ((b.x - a.x) * left) / length, y: a.y + ((b.y - a.y) * left) / length };
    }
    left -= length;
  }
  return points[0];
}

/**
 * Where a shape let go over a connector stands once it is in the middle of it: moved across the line,
 * never along it, until its own connection points are on it, so what ran straight between two shapes
 * runs straight through the third.
 *
 * It is let go with its middle on the line. The points of a Queue or a Data Store are up on its
 * drawing, over the name, so both halves of a level arrow came out with a step in them.
 *
 * `bends` are the turns somebody gave the line, on either side of where the shape now stands.
 */
export function seatOnLine(doc: DraftDocument, edgeId: string, shape: DraftNode): { x: number; y: number; bends?: [DraftPoint[], DraftPoint[]] } {
  const here = { x: shape.x, y: shape.y };
  // Without the shape itself, which the line would go round.
  const others = { nodes: doc.nodes.filter((node) => node.id !== shape.id), edges: doc.edges };
  const edge = doc.edges.find((entry) => entry.id === edgeId);
  const path = edge && connectorRoutes(edge, others, 'transient')?.request.d;
  if (!path) return here;
  const centre = { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 };
  const band = bandOf(shape);
  const points = flattenPath(path);
  const near = Math.min(shape.width, shape.height) / 2;
  let nearest = Infinity;
  let seat = here;
  for (let index = 1; index < points.length; index += 1) {
    const [a, b] = [points[index - 1]!, points[index]!];
    const level = Math.abs(a.y - b.y) < 0.5;
    // A slope, or the turn of a corner, has no level to be put on.
    if (!level && Math.abs(a.x - b.x) >= 0.5) continue;
    const across = { x: Math.max(Math.min(a.x, b.x) - centre.x, 0, centre.x - Math.max(a.x, b.x)), y: Math.max(Math.min(a.y, b.y) - centre.y, 0, centre.y - Math.max(a.y, b.y)) };
    // Clear of this stretch, or past the end of it. Held near its side, a wide shape is still over a
    // line that runs down through it, though its middle is a long way off.
    if (across.x > (level ? near : shape.width / 2) || across.y > (level ? shape.height / 2 : near)) continue;
    const away = Math.hypot(across.x, across.y);
    if (away >= nearest) continue;
    nearest = away;
    seat = level
      ? { x: shape.x, y: Math.round(shape.y + a.y - bandPoint(shape, band, 'left', 0.5)) }
      : { x: Math.round(shape.x + a.x - bandPoint(shape, band, 'top', 0.5)), y: shape.y };
  }
  // Over a slope, or past what is straight of the line, it is left where it was let go.
  return edge.waypoints?.length ? { ...seat, bends: bendsRound(edge, others, { ...shape, ...seat }) } : seat;
}
