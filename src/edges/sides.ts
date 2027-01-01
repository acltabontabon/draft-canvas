/**
 * Which side of its shapes an automatic end uses, decided with the rest of the diagram in view.
 *
 * `chooseSides` looks at two shapes and nothing else: the pair of facing sides across the wider gap.
 * On a diagram someone is still drawing that is often the wrong answer — the line it gives crosses
 * three others, or is blocked and has to be searched round a shape — while leaving from the bottom
 * instead of the right would have been one clean elbow. Fixing that by hand, connector by connector,
 * is the busywork this plan removes.
 *
 * It is a repair, not a restyle:
 *
 * - Only a line with something wrong is looked at: it crosses another connector, it meets one head-on,
 *   it is drawn through a shape, or it had to be searched for (`pathfinder.ts`). A line that is already
 *   clean is never touched, so a tidy diagram draws exactly as it did.
 * - Only automatic ends move, and only to another side. A pin keeps its side and point (the pin
 *   contract in `routing.ts`); hand-placed bends, trunks, parallel pairs, shared labels, and straight
 *   and curved lines stay as they are, and are only ever routed around.
 * - Every other pair of sides is drawn the quick way and kept only when it is clear of every shape.
 *   The best one replaces the line when it is better by `MARGIN` on one scale: length, plus
 *   `BEND_COST` a bend, `CROSS_COST` for each connector it crosses and `SHARED_COST` for each it
 *   would be drawn on top of or would meet head-on.
 * - Lines are settled in id order, each against the others as they now stand, for `PASSES` rounds.
 *   Each change lowers the diagram's total on that scale, so the rounds converge and the same diagram
 *   always settles the same way.
 *
 * Presentation only, like trunks and line jumps: nothing is saved. `endpoints.ts` asks for the sides
 * once it has placed every end where the shapes alone put it — those are the lines judged here — and
 * places the moved ends again among their new neighbours; everything downstream (tracks, labels, line
 * jumps, export) follows from there with no knowledge of this plan. A gesture's frames draw a moving
 * shape's lines the quick way, as they always have, and the drop settles them. Within a budget
 * (`MAX_TRIALS`, `MAX_SEARCH`) it stops early, in the same place every time.
 */

import { sameBand } from '../document/queueGeometry';
import { isFloor } from '../document/folding';
import type { DraftEdge, DraftNode, EdgeAnchor, Side } from '../document/types';
import { routingPlan } from './bundles';
import { labelLook } from './labelLook';
import { obstaclesForEdge } from './obstacles';
import { BEND_COST, type Point } from './pathfinder';
import { anchorPoint, flattenPath, laneIndex, rectOf, routeBetween, type EdgeSpine, type Rect, type RouteAnchors, type RoutedEdge } from './routing';
import type { PlanScope } from './sameGeometry';
import { stepPolyline } from './waypoints';

/** The sides chosen for a connector's automatic ends; an end left where `chooseSides` put it is absent. */
export interface EdgeSides {
  source?: Side;
  target?: Side;
}

const SIDES: readonly Side[] = ['right', 'left', 'bottom', 'top'];
/** What crossing another connector costs, in pixels of run: a line may go about this far out of its
 *  way, or turn twice more, to stay clear of one. Line jumps keep a crossing readable, so not more. */
const CROSS_COST = 100;
/** What running along another connector costs: two lines drawn as one can't be told apart, which is
 *  worse than crossing. `separation.ts` parts most that remain; it can't part them all. */
const SHARED_COST = 300;
/** Closer than this, two parallel runs read as one line; past `SHARED_RUN` of it they are one (`separation.ts`). */
const SAME_LINE = 6;
const SHARED_RUN = 30;
/** Two shapes closer than this leave no room between them for one line to turn towards each: in a wider
 *  gap `separation.ts` turns both off before they meet, and neither needs another side for it. */
const NARROW_GAP = 72;
/** A line through a shape is never preferred to one that is clear. */
const BLOCKED_COST = 100_000;
/** How much better another pair of sides must be before a line leaves the one it has. */
const MARGIN = 30;
/** Rounds of settling. The second lets a line answer the moves the first one made. */
const PASSES = 2;
const NONE: ReadonlyMap<string, EdgeSides> = new Map();
/** Routes tried per plan, across all lines: beyond it the rest stay as they are. */
const MAX_TRIALS = 1500;
/** Search work the plan may spend drawing blocked lines as the router will (`edgeRoutes.ts`'s `COMMIT_POPS`). */
const MAX_SEARCH = 400_000;
/** Two segments meeting this close to either's end touch rather than cross. */
const TOUCH = 2;

/** One connector's request line as the plan sees it. */
interface Line {
  edge: DraftEdge;
  /** The corners of a stepped line; a straight or curved one, flattened. */
  points: Point[];
  left: number;
  top: number;
  right: number;
  bottom: number;
  sourceSide: Side;
  targetSide: Side;
  /** Length plus bends — `pathfinder.ts`'s scale. */
  cost: number;
  blocked: boolean;
  /** The router had to search for this line: it is clear, and usually longer than it need be. */
  searched: boolean;
  /** Lines drawn as one on purpose (a trunk's members) cross another line once, not once each. */
  group?: string;
  /** Its own number in the grid's cells (`nextStamp`). */
  stamp: number;
  /** The cells its segments are filed in, once they have been (`filingOf`). */
  filing?: readonly number[];
  /** What it met of the others when it was last looked at, in each round of settling. */
  met?: Met[];
}

/** What a line meets of the others, and what that was read from: the same while that is the same. */
interface Met {
  /** How many places it crosses them in, how many of them it runs along, and how many it meets head-on. */
  crossings: number;
  shared: number;
  headOn: number;
  /** The grid's cells it runs through, and what each held (`stampAt`). */
  cells: readonly number[];
  stamps: readonly number[];
}

/** What one connector is drawn between, and everything worked out from that alone. */
interface Memo {
  sourceRect: Rect;
  targetRect: Rect;
  obstacles: readonly Rect[];
  lane: number;
  spine: EdgeSpine | undefined;
  /** Where `endpoints.ts` placed its ends on the sides the shapes alone give them. */
  spread: RouteAnchors | undefined;
  /** The line as `chooseSides` and the pins draw it the quick way, checked against the shapes. */
  quick: Line;
  /** The same line searched for (`pathfinder.ts`), once a blocked quick one has been, and the work it took. */
  searched?: { line: Line; work: number };
  /** The line from other sides, by `source|target`: `null` where that line is not clear. */
  trials: Map<string, Line | null>;
  /** The lines of the memo this one replaced: most run where they did. */
  before?: Pick<Memo, 'quick' | 'searched' | 'trials'>;
}

/**
 * A connector's lines depend on its own two shapes and the shapes near it, not on the rest of the
 * diagram — so they are kept per connector and drawn again only when one of those moves. Without it
 * every move of one shape redrew every line of a large diagram, and tried their other sides, to
 * settle the handful that could have changed. What a line meets of the others is kept with it too,
 * while the same ones run past it (`Met`).
 */
const memos = new WeakMap<DraftEdge, Memo>();

/**
 * The sides to draw each connector's automatic ends on, for the ones the plan moved. `spreadFor` is
 * where `endpoints.ts` places every end on the sides the shapes alone give it: the lines as they are
 * drawn before this plan, which is what it judges and what every other side is weighed against.
 */
export function chooseEdgeSides(
  nodes: readonly DraftNode[],
  edges: readonly DraftEdge[],
  scope: PlanScope,
  spreadFor: (edgeId: string) => RouteAnchors | undefined,
): ReadonlyMap<string, EdgeSides> {
  if (edges.length < 2) return NONE;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const spines = routingPlan(nodes, edges, scope);
  const lanes = laneIndex(edges);
  const sharedLabels = sharedLabelKeys(edges);
  const ordered = [...edges].sort(byEdgeId);
  const isFree = (edge: DraftEdge) => {
    if (edge.routing !== 'smoothstep' || edge.waypoints?.length || (edge.sourceAnchor && edge.targetAnchor)) return false;
    if (spines.spineFor(edge.id) || (lanes.get(edge.id)?.count ?? 1) !== 1) return false;
    const look = labelLook(edge);
    return !(look && sharedLabels.has(`${edge.source}:${look}`));
  };
  // Nothing the plan may move: no line needs drawing to find that out.
  if (!ordered.some(isFree)) return NONE;

  const lines: Line[] = [];
  const memoOf: Memo[] = [];
  const free: boolean[] = [];
  let searchSpent = 0;
  for (const edge of ordered) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source || !target || source === target || isFloor(source) || isFloor(target)) continue;
    const spine = spines.spineFor(edge.id);
    const memo = memoFor(edge, rectOf(source), rectOf(target), obstaclesForEdge(nodes, edge.source, edge.target, scope), lanes.get(edge.id)?.offset ?? 0, spine, spreadFor(edge.id));
    // A blocked line is searched for while the plan has budget, as the router will draw it — spent
    // in id order, whether or not the answer was already known, so a plan never depends on what an
    // earlier one happened to work out.
    let base = memo.quick;
    if (base.blocked && searchSpent < MAX_SEARCH) {
      const found = searchedLine(memo, edge);
      searchSpent += found.work;
      base = found.line;
    }
    lines.push(spine ? { ...base, filing: (base.filing ??= filingOf(base)), group: spine.id } : base);
    memoOf.push(memo);
    free.push(isFree(edge));
  }

  const drawn = [...lines];
  const grid = gridOf(lines);
  let trials = 0;
  for (let pass = 0; pass < PASSES && trials < MAX_TRIALS; pass += 1) {
    let moved = false;
    for (let i = 0; i < lines.length && trials < MAX_TRIALS; i += 1) {
      if (!free[i]) continue;
      const line = lines[i]!;
      const memo = memoOf[i]!;
      const met = metBy(line, lines, grid, pass);
      // Nothing wrong with it: left exactly as drawn.
      if (!line.blocked && !line.searched && met.crossings === 0 && met.headOn === 0) continue;
      const current = line.cost + costOf(met) + (line.blocked ? BLOCKED_COST : 0);
      let best: Line | null = null;
      let bestScore = current - MARGIN;
      // A pinned end has its one side; an automatic end may take any. One turned away from the other
      // shape is a long way round, and wins only when what it clears is worth that much line.
      for (const sourceSide of line.edge.sourceAnchor ? [line.edge.sourceAnchor.side] : SIDES) {
        for (const targetSide of line.edge.targetAnchor ? [line.edge.targetAnchor.side] : SIDES) {
          if (sourceSide === line.sourceSide && targetSide === line.targetSide) continue;
          // No line from these sides can be shorter than straight across with the turns they force.
          if (leastCost(memo, line.edge, sourceSide, targetSide) >= bestScore) continue;
          if (trials >= MAX_TRIALS) break;
          trials += 1;
          const candidate = trial(memo, line.edge, sourceSide, targetSide);
          // A candidate is only ever a clear, quick line: never one that needs a search of its own.
          if (!candidate || candidate.cost >= bestScore) continue;
          const score = candidate.cost + costOf(metBy(candidate, lines, grid, pass));
          if (score < bestScore) {
            best = candidate;
            bestScore = score;
          }
        }
      }
      if (best) {
        lines[i] = best;
        place(grid, i, line, best);
        moved = true;
      }
    }
    if (!moved) break;
  }

  // Only what the plan changed: an end it left alone is placed as it always was.
  const chosen = new Map<string, EdgeSides>();
  lines.forEach((line, i) => {
    const before = drawn[i]!;
    const sides: EdgeSides = {};
    if (!line.edge.sourceAnchor && line.sourceSide !== before.sourceSide) sides.source = line.sourceSide;
    if (!line.edge.targetAnchor && line.targetSide !== before.targetSide) sides.target = line.targetSide;
    if (sides.source || sides.target) chosen.set(line.edge.id, sides);
  });
  return chosen;
}

const byEdgeId = (a: DraftEdge, b: DraftEdge) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** `source:look` for every label that two or more connectors leaving one shape share: those leave
 *  as one (`labelGroups.ts`), which a change of side would break up. */
function sharedLabelKeys(edges: readonly DraftEdge[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const edge of edges) {
    const look = labelLook(edge);
    if (!look) continue;
    const key = `${edge.source}:${look}`;
    if (seen.has(key)) shared.add(key);
    else seen.add(key);
  }
  return shared;
}

/** A connector's memo, drawn again only when what it is drawn between has changed. */
function memoFor(edge: DraftEdge, sourceRect: Rect, targetRect: Rect, obstacles: readonly Rect[], lane: number, spine: EdgeSpine | undefined, spread: RouteAnchors | undefined): Memo {
  const known = memos.get(edge);
  if (
    known
    && known.lane === lane
    && sameRect(known.sourceRect, sourceRect)
    && sameRect(known.targetRect, targetRect)
    && sameRects(known.obstacles, obstacles)
    && sameSpine(known.spine, spine)
    && sameAnchor(known.spread?.source, spread?.source)
    && sameAnchor(known.spread?.target, spread?.target)
  ) {
    return known;
  }
  const anchors = { source: edge.sourceAnchor, target: edge.targetAnchor };
  const route = routeBetween(sourceRect, targetRect, edge.routing, { anchors, waypoints: edge.waypoints, lane, obstacles, spine, spread, fallback: false, answered: edge.hasResponse, wordless: true });
  const memo: Memo = {
    sourceRect,
    targetRect,
    obstacles,
    lane,
    spine,
    spread,
    quick: lineOf(edge, route),
    trials: new Map(),
  };
  // A trunk's line is counted with the trunk's others: only as itself while it is of the same one.
  if (known && known.spine?.id === spine?.id) {
    memo.before = { quick: known.quick, searched: known.searched, trials: known.trials };
    memo.quick = unlessSame(known.quick, memo.quick);
  }
  memos.set(edge, memo);
  return memo;
}

/** A blocked connector's line as the router's search draws it. */
function searchedLine(memo: Memo, edge: DraftEdge): { line: Line; work: number } {
  if (memo.searched) return memo.searched;
  const route = routeBetween(memo.sourceRect, memo.targetRect, edge.routing, {
    anchors: { source: edge.sourceAnchor, target: edge.targetAnchor },
    waypoints: edge.waypoints,
    lane: memo.lane,
    obstacles: memo.obstacles,
    spine: memo.spine,
    spread: memo.spread,
    answered: edge.hasResponse,
    wordless: true,
  });
  memo.searched = { line: unlessSame(memo.before?.searched?.line, lineOf(edge, route)), work: Math.max(route.work, 1) };
  return memo.searched;
}

/** `line`, or `before` where it runs exactly as that did: what `before` meets, and what others meet
 *  of it, is known already. */
function unlessSame(before: Line | null | undefined, line: Line): Line {
  const same = before
    && before.sourceSide === line.sourceSide && before.targetSide === line.targetSide
    && before.cost === line.cost && before.blocked === line.blocked && before.searched === line.searched
    && before.points.length === line.points.length
    && before.points.every((p, i) => p.x === line.points[i]!.x && p.y === line.points[i]!.y);
  return same ? before : line;
}

const sameAnchor = (a: EdgeAnchor | undefined, b: EdgeAnchor | undefined) => a === b || (a !== undefined && b !== undefined && a.side === b.side && a.offset === b.offset);
export const sameRect = (a: Rect, b: Rect) => a === b || (a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && sameBand(a.anchorBand, b.anchorBand));
export const sameRects = (a: readonly Rect[], b: readonly Rect[]) => a === b || (a.length === b.length && a.every((rect, i) => sameRect(rect, b[i]!)));
const sameSpine = (a: EdgeSpine | undefined, b: EdgeSpine | undefined) =>
  a === b || (a !== undefined && b !== undefined && a.id === b.id && a.hub === b.hub && a.hubSide === b.hubSide && a.trunkGap === b.trunkGap && a.corridor === b.corridor && a.count === b.count);

function lineOf(edge: DraftEdge, route: RoutedEdge): Line {
  const corners = edge.routing === 'smoothstep' ? stepPolyline(route.d) : [];
  const points = corners.length >= 2 ? corners : flattenPath(route.d).map(({ x, y }) => ({ x, y }));
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  let cost = 0;
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i]!;
    left = Math.min(left, p.x);
    top = Math.min(top, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
    if (i) cost += Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y);
  }
  if (corners.length >= 2) cost += Math.max(0, corners.length - 2) * BEND_COST;
  return {
    edge,
    points,
    left,
    top,
    right,
    bottom,
    sourceSide: route.source.side,
    targetSide: route.target.side,
    cost,
    blocked: route.status === 'blocked' || route.status === 'budget',
    searched: route.work > 0 && route.status === 'clear',
    stamp: nextStamp(),
  };
}

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/**
 * Where an end is tried on `side`: a pin where it is pinned; an end that stays on its side, on its
 * point there; one that moves, from the middle of its new side — `endpoints.ts` places it among its
 * neighbours once it is chosen.
 */
function trialAnchor(side: Side, pin: EdgeAnchor | undefined, placed: EdgeAnchor | undefined): EdgeAnchor {
  return pin ?? (placed?.side === side ? placed : { side, offset: 0.5 });
}

/** The least a line between these two sides could cost: straight across, with the turns the pair forces. */
function leastCost(memo: Memo, edge: DraftEdge, sourceSide: Side, targetSide: Side): number {
  const from = anchorPoint(memo.sourceRect, sourceSide, trialAnchor(sourceSide, edge.sourceAnchor, memo.spread?.source).offset);
  const to = anchorPoint(memo.targetRect, targetSide, trialAnchor(targetSide, edge.targetAnchor, memo.spread?.target).offset);
  const bends = sourceSide === targetSide ? 2 : sourceSide === OPPOSITE[targetSide] ? 0 : 1;
  return Math.abs(from.x - to.x) + Math.abs(from.y - to.y) + bends * BEND_COST;
}

/** A connector drawn from other sides, the quick way — or `null` when that line is not clear. */
function trial(memo: Memo, edge: DraftEdge, sourceSide: Side, targetSide: Side): Line | null {
  const key = `${sourceSide}|${targetSide}`;
  const known = memo.trials.get(key);
  if (known !== undefined) return known;
  const route = routeBetween(memo.sourceRect, memo.targetRect, 'smoothstep', {
    anchors: { source: trialAnchor(sourceSide, edge.sourceAnchor, memo.spread?.source), target: trialAnchor(targetSide, edge.targetAnchor, memo.spread?.target) },
    obstacles: memo.obstacles,
    fallback: false,
    wordless: true,
  });
  const line = route.status === 'clear' ? unlessSame(memo.before?.trials.get(key), lineOf(edge, route)) : null;
  memo.trials.set(key, line);
  return line;
}

/**
 * Cell size for the grid the lines are bucketed in, as `crossings.ts` buckets segments: about the gap
 * between two shapes, so most segments sit in one or two cells.
 */
const CELL = 256;
/** How far round a segment its cells reach: past `SAME_LINE`, and past the pixel a "level" run may
 *  slope by, so a run another one is drawn along always shares a cell with it. */
const CELL_PAD = SAME_LINE + 2;

/**
 * Every line's segments by grid cell, so "which lines could this one cross, or run along" reads the
 * cells it passes through instead of every line in the diagram. On a large diagram that question was
 * asked of every line, for each line and for each other pair of sides one tried — most of what a
 * drop cost, and it grew with the square of the connectors.
 *
 * It only narrows the question. Two segments that cross, or one drawn along the other, are within
 * `CELL_PAD` of each other, so each is filed in a cell the other passes through; and every line it
 * names is then counted whole, exactly as before — the same crossings and runs, the same sides chosen.
 * A line the plan moves is filed again under a new version, and its old entries are passed over.
 */
interface LineGrid {
  cells: Map<number, LineCell>;
  version: number[];
  /** Which query last named each line, so a line met in several cells is named once. */
  seen: number[];
  query: number;
}

interface LineCell {
  /** In threes: a line's number, the number of one of its segments, and the line's version. */
  entries: number[];
  /** The stamps of the lines filed here now, added up, one for each segment. */
  stamp: number;
}

let scattered = 0;
/** The next of a fixed run of numbers with nothing in common, 32 bits each (Mulberry32). */
function scatter(): number {
  scattered = (scattered + 0x6d2b79f5) | 0;
  let t = Math.imul(scattered ^ (scattered >>> 15), scattered | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

/** A number for a line to go by, 40 bits of it: two sets of lines whose numbers add up alike are the
 *  same set, and thousands of them add up exactly. */
const nextStamp = (): number => scatter() * 0x100 + (scatter() >>> 24);

/** What cell `key` holds, as one number: the same again while it holds the same lines. */
const stampAt = (grid: LineGrid, key: number) => grid.cells.get(key)?.stamp ?? 0;

/** Grid cells as one number, so a lookup allocates no string. Cells are far inside ±32768. */
const cellKey = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768);

/**
 * How many times a line was asked which lines it could cross or run along, how many it was then
 * compared with, and how many cell entries the lines were filed under — counted, not timed, so
 * `tests/edge-sides.test.ts` can hold the plan to comparing a line with its neighbours as a diagram
 * grows, and a long line to the cells along it, on any machine.
 */
export const sidePlanWork = { queries: 0, compared: 0, filed: 0 };

function gridOf(lines: readonly Line[]): LineGrid {
  const grid: LineGrid = { cells: new Map(), version: lines.map(() => 0), seen: lines.map(() => -1), query: 0 };
  lines.forEach((line, index) => enter(grid, index, line));
  return grid;
}

/**
 * How many pieces a segment is filed in: one, its whole box, unless it spans more than a cell both
 * ways. A slanted segment's box is mostly cells it never comes near: a straight connector between
 * far-apart shapes was filed in every one of them, (width / CELL) × (height / CELL) cells, and a drop
 * with one 100,000 units across spent most of its time and 20 MB on it. In pieces no longer than a
 * cell it is filed only along its length.
 *
 * Nothing is missed. A segment that spans a cell both ways is neither level nor upright, so it never
 * runs along another line (`sharedRunsOf`); it can only cross one, at a point on one of its pieces and
 * far inside that piece's box grown by `CELL_PAD`, so in a cell the piece is filed in. Level and
 * upright runs are filed by their whole box, exactly as before.
 */
function piecesOf(p: Point, q: Point): number {
  const dx = Math.abs(q.x - p.x);
  const dy = Math.abs(q.y - p.y);
  return dx > CELL && dy > CELL ? Math.ceil(Math.max(dx, dy) / CELL) : 1;
}

/** Where a line's segments are filed: in every cell its box, or each of its pieces' boxes (`piecesOf`),
 *  grown by `CELL_PAD`, covers. In twos: the cell, and the segment's number. */
function filingOf({ points }: Line): number[] {
  const filing: number[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i - 1]!;
    const q = points[i]!;
    const pieces = piecesOf(p, q);
    // Neighbouring pieces' boxes overlap, and the segment is filed in a cell once.
    const filed = pieces > 1 ? new Set<number>() : null;
    for (let piece = 0; piece < pieces; piece += 1) {
      // The first piece starts and the last ends exactly where the segment does.
      const ax = piece === 0 ? p.x : p.x + ((q.x - p.x) * piece) / pieces;
      const ay = piece === 0 ? p.y : p.y + ((q.y - p.y) * piece) / pieces;
      const bx = piece === pieces - 1 ? q.x : p.x + ((q.x - p.x) * (piece + 1)) / pieces;
      const by = piece === pieces - 1 ? q.y : p.y + ((q.y - p.y) * (piece + 1)) / pieces;
      const x0 = Math.floor((Math.min(ax, bx) - CELL_PAD) / CELL);
      const x1 = Math.floor((Math.max(ax, bx) + CELL_PAD) / CELL);
      const y0 = Math.floor((Math.min(ay, by) - CELL_PAD) / CELL);
      const y1 = Math.floor((Math.max(ay, by) + CELL_PAD) / CELL);
      for (let cx = x0; cx <= x1; cx += 1) {
        for (let cy = y0; cy <= y1; cy += 1) {
          const key = cellKey(cx, cy);
          if (filed?.has(key)) continue;
          filed?.add(key);
          filing.push(key, i);
        }
      }
    }
  }
  return filing;
}

function enter(grid: LineGrid, index: number, line: Line): void {
  const version = grid.version[index]!;
  const filing = (line.filing ??= filingOf(line));
  for (let k = 0; k < filing.length; k += 2) {
    const cell = grid.cells.get(filing[k]!);
    if (cell) {
      cell.entries.push(index, filing[k + 1]!, version);
      cell.stamp += line.stamp;
    } else grid.cells.set(filing[k]!, { entries: [index, filing[k + 1]!, version], stamp: line.stamp });
  }
  sidePlanWork.filed += filing.length / 2;
}

/** Line `index` was `before` and is now `line`: its old entries go stale, and it is filed where it runs now. */
function place(grid: LineGrid, index: number, before: Line, line: Line): void {
  const filing = before.filing ?? [];
  for (let k = 0; k < filing.length; k += 2) grid.cells.get(filing[k]!)!.stamp -= before.stamp;
  grid.version[index] = grid.version[index]! + 1;
  enter(grid, index, line);
}

/** The lines `line` could cross or be drawn along: those with a segment that comes within `CELL_PAD`
 *  of one of its own — its own line too, which every count leaves out. Only a stepped line is ever
 *  asked (`isFree`, `trial`): its segments are level or upright, so each one's box is the cells it
 *  passes through. `cells` gathers those. */
function nearby(grid: LineGrid, line: Line, lines: readonly Line[], cells: Set<number>): number[] {
  const query = (grid.query += 1);
  const found: number[] = [];
  const { points } = line;
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i - 1]!;
    const q = points[i]!;
    const left = Math.min(p.x, q.x);
    const right = Math.max(p.x, q.x);
    const top = Math.min(p.y, q.y);
    const bottom = Math.max(p.y, q.y);
    for (let cx = Math.floor(left / CELL); cx <= Math.floor(right / CELL); cx += 1) {
      for (let cy = Math.floor(top / CELL); cy <= Math.floor(bottom / CELL); cy += 1) {
        const key = cellKey(cx, cy);
        cells.add(key);
        const cell = grid.cells.get(key)?.entries;
        if (!cell) continue;
        for (let k = 0; k < cell.length; k += 3) {
          const index = cell[k]!;
          if (cell[k + 2] !== grid.version[index] || grid.seen[index] === query) continue;
          const other = lines[index]!.points;
          const b0 = other[cell[k + 1]! - 1]!;
          const b1 = other[cell[k + 1]!]!;
          if (Math.max(b0.x, b1.x) + CELL_PAD < left || Math.min(b0.x, b1.x) - CELL_PAD > right) continue;
          if (Math.max(b0.y, b1.y) + CELL_PAD < top || Math.min(b0.y, b1.y) - CELL_PAD > bottom) continue;
          grid.seen[index] = query;
          found.push(index);
        }
      }
    }
  }
  sidePlanWork.queries += 1;
  sidePlanWork.compared += found.length;
  return found;
}

const costOf = ({ crossings, shared, headOn }: Met): number => crossings * CROSS_COST + (shared + headOn) * SHARED_COST;

/** What `line` meets of the others as they stand now, in round `pass`. */
function metBy(line: Line, lines: readonly Line[], grid: LineGrid, pass: number): Met {
  const kept = (line.met ??= []);
  // As the round before had it, unless a line that runs past it has moved since.
  for (const met of [kept[pass], kept[0]]) if (met?.cells.every((key, i) => stampAt(grid, key) === met.stamps[i])) return met;
  const read = new Set<number>();
  const near = nearby(grid, line, lines, read);
  const cells = [...read];
  return (kept[pass] = { crossings: crossingsOf(line, lines, near), shared: sharedRunsOf(line, lines, near), headOn: headOnWith(line, lines, near), cells, stamps: cells.map((key) => stampAt(grid, key)) });
}

/** How many places `line` crosses the other connectors' lines — of `near`, the ones it could. */
function crossingsOf(line: Line, lines: readonly Line[], near: readonly number[]): number {
  const { points, left, top, right, bottom } = line;
  let count = 0;
  let grouped: Set<string> | null = null;
  for (const index of near) {
    const other = lines[index]!;
    if (other.edge === line.edge) continue;
    if (other.left > right || other.right < left || other.top > bottom || other.bottom < top) continue;
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const minX = Math.min(a.x, b.x);
      const maxX = Math.max(a.x, b.x);
      const minY = Math.min(a.y, b.y);
      const maxY = Math.max(a.y, b.y);
      for (let j = 1; j < other.points.length; j += 1) {
        const c = other.points[j - 1]!;
        const d = other.points[j]!;
        // Segments whose boxes don't meet cannot cross: the rest are tested exactly.
        if (Math.max(c.x, d.x) < minX || Math.min(c.x, d.x) > maxX || Math.max(c.y, d.y) < minY || Math.min(c.y, d.y) > maxY) continue;
        const at = crossing(a, b, c, d);
        if (!at) continue;
        if (!other.group) {
          count += 1;
          continue;
        }
        // A trunk's members overlay each other: one crossing, however many of them pass here.
        const key = `${other.group}:${Math.round(at.x)}:${Math.round(at.y)}`;
        grouped ??= new Set();
        if (!grouped.has(key)) {
          grouped.add(key);
          count += 1;
        }
      }
    }
  }
  return count;
}

/**
 * How many other lines `candidate` runs along — of `near`, the ones it could. Two lines leaving one
 * side of one shape share their first stretch only until `endpoints.ts` spreads them, so that stretch
 * is not counted.
 */
function sharedRunsOf(candidate: Line, lines: readonly Line[], near: readonly number[]): number {
  const points = candidate.points;
  let count = 0;
  for (const index of near) {
    const other = lines[index]!;
    if (other.edge === candidate.edge) continue;
    if (other.left > candidate.right + SAME_LINE || other.right < candidate.left - SAME_LINE || other.top > candidate.bottom + SAME_LINE || other.bottom < candidate.top - SAME_LINE) continue;
    const firstTogether = sameEnd(candidate, 'source', other);
    const lastTogether = sameEnd(candidate, 'target', other);
    let shared = 0;
    for (let i = 1; i < points.length; i += 1) {
      const a0 = points[i - 1]!;
      const a1 = points[i]!;
      const level = Math.abs(a0.y - a1.y) < 1;
      if (!level && Math.abs(a0.x - a1.x) >= 1) continue;
      const mine = i === 1 ? firstTogether : i === points.length - 1 ? lastTogether : null;
      for (let j = 1; j < other.points.length; j += 1) {
        if (mine !== null && (mine === 'source' ? j === 1 : j === other.points.length - 1)) continue;
        const b0 = other.points[j - 1]!;
        const b1 = other.points[j]!;
        if (level) {
          if (Math.abs(b0.y - b1.y) >= 1 || Math.abs(a0.y - b0.y) >= SAME_LINE) continue;
          shared += Math.max(0, Math.min(Math.max(a0.x, a1.x), Math.max(b0.x, b1.x)) - Math.max(Math.min(a0.x, a1.x), Math.min(b0.x, b1.x)));
        } else {
          if (Math.abs(b0.x - b1.x) >= 1 || Math.abs(a0.x - b0.x) >= SAME_LINE) continue;
          shared += Math.max(0, Math.min(Math.max(a0.y, a1.y), Math.max(b0.y, b1.y)) - Math.max(Math.min(a0.y, a1.y), Math.min(b0.y, b1.y)));
        }
      }
    }
    if (shared > SHARED_RUN) count += 1;
  }
  return count;
}

/**
 * How many other lines `line` meets head-on in a gap too narrow to part them: each ends at a shape of its
 * own, the two shapes face each other, and the last stretches run over one another between them. However
 * short that is, it reads as one arrow between those two shapes, which nobody drew. Topics stacked in a
 * cluster are that close, and one line came up to the upper one just where another went down to the lower.
 */
function headOnWith(line: Line, lines: readonly Line[], near: readonly number[]): number {
  let count = 0;
  for (const index of near) {
    const other = lines[index]!;
    if (other.edge === line.edge) continue;
    if (ENDS.some((mine) => sameEnd(line, mine, other) === null && ENDS.some((its) => sameEnd(other, its, line) === null && faceToFace(lastStretch(line, mine), lastStretch(other, its))))) count += 1;
  }
  return count;
}

const ENDS = ['source', 'target'] as const;

/** A line's stretch at one end, from its shape outwards. */
const lastStretch = ({ points }: Line, end: 'source' | 'target'): [Point, Point] =>
  end === 'source' ? [points[0]!, points[1]!] : [points[points.length - 1]!, points[points.length - 2]!];

/** Whether two stretches lead towards each other's start along one line, across a narrow gap, and pass. */
function faceToFace([a, b]: [Point, Point], [c, d]: [Point, Point]): boolean {
  const run = (along: 'x' | 'y', across: 'x' | 'y') => {
    if (Math.abs(a[across] - b[across]) >= 1 || Math.abs(c[across] - d[across]) >= 1 || Math.abs(a[across] - c[across]) >= SAME_LINE) return false;
    const way = Math.sign(c[along] - a[along]);
    return Math.abs(c[along] - a[along]) < NARROW_GAP && (b[along] - a[along]) * way > 0 && (c[along] - d[along]) * way > 0 && (b[along] - d[along]) * way > 0;
  };
  return run('y', 'x') || run('x', 'y');
}

/** Which end of `other` leaves the same side of the same shape as `line`'s `role` end, if either does. */
function sameEnd(line: Line, role: 'source' | 'target', other: Line): 'source' | 'target' | null {
  const nodeId = role === 'source' ? line.edge.source : line.edge.target;
  const side = role === 'source' ? line.sourceSide : line.targetSide;
  if (other.edge.source === nodeId && other.sourceSide === side) return 'source';
  if (other.edge.target === nodeId && other.targetSide === side) return 'target';
  return null;
}

/** Where two segments cross, clear of both their ends — lines that only touch (two leaving one
 *  point, one ending on another's corner) do not cross. */
function crossing(a: Point, b: Point, c: Point, d: Point): Point | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denom;
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / denom;
  // Off either segment altogether: no crossing, as the margins below would also say.
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  const lenR = Math.hypot(rx, ry);
  const lenS = Math.hypot(sx, sy);
  if (t * lenR < TOUCH || (1 - t) * lenR < TOUCH || u * lenS < TOUCH || (1 - u) * lenS < TOUCH) return null;
  return { x: a.x + t * rx, y: a.y + t * ry };
}
