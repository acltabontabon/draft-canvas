/**
 * What the canvas draws of the diagram on screen: every shape and connector, less what is inside a
 * collapsed Boundary, with the lines that led in there drawn to its card (`document/folding.ts`).
 *
 * Whatever asks where a shape or a line *is* (what is under the pointer, what is in the way of a line,
 * what a marquee takes, what to snap to) asks here. Whatever asks what the diagram *says* reads the
 * document, which is the same whether a Boundary is collapsed or open.
 */

import { drawnEdges as linesFor, edgesBehind, foldedAway, foldedInside, keptApart, shownNodes, targetDrawn, type FoldedCard } from '../document/folding';
import { asDrawn } from '../document/compensation';
import { playbackFlowOf } from '../document/sequenceFlow';
import type { DraftDocument, DraftEdge, DraftFlow, DraftNode } from '../document/types';
import { visibleEdgesForPlayback } from '../presentation/visibleEdges';
import type { EditorStore } from './editorStore';
import { edgeIndex, nodeIndex } from './selectors';

type Shown = Pick<EditorStore, 'document' | 'flowPlayback' | 'selection' | 'selectedFlowId'>;

export function drawnNodes(state: { document: DraftDocument }): readonly DraftNode[] {
  return shownNodes(state.document.nodes);
}

/** The shape drawn under `id`: a collapsed Boundary with the words for what it holds, anything else as it is. */
export function drawnNode(state: { document: DraftDocument }, id: string): FoldedCard | undefined {
  return nodeIndex(drawnNodes(state)).get(id);
}

/** The flow on screen: the one being told, or the one picked in the Flows panel. */
function flowShown({ document, flowPlayback, selectedFlowId }: Pick<Shown, 'document' | 'flowPlayback' | 'selectedFlowId'>): DraftFlow | undefined {
  return flowPlayback.active
    ? playbackFlowOf(document, flowPlayback.flowId, flowPlayback.sequenceNodeId, flowPlayback.walk)
    : playbackFlowOf(document, selectedFlowId);
}

/** The last answer: every connector on the canvas asks the same question of one state of the store. */
let last: { of: readonly unknown[]; lines: readonly DraftEdge[] } | undefined;

/** The lines on the canvas. Each goes by the id of a connector there is, whatever else it stands for. */
export function drawnEdges(state: Shown): readonly DraftEdge[] {
  if (foldedAway(state.document.nodes).size === 0) return visibleEdgesForPlayback(state.document, state.flowPlayback);
  const of = [state.document, state.flowPlayback, state.selection.edges, state.selectedFlowId];
  if (last && last.of.every((part, index) => part === of[index])) return last.lines;
  const lines = linesFor(state.document.nodes, visibleEdgesForPlayback(state.document, state.flowPlayback), state.selection.edges, keptApart(state.document, flowShown(state)));
  last = { of, lines };
  return lines;
}

const documentCache = new WeakMap<DraftDocument, DraftDocument>();

/** The diagram as a picture: what routes a line, or looks for the nearest shape, is given this. */
export function drawnDocument(state: Shown): DraftDocument {
  const { document } = state;
  const nodes = drawnNodes(state);
  if (nodes === document.nodes) return document;
  const edges = drawnEdges(state);
  const known = documentCache.get(document);
  if (known && known.edges === edges) return known;
  const drawn = { ...document, nodes: nodes as DraftNode[], edges: asDrawn(edges) as DraftEdge[] };
  documentCache.set(document, drawn);
  return drawn;
}

/** The line drawn under `id`, or nothing where that connector shares another's line or is not drawn. */
export function drawnEdge(state: Shown, id: string): DraftEdge | undefined {
  return edgeIndex(drawnEdges(state)).get(id);
}

/** The line connector `id` is drawn on, its own or one it shares. */
export function lineOf(state: Shown, id: string): DraftEdge | undefined {
  return drawnEdge(state, id) ?? drawnEdges(state).find((edge) => edgesBehind(edge).includes(id));
}

/** Where what is said of `target` is drawn: on it, on the line it shares, or on the card of the collapsed Boundary that holds it. */
export function whereDrawn<T extends { kind: 'node' | 'edge'; id: string }>(state: Shown, target: T): T {
  const at = targetDrawn(state.document.nodes, target, target.kind === 'edge' ? edgeIndex(state.document.edges).get(target.id) : undefined);
  const line = at.kind === 'edge' ? lineOf(state, at.id) : undefined;
  return line && line.id !== at.id ? { ...at, id: line.id } : at;
}

/**
 * Whether `is` holds of the shape drawn under `id`: of itself, or of anything inside it while it is collapsed.
 * What a step tells, a lens picks out or Focus lights inside a collapsed Boundary is lit on its card.
 */
export function anyDrawn(state: { document: DraftDocument }, id: string, is: (id: string) => boolean): boolean {
  return is(id) || (foldedInside(state.document.nodes).get(id)?.some(is) ?? false);
}

/** The first thing `read` finds of the shape drawn under `id`: of itself, or of what is inside it while it is collapsed. */
export function ofDrawn<T>(state: { document: DraftDocument }, id: string, read: (id: string) => T | null): T | null {
  const own = read(id);
  if (own !== null) return own;
  for (const member of foldedInside(state.document.nodes).get(id) ?? []) {
    const found = read(member);
    if (found !== null) return found;
  }
  return null;
}
