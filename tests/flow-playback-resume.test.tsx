import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { keepTelling, resumeTelling, tellingOf } from '../src/commands/telling';
import type { Stop } from '../src/depth/history';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { createFlow } from '../src/document/flow';
import type { DraftFlow, DraftViewport } from '../src/document/types';
import { useFlowPlayback } from '../src/presentation/useFlowPlayback';
import { walkOfDiagram } from '../src/presentation/walk';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { PRESENTATION_AT_REST, useUiStore } from '../src/store/uiStore';

/**
 * A presentation picked up again after looking inside a shape (`commands/telling.ts`) must not move
 * the camera: whoever brought the presenter back has already asked for the view the story was left
 * in as the room's landing, and a second move under the room's flight is two at once. The camera
 * here is a stand-in that counts what it is told: the room's landing is not this hook's to make, so
 * the count after a resume is nought.
 */
const camera = vi.hoisted(() => ({
  at: { x: 0, y: 0, zoom: 1 } as { x: number; y: number; zoom: number },
  writes: [] as { x: number; y: number; zoom: number }[],
}));

vi.mock('@xyflow/react', async (original) => ({
  ...(await original<typeof import('@xyflow/react')>()),
  useReactFlow: () => ({
    setViewport: async (viewport: DraftViewport) => {
      camera.writes.push(viewport);
      camera.at = viewport;
      return true;
    },
    getViewport: () => camera.at,
  }),
  useReactFlowStoreApi: () => ({ optionsStore: { getState: () => ({ domNode: null }) } }),
  useViewportStore: (select: (state: { width: number; height: number }) => unknown) => select({ width: 1440, height: 900 }),
}));

const store = useEditorStore;
const service = (id: string, x: number) => createNode({ id, type: 'service', x, y: 0, text: id });

/** Three services a long way apart, so every step needs a frame of its own. */
function open(flows: DraftFlow[]) {
  __resetInteraction();
  const nodes = [service('Web', 0), service('Orders', 6000), service('Billing', 12_000)];
  const edges = [createEdge({ id: 'web>orders', source: 'Web', target: 'Orders' }), createEdge({ id: 'orders>billing', source: 'Orders', target: 'Billing' })];
  store.setState({
    document: { ...createDocument('Resume'), nodes, edges, flows },
    path: [],
    outer: null,
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    mode: 'present',
    flowPlayback: { active: false, flowId: null, step: 0 },
    focus: { active: false, nodeIds: [], edgeIds: [] },
    selectedFlowId: null,
  });
  useUiStore.setState({ presentation: PRESENTATION_AT_REST });
  camera.at = { x: 0, y: 0, zoom: 1 };
  camera.writes.length = 0;
}

const here = (): Stop => ({ path: [], camera: camera.at, kind: 'room', label: 'the top level' });

/** Tells `playback` at step 2, leaves the room (which ends it, as navigation does), and comes back. */
function leaveAndComeBack(playback: Parameters<ReturnType<typeof store.getState>['setFlowPlayback']>[0]) {
  act(() => store.getState().setFlowPlayback(playback));
  const stop = here();
  act(() => {
    keepTelling(stop, tellingOf(store.getState())!);
    store.getState().setFlowPlayback({ active: false, flowId: null, sequenceNodeId: undefined, walk: undefined, step: 0, stage: undefined });
    useUiStore.getState().resetPresentation();
  });
  // The room's own landing puts the camera back where the story was left; nothing else may move it.
  camera.writes.length = 0;
  act(() => {
    expect(resumeTelling(stop)).toBe(true);
  });
}

describe('a presentation picked up again', () => {
  const saved: DraftFlow = { ...createFlow({ title: 'Checkout' }), steps: [{ id: 's1', edgeId: 'web>orders' }, { id: 's2', edgeId: 'orders>billing' }] };

  beforeEach(() => open([saved]));

  it('a saved flow carries on at its step without moving the camera', () => {
    renderHook(() => useFlowPlayback());
    leaveAndComeBack({ active: true, flowId: saved.id, step: 2 });
    expect(store.getState().flowPlayback).toMatchObject({ active: true, flowId: saved.id, step: 2 });
    expect(camera.writes).toEqual([]);
  });

  it('carries on staged as the presenter had it: the look inside stopped playback, not the choice', () => {
    renderHook(() => useFlowPlayback());
    leaveAndComeBack({ active: true, flowId: saved.id, step: 2, staging: 'isolation' });
    expect(store.getState().flowPlayback).toMatchObject({ active: true, flowId: saved.id, step: 2, staging: 'isolation' });
  });

  it('a walk carries on at its step without moving the camera', () => {
    open([]);
    const walk = walkOfDiagram(store.getState().document)!.flow;
    renderHook(() => useFlowPlayback());
    leaveAndComeBack({ active: true, flowId: walk.id, walk, step: 2 });
    expect(store.getState().flowPlayback).toMatchObject({ active: true, flowId: walk.id, walk, step: 2 });
    expect(camera.writes).toEqual([]);
  });

  it('a walk reshaped under the presenter is still framed: that is a new step, not a return', () => {
    open([]);
    const walk = walkOfDiagram(store.getState().document)!.flow;
    renderHook(() => useFlowPlayback());
    act(() => store.getState().setFlowPlayback({ active: true, flowId: walk.id, walk, step: 1 }));
    camera.writes.length = 0;
    act(() => store.getState().setFlowPlayback({ walk: { ...walk, steps: [...walk.steps].reverse() } }));
    expect(camera.writes.length).toBe(1);
  });
});
