import { categoryOf } from '../document/connectorSemantics';
import type { DraftDocument, DraftEdge, DraftNode, ViewLevel } from '../document/types';
import { obstaclesForEdge } from '../edges/obstacles';
import { flattenPath, rectOf, routeBetween } from '../edges/routing';
import { continuationsFor } from './engine';
import { materialize } from './materialize';
import type { MaterializedContinuation } from './types';

/**
 * What a previewed continuation would add, as one string: every new shape's kind, words, look, place
 * and boundary; every new connector's ends, meaning, pins and the line it draws round the shapes in
 * its way; and every shape already drawn that it reaches, as it stood. Generated ids are left out
 * (`#0`, `#1` stand for the new shapes), so the same suggestion worked out twice says the same thing.
 *
 * Kept on the offer when it is shown (`useContinuation`), and worked out again from the live drawing
 * at the moment it is accepted (`revalidateOffer`): what is committed is what was seen.
 */
export function previewSignature(doc: Pick<DraftDocument, 'nodes'>, offer: Pick<MaterializedContinuation, 'nodes' | 'edges' | 'fragment'>): string {
  const local = new Map(offer.nodes.map((node, i) => [node.id, `#${i}`]));
  const end = (id: string) => local.get(id) ?? id;
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  for (const node of offer.nodes) byId.set(node.id, node);
  const all = [...doc.nodes, ...offer.nodes];
  const nodes = offer.nodes.map((n) => [
    n.type, n.serviceKind, n.databaseKind, n.kindOrigin, n.queueKind, n.actorKind, n.componentKind, n.deliveryRole,
    n.text, n.textOrigin, n.accent,
    n.x, n.y, n.width, n.height, n.z, n.parentId ?? null,
  ]);
  const edges = offer.edges.map((e) => [
    end(e.source), end(e.target), e.semantic, e.semanticsOrigin, e.kind, e.async, e.directed, e.routing, e.deliveryAttempts,
    e.compensationFor, e.compensationVisible, e.compensationProtocol, e.sourceAnchor ?? null, e.targetAnchor ?? null,
    lineOf(e, byId, all),
  ]);
  const reached = (offer.fragment.existing ?? []).map(({ nodeId }) => {
    const n = byId.get(nodeId);
    return n ? [n.id, n.type, n.serviceKind, n.databaseKind, n.queueKind, n.deliveryRole, n.parentId ?? null, categoryOf(n)] : [nodeId, null];
  });
  return JSON.stringify({ nodes, edges, reached });
}

/** The line a new connector draws round the shapes in its way, and where its words start, rounded to
 *  whole units. Routed on its own — the shapes are what can move it here. */
function lineOf(edge: DraftEdge, byId: ReadonlyMap<string, DraftNode>, all: readonly DraftNode[]): unknown {
  const source = byId.get(edge.source);
  const target = byId.get(edge.target);
  if (!source || !target) return null;
  const route = routeBetween(rectOf(source), rectOf(target), edge.routing, {
    anchors: { source: edge.sourceAnchor, target: edge.targetAnchor },
    obstacles: obstaclesForEdge(all, edge.source, edge.target, 'transient'),
  });
  return [flattenPath(route.d).map((p) => [Math.round(p.x), Math.round(p.y)]), Math.round(route.labelX), Math.round(route.labelY)];
}

export type Revalidation =
  /** Still exactly what was previewed: commit it. */
  | { kind: 'same' }
  /** Still on offer, but what it would add has changed: show this instead, and wait to be asked again. */
  | { kind: 'changed'; fresh: MaterializedContinuation }
  /** No longer on offer here at all. */
  | { kind: 'gone' };

/**
 * Whether a previewed suggestion still holds against the live drawing, checked as it is accepted —
 * inside the same store update as the commit, so nothing lands in between on this device. The rule is
 * asked again (relationships, eligibility, a Queue that has gained a consumer since), the fragment
 * placed again, and the result compared with what was previewed (`previewSignature`). A change
 * elsewhere in the diagram leaves all of that equal and never stops an accept.
 *
 * Local only: a collaborator's change that reaches the owner after this accept is merged by the
 * session's own rules, and undo stays selective.
 */
export function revalidateOffer(
  doc: DraftDocument,
  offer: MaterializedContinuation & { signature?: string },
  options: { level?: ViewLevel } = {},
): Revalidation {
  const fresh = continuationsFor(doc, offer.anchorId, 'invoke', { level: options.level }).find((c) => c.id === offer.id);
  if (!fresh) return { kind: 'gone' };
  const placed = materialize(doc, fresh);
  if (!placed) return { kind: 'gone' };
  if (JSON.stringify(fresh.fragment) !== JSON.stringify(offer.fragment)) return { kind: 'changed', fresh: placed };
  if (offer.signature !== undefined && previewSignature(doc, placed) !== offer.signature) return { kind: 'changed', fresh: placed };
  return { kind: 'same' };
}
