/**
 * Undo and redo while other people are editing the same file.
 *
 * Alone, undo puts a whole-file snapshot back. Together, that would also take back everything anyone
 * else did since — so instead each history entry remembers what it touched (`changeKeys`), and
 * stepping back reverts exactly those things, and only where they still hold what this edit left
 * there. Something another person changed since is theirs now and is left alone; an undo that would
 * have to take away something another person built on it (a connector to the shape being un-added)
 * is refused rather than taking it.
 *
 * For a shape or a connector the edit changed (and neither made nor deleted), "those things" are
 * its fields: each field the edit wrote goes back where it still holds what the edit left, and a
 * field somebody else has written since stays theirs. Undoing a rename leaves where another person
 * has dragged the shape to; it does not put the old name back over a newer one.
 */
import type { DraftDocument } from '../document/types';
import type { DraftNode } from '../document/types';
import { applyChanges, withFields } from './apply';
import { keyOf, ROOT_ROOM, type Change, type Collection, type RoomId } from './changes';
import { diffFile, fieldsBetween, nodeValue, type FieldsPatch } from './diff';
import { sameExcept, sameValue } from './equal';
import { COLLECTION_OF, elementsOf, indexOf, itemsOf } from './fileIndex';
import { repairReferences } from './repair';
import { keptByLoad } from './sanitize';

/** Everything an edit from `before` to `after` touched, nested contents of what it removed included. */
export function changeKeys(before: DraftDocument, after: DraftDocument): string[] {
  return [...new Set(diffFile(before, after, { implied: true }).map(keyOf))];
}

export interface SelectiveStep {
  /** The file after the step, or `current` itself when nothing could be taken back. */
  file: DraftDocument;
  /** Some of what the step would have reverted has been changed by somebody else since. */
  partial: boolean;
  /** Reverting would have removed something somebody else made; nothing was changed. */
  blocked: boolean;
}

/**
 * Takes `current` from what an entry left (`from`) back to what it found (`to`), for the `keys` the
 * entry touched. Undo passes `(entry.after, entry.before)`; redo the other way round.
 */
export function revertKeys(current: DraftDocument, from: DraftDocument, to: DraftDocument, keys: readonly string[]): SelectiveStep {
  return revertEach(current, keys.map((key) => ({ key, left: from, found: to })));
}

/** One thing to take back: `key`, from what an edit left there to what it found there. */
export interface KeyRevert {
  key: string;
  /** The file just after the last edit that touched `key`. */
  left: DraftDocument;
  /** The file just before the first edit that touched it. */
  found: DraftDocument;
}

/**
 * `revertKeys` for things touched at different times — one person's edits across a session, each
 * shape with its own before and after. The same rules: only where `current` still holds what was
 * left, and nothing that would take away something outside `reverts` (another person's connector to
 * a shape being un-added).
 */
export function revertEach(current: DraftDocument, reverts: readonly KeyRevert[]): SelectiveStep {
  // What the step may change: the keys it takes back, never one left alone because somebody changed
  // it since — repair taking that away (their relabelled connector to a shape being un-added) is
  // exactly the work of theirs a step must not remove.
  const wanted = new Set<string>();
  // One diff per pair of files, however many keys share it.
  const diffs = new Map<DraftDocument, Map<DraftDocument, Change[]>>();
  const diffOf = (left: DraftDocument, found: DraftDocument) => {
    let byFound = diffs.get(left);
    if (!byFound) diffs.set(left, (byFound = new Map()));
    let changes = byFound.get(found);
    if (!changes) byFound.set(found, (changes = diffFile(left, found, { implied: true })));
    return changes;
  };
  const kept: Change[] = [];
  const arrivals: Arrival[] = [];
  let partial = false;
  for (const revert of reverts) {
    const changes = diffOf(revert.left, revert.found).filter((change) => keyOf(change) === revert.key);
    if (changes.length === 0) {
      wanted.add(revert.key);
      continue;
    }
    const changed = fieldsBack(current, revert);
    if (changed) {
      if (changed.partial) partial = true;
      if (changed.changes.length === 0) continue;
      wanted.add(revert.key);
      kept.push(...changed.changes);
      const arrival = changed.changes.some((change) => change.kind === 'move') ? arrivalOf(current, revert.found, revert.key) : null;
      if (arrival) arrivals.push(arrival);
      continue;
    }
    if (!sameAt(current, revert.left, revert.key)) {
      partial = true;
      continue;
    }
    wanted.add(revert.key);
    kept.push(...changes);
    const arrival = arrivalOf(current, revert.found, revert.key);
    if (arrival) arrivals.push(arrival);
  }
  if (kept.length === 0) return { file: current, partial, blocked: false };

  const placed = placeArrivals(applyChanges(current, kept), arrivals);
  for (const key of placed.keys) wanted.add(key);
  const result = repairReferences(placed.file);
  // Anything else the step would change is somebody else's work hanging off it: a connector to the
  // shape being un-added (repair), a shape put inside it (its room goes with it).
  const extra = changeKeys(current, result).filter((key) => !wanted.has(key));
  if (extra.length > 0) return { file: current, partial, blocked: true };
  return { file: result, partial, blocked: false };
}

/**
 * Taking back an edit to a shape or connector that was there before the edit and after it: field by
 * field, and the room it is in as one more thing the edit may have changed. `null` when the edit
 * made or deleted the element, which is taken back whole or not at all.
 *
 * A field goes back only where `current` still holds what the edit left in it; one somebody else
 * has written since is theirs, and the step says it was partial. The same for the room. What comes
 * out must still be an element a load keeps: fields put back beside fields another person changed
 * can add up to something neither of them made (a kind for a type the shape no longer is), and then
 * nothing of this element is taken back.
 */
function fieldsBack(current: DraftDocument, revert: KeyRevert): { changes: Change[]; partial: boolean } | null {
  const colon = revert.key.indexOf(':');
  const kind = revert.key.slice(0, colon);
  const id = revert.key.slice(colon + 1);
  if (kind !== 'node' && kind !== 'edge') return null;
  const left = elementsOf(indexOf(revert.left), kind).get(id);
  const found = elementsOf(indexOf(revert.found), kind).get(id);
  if (!left || !found) return null;
  const now = elementsOf(indexOf(current), kind).get(id);
  // Deleted since: there is nothing of the edit left to take back.
  if (!now) return { changes: [], partial: true };

  const own = (value: { id: string }): Record<string, unknown> => (kind === 'node' ? nodeValue(value as DraftNode) : value) as Record<string, unknown>;
  const changes: Change[] = [];
  let partial = false;
  if (left.room !== found.room) {
    if (now.room === left.room) changes.push({ kind: 'move', target: kind, id, room: found.room });
    else partial = true;
  }
  const back = fieldsBetween(own(left.value), own(found.value));
  if (!back) return { changes, partial };
  const here = own(now.value);
  const there = own(left.value);
  const set: Record<string, unknown> = {};
  const unset: string[] = [];
  for (const key of Object.keys(back.set)) {
    if (sameValue(here[key], there[key])) set[key] = back.set[key];
    else partial = true;
  }
  for (const key of back.unset ?? []) {
    if (sameValue(here[key], there[key])) unset.push(key);
    else partial = true;
  }
  const fields: FieldsPatch = unset.length > 0 ? { set, unset } : { set };
  const next = withFields(here, fields);
  if (next === here) return { changes, partial };
  // Unless it was already something a load would alter: then the fields going back are not why.
  if (!keptByLoad(kind, next) && keptByLoad(kind, here)) return { changes: [], partial: true };
  changes.push({ kind: 'fields', target: kind, id, ...fields } as Change);
  return { changes, partial };
}

/** Something a revert brings back into a list it is not in now: undeleted, or moved back to its room. */
interface Arrival {
  id: string;
  room: RoomId;
  collection: Collection;
  /** The file it comes back from, which says where in the list it was. */
  found: DraftDocument;
}


function arrivalOf(current: DraftDocument, found: DraftDocument, key: string): Arrival | null {
  const colon = key.indexOf(':');
  const kind = key.slice(0, colon);
  const id = key.slice(colon + 1);
  if (kind === 'point') {
    const back = found.openPoints.some((point) => point.id === id) && !current.openPoints.some((point) => point.id === id);
    return back ? { id, room: ROOT_ROOM, collection: 'points', found } : null;
  }
  if (kind !== 'node' && kind !== 'edge' && kind !== 'flow' && kind !== 'ink') return null;
  const collection = COLLECTION_OF[kind];
  const was = elementsOf(indexOf(found), kind).get(id);
  if (!was || elementsOf(indexOf(current), kind).get(id)?.room === was.room) return null;
  return { id, room: was.room, collection, found };
}

function idsIn(file: DraftDocument, room: RoomId, collection: Collection): string[] | null {
  if (collection === 'points') return room === ROOT_ROOM ? file.openPoints.map((point) => point.id) : null;
  const graph = indexOf(file).rooms.get(room)?.graph;
  return graph ? itemsOf(graph, collection).map((item) => item.id) : null;
}

/**
 * Puts what a revert brought back where it was in its list, rather than at the end where adding
 * leaves it: a list's order is the Flows panel's order, and which connector draws over which. It goes
 * just after the nearest one before it that is still there, so a reorder somebody else made since
 * stands. The order keys this touches are part of the revert.
 */
function placeArrivals(file: DraftDocument, arrivals: readonly Arrival[]): { file: DraftDocument; keys: string[] } {
  const lists = new Map<string, { room: RoomId; collection: Collection; ids: string[]; arrivals: Arrival[] }>();
  for (const arrival of arrivals) {
    const key = `order:${arrival.room}:${arrival.collection}`;
    let list = lists.get(key);
    if (!list) {
      const ids = idsIn(file, arrival.room, arrival.collection);
      if (!ids) continue;
      lists.set(key, (list = { room: arrival.room, collection: arrival.collection, ids, arrivals: [] }));
    }
    list.arrivals.push(arrival);
  }
  const changes: Change[] = [];
  for (const [key, list] of lists) {
    const ids = [...list.ids];
    // In the order they had, so each can follow one placed just before it.
    const ordered = list.arrivals
      .map((arrival) => ({ arrival, was: idsIn(arrival.found, list.room, list.collection) ?? [] }))
      .sort((a, b) => a.was.indexOf(a.arrival.id) - b.was.indexOf(b.arrival.id));
    // Arrivals not yet placed still sit at the end of the list. Skipped as a following neighbour, two
    // arrivals at the head would each pick the other and both stay at the end.
    const unplaced = new Set(ordered.map(({ arrival }) => arrival.id));
    for (const { arrival, was } of ordered) {
      unplaced.delete(arrival.id);
      const from = ids.indexOf(arrival.id);
      const at = was.indexOf(arrival.id);
      if (from === -1 || at === -1) continue;
      ids.splice(from, 1);
      const previous = was.slice(0, at).reverse().find((id) => ids.includes(id));
      const following = previous === undefined ? was.slice(at + 1).find((id) => ids.includes(id) && !unplaced.has(id)) : undefined;
      const index = previous !== undefined ? ids.indexOf(previous) + 1 : following !== undefined ? ids.indexOf(following) : ids.length;
      ids.splice(index, 0, arrival.id);
    }
    if (sameValue(ids, list.ids)) lists.delete(key);
    else changes.push({ kind: 'order', room: list.room, collection: list.collection, ids });
  }
  return changes.length === 0 ? { file, keys: [] } : { file: applyChanges(file, changes), keys: [...lists.keys()] };
}

/** Whether `current` still holds, for `key`, exactly what `left` holds — the edit's result untouched. */
export function sameAt(current: DraftDocument, left: DraftDocument, key: string): boolean {
  const colon = key.indexOf(':');
  const kind = colon === -1 ? key : key.slice(0, colon);
  const rest = colon === -1 ? '' : key.slice(colon + 1);
  const a = indexOf(current);
  const b = indexOf(left);
  switch (kind) {
    case 'node': {
      const x = a.nodes.get(rest);
      const y = b.nodes.get(rest);
      if (!x || !y) return !x && !y;
      return x.room === y.room && sameExcept(nodeValue(x.value) as unknown as Record<string, unknown>, nodeValue(y.value) as unknown as Record<string, unknown>, 'inside');
    }
    case 'edge':
    case 'flow':
    case 'ink': {
      const x = elementsOf(a, kind).get(rest);
      const y = elementsOf(b, kind).get(rest);
      if (!x || !y) return !x && !y;
      return x.room === y.room && sameValue(x.value, y.value);
    }
    case 'point':
      return sameValue(current.openPoints.find((p) => p.id === rest), left.openPoints.find((p) => p.id === rest));
    case 'title':
      return current.metadata.title === left.metadata.title;
    case 'settings':
      return sameValue(current.settings, left.settings);
    case 'style':
      return sameValue(current.style, left.style);
    case 'level':
      return (a.rooms.get(rest)?.graph.level ?? null) === (b.rooms.get(rest)?.graph.level ?? null);
    case 'order': {
      const split = rest.lastIndexOf(':');
      const room = rest.slice(0, split);
      const collection = rest.slice(split + 1);
      const ids = (file: DraftDocument, index: typeof a) => {
        if (collection === 'points') return room === ROOT_ROOM ? file.openPoints.map((p) => p.id) : [];
        const graph = index.rooms.get(room)?.graph;
        return graph ? itemsOf(graph, collection as 'nodes' | 'edges' | 'flows' | 'ink').map((item) => item.id) : [];
      };
      return sameValue(ids(current, a), ids(left, b));
    }
    default:
      return false;
  }
}
