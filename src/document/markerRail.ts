/**
 * The marker rail: the one row every small mark on a shape sits in, above its top-right corner.
 *
 * A shape can carry a technology mark, an attachment tab and an open-point tab. Each used to pick
 * its own spot around that corner without knowing about the others: the attachment badge above the
 * top edge, the open-point tab off the shoulder, the technology mark beside the right edge. With two
 * of them present they overlapped, and the two beside the right edge sat exactly where a connector
 * leaving that side puts its label.
 *
 * Here they share one row, the same height, read from the corner inward in a fixed order:
 * technology (what the shape is), attachments (what is filed on it), open points (what is still
 * unsettled about it). The words a drawing wears (that it is proposed, the role it stands as) start
 * the same row at the left edge, in the room the marks leave. The row sits
 * wholly above the top edge, so nothing in it touches the shape's
 * own outline, its connectors' side anchors or the label of a connector leaving its right side.
 *
 * Pure geometry in the shape's own coordinates, so the canvas, the exporter and the agent's extent
 * all place the marks from this one function. The rail never changes a shape's size, its handles or
 * routing.
 */
import { isGlyphShape } from './dataStoreGeometry';
import { isFloor } from './folding';
import type { DraftNode } from './types';

/** Every mark in the rail is this tall; the technology mark and a lone tab are this wide too. */
export const RAIL_SIZE = 16;
/** Between two marks in the rail. */
export const RAIL_GAP = 4;
/** Between the rail and the shape's top edge: clear of the outline and of a selected shape's corner handle. */
export const RAIL_LIFT = 5;

/** The room one digit of an attachment count takes. Fixed, so the rail needs no text measurer. */
const COUNT_DIGIT = 6;

/** An attachment tab is a square for one attachment and grows by its count for several. */
export function attachmentTabWidth(count: number): number {
  return count < 2 ? RAIL_SIZE : RAIL_SIZE + 2 + COUNT_DIGIT * String(count).length;
}

export interface RailContents {
  /** The shape shows a technology mark (see `nodes/technology.ts`). */
  technology?: boolean;
  /** How many attachments the shape carries. */
  attachments?: number;
  /** The shape has an unresolved open point. */
  openPoints?: boolean;
  /** The drawing shows a proposed part (`DraftNode.proposed`): its word starts the row at the left. */
  proposed?: boolean;
  /** The drawing wears words at the left of the row (`nodes/describe.ts`): how much room they have. */
  words?: boolean;
  /** The width of the tag it wears while a classification is shown, and of the words already at the left. */
  tag?: { width: number; after: number };
}

export interface MarkerRail {
  technology?: { x: number; y: number };
  attachments?: { x: number; y: number; width: number };
  openPoint?: { x: number; y: number };
  /** Where the word "proposed" starts, at the rail's height: the left end of the row. */
  proposed?: { x: number; y: number };
  /** Where the row's words start, and the width left for them before the first mark. */
  words?: { x: number; y: number; width: number };
  /** Where a classification's tag goes: at the left of the row, or in a row of its own above one with no room. */
  tag?: { x: number; y: number };
}

/** A boundary's open-point tab sits inside its corner; see `openPoints/marker.ts`. */
const BOUNDARY_TAB_INSET = 8;

/** What the rail needs to know of a shape: its width, and what decides where its marks go. */
export interface RailShape {
  type: string;
  width: number;
  serviceKind?: string;
  componentKind?: string;
  /** A collapsed boundary is marked as a shape is, above its corner: its button for opening it is in the corner. */
  folded?: DraftNode['folded'];
}

/**
 * Whether the shape's technology mark stands in the rail. A Data Store, an Artifact, and a Service
 * or Component drawn as a glyph wear theirs beside the glyph, inside their own box
 * (`nodes/technology.ts`'s `technologyMarkBounds`), so it takes no room here. The rail used to keep
 * that room for all but the Data Store, and every tab stood one slot in from an empty corner.
 */
export function technologyInRail(node: Pick<RailShape, 'type' | 'serviceKind' | 'componentKind'>): boolean {
  return node.type !== 'database' && node.type !== 'artifact' && !isGlyphShape(node);
}

/**
 * Where each mark the shape carries sits, as top-left corners in the shape's own coordinates.
 *
 * Some shapes keep a mark out of the rail. A technology mark drawn beside a glyph takes no room
 * here (`technologyInRail`). A boundary's open-point tab sits inside its corner, which is empty and
 * says "this area" more plainly than a tab above a dashed line would.
 */
export function markerRail(node: RailShape, contents: RailContents): MarkerRail {
  const y = -(RAIL_SIZE + RAIL_LIFT);
  const rail: MarkerRail = {};
  let right = node.width;
  const take = (width: number): number => {
    const x = right - width;
    right = x - RAIL_GAP;
    return x;
  };
  if (contents.technology && technologyInRail(node)) rail.technology = { x: take(RAIL_SIZE), y };
  const count = contents.attachments ?? 0;
  if (count > 0) {
    const width = attachmentTabWidth(count);
    rail.attachments = { x: take(width), y, width };
  }
  if (contents.openPoints) {
    rail.openPoint =
      isFloor(node)
        ? { x: node.width - RAIL_SIZE - BOUNDARY_TAB_INSET, y: BOUNDARY_TAB_INSET }
        : { x: take(RAIL_SIZE), y };
  }
  // The marks read from the corner inward; the word reads from the left edge, where it is read first.
  if (contents.proposed) rail.proposed = { x: 0, y };
  if (contents.words) rail.words = { x: 0, y, width: Math.max(0, right) };
  if (contents.tag) {
    // It comes and goes with a view, so it takes the room that is left and moves nothing for itself. It
    // keeps to the left half, a long one reaching out past the shape's side: a connector from above comes
    // down on the middle with its caption, and a tag there is written over by both. A boundary's own top
    // edge is long enough for either.
    const { width, after } = contents.tag;
    const most = node.type === 'group' ? right : Math.min(right, node.width / 2 - RAIL_GAP * 2);
    const beside = after + RAIL_GAP * 2;
    if (after > 0 && beside + width <= most) rail.tag = { x: beside, y };
    else rail.tag = { x: Math.min(0, most - width), y: after > 0 ? y - RAIL_SIZE - RAIL_GAP : y };
  }
  return rail;
}
