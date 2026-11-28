import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { contextMenuCommandsFor, menuItemsOf } from '../src/commands/contextMenu';
import { AROUND, elsewhereStage, FLOWS, nameIn, REACHED_BY, REACHES, sentenceOf } from '../src/commands/explore';
import { commandsFor, isReadSafe, nodeCommands, readSafeMenu } from '../src/commands/registry';
import { isStage, type Command } from '../src/commands/types';
import type { DraftDocument, DraftNode } from '../src/document/types';
import { useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { FocusIndicator } from '../src/ui/Editor/FocusIndicator';
import { stubContext } from './commandStubs';
import { line, plainStore, room, shape, storeDrawnThrice } from './fixtures/drawnAgain';

const editor = () => useEditorStore.getState();
const node = (id: string): DraftNode => editor().document.nodes.find((candidate) => candidate.id === id)!;
const offered = (id: string): Command[] => nodeCommands(stubContext(), node(id));
const command = (nodeId: string, id: string): Command => offered(nodeId).find((candidate) => candidate.id === id)!;
const ids = (nodeId: string): string[] => offered(nodeId).map((candidate) => candidate.id);
const QUESTIONS = [AROUND, REACHES, REACHED_BY, FLOWS];

function open(file: DraftDocument, selected?: string) {
  editor().setDocument(file);
  useEditorStore.setState({ mode: 'edit', selection: { nodes: selected ? [selected] : [], edges: [] } });
}

/** The store with a flow over Shopper → Web → Orders, and a second over Web → Orders alone. */
function withFlows(): DraftDocument {
  return {
    ...plainStore(),
    flows: [
      { id: 'f1', title: 'Checkout', steps: [{ id: 's1', edgeId: 's-w' }, { id: 's2', edgeId: 'w-o' }] },
      { id: 'f2', title: 'Reorder', steps: [{ id: 's3', edgeId: 'w-o' }] },
      { id: 'f3', title: 'Stocktake', steps: [{ id: 's4', edgeId: 'b-s' }] },
    ],
  };
}

/** Orders drawn in three views, with something more leading to it in each of the other two. */
function reachedFromTwoViews(): DraftDocument {
  const store = storeDrawnThrice();
  const more: Record<string, { nodes: DraftNode[]; edges: ReturnType<typeof line>[] }> = {
    shop: { nodes: [shape('basket', 'component', 'Basket')], edges: [line('basket-cart', 'basket', 'cart')] },
    billing: { nodes: [shape('invoices', 'component', 'Invoices'), shape('audit', 'component', 'Audit')], edges: [line('inv-o', 'invoices', 'orders-billing'), line('audit-inv', 'audit', 'invoices')] },
  };
  return {
    ...store,
    nodes: store.nodes.map((entry) => (more[entry.id] ? { ...entry, inside: room([...entry.inside!.nodes, ...more[entry.id]!.nodes], [...entry.inside!.edges, ...more[entry.id]!.edges]) } : entry)),
  };
}

beforeEach(() => {
  useUiStore.setState({ readOnly: null, commandPaletteOpen: false, commandPaletteStage: null, toasts: [] });
  open(plainStore());
});

describe('the questions a part can be asked', () => {
  it('offers each only when the drawing has an answer', () => {
    const file = plainStore();
    open({ ...file, nodes: [...file.nodes, shape('alone', 'service', 'Alone'), shape('memo', 'note', 'Remember')], edges: [...file.edges, line('memo-o', 'memo', 'orders')] });
    expect(ids('orders')).toEqual(expect.arrayContaining([REACHES, REACHED_BY]));
    // Nothing leads to the Shopper, and the database leads nowhere.
    expect(ids('shopper').filter((id) => QUESTIONS.includes(id))).toEqual([AROUND, REACHES]);
    expect(ids('db').filter((id) => QUESTIONS.includes(id))).toEqual([AROUND, REACHED_BY]);
    // A lone part, a note, a Boundary and a Junction are asked nothing.
    // A note's line to a part is annotation, so it has nothing around it either.
    for (const id of ['alone', 'memo', 'sys', 'fan']) expect(ids(id).filter((entry) => QUESTIONS.includes(entry))).toEqual([]);
    expect(ids('orders')[ids('orders').indexOf('show-lineage') + 1]).toBe(AROUND);
  });

  it('words them as questions, and keeps the old command under its new name', () => {
    expect(command('orders', REACHES).title).toBe('What does this reach?');
    expect(command('orders', REACHED_BY).title).toBe('What reaches this?');
    expect(command('orders', AROUND)).toMatchObject({ id: 'show-impact', title: 'What’s around this?' });
    expect(command('orders', 'show-lineage').title).toBe('Show lineage');
    // Whoever knew it by its old name still finds it.
    expect(command('orders', AROUND).keywords).toEqual(expect.arrayContaining(['what it touches', "what's around"]));
  });

  it('lights the answer and leaves the selection, the document and its history alone', () => {
    open(plainStore(), 'billing');
    const before = { document: editor().document, selection: editor().selection, past: editor().history.past.length };
    command('billing', REACHES).run(stubContext());
    // Billing → the database and Stock → Orders → …: everything the arrows lead on to.
    expect(editor().focus).toMatchObject({ active: true, question: { ask: 'reaches', nodeId: 'billing' } });
    expect(editor().focus.nodeIds).toEqual(expect.arrayContaining(['billing', 'db', 'stock', 'orders', 'fan', 'events', 'audit']));
    expect(editor().focus.nodeIds).not.toContain('shopper');
    command('billing', REACHED_BY).run(stubContext());
    expect(editor().focus.question).toEqual({ ask: 'reachedBy', nodeId: 'billing' });
    expect(editor().focus.nodeIds).toEqual(expect.arrayContaining(['billing', 'orders', 'web', 'shopper']));
    expect(editor().focus.nodeIds).not.toContain('db');
    editor().exitFocus();
    expect(editor().focus).toEqual({ active: false, nodeIds: [], edgeIds: [] });
    expect({ document: editor().document, selection: editor().selection, past: editor().history.past.length }).toEqual(before);
  });

  it('asks both ways at once under the old id, and says so in the focus, not in a toast', () => {
    open(storeDrawnThrice(), 'orders');
    command('orders', AROUND).run(stubContext());
    expect(editor().focus).toMatchObject({ active: true, nodeIds: ['orders', 'ledger', 'shop'], edgeIds: ['top-o-l', 'shop-o'], question: { ask: 'around', nodeId: 'orders' } });
    expect(useUiStore.getState().toasts).toEqual([]);
  });

  it('says so, and lights nothing, when the answer has gone by the time it is asked', () => {
    open(plainStore(), 'db');
    const stale = command('db', REACHED_BY);
    // Its two connectors are deleted while the palette still lists the question.
    editor().setSelection({ nodes: [], edges: ['o-db', 'b-db'] });
    editor().deleteSelection();
    stale.run(stubContext());
    expect(editor().focus.active).toBe(false);
    expect(useUiStore.getState().toasts.at(-1)?.message).toBe('Nothing reaches it, as drawn.');
    expect(editor().askAbout('db', 'around')).toBe(false);
    expect(editor().focus.active).toBe(false);
  });

  it('shows the one flow a part is in as the lens, leaving a focus first', () => {
    open(withFlows(), 'shopper');
    expect(command('shopper', FLOWS)).toMatchObject({ title: 'Which flows include this?', hint: 'Checkout' });
    command('shopper', REACHES).run(stubContext());
    expect(command('shopper', FLOWS).run(stubContext())).toBeUndefined();
    expect(editor()).toMatchObject({ selectedFlowId: 'f1', focus: { active: false } });
    expect(ids('db')).not.toContain(FLOWS);
  });

  it('lists only the flows a part is in when there are several', () => {
    open(withFlows(), 'web');
    expect(command('web', FLOWS).hint).toBe('2 flows');
    const stage = command('web', FLOWS).run(stubContext());
    expect(isStage(stage)).toBe(true);
    if (!isStage(stage)) return;
    expect(stage.prompt).toBe('Which flows include this?');
    expect(stage.options.map((option) => [option.title, option.hint])).toEqual([['Checkout', '2 steps'], ['Reorder', '1 step']]);
    expect(editor().selectedFlowId).toBeNull();
    stage.options[1]!.run(stubContext());
    expect(editor().selectedFlowId).toBe('f2');
  });

  it('stays on a shared, read-only diagram: the palette, the right-click menu and the answer itself', () => {
    open(withFlows(), 'web');
    for (const id of [AROUND, REACHES, REACHED_BY, FLOWS]) expect(isReadSafe({ id })).toBe(true);
    useUiStore.setState({ readOnly: { sharedTitle: 'Shared' } });
    const shared = stubContext();
    expect(commandsFor(shared).map((entry) => entry.id)).toEqual(expect.arrayContaining([AROUND, REACHES, REACHED_BY, FLOWS]));
    const menu = menuItemsOf(readSafeMenu(contextMenuCommandsFor(shared, { kind: 'node', id: 'web' }, { x: 0, y: 0 }))).map((item) => item.command.id);
    expect(menu).toContain(AROUND);
    // Only the widest question is in the menu.
    expect(menu).not.toContain(REACHES);
    command('web', REACHES).run(shared);
    expect(editor().focus).toMatchObject({ active: true, question: { ask: 'reaches', nodeId: 'web' } });
  });

  it('keeps Show lineage on a shared, read-only diagram too: it lights shapes and writes nothing', () => {
    open(plainStore(), 'orders');
    expect(isReadSafe({ id: 'show-lineage' })).toBe(true);
    useUiStore.setState({ readOnly: { sharedTitle: 'Shared' } });
    const shared = stubContext();
    expect(commandsFor(shared).map((entry) => entry.id)).toContain('show-lineage');
    expect(menuItemsOf(readSafeMenu(contextMenuCommandsFor(shared, { kind: 'node', id: 'orders' }, { x: 0, y: 0 }))).map((item) => item.command.id)).toEqual(expect.arrayContaining(['spotlight', 'show-lineage', AROUND]));
    const before = { document: editor().document, outer: editor().outer, selection: editor().selection, past: editor().history.past.length, revision: editor().revision };
    command('orders', 'show-lineage').run(shared);
    // A plain spotlight: lit shapes, and no question for the indicator to word.
    expect(editor().focus.active).toBe(true);
    expect(editor().focus.nodeIds).toContain('orders');
    expect(editor().focus.question).toBeUndefined();
    expect({ document: editor().document, outer: editor().outer, selection: editor().selection, past: editor().history.past.length, revision: editor().revision }).toEqual(before);
  });

  it('is not offered while presenting', () => {
    open(plainStore(), 'orders');
    useEditorStore.setState({ mode: 'present' });
    const listed = commandsFor(stubContext()).map((entry) => entry.id);
    for (const id of [AROUND, REACHES, REACHED_BY, FLOWS]) expect(listed).not.toContain(id);
  });
});

describe('what a focus says it is showing', () => {
  it('names the question, the part and how many parts, one or many', () => {
    expect(sentenceOf('reaches', 'Orders', { parts: 5, boundaries: 0 }, 0)).toEqual({ says: 'What Orders reaches · 5 parts', elsewhere: null });
    expect(sentenceOf('reaches', 'Orders', { parts: 1, boundaries: 0 }, 0).says).toBe('What Orders reaches · 1 part');
    expect(sentenceOf('reachedBy', 'Orders', { parts: 3, boundaries: 0 }, 0).says).toBe('What reaches Orders · 3 parts');
    expect(sentenceOf('around', 'Orders', { parts: 7, boundaries: 0 }, 0).says).toBe('What’s around Orders · 7 parts');
  });

  it('says a Boundary is a boundary, apart from the parts', () => {
    expect(sentenceOf('reaches', 'Orders', { parts: 0, boundaries: 1 }, 0).says).toBe('What Orders reaches · 1 boundary');
    expect(sentenceOf('reaches', 'Orders', { parts: 3, boundaries: 1 }, 0).says).toBe('What Orders reaches · 3 parts, 1 boundary');
    expect(sentenceOf('around', 'Orders', { parts: 1, boundaries: 2 }, 1)).toEqual({ says: 'What’s around Orders · 1 part, 2 boundaries', elsewhere: '1 in another view' });
  });

  it('counts apart what is drawn only in other views', () => {
    expect(sentenceOf('reaches', 'Orders', { parts: 5, boundaries: 0 }, 2).elsewhere).toBe('2 in other views');
    expect(sentenceOf('reaches', 'Orders', { parts: 5, boundaries: 0 }, 1).elsewhere).toBe('1 in another view');
  });

  it('calls a shape with no name what it is, and a long name by its first line', () => {
    expect(nameIn(shape('a', 'service', ''))).toBe('this Service');
    expect(nameIn(shape('q', 'queue', '', { queueKind: 'topic' }))).toBe('this Topic');
    expect(nameIn(shape('b', 'service', ' Orders \nv2'))).toBe('Orders');
  });

  it('says so when what an arrow reaches is a Boundary, and offers the question for it', () => {
    const zone = shape('zone', 'group', 'Zone', { width: 400, height: 300 });
    open({ ...plainStore(), nodes: [shape('a', 'service', 'A'), shape('d', 'service', 'D'), zone, shape('held', 'service', 'Held', { parentId: 'zone' })], edges: [line('a-zone', 'a', 'zone'), line('d-a', 'd', 'a')] }, 'a');
    expect(ids('a')).toEqual(expect.arrayContaining([AROUND, REACHES, REACHED_BY]));
    render(<FocusIndicator />);
    act(() => void editor().askAbout('a', 'reaches'));
    expect(screen.getByRole('status')).toHaveTextContent('What A reaches · 1 boundary');
    // The Boundary is lit; what it holds is not said to be reached.
    expect(editor().focus.nodeIds).toEqual(['a', 'zone']);
    act(() => void editor().askAbout('a', 'around'));
    expect(screen.getByRole('status')).toHaveTextContent('What’s around A · 1 part, 1 boundary');
  });

  it('is said by the indicator, which a plain spotlight leaves as it was', () => {
    open(storeDrawnThrice(), 'orders');
    render(<FocusIndicator />);
    expect(screen.queryByRole('status')).toBeNull();
    act(() => editor().enterFocus(['orders', 'ledger'], ['top-o-l']));
    expect(screen.getByRole('status')).toHaveTextContent('Spotlight · 2 shapes, 1 connector');
    act(() => void editor().askAbout('orders', 'reaches'));
    expect(screen.getByRole('status')).toHaveTextContent('What Orders reaches · 1 part');
    expect(screen.queryByRole('button', { name: /in (an)?other view/ })).toBeNull();
    act(() => void editor().askAbout('orders', 'reachedBy'));
    expect(screen.getByRole('status')).toHaveTextContent('What reaches Orders · 2 parts');
    expect(screen.getByRole('button', { name: '1 in another view' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Exit spotlight' }));
    expect(editor().focus.active).toBe(false);
    expect(editor().selection).toEqual({ nodes: ['orders'], edges: [] });
  });

  it('lists what is in other views by view, each a place to go', () => {
    open(reachedFromTwoViews(), 'orders');
    render(<FocusIndicator />);
    act(() => void editor().askAbout('orders', 'reachedBy'));
    expect(screen.getByRole('status')).toHaveTextContent('What reaches Orders · 5 parts');
    fireEvent.click(screen.getByRole('button', { name: '4 in other views' }));
    const ui = useUiStore.getState();
    expect(ui.commandPaletteOpen).toBe(true);
    expect(ui.commandPaletteStage?.prompt).toBe('What reaches Orders, in other views');
    // Found nearest first (Cart, Invoices, then Basket and Audit), and gathered by the view each is in.
    expect(ui.commandPaletteStage?.options.map((option) => [option.title, option.hint])).toEqual([
      ['Cart', 'Inside Shop'],
      ['Basket', 'Inside Shop'],
      ['Invoices', 'Inside Billing'],
      ['Audit', 'Inside Billing'],
    ]);
    expect(ui.commandPaletteStage?.options.every((option) => option.id.startsWith('jump-'))).toBe(true);
    expect(elsewhereStage(editor(), { ask: 'reaches', nodeId: 'orders' })).toBeNull();
  });
});

describe('a focus that answers a question is a view', () => {
  it('leaves when the shape it was asked of is deleted', () => {
    open(plainStore(), 'billing');
    editor().askAbout('billing', 'reaches');
    editor().deleteSelection();
    expect(editor().focus).toEqual({ active: false, nodeIds: [], edgeIds: [] });
  });

  it('keeps counting what the drawing says as it is edited', () => {
    open(plainStore(), 'shopper');
    render(<FocusIndicator />);
    act(() => void editor().askAbout('shopper', 'reaches'));
    expect(screen.getByRole('status')).toHaveTextContent('What Shopper reaches · 7 parts');
    // Something it reached is deleted: one part fewer, and nothing lit that is no longer the answer.
    act(() => {
      editor().setSelection({ nodes: ['stock'], edges: [] });
      editor().deleteSelection();
    });
    expect(screen.getByRole('status')).toHaveTextContent('What Shopper reaches · 6 parts');
    expect(editor().focus.nodeIds).not.toContain('stock');
    // The one connector that led on is deleted: only Web is left to reach.
    act(() => {
      editor().setSelection({ nodes: [], edges: ['w-o'] });
      editor().deleteSelection();
    });
    expect(screen.getByRole('status')).toHaveTextContent('What Shopper reaches · 2 parts');
    expect(editor().focus.nodeIds.sort()).toEqual(['audit', 'shopper', 'web']);
    act(() => editor().undo());
    expect(screen.getByRole('status')).toHaveTextContent('What Shopper reaches · 6 parts');
    // Nothing left to show: the focus is left rather than lighting the shape alone.
    act(() => {
      editor().setSelection({ nodes: [], edges: ['s-w'] });
      editor().deleteSelection();
    });
    expect(editor().focus.active).toBe(false);
  });

  it('is gone when another diagram opens, and is never part of what is saved or undone', () => {
    open(plainStore(), 'orders');
    const before = editor().history.past.length;
    editor().askAbout('orders', 'around');
    expect(editor().history.past).toHaveLength(before);
    expect(JSON.stringify(editor().document)).not.toContain('question');
    editor().setDocument(storeDrawnThrice());
    expect(editor().focus).toEqual({ active: false, nodeIds: [], edgeIds: [] });
  });
});
