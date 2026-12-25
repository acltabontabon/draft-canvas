/**
 * What a camera shows, as rectangle arithmetic: the view, the part of it chrome leaves free, where
 * a box of the diagram falls on screen, and the camera that puts one somewhere.
 *
 * One copy. Presentation framing and Junction travel each had their own `View`, `Insets` and the
 * same four helpers under different names, and every other camera decision (stepping into a shape,
 * going back along the history) asks the same questions. Pure: React Flow's own `{ x, y, zoom }`
 * camera in and out, screen pixels for everything on screen, and nothing here moves anything.
 */
import type { Bounds } from '../document/geometry';
import type { DraftViewport } from '../document/types';

/**
 * The closest a view is ever landed by a fit: full size. Arriving somewhere must not make things
 * bigger than they are drawn. Fit to view has no limit short of the canvas's own 400%, which is
 * right when a person asks for it and wrong as a place to be put: a room of four shapes landed at
 * 133% with its name under the Depth chip, and a room of one shape with that shape filling the
 * window. A small room is shown at its drawn size, in the middle; a large one still shrinks to fit.
 * Only where the app chooses the fit. A person's own Fit to view, and a view that was asked for or
 * remembered, are whatever zoom they are.
 */
export const LANDING_MAX_ZOOM = 1;

/** How far the canvas zooms out and in: the pane's own limits, and the ends of the zoom slider. */
export const CANVAS_ZOOM = { min: 0.1, max: 4 } as const;

/** The canvas pane, in screen pixels. */
export interface View {
  width: number;
  height: number;
}

/** The room chrome takes from each edge of the view, in screen pixels. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** The part of the view something framed may use: the view less the room chrome needs. */
export function usableArea(view: View, insets: Insets): Bounds {
  return {
    x: insets.left,
    y: insets.top,
    width: Math.max(0, view.width - insets.left - insets.right),
    height: Math.max(0, view.height - insets.top - insets.bottom),
  };
}

/** A flow-space box on screen under `camera`. */
export function onScreen(box: Bounds, camera: DraftViewport): Bounds {
  return {
    x: box.x * camera.zoom + camera.x,
    y: box.y * camera.zoom + camera.y,
    width: box.width * camera.zoom,
    height: box.height * camera.zoom,
  };
}

/** Whether `inner` sits within `outer`, at least `margin` in from every edge. */
export function inside(inner: Bounds, outer: Bounds, margin: number): boolean {
  return (
    inner.x >= outer.x + margin &&
    inner.y >= outer.y + margin &&
    inner.x + inner.width <= outer.x + outer.width - margin &&
    inner.y + inner.height <= outer.y + outer.height - margin
  );
}

/** How far what is at `inner` on screen has to move to sit within `outer`, at least `margin` in from
 *  every edge: the least it takes, one axis at a time, so something just off the right edge moves left
 *  and nothing else. Something larger than the room there is shown from its top and its left. */
export function leastSlide(inner: Bounds, outer: Bounds, margin: number): { dx: number; dy: number } {
  const along = (start: number, size: number, from: number, room: number): number => {
    if (start < from + margin) return from + margin - start;
    const over = start + size - (from + room - margin);
    return over <= 0 ? 0 : Math.max(-over, from + margin - start);
  };
  return { dx: along(inner.x, inner.width, outer.x, outer.width), dy: along(inner.y, inner.height, outer.y, outer.height) };
}

/** The camera that centres `box` in `area` at `zoom`. */
export function centredIn(box: Bounds, area: Bounds, zoom: number): DraftViewport {
  return {
    x: area.x + area.width / 2 - (box.x + box.width / 2) * zoom,
    y: area.y + area.height / 2 - (box.y + box.height / 2) * zoom,
    zoom,
  };
}

/** The same view, to anyone looking at it. */
export function sameView(a: DraftViewport, b: DraftViewport): boolean {
  return Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.zoom - b.zoom) < 0.001;
}

/** Whether any part of `box` is in the view under `camera`: on screen at all, however little. */
export function inView(box: Bounds, camera: DraftViewport, view: View): boolean {
  const rect = onScreen(box, camera);
  return rect.x < view.width && rect.x + rect.width > 0 && rect.y < view.height && rect.y + rect.height > 0;
}
