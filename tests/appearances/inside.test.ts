import { describe, expect, it } from 'vitest';
import { handOverInsides } from '../../src/appearances/inside';
import { applyChanges } from '../../src/collab/apply';
import { diffFile } from '../../src/collab/diff';
import { sharedContent } from '../collab/support';
import { embed, viewOf, type DepthPath } from '../../src/depth/tree';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import { addOpenPoint, pointsOf } from '../../src/document/openPoints';
import { removeElements } from '../../src/document/operations';
import type { DraftDocument, DraftEdge, DraftNode, DraftNodeType } from '../../src/document/types';

type Inside = NonNullable<DraftNode['inside']>;
const shape = (id: string, type: DraftNodeType, text: string, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type, x: 0, y: 0, text }), ...extra });
const line = (id: string, source: string, target: string): DraftEdge => createEdge({ id, source, target });
const room = (nodes: DraftNode[], edges: DraftEdge[] = [], extra: Partial<Inside> = {}): Inside => ({ nodes, edges, flows: [], viewport: { x: 0, y: 0, zoom: 1 }, ...extra });
const file = (nodes: DraftNode[]): DraftDocument => ({ ...createDocument('Online store'), nodes });
const find = (doc: DraftDocument, path: DepthPath, id: string) => viewOf(doc, path)!.nodes.find((node) => node.id === id);
/** `doc` with `ids` deleted from the room at `path`, as the editor deletes them. */
const without = (doc: DraftDocument, path: DepthPath, ids: string[]) => embed(doc, path, removeElements(viewOf(doc, path)!, ids, []));

/** Orders is taken apart at the top level and drawn again inside Shop and inside Depot. */
const store = (ordersInside = room([shape('handler', 'component', 'Handler'), shape('repo', 'component', 'Repository')], [line('h-r', 'handler', 'repo')], { level: 'component', viewport: { x: 12, y: 34, zoom: 0.5 } })) =>
  file([
    shape('orders', 'service', 'Orders', { same: 'orders', inside: ordersInside }),
    shape('shop', 'service', 'Shop', { inside: room([shape('orders-shop', 'service', 'Orders', { same: 'orders' }), shape('cart', 'component', 'Cart')]) }),
    shape('depot', 'service', 'Depot', { inside: room([shape('orders-depot', 'service', 'Orders', { same: 'orders' })]) }),
  ]);

describe('handing over what is inside a thing when the drawing that held it is deleted', () => {
  it('gives the whole inside to a drawing that remains, as it was', () => {
    const before = store();
    const { file: after, handed } = handOverInsides(before, without(before, [], ['orders']));
    const holder = find(after, ['depot'], 'orders-depot')!;
    expect(holder.inside).toBe(before.nodes[0]!.inside);
    expect(holder.inside).toMatchObject({ level: 'component', viewport: { x: 12, y: 34, zoom: 0.5 } });
    expect(find(after, ['shop'], 'orders-shop')!.inside).toBeUndefined();
    expect(handed).toHaveLength(1);
    expect(handed[0]).toMatchObject({ same: 'orders', name: 'Orders', from: 'orders' });
    expect(handed[0]!.to.node.id).toBe('orders-depot');
    expect(handed[0]!.to.path).toEqual(['depot']);
  });

  it('chooses the same drawing whatever order the file holds them in', () => {
    const before = store();
    const reordered = { ...before, nodes: [before.nodes[0]!, before.nodes[2]!, before.nodes[1]!] };
    expect(handOverInsides(reordered, without(reordered, [], ['orders'])).handed[0]!.to.node.id).toBe('orders-depot');
  });

  it('keeps open points on what is inside, and drops only those on the drawing itself', () => {
    let before = store();
    before = addOpenPoint(before, { id: 'p1', kind: 'tentative', targets: [{ kind: 'node', id: 'handler' }], context: 'Who calls this?' });
    before = addOpenPoint(before, { id: 'p2', kind: 'tentative', targets: [{ kind: 'edge', id: 'h-r' }, { kind: 'node', id: 'orders' }] });
    before = addOpenPoint(before, { id: 'p3', kind: 'tentative', targets: [{ kind: 'node', id: 'orders' }] });
    const { file: after } = handOverInsides(before, without(before, [], ['orders']));
    expect(pointsOf(after).map((point) => point.targets)).toEqual([[{ kind: 'node', id: 'handler' }], [{ kind: 'edge', id: 'h-r' }]]);
    expect(pointsOf(after)[0]).toMatchObject({ context: 'Who calls this?' });
  });

  it('leaves the delete as it was when nothing can hold the inside', () => {
    // No other drawing.
    const alone = file([shape('orders', 'service', 'Orders', { same: 'orders', inside: room([shape('handler', 'component', 'Handler')]) }), shape('shop', 'service', 'Shop')]);
    const gone = without(alone, [], ['orders']);
    expect(handOverInsides(alone, gone).file).toBe(gone);

    // The only other drawing is of a kind that has no inside.
    const store2 = file([
      shape('orders', 'service', 'Orders', { same: 'orders', inside: room([shape('handler', 'component', 'Handler')]) }),
      shape('shop', 'service', 'Shop', { inside: room([shape('orders-db', 'database', 'Orders', { same: 'orders' })]) }),
    ]);
    const gone2 = without(store2, [], ['orders']);
    expect(handOverInsides(store2, gone2).file).toBe(gone2);

    // Another drawing already has an inside of its own: two are never merged.
    const two = file([
      shape('orders', 'service', 'Orders', { same: 'orders', inside: room([shape('handler', 'component', 'Handler')]) }),
      shape('shop', 'service', 'Shop', { inside: room([shape('orders-shop', 'service', 'Orders', { same: 'orders', inside: room([shape('other', 'component', 'Other')]) })]) }),
    ]);
    const gone3 = without(two, [], ['orders']);
    expect(handOverInsides(two, gone3).file).toBe(gone3);
    expect(find(gone3, ['shop'], 'orders-shop')!.inside!.nodes.map((node) => node.id)).toEqual(['other']);
  });

  it('never puts an inside deeper than a canvas goes', () => {
    // The remaining drawing sits three rooms down: nothing can be looked inside there.
    const deep = file([
      shape('orders', 'service', 'Orders', { same: 'orders', inside: room([shape('handler', 'component', 'Handler')]) }),
      shape('a', 'service', 'A', { inside: room([shape('b', 'service', 'B', { inside: room([shape('c', 'service', 'C', { inside: room([shape('orders-deep', 'service', 'Orders', { same: 'orders' })]) })]) })]) }),
    ]);
    const gone = without(deep, [], ['orders']);
    expect(handOverInsides(deep, gone).file).toBe(gone);

    // Two rooms down there is room for one more, but not for an inside that itself holds a room.
    const nested = file([
      shape('orders', 'service', 'Orders', { same: 'orders', inside: room([shape('handler', 'service', 'Handler', { inside: room([shape('step', 'component', 'Step')]) })]) }),
      shape('a', 'service', 'A', { inside: room([shape('b', 'service', 'B', { inside: room([shape('orders-b', 'service', 'Orders', { same: 'orders' })]) })]) }),
    ]);
    const gone2 = without(nested, [], ['orders']);
    expect(handOverInsides(nested, gone2).file).toBe(gone2);
  });

  it('never puts a thing inside one of its own drawings', () => {
    // What is inside Orders shows Shop; the remaining drawing of Orders sits inside Shop.
    const looped = file([
      shape('orders', 'service', 'Orders', { same: 'orders', inside: room([shape('shop-again', 'service', 'Shop', { same: 'shop' })]) }),
      shape('shop', 'service', 'Shop', { same: 'shop', inside: room([shape('orders-shop', 'service', 'Orders', { same: 'orders' })]) }),
    ]);
    const gone = without(looped, [], ['orders']);
    expect(handOverInsides(looped, gone).file).toBe(gone);
  });

  it('takes along a drawing nested in an inside that was handed over, with its own inside', () => {
    const before = file([
      shape('orders', 'service', 'Orders', {
        same: 'orders',
        inside: room([shape('billing', 'service', 'Billing', { same: 'billing', inside: room([shape('ledger', 'component', 'Ledger')]) })]),
      }),
      shape('shop', 'service', 'Shop', { inside: room([shape('orders-shop', 'service', 'Orders', { same: 'orders' }), shape('billing-shop', 'service', 'Billing', { same: 'billing' })]) }),
    ]);
    const { file: after, handed } = handOverInsides(before, without(before, [], ['orders']));
    // Billing was never deleted: it moved with what it is drawn in, and keeps its inside there.
    expect(handed.map((entry) => entry.same)).toEqual(['orders']);
    expect(find(after, ['shop', 'orders-shop'], 'billing')!.inside!.nodes.map((node) => node.id)).toEqual(['ledger']);
    expect(find(after, ['shop'], 'billing-shop')!.inside).toBeUndefined();
  });

  it('hands over from a drawing deleted with the shape it was drawn in', () => {
    const before = file([
      shape('area', 'service', 'Area', { inside: room([shape('orders', 'service', 'Orders', { same: 'orders', inside: room([shape('handler', 'component', 'Handler')]) })]) }),
      shape('orders-top', 'service', 'Orders', { same: 'orders' }),
    ]);
    const { file: after, handed } = handOverInsides(before, without(before, [], ['area']));
    expect(handed).toHaveLength(1);
    expect(find(after, [], 'orders-top')!.inside!.nodes.map((node) => node.id)).toEqual(['handler']);
  });

  it('does nothing for an edit that deleted no such drawing', () => {
    const before = store();
    const moved = without(before, ['shop'], ['cart']);
    expect(handOverInsides(before, moved).file).toBe(moved);
    expect(handOverInsides(before, before).file).toBe(before);
  });

  it('replays on a collaborator\'s copy as the same file', () => {
    let before = store();
    before = addOpenPoint(before, { id: 'p1', kind: 'tentative', targets: [{ kind: 'node', id: 'handler' }] });
    const { file: after } = handOverInsides(before, without(before, [], ['orders']));
    // Sent as the difference and applied, as it is on the wire: the connector inside goes along
    // (it used to be lost with the room its shapes had just left), and so do the open points.
    // Cameras are each person's own, so they are not part of what is compared.
    const replayed = applyChanges(before, JSON.parse(JSON.stringify(diffFile(before, after))));
    expect(sharedContent(replayed)).toEqual(sharedContent(after));
    expect(find(replayed, ['depot', 'orders-depot'], 'handler')).toBeDefined();
    expect(viewOf(replayed, ['depot', 'orders-depot'])!.edges.map((edge) => edge.id)).toEqual(['h-r']);
    expect(pointsOf(replayed)).toEqual(pointsOf(after));
  });
});
