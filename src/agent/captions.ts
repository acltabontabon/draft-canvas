/**
 * Crowded words, and the smallest repair that clears them (#183). A connector's caption or label is
 * crowded when a shape sits under it, another connector's words sit on it, or another connector's
 * line or arrowhead runs through it — judged on the words exactly as the canvas and the export draw
 * them (`edges/captionBox.ts`). Readable words are never touched.
 *
 * Tidy up repairs what it can, in the order that changes least:
 * 1. **Move the words** along their own line (`DraftEdge.captionAt`). The line itself stays.
 * 2. **Re-route** a connector whose ends are both automatic, as the re-attach step does for a line
 *    through a shape. Never one with a pinned end, a bend the person drew or direct routing.
 * 3. **Nudge a shape** at one end, by at most `STRAIGHTEN_LIMIT` — never a held shape, a boundary or
 *    anything outside the scope, and never off a line it already stands level with.
 * 4. Otherwise leave it, and say so.
 *
 * Every candidate is first screened cheaply (this one connector drawn again against the drawing as
 * it is), and a candidate that passes is verified on the real document: the whole view drawn again,
 * label groups and trunks worked out afresh, and the change taken only when the words are clear and
 * nothing anywhere — in scope or not — reads worse (`preservesReadability`, and no new crowded
 * words). Repairs are applied one at a time, each judged against the drawing the last one left.
 *
 * Passes repeat while they change something: words left crowded early may have room once later
 * ones moved. Every applied repair clears its own words and crowds none, so the number of crowded
 * words falls with each and the passes end. All of it is charged to the request's work budget.
 */
import { normalizeCaptionAt } from '../document/captionAt';
import { incidenceOf } from '../document/incidence';
import { moveNodes } from '../document/operations';
import type { DraftDocument, DraftEdge, DraftNode } from '../document/types';
import { arrowheadBox } from '../edges/routing';
import { STRAIGHTEN_LIMIT } from '../edges/straighten';
import { fractionAlong } from '../edges/waypoints';
import {
  assessmentCost,
  assessRoutes,
  captionProblem,
  charge,
  drawnRoute,
  othersOf,
  pastDeadline,
  preservesReadability,
  repairAnchors,
  workLeft,
  type Box,
  type CaptionSize,
  type Other,
  type RouteAssessment,
} from './route';

/**
 * Asks the drawing checks to judge words at all. What the words take is worked out by the shared
 * caption box (`edges/captionBox.ts`), which measures them as they are drawn; this only switches the
 * judging on.
 */
const JUDGE_WORDS: CaptionSize = () => ({ width: 1, height: 1 });

/** Fractions of each straight run tried for the words, in order. */
const ALONG = [0.5, 0.25, 0.75, 0.125, 0.875] as const;
/** A run shorter than this has no room for words of its own. */
const SHORTEST_RUN = 28;
/** Spots tried along one connector's line, nearest its words first. */
const MAX_SPOTS = 12;
/** Steps a shape may be nudged, up to the Tidy up limit. */
const NUDGES = [8, 16, 24, STRAIGHTEN_LIMIT] as const;
/** How far words may sit from their own line and still read as its words. */
const ASSOCIATED = 24;
/** Whole-view verifications one caption may spend in a pass: the screens before them keep most
 *  candidates from ever reaching one, and this keeps the rest from eating Tidy up's budget. */
const MAX_VERIFY = 4;
/** Shape positions one caption may try, smallest moves first. */
const MAX_NUDGE_SCREENS = 12;

/**
 * How far a repair may reach, beyond Tidy up's own scope. Left out, it is Tidy up's repair exactly.
 * A new diagram's and an agent's edit pass these (`compile.ts`, `patch.ts`).
 */
export interface CaptionRepairOptions {
  /** Only these connectors' words are repaired (an edit's own connectors). */
  edges?: ReadonlySet<string>;
  /** Connectors whose words are left where they are: placed by a person, or by an earlier repair. */
  frozen?: ReadonlySet<string>;
  /** Whether a shape may be nudged for words. An edit moves no shape it was not asked to. */
  nudge?: boolean;
  /** Boundary header rows (`quality.ts`'s `boundaryHeaderRows`): words in one are crowded too. */
  titles?: readonly { id: string; box: Box }[];
}

export interface CaptionRepair {
  view: DraftDocument;
  /** Connectors whose words were moved along their own line. */
  captions: string[];
  /** Connectors re-routed so their words clear. */
  reattached: string[];
  /** Shapes nudged so a connector's words clear. */
  moved: string[];
  /** Words still crowded that no safe repair could clear, against the final drawing. */
  left: string[];
  /** Words still crowded that were not looked at again after the last change: the budget ran out. */
  unchecked: string[];
  /** The last pass looked at every crowded caption in scope and changed nothing. */
  converged: boolean;
}

interface Drawing {
  view: DraftDocument;
  byId: Map<string, DraftNode>;
  drawn: Map<string, Other>;
  arrowheads: Map<string, Box>;
  /** Whole-view readability, for judging a repair against; left out when only detecting. */
  assessment: RouteAssessment | null;
  /** Every connector in the view whose words are crowded — in scope or not. */
  crowded: Set<string>;
}

const inHeader = (chip: Box | null | undefined, titles: readonly { box: Box }[]) =>
  Boolean(chip && titles.some(({ box }) => chip.x < box.x + box.width && box.x < chip.x + chip.width && chip.y < box.y + box.height && box.y < chip.y + chip.height));

function drawingOf(view: DraftDocument, assess = true, titles: readonly { box: Box }[] = []): Drawing {
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  const others = othersOf(view.nodes, view.edges, JUDGE_WORDS, undefined, byId);
  const drawn = new Map(others.map((o) => [o.id, o]));
  const arrowheads = new Map<string, Box>();
  for (const edge of view.edges) {
    const line = drawn.get(edge.id);
    const head = edge.directed && line ? arrowheadBox(line.points) : null;
    if (head) arrowheads.set(edge.id, head);
  }
  const crowded = new Set<string>();
  for (const other of others) if (captionProblem(other.id, other, view.nodes, others, arrowheads) || inHeader(other.chip, titles)) crowded.add(other.id);
  return { view, byId, drawn, arrowheads, assessment: assess ? assessRoutes(view.nodes, view.edges, others, byId) : null, crowded };
}

/** Connectors whose words are crowded, in `scope` (a connector is in it when either end is), by id. */
export function crowdedCaptions(view: DraftDocument, scope?: ReadonlySet<string>): string[] {
  const drawing = drawingOf(view, false);
  return inScopeOf(drawing, scope);
}

function inScopeOf(drawing: Drawing, scope: ReadonlySet<string> | undefined, options: CaptionRepairOptions = {}): string[] {
  const edges = new Map(drawing.view.edges.map((e) => [e.id, e]));
  return [...drawing.crowded]
    .filter((id) => {
      const edge = edges.get(id);
      if (!edge || options.frozen?.has(id) || (options.edges && !options.edges.has(id))) return false;
      return !scope || scope.has(edge.source) || scope.has(edge.target);
    })
    .sort();
}

/** Distance from a box to the nearest point of a polyline. */
function distanceToLine(box: Box, points: readonly { x: number; y: number }[]): number {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  let best = Infinity;
  for (let k = 1; k < points.length; k += 1) {
    const a = points[k - 1]!;
    const b = points[k]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const span = dx * dx + dy * dy;
    const u = span === 0 ? 0 : Math.min(1, Math.max(0, ((cx - a.x) * dx + (cy - a.y) * dy) / span));
    const px = a.x + dx * u;
    const py = a.y + dy * u;
    // Out from the box's edge, not its centre: words beside an upright line are centred off it.
    const ox = Math.max(0, Math.abs(px - cx) - box.width / 2);
    const oy = Math.max(0, Math.abs(py - cy) - box.height / 2);
    best = Math.min(best, Math.hypot(ox, oy));
  }
  return best;
}

/** The spots along `edge`'s current line its words could move to, nearest the words first. */
function spotsAlong(edge: DraftEdge, drawn: Other): number[] {
  const flat = drawn.points;
  if (flat.length < 2 || !drawn.chip) return [];
  const here = fractionAlong(flat, { x: drawn.chip.x + drawn.chip.width / 2, y: drawn.chip.y + drawn.chip.height / 2 });
  const seen = new Set<number>(edge.captionAt !== undefined ? [edge.captionAt] : []);
  const spots: { t: number; away: number }[] = [];
  for (let k = 1; k < drawn.points.length; k += 1) {
    const a = drawn.points[k - 1]!;
    const b = drawn.points[k]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) < SHORTEST_RUN) continue;
    for (const f of ALONG) {
      const t = normalizeCaptionAt(fractionAlong(flat, { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }));
      if (t === undefined || seen.has(t)) continue;
      seen.add(t);
      spots.push({ t, away: Math.abs(t - here) });
    }
  }
  return spots
    .sort((x, y) => x.away - y.away || x.t - y.t)
    .slice(0, MAX_SPOTS)
    .map((s) => s.t);
}

export function repairCaptions(view: DraftDocument, scope: ReadonlySet<string> | undefined, options: CaptionRepairOptions = {}): CaptionRepair {
  const titles = options.titles ?? [];
  // Found first, judged only if there is something to repair: a whole-view assessment is the costliest
  // step here, and a room whose words all read well needs none.
  let drawing = drawingOf(view, false, titles);
  if (inScopeOf(drawing, scope, options).length === 0) return { view, captions: [], reattached: [], moved: [], left: [], unchecked: [], converged: true };
  drawing = { ...drawing, assessment: assessRoutes(view.nodes, view.edges, [...drawing.drawn.values()], drawing.byId) };
  const captions = new Set<string>();
  const reattached = new Set<string>();
  const moved = new Set<string>();
  let examined = new Set<string>();
  let converged = false;
  let cut = false;
  // A verification draws every connector and compares every pair: what one costs, in budget units.
  const verifyCost = () => drawing.view.edges.length + assessmentCost(drawing.view.edges.length);
  // Caption repair never spends the budget the rest of Tidy up was given down to nothing: it stops
  // before a verification it can't pay for, and says which captions it never got to.
  const affordable = (times = 1) => workLeft() >= verifyCost() * times;
  let verifications = 0;
  let outOfRoom = false;

  /**
   * The whole view drawn again with one change — label groups, trunks and lanes worked out afresh —
   * and kept only when `id`'s words come out clear and nothing, in scope or not, reads worse.
   */
  const verify = (id: string, next: DraftDocument): Drawing | null => {
    if (verifications >= MAX_VERIFY || pastDeadline()) return null;
    if (!affordable()) {
      outOfRoom = true;
      return null;
    }
    verifications += 1;
    const after = drawingOf(next, true, titles);
    if (after.crowded.has(id)) return null;
    for (const other of after.crowded) if (!drawing.crowded.has(other)) return null;
    if (!preservesReadability(drawing.assessment!, after.assessment!)) return null;
    return after;
  };

  const others = () => [...drawing.drawn.values()];

  const moveWords = (edge: DraftEdge, drawn: Other): Drawing | null => {
    for (const t of spotsAlong(edge, drawn)) {
      if (outOfRoom || verifications >= MAX_VERIFY || pastDeadline()) return null;
      const candidate = { ...edge, captionAt: t };
      // Screened against the drawing as it is: this one connector drawn with its words moved.
      const screened = drawnRoute(candidate, drawing.view.nodes, drawing.view.edges, JUDGE_WORDS, drawing.byId);
      if (!screened?.chip) continue;
      if (captionProblem(edge.id, screened, drawing.view.nodes, others(), drawing.arrowheads) || inHeader(screened.chip, titles)) continue;
      if (distanceToLine(screened.chip, screened.points) > ASSOCIATED) continue;
      const next = { ...drawing.view, edges: drawing.view.edges.map((e) => (e.id === edge.id ? candidate : e)) };
      const verified = verify(edge.id, next);
      if (verified) {
        captions.add(edge.id);
        return verified;
      }
    }
    return null;
  };

  const reroute = (edge: DraftEdge): Drawing | null => {
    if (edge.sourceAnchor || edge.targetAnchor || edge.waypoints?.length || edge.routeMode === 'direct') return null;
    // A re-attach searches and assesses on its own account: only with room left for it and its check.
    if (outOfRoom || verifications >= MAX_VERIFY || !affordable(3)) return null;
    const copy = { ...edge };
    repairAnchors([copy], drawing.view.nodes, JUDGE_WORDS, drawing.view.edges.map((e) => (e.id === edge.id ? copy : e)));
    if (!copy.sourceAnchor && !copy.targetAnchor) return null;
    const next = { ...drawing.view, edges: drawing.view.edges.map((e) => (e.id === edge.id ? copy : e)) };
    const verified = verify(edge.id, next);
    if (verified) reattached.add(edge.id);
    return verified;
  };

  const nudge = (edge: DraftEdge, drawn: Other): Drawing | null => {
    const chip = drawn.chip;
    if (!chip || options.nudge === false) return null;
    // Across the run the words sit on first: that moves them off what crowds them soonest.
    const flat = drawn.points;
    const along = runAt(flat, chip);
    const axes: Array<'x' | 'y'> = along === 'x' ? ['y', 'x'] : ['x', 'y'];
    let screens = 0;
    for (const id of [edge.source, edge.target]) {
      const node = drawing.byId.get(id);
      if (!node || !mayNudge(node, scope)) continue;
      for (const axis of axes) {
        if (standsLevel(drawing.view, node, axis)) continue;
        for (const step of NUDGES) {
          for (const sign of [1, -1] as const) {
            if (outOfRoom || verifications >= MAX_VERIFY || screens >= MAX_NUDGE_SCREENS || pastDeadline()) return null;
            const to = axis === 'x' ? { x: node.x + sign * step, y: node.y } : { x: node.x, y: node.y + sign * step };
            if (!keepsItsPlace(drawing.view, node, to)) continue;
            screens += 1;
            charge(1);
            const next = moveNodes(drawing.view, new Map([[id, to]]));
            if (next === drawing.view || bendsAdded(drawing, next, id)) continue;
            // Screened first: this connector's own words, drawn with the shape moved, against the rest
            // as they are. Only a move that clears them is worth a whole-view verification.
            const nextById = new Map(next.nodes.map((n) => [n.id, n]));
            const screened = drawnRoute(edge, next.nodes, next.edges, JUDGE_WORDS, nextById);
            if (!screened?.chip || captionProblem(edge.id, screened, next.nodes, others().filter((o) => o.id !== edge.id), drawing.arrowheads) || inHeader(screened.chip, titles)) continue;
            const verified = verify(edge.id, next);
            if (verified) {
              moved.add(id);
              return verified;
            }
          }
        }
      }
    }
    return null;
  };

  for (;;) {
    let changed = false;
    for (const id of inScopeOf(drawing, scope, options)) {
      // Not even one verification left to pay for: stop here, and say which were never looked at.
      if (pastDeadline() || !affordable()) {
        cut = true;
        break;
      }
      // Cleared by an earlier repair in this pass.
      if (!drawing.crowded.has(id)) continue;
      const edge = drawing.view.edges.find((e) => e.id === id);
      const drawn = drawing.drawn.get(id);
      if (!edge || !drawn) continue;
      verifications = 0;
      const next = moveWords(edge, drawn) ?? reroute(edge) ?? nudge(edge, drawn);
      if (next) {
        drawing = next;
        changed = true;
        examined = new Set();
      } else if (outOfRoom || pastDeadline()) {
        cut = true;
        break;
      } else {
        examined.add(id);
      }
    }
    if (cut) break;
    if (!changed) {
      converged = true;
      break;
    }
  }

  const stillCrowded = inScopeOf(drawing, scope, options);
  // A caption moved, then its line re-routed: one change, reported once, as the re-route.
  for (const id of reattached) captions.delete(id);
  return {
    view: drawing.view,
    captions: [...captions].sort(),
    reattached: [...reattached].sort(),
    moved: [...moved].sort(),
    left: stillCrowded.filter((id) => examined.has(id)),
    unchecked: stillCrowded.filter((id) => !examined.has(id)),
    converged,
  };
}

/** The axis of the run of `points` the words sit beside. */
function runAt(points: readonly { x: number; y: number }[], chip: Box): 'x' | 'y' {
  let best = { distance: Infinity, along: 'x' as 'x' | 'y' };
  for (let k = 1; k < points.length; k += 1) {
    const a = points[k - 1]!;
    const b = points[k]!;
    const distance = distanceToLine(chip, [a, b]);
    if (distance < best.distance) best = { distance, along: Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? 'x' : 'y' };
  }
  return best.along;
}

/** A shape Tidy up may nudge for its words: in scope (which already leaves held shapes out), not a
 *  boundary, and not a Junction, whose place is where a line continues. */
function mayNudge(node: DraftNode, scope: ReadonlySet<string> | undefined): boolean {
  if (scope && !scope.has(node.id)) return false;
  // A Junction is drawn as the `ellipse` shape (`junctions/groups.ts`).
  return node.type !== 'group' && node.type !== 'ellipse';
}

/** Whether `node` stands level with a shape it is connected to, along `axis`: a nudge across that
 *  axis would put a kink in a line the person drew straight. */
function standsLevel(view: DraftDocument, node: DraftNode, axis: 'x' | 'y'): boolean {
  const { byId, incident } = incidenceOf(view);
  const centre = (n: DraftNode) => (axis === 'y' ? n.y + n.height / 2 : n.x + n.width / 2);
  return incident(node.id).some((edge) => {
    const other = byId.get(edge.source === node.id ? edge.target : edge.source);
    return other !== undefined && other.id !== node.id && Math.abs(centre(other) - centre(node)) <= 0.5;
  });
}

const insideOf = (inner: Box, outer: Box) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const overlapArea = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** The rules a straightening nudge keeps (`edges/straighten.ts`): a shape stays inside the boundary it
 *  is in, and covers no more of any other shape or boundary than it already did. */
function keepsItsPlace(view: DraftDocument, node: DraftNode, to: { x: number; y: number }): boolean {
  const moved = { x: to.x, y: to.y, width: node.width, height: node.height };
  const { byId } = incidenceOf(view);
  const parent = node.parentId ? byId.get(node.parentId) : undefined;
  if (parent && insideOf(node, parent) && !insideOf(moved, parent)) return false;
  for (const other of view.nodes) {
    if (other.id === node.id) continue;
    if (other.type === 'group' && insideOf(node, other)) continue;
    if (overlapArea(moved, other) > overlapArea(node, other) + 0.01) return false;
  }
  return true;
}

/** Whether moving `id` put another bend in any connector at it — a nudge may move a line's words, but
 *  never at the cost of a straight line. */
function bendsAdded(drawing: Drawing, next: DraftDocument, id: string): boolean {
  const byId = new Map(next.nodes.map((n) => [n.id, n]));
  for (const edge of incidenceOf(next).incident(id)) {
    const before = drawing.drawn.get(edge.id);
    const after = drawnRoute(edge, next.nodes, next.edges, JUDGE_WORDS, byId);
    if (before && after && after.points.length > before.points.length) return true;
  }
  return false;
}
