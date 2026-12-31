import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';

/** What `usePopoverDrag` hands the thing a panel is moved by. */
interface DragHandlers {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
}

/**
 * The header every contextual editor on the canvas wears: the name of what it edits, then its kind in
 * quieter words (a connector is named by its two ends), and a way to put it away. A right-click menu
 * is headed the same way. The same on a shape's editor, a connector's and the companion beside it, so
 * an editor reads as the app's at a glance — a shape never has one — and is dismissed the same way
 * everywhere (×, or Escape).
 *
 * The whole strip is the grip for a pointer, and × puts it away; from the keyboard that is Escape. While its
 * editor gives the canvas to a drag (or has no room), the header is all that shows: `onExpand` is
 * then what a click on it does.
 */
export function OverlayHeader({
  icon,
  title,
  to,
  meta,
  closeLabel,
  onClose,
  drag,
  onExpand,
  expandLabel,
}: {
  icon: ReactNode;
  title: string;
  /** A connector's other end. Each end gives way on its own, so a long name never hides the other. */
  to?: string | undefined;
  /** Quieter words after the title: what kind of thing it is. */
  meta?: string | undefined;
  closeLabel: string;
  onClose: () => void;
  drag?: DragHandlers;
  onExpand?: () => void;
  expandLabel?: string;
}) {
  return (
    <div
      className="dc-overlay-head"
      data-draggable={drag ? 'true' : undefined}
      {...(drag
        ? {
            onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
              // Buttons in the header are buttons, not grips.
              if ((event.target as Element).closest('button')) return;
              drag.onPointerDown(event);
            },
            onPointerMove: drag.onPointerMove,
            onPointerUp: drag.onPointerUp,
            onPointerCancel: drag.onPointerCancel,
          }
        : {})}
      onClick={(event) => {
        // Only a header standing in for its folded editor opens it: on an open editor the strip is
        // a grip, and the click that ends a move must not do anything else.
        if (!onExpand || (event.target as Element).closest('button')) return;
        const presentation = event.currentTarget.closest<HTMLElement>('[data-presentation]')?.dataset.presentation;
        if (presentation === 'retracted' || presentation === 'tucked') onExpand();
      }}
    >
      <span className="dc-overlay-head-icon" aria-hidden="true">{icon}</span>
      <span className="dc-overlay-head-title" title={title}>{title}</span>
      {to && (
        <>
          <span className="dc-overlay-head-meta">→</span>
          <span className="dc-overlay-head-title" title={to}>{to}</span>
        </>
      )}
      {meta && <span className="dc-overlay-head-meta">{meta}</span>}
      {onExpand && (
        <button type="button" className="dc-overlay-head-expand" aria-label={expandLabel ?? 'Show'} onClick={onExpand}>
          <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 4.5 6 7.5 9 4.5" />
          </svg>
        </button>
      )}
      {/* For the pointer: from the keyboard, Escape puts every canvas editor away, and Tab goes
          straight to what the editor edits rather than stopping here first. */}
      <button type="button" className="dc-overlay-head-close" aria-label={closeLabel} title={closeLabel} tabIndex={-1} onClick={onClose}>
        <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
          <path d="M3 3l6 6M9 3l-6 6" />
        </svg>
      </button>
    </div>
  );
}
