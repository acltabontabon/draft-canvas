/**
 * `update_diagram`: a bounded batch of explicit changes to one view, turned into one recipe over the
 * whole file — committed by the editor as a single undo step, or not at all.
 *
 * The contract, in short:
 * - A field left out keeps its value; `null` clears it (description, technology, colour, group…).
 * - New elements are placed without moving anything already there (`preserve`, the default): laid out
 *   as a block of their own, then set beside the existing element they connect to most. A boundary
 *   that gains an element grows to hold it; if growing would run into a shape that isn't its own, the
 *   request is refused (`LAYOUT_CONSTRAINED`) rather than moving what someone arranged.
 * - `remove` of an element takes its connectors and its place in flows with it (the editor's own
 *   rule); a boundary with contents is refused unless `cascade: true`, which removes them too.
 * - Every id a request names is resolved in the view being edited; existing ids — the editor's own
 *   `n_…` ones included — are addressed as they are.
 */

import { classIn, withClass } from '../document/classifications';
import { copiesData, handsMessages } from '../document/standing';
import { DELIVERY_GUARANTEES, REPLICATION_MODES } from '../document/types';
import { callersOf, canStandIn, planStandIn, refused as standInRefused, standInChoices, type StandInRequest } from '../resilience/plan';
import {
  addOpenPoint,
  addOpenPointReply,
  createOpenPoint,
  createReply,
  findOpenPoint,
  removeOpenPoint,
  reopenOpenPoint,
  resolveOpenPoint,
  setOpenPointContext,
  setOpenPointKind,
  setOpenPointResolution,
} from '../document/openPoints';
import { OPEN_POINT_KINDS } from '../document/types';
import { capabilityFor, categoryOf, holdsTheOther, inferRelationship, isEligibleForReinference, isSyncPairing, resolveTransparentCategory } from '../document/connectorSemantics';
import { withoutJoin } from '../document/evidence';
import { normalizeCaptionAt } from '../document/captionAt';
import { createAttachment } from '../document/factory';
import { deleteFlow, setFlowVariantOf } from '../document/flow';
import {
  attachToEdge,
  attachToNode,
  descendantsOf,
  moveNodes,
  rectsOverlap,
  detachFromEdge,
  detachFromNode,
  fitsGroupDepth,
  hasAttachmentRoom,
  removeAttachment,
  removeEdgeAttachment,
  removeElements,
  removeParticipantEdges,
  updateAttachment,
  updateEdge,
  updateEdgeAttachment,
  updateNode,
} from '../document/operations';
import { reinferIfEligible } from '../document/reinfer';
import { technologyKindPatch } from '../document/technologyKind';
import { freeOriginFor } from '../document/geometry';
import { isFolded, shownNodes } from '../document/folding';
import { fixedIds, keepHeld } from '../document/held';
import { syncLinks } from '../document/sequenceLinks';
import { messagesOf, sequenceOf } from '../document/sequenceModel';
import { editMessageAttachments } from '../document/sequenceOps';
import { fitSequenceNode, fitSequences } from '../nodes/sequenceFit';
import { aliasesOf } from '../sequence/native/shared';
import { addWhereDrawn, cardOver, drawnOf, layDrawn, putInCard, setCollapsed, settleCards } from './collapsed';
import { keepUnwritten, linked, readSequenceSource, sequenceNode, unsupportedAdvice } from './sequences';
import { sameValue } from '../collab/equal';
import { classOfField } from '../document/fieldClasses';
import { DEFAULTS, LIMITS } from '../document/limits';
import type { Accent, AttachableType, Attachment, DraftDocument, DraftEdge, DraftFlow, DraftFlowStep, DraftInside, DraftNode, DraftSequence } from '../document/types';
import { ACCENTS, CODE_LANGUAGES, CONNECTOR_KINDS, EDGE_SEMANTICS, STEP_SHOWS } from '../document/types';
import { canCreateInside, embed, hasInside, roomsOf, samePath, totals, viewOf, walkGraphs, type DepthPath, type Graph } from '../depth/tree';
import { effectiveLevel, inheritedLevel } from '../depth/level';
import { assignAnchors } from '../layout/anchors';
import { naturalCodeSize, naturalTextSize } from '../nodes/describe';
import { AgentError, Problems } from './errors';
import {
  AGENT_LIMITS,
  boundaryDepths,
  extrasOf,
  readDeliveryAttempts,
  readClusterCount,
  readLink,
  readReplicas,
  readLinks,
  readOwner,
  readStanding,
  readStepDown,
  readFailureDomain,
  readProposed,
  readEvidence,
  evidenceTrusted,
  EVIDENCE_ORIGIN_DROPPED,
  readHighlight,
  readLabelStyle,
  readLayout,
  readOpenPoints,
  readResponse,
  readRoom,
  NEW_ID,
  Reader,
  readClassifications,
  type LayoutSpec,
  type Lightable,
  type RoomContext,
  type RoomSpec,
} from './input';
import { anchorRectOf, attachNote, captionSizer, connectorFor, edgeLabelSize, flowFromSpec, gapForWords, levelWithRow, lineOf, measureContext, noteNode, placeBlock, placeRoom, settleDown, sizeToFit, spacingOf, type PlacedRoom } from './place';
import { CAPTION_BACKSTOP_MS, pastDeadline, relaxLayoutAnchors, repairAnchors, withBudget } from './route';
import { arrangeView, fitGroups, placeBeside, placeInGroup, readArrange, readingDirectionOf, scopeOf } from './arrange';
import { makeRoom } from '../document/makeRoom';
import { legibilityOf, type Legibility } from './legibility';
import { disturbedBy, updateMetrics, usualLength } from './metrics';
import { arrangeFreshRoom } from './compile';
import { withRouteMemo } from '../edges/edgeRoutes';
import { asDrawn, boundaryHeaderRows, checkQuality, denseCrossings, isBetterReport, isClean, isStructural, newProblems, settleCosmetic, weightOf, type QualityIssue, type QualityReport } from './quality';
import { repairCaptions } from './captions';
import { visibleEdges } from '../document/compensation';
import { moveInside, moveOutside } from './restructure';
import { newFindings, REVIEW_LIMIT, reviewView } from './review';
import { technologyAdvice } from './advice';
import { OP_FIELDS, SET_FIELDS, suggestedField } from './fields';
import { settleSame } from '../appearances/groups';
import { settleJunctionLabels } from '../junctions/groups';
import { isRecord } from '../lib/isRecord';

import { validateUpdateSet } from './contract';
import { accentForKindChange } from '../document/boundaryKinds';
import { GROUP_KINDS, groupKindOf, LINE_STYLE_NAMES, LINE_STYLES, NOTE_FORM_NAMES, NOTE_KIND_NAMES, resolveType, suggestTypes } from './vocabulary';
import { applyRoutes, readPlace, readRoute, type PlaceSpec, type RouteSpec } from './placement';
import { applyPlaces } from './placeExplicit';
import { dimensionsOf, spelledAs, type ClassSpelling } from '../classifications/names';

/** Every field `set` takes on anything: a name here is a real field, of this target or another. */
const EVERY_SET_FIELD: ReadonlySet<string> = new Set(Object.values(SET_FIELDS).flat());

export interface PatchResult {
  file: DraftDocument;
  /** Ids added or changed — what the quality check judges (with what they touch). */
  touched: Set<string>;
  /** `arranged`: shapes and connectors an `arrange` moved or re-anchored. */
  counts: { added: number; updated: number; removed: number; arranged?: number };
  advisories: string[];
  /** Errors and warnings among `touched` and whatever it touches — a partial check, never the whole
   *  file (see `qualityReceipt`'s `'touched'` scope). */
  quality: QualityReport;
  /** Where an add opened a gap for a step put into a path: what slid, how far and which way. */
  madeRoom?: MadeRoom[];
}

/** One gap an add opened (`addBlock`'s `roomFor`): everything in `moved` slid `delta` along `axis`. */
export interface MadeRoom {
  axis: 'x' | 'y';
  delta: number;
  moved: string[];
}

type Json = Record<string, unknown>;

function forEachGraphId(graph: Graph, visit: (id: string) => void): void {
  for (const node of graph.nodes) {
    visit(node.id);
    for (const item of node.attachments ?? []) visit(item.id);
  }
  for (const edge of graph.edges) {
    visit(edge.id);
    for (const item of edge.attachments ?? []) visit(item.id);
  }
  for (const flow of graph.flows) visit(flow.id);
}

/** Every id in the file, across every room, of every kind — new ids must avoid all of them. */
export function idsInFile(file: DraftDocument): Set<string> {
  const out = new Set<string>();
  walkGraphs(file, (graph) => forEachGraphId(graph, (id) => out.add(id)));
  for (const point of file.openPoints ?? []) out.add(point.id);
  return out;
}

function otherViewsById(file: DraftDocument, path: DepthPath): Map<string, DepthPath> {
  const paths = new Map<string, DepthPath>();
  walkGraphs(file, (graph, inside) => {
    if (!samePath(inside, path)) forEachGraphId(graph, (id) => paths.set(id, inside));
  });
  return paths;
}

/** A captured selection, frozen by id — `read_selection`'s `scope` passed back on a later edit. An
 *  `add` op is always permitted (including a boundary connection into an outside element); any
 *  `update`/`remove`, or a cascading effect of one, that would touch an id outside this is refused. */
export interface Scope {
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
}

function readScope(r: Reader, raw: unknown, at: string, view: DraftDocument): Scope | undefined {
  if (raw === undefined || raw === null) return undefined;
  const obj = r.object(raw, at);
  if (!obj) return undefined;
  const nodeIds = r.array(obj.nodes, `${at}/nodes`, AGENT_LIMITS.scopeIds).filter((id): id is string => typeof id === 'string');
  const edgeIds = r.array(obj.edges, `${at}/edges`, AGENT_LIMITS.scopeIds).filter((id): id is string => typeof id === 'string');
  const knownNodes = new Set(view.nodes.map((n) => n.id));
  const knownEdges = new Set(view.edges.map((e) => e.id));
  const missing = [...nodeIds.filter((id) => !knownNodes.has(id)), ...edgeIds.filter((id) => !knownEdges.has(id))];
  if (missing.length) {
    r.problems.add('SCOPE_TARGET_MISSING', at, `nothing with id ${missing.map((id) => `"${id}"`).join(', ')} in this view — it may have been removed since the selection was captured`);
  }
  return { nodes: new Set(nodeIds), edges: new Set(edgeIds) };
}

function outOfScope(scope: Scope | undefined, ids: readonly string[], within: 'nodes' | 'edges'): string[] {
  if (!scope) return [];
  const allowed = within === 'nodes' ? scope.nodes : scope.edges;
  return ids.filter((id) => !allowed.has(id));
}

function refuseOutOfScope(r: Reader, at: string, offending: readonly string[]) {
  if (!offending.length) return;
  r.problems.add('OUT_OF_SCOPE', at, `${offending.map((id) => `"${id}"`).join(', ')} ${offending.length === 1 ? 'is' : 'are'} outside the captured selection; expand the scope, or make this change without one`);
}

/**
 * A shape or connector that changed only where it is drawn (`classOfField`'s layout: a move, a
 * resize, a reroute). A room inside is compared as a room of its own, and an attachment added
 * beside the ones it had is an add's, which a scope always allows; one changed or taken off is not.
 */
function saysTheSame(before: object, after: object): boolean {
  const a = before as Record<string, unknown>;
  const b = after as Record<string, unknown>;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (key !== 'inside' && key !== 'attachments' && classOfField(key) !== 'layout' && !sameValue(a[key], b[key])) return false;
  }
  const had = (a.attachments ?? []) as Attachment[];
  return sameValue(had, ((b.attachments ?? []) as Attachment[]).filter((attachment) => had.some((old) => old.id === attachment.id)));
}

/**
 * What a scoped request changed that the scope doesn't hold, in any room: a shape or connector that
 * was there and now says something else or is gone, and a flow it changed (no scope holds a flow).
 * Where something is drawn is not what it says: a boundary grown round a shape moved into it, the
 * contents of a moved group and connectors re-anchored to a shape that moved are not counted. A
 * room that is gone went with the shape it was inside, which was in the scope.
 */
function reachedOutside(file: DraftDocument, next: DraftDocument, scope: Scope): { shapes: { id: string; path: DepthPath }[]; flows: string[] } {
  const shapes: { id: string; path: DepthPath }[] = [];
  const flows: string[] = [];
  walkGraphs(file, (graph, path) => {
    const now = viewOf(next, path);
    if (!now || (now.nodes === graph.nodes && now.edges === graph.edges && now.flows === graph.flows)) return;
    const nodes = new Map(now.nodes.map((node) => [node.id, node]));
    const edges = new Map(now.edges.map((edge) => [edge.id, edge]));
    const kept = new Map(now.flows.map((flow) => [flow.id, flow]));
    for (const node of graph.nodes) {
      const after = nodes.get(node.id);
      if (!scope.nodes.has(node.id) && (!after || !saysTheSame(node, after))) shapes.push({ id: node.id, path });
    }
    for (const edge of graph.edges) {
      const after = edges.get(edge.id);
      if (!scope.edges.has(edge.id) && (!after || !saysTheSame(edge, after))) shapes.push({ id: edge.id, path });
    }
    for (const flow of graph.flows) if (!sameValue(flow, kept.get(flow.id))) flows.push(flow.id);
  });
  return { shapes, flows };
}

/** The first of the document's file-wide limits `file` is past, if any. */
function overFileLimits(file: DraftDocument): { what: string; count: number; limit: number } | undefined {
  const used = totals(file);
  if (used.nodes > LIMITS.maxNodes) return { what: 'shapes, boundaries and notes', count: used.nodes, limit: LIMITS.maxNodes };
  if (used.edges > LIMITS.maxEdges) return { what: 'relationships', count: used.edges, limit: LIMITS.maxEdges };
  if (used.flows > LIMITS.maxFlows) return { what: 'flows', count: used.flows, limit: LIMITS.maxFlows };
  return undefined;
}

/**
 * Ops run in order, so an id only a later `add` creates is not there yet for an earlier op. Agents
 * read "no element X in this view" as a typo and retried with the same order; this names the op
 * that adds it. Only the ids an add lists at its own level — what a reference here could mean.
 */
function laterAdd(ops: readonly unknown[]): (problem: { path: string; message: string }) => string | undefined {
  const addedBy = new Map<string, number>();
  ops.forEach((op, i) => {
    if (!op || typeof op !== 'object' || (op as Json).op !== 'add') return;
    for (const field of ['nodes', 'relationships', 'groups', 'flows', 'notes', 'sequences', 'openPoints']) {
      const items = (op as Json)[field];
      if (Array.isArray(items)) for (const item of items) if (item && typeof (item as Json).id === 'string' && !addedBy.has((item as Json).id as string)) addedBy.set((item as Json).id as string, i);
    }
  });
  return ({ path, message }) => {
    const id = /"([^"]+)" in this view$/.exec(message)?.[1];
    const at = Number(/^\/ops\/(\d+)\//.exec(path)?.[1] ?? Number.NaN);
    const by = id === undefined ? undefined : addedBy.get(id);
    return by !== undefined && by > at ? `; /ops/${by} adds it and ops run in order, so put that add before /ops/${at}` : undefined;
  };
}

/** What an agent is told to do about a position lock: it is the person's, and so is undoing it. */
const UNLOCK_ADVICE = 'Only they can unlock it (Unlock position, in ⌘K).';

/**
 * Applies an `update_diagram` request to `file`, in the view at `path`.
 *
 * It keeps the routes it works out for as long as it runs (`withRouteMemo`), as the editor's Arrange
 * and Tidy up do. Repairing a layout tries one anchoring after another and draws every connector of
 * the view for each, almost all of them exactly as the candidate before drew them; without this
 * every one was routed again. Adding an overview of 50 shapes and 63 connectors spent two thirds of
 * its time routing connectors it had already routed, and inside the time an agent's change is
 * given it got through less than half the repairs it now does. Routing is pure in its inputs, so
 * the result is the one it would have been; only how far a deadline lets it get differs.
 */
export function applyUpdate(file: DraftDocument, path: DepthPath, rawOps: unknown, rawLayout: unknown, rawScope: unknown = undefined): PatchResult {
  return withRouteMemo(() => applyUpdateWithin(file, path, rawOps, rawLayout, rawScope));
}

function applyUpdateWithin(file: DraftDocument, path: DepthPath, rawOps: unknown, rawLayout: unknown, rawScope: unknown): PatchResult {
  const problems = new Problems();
  const r = new Reader(problems);
  // Only a list of operations Draft Canvas made itself, from its own reading of a connected source,
  // may say where a reference was read from. Tool input is never such a list.
  r.trustedEvidence = evidenceTrusted(rawOps);
  const ops = r.array(rawOps, '/ops', AGENT_LIMITS.opsPerRequest);
  if (!Array.isArray(rawOps) || ops.length === 0) {
    problems.add('INVALID_INPUT', '/ops', 'is required: a list of changes');
    problems.throwIfAny();
  }
  const layout = readLayout(r, rawLayout, '/layout', new Set());
  problems.throwIfAny();

  const ctx = measureContext();
  const taken = idsInFile(file);
  // What an earlier op of this request removed, by that op: named, cascaded or carried inside.
  const gone = new Map<string, number>();
  // What each flow lost with something removed, said once every op has run: a later op may retell it.
  const shortened = new Map<string, string>();
  // One spelling of each classification for the whole request: what the diagram has, then what it said first.
  const spell = spelledAs(dimensionsOf(file));
  // The file the view is written back into: the original, until a `moveOutside` changes the view
  // around this one too.
  let base = file;
  let view = viewOf(file, path);
  if (!view) throw new AgentError('NOT_FOUND', 'That view no longer exists.');
  const explainOrder = laterAdd(ops);
  let otherViews: Map<string, DepthPath> | undefined;
  const missingTarget = (current: DraftDocument, at: string, id: string): void => {
    const message = `nothing with id "${id}" in this view`;
    // Use the unchanged file for view instructions: a refused batch won't create or move rooms.
    otherViews ??= otherViewsById(file, path);
    const inside = otherViews.get(id);
    const hint = inside
      ? inside.length
        ? `; it is in another view: send this op in a request with view: {inside: ${JSON.stringify(inside)}}`
        : '; it is in the top view: send this op in a request without view'
      : gone.has(id) ? `; it went with what ops/${gone.get(id)} removed`
      : explainOrder({ path: at, message }) ?? (taken.has(id) ? '' : labelHint(current, id));
    problems.add('INVALID_REFERENCE', at, message + hint);
  };
  const scope = readScope(r, rawScope, '/scope', view);
  problems.throwIfAny();
  const touched = new Set<string>();
  // What this request placed or routed by hand: its line and caption problems are reported, not
  // refused (`checkQuality`'s `explicit`).
  const explicit = new Set<string>();
  const counts: PatchResult['counts'] = { added: 0, updated: 0, removed: 0 };
  const advisories: string[] = [];
  const madeRoom: MadeRoom[] = [];
  // One request, one label per new group, whichever of its adds a junction comes in: read per add,
  // a group split over two adds was made reading two ways, which one add is refused for.
  const junctionLabels: NonNullable<RoomContext['junctionLabels']> = new Map();

  ops.forEach((raw, i) => {
    const at = `/ops/${i}`;
    const op = r.object(raw, at);
    if (!op || !view) return;
    const kind = r.oneOf(op.op, `${at}/op`, ['add', 'update', 'remove', 'setLevel', 'arrange', 'moveInside', 'moveOutside', 'standIn'] as const);
    if (!kind) { problems.add('INVALID_INPUT', `${at}/op`, 'is required'); return; }
    r.fields(op, at, OP_FIELDS[kind]!);
    if (!problems.empty) return;
    if (kind === 'moveInside' || kind === 'moveOutside') {
      // A shape the person locked where it is does not leave its view either: its place there is
      // what the lock keeps.
      const locked = (Array.isArray(op.ids) ? op.ids : []).filter((id) => view!.nodes.some((n) => n.id === id && n.held));
      if (locked.length > 0) {
        problems.add('LAYOUT_CONSTRAINED', `${at}/ids`, `${locked.map((id) => `"${id}"`).join(', ')} ${locked.length === 1 ? 'is' : 'are'} position-locked by the person and ${locked.length === 1 ? 'stays' : 'stay'} in this view. ${UNLOCK_ADVICE}`);
        return;
      }
    }
    if (kind === 'moveInside') {
      if (scope) { problems.add('OUT_OF_SCOPE', at, 'Restructuring changes two views; make an explicit unscoped request.'); return; }
      const current = path.length ? embed(base, path, view) : view;
      const moved = moveInside(current, path, op.owner, op.ids);
      view = viewOf(moved, path)!;
      for (const id of op.ids as string[]) touched.add(id);
      touched.add(op.owner as string);
      for (const edge of view.edges) touched.add(edge.id);
      counts.updated += (op.ids as string[]).length + 1;
      return;
    }
    if (kind === 'moveOutside') {
      if (scope) { problems.add('OUT_OF_SCOPE', at, 'Restructuring changes two views; make an explicit unscoped request.'); return; }
      const current = path.length ? embed(base, path, view) : view;
      const moved = moveOutside(current, path, op.ids, ctx, layout.direction);
      // The shapes land in the view around this one, so the whole file carries the change.
      base = moved.file;
      view = viewOf(base, path)!;
      advisories.push(...moved.advisories);
      for (const id of moved.touched) touched.add(id);
      counts.updated += (op.ids as string[]).length;
      return;
    }
    if (kind === 'arrange') {
      let request = readArrange(r, op, at, view, layout);
      if (!request || !problems.empty) return;
      // Shapes the person locked where they are stay there for an agent too, as they do for
      // Arrange in the editor (`layoutPlan.ts`): the rest is arranged around them.
      const fixed = fixedIds(view.nodes);
      if (fixed.size > 0) {
        // Said, as the editor's Arrange bar says it: an arrange that moved nothing for this reason
        // used to come back "unchanged" with no word of why.
        const holding = view.nodes.filter((n) => n.held).map((n) => `"${n.id}"`);
        const names = `${holding.slice(0, 6).join(', ')}${holding.length > 6 ? ` and ${holding.length - 6} more` : ''}`;
        const one = holding.length === 1;
        const still = `Nothing was arranged: ${names} ${one ? 'is' : 'are'} position-locked by the person, which keeps the boundary a locked shape is in, and what a locked boundary holds, where it is. Ask them to unlock ${one ? 'it' : 'them'} (Unlock position, in ⌘K) to arrange ${one ? 'it' : 'them'}.`;
        if (request.scope?.group !== undefined) {
          if (fixed.has(request.scope.group)) {
            advisories.push(still);
            return;
          }
        } else {
          const moving = (request.scope?.nodes ?? view.nodes.map((n) => n.id)).filter((id) => !fixed.has(id));
          if (moving.length === 0) {
            advisories.push(still);
            return;
          }
          if (moving.length < (request.scope?.nodes ?? view.nodes).length) {
            advisories.push(`Arranged around ${names}, which the person position-locked, with what ${one ? 'it keeps' : 'they keep'} where it is; Unlock position, in ⌘K, frees ${one ? 'it' : 'them'}.`);
          }
          request = { ...request, scope: { nodes: moving }, keepOutsideFixed: true, bothDirections: false };
        }
      }
      if (scope) {
        if (!request.scope) {
          problems.add('OUT_OF_SCOPE', `${at}/scope`, 'a selection scope is active on this request; name what to rearrange with scope: {nodes} or {group} instead of the whole view');
          return;
        }
        refuseOutOfScope(r, `${at}/scope`, outOfScope(scope, [...scopeOf(view, request.scope)], 'nodes'));
        if (!problems.empty) return;
      }
      // What is inside a collapsed boundary is not drawn, so there is nothing there to lay out.
      const away = [...(request.scope?.group !== undefined ? [request.scope.group] : []), ...(request.scope?.nodes ?? [])].find((id) => cardOver(view!, id) !== undefined && (id !== cardOver(view!, id) || id === request!.scope?.group));
      if (away !== undefined) {
        const card = cardOver(view, away)!;
        problems.add('LAYOUT_CONSTRAINED', `${at}/scope`, `"${card}" is collapsed, so what it holds is not drawn and keeps its place. Open it first with {op:"update", id:"${card}", set:{collapsed:false}}, or leave ${away === card ? 'it' : `"${away}"`} out`);
        return;
      }
      const seen = drawnOf(view).graph;
      const was = new Map([...seen.nodes, ...seen.edges].map((item) => [item.id, item]));
      let arranged: ReturnType<typeof arrangeView>;
      const laid = layDrawn(view, (drawn) => (arranged = arrangeView(drawn, request!, ctx, problems, at))?.view);
      if (!arranged || !laid) return;
      view = laid;
      advisories.push(...(arranged.advisories ?? []));
      for (const id of arranged.touched) touched.add(id);
      // What it looked at is not what it changed: a second arrange said "arranged: 14" and moved nothing.
      const now = drawnOf(view).graph;
      counts.arranged = (counts.arranged ?? 0) + [...now.nodes, ...now.edges].filter((item) => {
        const earlier = was.get(item.id);
        return earlier !== item && JSON.stringify(earlier) !== JSON.stringify(item);
      }).length;
      return;
    }
    if (kind === 'add') {
      const before = view;
      const existing = {
        elements: new Set(view.nodes.filter((n) => n.type !== 'group' && n.type !== 'note' && n.type !== 'text' && n.type !== 'code').map((n) => n.id)),
        groups: new Set(view.nodes.filter((n) => n.type === 'group').map((n) => n.id)),
        parents: new Map(view.nodes.map((n) => [n.id, n.parentId])),
        relationships: new Set(view.edges.map((e) => e.id)),
        messaging: new Map(view.nodes.flatMap((n) => (n.type === 'queue' ? [[n.id, n.queueKind ?? 'queue'] as const] : []))),
        relationshipSemantics: new Map(view.edges.map((e) => [e.id, e.semantic])),
        pairs: pairsOf(view.edges),
        flows: new Map(view.flows.map((f) => [f.id, f.variantOf])),
        groupDepths: boundaryDepths(view.nodes),
      };
      const room = readRoom(r, op, at, { taken, depth: path.length, existing, junctionLabels, spell });
      const anchorable = new Set([...existing.elements, ...existing.groups, ...room.groups.map((g) => g.id), ...existing.relationships, ...room.nodes.map((n) => n.id), ...room.relationships.map((e) => e.id)]);
      const newPoints = readOpenPoints(r, op.openPoints, `${at}/openPoints`, taken, anchorable);
      // One flow per title: a second "Main flow" is almost always the first one asked for again.
      room.flows.forEach((flow, j) => {
        const same = view?.flows.find((f) => sameTitle(f.title, flow.title));
        if (same) {
          problems.add('DUPLICATE_FLOW', `${at}/flows/${j}/title`, `a flow "${same.title}" already exists (id "${same.id}"); change it with {op:"update", id:"${same.id}", set:{steps}} instead`);
        }
      });
      if (!problems.empty) return;
      // A newly-added block has nothing manual to preserve, so peer sizing defaults on for it even
      // when the request's own top-level layout (also `arrange`'s base, which defaults it off) left
      // the field unset.
      // And it reads the way the view already does, when the request names no direction: a new
      // target in a view that reads down the page went to its caller's right, across the flow.
      const reads = layout.directionChosen || !view.edges.length ? layout.direction : readingDirectionOf(view);
      // No room is made under a captured selection: what would slide is outside it.
      const blockLayout: LayoutSpec = { ...layout, direction: reads, normalizePeerSizes: layout.normalizePeerSizes ?? true, ...(scope ? { makeRoom: false } : {}) };
      view = addWhereDrawn(view, room, (at, part) => addToView(at, part, blockLayout, ctx, touched, advisories, madeRoom), ctx);
      // The per-request caps bound one batch; the document's own limits are file-wide, across every
      // room. Validation would otherwise drop what is over them on the next open, silently — so an
      // add that would pass one is refused here instead.
      const over = overFileLimits(path.length ? embed(base, path, view) : view);
      if (over) {
        problems.add('LIMIT_EXCEEDED', at, `the diagram can hold at most ${over.limit} ${over.what} across all its views; it would have ${over.count}. Remove some first, or start a separate diagram`);
        view = before;
        return;
      }
      // Then what the request placed or routed itself, over where the block was put.
      const places = new Map(room.nodes.flatMap((n) => (n.place ? [[n.id, n.place] as const] : [])));
      const routes = new Map(room.relationships.flatMap((e) => (e.route ? [[e.id, e.route] as const] : [])));
      if (places.size || routes.size) {
        view = touchedBy(view, applyRoutes(applyPlaces(view, places, ctx, at, layout), routes, at), touched);
        for (const id of [...places.keys(), ...routes.keys()]) explicit.add(id);
      }
      // An add may say what level the view is at — the first add into a new inside view usually does.
      if (room.level && room.level !== view.level) {
        view = { ...view, level: room.level };
        counts.updated += 1;
      }
      // Root-only, but kept *on the view* (`viewOf` hands every room the file's list, and `embed`
      // carries it home) so `removeElements` below can prune what a later op deletes.
      for (const spec of newPoints) {
        const targets = spec.about.map((id) => ({ kind: view!.edges.some((e) => e.id === id) ? ('edge' as const) : ('node' as const), id }));
        const point = createOpenPoint(spec.kind, targets, spec.context);
        if (!point) continue;
        if (spec.id) point.id = spec.id;
        const next = addOpenPoint(view, point);
        if (next === view) {
          problems.add('LIMIT_EXCEEDED', `${at}/openPoints`, `the diagram holds as many open points as it can (${AGENT_LIMITS.openPointsPerRequest * 4})`);
          continue;
        }
        view = next;
        touched.add(point.id);
        counts.added += 1;
      }
      counts.added += view.nodes.length - before.nodes.length + (view.edges.length - before.edges.length) + (view.flows.length - before.flows.length);
      counts.added += room.notes.filter((n) => n.attachTo).length;
      return;
    }
    if (kind === 'standIn') {
      // A replica, a standby or a peer of what is named, composed by the planner the editor's own
      // gesture runs (`resilience/plan.ts`): the same roles, the same connectors, the same place.
      const request = readStandIn(r, op, at, view, taken);
      if (!request || !problems.empty) return;
      const outside = outOfScope(scope, request.of, 'nodes');
      if (outside.length > 0) { refuseOutOfScope(r, at, outside); return; }
      const { others, ...asked } = request;
      let plan = planStandIn(view, asked);
      // Left to the drawing, a place with no room moves on to the next it offers, as the editor's own
      // gesture does (`beginStandIn`); the first refusal is what is said when none has room.
      for (const where of others) {
        if (!standInRefused(plan)) break;
        const next = planStandIn(view, { ...asked, where });
        if (!standInRefused(next)) plan = next;
      }
      if (standInRefused(plan)) {
        problems.add(plan.refused === 'no-room' || plan.refused === 'locked' ? 'LAYOUT_CONSTRAINED' : plan.refused === 'full' ? 'LIMIT_EXCEEDED' : 'INVALID_INPUT', at, plan.why);
        return;
      }
      view = plan.document;
      for (const id of [...plan.nodes, ...plan.edges, ...plan.boundaries, ...request.of]) {
        touched.add(id);
        taken.add(id);
      }
      for (const id of [...plan.nodes, ...plan.boundaries]) explicit.add(id);
      counts.added += plan.nodes.length + plan.edges.length + plan.boundaries.length;
      counts.updated += request.of.length;
      return;
    }
    if (kind === 'setLevel') {
      const level = op.level === null ? null : r.oneOf(op.level, `${at}/level`, ['context', 'container', 'component'] as const);
      if (level === undefined) return;
      // "Not a C4 view", as the editor's "Nothing in particular" says it: an inside view that would
      // otherwise inherit a level from the view around it stores 'none', which stops the inheritance.
      // Deleting the field alone left such a view reading as the inherited level.
      const stored = level ?? (path.length && inheritedLevel(base, path) !== undefined ? 'none' : undefined);
      if (stored === view.level) return;
      const next: DraftDocument = { ...view };
      if (stored === undefined) delete next.level;
      else next.level = stored;
      view = next;
      counts.updated += 1;
      return;
    }
    if (kind === 'remove') {
      const ids = r.array(op.ids, `${at}/ids`, 200);
      const cascade = r.bool(op.cascade, `${at}/cascade`) ?? false;
      const nodeIds: string[] = [];
      const edgeIds: string[] = [];
      const named = new Set<unknown>(ids);
      for (const [index, id] of ids.entries()) {
        if (typeof id !== 'string') {
          problems.add('INVALID_INPUT', `${at}/ids/${index}`, 'must be a string');
          continue;
        }
        const node = view.nodes.find((n) => n.id === id);
        if (node) {
          if (outOfScope(scope, [id], 'nodes').length) {
            refuseOutOfScope(r, `${at}/ids`, [id]);
            continue;
          }
          // One named here too needs no cascade: it goes because it was asked for.
          const children = view.nodes.filter((n) => n.parentId === id && !named.has(n.id));
          if (node.type === 'group' && children.length && !cascade) {
            problems.add('INVALID_INPUT', `${at}/ids`, `boundary "${id}" still holds ${children.length} element(s); pass cascade: true to remove them too, or move them out first`);
            continue;
          }
          // A cascade must never reach past the captured scope: check every descendant, not just `id`.
          if (node.type === 'group' && cascade && scope) {
            const offending = outOfScope(scope, descendantsOf(view, id), 'nodes');
            if (offending.length) {
              refuseOutOfScope(r, `${at}/ids`, offending);
              continue;
            }
          }
          nodeIds.push(id);
          continue;
        }
        if (view.edges.some((e) => e.id === id)) {
          if (outOfScope(scope, [id], 'edges').length) {
            refuseOutOfScope(r, `${at}/ids`, [id]);
            continue;
          }
          edgeIds.push(id);
          continue;
        }
        const flow = view.flows.find((f) => f.id === id);
        if (flow) {
          // A scope is always a captured node/edge selection (`read_selection` never returns flow
          // ids), so a flow is never *in* one — a scoped request removing one is always reaching
          // outside it.
          if (scope) {
            refuseOutOfScope(r, `${at}/ids`, [id]);
            continue;
          }
          // `deleteFlow`, not a filter: a variant of this flow would otherwise keep a `variantOf`
          // pointing at nothing.
          view = deleteFlow(view, id);
          shortened.delete(id);
          counts.removed += 1;
          continue;
        }
        if (findOpenPoint(view, id)) {
          // A point id is never part of a captured node/edge selection, so a scoped request naming one
          // is reaching outside it.
          if (scope) {
            refuseOutOfScope(r, `${at}/ids`, [id]);
            continue;
          }
          view = removeOpenPoint(view, id);
          counts.removed += 1;
          continue;
        }
        const attached = findAttachment(view, id);
        if (attached) {
          if (outOfScope(scope, [attached.hostId], attached.kind === 'node' ? 'nodes' : 'edges').length) {
            refuseOutOfScope(r, `${at}/ids`, [attached.hostId]);
            continue;
          }
          view = attached.kind === 'node' ? removeAttachment(view, attached.hostId, id) : removeEdgeAttachment(view, attached.hostId, id);
          touched.add(attached.hostId);
          counts.removed += 1;
          continue;
        }
        // Taken by an earlier op, as a connector goes with its shape: what was asked for is done.
        if (gone.has(id)) continue;
        missingTarget(view, `${at}/ids/${index}`, id);
      }
      if (!problems.empty) return;
      const before = view.nodes.length + view.edges.length;
      const removed = removeElements(view, nodeIds, edgeIds);
      for (const flow of view.flows) {
        const lost = lostSteps(flow, removed.flows.find((f) => f.id === flow.id), view);
        if (lost) shortened.set(flow.id, lost);
      }
      if (scope) {
        // The checks above cover the ids named; `removeElements` also takes every connector touching
        // a removed shape and trims every flow step that lit one — which may lie outside the scope.
        const kept = new Set(removed.edges.map((e) => e.id));
        const cascaded = outOfScope(scope, view.edges.filter((e) => !kept.has(e.id)).map((e) => e.id), 'edges');
        const keptFlows = new Set(removed.flows);
        const editedFlows = view.flows.filter((f) => !keptFlows.has(f)).map((f) => f.id);
        if (cascaded.length || editedFlows.length) {
          refuseOutOfScope(r, `${at}/ids`, cascaded);
          // A flow is never part of a captured selection, so widening the scope can't help.
          if (editedFlows.length) {
            r.problems.add('OUT_OF_SCOPE', `${at}/ids`, `removing these would change ${editedFlows.length === 1 ? 'flow' : 'flows'} ${editedFlows.map((id) => `"${id}"`).join(', ')}, which a captured selection never covers; make this change without a scope`);
          }
          return;
        }
      }
      // A shape's inside view leaves with it (`removeElements`), which the count below (this view
      // only) doesn't show: said, so the agent and the person reviewing it see what else goes.
      for (const id of nodeIds) {
        const inside = view.nodes.find((n) => n.id === id)?.inside;
        if (!inside) continue;
        const lost = insideSize(inside);
        advisories.push(`Removing "${id}" also removes the view inside it: ${lost.nodes} ${lost.nodes === 1 ? 'shape' : 'shapes'}, ${lost.edges} ${lost.edges === 1 ? 'connector' : 'connectors'} and ${lost.flows} ${lost.flows === 1 ? 'flow' : 'flows'}.`);
      }
      view = removed;
      counts.removed += before - (view.nodes.length + view.edges.length);
      // An id is free again once what had it has left: "remove it and add a new element instead", the
      // answer to an impossible retype, was refused as a duplicate when both came in one request.
      const present = idsInFile(path.length ? embed(base, path, view) : view);
      for (const id of taken) {
        if (present.has(id)) continue;
        taken.delete(id);
        gone.set(id, i);
      }
      return;
    }
    // update
    const id = typeof op.id === 'string' ? op.id : undefined;
    const set = r.object(op.set, `${at}/set`);
    if (!id || !set) {
      if (!id) problems.add('INVALID_INPUT', `${at}/id`, 'is required');
      return;
    }
    const point = findOpenPoint(view, id);
    const node = view.nodes.find((item) => item.id === id);
    const edge = view.edges.find((item) => item.id === id);
    const flowIndex = view.flows.findIndex((item) => item.id === id);
    const attached = point || node || edge || flowIndex >= 0 ? undefined : findAttachment(view, id);
    const target = point ? 'openPoint'
      : node ? NODE_FIELDS[node.type] ?? 'element'
      : edge ? 'relationship'
      : flowIndex >= 0 ? 'flow'
      : attached ? 'attachment'
      : undefined;
    // An unknown id used to be treated as an attachment and refused for its fields.
    if (!target) {
      missingTarget(view, `${at}/id`, id);
      return;
    }
    const fields: readonly string[] = SET_FIELDS[target];
    for (const key of Object.keys(set)) {
      if (fields.includes(key)) continue;
      const meant = suggestedField(key, fields, EVERY_SET_FIELD);
      const suggestion = meant ? `; use ${meant}` : '';
      problems.add('INVALID_INPUT', `${at}/set/${key}`, `not a field of ${SET_TARGET_NAMES[target]} ("${id}")${suggestion}; it takes ${fields.join(', ')}`);
    }
    for (const field of ['kind', 'language', 'lineStyle', 'code', 'attach', 'place']) if (set[field] === null && !(edge && field === 'kind')) problems.add('INVALID_INPUT', `${at}/set/${field}`, 'this required field cannot be cleared');
    if (Object.keys(set).length === 0) problems.add('INVALID_INPUT', `${at}/set`, 'name at least one field to change');
    if (!problems.empty) return;
    validateUpdateSet(set, `${at}/set`);
    if (point) {
      if (scope) {
        refuseOutOfScope(r, `${at}/set`, [id]);
        return;
      }
      view = updateOpenPointOp(r, view, id, set, `${at}/set`);
      if (!problems.empty) return;
      touched.add(id);
      counts.updated += 1;
      return;
    }
    // Where it goes and how it runs are applied after its other fields, which may resize it.
    const { place: rawPlace, route: rawRoute, ...rest } = set;
    const place = rawPlace !== undefined ? readPlace(r, rawPlace, `${at}/set/place`) : undefined;
    const route = rawRoute === undefined || rawRoute === null ? rawRoute : readRoute(r, rawRoute, `${at}/set/route`);
    if (rawPlace !== undefined || rawRoute !== undefined) refuseOutOfScope(r, `${at}/set`, outOfScope(scope, [id], edge ? 'edges' : 'nodes'));
    if (!problems.empty) return;
    const before = view;
    if (Object.keys(rest).length) {
      const result = updateOne(r, view, id, { node, edge, flowIndex, attached }, rest, `${at}/set`, ctx, touched, advisories, layout.direction, spell, scope);
      if (!result) return;
      view = result.view;
    }
    if (place && node?.held) {
      problems.add('LAYOUT_CONSTRAINED', `${at}/set/place`, `"${id}" is position-locked by the person, so it stays where it is and as big as it is. Leave out its place. ${UNLOCK_ADVICE}`);
      return;
    }
    const card = place && node ? cardOver(view, id) : undefined;
    if (card !== undefined && card !== id) {
      problems.add('LAYOUT_CONSTRAINED', `${at}/set/place`, `"${id}" is inside "${card}", which is collapsed, so it is not drawn and keeps its place. Open "${card}" first (set: {collapsed: false}), or leave out the place`);
      return;
    }
    if (place) {
      view = touchedBy(view, applyPlaces(view, new Map<string, PlaceSpec>([[id, place]]), ctx, `${at}/set/place`, layout), touched);
      explicit.add(id);
    }
    if (route !== undefined) {
      view = touchedBy(view, route === null ? automaticRoute(view, id) : applyRoutes(view, new Map<string, RouteSpec>([[id, route]])), touched);
      touched.add(id);
      if (route) explicit.add(id);
    }
    if (flowIndex >= 0 && set.steps !== undefined) shortened.delete(id);
    if (view !== before) counts.updated += 1;
  });
  advisories.push(...shortened.values());
  problems.explain(explainOrder);
  problems.throwIfAny();
  if (!view) throw new AgentError('NOT_FOUND', 'That view no longer exists.');
  // A shape renamed or retyped here is renamed in every sequence it stands in, as it is when a
  // person renames it; and a sequence whose participants changed that way is given the room it needs.
  const started = viewOf(file, path);
  if (started && started !== view) {
    const synced = fitSequences(started, syncLinks(started, view).doc, () => ctx);
    const beforeSync = new Map(view.nodes.map((node) => [node.id, node]));
    const syncedIds = synced.nodes.filter((node) => beforeSync.get(node.id) !== node).map((node) => node.id);
    for (const id of syncedIds) touched.add(id);
    view = synced;
  }

  let nextFile = path.length ? embed(base, path, view) : view;
  // A linked junction's label is its group's, in every view (`junctions/groups.ts`): a label set on
  // one is written on the rest, and one that joined a group takes the group's. Settled once, after
  // every op, so the order the ops ran in decides it.
  const relabelled = ops.flatMap((op) => (isRecord(op) && op.op === 'update' && typeof op.id === 'string' && isRecord(op.set) && op.set.label !== undefined ? [op.id] : []));
  const settled = settleJunctionLabels(file, nextFile, relabelled);
  if (settled.file !== nextFile) {
    nextFile = settled.file;
    const here = viewOf(nextFile, path);
    if (here) {
      const was = new Map(view.nodes.map((node) => [node.id, node]));
      for (const node of here.nodes) if (was.get(node.id) !== node) touched.add(node.id);
      view = here;
    }
    for (const { link, label, changed } of settled.renamed) {
      advisories.push(`Junction group "${link}" reads "${label}" everywhere it is drawn: ${changed} other junction${changed === 1 ? '' : 's'} renamed with it.`);
    }
    for (const { id, link, label, was } of settled.adopted) {
      advisories.push(`Junction "${id}" joined group "${link}" and reads "${label}", the group's label, not "${was}". To rename the group, update any of its junctions with set.label.`);
    }
  }
  // A part drawn in more than one view is one part (`appearances/groups.ts`): what an op changed
  // about what one drawing is (its name, kind, technology) is written on the others, in every view,
  // as it is when a person edits one. Settled once, after every op, like the junction labels above.
  const same = settleSame(file, nextFile);
  if (same.file !== nextFile) {
    nextFile = same.file;
    // A drawing given a longer name grows to show it, as the one that was renamed did: never smaller,
    // and nothing else in its view moves.
    for (const { id, path: at } of same.changed) {
      const room = viewOf(nextFile, at);
      const node = room?.nodes.find((candidate) => candidate.id === id);
      if (!room || !node) continue;
      const sized = sizeToFit(node, ctx);
      if (sized.width > node.width || sized.height > node.height) {
        nextFile = embed(nextFile, at, updateNode(room, id, grownInPlace(room, node, Math.max(sized.width, node.width), Math.max(sized.height, node.height))));
      }
      touched.add(id);
    }
    view = viewOf(nextFile, path) ?? view;
    // Said by part, each drawing with its view, so the agent and the person reviewing it see what
    // changed where they were not looking. A group the settling renamed is said as that.
    const was = new Map<string, DraftNode>();
    walkGraphs(file, (graph) => {
      for (const node of graph.nodes) if (node.same) was.set(node.id, node);
    });
    const parts = new Map<string, { places: string[]; renamed: boolean }>();
    for (const { id, path: at } of same.changed) {
      const node = viewOf(nextFile, at)?.nodes.find((candidate) => candidate.id === id);
      if (!node?.same) continue;
      const part = parts.get(node.same) ?? { places: [], renamed: false };
      parts.set(node.same, part);
      if (was.get(id)?.same !== node.same) part.renamed = true;
      part.places.push(`"${id}" (${samePath(at, path) ? 'in this view' : at.length ? `inside ${at.join(' ▸ ')}` : 'in the top view'})`);
    }
    for (const [part, { places, renamed }] of parts) {
      advisories.push(
        renamed
          ? `The drawings ${places.join(', ')} were left naming a part by the id of a shape that is no longer one of them; they are known as "${part}" from here on.`
          : `Part "${part}" is drawn in more than one view and says the same in each: ${places.length} other drawing${places.length === 1 ? '' : 's'} changed with it: ${places.join(', ')}.`,
      );
    }
  }
  // A position-locked shape is where, and as big as, the person left it (`document/held.ts`): asked
  // of every room once every op and cascade has run, so whatever carried one along (a longer name
  // that grew it, a boundary fitted round a new member, a card moved with its shape) is put back
  // before the result is judged, previewed or applied. Said, since its words may no longer fit.
  const relocked: { path: DepthPath; view: DraftDocument; ids: string[] }[] = [];
  walkGraphs(nextFile, (graph, graphPath) => {
    const original = viewOf(file, graphPath);
    if (!original || original.nodes === graph.nodes) return;
    const kept = keepHeld(original, graph);
    if (kept === graph) return;
    const room = viewOf(nextFile, graphPath);
    if (room) relocked.push({ path: graphPath, view: { ...room, nodes: kept.nodes }, ids: kept.nodes.filter((n, i) => n !== graph.nodes[i]).map((n) => n.id) });
  });
  if (relocked.length > 0) {
    // Outermost first: a room embedded after one inside it would put the inner one back as it was.
    relocked.sort((a, b) => a.path.length - b.path.length);
    for (const room of relocked) nextFile = embed(nextFile, room.path, room.view);
    view = viewOf(nextFile, path) ?? view;
    const ids = relocked.flatMap((room) => room.ids);
    for (const id of ids) touched.add(id);
    advisories.push(`${ids.slice(0, 6).map((id) => `"${id}"`).join(', ')}${ids.length > 6 ? ` and ${ids.length - 6} more` : ''} kept ${ids.length === 1 ? 'its' : 'their'} position and size: position-locked by the person, so nothing here moved or resized ${ids.length === 1 ? 'it' : 'them'}, and words given to ${ids.length === 1 ? 'it' : 'them'} may not fit as drawn. ${UNLOCK_ADVICE}`);
  }
  // What is inside a collapsed boundary stands off its card as it did, and the card is as big as what it says.
  const carded: { path: DepthPath; view: DraftDocument }[] = [];
  walkGraphs(nextFile, (graph, graphPath) => {
    const original = viewOf(file, graphPath);
    if (original?.nodes === graph.nodes) return;
    const settled = settleCards(original, graph, ctx);
    const room = settled === graph ? undefined : viewOf(nextFile, graphPath);
    if (room) carded.push({ path: graphPath, view: { ...room, nodes: settled.nodes as DraftNode[], edges: settled.edges as DraftEdge[] } });
  });
  if (carded.length > 0) {
    carded.sort((a, b) => a.path.length - b.path.length);
    for (const room of carded) nextFile = embed(nextFile, room.path, room.view);
    view = viewOf(nextFile, path) ?? view;
  }
  // Checked once every cascade has run, in every room: each op was checked on the ids it names, but
  // what it carries along (a connector re-inferred for a retyped shape, a linked junction renamed with
  // its group, a drawing of a part with the one that was edited, a sequence participant with its
  // shape, connectors and flow steps of a removed shape) reached past the scope unchecked when it
  // was settled after the op's own check.
  if (scope) {
    const reached = reachedOutside(file, nextFile, scope);
    if (reached.shapes.length) {
      const named = reached.shapes.map(({ id, path: at }) => (samePath(at, path) ? `"${id}"` : `"${id}" (${at.length ? `inside ${at.join(' ▸ ')}` : 'in the top view'})`));
      const elsewhere = reached.shapes.some(({ path: at }) => !samePath(at, path));
      problems.add('OUT_OF_SCOPE', '/scope', `this change would also change ${named.join(', ')}, outside the captured selection; ${elsewhere ? 'a scope holds only what is in the view it was captured in, so make this change without one' : `expand the scope to take ${named.length === 1 ? 'it' : 'them'} in, or make this change without one`}`);
    }
    if (reached.flows.length) {
      problems.add('OUT_OF_SCOPE', '/scope', `this change would also change ${reached.flows.length === 1 ? 'flow' : 'flows'} ${reached.flows.map((id) => `"${id}"`).join(', ')}, which a captured selection never covers; make this change without a scope`);
    }
    problems.throwIfAny();
  }
  // The words of what this request changed, moved clear where they can be before anything is judged
  // (`repairCaptions`): along their own line, or a connector of its own re-attached — never a shape
  // moved, and never words a person (or an earlier repair) already placed.
  const worded = repairEditedCaptions(file, nextFile, touched, explicit, ctx);
  if (worded.file !== nextFile) {
    nextFile = worded.file;
    view = viewOf(nextFile, path) ?? view;
    // Two counts, said apart: a re-attached connector's words did not move along its line.
    if (worded.moved) advisories.push(`Moved the words of ${worded.moved === 1 ? 'one connector' : `${worded.moved} connectors`} along ${worded.moved === 1 ? 'its' : 'their'} own line, clear of what covered them.`);
    if (worded.reattached) advisories.push(`Re-routed ${worded.reattached === 1 ? 'one connector' : `${worded.reattached} connectors`} between ${worded.reattached === 1 ? 'its' : 'their'} own ends so ${worded.reattached === 1 ? 'its' : 'their'} words clear what covered them.`);
  }
  // Only what this request could plausibly have broken — `touched` plus, through `checkQuality`'s
  // pairwise checks, anything untouched it collides with — never a claim the whole file is clean;
  // and only what it broke: measured against the same part of the view as it was (`judgedAgainst`).
  const quality: QualityReport = { errors: [], warnings: [] };
  const tight = new Set<string>();
  walkGraphs(nextFile, (graph, graphPath) => {
    const original = viewOf(file, graphPath);
    if (original?.nodes === graph.nodes && original?.edges === graph.edges) return;
    const inTouchedRoom = graphPath.some((id) => touched.has(id));
    // `embed` rewrites every owner up the chain, so each ancestor room reads as changed. One holding
    // nothing this request touched has nothing for a focused check to judge — skip its whole pass.
    if (!inTouchedRoom && !graph.nodes.some((n) => touched.has(n.id)) && !graph.edges.some((e) => touched.has(e.id))) return;
    // Judged as the canvas will draw it (`asDrawn`): this request's repairs re-anchored connectors in place.
    const report = judgedAgainst(file, graph, graphPath, inTouchedRoom ? undefined : touched, explicit, ctx);
    // A problem in another view (a linked junction renamed there) says which, as a create's do: an
    // arrange of this view, the op it was otherwise answered with, can't reach it.
    const elsewhere = !samePath(graphPath, path);
    const where = (issue: QualityIssue): QualityIssue => (elsewhere ? { ...issue, view: graphPath, message: `${graphPath.length ? `inside ${graphPath.join(' ▸ ')}` : 'in the top view'}: ${issue.message}` } : issue);
    quality.errors.push(...report.errors.map(where));
    quality.warnings.push(...report.warnings.map(where));
    // A boundary the person locked does not grow round what was added to it, so its new members
    // spill: said as that, since the arrange that would otherwise fix it leaves a locked boundary be.
    for (const issue of report.errors) {
      if (issue.kind !== 'outside-group') continue;
      const frame = graph.nodes.find((n) => n.type === 'group' && n.held && issue.ids?.includes(n.id));
      if (frame) tight.add(frame.id);
    }
  });
  if (tight.size > 0) {
    const names = [...tight].map((id) => `"${id}"`).join(', ');
    advisories.push(`${names} ${tight.size === 1 ? 'is' : 'are'} position-locked by the person and did not grow to hold what this change put inside ${tight.size === 1 ? 'it' : 'them'}. Put less inside, add it outside, or leave the boundary as it is. ${UNLOCK_ADVICE}`);
  }
  // What this change left a pattern missing (`review.ts`): only the findings it brought in, never the
  // view's standing ones — read_diagram's `review` lists those.
  const original = viewOf(file, path);
  if (original && (original.nodes !== view.nodes || original.edges !== view.edges)) {
    const nested = path.length > 0;
    const before = reviewView(original.nodes, original.edges, { level: effectiveLevel(file, path), nested, limit: Infinity });
    const after = reviewView(view.nodes, view.edges, { level: effectiveLevel(nextFile, path), nested, limit: Infinity });
    advisories.push(...newFindings(before, after).slice(0, REVIEW_LIMIT).map((finding) => `Review (${finding.code}): ${finding.message}`));
    // Technology this change set that will show a plain mark, though it names a known product.
    const was = new Map(original.nodes.map((n) => [n.id, n.technology]));
    advisories.push(...technologyAdvice(view.nodes.filter((n) => touched.has(n.id) && n.technology && n.technology !== was.get(n.id))));
  }
  if (r.evidenceDropped) advisories.push(EVIDENCE_ORIGIN_DROPPED);
  return { file: nextFile, touched, counts, advisories, quality, ...(madeRoom.length ? { madeRoom } : {}) };
}

/** What `flow` lost when something was removed from its view, for the receipt: nothing else says it. */
function lostSteps(flow: DraftFlow, after: DraftFlow | undefined, view: DraftDocument): string | undefined {
  if (!after || after.steps.length === flow.steps.length) return undefined;
  const kept = new Set(after.steps.map((step) => step.edgeId));
  const lost = flow.steps.flatMap((step, index) => {
    if (!step.edgeId || kept.has(step.edgeId)) return [];
    const words = step.caption ?? view.edges.find((edge) => edge.id === step.edgeId)?.label;
    return [`${index + 1}${words ? ` ("${words.length > 60 ? `${words.slice(0, 59)}…` : words}")` : ''}`];
  });
  if (!lost.length) return undefined;
  const left = after.steps.length === 0 ? 'has no steps left' : `now has ${after.steps.length}`;
  return `Flow "${flow.id}" lost step ${lost.join(', ')} with what was removed and ${left}. If the path still exists, set its steps again: {op:"update", id:${JSON.stringify(flow.id)}, set:{steps:[…]}}.`;
}

/** Between a boundary and a shape taken out of it: room for a connector between them to turn. */
const LEFT_BOUNDARY_GAP = 64;

/**
 * A shape taken out of the boundary `from`, set down clear of it, in the nearest place with room.
 *
 * Membership was cleared and the shape left where it stood, inside the box it no longer belonged to,
 * so the request was refused every time as overlapping it. One already clear of the box stays.
 */
function outOfBoundary(view: DraftDocument, id: string, from: string): DraftDocument {
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  const above = (start: string | undefined): string[] => {
    const chain: string[] = [];
    for (let at = start; at && !chain.includes(at); at = byId.get(at)?.parentId) chain.push(at);
    return chain;
  };
  const node = byId.get(id);
  if (!node || node.held) return view;
  const holders = new Set(above(node.parentId));
  const left = above(from).filter((group) => !holders.has(group)).map((group) => byId.get(group)).filter((group) => group !== undefined);
  if (left.length === 0) return view;
  const mine = new Set([id, ...descendantsOf(view, id)]);
  const obstacles = shownNodes(view.nodes).filter((n) => !mine.has(n.id) && !holders.has(n.id));
  // Out of a collapsed one it was not drawn where it stood, and anything may stand there by now.
  if (!(left.some(isFolded) ? obstacles : left).some((n) => rectsOverlap(node, n))) return view;
  const gap = LEFT_BOUNDARY_GAP;
  const clear = (at: { x: number; y: number }) => !obstacles.some((n) => rectsOverlap({ x: at.x - gap / 2, y: at.y - gap / 2, width: node.width + gap, height: node.height + gap }, n));
  // Beside a box is the nearest clear place along each way out, so only those are tried.
  const xs = [node.x, ...obstacles.flatMap((n) => [n.x - gap - node.width, n.x + n.width + gap])];
  const ys = [node.y, ...obstacles.flatMap((n) => [n.y - gap - node.height, n.y + n.height + gap])];
  let best: { x: number; y: number; far: number } | undefined;
  for (const x of xs) {
    for (const y of ys) {
      const far = Math.hypot(x - node.x, y - node.y);
      if ((!best || far < best.far) && clear({ x, y })) best = { x, y, far };
    }
  }
  return best ? moveNodes(view, new Map([[id, { x: Math.round(best.x), y: Math.round(best.y) }]])) : view;
}

/** Problems with shapes themselves: never let through when an update brings them in or makes them
 *  worse, whatever else it clears. */
const CRITICAL: ReadonlySet<QualityIssue['kind']> = new Set(['invalid-geometry', 'overlap', 'outside-group', 'clipped-text']);

/**
 * The room `graph` (at `graphPath` of the edited file) judged as an update is: on `focus` (or whole),
 * after the caption repair (cosmetic problems are warnings, `settleCosmetic`), with its crossings
 * counted (`denseCrossings`), and against the same part of the room as it was in `file`:
 *
 * - a problem the room already had, no worse, is a warning ("already there");
 * - a problem with a shape (`CRITICAL`) that is new, or materially worse (`newProblems`), is an error;
 * - any other new or worse problem with what is drawn is an error unless the change leaves less wrong
 *   with what is drawn there than there was — an arrange that clears nine problems may move a tenth —
 *   in which case it is a warning.
 *
 * The room as it was is found by its path, or by its owner when the owner moved (a room's id path
 * changes with it); a room that did not exist has nothing to compare with, so all of it is new. Shapes
 * moved into the room from elsewhere are not in the room as it was, so what they bring is new there.
 */
function judgedAgainst(file: DraftDocument, room: Graph, graphPath: DepthPath, touched: ReadonlySet<string> | undefined, byHand: ReadonlySet<string>, ctx: ReturnType<typeof measureContext>): QualityReport {
  // By the shapes and lines there are to see: a collapsed boundary is one, whatever stands in it.
  const { graph, seen } = drawnOf(room);
  const focus = touched && seen(touched);
  const explicit = seen(byHand);
  const after = settleCosmetic(checkQuality(graph.nodes, asDrawn(graph.edges), ctx, focus, explicit));
  const crowding = denseCrossings(legibilityOf(graph.nodes, graph.edges), visibleEdges(graph.edges).length);
  const errors = crowding ? [...after.errors, crowding] : after.errors;
  if (!errors.length) return after;
  const earlier = viewOf(file, graphPath) ?? roomOwnedBy(file, graphPath[graphPath.length - 1]);
  if (!earlier) return { errors, warnings: after.warnings };
  const was = drawnOf<Graph>(earlier).graph;
  const existed = new Set([...was.nodes.map((n) => n.id), ...was.edges.map((e) => e.id)]);
  const wasFocus = focus && new Set([...focus].filter((id) => existed.has(id)));
  const before = settleCosmetic(checkQuality(was.nodes, asDrawn(was.edges), ctx, wasFocus, explicit)).errors;
  const crowdedBefore = crowding && denseCrossings(legibilityOf(was.nodes, was.edges), visibleEdges(was.edges).length);
  const baseline = crowdedBefore ? [...before, crowdedBefore] : before;
  const { added, worse, kept } = newProblems(baseline, errors);
  const brought = [...added, ...worse];
  const critical = brought.filter((issue) => CRITICAL.has(issue.kind));
  const lighter = weightOf(errors) < weightOf(baseline);
  const refused = lighter ? critical : brought;
  const excused = lighter ? brought.filter((issue) => !CRITICAL.has(issue.kind)) : [];
  return {
    errors: refused,
    warnings: [
      ...after.warnings,
      ...kept.map((issue) => ({ ...issue, message: `${issue.message.replace(/\.$/, '')} (already there before this change).` })),
      ...excused.map((issue) => ({ ...issue, message: `${issue.message.replace(/\.$/, '')} (left by this change, which cleared more than it left).` })),
    ],
  };
}

/** The inside view owned by `owner` in `file`, wherever it is: a room keeps its owner when its path changes. */
function roomOwnedBy(file: DraftDocument, owner: string | undefined): Graph | undefined {
  if (owner === undefined) return undefined;
  const rooms = roomsOf(file).filter((room) => room.path[room.path.length - 1] === owner);
  return rooms.length === 1 ? rooms[0]!.graph : undefined;
}

/** Work the caption repair of an edit may spend: a budget, not a clock (`withBudget`). */
const EDIT_CAPTION_WORK = 3_000;

/**
 * The edited rooms of `nextFile` with the words of what the request touched moved clear where they
 * can be: connectors it touched, or that meet a shape it touched. Words placed before the request
 * (`captionAt` in `file`) are the person's, or an earlier repair's, and stay. No shape is nudged. A
 * room whose repair would leave more wrong with what is drawn than it found is kept as it was.
 */
function repairEditedCaptions(file: DraftDocument, nextFile: DraftDocument, touched: ReadonlySet<string>, explicit: ReadonlySet<string>, ctx: ReturnType<typeof measureContext>): { file: DraftDocument; moved: number; reattached: number } {
  const placedBefore = new Set<string>();
  walkGraphs(file, (graph) => {
    for (const edge of graph.edges) if (edge.captionAt !== undefined) placedBefore.add(edge.id);
  });
  const rooms: { path: DepthPath; edges: Set<string> }[] = [];
  walkGraphs(nextFile, (graph, graphPath) => {
    const original = viewOf(file, graphPath);
    if (original?.nodes === graph.nodes && original?.edges === graph.edges) return;
    const edges = new Set(graph.edges.filter((e) => touched.has(e.id) || touched.has(e.source) || touched.has(e.target)).map((e) => e.id));
    if (edges.size) rooms.push({ path: graphPath, edges });
  });
  if (!rooms.length) return { file: nextFile, moved: 0, reattached: 0 };
  const structural = (g: Graph) => weightOf(checkQuality(g.nodes, asDrawn(g.edges), ctx, undefined, explicit).errors.filter(isStructural));
  return withBudget({ work: EDIT_CAPTION_WORK, backstopMs: CAPTION_BACKSTOP_MS }, () => {
    let out = nextFile;
    let moved = 0;
    let reattached = 0;
    for (const { path: at, edges } of rooms) {
      const room = viewOf(out, at);
      if (!room) continue;
      const repaired = layDrawn(room, (drawn) => {
        const repair = repairCaptions(drawn, undefined, { edges, frozen: placedBefore, nudge: false, titles: boundaryHeaderRows(drawn.nodes, ctx) });
        if (repair.view === drawn || structural(repair.view) > structural(drawn)) return undefined;
        moved += repair.captions.length;
        reattached += repair.reattached.length;
        return { ...drawn, nodes: repair.view.nodes, edges: repair.view.edges };
      });
      if (repaired) out = embed(out, at, repaired);
    }
    return { file: out, moved, reattached };
  }).value;
}

/**
 * What a flow step may light in a view: anything the Flows panel's "+ Selection" can add — its
 * elements, boundaries and cards — and its relationships. Narrower, a step a person lit a note with
 * couldn't be sent back unchanged.
 */
function lightableIn(view: DraftDocument): Lightable {
  return { nodeIds: new Set(view.nodes.map((n) => n.id)), relationshipIds: new Set(view.edges.map((e) => e.id)) };
}

const CARD_NAMES: Record<AttachableType, string> = { note: 'note', code: 'code snippet', text: 'label' };

/** A card's `kind` as reads report it: its note kind, `code` or `label`. */
function formOf(card: { type: string; noteKind?: string }): string {
  return card.type === 'code' ? 'code' : card.type === 'text' ? 'label' : (card.noteKind ?? 'note');
}

/**
 * The host a card may fold onto, by the editor's own rules: any element; a relationship, for a note
 * or a code snippet (not a label); a boundary, for a note or a code snippet (its Add Note / Add
 * Code). Never another card. A host that is full is refused, never trimmed.
 */
function attachmentHost(r: Reader, view: DraftDocument, about: unknown, at: string, type: AttachableType): { kind: 'node' | 'edge'; id: string } | undefined {
  if (typeof about !== 'string') {
    r.problems.add('INVALID_INPUT', at, 'is required with attach: the element, relationship or boundary to attach it to');
    return undefined;
  }
  const node = view.nodes.find((n) => n.id === about);
  const edge = node ? undefined : view.edges.find((e) => e.id === about);
  if ((!node && !edge) || (node && isCard(node))) {
    r.problems.add('INVALID_REFERENCE', at, `no element, relationship or boundary "${about}" to attach it to`);
    return undefined;
  }
  if (type === 'text' && (edge || node?.type === 'group')) {
    r.problems.add('UNSUPPORTED', at, `a label attaches to an element only; "${about}" is a ${edge ? 'relationship' : 'boundary'}`);
    return undefined;
  }
  const kind = node ? 'node' : 'edge';
  if (!hasAttachmentRoom((node ?? edge)!, kind)) {
    r.problems.add('LIMIT_EXCEEDED', at, `"${about}" can't hold another attachment`);
    return undefined;
  }
  return { kind, id: about };
}

/**
 * A relationship's new ends (`from`, `to`), checked by the rules a new one is: elements of this view,
 * never itself, one ordinary relationship per direction between two elements. `undefined` when
 * neither end changes.
 */
function readEnds(r: Reader, view: DraftDocument, edge: DraftEdge, set: Json, at: string, semantic: DraftEdge['semantic']): { source: string; target: string } | undefined {
  if (set.from === undefined && set.to === undefined) return undefined;
  const end = (field: 'from' | 'to', current: string): string | undefined => {
    const value = set[field];
    if (value === undefined) return current;
    const node = typeof value === 'string' ? view.nodes.find((n) => n.id === value) : undefined;
    if (!node || isCard(node)) {
      r.problems.add('INVALID_REFERENCE', `${at}/${field}`, `no element "${String(value)}" in this view`);
      return undefined;
    }
    return node.id;
  };
  const source = end('from', edge.source);
  const target = end('to', edge.target);
  if (!source || !target) return undefined;
  if (source === edge.source && target === edge.target) return undefined;
  if (source === target) {
    r.problems.add('UNSUPPORTED', at, 'a relationship from an element to itself is not supported');
    return undefined;
  }
  const [from, to] = [source, target].map((id) => view.nodes.find((n) => n.id === id)!) as [DraftNode, DraftNode];
  if (holdsTheOther(from, to, view.nodes)) {
    r.problems.add('UNSUPPORTED', at, 'one end stands inside the other: connect it to an element, or to a boundary it is not in');
    return undefined;
  }
  const same = view.edges.filter((e) => e.id !== edge.id && e.source === source && e.target === target);
  if (semantic !== 'compensates' && same.some((candidate) => candidate.semantic !== 'compensates')) {
    r.problems.add('UNSUPPORTED', at, `an ordinary relationship already runs from "${source}" to "${target}"; draw it once and tell each exchange in a flow step's caption, or draw the reverse direction`);
    return undefined;
  }
  return { source, target };
}

/**
 * A relationship re-pointed in place — the editor's reconnect, or its reverse when the ends swap: the
 * id, label, flows and attachments stay; an inferred meaning is inferred again for what it now
 * connects (`reinferIfEligible`); a moved end is anchored afresh, an unmoved one keeps its anchor.
 */
function repoint(view: DraftDocument, edge: DraftEdge, ends: { source: string; target: string }, direction: LayoutSpec['direction'], ctx: ReturnType<typeof measureContext>): DraftDocument {
  const reversed = ends.source === edge.target && ends.target === edge.source;
  const moved: DraftEdge = withoutJoin({ ...edge, source: ends.source, target: ends.target });
  delete moved.sourceAnchor;
  delete moved.targetAnchor;
  delete moved.waypoints;
  delete moved.captionAt;
  if (reversed) {
    // Reversing swaps the anchors with the ends, exactly as `reverseEdge` does — and keeps the line.
    if (edge.targetAnchor) moved.sourceAnchor = edge.targetAnchor;
    if (edge.sourceAnchor) moved.targetAnchor = edge.sourceAnchor;
    if (edge.waypoints) moved.waypoints = [...edge.waypoints].reverse();
    if (edge.captionAt !== undefined) moved.captionAt = normalizeCaptionAt(1 - edge.captionAt);
  } else {
    if (ends.source === edge.source && ends.target === edge.target && edge.captionAt !== undefined) moved.captionAt = edge.captionAt;
    // A bent line drawn to the old end would lead the new one the long way round; it routes afresh.
    if (ends.source === edge.source && ends.target === edge.target && edge.waypoints) moved.waypoints = edge.waypoints;
    if (ends.source === edge.source && edge.sourceAnchor) moved.sourceAnchor = edge.sourceAnchor;
    if (ends.target === edge.target && edge.targetAnchor) moved.targetAnchor = edge.targetAnchor;
  }
  let next = reinferIfEligible({ ...view, edges: view.edges.map((e) => (e.id === edge.id ? moved : e)) }, edge.id, view);
  if (reversed) return next;
  const fresh = { ...(next.edges.find((e) => e.id === edge.id) as DraftEdge) };
  const anchors = assignAnchors([fresh], new Map(next.nodes.map((n) => [n.id, anchorRectOf(n)])), direction).get(fresh.id);
  if (anchors && ends.source !== edge.source) fresh.sourceAnchor = anchors.sourceAnchor;
  if (anchors && ends.target !== edge.target) fresh.targetAnchor = anchors.targetAnchor;
  const edges = next.edges.map((e) => (e.id === fresh.id ? fresh : e));
  repairAnchors([fresh], next.nodes, captionSizer(next.nodes, ctx), edges);
  next = { ...next, edges: next.edges.map((e) => (e.id === fresh.id ? fresh : e)) };
  return next;
}

/**
 * A label's `set.style` as a node patch: the fields it names change and the rest stay — `false` and
 * `"none"` turn one off — and `null` makes the whole label plain.
 * Its colour is the label's `color`, which `style.color` sets too.
 */
function labelStylePatch(r: Reader, value: unknown, at: string): Partial<DraftNode> {
  const plain: Partial<DraftNode> = { textRole: undefined, annotation: undefined, textFont: undefined, textBackground: undefined, textAlign: undefined, textBold: undefined, textItalic: undefined };
  if (value === null) return plain;
  const style = readLabelStyle(r, value, at);
  if (!style) return {};
  const given = value as Record<string, unknown>;
  const patch: Partial<DraftNode> = { ...style };
  for (const [key, field] of [['role', 'textRole'], ['font', 'textFont'], ['background', 'textBackground'], ['align', 'textAlign'], ['bold', 'textBold'], ['italic', 'textItalic']] as const) {
    if (given[key] !== undefined && style[field] === undefined) patch[field] = undefined;
  }
  // An explicit role replaces the legacy quiet-label flag, which would otherwise keep winning.
  if (given.role !== undefined) patch.annotation = undefined;
  return patch;
}

/** Mermaid has no cards. Keep them on identifiable messages when a user or agent edits its source. */
function keepMessageAttachments(before: DraftSequence, after: DraftSequence, id: string, advisories: string[]): DraftSequence {
  const old = messagesOf(before);
  if (!old.some((message) => message.attachments?.length)) return after;
  const next = messagesOf(after);
  const taken = new Set<string>();
  const matches = new Map<string, string>();
  const sameRoute = (a: (typeof old)[number], b: (typeof next)[number]) => a.from === b.from && a.to === b.to && a.kind === b.kind;
  // A message `keepUnwritten` found in the new text is the same message, its attachments already on it.
  for (const message of old) {
    if (!next.some((candidate) => candidate.id === message.id)) continue;
    matches.set(message.id, message.id);
    taken.add(message.id);
  }
  for (const message of old) {
    if (matches.has(message.id)) continue;
    const found = next.find((candidate) => !taken.has(candidate.id) && sameRoute(message, candidate) && message.label === candidate.label);
    if (!found) continue;
    matches.set(message.id, found.id);
    taken.add(found.id);
  }
  for (const message of old) {
    const attachments = message.attachments;
    if (!attachments?.length) continue;
    let target = matches.get(message.id);
    if (target === message.id) continue;
    if (!target) {
      const alternatives = next.filter((candidate) => !taken.has(candidate.id) && sameRoute(message, candidate));
      const remaining = old.filter((candidate) => !matches.has(candidate.id) && sameRoute(message, candidate));
      if (alternatives.length === 1 && remaining.length === 1) {
        target = alternatives[0]!.id;
        taken.add(target);
      }
    }
    if (target) after = editMessageAttachments(after, target, () => attachments);
    else advisories.push(`Sequence "${id}": attachments on "${message.label || 'Message'}" could not be matched to a message in the new source.`);
  }
  return after;
}

/**
 * A sequence changed in place, keeping its id and where it stands. `mermaid` replaces what it holds;
 * a participant that stood for a shape still does when it is written under the id the read gave it,
 * so text that was read, edited and sent back loses no link. `links` alone re-links the participants
 * it has. Its box follows what it now holds, as it does in the editor.
 */
function updateSequence(r: Reader, view: DraftDocument, node: DraftNode, set: Json, at: string, ctx: ReturnType<typeof measureContext>, advisories: string[]): DraftDocument | undefined {
  const shapes = new Map(view.nodes.map((n) => [n.id, n]));
  // What a participant may stand for: the shapes of this view, never a card, a boundary or a sequence.
  const elementIds = new Set(view.nodes.filter((n) => n.type !== 'group' && n.type !== 'sequence' && !isCard(n)).map((n) => n.id));
  const current = sequenceOf(node);
  let title = node.text ?? '';
  if (set.title !== undefined) {
    const named = r.text(set.title, `${at}/title`, AGENT_LIMITS.sequenceTitleLength, { required: true, singleLine: true });
    if (named !== undefined) title = named;
  }
  let sequence = current;
  if (set.mermaid !== undefined) {
    const read = readSequenceSource(r, set, at, elementIds, current);
    if (!read) return undefined;
    advisories.push(...unsupportedAdvice(node.id, read.unsupported));
    sequence = linked(keepUnwritten(node, read.sequence), read.links, shapes, node.id, advisories);
    sequence = keepMessageAttachments(current, sequence, node.id, advisories);
    if (current.numberMessages === false) sequence = { ...sequence, numberMessages: false };
    if (set.title === undefined && read.title) title = read.title;
  } else if (set.links !== undefined) {
    // By the id each participant is written under in a read. A null (or a name left out of a
    // whole new map) unlinks: the participant keeps what it is and goes its own way.
    const given = set.links === null ? {} : r.object(set.links, `${at}/links`);
    if (!given) return undefined;
    const alias = aliasesOf(current);
    const byName = new Map(current.participants.map((participant) => [alias.get(participant.id) ?? participant.id, participant.id]));
    const links = new Map<string, string>();
    for (const [name, element] of Object.entries(given)) {
      const participant = byName.get(name);
      if (!participant) r.problems.add('INVALID_REFERENCE', `${at}/links/${name}`, `no participant "${name}" in this sequence; links are keyed by a participant's id in the Mermaid text a read gives`);
      else if (typeof element !== 'string' || !elementIds.has(element)) r.problems.add('INVALID_REFERENCE', `${at}/links/${name}`, `no element "${String(element)}" in this view`);
      else if ([...links.values()].includes(element)) r.problems.add('INVALID_INPUT', `${at}/links/${name}`, `"${element}" already stands in this sequence; one participant per element`);
      else links.set(participant, element);
    }
    if (!r.problems.empty) return undefined;
    const unlinked = { ...current, participants: current.participants.map(({ ref: _ref, ...participant }) => participant) };
    sequence = linked(unlinked, links, shapes, node.id, advisories);
  }
  if (!r.problems.empty) return undefined;
  // The text sent back as it was read, or links it already had: nothing to commit, nothing to undo.
  if (title === (node.text ?? '') && sameValue(sequence, current)) return view;
  const changed = fitSequenceNode(node, { ...node, text: title, sequence }, ctx);
  const kept = new Set(sequence.participants.map((participant) => participant.id));
  const removed = new Set(current.participants.filter((participant) => !kept.has(participant.id)).map((participant) => participant.id));
  return removeParticipantEdges({ ...view, nodes: view.nodes.map((n) => (n.id === node.id ? changed : n)) }, node.id, removed);
}

/** What an update's target is called in a refusal, by the `SET_FIELDS` it takes. */
const SET_TARGET_NAMES: Record<keyof typeof SET_FIELDS, string> = {
  element: 'an element', group: 'a group', note: 'a note', code: 'a code note', label: 'a label', relationship: 'a relationship',
  flow: 'a flow', sequence: 'a sequence', attachment: 'an attachment', openPoint: 'an open point',
};

/** Offer a label correction only when the addressed view has one matching target. */
function labelHint(view: DraftDocument, id: string): string {
  const words = id.trim().toLowerCase();
  if (!words) return '';
  const matches = [
    ...view.nodes.map((node) => ({ id: node.id, text: node.text })),
    ...view.edges.map((edge) => ({ id: edge.id, text: edge.label })),
    ...view.flows.map((flow) => ({ id: flow.id, text: flow.title })),
    ...view.nodes.flatMap((node) => node.attachments ?? []),
    ...view.edges.flatMap((edge) => edge.attachments ?? []),
  ].filter((item) => item.text?.trim().toLowerCase() === words);
  return matches.length === 1 ? `; that is the label of id "${matches[0]!.id}", and an op takes the id` : '';
}

/** Which `SET_FIELDS` a node of each type takes: a card's own fields, or an element's. */
const NODE_FIELDS: Partial<Record<DraftNode['type'], keyof typeof SET_FIELDS>> = { group: 'group', note: 'note', code: 'code', text: 'label', sequence: 'sequence' };

const isCard = (node: DraftNode) => node.type === 'note' || node.type === 'code' || node.type === 'text';

function updateOne(
  r: Reader,
  view: DraftDocument,
  id: string,
  { node, edge, flowIndex, attached }: { node?: DraftNode; edge?: DraftEdge; flowIndex: number; attached?: FoundAttachment },
  set: Json,
  at: string,
  ctx: ReturnType<typeof measureContext>,
  touched: Set<string>,
  advisories: string[],
  direction: LayoutSpec['direction'],
  spell: ClassSpelling,
  scope?: Scope,
): { view: DraftDocument } | undefined {
  if (node?.type === 'sequence') {
    refuseOutOfScope(r, at, outOfScope(scope, [id], 'nodes'));
    if (!r.problems.empty) return undefined;
    const next = updateSequence(r, view, node, set, at, ctx, advisories);
    if (!next) return undefined;
    if (scope && next.flows !== view.flows && next.flows.some((flow, index) => flow !== view.flows[index])) {
      r.problems.add('OUT_OF_SCOPE', at, 'replacing these participants would change a flow, which a captured selection never covers');
      return undefined;
    }
    touched.add(id);
    return { view: next };
  }
  if (node) {
    refuseOutOfScope(r, at, outOfScope(scope, [id], 'nodes'));
    if (!r.problems.empty) return undefined;
    const card = isCard(node);
    const patch: Partial<DraftNode> = {};
    if (set.evidence !== undefined) patch.evidence = set.evidence === null ? undefined : readEvidence(r, set.evidence, `${at}/evidence`, node.evidence);
    const clear = (field: string) => set[field] === null;
    // A note's or a label's words come as text (or label); an element's or a boundary's name as label.
    const textField = set.text !== undefined ? 'text' : set.label !== undefined ? 'label' : undefined;
    if (textField) {
      // A boundary's name is held to the same length a new one is.
      const max = card ? AGENT_LIMITS.noteLength : node.type === 'group' ? AGENT_LIMITS.groupLabelLength : AGENT_LIMITS.labelLength;
      const text = r.text(set[textField], `${at}/${textField}`, max, { required: true, ...(node.type === 'group' ? { singleLine: true } : {}) });
      if (text) Object.assign(patch, { text, textOrigin: 'explicit' });
    }
    if (node.type === 'code') {
      if (set.code !== undefined) {
        const code = r.text(set.code, `${at}/code`, AGENT_LIMITS.codeLength, { required: true, code: true });
        if (code !== undefined) patch.code = code;
      }
      if (set.language !== undefined) {
        const language = r.oneOf(set.language, `${at}/language`, CODE_LANGUAGES);
        if (language) patch.language = language;
      }
    }
    if (clear('description')) patch.description = undefined;
    else if (set.description !== undefined) patch.description = r.text(set.description, `${at}/description`, AGENT_LIMITS.descriptionLength);
    if (clear('technology')) patch.technology = undefined;
    else if (set.technology !== undefined) patch.technology = r.text(set.technology, `${at}/technology`, AGENT_LIMITS.technologyLength, { singleLine: true });
    // A known product moves a kind nobody picked, as typing it in the editor does (`technologyKind.ts`).
    if ('technology' in patch && set.type === undefined) Object.assign(patch, technologyKindPatch(node, patch.technology) ?? {});
    if (set.replicas !== undefined) {
      const replicas = node.type === 'group' ? readClusterCount(r, set.replicas, `${at}/replicas`, typeof set.kind === 'string' ? set.kind : groupKindOf(node.boundaryPreset)) : readReplicas(r, set.replicas, `${at}/replicas`, node.type);
      if (replicas === null) patch.replicas = undefined;
      else if (replicas !== undefined) patch.replicas = replicas;
    }
    if (set.link !== undefined) {
      const link = readLink(r, set.link, `${at}/link`, node.type);
      if (link === null) patch.link = undefined;
      else if (link !== undefined) patch.link = link;
    }
    if (set.proposed !== undefined) {
      const proposed = readProposed(r, set.proposed, `${at}/proposed`, node.type);
      if (proposed === null) patch.proposed = undefined;
      else if (proposed) patch.proposed = proposed;
    }
    if (set.owner !== undefined) {
      const owner = readOwner(r, set.owner, `${at}/owner`, node.type);
      if (owner === null) patch.owner = undefined;
      else if (owner !== undefined) patch.owner = owner;
    }
    // How it stands among others like it: each field as sent, `null` clearing it. A place in a set
    // needs the set, and an order a candidate, read against the element as it will be.
    if (node.type !== 'group') {
      const standing = readStanding(r, set, at, node.type);
      for (const field of ['standsAs', 'standsWith', 'succession', 'successionOrder', 'durability', 'recovery'] as const) {
        const value = standing[field];
        if (value !== undefined) Object.assign(patch, { [field]: value === null ? undefined : value });
      }
      const will = <K extends 'standsWith' | 'succession'>(field: K) => (field in patch ? patch[field] : node[field]);
      if (standing.succession && !will('standsWith')) r.problems.add('INVALID_INPUT', `${at}/succession`, 'says its place in a set, so it needs standsWith: the set it stands in');
      if (standing.successionOrder && will('succession') !== 'candidate') r.problems.add('INVALID_INPUT', `${at}/successionOrder`, 'is the place in line of a candidate (succession: "candidate")');
    }
    if (set.failureDomain !== undefined) {
      if (node.type !== 'group') r.problems.add('UNSUPPORTED', `${at}/failureDomain`, 'failureDomain belongs to a group: what fails together is said of a boundary');
      else {
        const failureDomain = readFailureDomain(r, set.failureDomain, `${at}/failureDomain`);
        if (failureDomain === null) patch.failureDomain = undefined;
        else if (failureDomain !== undefined) patch.failureDomain = failureDomain;
      }
    }
    if (set.links !== undefined) {
      const links = readLinks(r, set.links, `${at}/links`, node.type);
      if (links === null) patch.links = undefined;
      else if (links !== undefined) patch.links = links;
    }
    if (set.classifications !== undefined) {
      const said = readClassifications(r, set.classifications, `${at}/classifications`, spell, node.type);
      if (said === null) patch.classifications = undefined;
      else if (said !== undefined) {
        // Taken away first, so one may be put in the place of another on an element that holds all it can.
        let next = node;
        for (const [dimension, value] of [...said].sort(([, a], [, b]) => Number(a !== null) - Number(b !== null))) {
          const now = withClass(next, dimension, value ?? undefined);
          if (value !== null && classIn(now, dimension) !== value) {
            r.problems.add('LIMIT_EXCEEDED', `${at}/classifications`, `"${id}" has ${LIMITS.maxClassifications} classifications already, as many as one element holds; take one away with null`);
            break;
          }
          next = now;
        }
        patch.classifications = next.classifications;
      }
    }
    if (clear('color')) patch.accent = undefined;
    else if (set.color !== undefined) {
      const accent = r.oneOf<Accent>(set.color, `${at}/color`, ACCENTS);
      if (accent) patch.accent = accent;
    }
    if (set.style !== undefined && node.type === 'text') Object.assign(patch, labelStylePatch(r, set.style, `${at}/style`));
    if (set.type !== undefined) {
      const word = typeof set.type === 'string' ? set.type : '';
      const shape = resolveType(word);
      if (!shape) {
        r.problems.add('UNSUPPORTED_TYPE', `${at}/type`, `unknown type "${word}" — did you mean ${suggestTypes(word).map((s) => `"${s}"`).join(', ')}?`);
      } else if (shape.type !== node.type) {
        r.problems.add('UNSUPPORTED', `${at}/type`, `can't turn a ${node.type} into a ${shape.type}; remove it and add a new element instead`);
      } else {
        Object.assign(patch, shape);
        // A kind the agent names is picked, as in the editor: a later technology no longer moves it.
        if (node.kindOrigin) patch.kindOrigin = undefined;
        if (!shape.deliveryRole && node.deliveryRole) patch.deliveryRole = undefined;
      }
    }
    if (set.kind !== undefined && node.type === 'group') {
      const kind = r.oneOf(set.kind, `${at}/kind`, Object.keys(GROUP_KINDS) as (keyof typeof GROUP_KINDS)[]);
      const preset = kind ? GROUP_KINDS[kind]?.preset : undefined;
      if (preset) {
        patch.boundaryPreset = preset;
        // As a kind changed in the editor: its colour follows while nobody picked one, and only a cluster is counted.
        if (set.color === undefined) Object.assign(patch, accentForKindChange(node, preset));
        if (node.replicas && preset !== 'cluster') patch.replicas = undefined;
      }
    }
    if (set.kind !== undefined && card) {
      const form = r.oneOf(set.kind, `${at}/kind`, NOTE_FORM_NAMES);
      if (form && node.type === 'note' && (NOTE_KIND_NAMES as readonly string[]).includes(form)) patch.noteKind = form as (typeof NOTE_KIND_NAMES)[number];
      else if (form && form !== formOf(node)) {
        r.problems.add('UNSUPPORTED', `${at}/kind`, `a ${CARD_NAMES[node.type as AttachableType]} can't become a ${form === 'code' ? 'code snippet' : form === 'label' ? 'label' : 'note'}; remove it and add a new note of kind "${form}"`);
      }
    }
    // A free card folded onto an element, relationship or boundary — the editor's drag-to-attach,
    // keeping the card's id so it is still the same note to the next request.
    // A note about a relationship rides on it, as one added about it does: it can't stand beside a line.
    if (card && set.attach === undefined && set.near === undefined && typeof set.about === 'string' && view.edges.some((e) => e.id === set.about && e.source !== id && e.target !== id)) set = { ...set, attach: true };
    if (card && set.attach === true) {
      if (set.group !== undefined) r.problems.add('INVALID_INPUT', `${at}/group`, 'an attachment rides on its host; leave group out, or leave attach out to move it into the boundary');
      if (!r.problems.empty) return undefined;
      const host = attachmentHost(r, view, set.about ?? set.near, `${at}/${set.near !== undefined ? 'near' : 'about'}`, node.type as AttachableType);
      if (!host) return undefined;
      if (node.attachments?.length) r.problems.add('UNSUPPORTED', `${at}/attach`, `"${id}" carries attachments of its own; remove them first`);
      const lines = view.edges.filter((e) => e.source === id || e.target === id).map((e) => e.id);
      if (lines.length) r.problems.add('UNSUPPORTED', `${at}/attach`, `"${id}" has connectors (${lines.map((l) => `"${l}"`).join(', ')}) that would go with it; remove them first`);
      if (host.kind === 'edge' && lines.includes(host.id)) r.problems.add('INVALID_REFERENCE', `${at}/about`, `"${host.id}" is one of "${id}"'s own connectors`);
      if (!r.problems.empty) return undefined;
      const folded = { ...node, ...patch } as DraftNode;
      const attachment = createAttachment({
        id,
        type: node.type as AttachableType,
        ...(folded.text !== undefined && node.type !== 'code' ? { text: folded.text } : {}),
        ...(folded.accent ? { accent: folded.accent } : {}),
        ...(folded.noteKind ? { noteKind: folded.noteKind } : {}),
        ...(folded.language ? { language: folded.language } : {}),
        ...(folded.code !== undefined ? { code: folded.code } : {}),
        width: folded.width,
        height: folded.height,
      });
      // The editor's own order: the card goes (with anything that pointed at it), then folds in.
      const without = removeElements(view, [id]);
      const next = host.kind === 'node' ? attachToNode(without, host.id, attachment) : attachToEdge(without, host.id, attachment);
      if (node.parentId) touched.add(node.parentId);
      touched.add(host.id);
      return { view: next };
    }
    // A free card moved beside another element (placement only), or into a boundary (membership).
    const beside = card ? (set.near ?? set.about) : undefined;
    let besideHost: DraftNode | undefined;
    if (beside !== undefined) {
      const target = typeof beside === 'string' ? view.nodes.find((n) => n.id === beside && n.id !== id) : undefined;
      if (target?.type === 'group') set = { ...set, group: target.id };
      else if (target && !isCard(target)) besideHost = target;
      else r.problems.add('INVALID_REFERENCE', `${at}/${set.near !== undefined ? 'near' : 'about'}`, `no element or group "${String(beside)}" in this view`);
    }
    if (set.group !== undefined) {
      if (set.group === null) patch.parentId = undefined;
      else if (typeof set.group === 'string' && view.nodes.some((n) => n.id === set.group && n.type === 'group') && set.group !== id) {
        // Containment stays a tree: a boundary can't move into its own contents.
        let at2: string | undefined = set.group;
        const seen = new Set<string>();
        while (at2 && !seen.has(at2)) {
          if (at2 === id) {
            r.problems.add('CONTAINMENT_CYCLE', `${at}/group`, `"${id}" would end up inside itself`);
            break;
          }
          seen.add(at2);
          at2 = view.nodes.find((n) => n.id === at2)?.parentId;
        }
        // As the editor's own grouping refuses it: past this the next open cuts a grouping link.
        if (!fitsGroupDepth(view, [id], set.group)) {
          r.problems.add('LIMIT_EXCEEDED', `${at}/group`, `boundaries nest at most ${LIMITS.maxGroupDepth} deep, and "${id}", with what it holds, would go past that inside "${set.group}"; put it in a boundary further out`);
        }
        patch.parentId = set.group;
      } else r.problems.add('INVALID_REFERENCE', `${at}/group`, `no group "${String(set.group)}" in this view`);
    }
    if (!r.problems.empty) return undefined;
    let next = updateNode(view, id, patch);
    const updated = next.nodes.find((n) => n.id === id) as DraftNode;
    // Source references are metadata: adding one must not resize or judge a manually sized shape.
    const evidenceOnly = Object.keys(set).every((field) => field === 'evidence');
    // Grow (never shrink) to show new text in full — toward whichever side has room. A code card and a
    // label grow to their content the way a paste sizes a new card; neither ever shrinks.
    if (updated.type !== 'group' && !evidenceOnly) {
      const sized =
        updated.type === 'code'
          ? patch.code !== undefined ? naturalCodeSize(updated.code ?? '', ctx) : updated
          : updated.type === 'text'
            ? patch.text !== undefined || set.style !== undefined ? naturalTextSize(updated, updated.text ?? '', ctx, { width: 40, height: DEFAULTS.textHeight }) : updated
            : sizeToFit(updated, ctx);
      if (sized.width > updated.width || sized.height > updated.height) {
        next = updateNode(next, id, grownInPlace(next, updated, Math.max(sized.width, updated.width), Math.max(sized.height, updated.height)));
      }
    }
    // A new kind re-derives the connectors inference owns, exactly as a kind change in the inspector does.
    if (set.type !== undefined || 'technology' in patch || 'boundaryPreset' in patch) {
      const byId = new Map(next.nodes.map((n) => [n.id, n]));
      for (const edge of next.edges) {
        if ((edge.source !== id && edge.target !== id) || !isEligibleForReinference(edge)) continue;
        const rel = holdsTheOther(byId.get(edge.source) as DraftNode, byId.get(edge.target) as DraftNode, next.nodes) ? undefined : inferRelationship(byId.get(edge.source) as DraftNode, byId.get(edge.target) as DraftNode);
        next = updateEdge(next, edge.id, { semantic: rel?.semantic, kind: rel?.kind, semanticsOrigin: rel?.semantic ? 'inferred' : undefined });
      }
    }
    if (besideHost) {
      const moved = placeBeside(next, id, besideHost, direction);
      if (moved) next = moved;
      else r.problems.add('LAYOUT_CONSTRAINED', `${at}/near`, `there is no free space beside "${besideHost.id}" for this note; nothing else is moved to make some`);
    }
    const inCard = typeof set.group === 'string' && set.group !== node.parentId ? putInCard(next, id, set.group, ctx) : undefined;
    if (inCard) next = inCard;
    else if (card && typeof set.group === 'string' && set.group !== node.parentId) next = placeInGroup(next, id, set.group);
    else if (patch.parentId !== undefined || set.group !== undefined) next = fitGroups(node.parentId && !card ? outOfBoundary(next, id, node.parentId) : next, id);
    if (set.collapsed !== undefined) {
      const now = next.nodes.find((n) => n.id === id) as DraftNode;
      const collapsed = r.bool(set.collapsed, `${at}/collapsed`);
      if (now.type !== 'group') r.problems.add('UNSUPPORTED', `${at}/collapsed`, 'collapsed belongs to a group: a boundary drawn as one shape that says what it holds');
      else if (collapsed !== undefined) {
        const drawn = setCollapsed(next, now, collapsed, ctx);
        if ('code' in drawn) r.problems.add(drawn.code, `${at}/collapsed`, drawn.message);
        // Opened where something stands now, what is past it moved along.
        else next = touchedBy(next, drawn, touched);
      }
      if (!r.problems.empty) return undefined;
    }
    if (!evidenceOnly) touched.add(id);
    return { view: next };
  }
  if (edge) {
    refuseOutOfScope(r, at, outOfScope(scope, [id], 'edges'));
    if (!r.problems.empty) return undefined;
    const patch: Partial<DraftEdge> = {};
    if (set.evidence !== undefined) patch.evidence = set.evidence === null ? undefined : readEvidence(r, set.evidence, `${at}/evidence`, edge.evidence);
    if (set.proposed !== undefined) {
      const proposed = readProposed(r, set.proposed, `${at}/proposed`);
      if (proposed === null) patch.proposed = undefined;
      else if (proposed) patch.proposed = proposed;
    }
    if (set.label === null) patch.label = undefined;
    else if (set.label !== undefined) patch.label = r.text(set.label, `${at}/label`, AGENT_LIMITS.relationshipLabelLength, { singleLine: true });
    if (set.semantic !== undefined) {
      const semantic = r.oneOf(set.semantic, `${at}/semantic`, EDGE_SEMANTICS);
      if (set.semantic === null) Object.assign(patch, { semantic: undefined, semanticsOrigin: 'explicit' });
      else if (semantic) Object.assign(patch, { semantic, semanticsOrigin: 'explicit' });
    }
    if (set.kind !== undefined) {
      const kind = r.oneOf(set.kind, `${at}/kind`, CONNECTOR_KINDS);
      if (set.kind === null) Object.assign(patch, { kind: undefined, semanticsOrigin: 'explicit' });
      else if (kind) Object.assign(patch, { kind, semanticsOrigin: 'explicit' });
    }
    if (set.directed !== undefined) patch.directed = r.bool(set.directed, `${at}/directed`) ?? edge.directed;
    if (set.async !== undefined) patch.async = r.bool(set.async, `${at}/async`) || undefined;
    if (set.condition === null) patch.condition = undefined;
    else if (set.condition !== undefined) patch.condition = r.text(set.condition, `${at}/condition`, 120, { singleLine: true });
    if (set.color === null) patch.accent = undefined;
    else if (set.color !== undefined) {
      const accent = r.oneOf<Accent>(set.color, `${at}/color`, ACCENTS);
      if (accent) patch.accent = accent;
    }
    if (set.lineStyle !== undefined) {
      const style = r.oneOf(set.lineStyle, `${at}/lineStyle`, LINE_STYLE_NAMES);
      if (style) patch.routing = LINE_STYLES[style];
    }
    const response = readResponse(r, set.response, `${at}/response`);
    const attempts = readDeliveryAttempts(r, set.deliveryAttempts, `${at}/deliveryAttempts`);
    const ends = readEnds(r, view, edge, set, at, patch.semantic ?? edge.semantic);
    if (!r.problems.empty) return undefined;
    // Re-pointed first, as the editor's reconnect is: what the relationship now connects decides what
    // its inferred meaning is, and whether a reply line or delivery attempts belong on it.
    const next = ends ? repoint(view, edge, ends, direction, ctx) : view;
    const current = next.edges.find((e) => e.id === id) as DraftEdge;
    const byId = new Map(next.nodes.map((n) => [n.id, n]));
    if (patch.semantic) {
      const probe = connectorFor({ id, from: current.source, to: current.target, semantic: patch.semantic }, byId.get(current.source) as DraftNode, byId.get(current.target) as DraftNode, advisories);
      if (probe.semantic !== patch.semantic) {
        patch.semantic = current.semantic;
        delete patch.semanticsOrigin;
      }
    }
    // A behaviour the pairing doesn't offer is refused, as the inspector never offers it and a new
    // relationship's would not be kept (`connectorFor`).
    if (patch.kind) {
      const offered = capabilityFor(categoryOf(byId.get(current.source) as DraftNode), categoryOf(byId.get(current.target) as DraftNode));
      if (offered && offered.behaviors.length > 0 && !offered.behaviors.includes(patch.kind)) {
        r.problems.add('UNSUPPORTED', `${at}/kind`, `behaviour "${patch.kind}" isn't offered between these two; this pairing takes ${offered.behaviors.map((b) => `"${b}"`).join(', ')}`);
      }
    }
    const finalSemantic = 'semantic' in patch ? patch.semantic : current.semantic;
    if (finalSemantic !== 'compensates') {
      if (set.compensationFor !== undefined || set.compensationVisible !== undefined || set.compensationName !== undefined || set.compensationProtocol !== undefined || set.compensationDescription !== undefined) {
        r.problems.add('INVALID_INPUT', at, 'counteraction fields require semantic "compensates"');
      }
      if (current.semantic === 'compensates') Object.assign(patch, {
        compensationFor: undefined, compensationVisible: undefined, compensationName: undefined,
        compensationProtocol: undefined, compensationDescription: undefined,
      });
    } else {
      if (set.compensationFor !== undefined) {
        if (set.compensationFor === null) {
          patch.compensationFor = undefined;
          patch.compensationVisible = undefined;
        } else {
          const parent = typeof set.compensationFor === 'string' ? next.edges.find((candidate) => candidate.id === set.compensationFor) : undefined;
          if (!parent || parent.id === id || parent.semantic === 'compensates') r.problems.add('INVALID_REFERENCE', `${at}/compensationFor`, 'must name a different, non-compensation relationship in this view');
          else patch.compensationFor = parent.id;
        }
      }
      if (set.compensationVisible !== undefined) {
        if (!('compensationFor' in patch ? patch.compensationFor : current.compensationFor)) r.problems.add('INVALID_INPUT', `${at}/compensationVisible`, 'requires compensationFor');
        else patch.compensationVisible = r.bool(set.compensationVisible, `${at}/compensationVisible`);
      } else if (patch.compensationFor && !current.compensationFor) patch.compensationVisible = true;
      if (set.compensationName !== undefined) patch.compensationName = set.compensationName === null ? undefined : r.text(set.compensationName, `${at}/compensationName`, LIMITS.maxCompensationNameLength, { singleLine: true });
      if (set.compensationProtocol !== undefined) patch.compensationProtocol = set.compensationProtocol === null ? undefined : r.oneOf(set.compensationProtocol, `${at}/compensationProtocol`, ['http', 'calls', 'grpc'] as const);
      if (set.compensationDescription !== undefined) patch.compensationDescription = set.compensationDescription === null ? undefined : r.text(set.compensationDescription, `${at}/compensationDescription`, LIMITS.maxDescriptionLength);
    }
    // The reply line of a synchronous call — the inspector's "Show response path" and its label.
    if (response === null) Object.assign(patch, { hasResponse: undefined, response: undefined, semanticsOrigin: 'explicit' });
    else if (response !== undefined) {
      const kind = 'kind' in patch ? patch.kind : current.kind;
      const sync = isSyncPairing(resolveTransparentCategory(next, current.source, 'source'), resolveTransparentCategory(next, current.target, 'target')) && (kind === undefined || kind === 'sync');
      if (!sync && !current.hasResponse) {
        r.problems.add('UNSUPPORTED', `${at}/response`, 'a reply line belongs to a synchronous call: a person or a service calling a service, with no behaviour or "sync"');
      } else {
        if (!current.hasResponse) Object.assign(patch, { hasResponse: true, semanticsOrigin: 'explicit' });
        patch.response = response === true ? undefined : response;
      }
    }
    if (attempts === null) patch.deliveryAttempts = undefined;
    else if (attempts !== undefined) {
      const semantic = 'semantic' in patch ? patch.semantic : current.semantic;
      if (semantic !== 'deadLetters') r.problems.add('UNSUPPORTED', `${at}/deliveryAttempts`, 'delivery attempts belong to a dead-letter route (semantic "deadLetters")');
      else patch.deliveryAttempts = attempts;
    }
    const meant = { semantic: 'semantic' in patch ? patch.semantic : current.semantic };
    if (set.replicationMode === null) patch.replicationMode = undefined;
    else if (set.replicationMode !== undefined) {
      const mode = r.oneOf(set.replicationMode, `${at}/replicationMode`, REPLICATION_MODES);
      if (mode && !copiesData(meant)) r.problems.add('UNSUPPORTED', `${at}/replicationMode`, 'replicationMode belongs to a relationship that copies data (semantic "replicates", "syncs" or "cdc")');
      else if (mode) patch.replicationMode = mode;
    }
    if (set.delivery === null) patch.delivery = undefined;
    else if (set.delivery !== undefined) {
      const delivery = r.oneOf(set.delivery, `${at}/delivery`, DELIVERY_GUARANTEES);
      if (delivery && !handsMessages(meant, byId.get(current.source), byId.get(current.target))) r.problems.add('UNSUPPORTED', `${at}/delivery`, 'delivery belongs to a queue, topic or stream handing messages to what processes them');
      else if (delivery) patch.delivery = delivery;
    }
    if (!r.problems.empty) return undefined;
    if (!Object.keys(set).every((field) => field === 'evidence')) touched.add(id);
    return { view: updateEdge(next, id, patch) };
  }
  if (flowIndex >= 0) {
    // Same reasoning as the flow-removal branch above: no scope can ever contain a flow id.
    if (scope) {
      refuseOutOfScope(r, at, [id]);
      return undefined;
    }
    const existing = view.flows[flowIndex] as DraftFlow;
    const flow: DraftFlow = { ...existing };
    if (set.title !== undefined) {
      const title = r.text(set.title, `${at}/title`, AGENT_LIMITS.flowTitleLength, { required: true, singleLine: true });
      const clash = view.flows.find((f) => f.id !== id && title && sameTitle(f.title, title));
      if (clash) r.problems.add('DUPLICATE_FLOW', `${at}/title`, `another flow is already called "${clash.title}" (id "${clash.id}")`);
      if (title) flow.title = title;
    }
    if (set.color === null) delete flow.accent;
    else if (set.color !== undefined) {
      const accent = r.oneOf<Accent>(set.color, `${at}/color`, ACCENTS);
      if (accent) flow.accent = accent;
    }
    // Steps are only rebuilt when given — and even then each keeps its id, its extra highlights and
    // its camera when its relationship is still there, so a small edit never resets a flow's details.
    if (set.buildUp !== undefined) {
      const buildUp = r.bool(set.buildUp, `${at}/buildUp`);
      if (buildUp) flow.buildUp = true;
      else if (buildUp === false) delete flow.buildUp;
    }
    if (set.steps !== undefined) {
      const steps = flowStepsFor(r, set.steps, `${at}/steps`, existing, lightableIn(view), view.nodes);
      if (steps) flow.steps = steps;
    }
    if (set.variantOf === null) delete flow.variantOf;
    else if (set.variantOf !== undefined) {
      const variantOf = typeof set.variantOf === 'string' ? set.variantOf : undefined;
      const target = variantOf && variantOf !== id ? view.flows.find((f) => f.id === variantOf) : undefined;
      if (!target || target.variantOf !== undefined) {
        r.problems.add('INVALID_REFERENCE', `${at}/variantOf`, `must be another flow in this view that is not itself a variant`);
      } else if (view.flows.some((f) => f.variantOf === id)) {
        r.problems.add('INVALID_REFERENCE', `${at}/variantOf`, `a flow with variants of its own cannot become a variant`);
      } else {
        flow.variantOf = variantOf;
      }
    }
    if (!r.problems.empty) return undefined;
    const flows = [...view.flows];
    flows[flowIndex] = flow;
    touched.add(id);
    return { view: { ...view, flows } };
  }
  if (attached) {
    refuseOutOfScope(r, at, outOfScope(scope, [attached.hostId], attached.kind === 'node' ? 'nodes' : 'edges'));
    if (!r.problems.empty) return undefined;
    return updateAttachmentOp(r, view, attached, set, at, touched, direction);
  }
  return undefined;
}

/**
 * Where a shape that needs to be bigger goes: kept by one corner (or its centre) so it grows into
 * free space rather than over a neighbour. The shape being edited changes footprint either way; no
 * *other* shape moves. When every way is blocked it grows from its top-left corner and the quality
 * check refuses the result (`LAYOUT_CONSTRAINED`) — a person's arrangement is theirs to change.
 */
function grownInPlace(view: DraftDocument, node: DraftNode, width: number, height: number): Pick<DraftNode, 'x' | 'y' | 'width' | 'height'> {
  const mine = new Set<string>();
  let at = node.parentId;
  while (at && !mine.has(at)) {
    mine.add(at);
    at = view.nodes.find((n) => n.id === at)?.parentId;
  }
  const others = view.nodes.filter((n) => n.id !== node.id && !mine.has(n.id));
  const MARGIN = 12;
  const clear = (x: number, y: number) =>
    others.every((n) => x + width + MARGIN <= n.x || n.x + n.width + MARGIN <= x || y + height + MARGIN <= n.y || n.y + n.height + MARGIN <= y);
  const dx = node.width - width;
  const dy = node.height - height;
  const candidates = [
    { x: node.x, y: node.y },
    { x: node.x + dx / 2, y: node.y + dy / 2 },
    { x: node.x + dx, y: node.y },
    { x: node.x, y: node.y + dy },
    { x: node.x + dx, y: node.y + dy },
  ].map((c) => ({ x: Math.round(c.x), y: Math.round(c.y) }));
  const chosen = candidates.find((c) => clear(c.x, c.y)) ?? candidates[0]!;
  return { ...chosen, width, height };
}

/**
 * The parts one add's new elements are placed as: each set of new elements that are connected to one
 * another, in the order the existing elements they hang off stand along the reading direction.
 *
 * An add was placed as one block beside the one element it connected to most. Three new shapes for
 * three different elements (a cache for the app, a provider and a queue for the API) were laid out
 * as a row of strangers and set down wherever a row that long was free, a screen away from all
 * three, with a connector trailing back to each.
 */
function partsOf(view: DraftDocument, room: RoomSpec, direction: LayoutSpec['direction']): RoomSpec[] {
  const fresh = [...room.nodes.map((n) => n.id), ...room.groups.map((g) => g.id)];
  if (fresh.length < 2 || view.nodes.length === 0) return [room];
  const existing = new Map(view.nodes.map((n) => [n.id, n]));
  const leader = new Map(fresh.map((id) => [id, id]));
  const find = (id: string): string => {
    let at = id;
    while (leader.get(at) !== at) at = leader.get(at) as string;
    return at;
  };
  const join = (a: string, b: string | undefined) => {
    if (b !== undefined && leader.has(a) && leader.has(b)) leader.set(find(a), find(b));
  };
  for (const e of room.relationships) join(e.from, e.to);
  for (const n of room.nodes) join(n.id, n.group);
  for (const g of room.groups) join(g.id, g.parent);

  // Each connected set's host: the existing element most of its connectors run to. Between equals,
  // the one that feeds it (the set goes downstream of what calls it), then by id.
  const reach = new Map<string, Map<string, { count: number; feeds: number }>>();
  const loose: RoomSpec['relationships'] = [];
  for (const e of room.relationships) {
    const inside = leader.has(e.from) ? e.from : leader.has(e.to) ? e.to : undefined;
    if (inside === undefined) {
      loose.push(e);
      continue;
    }
    const outside = inside === e.from ? e.to : e.from;
    if (leader.has(outside) || !existing.has(outside)) continue;
    const hosts = reach.get(find(inside)) ?? new Map<string, { count: number; feeds: number }>();
    const host = hosts.get(outside) ?? { count: 0, feeds: 0 };
    hosts.set(outside, { count: host.count + 1, feeds: host.feeds + (outside === e.from ? 1 : 0) });
    reach.set(find(inside), hosts);
  }
  const hostOf = (set: string) =>
    [...(reach.get(set) ?? [])].sort((a, b) => b[1].count - a[1].count || b[1].feeds - a[1].feeds || (a[0] < b[0] ? -1 : 1))[0]?.[0];

  // One part per connected set, each placed in turn: a second new target of one service finds the
  // first already there and joins it (`addBlock`'s line), as a row of that service's targets. Laid
  // out together they were two strangers side by side along the flow, one reading as the other's.
  const blocks = new Map<string, { host?: string; ids: Set<string> }>();
  for (const id of fresh) {
    const set = find(id);
    const host = hostOf(set);
    const block = blocks.get(set) ?? { ...(host ? { host } : {}), ids: new Set<string>() };
    block.ids.add(id);
    blocks.set(set, block);
  }
  if (blocks.size < 2 && !loose.length) return [room];
  const along = (block: { host?: string }) => {
    const host = block.host ? existing.get(block.host) : undefined;
    return host ? (direction === 'right' ? host.x : host.y) : Number.POSITIVE_INFINITY;
  };
  const ordered = [...blocks.values()].sort((a, b) => along(a) - along(b));
  const empty = { flows: [], notes: [], sequences: [] };
  const parts: RoomSpec[] = ordered.map((block) => ({
    ...room,
    ...empty,
    nodes: room.nodes.filter((n) => block.ids.has(n.id)),
    groups: room.groups.filter((g) => block.ids.has(g.id)),
    relationships: room.relationships.filter((e) => block.ids.has(e.from) || block.ids.has(e.to)),
  }));
  // Connectors between elements that were both there already belong to no block.
  if (loose.length) parts.push({ ...room, ...empty, nodes: [], groups: [], relationships: loose });
  // Flows, notes and sequences may be about anything this add brought: they go in once it is all there.
  const last = parts[parts.length - 1] as RoomSpec;
  parts[parts.length - 1] = { ...last, flows: room.flows, notes: room.notes, sequences: room.sequences };
  return parts;
}

/**
 * Adds new elements without moving existing ones, each part of them (`partsOf`) beside the existing
 * element it belongs with.
 */
function addToView(
  view: DraftDocument,
  room: RoomSpec,
  layout: LayoutSpec,
  ctx: ReturnType<typeof measureContext>,
  touched: Set<string>,
  advisories: string[],
  madeRoom: MadeRoom[] = [],
): DraftDocument {
  let next = view;
  for (const part of partsOf(view, room, layout.direction)) next = addBlock(next, part, layout, ctx, touched, advisories, madeRoom);
  return next;
}

/** One place to try a new part: beside `host`, reading `direction`. */
interface Attempt {
  host?: string;
  direction: LayoutSpec['direction'];
  /** Only straight ahead of the host, on its line (`placeBlock`'s `ahead`). */
  squarely?: boolean;
  /** Only on the end of the line the host's other targets stand in: past `node`, or before it. */
  beside?: { node: DraftNode; before: boolean; gap: number };
  /** The view with a gap opened for the part (`roomFor`): it is placed in this, not in the view as it was. */
  room?: DraftDocument;
  /** The part is laid out across the reading direction though it is placed along it: a step with
   *  something hanging off it goes into a path with the step on the line and the rest beside it. */
  turned?: boolean;
}

/** How far an add may slide what is past a new step to make room for it: further is an arrange. */
const MOST_ROOM = 480;

/**
 * Adds one part of an add: laid out on its own, then placed as one block beside the existing
 * element it connects to most — inside that element's boundary when the new elements belong there,
 * which grows to hold them.
 */
function addBlock(
  view: DraftDocument,
  room: RoomSpec,
  layout: LayoutSpec,
  ctx: ReturnType<typeof measureContext>,
  touched: Set<string>,
  advisories: string[],
  madeRoom: MadeRoom[],
): DraftDocument {
  const existingIds = new Set(view.nodes.map((n) => n.id));
  const newIds = new Set([...room.nodes.map((n) => n.id), ...room.groups.map((g) => g.id), ...room.notes.map((n) => n.id), ...room.sequences.map((s) => s.id)]);
  const inner = room.relationships.filter((e) => newIds.has(e.from) && newIds.has(e.to));
  const bridging = room.relationships.filter((e) => !(newIds.has(e.from) && newIds.has(e.to)));
  // New elements — and new boundaries nested in one — that belong to an existing boundary are laid
  // out as its (virtual) contents. A new boundary was left out of this, so it kept its parent but was
  // placed beside that parent like any loose block, and the add was refused as spilling out of it.
  const intoExisting: { id: string; group: string }[] = [
    ...room.nodes.flatMap((n) => (n.group && existingIds.has(n.group) ? [{ id: n.id, group: n.group }] : [])),
    ...room.groups.flatMap((g) => (g.parent && existingIds.has(g.parent) ? [{ id: g.id, group: g.parent }] : [])),
  ];
  const hostGroup = intoExisting[0]?.group;
  // One add places its new elements as one block, so into one existing boundary at most. Elements
  // naming a second one used to land silently in the first.
  const boundaries = [...new Set(intoExisting.map((n) => n.group))];
  if (boundaries.length > 1) {
    throw new AgentError('UNSUPPORTED', `One add op can place new elements into one existing boundary, not ${boundaries.length} (${boundaries.map((g) => `"${g}"`).join(', ')}). Use one add op per boundary; they can go in the same request.`);
  }
  const spec: RoomSpec = {
    ...room,
    // Explicit placement and routing are applied once the block is in the view (`applyUpdate`): they
    // may name what was already there.
    nodes: room.nodes.map(({ place: _place, ...n }) => (n.group && existingIds.has(n.group) ? { ...n, group: undefined } : n)) as RoomSpec['nodes'],
    groups: room.groups.map(({ parent, ...g }) => (parent && !existingIds.has(parent) ? { ...g, parent } : g)),
    relationships: inner.map(({ route: _route, ...e }) => e),
    flows: [],
    notes: [],
    sequences: [],
  };
  // Into an empty view, the flows that come with it say what the main path is (see `arrangeFreshRoom`).
  const fresh = view.nodes.length === 0 && bridging.length === 0;
  // Laid out along the direction it is placed in: tried across the flow, a part of two is turned
  // too, where it used to be set down across the flow still standing along it.
  const hasBlock = spec.nodes.length > 0 || spec.groups.length > 0;
  const blocks = new Map<LayoutSpec['direction'], PlacedRoom>();
  const blockFor = (direction: LayoutSpec['direction']): PlacedRoom | undefined => {
    if (!hasBlock) return undefined;
    let made = blocks.get(direction);
    if (!made) {
      const turned = { ...layout, direction };
      made = fresh ? arrangeFreshRoom({ ...spec, flows: room.flows }, turned, ctx) : placeRoom(spec, turned, ctx);
      blocks.set(direction, made);
    }
    return made;
  };
  // The existing elements the new part connects to, most connections first: where it may go.
  const weight = new Map<string, number>();
  const feeds = new Map<string, number>();
  for (const e of bridging) {
    const outside = existingIds.has(e.from) ? e.from : e.to;
    weight.set(outside, (weight.get(outside) ?? 0) + 1);
    if (outside === e.from && newIds.has(e.to)) feeds.set(outside, (feeds.get(outside) ?? 0) + 1);
  }
  // Between equals, the one that feeds the new part: it goes downstream of what calls it. By id
  // alone, a gateway added between an app and its API was hosted by the API (a before w) and set
  // down upstream of it, behind the app that calls it.
  const hosts = [...weight.entries()].sort((a, b) => b[1] - a[1] || (feeds.get(b[0]) ?? 0) - (feeds.get(a[0]) ?? 0) || (a[0] < b[0] ? -1 : 1)).map(([id]) => id);

  /** The words on each connector between the new part and what was there, as big as they are drawn. */
  const wordsBetween = (lookup: ReadonlyMap<string, DraftNode>) => bridging.flatMap((e) => {
    const s = lookup.get(e.from);
    const t = lookup.get(e.to);
    return s && t ? [edgeLabelSize(connectorFor(e, s, t, []), s, t, ctx)] : [];
  });

  /** Whether the new part feeds `host` more than it is fed by it: it then goes upstream of it. */
  const feedsHost = (host: string | undefined) => bridging.filter((e) => e.to === host).length > bridging.filter((e) => e.from === host).length;

  /**
   * The ends of the line `host`'s other targets stand in (its callers, for a part that feeds it):
   * the nearest ones ahead of it that share a stretch of the reading direction. The end the host
   * stands nearer comes first, so the line stays under it.
   */
  const lineEnds = (host: string): NonNullable<Attempt['beside']>[] => {
    const hostNode = view.nodes.find((n) => n.id === host);
    if (!hostNode) return [];
    const upstream = feedsHost(host);
    const right = layout.direction === 'right';
    const start = (n: DraftNode) => (right ? n.x : n.y);
    const end = (n: DraftNode) => (right ? n.x + n.width : n.y + n.height);
    const across = (n: DraftNode) => (right ? n.y + n.height / 2 : n.x + n.width / 2);
    const byId = new Map(view.nodes.map((n) => [n.id, n]));
    const ahead = [
      ...new Set(
        view.edges
          .filter((e) => (upstream ? e.target : e.source) === host)
          .map((e) => byId.get(upstream ? e.source : e.target))
          .filter((n): n is DraftNode => !!n && n.id !== host && n.type !== 'group' && (upstream ? end(n) <= start(hostNode) : start(n) >= end(hostNode))),
      ),
    ];
    if (!ahead.length) return [];
    const nearest = ahead.reduce((a, b) => (Math.abs(start(b) - start(hostNode)) < Math.abs(start(a) - start(hostNode)) ? b : a));
    const line = ahead.filter((n) => start(n) < end(nearest) && end(n) > start(nearest)).sort((a, b) => across(a) - across(b));
    const first = line[0] as DraftNode;
    const last = line[line.length - 1] as DraftNode;
    // As far apart as the line's own shapes stand, within reason; a line of one is given the usual gap.
    const second = line[line.length - 2];
    const between = second ? (right ? last.y - second.y - second.height : last.x - second.x - second.width) : spacingOf(layout).sibling;
    const gap = Math.max(32, Math.min(120, Math.round(between)));
    const ends = [{ node: last, before: false, gap }, { node: first, before: true, gap }];
    return across(hostNode) < (across(first) + across(last)) / 2 ? ends.reverse() : ends;
  };

  /**
   * The view with a gap opened for a step put into a path, or nothing when the part is not one.
   *
   * A part is a step when `host` calls it and it calls an element that was already there, ahead of
   * the host along the reading direction and on its line. Between two shapes a caption apart there
   * is no room for it, and since nothing that exists moves for an add, it was set down beside the
   * path with the path doubling back through it: a gateway added between an app and its API stood
   * above the API. Everything from the element ahead onward slides along by what the step needs
   * (`makeRoom`: the editor's own Make room, which stretches a boundary the line passes through
   * and stops at a position-locked shape), and the step goes in the gap, on the host's line.
   * Nothing is laid out again.
   */
  const roomFor = (host: string): { room: DraftDocument; turned: boolean } | undefined => {
    const from = view.nodes.find((n) => n.id === host);
    if (!hasBlock || !from || feedsHost(host)) return undefined;
    const right = layout.direction === 'right';
    const start = (n: DraftNode) => (right ? n.x : n.y);
    const end = (n: DraftNode) => (right ? n.x + n.width : n.y + n.height);
    const level = (n: DraftNode) => (right ? lineOf(n).y : lineOf(n).x);
    const deep = (n: DraftNode) => (right ? n.height : n.width);
    const byId = new Map(view.nodes.map((n) => [n.id, n]));
    // What the part goes on to call, among what was there: the nearest ahead of the host, on its line.
    const ahead = bridging
      .filter((e) => newIds.has(e.from) && existingIds.has(e.to) && e.to !== host)
      .map((e) => byId.get(e.to))
      .filter((n): n is DraftNode => !!n && n.type !== 'group' && start(n) >= end(from) && Math.abs(level(n) - level(from)) <= Math.max(deep(n), deep(from)) / 2)
      .sort((a, b) => start(a) - start(b))[0];
    if (!ahead) return undefined;
    // The step itself is what stands between the two: every new shape on the way from the host to
    // the element ahead. Anything else the part brings (what the step calls on the side) hangs
    // across the flow, so the part is laid out across it and only the step is on the line.
    const onward = new Map<string, string[]>();
    for (const e of room.relationships) onward.set(e.from, [...(onward.get(e.from) ?? []), e.to]);
    const reaches = (id: string, seen = new Set<string>()): boolean =>
      id === ahead.id || (!seen.has(id) && newIds.has(id) && (seen.add(id), (onward.get(id) ?? []).some((next) => reaches(next, seen))));
    const turned = spec.nodes.some((n) => !reaches(n.id));
    const block = blockFor(turned ? (right ? 'down' : 'right') : layout.direction) as PlacedRoom;
    const along = right ? Math.max(...block.nodes.map((n) => n.x + n.width)) - Math.min(...block.nodes.map((n) => n.x)) : Math.max(...block.nodes.map((n) => n.y + n.height)) - Math.min(...block.nodes.map((n) => n.y));
    // A caption's gap before the step and one after, as an arrangement leaves between two shapes.
    const lookup = new Map([...view.nodes, ...block.nodes].map((node) => [node.id, node]));
    const gap = gapForWords(wordsBetween(lookup))[right ? 'x' : 'y'];
    const delta = Math.round(along + gap * 2 - (start(ahead) - end(from)));
    if (delta <= 0 || delta > MOST_ROOM) return undefined;
    const axis = right ? 'x' : 'y';
    const next = makeRoom(view, { axis, at: start(ahead), delta });
    const moved = next.nodes.find((n) => n.id === ahead.id);
    // Cut short by a locked shape: half a gap is no gap, and the part goes beside as it used to.
    if (!moved || start(moved) - start(ahead) < delta) {
      // The locked shapes that stopped it, where they can be told; any locked shape only when not.
      const inTheWay = lockedInTheWay(view, axis, start(ahead), delta);
      const held = (inTheWay.length ? inTheWay : view.nodes.filter((n) => n.held === true)).map((n) => `"${n.text?.trim() || n.id}"`);
      if (held.length) advisories.push(`No room was made for the new step between "${from.text?.trim() || from.id}" and "${ahead.text?.trim() || ahead.id}": ${held.slice(0, 3).join(', ')} ${held.length > 1 ? 'are' : 'is'} position-locked and would not move. It was placed beside the path; Unlock position, in ⌘K, frees ${held.length > 1 ? 'them' : 'it'}.`);
      return undefined;
    }
    return { room: next, turned };
  };

  /**
   * The new part set beside its host (reading `direction`), and every connector to it anchored.
   * `undefined` when the attempt names one spot (`squarely`, `beside`) and it is taken.
   */
  const placeWith = (attempt: Attempt, notes: string[]): DraftDocument | undefined => {
    const { host, direction } = attempt;
    const base = attempt.room ?? view;
    const block = blockFor(attempt.turned ? (direction === 'right' ? 'down' : 'right') : direction);
    const placedNodes: DraftNode[] = [];
    if (block) {
      const hostNode = host ? base.nodes.find((n) => n.id === host) : undefined;
      const minX = Math.min(...block.nodes.map((n) => n.x));
      const minY = Math.min(...block.nodes.map((n) => n.y));
      const size = { width: Math.max(...block.nodes.map((n) => n.x + n.width)) - minX, height: Math.max(...block.nodes.map((n) => n.y + n.height)) - minY };
      const gap = gapForWords(wordsBetween(new Map([...base.nodes, ...block.nodes].map((node) => [node.id, node]))));
      const touching = bridging.filter((e) => e.from === host || e.to === host).map((e) => block.nodes.find((n) => n.id === (e.from === host ? e.to : e.from)))[0];
      const meets = touching ? lineOf(touching) : undefined;
      const lead = meets && { x: meets.x - minX, y: meets.y - minY };
      const spot = attempt.beside
        ? // On the end of the line its host's other targets stand in, across the flow, level with them.
          placeBlock(base, attempt.beside.node, size, direction === 'right' ? 'down' : 'right', hostGroup, attempt.beside.gap, attempt.beside.before, [], lead, 'ahead')
        : hostNode
          ? placeBlock(base, hostNode, size, direction, hostGroup, gap, feedsHost(host), [], lead, attempt.squarely ? 'ahead' : 'square')
          : undefined;
      if (!spot && (attempt.beside || attempt.squarely)) return undefined;
      // Level with the row it joins; a gap that was opened for it is shared out evenly already.
      const level = spot && lead && hostNode && !attempt.beside && !attempt.room ? levelWithRow(base, hostNode, size, direction, spot, lead, hostGroup) : spot;
      const origin = level ?? freeOriginFor(base, size);
      for (const n of block.nodes) {
        const moved = { ...n, x: Math.round(n.x - minX + origin.x), y: Math.round(n.y - minY + origin.y) };
        if (!moved.parentId && hostGroup && intoExisting.some((s) => s.id === n.id)) moved.parentId = hostGroup;
        placedNodes.push(moved);
      }
    }
    let candidate: DraftDocument = { ...base, nodes: [...base.nodes, ...placedNodes], edges: [...base.edges, ...(block?.edges.map((e) => ({ ...e })) ?? [])] };
    if (hostGroup) candidate = fitGroups(candidate, intoExisting[0]?.id as string);
    // Connectors between new and existing elements, anchored from where both ended up.
    const byId = new Map(candidate.nodes.map((n) => [n.id, n]));
    const cross = bridging.map((e) => connectorFor(e, byId.get(e.from) as DraftNode, byId.get(e.to) as DraftNode, notes));
    const rects = new Map(candidate.nodes.map((n) => [n.id, anchorRectOf(n)]));
    const anchors = assignAnchors(cross, rects, direction);
    for (const e of cross) Object.assign(e, anchors.get(e.id) ?? {});
    repairAnchors(cross, candidate.nodes, captionSizer(candidate.nodes, ctx), [...candidate.edges, ...cross]);
    return { ...candidate, edges: [...candidate.edges, ...cross] };
  };

  // Where the new part may go, best first. Straight ahead of the element it connects to most, on
  // its line. Failing that, on the end of the line that element's other targets already stand in:
  // a third subscriber goes beside the two that are there, not round the back of the topic. Then
  // anywhere beside it (`placeBlock`), across the reading direction, and beside the next elements.
  // Only the new part ever moves; the most readable candidate is kept (the first clean one that
  // keeps it close ends the search).
  const other = layout.direction === 'right' ? 'down' : 'right';
  const main = hosts[0];
  const opened = hasBlock && main && layout.makeRoom !== false ? roomFor(main) : undefined;
  const tries: Attempt[] = main
    ? [
        ...(opened ? [{ host: main, direction: layout.direction, squarely: true, room: opened.room, turned: opened.turned }] : []),
        ...(hasBlock ? [{ host: main, direction: layout.direction, squarely: true }, ...lineEnds(main).map((beside) => ({ host: main, direction: layout.direction, beside }))] : []),
        { host: main, direction: layout.direction },
        ...(hasBlock ? [{ host: main, direction: other as LayoutSpec['direction'] }] : []),
        ...hosts.slice(1, 3).map((host) => ({ host, direction: layout.direction })),
      ]
    : [{ direction: layout.direction }];
  const judged = new Set([...newIds, ...room.relationships.map((e) => e.id)]);
  // How far a candidate leaves the new part from what it connects to (`metrics.ts`): a spot that is
  // free but a screen away, or behind the shape that calls it, is passed over for a nearer one.
  //
  // And what it does to the lines that were already there. A spot is free when no shape stands in
  // it, but a connector may run through it, and that connector is then drawn another way: set down
  // in the space a line ran over, a new shape sent that line the long way round the whole diagram
  // and across another. Nothing judged it, since only what the edit adds is checked.
  let usual: number | undefined;
  let was: Legibility | undefined;
  const wasEdges = new Set(view.edges.map((e) => e.id));
  const strainOf = (candidate: DraftDocument) => {
    usual ??= usualLength(view);
    was ??= legibilityOf(view.nodes, view.edges);
    const change = updateMetrics(view, candidate, layout.direction, usual);
    const now = legibilityOf(candidate.nodes, candidate.edges);
    // A new connector across an old one counts here too: a spot without the crossing is better.
    const crossings = Math.max(0, now.crossings - was.crossings);
    return change.farAdded.length + change.longConnectors.length + change.backward.length + change.offPath.length + disturbedBy(was, now, wasEdges).length + crossings;
  };
  let best: { view: DraftDocument; report: QualityReport; strain: number; notes: string[]; direction: LayoutSpec['direction']; room?: boolean } | undefined;
  for (const attempt of tries) {
    if (best && pastDeadline()) break;
    const notes: string[] = [];
    const candidate = placeWith(attempt, notes);
    if (!candidate) continue;
    if (tries.length === 1) {
      best = { view: candidate, report: { errors: [], warnings: [] }, strain: 0, notes, direction: attempt.direction };
      break;
    }
    const report = checkQuality(candidate.nodes, candidate.edges, ctx, judged);
    const strain = strainOf(candidate);
    // Readable first, as ever; between two as readable, the one that keeps the new part close.
    if (!best || isBetterReport(report, best.report) || (!isBetterReport(best.report, report) && strain < best.strain)) best = { view: candidate, report, strain, notes, direction: attempt.turned ? other : attempt.direction, ...(attempt.room ? { room: true } : {}) };
    if (isClean(report) && strain === 0) break;
  }
  const block = blockFor(best!.direction);
  if (block) advisories.push(...block.advisories);
  // Room was made: what slid is part of this change, judged with it and listed in its receipt.
  if (best!.room) {
    const was = new Map(view.nodes.map((n) => [n.id, n]));
    const slid = best!.view.nodes.filter((n) => {
      const before = was.get(n.id);
      return before && (before.x !== n.x || before.y !== n.y || before.width !== n.width || before.height !== n.height);
    });
    for (const n of slid) touched.add(n.id);
    const first = slid.find((n) => n.type !== 'group');
    const before = first ? was.get(first.id) : undefined;
    if (first && before) {
      const right = layout.direction === 'right';
      madeRoom.push({ axis: right ? 'x' : 'y', delta: right ? first.x - before.x : first.y - before.y, moved: slid.map((n) => n.id) });
    }
  }
  advisories.push(...best!.notes);
  let next = best!.view;
  // New connectors may release provisional layout pins for a simpler readable picture; every
  // connector that was already there keeps exactly what it had and how it was drawn.
  const requested = new Set(room.relationships.flatMap((r) => [...(r.route?.from && r.route.from !== 'auto' ? [`${r.id}:source`] : []), ...(r.route?.to && r.route.to !== 'auto' ? [`${r.id}:target`] : [])]));
  next = { ...next, edges: relaxLayoutAnchors(new Set(room.relationships.map((r) => r.id)), next.nodes, next.edges, requested, { polish: true, caption: captionSizer(next.nodes, ctx) }).edges };

  // Notes: attached to their host, inside their boundary, or beside what they're about — clear of
  // shapes and of connectors as drawn.
  for (const noteSpec of room.notes) {
    const target = noteSpec.attachTo;
    if (target) {
      if (target.kind === 'node') {
        const host = next.nodes.find((n) => n.id === target.id);
        const copy = host && { ...host };
        attachNote(copy, 'node', noteSpec);
        if (copy) next = { ...next, nodes: next.nodes.map((n) => (n.id === copy.id ? copy : n)) };
      } else {
        const host = next.edges.find((e) => e.id === target.id);
        const copy = host && { ...host };
        attachNote(copy, 'edge', noteSpec);
        if (copy) next = { ...next, edges: next.edges.map((e) => (e.id === copy.id ? copy : e)) };
      }
      touched.add(target.id);
      continue;
    }
    const note = noteNode(noteSpec, ctx);
    next = { ...next, nodes: [...next.nodes, note] };
    if (noteSpec.group) {
      next = placeInGroup(next, note.id, noteSpec.group);
      continue;
    }
    const hostNode = noteSpec.near ? next.nodes.find((n) => n.id === noteSpec.near) : undefined;
    const beside = hostNode ? placeBeside(next, note.id, hostNode, layout.direction) : undefined;
    if (beside) next = beside;
    else {
      const at = freeOriginFor({ ...next, nodes: next.nodes.filter((n) => n.id !== note.id) }, note);
      next = updateNode(next, note.id, { x: Math.round(at.x), y: Math.round(at.y) });
    }
  }

  // Sequences: each where there is room for it, clear of everything already there. Its
  // participants may stand for shapes this op added or shapes that were there before.
  for (const spec of room.sequences) {
    const made = sequenceNode(spec, new Map(next.nodes.map((n) => [n.id, n])), ctx, advisories);
    const at = freeOriginFor(next, made);
    next = { ...next, nodes: [...next.nodes, { ...made, x: Math.round(at.x), y: Math.round(at.y) }] };
  }

  // Flows (they may use new and existing connectors alike). variantOf is linked in a second pass,
  // once every flow in this batch has been added — its target may be another flow added right here.
  next = { ...next, flows: [...next.flows, ...room.flows.map((spec) => settleDown(settleInside(flowFromSpec(spec), next.nodes, advisories), next.nodes, advisories))] };
  for (const f of room.flows) {
    if (!f.variantOf) continue;
    next = setFlowVariantOf(next, f.id, f.variantOf);
    if (next.flows.find((flow) => flow.id === f.id)?.variantOf !== f.variantOf) {
      advisories.push(`Flow "${f.id}" was not linked as a variant of "${f.variantOf}": variants are one level deep — a variant's base can't be a variant itself, and a flow with variants can't become one.`);
    }
  }
  for (const id of [...newIds, ...room.relationships.map((e) => e.id)]) touched.add(id);
  return next;
}

/**
 * An open point's kind, context, resolution or targets changed — explicitly, field by field. Resolving
 * one is `resolved: true`; it says the discussion moved on, never that a person agreed to anything,
 * and it is as visible in a proposal's review as any other change.
 */
/**
 * The position-locked shapes that keep `makeRoom` from opening `delta` at `at`, read by its own rule
 * (`aroundLocked` in `document/makeRoom.ts`): a locked shape in the row (or column) of something that
 * must move, closer ahead of it than `delta`; a locked boundary holding something that must move,
 * with less room inside than `delta`; and a locked shape inside a boundary that must move. Naming the
 * first three locked shapes anywhere in the view named shapes nowhere near the gap.
 */
function lockedInTheWay(view: DraftDocument, axis: 'x' | 'y', at: number, delta: number): DraftNode[] {
  const locked = view.nodes.filter((node) => node.held === true);
  if (!locked.length) return [];
  const startOf = (node: DraftNode, on: 'x' | 'y') => (on === 'x' ? node.x : node.y);
  const sizeOf = (node: DraftNode, on: 'x' | 'y') => (on === 'x' ? node.width : node.height);
  const across = axis === 'x' ? 'y' : 'x';
  const byId = new Map(view.nodes.map((node) => [node.id, node]));
  const within = (node: DraftNode, owner: string) => {
    for (let up = node.parentId; up !== undefined; up = byId.get(up)?.parentId) if (up === owner) return true;
    return false;
  };
  const found = new Set<DraftNode>();
  for (const node of view.nodes) {
    if (node.held === true || startOf(node, axis) < at) continue;
    const end = startOf(node, axis) + sizeOf(node, axis);
    for (const wall of locked) {
      if (within(wall, node.id)) found.add(wall);
      else if (wall.id === node.parentId) {
        if (startOf(wall, axis) + sizeOf(wall, axis) - end < delta) found.add(wall);
      } else if (wall.type !== 'group') {
        const level = startOf(wall, across) < startOf(node, across) + sizeOf(node, across) && startOf(wall, across) + sizeOf(wall, across) > startOf(node, across);
        if (level && startOf(wall, axis) >= end && startOf(wall, axis) - end < delta) found.add(wall);
      }
    }
  }
  return view.nodes.filter((node) => found.has(node));
}

function updateOpenPointOp(r: Reader, view: DraftDocument, id: string, set: Json, at: string): DraftDocument {
  let next = view;
  if (set.kind !== undefined) {
    const kind = r.oneOf(set.kind, `${at}/kind`, OPEN_POINT_KINDS);
    if (kind) next = setOpenPointKind(next, id, kind);
  }
  if (set.context !== undefined) {
    const context = set.context === null ? '' : r.text(set.context, `${at}/context`, AGENT_LIMITS.openPointContextLength);
    if (context !== undefined) next = setOpenPointContext(next, id, context);
  }
  if (set.resolved !== undefined) {
    const resolved = r.bool(set.resolved, `${at}/resolved`);
    if (resolved === true) next = resolveOpenPoint(next, id);
    else if (resolved === false) next = reopenOpenPoint(next, id);
  }
  if (set.resolution !== undefined) {
    const resolution = set.resolution === null ? '' : r.text(set.resolution, `${at}/resolution`, AGENT_LIMITS.openPointContextLength);
    if (resolution !== undefined) next = setOpenPointResolution(next, id, resolution);
  }
  if (set.reply !== undefined) {
    // A reply goes after the others, unsigned: the agent is not a person in the discussion, and the
    // proposal's review is where it is said whose change it is. Its id marks it as written by no
    // device, so no device offers to edit it as its own.
    const text = r.text(set.reply, `${at}/reply`, LIMITS.maxOpenPointReplyLength, { required: true });
    const point = next.openPoints.find((p) => p.id === id);
    if (text !== undefined && point) {
      if ((point.replies?.length ?? 0) >= LIMITS.maxOpenPointReplies) r.problems.add('LIMIT_EXCEEDED', `${at}/reply`, `an open point holds at most ${LIMITS.maxOpenPointReplies} replies`);
      else {
        const reply = createReply(text, { tag: 'agent' });
        if (reply) next = addOpenPointReply(next, id, reply);
      }
    }
  }
  if (set.about !== undefined) {
    const raw = typeof set.about === 'string' ? [set.about] : r.array(set.about, `${at}/about`, AGENT_LIMITS.openPointTargets);
    const about = raw.filter((entry): entry is string => typeof entry === 'string');
    const known = new Set([...view.nodes.map((n) => n.id), ...view.edges.map((e) => e.id)]);
    const missing = about.filter((target) => !known.has(target));
    if (missing.length) r.problems.add('INVALID_REFERENCE', `${at}/about`, `no element or relationship ${missing.map((m) => `"${m}"`).join(', ')} in this view`);
    else if (about.length === 0) r.problems.add('INVALID_INPUT', `${at}/about`, 'a point has to be about at least one element or relationship; remove it instead');
    else {
      const targets = about.map((target) => ({ kind: view.edges.some((e) => e.id === target) ? ('edge' as const) : ('node' as const), id: target }));
      next = { ...next, openPoints: next.openPoints.map((p) => (p.id === id ? { ...p, targets } : p)) };
    }
  }
  return next;
}

/** The semantics of the relationships already running between each ordered pair of elements. */
function pairsOf(edges: readonly DraftEdge[]): Map<string, (DraftEdge['semantic'])[]> {
  const out = new Map<string, DraftEdge['semantic'][]>();
  for (const edge of edges) {
    const key = `${edge.source}\u0000${edge.target}`;
    const list = out.get(key);
    if (list) list.push(edge.semantic);
    else out.set(key, [edge.semantic]);
  }
  return out;
}

/** Two titles name the same thing: case, surrounding and repeated spaces ignored. */
export function sameTitle(a: string, b: string): boolean {
  const key = (s: string) => s.trim().split(/\s+/).join(' ').toLowerCase();
  return key(a) === key(b);
}

interface FoundAttachment {
  kind: 'node' | 'edge';
  hostId: string;
  attachment: Attachment;
}

/** Where an attachment lives in the view: on which element or connector. */
function findAttachment(view: DraftDocument, id: string): FoundAttachment | undefined {
  for (const node of view.nodes) {
    const attachment = node.attachments?.find((a) => a.id === id);
    if (attachment) return { kind: 'node', hostId: node.id, attachment };
  }
  for (const edge of view.edges) {
    const attachment = edge.attachments?.find((a) => a.id === id);
    if (attachment) return { kind: 'edge', hostId: edge.id, attachment };
  }
  return undefined;
}

/**
 * An attachment's words, kind or code changed; moved to another element, relationship or boundary
 * (`about`); or taken off its host as a free card (`attach: false`, the editor's Detach) — always
 * with its id, so it is still the same note to the next request.
 */
function updateAttachmentOp(
  r: Reader,
  view: DraftDocument,
  found: FoundAttachment,
  set: Json,
  at: string,
  touched: Set<string>,
  direction: LayoutSpec['direction'],
): { view: DraftDocument } | undefined {
  const { attachment, hostId, kind } = found;
  const patch: Partial<Omit<Attachment, 'id'>> = {};
  const isCode = attachment.type === 'code';
  const textField = set.text !== undefined ? 'text' : set.label !== undefined ? 'label' : undefined;
  if (textField && isCode) r.problems.add('UNSUPPORTED', `${at}/${textField}`, 'a code attachment has code, not text');
  else if (textField) {
    const text = r.text(set[textField], `${at}/${textField}`, AGENT_LIMITS.noteLength, { required: true });
    if (text) patch.text = text;
  }
  if (set.kind !== undefined) {
    const form = r.oneOf(set.kind, `${at}/kind`, NOTE_FORM_NAMES);
    if (form && attachment.type === 'note' && (NOTE_KIND_NAMES as readonly string[]).includes(form)) patch.noteKind = form as (typeof NOTE_KIND_NAMES)[number];
    else if (form && form !== formOf(attachment)) {
      r.problems.add('UNSUPPORTED', `${at}/kind`, `a ${CARD_NAMES[attachment.type]} attachment can't become a ${form === 'code' ? 'code snippet' : form === 'label' ? 'label' : 'note'}; remove it and add a new note of kind "${form}"`);
    }
  }
  if (set.code !== undefined || set.language !== undefined) {
    if (!isCode) r.problems.add('UNSUPPORTED', `${at}/code`, 'only a code attachment has code');
    else {
      if (set.code !== undefined) {
        const code = r.text(set.code, `${at}/code`, AGENT_LIMITS.codeLength, { required: true, code: true });
        if (code !== undefined) patch.code = code;
      }
      if (set.language !== undefined) {
        const language = r.oneOf(set.language, `${at}/language`, CODE_LANGUAGES);
        if (language) patch.language = language;
      }
    }
  }
  const detach = r.bool(set.attach, `${at}/attach`) === false;
  let move: { kind: 'node' | 'edge'; id: string } | undefined;
  let landing: DraftNode | undefined;
  if (detach && set.about !== undefined) {
    // Where the free card lands: beside an element, or inside a boundary.
    landing = typeof set.about === 'string' ? view.nodes.find((n) => n.id === set.about && !isCard(n)) : undefined;
    if (!landing) r.problems.add('INVALID_REFERENCE', `${at}/about`, `no element or boundary "${String(set.about)}" to put it beside or in`);
  } else if (set.about !== undefined && set.about !== hostId) {
    move = attachmentHost(r, view, set.about, `${at}/about`, attachment.type);
  }
  if (!r.problems.empty) return undefined;
  let next = kind === 'node' ? updateAttachment(view, hostId, attachment.id, patch) : updateEdgeAttachment(view, hostId, attachment.id, patch);
  touched.add(hostId);
  if (detach) {
    const result = kind === 'node' ? detachFromNode(next, hostId, attachment.id) : detachFromEdge(next, hostId, attachment.id);
    const extracted = result.extractedNode;
    if (!extracted) {
      r.problems.add('INVALID_INPUT', `${at}/attach`, `"${attachment.id}" can't be taken off "${hostId}"`);
      return undefined;
    }
    // The card keeps the attachment's id: it is the same note, now on the canvas.
    next = { ...result.doc, nodes: result.doc.nodes.map((n) => (n.id === extracted.id ? { ...n, id: attachment.id } : n)) };
    if (landing?.type === 'group') next = placeInGroup(next, attachment.id, landing.id);
    else {
      const edge = kind === 'edge' ? next.edges.find((e) => e.id === hostId) : undefined;
      const besides = landing ? [landing] : edge ? [edge.source, edge.target].flatMap((end) => next.nodes.filter((n) => n.id === end)) : next.nodes.filter((n) => n.id === hostId);
      let placed: DraftDocument | undefined;
      for (const host of besides) if (!placed) placed = placeBeside(next, attachment.id, host, direction);
      if (placed) next = placed;
      else {
        const card = next.nodes.find((n) => n.id === attachment.id)!;
        const free = freeOriginFor({ ...next, nodes: next.nodes.filter((n) => n.id !== card.id) }, card);
        next = updateNode(next, card.id, { x: Math.round(free.x), y: Math.round(free.y) });
      }
    }
    touched.add(attachment.id);
    return { view: next };
  }
  if (move) {
    const current = findAttachment(next, attachment.id)!.attachment;
    next = kind === 'node' ? removeAttachment(next, hostId, attachment.id) : removeEdgeAttachment(next, hostId, attachment.id);
    next = move.kind === 'node' ? attachToNode(next, move.id, current) : attachToEdge(next, move.id, current);
    touched.add(move.id);
  }
  return { view: next };
}

/**
 * A new flow's steps that go inside an element, held to what the view is now that it is placed: an
 * element that cannot hold an inside keeps the step and loses the way in, said as an advisory (the
 * rest of the flow is good); a flow named that its inside view has not got is kept and said too,
 * since the presentation shows the whole inside view until there is one.
 */
function settleInside(flow: DraftFlow, nodes: readonly DraftNode[], advisories: string[]): DraftFlow {
  if (!flow.steps.some((step) => step.enter)) return flow;
  const steps = flow.steps.map((step, index) => {
    if (!step.enter) return step;
    const node = nodes.find((candidate) => candidate.id === step.enter!.nodeId);
    if (!node || !(hasInside(node) || canCreateInside(node))) {
      advisories.push(`Step ${index + 1} of flow "${flow.id}" does not go inside "${step.enter.nodeId}": only a service or a component has an inside view.`);
      const { enter: _dropped, ...rest } = step;
      return rest;
    }
    const flowId = step.enter.flowId;
    if (flowId && !node.inside?.flows.some((inner) => inner.id === flowId)) {
      advisories.push(`Step ${index + 1} of flow "${flow.id}" names flow "${flowId}", which is not inside "${node.id}" yet: presenting shows that inside view as a whole until it is.`);
    }
    return step;
  });
  return { ...flow, steps };
}

/**
 * A flow's new step list, read against the steps it has, in the forms `read_diagram` writes:
 *
 * - a relationship id, or `{relationship, caption?, highlight?, pinnedView?}`: a step whose
 *   relationship was already a step keeps that step — its id, extra highlights, camera and caption —
 *   unless the field says otherwise (`caption: null` clears it, `highlight` replaces the extras and
 *   `null` clears them);
 * - `{frame: <step id>, caption?, spotlight?, pinnedView?}`: keeps a step with no relationship, with
 *   the same field rules (`spotlight` is that step's extras);
 * - `{spotlight: [ids], caption?}`: a new step with no relationship, lighting just those.
 *
 * `pinnedView: false` drops a view a person pinned on the step (the Flows panel's Pin this view,
 * held as a `frame`, or as a `viewport` by an older build), so the presentation frames what it
 * lights again; `true` only keeps one — a view is pinned in the app.
 *
 * `note` is what the presenter wants to remember to say (`null` clears it): part of the diagram,
 * read by anyone who has it, and listed in full in the review. `inside: {shape, flow?}` sends the
 * step inside an element of this view (`null` keeps it outside): the element must be able to hold
 * an inside, and a flow named must be one of its inside view's — except sent back as it was read,
 * which is kept as it is: a flow deleted since is the app's to show for what it is, not an agent's
 * to repair.
 */
function flowStepsFor(r: Reader, raw: unknown, at: string, flow: DraftFlow, known: Lightable, nodes: readonly DraftNode[]): DraftFlowStep[] | undefined {
  const items = r.array(raw, at, AGENT_LIMITS.stepsPerFlow);
  if (!Array.isArray(raw)) return undefined;
  const unused = [...flow.steps];
  const usedIds = new Set(flow.steps.map((s) => s.id));
  const seen = new Set<string>();
  const out: DraftFlowStep[] = [];
  let fresh = flow.steps.length;
  const newId = () => {
    let id: string;
    do id = `${flow.id}.s${(fresh += 1)}`;
    while (usedIds.has(id));
    usedIds.add(id);
    return id;
  };
  /** `caption`, the extras (`field`) and `pinnedView` applied to `base`; false when refused. */
  const details = (step: Json, stepAt: string, base: DraftFlowStep, field: 'highlight' | 'spotlight'): boolean => {
    if (step.caption === null) delete base.caption;
    else if (step.caption !== undefined) {
      const caption = r.text(step.caption, `${stepAt}/caption`, AGENT_LIMITS.captionLength, { singleLine: true });
      if (caption) base.caption = caption;
    }
    if (step[field] === null) {
      delete base.extraNodeIds;
      delete base.extraEdgeIds;
    } else if (step[field] !== undefined) {
      const lit = readHighlight(r, step[field], `${stepAt}/${field}`, known, base.edgeId);
      if (!lit) return false;
      delete base.extraNodeIds;
      delete base.extraEdgeIds;
      Object.assign(base, extrasOf(lit));
    }
    if (step.note === null) delete base.note;
    else if (step.note !== undefined) {
      const note = r.text(step.note, `${stepAt}/note`, AGENT_LIMITS.stepNoteLength);
      if (note) base.note = note;
    }
    if (step.inside === null) delete base.enter;
    else if (step.inside !== undefined) {
      const inside = r.object(step.inside, `${stepAt}/inside`, ['shape', 'flow']);
      if (!inside) return false;
      const shape = typeof inside.shape === 'string' ? inside.shape : undefined;
      const flowId = typeof inside.flow === 'string' ? inside.flow : undefined;
      if (inside.flow !== undefined && flowId === undefined) {
        r.problems.add('INVALID_INPUT', `${stepAt}/inside/flow`, 'must be the id of a flow of that element\'s inside view');
        return false;
      }
      // As it was read: kept as it is, whatever has become of the flow it names.
      const unchanged = base.enter !== undefined && base.enter.nodeId === shape && base.enter.flowId === flowId;
      if (!unchanged) {
        const node = shape ? nodes.find((candidate) => candidate.id === shape) : undefined;
        if (!node || !(hasInside(node) || canCreateInside(node))) {
          r.problems.add('INVALID_REFERENCE', `${stepAt}/inside/shape`, node ? `"${shape}" has no inside view: only a service or a component does` : shape ? `no element "${shape}" in this view` : 'must be an element id');
          return false;
        }
        const flows = node.inside?.flows ?? [];
        if (flowId !== undefined && !flows.some((inner) => inner.id === flowId)) {
          const has = flows.length ? `its flows are ${flows.slice(0, 6).map((inner) => `"${inner.id}"`).join(', ')}${flows.length > 6 ? ', …' : ''}` : 'it has no flows yet';
          r.problems.add('INVALID_REFERENCE', `${stepAt}/inside/flow`, `no flow "${flowId}" inside "${shape}" (${has}); leave flow out to show the inside view as a whole`);
          return false;
        }
        base.enter = { nodeId: node.id, ...(flowId ? { flowId } : {}) };
      }
    }
    if (step.show === null) delete base.show;
    else if (step.show !== undefined) {
      const show = r.oneOf(step.show, `${stepAt}/show`, STEP_SHOWS);
      if (!show) return false;
      base.show = show;
    }
    // What is down while the step is told: ids of this view, replaced whole; null takes nothing down.
    if (step.down === null) delete base.down;
    else if (step.down !== undefined) {
      const down = readStepDown(r, step.down, `${stepAt}/down`, known.nodeIds, nodes);
      if (!down) return false;
      if (down.length > 0) base.down = down;
      else delete base.down;
    }
    if (step.pinnedView !== undefined) {
      const pinned = r.bool(step.pinnedView, `${stepAt}/pinnedView`);
      if (pinned === false) {
        delete base.viewport;
        delete base.frame;
      } else if (pinned && !base.viewport && !base.frame) {
        r.problems.add('INVALID_INPUT', `${stepAt}/pinnedView`, 'only a person pins a camera view, in the app; leave pinnedView out (the presentation frames what the step lights)');
        return false;
      }
    }
    return true;
  };
  items.forEach((item, j) => {
    const stepAt = `${at}/${j}`;
    const step = typeof item === 'string' ? { relationship: item } : r.object(item, stepAt);
    if (!step) return;
    if (step.frame !== undefined || step.spotlight !== undefined || step.relationship === undefined) {
      r.fields(step, stepAt, ['frame', 'spotlight', 'caption', 'note', 'inside', 'show', 'down', 'pinnedView']);
      let base: DraftFlowStep;
      if (step.frame !== undefined) {
        const frame = typeof step.frame === 'string' ? unused.find((s) => s.id === step.frame && !s.edgeId) : undefined;
        if (!frame) {
          // Agents read frame as "name this step" and invent an id; say which there are, and what a
          // new step without a relationship is sent as.
          const frames = flow.steps.filter((s) => !s.edgeId).map((s) => `"${s.id}"`);
          const has = frames.length ? `its frame steps are ${frames.slice(0, 6).join(', ')}${frames.length > 6 ? ', …' : ''}` : 'it has no frame steps';
          r.problems.add('INVALID_REFERENCE', `${stepAt}/frame`, `no frame step "${String(step.frame)}" in this flow (${has}); frame keeps an existing step, so for a new one drop frame and send {spotlight: [ids], caption?}`);
          return;
        }
        unused.splice(unused.indexOf(frame), 1);
        base = { ...frame };
      } else if (step.spotlight === undefined) {
        r.problems.add('INVALID_INPUT', `${stepAt}/relationship`, 'is required (or spotlight: the ids a step lights without a relationship)');
        return;
      } else {
        if (step.pinnedView === true) {
          r.problems.add('INVALID_INPUT', `${stepAt}/pinnedView`, 'only a person pins a camera view, in the app; leave pinnedView out');
          return;
        }
        base = { id: newId() };
      }
      if (!details(step, stepAt, base, 'spotlight')) return;
      // A step that lights nothing is skipped by the presentation; refuse it rather than store it.
      if (!base.extraNodeIds?.length && !base.extraEdgeIds?.length && !base.viewport && !base.frame && !base.enter) {
        r.problems.add('INVALID_INPUT', `${stepAt}/spotlight`, 'a step without a relationship needs at least one id to light');
        return;
      }
      out.push(base);
      return;
    }
    r.fields(step, stepAt, ['relationship', 'caption', 'note', 'highlight', 'inside', 'show', 'down', 'pinnedView']);
    const relationship = typeof step.relationship === 'string' ? step.relationship : undefined;
    if (!relationship || !known.relationshipIds.has(relationship)) {
      r.problems.add('INVALID_REFERENCE', `${stepAt}/relationship`, relationship ? `no relationship "${relationship}" in this view` : 'must be a relationship id');
      return;
    }
    if (seen.has(relationship)) {
      r.problems.add('UNSUPPORTED', stepAt, `relationship "${relationship}" is already a step of this flow; a flow visits each relationship once — put a return trip in a second flow`);
      return;
    }
    seen.add(relationship);
    const kept = unused.find((s) => s.edgeId === relationship);
    if (kept) unused.splice(unused.indexOf(kept), 1);
    const base: DraftFlowStep = kept ? { ...kept } : { id: newId(), edgeId: relationship };
    if (details(step, stepAt, base, 'highlight')) out.push(base);
  });
  return out;
}

/** `next`, with every node and connector it changed against `view` marked touched — what moved
 *  along with an explicit placement (a group's contents, a note beside it) is judged with it. */
function touchedBy(view: DraftDocument, next: DraftDocument, touched: Set<string>): DraftDocument {
  if (next === view) return view;
  const nodes = new Map(view.nodes.map((n) => [n.id, n]));
  const edges = new Map(view.edges.map((e) => [e.id, e]));
  for (const node of next.nodes) if (nodes.get(node.id) !== node) touched.add(node.id);
  for (const edge of next.edges) if (edges.get(edge.id) !== edge) touched.add(edge.id);
  return next;
}

/** A hand-routed connector handed back to the layout: no bends, and anchored afresh from where both
 *  of its shapes are now — what `repoint` does for a moved end. */
function automaticRoute(view: DraftDocument, id: string): DraftDocument {
  const edge = view.edges.find((e) => e.id === id);
  if (!edge) return view;
  // Both ends automatic and no bends: the connector faces its shapes and follows them as they move,
  // drawn by the router like any connector a person drew from a shape's middle onto another — and
  // handed back to Smart Routing, so it may share a trunk again (`routeMode`, the editor's "Use direct
  // routing"; its Tidy connectors clears it too).
  const fresh: DraftEdge = { ...edge };
  delete fresh.waypoints;
  delete fresh.sourceAnchor;
  delete fresh.targetAnchor;
  delete fresh.routeMode;
  delete fresh.captionAt;
  return { ...view, edges: view.edges.map((e) => (e.id === id ? fresh : e)) };
}

/** Everything a shape's inside view holds, its own nested views included. */
function insideSize(inside: DraftInside): { nodes: number; edges: number; flows: number } {
  const size = { nodes: inside.nodes.length, edges: inside.edges.length, flows: inside.flows.length };
  for (const node of inside.nodes) {
    if (!node.inside) continue;
    const nested = insideSize(node.inside);
    size.nodes += nested.nodes;
    size.edges += nested.edges;
    size.flows += nested.flows;
  }
  return size;
}

/**
 * A `standIn` op as the planner takes it (`resilience/plan.ts`'s `StandInRequest`). `for` names one
 * element or several; `as` is what to add; `in` is where: a group of this view, `"new"` for a
 * failure domain made for it, `"same"` for beside its source, and left out for the first place the
 * drawing offers, which is what the editor shows first. Nothing is assumed that the request does
 * not say: `takesOver` for a replica, `replication` for whether a write waits, `pathsFrom` for who
 * reaches it.
 */
function readStandIn(r: Reader, op: Record<string, unknown>, at: string, view: DraftDocument, taken: ReadonlySet<string>): (StandInRequest & { others: StandInRequest['where'][] }) | undefined {
  const named = typeof op.for === 'string' ? [op.for] : Array.isArray(op.for) ? op.for : undefined;
  if (!named || named.length === 0 || named.some((id) => typeof id !== 'string')) {
    r.problems.add('INVALID_INPUT', `${at}/for`, 'is the id of an element of this view, or a list of them');
    return undefined;
  }
  const of = named as string[];
  const missing = of.find((id) => !view.nodes.some((node) => node.id === id));
  if (missing !== undefined) {
    r.problems.add('INVALID_REFERENCE', `${at}/for`, `no element "${missing}" in this view`);
    return undefined;
  }
  const as = r.oneOf(op.as, `${at}/as`, ['replica', 'standby', 'peer'] as const);
  if (!as) {
    if (op.as === undefined) r.problems.add('INVALID_INPUT', `${at}/as`, 'is required: "replica", "standby" or "peer"');
    return undefined;
  }
  const refusedFor = of.find((id) => !canStandIn(view.nodes.find((node) => node.id === id)!, as));
  if (refusedFor !== undefined) {
    r.problems.add('UNSUPPORTED', `${at}/for`, `"${refusedFor}" cannot have a ${as}: a replica is of a data store or a queue, a standby or a peer of a service, a data store or a queue`);
    return undefined;
  }
  let where: StandInRequest['where'] | undefined;
  let others: StandInRequest['where'][] = [];
  if (op.in === undefined) [where, ...others] = standInChoices(view, of).map((choice) => choice.where);
  else if (op.in === 'new') where = { kind: 'new-domain' };
  else if (op.in === 'same') where = { kind: 'beside' };
  else if (typeof op.in === 'string') {
    if (!view.nodes.some((node) => node.id === op.in && node.type === 'group')) {
      r.problems.add('INVALID_REFERENCE', `${at}/in`, `no group "${op.in}" in this view (or "new" for a failure domain made for it, "same" for beside its source)`);
      return undefined;
    }
    where = { kind: 'domain', id: op.in };
  } else r.problems.add('INVALID_INPUT', `${at}/in`, 'is a group id, "new" or "same"');
  if (!where) return undefined;
  const ids = op.id === undefined ? undefined : typeof op.id === 'string' ? [op.id] : Array.isArray(op.id) ? op.id : null;
  if (ids === null || (ids && (ids.length !== of.length || ids.some((id) => typeof id !== 'string' || !id.trim())))) {
    r.problems.add('INVALID_INPUT', `${at}/id`, 'is one new id for each element named in for, in the same order');
    return undefined;
  }
  // The same ids an add takes (`NEW_ID`): any other string made a shape no later op could name.
  const malformed = ids ? ids.findIndex((id) => !NEW_ID.test(id as string)) : -1;
  if (malformed >= 0) {
    r.problems.add('INVALID_INPUT', typeof op.id === 'string' ? `${at}/id` : `${at}/id/${malformed}`, 'must be an id: a letter, then letters, digits, "_", "." or "-" (at most 64)');
    return undefined;
  }
  const clash = (ids as string[] | undefined)?.find((id, index, all) => taken.has(id) || all.indexOf(id) !== index);
  if (clash !== undefined) {
    r.problems.add('DUPLICATE_ID', `${at}/id`, `"${clash}" is already used in this diagram`);
    return undefined;
  }
  const takesOver = r.bool(op.takesOver, `${at}/takesOver`);
  const replication = r.oneOf(op.replication, `${at}/replication`, ['none', 'sync', 'async'] as const);
  const pathsFrom = op.pathsFrom === undefined ? undefined : Array.isArray(op.pathsFrom) && op.pathsFrom.every((id) => typeof id === 'string') ? (op.pathsFrom as string[]) : null;
  if (pathsFrom === null) {
    r.problems.add('INVALID_INPUT', `${at}/pathsFrom`, 'is a list of element ids that already reach what is named in for');
    return undefined;
  }
  if (pathsFrom) {
    const callers = new Set(callersOf(view, of).map((caller) => caller.id));
    const stranger = pathsFrom.find((id) => !callers.has(id));
    if (stranger !== undefined) {
      r.problems.add('INVALID_REFERENCE', `${at}/pathsFrom`, `"${stranger}" has no relationship into what is named in for, so there is nothing for its path to stand in for`);
      return undefined;
    }
  }
  if (takesOver !== undefined && as !== 'replica') {
    r.problems.add('INVALID_INPUT', `${at}/takesOver`, 'is said of a replica only: a standby can take over and a peer already holds the work');
    return undefined;
  }
  return {
    of,
    as,
    where,
    ...(takesOver !== undefined ? { canTakeOver: takesOver } : {}),
    ...(replication ? { replication } : {}),
    ...(pathsFrom ? { pathsFrom } : {}),
    ...(ids ? { ids: { nodes: ids as string[] } } : {}),
    others,
  };
}
