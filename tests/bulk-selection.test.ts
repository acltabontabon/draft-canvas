import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BULK, BULK_CHANGE, selectionFlipped } from '../src/canvas/bulkSelection';

/**
 * A bulk change skips the fade on connection handles (`canvas/bulkSelection.ts`): 6,000 of them
 * fading at once were 6,000 compositor layers, and seconds of a frozen canvas. What must hold is
 * when the canvas is marked and for how long: on from the commit that changes the shapes, still on
 * for the style pass of the frame after it, and off again so the next hover fades as it always has.
 */

const css = readFileSync('src/styles/canvas.css', 'utf8');

let frames: FrameRequestCallback[] = [];

/** Runs the animation frame callbacks queued so far, as one frame does: later ones wait for the next. */
function frame() {
  const due = frames;
  frames = [];
  for (const callback of due) callback(0);
}

function canvasWith(shapes: number) {
  const canvas = document.createElement('div');
  canvas.className = 'dc-canvas';
  const made = Array.from({ length: shapes }, () => canvas.appendChild(document.createElement('div')));
  document.body.append(canvas);
  return { canvas, shapes: made };
}

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
});

afterEach(() => {
  // Leave the module at rest for the next test: no batch being counted, no mark pending.
  frame();
  frame();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('bulk selection', () => {
  it('leaves a handful of shapes to fade', () => {
    const { canvas, shapes } = canvasWith(BULK - 1);
    for (const shape of shapes) selectionFlipped(shape);
    expect(canvas.hasAttribute(BULK_CHANGE)).toBe(false);
    frame();
    expect(canvas.hasAttribute(BULK_CHANGE)).toBe(false);
  });

  it('counts each frame on its own: a few shapes at a time never add up', () => {
    const { canvas, shapes } = canvasWith(BULK * 2);
    for (const shape of shapes) {
      selectionFlipped(shape);
      frame();
    }
    expect(canvas.hasAttribute(BULK_CHANGE)).toBe(false);
  });

  it('marks the canvas as the shapes change, through the frame that styles them', () => {
    const { canvas, shapes } = canvasWith(BULK);
    for (const shape of shapes) selectionFlipped(shape);
    expect(canvas.hasAttribute(BULK_CHANGE)).toBe(true);
    // The frame's callbacks run before its style pass: the mark has to outlast them.
    frame();
    expect(canvas.hasAttribute(BULK_CHANGE)).toBe(true);
    frame();
    expect(canvas.hasAttribute(BULK_CHANGE)).toBe(false);
  });

  it('keeps the mark for a second bulk change that lands before the first has cleared', () => {
    const { canvas, shapes } = canvasWith(BULK);
    for (const shape of shapes) selectionFlipped(shape);
    frame();
    // Select all, then Escape a frame later: the first change's clearing must not strip the second's mark.
    for (const shape of shapes) selectionFlipped(shape);
    frame();
    expect(canvas.hasAttribute(BULK_CHANGE)).toBe(true);
    frame();
    expect(canvas.hasAttribute(BULK_CHANGE)).toBe(false);
  });

  it('is the mark the stylesheet drops the handle fade under', () => {
    expect(css).toMatch(new RegExp(`\\.dc-canvas\\[${BULK_CHANGE}\\] \\.dc-handle \\{\\s*transition: none;\\s*\\}`));
  });

  it('leaves a finger its ring around a resize handle, whatever is selected', () => {
    // The rule that drops the ring for a bulk selection, and the block it sits in. A side's reach is
    // four more elements a shape, and goes with it.
    const rule = css.indexOf('.dc-canvas[data-bulk-selection] .dc-resize-handle::before,\n  .dc-canvas[data-bulk-selection] .dc-resize-line::before {');
    expect(rule).toBeGreaterThan(-1);
    expect(css.slice(css.lastIndexOf('@media', rule), rule)).toMatch(/^@media \(not \(pointer: coarse\)\) \{\s*$/);
  });
});
