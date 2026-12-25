/**
 * Where the tag that names a preview goes ("From source", "Replica").
 *
 * It stands over the top-left corner of what is new. A connector that comes in from above used to run
 * under it there, and that line's last stretch is what says where the new part joins, so the tag steps
 * aside: to the left of the line, or to its right where something already stands on the left.
 */
import { segmentCrossesBox, type PathVertex, type Rect } from '../edges/routing';
import type { FontSpec } from '../render/text/fonts';

/** How the tag's words are set, and what stands round them (`.dc-agent-preview-tag`). */
export const PREVIEW_TAG_FONT: FontSpec = { stack: 'sans', size: 11, weight: 600 };
const PADDING = 18;
const HEIGHT = 22;
/** How far above what it names it stands. */
const RISE = 28;
/** What it keeps from a line it stepped aside for. */
const LINE_GAP = 8;

export function previewTagAt(
  corner: { x: number; y: number },
  words: number,
  /** The change's own connectors, as drawn. */
  lines: readonly (readonly PathVertex[])[],
  /** Every shape in the view the change leads to. */
  shapes: readonly Rect[],
): { x: number; y: number } {
  const y = corner.y - RISE;
  const width = words + PADDING;
  const at = (x: number): Rect => ({ x, y, width, height: HEIGHT });
  const crossing = lines.flatMap((points) => points.flatMap((b, k) => (k > 0 && segmentCrossesBox(points[k - 1]!, b, at(corner.x)) ? acrossRow(points[k - 1]!, b, y) : [])));
  if (crossing.length === 0) return { x: corner.x, y };
  const clear = (x: number) => {
    const box = at(x);
    return (
      !lines.some((points) => points.some((b, k) => k > 0 && segmentCrossesBox(points[k - 1]!, b, box))) &&
      !shapes.some((shape) => shape.x < box.x + box.width && box.x < shape.x + shape.width && shape.y < box.y + box.height && box.y < shape.y + shape.height)
    );
  };
  const x = [Math.min(...crossing) - LINE_GAP - width, Math.max(...crossing) + LINE_GAP].find(clear);
  return { x: x ?? corner.x, y };
}

/** Where a stretch of a line enters and leaves the tag's row; nothing for one that runs along it. */
function acrossRow(a: { x: number; y: number }, b: { x: number; y: number }, top: number): number[] {
  if (a.y === b.y) return [];
  return [top, top + HEIGHT].map((row) => a.x + (b.x - a.x) * Math.min(1, Math.max(0, (row - a.y) / (b.y - a.y))));
}
