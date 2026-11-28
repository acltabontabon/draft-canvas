import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ElementInspectorPopover } from '../src/canvas/ElementInspectorPopover';
import { createDocument, createNode } from '../src/document/factory';
import { C4_TEXT_TYPES, type DraftNode, type DraftNodeType } from '../src/document/types';
import { fileOf, useEditorStore } from '../src/store/editorStore';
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
    const description = screen.getByRole('textbox', { name: 'Description' });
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
    const description = screen.getByRole('textbox', { name: 'Description' });
    description.focus();
    fireEvent.change(description, { target: { value: 'Takes orders.' } });
    fireEvent.keyDown(description, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Description' })).toBeNull();
    expect(useEditorStore.getState().document.nodes[0]!.description).toBe('Takes orders.');
    expect(screen.getByRole('button', { name: /^Details|Description/ })).toHaveFocus();
  });

  it('keeps arrows and Enter for suggestions before a second Enter moves to Description', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const field = screen.getByRole('combobox', { name: 'Technology' });
    fireEvent.change(field, { target: { value: 'sql' } });
    const options = screen.getAllByRole('option');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    const selected = options[1]!.textContent;
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(field).toHaveValue(selected);
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('aria-expanded', 'false');
    expect(useEditorStore.getState().document.nodes[0]!.technology).toBe(selected);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(screen.getByRole('textbox', { name: 'Description' })).toHaveFocus();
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
