/**
 * `submit_proposal`'s dry-run half: validates a batch of ops against the *current* document exactly
 * as `update_diagram` would (so a bad proposal is refused at submit time, not discovered at review),
 * and captures a bounded "precondition" snapshot — the before-state of every id the ops touch — which
 * is the review UI's conflict-detection mechanism (Phase 4b), distinct from base-revision staleness.
 *
 * Never commits anything: `applyUpdate`'s resulting file is deliberately discarded here.
 */

import type { DepthPath } from '../depth/tree';
import { roomsOf, samePath, viewOf, walkGraphs } from '../depth/tree';
import { AgentError, Problems } from './errors';
import { Reader } from './input';
import type { Attachment, Classifications, DraftDocument, DraftEdge, DraftFlow, DraftNode, OpenPoint, OpenPointReply } from '../document/types';
import { GEOMETRY_FIELDS } from '../document/fieldClasses';
import { OPEN_POINT_LABELS } from '../document/openPoints';
import { applyUpdate, type PatchResult } from './patch';
import { elsewhereFix, problemDetails, smallestArrange, unreadableFix, type QualityIssue } from './quality';
import { recoveryFor, shapeOfView } from './advice';

export interface EntitySnapshot {
  kind: 'node' | 'edge' | 'flow' | 'open point' | 'view';
  path: string[];
  value: Record<string, unknown>;
}

const KEY_PREFIX = { node: 'node', edge: 'edge', flow: 'flow', 'open point': 'point' } as const;

/**
 * Snapshots are keyed by kind and id because the id spaces are separate: a file may hold a node and a
 * connector both called `a`, and one dictionary on the bare id let the later kind hide the earlier,
 * so an edit to the node went unnoticed. Views keep their `@view:` key, which no id can start with.
 */
function snapshotKey(kind: EntitySnapshot['kind'], id: string): string {
  return kind === 'view' ? id : `${KEY_PREFIX[kind]}:${id}`;
}

/**
 * The key and bare id of a stored entry. Proposals persisted before keys carried a kind are keyed by
 * the bare id, so an entry whose key lacks its kind's prefix is read as that old form.
 */
function entryKey(key: string, was: EntitySnapshot): { key: string; id: string } {
  if (was.kind === 'view') return { key, id: key };
  const prefix = `${KEY_PREFIX[was.kind]}:`;
  return key.startsWith(prefix) ? { key, id: key.slice(prefix.length) } : { key: prefix + key, id: key };
}

/** Comparable content includes geometry and nested removals, not just labels. */
export function snapshotsOf(file: DraftDocument): Record<string, EntitySnapshot> {
  const out = Object.create(null) as Record<string, EntitySnapshot>;
  walkGraphs(file, (graph, path) => {
    out[`@view:${path.join('/')}`] = { kind: 'view', path: [...path], value: { level: ('level' in graph ? graph.level : undefined) ?? null } };
    for (const node of graph.nodes) {
      const { inside: _inside, ...own } = node;
      out[snapshotKey('node', node.id)] = { kind: 'node', path: [...path], value: own };
    }
    for (const edge of graph.edges) out[snapshotKey('edge', edge.id)] = { kind: 'edge', path: [...path], value: { ...edge } };
    for (const flow of graph.flows) out[snapshotKey('flow', flow.id)] = { kind: 'flow', path: [...path], value: { ...flow } };
  });
  for (const point of file.openPoints ?? []) out[snapshotKey('open point', point.id)] = { kind: 'open point', path: [], value: { ...point } };
  return out;
}

function comparable(value: unknown): string {
  return JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item);
}

export interface PreconditionSnapshot {
  entities?: Record<string, EntitySnapshot>;
  nodes: Record<string, { label: string; type: string; group?: string }>;
  edges: Record<string, { from: string; to: string; label?: string }>;
}

export interface PreparedProposal {
  counts: PatchResult['counts'];
  advisories: string[];
  preconditions: PreconditionSnapshot;
}

/**
 * The refusal for a proposal that would leave something unreadable — naming the first problem and
 * the op that fixes it in the message itself, as `update_diagram`'s refusal does: agents act on the
 * message, and the problems only in details cost them retries.
 */
export function unreadableProposal(issues: readonly QualityIssue[], view: DraftDocument | undefined, path: DepthPath = []): AgentError {
  // An arrange in these ops lays out the proposal's own view only, never one a problem is in elsewhere.
  const elsewhere = elsewhereFix(issues);
  const here = issues.filter((issue) => !issue.view);
  const suggestedOp = elsewhere ? undefined : view ? smallestArrange(view, here) : { op: 'arrange' };
  const first = issues[0]!.message.replace(/\.$/, '');
  const more = issues.length > 1 ? ` (and ${issues.length - 1} more)` : '';
  return new AgentError('LAYOUT_CONSTRAINED', `The proposal would leave unreadable content: ${first}${more}. ${elsewhere ?? unreadableFix(here, suggestedOp!)}`, {
    hint: 'Nothing was submitted. Move existing shapes with set.place or an arrange op in the same ops list; a top-level layout does not move them.',
    details: {
      problems: problemDetails(issues),
      recovery: recoveryFor(issues, (at) => {
        const room = samePath(at, path) ? view : undefined;
        return room && shapeOfView(room);
      }, (found, at) => (samePath(at, path) && view ? smallestArrange(view, found) : undefined), path),
      ...(suggestedOp ? { suggestedOp } : {}),
    },
  });
}

export function prepareProposal(file: DraftDocument, path: DepthPath, rawOps: unknown, rawLayout: unknown, rawScope: unknown): PreparedProposal {
  const result = applyUpdate(file, path, rawOps, rawLayout, rawScope);
  if (result.quality.errors.length) throw unreadableProposal(result.quality.errors, viewOf(result.file, path), path);
  const original = snapshotsOf(file);
  const proposed = snapshotsOf(result.file);
  const entities = Object.create(null) as Record<string, EntitySnapshot>;
  for (const [key, snapshot] of Object.entries(original)) {
    if (comparable(snapshot) !== comparable(proposed[key])) entities[key] = snapshot;
  }
  // Referenced existing elements (an added connector's endpoints, attachment destinations and
  // flow members) are dependencies even when the patch does not change their own fields.
  const dependencies = (value: unknown): void => {
    if (typeof value === 'string') {
      // An id could name any kind; depending on all of them is the safe reading.
      for (const kind of ['node', 'edge', 'flow', 'open point'] as const) {
        const key = snapshotKey(kind, value);
        if (original[key]) entities[key] = original[key]!;
      }
    } else if (Array.isArray(value)) value.forEach(dependencies);
    else if (value && typeof value === 'object') for (const [key, field] of Object.entries(value)) if (['id', 'ids', 'from', 'to', 'group', 'parent', 'about', 'near', 'relationship', 'steps', 'owner', 'nodes', 'relationships', 'flows', 'ops', 'set'].includes(key)) dependencies(field);
  };
  dependencies(rawOps);
  const before = viewOf(file, path);
  const preconditions: PreconditionSnapshot = { nodes: Object.create(null), edges: Object.create(null), entities };
  if (before) {
    const beforeNodes = new Map(before.nodes.map((n) => [n.id, n]));
    const beforeEdges = new Map(before.edges.map((e) => [e.id, e]));
    for (const id of result.touched) {
      const node = beforeNodes.get(id);
      if (node) {
        preconditions.nodes[id] = { label: node.text ?? '', type: node.type, ...(node.parentId ? { group: node.parentId } : {}) };
        continue;
      }
      const edge = beforeEdges.get(id);
      if (edge) preconditions.edges[id] = { from: edge.source, to: edge.target, ...(edge.label ? { label: edge.label } : {}) };
    }
  }
  const diff = diffForReview(file, result.file, path);
  // An arrange touches every element even when it leaves all geometry as it was. Its touched count
  // must not turn an unchanged document into an actionable proposal with an Accept button.
  if (diff.length === 0) {
    throw new AgentError('INVALID_INPUT', 'These operations make no changes to the diagram. Nothing was submitted.', {
      hint: 'The diagram already matches these operations. Tell the person no changes were made, or use different operations that implement the requested change.',
      details: { unchanged: true },
    });
  }
  const counts = { added: diff.filter((row) => row.change === 'added').length, updated: diff.filter((row) => row.change === 'modified').length, removed: diff.filter((row) => row.change === 'removed').length, ...(result.counts.arranged ? { arranged: result.counts.arranged } : {}) };
  return { counts, advisories: result.advisories, preconditions };
}

/**
 * What changed between a proposal's captured preconditions and the document as it stands now — the
 * blocking conflict check. A successful re-run of the same ops is *not* treated as proof there's no
 * conflict; this comparison is the actual check (see `docs/reference/agent-integration.md`).
 */
export interface PreconditionConflict {
  id: string;
  kind: EntitySnapshot['kind'];
  was: Record<string, unknown> | null;
  now: Record<string, unknown> | null;
}

export function preconditionConflicts(file: DraftDocument, path: DepthPath, preconditions: PreconditionSnapshot, proposedFile?: DraftDocument): PreconditionConflict[] {
  const view = viewOf(file, path);
  const conflicts: PreconditionConflict[] = [];
  if (preconditions.entities) {
    const current = snapshotsOf(file);
    const captured = new Set<string>();
    for (const [stored, was] of Object.entries(preconditions.entities)) {
      const { key, id } = entryKey(stored, was);
      captured.add(key);
      const now = current[key];
      if (comparable(was) !== comparable(now)) conflicts.push({ id, kind: was.kind, was: was.value, now: now?.value ?? null });
    }
    if (proposedFile) {
      const proposed = snapshotsOf(proposedFile);
      // Re-running a removal or arrange can reach work added since submission: a new connector,
      // room or open point was absent from the captured dependencies. It needs a revised proposal.
      for (const [key, now] of Object.entries(current)) {
        if (!captured.has(key) && comparable(now) !== comparable(proposed[key])) {
          conflicts.push({ id: entryKey(key, now).id, kind: now.kind, was: null, now: now.value });
        }
      }
    }
    return conflicts;
  }
  // Older persisted proposals keep their original label-only preconditions.
  const nodes = new Map((view?.nodes ?? []).map((n) => [n.id, n]));
  const edges = new Map((view?.edges ?? []).map((e) => [e.id, e]));
  for (const [id, was] of Object.entries(preconditions.nodes)) {
    const now = nodes.get(id);
    const nowValue = now ? { label: now.text ?? '', type: now.type, ...(now.parentId ? { group: now.parentId } : {}) } : null;
    if (!nowValue || nowValue.label !== was.label || nowValue.type !== was.type || nowValue.group !== was.group) {
      conflicts.push({ id, kind: 'node', was, now: nowValue });
    }
  }
  for (const [id, was] of Object.entries(preconditions.edges)) {
    const now = edges.get(id);
    const nowValue = now ? { from: now.source, to: now.target, ...(now.label ? { label: now.label } : {}) } : null;
    if (!nowValue || nowValue.from !== was.from || nowValue.to !== was.to || nowValue.label !== was.label) {
      conflicts.push({ id, kind: 'edge', was, now: nowValue });
    }
  }
  return conflicts;
}

/**
 * A real, field-level change list for the review panel — additions, modifications and removals
 * shown apart (never color alone), and for a modification, the actual before→after values rather
 * than a canvas ghost, since the spec explicitly requires reviewing non-geometric changes (a label,
 * a note's text, a relationship's semantic) that a colored outline can't show.
 */
export interface DiffField {
  field: string;
  before?: string;
  after?: string;
}


export interface ElementDiffRow {
  path?: string[];
  kind: 'element' | 'group' | 'relationship' | 'open point' | 'flow' | 'view' | 'attachment';
  id: string;
  change: 'added' | 'modified' | 'removed';
  label: string;
  fields?: DiffField[];
}

function displayFields(value: Record<string, unknown>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !['id', 'inside', 'attachments', 'textOrigin', 'semanticsOrigin'].includes(key)).map(([key, field]) => [
    key === 'text' ? 'label' : key,
    field === undefined ? undefined : key === 'classifications' ? classified(field as Classifications) : key === 'evidence' && Array.isArray(field) ? field.map((source) => `${source.basis === 'observed' ? 'Observed' : 'Inferred'}: ${source.path}${source.line ? `:${source.line}` : ''}${source.symbol ? ` (${source.symbol})` : ''}${source.commit ? ` @${source.commit}` : ''}${source.explanation ? ` — ${source.explanation}` : ''}`).join('\n') : typeof field === 'string' ? field : JSON.stringify(field),
  ]));
}

const classified = (said: Classifications) => Object.entries(said).map(([dimension, value]) => `${dimension}: ${value}`).join(' · ');

function nodeFields(n: DraftNode): Record<string, string | undefined> {
  // That a boundary is collapsed is for the reviewer; the size it opens back to is where things sit.
  const { folded, ...rest } = n;
  return displayFields({ ...rest, ...(folded ? { collapsed: true } : {}) });
}

function edgeFields(e: DraftEdge): Record<string, string | undefined> {
  return displayFields({ ...e });
}

/**
 * A flow as the review lists it: its own fields, each step on a line of `steps`, and the presenter's
 * notes in full under `notes` (a note is up to 2,000 characters an agent wrote into the diagram; a
 * line that only said one was there would let any of them through unread).
 *
 * `other` is the same flow on the other side of the change. A step says what it has; what it had and
 * has no longer (a way inside, a pinned view) is said on the side that lacks it, so a reviewer reads
 * "stays outside" rather than having to notice words that went missing.
 */
function flowFields(flow: DraftFlow, view: DraftDocument | undefined, other?: DraftFlow): Record<string, string | undefined> {
  const fields = displayFields({ ...flow });
  const counterparts = new Map((other?.steps ?? []).map((step) => [step.id, step]));
  const name = (id: string) => view?.nodes.find((node) => node.id === id)?.text ?? id;
  const notes: string[] = [];
  fields.steps = flow.steps.map((step, index) => {
    const edge = view?.edges.find((edge) => edge.id === step.edgeId);
    const interaction = edge ? `${name(edge.source)} → ${name(edge.target)}${edge.label ? `: ${edge.label}` : ''}` : 'Frame';
    const highlights = [...(step.extraNodeIds ?? []).map(name), ...(step.extraEdgeIds ?? [])];
    const was = counterparts.get(step.id);
    let inside = '';
    if (step.enter) {
      // The flow played in there is one of the shape's inside view, named by its title; one that is
      // not there is named as written, since that is what was stored.
      const { nodeId, flowId } = step.enter;
      const played = flowId ? view?.nodes.find((node) => node.id === nodeId)?.inside?.flows.find((inner) => inner.id === flowId)?.title ?? flowId : undefined;
      inside = ` (goes inside ${name(nodeId)}${played ? `, plays ${played}` : ''})`;
    } else if (was?.enter) inside = ' (stays outside)';
    // A view a person pinned: the picture (`frame`) or an older build's camera (`viewport`). Its
    // numbers are listed so one that moved shows as changed.
    const pinned = step.frame
      ? ` (pinned view ${step.frame.width} × ${step.frame.height} at ${step.frame.x}, ${step.frame.y})`
      : step.viewport
        ? ` (pinned view, camera ${step.viewport.x}, ${step.viewport.y}, zoom ${step.viewport.zoom})`
        : was?.frame || was?.viewport
          ? ' (no pinned view)'
          : '';
    // What of a proposed change the step shows: said on the side that has it, and "shows everything" on the one that lost it.
    const shown = step.show === 'existing' ? ' (shows the design as it is)' : step.show === 'proposed' ? ' (shows the design as proposed)' : was?.show ? ' (shows everything as drawn)' : '';
    // What the step takes down while it is told: named on the side that has it, and said to be
    // nothing on the one that lost it. A scenario someone presents, never a claim about the system.
    const down = step.down?.length ? ` (shown as an outage: ${step.down.map(name).join(', ')} down)` : was?.down?.length ? ' (takes nothing down)' : '';
    if (step.note) notes.push(`${index + 1}. ${step.note}`);
    return `${index + 1}. ${interaction}${step.caption ? ` — ${step.caption}` : ''}${highlights.length ? ` (also highlights ${highlights.join(', ')})` : ''}${inside}${shown}${down}${pinned}`;
  }).join('\n') || undefined;
  if (notes.length) fields.notes = notes.join('\n');
  return fields;
}

function attachmentFields(attachment: Attachment): Record<string, string | undefined> {
  return displayFields({ ...attachment });
}

function changedFields(before: Record<string, string | undefined>, after: Record<string, string | undefined>): DiffField[] {
  return Object.keys({ ...before, ...after })
    .filter((field) => before[field] !== after[field])
    .map((field) => ({ field, before: before[field], after: after[field] }));
}

interface DeclaredSpec {
  kind: 'node' | 'group' | 'edge';
  /** The op's own `label`/`from`/`to` — literal strings, never put through the agent's type
   *  vocabulary translation (`src/agent/vocabulary.ts`), unlike an element's `type` (e.g. the agent
   *  word "redis" becomes `DraftNode.type: 'cache'` with a kind of its own) — which is exactly why
   *  `type` is deliberately not part of this check; comparing it would need to re-derive that
   *  translation to mean anything, and getting it wrong would silently defeat the whole check. */
  label?: string;
  source?: string;
  target?: string;
}

function fieldOf(obj: Record<string, unknown>, key: string): string | undefined {
  const value = obj[key];
  return typeof value === 'string' ? value : undefined;
}

/**
 * A declared label as the request reader stored it (`Reader.text`): trimmed, and a group's or a
 * relationship's on one line. Compared raw, a proposal that did land with " Orders Worker " or
 * "Enqueues  jobs" looked like something else at its ids, and was offered only Dismiss.
 */
function labelOf(obj: Record<string, unknown>, singleLine: boolean): string | undefined {
  const label = fieldOf(obj, 'label');
  return label === undefined ? undefined : (new Reader(new Problems()).text(label, '', Number.POSITIVE_INFINITY, { singleLine }) ?? '');
}

/**
 * What every `add` op in `ops` would create, well enough to check a live id against it — not just
 * that the id matches, but that it's plausibly *this* thing. Flows and notes are deliberately left
 * out: `looksAlreadyApplied` only trusts a match it can verify, and a bare id collision on either of
 * those is treated as unverifiable (Case C), never as confirmation.
 */
function declaredSpecsOf(rawOps: unknown): Map<string, DeclaredSpec> {
  const specs = new Map<string, DeclaredSpec>();
  if (!Array.isArray(rawOps)) return specs;
  for (const raw of rawOps) {
    const op = raw as { op?: unknown; nodes?: unknown; relationships?: unknown; groups?: unknown } | null;
    if (op?.op !== 'add') continue;
    if (Array.isArray(op.nodes)) {
      for (const item of op.nodes) {
        const obj = item as Record<string, unknown> | null;
        const id = obj && fieldOf(obj, 'id');
        if (id) specs.set(id, { kind: 'node', label: labelOf(obj, false) });
      }
    }
    if (Array.isArray(op.groups)) {
      for (const item of op.groups) {
        const obj = item as Record<string, unknown> | null;
        const id = obj && fieldOf(obj, 'id');
        if (id) specs.set(id, { kind: 'group', label: labelOf(obj, true) });
      }
    }
    if (Array.isArray(op.relationships)) {
      for (const item of op.relationships) {
        const obj = item as Record<string, unknown> | null;
        const id = obj && fieldOf(obj, 'id');
        if (id) specs.set(id, { kind: 'edge', source: fieldOf(obj, 'from'), target: fieldOf(obj, 'to'), label: labelOf(obj, true) });
      }
    }
  }
  return specs;
}

/**
 * Case B of the `Accepting`-crash-recovery contract (`docs/reference/agent-integration.md`): a dry
 * run that fails *only* because ids this exact proposal would create already exist is *consistent
 * with* "this already committed, then the app stopped before recording it" — but consistent isn't
 * proof, so this also checks that what's actually at each id in `live` matches what the proposal
 * would have set: an element or group's label (an element's `type` isn't checked — see
 * `DeclaredSpec` — but its label is required by the schema, so this is rarely a weaker check in
 * practice), or a relationship's source, target and label. An id that merely collides — a stuck
 * `Accepting` proposal whose own commit never landed (a revision race in `applyToFile`, say), while
 * something unrelated happened to mint the same agent-chosen id in the meantime — fails that check
 * and correctly falls through to Case C. A group, flow or note id, or a field this function can't
 * verify, is conservatively never confirmed: `false`, not a guess. `conflictingIds` comes from the
 * thrown `AgentError`'s `details.conflictingIds`, which is only ever populated when every problem the
 * dry run found was a `DUPLICATE_ID` (see `Problems.throwIfAny`); a dry run that fails for any other
 * reason, or a *mix* of reasons, is Case C and must never be reported as already applied.
 */
export function looksAlreadyApplied(rawOps: unknown, conflictingIds: readonly string[] | undefined, live: Pick<DraftDocument, 'nodes' | 'edges'> | undefined): boolean {
  if (!conflictingIds || conflictingIds.length === 0 || !live) return false;
  const specs = declaredSpecsOf(rawOps);
  const liveNodes = new Map(live.nodes.map((n) => [n.id, n]));
  const liveEdges = new Map(live.edges.map((e) => [e.id, e]));
  return conflictingIds.every((id) => {
    const spec = specs.get(id);
    if (!spec) return false;
    if (spec.kind === 'edge') {
      const edge = liveEdges.get(id);
      if (!edge) return false;
      if (spec.source !== undefined && edge.source !== spec.source) return false;
      if (spec.target !== undefined && edge.target !== spec.target) return false;
      return spec.label === undefined || (edge.label ?? '') === spec.label;
    }
    const node = liveNodes.get(id);
    if (!node) return false;
    const isGroup = node.type === 'group';
    if (isGroup !== (spec.kind === 'group')) return false;
    return spec.label === undefined || (node.text ?? '') === spec.label;
  });
}

/**
 * The view a change has to be reviewed from: `path`, or the nearest view around it the change also
 * reached — a `moveOutside` sent to an inside view lands its shapes one level up, and a review of the
 * inside view alone would show them only as removed. An outer view counts as reached when anything in
 * it changed besides its owner's inside.
 */
export function reviewPath(before: DraftDocument, after: DraftDocument, path: DepthPath): DepthPath {
  let from = path;
  for (let depth = path.length - 1; depth >= 0; depth -= 1) {
    const outer = path.slice(0, depth);
    const was = viewOf(before, outer);
    const now = viewOf(after, outer);
    if (!was || !now) break;
    const owner = path[depth];
    const same = <T extends { id: string }>(a: readonly T[], b: readonly T[], equal: (x: T, y: T) => boolean) => a.length === b.length && a.every((x, i) => equal(x, b[i]!));
    const outsideOwner = (n: DraftNode) => (n.id === owner ? { ...n, inside: undefined } : n);
    const untouched =
      same(was.nodes, now.nodes, (x, y) => x === y || (x.id === owner && y.id === owner && JSON.stringify(outsideOwner(x)) === JSON.stringify(outsideOwner(y)))) &&
      same(was.edges, now.edges, (x, y) => x === y) &&
      same(was.flows, now.flows, (x, y) => x === y);
    if (!untouched) from = outer;
  }
  return from;
}

export function diffForReview(before: DraftDocument, after: DraftDocument, path: DepthPath, includeRootMetadata = true): ElementDiffRow[] {
  if (includeRootMetadata) {
    const from = reviewPath(before, after, path);
    if (from.length < path.length) return [...diffAt(before, after, from, true).map((row) => (row.path ? row : { ...row, path: [...from] })), ...diffElsewhere(before, after, from)];
  }
  return [...diffAt(before, after, path, includeRootMetadata), ...diffElsewhere(before, after, path)];
}

/**
 * Shapes a change reached outside the view it was sent to and the views inside that one: a linked
 * junction renamed with its group in another part of the file. Every change an agent makes is
 * reviewed before it lands, so the review names these too, each with the view it is in. A room that
 * kept its shapes (the usual case) costs one identity check.
 */
function diffElsewhere(before: DraftDocument, after: DraftDocument, from: DepthPath): ElementDiffRow[] {
  const rows: ElementDiffRow[] = [];
  const within = (at: DepthPath) => at.length >= from.length && from.every((id, index) => at[index] === id);
  const was = new Map(roomsOf(before).map((room) => [room.path.join('\u0000'), room]));
  for (const room of roomsOf(after)) {
    if (within(room.path)) continue;
    const old = was.get(room.path.join('\u0000'));
    if (!old || old.graph.nodes === room.graph.nodes) continue;
    const earlier = new Map(old.graph.nodes.map((node) => [node.id, node]));
    const where = room.owners.length ? `${room.owners.map((owner) => owner.text ?? owner.id).join(' ▸ ')} ▸ ` : '';
    for (const node of room.graph.nodes) {
      const prior = earlier.get(node.id);
      if (!prior || prior === node) continue;
      const fields = changedFields(nodeFields(prior), nodeFields(node));
      if (fields.length) rows.push({ kind: node.type === 'group' ? 'group' : 'element', id: node.id, change: 'modified', label: `${where}${node.text ?? prior.text ?? node.id}`, fields, path: [...room.path] });
    }
  }
  return rows;
}

function diffAt(before: DraftDocument, after: DraftDocument, path: DepthPath, includeRootMetadata: boolean): ElementDiffRow[] {
  const beforeView = viewOf(before, path);
  const afterView = viewOf(after, path);
  const rows: ElementDiffRow[] = [];

  const beforeNodes = new Map((beforeView?.nodes ?? []).map((n) => [n.id, n]));
  const afterNodes = new Map((afterView?.nodes ?? []).map((n) => [n.id, n]));
  for (const [id, node] of afterNodes) {
    const kind = node.type === 'group' ? 'group' : 'element';
    const was = beforeNodes.get(id);
    if (!was) {
      // What a new shape is drawn as is there to see; what it is declared to be is not, until someone asks.
      rows.push({ kind, id, change: 'added', label: node.text ?? '', ...(node.classifications ? { fields: [{ field: 'classifications', after: classified(node.classifications) }] } : {}) });
      continue;
    }
    const fields = changedFields(nodeFields(was), nodeFields(node));
    if (fields.length) rows.push({ kind, id, change: 'modified', label: node.text ?? was.text ?? '', fields });
  }
  for (const [id, was] of beforeNodes) {
    if (!afterNodes.has(id)) rows.push({ kind: was.type === 'group' ? 'group' : 'element', id, change: 'removed', label: was.text ?? '' });
  }

  const beforeEdges = new Map((beforeView?.edges ?? []).map((e) => [e.id, e]));
  const afterEdges = new Map((afterView?.edges ?? []).map((e) => [e.id, e]));
  for (const [id, edge] of afterEdges) {
    const was = beforeEdges.get(id);
    if (!was) {
      rows.push({ kind: 'relationship', id, change: 'added', label: edge.label ?? '' });
      continue;
    }
    const fields = changedFields(edgeFields(was), edgeFields(edge));
    if (fields.length) rows.push({ kind: 'relationship', id, change: 'modified', label: edge.label ?? was.label ?? '', fields });
  }
  for (const [id, was] of beforeEdges) {
    if (!afterEdges.has(id)) rows.push({ kind: 'relationship', id, change: 'removed', label: was.label ?? '' });
  }

  const attachmentsIn = (view: DraftDocument | undefined) => new Map((view ? [...view.nodes, ...view.edges] : []).flatMap((host) => (host.attachments ?? []).map((attachment) => [attachment.id, { attachment, hostId: host.id, host: 'source' in host ? host.label ?? host.id : host.text ?? host.id }] as const)));
  const beforeAttachments = attachmentsIn(beforeView);
  const afterAttachments = attachmentsIn(afterView);
  for (const [id, item] of afterAttachments) {
    const was = beforeAttachments.get(id);
    const fields = was ? changedFields(attachmentFields(was.attachment), attachmentFields(item.attachment)) : undefined;
    if (was && was.hostId !== item.hostId) fields?.push({ field: 'about', before: was.host, after: item.host });
    if (!was || fields?.length) rows.push({ kind: 'attachment', id, change: was ? 'modified' : 'added', label: `${item.host} ▸ ${item.attachment.type === 'code' ? 'Code' : 'Note'}`, fields });
  }
  for (const [id, item] of beforeAttachments) if (!afterAttachments.has(id)) rows.push({ kind: 'attachment', id, change: 'removed', label: `${item.host} ▸ ${item.attachment.type === 'code' ? 'Code' : 'Note'}` });

  // Open points are root-only, so they are compared on the file. A point is never an element: one a
  // proposal raises, resolves or rewords shows as its own row — resolving one is a change a reviewer
  // accepts knowingly, never a side effect of accepting the architecture.
  if (includeRootMetadata) {
  const beforePoints = new Map((before.openPoints ?? []).map((p) => [p.id, p]));
  const afterPoints = new Map((after.openPoints ?? []).map((p) => [p.id, p]));
  for (const [id, point] of afterPoints) {
    const was = beforePoints.get(id);
    if (!was) {
      const replies = replyFields(undefined, point);
      rows.push({ kind: 'open point', id, change: 'added', label: pointLabel(point), ...(replies.length ? { fields: replies } : {}) });
      continue;
    }
    const fields = [...changedFields(pointFields(was), pointFields(point)), ...replyFields(was, point)];
    if (fields.length) rows.push({ kind: 'open point', id, change: 'modified', label: pointLabel(point), fields });
  }
  for (const [id, was] of beforePoints) {
    if (!afterPoints.has(id)) rows.push({ kind: 'open point', id, change: 'removed', label: pointLabel(was) });
  }

  }

  const beforeFlows = new Map((beforeView?.flows ?? []).map((f) => [f.id, f]));
  const afterFlows = new Map((afterView?.flows ?? []).map((f) => [f.id, f]));
  for (const [id, flow] of afterFlows) {
    const was = beforeFlows.get(id);
    // A new flow is listed with what it tells too: its steps, where they go and the notes on them
    // are an agent's words as much as a changed flow's are. Its title is the row's own name.
    const fields = was
      ? changedFields(flowFields(was, beforeView, flow), flowFields(flow, afterView, was))
      : changedFields({}, flowFields(flow, afterView)).filter((field) => field.field !== 'title');
    if (!was || fields.length) rows.push({ kind: 'flow', id, change: was ? 'modified' : 'added', label: flow.title, fields });
  }
  for (const [id, flow] of beforeFlows) if (!afterFlows.has(id)) rows.push({ kind: 'flow', id, change: 'removed', label: flow.title });
  if (beforeView?.level !== afterView?.level) rows.push({ kind: 'view', id: '@level', change: 'modified', label: 'C4 level', fields: [{ field: 'level', before: beforeView?.level, after: afterView?.level }] });
  for (const id of new Set([...beforeNodes.keys(), ...afterNodes.keys()])) {
    const node = afterNodes.get(id);
    const was = beforeNodes.get(id);
    if (was?.inside !== node?.inside && (was?.inside || node?.inside)) {
      for (const child of diffAt(before, after, [...path, id], false)) rows.push({ ...child, path: child.path ?? [...path, id], label: `${node?.text ?? was?.text ?? id} ▸ ${child.label}` });
    }
  }
  return rows;
}

/** MCP previews keep a bounded diagnostic diff. The native review keeps the full field values. */
export function diffForPreview(before: DraftDocument, after: DraftDocument, path: DepthPath) {
  // Where things sit is the app's, not the agent's (it never sends coordinates), and an `arrange`
  // preview would otherwise list every shape and connector it touched: tens of KB of numbers that
  // say nothing the render doesn't show better. Geometry-only changes are counted instead.
  let moved = 0;
  let rerouted = 0;
  const full: ElementDiffRow[] = [];
  for (const row of diffForReview(before, after, path)) {
    const meaningful = row.change === 'modified' ? row.fields?.filter((field) => !GEOMETRY_FIELDS.has(field.field)) : undefined;
    if (meaningful && !meaningful.length) {
      if (row.kind === 'relationship') rerouted += 1;
      else moved += 1;
    } else full.push(meaningful ? { ...row, fields: meaningful } : row);
  }
  const diff: Record<string, unknown>[] = [];
  let bytes = 0;
  const shorten = (value: string | undefined) => value === undefined ? undefined : [...value].slice(0, 400).join('');
  for (const row of full) {
    const bounded = { ...row, label: [...row.label].slice(0, 200).join(''), fields: row.fields?.map((field) => ({ ...field, before: shorten(field.before), after: shorten(field.after), ...(field.before && [...field.before].length > 400 ? { beforeTruncated: true } : {}), ...(field.after && [...field.after].length > 400 ? { afterTruncated: true } : {}) })) };
    const size = new TextEncoder().encode(JSON.stringify(bounded)).length;
    if (diff.length >= 100 || bytes + size > 64 * 1024) break;
    bytes += size;
    diff.push(bounded);
  }
  return {
    diff,
    ...(diff.length < full.length ? { diffDropped: full.length - diff.length } : {}),
    ...(moved || rerouted ? { layoutChanges: { ...(moved ? { moved } : {}), ...(rerouted ? { rerouted } : {}) } } : {}),
  };
}

function pointLabel(point: OpenPoint): string {
  return `${OPEN_POINT_LABELS[point.kind]}${point.context ? ` · ${point.context}` : ''}`;
}

/** A reply as the review shows it: its words, and the name it is signed with when it has one. */
function replyText(reply: OpenPointReply): string {
  return reply.by ? `${reply.text} (${reply.by})` : reply.text;
}

/**
 * Every reply `after` adds, rewords or removes against `before`, one `reply` field each, in the
 * point's order. Replies are words someone put in the diagram, an agent's as much as a person's,
 * so none changes unread (`set.reply` in `patch.ts`).
 */
function replyFields(before: OpenPoint | undefined, after: OpenPoint): DiffField[] {
  const was = new Map((before?.replies ?? []).map((reply) => [reply.id, reply]));
  const now = new Set((after.replies ?? []).map((reply) => reply.id));
  const fields: DiffField[] = [];
  for (const reply of after.replies ?? []) {
    const prior = was.get(reply.id);
    const text = replyText(reply);
    const previous = prior ? replyText(prior) : undefined;
    if (previous !== text) fields.push({ field: 'reply', before: previous, after: text });
  }
  for (const reply of before?.replies ?? []) if (!now.has(reply.id)) fields.push({ field: 'reply', before: replyText(reply), after: undefined });
  return fields;
}

function pointFields(point: OpenPoint): Record<string, string | undefined> {
  return {
    kind: point.kind,
    context: point.context,
    resolved: point.resolved ? 'yes' : undefined,
    resolution: point.resolution,
    about: point.targets.map((t) => t.id).join(', '),
  };
}
