/**
 * The directed camera of Presentation Mode — pure rectangle arithmetic, no React Flow.
 *
 * A step is framed as a composition (its two shapes, the connector between them, the boundary
 * it crosses — see `composition.ts`), and the camera answers one question about it: does the
 * audience already see it well enough? Three answers, in order of preference:
 *
 *   `stay`  — it already sits comfortably on screen at a readable zoom: the camera does not move.
 *   `nudge` — it fits at this zoom but is partly off (or too close to the edge): the camera slides
 *             the smallest distance that brings it into the safe area, keeping the zoom, so the
 *             move reads as continuity rather than a cut.
 *   `fit`   — it is too big, too small, or too far: the camera recomposes around it, never closer
 *             than `STEP_MAX_ZOOM` (two shapes must not fill the screen) and, for a long handoff,
 *             as wide as it takes.
 *
 * The safe area is the view less the room presentation chrome needs (the control strip below, the
 * exit control above), so a framed interaction never lands under a card. Every input and output is
 * in screen pixels or React Flow's own `{ x, y, zoom }` camera, and the headless caller is free to
 * pass any view size.
 */
import { centredIn, inView, inside, onScreen, usableArea, type Insets, type View } from '../camera/view';
import type { Bounds } from '../document/geometry';
import type { DraftViewport } from '../document/types';

// The view, its insets and the rectangle arithmetic are the camera's own (`camera/view.ts`), shared
// with every other move; named here as they always were for what frames a presentation.
export type { Insets, View };
/** A flow-space box on screen under `camera`. */
export const screenRectOf = onScreen;

/** Never closer than this on one interaction — two adjacent shapes must not fill the screen. */
export const STEP_MAX_ZOOM = 1.15;
/** The widest the closing and opening overviews go in; a two-shape flow is not a poster. */
export const OVERVIEW_MAX_ZOOM = 1;
/** React Flow's own floor (`minZoom` in `Canvas.tsx`); a frame never asks for less. */
const MIN_ZOOM = 0.1;
/** Below this, shape names stop being legible from across a room; a step still on screen at a
 *  lower zoom is reframed rather than left. */
export const READABLE_ZOOM = 0.75;
/** How far inside the safe area an interaction must sit to count as comfortably visible. */
const COMFORT_MARGIN = 28;
/** Breathing room a recomposed step keeps from the safe area's edges. */
const STEP_PADDING = 56;
/** …and an overview, which has titles to sit beside it. */
const OVERVIEW_PADDING = 64;
/** A nudge longer than this share of the safe area's diagonal is a flight, not a slide: the step
 *  is recomposed instead, so the eye gets a cut it can read rather than a pan it has to chase. */
const NUDGE_LIMIT = 0.7;
/** A recomposition whose ideal zoom is within this of the current one keeps the current zoom —
 *  a 4% zoom change is a wobble the audience notices and learns nothing from. */
const ZOOM_TOLERANCE = 0.12;

export type FrameKind = 'stay' | 'nudge' | 'fit';

export interface Frame {
  camera: DraftViewport;
  kind: FrameKind;
}

/** The zoom at which `box` fills `area` less `padding` on every side, capped at `maxZoom`. */
function fittingZoom(box: Bounds, area: Bounds, padding: number, maxZoom: number): number {
  const room = { width: Math.max(1, area.width - padding * 2), height: Math.max(1, area.height - padding * 2) };
  const zoom = Math.min(room.width / Math.max(1, box.width), room.height / Math.max(1, box.height), maxZoom);
  return Math.max(MIN_ZOOM, zoom);
}

/**
 * Where the camera should be for one step's composition `box` (flow space), given where it is now.
 * See the module comment for the three answers. A view with no room (zero size, or insets that eat
 * it) always answers `stay`: there is nothing to frame against yet, and moving blind is worse than
 * waiting for the next measurement.
 */
export function frameStep(box: Bounds, camera: DraftViewport, view: View, insets: Insets): Frame {
  const safe = usableArea(view, insets);
  if (safe.width <= COMFORT_MARGIN * 2 || safe.height <= COMFORT_MARGIN * 2) return { camera, kind: 'stay' };

  const rect = screenRectOf(box, camera);
  const readable = camera.zoom >= READABLE_ZOOM;
  if (readable && inside(rect, safe, COMFORT_MARGIN)) return { camera, kind: 'stay' };

  const fitsAtThisZoom =
    rect.width <= safe.width - COMFORT_MARGIN * 2 && rect.height <= safe.height - COMFORT_MARGIN * 2;
  if (readable && fitsAtThisZoom) {
    // Slide the least that brings it inside — one axis at a time, so a step just off the right edge
    // moves the camera left and nothing else.
    const dx =
      rect.x < safe.x + COMFORT_MARGIN
        ? safe.x + COMFORT_MARGIN - rect.x
        : rect.x + rect.width > safe.x + safe.width - COMFORT_MARGIN
          ? safe.x + safe.width - COMFORT_MARGIN - (rect.x + rect.width)
          : 0;
    const dy =
      rect.y < safe.y + COMFORT_MARGIN
        ? safe.y + COMFORT_MARGIN - rect.y
        : rect.y + rect.height > safe.y + safe.height - COMFORT_MARGIN
          ? safe.y + safe.height - COMFORT_MARGIN - (rect.y + rect.height)
          : 0;
    const distance = Math.hypot(dx, dy);
    if (distance <= Math.hypot(safe.width, safe.height) * NUDGE_LIMIT) {
      return { camera: { x: camera.x + dx, y: camera.y + dy, zoom: camera.zoom }, kind: 'nudge' };
    }
  }

  // Recompose. Keep the zoom the audience has already adjusted to when it is close enough to
  // ideal and the box still fits at it; otherwise take the ideal.
  const ideal = fittingZoom(box, safe, STEP_PADDING, STEP_MAX_ZOOM);
  const keepZoom =
    readable &&
    Math.abs(camera.zoom - ideal) / ideal <= ZOOM_TOLERANCE &&
    box.width * camera.zoom <= safe.width - STEP_PADDING &&
    box.height * camera.zoom <= safe.height - STEP_PADDING;
  return { camera: centredIn(box, safe, keepZoom ? camera.zoom : ideal), kind: 'fit' };
}

/**
 * `frameStep` for a camera the presenter took by hand (`framing: 'manual'`). Their pan or zoom is a
 * choice, not a frame that fell short: `frameStep` alone reframes anything below `READABLE_ZOOM` or
 * near the safe edge, so stepping after zooming out to 0.6 snapped the camera back and took
 * Re-centre with it. Only a step with no part left in the view at all moves the camera — then it
 * gets the frame `frameStep` would give it; anything still on screen, however small or close to
 * the chrome, stays where the presenter put it.
 */
export function frameManualStep(box: Bounds, camera: DraftViewport, view: View, insets: Insets): Frame {
  return inView(box, camera, view) ? { camera, kind: 'stay' } : frameStep(box, camera, view, insets);
}

/**
 * The camera a step gets composed afresh — where `frameStep` would cut to with no camera to
 * respect: the Re-centre action, which promises a frame and not merely a verdict that the current
 * one will do.
 */
export function composeStep(box: Bounds, view: View, insets: Insets): DraftViewport {
  const safe = usableArea(view, insets);
  return centredIn(box, safe, fittingZoom(box, safe, STEP_PADDING, STEP_MAX_ZOOM));
}

/**
 * The camera for a whole flow (the opening, the closing, and the Overview action): the flow's
 * members with their boundaries, centred in the safe area, never closer than `OVERVIEW_MAX_ZOOM`.
 */
export function frameOverview(box: Bounds, view: View, insets: Insets, maxZoom = OVERVIEW_MAX_ZOOM): DraftViewport {
  const safe = usableArea(view, insets);
  const zoom = fittingZoom(box, safe, OVERVIEW_PADDING, maxZoom);
  return centredIn(box, safe, zoom);
}

/** The canvas's own limits (`minZoom`/`maxZoom` in `Canvas.tsx`): a frame never asks for more. */
const CANVAS_MAX_ZOOM = 4;
/** The gap a caption keeps from the picture it sits beside. */
const CAPTION_GAP = 16;

/**
 * The camera that shows a step's own `frame`: the rectangle of the room its author chose, as large
 * as the window allows and centred in the room presentation chrome leaves, never past the canvas's
 * own zoom limits. A frame is a picture, not a camera, so the same step reads the same on a laptop
 * and on a projector: a wide window shows more beside it, a narrow one more above and below, and
 * all of the frame is in view in both (down to the canvas's widest, where a very large one is
 * centred instead).
 *
 * `caption` is the footprint of the step's caption card, when it has one. The card sits in the
 * bottom-left corner, so the frame is fitted beside it or above it, whichever leaves the picture
 * larger: an authored view must never end up under the words about it.
 */
export function fitFrame(frame: Bounds, view: View, insets: Insets, caption?: View): DraftViewport {
  const fit = (area: Bounds): DraftViewport =>
    centredIn(frame, area, Math.min(CANVAS_MAX_ZOOM, fittingZoom(frame, area, 0, CANVAS_MAX_ZOOM)));
  const safe = usableArea(view, insets);
  if (!caption) return fit(safe);
  const beside = usableArea(view, { ...insets, left: insets.left + caption.width + CAPTION_GAP });
  const above = usableArea(view, { ...insets, bottom: insets.bottom + caption.height + CAPTION_GAP });
  const roomy = (area: Bounds) => area.width > 1 && area.height > 1;
  if (!roomy(beside) && !roomy(above)) return fit(safe);
  if (!roomy(beside)) return fit(above);
  if (!roomy(above)) return fit(beside);
  const [a, b] = [fit(beside), fit(above)];
  return a.zoom >= b.zoom ? a : b;
}

/**
 * The part of the room on screen under `camera`, less what covers the view (`insets`: a panel
 * docked over the canvas): what "Add this view" keeps as a step's frame. The inverse of `fitFrame`
 * with nothing in the way.
 */
export function shownRect(camera: DraftViewport, view: View, insets: Insets): Bounds {
  const area = usableArea(view, insets);
  return {
    x: (area.x - camera.x) / camera.zoom,
    y: (area.y - camera.y) / camera.zoom,
    width: area.width / camera.zoom,
    height: area.height / camera.zoom,
  };
}

/**
 * The narrowest strip beside a panel that still counts as the view, in screen pixels: about one
 * shape and the air round it. In a window too narrow to leave that much (a phone held upright, a
 * split screen), what is beside the panel is a sliver nobody composed, and a step that kept it
 * would present a tall slice of the diagram on every other screen.
 */
export const NARROWEST_VIEW_BESIDE = 200;

/**
 * What a panel lying over the view takes from it: the strip between the panel and the nearest side
 * it reaches, so the part of the canvas a person can actually see is what is measured. A panel
 * that does not touch the view, or sits in the middle of it, takes nothing; so does one that
 * leaves less than `NARROWEST_VIEW_BESIDE` beside it, where the whole view is the better answer.
 */
export function coveredBy(view: Bounds, cover: Bounds | null): Insets {
  const none = { top: 0, right: 0, bottom: 0, left: 0 };
  if (!cover) return none;
  const left = Math.max(view.x, cover.x);
  const right = Math.min(view.x + view.width, cover.x + cover.width);
  const top = Math.max(view.y, cover.y);
  const bottom = Math.min(view.y + view.height, cover.y + cover.height);
  if (right <= left || bottom <= top) return none;
  // The side it reaches from is the side it takes, out to its far edge.
  const fromLeft = right - view.x;
  const fromRight = view.x + view.width - left;
  // Over all of it, or all but a sliver: nothing worth measuring is left, so the whole view is
  // what is on screen. It used to stop only at nothing, and a window 400px wide kept a step 88px
  // wide and as tall as the canvas.
  if (view.width - Math.min(fromLeft, fromRight) < NARROWEST_VIEW_BESIDE) return none;
  return fromRight <= fromLeft ? { ...none, right: fromRight } : { ...none, left: fromLeft };
}

/** Which corner of the canvas the step caption sits in — chosen to keep off the interaction. */
export type CaptionCorner = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

const CORNERS: readonly CaptionCorner[] = ['bottom-left', 'bottom-right', 'top-left', 'top-right'];

/** Where a caption of `size` sits for each corner, inside the safe area. */
function captionBoxAt(corner: CaptionCorner, view: View, insets: Insets, size: View): Bounds {
  const safe = usableArea(view, insets);
  const x = corner.endsWith('left') ? safe.x : safe.x + safe.width - size.width;
  const y = corner.startsWith('top') ? safe.y : safe.y + safe.height - size.height;
  return { x, y, width: size.width, height: size.height };
}

function overlapArea(a: Bounds, b: Bounds): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

/**
 * The corner a step caption should sit in so it covers none of the interaction — `focus` is the
 * framed box on screen. Bottom-left is the editorial default (a caption under the picture, beside
 * the strip's start); the others are tried in order and the first clear one wins, else the one that
 * covers the least. `null` focus (nothing framed) keeps the default.
 */
export function captionCornerFor(focus: Bounds | null, view: View, insets: Insets, size: View): CaptionCorner {
  if (!focus) return 'bottom-left';
  let best: CaptionCorner = 'bottom-left';
  let least = Number.POSITIVE_INFINITY;
  for (const corner of CORNERS) {
    const area = overlapArea(captionBoxAt(corner, view, insets, size), focus);
    if (area === 0) return corner;
    if (area < least) {
      least = area;
      best = corner;
    }
  }
  return best;
}
