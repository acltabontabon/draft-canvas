/**
 * The heavy half of an agent request — arranging a new diagram, or working out an edit and checking
 * it reads — as one plain function of plain data, so it can run on a worker thread (`worker.ts`) or,
 * where a worker can't measure text, on the page (`offThread.ts` decides). Nothing here touches the
 * editor: the result is data the page then commits, or doesn't.
 */

import { viewOf, type DepthPath } from '../depth/tree';
import { asSeen } from '../document/folding';
import type { DraftDocument } from '../document/types';
import { compose, type Composed } from './compile';
import { applyUpdate, type PatchResult } from './patch';
import { trustEvidence } from './input';
import { prepareProposal, type PreparedProposal } from './proposal';
import { silent, type Report } from './progress';
import { fixedIds } from '../document/held';
import { elsewhereFix, problemDetails, smallestArrange, type QualityIssue, type QualityReport } from './quality';
import { planArrange, planTidy, type ArrangePlanResult, type ArrangePreset, type TidyPlanResult } from './layoutPlan';
import { pastDeadline, withDeadline } from './route';
import { legibilityOf, type Legibility } from './legibility';
import { arrangeAsked, changeWarnings, recoveryFor, routingAdvice, shapeOfView, type ArrangeAsked, type Recovery } from './advice';
import { readingDirectionOf } from './arrange';
import { disturbedBy, updateMetrics } from './metrics';
import { measureContext } from './place';
import { proportionAdvice, proportionFindings, type ProportionFinding } from './proportion';
import type { AgentStarter } from './starter';

export type Job =
  | { kind: 'compose'; raw: unknown; diagramId: string; starter?: AgentStarter }
  | {
      kind: 'update';
      file: DraftDocument;
      path: DepthPath;
      ops: unknown;
      layout: unknown;
      scope?: unknown;
      /**
       * The ops are a request `projectDiscovery` made, sent here by the code that made it: its
       * references may say which connected source they were read from. A job is copied on its way
       * to the worker, so this says again what the copy cannot (`trustEvidence`). Set only where a
       * projection is applied; a job built from a tool's arguments never carries it, and nothing
       * in those arguments can put it here.
       */
      projected?: true;
    }
  | { kind: 'proposal'; file: DraftDocument; path: DepthPath; ops: unknown; layout: unknown; scope?: unknown }
  /** The editor's Arrange: `doc` is the room on screen (see `layoutPlan.ts`), bounded by work, not by `deadline`. */
  | { kind: 'arrange'; doc: DraftDocument; selection?: string[]; preset?: ArrangePreset }
  /** The editor's Tidy up. */
  | { kind: 'tidy'; doc: DraftDocument; scope?: string[] };

export type JobResult =
  | { kind: 'compose'; composed: Composed }
  | {
      kind: 'update';
      file: DraftDocument;
      /** The ops changed nothing (the file came back as it went in). */
      unchanged: boolean;
      counts: PatchResult['counts'];
      advisories: string[];
      /** Readability problems the edit would leave, among what it touched. */
      problems: string[];
      /** The same problems for a refusal to list (`problemDetails`), and what to change (`recoveryFor`). */
      refusal?: { problems: ReturnType<typeof problemDetails>; recovery: Recovery[] };
      /** When there are problems, or what was added fits badly (`changeWarnings`): the smallest op
       *  that would make room (an `arrange` over a scope). */
      suggestedOp?: Record<string, unknown>;
      /** When no arrange could clear them: something locked, or too many connectors for one view. */
      noArrange?: true;
      /** When every problem is in another view, which no op of this request reaches: what to do instead. */
      elsewhere?: string;
      /** When there are problems and the request arranged: what its arrange held fixed (`constrainedHint`). */
      arranged?: ArrangeAsked;
      /** Errors and warnings among what the request touched — see `PatchResult['quality']`. */
      quality: QualityReport;
      /** How the edited view reads as a whole (see `legibility.ts`) — absent when nothing changed. */
      legibility?: Legibility;
      /** What reads badly in the edited view although its lines are clean (see `proportion.ts`). */
      proportion?: ProportionFinding[];
      /** Where an add opened a gap for a step put into a path (`PatchResult['madeRoom']`). */
      madeRoom?: PatchResult['madeRoom'];
    }
  | { kind: 'proposal'; prepared: PreparedProposal }
  | { kind: 'arrange'; result: ArrangePlanResult }
  | { kind: 'tidy'; result: TidyPlanResult };

/**
 * Runs `job`, repairing layouts until `deadline` (a `performance.now()` time), telling `report` where
 * it is (see `progress.ts`). Throws `AgentError`.
 */
export function runJob(job: Job, deadline: number, report: Report = silent): JobResult {
  // The editor's layout previews are bounded by a work budget of their own (`layoutPlan.ts`), the same
  // on any machine; `deadline` is the agent's time limit, which would make their result depend on speed.
  if (job.kind === 'arrange') return { kind: 'arrange', result: planArrange(job.doc, { ...(job.selection ? { selection: job.selection } : {}), ...(job.preset ? { preset: job.preset } : {}) }) };
  if (job.kind === 'tidy') return { kind: 'tidy', result: planTidy(job.doc, job.scope) };
  if (job.kind === 'compose') return { kind: 'compose', composed: compose(job.raw, job.diagramId, { deadline, report, ...(job.starter ? { starter: job.starter } : {}) }) };
  if (job.kind === 'proposal') {
    return withDeadline(deadline, () => {
      report('preparing');
      return { kind: 'proposal', prepared: prepareProposal(job.file, job.path, job.ops, job.layout, job.scope) };
    });
  }
  return withDeadline(deadline, () => {
    report('preparing');
    // What is read from a source is set down beside what is drawn and never moves it: no room is made.
    const layout = job.projected === true ? { ...(job.layout && typeof job.layout === 'object' ? job.layout : {}), makeRoom: false } : job.layout;
    const result = applyUpdate(job.file, job.path, job.projected === true && Array.isArray(job.ops) ? trustEvidence(job.ops) : job.ops, layout, job.scope);
    const view = viewOf(result.file, job.path);
    // The edited view whole, as it would be committed: what the preview shows while it is checked.
    if (view && result.file !== job.file) report('routing', { nodes: view.nodes, edges: view.edges, flows: view.flows });
    const issues = result.quality.errors;
    // An arrange added to this request lays out this view only: one for a problem elsewhere is no help.
    const here = issues.filter((issue) => !issue.view);
    // Measured on what there is to see: a collapsed boundary is one shape, whatever it holds.
    const drawn = view && asSeen(view);
    const legibility = drawn && result.file !== job.file ? legibilityOf(drawn.nodes, drawn.edges) : undefined;
    // Where the edit left what it added, against the view as it was: a new shape set down far from
    // its own, or on the wrong side of it, is readable and so was never an error, and never said.
    const earlier = legibility ? viewOf(job.file, job.path) : undefined;
    const before = earlier && asSeen(earlier);
    const reads = before ? readingDirectionOf(before) : undefined;
    const wasEdges = new Set(before?.edges.map((edge) => edge.id));
    const strained = drawn && before && reads && legibility
      ? changeWarnings(updateMetrics(before, drawn, reads), disturbedBy(legibilityOf(before.nodes, before.edges), legibility, wasEdges), drawn, reads)
      : [];
    // An arrange for what does not fit, or failing that for what fits badly: the same op either way.
    // Not for what an arrange can't change: a locked shape keeps its size and a locked boundary what it
    // holds, and a view with too many connectors for one picture has as many however it is laid out.
    const fixed = view ? fixedIds(view.nodes) : new Set<string>();
    const locked = (issue: QualityIssue) => (issue.kind === 'clipped-text' ? fixed.has(issue.ids[0]!) : issue.kind === 'outside-group' && fixed.has(issue.ids[1]!));
    const arrangeable = here.filter((issue) => issue.kind !== 'dense-crossings' && !locked(issue));
    const suggestedOp = view && here.length ? (arrangeable.length ? smallestArrange(view, arrangeable) : undefined) : view && strained.length && !issues.length ? smallestArrange(view, strained) : undefined;
    const proportion = drawn && legibility ? proportionFindings(drawn, measureContext()) : undefined;
    // Advised only about what the edit touched, and about a small overview only when the edit is what
    // made it small: the view as it was is measured for that one question.
    const was = proportion?.some((finding) => finding.kind === 'sparse') ? before : undefined;
    const wasSparse = Boolean(was && proportionFindings(was, measureContext()).some((finding) => finding.kind === 'sparse'));
    const edgeOf = new Map((view?.edges ?? []).map((edge) => [edge.id, edge]));
    const mine = (id: string) => {
      const edge = edgeOf.get(id);
      return result.touched.has(id) || Boolean(edge && (result.touched.has(edge.source) || result.touched.has(edge.target)));
    };
    // One op tried on the diagram as this change leaves it: whether its lines then read better.
    const helps = (op: Record<string, unknown>): boolean => {
      if (issues.length || pastDeadline()) return false;
      try {
        const tried = viewOf(applyUpdate(result.file, job.path, [op], undefined).file, job.path);
        const seen = tried && asSeen(tried);
        const after = seen && legibilityOf(seen.nodes, seen.edges);
        return Boolean(after && legibility && after.crossings + after.detours.length + after.unresolved.length < legibility.crossings + legibility.detours.length + legibility.unresolved.length);
      } catch {
        return false;
      }
    };
    return {
      kind: 'update',
      file: result.file,
      // By what it says, not by identity: an arrange that moved nothing builds a new file all the same,
      // and was written, given a revision and an undo step, and reported as applied.
      unchanged: result.file === job.file || JSON.stringify(result.file) === JSON.stringify(job.file),
      counts: result.counts,
      // How the edit's own connectors could read better comes first: it is the advice to act on now.
      advisories: [...(view && legibility ? routingAdvice(view, legibility, result.touched, helps) : []), ...(proportion ? proportionAdvice(proportion, mine, !wasSparse) : []), ...result.advisories],
      problems: issues.map((issue) => (issue.view || !locked(issue) ? issue.message : `${issue.message.replace(/\.$/, '')} ("${issue.ids[issue.kind === 'clipped-text' ? 0 : 1]}" is position-locked by the person, so it can't grow).`)),
      ...(here.length && !arrangeable.length ? { noArrange: true as const } : {}),
      ...(issues.length
        ? {
            refusal: {
              problems: problemDetails(issues, 10),
              // An issue without a view is in the view this request changes; one with `view: []` is in
              // the top view, which is another view when this request is inside one.
              recovery: recoveryFor(
                issues,
                (at) => {
                  const room = viewOf(result.file, [...at]);
                  return room && shapeOfView(room);
                },
                (found, at) => {
                  const room = viewOf(result.file, [...at]);
                  const able = found.filter((issue) => issue.view || !locked(issue));
                  return room && able.length ? smallestArrange(room, able) : undefined;
                },
                job.path,
              ),
            },
          }
        : {}),
      ...(suggestedOp ? { suggestedOp } : {}),
      ...(issues.length && !here.length ? { elsewhere: elsewhereFix(issues) } : {}),
      ...(issues.length && arrangeAsked(job.ops) ? { arranged: { ...arrangeAsked(job.ops)!, ...(suggestedOp ? { suggestedOp } : {}) } } : {}),
      quality: strained.length ? { errors: result.quality.errors, warnings: [...result.quality.warnings, ...strained] } : result.quality,
      ...(legibility ? { legibility } : {}),
      ...(proportion ? { proportion } : {}),
      ...(result.madeRoom ? { madeRoom: result.madeRoom } : {}),
    };
  });
}
