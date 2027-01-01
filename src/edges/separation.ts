/**
 * Parallel tracks for connectors that would otherwise run on top of each other.
 *
 * Two stepped connectors between different shapes often take the same corridor — the midline between
 * two columns, the clear lane past a tall shape — and drew one line over the other, so neither could
 * be followed. This plan finds those shared stretches and moves each line's run onto its own track,
 * `SPACING` apart, the way a person would draw them.
 *
 * It is a checked change, not a rule applied blindly:
 *
 * - Only a stepped line's **inner** runs move, never its first or last (where it leaves and meets a
 *   shape — `endpoints.ts` decides those), and only runs long enough to round both corners.
 * - A first or last run that lies along another line is cleared by moving the run it turns into: two
 *   lines that come at each other along one row turn off it before they meet (`partEnds`).
 * - Lines drawn as one on purpose stay together: a trunk's members and connectors sharing a label.
 *   A request and its reply need distinct rails. Bent, straight and curved lines, and trunks, never
 *   move; another line may move clear of them.
 * - A run drawn along the edge of a Boundary, or through its title, is moved off it (`leaveBoundaries`): a
 *   Boundary is no obstacle, but a line on its edge can't be told from the edge.
 * - Runs in one corridor are ordered by which way each turns at its two ends, so lines that leave on
 *   the same side stay on that side and the shift adds no crossing it can avoid.
 * - Every shifted line is checked whole before it is kept: its neighbouring runs still turn the same
 *   way with room for their corners, it touches no shape, it lies along other lines no further in all
 *   than it did, and crossings among it and the lines it passes do not go up. A corridor that fails is tried once more at
 *   `NARROW_SPACING`, then left as it was and recorded in `skipped`.
 *
 * Presentation only, like trunks and line jumps: nothing is saved. Built once per document change from
 * the routes before separation (`rawRouteInputs`) and memoized like `routingPlan`; within budgets
 * (`MAX_RUNS`, `MAX_MEMBERS`, `MAX_WORK`) it stops early and the same diagram always stops in the same
 * place.
 */

import type { DraftEdge, DraftNode } from '../document/types';
import { BESIDE_LINE, boundaryLines, lineAlong, type BoundaryLines } from './boundaryLines';
import { routingPlan } from './bundles';
import { edgeRoutes, rawRouteInputs } from './edgeRoutes';
import { labelLook } from './labelLook';
import { polylineClear, type Box, type Point } from './pathfinder';
import { flattenPath, ownBlockers, roundedStepPath, shiftRuns, type Track } from './routing';
import { sameRouteGeometry, type PlanScope } from './sameGeometry';
import { stepPolyline } from './waypoints';

export interface EdgeTracks {
  request?: readonly Track[];
  response?: readonly Track[];
}

export interface SeparationPlan {
  tracksFor(edgeId: string): EdgeTracks | undefined;
  /** Corridors left as they were, because no separation passed its checks or the budget ran out. */
  skipped: number;
}

const SPACING = 10;
const NARROW_SPACING = 6;
/** Closer than this, two parallel runs read as one line. */
const SAME_LINE = 6;
/** Runs within this of each other belong to one corridor, however they chain. */
const CORRIDOR = 3 * SAME_LINE;
/** Two runs share a stretch when they overlap this far along it. */
const MIN_OVERLAP = 8;
/** A run must be this long to move: room to round both its corners (radius 10) and a little more. */
const MIN_RUN = 24;
/** The runs either side of a moved one must keep this much: their corners still round. */
const MIN_LEG = 20;
/** How far apart two lines coming at each other along one row turn off it: the wider, then the least. */
const HEAD_ON = [20, 10] as const;
/** A reply's run follows its request's when it runs this near beside it. */
const REPLY_BESIDE = 40;
const MAX_RUNS = 20_000;
const MAX_MEMBERS = 24;
const MAX_WORK = 200_000;

interface Line {
  key: string;
  edge: DraftEdge;
  role: 'request' | 'response';
  corners: Point[];
  movable: boolean;
  /** What the line may not touch: the shapes it was routed around and its own two ends. */
  blockers: readonly Box[];
  spine?: string;
  label?: string;
  bounds: Box;
  /** What it has to do with the lines it was measured against, as both run now (`pairOf`). */
  pairs?: Map<Line, Pair>;
}

/** How far two lines run along each other, and how often they cross, under a shared stretch too. */
interface Pair {
  of: readonly Point[];
  and: readonly Point[];
  shared: number;
  crossings: number;
}

interface Run {
  line: Line;
  index: number;
  horizontal: boolean;
  coord: number;
  from: number;
  to: number;
  movable: boolean;
}

const EMPTY: SeparationPlan = { tracksFor: () => undefined, skipped: 0 };
const NO_TRACKS: ReadonlyMap<string, EdgeTracks> = new Map();
const cache = new WeakMap<readonly DraftNode[], WeakMap<readonly DraftEdge[], SeparationPlan>>();
const transientCache = new WeakMap<readonly DraftNode[], WeakMap<readonly DraftEdge[], SeparationPlan>>();
let last: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[]; plan: SeparationPlan } | null = null;
const interned = new Map<string, EdgeTracks>();
const MAX_INTERNED = 8192;

export function separationPlan(nodes: readonly DraftNode[], edges: readonly DraftEdge[], scope: PlanScope = 'canvas'): SeparationPlan {
  const known = (scope === 'canvas' ? cache : transientCache).get(nodes)?.get(edges) ?? cache.get(nodes)?.get(edges);
  if (known) return known;
  const previous = last;
  const reusable = previous && previous.edges === edges && sameRouteGeometry(previous.nodes, nodes, edges) ? previous.plan : null;
  const plan = reusable ?? compute(nodes, edges, scope);
  if (scope === 'canvas') last = { nodes, edges, plan };
  const store = scope === 'canvas' ? cache : transientCache;
  const byNodes = store.get(nodes);
  if (byNodes) byNodes.set(edges, plan);
  else store.set(nodes, new WeakMap([[edges, plan]]));
  return plan;
}

function boundsOf(points: readonly Point[]): Box {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of points) {
    left = Math.min(left, p.x);
    top = Math.min(top, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

const meets = (a: Box, b: Box, pad = 0) => a.x - pad <= b.x + b.width && b.x - pad <= a.x + a.width && a.y - pad <= b.y + b.height && b.y - pad <= a.y + a.height;

/** The part of a shape a line lands on — `routing.ts`'s rule, for checking a moved line. */

function compute(nodes: readonly DraftNode[], edges: readonly DraftEdge[], scope: PlanScope): SeparationPlan {
  const boundaries = boundaryLines(nodes);
  if (edges.length < 2 && boundaries.level.length === 0 && !edges.some((e) => e.hasResponse)) return EMPTY;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const spines = routingPlan(nodes, edges, scope);
  const lines: Line[] = [];
  for (const edge of edges) {
    // A portal draws only two stubs: it has no inner run to move, or to move others off.
    if (edge.portal) continue;
    const inputs = rawRouteInputs(edge, { nodes, edges }, scope, byId);
    if (!inputs) continue;
    const routes = edgeRoutes(inputs, scope);
    const spine = spines.spineFor(edge.id);
    const stepped = edge.routing === 'smoothstep' && !edge.waypoints?.length;
    const look = labelLook(edge);
    for (const [role, route] of [['request', routes.request], ['response', routes.response]] as const) {
      if (!route) continue;
      const corners = stepped ? stepPolyline(route.d) : flattenPath(route.d).map(({ x, y }) => ({ x, y }));
      if (corners.length < 2) continue;
      lines.push({
        key: `${edge.id}:${role}`,
        edge,
        role,
        corners,
        movable: stepped && !spine,
        blockers: [...inputs.obstacles, ...ownBlockers(inputs.source), ...ownBlockers(inputs.target)],
        spine: spine?.id,
        label: role === 'request' && look ? `${edge.source}:${route.source.side}:${look}` : undefined,
        bounds: boundsOf(corners),
      });
    }
  }

  const runs: Run[] = [];
  for (const line of lines) {
    const c = line.corners;
    // A movable line's inner runs only; every run of a fixed line, which others keep clear of.
    const first = line.movable ? 1 : 0;
    const lastRun = line.movable ? c.length - 3 : c.length - 2;
    for (let i = first; i <= lastRun; i += 1) {
      const a = c[i]!;
      const b = c[i + 1]!;
      const horizontal = Math.abs(a.y - b.y) < 0.5;
      const vertical = Math.abs(a.x - b.x) < 0.5;
      if (!horizontal && !vertical) continue;
      const from = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
      const to = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
      if (to - from < MIN_OVERLAP) continue;
      runs.push({ line, index: i, horizontal, coord: horizontal ? a.y : a.x, from, to, movable: line.movable && to - from >= MIN_RUN });
    }
    if (runs.length > MAX_RUNS) return EMPTY;
  }

  const together = (a: Line, b: Line) =>
    Boolean(a.spine && a.spine === b.spine && a.role === b.role) || Boolean(a.label && a.label === b.label);

  // Corridors: runs of one direction within `SAME_LINE` of the one before, `CORRIDOR` wide at most.
  const components: Run[][] = [];
  for (const horizontal of [true, false]) {
    const ordered = runs.filter((r) => r.horizontal === horizontal).sort((a, b) => a.coord - b.coord || a.from - b.from || (a.line.key < b.line.key ? -1 : 1));
    let corridor: Run[] = [];
    const flush = () => {
      for (const group of overlapping(corridor, together)) {
        if (hasReplyPair(group)) components.push(group);
        else {
          // The wider constraint neighbourhood is for coupled request/reply rails. Ordinary
          // corridors retain their established grouping, so tidy fans do not reshuffle.
          let narrow: Run[] = [];
          const append = () => { if (narrow.length > 1) components.push(...overlapping(narrow, together)); narrow = []; };
          for (const run of group.sort((a, b) => a.coord - b.coord)) {
            if (narrow.length && run.coord - narrow[narrow.length - 1]!.coord > SAME_LINE) append();
            narrow.push(run);
          }
          append();
        }
      }
      corridor = [];
    };
    for (const run of ordered) {
      const previous = corridor[corridor.length - 1];
      if (previous && (run.coord - previous.coord > CORRIDOR || run.coord - corridor[0]!.coord > CORRIDOR)) flush();
      corridor.push(run);
    }
    flush();
  }

  const shifts = new Map<Line, Map<number, number>>();
  const keep = (best: { proposal: ReadonlyMap<Run, number>; result: ReturnType<typeof check> }) => {
    for (const [line, corners] of best.result.shifted) {
      line.corners = corners;
      line.bounds = boundsOf(corners);
    }
    for (const [run, delta] of best.proposal) {
      if (!delta) continue;
      const map = shifts.get(run.line) ?? new Map<number, number>();
      map.set(run.index, (map.get(run.index) ?? 0) + delta);
      shifts.set(run.line, map);
    }
  };
  let work = 0;
  let skipped = 0;
  for (const component of components) {
    if (work > MAX_WORK || component.length > MAX_MEMBERS || component.filter((r) => !r.movable).length > 1 || component.every((r) => !r.movable)) {
      skipped += 1;
      continue;
    }
    // Include nearby rails in the constraint group: separating one return rail can otherwise
    // cross the next call's short elbow. Already distinct, non-crossing rails stay untouched.
    const dirty = component.some((a, i) => component.slice(i + 1).some((b) =>
      !together(a.line, b.line) && (pairOf(a.line, b.line).shared >= MIN_OVERLAP || pairOf(a.line, b.line).crossings > 0),
    ));
    if (!dirty) continue;
    // Every order at the wider spacing first; of those that pass, the one leaving the fewest
    // crossings — two lines that turn alike nest without crossing only one way round, and the first
    // order to pass is not always that one. The narrower spacing only when the wider can't pass.
    let best: { proposal: Map<Run, number>; result: ReturnType<typeof check> } | undefined;
    for (const spacing of [SPACING, NARROW_SPACING]) {
      for (const order of orders(component)) {
        const proposal = place(order, spacing);
        if (!proposal) continue;
        const result = check(proposal, lines, together);
        work += result.work;
        if (result.ok && (!best || result.crossings < best.result.crossings)) best = { proposal, result };
      }
      if (best) break;
    }
    if (!best) {
      skipped += 1;
      continue;
    }
    keep(best);
  }
  skipped += partEnds(lines, together, keep, MAX_WORK - work);
  leaveBoundaries(lines, boundaries, together, keep, MAX_WORK);

  // Through `planOf` even with no tracks: an arrow built here shares `compute`'s scope, and a plan
  // that only counted skipped corridors kept every one of their runs and lines alive with it.
  if (shifts.size === 0) return skipped ? planOf(NO_TRACKS, skipped) : EMPTY;
  const byEdge = new Map<string, EdgeTracks>();
  for (const [line, map] of shifts) {
    const tracks = [...map.entries()].sort(([a], [b]) => a - b).map(([run, delta]) => ({ run, delta }));
    const entry = byEdge.get(line.edge.id) ?? {};
    entry[line.role] = tracks;
    byEdge.set(line.edge.id, entry);
  }
  const handed = new Map<string, EdgeTracks>();
  for (const [id, tracks] of byEdge) handed.set(id, scope === 'canvas' ? intern(id, tracks) : tracks);
  return planOf(handed, skipped);
}

/** Built outside `compute`, so the plan keeps the answers and none of the working state. */
function planOf(tracks: ReadonlyMap<string, EdgeTracks>, skipped: number): SeparationPlan {
  return { tracksFor: (edgeId) => tracks.get(edgeId), skipped };
}

function intern(edgeId: string, tracks: EdgeTracks): EdgeTracks {
  const before = interned.get(edgeId);
  if (before && JSON.stringify(before) === JSON.stringify(tracks)) return before;
  if (interned.size >= MAX_INTERNED) interned.clear();
  interned.set(edgeId, tracks);
  return tracks;
}

/** Run `index` of a line as it is now, or `null` when it runs neither along nor down. */
function runOf(line: Line, index: number): Run | null {
  const [a, b] = [line.corners[index]!, line.corners[index + 1]!];
  const horizontal = Math.abs(a.y - b.y) < 0.5;
  if (!horizontal && Math.abs(a.x - b.x) >= 0.5) return null;
  const from = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
  const to = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
  const inner = index > 0 && index < line.corners.length - 2;
  return { line, index, horizontal, coord: horizontal ? a.y : a.x, from, to, movable: line.movable && inner && to - from >= MIN_RUN };
}

/** For a first or last run: where it starts (the shape), where it turns, and the run it turns into. */
function endOf(run: Run): { start: number; turn: number; into: Run | null } | null {
  const c = run.line.corners;
  const first = run.index === 0;
  if (!first && run.index !== c.length - 2) return null;
  const along = (p: Point) => (run.horizontal ? p.x : p.y);
  const [start, turn, next] = first ? [c[0]!, c[1]!, 1] : [c[c.length - 1]!, c[c.length - 2]!, c.length - 3];
  const into = c.length >= 4 ? runOf(run.line, next) : null;
  return { start: along(start), turn: along(turn), into: into?.movable ? into : null };
}

/**
 * The first and last runs drawn along another line, cleared where they can be.
 *
 * Two connectors whose shapes stand on one row, one leaving it and one arriving, came at each other
 * along that row and drew one line between them: it read as a connector joining two shapes nothing
 * joins. Each now turns off before it meets the other. A run in the middle of a line that lies along
 * another's first or last is moved aside.
 *
 * Every move passes the same checks as a corridor's. Returns how many stretches stayed shared.
 */
function partEnds(lines: readonly Line[], together: (a: Line, b: Line) => boolean, keep: (best: { proposal: ReadonlyMap<Run, number>; result: ReturnType<typeof check> }) => void, budget: number): number {
  const all: Run[] = [];
  for (const line of lines) {
    for (let i = 0; i + 1 < line.corners.length; i += 1) {
      const run = runOf(line, i);
      if (run && run.to - run.from >= MIN_OVERLAP) all.push(run);
    }
  }
  const byEdge = answered(lines);
  let left = 0;
  let work = 0;
  for (const horizontal of [true, false]) {
    const ordered = all.filter((run) => run.horizontal === horizontal).sort((a, b) => a.coord - b.coord || a.from - b.from || (a.line.key < b.line.key ? -1 : 1));
    for (let i = 0; i < ordered.length; i += 1) {
      for (let j = i + 1; j < ordered.length && ordered[j]!.coord - ordered[i]!.coord < SAME_LINE; j += 1) {
        if (work > budget) return left + 1;
        // As they are now: an earlier move may have taken either somewhere else.
        const a = runOf(ordered[i]!.line, ordered[i]!.index);
        const b = runOf(ordered[j]!.line, ordered[j]!.index);
        if (!a || !b || a.line === b.line || a.line.edge === b.line.edge || together(a.line, b.line)) continue;
        if (Math.abs(a.coord - b.coord) >= SAME_LINE || Math.min(a.to, b.to) - Math.max(a.from, b.from) < MIN_OVERLAP) continue;
        const [endA, endB] = [endOf(a), endOf(b)];
        // Two runs in the middle of their lines were the corridors' to part.
        if (!endA && !endB) continue;
        const { shared } = pairOf(a.line, b.line);
        let best: { proposal: Map<Run, number>; result: ReturnType<typeof check>; group: number; far: number } | undefined;
        for (const moves of partings(a, endA, b, endB)) {
          if (best && moves.group !== best.group) break;
          const proposal = withReplies(moves.moves, byEdge);
          const result = check(proposal, lines, together);
          work += result.work;
          if (!result.ok) continue;
          const after = pair(result.shifted.get(a.line) ?? a.line.corners, result.shifted.get(b.line) ?? b.line.corners);
          if (after.shared > shared - MIN_OVERLAP) continue;
          const far = Math.max(...[...proposal.values()].map(Math.abs));
          if (!best || result.crossings < best.result.crossings || (result.crossings === best.result.crossings && far < best.far)) best = { proposal, result, group: moves.group, far };
        }
        if (best) keep(best);
        else left += 1;
      }
    }
  }
  return left;
}

/** The moves worth trying for two runs drawn along one line, in groups: the first group with one that
 *  passes is taken, the move in it that crosses least and goes the shortest way. */
function partings(a: Run, endA: ReturnType<typeof endOf>, b: Run, endB: ReturnType<typeof endOf>): { group: number; moves: [Run, number][] }[] {
  const out: { group: number; moves: [Run, number][] }[] = [];
  HEAD_ON.forEach((gap, group) => {
    // Coming at each other: each turns off before the other does.
    if (endA && endB && Math.sign(endA.turn - endA.start) === -Math.sign(endB.turn - endB.start)) {
      const way = Math.sign(endA.turn - endA.start);
      const middle = (endA.turn + endB.turn) / 2;
      if (endA.into && endB.into) out.push({ group, moves: [[endA.into, middle - (way * gap) / 2 - endA.turn], [endB.into, middle + (way * gap) / 2 - endB.turn]] });
      if (endA.into) out.push({ group, moves: [[endA.into, endB.turn - way * gap - endA.turn]] });
      if (endB.into) out.push({ group, moves: [[endB.into, endA.turn + way * gap - endB.turn]] });
    }
  });
  // A run between two bends, along another's first or last: moved to one side of it.
  const aside = (run: Run, group: number, by: number) => {
    const [low, high] = rangeOf(run);
    for (const delta of [by, -by]) if (delta >= low && delta <= high) out.push({ group, moves: [[run, delta]] });
  };
  for (const [index, by] of [SPACING, NARROW_SPACING].entries()) {
    if (a.movable) aside(a, HEAD_ON.length + index, by);
    if (b.movable) aside(b, HEAD_ON.length + index, by);
  }
  return out;
}

/** The lines of each connector that has a reply: its request's and its reply's. */
function answered(lines: readonly Line[]): ReadonlyMap<DraftEdge, readonly Line[]> {
  const byEdge = new Map<DraftEdge, Line[]>();
  for (const line of lines) if (line.edge.hasResponse) byEdge.set(line.edge, [...(byEdge.get(line.edge) ?? []), line]);
  return byEdge;
}

/** How far off a Boundary's edge or title a run is put, the nearest first: past what is drawn beside it. */
const OFF_BOUNDARY = [0, 1, 2, 3, 4, 5, 6].map((step) => BESIDE_LINE + step * SPACING);

/**
 * Inner runs drawn along the edge of a Boundary or through its title, each moved to the nearest place beside it
 * that passes the checks every other move does. What fails them stays where it was: hard to see, and still right.
 */
function leaveBoundaries(lines: readonly Line[], boundaries: BoundaryLines, together: (a: Line, b: Line) => boolean, keep: (best: { proposal: ReadonlyMap<Run, number>; result: ReturnType<typeof check> }) => void, budget: number): void {
  if (boundaries.level.length === 0) return;
  const byEdge = answered(lines);
  let work = 0;
  /** Moves the inner run at `i` off what it is drawn along, where it is along anything and there is room. */
  const settle = (line: Line, i: number, horizontal: boolean) => {
    const run = runOf(line, i);
    if (!run?.movable || run.horizontal !== horizontal) return;
    const beside = horizontal ? boundaries.level : boundaries.upright;
    const on = lineAlong(beside, run.coord, run.from, run.to);
    if (!on) return;
    const [low, high] = rangeOf(run);
    let best: { proposal: Map<Run, number>; result: ReturnType<typeof check>; far: number } | undefined;
    for (const by of OFF_BOUNDARY) {
      for (const to of [on.coord - on.half - by, on.coord + on.half + by]) {
        const delta = to < on.coord ? Math.floor((to - run.coord) * 2) / 2 : Math.ceil((to - run.coord) * 2) / 2;
        if (delta < low || delta > high || lineAlong(beside, run.coord + delta, run.from, run.to, BESIDE_LINE)) continue;
        const proposal = withReplies([[run, delta]], byEdge);
        const result = check(proposal, lines, together);
        work += result.work;
        const far = Math.abs(delta);
        if (result.ok && (!best || result.crossings < best.result.crossings || (result.crossings === best.result.crossings && far < best.far))) best = { proposal, result, far };
      }
      if (best) break;
    }
    if (best) keep(best);
  };
  // Level runs first: a title is level, and one that is moved off it may take the end of an upright run with it.
  for (const line of lines) {
    if (!line.movable) continue;
    for (const horizontal of [true, false]) {
      for (let i = 1; i < line.corners.length - 2; i += 1) {
        if (work > budget) return;
        settle(line, i, horizontal);
      }
    }
  }
}

/** `moves`, with a reply's run going along with its request's (and the other way round), so the two
 *  still turn together. */
function withReplies(moves: readonly [Run, number][], byEdge: ReadonlyMap<DraftEdge, readonly Line[]>): Map<Run, number> {
  const out = new Map(moves);
  for (const [run, delta] of moves) {
    const mate = byEdge.get(run.line.edge)?.find((line) => line !== run.line);
    if (!mate?.movable) continue;
    const index = mate.corners.length - 2 - (run.line.corners.length === mate.corners.length ? run.index : -1);
    const beside = index > 0 && index < mate.corners.length - 2 ? runOf(mate, index) : null;
    if (beside && beside.horizontal === run.horizontal && Math.abs(beside.coord - run.coord) <= REPLY_BESIDE) out.set(beside, delta);
  }
  return out;
}

/** The groups of a corridor's runs that share a stretch with a run of another line, joined through each other. */
function overlapping(corridor: readonly Run[], together: (a: Line, b: Line) => boolean): Run[][] {
  const parent = corridor.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const linked = new Set<number>();
  for (let i = 0; i < corridor.length; i += 1) {
    for (let j = i + 1; j < corridor.length; j += 1) {
      const a = corridor[i]!;
      const b = corridor[j]!;
      if (a.line === b.line || together(a.line, b.line)) continue;
      if (Math.min(a.to, b.to) - Math.max(a.from, b.from) < MIN_OVERLAP) continue;
      parent[find(i)] = find(j);
      linked.add(i);
      linked.add(j);
    }
  }
  const groups = new Map<number, Run[]>();
  for (const i of linked) {
    const root = find(i);
    const group = groups.get(root);
    if (group) group.push(corridor[i]!);
    else groups.set(root, [corridor[i]!]);
  }
  return [...groups.values()];
}

/** Which way a run's line turns at each end, across the run: −1 towards smaller coordinates, +1 larger. */
function turns(run: Run): number {
  const c = run.line.corners;
  const across = (p: Point) => (run.horizontal ? p.y : p.x);
  const along = (p: Point) => (run.horizontal ? p.x : p.y);
  const here = across(c[run.index]!);
  const before = c[run.index - 1];
  const after = c[run.index + 2];
  // At the run's low end and its high end, whichever way the corners run.
  const lowFirst = along(c[run.index]!) <= along(c[run.index + 1]!);
  const sideOf = (p: Point | undefined) => (p ? Math.sign(across(p) - here) : 0);
  const low = lowFirst ? sideOf(before) : sideOf(after);
  const high = lowFirst ? sideOf(after) : sideOf(before);
  return low + high;
}

/**
 * How far a run may move across its direction: the runs either side of it must keep running the same
 * way and keep `MIN_LEG` (or what they had, if less). A run that can't move has `[0, 0]`.
 */
function rangeOf(run: Run): [number, number] {
  if (!run.movable) return [0, 0];
  const c = run.line.corners;
  const across = (p: Point) => (run.horizontal ? p.y : p.x);
  const here = across(c[run.index]!);
  let lo = -Infinity;
  let hi = Infinity;
  for (const neighbour of [c[run.index - 1], c[run.index + 2]]) {
    if (!neighbour) continue;
    const gap = across(neighbour) - here;
    const keep = Math.min(MIN_LEG, Math.abs(gap));
    // The leg runs from the run towards `neighbour`: moving the run by d changes it to gap - d.
    if (gap > 0) hi = Math.min(hi, gap - keep);
    else if (gap < 0) lo = Math.max(lo, gap + keep);
    else return [0, 0];
  }
  return [lo, hi];
}

/**
 * Each run's shift for one order of the corridor's runs: `spacing` apart in that order, as near to
 * centred on where they ran as every run's `rangeOf` allows — or `null` when no placement fits them all.
 */
function place(ordered: readonly Run[], spacing: number): Map<Run, number> | null {
  const centre = ordered.reduce((sum, r) => sum + r.coord, 0) / ordered.length;
  // Run i goes to t + i * spacing; each range bounds t.
  let lo = -Infinity;
  let hi = Infinity;
  ordered.forEach((run, i) => {
    const [min, max] = rangeOf(run);
    lo = Math.max(lo, run.coord + min - i * spacing);
    hi = Math.min(hi, run.coord + max - i * spacing);
  });
  if (lo > hi + 1e-9) return null;
  const ideal = centre - ((ordered.length - 1) / 2) * spacing;
  const t = Math.min(hi, Math.max(lo, ideal));
  const out = new Map<Run, number>();
  ordered.forEach((run, i) => out.set(run, run.movable ? Math.round((t + i * spacing - run.coord) * 2) / 2 : 0));
  return out;
}

function hasReplyPair(runs: readonly Run[]): boolean {
  const roles = new Map<DraftEdge, Line['role']>();
  for (const run of runs) {
    const previous = roles.get(run.line.edge);
    if (previous && previous !== run.line.role) return true;
    roles.set(run.line.edge, run.line.role);
  }
  return false;
}

/**
 * The orders worth trying for a corridor: by how each run's line turns at its two ends (lines that
 * leave towards one side stay on that side), ties broken one way and then the other — two lines that
 * turn alike nest one inside the other, and which goes inside is what keeps them from crossing.
 */
function orders(component: readonly Run[]): Run[][] {
  const key = (r: Run) => `${r.line.key}#${r.index}`;
  const base = (tie: 1 | -1) => [...component].sort((a, b) => turns(a) - turns(b) || tie * (a.coord - b.coord) || tie * (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  // Z-shaped rails all have one leg on either side, so their turn sum ties. Their spans still
  // encode nesting: an earlier pair of endpoint heights must turn before a later pair. Trying
  // both span orders resolves that constraint without an unbounded permutation search.
  const nested = (direction: 1 | -1) => [...component].sort((a, b) =>
    turns(a) - turns(b) || direction * (a.from + a.to - b.from - b.to) || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0),
  );
  return hasReplyPair(component) ? [base(1), base(-1), nested(1), nested(-1)] : [base(1), base(-1)];
}

/** How far two polylines run along each other, and where they properly cross, away from each segment's ends. */
function pair(of: readonly Point[], and: readonly Point[]): Pair {
  let shared = 0;
  let crossings = 0;
  for (let i = 1; i < of.length; i += 1) {
    const p = of[i - 1]!;
    const p2 = of[i]!;
    const rx = p2.x - p.x;
    const ry = p2.y - p.y;
    const left = Math.min(p.x, p2.x) - SAME_LINE;
    const right = Math.max(p.x, p2.x) + SAME_LINE;
    const top = Math.min(p.y, p2.y) - SAME_LINE;
    const bottom = Math.max(p.y, p2.y) + SAME_LINE;
    const level = Math.abs(ry) < 0.5;
    const upright = Math.abs(rx) < 0.5;
    let q2 = and[0]!;
    for (let j = 1; j < and.length; j += 1) {
      const q = q2;
      q2 = and[j]!;
      // Most runs are nowhere near each other, and this is asked of every pair of them.
      if (Math.max(q.x, q2.x) < left || Math.min(q.x, q2.x) > right || Math.max(q.y, q2.y) < top || Math.min(q.y, q2.y) > bottom) continue;
      // One that starts nowhere along this one shares nothing with it.
      if ((level && Math.abs(p.y - q.y) < SAME_LINE) || (upright && Math.abs(p.x - q.x) < SAME_LINE)) shared += overlapOf(p, p2, q, q2);
      const sx = q2.x - q.x;
      const sy = q2.y - q.y;
      const denom = rx * sy - ry * sx;
      if (Math.abs(denom) < 1e-9) continue;
      const t = ((q.x - p.x) * sy - (q.y - p.y) * sx) / denom;
      const u = ((q.x - p.x) * ry - (q.y - p.y) * rx) / denom;
      if (t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6) crossings += 1;
    }
  }
  return { of, and, shared, crossings: shared < MIN_OVERLAP ? crossings : crossings + hiddenCrossings(of, and) };
}

/** `pair` of two lines as they run now, measured once: a corridor asks it again for every order it tries. */
function pairOf(line: Line, other: Line): Pair {
  const known = line.pairs?.get(other);
  if (known && known.of === line.corners && known.and === other.corners) return known;
  const now = pair(line.corners, other.corners);
  (line.pairs ??= new Map()).set(other, now);
  return now;
}

/** Where a line's moved runs were and where they are now, with the runs either side of each. */
function movedAreas(line: Line, corners: readonly Point[], tracks: readonly Track[]): Box[] {
  return tracks.map(({ run }) => boundsOf([...line.corners.slice(Math.max(0, run - 1), run + 3), ...corners.slice(Math.max(0, run - 1), run + 3)]));
}

/** A proposal's lines, shifted, if every one passes the checks in this module's comment. */
function check(proposal: ReadonlyMap<Run, number>, lines: readonly Line[], together: (a: Line, b: Line) => boolean): { ok: boolean; shifted: Map<Line, Point[]>; work: number; crossings: number } {
  const byLine = new Map<Line, Track[]>();
  for (const [run, delta] of proposal) {
    if (!delta) continue;
    const tracks = byLine.get(run.line) ?? [];
    tracks.push({ run: run.index, delta });
    byLine.set(run.line, tracks);
  }
  const shifted = new Map<Line, Point[]>();
  let work = 0;
  for (const [line, tracks] of byLine) {
    const corners = shiftRuns(line.corners, tracks);
    if (!corners) return { ok: false, shifted, work, crossings: Infinity };
    // The runs either side still run the same way, with room for their corners.
    for (let i = 1; i < corners.length; i += 1) {
      const [a0, a1, b0, b1] = [line.corners[i - 1]!, line.corners[i]!, corners[i - 1]!, corners[i]!];
      const before = Math.hypot(a1.x - a0.x, a1.y - a0.y);
      const after = Math.hypot(b1.x - b0.x, b1.y - b0.y);
      if (before === after) continue;
      const sameWay = Math.sign(a1.x - a0.x) === Math.sign(b1.x - b0.x) && Math.sign(a1.y - a0.y) === Math.sign(b1.y - b0.y);
      if (!sameWay || after < MIN_LEG) return { ok: false, shifted, work, crossings: Infinity };
    }
    // Checked as drawn: rounded corners cut inside the square ones.
    const drawn = flattenPath(roundedStepPath(corners, 10));
    work += line.blockers.length * drawn.length;
    if (!polylineClear(drawn, line.blockers)) return { ok: false, shifted, work, crossings: Infinity };
    shifted.set(line, corners);
  }
  // Against every line nearby: no more crossings, and no more of them drawn along another line than
  // before. Taken one pair at a time, a line kept to the whole length of one because moved off it, it
  // would lie along another for a little.
  const now = (line: Line) => shifted.get(line) ?? line.corners;
  let crossingsBefore = 0;
  let crossingsAfter = 0;
  let alongBefore = 0;
  let alongAfter = 0;
  /** The lines gone through already, with the box each takes once moved: a pair counts once. */
  const counted = new Map<Line, Box>();
  for (const [line, corners] of shifted) {
    const box = boundsOf(corners);
    const areas = movedAreas(line, corners, byLine.get(line)!);
    for (const other of lines) {
      if (other === line) continue;
      if (!meets(other.bounds, line.bounds, SAME_LINE) && !meets(other.bounds, box, SAME_LINE)) continue;
      const theirs = counted.get(other);
      if (theirs && (meets(line.bounds, other.bounds, SAME_LINE) || meets(line.bounds, theirs, SAME_LINE))) continue;
      work += line.corners.length * other.corners.length;
      const before = pairOf(line, other);
      // A line nowhere near what moved has the same to do with this one as it had.
      const touched = shifted.has(other) || areas.some((area) => meets(other.bounds, area, SAME_LINE));
      const after = touched ? pair(corners, now(other)) : before;
      if (!together(line, other) || line.edge === other.edge) {
        alongBefore += before.shared;
        alongAfter += after.shared;
      }
      crossingsBefore += before.crossings;
      crossingsAfter += after.crossings;
    }
    counted.set(line, box);
  }
  return { ok: crossingsAfter <= crossingsBefore && alongAfter <= alongBefore + 0.5, shifted, work, crossings: crossingsAfter };
}

/**
 * Where two polylines cross under a stretch they share: they come to it from opposite sides and leave
 * on the other's. Drawn on top of each other they cross nowhere to be seen, and parted they cross once
 * — which is no reason to leave them as one line that reads two ways.
 */
function hiddenCrossings(a: readonly Point[], b: readonly Point[]): number {
  return hiddenGoing(a, b) + hiddenGoing(a, [...b].reverse());
}

/** `hiddenCrossings`, where both go the same way along what they share. */
function hiddenGoing(a: readonly Point[], b: readonly Point[]): number {
  const near = (p: Point, q: Point) => Math.abs(p.x - q.x) < SAME_LINE && Math.abs(p.y - q.y) < SAME_LINE;
  const wayOf = (line: readonly Point[], run: number) => {
    const [p, q] = [line[run - 1]!, line[run]!];
    const flat = Math.abs(p.y - q.y) < 0.5;
    return flat === Math.abs(p.x - q.x) < 0.5 ? null : { x: flat ? Math.sign(q.x - p.x) : 0, y: flat ? 0 : Math.sign(q.y - p.y) };
  };
  const alike = (i: number, j: number) => {
    const [way, other] = [wayOf(a, i), wayOf(b, j)];
    return !!way && !!other && way.x === other.x && way.y === other.y && Math.abs(way.x ? a[i]!.y - b[j]!.y : a[i]!.x - b[j]!.x) < SAME_LINE;
  };
  // Which side of `b` the line `a` is on where the stretch starts (`ahead` −1) or stops (1): the line
  // that turns off first says, by where it goes, or both do where they turn at one place.
  const side = (i: number, j: number, ahead: 1 | -1) => {
    const way = ahead > 0 ? wayOf(a, i)! : wayOf(a, i + 1)!;
    const off = (at: Point, to: Point | undefined) => {
      const across = to ? way.x * (to.y - at.y) - way.y * (to.x - at.x) : 0;
      return Math.abs(across) < 0.5 ? 0 : Math.sign(across);
    };
    const [p, q] = [a[i]!, b[j]!];
    const [ofA, ofB] = [off(p, a[i + ahead]), off(q, b[j + ahead])];
    if (near(p, q)) return Math.sign(ofA - ofB);
    return ((p.x - q.x) * way.x + (p.y - q.y) * way.y) * ahead < 0 ? ofA : -ofB;
  };
  const seen = new Set<number>();
  let count = 0;
  for (let i = 1; i < a.length; i += 1) {
    for (let j = 1; j < b.length; j += 1) {
      if (overlapOf(a[i - 1]!, a[i]!, b[j - 1]!, b[j]!) < MIN_OVERLAP || seen.has(i * b.length + j) || !alike(i, j)) continue;
      // Followed round its corners, back to where they come together and on to where they part: judged
      // one run at a time, a crossing that came in before a turn and went out after it was missed.
      let [back, on] = [0, 0];
      while (i - back > 1 && j - back > 1 && near(a[i - back - 1]!, b[j - back - 1]!) && alike(i - back - 1, j - back - 1)) back += 1;
      while (i + on < a.length - 1 && j + on < b.length - 1 && near(a[i + on]!, b[j + on]!) && alike(i + on + 1, j + on + 1)) on += 1;
      for (let k = -back; k <= on; k += 1) seen.add((i + k) * b.length + j + k);
      if (side(i - back - 1, j - back - 1, -1) * side(i + on, j + on, 1) < 0) count += 1;
    }
  }
  return count;
}

/** How far two runs lie along the same horizontal or vertical line, within `SAME_LINE`. */
function overlapOf(a0: Point, a1: Point, b0: Point, b1: Point): number {
  if (Math.abs(a0.y - a1.y) < 0.5 && Math.abs(b0.y - b1.y) < 0.5 && Math.abs(a0.y - b0.y) < SAME_LINE) {
    return Math.max(0, Math.min(Math.max(a0.x, a1.x), Math.max(b0.x, b1.x)) - Math.max(Math.min(a0.x, a1.x), Math.min(b0.x, b1.x)));
  }
  if (Math.abs(a0.x - a1.x) < 0.5 && Math.abs(b0.x - b1.x) < 0.5 && Math.abs(a0.x - b0.x) < SAME_LINE) {
    return Math.max(0, Math.min(Math.max(a0.y, a1.y), Math.max(b0.y, b1.y)) - Math.max(Math.min(a0.y, a1.y), Math.min(b0.y, b1.y)));
  }
  return 0;
}
