import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument, createNode } from '../../src/document/factory';
import type { DraftDocument, DraftNode } from '../../src/document/types';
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
  const pasted = () => store.getState().document.nodes.filter((node) => !['web', 'orders', 'shop', 'orders-in-shop', 'cart'].includes(node.id));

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

describe('looking inside a part drawn again', () => {
  it('goes to the drawing that holds its detail, instead of starting a second inside', () => {
    store.getState().enterInside('shop');
    expect(store.getState().enterInside('orders-in-shop')).toBe(true);
    expect(store.getState().path).toEqual(['orders']);
    expect(store.getState().document.nodes.map((node) => node.id)).toEqual(['handler']);
    expect(top('shop').inside!.nodes.find((node) => node.id === 'orders-in-shop')!.inside).toBeUndefined();
  });

  it('steps into its own inside as ever when no drawing is detailed', () => {
    open([part('orders', 'Orders', 0, { same: 'orders' }), part('shop', 'Shop', 300, { inside: room([part('second', 'Orders', 0, { same: 'orders' })]) })]);
    expect(store.getState().enterInside('orders')).toBe(true);
    expect(store.getState().path).toEqual(['orders']);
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
