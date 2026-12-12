/**
 * The host's check on every change a collaborator sends.
 *
 * A collaborator's copy of Draft Canvas could be anything — an older build, a modified one, a script
 * speaking the protocol. Nothing it sends reaches the owner's file without passing the same
 * validation a file from disk does: each element is run through `normalizeDocument` on a one-element
 * document, so every field is whitelisted, clamped and cut to the same limits, and anything that
 * comes back with a different id (unsafe, duplicated) is refused outright rather than renamed —
 * a renamed element would be a new element the sender never sees acknowledged.
 *
 * References between elements are shape-checked here and settled by `repairReferences` once the
 * changes are applied, against the file as it is then, not as the sender last saw it.
 *
 * A `fields` change names part of an element, and part of an element cannot be checked on its own:
 * whether a kind, a size or a number of instances may stand depends on what the element is. So it
 * is read against the file it is about to be applied to: laid over the element as it is there, the
 * result put through the same validation, and what comes out is the change. The check is for that
 * one file, which is why `sanitizeChanges` is handed it.
 */
import { LIMITS } from '../document/limits';
import { cleanTitle } from '../document/sanitize';
import { CURRENT_VERSION, DRAFT_FORMAT, VIEW_LEVELS, type DocumentSource, type DraftDocument, type DraftEdge, type DraftFlow, type DraftSettings, type OpenPoint, type SourceEvidence, type ViewLevel } from '../document/types';
import { normalizeSources } from '../document/sources';
import { confirmedHolds, provenanceAsHeld } from '../document/evidence';
import { normalizeStyle } from '../document/style';
import { normalizeDocument } from '../document/validate';
import { parseInkStroke } from '../document/ink';
import { parseReplies } from '../document/openPoints';
import { isRecord } from '../lib/isRecord';
import { replyKey, ROOT_ROOM, type Change, type Collection, type NodeValue } from './changes';
import { fieldsBetween, nodeValue, pointOwn } from './diff';
import { elementsOf, indexOf } from './fileIndex';

/** More changes than this in one patch is not an edit anybody made by hand or by command. */
export const MAX_CHANGES_PER_PATCH = LIMITS.maxNodes + LIMITS.maxEdges + LIMITS.maxOpenPoints * (1 + LIMITS.maxOpenPointReplies) + LIMITS.maxFlows + LIMITS.maxInkStrokes + 64;

export type SanitizeResult = { ok: true; changes: Change[] } | { ok: false; reason: string };

export interface SanitizeOptions {
  /**
   * The owner's own edit, about to be sent (`HostCore.commitLocal`). Nothing in it is refused for
   * being something a load would change: the owner's file is the authority, and what matters is
   * that every copy is sent it the way a load keeps it. From anybody else, such a field is refused.
   */
  own?: boolean;
  /**
   * The owner's commit, read by a collaborator (`GuestSession`). The owner's file is the authority,
   * so what its references say about how they were read stands. Anything else (a collaborator's
   * patch, read by the owner) is held to `provenanceAsHeld`: a reference says a reader of a connected
   * source found it only where the element already held it so.
   */
  fromOwner?: boolean;
  /**
   * What an element that is no longer in `file` cited, for one that comes back under its id
   * (`HostCore`, where references are shared): a collaborator's undo of their own deletion hands
   * back what the element held, and that keeps how it was read.
   */
  held?: (kind: 'node' | 'edge', value: NodeValue | DraftEdge) => readonly SourceEvidence[] | undefined;
}

/**
 * `raw` as changes that may be applied to `file`, and to no other: the file the owner holds when a
 * collaborator's patch arrives, the confirmed copy a collaborator holds when the owner's commit does.
 */
export function sanitizeChanges(raw: unknown, file: DraftDocument, options: SanitizeOptions = {}): SanitizeResult {
  if (!Array.isArray(raw)) return refuse('changes must be a list');
  if (raw.length > MAX_CHANGES_PER_PATCH) return refuse('too many changes');
  const changes: Change[] = [];
  // A diff names each element's value at most once (a move is listed apart from it); a patch that
  // names one twice is not an edit anybody made, and is how one id could be put in two rooms.
  const named = new Set<string>();
  for (const candidate of raw) {
    // Named before it is read: a change to fields of something that is gone reads as nothing, and
    // a second naming of the same element is still not an edit anybody made.
    const key = namedBy(candidate);
    if (key) {
      if (named.has(key)) return refuse('the same element twice');
      named.add(key);
    }
    const change = sanitizeChange(candidate, file, options.own === true, options.own === true || options.fromOwner === true ? null : (options.held ?? (() => undefined)));
    if (typeof change === 'string') return refuse(change);
    if (change) changes.push(change);
  }
  return { ok: true, changes };
}

/** What a change names, when it names one element: a value and a `fields` change share the name. */
function namedBy(candidate: unknown): string | null {
  if (!isRecord(candidate) || typeof candidate.id !== 'string') return null;
  switch (candidate.kind) {
    case 'node':
    case 'edge':
    case 'flow':
    case 'ink':
    case 'point':
      return `${candidate.kind}:${candidate.id}`;
    case 'reply':
      return typeof candidate.point === 'string' ? replyKey(candidate.point, candidate.id) : null;
    case 'fields':
      return `${String(candidate.target)}:${candidate.id}`;
    case 'move':
      return `move:${String(candidate.target)}:${candidate.id}`;
    default:
      return null;
  }
}

function refuse(reason: string): SanitizeResult {
  return { ok: false, reason };
}

/** Ids as `validate.ts` accepts them. Node ids are room path segments too, so no control characters. */
export function safeId(value: unknown, node = false): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > LIMITS.maxIdLength || value.trim() !== value) return null;
  if (node) {
    for (let i = 0; i < value.length; i += 1) {
      const code = value.charCodeAt(i);
      if (code <= 0x1f || code === 0x7f) return null;
    }
  }
  return value;
}

function roomOf(value: unknown): string | null {
  return value === ROOT_ROOM ? ROOT_ROOM : safeId(value, true);
}

/** What a removed element held, by kind and value (`SanitizeOptions.held`). */
type Held = NonNullable<SanitizeOptions['held']>;

/**
 * A change, a reason it is refused, or `null` for one that is read and changes nothing. `held`:
 * `null` from the owner, whose references keep what they say about how they were read
 * (`fromOwner`); for anybody else, what removed elements held (`provenanceOf`).
 */
function sanitizeChange(candidate: unknown, file: DraftDocument, own: boolean, held: Held | null): Change | string | null {
  if (!isRecord(candidate)) return 'unreadable change';
  switch (candidate.kind) {
    case 'fields':
      return sanitizeFields(candidate, file, own, held === null);
    case 'node': {
      const id = safeId(candidate.id, true);
      const room = roomOf(candidate.room);
      if (!id || room === null) return 'unreadable node change';
      if (candidate.value === null) return { kind: 'node', id, room, value: null };
      const value = sanitizeNode(candidate.value, id);
      if (!value) return `unreadable node ${id}`;
      const read = held === null ? value : provenanceOf(value, file, 'node', held);
      return { kind: 'node', id, room, value: own || held === null ? read : boxAsLocked(keptOnlyAsHeld(read, file, 'node'), file) };
    }
    case 'edge': {
      const id = safeId(candidate.id);
      const room = roomOf(candidate.room);
      if (!id || room === null) return 'unreadable connector change';
      if (candidate.value === null) return { kind: 'edge', id, room, value: null };
      const value = sanitizeEdge(candidate.value, id, file.sources ?? []);
      return value ? { kind: 'edge', id, room, value: own ? value : held === null ? joinOnlyAsHeld(value, file) : keptOnlyAsHeld(joinOnlyAsHeld(provenanceOf(value, file, 'edge', held), file), file, 'edge') } : `unreadable connector ${id}`;
    }
    case 'flow': {
      const id = safeId(candidate.id);
      const room = roomOf(candidate.room);
      if (!id || room === null) return 'unreadable flow change';
      if (candidate.value === null) return { kind: 'flow', id, room, value: null };
      const value = sanitizeFlow(candidate.value, id);
      return value ? { kind: 'flow', id, room, value } : `unreadable flow ${id}`;
    }
    case 'ink': {
      const id = safeId(candidate.id);
      const room = roomOf(candidate.room);
      if (!id || room === null) return 'unreadable sketch change';
      if (candidate.value === null) return { kind: 'ink', id, room, value: null };
      // The same repair a stroke in a file gets; a stroke is self-contained, so nothing to settle later.
      const value = parseInkStroke(candidate.value, id);
      return value ? { kind: 'ink', id, room, value } : `unreadable sketch ${id}`;
    }
    case 'point': {
      const id = safeId(candidate.id);
      if (!id) return 'unreadable open point change';
      if (candidate.value === null) return { kind: 'point', id, value: null };
      const value = sanitizePoint(candidate.value, id);
      // A point travels without its replies, whatever it was sent with: they change only one by one
      // (`reply`), so nobody's change to a point's words can take away a reply somebody else wrote.
      return value ? { kind: 'point', id, value: pointOwn(value), apart: true } : `unreadable open point ${id}`;
    }
    case 'reply': {
      const point = safeId(candidate.point);
      const id = safeId(candidate.id);
      if (!point || !id) return 'unreadable reply change';
      if (candidate.value === null) return { kind: 'reply', point, id, value: null };
      const value = isRecord(candidate.value) && candidate.value.id === id ? parseReplies([candidate.value])?.[0] : undefined;
      return value && value.id === id ? { kind: 'reply', point, id, value } : `unreadable reply ${id}`;
    }
    case 'move': {
      const target = candidate.target;
      if (target !== 'node' && target !== 'edge' && target !== 'flow' && target !== 'ink') return 'unreadable move';
      const id = safeId(candidate.id, target === 'node');
      const room = roomOf(candidate.room);
      if (!id || room === null) return 'unreadable move';
      return { kind: 'move', target, id, room };
    }
    case 'title': {
      if (typeof candidate.value !== 'string') return 'unreadable title';
      return { kind: 'title', value: cleanTitle(candidate.value) };
    }
    case 'settings': {
      const value = sanitizeSettings(candidate.value);
      return value ? { kind: 'settings', value } : 'unreadable settings';
    }
    case 'style': {
      if (candidate.value === null) return { kind: 'style', value: null };
      // The same check a style in a file gets: rebuilt from a whitelist, drawings kept only whole.
      const value = normalizeStyle(candidate.value).style;
      return value ? { kind: 'style', value } : 'unreadable style';
    }
    case 'sources': {
      if (!Array.isArray(candidate.value) || candidate.value.length > LIMITS.maxSources) return 'unreadable sources';
      // The same check the list in a file gets: an id and a name each, and nothing else kept. An
      // entry a load would drop is refused, so no copy holds a list the others do not.
      const value = normalizeSources(candidate.value).sources ?? [];
      return value.length === candidate.value.length ? { kind: 'sources', value } : 'unreadable sources';
    }
    case 'level': {
      const room = roomOf(candidate.room);
      if (room === null) return 'unreadable level';
      if (candidate.value === null) return { kind: 'level', room, value: null };
      if (typeof candidate.value !== 'string' || !(VIEW_LEVELS as readonly string[]).includes(candidate.value)) return 'unreadable level';
      return { kind: 'level', room, value: candidate.value as ViewLevel };
    }
    case 'order': {
      const room = roomOf(candidate.room);
      const collection = candidate.collection;
      if (room === null || !isCollection(collection) || !Array.isArray(candidate.ids)) return 'unreadable order';
      if (collection === 'points' && room !== ROOT_ROOM) return 'unreadable order';
      if (candidate.ids.length > ORDER_LIMITS[collection]) return 'order too long';
      const ids: string[] = [];
      for (const raw of candidate.ids) {
        const id = safeId(raw, collection === 'nodes');
        if (!id) return 'unreadable order';
        ids.push(id);
      }
      return { kind: 'order', room, collection, ids };
    }
    default:
      return 'unknown change';
  }
}

const ORDER_LIMITS: Record<Collection, number> = {
  nodes: LIMITS.maxNodes,
  edges: LIMITS.maxEdges,
  flows: LIMITS.maxFlows,
  ink: LIMITS.maxInkStrokes,
  points: LIMITS.maxOpenPoints,
};

function isCollection(value: unknown): value is Collection {
  return value === 'nodes' || value === 'edges' || value === 'flows' || value === 'ink' || value === 'points';
}

/**
 * A collaborator's whole shape with its box as the owner's file has it, where the file holds that
 * shape position-locked and the value keeps it so (`DraftNode.held`): the same rule a `fields`
 * change is read by, for a shape sent whole. A sequence keeps its place and is sized by what it holds.
 */
function boxAsLocked(value: NodeValue, file: DraftDocument): NodeValue {
  if (value.held !== true) return value;
  const located = elementsOf(indexOf(file), 'node').get(value.id);
  const current = located?.value as { held?: boolean; x: number; y: number; width: number; height: number } | undefined;
  if (!current || current.held !== true) return value;
  const size = value.type === 'sequence' ? { width: value.width, height: value.height } : { width: current.width, height: current.height };
  if (value.x === current.x && value.y === current.y && value.width === size.width && value.height === size.height) return value;
  return { ...value, x: current.x, y: current.y, ...size };
}

/* ------------------------------------------------------ fields changes -- */

/** More names than an element has fields is not a change to one. */
const MAX_FIELDS = 96;

/**
 * A `fields` change as it may be applied to `file`.
 *
 * The change is laid over the element as `file` has it and the whole result validated, the way a
 * whole value is. What comes back is the difference between the element and that validated result,
 * so applying it is a plain overlay and still leaves an element a load would not alter. Along the way:
 *
 * - It can never name `id` or `inside`: refused outright.
 * - A field validation would replace with something else is refused: a type that is no type, a
 *   kind there is no such kind of, a word where a number goes. What a load only tidies is taken as
 *   tidied, as it is in a whole value: a number (rounded, held within its limits), text (trimmed,
 *   cut to its length: editors do send a condition with a space after it), and what is inside a
 *   list or a record (a shape's notes, a sequence, an anchor), which has rules of its own.
 * - A field validation leaves off the element altogether is a field the element does not have
 *   afterwards. For a name the schema does not have, or a kind chosen for a shape somebody has
 *   since turned into something else, that changes nothing, and refusing it would refuse a whole
 *   patch for one field that lost a race. For a field the element did have, it is the field taken
 *   away: `textBold: false` is how an editor says "not bold", a load keeps `textBold` only while it
 *   is true, and keeping the old value there left the two ends disagreeing about a toggle.
 * - Fields of an element `file` does not have change nothing: `null`.
 *
 * `own` is the owner's own edit, sent as a load keeps it and never refused for needing that.
 */
function sanitizeFields(candidate: Record<string, unknown>, file: DraftDocument, own: boolean, trusted: boolean): Change | string | null {
  const target = candidate.target;
  if (target !== 'node' && target !== 'edge') return 'unreadable fields change';
  const id = safeId(candidate.id, target === 'node');
  if (!id || !isRecord(candidate.set)) return 'unreadable fields change';
  const set = candidate.set;
  const unset = candidate.unset === undefined ? [] : candidate.unset;
  if (!Array.isArray(unset) || unset.some((key) => typeof key !== 'string')) return 'unreadable fields change';
  const keys = Object.keys(set).filter((key) => set[key] !== undefined);
  if (keys.length + unset.length > MAX_FIELDS) return 'too many fields';
  for (const key of [...keys, ...(unset as string[])]) {
    if (key === 'id' || key === 'inside' || key === '__proto__') return `a fields change cannot name ${key}`;
  }
  // The ends of a connector are references, read as one before anything is built on them.
  if (target === 'edge') {
    if ((set.source !== undefined && !safeId(set.source, true)) || (set.target !== undefined && !safeId(set.target, true))) return `unreadable connector ${id}`;
    if ((unset as string[]).some((key) => key === 'source' || key === 'target')) return `a connector cannot lose an end: ${id}`;
  }

  const located = elementsOf(indexOf(file), target).get(id);
  if (!located) return null;
  const current = (target === 'node' ? nodeValue(located.value as Parameters<typeof nodeValue>[0]) : located.value) as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...current };
  // A shape position-locked in the owner's file (`DraftNode.held`) keeps its box against a
  // collaborator's patch: a move made before the lock reached them arrives after it, and must not
  // take the shape off where it was locked. Only where and how big; whatever else the same patch
  // says about the shape still applies, and a patch that unlocks it moves it too, as an unlock then
  // a move would. The owner's own word is not read this way: their editor already kept the lock.
  const lockedBox = target === 'node' && !own && !trusted && current.held === true && !(unset as string[]).includes('held') && (set.held === undefined || set.held === true);
  const boxKept = (key: string): boolean => lockedBox && (key === 'x' || key === 'y' || (current.type !== 'sequence' && (key === 'width' || key === 'height')));
  // A join is the owner's to make or take back, and so is what the owner keeps as drawn against a
  // source: a collaborator's word on either is not read.
  // `trusted` is the owner's word too (their commit, read by a collaborator), so it keeps `kept`.
  const theirs = (key: string): boolean => own || (key !== 'kept' && (target !== 'edge' || key !== 'confirmed') && !boxKept(key)) || (trusted && key === 'kept');
  for (const key of keys) if (theirs(key)) merged[key] = set[key];
  for (const key of unset as string[]) if (theirs(key)) delete merged[key];
  // Their change to what it joins (its ends, its references) leaves nothing joined.
  if (!own && target === 'edge' && merged.confirmed !== undefined && ['source', 'target', 'evidence'].some((key) => keys.includes(key) || (unset as string[]).includes(key))) delete merged.confirmed;
  const result = (target === 'node' ? sanitizeNode(merged, id) : sanitizeEdge(merged, id, file.sources ?? [])) as Record<string, unknown> | null;
  // Unreadable as this element now (a connector whose two ends became one shape): not applied.
  if (!result) return null;
  if (!trusted && Array.isArray(result.evidence)) result.evidence = provenanceAsHeld(result.evidence as SourceEvidence[], current.evidence as SourceEvidence[] | undefined).entries;
  if (!own) {
    // A field the result does not have is the field taken away, never a reason to refuse.
    for (const key of keys) if (theirs(key) && result[key] !== undefined && !keptAs(set[key], result[key])) return `unreadable ${key} on ${id}`;
    // A field every element of its kind has (its type, its position) cannot be taken away.
    for (const key of unset as string[]) if (theirs(key) && result[key] !== undefined) return `${key} cannot be removed from ${id}`;
  }
  const fields = fieldsBetween(current, result);
  return fields ? ({ kind: 'fields', target, id, ...fields } as Change) : null;
}

/**
 * A collaborator's whole shape or connector with its references held to `provenanceAsHeld`, against
 * what the element under that id cites in `file`, wherever it is (a cut and paste is a removal and a
 * value under the same id), or held when it left (`SanitizeOptions.held`). A new element holds nothing, so nothing it cites says a reader found it:
 * a shape sent under the id a source's fact would be drawn under is not taken for that fact
 * (`agent/discovered.ts`'s `cites`).
 */
function provenanceOf<T extends NodeValue | DraftEdge>(value: T, file: DraftDocument, kind: 'node' | 'edge', removed: Held): T {
  if (!value.evidence) return value;
  const located = elementsOf(indexOf(file), kind).get(value.id)?.value as { evidence?: SourceEvidence[] } | undefined;
  const read = provenanceAsHeld(value.evidence, located ? located.evidence : removed(kind, value));
  return read.dropped ? { ...value, evidence: read.entries } : value;
}

/** Whether validation kept a field as it was sent, give or take what it may tidy (`sanitizeFields`). */
function keptAs(sent: unknown, kept: unknown): boolean {
  if (typeof sent === 'number') return typeof kept === 'number';
  // Trimmed or cut, what is kept is still part of what was sent; a default put in its place is not.
  if (typeof sent === 'string') return typeof kept === 'string' && (kept === sent || (kept.length > 0 && sent.includes(kept)));
  if (sent === null || typeof sent !== 'object') return sent === kept;
  return kept !== null && typeof kept === 'object' && Array.isArray(sent) === Array.isArray(kept);
}

/**
 * Whether a shape or a connector is one a load would keep exactly as it is. What selective undo
 * asks of an element it has put together from two people's fields, before it lets it stand.
 */
export function keptByLoad(kind: 'node' | 'edge', value: Record<string, unknown>): boolean {
  const read = asLoadKeeps(kind, value);
  return read !== null && fieldsBetween(value, read) === null;
}

/**
 * A collaborator's whole connector, with the owner's join where it stands: on the same connector,
 * between the same ends, citing the same references. They never make one, and never keep one on
 * something else.
 */
function joinOnlyAsHeld(value: DraftEdge, file: DraftDocument): DraftEdge {
  const current = elementsOf(indexOf(file), 'edge').get(value.id)?.value as DraftEdge | undefined;
  const same = current?.confirmed === true && current.source === value.source && current.target === value.target && JSON.stringify(current.evidence ?? []) === JSON.stringify(value.evidence ?? []);
  const { confirmed: _confirmed, ...rest } = value;
  return same ? { ...rest, confirmed: true } : rest;
}

/**
 * A collaborator's whole shape or connector with what the owner keeps as drawn as the owner has it:
 * the element under that id in `file` keeps its own `kept`, and a new one keeps none. They never
 * set it, clear it or carry it onto something else.
 */
function keptOnlyAsHeld<T extends { id: string; kept?: unknown }>(value: T, file: DraftDocument, kind: 'node' | 'edge'): T {
  const current = elementsOf(indexOf(file), kind).get(value.id)?.value as { kept?: unknown } | undefined;
  const { kept: _kept, ...rest } = value;
  return (current?.kept === undefined ? rest : { ...rest, kept: current.kept }) as T;
}

/** A shape or a connector as a load would keep it, or `null` for one it would not keep at all. */
export function asLoadKeeps(kind: 'node' | 'edge', value: Record<string, unknown>): Record<string, unknown> | null {
  if (typeof value.id !== 'string') return null;
  return (kind === 'node' ? sanitizeNode(value, value.id) : sanitizeEdge(value, value.id)) as Record<string, unknown> | null;
}

/* --------------------------------------------- one-element documents -- */

function documentOf(parts: { nodes?: unknown[]; edges?: unknown[]; flows?: unknown[]; openPoints?: unknown[]; settings?: unknown; sources?: unknown[] }) {
  return normalizeDocument({
    ...(parts.sources ? { sources: parts.sources } : {}),
    format: DRAFT_FORMAT,
    version: CURRENT_VERSION,
    metadata: { id: 'collab', title: 'collab', createdAt: 0, updatedAt: 0 },
    nodes: parts.nodes ?? [],
    edges: parts.edges ?? [],
    flows: parts.flows ?? [],
    openPoints: parts.openPoints ?? [],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: parts.settings ?? {},
  });
}

/** A stand-in for an element a value refers to, so validation keeps the reference to it. */
function stubNode(id: string) {
  return { id, type: 'service', x: 0, y: 0, width: 100, height: 60, z: 0 };
}

/** Ids for stand-ins that cannot collide with any id the value itself names. */
function freshIds(taken: ReadonlySet<string>, count: number): string[] {
  const out: string[] = [];
  for (let n = 0; out.length < count; n += 1) {
    const id = `collab-stub-${n}`;
    if (!taken.has(id)) out.push(id);
  }
  return out;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function sanitizeNode(raw: unknown, id: string): NodeValue | null {
  if (!isRecord(raw) || raw.id !== id) return null;
  // Rooms travel as changes to their own elements, never inside a node's value.
  const { inside: _inside, parentId, ...rest } = raw;
  const result = documentOf({ nodes: [rest] });
  if (!result.ok || result.document.nodes.length !== 1) return null;
  const node = result.document.nodes[0]!;
  if (node.id !== id) return null;
  // Validation only keeps a membership it can see the boundary for; whether that boundary exists is
  // `repairReferences`'s question, asked of the real room.
  const parent = safeId(parentId, true);
  if (parent && parent !== id) node.parentId = parent;
  return node;
}

/**
 * A connector as a load keeps it. A person's join of its references (`confirmed`) is held to the
 * sources `sources` lists, as a load holds it to the file's; with none given (a value read on its
 * own) to its references naming two sources.
 */
function sanitizeEdge(raw: unknown, id: string, sources?: readonly DocumentSource[]): DraftEdge | null {
  if (!isRecord(raw) || raw.id !== id) return null;
  const source = safeId(raw.source, true);
  const target = safeId(raw.target, true);
  if (!source || !target || source === target) return null;
  // The connector a compensation undoes is not in this one-edge document, so validation would drop
  // the link and every collaborator's edit would unlink the owner's compensating actions.
  const { compensationFor, compensationVisible, ...rest } = raw;
  const result = documentOf({ nodes: [stubNode(source), stubNode(target)], edges: [rest], ...(sources ? { sources: [...sources] } : {}) });
  if (!result.ok || result.document.edges.length !== 1) return null;
  const edge = result.document.edges[0]!;
  if (!sources && rest.confirmed === true && confirmedHolds(edge.evidence)) edge.confirmed = true;
  if (edge.id !== id || edge.source !== source || edge.target !== target) return null;
  // Whether the parent exists and can be compensated is `repairReferences`'s question, asked of the real room.
  const parent = safeId(compensationFor);
  if (edge.semantic === 'compensates' && parent && parent !== id) {
    edge.compensationFor = parent;
    if (typeof compensationVisible === 'boolean') edge.compensationVisible = compensationVisible;
  }
  return edge;
}

function sanitizeFlow(raw: unknown, id: string): DraftFlow | null {
  if (!isRecord(raw) || raw.id !== id) return null;
  const steps = Array.isArray(raw.steps) ? raw.steps.slice(0, LIMITS.maxStepsPerFlow) : [];
  const edgeIds = new Set<string>();
  const nodeIds = new Set<string>();
  for (const step of steps) {
    if (!isRecord(step)) continue;
    const primary = safeId(step.edgeId);
    if (primary) edgeIds.add(primary);
    for (const ref of strings(step.extraEdgeIds).slice(0, LIMITS.maxExtraMembersPerStep)) if (safeId(ref)) edgeIds.add(ref);
    for (const ref of strings(step.extraNodeIds).slice(0, LIMITS.maxExtraMembersPerStep)) if (safeId(ref, true)) nodeIds.add(ref);
    // What a step takes down needs a stand-in as well, or validation drops it as dangling.
    for (const ref of strings(step.down).slice(0, LIMITS.maxStepDown)) if (safeId(ref, true)) nodeIds.add(ref);
    // The shape a step goes inside needs a stand-in too, or validation drops `enter` as dangling.
    // Whether the real shape is there, and is one that can hold an inside (a stand-in always is),
    // is `repairReferences`'s question; the flow it names is in another room and is nobody's to
    // check here.
    const entered = isRecord(step.enter) ? step.enter.nodeId : undefined;
    if (typeof entered === 'string' && safeId(entered, true)) nodeIds.add(entered);
  }
  // Reuse spotlighted shapes for the stand-in connectors. Two extra stubs would push a valid flow
  // covering every allowed shape past maxNodes, silently trimming its last two references.
  const ids = [...nodeIds];
  ids.push(...freshIds(nodeIds, Math.max(0, 2 - ids.length)));
  const [from, to] = ids as [string, string, ...string[]];
  const nodes = ids.map(stubNode);
  const edges = [...edgeIds].map((edgeId) => ({ id: edgeId, source: from, target: to }));
  const { variantOf, ...rest } = raw;
  const result = documentOf({ nodes, edges, flows: [{ ...rest, steps }] });
  if (!result.ok || result.document.flows.length !== 1) return null;
  const flow = result.document.flows[0]!;
  if (flow.id !== id) return null;
  const variant = safeId(variantOf);
  if (variant && variant !== id) flow.variantOf = variant;
  return flow;
}

function sanitizePoint(raw: unknown, id: string): OpenPoint | null {
  if (!isRecord(raw) || raw.id !== id || !Array.isArray(raw.targets)) return null;
  const targets = raw.targets.slice(0, LIMITS.maxOpenPointTargets).filter(isRecord);
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  for (const target of targets) {
    if (target.kind === 'node' && safeId(target.id, true)) nodeIds.add(target.id as string);
    else if (target.kind === 'edge' && safeId(target.id)) edgeIds.add(target.id as string);
  }
  const [from, to] = freshIds(nodeIds, 2) as [string, string];
  const result = documentOf({
    nodes: [stubNode(from), stubNode(to), ...[...nodeIds].map(stubNode)],
    edges: [...edgeIds].map((edgeId) => ({ id: edgeId, source: from, target: to })),
    openPoints: [{ ...raw, targets }],
  });
  if (!result.ok || result.document.openPoints.length !== 1) return null;
  const point = result.document.openPoints[0]!;
  return point.id === id ? point : null;
}

function sanitizeSettings(raw: unknown): DraftSettings | null {
  if (!isRecord(raw)) return null;
  const result = documentOf({ settings: raw });
  if (!result.ok) return null;
  return result.document.settings;
}
