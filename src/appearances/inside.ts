/**
 * What is inside a thing outlives the drawing that happened to hold it.
 *
 * A part drawn in several views is taken apart in one of them: one drawing owns the inside. Delete
 * that drawing and, read literally, the inside goes with it, while the thing itself lives on in its
 * other views with nothing inside it any more. So a delete that takes the drawing which holds a
 * thing's inside hands that inside to a drawing that remains, in the same edit: its shapes,
 * connectors, flows, sketches, level and camera, every id as it was, so open points raised on what
 * is in there are still about the same elements.
 *
 * It is handed over only where it can stand. With nowhere to put it (no other drawing, none of a
 * kind that has an inside, one too deep, one that already has an inside of its own, or an inside
 * that would put a thing inside itself) the delete is what it always was.
 *
 * Pure, like the rest of this folder: two files in, a file out.
 */
import { displayNameFor } from '../document/factory';
import { LIMITS } from '../document/limits';
import { pointsOf, withOpenPoints } from '../document/openPoints';
import type { DraftDocument, DraftInside, DraftNode, OpenPoint } from '../document/types';
import { canCreateInside, embed, hasInside, roomsOf, viewOf } from '../depth/tree';
import { appearancesOf, logicalId, type Appearance } from './groups';

/** One inside that changed hands. */
export interface HandedOver {
  /** The thing (`DraftNode.same`). */
  same: string;
  /** What the thing is called, as the drawing that was deleted read. */
  name: string;
  /** The deleted drawing that held it. */
  from: string;
  /** The drawing that holds it now, with its room in the file returned. */
  to: Appearance;
}

export interface HandOver {
  /** `after` itself when nothing was handed over. */
  file: DraftDocument;
  handed: HandedOver[];
}

/** How many rooms deep an inside goes below its own: 0 for one that holds no room. */
function depthBelow(inside: DraftInside): number {
  let deepest = 0;
  for (const node of inside.nodes) if (node.inside && hasInside(node)) deepest = Math.max(deepest, 1 + depthBelow(node.inside));
  return deepest;
}

/** Whether anything in `inside`, however deep, is a drawing of one of `things`. */
function draws(inside: DraftInside, things: ReadonlySet<string>): boolean {
  return inside.nodes.some((node) => things.has(logicalId(node)) || (node.inside !== undefined && draws(node.inside, things)));
}

/** Every shape and connector id in `inside`, however deep. */
function idsIn(inside: DraftInside, nodes: Set<string>, edges: Set<string>): void {
  for (const edge of inside.edges) edges.add(edge.id);
  for (const node of inside.nodes) {
    nodes.add(node.id);
    if (node.inside) idsIn(node.inside, nodes, edges);
  }
}

/**
 * The drawing of `home`'s thing that can take its inside, or `undefined` when none can. The lowest
 * shape id among those that can, never the first in the file: the same choice on every copy.
 */
function receiverOf(file: DraftDocument, home: DraftNode): Appearance | undefined {
  const inside = home.inside!;
  const remaining = appearancesOf(file, home.same);
  // A thing with a second inside already has somewhere it is taken apart; two are not merged.
  if (remaining.some((drawing) => hasInside(drawing.node))) return undefined;
  const below = depthBelow(inside);
  let receiver: Appearance | undefined;
  for (const drawing of remaining) {
    if (!canCreateInside(drawing.node)) continue;
    if (drawing.path.length + 1 + below > LIMITS.maxInsideDepth) continue;
    // Never a thing inside one of its own drawings: not this thing, and none the receiver sits in.
    const around = new Set<string>([home.same!, ...drawing.owners.map(logicalId)]);
    if (draws(inside, around)) continue;
    if (!receiver || drawing.node.id < receiver.node.id) receiver = drawing;
  }
  return receiver;
}

/** `points` as `before` had them, for the elements that were handed over rather than deleted. */
function keptPoints(before: DraftDocument, file: DraftDocument, nodes: ReadonlySet<string>, edges: ReadonlySet<string>): DraftDocument {
  const was = pointsOf(before);
  if (was.length === 0) return file;
  const now = new Map(pointsOf(file).map((point) => [point.id, point]));
  let changed = false;
  const points: OpenPoint[] = [];
  for (const point of was) {
    const current = now.get(point.id);
    const still = new Set((current?.targets ?? []).map((target) => `${target.kind}:${target.id}`));
    const targets = point.targets.filter((target) => still.has(`${target.kind}:${target.id}`) || (target.kind === 'node' ? nodes : edges).has(target.id));
    if (targets.length === 0) continue;
    if (current && targets.length === current.targets.length) {
      points.push(current);
      continue;
    }
    changed = true;
    points.push({ ...(current ?? point), targets });
  }
  // Points raised since `before` are not this edit's to drop.
  const known = new Set(was.map((point) => point.id));
  for (const point of pointsOf(file)) if (!known.has(point.id)) points.push(point);
  return changed ? withOpenPoints(file, points) : file;
}

/**
 * `after`, with every inside a deleted drawing held handed to a drawing of the same thing that
 * remains. `before` is the file the delete started from.
 *
 * Outermost first: an inside handed over takes whatever is in it along, so a drawing deeper in it
 * was not deleted after all and keeps its own inside where it is.
 */
export function handOverInsides(before: DraftDocument, after: DraftDocument): HandOver {
  const none: HandOver = { file: after, handed: [] };
  if (after === before) return none;
  const present = new Set<string>();
  for (const room of roomsOf(after)) for (const node of room.graph.nodes) present.add(node.id);
  const homes: DraftNode[] = [];
  for (const room of roomsOf(before)) {
    for (const node of room.graph.nodes) if (node.same && hasInside(node) && !present.has(node.id)) homes.push(node);
  }
  if (homes.length === 0) return none;

  let file = after;
  const handed: HandedOver[] = [];
  const nodes = new Set<string>();
  const edges = new Set<string>();
  for (const home of homes) {
    // Carried along inside one already handed over.
    if (present.has(home.id)) continue;
    const receiver = receiverOf(file, home);
    if (!receiver) continue;
    const room = viewOf(file, receiver.path);
    if (!room) continue;
    const holder: DraftNode = { ...receiver.node, inside: home.inside! };
    file = embed(file, receiver.path, { ...room, nodes: room.nodes.map((node) => (node.id === holder.id ? holder : node)) });
    idsIn(home.inside!, nodes, edges);
    for (const id of nodes) present.add(id);
    handed.push({ same: home.same!, name: displayNameFor(home), from: home.id, to: { ...receiver, node: holder } });
  }
  if (handed.length === 0) return none;
  return { file: keptPoints(before, file, nodes, edges), handed };
}
