import type { ReactNode } from 'react';

/**
 * The parts every canvas editor is made of under its header (`OverlayHeader`): lines of a name and
 * its value, and a foot that opens the rest. One set, so a shape's editor and a connector's read as
 * the same thing, and as the right-click menus do (`ContextMenu`).
 */

/** One line: what it is, its value, and at the far end one thing that belongs with it. The name is
 *  only seen: each control carries its own, which says more than a word beside it can. */
export function PopoverField({ label, children, aside }: { label: string; children?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="dc-popover-field">
      <span className="dc-popover-field-label" aria-hidden="true">{label}</span>
      <div className="dc-popover-field-value">{children}</div>
      {aside && <div className="dc-popover-field-aside">{aside}</div>}
    </div>
  );
}

/** The foot of an editor. What it opens stands above it: an editor over its shape grows upward, and the
 *  same press closes it again. */
export function DetailsFoot({ open, controls, note, onToggle }: { open: boolean; controls: string; note?: string | undefined; onToggle: () => void }) {
  return (
    <button type="button" className="dc-popover-foot" aria-expanded={open} aria-controls={open ? controls : undefined} onClick={onToggle}>
      <span>Details</span>
      {note && <span className="dc-popover-foot-note">{note}</span>}
      <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2.5 4.5 6 8l3.5-3.5" />
      </svg>
    </button>
  );
}
