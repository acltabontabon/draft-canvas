/**
 * Where a step's words sit while it is told: pure, screen-space placement.
 *
 * The words are not a panel with a place of its own. No column is kept for them and the diagram is
 * never composed round them: they take whatever part of the picture the step leaves empty, and the
 * step is what decides. Six places are tried, the four corners and the middle of the top and the
 * bottom, each scored by how much of what is being told it would cover: the step's shapes, the
 * line between them, and the words drawn on that line.
 *
 * Two things matter more than the best score.
 *
 * - **It does not wander.** Words that hop to a new corner on every press are harder to read than
 *   words that cover a little. The place held for the step before is kept unless another uncovers
 *   noticeably more (`KEEP_WITHIN`), so a story told along one side of a diagram is read in one
 *   place, and a small pan moves nothing.
 * - **Where nothing is clear, it is a strip, not a card.** When every place covers too much of the
 *   step (`CROWDED`), or the window is too narrow for a corner to be a corner, the words become a
 *   band across the bottom: the one place a reader can predict, low enough to leave the middle of
 *   the picture to the diagram. It is left the same way it was entered, with a margin, so a step
 *   on the edge of crowded does not flicker between the two.
 */
import { onScreen, usableArea, type Insets, type View } from '../camera/view';
import type { DraftViewport } from '../document/types';
import { overlapArea, type Box } from '../lib/math';
import type { Told } from './composition';

export type NarrativeRegion = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right' | 'bottom-centre' | 'top-centre' | 'lower-third';

/** The places tried, in the order they are preferred when they cover the same. */
export const NARRATIVE_REGIONS: readonly Exclude<NarrativeRegion, 'lower-third'>[] = [
  'bottom-left',
  'bottom-right',
  'top-left',
  'top-right',
  'bottom-centre',
  'top-centre',
];

export interface NarrativeInput {
  /** The canvas pane. */
  view: View;
  /** The room the controls and the window's edge take: nothing is placed in it. */
  insets: Insets;
  /** How much room the words take (`insets.ts`'s `narrativeFootprint`). */
  size: View;
  /** The step's shapes, on screen. */
  shapes: readonly Box[];
  /** Its connector's drawn route, in short boxes (`segmentBoxes`), on screen. */
  route?: readonly Box[];
  /** The words drawn on that connector, on screen. */
  labels?: readonly Box[];
  /** Where the words sat for the step before, when they were showing. */
  current?: NarrativeRegion | null;
}

export interface NarrativePlacement {
  region: NarrativeRegion;
  /** Where that puts the words, on screen. */
  box: Box;
  /** How much of what is told they cover there, weighted, in square pixels. `0` is clear. */
  covered: number;
}

/** A line is thin, so covering it counts for more than its area: words across the active connector hide the step. */
const ROUTE_WEIGHT = 6;
/** Words over words: neither can be read. */
const LABEL_WEIGHT = 3;
/**
 * The share of the words' own area another place must uncover before they move to it: a sliver, the
 * corner of a shape's halo. Anything that is really over a participant moves.
 */
const KEEP_WITHIN = 0.02;
/** Past this share covered in every place, the words become the strip: a real bite out of a shape. */
const CROWDED = 0.06;
/** …and the strip is left only once some place covers no more than this. */
const UNCROWDED = 0.02;
/** A window narrower than this many widths of the words has no corners to choose between. */
const NARROW = 1.6;
/** The strip's height: a headline and one line under it. */
export const LOWER_THIRD_HEIGHT = 104;

function regionBox(region: Exclude<NarrativeRegion, 'lower-third'>, safe: Box, size: View): Box {
  const width = Math.min(size.width, safe.width);
  const height = Math.min(size.height, safe.height);
  const x = region.endsWith('left') ? safe.x : region.endsWith('right') ? safe.x + safe.width - width : safe.x + (safe.width - width) / 2;
  const y = region.startsWith('top') ? safe.y : safe.y + safe.height - height;
  return { x, y, width, height };
}

function stripBox(safe: Box, size: View): Box {
  const height = Math.min(LOWER_THIRD_HEIGHT, size.height, safe.height);
  return { x: safe.x, y: safe.y + safe.height - height, width: safe.width, height };
}

function coverOf(box: Box, input: NarrativeInput): number {
  let covered = 0;
  for (const shape of input.shapes) covered += overlapArea(box, shape);
  for (const segment of input.route ?? []) covered += overlapArea(box, segment) * ROUTE_WEIGHT;
  for (const label of input.labels ?? []) covered += overlapArea(box, label) * LABEL_WEIGHT;
  return covered;
}

/**
 * Where the words of a step go. Always answers: a window with no room at all gets the strip in
 * whatever there is.
 */
export function placeNarrative(input: NarrativeInput): NarrativePlacement {
  const safe = usableArea(input.view, input.insets);
  const strip = (): NarrativePlacement => {
    const box = stripBox(safe, input.size);
    return { region: 'lower-third', box, covered: coverOf(box, input) };
  };
  if (safe.width < input.size.width * NARROW) return strip();

  let best: NarrativePlacement | null = null;
  let held: NarrativePlacement | null = null;
  for (const region of NARRATIVE_REGIONS) {
    const box = regionBox(region, safe, input.size);
    const placed = { region, box, covered: coverOf(box, input) };
    // Strictly less: places that cover the same are taken in the order they are preferred.
    if (!best || placed.covered < best.covered) best = placed;
    if (region === input.current) held = placed;
  }
  if (!best) return strip();

  const area = Math.max(1, Math.min(input.size.width, safe.width) * Math.min(input.size.height, safe.height));
  // In the strip already: stay until somewhere is properly clear, not merely under the line.
  const crowded = best.covered > area * (input.current === 'lower-third' ? UNCROWDED : CROWDED);
  if (crowded) return strip();
  if (held && held.covered - best.covered <= area * KEEP_WITHIN) return held;
  return best;
}

/**
 * Where a step's words go under `camera`: its parts (`composition.ts`'s `toldOf`, in the
 * diagram's units) taken to the screen and placed against. With nothing told, where they were, or
 * the first place there is.
 */
export function regionFor(told: Told | null, camera: DraftViewport, view: View, insets: Insets, size: View, current?: NarrativeRegion | null): NarrativeRegion {
  if (!told) return current ?? NARRATIVE_REGIONS[0]!;
  const seen = (boxes: readonly Box[]) => boxes.map((box) => onScreen(box, camera));
  return placeNarrative({ view, insets, size, shapes: seen(told.shapes), route: seen(told.route), labels: seen(told.labels), current }).region;
}
