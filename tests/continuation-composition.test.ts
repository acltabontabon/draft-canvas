import { beforeEach, describe, expect, it } from 'vitest';
import { continuationsFor, materialize, type Continuation } from '../src/continuation';
import { compassBetween, flowDirectionAt, siblingSlot } from '../src/continuation/composition';
import { inferRelationship } from '../src/document/connectorSemantics';
import { createDocument, createEdge, createNode, defaultSizeFor, type CreateNodeInput } from '../src/document/factory';
import { addEdges, addNodes, anchorOffsetY, COMPANION_GAP, DROP_CLEARANCE, placeNear } from '../src/document/operations';
import type { DraftDocument, DraftEdge, DraftNode, EdgeSemantic } from '../src/document/types';
import { __resetClipboardSync, __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';

/*
 * #181 and #182: a continuation reads the composition already drawn around its anchor — which way
 * the work there flows, and the row or column its earlier branches stand in — and extends it. Every
 * case where the drawing doesn't say clearly must place exactly as before.
 */

type At = Omit<CreateNodeInput, 'x' | 'y'> & { id: string; x: number; y: number };

function drawn(nodes: At[], edges: Array<[string, string, EdgeSemantic?]>): DraftDocument {
  const built = nodes.map((spec) => createNode(spec));
  const byId = new Map(built.map((n) => [n.id, n]));
  const doc = addNodes(createDocument('Composition'), built);
  return addEdges(
    doc,
    edges.map(([source, target, semantic], i) =>
      createEdge({
        id: `e${i}`,
        source,
        target,
        ...inferRelationship(byId.get(source)!, byId.get(target)!),
        ...(semantic ? { semantic, semanticsOrigin: 'explicit' as const } : { semanticsOrigin: 'inferred' as const }),
      }),
    ),
  );
}

const service = (id: string, x: number, y: number, extra: Partial<At> = {}): At => ({ id, type: 'service', x, y, ...extra });
const topic = (id: string, x: number, y: number): At => ({ id, type: 'queue', queueKind: 'topic', x, y });
const queue = (id: string, x: number, y: number, extra: Partial<At> = {}): At => ({ id, type: 'queue', queueKind: 'queue', x, y, ...extra });
const store = (id: string, x: number, y: number): At => ({ id, type: 'database', x, y });
const group = (id: string, x: number, y: number, width: number, height: number): At => ({ id, type: 'group', x, y, width, height });

function offer(doc: DraftDocument, anchor: string, ruleId: string): Continuation {
  const found = continuationsFor(doc, anchor, 'invoke').find((c) => c.ruleId === ruleId);
  if (!found) throw new Error(`no ${ruleId} at ${anchor}`);
  return found;
}

function placed(doc: DraftDocument, anchor: string, ruleId: string): DraftNode {
  const result = materialize(doc, offer(doc, anchor, ruleId));
  if (!result) throw new Error(`${ruleId} found no place`);
  return result.nodes[0]!;
}

const node = (doc: DraftDocument, id: string) => doc.nodes.find((n) => n.id === id)!;
const queueSpec = { type: 'queue' as const, queueKind: 'queue' as const, ...defaultSizeFor('queue') };
const link = (doc: DraftDocument, host: string, semantic?: EdgeSemantic, spec: Partial<DraftNode> & Pick<DraftNode, 'type' | 'width' | 'height'> = queueSpec) => ({
  host: node(doc, host),
  node: spec,
  semantic,
});

describe('#181 — the flow already drawn decides which way a continuation goes', () => {
  it('continues left when the work through the anchor already runs left', () => {
    // Orders Service sits to the right of Order Events and publishes into it: the flow reads leftward.
    const doc = drawn([topic('events', 0, 0), service('orders', 480, 0)], [['orders', 'events']]);
    const q = placed(doc, 'events', 'topic-fan-out-queue');
    const t = node(doc, 'events');
    expect(q.x + q.width).toBeLessThanOrEqual(t.x);
    expect(compassBetween(t, q)).toBe('left');
  });

  it('continues up when the work runs up', () => {
    const doc = drawn([topic('events', 0, 0), service('orders', 0, 400)], [['orders', 'events']]);
    const q = placed(doc, 'events', 'topic-fan-out-queue');
    expect(compassBetween(node(doc, 'events'), q)).toBe('above');
  });

  it('keeps going right, and down, exactly as before', () => {
    const right = drawn([service('orders', 0, 0), topic('events', 480, 0)], [['orders', 'events']]);
    expect(compassBetween(node(right, 'events'), placed(right, 'events', 'topic-fan-out-queue'))).toBe('right');
    const down = drawn([service('orders', 0, 0), topic('events', 0, 400)], [['orders', 'events']]);
    expect(compassBetween(node(down, 'events'), placed(down, 'events', 'topic-fan-out-queue'))).toBe('below');
  });

  it('reads supporting connectors apart from the main flow', () => {
    // Requests arrive from the left; this Service's own Data Store hangs below it.
    const doc = drawn(
      [service('gateway', -480, 0, { serviceKind: 'gateway' }), service('orders', 0, 0), store('db', 20, 400)],
      [['gateway', 'orders'], ['orders', 'db']],
    );
    expect(flowDirectionAt(doc, link(doc, 'orders'))).toBe('right');
    expect(flowDirectionAt(doc, link(doc, 'orders', undefined, { type: 'database', ...defaultSizeFor('database') }))).toBe('below');
  });

  it('puts a new Data Store below with the others when that spot is clear, and keeps its line straight when it is not', () => {
    // Its store sits below and a little to the left, its line drawn out of the Service's left side:
    // the spot straight below is free.
    const base = drawn(
      [service('gateway', -480, 0, { serviceKind: 'gateway' }), service('orders', 0, 0), store('db', -160, 420)],
      [['gateway', 'orders'], ['orders', 'db']],
    );
    const clear = { ...base, edges: base.edges.map((e) => (e.target === 'db' ? { ...e, sourceAnchor: { side: 'left' as const, offset: 0.5 } } : e)) };
    expect(compassBetween(node(clear, 'orders'), placed(clear, 'orders', 'service-data-store'))).toBe('below');
    // Straight below is where the line to the store already runs: a straight line to the right beats
    // a bent one below (`materialize`'s soft obstacles), so it goes right.
    const taken = drawn(
      [service('gateway', -480, 0, { serviceKind: 'gateway' }), service('orders', 0, 0), store('db', 20, 400)],
      [['gateway', 'orders'], ['orders', 'db']],
    );
    expect(compassBetween(node(taken, 'orders'), placed(taken, 'orders', 'service-data-store'))).toBe('right');
  });

  it('says nothing about a neighbour that work runs to and from', () => {
    const doc = drawn([service('a', 0, 0), service('b', 480, 0)], [['a', 'b', 'calls'], ['b', 'a', 'calls']]);
    expect(flowDirectionAt(doc, link(doc, 'a', 'calls', { type: 'service', ...defaultSizeFor('service') }))).toBeUndefined();
  });

  it('ignores a self-loop, and counts a neighbour drawn twice once', () => {
    const doc = drawn(
      [service('orders', -480, 0), topic('events', 0, 0)],
      [['orders', 'events'], ['orders', 'events', 'event'], ['events', 'events', 'fansOut']],
    );
    expect(flowDirectionAt(doc, link(doc, 'events'))).toBe('right');
  });

  it('ignores a diagonal neighbour', () => {
    const doc = drawn([service('orders', -300, 260), topic('events', 0, 0)], [['orders', 'events']]);
    expect(flowDirectionAt(doc, link(doc, 'events'))).toBeUndefined();
  });

  it('falls back to the ordinary placement on mixed evidence or with nothing drawn', () => {
    const mixed = drawn(
      [service('west', -480, 0), topic('events', 0, 0), service('south', 0, 400)],
      [['west', 'events'], ['south', 'events']],
    );
    expect(flowDirectionAt(mixed, link(mixed, 'events'))).toBeUndefined();
    const alone = drawn([topic('events', 0, 0)], []);
    expect(flowDirectionAt(alone, link(alone, 'events'))).toBeUndefined();
    // Nothing to go on: the same spot as a generated companion has always had.
    const q = placed(alone, 'events', 'topic-fan-out-queue');
    const t = node(alone, 'events');
    expect(q.x).toBeGreaterThanOrEqual(t.x + t.width);
  });

  it('reads the boxes, not the route: pins and bends do not change the direction', () => {
    const plain = drawn([topic('events', 0, 0), service('orders', 480, 0)], [['orders', 'events']]);
    const bent = {
      ...plain,
      edges: plain.edges.map((e): DraftEdge => ({
        ...e,
        sourceAnchor: { side: 'bottom', offset: 0.5 },
        targetAnchor: { side: 'top', offset: 0.5 },
        waypoints: [{ x: 600, y: 300 }, { x: 60, y: 300 }],
      })),
    };
    expect(flowDirectionAt(bent, link(bent, 'events'))).toBe('left');
  });

  it('takes the ordinary right-hand spots when everything to the left is taken', () => {
    const base = drawn([topic('events', 0, 0), service('orders', 480, 0)], [['orders', 'events']]);
    const blockers = [
      service('w1', -400, -200, { width: 380, height: 520 }),
      service('s1', -40, 80, { width: 240, height: 340 }),
      service('n1', -40, -260, { width: 240, height: 230 }),
    ];
    const doc = addNodes(base, blockers.map((b) => createNode(b)));
    const q = placed(doc, 'events', 'topic-fan-out-queue');
    const t = node(doc, 'events');
    expect(q.x).toBeGreaterThanOrEqual(t.x + t.width);
  });

  it('leaves an explicit drop exactly where it was dropped', () => {
    const doc = drawn([topic('events', 0, 0), service('orders', 480, 0)], [['orders', 'events']]);
    const result = materialize(doc, offer(doc, 'events', 'topic-fan-out-queue'), { at: { x: 900, y: 600 } })!;
    expect(result.nodes[0]).toMatchObject({ x: 900, y: 600 });
  });

  it('places each link of a chain from its own connector', () => {
    // Queue → Worker off a Topic whose flow runs left: the Worker carries on left of the Queue.
    const doc = drawn([topic('events', 0, 0), service('orders', 480, 0)], [['orders', 'events']]);
    const chain = materialize(doc, offer(doc, 'events', 'topic-subscriber'))!;
    const [q, w] = chain.nodes as [DraftNode, DraftNode];
    expect(compassBetween(node(doc, 'events'), q)).toBe('left');
    expect(compassBetween(q, w)).toBe('left');
  });

  it('gives the same answer whatever order the shapes and connectors were drawn in', () => {
    const nodes = [topic('events', 0, 0), service('orders', 480, 0), service('audit', 480, 300), queue('q1', -300, 0)];
    const edges: Array<[string, string, EdgeSemantic?]> = [['orders', 'events'], ['audit', 'events'], ['events', 'q1']];
    const a = drawn(nodes, edges);
    const b = drawn([...nodes].reverse(), [...edges].reverse());
    const pa = placed(a, 'events', 'topic-fan-out-queue');
    const pb = placed(b, 'events', 'topic-fan-out-queue');
    expect({ x: pa.x, y: pa.y }).toEqual({ x: pb.x, y: pb.y });
  });

  it('leaves every other command placing companions where it always has', () => {
    const host = { id: 'h', x: 100, y: 100, width: 160, height: 80 };
    const doc = createDocument('Plain');
    const size = { width: 140, height: 48 };
    expect(placeNear(doc, host, size)).toEqual({ x: 100 + 160 + COMPANION_GAP, y: 100 });
    expect(placeNear(doc, host, size, COMPANION_GAP, { direction: 'below' })).toEqual({ x: 100, y: 100 + 80 + COMPANION_GAP });
  });
});

describe('#182 — a new branch extends the row or column its siblings stand in', () => {
  const column = (third?: At) =>
    drawn(
      [topic('events', 0, 0), service('pub', -480, 0), queue('billing', 280, 0), queue('fulfilment', 280, 144), ...(third ? [third] : [])],
      [['pub', 'events'], ['events', 'billing'], ['events', 'fulfilment']],
    );

  it('puts the next queue one step down a column of two', () => {
    const doc = column();
    const q = placed(doc, 'events', 'topic-fan-out-queue');
    expect({ x: q.x, y: q.y }).toEqual({ x: 280, y: 288 });
  });

  it('keeps the edge-to-edge gap of a row of differently sized shapes', () => {
    const doc = drawn(
      [
        service('pub', 0, -400),
        topic('events', 0, 0),
        queue('a', 0, 240, { width: 140 }),
        queue('b', 180, 240, { width: 200 }),
        queue('c', 420, 240, { width: 140 }),
      ],
      [['pub', 'events'], ['events', 'a'], ['events', 'b'], ['events', 'c']],
    );
    const q = placed(doc, 'events', 'topic-fan-out-queue');
    expect({ x: q.x, y: q.y }).toEqual({ x: 600, y: 240 });
  });

  it('copies no rhythm from irregular spacing', () => {
    const doc = drawn(
      [topic('events', 0, 0), queue('a', 280, 0), queue('b', 280, 100), queue('c', 280, 290)],
      [['events', 'a'], ['events', 'b'], ['events', 'c']],
    );
    const size = defaultSizeFor('queue');
    expect(siblingSlot(doc, link(doc, 'events'), size, anchorOffsetY)).toBeUndefined();
  });

  it('takes the other end when the next slot is taken, and neither when both are', () => {
    const blockedPast = column(service('below', 280, 288));
    const q = placed(blockedPast, 'events', 'topic-fan-out-queue');
    expect({ x: q.x, y: q.y }).toEqual({ x: 280, y: -144 });
    const blockedBoth = addNodes(blockedPast, [createNode(service('above', 280, -144))]);
    const size = defaultSizeFor('queue');
    expect(siblingSlot(blockedBoth, link(blockedBoth, 'events'), size, anchorOffsetY)).toBeUndefined();
  });

  it('stays inside the siblings’ boundary, or is not used', () => {
    const inside = drawn(
      [group('box', 200, -60, 300, 520), topic('events', 0, 0), queue('a', 280, 0, { parentId: 'box' }), queue('b', 280, 144, { parentId: 'box' })],
      [['events', 'a'], ['events', 'b']],
    );
    const size = defaultSizeFor('queue');
    expect(siblingSlot(inside, link(inside, 'events'), size, anchorOffsetY)).toEqual({ x: 280, y: 288 });
    const tight = { ...inside, nodes: inside.nodes.map((n) => (n.id === 'box' ? { ...n, height: 300 } : n)) };
    expect(siblingSlot(tight, link(tight, 'events'), size, anchorOffsetY)).toBeUndefined();
  });

  it('does not copy a wide gap between only two siblings', () => {
    const doc = drawn([topic('events', 0, 0), queue('a', 280, 0), queue('b', 280, 360)], [['events', 'a'], ['events', 'b']]);
    expect(siblingSlot(doc, link(doc, 'events'), defaultSizeFor('queue'), anchorOffsetY)).toBeUndefined();
  });

  it('never moves a sibling', () => {
    const doc = column();
    const result = materialize(doc, offer(doc, 'events', 'topic-fan-out-queue'))!;
    expect(result.nodes).toHaveLength(1);
    expect(doc.nodes.find((n) => n.id === 'fulfilment')).toMatchObject({ x: 280, y: 144 });
    expect(result.nodes[0]!.y - (144 + 48)).toBeGreaterThanOrEqual(DROP_CLEARANCE);
  });
});

describe('preview and accept agree', () => {
  beforeEach(() => {
    __resetInteraction();
    __resetClipboardSync();
    useUiStore.getState().resetContinuation();
    useUiStore.getState().setContinuationsEnabled(true);
  });

  it('commits a leftward continuation where it was previewed, as one undo step', () => {
    const doc = drawn([topic('events', 0, 0), service('orders', 480, 0)], [['orders', 'events']]);
    useEditorStore.setState({ document: doc, history: { past: [], future: [] }, selection: { nodes: [], edges: [] }, revision: 0 });
    const preview = { ...materialize(doc, offer(doc, 'events', 'topic-fan-out-queue'))!, trigger: 'select' as const };
    useEditorStore.getState().acceptContinuation(preview);
    const after = useEditorStore.getState();
    expect(after.history.past).toHaveLength(1);
    expect(after.document.nodes.find((n) => n.id === preview.nodes[0]!.id)).toMatchObject({ x: preview.nodes[0]!.x, y: preview.nodes[0]!.y });
    after.undo();
    const undone = useEditorStore.getState().document;
    expect({ nodes: undone.nodes, edges: undone.edges }).toEqual({ nodes: doc.nodes, edges: doc.edges });
  });
});
