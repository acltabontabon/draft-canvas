// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { usePopoverDrag } from '../src/canvas/usePopoverDrag';

afterEach(() => vi.unstubAllGlobals());

function Panel() {
  const ref = useRef<HTMLDivElement>(null);
  const { pin } = usePopoverDrag(ref, 'n1') as { pin: () => void };
  return <div className="react-flow"><div ref={ref} data-testid="panel" onClick={() => pin()} /></div>;
}

// Was: watching the canvas answers once by itself, and a panel growing under its own field's grip,
// which is what had marked it moved, was pulled up from under the pointer.
it('brings a moved panel back only when the canvas has changed size', async () => {
  let resized = () => {};
  vi.stubGlobal('ResizeObserver', class {
    constructor(told: () => void) { resized = told; }
    observe() {}
    disconnect() {}
  });
  const { getByTestId, container } = render(<Panel />);
  const panel = getByTestId('panel');
  const canvas = container.querySelector('.react-flow')!;
  let height = 400;
  Object.defineProperty(canvas, 'clientHeight', { get: () => height });
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 600, height);
  panel.getBoundingClientRect = () => new DOMRect(100, 100, 200, 350);
  act(() => panel.click());
  act(() => resized());
  expect(panel.style.translate).toBe('');
  height = 380;
  act(() => resized());
  expect(panel.style.translate).toBe('0px -78px');
});
