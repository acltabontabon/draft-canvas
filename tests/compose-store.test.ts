import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/preferences', () => ({
  readPreference: () => null,
  writePreference: () => undefined,
  removePreference: () => undefined,
}));

import { applyStandIn, beginStandIn, BY_HAND_CHOICE, cancelStandIn, placeComposing, recompose } from '../src/commands/standIn';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftDocument, DraftNode } from '../src/document/types';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';

const shape = (id: string, type: DraftNode['type'], x: number, y: number, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type, text: id, x, y }), ...extra });

function open(doc: DraftDocument) {
  __resetInteraction();
  useEditorStore.setState({ document: doc, path: [], outer: null, history: { past: [], future: [] }, selection: { nodes: [], edges: [] }, clipboard: null, mode: 'edit' });
  useUiStore.setState({ composePreview: null, readOnly: null, flowTrace: null });
}

const store = useEditorStore;
const ui = useUiStore;

beforeEach(() => {
  open({
    ...createDocument('Compose'),
    nodes: [shape('app', 'service', 0, 0, { text: 'Checkout' }), shape('db', 'database', 0, 220, { text: 'Orders DB' }), shape('note', 'note', 600, 600)],
    edges: [createEdge({ id: 'write', source: 'app', target: 'db', semantic: 'writes' })],
  });
});

describe('adding a replica, a standby or a peer', () => {
  it('opens a preview and changes nothing until it is applied', () => {
    const before = store.getState().document;
    expect(beginStandIn(['db'], 'replica')).toBe(true);
    const preview = ui.getState().composePreview!;
    expect(preview).toMatchObject({ as: 'replica', of: ['db'], choice: 'beside', canTakeOver: false, replication: 'unsaid', paths: false, callers: ['app'] });
    expect(preview.view!.nodes).toHaveLength(before.nodes.length + 1);
    // The diagram, its history and its autosave see nothing.
    expect(store.getState().document).toBe(before);
    expect(store.getState().history.past).toHaveLength(0);
  });

  it('is one undo step, and leaves what it added selected', () => {
    const before = store.getState().document;
    beginStandIn(['db'], 'standby');
    recompose({ paths: true });
    expect(applyStandIn()).toBe(true);
    const after = store.getState();
    expect(ui.getState().composePreview).toBeNull();
    expect(after.history.past).toHaveLength(1);
    expect(after.document.nodes).toHaveLength(before.nodes.length + 1);
    const added = after.document.nodes.find((node) => !before.nodes.some((old) => old.id === node.id))!;
    // Left unselected: the result is what there is to look at, with no popover over it.
    expect(after.selection.nodes).toEqual([]);
    expect(added).toMatchObject({ standsAs: 'standby', succession: 'candidate' });
    // The copy and the path held in reserve came in the same step.
    expect(after.document.edges.map((edge) => [edge.source, edge.target, edge.semantic, edge.kind]).slice(1)).toEqual([
      ['db', added.id, 'replicates', undefined],
      ['app', added.id, 'writes', 'failover'],
    ]);
    after.undo();
    expect(store.getState().document.nodes).toHaveLength(before.nodes.length);
    expect(store.getState().document.edges).toHaveLength(before.edges.length);
    expect(store.getState().document.nodes.find((node) => node.id === 'db')!.succession).toBeUndefined();
    store.getState().redo();
    expect(store.getState().document.nodes).toHaveLength(before.nodes.length + 1);
  });

  it('works each choice out again, and only what was chosen is said', () => {
    beginStandIn(['db'], 'replica');
    const copy = () => ui.getState().composePreview!.view!.nodes.find((node) => ui.getState().composePreview!.nodes.includes(node.id))!;
    expect(copy().succession).toBeUndefined();
    recompose({ canTakeOver: true });
    expect(copy()).toMatchObject({ succession: 'candidate' });
    recompose({ canTakeOver: false, replication: 'async' });
    expect(copy().succession).toBeUndefined();
    expect(ui.getState().composePreview!.view!.edges.at(-1)).toMatchObject({ semantic: 'replicates', replicationMode: 'async' });
    recompose({ replication: 'none' });
    expect(ui.getState().composePreview!.view!.edges).toHaveLength(1);
  });

  it('cancels with nothing changed and the shape it was for selected again', () => {
    const before = store.getState().document;
    store.getState().setSelection({ nodes: ['db'], edges: [] });
    beginStandIn(['db'], 'replica');
    // The shape's popover would sit over the preview: the selection steps aside meanwhile.
    expect(store.getState().selection.nodes).toEqual([]);
    cancelStandIn();
    expect(ui.getState().composePreview).toBeNull();
    expect(store.getState().document).toBe(before);
    expect(store.getState().selection.nodes).toEqual(['db']);
  });

  it('waits for a click when it is placed by hand, and goes where the click says', () => {
    beginStandIn(['db'], 'standby');
    recompose({ choice: BY_HAND_CHOICE });
    expect(ui.getState().composePreview!.view).toBeNull();
    expect(applyStandIn()).toBe(false);
    expect(placeComposing({ x: 900, y: 100 })).toBe(true);
    const preview = ui.getState().composePreview!;
    const made = preview.view!.nodes.find((node) => preview.nodes.includes(node.id))!;
    expect([made.x + made.width / 2, made.y + made.height / 2]).toEqual([900, 100]);
    // No preview open: a click is not taken.
    ui.getState().setComposePreview(null);
    expect(placeComposing({ x: 0, y: 0 })).toBe(false);
  });

  it('is refused once the diagram is no longer the one it was worked out from', () => {
    beginStandIn(['db'], 'replica');
    const preview = ui.getState().composePreview!;
    store.getState().updateNodeById('app', { text: 'Checkout API' });
    expect(store.getState().commitCompose(preview)).toBe(false);
    expect(store.getState().document.nodes).toHaveLength(3);
  });

  it('is offered of nothing that cannot have one, and not at all on a diagram that takes no edits', () => {
    expect(beginStandIn(['note'], 'standby')).toBe(false);
    expect(beginStandIn(['app'], 'replica')).toBe(false);
    ui.setState({ readOnly: { sharedTitle: 'Shared' } });
    expect(beginStandIn(['db'], 'replica')).toBe(false);
    expect(ui.getState().composePreview).toBeNull();
  });
});

describe('another zone beside one that is drawn', () => {
  const zoned = (): DraftDocument => ({
    ...createDocument('Zones'),
    nodes: [
      { ...shape('za', 'group', 0, 0, { text: 'Zone A', width: 300, height: 260, boundaryPreset: 'deployment' }), failureDomain: 'zone' },
      shape('db', 'database', 60, 90, { text: 'Orders DB', parentId: 'za' }),
    ],
    edges: [],
  });

  it('is one undo step that leaves the new Boundary selected, ready to be named', () => {
    open(zoned());
    const before = store.getState().document;
    expect(store.getState().addDomainBeside('za')).toBe(true);
    const after = store.getState();
    const made = after.document.nodes.find((node) => !before.nodes.some((old) => old.id === node.id))!;
    expect(made).toMatchObject({ type: 'group', text: 'Zone B', failureDomain: 'zone', y: 0, width: 300, height: 260 });
    expect(after.selection.nodes).toEqual([made.id]);
    expect(after.history.past).toHaveLength(1);
    after.undo();
    expect(store.getState().document.nodes).toEqual(before.nodes);
  });

  it('says why and changes nothing where it is not a failure domain', () => {
    open(zoned());
    const before = store.getState().document;
    expect(store.getState().addDomainBeside('db')).toBe(false);
    expect(store.getState().document).toBe(before);
    expect(store.getState().history.past).toHaveLength(0);
  });
});
