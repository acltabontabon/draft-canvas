import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  beginDrawingAgain,
  drawingCommands,
  drawingKey,
  DRAW_AGAIN,
  goToDrawing,
  lookInsideFrom,
  placeInHand,
  placeInHandAtCentre,
  placingNote,
  placingRefused,
  SEPARATE,
  WHERE_ELSE,
  whereElse,
} from '../../src/commands/appearances';
import { settle } from '../../src/canvas/liveCamera';
import { contextMenuCommandsFor } from '../../src/commands/contextMenu';
import { stepTrail } from '../../src/commands/junctions';
import { commandsFor, isReadSafe, primaryCommandsFor } from '../../src/commands/registry';
import type { CommandContext } from '../../src/commands/types';
import { createDocument, createNode } from '../../src/document/factory';
import type { DraftNode } from '../../src/document/types';
import { counterpartsOf } from '../../src/appearances/groups';
import { EMPTY_PLACES, holdsJump } from '../../src/depth/history';
import { __resetInteraction, fileOf, useEditorStore } from '../../src/store/editorStore';
import { useUiStore } from '../../src/store/uiStore';
import { stubContext } from '../commandStubs';

const store = useEditorStore;
type Inside = NonNullable<DraftNode['inside']>;
const room = (nodes: DraftNode[]): Inside => ({ nodes, edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } });
const part = (id: string, text: string, x: number, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type: 'service', x, y: 0, text }), ...extra });

/** An online store: Orders at the top level and inside Shop; with `thrice`, inside Depot as well. */
function open(thrice = false): void {
  __resetInteraction();
  settle();
  const nodes = [
    part('web', 'Storefront', 0),
    part('orders', 'Orders', 300, { same: 'orders' }),
    part('shop', 'Shop', 600, { inside: room([part('orders-in-shop', 'Orders', 0, { same: 'orders' }), part('cart', 'Cart', 300)]) }),
    part('depot', 'Depot', 900, { inside: room(thrice ? [part('orders-in-depot', 'Orders', 0, { same: 'orders' })] : [part('shelf', 'Shelf', 0)]) }),
    createNode({ id: 'memo', type: 'note', x: 0, y: 300, text: 'Remember' }),
  ];
  store.setState({
    document: { ...createDocument('Online store'), nodes },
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
  useUiStore.setState({
    readOnly: null,
    flowTrace: null,
    historyLens: false,
    junctionPeek: null,
    junctionPlacing: null,
    places: EMPTY_PLACES,
    arrival: null,
    jumpFlashId: null,
    contextMenu: null,
    armed: null,
    pencil: null,
    commandPaletteOpen: false,
    commandPaletteStage: null,
  });
}

function camera() {
  let at = { x: 0, y: 0, zoom: 1 };
  const setViewport = vi.fn(async (viewport: { x: number; y: number; zoom: number }) => {
    at = viewport;
    return true;
  });
  const ctx = (): CommandContext => {
    const base = stubContext();
    return { ...base, camera: { ...base.camera, setViewport, getViewport: () => at, viewWidth: 1440, viewHeight: 900 } };
  };
  return { ctx, setViewport };
}

const file = () => fileOf(store.getState());
const node = (id: string) => store.getState().document.nodes.find((candidate) => candidate.id === id)!;
const select = (id: string) => store.getState().setSelection({ nodes: [id], edges: [] });
const idsOf = (ctx: CommandContext, id: string) => drawingCommands(ctx, node(id)).map((command) => command.id);
const menuIds = (id: string) => {
  select(id);
  return contextMenuCommandsFor(stubContext(), { kind: 'node', id }, { x: 0, y: 0 }).flatMap((entry) => (entry.type === 'command' ? [entry.command.id] : []));
};

beforeEach(() => open());

describe('what a part offers about being drawn again', () => {
  it('offers a part drawn once the way to draw it again, and nothing else', () => {
    expect(idsOf(stubContext(), 'web')).toEqual([DRAW_AGAIN]);
  });

  it('offers a part drawn again where else it is and the way to make it its own', () => {
    expect(idsOf(stubContext(), 'orders')).toEqual([WHERE_ELSE, DRAW_AGAIN, SEPARATE]);
  });

  it('offers nothing for a shape that is not a part of the architecture', () => {
    expect(idsOf(stubContext(), 'memo')).toEqual([]);
  });

  it('keeps only the way there on a shared, read-only diagram', () => {
    useUiStore.setState({ readOnly: { sharedTitle: 'Online store' } });
    select('orders');
    const ctx = stubContext();
    expect(idsOf(ctx, 'orders')).toEqual([WHERE_ELSE]);
    const offered = commandsFor(ctx).map((command) => command.id);
    expect(offered).toContain(WHERE_ELSE);
    expect(offered).not.toContain(DRAW_AGAIN);
    expect(offered).not.toContain(SEPARATE);
    expect(isReadSafe({ id: WHERE_ELSE })).toBe(true);
    expect(isReadSafe({ id: DRAW_AGAIN })).toBe(false);
    expect(isReadSafe({ id: SEPARATE })).toBe(false);
  });

  it('lists them in the palette: leading for a part drawn again, last for one that is not', () => {
    select('orders');
    const shared = commandsFor(stubContext()).map((command) => command.id);
    expect(shared.indexOf(WHERE_ELSE)).toBeLessThan(shared.indexOf('attach-note'));
    select('web');
    const plain = commandsFor(stubContext()).map((command) => command.id);
    expect(plain).not.toContain(WHERE_ELSE);
    expect(plain).not.toContain(SEPARATE);
    // After everything the shape has always offered, Delete included.
    expect(plain.indexOf(DRAW_AGAIN)).toBeGreaterThan(plain.indexOf('delete'));
  });

  it('puts them in the right-click menu, and leaves a diagram with one view the menu it had', () => {
    expect(menuIds('orders')).toEqual(expect.arrayContaining([WHERE_ELSE, DRAW_AGAIN, SEPARATE]));
    expect(menuIds('web')).toContain(DRAW_AGAIN);
    expect(menuIds('web')).not.toContain(WHERE_ELSE);

    store.setState({ document: { ...createDocument('Two boxes'), nodes: [part('a', 'Web', 0), part('b', 'API', 300)] } });
    const flat = menuIds('a');
    expect(flat).not.toContain(DRAW_AGAIN);
    expect(flat).not.toContain(WHERE_ELSE);
    expect(flat).not.toContain(SEPARATE);
  });

  it('makes a drawing its own thing', () => {
    select('orders');
    commandsFor(stubContext()).find((command) => command.id === SEPARATE)!.run(stubContext());
    expect(node('orders').same).toBeUndefined();
    expect(idsOf(stubContext(), 'orders')).toEqual([DRAW_AGAIN]);
  });
});

describe('where else is this?', () => {
  it('with one other drawing, goes there by the journey a Junction takes', async () => {
    const { ctx, setViewport } = camera();
    select('orders');
    expect(await goToDrawing(ctx(), { id: 'orders-in-shop', path: ['shop'] }, 'orders')).toBe(true);
    expect(store.getState().path).toEqual(['shop']);
    // One move: the room change is asked to land on the drawing, and nothing flies there after it.
    expect(setViewport).not.toHaveBeenCalled();
    expect(useUiStore.getState().arrival).toMatchObject({ path: ['shop'] });
    // Nothing is left selected, and the way back is on the trail under the names of both places.
    expect(store.getState().selection.nodes).toEqual([]);
    const trail = useUiStore.getState().places;
    expect(trail.stops.map((stop) => stop.label)).toEqual(['Orders · at the top level', 'Orders · inside Shop']);
    expect(trail.stops.map((stop) => stop.focusId)).toEqual(['orders', 'orders-in-shop']);

    expect(await stepTrail(ctx(), -1)).toBe(true);
    expect(store.getState().path).toEqual([]);
  });

  it('runs from the command with one other drawing, and from the Go key', async () => {
    const { ctx } = camera();
    select('orders');
    const command = commandsFor(ctx()).find((entry) => entry.id === WHERE_ELSE)!;
    expect(command.hint).toBe('inside Shop');
    expect(command.shortcut).toBe('G');
    expect(command.run(ctx())).toBeUndefined();
    await vi.waitFor(() => expect(store.getState().path).toEqual(['shop']));

    // G with nothing selected carries on from the drawing just arrived at: back to the first.
    await vi.waitFor(() => expect(useUiStore.getState().places.stops).toHaveLength(2));
    expect(drawingKey(ctx())).toBe(true);
    await vi.waitFor(() => expect(store.getState().path).toEqual([]));
  });

  it('with several, opens the palette on the views and goes nowhere', () => {
    open(true);
    select('orders');
    const ctx = stubContext();
    expect(drawingCommands(ctx, node('orders')).find((command) => command.id === WHERE_ELSE)!.hint).toBe('2 other views');
    expect(drawingKey(ctx)).toBe(true);
    const ui = useUiStore.getState();
    expect(ui.commandPaletteOpen).toBe(true);
    expect(ui.commandPaletteStage?.prompt).toBe('Where else is this?');
    expect(ui.commandPaletteStage?.options.map((option) => [option.title, option.hint])).toEqual([
      ['Inside Shop', undefined],
      ['Inside Depot', undefined],
    ]);
    expect(store.getState().path).toEqual([]);
  });

  it('goes straight to the one named, and says so when there is no other', () => {
    open(true);
    const { ctx } = camera();
    whereElse(ctx(), 'orders', 'orders-in-depot');
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
    return vi.waitFor(() => expect(store.getState().path).toEqual(['depot']));
  });

  it('leaves the Go key alone on a part drawn once, and on nothing', () => {
    expect(drawingKey(stubContext())).toBe(false);
    select('web');
    expect(drawingKey(stubContext())).toBe(false);
    select('memo');
    expect(drawingKey(stubContext())).toBe(false);
  });
});

describe('drawing a part in another view', () => {
  it('holds it through a move between views and places it where the click lands', () => {
    select('web');
    beginDrawingAgain(stubContext(), 'web');
    expect(useUiStore.getState().junctionPlacing).toEqual({ sourceId: 'web', part: true });
    expect(placingNote(store.getState(), 'web')).toMatchObject({ name: 'Storefront', refusal: 'own-view', says: '' });
    expect(placingRefused(store.getState(), useUiStore.getState().junctionPlacing)).toBe(true);

    // In its own view nothing is placed, and it stays in hand.
    expect(placeInHand({ x: 100, y: 500 })).toBe(false);
    expect(useUiStore.getState().junctionPlacing).not.toBeNull();
    expect(store.getState().history.past).toHaveLength(0);

    store.getState().enterInside('shop');
    expect(useUiStore.getState().junctionPlacing).toEqual({ sourceId: 'web', part: true });
    expect(placingNote(store.getState(), 'web')).toMatchObject({ refusal: null });
    expect(placingRefused(store.getState(), useUiStore.getState().junctionPlacing)).toBe(false);

    expect(placeInHand({ x: 400, y: 300 })).toBe(true);
    expect(useUiStore.getState().junctionPlacing).toBeNull();
    const drawn = store.getState().document.nodes.find((candidate) => candidate.same === 'web')!;
    // Centred on the click, and selected.
    expect(drawn.x + drawn.width / 2).toBeCloseTo(400, 0);
    expect(drawn.y + drawn.height / 2).toBeCloseTo(300, 0);
    expect(store.getState().selection.nodes).toEqual([drawn.id]);
    expect(counterpartsOf(file(), drawn.id).map((drawing) => drawing.node.id)).toEqual(['web']);
    expect(store.getState().history.past).toHaveLength(1);
  });

  it('says why where it cannot go: a view that already shows it, and inside itself', () => {
    beginDrawingAgain(stubContext(), 'orders');
    store.getState().enterInside('shop');
    expect(placingNote(store.getState(), 'orders')).toMatchObject({ refusal: 'already-here', says: 'is already in this view' });
    expect(placeInHand({ x: 0, y: 300 })).toBe(false);
    expect(useUiStore.getState().junctionPlacing).not.toBeNull();

    useUiStore.getState().setJunctionPlacing({ sourceId: 'shop', part: true });
    expect(placingNote(store.getState(), 'shop')).toMatchObject({ refusal: 'inside-itself', says: 'can’t go inside itself' });
    expect(placeInHand({ x: 0, y: 300 })).toBe(false);
    expect(store.getState().history.past).toHaveLength(0);
  });

  it('lets go when the part is deleted while in hand', () => {
    beginDrawingAgain(stubContext(), 'web');
    select('web');
    store.getState().deleteSelection();
    expect(placingNote(store.getState(), 'web')).toBeNull();
    expect(placeInHand({ x: 0, y: 0 })).toBe(false);
    expect(useUiStore.getState().junctionPlacing).toBeNull();
  });

  it('is not started on a shared, read-only diagram', () => {
    useUiStore.setState({ readOnly: { sharedTitle: 'Online store' } });
    beginDrawingAgain(stubContext(), 'web');
    expect(useUiStore.getState().junctionPlacing).toBeNull();
  });

  it('still places a linked Junction through the same entry', () => {
    const junction = store.getState().addNode({ type: 'ellipse', x: 0, y: 600, text: 'A' });
    useUiStore.getState().setJunctionPlacing({ sourceId: junction.id });
    expect(placeInHand({ x: 300, y: 600 })).toBe(true);
    expect(store.getState().document.nodes.filter((candidate) => candidate.type === 'ellipse')).toHaveLength(2);
  });
});

describe('look inside, on a drawing whose thing is detailed elsewhere', () => {
  it('keeps its id and says where it goes', () => {
    store.setState({
      document: {
        ...createDocument('Online store'),
        nodes: [
          part('orders', 'Orders', 0, { same: 'orders', inside: room([part('handler', 'Handler', 0)]) }),
          part('shop', 'Shop', 300, { inside: room([part('orders-in-shop', 'Orders', 0, { same: 'orders' })]) }),
        ],
      },
    });
    store.getState().enterInside('shop');
    const ctx = stubContext();
    const [command] = primaryCommandsFor(ctx, node('orders-in-shop'));
    expect(command).toMatchObject({ id: 'look-inside', title: 'Go to where it’s detailed', hint: 'What runs inside Orders, drawn at the top level' });

    store.getState().exitTo(0);
    const plain = primaryCommandsFor(stubContext(), node('orders')).find((entry) => entry.id === 'look-inside')!;
    expect(plain.title).toBe('Look inside');
  });

  it('goes there by the trail, so Back returns to the drawing it was asked on', async () => {
    store.setState({
      document: {
        ...createDocument('Online store'),
        nodes: [
          part('orders', 'Orders', 0, { same: 'orders', inside: room([part('handler', 'Handler', 0)]) }),
          part('shop', 'Shop', 300, { inside: room([part('orders-in-shop', 'Orders', 0, { same: 'orders' })]) }),
        ],
      },
    });
    store.getState().enterInside('shop');
    select('orders-in-shop');
    const { ctx } = camera();
    await lookInsideFrom(ctx(), 'orders-in-shop');
    expect(store.getState().path).toEqual(['orders']);
    expect(store.getState().document.nodes.map((candidate) => candidate.id)).toEqual(['handler']);
    const trail = useUiStore.getState().places;
    expect(trail.stops.map((stop) => stop.label)).toEqual(['Orders · inside Shop', 'inside Orders']);
    expect(trail.stops.map((stop) => stop.focusId)).toEqual(['orders-in-shop', undefined]);

    expect(await stepTrail(ctx(), -1)).toBe(true);
    expect(store.getState().path).toEqual(['shop']);
    expect(await stepTrail(ctx(), 1)).toBe(true);
    expect(store.getState().path).toEqual(['orders']);
  });

  it('steps into a shape with its own inside, or none anywhere, as it always did', async () => {
    const { ctx } = camera();
    await lookInsideFrom(ctx(), 'shop');
    expect(store.getState().path).toEqual(['shop']);
    // On the history, as every move is, and no jump: nothing asks for the way-back controls.
    const places = useUiStore.getState().places;
    expect(places.stops.map((stop) => [stop.kind, stop.label])).toEqual([
      ['room', 'the top level'],
      ['room', 'inside Shop'],
    ]);
    expect(holdsJump(places, places.documentId!)).toBe(false);
  });
});

describe('a click with something in hand', () => {
  const boundary = () => store.getState().addNode({ type: 'group', x: 0, y: 400, width: 600, height: 300, text: 'Fulfilment' });

  it('never places on a shape: the click selects it, which is how the way to a deeper view is chosen', () => {
    beginDrawingAgain(stubContext(), 'web');
    store.getState().enterInside('shop');
    // Shop's view takes the part, and Cart is a shape in it: clicked, nothing is placed.
    expect(placingNote(store.getState(), 'web')).toMatchObject({ refusal: null });
    expect(placeInHand({ x: 300, y: 0 }, 'service')).toBe(false);
    expect(placeInHand({ x: 300, y: 0 }, 'component')).toBe(false);
    expect(placeInHand({ x: 300, y: 0 }, 'sequence')).toBe(false);
    expect(useUiStore.getState().junctionPlacing).toEqual({ sourceId: 'web', part: true });
    expect(store.getState().document.nodes).toHaveLength(2);
    expect(store.getState().history.past).toHaveLength(0);
  });

  it('places on the canvas, and on a Boundary, which is canvas to draw in', () => {
    beginDrawingAgain(stubContext(), 'web');
    store.getState().enterInside('shop');
    expect(placeInHand({ x: 300, y: 300 }, 'group')).toBe(true);
    expect(store.getState().document.nodes.filter((candidate) => candidate.same === 'web')).toHaveLength(1);

    open();
    beginDrawingAgain(stubContext(), 'web');
    store.getState().enterInside('shop');
    expect(placeInHand({ x: 300, y: 300 })).toBe(true);
  });

  it('holds a linked Junction to the same rule', () => {
    const junction = store.getState().addNode({ type: 'ellipse', x: 0, y: 600, text: 'A' });
    boundary();
    useUiStore.getState().setJunctionPlacing({ sourceId: junction.id });
    expect(placeInHand({ x: 300, y: 0 }, 'service')).toBe(false);
    expect(useUiStore.getState().junctionPlacing).toEqual({ sourceId: junction.id });
    expect(placeInHand({ x: 300, y: 500 }, 'group')).toBe(true);
    expect(store.getState().document.nodes.filter((candidate) => candidate.type === 'ellipse')).toHaveLength(2);
  });

  it('places nothing on a diagram that takes no edits, whatever is still in hand', () => {
    store.getState().enterInside('shop');
    for (const lock of [{ historyLens: true }, { flowTrace: { flowId: 'f', steps: [] } as never }, { readOnly: { sharedTitle: 'Online store' } }]) {
      useUiStore.setState({ historyLens: false, flowTrace: null, readOnly: null, ...lock, junctionPlacing: { sourceId: 'web', part: true } });
      expect(placeInHand({ x: 300, y: 300 })).toBe(false);
      expect(placeInHandAtCentre(stubContext())).toBe(false);
    }
    expect(store.getState().document.nodes).toHaveLength(2);
    expect(store.getState().history.past).toHaveLength(0);
    useUiStore.setState({ historyLens: false, flowTrace: null, readOnly: null, junctionPlacing: null });
  });
});

describe('Enter with a part in hand', () => {
  it('places it in the middle of the view when the view takes it', () => {
    beginDrawingAgain(stubContext(), 'web');
    store.getState().enterInside('shop');
    const base = stubContext();
    const ctx = { ...base, camera: { ...base.camera, getViewport: () => ({ x: 100, y: 50, zoom: 2 }), viewWidth: 1000, viewHeight: 600 } };
    expect(placeInHandAtCentre(ctx)).toBe(true);
    const drawn = store.getState().document.nodes.find((candidate) => candidate.same === 'web')!;
    // The middle of a 1000 by 600 view, through a camera at (100, 50) and 200%.
    expect(drawn.x + drawn.width / 2).toBeCloseTo((500 - 100) / 2, 0);
    expect(drawn.y + drawn.height / 2).toBeCloseTo((300 - 50) / 2, 0);
    expect(useUiStore.getState().junctionPlacing).toBeNull();
  });

  it('places nothing where a click would not, and nothing when nothing is in hand', () => {
    expect(placeInHandAtCentre(stubContext())).toBe(false);
    beginDrawingAgain(stubContext(), 'web');
    expect(placeInHandAtCentre(stubContext())).toBe(false);
    expect(useUiStore.getState().junctionPlacing).not.toBeNull();
    expect(store.getState().history.past).toHaveLength(0);
  });
});

describe('what the bar and the canvas read while a part is in hand', () => {
  it('is worked out once for a room and its shapes, and handed back until one of them changes', () => {
    const first = placingNote(store.getState(), 'web');
    expect(placingNote(store.getState(), 'web')).toBe(first);
    // A selection, a camera move, anything that leaves the shapes and the room alone.
    store.getState().setSelection({ nodes: ['shop'], edges: [] });
    expect(placingNote(store.getState(), 'web')).toBe(first);
    // A drag changes the shapes but nothing the note says: the same object, so nothing re-renders.
    store.getState().commitPositions(new Map([['shop', { x: 640, y: 20 }]]));
    expect(placingNote(store.getState(), 'web')).toBe(first);
    store.getState().enterInside('shop');
    expect(placingNote(store.getState(), 'web')).not.toBe(first);
    expect(placingNote(store.getState(), 'web')).toMatchObject({ refusal: null });
    expect(placingRefused(store.getState(), { sourceId: 'web', part: true })).toBe(false);
    expect(placingRefused(store.getState(), null)).toBe(false);
  });
});
