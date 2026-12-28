import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

/**
 * Keeps a moved canvas popup where the person leaves it, inside the visible canvas.
 *
 * With `onDrop`, the move is handed back as a preference instead: the offset it ended at is given to
 * the caller, which places the popup there itself from then on (and keeps it clear of what it must
 * not cover) — the popup is not frozen, and `moved` stays false.
 */
export function usePopoverDrag(ref: RefObject<HTMLElement | null>, owner: string, onDrop?: (offset: { x: number; y: number }) => void) {
  const [moved, setMoved] = useState(false);
  const drag = useRef<{ x: number; y: number; left: number; top: number; right: number; bottom: number; startX: number; startY: number } | null>(null);
  const offset = useRef({ x: 0, y: 0 });

  useEffect(() => {
    drag.current = null;
    offset.current = { x: 0, y: 0 };
    if (ref.current) ref.current.style.translate = '';
    // A recovery sidecar can switch actions without unmounting the host editor.
    // oxlint-disable-next-line react/set-state-in-effect
    setMoved(false);
  }, [owner, ref]);

  // Moved, it is no longer placed by the editor, so nothing brought it back when the canvas became
  // smaller (the window, a panel docked beside it): it was left off the edge, with the shape's whole
  // editor out of reach until something else was selected.
  useEffect(() => {
    const canvas = moved ? ref.current?.closest('.react-flow') : null;
    if (!canvas) return;
    let size: string | null = null;
    const bringBack = () => {
      // A watcher speaks up once by itself, with nothing resized: a panel growing under its own
      // field's grip, which is what marked it moved, was pulled up from under the pointer.
      const now = `${canvas.clientWidth}x${canvas.clientHeight}`;
      const resized = size !== null && size !== now;
      size = now;
      const panel = ref.current;
      if (!resized || !panel || drag.current) return;
      const box = panel.getBoundingClientRect();
      const bounds = canvas.getBoundingClientRect();
      // The top left corner wins where it cannot all fit: that is where its handle and × are reached from.
      const dx = Math.max(bounds.left + 8 - box.left, Math.min(0, bounds.right - 8 - box.right));
      const dy = Math.max(bounds.top + 8 - box.top, Math.min(0, bounds.bottom - 8 - box.bottom));
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      offset.current = { x: offset.current.x + dx, y: offset.current.y + dy };
      panel.style.translate = `${offset.current.x}px ${offset.current.y}px`;
    };
    const watcher = new ResizeObserver(bringBack);
    watcher.observe(canvas);
    return () => watcher.disconnect();
  }, [moved, ref]);

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !ref.current) return;
    event.preventDefault();
    event.stopPropagation();
    const panel = ref.current.getBoundingClientRect();
    const canvas = ref.current.closest('.react-flow')?.getBoundingClientRect();
    const bounds = canvas ?? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      left: bounds.left + 8 - panel.left,
      top: bounds.top + 8 - panel.top,
      right: bounds.right - 8 - panel.right,
      bottom: bounds.bottom - 8 - panel.bottom,
      startX: offset.current.x,
      startY: offset.current.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    if (!onDrop) setMoved(true);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current || !ref.current) return;
    const dx = Math.max(current.left, Math.min(current.right, event.clientX - current.x));
    const dy = Math.max(current.top, Math.min(current.bottom, event.clientY - current.y));
    offset.current = { x: current.startX + dx, y: current.startY + dy };
    ref.current.style.translate = `${offset.current.x}px ${offset.current.y}px`;
  };

  const onPointerUp = () => {
    if (drag.current && onDrop) {
      const moved = { ...offset.current };
      offset.current = { x: 0, y: 0 };
      if (ref.current) ref.current.style.translate = '';
      // After the offset is cleared: the caller places the popup where it was left, at once.
      onDrop(moved);
    }
    drag.current = null;
  };
  const pin = () => {
    const panel = ref.current;
    const canvas = panel?.closest('.react-flow');
    if (!panel || !canvas) return;
    const box = panel.getBoundingClientRect();
    const root = canvas.getBoundingClientRect();
    // A percent-based anchor makes a growing textarea pull its own resize handle away from the
    // pointer. Fix the panel's current top-left in screen space for this manual sizing gesture.
    panel.style.translate = '';
    offset.current = { x: 0, y: 0 };
    panel.style.transform = `translate(${box.left - root.left}px, ${box.top - root.top}px)`;
    setMoved(true);
  };
  return { moved, pin, handle: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp } };
}
