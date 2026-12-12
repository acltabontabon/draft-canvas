import type { DraftEdge, DraftNode } from '../../src/document/types';
import { edge, node } from './helpers';

/**
 * Small drawings of the ways parts stand in for one another, each saying only what its name says.
 * Shared by the walk's tests, the drawing tests and the browser journeys, so one account of
 * "a primary with a standby in another zone" is read everywhere.
 */
export interface Scenario {
  nodes: DraftNode[];
  edges: DraftEdge[];
}

const with_ = (base: DraftNode, extra: Partial<DraftNode>): DraftNode => ({ ...base, ...extra });
const copy = (id: string, source: string, target: string, mode?: 'sync' | 'async'): DraftEdge => ({ ...edge(id, source, target, { semantic: 'replicates' }), ...(mode ? { replicationMode: mode } : {}) });

/** An app writes to a primary; one replica is read from and can take over, one is for reporting only. */
export function primaryWithReplicas(options: { path?: boolean; mode?: 'sync' | 'async' } = {}): Scenario {
  return {
    nodes: [
      node('app', 'service', { text: 'Checkout' }),
      node('reports', 'service', { text: 'Reports' }),
      with_(node('db', 'database', { text: 'Orders DB', databaseKind: 'sql' }), { standsAs: 'primary', standsWith: 'orders', succession: 'holds' }),
      with_(node('replica', 'database', { text: 'Orders replica', databaseKind: 'sql' }), { standsAs: 'replica', standsWith: 'orders', succession: 'candidate', successionOrder: 1 }),
      with_(node('reporting', 'database', { text: 'Reporting copy', databaseKind: 'sql' }), { standsAs: 'replica', standsWith: 'orders', succession: 'never' }),
    ],
    edges: [
      edge('write', 'app', 'db', { semantic: 'writes' }),
      edge('read', 'app', 'replica', { semantic: 'reads' }),
      edge('report', 'reports', 'reporting', { semantic: 'reads' }),
      copy('copy1', 'db', 'replica', options.mode),
      copy('copy2', 'db', 'reporting', options.mode),
      ...(options.path ? [edge('held', 'app', 'replica', { semantic: 'writes', kind: 'failover' })] : []),
    ],
  };
}

/** A replica nobody said anything of: copied to, in no set. */
export function reportingReplica(): Scenario {
  return {
    nodes: [
      node('app', 'service', { text: 'Checkout' }),
      node('reports', 'service', { text: 'Reports' }),
      node('db', 'database', { text: 'Orders DB', databaseKind: 'sql' }),
      with_(node('copy', 'database', { text: 'Reporting copy', databaseKind: 'sql' }), { standsAs: 'replica' }),
    ],
    edges: [edge('write', 'app', 'db', { semantic: 'readsWrites' }), edge('report', 'reports', 'copy', { semantic: 'reads' }), copy('copies', 'db', 'copy')],
  };
}

/** A gateway routes to two services that both hold the work. */
export function activeActive(): Scenario {
  return {
    nodes: [
      node('user', 'actor', { text: 'Shopper' }),
      node('gw', 'service', { text: 'Gateway', serviceKind: 'gateway' }),
      with_(node('a', 'service', { text: 'Orders A' }), { standsAs: 'active', standsWith: 'orders', succession: 'holds' }),
      with_(node('b', 'service', { text: 'Orders B' }), { standsAs: 'active', standsWith: 'orders', succession: 'holds' }),
      node('db', 'database', { text: 'Orders DB' }),
    ],
    edges: [
      edge('in', 'user', 'gw', { semantic: 'calls' }),
      edge('toA', 'gw', 'a', { semantic: 'routes' }),
      edge('toB', 'gw', 'b', { semantic: 'routes' }),
      edge('aDb', 'a', 'db', { semantic: 'readsWrites' }),
      edge('bDb', 'b', 'db', { semantic: 'readsWrites' }),
    ],
  };
}

/** A gateway calls one service; another stands by, with or without a path, with or without a condition. */
export function activePassive(options: { path?: boolean; condition?: string; zones?: 'same' | 'apart' } = {}): Scenario {
  const zone = options.zones
    ? [
        with_(node('za', 'group', { text: 'Zone A' }), { failureDomain: 'zone' }),
        with_(node('zb', 'group', { text: 'Zone B' }), { failureDomain: 'zone' }),
      ]
    : [];
  const inA = options.zones ? { parentId: 'za' } : {};
  const inB = options.zones ? { parentId: options.zones === 'same' ? 'za' : 'zb' } : {};
  return {
    nodes: [
      ...zone,
      node('user', 'actor', { text: 'Shopper' }),
      node('gw', 'service', { text: 'Gateway', serviceKind: 'gateway' }),
      with_(node('active', 'service', { text: 'Orders' }), { standsAs: 'active', standsWith: 'orders', succession: 'holds', ...inA }),
      with_(node('standby', 'service', { text: 'Orders standby' }), { standsAs: 'standby', standsWith: 'orders', succession: 'candidate', ...inB }),
    ],
    edges: [
      edge('in', 'user', 'gw', { semantic: 'calls' }),
      edge('use', 'gw', 'active', { semantic: 'calls' }),
      ...(options.path ? [edge('held', 'gw', 'standby', { semantic: 'calls', kind: 'failover', ...(options.condition ? { condition: options.condition } : {}) })] : []),
    ],
  };
}

/** A leader and two followers with the same place in line. */
export function leaderElection(): Scenario {
  return {
    nodes: [
      node('client', 'service', { text: 'Client' }),
      with_(node('leader', 'service', { text: 'Node 1' }), { standsAs: 'leader', standsWith: 'cluster', succession: 'holds' }),
      with_(node('f1', 'service', { text: 'Node 2' }), { standsAs: 'follower', standsWith: 'cluster', succession: 'candidate', successionOrder: 1 }),
      with_(node('f2', 'service', { text: 'Node 3' }), { standsAs: 'follower', standsWith: 'cluster', succession: 'candidate', successionOrder: 1 }),
    ],
    edges: [edge('use', 'client', 'leader', { semantic: 'calls' })],
  };
}

/** Two services stand in for each other and both wait on one database. */
export function sharedDependency(): Scenario {
  const base = activeActive();
  return base;
}

/** A set where nobody said anything: two stores, one written to. */
export function nothingSaid(): Scenario {
  return {
    nodes: [
      node('app', 'service', { text: 'Checkout' }),
      with_(node('one', 'database', { text: 'Orders DB' }), { standsWith: 'orders' }),
      with_(node('two', 'database', { text: 'Orders DB 2' }), { standsWith: 'orders' }),
    ],
    edges: [edge('write', 'app', 'one', { semantic: 'readsWrites' })],
  };
}

/** A queue hands work to one consumer; another stands by for it over a path held in reserve. */
export function consumerTakeover(delivery?: 'at-most-once' | 'at-least-once' | 'exactly-once'): Scenario {
  const handOff = (id: string, target: string, kind?: 'failover'): DraftEdge => ({ ...edge(id, 'queue', target, { semantic: 'deliversTo', ...(kind ? { kind } : {}) }), ...(delivery ? { delivery } : {}) });
  return {
    nodes: [
      node('producer', 'service', { text: 'Orders' }),
      node('queue', 'queue', { text: 'Order events', queueKind: 'stream' }),
      with_(node('one', 'service', { text: 'Billing', serviceKind: 'worker' }), { standsWith: 'billing', succession: 'holds' }),
      with_(node('two', 'service', { text: 'Billing standby', serviceKind: 'worker' }), { standsWith: 'billing', succession: 'candidate' }),
      node('ledger', 'database', { text: 'Ledger' }),
    ],
    edges: [
      edge('publish', 'producer', 'queue', { semantic: 'publishes' }),
      handOff('deliver', 'one'),
      handOff('held', 'two', 'failover'),
      edge('w1', 'one', 'ledger', { semantic: 'writes' }),
      edge('w2', 'two', 'ledger', { semantic: 'writes' }),
    ],
  };
}

/** A caller with a circuit-breaker fallback whose target may be down too. */
export function fallbackToCache(): Scenario {
  return {
    nodes: [node('app', 'service', { text: 'Catalog' }), node('pricing', 'service', { text: 'Pricing' }), node('defaults', 'service', { text: 'Default prices' })],
    edges: [edge('ask', 'app', 'pricing', { semantic: 'calls' }), edge('else', 'app', 'defaults', { semantic: 'calls', kind: 'fallback' })],
  };
}
