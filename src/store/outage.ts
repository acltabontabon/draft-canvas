import { sameArchitecture } from '../document/fieldClasses';
import type { DraftEdge, DraftFlow, DraftNode } from '../document/types';
import { analyzeTraffic, carriesWork, mayHaveTraffic, outageOf, outageReview, type Outage, type OutageEdgeState, type OutageReview, type OutageState, type TrafficAnalysis } from '../traffic';
import type { DepthPath } from '../depth/tree';
import type { ProposedSet } from '../document/proposed';
import { elsewhereOf } from '../resilience/sets';
import { stepContextOf, type StepContext } from '../presentation/stepContext';
import { fileOf, type EditorStore, type OutageView } from './editorStore';
import { proposedSetOf } from './proposed';
import { nodeIndex } from './selectors';

/**
 * The editor's one door to an outage walk: the room on screen, read only while a walk is open, and
 * only again when something the reading depends on has changed.
 *
 * Every node and connector asks for its own state on every store update while a walk shows, so the
 * answer is remembered against what it was computed from. A drag hands the store a new `nodes`
 * array every frame, but moving a shape changes nothing an outage reads — so a new array whose
 * shapes are the same kinds, with the same names, technology and instance counts, in the same
 * order, keeps the reading it already has rather than running it again sixty times a second.
 * Anything else (a connector drawn, a kind changed, an undo, a collaborator's edit) gives a fresh
 * one, so the canvas never shows the outage of a graph that has since changed.
 *
 * Three readings come off that one analysis, each kept against it: the outage of whatever is taken
 * down (`outageIn`), which also depends on the room's flows; the review of everything at once while
 * nothing is (`outageReviewIn`); and the junctions lit along routes that carry on.
 */
type View = Pick<EditorStore, 'document' | 'outage'> & Partial<Pick<EditorStore, 'path' | 'outer' | 'flowPlayback'>>;

/**
 * The outage on the canvas: the walk the person opened, or, while a flow is told, the one its step
 * takes down (`DraftFlowStep.down`). The second is derived from playback and the step, like a beat
 * or a build-up: never stored, never undone, shared or exported, and gone with the step. A walk
 * and a telling are never open together (`setFlowPlayback` puts a walk away), so there is one
 * answer. The same object while the step names the same things, so a reading made from it is kept.
 */
export function outageShown(state: View): OutageView {
  const playback = state.flowPlayback;
  if (state.outage.active || !playback?.active) return state.outage;
  const context = stepContextOf({ document: state.document, flowPlayback: playback });
  if (!context || context.down.length === 0) return state.outage;
  const known = stagedBy.get(context);
  if (known) return known;
  const key = context.down.join('\u0000');
  if (!lastStaged || lastStaged.key !== key) {
    const [down, ...also] = context.down;
    // Several down together are each down whole, as in a walk; one alone is too: a step says
    // "this is lost", never "one instance of it".
    lastStaged = { key, view: { active: true, down: down!, whole: true, cut: null, also } };
  }
  stagedBy.set(context, lastStaged.view);
  return lastStaged.view;
}

const stagedBy = new WeakMap<StepContext, OutageView>();
let lastStaged: { key: string; view: OutageView } | null = null;

/** Whether the outage on the canvas is a step's, with none of a walk's own chrome: no notes, no card, no click that takes something down. */
export function outageStagedIn(state: View): boolean {
  return !state.outage.active && outageShown(state).active;
}

interface Memo {
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
  /** What the walk reads of them: what exists (`document/proposed.ts`), a proposed part and its connectors left out. */
  read: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] };
  /** What the whole file leaves out, which other rooms decide too: a new one is a new reading. */
  proposed: ProposedSet;
  analysis: TrafficAnalysis;
}

/**
 * The room as it exists: a walk reads what runs, and a proposed part does not run yet. Whether a
 * part exists is the file's to say (drawn as existing in another view, it exists here too), so
 * `set` is the whole file's (`store/proposed.ts`, kept through a drag). The same arrays when the
 * file proposes nothing.
 */
function existingRoom(set: ProposedSet, nodes: readonly DraftNode[], edges: readonly DraftEdge[]): Memo['read'] {
  if (set.nodes.size === 0 && set.edges.size === 0) return { nodes, edges };
  return { nodes: nodes.filter((node) => !set.nodes.has(node.id)), edges: edges.filter((edge) => !set.edges.has(edge.id)) };
}

/** What the file around the room on screen leaves out of what exists. */
function proposedAround(state: View): ProposedSet {
  return proposedSetOf({ document: state.document, path: state.path ?? NO_PATH, outer: state.outer ?? null });
}

const NO_PATH: DepthPath = [];

let memo: Memo | null = null;

/** What an outage reads from a shape: what it is, never where it sits or how it is drawn. */
function sameForOutage(a: DraftNode, b: DraftNode): boolean {
  return a === b || (a.id === b.id && sameArchitecture(a, b));
}

function sameNodes(a: readonly DraftNode[], b: readonly DraftNode[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) if (!sameForOutage(a[index]!, b[index]!)) return false;
  return true;
}

/** How work travels through the room on screen, or `null` while no walk is open. */
export function runtimeOf(state: View): TrafficAnalysis | null {
  if (!outageShown(state).active) return null;
  const { nodes, edges } = state.document;
  const proposed = proposedAround(state);
  if (memo && memo.edges === edges && memo.proposed === proposed && sameNodes(memo.nodes, nodes)) {
    // Keep the newest array: after a drag hands over a new one, every per-shape and per-connector
    // reading would otherwise compare all the shapes again on every store update.
    memo.nodes = nodes;
    return memo.analysis;
  }
  const read = existingRoom(proposed, nodes, edges);
  const analysis = analyzeTraffic(read);
  // The nodes the reading was made from are kept with it: names and instance counts come from them.
  memo = { nodes, edges, read, proposed, analysis };
  return analysis;
}

const outages = new WeakMap<TrafficAnalysis, { down: string; whole: boolean; connector: boolean; also: readonly string[]; flows: readonly DraftFlow[]; outage: Outage | null }>();

/** The outage being walked — identity-stable until the graph, the shape or its extent changes.
 *  `null` while nothing is down yet, or once the shape taken down is gone or no longer runs. */
export function outageIn(state: View): Outage | null {
  const shown = outageShown(state);
  const { whole, cut, also } = shown;
  // A shape or a connector: whichever is taken down, one reading at a time.
  const down = cut ?? shown.down;
  const connector = cut !== null;
  if (!down) return null;
  const analysis = runtimeOf(state);
  if (!analysis || !memo) return null;
  const known = outages.get(analysis);
  // Flows are read against the outage too, and editing one leaves the graph's reading as it was.
  const { flows } = state.document;
  if (known && known.down === down && known.whole === whole && known.connector === connector && known.also === also && known.flows === flows) return known.outage;
  // What this room's shapes stand with, or are drawn as again, in other views: read here, where a
  // reading is made, and not on every ask. A person edits only the room on screen, so the rest of
  // the file changes under an open walk only by someone else's hand; the next reading sees it.
  const around = connector ? [] : elsewhereOf(fileOf({ document: state.document, path: state.path ?? NO_PATH, outer: state.outer ?? null }), memo.read.nodes, state.path ?? NO_PATH);
  const outage = outageOf(analysis, memo.read.nodes, memo.read.edges, connector ? { id: down, connector } : { id: down, whole, ...(also.length > 0 ? { also } : {}) }, flows, around);
  outages.set(analysis, { down, whole, connector, also, flows, outage });
  return outage;
}

const reviews = new WeakMap<TrafficAnalysis, { flows: readonly DraftFlow[]; review: OutageReview }>();

/**
 * Every shape's outage at once, while a walk is open and nothing is down yet: what the person is
 * choosing between. Each shape is read as the walk would read it, so it is worked out once per
 * graph and kept — never on a drag frame, and not at all once a shape is picked.
 */
export function outageReviewIn(state: View): OutageReview | null {
  if (!state.outage.active || state.outage.down || state.outage.cut) return null;
  const analysis = runtimeOf(state);
  if (!analysis || !memo) return null;
  const { flows } = state.document;
  const known = reviews.get(analysis);
  if (known && known.flows === flows) return known.review;
  const review = outageReview(analysis, memo.read.nodes, memo.read.edges, flows);
  reviews.set(analysis, { flows, review });
  return review;
}

/**
 * How a shape reads during a walk: its `OutageState`, with `lit` for what carries on and `dim` for
 * what takes no part. `null` while no walk is open, or while its shape is still to be picked — the
 * diagram is left exactly as drawn until there is something to say.
 */
export function outageNodeReading(state: View, id: string): Exclude<OutageState, 'unaffected'> | 'lit' | 'dim' | null {
  const outage = outageIn(state);
  if (!outage) return null;
  const reading = outage.nodes.get(id);
  if (reading) return reading === 'unaffected' ? 'lit' : reading;
  return litJunctions(runtimeOf(state)!).has(id) ? 'lit' : 'dim';
}

/** What is worst comes first: how a collapsed Boundary's one reading is chosen from many (`outageOfMany`). */
const WORST_FIRST = ['down', 'failing', 'degraded', 'holding', 'retrying', 'stale', 'quiet'] as const;

/**
 * How one shape reads that stands for several: a Boundary drawn collapsed. What they all come to when they agree.
 * Where only some of them are hit it is `degraded`, by that word's own meaning: affected, but not wholly.
 */
export function outageOfMany(readings: readonly ReturnType<typeof outageNodeReading>[]): ReturnType<typeof outageNodeReading> {
  const part = readings.filter((reading) => reading !== null && reading !== 'dim');
  const said = part.filter((reading) => reading !== 'lit');
  if (said.length === 0) return part.length > 0 ? 'lit' : (readings[0] ?? null);
  if (part.every((reading) => reading === said[0])) return said[0]!;
  if (said.some((reading) => reading === 'down' || reading === 'failing')) return 'degraded';
  return WORST_FIRST.find((reading) => said.includes(reading)) ?? said[0]!;
}

/** Junctions some route crosses, once per reading — never a resource, but lit with their route. */
const junctionsOnRoutes = new WeakMap<TrafficAnalysis, ReadonlySet<string>>();

function litJunctions(analysis: TrafficAnalysis): ReadonlySet<string> {
  let ids = junctionsOnRoutes.get(analysis);
  if (!ids) {
    const lit = new Set<string>();
    // Lit with the routes the walk follows, round a loop included.
    for (const interaction of analysis.interactions) {
      if (carriesWork(analysis, interaction)) for (const junctionId of interaction.junctionIds) lit.add(junctionId);
    }
    junctionsOnRoutes.set(analysis, (ids = lit));
  }
  return ids;
}

/**
 * How a connector reads during a walk: what the outage does to it, `cut` when it is the connector
 * taken down, `flow` when it carries on, `none`
 * when it carries no work at all. `null` outside a walk. A string, so only the connectors whose
 * reading changes re-render.
 */
export function outageEdgeOf(state: View, id: string): OutageEdgeState | 'cut' | 'flow' | 'none' | null {
  const outage = outageIn(state);
  if (!outage) return null;
  // The connector taken down is struck through, whatever the walk says of the work it carried.
  if (outage.connector && outage.target === id) return 'cut';
  const changed = outage.edges.get(id);
  if (changed) return changed;
  const edge = runtimeOf(state)!.edges.get(id);
  return !edge || edge.participation === 'none' ? 'none' : 'flow';
}

/**
 * Whether the room has anything an outage could be read from — what decides whether the status bar
 * offers it at all. Early-exit over the connectors with the room's shared node index, so it costs
 * next to nothing on a drag frame.
 */
export function roomMayHaveOutage(state: Pick<EditorStore, 'document'>): boolean {
  const { nodes, edges } = state.document;
  if (edges.length === 0) return false;
  // Remembered per graph, like the reading: a selection, a hover or a drag frame reuses it.
  const known = hintMemo.get(edges);
  if (known && sameNodes(known.nodes, nodes)) {
    known.nodes = nodes;
    return known.value;
  }
  const value = mayHaveTraffic(nodeIndex(nodes), edges);
  hintMemo.set(edges, { nodes, value });
  return value;
}

const hintMemo = new WeakMap<readonly DraftEdge[], { nodes: readonly DraftNode[]; value: boolean }>();
