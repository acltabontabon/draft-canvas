/**
 * What there is to explore about the one selected part, as the shape's popover says it: how many
 * parts are inside it, how many things it reaches, how many reach it, which flows of this view
 * pass over it and what it cites. And, while a focus shows the answer to one of those questions,
 * the answer itself.
 *
 * A view, like the checks and an outage walk: read from the drawing, never saved, undone, shared
 * or exported, and it changes nothing. Asked for one shape at a time, never per node, and not at
 * all while no part is selected.
 *
 * The numbers come from the architecture model, which reads every room. A drag hands the store a
 * new file every frame, but moving or restyling a shape changes nothing the model reads, so a file
 * whose rooms hold the same shapes and the same connectors (by what they are, what they join and
 * what they cite, not where they are or how they bend) is the file already read (`store/checks.ts`
 * keeps its findings the same way). What comes back is the same object for as long as it says the
 * same, so nothing that reads it re-renders for a move either.
 */
import { askedAbout, reachScope } from '../checks/impact';
import { readFor } from '../checks/proposed';
import { isArchitecture } from '../document/architectureShapes';
import { ARCHITECTURE_EDGE_FIELDS, sameArchitecture } from '../document/fieldClasses';
import type { DraftDocument, DraftEdge, DraftFlow, DraftNode, SourceEvidence } from '../document/types';
import { pathKey, walkGraphs } from '../depth/tree';
import { downstreamOf, upstreamOf, type Reach } from '../model/graph';
import { drawingsOf, partOf } from '../model/model';
import { fileOf, useEditorStore, type FileState, type FocusQuestion } from './editorStore';
import { edgeIndex, nodeIndex } from './selectors';

/** One direction from a part: how far the arrows go, and whether that is news. */
export interface Reached {
  /** Parts the arrows lead to that way, however many relations on: each once, however often it is
   *  drawn, in this view or another. The number the popover's line says and a focus on it counts. */
  parts: number;
  /** Boundaries an arrow is drawn to or from on the way. Counted apart: a Boundary is not a part,
   *  and reaching one says nothing of what it holds. */
  boundaries: number;
  /**
   * Whether the answer says more than the shape's own arrows already show: it goes on past its
   * neighbours, or one of them is drawn only in another view. The popover's line says a direction
   * only then, so two boxes and an arrow say nothing; the palette asks whenever there is an answer.
   */
  beyond: boolean;
}

/** What there is to explore about a part. Only what is true of it: a zero is never shown. */
export interface Explore {
  /** Parts drawn in its inside view: the six kinds of part, never notes or Junctions. For a part
   *  drawn more than once, in whichever drawing holds its inside. */
  inside: number;
  /** What its arrows lead to. */
  reaches: Reached;
  /** What leads to it. A line with no arrow counts on both sides. */
  reachedBy: Reached;
  /** Flows of the view on screen with a step on this shape or on one of its connectors, in the view's order. */
  flows: readonly { id: string; title: string }[];
  /** What the part cites, over all of its drawings (`Entity.evidence`). */
  sources: readonly SourceEvidence[];
}

/** What a focus that answers a question keeps lit, and what its indicator counts. */
export interface Answer {
  nodeIds: string[];
  edgeIds: string[];
  /** Parts the arrows led to, each once: drawn in this view or not. */
  parts: number;
  /** Boundaries they led to, counted apart from the parts. */
  boundaries: number;
  /** What of either no drawing in this view shows, by what each is known by (`Entity.id`). */
  away: readonly string[];
}

/* ------------------------------------------------------------- what was read -- */

interface Seen {
  /** The diagram these rooms are of (`metadata.id`). */
  document: string;
  rooms: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] }[];
  epoch: number;
}

let seen: Seen | null = null;
/** Goes up by one each time a file says something the last one read did not. Never reused. */
let epochs = 0;
/** Files already compared, so a store update that changed nothing about the document costs one lookup. */
const stamped = new WeakMap<DraftDocument, number>();

/**
 * Two versions of one shape that give every reading here the same answer. Beyond what a shape *is*
 * (`sameArchitecture`), two fields that list leaves out on purpose are read here:
 *
 * - `link`, a Junction's group. It is a navigation field and no part of what a shape is, which is
 *   why it is not an architecture field, but the model follows it: a connector that ends at a
 *   linked Junction carries on from its counterparts. Linking or unlinking one changes what a part
 *   reaches without touching a connector.
 * - `evidence`, which is each drawing's own, and which the line counts.
 */
function sameShape(a: DraftNode, b: DraftNode): boolean {
  return a === b || (a.id === b.id && sameArchitecture(a, b) && a.link === b.link && a.evidence === b.evidence);
}

/**
 * Two versions of one connector that join the same shapes the same way. A move rewrites connectors
 * as well as shapes (bends carried along with a selection, `carryWaypoints`), so the arrays differ
 * by identity on frames where nothing the model reads has changed.
 */
function sameConnector(a: DraftEdge, b: DraftEdge): boolean {
  if (a === b) return true;
  if (a.id !== b.id || a.evidence !== b.evidence) return false;
  for (const field of ARCHITECTURE_EDGE_FIELDS) if (a[field] !== b[field]) return false;
  return true;
}

function sameAll<T>(a: readonly T[], b: readonly T[], same: (a: T, b: T) => boolean): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) if (!same(a[index]!, b[index]!)) return false;
  return true;
}

/** A number that stays the same for as long as `file` says what the last file asked about said. */
function epochOf(file: DraftDocument): number {
  const known = stamped.get(file);
  if (known !== undefined && seen && known === seen.epoch) return known;
  // Another diagram is another drawing, whatever its shapes are called. (The shortcut catalog asks
  // of a stand-in document with no metadata at all: one more "diagram", of no name.)
  const document = file.metadata?.id ?? '';
  if (seen && seen.document === document) {
    const rooms = seen.rooms;
    let index = 0;
    let same = true;
    walkGraphs(file, (graph) => {
      const room = rooms[index];
      index += 1;
      if (!same) return;
      if (!room || !sameAll(room.edges, graph.edges, sameConnector) || !sameAll(room.nodes, graph.nodes, sameShape)) {
        same = false;
        return;
      }
      // Keep the newest arrays, so the next comparison is by identity again.
      room.nodes = graph.nodes;
      room.edges = graph.edges;
    });
    if (same && index === rooms.length) {
      stamped.set(file, seen.epoch);
      return seen.epoch;
    }
  }
  const rooms: Seen['rooms'] = [];
  walkGraphs(file, (graph) => rooms.push({ nodes: graph.nodes, edges: graph.edges }));
  epochs += 1;
  seen = { document, rooms, epoch: epochs };
  stamped.set(file, epochs);
  return epochs;
}

/**
 * The last few answers handed out, by what was asked. One slot would do for one popover, but a
 * popover fading out and the one replacing it are mounted together for a moment, and two readers
 * sharing one slot would each evict the other and get a fresh object on every store update
 * (`store/appearances.ts` keeps its readings the same way). Bounded: the least recently asked goes.
 */
const KEPT = 8;

function remembered<Entry extends { value: unknown }>(kept: Map<string, Entry>, key: string, fresh: (known: Entry | undefined) => Entry | null): Entry {
  const known = kept.get(key);
  // Asked again: moved to the end, so what is dropped when the map fills is what nobody reads.
  if (known) kept.delete(key);
  const entry = fresh(known) ?? known!;
  kept.set(key, entry);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return entry;
}

/* ------------------------------------------------------------------ the line -- */

interface LineEntry {
  epoch: number;
  room: string;
  flows: readonly DraftFlow[];
  value: Explore | null;
}

const lines = new Map<string, LineEntry>();

/** Things one relation away. A walk lists what it finds nearest first, so these lead its list. */
function beside(reach: Reach): number {
  let found = 0;
  for (const id of reach.ids) {
    if (reach.distance[id] !== 1) break;
    found += 1;
  }
  return found;
}

function sameList<T>(a: readonly T[], b: readonly T[], same: (a: T, b: T) => boolean = Object.is): boolean {
  return a.length === b.length && a.every((entry, index) => same(entry, b[index]!));
}

const sameReached = (a: Reached, b: Reached): boolean => a.parts === b.parts && a.boundaries === b.boundaries && a.beyond === b.beyond;

function sameLine(a: Explore | null, b: Explore | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.inside === b.inside &&
    sameReached(a.reaches, b.reaches) &&
    sameReached(a.reachedBy, b.reachedBy) &&
    sameList(a.flows, b.flows, (one, other) => one.id === other.id && one.title === other.title) &&
    sameList(a.sources, b.sources)
  );
}

function readLine(state: FileState, file: DraftDocument, nodeId: string): Explore | null {
  // What exists; asked about a part drawn as proposed, the design it is proposed for.
  const asked = askedAbout(file, state.path, nodeId);
  const { model } = readFor(file, asked);
  const part = partOf(model, nodeId);
  if (!part) return null;
  const edges = edgeIndex(state.document.edges);
  const onIt = (id: string): boolean => {
    const edge = edges.get(id);
    return edge !== undefined && (edge.source === nodeId || edge.target === nodeId);
  };
  // A step that goes inside the shape is told with it, whether or not it lights it as well.
  const flows = state.document.flows
    .filter((flow) => flow.steps.some((step) => (step.edgeId !== undefined && onIt(step.edgeId)) || step.extraEdgeIds?.some(onIt) || step.extraNodeIds?.includes(nodeId) || step.down?.includes(nodeId) || step.enter?.nodeId === nodeId))
    .map((flow) => ({ id: flow.id, title: flow.title }));
  // One way at a time: how far the arrows go in all (what a focus on it would count), and whether
  // that is any further than the neighbours the shape's own arrows already point at on screen. A
  // Boundary is a neighbour, and something beyond, like any other end of an arrow.
  const oneWay = (way: 'reaches' | 'reachedBy', neighbours: number): Reached => {
    const { total, parts, boundaries, away } = reachScope(file, state.path, nodeId, way, model, asked);
    return { parts, boundaries, beyond: total > neighbours || away.length > 0 };
  };
  const reaches = oneWay('reaches', beside(downstreamOf(model, part.id)));
  const reachedBy = oneWay('reachedBy', beside(upstreamOf(model, part.id)));
  // The views drawn inside its drawings: usually one of them holds its inside.
  const drawings = drawingsOf(part);
  const inside = new Set(
    model.rooms.filter((room) => drawings.some((drawing) => room.path.length === drawing.room.length + 1 && room.path[room.path.length - 1] === drawing.id)).flatMap((room) => room.entities),
  ).size;
  const reading: Explore = { inside, reaches, reachedBy, flows, sources: part.evidence };
  const things = reaches.parts + reaches.boundaries + reachedBy.parts + reachedBy.boundaries;
  return inside + things + flows.length + reading.sources.length === 0 ? null : reading;
}

/**
 * What there is to explore about the shape `nodeId` of the view on screen. `null` when there is
 * nothing at all, for a shape that is not a part (a note, text, code, a Boundary, a Junction, a
 * sequence), and, before anything is read, when no shape was asked about.
 */
export function exploreOf(state: FileState, nodeId: string | null | undefined): Explore | null {
  if (!nodeId) return null;
  const node = nodeIndex(state.document.nodes).get(nodeId);
  if (!node || !isArchitecture(node)) return null;
  const file = fileOf(state);
  const epoch = epochOf(file);
  const room = pathKey(state.path);
  const flows = state.document.flows;
  return remembered(lines, nodeId, (known) => {
    if (known && known.epoch === epoch && known.room === room && known.flows === flows) return null;
    const value = readLine(state, file, nodeId);
    return { epoch, room, flows, value: known && sameLine(known.value, value) ? known.value : value };
  }).value;
}

/** `exploreOf` for the editor's open file. Pass `null` for anything that is not a part: nothing is read. */
export function useExplore(nodeId: string | null): Explore | null {
  return useEditorStore((state) => exploreOf(state, nodeId));
}

/* ---------------------------------------------------------------- the answer -- */

interface AnswerEntry {
  epoch: number;
  room: string;
  value: Answer | null;
}

const answers = new Map<string, AnswerEntry>();

function sameAnswer(a: Answer | null, b: Answer | null): boolean {
  if (a === null || b === null) return a === b;
  return a.parts === b.parts && a.boundaries === b.boundaries && sameList(a.nodeIds, b.nodeIds) && sameList(a.edgeIds, b.edgeIds) && sameList(a.away, b.away);
}

/**
 * The answer to the question a focus was entered from, as the drawing gives it now: what to keep
 * lit in the view on screen and what the indicator counts. `null` with no question, when the shape
 * it was asked of is no longer a part of the file, and when the arrows lead nowhere that way.
 */
export function answerOf(state: FileState, question: FocusQuestion | undefined): Answer | null {
  if (!question) return null;
  const file = fileOf(state);
  const epoch = epochOf(file);
  const room = pathKey(state.path);
  return remembered(answers, `${question.nodeId}\u0000${question.ask}`, (known) => {
    if (known && known.epoch === epoch && known.room === room) return null;
    const scope = reachScope(file, state.path, question.nodeId, question.ask);
    const value: Answer | null = scope.total === 0 || scope.nodeIds.length === 0 ? null : { nodeIds: scope.nodeIds, edgeIds: scope.edgeIds, parts: scope.parts, boundaries: scope.boundaries, away: scope.away };
    return { epoch, room, value: known && sameAnswer(known.value, value) ? known.value : value };
  }).value;
}

/* ------------------------------------------------------------- letting go -- */

/**
 * What was read is kept against the arrays it was read from, and those are a whole diagram. Once
 * another diagram is open nothing will ask about the last one again, so it is let go of then,
 * rather than held until the next part happens to be selected.
 */
let open = '';
useEditorStore.subscribe((state) => {
  const id = (state.outer ?? state.document).metadata?.id ?? '';
  if (id === open) return;
  open = id;
  if (seen && seen.document !== id) {
    seen = null;
    lines.clear();
    answers.clear();
  }
});
