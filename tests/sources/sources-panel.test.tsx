import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactFlowProvider } from '@xyflow/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { roomsOf } from '../../src/depth/tree';
import { PROVIDERS, snapshotText } from '../../src/discovery';
import { __setDiscoveryWorker } from '../../src/sources/discoveryClient';
import { setSourceAccess } from '../../src/sources/reach';
import { __resetSourcesDbForTests } from '../../src/sources/storage';
import { COLLAB_AT_REST, useCollabStore } from '../../src/store/collabStore';
import { useEditorStore } from '../../src/store/editorStore';
import { setSourceEditorReach } from '../../src/store/sourceEditor';
import { __resetSourcesStore, connectFolder, probeSource, runDiscovery, useSourcesStore } from '../../src/store/sourcesStore';
import { useUiStore } from '../../src/store/uiStore';
import { SourcesSurface } from '../../src/ui/Editor/sources';
import { stubContext } from '../commandStubs';
import { fakeAccess, openDocument, openFile, shopDocument, SHOP_COMPOSE, SHOP_FILES, snapshotOf } from './panel-support';
import { inlineWorker } from './support';

/**
 * The Sources panel, state by state, in the words it says. It is a view: reading changes nothing in
 * the diagram, nothing is ticked for the person, and adding is shown before it is written.
 */

// The UI store reads device preferences when it is created; never the real storage.
const preferences = vi.hoisted(() => new Map<string, string>());
vi.mock('../../src/lib/preferences', () => ({
  readPreference: (key: string) => preferences.get(key) ?? null,
  writePreference: (key: string, value: string) => void preferences.set(key, value),
  removePreference: (key: string) => void preferences.delete(key),
}));

const everyNode = () => roomsOf(openFile()).flatMap((room) => room.graph.nodes);
const everyEdge = () => roomsOf(openFile()).flatMap((room) => room.graph.edges);
// By class: while a preview is up the panel is hidden, and a hidden landmark has no name to find it by.
const panel = () => document.querySelector<HTMLElement>('.dc-sources')!;
const group = (name: string) => within(panel()).getByRole('region', { name });
const steps = () => useEditorStore.getState().history.past.length;

function mount() {
  return render(
    <ReactFlowProvider>
      <SourcesSurface buildCommandContext={() => stubContext()} />
    </ReactFlowProvider>,
  );
}

/** A source connected to a folder and listed in the diagram, with the panel open on it. */
async function connected(files?: Record<string, string>) {
  const fake = fakeAccess(files);
  setSourceAccess(fake.access);
  const made = (await connectFolder())!;
  useUiStore.getState().setSourcesPanelOpen(true);
  mount();
  await screen.findByText('Connected on this device');
  return { ...fake, id: made.id };
}

async function read(id: string) {
  await act(async () => void (await runDiscovery(id)));
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  preferences.clear();
  __resetSourcesDbForTests();
  __resetSourcesStore();
  useUiStore.setState(useUiStore.getInitialState(), true);
  useCollabStore.setState(COLLAB_AT_REST);
  __setDiscoveryWorker(() => inlineWorker(PROVIDERS));
  openDocument(shopDocument());
});

afterEach(() => {
  cleanup();
  __setDiscoveryWorker(null);
  setSourceEditorReach(null);
  __resetSourcesStore();
});

describe('before any source is connected', () => {
  it('says what connecting does and does not do, and offers a folder, a snapshot and the guide', () => {
    setSourceAccess(fakeAccess().access);
    useUiStore.getState().setSourcesPanelOpen(true, 'connect');
    mount();
    expect(panel()).toHaveTextContent('Nothing is run, built or sent anywhere, and nothing is added to the diagram unless you add it.');
    expect(screen.getByRole('button', { name: 'Connect a folder…' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Import a snapshot…' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'How this works' })).toHaveAttribute('href', expect.stringContaining('connected-sources'));
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('offers only a snapshot where a browser cannot be handed a folder', () => {
    setSourceAccess(null);
    useUiStore.getState().setSourcesPanelOpen(true, 'connect');
    mount();
    expect(panel()).toHaveTextContent('This browser cannot read a folder. Bring in a snapshot made with the command line.');
    expect(screen.queryByRole('button', { name: 'Connect a folder…' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Import a snapshot…' })).toBeEnabled();
  });

  it('offers a collaborator nothing to connect: the sources of a shared diagram are its owner’s', () => {
    setSourceAccess(fakeAccess().access);
    useCollabStore.setState({ ...COLLAB_AT_REST, role: 'guest', status: 'live' });
    useUiStore.getState().setSourcesPanelOpen(true, 'connect');
    mount();
    expect(panel()).toHaveTextContent('In a live session, the diagram’s sources are its owner’s to connect.');
    expect(screen.getByRole('button', { name: 'Connect a folder…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Import a snapshot…' })).toBeDisabled();
  });

  it('renders nothing while it is closed', () => {
    const { container } = mount();
    expect(container).toBeEmptyDOMElement();
  });

  it('connects a folder as a source named for it, and reads nothing by itself', async () => {
    const user = userEvent.setup();
    setSourceAccess(fakeAccess().access);
    useUiStore.getState().setSourcesPanelOpen(true, 'connect');
    mount();
    await user.click(screen.getByRole('button', { name: 'Connect a folder…' }));
    expect(await screen.findByText('Connected on this device')).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Source name' })).toHaveValue('shop');
    expect(panel()).toHaveTextContent('Not read yet');
    expect(openFile().sources).toHaveLength(1);
    expect(everyNode()).toHaveLength(3);
  });

  it('brings a snapshot file in as a source of its own, under the name it carries', async () => {
    setSourceAccess(null);
    useUiStore.getState().setSourcesPanelOpen(true, 'connect');
    const { container } = mount();
    const snapshot = await snapshotOf({ id: 'cli_shop0001', name: 'shop' });
    const file = new File([snapshotText(snapshot)], 'shop.discovery.json', { type: 'application/json' });
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    expect(await screen.findByRole('region', { name: 'Applications' })).toBeVisible();
    expect(openFile().sources).toEqual([{ id: 'cli_shop0001', name: 'shop' }]);
    // No folder here: it says so in a sentence, with the way to bring in another.
    expect(panel()).toHaveTextContent('This browser cannot read a folder. Bring in a snapshot made with the command line.');
    expect(panel()).toHaveTextContent(/Read .*, from the folder as it was/);
    expect(screen.queryByRole('button', { name: /^Read/ })).toBeNull();
  });

  it('says why a file that is not a snapshot was not taken', async () => {
    setSourceAccess(null);
    useUiStore.getState().setSourcesPanelOpen(true, 'connect');
    const { container } = mount();
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(['not json'], 'x.json')] } });
    expect(await screen.findByText('The snapshot is not JSON.')).toBeVisible();
    expect(openFile().sources).toBeUndefined();
  });
});

describe('reading a source', () => {
  it('says how far it is, and stops when asked, keeping nothing of a stopped read', async () => {
    const user = userEvent.setup();
    const { id, state } = await connected();
    let release!: () => void;
    state.hold = new Promise<void>((resolve) => (release = resolve));
    await user.click(screen.getByRole('button', { name: 'Read' }));
    expect(await screen.findByText(/^Reading \d+ of 3 files$/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    state.hold = null;
    release();
    expect(await screen.findByText(/^Stopped\./)).toBeVisible();
    expect(useSourcesStore.getState().snapshots[id]?.latest).toBeUndefined();
    // What was reached is shown, and none of it can be chosen.
    expect(within(panel()).queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Read' })).toBeEnabled();
  });

  it('lists what it found, with nothing ticked, and changes nothing in the diagram', async () => {
    const { id } = await connected();
    const before = openFile();
    await read(id);
    expect(panel()).toHaveTextContent(/Read just now at a1b2c3d/);
    expect(within(group('Applications')).getAllByRole('checkbox')).toHaveLength(3);
    expect(within(group('Stores')).getByText('inferred', { selector: '.dc-sources-row:first-child .dc-sources-row-words' })).toBeVisible();
    // Found in source and resolved is the plain case: a row says nothing about it, and nothing rates it.
    expect(group('Applications')).not.toHaveTextContent(/found in source|inferred/);
    expect(within(group('Projects in the folder')).getAllByText('a Node package')).toHaveLength(2);
    expect(within(panel()).queryByRole('region', { name: 'Parts inside them' })).toBeNull();
    for (const box of within(panel()).getAllByRole('checkbox')) expect(box).not.toBeChecked();
    expect(openFile()).toBe(before);
    expect(screen.getByRole('button', { name: 'Read again' })).toBeEnabled();
    // Nothing chosen: no foot.
    expect(screen.queryByRole('button', { name: 'Add to the diagram' })).toBeNull();
  });

  it('shows why a fact is taken for what it is, and where it was read, on asking', async () => {
    const user = userEvent.setup();
    const { id } = await connected();
    await read(id);
    await user.click(screen.getByRole('button', { name: 'Where orders-db was read' }));
    expect(panel()).toHaveTextContent('Declared as a service whose image is a PostgreSQL image.');
    // What a plain row left unsaid is said once it is opened.
    expect(panel()).not.toHaveTextContent('Found in source.');
    await user.click(within(group('Applications')).getByRole('button', { name: 'Where catalog was read' }));
    expect(group('Applications')).toHaveTextContent('Found in source.');
    // No editor here: where it was read is plain text.
    expect(within(panel()).getByText('docker-compose.yml:11').tagName).toBe('CODE');
  });

  it('opens a place it was read in the chosen editor, on the desktop with the folder connected', async () => {
    const user = userEvent.setup();
    const open = vi.fn(async () => true);
    setSourceEditorReach({ chosen: () => true, subscribe: () => () => undefined, open, choose: vi.fn() });
    const { id } = await connected();
    await read(id);
    await user.click(screen.getByRole('button', { name: 'Where orders-db was read' }));
    await user.click(screen.getByRole('button', { name: 'docker-compose.yml:11' }));
    expect(open).toHaveBeenCalledWith(id, 'docker-compose.yml', 11);
  });

  it('says a failed read in one sentence, with the way to try again', async () => {
    const { id } = await connected();
    // Nowhere to run it: a read is never done on the page.
    __setDiscoveryWorker(() => null);
    await read(id);
    expect(useSourcesStore.getState().run.phase).toBe('failed');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(panel()).not.toHaveTextContent(/error/i);
  });

  it('says what was not read, once, with the files behind it', async () => {
    // A file one reader chose. One that two readers choose (a `pom.xml`, which the Spring Boot reader
    // reads as well) has a unit from each, and this line counts units: see what the panel needs.
    const { id } = await connected({ ...SHOP_FILES, 'big/package.json': '\u0000\u0001\u0002 not text' });
    await read(id);
    const summary = within(panel()).getByText(/1 file was not read: 1 /);
    expect(summary.tagName).toBe('SUMMARY');
    expect(summary.closest('details')).not.toHaveAttribute('open');
    expect(within(summary.closest('details')!).getByText('big/package.json')).toBeInTheDocument();
  });
});

describe('a source that is not connected here', () => {
  it('says so, and connects again by the person picking the folder', async () => {
    const user = userEvent.setup();
    const { id, connected: folders } = await connected();
    await read(id);
    folders.clear();
    cleanup();
    __resetSourcesStore();
    const fake = fakeAccess();
    setSourceAccess(fake.access);
    useUiStore.getState().setSourcesPanelOpen(true);
    mount();
    expect(await screen.findByText('Not connected on this device')).toBeVisible();
    // What was read before is still shown; reading again needs the folder.
    expect(await screen.findByRole('region', { name: 'Applications' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Read again' })).toBeNull();
    fake.state.hint = 'absent';
    await user.click(screen.getByRole('button', { name: 'Connect…' }));
    expect(await screen.findByText('This folder does not hold the revision it was last read at.')).toBeVisible();
    expect(screen.getByText('Connected on this device')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.queryByText('This folder does not hold the revision it was last read at.')).toBeNull();
  });

  it('says nothing about the revision when it cannot tell', async () => {
    const user = userEvent.setup();
    const { connected: folders, id } = await connected();
    folders.clear();
    await act(async () => void (await probeSource(id)));
    await user.click(await screen.findByRole('button', { name: 'Connect…' }));
    expect(await screen.findByText('Connected on this device')).toBeVisible();
    expect(screen.queryByText(/does not hold the revision/)).toBeNull();
  });
});

describe('after a second read', () => {
  const NEXT = SHOP_COMPOSE.replace('  catalog:\n    image: shop/catalog\n    depends_on: [catalog-cache]\n', '  notifier:\n    image: shop/notifier\n');

  it('says what differs in one line, each part a filter on the list', async () => {
    const user = userEvent.setup();
    const { id, state } = await connected();
    await read(id);
    expect(screen.queryByText('Since the last read:')).toBeNull();
    state.files = { ...SHOP_FILES, 'docker-compose.yml': NEXT };
    await read(id);
    expect(screen.getByText('Since the last read:')).toBeVisible();
    const fresh = screen.getByRole('button', { name: '1 new' });
    const gone = screen.getByRole('button', { name: '1 no longer found' });
    expect(screen.queryByRole('button', { name: /changed|not read this time/ })).toBeNull();
    // The rows carry the same words.
    expect(within(group('Applications')).getByText('new')).toBeVisible();
    expect(within(group('Applications')).getByText('no longer found')).toBeVisible();
    await user.click(gone);
    expect(gone).toHaveAttribute('aria-pressed', 'true');
    expect(within(panel()).getAllByRole('listitem')).toHaveLength(1);
    expect(within(group('Applications')).getByText('catalog')).toBeVisible();
    // What is no longer found cannot be chosen.
    expect(within(panel()).queryByRole('checkbox')).toBeNull();
    await user.click(fresh);
    expect(within(group('Applications')).getByRole('checkbox', { name: 'notifier' })).toBeVisible();
    await user.click(fresh);
    expect(within(panel()).getAllByRole('checkbox').length).toBeGreaterThan(3);
  });
});

describe('choosing, previewing and adding', () => {
  async function chosen(names: [string, string][]) {
    const user = userEvent.setup();
    const made = await connected();
    await read(made.id);
    for (const [heading, name] of names) await user.click(within(group(heading)).getByRole('checkbox', { name }));
    return { user, ...made };
  }

  it('shows a foot only while something is ticked', async () => {
    const { user } = await chosen([['Applications', 'catalog']]);
    expect(screen.getByRole('group', { name: 'What was chosen' })).toHaveTextContent('1 chosen');
    await user.click(within(group('Applications')).getByRole('checkbox', { name: 'catalog' }));
    expect(screen.queryByRole('group', { name: 'What was chosen' })).toBeNull();
  });

  it('previews without writing, and cancelling leaves nothing', async () => {
    const { user } = await chosen([
      ['Applications', 'catalog'],
      ['Stores', 'catalog-cache'],
    ]);
    const before = openFile();
    const history = steps();
    await user.click(screen.getByRole('button', { name: 'Add to the diagram' }));
    const bar = await screen.findByRole('region', { name: 'Add from source preview' });
    expect(bar).toHaveTextContent('2 shapes and 1 connector from shop');
    // Shown, not written: the document, its history and its revision are as they were.
    expect(openFile()).toBe(before);
    expect(steps()).toBe(history);
    const preview = useUiStore.getState().sourcePreview!;
    expect(preview.nodes).toHaveLength(before.nodes.length + 2);
    expect(preview.revision).toBe(useEditorStore.getState().revision);
    // The panel steps aside while the diagram is being judged, and keeps what was ticked.
    expect(panel()).not.toBeVisible();
    await user.click(within(bar).getByRole('button', { name: 'Cancel' }));
    expect(useUiStore.getState().sourcePreview).toBeNull();
    expect(openFile()).toBe(before);
    expect(steps()).toBe(history);
    expect(panel()).toBeVisible();
    expect(within(group('Applications')).getByRole('checkbox', { name: 'catalog' })).toBeChecked();
  });

  it('adds as one undo step, selects what was added, and moves nothing that was there', async () => {
    const { user, id } = await chosen([
      ['Applications', 'catalog'],
      ['Stores', 'catalog-cache'],
    ]);
    const before = openFile();
    const history = steps();
    await user.click(screen.getByRole('button', { name: 'Add to the diagram' }));
    await user.click(within(await screen.findByRole('region', { name: 'Add from source preview' })).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(useUiStore.getState().sourcePreview).toBeNull());
    expect(steps()).toBe(history + 1);
    const after = openFile();
    expect(after.nodes).toHaveLength(before.nodes.length + 2);
    expect(after.edges).toHaveLength(before.edges.length + 1);
    for (const node of before.nodes) expect(after.nodes.find((entry) => entry.id === node.id)).toEqual(node);
    const added = after.nodes.filter((node) => !before.nodes.some((entry) => entry.id === node.id));
    expect(added.every((node) => node.evidence?.every((entry) => entry.source === id))).toBe(true);
    // Nothing is selected: what arrived is looked at, not acted on.
    expect(useEditorStore.getState().selection).toEqual({ nodes: [], edges: [] });
    expect(useUiStore.getState().toasts.at(-1)?.message).toBe('Added 2 shapes and 1 connector from shop.');
    // The rows say they are drawn now, lead to their shapes, and cannot be added again.
    const row = within(group('Applications')).getByText('catalog').closest('li')!;
    expect(row).toHaveTextContent('Drawn');
    expect(within(row).getByRole('button', { name: 'Go to the shape for catalog' })).toBeEnabled();
    expect(within(row).queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('group', { name: 'What was chosen' })).toBeNull();
    // One step back takes all of it away.
    act(() => useEditorStore.getState().undo());
    expect(everyNode()).toHaveLength(before.nodes.length);
    expect(everyEdge()).toHaveLength(before.edges.length);
    // And starts from nothing ticked: what went in is not chosen again behind the person's back.
    for (const box of within(panel()).getAllByRole('checkbox')) expect(box).not.toBeChecked();
  });

  it('drops the preview when the diagram changes under it', async () => {
    const { user } = await chosen([['Applications', 'catalog']]);
    await user.click(screen.getByRole('button', { name: 'Add to the diagram' }));
    await screen.findByRole('region', { name: 'Add from source preview' });
    act(() => void useEditorStore.getState().applyToFile('Rename', (file) => ({ ...file, metadata: { ...file.metadata, title: 'Renamed' } })));
    await waitFor(() => expect(useUiStore.getState().sourcePreview).toBeNull());
    expect(screen.queryByRole('region', { name: 'Add from source preview' })).toBeNull();
    expect(everyNode()).toHaveLength(3);
  });

  it('shows no bar when nothing can be added, and says why in one sentence', async () => {
    const user = userEvent.setup();
    const { id } = await connected();
    await read(id);
    // What a snapshot holds that its units do not say was read is not added.
    const latest = useSourcesStore.getState().snapshots[id]!.latest!;
    act(() => useSourcesStore.setState({ snapshots: { [id]: { latest: { ...latest, units: [] } } } }));
    await user.click(within(group('Applications')).getByRole('checkbox', { name: 'catalog' }));
    await user.click(screen.getByRole('button', { name: 'Add to the diagram' }));
    expect(await screen.findByText('The snapshot does not say the file it was read from was read.')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Add from source preview' })).toBeNull();
    expect(useUiStore.getState().sourcePreview).toBeNull();
  });

  it('offers the inside of a shape for parts of one thing, previews there, and adds them inside as one step', async () => {
    const user = userEvent.setup();
    const { id } = await connected();
    await read(id);
    // A read that says what its modules are part of: here, both of the storefront.
    const latest = useSourcesStore.getState().snapshots[id]!.latest!;
    const app = latest.facts.find((fact) => fact.kind === 'application' && fact.name === 'storefront')!;
    act(() => useSourcesStore.setState({ snapshots: { [id]: { latest: { ...latest, facts: latest.facts.map((fact) => (fact.kind === 'module' ? { ...fact, within: app.id } : fact)) } } } }));
    // Said to be parts of the storefront, they are listed under its name.
    expect(within(group('Parts inside them')).getAllByRole('listitem')[0]).toHaveTextContent(/^storefront$/);
    expect(within(panel()).queryByRole('region', { name: 'Projects in the folder' })).toBeNull();
    await user.click(within(group('Parts inside them')).getByRole('checkbox', { name: 'orders' }));
    await user.click(within(group('Parts inside them')).getByRole('checkbox', { name: 'storefront' }));
    expect(screen.queryByRole('button', { name: /^Add inside/ })).toBeNull();
    act(() => useEditorStore.getState().setSelection({ nodes: ['stock'], edges: [] }));
    // A data store holds no view of its own.
    expect(screen.queryByRole('button', { name: /^Add inside/ })).toBeNull();
    act(() => useEditorStore.getState().setSelection({ nodes: ['web'], edges: [] }));
    const before = openFile();
    const history = steps();
    await user.click(screen.getByRole('button', { name: 'Add inside Storefront' }));
    const bar = await screen.findByRole('region', { name: 'Add from source preview' });
    expect(bar).toHaveTextContent('2 shapes inside Storefront from shop');
    expect(useUiStore.getState().sourcePreview).toMatchObject({ path: ['web'], inside: { name: 'Storefront', from: [] } });
    expect(steps()).toBe(history);
    await user.click(within(bar).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(steps()).toBe(history + 1));
    const after = openFile();
    // The view that was on screen holds what it held; the two are inside the Storefront.
    expect(after.nodes.map((node) => node.id)).toEqual(before.nodes.map((node) => node.id));
    expect(after.nodes.find((node) => node.id === 'web')!.inside!.nodes).toHaveLength(2);
    for (const node of before.nodes.filter((entry) => entry.id !== 'web')) expect(after.nodes.find((entry) => entry.id === node.id)).toEqual(node);
  });

  it('offers "This is" for one fact and one shape it could be, and adds only its references', async () => {
    const { user, id } = await chosen([['Applications', 'orders']]);
    expect(screen.queryByRole('button', { name: /^This is/ })).toBeNull();
    act(() => useEditorStore.getState().setSelection({ nodes: ['stock'], edges: [] }));
    // A data store is not what an application could be.
    expect(screen.queryByRole('button', { name: /^This is/ })).toBeNull();
    act(() => useEditorStore.getState().setSelection({ nodes: ['orders'], edges: [] }));
    const before = openFile();
    const history = steps();
    await user.click(screen.getByRole('button', { name: 'This is Orders' }));
    await waitFor(() => expect(steps()).toBe(history + 1));
    const after = openFile();
    expect(after.nodes).toHaveLength(before.nodes.length);
    expect(after.edges).toEqual(before.edges);
    const orders = after.nodes.find((node) => node.id === 'orders')!;
    expect(orders.evidence).toEqual([expect.objectContaining({ source: id, path: 'docker-compose.yml', symbol: 'orders' })]);
    expect({ ...orders, evidence: undefined }).toEqual({ ...before.nodes.find((node) => node.id === 'orders')!, evidence: undefined });
    expect(within(group('Applications')).getByText('orders').closest('li')).toHaveTextContent('Drawn');
    // Two facts ticked: which one the shape is cannot be said.
    await user.click(within(group('Applications')).getByRole('checkbox', { name: 'catalog' }));
    await user.click(within(group('Applications')).getByRole('checkbox', { name: 'storefront' }));
    act(() => useEditorStore.getState().setSelection({ nodes: ['web'], edges: [] }));
    expect(screen.queryByRole('button', { name: /^This is/ })).toBeNull();
  });
});

describe('what else can be done with a source', () => {
  it('renames it in place, as one undo step', async () => {
    const user = userEvent.setup();
    const { id } = await connected();
    const name = screen.getByRole('textbox', { name: 'Source name' });
    await user.clear(name);
    await user.type(name, 'Shop repository{Enter}');
    expect(openFile().sources).toEqual([{ id, name: 'Shop repository' }]);
    act(() => useEditorStore.getState().undo());
    expect(openFile().sources).toEqual([{ id, name: 'shop' }]);
  });

  it('removes it from the diagram only after saying how many references name it, and that they stay', async () => {
    const user = userEvent.setup();
    const { id } = await connected();
    await read(id);
    await user.click(within(group('Applications')).getByRole('checkbox', { name: 'catalog' }));
    await user.click(screen.getByRole('button', { name: 'Add to the diagram' }));
    await user.click(within(await screen.findByRole('region', { name: 'Add from source preview' })).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(everyNode()).toHaveLength(4));
    await user.click(screen.getByRole('button', { name: 'More for shop' }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove from this diagram…' }));
    const form = screen.getByRole('group', { name: 'Remove shop from this diagram' });
    expect(form).toHaveTextContent('1 reference names this source. It stays in the diagram and can still be read.');
    await user.click(within(form).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(openFile().sources).toBeUndefined());
    expect(everyNode().find((node) => node.evidence?.length)?.evidence).toEqual([expect.objectContaining({ source: id })]);
  });

  it('disconnects from this device only after saying what goes and what stays', async () => {
    const user = userEvent.setup();
    const { id } = await connected();
    await read(id);
    const before = openFile();
    await user.click(screen.getByRole('button', { name: 'More for shop' }));
    await user.click(screen.getByRole('menuitem', { name: 'Disconnect from this device…' }));
    const form = screen.getByRole('group', { name: 'Disconnect shop from this device' });
    expect(form).toHaveTextContent('This device lets go of the folder and of what it read from it. The diagram keeps its references.');
    // Nothing has gone yet, and Cancel leaves it so.
    expect(useSourcesStore.getState().snapshots[id]?.latest).toBeDefined();
    await user.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Connected on this device')).toBeVisible();
    expect(useSourcesStore.getState().snapshots[id]?.latest).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'More for shop' }));
    await user.click(screen.getByRole('menuitem', { name: 'Disconnect from this device…' }));
    await user.click(within(screen.getByRole('group', { name: 'Disconnect shop from this device' })).getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByText('Not connected on this device')).toBeVisible();
    expect(panel()).toHaveTextContent('Not read yet');
    expect(openFile()).toBe(before);
    expect(openFile().sources).toEqual([{ id, name: 'shop' }]);
  });

  it('keeps what is read to a folder of the source, typed and completed from the folders it saw', async () => {
    const user = userEvent.setup();
    const { id, access } = await connected();
    await read(id);
    await user.click(screen.getByRole('button', { name: 'More for shop' }));
    await user.click(screen.getByRole('menuitem', { name: 'Change what is read…' }));
    const field = screen.getByRole('combobox', { name: 'Folder to read' });
    expect([...document.querySelectorAll('datalist option')].map((option) => option.getAttribute('value'))).toEqual(['orders', 'storefront']);
    await user.type(field, 'nowhere');
    await user.click(screen.getByRole('button', { name: 'Use this folder' }));
    expect(await screen.findByText('That is not a folder in this source.')).toBeVisible();
    await user.clear(field);
    await user.type(field, 'orders');
    await user.click(screen.getByRole('button', { name: 'Use this folder' }));
    expect(await screen.findByText('The next read keeps to orders.')).toBeVisible();
    expect(access.setScope).toHaveBeenLastCalledWith(expect.any(String), id, 'orders');
  });
});

describe('Escape', () => {
  it('closes the panel', async () => {
    await connected();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Close sources' }), { key: 'Escape' });
    expect(useUiStore.getState().sourcesPanelOpen).toBe(false);
  });

  it('puts a half-typed name back first, and leaves the panel open', async () => {
    const user = userEvent.setup();
    await connected();
    const name = screen.getByRole('textbox', { name: 'Source name' });
    await user.type(name, ' two');
    await user.keyboard('{Escape}');
    expect(name).toHaveValue('shop');
    expect(useUiStore.getState().sourcesPanelOpen).toBe(true);
  });
});

it('closes with the diagram it was opened on, so the next one shows nothing of it', async () => {
  await connected();
  expect(useUiStore.getState().sourcesPanelOpen).toBe(true);
  act(() => openDocument(shopDocument('d_another0001')));
  expect(useUiStore.getState().sourcesPanelOpen).toBe(false);
});
