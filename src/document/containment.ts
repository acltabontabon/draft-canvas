import { boundariesRound } from './belonging';
import { BOUNDARY_PAD, boundaryHeaderRoom, fitGroups, placeInside } from './boundaryFit';
import { foldedAway, isFloor, shownNodes } from './folding';
import type { Bounds } from './geometry';
import { isHeld } from './held';
import { boundsOf, carryDescendants, descendantsOf, fitsGroupDepth, moveNodes, rectsOverlap, setParent, updateNode } from './operations';
import type { DraftDocument, DraftNode } from './types';

/**
 * Which Boundary a shape stands in, changed on purpose: the Boundaries round it, putting it into
 * another, taking it out of one, and drawing a Boundary in to what it holds. Dragging does the first
 * two by where a shape is let go (`operations.ts`'s `reconcileMembership`); these are for a Boundary
 * that is a screen away, one of six inside each other, or a selection nobody wants to rearrange.
 */

type Shapes = Pick<DraftDocument, 'nodes'>;

/** Every Boundary of a view with how deep it stands, each followed by what is in it: an outline's order. */
export function boundaryOutline(doc: Shapes): { boundary: DraftNode; depth: number }[] {
  const boundaries = doc.nodes.filter((node) => node.type === 'group');
  const ids = new Set(boundaries.map((node) => node.id));
  const under = new Map<string | undefined, DraftNode[]>();
  for (const node of boundaries) {
    const parent = node.parentId && ids.has(node.parentId) ? node.parentId : undefined;
    under.set(parent, [...(under.get(parent) ?? []), node]);
  }
  const outline: { boundary: DraftNode; depth: number }[] = [];
  const walk = (parent: string | undefined, depth: number) => {
    for (const boundary of (under.get(parent) ?? []).sort((a, b) => a.y - b.y || a.x - b.x)) {
      outline.push({ boundary, depth });
      walk(boundary.id, depth + 1);
    }
  };
  walk(undefined, 0);
  return outline;
}

/** The Boundaries `ids` could be put into: not one of them, not one inside one of them, and not where they all are. */
export function boundariesFor(doc: DraftDocument, ids: readonly string[]): { boundary: DraftNode; depth: number }[] {
  const moving = new Set(ids);
  const inside = new Set(ids.flatMap((id) => descendantsOf(doc, id)));
  const members = doc.nodes.filter((node) => moving.has(node.id));
  const away = foldedAway(doc.nodes);
  return boundaryOutline(doc).filter(({ boundary }) => {
    if (away.has(boundary.id) || moving.has(boundary.id) || inside.has(boundary.id) || members.every((node) => node.parentId === boundary.id)) return false;
    return fitsGroupDepth(doc, ids, boundary.id);
  });
}

/** Moves shapes as one picture, so that the box round them starts at `to`, with whatever stands in them. */
function moveTogether(doc: DraftDocument, ids: readonly string[], from: Bounds, to: { x: number; y: number }): DraftDocument {
  const dx = Math.round(to.x - from.x);
  const dy = Math.round(to.y - from.y);
  if (dx === 0 && dy === 0) return doc;
  const moving = new Set(ids);
  const moved = moveNodes(doc, new Map(doc.nodes.filter((node) => moving.has(node.id)).map((node) => [node.id, { x: node.x + dx, y: node.y + dy }])));
  return carryDescendants(doc, moved, ids);
}

/** Above the Boundary they now stand in, which would otherwise be drawn, and clicked, over them. */
function raised(doc: DraftDocument, ids: readonly string[], boundary: DraftNode): DraftDocument {
  return ids.reduce((next, id) => {
    const node = next.nodes.find((entry) => entry.id === id);
    if (!node || node.type !== 'group' || node.z > boundary.z) return next;
    const lift = boundary.z + 1 - node.z;
    const nested = new Set([id, ...descendantsOf(next, id)]);
    return next.nodes.filter((entry) => nested.has(entry.id) && entry.type === 'group').reduce((lifted, entry) => updateNode(lifted, entry.id, { z: entry.z + lift }), next);
  }, doc);
}

/**
 * Puts shapes into a Boundary, arranged among themselves as they were, where the next thing in it
 * goes, and grows it to hold them. One that already stands over the Boundary's own floor stays where
 * it is: it was drawn there, and only never counted as part of it.
 */
export function putInside(doc: DraftDocument, ids: readonly string[], boundaryId: string): DraftDocument {
  const boundary = doc.nodes.find((node) => node.id === boundaryId);
  const members = doc.nodes.filter((node) => ids.includes(node.id));
  const box = boundsOf(members);
  if (!boundary || boundary.type !== 'group' || !box) return doc;
  // Judged without them: a shape already in the Boundary, or over it, is not in its own way.
  const leaving = new Set([...ids, ...ids.flatMap((id) => descendantsOf(doc, id))]);
  const rest = { ...doc, nodes: doc.nodes.filter((node) => !leaving.has(node.id)) };
  const floor = { x: boundary.x + BOUNDARY_PAD / 2, y: boundary.y + boundaryHeaderRoom(boundary) / 2, width: boundary.width - BOUNDARY_PAD, height: boundary.height - boundaryHeaderRoom(boundary) / 2 - BOUNDARY_PAD / 2 };
  const stands = box.x >= floor.x && box.y >= floor.y && box.x + box.width <= floor.x + floor.width && box.y + box.height <= floor.y + floor.height;
  const clear = !rest.nodes.some((node) => node.parentId === boundaryId && rectsOverlap(node, box));
  const at = stands && clear ? box : placeInside(rest, boundary, box, members.some((node) => node.type !== 'queue'));
  const placed = setParent(moveTogether(doc, ids, box, at), ids, boundaryId);
  return fitGroups(raised(placed, ids, boundary), ids[0]!);
}

/** How far outside the Boundary they left shapes are put down. */
const OUTSIDE_GAP = 40;

/** Takes shapes out of the Boundary they stand in, beside it, into the one round it if there is one. */
export function takeOut(doc: DraftDocument, ids: readonly string[], boundaryId: string): DraftDocument {
  const boundary = doc.nodes.find((node) => node.id === boundaryId);
  const members = doc.nodes.filter((node) => ids.includes(node.id));
  const box = boundsOf(members);
  if (!boundary || !box) return doc;
  const leaving = new Set([...ids, ...ids.flatMap((id) => descendantsOf(doc, id))]);
  const within = new Set([boundaryId, ...descendantsOf(doc, boundaryId)]);
  const around = new Set(boundariesRound(new Map(doc.nodes.map((node) => [node.id, node])), boundaryId).map((node) => node.id));
  const others = shownNodes(doc.nodes).filter((node) => !leaving.has(node.id) && !around.has(node.id) && (node.id === boundaryId || !within.has(node.id)));
  // The nearest side with nothing standing there, level with where they were.
  const sides = [
    { x: boundary.x + boundary.width + OUTSIDE_GAP, y: box.y, far: boundary.x + boundary.width - box.x },
    { x: boundary.x - OUTSIDE_GAP - box.width, y: box.y, far: box.x + box.width - boundary.x },
    { x: box.x, y: boundary.y + boundary.height + OUTSIDE_GAP, far: boundary.y + boundary.height - box.y },
    { x: box.x, y: boundary.y - OUTSIDE_GAP - box.height, far: box.y + box.height - boundary.y },
  ].sort((a, b) => a.far - b.far);
  const at = sides.find((side) => !others.some((node) => rectsOverlap({ x: side.x, y: side.y, width: box.width, height: box.height }, node))) ?? sides[0]!;
  const placed = setParent(moveTogether(doc, ids, box, at), ids, boundary.parentId);
  return fitGroups(placed, ids[0]!);
}

/**
 * The box a Boundary has when it is drawn in to what it holds: its usual air round it, never
 * narrower than `title` needs, and nothing at all for an empty one, which has nothing to be fitted to.
 */
export function fittedBox(doc: Shapes, boundary: DraftNode, title: { width: number; height: number }): Bounds | undefined {
  const inside = boundsOf(doc.nodes.filter((node) => node.parentId === boundary.id));
  if (!inside) return undefined;
  const width = Math.max(inside.width + BOUNDARY_PAD * 2, title.width);
  return {
    // Kept in the middle where the title is what decides the width.
    x: Math.round(inside.x - (width - inside.width) / 2),
    y: Math.round(inside.y - boundaryHeaderRoom(boundary)),
    width: Math.round(width),
    height: Math.round(Math.max(inside.height + boundaryHeaderRoom(boundary) + BOUNDARY_PAD, title.height)),
  };
}

/**
 * Draws Boundaries in to what they hold, the inner ones first, and never moves what is in them. A
 * locked one keeps its box, and a collapsed one is as big as its words. `titleOf` is what a Boundary's
 * own words need.
 */
export function fitToContents(doc: DraftDocument, ids: readonly string[], titleOf: (boundary: DraftNode) => { width: number; height: number }): DraftDocument {
  const depth = new Map(boundaryOutline(doc).map((entry) => [entry.boundary.id, entry.depth]));
  return [...ids]
    .sort((a, b) => (depth.get(b) ?? 0) - (depth.get(a) ?? 0))
    .reduce((next, id) => {
      const boundary = next.nodes.find((node) => node.id === id);
      const box = boundary && isFloor(boundary) && !isHeld(boundary) ? fittedBox(next, boundary, titleOf(boundary)) : undefined;
      // Fitted to what it holds, a Boundary may be larger than it was: the ones round it still hold it.
      return box ? fitGroups(updateNode(next, id, box), id) : next;
    }, doc);
}
