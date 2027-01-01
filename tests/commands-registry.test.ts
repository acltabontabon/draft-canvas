import { beforeEach, describe, expect, it, vi } from 'vitest';
import { commandsFor, isReadSafe, primaryCommandsFor, readSafeMenu } from '../src/commands/registry';
import { contextMenuCommandsFor, menuItemsOf } from '../src/commands/contextMenu';
import { isStage } from '../src/commands/types';
import { rank } from '../src/commands/fuzzy';
import { CONCEPT_PRESETS } from '../src/lib/conceptPresets';
import { STARTER_IDS } from './fixtures/starters-v1';
import { seedGallery } from './fixtures/gallery';
import { useGalleryStore } from '../src/store/galleryStore';
import type { CommandContext } from '../src/commands/types';
import { createDocument } from '../src/document/factory';
import { LIMITS } from '../src/document/limits';
import { stubContext, stubPlayback } from './commandStubs';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';


function reset() {
  __resetInteraction();
  useEditorStore.setState({
    document: createDocument('Commands'),
    path: [],
    outer: null,
    liveViewport: null,
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    clipboard: null,
    revision: 0,
    mode: 'edit',
    flowPlayback: { active: false, flowId: null, step: 0 },
    focus: { active: false, nodeIds: [], edgeIds: [] },
    selectedFlowId: null,
  });
  useUiStore.setState({ commandPaletteOpen: false });
}

const ids = (ctx: CommandContext) => commandsFor(ctx).map((command) => command.id);

describe('commandsFor — edit mode', () => {
  beforeEach(reset);

  it('offers every shape preset as an Add command', () => {
    const list = ids(stubContext());
    for (const id of ['add-text', 'add-note', 'add-code', 'add-service', 'add-database', 'add-queue', 'add-actor', 'add-ellipse']) {
      expect(list).toContain(id);
    }
  });

  it('offers Paste in the palette even with an empty in-app clipboard, since the OS clipboard may hold something', () => {
    expect(ids(stubContext())).toContain('paste');
  });

  it('a shared (read-only) diagram offers no document-wide edits, but keeps Canvas settings', () => {
    useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    expect(ids(stubContext())).toEqual(expect.arrayContaining(['arrange', 'arrange-across', 'arrange-down', 'arrange-roomy', 'arrange-snug', 'find-replace', 'settings']));
    const shared = ids(stubContext({ ui: { ...useUiStore.getState(), readOnly: { sharedTitle: 'Shared' } } }));
    expect(shared.filter((id) => id.startsWith('arrange'))).toEqual([]);
    expect(shared).not.toContain('find-replace');
    // Personality is a device preference; only the document's Background is hidden in the dialog.
    expect(shared).toContain('settings');
  });

  it('an Add command creates the node and selects it, so the next command can act on it', () => {
    const ctx = stubContext();
    const add = commandsFor(ctx).find((command) => command.id === 'add-service')!;
    add.run(ctx);
    const state = useEditorStore.getState();
    expect(state.document.nodes).toHaveLength(1);
    expect(state.document.nodes[0]!.type).toBe('service');
    expect(state.selection.nodes).toEqual([state.document.nodes[0]!.id]);
  });

  it('offers the Arrow once there is a shape to draw it from', () => {
    const offered = () => ids(stubContext()).includes('draw-arrow');
    expect(offered()).toBe(false);
    useEditorStore.getState().addNode({ type: 'group', x: 0, y: 0 });
    expect(offered()).toBe(false);
    useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0 });
    expect(offered()).toBe(true);
  });

  it('hides Undo/Redo until there is something to undo or redo', () => {
    expect(ids(stubContext())).not.toContain('undo');
    useEditorStore.getState().addNode({ type: 'note', x: 0, y: 0, text: 'x' });
    expect(ids(stubContext())).toContain('undo');
    expect(ids(stubContext())).not.toContain('redo');
    useEditorStore.getState().undo();
    expect(ids(stubContext())).toContain('redo');
  });

  // Was: the colour button is on the popover, and typing "colour" found only the diagram's own style.
  it('answers "colour" with the colours, for everything selected at once and as one step', () => {
    expect(ids(stubContext())).not.toContain('recolour');
    const state = useEditorStore.getState();
    const [api, queue] = [state.addNode({ type: 'service', x: 0, y: 0, text: 'API' }), state.addNode({ type: 'queue', x: 300, y: 0, text: 'Jobs' })];
    const edge = state.connect(api.id, queue.id)!;
    state.setSelection({ nodes: [api.id, queue.id], edges: [edge.id] });
    const ctx = stubContext();
    for (const word of ['colour', 'color', 'paint']) expect(rank(word, commandsFor(ctx))[0]!.entry.id).toBe('recolour');

    const choose = (name: string) => {
      const inner = stubContext();
      const stage = commandsFor(inner).find((command) => command.id === 'recolour')!.run(inner);
      if (!isStage(stage)) throw new Error('no colours to choose from');
      stage.options.find((option) => option.title === name)!.run(inner);
    };
    const accents = () => [...useEditorStore.getState().document.nodes, ...useEditorStore.getState().document.edges].map((element) => element.accent);
    const steps = () => useEditorStore.getState().history.past.length;
    const before = steps();
    choose('Teal');
    expect([accents(), steps()]).toEqual([['teal', 'teal', 'teal'], before + 1]);
    // A shape's default is no colour of its own, as its palette has it.
    choose('Default');
    expect(useEditorStore.getState().document.nodes.map((node) => node.accent)).toEqual([undefined, undefined]);

    // A connector on its own can go back to the colour of the shape it leaves.
    state.setSelection({ nodes: [], edges: [edge.id] });
    choose('Automatic');
    expect(accents()).toEqual([undefined, undefined, undefined]);
  });

  it('only offers "Exit spotlight" while Focus Mode is on', () => {
    expect(ids(stubContext())).not.toContain('focus-exit');
    useEditorStore.getState().enterFocus([], []);
    expect(ids(stubContext())).toContain('focus-exit');
  });

  it('names the spotlight one way: entering from open points, one exit row whichever way it began', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    state.addOpenPoint('awaiting', [{ kind: 'node', id: api.id }], 'Who owns this?');
    const titles = (ctx = stubContext()) => commandsFor(ctx).map((command) => command.title);
    expect(titles()).toContain('Spotlight open points');
    expect(titles()).not.toContain('Exit focus');
    state.enterFocus([api.id], []);
    // The same state however it was entered: one way out, and no second entry row.
    expect(titles().filter((title) => /^Exit (focus|spotlight)$/.test(title))).toEqual(['Exit spotlight']);
    expect(titles()).not.toContain('Spotlight open points');
  });

  it('"Show flows" says which way F will toggle the panel', () => {
    const row = () => {
      const ctx = stubContext();
      return { command: commandsFor(ctx).find((command) => command.id === 'flow-manage')!, ctx };
    };
    expect(row().command.title).toBe('Show flows');
    useUiStore.getState().setFlowPanelOpen(true);
    const open = row();
    expect(open.command.title).toBe('Hide flows');
    open.command.run(open.ctx);
    expect(useUiStore.getState().flowPanelOpen).toBe(false);
  });

  it('tells the palette\'s two note rows apart: Attach note to the selection, Add Note for a standalone one', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    state.setSelection({ nodes: [api.id], edges: [] });
    const rows = commandsFor(stubContext()).filter((command) => /note$/i.test(command.title));
    expect(rows.map((row) => [row.id, row.title])).toEqual(expect.arrayContaining([['attach-note', 'Attach note'], ['add-note', 'Add Note']]));
    expect(new Set(rows.map((row) => row.title)).size).toBe(rows.length);
    // "Attach note" opens its card ready to type: no pencil click in between.
    rows.find((row) => row.id === 'attach-note')!.run(stubContext());
    expect(useUiStore.getState().openAttachmentDetail).toMatchObject({ hostKind: 'node', hostId: api.id, startEditing: true });
  });

  it('keeps every command title sentence-cased, apart from the names of shapes and acronyms', () => {
    const SHAPE_WORDS = new Set(['Service', 'Data', 'Store', 'Queue', 'Actor', 'Component', 'Junction', 'Note', 'Code', 'Text', 'Boundary', 'Sequence', 'Ink', 'Canvas', 'Draft', 'DLQ']);
    const state = useEditorStore.getState();
    const queue = state.addNode({ type: 'queue', x: 0, y: 0, text: 'Orders' });
    const group = state.addNode({ type: 'group', x: 300, y: 0, width: 300, height: 200, text: 'Boundary' });
    for (const selected of [queue.id, group.id]) {
      state.setSelection({ nodes: [selected], edges: [] });
      for (const command of commandsFor(stubContext())) {
        // "Add Service", "New Queue", "Add Note": the shape's own name. Everything else lower-cases
        // the words after the first ("Add consumer", "Select contents").
        if (/^(Add|New) [A-Z]/.test(command.title) && /^(add|new)-/.test(command.id)) continue;
        const rest = command.title.replace(/^\S+\s*/, '').replace(/[…:]/g, '');
        const stray = rest.split(/\s+/).filter((word) => /^[A-Z][a-z]/.test(word)).filter((word) => !SHAPE_WORDS.has(word));
        expect(stray, `${command.id}: "${command.title}"`).toEqual([]);
      }
    }
  });

  it('"Switch flow…" is a two-step command listing Whole diagram and each flow', () => {
    const state = useEditorStore.getState();
    const checkout = state.createFlow('Checkout')!;
    const ctx = stubContext();
    const stage = commandsFor(ctx).find((command) => command.id === 'switch-flow')!.run(ctx);
    expect(stage && 'options' in stage ? stage.options.map((o) => o.title) : []).toEqual(['Whole diagram', 'Checkout']);
    if (stage && 'options' in stage) stage.options[1]!.run(ctx);
    expect(useEditorStore.getState().selectedFlowId).toBe(checkout);
  });

  it('"Add to flow…" does not offer a flow the connector is already an extra member of', () => {
    const state = useEditorStore.getState();
    const a = state.addNode({ type: 'service', x: 0, y: 0, text: 'A' });
    const b = state.addNode({ type: 'service', x: 300, y: 0, text: 'B' });
    const c = state.addNode({ type: 'service', x: 600, y: 0, text: 'C' });
    const primary = state.connect(a.id, b.id)!;
    const extra = state.connect(b.id, c.id)!;
    const checkout = state.createFlow('Checkout')!;
    state.createFlow('Refund');
    state.addEdgeToFlow(checkout, primary.id);
    const stepId = useEditorStore.getState().document.flows[0]!.steps[0]!.id;
    state.addFlowStepExtraEdge(checkout, stepId, extra.id);
    state.setSelection({ nodes: [], edges: [extra.id] });

    const ctx = stubContext();
    const command = commandsFor(ctx).find((c) => c.id === 'edge-add-to-flow')!;
    expect(command.hint).toBe('In Checkout');
    const stage = command.run(ctx);
    expect(stage && 'options' in stage ? stage.options.map((o) => o.title) : []).toEqual(['Refund', 'New flow']);
  });

  it('Start presentation goes through the editor\'s one way in, rather than its own copy of it', () => {
    // `onPresent` is where the framing, and the camera and selection to come back to, are decided.
    // A palette command that flipped the mode itself would start a presentation that looks and
    // exits differently from the toolbar's — which is exactly what it used to do.
    useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    useEditorStore.getState().createFlow('Checkout');
    const ctx = stubContext({ playback: stubPlayback({ canStart: true }) });
    commandsFor(ctx).find((command) => command.id === 'present')!.run(ctx);
    expect(ctx.onPresent).toHaveBeenCalledWith();
  });

  it('offers no Present on a canvas with nothing drawn, and still the Flows panel and the flow lens', () => {
    // Nothing drawn is nothing to present (`presentation/presentable.ts`): the toolbar hides Present
    // and the palette must not offer what the toolbar would refuse. Flows are not presentation.
    useEditorStore.getState().createFlow('Checkout');
    const empty = commandsFor(stubContext({ playback: stubPlayback({ canStart: false }) })).map((command) => command.id);
    expect(empty).not.toContain('present');
    expect(empty).not.toContain('present-diagram');
    expect(empty).toEqual(expect.arrayContaining(['flow-manage', 'switch-flow']));
    useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    expect(commandsFor(stubContext()).map((command) => command.id)).toContain('present');
  });

  it('Present flow… names the flow it starts, so the one entry point frames it', () => {
    // Two, because with only one playable flow "Present" starts it directly and the stage that
    // lets you choose isn't offered at all.
    useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const flowId = useEditorStore.getState().createFlow('Checkout')!;
    useEditorStore.getState().createFlow('Refund');
    const flows = useEditorStore.getState().document.flows;
    const ctx = stubContext({ playback: stubPlayback({ canStart: true, flows }) });
    const stage = commandsFor(ctx).find((command) => command.id === 'present-flow')!.run(ctx);
    const option = stage && 'options' in stage ? stage.options[0]! : null;
    option?.run(ctx);
    expect(ctx.onPresent).toHaveBeenCalledWith(flowId);
  });
});

describe('commandsFor — moving between flows while presenting', () => {
  beforeEach(reset);

  function presenting(flowIndex: number, titles: string[]) {
    // Each case is its own document: two calls in one test would otherwise stack their flows up.
    reset();
    useEditorStore.getState().setMode('present');
    for (const title of titles) useEditorStore.getState().createFlow(title);
    const flows = useEditorStore.getState().document.flows;
    return stubContext({
      playback: stubPlayback({ active: true, flow: flows[flowIndex]!, flows, flowIndex, steps: [], step: 1 }),
    });
  }

  it('offers next/previous/switch only once there is somewhere else to go', () => {
    const one = presenting(0, ['Checkout']);
    expect(commandsFor(one).map((c) => c.id)).not.toContain('flow-next');

    const many = presenting(0, ['Checkout', 'Refund']);
    expect(commandsFor(many).map((c) => c.id)).toEqual(expect.arrayContaining(['flow-next', 'flow-previous', 'flow-switch']));
  });

  it('names the destination, and says plainly when there is not one', () => {
    const first = presenting(0, ['Checkout', 'Refund']);
    const commands = commandsFor(first);
    expect(commands.find((c) => c.id === 'flow-next')!.hint).toBe('Next: Refund');
    expect(commands.find((c) => c.id === 'flow-previous')!.hint).toBe('At the first flow');

    const last = presenting(1, ['Checkout', 'Refund']);
    expect(commandsFor(last).find((c) => c.id === 'flow-next')!.hint).toBe('At the last flow');
  });

  it('marks the flow being presented in the switch list', () => {
    const ctx = presenting(1, ['Checkout', 'Refund']);
    const stage = commandsFor(ctx).find((c) => c.id === 'flow-switch')!.run(ctx);
    const options = stage && 'options' in stage ? stage.options : [];
    expect(options.map((o) => o.hint)).toEqual(['Flow 1 · 0 steps', 'Current']);
  });
});

describe('commandsFor — present mode is navigation only', () => {
  beforeEach(reset);

  const MUTATING = /^(add-|delete|duplicate|group|ungroup|align|distribute|connect|reverse|reconnect|edge-|flow-new|undo|redo|select-all|export)/;

  it('never lists a command that could change the document', () => {
    useEditorStore.getState().setMode('present');
    const list = ids(stubContext({ playback: stubPlayback({ canStart: true }) }));
    expect(list.some((id) => MUTATING.test(id))).toBe(false);
    expect(list).toContain('present-exit');
    expect(list).toContain('fit');
    expect(list).toContain('present-flow');
  });

  it('lists step navigation while a flow is playing', () => {
    const state = useEditorStore.getState();
    state.createFlow('Checkout');
    state.setMode('present');
    const playback = stubPlayback({
      active: true,
      canStart: true,
      flow: useEditorStore.getState().document.flows[0]!,
      step: 1,
      steps: [],
    });
    const ctx = stubContext({ playback });
    const list = ids(ctx);
    expect(list).toEqual(expect.arrayContaining(['step-next', 'step-previous', 'step-go-to', 'fit', 'present-exit']));
    commandsFor(ctx).find((command) => command.id === 'step-next')!.run(ctx);
    expect(playback.next).toHaveBeenCalledOnce();
  });
});

describe('commandsFor — a shared (read-only) diagram offers nothing that edits', () => {
  beforeEach(reset);

  const shared = () => stubContext({ ui: { ...useUiStore.getState(), readOnly: { sharedTitle: 'Shared' } } });
  // Every family of edit the editable lists hold, so a command slipping past the allowlist shows.
  const MUTATING = /^(add-|attach-|recolour|starter-|try-example|delete|duplicate|cut|paste|undo|redo|group|ungroup|align|distribute|connect|edit-text|text-|bring-|send-|edge-|flow-(new|trace|start)|open-point-add|view-level|arrange|tidy|find-replace|fit-shapes|accept-continuation|remove-dead)/;

  function seed() {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const db = state.addNode({ type: 'database', x: 300, y: 0, text: 'Ledger' });
    const edge = state.connect(api.id, db.id)!;
    state.createFlow('Checkout');
    return { api, db, edge };
  }

  it('lists only read-safe commands — with nothing, one shape, one connector or several selected', () => {
    const { api, db, edge } = seed();
    for (const selection of [
      { nodes: [], edges: [] },
      { nodes: [api.id], edges: [] },
      { nodes: [], edges: [edge.id] },
      { nodes: [api.id, db.id], edges: [edge.id] },
    ]) {
      useEditorStore.getState().setSelection(selection);
      const list = ids(shared());
      expect(list.filter((id) => MUTATING.test(id))).toEqual([]);
      expect(list.every((id) => isReadSafe({ id }))).toBe(true);
      expect(list).toEqual(expect.arrayContaining(['fit', 'present', 'export', 'copy-image', 'settings', 'outline']));
    }
  });

  it('keeps the editable list whole outside a shared diagram', () => {
    seed();
    expect(ids(stubContext())).toEqual(expect.arrayContaining(['add-service', 'flow-new', 'paste', 'arrange']));
  });

  it('a right-click menu keeps only read-safe rows, with no "Add here" grid and no stray separators', () => {
    const { api, edge } = seed();
    useEditorStore.getState().setSelection({ nodes: [api.id], edges: [] });
    const ctx = shared();
    for (const target of [{ kind: 'pane' }, { kind: 'node', id: api.id }, { kind: 'edge', id: edge.id }] as const) {
      const menu = readSafeMenu(contextMenuCommandsFor(ctx, target, { x: 0, y: 0 }));
      expect(menuItemsOf(menu).every((item) => isReadSafe(item.command))).toBe(true);
      expect(menu.some((entry) => entry.type === 'grid')).toBe(false);
      const withoutHeader = menu.filter((entry) => entry.type !== 'header');
      expect(withoutHeader[0]?.type).not.toBe('separator');
      expect(withoutHeader.at(-1)?.type).not.toBe('separator');
      expect(menu.some((entry, index) => entry.type === 'separator' && menu[index + 1]?.type === 'separator')).toBe(false);
    }
    const pane = menuItemsOf(readSafeMenu(contextMenuCommandsFor(ctx, { kind: 'pane' }, { x: 0, y: 0 })));
    // Appearance is read-safe (the registry's own list): a shared copy may still change how it looks.
    expect(pane.map((item) => item.command.id)).toEqual(['select-all', 'fit', 'appearance']);
  });
});

describe('Connect to… → New …', () => {
  beforeEach(reset);

  it('lands beside the source where there is room, never on a neighbour already there', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, width: 176, height: 68, text: 'API' });
    // Exactly where a fixed "120px to the right" put the new shape.
    const neighbour = state.addNode({ type: 'service', x: 296, y: 0, width: 176, height: 68, text: 'Billing' });
    useEditorStore.getState().setSelection({ nodes: [api.id], edges: [] });
    const ctx = stubContext();
    const stage = commandsFor(ctx).find((command) => command.id === 'connect-to')!.run(ctx);
    if (!isStage(stage)) throw new Error('Connect to… should open a picker');
    stage.options.find((option) => option.id === 'connect-new:service')!.run(stubContext());
    const { nodes, edges } = useEditorStore.getState().document;
    const created = nodes.find((node) => node.id !== api.id && node.id !== neighbour.id)!;
    const overlaps = created.x < neighbour.x + neighbour.width && created.x + created.width > neighbour.x &&
      created.y < neighbour.y + neighbour.height && created.y + created.height > neighbour.y;
    expect(overlaps).toBe(false);
    expect(edges.some((edge) => edge.source === api.id && edge.target === created.id)).toBe(true);
  });

  it('creates nothing when the source was deleted after the picker opened', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    state.setSelection({ nodes: [api.id], edges: [] });
    const ctx = stubContext();
    const stage = commandsFor(ctx).find((command) => command.id === 'connect-to')!.run(ctx);
    if (!isStage(stage)) throw new Error('Connect to… should open a picker');
    const fresh = stage.options.find((option) => option.id.startsWith('connect-new:'))!;
    // Gone before the option runs: the selection still names it, so Delete takes it.
    useEditorStore.getState().deleteSelection();
    fresh.run(stubContext());
    expect(useEditorStore.getState().document.nodes).toHaveLength(0);
  });
});

describe('commandsFor — contextual (8.2)', () => {
  beforeEach(reset);

  const stageOf = (ctx: CommandContext, id: string) => {
    const result = commandsFor(ctx).find((command) => command.id === id)!.run(ctx);
    if (!result || !('options' in result)) throw new Error(`${id} did not return a stage`);
    return result;
  };

  it('one node: connect, edit, attach, clipboard, z-order, spotlight, group, delete — and creation stays available', () => {
    const node = useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
    const list = ids(stubContext());
    expect(list.slice(0, 25)).toEqual([
      'connect-to',
      'edit-text',
      'look-inside',
      'attach-note',
      'attach-code',
      'add-data-store',
      'spotlight',
      'duplicate',
      'copy',
      'cut',
      'bring-to-front',
      'bring-forward',
      'send-backward',
      'send-to-back',
      // Wrapping one shape starts a boundary around it.
      'group',
      'group-as-vpc',
      'group-as-public-subnet',
      'group-as-private-subnet',
      'group-as-zone',
      'group-as-cluster',
      'group-as-region',
      'group-as-account',
      'group-as-namespace',
      'group-as-runtime',
      'turn-into-database',
    ]);
    // Every other shape it could become, then Delete.
    expect(list.slice(25, 29)).toEqual(['turn-into-queue', 'turn-into-actor', 'turn-into-component', 'delete']);
    expect(list).toContain('add-service');
    expect(list).not.toContain('flow-start-here');
  });

  it('a selected Text node gets a staged "Text role…" command and Bold/Italic toggles', () => {
    const node = useEditorStore.getState().addNode({ type: 'text', x: 0, y: 0, text: 'order-service' });
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
    const list = ids(stubContext());
    expect(list).toEqual(expect.arrayContaining(['text-role', 'text-toggle-bold', 'text-toggle-italic']));

    const ctx = stubContext();
    const stage = stageOf(ctx, 'text-role');
    expect(stage.prompt).toBe('Text role');
    expect(stage.options.map((o) => o.title)).toEqual(['Body', 'Label', 'Heading', 'Title', 'Technical']);
    expect(stage.options.find((o) => o.title === 'Body')!.hint).toBe('Current');
    expect(stage.options.find((o) => o.title === 'Heading')!.hint).toBeUndefined();

    stage.options.find((o) => o.title === 'Heading')!.run(ctx);
    expect(useEditorStore.getState().document.nodes[0]!.textRole).toBe('heading');

    const bold = commandsFor(ctx).find((c) => c.id === 'text-toggle-bold')!;
    expect(bold.title).toBe('Bold');
    bold.run(ctx);
    expect(useEditorStore.getState().document.nodes[0]!.textBold).toBe(true);
    const boldAgain = commandsFor(stubContext()).find((c) => c.id === 'text-toggle-bold')!;
    expect(boldAgain.title).toBe('Remove bold');
    boldAgain.run(stubContext());
    // Off is the field gone, as a file keeps it: `false` was a value a reload and a collaborator dropped.
    expect('textBold' in useEditorStore.getState().document.nodes[0]!).toBe(false);

    const italic = commandsFor(stubContext()).find((c) => c.id === 'text-toggle-italic')!;
    italic.run(stubContext());
    expect(useEditorStore.getState().document.nodes[0]!.textItalic).toBe(true);
  });

  it('a non-Text node never gets the text-only commands', () => {
    const node = useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
    const list = ids(stubContext());
    expect(list).not.toEqual(expect.arrayContaining(['text-role', 'text-toggle-bold', 'text-toggle-italic']));
  });

  it('Connect to… lists every other node, never the source or a boundary it stands in, then create-and-connect options', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const ledger = state.addNode({ type: 'database', x: 300, y: 0, text: 'Ledger' });
    state.addNode({ type: 'group', x: -50, y: -50, width: 800, height: 400, text: 'Payments' });
    state.setSelection({ nodes: [api.id], edges: [] });
    const ctx = stubContext();
    const stage = stageOf(ctx, 'connect-to');
    expect(stage.prompt).toBe('Connect to');
    // Nothing attached to the API yet: a chain is starting, so the new shapes lead
    // (S, ⌘K, Enter, Enter makes a connected Service) and the existing ones follow.
    expect(stage.options.map((o) => o.title)).toEqual([
      'New Service',
      'New Data Store',
      'New Queue',
      'New Actor',
      'New Component',
      'Ledger',
    ]);

    stage.options.find((o) => o.title === 'Ledger')!.run(ctx);
    const edges = useEditorStore.getState().document.edges;
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ source: api.id, target: ledger.id });
    expect(useEditorStore.getState().selection.edges).toEqual([edges[0]!.id]);

    // Once it has a connector the existing shapes lead again, the way they always did.
    state.setSelection({ nodes: [api.id], edges: [] });
    expect(stageOf(stubContext(), 'connect-to').options.map((o) => o.title).slice(0, 2)).toEqual(['Ledger', 'New Service']);
  });

  it('Connect to… → New Queue creates the node to the right of the source, connects, and selects it', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 100, y: 100, text: 'API' });
    state.setSelection({ nodes: [api.id], edges: [] });
    const ctx = stubContext();
    const stage = stageOf(ctx, 'connect-to');
    stage.options.find((o) => o.title === 'New Queue')!.run(ctx);
    const after = useEditorStore.getState();
    const queue = after.document.nodes.find((n) => n.type === 'queue')!;
    expect(queue.x).toBeGreaterThan(api.x + api.width);
    expect(after.document.edges[0]).toMatchObject({ source: api.id, target: queue.id });
    expect(after.selection.nodes).toEqual([queue.id]);
  });

  it('Start flow here appears only with an outgoing connector; one connector starts immediately', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const db = state.addNode({ type: 'database', x: 300, y: 0, text: 'DB' });
    const edge = state.connect(api.id, db.id)!;
    state.setSelection({ nodes: [db.id], edges: [] });
    expect(ids(stubContext())).not.toContain('flow-start-here');
    state.setSelection({ nodes: [api.id], edges: [] });
    const ctx = stubContext();
    expect(commandsFor(ctx).find((c) => c.id === 'flow-start-here')!.run(ctx)).toBeUndefined();
    const after = useEditorStore.getState();
    expect(after.document.flows).toHaveLength(1);
    expect(after.document.flows[0]!.steps[0]!.edgeId).toBe(edge.id);
    expect(after.selectedFlowId).toBe(after.document.flows[0]!.id);
  });

  it('Start flow here with several outgoing connectors asks which one', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const db = state.addNode({ type: 'database', x: 300, y: 0, text: 'DB' });
    const q = state.addNode({ type: 'queue', x: 300, y: 200, text: 'Events' });
    state.connect(api.id, db.id);
    state.connect(api.id, q.id);
    state.setSelection({ nodes: [api.id], edges: [] });
    const stage = stageOf(stubContext(), 'flow-start-here');
    expect(stage.options.map((o) => o.title)).toEqual(['API → DB', 'API → Events']);
  });

  it('one connector: relationship, kind, async, response, reverse, reconnect, add to flow, spotlight, edit, delete', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const db = state.addNode({ type: 'database', x: 300, y: 0, text: 'DB' });
    const other = state.addNode({ type: 'queue', x: 300, y: 300, text: 'Q' });
    const edge = state.connect(api.id, db.id)!;
    state.setSelection({ nodes: [], edges: [edge.id] });
    const ctx = stubContext();
    expect(ids(ctx).slice(0, 13)).toEqual([
      'edge-semantic', 'edge-kind', 'edge-async', 'edge-response', 'edge-route-direct', 'edge-pin-ends', 'edge-reverse',
      'edge-reconnect-source', 'edge-reconnect-target', 'edge-add-to-flow', 'spotlight', 'edit-text', 'delete',
    ]);
    // A lone connector is not part of any fan, so there is nothing to convert.
    expect(ids(ctx)).not.toContain('edge-convert-to-junction');

    const semantics = stageOf(ctx, 'edge-semantic');
    expect(semantics.options.at(-1)!.title).toBe('None');
    semantics.options.find((o) => o.title === 'publishes to')!.run(ctx);
    expect(useEditorStore.getState().document.edges[0]!.semantic).toBe('publishes');

    const kinds = stageOf(ctx, 'edge-kind');
    kinds.options.find((o) => o.title === 'Retry')!.run(ctx);
    expect(useEditorStore.getState().document.edges[0]!.kind).toBe('retry');

    // Reconnect never offers either endpoint the connector is already on — the other end
    // would only make a self-loop, which `reconnectEdge` refuses.
    const targets = stageOf(ctx, 'edge-reconnect-target');
    expect(targets.options.map((o) => o.title)).toEqual(['Q']);
    targets.options[0]!.run(ctx);
    expect(useEditorStore.getState().document.edges[0]!.target).toBe(other.id);

    commandsFor(ctx).find((c) => c.id === 'edge-reverse')!.run(ctx);
    expect(useEditorStore.getState().document.edges[0]).toMatchObject({ source: other.id, target: api.id });
  });

  it('Add to flow… lists flows it is not in yet, plus New flow', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const db = state.addNode({ type: 'database', x: 300, y: 0, text: 'DB' });
    const edge = state.connect(api.id, db.id)!;
    const checkout = state.createFlow('Checkout')!;
    state.createFlow('Refund');
    state.addEdgeToFlow(checkout, edge.id);
    state.setSelection({ nodes: [], edges: [edge.id] });
    const ctx = stubContext();
    const stage = stageOf(ctx, 'edge-add-to-flow');
    expect(stage.options.map((o) => o.title)).toEqual(['Refund', 'New flow']);
    stage.options[1]!.run(ctx);
    expect(useEditorStore.getState().document.flows).toHaveLength(3);
  });

  it('Add to flow… leaves out full flows, and New flow once the flow cap is reached', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    const db = state.addNode({ type: 'database', x: 300, y: 0, text: 'DB' });
    const edge = state.connect(api.id, db.id)!;
    const fullSteps = Array.from({ length: LIMITS.maxStepsPerFlow }, (_, i) => ({ id: `s${i}`, edgeId: `x${i}` }));
    const flows = Array.from({ length: LIMITS.maxFlows }, (_, i) => ({
      id: `f${i}`,
      title: `Flow ${i}`,
      steps: i === 0 ? [] : fullSteps,
    }));
    useEditorStore.setState((s) => ({ document: { ...s.document, flows } as typeof s.document }));
    useEditorStore.getState().setSelection({ nodes: [], edges: [edge.id] });

    const ctx = stubContext();
    expect(ids(ctx)).not.toContain('flow-new');
    expect(stageOf(ctx, 'edge-add-to-flow').options.map((o) => o.title)).toEqual(['Flow 0']);
  });

  it('multi-selection: group, align, distribute (≥3), spotlight, duplicate, export selection, delete', () => {
    const state = useEditorStore.getState();
    const a = state.addNode({ type: 'service', x: 0, y: 0 });
    const b = state.addNode({ type: 'service', x: 300, y: 40 });
    state.setSelection({ nodes: [a.id, b.id], edges: [] });
    let list = ids(stubContext());
    expect(list).toEqual(
      expect.arrayContaining([
        'group',
        'align-left',
        'align-center-y',
        'spotlight',
        'duplicate',
        'copy',
        'cut',
        'bring-to-front',
        'send-to-back',
        'export-selection',
        'delete',
      ]),
    );
    expect(list).not.toContain('distribute-x');
    expect(list).not.toContain('ungroup');
    // No single-step Bring Forward/Send Backward for a multi-selection — only the two extremes.
    expect(list).not.toContain('bring-forward');
    expect(list).not.toContain('send-backward');

    const c = state.addNode({ type: 'service', x: 600, y: 0 });
    state.setSelection({ nodes: [a.id, b.id, c.id], edges: [] });
    list = ids(stubContext());
    expect(list).toContain('distribute-x');

    const ctx = stubContext();
    commandsFor(ctx).find((command) => command.id === 'align-top')!.run(ctx);
    expect(new Set(useEditorStore.getState().document.nodes.map((n) => n.y)).size).toBe(1);

    commandsFor(ctx).find((command) => command.id === 'export-selection')!.run(ctx);
    expect(useUiStore.getState().exportOpen).toBe(true);
    expect(useUiStore.getState().exportSelectionRequested).toBe(true);
  });

  it('an edges-only multi-selection has nothing node-shaped to duplicate/copy/cut/reorder/export', () => {
    const state = useEditorStore.getState();
    const a = state.addNode({ type: 'service', x: 0, y: 0 });
    const b = state.addNode({ type: 'database', x: 300, y: 0 });
    const c = state.addNode({ type: 'queue', x: 0, y: 300 });
    const e1 = state.connect(a.id, b.id)!;
    const e2 = state.connect(a.id, c.id)!;
    state.setSelection({ nodes: [], edges: [e1.id, e2.id] });
    const list = ids(stubContext());
    expect(list).toContain('spotlight');
    expect(list).toContain('delete');
    for (const id of ['duplicate', 'copy', 'cut', 'bring-to-front', 'send-to-back', 'export-selection', 'group']) {
      expect(list).not.toContain(id);
    }
  });
});

describe('commandsFor — Queue reliability commands (Add Consumer / Add DLQ)', () => {
  beforeEach(reset);

  function select(id: string) {
    useEditorStore.getState().setSelection({ nodes: [id], edges: [] });
  }

  it('a plain Queue offers both Add Consumer and Add DLQ', () => {
    const q = useEditorStore.getState().addNode({ type: 'queue', x: 0, y: 0 });
    select(q.id);
    const list = ids(stubContext());
    expect(list).toContain('add-consumer');
    expect(list).toContain('add-dead-letter-queue');
    expect(list).not.toContain('remove-dead-letter-queue');
  });

  it('a Topic offers neither — failure handling belongs to a subscription path Draft Canvas does not model yet', () => {
    const topic = useEditorStore.getState().addNode({ type: 'queue', queueKind: 'topic', x: 0, y: 0 });
    select(topic.id);
    const list = ids(stubContext());
    expect(list).not.toContain('add-consumer');
    expect(list).not.toContain('add-dead-letter-queue');
    expect(list).not.toContain('remove-dead-letter-queue');
  });

  it('a Stream offers Add Consumer but not Add DLQ — a stream never dead-letters itself, its consumers do', () => {
    // A Stream is its own `categoryOf` category now (not folded into `queue`), so the consumer gate
    // has to name it explicitly — this is the test that catches a gate that only knows `queue`.
    const stream = useEditorStore.getState().addNode({ type: 'queue', queueKind: 'stream', x: 0, y: 0 });
    select(stream.id);
    const list = ids(stubContext());
    expect(list).toContain('add-consumer');
    expect(list).not.toContain('add-dead-letter-queue');
    expect(list).not.toContain('remove-dead-letter-queue');
  });

  it('a generated DLQ node offers Add Consumer but never a DLQ of its own', () => {
    const state = useEditorStore.getState();
    const q = state.addNode({ type: 'queue', x: 0, y: 0 });
    state.addDeadLetterQueue(q.id);
    const dlq = useEditorStore.getState().document.nodes.find((n) => n.deliveryRole === 'dead-letter')!;
    select(dlq.id);
    const list = ids(stubContext());
    expect(list).toContain('add-consumer');
    expect(list).not.toContain('add-dead-letter-queue');
    expect(list).not.toContain('remove-dead-letter-queue');
  });

  it('a Queue that already has a DLQ offers Remove DLQ instead of Add DLQ', () => {
    const state = useEditorStore.getState();
    const q = state.addNode({ type: 'queue', x: 0, y: 0 });
    state.addDeadLetterQueue(q.id);
    select(q.id);
    const list = ids(stubContext());
    expect(list).toContain('remove-dead-letter-queue');
    expect(list).not.toContain('add-dead-letter-queue');
  });

  it('running "Add DLQ" from the command list actually creates the companion', () => {
    const q = useEditorStore.getState().addNode({ type: 'queue', x: 0, y: 0 });
    select(q.id);
    const ctx = stubContext();
    commandsFor(ctx).find((command) => command.id === 'add-dead-letter-queue')!.run(ctx);
    expect(useEditorStore.getState().document.nodes).toHaveLength(2);
  });

  it('a Topic offers Add Subscriber, a plain Queue and a Stream do not', () => {
    const topic = useEditorStore.getState().addNode({ type: 'queue', queueKind: 'topic', x: 0, y: 0 });
    select(topic.id);
    expect(ids(stubContext())).toContain('add-subscriber');

    const q = useEditorStore.getState().addNode({ type: 'queue', x: 0, y: 0 });
    select(q.id);
    expect(ids(stubContext())).not.toContain('add-subscriber');

    const stream = useEditorStore.getState().addNode({ type: 'queue', queueKind: 'stream', x: 0, y: 0 });
    select(stream.id);
    expect(ids(stubContext())).not.toContain('add-subscriber');
  });

  it('running "Add Subscriber" creates a fanned-out Queue in one undo step', () => {
    const topic = useEditorStore.getState().addNode({ type: 'queue', queueKind: 'topic', x: 0, y: 0 });
    select(topic.id);
    const ctx = stubContext();
    commandsFor(ctx).find((command) => command.id === 'add-subscriber')!.run(ctx);
    const state = useEditorStore.getState();
    expect(state.document.nodes).toHaveLength(2);
    const subscriber = state.document.nodes.find((n) => n.id !== topic.id)!;
    expect(subscriber.type).toBe('queue');
    expect(state.document.edges).toMatchObject([{ source: topic.id, target: subscriber.id, semantic: 'fansOut' }]);
    expect(state.selection.nodes).toEqual([subscriber.id]);
    state.undo();
    expect(useEditorStore.getState().document.nodes).toHaveLength(1);
    expect(useEditorStore.getState().document.edges).toHaveLength(0);
  });

  it('Add Subscriber is repeatable — a topic can fan out to several queues', () => {
    const topic = useEditorStore.getState().addNode({ type: 'queue', queueKind: 'topic', x: 0, y: 0 });
    select(topic.id);
    const ctx = stubContext();
    commandsFor(ctx).find((command) => command.id === 'add-subscriber')!.run(ctx);
    select(topic.id);
    commandsFor(ctx).find((command) => command.id === 'add-subscriber')!.run(ctx);
    const state = useEditorStore.getState();
    expect(state.document.nodes).toHaveLength(3);
    expect(state.document.edges).toHaveLength(2);
  });
});

/**
 * The primary popover's quick-actions row (`ElementInspectorPopover`) sources its 0-3 shape-native
 * buttons from `primaryCommandsFor` — the same commands (same ids/`run`) `nodeCommands` would
 * include, computed directly rather than filtered from the full palette/context-menu list. These
 * tests pin exactly which kinds get a primary row today and that it stays declarative (no shape
 * gets more than the handful of actions the audit called out).
 */
describe('primaryCommandsFor — primary popover quick actions', () => {
  beforeEach(reset);

  const primaryIds = (node: { id: string }) =>
    primaryCommandsFor(stubContext(), useEditorStore.getState().document.nodes.find((n) => n.id === node.id)!).map(
      (command) => command.id,
    );

  it('a plain Queue with no DLQ offers Add Consumer + Add DLQ', () => {
    const q = useEditorStore.getState().addNode({ type: 'queue', x: 0, y: 0 });
    expect(primaryIds(q)).toEqual(['add-consumer', 'add-dead-letter-queue']);
  });

  it('a Queue that already has a DLQ offers Add Consumer + Remove DLQ', () => {
    const state = useEditorStore.getState();
    const q = state.addNode({ type: 'queue', x: 0, y: 0 });
    state.addDeadLetterQueue(q.id);
    expect(primaryIds(q)).toEqual(['add-consumer', 'remove-dead-letter-queue']);
  });

  it('a Topic offers only Add Subscriber', () => {
    const topic = useEditorStore.getState().addNode({ type: 'queue', queueKind: 'topic', x: 0, y: 0 });
    expect(primaryIds(topic)).toEqual(['add-subscriber']);
  });

  it('a Stream offers only Add Consumer — never a DLQ of its own', () => {
    const stream = useEditorStore.getState().addNode({ type: 'queue', queueKind: 'stream', x: 0, y: 0 });
    expect(primaryIds(stream)).toEqual(['add-consumer']);
  });

  it('a Group offers only Ungroup', () => {
    const group = useEditorStore.getState().addNode({ type: 'group', x: 0, y: 0, width: 400, height: 300 });
    expect(primaryIds(group)).toEqual(['ungroup']);
  });

  it('a Service that owns data offers Add Data Store; a Gateway offers Add Service; every Service can be looked inside', () => {
    const state = useEditorStore.getState();
    for (const serviceKind of ['generic', 'api', 'worker'] as const) {
      const service = state.addNode({ type: 'service', serviceKind, x: 0, y: 0 });
      // Drawing what this service talks to comes first; going inside it is the quieter move until
      // there is actually something in there (see `primaryCommandsFor`).
      expect(primaryIds(service)).toEqual(['add-data-store', 'look-inside']);
    }
    const gateway = state.addNode({ type: 'service', serviceKind: 'gateway', x: 0, y: 0 });
    expect(primaryIds(gateway)).toEqual(['add-routed-service', 'look-inside']);
    // An external system's storage isn't ours to draw; a scheduler fires jobs, it doesn't persist.
    // Both can still be opened up — someone else's system has insides too.
    for (const serviceKind of ['external', 'scheduler'] as const) {
      const service = state.addNode({ type: 'service', serviceKind, x: 0, y: 0 });
      expect(primaryIds(service)).toEqual(['look-inside']);
    }
  });

  it('leads with Look inside once a shape actually has something in it', () => {
    const state = useEditorStore.getState();
    const service = state.addNode({ type: 'service', x: 0, y: 0 });
    state.enterInside(service.id);
    state.addNode({ type: 'component', x: 0, y: 0 });
    state.exitTo(0);
    const filled = useEditorStore.getState().document.nodes.find((node) => node.id === service.id)!;
    expect(primaryIds(filled)).toEqual(['look-inside', 'add-data-store']);
  });

  it('kinds with no dedicated shape-native command offer nothing — a graceful empty row', () => {
    const state = useEditorStore.getState();
    const actor = state.addNode({ type: 'actor', x: 0, y: 0 });
    const note = state.addNode({ type: 'note', x: 0, y: 0 });
    for (const node of [actor, note]) {
      expect(primaryIds(node)).toEqual([]);
    }
  });

  it('a Data Store offers the copy a store most often gets, and nothing else new on any other shape', () => {
    const state = useEditorStore.getState();
    const database = state.addNode({ type: 'database', x: 0, y: 0 });
    expect(primaryIds(database)).toEqual(['add-replica']);
    // A standby or a peer is in the shape's menu and the palette: no Service or Queue gains a tile.
    const service = state.addNode({ type: 'service', serviceKind: 'external', x: 200, y: 0 });
    expect(primaryIds(service)).toEqual(['look-inside']);
  });

  it('offers a replica, a standby or a peer only of what can have one, each opening a preview and changing nothing', () => {
    const state = useEditorStore.getState();
    const database = state.addNode({ type: 'database', x: 0, y: 0, text: 'Orders DB' });
    const service = state.addNode({ type: 'service', x: 300, y: 0, text: 'Checkout' });
    const note = state.addNode({ type: 'note', x: 600, y: 0 });
    const offered = (id: string) => {
      state.setSelection({ nodes: [id], edges: [] });
      return ids(stubContext()).filter((command) => command.startsWith('add-replica') || command.startsWith('add-standby') || command.startsWith('add-peer'));
    };
    expect(offered(database.id)).toEqual(['add-replica', 'add-standby', 'add-peer']);
    expect(offered(service.id)).toEqual(['add-standby', 'add-peer']);
    expect(offered(note.id)).toEqual([]);
    state.setSelection({ nodes: [database.id], edges: [] });
    const before = useEditorStore.getState().document;
    void commandsFor(stubContext()).find((command) => command.id === 'add-replica')!.run(stubContext());
    expect(useEditorStore.getState().document).toBe(before);
    expect(useUiStore.getState().composePreview).toMatchObject({ as: 'replica', of: [database.id] });
    useUiStore.getState().setComposePreview(null);
  });

  it('a Junction offers a link to start, and the way to where it continues once it has one', () => {
    const state = useEditorStore.getState();
    const junction = state.addNode({ type: 'ellipse', x: 0, y: 0 });
    expect(primaryIds(junction)).toEqual(['junction-add-counterpart']);
    const counterpart = state.addJunctionCounterpart(junction.id, { x: 900, y: 400 });
    expect(counterpart).not.toBeNull();
    expect(primaryIds(junction)).toEqual(['junction-follow', 'junction-add-counterpart']);
    // Reading a shared diagram: following is the only thing left, and it changes nothing.
    const shared = stubContext({ ui: { ...useUiStore.getState(), readOnly: { sharedTitle: 'Shared' } } });
    const linked = useEditorStore.getState().document.nodes.find((n) => n.id === junction.id)!;
    expect(primaryCommandsFor(shared, linked).map((command) => command.id)).toEqual(['junction-follow']);
    expect(isReadSafe({ id: 'junction-follow' })).toBe(true);
    expect(isReadSafe({ id: 'junction-add-counterpart' })).toBe(false);
  });
});

/**
 * Architecture Starters reach the palette as ordinary commands. What is worth pinning is the
 * search behaviour: a starter has to answer to how people actually say its name, without ever
 * taking a word that already belongs to a shape.
 */
describe('architecture starters', () => {
  beforeEach(async () => {
    reset();
    await seedGallery();
  });

  const top = (query: string) => rank(query, commandsFor(stubContext()))[0]!.entry.id;

  it('offers one row per starter, under Architectures then Data Architectures then Patterns, each with a one-line description', () => {
    const starters = commandsFor(stubContext()).filter(
      (command) => command.group === 'starter' || command.group === 'data' || command.group === 'pattern',
    );
    expect(starters.map((command) => command.id)).toEqual(STARTER_IDS.map((id) => `starter-${id}`));
    for (const command of starters) {
      expect(command.hint).toBeTruthy();
      expect(command.title).not.toMatch(/template/i);
    }
    // The three headers stay contiguous: every architecture precedes every data architecture,
    // which precedes every pattern.
    const groups = starters.map((command) => command.group);
    expect(groups.lastIndexOf('starter')).toBeLessThan(groups.indexOf('data'));
    expect(groups.lastIndexOf('data')).toBeLessThan(groups.indexOf('pattern'));
    expect(starters.filter((command) => command.group === 'data').map((command) => command.id)).toEqual([
      'starter-medallion',
      'starter-kappa',
      'starter-cdc',
    ]);
    expect(starters.filter((command) => command.group === 'pattern').map((command) => command.id)).toEqual([
      'starter-saga-orchestration',
      'starter-saga-choreography',
      'starter-transactional-outbox',
    ]);
  });

  it.each([
    ['monolith', 'monolith'],
    ['monolithic', 'monolith'],
    ['modular monolith', 'modular-monolith'],
    ['modular architecture', 'modular-monolith'],
    ['modules', 'modular-monolith'],
    ['microservices', 'microservices'],
    ['microservice', 'microservices'],
    ['distributed services', 'microservices'],
    ['event driven', 'event-driven'],
    ['event-driven', 'event-driven'],
    ['events', 'event-driven'],
    ['event architecture', 'event-driven'],
    ['pub sub', 'event-driven'],
    ['messaging', 'event-driven'],
    ['hexagonal', 'hexagonal'],
    ['ports and adapters', 'hexagonal'],
    ['ports adapters', 'hexagonal'],
    ['hex architecture', 'hexagonal'],
    ['clean-ish architecture', 'hexagonal'],
    ['bff', 'bff'],
    ['backend for frontend', 'bff'],
    ['cqrs', 'cqrs'],
    ['command query', 'cqrs'],
    ['read model', 'cqrs'],
    ['saga orchestration', 'saga-orchestration'],
    ['orchestrator', 'saga-orchestration'],
    ['compensation', 'saga-orchestration'],
    ['distributed transaction', 'saga-orchestration'],
    ['saga choreography', 'saga-choreography'],
    ['choreography', 'saga-choreography'],
    ['no orchestrator', 'saga-choreography'],
    ['outbox', 'transactional-outbox'],
    ['dual write', 'transactional-outbox'],
    ['medallion', 'medallion'],
    ['medallion architecture', 'medallion'],
    ['bronze silver gold', 'medallion'],
    ['lakehouse', 'medallion'],
    ['data lake', 'medallion'],
    ['kappa', 'kappa'],
    ['kappa architecture', 'kappa'],
    ['materialized view', 'kappa'],
    ['durable log', 'kappa'],
    ['log replay', 'kappa'],
    ['cdc', 'cdc'],
    ['change data capture', 'cdc'],
    ['change stream', 'cdc'],
    ['debezium', 'cdc'],
  ])('"%s" leads with the %s starter', (query, id) => {
    expect(top(query)).toBe(`starter-${id}`);
  });

  it('"saga" leads with the two saga starters, side by side', () => {
    const ids = rank('saga', commandsFor(stubContext()))
      .slice(0, 2)
      .map((entry) => entry.entry.id)
      .sort();
    expect(ids).toEqual(['starter-saga-choreography', 'starter-saga-orchestration']);
  });

  it.each([
    ['serv', 'add-service'],
    ['service', 'add-service'],
    ['db', 'add-database'],
    ['data store', 'add-database'],
    ['queue', 'add-queue'],
    ['topic', 'add-queue'],
    ['note', 'add-note'],
    ['code', 'add-code'],
    ['actor', 'add-actor'],
    ['boundary', 'add-boundary'],
  ])('never takes "%s" away from %s', (query, id) => {
    expect(top(query)).toBe(id);
  });

  // "tls" led with Add Reverse Proxy, for its keyword "tls termination", over Add TLS Certificate,
  // and "firewall" with Add WAF over Add Firewall: a keyword typed from its start earns a bonus an
  // "Add …" title cannot. A command that has always meant the word (Add Queue for "topic") may
  // still lead; another shape-by-name may not, unless its own name starts with what was typed.
  it('never gives a shape\'s name, or its first word, to another shape that only has it as a keyword', () => {
    const commands = commandsFor(stubContext());
    const taken: string[] = [];
    for (const preset of CONCEPT_PRESETS) {
      const name = preset.label.toLowerCase();
      for (const query of new Set([name, name.split(' ')[0]!])) {
        if (query.length < 3) continue;
        const first = rank(query, commands)[0]!.entry;
        const firstName = first.title.replace(/^Add /, '').toLowerCase();
        if (first.id !== `add-${preset.id}` && first.id.startsWith('add-concept:') && !firstName.startsWith(query)) {
          taken.push(`"${query}" leads with ${first.title}, not Add ${preset.label}`);
        }
      }
    }
    expect(taken).toEqual([]);
  });

  it.each([
    ['tls', 'Add TLS Certificate', 'Add Reverse Proxy'],
    ['firewall', 'Add Firewall', 'Add WAF'],
    ['sidecar', 'Add Sidecar', 'Add Pod'],
  ])('"%s" leads with %s and still lists %s', (query, first, also) => {
    const titles = rank(query, commandsFor(stubContext())).map((row) => row.entry.title);
    expect(titles[0]).toBe(first);
    expect(titles).toContain(also);
  });

  it('a selected service\'s own continuations never take "data store" or "service" away from creation', () => {
    const state = useEditorStore.getState();
    const gateway = state.addNode({ type: 'service', serviceKind: 'gateway', x: 0, y: 0 });
    state.setSelection({ nodes: [gateway.id], edges: [] });
    expect(top('service')).toBe('add-service');
    const api = state.addNode({ type: 'service', serviceKind: 'api', x: 0, y: 300 });
    state.setSelection({ nodes: [api.id], edges: [] });
    expect(top('data store')).toBe('add-database');
    expect(top('connect data store')).toBe('add-data-store');
  });

  it('inserts the architecture and moves the camera onto it', async () => {
    const ctx = stubContext();
    commandsFor(ctx).find((command) => command.id === 'starter-microservices')!.run(ctx);
    // The file comes from the downloaded gallery's cache, so the insert lands a moment later.
    await vi.waitFor(() => expect(useEditorStore.getState().document.nodes).toHaveLength(14));
    expect(useEditorStore.getState().selection.nodes).toHaveLength(14);
    // The command context's `document` predates its own insert, so the camera move has to come
    // from what the store handed back — see `focusBounds`.
    expect(ctx.camera.setViewport).toHaveBeenCalledTimes(1);
  });

  it('is not on offer while presenting', () => {
    useEditorStore.getState().setMode('present');
    expect(ids(stubContext()).some((id) => id.startsWith('starter-'))).toBe(false);
  });

  it('offers none before the gallery is loaded, but always offers to browse it', () => {
    useGalleryStore.setState({ enabled: false, snapshot: null });
    const offered = ids(stubContext());
    expect(offered.some((id) => id.startsWith('starter-'))).toBe(false);
    expect(offered).toContain('browse-starters');
  });
});

/**
 * There are four ways into a shape — the shortcut, the popover's primary row, the context menu and
 * the palette — and they have to be the same move. They were not: only the shortcut went through
 * the navigation primitives, so from the other three an open label was never committed (the text
 * landed in a room nobody was looking at, or nowhere at all) and backing out left nothing
 * selected, which meant the way you had just come could not be re-entered with the shortcut.
 */
describe('every way in and out is the same move', () => {
  beforeEach(reset);

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  function platform() {
    const node = useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'Lending Platform' });
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
    return node;
  }

  it.each(['palette', 'popover'] as const)('goes inside from the %s and comes back with the shape selected', async (surface) => {
    const node = platform();
    const ctx = stubContext();
    const enter =
      surface === 'palette'
        ? commandsFor(ctx).find((c) => c.id === 'look-inside')!
        : primaryCommandsFor(ctx, node).find((c) => c.id === 'look-inside')!;

    enter.run(ctx);
    await settle();
    expect(useEditorStore.getState().path).toEqual([node.id]);
    // Entering never selects anything in the room you arrive in.
    expect(useEditorStore.getState().selection.nodes).toEqual([]);

    useEditorStore.getState().addNode({ type: 'component', x: 0, y: 0, text: 'Controller' });
    const leave = commandsFor(stubContext()).find((c) => c.id === 'back-out')!;
    leave.run(stubContext());
    await settle();
    expect(useEditorStore.getState().path).toEqual([]);
    // Back where you came from, with the shape you came through selected — so the shortcut works.
    expect(useEditorStore.getState().selection.nodes).toEqual([node.id]);
  });

  it('reads where you are standing when it runs, not when the palette was opened', async () => {
    const node = platform();
    const ctx = stubContext();
    commandsFor(ctx).find((c) => c.id === 'look-inside')!.run(ctx);
    await settle();
    expect(useEditorStore.getState().path).toEqual([node.id]);
    useEditorStore.getState().addNode({ type: 'component', x: 0, y: 0, text: 'Controller' });

    // The list was built inside the room; by the time it runs, the user is back at the top.
    const staleCtx = stubContext();
    const leave = commandsFor(staleCtx).find((c) => c.id === 'back-out')!;
    useEditorStore.getState().exitTo(0);
    leave.run(staleCtx);
    await settle();
    expect(useEditorStore.getState().path).toEqual([]);
  });
});

/**
 * A shape's first offered action follows the altitude of the view, for the same reason its
 * suggestions do: what a system keeps its data in is a level below a picture of the business, and
 * the popover's first row is the loudest place to say it.
 */
describe('what a shape offers first, at a known altitude', () => {
  beforeEach(reset);

  function service() {
    const node = useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'Lending Platform' });
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
    return node;
  }

  it('does not lead with a data store in a system overview', () => {
    const node = service();
    useEditorStore.getState().setViewLevel('context');
    const ids = primaryCommandsFor(stubContext(), useEditorStore.getState().document.nodes[0]!).map((c) => c.id);
    expect(ids).not.toContain('add-data-store');
    expect(ids).toContain('look-inside');
    expect(node.type).toBe('service');
  });

  it.each([undefined, 'none', 'container', 'component'] as const)('offers it everywhere else (%s)', (level) => {
    service();
    useEditorStore.getState().setViewLevel(level === undefined ? undefined : level);
    const ids = primaryCommandsFor(stubContext(), useEditorStore.getState().document.nodes[0]!).map((c) => c.id);
    expect(ids).toContain('add-data-store');
  });
});

describe('View level… inside a shape', () => {
  beforeEach(reset);

  function chooseNone() {
    const command = commandsFor(stubContext()).find((c) => c.id === 'view-level');
    const stage = command?.run(stubContext());
    if (!stage || !('options' in stage)) throw new Error('expected a stage');
    stage.options.find((o) => o.id === 'view-level:none')!.run(stubContext());
  }

  it('says "nothing in particular" out loud under a known level, instead of inheriting it again', () => {
    const editor = useEditorStore.getState();
    const system = editor.addNode({ type: 'service', x: 0, y: 0 });
    useEditorStore.getState().setViewLevel('context');
    useEditorStore.getState().enterInside(system.id);
    useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0 });
    useEditorStore.getState().setViewLevel('container');

    chooseNone();
    expect(useEditorStore.getState().document.level).toBe('none');
  });
});
