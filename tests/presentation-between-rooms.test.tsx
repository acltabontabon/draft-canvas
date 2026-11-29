import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CAMERA_MS } from '../src/camera/moves';
import { landingCamera } from '../src/canvas/depthCamera';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftFlow, DraftNode, DraftViewport } from '../src/document/types';
import { motionMs } from '../src/lib/motion';
import { useFlowPlayback } from '../src/presentation/useFlowPlayback';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { PRESENTATION_AT_REST, useUiStore } from '../src/store/uiStore';

/**
 * Between rooms (a step of a walkthrough has gone inside a shape, or the telling is on its way back
 * out, and the room has not landed yet) the camera is the landing's and nobody else's: everything
 * the presenter can press that would move it, or change what is told, is dropped until the room is
 * there. And in the room a step went inside, shown as a whole, `R` hands the camera back as it does
 * anywhere else.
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
  useReactFlowStoreApi: () => ({ optionsStore: { getState: () => ({ domNode: null }) } }),
  useViewportStore: (select: (state: { width: number; height: number }) => unknown) => select(VIEW),
}));

const store = useEditorStore;
const service = (id: string, x: number, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type: 'service', x, y: 0, text: id }), ...extra });

const checkout: DraftFlow = { id: 'checkout', title: 'Checkout', steps: [{ id: 'c1', edgeId: 'web>shop' }, { id: 'c2', edgeId: 'shop>billing' }] };
const refund: DraftFlow = { id: 'refund', title: 'Refund', steps: [{ id: 'r1', edgeId: 'shop>billing' }] };

/** An online store, far enough apart that every step and every flow needs a frame of its own. */
function open(): void {
  __resetInteraction();
  const shop = service('shop', 6000, {
    inside: { nodes: [service('orders', 0), service('cart', 2400)], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } },
  });
  const nodes = [service('web', 0), shop, service('billing', 12_000)];
  const edges = [createEdge({ id: 'web>shop', source: 'web', target: 'shop' }), createEdge({ id: 'shop>billing', source: 'shop', target: 'billing' })];
  store.setState({
    document: { ...createDocument('Online store'), nodes, edges, flows: [checkout, refund] },
    path: [],
    outer: null,
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    mode: 'present',
    editReturn: { selection: { nodes: [], edges: [] }, viewport: null, from: [] },
    flowPlayback: { active: true, flowId: checkout.id, step: 1 },
    focus: { active: false, nodeIds: [], edgeIds: [] },
    selectedFlowId: checkout.id,
  });
  useUiStore.setState({ presentation: PRESENTATION_AT_REST, arrival: null, depthTransition: null });
  camera.at = { x: 0, y: 0, zoom: 1 };
  camera.moves.length = 0;
}

beforeEach(open);

describe('between rooms, the camera is the landing’s', () => {
  it('nothing that moves the camera or changes the flow is taken until the room has landed', () => {
    const { result } = renderHook(() => useFlowPlayback());
    // A hand on the camera before the press, so Re-centre would have something to do.
    act(() => useUiStore.getState().setPresentation({ framing: 'manual', crossing: true }));
    camera.moves.length = 0;

    const pressed: [string, () => void][] = [
      ['Shift →', () => result.current.nextFlow()],
      ['the flow picker', () => result.current.pickFlow(refund.id)],
      ['O', () => result.current.overview()],
      ['R', () => result.current.resumeFraming()],
      ['a digit', () => result.current.goTo(2)],
      ['End', () => result.current.last()],
      ['→', () => result.current.next()],
      ['←', () => result.current.previous()],
    ];
    for (const [key, press] of pressed) {
      act(press);
      expect(camera.moves, key).toEqual([]);
      expect(store.getState().flowPlayback, key).toMatchObject({ active: true, flowId: checkout.id, step: 1 });
      expect(store.getState().selectedFlowId, key).toBe(checkout.id);
      expect(useUiStore.getState().presentation.framing, key).toBe('manual');
    }

    // Landed: the same presses are the presenter's again.
    act(() => useUiStore.getState().setPresentation({ crossing: false }));
    act(() => result.current.nextFlow());
    expect(store.getState().flowPlayback).toMatchObject({ flowId: refund.id, stage: 'opening' });
    expect(camera.moves.length).toBe(1);
    // And back the other way, which was held as well.
    act(() => useUiStore.getState().setPresentation({ crossing: true }));
    act(() => result.current.previousFlow());
    expect(store.getState().flowPlayback).toMatchObject({ flowId: refund.id });
    expect(camera.moves.length).toBe(1);
  });

  it('a window resized in that time does not reframe under the landing', () => {
    const { rerender } = renderHook(() => useFlowPlayback());
    act(() => useUiStore.getState().setPresentation({ crossing: true }));
    camera.moves.length = 0;
    VIEW.width = 1200;
    rerender();
    VIEW.width = 1440;
    expect(camera.moves).toEqual([]);
  });
});

describe('the room a step went inside, shown as a whole', () => {
  it('R hands the camera back after a manual pan: the room’s own landing, as a guided move', () => {
    expect(store.getState().enterInside('shop')).toBe(true);
    store.setState({ mode: 'present', flowPlayback: { active: true, flowId: null, step: 0, outer: [{ path: [], flowId: checkout.id, step: 1 }] } });
    const { result } = renderHook(() => useFlowPlayback());
    expect(result.current.wholeRoom).toBe(true);
    // The presenter pans off to one side and zooms in.
    camera.at = { x: -9000, y: 4000, zoom: 2.5 };
    act(() => useUiStore.getState().setPresentation({ framing: 'manual' }));
    camera.moves.length = 0;

    act(() => result.current.resumeFraming());

    const room = store.getState().document.nodes;
    const landing = landingCamera(room, VIEW, null, true);
    expect(landing).not.toBeNull();
    expect(camera.moves).toEqual([{ to: landing, duration: motionMs(CAMERA_MS.overview) }]);
    expect(useUiStore.getState().presentation.framing).toBe('guided');
  });

  it('and does nothing in the picker, where no room was gone inside', () => {
    store.setState({ flowPlayback: { active: true, flowId: null, step: 0 } });
    const { result } = renderHook(() => useFlowPlayback());
    expect(result.current.picking).toBe(true);
    camera.moves.length = 0;
    act(() => result.current.resumeFraming());
    expect(camera.moves).toEqual([]);
  });
});
