import { beforeEach, describe, expect, it } from 'vitest';
import { goesInside, roomsFor } from '../src/document/belonging';
import { NEW_NEIGHBOUR_GAP, placeNewShape } from '../src/document/companion';
import { continuationsFor } from '../src/continuation/engine';
import { materialize } from '../src/continuation/materialize';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { inferRelationship } from '../src/document/connectorSemantics';
import { addEdges, addNodes, containsRect, rectsOverlap } from '../src/document/operations';
import type { BoundaryPreset, DraftDocument, DraftNode } from '../src/document/types';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';

/**
 * Where a shape goes that an action makes beside another, when both could be in a Boundary: in it, with
 * the Boundary grown or room opened, and never across an edge.
 */
const store = () => useEditorStore.getState();
const doc = () => store().document;
const get = (id: string) => doc().nodes.find((node) => node.id === id)!;
const boundary = (id: string, boundaryPreset: BoundaryPreset, box: [number, number, number, number], extra: Partial<DraftNode> = {}): DraftNode => ({
  ...createNode({ type: 'group', boundaryPreset, text: id, x: box[0], y: box[1], width: box[2], height: box[3] }),
  id,
  ...extra,
});
const shape = (id: string, type: DraftNode['type'], x: number, y: number, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ type, text: id, x, y, ...extra }), id, ...extra });

/** A database in the corner of a small subnet of a network, with another subnet to its left. */
const network = (extra: DraftNode[] = [], db: Partial<DraftNode> = {}): DraftDocument =>
  addNodes(createDocument(), [
    boundary('vpc', 'network', [0, 0, 868, 392]),
    boundary('apps', 'private-subnet', [36, 56, 420, 300], { parentId: 'vpc', z: 1 }),
    boundary('data', 'private-subnet', [492, 56, 340, 240], { parentId: 'vpc', z: 1 }),
    shape('db', 'database', 528, 112, { databaseKind: 'sql', parentId: 'data', z: 2, ...db }),
    ...extra,
  ]);

const made = () => get(store().selection.nodes[0]!);
/** Every shape is inside what it is a member of, and over the edge of nothing. */
const tidy = () => {
  const { nodes } = doc();
  const under = (node: DraftNode, id: string): boolean => node.parentId === id || nodes.some((entry) => entry.id === node.parentId && under(entry, id));
  for (const node of nodes) {
    for (const other of nodes) {
      if (node === other || other.type !== 'group') continue;
      if (under(node, other.id)) expect(containsRect(other, node), `${node.text} in ${other.text}`).toBe(true);
      else if (!under(other, node.id)) expect(rectsOverlap(other, node), `${node.text} over ${other.text}`).toBe(false);
    }
  }
};

beforeEach(() => {
  __resetInteraction();
  store().setDocument(createDocument());
});

describe('what an action adds beside a shape in a boundary', () => {
  it('stays in the boundary, which grows with those round it', () => {
    store().setDocument(network());
    store().addCompanion('db', { type: 'service', serviceKind: 'worker', text: 'CDC Connector' }, 'Add CDC connector');
    expect(made().parentId).toBe('data');
    expect(get('data').width).toBeGreaterThan(340);
    expect(get('vpc').width).toBeGreaterThan(868);
    // Nothing else had to move.
    expect([get('db').x, get('apps').x, get('data').x]).toEqual([528, 36, 492]);
    tidy();
    store().undo();
    expect([get('data').width, get('vpc').width]).toEqual([340, 868]);
  });

  it('opens room in front of a database at the edge of its subnet', () => {
    store().setDocument(network());
    store().addPooler('db');
    expect(made().parentId).toBe('data');
    expect(made().x + made().width).toBeLessThan(get('db').x);
    // The subnet beside it is not run over, and nothing before the database moved.
    expect([get('apps').x, get('data').x]).toEqual([36, 492]);
    tidy();
    store().undo();
    expect(get('db').x).toBe(528);
  });

  it('opens no room by moving a locked shape, and still puts the new one somewhere clear', () => {
    store().setDocument(network([], { held: true }));
    store().addPooler('db');
    expect(get('db').x).toBe(528);
    expect(doc().nodes.some((node) => node.id !== made().id && node.type !== 'group' && rectsOverlap(node, made()))).toBe(false);
  });

  it('leaves a locked boundary as big as it is', () => {
    const file = network();
    store().setDocument({ ...file, nodes: file.nodes.map((node) => (node.id === 'data' ? { ...node, held: true } : node)) });
    store().addCompanion('db', { type: 'service', serviceKind: 'worker', text: 'CDC Connector' }, 'Add CDC connector');
    expect([get('data').width, get('data').height]).toEqual([340, 240]);
  });

  it('puts a consumer outside the cluster its topic is in, and a dead-letter queue inside', () => {
    const cluster = (technology: string, queueKind: 'stream' | 'queue') =>
      addNodes(createDocument(), [
        boundary('vpc', 'network', [0, 0, 900, 700]),
        boundary('cluster', 'cluster', [60, 80, 600, 400], { parentId: 'vpc', technology, z: 1 }),
        shape('topic', 'queue', 96, 140, { queueKind, parentId: 'cluster', z: 2 }),
      ]);
    store().setDocument(cluster('Amazon MSK', 'stream'));
    store().addConsumer('topic');
    expect(made().parentId).toBe('vpc');
    expect(made().x).toBeGreaterThan(get('cluster').x + get('cluster').width);
    tidy();
    store().setDocument(cluster('RabbitMQ', 'queue'));
    store().addDeadLetterQueue('topic');
    expect(made().parentId).toBe('cluster');
    tidy();
  });
});

describe('a shape made by its name', () => {
  it('goes beside the selected one and in its boundary, whether or not there is room yet', () => {
    const file = network();
    const service = createNode({ type: 'service', x: 0, y: 0, text: 'Reports' });
    const db = file.nodes.find((node) => node.id === 'db')!;
    const spot = placeNewShape(file, service, { host: db, middle: { x: 0, y: 0 } });
    expect(spot.parentId).toBe('data');
    expect(spot.x - db.x - db.width).toBe(NEW_NEIGHBOUR_GAP);
    store().setDocument(file);
    store().addNode({ ...service, x: spot.x, y: spot.y, parentId: spot.parentId });
    tidy();
  });

  it('goes inside a selected boundary where its kind usually does, and beside it where not', () => {
    const file = network();
    const at = (id: string) => file.nodes.find((node) => node.id === id)!;
    const group = (boundaryPreset: BoundaryPreset, extra: Partial<DraftNode> = {}) => ({ type: 'group' as const, boundaryPreset, ...extra });
    expect(goesInside(file, { type: 'service' }, at('data'))).toBe(true);
    expect(goesInside(file, group('cluster'), at('data'))).toBe(true);
    expect(goesInside(file, group('private-subnet'), at('vpc'))).toBe(true);
    // A second subnet or a second network is as often beside the first.
    expect(goesInside(file, group('private-subnet'), at('data'))).toBe(false);
    expect(goesInside(file, group('network'), at('vpc'))).toBe(false);
    // What a boundary is drawn to leave out, and what is a remark.
    for (const type of ['actor', 'note', 'text'] as const) expect(goesInside(file, { type }, at('vpc')), type).toBe(false);
    expect(goesInside(file, { type: 'service', serviceKind: 'internet' }, at('vpc'))).toBe(false);
    expect(goesInside(file, { type: 'service' }, { ...at('vpc'), folded: { width: 900, height: 480 } })).toBe(false);
    // A region stands in an account, not in another region.
    expect(goesInside(file, group('deployment', { failureDomain: 'region' }), boundary('account', 'deployment', [0, 0, 400, 300]))).toBe(true);
    expect(goesInside(file, group('deployment', { failureDomain: 'region' }), boundary('region', 'deployment', [0, 0, 400, 300], { failureDomain: 'region' }))).toBe(false);
  });

  it('stands outside the boundaries it calls on, unless one is for those who do', () => {
    const file = network();
    const at = (id: string) => file.nodes.find((node) => node.id === id)!;
    const vpc = at('vpc');
    const internet = createNode({ type: 'service', serviceKind: 'internet', x: 0, y: 0 });
    // With the network selected, a shape deep inside it, or neither and the middle of the view in it.
    for (const where of [{ host: vpc }, { host: at('db') }, {}]) {
      const spot = placeNewShape(file, internet, { ...where, middle: { x: 650, y: 200 } });
      expect(spot.parentId).toBeUndefined();
      expect(spot.x + internet.width).toBe(vpc.x - NEW_NEIGHBOUR_GAP);
      expect(rectsOverlap(vpc, { ...spot, width: internet.width, height: internet.height })).toBe(false);
    }
    // Pointed at, it goes where it was put.
    expect(placeNewShape(file, internet, { pointer: { x: 470, y: 330 }, middle: { x: 0, y: 0 } }).x).toBe(470 - internet.width / 2);
    // Customers in a boundary of their own are joined by the next one.
    const people = addNodes(file, [boundary('people', 'group', [-600, 0, 400, 300]), shape('shopper', 'actor', -560, 60, { parentId: 'people' })]);
    const person = createNode({ type: 'actor', x: 0, y: 0 });
    expect(placeNewShape(people, person, { host: people.nodes.at(-1)!, middle: { x: 0, y: 0 } }).parentId).toBe('people');
    expect(goesInside(people, person, people.nodes.at(-2)!)).toBe(true);
    expect(goesInside(people, person, vpc)).toBe(false);
  });

  it('is a part of a cluster only where the cluster is for that', () => {
    const file = addNodes(createDocument(), [
      boundary('eks', 'cluster', [0, 0, 900, 700], { technology: 'Amazon EKS' }),
      boundary('msk', 'cluster', [60, 80, 400, 300], { technology: 'Apache Kafka', parentId: 'eks' }),
      boundary('connect', 'cluster', [500, 80, 300, 300], { technology: 'Kafka Connect', parentId: 'eks' }),
      shape('topic', 'queue', 96, 140, { queueKind: 'stream', parentId: 'msk' }),
      shape('debezium', 'service', 540, 140, { serviceKind: 'worker', parentId: 'connect' }),
    ]);
    const at = (id: string) => file.nodes.find((node) => node.id === id)!;
    const ids = (host: string, what: Pick<DraftNode, 'type' | 'serviceKind'>) => {
      const { within, notIn } = roomsFor(file, at(host), what);
      return [within.map((node) => node.id), notIn.map((node) => node.id)];
    };
    expect(ids('topic', { type: 'service' })).toEqual([['eks'], ['msk']]);
    expect(ids('topic', { type: 'queue' })).toEqual([['msk', 'eks'], []]);
    expect(ids('debezium', { type: 'queue' })).toEqual([['eks'], ['connect']]);
    expect(ids('debezium', { type: 'service', serviceKind: 'worker' })).toEqual([['connect', 'eks'], []]);
    expect(goesInside(file, { type: 'service' }, at('msk'))).toBe(false);
    expect(goesInside(file, { type: 'queue' }, at('msk'))).toBe(true);
    expect(goesInside(file, { type: 'service' }, at('eks'))).toBe(true);
  });
});

describe('what Tab suggests in boundaries inside boundaries', () => {
  const suggested = (file: DraftDocument, id: string) => {
    const [offer] = continuationsFor(file, id, 'select');
    return { offer: offer!, node: materialize(file, offer!)!.nodes[0]! };
  };

  it('joins the boundary it lies in when it does not fit in the innermost', () => {
    const queue = shape('q', 'queue', 528, 112, { queueKind: 'queue', parentId: 'data', z: 2 });
    const base = network([], {});
    const file: DraftDocument = {
      ...base,
      nodes: [...base.nodes.filter((node) => node.id !== 'db').map((node) => (node.id === 'data' ? { ...node, width: 212, height: 140 } : node)), queue, shape('api', 'service', 100, 112, { parentId: 'apps' })],
    };
    const wired = addEdges(file, [createEdge({ source: 'api', target: 'q', ...inferRelationship(file.nodes.at(-1)!, queue), semanticsOrigin: 'inferred' })]);
    const { node } = suggested(wired, 'q');
    // It once belonged to nothing, drawn inside the network: the network's next move left it behind.
    expect(node.parentId).toBe('vpc');
    expect(rectsOverlap(node, wired.nodes.find((entry) => entry.id === 'data')!)).toBe(false);
  });
});
