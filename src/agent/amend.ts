import { relationshipId } from './input';
import { Problems } from './errors';

/**
 * A refused create, corrected without being written out again.
 *
 * A diagram of forty shapes is some five thousand tokens, and a layout refused for one crowded
 * boundary was answered by sending all of them a second time. The page keeps what was refused
 * (`desktop/refusedCreates.ts`), and these ops, in `update_diagram`'s own grammar, change that request.
 * What comes out is a request like any other: it is read, validated and laid out from the start, so
 * nothing here has to judge it, and a relationship that no longer fits is named by the ordinary rules.
 *
 * Nothing goes without being named: `remove` takes only what it lists, and `moveInside` re-points a
 * connector that crosses into the moved part and never drops one.
 */

type Json = Record<string, unknown>;
type Kind = (typeof COLLECTIONS)[number];
interface Found { room: Json; kind: Kind; item: Json }

const COLLECTIONS = ['nodes', 'relationships', 'groups', 'flows', 'notes', 'sequences'] as const;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (room: Json, kind: Kind): Json[] => (Array.isArray(room[kind]) ? (room[kind] as unknown[]).filter(isObject) : []);
const strings = (value: unknown): string[] | undefined => (Array.isArray(value) && value.length > 0 && value.every((id) => typeof id === 'string') ? value : undefined);

/** Every room of the request, outermost first. */
function roomsOf(room: Json): Json[] {
  return [room, ...listOf(room, 'nodes').flatMap((node) => (isObject(node.inside) ? roomsOf(node.inside) : []))];
}

function find(root: Json, id: string): Found | undefined {
  for (const room of roomsOf(root)) {
    for (const kind of COLLECTIONS) {
      const item = listOf(room, kind).find((candidate) => candidate.id === id);
      if (item) return { room, kind, item };
    }
  }
  return undefined;
}

/** Relationships sent without an id get the one they were known by, so an op can name them. */
function nameRelationships(root: Json): void {
  const taken = new Set(roomsOf(root).flatMap((room) => COLLECTIONS.flatMap((kind) => listOf(room, kind).flatMap((item) => (typeof item.id === 'string' ? [item.id] : [])))));
  for (const room of roomsOf(root)) {
    for (const item of listOf(room, 'relationships')) {
      if (item.id !== undefined) continue;
      const id = relationshipId(item, taken);
      if (id === undefined) continue;
      item.id = id;
      taken.add(id);
    }
  }
}

/** `ids`, and every boundary and element held by a boundary among them. */
function withMembers(room: Json, ids: readonly string[]): Set<string> {
  const out = new Set(ids);
  for (let size = -1; size !== out.size; ) {
    size = out.size;
    for (const group of listOf(room, 'groups')) if (out.has(String(group.parent))) out.add(String(group.id));
    for (const node of listOf(room, 'nodes')) if (out.has(String(node.group))) out.add(String(node.id));
  }
  return out;
}

/** Puts `rawIds` of a view in the inside view of `owner`; a boundary as the owner becomes the element that stands for it. */
function moveInside(root: Json, op: Json, at: string, problems: Problems): void {
  const owner = typeof op.owner === 'string' ? find(root, op.owner) : undefined;
  if (!owner || (owner.kind !== 'nodes' && owner.kind !== 'groups')) {
    problems.add('INVALID_REFERENCE', `${at}/owner`, 'must be an element or a boundary of the refused request');
    return;
  }
  const { room } = owner;
  const ownerId = op.owner as string;
  const boundary = owner.kind === 'groups';
  const asked = strings(op.ids);
  if (!asked && (op.ids !== undefined || !boundary)) {
    problems.add('INVALID_INPUT', `${at}/ids`, 'must list the ids to move (left out, a boundary moves all it holds)');
    return;
  }
  const here = new Set([...listOf(room, 'nodes'), ...listOf(room, 'groups')].map((item) => item.id));
  const stray = asked?.find((id) => !here.has(id));
  if (stray !== undefined) {
    problems.add('INVALID_REFERENCE', `${at}/ids`, `"${stray}" is not an element or boundary of the view "${ownerId}" is in`);
    return;
  }
  const moving = withMembers(room, boundary ? [ownerId, ...(asked ?? [])] : asked!);
  if (!boundary && moving.has(ownerId)) {
    problems.add('CONTAINMENT_CYCLE', `${at}/ids`, `"${ownerId}" cannot be moved inside itself`);
    return;
  }
  moving.delete(ownerId);

  const nodes = listOf(room, 'nodes');
  const holder = boundary ? ownerId : owner.item.group;
  // A boundary left behind by some of what it holds would no longer say what it said.
  const split = nodes.find((node) => moving.has(String(node.id)) && node.group !== undefined && node.group !== holder && !moving.has(String(node.group)));
  if (split) {
    problems.add('UNSUPPORTED', `${at}/ids`, `"${String(split.id)}" is in the boundary "${String(split.group)}", which stays: move that boundary, or set the element's group first`);
    return;
  }
  const loose = (item: Json, field: 'group' | 'parent'): Json => {
    if (moving.has(String(item[field]))) return item;
    const { [field]: _left, ...rest } = item;
    return rest;
  };
  let target = owner.item;
  if (boundary) {
    const type = room.level === 'component' ? 'component' : 'service';
    const { label = ownerId, parent, classifications } = owner.item;
    target = { id: ownerId, type, label, ...(parent !== undefined ? { group: parent } : {}), ...(classifications !== undefined ? { classifications } : {}) };
    // Where the first of its members stood, so the view still reads in the order it was sent.
    nodes.splice(Math.max(0, nodes.findIndex((node) => moving.has(String(node.id)))), 0, target);
  }
  const inside: Json = isObject(target.inside) ? target.inside : {};
  target.inside = inside;
  const both = (item: Json) => moving.has(String(item.from)) && moving.has(String(item.to));
  const edges = listOf(room, 'relationships');
  const innerEdges = edges.filter(both);
  const edgeIds = new Set(innerEdges.map((edge) => edge.id));
  const flows = listOf(room, 'flows');
  const told = (flow: Json) => Array.isArray(flow.steps) && flow.steps.length > 0 && flow.steps.every((step) => edgeIds.has(typeof step === 'string' ? step : isObject(step) ? step.relationship : undefined));
  const about = (item: Json) => [item.about, item.near].flat().some((id) => typeof id === 'string' && (moving.has(id) || edgeIds.has(id)));
  const put = (kind: Kind, items: Json[]) => {
    if (items.length) inside[kind] = [...listOf(inside, kind), ...items];
  };
  put('nodes', nodes.filter((node) => moving.has(String(node.id))).map((node) => loose(node, 'group')));
  put('groups', listOf(room, 'groups').filter((group) => moving.has(String(group.id))).map((group) => loose(group, 'parent')));
  put('relationships', innerEdges);
  put('flows', flows.filter(told));
  put('notes', listOf(room, 'notes').filter(about));
  room.nodes = nodes.filter((node) => !moving.has(String(node.id)));
  if (room.groups !== undefined) room.groups = listOf(room, 'groups').filter((group) => !moving.has(String(group.id)) && group.id !== (boundary ? ownerId : undefined));
  if (room.flows !== undefined) room.flows = flows.filter((flow) => !told(flow));
  if (room.notes !== undefined) room.notes = listOf(room, 'notes').filter((note) => !about(note));
  // A connector that crosses now ends at the owner. Sides and bends were chosen for the old end.
  room.relationships = edges.filter((edge) => !both(edge)).map((edge) => {
    const from = moving.has(String(edge.from)) ? ownerId : edge.from;
    const to = moving.has(String(edge.to)) ? ownerId : edge.to;
    if (from === edge.from && to === edge.to) return edge;
    const { route: _route, ...rest } = edge;
    return { ...rest, from, to };
  });
}

/** The refused request `raw` with `ops` applied and the other fields of `args` put over its own. */
export function amendRequest(raw: Json, args: Json): Json {
  const { amend: _amend, ops, ...over } = args;
  const root = structuredClone(raw);
  nameRelationships(root);
  const problems = new Problems();
  (Array.isArray(ops) ? ops : []).forEach((op: unknown, i) => {
    const at = `/ops/${i}`;
    if (!isObject(op)) return problems.add('INVALID_INPUT', at, 'must be an object');
    switch (op.op) {
      case 'add': {
        const path = isObject(op.view) ? op.view.inside : undefined;
        const holder = path === undefined ? undefined : strings(path)?.at(-1);
        const owner = holder === undefined ? undefined : find(root, holder);
        if (path !== undefined && !(Array.isArray(path) && path.length === 0) && owner?.kind !== 'nodes') return problems.add('INVALID_REFERENCE', `${at}/view/inside`, 'must be the path of element ids to a view of the refused request');
        if (owner && !isObject(owner.item.inside)) owner.item.inside = {};
        const room = owner ? (owner.item.inside as Json) : root;
        for (const kind of COLLECTIONS) if (Array.isArray(op[kind])) room[kind] = [...listOf(room, kind), ...(op[kind] as unknown[])];
        nameRelationships(root);
        return;
      }
      case 'update': {
        const found = typeof op.id === 'string' ? find(root, op.id) : undefined;
        if (!found) return problems.add('INVALID_REFERENCE', `${at}/id`, `nothing in the refused request has the id ${JSON.stringify(op.id)}`);
        if (!isObject(op.set)) return problems.add('INVALID_INPUT', `${at}/set`, 'must be an object of the fields to change');
        for (const [field, value] of Object.entries(op.set)) {
          // An update calls a boundary's own boundary its group; a create calls it its parent.
          const own = found.kind === 'groups' && field === 'group' ? 'parent' : field;
          if (own === 'id') problems.add('UNSUPPORTED', `${at}/set/id`, 'an id is what everything else names it by: add it under the new id and remove this one');
          else if (value === null) delete found.item[own];
          else found.item[own] = value;
        }
        return;
      }
      case 'remove': {
        const ids = strings(op.ids);
        if (!ids) return problems.add('INVALID_INPUT', `${at}/ids`, 'must list at least one id');
        for (const id of ids) {
          const found = find(root, id);
          if (!found) problems.add('INVALID_REFERENCE', `${at}/ids`, `nothing in the refused request has the id "${id}"`);
          else found.room[found.kind] = listOf(found.room, found.kind).filter((item) => item !== found.item);
        }
        return;
      }
      case 'moveInside':
        return moveInside(root, op, at, problems);
      default:
        return problems.add('INVALID_INPUT', `${at}/op`, 'must be one of add, update, remove, moveInside: a refused request has no layout to arrange yet');
    }
  });
  problems.throwIfAny();
  return { ...root, ...over };
}
