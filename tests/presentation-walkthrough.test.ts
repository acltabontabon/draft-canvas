import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { provideCamera, settle } from '../src/canvas/liveCamera';
import { backOut, lookInside } from '../src/commands/depthNavigation';
import { SCOPE_HANG_MS, SCOPE_MS } from '../src/camera/moves';
import { cross, crossed, crossingFor } from '../src/commands/presentation';
import { EMPTY_PLACES } from '../src/depth/history';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { removeElements } from '../src/document/operations';
import type { DraftFlow, DraftNode, DraftViewport } from '../src/document/types';
import { unplayedNotice } from '../src/presentation/flowChrome';
import { __resetInteraction, fileOf, useEditorStore } from '../src/store/editorStore';
import { PRESENTATION_AT_REST, useUiStore } from '../src/store/uiStore';

/**
 * A walkthrough across views (`commands/presentation.ts`): a step that goes inside a shape, what is
 * told in there, and the way back out, in both directions and nested. The room change is the real
 * one (`depthNavigation.ts`, the store, the history); what is not here is the canvas that lands a
 * room and the hook that steps within a flow, which a test stands in for by writing the step.
 *
 * An online store, three views deep: the Shop holds Orders and a Cart, and Orders holds a Handler
 * and a Queue. Each view has a flow of its own, and each outer flow has a step that goes inside.
 */
const store = useEditorStore;
type Inside = NonNullable<DraftNode['inside']>;
const part = (id: string, text: string, x: number, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type: 'service', x, y: 0, text }), ...extra });
const room = (nodes: DraftNode[], extra: Partial<Inside> = {}): Inside => ({ nodes, edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 }, ...extra });

const inOrders: DraftFlow = { id: 'in-orders', title: 'Taking an order', steps: [{ id: 'h1', edgeId: 'handler>queue' }] };
const inShop: DraftFlow = {
  id: 'in-shop',
  title: 'Inside the shop',
  steps: [
    { id: 'i1', edgeId: 'orders>cart' },
    { id: 'i2', extraNodeIds: ['orders'], enter: { nodeId: 'orders', flowId: 'in-orders' } },
  ],
};
const told = (enter: DraftFlow['steps'][number]['enter'] = { nodeId: 'shop', flowId: 'in-shop' }): DraftFlow => ({
  id: 'told',
  title: 'A visit',
  steps: [
    { id: 's1', edgeId: 'web>shop' },
    { id: 's2', extraNodeIds: ['shop'], enter, caption: 'What the shop is made of' },
    { id: 's3', edgeId: 'shop>billing' },
  ],
});

const VIEW = { width: 1440, height: 900 };
let at: DraftViewport = { x: 0, y: 0, zoom: 1 };
let withdraw: () => void = () => {};
let unwatch: () => void = () => {};
const landings: unknown[] = [];

function open(flow: DraftFlow = told(), shopFlows: DraftFlow[] = [inShop]): void {
  __resetInteraction();
  const orders = part('orders', 'Orders', 0, {
    inside: room([part('handler', 'Handler', 0), part('queue', 'Queue', 300)], { edges: [createEdge({ id: 'handler>queue', source: 'handler', target: 'queue' })], flows: [inOrders] }),
  });
  const shop = part('shop', 'Shop', 300, {
    inside: room([orders, part('cart', 'Cart', 300)], { edges: [createEdge({ id: 'orders>cart', source: 'orders', target: 'cart' })], flows: shopFlows }),
  });
  const nodes = [part('web', 'Storefront', 0), shop, part('billing', 'Billing', 600)];
  const edges = [createEdge({ id: 'web>shop', source: 'web', target: 'shop' }), createEdge({ id: 'shop>billing', source: 'shop', target: 'billing' })];
  store.setState({
    document: { ...createDocument('Online store'), nodes, edges, flows: [flow] },
    path: [],
    outer: null,
    liveViewport: null,
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    clipboard: null,
    revision: 0,
    mode: 'present',
    editReturn: { selection: { nodes: ['web'], edges: [] }, viewport: { x: 11, y: 22, zoom: 0.9 }, from: [] },
    flowPlayback: { active: true, flowId: flow.id, step: 2 },
    focus: { active: false, nodeIds: [], edgeIds: [] },
    selectedFlowId: flow.id,
  });
  useUiStore.setState({ readOnly: null, flowTrace: null, places: EMPTY_PLACES, arrival: null, depthTransition: null, presentation: PRESENTATION_AT_REST, toasts: [] });
  landings.length = 0;
}

/** Next or Previous, as the hook presses it: `true` when the walkthrough took the press and changed rooms. */
async function press(direction: 'next' | 'previous'): Promise<boolean> {
  const took = cross(direction);
  await crossed();
  // What the canvas does on landing a room: takes the landing asked for, once.
  const asked = useUiStore.getState().arrival;
  if (asked) {
    at = asked.camera;
    useUiStore.getState().setArrival(null);
  }
  return took;
}
/** A step within the flow being told, which is the hook's to make. */
const goTo = (step: number, stage?: 'opening' | 'closing') => store.getState().setFlowPlayback({ step, stage });
const playback = () => store.getState().flowPlayback;
const where = () => store.getState().path.join('/');

beforeEach(() => {
  open();
  at = { x: 0, y: 0, zoom: 1 };
  settle();
  withdraw = provideCamera(() => ({ camera: at, view: VIEW }));
  // Every landing asked of a room change, as it is asked.
  unwatch = useUiStore.subscribe((state, previous) => {
    if (state.arrival && state.arrival !== previous.arrival) landings.push(state.arrival);
  });
});

afterEach(() => {
  withdraw();
  unwatch();
});

describe('where a walkthrough changes rooms', () => {
  const standing = (overrides: Partial<ReturnType<typeof playback>>, path: string[] = []) => ({ ...store.getState(), path, flowPlayback: { ...playback(), ...overrides } });

  it('goes inside from a step that names a shape with an inside, and from nowhere else', () => {
    expect(crossingFor('next', standing({ step: 2 }))).toMatchObject({ kind: 'enter', nodeId: 'shop', flowId: 'in-shop' });
    expect(crossingFor('next', standing({ step: 1 }))).toBeNull();
    expect(crossingFor('next', standing({ step: 3 }))).toBeNull();
    expect(crossingFor('next', standing({ step: 0, stage: 'opening' }))).toBeNull();
    expect(crossingFor('next', standing({ step: 3, stage: 'closing' }))).toBeNull();
    expect(crossingFor('next', standing({ active: false }))).toBeNull();
  });

  it('never goes back in: Previous from the step after is a step within the flow', () => {
    expect(crossingFor('previous', standing({ step: 3 }))).toBeNull();
    expect(crossingFor('previous', standing({ step: 2 }))).toBeNull();
  });

  it('a shape with nothing inside yet is told as any other step', () => {
    open({ id: 'told', title: 'A visit', steps: [{ id: 's1', extraNodeIds: ['billing'], enter: { nodeId: 'billing' } }] });
    expect(crossingFor('next', standing({ step: 1 }))).toBeNull();
  });

  it('comes back out at the end of what is told inside, and from its start going back', () => {
    const inside = { outer: [{ path: [], flowId: 'told', step: 2 }], flowId: 'in-shop' };
    const shopRoom = { ...store.getState(), document: store.getState().document.nodes[1]!.inside as never, path: ['shop'] };
    const here = (overrides: Partial<ReturnType<typeof playback>>) => ({ ...shopRoom, flowPlayback: { ...playback(), ...inside, ...overrides } });
    expect(crossingFor('previous', here({ step: 1 }))).toEqual({ kind: 'leave', to: 'onto' });
    expect(crossingFor('next', here({ step: 1 }))).toBeNull();
    // The last step in here goes inside Orders: that comes first, and the way out after it.
    expect(crossingFor('next', here({ step: 2 }))).toMatchObject({ kind: 'enter', nodeId: 'orders' });
    expect(crossingFor('next', here({ step: 2, stage: 'closing' }))).toEqual({ kind: 'leave', to: 'after' });
    expect(crossingFor('previous', here({ step: 0, stage: 'opening' }))).toEqual({ kind: 'leave', to: 'onto' });
    // The room shown as a whole is one moment, with the way out on either side.
    expect(crossingFor('next', here({ flowId: null, step: 0 }))).toEqual({ kind: 'leave', to: 'after' });
    expect(crossingFor('previous', here({ flowId: null, step: 0 }))).toEqual({ kind: 'leave', to: 'onto' });
    // With nothing waiting, no flow chosen is the picker, and nothing here.
    expect(crossingFor('next', here({ flowId: null, step: 0, outer: undefined }))).toBeNull();
  });

  it('a walk or a sequence told inside is the hook’s from end to end, whatever is waiting', () => {
    // Neither is a flow the file holds, so neither has steps here to be at the end of: read as a
    // flow with none, the first Next of one left the room it had only just begun to tell.
    const waiting = { outer: [{ path: [], flowId: 'told', step: 2 }] };
    const shopRoom = { ...store.getState(), document: store.getState().document.nodes[1]!.inside as never, path: ['shop'] };
    const here = (overrides: Partial<ReturnType<typeof playback>>) => ({ ...shopRoom, flowPlayback: { ...playback(), ...waiting, ...overrides } });
    const walk: DraftFlow = { id: 'walk:diagram', title: 'Following the arrows', steps: [{ id: 'w1', edgeId: 'orders>cart' }, { id: 'w2', extraNodeIds: ['cart'] }] };
    for (const telling of [{ flowId: walk.id, walk }, { flowId: 'sequence:orders', sequenceNodeId: 'orders' }]) {
      expect(crossingFor('next', here({ ...telling, step: 0, stage: 'opening' }))).toBeNull();
      expect(crossingFor('next', here({ ...telling, step: 1 }))).toBeNull();
      expect(crossingFor('next', here({ ...telling, step: 2 }))).toBeNull();
      expect(crossingFor('next', here({ ...telling, step: 2, stage: 'closing' }))).toBeNull();
      expect(crossingFor('previous', here({ ...telling, step: 1 }))).toBeNull();
      expect(crossingFor('previous', here({ ...telling, step: 0, stage: 'opening' }))).toBeNull();
    }
  });
});

describe('playing through a step that goes inside', () => {
  it('Next goes in and tells the named flow from its first step, in one landing', async () => {
    expect(await press('next')).toBe(true);
    expect(where()).toBe('shop');
    expect(playback()).toMatchObject({ active: true, flowId: 'in-shop', step: 1, outer: [{ path: [], flowId: 'told', step: 2 }] });
    expect(playback().stage).toBeUndefined();
    expect(store.getState().selectedFlowId).toBe('in-shop');
    expect(store.getState().mode).toBe('present');
    // One room change, one landing: where the camera stops was asked for before anything moved.
    expect(landings).toHaveLength(1);
    expect(landings[0]).toMatchObject({ path: ['shop'] });
  });

  it('the words wait for a room change however slow, and come in when it lands', async () => {
    // Found in WebKit on a slow CI machine: the flight there took longer than the words' backstop,
    // and the caption of the room gone into showed while the picture was still on its way.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // A flight on its way, as the canvas would be flying one: nothing here ends it.
      useUiStore.getState().setDepthTransition({ id: 1, direction: 'in', nodeId: 'shop', from: null });
      await press('next');
      const crossing = () => useUiStore.getState().presentation.crossing;
      expect(crossing()).toBe(true);
      vi.advanceTimersByTime(SCOPE_MS * 2 + 50);
      expect(crossing()).toBe(true);
      useUiStore.getState().setDepthTransition(null);
      expect(crossing()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a room change that never reports its end still lets the words come in', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      useUiStore.getState().setDepthTransition({ id: 1, direction: 'in', nodeId: 'shop', from: null });
      await press('next');
      expect(useUiStore.getState().presentation.crossing).toBe(true);
      vi.advanceTimersByTime(SCOPE_HANG_MS + SCOPE_MS + 50);
      expect(useUiStore.getState().presentation.crossing).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Next past the end comes back out to the step after, and the walkthrough carries on', async () => {
    await press('next');
    goTo(2);
    // The inner flow's own last step goes inside Orders; from the end of that, back out.
    await press('next');
    expect(where()).toBe('shop/orders');
    expect(playback()).toMatchObject({ flowId: 'in-orders', step: 1 });
    expect(playback().outer).toEqual([
      { path: [], flowId: 'told', step: 2 },
      { path: ['shop'], flowId: 'in-shop', step: 2 },
    ]);

    landings.length = 0;
    await press('next');
    // That step was the last of the flow told in the shop: its closing, with the frame above still waiting.
    expect(where()).toBe('shop');
    expect(playback()).toMatchObject({ flowId: 'in-shop', step: 2, stage: 'closing', outer: [{ path: [], flowId: 'told', step: 2 }] });
    expect(landings).toHaveLength(1);

    landings.length = 0;
    await press('next');
    expect(where()).toBe('');
    expect(playback()).toMatchObject({ active: true, flowId: 'told', step: 3 });
    expect(playback().stage).toBeUndefined();
    expect(playback().outer).toBeUndefined();
    expect(store.getState().selectedFlowId).toBe('told');
    expect(landings).toHaveLength(1);
    // Out of everything the walkthrough went inside: leaving Present from here stays here.
    expect(store.getState().editReturn?.room).toBeUndefined();
  });

  it('Previous at the start of the inner part comes back out onto the step that went inside', async () => {
    await press('next');
    expect(await press('previous')).toBe(true);
    expect(where()).toBe('');
    expect(playback()).toMatchObject({ active: true, flowId: 'told', step: 2 });
    expect(playback().outer).toBeUndefined();
    // And from there Previous is the hook's: a step within the flow, never back in.
    expect(await press('previous')).toBe(false);
    expect(where()).toBe('');
  });

  it('End of the inner flow, then Next, still returns; Home, then Previous, returns to the step itself', async () => {
    await press('next');
    await press('next'); // nothing: step 1 of 2 is the hook's
    expect(where()).toBe('shop');
    const shopOnly = { ...inShop, steps: [inShop.steps[0]!, { id: 'i3', extraNodeIds: ['cart'] }] };
    open(told(), [shopOnly]);
    await press('next');
    goTo(2); // End
    await press('next');
    expect(where()).toBe('');
    expect(playback()).toMatchObject({ flowId: 'told', step: 3 });

    open(told(), [shopOnly]);
    await press('next');
    goTo(2);
    goTo(1); // Home
    await press('previous');
    expect(where()).toBe('');
    expect(playback()).toMatchObject({ flowId: 'told', step: 2 });
  });

  it('a step that goes inside last comes back out to the closing', async () => {
    open({ id: 'told', title: 'A visit', steps: [{ id: 's1', edgeId: 'web>shop' }, { id: 's2', extraNodeIds: ['shop'], enter: { nodeId: 'shop' } }] });
    await press('next');
    expect(playback()).toMatchObject({ flowId: null, step: 0 });
    await press('next');
    expect(where()).toBe('');
    expect(playback()).toMatchObject({ flowId: 'told', step: 2, stage: 'closing' });
  });

  it('the words wait for the picture: between rooms is marked from the press until the room lands', async () => {
    const seen: boolean[] = [];
    const stop = useUiStore.subscribe((state) => seen.push(state.presentation.crossing));
    cross('next');
    // From the press, before anything has moved.
    expect(useUiStore.getState().presentation.crossing).toBe(true);
    await crossed();
    stop();
    // No move was played here (there is no canvas to fly), so the room has landed.
    expect(useUiStore.getState().presentation.crossing).toBe(false);
    expect(where()).toBe('shop');
    // The room change puts presentation to rest; arriving marks it again in the same breath.
    expect(seen.at(-2)).toBe(true);
  });

  it('the presenter’s notes stay up across the rooms', async () => {
    useUiStore.getState().setPresentation({ notes: true });
    await press('next');
    expect(useUiStore.getState().presentation.notes).toBe(true);
    await press('previous');
    expect(useUiStore.getState().presentation.notes).toBe(true);
  });
});

describe('what is shown when there is no flow to tell inside', () => {
  it('with none named, the room as a whole, and Next comes back out', async () => {
    open(told({ nodeId: 'shop' }));
    await press('next');
    expect(where()).toBe('shop');
    expect(playback()).toMatchObject({ active: true, flowId: null, step: 0, outer: [{ path: [], flowId: 'told', step: 2 }] });
    expect(playback().unplayed).toBeUndefined();
    // Fit to view: nothing is asked of the landing but the room.
    expect(landings).toHaveLength(0);
    await press('next');
    expect(playback()).toMatchObject({ flowId: 'told', step: 3 });
  });

  it('a named flow that is gone is never replaced by another: the room, and the reason', async () => {
    open(told({ nodeId: 'shop', flowId: 'checkout-that-was' }));
    await press('next');
    expect(playback()).toMatchObject({ flowId: null, unplayed: { flowId: 'checkout-that-was' } });
    expect(playback().unplayed).not.toHaveProperty('title');
    expect(unplayedNotice(playback().unplayed!)).toBe('The flow this step plays is no longer there: showing the whole view');
    await press('previous');
    expect(playback()).toMatchObject({ flowId: 'told', step: 2 });
    expect(playback().unplayed).toBeUndefined();
  });

  it('a named flow with nothing left to show says so by name', async () => {
    open(told({ nodeId: 'shop', flowId: 'empty' }), [inShop, { id: 'empty', title: 'Checkout', steps: [] }]);
    await press('next');
    expect(playback()).toMatchObject({ flowId: null, unplayed: { flowId: 'empty', title: 'Checkout' } });
    expect(unplayedNotice(playback().unplayed!)).toBe('The flow “Checkout” has no steps to show: showing the whole view');
  });
});

describe('what a walkthrough survives', () => {
  it('looking inside something else by hand, and coming back, carries on with the whole stack', async () => {
    await press('next');
    const before = playback();
    await lookInside('orders');
    expect(where()).toBe('shop/orders');
    expect(playback().active).toBe(false);
    await backOut();
    expect(where()).toBe('shop');
    expect(playback()).toMatchObject({ active: true, flowId: 'in-shop', step: 1, outer: before.outer });
    // And the way out still leads where it led.
    await press('previous');
    expect(playback()).toMatchObject({ flowId: 'told', step: 2 });
  });

  it('coming back out by hand lands on the step that went inside, with nothing left waiting', async () => {
    await press('next');
    await backOut();
    expect(where()).toBe('');
    expect(playback()).toMatchObject({ active: true, flowId: 'told', step: 2 });
    expect(playback().outer).toBeUndefined();
  });

  it('the flow being come back to deleted meanwhile: the picker if there is one to pick, the editor if not', async () => {
    await press('next');
    // The outer flow goes while the walkthrough is inside (a collaborator's delete).
    const file = fileOf(store.getState());
    store.setState({ outer: { ...file, flows: [] } });
    await press('previous');
    expect(where()).toBe('');
    expect(store.getState().mode).toBe('edit');
    expect(playback().active).toBe(false);
  });

  it('the shape gone while the walkthrough is inside it, and the flow with it: the editor, never a Present with nothing presented', async () => {
    await press('next');
    expect(where()).toBe('shop');
    // What the store does when the room on screen is taken away (a collaborator deleted the shape):
    // it stands in the nearest room that is left, with nothing presented.
    const without = removeElements(fileOf(store.getState()), ['shop'], []);
    // Every step of the flow was about the shop or a connector at it, so the flow has none left.
    expect(without.flows[0]!.steps).toEqual([]);
    store.setState({ document: without, path: [], outer: null, flowPlayback: { active: false, flowId: null, step: 0 } });
    await Promise.resolve();
    await Promise.resolve();
    expect(playback().active).toBe(false);
    expect(store.getState().mode).toBe('edit');
  });

  it('the shape gone, with the rest of the flow still there: the telling carries on at that step', async () => {
    // Billing is what the step goes inside here, so the rest of the flow does not depend on it.
    const flow: DraftFlow = { id: 'told', title: 'A visit', steps: [{ id: 's1', edgeId: 'web>shop' }, { id: 's2', extraNodeIds: ['billing'], enter: { nodeId: 'billing' } }] };
    open(flow);
    const billing = store.getState().document.nodes.find((node) => node.id === 'billing')!;
    store.setState({ document: { ...store.getState().document, nodes: store.getState().document.nodes.map((node) => (node.id === 'billing' ? { ...billing, inside: room([part('ledger', 'Ledger', 0)]) } : node)) } });
    await press('next');
    expect(where()).toBe('billing');
    const without = removeElements(fileOf(store.getState()), ['billing'], []);
    store.setState({ document: without, path: [], outer: null, flowPlayback: { active: false, flowId: null, step: 0 } });
    await Promise.resolve();
    await Promise.resolve();
    expect(playback()).toMatchObject({ active: true, flowId: 'told', step: 1 });
    expect(playback().outer).toBeUndefined();
  });

  it('leaving Present from inside goes back to the room presenting began in, selection and all', async () => {
    await press('next');
    goTo(2);
    await press('next');
    expect(where()).toBe('shop/orders');
    expect(store.getState().editReturn?.room).toEqual({ path: [], flowId: 'told' });
    landings.length = 0;
    store.getState().setMode('edit');
    expect(store.getState().mode).toBe('edit');
    expect(where()).toBe('');
    expect(playback()).toEqual({ active: false, flowId: null, step: 0 });
    expect(store.getState().selection).toEqual({ nodes: ['web'], edges: [] });
    // The flow that was being told there is the one selected, as it is on leaving without going in.
    expect(store.getState().selectedFlowId).toBe('told');
    expect(store.getState().editReturn).toBeNull();
    // One landing, on the view presenting started from.
    expect(landings).toEqual([{ path: [], camera: { x: 11, y: 22, zoom: 0.9 } }]);
  });

  it('leaving Present from inside, when the flow’s room is not the one presenting began in, lands that room as a room lands', async () => {
    // Present was started at the top level, so the camera kept for the way out is a view of the top
    // level. The Shop was looked inside by hand and its flow told from there, and that flow's last
    // step went inside Orders.
    await lookInside('shop');
    store.getState().setFlowPlayback({ active: true, flowId: 'in-shop', step: 2 });
    store.getState().setSelectedFlowId('in-shop');
    await press('next');
    expect(where()).toBe('shop/orders');
    expect(store.getState().editReturn?.room).toEqual({ path: ['shop'], flowId: 'in-shop' });
    landings.length = 0;
    store.getState().setMode('edit');
    // Back in the room the flow is told in, which the presenter chose to be in.
    expect(where()).toBe('shop');
    expect(store.getState().mode).toBe('edit');
    // The top level's camera is not asked of the Shop: it lands as any room does, by its own fit.
    expect(landings).toEqual([]);
    expect(useUiStore.getState().arrival).toBeNull();
    expect(store.getState().selectedFlowId).toBe('in-shop');
    expect(store.getState().editReturn).toBeNull();
  });

  it('a flow that is gone from the room gone back to is not selected there', async () => {
    await press('next');
    const file = fileOf(store.getState());
    store.setState({ outer: { ...file, flows: [] } });
    store.getState().setMode('edit');
    expect(where()).toBe('');
    expect(store.getState().selectedFlowId).toBeNull();
  });

  it('with nothing left waiting, leaving Present stays where it is left', async () => {
    await press('next');
    expect(store.getState().editReturn?.room).toEqual({ path: [], flowId: 'told' });
    // Back out by hand: the telling is picked up on the step that went inside, with no frame
    // waiting, and the walkthrough is inside nothing. The room to go back to used to outlive that,
    // and an Escape from a shape looked inside by hand afterwards threw the presenter out of it.
    await backOut();
    expect(playback()).toMatchObject({ active: true, flowId: 'told', step: 2 });
    expect(store.getState().editReturn?.room).toBeUndefined();
    // Back in by hand, the walkthrough is picked up inside again, and so is the way home.
    await lookInside('shop');
    expect(playback()).toMatchObject({ active: true, flowId: 'in-shop', outer: [{ path: [], flowId: 'told', step: 2 }] });
    expect(store.getState().editReturn?.room).toEqual({ path: [], flowId: 'told' });
  });

  it('a flow picked with nothing waiting lets go of the way home too', async () => {
    await press('next');
    store.getState().setFlowPlayback({ active: true, flowId: 'in-shop', step: 0, stage: 'opening', outer: undefined });
    expect(store.getState().editReturn?.room).toBeUndefined();
    store.getState().setMode('edit');
    expect(where()).toBe('shop');
  });

  it('playback stopped on the way out (Escape, the bar’s Exit) still goes back to the room it began in', async () => {
    await press('next');
    store.getState().setFlowPlayback({ active: false, flowId: null, sequenceNodeId: undefined, walk: undefined, step: 0, stage: undefined });
    store.getState().setMode('edit');
    expect(where()).toBe('');
    expect(store.getState().selectedFlowId).toBe('told');
  });

  describe('Present left while a room is being changed', () => {
    /** Something being typed is let go of before a room changes, which takes a tick: the wait a press of Escape falls in. */
    const typing = () => {
      const field = globalThis.document.body.appendChild(globalThis.document.createElement('input'));
      field.focus();
      return () => field.remove();
    };

    it('on the way inside: nothing is entered and nothing is told afterwards', async () => {
      const done = typing();
      cross('next');
      store.getState().setMode('edit');
      await crossed();
      done();
      expect(store.getState().mode).toBe('edit');
      expect(where()).toBe('');
      expect(playback()).toEqual({ active: false, flowId: null, step: 0 });
      expect(useUiStore.getState().presentation.crossing).toBe(false);
    });

    it('and Present started again meanwhile is another presentation, left as it is', async () => {
      const done = typing();
      cross('next');
      store.getState().setMode('edit');
      store.getState().setMode('present');
      store.getState().setFlowPlayback({ active: true, flowId: 'told', step: 1 });
      await crossed();
      done();
      expect(where()).toBe('');
      expect(playback()).toMatchObject({ active: true, flowId: 'told', step: 1 });
      expect(playback().outer).toBeUndefined();
    });

    it('on the way back out: the telling come back to is not written over the editor', async () => {
      await press('next');
      goTo(2);
      await press('next');
      expect(where()).toBe('shop/orders');
      // The room between is no longer one the stack goes back through, so the way back is a journey
      // (`navigateToRoom`), and nowhere is asked for on leaving Present: it is left where it stands.
      store.setState({ flowPlayback: { ...playback(), outer: [playback().outer![0]!] }, editReturn: { selection: { nodes: [], edges: [] }, viewport: null, from: [] } });
      const done = typing();
      cross('previous');
      store.getState().setMode('edit');
      await crossed();
      done();
      expect(store.getState().mode).toBe('edit');
      expect(playback()).toEqual({ active: false, flowId: null, step: 0 });
      expect(useUiStore.getState().presentation.crossing).toBe(false);
    });
  });

  it('stopping playback lets go of the stack: the next presentation starts clean', async () => {
    await press('next');
    store.getState().setFlowPlayback({ active: false, flowId: null, step: 0 });
    expect(playback().outer).toBeUndefined();
    store.getState().setFlowPlayback({ active: true, flowId: null, step: 0 });
    expect(playback().outer).toBeUndefined();
  });

  it('another diagram opened ends it, with nothing of the stack left behind', async () => {
    await press('next');
    store.getState().setDocument(createDocument('Another'));
    expect(playback()).toEqual({ active: false, flowId: null, step: 0 });
    expect(where()).toBe('');
  });
});
