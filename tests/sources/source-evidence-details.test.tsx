import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SourceEvidenceDetails } from '../../src/canvas/SourceEvidenceDetails';
import type { SourceEvidence } from '../../src/document/types';
import { setSourceAccess } from '../../src/sources/reach';
import { __resetSourcesDbForTests } from '../../src/sources/storage';
import { COLLAB_AT_REST, useCollabStore } from '../../src/store/collabStore';
import { useEditorStore } from '../../src/store/editorStore';
import { setSourceEditorReach } from '../../src/store/sourceEditor';
import { __resetSourcesStore, connectFolder, probeSource } from '../../src/store/sourcesStore';
import { useUiStore } from '../../src/store/uiStore';
import { fakeAccess, openDocument, openFile, shopDocument } from './panel-support';

/**
 * A shape's references, as Details shows them. Everything about a reference is in the file, so a
 * diagram opened with no connection reads the same; what this device can do about a source
 * (open a file, hold the references against the folder) appears only when its folder is here.
 */

const preferences = vi.hoisted(() => new Map<string, string>());
vi.mock('../../src/lib/preferences', () => ({
  readPreference: (key: string) => preferences.get(key) ?? null,
  writePreference: (key: string, value: string) => void preferences.set(key, value),
  removePreference: (key: string) => void preferences.delete(key),
}));

const COMPOSE = ['services:', '  orders:', '    image: shop/orders', '  db:', '    image: postgres:16', ''].join('\n');
const filler = (count: number) => Array.from({ length: count }, () => '# filler').join('\n');

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  preferences.clear();
  __resetSourcesDbForTests();
  __resetSourcesStore();
  useUiStore.setState(useUiStore.getInitialState(), true);
  useCollabStore.setState(COLLAB_AT_REST);
  openDocument(shopDocument());
});

afterEach(() => {
  cleanup();
  setSourceEditorReach(null);
  __resetSourcesStore();
});

/** The open diagram lists a source and a folder is connected for it; `references` are written against its id. */
async function withSource(files: Record<string, string>, references: (source: string) => SourceEvidence[]) {
  const fake = fakeAccess(files);
  setSourceAccess(fake.access);
  const made = (await connectFolder())!;
  return { ...fake, id: made.id, evidence: references(made.id) };
}

describe('a reference, with no connection at all', () => {
  it('says where, which source, how it is known, what it was read at and what read it', () => {
    openDocument({ ...shopDocument(), sources: [{ id: 'src_shop', name: 'shop' }] });
    setSourceAccess(null);
    render(
      <SourceEvidenceDetails
        sources={[
          { path: 'docker-compose.yml', line: 12, symbol: 'orders', basis: 'observed', source: 'src_shop', commit: 'a1b2c3d4e5f6a7b8c9d0', via: 'compose/1' },
          { path: 'docker-compose.yml', line: 15, symbol: 'db', basis: 'inferred', source: 'src_shop', explanation: 'Declared as a service whose image is a PostgreSQL image.' },
          { path: 'src/orders.ts', basis: 'observed' },
          { path: 'src/old.ts', basis: 'observed', source: 'src_gone' },
        ]}
      />,
    );
    const [first, second, third, fourth] = screen.getAllByRole('listitem');
    expect(first).toHaveTextContent('docker-compose.yml:12');
    expect(first).toHaveTextContent('orders');
    expect(within(first!).getByRole('button', { name: 'shop' })).toBeInTheDocument();
    expect(first).toHaveTextContent('read in source');
    expect(first).toHaveTextContent('at a1b2c3d');
    // What read it comes last.
    expect(first!.lastElementChild).toHaveTextContent('read by compose/1');
    expect(second).toHaveTextContent('inferred');
    expect(second).toHaveTextContent('Declared as a service whose image is a PostgreSQL image.');
    expect(second).toHaveTextContent('the folder as it was');
    expect(third).toHaveTextContent('no source named');
    expect(third).not.toHaveTextContent('the folder as it was');
    expect(fourth).toHaveTextContent('a source no longer listed');
    // Nothing here was asked of this device, and nothing is said about a connection.
    expect(screen.queryByText(/connected on this device/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /Check now|Open in editor|Connect/ })).toBeNull();
    expect(screen.getByText('Source evidence (4)')).toBeInTheDocument();
  });

  it('opens the panel on the source a reference names', async () => {
    const user = userEvent.setup();
    openDocument({ ...shopDocument(), sources: [{ id: 'src_shop', name: 'shop' }] });
    render(<SourceEvidenceDetails open sources={[{ path: 'docker-compose.yml', basis: 'observed', source: 'src_shop' }]} />);
    // The list is drawn again once the two store chunks have loaded, so a button taken before that
    // can be gone by the time the click lands (it failed on a slow CI runner). Wait for the second drawing.
    await screen.findByText('Not connected on this device');
    await user.click(screen.getByRole('button', { name: 'shop' }));
    expect(useUiStore.getState()).toMatchObject({ sourcesPanelOpen: true, sourcesPanelFocus: 'src_shop' });
  });

  it('shows nothing for an element that cites nothing', () => {
    const { container } = render(<SourceEvidenceDetails sources={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('with the source connected on this device', () => {
  it('holds this element’s references against the folder and says what it found, each in words, and stores nothing', async () => {
    const user = userEvent.setup();
    const far = `${filler(100)}\n  orders:\n`;
    const { evidence } = await withSource({ 'docker-compose.yml': COMPOSE, 'far/compose.yml': far, 'empty/compose.yml': '# nothing' }, (source) => [
      { path: 'docker-compose.yml', line: 2, symbol: 'orders', basis: 'observed', source },
      { path: 'far/compose.yml', line: 3, symbol: 'orders', basis: 'observed', source },
      { path: 'empty/compose.yml', line: 1, symbol: 'orders', basis: 'observed', source },
      { path: 'gone.yml', basis: 'observed', source },
      { path: 'src/orders.ts', basis: 'observed' },
    ]);
    const before = openFile();
    const revision = useEditorStore.getState().revision;
    render(<SourceEvidenceDetails open sources={evidence} />);
    expect(await screen.findByText('Connected on this device')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Check now' }));
    const items = screen.getAllByRole('listitem');
    expect(await within(items[0]!).findByText('still there')).toBeVisible();
    expect(within(items[1]!).getByText('moved to line 101')).toBeVisible();
    expect(within(items[2]!).getByText('no longer found')).toBeVisible();
    expect(within(items[3]!).getByText('no longer found')).toBeVisible();
    // A reference that names no source is not this folder's to answer for.
    expect(within(items[4]!).queryByRole('status')).toBeNull();
    for (const item of items) expect(item).not.toHaveTextContent(/error|drift|violation|broken/i);
    // Said with when: an answer is about a moment.
    expect(screen.getByText('checked just now')).toBeVisible();
    // A view: the diagram, its history and what is saved are as they were.
    expect(openFile()).toBe(before);
    expect(useEditorStore.getState().revision).toBe(revision);
  });

  it('lets an answer go when the connection changes, so an old one never sits beside a new state', async () => {
    const user = userEvent.setup();
    const { id, connected, evidence } = await withSource({ 'docker-compose.yml': COMPOSE }, (source) => [{ path: 'docker-compose.yml', line: 2, symbol: 'orders', basis: 'observed', source }]);
    const view = render(<SourceEvidenceDetails open sources={evidence} />);
    await user.click(await screen.findByRole('button', { name: 'Check now' }));
    expect(await screen.findByText('still there')).toBeVisible();
    connected.clear();
    await act(async () => void (await probeSource(id)));
    expect(screen.queryByText('still there')).toBeNull();
    expect(screen.queryByText(/^checked /)).toBeNull();
    expect(screen.getByText('Not connected on this device')).toBeVisible();
    // And when the references themselves are other ones.
    connected.add(id);
    await act(async () => void (await probeSource(id)));
    await user.click(await screen.findByRole('button', { name: 'Check now' }));
    expect(await screen.findByText('still there')).toBeVisible();
    view.rerender(<SourceEvidenceDetails open sources={[...evidence]} />);
    expect(screen.queryByText('still there')).toBeNull();
    expect(screen.queryByText(/^checked /)).toBeNull();
  });

  it('opens a reference in the chosen editor, or leads to the setting when none is chosen', async () => {
    const user = userEvent.setup();
    const open = vi.fn(async () => true);
    const choose = vi.fn();
    let chosen = false;
    const listeners = new Set<() => void>();
    setSourceEditorReach({ chosen: () => chosen, subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)), open, choose });
    const { id, evidence } = await withSource({ 'docker-compose.yml': COMPOSE }, (source) => [{ path: 'docker-compose.yml', line: 2, symbol: 'orders', basis: 'observed', source }]);
    render(<SourceEvidenceDetails open sources={evidence} />);
    await user.click(await screen.findByRole('button', { name: 'Choose an editor…' }));
    expect(choose).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Open in editor' })).toBeNull();
    chosen = true;
    act(() => listeners.forEach((listener) => listener()));
    await user.click(screen.getByRole('button', { name: 'Open in editor' }));
    expect(open).toHaveBeenCalledWith(id, 'docker-compose.yml', 2);
    expect(screen.queryByRole('button', { name: 'Choose an editor…' })).toBeNull();
  });

  it('offers no editor in a browser', async () => {
    const { evidence } = await withSource({ 'docker-compose.yml': COMPOSE }, (source) => [{ path: 'docker-compose.yml', basis: 'observed', source }]);
    render(<SourceEvidenceDetails open sources={evidence} />);
    expect(await screen.findByRole('button', { name: 'Check now' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /editor/ })).toBeNull();
  });
});

describe('with the source not connected on this device', () => {
  it('says so, with the way to connect, and nothing to check', async () => {
    const user = userEvent.setup();
    const { connected, evidence } = await withSource({ 'docker-compose.yml': COMPOSE }, (source) => [{ path: 'docker-compose.yml', basis: 'observed', source }]);
    connected.clear();
    render(<SourceEvidenceDetails open sources={evidence} />);
    expect(await screen.findByText('Not connected on this device')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Connect…' }));
    expect(await screen.findByText('Connected on this device')).toBeVisible();
  });

  it('loads nothing about a connection until the list is unfolded', async () => {
    const { access, evidence } = await withSource({ 'docker-compose.yml': COMPOSE }, (source) => [{ path: 'docker-compose.yml', basis: 'observed', source }]);
    vi.mocked(access.open).mockClear();
    render(<SourceEvidenceDetails sources={evidence} />);
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    expect(access.open).not.toHaveBeenCalled();
    expect(screen.queryByText(/connected on this device/i)).toBeNull();
  });
});

describe('a collaborator, where the owner keeps references to themselves', () => {
  it('says so in one quiet line where the references would be', () => {
    useCollabStore.setState({ ...COLLAB_AT_REST, role: 'guest', status: 'live', sharesSources: false });
    render(<SourceEvidenceDetails sources={undefined} />);
    expect(screen.getByText('The owner is not sharing source references.')).toBeVisible();
  });

  it('says nothing when they are shared, or when nobody is in a session', () => {
    useCollabStore.setState({ ...COLLAB_AT_REST, role: 'guest', status: 'live', sharesSources: true });
    const shared = render(<SourceEvidenceDetails sources={undefined} />);
    expect(shared.container).toBeEmptyDOMElement();
    shared.unmount();
    useCollabStore.setState(COLLAB_AT_REST);
    expect(render(<SourceEvidenceDetails sources={undefined} />).container).toBeEmptyDOMElement();
  });
});
