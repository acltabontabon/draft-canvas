import { beforeEach, describe, expect, it } from 'vitest';
import { createAttachment, createDocument, createEdge, createNode, type CreateNodeInput } from '../src/document/factory';
import { createFlow } from '../src/document/flow';
import { LIMITS } from '../src/document/limits';
import { addEdges, addNodes, setParent } from '../src/document/operations';
import { bridgeProblems, bridgeThrough, canSpliceInto, removeAndBridge, spliceNodeIntoEdge } from '../src/document/splice';
import type { Attachment, DraftDocument, DraftEdge, DraftNode } from '../src/document/types';
import { connectorRoutes } from '../src/edges/connectorRoutes';
import { flattenPath } from '../src/edges/routing';
import { parseDocument } from '../src/document/validate';
import { serializeDocument } from '../src/export/project';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';

function node(input: CreateNodeInput): DraftNode {
  return createNode(input);
}

function graph(nodes: DraftNode[], edges: DraftEdge[]): DraftDocument {
  return addEdges(addNodes(createDocument('Splice'), nodes), edges);
}

function edgeBetween(doc: DraftDocument, source: string, target: string) {
  return doc.edges.find((e) => e.source === source && e.target === target);
}

function notes(...texts: string[]): Attachment[] {
  return texts.map((text) => createAttachment({ type: 'note', text }));
}

/** What the next open of `doc` keeps, and what it had to repair to keep it. */
function reopened(doc: DraftDocument) {
  const result = parseDocument(serializeDocument(doc));
  if (!result.ok) throw new Error(result.error);
  return result;
}

describe('spliceNodeIntoEdge', () => {
  const api = node({ type: 'service', serviceKind: 'api', text: 'Orders API', x: 0, y: 0 });
  const billing = node({ type: 'service', text: 'Billing', x: 600, y: 0 });
  const queue = node({ type: 'queue', text: 'orders', x: 300, y: 0 });

  it('puts a Queue between two services, asynchronous on both legs', () => {
    const edge = createEdge({ source: api.id, target: billing.id, label: 'places order' });
    const doc = graph([api, billing, queue], [edge]);
    const { doc: next, legs } = spliceNodeIntoEdge(doc, edge.id, queue.id);

    expect(legs).not.toBeNull();
    expect(next.edges.some((e) => e.id === edge.id)).toBe(false);
    const into = edgeBetween(next, api.id, queue.id)!;
    const out = edgeBetween(next, queue.id, billing.id)!;
    expect(into.label).toBe('places order');
    expect(out.label).toBeUndefined();
    expect(into.semantic).toBe('command');
    expect(into.async).toBe(true);
    expect(out.semantic).toBe('consumes');
    expect(out.async).toBe(true);
    expect(into.semanticsOrigin).toBe('inferred');
  });

  it('keeps the flow beat by telling both legs', () => {
    const edge = createEdge({ source: api.id, target: billing.id });
    const flow = createFlow({ title: 'Checkout' });
    flow.steps = [{ id: 'fs1', edgeId: edge.id, caption: 'pay' }];
    const doc = { ...graph([api, billing, queue], [edge]), flows: [flow] };
    const { doc: next, legs } = spliceNodeIntoEdge(doc, edge.id, queue.id);

    expect(next.flows[0]!.steps.map((s) => s.edgeId)).toEqual(legs);
    expect(next.flows[0]!.steps[0]!.caption).toBe('pay');
  });

  it('keeps everything that was said about the connector, and what undoes it', () => {
    // A queue put into a payment used to delete its refund: a compensation goes with the connector it
    // undoes, and the splice removed that connector.
    const pays: DraftEdge = {
      ...createEdge({ source: api.id, target: billing.id, label: 'takes payment', condition: 'if in stock' }),
      cadence: 'every hour',
      proposed: true,
      kept: ['meaning'],
      evidence: [{ path: 'src/orders.ts', basis: 'observed' }],
    };
    const refund: DraftEdge = { ...createEdge({ source: api.id, target: billing.id, semantic: 'compensates' }), compensationFor: pays.id, compensationName: 'Refund' };
    const { doc: next, legs } = spliceNodeIntoEdge(graph([api, billing, queue], [pays, refund]), pays.id, queue.id);
    const into = next.edges.find((edge) => edge.id === legs![0])!;
    const out = next.edges.find((edge) => edge.id === legs![1])!;
    expect(into).toMatchObject({ label: 'takes payment', condition: 'if in stock', cadence: 'every hour', proposed: true, kept: ['meaning'], evidence: pays.evidence });
    // One line of a proposal is a proposal either side of what stands in it.
    expect(out.proposed).toBe(true);
    expect(out.cadence).toBeUndefined();
    expect(next.edges.find((edge) => edge.id === refund.id)).toMatchObject({ compensationFor: into.id, compensationName: 'Refund' });
    expect(reopened(next).document.edges.find((edge) => edge.id === refund.id)?.compensationFor).toBe(into.id);
  });

  it('leaves a compensation spliced into undoing what it undid', () => {
    const pays = createEdge({ source: api.id, target: billing.id });
    const refund: DraftEdge = { ...createEdge({ source: api.id, target: billing.id, semantic: 'compensates' }), semanticsOrigin: 'inferred', compensationFor: pays.id, compensationName: 'Refund' };
    const { doc: next, legs } = spliceNodeIntoEdge(graph([api, billing, queue], [pays, refund]), refund.id, queue.id);
    expect(next.edges.find((edge) => edge.id === legs![0])).toMatchObject({ semantic: 'compensates', compensationFor: pays.id, compensationName: 'Refund' });
    expect(next.edges.find((edge) => edge.id === legs![1])).not.toHaveProperty('compensationFor');
  });

  it('puts a delivery guarantee on the leg that still hands messages on, and drops one nothing can hold', () => {
    const worker = node({ type: 'service', serviceKind: 'worker', text: 'Worker', x: 900, y: 0 });
    const hands: DraftEdge = { ...createEdge({ source: queue.id, target: billing.id, semantic: 'consumes' }), delivery: 'at-least-once' };
    const between = spliceNodeIntoEdge(graph([queue, billing, worker], [hands]), hands.id, worker.id);
    expect(between.doc.edges.map((edge) => edge.delivery)).toEqual(['at-least-once', undefined]);

    const primary = node({ type: 'database', text: 'Orders', x: 0, y: 0 });
    const replica = node({ type: 'database', text: 'Orders copy', x: 600, y: 0 });
    const copies: DraftEdge = { ...createEdge({ source: primary.id, target: replica.id, semantic: 'replicates' }), replicationMode: 'sync' };
    const through = spliceNodeIntoEdge(graph([primary, replica, worker], [copies]), copies.id, worker.id);
    // Neither leg copies one store to another now, so there is no copy for a write to wait for.
    expect(through.doc.edges.map((edge) => edge.replicationMode)).toEqual([undefined, undefined]);
  });

  it('refuses shapes that never stand in a line, and either end of the connector', () => {
    const actor = node({ type: 'actor', x: 300, y: 0 });
    const edge = createEdge({ source: api.id, target: billing.id });
    const doc = graph([api, billing, actor], [edge]);
    expect(canSpliceInto(doc, edge.id, actor.id)).toBe(false);
    expect(canSpliceInto(doc, edge.id, api.id)).toBe(false);
    expect(spliceNodeIntoEdge(doc, edge.id, actor.id).doc).toBe(doc);
  });

  it('refuses a shape already wired to one end', () => {
    const edge = createEdge({ source: api.id, target: billing.id });
    const existing = createEdge({ source: api.id, target: queue.id });
    const doc = graph([api, billing, queue], [edge, existing]);
    expect(canSpliceInto(doc, edge.id, queue.id)).toBe(false);
  });

  it('infers each leg through a Junction', () => {
    const junction = node({ type: 'ellipse', x: 300, y: 0 });
    const store = node({ type: 'database', x: 600, y: 0 });
    const edge = createEdge({ source: api.id, target: store.id });
    const { doc: next } = spliceNodeIntoEdge(graph([api, store, junction], [edge]), edge.id, junction.id);
    const into = edgeBetween(next, api.id, junction.id)!;
    expect(into.semantic).toBeDefined();
  });
});

describe('removeAndBridge', () => {
  const client = node({ type: 'actor', text: 'Client', x: 0, y: 0 });
  const gateway = node({ type: 'service', serviceKind: 'gateway', text: 'Gateway', x: 300, y: 0 });
  const api = node({ type: 'service', serviceKind: 'api', text: 'API', x: 600, y: 0 });
  const other = node({ type: 'service', text: 'Other', x: 600, y: 200 });

  it('joins Client → Gateway → API into Client → API, keeping the flow', () => {
    const a = createEdge({ source: client.id, target: gateway.id, label: 'requests' });
    const b = createEdge({ source: gateway.id, target: api.id, label: 'routes' });
    const flow = createFlow({ title: 'Request' });
    flow.steps = [
      { id: 's1', edgeId: a.id, caption: 'Client asks.' },
      { id: 's2', edgeId: b.id, caption: 'Gateway routes.' },
    ];
    const doc = { ...graph([client, gateway, api], [a, b]), flows: [flow] };
    const result = removeAndBridge(doc, [gateway.id])!;

    expect(result.joined).toBe(1);
    expect(result.doc.nodes.some((n) => n.id === gateway.id)).toBe(false);
    const joined = edgeBetween(result.doc, client.id, api.id)!;
    expect(joined.label).toBe('requests');
    expect(result.doc.edges).toHaveLength(1);
    const steps = result.doc.flows[0]!.steps;
    expect(steps).toHaveLength(1);
    expect(steps[0]!.edgeId).toBe(joined.id);
    expect(steps[0]!.caption).toBe('Client asks. Gateway routes.');
  });

  it('joins one way in to every way out', () => {
    const a = createEdge({ source: client.id, target: gateway.id });
    const b = createEdge({ source: gateway.id, target: api.id });
    const c = createEdge({ source: gateway.id, target: other.id });
    const result = removeAndBridge(graph([client, gateway, api, other], [a, b, c]), [gateway.id])!;
    expect(result.joined).toBe(2);
    expect(edgeBetween(result.doc, client.id, api.id)).toBeDefined();
    expect(edgeBetween(result.doc, client.id, other.id)).toBeDefined();
  });

  it('keeps how often it runs, that it is proposed, and what undoes either leg', () => {
    const into: DraftEdge = { ...createEdge({ source: client.id, target: gateway.id }), cadence: 'nightly' };
    const out: DraftEdge = { ...createEdge({ source: gateway.id, target: api.id }), proposed: true };
    const saga = node({ type: 'service', text: 'Saga', x: 300, y: 300 });
    const undo: DraftEdge = { ...createEdge({ source: saga.id, target: api.id, semantic: 'compensates' }), compensationFor: out.id };
    const next = removeAndBridge(graph([client, gateway, api, saga], [into, out, undo]), [gateway.id])!.doc;
    const joined = edgeBetween(next, client.id, api.id)!;
    expect(joined).toMatchObject({ cadence: 'nightly', proposed: true });
    expect(edgeBetween(next, saga.id, api.id)?.compensationFor).toBe(joined.id);
  });

  it('is still an undoing only of something that is still there, and never of itself', () => {
    const undoing = (source: DraftNode, target: DraftNode, undone: DraftEdge, over: Partial<DraftEdge> = {}): DraftEdge => ({ ...createEdge({ source: source.id, target: target.id, semantic: 'compensates' }), compensationFor: undone.id, compensationName: 'Refund', ...over });
    const charge = { ...createEdge({ source: client.id, target: gateway.id, label: 'charge' }) };

    // The second half undoes the first, folded away or not: what is left is the call.
    for (const compensationVisible of [true, false]) {
      const next = removeAndBridge(graph([client, gateway, api], [charge, undoing(gateway, api, charge, { compensationVisible })]), [gateway.id])!.doc;
      expect(next.edges).toHaveLength(1);
      expect(next.edges[0]).toMatchObject({ source: client.id, target: api.id, label: 'charge' });
      expect(next.edges[0]!.compensationFor).toBeUndefined();
      expect(next.edges[0]!.semantic).not.toBe('compensates');
    }

    // What it undid went with the shape: the joined connector is still drawn.
    const ask = createEdge({ source: gateway.id, target: client.id, label: 'ask' });
    const left = removeAndBridge(graph([client, gateway, api], [ask, undoing(client, gateway, ask), createEdge({ source: gateway.id, target: api.id, label: 'record' })]), [gateway.id])!;
    expect(left.doc.edges.map((edge) => [edge.source, edge.target])).toEqual([[client.id, api.id]]);

    // What it undoes is elsewhere: kept, unless something undoes the other half, which stays drawn.
    const elsewhere = createEdge({ source: client.id, target: other.id, label: 'reserve' });
    const kept = removeAndBridge(graph([client, gateway, api, other], [elsewhere, charge, undoing(gateway, api, elsewhere)]), [gateway.id])!.doc;
    expect(edgeBetween(kept, client.id, api.id)).toMatchObject({ semantic: 'compensates', compensationFor: elsewhere.id, compensationName: 'Refund' });
    const both = removeAndBridge(graph([client, gateway, api, other], [elsewhere, charge, undoing(gateway, api, elsewhere), undoing(api, other, charge)]), [gateway.id])!.doc;
    const joined = edgeBetween(both, client.id, api.id)!;
    expect(joined.compensationFor).toBeUndefined();
    expect(edgeBetween(both, api.id, other.id)?.compensationFor).toBe(joined.id);
  });

  it('refuses a shape with several ways in and several out', () => {
    const second = node({ type: 'actor', x: 0, y: 200 });
    const edges = [
      createEdge({ source: client.id, target: gateway.id }),
      createEdge({ source: second.id, target: gateway.id }),
      createEdge({ source: gateway.id, target: api.id }),
      createEdge({ source: gateway.id, target: other.id }),
    ];
    const doc = graph([client, second, gateway, api, other], edges);
    expect(bridgeProblems(doc, [gateway.id])).toEqual([gateway.id]);
    expect(removeAndBridge(doc, [gateway.id])).toBeNull();
  });

  it('joins through a chain of selected shapes', () => {
    const second = node({ type: 'service', text: 'Auth', x: 450, y: 0 });
    const edges = [
      createEdge({ source: client.id, target: gateway.id }),
      createEdge({ source: gateway.id, target: second.id }),
      createEdge({ source: second.id, target: api.id }),
    ];
    const result = removeAndBridge(graph([client, gateway, second, api], edges), [gateway.id, second.id])!;
    expect(result.doc.edges).toHaveLength(1);
    expect(edgeBetween(result.doc, client.id, api.id)).toBeDefined();
  });

  it('does not connect a pair twice', () => {
    const edges = [
      createEdge({ source: client.id, target: gateway.id }),
      createEdge({ source: gateway.id, target: api.id }),
      createEdge({ source: client.id, target: api.id }),
    ];
    const result = removeAndBridge(graph([client, gateway, api], edges), [gateway.id])!;
    expect(result.joined).toBe(0);
    expect(result.doc.edges).toHaveLength(1);
  });

  it('simply deletes a shape with nothing to join', () => {
    const edges = [createEdge({ source: client.id, target: gateway.id })];
    const result = removeAndBridge(graph([client, gateway], edges), [gateway.id])!;
    expect(result.joined).toBe(0);
    expect(result.doc.edges).toHaveLength(0);
  });

  it('carries both legs\' attachments when they fit on one connector, as the next open keeps them', () => {
    const into = { ...createEdge({ source: client.id, target: gateway.id }), attachments: notes('in 1', 'in 2') };
    const out = { ...createEdge({ source: gateway.id, target: api.id }), attachments: notes('out 1', 'out 2') };
    const result = removeAndBridge(graph([client, gateway, api], [into, out]), [gateway.id])!;
    const joined = edgeBetween(result.doc, client.id, api.id)!;
    expect(joined.attachments!.map((a) => a.text)).toEqual(['in 1', 'in 2', 'out 1', 'out 2']);
    const back = reopened(result.doc);
    expect(back.repairs).toEqual([]);
    expect(back.document.edges[0]!.attachments).toEqual(joined.attachments);
  });

  // Was: the joined connector took all five, a connector holds four, and the next open dropped the
  // fifth for good ("kept the first 4") — the save after it made the loss permanent.
  it('refuses a join that would put more attachments on one connector than it holds, changing nothing', () => {
    const into = { ...createEdge({ source: client.id, target: gateway.id }), attachments: notes('in 1', 'in 2', 'in 3') };
    const out = { ...createEdge({ source: gateway.id, target: api.id }), attachments: notes('out 1', 'out 2') };
    const doc = graph([client, gateway, api], [into, out]);
    expect(into.attachments.length + out.attachments.length).toBeGreaterThan(LIMITS.maxAttachmentsPerEdge);
    expect(bridgeProblems(doc, [gateway.id])).toEqual([gateway.id]);
    expect(removeAndBridge(doc, [gateway.id])).toBeNull();
  });

  it('refuses a chain whose attachments only add up past the limit as it is joined through', () => {
    const second = node({ type: 'service', text: 'Auth', x: 450, y: 0 });
    const edges = [
      { ...createEdge({ source: client.id, target: gateway.id }), attachments: notes('1', '2') },
      { ...createEdge({ source: gateway.id, target: second.id }), attachments: notes('3', '4') },
      { ...createEdge({ source: second.id, target: api.id }), attachments: notes('5') },
    ];
    expect(removeAndBridge(graph([client, gateway, second, api], edges), [gateway.id, second.id])).toBeNull();
    // Each shape has one way in and one way out: the refusal says the notes don't fit, as it is.
    expect(bridgeThrough(graph([client, gateway, second, api], edges), [gateway.id, second.id])).toEqual({ problem: 'attachments' });
  });

  // Was: the way in was copied onto every joined connector under the same attachment ids, which a
  // load keeps (ids are unique per connector) and an agent's `read_attachment` then always answered
  // from the first connector.
  it('gives each copy of a shared leg\'s attachments its own id when one way in feeds several ways out', () => {
    const into = { ...createEdge({ source: client.id, target: gateway.id }), attachments: notes('auth', 'retries') };
    const toApi = { ...createEdge({ source: gateway.id, target: api.id }), attachments: notes('api') };
    const toOther = createEdge({ source: gateway.id, target: other.id });
    const result = removeAndBridge(graph([client, gateway, api, other], [into, toApi, toOther]), [gateway.id])!;
    expect(result.joined).toBe(2);
    expect(edgeBetween(result.doc, client.id, api.id)!.attachments!.map((a) => a.text)).toEqual(['auth', 'retries', 'api']);
    expect(edgeBetween(result.doc, client.id, other.id)!.attachments!.map((a) => a.text)).toEqual(['auth', 'retries']);
    const ids = result.doc.edges.flatMap((e) => (e.attachments ?? []).map((a) => a.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(reopened(result.doc).repairs).toEqual([]);
  });

  it('gives an attachment a fresh id when both legs carry the same one', () => {
    const [shared] = notes('shared');
    const into = { ...createEdge({ source: client.id, target: gateway.id }), attachments: [shared!] };
    const out = { ...createEdge({ source: gateway.id, target: api.id }), attachments: [{ ...shared!, text: 'also' }] };
    const result = removeAndBridge(graph([client, gateway, api], [into, out]), [gateway.id])!;
    const joined = edgeBetween(result.doc, client.id, api.id)!.attachments!;
    expect(joined.map((a) => a.text)).toEqual(['shared', 'also']);
    expect(joined[0]!.id).toBe(shared!.id);
    expect(joined[1]!.id).not.toBe(shared!.id);
    expect(reopened(result.doc).repairs).toEqual([]);
  });
});

describe('store: splice and delete-keeping-lines', () => {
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

  it('splices in one undo step', () => {
    const a = store.getState().addNode({ type: 'service', x: 0, y: 0 });
    const b = store.getState().addNode({ type: 'service', x: 600, y: 0 });
    const q = store.getState().addNode({ type: 'queue', x: 300, y: 0 });
    const edge = store.getState().connect(a.id, b.id)!;
    const before = store.getState().history.past.length;
    expect(store.getState().spliceIntoEdge(q.id, edge.id)).toBe(true);
    expect(store.getState().history.past.length).toBe(before + 1);
    expect(store.getState().document.edges).toHaveLength(2);
    store.getState().undo();
    expect(store.getState().document.edges.map((e) => e.id)).toEqual([edge.id]);
  });

  it('seats the shape on the line, so what ran straight between two runs straight through the third', () => {
    // How far a connector's drawn line strays from level, or from upright.
    const stray = (id: string, axis: 'x' | 'y') => {
      const { document } = store.getState();
      const route = connectorRoutes(document.edges.find((e) => e.id === id)!, document, 'transient')!.request.d;
      const at = flattenPath(route).map((point) => point[axis]);
      return Math.max(...at) - Math.min(...at);
    };
    for (const [axis, types] of [['y', ['queue', 'database', 'service']], ['x', ['queue', 'database', 'component']]] as const) {
      for (const type of types) {
        store.setState({ document: createDocument('Store'), history: { past: [], future: [] } });
        const { addNode, connect, spliceIntoEdge } = store.getState();
        const a = addNode({ type: 'service', x: 0, y: 0 });
        const b = addNode(axis === 'y' ? { type: 'service', x: 800, y: 0 } : { type: 'service', x: 0, y: 700 });
        const edge = connect(a.id, b.id)!;
        expect(stray(edge.id, axis)).toBeLessThan(1);
        // Let go with its middle a few pixels off the line, as a hand does; or held near its side,
        // which on a line that runs down through a wide shape is a good way off its middle.
        const shape = createNode({ type, text: 'Between', x: 0, y: 0 });
        const at = axis === 'y' ? { x: 380 - shape.width / 2, y: 34 - shape.height / 2 + 5 } : { x: 88 - shape.width * 0.2, y: 380 - shape.height / 2 };
        const between = addNode({ type, text: 'Between', ...at });
        expect(spliceIntoEdge(between.id, edge.id)).toBe(true);
        const { document } = store.getState();
        for (const leg of document.edges) expect(stray(leg.id, axis), `${type} on a line along ${axis === 'y' ? 'x' : 'y'}`).toBeLessThan(1);
        // Across the line only: where along it the shape was put is the person's.
        const along = axis === 'y' ? 'x' : 'y';
        expect(document.nodes.find((n) => n.id === between.id)![along]).toBe(between[along]);
      }
    }
  });

  // Was: both ends were let go of, and every bend dropped, so a line somebody had pinned and led
  // round the row jumped to another path the moment a shape was put into it.
  it('keeps the way a connector was led, and where its ends were pinned, on either side of the shape', () => {
    const { addNode, connect, spliceIntoEdge, setEdgeWaypoints } = store.getState();
    const a = addNode({ type: 'service', x: 0, y: 200 });
    addNode({ type: 'service', x: 280, y: 200 });
    const b = addNode({ type: 'service', x: 560, y: 200 });
    const edge = connect(a.id, b.id)!;
    store.getState().reconnectEdge(edge.id, 'source', a.id, 'top', 0.25);
    store.getState().reconnectEdge(edge.id, 'target', b.id, 'top', 0.75);
    const bends = [{ x: 44, y: 60 }, { x: 692, y: 60 }];
    setEdgeWaypoints(edge.id, bends);
    const between = addNode({ type: 'service', text: 'Between', x: 300, y: 60 - 34 + 6 });
    expect(spliceIntoEdge(between.id, edge.id)).toBe(true);
    const { document } = store.getState();
    expect(document.nodes.find((n) => n.id === between.id)).toMatchObject({ x: 300, y: 26 });
    expect(edgeBetween(document, a.id, between.id)).toMatchObject({ sourceAnchor: { side: 'top', offset: 0.25 }, waypoints: [bends[0]] });
    expect(edgeBetween(document, between.id, b.id)).toMatchObject({ targetAnchor: { side: 'top', offset: 0.75 }, waypoints: [bends[1]] });
    expect(edgeBetween(document, a.id, between.id)!.targetAnchor).toBeUndefined();
    expect(edgeBetween(document, between.id, b.id)!.sourceAnchor).toBeUndefined();
  });

  it('belongs to the boundary it stands in once it is on the line, not the one it was let go in', () => {
    const { addNode, connect, spliceIntoEdge } = store.getState();
    const a = addNode({ type: 'service', x: 0, y: 0 });
    const b = addNode({ type: 'service', x: 800, y: 0 });
    const edge = connect(a.id, b.id)!;
    // The line runs level just under this one; the shape is let go with its middle still inside it.
    const between = addNode({ type: 'service', text: 'Between', x: 300, y: -20 });
    const above = addNode({ type: 'group', x: 260, y: -180, width: 260, height: 200 });
    store.getState().apply('Put in', (doc) => setParent(doc, [between.id], above.id));
    expect(spliceIntoEdge(between.id, edge.id)).toBe(true);
    const settled = store.getState().document.nodes.find((n) => n.id === between.id)!;
    expect(settled.y).toBe(0);
    expect(settled.parentId).toBeUndefined();
  });

  it('leaves a locked shape exactly where it is when a line is put through it', () => {
    const { addNode, connect, spliceIntoEdge } = store.getState();
    const a = addNode({ type: 'service', x: 0, y: 0 });
    const b = addNode({ type: 'service', x: 800, y: 0 });
    const q = addNode({ type: 'queue', x: 300, y: 4 });
    const edge = connect(a.id, b.id)!;
    store.getState().holdNodes([q.id], true);
    expect(spliceIntoEdge(q.id, edge.id)).toBe(true);
    expect(store.getState().document.nodes.find((n) => n.id === q.id)).toMatchObject({ x: q.x, y: q.y });
  });

  it('⌥⌫ joins the line, and refuses a many-to-many shape without deleting it', () => {
    const a = store.getState().addNode({ type: 'service', x: 0, y: 0 });
    const g = store.getState().addNode({ type: 'service', serviceKind: 'gateway', x: 300, y: 0 });
    const b = store.getState().addNode({ type: 'service', x: 600, y: 0 });
    store.getState().connect(a.id, g.id);
    store.getState().connect(g.id, b.id);
    store.getState().setSelection({ nodes: [g.id], edges: [] });
    store.getState().deleteSelectionKeepingLines();
    const doc = store.getState().document;
    expect(doc.nodes.some((n) => n.id === g.id)).toBe(false);
    expect(edgeBetween(doc, a.id, b.id)).toBeDefined();
  });

  it('⌥⌫ leaves the shape and its connectors when the joined line could not hold their attachments', () => {
    const a = store.getState().addNode({ type: 'service', x: 0, y: 0 });
    const g = store.getState().addNode({ type: 'service', serviceKind: 'gateway', x: 300, y: 0 });
    const b = store.getState().addNode({ type: 'service', x: 600, y: 0 });
    const into = store.getState().connect(a.id, g.id)!;
    const out = store.getState().connect(g.id, b.id)!;
    for (const card of notes('in 1', 'in 2', 'in 3')) store.getState().attachToEdge(into.id, card);
    for (const card of notes('out 1', 'out 2')) store.getState().attachToEdge(out.id, card);
    const before = store.getState().document;
    const steps = store.getState().history.past.length;
    store.getState().setSelection({ nodes: [g.id], edges: [] });
    useUiStore.setState({ toasts: [] });
    store.getState().deleteSelectionKeepingLines();
    expect(store.getState().document).toBe(before);
    expect(store.getState().history.past.length).toBe(steps);
    // Said for what it is: the shape has one way in and one way out.
    expect(useUiStore.getState().toasts.at(-1)?.message).toContain(`holds ${LIMITS.maxAttachmentsPerEdge} notes`);
  });
});

describe('store: connectMany (fan-in)', () => {
  const store = useEditorStore;

  beforeEach(() => {
    __resetInteraction();
    store.setState({
      document: createDocument('Fan-in'),
      history: { past: [], future: [] },
      selection: { nodes: [], edges: [] },
      clipboard: null,
      revision: 0,
    });
  });

  it('connects every source to the target in one step, skipping pairs already joined', () => {
    const a = store.getState().addNode({ type: 'service', x: 0, y: 0 });
    const b = store.getState().addNode({ type: 'service', x: 0, y: 200 });
    const c = store.getState().addNode({ type: 'service', x: 0, y: 400 });
    const db = store.getState().addNode({ type: 'database', x: 400, y: 200 });
    store.getState().connect(c.id, db.id);
    const before = store.getState().history.past.length;
    const edges = store.getState().connectMany([a.id, b.id, c.id, db.id], db.id);
    expect(edges.map((e) => e.source)).toEqual([a.id, b.id]);
    expect(edges.every((e) => e.semantic !== undefined && e.semanticsOrigin === 'inferred')).toBe(true);
    expect(store.getState().history.past.length).toBe(before + 1);
    expect(store.getState().selection.edges).toEqual(edges.map((e) => e.id));
    expect(store.getState().document.edges).toHaveLength(3);
  });
});
