import { useRef, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';

/**
 * Keeps the keyboard in a row of controls when the one pressed goes with what it did (a choice
 * replaced by its counterpart, a chip taken off): it lands on the control now in that place, or the
 * last one left, or on `fallback` when the row itself is gone. Never moves a focus that is elsewhere.
 */
export function useFocusStays<T extends HTMLElement>(fallback: RefObject<HTMLElement | null>): { ref: RefObject<T | null>; onClickCapture: (event: ReactMouseEvent) => void } {
  const ref = useRef<T>(null);
  const onClickCapture = (event: ReactMouseEvent) => {
    const pressed = (event.target as Element).closest('button, select');
    if (!ref.current || !pressed) return;
    const at = [...ref.current.querySelectorAll('button, select')].indexOf(pressed);
    requestAnimationFrame(() => {
      if (pressed.isConnected || (document.activeElement && document.activeElement !== document.body)) return;
      const now = ref.current ? [...ref.current.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled)')] : [];
      (now[Math.min(at, now.length - 1)] ?? fallback.current)?.focus({ preventScroll: true });
    });
  };
  return { ref, onClickCapture };
}
