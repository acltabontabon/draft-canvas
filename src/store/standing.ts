/**
 * Sets of stand-ins as the canvas reads them: which shapes to ring beside the one selected, and
 * what a set member's popover says about the others.
 *
 * The ring is asked by every set member on every store update, so its answer is one map lookup:
 * the set of the single selected shape. The popover's line is asked by the one popover that is
 * open, and is worked out once per change to the room's shapes. Members outside the room on screen
 * are counted from `outer`, once per room entered, as linked Junctions are (`store/junctions.ts`).
 * Nothing here is state: it is read from the document and kept only as long as the document is.
 */
import { pathKey, type DepthPath } from '../depth/tree';
import { displayNameFor } from '../document/factory';
import { sharedFailureDomain } from '../document/standing';
import type { DraftDocument, DraftNode } from '../document/types';
import { partOf, setIndex } from '../resilience/sets';
import { nodeIndex } from './selectors';

interface FileState {
  document: DraftDocument;
  path: DepthPath;
  outer: DraftDocument | null;
  selection: { nodes: readonly string[] };
}

/** The set the selection is about: the one selected shape's, when exactly one is selected. */
export function focusedSet(state: Pick<FileState, 'document' | 'selection'>): string | undefined {
  const ids = state.selection.nodes;
  if (ids.length !== 1) return undefined;
  return nodeIndex(state.document.nodes).get(ids[0]!)?.standsWith;
}

/** One other member of a shape's set, as its popover names it. */
export interface StandingPeer {
  id: string;
  name: string;
  /** Its role, as written, when it has one. */
  standsAs?: string;
  /** The failure domain it shares with the shape asked about, by name, when both sit in one. */
  shares?: string;
}

export interface StandingReading {
  peers: readonly StandingPeer[];
  /** Members of the set drawn in other views, which this room cannot show. */
  elsewhere: number;
}

const NOTHING_ELSEWHERE: ReadonlyMap<string, ReadonlySet<string>> = new Map();
const elsewhereCache = new WeakMap<readonly DraftNode[], { key: string; parts: ReadonlyMap<string, ReadonlySet<string>> }>();

/**
 * Each set's parts drawn outside this room, by part rather than by count: a part drawn again
 * (`same`) carries its set into every view it is drawn in, so the shape asked about, or a peer
 * listed by name, may be drawn elsewhere too, and is not one more member. The caller leaves out
 * what it already names. Built at module level: the returned map holds parts and nothing of the
 * walk that made it.
 */
function partsElsewhere(outer: DraftDocument, path: DepthPath): ReadonlyMap<string, ReadonlySet<string>> {
  const out = new Map<string, Set<string>>();
  for (const [set, members] of setIndex(outer).sets) {
    for (const member of members) {
      // `outer` still holds the room on screen as it was when entered: that room is read live.
      if (pathKey(member.path) === pathKey(path)) continue;
      const parts = out.get(set) ?? new Set<string>();
      parts.add(partOf(member.node));
      out.set(set, parts);
    }
  }
  return out;
}

function elsewhere(state: FileState): ReadonlyMap<string, ReadonlySet<string>> {
  const file = state.outer;
  // At the top there is no `outer`: what is not in this room is inside one of its shapes.
  const source = file ?? state.document;
  const key = pathKey(state.path);
  const cached = elsewhereCache.get(source.nodes);
  if (cached && cached.key === key) return cached.parts;
  const parts = file || source.nodes.some((node) => node.inside) ? partsElsewhere(source, state.path) : NOTHING_ELSEWHERE;
  elsewhereCache.set(source.nodes, { key, parts });
  return parts;
}

const readings = new WeakMap<readonly DraftNode[], Map<string, StandingReading>>();
const NONE: StandingReading = Object.freeze({ peers: Object.freeze([]) as readonly StandingPeer[], elsewhere: 0 });

/**
 * What the popover of `nodeId` says about the rest of its set: the members drawn in this room, by
 * name, and how many more are drawn in other views. `null` for a shape that stands with nothing.
 * One object per shape per version of the room's shapes, so a selector may return it as it is.
 */
export function standingReading(state: FileState, nodeId: string): StandingReading | null {
  const byId = nodeIndex(state.document.nodes);
  const node = byId.get(nodeId);
  if (!node?.standsWith) return null;
  let room = readings.get(state.document.nodes);
  if (!room) {
    room = new Map();
    readings.set(state.document.nodes, room);
  }
  const held = room.get(nodeId);
  if (held) return held;
  const self = partOf(node);
  const peers: StandingPeer[] = [];
  const parts = new Set<string>([self]);
  for (const other of state.document.nodes) {
    if (other.standsWith !== node.standsWith || parts.has(partOf(other))) continue;
    parts.add(partOf(other));
    const shared = sharedFailureDomain(node, other, byId);
    peers.push({
      id: other.id,
      name: displayNameFor(other),
      ...(other.standsAs ? { standsAs: other.standsAs } : {}),
      ...(shared ? { shares: displayNameFor(shared) } : {}),
    });
  }
  let away = 0;
  // The shape itself and the peers named above are not "in another view" because they are drawn there too.
  for (const part of elsewhere(state).get(node.standsWith) ?? []) if (!parts.has(part)) away += 1;
  const reading = peers.length === 0 && away === 0 ? NONE : { peers, elsewhere: away };
  room.set(nodeId, reading);
  return reading;
}
