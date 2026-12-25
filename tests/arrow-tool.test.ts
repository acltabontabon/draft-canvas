import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clickWithArrow } from '../src/canvas/useArrowTool';
import { takeArrow } from '../src/commands/arrowTool';
import { putDownAuthoring } from '../src/store/editorStore';
import { createDocument, createNode } from '../src/document/factory';
import { PRESETS } from '../src/lib/presets';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';

vi.mock('../src/lib/preferences', () => ({ readPreference: () => null, writePreference: () => {}, removePreference: () => {} }));

/** The Arrow is one of the tools of the bar: taking another puts it down, and so does anything after
 *  which there is nothing to draw on. Left in hand, the next click on a shape started a line. */
describe('the Arrow in hand', () => {
  const ui = () => useUiStore.getState();
  const editor = () => useEditorStore.getState();

  beforeEach(() => {
    __resetInteraction();
    useUiStore.setState(useUiStore.getInitialState(), true);
    editor().setMode('edit');
    editor().setDocument({ ...createDocument('Arrow'), nodes: [createNode({ id: 'a', type: 'service', x: 0, y: 0, text: 'Orders' })] });
  });

  it('is taken once there is a shape to draw it from, and says so when there is not', () => {
    takeArrow();
    expect(ui().arrow).toEqual({ from: null });
    expect(ui().toasts.at(-1)?.message).toContain('Drag from one shape to another');
    ui().setArrow(null);
    // Its own words go with it.
    expect(ui().toasts).toEqual([]);
    editor().setDocument({ ...createDocument('Empty'), nodes: [createNode({ type: 'group', x: 0, y: 0, width: 300, height: 200 })] });
    takeArrow();
    expect(ui().arrow).toBeNull();
    expect(ui().toasts.at(-1)?.message).toContain('Add a shape first');
  });

  it.each<[string, () => void]>([
    ['a shape is picked', () => ui().arm(PRESETS[0]!)],
    ['the Pencil is picked', () => ui().setPencil('pen')],
    ['Make room is picked', () => ui().setMakeRoom({ line: null })],
    ['a linked Junction is to be placed', () => ui().setJunctionPlacing({ sourceId: 'j' })],
    ['a recovery is to be drawn', () => ui().setRecoveryConnect({ parentEdgeId: 'e', sourceNodeId: 'a' })],
    // Its clicks take things down, and went to the tool instead.
    ['an outage walk starts', () => editor().startOutage()],
    ['a presentation starts', () => editor().setMode('present')],
    ['another diagram opens', () => editor().setDocument(createDocument('Another'))],
    ['the window shows the viewer', () => putDownAuthoring()],
  ])('is put down when %s', (_what, happens) => {
    takeArrow({ quietly: true });
    expect(ui().arrow).not.toBeNull();
    happens();
    expect(ui().arrow).toBeNull();
  });

  it('goes from the first shape clicked to the next, and says what is wanted meanwhile', () => {
    const landed = vi.fn();
    const at = { clientX: 5, clientY: 5 };
    takeArrow({ quietly: true });
    clickWithArrow(undefined, at, landed);
    expect(ui().toasts.map((toast) => toast.message)).toEqual(['An arrow goes from one shape to another. Start on a shape.']);
    clickWithArrow('a', at, landed);
    expect(ui().arrow).toEqual({ from: 'a' });
    expect(ui().toasts.map((toast) => toast.message)).toEqual(['Now click the shape it points to.']);
    // The same shape again is no arrow.
    clickWithArrow('a', at, landed);
    expect(landed).not.toHaveBeenCalled();
    // Bare canvas asks for a shape to point to, as an arrow dragged there does.
    clickWithArrow(undefined, at, landed);
    expect(landed).toHaveBeenCalledWith('a', at);
    expect(ui().arrow).toBeNull();
    expect(ui().toasts).toEqual([]);
  });

  it('puts down what was in hand when it is taken, a shape being carried included', () => {
    ui().arm(PRESETS[0]!);
    ui().setCarrying(1);
    ui().arm(null);
    expect(ui().carrying).toBeNull();
    ui().arm(PRESETS[0]!);
    ui().setCarrying(1);
    takeArrow({ quietly: true });
    expect(ui()).toMatchObject({ armed: null, carrying: null });
    // Carried by one finger as another presses Present: its release would have been waited for for ever.
    ui().arm(PRESETS[0]!);
    ui().setCarrying(1);
    editor().setMode('present');
    expect(ui()).toMatchObject({ armed: null, carrying: null });
  });
});
