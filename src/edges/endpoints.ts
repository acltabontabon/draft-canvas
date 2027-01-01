/**
 * Where the automatic ends of connectors sharing a side of a shape attach: spread apart instead of
 * stacked on one point.
 *
 * Every automatic end lands on its side's midpoint, so a shape with four connectors leaving its right
 * side drew four lines out of one point, overlapping until they parted. This plan gives each its own
 * point on the side, in the order their far ends lie along it — so they leave without crossing — and
 * keeps clear of what is fixed there: a pinned end, a trunk's shared stem, or a label shared by
 * several connectors leaving together (`labelGroups.ts`), which leave as one.
 *
 * - Ends sit `SPACING` apart where the side has room, closer (never under `MIN_SPACING`) where it
 *   hasn't, and never nearer a corner than `CORNER_CLEAR`. A reply line takes room beside its request.
 * - A side that still can't hold them hands its outermost ends to the neighbouring side facing their
 *   far ends, when that side faces them; what is left shares points, and the side is `crowded`.
 * - A side with one automatic end is left to the router, exactly as before: its midpoint, its lane,
 *   and straightened onto a line it obviously meant (`routing.ts`'s `levelOnto`).
 * - Straightening a spread end happens here, where its neighbours are known: only while it keeps its
 *   order and `MIN_SPACING` from them. So does taking a small step out of a line whose ends are
 *   pinned, or that has a reply beside it (`takeOutSteps`): each gives a few pixels, as long as
 *   nothing else is that near it.
 * - An automatic end whose line has something wrong with it — it crosses another, or runs into a
 *   shape — may be better off on another side altogether. `sides.ts` decides that from the ends as
 *   first placed here, and the ends it moves are placed again on their new sides.
 *
 * Presentation, like trunks and line jumps: nothing here is saved, and a pin keeps to its side and,
 * but for those few pixels, its point (the pin contract in `routing.ts`). Built once per document
 * change, memoized like `routingPlan`.
 */

import { isFloor } from '../document/folding';
import type { DraftEdge, DraftNode, Side } from '../document/types';
import { routingPlan } from './bundles';
import { labelLook } from './labelLook';
import { obstaclesForEdge } from './obstacles';
import { anchorPoint, flattenPath, laneIndex, meetingRange, rectOf, resolveSides, responseLaneFor, routeBetween, sideReach, sideSpan, sharedLevel, slideRange, slightSide, type Rect, type Slide, type SpreadEnd } from './routing';
import { stepPolyline } from './waypoints';
import { sameNodeGeometryAround, type PlanScope } from './sameGeometry';
import { chooseEdgeSides, sameRect, sameRects, type EdgeSides } from './sides';

/** Where a connector's ends are drawn when the plan placed them; an end it left alone is absent. */
export interface EdgeSpread {
  source?: SpreadEnd;
  target?: SpreadEnd;
}

export interface EndpointPlan {
  spreadFor(edgeId: string): EdgeSpread | undefined;
  /** Node sides that could not give every end its own point: `nodeId:side`. */
  crowded: readonly string[];
}

/** How far apart spread ends sit, ideally — and the least they may. */
const SPACING = 16;
const SHRINK = [16, 12, 8] as const;
const MIN_SPACING = 8;
/** How near a corner an end may sit — on a side as short as a tube's, no nearer than its own
 *  outermost connection points, or two arrows on a Queue have 8 px between them and draw one head. */
const CORNER_CLEAR = 12;
const cornerClear = (length: number) => Math.min(CORNER_CLEAR, length / 4);
/** How far a reply line sits beside its request, in pixels (`responseLaneFor`'s step × `LANE_SPACING`). */
const REPLY_ROOM = (responseLaneFor(0) - 0) * 10;
/** How far out of line a spread end is straightened onto its partner — `routing.ts`'s `NEAR_LEVEL`. */
const NEAR_LEVEL = 24;

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
const along = (side: Side) => (side === 'left' || side === 'right' ? 'y' : 'x');

interface End {
  edge: DraftEdge;
  role: 'source' | 'target';
  nodeId: string;
  rect: Rect;
  side: Side;
  /** The side it resolved to, before any overflow moved it to a neighbouring one. */
  home: Side;
  /** Where the far end is, on this side's axis: what orders ends along it. */
  far: number;
  /** A pinned end: its fixed point on the axis. */
  fixed?: number;
  /** Whether a reply line runs beside this end. */
  reply: boolean;
  /** Ends drawn as one (a trunk's stem, a shared label's start) share this key. */
  key: string;
  /** The far end's centre, to decide whether a neighbouring side faces it. */
  farCentre: { x: number; y: number };
  /** What routing the line the quick way needs, for the few ends where how it leaves matters. */
  line: { sourceRect: Rect; targetRect: Rect; obstacles: () => readonly Rect[]; lane: number };
}

/** One point on a side: one end, or several drawn as one. */
interface Occupant {
  key: string;
  ends: End[];
  fixed?: number;
  far: number;
  reply: boolean;
  farCentre: { x: number; y: number };
  /** The lane order, for ends whose far ends tie (parallel connectors between the same two shapes). */
  tie: string;
}

const EMPTY: EndpointPlan = { spreadFor: () => undefined, crowded: [] };
const cache = new WeakMap<readonly DraftNode[], WeakMap<readonly DraftEdge[], EndpointPlan>>();
const transientCache = new WeakMap<readonly DraftNode[], WeakMap<readonly DraftEdge[], EndpointPlan>>();
let last: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[]; plan: EndpointPlan } | null = null;
/** The spread last handed out per edge, so an unchanged one keeps its identity across edits. */
const interned = new Map<string, EdgeSpread>();
const MAX_INTERNED = 8192;

export function endpointPlan(nodes: readonly DraftNode[], edges: readonly DraftEdge[], scope: PlanScope = 'canvas'): EndpointPlan {
  const known = (scope === 'canvas' ? cache : transientCache).get(nodes)?.get(edges) ?? cache.get(nodes)?.get(edges);
  if (known) return known;
  const previous = last;
  const reusable = previous && previous.edges === edges && sameNodeGeometryAround(previous.nodes, nodes, edges) ? previous.plan : null;
  const plan = reusable ?? compute(nodes, edges, scope);
  if (scope === 'canvas') last = { nodes, edges, plan };
  const store = scope === 'canvas' ? cache : transientCache;
  const byNodes = store.get(nodes);
  if (byNodes) byNodes.set(edges, plan);
  else store.set(nodes, new WeakMap([[edges, plan]]));
  return plan;
}

function intern(edgeId: string, spread: EdgeSpread, scope: PlanScope): EdgeSpread {
  if (scope !== 'canvas') return spread;
  const before = interned.get(edgeId);
  const same = (a?: SpreadEnd, b?: SpreadEnd) => a?.side === b?.side && a?.offset === b?.offset && a?.levelled === b?.levelled;
  if (before && same(before.source, spread.source) && same(before.target, spread.target)) return before;
  if (interned.size >= MAX_INTERNED) interned.clear();
  interned.set(edgeId, spread);
  return spread;
}

function compute(nodes: readonly DraftNode[], all: readonly DraftEdge[], scope: PlanScope): EndpointPlan {
  // A portal's stubs sit where `portalPlan.ts` seats them: they take no place among the ends of the
  // lines really drawn on a side, and must not push those off centre.
  const edges = all.some((edge) => edge.portal) ? all.filter((edge) => !edge.portal) : all;
  if (edges.length === 0) return EMPTY;
  // Twice at most: first on the sides the shapes alone give every end, which is the picture the side
  // plan judges; then, only if it moved any end to another side, again with those. A connector on its
  // own crosses nothing and shares no side: its shapes' sides are the ones it has.
  const first = place(nodes, edges, scope, NO_SIDES);
  const chosen = edges.length < 2 ? NO_SIDES : chooseEdgeSides(nodes, edges, scope, (edgeId) => first.spreads.get(edgeId));
  const { spreads, crowded } = chosen.size ? place(nodes, edges, scope, chosen) : first;
  if (spreads.size === 0 && crowded.length === 0) return EMPTY;
  const handed = new Map<string, EdgeSpread>();
  for (const [id, spread] of spreads) handed.set(id, intern(id, spread, scope));
  return planOf(handed, crowded);
}

const NO_SIDES: ReadonlyMap<string, EdgeSides> = new Map();

/** Every end placed on its side: `chosenSides` moves an automatic end off the side its shapes give it. */
function place(
  nodes: readonly DraftNode[],
  edges: readonly DraftEdge[],
  scope: PlanScope,
  chosenSides: ReadonlyMap<string, EdgeSides>,
): { spreads: Map<string, EdgeSpread>; crowded: string[] } {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const spines = routingPlan(nodes, edges, scope);
  const lanes = laneIndex(edges);
  const sides = new Map<string, End[]>();
  const add = (end: End) => {
    const at = `${end.nodeId}:${end.side}`;
    const list = sides.get(at);
    if (list) list.push(end);
    else sides.set(at, [end]);
  };
  for (const edge of edges) {
    // Bent connectors face their bends and stay as drawn.
    if (edge.waypoints?.length || edge.sourceAnchor?.participantId || edge.targetAnchor?.participantId) continue;
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source || !target || isFloor(source) || isFloor(target)) continue;
    const sourceRect = rectOf(source);
    const targetRect = rectOf(target);
    const resolved = resolveSides(sourceRect, targetRect, { source: edge.sourceAnchor, target: edge.targetAnchor });
    // An automatic end the side plan moved to clear a crossing or a shape: placed on that side like
    // an end handed over from a full one — `home` is still where the shapes alone would put it.
    const chosen = chosenSides.get(edge.id);
    const spine = spines.spineFor(edge.id);
    const look = labelLook(edge);
    const obstaclesOf = () => obstaclesForEdge(nodes, edge.source, edge.target, scope);
    for (const role of ['source', 'target'] as const) {
      const [rect, otherRect, home, anchor, nodeId] = role === 'source'
        ? [sourceRect, targetRect, resolved.source, edge.sourceAnchor, edge.source]
        : [targetRect, sourceRect, resolved.target, edge.targetAnchor, edge.target];
      const side = (anchor ? undefined : chosen?.[role]) ?? home;
      const axis = along(side);
      const farCentre = { x: otherRect.x + otherRect.width / 2, y: otherRect.y + otherRect.height / 2 };

      const hub = spine && spine.hub === role;
      const key = hub ? `spine:${spine.id}` : role === 'source' && look ? `label:${edge.source}:${side}:${look}` : `edge:${edge.id}:${role}`;
      add({
        edge,
        role,
        nodeId,
        rect,
        side,
        home,
        far: farCentre[axis],
        // A trunk's automatic stem moves like any automatic end — all its connectors with it, as one.
        fixed: anchor ? anchorPoint(rect, side, anchor.offset)[axis] : undefined,
        reply: Boolean(edge.hasResponse),
        key,
        farCentre,
        line: { sourceRect, targetRect, obstacles: obstaclesOf, lane: lanes.get(edge.id)?.offset ?? 0 },
      });
    }
  }

  // What is placed where: an end's side (it may move to a neighbouring one) and its point on it.
  const placed = new Map<End, { side: Side; at: number }>();
  const crowded: string[] = [];
  const groups = [...sides.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const overflowed = new Map<string, End[]>();

  // First pass: hand a full side's outermost ends to a neighbouring side that faces their far ends.
  for (const [, ends] of groups) {
    const occupants = occupantsOf(ends);
    const movers = occupants.filter((o) => o.fixed === undefined);
    if (movers.length < 2) continue;
    const first = ends[0]!;
    const span = bandOf(first.rect, first.side);
    const room = Math.floor(Math.max(0, span.length) / MIN_SPACING) + 1 - occupants.filter((o) => o.fixed !== undefined).length;
    let excess = movers.length - Math.max(1, room);
    if (excess <= 0) continue;
    const ordered = [...movers].sort(byOrder);
    const [low, high] = first.side === 'left' || first.side === 'right' ? (['top', 'bottom'] as const) : (['left', 'right'] as const);
    while (excess > 0 && ordered.length > 1) {
      // Alternate ends: the first (lowest far end) to the low side, the last to the high one.
      const takeLow = excess % 2 === 1;
      const mover = takeLow ? ordered[0]! : ordered[ordered.length - 1]!;
      const to = takeLow ? low : high;
      if (!faces(first.rect, to, mover.farCentre)) break;
      if (takeLow) ordered.shift();
      else ordered.pop();
      for (const end of mover.ends) {
        const moved = { ...end, side: to, far: end.farCentre[along(to)] };
        const key = `${end.nodeId}:${to}`;
        const list = overflowed.get(key);
        if (list) list.push(moved);
        else overflowed.set(key, [moved]);
        // The original end no longer sits on this side.
        ends.splice(ends.indexOf(end), 1);
      }
      excess -= 1;
    }
  }
  for (const [key, moved] of overflowed) {
    const list = sides.get(key);
    if (list) list.push(...moved);
    else sides.set(key, moved);
  }

  // Second pass: place every side's occupants.
  for (const [at, ends] of [...sides.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (ends.length === 0) continue;
    const occupants = occupantsOf(ends);
    sharePins(occupants, ends[0]!, placed);
    const movers = occupants.filter((o) => o.fixed === undefined);
    // One automatic end, nothing to keep clear of: the router places it as it always has.
    const sideMoved = ends.some((end) => end.side !== end.home);
    if (movers.length === 0 || (occupants.length === 1 && !sideMoved)) continue;
    const first = ends[0]!;
    const band = bandOf(first.rect, first.side);
    const result = placeOnSide(occupants, band);
    if (result.crowded) crowded.push(at);
    for (const [occupant, position] of result.positions) {
      for (const end of occupant.ends) placed.set(end, { side: end.side, at: position });
    }
  }

  straighten(placed, sides);
  const levelled = takeOutSteps(placed, sides);

  const spreads = new Map<string, EdgeSpread>();
  for (const [end, { side, at }] of placed) {
    // A pin is reported only when it shares its point with others and has been spread within its band.
    if (end.fixed !== undefined && Math.abs(at - end.fixed) < 0.01) continue;
    const span = sideSpan(end.rect, side);
    const offset = span.length ? (at - span.start) / span.length : 0.5;
    const spread = spreads.get(end.edge.id) ?? {};
    const free = levelled.has(end) && (end.fixed !== undefined || at > sideReach(end.rect, side).max);
    spread[end.role] = free ? { side, offset, levelled: true } : { side, offset: Math.min(1, Math.max(0, offset)) };
    spreads.set(end.edge.id, spread);
  }
  return { spreads, crowded };
}

/** Built outside `compute`, so the plan keeps the answers and none of the working state. */
function planOf(spreads: ReadonlyMap<string, EdgeSpread>, crowded: readonly string[]): EndpointPlan {
  return { spreadFor: (edgeId) => spreads.get(edgeId), crowded };
}

const byOrder = (a: Occupant, b: Occupant) => a.far - b.far || (a.tie < b.tie ? -1 : a.tie > b.tie ? 1 : 0);

function occupantsOf(ends: readonly End[]): Occupant[] {
  const byKey = new Map<string, Occupant>();
  for (const end of ends) {
    const existing = byKey.get(end.key);
    if (existing) {
      existing.ends.push(end);
      existing.far = (existing.far * (existing.ends.length - 1) + end.far) / existing.ends.length;
      existing.reply ||= end.reply;
      continue;
    }
    byKey.set(end.key, { key: end.key, ends: [end], fixed: end.fixed, far: end.far, reply: end.reply, farCentre: end.farCentre, tie: `${end.edge.id}:${end.role}` });
  }
  return [...byKey.values()];
}

/** How far a pin may be spread from its point when others share it: ⅜ of the gap between two
 *  handles — the pin contract in `routing.ts` (`PIN_SPREAD`). */
const PIN_SHARE = 0.375 * 0.25;

/**
 * Pins several connectors placed on the very same point, spread around it in far-end order so they
 * don't draw one line — never further than `PIN_SHARE` of the side from it.
 */
function sharePins(occupants: readonly Occupant[], first: End, placed: Map<End, { side: Side; at: number }>): void {
  const byPoint = new Map<number, Occupant[]>();
  for (const o of occupants) {
    if (o.fixed === undefined) continue;
    const at = Math.round(o.fixed * 2) / 2;
    const list = byPoint.get(at);
    if (list) list.push(o);
    else byPoint.set(at, [o]);
  }
  const limit = sideSpan(first.rect, first.side).length * PIN_SHARE;
  for (const [at, all] of byPoint) {
    if (all.length < 2) continue;
    // How each line actually leaves — its quick route, before any spreading: how far it runs out of
    // the point and which way it first turns. Lines that part straight after the stub don't read as
    // one, and only those running on together are spread.
    const leaving = all.map((o) => ({ o, ...leavingOf(o.ends[0]!) }));
    const shared = leaving.filter((l) => l.leg > SHARED_RUN);
    if (shared.length < 2) continue;
    // Which way each turns first, then nested: of two turning the same way, the one that turns
    // sooner goes on the outside of that turn, so neither crosses the other.
    const ordered = shared
      .sort((a, b) => a.turn - b.turn || (a.turn < 0 ? a.leg - b.leg : b.leg - a.leg) || byOrder(a.o, b.o))
      .map((l) => l.o);
    // A line that runs straight out of the point and on to its far end keeps the point — moving it
    // would put a step in a straight line; the rest spread round it. Otherwise they centre on it, and
    // so do lines that all run straight between the same two shapes: both ends of each move alike.
    const straight = ordered.findIndex((o) => leaving.find((l) => l.o === o)!.turn === 0);
    const alongside = shared.every((l) => l.turn === 0 && joinsSame(l.o.ends[0]!.edge, ordered[0]!.ends[0]!.edge));
    const pivot = straight >= 0 && !alongside ? straight : (ordered.length - 1) / 2;
    const reach = Math.max(pivot, ordered.length - 1 - pivot);
    const step = Math.min(SPACING, reach > 0 ? limit / reach : SPACING);
    ordered.forEach((o, i) => {
      const position = at + (i - pivot) * step;
      for (const end of o.ends) placed.set(end, { side: end.side, at: position });
    });
  }
}

const joinsSame = (a: DraftEdge, b: DraftEdge) => (a.source === b.source && a.target === b.target) || (a.source === b.target && a.target === b.source);

/** Two lines leaving one point read as one past this — the agent's `SHARED_RUN`. */
const SHARED_RUN = 30;

/**
 * A connector's quick line, as `leavingOf` reads it, and everything it was drawn from. Routing it is
 * most of what placing the ends costs — it is done for every connector that shares a pinned point —
 * and it depends on the connector's own shapes and the shapes near it, nothing else, so a connector
 * none of those has moved for keeps its line from one plan to the next. Compared by value, like
 * `sides.ts`'s memo of the same lines; a changed connector is a new object, so it never matches.
 */
interface QuickLine {
  sourceRect: Rect;
  targetRect: Rect;
  lane: number;
  obstacles: readonly Rect[];
  /** The line's corners, source to target. */
  corners: { x: number; y: number }[];
}
const quickLines = new WeakMap<DraftEdge, QuickLine>();

function quickCornersOf(edge: DraftEdge, line: End['line']): { x: number; y: number }[] {
  const obstacles = line.obstacles();
  const known = quickLines.get(edge);
  if (known && known.lane === line.lane && sameRect(known.sourceRect, line.sourceRect) && sameRect(known.targetRect, line.targetRect) && sameRects(known.obstacles, obstacles)) {
    return known.corners;
  }
  const route = routeBetween(line.sourceRect, line.targetRect, edge.routing, {
    anchors: { source: edge.sourceAnchor, target: edge.targetAnchor },
    lane: line.lane,
    obstacles,
    mode: 'gesture',
    answered: edge.hasResponse,
  });
  const corners = edge.routing === 'smoothstep' ? stepPolyline(route.d) : flattenPath(route.d);
  quickLines.set(edge, { sourceRect: line.sourceRect, targetRect: line.targetRect, lane: line.lane, obstacles, corners });
  return corners;
}

/** How an end's line leaves it, drawn the quick way: how far it runs straight out, and which way
 *  (−1, 0, +1 along the side) it first turns. */
function leavingOf(end: End): { leg: number; turn: number } {
  const corners = quickCornersOf(end.edge, end.line);
  const out = end.role === 'source' ? corners : [...corners].reverse();
  if (out.length < 2) return { leg: 0, turn: 0 };
  const [a, b] = [out[0]!, out[1]!];
  const leg = Math.hypot(b.x - a.x, b.y - a.y);
  const next = out[2];
  const axis = along(end.side);
  return { leg, turn: next ? Math.sign(next[axis] - b[axis]) : 0 };
}

/**
 * Where on a side ends may sit: its anchor span, kept `CORNER_CLEAR` from each corner, and only the
 * part of it something is drawn on. The points across the top of a glyph are spread wider than the
 * glyph is, and a few connectors into it were given places past its corners, which the router then
 * brought back to the corner itself: two or three lines drawn to one point.
 */
function bandOf(rect: Rect, side: Side): { start: number; length: number; centre: number } {
  const span = sideSpan(rect, side);
  const reach = sideReach(rect, side);
  const centre = Math.min(reach.max, Math.max(reach.min, span.start + span.length / 2));
  if (span.length < 2 * CORNER_CLEAR) return { start: centre, length: 0, centre };
  const clear = cornerClear(span.length);
  const start = Math.max(span.start + clear, reach.min);
  return { start, length: Math.max(0, Math.min(span.start + span.length - clear, reach.max) - start), centre };
}

/** Whether `side` of `rect` looks towards `point`. */
function faces(rect: Rect, side: Side, point: { x: number; y: number }): boolean {
  switch (side) {
    case 'right': return point.x > rect.x + rect.width;
    case 'left': return point.x < rect.x;
    case 'top': return point.y < rect.y;
    case 'bottom': return point.y > rect.y + rect.height;
  }
}

/**
 * Points for every occupant of one side. Fixed ones stay; the rest, in far-end order, are packed into
 * the gaps between them — each run centred on the side's middle where its gap holds it — at the widest
 * spacing that fits every gap.
 */
function placeOnSide(occupants: readonly Occupant[], band: { start: number; length: number; centre: number }): { positions: Map<Occupant, number>; crowded: boolean } {
  const positions = new Map<Occupant, number>();
  const fixed = occupants.filter((o) => o.fixed !== undefined).sort((a, b) => a.fixed! - b.fixed!);
  for (const o of fixed) positions.set(o, o.fixed!);
  const movers = occupants.filter((o) => o.fixed === undefined).sort(byOrder);
  // Each mover goes into the gap after the last fixed occupant whose far end lies before its own.
  const runs: Occupant[][] = Array.from({ length: fixed.length + 1 }, () => []);
  for (const mover of movers) {
    let gap = 0;
    while (gap < fixed.length && fixed[gap]!.far <= mover.far) gap += 1;
    runs[gap]!.push(mover);
  }
  const lo = band.start;
  const hi = band.start + band.length;
  const gaps = runs.map((_, i) => ({
    from: i === 0 ? lo : fixed[i - 1]!.fixed! + (fixed[i - 1]!.reply ? REPLY_ROOM : 0),
    to: i === fixed.length ? hi : fixed[i]!.fixed!,
    // A run beside a fixed occupant keeps a spacing from it, not just from its neighbours.
    openFrom: i > 0,
    openTo: i < fixed.length,
  }));
  const spanOf = (run: readonly Occupant[], spacing: number) => run.reduce((sum, _o, i) => sum + (i ? spacing : 0) + (i && run[i - 1]!.reply ? REPLY_ROOM : 0), 0) + (run.at(-1)?.reply ? REPLY_ROOM : 0);
  const fits = (spacing: number) => runs.every((run, i) => {
    if (run.length === 0) return true;
    const g = gaps[i]!;
    const room = g.to - g.from - (g.openFrom ? spacing : 0) - (g.openTo ? spacing : 0);
    return spanOf(run, spacing) <= room + 1e-9;
  });
  const spacing = SHRINK.find(fits);
  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i]!;
    if (run.length === 0) continue;
    const g = gaps[i]!;
    const step = spacing ?? MIN_SPACING;
    const from = g.from + (g.openFrom ? step : 0);
    const to = g.to - (g.openTo ? step : 0);
    const width = spanOf(run, step);
    // Centred on the side's middle when the gap allows it, else on the gap's.
    const middle = from <= band.centre && band.centre <= to ? band.centre : (from + to) / 2;
    let at = Math.max(from, Math.min(middle - width / 2, to - width));
    if (to - from < width) at = from + (to - from - width) / 2;
    for (let k = 0; k < run.length; k += 1) {
      if (k) at += step + (run[k - 1]!.reply ? REPLY_ROOM : 0);
      positions.set(run[k]!, Math.max(lo, Math.min(hi, at)));
    }
  }
  return { positions, crowded: spacing === undefined };
}

/**
 * Straightens a spread end onto its partner when the two are nearly level across facing sides —
 * `routing.ts`'s `levelOnto`, with the neighbours in view: only while the end stays in its band, in
 * its order, and `MIN_SPACING` from every other end on the side. When it has no room to go all the
 * way and its partner was spread too, the two meet between where they are.
 */
function straighten(placed: Map<End, { side: Side; at: number }>, sides: ReadonlyMap<string, End[]>): void {
  const partnerOf = new Map<string, Map<'source' | 'target', End>>();
  for (const end of placed.keys()) {
    const pair = partnerOf.get(end.edge.id) ?? new Map();
    pair.set(end.role, end);
    partnerOf.set(end.edge.id, pair);
  }
  // Where each end of a side is, found once: asking every other end of the diagram for each end made
  // this quadratic, most of what a plan of a thousand shapes spent here. Sides do not change in this
  // pass, only points, so the lists hold for it — and each answer is read from `placed` as it stands.
  const onSide = new Map<string, End[]>();
  for (const [end, where] of placed) {
    const key = `${end.nodeId}:${where.side}`;
    const list = onSide.get(key);
    if (list) list.push(end);
    else onSide.set(key, [end]);
  }
  const ends = new Map<DraftEdge, Map<'source' | 'target', End>>();
  for (const list of sides.values()) {
    for (const end of list) {
      const pair = ends.get(end.edge) ?? new Map<'source' | 'target', End>();
      if (!pair.has(end.role)) pair.set(end.role, end);
      ends.set(end.edge, pair);
    }
  }
  const pointOf = (end: End, side: Side) => {
    const known = placed.get(end);
    if (known) return known.at;
    const anchor = end.role === 'source' ? end.edge.sourceAnchor : end.edge.targetAnchor;
    return anchorPoint(end.rect, side, anchor?.offset ?? 0.5)[along(side)];
  };
  /** How far an end may be moved: a little, on its side's band, and clear of the ends beside it. */
  const roomFor = (end: End, { side, at }: { side: Side; at: number }) => {
    const band = bandOf(end.rect, side);
    let low = Math.max(band.start, at - NEAR_LEVEL), high = Math.min(band.start + band.length, at + NEAR_LEVEL);
    for (const other of onSide.get(`${end.nodeId}:${side}`) ?? []) {
      if (other === end || other.key === end.key) continue;
      const where = placed.get(other)!.at;
      if (where <= at) low = Math.max(low, where + MIN_SPACING);
      if (where >= at) high = Math.min(high, where - MIN_SPACING);
    }
    return { low, high };
  };
  const ordered = [...placed.keys()].sort((a, b) => (a.edge.id < b.edge.id ? -1 : a.edge.id > b.edge.id ? 1 : a.role < b.role ? -1 : 1));
  for (const end of ordered) {
    if (end.fixed !== undefined || end.reply) continue;
    const mine = placed.get(end)!;
    // The target moves when it can; the source only when the target can't.
    const pair = partnerOf.get(end.edge.id);
    if (end.role === 'source' && pair?.get('target') && pair.get('target')!.fixed === undefined) continue;
    const partnerRole = end.role === 'source' ? 'target' : 'source';
    const partner = pair?.get(partnerRole) ?? ends.get(end.edge)?.get(partnerRole);
    if (!partner) continue;
    const partnerSide = placed.get(partner)?.side ?? partner.side;
    if (partnerSide !== OPPOSITE[mine.side]) continue;
    const goal = pointOf(partner, partnerSide);
    if (Math.abs(goal - mine.at) < 0.01) continue;
    const mineTo = roomFor(end, mine);
    if (goal >= mineTo.low && goal <= mineTo.high) {
      placed.set(end, { side: mine.side, at: goal });
      continue;
    }
    const theirs = placed.get(partner);
    if (!theirs && partner.fixed === undefined) {
      // The partner has its side to itself, so the router brings it to this end's level as far as its
      // side goes: this one comes the rest of the way.
      const { low, high } = meetingRange(partner.rect, partnerSide);
      const [from, to] = [Math.max(low, mineTo.low), Math.min(high, mineTo.high)];
      if (from <= to) placed.set(end, { side: mine.side, at: Math.min(to, Math.max(from, mine.at)) });
      continue;
    }
    if (!theirs || partner.fixed !== undefined || partner.reply) continue;
    const partnerTo = roomFor(partner, theirs);
    const low = Math.max(mineTo.low, partnerTo.low), high = Math.min(mineTo.high, partnerTo.high);
    if (low > high) continue;
    const level = Math.min(high, Math.max(low, goal));
    placed.set(end, { side: mine.side, at: level });
    placed.set(partner, { side: partnerSide, at: level });
  }
}

/** One point on a side that is spoken for: a pinned end, or one the plan placed, with those drawn as one with it. */
interface Held {
  ends: End[];
  rect: Rect;
  side: Side;
  at: number;
  pinned: boolean;
  reply: boolean;
  /** Already on a straight line, or put on one: nothing moves it again. */
  settled: boolean;
}

/**
 * Takes a step of a few pixels out of a line `straighten` leaves alone, one with a pinned end or a
 * reply beside it: both of its ends go to a level they can each be drawn at (`sharedLevel`), and
 * nothing goes nearer to its neighbours than `MIN_SPACING`, or past them. The shortest steps first, and an end that is on a straight line stays on it: a trunk
 * three lines leave by goes level with the one most nearly level with it, and the others branch from
 * there as they did.
 *
 * Returns the ends it placed.
 */
function takeOutSteps(placed: Map<End, { side: Side; at: number }>, sides: ReadonlyMap<string, readonly End[]>): ReadonlySet<End> {
  const moved = new Set<End>();
  if (![...sides.values()].some((ends) => ends.some((end) => end.fixed !== undefined || end.reply))) return moved;
  const onSide = new Map<string, Held[]>();
  const heldBy = new Map<End, Held>();
  const pairs = new Map<DraftEdge, { source?: End; target?: End }>();
  for (const [key, ends] of sides) {
    const list: Held[] = [];
    for (const { ends: drawn, fixed, reply } of occupantsOf(ends)) {
      const first = drawn[0]!;
      const at = placed.get(first)?.at ?? fixed ?? anchorPoint(first.rect, first.side)[along(first.side)];
      const held: Held = { ends: drawn, rect: first.rect, side: first.side, at, pinned: fixed !== undefined, reply, settled: false };
      list.push(held);
      for (const end of drawn) {
        heldBy.set(end, held);
        pairs.set(end.edge, { ...pairs.get(end.edge), [end.role]: end });
      }
    }
    onSide.set(key, list);
  }

  const lines = [...pairs.values()].flatMap(({ source, target }) => {
    const [from, to] = [source && heldBy.get(source), target && heldBy.get(target)];
    if (!source || !target || !from || !to || !(from.pinned || to.pinned || from.reply || to.reply) || to.side !== OPPOSITE[from.side]) return [];
    const across = along(from.side) === 'y' ? 'x' : 'y';
    const ahead = from.side === 'right' || from.side === 'bottom' ? 1 : -1;
    if (ahead * (anchorPoint(to.rect, to.side)[across] - anchorPoint(from.rect, from.side)[across]) <= 0) return [];
    const [alone, met] = [source, target].map((end) => !placed.has(end) && end.fixed === undefined);
    // Both to themselves: the router's own to draw. One: it is brought to the other's level as far as
    // its side goes, and that is the step there is left to take out.
    if (alone && met) return [];
    for (const [held, other] of alone ? [[from, to]] as const : met ? [[to, from]] as const : []) {
      const { low, high } = meetingRange(held.rect, held.side);
      if (low <= high) held.at = Math.min(high, Math.max(low, other.at));
    }
    return [{ id: source.edge.id, source, target, from, to, step: Math.abs(from.at - to.at) }];
  }).sort((a, b) => a.step - b.step || (a.id < b.id ? -1 : 1));

  const rangeOf = (held: Held, end: End, partner: Held): Slide => {
    if (held.settled) return { low: held.at, high: held.at };
    const anchor = end.role === 'source' ? end.edge.sourceAnchor : end.edge.targetAnchor;
    const loose = slightSide(held.rect, held.side) || slightSide(partner.rect, partner.side);
    const range = slideRange(held.rect, held.side, held.pinned ? { at: end.fixed ?? held.at, offset: anchor?.offset ?? 0.5, loose } : undefined);
    let { low, high, beside } = range;
    for (const other of onSide.get(`${end.nodeId}:${held.side}`) ?? []) {
      if (other === held) continue;
      // The reply beside an end is on its far side, so it is the nearer of the two that needs the room.
      if (other.at <= held.at) low = Math.max(low, Math.min(held.at, other.at + MIN_SPACING + (other.reply ? REPLY_ROOM : 0)));
      if (other.at >= held.at) {
        const room = Math.max(held.at, other.at - MIN_SPACING - (held.reply ? REPLY_ROOM : 0));
        high = Math.min(high, room);
        if (beside !== undefined) beside = Math.min(beside, room);
      }
    }
    return beside !== undefined && beside > high ? { low, high, beside } : { low, high };
  };

  // Again while anything moved: of two lines into one person's side, the lower has to have gone down
  // beside their words before there is room for the upper one to.
  for (let left = lines, before = -1; left.length && left.length !== before;) {
    before = left.length;
    left = left.filter(({ source, target, from, to }) => {
      if (Math.abs(from.at - to.at) < 0.01) {
        from.settled = to.settled = true;
        return false;
      }
      const level = sharedLevel(
        { at: from.at, range: rangeOf(from, source, to), pinned: from.pinned },
        { at: to.at, range: rangeOf(to, target, from), pinned: to.pinned },
      );
      if (level === undefined) return true;
      for (const held of [from, to]) {
        held.settled = true;
        if (Math.abs(held.at - level) < 0.01) continue;
        held.at = level;
        for (const end of held.ends) {
          placed.set(end, { side: held.side, at: level });
          moved.add(end);
        }
      }
      return false;
    });
  }
  return moved;
}

export { MIN_SPACING as ENDPOINT_MIN_SPACING };
