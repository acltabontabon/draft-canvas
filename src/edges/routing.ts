import { Position, getBezierPath, getStraightPath } from '@xyflow/react';
import { getSmoothStepPath } from './smoothStepPath';
import {
  SIDES,
  type DraftEdge,
  type DraftNode,
  type DraftPoint,
  type EdgeAnchor,
  type EdgeRouting,
  type Side,
} from '../document/types';
import { isFloor } from '../document/folding';
import { compensationDisplayLabel } from '../document/compensation';
import { BOUNDARY_HEADER_BAND } from '../document/boundaryHeader';
import { anchorOnShape, bandOf, bandPoint, bandReach, bandSpan, figureParts, middlePointsOnly, type AnchorBand } from '../document/queueGeometry';
import { centerOf, clamp } from '../lib/math';
import { longestRunMidpoint, orthogonalThrough, pointAtFraction, polylineMidpoint, polylinePath, responseWaypoints, smoothPath, stepPolyline } from './waypoints';
import { edgeLabelSize, LABEL_PADDING_X, LABEL_PADDING_Y } from './labelLayout';
import { MAX_POPS, orthogonalRoute, polylineClear, runsAlongBorder, segmentEnters, stubBetween, type RouteStatus } from './pathfinder';

/**
 * Edge geometry.
 *
 * This is the only module that calls React Flow's path helpers, and both the
 * live edge component and the SVG exporter call it. Identical inputs therefore
 * produce a byte-identical `d` attribute on screen and in an exported file.
 *
 * Endpoints are computed from the document's node rectangles rather than from
 * React Flow's measured handles: `getEdgePosition` needs an internal node with
 * measured handle bounds, which the exporter cannot have. Deriving anchors
 * ourselves keeps one implementation for both.
 */

export type { Side };

const SIDE_TO_POSITION: Record<Side, Position> = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left,
};

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
  /**
   * Where the anchors land when the drawn glyph is smaller than the box — a queue-family node's tube
   * or a Data Store's glyph (see `document/queueGeometry.ts`'s `anchorBandOf`). Absent means the
   * box's own edges. Only anchor placement reads it: obstacle, overlap and selection geometry
   * always use the full box.
   */
  anchorBand?: AnchorBand;
  /** A boundary: what is drawn in it is seen through it, so a line to something it holds runs inside. */
  open?: true;
}

export interface Anchor {
  x: number;
  y: number;
  side: Side;
  /** The line meets this side from within: it joins a boundary to something in it. */
  inward?: true;
}

export function rectOf(node: DraftNode): Rect {
  const band = bandOf(node);
  // The key is only present when there is a band, so rects of ordinary nodes stay byte-identical
  // to `{ x, y, width, height }` for equality-based tests and fixtures.
  return band
    ? { x: node.x, y: node.y, width: node.width, height: node.height, anchorBand: band }
    : { x: node.x, y: node.y, width: node.width, height: node.height, ...(isFloor(node) ? { open: true as const } : {}) };
}

/** The stretch of a side its anchors are spread along: where it starts and how long it is, on the
 *  axis the side runs along (a tube's or a Data Store's band for its left and right). */
export function sideSpan(rect: Rect, side: Side): { start: number; length: number } {
  return bandSpan(rect, rect.anchorBand, side);
}

/** How far along a side an end may sit at all: the part of it something is drawn on (`bandReach`). */
export function sideReach(rect: Rect, side: Side): { min: number; max: number } {
  return bandReach(rect, rect.anchorBand, side);
}

/**
 * Where a handle sits on a node. Shared by the live handles and the exporter.
 *
 * `offset` is a fraction (0..1) along the side, defaulting to its midpoint —
 * the same point every connector used before anchors existed, so an edge with
 * no persisted anchor (or a caller that doesn't care) sees no change.
 */
export function anchorPoint(rect: Rect, side: Side, offset = 0.5): { x: number; y: number } {
  const along = bandPoint(rect, rect.anchorBand, side, clamp(offset, 0, 1));
  switch (side) {
    case 'top':
      return { x: along, y: rect.anchorBand?.glyphTop ?? rect.y };
    case 'bottom':
      return { x: along, y: rect.y + rect.height };
    case 'left':
      return { x: rect.anchorBand?.left ?? rect.x, y: along };
    case 'right':
      return { x: rect.anchorBand?.right ?? rect.x + rect.width, y: along };
  }
}

/**
 * Picks the pair of sides that gives the shortest, least-crossing connection.
 *
 * This is what removes the busywork of choosing connection points by hand, and
 * it re-runs whenever a node moves, so connections reroute themselves.
 */
export function chooseSides(source: Rect, target: Rect): { source: Side; target: Side } {
  const a = centerOf(source);
  const b = centerOf(target);
  const dx = b.x - a.x;
  const dy = b.y - a.y;

  // Compare the gaps rather than the raw deltas, so two nodes that are wide but
  // vertically stacked still connect top-to-bottom.
  const gapX = Math.abs(dx) - (source.width + target.width) / 2;
  const gapY = Math.abs(dy) - (source.height + target.height) / 2;

  if (gapX >= gapY) {
    return dx >= 0 ? { source: 'right', target: 'left' } : { source: 'left', target: 'right' };
  }
  return dy >= 0 ? { source: 'bottom', target: 'top' } : { source: 'top', target: 'bottom' };
}

/**
 * The continuous counterpart to `chooseSides`: which side of `rect` a point
 * is nearest, and where along that side it falls, as an `EdgeAnchor`. Used
 * when a connect/reconnect drop lands on a node's body rather than precisely
 * on a handle (see `Canvas.tsx`), so the connector attaches close to where
 * the user actually dropped it instead of always snapping to a side's
 * midpoint.
 *
 * `point` may be inside or outside `rect` — whichever side it has gone
 * furthest past (or, for a point inside, is nearest to) wins, the same
 * distance-per-side comparison whether the point is within bounds or not.
 */
export function anchorAt(rect: Rect, point: { x: number; y: number }): EdgeAnchor {
  // Measured to where each side's anchors are, which for a shape drawn as a glyph is the glyph and
  // not its box. Against the box, a drop on the middle of a glyph's left edge was nearer the box's
  // top (the glyph stands at the top of it) than its left (the glyph is narrower than it), and the
  // connector took the top's first point, up at the corner.
  const band = rect.anchorBand;
  const distanceToSide: Record<Side, number> = {
    top: point.y - (band?.glyphTop ?? rect.y),
    right: (band?.right ?? rect.x + rect.width) - point.x,
    bottom: rect.y + rect.height - point.y,
    left: point.x - (band?.left ?? rect.x),
  };
  const side = SIDES.reduce((nearest, candidate) =>
    distanceToSide[candidate] < distanceToSide[nearest] ? candidate : nearest,
  );
  const span = sideSpan(rect, side);
  const offset = side === 'top' || side === 'bottom' ? (point.x - span.start) / span.length : (point.y - span.start) / span.length;
  return { side, offset: clamp(offset, 0, 1) };
}

/**
 * A drop within this fraction of a rect's half-width/half-height from its
 * centre reads as "just this node," not "this specific spot" — see
 * `anchorForDrop`.
 */
const CENTER_DROP_TOLERANCE = 0.35;

/**
 * What a connect/reconnect drop onto a node's body should actually capture.
 *
 * A drop near dead centre carries no real positional intent — the user
 * dropped "on this node," not "on this exact point" — so it stays
 * `undefined` and routing keeps picking the best side dynamically via
 * `chooseSides`, exactly as it always has for a plain body-hit. Only a drop
 * that clearly favours one side captures a specific `anchorAt` point, so an
 * imprecise drop near a wide node's centre (which `anchorAt` alone would
 * still resolve to its nearer top/bottom side, ignoring the other node's
 * actual position) doesn't lock in a worse attachment than dynamic routing
 * would have chosen.
 */
export function anchorForDrop(rect: Rect, point: { x: number; y: number }): EdgeAnchor | undefined {
  // "Dead centre" of a glyph is the middle of the glyph, not of the box its name hangs in.
  const band = rect.anchorBand;
  const body = band?.left !== undefined && band.right !== undefined
    ? { x: band.left, y: band.glyphTop ?? band.top, width: band.right - band.left, height: (band.foot ?? band.bottom) - (band.glyphTop ?? band.top) }
    : rect;
  const center = centerOf(body);
  const dx = Math.abs(point.x - center.x) / (body.width / 2);
  const dy = Math.abs(point.y - center.y) / (body.height / 2);
  if (Math.max(dx, dy) <= CENTER_DROP_TOLERANCE) return undefined;
  return anchorAt(rect, point);
}

/**
 * The three anchor points offered per side (25% / 50% / 75%) — the fixed grid
 * every rendered handle sits on (see `HANDLE_ANCHORS`). `anchorAt`/
 * `anchorForDrop` above stay fully continuous on purpose (used as-is
 * elsewhere, and covered by their own tests); snapping to this grid only
 * happens where an interactive drag actually captures a point, via
 * `snappedAnchorForDrop` below.
 */
export const ANCHOR_OFFSETS = [0.25, 0.5, 0.75] as const;

function snapOffset(offset: number): number {
  return ANCHOR_OFFSETS.reduce((nearest, candidate) =>
    Math.abs(candidate - offset) < Math.abs(nearest - offset) ? candidate : nearest,
  );
}

/**
 * `anchorForDrop`, snapped to the fixed 3-point grid — what a connect or
 * reconnect drag onto a node's body actually captures, and what a live
 * "nearest anchor" preview during that drag should highlight. Stays
 * `undefined` exactly when `anchorForDrop` does, so a drop dead-centre still
 * keeps routing dynamic rather than locking a specific (snapped) point.
 */
export function snappedAnchorForDrop(rect: Rect, point: { x: number; y: number }): EdgeAnchor | undefined {
  const anchor = anchorForDrop(rect, point);
  return anchor ? { side: anchor.side, offset: snapOffset(anchor.offset) } : undefined;
}

/** The anchor that puts an end exactly at `point` on `side` — `anchorPoint`'s inverse, for pinning an
 *  end where it is drawn. */
export function anchorOnSide(rect: Rect, side: Side, point: { x: number; y: number }): EdgeAnchor {
  const span = sideSpan(rect, side);
  const at = isHorizontalSide(side) ? point.y : point.x;
  return { side, offset: clamp(span.length ? (at - span.start) / span.length : 0.5, 0, 1) };
}

export interface RoutedEdge {
  d: string;
  labelX: number;
  labelY: number;
  /** Which side of the line the label chip should sit on — see `labelSideFor`. */
  labelSide: Side;
  /**
   * How wide a label or caption at the label point may be before it runs into a shape at either end
   * of the line or over the arrowhead (`placeLabel`'s `room`). Absent when nothing limits it. Both
   * renderers lay their text out to it (`edges/labelLayout.ts`), and truncate past it.
   */
  labelRoom?: number;
  /** The side of its line a caption was moved to, over the one its lane gives it
   *  (`captionAwayForLane`): `1` is above or to the left, `-1` below or to the right. Set only by
   *  `wordsPlan.ts`. */
  captionAway?: 1 | -1;
  source: Anchor;
  target: Anchor;
  /**
   * Where this connector's own, unshared run begins — set only for a bundled
   * fan-out (`EdgeSpine`), where every member leaves the hub from the *same*
   * point and only diverges once it taps off the trunk.
   *
   * Anything that would otherwise be placed relative to `source` and must stay
   * distinguishable per connector reads this instead: a step badge walked
   * outward from a shared source anchor would draw all N badges on one point.
   */
  branchStart?: { x: number; y: number };
  /**
   * Where a bundle's single shared relationship caption belongs — the midpoint
   * of the stem between the hub and the trunk, which is the longest run on the
   * path and the one furthest from every branch bend (see the routing brief's
   * "smart label placement"). Set only for a bundled edge whose members all
   * agree on that caption; each member draws it at this same point, so the N
   * copies overdraw into one crisp label instead of repeating down the column.
   */
  trunkLabel?: { x: number; y: number };
  /**
   * Which side of the stem the collapsed caption sits on.
   *
   * Derived from the spine's own orientation rather than per-member geometry,
   * unlike `labelSide`. Every member draws that one caption at the same point,
   * so they must all agree on the side too — deriving it from each member's own
   * far node could let one disagree and render the shared caption a second time,
   * a few pixels off, as a faint double image.
   */
  trunkLabelSide?: Side;
  /** How wide `trunkLabel`'s caption may be before it leaves its stem: the stem's length. Set only
   *  for a level stem; a caption beside an upright one spreads away from the line. */
  trunkLabelRoom?: number;
  /** The members of its trunk each say something else (`EdgeSpine.apart`), so none of them speaks there. */
  wordsApart?: true;
  /**
   * The whole polyline of a connector drawn through hand-placed bends (`DraftEdge.waypoints`), ends
   * included — for a stepped one, with the elbows routing added. Absent for a routed line. What the
   * bend handles are drawn on, and how a straight connector's arrowhead finds its last leg.
   */
  points?: DraftPoint[];
  /**
   * Whether the line is clear of every shape it was routed around: `clear`, `blocked` (no clear line
   * exists from these ends, so the quick one is drawn), `budget` (the search ran out of work first)
   * or `unchecked` (a straight, curved or hand-bent line, or a gesture's frame).
   */
  status: RouteStatus;
  /** Search work spent on this line (`pathfinder.ts`), for a budget shared across a diagram. */
  work: number;
}

/** The direction of travel arriving at a side's own anchor — the inward-pointing counterpart to
 *  `edges/describe.ts`'s `OUTWARD` (which instead walks *out* from a source anchor for step
 *  badge placement). Shared here since `endTangent` needs it for both ends. */
const INWARD: Record<Side, { x: number; y: number }> = {
  top: { x: 0, y: 1 },
  bottom: { x: 0, y: -1 },
  left: { x: 1, y: 0 },
  right: { x: -1, y: 0 },
};

/**
 * The unit-vector direction a connector is travelling in as it arrives at one end of an
 * already-routed edge — what a hand-drawn Sketch arrowhead (`render/roughness/roughArrow.ts`)
 * needs to orient itself, computed from routing geometry directly rather than by sampling the
 * drawn path (which would need to account for roughening, bow, and every routing mode's own
 * curve shape).
 *
 * `straight` has no fixed approach direction — it's simply point-to-point, so the tangent is the
 * line's own direction. Every other routing mode (`bezier`/`smoothstep`, including the hand-built
 * detour) approaches its anchor exactly perpendicular to the node's own side — the same fact
 * `orient="auto-start-reverse"` already exploits for the shared `<marker>` — so the tangent there
 * is simply that side's own inward normal, regardless of the path's shape further back.
 */
export function endTangent(route: RoutedEdge, routing: EdgeRouting, end: 'source' | 'target'): { x: number; y: number } {
  const anchor = end === 'target' ? route.target : route.source;
  if (routing === 'straight') {
    const points = route.points;
    const other = points && points.length >= 2 ? (end === 'target' ? points[points.length - 2]! : points[1]!) : end === 'target' ? route.source : route.target;
    const dx = anchor.x - other.x;
    const dy = anchor.y - other.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len };
  }
  return INWARD[anchor.side];
}

/** The seed suffix a request/response connector's reply line roughens with — shared by
 *  `edges/describe.ts` and `DraftEdgeView.tsx` so the two renderers can never silently disagree
 *  on it the way they already once did (the reply line wobbled live but not in exports). */
export const RESPONSE_SEED_SUFFIX = ':response';

/**
 * The seed a connector's drawn stroke wobbles with — its own id normally, but
 * its *spine's* id once it's bundled.
 *
 * Bundle members each draw their own complete path, shared trunk included, so
 * at a hand-drawn preset N independently-seeded copies of that trunk would
 * read as a frayed rope instead of one line. Sharing the seed makes them
 * identical instead: `roughenPath` jitters by point *ordinal*, and every
 * member's path has the same structure up to its own tap-off point, so the
 * shared run gets the same offsets applied to the same coordinates and the
 * copies land exactly on top of each other. Past the tap-off the coordinates
 * diverge, so the branches still wobble independently — which is correct,
 * they are different lines.
 */
export function strokeSeed(edgeId: string, spine: EdgeSpine | undefined): string {
  return spine ? spine.id : edgeId;
}

/**
 * The seed a hand-drawn arrowhead wobbles with. Only a fan-*in* needs the
 * shared one: its members all land on the same hub anchor, so independently
 * jittered heads would pile up as a smudge. A fan-out's heads each land on
 * their own destination and stay per-edge.
 */
export function arrowSeed(edgeId: string, spine: EdgeSpine | undefined): string {
  return spine && spine.hub === 'target' ? `${spine.id}:arrow` : `${edgeId}:arrow`;
}

/** Gap, in canvas pixels, between the line and a label chip's near edge. Shared by
 *  `DraftEdgeView.tsx` (transform-based) and `edges/describe.ts` (direct rect math) so the two
 *  renderers can't drift the way `CONDITION_OFFSET_Y` already has. */
export const LABEL_LINE_GAP = 8;

/** Endpoints closer than this across a level/plumb connector are treated as exactly level — see
 *  `routeBetween`. Sub-pixel: never a visible move, only the difference between a straight line
 *  and a stepped one. */
const LEVEL_SNAP = 1;

/**
 * How far out of line two shapes may be and still be connected by one straight run.
 *
 * Two shapes a person nudged into roughly a column are not asking for a step in the connector
 * between them — but the step router has no way to know that, so it dutifully draws one, and at
 * this size it cannot: the corner radius is 10, so a jog shorter than two of them comes out as a
 * cramped double-kink halfway down the line rather than as a deliberate turn. Straightening it
 * moves the far end a few units along the side it was already landing on, which reads as the line
 * the composition obviously meant.
 *
 * Only ever applied when neither end has an anchor of its own: an anchor is someone saying exactly
 * where the connector should meet the shape, and tidiness does not get to overrule that.
 */
export const NEAR_LEVEL = 2 * 10 + 4;

/** How much of a shape's side to keep clear of at each end when straightening a connector onto it,
 *  so the line never slides out to a corner it would look detached from. */
const NEAR_LEVEL_INSET = 14;
/** The same for a side that is a stretch of a drawing and not the edge of a box: it has no corner to
 *  round, only room to keep for the arrowhead. */
const DRAWN_LEVEL_INSET = 4;

interface Range {
  low: number;
  high: number;
}

/** What two ranges share. Nothing, when `low` comes out above `high`. */
const shared = (a: Range, b: Range): Range => ({ low: Math.max(a.low, b.low), high: Math.min(a.high, b.high) });

/** Whether a side is a stretch of a drawing: a tube's end, a glyph, a figure, a Junction's round. */
function drawnSide(rect: Rect, side: Side): boolean {
  const band = rect.anchorBand;
  return band !== undefined && (isHorizontalSide(side) || band.left !== undefined || band.reach?.[side] !== undefined);
}

/**
 * The stretch of a side an end may be moved along to straighten its line: what is drawn there, less
 * the inset at each end. Held to a box's inset, the end of a queue (32 high) could be moved four
 * pixels in all and a glyph's side thirteen either way, so a shape beside one a few pixels out of
 * line kept a connector with a kink in it that nothing would straighten.
 */
function levelRange(rect: Rect, side: Side): Range {
  const { min, max } = sideReach(rect, side);
  const inset = drawnSide(rect, side) ? DRAWN_LEVEL_INSET : NEAR_LEVEL_INSET;
  return { low: min + inset, high: max - inset };
}

/** Where on a side an automatic end that has it to itself is brought to meet an end that is placed. */
export function meetingRange(rect: Rect, side: Side): Range {
  const { low, high } = levelRange(rect, side);
  return { low, high: slideRange(rect, side).beside ?? high };
}

/** `current`, moved along `side` to line up with `coordinate` — or unchanged if that is further than
 *  `NEAR_LEVEL`, or would push the endpoint out toward a corner of the shape. */
function levelOnto(rect: Rect, side: Side, coordinate: number, current: number): number {
  if (Math.abs(coordinate - current) > NEAR_LEVEL) return current;
  const { low, high } = levelRange(rect, side);
  return coordinate < low || coordinate > high ? current : coordinate;
}

/**
 * Two ends a little out of line, brought level by moving whichever is automatic and has the room: the
 * target, except that the plain edge of a box gives before a drawing does. A glyph is best met at its
 * middle, and a line into a Data Store used to come in there one way round and near its foot the other.
 */
function levelEnds(from: { x: number; y: number }, to: { x: number; y: number }, source: HeldEnd, target: HeldEnd): void {
  const axis = isHorizontalSide(source.side) ? 'y' : 'x';
  const onto = (end: { x: number; y: number }, { rect, side, pin, placed }: HeldEnd, other: { x: number; y: number }) => {
    if (pin === undefined && !placed && end[axis] !== other[axis]) end[axis] = levelOnto(rect, side, other[axis], end[axis]);
  };
  const sourceFirst = drawnSide(target.rect, target.side) && !drawnSide(source.rect, source.side);
  if (sourceFirst) onto(from, source, to);
  onto(to, target, from);
  if (!sourceFirst) onto(from, source, to);
}

/** Whether two sides face each other across a gap generously: a good share of the shorter one. */
function facesGenerously(a: Range, b: Range): boolean {
  const { low, high } = shared(a, b);
  return high - low >= Math.min(a.high - a.low, b.high - b.low) * 0.35;
}

/** A side's whole span less a box's inset: what a shape takes up across a line, words and all. */
function spanRange(rect: Rect, side: Side): Range {
  const { start, length } = sideSpan(rect, side);
  return { low: start + NEAR_LEVEL_INSET, high: start + length - NEAR_LEVEL_INSET };
}

/** Facing sides can share a straight run even when their centres are more than NEAR_LEVEL
 * apart. Use a generous shared band, rather than threading a line through two near corners.
 * Planned attachment slots and explicit pins are fixed; only an unoccupied automatic end moves.
 *
 * `answered` is a connector with a reply drawn beside it. Where two shapes share only a short
 * stretch, the request keeps to one end of it, so that its reply has a lane's width on the other. */
function alignFacingEnds(
  from: { x: number; y: number },
  to: { x: number; y: number },
  source: Rect,
  target: Rect,
  sourceSide: Side,
  targetSide: Side,
  sourceFixed: boolean,
  targetFixed: boolean,
  answered: boolean,
  obstacles: readonly Rect[],
): void {
  if (sourceFixed && targetFixed) return;
  const axis = isHorizontalSide(sourceSide) ? 'y' : 'x';
  if (from[axis] === to[axis] || !facing(from, to, sourceSide)) return;
  const a = slideRange(source, sourceSide), b = slideRange(target, targetSide);
  const inA = levelRange(source, sourceSide), inB = levelRange(target, targetSide);
  if (inA.low > inA.high || inB.low > inB.high) return;
  if (sourceFixed || targetFixed) {
    const [end, held, range] = sourceFixed ? [to, from, meetingRange(target, targetSide)] : [from, to, meetingRange(source, sourceSide)];
    if (held[axis] >= range.low && held[axis] <= range.high) end[axis] = held[axis];
  } else {
    // Well inside what is drawn on both sides, else anywhere on it, else beside a person's words.
    const [c, d] = ([[inA, inB], [a, b], [withWords(a), withWords(b)]] as const).find(([p, q]) => Math.max(p.low, q.low) <= Math.min(p.high, q.high)) ?? [];
    // A glyph is narrow and the shape it stands in is not: two shapes one over the other that face
    // each other well enough share a line as long as there is a place on both drawings for it.
    if (!c || !d || !(facesGenerously(c, d) || facesGenerously(spanRange(source, sourceSide), spanRange(target, targetSide)))) return;
    const { low, high } = shared(c, d);
    const middle = clamp((from[axis] + to[axis]) / 2, low, high);
    const level = answered ? leavingRoom(middle, low, high, sideReach(source, sourceSide), sideReach(target, targetSide)) : middle;
    // With something standing in it that run is no straight line, only two ends moved off their middles.
    if (blockedAt(level, from, to, axis, obstacles)) return;
    from[axis] = to[axis] = level;
  }
}

/** Whether another shape stands in a straight run between two facing ends at `level`. */
function blockedAt(level: number, from: { x: number; y: number }, to: { x: number; y: number }, axis: 'x' | 'y', obstacles: readonly Rect[]): boolean {
  const across = axis === 'y' ? 'x' : 'y';
  const start = Math.min(from[across], to[across]), end = Math.max(from[across], to[across]);
  const spans = (at: number, size: number, low: number, high: number) => at < high && at + size > low;
  return obstacles.some((rect) => (axis === 'y'
    ? spans(rect.x, rect.width, start, end) && spans(rect.y, rect.height, level, level)
    : spans(rect.y, rect.height, start, end) && spans(rect.x, rect.width, level, level)));
}

/** Whether the line from `from` runs out of its side towards `to` rather than back over its shape. */
function facing(from: { x: number; y: number }, to: { x: number; y: number }, side: Side): boolean {
  const forward = side === 'right' || side === 'bottom' ? 1 : -1;
  return forward * (isHorizontalSide(side) ? to.x - from.x : to.y - from.y) > 0;
}

/** How far a pinned end may slide along its side to take a step out of its line, where it may at all
 *  (`slideRange`), and how near a corner that may bring it. */
const PIN_SLIDE = 7;
const PIN_CORNER = 8;

/** Whether only a little is drawn on a side (a person's shoulders, a Load Balancer's ring, a Junction),
 *  so that its points are a few pixels apart and mean the same place. */
export function slightSide(rect: Rect, side: Side): boolean {
  return rect.anchorBand?.reach?.[side] !== undefined;
}

/** Where along a side an end may be drawn so that its line runs straight. */
export interface Slide extends Range {
  /** How much further down than `high` it may go when nowhere on the drawing will do: beside the
   *  words under a person. */
  beside?: number;
}

/** The whole of a slide, words and all. */
const withWords = ({ low, high, beside }: Slide): Range => ({ low, high: beside ?? high });

/**
 * Where on `side` an end may be drawn so that its line is not left with a step in it. An automatic end:
 * anywhere it could be straightened to. A pin on the edge of a box: where it was put, and a step between
 * two of them is drawn as it is. A pin on a glyph or a tube: within a few pixels, because the drawing
 * itself grows and moves with the words under it.
 *
 * On a side with little drawn on it (`slightSide`) either kind of end may be anywhere on what there is,
 * and the pin at that line's other end is `loose` by a few pixels too, whatever it is on: the two were
 * lined up with a box, and the drawing in it is smaller.
 *
 * A person with a description stands at the head of a tall box, and a line that ran straight into the
 * middle of that box ran beside their name. It still may, when that is what keeps it straight: a pin
 * no further down than the point of the box it was put on.
 */
export function slideRange(rect: Rect, side: Side, pin?: { at: number; offset: number; loose: boolean }): Slide {
  const { min, max } = sideReach(rect, side);
  if (slightSide(rect, side)) {
    const words = isHorizontalSide(side) ? rect.anchorBand?.words : undefined;
    const beside = words ? Math.min(words.max - DRAWN_LEVEL_INSET, pin ? rect.y + rect.height * pin.offset : Infinity) : max;
    return beside > max ? { low: min, high: max, beside } : { low: min, high: max };
  }
  if (!pin) return levelRange(rect, side);
  if (!pin.loose && !drawnSide(rect, side)) return { low: pin.at, high: pin.at };
  // As near a corner as its rounding begins, or as near as the pin already is.
  return { low: Math.max(pin.at - PIN_SLIDE, Math.min(pin.at, min + PIN_CORNER)), high: Math.min(pin.at + PIN_SLIDE, Math.max(pin.at, max - PIN_CORNER)) };
}

/** One end of a line as straightening sees it: where it is along its side, and where it could be. */
export interface LevelEnd {
  at: number;
  range: Slide;
  /** Pinned: it keeps its point as far as the other end can come to it. */
  pinned: boolean;
}

/**
 * The level both ends of a line between two facing sides can be drawn at, as near as can be to where
 * they are. On what is drawn at each, while they are only a few pixels out (`NEAR_LEVEL`); where a
 * person's figure does not come down far enough for that, beside the words under it, at whatever
 * level the other end already has. `undefined` when there is none: the line takes its step.
 */
export function sharedLevel(a: LevelEnd, b: LevelEnd): number | undefined {
  const drawn = shared(a.range, b.range);
  if (drawn.low <= drawn.high) {
    if (Math.abs(a.at - b.at) > NEAR_LEVEL) return undefined;
    // The pin on the plain edge of a box holds; one on a figure, whose points are all one place, gives.
    const holds = (end: LevelEnd) => end.pinned && end.range.beside === undefined;
    return clamp(holds(a) === holds(b) ? (a.at + b.at) / 2 : holds(a) ? a.at : b.at, drawn.low, drawn.high);
  }
  if (a.range.beside === undefined && b.range.beside === undefined) return undefined;
  const beside = shared(withWords(a.range), withWords(b.range));
  if (beside.low > beside.high) return undefined;
  return clamp(a.range.beside === undefined ? a.at : b.range.beside === undefined ? b.at : beside.low, beside.low, beside.high);
}

/** One end of a connector as straightening sees it. */
interface HeldEnd {
  rect: Rect;
  side: Side;
  /** Where on its side it is pinned; such an end slides only while the shapes are being moved (`takeOutStep`). */
  pin: number | undefined;
  /** Placed by the plan: it stays. */
  placed: boolean;
}

/**
 * Takes the last small step out of a line between two facing ends: both go to a level they can each
 * be drawn at (`sharedLevel`).
 *
 * Two shapes somebody lined up are level where their connectors meet them only while those points
 * are where they were. Give a drawing better ones (a person's are on the figure now, not on the edge
 * of the box round it) and a line that had always been straight took a step of six pixels, too short
 * even to round its own corners.
 *
 * What this moves is automatic ends. A pinned one is moved by the plan (`endpoints.ts`), which knows
 * what else is on its side; only in the middle of a gesture, when there is no plan of the picture on
 * screen, is it done here (`live`), so a line does not take a step while its shape is dragged and
 * lose it again when the shape is let go.
 */
function takeOutStep(from: { x: number; y: number }, to: { x: number; y: number }, source: HeldEnd, target: HeldEnd, live: boolean): void {
  const axis = isHorizontalSide(source.side) ? 'y' : 'x';
  if (from[axis] === to[axis] || !facing(from, to, source.side)) return;
  const loose = slightSide(source.rect, source.side) || slightSide(target.rect, target.side);
  const endOf = ({ rect, side, pin, placed }: HeldEnd, at: number): LevelEnd => ({
    at,
    pinned: pin !== undefined,
    range: placed || (pin !== undefined && !live) ? { low: at, high: at } : slideRange(rect, side, pin === undefined ? undefined : { at, offset: pin, loose }),
  });
  const level = sharedLevel(endOf(source, from[axis]), endOf(target, to[axis]));
  if (level !== undefined) from[axis] = to[axis] = level;
}

/**
 * `end`, moved along its side to the level of the bend its line comes from, when it is a few pixels
 * off it: a leg somebody drew straight into a shape stays straight, on whatever of the shape is
 * there. The bend is where they put it, so the end is what gives.
 */
function levelWithBend(end: { x: number; y: number }, { rect, side, pin }: HeldEnd, bend: { x: number; y: number } | undefined): void {
  if (!bend) return;
  const axis = isHorizontalSide(side) ? 'y' : 'x';
  if (end[axis] === bend[axis] || !facing(end, bend, side)) return;
  // What is drawn on a glyph moves when its words change, and a pin on it with it: anywhere on it
  // will do. The edge of a box does not, and a pin there keeps its point.
  const range = slideRange(rect, side, pin !== undefined && !drawnSide(rect, side) ? { at: end[axis], offset: pin, loose: false } : undefined);
  const level = sharedLevel({ at: end[axis], range, pinned: false }, { at: bend[axis], range: { low: bend[axis], high: bend[axis] }, pinned: true });
  if (level !== undefined) end[axis] = level;
}

/** An end beside the words under a person starts from the edge of their box: the figure is not at that height. */
function besideWords(end: { x: number; y: number }, rect: Rect, side: Side): void {
  if (!rect.anchorBand?.words || !isHorizontalSide(side) || end.y <= sideReach(rect, side).max + 0.01) return;
  end.x = side === 'left' ? rect.x : rect.x + rect.width;
}

/** `level`, or the nearest place between `low` and `high` with a reply's step free beside it on both sides' drawings. */
function leavingRoom(level: number, low: number, high: number, a: { min: number; max: number }, b: { min: number; max: number }): number {
  const step = RESPONSE_LANE_DELTA * LANE_SPACING;
  const above = Math.max(a.min, b.min) + step, below = Math.min(a.max, b.max) - step;
  if (level >= above || level <= below) return level;
  const down = clamp(above, low, high), up = clamp(below, low, high);
  return Math.abs(down - level) <= Math.abs(up - level) ? down : up;
}

export interface LaneAssignment {
  /** This edge's signed slot within its parallel-edge group; `0` for a lone edge. */
  offset: number;
  /** How many edges share this group — `1` for a lone edge. */
  count: number;
}

const LONE_LANE: LaneAssignment = { offset: 0, count: 1 };
const laneIndexCache = new WeakMap<readonly DraftEdge[], Map<string, LaneAssignment>>();
/** How much further apart a proven-reciprocal pair's lanes sit than an ordinary parallel group's. */
const RECIPROCAL_LANE_WIDEN = 1.6;

/** Groups edges by their unordered (source, target) pair, so A→B and B→A —
 *  the callback case — share a lane group and fan out together. */
function pairKey(edge: DraftEdge): string {
  return edge.source < edge.target ? `${edge.source}|${edge.target}` : `${edge.target}|${edge.source}`;
}

/** The anchor this edge carries on `nodeId`'s end, whichever role that node plays. */
function anchorOn(edge: DraftEdge, nodeId: string): EdgeAnchor | undefined {
  return edge.source === nodeId ? edge.sourceAnchor : edge.targetAnchor;
}

const anchorSignature = (anchor: EdgeAnchor) => `${anchor.side}@${anchor.offset.toFixed(3)}`;

/**
 * Where on each node an edge actually touches, written per *node* rather than
 * per role — so A→B leaving A's right side and B→A arriving on A's right side
 * read as the same touch point on A, which is what makes the callback pair
 * lane-siblings while two connectors that leave A from different sides are not.
 * Only meaningful when both ends are anchored; see `laneIndex`.
 */
function touchKey(edge: DraftEdge, lowId: string, highId: string): string {
  return `${anchorSignature(anchorOn(edge, lowId)!)}|${anchorSignature(anchorOn(edge, highId)!)}`;
}

/**
 * Every edge's parallel-lane slot, indexed once per `edges` array identity
 * and shared by every connector, on screen and in export. A component
 * subscribing through this — e.g. `laneIndex(state.document.edges).get(id)`
 * — should project to a primitive (`.offset`), not the `LaneAssignment`
 * object itself: the whole index rebuilds (fresh objects for every group)
 * whenever any edge anywhere changes, and only a primitive read lets
 * zustand's default equality skip a re-render for edges whose own lane
 * didn't actually move. See `DraftEdgeView.tsx`.
 *
 * Two connectors are lane-siblings only when they would otherwise draw on
 * top of each other. Sharing a node pair is necessary but not sufficient: a
 * saga orchestrator's "reserve" (leaving its bottom) and its later "release"
 * (leaving its left side) to the same service never coincide, and nudging
 * both would only bend two clean routes for nothing — and, worse, disqualify
 * the first from the fan-out spine its siblings share (`edges/bundles.ts`
 * refuses a nudged member). So once every edge of a pair carries anchors at
 * both ends, the pair is partitioned by where each edge touches each node
 * (`touchKey`), and only edges with the same touch points fan out together.
 * The moment any edge of the pair lacks an anchor, the whole pair falls back
 * to one group: an anchorless end is placed by `chooseSides` at render time,
 * so the index can't know whether it would coincide with an anchored sibling,
 * and the safe answer is the nudge it always got.
 *
 * The accepted edge of this rule: two edges that share a hub anchor but land
 * on different far anchors are separate lanes, so they overlap along the stem
 * they genuinely share — the same picture a fan-out spine draws on purpose.
 */
export function laneIndex(edges: readonly DraftEdge[]): Map<string, LaneAssignment> {
  const cached = laneIndexCache.get(edges);
  if (cached) return cached;

  const pairs = new Map<string, DraftEdge[]>();
  for (const edge of edges) {
    const key = pairKey(edge);
    const group = pairs.get(key);
    if (group) group.push(edge);
    else pairs.set(key, [edge]);
  }

  const groups: DraftEdge[][] = [];
  for (const pair of pairs.values()) {
    if (pair.length === 1 || !pair.every((edge) => edge.sourceAnchor && edge.targetAnchor)) {
      groups.push(pair);
      continue;
    }
    const first = pair[0]!;
    const [lowId, highId] = first.source < first.target ? [first.source, first.target] : [first.target, first.source];
    const byTouch = new Map<string, DraftEdge[]>();
    for (const edge of pair) {
      const key = touchKey(edge, lowId, highId);
      const group = byTouch.get(key);
      if (group) group.push(edge);
      else byTouch.set(key, [edge]);
    }
    groups.push(...byTouch.values());
  }

  const index = new Map<string, LaneAssignment>();
  for (const group of groups) {
    if (group.length === 1) {
      index.set(group[0]!.id, LONE_LANE);
      continue;
    }
    // Sorted by id, not creation/array order, so a group's fan-out stays
    // stable even if the edges array is ever reordered upstream.
    const sorted = [...group].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const count = sorted.length;
    // A group that actually runs both ways (the callback case) reads as two independent
    // relationships, not one fan — nudged further apart than an ordinary parallel group so the
    // two directions don't pass for a single kinked line. `labelLaneOffset`/`laneNudge` both scale
    // off this same offset, so widening it here separates the routed lines and their captions alike.
    const reciprocal = sorted.some((edge) => sorted.some((other) => other !== edge && other.source === edge.target && other.target === edge.source));
    const widen = reciprocal ? RECIPROCAL_LANE_WIDEN : 1;
    sorted.forEach((edge, i) => {
      // Centred and symmetric: count=2 -> [-0.5, 0.5], count=3 -> [-1, 0, 1].
      index.set(edge.id, { offset: (i - (count - 1) / 2) * widen, count });
    });
  }

  laneIndexCache.set(edges, index);
  return index;
}

export interface RouteAnchors {
  source?: EdgeAnchor;
  target?: EdgeAnchor;
}

/** An end the plan placed. `levelled`: moved to keep its line straight, a pin off its point or any
 *  end off what is drawn on its side (`placedPoint`). */
export interface SpreadEnd extends EdgeAnchor {
  levelled?: true;
}

/**
 * Which pair of sides a connector actually leaves and arrives on: a persisted
 * anchor wins for whichever end has one, `chooseSides` fills in whichever
 * doesn't.
 *
 * Extracted from `routeBetween` (its only caller until bundling existed) so
 * `edges/bundles.ts` can group edges by the side they *will* be routed on
 * without re-deriving that rule. Two copies of "how a side is resolved" would
 * drift the first time either changed, and a planner that disagreed with the
 * router about a hub's side would bundle edges that then draw somewhere else.
 */
export function resolveSides(
  sourceRect: Rect,
  targetRect: Rect,
  anchors?: RouteAnchors,
): { source: Side; target: Side } {
  return sidesFor(sourceRect, targetRect, anchors);
}

function sidesFor(sourceRect: Rect, targetRect: Rect, anchors?: RouteAnchors): { source: Side; target: Side } {
  // Cheap, and only needed for whichever side has no persisted anchor.
  const fallback = !anchors?.source || !anchors?.target ? chooseSides(sourceRect, targetRect) : null;
  return {
    source: anchors?.source?.side ?? fallback!.source,
    target: anchors?.target?.side ?? fallback!.target,
  };
}

/**
 * A shared visual routing trunk that several independent connectors travel
 * along — the "fan-out"/"fan-in" spine planned by `edges/bundles.ts`.
 *
 * **This is presentation state, not architecture.** A spine is never a node,
 * never persisted, never selectable, and never participates in validation or
 * semantics. Five connectors sharing a spine are still five independent
 * relationships; the spine only decides where their lines happen to run. See
 * `edges/bundles.ts` for the grouping rules and `docs/reference/architecture.md`'s
 * "semantic graph vs. routing graph" note.
 *
 * `trunkGap` is measured from the hub's own rect rather than stored as an
 * absolute coordinate on purpose: the document isn't written during a drag
 * (see `docs/reference/architecture.md`), so an absolute trunk would stay behind while
 * the branches followed the pointer. Hub-relative, every member recomputes the
 * trunk from a rect it already has, and dragging the hub moves the whole
 * bundle rigidly with no re-planning at all.
 */
export interface EdgeSpine {
  /** Stable identity for this spine. Seeds the shared trunk's roughening so
   *  every member wobbles identically and the copies overlay exactly. */
  id: string;
  /** Whether the shared end is this edge's source (fan-out) or target (fan-in). */
  hub: 'source' | 'target';
  /** The hub side every member leaves from / arrives on. */
  hubSide: Side;
  /** Distance from the hub rect's `hubSide` edge out to the trunk. */
  trunkGap: number;
  /** Width of the whole corridor — hub face to the nearest far node's face.
   *  Lets the reply trunk pick a position proportionally rather than sitting a
   *  fixed few pixels off the request trunk; see `responseSpineFor`. */
  corridor: number;
  /** How many connectors share this spine — never fewer than `MIN_SPINE_MEMBERS`. */
  count: number;
  /** Its members say different things: a line at a collapsed Boundary names what it leads to in there. Each
   *  keeps its words on its own branch, which the trunk then leaves the longer part. */
  apart?: true;
}

export interface RouteOptions {
  anchors?: RouteAnchors;
  /**
   * The words the connector carries at its label point: a custom label's real chip bounds, or — with
   * `caption` — a relationship caption's, measured as a chip would be (its text plus the chip's
   * padding). Placement keeps them clear of shapes, bends and the arrowhead. Geometry-only callers
   * leave this out.
   */
  label?: { width: number; height: number; away?: number; caption?: boolean };
  /**
   * The shared trunk this edge travels along, when `edges/bundles.ts` grouped
   * it into one. Absent — by far the common case — routes exactly as it always
   * has. Only ever set for `smoothstep`: a bezier or straight line has no
   * orthogonal run to share.
   */
  spine?: EdgeSpine;
  /**
   * This edge's slot within the group of edges sharing its (unordered) node
   * pair — `0` for a lone edge (by far the common case), otherwise a small
   * signed integer from this module's `laneIndex`. Nudges both endpoints a
   * few pixels along their own side so parallel connectors fan out instead
   * of drawing on top of one another.
   */
  lane?: number;
  /**
   * Other nodes' rects to route around. Excludes the edge's own source and
   * target by convention — the caller builds this list, not `routeBetween`,
   * since "which nodes count as obstacles" (e.g. group boundaries do not) is
   * a document-level judgement, not a geometry one.
   */
  obstacles?: readonly Rect[];
  /**
   * Bends the user placed (`DraftEdge.waypoints`). Present and non-empty, the line runs through
   * them instead of being routed: no detour, no bundle, and a side with no persisted anchor faces
   * the nearest bend rather than the far shape.
   */
  waypoints?: readonly DraftPoint[];
  /**
   * `gesture`: a frame of a drag, resize or reconnect. Its line is drawn the quick way and never
   * checked or searched — the next frame replaces it, and the drop routes it properly.
   */
  mode?: 'gesture';
  /** Whether this line may search for a clear route when the quick one is blocked — `false` once a
   *  diagram's shared search budget is spent (see `edgeRoutes.ts`). Default `true`. */
  fallback?: boolean;
  /** Remaining work when retrying a blocked automatic attachment, shared with the first search. */
  searchLimit?: number;
  /** A line to keep apart from: the request line, when routing its reply. */
  avoid?: readonly { x: number; y: number }[];
  /**
   * A reply line's step out from its request, in lane slots (`responseLaneFor(lane) - lane`). Kept
   * apart from `lane` because a pinned end takes the whole step but only a bounded share of a lane.
   */
  replyStep?: number;
  /** The connector has a reply, drawn beside this line (`alignFacingEnds` leaves it room). */
  answered?: boolean;
  /**
   * Where `endpoints.ts` spread this connector's automatic ends among others on the same sides: a
   * position for each end it placed, not a pin. A spread end is drawn there (plus its reply step) and
   * never straightened here — the plan already straightened it with its neighbours in view. In a
   * gesture, an end keeps its planned side while the shapes still face that way (`SIDE_HYSTERESIS`).
   */
  spread?: { source?: SpreadEnd; target?: SpreadEnd };
  /** Inner runs moved onto their own tracks, clear of other connectors' (`separation.ts`). */
  tracks?: readonly Track[];
  /**
   * Where along the drawn line the words would rather start (`DraftEdge.captionAt`): a share of its
   * length from the source end. Placement then runs as it does for any label point — onto a straight
   * run, off shapes, bends and the arrowhead — so a spot that has become blocked is moved like any.
   */
  captionAt?: number;
  /** Only the line is wanted: nobody asks where its words would go. */
  wordless?: boolean;
}

/**
 * One inner run of a stepped line moved sideways onto its own track: the run from corner `run` to
 * corner `run + 1` of the line's corners (`stepPolyline`), shifted by `delta` across its direction.
 * The runs either side of it stretch or shrink to meet it; the ends never move.
 */
export interface Track {
  run: number;
  delta: number;
}

/** `corners` with each track's run shifted across its direction, or `null` when a track no longer
 *  fits the line (an end run, a slanted one, or one past the end). */
export function shiftRuns(corners: readonly { x: number; y: number }[], tracks: readonly Track[]): { x: number; y: number }[] | null {
  const out = corners.map((p) => ({ ...p }));
  for (const { run, delta } of tracks) {
    // An inner run: never the first or the last, which meet the shapes.
    if (run < 1 || run > out.length - 3) return null;
    const a = out[run]!;
    const b = out[run + 1]!;
    if (Math.abs(a.y - b.y) < 0.5) {
      a.y += delta;
      b.y += delta;
    } else if (Math.abs(a.x - b.x) < 0.5) {
      a.x += delta;
      b.x += delta;
    } else {
      return null;
    }
  }
  return out;
}

/**
 * How far around a connector's two shapes the shapes it is routed around are collected
 * (`obstaclesForEdge`). A search for a clear line stays within it, so it can never pass a shape it
 * was never told about. Wide enough for a wrapped label's full reach too, not just the stroke's corridor.
 */
export const OBSTACLE_REACH = 256;

/**
 * The reply line's bends for a bent request/response connector: reversed, and moved over by the
 * gap between the two lines' lanes — see `responseWaypoints`.
 */
export function responseWaypointsFor(waypoints: readonly DraftPoint[] | undefined, laneOffset: number): DraftPoint[] | undefined {
  if (!waypoints?.length) return undefined;
  return responseWaypoints(waypoints, (responseLaneFor(laneOffset) - laneOffset) * LANE_SPACING);
}

const isHorizontalSide = (side: Side) => side === 'left' || side === 'right';
const isVerticalSide = (side: Side) => side === 'top' || side === 'bottom';

/** Compact and deliberately small — see requirements doc §48 "keep spacing compact". */
const LANE_SPACING = 10;

/**
 * How far a request/response connector's own reply line sits from its
 * request line — reuses the lane fan-out mechanism above (`laneNudge`) that
 * already separates real parallel edges, added on top of this edge's own
 * lane slot rather than a fixed pixel offset, so it still reads correctly
 * when this edge already has parallel siblings. A caller computes the
 * response's lane with `responseLaneFor(laneOffset)` below — see
 * `DraftEdgeView.tsx`/`edges/describe.ts`. `laneIndex` only ever assigns real
 * siblings a (positive or negative) multiple of 0.5, so any delta whose
 * remainder mod 0.5 is non-zero can never land exactly on a real neighbour's
 * lane, regardless of this edge's own offset — 1.8 satisfies that while
 * giving the line (~18px) and its label (~36px) comfortable, "pleasant to the
 * eye" clearance from the request line/label, not merely enough to avoid a
 * smudge. A smaller fractional delta (0.35, then 1.25) technically satisfied
 * the same non-collision invariant but read as too cramped.
 */
export const RESPONSE_LANE_DELTA = 1.8;

/**
 * The response route's own lane slot, given this edge's request-side
 * `laneOffset`. Adds the delta *away from centre* — same side as the
 * request's own offset, just further out — rather than a fixed `+DELTA`
 * regardless of sign: with two real edges between the same node pair (one at
 * a negative `laneIndex` slot, one at a positive one), a sign-blind `+DELTA`
 * can push edge A's response line past centre into edge B's own lane band,
 * interleaving the two pairs (A-request, B-response, A-response, B-request)
 * instead of keeping each connector's own request+response grouped together
 * as one visual unit. `laneOffset === 0` (the common single-edge case) keeps
 * exactly its previous behaviour — treated as the positive side, i.e.
 * `+RESPONSE_LANE_DELTA` — since that case has no sign to preserve.
 */
export function responseLaneFor(laneOffset: number): number {
  return laneOffset + Math.sign(laneOffset || 1) * RESPONSE_LANE_DELTA;
}

/** The signed side of a connector's own response line, or `0` without one: `captionAnchor`'s
 *  `responseAway`. A single connector (`laneOffset === 0`) with a reply still has a side. */
export function responseAwayFor(hasResponse: boolean | undefined, laneOffset: number): number {
  return hasResponse ? Math.sign(responseLaneFor(laneOffset)) : 0;
}

/**
 * The side a connector's label chip takes once its reply line is accounted for: the side facing
 * away from it. `labelSideFor` knows nothing of the reply line, and its default (`right`/`top`)
 * is where a positive `responseLaneFor` lane pushes it on a vertical line — so on a vertical
 * connector the label chip sat over the reply line, the reply chip sat over the request line,
 * and the two collided in the gap between them. With the label facing away, the reply chip
 * lands on the outer side of its own line.
 *
 * With a reply line (`responseAwayFor`) this is the caption's own rule, `labelSideAwayFromResponse`.
 * Without one a chip keeps `labelSideFor`'s side, where a caption always drops under a horizontal
 * line — so the chip can't simply share that function.
 */
export function labelChipSide(side: Side, responseAway: number): Side {
  return responseAway ? labelSideAwayFromResponse(side, responseAway) : side;
}

/**
 * How far the reply trunk sits beyond the request trunk.
 *
 * A constant, not a share of the corridor: this is lane spacing, and lane
 * spacing is something the eye reads at a fixed size regardless of how far
 * apart the nodes happen to be. Tuned by eye against the alternatives — much
 * tighter and the two rails read as one slightly thick line; much wider and
 * the reply trunk stops being a companion rail and starts looking like a
 * second, unrelated trunk stranded in open space, with each request branch
 * visibly cut in half on its way past it.
 */
const RESPONSE_TRUNK_LANE = 44;

/**
 * A bundle's spine as seen by its own reply line.
 *
 * Two things change, and both matter.
 *
 * The hub changes *role*. The reply is routed by calling `routeBetween` with
 * source and target swapped, but the hub node itself does not move — so the
 * fan-out every request shares out of its source is a fan-in every reply
 * shares back into its target. Handing the request's own spine to that second
 * call would point `hub` at the wrong end entirely and collapse every reply
 * onto the destinations.
 *
 * And the reply gets its own trunk, placed *beyond* the request's — between it
 * and the destinations — rather than a few pixels alongside. Beyond, not
 * before: a reply trunk nearer the hub would make every branch cross the
 * request trunk on its way out to it, N crossings instead of the single one
 * the shared return stem already makes. Kept well clear of the request trunk
 * so the two read as a request lane and a return lane rather than one line
 * drawn twice.
 *
 * The request trunk's own position never depends on any of this — a bundle
 * sits in exactly the same place whether or not its members draw reply lines.
 */
export function responseSpineFor(spine: EdgeSpine | undefined): EdgeSpine | undefined {
  if (!spine) return undefined;
  return {
    ...spine,
    id: `${spine.id}${RESPONSE_SEED_SUFFIX}`,
    hub: spine.hub === 'source' ? 'target' : 'source',
    // Never past the far nodes it has to stop short of; `MIN_BRANCH`'s worth
    // of run-in is the same clearance the request branches get.
    trunkGap: Math.min(spine.trunkGap + RESPONSE_TRUNK_LANE, spine.corridor - MIN_SPINE_BRANCH),
  };
}

/**
 * Whether a connector's caption is the one its trunk says for every member, drawn at one place on the stem.
 * One flagged as an unusual pairing keeps its own on its own branch: that is about this relationship, and
 * on the trunk it would be said of its siblings.
 */
export function saidByTrunk(route: Pick<RoutedEdge, 'trunkLabel' | 'wordsApart'>, unusual: boolean): boolean {
  return route.trunkLabel !== undefined && !route.wordsApart && !unusual;
}

/** Mirrors `MIN_BRANCH` in `edges/bundles.ts` — the run-in every branch,
 *  request or reply, keeps clear of the node it lands on. */
const MIN_SPINE_BRANCH = 28;

/**
 * Shifts an anchor point along its own side by `lane` slots, clamped so a
 * node with many parallel siblings still keeps the whole fan-out comfortably
 * inside its own side rather than sprouting past a corner.
 */
function laneNudge(rect: Rect, side: Side, lane: number): { x: number; y: number } {
  if (!lane) return { x: 0, y: 0 };
  const sideLength = sideSpan(rect, side).length;
  const span = Math.sign(lane) * Math.min(Math.abs(lane) * LANE_SPACING, sideLength * 0.35);
  return isHorizontalSide(side) ? { x: 0, y: span } : { x: span, y: 0 };
}

/**
 * Keeps an anchor point on its rect's actual boundary after a lane nudge.
 * `laneNudge` alone only bounds its own span relative to the side's length —
 * it doesn't know where the anchor's own offset already sits, so a nudge
 * added to an offset near one end (say 0.9) can walk the point past the
 * corner. This is the final word: whatever the offset and nudge added up
 * to, the point lands back on the side it's actually meant to be on. A
 * marker's `refX` assumes exactly this — see `render/svg/markers.ts`.
 */
function clampToBoundary(
  point: { x: number; y: number },
  rect: Rect,
  side: Side,
  levelled = false,
): { x: number; y: number } {
  const { min, max } = levelled ? { min: sideReach(rect, side).min, max: Math.max(sideReach(rect, side).max, rect.anchorBand?.words?.max ?? -Infinity) } : sideReach(rect, side);
  return isHorizontalSide(side) ? { x: point.x, y: clamp(point.y, min, max) } : { x: clamp(point.x, min, max), y: point.y };
}

/**
 * A label chip is far taller than the ~10px between two lanes' lines, so
 * riding along with the line's own nudge isn't enough to keep parallel
 * labels from stacking — this is the extra separation applied on top, for
 * whichever axis the lanes actually fan out on. Not clamped to a node's own
 * side, unlike `laneNudge`: a label lives in open canvas space between the
 * nodes, not on either node's boundary.
 *
 * A chip's own height and a hair: 20 held a 9.5-unit label's chip (18.8) and left the 10.5-unit one
 * (20.2) touching its neighbour on the next lane.
 */
const LABEL_LANE_SPACING = 22;

export function labelLaneOffset(sourceSide: Side, targetSide: Side, lane: number): { x: number; y: number } {
  if (!lane) return { x: 0, y: 0 };
  if (isHorizontalSide(sourceSide) && isHorizontalSide(targetSide)) return { x: 0, y: lane * LABEL_LANE_SPACING };
  if (isVerticalSide(sourceSide) && isVerticalSide(targetSide)) return { x: lane * LABEL_LANE_SPACING, y: 0 };
  // A mixed pairing has no single well-defined fan-out axis for labels —
  // the line itself already separates via `laneNudge`, which is enough.
  return { x: 0, y: 0 };
}

/** Captions of parallel connectors face away from the neighbouring lane. A
 * response line takes precedence and already has its own clearance rule. `own` is the side its
 * words were moved to (`RoutedEdge.captionAway`), when they were. */
export function captionAwayForLane(lane: number, responseAway: number, own?: 1 | -1): number {
  return own ?? (responseAway || (lane < 0 ? 1 : lane > 0 ? -1 : 0));
}

const OBSTACLE_MARGIN = 16;
/** How far an obstacle's edge may sit from the direct run and still count as
 *  blocking it — a full node height/width would false-positive on anything
 *  merely nearby; this stays close to the corridor the route would actually take. */
const OBSTACLE_BAND = 10;

export interface Detour {
  /** The horizontal run's midpoint should bend to clear obstacles at this y. */
  detourY?: number;
  /** The vertical run's midpoint should bend to clear obstacles at this x. */
  detourX?: number;
}

/**
 * A single-detour heuristic, not a pathfinder: if the direct run between
 * `from` and `to` would cut straight through another node, picks a y (for a
 * horizontal run) or x (for a vertical one) that clears whichever side of the
 * obstacle is the shorter detour — `routeBetween` then bends the path's
 * middle segment through it. Endpoints never move; only what happens between
 * them does.
 *
 * Only handles the classic "same row/column, something sits directly in
 * between" case the routing brief calls out — a diagonal pairing, or an
 * obstacle outside the direct corridor, is left alone.
 */
export function detourAround(
  from: { x: number; y: number },
  to: { x: number; y: number },
  sourceSide: Side,
  targetSide: Side,
  obstacles: readonly Rect[],
  ends?: DetourEnds,
): Detour | null {
  if (obstacles.length === 0) return null;

  const horizontal = isHorizontalSide(sourceSide) && isHorizontalSide(targetSide);
  const vertical = isVerticalSide(sourceSide) && isVerticalSide(targetSide);
  if (!horizontal && !vertical) return null;
  const min = horizontal ? Math.min(from.x, to.x) : Math.min(from.y, to.y);
  const max = horizontal ? Math.max(from.x, to.x) : Math.max(from.y, to.y);
  const middle = horizontal ? (from.y + to.y) / 2 : (from.x + to.x) / 2;
  const nearby = obstacles.filter((o) => horizontal
    ? o.x < max && o.x + o.width > min
    : o.y < max && o.y + o.height > min);
  const low = (o: Rect) => horizontal ? o.y : o.x;
  const high = (o: Rect) => horizontal ? o.y + o.height : o.x + o.width;
  if (!nearby.some((o) => low(o) < middle + OBSTACLE_BAND && high(o) > middle - OBSTACLE_BAND)) return null;

  // A detour that clears the original corridor can cut through a second shape above it.
  // Try nearby obstacle boundaries in distance order, validating the endpoint legs too. Bound
  // the work on dense diagrams, with the outermost corridors retained as final candidates.
  const coordinates = [...new Set(nearby.flatMap((o) => [low(o) - OBSTACLE_MARGIN, high(o) + OBSTACLE_MARGIN]))];
  coordinates.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle) || a - b);
  const candidates = [...new Set([...coordinates.slice(0, 32), Math.min(...coordinates), Math.max(...coordinates)])];
  candidates.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle) || a - b);
  const clearOf = (coordinate: number) => {
    const detour = horizontal ? { detourY: coordinate } : { detourX: coordinate };
    const corners = detourPoints(from, to, sourceSide, targetSide, detour, ends);
    // Most of the ones tried run straight through a shape, which needs no drawing out to see.
    if (runsThrough(corners, obstacles)) return null;
    const points = flattenPath(roundedStepPath(corners, CORNER));
    return polylineClear(points, obstacles) && !runsAlongBorder(points, obstacles) ? detour : null;
  };
  for (const coordinate of candidates) {
    const clear = clearOf(coordinate);
    if (!clear) continue;
    // A detour a small step from an end's own level would leave that step as a jog, right before the
    // arrowhead (a bent arrow) or right out of the shape. Running at that level instead drops the jog
    // altogether, where the line is clear there too. The arrowhead's level first.
    // Level connectors only: an upright one's ends are spread across a shared side, and moving its
    // run onto the target's line slid a neighbour's end along with it.
    for (const level of [to.y, from.y]) {
      if (!horizontal || Math.abs(coordinate - level) <= 0.5 || Math.abs(coordinate - level) >= DETOUR_LEVEL_SNAP) continue;
      const levelled = clearOf(level);
      if (levelled) return levelled;
    }
    return clear;
  }

  return null;
}

/** How far a stepped line's corners are rounded, where its runs are long enough. */
const CORNER = 10;
/** Past what a line may graze a shape by (`segmentEnters`). */
const WELL_IN = 5;

/** Whether a stepped line with these corners runs well into a shape, short of where they are rounded:
 *  never true of a line `polylineClear` lets by as it is drawn. */
function runsThrough(corners: readonly { x: number; y: number }[], shapes: readonly Rect[]): boolean {
  for (let i = 1; i < corners.length; i += 1) {
    const a = corners[i - 1]!;
    const b = corners[i]!;
    const left = Math.min(a.x, b.x);
    const right = Math.max(a.x, b.x);
    const top = Math.min(a.y, b.y);
    const bottom = Math.max(a.y, b.y);
    const [alongX, alongY] = top === bottom ? [CORNER, 0] : [0, CORNER];
    if (right - left < alongX * 2 || bottom - top < alongY * 2) continue;
    for (const { x, y, width, height } of shapes) {
      if (left + alongX < x + width - WELL_IN && right - alongX > x + WELL_IN && top + alongY < y + height - WELL_IN && bottom - alongY > y + WELL_IN) return true;
    }
  }
  return false;
}

/**
 * A hand-built rounded orthogonal path through explicit waypoints, for the
 * one case React Flow's own `getSmoothStepPath` can't produce: a genuine
 * detour when source and target already share a y (or x) — its point
 * generation never introduces a middle segment for an already-aligned pair,
 * so there is no bend to steer via its `centerX`/`centerY` params.
 *
 * The corner-rounding technique (a short straight run into a quadratic curve
 * before each turn) matches `getSmoothStepPath`'s own, so a detoured
 * connector reads as the same routing style, not a different one.
 */
export function roundedStepPath(points: readonly { x: number; y: number }[], radius: number): string {
  let d = `M${points[0]!.x} ${points[0]!.y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    d += stepCorner(points[i - 1]!, points[i]!, points[i + 1]!, radius);
  }
  const last = points[points.length - 1]!;
  return `${d}L${last.x} ${last.y}`;
}

function stepCorner(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
  size: number,
): string {
  const bendSize = Math.min(Math.hypot(a.x - b.x, a.y - b.y) / 2, Math.hypot(b.x - c.x, b.y - c.y) / 2, size);
  const { x, y } = b;
  if ((a.x === x && x === c.x) || (a.y === y && y === c.y)) return `L${x} ${y}`;
  // Level by its longer reach, not by exact equality: a run a fraction of a pixel aslant is still a
  // level run, and read as a plumb one it drew a corner-sized spike.
  if (Math.abs(a.y - y) < Math.abs(a.x - x)) {
    const xDir = a.x < c.x ? -1 : 1;
    const yDir = a.y < c.y ? 1 : -1;
    return `L${x + bendSize * xDir} ${y}Q${x} ${y} ${x} ${y + bendSize * yDir}`;
  }
  const xDir = a.x < c.x ? 1 : -1;
  const yDir = a.y < c.y ? -1 : 1;
  return `L${x} ${y + bendSize * yDir}Q${x} ${y} ${x + bendSize * xDir} ${y}`;
}

/** A detour this close to its target's level runs at that level, with no jog before the arrowhead. */
const DETOUR_LEVEL_SNAP = 24;

/** How far a detoured path travels straight out from an endpoint before its
 *  first turn — matches `getSmoothStepPath`'s own default `offset`. */
const DETOUR_LEG = 20;

const sideDirX = (side: Side) => (side === 'right' ? 1 : side === 'left' ? -1 : 0);
const sideDirY = (side: Side) => (side === 'bottom' ? 1 : side === 'top' ? -1 : 0);

/** The shapes a detour's two ends sit on, when known: their words decide how far a leg runs out. */
export interface DetourEnds {
  source?: Rect;
  target?: Rect;
}

/**
 * How far a detour's end runs out of a left or right side before it turns to `towards` (a y): the
 * usual leg, or on past the shape's box when the turn would run down through the words under its
 * glyph (`wordsOf`). The leg used to be fixed, so a Gateway's line that had to pass under the shape
 * beside it turned 20 px out of the glyph, inside its own description: blocked once those words were
 * kept clear, and then searched round the long way, along under that neighbour's caption.
 */
function detourLeg(rect: Rect | undefined, side: Side, at: { x: number; y: number }, towards: number): number {
  const words = rect && isHorizontalSide(side) ? wordsOf(rect) : undefined;
  if (!rect || !words || towards <= words.y) return DETOUR_LEG;
  const edge = side === 'right' ? rect.x + rect.width : rect.x;
  return Math.max(DETOUR_LEG, Math.abs(edge - at.x) + DETOUR_LEG);
}

/** Where the legs of a detour out of and back into one side turn: both at the outer one's level when
 *  they are nearly level already, which used to leave a step of a unit or two in the middle of it. */
function oneTurn(source: number, target: number, sourceSide: Side, targetSide: Side): [number, number] {
  if (sourceSide !== targetSide || Math.abs(source - target) >= DETOUR_LEG) return [source, target];
  const outer = sourceSide === 'bottom' || sourceSide === 'right' ? Math.max(source, target) : Math.min(source, target);
  return [outer, outer];
}

function detourPoints(
  from: { x: number; y: number },
  to: { x: number; y: number },
  sourceSide: Side,
  targetSide: Side,
  detour: Detour,
  ends?: DetourEnds,
): { x: number; y: number }[] {
  if (detour.detourY !== undefined) {
    const y = detour.detourY;
    let x1 = from.x + detourLeg(ends?.source, sourceSide, from, y) * sideDirX(sourceSide);
    let x2 = to.x + detourLeg(ends?.target, targetSide, to, y) * sideDirX(targetSide);
    // Two legs run out past each other only where the shapes stand too close for that: the plain
    // legs, and the words left to the check that follows.
    const plain1 = from.x + DETOUR_LEG * sideDirX(sourceSide);
    const plain2 = to.x + DETOUR_LEG * sideDirX(targetSide);
    if (Math.sign(x2 - x1) !== Math.sign(plain2 - plain1)) [x1, x2] = [plain1, plain2];
    [x1, x2] = oneTurn(x1, x2, sourceSide, targetSide);
    return [from, { x: x1, y: from.y }, { x: x1, y }, { x: x2, y }, { x: x2, y: to.y }, to];
  }
  const [y1, y2] = oneTurn(from.y + DETOUR_LEG * sideDirY(sourceSide), to.y + DETOUR_LEG * sideDirY(targetSide), sourceSide, targetSide);
  const x = detour.detourX!;
  return [from, { x: from.x, y: y1 }, { x, y: y1 }, { x, y: y2 }, { x: to.x, y: y2 }, to];
}

/** Builds the detour waypoints and the resulting path/label position. */
function buildDetourPath(
  from: { x: number; y: number },
  to: { x: number; y: number },
  sourceSide: Side,
  targetSide: Side,
  detour: Detour,
  blockers?: readonly Rect[],
  ends?: DetourEnds,
): { d: string; labelX: number; labelY: number } {
  const points = detourPoints(from, to, sourceSide, targetSide, detour, ends);
  // Each end leaves and arrives on a fixed leg, so a detour that steps only a little beside an end
  // turned right into its arrowhead. Relaxed when the shapes to keep clear of are known.
  const relaxed = blockers ? relaxEndJogs(points, blockers) : points;
  const a = relaxed[2]!;
  const b = relaxed[3]!;
  return { d: roundedStepPath(relaxed, CORNER), labelX: (a.x + b.x) / 2, labelY: (a.y + b.y) / 2 };
}

/**
 * Where a spine's trunk actually runs right now, given the hub's *current*
 * rect. Recomputed per render rather than stored, which is what lets a bundle
 * track a hub being dragged without the planner running at all — see
 * `EdgeSpine.trunkGap`.
 */
export function trunkCoordinate(hubRect: Rect, spine: EdgeSpine): number {
  switch (spine.hubSide) {
    case 'right':
      return hubRect.x + hubRect.width + spine.trunkGap;
    case 'left':
      return hubRect.x - spine.trunkGap;
    case 'bottom':
      return hubRect.y + hubRect.height + spine.trunkGap;
    case 'top':
      return hubRect.y - spine.trunkGap;
  }
}

/** Drops points a previous one already sits on, so an aligned member (its far
 *  anchor level with the hub's) collapses its two trunk turns into one instead
 *  of handing `roundedStepPath` a zero-length segment to round. */
function dedupePoints(points: readonly { x: number; y: number }[]): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - point.x) < 0.01 && Math.abs(last.y - point.y) < 0.01) continue;
    out.push(point);
  }
  return out;
}

/**
 * The two-corner orthogonal path a bundled connector takes: out of the hub to
 * the shared trunk, along the trunk to this member's own tap-off point, then
 * straight into its far anchor.
 *
 *     from ──────┐ trunk
 *                ├──────► to        (this member)
 *                ├──────► …         (a sibling, sharing everything left of its own tap)
 *
 * The tap-off point is simply the far anchor's own cross-axis coordinate, so
 * the branch is always a single straight run and members never cross each
 * other inside the bundle — that ordering is free rather than solved for.
 * Built through the same `roundedStepPath` a detour uses, so a bundled
 * connector's corners read as the same routing style as every other one.
 */
function buildSpinePath(
  from: { x: number; y: number },
  to: { x: number; y: number },
  spine: EdgeSpine,
  trunk: number,
): {
  d: string;
  labelX: number;
  labelY: number;
  branchStart?: { x: number; y: number };
  trunkLabel: { x: number; y: number };
  trunkLabelSide: Side;
  trunkLabelRoom?: number;
} {
  // A hub side of left/right puts the trunk on a vertical line at x = `trunk`;
  // top/bottom puts it on a horizontal one at y = `trunk`.
  const verticalTrunk = isHorizontalSide(spine.hubSide);
  const enter = verticalTrunk ? { x: trunk, y: from.y } : { x: from.x, y: trunk };
  const leave = verticalTrunk ? { x: trunk, y: to.y } : { x: to.x, y: trunk };

  // Fan-out shares the run *into* the trunk and diverges after it; fan-in is
  // the mirror image — each member has its own run up to the trunk and shares
  // everything from there into the hub.
  const fanOut = spine.hub === 'source';
  const stemFrom = fanOut ? from : leave;
  const stemTo = fanOut ? enter : to;
  // A branch reaching past the nearest far node — through a layer of other shapes, to a node
  // further on — keeps its label in the corridor the trunk stands in, level with its siblings',
  // rather than at its own middle, out among the shapes it passes.
  const outward = spine.hubSide === 'right' || spine.hubSide === 'bottom' ? 1 : -1;
  const corridorEnd = trunk - outward * spine.trunkGap + outward * spine.corridor;
  const inCorridor = (p: { x: number; y: number }) => {
    const along = verticalTrunk ? p.x : p.y;
    if ((along - corridorEnd) * outward <= 0) return p;
    return verticalTrunk ? { x: corridorEnd, y: p.y } : { x: p.x, y: corridorEnd };
  };
  const branchFrom = fanOut ? leave : inCorridor(from);
  const branchTo = fanOut ? inCorridor(to) : enter;

  return {
    d: roundedStepPath(dedupePoints([from, enter, leave, to]), 10),
    // The member's own branch midpoint — never the whole path's midpoint,
    // which would sit on the shared trunk and stack every member's label,
    // attachment chips and condition text on one point.
    labelX: (branchFrom.x + branchTo.x) / 2,
    labelY: (branchFrom.y + branchTo.y) / 2,
    // Only a fan-out needs this: fan-in members each have their own source
    // anchor already, so anything placed from `source` is distinct anyway.
    branchStart: fanOut ? leave : undefined,
    trunkLabel: { x: (stemFrom.x + stemTo.x) / 2, y: (stemFrom.y + stemTo.y) / 2 },
    // A horizontal stem takes its caption above; a vertical one takes it
    // beside. Same defaults `labelSideFor` picks for those orientations, just
    // decided once for the whole bundle.
    trunkLabelSide: verticalTrunk ? 'top' : 'right',
    // A caption centred on a level stem has the stem's own length to itself, less what keeps it off
    // the far end: the trunk's corner out of a fan-out's hub, the arrowhead into a fan-in's. Beside an upright stem it
    // spreads sideways, away from the line, and has no such limit.
    ...(verticalTrunk ? { trunkLabelRoom: Math.max(0, Math.abs(stemTo.x - stemFrom.x) - (fanOut ? LABEL_BEND_CLEARANCE : LABEL_ARROW_CLEARANCE)) } : {}),
  };
}

/**
 * Which side of the line a label chip should sit on, so it never straddles the stroke. Kept
 * deliberately simple and deterministic — no obstacle scan beyond the two endpoints' own nodes,
 * no solver — per the same "smart but not clever" preference `chooseSides` already follows.
 *
 * Orientation comes from the side pairing (both vertical -> left/right candidates, both
 * horizontal -> top/bottom candidates); a mixed pairing falls back to comparing the endpoints'
 * own delta, since `chooseSides` never itself returns a mixed pair — only two independently
 * persisted anchors can produce one. The default candidate (`right` / `top`) flips to its
 * opposite only if it would land inside the source or target node's own rect — both already at
 * hand here, so no new obstacle lookup is needed.
 */
export function labelSideFor(
  sourceRect: Rect,
  targetRect: Rect,
  sourceSide: Side,
  targetSide: Side,
  point: { x: number; y: number },
): Side {
  const vertical = isVerticalSide(sourceSide) && isVerticalSide(targetSide);
  const horizontal = isHorizontalSide(sourceSide) && isHorizontalSide(targetSide);
  const preferVertical = vertical || (!horizontal && Math.abs(targetRect.x - sourceRect.x) < Math.abs(targetRect.y - sourceRect.y));

  const insideRect = (shape: Rect, x: number, y: number) =>
    bodiesOf(shape).some((rect) => x > rect.x && x < rect.x + rect.width && y > rect.y && y < rect.y + rect.height);

  if (preferVertical) {
    const rightPoint = { x: point.x + LABEL_LINE_GAP, y: point.y };
    const collides = insideRect(sourceRect, rightPoint.x, rightPoint.y) || insideRect(targetRect, rightPoint.x, rightPoint.y);
    return collides ? 'left' : 'right';
  }
  const topPoint = { x: point.x, y: point.y - LABEL_LINE_GAP };
  const collides = insideRect(sourceRect, topPoint.x, topPoint.y) || insideRect(targetRect, topPoint.x, topPoint.y);
  return collides ? 'bottom' : 'top';
}

/** What of one of its own two shapes a connector's words could lie over: the box from where its
 *  drawing starts (a glyph stands a little below its box's top), or as much of it as is drawn for a
 *  person, whose connectors begin inside it (`figureParts`). */
export function bodiesOf(rect: Rect): readonly Rect[] {
  const parts = figureParts(rect, rect.anchorBand);
  if (parts) return parts;
  const top = rect.anchorBand?.glyphTop;
  return top === undefined || top <= rect.y ? [rect] : [{ x: rect.x, y: top, width: rect.width, height: rect.y + rect.height - top }];
}

/** How close to a bend (or to the arrowhead at either end) a label point may sit before it is
 *  slid along its segment — a chip half over a corner reads as belonging to neither run. */
export const LABEL_BEND_CLEARANCE = 14;

/** A straight stretch shorter than this is a kink, not somewhere to read a caption: the label moves
 *  to the connector's longest straight stretch instead. */
export const LABEL_MIN_RUN = 48;
/** The width a label beside an upright run is checked for on each side: the narrowest any label or
 *  caption is laid out to (`MIN_FIT_WIDTH` in `labelLayout.ts`). */
const LABEL_SIDE_REACH = 56;
/** The tallest jog a short hop may have and still carry its words over its middle as one line. */
const LABEL_HOP_JOG = 28;
/** Half the height of the band beside an upright run that a shape must stand in to be in a label's way. */
const LABEL_SIDE_BAND = 10;

/** The arrowhead's own length, kept clear at the target end of a run on top of the bend clearance,
 *  so a caption never sits over the head. */
export const LABEL_ARROW_CLEARANCE = 14;
/** Half the arrowhead's width across its line — `CONNECTOR_STYLE.arrowWidth` (10) halved, restated
 *  here because the style module imports this one. */
export const LABEL_ARROW_HALF_WIDTH = 5;
/** How close a connector's words may come to one of its own bends, or to a line leaving there. */
export const LABEL_CORNER_GAP = 4;

/** A maximal straight stretch of a flattened path: consecutive corner-to-corner segments running the
 *  same way. `from`/`to` are vertex indices. */
export interface StraightRun {
  from: number;
  to: number;
  length: number;
}

export function straightRuns(vertices: readonly PathVertex[]): StraightRun[] {
  const runs: StraightRun[] = [];
  for (let i = 0; i < vertices.length - 1; i += 1) {
    const a = vertices[i]!;
    const b = vertices[i + 1]!;
    if (!a.corner || !b.corner) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) continue;
    const previous = runs[runs.length - 1];
    if (previous && previous.to === i) {
      const start = vertices[previous.from]!;
      const ux = (a.x - start.x) / previous.length;
      const uy = (a.y - start.y) / previous.length;
      // Same direction, and no sideways step: one stretch, however many vertices it was drawn with.
      if (Math.abs(ux * (b.y - a.y) - uy * (b.x - a.x)) < 0.01 && ux * (b.x - a.x) + uy * (b.y - a.y) > 0) {
        previous.to = i + 1;
        previous.length += length;
        continue;
      }
    }
    runs.push({ from: i, to: i + 1, length });
  }
  return runs;
}

export interface PathVertex {
  x: number;
  y: number;
  /** A real vertex of the path (`M`/`L` endpoints) rather than a sample taken along a curve. */
  corner: boolean;
}

/**
 * Flattens a path `d` into a polyline. Every path routing produces — React Flow's straight /
 * bezier / smoothstep helpers and this module's own `roundedStepPath` — uses absolute `M`, `L`,
 * `Q` and `C` only (with mixed space/comma separators), so this reads exactly those; anything
 * else yields no vertices and the caller keeps its fallback. Curves are sampled at a few `t`
 * values (never marked as corners) so the nearest-segment search sees their true direction.
 */
export function flattenPath(d: string): PathVertex[] {
  const tokens = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g);
  if (!tokens) return [];
  const out: PathVertex[] = [];
  const push = (x: number, y: number, corner: boolean) => {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - x) < 0.01 && Math.abs(last.y - y) < 0.01) {
      last.corner = last.corner || corner;
      return;
    }
    out.push({ x, y, corner });
  };
  let i = 0;
  let command = '';
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const token = tokens[i]!;
    if (/[A-Za-z]/.test(token)) {
      command = token.toUpperCase();
      if (!'MLQC'.includes(command)) return [];
      i += 1;
      continue;
    }
    const from = out[out.length - 1];
    switch (command) {
      case 'M':
      case 'L': {
        push(num(), num(), true);
        break;
      }
      case 'Q': {
        const cx = num();
        const cy = num();
        const x = num();
        const y = num();
        if (from) {
          for (const t of [0.25, 0.5, 0.75]) {
            const mt = 1 - t;
            push(mt * mt * from.x + 2 * mt * t * cx + t * t * x, mt * mt * from.y + 2 * mt * t * cy + t * t * y, false);
          }
        }
        push(x, y, true);
        break;
      }
      case 'C': {
        const c1x = num();
        const c1y = num();
        const c2x = num();
        const c2y = num();
        const x = num();
        const y = num();
        if (from) {
          for (let k = 1; k <= 7; k += 1) {
            const t = k / 8;
            const mt = 1 - t;
            push(
              mt * mt * mt * from.x + 3 * mt * mt * t * c1x + 3 * mt * t * t * c2x + t * t * t * x,
              mt * mt * mt * from.y + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t * t * t * y,
              false,
            );
          }
        }
        push(x, y, true);
        break;
      }
      default:
        return [];
    }
    if (Number.isNaN(out[out.length - 1]?.x)) return [];
  }
  return out;
}

/**
 * Where a connector's label chip goes, decided from the path itself rather than from which
 * sides the connector leaves and lands on.
 *
 * The routing helpers hand back a label point somewhere along the path — for a stepped fan
 * (bottom → top with a horizontal run between) that point lies on the *horizontal* middle
 * segment, and a chip offset "beside" a vertical connector would slide along that run and
 * sit on the line, struck through. So: find the segment the point actually lies on, place
 * the chip perpendicular to *that* segment (above a horizontal run, beside a vertical one),
 * flip to the opposite side only if the chip would land inside the source or target node,
 * and keep the point clear of the run's ends — a bend, or the arrowhead — by sliding it toward
 * the middle of its segment.
 *
 * A point that lands on a kink — a straight stretch shorter than `LABEL_MIN_RUN`, or the curve of a
 * rounded corner — moves to the middle of the connector's longest straight stretch instead (the
 * arrowhead's own length counted against a stretch that ends in it), so a caption reads along the
 * line rather than hanging off a jog or over the head.
 *
 * `room` is how wide a caption laid along a horizontal stretch may be before it reaches a shape at
 * either end of the line (or the arrowhead): an interior bend is no limit, since the caption sits
 * beside the line, not on it. Absent when neither end of its stretch is an end of the line.
 *
 * A near-diagonal segment (a bezier's centre) has no natural "beside", so the `fallback` side —
 * `labelSideFor`'s pairing-based choice — keeps deciding there.
 */
export function placeLabel(
  d: string,
  point: { x: number; y: number },
  sourceRect: Rect,
  targetRect: Rect,
  fallback: Side,
  words?: RouteOptions['label'],
): { x: number; y: number; side: Side; room?: number } {
  const chip = words !== undefined && !words.caption;
  const vertices = flattenPath(d);
  if (vertices.length < 2) return { ...point, side: fallback };

  // Nearest segment by clamped projection.
  let best = 0;
  let bestDistance = Infinity;
  let bestT = 0;
  for (let i = 0; i < vertices.length - 1; i += 1) {
    const a = vertices[i]!;
    const b = vertices[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq === 0 ? 0 : clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq, 0, 1);
    const px = a.x + dx * t;
    const py = a.y + dy * t;
    const distance = (point.x - px) ** 2 + (point.y - py) ** 2;
    if (distance < bestDistance - 1e-6) {
      bestDistance = distance;
      best = i;
      bestT = t;
    }
  }
  const last = vertices.length - 1;
  const runs = straightRuns(vertices);
  const own = runs.find((run) => run.from <= best && best + 1 <= run.to);
  // What a stretch offers a caption: its length, less the arrowhead's when it ends in one.
  const usable = (run: StraightRun) => run.length - (run.to === last ? LABEL_ARROW_CLEARANCE : 0);
  const level = (run: StraightRun) => Math.abs(vertices[run.to]!.y - vertices[run.from]!.y) < 0.5;
  const longestOf = (list: StraightRun[]) => {
    let longest: StraightRun | undefined;
    for (const run of list) if (run.length >= LABEL_MIN_RUN && (!longest || usable(run) > usable(longest) + 0.01)) longest = run;
    return longest;
  };
  // On a kink, or a corner's curve, of a line that has somewhere better: the middle of its longest
  // level stretch, where a caption reads along the line. A caption beside an upright stretch spreads
  // sideways into its neighbours' (a fan's siblings), so one only takes it from a curve.
  const kinked = !own || own.length < LABEL_MIN_RUN;
  const moveTo = kinked ? longestOf(runs.filter(level)) ?? (own ? undefined : longestOf(runs)) : undefined;

  /** How much is clear on one side of a point beside an upright run, before the line's own two shapes. */
  const clearBeside = (at: { x: number; y: number }, direction: 1 | -1): number => {
    const from = at.x + direction * LABEL_LINE_GAP;
    let clear = Infinity;
    for (const rect of [...bodiesOf(sourceRect), ...bodiesOf(targetRect)]) {
      if (rect.y >= at.y + LABEL_SIDE_BAND - 1 || rect.y + rect.height <= at.y - LABEL_SIDE_BAND + 1) continue;
      if (direction > 0 ? rect.x + rect.width <= from : rect.x >= from) continue;
      clear = Math.min(clear, Math.max(0, direction > 0 ? rect.x - from : from - (rect.x + rect.width)));
    }
    return clear;
  };

  // A short hop between two shapes a little off level: out, a small jog, in. Neither level half is
  // long enough to carry words, so they used to stay beside the jog, where the next shape is one
  // short half away and everything past the first letters ran under it. This is what a Queue and
  // the Worker suggested beside it draw, since a queue's tube sits above its box's middle. The hop
  // as a whole has the room: the words go over its middle, clear of both halves, a chip above the
  // upper one and a caption (which hangs below its line) under the lower one.
  if (kinked && !moveTo) {
    const start = vertices[0]!;
    const end = vertices[last]!;
    const out = runs.find((candidate) => candidate.from === 0);
    const back = runs.find((candidate) => candidate.to === last);
    const span = Math.abs(end.x - start.x) - LABEL_ARROW_CLEARANCE;
    // A taller step has room beside it for short words, and only for those.
    const fits = (step: number) => step <= LABEL_HOP_JOG || (words !== undefined && words.width > Math.max(clearBeside(point, 1), clearBeside(point, -1)));
    if (out && back && out !== back && level(out) && level(back) && span >= LABEL_MIN_RUN && fits(Math.abs(end.y - start.y))) {
      return {
        x: start.x + (Math.sign(end.x - start.x) * span) / 2,
        y: chip ? Math.min(start.y, end.y) : Math.max(start.y, end.y),
        side: chip ? 'top' : 'bottom',
        room: span,
      };
    }
  }

  // The stretch the label sits on: the one it moves to, else its own segment (sliding within the
  // segment, not the whole stretch, is what keeps neighbouring captions where they were planned).
  // A straight line is drawn in two halves, and its words stand in the first: that is above where its
  // neighbours in a fan turn off. Beside an upright line, a half too short to hold them has them lie
  // on the shape at its end, so there they take the middle of the line.
  const whole = moveTo ?? (own && own.from === 0 && own.to === last && !level(own) && own.length < 4 * LABEL_SIDE_BAND - 4 ? own : undefined);
  const run = whole ?? own;
  const a = whole ? vertices[whole.from]! : vertices[best]!;
  const b = whole ? vertices[whole.to]! : vertices[best + 1]!;
  const endsInHead = whole ? whole.to === last : best + 1 === last;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return { ...point, side: fallback };

  let along: number;
  if (whole) {
    const high = length - LABEL_BEND_CLEARANCE - (endsInHead ? LABEL_ARROW_CLEARANCE : 0);
    along = high >= LABEL_BEND_CLEARANCE ? (LABEL_BEND_CLEARANCE + high) / 2 : length / 2;
  } else {
    // Slide away from the segment's ends — a bend, or the arrowhead (with room for the head itself);
    // only on a straight run between two real corners: a curve sample is neither.
    along = bestT * length;
    if (a.corner && b.corner) {
      const high = length - LABEL_BEND_CLEARANCE - (endsInHead ? LABEL_ARROW_CLEARANCE : 0);
      along = high >= LABEL_BEND_CLEARANCE ? clamp(along, LABEL_BEND_CLEARANCE, high) : length / 2;
    }
  }
  const besides = run && clearOfWords(vertices, run, sourceRect, targetRect, chip);
  const x = besides ? besides.x : a.x + (dx / length) * along;
  const y = a.y + (dy / length) * along;
  const room = besides ? besides.room : run ? captionRoom(vertices, run, { x, y }) : undefined;

  const nearDiagonal = Math.abs(Math.abs(dx) - Math.abs(dy)) < 0.3 * length;
  const horizontalRun = nearDiagonal ? isVerticalSide(fallback) : Math.abs(dx) > Math.abs(dy);

  const insideRect = (shape: Rect, px: number, py: number) =>
    bodiesOf(shape).some((rect) => px > rect.x && px < rect.x + rect.width && py > rect.y && py < rect.y + rect.height);

  if (besides) return { x, y, side: 'top', room: besides.room };
  if (horizontalRun) {
    const above = { x, y: y - LABEL_LINE_GAP };
    const collides = insideRect(sourceRect, above.x, above.y) || insideRect(targetRect, above.x, above.y);
    return { x, y, side: collides ? 'bottom' : 'top', ...(room !== undefined ? { room } : {}) };
  }
  // Beside an upright run the words spread sideways, toward whichever of the line's own two shapes
  // stands level with them. A single point eight pixels out only noticed a shape the label began
  // inside: one a little further over was run into by everything after the first letters. So each
  // side is measured for the clear width it offers. The right is kept when it has room, the left
  // taken when only it does, and when neither has, the roomier side is used and the width it
  // leaves is reported as `room`, which lays the text out to fit or leaves a caption out.
  const right = clearBeside({ x, y }, 1);
  if (right >= LABEL_SIDE_REACH) return { x, y, side: 'right' };
  const left = clearBeside({ x, y }, -1);
  if (left >= LABEL_SIDE_REACH) return { x, y, side: 'left' };
  return { x, y, side: right >= left ? 'right' : 'left', room: Math.max(right, left) };
}

/** What a one-line label or caption takes above or below its line, its gap to it included. */
const LABEL_LINE_DEPTH = 26;

/**
 * The middle of what a level stretch offers a connector's own words, and how much that is, when it
 * starts or ends beside the words under a person (`AnchorBand.words`). A person is met at the figure,
 * so the line begins over one end of their name and a caption set at its middle was set on that name.
 * `undefined` when it does not, or has nothing left beyond them.
 *
 * A caption hangs below its line and a label stands above it, so for most people only a caption is
 * level with the words at all.
 */
function clearOfWords(vertices: readonly PathVertex[], run: StraightRun, sourceRect: Rect, targetRect: Rect, above: boolean): { x: number; room: number } | undefined {
  const a = vertices[run.from]!;
  const b = vertices[run.to]!;
  if (Math.abs(b.y - a.y) > 0.5) return undefined;
  const right = b.x > a.x;
  const top = above ? a.y - LABEL_LINE_DEPTH : a.y, bottom = above ? a.y : a.y + LABEL_LINE_DEPTH;
  /** Where the words of the shape at one end stop, on the side the line is on. */
  const edgeOf = (rect: Rect, onRight: boolean): number | undefined => {
    const words = rect.anchorBand?.words;
    if (!words || words.max <= top || words.min >= bottom) return undefined;
    return rect.x + rect.width / 2 + (onRight ? 1 : -1) * (words.half + LABEL_CORNER_GAP);
  };
  const last = run.to === vertices.length - 1;
  const head = last ? LABEL_ARROW_CLEARANCE : 0;
  let from = Math.min(a.x, b.x) + (right ? 0 : head), to = Math.max(a.x, b.x) - (right ? head : 0);
  const was = to - from;
  if (run.from === 0) {
    const edge = edgeOf(sourceRect, right);
    if (edge !== undefined) { if (right) from = Math.max(from, edge); else to = Math.min(to, edge); }
  }
  if (last) {
    const edge = edgeOf(targetRect, !right);
    if (edge !== undefined) { if (right) to = Math.min(to, edge); else from = Math.max(from, edge); }
  }
  return to - from < was - 0.01 && to > from ? { x: (from + to) / 2, room: to - from } : undefined;
}

/** How wide a caption centred at `at` on a level stretch may be before it reaches the line's own
 *  ends — the shapes it joins, and the arrowhead. Undefined for a stretch that is not level or does
 *  not reach either end (a caption beside an interior run may overhang its bends). */
export function captionRoom(vertices: readonly PathVertex[], run: StraightRun, at: { x: number; y: number }): number | undefined {
  const a = vertices[run.from]!;
  const b = vertices[run.to]!;
  if (Math.abs(b.y - a.y) > 0.5) return undefined;
  let half = Infinity;
  if (run.from === 0) half = Math.abs(at.x - a.x);
  if (run.to === vertices.length - 1) half = Math.min(half, Math.abs(b.x - at.x) - LABEL_ARROW_CLEARANCE);
  return half === Infinity ? undefined : Math.max(0, 2 * half);
}

const OPPOSITE_LABEL_SIDE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/** Project onto a straight run parallel to the request's label run. Ignore short endpoint stubs
 *  and sampled corners: choosing the nearest bend can switch legs while the path barely moves. */
function pairedResponsePoint(request: Pick<RoutedEdge, 'labelX' | 'labelY' | 'labelSide'>, response: RoutedEdge): { x: number; y: number } | undefined {
  const vertices = flattenedRoute(response.d);
  const horizontal = isVerticalSide(request.labelSide);
  let best: { x: number; y: number } | undefined;
  let bestDistance = Infinity;
  for (let i = 1; i < vertices.length; i += 1) {
    const a = vertices[i - 1]!;
    const b = vertices[i]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!a.corner || !b.corner || length === 0) continue;
    if ((i === 1 || i === vertices.length - 1) && length <= DETOUR_LEG) continue;
    const nearDiagonal = Math.abs(Math.abs(dx) - Math.abs(dy)) < 0.3 * length;
    if (!nearDiagonal && (Math.abs(dx) > Math.abs(dy)) !== horizontal) continue;
    const projected = ((request.labelX - a.x) * dx + (request.labelY - a.y) * dy) / length;
    const along = length >= LABEL_BEND_CLEARANCE * 2
      ? clamp(projected, LABEL_BEND_CLEARANCE, length - LABEL_BEND_CLEARANCE)
      : length / 2;
    const x = a.x + (dx / length) * along;
    const y = a.y + (dy / length) * along;
    const distance = (x - request.labelX) ** 2 + (y - request.labelY) ** 2;
    if (distance < bestDistance - 1e-6) {
      best = { x, y };
      bestDistance = distance;
    }
  }
  return best;
}

/** Which side of the request's label run the actual reply occupies, after routing and separation. */
export function responseAwayAt(request: Pick<RoutedEdge, 'labelX' | 'labelY' | 'labelSide'>, response: RoutedEdge | null | undefined, lane = 0): number {
  if (!response) return 0;
  const at = pairedResponsePoint(request, response);
  if (!at) return responseAwayFor(true, lane);
  const delta = isVerticalSide(request.labelSide) ? at.y - request.labelY : at.x - request.labelX;
  return Math.abs(delta) > 0.01 ? Math.sign(delta) : responseAwayFor(true, lane);
}

/**
 * Keep a reply's words paired with the request's, on the reply path itself. Independently picking
 * the two routes' longest runs lets a one-pixel move switch only the reply to another leg of an L.
 * Forcing the request's label side there then puts its words along that leg, through the arrow.
 *
 * Project onto the reply's matching straight run, clear of bends and short endpoint stubs. A
 * curve already has a stable label point, and a bundle labels its private branch, so keep those
 * points. In every case the chip uses its own run's orientation and faces away from the request.
 */
export function responseLabelAnchor(
  request: RoutedEdge,
  response: RoutedEdge,
  sourceRect: Rect,
  targetRect: Rect,
  lane = 0,
): { x: number; y: number; side: Side } {
  const paired = response.trunkLabel ? undefined : pairedResponsePoint(request, response);
  const at = paired
    ? { ...paired, side: request.labelSide }
    : { x: response.labelX, y: response.labelY, side: response.labelSide };
  const horizontal = isVerticalSide(at.side);
  const delta = horizontal ? at.y - request.labelY : at.x - request.labelX;
  const requestSide = labelChipSide(request.labelSide, responseAwayAt(request, response, lane));
  let side = at.side;
  if (Math.abs(delta) > 0.01) {
    side = horizontal ? (delta > 0 ? 'bottom' : 'top') : (delta > 0 ? 'right' : 'left');
  } else if (isVerticalSide(requestSide) === horizontal) {
    side = OPPOSITE_LABEL_SIDE[requestSide];
  }

  // A nearby endpoint can overhang the chosen side. Keep the same node clearance as placeLabel.
  const blocked = (candidate: Side) => {
    const x = at.x + (candidate === 'right' ? LABEL_LINE_GAP : candidate === 'left' ? -LABEL_LINE_GAP : 0);
    const y = at.y + (candidate === 'bottom' ? LABEL_LINE_GAP : candidate === 'top' ? -LABEL_LINE_GAP : 0);
    return [sourceRect, targetRect].some((rect) => x > rect.x && x < rect.x + rect.width && y > rect.y && y < rect.y + rect.height);
  };
  if (blocked(side) && !blocked(OPPOSITE_LABEL_SIDE[side])) side = OPPOSITE_LABEL_SIDE[side];
  return { x: at.x, y: at.y, side };
}

/** The box a connector's words occupy at `point`: a chip on its chosen side, its text
 *  `LABEL_LINE_GAP` from the line (`labelChipRect` in `describe.ts`), or a caption on the side
 *  `labelSideAwayFromResponse` gives it, measured the same way. */
function wordsBox(point: { x: number; y: number; side: Side }, width: number, height: number, away: number, caption: boolean): Rect {
  const side = caption ? labelSideAwayFromResponse(point.side, away) : labelChipSide(point.side, away);
  const { x, y } = point;
  const left = side === 'right' ? x + LABEL_LINE_GAP - LABEL_PADDING_X : side === 'left' ? x - LABEL_LINE_GAP + LABEL_PADDING_X - width : x - width / 2;
  const top = side === 'bottom' ? y + LABEL_LINE_GAP - LABEL_PADDING_Y : side === 'top' ? y - LABEL_LINE_GAP + LABEL_PADDING_Y - height : y - height / 2;
  return { x: left, y: top, width, height };
}

/** The box a line's arrowhead covers at its last vertex: its length back along the last stretch,
 *  its width across. */
export function arrowheadBox(vertices: readonly { x: number; y: number }[]): Rect | null {
  const tip = vertices[vertices.length - 1];
  if (!tip) return null;
  for (let i = vertices.length - 2; i >= 0; i -= 1) {
    const from = vertices[i]!;
    const length = Math.hypot(tip.x - from.x, tip.y - from.y);
    if (length < 1e-6) continue;
    const ux = (tip.x - from.x) / length;
    const uy = (tip.y - from.y) / length;
    const bx = tip.x - ux * LABEL_ARROW_CLEARANCE;
    const by = tip.y - uy * LABEL_ARROW_CLEARANCE;
    const px = Math.abs(uy) * LABEL_ARROW_HALF_WIDTH;
    const py = Math.abs(ux) * LABEL_ARROW_HALF_WIDTH;
    const left = Math.min(tip.x, bx) - px;
    const top = Math.min(tip.y, by) - py;
    return { x: left, y: top, width: Math.max(tip.x, bx) + px - left, height: Math.max(tip.y, by) + py - top };
  }
  return null;
}

/** Does segment `a`→`b` pass through the inside of `box`? (Liang–Barsky.) */
export function segmentCrossesBox(a: { x: number; y: number }, b: { x: number; y: number }, box: Rect): boolean {
  if (box.width <= 0 || box.height <= 0) return false;
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const clip = (p: number, q: number) => {
    if (p === 0) return q > 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return clip(-dx, a.x - box.x) && clip(dx, box.x + box.width - a.x) && clip(-dy, a.y - box.y) && clip(dy, box.y + box.height - a.y) && t1 - t0 > 1e-6;
}

/**
 * Whether words in `box`, at a point on `vertices`' segment `own`, stay off their own line: clear of
 * its arrowhead, and not reached by the line anywhere but the stretch they sit beside — a corner that
 * turns toward them, or the run after it, would strike through the text.
 */
export function wordsClearOfLine(box: Rect, vertices: readonly PathVertex[], own: number, head: Rect | null): boolean {
  if (head && box.x < head.x + head.width && head.x < box.x + box.width && box.y < head.y + head.height && head.y < box.y + box.height) return false;
  const near = { x: box.x - LABEL_CORNER_GAP, y: box.y - LABEL_CORNER_GAP, width: box.width + LABEL_CORNER_GAP * 2, height: box.height + LABEL_CORNER_GAP * 2 };
  // The stretch the words sit beside, however many vertices it was drawn with.
  const a0 = vertices[own]!;
  const a1 = vertices[own + 1]!;
  const collinear = (k: number) => {
    const p = vertices[k]!;
    const q = vertices[k + 1]!;
    return Math.abs((a1.x - a0.x) * (q.y - p.y) - (a1.y - a0.y) * (q.x - p.x)) < 0.01
      && Math.abs((a1.x - a0.x) * (p.y - a0.y) - (a1.y - a0.y) * (p.x - a0.x)) < 0.01;
  };
  for (let k = 0; k < vertices.length - 1; k += 1) {
    if (k === own || collinear(k)) continue;
    if (segmentCrossesBox(vertices[k]!, vertices[k + 1]!, near)) return false;
  }
  return true;
}

/** The segment of `vertices` nearest `point`. */
export function segmentAt(vertices: readonly PathVertex[], point: { x: number; y: number }): number {
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < vertices.length - 1; i += 1) {
    const a = vertices[i]!;
    const b = vertices[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq === 0 ? 0 : clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq, 0, 1);
    const distance = (point.x - (a.x + dx * t)) ** 2 + (point.y - (a.y + dy * t)) ** 2;
    if (distance < bestDistance - 1e-6) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
}

/** Whether the line, after the stretch ending at vertex `end`, next heads left. */
function turnsLeft(vertices: readonly PathVertex[], end: number): boolean {
  const from = vertices[end]!;
  for (let k = end + 1; k < vertices.length; k += 1) {
    const dx = vertices[k]!.x - from.x;
    if (Math.abs(dx) > 0.5) return dx < 0;
  }
  return false;
}

/** How many flattened paths `flattenedRoute` keeps: a crowded view's routes, several times over. */
const FLATTENED_LIMIT = 2048;
const flattened = new Map<string, readonly PathVertex[]>();

/**
 * `flattenPath`, kept for paths seen before. Placing words clear of their own line flattens every
 * labelled route, and an agent's anchor repair routes the same candidates over and over — parsing
 * the same `d` each time made a crowded layout a tenth slower. Strings in, plain points out: nothing
 * of the routing that made the path is held. Readers must not change what they get.
 */
export function flattenedRoute(d: string): readonly PathVertex[] {
  let vertices = flattened.get(d);
  if (!vertices) {
    if (flattened.size >= FLATTENED_LIMIT) flattened.clear();
    vertices = flattenPath(d);
    flattened.set(d, vertices);
  }
  return vertices;
}

function clearLabel(
  d: string,
  initial: { x: number; y: number; side: Side },
  size: NonNullable<RouteOptions['label']>,
  sourceRect: Rect,
  targetRect: Rect,
  obstacles: readonly Rect[],
  lane: number,
  sourceSide: Side,
  targetSide: Side,
  room: number | undefined,
  others: readonly (readonly PathVertex[])[] = [],
): { x: number; y: number; side: Side; room?: number } {
  const nudge = labelLaneOffset(sourceSide, targetSide, lane);
  const ends = [...bodiesOf(sourceRect), ...bodiesOf(targetRect)];
  const occupied = [...ends, ...obstacles];
  const vertices = flattenedRoute(d);
  const head = arrowheadBox(vertices);
  const away = size.away ?? 0;
  const caption = size.caption === true;
  const boxAt = (point: { x: number; y: number; side: Side }, width = size.width) =>
    wordsBox({ x: point.x + nudge.x, y: point.y + nudge.y, side: point.side }, width, size.height, away, caption);
  const clearOfShapes = (box: Rect, nodes: readonly Rect[], gap = 2) =>
    nodes.every((o) => box.x + box.width + gap <= o.x || box.x - gap >= o.x + o.width || box.y + box.height + gap <= o.y || box.y - gap >= o.y + o.height);
  // Off its own line too: the line's bends and arrowhead are measured from the point the words sit
  // at, on the segment they sit beside — not the lane-nudged one, which moves the words, not the line.
  const clearOfLine = (point: { x: number; y: number; side: Side }, box: Rect) =>
    (vertices.length < 2 || wordsClearOfLine(box, vertices, segmentAt(vertices, point), head))
    && others.every((line) => line.every((p, k) => k === 0 || !segmentCrossesBox(line[k - 1]!, p, box)));
  const clear = (point: { x: number; y: number; side: Side }, nodes: readonly Rect[] = occupied) => {
    const box = boxAt(point);
    return clearOfShapes(box, nodes) && clearOfLine(point, box);
  };
  // Keep established endpoint placement unless a shape actually covers the label. The line's own two
  // shapes count only where the chip is drawn at the size measured here: beside an upright run, or
  // along an interior one. A chip on a level run that reaches a shape is laid out to that run's room
  // (`labelRoom`) and wraps to fit, so `size`, its unfitted width, would call a label that fits a
  // collision. Leaving the two shapes out everywhere let a label beside the last upright run of a
  // branch lie across the corner of the shape the branch turns into. Its own line is judged at the
  // width it is laid out to for the same reason.
  const fittedWidth = room === undefined ? size.width : Math.min(size.width, Math.max(room, 0) + (caption ? 0 : LABEL_PADDING_X * 2));
  // Its own two shapes it may touch: on a short upright hop the words stand right under the shape it
  // leaves, above where that shape's other lines turn off, and a hair's breadth is no reason to move.
  const initialClearOfShapes = clearOfShapes(boxAt(initial), obstacles) && (room !== undefined || clearOfShapes(boxAt(initial), ends, -1));
  if (initialClearOfShapes && clearOfLine(initial, boxAt(initial, fittedWidth))) return initial;
  const opposite: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
  const flipped = { ...initial, side: opposite[initial.side] };
  if (clear(flipped)) return flipped;
  const candidates: { x: number; y: number; side: Side }[] = [];
  for (let i = 1; i < vertices.length; i += 1) {
    const a = vertices[i - 1]!;
    const b = vertices[i]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < LABEL_BEND_CLEARANCE * 2) continue;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    // Beside an upright run, the side the line turns toward next comes first: the words sit in the
    // crook of its elbow, and two connectors fanning out of one shape the opposite ways put theirs on
    // opposite sides instead of both on the right, into each other.
    const side: Side = horizontal ? 'top' : turnsLeft(vertices, i) ? 'left' : 'right';
    // Bounded samples keep crowded diagrams predictable; never place the anchor on a bend.
    for (const fraction of [0.5, 0.25, 0.75, 0.125, 0.875]) {
      const t = clamp(fraction, LABEL_BEND_CLEARANCE / length, 1 - LABEL_BEND_CLEARANCE / length);
      const point = { x: a.x + dx * t, y: a.y + dy * t, side };
      candidates.push(point, { ...point, side: opposite[side] });
    }
  }
  // A short hop with a jog in it has no stretch long enough to sample, yet a chip often fits over
  // the hop as a whole: above or below a mostly level one, beside a mostly upright one.
  if (vertices.length >= 2) {
    const first = vertices[0]!;
    const last = vertices[vertices.length - 1]!;
    const side: Side = Math.abs(last.x - first.x) >= Math.abs(last.y - first.y) ? 'top' : 'right';
    const middle = { ...polylineMidpoint(vertices), side };
    candidates.push(middle, { ...middle, side: opposite[side] });
  }
  candidates.sort((a, b) => Math.hypot(a.x - initial.x, a.y - initial.y) - Math.hypot(b.x - initial.x, b.y - initial.y));
  const anywhere = candidates.find((point) => clear(point));
  if (anywhere) return anywhere;
  // Nowhere is clear of both shapes and its own line. A place clear of shapes alone still beats a
  // shape over the words (the rule this kept before it knew the line); and nowhere clear of
  // anything: stay put, as a label over its own shape always has.
  if (initialClearOfShapes) return initial;
  if (clearOfShapes(boxAt(flipped), occupied)) return flipped;
  const offLine = candidates.find((point) => clearOfShapes(boxAt(point), occupied));
  if (offLine) return offLine;
  // Nowhere at all, on one line. Beside an upright run it can take more than one: laid out to what is
  // clear there, a long label stands next to a name it used to be drawn across.
  if (room === undefined && isHorizontalSide(initial.side)) {
    const clearTo = (side: Side) => {
      const { x, y } = { x: initial.x + nudge.x, y: initial.y + nudge.y };
      const from = side === 'right' ? x + LABEL_LINE_GAP : x - LABEL_LINE_GAP;
      let width = Infinity;
      for (const o of occupied) {
        if (o.y >= y + size.height || o.y + o.height <= y - size.height) continue;
        if (side === 'right' ? o.x + o.width <= from : o.x >= from) continue;
        width = Math.min(width, side === 'right' ? o.x - from : from - (o.x + o.width));
      }
      return width;
    };
    const wide = [initial.side, opposite[initial.side]].map((side) => ({ side, room: clearTo(side) })).sort((a, b) => b.room - a.room)[0]!;
    if (wide.room >= LABEL_SIDE_REACH && wide.room < Infinity) return { ...initial, side: wide.side, room: wide.room };
  }
  return initial;
}

/**
 * Routes between two node rectangles, honouring a persisted anchor for
 * whichever endpoint has one and falling back to `chooseSides`'s nearest-side
 * heuristic for whichever doesn't. An anchor represents the user's explicit
 * choice of where a connector starts or lands — see `EdgeAnchor` in
 * `document/types.ts` — so once set, it is never overridden here; only an
 * explicit reconnect changes it.
 */
export function routeBetween(
  sourceRect: Rect,
  targetRect: Rect,
  routing: EdgeRouting,
  options?: RouteOptions,
): RoutedEdge {
  const inside = routeInside(sourceRect, targetRect, routing, options);
  if (inside) return inside;
  const initial = withTracks(drawBetween(sourceRect, targetRect, routing, resolveEnds(sourceRect, targetRect, routing, options), options), routing, options);
  const route = clearAutomaticEntry(initial, sourceRect, targetRect, routing, options);
  return placedClear(atPreferredCaption(route, sourceRect, targetRect, options), sourceRect, targetRect, options);
}

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/** Whether boundary `outer` holds `inner`: its middle is in it, as for what a boundary takes in. */
function isWithin(outer: Rect, inner: Rect): boolean {
  if (!outer.open || inner.width > outer.width || inner.height > outer.height) return false;
  const { x, y } = centerOf(inner);
  return x > outer.x && x < outer.x + outer.width && y > outer.y && y < outer.y + outer.height;
}

/** Less room than this before a boundary's edge, and there is none for an arrow. */
const ARROW_ROOM = 12;

/** The edge of a boundary nearest something in it, of those with room for an arrow before them. Its
 *  top is as far again as its title row is deep: a line there would run through the title. */
function nearestEdge(outer: Rect, inner: Rect): Side {
  const away: [Side, number][] = [
    ['right', outer.x + outer.width - inner.x - inner.width],
    ['left', inner.x - outer.x],
    ['bottom', outer.y + outer.height - inner.y - inner.height],
    ['top', inner.y - outer.y + BOUNDARY_HEADER_BAND],
  ];
  const clear = away.filter(([, distance]) => distance >= ARROW_ROOM);
  return (clear.length ? clear : away).reduce((best, next) => (next[1] < best[1] ? next : best))[0];
}

/** One edge of a boundary, as a shape of no depth. */
function edgeOf(rect: Rect, side: Side): Rect {
  return isHorizontalSide(side)
    ? { x: side === 'left' ? rect.x : rect.x + rect.width, y: rect.y, width: 0, height: rect.height }
    : { x: rect.x, y: side === 'top' ? rect.y : rect.y + rect.height, width: rect.width, height: 0 };
}

/**
 * A connector between a boundary and something it holds, or `undefined` for any other. It runs from
 * the shape straight to the boundary's nearest edge and meets it from inside. Routed as two shapes side
 * by side are, it left by whichever side faced the boundary's middle, ran through the shape, out of the
 * boundary and back to it from outside.
 *
 * The router is given the edge it meets instead of the boundary, facing the shape.
 */
function routeInside(sourceRect: Rect, targetRect: Rect, routing: EdgeRouting, options: RouteOptions | undefined): RoutedEdge | undefined {
  const outer = isWithin(targetRect, sourceRect) ? 'target' : isWithin(sourceRect, targetRect) ? 'source' : undefined;
  if (!outer) return undefined;
  const [boundary, inner, end] = outer === 'target' ? [targetRect, sourceRect, 'source' as const] : [sourceRect, targetRect, 'target' as const];
  const pin = options?.anchors?.[outer];
  const own = options?.anchors?.[end];
  const bends = options?.waypoints;
  const bend = bends?.length ? bends[outer === 'target' ? bends.length - 1 : 0] : undefined;
  const side = pin?.side ?? (bend ? nearestEdge(boundary, { ...bend, width: 0, height: 0 }) : own?.side ?? nearestEdge(boundary, inner));
  const edge = edgeOf(boundary, side);
  // Level with where the line leaves the shape, so it is one straight line whichever way it goes.
  const leaves = own?.side ?? side;
  const step = laneNudge(inner, leaves, own ? 0 : options?.lane ?? 0);
  const at = anchorPoint(inner, leaves, own?.offset);
  const span = sideSpan(edge, OPPOSITE[side]);
  const level = bend ?? { x: at.x + step.x, y: at.y + step.y };
  const offset = pin?.offset ?? (span.length ? clamp(((isHorizontalSide(side) ? level.y : level.x) - span.start) / span.length, 0, 1) : 0.5);
  const anchors = { ...options?.anchors, [outer]: { side: OPPOSITE[side], offset } };
  const given = { ...options, anchors, spine: undefined };
  const route = outer === 'target' ? routeBetween(sourceRect, edge, routing, given) : routeBetween(edge, targetRect, routing, given);
  return { ...route, [outer]: { ...route[outer], side, inward: true } };
}

/** `route` with its label point started where `captionAt` asks, when it asks — placed by the same
 *  `placeLabel` every label point goes through, then cleared like any other (`placedClear`). A
 *  gesture's frames keep the router's own point: they are redrawn on the next frame anyway. */
function atPreferredCaption(route: RoutedEdge, sourceRect: Rect, targetRect: Rect, options: RouteOptions | undefined): RoutedEdge {
  const t = options?.captionAt;
  if (t === undefined || options?.mode === 'gesture') return route;
  const point = pointAtFraction(flattenPath(route.d), t);
  const label = placeLabel(route.d, point, sourceRect, targetRect, labelSideFor(sourceRect, targetRect, route.source.side, route.target.side, point), options?.label);
  const { labelRoom: _measuredElsewhere, ...rest } = route;
  return { ...rest, labelX: label.x, labelY: label.y, labelSide: label.side, ...(label.room !== undefined ? { labelRoom: label.room } : {}) };
}

/** `route` with its words moved clear of shapes, its own line and any of `others` (lines that must
 *  not run through them), when they are not already. */
function placedClear(route: RoutedEdge, sourceRect: Rect, targetRect: Rect, options: RouteOptions | undefined, others: readonly string[] = []): RoutedEdge {
  if (!options?.label) return route;
  const label = clearLabel(route.d, { x: route.labelX, y: route.labelY, side: route.labelSide }, options.label,
    sourceRect, targetRect, options.obstacles ?? [], options.lane ?? 0, route.source.side, route.target.side, route.labelRoom,
    others.map(flattenedRoute));
  if (label.x === route.labelX && label.y === route.labelY) return { ...route, labelSide: label.side, ...(label.room !== undefined ? { labelRoom: label.room } : {}) };
  // Moved clear of a shape: the room measured at the old point no longer applies.
  const { labelRoom: _stale, ...moved } = route;
  return { ...moved, labelX: label.x, labelY: label.y, labelSide: label.side };
}

/**
 * A request's words, kept off its own reply line. The request is placed before its reply is routed,
 * and a reply that turns back across the request's last run (out of the target, round, and home)
 * drew its leg straight through the request's words. Placed again with the reply in view; a request
 * the reply leaves clear is returned as it was.
 */
export function clearOfReply(request: RoutedEdge, reply: RoutedEdge, sourceRect: Rect, targetRect: Rect, options: RouteOptions | undefined): RoutedEdge {
  if (!options?.label) return request;
  // Which side the reply actually runs on, now that it is routed — what both renderers place the
  // words away from (`responseAwayAt`), not the guess made before it existed.
  const lane = options.lane ?? 0;
  const responseAway = responseAwayAt(request, reply, lane);
  const away = options.label.caption ? captionAwayForLane(lane, responseAway) : responseAway;
  return placedClear(request, sourceRect, targetRect, { ...options, label: { ...options.label, away } }, [reply.d]);
}

/** A shape immediately beside an automatic end can block its approach stub even though another
 * point on the same facing side is clear. Try the nearest obstacle boundaries and usable side
 * limits before declaring it blocked. Pins, shared slots, manual bends and trunks stay authored;
 * all retries share the original line's search budget. Already-clear routes are never revisited. */
function clearAutomaticEntry(route: RoutedEdge, source: Rect, target: Rect, routing: EdgeRouting, options: RouteOptions | undefined): RoutedEdge {
  if (route.status !== 'blocked' || routing !== 'smoothstep' || options?.mode === 'gesture' || options?.fallback === false || options?.spine || options?.waypoints?.length || options?.tracks?.length || options?.replyStep) return route;
  const obstacles = options?.obstacles ?? [];
  const blockers = [...obstacles, ...ownBlockers(source), ...ownBlockers(target)];
  let best = route, cost = Infinity, work = route.work;
  let exhausted = false;
  for (const end of ['target', 'source'] as const) {
    if (options?.anchors?.[end] || options?.spread?.[end]) continue;
    const rect = end === 'source' ? source : target;
    const original = route[end];
    const side = original.side;
    const axis = isHorizontalSide(side) ? 'y' : 'x';
    const span = sideSpan(rect, side);
    const { low, high } = levelRange(rect, side);
    if (low >= high || !span.length) continue;
    const coordinates = [...new Set([low, high, ...obstacles.flatMap(o => [o[axis] - OBSTACLE_MARGIN, o[axis] + (axis === 'x' ? o.width : o.height) + OBSTACLE_MARGIN])])]
      .filter(at => at >= low && at <= high && Math.abs(at - original[axis]) > 0.5)
      .sort((a, b) => Math.abs(a - original[axis]) - Math.abs(b - original[axis]) || a - b)
      .slice(0, 4);
    for (const at of coordinates) {
      if (work >= MAX_POPS) break;
      const point = anchorPoint(rect, side, (at - span.start) / span.length);
      const normal = INWARD[side];
      if (!polylineClear([point, { x: point.x - normal.x * DETOUR_LEG, y: point.y - normal.y * DETOUR_LEG }], blockers)) continue;
      const candidate = drawBetween(source, target, routing, {
        from: end === 'source' ? point : route.source,
        to: end === 'target' ? point : route.target,
        sourceSide: route.source.side, targetSide: route.target.side,
      }, { ...options, searchLimit: MAX_POPS - work });
      work += candidate.work;
      exhausted ||= candidate.status === 'budget';
      if (candidate.status !== 'clear') continue;
      const points = stepPolyline(candidate.d);
      const length = points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y), 0);
      const score = length + Math.max(0, points.length - 2) * 24;
      if (score < cost) { best = candidate; cost = score; }
    }
  }
  return best === route && work === route.work ? route : { ...best, work, status: best === route && exhausted ? 'budget' : best.status };
}

/**
 * Whether a connector's pins point the right way: neither faces away from the other shape so that
 * its quick line runs straight back through one of the two shapes it joins (drawn right-to-left,
 * then the target dragged to the other side on the same row: out of A's right side, back through A
 * and on through B).
 *
 * The router keeps a pin regardless — it searches round the shapes instead, or says the line is
 * blocked (see `resolveEnds`). Until pins became strict this decided which ends the router quietly
 * swapped to the nearest side; now it only judges.
 */
function pinsFace(sourceRect: Rect, targetRect: Rect, anchors: RouteAnchors, routing: EdgeRouting): boolean {
  const sourceFaces = faces(sourceRect, anchors.source?.side, centreOf(targetRect));
  const targetFaces = faces(targetRect, anchors.target?.side, centreOf(sourceRect));
  // Both ends point at each other (or have no anchor): the common case, and never a through-route.
  if (sourceFaces && targetFaces) return true;
  // Judged on the quick line only: whether a pin faces the wrong way is a question about the pin, not
  // one the pathfinder should answer by going the long way round.
  return !runsThroughEnds(routeWith(sourceRect, targetRect, routing, { anchors, mode: 'gesture' }).d, sourceRect, targetRect);
}

/**
 * Whether a connector's pins can be drawn the quick way without cutting back through its own shapes
 * (see `pinsFace`). Anything that *chooses* anchors — the agent's layout — should only choose ones
 * this holds for: a pin that faces away is kept as given and drawn the long way round.
 */
export function anchorsHold(edge: DraftEdge, nodes: Map<string, DraftNode>): boolean {
  const source = nodes.get(edge.source);
  const target = nodes.get(edge.target);
  if (!source || !target || (!edge.sourceAnchor && !edge.targetAnchor)) return true;
  return pinsFace(rectOf(source), rectOf(target), { source: edge.sourceAnchor, target: edge.targetAnchor }, edge.routing);
}

const centreOf = (rect: Rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });

/** Whether a side (absent: no anchor, so no opinion) looks towards `point`. */
function faces(rect: Rect, side: Side | undefined, point: { x: number; y: number }): boolean {
  switch (side) {
    case undefined:
      return true;
    case 'right':
      return point.x > rect.x + rect.width;
    case 'left':
      return point.x < rect.x;
    case 'top':
      return point.y < rect.y;
    case 'bottom':
      return point.y > rect.y + rect.height;
  }
}

/** Whether any run of the path passes through the inside of either rect — not merely along or out
 *  of its edge (a few pixels in, to leave where the path starts and ends out of it). */
export function runsThroughEnds(d: string, a: Rect, b: Rect): boolean {
  const points = flattenPath(d);
  for (let i = 1; i < points.length; i += 1) {
    if (segmentEnters(points[i - 1]!, points[i]!, a) || segmentEnters(points[i - 1]!, points[i]!, b)) return true;
  }
  return false;
}

/**
 * Where a connector's two ends are drawn: the side each leaves or lands on and the exact point on it,
 * lane slot and straightening included. Everything after this — the line between them — only draws.
 */
export interface ConnectorEnds {
  from: { x: number; y: number };
  to: { x: number; y: number };
  sourceSide: Side;
  targetSide: Side;
}

/**
 * The ends a connector is drawn between.
 *
 * **The pin contract.** A stored anchor is a pin: the person (or the agent) chose that side and that
 * point. A pinned end keeps its side whatever happens to the shapes, and is drawn at its anchor
 * point — moved only by its own reply line's fixed step, a little (never past ⅜ of the gap to the
 * next handle) when several connectors pin the very same point, or to take a step of a few pixels
 * out of a line that would otherwise be straight: not at all on the edge of a box, by up to
 * `PIN_SLIDE` on a glyph or a tube, and along what there is where only a little is drawn on that
 * side (`slideRange`). Nothing else moves it: not lanes, not repair. An end with no anchor is
 * automatic: it faces the other shape, takes its lane and straightens onto the line it obviously
 * meant.
 */
export function resolveEnds(
  sourceRect: Rect,
  targetRect: Rect,
  _routing: EdgeRouting,
  options?: Pick<RouteOptions, 'anchors' | 'waypoints' | 'lane' | 'replyStep' | 'answered' | 'spread' | 'mode' | 'obstacles'>,
): ConnectorEnds {
  return endsFor(sourceRect, targetRect, options);
}

/** How much clearer, in pixels of gap, another side must be before a gesture's automatic end leaves
 *  the side it was planned on — so an end dragged near the diagonal doesn't flicker between two. */
const SIDE_HYSTERESIS = 12;

/** The spread positions a frame may still use: in a gesture, a planned side is kept only while it
 *  faces the other shape and the side the shapes now favour isn't clearer by `SIDE_HYSTERESIS`. */
function usableSpread(sourceRect: Rect, targetRect: Rect, options: Pick<RouteOptions, 'spread' | 'mode' | 'anchors'> | undefined): RouteOptions['spread'] {
  const spread = options?.spread;
  if (!spread?.source && !spread?.target) return undefined;
  const live = chooseSides(sourceRect, targetRect);
  const a = centerOf(sourceRect);
  const b = centerOf(targetRect);
  const gapX = Math.abs(b.x - a.x) - (sourceRect.width + targetRect.width) / 2;
  const gapY = Math.abs(b.y - a.y) - (sourceRect.height + targetRect.height) / 2;
  const keeps = (planned: SpreadEnd | undefined, side: Side, rect: Rect, other: Rect) => {
    if (!planned) return undefined;
    if (planned.side === side) return planned;
    if (options?.mode !== 'gesture') return planned;
    return faces(rect, planned.side, centreOf(other)) && Math.abs(gapX - gapY) <= SIDE_HYSTERESIS ? planned : undefined;
  };
  // A pinned end takes a spread position only on its own side, within its share of a shared point —
  // or as far as its line had to come to be straight, until its shape is being moved: that was for
  // where the two of them stood.
  const sharing = (pin: EdgeAnchor, planned: SpreadEnd | undefined) =>
    planned && planned.side === pin.side && (planned.levelled ? options?.mode !== 'gesture' : Math.abs(planned.offset - pin.offset) <= PIN_SPREAD + 1e-9) ? planned : undefined;
  const source = options?.anchors?.source ? sharing(options.anchors.source, spread.source) : keeps(spread.source, live.source, sourceRect, targetRect);
  const target = options?.anchors?.target ? sharing(options.anchors.target, spread.target) : keeps(spread.target, live.target, targetRect, sourceRect);
  return source || target ? { source, target } : undefined;
}

/** How far, in lane slots, connectors pinned to one point may spread: ⅜ of the gap between two
 *  handles (a quarter of the side), so a pinned end never drifts towards a neighbouring handle. */
const PIN_SPREAD = 0.375 * 0.25;

function endsFor(
  sourceRect: Rect,
  targetRect: Rect,
  options: Pick<RouteOptions, 'anchors' | 'waypoints' | 'lane' | 'replyStep' | 'answered' | 'spread' | 'mode' | 'avoid' | 'spine' | 'obstacles'> | undefined,
): ConnectorEnds {
  const anchors = options?.anchors;
  const waypoints = options?.waypoints?.length ? options.waypoints : undefined;
  const lane = options?.lane ?? 0;
  const replyStep = options?.replyStep ?? 0;
  const answered = options?.answered === true;
  const spread = waypoints ? undefined : usableSpread(sourceRect, targetRect, options);
  const { source: sourceSide, target: targetSide } = waypoints
    ? bentSides(sourceRect, targetRect, waypoints, anchors)
    : sidesFor(sourceRect, targetRect, { source: anchors?.source ?? spread?.source, target: anchors?.target ?? spread?.target });
  const sourcePinned = anchors?.source !== undefined;
  const targetPinned = anchors?.target !== undefined;
  // A spread end is placed by the plan — an automatic one anywhere on its side, a pin within its
  // share of a shared point: no lane of its own, and never straightened here.
  const sourcePlaced = spread?.source !== undefined;
  const targetPlaced = spread?.target !== undefined;

  const sourcePoint = spread?.source ? placedPoint(sourceRect, sourceSide, spread.source) : anchorPoint(sourceRect, sourceSide, anchors?.source?.offset);
  const targetPoint = spread?.target ? placedPoint(targetRect, targetSide, spread.target) : anchorPoint(targetRect, targetSide, anchors?.target?.offset);
  // Nor has a pin: it is where it was put, however many connectors run between the same two shapes.
  // Those pinned to one point are spread by the plan (`sharePins`), and only those.
  const sourceNudge = laneNudge(sourceRect, sourceSide, (sourcePlaced || sourcePinned ? 0 : lane) + replyStep);
  const targetNudge = laneNudge(targetRect, targetSide, (targetPlaced || targetPinned ? 0 : lane) + replyStep);
  const from = clampToBoundary(
    { x: sourcePoint.x + sourceNudge.x, y: sourcePoint.y + sourceNudge.y },
    sourceRect,
    sourceSide,
    spread?.source?.levelled,
  );
  const to = clampToBoundary(
    { x: targetPoint.x + targetNudge.x, y: targetPoint.y + targetNudge.y },
    targetRect,
    targetSide,
    spread?.target?.levelled,
  );
  // Two endpoints meant to be level (or plumb) but a sub-pixel apart — a tube band's centre at
  // `.75` against a box centre on the integer grid — would otherwise get a stepped path with an
  // invisible 0.25px jog and two hairline bends near the target. Snapping the target along its own
  // side keeps it on the boundary and draws the one straight line the composition intended.
  // Shapes only roughly in line get the same treatment, within `NEAR_LEVEL` (`levelEnds`). Two pinned
  // ends keep their points here; a step of a few pixels between them is taken out where their
  // neighbours are known (`takeOutSteps` in `endpoints.ts`).
  const sourceEnd: HeldEnd = { rect: sourceRect, side: sourceSide, pin: anchors?.source?.offset, placed: sourcePlaced };
  const targetEnd: HeldEnd = { rect: targetRect, side: targetSide, pin: anchors?.target?.offset, placed: targetPlaced };
  const live = options?.mode === 'gesture';
  if (waypoints) {
    levelWithBend(from, sourceEnd, waypoints[0]);
    levelWithBend(to, targetEnd, waypoints[waypoints.length - 1]);
  } else {
    if (sourceSide === OPPOSITE[targetSide]) {
      const axis = isHorizontalSide(sourceSide) ? 'y' : 'x';
      const straighten = (source: HeldEnd, target: HeldEnd) => {
        if (Math.abs(from[axis] - to[axis]) < LEVEL_SNAP) to[axis] = from[axis];
        else levelEnds(from, to, source, target);
        alignFacingEnds(from, to, sourceRect, targetRect, sourceSide, targetSide, sourcePinned || source.placed, targetPinned || target.placed, answered, live ? [] : options?.obstacles ?? []);
      };
      // The end a trunk's connectors share is where they meet: the one nearly level with it comes there by
      // its own end, and only where that can't is the shared one moved for it. Moved every time, it drew two
      // arrowheads a few pixels apart, with the trunk across the line of the first.
      const hub = options?.spine?.hub;
      if (hub) straighten({ ...sourceEnd, placed: sourcePlaced || hub === 'source' }, { ...targetEnd, placed: targetPlaced || hub === 'target' });
      straighten(sourceEnd, targetEnd);
      if (!hub) takeOutStep(from, to, sourceEnd, targetEnd, live);
    }
    if (replyStep && options?.avoid && !options.spine) {
      keepReplyApart(from, to, sourceRect, targetRect, sourceSide, targetSide, options.avoid, replyStep);
      if (sourceSide === OPPOSITE[targetSide]) levelReply(from, to, sourceSide, options.avoid);
    }
  }
  besideWords(from, sourceRect, sourceSide);
  besideWords(to, targetRect, targetSide);
  return { from, to, sourceSide, targetSide };
}

/** Where an end the plan placed is drawn. One it moved to keep its line straight may be past the last
 *  of what is drawn on its side, beside the words under a person. */
function placedPoint(rect: Rect, side: Side, end: SpreadEnd): { x: number; y: number } {
  const point = anchorPoint(rect, side, end.offset);
  if (!end.levelled) return point;
  const { start, length } = sideSpan(rect, side);
  return isHorizontalSide(side) ? { x: point.x, y: start + length * end.offset } : { x: start + length * end.offset, y: point.y };
}

/** Closer than this along a side, a reply's end reads as its request's: one line, both arrowheads. */
const REPLY_APART = 8;

/**
 * Keeps a reply's ends off the points its request holds. A reply is stepped out from its request
 * and then clamped to the side, and straightened within what the two sides share: on a short side
 * (a glyph's is 54px) with the request already at the end of it, both of those bring the reply back
 * to the request's own point, and the pair was drawn as one line with an arrowhead at each end.
 * When that happens the reply takes the step on whichever side of the request has room for it, at
 * both ends together so the two lines still never cross: the same way at both ends of a line between
 * facing sides, and round the same side of the corner when the line turns one.
 */
function keepReplyApart(
  from: { x: number; y: number },
  to: { x: number; y: number },
  source: Rect,
  target: Rect,
  sourceSide: Side,
  targetSide: Side,
  request: readonly { x: number; y: number }[],
  replyStep: number,
): void {
  const first = request[0];
  const last = request[request.length - 1];
  if (!first || !last) return;
  // The reply leaves where its request arrived, and arrives where it left.
  const ends = [
    { point: from, rect: source, side: sourceSide, held: last },
    { point: to, rect: target, side: targetSide, held: first },
  ].map((end) => {
    const axis = isHorizontalSide(end.side) ? ('y' as const) : ('x' as const);
    const cross = axis === 'y' ? ('x' as const) : ('y' as const);
    const { min, max } = sideReach(end.rect, end.side);
    const same = Math.abs(end.point[cross] - end.held[cross]) < REPLY_APART;
    return { ...end, axis, low: min, high: max, same, hidden: same && Math.abs(end.point[axis] - end.held[axis]) < REPLY_APART };
  });
  if (!ends.some((end) => end.hidden) || !ends.every((end) => end.same)) return;
  const step = Math.abs(replyStep) * LANE_SPACING;
  // Round a corner, the reply stays outside the request's bend or inside it at both ends: which way
  // that is along the second side depends on which way the line turns.
  const [a, b] = ends as [(typeof ends)[number], (typeof ends)[number]];
  const turn = a.axis === b.axis ? 1 : a.axis === 'x' ? Math.sign((b.held.x - a.held.x) * (a.held.y - b.held.y)) || 1 : Math.sign((a.held.x - b.held.x) * (b.held.y - a.held.y)) || 1;
  const sense = (end: (typeof ends)[number]) => (end === b ? turn : 1);
  // How far the reply can step to one side of the request and still be on both drawings.
  const roomTo = (sign: number) => Math.min(...ends.map((end) => (sign * sense(end) > 0 ? end.high - end.held[end.axis] : end.held[end.axis] - end.low)));
  const out = Math.sign(replyStep) || 1;
  // The whole step on the reply's own side, else on the other. Failing both, as much of one as there
  // is, where that still reads as a line of its own: the two stay level with each other.
  const sign = roomTo(out) >= step - 0.5 ? out : roomTo(-out) >= step - 0.5 ? -out : roomTo(out) >= roomTo(-out) ? out : -out;
  const taken = Math.min(step, roomTo(sign));
  if (taken >= REPLY_APART) {
    for (const end of ends) end.point[end.axis] = clamp(end.held[end.axis] + sign * sense(end) * taken, end.low, end.high);
    return;
  }
  // No room beside the request at both ends: each hidden end goes as far from it as its own side
  // lets it.
  for (const end of ends) {
    if (!end.hidden) continue;
    const at = end.held[end.axis];
    end.point[end.axis] = at - end.low > end.high - at ? Math.max(end.low, at - step) : Math.min(end.high, at + step);
  }
}

/**
 * Takes the small step out of a reply between two facing sides. Its step out from the request is cut
 * short where less is drawn on one side than on the other, so a reply to a straight request ran beside
 * it at one distance and then, a few pixels over, at another. Both ends go where the nearer one is,
 * which is on both drawings, as long as the two lines stay apart there.
 */
function levelReply(from: { x: number; y: number }, to: { x: number; y: number }, side: Side, request: readonly { x: number; y: number }[]): void {
  const axis = isHorizontalSide(side) ? 'y' : 'x';
  if (!request.length || from[axis] === to[axis] || Math.abs(from[axis] - to[axis]) > NEAR_LEVEL || !facing(from, to, side)) return;
  const beside = [request[0]![axis], request[request.length - 1]![axis]];
  for (const sign of [1, -1]) {
    const level = sign * Math.min(sign * from[axis], sign * to[axis]);
    if (beside.every((at) => sign * (level - at) >= REPLY_APART)) from[axis] = to[axis] = level;
  }
}

/**
 * `d` without a point written twice in a row: React Flow's smoothstep path draws the middle of a
 * straight run as `…L140 30L140 30…`, a zero-length piece that every consumer of the path (the
 * bridges' segment grid, the crossing and label checks, a bend handle) then has to guard against.
 */
export function withoutRepeatedPoints(d: string): string {
  return d.replace(/(L\s?-?[\d.]+[ ,]-?[\d.]+)(?=\1(?![\d.]))/g, '');
}

/** How often a stepped path turns: every corner of one is drawn as a curve. */
const turnsOf = (d: string) => d.split('Q').length - 1;

/** The step between two resolved ends that goes round nothing, and where its middle is. */
function plainStep(from: RoutedEdge['source'], to: RoutedEdge['target'], replyStep: number): [path: string, labelX: number, labelY: number] {
  // Endpoint lanes alone leave the two Z-shaped lines on the same middle run. Nest the
  // reply's run outside the request's turns, with at least one stub left beside each shape.
  const centre: { centerX?: number; centerY?: number } = {};
  const stub = stubBetween(from, from.side, to, to.side);
  if (replyStep && from.side !== to.side && isHorizontalSide(from.side) === isHorizontalSide(to.side)) {
    const horizontal = isHorizontalSide(from.side);
    const axis = horizontal ? 'x' : 'y';
    const cross = horizontal ? 'y' : 'x';
    const normal = from.side === 'right' || from.side === 'bottom' ? 1 : -1;
    const start = from[axis] + normal * stub;
    const end = to[axis] - normal * stub;
    const shift = -normal * Math.sign(to[cross] - from[cross]) * replyStep * LANE_SPACING;
    const at = clamp((start + end) / 2 + shift, Math.min(start, end), Math.max(start, end));
    if (horizontal) centre.centerX = at;
    else centre.centerY = at;
  }
  const [d, labelX, labelY] = getSmoothStepPath({
    sourceX: from.x,
    sourceY: from.y,
    sourcePosition: SIDE_TO_POSITION[from.side],
    targetX: to.x,
    targetY: to.y,
    targetPosition: SIDE_TO_POSITION[to.side],
    ...centre,
    borderRadius: 10,
    offset: stub,
  });
  return [withoutRepeatedPoints(d), labelX, labelY];
}

function routeWith(
  sourceRect: Rect,
  targetRect: Rect,
  routing: EdgeRouting,
  options?: RouteOptions,
): RoutedEdge {
  return drawBetween(sourceRect, targetRect, routing, endsFor(sourceRect, targetRect, options), options);
}

/** The line between two resolved ends, in its routing style, with its label point. */
function drawBetween(
  sourceRect: Rect,
  targetRect: Rect,
  routing: EdgeRouting,
  ends: ConnectorEnds,
  options?: RouteOptions,
): RoutedEdge {
  const { from, to, sourceSide, targetSide } = ends;
  const waypoints = options?.waypoints?.length ? options.waypoints : undefined;
  if (waypoints) return bentRoute(sourceRect, targetRect, routing, from, sourceSide, waypoints, to, targetSide);

  const params = {
    sourceX: from.x,
    sourceY: from.y,
    sourcePosition: SIDE_TO_POSITION[sourceSide],
    targetX: to.x,
    targetY: to.y,
    targetPosition: SIDE_TO_POSITION[targetSide],
  };

  let path: string;
  let labelX: number;
  let labelY: number;
  let branchStart: { x: number; y: number } | undefined;
  let trunkLabel: { x: number; y: number } | undefined;
  let trunkLabelSide: Side | undefined;
  let trunkLabelRoom: number | undefined;
  let status: RouteStatus = 'unchecked';
  let work = 0;

  switch (routing) {
    case 'straight': {
      const [d, lx, ly] = getStraightPath({
        sourceX: params.sourceX,
        sourceY: params.sourceY,
        targetX: params.targetX,
        targetY: params.targetY,
      });
      path = d;
      labelX = lx;
      labelY = ly;
      break;
    }
    case 'bezier': {
      const [d, lx, ly] = getBezierPath(params);
      path = d;
      labelX = lx;
      labelY = ly;
      break;
    }
    case 'smoothstep':
    default: {
      // A bundled connector already has its corridor chosen for it — the
      // planner picked a trunk that clears obstacles for the whole group, so
      // this edge must not also bend around one on its own and leave the
      // shared run.
      const spine = options?.spine;
      if (spine) {
        const hubRect = spine.hub === 'source' ? sourceRect : targetRect;
        const built = buildSpinePath(from, to, spine, trunkCoordinate(hubRect, spine));
        path = built.d;
        labelX = built.labelX;
        labelY = built.labelY;
        branchStart = built.branchStart;
        trunkLabel = built.trunkLabel;
        trunkLabelSide = built.trunkLabelSide;
        trunkLabelRoom = built.trunkLabelRoom;
        // The planner chose the trunk clear of shapes; a member is checked, never rerouted off it.
        if (options?.mode !== 'gesture') {
          status = polylineClear(flattenPath(path), [...(options?.obstacles ?? []), ...ownBlockers(sourceRect), ...ownBlockers(targetRect)]) ? 'clear' : 'blocked';
        }
        break;
      }
      // Obstacle avoidance only applies to the orthogonal style — a forced
      // straight or bezier line has no "bend" to route around anything with.
      const obstacles = options?.obstacles ?? [];
      const own = [...ownBlockers(sourceRect), ...ownBlockers(targetRect)];
      [path, labelX, labelY] = plainStep({ ...from, side: sourceSide }, { ...to, side: targetSide }, options?.replyStep ?? 0);
      let detour = detourAround(from, to, sourceSide, targetSide, obstacles);
      // A detour whose first or last leg turns into its own shape's words runs that leg on past the
      // shape instead (`detourLeg`), where that is clear. Only then: anywhere else the detour, or the
      // search that follows when there is none, is what it always was.
      let ends: DetourEnds | undefined;
      if (detour && own.length > 2 && !polylineClear(flattenPath(buildDetourPath(from, to, sourceSide, targetSide, detour).d), own)) {
        const wider = { source: sourceRect, target: targetRect };
        const past = detourAround(from, to, sourceSide, targetSide, obstacles, wider);
        if (past) [detour, ends] = [past, wider];
      }
      if (detour) {
        const built = buildDetourPath(from, to, sourceSide, targetSide, detour, [...obstacles, ...own], ends);
        // `detourAround` looks level with the middle of the two ends, where an elbow between two that are
        // far from level only turns: a shape well off to one side of it had the line go round in four
        // bends. One that takes fewer and passes everything by is the better line.
        const line = turnsOf(path) < turnsOf(built.d) ? flattenPath(path) : null;
        if (!line || !polylineClear(line, [...obstacles, ...own]) || runsAlongBorder(line, obstacles)) {
          path = built.d;
          labelX = built.labelX;
          labelY = built.labelY;
        }
      }
      if (options?.mode === 'gesture') break;
      // The quick line, checked against every shape it passes — the detour above only ever looked
      // straight between two level ends, and an elbow was never checked at all. Only when it is
      // blocked does the pathfinder search for one that isn't.
      const blockers = [...obstacles, ...ownBlockers(sourceRect), ...ownBlockers(targetRect)];
      const quick = flattenPath(path);
      const clear = polylineClear(quick, blockers);
      // A line on another shape's border is clear of it and still has somewhere better to be; where
      // the search finds nowhere, it stays.
      if (clear && !runsAlongBorder(quick, obstacles)) {
        status = 'clear';
        break;
      }
      const found = orthogonalRoute(
        { from, fromSide: sourceSide, to, toSide: targetSide, obstacles, ends: [glyphOf(sourceRect), glyphOf(targetRect)], words: endWords(sourceRect, targetRect), bounds: searchBounds(sourceRect, targetRect), avoid: options?.avoid },
        options?.fallback === false ? 0 : options?.searchLimit ?? MAX_POPS,
      );
      work = found.work;
      status = found.status;
      if (found.points) {
        const points = relaxEndJogs(found.points, blockers);
        const d = roundedStepPath(points, 10);
        // The rounded corners cut inside the square ones: checked again as drawn.
        if (polylineClear(flattenPath(d), blockers)) {
          const mid = longestRunMidpoint(points);
          path = d;
          labelX = mid.x;
          labelY = mid.y;
        } else {
          status = 'blocked';
        }
      }
      if (clear) status = 'clear';
      break;
    }
  }

  const middle = { x: labelX, y: labelY };
  const label: ReturnType<typeof placeLabel> = options?.wordless
    ? { ...middle, side: sourceSide }
    : placeLabel(path, middle, sourceRect, targetRect, labelSideFor(sourceRect, targetRect, sourceSide, targetSide, middle), options?.label);

  return {
    d: path,
    labelX: label.x,
    labelY: label.y,
    labelSide: label.side,
    ...(label.room !== undefined ? { labelRoom: label.room } : {}),
    source: { ...from, side: sourceSide },
    target: { ...to, side: targetSide },
    branchStart,
    trunkLabel,
    trunkLabelSide,
    ...(trunkLabelRoom !== undefined ? { trunkLabelRoom } : {}),
    ...(trunkLabel && options?.spine?.apart ? { wordsApart: true as const } : {}),
    status,
    work,
  };
}

/** The shortest straight run a line may end on: the arrowhead's length plus a rounded corner's
 *  radius, so the last bend never folds into the head. */
export const MIN_END_RUN = 30;

/**
 * A routed line that steps sideways just before its target — a few pixels of jog and then the
 * arrowhead, which reads as a bent arrow — has the step moved back along the run before it, just
 * far enough to leave `MIN_END_RUN` straight (further only where that is blocked). Its corners stay
 * the same corners, so nothing else about the line changes. Only the arrowhead's end: a start
 * stub carries no head, and lengthening it slid lines onto their neighbours' runs. A line that can't
 * be relaxed is returned as it was.
 */
export function relaxEndJogs(points: readonly DraftPoint[], blockers: readonly Rect[]): DraftPoint[] {
  return relaxTargetJog(points, blockers) as DraftPoint[];
}

function relaxTargetJog(points: readonly DraftPoint[], blockers: readonly Rect[]): readonly DraftPoint[] {
  const n = points.length;
  if (n < 4) return points;
  const end = points[n - 1]!;
  const c2 = points[n - 2]!;
  const c1 = points[n - 3]!;
  const c0 = points[n - 4]!;
  const level = Math.abs(c2.y - end.y) < 0.5;
  const axis = level ? 'x' : 'y';
  const cross = level ? 'y' : 'x';
  // Only an orthogonal step: final run, a sideways jog, and a run before it going the same way.
  if (Math.abs(c1[cross] - c0[cross]) > 0.5 || Math.abs(c2[axis] - c1[axis]) > 0.5) return points;
  const finalRun = end[axis] - c2[axis];
  if (Math.abs(finalRun) >= MIN_END_RUN || Math.abs(finalRun) < 0.5) return points;
  const dir = Math.sign(finalRun);
  if (Math.sign(c1[axis] - c0[axis]) !== dir) return points;
  // How far back the jog may go: short of the previous bend by a run as long, so the line keeps its
  // shape (and the caption the stretch before carries keeps its place).
  const furthest = c0[axis] + dir * MIN_END_RUN;
  const nearest = end[axis] - dir * MIN_END_RUN;
  if (dir * (nearest - furthest) < 0) return points;
  const at = (value: number) => {
    const moved = points.map((point) => ({ x: point.x, y: point.y }));
    moved[n - 3]![axis] = value;
    moved[n - 2]![axis] = value;
    return moved;
  };
  const clear = (candidate: DraftPoint[]) => polylineClear(flattenPath(roundedStepPath(candidate, 10)), blockers);
  // The smallest move that leaves the head its straight run: a bigger one swings the line into
  // corridors other connectors were routed along.
  const span = Math.abs(nearest - furthest);
  for (let step = 0; step <= 8; step += 1) {
    const candidate = at(nearest - dir * (span * step) / 8);
    if (clear(candidate)) return candidate;
  }
  return points;
}

/** The part of a shape a connector lands on: a Data Store's or a tube's glyph, else the box. A line
 *  may cross the margin round a glyph to reach it, but not the glyph. */
function glyphOf(rect: Rect): Rect {
  const band = rect.anchorBand;
  if (!band) return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  const left = band.left ?? rect.x;
  const right = band.right ?? rect.x + rect.width;
  const top = band.glyphTop ?? rect.y;
  return { x: left, y: top, width: right - left, height: rect.y + rect.height - top };
}

/**
 * Where a shape drawn as a glyph narrower than its box keeps its words: the box under the glyph, its
 * whole width — the name, the kind line and a description, which the box is made wider to hold. A
 * person's are as wide as they are written: the box round them is empty beside a short name.
 * `undefined` for a shape whose drawing fills its box (its words are in the box `glyphOf` returns).
 *
 * A connector's own two shapes are left out of its obstacles, and its anchors sit on the glyph, so
 * `glyphOf` alone let a line leave the glyph's side, turn its stub out (still inside the box) and
 * run down through its own description: "Payment requests" out of a 260-wide Gateway did.
 */
export function wordsOf(rect: Rect): Rect | undefined {
  const band = rect.anchorBand;
  if (band?.left === undefined || band.right === undefined) return undefined;
  const bottom = rect.y + rect.height;
  const foot = band.foot ?? band.bottom;
  if (bottom - foot < 1) return undefined;
  const half = Math.min(rect.width / 2, band.foot === undefined ? Infinity : band.words?.half ?? 0);
  return half > 0 ? { x: rect.x + rect.width / 2 - half, y: foot, width: half * 2, height: bottom - foot } : undefined;
}

/** What a connector may not cross of one of its own two shapes: the glyph it lands on, and the words
 *  under it (`wordsOf`). The line touches them only at its end. */
export function ownBlockers(rect: Rect): Rect[] {
  const words = wordsOf(rect);
  return words ? [glyphOf(rect), words] : [glyphOf(rect)];
}

/** Both ends' words, for the pathfinder (`PathRequest.words`). */
function endWords(source: Rect, target: Rect): Rect[] {
  const out: Rect[] = [];
  for (const rect of [source, target]) {
    const words = wordsOf(rect);
    if (words) out.push(words);
  }
  return out;
}

/** A routed stepped line with its runs moved onto `options.tracks`, the label riding along with the
 *  run it sits on. Unchanged when there are none, or they no longer fit this line. */
function withTracks(route: RoutedEdge, routing: EdgeRouting, options: RouteOptions | undefined): RoutedEdge {
  const tracks = options?.tracks;
  if (!tracks?.length || routing !== 'smoothstep' || options?.waypoints?.length || options?.spine || options?.mode === 'gesture') return route;
  const corners = stepPolyline(route.d);
  const shifted = shiftRuns(corners, tracks);
  if (!shifted) return route;
  let labelX = route.labelX;
  let labelY = route.labelY;
  for (const { run, delta } of tracks) {
    const a = corners[run]!;
    const b = corners[run + 1]!;
    const onRun = Math.abs(a.y - b.y) < 0.5
      ? Math.abs(labelY - a.y) < 1 && labelX >= Math.min(a.x, b.x) - 1 && labelX <= Math.max(a.x, b.x) + 1
      : Math.abs(labelX - a.x) < 1 && labelY >= Math.min(a.y, b.y) - 1 && labelY <= Math.max(a.y, b.y) + 1;
    if (!onRun) continue;
    if (Math.abs(a.y - b.y) < 0.5) labelY += delta;
    else labelX += delta;
  }
  return { ...route, d: roundedStepPath(shifted, 10), labelX, labelY };
}

/** Where a connector between two shapes may search for a clear line: as far as its shapes were
 *  collected from (`OBSTACLE_REACH`). */
function searchBounds(source: Rect, target: Rect): Rect {
  const x = Math.min(source.x, target.x) - OBSTACLE_REACH;
  const y = Math.min(source.y, target.y) - OBSTACLE_REACH;
  return {
    x,
    y,
    width: Math.max(source.x + source.width, target.x + target.width) + OBSTACLE_REACH - x,
    height: Math.max(source.y + source.height, target.y + target.height) + OBSTACLE_REACH - y,
  };
}

/** Sides for a bent connector: a persisted anchor still wins; otherwise each end leaves from the
 *  side facing its nearest bend, so moving a shape past its first bend turns the line round. */
function bentSides(
  sourceRect: Rect,
  targetRect: Rect,
  waypoints: readonly DraftPoint[],
  anchors?: RouteAnchors,
): { source: Side; target: Side } {
  const first = waypoints[0]!;
  const last = waypoints[waypoints.length - 1]!;
  return {
    source: anchors?.source?.side ?? chooseSides(sourceRect, { ...first, width: 0, height: 0 }).source,
    target: anchors?.target?.side ?? chooseSides({ ...last, width: 0, height: 0 }, targetRect).target,
  };
}

/** A connector drawn through the user's bends, in its own routing style. */
function bentRoute(
  sourceRect: Rect,
  targetRect: Rect,
  routing: EdgeRouting,
  from: { x: number; y: number },
  sourceSide: Side,
  waypoints: readonly DraftPoint[],
  to: { x: number; y: number },
  targetSide: Side,
): RoutedEdge {
  let points: DraftPoint[];
  let path: string;
  let mid: { x: number; y: number };
  if (routing === 'straight' || routing === 'bezier') {
    points = [{ x: from.x, y: from.y }, ...waypoints, { x: to.x, y: to.y }];
    path = routing === 'straight' ? polylinePath(points) : smoothPath(points, sourceSide, targetSide);
    mid = polylineMidpoint(points);
  } else {
    points = orthogonalThrough(from, sourceSide, waypoints, to, targetSide);
    path = roundedStepPath(points, 10);
    mid = longestRunMidpoint(points);
  }
  const label = placeLabel(path, mid, sourceRect, targetRect, labelSideFor(sourceRect, targetRect, sourceSide, targetSide, mid));
  return {
    d: path,
    labelX: label.x,
    labelY: label.y,
    labelSide: label.side,
    ...(label.room !== undefined ? { labelRoom: label.room } : {}),
    source: { ...from, side: sourceSide },
    target: { ...to, side: targetSide },
    points,
    status: 'unchecked',
    work: 0,
  };
}

export function routeEdge(
  edge: DraftEdge,
  nodes: Map<string, DraftNode>,
  options?: Omit<RouteOptions, 'anchors' | 'waypoints'>,
): RoutedEdge | null {
  const source = nodes.get(edge.source);
  const target = nodes.get(edge.target);
  if (!source || !target) return null;
  // The words its chip shows, as every renderer places them (`routedLabel` in `edgeRoutes.ts`).
  const words = compensationDisplayLabel(edge);
  return routeBetween(rectOf(source), rectOf(target), edge.routing, {
    ...(edge.hasResponse ? { answered: true } : {}),
    ...options,
    label: words ? { ...edgeLabelSize(words), away: responseAwayFor(edge.hasResponse, options?.lane ?? 0), ...options?.label } : options?.label,
    anchors: { source: edge.sourceAnchor, target: edge.targetAnchor },
    waypoints: edge.waypoints,
  });
}

/** Type guard for a handle id / stored value that should be one of the four sides. */
function isSide(value: unknown): value is Side {
  return typeof value === 'string' && (SIDES as readonly string[]).includes(value);
}

export interface HandleAnchor {
  /** Parseable id encoding both side and offset index — see `parseAnchorId`. */
  id: string;
  side: Side;
  offset: number;
  position: Position;
}

/**
 * Which `ANCHOR_OFFSETS` index to emit first, second, third, for each side —
 * `1` (the midpoint, `0.5`) leads so this array's first four entries are
 * exactly the one-per-side, centre-only handles that existed before this
 * grid, in the same `SIDES` order (top, right, bottom, left) they always
 * rendered in. Nothing reads `HANDLE_ANCHORS` by position — this is purely so
 * `.dc-handle`'s DOM order doesn't shift under existing positional lookups
 * (e.g. an e2e spec's `.nth(1)` for "the source's right-side handle").
 */
const OFFSET_INDEX_ORDER = [1, 0, 2] as const;

/** Every real, renderable connection point on a node: 3 per side (`ANCHOR_OFFSETS`), 12 total. */
export const HANDLE_ANCHORS: readonly HandleAnchor[] = OFFSET_INDEX_ORDER.flatMap((offsetIndex) =>
  SIDES.map((side) => ({
    id: `${side}@${offsetIndex}`,
    side,
    offset: ANCHOR_OFFSETS[offsetIndex],
    position: SIDE_TO_POSITION[side],
  })),
);

/** The connection points a shape of `type` renders: all twelve, or a Junction's four midpoints
 *  (`middlePointsOnly`). `handleIdForAnchor` names only these, so the two cannot disagree. */
const MIDDLE_HANDLE_ANCHORS = HANDLE_ANCHORS.filter((anchor) => anchor.offset === 0.5);
export function handleAnchorsOf(type: DraftNode['type'] | undefined): readonly HandleAnchor[] {
  return middlePointsOnly(type) ? MIDDLE_HANDLE_ANCHORS : HANDLE_ANCHORS;
}

/** Decodes a `HANDLE_ANCHORS` id (e.g. `"top@1"`) back into the `EdgeAnchor` it represents. */
export function parseAnchorId(value: unknown): EdgeAnchor | undefined {
  if (typeof value !== 'string') return undefined;
  const [side, indexPart] = value.split('@');
  if (!isSide(side)) return undefined;
  const offset = ANCHOR_OFFSETS[Number(indexPart)];
  return offset === undefined ? undefined : { side, offset };
}

/** The inverse of `parseAnchorId` — an `EdgeAnchor` back into the `HANDLE_ANCHORS` id it names,
 *  snapping to the nearest of the three offsets a stored anchor doesn't land exactly on. `undefined`
 *  in, `undefined` out: an edge with no explicit anchor has no specific handle to point React Flow
 *  at either, and should keep resolving dynamically. */
export function handleIdForAnchor(anchor: EdgeAnchor | undefined, type?: DraftNode['type']): string | undefined {
  if (!anchor) return undefined;
  // Only a handle the shape renders: a Junction end stored off its middle once named "left@2",
  // which React Flow could not find (error 008), and the connector vanished.
  if (type !== undefined) anchor = anchorOnShape(type, anchor);
  const index = ANCHOR_OFFSETS.reduce(
    (best, candidate, i) => (Math.abs(candidate - anchor.offset) < Math.abs(ANCHOR_OFFSETS[best]! - anchor.offset) ? i : best),
    0,
  );
  return `${anchor.side}@${index}`;
}

/**
 * The same line-clearance idea as `labelChipTransform`, for the plain SVG `<text>` caption: a
 * fixed offset (the pre-existing behaviour) already clears the line itself just fine, since it
 * moves the text off the line's own coordinate on whichever axis the line runs along.
 *
 * `responseAway` carries the *signed* direction of this connector's own response line (the sign
 * of `responseLaneFor(laneOffset)` — see `edges/routing.ts`), or `0` when there is none
 * (`!edge.hasResponse`). The response's own label faces away from the request (see
 * `responseLabelAnchor`), so a caption whose default direction happens to match the response
 * line's own side would land right next to (or on top of) it — flipping to the opposite direction
 * whenever the signs agree keeps the caption clear regardless of orientation, instead of the
 * single hardcoded `side === 'top'` case this used to be scoped to (which left every vertical
 * connector — `side === 'right'`/`'left'` — with no such correction at all).
 */
export function captionAnchor(
  side: Side,
  x: number,
  y: number,
  responseAway = 0,
): { x: number; y: number; textAnchor: 'start' | 'middle' | 'end'; dominantBaseline?: 'middle' } {
  const at = labelSideAwayFromResponse(side, responseAway);
  if (at === 'right') return { x: x + LABEL_LINE_GAP, y, textAnchor: 'start', dominantBaseline: 'middle' };
  if (at === 'left') return { x: x - LABEL_LINE_GAP, y, textAnchor: 'end', dominantBaseline: 'middle' };
  return at === 'top' ? { x, y: y - 14, textAnchor: 'middle' } : { x, y: y + 14, textAnchor: 'middle' };
}

/**
 * The side of its line a relationship caption lands on, given the side a label chip would take
 * there: beside a vertical line on that side, under a horizontal one, and moved off whichever side
 * `responseAway` (see `captionAnchor`) puts the reply line. The canvas, the exporter and the agent's
 * legibility check (`agent/route.ts`) all place the caption by this.
 */
export function labelSideAwayFromResponse(side: Side, responseAway: number): Side {
  if (side === 'right') return responseAway > 0 ? 'left' : 'right';
  if (side === 'left') return responseAway < 0 ? 'right' : 'left';
  return responseAway > 0 ? 'top' : 'bottom';
}

