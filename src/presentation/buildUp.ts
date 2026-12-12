/**
 * Build-up: a flow whose picture arrives as it is told (`DraftFlow.buildUp`).
 *
 * What a step names (its connector and the two shapes it joins, the extra shapes and connectors it
 * lights, the shape it goes inside) is unseen until the telling reaches that step, and stays once
 * reached. Everything no step names is there from the start: it is the context the story is told
 * against. A connector nobody names is context too, but it cannot be drawn to a shape that is not
 * there yet, so it waits for both its ends. A Boundary nobody names is context as well, but it is
 * drawn round what it holds: it waits for the first of its members, and is never there empty.
 *
 * Presentation only, and derived: a pure function of the flow, the room and where the telling is.
 * Nothing here is stored, routed round, laid out, exported or put in a thumbnail, and the editor's
 * lens for the same flow shows everything. Stepping back is the same function asked of an earlier
 * step, which is what makes Back, Home, End and a jump all agree.
 */
import type { PlaybackMoment } from '../document/flow';
import { playbackFlowOf } from '../document/sequenceFlow';
import type { DepthPath } from '../depth/tree';
import type { DraftDocument, DraftEdge, DraftFlow, DraftNode } from '../document/types';
import type { FlowPlaybackState } from '../store/editorStore';
import { firstSteps, flowPlanOf } from './flowPlan';
import { isolationOf } from './isolation';
import { proposedAround, unseenForShow, type Unseen } from './proposedShown';
import { stagingFor } from './scene';
import type { FlowPlaybackStep } from './steps';

// Where it always was, for its callers: the reading itself is the plan's (`flowPlan.ts`).
export { firstSteps };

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
   * the source and then the line). A shape that arrives with no connector waits for nothing, and a
   * Boundary that comes in with its first member waits as long as that member does.
   */
  lateEdges: ReadonlySet<string>;
  waitingNodes: ReadonlyMap<string, RevealWait>;
}

/** What an arriving shape waits for before it appears. */
export type RevealWait = 'line' | 'source-line';

const NONE: ReadonlySet<string> = new Set();
const NOTHING_UNSEEN: Unseen = { nodes: NONE, edges: NONE };
const NO_NODES: readonly DraftNode[] = [];
const NO_WAITS: ReadonlyMap<string, RevealWait> = new Map();

/** There from the start: the step of what nobody names, and of a Boundary that holds any of it. */
const CONTEXT = 0;

/** Which of two waits is over sooner. */
const WAIT_ORDER: Record<RevealWait, number> = { line: 1, 'source-line': 2 };

interface Boundaries {
  /** The step each Boundary no step names comes in at (`CONTEXT` for one there from the start). */
  steps: Map<string, number>;
  members: Map<string, DraftNode[]>;
}

/**
 * When each Boundary no step names comes into the picture: with the first of what it holds, and a
 * Boundary inside it counts by its own members. One that holds anything nobody names, or nothing
 * at all, is there from the start. A Boundary a step does name is not here: it comes in at that
 * step, alone, and what it holds follows its own steps.
 */
function boundariesOf(named: ReadonlyMap<string, number>, nodes: readonly DraftNode[]): Boundaries | null {
  let unnamed = false;
  const members = new Map<string, DraftNode[]>();
  for (const node of nodes) {
    if (node.type === 'group' && !named.has(node.id)) unnamed = true;
    if (!node.parentId) continue;
    const held = members.get(node.parentId);
    if (held) held.push(node);
    else members.set(node.parentId, [node]);
  }
  if (!unnamed) return null;
  const steps = new Map<string, number>();
  const seenAt = (node: DraftNode): number => {
    const own = named.get(node.id);
    if (own !== undefined) return own;
    if (node.type !== 'group') return CONTEXT;
    const known = steps.get(node.id);
    if (known !== undefined) return known;
    // Held as context while its members are asked, so a file that nests two Boundaries in each
    // other answers "from the start" and stops.
    steps.set(node.id, CONTEXT);
    const held = members.get(node.id);
    if (!held) return CONTEXT;
    let at = Number.POSITIVE_INFINITY;
    for (const member of held) at = Math.min(at, seenAt(member));
    steps.set(node.id, at);
    return at;
  };
  for (const node of nodes) if (node.type === 'group') seenAt(node);
  return { steps, members };
}

/**
 * What is unseen, and what has just arrived, with `steps` of a built-up flow told as far as
 * `moment`. The opening has reached nothing, the closing everything. `nodes` is the room, for its
 * Boundaries: without it only what the steps name is asked about.
 */
export function buildUpAt(steps: readonly FlowPlaybackStep[], edges: readonly DraftEdge[], moment: PlaybackMoment, nodes: readonly DraftNode[] = NO_NODES): BuildUp {
  const reached = moment.stage === 'opening' ? 0 : moment.stage === 'closing' ? Number.POSITIVE_INFINITY : moment.step;
  const first = firstSteps(steps);
  const boundaries = first.nodes.size > 0 ? boundariesOf(first.nodes, nodes) : null;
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
  // Before the connectors below: one that ends at a Boundary waits for it like any other shape.
  if (boundaries) {
    for (const [id, step] of boundaries.steps) {
      if (step > reached) unseenNodes.add(id);
      else if (step === reached && step !== CONTEXT) arrivingNodes.add(id);
    }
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
  // A Boundary comes in with the first of its members, not ahead of it: it waits for whichever of
  // those arriving now is there soonest. Inner Boundaries first, since an outer one may wait on one.
  if (boundaries) {
    const waitOf = (id: string): RevealWait | null => {
      let least: RevealWait | undefined;
      for (const member of boundaries.members.get(id) ?? NO_NODES) {
        const own = first.nodes.get(member.id);
        const step = own ?? boundaries.steps.get(member.id) ?? CONTEXT;
        if (step !== reached) continue;
        const wait = own === undefined && member.type === 'group' ? settle(member.id) : (waitingNodes.get(member.id) ?? null);
        if (wait === null) return null;
        if (least === undefined || WAIT_ORDER[wait] < WAIT_ORDER[least]) least = wait;
      }
      return least ?? null;
    };
    const settled = new Map<string, RevealWait | null>();
    const settle = (id: string): RevealWait | null => {
      const known = settled.get(id);
      if (known !== undefined) return known;
      // As in `boundariesOf`: answered before its members are asked, so a loop in the file ends.
      settled.set(id, null);
      const wait = waitOf(id);
      settled.set(id, wait);
      if (wait) waitingNodes.set(id, wait);
      return wait;
    };
    for (const [id, step] of boundaries.steps) if (step === reached && step !== CONTEXT) settle(id);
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

/**
 * What is not in the picture at the moment being presented, and what has just come into it, or
 * `null` when all of the room is.
 *
 * Three things leave something out, by this one means. A flow its author built up
 * (`DraftFlow.buildUp`). A presenter who asked for the flow to unfold, which is the same reading
 * of the same steps, less the opening: nobody wrote this flow to begin on an empty canvas, so it
 * opens on the room like any other and unfolds from the first step. And a presenter who asked for
 * the flow alone (`isolation.ts`), while a step is told: the opening and the closing show the
 * room it happens in, and a step that is a view of the diagram shows the diagram.
 */
export function buildUpOf(state: { document: DraftDocument; flowPlayback: FlowPlaybackState; path?: DepthPath; outer?: DraftDocument | null }): BuildUp | null {
  const { flowPlayback, document } = state;
  if (!flowPlayback.active || !flowPlayback.flowId) return null;
  let byDocument = cache.get(flowPlayback);
  if (!byDocument) cache.set(flowPlayback, (byDocument = new WeakMap()));
  const known = byDocument.get(document);
  if (known !== undefined) return known;
  const flow: DraftFlow | undefined = playbackFlowOf(document, flowPlayback.flowId, flowPlayback.sequenceNodeId, flowPlayback.walk);
  // A step may show the design as it is: what is drawn as proposed is unseen at that step, by the
  // same means as what a built-up telling has not reached (`proposedShown.ts`).
  const staging = stagingFor(flow, flowPlayback);
  const plan = flow && (staging !== 'spotlight' || flow.steps.some((step) => step.show === 'existing')) ? flowPlanOf(flow, document.edges, document.nodes) : undefined;
  const steps = plan?.steps;
  const at = steps && !flowPlayback.stage ? steps[flowPlayback.step - 1] : undefined;
  // What the step lights stays in the picture: its connector, that connector's ends and its extras.
  const asItIs = at?.show === 'existing'
    ? unseenForShow(at.show, document.nodes, document.edges, proposedAround(state), {
        nodes: [...at.edges.flatMap((edge) => [edge.source, edge.target]), ...at.extraNodes.map((node) => node.id)],
        edges: at.edges.map((edge) => edge.id),
      })
    : NOTHING_UNSEEN;
  const unfolding = staging === 'unfold' && (flow?.buildUp === true || flowPlayback.stage !== 'opening');
  let built = unfolding && steps ? buildUpAt(steps, document.edges, flowPlayback, document.nodes) : null;
  if (asItIs.nodes.size > 0 || asItIs.edges.size > 0) built = withUnseen(built, asItIs);
  if (staging === 'isolation' && plan && at && !at.scene) {
    const apart = isolationOf(plan, document.nodes, document.edges);
    if (apart.nodes.size > 0 || apart.edges.size > 0) built = withUnseen(built, apart);
  }
  byDocument.set(document, built);
  return built;
}

/** `built` (or nothing built up) with `unseen` unseen as well: neither arriving nor waiting for anything. */
function withUnseen(built: BuildUp | null, unseen: Unseen): BuildUp {
  const unseenNodes = new Set([...(built?.unseenNodes ?? NONE), ...unseen.nodes]);
  const unseenEdges = new Set([...(built?.unseenEdges ?? NONE), ...unseen.edges]);
  const without = (set: ReadonlySet<string> | undefined, gone: ReadonlySet<string>) => (set && set.size > 0 ? new Set([...set].filter((id) => !gone.has(id))) : NONE);
  return {
    unseenNodes,
    unseenEdges,
    arrivingNodes: without(built?.arrivingNodes, unseen.nodes),
    arrivingEdges: without(built?.arrivingEdges, unseen.edges),
    lateEdges: without(built?.lateEdges, unseen.edges),
    waitingNodes: built ? new Map([...built.waitingNodes].filter(([id]) => !unseen.nodes.has(id))) : NO_WAITS,
  };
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

type Selection = { nodes: string[]; edges: string[] };

/**
 * `selection` less what a built-up telling has not reached. While one is followed (presenting, or
 * a collaborator following along while still editing) what is unseen is not there to point at, so
 * no gesture that picks several things at once (a marquee, Select all) may pick it either. The
 * same object when nothing is left out, so a caller comparing selections sees no change.
 */
export function pickable(built: BuildUp | null, selection: Selection): Selection {
  if (!built || (built.unseenNodes.size === 0 && built.unseenEdges.size === 0)) return selection;
  const nodes = selection.nodes.filter((id) => !built.unseenNodes.has(id));
  const edges = selection.edges.filter((id) => !built.unseenEdges.has(id));
  return nodes.length === selection.nodes.length && edges.length === selection.edges.length ? selection : { nodes, edges };
}

type Telling = Pick<FlowPlaybackState, 'active' | 'flowId' | 'step' | 'stage' | 'outer'>;

/**
 * Whether the telling got from `before` to `after` by stepping on across a room change: into the
 * shape the step being told goes inside, or back out of one to the step after. Coming back out
 * onto the step that went inside is a step back, and so is not; nor is anything within one room.
 *
 * What a walkthrough's landing is judged by: a room mounts already in the state of the step it
 * lands on, so "this has just come into the picture" cannot be seen in the room itself, only in
 * how the telling got there (`canvas/buildUpArrival.ts`).
 */
export function steppedOnInto(before: Telling, after: Telling): boolean {
  if (!before.active || !after.active) return false;
  const waited = before.outer?.length ?? 0;
  const waiting = after.outer?.length ?? 0;
  if (waiting === waited + 1) {
    // Only stepping on goes inside, and what it leaves waiting is the step it was told from.
    const frame = after.outer![waiting - 1]!;
    return frame.flowId === before.flowId && frame.step === before.step;
  }
  if (waiting === waited - 1) {
    const frame = before.outer![waited - 1]!;
    // The closing shows everything already: nothing arrives with it.
    return after.flowId === frame.flowId && after.stage === undefined && after.step > frame.step;
  }
  return false;
}
