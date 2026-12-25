/**
 * Flows: named, ordered walkthroughs of existing connectors.
 *
 * Generalizes the old single-track "sequence" concept (one document-wide
 * numbered walkthrough, kept as `DraftEdge.sequence`) into any number of
 * named, independent walkthroughs that can share or diverge on the same
 * connectors. Order comes from a step's position within a flow's `steps`
 * array, never a field on the edge — that is what lets one connector belong
 * to several flows, at different positions, at the same time.
 *
 * A flow does not duplicate node or edge data; a step only ever references an
 * edge id. Presentation Mode reads exactly this list.
 */
import { createId } from './ids';
import { LIMITS } from './limits';
import type { Accent, DraftDocument, DraftEdge, DraftFlow, DraftFlowStep, DraftStepEnter, DraftStepFrame, DraftViewport, StepShow } from './types';

export interface CreateFlowInput {
  title?: string;
  id?: string;
}

export function createFlow(input: CreateFlowInput = {}): DraftFlow {
  return {
    id: input.id ?? createId('f'),
    title: (input.title?.trim() || 'Untitled flow').slice(0, LIMITS.maxFlowTitleLength),
    steps: [],
  };
}

export function findFlow(doc: DraftDocument, flowId: string): DraftFlow | undefined {
  return doc.flows.find((flow) => flow.id === flowId);
}

const DEFAULT_FLOW_TITLE = 'Untitled flow';

/**
 * The default title for a flow created without one: `Untitled flow`, then `Untitled flow 2`, …
 * — the first not already taken. A run of identically-named "Untitled flow"s is indistinguishable
 * in every picker (Flows panel, palette, connector chip), and since a new flow is meant to be renamed
 * in the same motion as creating it, the number only ever matters for the ones a user abandons.
 */
export function nextFlowTitle(doc: DraftDocument): string {
  const taken = new Set(doc.flows.map((flow) => flow.title));
  if (!taken.has(DEFAULT_FLOW_TITLE)) return DEFAULT_FLOW_TITLE;
  for (let n = 2; ; n += 1) {
    const candidate = `${DEFAULT_FLOW_TITLE} ${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * Whether the flow lights anything up: some step still resolves to a live connector (primary or
 * extra) or a spotlit node. A brand-new flow, or one whose every member has since been deleted,
 * has nothing to show — so it is no lens (selecting it must not dim the whole diagram) and
 * nothing to present. `pruneFlowSteps` keeps dangling references out of a saved document, but a
 * freshly created flow is legitimately empty, which is the case this exists for.
 */
export function flowHasMembers(doc: DraftDocument, flow: DraftFlow): boolean {
  if (flow.steps.length === 0) return false;
  // Asked by every node and edge selector on every store update while a flow is selected, so the
  // answer is cached against the exact (steps, edges, nodes) arrays it was computed from.
  const byEdges = memoLevel(hasMembersCache, flow.steps, () => new WeakMap<readonly DraftEdge[], WeakMap<readonly unknown[], boolean>>());
  const byNodes = memoLevel(byEdges, doc.edges, () => new WeakMap<readonly unknown[], boolean>());
  const cached = byNodes.get(doc.nodes);
  if (cached !== undefined) return cached;
  const edgeIds = idsOf(doc.edges);
  const nodeIds = idsOf(doc.nodes);
  const result = flow.steps.some(
    (step) =>
      (step.edgeId !== undefined && edgeIds.has(step.edgeId)) ||
      step.extraEdgeIds?.some((id) => edgeIds.has(id)) ||
      step.extraNodeIds?.some((id) => nodeIds.has(id)) ||
      (step.enter !== undefined && nodeIds.has(step.enter.nodeId)),
  );
  byNodes.set(doc.nodes, result);
  return result;
}

/** The ids in one nodes or edges array, shared by every flow asking about it: a drag makes a new
 *  `nodes` array each frame, and every flow built its own sets of every id again. */
const idsCache = new WeakMap<readonly { id: string }[], ReadonlySet<string>>();

function idsOf(items: readonly { id: string }[]): ReadonlySet<string> {
  return memoLevel(idsCache, items, () => new Set(items.map((item) => item.id)));
}

const hasMembersCache = new WeakMap<
  readonly DraftFlowStep[],
  WeakMap<readonly DraftEdge[], WeakMap<readonly unknown[], boolean>>
>();

function memoLevel<K extends object, V>(cache: WeakMap<K, V>, key: K, create: () => V): V {
  let value = cache.get(key);
  if (value === undefined) cache.set(key, (value = create()));
  return value;
}

/** Every 1-based step position of each connector a flow's steps reference, in order. A connector
 *  can come back at a later step (as that step's main connector or an extra one), and it's active
 *  there too. */
const edgePositionsCache = new WeakMap<readonly DraftFlowStep[], Map<string, number[]>>();

function edgePositionsOf(steps: readonly DraftFlowStep[]): Map<string, number[]> {
  return memoLevel(edgePositionsCache, steps, () => {
    const positions = new Map<string, number[]>();
    const add = (id: string, position: number) => {
      const list = positions.get(id);
      if (!list) positions.set(id, [position]);
      else if (list[list.length - 1] !== position) list.push(position);
    };
    steps.forEach((step, index) => {
      if (step.edgeId !== undefined) add(step.edgeId, index + 1);
      for (const id of step.extraEdgeIds ?? []) add(id, index + 1);
    });
    return positions;
  });
}

/**
 * Every step position that lights each node up — as an endpoint of a member connector, or by name
 * in a frame step's `extraNodeIds`. Built once per (steps, edges) pair so each node's tier is a
 * lookup instead of a scan over every edge.
 */
const nodeStepCache = new WeakMap<readonly DraftFlowStep[], WeakMap<readonly DraftEdge[], Map<string, number[]>>>();

function nodeStepsOf(steps: readonly DraftFlowStep[], edges: readonly DraftEdge[]): Map<string, number[]> {
  const byEdges = memoLevel(nodeStepCache, steps, () => new WeakMap<readonly DraftEdge[], Map<string, number[]>>());
  return memoLevel(byEdges, edges, () => {
    const positions = new Map<string, number[]>();
    const add = (nodeId: string, position: number) => {
      const list = positions.get(nodeId);
      if (list) list.push(position);
      else positions.set(nodeId, [position]);
    };
    const edgePositions = edgePositionsOf(steps);
    for (const edge of edges) {
      for (const position of edgePositions.get(edge.id) ?? []) {
        add(edge.source, position);
        if (edge.target !== edge.source) add(edge.target, position);
      }
    }
    steps.forEach((step, index) => {
      for (const id of step.extraNodeIds ?? []) add(id, index + 1);
      // The shape a step goes inside is lit by that step, like one it names outright.
      if (step.enter && !step.extraNodeIds?.includes(step.enter.nodeId)) add(step.enter.nodeId, index + 1);
    });
    return positions;
  });
}

/**
 * Whether a step has anything left to show: a connector, a shape, a view of its own, a shape to go
 * inside, or one to take down. A step that loses all of it to a deletion goes with what it was
 * about, its words included (`pruneFlowSteps`).
 */
export function stepShowsSomething(step: DraftFlowStep): boolean {
  return Boolean(
    step.edgeId || step.extraEdgeIds?.length || step.extraNodeIds?.length || step.viewport || step.frame || step.enter || step.down?.length,
  );
}

/**
 * Whether a step names nothing and still has something to say: a caption, or a presenter's note. It
 * is told over the diagram as it stands. Taking the last shape off a step leaves one, and it used
 * to be in the panel until the diagram was opened again, then gone with what was written in it.
 */
export function stepIsOnlyWords(step: DraftFlowStep): boolean {
  return !stepShowsSomething(step) && Boolean(step.caption?.trim() || step.note?.trim());
}

/** Whether presenting the flow would show at least one step — `flowHasMembers`, or a step that
 *  shows a view of its own (a scene with nothing but a `frame`, or an older pinned `viewport`,
 *  still plays), takes something down, or is only words. Mirrors `resolveFlowStep`'s non-null rule
 *  in `presentation/steps.ts`. */
export function flowIsPlayable(doc: DraftDocument, flow: DraftFlow): boolean {
  return flowHasMembers(doc, flow) || flow.steps.some((step) =>
    step.viewport !== undefined || step.frame !== undefined || stepIsOnlyWords(step) || Boolean(step.down?.some((id) => idsOf(doc.nodes).has(id))));
}

/**
 * 1-based position of an edge within a flow's steps, or `undefined` if it
 * isn't referenced by any — whether as a step's primary connector or one of
 * its `extraEdgeIds`. Every edge a step highlights gets the same step
 * number and the same explain tier; there is no primary/secondary
 * distinction once a step is active.
 */
export function stepIndexOf(flow: DraftFlow | undefined, edgeId: string): number | undefined {
  if (!flow) return undefined;
  return edgePositionsOf(flow.steps).get(edgeId)?.[0];
}

/** An edge's tier at `step`, counting every step it appears in — see `explainEdgeTier`. */
export function edgeTierAt(flow: DraftFlow | undefined, edgeId: string, step: number): ExplainTier {
  let best: ExplainTier = 'hidden';
  for (const position of (flow && edgePositionsOf(flow.steps).get(edgeId)) ?? []) {
    const tier = explainEdgeTier(position, step);
    if (tier === 'active') return 'active';
    if (tier === 'shown') best = 'shown';
  }
  return best;
}

/**
 * Presentation Mode's three visual tiers: the step being explained right
 * now, a step already covered (kept visible but subdued, so the audience can
 * see how the path got here), or one not reached yet (dimmed the same as
 * anything outside the flow entirely).
 */
export type ExplainTier = 'active' | 'shown' | 'hidden';

/** A position outside the flow (or no flow selected at all) is always `hidden`. */
export function explainEdgeTier(position: number | undefined, step: number): ExplainTier {
  if (typeof position !== 'number') return 'hidden';
  if (position === step) return 'active';
  return position < step ? 'shown' : 'hidden';
}

/**
 * A node's tier is the most-lit tier among every step that lights it up —
 * either as an endpoint of one of the flow's edges, or by name in a "frame"
 * step's `extraNodeIds`. A node on both an already-shown step and an
 * untouched one still reads as `shown`.
 */
export function explainNodeTier(
  flow: DraftFlow | undefined,
  edges: readonly DraftEdge[],
  nodeId: string,
  step: number,
): ExplainTier {
  if (!flow) return 'hidden';
  let best: ExplainTier = 'hidden';
  for (const position of nodeStepsOf(flow.steps, edges).get(nodeId) ?? []) {
    const tier = explainEdgeTier(position, step);
    if (tier === 'active') return 'active';
    if (tier === 'shown') best = 'shown';
  }
  return best;
}

/**
 * Where a presentation is, as far as tiers are concerned: a numbered step, or one of the two
 * overview moments around the steps (the opening before step 1, the closing after the last). In an
 * overview every member of the flow is lit at once as one path — `'shown'` — and nothing is
 * `'active'`, because no single interaction is being explained yet (or any more). Mirrors
 * `FlowPlaybackState` in `store/editorStore.ts` without importing it: this module stays a model.
 */
export interface PlaybackMoment {
  step: number;
  stage?: 'opening' | 'closing';
}

/** `edgeTierAt`, aware of the opening and closing overviews. */
export function edgeTierInPlayback(flow: DraftFlow | undefined, edgeId: string, moment: PlaybackMoment): ExplainTier {
  if (moment.stage) return lensEdgeTier(flow, edgeId) === 'member' ? 'shown' : 'hidden';
  return edgeTierAt(flow, edgeId, moment.step);
}

/** `explainNodeTier`, aware of the opening and closing overviews. */
export function nodeTierInPlayback(
  flow: DraftFlow | undefined,
  edges: readonly DraftEdge[],
  nodeId: string,
  moment: PlaybackMoment,
): ExplainTier {
  if (moment.stage) return lensNodeTier(flow, edges, nodeId) === 'member' ? 'shown' : 'hidden';
  return explainNodeTier(flow, edges, nodeId, moment.step);
}

/**
 * The lens's two tiers: a connector is either part of the currently-inspected
 * flow or it isn't. Deliberately distinct from `ExplainTier`: that type is
 * step-progression-based ("explained yet, explaining now, not yet reached")
 * and only meaningful once a flow is actively being *presented*. Merely
 * *selecting* a flow to inspect it has no "current step" — every member of
 * the flow is equally part of the story, so a binary membership check is the
 * right primitive, not a degenerate case of the three-tier one.
 */
export type LensTier = 'member' | 'dimmed';

/** A connector's lens tier for the given flow — `'dimmed'` if no flow is given. */
export function lensEdgeTier(flow: DraftFlow | undefined, edgeId: string): LensTier {
  if (!flow) return 'dimmed';
  return stepIndexOf(flow, edgeId) !== undefined ? 'member' : 'dimmed';
}

/** A node's lens tier: `'member'` if it touches a member edge, or is spotlit
 *  by a "frame" step's `extraNodeIds`, for the given flow. */
export function lensNodeTier(flow: DraftFlow | undefined, edges: readonly DraftEdge[], nodeId: string): LensTier {
  if (!flow) return 'dimmed';
  return nodeStepsOf(flow.steps, edges).has(nodeId) ? 'member' : 'dimmed';
}

/** Ids of every node the flow lens marks 'member' for the given flow — used to scope
 *  fit-to-view to just a flow's shapes instead of the whole canvas. */
export function flowMemberNodeIds(doc: DraftDocument, flow: DraftFlow): string[] {
  return doc.nodes.filter((n) => lensNodeTier(flow, doc.edges, n.id) === 'member').map((n) => n.id);
}

function withFlows(doc: DraftDocument, flows: DraftFlow[]): DraftDocument {
  return flows === doc.flows ? doc : { ...doc, flows };
}

export function addFlow(doc: DraftDocument, flow: DraftFlow): DraftDocument {
  if (doc.flows.length >= LIMITS.maxFlows) return doc;
  return withFlows(doc, [...doc.flows, flow]);
}

export function renameFlow(doc: DraftDocument, flowId: string, title: string): DraftDocument {
  const trimmed = title.trim().slice(0, LIMITS.maxFlowTitleLength) || 'Untitled flow';
  let changed = false;
  const flows = doc.flows.map((flow) => {
    if (flow.id !== flowId || flow.title === trimmed) return flow;
    changed = true;
    return { ...flow, title: trimmed };
  });
  return changed ? withFlows(doc, flows) : doc;
}

export function deleteFlow(doc: DraftDocument, flowId: string): DraftDocument {
  const existed = doc.flows.some((flow) => flow.id === flowId);
  // A flow naming this one as its `variantOf` would otherwise dangle — cleared back to a plain,
  // unrelated flow rather than left pointing at nothing.
  let orphaned = false;
  const flows = doc.flows
    .filter((flow) => flow.id !== flowId)
    .map((flow) => {
      if (flow.variantOf !== flowId) return flow;
      orphaned = true;
      const next = { ...flow };
      delete next.variantOf;
      return next;
    });
  return existed || orphaned ? withFlows(doc, flows) : doc;
}

/**
 * Sets, or clears (`undefined`), which flow this is a variant of — e.g. a "Payment — failure path"
 * naming "Payment"'s id, so a failure walkthrough is a labelled alternative rather than an unrelated
 * flow with a similar name. Refuses (no-op) a self-link, a target that doesn't exist in this room, a
 * target that is itself already a variant, or a flow that already has variants of its own:
 * hub-and-spoke by construction, so nothing here ever has to walk a chain to detect a cycle.
 */
export function setFlowVariantOf(doc: DraftDocument, flowId: string, variantOf: string | undefined): DraftDocument {
  const flow = findFlow(doc, flowId);
  if (!flow || flow.variantOf === variantOf) return doc;
  if (variantOf !== undefined) {
    if (variantOf === flowId) return doc;
    const target = findFlow(doc, variantOf);
    if (!target || target.variantOf !== undefined) return doc;
    if (doc.flows.some((f) => f.variantOf === flowId)) return doc;
  }
  const next = { ...flow };
  if (variantOf) next.variantOf = variantOf;
  else delete next.variantOf;
  return withFlows(
    doc,
    doc.flows.map((f) => (f.id === flowId ? next : f)),
  );
}

/** Sets, or clears (`undefined`), a flow's lens accent — see `DraftFlow.accent`. */
export function setFlowAccent(doc: DraftDocument, flowId: string, accent: Accent | undefined): DraftDocument {
  const flow = findFlow(doc, flowId);
  if (!flow || flow.accent === accent) return doc;
  const next = { ...flow };
  if (accent) next.accent = accent;
  else delete next.accent;
  return withFlows(
    doc,
    doc.flows.map((f) => (f.id === flowId ? next : f)),
  );
}

/** Appends an existing connector to the end of a flow. No-op if it's already a step of that flow. */
export function addStepToFlow(
  doc: DraftDocument,
  flowId: string,
  edgeId: string,
  caption?: string,
): DraftDocument {
  const flow = findFlow(doc, flowId);
  if (!flow || !doc.edges.some((e) => e.id === edgeId)) return doc;
  if (stepIndexOf(flow, edgeId) !== undefined) return doc;
  if (flow.steps.length >= LIMITS.maxStepsPerFlow) return doc;

  const step: DraftFlowStep = { id: createId('fs'), edgeId };
  if (caption?.trim()) step.caption = caption.trim().slice(0, LIMITS.maxLabelLength);

  return withFlows(
    doc,
    doc.flows.map((f) => (f.id === flowId ? { ...f, steps: [...f.steps, step] } : f)),
  );
}

export function removeStepFromFlow(doc: DraftDocument, flowId: string, stepId: string): DraftDocument {
  const flow = findFlow(doc, flowId);
  if (!flow) return doc;
  const steps = flow.steps.filter((s) => s.id !== stepId);
  if (steps.length === flow.steps.length) return doc;
  return withFlows(doc, doc.flows.map((f) => (f.id === flowId ? { ...f, steps } : f)));
}

/** One trace is an atomic edit: invalid or overflowing input cannot leave a partial story. */
export function appendFlowTrace(doc: DraftDocument, flow: DraftFlow, edgeIds: readonly string[]): DraftDocument {
  const existing = findFlow(doc, flow.id);
  const target = existing ?? flow;
  const ids = [...new Set(edgeIds)].filter((id) => stepIndexOf(target, id) === undefined);
  if (!ids.length || ids.some((id) => !doc.edges.some((edge) => edge.id === id))) return doc;
  if (target.steps.length + ids.length > LIMITS.maxStepsPerFlow) return doc;
  if (!existing && doc.flows.length >= LIMITS.maxFlows) return doc;
  const next = { ...target, steps: [...target.steps, ...ids.map((edgeId) => ({ id: createId('fs'), edgeId }))] };
  return withFlows(doc, existing ? doc.flows.map((item) => item.id === flow.id ? next : item) : [...doc.flows, next]);
}

/** Moves a step one position earlier or later, swapping with its neighbor. */
export function moveStepInFlow(
  doc: DraftDocument,
  flowId: string,
  stepId: string,
  direction: -1 | 1,
): DraftDocument {
  const flow = findFlow(doc, flowId);
  if (!flow) return doc;
  const from = flow.steps.findIndex((s) => s.id === stepId);
  const to = from + direction;
  if (from === -1 || to < 0 || to >= flow.steps.length) return doc;

  const steps = [...flow.steps];
  [steps[from], steps[to]] = [steps[to]!, steps[from]!];
  return withFlows(doc, doc.flows.map((f) => (f.id === flowId ? { ...f, steps } : f)));
}

export function updateFlowStepCaption(
  doc: DraftDocument,
  flowId: string,
  stepId: string,
  caption: string,
): DraftDocument {
  const flow = findFlow(doc, flowId);
  if (!flow) return doc;
  const trimmed = caption.trim().slice(0, LIMITS.maxLabelLength);
  let changed = false;
  const steps = flow.steps.map((step) => {
    if (step.id !== stepId) return step;
    if ((step.caption ?? '') === trimmed) return step;
    changed = true;
    if (!trimmed) {
      const { caption: _drop, ...rest } = step;
      return rest;
    }
    return { ...step, caption: trimmed };
  });
  return changed ? withFlows(doc, doc.flows.map((f) => (f.id === flowId ? { ...f, steps } : f))) : doc;
}

function updateStep(
  doc: DraftDocument,
  flowId: string,
  stepId: string,
  update: (step: DraftFlowStep) => DraftFlowStep,
): DraftDocument {
  const flow = findFlow(doc, flowId);
  if (!flow) return doc;
  let changed = false;
  const steps = flow.steps.map((step) => {
    if (step.id !== stepId) return step;
    const next = update(step);
    if (next === step) return step;
    changed = true;
    return next;
  });
  return changed ? withFlows(doc, doc.flows.map((f) => (f.id === flowId ? { ...f, steps } : f))) : doc;
}

/** Adds a node to a step's `extraNodeIds` — spotlighting it beyond whatever
 *  its primary connector's own endpoints already cover. No-op if the node
 *  doesn't exist, is already a member, or the step is at the cap. */
export function addStepExtraNode(
  doc: DraftDocument,
  flowId: string,
  stepId: string,
  nodeId: string,
): DraftDocument {
  if (!doc.nodes.some((n) => n.id === nodeId)) return doc;
  return updateStep(doc, flowId, stepId, (step) => {
    const extraNodeIds = step.extraNodeIds ?? [];
    if (extraNodeIds.includes(nodeId) || extraNodeIds.length >= LIMITS.maxExtraMembersPerStep) return step;
    return { ...step, extraNodeIds: [...extraNodeIds, nodeId] };
  });
}

export function removeStepExtraNode(
  doc: DraftDocument,
  flowId: string,
  stepId: string,
  nodeId: string,
): DraftDocument {
  return updateStep(doc, flowId, stepId, (step) => {
    if (!step.extraNodeIds?.includes(nodeId)) return step;
    const extraNodeIds = step.extraNodeIds.filter((id) => id !== nodeId);
    const next = { ...step };
    if (extraNodeIds.length > 0) next.extraNodeIds = extraNodeIds;
    else delete next.extraNodeIds;
    return next;
  });
}

/** Adds a connector to a step's `extraEdgeIds`, beyond its primary `edgeId`. */
export function addStepExtraEdge(
  doc: DraftDocument,
  flowId: string,
  stepId: string,
  edgeId: string,
): DraftDocument {
  if (!doc.edges.some((e) => e.id === edgeId)) return doc;
  return updateStep(doc, flowId, stepId, (step) => {
    if (step.edgeId === edgeId) return step;
    const extraEdgeIds = step.extraEdgeIds ?? [];
    if (extraEdgeIds.includes(edgeId) || extraEdgeIds.length >= LIMITS.maxExtraMembersPerStep) return step;
    return { ...step, extraEdgeIds: [...extraEdgeIds, edgeId] };
  });
}

export function removeStepExtraEdge(
  doc: DraftDocument,
  flowId: string,
  stepId: string,
  edgeId: string,
): DraftDocument {
  return updateStep(doc, flowId, stepId, (step) => {
    if (!step.extraEdgeIds?.includes(edgeId)) return step;
    const extraEdgeIds = step.extraEdgeIds.filter((id) => id !== edgeId);
    const next = { ...step };
    if (extraEdgeIds.length > 0) next.extraEdgeIds = extraEdgeIds;
    else delete next.extraEdgeIds;
    return next;
  });
}

/** Sets, or clears (absent), whether the flow is built up as it is told — see `DraftFlow.buildUp`. */
export function setFlowBuildUp(doc: DraftDocument, flowId: string, buildUp: boolean): DraftDocument {
  const flow = findFlow(doc, flowId);
  if (!flow || (flow.buildUp === true) === buildUp) return doc;
  const next = { ...flow };
  if (buildUp) next.buildUp = true;
  else delete next.buildUp;
  return withFlows(
    doc,
    doc.flows.map((f) => (f.id === flowId ? next : f)),
  );
}

/** A frame as the file keeps it: finite, a real size, inside the coordinate limits. `undefined`
 *  for one that shows nothing. Shared with validation, so a frame is the same thing wherever it
 *  comes from. */
export function cleanStepFrame(frame: { x?: unknown; y?: unknown; width?: unknown; height?: unknown }): DraftStepFrame | undefined {
  const { x, y, width, height } = frame;
  if (![x, y, width, height].every((value) => typeof value === 'number' && Number.isFinite(value))) return undefined;
  if ((width as number) < MIN_FRAME_SIZE || (height as number) < MIN_FRAME_SIZE) return undefined;
  const within = (value: number) => Math.min(LIMITS.maxCoordinate, Math.max(-LIMITS.maxCoordinate, value));
  return {
    x: within(x as number),
    y: within(y as number),
    width: Math.min(MAX_FRAME_SIZE, width as number),
    height: Math.min(MAX_FRAME_SIZE, height as number),
  };
}

/** Smaller than the smallest shape is a point, not a picture. */
const MIN_FRAME_SIZE = LIMITS.minNodeSize;
/** A frame may take in the whole coordinate space, and no more. */
const MAX_FRAME_SIZE = LIMITS.maxCoordinate * 2;

/** What a new scene step shows — see `addSceneStep`. */
export interface SceneStepInput {
  frame?: DraftStepFrame;
  extraNodeIds?: readonly string[];
  extraEdgeIds?: readonly string[];
}

/**
 * Appends a step with no connector of its own: a view of the room (`frame`), some shapes and
 * connectors lit together, or both. Unlike `addStepToFlow`, nothing here leads the step, so the
 * one-connector-leads-one-step rule does not apply: a connector may be lit by any number of these.
 * No-op when nothing it names exists and it shows no view, or the flow is full.
 */
export function addSceneStep(doc: DraftDocument, flowId: string, scene: SceneStepInput): DraftDocument {
  const flow = findFlow(doc, flowId);
  if (!flow || flow.steps.length >= LIMITS.maxStepsPerFlow) return doc;
  const nodeIds = idsOf(doc.nodes);
  const edgeIds = idsOf(doc.edges);
  const unique = (ids: readonly string[] | undefined, known: ReadonlySet<string>) =>
    [...new Set(ids ?? [])].filter((id) => known.has(id)).slice(0, LIMITS.maxExtraMembersPerStep);
  const extraNodeIds = unique(scene.extraNodeIds, nodeIds);
  const extraEdgeIds = unique(scene.extraEdgeIds, edgeIds);
  const frame = scene.frame ? cleanStepFrame(scene.frame) : undefined;
  if (!frame && extraNodeIds.length === 0 && extraEdgeIds.length === 0) return doc;

  const step: DraftFlowStep = { id: createId('fs') };
  if (extraEdgeIds.length > 0) step.extraEdgeIds = extraEdgeIds;
  if (extraNodeIds.length > 0) step.extraNodeIds = extraNodeIds;
  if (frame) step.frame = frame;
  return withFlows(
    doc,
    doc.flows.map((f) => (f.id === flowId ? { ...f, steps: [...f.steps, step] } : f)),
  );
}

/**
 * Sets, or clears (`undefined`), the part of the room a step shows. A frame takes the place of an
 * older pinned `viewport`: the step has one view of its own, never two. Clearing takes both away,
 * which is what "let the camera frame this step itself" has always meant; a step left with
 * nothing to show (a scene that was only its view) is kept as it is rather than emptied.
 */
export function setStepFrame(
  doc: DraftDocument,
  flowId: string,
  stepId: string,
  frame: DraftStepFrame | undefined,
): DraftDocument {
  const cleaned = frame ? cleanStepFrame(frame) : undefined;
  if (frame && !cleaned) return doc;
  return updateStep(doc, flowId, stepId, (step) => {
    const { viewport: _viewport, frame: before, ...rest } = step;
    if (cleaned) {
      if (!step.viewport && before && before.x === cleaned.x && before.y === cleaned.y && before.width === cleaned.width && before.height === cleaned.height) return step;
      return { ...rest, frame: cleaned };
    }
    if (!step.viewport && !before) return step;
    return stepShowsSomething(rest) ? rest : step;
  });
}

/** Sets, or clears (empty), what the presenter wants to remember to say at a step. */
export function updateFlowStepNote(doc: DraftDocument, flowId: string, stepId: string, note: string): DraftDocument {
  const trimmed = note.trim().slice(0, LIMITS.maxStepNoteLength);
  return updateStep(doc, flowId, stepId, (step) => {
    if ((step.note ?? '') === trimmed) return step;
    if (!trimmed) {
      const { note: _drop, ...rest } = step;
      return rest;
    }
    return { ...step, note: trimmed };
  });
}

/** Sets, or clears (`undefined`), what of a proposed change a step shows while presenting — see `DraftFlowStep.show`. */
export function setStepShow(doc: DraftDocument, flowId: string, stepId: string, show: StepShow | undefined): DraftDocument {
  return updateStep(doc, flowId, stepId, (step) => {
    if (step.show === show) return step;
    if (show) return { ...step, show };
    const { show: _drop, ...rest } = step;
    return rest;
  });
}

/**
 * Sets, or clears (`undefined` or none), what a step takes down while it is told: shapes and
 * Boundaries of this room, each once, in the order given (`DraftFlowStep.down`). An id that names
 * nothing here is left out; whether a thing can be taken down is the caller's to know
 * (`traffic`'s `mayTakeDown`), as it is for a walk.
 */
export function setStepDown(doc: DraftDocument, flowId: string, stepId: string, ids: readonly string[] | undefined): DraftDocument {
  const here = idsOf(doc.nodes);
  const down = [...new Set(ids ?? [])].filter((id) => here.has(id)).slice(0, LIMITS.maxStepDown);
  return updateStep(doc, flowId, stepId, (step) => {
    if ((step.down ?? []).join('\u0000') === down.join('\u0000')) return step;
    if (down.length > 0) return { ...step, down };
    const { down: _drop, ...rest } = step;
    return rest;
  });
}

/**
 * Sets, or clears (`undefined`), the shape a step goes inside. The shape must be one of this room;
 * whether it can hold an inside is the caller's to know (`depth/tree.ts`), as it is for Look inside.
 * `flowId` names a flow of the room inside and is kept as given: that room is not this one's to read.
 * Clearing is refused for a step that would then show nothing.
 */
export function setStepEnter(
  doc: DraftDocument,
  flowId: string,
  stepId: string,
  enter: DraftStepEnter | undefined,
): DraftDocument {
  if (enter && !doc.nodes.some((node) => node.id === enter.nodeId)) return doc;
  return updateStep(doc, flowId, stepId, (step) => {
    if (enter) {
      if (step.enter?.nodeId === enter.nodeId && step.enter.flowId === enter.flowId) return step;
      return { ...step, enter: enter.flowId ? { nodeId: enter.nodeId, flowId: enter.flowId } : { nodeId: enter.nodeId } };
    }
    if (!step.enter) return step;
    const { enter: _drop, ...rest } = step;
    // The shape was what the step was about: left lit, so the step is still one.
    if (!stepShowsSomething(rest)) return { ...rest, extraNodeIds: [step.enter.nodeId] };
    return rest;
  });
}

/** Sets, or clears (`undefined`), a step's explicit playback viewport. */
export function setStepViewport(
  doc: DraftDocument,
  flowId: string,
  stepId: string,
  viewport: DraftViewport | undefined,
): DraftDocument {
  return updateStep(doc, flowId, stepId, (step) => {
    if (viewport) return { ...step, viewport };
    if (!step.viewport) return step;
    const { viewport: _drop, ...rest } = step;
    return rest;
  });
}

/**
 * Rewrites every step that names `edgeId` to name `replacementEdgeIds` instead — for a connector
 * being replaced by a chain (inserting a worker between two nodes splits `A → B` into `A → W`,
 * `W → B`). A step whose primary connector it was keeps the first replacement and gets one new
 * step per remaining replacement spliced in right after it, so the story reads `A → W`, `W → B`
 * where it used to read `A → B`; a step listing it as an extra gets all replacements in place.
 * Without this, `removeElements` prunes the step and the flow silently loses a beat. Respects the
 * per-flow step and per-step extra-member caps; no-op if `edgeId` is in no flow.
 */
export function spliceEdgeInFlows(
  doc: DraftDocument,
  edgeId: string,
  replacementEdgeIds: readonly string[],
): DraftDocument {
  if (replacementEdgeIds.length === 0 || doc.flows.length === 0) return doc;
  let docChanged = false;
  const flows = doc.flows.map((flow) => {
    if (stepIndexOf(flow, edgeId) === undefined) return flow;
    const steps: DraftFlowStep[] = [];
    // A connector may lead at most one step per flow (validation repairs a repeat away on the next
    // load). Splicing several members onto one shared trunk — Convert to junction — would
    // otherwise write that trunk once per member, so a replacement that already leads a step is
    // skipped rather than repeated.
    const leading = new Set(flow.steps.flatMap((step) => (step.edgeId && step.edgeId !== edgeId ? [step.edgeId] : [])));
    // Budgeted against the whole flow, not the steps written so far — the originals still
    // to come would otherwise push a near-full flow past the cap, and the next load's
    // validation would silently trim its last step.
    let budget = Math.max(0, LIMITS.maxStepsPerFlow - flow.steps.length);
    for (const step of flow.steps) {
      if (step.edgeId === edgeId) {
        const [first, ...rest] = replacementEdgeIds.filter((id) => !leading.has(id));
        if (first === undefined) {
          const { edgeId: _replaced, ...withoutEdge } = step;
          if (stepShowsSomething(withoutEdge)) steps.push(withoutEdge);
          continue;
        }
        steps.push({ ...step, edgeId: first });
        leading.add(first);
        for (const id of rest) {
          if (budget <= 0) break;
          budget -= 1;
          steps.push({ id: createId('fs'), edgeId: id });
          leading.add(id);
        }
        continue;
      }
      if (step.extraEdgeIds?.includes(edgeId)) {
        const extraEdgeIds = step.extraEdgeIds
          .flatMap((id) => (id === edgeId ? replacementEdgeIds : [id]))
          // Not the step's own main connector again — it's already what the step shows.
          .filter((id, index, all) => id !== step.edgeId && all.indexOf(id) === index)
          .slice(0, LIMITS.maxExtraMembersPerStep);
        steps.push({ ...step, extraEdgeIds });
        continue;
      }
      steps.push(step);
    }
    docChanged = true;
    return { ...flow, steps };
  });
  return docChanged ? withFlows(doc, flows) : doc;
}

/**
 * The reverse of `spliceEdgeInFlows`: two connectors through a shape that is going away
 * (`A → G`, `G → B`) become one (`A → B`). Every step that named either now names `mergedEdgeId`.
 * A flow told the two as consecutive beats, so once the first of them names the merged connector
 * the second is folded into it — its caption and its note appended, its extra members added, the
 * shape it goes inside and the view it pinned kept where the first has none — rather than
 * telling the same connector twice. Extra-member lists get the merged connector in place.
 * No-op if neither connector is in any flow.
 */
export function mergeEdgesInFlows(
  doc: DraftDocument,
  incomingEdgeId: string,
  outgoingEdgeId: string,
  mergedEdgeId: string,
): DraftDocument {
  if (doc.flows.length === 0) return doc;
  const replaced = (id: string) => (id === incomingEdgeId || id === outgoingEdgeId ? mergedEdgeId : id);
  let docChanged = false;
  const flows = doc.flows.map((flow) => {
    const touches = flow.steps.some(
      (step) =>
        step.edgeId === incomingEdgeId ||
        step.edgeId === outgoingEdgeId ||
        step.extraEdgeIds?.some((id) => id === incomingEdgeId || id === outgoingEdgeId),
    );
    if (!touches) return flow;
    const steps: DraftFlowStep[] = [];
    let mergedIndex = flow.steps.findIndex((step) => step.edgeId === mergedEdgeId);
    for (const step of flow.steps) {
      const edgeId = step.edgeId === undefined ? undefined : replaced(step.edgeId);
      const extraEdgeIds = step.extraEdgeIds
        ?.map(replaced)
        .filter((id, index, all) => id !== edgeId && all.indexOf(id) === index);
      const rewritten: DraftFlowStep = { ...step, ...(edgeId !== undefined ? { edgeId } : {}) };
      if (extraEdgeIds) {
        if (extraEdgeIds.length > 0) rewritten.extraEdgeIds = extraEdgeIds;
        else delete rewritten.extraEdgeIds;
      }
      if (edgeId === mergedEdgeId && step.edgeId !== mergedEdgeId && mergedIndex >= 0) {
        // The merged connector already leads a step: fold this one into it.
        const kept = steps[mergedIndex]!;
        const caption = [kept.caption, rewritten.caption].filter(Boolean).join(' ').slice(0, LIMITS.maxLabelLength);
        const extras = [...(kept.extraEdgeIds ?? []), ...(rewritten.extraEdgeIds ?? [])]
          .filter((id, index, all) => id !== mergedEdgeId && all.indexOf(id) === index)
          .slice(0, LIMITS.maxExtraMembersPerStep);
        const nodes = [...(kept.extraNodeIds ?? []), ...(rewritten.extraNodeIds ?? [])]
          .filter((id, index, all) => all.indexOf(id) === index)
          .slice(0, LIMITS.maxExtraMembersPerStep);
        // What the presenter meant to say at each is said at the one step, in order, as the
        // captions are. A note runs over lines, so the two are set on lines of their own.
        const note = [kept.note, rewritten.note].filter(Boolean).join('\n').slice(0, LIMITS.maxStepNoteLength);
        // A step goes inside one shape and shows one view, so of two the first is kept: it is the
        // step that stays, and where the telling was already going. The second's is taken only
        // when the first had none; dropped with the step, as it was, a way into a room or a
        // picture someone framed went without a word.
        // What either took down is down at the one step: a scenario is not lost to a merge.
        const down = [...(kept.down ?? []), ...(rewritten.down ?? [])].filter((id, index, all) => all.indexOf(id) === index).slice(0, LIMITS.maxStepDown);
        const enter = kept.enter ?? rewritten.enter;
        const view: Pick<DraftFlowStep, 'frame' | 'viewport'> =
          kept.frame || kept.viewport ? {} : rewritten.frame ? { frame: rewritten.frame } : rewritten.viewport ? { viewport: rewritten.viewport } : {};
        steps[mergedIndex] = {
          ...kept,
          ...(caption ? { caption } : {}),
          ...(note ? { note } : {}),
          ...(extras.length > 0 ? { extraEdgeIds: extras } : {}),
          ...(nodes.length > 0 ? { extraNodeIds: nodes } : {}),
          ...(down.length > 0 ? { down } : {}),
          ...(enter ? { enter } : {}),
          ...view,
        };
        continue;
      }
      if (edgeId === mergedEdgeId && mergedIndex < 0) mergedIndex = steps.length;
      steps.push(rewritten);
    }
    docChanged = true;
    return { ...flow, steps };
  });
  return docChanged ? withFlows(doc, flows) : doc;
}

/**
 * Repairs (rather than always dropping) a step referencing a deleted
 * connector or node: a dangling primary `edgeId` is cleared, dangling
 * ids are filtered out of `extraEdgeIds`/`extraNodeIds`/`down`, and `enter` goes with
 * the shape it went inside — the step survives if anything is still left for
 * it to show, a view of its own included. A step with nothing left at all is
 * the only one actually removed.
 */
export function pruneFlowSteps(
  doc: DraftDocument,
  removedEdgeIds: ReadonlySet<string>,
  removedNodeIds: ReadonlySet<string> = new Set(),
): DraftDocument {
  if ((removedEdgeIds.size === 0 && removedNodeIds.size === 0) || doc.flows.length === 0) return doc;
  let docChanged = false;
  const flows = doc.flows.map((flow) => {
    let flowChanged = false;
    const steps: DraftFlowStep[] = [];
    for (const step of flow.steps) {
      const primaryRemoved = step.edgeId !== undefined && removedEdgeIds.has(step.edgeId);
      const extraEdgeIds = step.extraEdgeIds?.filter((id) => !removedEdgeIds.has(id));
      const extraEdgesTrimmed = (extraEdgeIds?.length ?? 0) !== (step.extraEdgeIds?.length ?? 0);
      const extraNodeIds = step.extraNodeIds?.filter((id) => !removedNodeIds.has(id));
      const extraNodesTrimmed = (extraNodeIds?.length ?? 0) !== (step.extraNodeIds?.length ?? 0);

      const enterRemoved = step.enter !== undefined && removedNodeIds.has(step.enter.nodeId);
      // What the step takes down goes with the shape: a step never names something that is gone.
      const down = step.down?.filter((id) => !removedNodeIds.has(id));
      const downTrimmed = (down?.length ?? 0) !== (step.down?.length ?? 0);

      if (!primaryRemoved && !extraEdgesTrimmed && !extraNodesTrimmed && !enterRemoved && !downTrimmed) {
        steps.push(step);
        continue;
      }
      flowChanged = true;
      const next: DraftFlowStep = { ...step };
      if (primaryRemoved) delete next.edgeId;
      if (enterRemoved) delete next.enter;
      if (extraEdgeIds && extraEdgeIds.length > 0) next.extraEdgeIds = extraEdgeIds;
      else delete next.extraEdgeIds;
      if (extraNodeIds && extraNodeIds.length > 0) next.extraNodeIds = extraNodeIds;
      else delete next.extraNodeIds;
      if (down && down.length > 0) next.down = down;
      else delete next.down;

      // A view of its own is still something to show (same rule as `validate.ts`), so the
      // step — and its caption — survive losing every member.
      if (!stepShowsSomething(next)) continue;
      steps.push(next);
    }
    if (!flowChanged) return flow;
    docChanged = true;
    return { ...flow, steps };
  });
  return docChanged ? withFlows(doc, flows) : doc;
}
