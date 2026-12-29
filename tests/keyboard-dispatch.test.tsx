import { ReactFlowProvider } from '@xyflow/react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '../src/document/factory';
import { messagesOf } from '../src/document/sequenceModel';
import { useKeyboard } from '../src/ui/Editor/EditorScreen';
import { useFlowPlayback } from '../src/presentation/useFlowPlayback';
import { shortcutFor } from '../src/commands/shortcutLookup';
import { MOD_SYMBOL } from '../src/lib/platform';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { sequenceActions, sequenceIn } from '../src/store/sequenceActions';
import { useUiStore } from '../src/store/uiStore';

/**
 * `shortcutLookup.ts`'s own catalog (exercised by `tests/shortcut-catalog.test.ts`) only proves
 * `registry.ts`'s hand-typed `Command.shortcut` strings agree with `ShortcutSheet.tsx` — neither
 * of those is ever checked against `EditorScreen.tsx`'s `useKeyboard`, the one place a key is
 * actually bound to an action (see its own header comment). This file closes that gap: it fires
 * real `keydown` events at the real dispatch switch (via `useKeyboard`, exported for exactly this)
 * and confirms both that the expected effect happens *and* that the combo used is the one the
 * palette/menu/sheet display for that command — so a changed binding here fails loudly instead of
 * silently drifting from what the UI tells the user to press.
 */

function reset() {
  __resetInteraction();
  useEditorStore.setState({
    document: createDocument('Keyboard dispatch'),
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    clipboard: null,
    revision: 0,
    mode: 'edit',
    flowPlayback: { active: false, flowId: null, step: 0 },
    focus: { active: false, nodeIds: [], edgeIds: [] },
    selectedFlowId: null,
  });
  useUiStore.setState({
    armed: null,
    exportOpen: false,
    quickConnect: null,
    contextMenu: null,
    interactionActive: false,
    commandPaletteOpen: false,
    openPointsPanelOpen: false,
    openPointPopover: null,
  });
}

function mount(onPresent: () => void = () => {}) {
  return renderHook(
    () => {
      const playback = useFlowPlayback();
      useKeyboard({ createAtPointer: () => null, onPresent, playback });
      return playback;
    },
    { wrapper: ({ children }) => <ReactFlowProvider>{children}</ReactFlowProvider> },
  );
}

/** `EditorScreen`'s guards read `document.activeElement`/`document.querySelector` — dispatching on
 *  `window` with no dialog in the test's (empty) DOM matches how these chords actually fire once
 *  focus is anywhere on the app shell, not inside a text field or an open dialog. */
const press = (key: string, init: KeyboardEventInit = {}) => {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...init }));
  });
};

function addNode(type: 'service' = 'service') {
  return useEditorStore.getState().addNode({ type, x: 0, y: 0, text: 'A' });
}

describe('keyboard dispatch — matches the shortcuts the UI displays', () => {
  beforeEach(reset);

  it('undo/redo (⌘Z / ⌘⇧Z) actually undo and redo, and match their displayed shortcuts', () => {
    mount();
    expect(shortcutFor('undo')).toBe(`${MOD_SYMBOL} Z`);
    expect(shortcutFor('redo')).toBe(`${MOD_SYMBOL} Shift Z`);

    addNode();
    expect(useEditorStore.getState().document.nodes).toHaveLength(1);

    press('z', { metaKey: true });
    expect(useEditorStore.getState().document.nodes).toHaveLength(0);

    press('z', { metaKey: true, shiftKey: true });
    expect(useEditorStore.getState().document.nodes).toHaveLength(1);
  });

  // Was: AltGr and E, which types € on a German keyboard, was read as Ctrl and E and opened Export.
  it('leaves a letter pressed with AltGr, or with ⌘ and ⌥, alone', () => {
    mount();
    addNode();
    press('€', { ctrlKey: true, altKey: true, code: 'KeyE' });
    expect(useUiStore.getState().exportOpen).toBe(false);
    press('≈', { metaKey: true, altKey: true, code: 'KeyX' });
    expect(useEditorStore.getState().document.nodes).toHaveLength(1);
  });

  // Was: they blew the whole page up around the name being typed, and a field keeps its keys to
  // itself, so nothing listening further up ever heard them.
  it('zooms the canvas, not the page, with ⌘+ while typing on it, and leaves every other field alone', () => {
    mount();
    const canvas = document.body.appendChild(document.createElement('div'));
    canvas.className = 'dc-canvas';
    const [name, elsewhere] = [canvas.appendChild(document.createElement('textarea')), document.body.appendChild(document.createElement('input'))];
    const heard = vi.fn();
    for (const field of [name, elsewhere]) field.addEventListener('keydown', (event) => { heard(); event.stopPropagation(); });
    try {
      const typed = (field: HTMLElement, key: string, init: KeyboardEventInit = { metaKey: true }) => {
        const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...init });
        act(() => void field.dispatchEvent(event));
        return event.defaultPrevented;
      };
      expect(['=', '+', '-', '0'].map((key) => typed(name, key))).toEqual([true, true, true, true]);
      expect(heard).not.toHaveBeenCalled();
      // A plus that is only a plus is typed, and a field that is no part of the canvas zooms the page.
      expect(typed(name, '+', { shiftKey: true })).toBe(false);
      expect(typed(elsewhere, '=')).toBe(false);
      expect(heard).toHaveBeenCalledTimes(2);
    } finally {
      canvas.remove();
      elsewhere.remove();
    }
  });

  // Was: the browser's, while a name was being typed. ⌘D asked to bookmark the page, ⌘G searched it.
  it('duplicates and groups from a name being typed, once that name is kept', () => {
    mount();
    const node = addNode();
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
    const canvas = document.body.appendChild(document.createElement('div'));
    canvas.className = 'dc-canvas';
    const name = canvas.appendChild(document.createElement('textarea'));
    name.addEventListener('blur', () => useEditorStore.getState().updateNodeText(node.id, 'Orders'));
    const typed = (init: KeyboardEventInit) => {
      name.focus();
      const event = new KeyboardEvent('keydown', { cancelable: true, bubbles: true, metaKey: MOD_SYMBOL === '⌘', ctrlKey: MOD_SYMBOL !== '⌘', ...init });
      act(() => void name.dispatchEvent(event));
      return event.defaultPrevented;
    };
    const nodes = () => useEditorStore.getState().document.nodes;
    try {
      expect(typed({ key: 'd' })).toBe(true);
      expect(nodes().map((entry) => entry.text)).toEqual(['Orders', 'Orders']);
      expect(typed({ key: 'g' })).toBe(true);
      const boundary = nodes().find((entry) => entry.type === 'group')!;
      // Its own name is next to be typed, as after making any other shape.
      expect(useUiStore.getState().editRequestId).toBe(boundary.id);
      expect(typed({ key: 'G', shiftKey: true })).toBe(true);
      expect(nodes().some((entry) => entry.type === 'group')).toBe(false);
      // A letter is still a letter.
      expect(typed({ key: 'd', metaKey: false, ctrlKey: false })).toBe(false);
    } finally {
      canvas.remove();
      useUiStore.setState({ editRequestId: null });
    }
  });

  it('duplicates the message whose words are being typed, not the sequence it is in', () => {
    mount();
    const { id } = useEditorStore.getState().addNode({ type: 'sequence', x: 0, y: 0 });
    useEditorStore.getState().setSelection({ nodes: [id], edges: [] });
    const [client, api] = ['Client', 'API'].map((called) => sequenceActions.addParticipant(id, { name: called, type: 'service' }));
    const message = sequenceActions.addMessage(id, { from: client!, to: api! }, { operandId: null, index: 0 })!;
    const canvas = document.body.appendChild(document.createElement('div'));
    canvas.className = 'dc-canvas';
    const words = canvas.appendChild(document.createElement('textarea'));
    words.addEventListener('blur', () => { sequenceActions.setLabel(id, message, 'GET /cart'); sequenceActions.edit(id, null); });
    words.focus();
    try {
      act(() => void words.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', code: 'KeyD', cancelable: true, bubbles: true, metaKey: MOD_SYMBOL === '⌘', ctrlKey: MOD_SYMBOL !== '⌘' })));
      expect(useEditorStore.getState().document.nodes).toHaveLength(1);
      expect(messagesOf(sequenceIn(id)!).map((entry) => entry.label)).toEqual(['GET /cart', 'GET /cart']);
    } finally {
      canvas.remove();
      useUiStore.setState({ sequenceFocus: null, sequenceEdit: null });
    }
  });

  it('duplicate (⌘D) adds a copy of the selection, matching its displayed shortcut', () => {
    mount();
    expect(shortcutFor('duplicate')).toBe(`${MOD_SYMBOL} D`);
    const node = addNode();
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });

    press('d', { metaKey: true });
    expect(useEditorStore.getState().document.nodes).toHaveLength(2);
  });

  it('delete (Backspace) removes the selection, matching its displayed shortcut', () => {
    mount();
    expect(shortcutFor('delete')).toBe('Backspace');
    const node = addNode();
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });

    press('Backspace');
    expect(useEditorStore.getState().document.nodes).toHaveLength(0);
  });

  it('select-all (⌘A) selects every node, matching its displayed shortcut', () => {
    mount();
    expect(shortcutFor('select-all')).toBe(`${MOD_SYMBOL} A`);
    addNode();
    addNode();

    press('a', { metaKey: true });
    expect(useEditorStore.getState().selection.nodes).toHaveLength(2);
  });

  it('group/ungroup (⌘G / ⌘⇧G) wrap and unwrap a boundary, matching their displayed shortcuts', () => {
    mount();
    expect(shortcutFor('group')).toBe(`${MOD_SYMBOL} G`);
    expect(shortcutFor('ungroup')).toBe(`${MOD_SYMBOL} Shift G`);
    const a = addNode();
    const b = addNode();
    useEditorStore.getState().setSelection({ nodes: [a.id, b.id], edges: [] });

    press('g', { metaKey: true });
    const grouped = useEditorStore.getState().document.nodes;
    expect(grouped.some((n) => n.type === 'group')).toBe(true);
    expect(useEditorStore.getState().selection.nodes).toHaveLength(1);

    press('g', { metaKey: true, shiftKey: true });
    expect(useEditorStore.getState().document.nodes.some((n) => n.type === 'group')).toBe(false);
  });

  it('present toggle (⌘Enter) starts presenting through the same path as the Present button, and exits again', () => {
    // Starting must go through `onPresent` (start the flow, frame it), not merely flip the mode —
    // the palette row that shows this chord and the toolbar button both do the full thing.
    const onPresent = vi.fn(() => useEditorStore.getState().setMode('present'));
    mount(onPresent);
    expect(shortcutFor('present')).toBe(`${MOD_SYMBOL} Enter`);
    expect(useEditorStore.getState().mode).toBe('edit');

    press('Enter', { metaKey: true });
    expect(onPresent).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().mode).toBe('present');

    press('Enter', { metaKey: true });
    expect(onPresent).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().mode).toBe('edit');
  });

  it('Enter edits the selected shape, a Boundary included, matching its displayed shortcut', () => {
    mount();
    expect(shortcutFor('edit-text')).toBe('Enter');
    const a = addNode();
    const b = useEditorStore.getState().addNode({ type: 'service', x: 200, y: 0, text: 'B' });
    useEditorStore.getState().setSelection({ nodes: [a.id, b.id], edges: [] });
    useEditorStore.getState().groupSelection();
    const boundary = useEditorStore.getState().document.nodes.find((n) => n.type === 'group')!;
    expect(useEditorStore.getState().selection.nodes).toEqual([boundary.id]);

    useUiStore.getState().requestEdit(null);
    press('Enter');
    expect(useUiStore.getState().editRequestId).toBe(boundary.id);
  });

  it('export (⌘⇧E) opens the export dialog, matching its displayed shortcut', () => {
    mount();
    expect(shortcutFor('export')).toBe(`${MOD_SYMBOL} Shift E`);
    expect(useUiStore.getState().exportOpen).toBe(false);

    press('e', { metaKey: true, shiftKey: true });
    expect(useUiStore.getState().exportOpen).toBe(true);
  });

  it('⌘K opens the command palette', () => {
    mount();
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);

    press('k', { metaKey: true });
    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
  });

  it('fit view (Shift+1) and zoom in/out/reset (⌘=/⌘-/⌘0) are handled, matching their displayed shortcuts', () => {
    mount();
    expect(shortcutFor('fit')).toBe('Shift 1');
    expect(shortcutFor('zoom-in')).toBe(`${MOD_SYMBOL} +`);
    expect(shortcutFor('zoom-out')).toBe(`${MOD_SYMBOL} −`);
    expect(shortcutFor('zoom-reset')).toBe(`${MOD_SYMBOL} 0`);

    // No mounted `.react-flow` pane in this hook-only fixture to assert a viewport change against —
    // `event.defaultPrevented` is this suite's proof the switch actually matched the key, the same
    // signal `tests/host-document.test.tsx` uses for its own dispatch-only chords.
    // Matched by the physical key (`event.code`), not the character `event.key` produces — see the
    // matching comment in `EditorScreen.tsx` above its own `Digit1`/`Slash` checks.
    const fit = new KeyboardEvent('keydown', { key: '1', code: 'Digit1', shiftKey: true, cancelable: true, bubbles: true });
    act(() => void window.dispatchEvent(fit));
    expect(fit.defaultPrevented).toBe(true);

    const zoomIn = new KeyboardEvent('keydown', { key: '=', metaKey: true, cancelable: true, bubbles: true });
    act(() => void window.dispatchEvent(zoomIn));
    expect(zoomIn.defaultPrevented).toBe(true);

    const zoomOut = new KeyboardEvent('keydown', { key: '-', metaKey: true, cancelable: true, bubbles: true });
    act(() => void window.dispatchEvent(zoomOut));
    expect(zoomOut.defaultPrevented).toBe(true);

    const zoomReset = new KeyboardEvent('keydown', { key: '0', metaKey: true, cancelable: true, bubbles: true });
    act(() => void window.dispatchEvent(zoomReset));
    expect(zoomReset.defaultPrevented).toBe(true);
  });
});

describe('keys on a keyboard that is not a US one', () => {
  beforeEach(reset);
  const nodes = () => useEditorStore.getState().document.nodes;
  const selectNew = (type: 'service' | 'queue' = 'service') => {
    const { id } = useEditorStore.getState().addNode({ type, x: 0, y: 0, text: 'Orders' });
    act(() => useEditorStore.getState().setSelection({ nodes: [id], edges: [] }));
  };

  it('reads a chord by where the key is when the layout types another script', () => {
    mount();
    selectNew();
    press('я', { ctrlKey: true, code: 'KeyZ' });
    expect(nodes()).toEqual([]);
    press('Я', { ctrlKey: true, shiftKey: true, code: 'KeyZ' });
    expect(nodes()).toHaveLength(1);
  });

  it('turns a shape into what the letter says, not what a US keyboard has there', () => {
    mount();
    selectNew();
    // ⇧Q on a French keyboard is pressed where a US one has A, which is Actor.
    press('Q', { shiftKey: true, code: 'KeyA' });
    expect(nodes()[0]!.type).toBe('queue');
  });

  it('opens the shortcuts wherever “?” is typed', () => {
    mount();
    for (const code of ['Slash', 'Minus', 'KeyM']) {
      useUiStore.setState({ shortcutsOpen: false });
      press('?', { shiftKey: true, code });
      expect(useUiStore.getState().shortcutsOpen, code).toBe(true);
    }
  });
});

describe('letters typed over a selected shape', () => {
  beforeEach(() => {
    reset();
    useUiStore.setState({ toasts: [] });
  });
  afterEach(() => useUiStore.setState({ pencil: null }));

  it('says what ⇧ and a letter turned it into, and takes it back', () => {
    mount();
    const { id } = useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'Orders' });
    act(() => useEditorStore.getState().setSelection({ nodes: [id], edges: [] }));
    press('A', { shiftKey: true, code: 'KeyA' });
    const [notice] = useUiStore.getState().toasts;
    expect(notice!.message).toBe('Turned “Orders” into an Actor.');
    act(() => notice!.action!.run());
    expect(useEditorStore.getState().document.nodes[0]!.type).toBe('service');
  });

  it('picks up the eraser only where there is something to erase', () => {
    mount();
    press('e');
    expect(useUiStore.getState().pencil).toBeNull();
    press('h');
    press('e');
    expect(useUiStore.getState().pencil).toBe('eraser');
    act(() => {
      useUiStore.getState().setPencil(null);
      const { document } = useEditorStore.getState();
      useEditorStore.setState({ document: { ...document, ink: [{ id: 'i', points: [0, 0, 10, 10], width: 2 }] as never } });
    });
    press('e');
    expect(useUiStore.getState().pencil).toBe('eraser');
  });
});

describe('raising an open point', () => {
  beforeEach(reset);

  it('opens the popover about the selection on its own key, matching the shortcut the UI displays', () => {
    mount();
    const node = addNode();
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
    expect(shortcutFor('open-point-add')).toBe('I');

    press('i');
    expect(useUiStore.getState().openPointPopover).toMatchObject({ creating: true, targets: [{ kind: 'node', id: node.id }] });
  });

  it('does nothing with nothing selected, and stands down for Shift and Alt', () => {
    mount();
    press('i');
    expect(useUiStore.getState().openPointPopover).toBeNull();

    const node = addNode();
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
    press('i', { shiftKey: true });
    press('i', { altKey: true });
    expect(useUiStore.getState().openPointPopover).toBeNull();
  });
});

describe('presenting owns the keyboard', () => {
  beforeEach(reset);

  it('swallows every bare key but Escape while presenting', () => {
    mount();
    useEditorStore.setState({ mode: 'present' });

    const node = addNode();
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
    const before = useEditorStore.getState().document.nodes.length;
    for (const key of ['s', 'n', 'c', 'b', 'q', 'a', 'd', 'f', 't', 'j', 'm', 'i']) press(key);
    expect(useEditorStore.getState().document.nodes).toHaveLength(before);
    expect(useUiStore.getState().flowPanelOpen).toBe(false);

    press('Backspace');
    expect(useEditorStore.getState().document.nodes).toHaveLength(before);
  });

  it('takes ⌘+, ⌘− and ⌘0 while presenting as the presenter\'s own camera, as a pan is', () => {
    // A zoom the keyboard asks for moves the camera without a pointer event, so the canvas never
    // hears of it; without this, the next step or a resize snapped the camera back to the step.
    mount();
    for (const key of ['=', '+', '-', '0']) {
      useUiStore.getState().resetPresentation();
      useEditorStore.setState({ mode: 'present' });
      expect(useUiStore.getState().presentation.framing).toBe('guided');
      press(key, { metaKey: true });
      expect(useUiStore.getState().presentation.framing, key).toBe('manual');
    }
    // Editing, the same chords zoom and leave a presentation's framing as it was.
    useUiStore.getState().resetPresentation();
    useEditorStore.setState({ mode: 'edit' });
    press('=', { metaKey: true });
    expect(useUiStore.getState().presentation.framing).toBe('guided');
  });

  it('leaves Escape alone while presenting, where the Open points panel is hidden rather than closed', () => {
    mount();
    useUiStore.getState().setOpenPointsPanelOpen(true);
    useEditorStore.setState({ mode: 'present' });

    press('Escape');
    // The press belonged to the presentation, not to a panel nobody can see.
    expect(useEditorStore.getState().mode).toBe('edit');
    expect(useUiStore.getState().openPointsPanelOpen).toBe(true);
  });

  it('Escape closes the Open points panel before it reaches anything on the canvas', () => {
    mount();
    const node = addNode();
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
    useUiStore.getState().setOpenPointsPanelOpen(true);

    press('Escape');
    expect(useUiStore.getState().openPointsPanelOpen).toBe(false);
    // The selection is what Escape would have meant next, and it is still here.
    expect(useEditorStore.getState().selection.nodes).toEqual([node.id]);
  });
});

describe('keyboard dispatch — arrow-key nudges', () => {
  beforeEach(reset);

  /** Animation frames run by hand, so a test decides how many presses land in one. */
  function holdFrames() {
    const queue: Array<() => void> = [];
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => queue.push(callback));
    vi.stubGlobal('cancelAnimationFrame', () => queue.splice(0, queue.length));
    return () => {
      for (const callback of queue.splice(0, queue.length)) callback();
    };
  }

  const positionOf = (id: string) => useEditorStore.getState().document.nodes.find((node) => node.id === id)!.x;

  it('applies the presses of one frame as one nudge by their sum, and one undo step', () => {
    const runFrame = holdFrames();
    try {
      mount();
      const node = addNode();
      useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
      const before = useEditorStore.getState().history.past.length;

      for (let held = 0; held < 30; held += 1) press('ArrowRight', { repeat: held > 0 });
      press('ArrowRight', { shiftKey: true });
      // Nothing has been applied (and no plan made) while the frame has not come.
      expect(positionOf(node.id)).toBe(0);

      act(() => runFrame());
      expect(positionOf(node.id)).toBe(40);
      expect(useEditorStore.getState().history.past).toHaveLength(before + 1);

      press('z', { metaKey: true });
      expect(positionOf(node.id)).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('asks the store for one nudge for a frame, not one per press', () => {
    const runFrame = holdFrames();
    const nudge = vi.fn();
    const original = useEditorStore.getState().nudgeSelection;
    try {
      mount();
      const node = addNode();
      useEditorStore.setState({ selection: { nodes: [node.id], edges: [] }, nudgeSelection: nudge });
      for (let held = 0; held < 12; held += 1) press('ArrowDown');
      act(() => runFrame());
      expect(nudge).toHaveBeenCalledTimes(1);
      expect(nudge).toHaveBeenCalledWith(0, 12, [node.id]);
    } finally {
      useEditorStore.setState({ nudgeSelection: original });
      vi.unstubAllGlobals();
    }
  });

  it('applies a pending nudge before any other key does its work, so an undo sees it', () => {
    const runFrame = holdFrames();
    try {
      mount();
      const node = addNode();
      useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
      press('ArrowRight');
      press('ArrowRight');
      expect(positionOf(node.id)).toBe(0);
      // ⌘Z is not an arrow: the two presses are applied first, and it takes back that one step.
      press('z', { metaKey: true });
      expect(positionOf(node.id)).toBe(0);
      expect(useEditorStore.getState().history.future.at(-1)?.label).toBe('Nudge');
      act(() => runFrame());
      expect(positionOf(node.id)).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('moves the shapes the keys were pressed on, even if the selection has changed by the frame', () => {
    const runFrame = holdFrames();
    try {
      mount();
      const first = addNode();
      const second = addNode();
      useEditorStore.getState().setSelection({ nodes: [first.id], edges: [] });
      press('ArrowRight', { shiftKey: true });
      useEditorStore.getState().setSelection({ nodes: [second.id], edges: [] });
      act(() => runFrame());
      expect(positionOf(first.id)).toBe(10);
      expect(positionOf(second.id)).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('applies a pending nudge when the editor goes away, rather than losing the press', () => {
    const runFrame = holdFrames();
    try {
      const view = mount();
      const node = addNode();
      useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
      press('ArrowLeft');
      view.unmount();
      expect(positionOf(node.id)).toBe(-1);
      act(() => runFrame());
      expect(positionOf(node.id)).toBe(-1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
