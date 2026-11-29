/**
 * The changes that turn one version of a file into another.
 *
 * The contract, and what the property tests hold it to: `applyChanges(a, diffFile(a, b))` is `b` —
 * every element, every room, every order and level, the title, the settings and the open points —
 * leaving out only what is never shared: each person's camera (the document's and every room's
 * viewport) and the file's own bookkeeping (`metadata` other than its title). A host broadcasting
 * the diff of each of its commits therefore keeps every collaborator's copy equal to its own.
 *
 * Source references are the one part a caller may leave out (`DiffOptions.sources`): the evidence a
 * shape or connector cites and the file's list of connected sources. Left out, they are not in the
 * comparison at all, so `applyChanges(a, diffFile(a, b, off), off)` is `b` with `a`'s references:
 * what a session whose owner has not chosen to share them sends, and what it takes.
 *
 * Operations share unchanged structure, so most comparisons end at identity; the rest compare values,
 * never serialized text — a keystroke in a thousand-shape diagram must not stringify the diagram.
 *
 * A shape or connector that is in both versions is told field by field (`fields`): only the
 * top-level fields that differ. That is what lets two people's changes to different fields of one
 * element both land. Something new is told whole, and something gone as `null`.
 */
import { withoutEvidence } from '../document/sources';
import type { DraftDocument, DraftNode, OpenPoint, OpenPointReply } from '../document/types';
import { ROOT_ROOM, type Change, type NodeValue, type RoomId } from './changes';
import { sameExcept, sameValue } from './equal';
import { elementsOf, indexOf, itemsOf, type ElementKind, type FileIndex, type Located } from './fileIndex';

/** A node's own fields — what a change carries for it. */
export function nodeValue(node: DraftNode): NodeValue {
  if (!node.inside) return node;
  const { inside: _inside, ...own } = node;
  return own;
}

export interface DiffOptions {
  /**
   * Also list what was removed only because the shape owning its room was. Applying doesn't need
   * them — removing the owner removes its rooms — but anything asking *which* elements an edit
   * touched does: undoing a deleted Service has to know what was inside it.
   */
  implied?: boolean;
  /**
   * Tell a changed shape or connector as its whole new value, not its changed fields: for a reader
   * that wants each element as it became (history's comparison and merge), never for what is sent.
   */
  whole?: boolean;
  /**
   * `false` leaves source references out: no change names an element's `evidence`, a new element
   * is told without it, and the file's list of sources is never told. For what is sent to people
   * the owner has not chosen to share references with. Anything asking what an edit changed (undo,
   * history) leaves this alone, and is told everything.
   */
  sources?: boolean;
}

/** The field of a shape or a connector that is a source reference. */
export const SOURCE_FIELD = 'evidence';
/** A connector's mark that a person joined two of its references: it goes where they go. */
export const CONFIRMED_FIELD = 'confirmed';

const own = (value: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

/** What a `fields` change says: the fields that are different now, and the ones that are gone. */
export interface FieldsPatch {
  set: Record<string, unknown>;
  unset?: string[];
}

/**
 * The top-level fields that turn `before` into `after`, or `null` when the two hold the same.
 * Compared as `sameValue` compares, so a field holding `undefined` is a field that is not there.
 * Never names `id`, which says which element it is, nor `inside`, which is a room of its own.
 */
export function fieldsBetween(before: object, after: object, skipped?: string, also?: string): FieldsPatch | null {
  const was = before as Record<string, unknown>;
  const now = after as Record<string, unknown>;
  let set: Record<string, unknown> | undefined;
  let unset: string[] | undefined;
  for (const key in now) {
    if (key === 'id' || key === 'inside' || key === skipped || key === also || !own(now, key) || now[key] === undefined) continue;
    if (own(was, key) && sameValue(was[key], now[key])) continue;
    (set ??= {})[key] = now[key];
  }
  for (const key in was) {
    if (key === 'id' || key === 'inside' || key === skipped || key === also || !own(was, key) || was[key] === undefined) continue;
    if (!own(now, key) || now[key] === undefined) (unset ??= []).push(key);
  }
  if (!set && !unset) return null;
  return unset ? { set: set ?? {}, unset } : { set: set ?? {} };
}

export function diffFile(prev: DraftDocument, next: DraftDocument, options: DiffOptions = {}): Change[] {
  if (prev === next) return [];
  const before = indexOf(prev);
  const after = indexOf(next);
  const out: Change[] = [];

  if (prev.metadata.title !== next.metadata.title) out.push({ kind: 'title', value: next.metadata.title });
  if (prev.settings !== next.settings && !sameValue(prev.settings, next.settings)) out.push({ kind: 'settings', value: next.settings });
  if (prev.style !== next.style && !sameValue(prev.style, next.style)) out.push({ kind: 'style', value: next.style ?? null });
  const cited = options.sources !== false;
  if (cited && prev.sources !== next.sources && !sameValue(prev.sources, next.sources)) out.push({ kind: 'sources', value: next.sources ?? [] });

  const implied = options.implied === true;
  const whole = options.whole === true;
  diffElements(before, after, 'node', out, implied, whole, cited);
  diffElements(before, after, 'edge', out, implied, whole, cited);
  diffElements(before, after, 'flow', out, implied, true, true);
  diffElements(before, after, 'ink', out, implied, true, true);
  diffRooms(before, after, out, implied);
  diffPoints(prev, next, out, whole, implied);
  return out;
}

function locationsOf(index: FileIndex, kind: ElementKind): Map<string, Located<{ id: string }>> {
  return elementsOf(index, kind);
}

function sameElement(kind: ElementKind, a: { id: string }, b: { id: string }, cited: boolean): boolean {
  if (a === b) return true;
  const left = a as unknown as Record<string, unknown>;
  const right = b as unknown as Record<string, unknown>;
  if (kind === 'node') return sameExcept(left, right, 'inside', cited ? undefined : SOURCE_FIELD);
  return cited || kind !== 'edge' ? sameValue(a, b) : sameExcept(left, right, SOURCE_FIELD, CONFIRMED_FIELD);
}

function diffElements(before: FileIndex, after: FileIndex, kind: ElementKind, out: Change[], implied: boolean, whole: boolean, cited: boolean): void {
  const was = locationsOf(before, kind);
  const now = locationsOf(after, kind);

  for (const [id, located] of now) {
    const old = was.get(id);
    if (!old) {
      out.push(changeOf(kind, id, located.room, located.value, cited));
      continue;
    }
    if (old.room !== located.room) out.push({ kind: 'move', target: kind, id, room: located.room });
    if (sameElement(kind, old.value, located.value, cited)) continue;
    const fields = whole || (kind !== 'node' && kind !== 'edge') ? null : fieldsBetween(old.value, located.value, cited ? undefined : SOURCE_FIELD, cited ? undefined : CONFIRMED_FIELD);
    if (fields) out.push({ kind: 'fields', target: kind, id, ...fields } as Change);
    else out.push(changeOf(kind, id, located.room, located.value, cited));
  }

  for (const [id, old] of was) {
    if (now.has(id)) continue;
    // Gone because the shape that owned its room is gone: removing the owner says so already.
    if (!implied && old.room !== ROOT_ROOM && !after.nodes.has(old.room)) continue;
    out.push(changeOf(kind, id, old.room, null, cited));
  }
}

function changeOf(kind: ElementKind, id: string, room: RoomId, value: { id: string } | null, cited: boolean): Change {
  if (kind === 'node') {
    const own = value === null ? null : nodeValue(value as DraftNode);
    return { kind, id, room, value: own === null || cited ? own : withoutEvidence(own) };
  }
  return { kind, id, room, value: value === null || cited || kind !== 'edge' ? value : withoutEvidence(value as { id: string; evidence?: unknown }) } as Change;
}

const ROOM_COLLECTIONS = ['nodes', 'edges', 'flows', 'ink'] as const;

function diffRooms(before: FileIndex, after: FileIndex, out: Change[], implied: boolean): void {
  for (const [room, { graph }] of after.rooms) {
    const old = before.rooms.get(room)?.graph;
    if ((old?.level ?? null) !== (graph.level ?? null)) out.push({ kind: 'level', room, value: graph.level ?? null });
    for (const collection of ROOM_COLLECTIONS) {
      const ids = itemsOf(graph, collection);
      if (old && itemsOf(old, collection) === ids) continue;
      const located = collection === 'nodes' ? before.nodes : collection === 'edges' ? before.edges : collection === 'flows' ? before.flows : before.ink;
      const expected = expectedOrder(old ? itemsOf(old, collection) : [], ids, room, located, collection === 'nodes');
      if (!sameIds(expected, ids)) out.push({ kind: 'order', room, collection, ids: ids.map((item) => item.id) });
    }
  }
  // A room that is gone (emptied, or its shape deleted) takes its level along on every copy, so
  // applying needs nothing more. Asked what an edit touched, the level is part of it: unlisted, undo
  // emptied a room someone else had given a level without a word, and undoing a deleted shape
  // brought its inside back drawn at no level.
  if (!implied) return;
  for (const [room, { graph }] of before.rooms) {
    if (graph.level !== undefined && !after.rooms.has(room)) out.push({ kind: 'level', room, value: null });
  }
}

/**
 * The order `applyChanges` leaves a collection in when it is told nothing about order: what stays,
 * in the order it was in, then what moved in and what was added — new shapes before what moved in,
 * because they are added before anything moves; connectors and flows the other way round. Each
 * group keeps the order it has in `next`, which is the order the diff lists it in.
 */
function expectedOrder(
  old: readonly { id: string }[],
  next: readonly { id: string }[],
  room: RoomId,
  locatedBefore: Map<string, Located<unknown>>,
  addsFirst: boolean,
): string[] {
  const here = new Set(next.map((item) => item.id));
  const kept = old.filter((item) => here.has(item.id)).map((item) => item.id);
  const keptSet = new Set(kept);
  const movedIn: string[] = [];
  const added: string[] = [];
  for (const item of next) {
    if (keptSet.has(item.id)) continue;
    const was = locatedBefore.get(item.id);
    if (!was) added.push(item.id);
    else if (was.room !== room) movedIn.push(item.id);
  }
  return addsFirst ? [...kept, ...added, ...movedIn] : [...kept, ...movedIn, ...added];
}

/** Each reply `after` adds, changes or removes against `before`, as `reply` changes by its id. */
export function diffReplies(point: string, before: readonly OpenPointReply[], after: readonly OpenPointReply[], out: Change[]): void {
  if (before === after) return;
  const was = new Map(before.map((reply) => [reply.id, reply]));
  const now = new Set<string>();
  for (const reply of after) {
    now.add(reply.id);
    const old = was.get(reply.id);
    if (!old || (old !== reply && !sameValue(old, reply))) out.push({ kind: 'reply', point, id: reply.id, value: reply });
  }
  for (const reply of before) if (!now.has(reply.id)) out.push({ kind: 'reply', point, id: reply.id, value: null });
}

function sameIds(ids: readonly string[], items: readonly { id: string }[]): boolean {
  if (ids.length !== items.length) return false;
  for (let i = 0; i < ids.length; i += 1) if (ids[i] !== items[i]!.id) return false;
  return true;
}

/** A point's own fields: what a `point` change with `apart` carries. */
export function pointOwn(point: OpenPoint): OpenPoint {
  if (!point.replies) return point;
  const { replies: _replies, ...own } = point;
  return own;
}

const NO_REPLIES: readonly OpenPointReply[] = [];

/**
 * Open points, and each one's replies apart from it: a reply is told by its own id, so two people
 * replying to one point at once both keep theirs. `whole` tells each point with its replies, as
 * history reads a change. `implied` also tells the replies that go with a point that is gone.
 */
function diffPoints(prev: DraftDocument, next: DraftDocument, out: Change[], whole: boolean, implied: boolean): void {
  if (prev.openPoints === next.openPoints) return;
  const was = new Map(prev.openPoints.map((point) => [point.id, point]));
  const now = new Set<string>();
  for (const point of next.openPoints) {
    now.add(point.id);
    const old = was.get(point.id);
    if (old === point) continue;
    if (whole) {
      if (!old || !sameValue(old, point)) out.push({ kind: 'point', id: point.id, value: point });
      continue;
    }
    const own = pointOwn(point);
    if (!old || !sameValue(pointOwn(old), own)) out.push({ kind: 'point', id: point.id, value: own, apart: true });
    diffReplies(point.id, old?.replies ?? NO_REPLIES, point.replies ?? NO_REPLIES, out);
  }
  for (const point of prev.openPoints) {
    if (now.has(point.id)) continue;
    out.push({ kind: 'point', id: point.id, value: null });
    if (implied && !whole) for (const reply of point.replies ?? NO_REPLIES) out.push({ kind: 'reply', point: point.id, id: reply.id, value: null });
  }

  const kept = prev.openPoints.filter((point) => now.has(point.id)).map((point) => point.id);
  const keptSet = new Set(kept);
  const expected = [...kept, ...next.openPoints.filter((point) => !keptSet.has(point.id)).map((point) => point.id)];
  if (!sameIds(expected, next.openPoints)) {
    out.push({ kind: 'order', room: ROOT_ROOM, collection: 'points', ids: next.openPoints.map((point) => point.id) });
  }
}
