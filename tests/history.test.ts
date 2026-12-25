import { DEFAULTS, LIMITS } from '../src/document/limits';
import { parseDocument } from '../src/document/validate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument, createNode } from '../src/document/factory';
import { addFlow, createFlow, deleteFlow } from '../src/document/flow';
import { HISTORY_LIMIT } from '../src/history/HistoryStack';
import { __resetClipboardSync, __resetInteraction, documentWithLiveViewport, fileOf, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';

const store = useEditorStore;

function reset() {
  __resetInteraction();
  __resetClipboardSync();
  store.setState({
    document: createDocument('History'),
    path: [],
    outer: null,
    liveViewport: null,
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    clipboard: null,
    pasteRepeat: 0,
    revision: 0,
  });
}

describe('undo and redo', () => {
  beforeEach(reset);

  it('records one entry per discrete command', () => {
    const state = store.getState();
    state.addNode({ type: 'note', x: 0, y: 0, text: 'A' });
    state.addNode({ type: 'note', x: 200, y: 0, text: 'B' });
    expect(store.getState().history.past).toHaveLength(2);

    store.getState().undo();
    expect(store.getState().document.nodes).toHaveLength(1);
    store.getState().undo();
    expect(store.getState().document.nodes).toHaveLength(0);

    store.getState().redo();
    store.getState().redo();
    expect(store.getState().document.nodes).toHaveLength(2);
    expect(store.getState().document.nodes[1]!.text).toBe('B');
  });

  it('collapses a whole drag into a single undo step', () => {
    const node = store.getState().addNode({ type: 'note', x: 0, y: 0 });
    const historyBefore = store.getState().history.past.length;

    store.getState().beginInteraction('Move');
    // Simulates the per-frame position stream React Flow emits during a drag.
    for (let frame = 1; frame <= 30; frame += 1) {
      store.getState().commitPositions(new Map([[node.id, { x: frame * 4, y: frame * 2 }]]));
    }
    store.getState().endInteraction();

    expect(store.getState().history.past).toHaveLength(historyBefore + 1);
    expect(store.getState().document.nodes[0]!.x).toBe(120);

    store.getState().undo();
    expect(store.getState().document.nodes[0]!.x).toBe(0);
    expect(store.getState().document.nodes[0]!.y).toBe(0);
  });

  it('a still-open interaction stops recording history until it is explicitly closed', () => {
    // Regression for a bug where a resize interrupted by switching to Presentation Mode
    // mid-drag unmounted `NodeResizer` without its own `onResizeEnd` ever firing — leaving the
    // interaction bracket open indefinitely, and every document edit the user made next silently
    // stopped creating history entries. `DraftNodeView` now detects this (readOnly flips true
    // while still resizing) and finishes the gesture itself by calling `endInteraction()`, the
    // same call `onResizeEnd` would have made — this test proves that call is what restores
    // normal history recording afterward.
    const node = store.getState().addNode({ type: 'note', x: 0, y: 0 });
    const before = store.getState().history.past.length;

    store.getState().beginInteraction('Resize');
    store.getState().commitPositions(new Map([[node.id, { x: 40, y: 0 }]]));

    // While the interaction is still open, an unrelated edit is folded into it rather than
    // recorded on its own — this is the stuck state itself.
    const other = store.getState().addNode({ type: 'note', x: 300, y: 0 });
    expect(store.getState().history.past).toHaveLength(before);

    // What the new cleanup effect does instead of leaving the interaction open.
    store.getState().endInteraction();
    expect(store.getState().history.past).toHaveLength(before + 1);

    // History recording is no longer stuck: a further, unrelated edit gets its own entry.
    store.getState().updateNodeById(other.id, { x: 500 }, 'Move');
    expect(store.getState().history.past).toHaveLength(before + 2);
  });

  it('a second beginInteraction before the first is closed auto-closes it as its own entry', () => {
    // Adversarial case: a resize interrupted by a drag starting on the same node before
    // `onResizeEnd` fires (e.g. a fast pointer sequence) would call `beginInteraction` twice with
    // no `endInteraction` in between. Regression for a real bug: `beginInteraction` used to
    // overwrite `interaction` unconditionally, silently rebasing the new gesture's "before" onto
    // the first gesture's already-mutated document — permanently baking the first gesture's change
    // into the document with no way to undo it on its own. It must instead auto-close the still-open
    // interaction as its own history entry before starting the new one.
    const node = store.getState().addNode({ type: 'note', x: 0, y: 0, width: 176, height: 68 });
    const before = store.getState().history.past.length;

    store.getState().beginInteraction('Resize');
    store.getState().updateNodeById(node.id, { width: 260 }, 'Resize');

    store.getState().beginInteraction('Move');
    store.getState().commitPositions(new Map([[node.id, { x: 50, y: 0 }]]));
    store.getState().endInteraction();

    expect(store.getState().history.past).toHaveLength(before + 2);
    store.getState().undo();
    expect(store.getState().document.nodes[0]!.x).toBe(0);
    expect(store.getState().document.nodes[0]!.width).toBe(260);
    store.getState().undo();
    expect(store.getState().document.nodes[0]!.width).toBe(176);
  });

  /**
   * Giving a gesture up put its baseline back with the baseline's own, older stamp: after an autosave
   * mid-drag, the Library's edited time ran backwards and a reload misjudged which copy was newer.
   */
  it('a gesture given up is put back stamped as a change, never with its older stamp', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    try {
      const node = store.getState().addNode({ type: 'note', x: 0, y: 0 });
      now.mockReturnValue(2_000);
      store.getState().beginInteraction('Make room');
      store.getState().pushRoom(store.getState().document, { axis: 'x', at: -10, delta: 50 });
      expect(store.getState().document.nodes[0]!.x).toBe(node.x + 50);
      now.mockReturnValue(3_000);
      store.getState().abandonInteraction();
      expect(store.getState().document.nodes[0]!.x).toBe(node.x);
      expect(store.getState().document.metadata.updatedAt).toBe(3_000);
      expect(store.getState().history.past).toHaveLength(1);
    } finally {
      now.mockRestore();
    }
  });

  it('creates no entry for a click that moved nothing', () => {
    const node = store.getState().addNode({ type: 'note', x: 10, y: 10 });
    const before = store.getState().history.past.length;

    store.getState().beginInteraction('Move');
    store.getState().commitPositions(new Map([[node.id, { x: 10, y: 10 }]]));
    store.getState().endInteraction();

    expect(store.getState().history.past).toHaveLength(before);
  });

  it('a gesture can close under a different label than it opened with', () => {
    const node = store.getState().addNode({ type: 'note', x: 10, y: 10 });
    store.getState().beginInteraction('Move');
    store.getState().commitPositions(new Map([[node.id, { x: 50, y: 10 }]]));
    store.getState().endInteraction('Attach');
    expect(store.getState().history.past.at(-1)!.label).toBe('Attach');
  });

  it('coalesces repeated nudges of one selection, but not of different selections', () => {
    const a = store.getState().addNode({ type: 'note', x: 0, y: 0 });
    const b = store.getState().addNode({ type: 'note', x: 300, y: 0 });
    const before = store.getState().history.past.length;

    store.getState().setSelection({ nodes: [a.id], edges: [] });
    store.getState().nudgeSelection(1, 0);
    store.getState().nudgeSelection(1, 0);
    expect(store.getState().history.past).toHaveLength(before + 1);

    store.getState().setSelection({ nodes: [b.id], edges: [] });
    store.getState().nudgeSelection(1, 0);
    expect(store.getState().history.past).toHaveLength(before + 2);

    store.getState().undo();
    expect(store.getState().document.nodes.find((n) => n.id === a.id)!.x).toBe(2);
    expect(store.getState().document.nodes.find((n) => n.id === b.id)!.x).toBe(300);
  });

  it('coalesces a burst of changes to a setting into one undo step', () => {
    const before = store.getState().history.past.length;
    for (const grid of ['lines', 'none', 'lines'] as const) {
      store.getState().updateSettings({ grid }, { coalesceKey: 'grid' });
    }
    expect(store.getState().history.past).toHaveLength(before + 1);
  });

  it('a coalesced burst that ends where it started leaves no undo step', () => {
    const { grid } = store.getState().document.settings;
    const before = store.getState().history.past.length;
    for (const next of ['lines', 'none', grid] as const) {
      store.getState().updateSettings({ grid: next }, { coalesceKey: 'grid' });
    }
    expect(store.getState().history.past).toHaveLength(before);
  });

  it('a multi-selection recolour through an interaction is one undo step', () => {
    const a = store.getState().addNode({ type: 'service', x: 0, y: 0 });
    const b = store.getState().addNode({ type: 'service', x: 300, y: 0 });
    const before = store.getState().history.past.length;
    store.getState().beginInteraction('Recolour');
    for (const node of [a, b]) store.getState().updateNodeById(node.id, { accent: 'rose' }, 'Recolour');
    store.getState().endInteraction();
    expect(store.getState().history.past).toHaveLength(before + 1);
  });

  it('a delete that names no new selection drops the removed ids from it', () => {
    const queue = store.getState().addNode({ type: 'queue', x: 0, y: 0 });
    store.getState().addDeadLetterQueue(queue.id);
    const dlq = store.getState().document.nodes.find((n) => n.deliveryRole === 'dead-letter')!;
    store.getState().setSelection({ nodes: [queue.id, dlq.id], edges: [] });
    store.getState().removeDeadLetterQueue(queue.id);
    expect(store.getState().selection.nodes).toEqual([queue.id]);
  });

  it('coalesces consecutive text edits on the same node', () => {
    const node = store.getState().addNode({ type: 'note', x: 0, y: 0, text: '' });
    const before = store.getState().history.past.length;

    for (const text of ['O', 'Or', 'Ord', 'Orde', 'Order']) {
      store.getState().updateNodeText(node.id, text);
    }

    expect(store.getState().document.nodes[0]!.text).toBe('Order');
    expect(store.getState().history.past).toHaveLength(before + 1);

    store.getState().undo();
    expect(store.getState().document.nodes[0]!.text).toBe('');
  });

  it('does not coalesce edits to different nodes', () => {
    const a = store.getState().addNode({ type: 'note', x: 0, y: 0 });
    const b = store.getState().addNode({ type: 'note', x: 100, y: 0 });
    const before = store.getState().history.past.length;

    store.getState().updateNodeText(a.id, 'A');
    store.getState().updateNodeText(b.id, 'B');

    expect(store.getState().history.past).toHaveLength(before + 2);
  });

  it('restores the selection an action was performed with', () => {
    const node = store.getState().addNode({ type: 'note', x: 0, y: 0 });
    store.getState().setSelection({ nodes: [node.id], edges: [] });
    store.getState().deleteSelection();

    expect(store.getState().document.nodes).toHaveLength(0);
    store.getState().undo();
    expect(store.getState().selection.nodes).toEqual([node.id]);
  });

  it('discards the redo branch once a new action is taken', () => {
    store.getState().addNode({ type: 'note', x: 0, y: 0 });
    store.getState().undo();
    expect(store.getState().history.future).toHaveLength(1);

    store.getState().addNode({ type: 'note', x: 50, y: 50 });
    expect(store.getState().history.future).toHaveLength(0);
  });

  /**
   * `undo`/`redo` swap `document` directly rather than through `setDocument`
   * (which resets everything, correctly, for an unrelated document) — so
   * unlike a fresh open, `selectedFlowId`/`focus` used to keep pointing at
   * ids the restored document no longer has. Confirmed non-crashing
   * everywhere it's read (every consumer already guards with
   * `.find()`/optional-chaining), but a real state-hygiene gap. `flowPlayback`
   * already self-heals the same way via its own effect
   * (`useFlowPlayback.ts`) — this mirrors that for the fields undo/redo
   * themselves own.
   */
  it('undo clears selectedFlowId when the selected flow no longer exists in the restored document', () => {
    const flowId = store.getState().createFlow('Checkout')!;
    store.getState().setSelectedFlowId(flowId);
    expect(store.getState().selectedFlowId).toBe(flowId);

    store.getState().undo();
    expect(store.getState().document.flows).toHaveLength(0);
    expect(store.getState().selectedFlowId).toBeNull();

    store.getState().redo();
    expect(store.getState().document.flows).toHaveLength(1);
    // Redo restores the flow, but does not re-select it on its own — the
    // reconciliation only ever drops a now-invalid reference, it never
    // re-adds one that was already cleared.
    expect(store.getState().selectedFlowId).toBeNull();
  });

  it('undo drops focused ids that no longer exist, exiting focus entirely once none survive', () => {
    const a = store.getState().addNode({ type: 'note', x: 0, y: 0 });
    const b = store.getState().addNode({ type: 'note', x: 100, y: 0 });
    store.getState().enterFocus([a.id, b.id], []);

    // Undoes only the most recent command — creating `b` — leaving `a` and
    // the focus set partially, not fully, invalidated.
    store.getState().undo();
    expect(store.getState().document.nodes.map((n) => n.id)).toEqual([a.id]);
    expect(store.getState().focus).toEqual({ active: true, nodeIds: [a.id], edgeIds: [] });

    // Undoing the remaining command removes `a` too — nothing focused
    // survives, so focus exits entirely rather than being left active with
    // an empty member set.
    store.getState().undo();
    expect(store.getState().document.nodes).toHaveLength(0);
    expect(store.getState().focus).toEqual({ active: false, nodeIds: [], edgeIds: [] });
  });

  it('keeps the viewport out of the undo stack', () => {
    const before = store.getState().history.past.length;
    const { document, revision } = store.getState();
    store.getState().persistViewport({ x: 100, y: 200, zoom: 1.5 });
    expect(documentWithLiveViewport(store.getState()).viewport.zoom).toBe(1.5);
    expect(store.getState().history.past).toHaveLength(before);
    // Not an edit at all: same document (so no `updatedAt` bump and no re-render of its
    // subscribers), same revision.
    expect(store.getState().document).toBe(document);
    expect(store.getState().revision).toBe(revision);
  });

  it('undoes and redoes connection creation and deletion', () => {
    const a = store.getState().addNode({ type: 'service', x: 0, y: 0 });
    const b = store.getState().addNode({ type: 'database', x: 300, y: 0 });
    const edge = store.getState().connect(a.id, b.id)!;
    expect(store.getState().document.edges).toHaveLength(1);

    store.getState().setSelection({ nodes: [], edges: [edge.id] });
    store.getState().deleteSelection();
    expect(store.getState().document.edges).toHaveLength(0);

    store.getState().undo();
    expect(store.getState().document.edges).toHaveLength(1);
    store.getState().undo();
    expect(store.getState().document.edges).toHaveLength(0);
    store.getState().redo();
    expect(store.getState().document.edges).toHaveLength(1);
  });

  it('refuses to connect a node to itself, or to duplicate a connection', () => {
    const a = store.getState().addNode({ type: 'note', x: 0, y: 0 });
    const b = store.getState().addNode({ type: 'note', x: 200, y: 0 });
    expect(store.getState().connect(a.id, a.id)).toBeNull();
    expect(store.getState().connect(a.id, b.id)).not.toBeNull();
    expect(store.getState().connect(a.id, b.id)).toBeNull();
    expect(store.getState().document.edges).toHaveLength(1);
  });

  it('refuses a reconnect onto a pair another connector already joins, but still re-sides one', () => {
    const a = store.getState().addNode({ type: 'service', x: 0, y: 0 });
    const b = store.getState().addNode({ type: 'service', x: 300, y: 0 });
    const c = store.getState().addNode({ type: 'service', x: 0, y: 300 });
    store.getState().connect(a.id, b.id);
    const cb = store.getState().connect(c.id, b.id)!;
    const before = store.getState().history.past.length;

    store.getState().reconnectEdge(cb.id, 'source', a.id, undefined);
    expect(store.getState().document.edges.filter((e) => e.source === a.id && e.target === b.id)).toHaveLength(1);
    expect(store.getState().history.past).toHaveLength(before);

    store.getState().reconnectEdge(cb.id, 'target', b.id, 'left');
    expect(store.getState().document.edges.find((e) => e.id === cb.id)!.targetAnchor?.side).toBe('left');
  });

  it('re-sides one of two connectors that already share a pair (Saga command + compensation)', () => {
    const a = store.getState().addNode({ type: 'service', x: 0, y: 0 });
    const b = store.getState().addNode({ type: 'service', x: 300, y: 0 });
    const c = store.getState().addNode({ type: 'service', x: 0, y: 300 });
    const command = store.getState().connect(a.id, b.id)!;
    // `connect()` refuses a twin, but documents (and the Saga – Orchestration starter) carry them.
    const compensation = { ...command, id: 'e-compensation' };
    store.setState((s) => ({ document: { ...s.document, edges: [...s.document.edges, compensation] } }));
    store.getState().connect(a.id, c.id);
    const before = store.getState().history.past.length;

    store.getState().reconnectEdge(compensation.id, 'target', b.id, 'bottom', 0.25);
    const resided = store.getState().document.edges.find((e) => e.id === compensation.id)!;
    expect(resided.targetAnchor).toEqual({ side: 'bottom', offset: 0.25 });
    expect(store.getState().history.past).toHaveLength(before + 1);

    // Moving it onto a pair another connector already joins is still refused.
    store.getState().reconnectEdge(compensation.id, 'target', c.id, undefined);
    expect(store.getState().document.edges.find((e) => e.id === compensation.id)!.target).toBe(b.id);
  });

  it('holds connector and node text to what a reload keeps, so a save never carries text the next open trims', () => {
    const a = store.getState().addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const b = store.getState().addNode({ type: 'database', x: 300, y: 0 });
    const edge = store.getState().connect(a.id, b.id)!;

    store.getState().updateEdgeLabel(edge.id, 'x'.repeat(LIMITS.maxLabelLength + 50));
    store.getState().setEdgeCondition(edge.id, 'c'.repeat(LIMITS.maxConditionLength + 50));
    store.getState().setEdgeResponse(edge.id, 'r'.repeat(LIMITS.maxResponseLength + 50));
    store.getState().updateNodeText(a.id, 'n'.repeat(LIMITS.maxTextLength + 50));

    const saved = store.getState().document;
    const result = parseDocument(JSON.stringify(saved));
    if (!result.ok) throw new Error(result.error);
    const reloaded = result.document;
    expect(reloaded.edges[0]).toMatchObject({
      label: saved.edges[0]!.label,
      condition: saved.edges[0]!.condition,
      response: saved.edges[0]!.response,
    });
    expect(reloaded.nodes.find((n) => n.id === a.id)!.text).toBe(saved.nodes.find((n) => n.id === a.id)!.text);
    expect(saved.edges[0]!.label).toHaveLength(LIMITS.maxLabelLength);
  });

  it('committing an unchanged value records nothing and keeps redo', () => {
    const a = store.getState().addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const b = store.getState().addNode({ type: 'database', x: 300, y: 0 });
    const edge = store.getState().connect(a.id, b.id)!;
    store.getState().updateEdgeLabel(edge.id, 'reads');
    store.getState().undo();
    const { past, future } = store.getState().history;
    const document = store.getState().document;

    store.getState().updateEdgeLabel(edge.id, edge.label ?? '');
    store.getState().updateNodeById(a.id, { text: 'API' }, 'Rename');
    // Settings too: re-picking the grid already in use is not an edit.
    const { settings } = document;
    store.getState().updateSettings({ grid: settings.grid, showSequence: settings.showSequence });
    expect(store.getState().document).toBe(document);
    expect(store.getState().history.past).toHaveLength(past.length);
    expect(store.getState().history.future).toHaveLength(future.length);
  });

  it('duplicates a selection without touching the original', () => {
    const node = store.getState().addNode({ type: 'note', x: 10, y: 10, text: 'Idea' });
    store.getState().setSelection({ nodes: [node.id], edges: [] });
    store.getState().duplicateSelection();

    const doc = store.getState().document;
    expect(doc.nodes).toHaveLength(2);
    expect(doc.nodes[1]!.text).toBe('Idea');
    expect(doc.nodes[1]!.id).not.toBe(node.id);
    expect(doc.nodes[0]!.x).toBe(10);

    store.getState().undo();
    expect(store.getState().document.nodes).toHaveLength(1);
  });

  it('copies and pastes across the clipboard, placed around a given target center', () => {
    // A note at (0,0) has its fragment center at half its default size; a target that far past
    // (60,60) reproduces a (60,60) top-left, same as the old fixed-offset behavior, but now
    // because it's viewport-aware.
    const node = store.getState().addNode({ type: 'note', x: 0, y: 0, text: 'Copy me' });
    store.getState().setSelection({ nodes: [node.id], edges: [] });
    store.getState().copySelection();
    store.getState().paste({ x: 60 + DEFAULTS.noteWidth / 2, y: 60 + DEFAULTS.noteHeight / 2 });

    const doc = store.getState().document;
    expect(doc.nodes).toHaveLength(2);
    expect(doc.nodes[1]!.x).toBe(60);
    expect(doc.nodes[1]!.y).toBe(60);
    expect(doc.nodes[1]!.text).toBe('Copy me');
  });

  it('pastes near the original position when no target center is given', () => {
    const node = store.getState().addNode({ type: 'note', x: 0, y: 0, text: 'Copy me' });
    store.getState().setSelection({ nodes: [node.id], edges: [] });
    store.getState().copySelection();
    store.getState().paste();

    const doc = store.getState().document;
    expect(doc.nodes[1]!.x).toBe(32);
    expect(doc.nodes[1]!.y).toBe(32);
  });

  it('offsets repeated pastes diagonally, and resets the stagger on a fresh copy', () => {
    const node = store.getState().addNode({ type: 'note', x: 0, y: 0, text: 'Copy me' });
    store.getState().setSelection({ nodes: [node.id], edges: [] });
    store.getState().copySelection();

    store.getState().paste({ x: 160, y: 114 });
    store.getState().paste({ x: 160, y: 114 });
    store.getState().paste({ x: 160, y: 114 });

    const [, first, second, third] = store.getState().document.nodes;
    expect(first!.x).toBe(60);
    expect(second!.x).toBe(76);
    expect(third!.x).toBe(92);

    store.getState().copySelection();
    store.getState().paste({ x: 760, y: 114 });
    expect(store.getState().document.nodes.at(-1)!.x).toBe(660);
    // Where the earlier copies stand, it goes on past the last of them rather than hide behind one.
    store.getState().copySelection();
    store.getState().paste({ x: 160, y: 114 });
    expect(store.getState().document.nodes.at(-1)!.x).toBe(108);
  });

  it('cuts a selection into the clipboard, removing it in one undo step', () => {
    const node = store.getState().addNode({ type: 'note', x: 0, y: 0, text: 'Cut me' });
    store.getState().setSelection({ nodes: [node.id], edges: [] });
    const before = store.getState().history.past.length;

    store.getState().cutSelection();
    expect(store.getState().document.nodes).toHaveLength(0);
    expect(store.getState().history.past.length).toBe(before + 1);
    expect(store.getState().clipboard?.nodes).toHaveLength(1);

    store.getState().paste({ x: 0, y: 0 });
    expect(store.getState().document.nodes).toHaveLength(1);
    expect(store.getState().document.nodes[0]!.text).toBe('Cut me');

    store.getState().undo(); // undoes the paste
    store.getState().undo(); // undoes the cut's delete
    expect(store.getState().document.nodes).toHaveLength(1);
    // The clipboard isn't part of document history — undo doesn't clear it.
    expect(store.getState().clipboard?.nodes).toHaveLength(1);
  });

  it('cutting an edge-only selection deletes without touching the clipboard', () => {
    const a = store.getState().addNode({ type: 'note', x: 0, y: 0 });
    const b = store.getState().addNode({ type: 'note', x: 200, y: 0 });
    const edge = store.getState().connect(a.id, b.id)!;
    store.getState().setSelection({ nodes: [], edges: [edge.id] });

    // Mirrors `copySelection`'s own gate: an edge-only selection has no
    // self-contained fragment, so cutting one just deletes, clipboard untouched.
    store.getState().cutSelection();
    expect(store.getState().document.edges).toHaveLength(0);
    expect(store.getState().clipboard).toBeNull();
  });

  it('cutting an empty selection is a no-op', () => {
    const before = store.getState().history.past.length;
    store.getState().cutSelection();
    expect(store.getState().history.past.length).toBe(before);
  });

  it('caps history at HISTORY_LIMIT, dropping the oldest entries without corrupting the stack', () => {
    for (let i = 0; i < HISTORY_LIMIT + 50; i += 1) {
      store.getState().addNode({ type: 'note', x: i, y: 0, text: String(i) });
    }
    const past = store.getState().history.past;
    expect(past).toHaveLength(HISTORY_LIMIT);
    // The oldest surviving entry is #50 (0-indexed nodes 0..49 fell off the front).
    expect(past[0]!.after.nodes.at(-1)!.text).toBe('50');
    expect(past.at(-1)!.after.nodes.at(-1)!.text).toBe('199');

    store.getState().undo();
    expect(store.getState().document.nodes.at(-1)!.text).toBe('198');
  });

  it('a cross-tab metadata adoption survives undoing/redoing an unrelated edit', () => {
    const documentId = store.getState().document.metadata.id;
    store.getState().addNode({ type: 'note', x: 0, y: 0, text: 'A' });

    store.getState().adoptStoredMetadata(documentId, { title: 'Renamed elsewhere' });
    expect(store.getState().document.metadata.title).toBe('Renamed elsewhere');

    store.getState().addNode({ type: 'note', x: 200, y: 0, text: 'B' });
    store.getState().undo();
    // The adopted title isn't part of this undo step (it never went through `apply()`), so
    // undoing an unrelated edit must not revert it.
    expect(store.getState().document.metadata.title).toBe('Renamed elsewhere');
    expect(store.getState().document.nodes).toHaveLength(1);

    store.getState().redo();
    expect(store.getState().document.metadata.title).toBe('Renamed elsewhere');
    expect(store.getState().document.nodes).toHaveLength(2);
  });

  it('a rename adopted mid-drag is not undone with the drag', () => {
    const documentId = store.getState().document.metadata.id;
    const node = store.getState().addNode({ type: 'note', x: 0, y: 0 });

    store.getState().beginInteraction('Move');
    store.getState().commitPositions(new Map([[node.id, { x: 40, y: 0 }]]));
    // The autosave max-wait lands while the drag is still held.
    store.getState().adoptStoredMetadata(documentId, { title: 'Renamed elsewhere', projectId: 'p1' });
    store.getState().commitPositions(new Map([[node.id, { x: 80, y: 0 }]]));
    store.getState().endInteraction();

    store.getState().undo();
    expect(store.getState().document.nodes[0]!.x).toBe(0);
    expect(store.getState().document.metadata.title).toBe('Renamed elsewhere');
    expect(store.getState().document.metadata.projectId).toBe('p1');
    store.getState().redo();
    expect(store.getState().document.metadata.title).toBe('Renamed elsewhere');
  });

  it('a rename adopted inside a coalescing burst is not undone with the burst', () => {
    const documentId = store.getState().document.metadata.id;
    const node = store.getState().addNode({ type: 'note', x: 0, y: 0 });
    store.getState().setSelection({ nodes: [node.id], edges: [] });

    store.getState().nudgeSelection(1, 0);
    store.getState().adoptStoredMetadata(documentId, { title: 'Renamed elsewhere' });
    store.getState().nudgeSelection(1, 0);

    store.getState().undo();
    expect(store.getState().document.nodes[0]!.x).toBe(0);
    expect(store.getState().document.metadata.title).toBe('Renamed elsewhere');
  });

  it('a rename adopted during a held gesture that moved nothing records no undo step', () => {
    const documentId = store.getState().document.metadata.id;
    store.getState().addNode({ type: 'note', x: 0, y: 0 });
    const entries = store.getState().history.past.length;

    store.getState().beginInteraction('Move');
    store.getState().adoptStoredMetadata(documentId, { title: 'Renamed elsewhere' });
    store.getState().endInteraction();
    expect(store.getState().history.past).toHaveLength(entries);
  });

  it('an undo that leaves the room keeps the camera panned there', () => {
    const platform = createNode({ type: 'service', x: 0, y: 0, text: 'Platform' });
    store.setState({ document: { ...createDocument('Rooms'), nodes: [platform] } });
    store.getState().enterInside(platform.id);
    store.getState().addNode({ type: 'service', x: 0, y: 0, text: 'Inner' });
    store.getState().exitTo(0);
    store.getState().persistViewport({ x: 100, y: 200, zoom: 1.5 });

    store.getState().undo();
    expect(store.getState().path).toEqual([platform.id]);
    expect(fileOf(store.getState()).viewport).toEqual({ x: 100, y: 200, zoom: 1.5 });
  });

  it('undoing the user’s own rename still reverts the title', () => {
    store.getState().rename('Custom title');
    expect(store.getState().document.metadata.title).toBe('Custom title');

    store.getState().undo();
    expect(store.getState().document.metadata.title).toBe('History');

    store.getState().redo();
    expect(store.getState().document.metadata.title).toBe('Custom title');
  });
});

describe('undo after someone else has edited', () => {
  beforeEach(() => {
    reset();
    useUiStore.setState({ toasts: [], readOnly: null, flowTrace: null, historyLens: false });
  });

  /**
   * Undo puts back what the step removed into a file others have added to since: each was within the
   * limits alone, together they were not. The owner's file was committed past the limit anyway,
   * collaborators refused it and resynced to a copy cut back to the limit (losing their own new
   * flow), and the file reopened with "kept the first 50".
   */
  it('refuses a step that would take the file past a limit, and takes it back once there is room', () => {
    let document = createDocument('Flows');
    for (let index = 0; index < LIMITS.maxFlows; index += 1) document = addFlow(document, createFlow({ title: `Flow ${index}` }));
    store.setState({ document });
    store.getState().deleteFlow(document.flows[0]!.id);
    const theirs = createFlow({ title: 'Theirs' });
    expect(store.getState().applyRemote(addFlow(fileOf(store.getState()), theirs))).toBe(true);

    store.getState().undo();
    const file = fileOf(store.getState());
    expect(file.flows).toHaveLength(LIMITS.maxFlows);
    expect(file.flows.some((flow) => flow.id === theirs.id)).toBe(true);
    expect(store.getState().history.past).toHaveLength(1);
    expect(useUiStore.getState().toasts.some((toast) => /too large/.test(toast.message))).toBe(true);
    const reopened = parseDocument(JSON.parse(JSON.stringify(file)));
    expect(reopened.ok && reopened.repairs).toEqual([]);

    expect(store.getState().applyRemote(deleteFlow(fileOf(store.getState()), theirs.id))).toBe(true);
    store.getState().undo();
    expect(fileOf(store.getState()).flows.map((flow) => flow.title)).toContain('Flow 0');
    expect(store.getState().history.past).toHaveLength(0);
  });
});
