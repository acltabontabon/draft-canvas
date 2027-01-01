/**
 * What the editor's Arrange and Tidy up work out before showing a preview, as plain functions of
 * plain data: a room in, what to show out. Nothing here touches the editor, the store or the DOM, so
 * `jobs.ts` can run it on the worker thread (`offThread.ts`) and the page stays free while a large
 * diagram is laid out — or, where a worker can't measure text, on the page after one yield.
 *
 * Both are bounded by a deterministic work budget (`route.ts`'s `withBudget`): what is repaired, and
 * whether the other reading direction is worked out, depends on how much work was spent and never on
 * how fast the machine is, so the same diagram gives the same preview anywhere. A result that stopped
 * on the budget says so (`partial`); applying it and asking again continues from where it left off.
 *
 * Each keeps the routes it works out for as long as it runs (`withRouteMemo`): a candidate redraws
 * the whole view, almost all of it as the one before drew it. A unit of the budget is charged for a
 * connector drawn whether its route was worked out or found, so the budget is spent, and the preview
 * comes out, exactly as it would without them.
 */

import { drawnForLayout, laidOut } from '../document/collapse';
import type { DraftDocument } from '../document/types';
import { visibleEdges } from '../document/compensation';
import { withRouteMemo } from '../edges/edgeRoutes';
import { fixedIds, heldCount } from '../document/held';
import type { ArrangeFix } from '../lib/arrangeFixes';
import { arrangeView, readingDirectionOf } from './arrange';
import { Problems } from './errors';
import { legibilityOf } from './legibility';
import { measureContext } from './place';
import { proportionFindings, resolvedBy, type ProportionFinding } from './proportion';
import { pastDeadline, withBudget } from './route';
import { tidyView } from './tidy';

/**
 * The findings an Arrange preview speaks of: the ones laying a view out again can fix. A glyph drawn
 * large in a box somebody made, or a card holding a long description as a column, keeps the box it
 * has through an arrange (`arrangedSize` never shrinks one), and a long fan is what the request
 * asked for, so the preview does not claim them.
 */
function fixesOf(findings: readonly ProportionFinding[]): ArrangeFix[] {
  return findings.flatMap(({ kind, id }) => (kind === 'large-glyph' || kind === 'column-card' || kind === 'deep-fan' ? [] : [{ kind, id }]));
}


export type PlanDirection = 'right' | 'down';

/** What is asked of an Arrange beyond its defaults. */
export interface ArrangePreset {
  direction?: PlanDirection;
  spacing?: 'compact' | 'comfortable' | 'spacious';
  /** A flow's id: its steps laid out in one straight line, the rest around it. */
  primaryFlow?: string;
}

/**
 * The work budget of one Arrange: units of drawing (`route.ts`'s `charge`, one connector drawn is one),
 * not time. Chosen so that a 40-shape diagram gets both reading directions in about a second on a
 * laptop and a 100-shape one is arranged in a few seconds, which is what the 1.5 s of repairs it
 * replaced gave — the same on every machine now, and measured by `tests/performance.test.ts`.
 */
export const ARRANGE_WORK_UNITS = 12_000;
/** The work budget of one Tidy up: a base, and more for every connector, since each repair redraws them
 *  all — up to `TIDY_WORK_MAX` (`tidyBudget`). */
export const TIDY_WORK_UNITS = 12_000;
export const TIDY_WORK_PER_CONNECTOR = 60;
/**
 * The most one Tidy up spends, however large the diagram. Uncapped, 1,500 connectors were budgeted
 * 102,000 units: 20 s on a fast desktop, and past the clock's backstop on a machine half as fast, which
 * then stopped somewhere else and showed another preview. A unit costs about the same at any size
 * now, so this is a time every machine the editor supports spends well inside the backstop: it is the
 * budget that ends a Tidy up, not the clock. Reached at 800 connectors (the benchmark's Large diagram),
 * so no smaller diagram tidies any differently; a larger one stops early and says so, and tidying it
 * again carries on.
 */
export const TIDY_WORK_MAX = 60_000;

/** The work budget of one Tidy up of `connectors` connectors. */
export function tidyBudget(connectors: number): number {
  return Math.min(TIDY_WORK_MAX, TIDY_WORK_UNITS + TIDY_WORK_PER_CONNECTOR * connectors);
}
/**
 * The wall-clock net behind both budgets, a guard against a run that never ends and nothing more: the
 * largest budget (`TIDY_WORK_MAX`) is spent in about 13 s on a fast desktop, so only a machine several
 * times slower ever meets it. What it stops is flagged `partial` like the budget, and `timedOut`, since
 * only then can a preview depend on the machine. It was 40 s, which a 1,500-connector Tidy up reached
 * on a machine half a desktop's speed. Below the worker's hard limit (`offThread.ts`), with room for
 * what follows the budget, so a runaway is stopped here, with a result, rather than killed without one.
 */
export const LAYOUT_BACKSTOP_MS = 60_000;

export interface ArrangePlan {
  /** The room arranged, by reading direction. A selection, which has to read the way the rest of the
   *  view does, and a direction a skill asked for, have only that one. */
  options: Partial<Record<PlanDirection, DraftDocument>>;
  /** The direction to show first: the suggested one. */
  direction: PlanDirection;
  /** What the layout recommends: the way the room reads now, unless the other reads clearly better
   *  or fits a screen clearly better. */
  suggested: PlanDirection;
  /** The way the room reads now. */
  current: PlanDirection;
  scoped: boolean;
  /** What each arrangement fixes that reads badly now (`proportion.ts`). */
  fixes: Partial<Record<PlanDirection, ArrangeFix[]>>;
  /** The work budget was spent before every repair and alternative was tried. */
  partial: boolean;
  /** It was the clock's backstop that stopped it, not the budget (`route.ts`'s `Bounded.timedOut`):
   *  on a machine that fast the same room can come out otherwise. Present only when it happened. */
  timedOut?: true;
  /** The other reading direction was not worked out because the budget was spent on this one. */
  alternativeSkipped: boolean;
  /** Units of work spent (`route.ts`'s `charge`): what a test or a benchmark holds to a bound. */
  used: number;
  /** Places two connectors cross: as the room stands, and in each arrangement offered. Counted after
   *  the budget is settled, so the count never costs a repair and `used` stays what the layout spent. */
  crossings: { before: number; after: Partial<Record<PlanDirection, number>> };
  /** Position-locked shapes (`DraftNode.held`) that this arrangement was worked out around. */
  held?: number;
  /** The flow laid out in one line (`ArrangePreset.primaryFlow`), when one was asked for and still exists. */
  followed?: string;
}

export type ArrangePlanResult =
  | { kind: 'plan'; plan: ArrangePlan }
  /** Arranging moves nothing (or only the way the layout recommends against). */
  | { kind: 'unchanged' }
  /** A selection can't be put back without running into its surroundings. */
  | { kind: 'no-room' };

export interface TidyPlan {
  /** The room after tidying. */
  view: DraftDocument;
  moved: number;
  reattached: number;
  /** Connectors whose words were moved along their own line to clear what crowded them. */
  captions: number;
  /** Connectors re-routed, and shapes nudged, to clear crowded words. */
  captionLines: number;
  captionShapes: number;
  /** Crowded words no safe repair could clear. */
  captionsLeft: number;
  /** Crowded words not looked at again after the last change: the budget ran out first. */
  captionsUnchecked: number;
  scoped: boolean;
  /** The work budget was spent before every repair was tried. */
  partial: boolean;
  /** The clock's backstop stopped it, not the budget — see `ArrangePlan.timedOut`. */
  timedOut?: true;
  /** Units of work spent. */
  used: number;
  /** Shapes held in place that the cleanup left alone. */
  held?: number;
}

export type TidyPlanResult =
  | { kind: 'plan'; plan: TidyPlan }
  /** Nothing to tidy. `reads` is what reads badly all the same (`proportion.ts`) — a whole room only,
   *  since the findings are about the whole view — which laying it out again may fix. */
  | { kind: 'unchanged'; partial: boolean; timedOut?: true; reads: ArrangeFix[]; used: number; captionsLeft: number; captionsUnchecked: number };

/** `view` with every node, connector and field that came back equal to `base`'s replaced by `base`'s
 *  own object — a result from another thread is a copy, and the editor keeps what didn't change by
 *  identity (its selectors, its history and its memoised routes all rely on that). `base` itself
 *  when nothing differs at all. */
export function reuseOf(base: DraftDocument, view: DraftDocument): DraftDocument {
  const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const reuse = <T extends { id: string }>(was: readonly T[], now: readonly T[]): readonly T[] => {
    const byId = new Map(was.map((item) => [item.id, item]));
    const kept = now.map((item) => {
      const old = byId.get(item.id);
      return old && same(old, item) ? old : item;
    });
    return kept.length === was.length && kept.every((item, index) => item === was[index]) ? was : kept;
  };
  const next: Record<string, unknown> = { ...view, nodes: reuse(base.nodes, view.nodes), edges: reuse(base.edges, view.edges) };
  for (const key of Object.keys(next)) {
    if (key === 'nodes' || key === 'edges') continue;
    const old = (base as unknown as Record<string, unknown>)[key];
    if (same(old, next[key])) next[key] = old;
  }
  const out = next as unknown as DraftDocument;
  const keys = new Set([...Object.keys(base), ...Object.keys(out)]);
  for (const key of keys) {
    if ((base as unknown as Record<string, unknown>)[key] !== (out as unknown as Record<string, unknown>)[key]) return out;
  }
  return base;
}

/**
 * Works out what Arrange would do to `doc` — the whole room, or `selection` (shape ids) — and applies
 * none of it. `preset` is what was asked beyond the defaults: a direction kept as asked, a spacing, a flow to lay out
 * straight.
 */
export function planArrange(doc: DraftDocument, ask: { selection?: readonly string[]; preset?: ArrangePreset } = {}): ArrangePlanResult {
  const drawn = drawnForLayout(doc, doc.flows.find((flow) => flow.id === ask.preset?.primaryFlow));
  const result = withRouteMemo(() => arrangeWithin(drawn, ask));
  if (result.kind !== 'plan' || drawn === doc) return result;
  const options: ArrangePlan['options'] = {};
  for (const direction of ['right', 'down'] as const) {
    const view = result.plan.options[direction];
    if (view) options[direction] = laidOut(doc, drawn, view);
  }
  return { ...result, plan: { ...result.plan, options } };
}

function arrangeWithin(doc: DraftDocument, ask: { selection?: readonly string[]; preset?: ArrangePreset }): ArrangePlanResult {
  const scoped = ask.selection !== undefined;
  const preset = ask.preset ?? {};
  // Held shapes stay exactly where they are: the rest is arranged as a selection is, set back down
  // clear of what did not move. With nothing held this is the whole-room arrangement it always was.
  const fixed = fixedIds(doc.nodes);
  const around = fixed.size > 0;
  const moving = around ? (ask.selection ?? doc.nodes.map((node) => node.id)).filter((id) => !fixed.has(id)) : ask.selection;
  if (around && moving!.length === 0) return { kind: 'unchanged' };
  const reads = readingDirectionOf(doc);
  const ctx = measureContext();
  const bounded = withBudget({ work: ARRANGE_WORK_UNITS, backstopMs: LAYOUT_BACKSTOP_MS }, (): ArrangePlanResult => {
    // The same defaults the agent's `{op:"arrange"}` resolves to when it names nothing, both ways
    // round for the whole room. A selection keeps the view's direction: it has to read the way the
    // rest of the view still does.
    const layout = {
      direction: (preset.direction ?? reads) as PlanDirection,
      // A direction asked for is kept: the engine may not turn it on its side.
      ...(preset.direction ? { directionChosen: true } : {}),
      spacing: preset.spacing ?? ('comfortable' as const),
      ...(preset.spacing ? { spacingChosen: true } : {}),
      // A flow gone since it was offered is simply not followed.
      ...(preset.primaryFlow && doc.flows.some((flow) => flow.id === preset.primaryFlow) ? { primaryFlow: preset.primaryFlow } : {}),
      allowDegraded: false,
      normalizePeerSizes: false,
    };
    const arranged = arrangeView(
      doc,
      scoped
        ? { scope: { nodes: [...moving!] }, keepOutsideFixed: true, connectors: 'tidy', move: true, advise: false, layout: { ...layout, direction: reads, directionChosen: true } }
        : around
          ? { scope: { nodes: [...moving!] }, keepOutsideFixed: true, connectors: 'tidy', move: true, advise: false, layout: { ...layout, directionChosen: true } }
          : { connectors: 'tidy', move: true, advise: false, ...(preset.direction ? {} : { bothDirections: true }), layout },
      ctx,
      new Problems(),
      '/arrange',
    );
    if (!arranged) return { kind: 'no-room' };
    // What reads badly now, and what of it each arrangement fixes (`agent/proportion.ts`).
    const found = proportionFindings(doc, ctx);
    const options: ArrangePlan['options'] = {};
    const fixes: ArrangePlan['fixes'] = {};
    for (const each of [arranged, arranged.alternative]) {
      if (!each || each.touched.size === 0 || sameLayout(each.view, doc)) continue;
      const direction = each.direction ?? reads;
      let view = each.view;
      let after = proportionFindings(view, ctx);
      // Comfortable spacing that leaves the whole room too small to read on a screen: the same
      // arrangement set tighter, kept when that draws it clearly larger. Within the one budget, and
      // never over a spacing the skill asked for. The same arrangement exactly (its tie rule, trunks
      // and peers), not the whole search again at a tighter start: that judged every roomier spacing
      // a second time, and following a flow down the Microservices starter spent the budget on it.
      if (!scoped && !around && !preset.spacing && after.some((finding) => finding.kind === 'sparse') && !pastDeadline()) {
        const tighter = arrangeView(
          doc,
          { connectors: 'tidy', move: true, advise: false, exactly: true, layout: { ...(each.layout ?? layout), direction, directionChosen: true, spacing: 'compact' } },
          ctx,
          new Problems(),
          '/arrange',
        );
        if (tighter && tighter.touched.size > 0) {
          const tightened = proportionFindings(tighter.view, ctx);
          // Judged as a fix of the roomier one: larger on screen, and nothing else made worse.
          const gained = resolvedBy(after, tightened).some((finding) => finding.kind === 'sparse');
          const lost = resolvedBy(tightened, after).length > 0;
          if (gained && !lost) {
            view = tighter.view;
            after = tightened;
          }
        }
      }
      options[direction] = view;
      fixes[direction] = fixesOf(resolvedBy(found, after));
    }
    const suggested = arranged.direction ?? reads;
    // Already arranged the suggested way: nothing to show, even if the other way would differ —
    // offering only a turn the layout recommends against isn't a cleanup.
    if (!options[suggested]) return { kind: 'unchanged' };
    return {
      kind: 'plan',
      plan: {
        options, direction: suggested, suggested, current: reads, scoped, fixes, partial: false,
        alternativeSkipped: Boolean(arranged.alternativeSkipped), used: 0, crossings: { before: 0, after: {} },
        ...(layout.primaryFlow ? { followed: layout.primaryFlow } : {}),
        ...(around ? { held: heldCount(doc.nodes) } : {}),
      },
    };
  });
  const result = bounded.value;
  if (result.kind !== 'plan') return result;
  const after: ArrangePlan['crossings']['after'] = {};
  for (const direction of ['right', 'down'] as const) {
    const view = result.plan.options[direction];
    if (view) after[direction] = legibilityOf(view.nodes, view.edges).crossings;
  }
  const crossings = { before: legibilityOf(doc.nodes, doc.edges).crossings, after };
  return { kind: 'plan', plan: { ...result.plan, partial: bounded.partial, used: bounded.used, crossings, ...timedOutOf(bounded) } };
}

/** `timedOut`, on a result the clock's backstop stopped, and nothing on any other. */
const timedOutOf = (bounded: { timedOut: boolean }) => (bounded.timedOut ? { timedOut: true as const } : {});

/**
 * Works out what Tidy up would do to `doc`, or to the neighbourhood of `scope` (shape ids), and
 * applies none of it.
 */
export function planTidy(doc: DraftDocument, scope?: readonly string[]): TidyPlanResult {
  const drawn = drawnForLayout(doc);
  const result = withRouteMemo(() => tidyWithin(drawn, scope));
  return result.kind === 'plan' && drawn !== doc ? { ...result, plan: { ...result.plan, view: laidOut(doc, drawn, result.plan.view) } } : result;
}

function tidyWithin(doc: DraftDocument, scope: readonly string[] | undefined): TidyPlanResult {
  const edges = visibleEdges(doc.edges).length;
  // Held shapes are never nudged: the cleanup is scoped to everything else.
  const fixed = fixedIds(doc.nodes);
  const movable = fixed.size > 0 ? new Set((scope ?? doc.nodes.map((node) => node.id)).filter((id) => !fixed.has(id))) : scope ? new Set(scope) : undefined;
  const held = fixed.size > 0 ? { held: heldCount(doc.nodes) } : {};
  const bounded = withBudget({ work: tidyBudget(edges), backstopMs: LAYOUT_BACKSTOP_MS }, () =>
    tidyView(doc, movable, measureContext()),
  );
  const tidied = bounded.value;
  if (tidied.view === doc) {
    const reads = scope || bounded.partial ? [] : fixesOf(proportionFindings(doc, measureContext()));
    return {
      kind: 'unchanged',
      partial: bounded.partial,
      reads,
      used: bounded.used,
      captionsLeft: tidied.captionsLeft.length,
      captionsUnchecked: tidied.captionsUnchecked.length,
      ...timedOutOf(bounded),
    };
  }
  return {
    kind: 'plan',
    plan: {
      view: tidied.view,
      moved: tidied.moved.length,
      reattached: tidied.reattached.length,
      captions: tidied.captions.length,
      captionLines: tidied.captionLines.length,
      captionShapes: tidied.captionShapes.length,
      captionsLeft: tidied.captionsLeft.length,
      captionsUnchecked: tidied.captionsUnchecked.length,
      scoped: Boolean(scope),
      partial: bounded.partial,
      used: bounded.used,
      ...held,
      ...timedOutOf(bounded),
    },
  };
}

/** Whether two arrangements put every shape and every connector's ends in the same place. */
function sameLayout(a: DraftDocument, b: DraftDocument): boolean {
  if (a.nodes.length !== b.nodes.length || a.edges.length !== b.edges.length) return false;
  const nodes = new Map(b.nodes.map((n) => [n.id, n]));
  const edges = new Map(b.edges.map((e) => [e.id, e]));
  const anchor = (x?: DraftDocument['edges'][number]['sourceAnchor']) => (x ? `${x.side}:${x.offset}` : '');
  return a.nodes.every((n) => {
    const o = nodes.get(n.id);
    return o && o.x === n.x && o.y === n.y && o.width === n.width && o.height === n.height && o.parentId === n.parentId;
  }) && a.edges.every((e) => {
    const o = edges.get(e.id);
    return o && anchor(o.sourceAnchor) === anchor(e.sourceAnchor) && anchor(o.targetAnchor) === anchor(e.targetAnchor) && o.routeMode === e.routeMode && o.waypoints === e.waypoints && o.captionAt === e.captionAt;
  });
}
