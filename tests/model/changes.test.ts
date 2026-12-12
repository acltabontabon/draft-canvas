import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import type { DraftDocument, DraftEdge, DraftNode } from '../../src/document/types';
import { drawAgain, separate } from '../../src/appearances/groups';
import { architectureChanges, modelOf } from '../../src/model';
import { line, plainStore, reshaped, shape, storeDrawnThrice } from '../fixtures/drawnAgain';

type NodeInput = Parameters<typeof createNode>[0];
type EdgeInput = Parameters<typeof createEdge>[0];

const at = { x: 0, y: 0 };
const service = (id: string, text: string, extra: Partial<NodeInput> = {}) => createNode({ id, type: 'service', text, ...at, ...extra });
const database = (id: string, text: string, extra: Partial<NodeInput> = {}) => createNode({ id, type: 'database', databaseKind: 'sql', text, ...at, ...extra });
const boundary = (id: string, text: string, extra: Partial<NodeInput> = {}) => createNode({ id, type: 'group', text, ...at, ...extra });
const edge = (id: string, source: string, target: string, extra: Partial<EdgeInput> = {}) => createEdge({ id, source, target, semantic: 'calls', semanticsOrigin: 'explicit', ...extra });
const file = (nodes: DraftNode[], edges: DraftEdge[] = []): DraftDocument => ({ ...createDocument('Shop'), nodes, edges });
const changes = (before: DraftDocument, after: DraftDocument) => architectureChanges(modelOf(before), modelOf(after)).map((change) => [change.kind, change.text]);

const base = () => [boundary('pay', 'Payments', { boundaryPreset: 'domain' }), service('api', 'Orders API'), service('billing', 'Billing', { parentId: 'pay' }), database('db', 'Orders DB')];
const wired = () => [edge('1', 'api', 'db', { semantic: 'writes' }), edge('2', 'api', 'billing')];

describe('architecture changes', () => {
  it('say nothing when a diagram is only rearranged or restyled', () => {
    const before = file(base(), wired());
    const after = file(
      base().map((node) => ({ ...node, x: node.x + 500, y: 90, accent: 'blue' as const })),
      wired().map((item) => ({ ...item, routing: 'straight' as const, label: 'renamed caption' })),
    );
    expect(changes(before, after)).toEqual([]);
  });

  it('say what was added and removed, and when a store gains a user', () => {
    const before = file(base(), wired());
    const after = file([...base().filter((node) => node.id !== 'billing'), service('audit', 'Audit', { serviceKind: 'worker', technology: 'Go' })], [wired()[0]!, edge('3', 'audit', 'db', { semantic: 'writes' })]);
    expect(changes(before, after)).toEqual([
      ['part-added', 'Added worker "Audit" (Go).'],
      ['part-removed', 'Service "Billing" is no longer in the drawing.'],
      ['relation-added', '"Audit" now has a relation to "Orders DB" (writes). "Orders DB" now has 2 users.'],
    ]);
  });

  it('say what a part or a relation now means', () => {
    const before = file(base(), wired());
    const after = file(
      base().map((node) => (node.id === 'api' ? { ...node, text: 'Order Service', serviceKind: 'gateway' as const, technology: 'Kong' } : node.id === 'pay' ? { ...node, boundaryPreset: 'system' as const } : node)),
      [edge('1', 'api', 'db', { semantic: 'reads' }), { ...edge('2', 'api', 'billing', { semantic: 'publishes' }), async: true }],
    );
    expect(changes(before, after)).toEqual([
      ['part-renamed', '"Orders API" is now called "Order Service".'],
      ['part-retyped', '"Order Service" changed from service to gateway.'],
      ['technology-changed', '"Order Service": technology set to Kong.'],
      ['boundary-retyped', '"Payments" changed from a domain boundary to a system boundary.'],
      ['relation-changed', 'The relation from "Order Service" to "Orders DB" changed from writes to reads.'],
      ['relation-changed', 'The relation from "Order Service" to "Billing" changed from calls to publishes and became asynchronous.'],
    ]);
  });

  it('say when a relation starts or stops crossing a boundary', () => {
    const before = file(base(), [edge('1', 'api', 'db')]);
    const moved = file(base().map((node) => (node.id === 'db' ? { ...node, parentId: 'pay' } : node)), [edge('1', 'api', 'db')]);
    expect(changes(before, moved)).toEqual([
      ['part-moved', '"Orders DB" moved into "Payments".'],
      ['crossing-added', 'The relation from "Orders API" to "Orders DB" now crosses "Payments".'],
    ]);
    expect(changes(moved, before).map(([kind]) => kind)).toEqual(['part-moved', 'crossing-removed']);
    const added = file(base(), [edge('1', 'api', 'db'), edge('9', 'api', 'billing')]);
    expect(changes(before, added).map(([kind]) => kind)).toEqual(['relation-added', 'crossing-added']);
  });

  it('reads a diagram drawn again with new ids as the same parts', () => {
    const before = file(base(), wired());
    const rename = (id: string) => `new-${id}`;
    const after = file(
      [...base().map((node) => ({ ...node, id: rename(node.id), ...(node.parentId ? { parentId: rename(node.parentId) } : {}) })), service('new-audit', 'Audit')],
      wired().map((item) => ({ ...item, id: rename(item.id), source: rename(item.source), target: rename(item.target) })),
    );
    expect(changes(before, after)).toEqual([['part-added', 'Added service "Audit".']]);
  });

  it('does not guess between two parts with the same name', () => {
    const before = file([service('a', 'Worker'), service('b', 'Worker')]);
    const after = file([service('c', 'Worker'), service('d', 'Worker')]);
    expect(changes(before, after).map(([kind]) => kind)).toEqual(['part-added', 'part-added', 'part-removed', 'part-removed']);
  });
});

describe('architecture changes in a file where every part is drawn once', () => {
  // Recorded before a part could be drawn again: such a file's report must not change.
  it('read exactly as they did', () => {
    const before = plainStore();
    const pruned = reshaped(before, (node) => (node.id === 'audit' ? null : node.id === 'stock' ? { ...node, text: 'Inventory' } : node));
    const after = { ...pruned, nodes: [...pruned.nodes, shape('mail', 'service', 'Mailer')], edges: [...pruned.edges, line('o-m', 'orders', 'mail')] };
    expect(architectureChanges(modelOf(before), modelOf(after))).toEqual([
      { kind: 'part-renamed', subjects: ['stock'], text: '"Stock" is now called "Inventory".' },
      { kind: 'part-added', subjects: ['mail'], text: 'Added service "Mailer".' },
      { kind: 'part-removed', subjects: ['audit'], text: 'Service "Audit" is no longer in the drawing.' },
      { kind: 'relation-added', subjects: ['orders', 'mail', 'o-m'], text: '"Orders" now has a relation to "Mailer" (calls).' },
      { kind: 'crossing-added', subjects: ['orders', 'mail', 'sys'], text: 'The new relation from "Orders" to "Mailer" crosses "Store".' },
    ]);
  });

  it('still call a second connector between two parts in one view a relation added', () => {
    const before = file(base(), wired());
    expect(changes(before, file(base(), [...wired(), edge('3', 'api', 'billing', { semantic: 'http' })]))).toEqual([
      ['relation-added', '"Orders API" now has a relation to "Billing" (http).'],
      ['crossing-added', 'The new relation from "Orders API" to "Billing" crosses "Payments".'],
    ]);
  });
});

describe('architecture changes to a part drawn in more than one view', () => {
  it('say a part was drawn again, never that one was removed and another added', () => {
    const before = plainStore();
    const drawn = drawAgain(before, 'orders', ['billing'], { x: 400, y: 0 });
    // Billing has no view inside it yet: drawing Orders there is what makes one.
    expect(drawn).not.toBeNull();
    const found = architectureChanges(modelOf(before), modelOf(drawn!.file));
    expect(found).toEqual([{ kind: 'part-drawn-again', subjects: ['orders', drawn!.id], text: '"Orders" is now also drawn inside "Billing".' }]);
  });

  it('say a drawing was removed while the part remains, and that its relation is still drawn elsewhere', () => {
    const before = storeDrawnThrice();
    const after = reshaped(before, (node) => (node.id === 'orders' ? null : node));
    expect(changes(before, after)).toEqual([
      ['drawing-removed', '"Orders" is no longer drawn in the top view; it is still drawn in 2 views.'],
      ['relation-drawing-removed', 'The relation from "Orders" to "Ledger" is no longer drawn in the top view; the two are still connected in 2 views.'],
      // Shop called Orders only where that drawing was: that dependency is gone, and is said as gone.
      ['relation-removed', '"Shop" no longer has a relation to "Orders" (calls).'],
    ]);
    expect(architectureChanges(modelOf(before), modelOf(after))[0]!.subjects).toEqual(['orders-billing']);
  });

  it('say one part is now two when its first drawing is set apart, naming where each is drawn', () => {
    const before = storeDrawnThrice();
    const after = separate(before, 'orders');
    // The first drawing keeps the id; the two that stay together are given one of their own.
    expect([...modelOf(after).entities.keys()]).toEqual(['orders', 'ledger', 'shop', 'billing', 'cart', 's_orders-billing']);
    expect(architectureChanges(modelOf(before), modelOf(after))).toEqual([
      { kind: 'part-separated', subjects: ['orders', 'orders-billing'], text: '"Orders" is now two parts: the drawing in the top view, and the drawings inside "Billing" and inside "Shop".' },
    ]);
  });

  it('say it the same way when another drawing is set apart, and count neither a part added nor a relation lost', () => {
    const before = storeDrawnThrice();
    // Here the two that stay together keep the id, and the sentence does not turn on that.
    expect(architectureChanges(modelOf(before), modelOf(separate(before, 'orders-shop')))).toEqual([
      { kind: 'part-separated', subjects: ['orders-shop', 'orders'], text: '"Orders" is now two parts: the drawing inside "Shop", and the drawings in the top view and inside "Billing".' },
    ]);
    // Setting the top drawing apart either way round reads the same: which piece kept the id is not said.
    const top = '"Orders" is now two parts: the drawing in the top view, and the drawings inside "Billing" and inside "Shop".';
    const regrouped = reshaped(before, (node) => (node.same === 'orders' ? (node.id === 'orders' ? { ...node, same: 'solo' } : node) : node));
    expect(changes(before, regrouped)).toEqual([['part-separated', top]]);
    expect(changes(before, separate(before, 'orders'))).toEqual([['part-separated', top]]);
  });

  it('say one part is now three when each drawing goes its own way', () => {
    const before = storeDrawnThrice();
    const after = separate(separate(before, 'orders'), 'orders-shop');
    expect(changes(before, after)).toEqual([['part-separated', '"Orders" is now three parts: the drawing in the top view; the drawing inside "Billing"; and the drawing inside "Shop".']]);
  });

  it('say a relation was drawn again in another view, as distinct from a new dependency', () => {
    const before = storeDrawnThrice();
    const without = { ...before, nodes: before.nodes.map((node) => (node.id === 'billing' ? { ...node, inside: { ...node.inside!, edges: [] } } : node)) };
    expect(changes(without, before)).toEqual([['relation-drawn-again', '"Orders" and "Ledger" were already connected; the relation is now also drawn inside "Billing" (writes).']]);
    // A connector to something the part was not connected to is a new dependency, wherever it is drawn.
    const more = { ...before, nodes: before.nodes.map((node) => (node.id === 'billing' ? { ...node, inside: { ...node.inside!, edges: [...node.inside!.edges, line('l-o', 'ledger-billing', 'orders-billing', 'reads')] } } : node)) };
    expect(changes(before, more)).toEqual([['relation-added', '"Ledger" now has a relation to "Orders" (reads).']]);
  });

  it('say a shape that was a part of its own now draws another, without calling it removed', () => {
    const before = separate(storeDrawnThrice(), 'orders-shop');
    expect(changes(before, storeDrawnThrice())).toEqual([['part-drawn-again', '"Orders" inside "Shop" is now a drawing of "Orders".']]);
  });

  it('say a rename once, for the part', () => {
    const before = storeDrawnThrice();
    const after = reshaped(before, (node) => (node.same === 'orders' ? { ...node, text: 'Order desk' } : node));
    expect(changes(before, after)).toEqual([['part-renamed', '"Orders" is now called "Order desk".']]);
  });
});
