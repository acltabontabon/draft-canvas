import { beforeEach, describe, expect, it } from 'vitest';
import { continuationsFor, materialize, previewSignature, revalidateOffer, type Continuation } from '../src/continuation';
import { compassBetween } from '../src/continuation/composition';
import { inferRelationship } from '../src/document/connectorSemantics';
import { createDocument, createEdge, createNode, type CreateNodeInput } from '../src/document/factory';
import { addEdges, addNodes, updateNode } from '../src/document/operations';
import type { DraftDocument, EdgeSemantic, ViewLevel } from '../src/document/types';
import { quickConnectItems } from '../src/canvas/quickConnectItems';
import { __resetClipboardSync, __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore, type ContinuationOffer, type QuickConnectState } from '../src/store/uiStore';

/*
 * #21: from a Service, "Queue → Worker" — asked for, never unprompted. A Queue the Service already
 * hands work to that nothing processes yet is completed instead of drawn again. And a preview held a
 * while is checked again as it is accepted (shared across every ghost): what is added is what was seen.
 */

type At = Omit<CreateNodeInput, 'x' | 'y'> & { id: string; x: number; y: number };
const svc = (id: string, x: number, y: number, extra: Partial<At> = {}): At => ({ id, type: 'service', x, y, ...extra });
const q = (id: string, x: number, y: number, extra: Partial<At> = {}): At => ({ id, type: 'queue', queueKind: 'queue', x, y, ...extra });
const worker = (id: string, x: number, y: number): At => ({ id, type: 'service', serviceKind: 'worker', x, y });

function drawn(nodes: At[], edges: Array<[string, string, EdgeSemantic?]>, level?: ViewLevel): DraftDocument {
  const built = nodes.map((spec) => createNode(spec));
  const byId = new Map(built.map((n) => [n.id, n]));
  const doc = addEdges(
    addNodes(createDocument('Fragments'), built),
    edges.map(([source, target, semantic], i) =>
      createEdge({
        id: `e${i}`,
        source,
        target,
        ...inferRelationship(byId.get(source)!, byId.get(target)!),
        ...(semantic ? { semantic, semanticsOrigin: 'explicit' as const } : { semanticsOrigin: 'inferred' as const }),
      }),
    ),
  );
  return level ? { ...doc, level } : doc;
}

const ids = (doc: DraftDocument, anchor: string, trigger: 'select' | 'invoke' | 'drop', level?: ViewLevel) =>
  continuationsFor(doc, anchor, trigger, { level }).map((c) => c.ruleId);
const fragmentOffer = (doc: DraftDocument, anchor = 'orders', level?: ViewLevel): Continuation =>
  continuationsFor(doc, anchor, 'invoke', { level }).find((c) => c.ruleId === 'service-queue-worker')!;

/** Orders Service sending commands to an Orders Queue nothing processes yet. */
const waiting = () => drawn([svc('orders', 0, 0, { text: 'Orders Service' }), q('queue', 400, 0, { text: 'Orders Queue' })], [['orders', 'queue']]);

describe('Queue → Worker from a Service', () => {
  it('is offered when asked and in the picker, never on a selection alone, and not in a system overview', () => {
    const doc = drawn([svc('orders', 0, 0)], []);
    expect(ids(doc, 'orders', 'invoke')).toContain('service-queue-worker');
    expect(ids(doc, 'orders', 'drop')).toContain('service-queue-worker');
    expect(ids(doc, 'orders', 'select')).not.toContain('service-queue-worker');
    expect(ids(doc, 'orders', 'invoke', 'context')).not.toContain('service-queue-worker');
    expect(ids(doc, 'orders', 'drop', 'context')).not.toContain('service-queue-worker');
    // The single Queue is still on offer beside it.
    expect(ids(doc, 'orders', 'invoke')).toContain('service-queue');
  });

  it('draws both, read off the matrix: the Service sends the Queue a command, the Worker consumes from it', () => {
    const doc = drawn([svc('orders', 0, 0)], []);
    const offer = materialize(doc, fragmentOffer(doc))!;
    expect(offer.label).toBe('Queue → Worker');
    expect(offer.nodes.map((n) => [n.type, n.queueKind ?? n.serviceKind])).toEqual([['queue', 'queue'], ['service', 'worker']]);
    expect(offer.edges.map((e) => [e.semantic, e.semanticsOrigin])).toEqual([['command', 'inferred'], ['consumes', 'inferred']]);
    // Placed as a chain: the Worker beyond the Queue, neither on the other's line.
    expect(compassBetween(offer.nodes[0]!, offer.nodes[1]!)).toBe(compassBetween(doc.nodes[0]!, offer.nodes[0]!));
  });

  it('completes a Queue already waiting for one, beside it, and says so', () => {
    const doc = waiting();
    const candidate = fragmentOffer(doc);
    expect(candidate.label).toBe('Worker for Orders Queue');
    expect(candidate.actionLabel).toBe('Add Worker for Orders Queue');
    const offer = materialize(doc, candidate)!;
    expect(offer.nodes).toHaveLength(1);
    expect(offer.nodes[0]).toMatchObject({ type: 'service', serviceKind: 'worker', text: 'Orders Worker' });
    expect(offer.edges).toHaveLength(1);
    expect(offer.edges[0]).toMatchObject({ source: 'queue', target: offer.nodes[0]!.id, semantic: 'consumes' });
    // Beside the Queue, continuing the way the work already runs through it.
    expect(compassBetween(doc.nodes.find((n) => n.id === 'queue')!, offer.nodes[0]!)).toBe('right');
    // Nothing already drawn changes.
    expect(doc.edges).toHaveLength(1);
  });

  it('shows the difference in the picker: the Worker, named for its Queue', () => {
    const state: QuickConnectState = { source: 'orders', flowPosition: { x: 0, y: 300 }, screenPosition: { x: 0, y: 0 } };
    const row = quickConnectItems(waiting(), state).find((r) => r.kind === 'continuation' && r.continuation.ruleId === 'service-queue-worker');
    expect(row?.label).toBe('Worker for Orders Queue');
    expect(row?.node).toMatchObject({ type: 'service', serviceKind: 'worker' });
  });

  it('draws its own Queue when the one there already has a consumer, however it is drawn', () => {
    const pushed = drawn([svc('orders', 0, 0), q('queue', 400, 0), worker('w', 800, 0)], [['orders', 'queue'], ['queue', 'w']]);
    expect(fragmentOffer(pushed).fragment.existing).toBeUndefined();
    // A Worker drawn pulling from it (`consumes`, arrow at the Queue) is a consumer too.
    const pulled = drawn([svc('orders', 0, 0), q('queue', 400, 0), worker('w', 800, 0)], [['orders', 'queue'], ['w', 'queue', 'consumes']]);
    expect(fragmentOffer(pulled).fragment.existing).toBeUndefined();
    // So is the Service itself taking work back out of it.
    const itself = drawn([svc('orders', 0, 0), q('queue', 400, 0)], [['orders', 'queue'], ['queue', 'orders', 'consumes']]);
    expect(fragmentOffer(itself).fragment.existing).toBeUndefined();
  });

  it('still completes a Queue whose only other connectors are not consumers', () => {
    const doc = drawn(
      [svc('orders', 0, 0), q('queue', 400, 0), q('dlq', 400, 300, { deliveryRole: 'dead-letter' })],
      [['orders', 'queue'], ['queue', 'dlq', 'deadLetters']],
    );
    expect(fragmentOffer(doc).fragment.existing).toEqual([{ key: 'queue', nodeId: 'queue' }]);
  });

  it('draws its own when two Queues wait: which one is meant would be a guess', () => {
    const doc = drawn([svc('orders', 0, 0), q('a', 400, 0), q('b', 400, 300)], [['orders', 'a'], ['orders', 'b']]);
    expect(fragmentOffer(doc).fragment.existing).toBeUndefined();
  });

  it('reads the relationship as drawn: a Queue the Service only reads from is not one it hands work to', () => {
    const published = drawn([svc('orders', 0, 0), q('queue', 400, 0)], [['orders', 'queue', 'publishes']]);
    expect(fragmentOffer(published).fragment.existing).toEqual([{ key: 'queue', nodeId: 'queue' }]);
    const dependsOn = drawn([svc('orders', 0, 0), q('queue', 400, 0)], [['orders', 'queue', 'dependsOn']]);
    expect(fragmentOffer(dependsOn).fragment.existing).toBeUndefined();
  });

  it('never counts a Queue drawn in another view', () => {
    const inside = { nodes: [createNode(svc('inner', 0, 0)), createNode(q('innerQueue', 400, 0))], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } };
    const orders = { ...createNode(svc('orders', 0, 0)), inside };
    const file = addNodes(createDocument('Rooms'), [orders]);
    expect(fragmentOffer(file).fragment.existing).toBeUndefined();
  });
});

describe('accepting what was previewed, and only that', () => {
  beforeEach(() => {
    __resetInteraction();
    __resetClipboardSync();
    useUiStore.getState().resetContinuation();
    useUiStore.getState().setContinuationsEnabled(true);
  });

  const show = (doc: DraftDocument): ContinuationOffer => {
    useEditorStore.setState({ document: doc, history: { past: [], future: [] }, selection: { nodes: [], edges: [] }, revision: 0, path: [], outer: null });
    const placed = materialize(doc, fragmentOffer(doc))!;
    const offer: ContinuationOffer = { ...placed, trigger: 'select', alternatives: [placed.id], signature: previewSignature(doc, placed) };
    useUiStore.getState().setContinuation(offer);
    return offer;
  };

  it('commits a partial completion as one undo step, and undoes it whole', () => {
    const offer = show(waiting());
    useEditorStore.getState().acceptContinuation(offer);
    expect(useEditorStore.getState().history.past).toHaveLength(1);
    expect(useEditorStore.getState().document.nodes).toHaveLength(3);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document.nodes.map((n) => n.id)).toEqual(['orders', 'queue']);
    expect(useEditorStore.getState().document.edges).toHaveLength(1);
  });

  it('commits when something elsewhere changed', () => {
    const offer = show(waiting());
    useEditorStore.setState({ document: addNodes(useEditorStore.getState().document, [createNode(svc('far', 3000, 3000))]) });
    useEditorStore.getState().acceptContinuation(offer);
    expect(useEditorStore.getState().history.past).toHaveLength(1);
  });

  it('shows the full fragment instead once someone else gave the Queue its consumer', () => {
    const offer = show(waiting());
    // A collaborator's change arrives while the ghost is on screen.
    const theirs = addEdges(addNodes(useEditorStore.getState().document, [createNode(worker('theirs', 800, 300))]), [
      createEdge({ id: 'eTheirs', source: 'queue', target: 'theirs', ...inferRelationship(createNode(q('x', 0, 0)), createNode(worker('y', 0, 0))) }),
    ]);
    useEditorStore.getState().applyRemote(theirs);
    const before = useEditorStore.getState().document;
    useEditorStore.getState().acceptContinuation(offer);
    // Nothing committed; the ghost now shows both a Queue and a Worker, and says it changed.
    expect(useEditorStore.getState().document).toBe(before);
    const now = useUiStore.getState().continuation!;
    expect(now.label).toBe('Queue → Worker');
    expect(now.nodes).toHaveLength(2);
    expect(useUiStore.getState().continuationNotice).toBe('The suggestion changed. Check it, then press Tab again.');
    // Accepted again, it adds what is now shown.
    useEditorStore.getState().acceptContinuation(now);
    expect(useEditorStore.getState().document.nodes).toHaveLength(before.nodes.length + 2);
  });

  it('refreshes when the Queue moved, or stopped being a Queue', () => {
    const offer = show(waiting());
    useEditorStore.setState({ document: updateNode(useEditorStore.getState().document, 'queue', { y: 240 }) });
    const moved = useEditorStore.getState().document;
    useEditorStore.getState().acceptContinuation(offer);
    expect(useEditorStore.getState().document).toBe(moved);
    expect(useUiStore.getState().continuation!.nodes[0]!.y).not.toBe(offer.nodes[0]!.y);

    const again = show(waiting());
    useEditorStore.setState({ document: updateNode(useEditorStore.getState().document, 'queue', { queueKind: 'topic' }) });
    useEditorStore.getState().acceptContinuation(again);
    expect(useUiStore.getState().continuation!.label).toBe('Queue → Worker');
    expect(useUiStore.getState().continuation!.nodes).toHaveLength(2);
  });

  it('refreshes when a shape now stands where the Worker would go', () => {
    const offer = show(waiting());
    const spot = offer.nodes[0]!;
    useEditorStore.setState({ document: addNodes(useEditorStore.getState().document, [createNode(svc('inTheWay', spot.x, spot.y))]) });
    const blocked = useEditorStore.getState().document;
    useEditorStore.getState().acceptContinuation(offer);
    expect(useEditorStore.getState().document).toBe(blocked);
    const fresh = useUiStore.getState().continuation;
    expect(fresh === null || fresh.nodes[0]!.x !== spot.x || fresh.nodes[0]!.y !== spot.y).toBe(true);
  });

  it('adds nothing when the Queue is gone', () => {
    const offer = show(waiting());
    const doc = useEditorStore.getState().document;
    useEditorStore.setState({ document: { ...doc, nodes: doc.nodes.filter((n) => n.id !== 'queue'), edges: [] } });
    const without = useEditorStore.getState().document;
    useEditorStore.getState().acceptContinuation(offer);
    expect(useEditorStore.getState().document).toBe(without);
  });

  it('describes the same preview the same way, whatever ids it was given', () => {
    const doc = waiting();
    const a = materialize(doc, fragmentOffer(doc))!;
    const b = materialize(doc, fragmentOffer(doc))!;
    expect(a.nodes[0]!.id).not.toBe(b.nodes[0]!.id);
    expect(previewSignature(doc, a)).toBe(previewSignature(doc, b));
    expect(revalidateOffer(doc, { ...a, signature: previewSignature(doc, a) })).toEqual({ kind: 'same' });
  });
});
