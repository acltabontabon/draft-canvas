import { baseCategory, capabilityFor, categoryOf, holdsTheOther, type NodeCategory } from '../document/connectorSemantics';
import { MESSAGING_CATEGORIES, STORE_CATEGORIES } from '../document/edgeSemantics';
import type { DraftEdge, DraftNode, EdgeSemantic } from '../document/types';
import type { TrafficClass, UncertaintyReason, WorkloadKind } from './types';

export interface ClassifiedTraffic {
  from: string;
  to: string;
  class: TrafficClass;
  workload?: WorkloadKind;
  certainty: 'definite' | 'possible';
  uncertainty?: UncertaintyReason;
  sync: boolean;
  inferred: boolean;
}

const BASELINE_CLASSES = new Set<TrafficClass>(['request', 'data', 'publish', 'deliver']);

export function isBaselineClass(value: TrafficClass): boolean {
  return BASELINE_CLASSES.has(value);
}

function isCompute(category: NodeCategory): boolean {
  const base = baseCategory(category);
  return base === 'service' || base === 'external' || base === 'worker' || base === 'scheduler' || base === 'gateway' || base === 'internet' || base === 'place' || base === 'system';
}

function isOrigin(category: NodeCategory): boolean {
  return category === 'actor' || category === 'agent' || category === 'device';
}

function isMessaging(category: NodeCategory): boolean {
  return MESSAGING_CATEGORIES.has(category);
}

function isStore(category: NodeCategory): boolean {
  return STORE_CATEGORIES.has(category);
}

function isRuntimeCategory(category: NodeCategory): boolean {
  return isCompute(category) || isOrigin(category) || isMessaging(category) || isStore(category);
}

function workloadFor(value: TrafficClass): WorkloadKind | undefined {
  if (value === 'request') return 'request';
  if (value === 'publish' || value === 'deliver') return 'message';
  if (value === 'data') return 'data';
  return undefined;
}

function semanticClass(semantic: EdgeSemantic, source: NodeCategory, target: NodeCategory): { from: 'source' | 'target'; to: 'source' | 'target'; class: TrafficClass } {
  const sourceIsStore = isStore(source);
  const targetIsStore = isStore(target);
  const sourceIsMessaging = isMessaging(source);
  const targetIsMessaging = isMessaging(target);
  const sourceIsOrigin = isOrigin(source);
  const targetIsOrigin = isOrigin(target);

  if (targetIsOrigin) return { from: 'source', to: 'target', class: 'participant' };

  switch (semantic) {
    case 'routes':
      // A firewall or a proxy in front of a database or a broker passes on what somebody else asked of it.
      if (targetIsStore) return { from: 'source', to: 'target', class: 'data' };
      if (targetIsMessaging) return { from: 'source', to: 'target', class: 'publish' };
      return { from: 'source', to: 'target', class: isCompute(target) ? 'request' : 'unknown' };
    case 'http':
    case 'grpc':
    case 'calls':
    case 'triggers':
      return { from: 'source', to: 'target', class: isCompute(target) ? 'request' : 'unknown' };
    case 'command':
    case 'query':
    case 'event':
      if (semantic === 'query' && (sourceIsStore || targetIsStore)) {
        if (sourceIsStore && targetIsStore) return { from: 'source', to: 'target', class: 'background' };
        return sourceIsStore
          ? { from: 'target', to: 'source', class: 'data' }
          : { from: 'source', to: 'target', class: 'data' };
      }
      if (targetIsMessaging && !sourceIsMessaging) return { from: 'source', to: 'target', class: 'publish' };
      if (sourceIsMessaging && !targetIsMessaging) return { from: 'source', to: 'target', class: 'deliver' };
      if (isCompute(target)) return { from: 'source', to: 'target', class: 'request' };
      if (sourceIsOrigin && isCompute(target)) return { from: 'source', to: 'target', class: 'request' };
      return { from: 'source', to: 'target', class: 'unknown' };
    case 'reads':
    case 'writes':
    case 'readsWrites':
    case 'searches':
    case 'indexes':
    case 'invalidates':
    case 'watches':
      if (sourceIsStore && targetIsStore) return { from: 'source', to: 'target', class: 'background' };
      if (sourceIsStore) return { from: 'target', to: 'source', class: 'data' };
      if (targetIsStore) return { from: 'source', to: 'target', class: 'data' };
      // Read from or written to through what stands in front of it: the service waits on the proxy.
      if (target === 'databaseProxy') return { from: 'source', to: 'target', class: 'request' };
      return { from: 'source', to: 'target', class: 'unknown' };
    case 'ingests':
      if (sourceIsMessaging && targetIsStore) return { from: 'source', to: 'target', class: 'data' };
      return { from: 'source', to: 'target', class: 'background' };
    case 'publishes':
      if (targetIsMessaging && !sourceIsMessaging && isRuntimeCategory(source)) {
        return { from: 'source', to: 'target', class: 'publish' };
      }
      return { from: 'source', to: 'target', class: 'unknown' };
    case 'consumes':
      if (sourceIsMessaging && !targetIsMessaging) return { from: 'source', to: 'target', class: 'deliver' };
      if (targetIsMessaging && !sourceIsMessaging) return { from: 'target', to: 'source', class: 'deliver' };
      return { from: 'source', to: 'target', class: 'unknown' };
    case 'deliversTo':
    case 'fansOut':
      // Messaging to messaging is the common case here, not an edge case: a topic fanning out to a
      // queue per subscriber (SNS → SQS) is how most fan-outs are drawn.
      return sourceIsMessaging
        ? { from: 'source', to: 'target', class: 'deliver' }
        : { from: 'source', to: 'target', class: 'unknown' };
    case 'replicates':
    case 'cdc':
    case 'syncs':
    case 'transforms':
      return { from: 'source', to: 'target', class: 'background' };
    case 'deadLetters':
    case 'compensates':
      return { from: 'source', to: 'target', class: 'failure' };
    case 'uses':
      // A person using an app is at it now, and is the first to notice when it stops. Anything else
      // that uses something (a component, a library) only says what it is made with.
      if (sourceIsOrigin && isCompute(target)) return { from: 'source', to: 'target', class: 'request' };
      return { from: 'source', to: 'target', class: 'structural' };
    // Work that arrives at a network arrives somewhere in it, so what sent it feels the network go.
    // What goes out of one says only that something in there sends it, and not which.
    case 'enters':
      return { from: 'source', to: 'target', class: isCompute(target) ? 'request' : 'unknown' };
    case 'leaves':
    case 'dependsOn':
    case 'implements':
    case 'implementedBy':
      return { from: 'source', to: 'target', class: 'structural' };
    case 'asks':
    case 'delegates':
    case 'escalates':
    case 'notifies':
      return { from: 'source', to: 'target', class: 'participant' };
    default: {
      const exhaustive: never = semantic;
      return exhaustive;
    }
  }
}

/** The behaviours that put a connector outside baseline traffic, and what they make it instead. */
export function behaviourClass(kind: DraftEdge['kind']): TrafficClass | undefined {
  if (kind === 'retry') return 'retry';
  if (kind === 'failure' || kind === 'fallback') return 'failure';
  // A path held in reserve is its own class, not a failure route: nothing is set aside or
  // dead-lettered over it, and what it is worth depends on what it leads to (`outage.ts`).
  if (kind === 'failover') return 'failover';
  if (kind === 'callback') return 'callback';
  return undefined;
}

function defaultSemantic(source: NodeCategory, target: NodeCategory): EdgeSemantic | undefined {
  return capabilityFor(source, target)?.defaultRelation;
}

/**
 * A line into or out of the Internet carries no word of its own and gets none: what passes there is
 * whatever the two sides say to each other. It is work on its way all the same: read out of it by what
 * it arrives at, as what a firewall lets through is, and into it from a broker as a message handed over.
 */
function throughInternet(source: NodeCategory, target: NodeCategory): EdgeSemantic | undefined {
  if (source === 'internet') return 'routes';
  if (target !== 'internet') return undefined;
  return isMessaging(source) ? 'deliversTo' : 'calls';
}

/** Classify one connector while treating `source` and `target` as its concrete outer endpoints. */
export function classifyConnector(
  edge: Pick<DraftEdge, 'directed' | 'semantic' | 'kind' | 'condition' | 'async'>,
  source: DraftNode,
  target: DraftNode,
): ClassifiedTraffic {
  const sourceCategory = categoryOf(source);
  const targetCategory = categoryOf(target);
  const base = { from: source.id, to: target.id };
  if (!edge.directed) {
    return { ...base, class: 'association', certainty: 'definite', sync: false, inferred: false };
  }

  const semantic = edge.semantic ?? (holdsTheOther(source, target) ? undefined : defaultSemantic(sourceCategory, targetCategory)) ?? throughInternet(sourceCategory, targetCategory);
  const inferred = edge.semantic === undefined && semantic !== undefined;
  const classified = semantic === undefined ? { from: 'source' as const, to: 'target' as const, class: 'unknown' as const } : semanticClass(semantic, sourceCategory, targetCategory);
  // A behaviour only takes traffic out of the baseline; it never turns a structural or failure
  // relationship into a retry or callback that would then be reported as amplifying anything.
  const trafficClass = isBaselineClass(classified.class) ? behaviourClass(edge.kind) ?? classified.class : classified.class;

  const from = classified.from === 'source' ? source.id : target.id;
  const to = classified.to === 'source' ? source.id : target.id;
  const conditional = edge.kind === 'conditional' || edge.condition?.trim() !== undefined && edge.condition.trim() !== '';
  const certainty = conditional ? 'possible' : edge.semantic === 'publishes' && sourceCategory === 'objectStorage' ? 'possible' : 'definite';
  const uncertainty = conditional ? 'conditional' : edge.semantic === 'publishes' && sourceCategory === 'objectStorage' ? 'inferred-trigger' : undefined;
  // What sets something off from a store (a file arriving in a bucket) was kept before anybody was
  // told: the store does not wait on what it starts.
  const waits = trafficClass === 'data' || (trafficClass === 'request' && !isStore(sourceCategory));
  const sync = waits && edge.async !== true && (edge.kind === undefined || edge.kind === 'sync');
  return { from, to, class: trafficClass, workload: workloadFor(trafficClass), certainty, uncertainty, sync, inferred };
}
