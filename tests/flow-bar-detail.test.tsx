import { act, fireEvent, render } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDocument } from '../src/document/factory';
import { stepDetailKey } from '../src/presentation/stepChips';
import { useFlowPlayback, type FlowPlaybackController } from '../src/presentation/useFlowPlayback';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { FlowBar } from '../src/ui/Editor/FlowBar';

/**
 * A step's detail (`D`) is shown when asked for, never by itself: it belongs to the step it was
 * asked on, so leaving that step closes it. It used to be kept as `flowId:step` until `D` again,
 * so stepping on and back, or replaying the flow, showed it open on arrival.
 */

let playback: FlowPlaybackController;

function Harness() {
  const controller = useFlowPlayback();
  useEffect(() => {
    playback = controller;
  });
  return <FlowBar playback={controller} />;
}

function presentChain(): string {
  const state = useEditorStore.getState();
  const nodes = ['A', 'B', 'C', 'D'].map((text, i) => state.addNode({ type: 'service', x: i * 300, y: 0, text }));
  const flow = state.createFlow('Checkout')!;
  for (const [i, node] of nodes.slice(0, -1).entries()) {
    const edge = useEditorStore.getState().connect(node.id, nodes[i + 1]!.id)!;
    useEditorStore.getState().updateEdgeById(edge.id, { details: { language: 'json', code: '{ "step": ' + (i + 1) + ' }' } });
    useEditorStore.getState().addEdgeToFlow(flow, edge.id);
  }
  useEditorStore.getState().setSelectedFlowId(flow);
  return flow;
}

const press = (key: string) => act(() => void fireEvent.keyDown(window, { key }));
const detail = () => useUiStore.getState().presentation.detail;

beforeEach(() => {
  __resetInteraction();
  useEditorStore.setState({
    document: createDocument('Detail'),
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    revision: 0,
    mode: 'edit',
    flowPlayback: { active: false, flowId: null, step: 0 },
    focus: { active: false, nodeIds: [], edgeIds: [] },
    selectedFlowId: null,
  });
});

afterEach(() => {
  document.body.innerHTML = '';
  useUiStore.getState().resetPresentation();
});

describe('a step’s detail', () => {
  it('closes when the step changes, so stepping back does not open it again', () => {
    const flow = presentChain();
    render(<Harness />, { wrapper: ({ children }) => <ReactFlowProvider>{children}</ReactFlowProvider> });
    act(() => playback.start());
    press('ArrowRight');
    press('ArrowRight');
    expect(useEditorStore.getState().flowPlayback.step).toBe(2);

    press('d');
    expect(detail()).toBe(stepDetailKey(flow, 2));

    press('ArrowRight');
    expect(detail()).toBeNull();
    press('ArrowLeft');
    expect(useEditorStore.getState().flowPlayback.step).toBe(2);
    expect(detail()).toBeNull();
  });

  it('closes when the flow is replayed from the start', () => {
    const flow = presentChain();
    render(<Harness />, { wrapper: ({ children }) => <ReactFlowProvider>{children}</ReactFlowProvider> });
    act(() => playback.start());
    press('ArrowRight');
    press('d');
    expect(detail()).toBe(stepDetailKey(flow, 1));

    act(() => playback.next());
    act(() => playback.replay());
    expect(useEditorStore.getState().flowPlayback.step).toBe(1);
    expect(detail()).toBeNull();
  });

  it('stays open while the same step is told once more', () => {
    const flow = presentChain();
    render(<Harness />, { wrapper: ({ children }) => <ReactFlowProvider>{children}</ReactFlowProvider> });
    act(() => playback.start());
    press('ArrowRight');
    press('d');
    act(() => playback.replayStep());
    expect(detail()).toBe(stepDetailKey(flow, 1));
  });
});
