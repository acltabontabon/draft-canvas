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
  /** Every part drawn more than once (`same`), by the part's id: each of its drawings, in file order. */
  drawings: ReadonlyMap<string, readonly SetMember[]>;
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
  // A part drawn again carries the id of the thing it draws; the drawing it was founded from
  // carries none, and is known by its own id. So: every shape that names a part, and that part.
  const named = new Set<string>();
  for (const room of roomsOf(file)) for (const node of room.graph.nodes) if (node.same) named.add(node.same);
  const drawings = new Map<string, SetMember[]>();
  if (named.size > 0) {
    for (const room of roomsOf(file)) {
      for (const node of room.graph.nodes) {
        const part = partOf(node);
        if (!named.has(part) || !isArchitecture(node)) continue;
        const drawing: SetMember = { node, path: room.path, owners: room.owners };
        const held = drawings.get(part);
        if (held) held.push(drawing);
        else drawings.set(part, [drawing]);
      }
    }
  }
  return { sets, byId, drawings };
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

/** What a reading of one view could not read: something a shape of it is tied to, drawn in another. */
export interface Elsewhere {
  /** The shape of the view read that it is about. */
  of: string;
  /** `set`: parts it stands with. `drawing`: the same part, drawn again. */
  kind: 'set' | 'drawing';
  /** What is drawn there. */
  nodes: DraftNode[];
  /** The view they are drawn in: owner ids from the document inward, `[]` for the top. */
  path: DepthPath;
  /** The shapes that own that view, outermost first. */
  owners: readonly DraftNode[];
}

/**
 * For the view at `path`: what its shapes stand with, and where else they are drawn, in other
 * views. One entry for each shape, kind and view, in the order the view lists its shapes. A part
 * that has a drawing in this view is not elsewhere: the view reads it here.
 *
 * Empty for a file with no sets and nothing drawn twice, which is every diagram until someone
 * says otherwise, so asking costs one look at two empty maps.
 */
export function elsewhereOf(file: DraftDocument, room: readonly DraftNode[], path: DepthPath): Elsewhere[] {
  const index = setIndex(file);
  if (index.sets.size === 0 && index.drawings.size === 0) return [];
  const here = new Set(room.map(partOf));
  const out: Elsewhere[] = [];
  const add = (of: string, kind: Elsewhere['kind'], members: readonly SetMember[]) => {
    const byView = new Map<string, Elsewhere>();
    for (const member of members) {
      const key = pathKey(member.path);
      const held = byView.get(key);
      if (held) held.nodes.push(member.node);
      else byView.set(key, { of, kind, nodes: [member.node], path: member.path, owners: member.owners });
    }
    out.push(...byView.values());
  };
  for (const node of room) {
    if (!isArchitecture(node)) continue;
    // A member drawn in this view is not elsewhere even when `room` leaves it out: a walk reads the
    // room without what is proposed, and a proposed standby beside the primary was said to be
    // "drawn in the top view" of the top view itself.
    if (node.standsWith) add(node.id, 'set', standsWithOf(file, node, path).filter((member) => !here.has(partOf(member.node)) && !drawnIn(member, path)));
    const drawn = index.drawings.get(partOf(node));
    if (drawn) add(node.id, 'drawing', drawn.filter((member) => !drawnIn(member, path)));
  }
  return out;
}
