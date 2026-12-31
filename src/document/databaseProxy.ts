/**
 * What services reach a database through, put into a drawing that already has the service, the
 * database and the line between them. Two edits: a pooler set into one connector is a splice like any
 * other (`splice.ts`), and a connector turned to a proxy that is already there is the one below, so a
 * second service shares the pooler instead of being given one of its own.
 *
 * What tails the database's change log is not one of its callers, and neither edit touches it. It
 * holds a replication connection of its own for as long as it runs, which is not one to share, and
 * the arrow runs the other way in any case: out of the database, into the reader.
 */

import { baseCategory, categoryOf, type NodeCategory } from './connectorSemantics';
import { spliceEdgeInFlows } from './flow';
import { reconnectEdge } from './operations';
import { reinferIfEligible } from './reinfer';
import { readsChangeLog } from './technologyKind';
import type { DraftDocument, DraftEdge, DraftNode, EdgeSemantic } from './types';

/** The name a pooler arrives with: the word for what it does, where "Database Proxy" is what it is. */
export const POOLER_NAME = 'Connection Pooler';

/** What asks a database questions, as opposed to what stands in front of one or copies it. */
const CALLERS: ReadonlySet<NodeCategory> = new Set(['service', 'worker', 'scheduler', 'external', 'component']);
/** A line that says one of these is a copy being made or a reference, not a caller with connections to share. */
const NOT_A_CALLER: ReadonlySet<EdgeSemantic> = new Set(['replicates', 'syncs', 'cdc', 'implements', 'implementedBy', 'compensates']);

const nodeIn = (doc: DraftDocument, id: string): DraftNode | undefined => doc.nodes.find((node) => node.id === id);

/** A database a proxy can stand in front of: a store with connections to share, not one of its tables. */
export function takesProxy(node: DraftNode): boolean {
  return categoryOf(node) === 'database' && node.databaseKind !== 'table';
}

/** Whether `edge` is a service reaching a database with nothing in between. */
export function reachesDatabase(doc: DraftDocument, edge: DraftEdge): boolean {
  const [source, target] = [nodeIn(doc, edge.source), nodeIn(doc, edge.target)];
  if (!source || !target || !takesProxy(target) || readsChangeLog(source)) return false;
  return CALLERS.has(baseCategory(categoryOf(source))) && !(edge.semantic && NOT_A_CALLER.has(edge.semantic));
}

/** The connectors that reach a database directly: the ones a pooler put in front of it takes over. */
export function directCallers(doc: DraftDocument, databaseId: string): DraftEdge[] {
  return doc.edges.filter((edge) => edge.target === databaseId && reachesDatabase(doc, edge));
}

/** The proxies already in front of a database, each with the connector that reaches it. */
export function proxiesOf(doc: DraftDocument, databaseId: string): { proxy: DraftNode; onward: DraftEdge }[] {
  return doc.edges.flatMap((onward) => {
    const proxy = onward.target === databaseId ? nodeIn(doc, onward.source) : undefined;
    return proxy && categoryOf(proxy) === 'databaseProxy' ? [{ proxy, onward }] : [];
  });
}

/** Whether something already reads a database's change log, by an arrow out of it. */
export function changesRead(doc: DraftDocument, databaseId: string): boolean {
  return doc.edges.some((edge) => {
    const reader = edge.source === databaseId ? nodeIn(doc, edge.target) : undefined;
    return reader !== undefined && readsChangeLog(reader);
  });
}

/** The proxies a caller's connector could be turned to: in front of the same database, and not called by it already. */
export function proxiesFor(doc: DraftDocument, edge: DraftEdge): { proxy: DraftNode; onward: DraftEdge }[] {
  if (!reachesDatabase(doc, edge)) return [];
  return proxiesOf(doc, edge.target).filter(({ proxy }) => !doc.edges.some((other) => other.source === edge.source && other.target === proxy.id));
}

/**
 * A caller's connector turned to the proxy at the other end of `onwardId`, keeping everything that was
 * said on it. A relationship somebody chose stays (a service that reads still reads, through the
 * proxy); a flow that told the caller reaching the database now tells it through the proxy.
 */
export function throughProxy(doc: DraftDocument, edgeId: string, onwardId: string): DraftDocument {
  const onward = doc.edges.find((edge) => edge.id === onwardId);
  if (!onward) return doc;
  const turned = reconnectEdge(doc, edgeId, 'target', onward.source, undefined);
  if (turned === doc) return doc;
  return reinferIfEligible(spliceEdgeInFlows(turned, edgeId, [edgeId, onwardId]), edgeId, doc);
}
