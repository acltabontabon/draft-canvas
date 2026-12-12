/**
 * Where the mark of a part drawn in more than one view sits on a shape (`styles/appearances.css`):
 * always on what is drawn, never out at the corner of a box the drawing does not fill.
 *
 * The mark is canvas chrome, so its place is worked out here rather than in `nodes/describe.ts`,
 * but from the geometry the drawing, the handles and the router already share (`anchorBandOf`,
 * `queueTubeSpan`): a shape that grows its glyph, or is resized, takes its mark with it. Pure:
 * a shape in, a point out, nothing measured on screen.
 *
 * - **A card** (a Service, a Component, a framed Actor) holds it just inside its bottom-left corner.
 * - **A body with open room** holds it just inside its left edge, low: a Data Store's barrel, where
 *   it mirrors the three dots down the right, and a Queue's tube, ahead of its messages.
 * - **A glyph with no room to spare** (its inside is the picture: a table's rows, a gateway's
 *   routes, a page's lines) and **a figure** (a borderless Actor) have it directly beside their
 *   lower-left, standing on their own baseline, so it reads as belonging to the glyph and stays
 *   clear of the name set underneath.
 */
import { DS_GLYPH_HEIGHT } from '../document/dataStoreGeometry';
import { anchorBandOf, bandWords, queueTubeSpan } from '../document/queueGeometry';
import type { DraftNode } from '../document/types';

/** The mark's own size, in the shape's units: two hairlines 7 long, 3 apart. */
export const SAME_MARK = { width: 7, height: 5 } as const;

/** How far inside a card's corner, or a body's edge, the mark stands. */
const INSET = { x: 8, y: 7 };
/** The air between a glyph's edge and a mark standing beside it. */
const BESIDE_GAP = 5;
/** A Queue narrower than this has its messages where the mark would go: the mark stands beside it. */
const TUBE_HOLDS_FROM = 120;

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Beside a body's lower-left, on its baseline. */
function beside(body: Pick<Box, 'left' | 'bottom'>): { x: number; y: number } {
  return { x: body.left - BESIDE_GAP - SAME_MARK.width, y: body.bottom - SAME_MARK.height - 1 };
}

/**
 * The mark's top-left corner, from the shape's own top-left corner.
 *
 * `figure` is where a borderless Actor's figure stands (`actorFigureBox` in `nodes/describe.ts`):
 * its place follows the words under it, which only the drawing knows. Asked only for that shape.
 */
export function sameMarkPlace(node: DraftNode, figure?: () => Box): { x: number; y: number } {
  const size = { type: node.type, x: 0, y: 0, width: node.width, height: node.height };
  if (node.type === 'queue') {
    const tube = queueTubeSpan(node.height, node.width);
    // Low in the tube, clear of the curve its end is drawn with.
    if (node.width >= TUBE_HOLDS_FROM) return { x: INSET.x + 4, y: tube.bottom - SAME_MARK.height - Math.min(INSET.y, (tube.bottom - tube.top) / 4) };
    return beside({ left: 0, bottom: tube.bottom });
  }
  if (node.type === 'actor' && node.actorFrame === 'borderless' && figure) return beside(figure());
  const band = anchorBandOf({ ...bandWords(node), ...size });
  if (band?.left !== undefined) {
    const scale = (band.bottom - band.top) / DS_GLYPH_HEIGHT;
    // A plain barrel is open down its left side, opposite its three dots; low, above the curve of
    // its base.
    if (node.type === 'database' && (node.databaseKind ?? 'generic') === 'generic') {
      return { x: band.left + 6 * scale, y: band.bottom - 7 * scale - SAME_MARK.height };
    }
    return beside({ left: band.left, bottom: band.bottom });
  }
  return { x: INSET.x, y: node.height - INSET.y - SAME_MARK.height };
}
