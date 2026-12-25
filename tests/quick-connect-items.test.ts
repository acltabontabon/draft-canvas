import { describe, expect, it } from 'vitest';
import { offerFor, quickConnectItems } from '../src/canvas/quickConnectItems';
import { inferRelationship } from '../src/document/connectorSemantics';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { addEdges, addNodes, COMPANION_GAP, DROP_CLEARANCE } from '../src/document/operations';
import type { QuickConnectState } from '../src/store/uiStore';

function topicDoc() {
  const pub = createNode({ id: 'pub', type: 'service', x: 0, y: 0 });
  const topic = createNode({ id: 't', type: 'queue', queueKind: 'topic', x: 400, y: 0 });
  let doc = addNodes(createDocument('Q'), [pub, topic]);
  doc = addEdges(doc, [createEdge({ source: 'pub', target: 't', ...inferRelationship(pub, topic) })]);
  return doc;
}

const drop = (source?: string): QuickConnectState => ({
  source,
  flowPosition: { x: 712, y: -34 },
  screenPosition: { x: 800, y: 300 },
  center: { x: 800, y: 0 },
});

describe('quickConnectItems', () => {
  it('leads with the engine\'s offers, then the presets a suggestion does not already stand in for', () => {
    const rows = quickConnectItems(topicDoc(), drop('t'));
    expect(rows.map((r) => `${r.kind}:${r.label}`)).toEqual([
      'continuation:Queue',
      'continuation:Queue → Worker',
      'continuation:Worker',
      'preset:Service',
      'preset:Data Store',
      'preset:Actor',
    ]);
  });

  it('is presets only for a picker with no source; a Service adds only Queue → Worker, after them', () => {
    expect(quickConnectItems(topicDoc(), drop()).map((r) => r.kind)).toEqual(['preset', 'preset', 'preset', 'preset']);
    // A pattern of several shapes never leads: Enter on a fresh drag still adds one shape.
    expect(quickConnectItems(topicDoc(), drop('pub')).map((r) => r.label)).toEqual(['Service', 'Data Store', 'Queue', 'Actor', 'Queue → Worker']);
  });
});

describe('quickConnectItems — a suggestion stands in for a preset only when it is that shape', () => {
  function gatewayDoc() {
    const caller = createNode({ id: 'c', type: 'actor', x: 0, y: 0 });
    const gateway = createNode({ id: 'g', type: 'service', serviceKind: 'gateway', x: 400, y: 0 });
    return addEdges(addNodes(createDocument('G'), [caller, gateway]), [
      createEdge({ source: 'c', target: 'g', ...inferRelationship(caller, gateway) }),
    ]);
  }

  it('a gateway’s route is an API, so the plain Service row stays', () => {
    // The suggestion is called what the ghost draws; it used to be "Service" and to hide the Service
    // preset, which would have drawn something else.
    const rows = quickConnectItems(gatewayDoc(), drop('g'));
    expect(rows.map((r) => `${r.kind}:${r.label}`)).toEqual([
      'continuation:API',
      'preset:Service',
      'preset:Data Store',
      'preset:Queue',
      'preset:Actor',
    ]);
    const api = offerFor(gatewayDoc(), drop('g'), rows[0]!)!;
    expect(api.nodes[0]).toMatchObject({ serviceKind: 'api', text: 'API' });
    const plain = offerFor(gatewayDoc(), drop('g'), rows.find((r) => r.label === 'Service')!)!;
    expect(plain.nodes[0]).toMatchObject({ serviceKind: 'generic' });
  });

  it('a plain Service suggestion still is the Service row, and a plain Queue the Queue row', () => {
    const scheduler = createNode({ id: 's', type: 'service', serviceKind: 'scheduler', x: 0, y: 0 });
    const doc = addNodes(createDocument('S'), [scheduler]);
    // Worker leads (the quiet pick), the plain Service follows and replaces the preset of its own name.
    expect(quickConnectItems(doc, drop('s')).map((r) => `${r.kind}:${r.label}`)).toEqual([
      'continuation:Worker',
      'continuation:Service',
      'preset:Data Store',
      'preset:Queue',
      'preset:Actor',
    ]);
    // A Topic is not a plain Queue: only the suggested Queue, not the Topic beside it, replaces that
    // preset. Nor is a Function the plain Service.
    const publisher = createNode({ id: 'p', type: 'service', x: 0, y: 0 });
    const bucket = createNode({ id: 'b', type: 'database', databaseKind: 'object-storage', x: 400, y: 0 });
    const bucketDoc = addEdges(addNodes(createDocument('B'), [publisher, bucket]), [
      createEdge({ source: 'p', target: 'b', ...inferRelationship(publisher, bucket), semantic: 'writes' }),
    ]);
    const rows = quickConnectItems(bucketDoc, drop('b')).map((r) => `${r.kind}:${r.label}`);
    expect(rows).toEqual(['continuation:Queue', 'continuation:Topic', 'continuation:Function', 'preset:Service', 'preset:Data Store', 'preset:Actor']);
  });
});

describe('offerFor', () => {
  it('centres any row on the drop point and infers the connector from the matrix', () => {
    const doc = topicDoc();
    const rows = quickConnectItems(doc, drop('t'));
    const queue = offerFor(doc, drop('t'), rows[0]!)!;
    expect(queue.trigger).toBe('drop');
    expect(queue.nodes[0]!.x).toBe(800 - 140 / 2);
    expect(queue.nodes[0]!.y).toBe(0 - 48 / 2);
    expect(queue.edges[0]!.semantic).toBe('fansOut');

    const actor = offerFor(doc, drop('t'), rows.find((r) => r.label === 'Actor')!)!;
    expect(actor.nodes[0]!.type).toBe('actor');
    expect(actor.nodes[0]!.x).toBe(800 - 120 / 2);
    // No matrix row for topic → actor: the connector is created plain, as a hand-drawn one would be.
    expect(actor.edges[0]!.semantic).toBeUndefined();
    expect(actor.edges[0]!.source).toBe('t');
  });

  it('previews a whole chain from the drop point outward, and a chain stands in for no single preset', () => {
    const doc = topicDoc();
    const rows = quickConnectItems(doc, drop('t'));
    const chain = offerFor(doc, drop('t'), rows.find((r) => r.label === 'Queue → Worker')!)!;
    expect(chain.nodes.map((n) => n.type)).toEqual(['queue', 'service']);
    expect(chain.nodes[0]!.x).toBe(800 - 140 / 2);
    expect(chain.nodes[1]!.x).toBeGreaterThan(chain.nodes[0]!.x + chain.nodes[0]!.width);
    expect(chain.edges.map((e) => e.semantic)).toEqual(['fansOut', 'consumes']);
    expect(chain.continueFromId).toBe(chain.nodes[1]!.id);
  });

  it('never lists keyboard-only alternatives: a Service source gets Queue → Worker and the presets', () => {
    const rows = quickConnectItems(topicDoc(), drop('pub'));
    expect(rows.filter((r) => r.kind !== 'preset').map((r) => (r.kind === 'continuation' ? r.continuation.ruleId : r.kind))).toEqual(['service-queue-worker']);
  });

  it('asked with ] rather than dropped: a row sits beside the source, not at a point nobody chose', () => {
    const doc = topicDoc();
    const asked: QuickConnectState = { source: 't', asked: true, flowPosition: { x: 5000, y: 5000 }, screenPosition: { x: 0, y: 0 } };
    const row = quickConnectItems(doc, asked).find((r) => r.label === 'Data Store')!;
    const offer = offerFor(doc, asked, row)!;
    const topic = doc.nodes.find((n) => n.id === 't')!;
    // Placed the way a `]` suggestion is — near the Topic — and nowhere near the fallback point.
    expect(Math.abs(offer.nodes[0]!.x - topic.x)).toBeLessThan(800);
    expect(offer.nodes[0]!.x).not.toBe(5000);
    expect(offer.edges[0]!.source).toBe('t');
  });

  it('leaves a dragged-out connector’s ends automatic, so it follows the shapes like one drawn by hand', () => {
    const doc = topicDoc();
    for (const row of quickConnectItems(doc, drop('t'))) {
      for (const edge of offerFor(doc, drop('t'), row)!.edges) {
        expect(edge.sourceAnchor, row.label).toBeUndefined();
        expect(edge.targetAnchor, row.label).toBeUndefined();
      }
    }
    // Asked for with `]`, the shape is placed beside its source like a suggestion, and pinned like one.
    const asked: QuickConnectState = { ...drop('t'), asked: true };
    const beside = offerFor(doc, asked, quickConnectItems(doc, asked)[0]!)!;
    expect(beside.edges[0]!.sourceAnchor).toBeDefined();
  });

  it('moves a shape whose box would cover a neighbour to the closest clear spot, preview and commit alike', () => {
    // Two Services on a row; the connector is let go on empty canvas 48 left of the second one, where
    // a Service centred on that point reaches 38 across it (#178).
    const a = createNode({ id: 'a', type: 'service', x: 0, y: 0 });
    const b = createNode({ id: 'b', type: 'service', x: 600, y: 0 });
    const doc = addNodes(createDocument('Row'), [a, b]);
    const state: QuickConnectState = { source: 'a', flowPosition: { x: 552, y: 33 }, screenPosition: { x: 552, y: 33 }, center: { x: 552, y: 33 } };
    const row = quickConnectItems(doc, state).find((r) => r.label === 'Service')!;
    const offer = offerFor(doc, state, row)!;
    const node = offer.nodes[0]!;
    const overlaps = (m: typeof node, n: typeof node) => m.x < n.x + n.width && m.x + m.width > n.x && m.y < n.y + n.height && m.y + m.height > n.y;
    expect(overlaps(node, a) || overlaps(node, b)).toBe(false);
    // Slid left along the row, just clear of the neighbour, at the height it was dropped at.
    expect(node.x + node.width).toBe(b.x - DROP_CLEARANCE);
    expect(node.y).toBe(33 - node.height / 2);
    // The same answer every time it is asked: what the ghost shows is what Enter adds.
    expect(offerFor(doc, state, row)!.nodes[0]).toMatchObject({ x: node.x, y: node.y });
    // Its connector still comes from the dragged shape.
    expect(offer.edges[0]).toMatchObject({ source: 'a', target: node.id });
  });

  it('leaves a drop that covers nothing exactly where it was made, however close a neighbour is', () => {
    const a = createNode({ id: 'a', type: 'service', x: 0, y: 0 });
    const b = createNode({ id: 'b', type: 'service', x: 600, y: 0 });
    const doc = addNodes(createDocument('Row'), [a, b]);
    const size = { width: a.width, height: a.height };
    const centre = { x: b.x - 4 - size.width / 2, y: 33 };
    const state: QuickConnectState = { source: 'a', flowPosition: centre, screenPosition: centre, center: centre };
    const row = quickConnectItems(doc, state).find((r) => r.label === 'Service')!;
    expect(offerFor(doc, state, row)!.nodes[0]).toMatchObject({ x: centre.x - size.width / 2, y: 33 - size.height / 2 });
  });

  it('leaves the connector room to be seen, however short the pull', () => {
    // Let go 100 px out of a Service, a Service centred on that point had 12 px left for its arrow; let
    // go nearer, the two stood 3 px apart and the arrow went all the way round one of them.
    const a = createNode({ id: 'a', type: 'service', x: 0, y: 0 });
    const doc = addNodes(createDocument('Short'), [a]);
    for (const [dx, dy] of [[8, 0], [40, 0], [100, 0], [100, 40], [60, 50], [0, 30], [-60, 70], [-8, 0], [0, -90]] as const) {
      const out = { x: dx > 0 ? a.width + dx : dx < 0 ? dx : a.width / 2, y: dy > 0 ? a.height + dy : dy < 0 ? dy : a.height / 2 };
      const state: QuickConnectState = { source: 'a', flowPosition: out, screenPosition: out, center: out };
      for (const label of ['Service', 'Data Store', 'Queue']) {
        const offer = offerFor(doc, state, quickConnectItems(doc, state).find((row) => row.label === label)!)!;
        const made = offer.nodes[0]!;
        const beside = Math.max(made.x - (a.x + a.width), a.x - (made.x + made.width));
        const below = Math.max(made.y - (a.y + a.height), a.y - (made.y + made.height));
        expect(beside >= 60 || below >= COMPANION_GAP, `${label} pulled ${dx},${dy}: ${beside} beside, ${below} below`).toBe(true);
        // Never further than it takes: the shape is still where the drag was heading.
        expect(Math.hypot(made.x + made.width / 2 - out.x, made.y + made.height / 2 - out.y)).toBeLessThan(200);
      }
    }
  });

  it('belongs to the boundary it was dropped in, and so does what follows it', () => {
    const outer = createNode({ id: 'outer', type: 'group', x: 400, y: -300, width: 1100, height: 700 });
    const inner = createNode({ id: 'inner', type: 'group', x: 500, y: -200, width: 900, height: 500, parentId: 'outer' });
    const doc = addNodes(topicDoc(), [outer, inner]);
    const rows = quickConnectItems(doc, drop('t'));
    expect(offerFor(doc, drop('t'), rows.find((r) => r.label === 'Data Store')!)!.nodes[0]!.parentId).toBe('inner');
    const chain = offerFor(doc, drop('t'), rows.find((r) => r.label === 'Queue → Worker')!)!;
    expect(chain.nodes.map((node) => node.parentId)).toEqual(['inner', 'inner']);
    // Dropped outside, it is in none, though the shape it comes from is in one.
    const home = createNode({ id: 'home', type: 'group', x: -300, y: -200, width: 640, height: 400 });
    const within = addNodes(topicDoc(), [home]);
    const owned = { ...within, nodes: within.nodes.map((node) => (node.id === 't' ? { ...node, parentId: 'home' } : node)) };
    expect(offerFor(owned, drop('t'), quickConnectItems(owned, drop('t')).find((r) => r.label === 'Data Store')!)!.nodes[0]!.parentId).toBeUndefined();
  });

  it('lands where it was let go inside the boundary it was pulled from', () => {
    const shop = createNode({ id: 'shop', type: 'group', x: 0, y: 0, width: 700, height: 460 });
    const api = createNode({ id: 'api', type: 'service', x: 60, y: 80, parentId: 'shop' });
    const doc = addNodes(createDocument('Shop'), [shop, api]);
    const pulled = (x: number, y: number): QuickConnectState => ({ ...drop('shop'), center: { x, y }, flowPosition: { x, y } });
    const made = (state: QuickConnectState) => offerFor(doc, state, quickConnectItems(doc, state).find((row) => row.label === 'Service')!)!.nodes[0]!;
    const inside = made(pulled(460, 300));
    expect([inside.x + inside.width / 2, inside.y + inside.height / 2, inside.parentId]).toEqual([460, 300, 'shop']);
    // Let go just outside, it still leaves the arrow room to be seen.
    expect(made(pulled(720, 300)).x).toBeGreaterThanOrEqual(700 + COMPANION_GAP);
  });

  it('is nothing for a picker with no source', () => {
    const doc = topicDoc();
    expect(offerFor(doc, drop(), quickConnectItems(doc, drop())[0]!)).toBeUndefined();
  });

  // #177: a drag from one of several selected shapes drew a line from each, then connected only one.
  it('connects every shape the drag carried to the row that is chosen', () => {
    const a = createNode({ id: 'a', type: 'service', x: 0, y: 0 });
    const b = createNode({ id: 'b', type: 'service', x: 0, y: 200 });
    const doc = addNodes(createDocument('Fan'), [a, b]);
    const state: QuickConnectState = { ...drop('a'), fanIn: ['b', 'a', 'gone'] };
    const store = quickConnectItems(doc, state).find((row) => row.label === 'Data Store')!;
    const offer = offerFor(doc, state, store)!;
    expect(offer.nodes).toHaveLength(1);
    const made = offer.nodes[0]!;
    expect(offer.edges.map((edge) => [edge.source, edge.target])).toEqual([['a', made.id], ['b', made.id]]);
    const [first, second] = offer.edges;
    expect([second!.kind, second!.semantic]).toEqual([first!.kind, first!.semantic]);
    expect(offerFor(doc, drop('a'), store)!.edges).toHaveLength(1);
  });
});
