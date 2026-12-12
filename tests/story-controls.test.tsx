import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftFlow } from '../src/document/types';
import { stepContextOf } from '../src/presentation/stepContext';
import { isFullscreen, setFullscreenHost, type FullscreenHost } from '../src/lib/fullscreen';
import { resolveFlowSteps } from '../src/presentation/steps';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { FlowBar } from '../src/ui/Editor/FlowBar';
import { FOCUS_LOCKED, focusItems, nextFocus } from '../src/ui/Editor/story/focusModes';
import { REST_AFTER_MS, useChromeRest } from '../src/ui/Editor/story/useChromeRest';
import { stubPlayback } from './commandStubs';

/**
 * The presentation's controls: a strip small enough to leave on screen over a diagram. One way out,
 * a choice of how much of the diagram stays in the picture, and a short menu for what is reached
 * for once a talk. Everything on it has a key, and the strip rests while nobody is using it.
 */
const flow: DraftFlow = { id: 'f', title: 'A visit', steps: [{ id: 's1', edgeId: 'ab' }, { id: 's2', edgeId: 'bc' }] };
const second: DraftFlow = { id: 'g', title: 'A refund', steps: [{ id: 'g1', edgeId: 'bc' }] };

function playing(step: number, overrides: Parameters<typeof stubPlayback>[0] = {}) {
  const { document } = useEditorStore.getState();
  const steps = resolveFlowSteps(flow, document.edges, document.nodes);
  return stubPlayback({
    active: true,
    flow,
    flows: document.flows,
    flowIndex: 0,
    steps,
    step,
    current: steps[step - 1] ?? null,
    stage: step > 0 ? 'step' : 'opening',
    ...overrides,
  });
}
const mount = (playback: ReturnType<typeof stubPlayback>) =>
  render(
    <ReactFlowProvider>
      <FlowBar playback={playback} />
    </ReactFlowProvider>,
  );
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const menu = (name: string) => screen.queryByRole('menu', { name });

beforeEach(() => {
  __resetInteraction();
  const a = createNode({ id: 'a', type: 'service', x: 0, y: 0, text: 'Shop' });
  const b = createNode({ id: 'b', type: 'service', x: 300, y: 0, text: 'Pay' });
  const c = createNode({ id: 'c', type: 'service', x: 600, y: 0, text: 'Ledger' });
  useEditorStore.setState({
    document: {
      ...createDocument('Checkout'),
      nodes: [a, b, c],
      edges: [createEdge({ id: 'ab', source: 'a', target: 'b' }), createEdge({ id: 'bc', source: 'b', target: 'c' })],
      flows: [flow, second],
    },
    path: [],
    outer: null,
    mode: 'present',
    flowPlayback: { active: true, flowId: 'f', step: 1 },
  });
});

afterEach(() => {
  document.body.innerHTML = '';
  useUiStore.getState().resetPresentation();
  useUiStore.getState().setShortcutsOpen(false);
  setFullscreenHost(null);
  vi.useRealTimers();
});

describe('the way out', () => {
  it('is one control, named in full, and it leaves the presentation', () => {
    const playback = playing(1);
    mount(playback);
    const exits = screen.getAllByRole('button', { name: /exit/i });
    expect(exits).toHaveLength(1);
    expect(exits[0]!.getAttribute('aria-label')).toBe('Exit presentation');
    exits[0]!.click();
    expect(playback.stop).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().mode).toBe('edit');
  });
});

describe('Focus: how much of the diagram stays in the picture', () => {
  it('says which is in use, and offers the three', () => {
    const playback = playing(1, { staging: 'isolation' });
    mount(playback);
    const control = button('Focus: Isolation');
    expect(control.getAttribute('aria-expanded')).toBe('false');
    act(() => control.click());
    expect(control.getAttribute('aria-expanded')).toBe('true');
    const choices = screen.getAllByRole('menuitemradio');
    expect(choices.map((choice) => choice.getAttribute('aria-label'))).toEqual(['Spotlight', 'Isolation', 'Unfold']);
    expect(choices.map((choice) => choice.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    // Focus is inside before anything else can be pressed: on the one in use.
    expect(document.activeElement).toBe(choices[1]);

    act(() => choices[2]!.click());
    expect(playback.setStaging).toHaveBeenCalledWith('unfold');
    expect(menu('Focus')).toBeNull();
  });

  it('closes on its own Escape, which goes no further, and on a click anywhere else', () => {
    const playback = playing(1);
    mount(playback);
    const heard = vi.fn();
    window.addEventListener('keydown', heard);
    act(() => button('Focus: Spotlight').click());
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    window.removeEventListener('keydown', heard);
    expect(menu('Focus')).toBeNull();
    // The editor's own Escape ends the presentation: it never hears this one.
    expect(heard).not.toHaveBeenCalled();
    expect(playback.stop).not.toHaveBeenCalled();

    act(() => button('Focus: Spotlight').click());
    expect(menu('Focus')).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(menu('Focus')).toBeNull();
  });

  it('takes the arrows while it is open: none of them steps the flow underneath', () => {
    const playback = playing(1);
    mount(playback);
    act(() => button('Focus: Spotlight').click());
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Isolation');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: ' ' });
    expect(playback.next).not.toHaveBeenCalled();
  });

  it('cannot be changed for a flow whose author chose: it says so', () => {
    const playback = playing(1, { staging: 'unfold', stagingLocked: true });
    mount(playback);
    act(() => button('Focus: Unfold').click());
    const choices = screen.getAllByRole('menuitemradio') as HTMLButtonElement[];
    expect(choices.map((choice) => choice.disabled)).toEqual([true, true, false]);
    expect(menu('Focus')?.textContent).toContain(FOCUS_LOCKED);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    fireEvent.keyDown(window, { key: 'm' });
    expect(playback.setStaging).not.toHaveBeenCalled();
  });

  it('M steps through the three, round and round', () => {
    expect([nextFocus('spotlight'), nextFocus('isolation'), nextFocus('unfold')]).toEqual(['isolation', 'unfold', 'spotlight']);
    const playback = playing(1, { staging: 'isolation' });
    mount(playback);
    fireEvent.keyDown(window, { key: 'm' });
    expect(playback.setStaging).toHaveBeenLastCalledWith('unfold');
    // A chord is somebody else's.
    fireEvent.keyDown(window, { key: 'm', metaKey: true });
    expect(playback.setStaging).toHaveBeenCalledTimes(1);
  });

  it('offers nothing but the one in use while the author’s choice holds', () => {
    const chosen = vi.fn();
    const items = focusItems('unfold', true, chosen);
    expect(items.filter((item) => !item.disabled).map((item) => item.key)).toEqual(['unfold']);
    expect(focusItems('spotlight', false, chosen).every((item) => !item.disabled)).toBe(true);
  });
});

describe('More: what is reached for once a talk', () => {
  it('holds the pointer, the step again, the flows either side and the shortcuts', () => {
    const playback = playing(1);
    mount(playback);
    // Off the strip: each has its key, and the strip is what stays over the diagram.
    expect(screen.queryByRole('button', { name: 'Pointer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Previous flow' })).toBeNull();
    act(() => button('More').click());
    const items = screen.getAllByRole('menuitem') as HTMLButtonElement[];
    expect(items.map((item) => item.getAttribute('aria-label'))).toEqual(['Pointer', 'Play this step again', 'Previous flow', 'Next flow: A refund', 'Keyboard shortcuts']);
    // The first flow has none before it.
    expect(items[2]!.disabled).toBe(true);

    act(() => items[0]!.click());
    expect(useUiStore.getState().presentation.pointer).toBe(true);
    expect(menu('More')).toBeNull();

    act(() => button('More').click());
    expect(screen.getAllByRole('menuitem')[0]!.getAttribute('aria-label')).toBe('Pointer off');
    act(() => screen.getByRole('menuitem', { name: 'Play this step again' }).click());
    expect(playback.replayStep).toHaveBeenCalledTimes(1);

    act(() => button('More').click());
    act(() => screen.getByRole('menuitem', { name: 'Next flow: A refund' }).click());
    expect(playback.nextFlow).toHaveBeenCalledTimes(1);

    act(() => button('More').click());
    act(() => screen.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click());
    expect(useUiStore.getState().shortcutsOpen).toBe(true);
  });

  it('offers the step again only while a step is told', () => {
    mount(playing(0, { stage: 'opening', current: null }));
    act(() => button('More').click());
    expect(screen.queryByRole('menuitem', { name: 'Play this step again' })).toBeNull();
  });

  it('opens one menu at a time', () => {
    mount(playing(1));
    act(() => button('Focus: Spotlight').click());
    act(() => button('More').click());
    expect(menu('Focus')).toBeNull();
    expect(menu('More')).not.toBeNull();
    expect(screen.getAllByRole('menu')).toHaveLength(1);
  });

  it('Shift R tells the step once more; R alone still hands the camera back', () => {
    const playback = playing(1);
    mount(playback);
    fireEvent.keyDown(window, { key: 'R', shiftKey: true });
    expect(playback.replayStep).toHaveBeenCalledTimes(1);
    expect(playback.resumeFraming).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'r' });
    expect(playback.resumeFraming).toHaveBeenCalledTimes(1);
    expect(playback.replayStep).toHaveBeenCalledTimes(1);
  });
});

describe('full screen', () => {
  /** A window that can be made the whole screen: the desktop's way in, which a test can stand in for. */
  function shell() {
    let on = false;
    const host: FullscreenHost = { get: vi.fn(async () => on), set: vi.fn(async (next: boolean) => (on = next)) };
    setFullscreenHost(host);
    return host;
  }

  it('is not offered where the window cannot be made the whole screen, and its key does nothing', () => {
    mount(playing(1));
    expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull();
    fireEvent.keyDown(window, { key: 'f' });
    expect(isFullscreen()).toBe(false);
  });

  it('is one control that says how the window is, and F does the same', async () => {
    const host = shell();
    mount(playing(1));
    fireEvent.click(button('Full screen'));
    await vi.waitFor(() => expect(button('Leave full screen')).toBeTruthy());
    expect(host.set).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(window, { key: 'f' });
    await vi.waitFor(() => expect(button('Full screen')).toBeTruthy());
    expect(host.set).toHaveBeenLastCalledWith(false);
  });

  it('follows a window made the whole screen by other means', async () => {
    let on = true;
    setFullscreenHost({ get: async () => on, set: async (next) => (on = next) });
    mount(playing(1));
    // The system's own menu or key, before the presentation began.
    await vi.waitFor(() => expect(button('Leave full screen')).toBeTruthy());
  });

  it('leaves Shift F to the flow picker', () => {
    const host = shell();
    const playback = playing(1);
    mount(playback);
    fireEvent.keyDown(window, { key: 'F', shiftKey: true });
    expect(host.set).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeTruthy();
  });
});

describe('a step asked for again', () => {
  it('is the same step with its motion keyed anew, and nothing else changed', () => {
    const state = () => useEditorStore.getState();
    const before = stepContextOf(state())!;
    state().setFlowPlayback({ again: 1 });
    const after = stepContextOf(state())!;
    expect(after.transitionKey).not.toBe(before.transitionKey);
    expect([...after.sources]).toEqual([...before.sources]);
    expect([...after.targets]).toEqual([...before.targets]);
    expect(state().flowPlayback.step).toBe(1);
    state().setFlowPlayback({ again: 2 });
    expect(stepContextOf(state())!.transitionKey).not.toBe(after.transitionKey);
  });

  it('is forgotten, with the presenter’s choice of focus, when the presentation ends', () => {
    const state = () => useEditorStore.getState();
    state().setFlowPlayback({ again: 3, staging: 'isolation' });
    state().setFlowPlayback({ active: false });
    expect(state().flowPlayback.again).toBeUndefined();
    expect(state().flowPlayback.staging).toBeUndefined();
  });
});

describe('the controls at rest', () => {
  const idle = () => useUiStore.getState().presentation.idle;

  it('rest after a while with nothing moved or pressed, and come back at the first movement', () => {
    vi.useFakeTimers();
    renderHook(() => useChromeRest(true, false));
    expect(idle()).toBe(false);
    act(() => void vi.advanceTimersByTime(REST_AFTER_MS - 1));
    expect(idle()).toBe(false);
    act(() => void vi.advanceTimersByTime(1));
    expect(idle()).toBe(true);
    act(() => void window.dispatchEvent(new Event('pointermove')));
    expect(idle()).toBe(false);
    // Each movement starts the wait again.
    act(() => void vi.advanceTimersByTime(REST_AFTER_MS - 1));
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' })));
    act(() => void vi.advanceTimersByTime(REST_AFTER_MS - 1));
    expect(idle()).toBe(false);
  });

  it('stay up while they are in use, however long', () => {
    vi.useFakeTimers();
    const { rerender } = renderHook(({ held }) => useChromeRest(true, held), { initialProps: { held: false } });
    act(() => void vi.advanceTimersByTime(REST_AFTER_MS));
    expect(idle()).toBe(true);
    // A menu opens, a note is read, the camera is taken by hand: up at once, and kept up.
    rerender({ held: true });
    expect(idle()).toBe(false);
    act(() => void vi.advanceTimersByTime(REST_AFTER_MS * 4));
    expect(idle()).toBe(false);
    rerender({ held: false });
    act(() => void vi.advanceTimersByTime(REST_AFTER_MS));
    expect(idle()).toBe(true);
  });

  it('are left as they were when the presentation ends', () => {
    vi.useFakeTimers();
    const { unmount } = renderHook(() => useChromeRest(true, false));
    act(() => void vi.advanceTimersByTime(REST_AFTER_MS));
    expect(idle()).toBe(true);
    unmount();
    expect(idle()).toBe(false);
    renderHook(() => useChromeRest(false, false));
    act(() => void vi.advanceTimersByTime(REST_AFTER_MS * 2));
    expect(idle()).toBe(false);
  });

  it('hold the strip up while a menu is open over it', () => {
    vi.useFakeTimers();
    mount(playing(1));
    const strip = () => document.querySelector('.dc-explain')!;
    act(() => void vi.advanceTimersByTime(REST_AFTER_MS));
    expect(strip().getAttribute('data-receded')).toBe('true');
    act(() => button('More').click());
    expect(strip().getAttribute('data-receded')).toBeNull();
    act(() => void vi.advanceTimersByTime(REST_AFTER_MS * 2));
    expect(strip().getAttribute('data-receded')).toBeNull();
  });
});
