import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { isImeKeyEvent, overlayAboveCanvasIsOpen } from '../../../lib/isEditableTarget';

interface AmbientPopoverProps {
  /** Its name, for a screen reader: the popover is a small dialog. */
  label: string;
  /** The control that opened it: focus goes back there, and a press on it is not "outside". */
  trigger: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** Which edge of the trigger it lines up with: the left corner's group opens rightwards, the right's leftwards. */
  align: 'start' | 'end';
  className?: string;
  children: ReactNode;
}

/**
 * What opens from one of the canvas's two corner groups (`StatusBar.tsx`): History and Zoom. It
 * rises from its control, wears the app's overlay colours whatever the diagram's style (`.dc-overlay`),
 * and goes the way every canvas popover goes: Escape, a press anywhere else, or its own control.
 *
 * Its controls own the bare keys while focus is in it (`data-dc-keyboard-region`): a letter typed
 * into it, or Delete pressed on one of its buttons, must not reach the canvas behind and drop or
 * delete a shape.
 */
export function AmbientPopover({ label, trigger, onClose, align, className, children }: AmbientPopoverProps) {
  const panel = useRef<HTMLDivElement>(null);
  // The latest `onClose` without re-arming the listeners on every render of the parent.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const first = panel.current?.querySelector<HTMLElement>('[data-autofocus]') ?? panel.current?.querySelector<HTMLElement>('button, input');
    first?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isImeKeyEvent(event)) return;
      // A menu or dialog stacked above this closes first, on its own Escape.
      if (overlayAboveCanvasIsOpen()) return;
      // Claimed in the capture phase, as every canvas popover claims it: heard in the bubble phase
      // and left to go on, the same press also reached the editor's own Escape, which cleared the
      // selection — or, with nothing selected inside a shape, backed out of it.
      event.stopPropagation();
      close.current();
      trigger.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) close.current();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, [trigger]);

  return (
    <div
      ref={panel}
      className={['dc-ambient-popover', 'dc-overlay', className].filter(Boolean).join(' ')}
      data-align={align}
      role="dialog"
      aria-label={label}
      data-dc-keyboard-region=""
    >
      {children}
    </div>
  );
}
