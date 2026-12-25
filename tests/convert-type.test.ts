import { beforeEach, describe, expect, it } from 'vitest';
import { BOUNDARY_HEADER_BAND } from '../src/document/boundaryHeader';
import { convertedNode, convertNodeType } from '../src/document/convert';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { DEFAULTS, LIMITS } from '../src/document/limits';
import { addEdges, addNodes, anchorOffsetY } from '../src/document/operations';
import { parseDocument } from '../src/document/validate';
import { serializeDocument } from '../src/export/project';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';

describe('convertedNode', () => {
  it('keeps the id, a typed name, details and room; resets kind and size around the centre', () => {
    const service = {
      ...createNode({ type: 'service', serviceKind: 'worker', text: 'Order events', x: 100, y: 100, technology: 'Node.js 22' }),
      attachments: [{ id: 'a1', type: 'note' as const, text: 'why' }],
    };
    const queue = convertedNode(service, 'queue');
    expect(queue.id).toBe(service.id);
    expect(queue.type).toBe('queue');
    expect(queue.text).toBe('Order events');
    expect(queue.serviceKind).toBeUndefined();
    expect(queue.queueKind).toBe('queue');
    expect(queue.technology).toBe('Node.js 22');
    expect(queue.attachments).toEqual(service.attachments);
    expect(queue.height).toBe(DEFAULTS.queueNamedHeight);
    expect(queue.x + queue.width / 2).toBeCloseTo(service.x + service.width / 2, 0);
    expect(queue.y + queue.height / 2).toBeCloseTo(service.y + service.height / 2, 0);
  });

  it('gives an automatic name the new shape\'s own', () => {
    const service = createNode({ type: 'service', x: 0, y: 0 });
    expect(service.textOrigin).toBe('auto');
    const actor = convertedNode(service, 'actor');
    expect(actor.text).toBe('User');
    expect(actor.actorKind).toBe('human');
    expect(actor.textOrigin).toBe('auto');
  });

  it('drops a dead-letter role on leaving Queue', () => {
    const dlq = createNode({ type: 'queue', deliveryRole: 'dead-letter', text: 'DLQ', x: 0, y: 0 });
    expect(convertedNode(dlq, 'service').deliveryRole).toBeUndefined();
  });

  // Was: a durable Data Store turned into a Service kept `durability`, which a Service cannot hold:
  // the outage walk still called it durable while Details hid the field, and a reload dropped it.
  it('drops durability on leaving a Data Store or Queue, and keeps it between the two', () => {
    const store = { ...createNode({ type: 'database', text: 'Orders DB', x: 0, y: 0 }), durability: 'durable' as const };
    expect(convertedNode(store, 'service').durability).toBeUndefined();
    expect(convertedNode(store, 'queue').durability).toBe('durable');
  });

  // Was: the new box was centred with no clamp, so a shape converted beside the edge of the canvas
  // sat past it until the next open moved it back.
  it('keeps a shape converted beside the edge of the canvas on it, as the next open would', () => {
    const edge = LIMITS.maxCoordinate;
    const service = createNode({ type: 'service', text: 'Edge', x: edge - 10, y: -edge + 10 });
    const doc = addNodes(createDocument('C'), [service]);
    const actor = convertNodeType(doc, service.id, 'actor').nodes[0]!;
    expect(actor.x).toBe(edge);
    expect(actor.y).toBe(-edge);
    const reopened = parseDocument(serializeDocument({ ...doc, nodes: [actor] }));
    if (!reopened.ok) throw new Error(reopened.error);
    expect(reopened.document.nodes[0]).toEqual(actor);
  });

  it('leaves a document alone for a non-architecture shape or the same type', () => {
    const note = createNode({ type: 'note', x: 0, y: 0 });
    const service = createNode({ type: 'service', x: 0, y: 0 });
    const doc = addNodes(createDocument('C'), [note, service]);
    expect(convertNodeType(doc, note.id, 'queue')).toBe(doc);
    expect(convertNodeType(doc, service.id, 'service')).toBe(doc);
  });
});

describe('store: convertSelection', () => {
  const store = useEditorStore;

  beforeEach(() => {
    __resetInteraction();
    store.setState({
      document: createDocument('Store'),
      history: { past: [], future: [] },
      selection: { nodes: [], edges: [] },
      clipboard: null,
      revision: 0,
    });
  });

  it('turns a Service into a Queue in one step, re-inferring only inferred connectors', () => {
    const api = createNode({ type: 'service', serviceKind: 'api', x: 0, y: 0 });
    const middle = createNode({ type: 'service', text: 'Order events', x: 300, y: 0 });
    const billing = createNode({ type: 'service', x: 600, y: 0 });
    const inferred = createEdge({ source: api.id, target: middle.id, semantic: 'calls', semanticsOrigin: 'inferred' });
    const chosen = createEdge({ source: middle.id, target: billing.id, semantic: 'calls', semanticsOrigin: 'explicit' });
    store.setState({ document: addEdges(addNodes(createDocument('S'), [api, middle, billing]), [inferred, chosen]) });
    store.getState().setSelection({ nodes: [middle.id], edges: [] });
    store.getState().convertSelection('queue');

    const doc = store.getState().document;
    expect(doc.nodes.find((n) => n.id === middle.id)?.type).toBe('queue');
    expect(doc.edges.find((e) => e.id === inferred.id)?.semantic).toBe('command');
    expect(doc.edges.find((e) => e.id === chosen.id)?.semantic).toBe('calls');
    expect(store.getState().history.past.at(-1)?.label).toBe('Turn into Queue');
  });
});

/**
 * A shape's box follows what is said about it. Was: it grew down and to the right, or was swapped for
 * another round its own middle, so a description on a Service took every level arrow into it 15 px
 * down or more, and making it an API took them 18 px up: an arrow drawn straight came out stepped.
 */
describe('a shape whose box changes keeps its connection points where they were', () => {
  const store = useEditorStore;
  const long = 'Takes an order from the basket, checks stock, reserves it for ten minutes and hands the order to payment before telling the customer.';
  const edits: [string, Partial<Parameters<typeof createNode>[0]> & { type: 'service' | 'database' | 'queue' | 'component' }, (id: string) => void][] = [
    ['a description on a Service', { type: 'service' }, (id) => store.getState().setNodeC4Text(id, { description: long })],
    ['the first name of a Queue', { type: 'queue', text: '' }, (id) => store.getState().updateNodeText(id, 'orders')],
    ['a long name on a Component', { type: 'component' }, (id) => store.getState().updateNodeText(id, 'Order events for billing and fulfilment in Europe')],
    ['a Service made an API', { type: 'service' }, (id) => store.getState().updateNodeById(id, { serviceKind: 'api' })],
    ['an API made a plain Service', { type: 'service', serviceKind: 'api' }, (id) => store.getState().updateNodeById(id, { serviceKind: 'generic' })],
    ['a technology that makes it a Load Balancer', { type: 'service' }, (id) => store.getState().setNodeC4Text(id, { technology: 'HAProxy' })],
    ['a Service turned into a Data Store', { type: 'service' }, () => store.getState().convertSelection('database')],
    ['a Data Store turned into a Service', { type: 'database' }, () => store.getState().convertSelection('service')],
    ['a small box fitted to its words', { type: 'service', text: long, width: 120, height: 48 }, () => store.getState().fitSelectedLabels()],
  ];
  it.each(edits)('%s', (_, input, edit) => {
    __resetInteraction();
    const shape = createNode({ text: 'Orders', x: 400, y: 200, ...input });
    store.setState({ document: addNodes(createDocument('Level'), [shape]), history: { past: [], future: [] }, selection: { nodes: [shape.id], edges: [] } });
    edit(shape.id);
    const now = store.getState().document.nodes[0]!;
    expect([now.width, now.height]).not.toEqual([shape.width, shape.height]);
    // To the nearest whole pixel.
    expect(Math.abs(now.y + anchorOffsetY(now) - shape.y - anchorOffsetY(shape))).toBeLessThan(0.51);
    expect(Math.abs(now.x + now.width / 2 - shape.x - shape.width / 2)).toBeLessThan(0.51);
    expect(store.getState().history.past).toHaveLength(1);
  });

  it('grows down, and not up over the title, at the top of a boundary', () => {
    __resetInteraction();
    const boundary = createNode({ id: 'shop', type: 'group', text: 'Online store', x: 0, y: 0, width: 700, height: 460 });
    const orders = createNode({ type: 'service', text: 'Orders', x: 60, y: 64, parentId: 'shop' });
    const over = createNode({ type: 'service', text: 'Basket', x: 360, y: 10, parentId: 'shop' });
    store.setState({ document: addNodes(createDocument('Level'), [boundary, orders, over]), history: { past: [], future: [] }, selection: { nodes: [], edges: [] } });
    for (const node of [orders, over]) store.getState().setNodeC4Text(node.id, { description: long.repeat(2) });
    const [, first, second] = store.getState().document.nodes;
    expect(first!.height).toBeGreaterThan(140);
    expect(first!.y).toBeGreaterThan(BOUNDARY_HEADER_BAND);
    expect(first!.y).toBeLessThan(orders.y);
    // Already over it by hand: no further.
    expect(second!.y).toBe(over.y);
  });

  it('stays where it is when the change says how big it is, and never moves a note', () => {
    __resetInteraction();
    const service = createNode({ type: 'service', text: 'Orders', x: 400, y: 200 });
    const note = createNode({ type: 'note', text: 'Why', x: 0, y: 0 });
    store.setState({ document: addNodes(createDocument('Level'), [service, note]), history: { past: [], future: [] }, selection: { nodes: [], edges: [] } });
    store.getState().updateNodeById(service.id, { serviceKind: 'api', width: 300, height: 160 });
    store.getState().updateNodeText(note.id, long.repeat(3), { height: 400 });
    expect(store.getState().document.nodes.map(({ x, y }) => [x, y])).toEqual([[400, 200], [0, 0]]);
  });
});
