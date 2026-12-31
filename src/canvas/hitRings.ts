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
export const HANDLE_DOT = 9;
/** What a connector leaves of its end to the dot of a boundary: the outer half of it, and the edge
 *  between the two. A boundary lies behind every connector, so nothing else would (`edgeZIndexOf`). */
export const DOT_REACH = HANDLE_DOT / 2 + 1.5;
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
/** How wide a side of a selected shape is to a press, on screen: outside the line it is drawn as and
 *  inside it. The line alone is one pixel. Mostly outside, since what is inside is where a move
 *  starts from. */
const SIDE = { out: 5, in: 3 };
const SIDE_COARSE = { out: 12, in: 6 };
/** The most flow units of the shape's own body, and of what lies beside it, a side takes while
 *  zooming out: at a quarter, three pixels inside would be a third of an ordinary shape. What lies
 *  beside it keeps its five pixels down to there: capped at half of that, a side was three pixels in
 *  all, and the resize pointer was gone again as soon as it had come. */
export const SIDE_CAP = { out: 20, in: 4 };

/**
 * `along`: how much of its side a selected shape's handle answers for. `grip`: a resize handle.
 */
export type HitControl = 'handle' | 'along' | 'grip' | 'endpoint' | 'bend';

/** A ring's diameter in flow units at the published `zoom`. */
export function hitRing(control: HitControl, zoom: number, coarse = false): number {
  const z = zoom > 0 ? zoom : 1;
  // React Flow draws a grip larger as the canvas zooms out (its own `scale`, 1/zoom), ring and all.
  // Enlarged here for the zoom as well, it reached 26px past the corner at 50% and took the presses
  // meant for whatever stood beside the selected shape.
  if (control === 'grip') return hitRing('handle', Math.max(z, 1), coarse);
  if (coarse) return control === 'endpoint' ? Math.max(COARSE, COARSE / z) : clamp(COARSE / z, COARSE, COARSE * 2);
  switch (control) {
    // A selected shape is resized by its sides as well as connected from them. Along the side a
    // handle takes little more than the dot it is drawn as, and the side between two dots is the
    // side: three full rings had 52 of a Service's 68 units, and pulling it wider drew an arrow.
    // This is as far as it goes with room to spare: the stylesheet keeps it to its share of the way
    // to the next dot (`HandleLayout.pitch` in `handlePlaces.ts`).
    case 'along':
      return Math.min(hitRing('handle', z), Math.max(HANDLE_DOT + 2, RING_FLOOR / z));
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

/** How far a side of a selected shape answers past its line and inside it, in flow units. */
export function sideReach(zoom: number, coarse = false): { out: number; in: number } {
  const z = zoom > 0 ? zoom : 1;
  const side = coarse ? SIDE_COARSE : SIDE;
  return { out: Math.min(side.out / z, SIDE_CAP.out * (side.out / SIDE.out)), in: Math.min(side.in / z, SIDE_CAP.in * (side.in / SIDE.in)) };
}

/** The custom properties `canvas.css` sizes every hit ring from, for the published `zoom`. */
export function hitRingVariables(zoom: number): Record<string, string> {
  const px = (n: number) => `${Math.round(n * 100) / 100}px`;
  const side = sideReach(zoom);
  const sideCoarse = sideReach(zoom, true);
  return {
    '--dc-hit-handle': px(hitRing('handle', zoom)),
    '--dc-hit-along': px(hitRing('along', zoom)),
    '--dc-hit-grip': px(hitRing('grip', zoom)),
    '--dc-hit-grip-coarse': px(hitRing('grip', zoom, true)),
    '--dc-hit-side-out': px(side.out),
    '--dc-hit-side-in': px(side.in),
    '--dc-hit-side-out-coarse': px(sideCoarse.out),
    '--dc-hit-side-in-coarse': px(sideCoarse.in),
    '--dc-hit-endpoint': px(hitRing('endpoint', zoom)),
    '--dc-hit-bend': px(hitRing('bend', zoom)),
    '--dc-hit-coarse': px(hitRing('handle', zoom, true)),
    '--dc-hit-endpoint-coarse': px(hitRing('endpoint', zoom, true)),
  };
}

// One definition of "a finger" for the canvas, the chrome and the workspace policy: `lib/pointer.ts`.
export { coarsePointer } from '../lib/pointer';
