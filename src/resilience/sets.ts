/**
 * Sets of stand-ins (`DraftNode.standsWith`) as the whole file holds them: which shapes stand in
 * for one another, in whichever rooms they are drawn.
 *
 * A set is an opaque id on each member and nothing else, so this is one walk of the rooms that
 * groups shapes by it. It reads nothing from a role word, and nothing about what happens when a
 * member is lost: that is the outage walk's (`traffic/outage.ts`), which reads one room and is told
 * here which of a set's members lie outside it, so it can say its reading is of one view rather
 * than conclude that nothing stands in.
 *
 * Pure, React-free and store-free: `document/` and `depth/` only.
 */
import { pathKey, roomsOf, type DepthPath } from '../depth/tree';
import { isArchitecture } from '../document/architectureShapes';
import type { DraftDocument, DraftNode } from '../document/types';

export interface SetMember {
  node: DraftNode;
  /** The room it is drawn in: owner ids from the document inward. */
  path: DepthPath;
  /** The shapes that own those rooms, outermost first. */
  owners: readonly DraftNode[];
}

export interface SetIndex {
  /** Every set by its id, members in file order. A set of one is listed like any other. */
  sets: ReadonlyMap<string, readonly SetMember[]>;
  /** Every member of a set, by shape id. */
  byId: ReadonlyMap<string, SetMember>;
}

const NO_MEMBERS: readonly SetMember[] = Object.freeze([]);

/**
 * Keyed by the file's own node array, as `junctionIndex` is: it is replaced exactly when something
 * in the file changed, so one walk serves every question asked of the same file.
 */
const cache = new WeakMap<readonly DraftNode[], SetIndex>();

/** Built at module level: the returned maps hold only members, never scratch data. */
function build(file: DraftDocument): SetIndex {
  const sets = new Map<string, SetMember[]>();
  const byId = new Map<string, SetMember>();
  for (const room of roomsOf(file)) {
    for (const node of room.graph.nodes) {
      if (!node.standsWith || !isArchitecture(node)) continue;
      const member: SetMember = { node, path: room.path, owners: room.owners };
      byId.set(node.id, member);
      const members = sets.get(node.standsWith);
      if (members) members.push(member);
      else sets.set(node.standsWith, [member]);
    }
  }
  return { sets, byId };
}

export function setIndex(file: DraftDocument): SetIndex {
  const cached = cache.get(file.nodes);
  if (cached) return cached;
  const index = build(file);
  cache.set(file.nodes, index);
  return index;
}

/** Every member of a set, in file order. Empty for an id nothing carries. */
export function membersOf(file: DraftDocument, set: string | undefined): readonly SetMember[] {
  return set ? (setIndex(file).sets.get(set) ?? NO_MEMBERS) : NO_MEMBERS;
}

/** What a part is known by: one part drawn in several views (`same`) is one member, not several. */
export function partOf(node: Pick<DraftNode, 'id' | 'same'>): string {
  return node.same ?? node.id;
}

/**
 * The other parts a shape stands with, one entry a part: its drawing in `path`'s room where it has
 * one, else its first. A shape with no set, or alone in it, stands with none.
 */
export function standsWithOf(file: DraftDocument, node: Pick<DraftNode, 'id' | 'same' | 'standsWith'>, path: DepthPath): SetMember[] {
  if (!node.standsWith) return [];
  const here = pathKey(path);
  const self = partOf(node);
  const parts = new Map<string, SetMember>();
  for (const member of membersOf(file, node.standsWith)) {
    const part = partOf(member.node);
    if (part === self) continue;
    const held = parts.get(part);
    if (!held || (pathKey(held.path) !== here && pathKey(member.path) === here)) parts.set(part, member);
  }
  return [...parts.values()];
}

/** Whether a member is drawn in the room at `path`. */
export function drawnIn(member: SetMember, path: DepthPath): boolean {
  return pathKey(member.path) === pathKey(path);
}
