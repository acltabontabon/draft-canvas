import type { NodeChange } from '@xyflow/react';
import type { Rect } from '../edges/routing';
import { pointer } from '../store/uiStore';
import type { DraftRfNode } from './projection';
import { withoutContextMenu } from './strayEvents';

/**
 * The shape being resized: where the gesture's own frames have put it, and the ways it is given up.
 *
 * React Flow streams a resize as it streams a drag, and has the same three gaps. What it reports as
 * its nodes is the last frame React has rendered, which is behind the pointer: let go while the mouse
 * was still moving and the shape sprang back by the frames not drawn yet, further the slower the
 * machine (`dragStream.ts` has the drag's half of this). It has no cancel. And it waits for ever for a
 * release that never reaches the page.
 *
 * The pointer it wears is the grip's alone too, and the grip stops where the shape does: at its
 * smallest, at its largest, or pulled onto a line. The mouse went on without it and showed whatever lay
 * beneath, as if the resize had been let go (`holdCursor`).
 *
 * One pointer, so one resize: it lives here rather than in the shape that starts it, because the
 * canvas is what hears its frames and what puts the shape back.
 */
export interface ResizeGesture {
  readonly id: string;
  /** Where the last frame put it: what letting go commits. */
  shown: Rect | null;
  /** Where React Flow last said its corner is, before any snap: it says so only when that changes. */
  corner: { x: number; y: number } | null;
  /** Given up: its frames are dropped, and so is what letting go would commit. */
  cancelled: boolean;
}

let inHand: ResizeGesture | null = null;
let stopWatching: (() => void) | null = null;
let letGoOfCursor: (() => void) | null = null;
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
  letGoOfCursor?.();
  for (const run of [...putBack]) run(inHand.id);
}

/**
 * Keeps the grip's own pointer until the resize is over, wherever the mouse goes: a clear sheet over
 * the window that wears it. One element, because a rule for it on the canvas would restyle every
 * shape. Its cursor is read off the grip, so it is the drawn one, or the system's where that was asked for.
 *
 * Without the mark of a connector that meets the side there (`data-edge-hover`, `Canvas.tsx`), which says
 * what a click would take: this is no click any more, and the hand stayed for the whole of the resize.
 */
function holdCursor(grip: Element): void {
  const sheet = document.createElement('div');
  sheet.className = 'dc-gesture-cursor';
  grip.removeAttribute('data-edge-hover');
  sheet.style.cursor = getComputedStyle(grip).cursor;
  // The canvas under it goes on hearing what it always has: where the mouse is, and a scroll.
  sheet.addEventListener('pointermove', (event) => {
    pointer.screenX = event.clientX;
    pointer.screenY = event.clientY;
    pointer.known = true;
  });
  sheet.addEventListener('wheel', (event) => {
    event.preventDefault();
    canvas?.querySelector('.react-flow__pane')?.dispatchEvent(new WheelEvent('wheel', event));
  }, { passive: false });
  const canvas = grip.closest('.dc-canvas');
  (canvas ?? document.body).append(sheet);
  letGoOfCursor = () => {
    sheet.remove();
    letGoOfCursor = null;
  };
}

/**
 * A grip has been pressed. Watches for the ways out a drag has (`Canvas.tsx`): Escape, the window
 * losing focus, another button, and a mouse that moves with no button down because its release went
 * missing. For a finger, a second one (that is a pinch) and the system taking the touch.
 */
export function beginResize(id: string, press?: MouseEvent | TouchEvent): void {
  endResize();
  inHand = { id, shown: null, corner: null, cancelled: false };
  const touch = press !== undefined && 'touches' in press;
  const grip = !touch && press?.target instanceof Element ? press.target.closest('.react-flow__resize-control') : null;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !inHand || inHand.cancelled) return;
    event.preventDefault();
    event.stopPropagation();
    cancelResize();
  };
  const onMouseMove = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || !inHand) return;
    if (event.buttons !== 0) {
      // Once it really moves, never on the press: a sheet under a click or a double click would take it.
      const still = press && 'clientX' in press && press.clientX === event.clientX && press.clientY === event.clientY;
      if (grip && !still && !letGoOfCursor && !inHand.cancelled) holdCursor(grip);
      return;
    }
    cancelResize();
    // The release that went missing, so every layer finishes the way it always does.
    document.documentElement.dispatchEvent(
      new MouseEvent('mouseup', { view: window, bubbles: true, cancelable: true, clientX: event.clientX, clientY: event.clientY }),
    );
  };
  // Another button ends React Flow's resize where it stands, and asked for a menu over it.
  const onOtherButton = (event: MouseEvent) => {
    if (event.button === 0) return;
    event.preventDefault();
    event.stopPropagation();
    withoutContextMenu();
    cancelResize();
  };
  const onSecondFinger = (event: TouchEvent) => {
    if (event.touches.length > 1) cancelResize();
  };
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('blur', cancelResize);
  if (touch) {
    window.addEventListener('touchstart', onSecondFinger, { capture: true, passive: true });
    window.addEventListener('touchcancel', cancelResize, true);
  } else {
    window.addEventListener('pointermove', onMouseMove, true);
    window.addEventListener('mousedown', onOtherButton, true);
  }
  stopWatching = () => {
    letGoOfCursor?.();
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('blur', cancelResize);
    window.removeEventListener('touchstart', onSecondFinger, true);
    window.removeEventListener('touchcancel', cancelResize, true);
    window.removeEventListener('pointermove', onMouseMove, true);
    window.removeEventListener('mousedown', onOtherButton, true);
  };
}

/** The gesture is over, kept or not. */
export function endResize(): void {
  stopWatching?.();
  stopWatching = null;
  inHand = null;
}

/**
 * One frame's changes, before snapping, always with the place that belongs to their size. React Flow
 * leaves the place out of a frame that did not move it, and what is drawn is no stand-in for it: that
 * is where the last frame was *snapped* to. Beside a size that was not, a corner that had caught a
 * neighbour's width was short of it again by as much, and the shape crept a few units a frame.
 */
export function withCorner(gesture: ResizeGesture, changes: NodeChange<DraftRfNode>[], committed: Rect): NodeChange<DraftRfNode>[] {
  const place = changes.find((change) => change.type === 'position' && change.id === gesture.id && change.position);
  if (place?.type === 'position' && place.position) {
    gesture.corner = place.position;
    return changes;
  }
  const { corner } = gesture;
  // Never moved, so it is where the diagram has it, unless a snap has put it somewhere since.
  const { x, y } = corner ?? committed;
  const shown = gesture.shown ?? committed;
  return x === shown.x && y === shown.y && !corner ? changes : [...changes, { type: 'position', id: gesture.id, position: { x, y } }];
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
