/**
 * Where the canvas actually is on screen. It used to be "the window, minus the toolbar"; with a panel
 * docked beside it, the canvas can end well short of the window's right edge — so anything that
 * means "the middle of the canvas" or "stay clear of its right edge" asks here instead of assuming.
 */

import type { Insets } from '../camera/view';

/** While it's open, `FlowPanel`'s footprint — its 12px inset from the right plus its 300px width (see
 *  `.dc-flow-panel` in app.css) — and then the same 12px gap an overlay keeps from any other edge. */
const FLOW_PANEL_CLEARANCE = 12 + 300 + 12;

function canvasRect(): DOMRect | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector('.dc-editor-canvas')?.getBoundingClientRect() ?? null;
}

/**
 * The right-edge clearance a floating canvas overlay needs, in window pixels: whatever is docked
 * beside the canvas, plus the Flows panel when it's open (else `margin`).
 */
export function rightClearance(flowPanelOpen: boolean, margin: number, canvasRight?: number): number {
  const right = canvasRight ?? canvasRect()?.right;
  const docked = right !== undefined && typeof window !== 'undefined' ? Math.max(0, window.innerWidth - right) : 0;
  return docked + (flowPanelOpen ? FLOW_PANEL_CLEARANCE : margin);
}

/** The canvas's visual centre in window coordinates — the fallback for "put it in the middle". */
export function canvasCenter(): { x: number; y: number } {
  const rect = canvasRect();
  if (rect && rect.width > 0 && rect.height > 0) return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

/** The canvas's right and bottom edges in window coordinates, for "is this on screen?" checks. */
export function canvasBounds(): { right: number; bottom: number } {
  const rect = canvasRect();
  return rect && rect.width > 0 ? { right: rect.right, bottom: rect.bottom } : { right: window.innerWidth, bottom: window.innerHeight };
}

/** The room every canvas editor keeps from the edges of the canvas. */
export const OVERLAY_MARGIN = 12;
/** The toolbar's own height plus a small margin, for the frame before `.dc-toolbar` is measured. */
export const TOOLBAR_FALLBACK = 56;

/** Room the editor's own chrome needs round something the camera is sent to: the toolbar above, the
 *  corners and the trail below, and the Flows panel at the right while it is open. */
export function editorInsets(flowPanelOpen: boolean): Insets {
  return { top: 64, right: flowPanelOpen ? FLOW_PANEL_CLEARANCE : 56, bottom: 88, left: 56 };
}

/**
 * Where a canvas editor may sit, in window pixels: the canvas, inset by `OVERLAY_MARGIN`, and below
 * the toolbar (whose band the drawing shows through, but an editor must never sit behind).
 */
export function overlayBounds(root: { left: number; top: number; right: number; bottom: number }, toolbarHeight: number | null): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const top = Math.max(root.top + OVERLAY_MARGIN, toolbarHeight ? toolbarHeight + 10 : TOOLBAR_FALLBACK);
  const left = root.left + OVERLAY_MARGIN;
  return {
    x: left,
    y: top,
    width: Math.max(0, root.right - OVERLAY_MARGIN - left),
    height: Math.max(0, root.bottom - OVERLAY_MARGIN - top),
  };
}
