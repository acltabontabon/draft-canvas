import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canvasCommands } from '../src/commands/registry';
import { contextMenuCommandsFor, menuItemsOf } from '../src/commands/contextMenu';
import { createDocument } from '../src/document/factory';
import type { DraftNode } from '../src/document/types';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import type { ArrangePreview } from '../src/store/uiStore';
import { useUiStore } from '../src/store/uiStore';
import { stubContext } from './commandStubs';

vi.mock('../src/lib/preferences', async (original) => ({ ...(await original<typeof import('../src/lib/preferences')>()), readPreference: () => null, writePreference: () => undefined }));

const editor = () => useEditorStore.getState();
const ui = () => useUiStore.getState();
const node = (id: string): DraftNode => editor().document.nodes.find((candidate) => candidate.id === id)!;
const box = (id: string) => {
  const { x, y, width, height } = node(id);
  return { x, y, width, height };
};
const steps = () => editor().history.past.map((entry) => entry.label);
const toasts = () => ui().toasts.map((toast) => toast.message);
const select = (...nodes: string[]) => editor().setSelection({ nodes, edges: [] });

function reset() {
  __resetInteraction();
  useEditorStore.setState({
    document: createDocument('Locks'),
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
  for (const toast of ui().toasts) ui().dismiss(toast.id);
  useUiStore.setState({ commandPaletteOpen: false, contextMenu: null, lockRefused: null, readOnly: null, viewerFor: null });
}

/** Two services side by side, the first one locked; history starts clean after. */
function twoWithOneLocked() {
  const a = editor().addNode({ type: 'service', x: 0, y: 0, text: 'Gateway' });
  const b = editor().addNode({ type: 'service', x: 400, y: 200, text: 'Payments' });
  select(a.id);
  editor().holdSelection(true);
  useEditorStore.setState({ history: { past: [], future: [] } });
  return { a: a.id, b: b.id };
}

describe('Lock position in the editor', () => {
  beforeEach(reset);
  afterEach(() => vi.useRealTimers());

  it('locks and unlocks in one undo step each, without moving anything', () => {
    const a = editor().addNode({ type: 'service', x: 10, y: 20 });
    const before = box(a.id);
    select(a.id);
    expect(editor().holdSelection(true)).toBe(true);
    expect(node(a.id).held).toBe(true);
    expect(box(a.id)).toEqual(before);
    expect(steps().at(-1)).toBe('Lock position');
    // Already locked: nothing to do, and no dead undo step.
    const count = steps().length;
    expect(editor().holdSelection(true)).toBe(false);
    expect(steps()).toHaveLength(count);
    editor().undo();
    expect('held' in node(a.id)).toBe(false);
    expect(box(a.id)).toEqual(before);
    editor().redo();
    expect(editor().holdSelection(false)).toBe(true);
    expect('held' in node(a.id)).toBe(false);
    expect(steps().at(-1)).toBe('Unlock position');
  });

  it('locks a mixed selection all together, and unlocks only what was locked', () => {
    const { a, b } = twoWithOneLocked();
    select(a, b);
    expect(editor().holdSelection(true)).toBe(true);
    expect([node(a).held, node(b).held]).toEqual([true, true]);
    // One step, named for the one shape it changed.
    expect(steps()).toEqual(['Lock position']);
    editor().undo();
    expect([node(a).held, node(b).held]).toEqual([true, undefined]);
    expect(editor().holdSelection(false)).toBe(true);
    expect([node(a).held, node(b).held]).toEqual([undefined, undefined]);
  });

  it('does not nudge a locked shape, says so once, and leaves no undo step', () => {
    vi.useFakeTimers();
    const { a } = twoWithOneLocked();
    const before = box(a);
    select(a);
    editor().nudgeSelection(10, 0);
    editor().nudgeSelection(10, 0);
    expect(box(a)).toEqual(before);
    expect(steps()).toEqual([]);
    expect(toasts()).toEqual(['Position locked.']);
    expect(ui().lockRefused?.has(a)).toBe(true);
    // The outline is for a moment only.
    vi.advanceTimersByTime(1000);
    expect(ui().lockRefused).toBeNull();
  });

  it('offers to unlock from the notice, and that is one undoable step', () => {
    const { a } = twoWithOneLocked();
    select(a);
    editor().nudgeSelection(0, 10);
    ui().toasts.at(-1)!.action!.run();
    expect('held' in node(a)).toBe(false);
    expect(steps()).toEqual(['Unlock position']);
    editor().nudgeSelection(0, 10);
    expect(node(a).y).toBe(10);
  });

  it('nudges the free shapes of a mixed selection and leaves the locked one, with nothing said', () => {
    const { a, b } = twoWithOneLocked();
    const before = box(a);
    select(a, b);
    editor().nudgeSelection(10, 0);
    expect(box(a)).toEqual(before);
    expect(node(b).x).toBe(410);
    expect(toasts()).toEqual([]);
    expect([...(ui().lockRefused ?? [])]).toEqual([a]);
  });

  it('does not resize a locked shape, by hand, by matching sizes or by fitting it to its text', () => {
    const { a, b } = twoWithOneLocked();
    const before = box(a);
    editor().resizeNode(a, { width: 400, height: 300 });
    select(a);
    editor().fitSelectedLabels();
    select(a, b);
    editor().resizeNode(b, { width: 320, height: 140 });
    editor().matchSize('width');
    expect(box(a)).toEqual(before);
    expect(node(b).width).toBe(320);
  });

  it('renames, restyles and retypes a locked shape without growing or moving it', () => {
    const { a } = twoWithOneLocked();
    const before = box(a);
    editor().updateNodeText(a, 'A considerably longer name than the box was ever drawn to hold in one line');
    editor().setNodeC4Text(a, { technology: 'Spring Boot', description: 'Takes every request and decides which service should answer it.' });
    editor().updateNodeById(a, { accent: 'blue', serviceKind: 'gateway' });
    expect(node(a)).toMatchObject({ technology: 'Spring Boot', accent: 'blue', held: true });
    expect(node(a).text).toContain('considerably longer');
    expect(box(a)).toEqual(before);
    // The same rename on a free shape does grow it: the lock is what kept the box.
    const free = editor().addNode({ type: 'service', x: 900, y: 900, text: 'Free' });
    const width = node(free.id).width;
    editor().updateNodeText(free.id, 'A considerably longer name than the box was ever drawn to hold in one line');
    expect(node(free.id).width * node(free.id).height).toBeGreaterThan(width * box(a).height);
  });

  it('connects to a locked shape like any other', () => {
    const { a, b } = twoWithOneLocked();
    const before = box(a);
    expect(editor().connect(b, a)).toBeTruthy();
    expect(editor().document.edges).toHaveLength(1);
    expect(box(a)).toEqual(before);
    expect(node(a).held).toBe(true);
  });

  it('commits a drag for the free shapes only, whatever positions it is handed', () => {
    const { a, b } = twoWithOneLocked();
    const before = box(a);
    editor().commitMove(new Map([[a, { x: 700, y: 700 }], [b, { x: 500, y: 300 }]]), [a, b]);
    expect(box(a)).toEqual(before);
    expect(box(b)).toMatchObject({ x: 500, y: 300 });
    editor().commitPositions(new Map([[a, { x: 700, y: 700 }]]));
    expect(box(a)).toEqual(before);
  });

  it('leaves a locked member where it is when its boundary is dragged away, and takes it out of the boundary', () => {
    const boundary = editor().addNode({ type: 'group', x: 0, y: 0, width: 600, height: 400 });
    const free = editor().addNode({ type: 'service', x: 40, y: 80 });
    const locked = editor().addNode({ type: 'service', x: 300, y: 80 });
    expect(node(locked.id).parentId).toBe(boundary.id);
    select(locked.id);
    editor().holdSelection(true);
    const before = box(locked.id);
    // What the canvas commits for a boundary drag: the boundary and the contents it swept along.
    editor().commitMove(new Map([[boundary.id, { x: 2000, y: 0 }], [free.id, { x: 2040, y: 80 }]]), [boundary.id, free.id]);
    expect(box(locked.id)).toEqual(before);
    expect(node(locked.id).parentId).toBeUndefined();
    expect(node(free.id).parentId).toBe(boundary.id);
    // And deleting the boundary no longer reaches it.
    select(boundary.id);
    editor().deleteSelection();
    expect(node(locked.id)).toBeTruthy();
  });

  it('aligns the free shapes to the locked one, and says why when two locked shapes disagree', () => {
    const { a, b } = twoWithOneLocked();
    const before = box(a);
    select(a, b);
    editor().align('top');
    expect(box(a)).toEqual(before);
    expect(node(b).y).toBe(before.y);
    expect(steps()).toEqual(['Align']);
    // A second locked shape on another line: no line to align to.
    const c = editor().addNode({ type: 'service', x: 800, y: 600 });
    select(c.id);
    editor().holdSelection(true);
    const count = steps().length;
    select(a, b, c.id);
    editor().align('top');
    expect(steps()).toHaveLength(count);
    expect(toasts().at(-1)).toBe('The locked shapes are on different lines, so nothing was aligned.');
    expect(node(b).y).toBe(before.y);
  });

  it('says so when Distribute has no room between locked shapes', () => {
    const first = editor().addNode({ type: 'service', x: 0, y: 0 });
    const p = editor().addNode({ type: 'service', x: 60, y: 0 });
    const lock = editor().addNode({ type: 'service', x: 120, y: 0 });
    const last = editor().addNode({ type: 'service', x: 1200, y: 0 });
    select(lock.id);
    editor().holdSelection(true);
    const count = steps().length;
    select(first.id, p.id, lock.id, last.id);
    editor().distribute('x');
    expect(steps()).toHaveLength(count);
    expect(toasts().at(-1)).toBe('Not enough room between the locked shapes to space the others evenly.');
  });

  it('gives a duplicate that starts free, and brings a deleted shape back locked where it was', () => {
    const { a } = twoWithOneLocked();
    const before = box(a);
    select(a);
    editor().duplicateSelection();
    const copy = editor().document.nodes.find((candidate) => candidate.text === 'Gateway' && candidate.id !== a)!;
    expect('held' in copy).toBe(false);
    select(a);
    editor().deleteSelection();
    expect(node(a)).toBeUndefined();
    editor().undo();
    expect(node(a).held).toBe(true);
    expect(box(a)).toEqual(before);
  });

  it('refuses an Arrange preview worked out before a shape was locked', () => {
    const { a, b } = twoWithOneLocked();
    select(a);
    editor().holdSelection(false);
    const base = editor().document;
    const arranged = { ...base, nodes: base.nodes.map((candidate) => ({ ...candidate, x: candidate.x + 500 })) };
    const preview = { path: editor().path, base, options: { right: arranged }, direction: 'right', suggested: 'right', current: 'right', scoped: false, show: 'after' } as unknown as ArrangePreview;
    // Locked after the preview was made: the preview is of a diagram that no longer is.
    editor().holdSelection(true);
    const locked = box(a);
    expect(editor().commitArrange(preview)).toBe(false);
    expect(box(a)).toEqual(locked);
    expect(node(b).x).toBe(400);
  });

  it('keeps a locked shape through an Arrange result that would have moved it anyway', () => {
    const { a, b } = twoWithOneLocked();
    const base = editor().document;
    const locked = box(a);
    const arranged = { ...base, nodes: base.nodes.map((candidate) => ({ ...candidate, x: candidate.x + 500 })) };
    const preview = { path: editor().path, base, options: { right: arranged }, direction: 'right', suggested: 'right', current: 'right', scoped: false, show: 'after' } as unknown as ArrangePreview;
    expect(editor().commitArrange(preview)).toBe(true);
    expect(box(a)).toEqual(locked);
    expect(node(b).x).toBe(900);
  });

  it('changes nothing where the diagram is only being read', () => {
    const { a } = twoWithOneLocked();
    useUiStore.setState({ readOnly: { sharedTitle: 'Shared' } });
    select(a);
    expect(editor().holdSelection(false)).toBe(false);
    editor().nudgeSelection(10, 0);
    expect(node(a).held).toBe(true);
    expect(toasts()).toEqual([]);
    expect(ui().lockRefused).toBeNull();
  });
});

describe('Lock position among the commands', () => {
  beforeEach(reset);

  const offered = () => canvasCommands(stubContext()).filter((command) => command.id.endsWith('lock-position')).map((command) => [command.id, command.title]);

  it('offers the one that fits: lock what is free, unlock what is locked, both for a mixed selection', () => {
    const { a, b } = twoWithOneLocked();
    const c = editor().addNode({ type: 'service', x: 800, y: 0 });
    select(b);
    expect(offered()).toEqual([['lock-position', 'Lock position']]);
    select(a);
    expect(offered()).toEqual([['unlock-position', 'Unlock position']]);
    select(a, b, c.id);
    expect(offered()).toEqual([['lock-position', 'Lock positions'], ['unlock-position', 'Unlock position']]);
    select();
    expect(offered()).toEqual([]);
  });

  it('is in a shape’s menu, a boundary’s and a selection’s, and nowhere for a reader', () => {
    const { a, b } = twoWithOneLocked();
    const boundary = editor().addNode({ type: 'group', x: 1000, y: 1000, width: 300, height: 200 });
    const ids = (target: Parameters<typeof contextMenuCommandsFor>[1]) => menuItemsOf(contextMenuCommandsFor(stubContext(), target, { x: 0, y: 0 })).map((item) => item.command.id);
    select(a);
    expect(ids({ kind: 'node', id: a })).toContain('unlock-position');
    expect(ids({ kind: 'node', id: a })).not.toContain('lock-position');
    select(boundary.id);
    expect(ids({ kind: 'node', id: boundary.id })).toContain('lock-position');
    select(a, b);
    expect(ids({ kind: 'selection' })).toEqual(expect.arrayContaining(['lock-position', 'unlock-position']));
    useUiStore.setState({ readOnly: { sharedTitle: 'Shared' } });
    select(b);
    expect(offered()).toEqual([]);
  });

  it('runs as one step from the palette', () => {
    const { b } = twoWithOneLocked();
    select(b);
    const ctx = stubContext();
    canvasCommands(ctx).find((command) => command.id === 'lock-position')!.run(ctx);
    expect(node(b).held).toBe(true);
    expect(steps()).toEqual(['Lock position']);
  });
});
