import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNamedInView } from '../src/canvas/keepInView';
import { cameraNow, headingTo, holdStill, provideCamera, settle } from '../src/canvas/liveCamera';
import { createDocument, createNode } from '../src/document/factory';
import { useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';

vi.mock('../src/lib/preferences', () => ({ readPreference: () => null, writePreference: () => {}, removePreference: () => {} }));
const setViewport = vi.hoisted(() => vi.fn(() => Promise.resolve(true)));
vi.mock('@xyflow/react', async (original) => ({ ...(await original<typeof import('@xyflow/react')>()), useReactFlow: () => ({ setViewport }) }));

/** Shapes put beside one near the edge of a 1280 × 800 window, seen at 100% from its top left corner. */
describe('a shape just made is on screen', () => {
  let forget: () => void;
  const near = createNode({ id: 'near', type: 'service', x: 1000, y: 300, text: 'Orders' });
  const past = createNode({ id: 'past', type: 'service', x: 1290, y: 300, text: 'Billing' });

  beforeEach(() => {
    settle();
    setViewport.mockClear();
    forget = provideCamera(() => ({ camera: { x: 0, y: 0, zoom: 1 }, view: { width: 1280, height: 800 } }));
    useEditorStore.getState().setDocument({ ...createDocument('In view'), nodes: [near, past] });
    renderHook(() => useNamedInView());
  });
  afterEach(() => {
    act(() => { useUiStore.setState({ editRequestId: null, settleNodeIds: [], grownBox: null }); });
    cleanup();
    forget();
    settle();
  });

  const moved = () => setViewport.mock.calls.map((call) => (call as unknown as [{ x: number; y: number; zoom: number }])[0]);

  it('slides just far enough to show one whose name is being typed, and leaves one that shows alone', () => {
    act(() => useUiStore.getState().requestEdit('near'));
    expect(moved()).toEqual([]);
    act(() => useUiStore.getState().requestEdit('past'));
    expect(moved()).toEqual([{ x: 1280 - 56 - (1290 + 176), y: 0, zoom: 1 }]);
  });

  // Was: "Connect Data Store" on a shape near the edge drew an arrow off the screen and nothing else.
  it('shows what a shape’s own actions put beside it', () => {
    act(() => {
      useEditorStore.getState().setDocument({ ...createDocument('In view'), nodes: [near] });
      useEditorStore.getState().addDataStore('near');
    });
    const made = useEditorStore.getState().document.nodes.at(-1)!;
    expect(made.type).toBe('database');
    expect(moved()).toHaveLength(1);
    expect(made.x + made.width + moved()[0]!.x).toBeLessThanOrEqual(1280);
  });

  // Was: near the foot of the window the next line was typed out of sight.
  it('follows words as the box they are typed into grows, and keeps the end of one too tall to show', () => {
    const note = createNode({ id: 'note', type: 'note', x: 200, y: 600, text: '' });
    const field = window.document.body.appendChild(window.document.createElement('textarea'));
    field.value = 'one\ntwo\nthree';
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
    act(() => useEditorStore.getState().setDocument({ ...createDocument('In view'), nodes: [note] }));

    act(() => useUiStore.getState().setGrownBox({ id: 'note', height: 120 }));
    expect(moved()).toEqual([]);
    act(() => useUiStore.getState().setGrownBox({ id: 'note', height: 260 }));
    const [first] = moved();
    expect(600 + 260 + first!.y).toBeLessThanOrEqual(800);
    expect(600 + first!.y).toBeGreaterThan(0);

    // Taller than the window: its foot, where the typing is. Typed into further up, it stays put.
    settle();
    act(() => useUiStore.getState().setGrownBox({ id: 'note', height: 1400 }));
    const last = moved().at(-1)!;
    expect(600 + 1400 + last.y).toBeLessThanOrEqual(800);
    expect(600 + 1400 + last.y).toBeGreaterThan(600);
    const calls = moved().length;
    settle();
    field.setSelectionRange(2, 2);
    act(() => useUiStore.getState().setGrownBox({ id: 'note', height: 1420 }));
    expect(moved()).toHaveLength(calls);
    field.remove();
  });

  // Was: a corner pulled while the view still slid changed the shape by the slide too.
  it('stops where it has got to when a grip is taken hold of, at the zoom it was going to', () => {
    const place = vi.fn();
    const withdraw = provideCamera(() => ({ camera: { x: 4, y: 7, zoom: 0.9999 }, view: { width: 1280, height: 800 } }), place);
    headingTo({ x: 6, y: 9, zoom: 1 }, 1000);
    holdStill();
    expect(place).toHaveBeenLastCalledWith({ x: 4, y: 7, zoom: 1 });
    expect(cameraNow()!.camera).toEqual({ x: 4, y: 7, zoom: 0.9999 });
    // A move that was changing the zoom is held at the one it had got to.
    headingTo({ x: 6, y: 9, zoom: 2 }, 1000);
    holdStill();
    expect(place).toHaveBeenLastCalledWith({ x: 4, y: 7, zoom: 0.9999 });
    withdraw();
  });
});
