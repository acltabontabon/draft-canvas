import { afterEach, describe, expect, it, vi } from 'vitest';
import { entryShowing, openDocumentEntry, openEntry, setEntryOpener, setLibraryHost } from '../../src/host/library';
import type { LibraryHost } from '../../src/library/host';
import type { LibraryEntry, LibrarySnapshot } from '../../src/library/types';
import { createDocument } from '../../src/document/factory';
import { useEditorStore } from '../../src/store/editorStore';
import { useUiStore } from '../../src/store/uiStore';
import { versionsOf } from '../../src/ui/Library/workspace/versions';

/**
 * Copies of one diagram share its document id (`metadata.id`), so it never says which entry is
 * meant (AGENTS.md, "The library"): a search result's place, the way back, and a diagram's versions
 * are each keyed by the entry, with the document id only as a check.
 */

const bindings = vi.hoisted(() => [] as { copyId: string; repoId: string; documentId: string; lastSeen: string | null }[]);
vi.mock('../../src/store/evolution/bridge', () => ({
  libraryHistoryBackend: () => ({
    bindings: async () => bindings,
    open: async (repoId: string) => ({
      readRef: async () => `head-${repoId}`,
      log: async () => [{ oid: `v-${repoId}`, committer: { timestamp: 1 }, message: `saved in ${repoId}` }],
    }),
  }),
}));

const copy = (id: string, relPath: string): LibraryEntry => ({
  id,
  root: 'p1',
  origin: 'file',
  name: relPath,
  documentId: 'd1',
  relPath,
  project: 'p1',
  updatedAt: 1,
  available: true,
  revision: 'r',
  derivedState: 'fresh',
  meta: {},
});

/** Two copies of one diagram in a project, the original listed first. */
function twoCopies() {
  const entries = [copy('e_original', 'shop.draftcanvas'), copy('e_copy', 'copies/shop.draftcanvas')];
  const snapshot: LibrarySnapshot = { entries, projects: [], collections: [], coverage: [], readOnly: false };
  const host = { snapshot: () => snapshot, entry: (id: string) => entries.find((entry) => entry.id === id), update: async () => true, close: () => {} } as unknown as LibraryHost;
  setLibraryHost(host);
  const opened: string[] = [];
  let finish: () => void = () => {};
  setEntryOpener((entry) => {
    opened.push(entry.id);
    return new Promise<void>((resolve) => (finish = resolve));
  });
  return { opened, finish: () => finish() };
}

afterEach(() => {
  setLibraryHost(null);
  setEntryOpener(null);
  useUiStore.setState({ pendingFocus: null, cameFrom: null });
  bindings.length = 0;
});

describe('opening an entry', () => {
  it('is kept as when it was opened, once it is open', async () => {
    const entries = [copy('e_1', 'shop.draftcanvas')];
    const update = vi.fn(async () => true);
    setLibraryHost({ snapshot: () => ({ entries, projects: [], collections: [], coverage: [], readOnly: false }), entry: (id: string) => entries.find((entry) => entry.id === id), update, close: () => {} } as unknown as LibraryHost);
    setEntryOpener(async () => {});
    expect(await openEntry('e_1')).toBe(true);
    expect(update).toHaveBeenCalledWith([{ op: 'opened', ids: ['e_1'] }]);
    // A write that fails never fails the open.
    update.mockRejectedValueOnce(new Error('storage is full'));
    expect(await openEntry('e_1')).toBe(true);
    // Nothing is kept for an entry that is not there to open.
    update.mockClear();
    expect(await openEntry('nobody')).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('a search result’s place', () => {
  it('belongs to the entry opened, and is not landed on until that entry is open', async () => {
    const { opened, finish } = twoCopies();
    const opening = openEntry('e_copy', { elementId: 'n1', room: [] });
    // The original may still be on screen, with the same document id: not yet.
    expect(useUiStore.getState().pendingFocus).toMatchObject({ entryId: 'e_copy', documentId: 'd1', opened: false });
    finish();
    await opening;
    expect(opened).toEqual(['e_copy']);
    expect(useUiStore.getState().pendingFocus).toMatchObject({ entryId: 'e_copy', opened: true });
    expect(entryShowing('d1')?.id).toBe('e_copy');
  });
});

describe('the entry on screen', () => {
  it('is the one opened only while its diagram is, though the library had not read it yet', async () => {
    const unread: LibraryEntry = { ...copy('e_unread', 'unread.draftcanvas'), documentId: undefined };
    const snapshot: LibrarySnapshot = { entries: [unread], projects: [], collections: [], coverage: [], readOnly: false };
    setLibraryHost({ snapshot: () => snapshot, entry: (id: string) => (id === unread.id ? unread : undefined), update: async () => true, close: () => {} } as unknown as LibraryHost);
    setEntryOpener(async () => void useEditorStore.setState({ document: { ...createDocument('Unread'), metadata: { ...createDocument('Unread').metadata, id: 'd_unread' } }, path: [], outer: null }));
    await openEntry('e_unread');
    expect(entryShowing('d_unread')?.id).toBe('e_unread');
    // Another diagram opened some other way (File > Open) is not this entry's.
    expect(entryShowing('d_other')).toBeNull();
  });
});

describe('the way back', () => {
  it('opens the entry left, not the first copy that shares its document id', async () => {
    const { opened, finish } = twoCopies();
    const back = openDocumentEntry('d1', 'e_copy');
    finish();
    expect(await back).toBe(true);
    expect(opened).toEqual(['e_copy']);
  });

  it('says it is gone rather than open another copy', async () => {
    const { opened } = twoCopies();
    expect(await openDocumentEntry('d1', 'e_deleted')).toBe(false);
    expect(opened).toEqual([]);
  });
});

describe('a diagram’s versions', () => {
  it('are its own copy’s, found by where it is, with the document id as a check', async () => {
    const [original, other] = [copy('e_original', 'shop.draftcanvas'), copy('e_copy', 'copies/shop.draftcanvas')];
    const host = { filePath: (entry: LibraryEntry) => `~/Shop/${entry.relPath}` };
    // Only the copy has a history on this device.
    bindings.push({ copyId: 'file_~/Shop/copies/shop.draftcanvas', repoId: 'r-copy', documentId: 'd1', lastSeen: null });
    expect(await versionsOf(original, host)).toEqual([]);
    expect((await versionsOf(other, host)).map((version) => version.message)).toEqual(['saved in r-copy']);
    // A history at that path for another diagram is not this one's.
    bindings[0]!.documentId = 'd2';
    expect(await versionsOf(other, host)).toEqual([]);
    // Where the host can't say where the file is, nothing is guessed.
    bindings[0]!.documentId = 'd1';
    expect(await versionsOf(other, null)).toEqual([]);
  });

  it('are found for a desktop file at the path its history was bound by', async () => {
    const { DesktopLibrary } = await import('../../src/desktop/libraryHost');
    const library = new DesktopLibrary({} as never, { reads: false, renders: false, close: () => {} } as never);
    library.setProjectPaths(new Map([['p1', '~/Shop'], ['p2', 'C:\\Users\\me\\Pay']]));
    expect(library.filePath(copy('e_copy', 'copies/shop.draftcanvas'))).toBe('~/Shop/copies/shop.draftcanvas');
    expect(library.filePath({ ...copy('e_pay', 'flows/pay.draftcanvas'), root: 'p2' })).toBe('C:\\Users\\me\\Pay\\flows\\pay.draftcanvas');
    expect(library.filePath({ ...copy('e_gone', 'x.draftcanvas'), root: 'p9' })).toBeNull();
  });
});
