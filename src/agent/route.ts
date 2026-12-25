/**
 * A connector as the canvas will actually draw it — its path and its caption chip — for checking an
 * arranged diagram and for choosing its anchors.
 *
 * Reproduces `canvas/DraftEdgeView.tsx`'s inputs exactly: the obstacles it routes around, the shared
 * fan-out trunk (`routingPlan`), the lane of a parallel pair (`laneIndex`), the caption's lane nudge,
 * and label groups where one chip speaks for several connectors (`labelGroupPlan`). A check against
 * anything less judges a route nobody sees — the gallery found exactly that: captions on fan-out
 * branches drawn under the queue they point at, invisible to a spine-less approximation.
 *
 * `layout/anchors.ts` picks sides by rule; `repairAnchors` then asks this module, and where the drawn
 * route or caption would run over a shape, tries the other side pairs in a fixed order.
 */

import { bandOf, figureParts, middlePointsOnly } from '../document/queueGeometry';
import { isCollapsedCompensation, visibleEdges } from '../document/compensation';
import { crossingsBetween, isDetour, runsOf } from './routeMetrics';
import type { DraftEdge, DraftNode, Side } from '../document/types';
import { routingPlan } from '../edges/bundles';
import { labelGroupPlan } from '../edges/labelGroups';
import { connectorWords } from '../edges/captionBox';
import { categoryOf } from '../document/connectorSemantics';
import { obstaclesForEdge } from '../edges/obstacles';
import { connectorRoutes } from '../edges/connectorRoutes';
import { drawnRoutes } from '../edges/wordsPlan';
import { stepPolyline } from '../edges/waypoints';
import { boundaryHeaderTextBox, sizingContext } from '../nodes/describe';
import { getMeasurer } from '../render/text/measure';
import { anchorsHold, laneIndex, routeEdge } from '../edges/routing';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Point = { x: number; y: number };

/** The size of an edge's caption chip on the canvas; zero when it has none. */
export type CaptionSize = (edge: DraftEdge) => { width: number; height: number };

const SIDES: Side[] = ['right', 'left', 'bottom', 'top'];
const OFFSET_PAIRS: [number, number][] = [
  [0.5, 0.5],
  [0.25, 0.25],
  [0.75, 0.75],
  [0.25, 0.5],
  [0.5, 0.25],
  [0.75, 0.5],
  [0.5, 0.75],
  [0.25, 0.75],
  [0.75, 0.25],
];
/** What a bend costs, in pixels of run: a connector that turns once more should be that much shorter. */
const BEND_COST = 48;
/** A small preference for the middle handle, all else being equal. */
const OFF_CENTRE_COST = 8;

/** Length plus bends — how much work a reader's eye does to follow a route. Rounded corners are a few
 *  short pieces, so only runs longer than a corner count as a change of direction. */
export function routeCost(points: readonly Point[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) length += Math.hypot((points[i] as Point).x - (points[i - 1] as Point).x, (points[i] as Point).y - (points[i - 1] as Point).y);
  return length + bendsOf(points) * BEND_COST;
}

/** How many times a route changes direction; rounded corners are a few short pieces, not bends. */
export function bendsOf(points: readonly Point[]): number {
  let bends = 0;
  let heading: 'h' | 'v' | undefined;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1] as Point;
    const b = points[i] as Point;
    if (Math.hypot(b.x - a.x, b.y - a.y) < 12) continue;
    const next = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? 'h' : 'v';
    if (heading && next !== heading) bends += 1;
    heading = next;
  }
  return bends;
}

/** How far a connector may cut into a shape it has nothing to do with — a corner, not a crossing. */
const THROUGH_INSET = 4;
/** How far a caption may overlap a shape's border before it counts as covering the shape. */
const CAPTION_INSET = 6;

/** The corners of an SVG path as a polyline — every coordinate pair in order. Curves at a bend are
 *  a few pixels wide, so their control points stand in for them well enough to test a crossing. */
export function pathPoints(d: string): Point[] {
  const numbers = d.match(/-?\d*\.?\d+(?:e-?\d+)?/gi)?.map(Number) ?? [];
  const points: Point[] = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) points.push({ x: numbers[i] as number, y: numbers[i + 1] as number });
  return points;
}

/** Liang–Barsky: does any part of the segment lie inside the box? */
export function segmentHitsBox(a: Point, b: Point, box: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const sides: [number, number][] = [
    [-dx, a.x - box.x],
    [dx, box.x + box.width - a.x],
    [-dy, a.y - box.y],
    [dy, box.y + box.height - a.y],
  ];
  for (const [p, q] of sides) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
  }
  return t0 < t1;
}

export const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const inset = (n: Box, by: number): Box => ({ x: n.x + by, y: n.y + by, width: n.width - by * 2, height: n.height - by * 2 });


export interface Drawn {
  points: Point[];
  /** The caption chip this connector draws, if it draws one (a label group's other members don't). */
  chip: Box | null;
  /** The chip is the connector's own label, on its own branch — not a relationship caption collapsed
   *  onto a shared trunk's one point, which every member of the trunk reports alike. */
  ownChip?: boolean;
  /** The Smart Routing trunk it shares, if any: members of one run along it together on purpose. */
  spine?: string;
  /** Set when the line could not be drawn clear of every shape (`pathfinder.ts`). */
  status?: 'blocked' | 'budget';
}

/**
 * Where a connector is drawn, for `read_diagram`'s geometry: the side each end uses, and its path as
 * the points where it turns, ends included (a curved line's are its ends and bends — between them it
 * curves). The same numbers `route.via` takes back, so an agent can read a line, move a point, and
 * send it. `pins` holds the offset of each pinned end (an end not there attaches automatically and
 * follows its shape), and `status` says when the line could not be drawn clear of every shape.
 */
export function routeGeometry(edge: DraftEdge, nodes: readonly DraftNode[], edges: readonly DraftEdge[], byId?: Map<string, DraftNode>): { from: Side; to: Side; path: [number, number][]; pins: { from?: number; to?: number }; status?: 'blocked' | 'budget' } | undefined {
  if (isCollapsedCompensation(edge)) return undefined;
  edges = visibleEdges(edges);
  const nodeMap = byId ?? new Map(nodes.map((n) => [n.id, n]));
  let route;
  try {
    route = connectorRoutes(edge, { nodes, edges }, 'transient', nodeMap)?.request;
  } catch {
    return undefined;
  }
  if (!route) return undefined;
  const turns = route.points ?? (edge.routing === 'smoothstep' ? stepPolyline(route.d) : [route.source, route.target]);
  const pins = {
    ...(edge.sourceAnchor ? { from: edge.sourceAnchor.offset } : {}),
    ...(edge.targetAnchor ? { to: edge.targetAnchor.offset } : {}),
  };
  const unresolved = route.status === 'blocked' || route.status === 'budget' ? { status: route.status } : {};
  return { from: route.source.side, to: route.target.side, path: turns.map((p) => [Math.round(p.x), Math.round(p.y)]), pins, ...unresolved };
}

/** Longer than a connector's stub off its shape (20) — two leaving one point share that much. */
export const SHARED_RUN = 30;

/** How far apart two parallel runs may be and still read as one line: under a lane's spacing (10),
 *  over the couple of pixels two lines a few pixels apart blur into at any zoom. */
const SAME_LINE = 6;

/** The longest stretch two polylines draw along the same horizontal or vertical line. */
export function sharedRun(a: readonly Point[], b: readonly Point[]): number {
  let longest = 0;
  for (let i = 1; i < a.length; i += 1) {
    const [a0, a1] = [a[i - 1] as Point, a[i] as Point];
    for (let j = 1; j < b.length; j += 1) {
      const [b0, b1] = [b[j - 1] as Point, b[j] as Point];
      if (Math.abs(a0.y - a1.y) < 1 && Math.abs(b0.y - b1.y) < 1 && Math.abs(a0.y - b0.y) < SAME_LINE) {
        const lo = Math.max(Math.min(a0.x, a1.x), Math.min(b0.x, b1.x));
        const hi = Math.min(Math.max(a0.x, a1.x), Math.max(b0.x, b1.x));
        longest = Math.max(longest, hi - lo);
      } else if (Math.abs(a0.x - a1.x) < 1 && Math.abs(b0.x - b1.x) < 1 && Math.abs(a0.x - b0.x) < SAME_LINE) {
        const lo = Math.max(Math.min(a0.y, a1.y), Math.min(b0.y, b1.y));
        const hi = Math.min(Math.max(a0.y, a1.y), Math.max(b0.y, b1.y));
        longest = Math.max(longest, hi - lo);
      }
    }
  }
  return longest;
}

/**
 * Two connectors drawn on top of each other for a stretch read as one: which way either goes can't be
 * told. A shared trunk or a shared label is that on purpose, and doesn't count.
 */
export function stacked(a: Drawn & { id: string }, b: Other): boolean {
  if (a.id === b.id || together(a, b)) return false;
  return sharedRun(a.points, b.points) > SHARED_RUN;
}

/**
 * Connectors drawn as one on purpose: members of one Smart Routing trunk (which also collapse their
 * captions to one on it), or of one label group. Their lines and captions meet by design.
 */
export function together(a: { id?: string; spine?: string }, b: Other): boolean {
  return Boolean((a.spine && a.spine === b.spine) || (a.id && b.shares?.includes(a.id)));
}

/** Set while arrangements are compared (`comparingArrangements`). */
let asRouted = false;

/**
 * Runs `work` with every connector's words judged where its own route puts them, before any of them make
 * way for another connector (`edges/wordsPlan.ts`). How many would have to says how little room an
 * arrangement leaves between its lines, so arrangements are compared this way: judged as drawn, one that
 * crowds its words read as well as one that doesn't, and a view was stretched to twice its width for one
 * line jump less. What was chosen is then judged, and repaired, as it is drawn.
 */
export function comparingArrangements<T>(work: () => T): T {
  const was = asRouted;
  asRouted = true;
  try {
    return work();
  } finally {
    asRouted = was;
  }
}

function routesOf(edge: DraftEdge, doc: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] }, byId: ReadonlyMap<string, DraftNode>) {
  return (asRouted ? connectorRoutes : drawnRoutes)(edge, doc, 'transient', byId);
}

/** `edge` as the canvas draws it among `nodes` and `edges` (which must include `edge`). `byId`, when
 *  the caller already has every node keyed by id, saves rebuilding that map — this runs inside
 *  `repairAnchors`'s per-candidate loop, up to `MAX_CHECKS` times per problem connector. */
export function drawnRoute(edge: DraftEdge, nodes: readonly DraftNode[], edges: readonly DraftEdge[], caption?: CaptionSize, byId?: Map<string, DraftNode>): Drawn | null {
  if (isCollapsedCompensation(edge)) return null;
  charge(1);
  edges = visibleEdges(edges);
  const nodeMap = byId ?? new Map(nodes.map((n) => [n.id, n]));
  const spine = routingPlan(nodes, edges, 'transient').spineFor(edge.id);
  let routes;
  try {
    routes = routesOf(edge, { nodes, edges }, nodeMap);
  } catch {
    return null;
  }
  if (!routes) return null;
  const route = routes.request;
  let chip: Box | null = null;
  let own = false;
  const size = caption?.(edge);
  if (size && size.width > 0) {
    // The words as the canvas and the export draw them (`edges/captionBox.ts`): the same chip or
    // caption box, on the same side, fitted to the same room — so a layout is judged by what people
    // will see. A follower in a label group draws none; the group's first member draws the one label.
    const source = nodeMap.get(edge.source);
    const target = nodeMap.get(edge.target);
    const words = connectorWords(edge, routes, {
      lane: laneIndex(edges).get(edge.id)?.offset ?? 0,
      source: source ? categoryOf(source) : undefined,
      target: target ? categoryOf(target) : undefined,
      group: labelGroupPlan(nodes, edges, 'transient').groupFor(edge.id),
    });
    if (words) {
      chip = words.box;
      own = words.label;
    }
  }
  const unresolved = route.status === 'blocked' || route.status === 'budget' ? { status: route.status } : {};
  return { points: pathPoints(route.d), chip, ...(chip && own ? { ownChip: true } : {}), ...(spine ? { spine: spine.id } : {}), ...unresolved };
}

/** Two captions that may legitimately share a spot: one label drawn for a group, or one relationship
 *  caption collapsed onto a trunk. Two connectors' *own* labels never may, trunk-mates or not. */
export function captionsTogether(a: Drawn & { id?: string }, b: Other): boolean {
  if (a.id && b.shares?.includes(a.id)) return true;
  return Boolean(a.spine && a.spine === b.spine && !(a.ownChip && b.ownChip));
}

/** Another connector as drawn, for judging this one against it. `shares` names connectors that draw
 *  one caption between them (a label group), whose lines run through it by design. */
export interface Other extends Drawn {
  id: string;
  shares?: readonly string[];
}

/** How far a line may graze a caption's chip — its rounded ends — before it runs through the words. */
const CHIP_GRAZE = 3;

/** Does either connector's line run through the other's caption? */
export function crosses(a: Drawn & { id?: string }, b: Other): boolean {
  if (together(a, b)) return false;
  const through = (points: readonly Point[], chip: Box | null) => {
    if (!chip) return false;
    const box = inset(chip, CHIP_GRAZE);
    if (box.width <= 0 || box.height <= 0) return false;
    return points.some((p, k) => k > 0 && segmentHitsBox(points[k - 1] as Point, p, box));
  };
  return through(b.points, a.chip) || through(a.points, b.chip);
}

/** Every connector in `edges` as drawn, for `routeProblem`'s `others`. */
export function othersOf(nodes: readonly DraftNode[], edges: readonly DraftEdge[], caption?: CaptionSize, except?: string, byId?: Map<string, DraftNode>): Other[] {
  edges = visibleEdges(edges);
  const groups = labelGroupPlan(nodes, edges, 'transient');
  const nodeMap = byId ?? new Map(nodes.map((n) => [n.id, n]));
  return edges.flatMap((e) => {
    if (e.id === except) return [];
    const drawn = drawnRoute(e, nodes, edges, caption, nodeMap);
    const members = groups.groupFor(e.id)?.members;
    return drawn ? [{ ...drawn, id: e.id, ...(members ? { shares: members } : {}) }] : [];
  });
}

/** The ends of `edge` and every boundary around them — what its route may legitimately touch. */
function endsOf(edge: DraftEdge, byId: Map<string, DraftNode>): Set<string> {
  const ends = new Set([edge.source, edge.target]);
  for (const end of [edge.source, edge.target]) {
    let at = byId.get(end)?.parentId;
    while (at && !ends.has(at)) {
      ends.add(at);
      at = byId.get(at)?.parentId;
    }
  }
  return ends;
}

/**
 * What of a shape a caption can cover: its box, or for a shape drawn as a glyph, the glyph and the
 * words under it. The box of a glyph is wider than the glyph, and a connector crosses that margin to
 * reach it; a caption set there, beside the glyph, is over nothing. Counted as covering the shape,
 * it failed every described glyph a labelled connector reached, with nowhere else to put the words.
 */
function drawnParts(node: DraftNode): Box[] {
  const band = bandOf(node);
  if (band?.left === undefined || band.right === undefined) return [node];
  // A person's connectors start at the figure, level with the first line of the words under it, so how
  // wide those really are decides whether a caption beside a short name is on it.
  const figure = figureParts(node, band);
  if (figure) return figure;
  const top = band.glyphTop ?? band.top;
  return [
    { x: band.left, y: top, width: band.right - band.left, height: band.bottom - top },
    { x: node.x, y: band.bottom, width: node.width, height: node.y + node.height - band.bottom },
  ];
}

export interface RouteProblem {
  kind: 'through-node' | 'through-title' | 'label-over-node' | 'label-collision' | 'label-crossed' | 'shared-run' | 'through-boundary';
  /** The shape (for `through-title`, the boundary), or (for a collision) the other connector, in the way. */
  node: string;
}

/** The first thing wrong with how `edge` is drawn: its line through an unrelated shape, its caption
 *  over any shape (its own ends included — a caption over a name hides the name), or its caption on
 *  top of another connector's (`others`, when given). */
export function routeProblem(
  edge: DraftEdge,
  nodes: readonly DraftNode[],
  edges: readonly DraftEdge[],
  caption?: CaptionSize,
  others?: readonly Other[],
  byId?: Map<string, DraftNode>,
): RouteProblem | undefined {
  const nodeMap = byId ?? new Map(nodes.map((n) => [n.id, n]));
  const drawn = drawnRoute(edge, nodes, edges, caption, nodeMap);
  return drawn ? problemOf(edge, drawn, nodes, others, nodeMap) : undefined;
}

/**
 * What crowds a connector's own words, as drawn (`drawn.chip`) — or nothing. Only the words: a shape
 * under them (its own ends included, since words over a name hide the name), another connector's
 * words on them, another connector's line through them, or another connector's arrowhead on them.
 * Words two connectors share on purpose (a label group, a caption collapsed on a trunk) never crowd
 * each other. What Tidy up repairs and Check layout reports (`agent/captions.ts`).
 */
export function captionProblem(
  id: string,
  drawn: Drawn,
  nodes: readonly DraftNode[],
  others: readonly Other[],
  arrowheads: ReadonlyMap<string, Box>,
): RouteProblem['kind'] | 'label-arrowhead' | undefined {
  const chip = drawn.chip;
  if (!chip) return undefined;
  const self = { ...drawn, id };
  if (nodes.some((n) => n.type !== 'group' && overlaps(chip, n) && drawnParts(n).some((part) => overlaps(chip, inset(part, CAPTION_INSET))))) return 'label-over-node';
  const words = inset(chip, CHIP_GRAZE);
  for (const other of others) {
    // Most connectors are nowhere near these words: one box test, kept per drawn connector, rules them out.
    if (other.id === id || !overlaps(chip, reachOf(other, arrowheads.get(other.id)))) continue;
    if (captionsTogether(self, other)) continue;
    if (other.chip && overlaps(chip, other.chip)) return 'label-collision';
    if (!together(self, other) && words.width > 0 && words.height > 0 && other.points.some((p, k) => k > 0 && segmentHitsBox(other.points[k - 1] as Point, p, words))) return 'label-crossed';
    const head = arrowheads.get(other.id);
    if (head && !together(self, other) && overlaps(words, head)) return 'label-arrowhead';
  }
  return undefined;
}

/** Everything a drawn connector covers — its line, its words and its arrowhead — as one box, kept per
 *  drawn connector so a whole view's words are checked against it without walking every line. */
const reaches = new WeakMap<Other, Box>();
function reachOf(other: Other, head: Box | undefined): Box {
  const known = reaches.get(other);
  if (known) return known;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const take = (x: number, y: number) => {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  };
  for (const p of other.points) take(p.x, p.y);
  for (const box of [other.chip, head]) if (box) { take(box.x, box.y); take(box.x + box.width, box.y + box.height); }
  const reach = x0 === Infinity ? { x: 0, y: 0, width: 0, height: 0 } : { x: x0 - 1, y: y0 - 1, width: x1 - x0 + 2, height: y1 - y0 + 2 };
  reaches.set(other, reach);
  return reach;
}

/** Judge an already drawn route so whole-view checks do not route it a second time. */
function problemOf(edge: DraftEdge, drawn: Drawn, nodes: readonly DraftNode[], others: readonly Other[] | undefined, nodeMap: Map<string, DraftNode>): RouteProblem | undefined {
  if (drawn.chip) {
    const covered = nodes.find((n) => n.type !== 'group' && drawnParts(n).some((part) => overlaps(drawn.chip!, inset(part, CAPTION_INSET))));
    if (covered) return { kind: 'label-over-node', node: covered.id };
    const clash = others?.find((o) => o.id !== edge.id && o.chip && !captionsTogether({ ...drawn, id: edge.id }, o) && overlaps(drawn.chip!, o.chip));
    if (clash) return { kind: 'label-collision', node: clash.id };
  }
  const crossed = others?.find((o) => o.id !== edge.id && crosses({ ...drawn, id: edge.id }, o));
  if (crossed) return { kind: 'label-crossed', node: crossed.id };
  const onTop = others?.find((o) => stacked({ ...drawn, id: edge.id }, o));
  if (onTop) return { kind: 'shared-run', node: onTop.id };
  const ends = endsOf(edge, nodeMap);
  for (const node of nodes) {
    if (ends.has(node.id) || node.type === 'group') continue;
    const box = inset(node, THROUGH_INSET);
    if (box.width <= 0 || box.height <= 0) continue;
    for (let k = 0; k + 1 < drawn.points.length; k += 1) {
      if (segmentHitsBox(drawn.points[k]!, drawn.points[k + 1]!, box)) return { kind: 'through-node', node: node.id };
    }
  }
  // A line through a boundary's title strikes its words out, as one through a shape does its name —
  // where a connector reaching a shape inside from above lands under the title.
  for (const title of titlesIn(nodes)) {
    for (let k = 0; k + 1 < drawn.points.length; k += 1) {
      if (segmentHitsBox(drawn.points[k]!, drawn.points[k + 1]!, title.box)) return { kind: 'through-title', node: title.id };
    }
  }
  // Last, and never an error on its own: a line cutting through a boundary neither end is in (or
  // along its outline) reads as belonging to it. Worth another anchoring when one avoids it; often none
  // does, and then the line stays as it is.
  for (const node of nodes) {
    if (ends.has(node.id) || node.type !== 'group') continue;
    const box = inset(node, BOUNDARY_INSET);
    for (let k = 0; k + 1 < drawn.points.length; k += 1) {
      if (segmentHitsBox(drawn.points[k]!, drawn.points[k + 1]!, box)) return { kind: 'through-boundary', node: node.id };
    }
  }
  return undefined;
}

/** How near either end of a boundary's title a line may pass before it runs through the words. */
const TITLE_GRAZE = 4;

/** Every boundary's title, where it is drawn — once per arrangement (the routing caches' key). */
const titleCache = new WeakMap<readonly DraftNode[], { id: string; box: Box }[]>();
function titlesIn(nodes: readonly DraftNode[]): { id: string; box: Box }[] {
  let titles = titleCache.get(nodes);
  if (titles) return titles;
  titles = [];
  const groups = nodes.filter((n) => n.type === 'group');
  // Colour never changes where text goes; the light theme measures as well as any.
  const ctx = groups.length ? { ...sizingContext(), measurer: getMeasurer() } : undefined;
  for (const group of groups) {
    const text = boundaryHeaderTextBox(group, ctx!);
    if (text) titles.push({ id: group.id, box: { x: group.x + text.x - TITLE_GRAZE, y: group.y + text.y, width: text.width + TITLE_GRAZE * 2, height: text.height } });
  }
  titleCache.set(nodes, titles);
  return titles;
}

/** How much longer (in `routeCost` terms) a route may get to keep out of a boundary it isn't in. */
const BOUNDARY_DETOUR = 320;

/** A line may run this close inside a boundary's outline before it counts as going through it. */
const BOUNDARY_INSET = 2;

/**
 * How many alternative anchorings are drawn in full for one connector before it is left as it is.
 * Each is a whole-view redraw, so this is what bounds a repair on a large diagram.
 */
const MAX_CHECKS = 24;

/**
 * The same, inside a work budget (`withBudget`: the editor's Arrange and Tidy up). A budget is spent in
 * the order connectors are repaired, so the other eighteen checks on one connector are paid for by
 * the connectors after it, which then go unrepaired: six lets the budget reach more of them. On the
 * gallery's starters (every Arrange and Tidy up of all fourteen, measured both ways) six and twenty-four
 * leave the same problems and the same crossings. An agent's request, bounded by time, keeps all
 * twenty-four: its layouts are what `tests/agent/gallery.test.ts` and `routing-quality.test.ts` pin.
 */
const BUDGETED_CHECKS = 6;

/**
 * Where a request's repairs stop: a deterministic count of work and a wall-clock time.
 *
 * `work` is what the editor's Arrange and Tidy up are bounded by (`withBudget`): units of drawing
 * (one connector drawn is one unit, `charge`), counted rather than timed, so the same diagram gives the
 * same arrangement on any machine, at any load. `deadline` (a `performance.now()` time) is what an
 * agent request is bounded by (`withDeadline`), and the editor's absolute safety net behind its work
 * budget — never the thing that decides a result on a machine that is merely slow.
 */
let workLimit = Number.POSITIVE_INFINITY;
let workUsed = 0;
let activeDeadline = Number.POSITIVE_INFINITY;
/** Set the first time a check finds the request out of time, so a result can say it stopped early. */
let cutShort = false;
/** Set when it was the clock that stopped it, and not the work budget — see `Bounded.timedOut`. */
let timedOut = false;

/**
 * Runs `work` with repairs bounded by `deadline`: past it, `repairAnchors` leaves the rest as they are
 * and the quality check reports what is left, so a request that can't be arranged in time fails as
 * unreadable instead of holding the editor.
 */
export function withDeadline<T>(deadline: number, work: () => T): T {
  const outer = activeDeadline;
  activeDeadline = Math.min(outer, deadline);
  try {
    return work();
  } finally {
    activeDeadline = outer;
  }
}

/** What a bounded run did: its result, the units of work it spent, and whether it stopped early. */
export interface Bounded<T> {
  value: T;
  used: number;
  /** A repair or an alternative was skipped because the budget was spent: the result is the best
   *  found so far, and running the same request again on it may find more. */
  partial: boolean;
  /** It was the wall-clock backstop that stopped it, not the budget — a machine too slow to spend the
   *  budget in time. Only then can the same diagram come out differently elsewhere. Implies `partial`. */
  timedOut: boolean;
}

/**
 * Runs `work` bounded by `limit` units of work (see `charge`), and, as a backstop only, by `backstopMs`
 * of wall-clock time. Which repairs run depends on the units spent so far and never on the clock, unless
 * the backstop trips; so a result is the same on any machine, and one the backstop stopped says so.
 *
 * With `backstopMs` the backstop is the only clock inside: it replaces a deadline the work runs under
 * (an agent request's `withDeadline`), which would otherwise decide what a budgeted repair does on a
 * machine that is merely slow. Without it, an outer deadline still applies.
 */
export function withBudget<T>(limit: { work: number; backstopMs?: number }, work: () => T): Bounded<T> {
  const outer = { limit: workLimit, used: workUsed, deadline: activeDeadline, cutShort, timedOut };
  workLimit = limit.work;
  workUsed = 0;
  cutShort = false;
  timedOut = false;
  if (limit.backstopMs !== undefined) activeDeadline = performance.now() + limit.backstopMs;
  try {
    const value = work();
    return { value, used: workUsed, partial: cutShort, timedOut };
  } finally {
    workLimit = outer.limit;
    workUsed = outer.used;
    activeDeadline = outer.deadline;
    cutShort = outer.cutShort;
    timedOut = outer.timedOut;
  }
}

/**
 * Runs `work` with at most `units` more units of the budget (and no more than what is left): the
 * request's budget split between parts that must each get some, such as the two reading directions
 * of an Arrange. A slice that runs out leaves the rest of the budget as it was.
 */
export function withinWork<T>(units: number, work: () => T): T {
  const outer = workLimit;
  workLimit = Math.min(outer, workUsed + units);
  try {
    return work();
  } finally {
    workLimit = outer;
  }
}

/** The units of work left in the budget; infinite outside one. */
export function workLeft(): number {
  return workLimit - workUsed;
}

/**
 * The wall-clock backstop of the caption repair a request ends with (`compile.ts`, `patch.ts`), which is
 * bounded by its work budget: far past what that budget takes, and short enough that a request that
 * reached its own deadline (`SOFT_BUDGET_MS`) first still answers before the worker is stopped
 * (`HARD_LIMIT_MS`, `offThread.ts`).
 */
export const CAPTION_BACKSTOP_MS = 8_000;

/** Spends `units` of the budget (see `withBudget`); free outside one. */
export function charge(units: number): void {
  workUsed += units;
}

/** Whether the request's budget or time is up (see `withBudget`, `withDeadline`). */
export function pastDeadline(): boolean {
  if (workUsed > workLimit) {
    cutShort = true;
    return true;
  }
  if (performance.now() > activeDeadline) {
    cutShort = true;
    timedOut = true;
    return true;
  }
  return false;
}

/** The units an assessment of `count` drawn lines is charged: every pair of them is compared. */
export const assessmentCost = (count: number) => Math.ceil((count * (count - 1)) / 2 / PAIRS_PER_UNIT);

/**
 * Whether the budget can pay for an assessment of `count` lines. One it can't is charged all the same,
 * so the units spent are what they always were, but not done: the next check stops the repair and
 * throws its answer away, and comparing every pair of lines is the costliest step a repair takes — on
 * 6,000 connectors, most of a minute spent for an answer nobody read. Free outside a budget.
 */
function affords(count: number): boolean {
  const cost = assessmentCost(count);
  if (workUsed + cost <= workLimit) return true;
  charge(cost);
  pastDeadline();
  return false;
}

function skewed(edge: Pick<DraftEdge, 'sourceAnchor' | 'targetAnchor'>, points: readonly Point[]): boolean {
  const from = edge.sourceAnchor?.side;
  const to = edge.targetAnchor?.side;
  const start = points[0];
  const end = points[points.length - 1];
  if (!start || !end) return false;
  if ((from === 'left' && to === 'right') || (from === 'right' && to === 'left')) return Math.abs(start.y - end.y) > 1;
  if ((from === 'top' && to === 'bottom') || (from === 'bottom' && to === 'top')) return Math.abs(start.x - end.x) > 1;
  return false;
}

/** Under this, a skewed connector's ends are meant to be level: the step reads as a slip, not a turn. */
const NEAR_MISS = 10;

/** Whether a connector's facing ends miss each other by a few pixels — the sideways step the quality
 *  check reports as a jog. A repair may not end on one: a 39px step turned into a 3px one is no
 *  easier to read, only harder to notice. It used to slip through when the near miss also left a
 *  caption over a shape and was passed over for that; once captions clear their shapes, only this
 *  keeps it from being the cheapest fix. */
function nearMiss(edge: Pick<DraftEdge, 'sourceAnchor' | 'targetAnchor'>, points: readonly Point[]): boolean {
  if (!skewed(edge, points)) return false;
  const start = points[0]!;
  const end = points[points.length - 1]!;
  const horizontal = edge.sourceAnchor?.side === 'left' || edge.sourceAnchor?.side === 'right';
  return Math.abs(horizontal ? start.y - end.y : start.x - end.x) < NEAR_MISS;
}

/** What routing one candidate on its own (`roughCost`: an obstacle search, no plans) costs, in connectors drawn. */
const ROUGH_ROUTE_UNITS = 2;

/** One way to anchor a connector a repair may try, and what drawing it on its own costs (`roughCost`). */
interface Ranked {
  source: DraftEdge['sourceAnchor'];
  target: DraftEdge['targetAnchor'];
  cost: number;
}

/** How many pairs of drawn lines compare as cheaply as one connector is drawn (see `charge`). */
const PAIRS_PER_UNIT = 64;

export interface RouteAssessment {
  problems: Map<string, RouteProblem>;
  unresolved: Set<string>;
  crossings: number;
  crossed: Set<string>;
  detours: Set<string>;
  cost: number;
  obstruction: number;
  overlap: number;
  bundled: number;
}

/** Score the complete view: shared corridors can move connectors that share neither endpoint. */
export function assessRoutes(nodes: readonly DraftNode[], edges: readonly DraftEdge[], drawn: readonly Other[], byId: Map<string, DraftNode>): RouteAssessment {
  const problems = new Map<string, RouteProblem>();
  const unresolved = new Set<string>();
  const crossed = new Set<string>();
  const detours = new Set<string>();
  const places = new Set<string>();
  const edgeMap = new Map(edges.map((e) => [e.id, e]));
  const runs = drawn.map((d) => runsOf(d.points));
  // Every pair of lines is compared for shared runs and crossings: counted like the draws are.
  charge(assessmentCost(drawn.length));
  let cost = 0;
  let obstruction = 0;
  let overlap = 0;
  let bundled = 0;
  for (let i = 0; i < drawn.length; i += 1) {
    const route = drawn[i]!;
    const edge = edgeMap.get(route.id)!;
    const problem = problemOf(edge, route, nodes, drawn, byId);
    if (problem) {
      problems.set(edge.id, problem);
      if (problem.kind !== 'through-boundary' && problem.kind !== 'shared-run') obstruction += 1;
    }
    if (route.spine) bundled += 1;
    if (route.status) unresolved.add(edge.id);
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (source && target && isDetour(route.points, source, target)) detours.add(edge.id);
    cost += routeCost(route.points);
    for (let j = 0; j < i; j += 1) {
      const other = drawn[j]!;
      if (together(route, other)) continue;
      overlap += sharedRun(route.points, other.points);
      const pair = [route.spine ?? route.id, other.spine ?? other.id].sort().join('\0');
      for (const p of crossingsBetween(runs[i]!, runs[j]!)) {
        places.add(`${pair}\0${Math.round(p.x)}\0${Math.round(p.y)}`);
        crossed.add(route.id);
        crossed.add(other.id);
      }
    }
  }
  return { problems, unresolved, crossings: places.size, crossed, detours, cost, obstruction, overlap, bundled };
}

/** A repair may never make a previously readable connector unreadable, including outside its scope. */
export function preservesReadability(before: RouteAssessment, after: RouteAssessment): boolean {
  for (const id of after.unresolved) if (!before.unresolved.has(id)) return false;
  for (const [id, problem] of after.problems) {
    const old = before.problems.get(id);
    if (!old || (old.kind === 'through-boundary' && problem.kind !== 'through-boundary')) return false;
  }
  if (after.obstruction !== before.obstruction) return after.obstruction < before.obstruction;
  if (after.overlap > before.overlap + 1) return false;
  if (after.overlap < before.overlap - 1) return true;
  return after.crossings <= before.crossings && after.detours.size <= before.detours.size;
}

/**
 * Re-anchors, in place, every edge in `targets` whose drawn route or caption runs over a shape or
 * another caption, judged among `all` edges (fan-out spines and lanes depend on the neighbours).
 *
 * Work is bounded: the whole diagram is drawn once, and a candidate re-draws only the connectors
 * sharing an end with the one being moved as a cheap screen. Surviving candidates are checked
 * against the whole view, including unrelated connectors sharing a corridor. Candidates are
 * ranked by a route drawn without trunks or lanes — cheap, and close enough to order them — and at
 * most `MAX_CHECKS` (`BUDGETED_CHECKS` inside a work budget) are drawn in full. The request's budget (`withBudget`, `withDeadline`) stops the
 * search early, between candidates and inside a connector's candidate loop, not only between
 * connectors; what is left unrepaired, the quality check then reports.
 */
export function repairAnchors(
  targets: DraftEdge[],
  nodes: readonly DraftNode[],
  caption?: CaptionSize,
  all: readonly DraftEdge[] = targets,
  polish = false,
): void {
  targets = targets.filter((e) => !isCollapsedCompensation(e));
  all = visibleEdges(all);
  if (!targets.length || pastDeadline()) return;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const moving = new Map(targets.map((t) => [t.id, t]));
  const current = () => all.map((e) => moving.get(e.id) ?? e);
  let edges = current();
  let drawn = new Map(othersOf(nodes, edges, caption, undefined, byId).map((o) => [o.id, o]));
  // Past the budget no connector below would be repaired: the view is left as it is.
  if (!affords(drawn.size)) return;
  let assessment = assessRoutes(nodes, edges, [...drawn.values()], byId);
  // The side an automatic end of a connector this repair isn't moving is drawn on — fixed for it.
  const autoSides = new Map<string, { source?: Side; target?: Side }>();
  for (const e of all) {
    if (moving.has(e.id) || (e.sourceAnchor && e.targetAnchor)) continue;
    const request = connectorRoutes(e, { nodes, edges }, 'transient', byId)?.request;
    if (request) autoSides.set(e.id, { source: request.source.side, target: request.target.side });
  }
  const sideOf = (e: DraftEdge, end: 'source' | 'target') => (end === 'source' ? e.sourceAnchor?.side : e.targetAnchor?.side) ?? autoSides.get(e.id)?.[end];
  // How a connector's anchorings rank, cheapest first (`roughCost`): a matter of the shapes and of
  // that connector alone, and a repair moves no shape, so each is worked out — and paid for — once
  // in a repair, however often its connector is moved. One is moved again for its own problem after
  // a neighbour's, or for tidiness after a fix; ranked afresh each time, the same 144 routes were
  // drawn and charged again, a third of what a repair following a flow cost on the Microservices
  // starter.
  const rankings = new Map<string, Ranked[]>();
  /**
   * Re-anchors `mover` until every connector in `clean` is drawn without a problem — the first such
   * anchoring, cheapest first — or puts it back and says it couldn't.
   */
  const tryMove = (mover: DraftEdge, clean: readonly DraftEdge[], why: RouteProblem['kind'] | 'tidiness' | 'crossing' | 'detour' | 'unresolved'): boolean => {
    if (mover.waypoints?.length || mover.routeMode === 'direct') return false;
    const soft = why === 'tidiness' || why === 'crossing' || why === 'detour';
    const before = assessment;
    const original = { sourceAnchor: mover.sourceAnchor, targetAnchor: mover.targetAnchor };
    const occupied = (id: string, side: Side | undefined) => edges.some((e) => e.id !== mover.id && (
      (e.source === id && sideOf(e, 'source') === side) || (e.target === id && sideOf(e, 'target') === side)
    ));
    if (why === 'tidiness' && (occupied(mover.source, original.sourceAnchor?.side) || occupied(mover.target, original.targetAnchor?.side))) return false;
    // Crossing a boundary is the mildest problem: fixing a worse one may leave a line crossing one
    // (the best of those is kept in case nothing clears everything), and neither case is worth a
    // detour much longer than the route it would replace.
    const originalCost = roughCost(mover, nodes, byId) ?? Number.POSITIVE_INFINITY;
    let fallback: { source: DraftEdge['sourceAnchor']; target: DraftEdge['targetAnchor']; next: DraftEdge[]; others: Other[]; assessment: RouteAssessment; cost: number } | undefined;
    const ends = new Set(clean.flatMap((e) => [e.source, e.target]));
    const touching = edges.filter((e) => ends.has(e.source) || ends.has(e.target));
    const neighbours = new Set(touching.map((e) => e.id));
    const hood = new Set(touching.flatMap((e) => [e.source, e.target]));
    const edge = mover;
    // An end on a sequence's participant stays where it is: part of what the ranking is of.
    const pinnedAt = (anchor: DraftEdge['sourceAnchor']) => (anchor?.participantId ? `${anchor.participantId}:${anchor.side}` : '');
    const rankingKey = `${edge.id}\u0000${pinnedAt(original.sourceAnchor)}\u0000${pinnedAt(original.targetAnchor)}`;
    let ranked = rankings.get(rankingKey);
    if (!ranked) {
      const candidates: Ranked[] = [];
      let complete = true;
      // A Junction end tries only the middle of a side, the one point it has (`middlePointsOnly`).
      const sourceMiddle = middlePointsOnly(byId.get(edge.source)?.type);
      const targetMiddle = middlePointsOnly(byId.get(edge.target)?.type);
      offsets: for (const [sourceOffset, targetOffset] of OFFSET_PAIRS) {
        if ((sourceMiddle && sourceOffset !== 0.5) || (targetMiddle && targetOffset !== 0.5)) continue;
        for (const source of SIDES) {
          for (const target of SIDES) {
            if (pastDeadline()) {
              complete = false;
              break offsets;
            }
            charge(ROUGH_ROUTE_UNITS);
            if (original.sourceAnchor?.participantId && (source !== original.sourceAnchor.side || sourceOffset !== 0.5)) continue;
            if (original.targetAnchor?.participantId && (target !== original.targetAnchor.side || targetOffset !== 0.5)) continue;
            const sourceAnchor = original.sourceAnchor?.participantId ? original.sourceAnchor : { side: source, offset: sourceOffset };
            const targetAnchor = original.targetAnchor?.participantId ? original.targetAnchor : { side: target, offset: targetOffset };
            const cost = roughCost({ ...edge, sourceAnchor, targetAnchor }, nodes, byId);
            if (cost === undefined) continue;
            const offCentre = (sourceOffset === 0.5 ? 0 : OFF_CENTRE_COST) + (targetOffset === 0.5 ? 0 : OFF_CENTRE_COST);
            candidates.push({ source: sourceAnchor, target: targetAnchor, cost: cost + offCentre });
          }
        }
      }
      candidates.sort((a, b) => a.cost - b.cost);
      // The cheapest way out of each pair of sides first, then the rest: otherwise every check can go
      // on offset variants of one shape (an L) while the one that works (a U under both ends, for a
      // connector coming back) is never drawn at all.
      const seenSides = new Set<string>();
      const firsts: Ranked[] = [];
      const rest: Ranked[] = [];
      for (const candidate of candidates) {
        const key = `${candidate.source?.side}|${candidate.target?.side}`;
        (seenSides.has(key) ? rest : firsts).push(candidate);
        seenSides.add(key);
      }
      ranked = [...firsts, ...rest];
      // One the budget cut short is used as far as it got, and never kept as the whole ranking.
      if (complete) rankings.set(rankingKey, ranked);
    }
    let fixed = false;
    for (const candidate of ranked.slice(0, Number.isFinite(workLimit) ? BUDGETED_CHECKS : MAX_CHECKS)) {
      if (pastDeadline()) break;
      if (why === 'tidiness' && (occupied(mover.source, candidate.source?.side) || occupied(mover.target, candidate.target?.side))) continue;
      // A readable but skewed connector can often lose an elbow simply by meeting the adjacent
      // side. Keep the current anchors unless the saving is substantial, not a pixel-level tie.
      if (why === 'tidiness' && candidate.cost >= originalCost - BEND_COST / 2) continue;
      if (why === 'through-boundary' && candidate.cost > originalCost + BOUNDARY_DETOUR) continue;
      if (fallback && candidate.cost > fallback.cost + BOUNDARY_DETOUR) break;
      edge.sourceAnchor = candidate.source;
      edge.targetAnchor = candidate.target;
      // A fresh array per arrangement (the routing caches are keyed by it), and planned over the
      // neighbourhood first for a cheap screen. The full-view check below also catches separation
      // changes along shared corridors beyond these two hops.
      const next = current();
      const local = next.filter((e) => hood.has(e.source) || hood.has(e.target));
      const fresh = new Map(othersOf(nodes, local, caption, undefined, byId).filter((o) => neighbours.has(o.id)).map((o) => [o.id, o]));
      const others = [...drawn.values()].map((o) => fresh.get(o.id) ?? o);
      // Whatever the move is for, it may not leave its own line slipping a few pixels sideways — a
      // jog — unless it already did; another side or offset that clears the problem reads better.
      const moved = fresh.get(mover.id);
      const was = drawn.get(mover.id);
      if (moved && nearMiss(mover, moved.points) && !(was && nearMiss(original, was.points))) continue;
      if (why === 'tidiness' && clean.some((e) => {
        const before = drawn.get(e.id);
        const after = fresh.get(e.id);
        if (!before || !after) return true;
        const beforeAnchors = e.id === mover.id ? original : e;
        if (!skewed(beforeAnchors, before.points) && skewed(e, after.points)) return true;
        // Saving an elbow on this connector must not put one on an already-straight neighbour.
        return routeCost(after.points) > routeCost(before.points) - (e.id === mover.id ? BEND_COST / 2 : -1);
      })) continue;
      const problems = clean.map((e) => routeProblem(moving.get(e.id) ?? e, nodes, local, caption, others, byId));
      // Local checks only screen candidates. Separation and endpoint plans depend on the whole
      // view, so accept using fresh full-view geometry, never the neighbourhood approximation.
      if (problems.some((p) => p && p.kind !== 'through-boundary')) continue;
      const full = othersOf(nodes, next, caption, undefined, byId);
      // Past the budget this candidate is passed over, and the search ends at the next check.
      if (!affords(full.length)) continue;
      const after = assessRoutes(nodes, next, full, byId);
      if (pastDeadline() || !preservesReadability(before, after)) continue;
      if (why === 'unresolved' && after.unresolved.has(mover.id)) continue;
      if (soft) {
        if (after.obstruction > before.obstruction || after.overlap > before.overlap + 1 || after.bundled < before.bundled || after.crossings > before.crossings || after.detours.size > before.detours.size) continue;
        if ([...after.crossed].some((id) => !before.crossed.has(id)) || [...after.detours].some((id) => !before.detours.has(id))) continue;
        const simpler = after.cost < before.cost - BEND_COST / 2;
        const fewerCrossings = after.crossings < before.crossings;
        const fewerDetours = after.detours.size < before.detours.size;
        if (why === 'crossing' ? !fewerCrossings : why === 'detour' ? !fewerDetours && !simpler : !simpler) continue;
        if (after.cost > before.cost + BOUNDARY_DETOUR) continue;
      }
      const finalProblems = clean.map((e) => after.problems.get(e.id));
      if (finalProblems.every((p) => !p)) {
        fixed = true;
        assessment = after;
        edges = next;
        drawn = new Map(full.map((o) => [o.id, o]));
        break;
      }
      if (!fallback && why !== 'through-boundary' && !soft && finalProblems.every((p) => !p || p.kind === 'through-boundary')) {
        fallback = { source: candidate.source, target: candidate.target, next, others: full, assessment: after, cost: candidate.cost };
      }
    }
    if (!fixed && fallback) {
      edge.sourceAnchor = fallback.source;
      edge.targetAnchor = fallback.target;
      assessment = fallback.assessment;
      edges = fallback.next;
      drawn = new Map(fallback.others.map((o) => [o.id, o]));
      fixed = true;
    }
    if (!fixed) Object.assign(edge, original);
    return fixed;
  };

  for (const edge of targets) {
    if (pastDeadline()) return;
    if (edge.waypoints?.length || edge.routeMode === 'direct') continue;
    const problem = assessment.problems.get(edge.id);
    if (!problem && assessment.unresolved.has(edge.id)) {
      tryMove(edge, [edge], 'unresolved');
      continue;
    }
    if (!problem) {
      // Hard readability checks do not flag a needless elbow. Tidy only automatic routes, and
      // require the already-readable neighbours to remain readable when their shared routing moves.
      const route = drawn.get(edge.id);
      const why = polish && assessment.crossed.has(edge.id) ? 'crossing' : polish && assessment.detours.has(edge.id) ? 'detour' : 'tidiness';
      if (!route || (why === 'tidiness' && bendsOf(route.points) < 2)) continue;
      const touching = edges.filter((e) => e.source === edge.source || e.target === edge.source || e.source === edge.target || e.target === edge.target);
      const plan = routingPlan(nodes, edges, 'transient');
      if (touching.some((e) => plan.spineFor(e.id))) continue;
      const clean = touching.filter((e) => !routeProblem(e, nodes, edges, caption, [...drawn.values()], byId));
      tryMove(edge, clean, why);
      continue;
    }
    // Trouble between two connectors (a line through the other's caption, the two on top of each
    // other): moving the *other* one first often keeps this one straight — cheaper than sending a
    // straight connector on a detour around its neighbour's line.
    const between = problem.kind === 'label-crossed' || problem.kind === 'label-collision' || problem.kind === 'shared-run';
    const other = between ? moving.get(problem.node) : undefined;
    if (other && other !== edge && tryMove(other, [edge, other], problem.kind)) continue;
    tryMove(edge, [edge], problem.kind);
  }
}

/** A route's cost as `routeCost` would give it, drawn without trunks or lanes (see `repairAnchors`). */
function roughCost(edge: DraftEdge, nodes: readonly DraftNode[], byId: Map<string, DraftNode>): number | undefined {
  // A pair of sides the router wouldn't draw as given (one facing away, the line cutting back
  // through a shape) is no candidate at all: its recorded anchors would describe another route.
  if (!anchorsHold(edge, byId)) return undefined;
  try {
    const route = routeEdge(edge, byId, { obstacles: obstaclesForEdge(nodes, edge.source, edge.target, 'transient') });
    return route ? routeCost(pathPoints(route.d)) : undefined;
  } catch {
    return undefined;
  }
}

/** How many times `relaxLayoutAnchors` looks at a whole view to let a group of pins go. */
const RELEASE_LOOKS = 48;
/** How much longer a line may be drawn with its pins let go, in pixels: an end that slid along its
 *  side, never a bend (`BEND_COST` is many times this). */
const RELEASE_SLACK = 2;

/** A pin the layout kept on a connector it drew, for the receipt: the end, and why. */
export interface KeptPin {
  id: string;
  end: 'source' | 'target';
  /** `layout`: an automatic end would draw this line differently, so the layout's choice stays. */
  reason: 'layout';
}

/** How a connector is drawn, as one comparable string: both lines and where the label sits. */
function drawnKey(edge: DraftEdge, doc: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] }, byId: Map<string, DraftNode>): string {
  const routes = routesOf(edge, doc, byId);
  if (!routes) return '';
  return `${routes.request.d}|${routes.request.labelX},${routes.request.labelY}|${routes.response?.d ?? ''}`;
}

/**
 * Lets the ends a layout chose for connectors it drew (`created`, by id) attach automatically wherever
 * that draws the very same picture — so a diagram an agent drew follows its shapes when a person moves
 * them, the way one they drew themselves does (see the pin contract in `edges/routing.ts`).
 *
 * Nothing is guessed about anyone's intent: only connectors this operation drew are touched, and an
 * end the agent placed itself (`requested`, `id:source` or `id:target`) stays pinned. Every connector
 * in `all` is compared as drawn before and after. Authoring may opt into `polish`, which also accepts
 * a substantially simpler automatic picture after checking every route and caption in the view, and
 * then lets go of every remaining pin whose line reads no worse without it.
 * Otherwise a created connector whose line would change, or that
 * shares a shape with any connector that would, keeps its layout pins, until nothing changes — and if
 * that can't be shown in time, every layout pin stays. Returns a new edge list (plans are cached by
 * the list, so it is never edited in place) and the ends kept pinned.
 */
export function relaxLayoutAnchors(
  created: ReadonlySet<string>,
  nodes: readonly DraftNode[],
  all: readonly DraftEdge[],
  requested: ReadonlySet<string> = new Set(),
  options: { polish?: boolean; caption?: CaptionSize } = {},
): { edges: DraftEdge[]; kept: KeptPin[] } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const snapshot = (edges: readonly DraftEdge[]) => new Map(edges.map((e) => [e.id, drawnKey(e, { nodes, edges }, byId)]));
  const mine = all.filter((e) => created.has(e.id));
  // Which ends may go automatic: an end with a layout pin, not one the agent asked for, not a bent line.
  const relaxed = new Map<string, { source: boolean; target: boolean }>();
  for (const edge of mine) {
    if (edge.waypoints?.length) continue;
    const source = Boolean(edge.sourceAnchor) && !edge.sourceAnchor?.participantId && !requested.has(`${edge.id}:source`);
    const target = Boolean(edge.targetAnchor) && !edge.targetAnchor?.participantId && !requested.has(`${edge.id}:target`);
    if (source || target) relaxed.set(edge.id, { source, target });
  }
  const apply = () => all.map((e) => {
    const ends = relaxed.get(e.id);
    if (!ends) return e;
    const next = { ...e };
    if (ends.source) delete next.sourceAnchor;
    if (ends.target) delete next.targetAnchor;
    return next;
  });
  // Release only a checked state; an unproven candidate keeps every layout pin.
  let settled = relaxed.size === 0;
  if (!settled) {
    const before = snapshot(all);
    // Layout pins are provisional for newly authored lines. Prefer the automatic picture when it
    // is substantially simpler and the complete view stays readable; untouched lines stay exact.
    // This matters after facing-side alignment: a layout's old offsets can otherwise freeze a loop.
    if (options.polish && !pastDeadline()) {
      const candidate = apply();
      const now = snapshot(candidate);
      if (all.every(e => created.has(e.id) || now.get(e.id) === before.get(e.id))) {
        const original = othersOf(nodes, all, options.caption, undefined, byId);
        const automatic = othersOf(nodes, candidate, options.caption, undefined, byId);
        const was = assessRoutes(nodes, all, original, byId);
        const next = assessRoutes(nodes, candidate, automatic, byId);
        const costs = new Map(original.map(e => [e.id, routeCost(e.points)]));
        if (!pastDeadline() && preservesReadability(was, next)
          && next.obstruction <= was.obstruction && next.overlap <= was.overlap + 1
          && next.bundled >= was.bundled && next.crossings <= was.crossings
          && [...next.crossed].every(id => was.crossed.has(id))
          && [...next.detours].every(id => was.detours.has(id))
          && next.cost < was.cost - BEND_COST / 2
          && automatic.every(e => routeCost(e.points) <= (costs.get(e.id) ?? 0) + 1)) {
          settled = true;
        }
      }
    }
    for (let round = 0; !settled && round < 8 && relaxed.size; round += 1) {
      if (pastDeadline()) break;
      const now = snapshot(apply());
      const changed = all.filter((e) => now.get(e.id) !== before.get(e.id));
      if (changed.length === 0) {
        settled = true;
        break;
      }
      let restored = false;
      for (const edge of changed) {
        if (relaxed.delete(edge.id)) {
          restored = true;
          continue;
        }
        // Someone else's line moved: the created connectors sharing a shape with it go back.
        for (const other of mine) {
          const shares = other.source === edge.source || other.source === edge.target || other.target === edge.source || other.target === edge.target;
          if (shares && relaxed.delete(other.id)) restored = true;
        }
      }
      if (!restored) break;
      if (relaxed.size === 0) settled = true;
    }
  }
  if (!settled) relaxed.clear();
  let edges = apply();
  // What is still pinned is pinned because an automatic end would draw its line a little
  // differently: a few pixels along the side, usually, where the layout chose a handle and the router
  // would centre or spread. Most of a drawn diagram was left pinned on that account, and a pinned end
  // does not follow its shape when a person moves it. Authoring lets those go too, wherever the view
  // reads no worse for it: nothing through a shape, no new crossing, overlap or detour, no caption
  // lost, no line longer or more bent than it was, and nobody else's line moved at all. Tried in
  // groups that halve when one fails, so a large view costs a bounded number of looks.
  if (options.polish && settled && !pastDeadline()) {
    const held = (e: DraftEdge) => !e.waypoints?.length && created.has(e.id)
      && ((Boolean(e.sourceAnchor) && !e.sourceAnchor?.participantId && !requested.has(`${e.id}:source`))
        || (Boolean(e.targetAnchor) && !e.targetAnchor?.participantId && !requested.has(`${e.id}:target`)));
    const released = (list: readonly DraftEdge[], ids: ReadonlySet<string>) => list.map((e) => {
      if (!ids.has(e.id)) return e;
      const next = { ...e };
      if (next.sourceAnchor && !next.sourceAnchor.participantId && !requested.has(`${e.id}:source`)) delete next.sourceAnchor;
      if (next.targetAnchor && !next.targetAnchor.participantId && !requested.has(`${e.id}:target`)) delete next.targetAnchor;
      return next;
    });
    const judge = (list: readonly DraftEdge[]) => {
      const drawn = othersOf(nodes, list, options.caption, undefined, byId);
      // The room each caption has along its line: a straighter line is often a shorter one, and
      // words that fitted on the run they had are cut short on the one that is left.
      const room = new Map(drawn.filter((e) => e.chip).map((e) => {
        const edge = list.find((candidate) => candidate.id === e.id);
        return [e.id, (edge && routesOf(edge, { nodes, edges: list }, byId)?.request.labelRoom) || 0] as const;
      }));
      return { drawn, room, found: assessRoutes(nodes, list, drawn, byId), keys: snapshot(list) };
    };
    let now = judge(edges);
    const queue: string[][] = [edges.filter(held).map((e) => e.id)];
    for (let looks = 0; queue.length && looks < RELEASE_LOOKS && !pastDeadline(); looks += 1) {
      const group = queue.shift()!;
      if (group.length === 0) continue;
      const candidate = released(edges, new Set(group));
      const next = judge(candidate);
      const costs = new Map(now.drawn.map((e) => [e.id, routeCost(e.points)]));
      const reads = candidate.every((e) => created.has(e.id) || next.keys.get(e.id) === now.keys.get(e.id))
        && preservesReadability(now.found, next.found)
        && next.found.obstruction <= now.found.obstruction && next.found.overlap <= now.found.overlap
        && next.found.bundled >= now.found.bundled && next.found.crossings <= now.found.crossings
        && [...next.found.crossed].every((id) => now.found.crossed.has(id))
        && [...next.found.detours].every((id) => now.found.detours.has(id))
        && next.drawn.length === now.drawn.length
        && next.drawn.every((e) => routeCost(e.points) <= (costs.get(e.id) ?? 0) + RELEASE_SLACK)
        && [...now.room].every(([id, had]) => {
          const has = next.room.get(id);
          const needs = next.drawn.find((e) => e.id === id)?.chip?.width ?? 0;
          // No room at all is a caption carried on a shared trunk, where it has all it needs: it
          // stays there, or the branch it moves to holds it whole.
          return has !== undefined && (has >= needs || (had === 0 ? has === 0 : has >= had - 0.5));
        });
      if (reads) {
        edges = candidate;
        now = next;
      } else if (group.length > 1) {
        const half = Math.ceil(group.length / 2);
        queue.push(group.slice(0, half), group.slice(half));
      }
    }
  }
  const kept: KeptPin[] = [];
  for (const edge of edges) {
    if (!created.has(edge.id) || edge.waypoints?.length) continue;
    for (const end of ['source', 'target'] as const) {
      const anchor = end === 'source' ? edge.sourceAnchor : edge.targetAnchor;
      if (anchor && !requested.has(`${edge.id}:${end}`)) kept.push({ id: edge.id, end, reason: 'layout' });
    }
  }
  return { edges, kept };
}
