import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFocusPill } from '../src/canvas/useFocusPill';
import { createDocument } from '../src/document/factory';
import { useEditorStore } from '../src/store/editorStore';

const editor = () => useEditorStore.getState();
const rendered = vi.fn();
let pill: HTMLDivElement;
let measured: ReturnType<typeof vi.fn>;

/** The hook as a popover uses it: the box it reads, and a count of the times it was rendered. */
const mount = () =>
  renderHook(() => {
    rendered();
    return useFocusPill();
  }).result.current;

beforeEach(() => {
  editor().setDocument(createDocument('Pill'));
  rendered.mockClear();
  pill = document.createElement('div');
  pill.className = 'dc-focus-indicator';
  measured = vi.fn(() => new DOMRect(400, 60, 220, 34));
  pill.getBoundingClientRect = measured as unknown as () => DOMRect;
  document.body.append(pill);
});

afterEach(() => pill.remove());

describe('where the focus pill is, for a popover to keep off', () => {
  it('is nothing, and nothing is measured, while no focus is on', () => {
    const read = mount();
    expect(read.current).toBeNull();
    expect(measured).not.toHaveBeenCalled();
  });

  it('is measured once as a focus arrives, and read from then on without touching the layout', () => {
    const read = mount();
    act(() => editor().enterFocus(['a'], []));
    expect(measured).toHaveBeenCalledTimes(1);
    expect(read.current).toMatchObject({ left: 400, top: 60, width: 220, height: 34 });
    // A pan or a zoom places the popover again, every frame: each reads the box it already has.
    for (let frame = 0; frame < 60; frame += 1) expect(read.current!.top).toBe(60);
    expect(measured).toHaveBeenCalledTimes(1);
  });

  it('is measured again when the focus changes, when the window is resized, and let go of when the focus leaves', () => {
    const read = mount();
    act(() => editor().enterFocus(['a'], []));
    const before = rendered.mock.calls.length;
    // Another question: other words in the pill, and a caller that is rendered again to place against it.
    act(() => editor().enterFocus(['a', 'b'], []));
    expect(measured).toHaveBeenCalledTimes(2);
    expect(rendered.mock.calls.length).toBeGreaterThan(before);
    measured.mockReturnValue(new DOMRect(300, 60, 220, 34));
    act(() => void window.dispatchEvent(new Event('resize')));
    expect(measured).toHaveBeenCalledTimes(3);
    expect(read.current!.left).toBe(300);
    act(() => editor().exitFocus());
    expect(read.current).toBeNull();
    act(() => void window.dispatchEvent(new Event('resize')));
    expect(measured).toHaveBeenCalledTimes(3);
  });
});
