/**
 * Connectors' words, kept off one another's lines.
 *
 * The router puts a label or a caption beside its own line, clear of shapes and of that line
 * (`placeLabel`, `clearLabel`), and sees one connector at a time. With a queue to the right of a
 * service and its store below, "sends command to" hung over the bend of the line to the store, and
 * any line that passed behind a caption was cut in two by it.
 *
 * This plan looks once every line is known. Words with another connector's line through them, its
 * arrowhead on them or its words over them step to the other side of their own line or slide along
 * it, whichever is nearer, to a place that is clear of everything. Words with nowhere clear to go stay
 * where they were, and so does every other word and every line. Words standing on a boundary's edge, which
 * their mask breaks, step off it when that takes no more than their own length.
 *
 * Presentation only, like trunks and line jumps: nothing is saved. Memoized on the (nodes, edges)
 * pair, so a connector asks for its own place on every render for nothing, and the place it gets back
 * is the same object until it really changes. Everything that draws a connector's words, or judges
 * how they are drawn, reads its routes through `drawnRoutes` or `withWords`.
 */
import { visibleEdges } from '../document/compensation';
import { categoryOf } from '../document/connectorSemantics';
import { isFloor } from '../document/folding';
import type { DraftEdge, DraftNode } from '../document/types';
import { boundaryHeaderTextBox, sizingContext } from '../nodes/describe';
import { badgeCrowds, badgePoint } from './badgePoint';
import { connectorStack, connectorWords, type WordsContext } from './captionBox';
import { connectorRouteInputs, connectorRoutes } from './connectorRoutes';
import { edgeRoutes, type EdgeRouteInputs, type EdgeRoutes } from './edgeRoutes';
import { labelGroupPlan } from './labelGroups';
import { LABEL_CHIP_HEIGHT, connectorWordsSize } from './labelLayout';
import { MarkGrid, type GridMark } from './markGrid';
import { replyLabelBox, replyLabelPlan, type ReplyShift } from './replyLabels';
import {
  LABEL_ARROW_CLEARANCE,
  LABEL_BEND_CLEARANCE,
  LABEL_CORNER_GAP,
  arrowheadBox,
  bodiesOf,
  captionAwayForLane,
  captionRoom,
  flattenPath,
  flattenedRoute,
  labelChipSide,
  labelLaneOffset,
  labelSideAwayFromResponse,
  responseAwayAt,
  segmentAt,
  segmentCrossesBox,
  straightRuns,
  wordsClearOfLine,
  type PathVertex,
  type Rect,
  type RoutedEdge,
  type Side,
  type StraightRun,
} from './routing';
import { sameRouteGeometryAround, type PlanScope } from './sameGeometry';

/** Where a connector's words go instead of where its own route put them. */
export interface WordsSpot {
  /** The line it is a place on. */
  d: string;
  x: number;
  y: number;
  side: Side;
  room?: number;
  captionAway?: 1 | -1;
  /** How far along the line that is from where the route put them: a gesture draws another line on
   *  every frame, and the words keep this step on it (`withWords`). */
  along: number;
  /** The caption its trunk carries for all of its members, rather than words of its own. */
  trunk?: true;
}

export interface WordsPlan {
  /** Where this connector's words move to; `undefined` for most. */
  spotFor(edgeId: string): WordsSpot | undefined;
}

/** What words keep from another connector's line: about half its stroke, which their mask would shave off. */
const LINE_GAP = 1;
/** What words that move keep from a shape, and from a boundary's edge. */
const SHAPE_GAP = 2;
/** What crossing its own line costs against sliding along it, in the same units... */
const OTHER_SIDE = 12;
/** ...and going to another stretch of it, where the words stop reading as this one's. */
const OTHER_RUN = 40;
/** How far along a stretch from where the words were the places tried are: closer together near by,
 *  where a few units more would be seen. */
const STEP = 4;
const STEPS: readonly number[] = [...Array.from({ length: 6 }, (_, i) => i * STEP), ...Array.from({ length: 19 }, (_, i) => (i + 2) * 12)];
/** A unit at a time, for words that found no place at those: between a shape and a boundary's edge
 *  hardly further apart than the words are long, the one place that held them lay between two. */
const FINE_STEPS: readonly number[] = Array.from({ length: 48 }, (_, i) => i + 1);
/** Looks at the words that found no place: each after the ones that did have moved. */
const PASSES = 3;
/** Past this many connectors the words stay where their routes put them, as line jumps are left out. */
const MAX_EDGES = 1600;

const NONE: WordsPlan = { spotFor: () => undefined };
const NO_SPOTS: ReadonlyMap<string, WordsSpot> = new Map();

/** A connector as it is drawn, for its own words and for everybody else's. */
interface Line {
  edge: DraftEdge;
  inputs: EdgeRouteInputs;
  routes: EdgeRoutes;
  points: readonly PathVertex[];
  ctx: WordsContext;
  /** How far its reply's words were slid. */
  shift: ReplyShift | undefined;
  /** What its words and all that goes with them take where its route puts them (`connectorStack`)... */
  home: readonly Rect[];
  /** ...and where they are now. */
  boxes: readonly Rect[];
  /** What others' words keep off: all of it but its own words... */
  marks: readonly Mark[];
  /** ...those where its route puts them... */
  spoken: readonly Mark[];
  /** ...and where they are now. */
  words: readonly Mark[];
  /** A label of its own rather than a relationship caption. */
  label: boolean;
  /** The trunk these words are the one caption of, drawn at the same point by every member. */
  trunk?: string;
  /** Where the route put them: its own label point, or its trunk's. */
  at: { x: number; y: number; side: Side; room?: number };
  /** Whether the first of `boxes` is the words', rather than something that hangs from them. */
  worded: boolean;
  /** Its stretches, listed the first time a place on them is asked for. */
  ground?: Ground;
  /** What it was told each time its words asked for a place. */
  answers: { -readonly [ask in keyof typeof ASKS]?: Answer };
}

/** A place for words, and what they put there once they are. */
interface Found {
  spot: WordsSpot;
  boxes: readonly Rect[];
  marks?: readonly Mark[];
}

/** What a line was told when its words asked for a place, with everything that was read for it. */
interface Answer {
  found: Found | undefined;
  around: Around;
  /** Where its words were. */
  boxes: readonly Rect[];
  /** The shapes near its line, and the inputs they were listed from. */
  shapes: readonly Rect[];
  inputs: EdgeRouteInputs;
  /** What stood in the way at each place that was turned down. */
  against: readonly Mark[];
}

/** What words keep off besides the grid's marks and the shapes their own line was routed round. */
interface Around {
  /** What draws an edge of its own, with a title or without. */
  frames: readonly DraftNode[];
  /** Where branches leave their trunks: words that move keep off those, their own trunk's too. */
  forks: readonly { x: number; y: number }[];
}

/** What `placesFor` reads of a line, whatever it is asked. */
interface Ground {
  /** How far along the line its words are. */
  from: number;
  /** The stretch it shares with its trunk (`sharedStretch`). */
  shared: readonly [number, number] | null;
  runs: readonly { run: StraightRun; mine: boolean; high: number; sides: readonly Side[]; usual: Side; middle: number; start: number }[];
}

/** One thing words must keep off: a stretch of a line, an arrowhead, or other words. `beside` is what
 *  a trunk's member shows at its own label point, which stays when the trunk's caption goes. */
interface Mark extends GridMark {
  line: Line;
  kind: 'stretch' | 'head' | 'words' | 'beside' | 'reply' | 'reply-words';
}

interface Place {
  x: number;
  y: number;
  side: Side;
  room?: number;
  along: number;
  cost: number;
}

const holds = (box: Rect, point: { x: number; y: number }) => point.x > box.x && point.x < box.x + box.width && point.y > box.y && point.y < box.y + box.height;
const overlaps = (a: Rect, b: Rect, gap = 0) =>
  a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
/** Whether there is anything between the two: they do not so much as touch. */
const apart = (a: Rect, b: Rect) => a.x > b.x + b.width || b.x > a.x + a.width || a.y > b.y + b.height || b.y > a.y + a.height;
const grown = (box: Rect, by: number): Rect => ({ x: box.x - by, y: box.y - by, width: box.width + by * 2, height: box.height + by * 2 });
/** Whether the edge of `frame` runs through `box`. */
const onEdgeOf = (frame: Rect, box: Rect) =>
  overlaps(frame, box) && (box.x < frame.x || box.y < frame.y || box.x + box.width > frame.x + frame.width || box.y + box.height > frame.y + frame.height);
const around = (a: { x: number; y: number }, b: { x: number; y: number }): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });

/** Where `route` puts its words: beside its own line, or on its trunk's stem for all of its members. */
function wordsPoint(route: RoutedEdge, trunk: boolean): Line['at'] {
  const room = trunk ? route.trunkLabelRoom : route.labelRoom;
  const at = trunk && route.trunkLabel ? { ...route.trunkLabel, side: route.trunkLabelSide ?? route.labelSide } : { x: route.labelX, y: route.labelY, side: route.labelSide };
  return room === undefined ? at : { ...at, room };
}

/** Whether `mark` is in the way of `line`'s words in `box`; `near` is that box with `LINE_GAP` round it. */
function inTheWay(mark: Mark, line: Line, box: Rect, near: Rect): boolean {
  // Its own line is `wordsClearOfLine`'s to judge; its own reply is another line to its words.
  if (mark.line === line && mark.kind !== 'reply' && mark.kind !== 'reply-words') return false;
  // Every member of a trunk draws its caption, at one place.
  if (line.trunk && mark.kind === 'words' && mark.line.trunk === line.trunk) return false;
  if (mark.kind !== 'stretch' && mark.kind !== 'reply') return overlaps(mark.box, box);
  return apart(mark.box, near) ? false : segmentCrossesBox(mark.a, mark.b, near);
}

/** Which side of its line the words are on now. */
function sideOf(line: Line): Side {
  return line.label ? line.at.side : labelSideAwayFromResponse(line.at.side, captionAwayForLane(line.trunk ? 0 : line.ctx.lane, 0));
}

/** `route` with its words at `place`. */
function movedTo(route: RoutedEdge, place: Pick<WordsSpot, 'x' | 'y' | 'side' | 'room' | 'captionAway' | 'trunk'>): RoutedEdge {
  if (place.trunk) {
    const { trunkLabelRoom: _there, captionAway: _then, ...rest } = route;
    return {
      ...rest,
      trunkLabel: { x: place.x, y: place.y },
      trunkLabelSide: place.side,
      ...(place.room !== undefined ? { trunkLabelRoom: place.room } : {}),
      ...(place.captionAway ? { captionAway: place.captionAway } : {}),
    };
  }
  const { labelRoom: _there, captionAway: _then, ...rest } = route;
  return {
    ...rest,
    labelX: place.x,
    labelY: place.y,
    labelSide: place.side,
    ...(place.room !== undefined ? { labelRoom: place.room } : {}),
    ...(place.captionAway ? { captionAway: place.captionAway } : {}),
  };
}

/** The spot a place stands for. A caption's side is said outright, over the side its lane would give
 *  it; beside a reply both renderers choose the side, away from the reply's line. */
function spotAt(line: Line, place: Place): WordsSpot {
  const { x, y, side, room, along } = place;
  const said = !line.label && !line.routes.response;
  return {
    d: line.routes.request.d,
    x, y, side, along,
    ...(room !== undefined ? { room } : {}),
    ...(said ? { captionAway: side === 'top' || side === 'left' ? 1 as const : -1 as const } : {}),
    ...(line.trunk ? { trunk: true as const } : {}),
  };
}

/** What `line`'s words and all that goes with them would take at `spot`; nothing where some of it
 *  would be cut short there, or left out. */
function boxesAt(line: Line, spot: WordsSpot): readonly Rect[] | null {
  const boxes = boxesOf(line, { ...line.routes, request: movedTo(line.routes.request, spot) }, spot.trunk === true);
  return boxes.length === line.boxes.length && boxes[0]!.width >= line.boxes[0]!.width - 1 ? boxes : null;
}

/** The boxes that move together: a connector's whole stack, or a trunk's one caption. */
function boxesOf(line: Pick<Line, 'edge' | 'ctx' | 'inputs'>, routes: EdgeRoutes, trunk: boolean): Rect[] {
  if (!trunk) return connectorStack(line.edge, routes, line.ctx, line.inputs).boxes;
  const words = connectorWords(line.edge, routes, line.ctx);
  return words ? [words.box] : [];
}

/** How far each vertex is along the line. */
function distances(points: readonly PathVertex[]): number[] {
  const at = [0];
  for (let i = 1; i < points.length; i += 1) at.push(at[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
  return at;
}

/** The stretch a connector shares with the rest of its trunk, as distances along its line: words of
 *  its own beside that would read as all of theirs. */
function sharedStretch(line: Line, at: readonly number[]): readonly [number, number] | null {
  const { trunkLabel, branchStart } = line.routes.request;
  if (line.trunk || !trunkLabel) return null;
  // The trunk's label is at the middle of the stem, which runs from the shape they all share.
  const shape = line.points[branchStart ? 0 : line.points.length - 1]!;
  const stem = 2 * Math.hypot(trunkLabel.x - shape.x, trunkLabel.y - shape.y);
  const end = at[at.length - 1]!;
  return branchStart ? [0, stem] : [end - stem, end];
}

/** How far the places looked at first go: words nearly always find room within it, and the rest of
 *  the line is only listed for those that don't. Short of `OTHER_RUN`, so all are on their own stretch. */
const NEARBY = 36;

/** Its stretches, and where along it the words are now. */
function groundOf(line: Line): Ground {
  const { points, at: here } = line;
  const own = segmentAt(points, here);
  const at = distances(points);
  const from = at[own]! + Math.hypot(here.x - points[own]!.x, here.y - points[own]!.y);
  const now = sideOf(line);
  const runs = straightRuns(points).map((run) => {
    const a = points[run.from]!;
    const b = points[run.to]!;
    const mine = run.from <= own && own + 1 <= run.to;
    const upright = Math.abs(b.y - a.y) > Math.abs(b.x - a.x);
    const sides: readonly Side[] = upright ? ['right', 'left'] : ['top', 'bottom'];
    return {
      run,
      mine,
      high: run.length - LABEL_BEND_CLEARANCE - (run.to === points.length - 1 ? LABEL_ARROW_CLEARANCE : 0),
      sides,
      usual: sides.includes(now) ? now : line.label ? sides[0]! : upright ? 'right' as const : 'bottom' as const,
      middle: mine ? from - at[run.from]! : run.length / 2,
      start: at[run.from]!,
    };
  });
  return { from, shared: sharedStretch(line, at), runs };
}

/** `placesFor`, the near ones listed first and the rest only if they are asked for. */
function* nearestPlaces(line: Line, most: () => number, steps: readonly number[]): Generator<Place> {
  yield* placesFor(line, -1, Math.min(NEARBY, most()), steps);
  if (most() > NEARBY) yield* placesFor(line, NEARBY, most(), steps);
}

/** Everywhere the words could go along their own line for more than `over` and no more than `most`, nearest first. */
function placesFor(line: Line, over: number, most: number, steps: readonly number[]): Place[] {
  const { points, at: here } = line;
  const { from, shared, runs } = (line.ground ??= groundOf(line));
  const now = sideOf(line);
  const places: Place[] = [];
  for (const { run, mine, high, sides, usual, middle, start } of runs) {
    // Past its stem a trunk is one member's line, not theirs all.
    if (!mine && (line.trunk || most < OTHER_RUN)) continue;
    const a = points[run.from]!;
    const b = points[run.to]!;
    for (const step of steps) {
      if (mine && step > most) break;
      for (let way = step === 0 ? 1 : -1; way <= 1; way += 2) {
        const along = middle + way * step;
        const stays = mine && step === 0;
        if (!stays && (along < LABEL_BEND_CLEARANCE || along > high)) continue;
        const where = start + along;
        if (!stays && shared && where > shared[0] && where < shared[1]) continue;
        const moved = where - from;
        const cost = Math.abs(moved) + (mine ? 0 : OTHER_RUN);
        if (cost > most || cost + OTHER_SIDE <= over) continue;
        const x = stays ? here.x : a.x + ((b.x - a.x) * along) / run.length;
        const y = stays ? here.y : a.y + ((b.y - a.y) * along) / run.length;
        const room = stays || line.trunk ? here.room : captionRoom(points, run, { x, y });
        for (const side of sides) {
          const whole = side === usual ? cost : cost + OTHER_SIDE;
          if (whole <= over || whole > most || (stays && side === now)) continue;
          places.push({ x, y, side, room, along: moved, cost: whole });
        }
      }
    }
  }
  return places.sort((one, other) => one.cost - other.cost);
}

/** The side of the line the words at `place` are drawn on: beside a reply, the one away from it. */
function drawnSide(line: Line, place: Place): Side {
  const { request, response } = line.routes;
  if (!response) return place.side;
  // A trunk's caption goes by where its member's own words are, wherever it stands itself.
  const away = responseAwayAt(line.trunk ? request : { labelX: place.x, labelY: place.y, labelSide: place.side }, response, line.ctx.lane);
  return line.label ? labelChipSide(place.side, away) : labelSideAwayFromResponse(place.side, captionAwayForLane(line.trunk ? 0 : line.ctx.lane, away));
}

/** The point of the words' box that stays where it is on each side of a line, however big the box:
 *  how far across it, and how far down. */
const HELD: Record<Side, readonly [number, number]> = { right: [0, 0.5], left: [1, 0.5], bottom: [0.5, 0], top: [0.5, 1] };
/** More than two ways of working out one box ever differ by, and less than anything drawn. */
const ROUNDING = 1e-6;

/** Where an ask looks: anywhere along the line, or, for words that only stand on a boundary's edge, no
 *  further than it takes to be off it. */
const ASKS = {
  anywhere: { stepOff: false, steps: STEPS },
  off: { stepOff: true, steps: STEPS },
  offFinely: { stepOff: true, steps: FINE_STEPS },
} as const;

const marksOf = (line: Line, kind: Mark['kind'], boxes: readonly (Rect | null | undefined)[]): Mark[] =>
  boxes.flatMap((box) => (box ? [{ line, kind, a: box, b: box, box }] : []));
const stretchesOf = (line: Line, kind: Mark['kind'], points: readonly PathVertex[]): Mark[] =>
  points.slice(1).map((b, i) => ({ line, kind, a: points[i]!, b, box: around(points[i]!, b) }));

/** A connector as its route draws it, its words still where that puts them; nothing where it draws no line. */
function lineOf(edge: DraftEdge, inputs: EdgeRouteInputs, routes: EdgeRoutes, ctx: WordsContext, shift: ReplyShift | undefined): Line | null {
  const points = flattenedRoute(routes.request.d);
  if (points.length < 2) return null;
  const { words, boxes } = connectorStack(edge, routes, ctx, inputs);
  const trunk = words?.collapsed ? inputs.spine?.id : undefined;
  const home = trunk ? [words!.box] : boxes;
  const line: Line = {
    edge, inputs, routes, points, ctx, shift, home,
    boxes: home,
    marks: [],
    spoken: [],
    words: [],
    worded: trunk !== undefined || (words !== null && boxes[0] === words.box),
    label: words?.label ?? false,
    at: wordsPoint(routes.request, trunk !== undefined),
    ...(trunk ? { trunk } : {}),
    answers: {},
  };
  line.spoken = marksOf(line, 'words', home);
  line.marks = [
    ...stretchesOf(line, 'stretch', points),
    ...(routes.response ? stretchesOf(line, 'reply', flattenedRoute(routes.response.d)) : []),
    ...(edge.directed ? marksOf(line, 'head', [arrowheadBox(points)]) : []),
    ...(trunk ? marksOf(line, 'beside', boxes) : []),
    ...marksOf(line, 'reply-words', [replyLabelBox(edge, routes, shift)]),
  ];
  return line;
}

/** Whether `line` is what `lineOf` would make again. A route that is the same object was worked out
 *  from the same shapes (`edgeRoutes`); one worked out again because a shape near it moved mostly
 *  comes out as it was. */
function drawnAsBefore(line: Line, edge: DraftEdge, inputs: EdgeRouteInputs, routes: EdgeRoutes, ctx: WordsContext, shift: ReplyShift | undefined): boolean {
  if (line.edge !== edge || line.ctx.lane !== ctx.lane || line.ctx.source !== ctx.source || line.ctx.target !== ctx.target || line.ctx.group !== ctx.group) return false;
  if (line.shift?.x !== shift?.x || line.shift?.y !== shift?.y) return false;
  if (line.routes === routes) return true;
  if (line.routes.request.d !== routes.request.d) return false;
  const drawn = ({ source, target, spine }: EdgeRouteInputs, by: EdgeRoutes) => JSON.stringify([source, target, spine?.id, by]);
  return drawn(line.inputs, line.routes) === drawn(inputs, routes);
}

/** Everywhere `line`'s words could stand: beside parallel connectors they stand further off their
 *  line, and words cut short to fit where they are may be laid out whole somewhere else. */
function reachOf(line: Line): Rect {
  const lane = labelLaneOffset(line.routes.request.source.side, line.routes.request.target.side, line.ctx.lane);
  const whole = connectorWordsSize(line.inputs.label, line.inputs.caption).width - (line.worded ? line.boxes[0]!.width : 0);
  const beside = LABEL_BEND_CLEARANCE + Math.abs(lane.x + lane.y) + Math.max(0, whole);
  return grown(boundsOf(line.points), line.boxes.reduce((sum, box) => sum + Math.max(box.width, box.height), beside));
}

/** What its words must not cover of the shapes it joins and the ones it was routed round. */
function shapesNear(line: Line): Rect[] {
  const reach = reachOf(line);
  return [line.inputs.source, line.inputs.target, ...line.inputs.obstacles].flatMap(bodiesOf).filter((shape) => overlaps(shape, reach));
}

const sameBoxes = (a: readonly Rect[], b: readonly Rect[]) =>
  a === b || (a.length === b.length && a.every((box, i) => box.x === b[i]!.x && box.y === b[i]!.y && box.width === b[i]!.width && box.height === b[i]!.height));

const sameAround = (a: Around, b: Around) =>
  a.frames.length === b.frames.length && a.frames.every((frame, i) => frame === b.frames[i])
  && a.forks.length === b.forks.length && a.forks.every((fork, i) => fork.x === b.forks[i]!.x && fork.y === b.forks[i]!.y);

/**
 * The canvas's last plan, for the next one to start from. One edit changes a few connectors, and
 * asking for a place is most of what a plan costs: a line drawn as it was keeps the answer it got
 * while that is what it would be told again (`askFor`). Only the diagram on screen is kept, and only
 * its last plan. A passing plan, such as a suggestion's, starts from it too and writes nothing back.
 */
let kept: { lines: ReadonlyMap<string, Line>; around: Around } | null = null;

function compute(nodes: readonly DraftNode[], edges: readonly DraftEdge[], scope: PlanScope): Map<string, WordsSpot> {
  const before = kept;
  if (scope === 'canvas') kept = null;
  const spots = new Map<string, WordsSpot>();
  const frames = nodes.filter(framed);
  if (edges.length + frames.length < 2 || edges.length > MAX_EDGES) return spots;
  const doc = { nodes, edges };
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const groups = labelGroupPlan(nodes, edges, scope);
  const replies = replyLabelPlan(nodes, edges, scope);
  const drawn = new Map<string, Line>();
  const lines: Line[] = [];
  const grid = new MarkGrid<Mark>();
  const forks: { x: number; y: number }[] = [];
  for (const edge of edges) {
    // A portal draws no line across the diagram, and its words ride with its own stubs.
    if (edge.portal) continue;
    const inputs = connectorRouteInputs(edge, doc, scope, byId);
    if (!inputs) continue;
    const routes = edgeRoutes(inputs, scope);
    const ctx: WordsContext = { lane: inputs.lane, source: categoryOf(byId.get(edge.source)!), target: categoryOf(byId.get(edge.target)!), group: groups.groupFor(edge.id) };
    const shift = replies.shiftFor(edge.id);
    const was = before?.lines.get(edge.id);
    const line = was && drawnAsBefore(was, edge, inputs, routes, ctx, shift) ? was : lineOf(edge, inputs, routes, ctx, shift);
    if (!line) continue;
    Object.assign(line, { inputs, routes, boxes: line.home, words: line.spoken });
    for (const mark of line.marks) grid.add(mark);
    for (const mark of line.words) grid.add(mark);
    if (routes.request.branchStart) forks.push(routes.request.branchStart);
    drawn.set(edge.id, line);
    // A label a group shares is placed by its own plan (`labelGroups.ts`).
    if (line.boxes.length > 0 && !ctx.group) lines.push(line);
  }
  const now: Around = { frames, forks };
  const around = before && sameAround(before.around, now) ? before.around : now;
  if (scope === 'canvas') {
    // A line that is gone lets go of what stood in its way, or each would hold on to the ones before it.
    for (const [id, line] of before?.lines ?? []) if (drawn.get(id) !== line) line.answers = {};
    kept = { lines: drawn, around };
  }

  const met = (line: Line, box: Rect, against?: Set<Mark>) => {
    const near = grown(box, LINE_GAP);
    const mark = grid.find(near, (one) => inTheWay(one, line, box, near));
    if (mark) against?.add(mark);
    return mark !== undefined;
  };
  const crowded = (line: Line) => line.boxes.some((box) => met(line, box));
  const onEdge = (line: Line) => frames.some((frame) => line.boxes.some((box) => onEdgeOf(frame, box)));
  // In id order, so two people looking at one diagram see the same words move.
  const members = trunkMembers(lines);
  const speaking = lines.filter((line) => !line.trunk || members.get(line.trunk)![0] === line).sort((a, b) => (a.edge.id < b.edge.id ? -1 : 1));
  let waiting = speaking.filter(crowded);
  if (waiting.length === 0 && !speaking.some(onEdge)) return spots;

  const titles = titlesOf(nodes);
  /** The nearest clear place for `line`'s words along it, if there is one. */
  const findPlace = (line: Line, { stepOff, steps }: (typeof ASKS)[keyof typeof ASKS], shapes: readonly Rect[], against: Set<Mark>): Found | undefined => {
    const { width, height } = line.boxes[0]!;
    const reach = reachOf(line);
    const headers = titles.filter((title) => overlaps(title, reach));
    const splits = forks.filter((fork) => holds(reach, fork));
    const edgesNear = frames.filter((frame) => onEdgeOf(frame, reach));
    const head = arrowheadBox(line.points);
    // A flow's step number stands here, and takes the words off a connector that has them there.
    const badge = badgePoint(line.routes.request, line.edge.routing);
    // Clear of everything but nearer its own bends, a fork or a shape than words usually stand: taken
    // only where nothing better is, and still better than a line through them.
    let tight: Found | undefined;
    // The nearest place that has everything but a boundary's edge through it, and how much further
    // one without is worth.
    let across: Found | undefined;
    const further = Math.max(...line.boxes.map((box) => Math.max(box.width, box.height))) / 2 + SHAPE_GAP + STEP;
    let furthest = stepOff ? further : Infinity;
    const clear = (box: Rect) => !shapes.some((shape) => overlaps(box, shape)) && !headers.some((title) => overlaps(box, title)) && !met(line, box, against);
    // Most places are no good however the words are laid out there, so each is asked first about the
    // least they ever take. Where that box is held is learnt from the first one laid out on that side.
    const held: Partial<Record<Side, { x: number; y: number }>> = {};
    const least = { width: width - 1, height: line.label ? Math.min(height, LABEL_CHIP_HEIGHT) : height };
    for (const place of nearestPlaces(line, () => furthest, steps)) {
      if (place.cost > furthest) break;
      // Somewhere tighter, the words would only be cut short instead.
      if (place.room !== undefined && place.room !== line.at.room && place.room < width) continue;
      const side = drawnSide(line, place);
      const by = held[side];
      if (by) {
        const box = {
          x: place.x + by.x - HELD[side][0] * least.width + ROUNDING,
          y: place.y + by.y - HELD[side][1] * least.height + ROUNDING,
          width: least.width - ROUNDING * 2,
          height: least.height - ROUNDING * 2,
        };
        if (stepOff && edgesNear.some((frame) => onEdgeOf(frame, grown(box, SHAPE_GAP)))) continue;
        if (!clear(box)) continue;
      }
      const spot = spotAt(line, place);
      const boxes = boxesAt(line, spot);
      if (!boxes) continue;
      if (!by && line.worded) held[side] = { x: boxes[0]!.x + HELD[side][0] * boxes[0]!.width - place.x, y: boxes[0]!.y + HELD[side][1] * boxes[0]!.height - place.y };
      if (!boxes.every(clear)) continue;
      const own = segmentAt(line.points, place);
      const stands = (box: Rect) =>
        !shapes.some((shape) => overlaps(box, shape, SHAPE_GAP)) && !splits.some((fork) => holds(grown(box, LABEL_CORNER_GAP), fork)) && wordsClearOfLine(box, line.points, own, head);
      if (!badgeCrowds(badge, place) && boxes.every(stands)) {
        if (!edgesNear.some((frame) => boxes.some((box) => onEdgeOf(frame, grown(box, SHAPE_GAP))))) return { spot, boxes };
        if (!across) [across, furthest] = [{ spot, boxes }, Math.min(furthest, place.cost + further)];
        continue;
      }
      const fits = (box: Rect) => !(head && overlaps(box, head)) && wordsClearOfLine(grown(box, LINE_GAP - LABEL_CORNER_GAP), line.points, own, null);
      if (!tight && boxes.every(fits)) tight = { spot, boxes };
    }
    return stepOff ? undefined : across ?? tight;
  };
  // What a passing plan's lines are told holds for its own diagram, not for the canvas's next one.
  const passing = scope === 'canvas' ? null : new Map<Line, Line['answers']>();
  const answersOf = (line: Line): Line['answers'] => {
    if (!passing) return line.answers;
    const own = passing.get(line) ?? { ...line.answers };
    passing.set(line, own);
    return own;
  };
  /** `findPlace`, or what it said last time where it would say the same: whatever stood in the way of a
   *  nearer place still does, and nothing has come to stand where the words were told to go. */
  const askFor = (line: Line, ask: keyof typeof ASKS): Found | undefined => {
    const answers = answersOf(line);
    const last = answers[ask];
    const stood = last?.boxes === line.boxes;
    const shapes = last && stood && last.inputs === line.inputs ? last.shapes : shapesNear(line);
    if (last && stood && last.around === around && sameBoxes(last.shapes, shapes) && last.against.every((mark) => grid.has(mark)) && !last.found?.boxes.some((box) => met(line, box))) {
      last.inputs = line.inputs;
      return last.found;
    }
    const against = new Set<Mark>();
    let found = findPlace(line, ASKS[ask], shapes, against);
    // The same place again is the same marks again, so nobody near it has to ask because of it.
    if (found && last?.found && sameSpot(found.spot, last.found.spot)) found = last.found;
    answers[ask] = { found, around, boxes: line.boxes, shapes, inputs: line.inputs, against: [...against] };
    return found;
  };
  /** Moves `line`'s words, and those of every connector that shares them, where they were told to go; whether they were. */
  const moveWords = (line: Line, ask: keyof typeof ASKS): boolean => {
    const found = askFor(line, ask);
    if (!found) return false;
    for (const mover of line.trunk ? members.get(line.trunk)! : [line]) {
      spots.set(mover.edge.id, { ...found.spot, d: mover.routes.request.d });
      for (const mark of mover.words) grid.remove(mark);
      mover.boxes = found.boxes;
      mover.words = [];
    }
    // One caption, drawn at one place by all of a trunk's members.
    line.words = found.marks ??= marksOf(line, 'words', found.boxes);
    for (const mark of line.words) grid.add(mark);
    return true;
  };
  // Words that moved may have made way for others, or left the one place others were waiting for.
  for (let pass = 0; pass < PASSES; pass += 1) {
    const stuck = waiting.filter((line) => crowded(line) && !moveWords(line, 'anywhere'));
    if (stuck.length === 0 || stuck.length === waiting.length) break;
    waiting = stuck;
  }
  for (const line of speaking) if (onEdge(line) && !crowded(line) && !moveWords(line, 'off')) moveWords(line, 'offFinely');
  return spots;
}

/** What draws an edge of its own round other shapes. */
const framed = (node: DraftNode) => isFloor(node) || node.type === 'sequence';

/** Every trunk's members that show its caption, the one with the shortest stem first: a place found on
 *  that is on them all. */
function trunkMembers(lines: readonly Line[]): Map<string, Line[]> {
  const stem = (line: Line) => {
    const own = segmentAt(line.points, line.at);
    return straightRuns(line.points).find((run) => run.from <= own && own + 1 <= run.to)?.length ?? 0;
  };
  const members = new Map<string, Line[]>();
  for (const line of lines) {
    if (!line.trunk) continue;
    const list = members.get(line.trunk);
    if (list) list.push(line);
    else members.set(line.trunk, [line]);
  }
  for (const list of members.values()) {
    const lengths = new Map(list.map((line) => [line, stem(line)]));
    list.sort((a, b) => lengths.get(a)! - lengths.get(b)! || (a.edge.id < b.edge.id ? -1 : 1));
  }
  return members;
}

function boundsOf(points: readonly PathVertex[]): Rect {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Every boundary's title, where it is drawn: words may have to cross a boundary's edge, never its name. */
function titlesOf(nodes: readonly DraftNode[]): Rect[] {
  const boundaries = nodes.filter(isFloor);
  if (boundaries.length === 0) return [];
  const ctx = sizingContext();
  return boundaries.flatMap((node) => {
    const text = boundaryHeaderTextBox(node, ctx);
    return text ? [{ x: node.x + text.x, y: node.y + text.y, width: text.width, height: text.height }] : [];
  });
}

/** Whether every boundary keeps its place, its size and its name, which `sameRouteGeometryAround` does not ask. */
function sameFrames(a: readonly DraftNode[], b: readonly DraftNode[]): boolean {
  return a.every((node, i) => {
    const next = b[i]!;
    return node === next || (!framed(node) && !framed(next)) || (node.x === next.x && node.y === next.y && node.width === next.width && node.height === next.height && node.text === next.text && node.boundaryPreset === next.boundaryPreset);
  });
}

/** Built at module level so the plan holds only its spots, never the planner's scratch data (the rule
 *  `planOf` in `crossings.ts` records). */
function planOf(spots: ReadonlyMap<string, WordsSpot>): WordsPlan {
  return spots.size === 0 ? NONE : { spotFor: (edgeId) => spots.get(edgeId) };
}

const cache = new WeakMap<readonly DraftNode[], WeakMap<readonly DraftEdge[], WordsPlan>>();
let last: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[]; plan: WordsPlan } | null = null;
let lastSpots: ReadonlyMap<string, WordsSpot> = NO_SPOTS;

const sameSpot = (a: WordsSpot, b: WordsSpot) =>
  a.d === b.d && a.x === b.x && a.y === b.y && a.side === b.side && a.room === b.room && a.captionAway === b.captionAway && a.along === b.along && a.trunk === b.trunk;

/** Where each connector's words move to so that nothing of another connector runs through them. */
export function wordsPlan(nodes: readonly DraftNode[], edges: readonly DraftEdge[], scope: PlanScope = 'canvas'): WordsPlan {
  edges = visibleEdges(edges);
  const byNodes = cache.get(nodes);
  const cached = byNodes?.get(edges);
  if (cached) return cached;
  let plan: WordsPlan;
  if (last && last.edges === edges && sameRouteGeometryAround(last.nodes, nodes, edges) && sameFrames(last.nodes, nodes)) {
    plan = last.plan;
  } else {
    const spots = compute(nodes, edges, scope);
    // The same place as last time is handed back as the same object: a connector subscribes to it.
    if (scope === 'canvas') {
      for (const [id, spot] of spots) {
        const was = lastSpots.get(id);
        if (was && sameSpot(was, spot)) spots.set(id, was);
      }
      lastSpots = spots;
    }
    plan = planOf(spots);
  }
  if (scope === 'canvas') last = { nodes, edges, plan };
  if (byNodes) byNodes.set(edges, plan);
  else cache.set(nodes, new WeakMap([[edges, plan]]));
  return plan;
}

/** The same step along the line a gesture is drawing, on the same side of it; the route's own place
 *  where that is no longer a stretch the words can stand beside. */
function carried(route: RoutedEdge, spot: WordsSpot): RoutedEdge {
  const points = flattenPath(route.d);
  if (points.length < 2 || (spot.trunk && !route.trunkLabel)) return route;
  const here = wordsPoint(route, spot.trunk === true);
  const own = segmentAt(points, here);
  const at = distances(points);
  const along = at[own]! + Math.hypot(here.x - points[own]!.x, here.y - points[own]!.y) + spot.along;
  const upright = spot.side === 'left' || spot.side === 'right';
  for (const run of straightRuns(points)) {
    const [a, b] = [points[run.from]!, points[run.to]!];
    const from = along - at[run.from]!;
    if (from < 0 || from > run.length || upright !== Math.abs(b.y - a.y) > Math.abs(b.x - a.x)) continue;
    const point = { x: a.x + ((b.x - a.x) * from) / run.length, y: a.y + ((b.y - a.y) * from) / run.length };
    return movedTo(route, { ...point, side: spot.side, captionAway: spot.captionAway, trunk: spot.trunk, room: spot.trunk ? here.room : captionRoom(points, run, point) });
  }
  return route;
}

/** `routes` with their words where the plan puts them. */
export function withWords(routes: EdgeRoutes, spot: WordsSpot | undefined): EdgeRoutes {
  if (!spot) return routes;
  const { request } = routes;
  return { ...routes, request: spot.d === request.d ? movedTo(request, spot) : carried(request, spot) };
}

/** A connector's routes as every renderer draws them, its words included. */
export function drawnRoutes(
  edge: DraftEdge,
  doc: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] },
  scope: PlanScope,
  byId?: ReadonlyMap<string, DraftNode>,
): EdgeRoutes | null {
  const routes = connectorRoutes(edge, doc, scope, byId);
  return routes && withWords(routes, wordsPlan(doc.nodes, doc.edges, scope).spotFor(edge.id));
}
