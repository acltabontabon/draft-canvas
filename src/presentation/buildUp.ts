/**
 * Build-up: a flow whose picture arrives as it is told (`DraftFlow.buildUp`).
 *
 * What a step names (its connector and the two shapes it joins, the extra shapes and connectors it
 * lights, the shape it goes inside) is unseen until the telling reaches that step, and stays once
 * reached. Everything no step names is there from the start: it is the context the story is told
 * against. A connector nobody names is context too, but it cannot be drawn to a shape that is not
 * there yet, so it waits for both its ends.
 *
 * Presentation only, and derived: a pure function of the flow, the room and where the telling is.
 * Nothing here is stored, routed round, laid out, exported or put in a thumbnail, and the editor's
 * lens for the same flow shows everything. Stepping back is the same function asked of an earlier
 * step, which is what makes Back, Home, End and a jump all agree.
 */
import type { PlaybackMoment } from '../document/flow';
import { playbackFlowOf } from '../document/sequenceFlow';
import type { DraftDocument, DraftEdge, DraftFlow } from '../document/types';
import type { FlowPlaybackState } from '../store/editorStore';
import { resolveFlowSteps, type FlowPlaybackStep } from './steps';

export interface BuildUp {
  /** Not reached yet: not drawn, and not there to point at. */
  unseenNodes: ReadonlySet<string>;
  unseenEdges: ReadonlySet<string>;
  /** Reached at the step being shown: what that step brought into the picture. */
  arrivingNodes: ReadonlySet<string>;
  arrivingEdges: ReadonlySet<string>;
  /**
   * The order what arrives comes in, so a connector never points at nothing: a connector whose
   * source is arriving with it waits for that source (`lateEdges`), and a shape an arriving
   * connector points at waits for the line to reach it (`waitingNodes`: for the line alone, or for
   * the source and then the line). A shape that arrives with no connector waits for nothing.
   */
  lateEdges: ReadonlySet<string>;
  waitingNodes: ReadonlyMap<string, RevealWait>;
}

/** What an arriving shape waits for before it appears. */
export type RevealWait = 'line' | 'source-line';

const NONE: ReadonlySet<string> = new Set();
const NO_WAITS: ReadonlyMap<string, RevealWait> = new Map();

/** The first step (1-based, as playback counts them) that names each shape and connector. */
export function firstSteps(steps: readonly FlowPlaybackStep[]): { nodes: Map<string, number>; edges: Map<string, number> } {
  const nodes = new Map<string, number>();
  const edges = new Map<string, number>();
  const first = (map: Map<string, number>, id: string, step: number) => {
    if (!map.has(id)) map.set(id, step);
  };
  for (const entry of steps) {
    for (const edge of entry.edges) {
      first(edges, edge.id, entry.step);
      // A connector arrives with what it joins: one end without the other is a line to nowhere.
      first(nodes, edge.source, entry.step);
      first(nodes, edge.target, entry.step);
    }
    // The shape a step goes inside is among these (`resolveFlowStep`).
    for (const node of entry.extraNodes) first(nodes, node.id, entry.step);
  }
  return { nodes, edges };
}

/**
 * What is unseen, and what has just arrived, with `steps` of a built-up flow told as far as
 * `moment`. The opening has reached nothing, the closing everything.
 */
export function buildUpAt(steps: readonly FlowPlaybackStep[], edges: readonly DraftEdge[], moment: PlaybackMoment): BuildUp {
  const reached = moment.stage === 'opening' ? 0 : moment.stage === 'closing' ? Number.POSITIVE_INFINITY : moment.step;
  const first = firstSteps(steps);
  const unseenNodes = new Set<string>();
  const unseenEdges = new Set<string>();
  const arrivingNodes = new Set<string>();
  const arrivingEdges = new Set<string>();
  for (const [id, step] of first.nodes) {
    if (step > reached) unseenNodes.add(id);
    else if (step === reached) arrivingNodes.add(id);
  }
  for (const [id, step] of first.edges) {
    if (step > reached) unseenEdges.add(id);
    else if (step === reached) arrivingEdges.add(id);
  }
  // Context connectors: nobody names them, so they are there as soon as both their ends are.
  if (unseenNodes.size > 0) {
    for (const edge of edges) {
      if (first.edges.has(edge.id)) continue;
      if (unseenNodes.has(edge.source) || unseenNodes.has(edge.target)) unseenEdges.add(edge.id);
    }
  }
  // The order of arrival, for the connectors this step brings in.
  const lateEdges = new Set<string>();
  const waitingNodes = new Map<string, RevealWait>();
  for (const entry of steps) {
    if (entry.step !== reached) continue;
    for (const edge of entry.edges) {
      if (!arrivingEdges.has(edge.id)) continue;
      const sourceNew = arrivingNodes.has(edge.source);
      if (sourceNew) lateEdges.add(edge.id);
      if (edge.target !== edge.source && arrivingNodes.has(edge.target)) waitingNodes.set(edge.target, sourceNew ? 'source-line' : 'line');
    }
  }
  return {
    lateEdges: lateEdges.size > 0 ? lateEdges : NONE,
    waitingNodes: waitingNodes.size > 0 ? waitingNodes : NO_WAITS,
    unseenNodes: unseenNodes.size > 0 ? unseenNodes : NONE,
    unseenEdges: unseenEdges.size > 0 ? unseenEdges : NONE,
    arrivingNodes: arrivingNodes.size > 0 ? arrivingNodes : NONE,
    arrivingEdges: arrivingEdges.size > 0 ? arrivingEdges : NONE,
  };
}

/** What a shape or a connector is to the build-up at the step being shown. */
export type BuildUpState = 'unseen' | 'arriving' | null;

// Asked by every node and edge selector on every store update while presenting, so the answer is
// kept against the two objects it is worked out from, as `stepContextOf` keeps its own.
const cache = new WeakMap<FlowPlaybackState, WeakMap<DraftDocument, BuildUp | null>>();

/** The build-up at the moment being presented, or `null` when nothing is being built up. */
export function buildUpOf(state: { document: DraftDocument; flowPlayback: FlowPlaybackState }): BuildUp | null {
  const { flowPlayback, document } = state;
  if (!flowPlayback.active || !flowPlayback.flowId) return null;
  let byDocument = cache.get(flowPlayback);
  if (!byDocument) cache.set(flowPlayback, (byDocument = new WeakMap()));
  const known = byDocument.get(document);
  if (known !== undefined) return known;
  const flow: DraftFlow | undefined = playbackFlowOf(document, flowPlayback.flowId, flowPlayback.sequenceNodeId, flowPlayback.walk);
  const built = flow?.buildUp
    ? buildUpAt(resolveFlowSteps(flow, document.edges, document.nodes), document.edges, flowPlayback)
    : null;
  byDocument.set(document, built);
  return built;
}

export function nodeBuildUp(state: { document: DraftDocument; flowPlayback: FlowPlaybackState }, id: string): BuildUpState {
  const built = buildUpOf(state);
  if (!built) return null;
  return built.unseenNodes.has(id) ? 'unseen' : built.arrivingNodes.has(id) ? 'arriving' : null;
}

export function edgeBuildUp(state: { document: DraftDocument; flowPlayback: FlowPlaybackState }, id: string): BuildUpState {
  const built = buildUpOf(state);
  if (!built) return null;
  return built.unseenEdges.has(id) ? 'unseen' : built.arrivingEdges.has(id) ? 'arriving' : null;
}

/** What an arriving shape waits for before it appears, or `null` for one that waits for nothing. */
export function nodeRevealWait(state: { document: DraftDocument; flowPlayback: FlowPlaybackState }, id: string): RevealWait | null {
  return buildUpOf(state)?.waitingNodes.get(id) ?? null;
}

/** Whether an arriving connector waits for the shape it leaves from, which is arriving with it. */
export function edgeRevealLate(state: { document: DraftDocument; flowPlayback: FlowPlaybackState }, id: string): boolean {
  return buildUpOf(state)?.lateEdges.has(id) ?? false;
}
