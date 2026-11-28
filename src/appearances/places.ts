/**
 * Where a thing is drawn, in words and as places to go: what the editor asks of a part drawn in
 * more than one view (`groups.ts`) before it offers to draw it again, names the views it is in, or
 * takes someone to where it is taken apart.
 *
 * Read from the file and nothing else, like the rest of this folder: pure, and free of React, the
 * store and the DOM.
 */
import { isArchitecture } from '../document/architectureShapes';
import { displayNameFor } from '../document/factory';
import { LIMITS } from '../document/limits';
import type { DraftDocument, DraftNode } from '../document/types';
import { canCreateInside, hasInside, ownerAt, pathKey, roomsOf, totals, type DepthPath } from '../depth/tree';
import { appearanceIndex, appearancesOf, standIn, type Appearance } from './groups';

/**
 * Why a part cannot be drawn again in a room, for the one who is holding it to be told:
 * `own-view` — this is the view it was picked up in;
 * `already-here` — another drawing of it is in this view;
 * `inside-itself` — the view is inside one of its own drawings;
 * `no-room` — nothing can be drawn in this view, or the file is full;
 * `gone` — the part is no longer in the file.
 */
export type PlacingRefusal = 'own-view' | 'already-here' | 'inside-itself' | 'no-room' | 'gone';

/** A shape by id, in whichever room it is, with that room. `undefined` when the file has none. */
export function drawingOf(file: DraftDocument, id: string): Appearance | undefined {
  const member = appearanceIndex(file).byId.get(id);
  if (member) return member;
  for (const room of roomsOf(file)) {
    const node = room.graph.nodes.find((candidate) => candidate.id === id);
    if (node) return { node, path: room.path, owners: room.owners };
  }
  return undefined;
}

/**
 * Whether the part `sourceId` can be drawn again in the room at `path`, and why not when it
 * cannot. The same rules `drawAgain` holds, asked ahead of the click so the reason can be said
 * while the part is still in hand: `null` here is a click that will place it.
 */
export function placingRefusal(file: DraftDocument, sourceId: string, path: DepthPath): PlacingRefusal | null {
  const source = drawingOf(file, sourceId);
  if (!source || !isArchitecture(source.node)) return 'gone';
  const here = pathKey(path);
  const drawings = source.node.same ? appearancesOf(file, source.node.same) : [source];
  for (const drawing of drawings) {
    if (pathKey(drawing.path) === here) return drawing.node.id === sourceId ? 'own-view' : 'already-here';
  }
  for (const drawing of drawings) if (path.includes(drawing.node.id)) return 'inside-itself';
  if (path.length > LIMITS.maxInsideDepth) return 'no-room';
  const owner = ownerAt(file, path);
  if (path.length > 0 && (!owner || !(hasInside(owner) || canCreateInside(owner)))) return 'no-room';
  if (totals(file).nodes >= LIMITS.maxNodes) return 'no-room';
  return null;
}

/**
 * The drawing that holds what is inside `node`'s thing, when this one holds nothing: where "Look
 * inside" should lead, so a thing is taken apart in one place however many times it is drawn.
 * `undefined` for a shape with an inside of its own, one that is its own thing, and a thing no
 * drawing of which has been looked inside yet.
 */
export function detailOf(file: DraftDocument, node: Pick<DraftNode, 'id' | 'same' | 'inside'>): Appearance | undefined {
  if (!node.same || hasInside(node as DraftNode)) return undefined;
  const speaker = standIn(appearancesOf(file, node.same));
  return speaker && speaker.node.id !== node.id && hasInside(speaker.node) ? speaker : undefined;
}

/**
 * Where a drawing is, in the words every surface uses for it: `inside Shop`, for the shape whose
 * inside it is drawn in, or `at the top level`. One phrasing, so the popover's line, the palette's
 * rows, a command's hint and the trail all name a view the same way.
 */
export function whereOf(owners: readonly DraftNode[]): string {
  const owner = owners[owners.length - 1];
  return owner ? `inside ${displayNameFor(owner)}` : 'at the top level';
}
