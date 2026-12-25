import { actorFigureBounds, actorsStood, standsBare } from './actorGeometry';
import { DS_GLYPH_HEIGHT, NAME_LINE, artifactGlyphBounds, dataStoreGlyphBounds, glyphHeadroom, glyphReachOf, isGlyphShape, wordsMeasured, wordsUnder } from './dataStoreGeometry';
import type { DraftNode, Side } from './types';

/** The gap a tube keeps over its words, and what a default box (72 high) leaves under them. */
const TUBE_WORDS_GAP = 1.25;
const TUBE_FOOT = 1;
/** What a one-line name and the kind under it take, for a tube asked about on its own. */
const TUBE_WORDS = wordsUnder({ type: 'queue', width: 140, height: 72 }, TUBE_WORDS_GAP);
/** How fat a tube may be drawn for its length before it stops reading as one. */
const TUBE_FATTEST = 0.38;
/** How much room a box may have to spare before its tube takes it, and the stretch it catches up
 *  over: the rule every glyph has (`standingOf` in `dataStoreGeometry.ts`). */
const TUBE_SPARE_KEPT = 12;
const TUBE_SPARE_TAKEN = 12;
/** The height a Queue has once it is named. */
const TUBE_NAMED_HEIGHT = 72;

/**
 * Where a Queue/Topic/Stream node's tube glyph sits, vertically, relative to the node's own top
 * edge — shared with `nodes/describe.ts` so drawing, handles and routing use the same tube.
 *
 * A box only as big as its words need draws the tube it always did, along the top. In a box somebody
 * made taller the tube takes the height its `words` do not need, as far as its length lets it stay a
 * tube, and what is left goes above it: the words stay on the box's foot, where the bottom
 * connection points are. A narrow Queue used to be left out of that. Pulled down to twice its
 * height it kept its tube and its name at the top, and its bottom three points, with every arrow
 * into them, hung in the empty half below.
 *
 * Lives in `document/` rather than beside the renderer because it's *placement* knowledge, not
 * drawing: `edges/routing.ts` reads it (via `anchorBandOf`) so a left/right connector lands on the
 * glyph instead of on the gap between the tube and its caption.
 */
export function queueTubeSpan(height: number, width = Infinity, words = TUBE_WORDS): { top: number; bottom: number } {
  const h = height - 1.5;
  const compact = Math.min(32, h * 0.5);
  const growth = Math.min(Math.max(0, height - 110) * 1.25, Math.max(0, width - 200) * 0.65);
  const tubeH = growth === 0 ? compact : Math.min(32 + growth, (width - 1.5) * TUBE_FATTEST, height - 39);
  const centredTop = (height - tubeH - 22) / 2;
  const top = 0.75 + Math.max(0, centredTop - 0.75) * Math.min(1, growth / 20);
  const spare = height - (top + tubeH) - words - TUBE_FOOT;
  if (spare <= TUBE_SPARE_KEPT) return { top, bottom: top + tubeH };
  const floor = height - words - TUBE_FOOT;
  const filled = Math.max(tubeH, Math.min((width - 1.5) * TUBE_FATTEST, floor - 0.75));
  const taken = Math.min(1, (spare - TUBE_SPARE_KEPT) / TUBE_SPARE_TAKEN);
  const bottom = top + tubeH + (floor - top - tubeH) * taken;
  return { top: bottom - tubeH - (filled - tubeH) * taken, bottom };
}

/**
 * The tube of a whole Queue, with the words it really has under it. A Queue is the one shape drawn
 * with no name at all until it is given one. At the size a named one has it keeps the name's line
 * free, so typing a name or taking it away moves nothing; in a box made taller than that it gives the
 * line up, or it would stand a line's height clear of its own bottom connection points.
 */
export function queueTubeOf(node: Pick<DraftNode, 'width' | 'height'> & Pick<Partial<DraftNode>, 'text' | 'technology' | 'description'>): { top: number; bottom: number } {
  const { width, height, text, technology, description } = node;
  const words = wordsUnder({ type: 'queue', width, height, text, technology, description }, TUBE_WORDS_GAP);
  const nameless = text !== undefined && text.trim() === '';
  return queueTubeSpan(height, width, nameless ? words - NAME_LINE * Math.min(1, Math.max(0, (height - TUBE_NAMED_HEIGHT) / TUBE_SPARE_TAKEN)) : words);
}

/**
 * How far a tube's rounded ends reach in along it. No wider than half its own height, not just a share
 * of its length: a cap wider than the tube is tall reads as a flattened oval bulging past its ends.
 */
export function tubeCapOf(tubeHeight: number, length: number): number {
  return Math.min(tubeHeight <= 32 ? 14 : tubeHeight * (14 / 32), length * 0.12, tubeHeight / 2);
}

/** A stretch of a side, in the coordinates of the band it belongs to. */
export interface SideReach {
  min: number;
  max: number;
}

/**
 * Where a connector's anchors land, when that isn't simply the box's own edge — for a node whose
 * drawn glyph is smaller than its box. Only anchor placement reads it: obstacle, overlap and
 * selection geometry always use the full box.
 *
 * `top`/`bottom` is the absolute vertical band a left/right connector is distributed over. The
 * optional `left`/`right` are the absolute x of the glyph's own edges, where a left/right
 * connector meets it instead of the box edge, and between which a top or bottom connector is
 * distributed (`bandSpan`); `glyphTop` is the y a top connector meets it at. Absent means the box
 * edge.
 *
 * `foot` is where the drawing ends and the words under it start, when that is not `bottom`. `reach`
 * is how far along a side an end may sit at all, for a side whose points are spread further than
 * anything is drawn (`bandReach`): a Load Balancer's ring, the shoulders of a person, a Junction.
 *
 * `words` is where the lines under a person are set, first to last, and how far either side of the
 * box's centre the widest of them reaches. No end is put there of itself, only one whose line is
 * straight nowhere else (`slideRange` in `edges/routing.ts`), and no connector's own words are.
 */
export interface AnchorBand {
  top: number;
  bottom: number;
  left?: number;
  right?: number;
  glyphTop?: number;
  foot?: number;
  reach?: Partial<Record<Side, SideReach>>;
  words?: SideReach & { half: number };
}

/**
 * The band a node's connectors should land on — the tube for a queue-family node (vertical only:
 * it fills the box's width), the glyph for a Data Store or an Artifact (which is narrow, centred and sits near the
 * top of its box, so a left/right arrow used to stop a good way short of it), the figure for an
 * Actor drawn without a card, the middle of each side for a Junction, `undefined` (meaning the whole
 * side) for everything else, whose drawn body fills its box. A bottom connector is unaffected: it
 * leaves below the captions rather than through them.
 */
export function anchorBandOf(
  node: Pick<DraftNode, 'type' | 'x' | 'y' | 'width' | 'height'> & Pick<Partial<DraftNode>, BandWord>,
): AnchorBand | undefined {
  if (node.type === 'queue') {
    const span = queueTubeOf(node);
    return {
      top: node.y + span.top,
      bottom: node.y + span.bottom,
      ...(span.top > 0.75 ? { glyphTop: node.y + span.top } : {}),
    };
  }
  if (node.type === 'database' || isGlyphShape(node)) {
    const glyph = dataStoreGlyphBounds(node);
    const reach = glyphReachOf(node);
    return {
      top: glyph.top,
      bottom: glyph.bottom,
      left: glyph.left,
      right: glyph.right,
      glyphTop: glyph.top + glyphHeadroom(node),
      ...(reach ? { reach: reachIn(glyph, reach) } : {}),
    };
  }
  if (node.type === 'artifact') {
    const glyph = artifactGlyphBounds(node);
    return { top: glyph.top, bottom: glyph.bottom, left: glyph.left, right: glyph.right, glyphTop: glyph.top };
  }
  if (standsBare(node)) {
    const { left, right, top, bottom, sides, words } = actorFigureBounds(node);
    const side = { min: sides.first, max: sides.last };
    return {
      top: sides.from, bottom: sides.to, left, right, glyphTop: top, foot: bottom,
      reach: { left: side, right: side },
      ...(words ? { words: { min: words.first, max: words.last, half: words.half } } : {}),
    };
  }
  if (middlePointsOnly(node.type)) {
    const down = roundReach(node.y, node.height), across = roundReach(node.x, node.width);
    return { top: node.y, bottom: node.y + node.height, reach: { left: down, right: down, top: across, bottom: across } };
  }
  return undefined;
}

interface KeptBand {
  type: DraftNode['type'];
  x: number;
  y: number;
  width: number;
  height: number;
  words: Pick<Partial<DraftNode>, BandWord>;
  measured: number;
  band: AnchorBand | undefined;
}
const keptBands = new WeakMap<object, KeptBand>();

/**
 * `anchorBandOf` for a shape of a diagram, kept with the shape. Where a glyph stands is worked out from
 * the words under it, and its routes, their labels, their spacing and every check of them each ask
 * again: laying out an agent's view spent a fifth of its time on this one answer. A kept band is used
 * only while everything it was worked out from is what it was, so a shape changed in place is not
 * routed to where it stood. Shared by whoever asks, and never written to.
 */
export function bandOf(node: DraftNode): AnchorBand | undefined {
  const kept = keptBands.get(node);
  const measured = wordsMeasured() + actorsStood();
  if (kept && kept.x === node.x && kept.y === node.y && kept.width === node.width && kept.height === node.height
    && kept.type === node.type && kept.measured === measured && BAND_WORD_FIELDS.every((field) => kept.words[field] === node[field])) return kept.band;
  const { type, x, y, width, height } = node;
  const band = anchorBandOf(node);
  keptBands.set(node, { type, x, y, width, height, words: bandWords(node), measured, band });
  return band;
}

/**
 * What is drawn of a person standing on the canvas: the figure, and the block of words under it. Their
 * connectors start at the figure, well inside a box that is empty beside it, so for what a connector's
 * own words may lie over, this is the shape and the box is not. `undefined` for every other shape.
 */
export function figureParts(box: { x: number; width: number }, band: AnchorBand | undefined): { x: number; y: number; width: number; height: number }[] | undefined {
  if (band?.foot === undefined || band.left === undefined || band.right === undefined) return undefined;
  const top = band.glyphTop ?? band.top;
  const figure = { x: band.left, y: top, width: band.right - band.left, height: band.foot - top };
  const { words } = band;
  return words ? [figure, { x: box.x + box.width / 2 - words.half, y: words.min, width: words.half * 2, height: words.max - words.min }] : [figure];
}

/**
 * How far either way of the middle a line may still meet a circle, as a share of its radius: past
 * this it would graze the round of it. A Junction has one point a side, and a line into it from a
 * shape a few pixels out of level with it used to take a step to reach that point.
 */
const ROUND_REACH = 2 / 3;

function roundReach(start: number, length: number): SideReach {
  return { min: start + (length / 2) * (1 - ROUND_REACH), max: start + (length / 2) * (1 + ROUND_REACH) };
}

/** A glyph's reaches, from the middle of each side at its normal size to where they are drawn. */
function reachIn(glyph: { top: number; bottom: number; left: number; right: number }, reach: NonNullable<ReturnType<typeof glyphReachOf>>): NonNullable<AnchorBand['reach']> {
  const scale = (glyph.bottom - glyph.top) / DS_GLYPH_HEIGHT;
  const level = (glyph.top + glyph.bottom) / 2;
  const plumb = (glyph.left + glyph.right) / 2;
  const about = (middle: number, by: number | undefined) => (by === undefined ? undefined : { min: middle - by * scale, max: middle + by * scale });
  return { left: about(level, reach.left), right: about(level, reach.right), top: about(plumb, reach.top) };
}

const SIDES = ['left', 'right', 'top', 'bottom'] as const satisfies readonly Side[];
const sameReach = (a: SideReach | undefined, b: SideReach | undefined) => a === b || (a !== undefined && b !== undefined && a.min === b.min && a.max === b.max);

/** Whether two bands put every anchor in the same place. */
export function sameBand(a: AnchorBand | undefined, b: AnchorBand | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.top === b.top && a.bottom === b.bottom && a.left === b.left && a.right === b.right && a.glyphTop === b.glyphTop && a.foot === b.foot
    && sameReach(a.words, b.words) && a.words?.half === b.words?.half && SIDES.every((side) => sameReach(a.reach?.[side], b.reach?.[side]));
}

/** A band by value, for a cache key: two bands with one key put every anchor in the same place. */
export function bandKey(band: AnchorBand | undefined): string {
  if (!band) return '';
  const base = `${band.top},${band.bottom},${band.left ?? ''},${band.right ?? ''},${band.glyphTop ?? ''}`;
  if (!band.reach && band.foot === undefined) return base;
  return `${base},${band.foot ?? ''},${band.words?.half ?? ''},${[...SIDES.map((side) => band.reach?.[side]), band.words].map((reach) => `${reach?.min ?? ''},${reach?.max ?? ''}`).join()}`;
}

/**
 * Whether a shape has only the middle point of each side to connect to. A Junction (`ellipse`) is a
 * circle that touches its box only there, so its handles (`DraftNodeView`) are those four alone; every
 * other shape has three per side. An end pinned anywhere else on a Junction named a handle that does
 * not exist ("left@2"): React Flow could not find it (error 008) and drew no connector at all, which
 * is how agent-made diagrams that ended lines at junctions lost them.
 */
export function middlePointsOnly(type: DraftNode['type'] | undefined): boolean {
  return type === 'ellipse';
}

/** `anchor` on a point a shape of `type` really has: a Junction's end moves to the middle of its
 *  side (`middlePointsOnly`), every other shape's is returned as it is. */
export function anchorOnShape<A extends { offset: number }>(type: DraftNode['type'] | undefined, anchor: A): A {
  return middlePointsOnly(type) && anchor.offset !== 0.5 ? { ...anchor, offset: 0.5 } : anchor;
}

/**
 * How much wider than a glyph the stretch its top and bottom anchors are spread along is: the width
 * of a default glyph box (120) over the glyph drawn in it (54 at 114 / 88, a hair under 70). A shape
 * at its default size therefore has its anchors exactly where they always were, a quarter, a half
 * and three quarters of the way across its box, and that puts the outer two just inside the glyph's
 * corners.
 */
const GLYPH_REACH = (120 * 88) / (54 * 114);

/**
 * The stretch of one side a shape's anchors are spread along: where it starts and how long it is, on
 * the axis the side runs along. The one statement of it, for the router, the handles and the layout.
 *
 * Left and right use the band's height. Top and bottom use the box's width, held to the glyph's
 * reach when there is a glyph: its anchors were spread across the whole box, so a box made wider
 * for the words under the glyph pushed the outer two out into the air beside it, further the wider
 * the box. They now stay on the glyph's shoulders whatever the box does, and move only when the
 * glyph itself grows.
 */
export function bandSpan(
  box: { x: number; y: number; width: number; height: number },
  band: AnchorBand | undefined,
  side: Side,
): { start: number; length: number } {
  if (side === 'left' || side === 'right') {
    return band ? { start: band.top, length: band.bottom - band.top } : { start: box.y, length: box.height };
  }
  if (band?.left === undefined || band.right === undefined) return { start: box.x, length: box.width };
  const length = Math.min(box.width, (band.right - band.left) * GLYPH_REACH);
  return { start: (band.left + band.right) / 2 - length / 2, length };
}

/**
 * How far along a side an end may sit at all, however it got there: a spread, a nudge into its own
 * lane, or a line being straightened. The stretch of the side something is drawn on: the glyph's own
 * width over its top and bottom, the band down its sides, and less than that where the drawing is
 * only in the middle of a side (`AnchorBand.reach`).
 */
export function bandReach(box: { x: number; y: number; width: number; height: number }, band: AnchorBand | undefined, side: Side): SideReach {
  const held = band?.reach?.[side];
  if (held) return held;
  if (side === 'left' || side === 'right') return band ? { min: band.top, max: band.bottom } : { min: box.y, max: box.y + box.height };
  return { min: band?.left ?? box.x, max: band?.right ?? box.x + box.width };
}

/** Where along a side an end at `offset` sits: spread on its span, and never off what is drawn. The
 *  one answer to that, for the router, the handles and whatever lays a view out. */
export function bandPoint(box: { x: number; y: number; width: number; height: number }, band: AnchorBand | undefined, side: Side, offset: number): number {
  const span = bandSpan(box, band, side);
  const reach = bandReach(box, band, side);
  return Math.max(reach.min, Math.min(reach.max, span.start + span.length * offset));
}

/**
 * The fields `bandWords` takes, named one by one for whatever compares two shapes by them
 * (`edges/sameGeometry.ts`). Read off what `bandWords({})` returns, the list would come out empty
 * the day it stopped writing out the fields a shape leaves unset, and every shape would compare
 * equal. `tests/plan-reuse.test.ts` holds the two to the same fields.
 */
export const BAND_WORD_FIELDS = ['serviceKind', 'componentKind', 'databaseKind', 'artifactKind', 'actorKind', 'actorFrame', 'text', 'technology', 'description'] as const satisfies readonly (keyof DraftNode)[];

type BandWord = (typeof BAND_WORD_FIELDS)[number];

/** What a shape is asked for its band by: its type and the fields above. */
export type BandShape = Pick<DraftNode, 'type'> & Pick<Partial<DraftNode>, BandWord>;

/**
 * What of a shape decides where its glyph stands, beside its box: the kind it is drawn as and the
 * words under it. Anything that builds a box to ask `anchorBandOf` about, from a live size or a
 * shape not made yet, takes these from the shape whole, so the handles, the lines and the drawing
 * are asked about the same thing.
 */
export function bandWords(shape: Pick<Partial<DraftNode>, BandWord>): Pick<Partial<DraftNode>, BandWord> {
  return {
    serviceKind: shape.serviceKind,
    componentKind: shape.componentKind,
    databaseKind: shape.databaseKind,
    artifactKind: shape.artifactKind,
    actorKind: shape.actorKind,
    actorFrame: shape.actorFrame,
    text: shape.text,
    technology: shape.technology,
    description: shape.description,
  };
}
