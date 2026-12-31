import { beforeEach, describe, expect, it, vi } from 'vitest';
import { contextMenuCommandsFor, menuItemsOf } from '../src/commands/contextMenu';
import { edgeCommands, nodeCommands, primaryCommandsFor } from '../src/commands/registry';
import type { CommandContext } from '../src/commands/types';
import { categoryOf, inferRelationship, type CategorizableNode } from '../src/document/connectorSemantics';
import { directCallers, proxiesFor, reachesDatabase } from '../src/document/databaseProxy';
import { relationshipCaptionLabel } from '../src/document/edgeSemantics';
import { createDocument, type CreateNodeInput } from '../src/document/factory';
import { boundsOf, rectsOverlap } from '../src/document/operations';
import { pipelineEnd, readsChangeLog, shapeForTechnology } from '../src/document/technologyKind';
import type { DraftDocument, DraftEdge, DraftNode } from '../src/document/types';
import { capabilityFor } from '../src/document/connectorSemantics';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { conceptShapes } from '../src/lib/conceptPresets';
import { technologyShapes } from '../src/ui/Editor/toolbar/technologyShapes';

vi.mock('../src/lib/preferences', async (original) => ({ ...(await original<object>()), readPreference: () => null, writePreference: () => undefined }));

const store = () => useEditorStore.getState();
const doc = () => store().document;
const node = (id: string) => doc().nodes.find((entry) => entry.id === id)!;
const edgeBetween = (from: string, to: string) => doc().edges.find((edge) => edge.source === from && edge.target === to);
const add = (input: Partial<CreateNodeInput> & Pick<CreateNodeInput, 'type' | 'x' | 'y'>): DraftNode => store().addNode(input as CreateNodeInput)!;
const pooler = () => doc().nodes.find((entry) => entry.serviceKind === 'database-proxy')!;
const caption = (edge: DraftEdge | undefined) => edge?.semantic && relationshipCaptionLabel(edge.semantic, { source: categoryOf(node(edge.source)), target: categoryOf(node(edge.target)) });
const context = () => ({ editor: store(), ui: useUiStore.getState() }) as unknown as CommandContext;
const ids = (commands: { id: string }[]) => commands.map((command) => command.id);
/** A shape's own tiles, without the way inside that every service has. */
const tiles = (id: string) => ids(primaryCommandsFor(context(), node(id))).filter((entry) => entry !== 'look-inside');

/** Nothing stands on anything else: what putting a third shape between two used to do. */
function nothingCovered(view: DraftDocument) {
  const shapes = view.nodes.filter((entry) => entry.type !== 'group');
  return shapes.every((a, i) => shapes.slice(i + 1).every((b) => !rectsOverlap(a, b)));
}

beforeEach(() => {
  __resetInteraction();
  store().setDocument(createDocument());
});

describe('what a database proxy is', () => {
  it('is what a product known for it is, and an ordinary proxy or load balancer stays one', () => {
    for (const name of ['PgBouncer', 'Amazon RDS Proxy', 'ProxySQL', 'PgBouncer 1.22', 'Cloud SQL Auth Proxy', 'MariaDB MaxScale']) {
      expect(shapeForTechnology(name), name).toEqual({ type: 'service', serviceKind: 'database-proxy' });
    }
    expect(shapeForTechnology('nginx')).toEqual({ type: 'service', serviceKind: 'proxy' });
    expect(shapeForTechnology('Envoy')).toEqual({ type: 'service', serviceKind: 'proxy' });
    expect(shapeForTechnology('HAProxy')).toEqual({ type: 'service', serviceKind: 'load-balancer' });
  });

  it('reads the way people say it, on both of its sides', () => {
    const orders: CategorizableNode = { type: 'service', serviceKind: 'api' };
    const proxy: CategorizableNode = { type: 'service', serviceKind: 'database-proxy' };
    const database: CategorizableNode = { type: 'database', databaseKind: 'sql' };
    const said = (from: CategorizableNode, to: CategorizableNode) => relationshipCaptionLabel(inferRelationship(from, to)!.semantic!, { source: categoryOf(from), target: categoryOf(to) });
    expect(said(orders, proxy)).toBe('connects through');
    expect(said(proxy, database)).toBe('pools connections to');
    // One known for choosing a database per query says that instead.
    expect(said({ ...proxy, technology: 'ProxySQL' }, database)).toBe('forwards queries to');
    expect(said({ ...proxy, technology: 'PgBouncer' }, database)).toBe('pools connections to');
    // Drawn as an ordinary proxy, as every diagram before this kind had to, it is not called unusual.
    expect(said({ type: 'service', serviceKind: 'proxy' }, database)).toBe('forwards queries to');
    expect(capabilityFor('gateway', 'database')!.status).toBe('unusual');
    expect(capabilityFor('loadBalancer', 'database')!.status).toBe('unusual');
  });

  it('keeps its own words when the answer is drawn too', () => {
    expect(relationshipCaptionLabel('calls', { hasResponse: true, source: 'service', target: 'databaseProxy' })).toBe('connects through');
    expect(relationshipCaptionLabel('calls', { hasResponse: true, source: 'service', target: 'service' })).toBe('requests');
  });

  it('is told from the name only for a change log, never for a runtime that may do anything', () => {
    expect(readsChangeLog({ text: 'CDC Connector' })).toBe(true);
    expect(readsChangeLog({ text: 'Orders change data capture' })).toBe(true);
    expect(readsChangeLog({ text: 'Relay', technology: 'Debezium' })).toBe(true);
    expect(readsChangeLog({ text: 'Kafka Connect', technology: 'Kafka Connect' })).toBe(false);
    expect(readsChangeLog({ text: 'Orders Worker' })).toBe(false);
    expect(readsChangeLog({ text: 'Source Connector' })).toBe(false);
    expect(pipelineEnd({ text: 'Source Connector' })).toBe('source');
    expect(pipelineEnd({ text: 'S3 sink connector' })).toBe('sink');
    expect(pipelineEnd({ text: 'Relay', technology: 'AWS DMS' })).toBe('source');
    expect(pipelineEnd({ text: 'Connector' })).toBeUndefined();
  });
});

describe('a pooler put into a connector', () => {
  /** Orders reaching its database at the distance two shapes are usually drawn at. */
  function pair(extra: Partial<CreateNodeInput> = {}) {
    const orders = add({ type: 'service', serviceKind: 'api', x: 0, y: 0, text: 'Orders', ...extra });
    const database = add({ type: 'database', databaseKind: 'sql', x: 320, y: 0, text: 'Orders DB', ...extra });
    const edge = store().connect(orders.id, database.id)!;
    return { orders, database, edge };
  }

  it('opens the room it needs, stands between the two, and is one undo step', () => {
    const { orders, database, edge } = pair();
    const before = doc();
    const steps = store().history.past.length;
    store().insertPoolerOnEdge(edge.id);

    expect(pooler()).toMatchObject({ text: 'Connection Pooler', serviceKind: 'database-proxy' });
    expect(caption(edgeBetween(orders.id, pooler().id))).toBe('connects through');
    expect(caption(edgeBetween(pooler().id, database.id))).toBe('pools connections to');
    expect(edgeBetween(orders.id, database.id)).toBeUndefined();
    expect(nothingCovered(doc())).toBe(true);
    expect(node(orders.id)).toMatchObject({ x: orders.x, y: orders.y });
    expect(pooler().x).toBeGreaterThan(orders.x + orders.width);
    expect(pooler().x + pooler().width).toBeLessThan(node(database.id).x);
    expect(node(database.id).y).toBe(database.y);

    expect(store().history.past).toHaveLength(steps + 1);
    store().undo();
    expect(doc().nodes).toEqual(before.nodes);
    expect(doc().edges).toEqual(before.edges);
  });

  it('moves nothing where there is room already', () => {
    const orders = add({ type: 'service', x: 0, y: 0, text: 'Orders' });
    const database = add({ type: 'database', x: 1200, y: 0, text: 'Orders DB' });
    const edge = store().connect(orders.id, database.id)!;
    store().insertPoolerOnEdge(edge.id);
    expect(node(database.id)).toMatchObject({ x: 1200, y: 0 });
    expect(nothingCovered(doc())).toBe(true);
  });

  it('keeps what the connector said, and tells its flow through the pooler', () => {
    const { orders, database, edge } = pair();
    const evidence = [{ path: 'src/orders/repository.ts', basis: 'observed' as const, line: 8 }];
    useEditorStore.setState((state) => ({ document: { ...state.document, edges: state.document.edges.map((entry) => (entry.id === edge.id ? { ...entry, evidence, label: 'orders, order lines' } : entry)) } }));
    const flow = store().createFlow()!;
    store().addEdgeToFlow(flow, edge.id);
    store().insertPoolerOnEdge(edge.id);

    const into = edgeBetween(orders.id, pooler().id)!;
    const out = edgeBetween(pooler().id, database.id)!;
    expect(into).toMatchObject({ label: 'orders, order lines', evidence });
    expect(out.label).toBeUndefined();
    const told = doc().flows[0]!.steps.flatMap((step) => [step.edgeId, ...(step.extraEdgeIds ?? [])]);
    expect(told).toEqual(expect.arrayContaining([into.id, out.id]));
    expect(told).not.toContain(edge.id);
  });

  it('keeps a relationship somebody chose, where the proxy passes it on', () => {
    const { orders, database, edge } = pair();
    store().setEdgeSemantic(edge.id, 'reads');
    store().insertPoolerOnEdge(edge.id);
    const into = edgeBetween(orders.id, pooler().id)!;
    expect(into).toMatchObject({ semantic: 'reads', semanticsOrigin: 'explicit' });
    expect(caption(into)).toBe('reads through');
    expect(edgeBetween(pooler().id, database.id)).toMatchObject({ semantic: 'routes', semanticsOrigin: 'inferred' });
  });

  it('opens room down the page where the two stand one over the other', () => {
    const orders = add({ type: 'service', x: 0, y: 0, text: 'Orders' });
    const database = add({ type: 'database', x: 0, y: 200, text: 'Orders DB' });
    const edge = store().connect(orders.id, database.id)!;
    store().insertPoolerOnEdge(edge.id);
    expect(nothingCovered(doc())).toBe(true);
    expect(node(database.id).x).toBe(database.x);
    expect(pooler().y).toBeGreaterThan(orders.y + orders.height);
    expect(pooler().y + pooler().height).toBeLessThan(node(database.id).y);
  });

  it('never moves a shape whose position is locked, and still covers nothing', () => {
    const { database, edge } = pair();
    store().holdNodes([database.id], true);
    store().insertPoolerOnEdge(edge.id);
    expect(node(database.id)).toMatchObject({ x: database.x, y: database.y });
    expect(nothingCovered(doc())).toBe(true);
  });

  it('leaves a line somebody bent as it was, and stands on it', () => {
    const { orders, database, edge } = pair();
    store().setEdgeWaypoints(edge.id, [{ x: 250, y: 400 }]);
    store().insertPoolerOnEdge(edge.id);
    expect(node(orders.id)).toMatchObject({ x: orders.x, y: orders.y });
    expect(node(database.id)).toMatchObject({ x: database.x, y: database.y });
    expect(pooler().y).toBeGreaterThan(200);
  });

  it('joins the boundary both ends are in, and neither of two they are in apart', () => {
    const network = add({ type: 'group', boundaryPreset: 'network', x: -200, y: -200, width: 1200, height: 600, text: 'VPC' });
    const apps = add({ type: 'group', boundaryPreset: 'private-subnet', x: -100, y: -100, width: 360, height: 300, text: 'Apps', parentId: network.id });
    const data = add({ type: 'group', boundaryPreset: 'private-subnet', x: 320, y: -100, width: 360, height: 300, text: 'Data', parentId: network.id });
    const orders = add({ type: 'service', x: 0, y: 0, text: 'Orders', parentId: apps.id });
    const database = add({ type: 'database', x: 440, y: 0, text: 'Orders DB', parentId: data.id });
    const edge = store().connect(orders.id, database.id)!;
    store().insertPoolerOnEdge(edge.id);
    expect(pooler().parentId).toBe(network.id);
    expect(rectsOverlap(pooler(), node(apps.id))).toBe(false);
    expect(rectsOverlap(pooler(), node(data.id))).toBe(false);
    // The subnet went with its database, and the network still holds them all.
    expect(node(database.id).parentId).toBe(data.id);
    const held = boundsOf(doc().nodes.filter((entry) => entry.id !== network.id))!;
    const outer = node(network.id);
    expect(outer.x + outer.width).toBeGreaterThanOrEqual(held.x + held.width);
  });

  it('is for a service reaching a database, and nothing else', () => {
    const { database } = pair();
    const cdc = add({ type: 'service', serviceKind: 'worker', x: 700, y: 0, text: 'CDC Connector' });
    const changes = store().connect(database.id, cdc.id)!;
    const replica = add({ type: 'database', databaseKind: 'sql', x: 700, y: 300, text: 'Replica' });
    const copy = store().connect(database.id, replica.id)!;
    const table = add({ type: 'database', databaseKind: 'table', x: 0, y: 600, text: 'orders' });
    const service = add({ type: 'service', x: 0, y: 300, text: 'Reports' });
    const toTable = store().connect(service.id, table.id)!;
    for (const edge of [changes, copy, toTable]) {
      expect(reachesDatabase(doc(), edge)).toBe(false);
      store().insertPoolerOnEdge(edge.id);
    }
    expect(pooler()).toBeUndefined();
  });
});

describe('a proxy services share', () => {
  it('takes over every service that reached the database, and leaves the change log alone', () => {
    const database = add({ type: 'database', databaseKind: 'sql', x: 600, y: 100, text: 'Payments DB' });
    const orders = add({ type: 'service', x: 0, y: 0, text: 'Orders' });
    const refunds = add({ type: 'service', x: 0, y: 240, text: 'Refunds' });
    const cdc = add({ type: 'service', serviceKind: 'worker', x: 900, y: 100, text: 'Debezium' });
    store().connect(orders.id, database.id);
    const refundsEdge = store().connect(refunds.id, database.id)!;
    const changes = store().connect(database.id, cdc.id)!;
    expect(directCallers(doc(), database.id)).toHaveLength(2);
    const steps = store().history.past.length;
    store().addPooler(database.id);

    expect(caption(edgeBetween(orders.id, pooler().id))).toBe('connects through');
    expect(caption(edgeBetween(refunds.id, pooler().id))).toBe('connects through');
    // The very same connectors, turned: what was said on them, and every reference to them, holds.
    expect(edgeBetween(refunds.id, pooler().id)!.id).toBe(refundsEdge.id);
    expect(doc().edges.filter((edge) => edge.source === pooler().id)).toHaveLength(1);
    expect(edgeBetween(database.id, cdc.id)).toMatchObject({ id: changes.id, semantic: 'cdc' });
    expect(nothingCovered(doc())).toBe(true);
    expect(store().history.past).toHaveLength(steps + 1);
  });

  it('stands before a database nothing calls yet', () => {
    const database = add({ type: 'database', databaseKind: 'sql', x: 600, y: 100, text: 'Payments DB' });
    store().addPooler(database.id);
    expect(pooler().x + pooler().width).toBeLessThan(database.x);
    expect(caption(edgeBetween(pooler().id, database.id))).toBe('pools connections to');
    expect(node(database.id)).toMatchObject({ x: 600, y: 100 });
  });

  it('is offered to the next service that reaches the same database, flows and all', () => {
    const database = add({ type: 'database', databaseKind: 'sql', x: 600, y: 100, text: 'Payments DB' });
    store().addPooler(database.id);
    const orders = add({ type: 'service', x: -300, y: 0, text: 'Orders' });
    const edge = store().connect(orders.id, database.id)!;
    const flow = store().createFlow()!;
    store().addEdgeToFlow(flow, edge.id);
    expect(proxiesFor(doc(), edge).map(({ proxy }) => proxy.id)).toEqual([pooler().id]);
    const offered = edgeCommands(context(), edge).find((command) => command.id === 'edge-through-proxy')!;
    expect(offered.title).toBe('Connect through Connection Pooler');
    store().connectThroughProxy(edge.id, pooler().id);

    expect(edgeBetween(orders.id, pooler().id)).toMatchObject({ id: edge.id, semantic: 'calls' });
    expect(edgeBetween(orders.id, database.id)).toBeUndefined();
    const onward = edgeBetween(pooler().id, database.id)!;
    expect(doc().flows[0]!.steps.flatMap((step) => [step.edgeId, ...(step.extraEdgeIds ?? [])])).toEqual([edge.id, onward.id]);
    // Already through it, so there is nothing left to offer.
    expect(proxiesFor(doc(), edgeBetween(orders.id, pooler().id)!)).toEqual([]);
  });

  it('reaches a primary and a read replica alike', () => {
    const proxy = add({ type: 'service', serviceKind: 'database-proxy', x: 0, y: 0, text: 'ProxySQL', technology: 'ProxySQL' });
    const primary = add({ type: 'database', databaseKind: 'sql', x: 400, y: 0, text: 'Primary' });
    const replica = add({ type: 'database', databaseKind: 'sql', x: 400, y: 240, text: 'Read Replica' });
    expect(caption(store().connect(proxy.id, primary.id)!)).toBe('forwards queries to');
    expect(caption(store().connect(proxy.id, replica.id)!)).toBe('forwards queries to');
  });
});

describe('what a database’s changes go through', () => {
  it('is one action from the database, and already says what it does', () => {
    const database = add({ type: 'database', databaseKind: 'sql', x: 0, y: 0, text: 'Orders DB' });
    const command = nodeCommands(context(), node(database.id)).find((entry) => entry.id === 'add-cdc-connector')!;
    command.run(context());
    const connector = doc().nodes.find((entry) => entry.text === 'CDC Connector')!;
    expect(connector.serviceKind).toBe('worker');
    expect(edgeBetween(database.id, connector.id)).toMatchObject({ semantic: 'cdc', semanticsOrigin: 'inferred' });
    // A topic for the changes comes next, and one reader of the log is not offered twice.
    expect(tiles(connector.id)).toEqual(['publish-to-topic']);
    expect(ids(nodeCommands(context(), node(database.id)))).not.toContain('add-cdc-connector');
    primaryCommandsFor(context(), node(connector.id))[0]!.run(context());
    const topic = doc().nodes.find((entry) => entry.type === 'queue')!;
    expect(topic).toMatchObject({ queueKind: 'stream', text: 'Topic' });
    expect(edgeBetween(connector.id, topic.id)).toMatchObject({ semantic: 'publishes' });
  });

  it('is not what an ordinary source connector does: that one queries', () => {
    const database = add({ type: 'database', databaseKind: 'sql', x: 0, y: 0, text: 'Orders DB' });
    nodeCommands(context(), node(database.id)).find((entry) => entry.id === 'add-source-connector')!.run(context());
    const connector = doc().nodes.find((entry) => entry.text === 'Source Connector')!;
    expect(edgeBetween(database.id, connector.id)).toMatchObject({ semantic: 'reads' });
  });

  it('is not offered a pooler to go through', () => {
    const database = add({ type: 'database', databaseKind: 'sql', x: 0, y: 0, text: 'Orders DB' });
    const debezium = add({ type: 'service', serviceKind: 'worker', x: 400, y: 0, text: 'Relay', technology: 'Debezium' });
    const backwards = store().connect(debezium.id, database.id)!;
    expect(ids(edgeCommands(context(), backwards))).not.toContain('insert-pooler');
    store().addPooler(database.id);
    expect(edgeBetween(debezium.id, database.id)).toBeDefined();
  });
});

describe('where the actions are', () => {
  it('keeps a plain Data Store’s tiles, and gives a relational one its two', () => {
    const plain = add({ type: 'database', x: 0, y: 0, text: 'Store' });
    const sql = add({ type: 'database', databaseKind: 'sql', x: 0, y: 300, text: 'Orders DB' });
    const nosql = add({ type: 'database', databaseKind: 'nosql', x: 0, y: 600, text: 'Catalog' });
    const cache = add({ type: 'database', databaseKind: 'cache', x: 0, y: 900, text: 'Sessions' });
    expect(tiles(plain.id)).toEqual(['add-replica']);
    expect(tiles(sql.id)).toEqual(['add-replica', 'add-pooler', 'add-cdc-connector']);
    expect(tiles(nosql.id)).toEqual(['add-replica', 'add-cdc-connector']);
    expect(tiles(cache.id)).toEqual(['add-replica']);
    expect(ids(nodeCommands(context(), node(plain.id)))).toEqual(expect.arrayContaining(['add-pooler', 'add-cdc-connector']));
    expect(ids(nodeCommands(context(), node(cache.id)))).not.toContain('add-pooler');
  });

  it('offers a database proxy a store, and a gateway its service', () => {
    const proxy = add({ type: 'service', serviceKind: 'database-proxy', x: 0, y: 0, text: 'PgBouncer' });
    const gateway = add({ type: 'service', serviceKind: 'gateway', x: 0, y: 300, text: 'Gateway' });
    expect(tiles(proxy.id)).toEqual(['add-data-store']);
    expect(tiles(gateway.id)).toEqual(['add-routed-service']);
    store().addDataStore(proxy.id);
    const database = doc().nodes.find((entry) => entry.type === 'database')!;
    expect(caption(edgeBetween(proxy.id, database.id))).toBe('pools connections to');
    store().addRoutedService(proxy.id);
    expect(doc().nodes.filter((entry) => entry.serviceKind === 'api')).toHaveLength(0);
  });

  it('are the palette’s, and take no row of the connector’s right-click menu', () => {
    const database = add({ type: 'database', databaseKind: 'sql', x: 600, y: 0, text: 'Orders DB' });
    const orders = add({ type: 'service', x: 0, y: 0, text: 'Orders' });
    const edge = store().connect(orders.id, database.id)!;
    const menu = () => {
      store().setSelection({ nodes: [], edges: [edge.id] });
      return ids(menuItemsOf(contextMenuCommandsFor(context(), { kind: 'edge', id: edge.id }, { x: 0, y: 0 })).map((item) => item.command)).filter((id) => id === 'insert-pooler' || id === 'edge-through-proxy');
    };
    expect(menu()).toEqual([]);
    expect(ids(edgeCommands(context(), edge))).toContain('insert-pooler');
    const proxy = add({ type: 'service', serviceKind: 'database-proxy', x: 300, y: 300, text: 'PgBouncer' });
    store().connect(proxy.id, database.id);
    expect(menu()).toEqual([]);
    expect(ids(edgeCommands(context(), edge))).toEqual(expect.arrayContaining(['insert-pooler', 'edge-through-proxy']));
  });
});

describe('found by name', () => {
  it.each([
    ['pgbouncer', 'PgBouncer', undefined],
    ['rds proxy', 'Amazon RDS Proxy', undefined],
    ['proxysql', 'ProxySQL', undefined],
    ['debezium', 'Debezium', undefined],
    ['aws dms', 'AWS DMS', undefined],
    ['kafka connect', 'Kafka Connect', 'cluster'],
    ['msk connect', 'Amazon MSK Connect', 'cluster'],
  ])('%s is the product itself, and where connectors run is a boundary', (typed, technology, boundaryPreset) => {
    const [first] = technologyShapes(typed);
    expect(first!.technology).toBe(technology);
    expect(first!.start?.boundaryPreset).toBe(boundaryPreset);
  });

  it.each([
    ['connection pool', 'Connection Pooler'],
    ['database proxy', 'Database Proxy'],
    ['cdc', 'CDC Connector'],
    ['change data', 'CDC Connector'],
    ['source con', 'Source Connector'],
    ['sink con', 'Sink Connector'],
    ['connector runtime', 'Connector Runtime'],
    ['nat', 'NAT Gateway'],
    ['igw', 'Internet Gateway'],
    ['vpn gateway', 'VPN'],
    ['egress', 'Egress'],
    ['namespace', 'Namespace'],
    ['account', 'Account'],
    ['deployment', 'Deployment'],
    // What anybody typing it has always been after.
    ['database', 'SQL Database'],
    ['proxy', 'Proxy'],
    ['cloud', 'Internet'],
  ])('%s leads with %s', (typed, label) => {
    expect(conceptShapes(typed)[0]!.label).toBe(label);
  });
});
