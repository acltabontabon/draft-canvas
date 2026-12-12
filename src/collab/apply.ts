/**
 * A file with a list of changes applied — the other half of `diffFile`.
 *
 * Last writer wins, field by field for a shape or a connector that is already there (`fields`) and
 * element by element for everything else: a change lands on what it names, wherever that is now.
 * Applying is deterministic and never invents anything (no ids, no timestamps), so every copy that
 * applies the same changes to the same file arrives at the same file.
 *
 * A change that cannot apply is skipped rather than failing the rest: an add into a room whose
 * owner is gone, a move that would nest a shape inside itself or deeper than `LIMITS.maxInsideDepth`.
 * The host's commit is what everyone then agrees on, and it simply does not contain what was skipped.
 *
 * An edit to a shape somebody else just deleted is one of those too: it names fields of something
 * that is no longer there, and does nothing. A deletion is only undone by putting the shape back
 * whole, which is what undoing the deletion sends.
 *
 * Changes go through in four passes, whatever order they are listed in: new shapes, then moves, then
 * everything else in each room (outermost room first, so a shape added in this batch exists before
 * anything is added inside it), then the file's own fields. Within a room, adds keep the order they
 * are listed in. `diffFile` writes order changes against exactly this sequence.
 *
 * Source references can be left out of applying as they can of the diff (`ApplyOptions.sources`):
 * then no change sets, clears or replaces the evidence of anything that is there, nothing new
 * arrives with any, and the file's list of sources stays as it is.
 */
import { embed, ownerAt, viewOf, type DepthPath } from '../depth/tree';
import { LIMITS } from '../document/limits';
import { insideHeight } from '../document/operations';
import { withInk } from '../document/ink';
import { replyOrder } from '../document/openPoints';
import { withoutEvidence, withSources } from '../document/sources';
import type { DocumentSource, DraftDocument, DraftEdge, DraftFlow, DraftInk, DraftNode, DraftSettings, OpenPoint, ViewLevel } from '../document/types';
import type { DocumentStyle } from '../document/style';
import { CAN_HOLD_INSIDE } from '../document/validate';
import type { Change, Collection, NodeValue, RoomId } from './changes';
import { CONFIRMED_FIELD, SOURCE_FIELD, type FieldsPatch } from './diff';
import { sameValue } from './equal';
import { COLLECTION_OF, elementsOf, indexOf, itemsOf, pathOf, type FileIndex } from './fileIndex';

export function canHoldInside(node: Pick<DraftNode, 'type'>): boolean {
  return CAN_HOLD_INSIDE.includes(node.type);
}

export interface ApplyOptions {
  /**
   * `false`: source references are not these changes' to touch. An element that is there keeps the
   * evidence it has whatever a change says of it, a new one arrives without any, and the file's
   * list of sources is left alone. How the owner takes a patch from people the references are not
   * shared with: nothing they send can set or clear one.
   */
  sources?: boolean;
}

/**
 * `changes` with every word about source references taken out; a change left saying nothing is
 * dropped. The same list when there was no such word, so a caller can tell an edit that named a
 * reference from one that did not.
 */
export function withoutSourceChanges<T extends readonly Change[]>(changes: T): T | Change[] {
  const out: Change[] = [];
  let named = false;
  for (const change of changes) {
    if (change.kind === 'sources') {
      named = true;
      continue;
    }
    if ((change.kind === 'node' || change.kind === 'edge') && change.value !== null && (change.value.evidence !== undefined || (change.value as { confirmed?: unknown }).confirmed !== undefined)) {
      named = true;
      out.push({ ...change, value: withoutEvidence(change.value) } as Change);
      continue;
    }
    if (change.kind === 'fields') {
      const names = [SOURCE_FIELD, CONFIRMED_FIELD].some((field) => Object.prototype.hasOwnProperty.call(change.set, field) || (change.unset as string[] | undefined)?.includes(field));
      if (!names) {
        out.push(change);
        continue;
      }
      named = true;
      const { [SOURCE_FIELD]: _evidence, [CONFIRMED_FIELD]: _confirmed, ...set } = change.set as Record<string, unknown>;
      const unset = (change.unset as string[] | undefined)?.filter((key) => key !== SOURCE_FIELD && key !== CONFIRMED_FIELD) ?? [];
      if (Object.keys(set).length === 0 && unset.length === 0) continue;
      out.push({ kind: 'fields', target: change.target, id: change.id, set, ...(unset.length > 0 ? { unset } : {}) } as Change);
      continue;
    }
    out.push(change);
  }
  return named ? out : changes;
}

export function applyChanges(file: DraftDocument, given: readonly Change[], options: ApplyOptions = {}): DraftDocument {
  const kept = options.sources === false;
  const changes = kept ? withoutSourceChanges(given) : given;
  if (changes.length === 0) return file;
  // New shapes first, so a move into a room owned by one of them has somewhere to go; moves before
  // removals, so a shape moved out of something deleted in the same edit leaves before it does.
  const before = indexOf(file);
  const adds = changes.filter((change) => change.kind === 'node' && change.value !== null && !before.nodes.has(change.id));
  let next = adds.length > 0 ? applyRooms(file, adds, kept) : file;
  // Shapes before what goes with them. A room exists only while it holds a shape, so connectors,
  // flows and sketches have nowhere to arrive until the shapes they follow are there; and when a
  // room's shapes all leave it, what is left in it goes with the room. Those are then read from the
  // file as it was (`before`), which is what a room handed whole to another shape needs: the
  // inside of a part moved to another of its drawings lost every connector on the way.
  for (const change of changes) if (change.kind === 'move' && change.target === 'node') next = move(next, change, before);
  for (const change of changes) if (change.kind === 'move' && change.target !== 'node') next = move(next, change, before);
  next = applyRooms(next, changes, kept);
  return applyFileFields(next, changes);
}

/* ------------------------------------------------------------------ moves -- */

function move(file: DraftDocument, change: Extract<Change, { kind: 'move' }>, before: FileIndex): DraftDocument {
  const index = indexOf(file);
  const located = elementsOf(index, change.target).get(change.id);
  if (!located) return change.target === 'node' ? file : arrive(file, index, change, before);
  if (located.room === change.room) return file;
  const from = index.rooms.get(located.room)?.path;
  const to = pathOf(index, change.room);
  if (!from || !to) return file;

  if (change.target === 'node') {
    const node = located.value as DraftNode;
    // Into itself, or into something inside it: depth only ever points inward.
    if (to.includes(node.id)) return file;
    if (to.length + insideHeight(node) > LIMITS.maxInsideDepth) return file;
    if (to.length > 0 && !canHoldInside(index.nodes.get(change.room)!.value)) return file;
  }

  const key = COLLECTION_OF[change.target];
  const write = (view: DraftDocument, items: { id: string }[]): DraftDocument =>
    key === 'ink' ? withInk(view, items as DraftInk[]) : { ...view, [key]: items };
  const removed = updateRoom(file, from, (view) => write(view, itemsOf(view, key).filter((item) => item.id !== change.id)));
  if (removed === file) return file;
  const added = updateRoom(removed, to, (view) => write(view, [...itemsOf(view, key), located.value]));
  // The destination stopped resolving: leave the element where it was rather than lose it.
  return added === removed ? file : added;
}

/**
 * A connector, flow or sketch whose room went when its last shape was moved out, earlier in this
 * same batch: put down where it was moving to, as the file had it before the batch. Only then: an
 * element that is simply not in a room that still exists was deleted, and a move does not bring
 * it back.
 */
function arrive(file: DraftDocument, index: FileIndex, change: Extract<Change, { kind: 'move' }>, before: FileIndex): DraftDocument {
  const was = elementsOf(before, change.target).get(change.id);
  if (!was || was.room === change.room || index.rooms.has(was.room)) return file;
  const to = pathOf(index, change.room);
  if (!to) return file;
  const key = COLLECTION_OF[change.target];
  return updateRoom(file, to, (view) => {
    const items = [...itemsOf(view, key), was.value];
    return key === 'ink' ? withInk(view, items as DraftInk[]) : { ...view, [key]: items };
  });
}

function updateRoom(file: DraftDocument, path: DepthPath, fn: (view: DraftDocument) => DraftDocument): DraftDocument {
  const view = viewOf(file, path);
  if (!view) return file;
  const next = fn(view);
  return next === view ? file : embed(file, path, next);
}

/* ------------------------------------------------------------------ rooms -- */

interface ElementPlan<T> {
  /** By id: the new value, or `null` to remove. Later changes to the same id replace earlier ones. */
  set: Map<string, T | null>;
  /** Ids new to the file, in the order they were listed. */
  added: string[];
  /** By id: fields to change on an element that is there. A whole value for the same id wins. */
  patch?: Map<string, FieldsPatch>;
}

/** Keys a `fields` change never writes, whatever it names: which element it is, and its room. */
const NEVER_PATCHED = new Set(['id', 'inside', '__proto__']);

/**
 * `item` with `fields` on it: each named field replaced whole, each unset one removed. The same
 * object when it already holds all of that, so a change that changes nothing is seen to.
 */
export function withFields<T extends object>(item: T, fields: FieldsPatch): T {
  const current = item as Record<string, unknown>;
  let next: Record<string, unknown> | undefined;
  for (const key of Object.keys(fields.set)) {
    const value = fields.set[key];
    if (value === undefined || NEVER_PATCHED.has(key) || sameValue(current[key], value)) continue;
    (next ??= { ...current })[key] = value;
  }
  for (const key of fields.unset ?? []) {
    if (NEVER_PATCHED.has(key) || (next ?? current)[key] === undefined) continue;
    next ??= { ...current };
    delete next[key];
  }
  return (next ?? item) as T;
}

interface RoomPlan {
  nodes: ElementPlan<NodeValue>;
  edges: ElementPlan<DraftEdge>;
  flows: ElementPlan<DraftFlow>;
  ink: ElementPlan<DraftInk>;
  level?: ViewLevel | null;
  orders: Map<Collection, string[]>;
}

function emptyPlan(): RoomPlan {
  return {
    nodes: { set: new Map(), added: [] },
    edges: { set: new Map(), added: [] },
    flows: { set: new Map(), added: [] },
    ink: { set: new Map(), added: [] },
    orders: new Map(),
  };
}

function applyRooms(file: DraftDocument, changes: readonly Change[], kept: boolean): DraftDocument {
  const index = indexOf(file);
  const plans = new Map<RoomId, RoomPlan>();
  /** Where each shape added in this batch goes, so a room inside it can be found before it exists. */
  const addedNodeRooms = new Map<string, RoomId>();
  /** Ids this batch adds, file-wide: an id may be new in only one room, or two rooms would hold it. */
  const adding = { node: new Map<string, RoomId>(), edge: new Map<string, RoomId>(), flow: new Map<string, RoomId>(), ink: new Map<string, RoomId>() };
  const planFor = (room: RoomId) => {
    let plan = plans.get(room);
    if (!plan) plans.set(room, (plan = emptyPlan()));
    return plan;
  };

  for (const change of changes) {
    switch (change.kind) {
      case 'node':
      case 'edge':
      case 'flow':
      case 'ink': {
        const located = elementsOf(index, change.kind).get(change.id);
        if (!located && change.value === null) break;
        // A second add of the same new id, aimed at another room, is the same element: it goes where
        // the first one put it.
        const room = located ? located.room : (adding[change.kind].get(change.id) ?? change.room);
        if (!located) adding[change.kind].set(change.id, room);
        const plan = planFor(room)[COLLECTION_OF[change.kind]] as ElementPlan<unknown>;
        if (!located && !plan.set.has(change.id)) plan.added.push(change.id);
        plan.set.set(change.id, change.value);
        if (change.kind === 'node' && !located) addedNodeRooms.set(change.id, room);
        break;
      }
      case 'fields': {
        // Only onto what is there: fields of something deleted since are fields of nothing.
        const located = elementsOf(index, change.target).get(change.id);
        if (!located) break;
        const plan = planFor(located.room)[COLLECTION_OF[change.target]];
        const patches = (plan.patch ??= new Map());
        const earlier = patches.get(change.id);
        // Two in one batch: the later is laid over the earlier, field by field.
        patches.set(change.id, earlier ? laidOver(earlier, change) : change);
        break;
      }
      case 'level':
        planFor(change.room).level = change.value;
        break;
      case 'order':
        if (change.collection !== 'points') planFor(change.room).orders.set(change.collection, change.ids);
        break;
      default:
        break;
    }
  }
  if (plans.size === 0) return file;

  const paths = new Map<RoomId, DepthPath | undefined>();
  const resolve = (room: RoomId): DepthPath | undefined => {
    // These owners came off the wire, not from the bounded document tree. Resolve iteratively:
    // thousands in a chain used to overflow the stack before the depth check below could run.
    const trail: RoomId[] = [];
    const seen = new Set<RoomId>();
    let current = room;
    while (!paths.has(current)) {
      const existing = pathOf(index, current);
      if (existing) {
        paths.set(current, existing);
        break;
      }
      const parent = addedNodeRooms.get(current);
      if (parent === undefined || seen.has(current)) {
        paths.set(current, undefined);
        break;
      }
      seen.add(current);
      trail.push(current);
      current = parent;
    }
    let path = paths.get(current);
    for (let i = trail.length - 1; i >= 0; i -= 1) {
      path = path && path.length < LIMITS.maxInsideDepth ? [...path, trail[i]!] : undefined;
      paths.set(trail[i]!, path);
    }
    return paths.get(room);
  };

  const ordered = [...plans.keys()]
    .map((room) => ({ room, path: resolve(room) }))
    .filter((entry): entry is { room: RoomId; path: DepthPath } => entry.path !== undefined && entry.path.length <= LIMITS.maxInsideDepth)
    .sort((a, b) => a.path.length - b.path.length);

  let next = file;
  for (const { room, path } of ordered) {
    if (path.length > 0) {
      // Outer rooms went first, so a shape added in this batch is there by now — or was refused.
      const owner = ownerAt(next, path);
      if (!owner || !canHoldInside(owner)) continue;
    }
    next = updateRoom(next, path, (view) => applyRoomPlan(view, plans.get(room)!, index, kept));
  }
  return next;
}

/** Two `fields` changes to one element as one: what the later says, then what only the earlier did. */
function laidOver(earlier: FieldsPatch, later: FieldsPatch): FieldsPatch {
  const set: Record<string, unknown> = {};
  const gone = new Set(later.unset ?? []);
  for (const key of Object.keys(earlier.set)) if (!gone.has(key)) set[key] = earlier.set[key];
  for (const key of Object.keys(later.set)) set[key] = later.set[key];
  const unset = [...(earlier.unset ?? []).filter((key) => !Object.prototype.hasOwnProperty.call(later.set, key)), ...gone];
  return unset.length > 0 ? { set, unset: [...new Set(unset)] } : { set };
}

/**
 * `value` in place of `current`, with the evidence `current` cites and the join a person made of
 * it: a whole value from someone the references are not shared with says nothing about them
 * (`withoutSourceChanges`).
 */
function citing<T extends { evidence?: unknown; confirmed?: unknown }>(current: T, value: T, kept: boolean): T {
  if (!kept || (current.evidence === undefined && current.confirmed === undefined)) return value;
  // The join goes back only onto the connector it was made on, between the same ends.
  const ends = (item: unknown): string => `${(item as { source?: unknown }).source}\u0000${(item as { target?: unknown }).target}`;
  const joined = current.confirmed !== undefined && ends(current) === ends(value);
  return { ...value, ...(current.evidence === undefined ? {} : { evidence: current.evidence }), ...(joined ? { confirmed: current.confirmed } : {}) };
}

function applyRoomPlan(view: DraftDocument, plan: RoomPlan, index: FileIndex, kept: boolean): DraftDocument {
  const nodes = applyElements(
    view.nodes,
    plan.nodes,
    index.nodes,
    (current, given) => {
      // A shape that holds a room may only become another kind that can — its inside would be lost.
      if (current.inside && !canHoldInside(given)) return current;
      const value = citing(current as NodeValue, given, kept);
      return current.inside ? { ...value, inside: current.inside } : (value as DraftNode);
    },
    (current, fields) => {
      const next = withFields(current, fields);
      return next !== current && current.inside && !canHoldInside(next) ? current : next;
    },
  );
  const edges = applyElements(view.edges, plan.edges, index.edges, (current, value) => citing(current, value, kept), withFields);
  const flows = applyElements(view.flows, plan.flows, index.flows, (_current, value) => value);
  const currentInk = (view.ink ?? []) as DraftInk[];
  const ink = applyElements(currentInk, plan.ink, index.ink, (_current, value) => value);

  const ordered = {
    nodes: reorder(nodes, plan.orders.get('nodes')),
    edges: reorder(edges, plan.orders.get('edges')),
    flows: reorder(flows, plan.orders.get('flows')),
  };
  const orderedInk = reorder(ink, plan.orders.get('ink'));
  const inkChanged = orderedInk !== currentInk;
  const levelChanged = plan.level !== undefined && (plan.level ?? undefined) !== view.level;
  if (ordered.nodes === view.nodes && ordered.edges === view.edges && ordered.flows === view.flows && !inkChanged && !levelChanged) return view;

  const next: DraftDocument = inkChanged ? withInk({ ...view, ...ordered }, orderedInk) : { ...view, ...ordered };
  if (levelChanged) {
    if (plan.level === null) delete next.level;
    else next.level = plan.level!;
  }
  return next;
}

function applyElements<T extends { id: string }, V>(
  items: T[],
  plan: ElementPlan<V>,
  existing: Map<string, unknown>,
  replace: (current: T, value: V) => T,
  patch?: (current: T, fields: FieldsPatch) => T,
): T[] {
  if (plan.set.size === 0 && !plan.patch?.size) return items;
  let changed = false;
  const out: T[] = [];
  for (const item of items) {
    if (!plan.set.has(item.id)) {
      const fields = patch && plan.patch?.get(item.id);
      const patched = fields ? patch(item, fields) : item;
      if (patched !== item) changed = true;
      out.push(patched);
      continue;
    }
    const value = plan.set.get(item.id);
    if (value === null || value === undefined) {
      changed = true;
      continue;
    }
    const replaced = replace(item, value);
    if (replaced !== item) changed = true;
    out.push(replaced);
  }
  for (const id of plan.added) {
    const value = plan.set.get(id);
    if (value === null || value === undefined || existing.has(id)) continue;
    changed = true;
    out.push(value as unknown as T);
  }
  return changed ? out : items;
}

/** `items` in the order `ids` names, then whatever `ids` left out, in the order it was in. */
export function reorder<T extends { id: string }>(items: T[], ids: readonly string[] | undefined): T[] {
  if (!ids) return items;
  const byId = new Map(items.map((item) => [item.id, item]));
  const out: T[] = [];
  const placed = new Set<string>();
  for (const id of ids) {
    const item = byId.get(id);
    if (!item || placed.has(id)) continue;
    placed.add(id);
    out.push(item);
  }
  for (const item of items) if (!placed.has(item.id)) out.push(item);
  return out.every((item, i) => item === items[i]) ? items : out;
}

/* ------------------------------------------------------------ file fields -- */

function applyFileFields(file: DraftDocument, changes: readonly Change[]): DraftDocument {
  let title: string | undefined;
  let settings: DraftSettings | undefined;
  let style: DocumentStyle | null | undefined;
  let sources: DocumentSource[] | undefined;
  const points: ElementPlan<OpenPoint> = { set: new Map(), added: [] };
  let pointOrder: string[] | undefined;
  const replies: Extract<Change, { kind: 'reply' }>[] = [];
  const known = new Set(file.openPoints.map((point) => point.id));

  for (const change of changes) {
    if (change.kind === 'title') title = change.value;
    else if (change.kind === 'settings') settings = change.value;
    else if (change.kind === 'style') style = change.value;
    else if (change.kind === 'sources') sources = change.value;
    else if (change.kind === 'order' && change.collection === 'points') pointOrder = change.ids;
    else if (change.kind === 'point') {
      if (!known.has(change.id) && change.value === null) continue;
      if (!known.has(change.id) && !points.set.has(change.id)) points.added.push(change.id);
      points.set.set(change.id, change.value && change.apart ? withRepliesOf(change.value, file.openPoints.find((point) => point.id === change.id)) : change.value);
    } else if (change.kind === 'reply') replies.push(change);
  }

  let next = file;
  if (title !== undefined && title !== file.metadata.title) next = { ...next, metadata: { ...next.metadata, title } };
  if (settings !== undefined) next = { ...next, settings };
  if (style === null && next.style !== undefined) {
    const { style: _style, ...rest } = next;
    next = rest;
  } else if (style) next = { ...next, style };
  if (sources !== undefined) next = withSources(next, sources);
  const openPoints = reorder(
    applyElements(file.openPoints, points, new Map([...known].map((id) => [id, true])), (_current, value) => value),
    pointOrder,
  );
  const answered = applyReplies(openPoints, replies);
  if (answered !== file.openPoints) next = { ...next, openPoints: answered };
  return next;
}

/** `own` (a point's own fields) with the replies `current` has, or none for a point new here. */
function withRepliesOf(own: OpenPoint, current: OpenPoint | undefined): OpenPoint {
  const { replies: _told, ...point } = own;
  return current?.replies ? { ...point, replies: current.replies } : point;
}

/**
 * Each reply change onto its point: added, replaced or removed by its id, and kept in the order they
 * were written. A reply to a point that is not there does nothing, and a point at its cap takes no
 * more.
 */
function applyReplies(points: OpenPoint[], changes: readonly Extract<Change, { kind: 'reply' }>[]): OpenPoint[] {
  if (changes.length === 0) return points;
  const byPoint = new Map<string, Extract<Change, { kind: 'reply' }>[]>();
  for (const change of changes) {
    const list = byPoint.get(change.point);
    if (list) list.push(change);
    else byPoint.set(change.point, [change]);
  }
  let changed = false;
  const out = points.map((point) => {
    const told = byPoint.get(point.id);
    if (!told) return point;
    let replies = point.replies ? point.replies.slice() : [];
    let touched = false;
    for (const change of told) {
      const at = replies.findIndex((reply) => reply.id === change.id);
      if (change.value === null) {
        if (at < 0) continue;
        replies.splice(at, 1);
      } else if (at >= 0) {
        if (sameValue(replies[at], change.value)) continue;
        replies[at] = change.value;
      } else {
        if (replies.length >= LIMITS.maxOpenPointReplies) continue;
        replies.push(change.value);
      }
      touched = true;
    }
    if (!touched) return point;
    changed = true;
    replies = replies.sort(replyOrder);
    if (replies.length > 0) return { ...point, replies };
    const { replies: _none, ...rest } = point;
    return rest;
  });
  return changed ? out : points;
}
