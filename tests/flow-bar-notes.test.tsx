import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftFlow } from '../src/document/types';
import { resolveFlowSteps } from '../src/presentation/steps';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { FlowBar } from '../src/ui/Editor/FlowBar';
import { stubPlayback } from './commandStubs';

/**
 * The presenter's notes: off until asked for with `N`, set in the strip itself (never a card over
 * the diagram), shown for the step being told and nothing when it has none, and never shown to
 * someone following a presenter. The control says in full where they show.
 */
const flow: DraftFlow = {
  id: 'f',
  title: 'A visit',
  steps: [
    { id: 's1', edgeId: 'ab', note: 'Say who the shopper is.\nThen go on.' },
    { id: 's2', extraNodeIds: ['b'] },
  ],
};

function playing(step: number, overrides: Parameters<typeof stubPlayback>[0] = {}) {
  const { document } = useEditorStore.getState();
  const steps = resolveFlowSteps(flow, document.edges, document.nodes);
  return stubPlayback({ active: true, flow, flows: [flow], flowIndex: 0, steps, step, current: steps[step - 1] ?? null, stage: 'step', ...overrides });
}
const mount = (playback: ReturnType<typeof stubPlayback>, follower = false) =>
  render(
    <ReactFlowProvider>
      <FlowBar playback={playback} follower={follower} />
    </ReactFlowProvider>,
  );
const note = () => document.querySelector('.dc-explain-note');

beforeEach(() => {
  __resetInteraction();
  const a = createNode({ id: 'a', type: 'service', x: 0, y: 0, text: 'Shop' });
  const b = createNode({ id: 'b', type: 'service', x: 300, y: 0, text: 'Pay' });
  useEditorStore.setState({
    document: { ...createDocument('Notes'), nodes: [a, b], edges: [createEdge({ id: 'ab', source: 'a', target: 'b' })], flows: [flow] },
    path: [],
    outer: null,
    mode: 'present',
    flowPlayback: { active: true, flowId: 'f', step: 1 },
  });
});

afterEach(() => {
  document.body.innerHTML = '';
  useUiStore.getState().resetPresentation();
});

describe('the presenter’s notes', () => {
  it('are off until N, which toggles them', async () => {
    mount(playing(1));
    expect(useUiStore.getState().presentation.notes).toBe(false);
    expect(note()).toBeNull();

    fireEvent.keyDown(window, { key: 'n' });
    expect(useUiStore.getState().presentation.notes).toBe(true);
    expect(note()?.textContent).toBe('Say who the shopper is.\nThen go on.');
    // In the strip itself, as a line of it: not a card of its own over the diagram.
    expect(note()?.parentElement?.classList.contains('dc-explain-bar')).toBe(true);

    fireEvent.keyDown(window, { key: 'N' });
    expect(useUiStore.getState().presentation.notes).toBe(false);
    // It closes over a beat (the strip gives its height back, it does not drop it) and is gone.
    expect(document.querySelector('.dc-explain-bar')?.getAttribute('data-note')).toBe('closing');
    expect(note()?.getAttribute('aria-hidden')).toBe('true');
    await waitFor(() => expect(note()).toBeNull());
    // A chord is somebody else's.
    fireEvent.keyDown(window, { key: 'n', metaKey: true });
    expect(useUiStore.getState().presentation.notes).toBe(false);
  });

  it('show nothing for a step that has none, and nothing in an overview', () => {
    useUiStore.getState().setPresentation({ notes: true });
    const { unmount } = mount(playing(2));
    expect(note()).toBeNull();
    unmount();
    mount(playing(0, { stage: 'opening', current: null }));
    expect(note()).toBeNull();
  });

  it('the control is there when the flow has a note, and pressed while they show', () => {
    mount(playing(1));
    const control = screen.getByRole('button', { name: 'Notes' });
    expect(control.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(control);
    expect(control.getAttribute('aria-pressed')).toBe('true');
    expect(useUiStore.getState().presentation.notes).toBe(true);
  });

  it('a flow nobody wrote notes for has no control', () => {
    const plain = { ...flow, steps: [{ id: 's1', edgeId: 'ab' }] };
    const steps = resolveFlowSteps(plain, useEditorStore.getState().document.edges, useEditorStore.getState().document.nodes);
    mount(stubPlayback({ active: true, flow: plain, flows: [plain], flowIndex: 0, steps, step: 1, current: steps[0]!, stage: 'step' }));
    expect(screen.queryByRole('button', { name: 'Notes' })).toBeNull();
  });

  it('someone following a presenter never sees them, and their keys change nothing', () => {
    useUiStore.getState().setPresentation({ notes: true });
    mount(playing(1), true);
    expect(note()).toBeNull();
    expect(document.querySelector('.dc-explain-bar')).toBeNull();
    useUiStore.getState().setPresentation({ notes: false });
    fireEvent.keyDown(window, { key: 'n' });
    expect(useUiStore.getState().presentation.notes).toBe(false);
  });

  it('a room shown as a whole says so in the strip, and why when a flow could not be told', () => {
    mount(stubPlayback({ active: true, wholeRoom: true, depth: 1, unplayed: { flowId: 'gone' } }));
    expect(note()?.textContent).toBe('The flow this step plays is no longer there: showing the whole view');
    expect(document.querySelector('.dc-explain-count')?.textContent).toBe('The whole view');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
  });
});
