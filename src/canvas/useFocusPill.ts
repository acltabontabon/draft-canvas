import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useEditorStore } from '../store/editorStore';

/**
 * Where the pill that says what a focus is showing sits on screen (`FocusIndicator`), for a popover
 * that should not be placed on it. `null` while no focus is on.
 *
 * Measured when the focus changes and when the window is resized, and kept: a popover is placed
 * again on every pan and zoom, and the pill does not move with the camera, so reading its box
 * there would be a layout read per camera frame for an answer that cannot have changed.
 *
 * The caller re-renders when the focus does (this subscribes to it), and the measurement is taken
 * in a layout effect, so call this before the hook that does the placing: its own layout effect
 * then runs with the pill already measured.
 */
export function useFocusPill(): RefObject<DOMRect | null> {
  const focus = useEditorStore((state) => state.focus);
  const pill = useRef<DOMRect | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      pill.current = focus.active ? (window.document.querySelector('.dc-focus-indicator')?.getBoundingClientRect() ?? null) : null;
    };
    measure();
    if (!focus.active) return;
    // Capturing, so the box is fresh before anything that places against it hears the same resize.
    window.addEventListener('resize', measure, true);
    return () => window.removeEventListener('resize', measure, true);
  }, [focus]);
  return pill;
}
