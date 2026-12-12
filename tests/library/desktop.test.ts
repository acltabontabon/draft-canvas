import { describe, expect, it, vi } from 'vitest';
import { createDocument, createNode } from '../../src/document/factory';
import { addNodes } from '../../src/document/operations';
import type { DeskEntry, LibraryListing, LibraryReadItem } from '../../src/desktop/api';
import { DesktopLibrary, metaFromShell, patchesForShell } from '../../src/desktop/libraryHost';
import { LibraryClient, inPagePorts } from '../../src/library/client';
import { serveLibrary } from '../../src/library/serve';

function workerClient(): LibraryClient {
  return new LibraryClient(() => {
    const { page, worker } = inPagePorts();
    serveLibrary(worker);
    return page;
  });
}

const text = (title: string) => JSON.stringify(addNodes(createDocument(title), [createNode({ type: 'service', x: 0, y: 0, text: `${title} service` })]));

const desk = (id: string, name: string, extra: Partial<DeskEntry> = {}): DeskEntry => ({
  id,
  locations: [{ root: 'p1', relPath: `${name}.draftcanvas` }],
  name,
  mtimeMs: 1,
  size: 10,
  revision: `r-${id}`,
  available: true,
  meta: {},
  ...extra,
});

/** A shell holding a few files in one project, recording what the page asked of it. */
function fakeShell(entries: DeskEntry[], files: Record<string, string>) {
  let generation = 1;
  const listing = (): LibraryListing => ({
    readOnly: false,
    epoch: 0,
    seq: 0,
    roots: [{ root: 'p1', name: 'Shop', generation, policy: 'full', coverage: { state: 'complete', listed: entries.length, truncatedDirs: [] } }],
    entries,
    collections: [],
    folios: [],
  });
  const shell = {
    libraryList: vi.fn(async () => listing()),
    libraryScan: vi.fn(async () => ({ root: 'p1', generation, coverage: { state: 'complete' as const, listed: entries.length, truncatedDirs: [] }, added: [], changed: [], unavailable: [] })),
    libraryReadBatch: vi.fn(async (_root: string, asked: number, ids: string[]): Promise<LibraryReadItem[]> =>
      ids.map((id) => (asked !== generation ? { id, outcome: 'stale' } : files[id] ? { id, outcome: 'ok', text: files[id], revision: `r-${id}` } : { id, outcome: 'unreadable' })),
    ),
    libraryCachePut: vi.fn(async (_root: string, asked: number, _epoch: number, records: unknown[]) => ({ stored: asked === generation ? records.length : 0, stale: asked !== generation })),
    libraryMetaUpdate: vi.fn(async () => ({ seq: 5, readOnly: false })),
    librarySetPolicy: vi.fn(),
    libraryClearCache: vi.fn(async () => ({ epoch: 1 })),
    bump: () => {
      generation += 1;
    },
  };
  return shell;
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
}

describe('DesktopLibrary', () => {
  it('lists, reads in shell batches through the worker, and keeps records with the shell', async () => {
    const shell = fakeShell([desk('e_1', 'Orders'), desk('e_2', 'Broken')], { e_1: text('Orders') });
    const library = new DesktopLibrary(shell as never, workerClient());
    await library.start();
    await until(() => library.snapshot().entries.every((entry) => entry.derivedState !== 'pending'));
    const states = Object.fromEntries(library.snapshot().entries.map((entry) => [entry.id, entry.derivedState]));
    expect(states).toEqual({ e_1: 'fresh', e_2: 'unreadable' });
    expect(shell.libraryReadBatch).toHaveBeenCalledWith('p1', 1, ['e_1', 'e_2']);
    expect(shell.libraryCachePut).toHaveBeenCalledWith('p1', 1, 0, [expect.objectContaining({ id: 'e_1', revision: 'r-e_1' })]);
    expect((await library.search('orders service'))?.result.hits[0]).toMatchObject({ id: 'e_1', tier: 'label-exact' });
    library.close();
  });

  it('learns each diagram’s document id from reading it, so a shape result can land', async () => {
    const orders = text('Orders');
    const documentId = (JSON.parse(orders) as { metadata: { id: string } }).metadata.id;
    const shell = fakeShell([desk('e_1', 'Orders')], { e_1: orders });
    const library = new DesktopLibrary(shell as never, workerClient());
    await library.start();
    await until(() => library.snapshot().entries[0]!.derivedState === 'fresh');
    expect(library.snapshot().entries[0]!.documentId).toBe(documentId);
    const record = (shell.libraryCachePut.mock.calls[0]![3] as { record: unknown }[])[0]!.record;
    library.close();

    // Started warm from the kept record, before the shell has read the file itself.
    const warm = new DesktopLibrary(fakeShell([desk('e_1', 'Orders', { derived: { revision: 'r-e_1', record } })], {}) as never, workerClient());
    await warm.start();
    expect(warm.snapshot().entries[0]!.documentId).toBe(documentId);
    warm.close();
  });

  it('starts warm from records the shell kept, reading nothing', async () => {
    const first = fakeShell([desk('e_1', 'Orders')], { e_1: text('Orders') });
    const library = new DesktopLibrary(first as never, workerClient());
    await library.start();
    await until(() => first.libraryCachePut.mock.calls.length > 0);
    const record = (first.libraryCachePut.mock.calls[0]![3] as { record: unknown }[])[0]!.record;
    library.close();

    const second = fakeShell([desk('e_1', 'Orders', { derived: { revision: 'r-e_1', record } })], {});
    const warm = new DesktopLibrary(second as never, workerClient());
    await warm.start();
    expect(warm.snapshot().entries[0]!.derivedState).toBe('fresh');
    expect(second.libraryReadBatch).not.toHaveBeenCalled();
    expect((await warm.search('orders service'))?.result.hits).toHaveLength(1);
    warm.close();
  });

  it('lists again instead of keeping a read the shell called stale', async () => {
    const shell = fakeShell([desk('e_1', 'Orders')], { e_1: text('Orders') });
    const library = new DesktopLibrary(shell as never, workerClient());
    library.pause();
    await library.start();
    shell.bump();
    library.resume();
    await until(() => shell.libraryList.mock.calls.length > 1);
    expect(shell.libraryList).toHaveBeenCalledTimes(2);
    await until(() => library.snapshot().entries[0]!.derivedState === 'fresh');
    expect(shell.libraryCachePut).toHaveBeenLastCalledWith('p1', 2, 0, expect.any(Array));
    library.close();
  });

  it('reads what is on screen at the priority for it', async () => {
    const shell = fakeShell([desk('e_1', 'Orders'), desk('e_2', 'Billing')], { e_1: text('Orders'), e_2: text('Billing') });
    const client = workerClient();
    const read = vi.spyOn(client, 'read');
    const library = new DesktopLibrary(shell as never, client);
    library.pause();
    await library.start();
    library.prioritize(['e_2']);
    library.resume();
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    expect(read.mock.calls[0]![3]).toBe(2);
    expect(shell.libraryReadBatch.mock.calls[0]![2][0]).toBe('e_2');
    library.close();
  });

  it('reads nothing while paused', async () => {
    const shell = fakeShell([desk('e_1', 'Orders')], { e_1: text('Orders') });
    const library = new DesktopLibrary(shell as never, workerClient());
    library.pause();
    await library.start();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(shell.libraryReadBatch).not.toHaveBeenCalled();
    library.close();
  });

  it('sends one patch per entry and stamps them as the shell did', async () => {
    const shell = fakeShell([desk('e_1', 'Orders'), desk('e_2', 'Billing')], {});
    const library = new DesktopLibrary(shell as never, workerClient());
    library.pause();
    await library.start();
    await library.update([{ op: 'pin', ids: ['e_1', 'e_2'] }, { op: 'addTo', ids: ['e_2'], collection: 'c1' }]);
    expect(shell.libraryMetaUpdate).toHaveBeenCalledWith([
      { op: 'pin', entry: 'e_1' },
      { op: 'pin', entry: 'e_2' },
      { op: 'addTo', entry: 'e_2', collection: 'c1' },
    ]);
    const meta = Object.fromEntries(library.snapshot().entries.map((entry) => [entry.id, entry.meta]));
    expect(meta).toEqual({ e_1: { pinned: 5 }, e_2: { pinned: 5, collections: { c1: 5 } } });
    library.close();
  });
});

describe('shell metadata', () => {
  it('reads the shell’s records in the library’s own terms', () => {
    expect(metaFromShell({ pinned: { seq: 3 }, manualTitle: { text: 'Payments', seq: 4 }, collections: { c: 2 } })).toEqual({ pinned: 3, manualTitle: 'Payments', collections: { c: 2 } });
  });

  it('turns a title patch into one per entry', () => {
    expect(patchesForShell({ op: 'setTitle', ids: ['a', 'b'], text: null })).toEqual([
      { op: 'setTitle', entry: 'a', text: null },
      { op: 'setTitle', entry: 'b', text: null },
    ]);
  });
});
