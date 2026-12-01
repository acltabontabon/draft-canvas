/**
 * `DraftEdge.captionAt` as it may be kept: a finite share of the route's length, held off its very
 * ends (no caption can sit on an arrowhead or inside a shape's edge), rounded so the same preference
 * is always written the same way. The one normalizer — reading a file and Tidy up proposing a spot
 * both go through it, so the value Tidy up judges is exactly the value that is saved.
 */
export const CAPTION_AT_MIN = 0.02;
export const CAPTION_AT_MAX = 0.98;

export function normalizeCaptionAt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const held = Math.min(CAPTION_AT_MAX, Math.max(CAPTION_AT_MIN, value));
  return Math.round(held * 1000) / 1000;
}
