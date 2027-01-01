import { clusterHolds, isCluster } from './boundaryKinds';
import type { CreateNodeInput } from './factory';
import type { DraftDocument, DraftEdge, DraftNode } from './types';

/**
 * Where, in a messaging cluster, a connector ends: the cluster itself, or one of the topics and
 * queues in it. An arrow drawn to a cluster is a real relationship and stays one until somebody says
 * which topic it means, so nothing here ever moves an end by itself: it says what the choice is
 * between, for the list a drop opens, the connector's own panel and the commands.
 */

type Shapes = Pick<DraftDocument, 'nodes'>;

/** Whether a Boundary carries topics or queues: its product says so, or it names none and holds one. */
export function carriesMessages(doc: Shapes, node: DraftNode): boolean {
  if (!isCluster(node)) return false;
  return clusterHolds(node) !== undefined || (!node.technology && resourcesIn(doc, node.id).length > 0);
}

/**
 * The topics and queues in a cluster, however deep in the boundaries it holds, in the order they are
 * read on the canvas: down, then across. A list in any other order has to be searched to be matched
 * with the picture beside it.
 */
export function resourcesIn(doc: Shapes, clusterId: string): DraftNode[] {
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const under = (node: DraftNode) => {
    const seen = new Set<string>();
    for (let at = node.parentId; at && !seen.has(at); at = byId.get(at)?.parentId) {
      if (at === clusterId) return true;
      seen.add(at);
    }
    return false;
  };
  return doc.nodes.filter((node) => node.type === 'queue' && under(node)).sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Every cluster of the view that carries topics or queues, as they are read on the canvas. */
export function messagingClusters(doc: Shapes): DraftNode[] {
  return doc.nodes.filter((node) => carriesMessages(doc, node)).sort((a, b) => a.y - b.y || a.x - b.x);
}

/** The innermost cluster carrying messages that a shape stands in. */
export function clusterOf(doc: Shapes, node: DraftNode): DraftNode | undefined {
  const byId = new Map(doc.nodes.map((entry) => [entry.id, entry]));
  const seen = new Set<string>();
  for (let at = node.parentId; at && !seen.has(at); at = byId.get(at)?.parentId) {
    seen.add(at);
    const boundary = byId.get(at);
    if (boundary && carriesMessages(doc, boundary)) return boundary;
  }
  return undefined;
}

/** What one more thing in a cluster is: what its product carries, else what it already holds. */
export function resourceMadeIn(doc: Shapes, cluster: DraftNode): Omit<CreateNodeInput, 'x' | 'y' | 'parentId'> & { text: string } {
  const kind = clusterHolds(cluster) ?? resourcesIn(doc, cluster.id)[0]?.queueKind ?? 'stream';
  return kind === 'queue' ? { type: 'queue', queueKind: 'queue', text: 'Queue' } : { type: 'queue', queueKind: kind, text: 'Topic' };
}

/** A connector's end at a messaging cluster. */
export interface ClusterEnd {
  end: 'source' | 'target';
  cluster: DraftNode;
  /** What it ends at there now: the cluster itself, or something in it. */
  at: DraftNode;
}

/**
 * The end of a connector that stands at a messaging cluster or at a topic in one, or `undefined`.
 * Where both do (one cluster copied into another), it is the end the arrow points at.
 */
export function clusterEnd(doc: Shapes, edge: Pick<DraftEdge, 'source' | 'target'>): ClusterEnd | undefined {
  for (const end of ['target', 'source'] as const) {
    const at = doc.nodes.find((node) => node.id === edge[end]);
    if (!at) continue;
    if (carriesMessages(doc, at)) return { end, cluster: at, at };
    const cluster = at.type === 'queue' ? clusterOf(doc, at) : undefined;
    if (cluster) return { end, cluster, at };
  }
  return undefined;
}
