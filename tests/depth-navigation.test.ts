import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fitCamera } from '../src/canvas/depthCamera';
import { headingTo, provideCamera, settle } from '../src/canvas/liveCamera';
import { backOut, lookBeside, lookInside, navigateToElement, navigateToRoom, shapeLeft } from '../src/commands/depthNavigation';
import { hasTelling } from '../src/commands/telling';
import { forgetTrail } from '../src/commands/travel';
import { stepTrail, trailCommands, trailState } from '../src/commands/travel';
import { jumpCamera, jumpCommands } from '../src/commands/search';
import { landOn } from '../src/commands/landing';
import type { CommandContext } from '../src/commands/types';
import { EMPTY_PLACES, holdsJump, travel } from '../src/depth/history';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { createFlow } from '../src/document/flow';
import type { DraftFlow, DraftNode, DraftViewport } from '../src/document/types';
import { __resetInteraction, fileOf, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { stubContext } from './commandStubs';

/**
 * Moving between rooms, as one history and one camera move: what stepping into a shape, stepping
 * out, and going to a room or an element elsewhere write on the history (`depth/history.ts`), what
 * landing they ask the room change for (`uiStore.arrival`), and what becomes of a presentation
 * along the way. The canvas that lands a room is not here: `tests/depth-camera.test.ts` holds the
 * guard it applies, and the browser journeys the rest.
 */

const store = useEditorStore;
type Inside = NonNullable<DraftNode['inside']>;
const room = (nodes: DraftNode[], extra: Partial<Inside> = {}): Inside => ({ nodes, edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 }, ...extra });
const part = (id: string, text: string, x: number, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type: 'service', x, y: 0, text }), ...extra });

const VIEW = { width: 1440, height: 900 };
/** Somewhere a person might have panned to, with Shop on screen. */
const AT_TOP: DraftViewport = { x: 120, y: 240, zoom: 0.9 };
const IN_SHOP: DraftViewport = { x: -40, y: 60, zoom: 1.1 };
const IN_ORDERS: DraftViewport = { x: 15, y: 25, zoom: 1.3 };

const told: DraftFlow = { ...createFlow({ title: 'Checkout' }), steps: [{ id: 's1', edgeId: 'web>shop' }, { id: 's2', edgeId: 'shop>billing' }] };
const toldInShop: DraftFlow = { ...createFlow({ title: 'Inside the shop' }), steps: [{ id: 'i1', edgeId: 'orders>cart' }] };

/**
 * An online store, three levels deep: Shop holds Orders and Cart, Orders holds a Handler, and the
 * Handler a Validator. Billing has an inside of its own.
 */
function open(): void {
  __resetInteraction();
  const handler = part('handler', 'Handler', 0, { inside: room([part('validator', 'Validator', 0)]) });
  const orders = part('orders', 'Orders', 0, { inside: room([handler, part('queue', 'Queue', 300)]) });
  const shop = part('shop', 'Shop', 300, {
    inside: room([orders, part('cart', 'Cart', 300)], { edges: [createEdge({ id: 'orders>cart', source: 'orders', target: 'cart' })], flows: [toldInShop] }),
  });
  const nodes = [part('web', 'Storefront', 0), shop, part('billing', 'Billing', 600, { inside: room([part('ledger', 'Ledger', 0)]) })];
  const edges = [createEdge({ id: 'web>shop', source: 'web', target: 'shop' }), createEdge({ id: 'shop>billing', source: 'shop', target: 'billing' })];
  store.setState({
    document: { ...createDocument('Online store'), nodes, edges, flows: [told] },
    path: [],
    outer: null,
    liveViewport: null,
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    clipboard: null,
    revision: 0,
    mode: 'edit',
    flowPlayback: { active: false, flowId: null, step: 0 },
    focus: { active: false, nodeIds: [], edgeIds: [] },
    selectedFlowId: null,
  });
  useUiStore.setState({ readOnly: null, flowTrace: null, places: EMPTY_PLACES, arrival: null, depthTransition: null, jumpFlashId: null, contextMenu: null, armed: null, pencil: null, toasts: [] });
}

/** The canvas's camera, as the commands that hold no context ask for it (`canvas/liveCamera.ts`). */
let at: DraftViewport = AT_TOP;
let view = VIEW;
let withdraw: () => void = () => {};
/** A person's own pan or zoom: the camera is where they put it, whatever the app had under way. */
const place = (camera: DraftViewport) => {
  settle();
  at = camera;
};

/** A context whose camera is the same one, for the commands that are handed a context. */
function camera() {
  const setViewport = vi.fn(async (viewport: DraftViewport) => {
    at = viewport;
    return true;
  });
  const ctx = (): CommandContext => {
    const base = stubContext();
    return { ...base, camera: { ...base.camera, setViewport, getViewport: () => at, viewWidth: view.width, viewHeight: view.height } };
  };
  return { ctx, setViewport };
}

const places = () => useUiStore.getState().places;
const arrival = () => useUiStore.getState().arrival;
const stops = () => places().stops.map((stop) => [stop.kind, stop.path.join('/'), stop.label]);
/** What the canvas does on landing a room: takes the landing asked for. Here, only its camera. */
const land = () => {
  const asked = arrival();
  useUiStore.getState().setArrival(null);
  if (asked) place(asked.camera);
  else place(fitCamera(store.getState().document.nodes, view) ?? store.getState().document.viewport);
};

beforeEach(() => {
  open();
  settle();
  at = AT_TOP;
  view = VIEW;
  withdraw = provideCamera(() => ({ camera: at, view }));
});
afterEach(() => {
  withdraw();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('stepping into a shape and back out', () => {
  it('writes each move on the history once, as rooms, and asks for no controls', async () => {
    await lookInside('shop');
    expect(store.getState().path).toEqual(['shop']);
    expect(stops()).toEqual([
      ['room', '', 'the top level'],
      ['room', 'shop', 'inside Shop'],
    ]);
    // The view left is the one the canvas really had, not the last one a drag happened to store.
    expect(places().stops[0]!.camera).toEqual(AT_TOP);
    // Stepping in lands on Fit to view, as it always has: nothing is asked for.
    expect(arrival()).toBeNull();
    expect(places().stops[1]!.camera).toEqual(fitCamera(store.getState().document.nodes, VIEW));

    land();
    await backOut();
    expect(stops()).toEqual([
      ['room', '', 'the top level'],
      ['room', 'shop', 'inside Shop'],
      ['room', '', 'the top level'],
    ]);
    const { documentId } = places();
    expect(holdsJump(places(), documentId!)).toBe(false);
    // Back and Forward still work for anyone who asks, with or without the bar.
    expect(trailCommands(camera().ctx()).map((command) => command.id)).toEqual(['junction-back']);
  });

  it('comes back out to the view the room was left with, when it still shows the shape', async () => {
    await lookInside('shop');
    land();
    place(IN_SHOP);
    await backOut();
    expect(store.getState().path).toEqual([]);
    expect(arrival()).toEqual({ path: [], camera: AT_TOP, show: 'shop' });
    expect(places().stops.at(-1)!.camera).toEqual(AT_TOP);
    // The shape come out of is left selected, so ⌘↓ goes straight back in.
    expect(store.getState().selection.nodes).toEqual(['shop']);
    // …and the room just left is remembered as it was, for the way forward.
    expect(places().stops.at(-2)).toMatchObject({ path: ['shop'], camera: IN_SHOP });
  });

  it('lands on Fit to view instead when that view no longer shows the shape come out of', async () => {
    // Entered from the Depth plates with Shop panned off screen.
    place({ x: 9000, y: 9000, zoom: 1 });
    await lookInside('shop');
    land();
    await backOut();
    // The landing is still asked for; whoever lands the room refuses it (`landingCamera`), and the
    // history says where that puts the camera.
    expect(arrival()).toMatchObject({ path: [], show: 'shop' });
    expect(places().stops.at(-1)!.camera).toEqual(fitCamera(store.getState().document.nodes, VIEW));
  });

  it('judges the view against the window as it is on return', async () => {
    view = { width: 2400, height: 900 };
    // Shop sits near the right edge of a wide window.
    const wide = { x: 1700, y: 300, zoom: 1 };
    place(wide);
    await lookInside('shop');
    land();
    view = VIEW;
    await backOut();
    expect(places().stops.at(-1)!.camera).toEqual(fitCamera(store.getState().document.nodes, VIEW));
  });

  it('three levels deep and back restores each room as it was left', async () => {
    await lookInside('shop');
    land();
    place(IN_SHOP);
    await lookInside('orders');
    land();
    place(IN_ORDERS);
    await lookInside('handler');
    land();
    expect(store.getState().path).toEqual(['shop', 'orders', 'handler']);

    await backOut();
    expect(arrival()).toEqual({ path: ['shop', 'orders'], camera: IN_ORDERS, show: 'handler' });
    land();
    await backOut();
    expect(arrival()).toEqual({ path: ['shop'], camera: IN_SHOP, show: 'orders' });
    land();
    await backOut();
    expect(arrival()).toEqual({ path: [], camera: AT_TOP, show: 'shop' });
    expect(places().stops).toHaveLength(7);
    expect(places().stops.every((stop) => stop.kind === 'room')).toBe(true);
  });

  it('a plate that climbs several rooms at once restores the room it lands in', async () => {
    await lookInside('shop');
    land();
    await lookInside('orders');
    land();
    await backOut(0);
    expect(store.getState().path).toEqual([]);
    expect(arrival()).toEqual({ path: [], camera: AT_TOP, show: 'shop' });
    expect(stops().at(-1)).toEqual(['room', '', 'the top level']);
  });

  it('keeps two shapes with an inside apart: each way out restores the view its own way in left', async () => {
    await lookInside('shop');
    land();
    await backOut();
    land();
    const beside = { x: -200, y: 200, zoom: 1 };
    place(beside);
    await lookInside('billing');
    land();
    await backOut();
    // Billing was entered from this view, which is also the last one the top level was left with.
    expect(arrival()).toEqual({ path: [], camera: beside, show: 'billing' });
  });

  it('survives being pressed again and again: every move is recorded once, and the list stays bounded', async () => {
    for (let round = 0; round < 40; round += 1) {
      await lookInside('shop');
      await backOut();
    }
    expect(store.getState().path).toEqual([]);
    expect(places().stops).toHaveLength(50);
    expect(places().index).toBe(49);
    expect(holdsJump(places(), places().documentId!)).toBe(false);
  });

  it('records nothing, and leaves no landing behind, for a move that was refused', async () => {
    store.getState().beginInteraction('Move');
    await lookInside('shop');
    expect(store.getState().path).toEqual([]);
    expect(places().stops).toEqual([]);
    expect(arrival()).toBeNull();
    __resetInteraction();
    await lookInside('shop');
    land();
    store.getState().beginInteraction('Move');
    await backOut();
    expect(store.getState().path).toEqual(['shop']);
    expect(places().stops).toHaveLength(2);
    expect(arrival()).toBeNull();
  });

  it('plays no flight for a viewer who asked for less motion, and ends in the same place', async () => {
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: query.includes('reduce'), media: query })));
    await lookInside('shop');
    land();
    await backOut();
    expect(useUiStore.getState().depthTransition).toBeNull();
    expect(arrival()).toEqual({ path: [], camera: AT_TOP, show: 'shop' });
    expect(places().stops).toHaveLength(3);
  });

  it('is navigation: the document, its undo history and its revision never change', async () => {
    const before = store.getState();
    await lookInside('shop');
    await backOut();
    expect(fileOf(store.getState())).toBe(fileOf(before));
    expect(store.getState().history).toBe(before.history);
    expect(store.getState().revision).toBe(before.revision);
  });
});

describe('going to a room or an element elsewhere', () => {
  it('is one place on the history however many rooms it passes through', async () => {
    await lookInside('shop');
    land();
    await lookInside('orders');
    land();
    place(IN_ORDERS);
    const before = places().stops.length;
    expect(await navigateToRoom(['billing'])).toBe(true);
    expect(store.getState().path).toEqual(['billing']);
    // Out two rooms and in one: one journey, where you were and where you arrive.
    expect(places().stops).toHaveLength(before + 1);
    expect(stops().slice(-2)).toEqual([
      ['jump', 'shop/orders', 'Where you were'],
      ['jump', 'billing', 'inside Billing'],
    ]);
    expect(places().stops.at(-2)!.camera).toEqual(IN_ORDERS);
    expect(holdsJump(places(), places().documentId!)).toBe(true);
  });

  it('hands the room change its landing, for the last room only', async () => {
    const landing = { x: 300, y: 200, zoom: 1 };
    await lookInside('shop');
    land();
    expect(await navigateToRoom(['billing'], { landing })).toBe(true);
    expect(arrival()).toEqual({ path: ['billing'], camera: landing });
    expect(places().stops.at(-1)!.camera).toEqual(landing);
  });

  it('goes nowhere and records nothing when already there', async () => {
    expect(await navigateToRoom([])).toBe(true);
    expect(places().stops).toEqual([]);
    expect(arrival()).toBeNull();
  });

  it('leaves the history to a caller that writes the whole journey itself', async () => {
    expect(await navigateToRoom(['shop', 'orders'], { unrecorded: true })).toBe(true);
    expect(places().stops).toEqual([]);
  });

  it('leaves no landing behind when the way there is refused', async () => {
    store.getState().beginInteraction('Move');
    expect(await navigateToRoom(['billing'], { landing: { x: 1, y: 2, zoom: 1 } })).toBe(false);
    expect(arrival()).toBeNull();
    expect(places().stops).toEqual([]);
  });

  it('to an element in another room lands once, on the element, and comes back to the exact view', async () => {
    const { ctx, setViewport } = camera();
    await navigateToElement({ kind: 'node', id: 'validator', path: ['shop', 'orders', 'handler'] }, ctx);
    expect(store.getState().path).toEqual(['shop', 'orders', 'handler']);
    // The room change lands on the element: nothing flies there after it.
    expect(setViewport).not.toHaveBeenCalled();
    const framed = jumpCamera(store.getState().document.nodes[0]!, VIEW)!;
    expect(arrival()).toEqual({ path: ['shop', 'orders', 'handler'], camera: framed });
    expect(store.getState().selection.nodes).toEqual(['validator']);
    expect(useUiStore.getState().jumpFlashId).toBe('validator');
    expect(stops()).toEqual([
      ['jump', '', 'Where you were'],
      ['jump', 'shop/orders/handler', 'Validator · inside Handler'],
    ]);
    expect(places().stops[1]!.focusId).toBe('validator');

    land();
    expect(await stepTrail(ctx(), -1)).toBe(true);
    expect(store.getState().path).toEqual([]);
    expect(setViewport).not.toHaveBeenCalled();
    expect(arrival()).toEqual({ path: [], camera: AT_TOP });
  });

  it('to a connector in another room frames what it runs between', async () => {
    const { ctx, setViewport } = camera();
    await navigateToElement({ kind: 'edge', id: 'orders>cart', path: ['shop'] }, ctx);
    expect(setViewport).not.toHaveBeenCalled();
    expect(store.getState().selection.edges).toEqual(['orders>cart']);
    expect(arrival()!.path).toEqual(['shop']);
    // A connector is not a shape the history can point out again.
    expect(places().stops[1]).toMatchObject({ kind: 'jump', label: 'Orders → Cart · inside Shop' });
    expect(places().stops[1]!.focusId).toBeUndefined();
  });

  it('to an element in the room on screen moves the camera as it always did, and leaves no place', async () => {
    const { ctx, setViewport } = camera();
    await navigateToElement({ kind: 'node', id: 'billing', path: [] }, ctx);
    expect(setViewport).toHaveBeenCalledTimes(1);
    expect(arrival()).toBeNull();
    expect(places().stops).toEqual([]);
  });

  it('a search row in another view lands once and is one place to come back from', async () => {
    const { ctx, setViewport } = camera();
    const rows = jumpCommands(store.getState().document, { file: fileOf(store.getState()), path: [] });
    const row = rows.find((candidate) => candidate.id === 'jump-node:cart')!;
    expect(row.hint).toBe('Service · inside Shop');
    row.run(ctx());
    await vi.waitFor(() => expect(store.getState().path).toEqual(['shop']));
    await vi.waitFor(() => expect(store.getState().selection.nodes).toEqual(['cart']));
    expect(setViewport).not.toHaveBeenCalled();
    const cart = store.getState().document.nodes.find((node) => node.id === 'cart')!;
    expect(arrival()).toEqual({ path: ['shop'], camera: jumpCamera(cart, VIEW) });
    expect(stops()).toEqual([
      ['jump', '', 'Where you were'],
      ['jump', 'shop', 'Cart · inside Shop'],
    ]);
  });

  it('a flow in another view is framed whole on arrival', async () => {
    const { ctx, setViewport } = camera();
    const rows = jumpCommands(store.getState().document, { file: fileOf(store.getState()), path: [] });
    rows.find((candidate) => candidate.id === `jump-flow:${toldInShop.id}`)!.run(ctx());
    await vi.waitFor(() => expect(store.getState().selectedFlowId).toBe(toldInShop.id));
    expect(setViewport).not.toHaveBeenCalled();
    expect(arrival()!.path).toEqual(['shop']);
    expect(stops().at(-1)).toEqual(['jump', 'shop', 'Inside the shop · inside Shop']);
  });
});

describe('landing on a library search result', () => {
  it('opens a flow it names in the Flows panel, in its own room, and never plays it', async () => {
    const { ctx } = camera();
    useUiStore.setState({ flowPanelOpen: false });
    await landOn({ elementId: toldInShop.id, room: ['shop'] }, ctx);
    await vi.waitFor(() => expect(store.getState().selectedFlowId).toBe(toldInShop.id));
    expect(store.getState().path).toEqual(['shop']);
    expect(useUiStore.getState().flowPanelOpen).toBe(true);
    expect(store.getState().flowPlayback.active).toBe(false);
    // Found where the result said: nothing to say about a missing shape.
    expect(useUiStore.getState().toasts).toEqual([]);
  });

  it('still says when what it named is gone, on its room', async () => {
    const { ctx } = camera();
    await landOn({ elementId: 'nothing-here', room: ['shop'] }, ctx);
    await vi.waitFor(() => expect(store.getState().path).toEqual(['shop']));
    expect(useUiStore.getState().toasts.map((toast) => toast.message)).toEqual(['That shape isn’t in this diagram any more.']);
  });
});

describe('back and forward through rooms', () => {
  it('goes back into a room left by ⌘↑, to the view it was left with, in one move', async () => {
    const { ctx, setViewport } = camera();
    await lookInside('shop');
    land();
    place(IN_SHOP);
    await backOut();
    land();
    expect(trailState(ctx()).back?.label).toBe('inside Shop');
    expect(await stepTrail(ctx(), -1)).toBe(true);
    expect(store.getState().path).toEqual(['shop']);
    expect(setViewport).not.toHaveBeenCalled();
    expect(arrival()).toEqual({ path: ['shop'], camera: IN_SHOP });
    land();
    expect(await stepTrail(ctx(), 1)).toBe(true);
    expect(store.getState().path).toEqual([]);
    expect(arrival()).toEqual({ path: [], camera: AT_TOP });
  });

  it('pressed while a room change is still being flown, ends that flight before moving the camera', async () => {
    const { ctx, setViewport } = camera();
    await lookInside('shop');
    land();
    // Two places in this room, so Back is a move within it.
    const here = { path: ['shop'], camera: IN_SHOP, kind: 'jump' as const, label: 'Orders' };
    const further = { x: IN_SHOP.x - 600, y: IN_SHOP.y, zoom: IN_SHOP.zoom };
    useUiStore.getState().setPlaces(travel(places(), places().documentId!, here, { ...here, camera: further, label: 'Cart' }));
    place(further);
    useUiStore.getState().setDepthTransition({ id: 1, direction: 'in', nodeId: 'shop', from: null });
    expect(await stepTrail(ctx(), -1)).toBe(true);
    expect(useUiStore.getState().depthTransition).toBeNull();
    expect(setViewport).toHaveBeenCalledTimes(1);
    expect(setViewport.mock.calls[0]![0]).toEqual(IN_SHOP);
    expect(arrival()).toBeNull();
  });

  /** Removes or moves Cart, inside Shop, while the top level is on screen. */
  const changeCart = (change: (cart: DraftNode) => DraftNode | null) => {
    const file = fileOf(store.getState());
    const nodes = file.nodes.map((node) =>
      node.id === 'shop' ? { ...node, inside: { ...node.inside!, nodes: node.inside!.nodes.flatMap((inner) => (inner.id === 'cart' ? (change(inner) ?? []) : inner)), edges: [] } } : node,
    );
    store.setState({ document: { ...file, nodes } });
  };

  it('skips a place whose shape has been deleted since, and says so', async () => {
    const { ctx } = camera();
    await navigateToElement({ kind: 'node', id: 'cart', path: ['shop'] }, ctx);
    land();
    expect(await stepTrail(ctx(), -1)).toBe(true);
    land();
    changeCart(() => null);
    expect(await stepTrail(ctx(), 1)).toBe(false);
    expect(store.getState().path).toEqual([]);
    expect(places().stops.map((stop) => stop.label)).toEqual(['Where you were']);
    expect(trailState(ctx()).forward).toBeUndefined();
    expect(useUiStore.getState().toasts.some((toast) => /no longer there/.test(toast.message))).toBe(true);
  });

  it('goes to where a shape is now when it has moved out of the view it was left in', async () => {
    const { ctx } = camera();
    await navigateToElement({ kind: 'node', id: 'cart', path: ['shop'] }, ctx);
    land();
    const kept = at;
    expect(await stepTrail(ctx(), -1)).toBe(true);
    land();
    changeCart((cart) => ({ ...cart, x: 40_000, y: 9000 }));
    expect(await stepTrail(ctx(), 1)).toBe(true);
    const asked = arrival()!;
    expect(asked.camera).not.toEqual(kept);
    // Cart is on screen in the view asked for.
    const x = 40_000 * asked.camera.zoom + asked.camera.x;
    const y = 9000 * asked.camera.zoom + asked.camera.y;
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(VIEW.width);
    expect(y).toBeGreaterThan(0);
    expect(y).toBeLessThan(VIEW.height);
  });

  it('returns to the exact view when the shape is still in it, however it has moved', async () => {
    const { ctx } = camera();
    await navigateToElement({ kind: 'node', id: 'cart', path: ['shop'] }, ctx);
    land();
    const kept = at;
    expect(await stepTrail(ctx(), -1)).toBe(true);
    land();
    changeCart((cart) => ({ ...cart, x: cart.x + 40 }));
    expect(await stepTrail(ctx(), 1)).toBe(true);
    expect(arrival()).toEqual({ path: ['shop'], camera: kept });
  });
});

describe('presenting survives looking inside', () => {
  function presenting(step = 2) {
    store.getState().setMode('present');
    store.getState().setFlowPlayback({ active: true, flowId: told.id, step });
    store.getState().setSelectedFlowId(told.id);
    useUiStore.getState().setPresentation({ framing: 'manual', narrative: 'top-right', focus: { x: 1, y: 2, width: 3, height: 4 } });
  }

  it('puts the telling down on the way in and picks it up at the same step on the way out', async () => {
    presenting();
    await lookInside('shop');
    // The room is shown, still presenting, with nothing of the flow there to tell.
    expect(store.getState().path).toEqual(['shop']);
    expect(store.getState().mode).toBe('present');
    expect(store.getState().flowPlayback.active).toBe(false);

    land();
    await backOut();
    expect(store.getState().mode).toBe('present');
    expect(store.getState().flowPlayback).toMatchObject({ active: true, flowId: told.id, step: 2 });
    expect(store.getState().selectedFlowId).toBe(told.id);
    // In the frame it was being told in, whoever had the camera, and with its caption where it sat.
    expect(arrival()).toEqual({ path: [], camera: AT_TOP });
    expect(useUiStore.getState().presentation).toMatchObject({ framing: 'manual', narrative: 'top-right', focus: { x: 1, y: 2, width: 3, height: 4 } });
    // No selection ring while presenting.
    expect(store.getState().selection.nodes).toEqual([]);
  });

  it('carries on from a Depth plate that climbs straight back to where it was told', async () => {
    presenting(1);
    await lookInside('shop');
    await lookInside('orders');
    await backOut(0);
    expect(store.getState().flowPlayback).toMatchObject({ active: true, flowId: told.id, step: 1 });
  });

  it('picks up a telling left inside a shape when the shape is stepped into again', async () => {
    await lookInside('shop');
    land();
    place(IN_SHOP);
    store.getState().setMode('present');
    store.getState().setFlowPlayback({ active: true, flowId: toldInShop.id, step: 1 });
    await backOut();
    expect(store.getState().flowPlayback.active).toBe(false);
    land();
    await lookInside('shop');
    expect(store.getState().flowPlayback).toMatchObject({ active: true, flowId: toldInShop.id, step: 1 });
    // In the view it was being told in, not Fit to view.
    expect(arrival()).toEqual({ path: ['shop'], camera: IN_SHOP });
  });

  it('comes back by the history just the same', async () => {
    const { ctx } = camera();
    presenting();
    await lookInside('shop');
    expect(await stepTrail(ctx(), -1)).toBe(true);
    expect(store.getState().flowPlayback).toMatchObject({ active: true, flowId: told.id, step: 2 });
  });

  it('knows the shape just come out of, so ⌘↓ can go straight back in with nothing selected', async () => {
    expect(shapeLeft()).toBeUndefined();
    presenting();
    await lookInside('shop');
    expect(shapeLeft()).toBeUndefined();
    await backOut();
    // Nothing is selected while presenting; the history says which shape it was.
    expect(store.getState().selection.nodes).toEqual([]);
    expect(shapeLeft()).toBe('shop');
    await lookInside(shapeLeft()!);
    expect(store.getState().path).toEqual(['shop']);
    // Come back from two rooms down: the room left is not the inside of a shape on screen.
    await navigateToRoom(['shop', 'orders']);
    await navigateToRoom([]);
    expect(shapeLeft()).toBeUndefined();
  });

  it('picks nothing up once the presentation has ended, or its flow is gone', async () => {
    presenting();
    await lookInside('shop');
    store.getState().setMode('edit');
    await backOut();
    expect(store.getState().flowPlayback.active).toBe(false);

    open();
    presenting();
    await lookInside('shop');
    const file = fileOf(store.getState());
    store.setState({ outer: { ...file, flows: [] } });
    await backOut();
    expect(store.getState().mode).toBe('present');
    expect(store.getState().flowPlayback.active).toBe(false);
  });

  it('ends the presentation when the room it was being told in is gone on the way back', async () => {
    const { ctx } = camera();
    await lookInside('shop');
    store.getState().setMode('present');
    store.getState().setFlowPlayback({ active: true, flowId: toldInShop.id, step: 1 });
    // A jump away, so the way back is the history's.
    expect(await navigateToRoom(['billing'])).toBe(true);
    expect(store.getState().mode).toBe('present');
    // Somebody deletes Shop meanwhile.
    const file = fileOf(store.getState());
    store.setState({ outer: { ...file, nodes: file.nodes.filter((node) => node.id !== 'shop'), edges: [] } });
    expect(await stepTrail(ctx(), -1)).toBe(false);
    expect(useUiStore.getState().toasts.some((toast) => /no longer there/.test(toast.message))).toBe(true);
    expect(store.getState().mode).toBe('edit');
    expect(store.getState().path).toEqual(['billing']);
  });
});

describe('what never touches the history', () => {
  it('a document switch forgets it, and any landing asked for', async () => {
    await navigateToRoom(['shop']);
    useUiStore.getState().setArrival({ path: ['shop'], camera: IN_SHOP });
    expect(places().stops).toHaveLength(2);
    store.getState().setDocument(createDocument('Another'));
    expect(places()).toBe(EMPTY_PLACES);
    expect(arrival()).toBeNull();
  });

  it('a reload of the same canvas keeps the way back, and still drops a landing', async () => {
    await navigateToRoom(['shop']);
    useUiStore.getState().setArrival({ path: ['shop'], camera: IN_SHOP });
    store.getState().setDocument(fileOf(store.getState()), { keepPath: true });
    expect(places().stops).toHaveLength(2);
    expect(arrival()).toBeNull();
  });

  it('the store’s own navigation, which following a presenter uses, records nothing and asks for nothing', () => {
    // `useFollowPresenter`'s `walkTo`, and finding a collaborator in another room.
    store.getState().enterInside('shop');
    store.getState().enterInside('orders');
    store.getState().exitTo(0);
    expect(places()).toBe(EMPTY_PLACES);
    expect(arrival()).toBeNull();
  });

  it('works on a diagram that cannot be edited', async () => {
    useUiStore.setState({ readOnly: { sharedTitle: 'Online store' } });
    const { ctx } = camera();
    await lookInside('shop');
    await backOut();
    expect(places().stops).toHaveLength(3);
    expect(await stepTrail(ctx(), -1)).toBe(true);
    expect(store.getState().path).toEqual(['shop']);
  });
});

/**
 * Room changes the history does not make: someone found in another room (`PresenceDock`), a
 * presenter followed, an undo that reaches into another room, a collaborator's change. All of them
 * are the store's own navigation, and each leaves the history saying you are somewhere you are not.
 * What it remembers must then not be taken for where you have just been.
 */
describe('a room change the history did not make', () => {
  /** In and out of Shop from C1, so the history holds a view of the top level; then zoomed in on Billing. */
  const C2: DraftViewport = { x: -900, y: 100, zoom: 2 };
  async function visited() {
    await lookInside('shop');
    land();
    await backOut();
    land();
    place(C2);
  }

  it.each([
    ['someone found in another room', () => store.getState().enterInside('billing')],
    [
      'a presenter followed there',
      () => {
        store.getState().enterInside('shop');
        store.getState().exitTo(0);
        store.getState().enterInside('billing');
      },
    ],
  ])('⌘↑ after %s lands on Fit to view, not on a view from an older visit', async (_name, change) => {
    await visited();
    change();
    land();
    await backOut();
    expect(store.getState().path).toEqual([]);
    // The top level was last seen at C2, which the history never heard of: C1 would be a lie.
    expect(arrival()).toBeNull();
    expect(places().stops.at(-1)!.camera).toEqual(fitCamera(store.getState().document.nodes, VIEW));
    // …and the room that was left is written down as its own place, after the one it knew.
    expect(stops().slice(-2)).toEqual([
      ['room', 'billing', 'inside Billing'],
      ['room', '', 'the top level'],
    ]);
  });

  it('⌘↑ after an undo that reached into another room lands on Fit to view', async () => {
    await lookInside('shop');
    land();
    store.getState().addNode({ type: 'component', x: 900, y: 0, text: 'Returns' });
    await backOut();
    land();
    place(C2);
    store.getState().undo();
    // Undo took the change back in the room it was made in, and the editor with it.
    expect(store.getState().path).toEqual(['shop']);
    const before = places();
    land();
    store.getState().exitTo(0);
    store.getState().enterInside('billing');
    await backOut();
    expect(arrival()).toBeNull();
    expect(before.stops.length).toBeLessThan(places().stops.length);
  });

  it('⌘↑ after being moved from one room to another by a remote change lands on Fit to view', async () => {
    await visited();
    await lookInside('billing');
    land();
    // Billing went with somebody else's change, and the store put you in Shop.
    store.getState().exitTo(0);
    store.getState().enterInside('shop');
    await backOut();
    expect(arrival()).toBeNull();
  });

  it('Back returns to the place the history last knew you at, and Forward to where you had been taken', async () => {
    const { ctx } = camera();
    await visited();
    store.getState().enterInside('billing');
    land();
    const inBilling = at;
    expect(trailState(ctx()).back).toMatchObject({ path: [], label: 'the top level' });
    expect(await stepTrail(ctx(), -1)).toBe(true);
    expect(store.getState().path).toEqual([]);
    // Not past it to Shop, which is where one more press goes.
    expect(trailState(ctx()).back).toMatchObject({ path: ['shop'] });
    expect(trailState(ctx()).forward).toMatchObject({ path: ['billing'], camera: inBilling });
    land();
    expect(await stepTrail(ctx(), 1)).toBe(true);
    expect(store.getState().path).toEqual(['billing']);
  });

  it('⌘↓ has no shape to go straight back into once the history is somewhere else', async () => {
    store.getState().setMode('present');
    await lookInside('shop');
    land();
    await backOut();
    land();
    expect(shapeLeft()).toBe('shop');
    store.getState().enterInside('billing');
    expect(shapeLeft()).toBeUndefined();
    store.getState().exitTo(0);
    // Back where the history says, by a road it did not see: still the place Shop was left from.
    expect(shapeLeft()).toBe('shop');
  });

  it('a telling left in a room is still picked up once you are back where the history says', async () => {
    await lookInside('shop');
    land();
    store.getState().setMode('present');
    store.getState().setFlowPlayback({ active: true, flowId: toldInShop.id, step: 1 });
    await backOut();
    land();
    // Taken to Billing and back by the store: still presenting, still the same presentation.
    store.getState().enterInside('billing');
    store.getState().exitTo(0);
    await lookInside('shop');
    expect(store.getState().flowPlayback).toMatchObject({ active: true, flowId: toldInShop.id, step: 1 });
  });
});

describe('a telling belongs to one presentation', () => {
  function presenting(step = 2) {
    store.getState().setMode('present');
    store.getState().setFlowPlayback({ active: true, flowId: told.id, step });
  }

  it('a second presentation does not inherit the first one’s flow and step by ⌘↑', async () => {
    presenting(2);
    await lookInside('shop');
    land();
    // Escape to the editor, inside Shop. Later, Present again from in here.
    store.getState().setMode('edit');
    store.getState().setMode('present');
    await backOut();
    expect(store.getState().path).toEqual([]);
    expect(store.getState().mode).toBe('present');
    expect(store.getState().flowPlayback.active).toBe(false);
  });

  it('nor by Back', async () => {
    const { ctx } = camera();
    presenting(2);
    await lookInside('shop');
    land();
    store.getState().setMode('edit');
    store.getState().setMode('present');
    expect(await stepTrail(ctx(), -1)).toBe(true);
    expect(store.getState().path).toEqual([]);
    expect(store.getState().flowPlayback.active).toBe(false);
  });

  it('dies with the diagram it was told in', async () => {
    presenting(2);
    await lookInside('shop');
    const kept = places().stops[0]!;
    expect(hasTelling(kept)).toBe(true);
    store.getState().setDocument(createDocument('Another'));
    expect(hasTelling(kept)).toBe(false);
  });

  it('keeps the flow picker through a look inside and back, as it keeps a flow', async () => {
    store.getState().setMode('present');
    store.getState().setFlowPlayback({ active: true, flowId: null, step: 0 });
    await lookInside('shop');
    expect(store.getState().flowPlayback.active).toBe(false);
    land();
    await backOut();
    expect(store.getState().mode).toBe('present');
    expect(store.getState().flowPlayback).toMatchObject({ active: true, flowId: null });
  });

  it('forgetting where you have been keeps the way back to a story still waiting', async () => {
    presenting(2);
    expect(await navigateToRoom(['shop'])).toBe(true);
    land();
    expect(holdsJump(places(), places().documentId!)).toBe(true);
    // The pill's close button.
    forgetTrail();
    expect(places().stops.map((stop) => stop.path)).toEqual([[], ['shop']]);
    await backOut();
    expect(store.getState().mode).toBe('present');
    expect(store.getState().flowPlayback).toMatchObject({ active: true, flowId: told.id, step: 2 });
  });

  it('forgetting while editing forgets everything, as it always did', async () => {
    await navigateToRoom(['shop']);
    forgetTrail();
    expect(places()).toBe(EMPTY_PLACES);
  });
});

describe('what a place on the history keeps', () => {
  it('a jump stays the jump it was when stepped in from: its shape, its name, and the way back', async () => {
    const { ctx } = camera();
    await navigateToElement({ kind: 'node', id: 'orders', path: ['shop'] }, ctx);
    land();
    expect(stops().at(-1)).toEqual(['jump', 'shop', 'Orders · inside Shop']);
    await lookInside('orders');
    land();
    await backOut();
    const shop = places().stops.find((stop) => stop.path.join('/') === 'shop')!;
    expect(shop).toMatchObject({ kind: 'jump', focusId: 'orders', label: 'Orders · inside Shop' });
    expect(holdsJump(places(), places().documentId!)).toBe(true);
  });

  it('Back within one room goes to a view that still shows something, or to Fit to view', async () => {
    const { ctx, setViewport } = camera();
    await lookInside('shop');
    land();
    // Two places in Shop with no shape of their own: where you were, and a room jumped to.
    const aside: DraftViewport = { x: -4000, y: -3000, zoom: 1 };
    const here = { path: ['shop'], camera: aside, kind: 'jump' as const, label: 'Where you were' };
    useUiStore.getState().setPlaces(travel(places(), places().documentId!, here, { ...here, camera: IN_SHOP, label: 'inside Shop' }));
    place(IN_SHOP);
    // `aside` showed Orders and Cart when they sat far off at 4000, 3000; they have been arranged since.
    expect(await stepTrail(ctx(), -1)).toBe(true);
    expect(setViewport).toHaveBeenCalledTimes(1);
    expect(setViewport.mock.calls[0]![0]).toEqual(fitCamera(store.getState().document.nodes, VIEW));
  });

  it('⌘↓ goes straight back in only after ⌘↑, never after a jump', async () => {
    store.getState().setMode('present');
    await navigateToRoom(['billing']);
    land();
    await navigateToRoom([]);
    land();
    expect(shapeLeft()).toBeUndefined();
  });

  it('records the view a move is going to, not where the camera is on its way there', async () => {
    const target: DraftViewport = { x: -1200, y: 80, zoom: 1 };
    // A glide is under way: the canvas still reports where the camera has got to.
    headingTo(target, 300);
    await lookInside('shop');
    expect(places().stops[0]!.camera).toEqual(target);
    // A hand on the camera ends that: where it is, is where it is.
    open();
    headingTo(target, 300);
    settle();
    await lookInside('shop');
    expect(places().stops[0]!.camera).toEqual(AT_TOP);
  });
});

describe('a journey that cannot be made', () => {
  it('changes nothing: not the room, not the history, not what is being presented', async () => {
    await lookInside('shop');
    land();
    store.getState().setMode('present');
    store.getState().setFlowPlayback({ active: true, flowId: toldInShop.id, step: 1 });
    // Billing is deleted by somebody else meanwhile.
    const file = fileOf(store.getState());
    store.setState({ outer: { ...file, nodes: file.nodes.filter((node) => node.id !== 'billing'), edges: [] } });
    const before = places();
    expect(await navigateToRoom(['billing'], { landing: { x: 1, y: 2, zoom: 1 } })).toBe(false);
    expect(store.getState().path).toEqual(['shop']);
    expect(places()).toBe(before);
    expect(arrival()).toBeNull();
    expect(store.getState().flowPlayback).toMatchObject({ active: true, flowId: toldInShop.id, step: 1 });
  });

  it('refuses a room inside a shape that has none and can have none', async () => {
    const file = fileOf(store.getState());
    store.setState({ document: { ...file, nodes: [...file.nodes, createNode({ id: 'memo', type: 'note', x: 0, y: 400, text: 'Remember' })] } });
    await lookInside('shop');
    land();
    expect(await navigateToRoom(['memo'])).toBe(false);
    expect(store.getState().path).toEqual(['shop']);
  });
});

describe('a room beside this one', () => {
  it('is one journey: one place on the history, and one landing', async () => {
    await lookInside('shop');
    land();
    place(IN_SHOP);
    const before = places().stops.length;
    await lookBeside('billing');
    expect(store.getState().path).toEqual(['billing']);
    expect(places().stops).toHaveLength(before + 1);
    expect(stops().slice(-2)).toEqual([
      ['jump', 'shop', 'Where you were'],
      ['jump', 'billing', 'inside Billing'],
    ]);
    expect(places().stops.at(-2)!.camera).toEqual(IN_SHOP);
  });

  it('does not tell the room above for a moment on the way through, while presenting', async () => {
    store.getState().setMode('present');
    store.getState().setFlowPlayback({ active: true, flowId: told.id, step: 2 });
    await lookInside('shop');
    land();
    const seen: boolean[] = [];
    const stop = store.subscribe((state) => seen.push(state.flowPlayback.active));
    await lookBeside('billing');
    stop();
    expect(store.getState().path).toEqual(['billing']);
    expect(seen.some(Boolean)).toBe(false);
    // The story is still where it was left, for the way back.
    await backOut();
    expect(store.getState().flowPlayback).toMatchObject({ active: true, flowId: told.id, step: 2 });
  });
});
