import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FlowPanel } from '../src/ui/Editor/FlowPanel';
import { createDocument } from '../src/document/factory';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';


/**
 * The Flows panel is the one surface for flows, so its interaction contract is pinned here:
 * creating a flow lands you in its name field, naming is Enter-to-commit / Escape-to-keep, rows
 * select on click and on Enter, F2 renames, Delete deletes, and an empty flow can't be presented.
 */
function reset() {
  onPresent.mockClear();
  __resetInteraction();
  useEditorStore.setState({
    document: createDocument('Flow panel'),
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    clipboard: null,
    revision: 0,
    mode: 'edit',
    flowPlayback: { active: false, flowId: null, step: 0 },
    focus: { active: false, nodeIds: [], edgeIds: [] },
    selectedFlowId: null,
  });
  useUiStore.setState({ flowPanelOpen: true, flowRenameRequestId: null, readOnly: null });
}

const onPresent = vi.fn();

function mount() {
  return render(<ReactFlowProvider><FlowPanel onPresent={onPresent} /></ReactFlowProvider>);
}

function addConnectedPair() {
  const state = useEditorStore.getState();
  const a = state.addNode({ type: 'service', x: 0, y: 0, text: 'A' });
  const b = state.addNode({ type: 'service', x: 300, y: 0, text: 'B' });
  return state.connect(a.id, b.id)!;
}

function rowFor(title: string): HTMLElement {
  return screen.getByText(title).closest('.dc-flow-item') as HTMLElement;
}

describe('FlowPanel', () => {
  beforeEach(reset);

  it('keeps shared flow navigation available but does not offer edits that cannot save', () => {
    const edge = addConnectedPair();
    const state = useEditorStore.getState();
    const id = state.createFlow('Shared flow')!;
    state.addEdgeToFlow(id, edge.id);
    useUiStore.setState({ readOnly: { sharedTitle: 'Shared diagram' } });
    mount();
    expect(screen.queryByRole('button', { name: 'New flow' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Rename Shared flow' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete Shared flow' })).toBeDisabled();
    fireEvent.doubleClick(screen.getByText('Shared flow'));
    fireEvent.keyDown(rowFor('Shared flow'), { key: 'F2' });
    expect(screen.queryByLabelText('Flow name')).toBeNull();
    fireEvent.keyDown(rowFor('Shared flow'), { key: 'Delete' });
    expect(useEditorStore.getState().document.flows).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    expect(screen.getByRole('button', { name: 'Remove step 1' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Present Shared flow' })).toBeEnabled();
  });

  it('teaches the concept when there are no flows and offers New flow as the one action', () => {
    mount();
    expect(screen.getByText('Tell a story through your diagram.')).toBeTruthy();
    expect(screen.queryByLabelText('New flow')).toBeNull(); // no header "+" — the empty state's own button is enough
    expect(screen.getByRole('button', { name: 'New flow' })).toBeTruthy();
  });

  it('creating a flow selects it, expands it, and opens its name field with the default selected', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'New flow' }));

    const input = screen.getByLabelText('Flow name') as HTMLInputElement;
    expect(input.value).toBe('Untitled flow');
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe('Untitled flow'.length);
    const flowId = useEditorStore.getState().document.flows[0]!.id;
    expect(useEditorStore.getState().selectedFlowId).toBe(flowId);
    expect(screen.getByText(/No steps yet/)).toBeTruthy();
  });

  it('does not pull focus onto a flow row when a rename ends, so Delete never means "delete this flow"', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'New flow' }));
    const input = screen.getByLabelText('Flow name') as HTMLInputElement;
    // Clicking the canvas: the field commits on blur, and focus goes wherever the click landed.
    fireEvent.blur(input);

    expect(screen.queryByLabelText('Flow name')).toBeNull();
    expect(document.activeElement?.closest('.dc-flow-item')).toBeNull();
    expect(useEditorStore.getState().document.flows).toHaveLength(1);
  });

  it('Enter commits the typed name and Escape keeps the old one', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'New flow' }));
    const input = screen.getByLabelText('Flow name') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Checkout' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    expect(useEditorStore.getState().document.flows[0]!.title).toBe('Checkout');
    expect(screen.queryByLabelText('Flow name')).toBeNull();

    fireEvent.doubleClick(screen.getByText('Checkout'));
    const again = screen.getByLabelText('Flow name') as HTMLInputElement;
    fireEvent.change(again, { target: { value: 'Refund' } });
    fireEvent.keyDown(again, { key: 'Escape' });
    fireEvent.blur(again);
    expect(useEditorStore.getState().document.flows[0]!.title).toBe('Checkout');
    expect(screen.queryByLabelText('Flow name')).toBeNull();
  });

  it('a New flow request from elsewhere opens the panel row in rename mode, once', () => {
    const flowId = useEditorStore.getState().createFlow('Checkout')!;
    mount();
    act(() => useUiStore.getState().requestFlowRename(flowId));
    expect(screen.getByLabelText('Flow name')).toBeTruthy();
    expect(useUiStore.getState().flowRenameRequestId).toBeNull();
  });

  it('clicking a row makes it the active flow, and Whole diagram clears it', () => {
    const checkout = useEditorStore.getState().createFlow('Checkout')!;
    useEditorStore.getState().createFlow('Refund');
    mount();

    fireEvent.click(screen.getByText('Checkout'));
    expect(useEditorStore.getState().selectedFlowId).toBe(checkout);
    expect(rowFor('Checkout').dataset.selected).toBe('true');

    fireEvent.click(screen.getByText('Whole diagram'));
    expect(useEditorStore.getState().selectedFlowId).toBeNull();
    expect(screen.getByText('Whole diagram').closest('.dc-flow-row')?.getAttribute('data-selected')).toBe('true');
  });

  it('offers tracing once, in the footer: a new flow always, more steps only for the chosen flow', () => {
    useUiStore.setState({ flowTrace: null });
    const checkout = useEditorStore.getState().createFlow('Checkout')!;
    useEditorStore.getState().createFlow('Refund');
    mount();

    // Nothing chosen: one way to trace, and no per-row links however many flows there are.
    expect(screen.getAllByRole('button', { name: 'Trace a flow' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /^Trace more steps/ })).toBeNull();

    fireEvent.click(screen.getByText('Checkout'));
    expect(screen.getAllByRole('button', { name: /^Trace more steps/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Trace more steps: Checkout' }));
    expect(useUiStore.getState().flowTrace?.flowId).toBe(checkout);
    useUiStore.setState({ flowTrace: null });
  });

  it('a shared diagram shows no tracing footer', () => {
    useEditorStore.getState().createFlow('Checkout');
    useUiStore.setState({ readOnly: { sharedTitle: 'Shared diagram' } });
    mount();
    expect(screen.queryByRole('button', { name: 'Trace a flow' })).toBeNull();
  });

  it('is fully keyboard-driven: Enter selects, F2 renames, Delete deletes, Escape closes', () => {
    const checkout = useEditorStore.getState().createFlow('Checkout')!;
    mount();
    const row = rowFor('Checkout');

    act(() => row.focus());
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(useEditorStore.getState().selectedFlowId).toBe(checkout);

    fireEvent.keyDown(row, { key: 'F2' });
    expect(screen.getByLabelText('Flow name')).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText('Flow name'), { key: 'Escape' }); // blur() fires synchronously
    expect(screen.queryByLabelText('Flow name')).toBeNull();

    fireEvent.keyDown(rowFor('Checkout'), { key: 'Delete' });
    expect(useEditorStore.getState().document.flows).toHaveLength(0);
    expect(useEditorStore.getState().selectedFlowId).toBeNull();

    // Back in the empty state — Escape anywhere in the panel closes it.
    fireEvent.keyDown(screen.getByRole('button', { name: 'New flow' }), { key: 'Escape' });
    expect(useUiStore.getState().flowPanelOpen).toBe(false);
  });

  it('deleting a flow offers an Undo that restores it, until something else changes', () => {
    useUiStore.setState({ toasts: [] });
    useEditorStore.getState().createFlow('Checkout');
    mount();
    fireEvent.keyDown(rowFor('Checkout'), { key: 'Delete' });
    expect(useEditorStore.getState().document.flows).toHaveLength(0);

    const [toast] = useUiStore.getState().toasts;
    expect(toast?.message).toContain('Checkout');
    act(() => toast!.action!.run());
    expect(useEditorStore.getState().document.flows.map((flow) => flow.title)).toEqual(['Checkout']);

    // Deleted again, then another edit lands: the stale Undo must not revert that edit instead.
    fireEvent.keyDown(rowFor('Checkout'), { key: 'Delete' });
    const stale = useUiStore.getState().toasts.at(-1)!;
    act(() => {
      useEditorStore.getState().createFlow('Refunds');
    });
    act(() => stale.action!.run());
    expect(useEditorStore.getState().document.flows.map((flow) => flow.title)).toEqual(['Refunds']);
  });

  it('is a tree, as the Outline is: treeitems with aria-expanded, steps in a group of their own, one row in the Tab order', () => {
    const edge = addConnectedPair();
    const state = useEditorStore.getState();
    const checkout = state.createFlow('Checkout')!;
    state.addEdgeToFlow(checkout, edge.id);
    state.createFlow('Refund');
    mount();
    const tree = screen.getByRole('tree', { name: 'Flows' });
    // The old listbox made its options' buttons and step list presentational; a tree keeps them.
    expect(screen.queryByRole('listbox')).toBeNull();
    const items = screen.getAllByRole('treeitem', { name: /./ }).filter((item) => item.getAttribute('aria-level') === '1');
    expect(items.map((item) => item.getAttribute('aria-label'))).toEqual([
      'Whole diagram, everything, nothing dimmed',
      'Checkout, 1 step',
      'Refund, no steps',
    ]);
    expect(items[1]!.getAttribute('aria-expanded')).toBe('false');
    expect(items[0]!.hasAttribute('aria-expanded')).toBe(false); // nothing to open under "Whole diagram"
    // Roving tabindex: the chosen row, or "Whole diagram" while none is.
    expect(items.map((item) => item.tabIndex)).toEqual([0, -1, -1]);

    fireEvent.click(within(items[1]!).getByRole('button', { name: 'Expand' }));
    const group = within(tree).getByRole('group');
    const steps = within(group).getAllByRole('treeitem');
    expect(steps).toHaveLength(1);
    expect(steps[0]!.getAttribute('aria-level')).toBe('2');
    expect(steps[0]!.getAttribute('aria-label')).toBe('Step 1: A → B, calls');
    expect(within(steps[0]!).getByRole('button', { name: 'Remove step 1' })).toBeTruthy();

    // Focus moves the tab stop with it; arrows still walk the rows.
    act(() => items[2]!.focus());
    expect(items.map((item) => item.tabIndex)).toEqual([-1, -1, 0]);
    fireEvent.keyDown(items[2]!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[1]);
  });

  it('Right and Left expand and collapse a focused flow row', () => {
    useEditorStore.getState().createFlow('Checkout');
    mount();
    const row = rowFor('Checkout');
    act(() => row.focus());
    expect(row.getAttribute('aria-expanded')).toBe('false');
    fireEvent.keyDown(row, { key: 'ArrowRight' });
    expect(rowFor('Checkout').getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(rowFor('Checkout'), { key: 'ArrowLeft' });
    expect(rowFor('Checkout').getAttribute('aria-expanded')).toBe('false');
  });

  it('keys it consumes never reach the window, keys it does not still do', () => {
    useEditorStore.getState().createFlow('Checkout');
    mount();
    const seen: string[] = [];
    const listener = (event: KeyboardEvent) => seen.push(event.key);
    window.addEventListener('keydown', listener);
    const row = rowFor('Checkout');
    fireEvent.keyDown(row, { key: 'F2' });
    fireEvent.keyDown(row, { key: 's' });
    window.removeEventListener('keydown', listener);
    expect(seen).toEqual(['s']);
  });

  it("row keys belong to the row: Delete on a step's own button keeps the flow, and nothing reaches the canvas", () => {
    const edge = addConnectedPair();
    const checkout = useEditorStore.getState().createFlow('Checkout')!;
    useEditorStore.getState().addEdgeToFlow(checkout, edge.id);
    mount();
    fireEvent.keyDown(rowFor('Checkout'), { key: 'ArrowRight' });
    const removeStep = screen.getByRole('button', { name: 'Remove step 1' });

    const seen: string[] = [];
    const listener = (event: KeyboardEvent) => seen.push(event.key);
    window.addEventListener('keydown', listener);
    for (const key of ['Delete', 'Backspace', 'F2', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
      fireEvent.keyDown(removeStep, { key });
    }
    // The Whole diagram row has no flow to delete — its Delete must not fall through to the canvas either.
    fireEvent.keyDown(screen.getByText('Whole diagram').closest('.dc-flow-row')!, { key: 'Delete' });
    window.removeEventListener('keydown', listener);

    expect(useEditorStore.getState().document.flows.map((flow) => flow.steps.length)).toEqual([1]);
    expect(screen.queryByLabelText('Flow name')).toBeNull();
    expect(seen).toEqual([]);
  });

  it('pluralizes step counts and only offers Present once a flow has a step', () => {
    const edge = addConnectedPair();
    const checkout = useEditorStore.getState().createFlow('Checkout')!;
    mount();

    expect(screen.getByText('no steps')).toBeTruthy();
    const present = screen.getByRole('button', { name: 'Present Checkout' }) as HTMLButtonElement;
    expect(present.disabled).toBe(true);
    expect(present.title).toBe('Add a step first');

    act(() => useEditorStore.getState().addEdgeToFlow(checkout, edge.id));
    expect(screen.getByText('1 step')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Present Checkout' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('+ Selection spotlights the whole selection in one undo step', () => {
    const edge = addConnectedPair();
    const extra = useEditorStore.getState().addNode({ type: 'note', x: 0, y: 200 });
    const checkout = useEditorStore.getState().createFlow('Checkout')!;
    useEditorStore.getState().addEdgeToFlow(checkout, edge.id);
    const { source, target } = edge;
    useEditorStore.getState().setSelection({ nodes: [source, target, extra.id], edges: [edge.id] });
    mount();

    fireEvent.click(screen.getByLabelText('Expand'));
    fireEvent.click(screen.getByRole('button', { name: 'More for step 1' }));
    const pastBefore = useEditorStore.getState().history.past.length;
    fireEvent.click(screen.getByRole('button', { name: '+ Selection' }));

    const stepOf = () => useEditorStore.getState().document.flows[0]!.steps[0]!;
    expect(stepOf().extraNodeIds?.length).toBeGreaterThan(0);
    expect(useEditorStore.getState().history.past.length).toBe(pastBefore + 1);
    act(() => useEditorStore.getState().undo());
    expect(stepOf().extraNodeIds ?? []).toEqual([]);
    expect(stepOf().extraEdgeIds ?? []).toEqual([]);
  });

  it('lists steps as Source → Target with the connector label as a quiet detail', () => {
    const edge = addConnectedPair();
    useEditorStore.getState().updateEdgeLabel(edge.id, 'calls');
    const checkout = useEditorStore.getState().createFlow('Checkout')!;
    useEditorStore.getState().addEdgeToFlow(checkout, edge.id);
    mount();

    fireEvent.click(screen.getByLabelText('Expand'));
    // Who to whom is one control (it selects the connector); what the step says is the one beside
    // it, where a caption is written. Together they read as the row always did.
    const step = screen.getByRole('button', { name: /^A.*B$/ });
    expect(step.textContent).toBe('A → B');
    expect(step.parentElement?.textContent).toBe('A → B calls');
    expect(screen.getByRole('treeitem', { name: 'Step 1: A → B, calls' })).toBeTruthy();
    fireEvent.click(step);
    expect(useEditorStore.getState().selection.edges).toEqual([edge.id]);
  });
});
