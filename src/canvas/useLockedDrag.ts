import { useEffect, type RefObject } from 'react';
import { sayPositionLocked, useEditorStore } from '../store/editorStore';
import { nodeIndex } from '../store/selectors';
import { DRAG_THRESHOLD_PX } from './gestureThresholds';

/**
 * What a press inside a shape may land on that is not a grab of the shape: a handle starts a
 * connector, a control is pressed, text is being typed, and anything marked `nodrag` has a gesture
 * of its own (a sequence's rows, an attachment card).
 */
const NOT_A_GRAB = '.react-flow__handle, .react-flow__resize-control, .nodrag, button, a, input, textarea, select, [contenteditable="true"]';

/**
 * A drag tried on a position-locked shape (`DraftNode.held`). React Flow is never handed such a
 * shape to drag (`projection.ts`), so nothing moves and no frame shows it anywhere else; this is
 * what says why, once the press has travelled as far as a drag needs to begin. Listens on the
 * canvas, in the capture phase, and only watches the pointer while a press on a locked shape is
 * down: nothing runs for any other gesture.
 */
export function useLockedDrag(pane: RefObject<HTMLElement | null>, enabled: boolean): void {
  useEffect(() => {
    const element = pane.current;
    if (!element || !enabled) return;
    let stop: (() => void) | null = null;
    const onDown = (event: PointerEvent) => {
      stop?.();
      if (event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return;
      if (event.target.closest(NOT_A_GRAB)) return;
      const id = event.target.closest('.react-flow__node')?.getAttribute('data-id');
      if (!id || nodeIndex(useEditorStore.getState().document.nodes).get(id)?.held !== true) return;
      const from = { x: event.clientX, y: event.clientY };
      const pointer = event.pointerId;
      const onMove = (move: PointerEvent) => {
        if (move.pointerId !== pointer || Math.hypot(move.clientX - from.x, move.clientY - from.y) < DRAG_THRESHOLD_PX) return;
        stop?.();
        // Still locked: an unlock by a collaborator mid-press makes this an ordinary click.
        if (nodeIndex(useEditorStore.getState().document.nodes).get(id)?.held === true) sayPositionLocked([id]);
      };
      const onEnd = (end: PointerEvent) => {
        if (end.pointerId === pointer) stop?.();
      };
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onEnd, true);
      window.addEventListener('pointercancel', onEnd, true);
      stop = () => {
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onEnd, true);
        window.removeEventListener('pointercancel', onEnd, true);
        stop = null;
      };
    };
    element.addEventListener('pointerdown', onDown, true);
    return () => {
      stop?.();
      element.removeEventListener('pointerdown', onDown, true);
    };
  }, [pane, enabled]);
}
