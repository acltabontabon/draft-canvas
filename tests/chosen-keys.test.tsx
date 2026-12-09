import { ReactFlowProvider } from '@xyflow/react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '../src/document/factory';
import { ALT_SYMBOL, MOD_SYMBOL } from '../src/lib/platform';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { stubContext, stubPlayback } from './commandStubs';

/**
 * Keys a person gives to commands themselves (`commands/chords.ts`, `commands/keymap.ts`), from the
 * spelling of a chord to the key actually running its command in the editor, and the two places a
 * key is recorded: a row of ⌘K and the shortcuts sheet.
 */

// The same in-memory stand-in for `lib/preferences.ts` the palette's own test uses, 64-character cap
// included: the keymap's slots are what gets exercised.
const prefs = new Map<string, string>();
vi.mock('../src/lib/preferences', () => ({
  readPreference: (key: string) => prefs.get(key) ?? null,
  writePreference: (key: string, value: string) => {
    if (value.length > 64) return;
    prefs.set(key, value);
  },
  removePreference: (key: string) => void prefs.delete(key),
}));

const { chordOf, chordOfShortcut, reservedReason, shortcutOfChord } = await import('../src/commands/chords');
const keymap = await import('../src/commands/keymap');
const { shortcutCatalog } = await import('../src/commands/shortcutLookup');
const { runCommandById } = await import('../src/commands/run');
const { useKeyboard } = await import('../src/ui/Editor/EditorScreen');
const { useFlowPlayback } = await import('../src/presentation/useFlowPlayback');
const { CommandPalette } = await import('../src/ui/Editor/CommandPalette');
const { ShortcutSheet } = await import('../src/ui/Editor/ShortcutSheet');

function reset() {
  __resetInteraction();
  prefs.clear();
  keymap.forgetKeymapForTests();
  useEditorStore.setState({
    document: createDocument('Chosen keys'),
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
    shortcutsOpen: false,
  });
}

const event = (key: string, init: Partial<KeyboardEventInit> = {}) =>
  ({ key, code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...init }) as KeyboardEvent;

describe('chords', () => {
  it('reads a key press as modifiers in one order, then the key', () => {
    expect(chordOf(event('e', { metaKey: true, shiftKey: true }))).toBe('mod+shift+e');
    expect(chordOf(event('j', { ctrlKey: true }))).toBe('mod+j');
    expect(chordOf(event('s'))).toBe('s');
    expect(chordOf(event('S', { shiftKey: true }))).toBe('shift+s');
    expect(chordOf(event('F6'))).toBe('f6');
  });

  it('falls back to the physical key when a modifier types another character', () => {
    // ⌥O is "ø" on a Mac, ⇧1 is "!".
    expect(chordOf(event('ø', { altKey: true, code: 'KeyO' }))).toBe('alt+o');
    expect(chordOf(event('!', { shiftKey: true, code: 'Digit1' }))).toBe('shift+1');
    expect(chordOf(event('?', { shiftKey: true, code: 'Slash' }))).toBe('shift+/');
    // ⌥E starts an accent on a Mac: a dead key, and still the E key.
    expect(chordOf(event('Dead', { altKey: true, code: 'KeyE' }))).toBe('alt+e');
  });

  it('is nothing while only modifiers are down', () => {
    expect(chordOf(event('Meta', { metaKey: true }))).toBeNull();
    expect(chordOf(event('Shift', { shiftKey: true }))).toBeNull();
  });

  it('reads every built-in shortcut the registry writes, and writes it back the same', () => {
    for (const [id, { shortcut }] of shortcutCatalog()) {
      const chord = chordOfShortcut(shortcut);
      expect(chord, `${id}: ${shortcut}`).not.toBeNull();
      // Two are written as the character people look for rather than the key that types it.
      if (shortcut !== '?' && shortcut !== `${MOD_SYMBOL} +`) expect(shortcutOfChord(chord!), id).toBe(shortcut);
    }
    expect(chordOfShortcut('?')).toBe('shift+/');
    expect(chordOfShortcut(`${MOD_SYMBOL} +`)).toBe('mod+=');
  });

  it('keeps the keys whose meaning is not a command\'s to give away', () => {
    for (const chord of ['enter', 'escape', 'tab', 'space', 'left', 'shift+down', 'backspace', 'alt+backspace', 'mod+enter']) {
      expect(reservedReason(chord), chord).not.toBeNull();
    }
    for (const chord of ['mod+k', 'mod+c', 'mod+v', 'mod+z', 'mod+shift+z', 'mod+a', 'mod+w', 'mod+s', 'mod+shift+n', 'mod+3', 'mod+0']) {
      expect(reservedReason(chord), chord).not.toBeNull();
    }
    for (const chord of ['g', 'shift+g', 'alt+g', '[', ']', 'shift+/', 'f2', 'shift+f10', 'f5']) {
      expect(reservedReason(chord), chord).not.toBeNull();
    }
  });

  it('leaves everything else to the person, bare letters included', () => {
    for (const chord of ['mod+j', 'alt+d', 'x', 'shift+x', 'mod+shift+k', 'mod+alt+f', 'mod+d', 'mod+g', 'f6', 'mod+e', ',']) {
      expect(reservedReason(chord), chord).toBeNull();
    }
  });
});

describe('keymap', () => {
  beforeEach(reset);

  it('gives a command a key, shows it, and keeps it on the device', () => {
    expect(keymap.assignKey('tidy', 'mod+j')).toEqual({ ok: true });
    expect(keymap.chosenKeyFor('tidy')).toBe('mod+j');
    expect(keymap.commandForChord('mod+j')).toBe('tidy');
    expect(keymap.shownShortcut('tidy', undefined)).toBe(`${MOD_SYMBOL} J`);
    expect(prefs.get('shortcut.0')).toBe('mod+j tidy');

    // A fresh start reads the same keys back.
    keymap.forgetKeymapForTests();
    expect(keymap.chosenKeys()).toEqual([{ id: 'tidy', chord: 'mod+j' }]);
  });

  it('changes nothing about any shortcut until a key is chosen', () => {
    expect(keymap.hasChosenKeys()).toBe(false);
    expect(keymap.shownShortcut('duplicate', `${MOD_SYMBOL} D`)).toBe(`${MOD_SYMBOL} D`);
    expect(keymap.keysFor('duplicate')).toBe(`${MOD_SYMBOL} D`);
    expect(keymap.isReleased('mod+d')).toBe(false);
    expect(keymap.builtInKeyStands('find-replace')).toBe(true);
  });

  it('moves a command: its built-in key is released, and is free for another', () => {
    keymap.assignKey('duplicate', 'alt+d');
    expect(keymap.keysFor('duplicate')).toBe(`${ALT_SYMBOL} D`);
    expect(keymap.isReleased('mod+d')).toBe(true);
    expect(keymap.builtInKeyStands('duplicate')).toBe(false);
    // Nobody has ⌘D now, so giving it away asks nothing.
    expect(keymap.ownerOf('mod+d', 'tidy')).toBeNull();
  });

  it('takes a built-in key: the command that had it is left without one', () => {
    expect(keymap.ownerOf('mod+d', 'tidy')).toEqual({ id: 'duplicate', title: 'Duplicate' });
    keymap.assignKey('tidy', 'mod+d');
    expect(keymap.commandForChord('mod+d')).toBe('tidy');
    expect(keymap.shownShortcut('duplicate', `${MOD_SYMBOL} D`)).toBeUndefined();
    expect(keymap.builtInKeyStands('duplicate')).toBe(false);
    // Taken, not released: the key runs Tidy up rather than doing nothing.
    expect(keymap.isReleased('mod+d')).toBe(false);
  });

  it('takes a chosen key: the command that had it goes back to its built-in one', () => {
    keymap.assignKey('duplicate', 'mod+j');
    expect(keymap.ownerOf('mod+j', 'tidy')).toEqual({ id: 'duplicate', title: 'Duplicate' });
    keymap.assignKey('tidy', 'mod+j');
    expect(keymap.chosenKeyFor('duplicate')).toBeUndefined();
    expect(keymap.keysFor('duplicate')).toBe(`${MOD_SYMBOL} D`);
    expect(keymap.isReleased('mod+d')).toBe(false);
  });

  it('puts a command back by reset, or by choosing its built-in key again', () => {
    keymap.assignKey('duplicate', 'alt+d');
    keymap.resetKey('duplicate');
    expect(keymap.keysFor('duplicate')).toBe(`${MOD_SYMBOL} D`);
    expect(prefs.size).toBe(0);

    keymap.assignKey('duplicate', 'alt+d');
    keymap.assignKey('duplicate', 'mod+d');
    expect(keymap.chosenKeys()).toEqual([]);
  });

  it('refuses a reserved key, and says why', () => {
    const result = keymap.assignKey('tidy', 'mod+w');
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toContain('kept by the browser or the system');
    expect(keymap.chosenKeys()).toEqual([]);
  });

  it('never releases a reserved built-in key: the chosen key is beside it', () => {
    // Enter edits the selected shape, and must go on confirming everywhere.
    keymap.assignKey('edit-text', 'mod+j');
    expect(keymap.isReleased('enter')).toBe(false);
    keymap.assignKey('undo', 'alt+z');
    expect(keymap.isReleased('mod+z')).toBe(false);
  });

  it('moves both keys of a command that answers to two', () => {
    keymap.assignKey('export', 'alt+e');
    expect(keymap.isReleased('mod+shift+e')).toBe(true);
    expect(keymap.isReleased('mod+e')).toBe(true);
  });

  it('ignores a stored key that may no longer be given', () => {
    prefs.set('shortcut.0', 'mod+w tidy');
    prefs.set('shortcut.1', 'mod+j arrange');
    expect(keymap.chosenKeys()).toEqual([{ id: 'arrange', chord: 'mod+j' }]);
  });

  it('gives keys to commands, never to places, pickers or one diagram\'s own elements', () => {
    expect(keymap.canHaveKey({ id: 'tidy', group: 'view' })).toBe(true);
    expect(keymap.canHaveKey({ id: 'add-service', group: 'create' })).toBe(true);
    expect(keymap.canHaveKey({ id: 'jump-node:n1', group: 'jump' })).toBe(false);
    expect(keymap.canHaveKey({ id: 'present-flow:f1', group: 'flow' })).toBe(false);
    expect(keymap.canHaveKey({ id: 'flow-trace-f1', group: 'flow' })).toBe(false);
    expect(keymap.canHaveKey({ id: 'starter-microservices', group: 'starter' })).toBe(false);
    // A picker's option has no group.
    expect(keymap.canHaveKey({ id: 'edge-semantic:sync' })).toBe(false);
  });
});

describe('a chosen key in the editor', () => {
  beforeEach(reset);

  function mount(run: (id: string) => void) {
    return renderHook(
      () => {
        const playback = useFlowPlayback();
        useKeyboard({ createAtPointer: () => null, onPresent: () => {}, playback, runChosenKey: { current: run } });
      },
      { wrapper: ({ children }) => <ReactFlowProvider>{children}</ReactFlowProvider> },
    );
  }
  const press = (key: string, init: KeyboardEventInit = {}) => {
    const pressed = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...init });
    act(() => {
      window.dispatchEvent(pressed);
    });
    return pressed;
  };
  const selectOne = () => {
    const node = useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'A' });
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
  };

  it('runs its command, once, and keeps the browser out of it', () => {
    keymap.assignKey('tidy', 'mod+j');
    const run = vi.fn();
    mount(run);
    const pressed = press('j', { metaKey: true });
    expect(run).toHaveBeenCalledExactlyOnceWith('tidy');
    expect(pressed.defaultPrevented).toBe(true);
    // Held down, the key repeats; the command does not.
    press('j', { metaKey: true, repeat: true });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('a built-in key whose command was moved does nothing at all', () => {
    keymap.assignKey('duplicate', 'alt+d');
    mount(vi.fn());
    selectOne();
    const pressed = press('d', { metaKey: true });
    expect(useEditorStore.getState().document.nodes).toHaveLength(1);
    // Not left to the browser either, where ⌘D bookmarks the page.
    expect(pressed.defaultPrevented).toBe(true);
  });

  it('a built-in key given to another command runs that one instead', () => {
    keymap.assignKey('tidy', 'mod+d');
    const run = vi.fn();
    mount(run);
    selectOne();
    press('d', { metaKey: true });
    expect(run).toHaveBeenCalledExactlyOnceWith('tidy');
    expect(useEditorStore.getState().document.nodes).toHaveLength(1);
  });

  it('a bare letter can be chosen too, and takes the shape it used to make', () => {
    keymap.assignKey('tidy', 's');
    const run = vi.fn();
    const createAtPointer = vi.fn(() => null);
    renderHook(
      () => {
        const playback = useFlowPlayback();
        useKeyboard({ createAtPointer, onPresent: () => {}, playback, runChosenKey: { current: run } });
      },
      { wrapper: ({ children }) => <ReactFlowProvider>{children}</ReactFlowProvider> },
    );
    press('s');
    expect(run).toHaveBeenCalledExactlyOnceWith('tidy');
    expect(createAtPointer).not.toHaveBeenCalled();
  });

  it('stands down while presenting, where the walkthrough owns the keyboard', () => {
    keymap.assignKey('tidy', 'mod+j');
    const run = vi.fn();
    mount(run);
    act(() => useEditorStore.setState({ mode: 'present' }));
    press('j', { metaKey: true });
    expect(run).not.toHaveBeenCalled();
  });

  it('stands down behind the palette and a dialog, like every other key', () => {
    keymap.assignKey('tidy', 'mod+j');
    const run = vi.fn();
    mount(run);
    act(() => useUiStore.setState({ commandPaletteOpen: true }));
    press('j', { metaKey: true });
    expect(run).not.toHaveBeenCalled();
  });

  it('runs only what applies right now, as picking it in ⌘K would', () => {
    // Nothing selected: Duplicate is not in the catalogue to find.
    expect(runCommandById(stubContext(), 'duplicate')).toBe(false);
    expect(runCommandById(stubContext(), 'not-a-command')).toBe(false);
    // Something drawn and chosen: the same key now finds its command, and runs it.
    const node = useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'A' });
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
    expect(runCommandById(stubContext(), 'duplicate')).toBe(true);
    expect(useEditorStore.getState().document.nodes).toHaveLength(2);
  });
});

describe('recording a key in ⌘K', () => {
  beforeEach(() => {
    reset();
    // Something drawn, so there is something to select: Select all is offered.
    useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'Ledger' });
    useEditorStore.getState().setSelection({ nodes: [], edges: [] });
    useUiStore.setState({ commandPaletteOpen: true });
  });

  function mount() {
    const playback = stubPlayback();
    const stubs = stubContext({ playback });
    return render(
      <ReactFlowProvider>
        <CommandPalette createAt={stubs.createAt} createAtPointer={stubs.createAtPointer} playback={playback} onPresent={stubs.onPresent} />
      </ReactFlowProvider>,
    );
  }
  const input = () => screen.getByRole('combobox') as HTMLInputElement;
  const highlighted = () => screen.getByRole('option', { selected: true });
  const key = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init });
  const said = () => screen.getAllByRole('status').map((node) => node.textContent).join(' ');
  const search = (query: string) => fireEvent.change(input(), { target: { value: query } });

  it('Tab on a command, then the keys: the command has them', () => {
    mount();
    search('select all');
    expect(highlighted()).toHaveTextContent('Select all');
    key('Tab');
    expect(said()).toContain('Press the keys you want for Select all.');
    key('j', { metaKey: true });
    expect(keymap.chosenKeyFor('select-all')).toBe('mod+j');
    expect(said()).toContain('Select all is now');
    // Still open, on the same row, showing its new key.
    expect(highlighted()).toHaveTextContent('Select all');
    expect(highlighted()).toHaveAttribute('aria-keyshortcuts', 'Meta+J'.replace('Meta', MOD_SYMBOL === '⌘' ? 'Meta' : 'Control'));
    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
  });

  it('types nothing and runs nothing while it records', () => {
    mount();
    search('select all');
    key('Tab');
    key('Shift', { shiftKey: true });
    key('Enter');
    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
    expect(useEditorStore.getState().selection.nodes).toEqual([]);
    expect(input().value).toBe('select all');
  });

  it('Escape puts the recorder away, and only then closes the palette', () => {
    mount();
    search('select all');
    key('Tab');
    key('Escape');
    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
    expect(said()).not.toContain('Press the keys');
    key('Escape');
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
  });

  it('asks before taking a key another command has, and Enter takes it', () => {
    mount();
    search('select all');
    key('Tab');
    key('d', { metaKey: true });
    expect(said()).toContain('already runs Duplicate');
    expect(keymap.chosenKeyFor('select-all')).toBeUndefined();
    key('Enter');
    expect(keymap.commandForChord('mod+d')).toBe('select-all');
  });

  it('says why a reserved key is not taken, and goes on listening', () => {
    mount();
    search('select all');
    key('Tab');
    key('w', { metaKey: true });
    expect(said()).toContain('kept by the browser or the system');
    key('j', { altKey: true, code: 'KeyJ' });
    expect(keymap.chosenKeyFor('select-all')).toBe('alt+j');
  });

  it('Backspace puts a command back on its built-in key', () => {
    keymap.assignKey('select-all', 'mod+j');
    mount();
    search('select all');
    key('Tab');
    key('Backspace');
    expect(keymap.chosenKeyFor('select-all')).toBeUndefined();
    expect(said()).toContain('Select all is back on');
  });

  it('offers no key for a place', () => {
    mount();
    search('ledger');
    expect(highlighted()).toHaveTextContent('Ledger');
    key('Tab');
    expect(said()).not.toContain('Press the keys');
  });
});

describe('the shortcuts sheet', () => {
  beforeEach(() => {
    reset();
    useUiStore.setState({ shortcutsOpen: true });
  });

  it('lists the keys a person chose first, each with a way back', () => {
    keymap.assignKey('tidy', 'mod+j');
    keymap.assignKey('duplicate', 'alt+d');
    render(<ShortcutSheet />);
    const yours = screen.getByRole('heading', { name: /Your keys/ }).closest('section')!;
    expect(yours).toHaveTextContent('Tidy up');
    expect(yours).toHaveTextContent('Duplicate');
    fireEvent.click(screen.getByRole('button', { name: 'Reset the key for Duplicate' }));
    expect(keymap.chosenKeyFor('duplicate')).toBeUndefined();
    expect(keymap.chosenKeyFor('tidy')).toBe('mod+j');
  });

  it('has no such section until a key is chosen', () => {
    render(<ShortcutSheet />);
    expect(screen.queryByRole('heading', { name: /Your keys/ })).toBeNull();
  });

  it('records a key from a row: press the keys, then the new ones', () => {
    render(<ShortcutSheet />);
    fireEvent.click(screen.getByRole('button', { name: /^Duplicate: .*Change its key$/ }));
    fireEvent.keyDown(window, { key: 'j', metaKey: true });
    expect(keymap.chosenKeyFor('duplicate')).toBe('mod+j');
    expect(screen.getByRole('heading', { name: /Your keys/ })).toBeInTheDocument();
  });

  it('asks once before putting every key back', () => {
    keymap.assignKey('tidy', 'mod+j');
    keymap.assignKey('duplicate', 'alt+d');
    render(<ShortcutSheet />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset all' }));
    expect(keymap.chosenKeys()).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Put all 2 back?' }));
    expect(keymap.chosenKeys()).toEqual([]);
  });
});
