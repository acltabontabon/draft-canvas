import { getViewportForBounds } from '@xyflow/system';
import { SCOPE_MS, scopeEase } from '../camera/moves';
import { onScreen } from '../camera/view';
import { boundsOf, type Bounds } from '../document/geometry';
import type { DraftViewport } from '../document/types';
import { fitPadding } from '../lib/fitPadding';

/**
 * Where the camera goes when you step into a shape or back out of one, and where it sets off from.
 *
 * It lands where Fit to view (Shift 1) would: arriving in a room shows all of it, centred, however
 * the room was left. Unless a landing was asked for (`landingCamera`): the view a room was left
 * with, coming back to it, or the frame of what a jump is going to. And it sets off from the shape
 * the move is about, so the room grows out of it going in, and shrinks back into it coming out
 * (`DepthTransition` flies it).
 *
 * Worked out from the document rather than asked of React Flow, because `fitView` measures what is
 * rendered and the shapes it would measure on arrival are the ones being replaced. So the landing is
 * the same with the animation and without it, which reduced motion has to be able to promise.
 */

/** How long the move takes, flown or not: the camera's `scope` move (`camera/moves.ts`). */
export const DEPTH_MOVE_MS = SCOPE_MS;

/** Fit to view's own options: the same padding, and the canvas's zoom limits. */
const FIT_PADDING = fitPadding(0.2);
export const DEPTH_MIN_ZOOM = 0.1;
export const DEPTH_MAX_ZOOM = 4;

/** …and its curve: under way at once, as a press of a key asks, and settling slowly into the room. */
export const depthEase = scopeEase;

type Size = { width: number; height: number };
/** A rectangle on the canvas pane, in screen pixels from its top left. */
export type PaneRect = { x: number; y: number; width: number; height: number };

/**
 * The camera Fit to view would choose for these shapes on a pane this size, or none for nothing.
 * `padding` and `closest` are for a surface that fits to its own taste (the shared reader, tighter;
 * one shape shown with air around it and no closer than full size): the same arithmetic, so what it
 * asks a room change to land on is where its own fit would put the camera.
 */
export function fitCamera(nodes: readonly Bounds[], pane: Size, padding: ReturnType<typeof fitPadding> = FIT_PADDING, closest = DEPTH_MAX_ZOOM): DraftViewport | null {
  const bounds = boundsOf(nodes);
  if (!bounds || pane.width <= 0 || pane.height <= 0) return null;
  return getViewportForBounds(bounds, pane.width, pane.height, DEPTH_MIN_ZOOM, closest, padding);
}

/** A camera asked for in place of Fit to view, and the shape it must still show to be worth using. */
export interface AskedLanding {
  camera: DraftViewport;
  /** The shape come back out of. Without one, any of the room's shapes will do. */
  show?: string;
  /**
   * The camera is a fit, of the whole room or of the shapes named: whoever lands the room works it
   * out again for the pane as it is then. For a surface whose own chrome changes size with the room
   * (the shared reader's heading gains a line inside a level), a camera worked out beforehand is
   * for a pane that no longer exists, and its own fit would correct it a frame after landing.
   */
  refit?: Refit;
}

export interface Refit {
  padding: ReturnType<typeof fitPadding>;
  /** The closest zoom the fit may choose. */
  closest: number;
  /** The shapes to fit, by id; all of the room's without. */
  ids?: readonly string[];
}

/** A shape shown by less than this many pixels either way is a sliver at the edge, not a view of it. */
const SHOWN_AT_LEAST = 24;

/** Whether `camera` shows enough of `box` on a pane this size to say the box is on screen. */
function shows(camera: DraftViewport, box: Bounds, pane: Size): boolean {
  const rect = onScreen(box, camera);
  const across = Math.min(rect.x + rect.width, pane.width) - Math.max(rect.x, 0);
  const down = Math.min(rect.y + rect.height, pane.height) - Math.max(rect.y, 0);
  // All of a shape drawn smaller than the threshold counts: zoomed far out, nothing is 24 pixels wide.
  return across >= Math.min(SHOWN_AT_LEAST, rect.width) && down >= Math.min(SHOWN_AT_LEAST, rect.height) && across > 0 && down > 0;
}

/**
 * The camera a room is arrived in with: where Fit to view would put it, unless another was asked
 * for and is still worth having.
 *
 * Asked for is the view the room was left with (coming back out of a shape, going back along the
 * history) or the frame of what a jump is going to. It is used only while it still shows what it is
 * for: the shape come back out of, or, going anywhere else, some of the room's shapes. A room
 * restored to its own camera unconditionally opened on an empty corner when it had been panned
 * aside, or its shapes had been moved or deleted since; so does a camera kept from a window of
 * another size. Then it is Fit to view, as it always was. `null` for an empty room or a pane with
 * no size, like `fitCamera`.
 */
export function landingCamera(nodes: readonly (Bounds & { id: string })[], pane: Size, asked?: AskedLanding | null): DraftViewport | null {
  const fit = fitCamera(nodes, pane);
  if (!asked || !fit) return fit;
  const { show, refit } = asked;
  const again = refit ? fitCamera(refit.ids ? nodes.filter((node) => refit.ids!.includes(node.id)) : nodes, pane, refit.padding, refit.closest) : null;
  const camera = again ?? asked.camera;
  if (![camera.x, camera.y, camera.zoom].every(Number.isFinite) || camera.zoom < DEPTH_MIN_ZOOM || camera.zoom > DEPTH_MAX_ZOOM) return fit;
  const wanted = show === undefined ? nodes : nodes.filter((node) => node.id === show);
  return wanted.some((node) => shows(camera, node, pane)) ? camera : fit;
}

/**
 * The camera that puts `content` (flow coordinates) into `on` (pane pixels), centred and as large
 * as fits, or (`cover`) just large enough to cover it. Not held to the zoom limits: it is only ever a starting point, seen for the first frames
 * of the move, and clamping it would let the room jump off the shape it is meant to come out of.
 */
export function cameraInto(content: Bounds, on: PaneRect, cover = false): DraftViewport {
  const across = on.width / Math.max(content.width, 1);
  const down = on.height / Math.max(content.height, 1);
  const zoom = cover ? Math.max(across, down) : Math.min(across, down);
  return {
    x: on.x + on.width / 2 - (content.x + content.width / 2) * zoom,
    y: on.y + on.height / 2 - (content.y + content.height / 2) * zoom,
    zoom,
  };
}

/** A shape's inside starts a little inside its outline, so its edge reads as the room's doorway. */
const INSET = 0.14;

/**
 * Going in: the room's shapes, drawn small inside the outline of the shape they belong to, where
 * that shape was on screen when it was stepped into.
 */
export function cameraEntering(roomNodes: readonly Bounds[], entrance: PaneRect): DraftViewport | null {
  const bounds = boundsOf(roomNodes);
  if (!bounds) return null;
  const insetX = entrance.width * INSET;
  const insetY = entrance.height * INSET;
  return cameraInto(bounds, {
    x: entrance.x + insetX,
    y: entrance.y + insetY,
    width: entrance.width - insetX * 2,
    height: entrance.height - insetY * 2,
  });
}

/**
 * Coming out: the shape the room belonged to, around where the room's shapes were on screen as it
 * was left, just as far outside them as they sat inside it going in, so they shrink back into it.
 */
export function cameraLeaving(owner: Bounds, content: PaneRect): DraftViewport {
  const width = content.width / (1 - INSET * 2);
  const height = content.height / (1 - INSET * 2);
  // Covering them, not fitted inside them: a wide shape fitted to a tall room left the room's shapes
  // shrinking onto its edges rather than into it.
  return cameraInto(owner, {
    x: content.x - (width - content.width) / 2,
    y: content.y - (height - content.height) / 2,
    width,
    height,
  }, true);
}
