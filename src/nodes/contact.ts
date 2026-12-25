/**
 * Where a connector touches a shape: how far in from the side of a drawing its ink begins.
 *
 * A glyph is not a rectangle. A person is narrow at the head, a Load Balancer is a ring at one end
 * and three boxes at the other, a bucket leans in towards its foot, and a style can put any drawing
 * at all in the same place. Every connector used to stop at the side of the box the drawing was put
 * in, so on most of them the arrowhead and the connection dot hung in the air beside the shape,
 * by a few pixels on some and by thirty on a person.
 *
 * Only what is drawn moves. The router, the labels, the spacing between lines and everything saved
 * keep the straight sides they always had (`anchorBandOf`), so a style or a change to a drawing can
 * never move a route: the last few pixels of the line are run on, in the direction it was already
 * going, until it meets the drawing (`edges/contact.ts`), and a shape's connection dots stand where
 * that line would end.
 *
 * What is drawn is read from the drawing itself, once for each kind and once for each drawing of a
 * style, so a new kind or a new style needs nothing written here.
 */
import { actorStandingOf, standsBare, type WordLine } from '../document/actorGeometry';
import { createNode } from '../document/factory';
import { anchorBandOf, tubeCapOf, type AnchorBand } from '../document/queueGeometry';
import { artSlotOf, shapeKindOf, type StyleAsset } from '../document/style';
import type { DraftNode, Side } from '../document/types';
import { Lru } from '../lib/lru';
import type { Shape } from '../render/displayList';
import { drawnBounds, type Box } from '../render/style/art';
import { readPath } from '../render/style/pathData';
import { builtinStyle, type ResolvedShape, type ResolvedStyle } from '../render/style/resolve';
import { LIGHT } from '../render/theme/tokens';
import { baselineOf } from '../render/text/layout';
import { describeContext, describeNode, sizingContext } from './describe';

/** How many lines a drawing is looked at along, down each side and across its top. */
const LINES = 96;

/**
 * How far in from each side the ink begins, along `LINES` lines spread evenly over it: a share of the
 * drawing's own width for the sides and of its height for the top and bottom. `Infinity` where a line
 * meets nothing.
 */
interface Ink {
  left: Float32Array;
  right: Float32Array;
  top: Float32Array;
  bottom?: Float32Array;
}

/** A shape's drawing as a connector meets it: its ink, and the box that ink fills on the canvas. */
export interface Drawn {
  ink: Ink;
  box: Box;
  /** The words under a person, where they are set from (the middle of the top of the shape's box), and
   *  how far down the figure takes ends: one below that is beside the words. */
  words?: { x: number; y: number; lines: readonly WordLine[]; below: number };
  /** How far down what is written under the drawing goes, or null with nothing written: where a line
   *  from below ends, since it meets the words and not the drawing. Read only when one is. */
  foot?: () => number | null;
}

interface BoxLike {
  x: number;
  y: number;
  width: number;
  height: number;
  anchorBand?: AnchorBand;
}

/** An arrowhead: how far either side of its tip it reaches, and how far back for each pixel of that. */
const HEAD_HALF = 4;
const HEAD_SLOPE = 3.5;
/** The furthest a line is ever run on, as a share of the drawing: much past half of it, it is not
 *  meeting this side any more. The top may go further: a third party's low wing is most of the way down. */
const REACH = { left: 0.65, right: 0.65, top: 0.75, bottom: 0.65 } as const;
/** How far out from the side ink may begin: a style's drawing is placed to a pixel or two. */
const OUTSIDE = 6;

/* ----------------------------------------------------------- reading ink -- */

type Line = { points: number[]; pad: number };

/** The lines `shapes` are drawn with, words left out, each with half the width of its stroke. */
function linesOf(shapes: readonly Shape[], out: Line[] = [], scale = 1, tx = 0, ty = 0): Line[] {
  for (const shape of shapes) {
    if (shape.t === 'text' || shape.t === 'rich' || shape.t === 'code') continue;
    if (shape.t === 'group') {
      if (shape.title === undefined) linesOf(shape.children, out, scale * (shape.scale ?? 1), tx + (shape.translate?.x ?? 0) * scale, ty + (shape.translate?.y ?? 0) * scale);
      continue;
    }
    const pad = shape.stroke ? (shape.stroke.width * scale) / 2 : 0;
    const add = (points: number[]) => out.push({ points: points.map((value, i) => (i % 2 ? ty : tx) + value * scale), pad });
    if (shape.t === 'rect') add(roundedRect(shape.x, shape.y, shape.w, shape.h, shape.r ?? 0));
    else if (shape.t === 'ellipse') add(ring(shape.cx, shape.cy, shape.rx, shape.ry, 0, Math.PI * 2, 32));
    else for (const line of pathLines(shape.d)) add(line);
  }
  return out;
}

function ring(cx: number, cy: number, rx: number, ry: number, from: number, to: number, pieces: number): number[] {
  const points: number[] = [];
  for (let i = 0; i <= pieces; i += 1) {
    const at = from + ((to - from) * i) / pieces;
    points.push(cx + rx * Math.cos(at), cy + ry * Math.sin(at));
  }
  return points;
}

function roundedRect(x: number, y: number, w: number, h: number, radius: number): number[] {
  const r = Math.min(radius, w / 2, h / 2);
  const quarter = Math.PI / 2;
  const points = [
    ...ring(x + w - r, y + r, r, r, -quarter, 0, 4),
    ...ring(x + w - r, y + h - r, r, r, 0, quarter, 4),
    ...ring(x + r, y + h - r, r, r, quarter, 2 * quarter, 4),
    ...ring(x + r, y + r, r, r, 2 * quarter, 3 * quarter, 4),
  ];
  return [...points, points[0]!, points[1]!];
}

/** A path's lines, one for each time it lifts its pen, with its curves cut into short pieces. */
function pathLines(d: string): number[][] {
  const segments = readPath(d, 20_000);
  if (!segments || segments === 'limit') return [];
  const lines: number[][] = [];
  let line: number[] = [];
  for (const segment of segments) {
    if (segment.c === 'M') {
      if (line.length > 2) lines.push(line);
      line = [...segment.p];
    } else if (segment.c === 'L') line.push(...segment.p);
    else if (segment.c === 'Z') line.push(line[0]!, line[1]!);
    else if (segment.c === 'C') {
      const [x0, y0] = [line[line.length - 2]!, line[line.length - 1]!];
      const [x1, y1, x2, y2, x3, y3] = segment.p;
      for (let i = 1; i <= 12; i += 1) {
        const t = i / 12, u = 1 - t;
        line.push(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3);
      }
    }
  }
  if (line.length > 2) lines.push(line);
  return lines;
}

const feet = new WeakMap<DraftNode, { width: number; height: number; foot: number | null }>();

/**
 * How far down from the top of a shape's box its words go: the foot of the lowest line of them, or
 * null with nothing written. The same in every style, which changes how a shape looks and never where
 * its words stand (`tests/drawn-ends.test.ts`).
 */
export function wordsFoot(node: DraftNode, { width, height }: { width: number; height: number } = node): number | null {
  const known = feet.get(node);
  if (known && known.width === width && known.height === height) return known.foot;
  let foot: number | null = null;
  for (const shape of describeNode({ ...node, width, height }, sizingContext()).shapes) {
    if (shape.t !== 'text' || !shape.layout.lines.length) continue;
    foot = Math.max(foot ?? 0, shape.y + baselineOf(shape.layout, shape.layout.lines.length - 1) + shape.layout.descent);
  }
  feet.set(node, { width, height, foot });
  return foot;
}

/** Where `lines` begin from each side of `box`. */
function inkOf(lines: readonly Line[], box: Box): Required<Ink> {
  const none = () => new Float32Array(LINES).fill(Infinity);
  const ink = { left: none(), right: none(), top: none(), bottom: none() };
  const lower = (into: Float32Array, line: number, value: number) => {
    if (line >= 0 && line < LINES && value < into[line]!) into[line] = value;
  };
  for (const { points, pad } of lines) {
    const padX = pad / box.w, padY = pad / box.h;
    for (let i = 2; i < points.length; i += 2) {
      const x0 = (points[i - 2]! - box.x) / box.w, y0 = (points[i - 1]! - box.y) / box.h;
      const x1 = (points[i]! - box.x) / box.w, y1 = (points[i + 1]! - box.y) / box.h;
      // Every line this piece crosses, at the middle of the line or as near it as the piece comes.
      for (let line = Math.floor(Math.min(y0, y1) * LINES); line <= Math.floor(Math.max(y0, y1) * LINES); line += 1) {
        const t = y0 === y1 ? 0 : Math.min(1, Math.max(0, ((line + 0.5) / LINES - y0) / (y1 - y0)));
        const x = x0 + (x1 - x0) * t;
        lower(ink.left, line, (y0 === y1 ? Math.min(x0, x1) : x) - padX);
        lower(ink.right, line, 1 - (y0 === y1 ? Math.max(x0, x1) : x) - padX);
      }
      for (let line = Math.floor(Math.min(x0, x1) * LINES); line <= Math.floor(Math.max(x0, x1) * LINES); line += 1) {
        const t = x0 === x1 ? 0 : Math.min(1, Math.max(0, ((line + 0.5) / LINES - x0) / (x1 - x0)));
        const y = y0 + (y1 - y0) * t;
        lower(ink.top, line, (x0 === x1 ? Math.min(y0, y1) : y) - padY);
        lower(ink.bottom, line, 1 - (x0 === x1 ? Math.max(y0, y1) : y) - padY);
      }
    }
  }
  return ink;
}

/**
 * The lines of a style's drawing that belong to the thing it draws. A drawing often has something in
 * the air round it, a few sparks, the lines behind something moving, and a connector that stopped at
 * one of those would be pointing at a spark. Lines that touch are one part; the largest part is the
 * thing, and another is kept only when it is a body in its own right.
 */
function bodyOf(lines: readonly Line[], box: Box): Line[] {
  const cells = new Int32Array(LINES * LINES).fill(-1);
  const joined = lines.map((_line, index) => index);
  const rootOf = (index: number): number => {
    let root = index;
    while (joined[root] !== root) root = joined[root] = joined[joined[root]!]!;
    return root;
  };
  lines.forEach(({ points }, index) => {
    for (let i = 2; i < points.length; i += 2) {
      const x0 = ((points[i - 2]! - box.x) / box.w) * LINES, y0 = ((points[i - 1]! - box.y) / box.h) * LINES;
      const x1 = ((points[i]! - box.x) / box.w) * LINES, y1 = ((points[i + 1]! - box.y) / box.h) * LINES;
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
      for (let step = 0; step <= steps; step += 1) {
        const column = Math.floor(x0 + ((x1 - x0) * step) / steps), row = Math.floor(y0 + ((y1 - y0) * step) / steps);
        for (let r = Math.max(0, row - 1); r <= Math.min(LINES - 1, row + 1); r += 1) {
          for (let c = Math.max(0, column - 1); c <= Math.min(LINES - 1, column + 1); c += 1) {
            const cell = r * LINES + c;
            if (cells[cell] === -1) cells[cell] = index;
            else joined[rootOf(index)] = rootOf(cells[cell]!);
          }
        }
      }
    }
  });
  const parts = new Map<number, { left: number; right: number; top: number; bottom: number }>();
  lines.forEach(({ points }, index) => {
    const root = rootOf(index);
    const part = parts.get(root) ?? { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    for (let i = 0; i < points.length; i += 2) {
      part.left = Math.min(part.left, points[i]!);
      part.right = Math.max(part.right, points[i]!);
      part.top = Math.min(part.top, points[i + 1]!);
      part.bottom = Math.max(part.bottom, points[i + 1]!);
    }
    parts.set(root, part);
  });
  const areaOf = (part: { left: number; right: number; top: number; bottom: number }) => (part.right - part.left) * (part.bottom - part.top);
  const largest = Math.max(...[...parts.values()].map(areaOf));
  return lines.filter((_line, index) => {
    const part = parts.get(rootOf(index))!;
    const across = (part.right - part.left) / box.w, down = (part.bottom - part.top) / box.h;
    return areaOf(part) === largest || (Math.min(across, down) >= 0.15 && Math.max(across, down) >= 0.3);
  });
}

/* --------------------------------------------------- what a shape draws -- */

interface Standard {
  ink: Ink;
  /** The box the drawing takes up, in shares of its frame: where a style's drawing goes instead. */
  bounds: Box;
}

const standards = new Map<string, Standard>();
const drawings = new WeakMap<StyleAsset, Ink>();

/** The box a shape's drawing stands in: its glyph, its figure, its tube, or the whole of it. */
function frameOf(rect: BoxLike): Box {
  const band = rect.anchorBand;
  if (!band) return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
  const x = band.left ?? rect.x, y = band.glyphTop ?? band.top;
  return { x, y, w: (band.right ?? rect.x + rect.width) - x, h: (band.foot ?? band.bottom) - y };
}

/** How this app draws a kind of shape, read off one of its usual size with nothing written on it. */
function standardOf(node: DraftNode): Standard {
  const kind = shapeKindOf(node);
  const key = `${node.type}:${kind ?? ''}:${standsBare(node) ? 'bare' : ''}`;
  let known = standards.get(key);
  if (!known) {
    const { serviceKind, componentKind, databaseKind, artifactKind, queueKind, actorKind, actorFrame } = node;
    const like = createNode({ id: 'contact', type: node.type, x: 0, y: 0, text: '', serviceKind, componentKind, databaseKind, artifactKind, queueKind, actorKind, actorFrame });
    const shapes = describeNode(like, describeContext(LIGHT, builtinStyle('clean'))).shapes;
    const band = anchorBandOf(like);
    const frame = frameOf(band ? { ...like, anchorBand: band } : like);
    const bounds = drawnBounds(shapes) ?? frame;
    known = {
      ink: inkOf(linesOf(shapes), frame),
      bounds: { x: (bounds.x - frame.x) / frame.w, y: (bounds.y - frame.y) / frame.h, w: bounds.w / frame.w, h: bounds.h / frame.h },
    };
    standards.set(key, known);
  }
  return known;
}

/** The most of a drawing's width or height that may be loose pieces round the thing it draws. */
const LOOSE_MOST = 0.2;

const nearestOf = (lines: Float32Array): number => lines.reduce((least, depth) => Math.min(least, depth), 1);

/** The ink of a style's drawing, in shares of the drawing's own size. */
function drawingOf(asset: StyleAsset): Ink {
  let known = drawings.get(asset);
  if (!known) {
    const box = { x: 0, y: 0, w: asset.w, h: asset.h };
    const lines: Line[] = [];
    for (const path of asset.paths) {
      // A shadow on the ground is under the thing, not the edge of it.
      if ((path.o ?? 1) < 0.3) continue;
      for (const points of pathLines(path.d)) lines.push({ points, pad: path.stroke ? (path.sw ?? 1.5) / 2 : 0 });
    }
    const all = inkOf(lines, box);
    const body = inkOf(bodyOf(lines, box), box);
    // A megaphone's sound is loose lines too, and all of its far half: a side the body alone would
    // leave this far behind is where the drawing really ends.
    const side = (of: Side) => (nearestOf(body[of]) - nearestOf(all[of]) > LOOSE_MOST ? all[of] : body[of]);
    known = { left: side('left'), right: side('right'), top: side('top'), bottom: side('bottom') };
    drawings.set(asset, known);
  }
  return known;
}

/** Where a style's drawing goes: the box this app's own drawing takes up, as `artShapes` places it. */
function placeOf(asset: StyleAsset, box: Box, look: ResolvedShape, slot: 'glyph' | 'body'): Box {
  if ((look.fit ?? (slot === 'glyph' ? 'contain' : 'stretch')) === 'stretch') return box;
  const scale = Math.min(box.w / asset.w, box.h / asset.h);
  const w = asset.w * scale, h = asset.h * scale;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/**
 * What a connector meets when it reaches `node`, drawn in `style` in the box `rect` with its anchor
 * band. `null` for a shape whose drawing is its box (a card, a note), where the side is the edge
 * already.
 */
export function drawnOf(node: DraftNode, rect: BoxLike, style: ResolvedStyle): Drawn | null {
  const drawn = drawingFor(node, rect, style);
  // A Junction's name is inside it: a line meets the drawing from below as from any other side.
  if (!drawn || node.type === 'ellipse') return drawn;
  const below = rect.anchorBand?.words && rect.anchorBand.reach?.left?.max;
  return {
    ...drawn,
    ...(below === undefined ? {} : { words: { x: rect.x + rect.width / 2, y: rect.y, lines: actorStandingOf({ ...node, width: rect.width, height: rect.height }).words, below } }),
    foot: () => {
      const foot = wordsFoot(node, rect);
      return foot === null ? null : rect.y + foot;
    },
  };
}

function drawingFor(node: DraftNode, rect: BoxLike, style: ResolvedStyle): Drawn | null {
  const look = style.shape(node);
  const slot = look.art ? artSlotOf(node.type, shapeKindOf(node)) : null;
  if (look.art && slot) {
    const frame = frameOf(rect);
    const { bounds } = standardOf(node);
    const box = { x: frame.x + bounds.x * frame.w, y: frame.y + bounds.y * frame.h, w: bounds.w * frame.w, h: bounds.h * frame.h };
    return { ink: drawingOf(look.art), box: placeOf(look.art, box, look, slot) };
  }
  if (node.type === 'queue' && rect.anchorBand) return tubeOf(frameOf(rect));
  if (node.type !== 'ellipse' && rect.anchorBand?.left === undefined) return null;
  return { ink: standardOf(node).ink, box: frameOf(rect) };
}

const tubes = new Lru<string, Ink>(64);

/** A Queue's own drawing: straight along the top and rounded at its ends, by more the bigger it is. */
function tubeOf(box: Box): Drawn {
  const key = `${box.w}x${box.h}`;
  let ink = tubes.get(key);
  if (!ink) {
    const cap = tubeCapOf(box.h, box.w - 1.5);
    const end = Float32Array.from({ length: LINES }, (_, line) => (0.75 + cap * (1 - Math.sqrt(1 - (((line + 0.5) / LINES) * 2 - 1) ** 2))) / box.w);
    ink = { left: end, right: end, top: new Float32Array(LINES) };
    tubes.set(key, ink);
  }
  return { ink, box };
}

/* -------------------------------------------------------- meeting it -- */

/**
 * How far in from a side of the drawing a line at `at` along it runs before it is on what is drawn.
 *
 * To the ink straight ahead, when its arrowhead has room to get there. Where the head would lie over
 * something beside the line first (the gap between a Proxy's plates, the edge of a round thing), or
 * where nothing is ahead at all, only as far as brings the tip beside that: within a pixel of as near
 * as it ever comes. Run on past it, a line went by the tip of a horn and ended lower down, further
 * from the drawing than it began.
 */
function depthAt(lines: Float32Array, at: number, length: number, across: number): number {
  const each = length / LINES;
  const asideOf = (line: number) => Math.abs((line + 0.5) * each - at);
  const middle = Math.max(0, Math.min(LINES - 1, Math.floor(at / each)));
  const reach = Math.ceil(HEAD_HALF / each);
  let room = Infinity;
  for (let line = Math.max(0, middle - reach); line <= Math.min(LINES - 1, middle + reach); line += 1) {
    const aside = line === middle ? 0 : asideOf(line);
    if (aside <= HEAD_HALF) room = Math.min(room, lines[line]! * across + aside * HEAD_SLOPE);
  }
  if (lines[middle]! * across - room < 1.5) return room;
  let near = Infinity;
  for (let line = 0; line < LINES; line += 1) if (lines[line]! < Infinity && lines[line]! * across <= room) near = Math.min(near, asideOf(line) + 1);
  let depth = Infinity;
  for (let line = 0; line < LINES; line += 1) {
    const aside = asideOf(line);
    if (lines[line]! * across <= room && aside <= near) depth = Math.min(depth, lines[line]! * across - Math.sqrt(near * near - aside * aside));
  }
  return depth < Infinity ? Math.max(0, depth) : 0;
}

const INWARD: Record<Side, { x: number; y: number }> = {
  left: { x: 1, y: 0 },
  right: { x: -1, y: 0 },
  top: { x: 0, y: 1 },
  bottom: { x: 0, y: -1 },
};

const round = (value: number) => Math.round(value * 100) / 100;

/** What a line keeps between its end and the words it stops beside, and under. */
const WORDS_GAP = 6;
const FOOT_GAP = 8;
/** Under a name with its kind below it a line ends where it always has: this near is near enough. */
const FOOT_NEAR = 4;

/** `end`, run on to the words under a person at its height: the line of them it is level with, or the
 *  widest of those its arrowhead is. */
function besideWords<T extends { x: number; y: number; side: Side }>(end: T, { box, words }: Drawn): T {
  if (!words) return end;
  const at = end.y - words.y;
  const away = (line: WordLine) => Math.max(line.top - at, at - line.bottom, 0);
  const near = Math.max(HEAD_HALF, Math.min(...words.lines.map(away)));
  const figure = end.y - (box.y + box.h) < HEAD_HALF ? box.w / 2 : 0;
  const half = Math.max(figure, ...words.lines.filter((line) => away(line) <= near).map((line) => line.half)) + WORDS_GAP;
  const x = round(end.side === 'left' ? Math.max(end.x, words.x - half) : Math.min(end.x, words.x + half));
  return x === end.x ? end : { ...end, x };
}

/**
 * `end`, run on until it touches what is drawn. `heading` is the way the line is going as it arrives,
 * for a line that meets its side at an angle; without one it runs straight in. The same point comes
 * back when there is nowhere to run to.
 */
export function touching<T extends { x: number; y: number; side: Side }>(end: T, drawn: Drawn | null, heading?: { x: number; y: number }): T {
  if (!drawn) return end;
  const { ink, box } = drawn;
  const { side } = end;
  const foot = side === 'bottom' ? drawn.foot?.() ?? null : null;
  if (foot !== null) {
    // The room of a line that is not written (a kind it has none of) was left between the two.
    const y = round(foot + FOOT_GAP);
    return end.y - y < FOOT_NEAR || (heading && heading.y > -0.999) ? end : { ...end, y };
  }
  const lines = ink[side];
  if (!lines) return end;
  const upright = side === 'top' || side === 'bottom';
  const across = upright ? box.h : box.w;
  const length = upright ? box.w : box.h;
  // How far in from the drawing's own side a point is, and how far along it.
  const inFrom = (x: number, y: number) => (side === 'left' ? x - box.x : side === 'right' ? box.x + box.w - x : side === 'top' ? y - box.y : box.y + box.h - y);
  const along = (x: number, y: number) => (upright ? x - box.x : y - box.y);
  const limit = across * REACH[side];
  const inward = INWARD[side];
  const straight = heading ? heading.x * inward.x + heading.y * inward.y : 1;
  if (drawn.words && !upright && end.y > drawn.words.below + 0.01) return straight > 0.999 ? besideWords(end, drawn) : end;

  if (straight > 0.999) {
    const move = Math.max(-OUTSIDE, Math.min(limit, depthAt(lines, along(end.x, end.y), length, across)) - inFrom(end.x, end.y));
    if (Math.abs(move) < 0.05) return end;
    // Along the side it stays exactly where it was: a hundredth off, and a level run is not level any
    // more to whatever rounds its corners.
    return upright ? { ...end, y: round(end.y + inward.y * move) } : { ...end, x: round(end.x + inward.x * move) };
  }
  // At an angle, a step at a time: how deep the ink is changes as the line goes along the side.
  if (!heading || straight < 0.2) return end;
  for (let run = 0; run * straight <= limit; run += 0.5) {
    const x = end.x + heading.x * run, y = end.y + heading.y * run;
    if (along(x, y) < 0 || along(x, y) > length) return end;
    if (inFrom(x, y) >= depthAt(lines, along(x, y), length, across)) return run === 0 ? end : { ...end, x: round(x), y: round(y) };
  }
  return end;
}
