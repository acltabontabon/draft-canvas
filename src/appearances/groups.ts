/**
 * The same thing, drawn again: which shapes are one part of the architecture drawn in more than
 * one place.
 *
 * The whole relationship is one field, `DraftNode.same`, on the shapes themselves: the drawings of
 * a thing are the shapes that share a value, wherever in the file they sit. There is no table of
 * things to keep in step with them, so a thing cannot outlive its drawings, name one that is gone,
 * or disagree with a copy, an undo or a collaborator's edit about what belongs to it.
 *
 * What follows from that, and is relied on everywhere:
 *
 * - **A shape's id is the drawing's; `same` is the thing's.** A shape drawn once is its own thing
 *   and is known by its own id (`logicalId`). The first time it is drawn again the group takes that
 *   id, so what the thing is known by does not change on the day it gets a second drawing.
 * - **Drawings share what the thing is, never how it is drawn.** `SHARED_FIELDS` is the whole list:
 *   its type, its name, its kind and what it is built with. Where a drawing sits, how big it is, its
 *   colour, its notes, its evidence and what is inside it are that drawing's own.
 * - **Agreement is kept by the edit, never enforced on the file.** An edit to one drawing is carried
 *   to the others when it is made (`settleSame`). Drawings that came to disagree some other way (two
 *   people editing at once, a file edited by hand) are still one thing; `readingOf` says what they
 *   disagree on and nothing here heals it behind anyone's back.
 * - **A group of one is not an error.** It is a thing whose other drawings were deleted, or one
 *   pasted into a file that has no other.
 *
 * Pure, and free of React, the store and the DOM: it reads the file and returns a file.
 */
import { isArchitecture } from '../document/architectureShapes';
import { sameClassifications } from '../document/classifications';
import { convertedNode, isConvertibleType } from '../document/convert';
import { boxForKind, createNode } from '../document/factory';
import { familyKindOf } from '../document/dataStoreGeometry';
import { classOfField } from '../document/fieldClasses';
import { clampCoord } from '../document/geometry';
import { LIMITS } from '../document/limits';
import { addNodes } from '../document/operations';
import { reinferIfEligible } from '../document/reinfer';
import { syncLinks } from '../document/sequenceLinks';
import { sameLinks } from '../document/partContext';
import type { ComponentKind, DraftDocument, DraftNode, NodeLink, ServiceKind } from '../document/types';
import type { Classifications } from '../document/types';
import { canCreateInside, embed, hasInside, ownerAt, pathKey, roomsOf, totals, viewOf, type DepthPath } from '../depth/tree';

/** The prefix of a group id that is not a shape's own — `s_…`, beside `n_…` for the shapes themselves. */
export const SAME_PREFIX = 's';

/**
 * The id a group is given when it can no longer go by the one it has: `s_` and the lowest shape id
 * among its members, with `_2`, `_3`, … when that is already the id of another group or of a shape
 * anywhere in the file (a group going by the id of a shape outside it is what this is called on to
 * put right). Worked out from the file and nothing else, so two people's copies that rename the
 * same group at the same moment give it the same id; a random one would leave them disagreeing
 * until one overwrote the other. `taken` is what this same pass has already handed out.
 */
export function regroupedId(file: DraftDocument, members: readonly DraftNode[], taken?: ReadonlySet<string>): string {
  let lowest = members[0]!.id;
  for (const member of members) if (member.id < lowest) lowest = member.id;
  // Within what a load keeps as an id, with room for the suffix; never ending in a space it would trim.
  const base = `${SAME_PREFIX}_${lowest}`.slice(0, LIMITS.maxIdLength - 8).trimEnd();
  const groups = appearanceIndex(file).groups;
  // Every shape id in the file: read once, here, on the rare edit that renames a group.
  const shapes = new Set<string>();
  for (const room of roomsOf(file)) for (const node of room.graph.nodes) shapes.add(node.id);
  for (let n = 1; ; n += 1) {
    const id = n === 1 ? base : `${base}_${n}`;
    if (!groups.has(id) && !shapes.has(id) && !taken?.has(id)) return id;
  }
}

/**
 * What every drawing of a thing says alike: what it is, what it is called, which kind it is and
 * what it is built with. Everything else on a shape belongs to the one drawing. `textOrigin`
 * travels with `text`: a name is carried with whether somebody chose it.
 */
export const SHARED_FIELDS = [
  'type',
  'text',
  'textOrigin',
  'technology',
  'kindOrigin',
  'serviceKind',
  'databaseKind',
  'queueKind',
  'actorKind',
  'componentKind',
  'artifactKind',
  'deliveryRole',
  'replicas',
  // Who looks after the thing and where to read about it: about the thing, not one picture of it,
  // so a view that disagreed would be saying another team runs the same part.
  'owner',
  'links',
  // What the thing is declared to be. A service in one security zone here and another there is one
  // declaration nobody can read; a view that shows it differently would be saying it moved.
  'classifications',
  // How the thing stands among others like it. A part is in one set, with one role and one place
  // in line, however many times it is drawn: two views that disagreed would put one database in
  // two sets, and a walk in each would read a different system.
  'standsAs',
  'standsWith',
  'succession',
  'successionOrder',
  'durability',
  'recovery',
] as const satisfies readonly (keyof DraftNode)[];

/**
 * Whether two drawings say the same in one shared field. Every field is a plain value but `links` and
 * `classifications`, compared by what they say: two loads of one file give two lists that are the same links.
 */
export function sameShared(field: SharedField, a: DraftNode[SharedField], b: DraftNode[SharedField]): boolean {
  if (a === b) return true;
  if (field === 'classifications') return sameClassifications(a as Classifications | undefined, b as Classifications | undefined);
  return field === 'links' ? sameLinks(a as NodeLink[] | undefined, b as NodeLink[] | undefined) : false;
}

export type SharedField = (typeof SHARED_FIELDS)[number];

/** A thing's shared fields, as one drawing or a whole group holds them. */
export type SharedValues = Pick<DraftNode, SharedField>;

/**
 * Shared fields that only mean something on one shape type. Never written across a difference of
 * type: a Queue's kind on a Data Store is a field a load would drop.
 */
const OF_ONE_TYPE: ReadonlySet<SharedField> = new Set<SharedField>([
  'kindOrigin',
  'serviceKind',
  'databaseKind',
  'queueKind',
  'actorKind',
  'componentKind',
  'artifactKind',
  'deliveryRole',
  'replicas',
  'durability',
]);

const isNameField = (field: SharedField): boolean => field === 'text' || field === 'textOrigin';

/**
 * The shared fields a connector's inferred meaning is read from on the shapes at its ends: what a
 * shape is taken as (`categoryOf`) and what its technology makes of a pairing (`refinementBetween`),
 * both in `document/connectorSemantics.ts`. A change to one of these on a drawing can leave the
 * connectors drawn at it saying what they no longer mean.
 */
const INFERRED_FROM = ['type', 'technology', 'serviceKind', 'databaseKind', 'queueKind', 'actorKind', 'componentKind', 'artifactKind', 'deliveryRole'] as const satisfies readonly SharedField[];

/** What a part of the architecture is known by: its group when it is drawn again, else its own id. */
export function logicalId(node: Pick<DraftNode, 'id' | 'same'>): string {
  return node.same ?? node.id;
}

/** One drawing of a thing and the room it is drawn in. */
export interface Appearance {
  node: DraftNode;
  /** The room: owner node ids from the file inward, `[]` at the top. */
  path: DepthPath;
  /** The shapes that own that room, outermost first. */
  owners: readonly DraftNode[];
}

export interface AppearanceIndex {
  /** Every group by its id (`same`), in file order: the top level first, then each room. */
  groups: ReadonlyMap<string, readonly Appearance[]>;
  /** Every shape that carries `same`, by shape id. */
  byId: ReadonlyMap<string, Appearance>;
  /**
   * Groups named by the id of a shape that is in the file and not in the group. A group is only
   * ever named by a shape's id when that shape founded it, so this is a founder that has since left
   * with the others still pointing at it: what `settleSame` renames.
   */
  strays: ReadonlySet<string>;
}

const NO_MEMBERS: readonly Appearance[] = Object.freeze([]);
const NO_STRAYS: ReadonlySet<string> = new Set();

/**
 * Remembered against the file's own node list. Structural sharing gives that list a new identity
 * exactly when something in the file changed (any room, since an edited room rebuilds every owner
 * above it), so one walk serves every question asked of the same file, and nothing is kept for a
 * file nobody holds any more.
 */
const cache = new WeakMap<readonly DraftNode[], AppearanceIndex>();

/** Built from scratch, at module level: the returned maps hold only members, never scratch data. */
function build(file: DraftDocument): AppearanceIndex {
  const groups = new Map<string, Appearance[]>();
  const byId = new Map<string, Appearance>();
  const rooms = roomsOf(file);
  for (const room of rooms) {
    for (const node of room.graph.nodes) {
      if (!node.same) continue;
      const member: Appearance = { node, path: room.path, owners: room.owners };
      byId.set(node.id, member);
      const members = groups.get(node.same);
      if (members) members.push(member);
      else groups.set(node.same, [member]);
    }
  }
  // Nearly every file has no group at all, and then there is nothing a shape's id could collide with.
  if (groups.size === 0) return { groups, byId, strays: NO_STRAYS };
  const strays = new Set<string>();
  for (const room of rooms) {
    for (const node of room.graph.nodes) {
      if (node.same !== node.id && groups.has(node.id)) strays.add(node.id);
    }
  }
  return { groups, byId, strays: strays.size > 0 ? strays : NO_STRAYS };
}

export function appearanceIndex(file: DraftDocument): AppearanceIndex {
  const cached = cache.get(file.nodes);
  if (cached) return cached;
  const index = build(file);
  cache.set(file.nodes, index);
  return index;
}

/** Every drawing of a thing, in file order. Empty for an id nothing carries. */
export function appearancesOf(file: DraftDocument, same: string | undefined): readonly Appearance[] {
  return same ? (appearanceIndex(file).groups.get(same) ?? NO_MEMBERS) : NO_MEMBERS;
}

/**
 * Reading order within one room: top to bottom, then left to right, then by id so two shapes on the
 * same spot never swap places between two reads.
 */
function readingOrder(a: Appearance, b: Appearance): number {
  return a.node.y - b.node.y || a.node.x - b.node.x || (a.node.id < b.node.id ? -1 : a.node.id > b.node.id ? 1 : 0);
}

/**
 * Where else a shape's thing is drawn: the other members of its group, room by room in file order,
 * each room in reading order. The same file always gives the same list. Empty for a shape that is
 * its own thing.
 */
export function counterpartsOf(file: DraftDocument, shapeId: string): Appearance[] {
  const index = appearanceIndex(file);
  const self = index.byId.get(shapeId);
  if (!self?.node.same) return [];
  const rooms = new Map<string, Appearance[]>();
  for (const member of index.groups.get(self.node.same) ?? NO_MEMBERS) {
    if (member.node.id === shapeId) continue;
    const key = pathKey(member.path);
    const room = rooms.get(key);
    if (room) room.push(member);
    else rooms.set(key, [member]);
  }
  const others: Appearance[] = [];
  for (const room of rooms.values()) others.push(...room.sort(readingOrder));
  return others;
}

function standInNode(nodes: readonly DraftNode[]): DraftNode | undefined {
  let owner: DraftNode | undefined;
  let owners = 0;
  let lowest: DraftNode | undefined;
  for (const node of nodes) {
    if (!lowest || node.id < lowest.id) lowest = node;
    if (!hasInside(node)) continue;
    owners += 1;
    if (!owner || node.id < owner.id) owner = node;
  }
  // One room, and the drawing that owns it speaks for the thing. Several rooms is a disagreement
  // about what is inside; the lowest id among those that have one answers the same on every read.
  return owners > 0 ? owner : lowest;
}

/**
 * The one drawing that stands for the thing where one is needed: the one that has something
 * inside it, since that is where the thing is taken apart. With none, or with several, the lowest
 * shape id among the candidates. Never the first in the file: reordering shapes or rooms, which a
 * collaborator's edit or a change of stacking does, must not change the answer.
 */
export function standIn(members: readonly Appearance[]): Appearance | undefined {
  const node = standInNode(members.map((member) => member.node));
  return node && members.find((member) => member.node === node);
}

/** What a group says its thing is, and where its drawings do not agree. */
export interface Reading {
  /** The group's value for each shared field it has one for. */
  values: SharedValues;
  /** The shared fields on which the drawings disagree, in `SHARED_FIELDS` order. */
  differs: SharedField[];
}

function readingOfNodes(nodes: readonly DraftNode[]): Reading | null {
  const speaker = standInNode(nodes);
  if (!speaker) return null;
  // A drawing that keeps its own words says nothing about the thing's name. When every drawing
  // does, there is no shared name to speak of and the stand-in's is as good as any.
  const named = nodes.filter((node) => !node.ownName);
  const nameSpeaker = standInNode(named) ?? speaker;
  const values: SharedValues = { type: speaker.type };
  const differs: SharedField[] = [];
  for (const field of SHARED_FIELDS) {
    const name = isNameField(field);
    const value = (name ? nameSpeaker : speaker)[field];
    if (value !== undefined) (values as Record<string, unknown>)[field] = value;
    if ((name ? named : nodes).some((node) => !sameShared(field, node[field], value))) differs.push(field);
  }
  return { values, differs };
}

/**
 * The group's value for every shared field, and the fields its drawings disagree on.
 *
 * The value is the stand-in's (`standIn`). For the name, drawings that keep their own words
 * (`ownName`) are left out of both the value and the disagreement; when every drawing keeps its
 * own, the stand-in's name is given. `null` for no drawings at all.
 */
export function readingOf(members: readonly Appearance[]): Reading | null {
  return readingOfNodes(members.map((member) => member.node));
}

/** `node` with `patch` on it, a field set to `undefined` removed. The same node when nothing differs. */
function withFields(node: DraftNode, patch: Partial<DraftNode>): DraftNode {
  let next: DraftNode | undefined;
  for (const key of Object.keys(patch) as (keyof DraftNode)[]) {
    const value = patch[key];
    if (node[key] === value) continue;
    next ??= { ...node };
    if (value === undefined) delete next[key];
    else (next as unknown as Record<string, unknown>)[key] = value;
  }
  return next ?? node;
}

/**
 * `target` saying what `source` says in `fields`. The same node when it already does.
 *
 * A change of type goes through the conversion "Turn into" uses, so the target ends as a whole
 * shape of the new type (its own default kind and box) rather than a Service wearing a Queue's
 * fields; a type that does not convert (an Artifact) is left, and the disagreement stays visible in
 * `readingOf`. A name is not written on a drawing that keeps its own, and a field of one shape type
 * is not written across a difference of type.
 */
function carried(target: DraftNode, source: SharedValues, fields: readonly SharedField[]): DraftNode {
  let next = target;
  if (fields.includes('type') && target.type !== source.type && isConvertibleType(target.type) && isConvertibleType(source.type)) {
    next = convertedNode(target, source.type);
  }
  const oneType = next.type === source.type;
  const patch: Partial<DraftNode> = {};
  let wrote = false;
  for (const field of fields) {
    if (field === 'type') continue;
    if (isNameField(field) && target.ownName) continue;
    if (OF_ONE_TYPE.has(field) && !oneType) continue;
    if (next[field] === source[field]) continue;
    (patch as Record<string, unknown>)[field] = source[field];
    wrote = true;
  }
  if (!wrote) return next;
  const written = withFields(next, patch);
  // A kind that moves between a card and a glyph takes the new drawing's box, as it does on the
  // shape somebody changed by hand.
  const box = boxForKind(written, familyKindOf(next) as ServiceKind | ComponentKind | undefined, familyKindOf(written) as ServiceKind | ComponentKind | undefined);
  return box ? { ...written, ...box } : written;
}

/** `text` and `textOrigin` are one thing to carry: asked for either, both go. */
function withName(fields: readonly SharedField[]): readonly SharedField[] {
  const text = fields.includes('text');
  const origin = fields.includes('textOrigin');
  if (text === origin) return fields;
  return [...fields, text ? 'textOrigin' : 'text'];
}

/**
 * The file with the shapes in `next` in place of the ones they were made from, room by room.
 *
 * Outermost rooms first: a shape in `next` still holds the room it had when it was read, so one
 * written after its own room would put the room's old contents back. Each room written is left as
 * an edit made in that room would leave it:
 *
 * - its sequence participants are brought in step with the shapes this changed (`syncLinks`);
 * - where a shape now reads as something else to a connector (`INFERRED_FROM`), the connectors
 *   drawn at it whose meaning was inferred are inferred again (`reinferIfEligible`), the step the
 *   editor takes when that kind or technology is changed on the shape itself. A meaning somebody
 *   chose is never one of those, and stays.
 *
 * Untouched rooms, shapes and connectors keep their identity.
 */
function written(file: DraftDocument, next: ReadonlyMap<string, DraftNode>, paths: readonly DepthPath[]): DraftDocument {
  if (next.size === 0) return file;
  const rooms = new Map<string, DepthPath>();
  for (const path of paths) rooms.set(pathKey(path), path);
  let out = file;
  for (const path of [...rooms.values()].sort((a, b) => a.length - b.length)) {
    const view = viewOf(out, path);
    if (!view) continue;
    let changed = false;
    const reread = new Set<string>();
    const nodes = view.nodes.map((node) => {
      const settled = next.get(node.id);
      if (!settled || settled === node) return node;
      changed = true;
      if (INFERRED_FROM.some((field) => settled[field] !== node[field])) reread.add(node.id);
      return settled;
    });
    if (!changed) continue;
    let room = syncLinks(view, { ...view, nodes }).doc;
    if (reread.size > 0) {
      const drawn = room.edges.filter((edge) => reread.has(edge.source) || reread.has(edge.target)).map((edge) => edge.id);
      for (const id of drawn) room = reinferIfEligible(room, id, view);
    }
    out = embed(out, path, room);
  }
  return out;
}

export interface DrawnAgain {
  file: DraftDocument;
  /** The new drawing's shape id. */
  id: string;
}

/** A shape by id, in whichever room it is, with that room. */
/** A shape by id, in whichever room it is, with that room. `undefined` when the file has none. */
export function drawingOf(file: DraftDocument, id: string): Appearance | undefined {
  const member = appearanceIndex(file).byId.get(id);
  if (member) return member;
  for (const room of roomsOf(file)) {
    const node = room.graph.nodes.find((candidate) => candidate.id === id);
    if (node) return { node, path: room.path, owners: room.owners };
  }
  return undefined;
}

/**
 * Draws the part `sourceId` again in the room at `path`, its top-left corner at `at`.
 *
 * The new drawing says what the thing says: the source's shared fields, or its group's
 * (`readingOf`) when it is already one of several, so a drawing made from one that keeps its own
 * words still gets the thing's name, and `settleSame` finds nothing left to do. It takes the
 * source's size and look as a starting point, and is a shape of its own in every other way: a new
 * id, in no boundary, with no notes, no evidence and nothing inside it. A source that was its own
 * thing founds the group under its own shape id, so what the part is known by (`logicalId`) is the
 * same before and after.
 *
 * `null` when there is nothing to offer: the source is not a part of the architecture, the room is
 * not one a shape can be drawn in, the thing is already drawn there (the source's own room
 * included), the room is inside one of the thing's own drawings, or the file is full.
 */
export function drawAgain(file: DraftDocument, sourceId: string, path: DepthPath, at: { x: number; y: number }): DrawnAgain | null {
  const source = drawingOf(file, sourceId);
  if (!source || !isArchitecture(source.node)) return null;
  if (path.length > LIMITS.maxInsideDepth) return null;
  const owner = ownerAt(file, path);
  // A room that holds nothing yet is still a room to draw in, where "Look inside" would make one.
  if (path.length > 0 && (!owner || !(hasInside(owner) || canCreateInside(owner)))) return null;
  const same = logicalId(source.node);
  const here = pathKey(path);
  const drawings = source.node.same ? appearancesOf(file, same) : [source];
  for (const drawing of drawings) {
    // One drawing of a thing to a room; and never a thing inside itself.
    if (pathKey(drawing.path) === here || path.includes(drawing.node.id)) return null;
  }
  if (totals(file).nodes >= LIMITS.maxNodes) return null;

  // Drawings left carrying this shape's id after it stopped being one of them (`strays`) are a
  // group of their own first: founding under that id would quietly put the shape back among them.
  const index = appearanceIndex(file);
  const stray = source.node.same ? NO_MEMBERS : (index.groups.get(source.node.id) ?? NO_MEMBERS);
  const apart = new Map<string, DraftNode>();
  if (stray.length > 0) {
    const renamed = regroupedId(file, stray.map((member) => member.node));
    for (const member of stray) apart.set(member.node.id, { ...member.node, same: renamed });
  }

  const says: SharedValues = readingOf(drawings)?.values ?? source.node;
  // Its box and its look start as the source's. Where the group's drawings are not even one type
  // and the source is not of the type the new one takes, as the drawing that is: a Data Store's
  // box is no starting point for a Service.
  const like = source.node.type === says.type ? source.node : (standIn(drawings)?.node ?? source.node);
  const created = createNode({ type: says.type, x: clampCoord(at.x), y: clampCoord(at.y), width: like.width, height: like.height });
  const drawing: DraftNode = { ...created, same };
  // The factory's own defaults give way to what the thing says and how that drawing looks, a field
  // it does without included: an Actor drawn framed must not come out borderless.
  for (const key of new Set([...Object.keys(created), ...Object.keys(like), ...SHARED_FIELDS]) as Set<keyof DraftNode>) {
    const shared = (SHARED_FIELDS as readonly string[]).includes(key);
    if (!shared && classOfField(key) !== 'style') continue;
    const value = shared ? says[key as SharedField] : like[key];
    if (value === undefined) delete drawing[key];
    else (drawing as unknown as Record<string, unknown>)[key] = value;
  }

  const founded = source.node.same
    ? file
    : written(file, apart.set(sourceId, { ...source.node, same }), [source.path, ...stray.map((member) => member.path)]);
  const room = viewOf(founded, path);
  if (!room) return null;
  return { file: embed(founded, path, addNodes(room, [drawing])), id: drawing.id };
}

/** `node` as a thing of its own again. */
function alone(node: DraftNode): DraftNode {
  const { same: _same, ownName: _ownName, ...rest } = node;
  return rest;
}

/**
 * Makes one drawing its own thing: it keeps everything it says and stops following the others.
 *
 * When it is the shape the group was named after and others remain, they are given one id between
 * them (`regroupedId`), so no group is left carrying the id of a shape that is not in it. The same
 * file for a shape that is already its own thing.
 */
export function separate(file: DraftDocument, shapeId: string): DraftDocument {
  const self = appearanceIndex(file).byId.get(shapeId);
  const same = self?.node.same;
  if (!self || !same) return file;
  const next = new Map<string, DraftNode>([[shapeId, alone(self.node)]]);
  const paths: DepthPath[] = [self.path];
  if (same === shapeId) {
    const rest = appearancesOf(file, same).filter((member) => member.node.id !== shapeId);
    const renamed = rest.length > 0 ? regroupedId(file, rest.map((member) => member.node)) : '';
    for (const member of rest) {
      next.set(member.node.id, { ...member.node, same: renamed });
      paths.push(member.path);
    }
  }
  return written(file, next, paths);
}

/** What `settleSame` did. */
export interface SettledSame {
  /** `after` itself when nothing needed settling. */
  file: DraftDocument;
  /** The drawings it wrote on, each with its room: what an edit touched beyond what was edited. */
  changed: { id: string; path: DepthPath }[];
}

/**
 * Keeps the drawings of each thing in step after a local edit. `before` is the file the edit
 * started from and `after` the file it left.
 *
 * - **An edit to one drawing is an edit to the thing.** Exactly the shared fields a drawing changed
 *   are written on its group's other drawings, in every room. A drawing that keeps its own words
 *   does not send its name and is not sent one.
 * - **A drawing that joins a group takes what the group says**, when the group has drawings that
 *   were in it before the edit. A group this edit made whole keeps what it was given.
 * - **A shape that joins where the thing is already drawn is a copy.** One drawing of a thing to a
 *   room, and none inside one of its own drawings or around one: a shape that would break that by
 *   joining loses `same` and `ownName` and is its own thing. Only by joining: two drawings that two
 *   people's edits left in one room are tolerated, and read like any others.
 * - **Two drawings edited differently in one edit**: the lowest shape id wins, field by field.
 * - **A group named after a shape that has left it is renamed**, when the edit touched the group
 *   (a drawing changed, joined or left). Every member gets one id, worked out from the file
 *   (`regroupedId`), so every copy that makes this repair makes the same one. An edit about
 *   something else never rewrites a group it did not touch.
 *
 * - **Connectors follow what was carried.** Where a kind, a type or a technology was written on
 *   another drawing, the connectors drawn at it whose meaning was inferred are inferred again, as
 *   they are at the shape somebody changed (`written`). One whose meaning was chosen stays.
 *
 * Only what the edit changed is carried. Drawings that already disagreed and were not touched are
 * left as they are: that is for a person to settle (`applyEverywhere`), never a side effect of moving
 * something else. Not run on a change that arrives from somebody else; their copy settled it.
 *
 * Returns `after` itself when there is nothing to do, and every untouched room and shape by
 * identity otherwise.
 */
export function settleSame(before: DraftDocument, after: DraftDocument): SettledSame {
  const none: SettledSame = { file: after, changed: [] };
  if (after === before || after.nodes === before.nodes) return none;
  const now = appearanceIndex(after);
  if (now.groups.size === 0) return none;
  const was = appearanceIndex(before);

  const next = new Map<string, DraftNode>();
  const changed: SettledSame['changed'] = [];
  const renamed = new Set<string>();
  for (const [same, members] of now.groups) {
    const regroup = now.strays.has(same)
      ? (kept: readonly DraftNode[]) => {
          const id = regroupedId(after, kept, renamed);
          renamed.add(id);
          return id;
        }
      : undefined;
    const settled = settledGroup(same, members, was, regroup);
    if (!settled) continue;
    members.forEach((member, index) => {
      const node = settled[index]!;
      if (node === member.node) return;
      next.set(node.id, node);
      changed.push({ id: node.id, path: member.path });
    });
  }
  if (next.size === 0) return none;
  return { file: written(after, next, changed.map((entry) => entry.path)), changed };
}

/** Whether `one` is drawn where `other` is: in its room, inside it, or around it. */
function crowds(one: Appearance, other: Appearance): boolean {
  return pathKey(one.path) === pathKey(other.path) || one.path.includes(other.node.id) || other.path.includes(one.node.id);
}

/**
 * One group as `settleSame` leaves it, member for member, or `null` when it is left as it is.
 * `regroup`, for a group named after a shape that is not in it, gives the id its members take.
 */
function settledGroup(
  same: string,
  members: readonly Appearance[],
  was: AppearanceIndex,
  regroup: ((kept: readonly DraftNode[]) => string) | undefined,
): DraftNode[] | null {
  // Whoever was already in this group, and of those who changed since, lowest shape id first.
  const stayed = new Set<string>();
  const edited: { node: DraftNode; old: DraftNode }[] = [];
  const joiners: Appearance[] = [];
  for (const member of members) {
    const old = was.byId.get(member.node.id)?.node;
    if (old?.same !== same) {
      joiners.push(member);
      continue;
    }
    stayed.add(member.node.id);
    if (old !== member.node) edited.push({ node: member.node, old });
  }
  // Nothing the edit did here: nobody changed, nobody joined, nobody left.
  const left = (was.groups.get(same)?.length ?? 0) > stayed.size;
  if (edited.length === 0 && joiners.length === 0 && !left) return null;
  edited.sort((a, b) => (a.node.id < b.node.id ? -1 : 1));

  // Who joins and who is a copy. Outermost first, then by shape id, so of a shape that arrives
  // holding a drawing of the thing it is itself a drawing of, it is the outer that joins.
  const copies = new Set<string>();
  const kept = members.filter((member) => stayed.has(member.node.id));
  for (const joiner of [...joiners].sort((a, b) => a.path.length - b.path.length || (a.node.id < b.node.id ? -1 : 1))) {
    if (kept.some((member) => crowds(joiner, member))) copies.add(joiner.node.id);
    else kept.push(joiner);
  }

  // Each field's one source: the first drawing, by id, that changed it. A name is one field here.
  const sources = new Map<SharedField, DraftNode>();
  for (const { node, old } of edited) {
    for (const field of SHARED_FIELDS) {
      if (sameShared(field, node[field], old[field])) continue;
      if (isNameField(field) && node.ownName) continue;
      const unit = field === 'textOrigin' ? 'text' : field;
      if (!sources.has(unit)) sources.set(unit, node);
    }
  }
  // What the group is turned into decides which kinds still mean anything: a kind chosen on a
  // drawing that is itself about to be converted is not carried.
  const typed = sources.get('type');
  if (typed) {
    for (const [field, source] of sources) if (OF_ONE_TYPE.has(field) && source.type !== typed.type) sources.delete(field);
  }

  const nodes = members.map((member) => {
    if (copies.has(member.node.id)) return alone(member.node);
    if (!stayed.has(member.node.id)) return member.node;
    let node = member.node;
    if (typed && typed !== member.node) node = carried(node, typed, ['type']);
    for (const [field, source] of sources) {
      if (field === 'type' || source === member.node) continue;
      node = carried(node, source, withName([field]));
    }
    return node;
  });

  // A newcomer reads as the group does, once the group has settled what that is.
  if (stayed.size > 0 && joiners.length > copies.size) {
    const reading = readingOfNodes(nodes.filter((node) => stayed.has(node.id)));
    if (reading) {
      nodes.forEach((node, index) => {
        if (!stayed.has(node.id) && !copies.has(node.id)) nodes[index] = carried(node, reading.values, SHARED_FIELDS);
      });
    }
  }

  if (regroup) {
    const staying = nodes.filter((node) => !copies.has(node.id));
    if (staying.length > 0) {
      const id = regroup(staying);
      nodes.forEach((node, index) => {
        if (!copies.has(node.id)) nodes[index] = { ...node, same: id };
      });
    }
  }
  return nodes;
}

/**
 * Writes what one drawing says on the rest of its group: every shared field, or the ones named.
 * What a person does about drawings that disagree. For the name, drawings that keep their own
 * words are left alone, and this drawing stops keeping its own: its name is now the thing's.
 * Connectors drawn at a drawing this writes on follow, as they do after `settleSame`.
 *
 * Named `apply…`, not `use…`: the hooks lint rule reads that prefix as a React hook and refuses a
 * call from any plain function, which is where the store and the commands call this from.
 */
export function applyEverywhere(file: DraftDocument, shapeId: string, fields: readonly SharedField[] = SHARED_FIELDS): DraftDocument {
  const self = appearanceIndex(file).byId.get(shapeId);
  if (!self?.node.same) return file;
  const carry = withName(fields);
  const next = new Map<string, DraftNode>();
  const paths: DepthPath[] = [];
  for (const member of appearancesOf(file, self.node.same)) {
    const node =
      member.node.id === shapeId
        ? carry.includes('text') && member.node.ownName
          ? withFields(member.node, { ownName: undefined })
          : member.node
        : carried(member.node, self.node, carry);
    if (node === member.node) continue;
    next.set(node.id, node);
    paths.push(member.path);
  }
  return written(file, next, paths);
}

/**
 * This drawing keeps its own words from here on: a rename of the thing no longer reaches it, and
 * renaming it no longer renames the thing. The same file for a shape that is its own thing.
 * `shareNameHere` is the way back.
 */
export function keepNameHere(file: DraftDocument, shapeId: string): DraftDocument {
  const self = appearanceIndex(file).byId.get(shapeId);
  if (!self?.node.same || self.node.ownName) return file;
  return written(file, new Map([[shapeId, { ...self.node, ownName: true }]]), [self.path]);
}

/**
 * This drawing goes by the thing's name again: it stops keeping its own words and takes the name
 * the group's other drawings give (`readingOf` over them). The other way to stop is
 * `applyEverywhere`, which makes this drawing's words the thing's name. With no other drawing to
 * take a name from, it keeps the words it has and only stops being marked. The same file for a
 * drawing that does not keep its own words.
 */
export function shareNameHere(file: DraftDocument, shapeId: string): DraftDocument {
  const self = appearanceIndex(file).byId.get(shapeId);
  if (!self?.node.same || !self.node.ownName) return file;
  const { ownName: _ownName, ...shared } = self.node;
  const reading = readingOfNodes(appearancesOf(file, self.node.same).filter((member) => member.node.id !== shapeId).map((member) => member.node));
  const node = reading ? carried(shared, reading.values, ['text', 'textOrigin']) : shared;
  return written(file, new Map([[shapeId, node]]), [self.path]);
}

/** Whether what the two versions of one shape say differs in anything a group of drawings shares or is made by. */
function sharesDiffer(was: DraftNode | undefined, now: DraftNode): boolean {
  // New here: itself, or anything it brings in its rooms, however deep.
  if (!was) return now.same !== undefined || (now.inside?.nodes.some((inner) => sharesDiffer(undefined, inner)) ?? false);
  if (now.same === undefined && was.same === undefined) return false;
  if (now.same !== was.same || now.ownName !== was.ownName) return true;
  for (const field of SHARED_FIELDS) if (!sameShared(field, now[field], was[field])) return true;
  return false;
}

/**
 * Whether an edit to one room could give `settleSame` anything to do: some shape that is, or was,
 * a drawing of something drawn elsewhere is new here, or says something different in a field the
 * drawings share. What the editor asks after every edit, before it looks at the rest of the file.
 *
 * `before` and `after` are the room's node lists either side of the edit. A drag, a resize or a
 * restyle of a drawing is not such an edit, and neither is anything in a file where nothing is
 * drawn again; nor is a shape removed, which leaves the others as they were.
 *
 * Nearly every edit keeps the list's length and order, and then this is one pass comparing
 * identities, reading a shape only where it changed and allocating nothing. Only an edit that adds,
 * removes or reorders pays for a lookup by id.
 */
export function touchesSame(before: readonly DraftNode[], after: readonly DraftNode[]): boolean {
  if (before === after) return false;
  let aligned = before.length === after.length;
  for (let i = 0; aligned && i < after.length; i += 1) {
    const now = after[i]!;
    const was = before[i]!;
    if (now === was) continue;
    if (now.id !== was.id) aligned = false;
    else if (sharesDiffer(was, now)) return true;
  }
  if (aligned) return false;
  const byId = new Map<string, DraftNode>();
  for (const node of before) byId.set(node.id, node);
  for (const now of after) {
    const was = byId.get(now.id);
    if (was !== now && sharesDiffer(was, now)) return true;
  }
  return false;
}
