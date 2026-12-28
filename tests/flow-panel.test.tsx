import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ReactFlowProvider, useReactFlowStoreApi } from '@xyflow/react';
import { StrictMode, useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FlowPanel } from '../src/ui/Editor/FlowPanel';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftFlow, DraftNode, DraftStepEnter } from '../src/document/types';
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

  // Was: the focus fell to the page with the row or field it was on, and the next key was the canvas's.
  describe('keeps the focus in the panel', () => {
    const focused = () => document.activeElement as HTMLElement;
    const settled = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    const twoFlows = () => {
      const edge = addConnectedPair();
      const state = useEditorStore.getState();
      const id = state.createFlow('First')!;
      state.addEdgeToFlow(id, edge.id);
      state.createFlow('Second');
      mount();
    };
    const row = (title: string) => rowFor(title).querySelector<HTMLElement>('.dc-flow-row') ?? rowFor(title).closest<HTMLElement>('.dc-flow-row')!;

    it('on the next row when a flow is deleted from the keyboard, and on New flow after the last', async () => {
      twoFlows();
      row('First').focus();
      fireEvent.keyDown(row('First'), { key: 'Delete' });
      await settled();
      expect(focused()).toBe(row('Second'));
      fireEvent.keyDown(row('Second'), { key: 'Delete' });
      await settled();
      expect(focused()).not.toBe(document.body);
      expect(focused().closest('.dc-flow-panel')).not.toBeNull();
    });

    it.each(['Enter', 'Escape'])('on the flow’s row when its name is finished with %s', async (key) => {
      twoFlows();
      row('Second').focus();
      fireEvent.keyDown(row('Second'), { key: 'F2' });
      fireEvent.keyDown(screen.getByLabelText('Flow name'), { key });
      await settled();
      expect(focused()).toBe(row('Second'));
    });

    it('on the caption when its words are finished', async () => {
      twoFlows();
      fireEvent.click(within(rowFor('First')).getByRole('button', { name: 'Expand' }));
      fireEvent.click(document.querySelector('.dc-flow-step-caption')!);
      const field = screen.getByLabelText('Caption for step 1');
      fireEvent.input(field, { target: { value: 'Asks for a price' } });
      fireEvent.keyDown(field, { key: 'Enter' });
      await settled();
      expect(focused()).toHaveTextContent('Asks for a price');
      expect(focused()).toHaveClass('dc-flow-step-caption');
    });

    it('and gives it back to what outside the panel asked for the name', async () => {
      twoFlows();
      const chip = document.body.appendChild(document.createElement('button'));
      chip.focus();
      const { id } = useEditorStore.getState().document.flows[1]!;
      act(() => useUiStore.getState().requestFlowRename(id));
      fireEvent.keyDown(screen.getByLabelText('Flow name'), { key: 'Enter' });
      await settled();
      expect(focused()).toBe(chip);
      chip.remove();
    });

    it('but not over a click that took it elsewhere', async () => {
      twoFlows();
      fireEvent.keyDown(row('Second'), { key: 'F2' });
      const elsewhere = screen.getByRole('button', { name: 'New flow' });
      act(() => elsewhere.focus());
      await settled();
      expect(focused()).toBe(elsewhere);
    });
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
    // The flow's one step, and the row that adds to it: a tree owns nothing but treeitems and groups
    // of them, so the controls under a flow's steps are a row of that group and not bare buttons.
    expect(steps).toHaveLength(2);
    expect(steps[1]!.hasAttribute('aria-label')).toBe(false);
    expect(steps[1]!.textContent).toBe('Add this viewAdd selectionBuild up');
    expect(within(steps[1]!).getByRole('button', { name: 'Add this view' })).toBeTruthy();
    for (const button of within(tree).getAllByRole('button')) expect(button.closest('[role="treeitem"]'), button.textContent ?? button.getAttribute('aria-label') ?? '').not.toBeNull();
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

/** One flow of one connector step, open in the panel. */
function openFlowOfOneStep() {
  const edge = addConnectedPair();
  const state = useEditorStore.getState();
  const flowId = state.createFlow('Checkout')!;
  state.addEdgeToFlow(flowId, edge.id);
  const stepId = useEditorStore.getState().document.flows[0]!.steps[0]!.id;
  return { flowId, stepId, step: () => useEditorStore.getState().document.flows[0]?.steps.find((step) => step.id === stepId) };
}

function expand() {
  fireEvent.click(screen.getByLabelText('Expand'));
}

/** Stands in for the canvas pane the panel is docked over: `Add this view` measures it. */
function PaneOf({ width, height }: { width: number; height: number }) {
  const store = useReactFlowStoreApi().optionsStore;
  useEffect(() => {
    const pane = document.createElement('div');
    pane.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: height, x: 0, y: 0, width, height, toJSON: () => ({}) });
    store.setState({ domNode: pane });
  }, [store, width, height]);
  return null;
}

describe('FlowPanel: writing a step', () => {
  beforeEach(reset);

  it('a caption left as it was opened is not written over what someone else wrote meanwhile', () => {
    const { flowId, stepId, step } = openFlowOfOneStep();
    useEditorStore.getState().updateFlowStepCaption(flowId, stepId, 'Mine');
    mount();
    expand();

    fireEvent.click(screen.getByRole('button', { name: 'Mine' }));
    const field = screen.getByLabelText('Caption for step 1') as HTMLInputElement;
    // Typed in and put back: the field holds what it opened with, and no longer follows the step.
    fireEvent.change(field, { target: { value: 'Mine!' } });
    fireEvent.change(field, { target: { value: 'Mine' } });
    act(() => useEditorStore.getState().updateFlowStepCaption(flowId, stepId, 'Theirs'));
    fireEvent.blur(field);
    expect(step()?.caption).toBe('Theirs');

    // What was really typed is still written.
    fireEvent.click(screen.getByRole('button', { name: 'Theirs' }));
    const again = screen.getByLabelText('Caption for step 1');
    fireEvent.change(again, { target: { value: 'Ours' } });
    fireEvent.blur(again);
    expect(step()?.caption).toBe('Ours');
  });

  it('a note left as it was opened is not written over what someone else wrote meanwhile', () => {
    const { flowId, stepId, step } = openFlowOfOneStep();
    useEditorStore.getState().updateFlowStepNote(flowId, stepId, 'Mine');
    mount();
    expand();

    fireEvent.click(screen.getByRole('button', { name: 'More for step 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Note…' }));
    const field = screen.getByLabelText('Note for step 1') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'Mine!' } });
    fireEvent.change(field, { target: { value: 'Mine' } });
    act(() => useEditorStore.getState().updateFlowStepNote(flowId, stepId, 'Theirs'));
    fireEvent.blur(field);
    expect(step()?.note).toBe('Theirs');

    fireEvent.click(screen.getByRole('button', { name: 'Note…' }));
    const again = screen.getByLabelText('Note for step 1');
    fireEvent.change(again, { target: { value: 'Ours' } });
    fireEvent.blur(again);
    expect(step()?.note).toBe('Ours');
  });

  it('a note is part of the diagram: the row says there is one and carries its words, read-only included', () => {
    const { flowId, stepId } = openFlowOfOneStep();
    useEditorStore.getState().updateFlowStepNote(flowId, stepId, 'Say what a storefront is.');
    const view = mount();
    expand();

    // Nothing where the note is written says it is only the writer's.
    fireEvent.click(screen.getByRole('button', { name: 'More for step 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Note…' }));
    const field = screen.getByLabelText('Note for step 1') as HTMLTextAreaElement;
    expect(field.placeholder).toBe('What you want to remember to say here. It is saved with the diagram, so anyone who opens it can read it.');
    fireEvent.keyDown(field, { key: 'Escape' });
    view.unmount();

    useUiStore.setState({ readOnly: { sharedTitle: 'Shared diagram' } });
    mount();
    expand();
    const mark = screen.getByRole('img', { name: 'Has a note' });
    // The words are its tooltip, and what a screen reader is told about it.
    expect(mark.title).toBe('Note: Say what a storefront is.');
    expect(mark).toHaveAccessibleDescription('Note: Say what a storefront is.');
    // Reachable without a pointer, and readable there: a tooltip never opens for a keyboard or a finger.
    // Only then: the row is otherwise the mark alone, not the words.
    expect(mark.tabIndex).toBe(0);
    expect(screen.queryByText('Say what a storefront is.')).toBeNull();
    act(() => mark.focus());
    expect(screen.getByText('Say what a storefront is.')).toBeVisible();
    act(() => mark.blur());
    expect(screen.queryByText('Say what a storefront is.')).toBeNull();
  });
});

describe('FlowPanel: the outline of a step’s view', () => {
  beforeEach(() => {
    reset();
    useUiStore.setState({ framePreview: null });
  });

  const frame = { x: 10, y: 20, width: 640, height: 400 };
  const shown = () => useUiStore.getState().framePreview;

  /** A step with a pinned view, its row under the pointer. */
  function hoverPinnedStep() {
    const ids = openFlowOfOneStep();
    useEditorStore.getState().setFlowStepFrame(ids.flowId, ids.stepId, frame);
    const view = mount();
    expand();
    fireEvent.mouseEnter(screen.getByRole('treeitem', { name: /^Step 1/ }).closest('.dc-flow-step-row-group')!);
    expect(shown()).toMatchObject({ flowId: ids.flowId, stepId: ids.stepId, frame });
    return { ...ids, view };
  }

  it('is of a step, and goes when the pointer leaves its row', () => {
    hoverPinnedStep();
    fireEvent.mouseLeave(screen.getByRole('treeitem', { name: /^Step 1/ }).closest('.dc-flow-step-row-group')!);
    expect(shown()).toBeNull();
  });

  it('goes with the pinned view it outlined', () => {
    hoverPinnedStep();
    fireEvent.click(screen.getByRole('button', { name: 'Clear this step’s pinned view' }));
    expect(shown()).toBeNull();
  });

  it('follows the view when it changes under the pointer, and goes when it is undone away', () => {
    const { flowId, stepId } = hoverPinnedStep();
    const moved = { x: 300, y: 0, width: 800, height: 500 };
    act(() => useEditorStore.getState().setFlowStepFrame(flowId, stepId, moved));
    expect(shown()).toMatchObject({ stepId, frame: moved });
    act(() => useEditorStore.getState().undo());
    expect(shown()).toMatchObject({ stepId, frame });
    act(() => useEditorStore.getState().undo());
    expect(shown()).toBeNull();
  });

  it('goes with its step, and with its flow', () => {
    hoverPinnedStep();
    fireEvent.click(screen.getByRole('button', { name: 'Remove step 1' }));
    expect(shown()).toBeNull();

    act(() => useEditorStore.getState().undo());
    fireEvent.mouseEnter(screen.getByRole('treeitem', { name: /^Step 1/ }).closest('.dc-flow-step-row-group')!);
    expect(shown()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Checkout' }));
    expect(shown()).toBeNull();
  });

  it('goes when its flow is folded away', () => {
    hoverPinnedStep();
    fireEvent.click(screen.getByLabelText('Collapse'));
    expect(shown()).toBeNull();
  });

  it('goes with the panel, however it is closed', () => {
    // Its Close button.
    let { view } = hoverPinnedStep();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(shown()).toBeNull();
    view.unmount();

    // Escape.
    reset();
    ({ view } = hoverPinnedStep());
    fireEvent.keyDown(screen.getByRole('treeitem', { name: /^Step 1/ }), { key: 'Escape' });
    expect(shown()).toBeNull();
    view.unmount();

    // `F`, the palette, the toolbar: whatever turns the panel off takes the outline in the same breath.
    reset();
    ({ view } = hoverPinnedStep());
    const seen: boolean[] = [];
    const unwatch = useUiStore.subscribe((state) => {
      if (!state.flowPanelOpen) seen.push(state.framePreview === null);
    });
    act(() => useUiStore.getState().setFlowPanelOpen(false));
    unwatch();
    expect(seen[0]).toBe(true);
    view.unmount();

    // Taken off the screen with the editor it is in.
    reset();
    ({ view } = hoverPinnedStep());
    view.unmount();
    expect(shown()).toBeNull();
  });

  it('one just taken goes with the panel too, not 900ms after it', () => {
    const { flowId, stepId, view } = hoverPinnedStep();
    act(() => useUiStore.getState().setFramePreview({ flowId, stepId, frame, flash: true }));
    view.unmount();
    expect(shown()).toBeNull();
  });

  it('a view just taken is outlined as its new step’s, for its moment, as the app runs in development', () => {
    vi.useFakeTimers();
    try {
      const { flowId } = openFlowOfOneStep();
      // The canvas the panel is docked over, which jsdom does not lay out. Development mounts every
      // new row twice, and a row that let go of its outline as it was taken down lost this one.
      render(
        <StrictMode>
          <ReactFlowProvider>
            <PaneOf width={1280} height={800} />
            <FlowPanel onPresent={onPresent} />
          </ReactFlowProvider>
        </StrictMode>,
      );
      expand();
      fireEvent.click(screen.getByRole('button', { name: 'Add this view' }));
      const added = useEditorStore.getState().document.flows[0]!.steps[1]!;
      expect(added.frame).toEqual({ x: 0, y: 0, width: 1280, height: 800 });
      expect(shown()).toMatchObject({ flowId, stepId: added.id, flash: true, frame: added.frame });
      act(() => void vi.advanceTimersByTime(899));
      expect(shown()).not.toBeNull();
      act(() => void vi.advanceTimersByTime(1));
      expect(shown()).toBeNull();

      // Taken back while it shows: there is no view left for it to be of.
      fireEvent.click(screen.getByRole('button', { name: 'Add this view' }));
      expect(shown()).toMatchObject({ flash: true });
      act(() => useEditorStore.getState().undo());
      expect(shown()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves another step’s outline alone', () => {
    const { flowId } = hoverPinnedStep();
    const other = { flowId, stepId: 'another-step', frame };
    act(() => useUiStore.getState().setFramePreview(other));
    fireEvent.mouseLeave(screen.getByRole('treeitem', { name: /^Step 1/ }).closest('.dc-flow-step-row-group')!);
    expect(shown()).toBe(other);
  });

  it('goes when the room or the diagram on screen changes', () => {
    const { flowId, stepId } = openFlowOfOneStep();
    const preview = { flowId, stepId, frame };
    const service = useEditorStore.getState().document.nodes[0]!;

    useUiStore.getState().setFramePreview(preview);
    expect(useEditorStore.getState().enterInside(service.id)).toBe(true);
    expect(shown()).toBeNull();

    useUiStore.getState().setFramePreview(preview);
    useEditorStore.getState().exitTo(0);
    expect(shown()).toBeNull();

    useUiStore.getState().setFramePreview(preview);
    useEditorStore.getState().setDocument(createDocument('Another diagram'));
    expect(shown()).toBeNull();
  });
});

describe('FlowPanel: a step that goes inside a shape', () => {
  beforeEach(reset);

  const service = (id: string, text: string, x: number, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type: 'service', x, y: 0, text }), ...extra });

  /** A Shop with a view inside it that has one flow, and a Billing with nothing drawn inside. */
  function openWalkthrough(enter: DraftStepEnter | undefined, lit = enter?.nodeId ?? 'shop') {
    const inShop: DraftFlow = { id: 'in-shop', title: 'Inside the shop', steps: [{ id: 'i1', edgeId: 'orders>cart' }] };
    const shop = service('shop', 'Shop', 0, {
      inside: {
        nodes: [service('orders', 'Orders', 0), service('cart', 'Cart', 300)],
        edges: [createEdge({ id: 'orders>cart', source: 'orders', target: 'cart' })],
        flows: [inShop],
        viewport: { x: 0, y: 0, zoom: 1 },
      },
    });
    const told: DraftFlow = { id: 'told', title: 'A visit', steps: [{ id: 's1', extraNodeIds: [lit], ...(enter ? { enter } : {}) }] };
    useEditorStore.setState({ document: { ...createDocument('Flow panel'), nodes: [shop, service('billing', 'Billing', 300)], flows: [told] } });
    mount();
    expand();
    return () => useEditorStore.getState().document.flows[0]!.steps[0]!;
  }

  it('says it goes inside a shape that has something drawn inside', () => {
    openWalkthrough({ nodeId: 'shop', flowId: 'in-shop' });
    expect(screen.getByText('Goes inside Shop')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'More for step 1' }));
    const select = screen.getByRole('combobox', { name: 'What to show inside Shop' }) as HTMLSelectElement;
    expect(select.value).toBe('in-shop');
    expect(Array.from(select.options, (option) => option.textContent)).toEqual(['Show the whole view', 'Play “Inside the shop”']);
  });

  it('a flow that is gone is the choice it shows, so the whole view can be chosen instead', () => {
    const step = openWalkthrough({ nodeId: 'shop', flowId: 'gone' });
    fireEvent.click(screen.getByRole('button', { name: 'More for step 1' }));
    const select = screen.getByRole('combobox', { name: 'What to show inside Shop' }) as HTMLSelectElement;
    // Its own entry, the current one, and not one that can be picked again.
    expect(select.value).toBe('gone');
    expect(select.selectedOptions[0]!.textContent).toBe('A flow that is no longer there');
    expect(select.selectedOptions[0]!.disabled).toBe(true);
    expect(Array.from(select.options, (option) => option.textContent)).toEqual(['A flow that is no longer there', 'Show the whole view', 'Play “Inside the shop”']);

    fireEvent.change(select, { target: { value: '' } });
    expect(step().enter).toEqual({ nodeId: 'shop' });
    const after = screen.getByRole('combobox', { name: 'What to show inside Shop' }) as HTMLSelectElement;
    expect(after.value).toBe('');
    expect(Array.from(after.options, (option) => option.textContent)).toEqual(['Show the whole view', 'Play “Inside the shop”']);
    expect(screen.getByText('Goes inside Shop')).toBeTruthy();
  });

  it('says what is true of a shape with nothing drawn inside yet: the step is told as any other', () => {
    openWalkthrough({ nodeId: 'billing' });
    expect(screen.getByText('Would go inside Billing: nothing is drawn there yet')).toBeTruthy();
    expect(screen.queryByText(/^Goes inside/)).toBeNull();
    // Still the author's to take back.
    expect(screen.getByRole('button', { name: 'Stay outside Billing' })).toBeEnabled();
  });

  it('offers going inside an empty shape as what it will be, not as what happens now', () => {
    openWalkthrough(undefined, 'shop');
    fireEvent.click(screen.getByRole('button', { name: 'More for step 1' }));
    expect(screen.getByRole('button', { name: 'Go inside here' }).title).toBe('Stepping on from here goes inside Shop, and comes back out to the next step');
    cleanup();

    const step = openWalkthrough(undefined, 'billing');
    fireEvent.click(screen.getByRole('button', { name: 'More for step 1' }));
    const offer = screen.getByRole('button', { name: 'Go inside here' });
    expect(offer.title).toBe('Once something is drawn inside Billing, stepping on from here goes inside it and comes back out to the next step');
    fireEvent.click(offer);
    expect(step().enter).toEqual({ nodeId: 'billing' });
    expect(screen.getByText('Would go inside Billing: nothing is drawn there yet')).toBeTruthy();
  });
});
