import { beforeEach, describe, expect, it, vi } from 'vitest';

const preferences = new Map<string, string>();
vi.mock('../../src/lib/preferences', () => ({
  readPreference: (key: string) => preferences.get(key) ?? null,
  writePreference: (key: string, value: string) => void preferences.set(key, value),
  removePreference: (key: string) => void preferences.delete(key),
}));

import { inkOf } from '../../src/document/ink';
import { LIMITS } from '../../src/document/limits';
import { createDocument, createNode } from '../../src/document/factory';
import type { DraftInk } from '../../src/document/types';
import { buildStroke } from '../../src/ink/capture';
import { __resetClipboardSync, __resetInteraction, fileOf, useEditorStore } from '../../src/store/editorStore';
import { useUiStore } from '../../src/store/uiStore';

const store = useEditorStore;

function reset(nodes = [createNode({ id: 'n_api', type: 'service', x: 0, y: 0, text: 'API' }), createNode({ id: 'n_db', type: 'database', x: 400, y: 0, text: 'DB' })]) {
  __resetInteraction();
  preferences.clear();
  store.setState({
    document: { ...createDocument('Ink'), nodes },
    path: [],
    outer: null,
    liveViewport: null,
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    revision: 0,
  });
  useUiStore.setState({ inkSelection: [], pencil: null, readOnly: null });
}

type Point = { x: number; y: number };

/** A hand's line and loop, one sample every few units, as the pointer would hand them over. */
function line(from: Point, to: Point): Point[] {
  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 3));
  return Array.from({ length: steps + 1 }, (_, i) => ({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps + Math.sin(i / 5) * 1.5 }));
}

function ellipse(cx: number, cy: number, rx: number, ry: number): Point[] {
  return Array.from({ length: 81 }, (_, i) => ({ x: cx + Math.cos((i / 80) * Math.PI * 2) * rx, y: cy + Math.sin((i / 80) * Math.PI * 2) * ry }));
}

/** A stroke from drawn points, as the canvas would keep it. */
function strokeOf(points: { x: number; y: number }[]): DraftInk {
  return buildStroke(points.map((p) => ({ ...p, pressure: 0.5 })), { tool: 'pen', color: 'graphite', size: 3 }, { zoom: 1, pressure: false })!;
}

function draw(points: { x: number; y: number }[]): DraftInk {
  const stroke = strokeOf(points);
  expect(store.getState().drawInk(stroke)).toBe(true);
  return stroke;
}

const nodeIds = () => store.getState().document.nodes.map((n) => n.id);
const strokes = () => inkOf(store.getState().document).length;

describe('copying rooms with sketches near the file limit', () => {
  const ink: DraftInk = { id: 'k_room', tool: 'pen', color: 'graphite', size: 3, x: 0, y: 0, points: [0, 0] };
  const owner = {
    ...createNode({ type: 'service', x: 0, y: 0 }),
    inside: {
      nodes: [createNode({ type: 'component', x: 0, y: 0 })],
      edges: [],
      flows: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      ink: [ink],
    },
  };
  const fill = (count: number) => Array.from({ length: count }, (_, index) => ({ ...ink, id: `k_existing${index}` }));

  it('refuses a duplicate whose room will not fit', () => {
    reset([owner]);
    store.setState((state) => ({ document: { ...state.document, ink: fill(LIMITS.maxInkStrokes - 1) } }));
    store.getState().setSelection({ nodes: [owner.id], edges: [] });

    store.getState().duplicateSelection();

    expect(store.getState().document.nodes).toEqual([owner]);
    expect(store.getState().history.past).toHaveLength(0);
  });

  it('counts the room and selected strokes against the same allowance', () => {
    reset([]);
    const existing = fill(LIMITS.maxInkStrokes - 1);
    store.setState((state) => ({
      document: { ...state.document, ink: existing },
      clipboard: { nodes: [owner], edges: [], ink: [{ ...ink, id: 'k_clipboard' }] },
    }));

    store.getState().paste();

    const document = store.getState().document;
    expect(document.nodes[0]?.inside?.ink).toHaveLength(1);
    expect(document.ink).toEqual(existing);
  });

  it('pastes a mixed fragment into an empty room only when its shape fits', () => {
    const service = createNode({ id: 'n_api', type: 'service', x: 0, y: 0 });
    const component = createNode({ type: 'component', x: 0, y: 0 });
    reset([service, ...Array.from({ length: LIMITS.maxNodes - 1 }, (_, i) => ({ ...component, id: `n_${i}` }))]);
    store.setState({ clipboard: { nodes: [component], edges: [], ink: [ink] } });
    expect(store.getState().enterInside(service.id)).toBe(true);
    const before = store.getState();

    store.getState().paste();
    expect(store.getState().document).toBe(before.document);
    expect(store.getState().history).toBe(before.history);

    store.getState().exitTo(0);
    store.getState().setSelection({ nodes: ['n_0'], edges: [] });
    store.getState().deleteSelection();
    expect(store.getState().enterInside(service.id)).toBe(true);
    store.getState().paste();
    expect(fileOf(store.getState()).nodes[0]?.inside?.nodes).toHaveLength(1);
    expect(fileOf(store.getState()).nodes[0]?.inside?.ink).toHaveLength(1);
  });
});

describe('drawing and erasing', () => {
  beforeEach(() => reset());

  it('keeps each stroke as one undo step', () => {
    draw(line({ x: 0, y: 200 }, { x: 300, y: 200 }));
    draw(line({ x: 0, y: 260 }, { x: 300, y: 260 }));
    expect(strokes()).toBe(2);
    expect(store.getState().history.past.map((entry) => entry.label)).toEqual(['Sketch', 'Sketch']);
    store.getState().undo();
    expect(strokes()).toBe(1);
  });

  it('erases and moves strokes as single steps, and Delete erases chosen strokes', () => {
    const a = draw(line({ x: 0, y: 200 }, { x: 300, y: 200 }));
    const b = draw(line({ x: 0, y: 260 }, { x: 300, y: 260 }));
    store.getState().moveInk([a.id], 20, 10);
    expect(inkOf(store.getState().document)[0]).toMatchObject({ x: a.x + 20, y: a.y + 10 });
    store.getState().eraseInk([a.id]);
    expect(strokes()).toBe(1);
    useUiStore.getState().setInkSelection([b.id]);
    store.getState().deleteSelection();
    expect(strokes()).toBe(0);
    expect(useUiStore.getState().inkSelection).toEqual([]);
    expect(store.getState().history.past.at(-1)!.label).toBe('Erase stroke');
  });

  it('never touches the shapes a sketch is drawn over', () => {
    const before = store.getState().document.nodes;
    draw(ellipse(88, 34, 120, 60));
    expect(store.getState().document.nodes).toBe(before);
  });

  it('refuses a sketch in an empty room rather than keep one the room cannot hold', () => {
    store.setState({ path: ['n_api'], outer: store.getState().document, document: { ...store.getState().document, nodes: [], edges: [], flows: [] } });
    expect(store.getState().drawInk(strokeOf(line({ x: 0, y: 0 }, { x: 100, y: 0 })))).toBe(false);
  });

  it('choosing shapes puts chosen strokes down', () => {
    const a = draw(line({ x: 0, y: 200 }, { x: 300, y: 200 }));
    useUiStore.getState().setInkSelection([a.id]);
    store.getState().setSelection({ nodes: ['n_api'], edges: [] });
    expect(useUiStore.getState().inkSelection).toEqual([]);
  });

  /** A selection named by the edit itself, or put back by undo, skipped that rule: Delete then took the strokes too. */
  it('a shape added, or a selection undo puts back, puts chosen strokes down as well', () => {
    const a = draw(line({ x: 0, y: 200 }, { x: 300, y: 200 }));
    useUiStore.getState().setInkSelection([a.id]);
    const made = store.getState().addNode({ type: 'service', x: 0, y: 600 });
    expect(useUiStore.getState().inkSelection).toEqual([]);
    store.getState().deleteSelection();
    expect(nodeIds()).not.toContain(made.id);
    expect(strokes()).toBe(1);

    store.getState().setSelection({ nodes: ['n_api'], edges: [] });
    store.getState().nudgeSelection(10, 0);
    store.getState().setSelection({ nodes: [], edges: [] });
    useUiStore.getState().setInkSelection([a.id]);
    store.getState().undo();
    expect(store.getState().selection.nodes).toEqual(['n_api']);
    expect(useUiStore.getState().inkSelection).toEqual([]);
    store.getState().deleteSelection();
    expect(strokes()).toBe(1);
  });

  /** 1.22.1 hardening: every edit put chosen strokes down, so a nudge split a marquee of shapes and strokes and Delete left the strokes. */
  it('an edit that keeps the selection keeps the strokes chosen with it', () => {
    const a = draw(line({ x: 0, y: 200 }, { x: 300, y: 200 }));
    store.getState().setSelection({ nodes: ['n_api'], edges: [] });
    useUiStore.getState().setInkSelection([a.id]);
    store.getState().nudgeSelection(10, 0);
    expect(useUiStore.getState().inkSelection).toEqual([a.id]);
    store.getState().deleteSelection();
    expect(nodeIds()).not.toContain('n_api');
    expect(strokes()).toBe(0);
  });

  it('a stroke a collaborator erased is no longer chosen, and one they left still is', () => {
    const a = draw(line({ x: 0, y: 200 }, { x: 300, y: 200 }));
    const b = draw(line({ x: 0, y: 260 }, { x: 300, y: 260 }));
    useUiStore.getState().setInkSelection([a.id, b.id]);
    const file = fileOf(store.getState());
    expect(store.getState().applyRemote({ ...file, ink: inkOf(file).filter((stroke) => stroke.id !== a.id) })).toBe(true);
    expect(strokes()).toBe(1);
    expect(useUiStore.getState().inkSelection).toEqual([b.id]);
  });
});

describe('copying sketches', () => {
  beforeEach(() => reset());

  it('copies, pastes and duplicates chosen strokes under new ids, through the system clipboard format too', () => {
    const a = draw(line({ x: 0, y: 200 }, { x: 300, y: 200 }));
    useUiStore.getState().setInkSelection([a.id]);
    const text = store.getState().copySelection();
    expect(text).toContain('"ink"');
    store.getState().paste();
    expect(strokes()).toBe(2);
    const pasted = useUiStore.getState().inkSelection;
    expect(pasted).toHaveLength(1);
    expect(pasted[0]).not.toBe(a.id);
    store.getState().duplicateSelection();
    expect(strokes()).toBe(3);
    // From the text alone (another tab, another diagram): validated like a file.
    store.setState({ clipboard: null });
    __resetClipboardSync();
    expect(store.getState().applyExternalClipboardText(text!)).toBe(true);
    store.getState().paste();
    expect(strokes()).toBe(4);
  });

  it('cuts chosen strokes in one step', () => {
    const a = draw(line({ x: 0, y: 200 }, { x: 300, y: 200 }));
    useUiStore.getState().setInkSelection([a.id]);
    store.getState().cutSelection();
    expect(strokes()).toBe(0);
    store.getState().undo();
    expect(strokes()).toBe(1);
  });

  it('carries strokes chosen alongside shapes with them', () => {
    const a = draw(ellipse(88, 34, 130, 70));
    store.getState().setSelection({ nodes: ['n_api'], edges: [] });
    useUiStore.getState().setInkSelection([a.id]);
    store.getState().copySelection();
    store.getState().paste();
    expect(store.getState().document.nodes).toHaveLength(3);
    expect(strokes()).toBe(2);
  });

  it('duplicates a pasted shape and sketch together and selects only the copies', () => {
    const source = draw(ellipse(88, 34, 130, 70));
    store.getState().setSelection({ nodes: ['n_api'], edges: [] });
    useUiStore.getState().setInkSelection([source.id]);
    store.getState().copySelection();
    store.getState().paste();
    const before = store.getState().document;
    const pasted = inkOf(before).at(-1)!;
    const history = store.getState().history.past.length;

    store.getState().duplicateSelection();

    const duplicate = inkOf(store.getState().document).at(-1)!;
    expect(duplicate).toMatchObject({ x: pasted.x + 24, y: pasted.y + 24 });
    expect(duplicate.id).not.toBe(pasted.id);
    expect(useUiStore.getState().inkSelection).toEqual([duplicate.id]);
    expect(store.getState().history.past).toHaveLength(history + 1);
    store.getState().deleteSelection();
    expect(store.getState().document.nodes).toEqual(before.nodes);
    expect(inkOf(store.getState().document)).toEqual(inkOf(before));
  });

  it('leaves an existing sketch alone when a shape-only paste is deleted', () => {
    store.getState().setSelection({ nodes: ['n_api'], edges: [] });
    store.getState().copySelection();
    const source = draw(line({ x: 0, y: 200 }, { x: 300, y: 200 }));
    store.getState().setSelection({ nodes: [], edges: [] });
    useUiStore.getState().setInkSelection([source.id]);

    store.getState().paste();
    store.getState().deleteSelection();

    expect(nodeIds()).toEqual(['n_api', 'n_db']);
    expect(inkOf(store.getState().document)).toEqual([source]);
  });

  it('refuses to paste a sketch into an empty room and keeps it available for a populated room', () => {
    const source = draw(line({ x: 0, y: 200 }, { x: 300, y: 200 }));
    useUiStore.getState().setInkSelection([source.id]);
    store.getState().copySelection();
    expect(store.getState().enterInside('n_api')).toBe(true);
    const before = store.getState();

    store.getState().paste();

    expect(store.getState().document).toBe(before.document);
    expect(store.getState().history).toBe(before.history);
    expect(store.getState().pasteRepeat).toBe(before.pasteRepeat);
    expect(useUiStore.getState().inkSelection).toEqual([]);
    store.getState().addNode({ type: 'component', x: 0, y: 0 });
    store.getState().paste();
    store.getState().exitTo(0);
    expect(store.getState().enterInside('n_api')).toBe(true);
    expect(strokes()).toBe(1);
  });
});
