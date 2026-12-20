import { describe, expect, it, vi } from 'vitest';
import { createDocument, createNode } from '../../src/document/factory';
import { addNodes } from '../../src/document/operations';
import type { DeskEntry, LibraryListing, LibraryReadItem, LibraryScanDelta } from '../../src/desktop/api';
import { DesktopLibrary, metaFromShell, patchesForShell, type RecentFile } from '../../src/desktop/libraryHost';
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
    libraryScan: vi.fn(async (): Promise<LibraryScanDelta> => ({ root: 'p1', generation, coverage: { state: 'complete', listed: entries.length, truncatedDirs: [] }, added: [], changed: [], unavailable: [] })),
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

const recent = (handle: string, name: string, displayPath: string, lastOpenedMs = 100): RecentFile => ({ handle, name, displayPath, lastOpenedMs });
const listed = (library: DesktopLibrary) => library.snapshot().entries.map((entry) => entry.id).sort();

describe('DesktopLibrary and the files opened lately', () => {
  it('lists a file opened from a linked project once, as the project’s', async () => {
    const shell = fakeShell([desk('e_1', 'Orders')], {});
    const library = new DesktopLibrary(shell as never, workerClient());
    library.setProjectPaths(new Map([['p1', '~/shop']]));
    library.setRecents([recent('h1', 'Orders', '~/shop/Orders.draftcanvas'), recent('h2', 'Elsewhere', '~/notes/Elsewhere.draftcanvas')]);
    await library.start();
    expect(listed(library)).toEqual(['e_1', 'recent:h2']);
    // Search finds the one diagram once as well.
    expect((await library.search('orders'))?.result.hits.map((hit) => hit.id)).toEqual(['e_1']);
    library.close();
  });

  it('drops a recent file when the project’s listing then turns out to hold it, and brings it back when the file goes', async () => {
    const shell = fakeShell([], {});
    const library = new DesktopLibrary(shell as never, workerClient());
    library.pause();
    library.setProjectPaths(new Map([['p1', '~/shop']]));
    library.setRecents([recent('h1', 'Orders', '~/shop/Orders.draftcanvas')]);
    await library.start();
    // A diagram made in the project is in Recent at once, and in the project's listing a moment later.
    expect(listed(library)).toEqual(['recent:h1']);
    shell.libraryScan.mockResolvedValueOnce({ root: 'p1', generation: 1, coverage: { state: 'complete', listed: 1, truncatedDirs: [] }, added: [desk('e_1', 'Orders')], changed: [], unavailable: [] });
    await library.scan('p1');
    expect(listed(library)).toEqual(['e_1']);
    expect((await library.search('orders'))?.result.hits.map((hit) => hit.id)).toEqual(['e_1']);
    // Gone from the folder: still opened lately, so it is listed as a recent file again.
    shell.libraryScan.mockResolvedValueOnce({ root: 'p1', generation: 1, coverage: { state: 'complete', listed: 0, truncatedDirs: [] }, added: [], changed: [], unavailable: ['e_1'] });
    await library.scan('p1');
    expect(library.snapshot().entries.filter((entry) => entry.available).map((entry) => entry.id)).toEqual(['recent:h1']);
    library.close();
  });

  it('lets go of a file that is no longer recent, in search too', async () => {
    const library = new DesktopLibrary(fakeShell([], {}) as never, workerClient());
    library.pause();
    await library.start();
    library.setRecents([recent('h2', 'Elsewhere', '~/notes/Elsewhere.draftcanvas')]);
    expect((await library.search('elsewhere'))?.result.hits.map((hit) => hit.id)).toEqual(['recent:h2']);
    library.setRecents([]);
    expect(listed(library)).toEqual([]);
    expect((await library.search('elsewhere'))?.result.hits).toEqual([]);
    library.close();
  });

  it('is left alone, and tells nobody, when told the same list again', async () => {
    const library = new DesktopLibrary(fakeShell([desk('e_1', 'Orders')], {}) as never, workerClient());
    library.pause();
    await library.start();
    const paths = [['p1', '~/shop']] as const;
    library.setProjectPaths(new Map(paths));
    library.setRecents([recent('h2', 'Elsewhere', '~/notes/Elsewhere.draftcanvas')]);
    const heard = vi.fn();
    library.subscribe(heard);
    const before = library.snapshot();
    // The desktop's state is announced for every change of anything in it: a fresh array of the same files each time.
    for (let i = 0; i < 20; i += 1) {
      library.setProjectPaths(new Map(paths));
      library.setRecents([recent('h2', 'Elsewhere', '~/notes/Elsewhere.draftcanvas')]);
    }
    expect(heard).not.toHaveBeenCalled();
    expect(library.snapshot()).toBe(before);
    library.close();
  });

  it('keeps a recent file listed when a project of the same name holds another file', async () => {
    const library = new DesktopLibrary(fakeShell([desk('e_1', 'Orders')], {}) as never, workerClient());
    library.pause();
    library.setProjectPaths(new Map([['p1', '~/shop']]));
    library.setRecents([recent('h1', 'Orders', '~/other/Orders.draftcanvas')]);
    await library.start();
    expect(listed(library)).toEqual(['e_1', 'recent:h1']);
    library.close();
  });
});

describe('DesktopLibrary keeping up with a folder', () => {
  const walked = (added: DeskEntry[] = [], changed: DeskEntry[] = []): LibraryScanDelta => ({ root: 'p1', generation: 1, coverage: { state: 'complete', listed: added.length, truncatedDirs: [] }, added, changed, unavailable: [] });

  it('reads a file that was saved once, not again and again, and moves its date on', async () => {
    let revision = 'r1';
    const shell = fakeShell([desk('e_1', 'Orders', { mtimeMs: 10 })], {});
    shell.libraryReadBatch.mockImplementation(async (_root: string, _generation: number, ids: string[]) => ids.map((id) => ({ id, outcome: 'ok' as const, text: text('Orders'), revision })));
    const library = new DesktopLibrary(shell as never, workerClient());
    await library.start();
    await until(() => library.snapshot().entries[0]!.derivedState === 'fresh');
    expect(shell.libraryReadBatch).toHaveBeenCalledTimes(1);

    revision = 'r2';
    shell.libraryScan.mockResolvedValueOnce(walked([], [desk('e_1', 'Orders', { mtimeMs: 99, revision: 'r2' })]));
    await library.scan('p1');
    expect(library.snapshot().entries[0]).toMatchObject({ updatedAt: 99, revision: 'r2' });
    await until(() => library.snapshot().entries[0]!.derivedState === 'fresh');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(shell.libraryReadBatch).toHaveBeenCalledTimes(2);
    expect(library.snapshot().entries[0]!.derivedState).toBe('fresh');
    library.close();
  });

  it('follows a file the app renamed or moved, and a draft it saved to a file, to where it is now', async () => {
    const draft = desk('e_d', 'Sketch', { locations: [{ root: 'drafts', draft: 'q_1' }] });
    const shell = fakeShell([desk('e_1', 'Orders'), draft], {});
    const library = new DesktopLibrary(shell as never, workerClient());
    library.pause();
    await library.start();
    const at = (id: string) => library.snapshot().entries.find((entry) => entry.id === id)!;
    expect(at('e_d')).toMatchObject({ origin: 'draft', root: 'drafts', draft: 'q_1' });
    shell.libraryScan.mockResolvedValueOnce(
      walked([], [desk('e_1', 'Renamed', { locations: [{ root: 'p1', relPath: 'Renamed.draftcanvas' }] }), desk('e_d', 'Sketch', { locations: [{ root: 'p1', relPath: 'Sketch.draftcanvas' }] })]),
    );
    await library.scan('p1');
    expect(at('e_1')).toMatchObject({ name: 'Renamed', relPath: 'Renamed.draftcanvas', project: 'p1', available: true });
    expect(at('e_d')).toMatchObject({ origin: 'file', root: 'p1', relPath: 'Sketch.draftcanvas', project: 'p1', draft: undefined });
    expect(library.entryAt('p1', { relPath: 'Renamed.draftcanvas' })?.id).toBe('e_1');
    expect(library.entryAt('p1', { relPath: 'Orders.draftcanvas' })).toBeUndefined();
    expect(library.entryAt('drafts', { draft: 'q_1' })).toBeUndefined();
    expect((await library.search('renamed'))?.result.hits.map((hit) => hit.id)).toEqual(['e_1']);
    library.close();
  });

  it('settles on the revision the shell read when the file was saved again after the scan', async () => {
    const shell = fakeShell([desk('e_1', 'Orders')], {});
    let revision = 'r1';
    shell.libraryReadBatch.mockImplementation(async (_root: string, _generation: number, ids: string[]) => ids.map((id) => ({ id, outcome: 'ok' as const, text: text('Orders'), revision })));
    const library = new DesktopLibrary(shell as never, workerClient());
    await library.start();
    await until(() => library.snapshot().entries[0]!.derivedState === 'fresh');
    // The scan heard of r2; by the time the file was read it was r3.
    revision = 'r3';
    shell.libraryScan.mockResolvedValueOnce(walked([], [desk('e_1', 'Orders', { revision: 'r2' })]));
    await library.scan('p1');
    await until(() => library.snapshot().entries[0]!.derivedState === 'fresh');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(shell.libraryReadBatch.mock.calls.length).toBeLessThanOrEqual(2);
    expect(library.snapshot().entries[0]).toMatchObject({ derivedState: 'fresh', revision: 'r3' });
    library.close();
  });

  it('scans once more when asked to while a scan is under way, so a file made meanwhile is not missed', async () => {
    const shell = fakeShell([], {});
    const library = new DesktopLibrary(shell as never, workerClient());
    library.pause();
    await library.start();
    shell.libraryScan.mockClear();
    let finish: (delta: LibraryScanDelta) => void = () => {};
    shell.libraryScan.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    shell.libraryScan.mockResolvedValueOnce(walked([desk('e_1', 'Made meanwhile')]));
    const first = library.scan('p1');
    // The folder changed after the first walk had passed where the file went.
    void library.scan('p1');
    finish(walked());
    await first;
    expect(shell.libraryScan).toHaveBeenCalledTimes(2);
    expect(listed(library)).toEqual(['e_1']);
    library.close();
  });

  it('does not bring a project back that was forgotten while its folder was being walked', async () => {
    const shell = fakeShell([], {});
    const library = new DesktopLibrary(shell as never, workerClient());
    library.pause();
    await library.start();
    let finish: (delta: LibraryScanDelta) => void = () => {};
    shell.libraryScan.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const walking = library.scan('p1');
    // The person disconnected it: the shell's listing no longer has the project.
    shell.libraryList.mockResolvedValueOnce({ readOnly: false, epoch: 0, seq: 0, roots: [], entries: [], collections: [], folios: [] });
    await library.relist();
    finish(walked([desk('e_9', 'Ghost')]));
    await walking;
    expect(listed(library)).toEqual([]);
    expect(library.snapshot().projects).toEqual([]);
    library.close();
  });

  it('lists again after a listing that was asked for while a scan finished, which may have been worked out before it', async () => {
    const entries: DeskEntry[] = [];
    const shell = fakeShell(entries, {});
    const library = new DesktopLibrary(shell as never, workerClient());
    library.pause();
    await library.start();
    shell.libraryScan.mockClear();
    shell.libraryList.mockClear();
    let answer: (listing: LibraryListing) => void = () => {};
    // As the shell answered before the walk: its own copy, without what the walk adds.
    const stale = { ...((await shell.libraryList()) as LibraryListing), entries: [] };
    shell.libraryList.mockClear();
    shell.libraryList.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const listing = library.relist();
    // The shell keeps what its walk found before it answers: from then on it is in every listing.
    const made = desk('e_1', 'Made meanwhile');
    shell.libraryScan.mockImplementationOnce(async () => {
      entries.push(made);
      return walked([made]);
    });
    await library.scan('p1');
    // The listing was taken before the scan wrote its file: it does not hold it.
    answer(stale);
    await listing;
    await until(() => listed(library).includes('e_1'));
    expect(listed(library)).toEqual(['e_1']);
    // Walking again would not have brought it back: the shell reports only what is new to it.
    expect(shell.libraryScan).toHaveBeenCalledTimes(1);
    expect(shell.libraryList).toHaveBeenCalledTimes(2);
    library.close();
  });

  it('lists again one at a time, and the newest ask is the one that stands', async () => {
    const shell = fakeShell([desk('e_1', 'Orders')], {});
    const library = new DesktopLibrary(shell as never, workerClient());
    library.pause();
    const order: string[] = [];
    let answerFirst: (listing: LibraryListing) => void = () => {};
    const older = (await shell.libraryList()) as LibraryListing;
    shell.libraryList.mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)));
    const first = library.relist().then(() => order.push('first'));
    await until(() => shell.libraryList.mock.calls.length >= 2);
    // The newer listing is asked for while the first is under way: it runs after it, never beside it.
    const newer = { ...older, entries: [desk('e_1', 'Orders'), desk('e_2', 'Billing')] };
    shell.libraryList.mockResolvedValueOnce(newer);
    const second = library.relist().then(() => order.push('second'));
    expect(shell.libraryList).toHaveBeenCalledTimes(2);
    answerFirst(older);
    await Promise.all([first, second]);
    expect(order).toEqual(['first', 'second']);
    expect(listed(library)).toEqual(['e_1', 'e_2']);
    library.close();
  });

  it('stops reading when the worker has failed, instead of having the shell read every file again for it', async () => {
    const shell = fakeShell([desk('e_1', 'Orders'), desk('e_2', 'Billing')], { e_1: text('Orders'), e_2: text('Billing') });
    const client = workerClient();
    vi.spyOn(client, 'read').mockImplementation(async () => {
      client.reads = false;
      return { results: [], dropped: true };
    });
    const library = new DesktopLibrary(shell as never, client);
    await library.start();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(shell.libraryReadBatch.mock.calls.length).toBeLessThanOrEqual(2);
    expect(library.snapshot().entries.map((entry) => entry.derivedState)).toEqual(['stale', 'stale']);
    library.close();
  });

  it('finds a file by its place without searching every entry for each tile', async () => {
    const entries = Array.from({ length: 2000 }, (_, i) => desk(`e_${i}`, `Diagram ${i}`));
    const library = new DesktopLibrary(fakeShell(entries, {}) as never, workerClient());
    library.pause();
    await library.start();
    expect(library.entryAt('p1', { relPath: 'Diagram 1500.draftcanvas' })?.id).toBe('e_1500');
    expect(library.entryAt('p1', { relPath: 'Nothing.draftcanvas' })).toBeUndefined();
    expect(library.entryAt('other', { relPath: 'Diagram 1500.draftcanvas' })).toBeUndefined();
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
