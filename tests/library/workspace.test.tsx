import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setEntryOpener, setLibraryHost } from '../../src/host/library';
import type { LibraryHost } from '../../src/library/host';
import { applyPatch, type MetaPatch } from '../../src/library/meta';
import type { LibraryEntry, LibrarySnapshot } from '../../src/library/types';
import { useUiStore } from '../../src/store/uiStore';
import { LibraryWorkspace } from '../../src/ui/Library/workspace/LibraryWorkspace';
import { counts, foldersIn, listing, NO_FILTERS } from '../../src/ui/Library/workspace/model';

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
    useUiStore.setState({ libraryWorkspace: { scope: { kind: 'everything' }, filters: { projects: [], range: 'any' }, query: '', filtering: false, focused: 0, scrollTop: 0 } });
  });
  afterEach(() => {
    act(() => setLibraryHost(null));
    setEntryOpener(null);
  });

  function show() {
    const host = fakeHost(library());
    act(() => setLibraryHost(host));
    const onClose = vi.fn();
    const opened: string[] = [];
    setEntryOpener(async (e) => void opened.push(e.id));
    render(<LibraryWorkspace actions={{ newDiagram: vi.fn() }} brand={<span>Draft Canvas</span>} onClose={onClose} />);
    return { host, onClose, opened };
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
      await userEvent.click(screen.getByRole('button', { name: 'Browse' }));
      await userEvent.click(within(screen.getByRole('navigation', { name: 'Library' })).getByRole('button', { name: /Recently deleted\s*1/ }));
      const deleted = screen.getByRole('region', { name: 'Recently deleted' });
      expect(within(deleted).getByText('Checkout saga')).toBeInTheDocument();
      await userEvent.click(within(deleted).getByRole('button', { name: 'Restore Checkout saga' }));
      expect(host.patches.at(-1)).toEqual({ op: 'undelete', ids: ['a'] });
      // The rail is a preference: put away again for the tests after this one.
      await userEvent.click(screen.getByRole('button', { name: 'Browse' }));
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

  it('shows the rail on Browse, with places, projects and collections', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Browse' }));
    const rail = screen.getByRole('navigation', { name: 'Library' });
    expect(within(rail).getByRole('button', { name: /Archive\s*1/ })).toBeInTheDocument();
    await userEvent.click(within(rail).getByRole('button', { name: /Storefront/ }));
    expect(within(screen.getByRole('list', { name: 'Diagrams' })).getAllByRole('listitem')).toHaveLength(2);
    expect(within(rail).getByRole('button', { name: /For review/ })).toBeInTheDocument();
  });
});
