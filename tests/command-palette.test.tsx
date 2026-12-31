import { ReactFlowProvider } from '@xyflow/react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '../src/document/factory';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore, type ContinuationOffer } from '../src/store/uiStore';
import { stubContext, stubPlayback } from './commandStubs';

// Node's own experimental `globalThis.localStorage` shadows jsdom's in this environment — the
// same in-memory fake `tests/personality-preference.test.tsx` uses stands in for
// `lib/preferences.ts`, including its 64-character cap, so the history's own key scheme is what
// gets exercised.
const prefs = new Map<string, string>();
vi.mock('../src/lib/preferences', () => ({
  readPreference: (key: string) => prefs.get(key) ?? null,
  writePreference: (key: string, value: string) => {
    if (value.length > 64) return;
    prefs.set(key, value);
  },
  removePreference: (key: string) => void prefs.delete(key),
}));

const { CommandPalette } = await import('../src/ui/Editor/CommandPalette');
// After the mock above, like the palette itself: the gallery reads a preference as it loads.
const { seedGallery } = await import('./fixtures/gallery');
const { useGalleryStore } = await import('../src/store/galleryStore');

function reset() {
  __resetInteraction();
  useEditorStore.setState({
    document: createDocument('Palette'),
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
    commandPaletteOpen: true,
    quickConnect: null,
  });
  prefs.clear();
}

function mount(playback = stubPlayback()) {
  const stubs = stubContext({ playback });
  return render(
    <ReactFlowProvider>
      <CommandPalette
        createAt={stubs.createAt}
        createAtPointer={stubs.createAtPointer}
        playback={playback}
        onPresent={stubs.onPresent}
      />
    </ReactFlowProvider>,
  );
}

const input = () => screen.getByRole('combobox') as HTMLInputElement;
const options = () => screen.getAllByRole('option');
const highlighted = () => screen.getByRole('option', { selected: true });
const key = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init });

describe('CommandPalette', () => {
  beforeEach(reset);

  it('renders nothing while closed', () => {
    useUiStore.setState({ commandPaletteOpen: false });
    mount();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens on a short list of what to do next, with the first one highlighted', () => {
    mount();
    expect(screen.getByRole('dialog', { name: 'Commands' })).toBeInTheDocument();
    // An empty canvas: the shapes a diagram starts with, not the catalogue.
    expect(screen.getByRole('group', { name: 'Start drawing' })).toBeInTheDocument();
    expect(highlighted()).toHaveTextContent('Add Service');
    expect(options().length).toBeLessThanOrEqual(9);
    expect(screen.queryByRole('option', { name: /Add Text/ })).toBeNull();
    expect(options()[options().length - 1]).toHaveTextContent('Show all commands');
  });

  it('"Show all commands" lists the whole catalogue under its headings, and Escape steps back to the short list', () => {
    mount();
    key('End');
    expect(highlighted()).toHaveTextContent('Show all commands');
    key('Enter');
    // Still open, nothing run, nothing remembered: it is the palette's own row, not a command.
    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
    expect(prefs.size).toBe(0);
    expect(options().length).toBeGreaterThan(30);
    expect(highlighted()).toHaveTextContent('Add Text');
    expect(screen.getByRole('group', { name: 'Canvas' })).toBeInTheDocument();
    // Every Arrange is here, though the short list shows none of them on an empty canvas.
    key('Escape');
    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
    expect(options().length).toBeLessThanOrEqual(9);
    key('Escape');
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
  });

  it('typing searches everything that applies, not only what the short list shows', () => {
    mount();
    expect(screen.queryByRole('option', { name: /Keyboard shortcuts/ })).toBeNull();
    fireEvent.change(input(), { target: { value: 'keyboard' } });
    expect(highlighted()).toHaveTextContent('Keyboard shortcuts');
  });

  it('filters as you type and runs the highlighted command on Enter', () => {
    mount();
    fireEvent.change(input(), { target: { value: 'serv' } });
    expect(highlighted()).toHaveTextContent('Add Service');

    key('Enter');
    const state = useEditorStore.getState();
    expect(state.document.nodes).toHaveLength(1);
    expect(state.document.nodes[0]!.type).toBe('service');
    expect(state.selection.nodes).toEqual([state.document.nodes[0]!.id]);
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
  });

  it('arrow keys move the highlight and clamp at both ends', () => {
    mount();
    fireEvent.change(input(), { target: { value: 'add' } });
    const count = options().length;
    key('ArrowUp');
    expect(highlighted()).toHaveTextContent(options()[0]!.textContent!);
    for (let i = 0; i < count + 3; i += 1) key('ArrowDown');
    expect(highlighted()).toHaveTextContent(options()[count - 1]!.textContent!);
  });

  it('keeps focus in the search box when the panel itself is clicked', () => {
    mount();
    input().focus();
    const panel = screen.getByRole('dialog', { name: 'Commands' });

    // A mousedown on the panel's own padding would take focus to the page unless it is cancelled.
    const notCancelled = fireEvent.mouseDown(panel);
    expect(notCancelled).toBe(false);
    // …but one in the field itself is left alone, so the caret and text selection still work.
    expect(fireEvent.mouseDown(input())).toBe(true);
    expect(document.activeElement).toBe(input());
  });

  it('Escape closes without touching the document', () => {
    useEditorStore.getState().addNode({ type: 'note', x: 10, y: 10, text: 'keep me' });
    const before = JSON.stringify(useEditorStore.getState().document);
    const history = useEditorStore.getState().history.past.length;
    mount();
    fireEvent.change(input(), { target: { value: 'delete' } });
    key('Escape');
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
    expect(JSON.stringify(useEditorStore.getState().document)).toBe(before);
    expect(useEditorStore.getState().history.past.length).toBe(history);
  });

  it('Cmd/Ctrl+K while open closes it again', () => {
    mount();
    key('k', { metaKey: true });
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
  });

  it('a two-step command shows a breadcrumb, and Backspace on an empty query steps back', () => {
    useEditorStore.getState().createFlow('Checkout');
    mount();
    fireEvent.change(input(), { target: { value: 'switch' } });
    expect(highlighted()).toHaveTextContent('Switch flow');
    key('Enter');

    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
    expect(screen.getByText('Switch flow', { selector: '.dc-palette-stage' })).toHaveClass('dc-palette-stage');
    expect(options().map((o) => o.textContent)).toEqual([expect.stringContaining('Whole diagram'), expect.stringContaining('Checkout')]);

    key('Backspace');
    expect(screen.queryByText('Switch flow', { selector: '.dc-palette-stage' })).toBeNull();
    expect(options().length).toBeGreaterThan(2);
  });

  it('picking a stage option runs it and closes', () => {
    const flowId = useEditorStore.getState().createFlow('Checkout')!;
    mount();
    fireEvent.change(input(), { target: { value: 'switch' } });
    key('Enter');
    key('ArrowDown');
    key('Enter');
    expect(useEditorStore.getState().selectedFlowId).toBe(flowId);
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
  });

  it('a picker that takes a new name lists what was typed below what it found, and Enter takes the first', () => {
    const service = useEditorStore.getState().addNode({ type: 'service', text: 'Orders', x: 0, y: 0 })!;
    useEditorStore.getState().setSelection({ nodes: [service.id], edges: [] });
    const mounted = mount();
    const titles = () => screen.queryAllByRole('option').map((row) => row.querySelector('.dc-command-title')?.textContent ?? row.textContent);
    fireEvent.change(input(), { target: { value: 'classify' } });
    key('Enter');
    expect(input().placeholder).toBe('Choose one, or type your own: Security zone: CDE');
    fireEvent.change(input(), { target: { value: 'cde' } });
    expect(highlighted().textContent).toContain('CDE');
    // A name nobody has used: nothing of the list is near it, and it is one key away.
    fireEvent.change(input(), { target: { value: 'Security zone: Vault only' } });
    expect(titles()).toHaveLength(1);
    key('Enter');
    expect(useEditorStore.getState().document.nodes[0]!.classifications).toEqual({ 'Security zone': 'Vault only' });
    expect(mounted.container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('reopening after running a command starts from an empty query', () => {
    mount();
    fireEvent.change(input(), { target: { value: 'keyboard' } });
    key('Enter');
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
    act(() => useUiStore.getState().setCommandPaletteOpen(true));
    expect(input().value).toBe('');
    // …and, having just run it, that command is listed under Recent, below what the canvas offers.
    expect(highlighted()).toHaveTextContent('Add Service');
    expect(within(screen.getByRole('group', { name: 'Recent' })).getByRole('option')).toHaveTextContent('Keyboard shortcuts');
  });

  it('runs a contextual two-step command end to end: Connect to… → pick a node', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'Payment API' });
    const ledger = state.addNode({ type: 'database', x: 300, y: 0, text: 'Ledger' });
    state.setSelection({ nodes: [api.id], edges: [] });
    mount();
    fireEvent.change(input(), { target: { value: 'conn' } });
    expect(highlighted()).toHaveTextContent('Connect to…');
    key('Enter');
    expect(screen.getByText('Connect to')).toHaveClass('dc-palette-stage');
    fireEvent.change(input(), { target: { value: 'led' } });
    expect(highlighted()).toHaveTextContent('Ledger');
    key('Enter');
    const edges = useEditorStore.getState().document.edges;
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ source: api.id, target: ledger.id });
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
  });

  it('typing a name lists it under Jump to, after any command matches, and Enter jumps there', () => {
    const state = useEditorStore.getState();
    state.addNode({ type: 'service', x: 0, y: 0, text: 'Payment API' });
    const ledger = state.addNode({ type: 'database', x: 800, y: 0, text: 'Ledger' });
    state.setSelection({ nodes: [], edges: [] });
    mount();
    expect(screen.queryByRole('option', { name: /Ledger/ })).toBeNull(); // no index while the query is empty
    // An exact element name beats a scattered command match, but a good command match still
    // leads: "Add Data Store" the command sits above "Data Store" the node for "add data".
    fireEvent.change(input(), { target: { value: 'add data' } });
    expect(highlighted()).toHaveTextContent('Add Data Store');
    fireEvent.change(input(), { target: { value: 'ledg' } });
    expect(highlighted()).toHaveTextContent('Ledger');
    key('Enter');
    expect(useEditorStore.getState().selection.nodes).toEqual([ledger.id]);
    expect(useUiStore.getState().jumpFlashId).toBe(ledger.id);
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
  });

  it('remembers what ran: reopening lists it under Recent, where it runs again', () => {
    mount();
    fireEvent.change(input(), { target: { value: 'add note' } });
    key('Enter');
    act(() => useEditorStore.getState().setSelection({ nodes: [], edges: [] }));
    act(() => useUiStore.getState().setCommandPaletteOpen(true));
    const recent = within(screen.getByRole('group', { name: 'Recent' })).getByRole('option');
    expect(recent).toHaveTextContent('Add Note');
    fireEvent.click(recent);
    expect(useEditorStore.getState().document.nodes.filter((n) => n.type === 'note')).toHaveLength(2);
  });

  it('lists a command once: a recent one that is already suggested is not repeated under Recent', () => {
    mount();
    fireEvent.change(input(), { target: { value: 'add serv' } });
    key('Enter');
    // Back to an empty canvas, where Add Service is itself the first suggestion.
    act(() => useEditorStore.getState().undo());
    act(() => useUiStore.getState().setCommandPaletteOpen(true));
    expect(screen.getAllByRole('option', { name: /Add Service/ })).toHaveLength(1);
    expect(screen.queryByRole('group', { name: 'Recent' })).toBeNull();
  });

  it('records a two-step command under its own id, not the option picked inside it', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    state.addNode({ type: 'database', x: 300, y: 0, text: 'Ledger' });
    state.setSelection({ nodes: [api.id], edges: [] });
    mount();
    fireEvent.change(input(), { target: { value: 'conn' } });
    key('Enter');
    fireEvent.change(input(), { target: { value: 'ledg' } });
    key('Enter');
    expect(prefs.get('command-recent.0')).toBe('connect-to');
    expect(prefs.get('command-use.connect-to')).toBe('1');
  });

  it('opened on a menu\'s More…, records the command chosen, and a picker it opens is that command\'s', async () => {
    const { contextMenuCommandsFor, menuItemsOf, MORE_COMMANDS } = await import('../src/commands/contextMenu');
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    state.addNode({ type: 'database', x: 300, y: 0, text: 'Ledger' });
    state.setSelection({ nodes: [api.id], edges: [] });
    const menu = menuItemsOf(contextMenuCommandsFor(stubContext(), { kind: 'node', id: api.id }, { x: 0, y: 0 }));
    menu.find((item) => item.command.id === MORE_COMMANDS)!.command.run(stubContext());
    mount();
    expect(document.querySelector('.dc-palette-stage')).toHaveTextContent('API');
    fireEvent.change(input(), { target: { value: 'conn' } });
    key('Enter');
    fireEvent.change(input(), { target: { value: 'ledg' } });
    key('Enter');
    expect(useEditorStore.getState().document.edges).toHaveLength(1);
    expect(prefs.get('command-recent.0')).toBe('connect-to');
  });

  it('never records a jump as a command', () => {
    const state = useEditorStore.getState();
    state.addNode({ type: 'service', x: 0, y: 0, text: 'Payment API' });
    state.setSelection({ nodes: [], edges: [] });
    mount();
    fireEvent.change(input(), { target: { value: 'payment' } });
    key('Enter');
    expect(prefs.get('command-recent.0')).toBeUndefined();
  });

  it('shows "No matching commands." for a query nothing matches', () => {
    mount();
    fireEvent.change(input(), { target: { value: ' zzzzqq ' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('No matching commands.', { exact: false })).toBeInTheDocument();
    // A next step, and a combobox that says its list is closed while there is nothing in it.
    expect(screen.getByText(/press Esc to close/)).toBeInTheDocument();
    expect(input()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.change(input(), { target: { value: 'serv' } });
    expect(input()).toHaveAttribute('aria-expanded', 'true');
  });

  it('ArrowDown on an empty list leaves the highlight on the first row once the list refills', () => {
    mount();
    fireEvent.change(input(), { target: { value: ' zzzzqq ' } });
    key('ArrowDown');
    fireEvent.change(input(), { target: { value: 'serv' } });
    // A highlight left at -1 would select no row at all, and Enter would do nothing.
    expect(highlighted()).toHaveTextContent('Add Service');
  });

  it('shows "No matching commands." for a query nothing matches while presenting', () => {
    useEditorStore.setState({ mode: 'present' });
    mount();
    fireEvent.change(input(), { target: { value: 'zzzzqq' } });
    expect(screen.getByText('No matching commands.', { exact: false })).toBeInTheDocument();
    key('Enter'); // nothing to run — must not throw or close
    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
  });

  it('re-lists live as the world changes while it is open', () => {
    mount();
    expect(screen.queryByText('Tidy up')).toBeNull();
    act(() => {
      useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'x' });
      useEditorStore.getState().setSelection({ nodes: [], edges: [] });
    });
    // No longer an empty canvas: what a drawn view offers has taken the starting shapes' place.
    expect(screen.getByText('Tidy up')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Start drawing' })).toBeNull();
  });

  it('files what a query finds under headings, the best match first whichever heading it is under', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'Payment API' });
    const ledger = state.addNode({ type: 'database', x: 800, y: 0, text: 'Ledger' });
    const edge = state.connect(api.id, ledger.id)!;
    useEditorStore.getState().updateEdgeLabel(edge.id, 'records payment');
    useEditorStore.getState().createFlow('Payment run');
    useEditorStore.getState().setSelection({ nodes: [], edges: [] });
    mount();

    fireEvent.change(input(), { target: { value: 'payment' } });
    // A shape, a connector and a flow answer, each under the heading for what it is.
    const view = within(screen.getByRole('group', { name: 'In this view' })).getAllByRole('option');
    expect(view.map((row) => row.textContent)).toEqual([expect.stringContaining('Payment API'), expect.stringContaining('records payment')]);
    expect(view[0]).toHaveTextContent('Service');
    expect(view[1]).toHaveTextContent('Payment API → Ledger');
    expect(within(screen.getByRole('group', { name: 'Flows' })).getByRole('option')).toHaveTextContent('Payment run');
    // The shape is the best match of all, so its heading leads and it is the row Enter runs.
    expect(screen.getAllByRole('group')[0]).toHaveAccessibleName('In this view');
    expect(highlighted()).toHaveTextContent('Payment API');

    // A command that matches better than any place leads, under its own heading.
    fireEvent.change(input(), { target: { value: 'add data' } });
    expect(options()[0]).toBe(highlighted());
    expect(within(screen.getByRole('group', { name: 'Commands' })).getAllByRole('option')[0]).toBe(highlighted());
    // …and a place that matches better than any command leads instead: grouping never buries it.
    fireEvent.change(input(), { target: { value: 'ledger' } });
    expect(options()[0]).toHaveTextContent('Ledger');
    expect(screen.getAllByRole('group')[0]).toHaveAccessibleName('In this view');
  });

  it('keeps each heading to its best few, so a canvas full of one name never floods the list', () => {
    const state = useEditorStore.getState();
    for (let i = 0; i < 20; i += 1) state.addNode({ type: 'service', x: i * 200, y: 0, text: `Billing ${i}` });
    useEditorStore.getState().setSelection({ nodes: [], edges: [] });
    mount();
    fireEvent.change(input(), { target: { value: 'billing' } });
    expect(within(screen.getByRole('group', { name: 'In this view' })).getAllByRole('option')).toHaveLength(5);
  });

  it('says which other word a command answered to, only when its name does not show it', () => {
    mount();
    fireEvent.change(input(), { target: { value: 'kafka' } });
    expect(highlighted()).toHaveTextContent('Add Queue');
    expect(highlighted()).toHaveTextContent('matches kafka');
    fireEvent.change(input(), { target: { value: 'queue' } });
    expect(highlighted()).toHaveTextContent('Add Queue');
    expect(highlighted()).not.toHaveTextContent('matches');
  });

  it('offers a technology named in the query as the shape it is, after the commands the query means', () => {
    mount();
    fireEvent.change(input(), { target: { value: 'kafka' } });
    const rows = options().map((row) => row.textContent);
    expect(rows[0]).toContain('Add Queue');
    const kafka = screen.getByRole('option', { name: /Add Apache Kafka topic/ });
    expect(kafka).toHaveTextContent('Queue · Stream');
    fireEvent.click(kafka);
    const made = useEditorStore.getState().document.nodes;
    expect(made).toHaveLength(1);
    expect(made[0]!.type).toBe('queue');
    // A word from one search, not a command to list under Recent next time.
    expect(prefs.size).toBe(0);
  });

  it('adds a product that is a cluster as the boundary it is', () => {
    mount();
    fireEvent.change(input(), { target: { value: 'msk' } });
    fireEvent.click(screen.getByRole('option', { name: /Add Amazon MSK cluster/ }));
    expect(useEditorStore.getState().document.nodes.map((node) => node.type)).toEqual(['group']);
    expect(prefs.size).toBe(0);
  });

  it('means the cluster by a cluster’s own name, before the shapes that only have the name among their words', () => {
    mount();
    for (const typed of ['kubernetes', 'k8s', 'msk', 'eks']) {
      fireEvent.change(input(), { target: { value: typed } });
      expect(highlighted(), typed).toHaveTextContent(/^Add (Kubernetes|Amazon (MSK|EKS)) cluster/);
    }
  });

  it('with a network selected, adds what was named in it and does not wrap it', () => {
    const state = useEditorStore.getState();
    state.addNode({ type: 'group', boundaryPreset: 'network', x: 0, y: 0, width: 600, height: 400, text: 'Harbor VPC' });
    mount();
    for (const typed of ['msk', 'kubernetes', 'cluster', 'kafka connect', 'namespace']) {
      fireEvent.change(input(), { target: { value: typed } });
      expect(highlighted(), typed).toHaveTextContent(/^Add /);
    }
    // Asked for by its name it is still there, and what does go round a network answers to its other words.
    fireEvent.change(input(), { target: { value: 'group as cluster' } });
    expect(highlighted()).toHaveTextContent('Group as cluster');
    fireEvent.change(input(), { target: { value: 'aws' } });
    expect(highlighted()).toHaveTextContent('Group as cloud account');
  });

  it('with services selected, groups them by the words for what usually holds them', () => {
    const state = useEditorStore.getState();
    const ids = ['Orders', 'Payments'].map((text, i) => state.addNode({ type: 'service', x: i * 300, y: 0, text }).id);
    useEditorStore.getState().setSelection({ nodes: ids, edges: [] });
    mount();
    for (const [typed, kind] of [['kubernetes', 'cluster'], ['vnet', 'VPC']] as const) {
      fireEvent.change(input(), { target: { value: typed } });
      expect(highlighted(), typed).toHaveTextContent(`Group as ${kind}`);
    }
    // A product's name is asking for the product.
    fireEvent.change(input(), { target: { value: 'kafka' } });
    expect(highlighted()).toHaveTextContent('Add Queue');
  });

  it('offers a technology by a name as short as "s3", and before any command that only shares its letters', () => {
    mount();
    fireEvent.change(input(), { target: { value: 's3' } });
    expect(highlighted()).toHaveTextContent('Add Amazon S3');
    fireEvent.change(input(), { target: { value: 'redis' } });
    expect(highlighted()).toHaveTextContent('Add Redis');
    // Two letters that only begin a word are not a name: nothing about "re" asks for Redis.
    fireEvent.change(input(), { target: { value: 're' } });
    expect(screen.queryByRole('option', { name: /Redis/ })).toBeNull();
  });

  it('offers no technology where shapes cannot be made', () => {
    useUiStore.setState({ readOnly: { sharedTitle: 'Shared' } });
    mount();
    fireEvent.change(input(), { target: { value: 'kafka' } });
    expect(screen.queryByRole('option', { name: /Kafka/ })).toBeNull();
    useUiStore.setState({ readOnly: null });
  });

  it('forgives one slip when nothing else matches, and only then', () => {
    useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'Payments' });
    useEditorStore.getState().setSelection({ nodes: [], edges: [] });
    mount();
    fireEvent.change(input(), { target: { value: 'arrnage' } });
    expect(highlighted()).toHaveTextContent('Arrange diagram');
    fireEvent.change(input(), { target: { value: 'paymnets' } });
    expect(highlighted()).toHaveTextContent('Payments');
    // A real match is never joined by a guess: "arrange" lists the Arrange commands and nothing near it.
    fireEvent.change(input(), { target: { value: 'arrange' } });
    expect(options().every((row) => /arrange/i.test(row.textContent ?? ''))).toBe(true);
  });

  it('shows what the highlighted command does on its own line, and keeps each row to one line of context', () => {
    useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    useEditorStore.getState().setSelection({ nodes: [], edges: [] });
    const { container } = mount();
    const detail = () => container.querySelector('.dc-palette-detail')!;
    fireEvent.change(input(), { target: { value: 'tidy up' } });
    expect(highlighted()).toHaveTextContent('Tidy up');
    expect(detail()).toHaveTextContent('Preview a gentle cleanup');
    // The line is for the eye; a screen reader hears it with the row itself.
    expect(detail()).toHaveAttribute('aria-hidden', 'true');
    expect(highlighted().querySelector('.dc-sr-only')).toHaveTextContent('Preview a gentle cleanup');
    expect(highlighted().querySelector('.dc-palette-hint')).toBeNull();
    // A short hint is context and stays in the row; nothing is left for the line below.
    fireEvent.change(input(), { target: { value: 'load balancer' } });
    expect(highlighted().querySelector('.dc-palette-hint')).toHaveTextContent('Service · Load Balancer');
    expect(detail()).toBeEmptyDOMElement();
  });

  it('a starter found by name says which kind it is in the row, and what it is on the line below', async () => {
    await seedGallery();
    const { container } = mount();
    fireEvent.change(input(), { target: { value: 'microservices' } });
    expect(highlighted()).toHaveTextContent('Microservices');
    expect(highlighted().querySelector('.dc-palette-hint')).toHaveTextContent('Architectures');
    // Its one-line summary, whatever the gallery says it is.
    const summary = useGalleryStore.getState().snapshot!.starters.find((starter) => starter.name === 'Microservices')!.summary;
    expect(container.querySelector('.dc-palette-detail')).toHaveTextContent(summary);
    useGalleryStore.setState({ snapshot: null });
  });

  it('the highlight follows its row, not its place, when the list changes under it', () => {
    mount();
    key('ArrowDown');
    key('ArrowDown');
    expect(highlighted()).toHaveTextContent('Add Queue');
    // A shape arrives (a collaborator, an agent): the list is now a drawn view's, and Add Queue has
    // moved up it. The highlight is still on Add Queue, so Enter still adds a Queue.
    act(() => {
      useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'x' });
      useEditorStore.getState().setSelection({ nodes: [], edges: [] });
    });
    expect(highlighted()).toHaveTextContent('Add Queue');
    key('Enter');
    expect(useEditorStore.getState().document.nodes.map((node) => node.type)).toEqual(['service', 'queue']);
  });

  it('a highlighted row that stops applying hands the highlight to the first row, never to its neighbour', () => {
    const node = useEditorStore.getState().addNode({ type: 'service', x: 0, y: 0, text: 'API' });
    useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
    mount();
    key('ArrowDown');
    const second = highlighted().textContent;
    act(() => useEditorStore.getState().setSelection({ nodes: [], edges: [] }));
    expect(screen.queryByText(second!)).toBeNull();
    expect(highlighted()).toBe(options()[0]);
  });

  it('asks again what applies when a row is picked: a command the diagram no longer offers does not run', () => {
    mount();
    fireEvent.change(input(), { target: { value: 'add serv' } });
    expect(highlighted()).toHaveTextContent('Add Service');
    // The diagram turns view-only after the list was drawn; nothing the palette watches changed.
    useUiStore.setState({ readOnly: { sharedTitle: 'Shared' } });
    key('Enter');
    expect(useEditorStore.getState().document.nodes).toHaveLength(0);
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
    expect(useUiStore.getState().toasts.at(-1)?.message).toBe('That no longer applies here.');
    expect(prefs.size).toBe(0);
    useUiStore.setState({ readOnly: null });
  });

  it('the breadcrumb steps back out of a picker for a pointer, and the footer says so', () => {
    useEditorStore.getState().createFlow('Checkout');
    const { container } = mount();
    const footer = () => container.querySelector('.dc-palette-footer')!;
    expect(footer()).toHaveTextContent('close');
    fireEvent.change(input(), { target: { value: 'switch' } });
    key('Enter');
    expect(footer()).toHaveTextContent('back');
    fireEvent.click(screen.getByRole('button', { name: 'Switch flow' }));
    expect(container.querySelector('.dc-palette-stage')).toBeNull();
    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
    expect(highlighted()).toHaveTextContent('Add Service');
  });

  it('leads a row with the shape it is about', () => {
    useEditorStore.getState().addNode({ type: 'database', x: 0, y: 0, text: 'Ledger' });
    useEditorStore.getState().setSelection({ nodes: [], edges: [] });
    mount();
    expect(highlighted().querySelector('.dc-palette-glyph svg')).toHaveClass('dc-tool-glyph');
    fireEvent.change(input(), { target: { value: 'ledger' } });
    expect(highlighted().querySelector('.dc-palette-glyph svg')).toHaveClass('dc-tool-glyph');
    fireEvent.change(input(), { target: { value: 'keyboard' } });
    expect(highlighted().querySelector('.dc-palette-glyph svg')).toHaveAttribute('data-icon', 'keyboard');
  });

  it('closes any quick-connect menu when it opens', () => {
    useUiStore.setState({
      commandPaletteOpen: false,
      quickConnect: { flowPosition: { x: 0, y: 0 }, screenPosition: { x: 0, y: 0 } },
    });
    mount();
    act(() => useUiStore.getState().setCommandPaletteOpen(true));
    expect(useUiStore.getState().quickConnect).toBeNull();
  });

  it('clears a drop-triggered continuation ghost when it opens over an abandoned quick-connect menu', () => {
    // The menu owned that preview; it goes with the menu — same pairing `EditorScreen`'s
    // `dismissQuickConnect` and `Canvas`'s `onMoveStart` use. Without it, dropping a connector on
    // empty canvas and then opening ⌘K left the ghost box stuck on screen — and still clickable —
    // for the rest of the session.
    useUiStore.setState({
      commandPaletteOpen: false,
      quickConnect: { flowPosition: { x: 0, y: 0 }, screenPosition: { x: 0, y: 0 } },
      continuation: { trigger: 'drop' } as ContinuationOffer,
    });
    mount();
    act(() => useUiStore.getState().setCommandPaletteOpen(true));
    expect(useUiStore.getState().continuation).toBeNull();
  });

  it('leaves a select-triggered continuation suggestion alone when it opens', () => {
    // Only a Quick Connect drop-ghost is the palette's to clear — an ordinary Tab-cyclable
    // suggestion on a selected node has nothing to do with the menu the palette just closed.
    useUiStore.setState({
      commandPaletteOpen: false,
      continuation: { trigger: 'select' } as ContinuationOffer,
    });
    mount();
    act(() => useUiStore.getState().setCommandPaletteOpen(true));
    expect(useUiStore.getState().continuation).toEqual({ trigger: 'select' });
  });
});

describe('CommandPalette — paging', () => {
  beforeEach(reset);

  it('Page Down and Page Up move the highlight a screenful through the full catalogue', () => {
    mount();
    fireEvent.click(screen.getByRole('option', { name: /Show all commands/ }));
    const first = highlighted();
    key('PageDown');
    expect(options().indexOf(highlighted())).toBe(8);
    key('PageUp');
    expect(highlighted()).toBe(first);
    // Clamped at the top rather than wrapping to the end.
    key('PageUp');
    expect(highlighted()).toBe(first);
  });
});
