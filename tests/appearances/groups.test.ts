import { describe, expect, it } from 'vitest';
import {
  appearanceIndex,
  appearancesOf,
  counterpartsOf,
  drawAgain,
  keepNameHere,
  logicalId,
  readingOf,
  separate,
  settleSame,
  SHARED_FIELDS,
  shareNameHere,
  standIn,
  touchesSame,
  applyEverywhere,
  type Appearance,
} from '../../src/appearances/groups';
import { embed, roomsOf, viewOf, type DepthPath } from '../../src/depth/tree';
import { convertNodeType } from '../../src/document/convert';
import { createDocument, createEdge, createNode, defaultSizeFor } from '../../src/document/factory';
import { ARCHITECTURE_NODE_FIELDS, classOfField, sameArchitecture } from '../../src/document/fieldClasses';
import { addNodes, extractFragment, pasteFragment, removeElements, updateNode } from '../../src/document/operations';
import { participantFromNode } from '../../src/document/sequenceLinks';
import { CURRENT_VERSION, type DraftDocument, type DraftNode, type DraftNodeType } from '../../src/document/types';
import { parseDocument } from '../../src/document/validate';
import { serializeDocument } from '../../src/export/project';

const shape = (id: string, type: DraftNodeType, text: string, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type, x: 0, y: 0, text }), ...extra });
const room = (nodes: DraftNode[]): NonNullable<DraftNode['inside']> => ({ nodes, edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } });

/**
 * An online store: Orders at the top, beside two systems that each have a view inside them (Shop
 * and Billing) and one that has none yet (Shipping).
 */
function store(top: DraftNode[] = [], inside: { shop?: DraftNode[]; billing?: DraftNode[] } = {}): DraftDocument {
  return addNodes(createDocument('Store'), [
    shape('orders', 'service', 'Orders'),
    shape('shop', 'service', 'Shop', { x: 400, inside: room([shape('cart', 'component', 'Cart'), ...(inside.shop ?? [])]) }),
    shape('billing', 'service', 'Billing', { x: 800, inside: room([shape('ledger', 'database', 'Ledger'), ...(inside.billing ?? [])]) }),
    shape('shipping', 'service', 'Shipping', { x: 1200 }),
    ...top,
  ]);
}

/** Orders drawn three times: at the top, in Shop and in Billing. */
function drawnThrice(extra: { top?: Partial<DraftNode>; shop?: Partial<DraftNode>; billing?: Partial<DraftNode> } = {}): DraftDocument {
  const file = store([], {
    shop: [shape('orders-shop', 'service', 'Orders', { same: 'orders', x: 300, ...extra.shop })],
    billing: [shape('orders-billing', 'service', 'Orders', { same: 'orders', x: 300, ...extra.billing })],
  });
  return { ...file, nodes: file.nodes.map((node) => (node.id === 'orders' ? { ...node, same: 'orders', ...extra.top } : node)) };
}

const find = (file: DraftDocument, id: string): DraftNode => {
  for (const view of roomsOf(file)) {
    const node = view.graph.nodes.find((candidate) => candidate.id === id);
    if (node) return node;
  }
  throw new Error(`no shape ${id}`);
};

/** A local edit: something done in one room, then settled across the file. */
function edit(file: DraftDocument, path: DepthPath, fn: (view: DraftDocument) => DraftDocument) {
  const view = viewOf(file, path)!;
  const after = embed(file, path, fn(view));
  return { after, ...settleSame(file, after) };
}

const reload = (file: DraftDocument) => {
  const parsed = parseDocument(JSON.parse(serializeDocument(file)));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed;
};

const ids = (members: readonly Appearance[]) => members.map((member) => member.node.id);

describe('drawing a part again', () => {
  it('founds the group under the source’s own id, so what the part is known by does not change', () => {
    const orders = shape('orders', 'service', 'Orders', {
      accent: 'violet',
      width: 220,
      height: 90,
      technology: 'Kotlin',
      description: 'Takes orders.',
      held: true,
      evidence: [{ path: 'src/orders.ts', basis: 'observed' }],
      attachments: [{ id: 'a_1', type: 'note', text: 'Owned by team A', noteKind: 'note' }],
      inside: room([shape('api', 'component', 'API')]),
    });
    const base = store();
    const file = { ...base, nodes: base.nodes.map((node) => (node.id === 'orders' ? orders : node)) };
    const known = logicalId(find(file, 'orders'));

    const drawn = drawAgain(file, 'orders', ['shop'], { x: 40.4, y: 60 })!;
    expect(drawn).not.toBeNull();
    expect(logicalId(find(drawn.file, 'orders'))).toBe(known);
    expect(find(drawn.file, 'orders')).toEqual({ ...orders, same: 'orders' });

    const again = find(drawn.file, drawn.id);
    expect(again.id).not.toBe('orders');
    expect(logicalId(again)).toBe(known);
    // What the thing is, and the source's size and look as a starting point.
    expect(again).toMatchObject({ type: 'service', text: 'Orders', textOrigin: 'explicit', technology: 'Kotlin', serviceKind: 'generic', accent: 'violet', width: 220, height: 90, x: 40, y: 60, same: 'orders' });
    // Nothing that belongs to the one drawing.
    for (const local of ['parentId', 'attachments', 'inside', 'evidence', 'ownName', 'description', 'held'] as const) expect(local in again).toBe(false);
    expect(ids(appearancesOf(drawn.file, 'orders'))).toEqual(['orders', drawn.id]);
    expect(reload(drawn.file).repairs).toEqual([]);
    // Every other shape is the object it was.
    expect(find(drawn.file, 'billing')).toBe(find(file, 'billing'));
    expect(find(drawn.file, 'cart')).toBe(find(file, 'cart'));
  });

  it('adds a second and a third drawing to the one group, and one more inside a shape with no view yet', () => {
    const first = drawAgain(store(), 'orders', ['shop'], { x: 300, y: 0 })!;
    const second = drawAgain(first.file, first.id, ['billing'], { x: 300, y: 0 })!;
    const third = drawAgain(second.file, 'orders', ['shipping'], { x: 0, y: 0 })!;
    expect(new Set([first.id, second.id, third.id, 'orders']).size).toBe(4);
    expect(ids(appearancesOf(third.file, 'orders'))).toEqual(['orders', first.id, second.id, third.id]);
    expect(appearancesOf(third.file, 'orders').map((member) => member.path)).toEqual([[], ['shop'], ['billing'], ['shipping']]);
    expect(ids(counterpartsOf(third.file, first.id))).toEqual(['orders', second.id, third.id]);
    expect(counterpartsOf(third.file, 'shop')).toEqual([]);
    // A drawing is already settled as it is made.
    expect(settleSame(second.file, third.file).file).toBe(third.file);
  });

  it('gives a new drawing the thing’s name, not the words one drawing keeps for itself', () => {
    const file = drawnThrice({ shop: { text: 'Order intake', ownName: true } });
    const drawn = drawAgain(file, 'orders-shop', ['shipping'], { x: 0, y: 0 })!;
    expect(find(drawn.file, drawn.id).text).toBe('Orders');
    expect('ownName' in find(drawn.file, drawn.id)).toBe(false);
  });

  it('offers nothing where there is nothing to draw', () => {
    const file = store([shape('memo', 'note', 'Remember')], { shop: [shape('orders-shop', 'service', 'Orders', { same: 'orders' })] });
    const founded = { ...file, nodes: file.nodes.map((node) => (node.id === 'orders' ? { ...node, same: 'orders' } : node)) };
    // Not a part of the architecture.
    expect(drawAgain(file, 'memo', ['shop'], { x: 0, y: 0 })).toBeNull();
    expect(drawAgain(file, 'nobody', ['shop'], { x: 0, y: 0 })).toBeNull();
    // Its own room, and a room it is already drawn in.
    expect(drawAgain(file, 'orders', [], { x: 0, y: 0 })).toBeNull();
    expect(drawAgain(founded, 'orders', ['shop'], { x: 0, y: 0 })).toBeNull();
    // A room that is not there, or that a shape cannot have.
    expect(drawAgain(file, 'orders', ['gone'], { x: 0, y: 0 })).toBeNull();
    expect(drawAgain(file, 'orders', ['memo'], { x: 0, y: 0 })).toBeNull();
    // Inside itself.
    expect(drawAgain(file, 'orders', ['orders'], { x: 0, y: 0 })).toBeNull();
    expect(drawAgain(founded, 'orders', ['shop', 'orders-shop'], { x: 0, y: 0 })).toBeNull();
  });
});

describe('a group of drawings', () => {
  it('keeps its id when the shape it was named after is deleted', () => {
    const file = drawnThrice();
    const after = embed(file, [], removeElements(file, ['orders']));
    expect(ids(appearancesOf(after, 'orders'))).toEqual(['orders-shop', 'orders-billing']);
    expect(logicalId(find(after, 'orders-shop'))).toBe('orders');
    // Nothing in the file carries that shape id any more, so there is nothing to mistake it for.
    expect(settleSame(file, after)).toEqual({ file: after, changed: [] });
    expect(reload(after).repairs).toEqual([]);
  });

  it('lets one drawing go its own way and leaves the rest as they were', () => {
    const file = drawnThrice();
    const after = separate(file, 'orders-shop');
    expect('same' in find(after, 'orders-shop')).toBe(false);
    expect(ids(appearancesOf(after, 'orders'))).toEqual(['orders', 'orders-billing']);
    expect(find(after, 'orders')).toBe(find(file, 'orders'));
    expect(find(after, 'billing')).toBe(find(file, 'billing'));
    expect(separate(after, 'orders-shop')).toBe(after);
    expect(separate(after, 'cart')).toBe(after);
  });

  it('renames the group when the shape it was named after leaves it', () => {
    const file = drawnThrice({ shop: { ownName: true } });
    const after = separate(file, 'orders');
    const founder = find(after, 'orders');
    expect('same' in founder).toBe(false);
    expect(logicalId(founder)).toBe('orders');
    // Named after the lowest shape id among those that stay, so every copy picks the same id.
    expect(find(after, 'orders-shop').same).toBe('s_orders-billing');
    expect(find(after, 'orders-billing').same).toBe('s_orders-billing');
    expect(find(after, 'orders-shop').ownName).toBe(true);
    expect(appearancesOf(after, 'orders')).toEqual([]);
    expect(appearanceIndex(after).strays.size).toBe(0);
    // The same file, the same answer: nothing random in it.
    expect(separate(file, 'orders')).toEqual(after);
    // Another group already goes by that id: this one must not be folded into it.
    const taken = { ...file, nodes: [...file.nodes, shape('elsewhere', 'service', 'Elsewhere', { same: 's_orders-billing', y: 300 }), shape('other', 'service', 'Elsewhere', { same: 's_orders-billing_2', y: 600 })] };
    const apart = separate(taken, 'orders');
    expect(find(apart, 'orders-shop').same).toBe('s_orders-billing_3');
    expect(find(apart, 'orders-billing').same).toBe('s_orders-billing_3');
    expect(appearancesOf(apart, 's_orders-billing').map((member) => member.node.id)).toEqual(['elsewhere']);
    // Nor may it be the id of some shape, in any room: that would be a group named after a shape
    // outside it, the very thing being put right.
    const named = store([], { shop: [shape('orders-shop', 'service', 'Orders', { same: 'orders' }), shape('s_orders-billing', 'component', 'Oddly named')], billing: [shape('orders-billing', 'service', 'Orders', { same: 'orders' })] });
    const founded = { ...named, nodes: named.nodes.map((node) => (node.id === 'orders' ? { ...node, same: 'orders' } : node)) };
    expect(find(separate(founded, 'orders'), 'orders-shop').same).toBe('s_orders-billing_2');
    expect(appearanceIndex(separate(founded, 'orders')).strays.size).toBe(0);
    // Alone in its group, it only stops being in one.
    const lone = { ...store(), nodes: store().nodes.map((node) => (node.id === 'orders' ? { ...node, same: 'orders', ownName: true as const } : node)) };
    expect(find(separate(lone, 'orders'), 'orders')).toEqual(find(store(), 'orders'));
  });

  it('reads the same however the shapes and rooms are ordered', () => {
    const file = drawnThrice({ top: { text: 'Orders A' }, shop: { text: 'Orders B', technology: 'Go' }, billing: { text: 'Orders C' } });
    const reversed: DraftDocument = {
      ...file,
      nodes: [...file.nodes].reverse().map((node) => (node.inside ? { ...node, inside: { ...node.inside, nodes: [...node.inside.nodes].reverse() } } : node)),
    };
    expect(ids(appearancesOf(reversed, 'orders'))).not.toEqual(ids(appearancesOf(file, 'orders')));
    for (const each of [file, reversed]) {
      const members = appearancesOf(each, 'orders');
      // No drawing has anything inside it: the lowest shape id.
      expect(standIn(members)!.node.id).toBe('orders');
      expect(readingOf(members)).toEqual({ values: { type: 'service', text: 'Orders A', textOrigin: 'explicit', serviceKind: 'generic' }, differs: ['text', 'technology'] });
    }
  });

  it('is stood for by the drawing that has something inside it', () => {
    const inside = room([shape('intake', 'component', 'Intake')]);
    const one = drawnThrice({ billing: { inside, text: 'Order Service' } });
    expect(standIn(appearancesOf(one, 'orders'))!.node.id).toBe('orders-billing');
    expect(readingOf(appearancesOf(one, 'orders'))!.values.text).toBe('Order Service');
    // Two that do: the lower id of those two, never the lowest of all.
    const two = drawnThrice({ billing: { inside }, shop: { inside: room([shape('queue', 'queue', 'Jobs')]) } });
    expect(standIn(appearancesOf(two, 'orders'))!.node.id).toBe('orders-billing');
    expect(standIn([])).toBeUndefined();
    expect(readingOf([])).toBeNull();
  });

  it('leaves a drawing that keeps its own words out of the name, and out of what differs', () => {
    const file = drawnThrice({ top: { text: 'Order intake', ownName: true } });
    expect(readingOf(appearancesOf(file, 'orders'))).toMatchObject({ values: { text: 'Orders' }, differs: [] });
    // Every drawing keeps its own: the stand-in's, and no disagreement to report.
    const all = drawnThrice({ top: { text: 'One', ownName: true }, shop: { text: 'Two', ownName: true }, billing: { text: 'Three', ownName: true } });
    expect(readingOf(appearancesOf(all, 'orders'))).toMatchObject({ values: { text: 'One' }, differs: [] });
  });

  it('says so when its drawings are not even the same type', () => {
    const file = drawnThrice({ shop: { type: 'database', databaseKind: 'generic', serviceKind: undefined } });
    const reading = readingOf(appearancesOf(file, 'orders'))!;
    expect(reading.values.type).toBe('service');
    expect(reading.differs).toEqual(['type', 'serviceKind', 'databaseKind']);
    expect(() => counterpartsOf(file, 'orders-shop')).not.toThrow();
    // Shares exactly what the list says, and both fields are what the architecture is read from.
    expect(SHARED_FIELDS).toEqual(['type', 'text', 'textOrigin', 'technology', 'kindOrigin', 'serviceKind', 'databaseKind', 'queueKind', 'actorKind', 'componentKind', 'artifactKind', 'deliveryRole', 'replicas', 'owner', 'links', 'classifications', 'standsAs', 'standsWith', 'succession', 'successionOrder', 'durability', 'recovery']);
    expect(ARCHITECTURE_NODE_FIELDS).toEqual(expect.arrayContaining(['same', 'ownName']));
    expect([classOfField('same'), classOfField('ownName')]).toEqual(['property', 'property']);
    expect(sameArchitecture(find(file, 'orders'), { ...find(file, 'orders'), same: 'other' })).toBe(false);
    expect(sameArchitecture(find(file, 'orders'), { ...find(file, 'orders'), ownName: true })).toBe(false);
  });
});

describe('settleSame', () => {
  it('carries a rename to every other drawing, and says which it wrote on', () => {
    const file = drawnThrice();
    const { file: settled, changed, after } = edit(file, [], (view) => updateNode(view, 'orders', { text: 'Ordering', textOrigin: 'explicit' }));
    expect(['orders', 'orders-shop', 'orders-billing'].map((id) => find(settled, id).text)).toEqual(['Ordering', 'Ordering', 'Ordering']);
    expect(changed).toEqual([
      { id: 'orders-shop', path: ['shop'] },
      { id: 'orders-billing', path: ['billing'] },
    ]);
    // The drawing that was edited, and everything that is no drawing of it, is the object it was.
    expect(find(settled, 'orders')).toBe(find(after, 'orders'));
    for (const id of ['shipping', 'cart', 'ledger']) expect(find(settled, id)).toBe(find(file, id));
    expect(viewOf(settled, ['shop'])!.edges).toBe(viewOf(file, ['shop'])!.edges);
    expect(readingOf(appearancesOf(settled, 'orders'))!.differs).toEqual([]);
    // Settled once is settled.
    expect(settleSame(after, settled).file).toBe(settled);
  });

  it('carries a rename made in a room outward and across', () => {
    const { file: settled } = edit(drawnThrice(), ['billing'], (view) => updateNode(view, 'orders-billing', { text: 'Order Service' }));
    expect(['orders', 'orders-shop'].map((id) => find(settled, id).text)).toEqual(['Order Service', 'Order Service']);
  });

  it('carries a kind, and the box a glyph needs with it', () => {
    const file = drawnThrice();
    const { file: settled } = edit(file, [], (view) => updateNode(view, 'orders', { serviceKind: 'gateway' }));
    const there = find(settled, 'orders-shop');
    expect(there.serviceKind).toBe('gateway');
    expect({ width: there.width, height: there.height }).toEqual(defaultSizeFor('service', 'gateway'));
    // Around the same middle, as the shape somebody changed by hand is.
    const was = find(file, 'orders-shop');
    expect(there.x + there.width / 2).toBeCloseTo(was.x + was.width / 2, 0);
    expect(reload(settled).repairs).toEqual([]);
  });

  it('carries a technology and a number of instances, and their removal', () => {
    const file = drawnThrice();
    const built = edit(file, [], (view) => updateNode(view, 'orders', { technology: 'Kotlin', replicas: 3 })).file;
    expect(find(built, 'orders-billing')).toMatchObject({ technology: 'Kotlin', replicas: 3 });
    const cleared = edit(built, ['shop'], (view) => updateNode(view, 'orders-shop', { technology: undefined, replicas: undefined })).file;
    for (const id of ['orders', 'orders-billing']) {
      expect('technology' in find(cleared, id)).toBe(false);
      expect('replicas' in find(cleared, id)).toBe(false);
    }
  });

  it('turns every drawing into the new type, each a whole shape of it', () => {
    const file = drawnThrice({ top: { replicas: 2 }, shop: { replicas: 2 }, billing: { replicas: 2 } });
    const { file: settled } = edit(file, [], (view) => convertNodeType(view, 'orders', 'queue'));
    for (const id of ['orders', 'orders-shop', 'orders-billing']) {
      const node = find(settled, id);
      expect(node).toMatchObject({ type: 'queue', queueKind: 'queue', text: 'Orders', same: 'orders' });
      expect('serviceKind' in node).toBe(false);
      expect('replicas' in node).toBe(false);
      expect({ width: node.width, height: node.height }).toEqual({ width: find(settled, 'orders').width, height: find(settled, 'orders').height });
    }
    expect(readingOf(appearancesOf(settled, 'orders'))!.differs).toEqual([]);
    expect(reload(settled).repairs).toEqual([]);
  });

  it('does not send the name of a drawing that keeps its own words', () => {
    const file = drawnThrice({ shop: { text: 'Order intake', ownName: true } });
    const renamed = edit(file, ['shop'], (view) => updateNode(view, 'orders-shop', { text: 'Intake' }));
    expect(renamed.file).toBe(renamed.after);
    expect(find(renamed.file, 'orders').text).toBe('Orders');
    // What the thing is still travels from it.
    const built = edit(file, ['shop'], (view) => updateNode(view, 'orders-shop', { technology: 'Go' })).file;
    expect(find(built, 'orders').technology).toBe('Go');
  });

  it('does not send a name to a drawing that keeps its own words', () => {
    const file = drawnThrice({ shop: { text: 'Order intake', ownName: true } });
    const { file: settled, changed } = edit(file, [], (view) => updateNode(view, 'orders', { text: 'Ordering', serviceKind: 'worker' }));
    expect(find(settled, 'orders-shop')).toMatchObject({ text: 'Order intake', ownName: true, serviceKind: 'worker' });
    expect(find(settled, 'orders-billing')).toMatchObject({ text: 'Ordering', serviceKind: 'worker' });
    expect(changed.map((entry) => entry.id)).toEqual(['orders-shop', 'orders-billing']);
  });

  it('makes a drawing that joins a group read as the group does', () => {
    const file = drawnThrice({ top: { technology: 'Kotlin' }, shop: { technology: 'Kotlin' }, billing: { technology: 'Kotlin' } });
    const joiner = shape('late', 'database', 'Whatever', { same: 'orders', x: 500 });
    const { file: settled, changed } = edit(file, ['shipping'], (view) => addNodes(view, [joiner]));
    const late = find(settled, 'late');
    expect(late).toMatchObject({ type: 'service', serviceKind: 'generic', text: 'Orders', technology: 'Kotlin', same: 'orders' });
    expect('databaseKind' in late).toBe(false);
    expect(changed).toEqual([{ id: 'late', path: ['shipping'] }]);
    expect(reload(settled).repairs).toEqual([]);

    // One that keeps its own words takes everything but the name.
    const own = edit(file, ['shipping'], (view) => addNodes(view, [{ ...shape('late', 'service', 'Order desk', { same: 'orders', ownName: true }) }])).file;
    expect(find(own, 'late')).toMatchObject({ text: 'Order desk', technology: 'Kotlin' });

    // A shape already in the file that is put into the group joins it the same way.
    const loose = embed(file, ['shipping'], addNodes(viewOf(file, ['shipping'])!, [shape('late', 'service', 'Whatever')]));
    const joined = edit(loose, ['shipping'], (view) => updateNode(view, 'late', { same: 'orders' })).file;
    expect(find(joined, 'late')).toMatchObject({ text: 'Orders', technology: 'Kotlin' });
  });

  it('leaves a group this edit made whole as it was given', () => {
    const file = store();
    const one = embed(file, ['shop'], addNodes(viewOf(file, ['shop'])!, [shape('a', 'service', 'Alpha', { same: 's_new' })]));
    const after = embed(one, ['billing'], addNodes(viewOf(one, ['billing'])!, [shape('b', 'database', 'Beta', { same: 's_new' })]));
    expect(settleSame(file, after)).toEqual({ file: after, changed: [] });
    expect(settleSame(file, after).file).toBe(after);
  });

  it('lets the lowest shape id win, field by field, when two drawings were edited at once', () => {
    const file = drawnThrice();
    const after = embed(
      embed(file, ['shop'], updateNode(viewOf(file, ['shop'])!, 'orders-shop', { text: 'From Shop', technology: 'Go' })),
      ['billing'],
      updateNode(viewOf(file, ['billing'])!, 'orders-billing', { text: 'From Billing', replicas: 4 }),
    );
    const { file: settled } = settleSame(file, after);
    // 'orders-billing' sorts before 'orders-shop': its name wins; each one's other field is its own to give.
    for (const id of ['orders', 'orders-shop', 'orders-billing']) {
      expect(find(settled, id)).toMatchObject({ text: 'From Billing', technology: 'Go', replicas: 4 });
    }
  });

  it('renames a group that carries the id of a shape no longer in it', () => {
    const file = drawnThrice();
    // What two people leave between them: one took the first shape out, the other drew it again.
    const strayed: DraftDocument = { ...file, nodes: file.nodes.map((node) => (node.id === 'orders' ? (({ same: _same, ...rest }) => rest)(node) : node)) };
    expect([...appearanceIndex(strayed).strays]).toEqual(['orders']);
    // An edit that has nothing to do with the group leaves it exactly as it is.
    const unrelated = edit(strayed, [], (view) => updateNode(view, 'shipping', { x: 1300, text: 'Dispatch' }));
    expect(unrelated.file).toBe(unrelated.after);
    expect(edit(strayed, ['shop'], (view) => updateNode(view, 'cart', { text: 'Basket' })).changed).toEqual([]);
    // One that touches a drawing in it puts it right: here, a drag of one of them.
    const { file: settled, changed } = edit(strayed, ['shop'], (view) => updateNode(view, 'orders-shop', { x: 640 }));
    // The id anybody's copy would give it: from its members, never at random.
    expect(find(settled, 'orders-shop')).toMatchObject({ same: 's_orders-billing', x: 640 });
    expect(find(settled, 'orders-billing').same).toBe('s_orders-billing');
    expect(edit(strayed, ['billing'], (view) => updateNode(view, 'orders-billing', { x: 9 })).file.nodes.find((node) => node.id === 'shop')!.inside!.nodes[1]!.same).toBe('s_orders-billing');
    // So does one leaving it, and one joining it.
    expect(find(edit(strayed, ['shop'], (view) => removeElements(view, ['orders-shop'])).file, 'orders-billing').same).toBe('s_orders-billing');
    const joined = edit(strayed, ['shipping'], (view) => addNodes(view, [shape('late', 'service', 'Orders', { same: 'orders' })])).file;
    expect(new Set(['late', 'orders-shop', 'orders-billing'].map((id) => find(joined, id).same))).toEqual(new Set(['s_late']));
    expect('same' in find(settled, 'orders')).toBe(false);
    expect(logicalId(find(settled, 'orders'))).toBe('orders');
    expect(changed.map((entry) => entry.id)).toEqual(['orders-shop', 'orders-billing']);
    expect(appearanceIndex(settled).strays.size).toBe(0);
  });

  it('leaves alone a disagreement the edit did not cause', () => {
    const file = drawnThrice({ shop: { text: 'Order Service', technology: 'Go' } });
    const moved = edit(file, ['shop'], (view) => updateNode(view, 'orders-shop', { x: 640, accent: 'rose', description: 'Seen from the shop.' }));
    expect(moved.file).toBe(moved.after);
    expect(moved.changed).toEqual([]);
    // An edit to something else on one of them carries that, and only that.
    const { file: settled } = edit(file, [], (view) => updateNode(view, 'orders', { replicas: 2 }));
    expect(find(settled, 'orders-shop')).toMatchObject({ text: 'Order Service', technology: 'Go', replicas: 2 });
    expect(readingOf(appearancesOf(settled, 'orders'))!.differs).toEqual(['text', 'technology']);
  });

  it('hands back the very file when there is nothing to settle', () => {
    const plain = store();
    const renamed = embed(plain, [], updateNode(plain, 'orders', { text: 'Ordering' }));
    expect(settleSame(plain, renamed)).toEqual({ file: renamed, changed: [] });
    expect(settleSame(plain, renamed).file).toBe(renamed);
    const file = drawnThrice();
    expect(settleSame(file, file).file).toBe(file);
    const elsewhere = embed(file, ['shop'], updateNode(viewOf(file, ['shop'])!, 'cart', { text: 'Basket' }));
    expect(settleSame(file, elsewhere).file).toBe(elsewhere);
    const camera = { ...file, viewport: { x: 10, y: 10, zoom: 2 } };
    expect(settleSame(file, camera).file).toBe(camera);
  });

  it('brings a sequence participant in another room along with the drawing it stands for', () => {
    const there = shape('orders-shop', 'service', 'Orders', { same: 'orders', x: 300 });
    const sequence: DraftNode = {
      ...createNode({ id: 'checkout', type: 'sequence', x: 0, y: 400 }),
      sequence: { participants: [participantFromNode(there as DraftNode & { type: 'service' }, 'p_orders')], items: [] },
    };
    const file = drawnThrice();
    const withSequence = embed(file, ['shop'], addNodes(viewOf(file, ['shop'])!, [sequence]));
    const { file: settled, changed } = edit(withSequence, [], (view) => updateNode(view, 'orders', { text: 'Ordering', technology: 'Kotlin' }));
    expect(find(settled, 'checkout').sequence!.participants[0]).toMatchObject({ id: 'p_orders', ref: 'orders-shop', name: 'Ordering', technology: 'Kotlin' });
    // The drawings are what was written on; the participant follows its shape.
    expect(changed.map((entry) => entry.id)).toEqual(['orders-shop', 'orders-billing']);
  });
});

describe('connectors drawn at a drawing that an edit elsewhere changed', () => {
  /**
   * Orders drawn three times, with lines at two of its drawings: in Shop it reaches Pricing, in
   * Billing the Ledger is drawn into it, once with a meaning nobody chose and once with one somebody did.
   */
  function wired(): DraftDocument {
    const file = drawnThrice();
    const withShop = embed(file, ['shop'], (() => {
      const view = viewOf(file, ['shop'])!;
      return { ...view, nodes: [...view.nodes, shape('pricing', 'service', 'Pricing', { x: 600 })], edges: [createEdge({ id: 'to-pricing', source: 'orders-shop', target: 'pricing', semantic: 'calls', semanticsOrigin: 'inferred' })] };
    })());
    const billing = viewOf(withShop, ['billing'])!;
    return embed(withShop, ['billing'], {
      ...billing,
      edges: [
        createEdge({ id: 'tails', source: 'ledger', target: 'orders-billing', semantic: 'reads', semanticsOrigin: 'inferred' }),
        createEdge({ id: 'chosen', source: 'ledger', target: 'orders-billing', semantic: 'notifies', semanticsOrigin: 'explicit' }),
        createEdge({ id: 'bare', source: 'orders-billing', target: 'ledger' }),
      ],
    });
  }
  const line = (file: DraftDocument, path: DepthPath, id: string) => viewOf(file, path)!.edges.find((edge) => edge.id === id)!;

  it('infers again the ones whose meaning was inferred, in every view the kind was carried to', () => {
    const file = wired();
    const { file: settled } = edit(file, [], (view) => updateNode(view, 'orders', { serviceKind: 'gateway' }));
    // A gateway routes to a service it called as a plain one.
    expect(line(settled, ['shop'], 'to-pricing')).toMatchObject({ semantic: 'routes', semanticsOrigin: 'inferred' });
    expect(reload(settled).repairs).toEqual([]);
  });

  it('infers them again for a technology that changes what a pairing means, and never one somebody chose', () => {
    const file = wired();
    const { file: settled } = edit(file, [], (view) => updateNode(view, 'orders', { technology: 'Debezium' }));
    // A database drawn into a change-data-capture tool is tailed, not read.
    expect(line(settled, ['billing'], 'tails')).toMatchObject({ semantic: 'cdc', semanticsOrigin: 'inferred' });
    expect(line(settled, ['billing'], 'chosen')).toBe(line(file, ['billing'], 'chosen'));
    // One that never had a meaning is given the one the pairing has, as it is when its own shape is changed.
    expect(line(settled, ['billing'], 'bare')).toMatchObject({ semantic: 'readsWrites', semanticsOrigin: 'inferred' });
    // Nothing about Pricing changed with the technology.
    expect(line(settled, ['shop'], 'to-pricing')).toBe(line(file, ['shop'], 'to-pricing'));
    // And back, when the technology goes.
    const cleared = edit(settled, [], (view) => updateNode(view, 'orders', { technology: undefined })).file;
    expect(line(cleared, ['billing'], 'tails')).toMatchObject({ semantic: 'reads', semanticsOrigin: 'inferred' });
  });

  it('leaves every connector as it was when what was carried is not what a meaning is read from', () => {
    const file = wired();
    const { file: settled } = edit(file, [], (view) => updateNode(view, 'orders', { text: 'Ordering', replicas: 3 }));
    expect(find(settled, 'orders-billing')).toMatchObject({ text: 'Ordering', replicas: 3 });
    for (const path of [['shop'], ['billing']]) expect(viewOf(settled, path)!.edges).toBe(viewOf(file, path)!.edges);
  });

  it('leaves the view that was edited to the edit that was made there', () => {
    // The editor infers again at the shape somebody changed; settling writes only on the others.
    const base = wired();
    const file = { ...base, edges: [createEdge({ id: 'top', source: 'orders', target: 'shipping', semantic: 'calls', semanticsOrigin: 'inferred' })] };
    const { file: settled, after } = edit(file, [], (view) => updateNode(view, 'orders', { serviceKind: 'gateway' }));
    expect(settled.edges).toBe(after.edges);
  });

  it('does the same when one drawing is made to speak for the rest by hand', () => {
    const file = wired();
    // Somebody else's edit left Shop's drawing saying Debezium and the others not.
    const split = embed(file, ['shop'], updateNode(viewOf(file, ['shop'])!, 'orders-shop', { technology: 'Debezium', serviceKind: 'worker' }));
    expect(line(split, ['billing'], 'tails').semantic).toBe('reads');
    const agreed = applyEverywhere(split, 'orders-shop', ['technology']);
    expect(find(agreed, 'orders-billing')).toMatchObject({ technology: 'Debezium', serviceKind: 'generic' });
    expect(line(agreed, ['billing'], 'tails')).toMatchObject({ semantic: 'cdc', semanticsOrigin: 'inferred' });
    expect(line(agreed, ['billing'], 'chosen')).toBe(line(split, ['billing'], 'chosen'));
    // The drawing that spoke is not written on, so nothing drawn at it is read again.
    expect(viewOf(agreed, ['shop'])!.edges).toBe(viewOf(split, ['shop'])!.edges);
  });
});

describe('drawing again a shape that drawings still name without it', () => {
  it('sets those drawings apart first, so the shape does not rejoin them', () => {
    const file = drawnThrice();
    const strayed: DraftDocument = { ...file, nodes: file.nodes.map((node) => (node.id === 'orders' ? (({ same: _same, ...rest }) => rest)(node) : node)) };
    const drawn = drawAgain(strayed, 'orders', ['shipping'], { x: 0, y: 0 })!;
    // The shape and its new drawing are one thing, under the shape's own id as ever.
    expect(appearancesOf(drawn.file, 'orders').map((member) => member.node.id)).toEqual(['orders', drawn.id]);
    // The drawings that were left behind are another.
    expect(appearancesOf(drawn.file, 's_orders-billing').map((member) => member.node.id)).toEqual(['orders-shop', 'orders-billing']);
    expect(appearanceIndex(drawn.file).strays.size).toBe(0);
    expect(settleSame(strayed, drawn.file).file).toBe(drawn.file);
  });
});

describe('one drawing of a thing to a room, and never inside itself', () => {
  it('makes a shape that joins a group where the thing is already drawn a copy instead', () => {
    const file = drawnThrice({ top: { technology: 'Kotlin' }, shop: { technology: 'Kotlin' }, billing: { technology: 'Kotlin' } });
    // Into Shop, which already has a drawing of Orders: pasted there, say, as a move.
    const second = edit(file, ['shop'], (view) => addNodes(view, [shape('again', 'service', 'Whatever', { same: 'orders', ownName: true, x: 900 })]));
    expect(find(second.file, 'again')).toEqual(shape('again', 'service', 'Whatever', { x: 900 }));
    expect(second.changed).toEqual([{ id: 'again', path: ['shop'] }]);
    expect(ids(appearancesOf(second.file, 'orders'))).toEqual(['orders', 'orders-shop', 'orders-billing']);
    // Inside one of the thing's own drawings.
    const inside = edit(file, ['shop', 'orders-shop'], (view) => addNodes(view, [shape('within', 'service', 'Orders', { same: 'orders' })]));
    expect('same' in find(inside.file, 'within')).toBe(false);
    // Around one: a shape that arrives holding a drawing of the thing it claims to be.
    const around = edit(file, ['shipping'], (view) => addNodes(view, [shape('outer', 'service', 'Orders', { same: 'orders', inside: room([shape('inner', 'service', 'Orders', { same: 'orders' })]) })]));
    expect('same' in find(around.file, 'outer')).toBe(true);
    expect('same' in find(around.file, 'inner')).toBe(false);
    // Elsewhere it joins as before.
    const fine = edit(file, ['shipping'], (view) => addNodes(view, [shape('late', 'service', 'Whatever', { same: 'orders' })]));
    expect(find(fine.file, 'late')).toMatchObject({ same: 'orders', text: 'Orders', technology: 'Kotlin' });
  });

  it('keeps one of two that arrive together in one room', () => {
    const file = store();
    const { file: settled } = edit(file, ['shop'], (view) => addNodes(view, [shape('b', 'service', 'Beta', { same: 's_new' }), shape('a', 'service', 'Alpha', { same: 's_new' })]));
    // The lower shape id, whichever came first in the list; the other is a shape of its own.
    expect(find(settled, 'a').same).toBe('s_new');
    expect(find(settled, 'b')).toEqual(shape('b', 'service', 'Beta'));
    expect(settleSame(file, settled).file).toBe(settled);
  });

  it('still reads a group that two people left with two drawings in one room', () => {
    // Each drew it into Shop on their own copy; both landed. Tolerated, and never a reason to throw.
    const file = drawnThrice();
    const both = embed(file, ['shop'], addNodes(viewOf(file, ['shop'])!, [shape('orders-shop-2', 'service', 'Orders', { same: 'orders', x: 900, technology: 'Go' })]));
    const members = appearancesOf(both, 'orders');
    expect(ids(members)).toEqual(['orders', 'orders-shop', 'orders-shop-2', 'orders-billing']);
    expect(standIn(members)!.node.id).toBe('orders');
    expect(readingOf(members)).toMatchObject({ values: { text: 'Orders' }, differs: ['technology'] });
    expect(ids(counterpartsOf(both, 'orders-shop'))).toEqual(['orders', 'orders-shop-2', 'orders-billing']);
    // An edit to one is carried to all four, and neither of the two is thrown out for the other.
    const { file: settled } = edit(both, [], (view) => updateNode(view, 'orders', { text: 'Ordering' }));
    expect(appearancesOf(settled, 'orders').map((member) => member.node.text)).toEqual(['Ordering', 'Ordering', 'Ordering', 'Ordering']);
    expect(drawAgain(both, 'orders-shop-2', ['shipping'], { x: 0, y: 0 })).not.toBeNull();
  });

  it('gives a new drawing the box of the drawing whose type it takes', () => {
    // Left disagreeing by two people: the top drawing is a Service, the one in Shop a Data Store.
    const store2 = shape('orders-shop', 'database', 'Orders', { same: 'orders', accent: 'amber' });
    const file = drawnThrice({ top: { width: 260, height: 96, accent: 'violet' }, shop: { ...store2 } });
    const drawn = drawAgain(file, 'orders-shop', ['shipping'], { x: 0, y: 0 })!;
    const again = find(drawn.file, drawn.id);
    // A Service, as the group reads; so a Service's box and look, not the Data Store's.
    expect(again).toMatchObject({ type: 'service', width: 260, height: 96, accent: 'violet' });
    expect(reload(drawn.file).repairs).toEqual([]);
  });
});

describe('settling a disagreement by hand', () => {
  it('writes what one drawing says on the rest: everything, or the fields named', () => {
    const file = drawnThrice({ shop: { text: 'Order Service', technology: 'Go', replicas: 3 } });
    const all = applyEverywhere(file, 'orders-shop');
    for (const id of ['orders', 'orders-billing']) expect(find(all, id)).toMatchObject({ text: 'Order Service', technology: 'Go', replicas: 3 });
    expect(readingOf(appearancesOf(all, 'orders'))!.differs).toEqual([]);
    expect(find(all, 'orders-shop')).toBe(find(file, 'orders-shop'));

    const some = applyEverywhere(file, 'orders-shop', ['technology']);
    expect(find(some, 'orders')).toMatchObject({ text: 'Orders', technology: 'Go' });
    expect('replicas' in find(some, 'orders')).toBe(false);
    expect(applyEverywhere(all, 'orders-shop')).toBe(all);
    expect(applyEverywhere(file, 'cart')).toBe(file);
  });

  it('makes one drawing’s own words the thing’s name, leaving the others that keep theirs', () => {
    const file = drawnThrice({ shop: { text: 'Order intake', ownName: true }, billing: { text: 'Order ledger', ownName: true } });
    const after = applyEverywhere(file, 'orders-shop', ['text']);
    expect('ownName' in find(after, 'orders-shop')).toBe(false);
    expect(find(after, 'orders').text).toBe('Order intake');
    expect(find(after, 'orders-billing')).toMatchObject({ text: 'Order ledger', ownName: true });
    // Asked about something else, it goes on keeping its own.
    expect(find(applyEverywhere(file, 'orders-shop', ['technology']), 'orders-shop').ownName).toBe(true);
  });

  it('marks a drawing as keeping its own words', () => {
    const file = drawnThrice();
    const after = keepNameHere(file, 'orders-shop');
    expect(find(after, 'orders-shop')).toEqual({ ...find(file, 'orders-shop'), ownName: true });
    expect(find(after, 'orders')).toBe(find(file, 'orders'));
    expect(keepNameHere(after, 'orders-shop')).toBe(after);
    // Only a drawing of something drawn elsewhere has other words to differ from.
    expect(keepNameHere(file, 'cart')).toBe(file);
    expect(settleSame(file, after).file).toBe(after);
  });
});

describe('going by the thing’s name again', () => {
  it('stops keeping its own words and takes the name the other drawings give', () => {
    const file = drawnThrice({ shop: { text: 'Order intake', ownName: true, textOrigin: 'explicit' } });
    const after = shareNameHere(file, 'orders-shop');
    expect(find(after, 'orders-shop')).toEqual({ ...find(file, 'orders'), id: 'orders-shop', x: 300 });
    expect('ownName' in find(after, 'orders-shop')).toBe(false);
    expect(find(after, 'orders')).toBe(find(file, 'orders'));
    expect(readingOf(appearancesOf(after, 'orders'))!.differs).toEqual([]);
    expect(settleSame(file, after).file).toBe(after);
    // Not keeping its own words: nothing to stop.
    expect(shareNameHere(after, 'orders-shop')).toBe(after);
    expect(shareNameHere(file, 'orders')).toBe(file);
    expect(shareNameHere(file, 'cart')).toBe(file);
  });

  it('takes the name from the others, never from itself, and brings its sequence participant along', () => {
    // The lowest shape id is the one that stops: the name is still the others'.
    const file = drawnThrice({ top: { text: 'Front desk', ownName: true }, shop: { text: 'Order Service' }, billing: { text: 'Order Service' } });
    expect(find(shareNameHere(file, 'orders'), 'orders').text).toBe('Order Service');
    // Every other drawing keeps its own too: the one that stands for them gives the name.
    const all = drawnThrice({ top: { text: 'One', ownName: true }, shop: { text: 'Two', ownName: true }, billing: { text: 'Three', ownName: true } });
    expect(find(shareNameHere(all, 'orders-shop'), 'orders-shop')).toMatchObject({ text: 'One' });
    // Alone in its group: it keeps the words it has.
    const lone = { ...store(), nodes: store().nodes.map((node) => (node.id === 'orders' ? { ...node, same: 'orders', ownName: true as const } : node)) };
    expect(find(shareNameHere(lone, 'orders'), 'orders')).toEqual({ ...find(store(), 'orders'), same: 'orders' });

    const there = shape('orders-shop', 'service', 'Order intake', { same: 'orders', ownName: true, x: 300 });
    const sequence: DraftNode = {
      ...createNode({ id: 'checkout', type: 'sequence', x: 0, y: 400 }),
      sequence: { participants: [participantFromNode(there as DraftNode & { type: 'service' }, 'p_orders')], items: [] },
    };
    const base = drawnThrice({ shop: { text: 'Order intake', ownName: true } });
    const withSequence = embed(base, ['shop'], addNodes(viewOf(base, ['shop'])!, [sequence]));
    expect(find(shareNameHere(withSequence, 'orders-shop'), 'checkout').sequence!.participants[0]!.name).toBe('Orders');
  });
});

describe('touchesSame', () => {
  const shopNodes = () => viewOf(drawnThrice(), ['shop'])!.nodes;
  const withNode = (nodes: readonly DraftNode[], id: string, patch: Partial<DraftNode>) => nodes.map((node) => (node.id === id ? { ...node, ...patch } : node));

  it('is false for a drag, a resize or a restyle of a drawing, and for anything done to another shape', () => {
    const nodes = shopNodes();
    expect(touchesSame(nodes, nodes)).toBe(false);
    expect(touchesSame(nodes, [...nodes])).toBe(false);
    for (const patch of [{ x: 640, y: 80 }, { width: 240, height: 120 }, { accent: 'rose' as const }, { description: 'Seen from the shop.' }, { held: true }, { parentId: 'cart' }, { z: 4 }]) {
      expect(touchesSame(nodes, withNode(nodes, 'orders-shop', patch))).toBe(false);
    }
    expect(touchesSame(nodes, withNode(nodes, 'cart', { text: 'Basket', technology: 'Go' }))).toBe(false);
    // Removing a drawing leaves the others as they were; so does reordering.
    expect(touchesSame(nodes, nodes.filter((node) => node.id !== 'orders-shop'))).toBe(false);
    expect(touchesSame(nodes, [...nodes].reverse())).toBe(false);
    expect(touchesSame(nodes, [...withNode(nodes, 'orders-shop', { x: 9 })].reverse())).toBe(false);
  });

  it('is true when a drawing says something different in what its group shares, joins, leaves, or is new', () => {
    const nodes = shopNodes();
    for (const patch of [{ text: 'Ordering' }, { technology: 'Kotlin' }, { replicas: 2 }, { serviceKind: 'api' as const }, { type: 'queue' as const }, { textOrigin: 'auto' as const }, { ownName: true as const }, { same: 'other' }, { same: undefined }]) {
      expect(touchesSame(nodes, withNode(nodes, 'orders-shop', patch))).toBe(true);
    }
    expect(touchesSame(nodes, withNode(nodes, 'cart', { same: 'orders' }))).toBe(true);
    expect(touchesSame(nodes, [...nodes, shape('late', 'service', 'Orders', { same: 'orders' })])).toBe(true);
    expect(touchesSame(nodes, [shape('late', 'service', 'Orders', { same: 'orders' }), ...nodes])).toBe(true);
    // A drawing that arrives inside another shape, however deep: pasted, or moved in from elsewhere.
    const holding = shape('box', 'service', 'Box', { inside: room([shape('deep', 'service', 'Deep', { inside: room([shape('d', 'service', 'Orders', { same: 'orders' })]) })]) });
    expect(touchesSame(nodes, [...nodes, holding])).toBe(true);
    expect(touchesSame(nodes, [...nodes, shape('box', 'service', 'Box', { inside: room([shape('plain', 'service', 'Plain')]) })])).toBe(false);
    expect(touchesSame([], nodes)).toBe(true);
    // Found whatever else moved or was reordered in the same edit.
    expect(touchesSame(nodes, [...withNode(nodes, 'orders-shop', { text: 'Ordering' })].reverse())).toBe(true);
    // Every edit `settleSame` acts on is one this lets through.
    const file = drawnThrice();
    const renamed = embed(file, ['shop'], updateNode(viewOf(file, ['shop'])!, 'orders-shop', { text: 'Ordering' }));
    expect(touchesSame(viewOf(file, ['shop'])!.nodes, viewOf(renamed, ['shop'])!.nodes)).toBe(true);
    expect(settleSame(file, renamed).changed).toHaveLength(2);
  });

  it('is false for every edit in a file where nothing is drawn again', () => {
    const nodes = store().nodes;
    expect(touchesSame(nodes, withNode(nodes, 'orders', { text: 'Ordering', technology: 'Go', type: 'queue' }))).toBe(false);
    expect(touchesSame(nodes, [...nodes, shape('new', 'service', 'New')])).toBe(false);
    expect(touchesSame(nodes, [])).toBe(false);
  });
});

describe('in the file', () => {
  it('round-trips both fields, in their place after a junction’s link', () => {
    const file = drawnThrice({ shop: { ownName: true, text: 'Order intake' } });
    const text = serializeDocument(file);
    const parsed = reload(file);
    expect(parsed.repairs).toEqual([]);
    expect(find(parsed.document, 'orders-shop')).toMatchObject({ same: 'orders', ownName: true });
    expect(find(parsed.document, 'orders').same).toBe('orders');
    expect('ownName' in find(parsed.document, 'orders')).toBe(false);
    const written = JSON.parse(text) as { nodes: Array<{ inside?: { nodes: Array<Record<string, unknown>> } }> };
    const keys = Object.keys(written.nodes.find((node) => node.inside?.nodes.some((inner) => inner.ownName))!.inside!.nodes.find((inner) => inner.ownName)!);
    expect(keys.slice(-2)).toEqual(['same', 'ownName']);
    expect(serializeDocument(parsed.document)).toBe(text);
  });

  it('opens a v34 file as it was, at the current version', () => {
    const file = store();
    const old = { ...JSON.parse(serializeDocument(file)), version: 34 };
    const parsed = parseDocument(old);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.document.version).toBe(CURRENT_VERSION);
    expect(serializeDocument(parsed.document)).toBe(serializeDocument(file));
    expect(roomsOf(parsed.document).every((view) => view.graph.nodes.every((node) => !('same' in node) && !('ownName' in node)))).toBe(true);
  });

  it('drops a `same` it cannot read, and one on a shape that is no part', () => {
    const raw = JSON.parse(serializeDocument(store([shape('memo', 'note', 'Remember'), { ...createNode({ id: 'j', type: 'ellipse', x: 0, y: 900 }) }]))) as { nodes: Array<Record<string, unknown>> };
    const set = (id: string, fields: Record<string, unknown>) => Object.assign(raw.nodes.find((node) => node.id === id)!, fields);
    set('orders', { same: 42, ownName: true });
    set('shop', { same: 'bad\u0000id' });
    set('billing', { same: 'x'.repeat(129) });
    set('shipping', { same: { nested: 'orders' } });
    set('memo', { same: 'orders', ownName: true });
    set('j', { same: 'orders' });
    const parsed = parseDocument(raw);
    if (!parsed.ok) throw new Error(parsed.error);
    for (const node of parsed.document.nodes) {
      expect('same' in node).toBe(false);
      expect('ownName' in node).toBe(false);
    }
    // Dropped quietly, like any other optional field that does not read.
    expect(parsed.repairs).toEqual([]);

    // One that reads is kept as written; `ownName` only as `true`, and only beside it.
    const kept = JSON.parse(serializeDocument(store())) as { nodes: Array<Record<string, unknown>> };
    Object.assign(kept.nodes.find((node) => node.id === 'orders')!, { same: 'orders', ownName: 'yes' });
    Object.assign(kept.nodes.find((node) => node.id === 'shop')!, { same: 's_1', ownName: true });
    const read = parseDocument(kept);
    if (!read.ok) throw new Error(read.error);
    expect(find(read.document, 'orders').same).toBe('orders');
    expect('ownName' in find(read.document, 'orders')).toBe(false);
    expect(find(read.document, 'shop')).toMatchObject({ same: 's_1', ownName: true });
    // On its own: nothing else in the file carries `s_1`, and that is a thing drawn once.
    expect(appearancesOf(read.document, 's_1')).toHaveLength(1);
  });
});

describe('copies', () => {
  it('makes a copy of one drawing a new thing', () => {
    const file = drawnThrice({ top: { ownName: true } });
    const result = pasteFragment(file, extractFragment(file, ['orders']), { x: 24, y: 24 });
    const copy = find(result.doc, result.nodeIds[0]!);
    expect('same' in copy).toBe(false);
    expect('ownName' in copy).toBe(false);
    expect(logicalId(copy)).toBe(copy.id);
    expect(ids(appearancesOf(result.doc, 'orders'))).toEqual(['orders', 'orders-shop', 'orders-billing']);
  });

  it('keeps drawings copied together as one new thing between them', () => {
    const base = store([shape('orders-again', 'service', 'Order intake', { same: 'orders', ownName: true, x: 0, y: 300 })]);
    const file = { ...base, nodes: base.nodes.map((node) => (node.id === 'orders' ? { ...node, same: 'orders' } : node)) };
    const result = pasteFragment(file, extractFragment(file, ['orders', 'orders-again', 'shipping']), { x: 24, y: 24 });
    // In the file's order: Orders, Shipping, then the second drawing.
    const [first, third, second] = result.nodeIds.map((id) => find(result.doc, id));
    expect(first!.same).toMatch(/^s_/);
    expect(second!.same).toBe(first!.same);
    expect(second!.ownName).toBe(true);
    expect('same' in third!).toBe(false);
    expect(ids(appearancesOf(result.doc, 'orders'))).toEqual(['orders', 'orders-again']);
    // A second paste is a second new thing.
    const twice = pasteFragment(result.doc, extractFragment(file, ['orders', 'orders-again']), { x: 48, y: 48 });
    expect(find(twice.doc, twice.nodeIds[0]!).same).not.toBe(first!.same);
  });

  it('keeps the group through a paste that is a move', () => {
    const file = drawnThrice({ top: { ownName: true } });
    const fragment = extractFragment(file, ['orders']);
    const cut = removeElements(file, ['orders']);
    const result = pasteFragment(cut, fragment, { x: 24, y: 24 }, undefined, { keepSame: new Set(['orders']) });
    const moved = find(result.doc, result.nodeIds[0]!);
    expect(moved).toMatchObject({ same: 'orders', ownName: true });
    expect(moved.id).not.toBe('orders');
    expect(appearancesOf(result.doc, 'orders')).toHaveLength(3);
    // Only the groups named: another thing copied in the same paste is still a copy.
    const two = { ...file, nodes: [...file.nodes, shape('pay', 'service', 'Payments', { same: 'pay', y: 300 })] };
    const both = pasteFragment(two, extractFragment(two, ['orders', 'pay']), { x: 24, y: 24 }, undefined, { keepSame: new Set(['orders']) });
    expect(find(both.doc, both.nodeIds[0]!).same).toBe('orders');
    expect('same' in find(both.doc, both.nodeIds[1]!)).toBe(false);
  });

  it('follows the same rules inside a copied shape’s rooms', () => {
    const file = store([], {
      shop: [shape('orders-shop', 'service', 'Orders', { same: 'orders' }), shape('pay-a', 'service', 'Payments', { same: 'pay' })],
      billing: [shape('pay-b', 'service', 'Payments', { same: 'pay', ownName: true })],
    });
    // Shop alone: each drawing inside it is the only copy of its thing.
    const alone = pasteFragment(file, extractFragment(file, ['shop']), { x: 0, y: 600 });
    const copiedShop = find(alone.doc, alone.nodeIds[0]!);
    expect(copiedShop.inside!.nodes.map((node) => node.text)).toEqual(['Cart', 'Orders', 'Payments']);
    expect(copiedShop.inside!.nodes.every((node) => !('same' in node))).toBe(true);
    // Shop and Billing together: Payments is copied twice, in two rooms, and stays one thing.
    const together = pasteFragment(file, extractFragment(file, ['shop', 'billing']), { x: 0, y: 600 });
    const inner = together.nodeIds.flatMap((id) => find(together.doc, id).inside!.nodes);
    const payments = inner.filter((node) => node.text === 'Payments');
    expect(payments).toHaveLength(2);
    expect(payments[0]!.same).toMatch(/^s_/);
    expect(payments[1]!).toMatchObject({ same: payments[0]!.same, ownName: true });
    expect('same' in inner.find((node) => node.text === 'Orders')!).toBe(false);
    expect(appearancesOf(together.doc, 'pay')).toHaveLength(2);
    // And a move keeps them, however deep.
    const kept = pasteFragment(file, extractFragment(file, ['shop']), { x: 0, y: 600 }, undefined, { keepSame: new Set(['pay']) });
    expect(find(kept.doc, kept.nodeIds[0]!).inside!.nodes.find((node) => node.text === 'Payments')!.same).toBe('pay');
  });
});
