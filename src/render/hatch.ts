/**
 * The hatching that says "proposed", one set of numbers for both things it marks: a proposed
 * shape's fill (`nodes/describe.ts`) and a proposed connector's sleeve (`edges/proposed.ts`). Lines
 * at 45°, rising to the right, so a proposed connector reads as made of the same stuff as a
 * proposed shape.
 */

/** Between two hatch lines, across them: wide enough to read as a texture at half size. */
export const HATCH_STEP = 7;
/** A hatch line's width, in the units of what it is drawn in. */
export const HATCH_WIDTH = 1;
/** How far a hatch line is taken from its colour toward the canvas. */
export const HATCH_TOWARD_CANVAS = 0.55;

/**
 * The same hatching as a paint for a stroke (a proposed connector's sleeve), see-through: the
 * colour at an opacity rather than mixed toward the canvas, so whatever is behind shows through.
 * On the plain canvas the hatching composites to the very colour a proposed shape's is mixed to.
 */
export const HATCH_PAINT = Object.freeze({
  opacity: Math.round((1 - HATCH_TOWARD_CANVAS) * 100) / 100,
  /** A faint body under the lines, so the band still reads when they merge at a low zoom. */
  wash: 0.08,
});
