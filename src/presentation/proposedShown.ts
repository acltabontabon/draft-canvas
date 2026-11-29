/**
 * What a step shows of a proposed change (`DraftFlowStep.show`): the design as it is, with what is
 * drawn as proposed unseen, or as proposed, with everything drawn. A step that says neither shows
 * everything as drawn, which is every step written before steps could say.
 *
 * Presentation only, and derived from the room and the step: unseen the way build-up makes a shape
 * unseen (`presentation/buildUp.ts`), never stored, exported or shown outside a presentation. What
 * is unseen is what the file leaves out of what exists (`document/proposed.ts`'s `proposedIn`), in
 * this view: the same connectors the canvas draws double, and the parts and Junctions that go
 * with them, so "as it is" is the picture of what the checks read. What the step itself lights
 * (its connector, that connector's ends, its extras) is never among it: a step does not hide what
 * it is about. Stepping from one to the other fades in what appears and fades out what goes;
 * nothing moves.
 *
 * Pure, and free of React, the store and the DOM.
 */
import { embed, type DepthPath } from '../depth/tree';
import { proposedIn, type ProposedSet } from '../document/proposed';
import type { DraftDocument, DraftEdge, DraftNode, StepShow } from '../document/types';

export interface Unseen {
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
}

const NONE: Unseen = { nodes: new Set(), edges: new Set() };
const cache = new WeakMap<readonly DraftNode[], { edges: readonly DraftEdge[]; set: ProposedSet; unseen: Unseen }>();

/** What of a room the file leaves out of what exists: its shapes and connectors in `set`. */
export function drawnProposedIn(nodes: readonly DraftNode[], edges: readonly DraftEdge[], set: ProposedSet): Unseen {
  const known = cache.get(nodes);
  if (known && known.edges === edges && known.set === set) return known.unseen;
  let unseen = NONE;
  if (set.nodes.size > 0 || set.edges.size > 0) {
    const hidden = new Set<string>();
    for (const node of nodes) if (set.nodes.has(node.id)) hidden.add(node.id);
    const lines = new Set<string>();
    for (const edge of edges) if (set.edges.has(edge.id)) lines.add(edge.id);
    if (hidden.size > 0 || lines.size > 0) unseen = { nodes: hidden, edges: lines };
  }
  cache.set(nodes, { edges, set, unseen });
  return unseen;
}

/** The whole file a room on screen belongs to: the room itself at the top, or set back into the file it was entered from. */
export function proposedAround(state: { document: DraftDocument; path?: DepthPath; outer?: DraftDocument | null }): ProposedSet {
  const { document, path, outer } = state;
  return proposedIn(path && path.length > 0 && outer ? embed(outer, path, document) : document);
}

/**
 * What a step that shows `show` leaves unseen in the room: what is drawn as proposed for the design
 * as it is, nothing otherwise, and never anything in `lit`.
 */
export function unseenForShow(show: StepShow | undefined, nodes: readonly DraftNode[], edges: readonly DraftEdge[], set: ProposedSet, lit?: { nodes: Iterable<string>; edges: Iterable<string> }): Unseen {
  if (show !== 'existing') return NONE;
  const all = drawnProposedIn(nodes, edges, set);
  if (!lit || all === NONE) return all;
  const keepNodes = new Set(lit.nodes);
  const keepEdges = new Set(lit.edges);
  if (![...all.nodes].some((id) => keepNodes.has(id)) && ![...all.edges].some((id) => keepEdges.has(id))) return all;
  const out = { nodes: new Set([...all.nodes].filter((id) => !keepNodes.has(id))), edges: new Set([...all.edges].filter((id) => !keepEdges.has(id))) };
  return out.nodes.size === 0 && out.edges.size === 0 ? NONE : out;
}
