import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument, createNode } from '../../src/document/factory';
import { encodeClipboard } from '../../src/document/clipboardCodec';
import { extractFragment } from '../../src/document/operations';
import { participantFromNode } from '../../src/document/sequenceLinks';
import type { DraftDocument, DraftNode } from '../../src/document/types';
import { naturalSequenceSizeFor, sizingContext } from '../../src/nodes/describe';
import * as groups from '../../src/appearances/groups';
import { drawingPeerCount, drawingReading } from '../../src/store/appearances';
import { __resetClipboardSync, __resetInteraction, fileOf, useEditorStore } from '../../src/store/editorStore';
import { useUiStore } from '../../src/store/uiStore';

// The real module, with the two calls the editor makes into it watched: what an edit to a shape
// that is its own thing must never reach.
vi.mock('../../src/appearances/groups', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/appearances/groups')>();
  return { ...actual, settleSame: vi.fn(actual.settleSame), appearanceIndex: vi.fn(actual.appearanceIndex) };
});

const store = useEditorStore;
const settle = vi.mocked(groups.settleSame);
const index = vi.mocked(groups.appearanceIndex);

type Inside = NonNullable<DraftNode['inside']>;
const room = (nodes: DraftNode[]): Inside => ({ nodes, edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } });
const part = (id: string, text: string, x: number, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type: 'service', x, y: 0, text }), ...extra });

/**
 * An online store in two views. Orders is drawn at the top level, where it holds what runs inside
 * it, and again inside Shop. Storefront is drawn once.
 */
function open(nodes?: DraftNode[]): void {
  __resetInteraction();
  __resetClipboardSync();
  const document: DraftDocument = {
    ...createDocument('Online store'),
    nodes: nodes ?? [
      part('web', 'Storefront', 0),
      part('orders', 'Orders', 300, { same: 'orders', inside: room([part('handler', 'Handler', 0)]) }),
      part('shop', 'Shop', 600, { inside: room([part('orders-in-shop', 'Orders', 0, { same: 'orders' }), part('cart', 'Cart', 300)]) }),
    ],
  };
  store.setState({
    document,
    path: [],
    outer: null,
    liveViewport: null,
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    clipboard: null,
    pasteRepeat: 0,
    revision: 0,
    mode: 'edit',
  });
  useUiStore.setState({ readOnly: null, flowTrace: null, historyLens: false, junctionPlacing: null });
  settle.mockClear();
  index.mockClear();
}

const file = () => fileOf(store.getState());
const top = (id: string) => file().nodes.find((node) => node.id === id)!;
const inShop = (id: string) => top('shop').inside!.nodes.find((node) => node.id === id)!;
const steps = () => store.getState().history.past.length;

beforeEach(() => open());

describe('an edit to one drawing is an edit to the thing', () => {
  it('reaches the drawing in another view, and one undo takes both back', () => {
    store.getState().updateNodeById('orders', { text: 'Order desk' }, 'Rename');
    expect(top('orders').text).toBe('Order desk');
    expect(inShop('orders-in-shop').text).toBe('Order desk');
    expect(steps()).toBe(1);
    expect(settle).toHaveBeenCalledTimes(1);

    store.getState().undo();
    expect(top('orders').text).toBe('Orders');
    expect(inShop('orders-in-shop').text).toBe('Orders');
    store.getState().redo();
    expect(top('orders').text).toBe('Order desk');
    expect(inShop('orders-in-shop').text).toBe('Order desk');
  });

  it('reaches out of the room on screen, and keeps showing that room', () => {
    store.getState().enterInside('shop');
    store.getState().updateNodeById('orders-in-shop', { technology: 'Kotlin' }, 'Set technology');
    const state = store.getState();
    expect(state.path).toEqual(['shop']);
    expect(state.document.nodes.find((node) => node.id === 'orders-in-shop')!.technology).toBe('Kotlin');
    expect(top('orders').technology).toBe('Kotlin');
    // What is inside the other drawing is its own, and still there.
    expect(top('orders').inside!.nodes.map((node) => node.id)).toEqual(['handler']);
    expect(steps()).toBe(1);

    store.getState().undo();
    expect(store.getState().path).toEqual(['shop']);
    expect(top('orders').technology).toBeUndefined();
    expect(inShop('orders-in-shop').technology).toBeUndefined();
  });

  it('gives a drawing in another view room for a longer name, in the same step', () => {
    const before = inShop('orders-in-shop');
    store.getState().updateNodeById('orders', { text: 'Order intake, validation and fulfilment scheduling service' }, 'Rename');
    const after = inShop('orders-in-shop');
    expect(after.text).toBe('Order intake, validation and fulfilment scheduling service');
    expect(after.width * after.height).toBeGreaterThan(before.width * before.height);
    expect(steps()).toBe(1);
    store.getState().undo();
    expect(inShop('orders-in-shop')).toMatchObject({ width: before.width, height: before.height });
  });

  it('is one undo step when it happens inside a gesture', () => {
    store.getState().beginInteraction('Edit');
    store.getState().updateNodeById('orders', { text: 'Order desk' });
    store.getState().endInteraction();
    expect(inShop('orders-in-shop').text).toBe('Order desk');
    expect(steps()).toBe(1);
    store.getState().undo();
    expect(top('orders').text).toBe('Orders');
    expect(inShop('orders-in-shop').text).toBe('Orders');
  });

  it('is carried by an edit to the whole file too, unless the file is put back as given', () => {
    const renamed = (to: string) => (whole: DraftDocument) => ({ ...whole, nodes: whole.nodes.map((node) => (node.id === 'orders' ? { ...node, text: to } : node)) });
    expect(store.getState().applyToFile('Rename', renamed('Order desk'))).toBe(true);
    expect(inShop('orders-in-shop').text).toBe('Order desk');

    expect(store.getState().applyToFile('Restore', renamed('Orders'), undefined, { asGiven: true })).toBe(true);
    expect(top('orders').text).toBe('Orders');
    expect(inShop('orders-in-shop').text).toBe('Order desk');
  });

  it('is never settled when it arrives from somebody else, or by undo and redo', () => {
    const incoming = { ...file(), nodes: file().nodes.map((node) => (node.id === 'orders' ? { ...node, text: 'Theirs' } : node)) };
    expect(store.getState().applyRemote(incoming)).toBe(true);
    expect(top('orders').text).toBe('Theirs');
    expect(inShop('orders-in-shop').text).toBe('Orders');
    expect(settle).not.toHaveBeenCalled();

    store.getState().updateNodeById('orders', { text: 'Order desk' }, 'Rename');
    const calls = settle.mock.calls.length;
    store.getState().undo();
    store.getState().redo();
    expect(settle.mock.calls.length).toBe(calls);
  });
});

describe('a drawing locked where it is', () => {
  it('keeps its place and size when an edit to another drawing of the thing reaches it', () => {
    open([
      part('orders', 'Orders', 300, { same: 'orders' }),
      part('shop', 'Shop', 600, { inside: room([part('orders-in-shop', 'Orders', 40, { same: 'orders', held: true })]) }),
    ]);
    const was = inShop('orders-in-shop');
    // A kind drawn as a glyph takes a glyph's box on every drawing that is free to take it.
    store.getState().updateNodeById('orders', { serviceKind: 'gateway' }, 'Change kind');
    expect(top('orders').width).not.toBe(part('x', 'X', 0).width);
    const now = inShop('orders-in-shop');
    // It is the new kind, as every drawing of the thing is, and stays exactly where and as big as it was put.
    expect(now.serviceKind).toBe('gateway');
    expect([now.x, now.y, now.width, now.height]).toEqual([was.x, was.y, was.width, was.height]);
  });
});

describe('a shape that is its own thing costs nothing', () => {
  it('never settles, and reads no index, for an edit to a part drawn once', () => {
    store.getState().updateNodeById('web', { text: 'Web shop', technology: 'React' }, 'Rename');
    store.getState().addNode({ type: 'service', x: 900, y: 0, text: 'Stock' });
    store.getState().enterInside('shop');
    store.getState().updateNodeById('cart', { text: 'Basket' }, 'Rename');
    expect(settle).not.toHaveBeenCalled();
    expect(index).not.toHaveBeenCalled();
    expect(steps()).toBe(3);
  });

  it('does not settle when a shared drawing is only moved, resized or restyled', () => {
    store.getState().commitPositions(new Map([['orders', { x: 420, y: 80 }]]));
    store.getState().updateNodeById('orders', { width: 260, height: 120 }, 'Resize');
    store.getState().updateNodeById('orders', { accent: 'teal' }, 'Recolour');
    expect(settle).not.toHaveBeenCalled();
    expect(inShop('orders-in-shop')).toMatchObject({ x: 0, y: 0 });
    expect(inShop('orders-in-shop').accent).toBeUndefined();
  });
});

describe('cut and paste moves a drawing; copy and paste makes a new thing', () => {
  const known = ['web', 'orders', 'shop', 'orders-in-shop', 'cart'];
  const pasted = () => store.getState().document.nodes.filter((node) => !known.includes(node.id));
  /** Another diagram, opened in place of the store: nothing of the first is in it. */
  const openAnother = () => store.getState().setDocument({ ...createDocument('Another diagram'), nodes: [part('other', 'Other', 0)] });
  const pastedThere = () => store.getState().document.nodes.filter((node) => node.id !== 'other');

  it('keeps what a cut drawing is a drawing of when it is put down again', () => {
    store.getState().setSelection({ nodes: ['orders'], edges: [] });
    store.getState().cutSelection();
    store.getState().enterInside('web');
    store.getState().paste({ x: 0, y: 0 });
    const moved = pasted();
    expect(moved).toHaveLength(1);
    expect(moved[0]!.same).toBe('orders');
    // It took its inside along, and the other drawing is still its counterpart.
    expect(moved[0]!.inside!.nodes.map((node) => node.text)).toEqual(['Handler']);
    expect(groups.counterpartsOf(file(), moved[0]!.id).map((drawing) => drawing.node.id)).toEqual(['orders-in-shop']);

    // The same clipboard pasted a second time is a copy like any other.
    store.getState().paste({ x: 400, y: 400 });
    const second = pasted().find((node) => node.id !== moved[0]!.id)!;
    expect(second.same).toBeUndefined();
  });

  it('keeps linked junctions cut together in their group when they are put down again', () => {
    const junction = (id: string, x: number): DraftNode => ({ ...createNode({ id, type: 'ellipse', x, y: 0, text: 'A' }), link: 'g' });
    open([junction('a', 0), part('shop', 'Shop', 600, { inside: room([junction('b', 0), junction('c', 200)]) })]);
    store.getState().enterInside('shop');
    store.getState().setSelection({ nodes: ['b', 'c'], edges: [] });
    store.getState().cutSelection();
    store.getState().paste({ x: 0, y: 300 });
    const moved = store.getState().document.nodes.filter((node) => node.type === 'ellipse');
    expect(moved).toHaveLength(2);
    // Still the group `a` leads to: a move, not a copy.
    expect(moved.map((node) => node.link)).toEqual(['g', 'g']);
    // Pasted again, it is a copy, and a pair of its own.
    store.getState().paste({ x: 0, y: 600 });
    const links = new Set(store.getState().document.nodes.filter((node) => node.type === 'ellipse').map((node) => node.link));
    expect(links.size).toBe(2);
  });

  it('moves it again when the first paste was undone', () => {
    store.getState().setSelection({ nodes: ['orders'], edges: [] });
    store.getState().cutSelection();
    store.getState().paste({ x: 0, y: 300 });
    store.getState().undo();
    store.getState().paste({ x: 0, y: 600 });
    expect(pasted().map((node) => node.same)).toEqual(['orders']);
  });

  it('makes a copy a thing of its own, and a cut that was undone a copy too', () => {
    store.getState().setSelection({ nodes: ['orders'], edges: [] });
    store.getState().copySelection();
    store.getState().paste({ x: 0, y: 300 });
    expect(pasted()).toHaveLength(1);
    expect(pasted()[0]!.same).toBeUndefined();

    open();
    store.getState().setSelection({ nodes: ['orders'], edges: [] });
    store.getState().cutSelection();
    store.getState().undo();
    store.getState().paste({ x: 0, y: 300 });
    expect(pasted()[0]!.same).toBeUndefined();
    expect(top('orders').same).toBe('orders');
  });

  it('makes a copy pasted into another diagram a thing of its own, however often it is pasted', () => {
    store.getState().setSelection({ nodes: ['orders'], edges: [] });
    store.getState().copySelection();
    openAnother();
    store.getState().paste({ x: 0, y: 300 });
    store.getState().paste({ x: 600, y: 600 });
    // Two copies, neither a drawing of anything: they never become one thing between them.
    expect(pastedThere()).toHaveLength(2);
    expect(pastedThere().map((node) => node.same)).toEqual([undefined, undefined]);
    expect(pastedThere().map((node) => node.ownName)).toEqual([undefined, undefined]);
  });

  it('makes what was cut in one diagram a copy in another: a move is within one diagram', () => {
    store.getState().setSelection({ nodes: ['orders'], edges: [] });
    store.getState().cutSelection();
    openAnother();
    store.getState().paste({ x: 0, y: 300 });
    expect(pastedThere()).toHaveLength(1);
    expect(pastedThere()[0]!.same).toBeUndefined();
  });

  it('makes a fragment that arrives as text, from another tab or app, a copy', () => {
    const text = encodeClipboard(extractFragment(file(), ['orders']));
    // The drawing it was copied from is gone from this diagram by the time it is pasted.
    store.getState().setSelection({ nodes: ['orders'], edges: [] });
    store.getState().deleteSelection();
    expect(store.getState().applyExternalClipboardText(text)).toBe(true);
    store.getState().paste({ x: 0, y: 300 });
    expect(pasted()).toHaveLength(1);
    expect(pasted()[0]!.same).toBeUndefined();
  });
});

describe('the actions on a drawing', () => {
  it('draws a part again in the room on screen, founding the group, as one undo step', () => {
    store.getState().enterInside('shop');
    const id = store.getState().drawAgain('web', { x: 40.4, y: 80.6 });
    expect(id).not.toBeNull();
    const drawing = store.getState().document.nodes.find((node) => node.id === id)!;
    expect(drawing).toMatchObject({ text: 'Storefront', type: 'service', same: 'web', x: 40, y: 81 });
    expect(top('web').same).toBe('web');
    expect(store.getState().selection.nodes).toEqual([id]);
    expect(steps()).toBe(1);

    store.getState().undo();
    expect(top('web').same).toBeUndefined();
    expect(inShop('cart')).toBeDefined();
    expect(top('shop').inside!.nodes).toHaveLength(2);
  });

  it('draws into a view nothing has been drawn in yet', () => {
    store.getState().enterInside('web');
    const id = store.getState().drawAgain('shop', { x: 0, y: 0 });
    expect(id).not.toBeNull();
    expect(top('web').inside!.nodes.map((node) => node.same)).toEqual(['shop']);
  });

  it('places nothing where the thing already is, or inside itself', () => {
    expect(store.getState().drawAgain('orders', { x: 0, y: 200 })).toBeNull();
    store.getState().enterInside('shop');
    expect(store.getState().drawAgain('orders', { x: 0, y: 200 })).toBeNull();
    expect(store.getState().drawAgain('shop', { x: 0, y: 200 })).toBeNull();
    expect(steps()).toBe(0);
  });

  it('makes one drawing its own thing and leaves the rest a group', () => {
    open([
      part('orders', 'Orders', 0, { same: 'orders' }),
      part('shop', 'Shop', 300, { inside: room([part('second', 'Orders', 0, { same: 'orders' })]) }),
      part('depot', 'Depot', 600, { inside: room([part('third', 'Orders', 0, { same: 'orders' })]) }),
    ]);
    expect(store.getState().separateDrawing('orders')).toBe(true);
    expect(top('orders').same).toBeUndefined();
    const rest = [inShop('second').same, top('depot').inside!.nodes[0]!.same];
    expect(rest[0]).toBeDefined();
    expect(rest[0]).not.toBe('orders');
    expect(rest[1]).toBe(rest[0]);
    expect(steps()).toBe(1);

    // No longer following: a rename of the one stays with it.
    store.getState().updateNodeById('orders', { text: 'Returns' }, 'Rename');
    expect(inShop('second').text).toBe('Orders');
  });

  it('settles a difference one way or the other, and lets a drawing keep its own name', () => {
    open([
      part('orders', 'Orders', 0, { same: 'orders', technology: 'Java' }),
      part('shop', 'Shop', 300, { inside: room([part('second', 'Order service', 0, { same: 'orders', technology: 'Kotlin' })]) }),
    ]);
    expect(store.getState().applySharedEverywhere('second', ['technology'])).toBe(true);
    expect(top('orders')).toMatchObject({ technology: 'Kotlin', text: 'Orders' });

    expect(store.getState().keepNameHere('second')).toBe(true);
    expect(inShop('second').ownName).toBe(true);
    store.getState().updateNodeById('orders', { text: 'Order desk' }, 'Rename');
    expect(inShop('second').text).toBe('Order service');

    expect(store.getState().shareNameHere('second')).toBe(true);
    expect(inShop('second')).toMatchObject({ text: 'Order desk' });
    expect(inShop('second').ownName).toBeUndefined();

    store.getState().enterInside('shop');
    store.getState().updateNodeById('second', { text: 'Fulfilment' }, 'Rename');
    expect(top('orders').text).toBe('Fulfilment');
    store.getState().undo();
    store.getState().exitTo(0);
    expect(store.getState().applySharedEverywhere('orders', ['text', 'textOrigin'])).toBe(false);
  });
});

describe('stepping into a shape, as the store does it', () => {
  // Where "Look inside" leads for a part detailed in another drawing is the command's business
  // (`lookInsideFrom`). The store's own step is literal, so whatever walks a path one room at a
  // time (following a presenter, restoring where a session was) arrives where the path says.
  it('enters the shape it was asked to, even when the thing is detailed in another drawing', () => {
    store.getState().enterInside('shop');
    expect(store.getState().enterInside('orders-in-shop')).toBe(true);
    expect(store.getState().path).toEqual(['shop', 'orders-in-shop']);
    expect(store.getState().document.nodes).toEqual([]);
  });
});

describe('what the canvas reads of a drawing', () => {
  it('counts the other drawings, wherever the room on screen is, and nothing for a thing drawn once', () => {
    expect(drawingPeerCount(store.getState(), undefined)).toBe(0);
    expect(drawingPeerCount(store.getState(), 'orders')).toBe(1);
    expect(drawingPeerCount(store.getState(), 'nobody')).toBe(0);
    store.getState().enterInside('shop');
    expect(drawingPeerCount(store.getState(), 'orders')).toBe(1);
    // The last other drawing deleted: a group of one shows nothing.
    store.getState().setSelection({ nodes: ['orders-in-shop'], edges: [] });
    store.getState().deleteSelection();
    store.getState().exitTo(0);
    expect(drawingPeerCount(store.getState(), 'orders')).toBe(0);
  });

  it('names the views the others are in, and hands back the same reading while nothing it says changes', () => {
    const reading = drawingReading(store.getState(), 'orders', 'orders')!;
    expect(reading.places).toEqual([{ id: 'orders-in-shop', path: ['shop'], where: 'inside Shop' }]);
    expect(reading).toMatchObject({ differs: [], calledElsewhere: null, ownName: false });
    expect(drawingReading(store.getState(), 'web', undefined)).toBeNull();

    store.getState().commitPositions(new Map([['orders', { x: 500, y: 200 }]]));
    store.getState().commitPositions(new Map([['web', { x: 50, y: 200 }]]));
    expect(drawingReading(store.getState(), 'orders', 'orders')).toBe(reading);

    store.getState().enterInside('shop');
    expect(drawingReading(store.getState(), 'orders-in-shop', 'orders')!.places).toEqual([{ id: 'orders', path: [], where: 'at the top level' }]);
  });

  it('says what the drawings disagree on', () => {
    open([
      part('orders', 'Orders', 0, { same: 'orders', technology: 'Java', serviceKind: 'api' }),
      part('shop', 'Shop', 300, { inside: room([part('second', 'Order service', 0, { same: 'orders', technology: 'Kotlin' })]) }),
    ]);
    const reading = drawingReading(store.getState(), 'orders', 'orders')!;
    expect(reading.calledElsewhere).toBe('Order service');
    expect(reading.differs).toEqual(['technology', 'serviceKind']);
  });
});

describe('an action that writes a group itself is not settled a second time', () => {
  /** Three drawings of one thing that have come to disagree, as two people editing at once leave them. */
  const disagreeing = (extra: Partial<DraftNode> = {}) =>
    open([
      part('a', 'Mine', 0, { same: 'thing', technology: 'Go', ...extra }),
      part('one', 'One', 300, { inside: room([part('b', 'Alpha', 0, { same: 'thing', technology: 'Java' })]) }),
      part('two', 'Two', 600, { inside: room([part('c', 'Beta', 0, { same: 'thing', technology: 'Kotlin' })]) }),
    ]);
  const inside = (owner: string) => top(owner).inside!.nodes[0]!;

  it('takes the shared name here and leaves the drawing nobody touched as it was', () => {
    disagreeing({ ownName: true });
    expect(store.getState().shareNameHere('a')).toBe(true);
    expect(top('a')).toMatchObject({ text: 'Alpha' });
    expect(top('a').ownName).toBeUndefined();
    expect(inside('one').text).toBe('Alpha');
    expect(inside('two').text).toBe('Beta');
    expect(settle).not.toHaveBeenCalled();
  });

  it('writes only the fields named everywhere, and nothing else', () => {
    disagreeing();
    expect(store.getState().applySharedEverywhere('a', ['technology'])).toBe(true);
    expect([top('a'), inside('one'), inside('two')].map((node) => node.technology)).toEqual(['Go', 'Go', 'Go']);
    expect([top('a'), inside('one'), inside('two')].map((node) => node.text)).toEqual(['Mine', 'Alpha', 'Beta']);
    expect(settle).not.toHaveBeenCalled();
  });

  it('keeps a name here without touching the others', () => {
    disagreeing();
    expect(store.getState().keepNameHere('a')).toBe(true);
    expect([inside('one'), inside('two')].map((node) => [node.text, node.technology])).toEqual([['Alpha', 'Java'], ['Beta', 'Kotlin']]);
    expect(settle).not.toHaveBeenCalled();
  });

  it('replaces text in each drawing by what that drawing says', () => {
    disagreeing({ text: 'Gamma' });
    expect(store.getState().findAndReplace('a', 'A')).toBeGreaterThan(0);
    expect([top('a'), inside('one'), inside('two')].map((node) => node.text)).toEqual(['GAmmA', 'AlphA', 'BetA']);
    expect(settle).not.toHaveBeenCalled();
  });

  it('separates and draws again without settling the group it just wrote', () => {
    disagreeing();
    expect(store.getState().separateDrawing('a')).toBe(true);
    expect([inside('one'), inside('two')].map((node) => node.text)).toEqual(['Alpha', 'Beta']);
    store.getState().enterInside('a');
    expect(store.getState().drawAgain('one', { x: 0, y: 0 })).not.toBeNull();
    expect(settle).not.toHaveBeenCalled();
  });

  it('asks nothing of a whole-file edit that touches no shared part, and settles one that does', () => {
    open();
    const renamed = (id: string, to: string) => (whole: DraftDocument): DraftDocument => ({
      ...whole,
      nodes: whole.nodes.map((node) => (node.id === 'shop' ? { ...node, inside: { ...node.inside!, nodes: node.inside!.nodes.map((inner) => (inner.id === id ? { ...inner, text: to } : inner)) } } : node)),
    });
    expect(store.getState().applyToFile('Rename', renamed('cart', 'Basket'))).toBe(true);
    expect(settle).not.toHaveBeenCalled();
    expect(index).not.toHaveBeenCalled();

    expect(store.getState().applyToFile('Rename', renamed('orders-in-shop', 'Order desk'))).toBe(true);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(top('orders').text).toBe('Order desk');
  });
});

describe('a diagram that takes no edits takes none of these either', () => {
  const locks: [string, () => void][] = [
    ['the history lens is open', () => useUiStore.setState({ historyLens: true })],
    ['a flow is being traced', () => useUiStore.setState({ flowTrace: { flowId: 'f', steps: [] } as never })],
    ['it was opened read-only from a link', () => useUiStore.setState({ readOnly: { sharedTitle: 'Online store' } })],
  ];

  it.each(locks)('refuses every action on a drawing while %s', (_name, lock) => {
    // In the other view first: moving between views ends a trace, as it should.
    store.getState().enterInside('shop');
    lock();
    expect(store.getState().drawAgain('web', { x: 0, y: 200 })).toBeNull();
    expect(store.getState().separateDrawing('orders-in-shop')).toBe(false);
    expect(store.getState().applySharedEverywhere('orders-in-shop')).toBe(false);
    expect(store.getState().keepNameHere('orders-in-shop')).toBe(false);
    expect(store.getState().shareNameHere('orders-in-shop')).toBe(false);
    expect(steps()).toBe(0);
    expect(top('web').same).toBeUndefined();
    expect(inShop('orders-in-shop').same).toBe('orders');
    expect(top('shop').inside!.nodes).toHaveLength(2);
  });

  it.each(locks)('places no linked Junction while %s', (_name, lock) => {
    const junction = store.getState().addNode({ type: 'ellipse', x: 0, y: 600, text: 'A' });
    const before = steps();
    lock();
    expect(store.getState().addJunctionCounterpart(junction.id, { x: 300, y: 600 })).toBeNull();
    expect(steps()).toBe(before);
    expect(store.getState().document.nodes.filter((node) => node.type === 'ellipse')).toHaveLength(1);
  });

  it.each([
    ['the history lens opens', () => useUiStore.getState().setHistoryLens(true)],
    ['a flow trace starts', () => useUiStore.getState().setFlowTrace({ flowId: 'f', steps: [] } as never)],
    ['the diagram becomes read-only', () => useUiStore.getState().setReadOnly({ sharedTitle: 'Online store' })],
    ['presenting starts', () => store.getState().setMode('present')],
    ['another diagram is opened', () => store.getState().setDocument(createDocument('Another'))],
  ])('puts down what is in hand when %s', (_name, change) => {
    useUiStore.getState().setJunctionPlacing({ sourceId: 'web', part: true });
    change();
    expect(useUiStore.getState().junctionPlacing).toBeNull();
    useUiStore.setState({ historyLens: false, flowTrace: null, readOnly: null });
    store.setState({ mode: 'edit' });
  });

  it('puts it down when an undo takes its source away, and keeps it through one that does not', () => {
    const added = store.getState().addNode({ type: 'service', x: 900, y: 0, text: 'Stock' });
    store.getState().updateNodeById('web', { technology: 'React' }, 'Set technology');
    useUiStore.getState().setJunctionPlacing({ sourceId: added.id, part: true });
    store.getState().undo();
    expect(useUiStore.getState().junctionPlacing).toEqual({ sourceId: added.id, part: true });
    store.getState().undo();
    expect(useUiStore.getState().junctionPlacing).toBeNull();
    store.getState().redo();
    useUiStore.getState().setJunctionPlacing({ sourceId: added.id, part: true });
    store.getState().redo();
    expect(useUiStore.getState().junctionPlacing).not.toBeNull();
  });
});

describe('a gesture given up inside a room', () => {
  it('puts back the drawings it reached in other rooms, not only the room on screen', () => {
    store.getState().enterInside('shop');
    store.getState().beginInteraction('Edit');
    store.getState().updateNodeById('orders-in-shop', { text: 'Order desk' });
    expect(top('orders').text).toBe('Order desk');
    store.getState().abandonInteraction();
    expect(store.getState().document.nodes.find((node) => node.id === 'orders-in-shop')!.text).toBe('Orders');
    expect(top('orders').text).toBe('Orders');
    expect(steps()).toBe(0);
  });
});

describe('a sequence in another room that stands for a renamed part', () => {
  it('is given room for the new name in the same step', () => {
    const drawing = part('orders-in-shop', 'Orders', 0, { same: 'orders' });
    const cart = part('cart', 'Cart', 300);
    const sequence: DraftNode = {
      ...createNode({ id: 'seq', type: 'sequence', x: 0, y: 400 }),
      sequence: { participants: [participantFromNode(drawing as never, 'sp_orders'), participantFromNode(cart as never, 'sp_cart')], items: [] },
    };
    open([part('orders', 'Orders', 0, { same: 'orders' }), part('shop', 'Shop', 600, { inside: room([drawing, cart, sequence]) })]);
    const before = top('shop').inside!.nodes.find((node) => node.id === 'seq')!;

    store.getState().updateNodeById('orders', { text: 'Order intake, validation and fulfilment scheduling for every sales channel' }, 'Rename');
    const after = top('shop').inside!.nodes.find((node) => node.id === 'seq')!;
    expect(after.sequence!.participants[0]!.name).toBe('Order intake, validation and fulfilment scheduling for every sales channel');
    const needed = naturalSequenceSizeFor(after, sizingContext());
    // The test bites only if the new name asks for more room than the sequence had.
    expect(needed.width * needed.height).toBeGreaterThan(before.width * before.height);
    expect(after.width).toBeGreaterThanOrEqual(needed.width);
    expect(after.height).toBeGreaterThanOrEqual(needed.height);
    expect(steps()).toBe(1);
  });
});

describe('deleting the drawing that holds what is inside a thing', () => {
  const home = () =>
    open([
      part('web', 'Storefront', 0),
      part('orders', 'Orders', 300, { same: 'orders', inside: room([part('handler', 'Handler', 0), part('repo', 'Repository', 300)]) }),
      part('shop', 'Shop', 600, { inside: room([part('orders-in-shop', 'Orders', 0, { same: 'orders' }), part('cart', 'Cart', 300)]) }),
    ]);

  it('hands the inside to the drawing that remains, says where it went, and undoes as one step', () => {
    home();
    const notify = vi.spyOn(useUiStore.getState(), 'notify');
    store.getState().setSelection({ nodes: ['orders'], edges: [] });
    store.getState().deleteSelection();
    expect(file().nodes.map((node) => node.id)).toEqual(['web', 'shop']);
    expect(inShop('orders-in-shop').inside!.nodes.map((node) => node.id)).toEqual(['handler', 'repo']);
    expect(notify).toHaveBeenCalledWith('What was inside Orders is now with its drawing inside Shop.');
    expect(steps()).toBe(1);

    store.getState().undo();
    expect(top('orders').inside!.nodes.map((node) => node.id)).toEqual(['handler', 'repo']);
    expect(inShop('orders-in-shop').inside).toBeUndefined();
    store.getState().redo();
    expect(inShop('orders-in-shop').inside!.nodes.map((node) => node.id)).toEqual(['handler', 'repo']);
    notify.mockRestore();
  });

  it('hands it over from inside a room too, to a drawing in another', () => {
    open([
      part('orders', 'Orders', 300, { same: 'orders' }),
      part('shop', 'Shop', 600, { inside: room([part('orders-in-shop', 'Orders', 0, { same: 'orders', inside: room([part('handler', 'Handler', 0)]) }), part('cart', 'Cart', 300)]) }),
    ]);
    store.getState().enterInside('shop');
    store.getState().setSelection({ nodes: ['orders-in-shop'], edges: [] });
    store.getState().deleteSelection();
    expect(store.getState().path).toEqual(['shop']);
    expect(top('orders').inside!.nodes.map((node) => node.id)).toEqual(['handler']);
    store.getState().undo();
    expect(top('orders').inside).toBeUndefined();
    expect(inShop('orders-in-shop').inside!.nodes.map((node) => node.id)).toEqual(['handler']);
  });

  it('deletes as ever when nothing is left to hold it, and leaves a cut to take its inside along', () => {
    home();
    store.getState().setSelection({ nodes: ['orders'], edges: [] });
    store.getState().cutSelection();
    expect(inShop('orders-in-shop').inside).toBeUndefined();
    store.getState().undo();

    store.getState().enterInside('shop');
    store.getState().setSelection({ nodes: ['orders-in-shop'], edges: [] });
    store.getState().deleteSelection();
    store.getState().exitTo(0);
    store.getState().setSelection({ nodes: ['orders'], edges: [] });
    store.getState().deleteSelection();
    expect(file().nodes.map((node) => node.id)).toEqual(['web', 'shop']);
    expect(top('shop').inside!.nodes.map((node) => node.id)).toEqual(['cart']);
  });
});

describe('two readers of what the drawings say', () => {
  it('each get the same object back while nothing it says changes', () => {
    const first = drawingReading(store.getState(), 'orders', 'orders');
    store.getState().enterInside('shop');
    const inRoom = store.getState();
    const second = drawingReading(inRoom, 'orders-in-shop', 'orders');
    store.getState().exitTo(0);
    // Asked turn and turn about, as two mounted popovers would: neither is rebuilt for the other.
    expect(drawingReading(store.getState(), 'orders', 'orders')).toBe(first);
    expect(drawingReading(inRoom, 'orders-in-shop', 'orders')).toBe(second);
    expect(drawingReading(store.getState(), 'orders', 'orders')).toBe(first);
  });
});
