/**
 * `create_diagram`, from a checked request to the text of a new `.draftcanvas` file.
 *
 * Nothing is written here — the desktop shell writes the file, under the id it minted for the
 * request — so a request that fails anywhere in this module leaves nothing behind.
 */

import { createDocument } from '../document/factory';
import type { DraftDocument, DraftEdge, DraftNode } from '../document/types';
import { levelAdvisories } from '../depth/c4';
import { walkGraphs } from '../depth/tree';
import { deserializeDocument, serializeDocument } from '../export/project';
import { AgentError } from './errors';
import { readCreate, type CreateSpec, type LayoutSpec, type RoomSpec } from './input';
import { hasPeerCalls, WRAP_FAN } from '../layout/layered';
import { captionSizer, measureContext, placeRoom, type PlacedRoom } from './place';
import { silent, type Report } from './progress';
import {
  asDrawn,
  boundaryHeaderRows,
  checkFit,
  checkQuality,
  crossingLimit,
  denseCrossings,
  isBetterCandidate,
  isCleanCandidate,
  isStructural,
  problemDetails,
  renderedBoundsOf,
  settleCosmetic,
  smallestFontPresent,
  weightOf,
  type FitReport,
  type QualityIssue,
  type QualityReport,
} from './quality';
import { CAPTION_BACKSTOP_MS, comparingArrangements, pastDeadline, relaxLayoutAnchors, repairAnchors, withBudget, withDeadline } from './route';
import { repairCaptions } from './captions';
import { visibleEdges } from '../document/compensation';
import { buildFromStarter, starterKeptIds, type AgentStarter } from './starter';
import { legibilityCost, legibilityOf, type Legibility } from './legibility';
import { proportionAdvice, proportionFindings, proportionReceipt, type ProportionFinding } from './proportion';
import type { DescribeContext } from '../nodes/describe';
import { reviewFile } from './review';
import { adviceFor, captionAdvice, recoveryFor, RETRY_NOTE, shapeOfSpec } from './advice';
import { routingPlan } from '../edges/bundles';
import { withRouteMemo } from '../edges/edgeRoutes';
import { technologyWritten } from '../nodes/technology';

export interface Composed {
  text: string;
  title: string;
  receipt: Record<string, unknown>;
}

/** Spacing tried in turn when a layout isn't readable: the request's own, then roomier. */
const REPAIR_LADDER: LayoutSpec['spacing'][] = ['comfortable', 'spacious'];

export interface ComposeOptions {
  /** A `performance.now()` time to stop repairing by (see `withDeadline`). */
  deadline?: number;
  /** Told each stage, and each whole candidate arrangement as it is judged (see `progress.ts`). */
  report?: Report;
  /** The gallery starter the request names, resolved by the page from its downloaded gallery. */
  starter?: AgentStarter;
}

export function compose(raw: unknown, diagramId: string, options: ComposeOptions = {}): Composed {
  const deadline = options.deadline ?? Number.POSITIVE_INFINITY;
  // Every candidate arrangement and every repair of one draws the whole view again: a route already
  // worked out in this run is kept for it (see `applyUpdate`).
  return withRouteMemo(() => withDeadline(deadline, () => composeWithin(raw, diagramId, options.report ?? silent, options.starter)));
}

/** Whether a view has a shape whose technology is written on it (`technologyWritten`). */
function writesTechnology(room: RoomSpec): boolean {
  return room.nodes.some((node) => technologyWritten({ type: node.shape.type, technology: node.technology, text: node.label }));
}

function composeWithin(raw: unknown, diagramId: string, report: Report, starter?: AgentStarter): Composed {
  report('preparing');
  const spec = readCreate(raw, starter);
  const ctx = measureContext();
  // A brand-new diagram has nothing manual to preserve, so peer sizing defaults on unless the
  // request explicitly turned it off.
  const layout0: LayoutSpec = { ...spec.layout, normalizePeerSizes: spec.layout.normalizePeerSizes ?? true };
  // Plan each drill-down once, independently of the root's repair attempts. Otherwise a clean
  // overview can hide an inside view whose inherited flow id does not even exist in that room.
  report('arranging');
  const rooms = new Map<RoomSpec, PlacedRoom>();
  /** The views laid out without a line for each written technology (`chooseArrangement`), by path. */
  const lean: string[][] = [];
  planInsideViews(spec, layout0, ctx, rooms, [], lean);
  const { candidate, repaired, outOfTime, lean: leanTop } = chooseArrangement(spec, layout0, ctx,
    (layout, sizing) => spec.starter ? buildFromStarter(spec, layout, sizing, rooms, starter) : placeRoom(spec, layout, sizing, undefined, rooms), report, true, !!spec.starter);
  if (leanTop) lean.push([]);
  const { layout: used } = candidate;
  // Release provisional layout pins for the same or a measurably simpler readable picture, so
  // generated diagrams follow moved shapes. A starter's pins are authored; kept.
  const relaxed = spec.starter ? candidate.placed : relaxPlaced(spec, candidate.placed, ctx);
  // Words next: a caption that sits on other words, a shape or a boundary's header is moved along its
  // own line (or a shape at its end nudged) before anything is judged. A starter's drawing is its own.
  const explicit = explicitIds(spec);
  const worded = spec.starter ? { placed: relaxed, moved: 0 } : repairPlacedCaptions(relaxed, ctx, explicit);
  const placed = worded.placed;
  // Judged as the canvas will draw it (`asDrawn`): the repairs above re-anchored connectors in place.
  const found = qualityOfEveryRoom(asDrawnRoom(placed), ctx, explicit);
  const legibility = legibilityOf(placed.nodes, placed.edges, aboutOf(spec));
  // Every inside view measured as the top one is: a container view one level down that crosses itself
  // is as much the agent's to fix as the top, and without its numbers it could only find out by
  // rendering each view and looking.
  const insides = insideLegibility(spec, placed, ctx);
  // Crossings past what a view of its size can be read through are refused like any other problem
  // with what is drawn (`denseCrossings`): they only ranked candidates, and a 92-crossing view passed.
  const dense = [
    denseCrossings(legibility, visibleEdges(placed.edges).length),
    ...insides.map(({ path, legibility: l }) => {
      const issue = denseCrossings(l, visibleEdges(roomAt(placed, path)?.edges ?? []).length);
      return issue && { ...issue, view: path, message: `inside ${path.join(' ▸ ')}: ${issue.message}` };
    }),
  ].filter((issue): issue is QualityIssue => Boolean(issue));
  // What is left of the words once they were repaired is said, not refused: nothing drawn is wrong.
  const judged = settleCosmetic({ errors: [...found.errors, ...dense], warnings: found.warnings });
  const fit = used.viewport ? checkFit(renderedBoundsOf(placed.nodes, placed.edges, ctx), smallestFontPresent(placed.nodes, placed.edges), used.viewport) : undefined;
  // A starter's own drawing was laid out by hand and passed the gallery's check: this one, written for
  // what an agent arranges, is held only to what the request added or changed.
  const kept = spec.starter && starter ? starterKeptIds(starter, spec.starter.prefix, placed.nodes) : undefined;
  const issues = kept ? judged.errors.filter((issue) => !issue.ids.every((id) => kept.has(id))) : judged.errors;
  report('finishing', { nodes: placed.nodes, edges: placed.edges, flows: placed.flows });
  // Only Draft Canvas's own importers take a degraded layout (`LayoutSpec.allowDegraded`): an agent
  // can't ask for one, since it was used to save what nobody could read.
  if (issues.length > 0 && !spec.layout.allowDegraded) {
    const why = outOfTime || pastDeadline() ? ' (it ran out of time before every repair could be tried)' : '';
    throw new AgentError('LAYOUT_FAILED', `The arranged diagram still has ${issues.length} problem(s) with what is drawn after ${repaired} repair attempt(s)${why}: ${issues[0]!.message}`, {
      hint: `Nothing was created. ${RETRY_NOTE}`,
      details: { problems: problemDetails(issues, 10), ...(issues.length > 10 ? { moreProblems: issues.length - 10 } : {}), recovery: recoveryFor(issues, (view) => { const room = roomSpecAt(spec, view); return room && shapeOfSpec(room); }) },
    });
  }
  if (fit && !fit.readable && !spec.layout.allowDegraded) {
    throw new AgentError('LAYOUT_FAILED', `The arranged diagram's smallest text would render at about ${fit.effectiveFontPx.toFixed(1)}px in a ${used.viewport![0]}×${used.viewport![1]} frame — too small to read.`, {
      hint: 'Shorten labels/descriptions, move detail into inside views, or use a larger viewport.',
      details: { fit },
    });
  }

  const document = assemble(spec, placed, diagramId);
  // Names, captions, boundaries and spacing that read badly although every line is clean.
  const proportion = proportionFindings(placed, ctx);
  // What the request itself could change for a clearer diagram comes first: it is the advice the agent
  // can act on in this same turn (see `advice.ts`). An inside view's advice says which view it is about.
  const advice = [
    ...(spec.starter ? [] : adviceFor(spec, legibility, used.primaryFlow)),
    // Judged against the inside view's own main path, which it was laid out around: advice to name one
    // when it already leads the view sent agents looking for a primaryFlow they had already given.
    ...(spec.starter ? [] : insides.flatMap(({ path, room, legibility: l }) => adviceFor(room, l, mainFlowOf(room)?.id).map((a) => `Inside ${path.join(' ▸ ')}: ${a}`))),
    // A small overview is reported (`legibility.smallOverview`) but not advised here: a new diagram
    // was just laid out, and `fit` already speaks for a request that named its viewport.
    ...(spec.starter ? [] : proportionAdvice(proportion, undefined, false)),
    ...(spec.starter ? [] : insides.flatMap(({ path, proportion: p }) => proportionAdvice(p, undefined, false).map((a) => `Inside ${path.join(' ▸ ')}: ${a}`))),
    ...levelAdvisories(document.nodes, document.level),
    ...placed.advisories,
    ...captionAdvice(judged.warnings.filter((issue) => issue.kind === 'label-over-node' || issue.kind === 'label-collision' || issue.kind === 'label-crossed')),
    // Said, since the names an agent sent are not all on the picture it gets back.
    ...(lean.length
      ? [`${lean.length > 1 ? 'Some views are' : lean[0]!.length ? `The view inside ${lean[0]!.join(' ▸ ')} is` : 'This view is'} too dense to write each technology's name under its shape, so ${lean.length > 1 ? 'they show' : 'it shows'} them as marks only${lean.length > 1 ? ` (${lean.map((path) => (path.length ? path.join(' ▸ ') : 'the top view')).join('; ')})` : ''}. Fewer elements in a view (move detail into an inside view) leaves room for them.`]
      : []),
  ];
  const text = gate(document);
  const counts = countAll(document);
  // What a pattern drawn here is missing, from the diagram's own semantics (`review.ts`).
  const review = reviewFile(document);
  return {
    text,
    title: spec.title,
    receipt: {
      created: counts,
      layout: { direction: used.direction, spacing: used.spacing },
      ...(issues.length || (fit && !fit.readable) ? { degraded: true } : {}),
      quality: qualityReceipt('whole-diagram', judged),
      ...(worded.moved ? { captionsMoved: worded.moved } : {}),
      legibility: {
        ...legibilityReceipt(legibility, proportion),
        ...(insides.length ? { views: insides.map(({ path, legibility: l, proportion: p }) => ({ view: path, ...legibilityReceipt(l, p) })) } : {}),
      },
      ...(fit ? { fit } : {}),
      ...advisoriesReceipt(advice, 10),
      ...(review.length ? { review } : {}),
    },
  };
}

/**
 * A block added into a view with nothing in it yet (an element's new inside view, most often) is
 * laid out as a new diagram's room is — around its main path, with the whole repair ladder — not
 * placed once as a part beside what's there: there is nothing there, and the one try was the
 * difference between an agent's add and the same diagram created whole.
 */
export function arrangeFreshRoom(room: RoomSpec, layout: LayoutSpec, ctx: ReturnType<typeof measureContext>): PlacedRoom {
  const primary = mainFlowOf(room);
  const local: LayoutSpec = { ...layout, ...(primary ? { primaryFlow: primary.id } : {}) };
  return chooseArrangement(room, local, ctx, (choice, sizing) => placeRoom(room, choice, sizing), silent, false).candidate.placed;
}

/** An inside view's main path: its first flow that is not a variant and walks a relationship. */
function mainFlowOf(room: RoomSpec) {
  return room.flows.find((flow) => !flow.variantOf && flow.steps.some((step) => step.relationship));
}

/** Each inside view has its own main path; root viewport and flow ids do not describe it. */
function planInsideViews(room: RoomSpec, layout: LayoutSpec, ctx: ReturnType<typeof measureContext>, rooms: Map<RoomSpec, PlacedRoom>, trail: string[] = [], lean: string[][] = []): void {
  for (const node of room.nodes) {
    if (!node.inside) continue;
    const inner = node.inside;
    const { primaryFlow: _outerFlow, viewport: _outerViewport, ...shared } = layout;
    const primary = mainFlowOf(inner);
    const local: LayoutSpec = { ...shared, ...(primary ? { primaryFlow: primary.id } : {}) };
    planInsideViews(inner, local, ctx, rooms, [...trail, node.id], lean);
    const chosen = chooseArrangement(inner, local, ctx, (choice, sizing) => placeRoom(inner, choice, sizing, undefined, rooms), silent, false);
    rooms.set(inner, chosen.candidate.placed);
    if (chosen.lean) lean.push([...trail, node.id]);
  }
}

function chooseArrangement(...asked: Parameters<typeof bestArrangement>): ReturnType<typeof bestArrangement> {
  return comparingArrangements(() => bestArrangement(...asked));
}

function bestArrangement(
  room: RoomSpec,
  layout0: LayoutSpec,
  ctx: ReturnType<typeof measureContext>,
  build: (layout: LayoutSpec, sizing: ReturnType<typeof measureContext>) => PlacedRoom,
  report: Report,
  keepDirection = true,
  starter = false,
): { candidate: Candidate; repaired: number; outOfTime: boolean; lean: boolean } {
  // What shapes are sized in. A technology with no logo of its own is written under its shape, a
  // line deeper for each one, and a view already as dense as can be laid out has no room for a line
  // under every shape: a request that was drawn before would be refused for it. So a view whose
  // first arrangement hides something is laid out without those lines from there on (`leanWords`):
  // the marks still say there is a technology, and the receipt says the names are not written.
  // Decided on the first arrangement alone. Searching every spacing and direction with the lines
  // and then again without them took the densest views twice as long, and in the app spent the
  // whole time allowed on the first search.
  let sizing = ctx;
  // Bounded repair: roomier spacing first; then, only when the caller left the reading direction to
  // us, the other one. A first readable result wins; with none, the least bad one is what a degraded
  // request gets.
  const spacings = [layout0.spacing, ...REPAIR_LADDER.filter((s) => s !== layout0.spacing)];
  // Each arrangement is tried with straight connectors first (see `LayoutInput.ties`), and balanced
  // only if that can't be made readable.
  const attempts: LayoutSpec[] = spacings.map((spacing) => ({ ...layout0, spacing }));
  if (!layout0.directionChosen) {
    const other = layout0.direction === 'right' ? 'down' : 'right';
    attempts.push(...REPAIR_LADDER.map((spacing) => ({ ...layout0, direction: other, spacing }) as LayoutSpec));
  }
  attempts.push(...attempts.map((layout) => ({ ...layout, ties: 'balance' as const })));
  // The best candidate so far is kept, so running out of attempts (or time) never trades a readable
  // arrangement for a worse last one; among unreadable ones, the one that hides the least wins. A
  // candidate with fewer errors always outranks one with more, however many jogs either has —
  // `isBetterReport` decides that, not a summed score (see its doc comment).
  let best: Candidate | undefined;
  let outOfTime = false;
  let tried = 0;
  const triedDirections = new Set<LayoutSpec['direction']>();
  const about = aboutOf(room);
  const explicit = explicitIds(room);
  const judge = (layout: LayoutSpec): Candidate => {
    tried += 1;
    triedDirections.add(layout.direction);
    report(tried === 1 ? 'arranging' : 'repairing');
    const candidate = build(layout, sizing);
    // Complete — every shape placed, every connector anchored — so a preview can show it as it is.
    // (Once repairing, it stays "repairing": the stage says where the request is, not each step.)
    report(tried === 1 ? 'routing' : 'repairing', { nodes: candidate.nodes, edges: candidate.edges, flows: candidate.flows });
    const found = qualityOfEveryRoom(candidate, ctx, explicit);
    // Only measured against a viewport the request actually gave — otherwise this candidate always
    // "fits", so a request with no `layout.viewport` compares and stops exactly as it always has.
    const fit = layout.viewport ? checkFit(renderedBoundsOf(candidate.nodes, candidate.edges, ctx), smallestFontPresent(candidate.nodes, candidate.edges), layout.viewport) : undefined;
    return { placed: candidate, found, fit, layout, legibility: legibilityOf(candidate.nodes, candidate.edges, about) };
  };
  const seen: Candidate[] = [];
  const keep = (candidate: Candidate) => {
    seen.push(candidate);
    if (!best || isBetterArrangement(candidate, best, keepDirection ? layout0.direction : undefined)) best = candidate;
  };
  for (const layout of attempts) {
    // Another attempt only while there is time for it; the first always runs.
    if (best && pastDeadline()) {
      outOfTime = true;
      break;
    }
    let candidate = judge(layout);
    if (tried === 1 && !starter && candidate.found.errors.length > 0 && writesTechnology(room)) {
      sizing = { ...ctx, leanWords: true };
      candidate = judge(layout);
    }
    keep(candidate);
    // A shared trunk for labelled connectors can lose — three branches' captions no longer fitting
    // their gap — so the same arrangement without one is judged beside it, and the better kept.
    const alone = keepDirection && hasLabelledTrunk(candidate.placed) && !pastDeadline() ? judge({ ...layout, fans: 'unlabelled' }) : undefined;
    if (alone) keep(alone);
    // A trunk on a side other connectors use too can lose the same way: judged against the
    // arrangement that keeps labelled trunks to sides of their own.
    const unshared = keepDirection && hasSharedSideTrunk(candidate.placed) && !pastDeadline() ? judge({ ...layout, fans: 'unshared' }) : undefined;
    if (unshared) keep(unshared);
    if ([candidate, alone, unshared].some((c) => c && isCleanCandidate({ report: c.found, fit: c.fit }))) break;
  }
  // Readable is not the same as legible: a clean arrangement can still send connectors the width of
  // the canvas. When the reading direction was left to us and a clean result came early, the other
  // direction is laid out too, and kept only when it reads clearly better (`isBetterArrangement`).
  if (best && !layout0.directionChosen && !starter && !pastDeadline() && !triedDirections.has(layout0.direction === 'right' ? 'down' : 'right')) {
    const found = best as Candidate;
    const other = attempts.find((a) => a.direction !== found.layout.direction && a.spacing === found.layout.spacing && a.ties === found.layout.ties);
    if (other) keep(judge(other));
  }
  // A crowded drill-down can have several siblings. Compare its unbundled alternative once, on
  // the best layout, rather than doubling every attempt before the overview can even be planned.
  if (best && !keepDirection && hasLabelledTrunk(best.placed) && !pastDeadline()) {
    const found = best as Candidate;
    keep(judge({ ...found.layout, fans: 'unlabelled' }));
    if (hasSharedSideTrunk(found.placed) && !pastDeadline()) keep(judge({ ...found.layout, fans: 'unshared' }));
  }
  // Peers that call each other (an API's components, one of which asks another) read as one row
  // with a short hop between them, or as a staircase whose every step drags the caller's other
  // connectors across the diagram — which one depends on the rest, so both are judged.
  // Judged afresh, trunks and all: the trunks that lost in the other arrangement may win in this one.
  // A row is kept only where it adds no crossing: it is there to stop the staircase's long lines, and
  // a cheaper-looking one that crosses more trades the reader's main question for a shorter total.
  if (best && hasPeerCalls(best.placed.edges) && !pastDeadline()) {
    const staircase = best as Candidate;
    const { fans: _fans, ...found } = staircase.layout;
    const keepRow = (row: Candidate) => {
      if (row.legibility.crossings <= staircase.legibility.crossings) keep(row);
    };
    const row = judge({ ...found, peers: 'layer' });
    keepRow(row);
    if (hasLabelledTrunk(row.placed) && !pastDeadline()) keepRow(judge({ ...found, peers: 'layer', fans: 'unlabelled' }));
    if (hasSharedSideTrunk(row.placed) && !pastDeadline()) keepRow(judge({ ...found, peers: 'layer', fans: 'unshared' }));
  }
  // Words cut short or left out. A connector's label is drawn on its line, and a line shorter than
  // its words shows them with an ellipsis, or not at all. It hides nothing the gate counts (the
  // connector is there, and says what it is on hover), so an arrangement that cut a caption was as
  // good as one that did not, and the receipt's advice was to arrange again, which laid out the
  // same thing. The same arrangement a spacing roomier, and without a shared trunk where it has one,
  // is judged beside it: kept where it shows more of the words, hides nothing more and crosses
  // nothing more.
  if (best && !starter && !pastDeadline()) {
    const cut = (c: Candidate) => proportionFindings(c.placed, ctx).filter((finding) => finding.kind === 'hidden-caption').length;
    const chosen = best as Candidate;
    const before = cut(chosen);
    if (before > 0) {
      const errorsOnly = (c: Candidate) => ({ report: { errors: c.found.errors, warnings: [] }, fit: c.fit });
      const roomier = chosen.layout.spacing === 'compact' ? ('comfortable' as const) : chosen.layout.spacing === 'comfortable' ? ('spacious' as const) : undefined;
      const { fans: _fans, ...plain } = chosen.layout;
      const layouts: LayoutSpec[] = [
        ...(roomier ? [{ ...chosen.layout, spacing: roomier }] : []),
        ...(hasLabelledTrunk(chosen.placed) ? [{ ...plain, fans: 'unlabelled' as const }] : []),
      ];
      for (const layout of layouts) {
        if (pastDeadline()) break;
        const shown = judge(layout);
        if (cut(shown) >= before || isBetterCandidate(errorsOnly(chosen), errorsOnly(shown)) || shown.legibility.crossings > chosen.legibility.crossings) continue;
        best = shown;
        break;
      }
    }
  }
  // A hub that calls many shapes which call nothing: all of them in one file make a strip down a
  // view taller than a screen. The same arrangement with the fan staggered in two files is judged
  // beside it, and kept where it hides nothing more, crosses nothing more and fits a screen
  // clearly better. Only a view big enough for its proportions to matter (`fitsBetterWrapped`).
  if (best && !starter && hasLongFan(room) && !pastDeadline()) {
    const single = best as Candidate;
    const errorsOnly = (c: Candidate) => ({ report: { errors: c.found.errors, warnings: [] }, fit: c.fit });
    const worth = (wrapped: Candidate) =>
      !isBetterCandidate(errorsOnly(single), errorsOnly(wrapped)) &&
      wrapped.legibility.crossings <= single.legibility.crossings &&
      fitsBetterWrapped(extentOf(wrapped.placed.nodes), extentOf(single.placed.nodes), single.layout.viewport);
    // With the trunk the single file had, then without one: a trunk's spine runs down the first
    // line of the fan, and the connectors to the second line have to get past it.
    const { fans: _fans, ...found } = single.layout;
    for (const layout of [{ ...single.layout, wrap: true }, { ...found, wrap: true, fans: 'unlabelled' as const }, { ...found, wrap: true }]) {
      if (pastDeadline()) break;
      const wrapped = judge(layout);
      if (!worth(wrapped)) continue;
      best = wrapped;
      break;
    }
  }
  const repaired = tried - 1;
  if (!best) throw new AgentError('INTERNAL', 'Nothing was laid out.');
  // Choose the reading direction and trunk layout before polishing individual connectors. Otherwise
  // a locally cheaper crossing fix can make a less coherent arrangement win the layout comparison.
  if (!starter && !pastDeadline()) {
    const explicitRoutes = new Set(room.relationships.filter((r) => r.route).map((r) => r.id));
    const polish = (from: Candidate): Candidate => {
      const edges = from.placed.edges.map((e) => ({ ...e }));
      repairAnchors(edges.filter((e) => !explicitRoutes.has(e.id)), from.placed.nodes, captionSizer(from.placed.nodes, ctx), edges, true);
      const placed = { ...from.placed, edges };
      return {
        ...from,
        placed,
        found: qualityOfEveryRoom(placed, ctx, explicit),
        legibility: legibilityOf(placed.nodes, edges, about),
        fit: from.layout.viewport ? checkFit(renderedBoundsOf(placed.nodes, edges, ctx), smallestFontPresent(placed.nodes, edges), from.layout.viewport) : undefined,
      };
    };
    const chosen = best as Candidate;
    const polished = polish(chosen);
    if (isBetterArrangement(polished, chosen, keepDirection ? layout0.direction : undefined)) best = polished;
    // A view that crosses itself more than it can be read through, or that still draws one connector on
    // top of another, is refused whole, however clean the rest of it is, and polishing one arrangement
    // can stall where another comes undone. So where it is a near thing, the next best ones are
    // polished too and the first that reads is taken.
    if (isRefused(best) && tangledBy(best) <= NEARLY_READS) {
      const others = seen.filter((candidate) => candidate !== chosen).sort((a, b) => (isBetterArrangement(a, b) ? -1 : isBetterArrangement(b, a) ? 1 : 0));
      for (const other of others.slice(0, POLISHED_INSTEAD)) {
        if (pastDeadline()) break;
        const instead = polish(other);
        if (isRefused(instead)) continue;
        best = instead;
        break;
      }
    }
  }
  return { candidate: best, repaired, outOfTime, lean: sizing !== ctx };
}

/**
 * Advisories that say the same of several things, said once with every id: five connectors each told
 * that "deliversTo" is not offered from a stream took half the list, and the advice after them went
 * unsaid. Each keeps the place of the first that said it.
 */
function said(advisories: readonly string[]): string[] {
  const ids = new Map<string, string[]>();
  for (const advisory of advisories) {
    const [, id, rest] = /^([A-Za-z][\w.-]*): ([^]*)$/.exec(advisory) ?? [];
    const key = rest ?? advisory;
    ids.set(key, [...(ids.get(key) ?? []), ...(id ? [id] : [])]);
  }
  return [...ids].map(([rest, named]) => (named.length ? `${named.join(', ')}: ${rest}` : rest));
}

/**
 * Advisories as a receipt carries them: the first `cap`, and — when there were more — how many were
 * left out, as `advisoriesDropped`. A list cut to five that said nothing about the rest read as "that
 * is all"; an agent that applied them and asked again would never know why new ones kept appearing.
 */
export function advisoriesReceipt(all: readonly string[], cap: number): { advisories?: string[]; advisoriesDropped?: number } {
  const advisories = said(all);
  if (!advisories.length) return {};
  return {
    advisories: advisories.slice(0, cap),
    ...(advisories.length > cap ? { advisoriesDropped: advisories.length - cap } : {}),
  };
}

/** The shape every tool's receipt reports quality diagnostics in: capped lists plus true totals, so
 *  a caller can tell "10 of 14" from "all 10" — and a `'touched'` scope never reads as "the whole
 *  diagram is clean" when only part of it was actually checked. */
export function qualityReceipt(scope: 'whole-diagram' | 'touched', report: QualityReport) {
  const cap = 10;
  return {
    scope,
    errors: report.errors.length,
    // Only when true: "false" on every receipt said nothing the counts did not.
    ...(report.errors.length > cap ? { errorsTruncated: true } : {}),
    ...(report.errors.length ? { problems: report.errors.slice(0, cap).map((i) => ({ kind: i.kind, ids: i.ids, message: i.message })) } : {}),
    warnings: report.warnings.length,
    ...(report.warnings.length > cap ? { warningsTruncated: true } : {}),
    ...(report.warnings.length ? { warningProblems: report.warnings.slice(0, cap).map((i) => ({ kind: i.kind, ids: i.ids, message: i.message })) } : {}),
  };
}

interface Candidate {
  placed: PlacedRoom;
  found: QualityReport;
  fit?: FitReport;
  layout: LayoutSpec;
  legibility: Legibility;
}

/** An arrangement's crossings against what a view its size may have: over 1, it is refused for them
 *  alone (`denseCrossings`). */
const tangledBy = (candidate: Candidate): number => candidate.legibility.crossings / crossingLimit(visibleEdges(candidate.placed.edges).length);
/** Whether a polished arrangement would be refused as it is: for its crossings, or for something hidden
 *  in this view. (Words that crowd are said, not refused, and a view inside is laid out on its own.) */
const isRefused = (candidate: Candidate): boolean => tangledBy(candidate) > 1 || candidate.found.errors.some((issue) => isStructural(issue) && !issue.view?.length);
/** How far over the crossings may be for other arrangements to be worth polishing, and how many of them. */
const NEARLY_READS = 1.4;
const POLISHED_INSTEAD = 3;

/** The other reading direction wins only when it costs at most this fraction of the default one… */
const CLEARLY_BETTER = 0.8;
/** …and saves at least this much outright (about one crossing and a detour). */
const MIN_GAIN = 25;
/** A skewed connector, weighed against legibility: about one crossing. */
export const JOG_COST = 10;

/** Whether an arrangement in the other reading direction, costing `other` (`legibilityCost` plus
 *  jogs), reads clearly enough better than the preferred direction's `same` to be worth the flip —
 *  a diagram never turns over a few pixels of connector. One that also `uncrosses` (has fewer
 *  crossings) needs only the ratio: a crossing gone is what a reader sees, however short the gain.
 *  Shared with `arrange`. */
export function clearlyBetterDirection(other: number, same: number, uncrosses = false): boolean {
  return other < same * CLEARLY_BETTER && (uncrosses || same - other > MIN_GAIN);
}

/** A laptop screen's canvas, what a diagram is judged against when no viewport is given. */
const SCREEN: readonly [number, number] = [1440, 900];
/** Proportion counts only for a diagram this big against the view (its larger share of either side):
 *  a small one is shown at full size whichever way it reads, and two shapes read across, not down. */
const FILL_MATTERS = 0.75;
/** The other reading direction wins on proportion alone only when it fills that much more of the view… */
const FILL_GAIN = 1.3;
/** …the preferred one leaves at least this much of it empty — a diagram that already fits
 *  comfortably isn't turned over to fill a little more… */
const FILL_ENOUGH = 0.7;
/** …and turned, it fills at least this much: a chain is a strip either way, and reads along. */
const FILL_TURNED = 0.5;

/** What `fitsClearlyBetter` weighs: a diagram's extent and how it reads. */
export interface Proportioned {
  width: number;
  height: number;
  /** `legibilityCost` plus jogs, as `clearlyBetterDirection` takes it. */
  cost: number;
  crossings: number;
  /** The view it will be shown in, `[width, height]` (`LayoutSpec.viewport`). */
  viewport?: readonly [number, number];
}

/** How much of a view a diagram fills when fitted to it: 1 when their proportions match. */
export function fillOf(width: number, height: number, viewport?: readonly [number, number]): number {
  const [w, h] = viewOf(viewport);
  const aspect = w / h;
  const ratio = width / Math.max(1, height);
  return ratio < aspect ? ratio / aspect : aspect / ratio;
}

function viewOf(viewport?: readonly [number, number]): readonly [number, number] {
  return viewport && viewport[0] > 0 && viewport[1] > 0 ? viewport : SCREEN;
}

/**
 * Whether the other reading direction is worth it for its proportions: a diagram five layers deep
 * reading down is a tall strip on a wide screen, fitted small with most of the view empty, where
 * reading across it fills the view. Only with no more crossings and no clearly worse legibility —
 * proportion never buys a line that is harder to follow.
 */
export function fitsClearlyBetter(other: Proportioned, same: Proportioned): boolean {
  const otherFill = fillOf(other.width, other.height, other.viewport);
  const sameFill = fillOf(same.width, same.height, same.viewport);
  const [w, h] = viewOf(same.viewport);
  if (Math.max(same.width / w, same.height / h) < FILL_MATTERS) return false;
  if (sameFill < FILL_ENOUGH && otherFill >= Math.max(FILL_TURNED, sameFill * FILL_GAIN) && other.crossings <= same.crossings && other.cost <= same.cost + MIN_GAIN) return true;
  // Or both at once, each by less. A view that reads a third better the other way and fits the
  // screen better too was kept as it was when it missed each test alone by a little: 19 saved where
  // 25 were asked, 0.58 of the view filled where 0.64 was. Two near misses the same way are one
  // clear answer, so half the outright gain is enough from a direction that also fits better.
  return sameFill < FILL_ENOUGH && otherFill > sameFill && other.crossings <= same.crossings && other.cost < same.cost * CLEARLY_BETTER && same.cost - other.cost > MIN_GAIN / 2;
}

/** Whether a request has a fan long enough to stagger (`LayoutInput.wrap`): `WRAP_FAN` or more
 *  shapes that one shape calls, each called by nothing else and calling nothing. Read from the
 *  request alone, so it costs nothing to ask before another arrangement is laid out. */
function hasLongFan(room: RoomSpec): boolean {
  const calls = new Map<string, string[]>();
  const calledBy = new Map<string, Set<string>>();
  for (const r of room.relationships) {
    if (r.from === r.to) continue;
    calls.set(r.from, [...(calls.get(r.from) ?? []), r.to]);
    calledBy.set(r.to, (calledBy.get(r.to) ?? new Set()).add(r.from));
  }
  return [...calls.values()].some((targets) => new Set(targets.filter((id) => !calls.has(id) && calledBy.get(id)?.size === 1)).size >= WRAP_FAN);
}

/** A staggered fan has to fill this much more of the view than the single file to be worth its longer lines. */
const WRAP_GAIN = 1.2;

/** Whether the arrangement with its fan staggered fits the view clearly better than the one without:
 *  of a view big enough for that to matter, as `fitsClearlyBetter` has it. */
function fitsBetterWrapped(wrapped: { width: number; height: number }, single: { width: number; height: number }, viewport?: readonly [number, number]): boolean {
  const [w, h] = viewOf(viewport);
  if (Math.max(single.width / w, single.height / h) < FILL_MATTERS) return false;
  return fillOf(wrapped.width, wrapped.height, viewport) >= fillOf(single.width, single.height, viewport) * WRAP_GAIN;
}

/**
 * Whether `a` should be kept over `b`. Hidden content and fit decide first, exactly as
 * `isBetterCandidate` has them; only between equally readable arrangements does legibility (with
 * skewed connectors counted in) decide — and a change of reading direction from the default has to be
 * clearly better, so a diagram never flips over a few pixels of connector.
 */
function isBetterArrangement(a: Candidate, b: Candidate, preferred?: LayoutSpec['direction']): boolean {
  const errorsOnly = (c: Candidate) => ({ report: { errors: c.found.errors, warnings: [] }, fit: c.fit });
  if (isBetterCandidate(errorsOnly(a), errorsOnly(b))) return true;
  if (isBetterCandidate(errorsOnly(b), errorsOnly(a))) return false;
  const cost = (c: Candidate) => legibilityCost(c.legibility) + c.found.warnings.length * JOG_COST;
  const [ca, cb] = [cost(a), cost(b)];
  if (preferred === undefined || a.layout.direction === b.layout.direction) return ca < cb;
  const proportioned = (c: Candidate, cost: number): Proportioned => ({ ...extentOf(c.placed.nodes), cost, crossings: c.legibility.crossings, viewport: c.layout.viewport });
  return a.layout.direction === preferred
    ? !clearlyBetterDirection(cb, ca, b.legibility.crossings < a.legibility.crossings) && !fitsClearlyBetter(proportioned(b, cb), proportioned(a, ca))
    : clearlyBetterDirection(ca, cb, a.legibility.crossings < b.legibility.crossings) || fitsClearlyBetter(proportioned(a, ca), proportioned(b, cb));
}

function extentOf(all: readonly DraftNode[]): { width: number; height: number } {
  // A sequence stands below the architecture whichever way that reads: it says nothing about which
  // direction fits a screen better.
  const nodes = all.filter((n) => n.type !== 'sequence');
  if (!nodes.length) return { width: 1, height: 1 };
  const left = Math.min(...nodes.map((n) => n.x));
  const top = Math.min(...nodes.map((n) => n.y));
  return { width: Math.max(1, Math.max(...nodes.map((n) => n.x + n.width)) - left), height: Math.max(1, Math.max(...nodes.map((n) => n.y + n.height)) - top) };
}

/** Whether any labelled connector shares a Smart Routing trunk here (see `assignAnchors`'s labelled fan). */
export function hasLabelledTrunk(room: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] }): boolean {
  const plan = routingPlan(room.nodes, room.edges, 'transient');
  return room.edges.some((e) => e.label && plan.spineFor(e.id));
}

/** Whether a labelled trunk leaves (or reaches) a shape by a side other connectors there use too. */
export function hasSharedSideTrunk(room: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] }): boolean {
  const plan = routingPlan(room.nodes, room.edges, 'transient');
  const sideAt = (edge: DraftEdge, node: string) => (edge.source === node ? edge.sourceAnchor?.side : edge.target === node ? edge.targetAnchor?.side : undefined);
  return room.edges.some((edge) => {
    const spine = edge.label ? plan.spineFor(edge.id) : undefined;
    if (!spine) return false;
    const hub = spine.hub === 'source' ? edge.source : edge.target;
    return room.edges.some((other) => other.id !== edge.id && plan.spineFor(other.id)?.id !== spine.id && sideAt(other, hub) === spine.hubSide);
  });
}

/** The ends a request placed itself (`route.from` / `route.to`): pins it asked for, never relaxed. */
function requestedEnds(room: RoomSpec): Set<string> {
  const out = new Set<string>();
  for (const r of room.relationships) {
    if (r.route?.from && r.route.from !== 'auto') out.add(`${r.id}:source`);
    if (r.route?.to && r.route.to !== 'auto') out.add(`${r.id}:target`);
  }
  return out;
}

/** A placed room, and every inside view in it, with `relaxLayoutAnchors` applied to the connectors
 *  the request drew. Which ends stayed pinned is not in the receipt: it was two thirds of some, and
 *  nothing an agent could act on. A read with "geometry" has each connector's pins. */
function relaxPlaced(room: RoomSpec, placed: PlacedRoom, ctx: ReturnType<typeof measureContext>): PlacedRoom {
  const visit = (spec: RoomSpec, nodes: readonly DraftNode[], edges: readonly DraftEdge[]): { nodes: DraftNode[]; edges: DraftEdge[] } => {
    const done = relaxLayoutAnchors(new Set(edges.map((e) => e.id)), nodes, edges, requestedEnds(spec), { polish: true, caption: captionSizer(nodes, ctx) });
    const next = nodes.map((node) => {
      const inner = node.inside && spec.nodes.find((n) => n.id === node.id)?.inside;
      if (!node.inside || !inner) return node;
      const inside = visit(inner, node.inside.nodes, node.inside.edges);
      return { ...node, inside: { ...node.inside, nodes: inside.nodes, edges: inside.edges } };
    });
    return { nodes: next, edges: done.edges };
  };
  const { nodes, edges } = visit(room, placed.nodes, placed.edges);
  return { ...placed, nodes, edges };
}

/** What a receipt says about legibility: the counts, and which connectors or notes to look at. */
export function legibilityReceipt(l: Legibility, proportion: readonly ProportionFinding[] = []) {
  return {
    // Whether the view explains itself, beyond clean lines (`proportion.ts`): by id, only when found.
    ...proportionReceipt(proportion),
    crossings: l.crossings,
    // Which ones, so an agent can see what crosses instead of re-arranging until the count moves.
    ...(l.crossed.length ? { crossed: l.crossed.slice(0, 8) } : {}),
    ...(l.detours.length ? { detours: l.detours.slice(0, 10) } : {}),
    ...(l.throughBoundaries.length ? { throughBoundaries: l.throughBoundaries.slice(0, 10) } : {}),
    ...(l.farNotes.length ? { farNotes: l.farNotes.slice(0, 10) } : {}),
    // Lines that couldn't be drawn clear, and sides too crowded to give each end its own point.
    ...(l.unresolved.length ? { unresolved: l.unresolved.slice(0, 10) } : {}),
    ...(l.crowded.length ? { crowded: l.crowded.slice(0, 10) } : {}),
    fill: l.fill,
  };
}

/** Which note is about which element, for one room: a note's subject isn't stored, only used to place it. */
function aboutOf(room: RoomSpec): Map<string, string> {
  return new Map(room.notes.flatMap((n) => (n.near ? [[n.id, n.near] as const] : [])));
}

/** The legibility of every inside view, depth first, by the element ids leading down to it. */
function insideLegibility(spec: RoomSpec, placed: PlacedRoom, ctx: DescribeContext): { path: string[]; room: RoomSpec; legibility: Legibility; proportion: ProportionFinding[] }[] {
  const out: { path: string[]; room: RoomSpec; legibility: Legibility; proportion: ProportionFinding[] }[] = [];
  const visit = (room: RoomSpec, nodes: readonly DraftNode[], path: string[]) => {
    for (const node of nodes) {
      const inner = node.inside && room.nodes.find((n) => n.id === node.id)?.inside;
      if (!node.inside || !inner) continue;
      const here = [...path, node.id];
      out.push({ path: here, room: inner, legibility: legibilityOf(node.inside.nodes, node.inside.edges, aboutOf(inner)), proportion: proportionFindings(node.inside, ctx) });
      visit(inner, node.inside.nodes, here);
    }
  };
  visit(spec, placed.nodes, []);
  return out;
}

/** Every id the request placed or routed itself, in every room — ids are unique file-wide. */
function explicitIds(room: RoomSpec): Set<string> {
  const out = new Set<string>();
  const visit = (r: RoomSpec) => {
    for (const node of r.nodes) {
      if (node.place) out.add(node.id);
      if (node.inside) visit(node.inside);
    }
    for (const edge of r.relationships) if (edge.route) out.add(edge.id);
  };
  visit(room);
  return out;
}

/** `room` with every connector, in every inside view too, a new object (`asDrawn`). */
function asDrawnRoom(room: PlacedRoom): PlacedRoom {
  const nodesOf = (nodes: PlacedRoom['nodes']): PlacedRoom['nodes'] => nodes.map((node) => (
    node.inside ? { ...node, inside: { ...node.inside, nodes: nodesOf(node.inside.nodes), edges: asDrawn(node.inside.edges) } } : node
  ));
  return { ...room, nodes: nodesOf(room.nodes), edges: asDrawn(room.edges) };
}

function qualityOfEveryRoom(room: PlacedRoom, ctx: ReturnType<typeof measureContext>, explicit?: ReadonlySet<string>): QualityReport {
  const errors: QualityIssue[] = [];
  const warnings: QualityIssue[] = [];
  const visit = (nodes: PlacedRoom['nodes'], edges: PlacedRoom['edges'], path: string[]) => {
    const found = checkQuality(nodes, edges, ctx, undefined, explicit);
    // The view a problem is in, by path, and said in its message: a refusal's recovery names the view.
    const tag = (i: QualityIssue) => (path.length ? { ...i, view: path, message: `inside ${path[path.length - 1]}: ${i.message}` } : i);
    errors.push(...found.errors.map(tag));
    warnings.push(...found.warnings.map(tag));
    for (const node of nodes) {
      if (!node.inside) continue;
      visit(node.inside.nodes, node.inside.edges, [...path, node.id]);
    }
  };
  visit(room.nodes, room.edges, []);
  return { errors, warnings };
}

/** The placed room at `path` (element ids leading down to it). */
function roomAt(room: PlacedRoom, path: readonly string[]): { nodes: PlacedRoom['nodes']; edges: PlacedRoom['edges'] } | undefined {
  let at: { nodes: PlacedRoom['nodes']; edges: PlacedRoom['edges'] } | undefined = room;
  for (const id of path) at = at?.nodes.find((n) => n.id === id)?.inside;
  return at;
}

/** The requested room at `path`. */
function roomSpecAt(spec: RoomSpec, path: readonly string[]): RoomSpec | undefined {
  let at: RoomSpec | undefined = spec;
  for (const id of path) at = at?.nodes.find((n) => n.id === id)?.inside;
  return at;
}

/** Work the caption repair of a new diagram may spend, a little more for more connectors: a budget,
 *  not a clock (`withBudget`), so the same request puts the same words in the same places anywhere. */
const CAPTION_WORK = 4_000;
const CAPTION_WORK_PER_CONNECTOR = 60;
const CAPTION_WORK_MAX = 12_000;

/**
 * Every view of a new diagram with its crowded words repaired (`repairCaptions`, Tidy up's own): words
 * moved along their line, a line re-attached, a shape the request did not place nudged. A view whose
 * repair would leave more wrong with what is drawn than it found is kept as it was. Only `captionAt`,
 * anchors and positions change — never a label, a connector or a boundary.
 */
function repairPlacedCaptions(placed: PlacedRoom, ctx: ReturnType<typeof measureContext>, explicit: ReadonlySet<string>): { placed: PlacedRoom; moved: number } {
  let moved = 0;
  let connectors = 0;
  walkPlaced(placed.nodes, placed.edges, (_nodes, edges) => {
    connectors += edges.length;
  });
  const structural = (nodes: readonly DraftNode[], edges: readonly DraftEdge[]) => weightOf(checkQuality(nodes, asDrawn(edges), ctx, undefined, explicit).errors.filter(isStructural));
  const visit = (nodes: PlacedRoom['nodes'], edges: PlacedRoom['edges']): { nodes: PlacedRoom['nodes']; edges: PlacedRoom['edges'] } => {
    const inner = nodes.map((node) => (node.inside ? { ...node, inside: { ...node.inside, ...visit(node.inside.nodes, node.inside.edges) } } : node));
    if (!edges.length) return { nodes: inner, edges };
    const shell: DraftDocument = { ...createDocument(''), nodes: inner, edges };
    const movable = new Set(inner.filter((n) => !explicit.has(n.id)).map((n) => n.id));
    const repair = repairCaptions(shell, movable, { titles: boundaryHeaderRows(inner, ctx) });
    if (repair.view === shell || structural(repair.view.nodes, repair.view.edges) > structural(inner, edges)) return { nodes: inner, edges };
    moved += repair.captions.length + repair.reattached.length;
    return { nodes: repair.view.nodes, edges: repair.view.edges };
  };
  const work = Math.min(CAPTION_WORK_MAX, CAPTION_WORK + CAPTION_WORK_PER_CONNECTOR * connectors);
  const { nodes, edges } = withBudget({ work, backstopMs: CAPTION_BACKSTOP_MS }, () => visit(placed.nodes, placed.edges)).value;
  return { placed: { ...placed, nodes, edges }, moved };
}

function walkPlaced(nodes: PlacedRoom['nodes'], edges: PlacedRoom['edges'], visit: (nodes: PlacedRoom['nodes'], edges: PlacedRoom['edges']) => void): void {
  visit(nodes, edges);
  for (const node of nodes) if (node.inside) walkPlaced(node.inside.nodes, node.inside.edges, visit);
}

function assemble(spec: CreateSpec, placed: PlacedRoom, diagramId: string): DraftDocument {
  const base = createDocument(spec.title);
  const document: DraftDocument = {
    ...base,
    metadata: { ...base.metadata, id: diagramId },
    nodes: placed.nodes,
    edges: placed.edges,
    flows: placed.flows,
    ...(spec.level ? { level: spec.level } : {}),
  };
  return document;
}

export function countAll(document: DraftDocument) {
  let elements = 0;
  let groups = 0;
  let notes = 0;
  let sequences = 0;
  let attachments = 0;
  let relationships = 0;
  let flows = 0;
  let views = 0;
  walkGraphs(document, (graph, path) => {
    if (path.length > 0) views += 1;
    for (const node of graph.nodes) {
      attachments += node.attachments?.length ?? 0;
      if (node.type === 'group') groups += 1;
      else if (node.type === 'note' || node.type === 'text' || node.type === 'code') notes += 1;
      else if (node.type === 'sequence') sequences += 1;
      else elements += 1;
    }
    relationships += graph.edges.length;
    for (const edge of graph.edges) attachments += edge.attachments?.length ?? 0;
    flows += graph.flows.length;
  });
  // Notes attached to elements and connectors are not graph nodes; report them separately so a
  // successful create never looks as if it dropped all the notes the agent asked for.
  return { elements, relationships, groups, flows, notes, ...(sequences ? { sequences } : {}), ...(attachments ? { attachments } : {}), insideViews: views };
}

/**
 * The last check before anything leaves: the document must survive being saved and opened again
 * exactly as it is. The importer repairs rather than rejects, so a document it would have to repair
 * is one this module built wrong — refused here, instead of being "fixed" silently on the next open.
 */
export function gate(document: DraftDocument): string {
  const text = serializeDocument(document);
  const parsed = deserializeDocument(text);
  if (!parsed.ok) throw new AgentError('INTERNAL', 'The composed diagram did not read back.');
  if (parsed.repairs.length > 0) {
    throw new AgentError('INTERNAL', 'The composed diagram would be altered on its next open.', { details: { repairs: parsed.repairs.slice(0, 5) } });
  }
  return text;
}

/**
 * `gate` for a change to the diagram open in the editor, which commits a document rather than
 * writing text: refused for what the change would have its next open repair. The open document is
 * the person's, and a repair it would get already is not the change's doing. Without this the open
 * diagram took what a create or a closed file's update is refused for, and the next open repaired it.
 */
export function gateChange(before: DraftDocument, after: DraftDocument): void {
  const repairsOf = (document: DraftDocument): string[] => {
    const parsed = deserializeDocument(serializeDocument(document));
    return parsed.ok ? parsed.repairs : ['It would not read back.'];
  };
  const now = repairsOf(after);
  if (now.length === 0) return;
  // A repair is told apart by its words without their numbers and plurals, and weighed by its first
  // number: "Left out 1 shape" is less of what "Left out 2 shapes" was, which a change that made it
  // smaller was refused for when the two were compared word for word.
  const kindOf = (repair: string) => repair.replace(/\d+/g, '#').replace(/\b(\w{3,}?)s\b/g, '$1');
  const tally = (repairs: readonly string[]) => {
    const counts = new Map<string, number>();
    for (const repair of repairs) counts.set(kindOf(repair), (counts.get(kindOf(repair)) ?? 0) + Number(/\d+/.exec(repair)?.[0] ?? 1));
    return counts;
  };
  const was = tally(repairsOf(before));
  const is = tally(now);
  const added = now.filter((repair) => is.get(kindOf(repair))! > (was.get(kindOf(repair)) ?? 0));
  if (added.length > 0) throw new AgentError('INTERNAL', 'The changed diagram would be altered on its next open. Nothing changed.', { details: { repairs: added.slice(0, 5) } });
}
