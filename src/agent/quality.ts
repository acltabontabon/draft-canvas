/**
 * Is an arranged diagram readable? Checked before anything is committed, on the geometry that would be
 * saved, with the renderer's own text measurement and the canvas's own connector routing.
 *
 * Two classes, kept apart on purpose:
 *
 * - **errors** — shapes on top of each other, a shape spilling out of its boundary (or into one it
 *   doesn't belong to), text that would be clipped, a connector drawn through a shape it has nothing
 *   to do with, a caption drawn over a shape, geometry that isn't finite. A new diagram with one of
 *   these is repaired (wider spacing) or refused; nobody should receive it.
 * - **warnings** — things a person might tidy but can read past: two captions touching.
 *
 * For an update only what the request added or changed is judged, together with what it now touches,
 * so a person's own arrangement elsewhere can never fail an agent's request.
 */

import type { DraftDocument, DraftEdge, DraftNode } from '../document/types';
import { boundaryHeaderTextBox, naturalArchitectureSize, type DescribeContext } from '../nodes/describe';
import { nodeTechnologyIcon, technologyMarkBounds, technologyWritten } from '../nodes/technology';
import { isC4Element } from '../depth/c4';
import { TEXT_SIZES } from '../render/text/fonts';
import { captionSizer } from './place';
import { routingPlan } from '../edges/bundles';
import { connectorRoutes } from '../edges/connectorRoutes';
import { captionsTogether, crosses, drawnRoute, othersOf, overlaps, routeProblem, stacked, together, type Box, type Other } from './route';

export interface QualityIssue {
  kind:
    | 'overlap' | 'outside-group' | 'clipped-text' | 'through-node' | 'label-over-node' | 'label-collision' | 'label-crossed' | 'shared-run' | 'invalid-geometry' | 'jog'
    // Where an edit left what it added (`metrics.ts`'s `updateMetrics`): warnings only, and only on an update.
    | 'far-added' | 'long-connector' | 'backward' | 'off-path' | 'disturbed';
  ids: string[];
  message: string;
  /** Found in another view than the one an update changes (a linked junction renamed there): its path. */
  view?: readonly string[];
}

export interface QualityReport {
  errors: QualityIssue[];
  warnings: QualityIssue[];
}

/** How bad each kind of problem is when choosing between candidates: hidden content first. */
const WEIGHT: Record<QualityIssue['kind'], number> = {
  'invalid-geometry': 1000,
  overlap: 100,
  'outside-group': 100,
  'clipped-text': 60,
  'through-node': 50,
  'label-over-node': 30,
  'label-collision': 20,
  'label-crossed': 20,
  'shared-run': 25,
  jog: 1,
  'far-added': 5,
  'long-connector': 3,
  backward: 3,
  'off-path': 3,
  disturbed: 4,
};

const weightOf = (issues: readonly QualityIssue[]) => issues.reduce((sum, issue) => sum + WEIGHT[issue.kind], 0);

/**
 * Whether `a` should be kept over `b` when choosing among candidate arrangements: errors always
 * decide it first — no amount of avoided jogs may let a candidate with more hidden content win —
 * and only when they're tied does the warning weight break it. A single weighted sum can't promise
 * that on its own (enough warnings could in principle outweigh one error), so this compares the two
 * halves separately instead of summing them together.
 */
export function isBetterReport(a: QualityReport, b: QualityReport): boolean {
  const errorsA = weightOf(a.errors);
  const errorsB = weightOf(b.errors);
  if (errorsA !== errorsB) return errorsA < errorsB;
  return weightOf(a.warnings) < weightOf(b.warnings);
}

/** No errors and nothing left to tidy — the search for a better candidate can stop here. */
export function isClean(report: QualityReport): boolean {
  return report.errors.length === 0 && report.warnings.length === 0;
}

/** Below this, text stops being legible even at a glance — see `TEXT_SIZES.nodeDescription`'s own
 *  doc comment for the same line drawn for body text. A named, real floor, not a guess: every size
 *  in `TEXT_SIZES` above it is meant to be read; nothing in the app ever renders text this small. */
const MIN_READABLE_PX = 8;

export interface FitReport {
  /** `min(viewport.width / bounds.width, viewport.height / bounds.height)`, capped at 1 — a diagram
   *  smaller than the frame is never scaled up to fill it, only ever down to fit. */
  scale: number;
  /** The smallest font size actually used by this diagram's own content, before scaling. */
  smallestFontPx: number;
  /** `smallestFontPx * scale` — what that text would render at, fitted to the viewport. */
  effectiveFontPx: number;
  /** Whether `effectiveFontPx` stays at or above `MIN_READABLE_PX`. */
  readable: boolean;
}

/** The smallest font size actually present in `nodes`/`edges`' own content — real usage, not every
 *  size the app is capable of drawing. A caption or relationship label (`TEXT_SIZES.connectorCaption`)
 *  is close to universal, so it usually sets the floor; a note or a C4 description/technology line
 *  can set it lower or higher depending on what the diagram actually shows. */
export function smallestFontPresent(nodes: readonly DraftNode[], edges: readonly DraftEdge[]): number {
  let smallest: number = TEXT_SIZES.nodeLabel;
  const consider = (px: number) => {
    if (px < smallest) smallest = px;
  };
  for (const node of nodes) {
    if (node.type === 'note' || node.type === 'text' || node.type === 'code') consider(TEXT_SIZES.noteBody);
    if (isC4Element(node)) {
      if (node.description) consider(TEXT_SIZES.nodeDescription);
      if (node.technology && (!nodeTechnologyIcon(node) || technologyWritten(node))) consider(TEXT_SIZES.nodeTechnology);
    }
  }
  for (const edge of edges) {
    if (edge.label || edge.semantic) consider(TEXT_SIZES.connectorCaption);
  }
  return smallest;
}

/** Every shape, plus every connector's route and caption chip exactly as drawn — the diagram's
 *  complete rendered extent, not just its shapes' own boxes. A long detour or a caption sitting past
 *  a shape's edge is part of what a viewport has to hold too. */
export function renderedBoundsOf(nodes: readonly DraftNode[], edges: readonly DraftEdge[], ctx: DescribeContext): { width: number; height: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const node of nodes) {
    grow(node.x, node.y);
    grow(node.x + node.width, node.y + node.height);
    const mark = technologyMarkBounds(node);
    if (mark) {
      // Both corners: the mark sits above a shape's top edge in its marker rail, beside a data store's glyph.
      grow(node.x + mark.x, node.y + mark.y);
      grow(node.x + mark.x + mark.width, node.y + mark.y + mark.height);
    }
  }
  const caption = captionSizer(nodes, ctx);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const edge of edges) {
    const drawn = drawnRoute(edge, nodes, edges, caption, byId);
    if (!drawn) continue;
    for (const point of drawn.points) grow(point.x, point.y);
    if (drawn.chip) {
      grow(drawn.chip.x, drawn.chip.y);
      grow(drawn.chip.x + drawn.chip.width, drawn.chip.y + drawn.chip.height);
    }
  }
  if (!Number.isFinite(minX)) return { width: 0, height: 0 };
  return { width: maxX - minX, height: maxY - minY };
}

/** How a diagram would read at an intended presentation size: never by shrinking, clipping or hiding
 *  anything — this only measures what's already there against the frame it's meant to be shown in. */
export function checkFit(bounds: { width: number; height: number }, smallestFontPx: number, viewport: readonly [number, number]): FitReport {
  const [width, height] = viewport;
  const scale = Math.min(1, width / Math.max(1, bounds.width), height / Math.max(1, bounds.height));
  const effectiveFontPx = smallestFontPx * scale;
  return { scale, smallestFontPx, effectiveFontPx, readable: effectiveFontPx >= MIN_READABLE_PX };
}

/** Like `isBetterReport`, but a viewport hint is judged right where the request's priority order puts
 *  it: after valid geometry, before route/spacing niceties. Absent on both sides (no `layout.viewport`
 *  given) never enters the comparison, so a request without it behaves exactly as `isBetterReport`
 *  always has. */
export function isBetterCandidate(a: { report: QualityReport; fit?: FitReport }, b: { report: QualityReport; fit?: FitReport }): boolean {
  const errorsA = weightOf(a.report.errors);
  const errorsB = weightOf(b.report.errors);
  if (errorsA !== errorsB) return errorsA < errorsB;
  const fitsA = a.fit?.readable ?? true;
  const fitsB = b.fit?.readable ?? true;
  if (fitsA !== fitsB) return fitsA;
  return weightOf(a.report.warnings) < weightOf(b.report.warnings);
}

/** `isClean`, extended the same way `isBetterCandidate` extends `isBetterReport`. */
export function isCleanCandidate(candidate: { report: QualityReport; fit?: FitReport }): boolean {
  return isClean(candidate.report) && (candidate.fit?.readable ?? true);
}

const contains = (outer: Box, inner: Box) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

/** The problems a line or caption can have — reported, not refused, on what was placed or routed by
 *  hand (`checkQuality`'s `explicit`). Overlap, spilling out of a boundary, clipped text and broken
 *  geometry are refused whoever asked for them. */
const ROUTE_KINDS: ReadonlySet<QualityIssue['kind']> = new Set(['through-node', 'label-over-node', 'label-collision', 'label-crossed', 'shared-run']);

/**
 * Connectors as the canvas will draw them: each one a new object. A repair re-anchors connectors in
 * place (`route.ts`'s `tryMove`), while the line memos in `edges/sides.ts` and `edges/endpoints.ts`
 * are kept per connector object and compare only what it is drawn between: judged on the repaired
 * objects, a layout could be read with a line from before a repair, and passed or refused on lines
 * nobody will see. A request's final check judges copies, so its verdict is the drawing's.
 */
export function asDrawn(edges: readonly DraftEdge[]): DraftEdge[] {
  return edges.map((edge) => ({ ...edge }));
}

export function checkQuality(
  nodes: readonly DraftNode[],
  edges: readonly DraftEdge[],
  ctx: DescribeContext,
  focus?: ReadonlySet<string>,
  /** Ids the request placed or routed itself (`placement.ts`): what it asked for exactly is kept,
   *  and the receipt says what it costs instead of the request being refused. */
  explicit?: ReadonlySet<string>,
): QualityReport {
  const errors: QualityIssue[] = [];
  const warnings: QualityIssue[] = [];
  const judged = (...ids: string[]) => !focus || ids.some((id) => focus.has(id));
  const byId = new Map(nodes.map((n) => [n.id, n]));

  for (const node of nodes) {
    if (![node.x, node.y, node.width, node.height].every(Number.isFinite) || node.width <= 0 || node.height <= 0) {
      errors.push({ kind: 'invalid-geometry', ids: [node.id], message: `${node.id} has no usable position or size.` });
    }
  }

  // Overlap between shapes that aren't boundaries (a boundary overlapping its contents is the point).
  const solid = nodes.filter((n) => n.type !== 'group');
  for (let i = 0; i < solid.length; i += 1) {
    for (let j = i + 1; j < solid.length; j += 1) {
      const a = solid[i] as DraftNode;
      const b = solid[j] as DraftNode;
      if (!judged(a.id, b.id)) continue;
      if (overlaps(a, b)) errors.push({ kind: 'overlap', ids: [a.id, b.id], message: `${a.id} and ${b.id} overlap.` });
    }
  }
  // A boundary holds its own members and no one else's.
  const groups = nodes.filter((n) => n.type === 'group');
  const ancestors = (node: DraftNode): Set<string> => {
    const out = new Set<string>();
    let at = node.parentId;
    while (at && !out.has(at)) {
      out.add(at);
      at = byId.get(at)?.parentId;
    }
    return out;
  };
  for (const node of nodes) {
    const mine = ancestors(node);
    for (const group of groups) {
      if (group.id === node.id || !judged(node.id, group.id)) continue;
      const inside = mine.has(group.id);
      if (inside && !contains(group, node)) {
        errors.push({ kind: 'outside-group', ids: [node.id, group.id], message: `${node.id} spills out of its boundary ${group.id}.` });
      } else if (!inside && overlaps(group, node) && !(node.type === 'group' && ancestors(group).has(node.id))) {
        errors.push({ kind: 'overlap', ids: [node.id, group.id], message: `${node.id} overlaps boundary ${group.id} without being inside it.` });
      }
    }
  }

  // Clipped text: the renderer is asked, at the size the shape actually has.
  for (const node of nodes) {
    if (!isC4Element(node) || !judged(node.id)) continue;
    const natural = naturalArchitectureSize(node, ctx, { maxWidth: node.width, maxHeight: node.height });
    if (!natural.fits) errors.push({ kind: 'clipped-text', ids: [node.id], message: `${node.id}'s text doesn't fit its shape.` });
  }

  // Connectors and their captions, exactly as the canvas draws them.
  const caption = captionSizer(nodes, ctx);
  for (const edge of edges) {
    // `byId`, not a map of the whole view rebuilt per connector.
    const problem = judged(edge.id, edge.source, edge.target) ? routeProblem(edge, nodes, edges, caption, undefined, byId) : undefined;
    if (problem?.kind === 'through-node') errors.push({ kind: 'through-node', ids: [edge.id, problem.node], message: `connector ${edge.id} runs through ${problem.node}.` });
    if (problem?.kind === 'through-title') errors.push({ kind: 'through-node', ids: [edge.id, problem.node], message: `connector ${edge.id} runs through the title of ${problem.node}.` });
    if (problem?.kind === 'label-over-node') errors.push({ kind: 'label-over-node', ids: [edge.id, problem.node], message: `the caption of ${edge.id} covers ${problem.node}.` });
  }
  const drawn = othersOf(nodes, edges, caption, undefined, byId);
  const drawnById = new Map(drawn.map((o) => [o.id, o]));
  // A caption in a boundary's header row reads as part of the header — beside the title, it names
  // the boundary twice; over it, neither reads. (The row the boundary's own shapes keep clear of.)
  const titles = groups.flatMap((group) => {
    const box = boundaryHeaderTextBox(group, ctx);
    return box ? [{ id: group.id, box: { x: group.x, y: group.y + box.y - 2, width: group.width, height: box.height + 4 } }] : [];
  });
  for (const route of drawn) {
    if (!route.chip || !judged(route.id)) continue;
    const covered = titles.find((title) => overlaps(route.chip!, title.box));
    if (covered) errors.push({ kind: 'label-over-node', ids: [route.id, covered.id], message: `the caption of ${route.id} sits in the header of ${covered.id}.` });
  }
  // A connector between two facing sides that still steps sideways on its way reads as skewed. Only
  // one of several connectors leaving (or reaching) the same side can be straight — the rest of a
  // fan must step — so only a connector alone on both its sides counts.
  const plan = routingPlan(nodes, edges, 'transient');
  // The sides each connector is drawn on — pinned or automatic alike.
  const sides = new Map(edges.map((edge) => {
    const request = connectorRoutes(edge, { nodes, edges }, 'transient', byId)?.request;
    return [edge.id, { source: request?.source.side, target: request?.target.side }] as const;
  }));
  const onSide = new Map<string, number>();
  const sideKey = (node: string, side?: string) => `${node}|${side ?? ''}`;
  for (const edge of edges) {
    const drawnSides = sides.get(edge.id)!;
    for (const key of [sideKey(edge.source, drawnSides.source), sideKey(edge.target, drawnSides.target)]) onSide.set(key, (onSide.get(key) ?? 0) + 1);
  }
  const facing = (a?: string, b?: string) =>
    (a === 'right' && b === 'left') || (a === 'left' && b === 'right') || (a === 'bottom' && b === 'top') || (a === 'top' && b === 'bottom');
  for (const edge of edges) {
    if (!judged(edge.id, edge.source, edge.target) || plan.spineFor(edge.id)) continue;
    const drawnSides = sides.get(edge.id)!;
    if (!facing(drawnSides.source, drawnSides.target)) continue;
    if (onSide.get(sideKey(edge.source, drawnSides.source)) !== 1 || onSide.get(sideKey(edge.target, drawnSides.target)) !== 1) continue;
    const route = drawnById.get(edge.id);
    const start = route?.points[0];
    const end = route?.points[route.points.length - 1];
    if (!start || !end) continue;
    const across = drawnSides.source === 'left' || drawnSides.source === 'right' ? Math.abs(start.y - end.y) : Math.abs(start.x - end.x);
    if (across > 1) warnings.push({ kind: 'jog', ids: [edge.id], message: `connector ${edge.id} steps sideways between ${edge.source} and ${edge.target}.` });
  }
  for (let i = 0; i < drawn.length; i += 1) {
    for (let j = i + 1; j < drawn.length; j += 1) {
      const a = drawn[i] as Other;
      const b = drawn[j] as Other;
      if (!judged(a.id, b.id)) continue;
      // Two captions on top of each other read as neither, and a line through a caption strikes its
      // words out: errors, like a caption over a shape. Trunk-mates' lines meet by design; their own
      // labels, one per branch, still may not.
      if (a.chip && b.chip && !captionsTogether(a, b) && overlaps(a.chip, b.chip)) {
        errors.push({ kind: 'label-collision', ids: [a.id, b.id], message: `the captions of ${a.id} and ${b.id} overlap.` });
        continue;
      }
      if (together(a, b)) continue;
      if (stacked(a, b)) {
        errors.push({ kind: 'shared-run', ids: [a.id, b.id], message: `connectors ${a.id} and ${b.id} run on top of each other.` });
        continue;
      }
      if (crosses(a, b)) {
        errors.push({ kind: 'label-crossed', ids: [a.id, b.id], message: `connectors ${a.id} and ${b.id} run through each other's caption.` });
      }
    }
  }
  if (!explicit?.size) return { errors, warnings };
  const asked = (issue: QualityIssue) => ROUTE_KINDS.has(issue.kind) && issue.ids.some((id) => explicit.has(id));
  return { errors: errors.filter((issue) => !asked(issue)), warnings: [...warnings, ...errors.filter(asked)] };
}

/**
 * What to say about problems only other views have, where no op of a request to this one reaches:
 * each view, and the request that arranges it. Undefined when a problem is in this view.
 */
export function elsewhereFix(issues: readonly QualityIssue[]): string | undefined {
  if (!issues.length || !issues.every((issue) => issue.view)) return undefined;
  // Every view a problem is in, once each: naming only the first left the agent arranging one view
  // and refused again over the other.
  const views = [...new Map(issues.map((issue) => [JSON.stringify(issue.view), issue.view!])).values()];
  const requests = views.map((view) => (view.length ? `a request with view: {inside: ${JSON.stringify(view)}}` : 'a request to the top view (no view)'));
  const one = views.length === 1;
  return `${one ? "That view isn't" : "Those views aren't"} the one this request changes, so no op here can make room there: arrange ${one ? 'it' : 'each'} first with {op:"arrange"} in ${requests.join(', and ')}, or shorten the text that grew there, then send this change again.`;
}

/**
 * The narrowest `arrange` that could make room for what didn't fit: the innermost boundary holding
 * every shape a problem names, or the whole view when they don't share one.
 */
export function smallestArrange(view: DraftDocument, issues: readonly QualityIssue[]): Record<string, unknown> {
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  const chains = issues
    .flatMap((issue) => issue.ids)
    .filter((id) => byId.has(id))
    .map((id) => {
      const chain: string[] = [];
      let at = byId.get(id)?.parentId;
      while (at && !chain.includes(at)) {
        chain.push(at);
        at = byId.get(at)?.parentId;
      }
      return chain;
    });
  const shared = chains[0]?.find((group) => chains.every((chain) => chain.includes(group)));
  return shared ? { op: 'arrange', scope: { group: shared } } : { op: 'arrange' };
}

/**
 * What a refusal for `issues` tells the agent to do, by the first one: the op that re-lays out the
 * part they're in, or the label or text to shorten. Without it a proposal's refusal said only "would
 * leave unreadable content", and agents resubmitted the same ops with a different top-level layout.
 */
export function unreadableFix(issues: readonly QualityIssue[], arrange: Record<string, unknown>): string {
  const op = JSON.stringify(arrange);
  switch (issues[0]?.kind) {
    case 'clipped-text': return 'Shorten that text.';
    case 'label-over-node':
    case 'label-collision':
    case 'label-crossed': return `Shorten those connector labels, or add ${op} as the last op to re-lay them out.`;
    case 'shared-run':
    case 'through-node': return `Add ${op} as the last op to re-lay them out, or give one connector a route with {op:"update", id, set:{route:{from, to}}}.`;
    default: return `Add ${op} as the last op to make room.`;
  }
}
