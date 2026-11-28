import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DraftDocument } from '../src/document/types';
import * as model from '../src/model/model';
import { useEditorStore } from '../src/store/editorStore';
import { answerOf, exploreOf } from '../src/store/explore';
import { line as arrow, plainStore, room, seen, shape, storeDrawnThrice, titled } from './fixtures/drawnAgain';

// The real model, with its one door counted: what the test below pins is how often it is asked.
vi.mock('../src/model/model', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/model/model')>();
  return { ...actual, modelOf: vi.fn(actual.modelOf) };
});

const editor = () => useEditorStore.getState();
const open = (file: DraftDocument) => editor().setDocument(file);
const line = (id: string) => exploreOf(editor(), id);

beforeEach(() => open(plainStore()));

describe('what the popover says there is to explore', () => {
  it('counts each thing once, however often it is drawn', () => {
    open(storeDrawnThrice());
    // Orders is drawn in three views, each time beside the same Ledger: one thing reached, not three.
    expect(line('orders')).toMatchObject({ reaches: 1, reachedBy: 2 });
    // Asked of another drawing, in its own view, the answer is the part's.
    expect(editor().enterInside('shop')).toBe(true);
    expect(line('orders-shop')).toMatchObject({ reaches: 1, reachedBy: 2 });
    // Orders leads to the Ledger, and the Shop and the Cart lead to Orders.
    expect(line('ledger-shop')).toMatchObject({ reaches: 0, reachedBy: 3 });
  });

  it('counts everything the arrows lead on to, a plain line both ways, through a Junction', () => {
    // Web → Orders → the database, Billing → Stock, and the fan's two ends; its plain line to Audit.
    expect(line('web')).toMatchObject({ reaches: 6, reachedBy: 5 });
    // Audit: the plain line reaches Web, and so everything Web reaches.
    expect(line('audit')).toMatchObject({ reaches: 6, reachedBy: 5 });
    expect(line('orders')).toMatchObject({ reaches: 6, reachedBy: 5 });
    // The number is the one a focus on that answer counts.
    for (const id of ['web', 'audit', 'orders', 'db', 'shopper']) {
      expect(line(id)!.reaches).toBe(answerOf(editor(), { ask: 'reaches', nodeId: id })!.parts);
      expect(line(id)!.reachedBy).toBe(answerOf(editor(), { ask: 'reachedBy', nodeId: id })!.parts);
    }
  });

  it('says a direction goes beyond the shape only when it is more than its own arrows show', () => {
    const chain = (ids: string[]) => titled('Chain', ids.map((id) => shape(id, 'service', id.toUpperCase())), ids.slice(1).map((id, index) => arrow(`${ids[index]}-${id}`, ids[index]!, id)));
    // Two boxes and an arrow: each has one neighbour, and that is all there is.
    open(chain(['a', 'b']));
    expect(line('a')).toMatchObject({ reaches: 1, reachedBy: 0, beyond: { reaches: false, reachedBy: false } });
    expect(line('b')).toMatchObject({ reaches: 0, reachedBy: 1, beyond: { reaches: false, reachedBy: false } });
    // Three in a row: the ends have something past their neighbour, the middle has not.
    open(chain(['a', 'b', 'c']));
    expect(line('a')).toMatchObject({ reaches: 2, beyond: { reaches: true, reachedBy: false } });
    expect(line('b')).toMatchObject({ reaches: 1, reachedBy: 1, beyond: { reaches: false, reachedBy: false } });
    expect(line('c')).toMatchObject({ reachedBy: 2, beyond: { reaches: false, reachedBy: true } });
    // A hub: five neighbours, nothing beyond any of them.
    const spokes = ['p', 'q', 'r', 's', 't'];
    open(titled('Hub', [shape('hub', 'service', 'Hub'), ...spokes.map((id) => shape(id, 'service', id))], spokes.map((id) => arrow(`hub-${id}`, 'hub', id))));
    expect(line('hub')).toMatchObject({ reaches: 5, beyond: { reaches: false, reachedBy: false } });
    // A neighbour drawn only in another view is more than this view shows.
    open(storeDrawnThrice());
    expect(line('orders')).toMatchObject({ reaches: 1, reachedBy: 2, beyond: { reaches: false, reachedBy: true } });
    expect(line('ledger')).toMatchObject({ reachedBy: 3, beyond: { reaches: false, reachedBy: true } });
  });

  it('counts the parts inside, in whichever drawing holds them, and nothing that is not a part', () => {
    // Inside Orders: a Handler and a Repository.
    expect(line('orders')!.inside).toBe(2);
    expect(line('web')!.inside).toBe(0);
    const file = plainStore();
    open({ ...file, nodes: file.nodes.map((node) => (node.id === 'orders' ? { ...node, inside: { ...node.inside!, nodes: [...node.inside!.nodes, shape('memo', 'note', 'Remember'), shape('split', 'ellipse', ''), shape('jobs', 'queue', 'Jobs')] } } : node)) });
    expect(line('orders')!.inside).toBe(3);
    // Shop holds the Cart and drawings of Orders and the Ledger; Orders is taken apart in Billing's view.
    open(storeDrawnThrice({ inBilling: { inside: room([shape('rules', 'component', 'Rules')]) } }));
    expect(line('shop')!.inside).toBe(3);
    expect(line('orders')!.inside).toBe(1);
    // A part with nothing but an inside still has something to explore.
    open(titled('Alone', [shape('a', 'service', 'A', { inside: room([shape('x', 'component', 'X')]) })]));
    expect(line('a')).toMatchObject({ inside: 1, reaches: 0, reachedBy: 0 });
  });

  it('names the flows of this view with a step on the shape or one of its connectors', () => {
    const file = plainStore();
    open({
      ...file,
      flows: [
        { id: 'f1', title: 'Checkout', steps: [{ id: 's1', edgeId: 's-w' }, { id: 's2', edgeId: 'w-o' }] },
        { id: 'f2', title: 'Refund', steps: [{ id: 's3', edgeId: 'b-s', extraNodeIds: ['web'] }] },
        { id: 'f3', title: 'Stocktake', steps: [{ id: 's4', edgeId: 'b-s' }] },
      ],
    });
    expect(line('web')!.flows).toEqual([{ id: 'f1', title: 'Checkout' }, { id: 'f2', title: 'Refund' }]);
    expect(line('shopper')!.flows).toEqual([{ id: 'f1', title: 'Checkout' }]);
    expect(line('db')!.flows).toEqual([]);
  });

  it('gathers what every drawing of the part cites', () => {
    open(storeDrawnThrice({ orders: { evidence: [seen('src/orders.ts')] }, inShop: { evidence: [seen('src/orders.ts'), seen('docs/orders.md')] } }));
    expect(line('orders')!.sources.map((source) => source.path)).toEqual(['src/orders.ts', 'docs/orders.md']);
  });

  it('says nothing for a lone shape, for anything that is not a part, and when nothing is asked', () => {
    const file = plainStore();
    open({ ...file, nodes: [...file.nodes, shape('alone', 'service', 'Alone'), shape('memo', 'note', 'Remember')], edges: [...file.edges] });
    expect(line('alone')).toBeNull();
    expect(line('memo')).toBeNull();
    expect(line('sys')).toBeNull();
    expect(line('fan')).toBeNull();
    expect(line('nope')).toBeNull();
    expect(exploreOf(editor(), null)).toBeNull();
  });

  it('reads nothing at all while no part is asked about', () => {
    const modelOf = vi.mocked(model.modelOf);
    modelOf.mockClear();
    exploreOf(editor(), null);
    exploreOf(editor(), 'fan');
    exploreOf(editor(), 'sys');
    expect(modelOf).not.toHaveBeenCalled();
  });

  it('keeps its answer, and reads no model, while the selected shape is dragged', () => {
    const modelOf = vi.mocked(model.modelOf);
    editor().setSelection({ nodes: ['orders'], edges: [] });
    const first = line('orders');
    expect(first).toMatchObject({ reaches: 6, reachedBy: 5, inside: 2 });
    modelOf.mockClear();
    for (let frame = 0; frame < 30; frame += 1) {
      editor().nudgeSelection(3, 2);
      expect(line('orders')).toBe(first);
    }
    expect(editor().document.nodes.find((node) => node.id === 'orders')).toMatchObject({ x: 90, y: 60 });
    expect(modelOf).toHaveBeenCalledTimes(0);
    // A restyle is no more than a move to what is read here.
    editor().updateNodeById('orders', { accent: 'blue' }, 'Recolour');
    expect(line('orders')).toBe(first);
    expect(modelOf).toHaveBeenCalledTimes(0);
  });

  it('reads again when the drawing says something else, and keeps the object when it says the same', () => {
    const first = line('orders');
    // A rename changes what the model reads, but nothing this line says.
    editor().updateNodeById('billing', { text: 'Invoicing' }, 'Rename');
    expect(line('orders')).toBe(first);
    editor().setSelection({ nodes: [], edges: ['o-b'] });
    editor().deleteSelection();
    // Without the arrow to Billing, neither it nor Stock is reached any more; both still lead to Orders.
    expect(line('orders')).toMatchObject({ reaches: 4, reachedBy: 5 });
    editor().undo();
    expect(line('orders')).toEqual(first);
  });
});

describe('the answer a focus shows', () => {
  it('lights one way at a time, and counts what the view cannot show', () => {
    open(storeDrawnThrice());
    expect(answerOf(editor(), { ask: 'reaches', nodeId: 'orders' })).toEqual({ nodeIds: ['orders', 'ledger'], edgeIds: ['top-o-l'], parts: 1, away: [] });
    // Shop is here; the Cart that also leads to Orders is drawn inside it.
    expect(answerOf(editor(), { ask: 'reachedBy', nodeId: 'orders' })).toEqual({ nodeIds: ['orders', 'shop'], edgeIds: ['shop-o'], parts: 2, away: ['cart'] });
    expect(answerOf(editor(), { ask: 'around', nodeId: 'orders' })).toMatchObject({ parts: 3, away: ['cart'] });
    expect(answerOf(editor(), undefined)).toBeNull();
    expect(answerOf(editor(), { ask: 'reaches', nodeId: 'nope' })).toBeNull();
  });

  it('follows the arrows on, however many relations away', () => {
    // Shopper → Web → Orders → the database, Billing → Stock, and the fan's two ends (Order events
    // and Audit, which Web's plain line reaches too): seven things, the Junction lit on the way.
    const answer = answerOf(editor(), { ask: 'reaches', nodeId: 'shopper' })!;
    expect(answer.parts).toBe(7);
    expect(answer.nodeIds).toContain('fan');
    expect(answerOf(editor(), { ask: 'reachedBy', nodeId: 'shopper' })).toMatchObject({ parts: 0, nodeIds: ['shopper'] });
  });

  it('is the same object for as long as it says the same', () => {
    editor().setSelection({ nodes: ['orders'], edges: [] });
    const question = { ask: 'reaches', nodeId: 'orders' } as const;
    const first = answerOf(editor(), question);
    editor().nudgeSelection(10, 0);
    expect(answerOf(editor(), question)).toBe(first);
  });
});
