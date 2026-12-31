import { beforeEach, describe, expect, it } from 'vitest';
import { ariaShortcut, asksForMenu, plainShortcut } from '../src/lib/platform';
import { contextMenuCommandsFor, menuItemsOf, MORE_COMMANDS, TURN_INTO, type ContextMenuEntry } from '../src/commands/contextMenu';
import { commandsFor } from '../src/commands/registry';
import type { CommandContext } from '../src/commands/types';
import { createDocument } from '../src/document/factory';
import { inkOf } from '../src/document/ink';
import { buildStroke } from '../src/ink/capture';
import { stubContext } from './commandStubs';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';

function reset() {
  __resetInteraction();
  useEditorStore.setState({
    document: createDocument('Context menu'),
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    clipboard: null,
    pasteRepeat: 0,
    revision: 0,
    mode: 'edit',
    flowPlayback: { active: false, flowId: null, step: 0 },
    focus: { active: false, nodeIds: [], edgeIds: [] },
    selectedFlowId: null,
  });
  useUiStore.setState({ commandPaletteOpen: false, commandPaletteStage: null, contextMenu: null, inkSelection: [] });
}

/** A menu without the **More…** row every menu ends with (`withMore`), which has tests of its own below. */
const curated = (entries: ContextMenuEntry[]) => {
  const last = entries[entries.length - 1];
  return last?.type === 'command' && last.command.id === MORE_COMMANDS ? entries.slice(0, -1) : entries;
};

/** Every runnable item's id, tiles and icon buttons included. */
const idsOf = (entries: ContextMenuEntry[]) => menuItemsOf(curated(entries)).map((item) => item.command.id);

/** The menu's shape: a row per command id, `header`, and one token per set of tiles or icon row. */
const layout = (entries: ContextMenuEntry[]) =>
  curated(entries).map((entry) => (entry.type === 'command' ? entry.command.id : entry.type));

const itemFor = (entries: ContextMenuEntry[], id: string) => menuItemsOf(entries).find((item) => item.command.id === id)!;

const pane = (ctx: CommandContext, position = { x: 0, y: 0 }) => contextMenuCommandsFor(ctx, { kind: 'pane' }, position);

describe('contextMenuCommandsFor — empty canvas', () => {
  beforeEach(reset);

  it('offers the shapes most drawings are made of, then what to do with the canvas', () => {
    expect(idsOf(pane(stubContext()))).toEqual(['add-service', 'add-database', 'add-queue', 'add-actor', 'add-boundary', 'add-note', 'paste', 'fit']);
  });

  it('labels the tiles by shape alone — the menu is already headed "Add here"', () => {
    const entries = pane(stubContext());
    expect(entries[0]).toMatchObject({ type: 'header', title: 'Add here' });
    const tiles = entries.find((entry) => entry.type === 'tiles')!;
    expect(tiles.items.map((item) => item.label).slice(0, 3)).toEqual(['Service', 'Data Store', 'Queue']);
    expect(tiles.items.map((item) => item.glyph)).toContainEqual({ shape: 'boundary' });
  });

  it('offers Tidy up once there is something to tidy, and leaves laying out again to the palette', () => {
    useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0 });
    // A new shape arrives selected; with nothing selected the menu speaks of the whole view.
    useEditorStore.getState().setSelection({ nodes: [], edges: [] });
    const entries = pane(stubContext());
    expect(layout(entries)).toEqual(['header', 'tiles', 'paste', 'select-all', 'fit', 'tidy']);
    expect(itemFor(entries, 'tidy').label).toBe('Tidy up');
  });

  it('still offers Paste when the in-app clipboard is empty, since the OS clipboard may hold something', () => {
    expect(idsOf(pane(stubContext()))).toContain('paste');
  });

  it('includes Paste, with the ⌘V shortcut hint, once something is copied', () => {
    useEditorStore.getState().addNode({ type: 'note', x: 0, y: 0, text: 'x' });
    useEditorStore.getState().setSelection({ nodes: [useEditorStore.getState().document.nodes[0]!.id], edges: [] });
    useEditorStore.getState().copySelection();
    const entries = pane(stubContext());
    expect(idsOf(entries)).toContain('paste');
    const paste = itemFor(entries, 'paste');
    expect(paste?.command.shortcut).toMatch(/V$/);
  });

  it('hides Select All on an empty document, shows it once a node exists', () => {
    expect(idsOf(pane(stubContext()))).not.toContain('select-all');
    useEditorStore.getState().addNode({ type: 'note', x: 0, y: 0, text: 'x' });
    expect(idsOf(pane(stubContext()))).toContain('select-all');
  });

  it('an Add command creates the node centered on the exact clicked position, not the tracked pointer', () => {
    const ctx = stubContext();
    const entries = pane(ctx, { x: 300, y: 450 });
    const addService = itemFor(entries, 'add-service');
    addService.command.run(ctx);
    const node = useEditorStore.getState().document.nodes[0]!;
    expect(node.type).toBe('service');
    // `-88,-34` centers a default-sized (176×68) node under the click point — the same convention
    // `createAtPointer`/double-click-to-create already use, not a new one.
    expect(node.x + node.width / 2).toBe(300);
    expect(node.y + node.height / 2).toBe(450);
  });

  it('Add Boundary creates a group-type node with the default boundary size', () => {
    const ctx = stubContext();
    const entries = pane(ctx, { x: 10, y: 10 });
    const addBoundary = itemFor(entries, 'add-boundary');
    addBoundary.command.run(ctx);
    const node = useEditorStore.getState().document.nodes[0]!;
    expect(node.type).toBe('group');
    expect(node.width).toBeGreaterThan(0);
    expect(node.height).toBeGreaterThan(0);
  });

  it('Paste lands the copied fragment exactly at the clicked point, ignoring paste-repeat stagger', async () => {
    useEditorStore.getState().addNode({ type: 'note', x: 100, y: 100, text: 'x' });
    useEditorStore.getState().setSelection({ nodes: [useEditorStore.getState().document.nodes[0]!.id], edges: [] });
    useEditorStore.getState().copySelection();
    // Simulate an unrelated prior paste elsewhere, which would normally stagger the next one.
    useEditorStore.getState().paste({ x: 500, y: 500 });
    expect(useEditorStore.getState().pasteRepeat).toBeGreaterThan(0);

    const ctx = stubContext();
    const entries = pane(ctx, { x: 900, y: 900 });
    const paste = itemFor(entries, 'paste');
    paste.command.run(ctx);
    // `run` fires an async clipboard sync before the actual paste — flush the microtask queue
    // (jsdom has no real Clipboard API, so the sync itself resolves as a fast no-op).
    await new Promise((resolve) => setTimeout(resolve, 0));
    const pastedNotes = useEditorStore.getState().document.nodes.filter((n) => n.type === 'note');
    const last = pastedNotes.at(-1)!;
    expect(last.x + last.width / 2).toBeCloseTo(900, 0);
    expect(last.y + last.height / 2).toBeCloseTo(900, 0);
  });
});

describe('contextMenuCommandsFor — targets not yet implemented', () => {
  beforeEach(reset);

  it('returns nothing for a selection target (a later phase)', () => {
    const ctx = stubContext();
    expect(contextMenuCommandsFor(ctx, { kind: 'selection' }, { x: 0, y: 0 })).toEqual([]);
  });

  it('returns nothing for a node id that no longer resolves (deleted while the menu was open)', () => {
    const ctx = stubContext();
    expect(contextMenuCommandsFor(ctx, { kind: 'node', id: 'gone' }, { x: 0, y: 0 })).toEqual([]);
  });
});

describe('contextMenuCommandsFor — a regular node', () => {
  beforeEach(reset);

  const nodeMenu = (id: string) => contextMenuCommandsFor(stubContext(), { kind: 'node', id }, { x: 0, y: 0 });

  it('says what to do with a shape in a few rows and three tiles', () => {
    const api = useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    useEditorStore.getState().setSelection({ nodes: [api.id], edges: [] });
    const entries = nodeMenu(api.id);
    expect(entries[0]).toEqual({ type: 'header', title: 'API', caption: 'Service', glyph: { shape: 'service' } });
    expect(layout(entries)).toEqual(['header', 'edit-text', TURN_INTO, 'look-inside', 'attach-note', 'open-point-add', 'tiles']);
    const tiles = entries.find((entry) => entry.type === 'tiles')!;
    expect(tiles.items.map((item) => [item.command.id, item.short ?? item.label])).toEqual([
      ['duplicate', 'Duplicate'],
      ['lock-position', 'Lock'],
      ['delete', 'Delete'],
    ]);
    // A tile shows the start of its name, so asking for what is seen finds it.
    for (const item of tiles.items) expect(item.label.startsWith(item.short ?? item.label)).toBe(true);
  });

  it('grows by one question once it is connected, and never by a picker', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const db = state.addNode({ type: 'database', x: 200, y: 0, text: 'DB' });
    state.connect(api.id, db.id);
    state.setSelection({ nodes: [api.id], edges: [] });
    const ids = idsOf(nodeMenu(api.id));
    expect(ids).toContain('show-impact');
    // `connect-to` returns a `CommandStage`; an outage is started from the status bar or the palette.
    expect(ids).not.toContain('connect-to');
    expect(ids).not.toContain('take-down');
  });

  it('hides Attach note once the attachment cap is reached', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    for (let i = 0; i < 12; i += 1) {
      state.attachToNode(api.id, { id: `a${i}`, type: 'note' });
    }
    expect(idsOf(nodeMenu(api.id))).not.toContain('attach-note');
  });

  it('offers Edit text for a Queue, which can be named like any other node', () => {
    const queue = useEditorStore.getState().addNode({ type: 'queue', x: 0, y: 0 });
    const ids = idsOf(nodeMenu(queue.id));
    expect(ids).toContain('edit-text');
  });

  it('turns a shape into another through one row, which opens the palette on what it can become', () => {
    const state = useEditorStore.getState();
    const service = state.addNode({ type: 'service', x: 0, y: 0, text: 'Orders' });
    state.setSelection({ nodes: [service.id], edges: [] });
    itemFor(nodeMenu(service.id), TURN_INTO).command.run(stubContext());

    const stage = useUiStore.getState().commandPaletteStage!;
    expect(stage.prompt).toBe('Orders');
    expect(stage.options.map((option) => option.title)).toEqual(['Turn into Data Store', 'Turn into Queue', 'Turn into Actor', 'Turn into Component']);
    void stage.options[0]!.run(stubContext());
    expect(useEditorStore.getState().document.nodes[0]).toMatchObject({ id: service.id, type: 'database', text: 'Orders' });
    useUiStore.getState().setCommandPaletteOpen(false);

    const note = state.addNode({ type: 'note', x: 300, y: 0 });
    state.setSelection({ nodes: [note.id], edges: [] });
    expect(idsOf(nodeMenu(note.id))).not.toContain(TURN_INTO);
  });

  it('has the same rows for a Queue: what it can grow is in its popover', () => {
    const queue = useEditorStore.getState().addNode({ type: 'queue', x: 0, y: 0 });
    const entries = nodeMenu(queue.id);
    expect(layout(entries)).toEqual(['header', 'edit-text', TURN_INTO, 'attach-note', 'open-point-add', 'tiles']);
    expect(itemFor(entries, 'attach-note').label).toBe('Attach note');
  });
});

describe('contextMenuCommandsFor — a junction', () => {
  beforeEach(reset);

  it('is deliberately smaller than a regular node: no Add Note/Add Code, no single-step z-order', () => {
    const junction = useEditorStore.getState().addNode({ type: 'ellipse', x: 0, y: 0 });
    const entries = contextMenuCommandsFor(stubContext(), { kind: 'node', id: junction.id }, { x: 0, y: 0 });
    expect(layout(entries)).toEqual(['header', 'junction-add-counterpart', 'edit-text', 'tiles']);
  });

  it('leads with where a linked Junction continues, then the ways to change the link', () => {
    const editor = useEditorStore.getState();
    const junction = editor.addNode({ type: 'ellipse', x: 0, y: 0 });
    editor.addJunctionCounterpart(junction.id, { x: 900, y: 400 });
    const entries = contextMenuCommandsFor(stubContext(), { kind: 'node', id: junction.id }, { x: 0, y: 0 });
    expect(layout(entries).slice(0, 5)).toEqual(['header', 'junction-follow', 'junction-add-counterpart', 'junction-unlink', 'edit-text']);
    // The picker of groups is a second step, which a menu has no room for: it stays in the palette.
    expect(layout(entries)).not.toContain('junction-link-to');
  });

  it('offers to link two selected Junctions, and nothing of the kind for a mixed selection', () => {
    const editor = useEditorStore.getState();
    const a = editor.addNode({ type: 'ellipse', x: 0, y: 0, text: 'A' });
    const b = editor.addNode({ type: 'ellipse', x: 400, y: 0, text: 'A' });
    const service = editor.addNode({ type: 'service', x: 800, y: 0 });
    useEditorStore.getState().setSelection({ nodes: [a.id, b.id], edges: [] });
    expect(layout(contextMenuCommandsFor(stubContext(), { kind: 'selection' }, { x: 0, y: 0 }))).toContain('junctions-link');
    useEditorStore.getState().setSelection({ nodes: [a.id, service.id], edges: [] });
    expect(layout(contextMenuCommandsFor(stubContext(), { kind: 'selection' }, { x: 0, y: 0 }))).not.toContain('junctions-link');
  });
});

describe('contextMenuCommandsFor — an edge', () => {
  beforeEach(reset);

  const edgeMenu = (id: string) => contextMenuCommandsFor(stubContext(), { kind: 'edge', id }, { x: 0, y: 0 });

  it('is named by its two ends, and says what to do with it in a few rows', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const db = state.addNode({ type: 'database', x: 200, y: 0 });
    const edge = state.connect(api.id, db.id)!;
    const entries = edgeMenu(edge.id);
    expect(entries[0]).toMatchObject({ type: 'header', title: 'API', to: 'Data Store' });
    const types = layout(entries);
    expect(types).toEqual(['header', 'edit-text', 'edge-async', 'attach-note', 'open-point-add', 'tiles']);
    expect(idsOf(entries).slice(-2)).toEqual(['edge-reverse', 'delete']);
    // This connector is on its own, so "Convert to junction" has no shared
    // trunk to convert and must not be offered — the more valuable half of
    // this assertion, since the entry is conditional.
    expect(types).not.toContain('edge-convert-to-junction');
  });

  it('offers Convert to junction only for a connector drawn through a shared trunk', () => {
    const state = useEditorStore.getState();
    const hub = state.addNode({ type: 'service', x: 0, y: 400, text: 'Hub' });
    const edges = [0, 1, 2].map((i) => {
      const target = state.addNode({ type: 'service', x: 700, y: i * 220, text: `T${i}` });
      return state.connect(hub.id, target.id)!;
    });
    const types = layout(edgeMenu(edges[0]!.id));
    expect(types).toContain('edge-convert-to-junction');
  });

  it('hides Attach note once the (lower, edge-specific) attachment cap is reached', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0 });
    const db = state.addNode({ type: 'database', x: 200, y: 0 });
    const edge = state.connect(api.id, db.id)!;
    for (let i = 0; i < 4; i += 1) {
      state.attachToEdge(edge.id, { id: `a${i}`, type: 'note' });
    }
    expect(idsOf(edgeMenu(edge.id))).not.toContain('attach-note');
  });

  it('returns nothing for an edge id that no longer resolves', () => {
    expect(edgeMenu('gone')).toEqual([]);
  });
});

describe('contextMenuCommandsFor — a boundary', () => {
  beforeEach(reset);

  const boundaryMenu = (id: string) => contextMenuCommandsFor(stubContext(), { kind: 'node', id }, { x: 0, y: 0 });

  it('hides Select Contents on an empty boundary', () => {
    const boundary = useEditorStore.getState().addNode({ type: 'group', x: 0, y: 0, width: 400, height: 300 });
    expect(layout(boundaryMenu(boundary.id))).toEqual(['header', 'edit-text', 'ungroup', 'tiles']);
  });

  it('shows Select Contents, with a count hint, once the boundary has descendants — including a nested boundary\'s own contents', () => {
    const state = useEditorStore.getState();
    const outer = state.addNode({ type: 'group', x: 0, y: 0, width: 800, height: 600 });
    const inner = state.addNode({ type: 'group', x: 50, y: 50, width: 300, height: 200, parentId: outer.id });
    const service = state.addNode({ type: 'service', x: 100, y: 100, parentId: inner.id });
    const db = state.addNode({ type: 'database', x: 500, y: 100, parentId: outer.id });
    const internalEdge = state.connect(service.id, db.id)!;

    const entries = boundaryMenu(outer.id);
    const selectContents = itemFor(entries, 'select-contents');
    expect(selectContents.command.hint).toBe('3 elements');

    const ctx = stubContext();
    selectContents.command.run(ctx);
    const selection = useEditorStore.getState().selection;
    expect(new Set(selection.nodes)).toEqual(new Set([inner.id, service.id, db.id]));
    expect(selection.edges).toEqual([internalEdge.id]);
  });

  it('returns nothing for a boundary id that no longer resolves', () => {
    expect(boundaryMenu('gone')).toEqual([]);
  });
});

describe('contextMenuCommandsFor — a multi-selection', () => {
  beforeEach(reset);

  const selectionMenu = () => contextMenuCommandsFor(stubContext(), { kind: 'selection' }, { x: 0, y: 0 });

  it('shows Align but not Distribute at exactly 2 nodes; both at 3+', () => {
    const state = useEditorStore.getState();
    const a = state.addNode({ type: 'service', x: 0, y: 0 });
    const b = state.addNode({ type: 'service', x: 300, y: 0 });
    state.setSelection({ nodes: [a.id, b.id], edges: [] });
    let ids = idsOf(selectionMenu());
    expect(ids).toContain('align-left');
    expect(ids).not.toContain('distribute-x');
    expect(ids).not.toContain('bring-to-front');

    const c = state.addNode({ type: 'service', x: 600, y: 0 });
    state.setSelection({ nodes: [a.id, b.id, c.id], edges: [] });
    ids = idsOf(selectionMenu());
    // Align and distribute share one row of icons under a header that counts the selection.
    expect(selectionMenu()[0]).toMatchObject({ type: 'header', title: '3 shapes' });
    expect(selectionMenu().find((entry) => entry.type === 'icons')?.items).toHaveLength(8);
    expect(ids).toContain('align-left');
    expect(ids).toContain('distribute-x');
  });

  it('an edges-only multi-selection shows only Delete and a shared open point', () => {
    const state = useEditorStore.getState();
    const a = state.addNode({ type: 'service', x: 0, y: 0 });
    const b = state.addNode({ type: 'database', x: 300, y: 0 });
    const c = state.addNode({ type: 'queue', x: 0, y: 300 });
    const e1 = state.connect(a.id, b.id)!;
    const e2 = state.connect(a.id, c.id)!;
    state.setSelection({ nodes: [], edges: [e1.id, e2.id] });
    const types = layout(selectionMenu());
    // …plus one shared open point about both connectors, which any selection may raise.
    expect(types).toEqual(['header', 'open-point-add', 'delete']);
  });

  it('Group → Ungroup round-trips via the menu', () => {
    const state = useEditorStore.getState();
    const a = state.addNode({ type: 'service', x: 0, y: 0 });
    const b = state.addNode({ type: 'service', x: 300, y: 0 });
    state.setSelection({ nodes: [a.id, b.id], edges: [] });
    const ctx = stubContext();
    const group = itemFor(selectionMenu(), 'group');
    group.command.run(ctx);
    const boundary = useEditorStore.getState().document.nodes.find((n) => n.type === 'group')!;
    expect(boundary).toBeDefined();
    expect(useEditorStore.getState().selection.nodes).toEqual([boundary.id]);

    useEditorStore.getState().setSelection({ nodes: [boundary.id], edges: [] });
    const ungroupCtx = stubContext();
    // A single selected boundary goes through the node menu, not the multi-selection one — reuses
    // the identical `ungroup` command either way.
    const nodeEntries = contextMenuCommandsFor(ungroupCtx, { kind: 'node', id: boundary.id }, { x: 0, y: 0 });
    const ungroup = itemFor(nodeEntries, 'ungroup');
    ungroup.command.run(ungroupCtx);
    expect(useEditorStore.getState().document.nodes.some((n) => n.type === 'group')).toBe(false);
  });

  it('returns nothing once the selection drops below 2 members', () => {
    useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0 });
    useEditorStore.getState().setSelection({ nodes: [useEditorStore.getState().document.nodes[0]!.id], edges: [] });
    expect(selectionMenu()).toEqual([]);
  });
});

describe('contextMenuCommandsFor — More…', () => {
  beforeEach(reset);

  const tail = (entries: ContextMenuEntry[]) => entries.slice(-1).map((entry) => (entry.type === 'command' ? entry.command.id : entry.type));

  it('ends every menu, with the palette chord beside it', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const db = state.addNode({ type: 'database', x: 200, y: 0, text: 'DB' });
    const edge = state.connect(api.id, db.id)!;
    const ctx = stubContext();
    for (const target of [{ kind: 'pane' }, { kind: 'node', id: api.id }, { kind: 'edge', id: edge.id }] as const) {
      const entries = contextMenuCommandsFor(ctx, target, { x: 0, y: 0 });
      expect(tail(entries), target.kind).toEqual([MORE_COMMANDS]);
      expect(itemFor(entries, MORE_COMMANDS).command.shortcut).toMatch(/ K$/);
    }
    useEditorStore.getState().setSelection({ nodes: [api.id, db.id], edges: [] });
    expect(tail(contextMenuCommandsFor(stubContext(), { kind: 'selection' }, { x: 0, y: 0 }))).toEqual([MORE_COMMANDS]);
  });

  it('is not added to a menu that has nothing in it', () => {
    expect(contextMenuCommandsFor(stubContext(), { kind: 'node', id: 'gone' }, { x: 0, y: 0 })).toEqual([]);
  });

  it('opens the palette on everything for the shape, headed by its name, pickers the menu leaves out included', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    state.addNode({ type: 'database', x: 200, y: 0, text: 'DB' });
    // Right-click selects what it was opened on before the menu is built (`Canvas.tsx`).
    state.setSelection({ nodes: [api.id], edges: [] });
    const entries = contextMenuCommandsFor(stubContext(), { kind: 'node', id: api.id }, { x: 0, y: 0 });
    itemFor(entries, MORE_COMMANDS).command.run(stubContext());
    const ui = useUiStore.getState();
    expect(ui.commandPaletteOpen).toBe(true);
    expect(ui.commandPaletteStage?.prompt).toBe('API');
    expect(ui.commandPaletteStage?.commands).toBe(true);
    const ids = ui.commandPaletteStage!.options.map((option) => option.id);
    expect(ids).toContain('connect-to');
    expect(ids).not.toContain('add-service');
  });

  it('offers everything its menu offers, and nothing that acts on something else', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const db = state.addNode({ type: 'database', x: 200, y: 0, text: 'DB' });
    const line = [0, 10, 20, 30].map((x) => ({ x, y: 400, pressure: 0.5 }));
    expect(state.drawInk(buildStroke(line, { tool: 'pen', color: 'graphite', size: 3 }, { zoom: 1, pressure: false })!)).toBe(true);
    const offered = (target: Parameters<typeof contextMenuCommandsFor>[1]) => {
      itemFor(contextMenuCommandsFor(stubContext(), target, { x: 0, y: 0 }), MORE_COMMANDS).command.run(stubContext());
      return useUiStore.getState().commandPaletteStage!.options.map((option) => option.id);
    };

    useEditorStore.getState().setSelection({ nodes: [api.id], edges: [] });
    const shape = offered({ kind: 'node', id: api.id });
    // On the menu, but in the Open points group: More… used to leave it out.
    expect(shape).toContain('open-point-add');
    // A Selection row, but it takes every sketch, not the shape that was right-clicked.
    expect(shape).not.toContain('ink-select-all');

    useEditorStore.getState().setSelection({ nodes: [api.id, db.id], edges: [] });
    // On the multi-selection's menu from the Canvas group.
    expect(offered({ kind: 'selection' })).toContain('tidy');

    useEditorStore.getState().setSelection({ nodes: [], edges: [] });
    useUiStore.getState().setInkSelection(inkOf(useEditorStore.getState().document).map((stroke) => stroke.id));
    expect(offered({ kind: 'ink' })).toContain('ink-select-all');
  });

  it('keeps everything a shorter menu leaves out one row away', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const db = state.addNode({ type: 'database', x: 300, y: 0, text: 'DB' });
    const queue = state.addNode({ type: 'queue', x: 0, y: 300, text: 'Jobs' });
    const shop = state.addNode({ type: 'group', x: 600, y: 0, width: 400, height: 300, text: 'Shop' });
    const inside = state.addNode({ type: 'service', x: 650, y: 60, parentId: shop.id, text: 'Cart' });
    state.connect(inside.id, api.id);
    const edge = state.connect(api.id, db.id)!;
    const more = (target: Parameters<typeof contextMenuCommandsFor>[1], selection: { nodes: string[]; edges: string[] }) => {
      useEditorStore.getState().setSelection(selection);
      itemFor(contextMenuCommandsFor(stubContext(), target, { x: 0, y: 0 }), MORE_COMMANDS).command.run(stubContext());
      return useUiStore.getState().commandPaletteStage!.options.map((option) => option.id);
    };
    const drawing = ['copy', 'bring-to-front', 'send-to-back', 'spotlight', 'attach-code'];
    expect(more({ kind: 'node', id: api.id }, { nodes: [api.id], edges: [] })).toEqual(
      expect.arrayContaining([...drawing, 'add-standby', 'show-lineage', 'take-down', 'flow-start-here', 'delete-keep-lines']),
    );
    expect(more({ kind: 'node', id: queue.id }, { nodes: [queue.id], edges: [] })).toEqual(expect.arrayContaining(['add-consumer', 'add-dead-letter-queue']));
    expect(more({ kind: 'node', id: shop.id }, { nodes: [shop.id], edges: [] })).toEqual(
      expect.arrayContaining([...drawing, 'attach-note', 'open-point-add', 'put-in-boundary', 'arrange-selection', 'take-down']),
    );
    expect(more({ kind: 'edge', id: edge.id }, { nodes: [], edges: [edge.id] })).toEqual(
      expect.arrayContaining(['spotlight', 'attach-code', 'edge-response', 'edge-route-direct', 'edge-pin-ends', 'insert-pooler', 'cut-connector']),
    );
    expect(more({ kind: 'selection' }, { nodes: [api.id, db.id], edges: [] })).toEqual(
      expect.arrayContaining(['copy', 'bring-to-front', 'send-to-back', 'spotlight', 'arrange-selection', 'stand-together', 'sequence-from-selection']),
    );
    // The canvas's own: More… opens the whole palette, which holds them all.
    useEditorStore.getState().setSelection({ nodes: [], edges: [] });
    expect(commandsFor(stubContext()).map((command) => command.id)).toEqual(
      expect.arrayContaining(['undo', 'add-component', 'add-code', 'add-text', 'add-ellipse', 'arrange', 'find-replace', 'appearance', 'sources-connect']),
    );
  });

  it('attaches to the message it is headed by, not to the sequence round it', () => {
    const state = useEditorStore.getState();
    const node = state.addNode({ type: 'sequence', x: 0, y: 0 });
    state.updateNodeById(node.id, {
      sequence: {
        participants: [{ id: 'a', name: 'Storefront', type: 'service' }, { id: 'b', name: 'Orders', type: 'service' }],
        items: [{ t: 'message', id: 'm1', from: 'a', to: 'b', kind: 'sync', label: 'POST /orders' }],
      },
    }, 'Set up');
    state.setSelection({ nodes: [node.id], edges: [] });
    useUiStore.setState({ sequenceFocus: { nodeId: node.id, kind: 'item', ids: ['m1'] } });
    itemFor(contextMenuCommandsFor(stubContext(), { kind: 'node', id: node.id }, { x: 0, y: 0 }), MORE_COMMANDS).command.run(stubContext());
    const ids = useUiStore.getState().commandPaletteStage!.options.map((option) => option.id);
    expect(ids).toEqual(expect.arrayContaining(['seq-attach-code', 'seq-attach-note']));
    expect(ids).not.toContain('attach-code');
    expect(ids).not.toContain('attach-note');
    useUiStore.setState({ sequenceFocus: null });
  });

  it('opens the whole palette from the canvas, as ⌘K does', () => {
    const entries = pane(stubContext());
    itemFor(entries, MORE_COMMANDS).command.run(stubContext());
    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
    expect(useUiStore.getState().commandPaletteStage).toBeNull();
  });
});

describe('plainShortcut', () => {
  it('runs Mac symbols together', () => {
    expect(plainShortcut('⌘ D', true)).toBe('⌘D');
    expect(plainShortcut('Shift 1', true)).toBe('⇧1');
    expect(plainShortcut('Backspace', true)).toBe('⌫');
  });

  it('spells keys out with + elsewhere', () => {
    expect(plainShortcut('Ctrl Shift Z', false)).toBe('Ctrl+Shift+Z');
    expect(plainShortcut('Backspace', false)).toBe('Backspace');
  });
});

describe('asksForMenu', () => {
  it('is the second button, and Control with the first on a Mac alone', () => {
    const press = (button: number, ctrlKey: boolean) => [asksForMenu({ button, ctrlKey }, true), asksForMenu({ button, ctrlKey }, false)];
    expect(press(2, false)).toEqual([true, true]);
    expect(press(0, true)).toEqual([true, false]);
    expect(press(0, false)).toEqual([false, false]);
    expect(press(1, true)).toEqual([false, false]);
  });
});

describe('ariaShortcut', () => {
  it('names keys the way aria-keyshortcuts expects', () => {
    expect(ariaShortcut('⌘ Shift Z')).toBe('Meta+Shift+Z');
    expect(ariaShortcut('Ctrl V')).toBe('Control+V');
    expect(ariaShortcut('Shift →')).toBe('Shift+ArrowRight');
    expect(ariaShortcut('⌘ ⌥ F')).toBe('Meta+Alt+F');
    expect(ariaShortcut('Esc')).toBe('Escape');
    expect(ariaShortcut('⌘ +')).toBe('Meta+Plus');
    expect(ariaShortcut(undefined)).toBeUndefined();
  });
});
