import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const prefs = new Map<string, string>();
vi.mock('../src/lib/preferences', () => ({
  readPreference: (key: string) => prefs.get(key) ?? null,
  writePreference: (key: string, value: string) => void prefs.set(key, value),
  retirePreferences: () => {},
}));

const { createDocument, createNode } = await import('../src/document/factory');
const { __resetInteraction, applyExternalChange, applyRecovery, fileOf, isInteracting, useEditorStore } = await import('../src/store/editorStore');
const { desiredViewerIn, editingLockedIn, useUiStore, viewerReasonIn, viewingIn } = await import('../src/store/uiStore');
const { authoringNow } = await import('../src/store/authoring');
const { setFullscreen, setFullscreenHost, syncFullscreen } = await import('../src/lib/fullscreen');
const { installExperience, onCancelGestures, reconcileExperience, setViewOnly } = await import('../src/commands/experience');
const { onSettle } = await import('../src/store/settle');

const store = useEditorStore;
const ui = useUiStore;

function reset(title = 'A') {
  __resetInteraction();
  const document = createDocument(title);
  const a = createNode({ type: 'service', x: 0, y: 0 });
  const b = createNode({ type: 'service', x: 400, y: 0 });
  store.setState({
    document: { ...document, nodes: [{ ...a, id: 'a', text: 'Orders' }, { ...b, id: 'b', text: 'Billing' }] },
    outer: null,
    path: [],
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    clipboard: null,
    revision: 0,
    mode: 'edit',
    flowPlayback: { active: false, flowId: null, step: 0 },
    focus: { active: false, nodeIds: [], edgeIds: [] },
    selectedFlowId: null,
  });
  ui.setState({ readOnly: null, workspace: 'adequate', viewOnlyRequested: false, viewerFor: null, experiencePending: null, interactionActive: false, flowTrace: null, historyLens: false, toasts: [] });
}

/** What the diagram holds, without the stamps a write refreshes. */
const content = () => {
  const file = fileOf(store.getState());
  return JSON.stringify({ nodes: file.nodes, edges: file.edges, flows: file.flows, title: file.metadata.title });
};
const text = (id: string) => store.getState().document.nodes.find((node) => node.id === id)?.text;
const steps = () => store.getState().history.past.length;
const at = (id: string) => {
  const node = store.getState().document.nodes.find((entry) => entry.id === id)!;
  return { x: node.x, y: node.y };
};
const pointer = (type: string, pointerId = 1, init: PointerEventInit = {}) => window.dispatchEvent(new PointerEvent(type, { pointerId, pointerType: 'mouse', buttons: type === 'pointerdown' ? 1 : 0, bubbles: true, ...init }));
/** A release is handed to its listeners, and then the wait is looked at again, in a later task. */
const afterRelease = () => vi.runOnlyPendingTimers();

let uninstall: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  reset();
  uninstall = installExperience();
});

afterEach(() => {
  uninstall();
  window.document.body.replaceChildren();
  vi.useRealTimers();
});

describe('the lock', () => {
  it('reads what is committed, never what is asked for', () => {
    // Asked for, with a gesture in hand: not committed, so not locked.
    store.getState().beginInteraction('Move');
    pointer('pointerdown');
    ui.getState().setWorkspace('constrained');
    expect(desiredViewerIn(ui.getState())).toBe('workspace');
    expect(ui.getState().viewerFor).toBeNull();
    expect(editingLockedIn(ui.getState())).toBe(false);
    expect(viewingIn(ui.getState())).toBe(false);
  });

  it('is on for read-only access the moment it is set, with nothing to commit', () => {
    const seen: boolean[] = [];
    const stop = ui.subscribe((state) => seen.push(editingLockedIn(state)));
    ui.getState().setReadOnly({ sharedTitle: 'Shared' });
    stop();
    // Every state anyone could have observed after the write was already locked.
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(Boolean)).toBe(true);
    expect(viewingIn(ui.getState())).toBe(true);
    expect(viewerReasonIn(ui.getState())).toBe('permission');
  });

  it('is on for read-only access however it was written', () => {
    ui.setState({ readOnly: { sharedTitle: 'Shared' } });
    expect(viewingIn(ui.getState())).toBe(true);
    expect(authoringNow()).toBe(false);
    ui.setState({ readOnly: null });
    expect(viewingIn(ui.getState())).toBe(false);
    expect(authoringNow()).toBe(true);
  });
});

describe('a window that becomes too small to edit in', () => {
  it('shows the viewer, and changes nothing else', () => {
    store.getState().setSelection({ nodes: ['a'], edges: [] });
    const before = { content: content(), revision: store.getState().revision, steps: steps(), selection: store.getState().selection, path: store.getState().path, mode: store.getState().mode };
    ui.getState().setWorkspace('constrained');
    expect(ui.getState().viewerFor).toBe('workspace');
    expect(viewerReasonIn(ui.getState())).toBe('workspace');
    expect({ content: content(), revision: store.getState().revision, steps: steps(), selection: store.getState().selection, path: store.getState().path, mode: store.getState().mode }).toEqual(before);
  });

  it('is not a presentation', () => {
    ui.getState().setWorkspace('constrained');
    expect(store.getState().mode).toBe('edit');
    expect(store.getState().flowPlayback.active).toBe(false);
  });

  it('gives the editor back when the window grows, with the history it had', () => {
    store.getState().updateNodeText('a', 'Order desk');
    expect(steps()).toBe(1);
    ui.getState().setWorkspace('constrained');
    ui.getState().setWorkspace('adequate');
    expect(viewingIn(ui.getState())).toBe(false);
    expect(steps()).toBe(1);
    store.getState().undo();
    expect(text('a')).toBe('Orders');
  });

  it('commits the text in the field being left before anything is locked', () => {
    const field = window.document.createElement('textarea');
    field.addEventListener('blur', () => store.getState().updateNodeText('a', field.value));
    window.document.body.append(field);
    field.focus();
    field.value = 'Order desk';
    ui.getState().setWorkspace('constrained');
    expect(text('a')).toBe('Order desk');
    expect(steps()).toBe(1);
    expect(ui.getState().viewerFor).toBe('workspace');
    expect(window.document.activeElement).not.toBe(field);
  });

  it('writes what a component held outside the store', () => {
    const stop = onSettle(() => store.getState().updateNodeText('b', 'Invoices'));
    ui.getState().setWorkspace('constrained');
    stop();
    expect(text('b')).toBe('Invoices');
    expect(ui.getState().viewerFor).toBe('workspace');
  });
});

describe('a change that arrives mid-gesture', () => {
  const beginDrag = () => {
    pointer('pointerdown');
    store.getState().beginInteraction('Move');
    ui.getState().setInteractionActive(true, ['a']);
  };
  /** The drag's own release handler: it writes where the shape ended up and closes the gesture. */
  const endDragOnRelease = () => {
    const onUp = () => {
      ui.getState().setInteractionActive(false);
      store.getState().commitMove(new Map([['a', { x: 120, y: 40 }]]), ['a']);
      store.getState().endInteraction();
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mouseup', onUp);
  };
  const release = () => {
    pointer('pointerup');
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    afterRelease();
  };

  it('waits for the gesture, lets it finish as one step, then shows the viewer', () => {
    beginDrag();
    endDragOnRelease();
    ui.getState().setWorkspace('constrained');
    expect(ui.getState().experiencePending).toEqual({ reason: 'workspace' });
    expect(viewingIn(ui.getState())).toBe(false);

    release();
    expect(at('a')).toEqual({ x: 120, y: 40 });
    expect(steps()).toBe(1);
    expect(isInteracting()).toBe(false);
    expect(ui.getState().experiencePending).toBeNull();
    expect(ui.getState().viewerFor).toBe('workspace');
  });

  it('takes nothing new while it waits: not a new shape, not a command, not a file write, not undo', () => {
    store.getState().updateNodeText('b', 'Invoices');
    beginDrag();
    ui.getState().setWorkspace('constrained');
    // The gesture in hand is closed by a second one starting, as it always was; nothing new opens.
    store.getState().endInteraction();
    const before = content();
    const history = steps();

    store.getState().addNode({ type: 'service', x: 800, y: 0 });
    store.getState().updateNodeText('a', 'Order desk');
    store.getState().undo();
    store.getState().beginInteraction('Move');
    expect(isInteracting()).toBe(false);
    expect(store.getState().applyToFile('Rename', (file) => ({ ...file, metadata: { ...file.metadata, title: 'Changed' } }))).toBe(false);
    expect(store.getState().cutSelection()).toBeNull();
    expect(content()).toBe(before);
    expect(steps()).toBe(history);
  });

  it('takes nothing from a callback that resumes while it waits', async () => {
    beginDrag();
    ui.getState().setWorkspace('constrained');
    store.getState().endInteraction();
    const before = content();
    // Something asked for earlier answers now: a worker, a file picker, an awaited read.
    await Promise.resolve().then(() => store.getState().addNode({ type: 'service', x: 800, y: 0 }));
    await Promise.resolve().then(() => store.getState().applyToFile('Find and replace', (file) => ({ ...file, nodes: file.nodes.slice(1) })));
    expect(content()).toBe(before);
  });

  it('lets the gesture in hand keep writing inside its own bracket', () => {
    beginDrag();
    ui.getState().setWorkspace('constrained');
    store.getState().updateNodeById('a', { text: 'Order desk' }, 'Rename');
    expect(text('a')).toBe('Order desk');
  });

  it('drops the change, having changed nothing, when the window goes back first', () => {
    beginDrag();
    endDragOnRelease();
    ui.getState().setWorkspace('constrained');
    ui.getState().setWorkspace('adequate');
    expect(ui.getState().experiencePending).toBeNull();
    release();
    expect(viewingIn(ui.getState())).toBe(false);
    expect(steps()).toBe(1);
    // And the editor is the editor again: new work is taken.
    store.getState().updateNodeText('b', 'Invoices');
    expect(text('b')).toBe('Invoices');
  });

  it('settles on where a window resized back and forth ends up', () => {
    beginDrag();
    endDragOnRelease();
    for (const workspace of ['constrained', 'adequate', 'constrained', 'adequate', 'constrained'] as const) ui.getState().setWorkspace(workspace);
    release();
    expect(ui.getState().viewerFor).toBe('workspace');
    expect(steps()).toBe(1);
  });

  it('does not wait for ever when the pointer is cancelled: the gesture is put back', () => {
    beginDrag();
    store.getState().updateNodeById('a', { x: 300, y: 300 }, 'Move');
    ui.getState().setWorkspace('constrained');
    pointer('pointercancel');
    afterRelease();
    expect(at('a')).toEqual({ x: 0, y: 0 });
    expect(isInteracting()).toBe(false);
    expect(ui.getState().interactionActive).toBe(false);
    expect(ui.getState().experiencePending).toBeNull();
    expect(ui.getState().viewerFor).toBe('workspace');
    expect(steps()).toBe(0);
  });

  it.each(['lostpointercapture', 'touchcancel'])('does not wait for ever after %s', (type) => {
    beginDrag();
    ui.getState().setWorkspace('constrained');
    window.dispatchEvent(type === 'touchcancel' ? new Event(type, { bubbles: true }) : new PointerEvent(type, { pointerId: 1, bubbles: true }));
    // A touch the browser took over delivers no release: the next look finds no pointer down.
    pointer('pointercancel');
    afterRelease();
    expect(ui.getState().experiencePending).toBeNull();
    expect(ui.getState().viewerFor).toBe('workspace');
    expect(isInteracting()).toBe(false);
  });

  it('does not wait for ever when the window loses focus', () => {
    beginDrag();
    ui.getState().setWorkspace('constrained');
    window.dispatchEvent(new Event('blur'));
    afterRelease();
    expect(ui.getState().experiencePending).toBeNull();
    expect(ui.getState().viewerFor).toBe('workspace');
    expect(isInteracting()).toBe(false);
  });

  it('does not wait for ever when the tab is hidden', () => {
    beginDrag();
    ui.getState().setWorkspace('constrained');
    const visibility = vi.spyOn(window.document, 'visibilityState', 'get').mockReturnValue('hidden');
    window.document.dispatchEvent(new Event('visibilitychange'));
    afterRelease();
    visibility.mockRestore();
    expect(ui.getState().experiencePending).toBeNull();
    expect(ui.getState().viewerFor).toBe('workspace');
  });

  it('reads a mouse that moves with no button down as released', () => {
    beginDrag();
    ui.getState().setWorkspace('constrained');
    store.getState().endInteraction();
    ui.getState().setInteractionActive(false);
    pointer('pointermove', 1, { buttons: 0 });
    afterRelease();
    expect(ui.getState().viewerFor).toBe('workspace');
  });

  it('lets nothing new in while it waits, and keeps Escape for the gesture in hand', () => {
    beginDrag();
    ui.getState().setWorkspace('constrained');
    const seen: string[] = [];
    const listen = (event: Event) => seen.push(event instanceof KeyboardEvent ? event.key : event.type);
    window.document.body.addEventListener('keydown', listen);
    window.document.body.addEventListener('paste', listen);
    window.document.body.addEventListener('drop', listen);
    for (const key of ['Delete', 'z', 'Escape']) window.document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    window.document.body.dispatchEvent(new Event('paste', { bubbles: true }));
    window.document.body.dispatchEvent(new Event('drop', { bubbles: true }));
    expect(seen).toEqual(['Escape']);
  });

  it('starts afresh when another diagram is opened while it waits', () => {
    beginDrag();
    ui.getState().setWorkspace('constrained');
    expect(ui.getState().experiencePending).not.toBeNull();
    store.getState().setDocument(createDocument('B'));
    // The new diagram is in the viewer at once: nothing of it was in hand.
    expect(ui.getState().experiencePending).toBeNull();
    expect(ui.getState().viewerFor).toBe('workspace');
    expect(isInteracting()).toBe(false);
  });
});

describe('choosing to look without editing', () => {
  it('is the viewer by the person’s own choice, and editing again is one call', () => {
    setViewOnly(true);
    expect(viewerReasonIn(ui.getState())).toBe('requested');
    store.getState().updateNodeText('a', 'Order desk');
    expect(text('a')).toBe('Orders');
    setViewOnly(false);
    expect(viewingIn(ui.getState())).toBe(false);
    store.getState().updateNodeText('a', 'Order desk');
    expect(text('a')).toBe('Order desk');
  });

  it('is asked of one diagram, not the next', () => {
    setViewOnly(true);
    store.getState().setDocument(createDocument('B'));
    expect(ui.getState().viewOnlyRequested).toBe(false);
    expect(viewingIn(ui.getState())).toBe(false);
  });

  it('settles like any other change', () => {
    pointer('pointerdown');
    store.getState().beginInteraction('Move');
    setViewOnly(true);
    expect(ui.getState().experiencePending).toEqual({ reason: 'requested' });
    store.getState().endInteraction();
    pointer('pointerup');
    afterRelease();
    expect(ui.getState().viewerFor).toBe('requested');
  });
});

describe('several reasons at once', () => {
  it('names access first, and leaves the window in charge when access is given back', () => {
    ui.getState().setWorkspace('constrained');
    ui.getState().setReadOnly({ sharedTitle: 'S', collaborative: true });
    expect(viewerReasonIn(ui.getState())).toBe('permission');
    const seen: boolean[] = [];
    const stop = ui.subscribe((state) => seen.push(viewingIn(state)));
    ui.getState().setReadOnly(null);
    stop();
    // The editor never appeared, not even for one notification, in a window too small for it.
    expect(seen.every(Boolean)).toBe(true);
    expect(viewerReasonIn(ui.getState())).toBe('workspace');
  });

  it('keeps the local reason current while access is read-only, so nothing has to catch up', () => {
    ui.getState().setReadOnly({ sharedTitle: 'S', collaborative: true });
    ui.getState().setWorkspace('constrained');
    expect(ui.getState().viewerFor).toBe('workspace');
    ui.getState().setWorkspace('adequate');
    expect(ui.getState().viewerFor).toBeNull();
    ui.getState().setReadOnly(null);
    expect(viewingIn(ui.getState())).toBe(false);
  });

  it('gives the editor back at once when access returns and nothing else asks for the viewer', () => {
    ui.getState().setReadOnly({ sharedTitle: 'S', collaborative: true });
    ui.getState().setReadOnly(null);
    expect(viewingIn(ui.getState())).toBe(false);
    store.getState().updateNodeText('a', 'Order desk');
    expect(text('a')).toBe('Order desk');
  });

  it('names the person’s choice before the window, and each takes over when the other goes', () => {
    setViewOnly(true);
    ui.getState().setWorkspace('constrained');
    expect(viewerReasonIn(ui.getState())).toBe('requested');
    setViewOnly(false);
    expect(viewerReasonIn(ui.getState())).toBe('workspace');
    setViewOnly(true);
    ui.getState().setWorkspace('adequate');
    expect(viewerReasonIn(ui.getState())).toBe('requested');
    setViewOnly(false);
    expect(viewerReasonIn(ui.getState())).toBeNull();
  });

  it('changes the reason without changing anything else', () => {
    setViewOnly(true);
    const before = { content: content(), revision: store.getState().revision, selection: store.getState().selection };
    ui.getState().setWorkspace('constrained');
    setViewOnly(false);
    expect({ content: content(), revision: store.getState().revision, selection: store.getState().selection }).toEqual(before);
  });
});

describe('access taken away', () => {
  it('is not delayed for a gesture: the lock is on, and what was in hand is put back', () => {
    const cancelled = vi.fn();
    const stop = onCancelGestures(cancelled);
    pointer('pointerdown');
    store.getState().beginInteraction('Move');
    ui.getState().setInteractionActive(true, ['a']);
    store.getState().updateNodeById('a', { x: 300, y: 300 }, 'Move');

    ui.getState().setReadOnly({ sharedTitle: 'S', collaborative: true });
    stop();
    expect(editingLockedIn(ui.getState())).toBe(true);
    expect(at('a')).toEqual({ x: 0, y: 0 });
    expect(isInteracting()).toBe(false);
    expect(ui.getState().interactionActive).toBe(false);
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(steps()).toBe(0);
    // And the release that follows writes nothing.
    store.getState().commitMove(new Map([['a', { x: 120, y: 40 }]]), ['a']);
    expect(at('a')).toEqual({ x: 0, y: 0 });
  });

  it('does not add what was being typed, and says so', () => {
    const editor = window.document.createElement('div');
    editor.className = 'dc-editor';
    const field = window.document.createElement('textarea');
    field.addEventListener('blur', () => store.getState().updateNodeText('a', field.value));
    editor.append(field);
    window.document.body.append(editor);
    field.focus();
    field.value = 'Order desk';

    ui.getState().setReadOnly({ sharedTitle: 'S', collaborative: true });
    expect(text('a')).toBe('Orders');
    expect(ui.getState().toasts.map((toast) => toast.message).join(' ')).toContain('was not added');
  });

  it('ends a presentation run from the editor, and is the only time this module touches one', () => {
    store.getState().setMode('present');
    ui.getState().setWorkspace('constrained');
    setViewOnly(true);
    setViewOnly(false);
    ui.getState().setWorkspace('adequate');
    expect(store.getState().mode).toBe('present');
    ui.getState().setReadOnly({ sharedTitle: 'S', collaborative: true });
    expect(store.getState().mode).toBe('edit');
  });
});

describe('what a change waits for', () => {
  it('waits for a presentation to be left', () => {
    store.getState().setMode('present');
    ui.getState().setWorkspace('constrained');
    expect(viewingIn(ui.getState())).toBe(false);
    expect(ui.getState().experiencePending).toBeNull();
    store.getState().setMode('edit');
    expect(ui.getState().viewerFor).toBe('workspace');
  });

  it('waits for a walkthrough being read before giving the editor back', () => {
    ui.getState().setWorkspace('constrained');
    store.getState().setFlowPlayback({ active: true, flowId: 'f', step: 0 });
    ui.getState().setWorkspace('adequate');
    expect(viewingIn(ui.getState())).toBe(true);
    store.getState().setFlowPlayback({ active: false });
    expect(viewingIn(ui.getState())).toBe(false);
  });

  it('can be asked again at any time and finds nothing to do', () => {
    ui.getState().setWorkspace('constrained');
    const before = ui.getState();
    reconcileExperience();
    reconcileExperience();
    expect(ui.getState()).toBe(before);
  });
});

describe('a viewer the window was made the whole screen for', () => {
  // A viewer shown because the window was small offers Full screen. The whole screen is big enough
  // to edit in, so the editor used to be committed: the viewer went, gave the screen back as it
  // left, and the window, small again, brought the viewer back.
  let on = false;
  const shell = () => {
    on = false;
    setFullscreenHost({ get: async () => on, set: async (next: boolean) => (on = next) });
  };
  afterEach(() => setFullscreenHost(null));

  it('stays the viewer while the fullscreen it entered lasts, and as it is given back', async () => {
    shell();
    ui.getState().setWorkspace('constrained');
    expect(ui.getState().viewerFor).toBe('workspace');
    const seen: unknown[] = [];
    const stop = ui.subscribe((state) => seen.push(state.viewerFor));

    expect(await setFullscreen(true)).toBe(true);
    ui.getState().setWorkspace('adequate');
    expect(ui.getState().viewerFor).toBe('workspace');
    expect(on).toBe(true);

    // Given back: the window is small again once its size settles, and nothing came and went.
    await setFullscreen(false);
    expect(ui.getState().viewerFor).toBe('workspace');
    ui.getState().setWorkspace('constrained');
    vi.runOnlyPendingTimers();
    expect(ui.getState().viewerFor).toBe('workspace');
    expect(seen.every((viewer) => viewer === 'workspace')).toBe(true);
    stop();
  });

  it('gives the editor back once the fullscreen is left, where the window is big enough', async () => {
    shell();
    ui.getState().setWorkspace('constrained');
    await setFullscreen(true);
    ui.getState().setWorkspace('adequate');
    expect(ui.getState().viewerFor).toBe('workspace');
    await setFullscreen(false);
    vi.runOnlyPendingTimers();
    expect(ui.getState().viewerFor).toBeNull();
  });

  it('is left when the person who asked to look asks to edit, full screen or not', async () => {
    shell();
    setViewOnly(true);
    expect(ui.getState().viewerFor).toBe('requested');
    await setFullscreen(true);
    setViewOnly(false);
    expect(ui.getState().viewerFor).toBeNull();
  });

  it('is not held by a fullscreen the person chose themselves', async () => {
    shell();
    on = true;
    await syncFullscreen();
    ui.getState().setWorkspace('constrained');
    ui.getState().setWorkspace('adequate');
    expect(ui.getState().viewerFor).toBeNull();
  });
});

describe('who may change the diagram while it is being read', () => {
  const rename = (file: ReturnType<typeof fileOf>) => ({ ...file, nodes: file.nodes.map((node) => (node.id === 'a' ? { ...node, text: 'From outside' } : node)) });
  const remote = () => {
    const file = fileOf(store.getState());
    return { ...file, nodes: file.nodes.map((node) => (node.id === 'b' ? { ...node, text: 'From the session' } : node)) };
  };

  it.each([
    ['a window too small to edit in', () => ui.getState().setWorkspace('constrained')],
    ['the person’s own "View only"', () => setViewOnly(true)],
  ])('%s holds the person’s hands, not their agent, the session or recovery', (_name, enter) => {
    enter();
    const before = content();
    // The person, here.
    store.getState().addNode({ type: 'service', x: 800, y: 0 });
    store.getState().updateNodeText('a', 'Typed');
    store.getState().setSelection({ nodes: ['a'], edges: [] });
    store.getState().deleteSelection();
    expect(store.getState().cutSelection()).toBeNull();
    store.getState().undo();
    store.getState().redo();
    expect(store.getState().applyToFile('Find and replace', rename)).toBe(false);
    expect(content()).toBe(before);
    // Their agent, the session, and a history operation a crash left half done.
    expect(applyExternalChange('Agent', rename)).toBe(true);
    expect(text('a')).toBe('From outside');
    expect(store.getState().applyRemote(remote())).toBe(true);
    expect(text('b')).toBe('From the session');
    expect(applyRecovery('Restore', (file) => ({ ...file, nodes: file.nodes.map((node) => (node.id === 'a' ? { ...node, text: 'Recovered' } : node)) }))).toBe(true);
    expect(text('a')).toBe('Recovered');
  });

  it('read-only access holds the person and their agent alike; the session still arrives', () => {
    ui.getState().setReadOnly({ sharedTitle: 'S', collaborative: true });
    const before = content();
    store.getState().updateNodeText('a', 'Typed');
    expect(store.getState().applyToFile('Find and replace', rename)).toBe(false);
    expect(applyExternalChange('Agent', rename)).toBe(false);
    expect(applyRecovery('Restore', rename)).toBe(false);
    expect(content()).toBe(before);
    expect(store.getState().applyRemote(remote())).toBe(true);
    expect(text('b')).toBe('From the session');
  });

  it('drops what was selected when the session removes it, while it is being read', () => {
    ui.getState().setWorkspace('constrained');
    store.getState().setSelection({ nodes: ['b'], edges: [] });
    const file = fileOf(store.getState());
    store.getState().applyRemote({ ...file, nodes: file.nodes.filter((node) => node.id !== 'b') });
    expect(store.getState().selection.nodes).toEqual([]);
  });

  it('holds a write that was asked for before the lock and lands after it', async () => {
    const before = content();
    const pending = Promise.resolve().then(() => store.getState().applyToFile('Review', rename));
    ui.getState().setWorkspace('constrained');
    expect(await pending).toBe(false);
    expect(content()).toBe(before);
  });

  it('leaves what presenting and tracing already refuse exactly as it was', () => {
    // A flow being traced takes no edits; nor does the history lens.
    ui.setState({ flowTrace: { flowId: 'f' } as never });
    store.getState().updateNodeText('a', 'Typed');
    expect(text('a')).toBe('Orders');
    ui.setState({ flowTrace: null, historyLens: true });
    store.getState().updateNodeText('a', 'Typed');
    expect(text('a')).toBe('Orders');
    ui.setState({ historyLens: false });
    // Presenting is not being drawn on, whoever asks.
    store.getState().setMode('present');
    expect(authoringNow()).toBe(false);
    store.getState().setMode('edit');
    expect(authoringNow()).toBe(true);
  });
});

describe('every way the store can be asked to change the diagram', () => {
  /** What may change the diagram while it is being read, and why (see the table in `docs/reference/architecture.md`). */
  const ALLOWED = new Set([
    'setDocument', // opening, reloading, a conflict resolved to the stored copy
    'applyRemote', // the live session
    'adoptStoredMetadata', // a title saved from another tab
  ]);
  const ARGUMENTS: unknown[][] = [
    [],
    ['a'],
    ['a', 'Text'],
    ['a', { text: 'Text', x: 9, y: 9, width: 300 }],
    [{ type: 'service', x: 800, y: 0 }],
    [{ nodes: ['a'], edges: [] }],
    ['Label', (file: unknown) => file],
    [new Map([['a', { x: 50, y: 50 }]]), ['a']],
    [{ x: 10, y: 10 }],
    [true],
    [1],
  ];

  it.each([
    ['a window too small to edit in', () => ui.getState().setWorkspace('constrained')],
    ['"View only"', () => setViewOnly(true)],
    ['read-only access', () => ui.getState().setReadOnly({ sharedTitle: 'S' })],
  ])('leaves it as it is, under %s', (_name, enter) => {
    const actions = Object.entries(store.getState()).filter(([name, value]) => typeof value === 'function' && !ALLOWED.has(name)).map(([name]) => name);
    expect(actions.length).toBeGreaterThan(100);
    const changed: string[] = [];
    for (const name of actions) {
      for (const args of ARGUMENTS) {
        reset();
        store.getState().setSelection({ nodes: ['a'], edges: [] });
        enter();
        const before = content();
        try {
          (store.getState() as unknown as Record<string, (...args: unknown[]) => unknown>)[name]!(...args);
        } catch {
          // An action handed arguments it was not written for may throw; what matters is the diagram.
        }
        if (content() !== before) changed.push(`${name}(${args.length})`);
      }
    }
    expect(changed).toEqual([]);
  });
});
