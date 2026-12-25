/**
 * The small line under a connector's words that says when it carries anything: its condition and how
 * often it runs ("[in stock] · hourly"). Worded, sized and placed here for the canvas
 * (`DraftEdgeView.tsx`), the export (`describe.ts`) and everything that has to keep clear of it.
 */
import type { DraftEdge } from '../document/types';
import type { OccupiedRect } from '../openPoints/marker';
import { FONTS, LINE_HEIGHTS } from '../render/text/fonts';
import { layoutText, type TextLayout } from '../render/text/layout';
import type { TextMeasurer } from '../render/text/measure';
import { LABEL_LINE_GAP, type Side } from './routing';

const CONDITION_PADDING_X = 6;
export const CONDITION_PADDING_Y = 2;
/** How far below the label point a condition chip's top sits, in canvas units — `conditionTransform`'s 16px. */
const CONDITION_OFFSET_Y = 16;

/** The secondary chip under a connector's caption: its condition in brackets, then its cadence —
 *  one string for both renderers, so the canvas and an export can't word it differently. */
export function edgeMetaText(edge: Pick<DraftEdge, 'condition' | 'cadence'>): string | null {
  const parts = [edge.condition ? `[${edge.condition}]` : null, edge.cadence ?? null].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** The condition chip's one line, laid out once for both renderers. */
export function layoutConditionChip(text: string, measurer?: TextMeasurer): TextLayout {
  return layoutText(text, {
    font: FONTS.presetTag,
    maxWidth: 220,
    lineHeight: FONTS.presetTag.size * LINE_HEIGHTS.label,
    maxLines: 1,
    measurer,
  });
}

/** The condition chip's box size, with its padding — `.dc-edge-meta`'s. */
export function conditionChipSize(text: string, measurer?: TextMeasurer): { width: number; height: number } {
  const layout = layoutConditionChip(text, measurer);
  return { width: layout.width + CONDITION_PADDING_X * 2, height: layout.height + CONDITION_PADDING_Y * 2 };
}

/** Between a connector's words and the condition chip stacked under them. */
const CONDITION_STACK_GAP = 2;

/**
 * Where the condition chip sits: below the label point (beside the line for a vertical one), or — when
 * the connector's words already hang there (a label or caption under its line, or words beside an
 * upright run that reach that far down) — stacked just under them, never on them. Mirrors
 * `conditionTransform` in `DraftEdgeView.tsx`; `words` is the box both renderers draw the words in.
 */
export function conditionChipRect(side: Side, x: number, y: number, w: number, h: number, words?: OccupiedRect): { left: number; top: number } {
  const left = side === 'right' ? x + LABEL_LINE_GAP : side === 'left' ? x - LABEL_LINE_GAP - w : x - w / 2;
  const top = y + CONDITION_OFFSET_Y;
  const hits = words !== undefined
    && left < words.left + words.width && words.left < left + w && top < words.top + words.height && words.top < top + h;
  return { left, top: hits ? words.top + words.height + CONDITION_STACK_GAP : top };
}
