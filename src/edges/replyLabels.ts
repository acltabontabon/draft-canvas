/**
 * Room between the reply labels of neighbouring connectors.
 *
 * A reply's words are placed from its own connector alone (`responseLabelAnchor`): on the reply's run,
 * beside the request's label. Two replies that come home along the same corridor — a coordinator's
 * "reserved / failed" and "scheduled / failed" — were each placed without the other in view, and on a
 * short corridor one was written over the end of the next.
 *
 * This plan looks at every reply label in the view at once and, where two overlap, slides each along
 * its own run, away from the other, only as far as it takes and never past the run's corners. A label
 * with nowhere to go stays put and its neighbour takes the whole step. One that another connector's
 * line runs through then slides the same way, to the nearest place with nothing in it. Nothing else
 * moves: not the lines, not the request's words (`wordsPlan.ts` moves those, once the replies are put).
 *
 * Presentation only, like trunks and line jumps: nothing is saved. Memoized on the (nodes, edges)
 * pair, so a connector asks for its own shift on every render for nothing, and the shift it gets back
 * is the same object until it really changes.
 */

import { categoryOf } from '../document/connectorSemantics';
import type { DraftEdge, DraftNode } from '../document/types';
import { connectorWords } from './captionBox';
import { connectorRouteInputs, connectorRoutes } from './connectorRoutes';
import { edgeRoutes, type EdgeRoutes } from './edgeRoutes';
import { labelGroupPlan } from './labelGroups';
import { MarkGrid, type GridMark } from './markGrid';
import { LABEL_PADDING_X, LABEL_PADDING_Y, layoutEdgeResponse } from './labelLayout';
import { LABEL_BEND_CLEARANCE, LABEL_LINE_GAP, arrowheadBox, bodiesOf, flattenPath, flattenedRoute, segmentCrossesBox, type Rect } from './routing';
import { sameRouteGeometryAround, type PlanScope } from './sameGeometry';

export interface ReplyShift {
  x: number;
  y: number;
}

export interface ReplyLabelPlan {
  /** How far this connector's reply label moves from its anchor; `undefined` for most. */
  shiftFor(edgeId: string): ReplyShift | undefined;
}

/** Between two reply labels once they have been moved apart. */
const GAP = 6;
/** Passes over the pairs: a label pushed clear of one neighbour can land on the next. */
const PASSES = 3;
/** Past this many reply labels the pairwise look is not worth its cost; they stay as placed. */
const MAX_LABELS = 400;
/** The places tried along a run for a label with a line through it: this far apart. */
const STEP = 12;

const NONE: ReplyLabelPlan = { shiftFor: () => undefined };

interface Placed {
  id: string;
  /** The label's box at its anchor. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Whether its run is level, so it slides along x; otherwise along y. */
  level: boolean;
  /** How far it may slide back and forward along its run. */
  back: number;
  forward: number;
  /** How far it has slid. */
  moved: number;
}

/** The box a connector's reply words take, moved by `shift`; `null` when it says nothing back. */
export function replyLabelBox(edge: DraftEdge, routes: EdgeRoutes | null, shift?: ReplyShift): Rect | null {
  const text = edge.response?.trim();
  const at = routes?.responseLabel;
  if (!text || !edge.hasResponse || !routes?.response || !at) return null;
  const layout = layoutEdgeResponse(text);
  const width = layout.width + LABEL_PADDING_X * 2;
  const height = layout.height + LABEL_PADDING_Y * 2;
  // `labelChipRect`'s geometry: a chip over or under a level run, or beside an upright one.
  const x = at.side === 'right' ? at.x + LABEL_LINE_GAP - LABEL_PADDING_X : at.side === 'left' ? at.x - LABEL_LINE_GAP + LABEL_PADDING_X - width : at.x - width / 2;
  const y = at.side === 'bottom' ? at.y + LABEL_LINE_GAP - LABEL_PADDING_Y : at.side === 'top' ? at.y - LABEL_LINE_GAP + LABEL_PADDING_Y - height : at.y - height / 2;
  return { x: x + (shift?.x ?? 0), y: y + (shift?.y ?? 0), width, height };
}

function place(edge: DraftEdge, doc: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] }, byId: ReadonlyMap<string, DraftNode>, scope: PlanScope): Placed | null {
  if (!edge.hasResponse || !edge.response?.trim()) return null;
  const routes = connectorRoutes(edge, doc, scope, byId);
  const box = replyLabelBox(edge, routes);
  const at = routes?.responseLabel;
  if (!box || !routes?.response || !at) return null;
  const level = at.side === 'top' || at.side === 'bottom';

  // The stretch of the reply the anchor sits on, and how much of it is left either way.
  let back = 0;
  let forward = 0;
  const vertices = flattenPath(routes.response.d);
  for (let i = 1; i < vertices.length; i += 1) {
    const a = vertices[i - 1]!;
    const b = vertices[i]!;
    const along = level ? Math.abs(b.y - a.y) < 0.5 && Math.abs(at.y - a.y) < 0.5 : Math.abs(b.x - a.x) < 0.5 && Math.abs(at.x - a.x) < 0.5;
    if (!along) continue;
    const [from, to, here] = level ? [Math.min(a.x, b.x), Math.max(a.x, b.x), at.x] : [Math.min(a.y, b.y), Math.max(a.y, b.y), at.y];
    if (here < from - 0.5 || here > to + 0.5) continue;
    back = Math.max(0, here - from - LABEL_BEND_CLEARANCE);
    forward = Math.max(0, to - here - LABEL_BEND_CLEARANCE);
    break;
  }
  return { id: edge.id, x: box.x, y: box.y, width: box.width, height: box.height, level, back, forward, moved: 0 };
}

/**
 * How `a` and `b` would come `need` apart along one axis: only the labels whose run lies along it
 * move, the one that comes first going back and the other forward, each within what its run has
 * left. Two movers share the step; one that runs out leaves the rest to the other.
 */
function separation(a: Placed, b: Placed, level: boolean, need: number, aFirst: boolean): { need: number; reach: number; steps: [Placed, number][] } {
  const [first, second] = aFirst ? [a, b] : [b, a];
  const roomFirst = first.level === level ? first.back + first.moved : 0;
  const roomSecond = second.level === level ? second.forward - second.moved : 0;
  let stepFirst = Math.min(roomFirst > 0 && roomSecond > 0 ? need / 2 : need, roomFirst);
  const stepSecond = Math.min(need - stepFirst, roomSecond);
  stepFirst = Math.min(need - stepSecond, roomFirst);
  const steps: [Placed, number][] = [];
  if (stepFirst > 0) steps.push([first, -stepFirst]);
  if (stepSecond > 0) steps.push([second, stepSecond]);
  return { need, reach: stepFirst + stepSecond, steps };
}

const boxOf = (p: Placed) => ({ x: p.x + (p.level ? p.moved : 0), y: p.y + (p.level ? 0 : p.moved), width: p.width, height: p.height });

const overlaps = (a: Rect, b: Rect, gap = 0) =>
  a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;

/** Slides each label with another connector's line, or its own request's, through it to the nearest
 *  place on its run that is clear of every line, shape and word; one with none stays. */
function keepOffLines(placed: readonly Placed[], doc: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] }, byId: ReadonlyMap<string, DraftNode>, scope: PlanScope): void {
  const groups = labelGroupPlan(doc.nodes, doc.edges, scope);
  const lines = new MarkGrid<GridMark & { reply?: string }>();
  const taken = new MarkGrid<GridMark>();
  const draw = (points: ReturnType<typeof flattenedRoute>, reply?: string) => {
    for (let i = 1; i < points.length; i += 1) {
      const [a, b] = [points[i - 1]!, points[i]!];
      lines.add({ a, b, box: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }, ...(reply ? { reply } : {}) });
    }
  };
  const take = (box: Rect | null | undefined) => {
    if (box) taken.add({ a: box, b: box, box });
  };
  const shapes = new Map<string, readonly Rect[]>();
  const labels = new Set(placed.map((label) => label.id));
  for (const edge of doc.edges) {
    const inputs = edge.portal ? null : connectorRouteInputs(edge, doc, scope, byId);
    if (!inputs) continue;
    const routes = edgeRoutes(inputs, scope);
    const points = flattenedRoute(routes.request.d);
    draw(points);
    if (edge.directed) take(arrowheadBox(points));
    if (routes.response) draw(flattenedRoute(routes.response.d), edge.id);
    take(connectorWords(edge, routes, { lane: inputs.lane, source: categoryOf(byId.get(edge.source)!), target: categoryOf(byId.get(edge.target)!), group: groups.groupFor(edge.id) })?.box);
    if (labels.has(edge.id)) shapes.set(edge.id, [inputs.source, inputs.target, ...inputs.obstacles].flatMap(bodiesOf));
  }
  for (const label of placed) {
    const crossed = (box: Rect) => {
      const near = { x: box.x - 1, y: box.y - 1, width: box.width + 2, height: box.height + 2 };
      return lines.some(near, (line) => line.reply !== label.id && segmentCrossesBox(line.a, line.b, near));
    };
    if (!crossed(boxOf(label))) continue;
    // The labels beside any of the places on its run.
    const run = boxOf({ ...label, moved: -label.back });
    if (label.level) run.width += label.back + label.forward;
    else run.height += label.back + label.forward;
    const others = placed.filter((other) => other !== label && overlaps(boxOf(other), run, GAP));
    const clear = (moved: number) => {
      const box = boxOf({ ...label, moved });
      return !shapes.get(label.id)!.some((shape) => overlaps(box, shape)) && !taken.some(box, (mark) => overlaps(box, mark.box))
        && !others.some((other) => overlaps(box, boxOf(other), GAP)) && !crossed(box);
    };
    for (let step = STEP; step <= Math.max(label.moved + label.back, label.forward - label.moved); step += STEP) {
      const to = [label.moved + step, label.moved - step].find((moved) => moved >= -label.back && moved <= label.forward && clear(moved));
      if (to === undefined) continue;
      label.moved = to;
      break;
    }
  }
}

function compute(nodes: readonly DraftNode[], edges: readonly DraftEdge[], scope: PlanScope): Map<string, ReplyShift> {
  const shifts = new Map<string, ReplyShift>();
  if (!edges.some((edge) => edge.hasResponse && edge.response)) return shifts;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const doc = { nodes, edges };
  const placed: Placed[] = [];
  for (const edge of edges) {
    if (edge.portal) continue;
    const label = place(edge, doc, byId, scope);
    if (label) placed.push(label);
    if (placed.length > MAX_LABELS) return shifts;
  }
  if (placed.length === 0) return shifts;
  // In id order, as `wordsPlan` goes: two people's copies can hold their connectors in different orders.
  placed.sort((a, b) => (a.id < b.id ? -1 : 1));

  for (let pass = 0; pass < PASSES; pass += 1) {
    let changed = false;
    for (let i = 0; i < placed.length; i += 1) {
      for (let j = i + 1; j < placed.length; j += 1) {
        const [a, b] = [placed[i]!, placed[j]!];
        const [boxA, boxB] = [boxOf(a), boxOf(b)];
        const overlapX = Math.min(boxA.x + boxA.width, boxB.x + boxB.width) - Math.max(boxA.x, boxB.x);
        const overlapY = Math.min(boxA.y + boxA.height, boxB.y + boxB.height) - Math.max(boxA.y, boxB.y);
        if (overlapX <= 0 || overlapY <= 0) continue;
        // Apart across (the level ones slide) or apart up and down (the upright ones do): whichever
        // has the room, and the shorter move when both have.
        const across = separation(a, b, true, overlapX + GAP, boxA.x + boxA.width / 2 <= boxB.x + boxB.width / 2);
        const upright = separation(a, b, false, overlapY + GAP, boxA.y + boxA.height / 2 <= boxB.y + boxB.height / 2);
        const chosen = [across, upright]
          .filter((option) => option.reach > 0)
          .sort((one, other) => Number(other.reach >= other.need) - Number(one.reach >= one.need) || one.need - other.need)[0];
        if (!chosen) continue;
        for (const [label, step] of chosen.steps) label.moved += step;
        changed = true;
      }
    }
    if (!changed) break;
  }
  keepOffLines(placed, doc, byId, scope);
  for (const label of placed) {
    if (Math.abs(label.moved) < 0.5) continue;
    const moved = Math.round(label.moved);
    shifts.set(label.id, label.level ? { x: moved, y: 0 } : { x: 0, y: moved });
  }
  return shifts;
}

/** Built at module level so the returned plan holds only its shifts, never the planner's scratch
 *  data (the rule `planOf` in `crossings.ts` records). */
function planOf(shifts: ReadonlyMap<string, ReplyShift>): ReplyLabelPlan {
  return shifts.size === 0 ? NONE : { shiftFor: (edgeId) => shifts.get(edgeId) };
}

const cache = new WeakMap<readonly DraftNode[], WeakMap<readonly DraftEdge[], ReplyLabelPlan>>();
let last: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[]; plan: ReplyLabelPlan } | null = null;
let lastShifts: ReadonlyMap<string, ReplyShift> = new Map();

/** Where each reply label in the view moves so none is written over another. */
export function replyLabelPlan(nodes: readonly DraftNode[], edges: readonly DraftEdge[], scope: PlanScope = 'canvas'): ReplyLabelPlan {
  const byNodes = cache.get(nodes);
  const cached = byNodes?.get(edges);
  if (cached) return cached;
  let plan: ReplyLabelPlan;
  if (last && last.edges === edges && sameRouteGeometryAround(last.nodes, nodes, edges)) {
    plan = last.plan;
  } else {
    const shifts = compute(nodes, edges, scope);
    // The same shift as last time is handed back as the same object: a connector subscribes to it, and
    // a drag elsewhere in the diagram must not re-render every shifted reply label on each frame.
    if (scope === 'canvas') {
      for (const [id, shift] of shifts) {
        const was = lastShifts.get(id);
        if (was && was.x === shift.x && was.y === shift.y) shifts.set(id, was);
      }
      lastShifts = shifts;
    }
    plan = planOf(shifts);
  }
  if (scope === 'canvas') last = { nodes, edges, plan };
  if (byNodes) byNodes.set(edges, plan);
  else cache.set(nodes, new WeakMap([[edges, plan]]));
  return plan;
}
