/**
 * What a change to one part of a diagram touches: what its work reaches, what reaches it, what
 * the drawing says fails if it stops, which flows run over it, which boundaries it crosses, what
 * it shares, and what is still open about it.
 *
 * Every answer is read from the drawing and says so. Reach follows the arrows as drawn. What
 * fails is the outage walk's reading (`traffic/outage.ts`), by the same rules, never a second
 * set. None of it is a measurement: there is no rate, likelihood, capacity or availability here,
 * and where the drawing is silent the answer is absent rather than guessed.
 *
 * A part drawn in more than one view is one part here: asked about any of its drawings, the answer
 * is about the part, and everything it names is named once. Only the outage walk is one view's
 * reading, since that is all it ever reads.
 */

import type { DraftDocument } from '../document/types';
import { roomsOf, viewOf, type DepthPath } from '../depth/tree';
import { downstreamOf, membersOf, upstreamOf } from '../model/graph';
import { hasProposed } from '../document/proposed';
import { drawingsOf, labelOf, partOf, shapesOf, type ArchModel, type Drawing } from '../model/model';
import { readFor, type ReadOptions } from './proposed';
import { analyzeTraffic, outageOf, type OutageState } from '../traffic';

/** Ids listed under each heading before the rest are only counted. */
export const IMPACT_LIMIT = 200;

export interface ImpactReach {
  ids: string[];
  /** How many there are in all, when more than are listed. */
  total: number;
  /** The walk stopped at its limit: there may be more than `total`. */
  truncated: boolean;
}

type StandsIn = 'covering' | 'standing-in' | 'rerouted';
const standsIn = (state: OutageState): state is StandsIn => state === 'covering' || state === 'standing-in' || state === 'rerouted';

export interface ImpactOutage {
  /** One sentence, in the diagram's own names. */
  headline: string;
  /** What the outage does to each part that takes part, the ones it leaves alone left out. */
  affected: { id: string; state: Exclude<OutageState, 'unaffected' | StandsIn> }[];
  /**
   * Parts that take the work of what is down, as drawn: one already reached that keeps taking it,
   * one said to be next in line, a caller whose work is drawn to go to a stand-in. Apart from
   * `affected`, because none of them is harmed. Absent when nothing stands in.
   */
  standsIn?: { id: string; state: StandsIn }[];
  /** What happens, what stops it spreading, and what the drawing leaves open, in that order. */
  notes: { tone: 'effect' | 'shield' | 'question'; text: string; focus: string[] }[];
  flows: { id: string; title: string; state: 'breaks' | 'recovery' | 'unaffected'; note: string }[];
  /**
   * Only for a part drawn in more than one view: the view this was read in, which is the one the
   * drawing asked about is in. The outage walk reads one view, so `affected` and `focus` name that
   * view's shapes, and what the other views draw is not in it.
   */
  room?: string[];
}

export interface Impact {
  /** What the part is known by (`Entity.id`): the shape's id, unless it is drawn in more than one view. */
  id: string;
  kind: 'part' | 'boundary';
  name: string;
  /** Only for a part whose drawings carry `same`: that value, the drawing that stands for it, and every drawing. */
  same?: string;
  shape?: string;
  appearances?: Drawing[];
  /** The view it is in: owner ids from the document inward. For a part drawn more than once, its stand-in's. */
  room: string[];
  /** The shapes whose insides it is drawn in, nearest first. A change to it is a change to them. */
  inside: string[];
  /** Parts drawn in its own inside view, or held by it when it is a boundary. */
  contains: string[];
  /** Where its work goes, following the arrows, nearest first. */
  downstream: ImpactReach;
  /** What leads to it, following the arrows back, nearest first. */
  upstream: ImpactReach;
  /** Its own relations that cross a boundary, with the boundaries crossed. */
  crossings: { relation: string; other: string; boundaries: string[] }[];
  /** What it points at that something else points at too. */
  shares: { id: string; with: string[] }[];
  /** Flows with a step over one of its relations. */
  flows: { id: string; title: string }[];
  /** Open points attached to it or to one of its connectors. */
  openPoints: string[];
  /** What the drawing says happens if it stops. Absent when the drawing says nothing about that. */
  outage?: ImpactOutage;
  /** How to read all of the above. */
  basis: 'Read from the drawing: what is drawn as connected, not what was measured.';
}

function reach(found: { ids: string[]; truncated: boolean }): ImpactReach {
  return { ids: found.ids.slice(0, IMPACT_LIMIT), total: found.ids.length, truncated: found.truncated };
}

/**
 * The impact of the part or boundary `id`, or `undefined` when the file has none. `id` is a shape's
 * id, any drawing of the part, or what the part is known by. Every id in the answer names a part
 * (`Entity.id`) or a boundary, each once.
 */
export function impactOf(whole: DraftDocument, id: string, given?: ArchModel, options: ReadOptions = {}): Impact | undefined {
  // What exists, unless the design with what is proposed is asked for; a model given is that reading's.
  const read = readFor(whole, options);
  const file = read.file;
  const model = given ?? read.model;
  const part = partOf(model, id);
  const boundary = part ? undefined : model.boundaries.get(id);
  const subject = part ?? boundary;
  if (!subject) return undefined;
  const key = subject.id;
  const drawings = part ? drawingsOf(part) : [];
  const shapes = new Set(part ? shapesOf(part) : [id]);
  // The drawing asked about, when one was: the view an outage is read in.
  const asked = part ? (drawings.find((drawing) => drawing.id === id) ?? drawings.find((drawing) => drawing.id === (part.shape ?? part.id))) : undefined;

  const rooms = roomsOf(file);
  const roomAt = (path: readonly string[]) => rooms.find((candidate) => candidate.path.length === path.length && candidate.path.every((owner, index) => owner === path[index]));
  const own = model.relations.filter((relation) => relation.from === key || relation.to === key);
  const ownEdges = new Set(own.flatMap((relation) => relation.edges));

  // What is drawn inside any of its drawings: usually one of them has a view inside it.
  const contains = boundary
    ? membersOf(model, key)
    : [...new Set(drawings.flatMap((drawing) => model.rooms.find((candidate) => candidate.path.length === drawing.room.length + 1 && candidate.path[candidate.path.length - 1] === drawing.id)?.entities ?? []))];

  const pointedAt = own.filter((relation) => relation.from === key).map((relation) => relation.to);
  const shares = pointedAt
    .filter((target, index) => pointedAt.indexOf(target) === index)
    .map((target) => ({ id: target, with: [...new Set(model.relations.filter((relation) => relation.to === target && relation.from !== key).map((relation) => relation.from))] }))
    .filter((entry) => entry.with.length > 0);

  // A flow belongs to one view: every view the part is drawn in is asked for the flows that run over
  // it, or that go inside it there (a step's `enter` names the drawing it steps into).
  const flows = (boundary ? [subject.room] : drawings.map((drawing) => drawing.room))
    .filter((path, index, all) => all.findIndex((other) => other.join('\u0000') === path.join('\u0000')) === index)
    .flatMap((path) => roomAt(path)?.graph.flows ?? [])
    .filter((flow) => flow.steps.some((step) => (step.edgeId && ownEdges.has(step.edgeId)) || step.extraEdgeIds?.some((edge) => ownEdges.has(edge)) || step.extraNodeIds?.some((node) => shapes.has(node)) || step.down?.some((node) => shapes.has(node)) || (step.enter !== undefined && shapes.has(step.enter.nodeId))))
    .map((flow) => ({ id: flow.id, title: flow.title }));

  const openPoints = (file.openPoints ?? [])
    .filter((point) => point.targets.some((target) => (target.kind === 'node' ? shapes.has(target.id) : ownEdges.has(target.id))))
    .map((point) => point.id);

  let outage: ImpactOutage | undefined;
  const room = roomAt(asked?.room ?? subject.room);
  if (room) {
    const { nodes, edges } = room.graph;
    const read = outageOf(analyzeTraffic({ nodes, edges }), nodes, edges, { id: asked?.id ?? id, whole: true }, room.graph.flows);
    if (read) {
      const stoodIn = [...read.nodes].flatMap(([node, state]) => (standsIn(state) ? [{ id: node, state }] : []));
      outage = {
        headline: read.headline,
        affected: [...read.nodes].flatMap(([node, state]) => (state === 'unaffected' || standsIn(state) ? [] : [{ id: node, state }])).slice(0, IMPACT_LIMIT),
        ...(stoodIn.length > 0 ? { standsIn: stoodIn.slice(0, IMPACT_LIMIT) } : {}),
        notes: read.notes.slice(0, IMPACT_LIMIT).map((note) => ({ tone: note.tone, text: note.text, focus: note.focus })),
        flows: read.flows.map((flow) => ({ id: flow.id, title: flow.title, state: flow.state, note: flow.note })),
        ...(drawings.length > 1 ? { room: [...room.path] } : {}),
      };
    }
  }

  return {
    id: key,
    kind: part ? 'part' : 'boundary',
    name: labelOf(subject),
    ...(part?.same !== undefined ? { same: part.same, shape: part.shape!, appearances: part.appearances! } : {}),
    room: [...subject.room],
    inside: [...subject.room].reverse(),
    contains,
    downstream: reach(downstreamOf(model, key)),
    upstream: reach(upstreamOf(model, key)),
    crossings: own
      .filter((relation) => relation.crosses.length > 0)
      .map((relation) => ({ relation: relation.id, other: relation.from === key ? relation.to : relation.from, boundaries: relation.crosses })),
    shares,
    flows,
    openPoints,
    ...(outage ? { outage } : {}),
    basis: 'Read from the drawing: what is drawn as connected, not what was measured.',
  };
}

export interface ImpactScope {
  /** Shapes of this view to keep lit: the part, what it reaches, what reaches it, and the Junctions on the way. */
  nodeIds: string[];
  /** Connectors of this view on those routes. */
  edgeIds: string[];
  /** Parts it reaches or is reached by that are drawn in other views. */
  elsewhere: number;
}

/**
 * Which way a question follows the arrows from a part: where they lead (`reaches`), what leads to
 * it (`reachedBy`), or both (`around`). A line with no arrow is followed either way, as every walk
 * of the model follows it.
 */
export type ReachWay = 'reaches' | 'reachedBy' | 'around';

export interface ReachScope extends ImpactScope {
  /** Everything the walk found, each thing once however often it is drawn: lit here, or in `away`. */
  total: number;
  /** How many of them are parts. */
  parts: number;
  /**
   * How many are Boundaries an arrow is drawn to or from. A Boundary reached is the Boundary alone:
   * the drawing does not say the arrow reaches what it holds, so its members are neither walked on
   * to nor lit for being inside it.
   */
  boundaries: number;
  /** What it found that no drawing in this view shows, by what each is known by (`Entity.id`), nearest first. */
  away: string[];
}

/**
 * What to light in the view at `path` to show what a change to `id` touches there: everything the
 * arrows lead to from it and everything that leads to it, by any relation, through Junctions. What
 * a linked Junction carries into another view is counted, since one view can't show it.
 *
 * `id` is a shape of any view. A part drawn in more than one view is one part: every drawing of it
 * that is in this view is lit, and it is counted as elsewhere only when none is.
 */
export function impactScope(file: DraftDocument, path: DepthPath, id: string, model?: ArchModel, options?: ReadOptions): ImpactScope {
  const { nodeIds, edgeIds, elsewhere } = reachScope(file, path, id, 'around', model, options);
  return { nodeIds, edgeIds, elsewhere };
}

/**
 * How a question about the shape `id` of the view at `path` is read when nobody said: what exists,
 * unless the shape is itself drawn as proposed. Asked about a proposed part, the answer is in the
 * design it is proposed for; what exists has no such part to answer about.
 */
export function askedAbout(file: DraftDocument, path: DepthPath, id: string): ReadOptions {
  if (!hasProposed(file)) return NOT_PROPOSED;
  return viewOf(file, path)?.nodes.some((node) => node.id === id && node.proposed) ? WITH_PROPOSED : NOT_PROPOSED;
}

const NOT_PROPOSED: ReadOptions = {};
const WITH_PROPOSED: ReadOptions = { proposed: true };

/**
 * `impactScope` asked one way: what the arrows lead to from `id`, what leads to it, or both, with
 * how many things that is in all and which of them this view does not draw. The same walk and the
 * same lighting; only the direction is chosen.
 */
export function reachScope(whole: DraftDocument, path: DepthPath, id: string, way: ReachWay, given?: ArchModel, options?: ReadOptions): ReachScope {
  const read = readFor(whole, options ?? askedAbout(whole, path, id));
  const file = read.file;
  const model = given ?? read.model;
  const view = viewOf(file, path);
  const key = partOf(model, id)?.id ?? (model.boundaries.has(id) ? id : undefined);
  if (!view || key === undefined) return { nodeIds: [], edgeIds: [], elsewhere: 0, total: 0, parts: 0, boundaries: 0, away: [] };
  const here = new Set(view.nodes.map((node) => node.id));
  const lines = new Set(view.edges.map((edge) => edge.id));
  const nowhere = { ids: [], relations: [] };
  const down = way === 'reachedBy' ? nowhere : downstreamOf(model, key);
  const up = way === 'reaches' ? nowhere : upstreamOf(model, key);
  const walked = new Set([...down.relations, ...up.relations]);
  const nodeIds = new Set<string>();
  /** Lights the drawings of a part that are in this view, and says whether there was one. */
  const light = (thing: string): boolean => {
    const part = model.entities.get(thing);
    let lit = false;
    for (const shape of part ? shapesOf(part) : [thing]) {
      if (!here.has(shape)) continue;
      nodeIds.add(shape);
      lit = true;
    }
    return lit;
  };
  light(key);
  const edgeIds = new Set<string>();
  const found = new Set<string>([...down.ids, ...up.ids]);
  const away: string[] = [];
  let boundaries = 0;
  for (const reached of found) {
    if (!light(reached)) away.push(reached);
    if (model.boundaries.has(reached)) boundaries += 1;
  }
  for (const relation of model.relations) {
    if (!walked.has(relation.id)) continue;
    for (const edge of relation.edges) if (lines.has(edge)) edgeIds.add(edge);
    for (const junction of relation.via) if (here.has(junction)) nodeIds.add(junction);
  }
  return { nodeIds: [...nodeIds], edgeIds: [...edgeIds], elsewhere: away.length, total: found.size, parts: found.size - boundaries, boundaries, away };
}
