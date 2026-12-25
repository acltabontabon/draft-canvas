import type { NodeChange } from '@xyflow/react';
import type { Rect } from '../edges/routing';
import type { DraftRfNode } from './projection';

/**
 * The shape being resized: where the gesture's own frames have put it, and the ways it is given up.
 *
 * React Flow streams a resize as it streams a drag, and has the same three gaps. What it reports as
 * its nodes is the last frame React has rendered, which is behind the pointer: let go while the mouse
 * was still moving and the shape sprang back by the frames not drawn yet, further the slower the
 * machine (`dragStream.ts` has the drag's half of this). It has no cancel. And it waits for ever for a
 * release that never reaches the page.
 *
 * One pointer, so one resize: it lives here rather than in the shape that starts it, because the
 * canvas is what hears its frames and what puts the shape back.
 */
export interface ResizeGesture {
  readonly id: string;
  /** Where the last frame put it: what letting go commits. */
  shown: Rect | null;
  /** Given up: its frames are dropped, and so is what letting go would commit. */
  cancelled: boolean;
}

let inHand: ResizeGesture | null = null;
let stopWatching: (() => void) | null = null;
const putBack = new Set<(id: string) => void>();

export const resizeInHand = (): ResizeGesture | null => inHand;

/** Registers how a resize given up is put back on screen: the canvas's, which draws it. */
export function onResizeCancelled(run: (id: string) => void): () => void {
  putBack.add(run);
  return () => void putBack.delete(run);
}

/** Gives the resize in hand up: the shape goes back to the size and place the diagram has it at. */
export function cancelResize(): void {
  if (!inHand || inHand.cancelled) return;
  inHand.cancelled = true;
  for (const run of [...putBack]) run(inHand.id);
}

/** A grip has been pressed. Watches for the ways out a drag has (`Canvas.tsx`): Escape, the window
 *  losing focus, and a mouse that moves with no button down because its release went missing. */
export function beginResize(id: string, touch = false): void {
  endResize();
  inHand = { id, shown: null, cancelled: false };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !inHand || inHand.cancelled) return;
    event.preventDefault();
    event.stopPropagation();
    cancelResize();
  };
  const onButtonless = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || event.buttons !== 0 || !inHand) return;
    cancelResize();
    // The release that went missing, so every layer finishes the way it always does.
    document.documentElement.dispatchEvent(
      new MouseEvent('mouseup', { view: window, bubbles: true, cancelable: true, clientX: event.clientX, clientY: event.clientY }),
    );
  };
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('blur', cancelResize);
  if (!touch) window.addEventListener('pointermove', onButtonless, true);
  stopWatching = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('blur', cancelResize);
    window.removeEventListener('pointermove', onButtonless, true);
  };
}

/** The gesture is over, kept or not. */
export function endResize(): void {
  stopWatching?.();
  stopWatching = null;
  inHand = null;
}

/** Takes one frame's changes, after snapping, into where the gesture has the shape. */
export function streamResize(gesture: ResizeGesture, changes: readonly NodeChange<DraftRfNode>[], committed: Rect): void {
  for (const change of changes) {
    if (!('id' in change) || change.id !== gesture.id) continue;
    if (change.type === 'position' && change.position) gesture.shown = { ...(gesture.shown ?? committed), x: change.position.x, y: change.position.y };
    if (change.type === 'dimensions' && change.dimensions && change.resizing === true) gesture.shown = { ...(gesture.shown ?? committed), ...change.dimensions };
  }
}

/**
 * `rect` in whole units, edge by edge. Its place and its size are each rounded when they are written:
 * rounded apart, a left edge let go on a half (the centre line of a shape an odd number of units
 * wide) took the right edge, which nobody had touched, a unit along with it.
 */
export function wholeRect(rect: Rect): Rect {
  const [x, y] = [Math.round(rect.x), Math.round(rect.y)];
  return { x, y, width: Math.round(rect.x + rect.width) - x, height: Math.round(rect.y + rect.height) - y };
}
