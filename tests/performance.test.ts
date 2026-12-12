import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildUpOf, edgeBuildUp, edgeRevealLate, nodeBuildUp, nodeRevealWait } from '../src/presentation/buildUp';
import { explaining } from '../src/presentation/stepContext';
import { seenCrossings } from '../src/presentation/visibleEdges';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { IndexedDbRepository } from '../src/storage/IndexedDbRepository';
import { __resetKeyCacheForTests } from '../src/crypto/keyStore';
import {
  addEdges,
  addNodes,
  moveNodes,
  removeElements,
  updateNode,
} from '../src/document/operations';
import { createFlow, explainEdgeTier, stepIndexOf } from '../src/document/flow';
import { evaluateAttachCandidates } from '../src/canvas/dragTargets';
import { clearPathCache, distanceToPath, verticesOf } from '../src/edges/nearest';
import { obstaclesForEdge, withoutNodes } from '../src/edges/obstacles';
import { isEdgeFocused, useEditorStore } from '../src/store/editorStore';
import { serializeDocument } from '../src/export/project';
import { parseDocument } from '../src/document/validate';
import { renderDocumentSvg } from '../src/render/svg/document';
import { projectNodes, projectEdges } from '../src/canvas/projection';
import { laneIndex, rectOf, routeEdge } from '../src/edges/routing';
import { routingPlan } from '../src/edges/bundles';
import { crossingPlan } from '../src/edges/crossings';
import { labelGroupPlan } from '../src/edges/labelGroups';
import { embed, totals, viewOf } from '../src/depth/tree';
import type { DraftDocument, DraftNode, DraftSequence } from '../src/document/types';
import { touchesSame } from '../src/appearances/groups';
import { drawingPeerCount } from '../src/store/appearances';
import { createMessage, insertItem, updateMessage, wrapItems } from '../src/document/sequenceOps';
import { describeContext, describeNode, naturalSequenceSizeFor, sequenceLayoutFor } from '../src/nodes/describe';
import { LIGHT } from '../src/render/theme/tokens';
import { ARCHITECTURE_STARTERS } from './fixtures/starters-v1';
import { applyChanges } from '../src/collab/apply';
import { diffFile } from '../src/collab/diff';
import { freeOriginFor } from '../src/document/operations';
import { buildStarter, starterSize } from './fixtures/starters-v1/build';
import { buildDocumentForNodeCount } from '../benchmark/workloads/generator';
import { ARRANGE_WORK_UNITS, LAYOUT_BACKSTOP_MS, planArrange, planTidy, tidyBudget } from '../src/agent/layoutPlan';

// Counts the work `evaluateAttachCandidates` does to prepare a frame's candidates, which is the thing
// a drag must not repeat: a pass over every shape asking whether it has room.
const attachRoom = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../src/document/operations', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/document/operations')>();
  return {
    ...original,
    hasAttachmentRoom: (...args: Parameters<typeof original.hasAttachmentRoom>) => {
      attachRoom.calls += 1;
      return original.hasAttachmentRoom(...args);
    },
  };
});

/**
 * The brief asks for a document of 100 nodes and 150–200 edges to stay
 * comfortable. These are not micro-benchmarks — they assert the properties that
 * make that possible: operations touch only what changed, and the projection
 * hands React Flow the same objects back when nothing moved.
 */
const NODE_COUNT = 100;
const EDGE_COUNT = 180;

const CODE_SAMPLE = [
  '@Transactional',
  'public void cancel(Account account) {',
  '  account.cancel();',
  '  outbox.publish(new AccountCancelled(account.id()));',
  '}',
].join('\n');

function largeDocument(nodeCount = NODE_COUNT, edgeCount = EDGE_COUNT): DraftDocument {
  const nodes = Array.from({ length: nodeCount }, (_, index) => {
    const column = index % 10;
    const row = Math.floor(index / 10);
    if (index % 9 === 0) {
      return createNode({
        type: 'code',
        x: column * 460,
        y: row * 320,
        width: 400,
        height: 180,
        language: 'java',
        code: CODE_SAMPLE,
      });
    }
    if (index % 7 === 0) {
      return createNode({
        type: 'note',
        x: column * 460,
        y: row * 320,
        text: 'Why is this retried twice? It should be idempotent already.',
        noteKind: 'question',
      });
    }
    return createNode({
      type: (['service', 'database', 'queue', 'actor', 'ellipse'] as const)[index % 5]!,
      x: column * 460,
      y: row * 320,
      text: `Component ${index}`,
    });
  });

  const edges = Array.from({ length: edgeCount }, (_, index) =>
    createEdge({
      source: nodes[index % nodeCount]!.id,
      target: nodes[(index * 7 + 3) % nodeCount]!.id,
      label: index % 3 === 0 ? `EVENT_${index}` : undefined,
    }),
  ).filter((edge) => edge.source !== edge.target);

  // A few edges carry async/condition annotations, and the first 12 form a
  // flow — enough to exercise the new rendering/dimming paths at scale
  // without a dedicated performance test per feature.
  const annotated = edges.map((edge, index) => {
    if (index % 11 === 0) return { ...edge, async: true };
    if (index % 13 === 0) return { ...edge, condition: 'approved' };
    return edge;
  });

  const flow = createFlow({ title: 'Walkthrough' });
  flow.steps = annotated.slice(0, 12).map((edge, index) => ({ id: `fs${index}`, edgeId: edge.id }));

  const withEdges = addEdges(addNodes(createDocument('Large'), nodes), annotated);
  return { ...withEdges, flows: [flow] };
}

describe(`a document with ${NODE_COUNT} nodes and ~${EDGE_COUNT} edges`, () => {
  const doc = largeDocument();

  it('builds the fixture at the intended scale', () => {
    expect(doc.nodes).toHaveLength(NODE_COUNT);
    expect(doc.edges.length).toBeGreaterThan(150);
    expect(doc.nodes.filter((node) => node.type === 'code').length).toBeGreaterThan(5);
  });

  it('rewrites only the node an edit touched', () => {
    const target = doc.nodes[42]!;
    const next = updateNode(doc, target.id, { text: 'Renamed' });

    const rewritten = next.nodes.filter((node, index) => node !== doc.nodes[index]);
    expect(rewritten).toHaveLength(1);
    // Untouched collections keep their identity, which is what keeps a history
    // snapshot to roughly the size of the change.
    expect(next.edges).toBe(doc.edges);
  });

  it('rewrites only the nodes a drag moved', () => {
    const moving = doc.nodes.slice(0, 5);
    const positions = new Map(
      moving.map((node, index) => [node.id, { x: node.x + 10, y: node.y + index }]),
    );
    const next = moveNodes(doc, positions);

    const rewritten = next.nodes.filter((node, index) => node !== doc.nodes[index]);
    expect(rewritten).toHaveLength(5);
  });

  it('hands React Flow the identical array when nothing changed', () => {
    const options = {
      selectedNodes: new Set<string>(),
      selectedEdges: new Set<string>(),
      interactive: true,
    };
    const first = projectNodes(doc, [], options);
    const second = projectNodes(doc, first, options);

    // Same array reference, so React Flow re-renders nothing at all.
    expect(second).toBe(first);
    expect(projectEdges(doc, projectEdges(doc, [], options), options)).toBeDefined();
  });

  it('reuses node objects for everything a move did not touch', () => {
    const options = {
      selectedNodes: new Set<string>(),
      selectedEdges: new Set<string>(),
      interactive: true,
    };
    const first = projectNodes(doc, [], options);

    const target = doc.nodes[10]!;
    const moved = moveNodes(doc, new Map([[target.id, { x: target.x + 40, y: target.y }]]));
    const second = projectNodes(moved, first, options);

    const changed = second.filter((node, index) => node !== first[index]);
    expect(changed).toHaveLength(1);
    expect(changed[0]!.id).toBe(target.id);
  });

  it('deletes a node and its connections in one pass', () => {
    const target = doc.nodes[3]!;
    const attached = doc.edges.filter(
      (edge) => edge.source === target.id || edge.target === target.id,
    ).length;
    expect(attached).toBeGreaterThan(0);

    const next = removeElements(doc, [target.id]);
    expect(next.nodes).toHaveLength(NODE_COUNT - 1);
    expect(next.edges).toHaveLength(doc.edges.length - attached);
  });

  it('exports the whole document to valid SVG within a sane budget', () => {
    const started = performance.now();
    const { svg, width, height } = renderDocumentSvg(doc);
    const elapsed = performance.now() - started;

    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);
    expect(new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('parsererror'))
      .toBeNull();
    // Generous, because CI machines vary; it exists to catch an accidental
    // quadratic, not to police milliseconds.
    expect(elapsed).toBeLessThan(4000);
  });

  it('caches highlighting so repeated exports do not re-tokenize', () => {
    renderDocumentSvg(doc);
    const started = performance.now();
    renderDocumentSvg(doc);
    expect(performance.now() - started).toBeLessThan(4000);
  });

  /**
   * The riskiest new per-frame work from the interaction features layered on
   * top of this document model: attach/reparent hit-testing runs on every
   * frame of a drag, and Focus/Explain dimming is recomputed per node/edge on
   * every render. Kept as one pragmatic extension of the existing large-scale
   * fixture rather than a dedicated performance test per feature.
   */
  it('runs attach/reparent hit-testing repeatedly over the full document within budget', () => {
    const dragged = doc.nodes[0]!;
    const draggedRect = { x: dragged.x, y: dragged.y, width: dragged.width, height: dragged.height };
    // The code card in the fixture is attachable, so the evaluation really runs.
    const card = doc.nodes.find((node) => node.type === 'code')!;
    const exclude = new Set([card.id]);
    attachRoom.calls = 0;

    const started = performance.now();
    for (let frame = 0; frame < 60; frame += 1) {
      const point = { x: draggedRect.x + frame, y: draggedRect.y };
      evaluateAttachCandidates({ ...draggedRect, x: point.x }, card.type, doc, exclude);
      // The same scan a collapsed Note/Code card runs: a zero-size rect at its aim point rather
      // than its own rectangle. Same code path, so it shares this budget rather than getting a
      // performance test of its own.
      evaluateAttachCandidates({ ...point, width: 0, height: 0 }, 'note', doc, exclude);
    }
    // The candidates are worked out once for the gesture — one pass asking each shape whether it has
    // room — not once a frame: 120 evaluations cost one pass, however many frames the drag runs.
    expect(attachRoom.calls).toBeGreaterThan(0);
    expect(attachRoom.calls).toBeLessThanOrEqual(doc.nodes.length);
    // A generous budget on top: this exists to catch an accidental quadratic scan
    // per candidate, not to police milliseconds on a variable CI machine.
    expect(performance.now() - started).toBeLessThan(500);
  });

  /**
   * `touchesSame` is asked after every edit, a drag's every frame included, before anything looks
   * for shapes drawn again in the rest of the file. Counted in reads of the shapes, never in
   * milliseconds: every shape is behind a proxy, and comparing two of them by identity reads nothing.
   */
  it('decides whether an edit touches something drawn again by reading only the shapes that changed', () => {
    let reads = 0;
    const counted = (node: DraftNode): DraftNode => new Proxy(node, { get: (target, key, receiver) => ((reads += 1), Reflect.get(target, key, receiver)) });
    const before = Array.from({ length: 5000 }, (_, i) => counted({ ...createNode({ id: `n${i}`, type: 'service', x: i * 10, y: 0 }), ...(i % 50 === 0 ? { same: `s_${i}` } : {}) }));
    const edited = (index: number, patch: Partial<DraftNode>) => before.map((node, i) => (i === index ? counted({ ...node, ...patch }) : node));

    // One shape dragged, a drawing of something drawn elsewhere at that: nothing to settle, and
    // nothing asked of the other 4,999.
    reads = 0;
    expect(touchesSame(before, edited(2500, { x: 7, y: 7 }))).toBe(false);
    expect(reads).toBeLessThan(100);
    // The same for one renamed: found at the shape itself.
    reads = 0;
    expect(touchesSame(before, edited(2500, { text: 'Renamed' }))).toBe(true);
    expect(reads).toBeLessThan(100);
    // An edit that changes the list's order or length looks each shape up once: a pass, not a scan
    // per shape.
    reads = 0;
    expect(touchesSame(before, [...edited(2500, { x: 7 })].reverse())).toBe(false);
    expect(reads).toBeLessThan(before.length * 4);
  });

  /**
   * Every shape on the canvas asks, on every store update, how many other drawings its thing has
   * (`drawingPeerCount`, for the mark a shared drawing wears). A drag hands the store a new list of
   * shapes every frame, so the index behind the answer is rebuilt every frame: once, in one pass,
   * however many shapes ask, and never at all for a file in which nothing is drawn twice. Counted in
   * reads of the shapes, as above: a second build, or a scan per asker, shows as a multiple.
   */
  it('builds the index of shared drawings once per update, and never for a file without one', () => {
    const SHAPES = 5000;
    /** One pass reads a shape a handful of times (is it shared, has it an inside, is its id a group's). */
    const READS_A_SHAPE = 8;
    let reads = 0;
    const counted = (node: DraftNode): DraftNode => new Proxy(node, { get: (target, key, receiver) => ((reads += 1), Reflect.get(target, key, receiver)) });
    // 500 shared drawings: 250 things, each drawn twice.
    const raw = Array.from({ length: SHAPES }, (_, i) => ({ ...createNode({ id: `n${i}`, type: 'service' as const, x: i * 10, y: 0 }), ...(i % 10 === 0 ? { same: `s_${Math.floor(i / 20)}` } : {}) }));
    expect(raw.filter((node) => node.same).length).toBe(500);
    const stateOf = (nodes: DraftNode[]) => ({ document: { ...createDocument('Shared'), nodes }, path: [] as string[], outer: null });
    const askEveryShape = (state: ReturnType<typeof stateOf>) => {
      let marked = 0;
      // What each shape's selector passes: its own `same`, read off the plain shape so the asking
      // itself is not counted.
      for (const node of raw) if (drawingPeerCount(state, node.same) > 0) marked += 1;
      return marked;
    };

    let nodes = raw.map(counted);
    for (let frame = 0; frame < 30; frame += 1) {
      // A drag frame: one shape moved, every other shape the same object as before.
      nodes = nodes.map((node, i) => (i === 2501 ? counted({ ...raw[2501]!, x: frame }) : node));
      const state = stateOf(nodes);
      reads = 0;
      expect(askEveryShape(state)).toBe(500);
      expect(reads).toBeLessThan(SHAPES * READS_A_SHAPE);
      // Asked again within the same update, by all 5,000: answered from what was built.
      const built = reads;
      askEveryShape(state);
      expect(reads).toBe(built);
    }

    // Nothing drawn twice: no shape passes a `same`, and nothing is read however many ask.
    const plain = stateOf(raw.map((node) => counted({ ...node, same: undefined })));
    reads = 0;
    for (let i = 0; i < SHAPES; i += 1) expect(drawingPeerCount(plain, undefined)).toBe(0);
    expect(reads).toBe(0);
  });

  it('asks nothing of the document for a shape that cannot be attached, frame after frame', () => {
    const service = doc.nodes.find((node) => node.type === 'service')!;
    attachRoom.calls = 0;
    for (let frame = 0; frame < 60; frame += 1) {
      const found = evaluateAttachCandidates({ x: frame, y: 0, width: 100, height: 60 }, service.type, doc, new Set([service.id]));
      expect(found).toEqual({ overlapId: null, centerHitId: null });
    }
    expect(attachRoom.calls).toBe(0);
  });

  /**
   * Resolving which of several overlapping connector corridors a drop aims at
   * (`edges/nearest.ts`) runs on the same throttled probe, over whatever the
   * DOM handed back — a handful of routes, but flattened path geometry each.
   * The cache is what keeps it flat across a long drag.
   */
  it('measures distance to many connector routes repeatedly within budget', () => {
    const routes = Array.from({ length: 24 }, (_, i) => `M 0,${i * 40} L 600,${i * 40} L 600,${i * 40 + 200}`);
    clearPathCache();

    const started = performance.now();
    for (let frame = 0; frame < 120; frame += 1) {
      for (const d of routes) distanceToPath({ x: frame * 4, y: 300 }, d);
    }
    expect(performance.now() - started).toBeLessThan(500);

    // What keeps it flat is that each route is flattened once: asked again, it is the same list —
    // not a new one built over the same path — until the gesture ends and the cache is cleared.
    for (const d of routes) expect(verticesOf(d)).toBe(verticesOf(d));
    const flat = verticesOf(routes[0]!);
    clearPathCache();
    expect(verticesOf(routes[0]!)).not.toBe(flat);
    expect(verticesOf(routes[0]!)).toEqual(flat);
  });

  it('measures the right distance to a cached route', () => {
    clearPathCache();
    const route = 'M 0,0 L 600,0 L 600,200';
    // 300 below the level run, 100 right of the vertical one, and 30 under the level run again.
    expect(distanceToPath({ x: 40, y: 300 }, route)).toBeCloseTo(300);
    expect(distanceToPath({ x: 700, y: 100 }, route)).toBeCloseTo(100);
    expect(distanceToPath({ x: 300, y: 30 }, route)).toBeCloseTo(30);
    // The cached answer is the same answer.
    expect(distanceToPath({ x: 300, y: 30 }, route)).toBeCloseTo(30);
  });

  it('never touches the document (or reprojects) while Focus/Explain state changes', () => {
    const options = {
      selectedNodes: new Set<string>(),
      selectedEdges: new Set<string>(),
      interactive: true,
    };
    const store = useEditorStore;
    store.getState().setDocument(doc);
    try {
      const documentBefore = store.getState().document;
      const projectedBefore = projectNodes(documentBefore, [], options);
      const projectedEdges = projectEdges(documentBefore, [], options);

      // Toggling focus membership is store-only: the state really changes...
      const nodeIds = [doc.nodes[0]!.id, doc.nodes[1]!.id];
      store.getState().enterFocus(nodeIds, []);
      expect(store.getState().focus).toEqual({ active: true, nodeIds, edgeIds: [] });
      store.getState().enterFocus([doc.nodes[2]!.id], []);
      store.getState().exitFocus();
      expect(store.getState().focus.active).toBe(false);

      // ...and the document reference (and therefore the projection) does not.
      const documentAfter = store.getState().document;
      expect(documentAfter).toBe(documentBefore);
      expect(projectNodes(documentAfter, projectedBefore, options)).toBe(projectedBefore);
      expect(projectEdges(documentAfter, projectedEdges, options)).toBe(projectedEdges);

      // Classifying every edge's focus state is a plain per-edge check, not a
      // scan of the whole document each time — stays fast even for all ~180.
      const focus = { active: true, nodeIds, edgeIds: [] };
      const started = performance.now();
      for (const edge of doc.edges) isEdgeFocused(focus, edge);
      expect(performance.now() - started).toBeLessThan(100);
    } finally {
      store.getState().setDocument(createDocument('Untitled'));
    }
  });

  it('lays out, draws and edits a large sequence within budget', () => {
    // 30 participants and 300 messages, a third of them in nested conditions: far past what a
    // sequence usually holds. Laying it out and drawing it from nothing is the cost of opening a
    // file with it; an edit lays it out again, and must not pay for anything else on the canvas.
    const ctx = describeContext(LIGHT);
    const participants = Array.from({ length: 30 }, (_, index) => ({ id: `p${index}`, name: `Service number ${index}`, type: 'service' as const, serviceKind: 'generic' as const }));
    let sequence: DraftSequence = { participants, items: [] };
    for (let index = 0; index < 300; index += 1) {
      const from = participants[index % 30]!.id;
      const to = participants[(index * 7 + 3) % 30]!.id;
      sequence = insertItem(sequence, createMessage({ id: `m${index}`, from, to: to === from ? participants[(index + 1) % 30]!.id : to, label: `Request ${index} with a label of ordinary length` }), { operandId: null, index });
    }
    for (let index = 0; index < 100; index += 10) sequence = wrapItems(sequence, [`m${index}`, `m${index + 1}`, `m${index + 2}`], { id: `f${index}`, operator: index % 20 ? 'alt' : 'loop', guard: 'a condition' });
    const node = { ...createNode({ type: 'sequence', x: 0, y: 0, text: 'Large' }), sequence };

    const started = performance.now();
    const sized = { ...node, ...naturalSequenceSizeFor(node, ctx) };
    const drawn = describeNode(sized, ctx);
    expect(performance.now() - started).toBeLessThan(500);
    expect(drawn.shapes.length).toBeGreaterThan(300);

    // The same sequence asked for again costs nothing: it is laid out once per content.
    const again = performance.now();
    for (let pass = 0; pass < 200; pass += 1) sequenceLayoutFor(sized, ctx);
    expect(performance.now() - again).toBeLessThan(25);

    // One label changed: a new layout, with the participants' heads measured only once ever.
    const edited = { ...sized, sequence: updateMessage(sequence, 'm150', { label: 'Changed' }) };
    const relaid = performance.now();
    describeNode(edited, ctx);
    expect(performance.now() - relaid).toBeLessThan(200);
  });

  it('classifies every edge and node against the active flow step within budget', () => {
    const flow = doc.flows[0]!;
    const started = performance.now();
    for (const edge of doc.edges) explainEdgeTier(stepIndexOf(flow, edge.id), 6);
    // stepIndexOf is a per-flow linear scan (flows stay small by design), run
    // once per edge — the same "stays fast even at scale" budget as Focus.
    expect(performance.now() - started).toBeLessThan(200);
  });

  /**
   * Lanes and obstacle avoidance (Phase 4) add real per-edge work: lane
   * assignment groups every edge once, and obstacle avoidance scans every
   * other node per edge. Both are exercised implicitly by the SVG export
   * budget above; this asserts the cost directly against the full ~180-edge
   * fixture, matching every node as a candidate obstacle — the worst case
   * `DraftEdgeView` and the exporter actually run, once per document commit,
   * not per pointer-move frame (see `interactionActive` in `uiStore.ts`).
   */
  it('assigns lanes and routes with obstacle avoidance for every edge within budget', () => {
    const nodeMap = new Map(doc.nodes.map((node) => [node.id, node]));
    const obstacles = doc.nodes.map(rectOf);

    const started = performance.now();
    const lanes = laneIndex(doc.edges);
    for (const edge of doc.edges) {
      const lane = lanes.get(edge.id)?.offset ?? 0;
      routeEdge(edge, nodeMap, {
        lane,
        obstacles: obstacles.filter((_, i) => doc.nodes[i]!.id !== edge.source && doc.nodes[i]!.id !== edge.target),
      });
    }
    // Generous, for the same reason as the other budgets here: this exists to
    // catch an accidental quadratic blowup, not to police milliseconds.
    expect(performance.now() - started).toBeLessThan(1000);
  });

  /**
   * The canvas routes each connector against only the obstacles near it (`obstaclesForEdge`), so
   * a commit re-renders the connectors around what moved rather than every one on the canvas.
   * That is only sound if the scoped set draws exactly the path the full set draws — which the
   * exporter still uses — and if an untouched connector's set keeps its identity across a commit.
   */
  it('a gesture leaves only the moving nodes out of an untouched connector\'s obstacles', () => {
    const edge = doc.edges.find((e) => obstaclesForEdge(doc.nodes, e.source, e.target).length >= 2)!;
    const obstacles = obstaclesForEdge(doc.nodes, edge.source, edge.target);
    const nodeOf = (rect: (typeof obstacles)[number]) =>
      doc.nodes.find((n) => n.x === rect.x && n.y === rect.y && n.width === rect.width && n.height === rect.height)!;
    const moving = nodeOf(obstacles[0]!);

    expect(withoutNodes(obstacles, new Set())).toBe(obstacles);
    expect(withoutNodes(obstacles, new Set(['not-an-obstacle']))).toBe(obstacles);
    const kept = withoutNodes(obstacles, new Set([moving.id]));
    expect(kept).toHaveLength(obstacles.length - 1);
    expect(kept).not.toContain(obstacles[0]);
  });

  it('scoped obstacles route identically to every node, and stay stable for far-away edits', () => {
    const nodeMap = new Map(doc.nodes.map((node) => [node.id, node]));
    const all = doc.nodes.filter((node) => node.type !== 'group');
    const lanes = laneIndex(doc.edges);
    for (const edge of doc.edges) {
      const lane = lanes.get(edge.id)?.offset ?? 0;
      for (const routing of ['smoothstep', 'straight', 'bezier'] as const) {
        const scoped = routeEdge({ ...edge, routing }, nodeMap, { lane, obstacles: obstaclesForEdge(doc.nodes, edge.source, edge.target) });
        const full = routeEdge({ ...edge, routing }, nodeMap, {
          lane,
          obstacles: all.filter((n) => n.id !== edge.source && n.id !== edge.target).map(rectOf),
        });
        expect(scoped).toEqual(full);
      }
    }

    const before = new Map(doc.edges.map((edge) => [edge.id, obstaclesForEdge(doc.nodes, edge.source, edge.target)]));
    const moved = doc.nodes.find((node) => node.type !== 'group')!;
    const next = updateNode(doc, moved.id, { x: moved.x + 5 });
    const movedRect = rectOf(moved);
    let rerendered = 0;
    for (const edge of doc.edges) {
      const a = before.get(edge.id)!;
      const b = obstaclesForEdge(next.nodes, edge.source, edge.target);
      const shallowEqual = a.length === b.length && a.every((rect, i) => rect === b[i]);
      if (!shallowEqual) rerendered += 1;
      // Only a connector that touches, or had the moved node as an obstacle, may see a new set.
      const involved =
        edge.source === moved.id ||
        edge.target === moved.id ||
        a.some((rect) => rect.x === movedRect.x && rect.y === movedRect.y) ||
        b.some((rect) => rect.x === movedRect.x + 5 && rect.y === movedRect.y);
      if (!involved) expect(shallowEqual).toBe(true);
    }
    expect(rerendered).toBeLessThan(doc.edges.length / 2);
  });

  /**
   * Smart Routing's planner runs over the whole document rather than one edge
   * at a time, and — unlike `laneIndex` — a node move invalidates it, so it
   * re-plans once per drag *commit*. That makes it the one piece of routing
   * whose cost could plausibly grow with the document; this pins it to the
   * same fixture and the same generous budget as the per-edge routing above.
   */
  it('plans routing spines for the whole document within budget', () => {
    const started = performance.now();
    // Ten commits' worth: every shape nudged each time, so the memo cannot help (a fresh array of
    // *unmoved* shapes is a cache hit now — see `sameNodeGeometry`), and this measures real
    // planning work.
    for (let i = 0; i < 10; i += 1) {
      routingPlan(doc.nodes.map((node) => ({ ...node, x: node.x + i })), doc.edges);
    }
    expect(performance.now() - started).toBeLessThan(1000);
  });

  /**
   * Inserting an Architecture Starter must feel instant even onto a full canvas. The cost that
   * could plausibly grow is the placement scan, so this runs every starter against the 100-node
   * fixture: `freeOriginFor` is one pass over the nodes and `buildStarter` is pure, and neither
   * may quietly turn into a whole-canvas layout pass.
   */
  it('places and builds every starter against a full document within budget', () => {
    const nodeCounts: number[] = [];
    const rounds: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      const started = performance.now();
      for (const starter of ARCHITECTURE_STARTERS) {
        const origin = freeOriginFor(doc, starterSize(starter));
        nodeCounts.push(buildStarter(starter, origin).nodes.length);
      }
      rounds.push(performance.now() - started);
    }
    // Measure placement/building, not hundreds of Vitest matcher calls: assertion overhead pushed
    // this over 200 ms under CI coverage even though the starter workload itself was within budget.
    for (const count of nodeCounts) expect(count).toBeGreaterThan(0);
    // The budget is the same 200 ms for the twenty rounds, held on the middle round and not on
    // their sum. The sum failed on CI at 202 ms and again at 230 ms with nothing slower in the
    // code (25 ms on a laptop, before and after): a pause on a busy runner lands in a round or
    // two, while placement turning into a layout pass would slow every one of them.
    rounds.sort((a, b) => a - b);
    expect(rounds[Math.floor(rounds.length / 2)]!).toBeLessThan(10);
  });

  it('reuses the routing plan for an unchanged (nodes, edges) pair', () => {
    expect(routingPlan(doc.nodes, doc.edges)).toBe(routingPlan(doc.nodes, doc.edges));
  });

  /**
   * Crossing bridges cost a whole-document routing pass plus a pairwise sweep over every connector
   * segment, once per commit — the same cadence `routingPlan` runs at, and the same reason for a
   * budget: to catch an accidental quadratic blowup, not to police milliseconds. The plan gives up
   * and draws nothing at all rather than exceed its own op budget, so the failure mode this guards
   * is a slow success, not a hang.
   */
  it('works out every connector\'s crossings within budget', () => {
    const started = performance.now();
    const plan = crossingPlan(doc.nodes, doc.edges);
    for (const edge of doc.edges) plan.crossingsFor(edge.id);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('reuses the crossing plan for an unchanged (nodes, edges) pair', () => {
    expect(crossingPlan(doc.nodes, doc.edges)).toBe(crossingPlan(doc.nodes, doc.edges));
  });

  /**
   * Shared labels (`edges/labelGroups.ts`) route only the connectors that could share one, and look
   * around each shared run rather than at the whole diagram. The worst case is the one it exists for,
   * repeated: 150 shapes each fanning out to six targets under one label, 900 candidate connectors.
   */
  it('works out every shared label within budget, even when every fan-out is a candidate', () => {
    const nodes = [];
    const edges = [];
    for (let hub = 0; hub < 150; hub += 1) {
      const x = (hub % 10) * 1600;
      const y = Math.floor(hub / 10) * 1400;
      nodes.push(createNode({ id: `hub${hub}`, type: 'service', x, y: y + 560, width: 160, height: 80 }));
      for (let branch = 0; branch < 6; branch += 1) {
        nodes.push(createNode({ id: `t${hub}-${branch}`, type: 'service', x: x + 640, y: y + branch * 220, width: 160, height: 80 }));
        edges.push(createEdge({ id: `e${hub}-${branch}`, source: `hub${hub}`, target: `t${hub}-${branch}`, label: 'Pay Credit Card' }));
      }
    }
    const started = performance.now();
    const plan = labelGroupPlan(nodes, edges);
    for (const edge of edges) plan.groupFor(edge.id);
    expect(performance.now() - started).toBeLessThan(1500);
    expect(labelGroupPlan(nodes, edges)).toBe(plan);
    // And a document with nothing to share costs nothing: no connector is even routed.
    const plain = performance.now();
    labelGroupPlan(doc.nodes, doc.edges);
    expect(performance.now() - plain).toBeLessThan(50);
  });

  it('hands every connector that crosses nothing the identical empty list', () => {
    const plan = crossingPlan(doc.nodes, doc.edges);
    const empty = doc.edges.map((edge) => plan.crossingsFor(edge.id)).filter((list) => list.length === 0);
    // One frozen array shared by all of them, so a connector without crossings never re-renders
    // because its list looked new.
    expect(new Set(empty).size).toBe(1);
  });

  it('rebuilds the lane index only when the edges array identity actually changes', () => {
    const first = laneIndex(doc.edges);
    expect(laneIndex(doc.edges)).toBe(first);

    const moved = moveNodes(doc, new Map([[doc.nodes[0]!.id, { x: 10, y: 10 }]]));
    // A node move never touches the edges array (structural sharing).
    expect(laneIndex(moved.edges)).toBe(first);
  });

  /**
   * The save (put) and load (get + validate) round trip for the full fixture stays within budget —
   * not just the in-memory operations above.
   */
  describe('save path through IndexedDB', () => {
    beforeEach(() => {
      globalThis.indexedDB = new IDBFactory();
      __resetKeyCacheForTests();
    });

    it('persists, then loads, the full document within budget', async () => {
      const repository = await IndexedDbRepository.open();

      const savedAt = performance.now();
      await repository.save(doc);
      const saveElapsed = performance.now() - savedAt;
      // Generous, for the same reason as the budgets above: this exists to
      // catch an accidental quadratic in the save path, not to
      // police milliseconds on a variable CI machine.
      expect(saveElapsed).toBeLessThan(2000);

      const loadedAt = performance.now();
      const loaded = await repository.load(doc.metadata.id);
      expect(performance.now() - loadedAt).toBeLessThan(2000);

      expect(loaded!.nodes).toHaveLength(NODE_COUNT);
      expect(loaded!.edges.length).toBe(doc.edges.length);
    });
  });
});

/**
 * Evidence-gathering, not a fix: a prior hardening pass flagged
 * `evaluateAttachCandidates` (`src/canvas/dragTargets.ts`)
 * as an unindexed O(n) scan per pointer-move frame, tested only at the
 * `NODE_COUNT` (100) above — a 50x gap against `LIMITS.maxNodes` (5,000).
 * This runs the exact same hit-testing loop at that real ceiling and asserts
 * a budget generous enough to only catch an accidental quadratic, not to
 * police milliseconds — see the audit's final report for what the measured
 * numbers turned out to be and whether they warrant a follow-up.
 */
describe('drag hit-testing at the schema node/edge ceiling', () => {
  const ceilingDoc = largeDocument(5000, 9000);

  it('builds the fixture at the intended scale', () => {
    expect(ceilingDoc.nodes).toHaveLength(5000);
    expect(ceilingDoc.edges.length).toBeGreaterThan(8000);
  });

  it('runs attach/reparent hit-testing repeatedly over a 5,000-node document within budget', () => {
    const dragged = ceilingDoc.nodes[0]!;
    const draggedRect = { x: dragged.x, y: dragged.y, width: dragged.width, height: dragged.height };
    const exclude = new Set([dragged.id]);

    const started = performance.now();
    for (let frame = 0; frame < 60; frame += 1) {
      const point = { x: draggedRect.x + frame, y: draggedRect.y };
      evaluateAttachCandidates({ ...draggedRect, x: point.x }, dragged.type, ceilingDoc, exclude);
    }
    // 50x the fixture size the equivalent budget above uses (500ms) — generous
    // in the same spirit: this exists to catch an accidental quadratic scan,
    // not to police milliseconds on a variable CI machine.
    expect(performance.now() - started).toBeLessThan(25_000);
  });

  /**
   * Regression for a real hang found manually driving the app at this scale:
   * `computePlan`'s trunk-gap search (`planTrunkGap`/`runBlocked` in
   * `edges/bundles.ts`) re-tests every obstacle node on every `TRUNK_QUANTUM`
   * step of the corridor, for every qualifying fan-out group — a cost with no
   * upper bound as node/edge count grows, unlike the O(n) hit-testing above.
   * At this document's scale it froze the browser's main thread for well over
   * a minute before `MAX_ROUTING_PLAN_OPS` capped the total work. `doc`'s own
   * "plans routing spines... within budget" test above only exercises the
   * 100-node fixture, which never had enough obstacles or corridor width to
   * reach the pathological case — this is the ceiling-scale counterpart.
   */
  it('plans routing spines for a 5,000-node document without hanging the main thread', () => {
    const started = performance.now();
    routingPlan(ceilingDoc.nodes, ceilingDoc.edges);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

/**
 * Depth costs a canvas that has none exactly nothing, and a canvas that has plenty very little.
 * Reassembling the file walks one chain of owners, so an edit three rooms down is the same work
 * as an edit at the top plus a handful of array copies — but the identity guarantees matter as
 * much as the milliseconds: the editor compares rooms by identity to decide whether an operation
 * changed anything, and to skip re-rendering what it didn't.
 */
describe('depth', () => {
  /** The 100-node fixture, then the same again inside three shapes of it, three rooms deep. */
  function nestedDocument(): DraftDocument {
    const base = largeDocument();
    const room = (depth: number): DraftDocument['nodes'][number]['inside'] => ({
      nodes: largeDocument().nodes.map((node, index) =>
        index < 3 && depth > 0 ? { ...node, inside: room(depth - 1) } : node,
      ),
      edges: [],
      flows: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    });
    return { ...base, nodes: base.nodes.map((node, index) => (index < 3 ? { ...node, inside: room(2) } : node)) };
  }

  it('costs a canvas nobody looked inside nothing at all', () => {
    const flat = largeDocument();
    expect(viewOf(flat, [])).toBe(flat);
    expect(embed(flat, [], flat)).toBe(flat);
  });

  it('reads and writes a room three deep well inside a frame', () => {
    const file = nestedDocument();
    const path = [file.nodes[0]!.id, file.nodes[0]!.inside!.nodes[0]!.id, file.nodes[0]!.inside!.nodes[0]!.inside!.nodes[0]!.id];
    expect(viewOf(file, path)).toBeDefined();

    const started = performance.now();
    let current = file;
    for (let edit = 0; edit < 60; edit += 1) {
      const view = viewOf(current, path)!;
      const nodes = view.nodes.map((node, index) => (index === 0 ? { ...node, x: node.x + 1 } : node));
      current = embed(current, path, { ...view, nodes });
    }
    expect(performance.now() - started).toBeLessThan(500);

    // Sixty edits deep in, the rooms nobody touched are still the same objects — which is what
    // keeps history snapshots cheap and stops the canvas re-rendering rooms that did not change.
    expect(current.nodes[1]).toBe(file.nodes[1]);
    expect(current.nodes[0]!.inside!.nodes[1]).toBe(file.nodes[0]!.inside!.nodes[1]);
  });

  it('counts every room once, at any size', () => {
    const file = nestedDocument();
    const started = performance.now();
    const counted = totals(file);
    expect(performance.now() - started).toBeLessThan(100);
    expect(counted.nodes).toBeGreaterThan(NODE_COUNT);
  });

  /**
   * The shapes a file can actually take, rather than one of them once. What has to hold across all
   * of them is the same promise: reading, writing and reassembling cost what the file holds, and
   * nothing about depth is quadratic in the number of rooms or in how deep they go.
   */
  describe('the shapes a nested file comes in', () => {
    /** `owners` shapes each holding a room of `each` shapes, `deep` levels down. */
    function spread(owners: number, each: number, deep: number): DraftDocument {
      const graph = (level: number): DraftDocument['nodes'][number]['inside'] => ({
        nodes: Array.from({ length: each }, (_, i) => {
          const node = createNode({ type: 'service', x: i * 200, y: level * 200 });
          return level > 0 ? { ...node, inside: graph(level - 1) } : node;
        }),
        edges: [],
        flows: [],
        viewport: { x: 0, y: 0, zoom: 1 },
      });
      const nodes = Array.from({ length: owners }, (_, i) => {
        const node = createNode({ type: 'service', x: i * 200, y: 0 });
        return deep > 0 ? { ...node, inside: graph(deep - 1) } : node;
      });
      return { ...createDocument('Spread'), nodes };
    }

    const shapes: [string, () => DraftDocument][] = [
      ['a large canvas with nothing inside anything', () => largeDocument()],
      ['a large canvas with a few shallow rooms', () => spread(60, 12, 1)],
      ['three levels, spread out', () => spread(12, 6, 3)],
      ['one very large room', () => spread(1, 400, 1)],
      ['many owners, small rooms', () => spread(200, 3, 1)],
    ];

    it.each(shapes)('validates, serializes and counts %s within budget', (_label, build) => {
      const file = build();
      const text = (() => {
        const started = performance.now();
        const out = serializeDocument(file);
        expect(performance.now() - started).toBeLessThan(500);
        return out;
      })();

      const started = performance.now();
      const parsed = parseDocument(text);
      expect(performance.now() - started).toBeLessThan(500);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;

      const counting = performance.now();
      expect(totals(parsed.document).nodes).toBe(totals(file).nodes);
      expect(performance.now() - counting).toBeLessThan(100);
    });

    it.each(shapes)('walks into the deepest room of %s and edits it within budget', (_label, build) => {
      const file = build();
      // The deepest path this shape has.
      const path: string[] = [];
      let node = file.nodes[0];
      while (node) {
        path.push(node.id);
        node = node.inside?.nodes[0];
      }
      if (path.length === 0) return;

      const started = performance.now();
      let current = file;
      for (let edit = 0; edit < 100; edit += 1) {
        const view = viewOf(current, path)!;
        current = embed(current, path, { ...view, nodes: view.nodes.map((n, i) => (i === 0 ? { ...n, x: n.x + 1 } : n)) });
      }
      expect(performance.now() - started).toBeLessThan(500);
      // Everything the edits did not touch is still the same object, however wide the file is.
      expect(current.nodes.at(-1)).toBe(file.nodes.at(-1));
    });

    /**
     * The one thing depth is not allowed to cost. A room is handed to the rest of the app as an
     * ordinary document, so reading one has to be free however much file is around it — otherwise
     * every pointer move, hover and render inside a deep room would pay for the whole tree.
     */
    it('hands back the same room object every time, at every size', () => {
      for (const [, build] of shapes) {
        const file = build();
        const path = file.nodes[0]?.inside ? [file.nodes[0]!.id] : [];
        if (path.length === 0) continue;
        const first = viewOf(file, path);
        const started = performance.now();
        for (let read = 0; read < 10_000; read += 1) expect(viewOf(file, path)).toBe(first);
        // The `toBe` checks above are what actually prove the cache hit; this is only a guard
        // against a real cliff (an accidental deep clone would cost far more than a CI runner's
        // usual variance), so it needs headroom a shared runner's noise won't eat into.
        expect(performance.now() - started).toBeLessThan(400);
      }
    });
  });
});

/**
 * Collaboration diffs the owner's file on every commit and applies every collaborator's commit, so
 * both run once per keystroke on every copy in a session. Identity does the work: a keystroke changes
 * one node, and neither side may walk the other thousand by value — the index of the previous file
 * is already cached, so each commit indexes one new file and compares one element.
 */
describe('collaboration on a thousand-shape document', () => {
  const NODES = 1000;
  const shapes = Array.from({ length: NODES }, (_, i) => createNode({ type: 'service', text: `Service ${i}`, x: (i % 40) * 220, y: Math.floor(i / 40) * 140 }));
  const wires = shapes.slice(1).map((node, i) => createEdge({ source: shapes[i]!.id, target: node.id, label: `call ${i}` }));
  const base = addEdges(addNodes(createDocument('Shared'), shapes), wires);

  it('diffs and applies a keystroke without rereading the document', () => {
    const timings: number[] = [];
    let current = base;
    diffFile(current, current);
    for (let key = 0; key < 200; key += 1) {
      const next = updateNode(current, shapes[key % NODES]!.id, { text: `Typed ${key}` });
      const started = performance.now();
      const changes = diffFile(current, next);
      const applied = applyChanges(current, changes);
      timings.push(performance.now() - started);
      expect(changes).toHaveLength(1);
      expect(applied.edges).toBe(current.edges);
      current = next;
    }
    timings.sort((a, b) => a - b);
    // The budget is under a millisecond on a laptop (p95 ~0.5 ms). The median is the cliff guard: a
    // garbage collection or a busy CI runner lands in the tail, never in the middle, while a by-value
    // walk of the document would move the middle by an order of magnitude.
    expect(timings[Math.floor(timings.length / 2)]!).toBeLessThan(4);
  });
});

it('reuses plans after a sequence display edit and replans when a participant anchor moves', () => {
  const doc = largeDocument();
  const a = { id: 'a', name: 'API', type: 'service' as const };
  const b = { id: 'b', name: 'Worker', type: 'service' as const };
  const node = { ...createNode({ type: 'sequence', x: 5000, y: 4000 }), width: 600, height: 280,
    sequence: { participants: [a, b], items: [] } as DraftSequence };
  const original = [...doc.nodes, node];
  const toggled = [...doc.nodes, { ...node, sequence: { ...node.sequence, numberMessages: false } }];
  const first = crossingPlan(original, doc.edges);
  expect(crossingPlan(toggled, doc.edges)).toBe(first);
  const anchor = createEdge({ source: node.id, target: doc.nodes[0]!.id, sourceAnchor: { side: 'left', offset: 0.5, participantId: a.id } });
  const anchored = [...doc.edges, anchor];
  const plan = crossingPlan(original, anchored);
  expect(crossingPlan(toggled, anchored)).toBe(plan);
  const reordered = [...doc.nodes, { ...node, sequence: { ...node.sequence, participants: [b, a] } }];
  expect(crossingPlan(reordered, anchored)).not.toBe(plan);
});


/**
 * Arrange and Tidy up are bounded by work, not by the clock (`agent/layoutPlan.ts`): units of drawing,
 * the same on every machine. What this holds is that bound — the units spent stay within a small
 * multiple of the budget, where the unbounded search spent 235,000 on a 100-shape diagram and took
 * minutes — and that a diagram too big for it says so (`partial`) instead of silently doing less. Times
 * are recorded, not asserted: they are a machine's, and the work is what must not regress.
 *
 * Measured at 100 / 300 / 1000 shapes of the starters' own composition (`benchmark/workloads`). The
 * overshoot is real and small: a first candidate arrangement is one step the budget cannot stop in the
 * middle of, so the bound is a multiple, not the budget itself.
 */
describe('Arrange and Tidy up are bounded by work, at 100, 300 and 1000 shapes', () => {
  const OVERSHOOT = 6;
  const SIZES = [100, 300, 1000] as const;
  const record = (what: string, size: number, ms: number, detail: string) => process.stdout.write(`[layout] ${what} ${size} shapes: ${Math.round(ms)} ms, ${detail}\n`);

  it.each(SIZES)('Tidy up on %i shapes spends no more than its budget allows', (size) => {
    const doc = buildDocumentForNodeCount(size);
    const budget = tidyBudget(doc.edges.length);
    const started = performance.now();
    const result = planTidy(doc);
    const elapsed = performance.now() - started;
    const used = result.kind === 'plan' ? result.plan.used : result.used;
    const partial = result.kind === 'plan' ? result.plan.partial : result.partial;
    record('tidy', doc.nodes.length, elapsed, `${used} units of ${budget}${partial ? ', stopped early' : ''}`);
    expect(used).toBeLessThanOrEqual(budget * 1.5);
    // Stopping early is said, and only ever because the budget was reached — or, on a machine too slow
    // to spend it (a shared CI runner took the whole backstop to spend 43,645 of 60,120 units), the
    // wall-clock net behind it, which is what that net is for.
    if (partial && elapsed < LAYOUT_BACKSTOP_MS) expect(used).toBeGreaterThanOrEqual(budget);
  }, 120_000);

  it.each([100, 300] as const)('Arrange on %i shapes spends a bounded amount of work and says when it stopped early', (size) => {
    const doc = buildDocumentForNodeCount(size);
    const started = performance.now();
    const result = planArrange(doc);
    expect(result.kind).toBe('plan');
    if (result.kind !== 'plan') return;
    const { plan } = result;
    record('arrange', doc.nodes.length, performance.now() - started, `${plan.used} units of ${ARRANGE_WORK_UNITS}, ${Object.keys(plan.options).join(' and ')}${plan.partial ? ', stopped early' : ''}${plan.alternativeSkipped ? ', one direction only' : ''}`);
    expect(plan.used).toBeLessThanOrEqual(ARRANGE_WORK_UNITS * OVERSHOOT);
    // A diagram this size spends its budget on the first direction: said, not silently left out.
    expect(plan.partial).toBe(true);
    expect(Object.keys(plan.options).length === 1).toBe(plan.alternativeSkipped);
  }, 120_000);

  // The thousand-shape Arrange is a quarter-minute of CPU: recorded when asked for (`PERF_ARRANGE_1000=1`).
  it.skipIf(!process.env.PERF_ARRANGE_1000)('Arrange on 1000 shapes spends a bounded amount of work', () => {
    const doc = buildDocumentForNodeCount(1000);
    const started = performance.now();
    const result = planArrange(doc);
    expect(result.kind).toBe('plan');
    if (result.kind !== 'plan') return;
    record('arrange', doc.nodes.length, performance.now() - started, `${result.plan.used} units of ${ARRANGE_WORK_UNITS}`);
    expect(result.plan.used).toBeLessThanOrEqual(ARRANGE_WORK_UNITS * OVERSHOOT);
  }, 300_000);
});

/**
 * Build-up (a flow whose picture arrives as it is told) must cost ordinary editing nothing. Every
 * shape and connector asks about it on every store update; and its stylesheet asks every shape and
 * connector what it holds (`:has`), which a browser keeps answered on every change to the canvas
 * for as long as the rules are in the page. Both were measured: with the rules in the editor's own
 * stylesheet, dragging one shape among 200 took 34% of the main thread where it had taken 26%,
 * typing a label 65% where it had taken 46%, and a click on a shape missed a frame.
 */
describe('build-up while nothing is being presented', () => {
  const NODES = 400;
  const UPDATES = 60;

  it('asks nothing of the document, and answers every shape and connector with the same primitive, update after update', () => {
    const nodes = Array.from({ length: NODES }, (_, index) => createNode({ id: `n${index}`, type: 'service', x: index * 200, y: 0 }));
    const edges = nodes.slice(1).map((node, index) => createEdge({ id: `e${index}`, source: nodes[index]!.id, target: node.id }));
    const flow = { ...createFlow({ title: 'Told' }), buildUp: true as const, steps: edges.slice(0, 20).map((edge, index) => ({ id: `s${index}`, edgeId: edge.id })) };
    const base = { ...createDocument('Big'), nodes, edges, flows: [flow] };
    let reads = 0;
    /** The document as each update leaves it, counting every look at what build-up is worked out from. */
    const counted = (doc: DraftDocument): DraftDocument =>
      new Proxy(doc, {
        get(target, key, receiver) {
          if (key === 'nodes' || key === 'edges' || key === 'flows') reads += 1;
          return Reflect.get(target, key, receiver);
        },
      });
    const atRest = { active: false, flowId: null, step: 0 };
    const answers = new Set<unknown>();
    let doc: DraftDocument = base;
    for (let update = 0; update < UPDATES; update += 1) {
      // One shape moved: a new document and a new nodes array, as a drag frame makes.
      doc = moveNodes(doc, new Map([['n0', { x: update, y: update }]]));
      const state = { document: counted(doc), flowPlayback: atRest };
      expect(buildUpOf(state)).toBeNull();
      for (const node of nodes) answers.add(nodeBuildUp(state, node.id)).add(nodeRevealWait(state, node.id));
      for (const edge of edges) answers.add(edgeBuildUp(state, edge.id)).add(edgeRevealLate(state, edge.id));
      expect(explaining(state)).toBe(false);
    }
    expect(reads).toBe(0);
    expect([...answers]).toEqual([null, false]);
    // A connector's line jumps are the plan's own list, not a copy of it.
    const crossings = crossingPlan(doc.nodes, doc.edges).crossingsFor('e0');
    expect(seenCrossings(crossings, null)).toBe(crossings);
  });

  it('keeps its rules out of the stylesheets the editor always has', () => {
    const always = ['tokens.css', 'app.css', 'share.css', 'canvas.css'];
    for (const name of always) {
      const css = readFileSync(resolve(process.cwd(), 'src/styles', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(css, name).not.toMatch(/data-buildup|data-reveal[=\]]|data-drawing|dc-edge-draw/);
    }
    // They are in a sheet of their own, which only a presentation that builds up puts in the page
    // (`canvas/BuildUpStyles.tsx`, `tests/build-up-styles.test.tsx`).
    const own = readFileSync(resolve(process.cwd(), 'src/styles/buildUp.css'), 'utf8');
    expect(own).toMatch(/:has\(\.dc-node\[data-buildup='unseen'\]\)/);
    const canvas = readFileSync(resolve(process.cwd(), 'src/canvas/Canvas.tsx'), 'utf8');
    expect(canvas).toContain('<BuildUpStyles />');
    expect(readFileSync(resolve(process.cwd(), 'src/ui/Editor/EditorScreen.tsx'), 'utf8')).not.toContain('buildUp.css');
  });

  it('styles the pointer of a connector being drawn from the few elements it marks, never from the canvas', () => {
    // `.dc-canvas[data-connecting] .react-flow__handle` and its like had every shape, every handle
    // (twelve a shape) and every connector restyled when a connector's drag began and again when
    // it ended: the frame a connector landed in ran half as long again as 1.22.1's, 2.0.0-rc.1's
    // one confirmed slowdown. The marks are on the pane, the shape the line left and the one thing
    // the pointer is over (`Canvas.tsx`'s `markConnecting`).
    const always = ['tokens.css', 'app.css', 'share.css', 'canvas.css', 'cursors.css'];
    for (const name of always) {
      const css = readFileSync(resolve(process.cwd(), 'src/styles', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      // No rule reads the canvas's own mark: it is there for whoever asks whether a connector is being drawn.
      expect(css, name).not.toMatch(/\.dc-canvas\[data-connecting\]/);
    }
    const canvasCss = readFileSync(resolve(process.cwd(), 'src/styles/canvas.css'), 'utf8');
    expect(canvasCss).toContain('.dc-canvas .react-flow__pane[data-connecting]');
    expect(canvasCss).toContain('.dc-canvas .react-flow__node[data-connect-over]:not([data-connect-from]) .dc-node');
    const canvas = readFileSync(resolve(process.cwd(), 'src/canvas/Canvas.tsx'), 'utf8');
    expect(canvas).toContain("setAttribute('data-connect-over', '')");
  });

  it('keeps the story own rules out of the stylesheets the editor always has', () => {
    // What kind of signal travels and how it lands are styled from the canvas's root over every
    // shape and connector: a cost of presenting, mounted by `canvas/StoryStyles.tsx` and by
    // nothing else (`tests/story-styles.test.tsx`).
    const always = ['tokens.css', 'app.css', 'share.css', 'canvas.css'];
    for (const name of always) {
      const css = readFileSync(resolve(process.cwd(), 'src/styles', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(css, name).not.toMatch(/data-signal|data-arrival|data-via/);
    }
    const own = readFileSync(resolve(process.cwd(), 'src/styles/story.css'), 'utf8');
    expect(own).toMatch(/\.dc-canvas\[data-story\] \.dc-signal\[data-signal='event'\]/);
    const canvas = readFileSync(resolve(process.cwd(), 'src/canvas/Canvas.tsx'), 'utf8');
    expect(canvas).toContain('<StoryStyles />');
    for (const file of ['src/ui/Editor/EditorScreen.tsx', 'src/main.tsx']) {
      expect(readFileSync(resolve(process.cwd(), file), 'utf8'), file).not.toContain('story.css');
    }
  });
});
