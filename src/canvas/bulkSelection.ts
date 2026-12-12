/**
 * What a bulk selection leaves out: two pieces of per-shape chrome that cost nothing on one shape and
 * froze the canvas when hundreds of shapes were selected or cleared at once. Neither changes what a
 * selection looks like, and a selection of fewer than `BULK` shapes has both exactly as before.
 *
 * **The fade on connection handles.** A selected shape shows its twelve handles, and each fades in
 * and out over 90 ms (`.dc-handle` in `canvas.css`). A browser runs an `opacity` transition on the
 * compositor, on a layer of the element's own. One shape is twelve layers for 90 ms, which nobody
 * pays for. Select all on 500 shapes was 6,000: showing them took over a second and letting them go
 * 1.6 s (3.7 s at 1,000 shapes), nearly all of it the compositor managing tiles while the main
 * thread waited for its commit. So each shape says when its own selection flips (`DraftNodeView`,
 * from a layout effect), and once `BULK` of them have in one frame the canvas is marked
 * `data-bulk-change` for that frame; the stylesheet drops the handles' transition under the mark,
 * and they appear and go at once, as the selection ring always has. Counted where the shapes change
 * rather than where the selection is set: the mark has to be on the canvas in the very commit that
 * changes the shapes' attributes, before any style pass can see them without it, however many
 * renders lie between the store and the shape.
 *
 * **The hit ring around resize handles.** Each of a selected shape's four resize handles has an
 * invisible ring wider than its square, so it can be caught without aiming (`.dc-resize-handle::before`).
 * With every shape selected those rings overlap one another and the shapes beside them, and a
 * browser gives whatever overlaps a composited layer a layer of its own: at 1,000 shapes 57 layers
 * became 11,631, and Select all waited two seconds for them. While `BULK` shapes or more are selected
 * (`data-bulk-selection`, set by `Canvas`) a resize handle is caught by its square alone. Only for a
 * mouse or pen: a finger needs the ring whatever is selected.
 */

/** How many shapes make a selection a bulk one. Under it, 15 shapes are 180 handles and 60 rings: well within a frame. */
export const BULK = 16;

/** On `.dc-canvas` for the one frame in which `BULK` shapes or more were selected or cleared together. */
export const BULK_CHANGE = 'data-bulk-change';

let flips = 0;
/** The canvas marked by the batch now being counted, until its frame begins. */
let marked: HTMLElement | null = null;

/** A shape's `selected` changed in the commit now being applied. `shape` is its own element. */
export function selectionFlipped(shape: Element | null): void {
  flips += 1;
  if (flips === 1) requestAnimationFrame(endBatch);
  if (flips < BULK || marked || !shape) return;
  const canvas = shape.closest<HTMLElement>('.dc-canvas');
  if (!canvas) return;
  canvas.setAttribute(BULK_CHANGE, '');
  marked = canvas;
}

function endBatch(): void {
  flips = 0;
  const canvas = marked;
  marked = null;
  if (!canvas) return;
  // Animation frame callbacks run before their frame's style pass, and that pass is the one that
  // must not see the fade. So the mark comes off a frame later, unless another batch has marked the
  // canvas since: that batch takes it off after its own frame.
  requestAnimationFrame(() => {
    if (marked !== canvas) canvas.removeAttribute(BULK_CHANGE);
  });
}
