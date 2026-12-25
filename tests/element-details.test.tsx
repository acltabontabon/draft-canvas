import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ElementInspectorPopover } from '../src/canvas/ElementInspectorPopover';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { C4_TEXT_TYPES, type DraftDocument, type DraftEdge, type DraftNode, type DraftNodeType, type SourceEvidence } from '../src/document/types';
import { fileOf, useEditorStore } from '../src/store/editorStore';
import { answerOf } from '../src/store/explore';
import { useUiStore } from '../src/store/uiStore';
import { stubContext } from './commandStubs';

const internal = vi.hoisted(() => ({
  width: 200,
  height: 100,
  internals: { positionAbsolute: { x: 300, y: 300 } },
}));

// jsdom has no canvas layout; keep placement fixed while exercising the real toolbar and store.
vi.mock('@xyflow/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('@xyflow/react')>(),
  useNodesStore: (select: (state: { nodeLookup: Map<string, typeof internal> }) => unknown) =>
    select({ nodeLookup: new Map([['element', internal]]) }),
  useInternalNode: () => internal,
  useReactFlow: () => ({
    getInternalNode: () => internal,
    flowToScreenPosition: (point: { x: number; y: number }) => point,
  }),
}));
vi.mock('../src/canvas/useOverlayPosition', () => ({
  useOverlayPosition: () => ({ target: document.body, placement: 'above' }),
}));

beforeEach(() => {
  useEditorStore.getState().setDocument(createDocument('Details'));
  useUiStore.setState({ depthTransition: null, editingTextId: null, interactionActive: false });
});

function mount(technology = '', type: DraftNodeType = 'service') {
  const node = { ...createNode({ id: 'element', type, x: 300, y: 300, text: 'Orders' }), technology };
  useEditorStore.getState().setDocument({ ...createDocument('Details'), nodes: [node] });
  useEditorStore.setState({ selection: { nodes: [node.id], edges: [] }, mode: 'edit' });
  render(<ElementInspectorPopover buildCommandContext={stubContext} />);
}

describe('element details shortcut', () => {
  it('shows the technology chip and opens details focused on Technology', () => {
    mount('Spring Boot 3');
    const chip = screen.getByRole('button', { name: 'Technology: Spring Boot 3, edit' });
    expect(chip).toHaveTextContent('Spring Boot 3');
    expect(chip.querySelector('svg')).not.toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Technology' })).toBeNull();
    fireEvent.click(chip);
    expect(screen.getByRole('combobox', { name: 'Technology' })).toHaveFocus();
    expect(chip).toHaveAttribute('aria-expanded', 'true');
  });

  it.each(C4_TEXT_TYPES)('offers + Technology on an empty %s', (type) => {
    mount('', type);
    // An icon until a technology is set: its name is "Details", but it spends no label on it.
    const chip = screen.getByRole('button', { name: 'Details' });
    expect(chip).toHaveAttribute('data-empty', 'true');
    expect(chip).toHaveTextContent('');
    fireEvent.click(chip);
    expect(screen.getByRole('combobox', { name: 'Technology' })).toHaveFocus();
  });

  it('offers the other shapes at the foot of its kind menu, and turns into the one chosen', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Service type: Generic' }));
    const offered = screen.getAllByRole('option').map((option) => option.getAttribute('aria-label') ?? option.textContent);
    expect(offered.slice(-4)).toEqual(['Turn into Data Store', 'Turn into Queue', 'Turn into Actor', 'Turn into Component']);
    fireEvent.click(screen.getByRole('option', { name: 'Turn into Queue' }));
    expect(useEditorStore.getState().document.nodes[0]).toMatchObject({ id: 'element', type: 'queue', text: 'Orders' });

    cleanup();
    mount('', 'artifact');
    fireEvent.click(screen.getByRole('button', { name: /^Artifact type/ }));
    expect(screen.queryByText('Turn into')).toBeNull();
  });

  it('uses the shared rich tooltip for the technology control', () => {
    mount();
    const chip = screen.getByRole('button', { name: 'Details' });

    expect(chip).not.toHaveAttribute('title');
    fireEvent.focus(chip);

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveAttribute('data-density', 'rich');
    expect(tooltip).toHaveTextContent('Element details');
    expect(tooltip).toHaveTextContent('Edit the technology and description of this element.');
  });

  it('does not offer the chip on a non-C4 shape', () => {
    mount('', 'note');
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull();
  });

  it('commits custom technology with Enter, moves to Description, and keeps the value after Escape', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const field = screen.getByRole('combobox', { name: 'Technology' });
    fireEvent.change(field, { target: { value: 'Internal runtime' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    const description = screen.getByRole('textbox', { name: 'Why it exists' });
    expect(description).toHaveFocus();
    expect(useEditorStore.getState().document.nodes[0]!.technology).toBe('Internal runtime');
    fireEvent.keyDown(description, { key: 'Escape' });
    expect(screen.queryByRole('combobox', { name: 'Technology' })).toBeNull();
    const chip = screen.getByRole('button', { name: 'Technology: Internal runtime, edit' });
    expect(chip).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(chip);
    expect(screen.getByRole('combobox', { name: 'Technology' })).toHaveValue('Internal runtime');
  });

  it('keeps a description typed but not yet committed when Escape closes the panel, and returns focus', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const description = screen.getByRole('textbox', { name: 'Why it exists' });
    description.focus();
    fireEvent.change(description, { target: { value: 'Takes orders.' } });
    fireEvent.keyDown(description, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Why it exists' })).toBeNull();
    expect(useEditorStore.getState().document.nodes[0]!.description).toBe('Takes orders.');
    expect(screen.getByRole('button', { name: /^Details|Description/ })).toHaveFocus();
  });

  it('keeps arrows and Enter for suggestions before a second Enter moves to Description', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const field = screen.getByRole('combobox', { name: 'Technology' });
    fireEvent.change(field, { target: { value: 'sql' } });
    const options = screen.getAllByRole('option');
    // Nothing in the list is what was typed, so none is marked until an arrow asks for one.
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    const selected = options[1]!.textContent;
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(field).toHaveValue(selected);
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('aria-expanded', 'false');
    expect(useEditorStore.getState().document.nodes[0]!.technology).toBe(selected);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(screen.getByRole('textbox', { name: 'Why it exists' })).toHaveFocus();
    expect(useEditorStore.getState().history.past).toHaveLength(1);
  });

  it('dismisses suggestions with Escape before closing the panel without losing a committed value', () => {
    mount('Spring Boot 3');
    fireEvent.click(screen.getByRole('button', { name: 'Technology: Spring Boot 3, edit' }));
    const field = screen.getByRole('combobox', { name: 'Technology' });
    // Focus alone leaves the list shut, so it never covers the panel; an arrow opens it.
    expect(field).toHaveAttribute('aria-expanded', 'false');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(field).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(field).toHaveAttribute('aria-expanded', 'false');
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('combobox', { name: 'Technology' })).toBeNull();
    expect(useEditorStore.getState().document.nodes[0]!.technology).toBe('Spring Boot 3');
  });

  it('shows an undo without committing the old draft again on blur', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const field = screen.getByRole('combobox', { name: 'Technology' });
    fireEvent.change(field, { target: { value: 'Internal runtime' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    act(() => useEditorStore.getState().undo());
    expect(field).toHaveValue('');
    fireEvent.blur(field);
    expect(useEditorStore.getState().document.nodes[0]!.technology).toBe('');
    expect(useEditorStore.getState().history.past).toHaveLength(0);
  });

  it('keeps the common actions visible without an overflow menu', () => {
    mount();
    expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit text' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeVisible();
  });

  it('keeps a basic shape useful without an overflow menu', () => {
    mount('', 'ellipse');
    expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit text' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeVisible();
  });

  it('uses the shared rich tooltip for shape-native quick actions', () => {
    mount();
    const action = screen.getByRole('button', { name: 'Look inside' });

    expect(action).not.toHaveAttribute('title');
    fireEvent.focus(action);

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveAttribute('data-density', 'rich');
    expect(tooltip).toHaveTextContent('Look inside');
    expect(tooltip).toHaveTextContent('Draw what runs inside Orders');
  });
});

describe('a part drawn in more than one view', () => {
  type Inside = NonNullable<DraftNode['inside']>;
  const room = (nodes: DraftNode[]): Inside => ({ nodes, edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } });
  const service = (id: string, text: string, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type: 'service', x: 300, y: 300, text }), ...extra });
  /** Orders at the top level, and again inside each of `views`, as `other` draws it. */
  function mountShared(views: string[], other: Partial<DraftNode> = {}) {
    const nodes = [
      service('element', 'Orders', { same: 'orders', technology: 'Java' }),
      ...views.map((view, index) => service(`view-${index}`, view, { inside: room([service(`other-${index}`, 'Orders', { same: 'orders', technology: 'Java', ...other })]) })),
    ];
    useEditorStore.getState().setDocument({ ...createDocument('Online store'), nodes });
    useEditorStore.setState({ selection: { nodes: ['element'], edges: [] }, mode: 'edit' });
    useUiStore.setState({ readOnly: null, commandPaletteOpen: false, commandPaletteStage: null });
    render(<ElementInspectorPopover buildCommandContext={stubContext} />);
  }
  const otherIn = (index: number) => fileOf(useEditorStore.getState()).nodes.find((node) => node.id === `view-${index}`)!.inside!.nodes[0]!;
  const line = () => document.querySelector('.dc-element-same');

  it('adds nothing to the popover of a shape that is its own thing', () => {
    mount('Java');
    expect(line()).toBeNull();
    expect(screen.queryByText(/Also drawn/)).toBeNull();
  });

  it('names the other view in one quiet line, and nothing more while the drawings agree', () => {
    mountShared(['Shop']);
    expect(line()).toHaveTextContent(/^Also drawn inside Shop$/);
    expect(screen.getByRole('button', { name: 'inside Shop' })).toBeVisible();
  });

  it('joins the views as a sentence would', () => {
    mountShared(['Shop', 'Depot']);
    expect(line()).toHaveTextContent(/^Also drawn inside Shop and inside Depot$/);
  });

  it('joins three with a comma and an and', () => {
    mountShared(['Shop', 'Depot', 'Returns']);
    expect(line()).toHaveTextContent(/^Also drawn inside Shop, inside Depot and inside Returns$/);
  });

  it('names three views and counts the rest, which opens the list of them', () => {
    mountShared(['Shop', 'Depot', 'Returns', 'Billing']);
    expect(line()).toHaveTextContent(/^Also drawn inside Shop, inside Depot, inside Returns and 1 more$/);
    fireEvent.click(screen.getByRole('button', { name: '1 more' }));
    const ui = useUiStore.getState();
    expect(ui.commandPaletteOpen).toBe(true);
    expect(ui.commandPaletteStage?.options.map((option) => option.title)).toEqual(['Inside Shop', 'Inside Depot', 'Inside Returns', 'Inside Billing']);
  });

  it('says what it is called elsewhere, and settles the name either way', () => {
    mountShared(['Shop'], { text: 'Order service' });
    expect(line()).toHaveTextContent('Called “Order service” elsewhere');
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Keep this name here' })));
    expect(line()).toHaveTextContent('Keeps its own name here');
    expect(line()).not.toHaveTextContent('Called');
    expect(otherIn(0).text).toBe('Order service');

    act(() => fireEvent.click(screen.getByRole('button', { name: 'Use the shared name' })));
    expect(useEditorStore.getState().document.nodes[0]!.text).toBe('Order service');
    expect(line()).toHaveTextContent(/^Also drawn inside Shop$/);
  });

  it('writes this name on the others when asked to', () => {
    mountShared(['Shop'], { text: 'Order service' });
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Use this name everywhere' })));
    expect(otherIn(0).text).toBe('Orders');
    expect(line()).toHaveTextContent(/^Also drawn inside Shop$/);
  });

  it('says which other fields differ, and uses this drawing everywhere', () => {
    mountShared(['Shop'], { technology: 'Kotlin', serviceKind: 'api' });
    expect(line()).toHaveTextContent('Differs elsewhere: technology / kind');
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Use this everywhere' })));
    expect(otherIn(0).technology).toBe('Java');
    expect(otherIn(0).serviceKind).toBe('generic');
    expect(line()).toHaveTextContent(/^Also drawn inside Shop$/);
  });

  it('offers no way to change a shared, read-only diagram', () => {
    mountShared(['Shop'], { text: 'Order service' });
    expect(screen.getByRole('button', { name: 'Use this name everywhere' })).toBeVisible();
    act(() => useUiStore.setState({ readOnly: { sharedTitle: 'Online store' } }));
    expect(screen.queryByRole('button', { name: 'Use this name everywhere' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Keep this name here' })).toBeNull();
    act(() => useUiStore.setState({ readOnly: null }));
  });
});

describe('what there is to explore about a part', () => {
  const part = (id: string, text: string, type: DraftNodeType = 'service', extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type, x: 300, y: 300, text }), ...extra });
  const arrow = (id: string, source: string, target: string, extra: Partial<DraftEdge> = {}): DraftEdge => ({ ...createEdge({ id, source, target, semantic: 'calls', semanticsOrigin: 'explicit' }), ...extra });
  const seen = (path: string): SourceEvidence => ({ path, basis: 'observed' });
  const explore = () => document.querySelector('.dc-element-explore');
  const said = () => explore()!.textContent;
  const item = (name: string | RegExp) => screen.getByRole('button', { name });
  const editor = () => useEditorStore.getState();

  /** `element` (Orders) selected, among `others`, joined by `edges`. */
  function mountAmong(others: DraftNode[], edges: DraftEdge[], rest: Partial<DraftDocument> = {}, element: Partial<DraftNode> = {}) {
    editor().setDocument({ ...createDocument('Online store'), nodes: [part('element', 'Orders', 'service', element), ...others], edges, ...rest });
    useEditorStore.setState({ selection: { nodes: ['element'], edges: [] }, mode: 'edit' });
    useUiStore.setState({ readOnly: null, commandPaletteOpen: false, commandPaletteStage: null });
    render(<ElementInspectorPopover buildCommandContext={stubContext} />);
  }
  const ledger = part('ledger', 'Ledger', 'database');
  const archive = part('archive', 'Archive', 'database');
  const shop = part('shop', 'Shop');
  const shopper = part('shopper', 'Shopper', 'actor');
  /** Shopper → Shop → Orders → Ledger → Archive: Orders in the middle, with more beyond it each way. */
  const chain = { others: [ledger, archive, shop, shopper], edges: [arrow('e1', 'element', 'ledger'), arrow('e2', 'ledger', 'archive'), arrow('e3', 'shop', 'element'), arrow('e4', 'shopper', 'shop')] };
  const room = (nodes: DraftNode[]) => ({ nodes, edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } });

  it('shows nothing for a lone shape', () => {
    mount();
    expect(explore()).toBeNull();
    expect(screen.queryByText(/Reaches|Reached by|flow|reference|parts? inside/)).toBeNull();
  });

  it.each(['note', 'text', 'code', 'group', 'ellipse'] as const)('shows nothing for a %s, even with a line to a part', (type) => {
    editor().setDocument({ ...createDocument('Online store'), nodes: [part('element', 'Remember', type), ledger], edges: [arrow('e1', 'element', 'ledger')] });
    useEditorStore.setState({ selection: { nodes: ['element'], edges: [] }, mode: 'edit' });
    render(<ElementInspectorPopover buildCommandContext={stubContext} />);
    expect(screen.getByRole('toolbar', { name: 'Element options' })).toBeVisible();
    expect(explore()).toBeNull();
  });

  it('says nothing about two boxes and an arrow, on either of them', () => {
    mountAmong([ledger], [arrow('e1', 'element', 'ledger')]);
    expect(explore()).toBeNull();
    cleanup();
    mountAmong([shop], [arrow('e1', 'shop', 'element')]);
    expect(explore()).toBeNull();
    cleanup();
    // A line with no arrow is one neighbour each way, and no more than that.
    mountAmong([shop], [arrow('e1', 'shop', 'element', { directed: false })]);
    expect(explore()).toBeNull();
  });

  it('says nothing about a hub whose neighbours are all there is', () => {
    const spokes = ['a', 'b', 'c', 'd', 'e'].map((id) => part(id, id.toUpperCase()));
    mountAmong([...spokes, shop], [...spokes.map((spoke) => arrow(`to-${spoke.id}`, 'element', spoke.id)), arrow('from-shop', 'shop', 'element')]);
    expect(explore()).toBeNull();
  });

  it('says a direction only where the answer goes past the neighbours, with the number the focus will count', () => {
    // Orders → Ledger → Archive: two things reached from the first, two reaching the last, and
    // the one in the middle has a neighbour on each side and nothing beyond either.
    mountAmong([ledger, archive], [arrow('e1', 'element', 'ledger'), arrow('e2', 'ledger', 'archive')]);
    expect(said()).toBe('Reaches 2');
    act(() => fireEvent.click(item('Reaches 2')));
    expect(answerOf(editor(), editor().focus.question)!.parts).toBe(2);
    act(() => editor().exitFocus());
    cleanup();
    mountAmong([shop, shopper], [arrow('e1', 'shop', 'element'), arrow('e2', 'shopper', 'shop')]);
    expect(said()).toBe('Reached by 2');
    cleanup();
    mountAmong([shop, ledger], [arrow('e1', 'shop', 'element'), arrow('e2', 'element', 'ledger')]);
    expect(explore()).toBeNull();
  });

  it('counts parts only, with a Boundary an arrow reaches as something that can lie beyond', () => {
    const zone = part('zone', 'Zone', 'group');
    // Orders → Zone and nothing more: a neighbour in plain sight, and no part to count.
    mountAmong([zone, part('held', 'Held', 'service', { parentId: 'zone' })], [arrow('e1', 'element', 'zone')]);
    expect(explore()).toBeNull();
    cleanup();
    // Orders → Ledger → Zone: the Boundary is beyond the neighbour, and the number is the one part.
    mountAmong([ledger, zone], [arrow('e1', 'element', 'ledger'), arrow('e2', 'ledger', 'zone')]);
    expect(said()).toBe('Reaches 1');
    act(() => fireEvent.click(item('Reaches 1')));
    expect(answerOf(editor(), editor().focus.question)).toMatchObject({ parts: 1, boundaries: 1 });
    act(() => editor().exitFocus());
    cleanup();
    // Orders → Zone → another Boundary: beyond the neighbour, but no part at all, so nothing to count.
    mountAmong([zone, part('region', 'Region', 'group')], [arrow('e1', 'element', 'zone'), arrow('e2', 'zone', 'region')]);
    expect(explore()).toBeNull();
  });

  it('counts a neighbour drawn only in another view as beyond what this one shows', () => {
    // Orders is drawn again inside Shop, and its only arrow is drawn there: nothing on this canvas says so.
    const inside = { ...room([part('other', 'Orders', 'service', { same: 'orders' }), part('stock', 'Stock', 'database')]), edges: [arrow('e1', 'other', 'stock')] };
    mountAmong([part('shop', 'Shop', 'service', { inside })], [], {}, { same: 'orders' });
    expect(said()).toBe('Reaches 1');
    // On the line above "Also drawn …", as one block.
    expect(explore()!.nextElementSibling).toHaveClass('dc-element-same');
    expect(explore()!.nextElementSibling).toHaveTextContent(/^Also drawn inside Shop$/);
    act(() => fireEvent.click(item('Reaches 1')));
    expect(answerOf(editor(), editor().focus.question)).toMatchObject({ parts: 1, away: ['stock'] });
    act(() => editor().exitFocus());
  });

  it('leads with the parts inside, counting parts and not notes or Junctions, and goes there as Look inside does', async () => {
    const inside = room([part('intake', 'Intake', 'component'), part('picking', 'Picking', 'component'), part('jobs', 'Jobs', 'queue'), part('memo', 'Remember', 'note'), part('fan', '', 'ellipse')]);
    mountAmong([], [], {}, { inside });
    expect(said()).toBe('3 parts inside');
    expect(item('3 parts inside')).toHaveAttribute('title', 'Look inside');
    await act(async () => {
      fireEvent.click(item('3 parts inside'));
    });
    await vi.waitFor(() => expect(editor().path).toEqual(['element']));
    cleanup();
    mountAmong([], [], {}, { inside: room([part('intake', 'Intake', 'component'), part('memo', 'Remember', 'note')]) });
    expect(said()).toBe('1 part inside');
    cleanup();
    // Only notes inside: nothing to count.
    mountAmong([], [], {}, { inside: room([part('memo', 'Remember', 'note')]) });
    expect(explore()).toBeNull();
  });

  it('counts what is inside the part wherever it is taken apart, and says where the click leads', () => {
    const detail = room([part('intake', 'Intake', 'component'), part('picking', 'Picking', 'component')]);
    mountAmong([part('shop', 'Shop', 'service', { inside: room([part('other', 'Orders', 'service', { same: 'orders', inside: detail })]) })], [], {}, { same: 'orders' });
    expect(said()).toBe('2 parts inside');
    expect(item('2 parts inside')).toHaveAttribute('title', 'Go to where it’s detailed');
  });

  it('joins them with a middle dot, in one order', () => {
    mountAmong(
      chain.others,
      chain.edges,
      {
        flows: [
          { id: 'f1', title: 'Checkout', steps: [{ id: 's1', edgeId: 'e3' }] },
          { id: 'f2', title: 'Refund', steps: [{ id: 's2', edgeId: 'e1' }] },
        ],
      },
      { evidence: [seen('src/orders.ts'), seen('docs/orders.md')], inside: room([part('intake', 'Intake', 'component')]) },
    );
    expect(said()).toBe('1 part inside · Reaches 2 · Reached by 2 · In 2 flows · 2 references');
    // Under the buttons, and nowhere among them.
    expect(explore()!.previousElementSibling).toHaveClass('dc-element-action-row');
  });

  it('says a flow and a reference on their own, with no arrows to speak of', () => {
    // In a flow by being named in a step, with no connector at all.
    mountAmong([], [], { flows: [{ id: 'f1', title: 'Checkout', steps: [{ id: 's1', extraNodeIds: ['element'] }] }] });
    expect(said()).toBe('In 1 flow');
    cleanup();
    mountAmong([], [], {}, { evidence: [seen('src/orders.ts')] });
    expect(said()).toBe('1 reference');
  });

  it('titles each item with the question the palette asks, and opens no tooltip over the shape', () => {
    mountAmong(chain.others, chain.edges, { flows: [{ id: 'f1', title: 'Checkout', steps: [{ id: 's1', edgeId: 'e1' }] }] }, { evidence: [seen('src/orders.ts')] });
    expect(item('Reaches 2')).toHaveAttribute('title', 'What does this reach?');
    expect(item('Reached by 2')).toHaveAttribute('title', 'What reaches this?');
    expect(item('In 1 flow')).toHaveAttribute('title', 'Which flows include this?');
    expect(item('1 reference')).toHaveAttribute('title', 'Show what it cites, in Details');
    fireEvent.focus(item('Reaches 2'));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('answers a direction as a focus, flips to the other, and leaves on a second press', () => {
    mountAmong(chain.others, chain.edges);
    const selection = editor().selection;
    act(() => fireEvent.click(item('Reaches 2')));
    expect(editor().focus).toMatchObject({ active: true, nodeIds: ['element', 'ledger', 'archive'], edgeIds: ['e1', 'e2'], question: { ask: 'reaches', nodeId: 'element' } });
    expect(item('Reaches 2')).toHaveAttribute('aria-pressed', 'true');
    expect(item('Reached by 2')).toHaveAttribute('aria-pressed', 'false');
    // The line stays where it is while the focus is on.
    act(() => fireEvent.click(item('Reached by 2')));
    expect(editor().focus).toMatchObject({ active: true, nodeIds: ['element', 'shop', 'shopper'], edgeIds: ['e3', 'e4'], question: { ask: 'reachedBy' } });
    expect(item('Reached by 2')).toHaveAttribute('aria-pressed', 'true');
    act(() => fireEvent.click(item('Reached by 2')));
    expect(editor().focus.active).toBe(false);
    expect(editor().selection).toBe(selection);
    expect(editor().history.past).toHaveLength(0);
  });

  it('shows the one flow as the lens, and several as a list of those flows', () => {
    const flows = [
      { id: 'f1', title: 'Checkout', steps: [{ id: 's1', edgeId: 'e1' }] },
      { id: 'f2', title: 'Stocktake', steps: [{ id: 's2', edgeId: 'e9' }] },
    ];
    mountAmong([ledger, shop], [arrow('e1', 'element', 'ledger'), arrow('e9', 'shop', 'ledger')], { flows });
    act(() => fireEvent.click(item('In 1 flow')));
    expect(editor().selectedFlowId).toBe('f1');
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
    cleanup();
    mountAmong([ledger, shop], [arrow('e1', 'element', 'ledger'), arrow('e9', 'shop', 'ledger')], { flows: [...flows, { id: 'f3', title: 'Refund', steps: [{ id: 's3', edgeId: 'e1' }] }] });
    act(() => fireEvent.click(item('In 2 flows')));
    expect(editor().selectedFlowId).toBeNull();
    expect(useUiStore.getState().commandPaletteStage?.options.map((option) => option.title)).toEqual(['Checkout', 'Refund']);
  });

  it('opens Details on the references, already unfolded, without taking the keyboard to a field', () => {
    mountAmong([], [], {}, { evidence: [seen('src/orders.ts'), seen('docs/orders.md')] });
    expect(screen.queryByText('Source evidence (2)')).toBeNull();
    fireEvent.click(item('2 references'));
    expect(screen.getByRole('button', { name: 'Details' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Source evidence (2)').closest('details')).toHaveAttribute('open');
    expect(screen.getByRole('combobox', { name: 'Technology' })).not.toHaveFocus();
    // Opened from its own chip, Details is as it always was: the field focused, the evidence folded.
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByRole('combobox', { name: 'Technology' })).toHaveFocus();
    expect(screen.getByText('Source evidence (2)').closest('details')).not.toHaveAttribute('open');
  });

  it('counts the references of every drawing of the part, and shows those', () => {
    const inside = room([part('other', 'Orders', 'service', { same: 'orders', evidence: [seen('docs/orders.md')] })]);
    mountAmong([part('shop', 'Shop', 'service', { inside })], [], {}, { same: 'orders', evidence: [seen('src/orders.ts')] });
    fireEvent.click(item('2 references'));
    expect(screen.getByText('src/orders.ts')).toBeVisible();
    expect(screen.getByText('docs/orders.md')).toBeVisible();
  });

  // Asking is reading, not editing: it stays usable where the diagram takes no edits. (A diagram
  // opened read-only is shown in the viewer, which carries this same line: `e2e/viewer.spec.ts`.)
  it('stays usable while the diagram takes no edits', () => {
    mountAmong(chain.others, chain.edges);
    act(() => useUiStore.setState({ historyLens: true }));
    act(() => fireEvent.click(item('Reaches 2')));
    expect(editor().focus).toMatchObject({ active: true, question: { ask: 'reaches', nodeId: 'element' } });
    act(() => {
      editor().exitFocus();
      useUiStore.setState({ historyLens: false });
    });
  });
});

describe('the quick actions follow the shape’s name', () => {
  it('says whose inside "Look inside" draws once the shape has been named', () => {
    const node = createNode({ id: 'element', type: 'service', x: 300, y: 300, text: '' });
    useEditorStore.getState().setDocument({ ...createDocument('Details'), nodes: [node] });
    useEditorStore.setState({ selection: { nodes: [node.id], edges: [] }, mode: 'edit' });
    render(<ElementInspectorPopover buildCommandContext={stubContext} />);
    fireEvent.focus(screen.getByRole('button', { name: 'Look inside' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Draw what runs inside Service');
    fireEvent.blur(screen.getByRole('button', { name: 'Look inside' }));
    // Named a moment later, as a new shape always is: the tooltip used to go on saying "Service".
    act(() => useEditorStore.getState().updateNodeById('element', { text: 'Orders' }, 'Rename'));
    fireEvent.focus(screen.getByRole('button', { name: 'Look inside' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Draw what runs inside Orders');
  });
});
