import { categoryOf } from '../document/connectorSemantics';
import { incidenceOf } from '../document/incidence';
import { storeConventionOf } from './composition';
import type { DraftDocument, DraftNodeType, ViewLevel } from '../document/types';
import type { IncidentEdge, Neighborhood } from './types';

/** Node types a continuation can hang off — or connect to. Annotations, boundaries and routing
 *  points never do. */
export const ANCHOR_TYPES: ReadonlySet<DraftNodeType> = new Set<DraftNodeType>(['service', 'database', 'queue', 'actor', 'component']);

/**
 * One node, its one-hop surroundings, and the connectors leaving its outbound neighbors — the only
 * graph context a rule is ever given. Read off the document's shared incidence index
 * (`document/incidence.ts`), built once per write, so each call costs the degree of the node and its
 * outbound neighbors rather than a scan of every connector. Connectors keep the order they were drawn
 * in, as they always have here.
 *
 * Returns `undefined` when the node does not exist.
 */
export function neighborhoodOf(
  doc: DraftDocument,
  nodeId: string,
  /** What this view is showing, where that is known — see `src/depth/level.ts`. Passed in rather
   *  than read off the document, because the level in force may be the one the room outside hands
   *  down, which only the caller can work out. */
  level?: ViewLevel,
): Neighborhood | undefined {
  const { byId, incident } = incidenceOf(doc);
  const node = byId.get(nodeId);
  if (!node) return undefined;
  const out: Neighborhood['out'] = [];
  const incoming: Neighborhood['in'] = [];
  for (const edge of incident(nodeId)) {
    if (edge.source === nodeId) {
      const other = byId.get(edge.target);
      if (other) out.push({ edge, other, category: categoryOf(other) });
    } else {
      const other = byId.get(edge.source);
      if (other) incoming.push({ edge, other, category: categoryOf(other) });
    }
  }
  const outOfOut = new Map<string, IncidentEdge[]>();
  const inOfOut = new Map<string, IncidentEdge[]>();
  for (const { other: neighbor } of out) {
    if (outOfOut.has(neighbor.id)) continue;
    const leaving: IncidentEdge[] = [];
    const arriving: IncidentEdge[] = [];
    for (const edge of incident(neighbor.id)) {
      if (edge.source === neighbor.id && edge.target !== nodeId) {
        const other = byId.get(edge.target);
        if (other) leaving.push({ edge, other, category: categoryOf(other) });
      } else if (edge.target === neighbor.id && edge.source !== nodeId && edge.source !== neighbor.id) {
        const other = byId.get(edge.source);
        if (other) arriving.push({ edge, other, category: categoryOf(other) });
      }
    }
    outOfOut.set(neighbor.id, leaving);
    inOfOut.set(neighbor.id, arriving);
  }
  const category = categoryOf(node);
  const storeConvention = storeConventionOf(doc.nodes);
  return {
    node,
    category,
    out,
    in: incoming,
    outOfOut,
    inOfOut,
    level,
    key: neighborhoodKey(category, level, out, incoming),
    ...(storeConvention ? { storeConvention } : {}),
  };
}

/**
 * A fingerprint that changes exactly when something a rule could react to changes: the node's own
 * category, the view level (rules are quiet at some altitudes and only exist at others, so an Escape
 * pressed in a System Context view says nothing about the same shape drawn at a component level),
 * or the set/semantics of its incident connectors. Positions, labels and unrelated parts of the
 * diagram do not move it — a dismissal survives those, and stops surviving the moment the user
 * draws something at this node.
 */
function neighborhoodKey(
  category: string,
  level: ViewLevel | undefined,
  out: Neighborhood['out'],
  incoming: Neighborhood['in'],
): string {
  const parts = [...out, ...incoming]
    .map(({ edge }) => `${edge.id}:${edge.source}>${edge.target}:${edge.semantic ?? ''}`)
    .sort();
  // A level that is unset and one that is `none` both say nothing is known, and read the same.
  const known = level !== undefined && level !== 'none' ? level : '';
  return `${category}|${known}|${parts.join(',')}`;
}
