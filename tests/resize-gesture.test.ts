import type { NodeChange } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DraftRfNode } from '../src/canvas/projection';
import { beginResize, cancelResize, endResize, onResizeCancelled, resizeInHand, streamResize, wholeRect, withCorner } from '../src/canvas/resizeGesture';
import { snapResizeChanges, type NodeLookup } from '../src/canvas/dragSnap';
import { createNode } from '../src/document/factory';

/**
 * A resize writes the shape at the size its own frames last gave it, and is given up in every way a
 * drag is. It used to write the last frame React had drawn, which is behind a mouse still moving, and
 * Escape did nothing to it.
 */
const SHAPE = { x: 300, y: 200, width: 176, height: 68 };
const to = (width: number, height: number, resizing = true): NodeChange<DraftRfNode> => ({ type: 'dimensions', id: 'a', dimensions: { width, height }, resizing });
const at = (x: number, y: number, id = 'a'): NodeChange<DraftRfNode> => ({ type: 'position', id, position: { x, y } });

afterEach(() => endResize());

describe('where a resize has put its shape', () => {
  it('is the last frame asked for, whatever has been drawn, and the frame that ends it says nothing', () => {
    beginResize('a');
    const gesture = resizeInHand()!;
    for (let frame = 1; frame <= 10; frame += 1) streamResize(gesture, [at(300 - frame * 15, 200 - frame * 9), to(176 + frame * 15, 68 + frame * 9)], SHAPE);
    // The terminal frame carries React Flow's own size, unsnapped and with no place.
    streamResize(gesture, [to(999, 999, false)], SHAPE);
    expect(gesture.shown).toEqual({ x: 150, y: 110, width: 326, height: 158 });
  });

  it('keeps the place the shape has while a frame gives only a size, and takes no other shape’s frame', () => {
    beginResize('a');
    const gesture = resizeInHand()!;
    streamResize(gesture, [to(240, 90), at(0, 0, 'other')], SHAPE);
    expect(gesture.shown).toEqual({ x: 300, y: 200, width: 240, height: 90 });
  });

  it('is nothing for a grip pressed and let go without moving', () => {
    beginResize('a');
    expect(resizeInHand()?.shown).toBeNull();
  });

  // Was: the width caught a neighbour's 200, and every frame after it that only changed the height took
  // the shape, with the edge nobody had touched, another few units to the left.
  it.each([false, true])('leaves the far edge alone while one side is caught and the other pulled (Alt: %s)', (bypass) => {
    const node = { ...createNode({ id: 'a', type: 'service', x: SHAPE.x, y: SHAPE.y }), ...SHAPE };
    const neighbour = { x: -600, y: -600, width: 200, height: 400, peer: true };
    beginResize('a');
    const gesture = resizeInHand()!;
    const drawn = { position: { x: SHAPE.x, y: SHAPE.y } };
    const frame = (changes: NodeChange<DraftRfNode>[], held: boolean) => {
      const lookup = (() => drawn) as unknown as NodeLookup;
      const snapped = snapResizeChanges(withCorner(gesture, changes, SHAPE), lookup, [neighbour], new Map([['a', node]]), { zoom: 1, bypass: held });
      streamResize(gesture, snapped.changes, SHAPE);
      drawn.position = { x: gesture.shown!.x, y: gesture.shown!.y };
      return gesture.shown!;
    };
    // The bottom-left grip: the pointer 20 to the left, then only down.
    expect(frame([at(280, 200), to(196, 90)], false)).toEqual({ x: 276, y: 200, width: 200, height: 90 });
    for (let height = 100; height < 160; height += 10) {
      const shown = frame([to(196, height)], bypass);
      expect(shown.x + shown.width).toBe(SHAPE.x + SHAPE.width);
      expect(shown.width).toBe(bypass ? 196 : 200);
    }
  });

  // The centre line of a shape 177 wide: the right edge, which nobody had touched, went along by one.
  it('is written in whole units without moving the edge that was not pulled', () => {
    const whole = wholeRect({ x: 188.5, y: 200, width: 247.5, height: 68 });
    expect(whole.x + whole.width).toBe(436);
    expect(whole).toEqual({ x: 189, y: 200, width: 247, height: 68 });
  });
});

describe('giving a resize up', () => {
  // jsdom refuses vitest's own window as an event's `view`, which React Flow's drag needs to end by.
  const Real = MouseEvent;
  beforeEach(() => {
    vi.stubGlobal('MouseEvent', class extends Real {
      constructor(type: string, init?: MouseEventInit) {
        super(type, { ...init, view: null });
      }
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
  const pointer = (init: { pointerType?: string; buttons: number }) =>
    window.dispatchEvent(Object.assign(new MouseEvent('pointermove', { buttons: init.buttons, clientX: 40, clientY: 30 }), { pointerType: init.pointerType ?? 'mouse' }));

  // jsdom has no `TouchEvent`; what is read of one is how many fingers are down.
  const finger = (type = 'touchstart', touches = 1) => Object.assign(new Event(type), { touches: Array(touches) }) as unknown as TouchEvent;

  it.each([
    ['Escape', () => press('Escape')],
    ['the window losing focus', () => window.dispatchEvent(new Event('blur'))],
    ['a mouse moving with no button down', () => pointer({ buttons: 0 })],
    ['access taken away', () => cancelResize()],
    ['another button', () => window.dispatchEvent(new MouseEvent('mousedown', { button: 2, cancelable: true }))],
  ])('puts the shape back once, for %s', (_, giveUp) => {
    const back = vi.fn();
    const stop = onResizeCancelled(back);
    beginResize('a');
    pointer({ buttons: 1 });
    expect(back).not.toHaveBeenCalled();
    giveUp();
    giveUp();
    expect(back.mock.calls).toEqual([['a']]);
    expect(resizeInHand()?.cancelled).toBe(true);
    stop();
  });

  // Was: the first finger went on resizing while two of them zoomed the canvas under it, and a touch
  // the system took for itself wrote the size it happened to have.
  it.each([
    ['a second finger', () => window.dispatchEvent(finger('touchstart', 2))],
    ['the system taking the touch', () => window.dispatchEvent(finger('touchcancel', 0))],
  ])('puts a shape resized by touch back once, for %s', (_, giveUp) => {
    const back = vi.fn();
    const stop = onResizeCancelled(back);
    beginResize('a', finger());
    window.dispatchEvent(finger('touchstart', 1));
    expect(back).not.toHaveBeenCalled();
    giveUp();
    giveUp();
    expect(back.mock.calls).toEqual([['a']]);
    stop();
  });

  it('sends the release that went missing, so the gesture ends the way it always does', () => {
    const released = vi.fn();
    document.addEventListener('mouseup', released);
    beginResize('a');
    pointer({ buttons: 0 });
    expect(released).toHaveBeenCalledTimes(1);
    document.removeEventListener('mouseup', released);
  });

  it('leaves the moves a browser makes up after a finger alone, and hears nothing once it is over', () => {
    const back = vi.fn();
    const stop = onResizeCancelled(back);
    beginResize('a', finger());
    pointer({ buttons: 0 });
    expect(back).not.toHaveBeenCalled();
    endResize();
    press('Escape');
    expect(back).not.toHaveBeenCalled();
    stop();
  });
});
