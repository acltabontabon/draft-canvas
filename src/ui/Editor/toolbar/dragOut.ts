import type { PointerEvent as ReactPointerEvent } from 'react';
import { DRAW_THRESHOLD_PX } from '../../../canvas/gestureThresholds';
import type { Preset } from '../../../lib/presets';
import { useUiStore } from '../../../store/uiStore';

/**
 * A press on a tool that travels further than a click slips drags its shape out onto the canvas
 * (`canvas/CarriedShape.tsx` takes it from there); one that does not is the click it always was.
 */
export function dragOut(event: ReactPointerEvent, preset: Preset, onLeave?: () => void): void {
  if (event.button !== 0 || !event.isPrimary) return;
  const { pointerId, clientX, clientY } = event;
  const stop = () => {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', stop, true);
    window.removeEventListener('pointercancel', stop, true);
  };
  const onMove = (moved: PointerEvent) => {
    if (moved.pointerId !== pointerId) return;
    if (moved.pointerType === 'mouse' && moved.buttons === 0) return stop();
    if (Math.hypot(moved.clientX - clientX, moved.clientY - clientY) < DRAW_THRESHOLD_PX) return;
    stop();
    useUiStore.getState().arm(preset);
    useUiStore.getState().setCarrying(pointerId);
    onLeave?.();
  };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', stop, true);
  window.addEventListener('pointercancel', stop, true);
}
