/**
 * How big the invisible hit rings of a selected connector's controls and a shape's handles are —
 * the one definition. `useZoomVariable` (`Canvas.tsx`) writes these as `--dc-hit-*` custom
 * properties beside `--dc-zoom` (one restyle, at the same moment), `canvas.css` sizes the rings from
 * them, and the popover placement (`connectorOverlay.ts`) keeps clear of exactly what the canvas
 * hit-tests. Values are flow units — the rings are drawn inside the zoomed layer — chosen so a ring
 * stays a comfortable size on screen as the canvas zooms.
 */
import { clamp } from '../lib/math';

/** The 9px dot a handle is drawn as, in flow units: no ring is smaller than it. */
const HANDLE_DOT = 9;
/** How big a ring is on screen, while the canvas is zoomed out as far as the cap allows. */
const RING = 18;
/** The most flow units a ring grows to while zooming out, so neighbouring anchors (44 units apart on
 *  an ordinary shape) never swallow one another. Past it a ring shrinks with the zoom... */
const RING_CAP = 36;
/** ...but only to this on screen. Capped alone, the ring was 3.6px at the furthest zoom out
 *  (`minZoom` 0.1): a target nobody could hit. */
const RING_FLOOR = 9;
/** A finger is wider than a pointer: on a touch screen every ring is at least 32 screen pixels
 *  (WCAG 2.5.8's floor, with room), whatever the zoom. */
const COARSE = 32;

export type HitControl = 'handle' | 'endpoint' | 'bend';

/** A ring's diameter in flow units at the published `zoom`. */
export function hitRing(control: HitControl, zoom: number, coarse = false): number {
  const z = zoom > 0 ? zoom : 1;
  if (coarse) return control === 'endpoint' ? Math.max(COARSE, COARSE / z) : clamp(COARSE / z, COARSE, COARSE * 2);
  switch (control) {
    // A repoint endpoint stays centred, and keeps its ring in screen pixels even at minimum zoom: a
    // cap in flow units made it smaller than 8px when viewing a whole diagram.
    case 'endpoint':
      return Math.max(HANDLE_DOT, 20 / z);
    case 'bend':
      return Math.max(clamp(RING / z, 12, 28), RING_FLOOR / z);
    default:
      return Math.max(clamp(RING / z, HANDLE_DOT, RING_CAP), RING_FLOOR / z);
  }
}

/** The custom properties `canvas.css` sizes every hit ring from, for the published `zoom`. */
export function hitRingVariables(zoom: number): Record<string, string> {
  const px = (n: number) => `${Math.round(n * 100) / 100}px`;
  return {
    '--dc-hit-handle': px(hitRing('handle', zoom)),
    '--dc-hit-endpoint': px(hitRing('endpoint', zoom)),
    '--dc-hit-bend': px(hitRing('bend', zoom)),
    '--dc-hit-coarse': px(hitRing('handle', zoom, true)),
    '--dc-hit-endpoint-coarse': px(hitRing('endpoint', zoom, true)),
  };
}

let coarseQuery: MediaQueryList | null | undefined;

/** Whether the primary pointer is a finger — read from one cached media query, never per frame. */
export function coarsePointer(): boolean {
  if (coarseQuery === undefined) {
    coarseQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)') : null;
  }
  return coarseQuery?.matches ?? false;
}
