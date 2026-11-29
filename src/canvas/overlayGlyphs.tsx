/** The small glyphs canvas editors' headers (`OverlayHeader`) lead with. */

/** A connector, as the editor's header draws it. */
export const CONNECTOR_GLYPH = (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="3.5" cy="12.5" r="1.6" />
    <path d="M5 11 12 4M8.5 4H12v3.5" />
  </svg>
);

/** A recovery — a step taken back — as the editor's header draws it. */
export const RECOVERY_GLYPH = (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5.5 3.5 2.5 6.5l3 3" />
    <path d="M2.5 6.5h7a4 4 0 0 1 0 8H7" />
  </svg>
);

/** A shape, as the editor's header draws it. */
export const SHAPE_GLYPH = (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
    <rect x="2.5" y="3.5" width="11" height="9" rx="2" />
  </svg>
);
