import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import {
  addFlow,
  addSceneStep,
  addStepExtraEdge,
  addStepExtraNode,
  addStepToFlow,
  createFlow,
  deleteFlow,
  edgeTierAt,
  explainEdgeTier,
  explainNodeTier,
  flowHasMembers,
  flowIsPlayable,
  flowMemberNodeIds,
  lensEdgeTier,
  lensNodeTier,
  mergeEdgesInFlows,
  moveStepInFlow,
  nextFlowTitle,
  pruneFlowSteps,
  removeStepExtraEdge,
  removeStepExtraNode,
  removeStepFromFlow,
  renameFlow,
  setFlowAccent,
  setFlowBuildUp,
  setFlowVariantOf,
  setStepEnter,
  setStepFrame,
  setStepViewport,
  spliceEdgeInFlows,
  stepIndexOf,
  updateFlowStepCaption,
  updateFlowStepNote,
} from '../src/document/flow';
import { pasteDocument, removeElements } from '../src/document/operations';
import type { DraftDocument, DraftFlow, DraftFlowStep } from '../src/document/types';
import { resolveFlowStep } from '../src/presentation/useFlowPlayback';
import { parseDocument } from '../src/document/validate';
import { CURRENT_VERSION, DRAFT_FORMAT } from '../src/document/types';
import { LIMITS } from '../src/document/limits';
import { __resetInteraction, flowFitViewNodes, lensFlow, useEditorStore } from '../src/store/editorStore';

const store = useEditorStore;

function chain(length: number) {
  __resetInteraction();
  store.setState({
    document: createDocument('Flows'),
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    clipboard: null,
    revision: 0,
    flowPlayback: { active: false, flowId: null, step: 0 },
    selectedFlowId: null,
  });

  const nodes = Array.from({ length: length + 1 }, (_, index) =>
    store.getState().addNode({ type: 'service', x: index * 240, y: 0, text: `N${index}` }),
  );
  const edges = nodes.slice(0, -1).map((node, index) =>
    store.getState().connect(node.id, nodes[index + 1]!.id)!,
  );
  return { nodes, edges };
}

describe('flow.ts pure functions', () => {
  it('finds an edge position within a flow, 1-based', () => {
    const flow = createFlow({ title: 'X' });
    flow.steps = [
      { id: 's1', edgeId: 'e1' },
      { id: 's2', edgeId: 'e2' },
    ];
    expect(stepIndexOf(flow, 'e1')).toBe(1);
    expect(stepIndexOf(flow, 'e2')).toBe(2);
    expect(stepIndexOf(flow, 'missing')).toBeUndefined();
    expect(stepIndexOf(undefined, 'e1')).toBeUndefined();
  });

  it('a connector that comes back at a later step is active there too, and lights its ends', () => {
    const edge = createEdge({ source: 'x', target: 'y' });
    const flow = createFlow({ title: 'X' });
    flow.steps = [
      { id: 's1', edgeId: edge.id },
      { id: 's2', edgeId: 'pad' },
      { id: 's3', edgeId: 'other', extraEdgeIds: [edge.id] },
    ];
    expect(stepIndexOf(flow, edge.id)).toBe(1);
    expect(edgeTierAt(flow, edge.id, 1)).toBe('active');
    expect(edgeTierAt(flow, edge.id, 2)).toBe('shown');
    expect(edgeTierAt(flow, edge.id, 3)).toBe('active');
    expect(edgeTierAt(undefined, edge.id, 3)).toBe('hidden');
    expect(explainNodeTier(flow, [edge], 'y', 3)).toBe('active');
  });

  it('classifies an edge as active, shown, or hidden relative to the current step', () => {
    expect(explainEdgeTier(3, 3)).toBe('active');
    expect(explainEdgeTier(1, 3)).toBe('shown');
    expect(explainEdgeTier(5, 3)).toBe('hidden');
    expect(explainEdgeTier(undefined, 3)).toBe('hidden');
  });

  it('gives a node the most-lit tier among the flow edges touching it', () => {
    const a = createEdge({ source: 'x', target: 'shared' });
    const b = createEdge({ source: 'shared', target: 'y' });
    const flow = createFlow({ title: 'X' });
    // Pad two intervening steps so b lands on step 4 relative to a's step 1,
    // mirroring "step 1 shown, step 4 active" at the current step 3.
    flow.steps = [
      { id: 's1', edgeId: a.id },
      { id: 'p1', edgeId: 'pad1' },
      { id: 'p2', edgeId: 'pad2' },
      { id: 's2', edgeId: b.id },
    ];
    const edges = [a, b];

    expect(explainNodeTier(flow, edges, 'shared', 3)).toBe('shown');
    expect(explainNodeTier(flow, edges, 'x', 3)).toBe('shown');
    expect(explainNodeTier(flow, edges, 'y', 3)).toBe('hidden');
    expect(explainNodeTier(flow, edges, 'shared', 4)).toBe('active');
    expect(explainNodeTier(flow, edges, 'unrelated', 3)).toBe('hidden');
    expect(explainNodeTier(undefined, edges, 'shared', 3)).toBe('hidden');
  });

  it('creates a flow with a default or given title, and appends it', () => {
    const doc = createDocument('X');
    const flow = createFlow({ title: 'Happy path' });
    const next = addFlow(doc, flow);
    expect(next.flows).toHaveLength(1);
    expect(next.flows[0]!.title).toBe('Happy path');
    expect(next.flows[0]!.steps).toEqual([]);
  });

  it('renames a flow, and is a no-op for an unknown id or unchanged title', () => {
    const doc = addFlow(createDocument('X'), createFlow({ title: 'A', id: 'f1' }));
    const renamed = renameFlow(doc, 'f1', 'B');
    expect(renamed.flows[0]!.title).toBe('B');
    expect(renameFlow(doc, 'missing', 'C')).toBe(doc);
    expect(renameFlow(doc, 'f1', 'A')).toBe(doc);
  });

  it('deletes a flow, and is a no-op for an unknown id', () => {
    const doc = addFlow(createDocument('X'), createFlow({ title: 'A', id: 'f1' }));
    expect(deleteFlow(doc, 'f1').flows).toHaveLength(0);
    expect(deleteFlow(doc, 'missing')).toBe(doc);
  });

  it('sets and clears a flow accent, no-op for an unknown id or unchanged value', () => {
    const doc = addFlow(createDocument('X'), createFlow({ title: 'A', id: 'f1' }));
    const accented = setFlowAccent(doc, 'f1', 'violet');
    expect(accented.flows[0]!.accent).toBe('violet');
    expect(setFlowAccent(accented, 'f1', 'violet')).toBe(accented);
    const cleared = setFlowAccent(accented, 'f1', undefined);
    expect(cleared.flows[0]!.accent).toBeUndefined();
    expect(setFlowAccent(doc, 'missing', 'teal')).toBe(doc);
  });

  it('binary lens membership: a connector is either part of the flow or dimmed, no "no flow" crash', () => {
    const flow = createFlow({ title: 'X' });
    flow.steps = [{ id: 's1', edgeId: 'e1' }];
    expect(lensEdgeTier(flow, 'e1')).toBe('member');
    expect(lensEdgeTier(flow, 'missing')).toBe('dimmed');
    expect(lensEdgeTier(undefined, 'e1')).toBe('dimmed');
  });

  it('lens node tier: member via a member edge endpoint or a frame-step extraNodeIds listing', () => {
    const memberEdge = createEdge({ source: 'a', target: 'b', id: 'e1' });
    const otherEdge = createEdge({ source: 'c', target: 'd', id: 'e2' });
    const flow = createFlow({ title: 'X' });
    flow.steps = [
      { id: 's1', edgeId: 'e1' },
      { id: 's2', extraNodeIds: ['z'] },
    ];
    const edges = [memberEdge, otherEdge];
    expect(lensNodeTier(flow, edges, 'a')).toBe('member');
    expect(lensNodeTier(flow, edges, 'b')).toBe('member');
    expect(lensNodeTier(flow, edges, 'z')).toBe('member');
    expect(lensNodeTier(flow, edges, 'c')).toBe('dimmed');
    expect(lensNodeTier(undefined, edges, 'a')).toBe('dimmed');
  });

  it('flowMemberNodeIds: lists only member nodes, and is empty for a flow with no steps', () => {
    const memberEdge = createEdge({ source: 'a', target: 'b', id: 'e1' });
    const otherEdge = createEdge({ source: 'c', target: 'd', id: 'e2' });
    const doc = {
      ...createDocument('X'),
      nodes: [
        createNode({ type: 'service', x: 0, y: 0, id: 'a' }),
        createNode({ type: 'service', x: 0, y: 0, id: 'b' }),
        createNode({ type: 'service', x: 0, y: 0, id: 'c' }),
        createNode({ type: 'service', x: 0, y: 0, id: 'd' }),
      ],
      edges: [memberEdge, otherEdge],
    };
    const flow = createFlow({ title: 'X' });
    flow.steps = [{ id: 's1', edgeId: 'e1' }];

    expect(flowMemberNodeIds(doc, flow)).toEqual(['a', 'b']);
    expect(flowMemberNodeIds(doc, createFlow({ title: 'Empty' }))).toEqual([]);
  });

  it('adds a step to a flow, refusing a duplicate edge or an edge that does not exist', () => {
    const edge = createEdge({ source: 'a', target: 'b', id: 'e1' });
    let doc = addFlow(createDocument('X'), createFlow({ title: 'A', id: 'f1' }));
    doc = { ...doc, edges: [edge] };

    doc = addStepToFlow(doc, 'f1', 'e1');
    expect(doc.flows[0]!.steps.map((s) => s.edgeId)).toEqual(['e1']);

    // Already a step — no-op.
    expect(addStepToFlow(doc, 'f1', 'e1')).toBe(doc);
    // Edge does not exist on the document — no-op.
    expect(addStepToFlow(doc, 'f1', 'nonexistent')).toBe(doc);
  });

  it('removes and reorders steps', () => {
    let doc = addFlow(createDocument('X'), createFlow({ title: 'A', id: 'f1' }));
    doc = { ...doc, edges: [{ id: 'e1' }, { id: 'e2' }, { id: 'e3' }] as never };
    doc = addStepToFlow(doc, 'f1', 'e1');
    doc = addStepToFlow(doc, 'f1', 'e2');
    doc = addStepToFlow(doc, 'f1', 'e3');
    const [s1, s2] = doc.flows[0]!.steps;

    const moved = moveStepInFlow(doc, 'f1', s2!.id, -1);
    expect(moved.flows[0]!.steps.map((s) => s.edgeId)).toEqual(['e2', 'e1', 'e3']);
    // Cannot move the first step earlier.
    expect(moveStepInFlow(doc, 'f1', s1!.id, -1)).toBe(doc);

    const removed = removeStepFromFlow(doc, 'f1', s1!.id);
    expect(removed.flows[0]!.steps.map((s) => s.edgeId)).toEqual(['e2', 'e3']);
  });

  it('sets and clears a step caption', () => {
    let doc = addFlow(createDocument('X'), createFlow({ title: 'A', id: 'f1' }));
    doc = { ...doc, edges: [{ id: 'e1' }] as never };
    doc = addStepToFlow(doc, 'f1', 'e1');
    const stepId = doc.flows[0]!.steps[0]!.id;

    doc = updateFlowStepCaption(doc, 'f1', stepId, 'Create the order');
    expect(doc.flows[0]!.steps[0]!.caption).toBe('Create the order');

    doc = updateFlowStepCaption(doc, 'f1', stepId, '');
    expect(doc.flows[0]!.steps[0]!.caption).toBeUndefined();
  });

  it('prunes steps referencing removed edges across every flow', () => {
    let doc = addFlow(createDocument('X'), createFlow({ title: 'A', id: 'f1' }));
    doc = addFlow(doc, createFlow({ title: 'B', id: 'f2' }));
    doc = { ...doc, edges: [{ id: 'e1' }, { id: 'e2' }] as never };
    doc = addStepToFlow(doc, 'f1', 'e1');
    doc = addStepToFlow(doc, 'f1', 'e2');
    doc = addStepToFlow(doc, 'f2', 'e1');

    const pruned = pruneFlowSteps(doc, new Set(['e1']));
    expect(pruned.flows[0]!.steps.map((s) => s.edgeId)).toEqual(['e2']);
    expect(pruned.flows[1]!.steps).toEqual([]);
    // Nothing referenced the removed set — same reference back.
    expect(pruneFlowSteps(doc, new Set(['nonexistent']))).toBe(doc);
  });

  it('repairs, rather than drops, a step that still has something left after pruning', () => {
    let doc = addFlow(createDocument('X'), createFlow({ title: 'A', id: 'f1' }));
    doc = { ...doc, edges: [{ id: 'e1' }, { id: 'e2' }] as never };
    doc = addStepToFlow(doc, 'f1', 'e1');
    const stepId = doc.flows[0]!.steps[0]!.id;
    doc = { ...doc, flows: [{ ...doc.flows[0]!, steps: [{ ...doc.flows[0]!.steps[0]!, extraEdgeIds: ['e2'] }] }] };

    // The primary connector is removed, but `extraEdgeIds` still has `e2` —
    // the step survives with just that.
    const pruned = pruneFlowSteps(doc, new Set(['e1']));
    expect(pruned.flows[0]!.steps).toHaveLength(1);
    expect(pruned.flows[0]!.steps[0]!.edgeId).toBeUndefined();
    expect(pruned.flows[0]!.steps[0]!.extraEdgeIds).toEqual(['e2']);
    expect(pruned.flows[0]!.steps[0]!.id).toBe(stepId);

    // Remove both and the step is actually dropped.
    const goneToo = pruneFlowSteps(pruned, new Set(['e2']));
    expect(goneToo.flows[0]!.steps).toEqual([]);
  });

  it('keeps a step that loses every member but still has a pinned view (and its caption)', () => {
    let doc = addFlow(createDocument('X'), createFlow({ title: 'A', id: 'f1' }));
    doc = {
      ...doc,
      flows: [
        { ...doc.flows[0]!, steps: [{ id: 's1', edgeId: 'e1', caption: 'Overview', viewport: { x: 1, y: 2, zoom: 1 } }] },
      ],
    };
    const pruned = pruneFlowSteps(doc, new Set(['e1']));
    expect(pruned.flows[0]!.steps).toEqual([{ id: 's1', caption: 'Overview', viewport: { x: 1, y: 2, zoom: 1 } }]);
  });

  it('prunes dangling extraNodeIds via the removedNodeIds set, keeping the step if extraEdgeIds remain', () => {
    let doc = addFlow(createDocument('X'), createFlow({ title: 'A', id: 'f1' }));
    doc = { ...doc, edges: [{ id: 'e1' }] as never };
    doc = {
      ...doc,
      flows: [
        { ...doc.flows[0]!, steps: [{ id: 's1', extraEdgeIds: ['e1'], extraNodeIds: ['n1', 'n2'] }] },
      ],
    };

    const pruned = pruneFlowSteps(doc, new Set(), new Set(['n1']));
    expect(pruned.flows[0]!.steps[0]!.extraNodeIds).toEqual(['n2']);
    expect(pruned.flows[0]!.steps[0]!.extraEdgeIds).toEqual(['e1']);

    // Losing every remaining node too, with nothing else left, drops the step.
    let onlyNodes = addFlow(createDocument('X'), createFlow({ title: 'B', id: 'f2' }));
    onlyNodes = {
      ...onlyNodes,
      flows: [{ ...onlyNodes.flows[0]!, steps: [{ id: 's1', extraNodeIds: ['n1'] }] }],
    };
    expect(pruneFlowSteps(onlyNodes, new Set(), new Set(['n1'])).flows[0]!.steps).toEqual([]);
  });

  it('finds a step via extraEdgeIds, not just the primary edgeId', () => {
    const flow = createFlow({ title: 'X' });
    flow.steps = [
      { id: 's1', edgeId: 'e1' },
      { id: 's2', extraEdgeIds: ['e2', 'e3'] },
    ];
    expect(stepIndexOf(flow, 'e2')).toBe(2);
    expect(stepIndexOf(flow, 'e3')).toBe(2);
  });

  it('lights up a node via extraNodeIds across every "frame" step it appears in', () => {
    const flow = createFlow({ title: 'X' });
    flow.steps = [
      { id: 's1', extraNodeIds: ['client'] },
      { id: 'p1', edgeId: 'unrelated' },
      { id: 's2', extraNodeIds: ['client'] },
    ];
    // Node appears in steps 1 and 3; at step 2 it should read as shown
    // (already covered by step 1), and at step 3 as active.
    expect(explainNodeTier(flow, [], 'client', 2)).toBe('shown');
    expect(explainNodeTier(flow, [], 'client', 3)).toBe('active');
    expect(explainNodeTier(flow, [], 'client', 1)).toBe('active');
    expect(explainNodeTier(flow, [], 'other', 3)).toBe('hidden');
  });

  it('adds and removes a step\'s extra nodes/edges, refusing ids that do not exist on the document', () => {
    const a = createNode({ type: 'note', x: 0, y: 0, id: 'a' });
    const b = createNode({ type: 'note', x: 100, y: 0, id: 'b' });
    const edge = createEdge({ source: 'a', target: 'b', id: 'e1' });
    let doc = { ...createDocument('X'), nodes: [a, b], edges: [edge] };
    doc = addFlow(doc, createFlow({ title: 'A', id: 'f1' }));
    doc = addStepToFlow(doc, 'f1', 'e1');
    const stepId = doc.flows[0]!.steps[0]!.id;

    doc = addStepExtraNode(doc, 'f1', stepId, 'b');
    expect(doc.flows[0]!.steps[0]!.extraNodeIds).toEqual(['b']);
    // Already a member, and a nonexistent node — both no-ops.
    expect(addStepExtraNode(doc, 'f1', stepId, 'b')).toBe(doc);
    expect(addStepExtraNode(doc, 'f1', stepId, 'nonexistent')).toBe(doc);

    doc = removeStepExtraNode(doc, 'f1', stepId, 'b');
    expect(doc.flows[0]!.steps[0]!.extraNodeIds).toBeUndefined();
    expect(removeStepExtraNode(doc, 'f1', stepId, 'b')).toBe(doc);
  });

  it('adds and removes a step\'s extra edges, refusing the step\'s own primary edge', () => {
    const edgeA = createEdge({ source: 'a', target: 'b', id: 'e1' });
    const edgeB = createEdge({ source: 'b', target: 'c', id: 'e2' });
    let doc = { ...createDocument('X'), edges: [edgeA, edgeB] };
    doc = addFlow(doc, createFlow({ title: 'A', id: 'f1' }));
    doc = addStepToFlow(doc, 'f1', 'e1');
    const stepId = doc.flows[0]!.steps[0]!.id;

    // The primary edge is already covered by `edgeId` — adding it as an
    // extra would be a redundant duplicate.
    expect(addStepExtraEdge(doc, 'f1', stepId, 'e1')).toBe(doc);

    doc = addStepExtraEdge(doc, 'f1', stepId, 'e2');
    expect(doc.flows[0]!.steps[0]!.extraEdgeIds).toEqual(['e2']);

    doc = removeStepExtraEdge(doc, 'f1', stepId, 'e2');
    expect(doc.flows[0]!.steps[0]!.extraEdgeIds).toBeUndefined();
  });

  it('caps a step\'s extra members at LIMITS.maxExtraMembersPerStep', () => {
    const nodes = Array.from({ length: 41 }, (_, i) => createNode({ type: 'note', x: i, y: 0, id: `n${i}` }));
    let doc = { ...createDocument('X'), nodes };
    doc = addFlow(doc, createFlow({ title: 'A', id: 'f1' }));
    doc = { ...doc, flows: [{ ...doc.flows[0]!, steps: [{ id: 's1' }] }] };
    for (const node of nodes) doc = addStepExtraNode(doc, 'f1', 's1', node.id);
    expect(doc.flows[0]!.steps[0]!.extraNodeIds).toHaveLength(40);
  });

  it('sets and clears a step\'s explicit playback viewport', () => {
    let doc = addFlow(createDocument('X'), createFlow({ title: 'A', id: 'f1' }));
    doc = { ...doc, flows: [{ ...doc.flows[0]!, steps: [{ id: 's1' }] }] };

    doc = setStepViewport(doc, 'f1', 's1', { x: 10, y: 20, zoom: 1.5 });
    expect(doc.flows[0]!.steps[0]!.viewport).toEqual({ x: 10, y: 20, zoom: 1.5 });

    doc = setStepViewport(doc, 'f1', 's1', undefined);
    expect(doc.flows[0]!.steps[0]!.viewport).toBeUndefined();
    // Clearing an already-clear viewport is a no-op.
    expect(setStepViewport(doc, 'f1', 's1', undefined)).toBe(doc);
  });
});

describe('useFlowPlayback pure helpers', () => {
  it('resolves a legacy {id, edgeId, caption} step identically to before extras existed', () => {
    const edge = createEdge({ source: 'a', target: 'b', id: 'e1' });
    const edgesById = new Map([['e1', edge]]);
    const resolved = resolveFlowStep({ id: 's1', edgeId: 'e1', caption: 'Go' }, 0, 1, edgesById, new Map());
    expect(resolved).toEqual({
      edge,
      edges: [edge],
      extraNodes: [],
      index: 0,
      step: 1,
      caption: 'Go',
      scene: false,
    });
  });

  it('resolves a multi-member step, filtering out dangling references', () => {
    const primary = createEdge({ source: 'a', target: 'b', id: 'e1' });
    const extra = createEdge({ source: 'c', target: 'd', id: 'e2' });
    const nodeC = createNode({ type: 'note', x: 0, y: 0, id: 'c' });
    const edgesById = new Map([['e1', primary], ['e2', extra]]);
    const nodesById = new Map([['c', nodeC]]);

    const resolved = resolveFlowStep(
      { id: 's1', edgeId: 'e1', extraEdgeIds: ['e2', 'gone'], extraNodeIds: ['c', 'gone'] },
      2,
      3,
      edgesById,
      nodesById,
    );
    expect(resolved?.edges).toEqual([primary, extra]);
    expect(resolved?.extraNodes).toEqual([nodeC]);
  });

  it('returns null for a step with nothing left to show', () => {
    const resolved = resolveFlowStep({ id: 's1', edgeId: 'gone' }, 0, 1, new Map(), new Map());
    expect(resolved).toBeNull();
  });

  it('keeps a frame step (no primary edge) with only extras', () => {
    const nodeA = createNode({ type: 'note', x: 0, y: 0, id: 'a' });
    const resolved = resolveFlowStep(
      { id: 's1', extraNodeIds: ['a'] },
      0,
      1,
      new Map(),
      new Map([['a', nodeA]]),
    );
    expect(resolved?.edge).toBeUndefined();
    expect(resolved?.extraNodes).toEqual([nodeA]);
  });

  it('honors an explicit step viewport verbatim, distinct from any bounds computation', () => {
    const resolved = resolveFlowStep(
      { id: 's1', extraNodeIds: ['a'], viewport: { x: 5, y: 6, zoom: 2 } },
      0,
      1,
      new Map(),
      new Map(),
    );
    expect(resolved?.viewport).toEqual({ x: 5, y: 6, zoom: 2 });
  });
});

describe('flows through the store', () => {
  beforeEach(() => chain(0));

  it('creates a flow and adds connectors to it in order', () => {
    const { edges } = chain(3);
    const flowId = store.getState().createFlow('Happy path')!;
    for (const edge of edges) store.getState().addEdgeToFlow(flowId, edge.id);

    const flow = store.getState().document.flows.find((f) => f.id === flowId)!;
    expect(flow.steps.map((s) => s.edgeId)).toEqual(edges.map((e) => e.id));
  });

  it('lets the same connector belong to two different flows at different positions', () => {
    const { edges } = chain(3);
    const happy = store.getState().createFlow('Happy path')!;
    const retry = store.getState().createFlow('Retry')!;

    store.getState().addEdgeToFlow(happy, edges[0]!.id);
    store.getState().addEdgeToFlow(happy, edges[1]!.id);
    store.getState().addEdgeToFlow(retry, edges[1]!.id);
    store.getState().addEdgeToFlow(retry, edges[0]!.id);

    const doc = store.getState().document;
    const happyFlow = doc.flows.find((f) => f.id === happy)!;
    const retryFlow = doc.flows.find((f) => f.id === retry)!;
    expect(stepIndexOf(happyFlow, edges[0]!.id)).toBe(1);
    expect(stepIndexOf(happyFlow, edges[1]!.id)).toBe(2);
    expect(stepIndexOf(retryFlow, edges[1]!.id)).toBe(1);
    expect(stepIndexOf(retryFlow, edges[0]!.id)).toBe(2);
  });

  it('reorders a step earlier or later', () => {
    const { edges } = chain(3);
    const flowId = store.getState().createFlow()!;
    for (const edge of edges) store.getState().addEdgeToFlow(flowId, edge.id);
    const steps = store.getState().document.flows[0]!.steps;

    store.getState().moveFlowStep(flowId, steps[2]!.id, -1);
    expect(store.getState().document.flows[0]!.steps.map((s) => s.edgeId)).toEqual([
      edges[0]!.id,
      edges[2]!.id,
      edges[1]!.id,
    ]);
  });

  it('removes a step without affecting other flows referencing the same connector', () => {
    const { edges } = chain(2);
    const a = store.getState().createFlow('A')!;
    const b = store.getState().createFlow('B')!;
    store.getState().addEdgeToFlow(a, edges[0]!.id);
    store.getState().addEdgeToFlow(b, edges[0]!.id);

    const stepId = store.getState().document.flows.find((f) => f.id === a)!.steps[0]!.id;
    store.getState().removeFlowStep(a, stepId);

    const doc = store.getState().document;
    expect(doc.flows.find((f) => f.id === a)!.steps).toEqual([]);
    expect(doc.flows.find((f) => f.id === b)!.steps).toHaveLength(1);
  });

  it('drops a flow step when its connector is deleted, leaving the rest in order', () => {
    const { edges } = chain(3);
    const flowId = store.getState().createFlow()!;
    for (const edge of edges) store.getState().addEdgeToFlow(flowId, edge.id);

    store.getState().setSelection({ nodes: [], edges: [edges[1]!.id] });
    store.getState().deleteSelection();

    const flow = store.getState().document.flows[0]!;
    expect(flow.steps.map((s) => s.edgeId)).toEqual([edges[0]!.id, edges[2]!.id]);
  });

  it('resets playback and the selected flow when the presented flow is deleted', () => {
    const { edges } = chain(1);
    const flowId = store.getState().createFlow()!;
    store.getState().addEdgeToFlow(flowId, edges[0]!.id);
    store.getState().setSelectedFlowId(flowId);
    store.getState().setFlowPlayback({ active: true, flowId, step: 1 });

    store.getState().deleteFlow(flowId);

    expect(store.getState().selectedFlowId).toBeNull();
    expect(store.getState().flowPlayback).toEqual({ active: false, flowId: null, step: 0 });
  });

  it('undoing a flow deletion restores which flow was selected and its playback state', () => {
    const { edges } = chain(1);
    const flowId = store.getState().createFlow()!;
    store.getState().addEdgeToFlow(flowId, edges[0]!.id);
    store.getState().setSelectedFlowId(flowId);
    store.getState().setFlowPlayback({ active: true, flowId, step: 1 });

    store.getState().deleteFlow(flowId);
    expect(store.getState().selectedFlowId).toBeNull();

    store.getState().undo();

    expect(store.getState().document.flows.find((f) => f.id === flowId)).toBeDefined();
    expect(store.getState().selectedFlowId).toBe(flowId);
    expect(store.getState().flowPlayback).toEqual({ active: true, flowId, step: 1 });

    store.getState().redo();

    expect(store.getState().document.flows.find((f) => f.id === flowId)).toBeUndefined();
    expect(store.getState().selectedFlowId).toBeNull();
    expect(store.getState().flowPlayback).toEqual({ active: false, flowId: null, step: 0 });
  });

  it('does not disturb flow session state for an unrelated flow deletion', () => {
    const { edges } = chain(2);
    const kept = store.getState().createFlow('Kept')!;
    const removed = store.getState().createFlow('Removed')!;
    store.getState().addEdgeToFlow(kept, edges[0]!.id);
    store.getState().addEdgeToFlow(removed, edges[1]!.id);
    store.getState().setSelectedFlowId(kept);

    store.getState().deleteFlow(removed);
    expect(store.getState().selectedFlowId).toBe(kept);

    store.getState().undo();
    expect(store.getState().selectedFlowId).toBe(kept);
  });

  it('opening a document never auto-selects a flow, however many it has — the default view is the diagram', () => {
    let doc = addFlow(createDocument('X'), createFlow({ title: 'Only flow', id: 'f1' }));
    store.getState().setDocument(doc);
    expect(store.getState().selectedFlowId).toBeNull();

    doc = addFlow(doc, createFlow({ title: 'B', id: 'f2' }));
    store.getState().setDocument(doc);
    expect(store.getState().selectedFlowId).toBeNull();
  });

  it('opening a document with no flows selects none', () => {
    store.getState().setDocument(createDocument('X'));
    expect(store.getState().selectedFlowId).toBeNull();
  });

  it('supports undoing a flow creation and a step addition', () => {
    const { edges } = chain(1);
    const before = store.getState().history.past.length;
    const flowId = store.getState().createFlow()!;
    store.getState().addEdgeToFlow(flowId, edges[0]!.id);
    expect(store.getState().history.past.length).toBe(before + 2);

    store.getState().undo();
    expect(store.getState().document.flows[0]!.steps).toEqual([]);
    store.getState().undo();
    expect(store.getState().document.flows).toEqual([]);
  });

  it('coalesces rapid flow renames into one undo step', () => {
    const flowId = store.getState().createFlow('A')!;
    const before = store.getState().history.past.length;
    store.getState().renameFlow(flowId, 'Ha');
    store.getState().renameFlow(flowId, 'Happ');
    store.getState().renameFlow(flowId, 'Happy path');
    expect(store.getState().history.past.length).toBe(before + 1);
    expect(store.getState().document.flows[0]!.title).toBe('Happy path');
  });

  it('sets a flow accent through the store, undoably', () => {
    const flowId = store.getState().createFlow('A')!;
    const before = store.getState().history.past.length;
    store.getState().setFlowAccent(flowId, 'amber');
    expect(store.getState().document.flows[0]!.accent).toBe('amber');
    expect(store.getState().history.past.length).toBe(before + 1);
    store.getState().undo();
    expect(store.getState().document.flows[0]!.accent).toBeUndefined();
  });

  it('never touches history when playback or the selected flow overlay changes', () => {
    const { edges } = chain(1);
    const flowId = store.getState().createFlow()!;
    store.getState().addEdgeToFlow(flowId, edges[0]!.id);
    const before = store.getState().history.past.length;

    store.getState().setSelectedFlowId(flowId);
    store.getState().setFlowPlayback({ active: true, flowId, step: 1 });
    store.getState().setFlowPlayback({ active: false });

    expect(store.getState().history.past.length).toBe(before);
  });
});

describe('flow hardening — empty flows, caps, and connector replacement', () => {
  beforeEach(() => chain(0));

  it('numbers default titles so abandoned untitled flows stay distinguishable', () => {
    let doc = createDocument('X');
    expect(nextFlowTitle(doc)).toBe('Untitled flow');
    doc = addFlow(doc, createFlow({ id: 'f1' }));
    expect(nextFlowTitle(doc)).toBe('Untitled flow 2');
    doc = addFlow(doc, createFlow({ id: 'f2', title: 'Untitled flow 2' }));
    expect(nextFlowTitle(doc)).toBe('Untitled flow 3');
    // The first default is exactly "Untitled flow" — a renamed first flow frees it up again.
    expect(nextFlowTitle(renameFlow(doc, 'f1', 'Checkout'))).toBe('Untitled flow');
  });

  it('createFlow() through the store uses the numbered default and reports refusal at the cap', () => {
    const first = store.getState().createFlow()!;
    const second = store.getState().createFlow()!;
    const titles = store.getState().document.flows.map((f) => f.title);
    expect(titles).toEqual(['Untitled flow', 'Untitled flow 2']);
    expect(first).not.toBe(second);

    while (store.getState().document.flows.length < LIMITS.maxFlows) store.getState().createFlow('x');
    const history = store.getState().history.past.length;
    expect(store.getState().createFlow('one too many')).toBeNull();
    expect(store.getState().document.flows).toHaveLength(LIMITS.maxFlows);
    expect(store.getState().history.past.length).toBe(history);
  });

  it('an empty flow has no members and is not playable; a viewport-only frame step is playable', () => {
    const { edges } = chain(1);
    let doc = addFlow(store.getState().document, createFlow({ id: 'f1' }));
    expect(flowHasMembers(doc, doc.flows[0]!)).toBe(false);
    expect(flowIsPlayable(doc, doc.flows[0]!)).toBe(false);

    doc = addStepToFlow(doc, 'f1', edges[0]!.id);
    expect(flowHasMembers(doc, doc.flows[0]!)).toBe(true);
    expect(flowIsPlayable(doc, doc.flows[0]!)).toBe(true);

    const frameOnly = { ...doc.flows[0]!, steps: [{ id: 's', viewport: { x: 0, y: 0, zoom: 1 } }] };
    expect(flowHasMembers(doc, frameOnly)).toBe(false);
    expect(flowIsPlayable(doc, frameOnly)).toBe(true);
  });

  it('selecting an empty flow is not a lens — nothing dims until it has a step', () => {
    const { edges } = chain(1);
    const flowId = store.getState().createFlow('Checkout')!;
    store.getState().setSelectedFlowId(flowId);
    expect(lensFlow(store.getState())).toBeUndefined();
    expect(flowFitViewNodes(store.getState())).toBeUndefined();

    store.getState().addEdgeToFlow(flowId, edges[0]!.id);
    expect(lensFlow(store.getState())?.id).toBe(flowId);
    expect(flowFitViewNodes(store.getState())).toHaveLength(2);

    store.getState().setFlowPlayback({ active: true, flowId, step: 1 });
    expect(lensFlow(store.getState())).toBeUndefined();
    // …but Fit still frames the story being told. The lens is off during playback because
    // playback owns its own dimming; fitting has no such conflict, and asking `lensFlow` about it
    // quietly made "Fit" mid-presentation zoom out to the whole diagram.
    expect(flowFitViewNodes(store.getState())).toHaveLength(2);
  });

  it('ungrouping a boundary that a step spotlit prunes it from the step', () => {
    const { edges } = chain(1);
    const boundary = store.getState().addNode({ type: 'group', x: -50, y: -50, text: 'Deployment' });
    const flowId = store.getState().createFlow('Checkout')!;
    store.getState().addEdgeToFlow(flowId, edges[0]!.id);
    const stepId = store.getState().document.flows[0]!.steps[0]!.id;
    store.getState().addFlowStepExtraNode(flowId, stepId, boundary.id);
    expect(store.getState().document.flows[0]!.steps[0]!.extraNodeIds).toEqual([boundary.id]);

    store.getState().setSelection({ nodes: [boundary.id], edges: [] });
    store.getState().ungroupSelection();

    const step = store.getState().document.flows[0]!.steps[0]!;
    expect(store.getState().document.nodes.some((n) => n.id === boundary.id)).toBe(false);
    expect(step.extraNodeIds).toBeUndefined();
    expect(step.edgeId).toBe(edges[0]!.id);
  });

  it('spliceEdgeInFlows rewrites a primary step into a chain and an extra in place', () => {
    const flow = createFlow({ id: 'f1' });
    flow.steps = [
      { id: 's1', edgeId: 'e1' },
      { id: 's2', edgeId: 'e2', extraEdgeIds: ['e1', 'e9'] },
      { id: 's3', edgeId: 'e3' },
    ];
    const doc = { ...createDocument('X'), flows: [flow] };
    const next = spliceEdgeInFlows(doc, 'e1', ['a', 'b']);
    expect(next.flows[0]!.steps.map((s) => s.edgeId)).toEqual(['a', 'b', 'e2', 'e3']);
    expect(next.flows[0]!.steps[0]!.id).toBe('s1');
    expect(next.flows[0]!.steps[2]!.extraEdgeIds).toEqual(['a', 'b', 'e9']);
    expect(spliceEdgeInFlows(doc, 'unrelated', ['a'])).toBe(doc);
  });

  it('spliceEdgeInFlows never pushes a full flow past the step cap', () => {
    const flow = createFlow({ id: 'f1' });
    flow.steps = Array.from({ length: LIMITS.maxStepsPerFlow }, (_, i) => ({ id: `s${i}`, edgeId: `e${i}` }));
    const next = spliceEdgeInFlows({ ...createDocument('X'), flows: [flow] }, 'e0', ['a', 'b']);
    expect(next.flows[0]!.steps).toHaveLength(LIMITS.maxStepsPerFlow);
    expect(next.flows[0]!.steps.at(-1)!.edgeId).toBe(`e${LIMITS.maxStepsPerFlow - 1}`);
  });

  it('inserting a worker on a flow connector keeps the story: A → W, W → B where A → B was', () => {
    const { nodes, edges } = chain(2);
    const flowId = store.getState().createFlow('Checkout')!;
    store.getState().addEdgeToFlow(flowId, edges[0]!.id);
    store.getState().addEdgeToFlow(flowId, edges[1]!.id);

    store.getState().insertWorkerOnEdge(edges[0]!.id);

    const doc = store.getState().document;
    const toWorker = doc.edges.find((e) => e.source === nodes[0]!.id)!;
    const fromWorker = doc.edges.find((e) => e.target === nodes[1]!.id)!;
    expect(doc.flows[0]!.steps.map((s) => s.edgeId)).toEqual([toWorker.id, fromWorker.id, edges[1]!.id]);
    expect(stepIndexOf(doc.flows[0]!, edges[1]!.id)).toBe(3);
  });
});

describe('operations.ts removeElements cascade', () => {
  it('prunes flow steps when removeElements drops an edge via a removed node', () => {
    const { nodes, edges } = chain(2);
    const flowId = 'f1';
    let doc = addFlow(store.getState().document, createFlow({ title: 'A', id: flowId }));
    doc = addStepToFlow(doc, flowId, edges[0]!.id);
    doc = addStepToFlow(doc, flowId, edges[1]!.id);

    const next = removeElements(doc, [nodes[1]!.id]);
    expect(next.flows[0]!.steps.map((s) => s.edgeId)).toEqual([]);
  });
});

describe('v1 to v2 migration', () => {
  it('synthesizes a single Walkthrough flow from legacy edge.sequence numbers', () => {
    const raw = {
      format: DRAFT_FORMAT,
      version: 1,
      metadata: { id: 'd1', title: 'Old', createdAt: 0, updatedAt: 0 },
      nodes: [
        { id: 'a', type: 'note', x: 0, y: 0 },
        { id: 'b', type: 'note', x: 100, y: 0 },
        { id: 'c', type: 'note', x: 200, y: 0 },
      ],
      edges: [
        { id: 'e1', source: 'a', target: 'b', sequence: 5 },
        { id: 'e2', source: 'b', target: 'c', sequence: 2 },
        { id: 'e3', source: 'c', target: 'a' },
      ],
    };

    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Always migrates all the way to the current format, not just to v2 —
    // this fixture also exercises the later v2→v3 anchor migration below.
    expect(result.document.version).toBe(CURRENT_VERSION);
    expect(result.document.flows).toHaveLength(1);
    expect(result.document.flows[0]!.title).toBe('Walkthrough');
    // Relative order preserved: the edge numbered 2 becomes step 1.
    expect(result.document.flows[0]!.steps.map((s) => s.edgeId)).toEqual(['e2', 'e1']);
    // The legacy field is gone from the normalized edges.
    expect(result.document.edges.every((e) => !('sequence' in e))).toBe(true);
  });

  it('produces no flow when nothing was sequenced', () => {
    const raw = {
      format: DRAFT_FORMAT,
      version: 1,
      metadata: { id: 'd1', title: 'Old', createdAt: 0, updatedAt: 0 },
      nodes: [{ id: 'a', type: 'note', x: 0, y: 0 }],
      edges: [],
    };
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.flows).toEqual([]);
  });
});

describe('setFlowVariantOf (failure-path walkthroughs)', () => {
  it('links a flow to another as its variant', () => {
    const normal = createFlow({ id: 'fnorm', title: 'Payment' });
    const failure = createFlow({ id: 'ffail', title: 'Payment — failure path' });
    let doc = addFlow(addFlow(createDocument('Flows'), normal), failure);
    doc = setFlowVariantOf(doc, 'ffail', 'fnorm');
    expect(doc.flows.find((f) => f.id === 'ffail')?.variantOf).toBe('fnorm');
  });

  it('refuses a self-link', () => {
    const flow = createFlow({ id: 'f1', title: 'Payment' });
    const doc = addFlow(createDocument('Flows'), flow);
    const next = setFlowVariantOf(doc, 'f1', 'f1');
    expect(next).toBe(doc);
  });

  it('refuses a target that does not exist', () => {
    const flow = createFlow({ id: 'f1', title: 'Payment' });
    const doc = addFlow(createDocument('Flows'), flow);
    const next = setFlowVariantOf(doc, 'f1', 'nope');
    expect(next.flows[0]?.variantOf).toBeUndefined();
  });

  it('refuses hub-and-spoke chains: a variant cannot itself become another variant\'s target', () => {
    const a = createFlow({ id: 'a', title: 'A' });
    const b = createFlow({ id: 'b', title: 'B' });
    const c = createFlow({ id: 'c', title: 'C' });
    let doc = addFlow(addFlow(addFlow(createDocument('Flows'), a), b), c);
    doc = setFlowVariantOf(doc, 'b', 'a'); // b is a variant of a
    const next = setFlowVariantOf(doc, 'c', 'b'); // c wants to be a variant of b — refused, b is already a variant
    expect(next).toBe(doc);
  });

  it('refuses the other way round too: a flow with variants cannot become a variant, whatever the order', () => {
    const a = createFlow({ id: 'a', title: 'A' });
    const b = createFlow({ id: 'b', title: 'B' });
    const c = createFlow({ id: 'c', title: 'C' });
    let doc = addFlow(addFlow(addFlow(createDocument('Flows'), a), b), c);
    doc = setFlowVariantOf(doc, 'b', 'c'); // b is a variant of c
    const next = setFlowVariantOf(doc, 'c', 'a'); // c has a variant, so it can't become one — refused
    expect(next).toBe(doc);
  });

  it('clears a flow\'s variantOf back to undefined', () => {
    const a = createFlow({ id: 'a', title: 'A' });
    const b = createFlow({ id: 'b', title: 'B' });
    let doc = addFlow(addFlow(createDocument('Flows'), a), b);
    doc = setFlowVariantOf(doc, 'b', 'a');
    doc = setFlowVariantOf(doc, 'b', undefined);
    expect(doc.flows.find((f) => f.id === 'b')?.variantOf).toBeUndefined();
  });

  it('deleting the base flow clears the dangling variantOf on its variant, not the variant itself', () => {
    const a = createFlow({ id: 'a', title: 'A' });
    const b = createFlow({ id: 'b', title: 'B' });
    let doc = addFlow(addFlow(createDocument('Flows'), a), b);
    doc = setFlowVariantOf(doc, 'b', 'a');
    doc = deleteFlow(doc, 'a');
    expect(doc.flows).toHaveLength(1);
    expect(doc.flows[0]).toMatchObject({ id: 'b' });
    expect(doc.flows[0]?.variantOf).toBeUndefined();
  });
});

describe('parseDocument: variantOf survives, and is repaired rather than left dangling', () => {
  function rawDoc(flows: unknown[]): string {
    return JSON.stringify({
      format: DRAFT_FORMAT,
      version: CURRENT_VERSION,
      metadata: { id: 'd1', title: 'Doc', createdAt: 0, updatedAt: 0 },
      nodes: [],
      edges: [],
      flows,
    });
  }

  it('keeps a valid variantOf link, remapped through any id reassignment', () => {
    const result = parseDocument(rawDoc([{ id: 'a', title: 'A', steps: [] }, { id: 'b', title: 'B', steps: [], variantOf: 'a' }]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const b = result.document.flows.find((f) => f.title === 'B');
    const a = result.document.flows.find((f) => f.title === 'A');
    expect(b?.variantOf).toBe(a?.id);
  });

  it('drops a self-link rather than keeping it', () => {
    const result = parseDocument(rawDoc([{ id: 'a', title: 'A', steps: [], variantOf: 'a' }]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.flows[0]?.variantOf).toBeUndefined();
  });

  it('drops a variantOf naming a flow that does not exist', () => {
    const result = parseDocument(rawDoc([{ id: 'a', title: 'A', steps: [], variantOf: 'ghost' }]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.flows[0]?.variantOf).toBeUndefined();
  });

  it('breaks a chain into hub-and-spoke: only the first-processed link survives', () => {
    const result = parseDocument(
      rawDoc([
        { id: 'a', title: 'A', steps: [] },
        { id: 'b', title: 'B', steps: [], variantOf: 'a' },
        { id: 'c', title: 'C', steps: [], variantOf: 'b' },
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [a, b, c] = ['A', 'B', 'C'].map((title) => result.document.flows.find((f) => f.title === title));
    expect(b?.variantOf).toBe(a?.id);
    expect(c?.variantOf).toBeUndefined();
  });

  it('breaks a chain listed base-last the same way', () => {
    const result = parseDocument(
      rawDoc([
        { id: 'a', title: 'A', steps: [], variantOf: 'b' },
        { id: 'b', title: 'B', steps: [], variantOf: 'c' },
        { id: 'c', title: 'C', steps: [] },
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [a, b, c] = ['A', 'B', 'C'].map((title) => result.document.flows.find((f) => f.title === title));
    expect(a?.variantOf).toBe(b?.id);
    expect(b?.variantOf).toBeUndefined();
    expect(c?.variantOf).toBeUndefined();
  });
});

describe('a walkthrough’s own steps: scenes, frames, notes, going inside, building up', () => {
  const room = (): ReturnType<typeof createDocument> => {
    const a = createNode({ id: 'a', type: 'service', x: 0, y: 0, text: 'A' });
    const b = createNode({ id: 'b', type: 'service', x: 300, y: 0, text: 'B' });
    const note = createNode({ id: 'n', type: 'note', x: 0, y: 300 });
    const flow: DraftFlow = { ...createFlow({ id: 'f', title: 'Told' }), steps: [] };
    return { ...createDocument('Room'), nodes: [a, b, note], edges: [createEdge({ id: 'ab', source: 'a', target: 'b' })], flows: [flow] };
  };
  const stepsOf = (doc: ReturnType<typeof createDocument>) => doc.flows[0]!.steps;

  it('adds a scene: a view of the room with nothing lit, which plays', () => {
    const doc = addSceneStep(room(), 'f', { frame: { x: -40, y: -20, width: 800, height: 500 } });
    expect(stepsOf(doc)).toHaveLength(1);
    expect(stepsOf(doc)[0]).toMatchObject({ frame: { x: -40, y: -20, width: 800, height: 500 } });
    expect(stepsOf(doc)[0]!.edgeId).toBeUndefined();
    expect(flowIsPlayable(doc, doc.flows[0]!)).toBe(true);
    // Nothing lit, so no lens: selecting the flow must not dim the whole diagram.
    expect(flowHasMembers(doc, doc.flows[0]!)).toBe(false);
  });

  it('adds a step that lights a selection with no connector leading it, any number of times over', () => {
    // The one-connector-leads-one-step rule is `addStepToFlow`'s, and still holds there.
    let doc = addStepToFlow(addStepToFlow(room(), 'f', 'ab'), 'f', 'ab');
    expect(stepsOf(doc).filter((step) => step.edgeId === 'ab')).toHaveLength(1);
    doc = addSceneStep(doc, 'f', { extraNodeIds: ['a', 'a', 'gone'], extraEdgeIds: ['ab'] });
    doc = addSceneStep(doc, 'f', { extraEdgeIds: ['ab'] });
    expect(stepsOf(doc).map((step) => [step.edgeId, step.extraNodeIds, step.extraEdgeIds])).toEqual([
      ['ab', undefined, undefined],
      [undefined, ['a'], ['ab']],
      [undefined, undefined, ['ab']],
    ]);
  });

  it('refuses a scene with nothing to show, and one past the cap', () => {
    const doc = room();
    expect(addSceneStep(doc, 'f', {})).toBe(doc);
    expect(addSceneStep(doc, 'f', { extraNodeIds: ['gone'] })).toBe(doc);
    expect(addSceneStep(doc, 'f', { frame: { x: 0, y: 0, width: 0, height: 100 } })).toBe(doc);
    expect(addSceneStep(doc, 'f', { frame: { x: Number.NaN, y: 0, width: 100, height: 100 } })).toBe(doc);
  });

  it('pinning a view writes a frame and takes the older camera away; unpinning takes both', () => {
    let doc = addStepToFlow(room(), 'f', 'ab');
    const id = stepsOf(doc)[0]!.id;
    doc = setStepViewport(doc, 'f', id, { x: 1, y: 2, zoom: 0.5 });
    doc = setStepFrame(doc, 'f', id, { x: 0, y: 0, width: 640, height: 400 });
    expect(stepsOf(doc)[0]).toEqual({ id, edgeId: 'ab', frame: { x: 0, y: 0, width: 640, height: 400 } });
    expect(setStepFrame(doc, 'f', id, { x: 0, y: 0, width: 640, height: 400 })).toBe(doc);
    doc = setStepFrame(doc, 'f', id, undefined);
    expect(stepsOf(doc)[0]).toEqual({ id, edgeId: 'ab' });
    // A scene that is only its view keeps it: without it the step would show nothing.
    const scene = addSceneStep(room(), 'f', { frame: { x: 0, y: 0, width: 100, height: 100 } });
    expect(setStepFrame(scene, 'f', stepsOf(scene)[0]!.id, undefined)).toBe(scene);
  });

  it('a frame is clamped to the coordinate space', () => {
    const doc = addSceneStep(room(), 'f', { frame: { x: -9e9, y: 0, width: 9e9, height: 100 } });
    expect(stepsOf(doc)[0]!.frame).toEqual({ x: -LIMITS.maxCoordinate, y: 0, width: LIMITS.maxCoordinate * 2, height: 100 });
  });

  it('keeps a note, trims it to its limit, and takes an empty one away', () => {
    let doc = addStepToFlow(room(), 'f', 'ab');
    const id = stepsOf(doc)[0]!.id;
    doc = updateFlowStepNote(doc, 'f', id, '  Say who calls whom.\nThen pause.  ');
    expect(stepsOf(doc)[0]!.note).toBe('Say who calls whom.\nThen pause.');
    expect(updateFlowStepNote(doc, 'f', id, 'Say who calls whom.\nThen pause.')).toBe(doc);
    expect(stepsOf(updateFlowStepNote(doc, 'f', id, 'x'.repeat(LIMITS.maxStepNoteLength + 50)))[0]!.note).toHaveLength(LIMITS.maxStepNoteLength);
    expect(stepsOf(updateFlowStepNote(doc, 'f', id, '   '))[0]).toEqual({ id, edgeId: 'ab' });
  });

  it('a step goes inside a shape of its room, and staying outside leaves the shape lit', () => {
    let doc = addSceneStep(room(), 'f', { extraNodeIds: ['a'] });
    const id = stepsOf(doc)[0]!.id;
    expect(setStepEnter(doc, 'f', id, { nodeId: 'elsewhere' })).toBe(doc);
    doc = setStepEnter(doc, 'f', id, { nodeId: 'a', flowId: 'inner' });
    expect(stepsOf(doc)[0]).toEqual({ id, extraNodeIds: ['a'], enter: { nodeId: 'a', flowId: 'inner' } });
    // The shape a step goes inside is a member of the flow: lit at that step, and part of the lens.
    expect(explainNodeTier(doc.flows[0], doc.edges, 'a', 1)).toBe('active');
    expect(stepsOf(setStepEnter(doc, 'f', id, undefined))[0]).toEqual({ id, extraNodeIds: ['a'] });
    // A step that was only its way in keeps the shape, so it is still a step.
    const bare: DraftFlow = { ...doc.flows[0]!, steps: [{ id: 's', enter: { nodeId: 'b' } }] };
    expect(stepsOf(setStepEnter({ ...doc, flows: [bare] }, 'f', 's', undefined))[0]).toEqual({ id: 's', extraNodeIds: ['b'] });
    expect(flowHasMembers({ ...doc, flows: [bare] }, bare)).toBe(true);
  });

  it('deleting the shape a step goes inside clears `enter`, and drops a step that was nothing else', () => {
    const flow: DraftFlow = {
      ...createFlow({ id: 'f', title: 'Told' }),
      steps: [
        { id: 's1', enter: { nodeId: 'a', flowId: 'inner' }, caption: 'In we go' },
        { id: 's2', edgeId: 'ab', enter: { nodeId: 'b' } },
        { id: 's3', frame: { x: 0, y: 0, width: 100, height: 100 }, enter: { nodeId: 'a' } },
      ],
    };
    const doc = { ...room(), flows: [flow] };
    const pruned = pruneFlowSteps(doc, new Set(), new Set(['a']));
    expect(stepsOf(pruned)).toEqual([
      { id: 's2', edgeId: 'ab', enter: { nodeId: 'b' } },
      { id: 's3', frame: { x: 0, y: 0, width: 100, height: 100 } },
    ]);
    // Through the editor's own delete, which takes the connector at that shape with it.
    const removed = removeElements(doc, ['b'], []);
    expect(stepsOf(removed).map((step) => step.id)).toEqual(['s1', 's3']);
  });

  it('build-up is a flag on the flow, absent when off', () => {
    const doc = setFlowBuildUp(room(), 'f', true);
    expect(doc.flows[0]!.buildUp).toBe(true);
    expect(setFlowBuildUp(doc, 'f', true)).toBe(doc);
    expect('buildUp' in setFlowBuildUp(doc, 'f', false).flows[0]!).toBe(false);
  });

  it('a copied room re-points `enter` at the copies: the shape, and the flow told inside it', () => {
    const innermost = { nodes: [createNode({ id: 'deep', type: 'component', x: 0, y: 0 })], edges: [], flows: [{ id: 'deep-flow', title: 'Deep', steps: [{ id: 'd1', extraNodeIds: ['deep'] }] }], viewport: { x: 0, y: 0, zoom: 1 } };
    const part = { ...createNode({ id: 'part', type: 'component', x: 0, y: 0 }), inside: innermost };
    const inner = {
      nodes: [part],
      edges: [],
      flows: [{ id: 'inner-flow', title: 'Inner', steps: [{ id: 'i1', extraNodeIds: ['part'], enter: { nodeId: 'part', flowId: 'deep-flow' } }, { id: 'i2', enter: { nodeId: 'part', flowId: 'never-there' } }] }],
      viewport: { x: 0, y: 0, zoom: 1 },
    };
    const shop = { ...createNode({ id: 'shop', type: 'service', x: 0, y: 0, text: 'Shop' }), inside: inner };
    const outer: DraftFlow = { id: 'outer', title: 'Outer', steps: [{ id: 'o1', extraNodeIds: ['shop'], enter: { nodeId: 'shop', flowId: 'inner-flow' }, frame: { x: 10, y: 20, width: 300, height: 200 } }] };
    const source = { ...createDocument('Source'), nodes: [shop], edges: [], flows: [outer] };

    const pasted = pasteDocument(createDocument('Target'), source, { x: 100, y: 50 });
    const copy = pasted.doc.nodes[0]!;
    const copiedOuter = pasted.doc.flows[0]!;
    expect(copy.id).not.toBe('shop');
    expect(copiedOuter.steps[0]!.enter).toEqual({ nodeId: copy.id, flowId: copy.inside!.flows[0]!.id });
    expect(copy.inside!.flows[0]!.id).not.toBe('inner-flow');
    // The picture it shows moved with the shapes.
    expect(copiedOuter.steps[0]!.frame).toEqual({ x: 110, y: 70, width: 300, height: 200 });
    // One room down: the copy of the part, and the copy of the flow told inside that.
    const copiedPart = copy.inside!.nodes[0]!;
    expect(copy.inside!.flows[0]!.steps[0]!.enter).toEqual({ nodeId: copiedPart.id, flowId: copiedPart.inside!.flows[0]!.id });
    // A flow that was never there stays named as it was: nothing resolves it either way.
    expect(copy.inside!.flows[0]!.steps[1]!.enter).toEqual({ nodeId: copiedPart.id, flowId: 'never-there' });
  });
});

describe('parseDocument: a walkthrough’s fields are kept, repaired, and migrated to', () => {
  const file = (flows: unknown[], version = CURRENT_VERSION) => ({
    format: DRAFT_FORMAT,
    version,
    metadata: { id: 'd', title: 'Store', createdAt: 1, updatedAt: 2 },
    nodes: [
      { id: 'shop', type: 'service', x: 0, y: 0, width: 180, height: 84, z: 0, text: 'Shop', inside: { nodes: [{ id: 'cart', type: 'component', x: 0, y: 0, width: 150, height: 56, z: 0 }], edges: [], flows: [{ id: 'inner', title: 'Inner', steps: [{ id: 'i1', extraNodeIds: ['cart'] }] }], viewport: { x: 0, y: 0, zoom: 1 } } },
      { id: 'memo', type: 'note', x: 300, y: 0, width: 200, height: 56, z: 0 },
      { id: 'pay', type: 'service', x: 600, y: 0, width: 180, height: 84, z: 0, text: 'Pay' },
    ],
    edges: [{ id: 'sp', source: 'shop', target: 'pay', directed: true, routing: 'smoothstep' }],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: { showSequence: false, grid: 'dots', background: { enabled: false, fit: 'cover', dim: 0, blur: 0 } },
    flows,
  });
  const read = (flows: unknown[], version?: number) => {
    const result = parseDocument(JSON.stringify(file(flows, version)));
    if (!result.ok) throw new Error(result.error);
    return result.document.flows;
  };

  it('keeps a step whose last shape was taken off, for the words in it or for what it takes down', () => {
    const lit = { id: 'f', title: 'Told', steps: [
      { id: 's1', extraNodeIds: ['shop'], caption: 'Why we split billing out', note: 'Thank the payments team' },
      { id: 's2', extraNodeIds: ['shop'], down: ['pay'] },
      { id: 's3', extraNodeIds: ['shop'] },
    ] };
    let doc = { ...createDocument('Store'), flows: read([lit]), nodes: [createNode({ id: 'shop', type: 'service', x: 0, y: 0 }), createNode({ id: 'pay', type: 'service', x: 600, y: 0 })] };
    for (const { id } of doc.flows[0]!.steps) doc = removeStepExtraNode(doc, 'f', id, 'shop');
    // The next open keeps the two that still say or show something; the empty one goes, as before.
    const kept = [{ id: 's1', caption: 'Why we split billing out', note: 'Thank the payments team' }, { id: 's2', down: ['pay'] }];
    expect(read(doc.flows)).toEqual([{ id: 'f', title: 'Told', steps: kept }]);
    // Both are told, over the diagram as it stands: a flow of nothing but words can be presented.
    expect(flowIsPlayable(doc, { ...doc.flows[0]!, steps: [doc.flows[0]!.steps[0]!] })).toBe(true);
    expect(resolveFlowStep(doc.flows[0]!.steps[0]!, 0, 1, new Map(), new Map())).toMatchObject({ scene: true, caption: 'Why we split billing out' });
    // One that named something no longer there has lost what it was about, and still goes.
    expect(read([{ id: 'f', title: 'Told', steps: [{ id: 's1', edgeId: 'gone', caption: 'Pays' }] }])[0]!.steps).toEqual([]);
  });

  it('keeps note, frame, enter and buildUp through a round trip', () => {
    const flows = [
      {
        id: 'f',
        title: 'Told',
        buildUp: true,
        steps: [
          { id: 's1', frame: { x: -10, y: -20, width: 900, height: 500 }, caption: 'The store', note: 'Start slowly.\nName the parts.' },
          { id: 's2', extraNodeIds: ['shop'], enter: { nodeId: 'shop', flowId: 'inner' } },
          { id: 's3', edgeId: 'sp', note: 'Money.' },
        ],
      },
    ];
    const once = read(flows);
    expect(once).toEqual(flows);
    expect(read(JSON.parse(JSON.stringify(once)) as unknown[])).toEqual(once);
  });

  it('a flow in another room is never checked: `enter.flowId` is kept as given', () => {
    const [flow] = read([{ id: 'f', title: 'Told', steps: [{ id: 's', enter: { nodeId: 'shop', flowId: 'not-a-flow-anywhere' } }] }]);
    expect(flow!.steps[0]!.enter).toEqual({ nodeId: 'shop', flowId: 'not-a-flow-anywhere' });
  });

  it('repairs what cannot be played, and drops a step left with nothing', () => {
    const [flow] = read([
      {
        id: 'f',
        title: 'Told',
        buildUp: 'yes',
        steps: [
          { id: 'gone', enter: { nodeId: 'nobody' } },
          { id: 'note', enter: { nodeId: 'memo' }, extraNodeIds: ['memo'] },
          { id: 'bad-frame', edgeId: 'sp', frame: { x: 0, y: 0, width: -5, height: 10 }, viewport: { x: 5, y: 6, zoom: 2 } },
          { id: 'both', extraNodeIds: ['pay'], frame: { x: 0, y: 0, width: 50, height: 50 }, viewport: { x: 5, y: 6, zoom: 2 } },
          { id: 'long', extraNodeIds: ['shop'], note: 'n'.repeat(LIMITS.maxStepNoteLength + 10) },
          { id: 'empty-note', extraNodeIds: ['shop'], note: '   ' },
        ],
      },
    ]);
    expect(flow!.buildUp).toBeUndefined();
    expect(flow!.steps.map((step) => step.id)).toEqual(['note', 'bad-frame', 'both', 'long', 'empty-note']);
    // A Note holds no inside, so nothing goes inside one.
    expect(flow!.steps[0]).toEqual({ id: 'note', extraNodeIds: ['memo'] });
    // An unreadable frame is dropped, and the older camera reads as it always did.
    expect(flow!.steps[1]).toEqual({ id: 'bad-frame', edgeId: 'sp', viewport: { x: 5, y: 6, zoom: 2 } });
    // One view of its own, never two: the frame is what is shown.
    expect(flow!.steps[2]).toEqual({ id: 'both', extraNodeIds: ['pay'], frame: { x: 0, y: 0, width: 50, height: 50 } });
    expect(flow!.steps[3]!.note).toHaveLength(LIMITS.maxStepNoteLength);
    expect('note' in flow!.steps[4]!).toBe(false);
  });

  it('opens a file from the version before and plays it as it always did', () => {
    const before = [{ id: 'f', title: 'Told', steps: [{ id: 's1', edgeId: 'sp', caption: 'Pays', viewport: { x: 1, y: 2, zoom: 1.5 } }] }];
    const result = parseDocument(JSON.stringify(file(before, 35)));
    if (!result.ok) throw new Error(result.error);
    expect(result.document.version).toBe(CURRENT_VERSION);
    expect(result.document.flows).toEqual(before);
  });

  it('came with version 36, and a file newer than this build reads is refused', () => {
    expect(CURRENT_VERSION).toBeGreaterThanOrEqual(36);
    const newer = parseDocument(JSON.stringify(file([], CURRENT_VERSION + 1)));
    expect(newer.ok).toBe(false);
  });
});

describe('two steps folded into one (a shape between two connectors taken away)', () => {
  // A → G → B, told as two steps; G goes and the two connectors become A → B.
  const through = (first: Partial<DraftFlowStep>, second: Partial<DraftFlowStep>): DraftDocument => ({
    ...createDocument('Folded'),
    nodes: [createNode({ id: 'n_a', type: 'service', x: 0, y: 0 }), createNode({ id: 'n_g', type: 'service', x: 300, y: 0 }), createNode({ id: 'n_b', type: 'service', x: 600, y: 0 })],
    edges: [createEdge({ id: 'e_in', source: 'n_a', target: 'n_g' }), createEdge({ id: 'e_out', source: 'n_g', target: 'n_b' }), createEdge({ id: 'e_ab', source: 'n_a', target: 'n_b' })],
    flows: [{ id: 'f_1', title: 'Through', steps: [{ id: 's1', edgeId: 'e_in', ...first }, { id: 's2', edgeId: 'e_out', ...second }] }],
  });
  const folded = (first: Partial<DraftFlowStep>, second: Partial<DraftFlowStep>) => mergeEdgesInFlows(through(first, second), 'e_in', 'e_out', 'e_ab').flows[0]!.steps;
  const frame = { x: -40, y: -20, width: 900, height: 500 };
  const other = { x: 10, y: 10, width: 300, height: 200 };

  it('keeps the second step’s note, the shape it goes inside and the view it pinned', () => {
    expect(folded({ caption: 'In' }, { caption: 'Out', note: 'Say where it lands.', enter: { nodeId: 'n_b', flowId: 'f_inner' }, frame })).toEqual([
      { id: 's1', edgeId: 'e_ab', caption: 'In Out', note: 'Say where it lands.', enter: { nodeId: 'n_b', flowId: 'f_inner' }, frame },
    ]);
    // An older pinned camera is a view of its own too.
    expect(folded({}, { viewport: { x: 5, y: 6, zoom: 1.5 } })).toEqual([{ id: 's1', edgeId: 'e_ab', viewport: { x: 5, y: 6, zoom: 1.5 } }]);
  });

  it('joins both notes, as it joins both captions, within what a note may hold', () => {
    expect(folded({ note: 'First this.' }, { note: 'Then that.' })[0]!.note).toBe('First this.\nThen that.');
    const long = folded({ note: 'a'.repeat(LIMITS.maxStepNoteLength - 3) }, { note: 'Then that.' })[0]!.note!;
    expect(long).toHaveLength(LIMITS.maxStepNoteLength);
    expect(long.endsWith('a\nTh')).toBe(true);
  });

  it('keeps the first step’s way inside and view where both have one, and never two views', () => {
    const [step] = folded({ enter: { nodeId: 'n_a' }, frame }, { enter: { nodeId: 'n_b' }, frame: other });
    expect(step).toEqual({ id: 's1', edgeId: 'e_ab', enter: { nodeId: 'n_a' }, frame });
    expect(folded({ viewport: { x: 1, y: 2, zoom: 1 } }, { frame: other })).toEqual([{ id: 's1', edgeId: 'e_ab', viewport: { x: 1, y: 2, zoom: 1 } }]);
  });

  it('what it leaves is a flow a file keeps as written', () => {
    const before = through({ note: 'First this.' }, { note: 'Then that.', enter: { nodeId: 'n_b' }, frame });
    const after = removeElements(mergeEdgesInFlows(before, 'e_in', 'e_out', 'e_ab'), ['n_g'], ['e_in', 'e_out']);
    const parsed = parseDocument(JSON.parse(JSON.stringify(after)));
    expect(parsed.ok && parsed.repairs).toEqual([]);
    expect(parsed.ok && parsed.document.flows).toEqual(JSON.parse(JSON.stringify(after.flows)));
  });
});
