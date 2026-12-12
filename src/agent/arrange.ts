/**
 * `{op:"arrange"}`: the arrangement a new diagram gets (`arrangeParts`), applied to what is already
 * there — what "clean up the arrows and spacing" means. It moves shapes and re-chooses connector
 * anchors, only within its scope, and never changes what anything *is*: every id, label, C4 field,
 * attachment, note text and flow stays exactly as it was.
 *
 * - **Scope**: the whole view, one boundary (with everything inside it), or a list of shapes. Nothing
 *   outside the scope moves; a boundary the scope sits in grows to hold it, never shrinks.
 * - **Where**: the arranged part keeps its old top-left corner. A partial scope that would then run
 *   into something outside it is set beside where it was instead — or, when nothing near is free,
 *   refused with the wider arrange that would make room (`suggestedOp`), never forced over a neighbour.
 * - **Connectors** touching the scope get fresh anchors. `tidy` (the default) also drops a manual
 *   routing override, since cleaning up is the point; `keep` leaves those overrides; `orthogonal`
 *   also makes them right-angled. Connectors that don't touch the scope are untouched in every mode.
 * - **Notes**: a note inside a boundary is laid out with it; a free note goes back beside the shape it
 *   sat closest to, if that shape moved.
 *
 * Bounded like a new diagram's layout: a short ladder of spacings and tie rules, the best readable
 * candidate kept (never merely the last one tried), stopping at the request's deadline. A whole-view
 * cleanup whose direction was left to us is also laid out the other way, and turned only when that
 * reads clearly better (the rule a new diagram uses) — a hub's fan that cut across everything read
 * across now hangs off it, read down, and "clean up" should find that.
 */

import { updateNode } from '../document/operations';
import { count } from '../lib/plural';
import { connectorRoutes } from '../edges/connectorRoutes';
import type { DraftDocument, DraftEdge, DraftNode } from '../document/types';
import { assignAnchors, type Anchors } from '../layout/anchors';
import { hasPeerCalls } from '../layout/layered';
import type { DescribeContext } from '../nodes/describe';
import type { Problems } from './errors';
import type { LayoutSpec, Reader } from './input';
import { BOUNDARY_HEADER, BOUNDARY_HEADER_TITLE_ONLY, BOUNDARY_PAD } from './compose';
import { anchorRectOf, arrangedSize, arrangeParts, captionSizer, placeBlock, titlesOf } from './place';
import { clearlyBetterDirection, fitsClearlyBetter, hasLabelledTrunk, hasSharedSideTrunk, JOG_COST, type Proportioned } from './compile';
import { legibilityCost, legibilityOf } from './legibility';
import { checkFit, checkQuality, isBetterCandidate, isCleanCandidate, renderedBoundsOf, smallestFontPresent, type FitReport, type QualityReport } from './quality';
import { drawnRoute, overlaps, pastDeadline, relaxLayoutAnchors, repairAnchors, segmentHitsBox, withinWork, workLeft } from './route';

type Json = Record<string, unknown>;

export interface ArrangeRequest {
  /** Editor selection cleanup keeps even nearby unselected notes fixed. */
  keepOutsideFixed?: boolean;
  scope?: { group?: string; nodes?: string[] };
  connectors: 'tidy' | 'keep' | 'orthogonal';
  /** `false`: re-anchor connectors touching the scope without moving, resizing or re-peer-sizing any
   *  shape — a cheaper "just clean up the arrows" pass. Default `true` (the full placement pass). */
  move: boolean;
  layout: LayoutSpec;
  /** A whole-view arrange also hands back its best arrangement reading the other way
   *  (`Arranged.alternative`), so a person can choose the reading direction before anything moves. */
  bothDirections?: boolean;
  /** `false`: nothing is laid out only to advise. A direction the request chose is otherwise measured
   *  against the other, laid out in full for an advisory (`Arranged.advisories`) — which an agent
   *  reads and the editor's Arrange (`layoutPlan.ts`) never did, paying for it out of its budget. */
  advise?: boolean;
  /** Only `layout` itself, polished: no ladder of spacings or tie rules, no question of trunks or peers,
   *  no other direction. The editor's "the same arrangement set tighter" (`layoutPlan.ts`), which asks of
   *  an arrangement it already has; the whole search again re-judged every spacing it had judged. */
  exactly?: boolean;
}

const SPACINGS: LayoutSpec['spacing'][] = ['comfortable', 'spacious'];
// A sequence is laid out by its own rules and is not part of the graph being arranged: like a note,
// it keeps its size and is set down beside the shapes.
const isNoteLike = (n: DraftNode) => n.type === 'note' || n.type === 'text' || n.type === 'code' || n.type === 'sequence';

/** Reads `{op:"arrange", scope?, direction?, spacing?, connectors?, move?, primaryFlow?}` against the view. */
export function readArrange(r: Reader, op: Json, at: string, view: DraftDocument, base: LayoutSpec): ArrangeRequest | undefined {
  const scopeRaw = op.scope === undefined ? undefined : r.object(op.scope, `${at}/scope`, ['group', 'nodes']);
  let scope: ArrangeRequest['scope'];
  if (scopeRaw) {
    const byId = new Map(view.nodes.map((n) => [n.id, n]));
    // One or the other: with both, the listed shapes used to be dropped without a word.
    if (scopeRaw.group !== undefined && scopeRaw.nodes !== undefined) r.problems.add('INVALID_INPUT', `${at}/scope`, 'name a group or some nodes, not both; to rearrange a group with shapes beside it, list them all in nodes (a listed group brings its contents)');
    else if (scopeRaw.group !== undefined) {
      if (typeof scopeRaw.group !== 'string' || byId.get(scopeRaw.group)?.type !== 'group') r.problems.add('INVALID_REFERENCE', `${at}/scope/group`, `no group "${String(scopeRaw.group)}" in this view`);
      else scope = { group: scopeRaw.group };
    } else if (scopeRaw.nodes !== undefined) {
      const ids = r.array(scopeRaw.nodes, `${at}/scope/nodes`, 300).filter((id): id is string => typeof id === 'string');
      const missing = ids.filter((id) => !byId.has(id));
      if (missing.length) r.problems.add('INVALID_REFERENCE', `${at}/scope/nodes`, `nothing with id ${missing.map((id) => `"${id}"`).join(', ')} in this view`);
      else if (ids.length) scope = { nodes: ids };
    }
  }
  const direction = op.direction === undefined ? undefined : r.oneOf(op.direction, `${at}/direction`, ['right', 'down'] as const);
  const spacing = op.spacing === undefined ? undefined : r.oneOf(op.spacing, `${at}/spacing`, ['compact', 'comfortable', 'spacious'] as const);
  const connectors = op.connectors === undefined ? 'tidy' : r.oneOf(op.connectors, `${at}/connectors`, ['tidy', 'keep', 'orthogonal'] as const);
  const move = r.bool(op.move, `${at}/move`) ?? true;
  const primaryFlow = typeof op.primaryFlow === 'string' ? op.primaryFlow : undefined;
  if (primaryFlow && !view.flows.some((f) => f.id === primaryFlow)) r.problems.add('INVALID_REFERENCE', `${at}/primaryFlow`, `no flow "${primaryFlow}" in this view`);
  if (!r.problems.empty || !connectors) return undefined;
  return {
    ...(scope ? { scope } : {}),
    connectors,
    move,
    layout: {
      ...base,
      // Proposals commonly put the requested direction in the shared layout. Keep that choice
      // unless this particular op overrides it; ignoring it silently repeated the old arrangement.
      direction: direction ?? (base.directionChosen ? base.direction : readingDirectionOf(view)),
      directionChosen: direction !== undefined || base.directionChosen === true,
      spacing: spacing ?? base.spacing,
      // An existing diagram's manual sizes are kept unless the request's own top-level layout
      // explicitly asks to normalize peers — unlike a new diagram or a newly-added block, which
      // default it on.
      normalizePeerSizes: base.normalizePeerSizes ?? false,
      ...(primaryFlow ? { primaryFlow } : {}),
    },
  };
}

/**
 * Which way a view already reads: the way most of its connectors run. A cleanup keeps it. First by
 * the sides they are drawn between — bottom to top reads down, side to side reads across, however
 * far apart a fan spreads its shapes — and by how far they run only when that doesn't decide it.
 */
export function readingDirectionOf(view: DraftDocument): 'right' | 'down' {
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  let across = 0;
  let down = 0;
  let sidesAcross = 0;
  let sidesDown = 0;
  for (const edge of view.edges) {
    const s = byId.get(edge.source);
    const t = byId.get(edge.target);
    if (!s || !t || s === t) continue;
    across += Math.abs(t.x + t.width / 2 - (s.x + s.width / 2));
    down += Math.abs(t.y + t.height / 2 - (s.y + s.height / 2));
    const drawn = connectorRoutes(edge, view, 'transient', byId)?.request;
    const sides = `${drawn?.source.side}>${drawn?.target.side}`;
    if (sides === 'bottom>top' || sides === 'top>bottom') sidesDown += 1;
    else if (sides === 'right>left' || sides === 'left>right') sidesAcross += 1;
  }
  if (sidesDown !== sidesAcross) return sidesDown > sidesAcross ? 'down' : 'right';
  return down > across * 1.2 ? 'down' : 'right';
}

/** Ids a scope covers: a group and everything inside it, listed shapes (a listed group with its contents), or all. */
export function scopeOf(view: DraftDocument, scope: ArrangeRequest['scope']): Set<string> {
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  const within = (node: DraftNode, roots: ReadonlySet<string>) => {
    const seen = new Set<string>();
    let at: string | undefined = node.id;
    while (at && !seen.has(at)) {
      if (roots.has(at)) return true;
      seen.add(at);
      at = byId.get(at)?.parentId;
    }
    return false;
  };
  if (!scope) return new Set(view.nodes.map((n) => n.id));
  const roots = new Set(scope.group ? [scope.group] : (scope.nodes ?? []));
  return new Set(view.nodes.filter((n) => within(n, roots)).map((n) => n.id));
}

export interface Arranged {
  view: DraftDocument;
  /** What moved or was re-anchored — what the quality check then judges. */
  touched: Set<string>;
  /** What the arrangement found that the request could change (see `arrangeView`). */
  advisories?: string[];
  /** The way it reads: what a moving arrangement was laid out in. */
  direction?: LayoutSpec['direction'];
  /** What a moving arrangement was laid out with: the candidate kept (see `ArrangeRequest.exactly`). */
  layout?: LayoutSpec;
  /** With `ArrangeRequest.bothDirections`: the best arrangement reading the other way. */
  alternative?: Arranged;
  /** With `ArrangeRequest.bothDirections`, and no `alternative`: the work budget was spent before the
   *  other reading direction could be worked out (a diagram this size), not that it was refused. */
  alternativeSkipped?: boolean;
}

/** One candidate arrangement with what was found wrong with it, and the layout that made it. */
interface Judged {
  arranged: Arranged;
  report: QualityReport;
  fit?: FitReport;
  layout: LayoutSpec;
}

const errorsOnly = (c: Judged) => ({ report: { errors: c.report.errors, warnings: [] }, fit: c.fit });
/** Hidden content and fit decide first, exactly as they do for a new diagram. */
const betterByErrors = (a: Judged, b: Judged) => isBetterCandidate(errorsOnly(a), errorsOnly(b));
const tied = (a: Judged, b: Judged) => !betterByErrors(a, b) && !betterByErrors(b, a);
/** Between equally readable candidates: legibility, with skewed connectors counted in. */
const crossingsOf = (c: Judged) => legibilityOf(c.arranged.view.nodes, c.arranged.view.edges).crossings;
const cost = (c: Judged) => legibilityCost(legibilityOf(c.arranged.view.nodes, c.arranged.view.edges)) + c.report.warnings.length * JOG_COST;

/**
 * Arranges `view` as `request` asks, keeping the best readable candidate of a short ladder. Records a
 * problem (and returns `undefined`) when the scope can't be put back without overlapping its
 * surroundings.
 */
export function arrangeView(view: DraftDocument, request: ArrangeRequest, ctx: DescribeContext, problems: Problems, at: string): Arranged | undefined {
  const inScope = scopeOf(view, request.scope);
  // Free notes keep their deliberate place even when a box selection also caught them.
  if (request.keepOutsideFixed) for (const node of view.nodes) {
    if (isNoteLike(node) && !node.parentId) inScope.delete(node.id);
  }
  const movable = view.nodes.filter((n) => inScope.has(n.id) && (!isNoteLike(n) || (n.parentId !== undefined && inScope.has(n.parentId))));
  if (!movable.some((n) => n.type !== 'group' && !isNoteLike(n))) return { view, touched: new Set() };

  const spacings = [request.layout.spacing, ...SPACINGS.filter((s) => s !== request.layout.spacing)];
  const attempts: LayoutSpec[] = request.exactly ? [request.layout] : [...spacings.map((spacing) => ({ ...request.layout, spacing })), ...spacings.map((spacing) => ({ ...request.layout, spacing, ties: 'balance' as const }))];
  // Everything after the ladder is a question asked of what it found; `exactly` asks none of them.
  const searching = request.move !== false && !request.exactly;
  let best: Judged | undefined;
  let lastRefusal = false;
  const judge = (layout: LayoutSpec): Judged | undefined => {
    const arranged = arrangeOnce(view, inScope, request, layout, ctx);
    if (!arranged) return undefined;
    const report = checkQuality(arranged.view.nodes, arranged.view.edges, ctx, arranged.touched);
    // Measured against the whole diagram, not just the touched scope — a viewport is about how the
    // presented diagram reads overall, not only what this one edit changed.
    const fit = layout.viewport ? checkFit(renderedBoundsOf(arranged.view.nodes, arranged.view.edges, ctx), smallestFontPresent(arranged.view.nodes, arranged.view.edges), layout.viewport) : undefined;
    return { arranged, report, fit, layout };
  };
  // A whole-view arrange that hands back both directions splits its work budget between the parts, so
  // that a diagram where the first one is dear still leaves the other its share — or, when it can't,
  // says so (`alternativeSkipped`) instead of quietly offering one direction. Without a budget (an
  // agent's request is bounded by time instead) the shares are infinite and change nothing.
  const bothWays = Boolean(request.bothDirections) && !request.scope && request.move !== false;
  const total = workLeft();
  // A part may also spend what the parts before it left: on a small diagram the first direction
  // costs a fraction of its share, and the other way's polish, the last part, was cut off with most
  // of the budget unspent (following a flow on the Microservices starter, half of it). Never less
  // than its own share, so a part that spends all of its share leaves the next one what it always had.
  let allotted = 0;
  const share = <T,>(fraction: number, work: () => T): T => {
    if (!bothWays || !Number.isFinite(total)) return work();
    const own = Math.floor(total * fraction);
    allotted += own;
    return withinWork(Math.max(own, allotted - (total - workLeft())), work);
  };
  let alternativeSkipped = false;
  share(FIRST_DIRECTION_SHARE, () => {
    for (const layout of attempts) {
      if (best && pastDeadline()) break;
      const candidate = judge(layout);
      if (!candidate) {
        lastRefusal = true;
        continue;
      }
      if (!best || isBetterCandidate(candidate, best)) best = candidate;
      if (isCleanCandidate(candidate)) break;
      // Route-only never moves a shape, so a roomier spacing changes nothing — one attempt is enough.
      if (request.move === false) break;
    }
    // A trunk shared by labelled connectors is kept only when it reads better than separate lines
    // (`compile.ts` does the same for a new diagram): errors decide first, then legibility. The budget
    // is asked last, here and below: asked first, a slice spent on the ladder marked the result
    // `partial` when there was no trunk to ask about and nothing was left undone.
    if (best && searching && hasLabelledTrunk(best.arranged.view) && !pastDeadline()) {
      const alone = judge({ ...best.layout, fans: 'unlabelled' });
      const shared = hasSharedSideTrunk(best.arranged.view);
      if (alone && (betterByErrors(alone, best) || (tied(alone, best) && cost(alone) < cost(best)))) best = alone;
      const unshared = shared && !pastDeadline() ? judge({ ...best.layout, fans: 'unshared' }) : undefined;
      if (unshared && (betterByErrors(unshared, best) || (tied(unshared, best) && cost(unshared) < cost(best)))) best = unshared;
    }
  });
  // Peers that call each other: one row or a staircase, whichever reads better (see `chooseArrangement`).
  const peers = hasPeerCalls(view.edges.filter((e) => inScope.has(e.source) && inScope.has(e.target)));
  if (best && searching && peers && !pastDeadline()) {
    // Only where it adds no crossing (see `chooseArrangement`).
    const row = judge({ ...best.layout, peers: 'layer' });
    if (row && crossingsOf(row) <= crossingsOf(best) && (betterByErrors(row, best) || (tied(row, best) && cost(row) < cost(best)))) best = row;
  }
  // The other reading direction, for a whole-view cleanup that left the direction to us: kept only
  // when it reads clearly better, never over a few pixels — the diagram a person is looking at
  // doesn't turn on its side for nothing. A scoped arrange keeps the view's direction: the part it
  // moves has to read the way the rest still does.
  // Or when it reads as well and fits a screen clearly better: a tall diagram on a wide screen is
  // drawn small with most of the view empty, and turning it is what makes it readable at a glance.
  let alternative: Judged | undefined;
  if (best && !request.scope && searching && !request.layout.directionChosen) {
    if (pastDeadline()) alternativeSkipped = bothWays;
    else share(OTHER_DIRECTION_SHARE, () => {
      const other = otherDirection(best!, judge, peers);
      if (other && (betterByErrors(other, best!) || (tied(other, best!) && (clearlyBetterDirection(cost(other), cost(best!), crossingsOf(other) < crossingsOf(best!)) || fitsClearlyBetter(measure(other), measure(best!)))))) {
        alternative = best;
        best = other;
      } else alternative = other;
    });
  }
  // A direction the request chose is kept, but measured against the other: an agent that asked for
  // "down" and got five crossings otherwise tries spacings, captions and hand placement in turn
  // without ever learning that "right" has two.
  if (best && !request.scope && searching && request.layout.directionChosen && request.advise !== false && !pastDeadline()) {
    const direction = best.layout.direction === 'right' ? 'down' : 'right';
    const other = otherDirection(best, judge, peers);
    if (other && (betterByErrors(other, best) || (tied(other, best) && clearlyBetterDirection(cost(other), cost(best), crossingsOf(other) < crossingsOf(best))))) {
      const op = { op: 'arrange', direction, ...(request.layout.primaryFlow ? { primaryFlow: request.layout.primaryFlow } : {}) };
      best = { ...best, arranged: { ...best.arranged, advisories: [`Arranged reading "${best.layout.direction}" as asked, with ${count(crossingsOf(best), 'crossing')}; reading "${direction}" it has ${crossingsOf(other)} and reads clearly better: ${JSON.stringify(op)}, or leave direction out and the layout picks.`] } };
    }
  }
  if (!best && lastRefusal) {
    problems.add('LAYOUT_CONSTRAINED', at, 'the arranged part would run into shapes outside the scope, and there is no free space beside it; arrange the whole view instead ({op:"arrange"})');
    return undefined;
  }
  if (!best) return undefined;
  const polish = (chosen: Judged): Arranged => {
    let kept = chosen;
    if (!pastDeadline()) {
      const edges = chosen.arranged.view.edges.map((e) => ({ ...e }));
      const targets = edges.filter((e) => chosen.arranged.touched.has(e.id));
      repairAnchors(targets, chosen.arranged.view.nodes, captionSizer(chosen.arranged.view.nodes, ctx), edges, true);
      const arranged = { ...chosen.arranged, view: { ...chosen.arranged.view, edges } };
      const polished: Judged = {
        ...chosen,
        arranged,
        report: checkQuality(arranged.view.nodes, edges, ctx, arranged.touched),
        fit: chosen.layout.viewport ? checkFit(renderedBoundsOf(arranged.view.nodes, edges, ctx), smallestFontPresent(arranged.view.nodes, edges), chosen.layout.viewport) : undefined,
      };
      if (betterByErrors(polished, chosen) || (tied(polished, chosen) && cost(polished) < cost(chosen))) kept = polished;
    }
    return { ...relaxArranged(view, kept.arranged), ...(request.move !== false ? { direction: kept.layout.direction, layout: kept.layout } : {}) };
  };
  const chosen = share(POLISH_SHARE, () => polish(best!));
  if (!request.bothDirections || request.scope || request.move === false) return chosen;
  // The other way too, for a person choosing; laid out now if the engine never got to it.
  const other = alternative ?? (pastDeadline() ? undefined : share(OTHER_DIRECTION_SHARE, () => otherDirection(best!, judge, peers)));
  if (!other && pastDeadline()) alternativeSkipped = true;
  if (other) return { ...chosen, alternative: share(POLISH_SHARE, () => polish(other)) };
  return alternativeSkipped ? { ...chosen, alternativeSkipped } : chosen;
}

/**
 * How a whole-view Arrange that hands back both directions splits its work budget (`share`): the
 * first direction's candidates, the other direction's, and the final anchor polish of each. Fractions
 * of what was left when the arrange began; the polish of the first is taken from what remains.
 */
const FIRST_DIRECTION_SHARE = 0.4;
const OTHER_DIRECTION_SHARE = 0.3;
const POLISH_SHARE = 0.1;

/** What `fitsClearlyBetter` weighs of a candidate. */
function measure(c: Judged): Proportioned {
  return { ...boundsOfView(c.arranged.view.nodes), cost: cost(c), crossings: crossingsOf(c), viewport: c.layout.viewport };
}

function boundsOfView(nodes: readonly DraftNode[]): { width: number; height: number } {
  if (!nodes.length) return { width: 1, height: 1 };
  const box = boxOf(nodes);
  return { width: Math.max(1, box.width), height: Math.max(1, box.height) };
}

/**
 * The connectors this arrange anchored afresh attach automatically wherever that draws the same
 * picture (`relaxLayoutAnchors`); a connector it left as it was keeps exactly what it had.
 */
function relaxArranged(before: DraftDocument, arranged: Arranged): Arranged {
  const was = new Map(before.edges.map((e) => [e.id, e]));
  const sameAnchor = (a: DraftEdge['sourceAnchor'], b: DraftEdge['sourceAnchor']) => a?.side === b?.side && a?.offset === b?.offset;
  const anchored = new Set(arranged.view.edges.filter((e) => {
    const old = was.get(e.id);
    return !old || !sameAnchor(old.sourceAnchor, e.sourceAnchor) || !sameAnchor(old.targetAnchor, e.targetAnchor);
  }).map((e) => e.id));
  if (anchored.size === 0) return arranged;
  const { edges } = relaxLayoutAnchors(anchored, arranged.view.nodes, arranged.view.edges);
  return { ...arranged, view: { ...arranged.view, edges } };
}

/**
 * The other reading direction at its best: both layerings when peers call each other (see `peers`),
 * and its own choice of trunks, made the way the first direction's was. Whether labelled connectors
 * share a trunk is decided by what reads better; turned on its side the same fan leaves from another
 * side of its shape, and the choice that untangled one direction can cross the other. Judged only
 * with the first direction's choice, a turn that would have read clearly better lost to it.
 */
function otherDirection(best: Judged, judge: (layout: LayoutSpec) => Judged | undefined, peers: boolean): Judged | undefined {
  const { peers: _peers, fans: _fans, ...layout } = best.layout;
  const direction = layout.direction === 'right' ? 'down' : 'right';
  const at = (fans?: LayoutSpec['fans']): Judged | undefined => {
    const spec: LayoutSpec = { ...layout, direction, ...(fans ? { fans } : {}) };
    const staircase = judge(spec);
    const row = peers && !pastDeadline() ? judge({ ...spec, peers: 'layer' }) : undefined;
    if (!row) return staircase;
    if (!staircase) return row;
    return crossingsOf(row) <= crossingsOf(staircase) && (betterByErrors(row, staircase) || (tied(row, staircase) && cost(row) < cost(staircase))) ? row : staircase;
  };
  const reads = (other: Judged | undefined, kept: Judged) => other && (betterByErrors(other, kept) || (tied(other, kept) && cost(other) < cost(kept)));
  let other = at(best.layout.fans);
  if (!other && best.layout.fans && !pastDeadline()) other = at();
  // The first direction's own two questions (see `arrange`), asked of this one — and the budget only
  // when there is one to ask (see the trunk question there).
  if (!other || best.layout.fans === 'unlabelled' || !hasLabelledTrunk(other.arranged.view) || pastDeadline()) return other;
  const shared = hasSharedSideTrunk(other.arranged.view);
  const alone = at('unlabelled');
  if (reads(alone, other)) other = alone!;
  const unshared = shared && best.layout.fans !== 'unshared' && !pastDeadline() ? at('unshared') : undefined;
  if (reads(unshared, other)) other = unshared!;
  return other;
}

function arrangeOnce(view: DraftDocument, inScope: ReadonlySet<string>, request: ArrangeRequest, layout: LayoutSpec, ctx: DescribeContext): Arranged | undefined {
  if (request.move === false) return routeOnly(view, inScope, request, ctx);
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  const elements = new Map<string, DraftNode>();
  const groups = new Map<string, DraftNode>();
  const memberNotes = new Map<string, DraftNode>();
  const besideNotes = new Map<string, DraftNode[]>();
  for (const node of view.nodes) {
    if (!inScope.has(node.id)) continue;
    if (node.type === 'group') groups.set(node.id, { ...node });
    else if (!isNoteLike(node)) elements.set(node.id, grown(node, ctx));
  }
  // A note inside a boundary is either about the boundary (its heading) or about the shape it sits
  // beside there — which one isn't stored, so it is read off where the note is: beside a shape of the
  // same boundary, it stays with that shape; otherwise it heads the boundary.
  for (const node of view.nodes) {
    if (!inScope.has(node.id) || !isNoteLike(node) || !node.parentId || !inScope.has(node.parentId)) continue;
    const host = nearestShape(node, view.nodes, BESIDE_REACH);
    if (host && host.parentId === node.parentId && elements.has(host.id)) besideNotes.set(host.id, [...(besideNotes.get(host.id) ?? []), { ...node }]);
    else memberNotes.set(node.id, { ...node });
  }
  // (A shape whose boundary is outside the scope is laid out as if loose — `arrangeParts` only nests
  // within the groups it is given — and stays that boundary's member.)
  const inner = view.edges.filter((e) => elements.has(e.source) && elements.has(e.target)).map((e) => restyled(e, request.connectors));
  const primary = view.flows.find((f) => f.id === layout.primaryFlow);
  arrangeParts({ elements, groups, memberNotes, besideNotes, edges: inner, primaryEdges: new Set(primary?.steps.flatMap((s) => (s.edgeId ? [s.edgeId] : [])) ?? []) }, layout, ctx);

  // Back where the scope was: its old top-left corner, or beside it when that would collide.
  const besides = [...besideNotes.values()].flat();
  const moved = [...elements.values(), ...groups.values(), ...memberNotes.values(), ...besides];
  const before = view.nodes.filter((n) => elements.has(n.id) || groups.has(n.id) || memberNotes.has(n.id) || besides.some((b) => b.id === n.id));
  const oldBox = boxOf(before);
  const newBox = boxOf(moved);
  // Free notes follow the shape they sit beside, so they aren't in the way either.
  const followers = new Set(view.nodes.filter((n) => !request.keepOutsideFixed && isNoteLike(n) && !n.parentId && inScope.has(nearestShape(n, view.nodes)?.id ?? '')).map((n) => n.id));
  const outside = view.nodes.filter((n) => !inScope.has(n.id) && !followers.has(n.id) && !containsScope(n, before, byId));
  let origin = { x: oldBox.x, y: oldBox.y };
  const collides = (o: { x: number; y: number }) =>
    outside.some((n) => o.x - SCOPE_CLEARANCE < n.x + n.width && n.x < o.x + newBox.width + SCOPE_CLEARANCE && o.y - SCOPE_CLEARANCE < n.y + n.height && n.y < o.y + newBox.height + SCOPE_CLEARANCE);
  if (outside.length && collides(origin)) {
    const pseudo: DraftNode = { id: '__scope', type: 'service', x: oldBox.x, y: oldBox.y, width: oldBox.width, height: oldBox.height, z: 0 };
    const rest: DraftDocument = { ...view, nodes: outside };
    const found = placeBlock(rest, pseudo, { width: newBox.width, height: newBox.height }, layout.direction, undefined, SCOPE_FIRST_GAP);
    if (!found) return undefined;
    origin = found;
  }
  const dx = origin.x - newBox.x;
  const dy = origin.y - newBox.y;
  const placed = new Map(moved.map((n) => [n.id, { ...n, x: Math.round(n.x + dx), y: Math.round(n.y + dy) }]));
  let next: DraftDocument = { ...view, nodes: view.nodes.map((n) => placed.get(n.id) ?? n) };

  // Connectors: the inner ones as arranged; those crossing the scope's edge re-anchored from where
  // both ends now are; every other one untouched.
  const innerById = new Map(inner.map((e) => [e.id, e]));
  const crossing = view.edges.filter((e) => !innerById.has(e.id) && (elements.has(e.source) || elements.has(e.target))).map((e) => restyled(e, request.connectors));
  const rects = new Map(next.nodes.map((n) => [n.id, anchorRectOf(n)]));
  const anchors = assignAnchors(crossing, rects, layout.direction, undefined, undefined, { titles: titlesOf(next.nodes, ctx), ...(layout.fans ? { fans: layout.fans } : {}) });
  for (const e of crossing) applyLayoutAnchors(e, anchors.get(e.id));
  const changed = new Map([...inner, ...crossing].map((e) => [e.id, e]));
  next = { ...next, edges: next.edges.map((e) => changed.get(e.id) ?? e) };
  const touchedEdges = next.edges.filter((e) => changed.has(e.id));
  repairAnchors(touchedEdges, next.nodes, captionSizer(next.nodes, ctx), next.edges);

  // Free notes back beside the shape they sat closest to, when that shape moved: first tried at the
  // same offset from the host it already had (a person's own placement kept, not just "some clear
  // spot"), and only replaced with a fresh `placeBeside` when that offset is no longer free.
  const touched = new Set<string>([...placed.keys(), ...changed.keys()]);
  for (const note of view.nodes) {
    if (request.keepOutsideFixed && !inScope.has(note.id)) continue;
    if (!isNoteLike(note) || placed.has(note.id) || (note.parentId && byId.get(note.parentId)?.type === 'group')) continue;
    const host = nearestShape(note, view.nodes);
    if (!host || !placed.has(host.id)) continue;
    const movedHost = next.nodes.find((n) => n.id === host.id)!;
    const dx = movedHost.x - host.x;
    const dy = movedHost.y - host.y;
    const beside = translatedBeside(next, note.id, dx, dy) ?? placeBeside(next, note.id, movedHost, layout.direction);
    if (beside) {
      next = beside;
      touched.add(note.id);
    }
  }
  // Boundaries the scope sits in grow to hold it.
  for (const node of moved) if (node.parentId && !inScope.has(node.parentId)) next = fitGroups(next, node.id);
  if (request.keepOutsideFixed) {
    // Growing a containing boundary must not swallow a fixed neighbour or change its membership.
    for (const group of next.nodes) {
      const old = byId.get(group.id);
      if (group.type !== 'group' || !old || group === old || inScope.has(group.id)) continue;
      const members = scopeOf(view, { group: group.id });
      for (const fixed of outside) {
        if (members.has(fixed.id) || containsScope(fixed, [group], byId)) continue;
        if (overlaps(group, fixed) && !overlaps(old, fixed)) return undefined;
      }
    }
  }
  return { view: next, touched };
}

/**
 * `move: false`: re-anchors every connector touching the scope, moving, resizing or re-peer-sizing
 * nothing. An edge that shares a node with one being re-anchored, but doesn't itself touch the
 * scope, is passed to `assignAnchors` as `pinned` — fixed at its current anchor — so the scoped
 * edges route clear of it instead of colliding with a neighbour this request has no business
 * moving. An edge with no persisted anchor of its own (never arranged, only ever hand-drawn) can't
 * be pinned to a specific slot and is left out of that occupancy check — a narrower case than the
 * common one, where every edge that has been through `create_diagram` or an earlier `arrange`
 * already carries the anchors this relies on.
 */
function routeOnly(view: DraftDocument, inScope: ReadonlySet<string>, request: ArrangeRequest, ctx: DescribeContext): Arranged {
  const touching = view.edges.filter((e) => inScope.has(e.source) || inScope.has(e.target));
  const touched = touching.map((e) => restyled(e, request.connectors));
  const touchedIds = new Set(touched.map((e) => e.id));
  const affectedNodes = new Set(touched.flatMap((e) => [e.source, e.target]));
  const neighbours = view.edges.filter((e) => !touchedIds.has(e.id) && (affectedNodes.has(e.source) || affectedNodes.has(e.target)) && e.sourceAnchor && e.targetAnchor);
  const rects = new Map(view.nodes.map((n) => [n.id, anchorRectOf(n)]));
  const pinned = new Map<string, Anchors>(neighbours.map((e) => [e.id, { sourceAnchor: e.sourceAnchor as NonNullable<DraftEdge['sourceAnchor']>, targetAnchor: e.targetAnchor as NonNullable<DraftEdge['targetAnchor']> }]));
  const anchors = assignAnchors([...touched, ...neighbours], rects, request.layout.direction, pinned, undefined, { titles: titlesOf(view.nodes, ctx) });
  for (const e of touched) applyLayoutAnchors(e, anchors.get(e.id));
  const changed = new Map(touched.map((e) => [e.id, e]));
  const next: DraftDocument = { ...view, edges: view.edges.map((e) => changed.get(e.id) ?? e) };
  repairAnchors(touched, next.nodes, captionSizer(next.nodes, ctx), next.edges);
  return { view: next, touched: new Set(changed.keys()) };
}

/** A shape big enough for its text, and a long name given a wider box (`arrangedSize`). */
function grown(node: DraftNode, ctx: DescribeContext): DraftNode {
  return { ...node, ...arrangedSize(node, ctx) };
}

function applyLayoutAnchors(edge: DraftEdge, anchors: Anchors | undefined): void {
  if (!anchors) return;
  if (!edge.sourceAnchor?.participantId) edge.sourceAnchor = anchors.sourceAnchor;
  if (!edge.targetAnchor?.participantId) edge.targetAnchor = anchors.targetAnchor;
}

function restyled(edge: DraftEdge, connectors: ArrangeRequest['connectors']): DraftEdge {
  const next: DraftEdge = { ...edge };
  // Bends drawn for the old layout would drag every line back to where its shapes used to be.
  if (connectors !== 'keep') {
    delete next.routeMode;
    delete next.waypoints;
    delete next.captionAt;
  }
  if (connectors === 'orthogonal') next.routing = 'smoothstep';
  return next;
}

function boxOf(nodes: readonly DraftNode[]) {
  const x = Math.min(...nodes.map((n) => n.x));
  const y = Math.min(...nodes.map((n) => n.y));
  return { x, y, width: Math.max(...nodes.map((n) => n.x + n.width)) - x, height: Math.max(...nodes.map((n) => n.y + n.height)) - y };
}

/** A boundary that holds part of the scope isn't "outside" it: it grows instead. */
function containsScope(node: DraftNode, scope: readonly DraftNode[], byId: Map<string, DraftNode>): boolean {
  if (node.type !== 'group') return false;
  return scope.some((s) => {
    const seen = new Set<string>();
    let at = s.parentId;
    while (at && !seen.has(at)) {
      if (at === node.id) return true;
      seen.add(at);
      at = byId.get(at)?.parentId;
    }
    return false;
  });
}

/** How close a note inside a boundary must sit to a shape to count as that shape's rather than the
 *  boundary's own: a note laid out beside its shape sits `NOTE_GAP` (`place.ts`) from it. */
export const BESIDE_REACH = 48;

/** Clear space a partial scope keeps from what it was not asked to move, before it is set beside
 *  where it was instead. */
const SCOPE_CLEARANCE = 24;
/** How far from its old place a refused scope first looks for room (`placeBlock`'s first gap). */
const SCOPE_FIRST_GAP = 48;
/** How far from its host a free note first looks for a spot (`placeBlock`'s first gap): enough for a
 *  connector's caption between them. */
const BESIDE_FIRST_GAP = 32;

/** The shape a note sits closest to (edge to edge), within a short reach. */
export function nearestShape(note: DraftNode, nodes: readonly DraftNode[], reach = 160): DraftNode | undefined {
  let best: { node: DraftNode; gap: number } | undefined;
  for (const n of nodes) {
    if (n.id === note.id || n.type === 'group' || isNoteLike(n)) continue;
    const dx = Math.max(0, n.x - (note.x + note.width), note.x - (n.x + n.width));
    const dy = Math.max(0, n.y - (note.y + note.height), note.y - (n.y + n.height));
    const gap = Math.hypot(dx, dy);
    if (gap <= reach && (!best || gap < best.gap)) best = { node: n, gap };
  }
  return best?.node;
}

/** Grows every boundary above `id` (never shrinking one) so it holds its contents with its padding. */
export function fitGroups(view: DraftDocument, id: string): DraftDocument {
  let doc = view;
  let current = doc.nodes.find((n) => n.id === id)?.parentId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    const group = doc.nodes.find((n) => n.id === current);
    if (!group) break;
    const inside = doc.nodes.filter((n) => n.parentId === group.id);
    if (inside.length) {
      const pad = BOUNDARY_PAD;
      const header = group.boundaryPreset === 'boundary' ? BOUNDARY_HEADER_TITLE_ONLY : BOUNDARY_HEADER;
      const minX = Math.min(group.x, ...inside.map((n) => n.x - pad));
      const minY = Math.min(group.y, ...inside.map((n) => n.y - header));
      const maxX = Math.max(group.x + group.width, ...inside.map((n) => n.x + n.width + pad));
      const maxY = Math.max(group.y + group.height, ...inside.map((n) => n.y + n.height + pad));
      doc = updateNode(doc, group.id, { x: minX, y: minY, width: maxX - minX, height: maxY - minY });
    }
    current = group.parentId;
  }
  return doc;
}

/**
 * Moves a free note by the same delta its host just moved by, keeping whatever offset and side a
 * person gave it — clear of every other shape and of connectors as drawn, exactly like `placeBeside`
 * checks, just at this one specific spot rather than searching for a fresh one. `undefined` when the
 * translated spot collides with something, so the caller can fall back to `placeBeside`.
 */
function translatedBeside(view: DraftDocument, noteId: string, dx: number, dy: number): DraftDocument | undefined {
  const note = view.nodes.find((n) => n.id === noteId);
  if (!note) return undefined;
  const box = { x: Math.round(note.x + dx), y: Math.round(note.y + dy), width: note.width, height: note.height };
  const others = view.nodes.filter((n) => n.id !== noteId);
  if (others.some((n) => overlaps(box, n))) return undefined;
  // One lookup for every connector, not a map rebuilt per `drawnRoute`.
  const byId = new Map(others.map((n) => [n.id, n]));
  const lines = view.edges.flatMap((edge) => {
    const drawn = drawnRoute(edge, others, view.edges, undefined, byId);
    return drawn ? [drawn.points] : [];
  });
  if (lines.some((line) => line.some((point, k) => k > 0 && segmentHitsBox(line[k - 1]!, point, box)))) return undefined;
  return updateNode(view, noteId, { x: box.x, y: box.y });
}

/**
 * Moves a free note beside `host`, clear of every other shape and of connectors as drawn; nothing
 * else moves. `undefined` when there is no such spot near it.
 */
export function placeBeside(view: DraftDocument, noteId: string, host: DraftNode, direction: LayoutSpec['direction']): DraftDocument | undefined {
  const note = view.nodes.find((n) => n.id === noteId);
  if (!note) return undefined;
  const others = { ...view, nodes: view.nodes.filter((n) => n.id !== noteId) };
  const byId = new Map(others.nodes.map((n) => [n.id, n]));
  const lines = view.edges.flatMap((edge) => {
    const drawn = drawnRoute(edge, others.nodes, view.edges, undefined, byId);
    return drawn ? [drawn.points] : [];
  });
  const at = placeBlock(others, host, { width: note.width, height: note.height }, direction, undefined, BESIDE_FIRST_GAP, false, lines.length ? lines : [[]]);
  return at ? updateNode(view, noteId, { x: at.x, y: at.y, parentId: undefined }) : undefined;
}

/** Between the last shape a boundary holds and a note put under it. More than `NOTE_GAP` (the gap
 *  beside a shape, where no connector runs): under a boundary's members the note reads as another
 *  row, and a connector may run to the shape above it. */
const IN_GROUP_NOTE_GAP = 24;

/** Puts a free note inside a boundary, under what it already holds, and grows the boundary to fit. */
export function placeInGroup(view: DraftDocument, noteId: string, groupId: string): DraftDocument {
  const group = view.nodes.find((n) => n.id === groupId);
  if (!group) return view;
  const members = view.nodes.filter((n) => n.parentId === groupId && n.id !== noteId);
  const pad = BOUNDARY_PAD;
  const header = group.boundaryPreset === 'boundary' ? BOUNDARY_HEADER_TITLE_ONLY : BOUNDARY_HEADER;
  const x = members.length ? Math.min(...members.map((m) => m.x)) : group.x + pad;
  const y = members.length ? Math.max(...members.map((m) => m.y + m.height)) + IN_GROUP_NOTE_GAP : group.y + header;
  return fitGroups(updateNode(view, noteId, { x: Math.round(x), y: Math.round(y), parentId: groupId }), noteId);
}
