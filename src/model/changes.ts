/**
 * What changed in the architecture between two versions of a diagram, as statements about parts
 * and relations: a service was added, a call became asynchronous, a data store gained a user, a
 * relation now crosses a boundary.
 *
 * The history diff (`evolution/diff.ts`) says which elements and fields changed, including every
 * move and restyle. This reads the two architecture models instead, so a diagram rearranged from
 * top to bottom with nothing else touched says nothing here, and a single retyped connector says
 * exactly what it now means.
 *
 * Parts are matched by id. A part with no id match is matched by what it is, what it is called and
 * where it sits, when that is unambiguous on both sides: a diagram an agent drew again from
 * scratch has new ids throughout, and reading that as "everything removed, everything added"
 * would bury the one real change in it.
 *
 * A part drawn in more than one view is one part, known by an id that is the same before and after
 * it is first drawn again (`Entity.id`). So drawing it again is said as that, never as a part
 * added; deleting one of its drawings as that, never as a part removed; and a connector drawn
 * between two parts that were already connected, in a view where they were not, as the relation
 * drawn again, never as a new dependency. None of this says two connectors are one interaction:
 * only that the two parts were, or still are, connected.
 */

import type { DraftDocument } from '../document/types';
import { drawingsOf, labelOf, modelOf, partOf, shapeOf, shapesOf, type ArchModel, type Boundary, type Drawing, type Entity, type ModelOptions, type Relation } from './model';

export type ArchChangeKind =
  | 'part-added'
  | 'part-removed'
  | 'part-renamed'
  | 'part-retyped'
  | 'technology-changed'
  | 'part-moved'
  /** A part is drawn in a view it was not drawn in before. The part is not new. */
  | 'part-drawn-again'
  /** One drawing of a part is gone and the part is still drawn elsewhere. */
  | 'drawing-removed'
  /** One part is now two or more: some of its drawings no longer follow the others. Nothing was added. */
  | 'part-separated'
  | 'boundary-added'
  | 'boundary-removed'
  | 'boundary-retyped'
  | 'relation-added'
  | 'relation-removed'
  | 'relation-changed'
  /** A connector between two parts that were already connected that way, in a view where they were not. */
  | 'relation-drawn-again'
  /** A connector is gone from one view and the two parts are still connected that way in another. */
  | 'relation-drawing-removed'
  | 'crossing-added'
  | 'crossing-removed'
  /** A part that is still drawn and every drawing of which is now proposed. Nothing was removed. */
  | 'part-now-proposed'
  /** A part that was drawn only as proposed and now has a drawing as existing. Nothing was added. */
  | 'part-now-existing'
  /** A relation still drawn, now proposed: its connector was marked. */
  | 'relation-now-proposed'
  /** A relation that was proposed and is now drawn as existing. */
  | 'relation-now-existing';

export interface ArchChange {
  kind: ArchChangeKind;
  /**
   * Shape and connector ids in the later version (the earlier one for a removal), the one it is
   * about first. A part drawn in more than one view is named by the drawing the change is about,
   * or by the one that stands for it.
   */
  subjects: string[];
  /** One sentence, in the diagram's own names. */
  text: string;
}

const STORES = new Set<string>(['database', 'cache', 'fileSystem', 'objectStorage', 'searchIndex', 'queue', 'topic', 'stream', 'deadLetter']);

function quoted(part: Entity | Boundary | undefined, fallback: string): string {
  if (!part) return fallback;
  return part.name ? `"${part.name.length > 60 ? `${part.name.slice(0, 59)}…` : part.name}"` : labelOf(part);
}

function kindWord(entity: Entity): string {
  if (entity.kind && entity.kind !== 'generic') return entity.kind;
  return entity.category === 'generic' ? entity.type : entity.category;
}

/** What a part is, what it is called and where it sits: how two parts with different ids are told to be one. */
function signature(model: ArchModel, entity: Entity): string {
  const owners = entity.room.map((id) => partOf(model, id)?.name.toLowerCase() ?? '?').join('/');
  return [entity.type, entity.name.trim().toLowerCase(), owners].join('\u0000');
}

/** The part the shape `shape` draws in `model`, when the file has that shape. */
function drawnAs(model: ArchModel, shape: string): Entity | undefined {
  const part = partOf(model, shape);
  return part && shapesOf(part).includes(shape) ? part : undefined;
}

/** The one part of `model` that draws every one of `shapes`, when there is exactly one. */
function allDrawnAs(model: ArchModel, shapes: readonly string[]): Entity | undefined {
  let one: Entity | undefined;
  for (const shape of shapes) {
    const part = drawnAs(model, shape);
    if (!part || (one && part !== one)) return undefined;
    one = part;
  }
  return one;
}

interface Matched {
  /** Earlier id → later id for every part and boundary present in both. */
  forward: Map<string, string>;
  /** Later part → the earlier part its drawings were drawings of, for one split off from it. */
  separated: Map<string, string>;
  /** Earlier part → the later part its drawings became drawings of. */
  joined: Map<string, string>;
}

function matchParts(before: ArchModel, after: ArchModel): Matched {
  const map = new Map<string, string>();
  const separated = new Map<string, string>();
  const joined = new Map<string, string>();
  for (const id of before.entities.keys()) if (after.entities.has(id)) map.set(id, id);
  for (const id of before.boundaries.keys()) if (after.boundaries.has(id)) map.set(id, id);

  const taken = new Set(map.values());
  // Shapes keep their ids when drawings are grouped, separated or regrouped, so where a part's id
  // is new its shapes say what it was. Only a file that draws something again can need this.
  if (before.aliases.size > 0 || after.aliases.size > 0) {
    for (const entity of after.entities.values()) {
      if (taken.has(entity.id)) continue;
      const was = allDrawnAs(before, shapesOf(entity));
      if (!was) continue;
      if (map.has(was.id)) separated.set(entity.id, was.id);
      else {
        // Every drawing it has was that part's, and that part's id is gone: the same part, renamed.
        map.set(was.id, entity.id);
        taken.add(entity.id);
      }
    }
    for (const entity of before.entities.values()) {
      if (map.has(entity.id)) continue;
      const now = allDrawnAs(after, shapesOf(entity));
      if (now) joined.set(entity.id, now.id);
    }
  }

  const bucket = (model: ArchModel, skip: (id: string) => boolean) => {
    const groups = new Map<string, string[]>();
    for (const entity of model.entities.values()) {
      if (skip(entity.id) || !entity.name.trim()) continue;
      const key = signature(model, entity);
      const list = groups.get(key);
      if (list) list.push(entity.id);
      else groups.set(key, [entity.id]);
    }
    return groups;
  };
  const left = bucket(before, (id) => map.has(id) || joined.has(id));
  const right = bucket(after, (id) => taken.has(id) || separated.has(id));
  for (const [key, ids] of left) {
    const others = right.get(key);
    if (ids.length === 1 && others?.length === 1) map.set(ids[0]!, others[0]!);
  }

  const unnamedBoundary = (boundary: Boundary) => `${boundary.preset}\u0000${boundary.name.trim().toLowerCase()}\u0000${boundary.room.length}`;
  const leftBoundaries = new Map<string, string[]>();
  const rightBoundaries = new Map<string, string[]>();
  for (const boundary of before.boundaries.values()) if (!map.has(boundary.id) && boundary.name.trim()) push(leftBoundaries, unnamedBoundary(boundary), boundary.id);
  for (const boundary of after.boundaries.values()) if (!taken.has(boundary.id) && boundary.name.trim()) push(rightBoundaries, unnamedBoundary(boundary), boundary.id);
  for (const [key, ids] of leftBoundaries) {
    const others = rightBoundaries.get(key);
    if (ids.length === 1 && others?.length === 1) map.set(ids[0]!, others[0]!);
  }
  return { forward: map, separated, joined };
}

function push(groups: Map<string, string[]>, key: string, id: string): void {
  const list = groups.get(key);
  if (list) list.push(id);
  else groups.set(key, [id]);
}

function meaning(relation: Relation): string {
  const way = relation.async || relation.kind === 'async' || relation.kind === 'event' ? 'asynchronous' : relation.kind && relation.kind !== 'sync' ? relation.kind : 'synchronous';
  return `${relation.semantic ?? 'unspecified'}|${way}|${relation.directed ? 'directed' : 'plain'}`;
}

function isAsync(relation: Relation): boolean {
  return relation.async || relation.kind === 'async' || relation.kind === 'event';
}

/**
 * Which earlier relation each later one is, for the relations between one pair of parts: first
 * the ones drawn in the same view, in order, then whatever is left, in order. With every relation
 * of the pair in one view, as they all are unless a part is drawn in several, that is pairing them
 * in order. `was[i]` is the earlier relation of `list[i]`, and `gone` the earlier ones left over.
 */
function pairUp(list: readonly Relation[], earlier: readonly Relation[], roomNow: (relation: Relation) => string, roomWas: (relation: Relation) => string): { was: (Relation | undefined)[]; gone: Relation[] } {
  const was: (Relation | undefined)[] = list.map(() => undefined);
  const used = earlier.map(() => false);
  list.forEach((relation, index) => {
    const at = earlier.findIndex((candidate, position) => !used[position] && roomWas(candidate) === roomNow(relation));
    if (at < 0) return;
    used[at] = true;
    was[index] = earlier[at];
  });
  list.forEach((_relation, index) => {
    if (was[index]) return;
    const at = used.indexOf(false);
    if (at < 0) return;
    used[at] = true;
    was[index] = earlier[at];
  });
  return { was, gone: earlier.filter((_relation, position) => !used[position]) };
}

/**
 * The two versions read with what is proposed (`modelOf(file, { proposed: true })`), for a
 * comparison of what exists. A part or relation that leaves what exists only because it is now
 * drawn as proposed is still drawn: these say so, so it is told as a change of standing, never as
 * taken out of the drawing (and the other way, never as added).
 */
export interface WholeReadings {
  before: ArchModel;
  after: ArchModel;
}

/** Whether a relation of `model` is drawn with any of `edges`, and is proposed there. */
function proposedWith(model: ArchModel, edges: readonly string[]): boolean {
  return model.relations.some((relation) => relation.proposed && relation.edges.some((edge) => edges.includes(edge)));
}

/** Whether any of `entity`'s shapes draws a part of `model` that is proposed there. */
function proposedAs(model: ArchModel, entity: Entity): boolean {
  return shapesOf(entity).some((shape) => drawnAs(model, shape)?.proposed === true);
}

/**
 * What changed in the architecture from file `before` to file `after`: what exists, unless
 * `options.proposed` asks for the design with what is proposed, with a part or relation whose
 * standing alone changed said as that. The one way the command line compares two diagrams.
 */
export function architectureChangesOf(before: DraftDocument, after: DraftDocument, options?: ModelOptions): ArchChange[] {
  if (options?.proposed) return architectureChanges(modelOf(before, options), modelOf(after, options));
  return architectureChanges(modelOf(before), modelOf(after), { before: modelOf(before, { proposed: true }), after: modelOf(after, { proposed: true }) });
}

/**
 * The architecture's changes from `before` to `after`: parts first, then boundaries, then relations.
 * `whole` is the two read with what is proposed, when `before` and `after` are what exists.
 */
export function architectureChanges(before: ArchModel, after: ArchModel, whole?: WholeReadings): ArchChange[] {
  const out: ArchChange[] = [];
  const { forward, separated, joined } = matchParts(before, after);
  const backward = new Map([...forward].map(([was, now]) => [now, was]));
  // Asked for a part by what it is known by, a boundary, or the shape that owns a view.
  const nameAfter = (id: string) => quoted(partOf(after, id) ?? after.boundaries.get(id), id);
  const nameBefore = (id: string) => quoted(partOf(before, id) ?? before.boundaries.get(id), id);
  const whereAfter = (room: readonly string[]) => (room.length ? `inside ${nameAfter(room[room.length - 1]!)}` : 'in the top view');
  const whereBefore = (room: readonly string[]) => (room.length ? `inside ${nameBefore(room[room.length - 1]!)}` : 'in the top view');
  const views = (n: number) => `${n} ${n === 1 ? 'view' : 'views'}`;
  /** The shape to go to for a part or boundary of the later version. */
  const pointAt = (id: string) => {
    const part = after.entities.get(id);
    return part ? shapeOf(part) : id;
  };

  /** One drawing against the same drawing earlier: a move to another view, or into or out of a boundary. */
  const moved = (entity: Entity, earlier: Pick<Drawing, 'room' | 'boundaries'>, drawing: Pick<Drawing, 'room' | 'boundaries'>, shape: string, several: boolean) => {
    const boundariesWere = earlier.boundaries.map((id) => forward.get(id) ?? id);
    const left = boundariesWere.filter((id) => !drawing.boundaries.includes(id));
    const entered = drawing.boundaries.filter((id) => !boundariesWere.includes(id));
    const roomWas = earlier.room.map((id) => forward.get(id) ?? id).join('/');
    const what = `${several ? 'A drawing of ' : ''}${nameAfter(entity.id)}`;
    if (roomWas !== drawing.room.join('/')) {
      out.push({ kind: 'part-moved', subjects: [shape], text: `${what} moved ${drawing.room.length ? `inside ${nameAfter(drawing.room[drawing.room.length - 1]!)}` : 'to the top view'}.` });
    } else if (left.length || entered.length) {
      const parts = [entered.length ? `into ${entered.map(nameAfter).join(', ')}` : '', left.length ? `out of ${left.map((id) => (after.boundaries.has(id) ? nameAfter(id) : nameBefore(backward.get(id) ?? id))).join(', ')}` : ''].filter(Boolean);
      out.push({ kind: 'part-moved', subjects: [shape, ...entered, ...left], text: `${what} moved ${parts.join(' and ')}${several ? `, ${whereAfter(drawing.room)}` : ''}.` });
    }
  };

  /**
   * One part that is now several. Which piece kept the id the part was known by is an accident of
   * which drawing it was founded from, so the sentence takes no side: it names every piece by where
   * it is drawn, the smaller first, and says the same whichever of them somebody set apart.
   */
  const separation = (from: string): ArchChange => {
    const were = new Set(shapesOf(before.entities.get(from)!));
    const kept = after.entities.get(forward.get(from)!);
    const pieces: { shape: string; drawings: readonly Drawing[] }[] = [];
    // What stayed under the id, by the drawings it already had: one drawn since is said as drawn again.
    const staying = kept ? drawingsOf(kept).filter((drawing) => were.has(drawing.id)) : [];
    if (kept && staying.length > 0) pieces.push({ shape: staying.some((drawing) => drawing.id === shapeOf(kept)) ? shapeOf(kept) : staying[0]!.id, drawings: staying });
    for (const [id, origin] of separated) {
      const piece = origin === from ? after.entities.get(id) : undefined;
      if (piece) pieces.push({ shape: shapeOf(piece), drawings: drawingsOf(piece) });
    }
    pieces.sort((a, b) => a.drawings.length - b.drawings.length || (a.drawings[0]!.id < b.drawings[0]!.id ? -1 : 1));
    const and = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0]!);
    const said = pieces.map((piece) => `the ${piece.drawings.length === 1 ? 'drawing' : 'drawings'} ${and([...new Set(piece.drawings.map((drawing) => whereAfter(drawing.room)))])}`);
    const subjects = pieces.map((piece) => piece.shape);
    if (said.length < 2) {
      // Nothing it was drawn as is left under the old id: there is only the piece to speak of.
      const one = pieces[0]?.drawings.length === 1;
      return { kind: 'part-separated', subjects, text: `${said[0]![0]!.toUpperCase()}${said[0]!.slice(1)} ${one ? 'is' : 'are'} no longer ${one ? 'a drawing' : 'drawings'} of ${nameBefore(from)}, and ${one ? 'is a part of its' : 'are a part of their'} own.` };
    }
    const count = ['two', 'three', 'four', 'five'][said.length - 2] ?? String(said.length);
    const list = said.length === 2 ? `${said[0]}, and ${said[1]}` : `${said.slice(0, -1).join('; ')}; and ${said[said.length - 1]}`;
    return { kind: 'part-separated', subjects, text: `${nameBefore(from)} is now ${count} parts: ${list}.` };
  };
  const split = new Set<string>();
  /** A part still drawn, whose standing alone changed. */
  const nowDrawnAs = (entity: Entity, proposed: boolean, name = nameAfter(entity.id)): ArchChange => ({
    kind: proposed ? 'part-now-proposed' : 'part-now-existing',
    subjects: [shapeOf(entity)],
    text: `${capital(kindWord(entity))} ${name} is now drawn as ${proposed ? 'proposed' : 'existing'}.`,
  });
  const relationNowDrawnAs = (subjects: string[], from: string, to: string, proposed: boolean): ArchChange => ({
    kind: proposed ? 'relation-now-proposed' : 'relation-now-existing',
    subjects,
    text: `The relation from ${nameAfter(from)} to ${nameAfter(to)} is now drawn as ${proposed ? 'proposed' : 'existing'}.`,
  });

  for (const entity of after.entities.values()) {
    const wasId = backward.get(entity.id);
    const was = wasId ? before.entities.get(wasId) : undefined;
    if (!was) {
      const from = separated.get(entity.id);
      if (from !== undefined) {
        // Said once for the part that was split, when the first of its pieces comes up.
        if (!split.has(from)) {
          split.add(from);
          out.push(separation(from));
        }
        continue;
      }
      if (whole && proposedAs(whole.before, entity)) out.push(nowDrawnAs(entity, false));
      else out.push({ kind: 'part-added', subjects: [shapeOf(entity)], text: `Added ${kindWord(entity)} ${nameAfter(entity.id)}${entity.technology ? ` (${entity.technology})` : ''}.` });
      continue;
    }
    // Read with what is proposed, a part can be there both times and only its standing change.
    if (Boolean(was.proposed) !== Boolean(entity.proposed)) out.push(nowDrawnAs(entity, entity.proposed === true));
    if (was.name !== entity.name) out.push({ kind: 'part-renamed', subjects: [shapeOf(entity)], text: `${nameBefore(was.id)} is now called ${nameAfter(entity.id)}.` });
    if (was.type !== entity.type || kindWord(was) !== kindWord(entity)) out.push({ kind: 'part-retyped', subjects: [shapeOf(entity)], text: `${nameAfter(entity.id)} changed from ${kindWord(was)} to ${kindWord(entity)}.` });
    if ((was.technology ?? '') !== (entity.technology ?? '')) {
      out.push({ kind: 'technology-changed', subjects: [shapeOf(entity)], text: `${nameAfter(entity.id)}: technology ${was.technology ? `changed from ${was.technology} to ${entity.technology ?? 'none'}` : `set to ${entity.technology}`}.` });
    }
    if (was.id !== entity.id) {
      // Matched by what it is and where it sits: its shapes are not the earlier ones, so there are
      // no drawings to tell apart, only where the part is.
      moved(entity, was, entity, shapeOf(entity), false);
      continue;
    }
    // The same part, drawing by drawing: shapes keep their ids, so each is held against itself.
    const drawings = drawingsOf(entity);
    const earlier = new Map(drawingsOf(was).map((drawing) => [drawing.id, drawing]));
    for (const drawing of drawings) {
      const same = earlier.get(drawing.id);
      if (same) {
        moved(entity, same, drawing, drawing.id, drawings.length > 1);
        continue;
      }
      // A shape that was a part of its own and now draws this one was not added either.
      const absorbed = drawnAs(before, drawing.id);
      out.push({
        kind: 'part-drawn-again',
        subjects: [...new Set([shapeOf(entity), drawing.id])],
        text: absorbed ? `${nameBefore(absorbed.id)} ${whereAfter(drawing.room)} is now a drawing of ${nameAfter(entity.id)}.` : `${nameAfter(entity.id)} is now also drawn ${whereAfter(drawing.room)}.`,
      });
    }
    for (const drawing of earlier.values()) {
      // Still in the file as a drawing of another part: that part's separation says so.
      if (drawings.some((kept) => kept.id === drawing.id) || drawnAs(after, drawing.id)) continue;
      out.push({ kind: 'drawing-removed', subjects: [shapeOf(entity)], text: `${nameAfter(entity.id)} is no longer drawn ${whereBefore(drawing.room)}; it is still drawn in ${views(new Set(drawings.map((kept) => kept.room.join('/'))).size)}.` });
    }
  }
  for (const entity of before.entities.values()) {
    // One whose drawings all became drawings of another part is said there, as drawn again.
    if (forward.has(entity.id) || joined.has(entity.id)) continue;
    if (whole && proposedAs(whole.after, entity)) {
      out.push({ ...nowDrawnAs(entity, true, nameBefore(entity.id)), subjects: [shapeOf(entity)] });
      continue;
    }
    out.push({ kind: 'part-removed', subjects: [shapeOf(entity)], text: `${capital(kindWord(entity))} ${nameBefore(entity.id)} is no longer in the drawing.` });
  }

  for (const boundary of after.boundaries.values()) {
    const wasId = backward.get(boundary.id);
    const was = wasId ? before.boundaries.get(wasId) : undefined;
    if (!was) out.push({ kind: 'boundary-added', subjects: [boundary.id], text: `Added ${boundary.preset === 'boundary' ? 'boundary' : `${boundary.preset} boundary`} ${nameAfter(boundary.id)}.` });
    else if (was.preset !== boundary.preset) out.push({ kind: 'boundary-retyped', subjects: [boundary.id], text: `${nameAfter(boundary.id)} changed from a ${was.preset} boundary to a ${boundary.preset} boundary.` });
  }
  for (const boundary of before.boundaries.values()) {
    if (!forward.has(boundary.id)) out.push({ kind: 'boundary-removed', subjects: [boundary.id], text: `Boundary ${nameBefore(boundary.id)} is no longer in the drawing.` });
  }

  // Relations are told apart by their two ends, in the later version's ids. Several between the
  // same two parts are paired view by view, in order.
  const drawnAgain = before.aliases.size > 0 || after.aliases.size > 0;
  /** What an end of an earlier relation is in the later version. The shape it was drawn at says
   *  so where that shape is still there: it may draw another part now. */
  const later = (relation: Relation, end: 'from' | 'to'): string | undefined => {
    const id = relation[end];
    if (drawnAgain) {
      const now = drawnAs(after, (end === 'from' ? relation.fromShape : relation.toShape) ?? id);
      if (now) return now.id;
    }
    return forward.get(id) ?? joined.get(id);
  };
  const group = (relations: readonly Relation[], id: (relation: Relation, end: 'from' | 'to') => string | undefined) => {
    const groups = new Map<string, Relation[]>();
    for (const relation of relations) {
      const from = id(relation, 'from');
      const to = id(relation, 'to');
      if (!from || !to) continue;
      const list = groups.get(`${from}\u0000${to}`);
      if (list) list.push(relation);
      else groups.set(`${from}\u0000${to}`, [relation]);
    }
    return groups;
  };
  const were = group(before.relations, later);
  const now = group(after.relations, (relation, end) => relation[end]);
  const usersBefore = new Map<string, Set<string>>();
  for (const relation of before.relations) {
    const to = later(relation, 'to');
    const from = later(relation, 'from');
    if (to && from) usersBefore.set(to, (usersBefore.get(to) ?? new Set()).add(from));
  }
  const roomNow = (relation: Relation) => relation.room.join('/');
  const roomWas = (relation: Relation) => relation.room.map((id) => forward.get(id) ?? id).join('/');
  const several = (model: ArchModel, id: string) => model.entities.get(id)?.same !== undefined;
  const ends = (relation: Relation) => [relation.fromShape ?? pointAt(relation.from), relation.toShape ?? pointAt(relation.to)];
  /** A part of the later version that is proposed now and was not. */
  const wentProposed = (id: string) => after.entities.get(id)?.proposed === true && before.entities.get(backward.get(id) ?? id)?.proposed !== true;
  const paired = new Map<string, ReturnType<typeof pairUp>>();
  for (const [key, list] of now) paired.set(key, pairUp(list, were.get(key) ?? [], roomNow, roomWas));

  for (const [key, list] of now) {
    const earlier = were.get(key) ?? [];
    const pairs = paired.get(key)!;
    list.forEach((relation, index) => {
      const was = pairs.was[index];
      const [from, to] = [relation.from, relation.to];
      if (!was) {
        // The two were already connected this way, and not in this view: the same dependency drawn
        // where one of them is drawn again. Whether it is the same interaction the drawing can't say.
        if (earlier.length > 0 && (several(after, from) || several(after, to)) && !earlier.some((other) => roomWas(other) === roomNow(relation))) {
          out.push({ kind: 'relation-drawn-again', subjects: [...ends(relation), ...relation.edges], text: `${nameAfter(from)} and ${nameAfter(to)} were already connected; the relation is now also drawn ${whereAfter(relation.room)}${relation.semantic ? ` (${relation.semantic}${isAsync(relation) ? ', asynchronous' : ''})` : ''}.` });
          if (relation.crosses.length) out.push({ kind: 'crossing-added', subjects: [...ends(relation), ...relation.crosses], text: `The relation from ${nameAfter(from)} to ${nameAfter(to)}, as drawn ${whereAfter(relation.room)}, crosses ${relation.crosses.map(nameAfter).join(', ')}.` });
          return;
        }
        if (whole && proposedWith(whole.before, relation.edges)) {
          out.push(relationNowDrawnAs([...ends(relation), ...relation.edges], from, to, false));
          return;
        }
        const target = after.entities.get(to);
        const others = usersBefore.get(to);
        const shared = target && STORES.has(target.category) && backward.has(to) && others && others.size > 0 && !others.has(from) ? ` ${nameAfter(to)} now has ${others.size + 1} users.` : '';
        out.push({ kind: 'relation-added', subjects: [...ends(relation), ...relation.edges], text: `${nameAfter(from)} now ${relation.directed ? 'has a relation to' : 'is related to'} ${nameAfter(to)}${relation.semantic ? ` (${relation.semantic}${isAsync(relation) ? ', asynchronous' : ''})` : ''}.${shared}` });
        if (relation.crosses.length) out.push({ kind: 'crossing-added', subjects: [...ends(relation), ...relation.crosses], text: `The new relation from ${nameAfter(from)} to ${nameAfter(to)} crosses ${relation.crosses.map(nameAfter).join(', ')}.` });
        return;
      }
      // Read with what is proposed: a relation whose standing changed. One that went proposed with
      // an end is said by the part, as a relation goes unsaid with a part that is taken out.
      if (Boolean(was.proposed) !== Boolean(relation.proposed) && !(relation.proposed && (wentProposed(from) || wentProposed(to)))) {
        out.push(relationNowDrawnAs([...ends(relation), ...relation.edges], from, to, relation.proposed === true));
      }
      if (meaning(was) !== meaning(relation)) {
        const said: string[] = [];
        if ((was.semantic ?? '') !== (relation.semantic ?? '')) said.push(`changed from ${was.semantic ?? 'unspecified'} to ${relation.semantic ?? 'unspecified'}`);
        if (isAsync(was) !== isAsync(relation)) said.push(isAsync(relation) ? 'became asynchronous' : 'became synchronous');
        if (was.directed !== relation.directed) said.push(relation.directed ? 'gained a direction' : 'lost its direction');
        if (said.length === 0) said.push(`is now ${relation.kind ?? 'a plain connector'}`);
        out.push({ kind: 'relation-changed', subjects: [...ends(relation), ...relation.edges], text: `The relation from ${nameAfter(from)} to ${nameAfter(to)} ${said.join(' and ')}.` });
      }
      const crossedWere = was.crosses.map((id) => forward.get(id) ?? id);
      const gained = relation.crosses.filter((id) => !crossedWere.includes(id));
      const lost = crossedWere.filter((id) => !relation.crosses.includes(id));
      if (gained.length) out.push({ kind: 'crossing-added', subjects: [...ends(relation), ...gained], text: `The relation from ${nameAfter(from)} to ${nameAfter(to)} now crosses ${gained.map(nameAfter).join(', ')}.` });
      if (lost.length) out.push({ kind: 'crossing-removed', subjects: ends(relation), text: `The relation from ${nameAfter(from)} to ${nameAfter(to)} no longer crosses ${lost.length === 1 ? 'a boundary it did' : `${lost.length} boundaries it did`}.` });
    });
  }
  for (const [key, list] of were) {
    const kept = now.get(key) ?? [];
    const gone = paired.get(key)?.gone ?? list;
    gone.forEach((relation) => {
      const from = later(relation, 'from')!;
      const to = later(relation, 'to')!;
      // Still connected this way in another view, and no longer in this one: a drawing of the
      // dependency went, usually with a drawing of one of its ends. The dependency did not.
      if (kept.length > 0 && (several(before, relation.from) || several(before, relation.to)) && !kept.some((other) => roomNow(other) === roomWas(relation))) {
        out.push({ kind: 'relation-drawing-removed', subjects: [pointAt(from), pointAt(to)], text: `The relation from ${nameAfter(from)} to ${nameAfter(to)} is no longer drawn ${whereBefore(relation.room)}; the two are still connected in ${views(new Set(kept.map(roomNow)).size)}.` });
        return;
      }
      if (whole && proposedWith(whole.after, relation.edges)) {
        out.push(relationNowDrawnAs([pointAt(from), pointAt(to), ...relation.edges.filter((edge) => whole.after.relations.some((now) => now.edges.includes(edge)))], from, to, true));
        return;
      }
      out.push({ kind: 'relation-removed', subjects: [pointAt(from), pointAt(to)], text: `${nameAfter(from)} no longer has a relation to ${nameAfter(to)}${relation.semantic ? ` (${relation.semantic})` : ''}.` });
    });
  }
  // A relation that went with a removed part is said by the part's removal; one between two
  // surviving parts is said above.
  return out;
}

/** A sentence starts with a capital, whatever word comes first. */
function capital(text: string): string {
  return text ? `${text[0]!.toUpperCase()}${text.slice(1)}` : text;
}
