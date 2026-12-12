import { samePath } from '../depth/tree';
import { proposedIn, type ProposedSet } from '../document/proposed';
import type { DraftDocument, DraftEdge, DraftNode } from '../document/types';
import { fileOf, type FileState } from './editorStore';

/**
 * The editor's one door to what the file leaves out of what exists (`document/proposed.ts`'s
 * `proposedIn`), for the room on screen: which connectors the canvas draws as proposed, and what a
 * step that shows the design as it is leaves unseen. The analyses' rule is the canvas's, so what
 * is drawn double is exactly what `existingOf` leaves out.
 *
 * Every connector asks on every store update, so the answer is kept against what it was read from.
 * The first ask of an update compares the room with the last one by identity, and a drag (which
 * hands over a new `nodes` array every frame, with the moved shapes new and nothing else) only
 * compares the shapes that changed, on the few fields the answer reads. Anything else (a mark, a
 * connector, a Junction's link, another room) reads the file again, once.
 */

interface Memo {
  document: DraftDocument;
  outer: DraftDocument | null;
  path: FileState['path'];
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
  set: ProposedSet;
}

let memo: Memo | null = null;

/** What decides whether a shape is left out: its mark, the part it draws, whether it is a Junction and its link, and its inside. */
function sameStanding(a: DraftNode, b: DraftNode): boolean {
  return a === b || (a.id === b.id && a.proposed === b.proposed && a.same === b.same && a.type === b.type && a.link === b.link && a.inside === b.inside);
}

function sameEnds(a: DraftEdge, b: DraftEdge): boolean {
  return a === b || (a.id === b.id && a.source === b.source && a.target === b.target && a.proposed === b.proposed);
}

function sameList<T>(a: readonly T[], b: readonly T[], same: (x: T, y: T) => boolean): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) if (!same(a[index]!, b[index]!)) return false;
  return true;
}

/** What the file around the room on screen leaves out of what exists: ids across every room. */
export function proposedSetOf(state: FileState): ProposedSet {
  const { document, outer, path } = state;
  if (memo && memo.document === document && memo.outer === outer && samePath(memo.path, path)) return memo.set;
  if (memo && memo.outer === outer && samePath(memo.path, path) && sameList(memo.nodes, document.nodes, sameStanding) && sameList(memo.edges, document.edges, sameEnds)) {
    memo = { ...memo, document, nodes: document.nodes, edges: document.edges };
    return memo.set;
  }
  const set = proposedIn(fileOf(state));
  memo = { document, outer, path, nodes: document.nodes, edges: document.edges, set };
  return set;
}

/** Whether the connector `id` of the room on screen is drawn as proposed: what exists leaves it out. */
export function drawnAsProposed(state: FileState, id: string): boolean {
  return proposedSetOf(state).edges.has(id);
}

let anyMemo: { set: ProposedSet; edges: readonly DraftEdge[]; any: boolean } | null = null;

/**
 * Whether the room on screen draws any connector as proposed: whether the canvas needs the
 * sleeves' hatching at all (`canvas/Markers.tsx`). Asked on every store update, so it scans the
 * room's connectors only when they or what is proposed changed.
 */
export function roomDrawsProposed(state: FileState): boolean {
  const set = proposedSetOf(state);
  const edges = state.document.edges;
  if (anyMemo && anyMemo.set === set && anyMemo.edges === edges) return anyMemo.any;
  const any = set.edges.size > 0 && edges.some((edge) => set.edges.has(edge.id));
  anyMemo = { set, edges, any };
  return any;
}
