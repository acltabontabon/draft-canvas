import { foldedAway, isFloor, shownNodes } from './folding';
import { inkAbsolutePoints, inkOf, translateInk } from './ink';
import { LIMITS } from './limits';
import { clamp } from '../lib/math';
import type { DraftDocument, DraftNode } from './types';

/**
 * Making room: everything past a line across the view moves away from it (or back toward it), the
 * way pushing books along a shelf opens a gap without touching the ones before it. A boundary the
 * line passes through stretches with what it holds; a connector's own bends past the line go along.
 * Nothing before the line moves, and nothing is laid out again. A collapsed boundary is a shape like any
 * other: it moves whole, and what is inside it with it (`collapse.ts`'s `keepFolded`).
 */

export type RoomAxis = 'x' | 'y';

export interface RoomPush {
  /** `x`: the line is vertical and what is to its right moves. `y`: horizontal, what is below. */
  axis: RoomAxis;
  /** Where the line is, in room coordinates. */
  at: number;
  /** How far to move: positive opens room, negative closes it. */
  delta: number;
}

/** What is left of a boundary the line passes through when room is closed up inside it. */
const BOUNDARY_KEEPS = 48;

const startOf = (node: DraftNode, axis: RoomAxis) => (axis === 'x' ? node.x : node.y);
const sizeOf = (node: DraftNode, axis: RoomAxis) => (axis === 'x' ? node.width : node.height);

/** No further than the edge of the canvas, as a load keeps a position: pushed past it, a shape or a
 *  bend was moved back by the next open. */
const onCanvas = (value: number) => clamp(value, -LIMITS.maxCoordinate, LIMITS.maxCoordinate);

/**
 * How far room can be closed at this line before something would cross it: a distance, 0 or more.
 * Closing stops when the nearest shape past the line reaches it, so shapes never pile up or swap
 * sides — and with nothing past the line there is nothing to close.
 */
export function roomToClose(doc: Pick<DraftDocument, 'nodes'>, axis: RoomAxis, at: number): number {
  let room = Infinity;
  for (const node of shownNodes(doc.nodes)) {
    const start = startOf(node, axis);
    const end = start + sizeOf(node, axis);
    if (start >= at) room = Math.min(room, start - at);
    else if (isFloor(node) && end > at) room = Math.min(room, Math.max(0, end - at - BOUNDARY_KEEPS));
  }
  return Number.isFinite(room) ? room : 0;
}

/**
 * `delta` cut back to what the position-locked shapes allow. A locked shape stays put, so to the
 * shapes that do move it is a wall: one in the same row or column is pushed up to it and no
 * further, in either direction, and a shape inside a locked boundary is not pushed out of its
 * frame, nor a boundary off a locked shape it holds. The push is one distance for everything past
 * the line, so the nearest wall decides it.
 * `delta` itself when nothing is locked.
 */
function aroundLocked(doc: DraftDocument, axis: RoomAxis, at: number, delta: number): number {
  const shown = shownNodes(doc.nodes);
  const locked = shown.filter((node) => node.held === true);
  if (locked.length === 0 || delta === 0) return delta;
  const across: RoomAxis = axis === 'x' ? 'y' : 'x';
  const byId = new Map(locked.map((node) => [node.id, node]));
  // Boundaries with a locked shape somewhere inside them: pushed along, one would leave it behind.
  const all = new Map(doc.nodes.map((node) => [node.id, node]));
  const holding = new Set<string>();
  for (const node of locked) {
    for (let up = node.parentId; up !== undefined && !holding.has(up); up = all.get(up)?.parentId) holding.add(up);
  }
  let room = Math.abs(delta);
  for (const node of shown) {
    if (node.held === true || startOf(node, axis) < at) continue;
    if (holding.has(node.id)) return 0;
    const start = startOf(node, axis);
    const end = start + sizeOf(node, axis);
    const frame = node.parentId ? byId.get(node.parentId) : undefined;
    if (frame) {
      const within = delta > 0 ? startOf(frame, axis) + sizeOf(frame, axis) - end : start - startOf(frame, axis);
      room = Math.min(room, Math.max(0, within));
    }
    for (const wall of locked) {
      if (wall === frame || isFloor(wall)) continue;
      // Only what it would run into: a locked shape in another row is passed, not met.
      if (startOf(wall, across) >= startOf(node, across) + sizeOf(node, across) || startOf(wall, across) + sizeOf(wall, across) <= startOf(node, across)) continue;
      const wallStart = startOf(wall, axis);
      const wallEnd = wallStart + sizeOf(wall, axis);
      if (delta > 0 && wallStart >= end) room = Math.min(room, wallStart - end);
      else if (delta < 0 && wallEnd <= start) room = Math.min(room, start - wallEnd);
    }
  }
  return Math.sign(delta) * Math.floor(room);
}

export function makeRoom(doc: DraftDocument, push: RoomPush): DraftDocument {
  const { axis, at } = push;
  const delta = aroundLocked(doc, axis, at, Math.round(Math.max(push.delta, -roomToClose(doc, axis, at))));
  if (delta === 0) return doc;
  let changed = false;
  const away = foldedAway(doc.nodes);
  const nodes = doc.nodes.map((node) => {
    // A position-locked shape stays where it is; the rest of the diagram opens up around it.
    if (node.held === true || away.has(node.id)) return node;
    const start = startOf(node, axis);
    if (start >= at) {
      const moved = onCanvas(start + delta);
      if (moved === start) return node;
      changed = true;
      return axis === 'x' ? { ...node, x: moved } : { ...node, y: moved };
    }
    if (isFloor(node) && start + sizeOf(node, axis) > at) {
      // Stretched no bigger than a shape can be, for the same reason.
      const size = Math.min(sizeOf(node, axis) + delta, LIMITS.maxNodeSize);
      if (size === sizeOf(node, axis)) return node;
      changed = true;
      return axis === 'x' ? { ...node, width: size } : { ...node, height: size };
    }
    return node;
  });
  const moves = (value: number) => value >= at && onCanvas(value + delta) !== value;
  const edges = doc.edges.map((edge) => {
    if (!edge.waypoints?.some((point) => moves(point[axis]))) return edge;
    changed = true;
    return { ...edge, waypoints: edge.waypoints.map((point) => (point[axis] >= at ? { ...point, [axis]: onCanvas(point[axis] + delta) } : point)) };
  });
  // A sketch goes with what it was drawn beside: the strokes that lie wholly past the line.
  const strokes = inkOf(doc)
    .filter((stroke) => {
      const points = inkAbsolutePoints(stroke);
      return points.length > 0 && points.every((point) => point[axis] >= at);
    })
    .map((stroke) => stroke.id);
  if (!changed && strokes.length === 0) return doc;
  const moved: DraftDocument = changed ? { ...doc, nodes, edges } : doc;
  return translateInk(moved, strokes, axis === 'x' ? delta : 0, axis === 'y' ? delta : 0);
}
