import type { DraftDocument, DraftEdge, DraftNode } from './types';

/**
 * Which connectors touch each shape, worked out once per document write and shared by everything
 * that asks during it: a continuation's neighborhood, the direction its flow already runs, the
 * siblings it should line up with. Before this, each of those scanned every connector on every
 * call, and the direction reading also looked each neighbour up by a linear `find`.
 *
 * Keyed on the `edges` and `nodes` arrays themselves — a write replaces whichever changed, so a
 * cached index is never stale, and one that is no longer reachable is collected with its document.
 * A node's connectors are listed in the order they were drawn (the document's own order), which some
 * readers mean: a saga's missing undos are offered in the order its steps were drawn. A reader that
 * must not depend on drawing order — the flow direction and sibling readings — is written so it can't.
 *
 * Cost: O(N + E) to build, once per write; O(d) for each node's list after that.
 */
export interface Incidence {
  byId: ReadonlyMap<string, DraftNode>;
  /** Every connector with this node at either end, in drawing order. A self-loop is listed once. */
  incident(nodeId: string): readonly DraftEdge[];
}

const NONE: readonly DraftEdge[] = [];
const cache = new WeakMap<readonly DraftEdge[], WeakMap<readonly DraftNode[], Incidence>>();

export function incidenceOf(doc: Pick<DraftDocument, 'nodes' | 'edges'>): Incidence {
  let byNodes = cache.get(doc.edges);
  if (!byNodes) {
    byNodes = new WeakMap();
    cache.set(doc.edges, byNodes);
  }
  const cached = byNodes.get(doc.nodes);
  if (cached) return cached;
  const built = build(doc.nodes, doc.edges);
  byNodes.set(doc.nodes, built);
  return built;
}

function build(nodes: readonly DraftNode[], edges: readonly DraftEdge[]): Incidence {
  const byId = new Map<string, DraftNode>();
  for (const node of nodes) byId.set(node.id, node);
  const lists = new Map<string, DraftEdge[]>();
  const add = (id: string, edge: DraftEdge) => {
    const list = lists.get(id);
    if (list) list.push(edge);
    else lists.set(id, [edge]);
  };
  for (const edge of edges) {
    add(edge.source, edge);
    if (edge.target !== edge.source) add(edge.target, edge);
  }
  return { byId, incident: (nodeId) => lists.get(nodeId) ?? NONE };
}
