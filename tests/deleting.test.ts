import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/preferences', () => ({ readPreference: () => null, writePreference: () => {}, removePreference: () => {} }));

const { createDocument, createEdge, createNode } = await import('../src/document/factory');
const { addNodes } = await import('../src/document/operations');
const { deleteSelected } = await import('../src/commands/deleting');
const { commandsFor } = await import('../src/commands/registry');
const { stubContext } = await import('./commandStubs');
const { __resetInteraction, useEditorStore } = await import('../src/store/editorStore');
const { useUiStore } = await import('../src/store/uiStore');

const editor = () => useEditorStore.getState();
const notices = () => useUiStore.getState().toasts;
const shapes = () => editor().document.nodes.map((node) => node.id).sort();

beforeEach(() => {
  __resetInteraction();
  const service = (id: string, x: number, parentId?: string) => ({ ...createNode({ id, type: 'service', x, y: 40, text: id }), ...(parentId ? { parentId } : {}) });
  const boundary = { ...createNode({ id: 'payments', type: 'group', x: -20, y: 0, text: 'Payments' }), width: 480, height: 200 };
  const rooms = { nodes: [service('ledger', 0), service('refunds', 300)], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } };
  editor().setDocument(addNodes(createDocument('Shop'), [boundary, service('api', 0, 'payments'), service('worker', 220, 'payments'), { ...service('checkout', 700), inside: rooms }, service('mail', 1000)]));
  useUiStore.setState({ toasts: [] });
});

/** Deletes these, and answers what was said about it. */
const remove = (...ids: string[]) => {
  editor().setSelection({ nodes: ids, edges: [] });
  deleteSelected();
  return notices().map((notice) => notice.message);
};

describe('a delete that takes more than was picked', () => {
  it('names a boundary and how much went with it, and takes it all back on Undo', () => {
    const before = shapes();
    expect(remove('payments')).toEqual(['Deleted “Payments” and the 2 shapes in it.']);
    expect(shapes()).toEqual(['checkout', 'mail']);
    notices()[0]!.action!.run();
    expect(shapes()).toEqual(before);
    // The step it was about is gone, and the notice with it.
    expect(notices()).toEqual([]);
  });

  it('counts what was inside a shape', () => {
    expect(remove('checkout')).toEqual(['Deleted “checkout” and the 2 shapes inside it.']);
  });

  it('says it too from the palette, joining the connectors through it', () => {
    const joined = ['api', 'mail'].map((other, i) => createEdge({ id: `e${i}`, source: i === 0 ? other : 'checkout', target: i === 0 ? 'checkout' : other }));
    editor().setDocument({ ...editor().document, edges: joined });
    editor().setSelection({ nodes: ['checkout'], edges: [] });
    const command = commandsFor(stubContext()).find((item) => item.id === 'delete-keep-lines')!;
    command.run(stubContext());
    expect(notices().map((notice) => notice.message)).toEqual(['Deleted “checkout” and the 2 shapes inside it.']);
    expect(editor().document.edges.map((edge) => [edge.source, edge.target])).toEqual([['api', 'mail']]);
  });

  it('says so when the canvas is cleared, and nothing for a shape somebody picked', () => {
    expect(remove('mail')).toEqual([]);
    expect(remove('payments', 'api', 'worker', 'checkout')).toEqual(['Deleted 6 shapes.']);
    editor().undo();
    remove('checkout');
    useUiStore.setState({ toasts: [] });
    expect(remove('payments', 'api', 'worker')).toEqual(['Deleted all 3 shapes.']);
  });

  it('takes its notice away once something else has been done: Undo there would undo that', () => {
    remove('payments');
    expect(notices()).toHaveLength(1);
    editor().addNode({ type: 'service', x: 0, y: 600, text: 'New' });
    expect(notices()).toEqual([]);
  });
});
