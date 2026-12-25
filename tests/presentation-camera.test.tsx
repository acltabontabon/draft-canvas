import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JUMP_MS } from '../src/camera/moves';
import { headingTo, settled } from '../src/canvas/liveCamera';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftFlow, DraftNode, DraftViewport } from '../src/document/types';
import { screenRectOf } from '../src/presentation/framing';
import { narrativeFootprint, PRESENTATION_INSETS } from '../src/presentation/insets';
import { regionFor } from '../src/presentation/narrativePlacement';
import { useFlowPlayback } from '../src/presentation/useFlowPlayback';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { PRESENTATION_AT_REST, useUiStore } from '../src/store/uiStore';

/**
 * The camera a presentation directs, through the hook that directs it: it looks one step ahead when
 * it has to move anyway, it is not left running when the presentation ends, and a move asked for
 * with motion reduced still replaces one in flight.
 *
 * The camera here is a stand-in that keeps what it is told, with how long each move was to take.
 */
const camera = vi.hoisted(() => ({
  at: { x: 0, y: 0, zoom: 1 } as { x: number; y: number; zoom: number },
  moves: [] as { to: { x: number; y: number; zoom: number }; duration: number | undefined }[],
}));
const VIEW = { width: 1440, height: 900 };

vi.mock('@xyflow/react', async (original) => ({
  ...(await original<typeof import('@xyflow/react')>()),
  useReactFlow: () => ({
    setViewport: async (viewport: DraftViewport, options?: { duration?: number }) => {
      camera.moves.push({ to: viewport, duration: options?.duration });
      camera.at = viewport;
      return true;
    },
    getViewport: () => camera.at,
  }),
  useReactFlowStoreApi: () => ({ optionsStore: { getState: () => ({ domNode: null }) }, viewportStore: { getState: () => ({ transform: [0, 0, 1] }) } }),
  useViewportStore: (select: (state: { width: number; height: number }) => unknown) => select(VIEW),
}));

const store = useEditorStore;
const service = (id: string, x: number, y = 0): DraftNode => createNode({ id, type: 'service', x, y, text: id });

/**
 * A story told a long way from where the camera starts: three steps close enough to read two at a
 * time, then one a long way off, and one that goes inside a shape.
 */
const story: DraftFlow = {
  id: 'story',
  title: 'Story',
  steps: [
    { id: 's1', edgeId: 'a>b' },
    { id: 's2', edgeId: 'b>c' },
    { id: 's3', edgeId: 'c>far' },
    { id: 's4', edgeId: 'far>deep', enter: { nodeId: 'deep' } },
    { id: 's5', edgeId: 'deep>after' },
  ],
};

function open(step = 0): void {
  __resetInteraction();
  const deep: DraftNode = {
    ...service('deep', 20_400),
    inside: { nodes: [service('within', 0)], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } },
  };
  const nodes = [service('a', 8000), service('b', 8400), service('c', 8800), service('far', 20_000), deep, service('after', 20_800)];
  const edges = [
    createEdge({ id: 'a>b', source: 'a', target: 'b' }),
    createEdge({ id: 'b>c', source: 'b', target: 'c' }),
    createEdge({ id: 'c>far', source: 'c', target: 'far' }),
    createEdge({ id: 'far>deep', source: 'far', target: 'deep' }),
    createEdge({ id: 'deep>after', source: 'deep', target: 'after' }),
  ];
  store.setState({
    document: { ...createDocument('Story'), nodes, edges, flows: [story] },
    path: [],
    outer: null,
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    mode: 'present',
    editReturn: { selection: { nodes: [], edges: [] }, viewport: null, from: [] },
    flowPlayback: step > 0 ? { active: true, flowId: story.id, step } : { active: true, flowId: story.id, step: 0, stage: 'opening' },
    focus: { active: false, nodeIds: [], edgeIds: [] },
    selectedFlowId: story.id,
  });
  useUiStore.setState({ presentation: PRESENTATION_AT_REST, arrival: null, depthTransition: null });
  camera.at = { x: 0, y: 0, zoom: 1 };
  camera.moves.length = 0;
  headingTo(camera.at, 0);
}

const nodeBox = (id: string) => {
  const node = store.getState().document.nodes.find((entry) => entry.id === id)!;
  return { x: node.x, y: node.y, width: node.width, height: node.height };
};

/** Whether all of a shape is in what the chrome leaves of the window, under `at`. */
function shows(id: string, at: DraftViewport): boolean {
  const rect = screenRectOf(nodeBox(id), at);
  return (
    rect.x >= PRESENTATION_INSETS.left &&
    rect.x + rect.width <= VIEW.width - PRESENTATION_INSETS.right &&
    rect.y >= PRESENTATION_INSETS.top &&
    rect.y + rect.height <= VIEW.height - PRESENTATION_INSETS.bottom
  );
}

beforeEach(() => open());
afterEach(() => vi.unstubAllGlobals());

describe('the camera looks one step ahead', () => {
  it('frames a step with the one after it, and holds still when that one is told', () => {
    open(1);
    const { result } = renderHook(() => useFlowPlayback());
    // Step 1 is nowhere near the camera: framing it recomposes, and takes step 2's far end with it.
    expect(camera.moves).toHaveLength(1);
    for (const id of ['a', 'b', 'c']) expect(shows(id, camera.at), id).toBe(true);

    act(() => result.current.next());
    expect(store.getState().flowPlayback.step).toBe(2);
    expect(camera.moves).toHaveLength(1);
  });

  it('frames a step alone when the next is too far to read with it', () => {
    open(2);
    const { result } = renderHook(() => useFlowPlayback());
    act(() => result.current.goTo(3));
    // c → far is one long handoff, composed for itself; the camera is not pulled wider still for far → deep.
    const alone = camera.moves.at(-1)!.to;
    expect(shows('c', alone)).toBe(true);
    expect(shows('far', alone)).toBe(true);
  });

  it('does not look past a step that goes inside a shape: the next move is into that room', () => {
    open(3);
    const { result } = renderHook(() => useFlowPlayback());
    act(() => result.current.goTo(4));
    const at = camera.moves.at(-1)!.to;
    expect(shows('far', at)).toBe(true);
    expect(shows('deep', at)).toBe(true);
    // far → deep is 576 wide and would sit with deep → after (976 in all) at a readable zoom; it
    // is composed alone, in the middle of the window.
    const rect = screenRectOf({ x: 20_000, y: 0, width: 576, height: nodeBox('far').height }, at);
    const middle = PRESENTATION_INSETS.left + (VIEW.width - PRESENTATION_INSETS.left - PRESENTATION_INSETS.right) / 2;
    expect(rect.x + rect.width / 2).toBeCloseTo(middle, 3);
  });

  it('shows the whole view for a step that is only words', () => {
    open(1);
    store.setState((state) => ({ document: { ...state.document, flows: [{ ...story, steps: [story.steps[0]!, { id: 'said', caption: 'And that is all of it' }] }] } }));
    const { result } = renderHook(() => useFlowPlayback());
    act(() => result.current.goTo(2));
    expect(result.current.current).toMatchObject({ scene: true, caption: 'And that is all of it' });
    for (const id of ['a', 'c', 'far', 'after']) expect(shows(id, camera.at), id).toBe(true);
    // Its words are not kept off a step that is no longer the one being told.
    expect(useUiStore.getState().presentation).toMatchObject({ focus: null, told: null });
  });

  it('leaves a camera the presenter took by hand where it is, with or without a step after', () => {
    open(1);
    const { result } = renderHook(() => useFlowPlayback());
    // Zoomed out by hand, with step 2 on screen: nothing moves for it.
    camera.at = { x: -3600, y: 300, zoom: 0.5 };
    act(() => useUiStore.getState().setPresentation({ framing: 'manual' }));
    camera.moves.length = 0;
    act(() => result.current.goTo(2));
    expect(camera.moves).toEqual([]);
  });
});

describe('the camera stops with the presentation', () => {
  it('a move still in flight is nobody’s once the presentation has stopped', () => {
    open(1);
    const { result } = renderHook(() => useFlowPlayback());
    const going = camera.moves.at(-1)!.to;
    // While it flies, the camera "is" where it is going…
    const elsewhere = { x: 1, y: 2, zoom: 1 };
    expect(settled(elsewhere)).toEqual(going);
    // …and not after Exit: what the editor reads next is the camera it is given.
    act(() => result.current.stop());
    expect(settled(elsewhere)).toEqual(elsewhere);
  });
});

describe('what a presenter changes without moving the story on', () => {
  it('Focus is the presenter’s for this presentation, and moves nothing', () => {
    open(2);
    const { result } = renderHook(() => useFlowPlayback());
    expect(result.current.staging).toBe('spotlight');
    expect(result.current.stagingLocked).toBe(false);
    camera.moves.length = 0;
    act(() => result.current.setStaging('isolation'));
    expect(result.current.staging).toBe('isolation');
    expect(store.getState().flowPlayback.staging).toBe('isolation');
    // The same step in the same frame: only what is in the picture with it changed.
    expect(store.getState().flowPlayback.step).toBe(2);
    expect(camera.moves).toEqual([]);
    // All of it is the absence of a choice, not a third value kept.
    act(() => result.current.setStaging('spotlight'));
    expect(store.getState().flowPlayback.staging).toBeUndefined();
    // And it goes with the presentation.
    act(() => result.current.setStaging('unfold'));
    act(() => result.current.stop());
    expect(store.getState().flowPlayback.staging).toBeUndefined();
  });

  it('a flow its author builds up is told that way, whatever is asked', () => {
    open(2);
    store.setState((state) => ({ document: { ...state.document, flows: [{ ...story, buildUp: true }] } }));
    const { result } = renderHook(() => useFlowPlayback());
    expect(result.current.staging).toBe('unfold');
    expect(result.current.stagingLocked).toBe(true);
    act(() => result.current.setStaging('spotlight'));
    act(() => result.current.setStaging('isolation'));
    expect(result.current.staging).toBe('unfold');
    expect(store.getState().flowPlayback.staging).toBeUndefined();
  });

  it('a step is played again where it is: the same step, the same camera', () => {
    open(2);
    const { result } = renderHook(() => useFlowPlayback());
    camera.moves.length = 0;
    act(() => result.current.replayStep());
    act(() => result.current.replayStep());
    expect(store.getState().flowPlayback).toMatchObject({ step: 2, again: 2 });
    expect(camera.moves).toEqual([]);
  });

  it('there is no step to play again at the opening or the closing', () => {
    open(0);
    const { result } = renderHook(() => useFlowPlayback());
    act(() => result.current.replayStep());
    expect(store.getState().flowPlayback.again).toBeUndefined();
  });
});

describe('Overview, keeping the step', () => {
  /** A step told low on the left of a flow that goes up and away to the right. */
  function lowLeft(): void {
    const nodes = [service('a', 0, 2000), service('b', 420, 2000), service('c', 2000, 0), service('d', 4000, 0)];
    const edges = [
      createEdge({ id: 'a>b', source: 'a', target: 'b' }),
      createEdge({ id: 'b>c', source: 'b', target: 'c' }),
      createEdge({ id: 'c>d', source: 'c', target: 'd' }),
    ];
    const flow: DraftFlow = { id: 'wide', title: 'Wide', steps: [{ id: 'w1', edgeId: 'a>b' }, { id: 'w2', edgeId: 'b>c' }, { id: 'w3', edgeId: 'c>d' }] };
    store.setState((state) => ({
      document: { ...state.document, nodes, edges, flows: [flow] },
      flowPlayback: { active: true, flowId: flow.id, step: 1 },
      selectedFlowId: flow.id,
    }));
  }

  it('seats the step’s words for the overview’s camera, clear of the step', () => {
    lowLeft();
    const { result } = renderHook(() => useFlowPlayback());
    const before = useUiStore.getState().presentation.narrative;
    act(() => result.current.overview());
    const { told, narrative, framing } = useUiStore.getState().presentation;
    expect(framing).toBe('overview');
    expect(told).not.toBeNull();
    // For its own camera the step's words sat bottom left; the overview takes the step there.
    expect(before).toBe('bottom-left');
    expect(narrative).toBe(regionFor(told, camera.at, VIEW, PRESENTATION_INSETS, narrativeFootprint(VIEW), before));
    expect(narrative).not.toBe('bottom-left');
  });
});

describe('with motion reduced', () => {
  it('a step is cut to at once, as a move that replaces one in flight', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), addEventListener() {}, removeEventListener() {} }));
    open(1);
    renderHook(() => useFlowPlayback());
    expect(camera.moves.at(-1)!.duration).toBe(JUMP_MS);
  });
});
