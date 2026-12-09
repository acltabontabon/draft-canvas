import type { ReactNode } from 'react';

/**
 * The one sign for waiting, wherever something is on its way: a tiny diagram drawing itself, the
 * product's own mark. A card, the wire leaving it, the turn, and the card it reaches; a rest, a
 * fade, and again. Waiting looks like the start of drawing rather than a spinner.
 *
 * Boxes and lines, not an SVG, and moved by `transform` and `opacity` alone: those are the two a
 * browser can keep animating while the page's own thread is busy, and the busiest moment of a wait
 * is the editor being put together under the opening veil. A stroke-dash drawing froze exactly then.
 *
 * Sized in `em`, so the same mark is the screen's (`DrawingLoader`, the veil) and, with
 * `size="line"`, sits beside words at their own height (`Loading`). Token-coloured, so it follows
 * the theme. Under reduced motion it is simply the finished drawing.
 */
export function LoadingMark({ size }: { size?: 'line' }) {
  return (
    <span className="dc-loading-mark" data-size={size} aria-hidden="true">
      <span className="dc-loading-mark-card" />
      <span className="dc-loading-mark-down" />
      <span className="dc-loading-mark-across" />
      <span className="dc-loading-mark-card" />
    </span>
  );
}

/**
 * A whole screen still arriving (the editor's code, the desktop Home's): the canvas ground and the
 * mark. Nothing but the ground shows for the first beat (`app.css`): a sign that flashes for a fast
 * load is worse than none. A diagram being opened is covered by `OpeningVeil` instead, which stays
 * up until the canvas is drawn; this is what is under it, and what shows where no veil is.
 */
export function DrawingLoader({ label = 'Opening the diagram' }: { label?: string }) {
  return (
    <div className="dc-editor-loading" aria-busy="true" aria-label={label} role="status">
      <LoadingMark />
    </div>
  );
}

/**
 * A part of a screen still arriving: a list being read, a folder being opened, history being
 * fetched. The mark at the size of the words, and the words saying what is on its way.
 */
export function Loading({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={className} role="status">
      <LoadingMark size="line" />
      {children}
    </p>
  );
}
