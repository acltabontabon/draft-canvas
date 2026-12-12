/**
 * Where a connector's words give way to the connection handles of the shapes it joins.
 *
 * A connector's caption and label are drawn above every shape (`.react-flow__edgelabel-renderer`),
 * and take the pointer: clicking the words selects the connector. On a short connector the words
 * fill the gap between its two shapes and lie across the handles that face each other there. The
 * shape then lost its hover as the pointer reached for a handle, the handles hid, and a press
 * landed on the words: no connector was drawn, from the very shapes that sit closest together.
 * Zoomed out past where the words are hidden (`zoomBand.ts`) the same handles worked, so a diagram
 * just opened, fitted to its window, behaved until it was zoomed in on again.
 *
 * So within a handle's reach of a shape the connector ends on, its words let the pointer through:
 * to the handle, or to the line beneath them, which selects the connector as the words would.
 * Everywhere else they are clicked as before. Nothing is drawn differently, on the canvas or in an
 * export: only what answers the pointer changes.
 *
 * This says how far the words' box is from each shape; `canvas.css` turns that into the part of
 * the box that still answers, with the handle's reach at the zoom of the moment (`--dc-hit-handle`).
 */

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The gap, in flow units, between a side of the words' box and the shape that faces it. Negative
 *  where they overlap. A side with nothing near it is absent. */
export interface WordsYield {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

/**
 * The furthest a handle reaches past its shape's edge: its hit ring at its largest
 * (`hitRings.ts`, 36 flow units), less the half of the dot that sits inside the shape. Words
 * further away than this give way to nothing at any zoom.
 */
export const HANDLE_REACH_MAX = 32;
/** How far to either side of a shape's edge a handle on that edge can be pressed. */
const HANDLE_ALONG = 18;

/**
 * How far `words` is from each of `shapes` on the side that faces it, or `null` when no shape is
 * near enough for its handles to reach the words.
 *
 * A shape the words sit inside (a boundary a connector ends on) is left alone: its handles are on
 * its frame, and the frame's own reach inward is half a dot.
 */
export function wordsYield(words: Box, shapes: readonly (Box | null | undefined)[]): WordsYield | null {
  const centreX = words.x + words.width / 2;
  const centreY = words.y + words.height / 2;
  let result: WordsYield | null = null;
  const take = (side: keyof WordsYield, gap: number) => {
    if (gap >= HANDLE_REACH_MAX) return;
    result ??= {};
    const known = result[side];
    if (known === undefined || gap < known) result[side] = gap;
  };
  for (const shape of shapes) {
    if (!shape) continue;
    const right = shape.x + shape.width;
    const bottom = shape.y + shape.height;
    // Beside the shape, where its left and right handles are; else above or below it.
    const besideRows = words.y < bottom + HANDLE_ALONG && words.y + words.height > shape.y - HANDLE_ALONG;
    const besideColumns = words.x < right + HANDLE_ALONG && words.x + words.width > shape.x - HANDLE_ALONG;
    if (besideRows && centreX >= right) take('left', words.x - right);
    else if (besideRows && centreX <= shape.x) take('right', shape.x - (words.x + words.width));
    else if (besideColumns && centreY >= bottom) take('top', words.y - bottom);
    else if (besideColumns && centreY <= shape.y) take('bottom', shape.y - (words.y + words.height));
  }
  return result;
}

/**
 * The custom properties `canvas.css` reads on a chip that gives way (`[data-yields]`), or
 * `undefined` for one that does not. Rounded: a gap is compared with a handle's reach, never drawn.
 */
export function wordsYieldStyle(gaps: WordsYield | null): Record<string, number> | undefined {
  if (!gaps) return undefined;
  const style: Record<string, number> = {};
  for (const side of ['left', 'right', 'top', 'bottom'] as const) {
    const gap = gaps[side];
    if (gap !== undefined) style[`--dc-yield-${side}`] = Math.round(gap * 10) / 10;
  }
  return style;
}
