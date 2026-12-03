/**
 * How a proposed connector is drawn: the connector exactly as it always is (its width, its dash,
 * its arrowhead and origin dot) over a sleeve, a narrow band of the same path hatched in the
 * connector's colour, the hatching a proposed shape is filled with (`render/hatch.ts`). The line
 * says what the relationship is; the sleeve says it is not built yet. The sleeve is never dashed,
 * so a dashed proposed connector still reads as dashed, and it is see-through: the hatching and its
 * wash are the connector's colour at an opacity, never a colour mixed toward the canvas, so a
 * Boundary's fill, a style's backdrop or a transparent export's page shows through it.
 *
 * Nothing about where the line runs changes: the sleeve is stroked along the very path drawn (the
 * wobble and the crossing bridges included), with square ends so it stops where the line meets a
 * shape, and it takes no pointer events, so the hit area is the connector's own.
 *
 * It was two thin lines with the middle cut out by a mask, one mask per connector. That read as
 * heavy and unfinished, and a mask is costly: the browser draws its whole region every time the
 * line is drawn, and a loose one once cost a drag many times what the line did. The sleeve is a
 * plain stroke painted with a pattern the whole picture shares, one per colour.
 *
 * Not a dash and not a colour: a dash says how a connector is read (`kindStyle.ts`), and colour is
 * the person's. Shared by both connector renderers (`canvas/DraftEdgeView.tsx`, `edges/describe.ts`)
 * and the pattern, painted as `render/hatch.ts`'s `HATCH_PAINT`, by `render/svg/markers.ts`'s
 * `hatchDefs`.
 *
 * Which connectors are drawn so is not decided here: it is what the file leaves out of what exists
 * (`document/proposed.ts`'s `proposedIn`), the analyses' rule, so the canvas, every export and a
 * step shown as it is all agree with what the checks read.
 */

/** The sleeve's narrowest and widest: wide enough to hold a stroke of hatching, never a band. */
const SLEEVE_MIN = 8;
const SLEEVE_MAX = 12;

/**
 * The sleeve's width for a line of `width`. Every connector weight today is under a third of the
 * narrowest, so the sleeve keeps one width, and does not jump when a selected or presented line
 * thickens: that is the line's to say.
 */
export function proposedSleeve(width: number): number {
  return Math.min(SLEEVE_MAX, Math.max(SLEEVE_MIN, Math.round(width * 3 * 100) / 100));
}

