/**
 * What a Junction stands for when a flow is told through one: the shape the connector carries on
 * to, or came from, so a step reads "Order Service to Partner Adapter" and not "Order Service to A".
 *
 * A Junction is a continuation point, not a participant. Told by its label, a flow that crosses a
 * linked pair names the same letter twice ("A → A") and never says where the work went. Read
 * through, it names the two shapes the connector really joins, with the Junction as the way there.
 *
 * This is the one place outside the architecture model that follows a Junction's `link`, and it
 * does so for words only: nothing here lights a shape, adds a step, routes a connector or changes
 * what a flow is. Three rules keep it honest.
 *
 * - **The flow says first.** When the step after leaves from this Junction or one of its
 *   counterparts, where it goes is where the flow goes, whatever else is drawn there.
 * - **The drawing says only when it says one thing.** With no step to ask, the far side is named
 *   only where the connectors run on to exactly one shape. Two ways on are two ways on, and are
 *   reported as that: a destination is never picked.
 * - **What cannot be read is said.** A counterpart in another view, or none at all, is reported as
 *   what it is, and the Junction keeps its own name.
 *
 * Bounded: a chain of Junctions is followed `HANDOFF_HOPS` deep and no further, and each hop reads
 * one room's connectors once. Pure: a room in, plain data out.
 */
import type { DraftEdge, DraftNode } from '../document/types';
import { isJunction } from './groups';

/** How many Junctions in a row are read through before the chain is left as drawn. */
export const HANDOFF_HOPS = 4;

export type HandoffSide =
  /** The step arrives at the Junction: where does it carry on to? */
  | 'after'
  /** The step leaves from the Junction: where did it come from? */
  | 'before';

export type Handoff =
  /** The shape on the far side. `told` when the flow's own next (or previous) step named it. */
  | { state: 'resolved'; via: DraftNode; node: DraftNode; told: boolean }
  /** Its counterparts are drawn only in other views. `where` names the first; `null` is the top view. */
  | { state: 'elsewhere'; via: DraftNode; where: string | null; views: number }
  /** Linked, and no other Junction of its group is drawn anywhere. */
  | { state: 'alone'; via: DraftNode }
  /** The connectors run on to more than one shape, and the flow does not say which. */
  | { state: 'several'; via: DraftNode; count: number };

/** A Junction of the same group drawn in another view, as `junctionIndex` lists them. */
export interface ElsewhereMember {
  /** The shapes that own its room, outermost first; empty at the top of the file. */
  owners: readonly Pick<DraftNode, 'id' | 'text' | 'type'>[];
}

export interface HandoffInput {
  /** The room the flow is told in. */
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
  /** The Junction a step's connector ends at (`after`) or leaves from (`before`). */
  junction: DraftNode;
  side: HandoffSide;
  /** The connector the flow takes next (`after`) or took before (`before`), when there is one. */
  hint?: DraftEdge;
  /** The group's members in other views, for a Junction with nothing to read here. */
  elsewhere?: (link: string) => readonly ElsewhereMember[];
  /** How a shape that owns a room is named. */
  nameOf?: (node: Pick<DraftNode, 'id' | 'text' | 'type'>) => string;
}

interface RoomIndex {
  byId: Map<string, DraftNode>;
  /** Junction ids by the group they belong to. */
  byLink: Map<string, string[]>;
  out: Map<string, DraftEdge[]>;
  into: Map<string, DraftEdge[]>;
}

/**
 * One walk of a room serves every step of a flow told in it. Kept against the two lists it was
 * read from, which structural sharing replaces exactly when the room changes.
 */
const indexes = new WeakMap<readonly DraftNode[], { edges: readonly DraftEdge[]; index: RoomIndex }>();

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function indexOf(nodes: readonly DraftNode[], edges: readonly DraftEdge[]): RoomIndex {
  const known = indexes.get(nodes);
  if (known && known.edges === edges) return known.index;
  const index: RoomIndex = { byId: new Map(), byLink: new Map(), out: new Map(), into: new Map() };
  for (const node of nodes) {
    index.byId.set(node.id, node);
    if (isJunction(node) && node.link) push(index.byLink, node.link, node.id);
  }
  for (const edge of edges) {
    push(index.out, edge.source, edge);
    push(index.into, edge.target, edge);
  }
  indexes.set(nodes, { edges, index });
  return index;
}

/** A Junction and the others of its group in this room: one continuation point drawn more than once. */
function groupOf(index: RoomIndex, junction: DraftNode): readonly string[] {
  return (junction.link && index.byLink.get(junction.link)) || [junction.id];
}

/**
 * Where a flow's connector carries on to past `junction` (or came from), or `null` when there is
 * nothing to say beyond the Junction's own name: it is not a Junction, it is wired to nothing
 * further and linked to nothing, or the chain of Junctions runs deeper than is read.
 */
export function handoffAt(input: HandoffInput): Handoff | null {
  const { junction, side } = input;
  if (!isJunction(junction)) return null;
  const index = indexOf(input.nodes, input.edges);
  const nearEnd = side === 'after' ? 'source' : 'target';
  const farEnd = side === 'after' ? 'target' : 'source';
  const seen = new Set<string>();
  let at = junction;
  let hint = input.hint;

  for (let hop = 0; hop < HANDOFF_HOPS; hop += 1) {
    const group = groupOf(index, at);
    for (const id of group) seen.add(id);
    const inGroup = new Set(group);

    let far: DraftNode | undefined;
    let told = false;
    // The flow says: its own next connector leaves from here (or its last one arrived here).
    if (hint && inGroup.has(hint[nearEnd])) {
      far = index.byId.get(hint[farEnd]);
      told = far !== undefined;
    }
    if (!far) {
      // The drawing says, when it says one thing. A line with no arrowhead says no direction.
      const onward = new Set<string>();
      for (const id of group) {
        for (const edge of (side === 'after' ? index.out : index.into).get(id) ?? []) {
          if (!edge.directed) continue;
          const other = edge[farEnd];
          if (!inGroup.has(other) && index.byId.has(other)) onward.add(other);
        }
      }
      if (onward.size > 1) return { state: 'several', via: junction, count: onward.size };
      if (onward.size === 1) far = index.byId.get([...onward][0]!);
    }
    if (!far) {
      if (!at.link) return null;
      const others = input.elsewhere?.(at.link) ?? [];
      if (others.length > 0) {
        const owner = others[0]!.owners.at(-1);
        const views = new Set(others.map((member) => member.owners.map((entry) => entry.id).join('/'))).size;
        return { state: 'elsewhere', via: junction, where: owner ? (input.nameOf?.(owner) ?? owner.text ?? '') : null, views };
      }
      // A counterpart beside it that leads nowhere either is drawn, and says nothing more.
      return group.length > 1 ? null : { state: 'alone', via: junction };
    }
    if (!isJunction(far)) return { state: 'resolved', via: junction, node: far, told: hop === 0 && told };
    // Junction to Junction: read on, but never round in a ring.
    if (seen.has(far.id)) return null;
    at = far;
    hint = undefined;
  }
  return null;
}

/**
 * Whether a flow passes through a continuation point rather than stopping at it: some connector of
 * the flow arrives at `junction` or one of its counterparts here, and some connector leaves from
 * one. Such a Junction is the way between two stops of the route, and is not itself a stop.
 */
export function passedThrough(nodes: readonly DraftNode[], edges: readonly DraftEdge[], junction: DraftNode, told: readonly DraftEdge[]): boolean {
  if (!isJunction(junction)) return false;
  const group = new Set(groupOf(indexOf(nodes, edges), junction));
  let arrives = false;
  let leaves = false;
  for (const edge of told) {
    if (group.has(edge.target)) arrives = true;
    if (group.has(edge.source)) leaves = true;
    if (arrives && leaves) return true;
  }
  return false;
}
