import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setEntryOpener, setLibraryHost } from '../../src/host/library';
import type { LibraryHost } from '../../src/library/host';
import { applyPatch, type MetaPatch } from '../../src/library/meta';
import type { LibraryEntry, LibrarySnapshot } from '../../src/library/types';
import { useUiStore } from '../../src/store/uiStore';
import { LibraryWorkspace } from '../../src/ui/Library/workspace/LibraryWorkspace';
import type { WorkspaceActions } from '../../src/ui/Library/workspace/actions';
import { counts, foldersIn, headingOf, listing, newDiagramPlace, NO_FILTERS, syncNote, whenOf, whereOf } from '../../src/ui/Library/workspace/model';

// The sidebar, the view and the order are preferences: kept in a map, so no test leaves one behind.
const prefs = vi.hoisted(() => new Map<string, string>());
vi.mock('../../src/lib/preferences', () => ({
  readPreference: (key: string) => prefs.get(key) ?? null,
  writePreference: (key: string, value: string) => void prefs.set(key, value),
  removePreference: (key: string) => void prefs.delete(key),
}));

// A saved version to look at, and the page's own renderer, which Quick Look must never call.
vi.mock('../../src/ui/Library/workspace/versions', async () => {
  const { createDocument } = await import('../../src/document/factory');
  return {
    versionsOf: async () => [{ oid: 'v1', at: Date.UTC(2026, 10, 30), message: 'Before the split' }],
    versionText: async () => JSON.stringify(createDocument('Checkout saga')),
  };
});
const pageRender = vi.hoisted(() => vi.fn());
vi.mock('../../src/render/svg/document', async (original) => ({ ...(await original<object>()), renderDocumentSvg: pageRender }));

const NOW = Date.UTC(2026, 11, 2);
const DAY = 86_400_000;

const entry = (id: string, name: string, extra: Partial<LibraryEntry> = {}): LibraryEntry => ({
  id,
  root: 'browser',
  origin: 'browser',
  name,
  updatedAt: NOW - DAY,
  available: true,
  revision: 'r',
  derivedState: 'fresh',
  meta: {},
  ...extra,
});

const library = (): LibrarySnapshot => ({
  entries: [
    entry('a', 'Checkout saga', { project: 'p1', updatedAt: NOW - 2 * DAY }),
    entry('b', 'Order processing', { project: 'p1', meta: { pinned: 1 } }),
    entry('c', 'Old sketch', { updatedAt: NOW - 90 * DAY }),
    entry('d', 'Retired', { meta: { archived: 2 } }),
    entry('e', 'Payments', { project: 'p2', origin: 'file', relPath: 'flows/payments.draftcanvas', meta: { collections: { c1: 3 } } }),
  ],
  projects: [
    { id: 'p1', name: 'Storefront' },
    { id: 'p2', name: 'Payments' },
  ],
  collections: [{ id: 'c1', name: 'For review' }],
  coverage: [{ root: 'browser', state: 'complete', listed: 5, read: 5 }],
  readOnly: false,
});

describe('the Library model', () => {
  it('keeps archived diagrams out of every place but Archive and the collections they are in', () => {
    const snapshot = library();
    const ids = (kind: 'everything' | 'archive' | 'pinned' | 'recent' | 'drafts') => listing(snapshot, { kind }, NO_FILTERS, 'name', NOW).entries.map((e) => e.id);
    expect(ids('everything')).toEqual(['a', 'c', 'b', 'e']);
    expect(ids('archive')).toEqual(['d']);
    expect(ids('pinned')).toEqual(['b']);
    expect(ids('recent')).toEqual(['b', 'e', 'a']);
    expect(ids('drafts')).toEqual(['c']);
  });

  it('narrows by project and time, and orders by name or edit with stable ties', () => {
    const snapshot = library();
    expect(listing(snapshot, { kind: 'everything' }, { projects: ['p1'], range: 'any' }, 'edited', NOW).entries.map((e) => e.id)).toEqual(['b', 'a']);
    expect(listing(snapshot, { kind: 'everything' }, { projects: [], range: 'older' }, 'edited', NOW).entries.map((e) => e.id)).toEqual(['c']);
  });

  it('lists search matches in the search’s order and counts those left in Archive', () => {
    const result = listing(library(), { kind: 'everything' }, NO_FILTERS, 'name', NOW, ['e', 'd', 'a']);
    expect(result.entries.map((e) => e.id)).toEqual(['e', 'a']);
    expect(result.inArchive).toBe(1);
  });

  it('counts every place and finds a project’s folders', () => {
    const snapshot = library();
    const all = counts(snapshot, NOW);
    expect([all.get('everything'), all.get('archive'), all.get('pinned'), all.get('project:p1'), all.get('collection:c1')]).toEqual([4, 1, 1, 2, 1]);
    expect(foldersIn(snapshot, 'p2')).toEqual(['flows']);
    expect(listing(snapshot, { kind: 'project', id: 'p2', folder: 'flows' }, NO_FILTERS, 'name', NOW).entries.map((e) => e.id)).toEqual(['e']);
  });

  it('never narrows a project by the project filter: it is already the only one listed', () => {
    expect(listing(library(), { kind: 'project', id: 'p1' }, { projects: ['p2'], range: 'any' }, 'name', NOW).entries.map((e) => e.id)).toEqual(['a', 'b']);
  });

  it('heads a page with its own name and numbers, never the whole library’s beside a project’s', () => {
    const snapshot = library();
    const ago = (ms: number) => `${Math.round((NOW - ms) / DAY)} days ago`;
    expect(headingOf(snapshot, { kind: 'everything' }, NOW, ago)).toEqual({ eyebrow: 'Library', trail: [], title: 'Everything', facts: ['4 diagrams', '2 projects'] });
    expect(headingOf(snapshot, { kind: 'project', id: 'p1' }, NOW, ago)).toEqual({ eyebrow: 'Project', trail: [], title: 'Storefront', facts: ['2 diagrams', 'Edited 1 days ago'] });
    // A folder is named for itself, under the project it is in.
    const folder = headingOf(snapshot, { kind: 'project', id: 'p2', folder: 'flows' }, NOW, ago);
    expect([folder.eyebrow, folder.title, folder.trail]).toEqual(['Folder', 'flows', [{ label: 'Payments', scope: { kind: 'project', id: 'p2' } }]]);
    expect(headingOf(snapshot, { kind: 'collection', id: 'c1' }, NOW, ago)).toMatchObject({ eyebrow: 'Collection', title: 'For review', facts: ['1 diagram'] });
    expect(headingOf(snapshot, { kind: 'smart', id: 'older' }, NOW, ago)).toMatchObject({ eyebrow: 'Smart view', title: 'From a while ago' });
  });

  it('makes a new diagram in the project on screen, and nowhere a view is not a place', () => {
    expect(newDiagramPlace({ kind: 'project', id: 'p2', folder: 'flows' })).toEqual({ project: 'p2', folder: 'flows' });
    expect(newDiagramPlace({ kind: 'project', id: 'p1' })).toEqual({ project: 'p1' });
    // Ways of looking, not places a file is kept: the host starts one where it always does.
    for (const scope of [{ kind: 'everything' }, { kind: 'recent' }, { kind: 'pinned' }, { kind: 'smart', id: 'architecture' }, { kind: 'collection', id: 'c1' }] as const) expect(newDiagramPlace(scope)).toBe('default');
    // What was put away: nothing is made there.
    expect(newDiagramPlace({ kind: 'archive' })).toBeNull();
    expect(newDiagramPlace({ kind: 'deleted' })).toBeNull();
  });

  it('says nothing about a library in step, and says when a folder can’t be reached or is still being read', () => {
    const snapshot = library();
    expect(syncNote(snapshot, { kind: 'everything' })).toBeNull();
    expect(syncNote(snapshot, { kind: 'project', id: 'p1' })).toBeNull();
    const away: LibrarySnapshot = { ...snapshot, coverage: [...snapshot.coverage, { root: 'p2', state: 'unavailable', listed: 1, read: 1 }] };
    expect(syncNote(away, { kind: 'project', id: 'p2' })).toMatchObject({ tone: 'caution', retry: 'p2' });
    expect(syncNote(away, { kind: 'everything' })).toEqual({ tone: 'caution', text: 'Payments can’t be reached right now' });
    // What was last known is kept: the diagram is still listed.
    expect(listing(away, { kind: 'project', id: 'p2' }, NO_FILTERS, 'name', NOW).entries.map((e) => e.id)).toEqual(['e']);
    const reading: LibrarySnapshot = { ...snapshot, entries: snapshot.entries.map((e) => (e.id === 'a' ? { ...e, derivedState: 'pending' } : e.id === 'b' ? { ...e, derivedState: 'unreadable' } : e)) };
    // One that can't be read is not waiting to be: only the pending one is counted.
    expect(syncNote(reading, { kind: 'project', id: 'p1' })).toEqual({ tone: 'quiet', text: 'Reading 1 more diagram…' });
  });

  it('says where and when a diagram is only as far as the page does not', () => {
    const snapshot = library();
    const name = (id: string | undefined) => snapshot.projects.find((project) => project.id === id)?.name;
    const payments = snapshot.entries.find((e) => e.id === 'e')!;
    expect(whereOf(payments, { kind: 'everything' }, name)).toBe('Payments / flows');
    expect(whereOf(payments, { kind: 'project', id: 'p2' }, name)).toBe('flows');
    expect(whereOf(payments, { kind: 'project', id: 'p2', folder: 'flows' }, name)).toBe('');
    expect(whereOf(entry('q', 'Sketch', { origin: 'draft', draft: 'q_1' }), { kind: 'everything' }, name)).toBe('Draft');
    const opened = entry('o', 'Opened', { updatedAt: NOW - 9 * DAY, meta: { openedAt: NOW - DAY } });
    const ago = (ms: number) => `${Math.round((NOW - ms) / DAY)}d`;
    expect(whenOf(opened, false, ago)).toBe('9d');
    expect(whenOf(opened, true, ago)).toBe('Opened 1d');
  });
});

/** A library over a snapshot, for the component: patches apply, search matches names. */
function fakeHost(snapshot: LibrarySnapshot) {
  let current = snapshot;
  const listeners = new Set<(s: LibrarySnapshot) => void>();
  let seq = 10;
  const host: LibraryHost & { patches: MetaPatch[] } = {
    patches: [],
    snapshot: () => current,
    entry: (id) => current.entries.find((e) => e.id === id),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh: async () => {},
    pause: () => {},
    resume: () => {},
    readingPaused: () => false,
    prioritize: () => {},
    search: async (query) => {
      const hits = current.entries.filter((e) => e.name.toLowerCase().includes(query.toLowerCase())).map((e) => ({ id: e.id, tier: 'title-prefix' as const, text: e.name }));
      return { result: { hits, total: hits.length }, listed: current.entries.length, read: current.entries.length };
    },
    preview: async () => null,
    draw: async () => null,
    update: async (patches) => {
      host.patches.push(...patches);
      seq += 1;
      current = { ...current, entries: current.entries.map((e) => patches.reduce((meta, patch) => (patch.ids.includes(e.id) ? { ...e, meta: applyPatch(e.meta, patch, seq, NOW) } : meta), e)) };
      for (const listener of listeners) listener(current);
      return true;
    },
    createCollection: async () => null,
    renameCollection: async () => false,
    deleteCollection: async () => false,
    clearCache: async () => true,
    removable: (entry) => entry.origin === 'browser',
    remove: async (ids) => host.update([{ op: 'delete', ids: [...ids] }]),
    deleted: async () =>
      current.entries.filter((e) => e.meta.deleted !== undefined).map((e) => ({ id: e.id, title: e.name, deletedAt: NOW, expiresAt: NOW + 30 * 86_400_000 })),
    restore: async (ids) => host.update([{ op: 'undelete', ids: [...ids] }]),
    purge: async () => [],
    setFolio: async () => true,
    related: async () => [],
    close: () => {},
  };
  return host;
}

describe('LibraryWorkspace', () => {
  beforeEach(() => {
    prefs.clear();
    useUiStore.setState({ workspace: 'adequate', libraryWorkspace: { scope: { kind: 'everything' }, filters: { projects: [], range: 'any' }, query: '', focused: 0, scrollTop: 0 } });
  });
  afterEach(() => {
    act(() => setLibraryHost(null));
    setEntryOpener(null);
  });

  function show(actions: Partial<WorkspaceActions> = {}, snapshot: LibrarySnapshot = library()) {
    const host = fakeHost(snapshot);
    act(() => setLibraryHost(host));
    const onClose = vi.fn();
    const opened: string[] = [];
    setEntryOpener(async (e) => void opened.push(e.id));
    const newDiagram = vi.fn();
    render(<LibraryWorkspace actions={{ newDiagram, ...actions }} brand={<span>Draft Canvas</span>} onClose={onClose} />);
    return { host, onClose, opened, newDiagram };
  }

  it('lists diagrams, opens one, and leaves for Home on Escape', async () => {
    const { onClose, opened } = show();
    const list = screen.getByRole('list', { name: 'Diagrams' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    await userEvent.click(within(list).getByRole('button', { name: /^Checkout saga/ }));
    expect(opened).toEqual(['a']);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('searches, says how many match and how many more are in Archive', async () => {
    show();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Find in the library' }), 'r');
    await waitFor(() => expect(screen.getByText(/“r”/)).toHaveTextContent('1 diagram matches “r” · 1 more in Archive'));
    await userEvent.clear(screen.getByRole('searchbox', { name: 'Find in the library' }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Find in the library' }), 'zzz');
    await waitFor(() => expect(screen.getByText(/Nothing here goes by that name/)).toBeInTheDocument());
  });

  it('selects several, pins them in one go, and offers to undo', async () => {
    const { host } = show();
    const notify = vi.fn();
    const original = useUiStore.getState().notify;
    useUiStore.setState({ notify });
    try {
      await userEvent.click(screen.getByRole('button', { name: 'Select Checkout saga' }));
      await userEvent.click(screen.getByRole('button', { name: 'Select Old sketch' }));
      const bar = screen.getByRole('toolbar', { name: '2 selected' });
      await userEvent.click(within(bar).getByRole('button', { name: /Pin/ }));
      expect(host.patches).toEqual([{ op: 'pin', ids: ['a', 'c'] }]);
      expect(notify).toHaveBeenCalledWith('Pinned 2 diagrams', 'info', expect.objectContaining({ label: 'Undo' }));
    } finally {
      useUiStore.setState({ notify: original });
    }
  });

  it('moves selected diagrams to Recently deleted with Undo, and lists them there', async () => {
    const { host } = show();
    const notify = vi.fn();
    const original = useUiStore.getState().notify;
    useUiStore.setState({ notify });
    try {
      await userEvent.click(screen.getByRole('button', { name: 'Select Checkout saga' }));
      await userEvent.click(within(screen.getByRole('toolbar', { name: '1 selected' })).getByRole('button', { name: /Delete/ }));
      expect(host.patches).toEqual([{ op: 'delete', ids: ['a'] }]);
      expect(notify).toHaveBeenCalledWith('Moved Checkout saga to Recently deleted', 'info', expect.objectContaining({ label: 'Undo' }));
      expect(screen.queryByRole('button', { name: /^Checkout saga/ })).toBeNull();
      await userEvent.click(within(screen.getByRole('navigation', { name: 'Library' })).getByRole('button', { name: /Recently deleted\s*1/ }));
      const deleted = screen.getByRole('region', { name: 'Recently deleted' });
      expect(within(deleted).getByText('Checkout saga')).toBeInTheDocument();
      await userEvent.click(within(deleted).getByRole('button', { name: 'Restore Checkout saga' }));
      expect(host.patches.at(-1)).toEqual({ op: 'undelete', ids: ['a'] });
    } finally {
      useUiStore.setState({ notify: original });
    }
  });

  it('opens Quick Look on Space and closes it on Escape, back on the card', async () => {
    show();
    const card = screen.getByRole('button', { name: /^Checkout saga/ });
    card.focus();
    await userEvent.keyboard(' ');
    const look = screen.getByRole('dialog', { name: 'Quick Look: Checkout saga' });
    expect(within(look).getByRole('button', { name: 'Open' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes Quick Look when the diagram looked at leaves the list, rather than looking at the next one', async () => {
    const { host } = show();
    const card = screen.getByRole('button', { name: /^Checkout saga/ });
    card.focus();
    await userEvent.keyboard(' ');
    expect(screen.getByRole('dialog', { name: 'Quick Look: Checkout saga' })).toBeInTheDocument();
    // Another window archives it: its place in the list is now another diagram's.
    await act(async () => void (await host.update([{ op: 'archive', ids: ['a'] }])));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps looking at the same diagram when others come and go above it', async () => {
    const { host } = show();
    const card = screen.getByRole('button', { name: /^Checkout saga/ });
    card.focus();
    await userEvent.keyboard(' ');
    expect(screen.getByRole('dialog', { name: 'Quick Look: Checkout saga' })).toBeInTheDocument();
    // The one above it goes: this one moves up a place, and is still the one looked at.
    await act(async () => void (await host.update([{ op: 'archive', ids: ['b'] }])));
    expect(screen.getByRole('dialog', { name: 'Quick Look: Checkout saga' })).toBeInTheDocument();
  });

  it('undoes an archive by putting back only what it archived, in a collection that lists archived diagrams too', async () => {
    const snapshot = library();
    snapshot.entries = snapshot.entries.map((e) => (e.id === 'd' ? { ...e, meta: { archived: 2, collections: { c1: 4 } } } : e));
    const { host } = show({}, snapshot);
    const notify = vi.fn();
    const original = useUiStore.getState().notify;
    useUiStore.setState({ notify });
    try {
      await userEvent.click(within(screen.getByRole('navigation', { name: 'Library' })).getByRole('button', { name: /For review/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Select Retired' }));
      await userEvent.click(screen.getByRole('button', { name: 'Select Payments' }));
      await userEvent.click(within(screen.getByRole('toolbar', { name: '2 selected' })).getByRole('button', { name: /Archive/ }));
      expect(host.patches).toEqual([{ op: 'archive', ids: expect.arrayContaining(['d', 'e']) }]);
      const undo = notify.mock.calls.at(-1)![2] as { run: () => void };
      undo.run();
      // `d` was in Archive before: only `e` comes out.
      await waitFor(() => expect(host.patches.at(-1)).toEqual({ op: 'unarchive', ids: ['e'] }));
    } finally {
      useUiStore.setState({ notify: original });
    }
  });

  it('draws a saved version on the library worker, never on the page', async () => {
    const { host } = show();
    const draw = vi.fn(async () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', background: '#ffffff' }));
    host.draw = draw;
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:version'), revokeObjectURL: vi.fn() }));
    try {
      screen.getByRole('button', { name: /^Checkout saga/ }).focus();
      await userEvent.keyboard(' ');
      const look = screen.getByRole('dialog', { name: 'Quick Look: Checkout saga' });
      await userEvent.click(within(look).getByRole('button', { name: /Versions/ }));
      await userEvent.click(await within(look).findByRole('button', { name: /Before the split/ }));
      await waitFor(() => expect(within(look).getByRole('img', { name: /as it was/ })).toHaveAttribute('src', 'blob:version'));
      expect(draw).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ title: 'Checkout saga' }) }), expect.objectContaining({ theme: expect.any(String) }));
      expect(pageRender).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('lists places, projects and collections in the sidebar, counting only what a name does not say', async () => {
    show();
    const rail = screen.getByRole('navigation', { name: 'Library' });
    // A place is not counted; a project and a collection say how much they hold.
    expect(within(rail).getByRole('button', { name: 'Archive' })).toBeInTheDocument();
    expect(within(rail).getByRole('button', { name: /^Storefront\s*2$/ })).toBeInTheDocument();
    expect(within(rail).getByRole('button', { name: /^For review\s*1$/ })).toBeInTheDocument();
    await userEvent.click(within(rail).getByRole('button', { name: /Storefront/ }));
    expect(within(screen.getByRole('list', { name: 'Diagrams' })).getAllByRole('listitem')).toHaveLength(2);
  });

  it('puts the sidebar away and brings it back where it was, remembering the choice', async () => {
    show();
    const rail = screen.getByRole('navigation', { name: 'Library' });
    await userEvent.click(within(rail).getByRole('button', { name: /Storefront/ }));
    const toggle = screen.getByRole('button', { name: 'Browse' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(toggle);
    expect(screen.queryByRole('navigation', { name: 'Library' })).toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(prefs.get('library-rail')).toBe('hidden');
    // The page is where it was: the project, and its two diagrams.
    expect(screen.getByRole('heading', { level: 1, name: 'Storefront' })).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Diagrams' })).getAllByRole('listitem')).toHaveLength(2);
    await userEvent.click(toggle);
    expect(within(screen.getByRole('navigation', { name: 'Library' })).getByRole('button', { name: /Storefront/ })).toHaveAttribute('aria-current', 'page');
  });

  it('names the page for where it is, with that place’s own numbers', async () => {
    show();
    expect(screen.getByRole('heading', { level: 1, name: 'Everything' })).toBeInTheDocument();
    expect(screen.getByText('4 diagrams · 2 projects')).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Library' })).getByRole('button', { name: /Storefront/ }));
    expect(screen.getByRole('heading', { level: 1, name: 'Storefront' })).toBeInTheDocument();
    expect(screen.getByText(/^2 diagrams · Edited /)).toBeInTheDocument();
    // The library's totals are not said beside the project's.
    expect(screen.queryByText(/2 projects/)).toBeNull();
    // In a project a card does not repeat the project's name.
    expect(screen.getByRole('button', { name: /^Checkout saga/ })).not.toHaveTextContent('Storefront');
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Where you are' })).getByRole('button', { name: 'Library' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Everything' })).toBeInTheDocument();
  });

  it('has one New diagram, which goes where the page is', async () => {
    const { newDiagram } = show();
    expect(screen.getAllByRole('button', { name: /New (diagram|canvas)/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'New diagram' }));
    expect(newDiagram).toHaveBeenLastCalledWith(undefined);
    const rail = screen.getByRole('navigation', { name: 'Library' });
    await userEvent.click(within(rail).getByRole('button', { name: /^Payments/ }));
    await userEvent.click(within(rail).getByRole('button', { name: 'flows' }));
    expect(screen.getAllByRole('button', { name: /New (diagram|canvas)/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'New diagram' }));
    expect(newDiagram).toHaveBeenLastCalledWith({ project: 'p2', folder: 'flows' });
    // A collection is not a place a file is kept: the host starts one where it always does.
    await userEvent.click(within(rail).getByRole('button', { name: /For review/ }));
    await userEvent.click(screen.getByRole('button', { name: 'New diagram' }));
    expect(newDiagram).toHaveBeenLastCalledWith(undefined);
    // Nothing is made in what was put away.
    await userEvent.click(within(rail).getByRole('button', { name: 'Archive' }));
    expect(screen.queryByRole('button', { name: 'New diagram' })).toBeNull();
  });

  it('keeps what is done to a project in its menu, and offers no scan to press', async () => {
    const refreshProject = vi.fn();
    const disconnect = vi.fn();
    const { host } = show({ refreshProject, projectMenu: () => [{ label: 'Disconnect project…', careful: true, run: disconnect }] });
    const setFolio = vi.spyOn(host, 'setFolio');
    // Outside a project there is nothing of a project's on the page.
    expect(screen.queryByRole('button', { name: 'Project options' })).toBeNull();
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Library' })).getByRole('button', { name: /Storefront/ }));
    for (const name of [/Scan again/, /Remove from Home/, /Pin project/, /Refresh/, /Disconnect/]) expect(screen.queryByRole('button', { name })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Project options' }));
    const menu = screen.getByRole('menu', { name: 'Project options' });
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Pin project', 'Refresh', 'Disconnect project…']);
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Pin project' }));
    expect(setFolio).toHaveBeenCalledWith('p1', { pinned: true });
    await userEvent.click(screen.getByRole('button', { name: 'Project options' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Refresh' }));
    expect(refreshProject).toHaveBeenCalledWith('p1');
  });

  it('tells the host when a project comes into view, and says when its folder can’t be reached', async () => {
    const visitProject = vi.fn();
    const refreshProject = vi.fn();
    const snapshot = library();
    show({ visitProject, refreshProject }, { ...snapshot, coverage: [...snapshot.coverage, { root: 'p2', state: 'unavailable', listed: 1, read: 1 }] });
    expect(visitProject).not.toHaveBeenCalled();
    const rail = screen.getByRole('navigation', { name: 'Library' });
    expect(within(rail).getByRole('button', { name: /^Payments, can’t be reached right now$/ })).toBeInTheDocument();
    await userEvent.click(within(rail).getByRole('button', { name: /^Payments/ }));
    expect(visitProject).toHaveBeenCalledTimes(1);
    expect(visitProject).toHaveBeenCalledWith('p2');
    // What was last known is still listed, and nothing is made where nothing can be written.
    expect(screen.getByRole('status')).toHaveTextContent('This folder can’t be reached right now. What was last known about it is kept.');
    expect(within(screen.getByRole('list', { name: 'Diagrams' })).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'New diagram' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Look again' }));
    expect(refreshProject).toHaveBeenCalledWith('p2');
  });

  it('filters from one menu, and shows what narrows the view as something to take off', async () => {
    show();
    expect(screen.queryByRole('group', { name: 'Filters' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
    await userEvent.click(within(screen.getByRole('menu', { name: 'Filter' })).getByRole('menuitemcheckbox', { name: 'Storefront' }));
    expect(within(screen.getByRole('list', { name: 'Diagrams' })).getAllByRole('listitem')).toHaveLength(2);
    const chips = screen.getByRole('group', { name: 'Filters' });
    await userEvent.click(within(chips).getByRole('button', { name: 'Remove filter: Storefront' }));
    expect(within(screen.getByRole('list', { name: 'Diagrams' })).getAllByRole('listitem')).toHaveLength(4);
    expect(screen.queryByRole('group', { name: 'Filters' })).toBeNull();
    // Inside a project there is one project: the menu offers none to choose between.
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Library' })).getByRole('button', { name: /Storefront/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
    expect(within(screen.getByRole('menu', { name: 'Filter' })).queryByRole('menuitemcheckbox', { name: 'Payments' })).toBeNull();
  });

  it('lets a filter for a project that is gone narrow nothing', () => {
    useUiStore.setState({ libraryWorkspace: { scope: { kind: 'everything' }, filters: { projects: ['gone'], range: 'any' }, query: '', focused: 0, scrollTop: 0 } });
    show();
    // Nothing offers to take it off any more, so it must not empty the page either.
    expect(within(screen.getByRole('list', { name: 'Diagrams' })).getAllByRole('listitem')).toHaveLength(4);
    expect(screen.queryByRole('group', { name: 'Filters' })).toBeNull();
  });

  it('visits a project once as it comes into view, not each time the host’s actions are rebuilt', () => {
    useUiStore.setState({ libraryWorkspace: { scope: { kind: 'project', id: 'p1' }, filters: { projects: [], range: 'any' }, query: '', focused: 0, scrollTop: 0 } });
    const host = fakeHost(library());
    act(() => setLibraryHost(host));
    const first = vi.fn();
    const view = render(<LibraryWorkspace actions={{ newDiagram: vi.fn(), visitProject: first }} brand={<span>Draft Canvas</span>} onClose={vi.fn()} />);
    expect(first).toHaveBeenCalledTimes(1);
    const again = vi.fn();
    view.rerender(<LibraryWorkspace actions={{ newDiagram: vi.fn(), visitProject: again }} brand={<span>Draft Canvas</span>} onClose={vi.fn()} />);
    expect(again).not.toHaveBeenCalled();
  });

  it('shows the same diagrams as a list, and orders both from one control', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(prefs.get('library-mode')).toBe('list');
    const names = () => within(screen.getByRole('list', { name: 'Diagrams' })).getAllByRole('listitem').map((item) => item.querySelector('.dc-ws-card-name')?.textContent);
    expect(names()).toEqual(['Order processing', 'Payments', 'Checkout saga', 'Old sketch']);
    await userEvent.click(screen.getByRole('button', { name: 'Order: Last edited' }));
    await userEvent.click(within(screen.getByRole('menu', { name: 'Order' })).getByRole('menuitemcheckbox', { name: 'Name' }));
    expect(names()).toEqual(['Checkout saga', 'Old sketch', 'Order processing', 'Payments']);
    await userEvent.click(screen.getByRole('button', { name: 'Gallery' }));
    expect(names()).toEqual(['Checkout saga', 'Old sketch', 'Order processing', 'Payments']);
  });

  it('says why a diagram has no drawing: a blank page, a file not where it was', () => {
    const snapshot = library();
    show({}, {
      ...snapshot,
      entries: [
        ...snapshot.entries,
        entry('blank', 'Nothing yet', { shape: { nodes: [], edges: [] } as never }),
        entry('gone', 'Moved away', { available: false, meta: { pinned: 4 } }),
      ],
    });
    expect(screen.getByRole('button', { name: /^Still a blank page Nothing yet/ })).toBeInTheDocument();
    // A file that is not where it was is kept where someone organized it, and says so.
    act(() => useUiStore.getState().setLibraryWorkspace({ scope: { kind: 'pinned' } }));
    expect(screen.getByRole('button', { name: /^Moved away.*Not where it was/ })).toBeInTheDocument();
  });
});
