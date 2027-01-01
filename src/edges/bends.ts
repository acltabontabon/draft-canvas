import { isFloor } from '../document/folding';
import type { DraftDocument, DraftEdge, DraftNode, DraftPoint } from '../document/types';
import { connectorRoutes } from './connectorRoutes';
import { flattenPath, runsThroughEnds } from './routing';
import { fractionAlong } from './waypoints';

type Room = Pick<DraftDocument, 'nodes' | 'edges'>;

/** How much further out of its way a line may go through somebody's bends than it already did. */
const MORE_DETOUR = 48;
/** How far off a shape's box a bend must be for a line to leave the shape and still turn there. */
const OFF_SHAPE = 16;

/** How far a connector goes, and past what: null when it has no line. */
function drawn(edge: DraftEdge, room: Room): { length: number; path: string } | null {
  const path = connectorRoutes(edge, room, 'transient')?.request.d;
  if (!path) return null;
  const points = flattenPath(path);
  let length = 0;
  for (let index = 1; index < points.length; index += 1) length += Math.hypot(points[index]!.x - points[index - 1]!.x, points[index]!.y - points[index - 1]!.y);
  return { length, path };
}

/** How much further a connector goes through its bends than the router would take it. */
function detourOf(edge: DraftEdge, room: Room): number {
  const bent = drawn(edge, room);
  const plain = drawn({ ...edge, waypoints: undefined }, room);
  return bent && plain ? Math.max(0, bent.length - plain.length) : 0;
}

/** Whether a connector's bends still take it where it goes: over no other shape, and no more than
 *  `detour` out of its way. */
function serve(edge: DraftEdge, room: Room, detour: number): boolean {
  const line = drawn(edge, room);
  if (!line) return false;
  const over = (node: DraftNode) => !isFloor(node) && node.id !== edge.source && node.id !== edge.target && runsThroughEnds(line.path, node, node);
  return !room.nodes.some(over) && detourOf(edge, room) <= detour;
}

/**
 * `after`, a room in which connectors join something else than they did in `before`, with the bends
 * somebody placed kept only where they still serve the line they are on.
 *
 * They were placed between two other shapes. Kept whatever the line was pointed at next, one that
 * went over the top of a row came down through the shape it used to end at, and one taken to the
 * other side of the diagram set off the wrong way first. Dropped every time, a line moved to the
 * shape next door lost the way round it had been given.
 *
 * `was` is the connector as it stood in `before`; `ids`, the ones that came of it.
 */
export function withBendsThatServe(before: Room, after: DraftDocument, was: DraftEdge, ids: readonly string[]): DraftDocument {
  if (!was.waypoints?.length) return after;
  const detour = detourOf(was, before) + MORE_DETOUR;
  const idle = new Set(ids.filter((id) => {
    const edge = after.edges.find((entry) => entry.id === id);
    return edge?.waypoints !== undefined && !serve(edge, after, detour);
  }));
  if (idle.size === 0) return after;
  return {
    ...after,
    edges: after.edges.map((edge) => {
      if (!idle.has(edge.id)) return edge;
      const next = { ...edge };
      delete next.waypoints;
      return next;
    }),
  };
}

/** The bends of a connector on either side of `shape`, which has been put into it: those the first
 *  leg passes, then those the second does. One under the shape itself is neither's. */
export function bendsRound(edge: DraftEdge, room: Room, shape: DraftNode): [DraftPoint[], DraftPoint[]] {
  const path = edge.waypoints?.length ? connectorRoutes(edge, room, 'transient')?.request.d : undefined;
  if (!path) return [[], []];
  const points = flattenPath(path);
  const middle = fractionAlong(points, { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 });
  const clear = edge.waypoints!.filter(
    (point) =>
      point.x < shape.x - OFF_SHAPE || point.x > shape.x + shape.width + OFF_SHAPE || point.y < shape.y - OFF_SHAPE || point.y > shape.y + shape.height + OFF_SHAPE,
  );
  return [clear.filter((point) => fractionAlong(points, point) < middle), clear.filter((point) => fractionAlong(points, point) >= middle)];
}
