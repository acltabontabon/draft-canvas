/**
 * The architecture a diagram describes, read out of the file: which parts there are, what each one
 * is, which boundary holds it and what connects to what. Derived, never stored. The file stays the
 * only source of truth; this is the one reading of it that checks, the headless CLI, impact
 * analysis and agents share, so none of them works the same things out a second way.
 *
 * What it adds to the raw file:
 *
 * - **Every room at once.** Analyses used to see one view. Here each part knows the room it is in
 *   and the shape that owns that room, so a part inside "Orders" can be traced back to it.
 * - **Junctions seen through.** A Junction is topology, not a part: `A → Junction → B` is one
 *   relation from A to B. A relation that fans out through one says so (`split`).
 * - **Boundaries as facts.** Each part carries the chain of boundaries around it, and each relation
 *   the boundaries it crosses.
 *
 * - **Linked Junctions followed.** "Continues at A" is how a long connector is drawn in two
 *   halves: one ends at a Junction, the other starts at its counterpart, in the same view or in
 *   another. Here they are one relation, marked `linked`. This is the one reader that follows a
 *   link. Routing, flows, layout, connector semantics and the outage walk still do not
 *   (`junctions/`).
 *
 * - **One part, however often it is drawn.** Shapes that share `same` are drawings of one thing
 *   (`appearances/groups.ts`). Here they are one part, known by the id they share, that says where
 *   it is drawn. A connector is still one relation, each one drawn: two alike in two views are two
 *   relations between the same two parts, because the drawing cannot say whether they are one
 *   interaction or two. What counts each pair of parts once is `connectionsOf` (`graph.ts`).
 *
 * What it never does: guess. A connector whose end can't be resolved to a part is listed in
 * `unread` with the reason, not dropped and not invented.
 *
 * Pure and deterministic, with no React, store or DOM. Rooms are remembered against the arrays they
 * were read from, so a drag or a restyle elsewhere costs nothing.
 */

import { appearanceIndex, readingOf, regroupedId, SHARED_FIELDS, standIn, type Appearance, type AppearanceIndex, type SharedField } from '../appearances/groups';
import { categoryOf, type NodeCategory } from '../document/connectorSemantics';
import { productOf } from '../document/technologyKind';
import { evidenceKey } from '../document/evidence';
import type { BoundaryPreset, ConnectorKind, DraftDocument, DraftEdge, DraftNode, DraftNodeType, EdgeSemantic, SourceEvidence, Succession, ViewLevel } from '../document/types';
import { classify, systemBoundaryOf, type C4Classification } from '../depth/c4';
import { effectiveLevel } from '../depth/level';
import { roomsOf, samePath, type DepthPath } from '../depth/tree';
import { existingOf, proposedIn } from '../document/proposed';

/** The shapes that are parts of an architecture. Notes, text, code, sequences and Junctions are not. */
const PART_TYPES: ReadonlySet<DraftNodeType> = new Set(['service', 'database', 'queue', 'actor', 'component', 'artifact']);

/** A relation fans out to at most this many parts through Junctions before the rest are left unread. */
export const MAX_FAN_OUT = 64;

/** One drawing of a part: the shape, and where it is drawn. */
export interface Drawing {
  /** The shape's id. */
  id: string;
  /** The view it is drawn in: owner ids from the document inward; `[]` at the top. */
  room: DepthPath;
  /** The shape whose inside it is drawn in, if any. */
  owner?: string;
  /** Boundaries around it in that view, innermost first. */
  boundaries: string[];
  /** What this drawing says the part is for: a description is each drawing's own. */
  description?: string;
}

export interface Entity {
  /**
   * What the part is known by: unique across the file, stable across edits, history and
   * collaboration. The shape's id for a part drawn once. For one that carries `same`, the id its
   * drawings share, which is the id of the shape the group was founded from: a part keeps its id
   * the first time it is drawn again, and keeps it when that first drawing is later deleted. It is
   * then not necessarily the id of any shape; `shape` is.
   */
  id: string;
  /**
   * Only on a part whose drawings carry `same`, a single one left of several included: the value
   * they carry. `id` is the same value, except for a group that `id` could not be given to
   * (`keyFor`).
   */
  same?: string;
  /**
   * Beside `same`: the id of the drawing that stands for the part where one shape is needed
   * (`standIn`): the one with a view inside it, else the lowest shape id. `room`, `owner`,
   * `boundaries`, `description` and `c4` are that drawing's; `appearances` has each drawing's own.
   */
  shape?: string;
  /** Owner ids from the document inward; `[]` at the top. */
  room: DepthPath;
  /** The shape whose inside this part is drawn in, if any. */
  owner?: string;
  /**
   * First line of the shape's label, trimmed; empty when it has none. For a part drawn more than
   * once, the name its drawings share: one that keeps its own words (`ownName`) does not decide it.
   */
  name: string;
  type: DraftNodeType;
  /** The kind picked for the shape (`api`, `gateway`, `cache`, `topic`), when it has one. */
  kind?: string;
  /** What the capability matrix reads it as (`document/connectorSemantics.ts`). */
  category: NodeCategory;
  /** C4 role and scope, derived (`depth/c4.ts`). Absent where C4 has no element for the shape. */
  c4?: C4Classification;
  technology?: string;
  /** The single product `technology` names, lower case, or absent for none or a stack. */
  product?: string;
  description?: string;
  /** Instances drawn, when more than one. */
  replicas?: number;
  /** The role it is labelled with among others like it (`DraftNode.standsAs`): a label, as written. */
  standsAs?: string;
  /** The set of stand-ins it belongs to (`DraftNode.standsWith`): parts sharing it stand in for one another. */
  standsWith?: string;
  /** Its place when one of the set is lost, where someone said (`DraftNode.succession`). */
  succession?: Succession;
  /** Beside a `candidate`: its place in line. */
  successionOrder?: number;
  /** Boundaries around it in this room, innermost first. */
  boundaries: string[];
  /** It has a room of its own with parts in it. For a part drawn more than once, any drawing has. */
  hasInside: boolean;
  /**
   * For a part drawn more than once, what every drawing cites, lowest shape id first, an entry
   * that is exactly another left out. Two entries that differ in anything stay two.
   */
  evidence: readonly SourceEvidence[];
  /** Beside `same`: every drawing of the part, by shape id. */
  appearances?: Drawing[];
  /**
   * Beside `same`, when the drawings disagree about what the part is (a file edited by hand, two
   * people editing at once): the fields they disagree on. What is said above is the stand-in's.
   */
  differs?: SharedField[];
  /** Read with what is proposed (`ModelOptions.proposed`): every drawing of this part is proposed. */
  proposed?: true;
}

export interface Boundary {
  id: string;
  room: DepthPath;
  name: string;
  preset: BoundaryPreset;
  /** What fails together inside it, where someone said (`DraftNode.failureDomain`). */
  failureDomain?: string;
  /** The product it is ("Amazon MSK"), as written. */
  technology?: string;
  /** How many members a cluster was said to have. */
  replicas?: number;
  /** The boundary this one sits in. */
  parent?: string;
}

export interface Relation {
  /** The connector's id, or `<connector>><target>` when a Junction fans it out to several parts. */
  id: string;
  room: DepthPath;
  /** Part or boundary ids: what each end is known by (`Entity.id`), not necessarily a shape's id. */
  from: string;
  to: string;
  /** The drawing it starts at, when `from` is a part drawn more than once and this is not the shape `from` names. */
  fromShape?: string;
  /** The drawing it ends at, likewise. */
  toShape?: string;
  /** Every connector on the way, the one it starts with first. */
  edges: string[];
  /** Junctions passed through. */
  via: string[];
  /** A Junction divided it: how much goes each way is not something the diagram says. */
  split: boolean;
  /** It is drawn in two halves that meet at a linked Junction and its counterpart. */
  linked?: true;
  /** The view the far end is in, when a linked Junction carried it to another one. */
  toRoom?: DepthPath;
  directed: boolean;
  semantic?: EdgeSemantic;
  /** `semantic` was chosen by the person, not inferred from the two ends. */
  stated: boolean;
  kind?: ConnectorKind;
  async: boolean;
  label?: string;
  condition?: string;
  /** Boundaries one end is inside and the other is not, innermost first. */
  crosses: string[];
  evidence: readonly SourceEvidence[];
  /** Read with what is proposed: a proposed connector on the way, or a proposed part at an end. */
  proposed?: true;
}

export type UnreadReason =
  /** It ends at a Junction nothing leaves, or starts at one nothing enters. */
  | 'dangling-junction'
  /** It ends or starts at a linked Junction whose counterpart is not drawn yet, or leads nowhere:
   *  half a relation, waiting for the other half. Never an error. */
  | 'continued'
  /** A Junction fans it out to more parts than are read. */
  | 'fan-out'
  /** One end is a note, text, code or sequence: annotation, not a relationship. */
  | 'annotation'
  /** It joins a shape to itself, or two drawings of the same part. */
  | 'self';

export interface Unread {
  edge: string;
  room: DepthPath;
  reason: UnreadReason;
}

export interface RoomInfo {
  path: DepthPath;
  /** The level the view has: its own, or the one it inherits. */
  level?: ViewLevel;
  /** The parts drawn in this view, by what each is known by (`Entity.id`). */
  entities: string[];
  boundaries: string[];
  relations: string[];
}

export interface ArchModel {
  /** Every part once, however often it is drawn, by what it is known by (`Entity.id`). */
  entities: ReadonlyMap<string, Entity>;
  boundaries: ReadonlyMap<string, Boundary>;
  /**
   * One for each connector drawn, in room order, then connector order: the same file always gives
   * the same list. Never merged: see `connectionsOf` for each pair of parts once.
   */
  relations: readonly Relation[];
  rooms: readonly RoomInfo[];
  /** Connectors not read as a relation, and why. */
  unread: readonly Unread[];
  /**
   * Shape id to the part it is a drawing of, for every shape that carries `same`. A shape that is
   * not here is its own part, known by its own id. Empty for a file where nothing is drawn again.
   */
  aliases: ReadonlyMap<string, string>;
}

interface RoomPart {
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
  level: ViewLevel | undefined;
  owner: DraftNode | undefined;
  path: DepthPath;
  entities: Entity[];
  boundaries: Boundary[];
  relations: Relation[];
  unread: Unread[];
  byId: Map<string, DraftNode>;
  /** What leaves each Junction. */
  leaving: Map<string, DraftEdge[]>;
  chainOf: (node: DraftNode) => string[];
  /** Connectors that reached a linked Junction: where each carries on is decided across rooms. */
  tails: Tail[];
}

interface Tail {
  edge: DraftEdge;
  source: DraftNode;
  /** Connectors and Junctions on the way to the linked Junction, it included. */
  edges: string[];
  via: string[];
  last: DraftEdge;
  junction: DraftNode;
}

const isEnd = (node: DraftNode | undefined): node is DraftNode => !!node && (PART_TYPES.has(node.type) || node.type === 'group');

/** One relation, from the connector it starts with to the part it reaches. */
function relationOf(input: {
  from: RoomPart;
  to: RoomPart;
  source: DraftNode;
  end: DraftNode;
  edge: DraftEdge;
  last: DraftEdge;
  edges: string[];
  via: string[];
  split: boolean;
  linked: boolean;
}): Relation {
  const { edge, last, source, end } = input;
  // The first connector says what the relation is; one that says nothing leaves it to the last.
  const speaking = edge.semantic ? edge : last;
  const sourceChain = input.from.chainOf(source);
  const targetChain = input.to.chainOf(end);
  // In one view, a boundary is crossed when it holds one end and not the other. Across views
  // every boundary around either end is: the other end is not in that view at all.
  const crosses =
    input.from === input.to
      ? [...sourceChain.filter((id) => id !== end.id && !targetChain.includes(id)), ...targetChain.filter((id) => id !== source.id && !sourceChain.includes(id))]
      : [...sourceChain, ...targetChain];
  const kind = edge.kind ?? last.kind;
  const label = edge.label?.trim() || last.label?.trim();
  const condition = edge.condition?.trim() || last.condition?.trim();
  return {
    id: input.split ? `${edge.id}>${end.id}` : edge.id,
    room: input.from.path,
    from: source.id,
    to: end.id,
    edges: input.edges,
    via: input.via,
    split: input.split,
    ...(input.linked ? { linked: true as const } : {}),
    ...(input.from === input.to ? {} : { toRoom: input.to.path }),
    directed: edge.directed !== false && last.directed !== false,
    ...(speaking.semantic ? { semantic: speaking.semantic } : {}),
    stated: !!speaking.semantic && speaking.semanticsOrigin !== 'inferred',
    ...(kind ? { kind } : {}),
    async: !!(edge.async || last.async),
    ...(label ? { label } : {}),
    ...(condition ? { condition } : {}),
    crosses,
    evidence: last === edge ? (edge.evidence ?? []) : [...(edge.evidence ?? []), ...(last.evidence ?? [])],
  };
}

const roomCache = new WeakMap<readonly DraftNode[], RoomPart>();
const fileCache = new WeakMap<DraftDocument, ArchModel>();

export interface ModelOptions {
  /**
   * Read the design as it would be: proposed parts and relations included, each marked `proposed`.
   * Without it the model is what exists (`existingOf`), and nothing in it is proposed.
   */
  proposed?: boolean;
}

/**
 * The architecture `file` describes, across every room: what exists, or with `proposed` the design
 * with what is proposed in it. The same file object answers from memory, and a file that proposes
 * nothing gives the same model either way.
 */
export function modelOf(file: DraftDocument, options?: ModelOptions): ArchModel {
  if (!options?.proposed) {
    const existing = existingOf(file);
    if (existing !== file) return modelOf(existing, PROPOSED);
  }
  const known = fileCache.get(file);
  if (known) return known;

  const boundaries = new Map<string, Boundary>();
  const parts: RoomPart[] = [];
  for (const room of roomsOf(file)) {
    const part = readRoom(room.graph.nodes, room.graph.edges, room.path, effectiveLevel(file, room.path), room.owners[room.owners.length - 1]);
    for (const boundary of part.boundaries) boundaries.set(boundary.id, boundary);
    parts.push(part);
  }

  // Nearly every file draws each part once. Then a part is its shape, as each room read it, and
  // nothing below this line does anything it did not do before a part could be drawn again.
  const index = appearanceIndex(file);
  const folded = index.groups.size > 0 ? fold(file, parts, index) : undefined;
  const aliases = folded?.aliases ?? NO_ALIASES;
  const entities = folded?.entities ?? new Map<string, Entity>();
  if (!folded) for (const part of parts) for (const entity of part.entities) entities.set(entity.id, entity);

  // Every linked Junction in the file, by its group: where a connector that reaches one carries on.
  const groups = new Map<string, { part: RoomPart; node: DraftNode }[]>();
  for (const part of parts) {
    for (const node of part.nodes) {
      if (node.type !== 'ellipse' || !node.link) continue;
      const list = groups.get(node.link);
      if (list) list.push({ part, node });
      else groups.set(node.link, [{ part, node }]);
    }
  }

  // Carry each connector that reached a linked Junction on from the Junction's counterparts,
  // through any further Junctions, to the parts it reaches there.
  const carried = new Map<RoomPart, Relation[]>();
  const fanned = new Set<string>();
  const walked = new Set<string>();
  const tooWide: Unread[] = [];
  if (groups.size > 0) {
    for (const part of parts) {
      const byEdge = new Map<string, { tail: Tail; ends: { end: DraftNode; part: RoomPart; edges: string[]; via: string[]; last: DraftEdge }[] }>();
      for (const tail of part.tails) {
        const found = byEdge.get(tail.edge.id) ?? { tail, ends: [] };
        byEdge.set(tail.edge.id, found);
        const seen = new Set<string>(tail.via);
        const queue: { part: RoomPart; junction: DraftNode; edges: string[]; via: string[]; last: DraftEdge }[] = [];
        const jump = (from: DraftNode, edges: string[], via: string[], last: DraftEdge) => {
          for (const other of groups.get(from.link!) ?? []) {
            if (other.node.id === from.id || seen.has(other.node.id)) continue;
            seen.add(other.node.id);
            queue.push({ part: other.part, junction: other.node, edges, via: [...via, other.node.id], last });
          }
        };
        jump(tail.junction, tail.edges, tail.via, tail.last);
        while (queue.length > 0 && found.ends.length <= MAX_FAN_OUT) {
          const at = queue.shift()!;
          for (const next of at.part.leaving.get(at.junction.id) ?? []) {
            const end = at.part.byId.get(next.target);
            if (!end) continue;
            const edges = [...at.edges, next.id];
            if (end.type !== 'ellipse') {
              if (isEnd(end) && end.id !== tail.source.id && !found.ends.some((hit) => hit.end.id === end.id)) found.ends.push({ end, part: at.part, edges, via: at.via, last: next });
              continue;
            }
            if (seen.has(end.id)) continue;
            seen.add(end.id);
            const via = [...at.via, end.id];
            queue.push({ part: at.part, junction: end, edges, via, last: next });
            if (end.link) jump(end, edges, via, next);
          }
        }
      }
      for (const { tail, ends } of byEdge.values()) {
        if (ends.length === 0) continue;
        if (ends.length > MAX_FAN_OUT) {
          tooWide.push({ edge: tail.edge.id, room: part.path, reason: 'fan-out' });
          continue;
        }
        const here = part.relations.filter((relation) => relation.edges[0] === tail.edge.id);
        const fresh = ends.filter((hit) => !here.some((relation) => relation.to === hit.end.id));
        const split = here.length + fresh.length > 1;
        if (split) fanned.add(tail.edge.id);
        const list = carried.get(part) ?? [];
        carried.set(part, list);
        for (const hit of fresh) {
          for (const id of hit.edges) walked.add(id);
          list.push(relationOf({ from: part, to: hit.part, source: tail.source, end: hit.end, edge: tail.edge, last: hit.last, edges: hit.edges, via: hit.via, split, linked: true }));
        }
      }
    }
  }

  const relations: Relation[] = [];
  const unread: Unread[] = [...tooWide];
  const rooms: RoomInfo[] = [];
  for (const part of parts) {
    const drawn = [
      // A connector a link carried further fans out after all: its relations are named for their ends.
      ...part.relations.map((relation) => (fanned.has(relation.edges[0]!) && !relation.split ? { ...relation, id: `${relation.edges[0]}>${relation.to}`, split: true } : relation)),
      ...(carried.get(part) ?? []),
    ];
    // Half a relation that found its other half is read; one still waiting stays listed.
    for (const entry of part.unread) if (entry.reason !== 'continued' || !walked.has(entry.edge)) unread.push(entry);
    const own = folded ? betweenParts(drawn, aliases, unread) : drawn;
    relations.push(...own);
    rooms.push({
      path: part.path,
      ...(part.level ? { level: part.level } : {}),
      entities: folded ? [...new Set(part.entities.map((entity) => aliases.get(entity.id) ?? entity.id))] : part.entities.map((entity) => entity.id),
      boundaries: part.boundaries.map((boundary) => boundary.id),
      relations: own.map((relation) => relation.id),
    });
  }

  const model: ArchModel = { entities, boundaries, relations: markProposed(file, entities, relations), rooms, unread, aliases };
  fileCache.set(file, model);
  return model;
}

const PROPOSED: ModelOptions = { proposed: true };

/**
 * Marks what `file` proposes: a part every drawing of which is proposed, and a relation drawn with a
 * proposed connector on the way or a proposed part at an end. Nothing is marked in a file that
 * proposes nothing, which is every file `existingOf` returns.
 */
function markProposed(file: DraftDocument, entities: Map<string, Entity>, relations: Relation[]): Relation[] {
  const set = proposedIn(file);
  if (set.nodes.size === 0 && set.edges.size === 0) return relations;
  for (const [id, entity] of entities) {
    if (shapesOf(entity).every((shape) => set.nodes.has(shape))) entities.set(id, { ...entity, proposed: true });
  }
  return relations.map((relation) => {
    const proposed = relation.edges.some((edge) => set.edges.has(edge)) || entities.get(relation.from)?.proposed || entities.get(relation.to)?.proposed;
    return proposed ? { ...relation, proposed: true } : relation;
  });
}

/** What `model` reads as proposed: its parts and relations marked so. Empty for the reading of what exists. */
export function proposedOf(model: ArchModel): { parts: Entity[]; relations: Relation[] } {
  const parts: Entity[] = [];
  for (const entity of model.entities.values()) if (entity.proposed) parts.push(entity);
  return { parts, relations: model.relations.filter((relation) => relation.proposed) };
}

const NO_ALIASES: ReadonlyMap<string, string> = new Map();

/**
 * What a group of drawings is known by here: the id they share, which is what `logicalId` gives
 * each of them, with one exception.
 *
 * A group named by the id of a shape that is in the file and is not one of its drawings (its
 * founder was made a part of its own and the others still point at it: `appearanceIndex`'s
 * `strays`) cannot go by that id, or two different parts would share it. Until the editor's repair
 * renames it (`settleSame`), it goes by the id that repair gives it, asked of the same function
 * (`regroupedId`): what is said about the part before the repair is still about it afterwards.
 * `taken` is what this reading has already handed out, so no two such groups share one either.
 */
function keyFor(file: DraftDocument, same: string, members: readonly Appearance[], index: AppearanceIndex, taken: Set<string>): string {
  if (!index.strays.has(same)) return same;
  const id = regroupedId(
    file,
    members.map((member) => member.node),
    taken,
  );
  taken.add(id);
  return id;
}

/** Defined with the rest of what an entry is (`document/evidence.ts`), and read from here by the model's users. */
export { evidenceKey };

/**
 * Every part once: the drawings that share `same` folded into one part, and every other part as
 * its room read it. Parts keep the order their first drawing has in the file.
 *
 * What the part is (its name, type, kind, technology and how many run) is what the group says
 * (`readingOf`). Where it is, what is around it and how it is described are its stand-in's
 * (`standIn`), which never depends on the order of the file.
 */
function fold(file: DraftDocument, parts: readonly RoomPart[], index: AppearanceIndex): { entities: Map<string, Entity>; aliases: Map<string, string> } {
  const drawn = new Map<string, { entity: Entity; part: RoomPart }>();
  for (const part of parts) for (const entity of part.entities) drawn.set(entity.id, { entity, part });
  const taken = new Set<string>();

  const aliases = new Map<string, string>();
  const groups = new Map<string, { same: string; members: Appearance[] }>();
  for (const [same, all] of index.groups) {
    // `same` on anything but a part is a file edited by hand: a load drops it, and it is no part here.
    const members = all.filter((member) => drawn.has(member.node.id));
    if (members.length === 0) continue;
    const key = keyFor(file, same, all, index, taken);
    groups.set(key, { same, members: members.sort((a, b) => compareIds(a.node.id, b.node.id)) });
    for (const member of members) aliases.set(member.node.id, key);
  }

  const entities = new Map<string, Entity>();
  for (const part of parts) {
    for (const entity of part.entities) {
      const key = aliases.get(entity.id);
      if (key === undefined) entities.set(entity.id, entity);
      else if (!entities.has(key)) entities.set(key, sharedEntity(key, groups.get(key)!, drawn));
    }
  }
  return { entities, aliases };
}

function sharedEntity(key: string, group: { same: string; members: readonly Appearance[] }, drawn: ReadonlyMap<string, { entity: Entity; part: RoomPart }>): Entity {
  const { members } = group;
  const lead = standIn(members)!;
  const reading = readingOf(members)!;
  // The stand-in, saying what the group says: its own shared fields give way to the reading's.
  const said: DraftNode = { ...lead.node };
  for (const field of SHARED_FIELDS) {
    const value = reading.values[field];
    if (value === undefined) delete said[field];
    else (said as unknown as Record<string, unknown>)[field] = value;
  }
  const { id: shape, ...rest } = entityOf(said, drawn.get(lead.node.id)!.part);

  const evidence: SourceEvidence[] = [];
  const cited = new Set<string>();
  for (const member of members) {
    for (const entry of member.node.evidence ?? []) {
      const text = evidenceKey(entry);
      if (cited.has(text)) continue;
      cited.add(text);
      evidence.push(entry);
    }
  }
  return {
    id: key,
    same: group.same,
    shape,
    ...rest,
    hasInside: members.some((member) => drawn.get(member.node.id)!.entity.hasInside),
    evidence,
    appearances: members.map((member) => {
      const { entity } = drawn.get(member.node.id)!;
      return { id: entity.id, room: entity.room, ...(entity.owner ? { owner: entity.owner } : {}), boundaries: entity.boundaries, ...(entity.description ? { description: entity.description } : {}) };
    }),
    ...(reading.differs.length > 0 ? { differs: reading.differs } : {}),
  };
}

/**
 * A room's relations with each end named as the part it is a drawing of. Still one for each
 * connector drawn, in the same order under the same ids. One whose two ends are drawings of the
 * same part joins nothing to anything: it is left out and listed in `unread` as `self`, unless a
 * Junction divided it, where the branch that comes back is passed over as it is for a single shape.
 */
function betweenParts(relations: readonly Relation[], aliases: ReadonlyMap<string, string>, unread: Unread[]): Relation[] {
  const out: Relation[] = [];
  for (const relation of relations) {
    const from = aliases.get(relation.from);
    const to = aliases.get(relation.to);
    if (from === undefined && to === undefined) {
      out.push(relation);
      continue;
    }
    if ((from ?? relation.from) === (to ?? relation.to)) {
      if (!relation.split) unread.push({ edge: relation.edges[0]!, room: relation.room, reason: 'self' });
      continue;
    }
    out.push({
      ...relation,
      from: from ?? relation.from,
      to: to ?? relation.to,
      ...(from !== undefined && from !== relation.from ? { fromShape: relation.from } : {}),
      ...(to !== undefined && to !== relation.to ? { toShape: relation.to } : {}),
    });
  }
  return out;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function readRoom(nodes: readonly DraftNode[], edges: readonly DraftEdge[], path: DepthPath, level: ViewLevel | undefined, owner: DraftNode | undefined): RoomPart {
  const known = roomCache.get(nodes);
  if (known && known.edges === edges && known.level === level && known.owner === owner && samePath(known.path, path)) return known;

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const chains = new Map<string, string[]>();
  /** Boundaries around a shape, innermost first. A `parentId` ring ends where it repeats. */
  const chainOf = (node: DraftNode): string[] => {
    const cached = chains.get(node.id);
    if (cached) return cached;
    const chain: string[] = [];
    const seen = new Set<string>([node.id]);
    for (let at = node.parentId; at && !seen.has(at); at = byId.get(at)?.parentId) {
      seen.add(at);
      if (byId.get(at)?.type === 'group') chain.push(at);
    }
    chains.set(node.id, chain);
    return chain;
  };

  const entities: Entity[] = [];
  const boundaries: Boundary[] = [];
  const relations: Relation[] = [];
  const unread: Unread[] = [];
  const tails: Tail[] = [];
  const leaving = new Map<string, DraftEdge[]>();
  const part: RoomPart = { nodes, edges, level, owner, path, entities, boundaries, relations, unread, byId, leaving, chainOf, tails };
  for (const node of nodes) {
    if (node.type === 'group') {
      const parent = chainOf(node)[0];
      boundaries.push({ id: node.id, room: path, name: nameOf(node), preset: node.boundaryPreset ?? 'boundary', ...(node.failureDomain ? { failureDomain: node.failureDomain } : {}), ...(node.technology ? { technology: node.technology } : {}), ...(node.replicas ? { replicas: node.replicas } : {}), ...(parent ? { parent } : {}) });
      continue;
    }
    if (PART_TYPES.has(node.type)) entities.push(entityOf(node, part));
  }

  // What leaves each Junction, built once: a relation that reaches one carries on along these.
  const entering = new Set<string>();
  for (const edge of edges) {
    if (byId.get(edge.source)?.type === 'ellipse') {
      const list = leaving.get(edge.source);
      if (list) list.push(edge);
      else leaving.set(edge.source, [edge]);
    }
    if (byId.get(edge.target)?.type === 'ellipse') entering.add(edge.target);
  }

  for (const edge of edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    // Validation drops a connector with a missing end; one arriving here some other way says nothing.
    if (!source || !target) continue;
    if (source.type === 'ellipse') {
      // Read from the connector that enters the Junction. One nothing enters has no beginning
      // here; a linked one may be given it by its counterpart (`modelOf`).
      if (!entering.has(source.id)) unread.push({ edge: edge.id, room: path, reason: source.link ? 'continued' : 'dangling-junction' });
      continue;
    }
    if (!isEnd(source)) {
      unread.push({ edge: edge.id, room: path, reason: 'annotation' });
      continue;
    }

    // Walk on through any Junctions to every part the connector reaches.
    const reached: { end: DraftNode; edges: string[]; via: string[]; last: DraftEdge }[] = [];
    const visited = new Set<string>();
    const pending: { at: DraftNode; edges: string[]; via: string[]; last: DraftEdge }[] = [{ at: target, edges: [edge.id], via: [], last: edge }];
    let dangling = false;
    let continued = false;
    let annotation = false;
    while (pending.length > 0 && reached.length <= MAX_FAN_OUT) {
      const step = pending.shift()!;
      if (step.at.type !== 'ellipse') {
        if (isEnd(step.at)) reached.push({ end: step.at, edges: step.edges, via: step.via, last: step.last });
        else annotation = true;
        continue;
      }
      if (visited.has(step.at.id)) continue;
      visited.add(step.at.id);
      const via = [...step.via, step.at.id];
      if (step.at.link) {
        continued = true;
        tails.push({ edge, source, edges: step.edges, via, last: step.last, junction: step.at });
      }
      const onward = leaving.get(step.at.id) ?? [];
      if (onward.length === 0 && !step.at.link) dangling = true;
      for (const next of onward) {
        const end = byId.get(next.target);
        if (end) pending.push({ at: end, edges: [...step.edges, next.id], via, last: next });
      }
    }

    if (reached.length > MAX_FAN_OUT) {
      unread.push({ edge: edge.id, room: path, reason: 'fan-out' });
      continue;
    }
    if (reached.length === 0) {
      unread.push({ edge: edge.id, room: path, reason: dangling ? 'dangling-junction' : continued ? 'continued' : annotation ? 'annotation' : 'dangling-junction' });
      continue;
    }

    const split = reached.length > 1;
    for (const hit of reached) {
      if (hit.end.id === source.id) {
        if (!split) unread.push({ edge: edge.id, room: path, reason: 'self' });
        continue;
      }
      relations.push(relationOf({ from: part, to: part, source, end: hit.end, edge, last: hit.last, edges: hit.edges, via: hit.via, split, linked: false }));
    }
  }

  roomCache.set(nodes, part);
  return part;
}

/** A part as the shape `node` draws it in `part`'s room. */
function entityOf(node: DraftNode, part: Pick<RoomPart, 'path' | 'owner' | 'level' | 'byId' | 'chainOf'>): Entity {
  const { owner, level } = part;
  const systemBoundary = systemBoundaryOf(node, part.byId);
  const c4 = classify(node, { level, ...(owner ? { insideOwner: owner } : {}), ...(systemBoundary ? { systemBoundary } : {}) });
  const product = node.technology ? productOf(node.technology) : null;
  const kind = node.serviceKind ?? node.databaseKind ?? node.queueKind ?? node.actorKind ?? node.componentKind ?? node.artifactKind;
  return {
    id: node.id,
    room: part.path,
    ...(owner ? { owner: owner.id } : {}),
    name: nameOf(node),
    type: node.type,
    ...(kind ? { kind } : {}),
    category: categoryOf(node),
    ...(c4 ? { c4 } : {}),
    ...(node.technology ? { technology: node.technology } : {}),
    ...(product ? { product } : {}),
    ...(node.description ? { description: node.description } : {}),
    ...(node.replicas && node.replicas > 1 ? { replicas: node.replicas } : {}),
    ...(node.standsAs ? { standsAs: node.standsAs } : {}),
    ...(node.standsWith ? { standsWith: node.standsWith } : {}),
    ...(node.standsWith && node.succession ? { succession: node.succession } : {}),
    ...(node.standsWith && node.succession === 'candidate' && node.successionOrder ? { successionOrder: node.successionOrder } : {}),
    boundaries: part.chainOf(node),
    hasInside: (node.inside?.nodes.length ?? 0) > 0,
    evidence: node.evidence ?? [],
  };
}

function nameOf(node: DraftNode): string {
  return node.text?.split('\n')[0]?.trim() ?? '';
}

/** What to call a part in a sentence: its name, or what it is when it has none. */
export function labelOf(entity: Entity | Boundary): string {
  if (entity.name) return entity.name;
  return 'preset' in entity ? `an unnamed ${entity.preset === 'boundary' ? 'boundary' : `${entity.preset} boundary`}` : `an unnamed ${entity.type}`;
}

/**
 * The owners above a part, nearest first: the shapes whose insides it is drawn in. For a part drawn
 * more than once, those above its stand-in; `id` may be any of its drawings.
 */
export function ownersOf(model: ArchModel, id: string): string[] {
  const room = partOf(model, id)?.room ?? model.boundaries.get(id)?.room ?? [];
  return [...room].reverse();
}

/**
 * The part `id` names: the id of any shape that draws it, or what the part is known by
 * (`Entity.id`). A shape's id is tried first. The two only differ for a part drawn more than once,
 * and after the drawing it was founded from is deleted what the part is known by is no shape's id.
 */
export function partOf(model: ArchModel, id: string): Entity | undefined {
  return model.entities.get(model.aliases.get(id) ?? id);
}

/** Every drawing of a part: one for a part drawn once, which is its own shape. */
export function drawingsOf(entity: Entity): readonly Drawing[] {
  return entity.appearances ?? [{ id: entity.id, room: entity.room, ...(entity.owner ? { owner: entity.owner } : {}), boundaries: entity.boundaries, ...(entity.description ? { description: entity.description } : {}) }];
}

/** The ids of the shapes that draw a part, lowest first. */
export function shapesOf(entity: Entity): string[] {
  return entity.appearances ? entity.appearances.map((drawing) => drawing.id) : [entity.id];
}

/** The one shape to point at for a part: its own, or its stand-in when it is drawn more than once. */
export function shapeOf(entity: Entity): string {
  return entity.shape ?? entity.id;
}
