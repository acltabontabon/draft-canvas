import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../../src/document/factory';
import { addNodes } from '../../src/document/operations';
import { LibraryClient, inPagePorts } from '../../src/library/client';
import { applyPatch, mergeMeta, readMeta } from '../../src/library/meta';
import { serveLibrary } from '../../src/library/serve';
import { EXTRACTOR_VERSION, type Derived } from '../../src/library/types';
import { buildBackup, restoreBackup } from '../../src/storage/backup';
import { WebLibrary } from '../../src/storage/libraryHost';
import {
  __resetLibraryStore,
  clearLibraryCache,
  createCollection,
  deleteCollection,
  patchLibrary,
  putDerived,
  readDerived,
  readLibraryState,
} from '../../src/storage/libraryStore';
import { MemoryRepository } from '../../src/storage/MemoryRepository';

beforeEach(() => __resetLibraryStore());
afterEach(() => __resetLibraryStore());

const derived = { v: EXTRACTOR_VERSION, title: 't', documentId: 'd', labels: [], rooms: [[]], roomNames: [''], kinds: [], counts: { nodes: 0, edges: 0, flows: 0, rooms: 1 }, shape: { nodes: [], edges: [] }, contentHash: 'h', sources: [] } as unknown as Derived;

describe('metadata patches', () => {
  it('stamps with the sequence number, never a clock', () => {
    const pinned = applyPatch({}, { op: 'pin', ids: ['a'] }, 7, 123);
    expect(pinned).toEqual({ pinned: 7 });
    const added = applyPatch(pinned, { op: 'addTo', ids: ['a'], collection: 'c1' }, 8, 124);
    expect(applyPatch(added, { op: 'addTo', ids: ['a'], collection: 'c1' }, 9, 125).collections).toEqual({ c1: 8 });
    expect(applyPatch(added, { op: 'removeFrom', ids: ['a'], collection: 'c1' }, 10, 126)).toEqual({ pinned: 7 });
  });

  it('keeps titles clean and short, and clears them', () => {
    const titled = applyPatch({}, { op: 'setTitle', ids: ['a'], text: ` Payments\u0000 ${'x'.repeat(300)}` }, 1, 0);
    expect(titled.manualTitle!.length).toBe(200);
    expect(titled.manualTitle!.startsWith('Payments x')).toBe(true);
    expect(applyPatch(titled, { op: 'setTitle', ids: ['a'], text: null }, 2, 0)).toEqual({});
  });

  it('reads only known fields from a stored or imported record', () => {
    expect(readMeta({ pinned: 3, archived: -1, collections: { c: 2, bad: 'x' }, extra: 'ignored', openedAt: 'no' })).toEqual({ pinned: 3, collections: { c: 2 } });
    expect(readMeta('nonsense')).toEqual({});
  });

  it('lets what is here win when a backup is joined in, and unions collections', () => {
    expect(mergeMeta({ pinned: 2, collections: { a: 1 } }, { pinned: 9, archived: 4, collections: { b: 3 } })).toEqual({ pinned: 2, archived: 4, collections: { b: 3, a: 1 } });
  });
});

describe('library store', () => {
  it('applies concurrent independent patches without losing either', async () => {
    await Promise.all([
      patchLibrary([{ op: 'pin', ids: ['a'] }]),
      patchLibrary([{ op: 'addTo', ids: ['a'], collection: 'c1' }]),
      patchLibrary([{ op: 'archive', ids: ['b'] }]),
    ]);
    const state = (await readLibraryState())!;
    expect(state.meta.get('a')).toMatchObject({ pinned: expect.any(Number), collections: { c1: expect.any(Number) } });
    expect(state.meta.get('b')).toMatchObject({ archived: expect.any(Number) });
    expect(state.seq).toBe(3);
  });

  it('resolves conflicting patches to the one applied later', async () => {
    await patchLibrary([{ op: 'pin', ids: ['a'] }]);
    await Promise.all([patchLibrary([{ op: 'unpin', ids: ['a'] }]), patchLibrary([{ op: 'pin', ids: ['a'] }])]);
    const state = (await readLibraryState())!;
    expect(state.meta.get('a')?.pinned).toBe(3);
  });

  it('removes a collection and its memberships, and nothing else', async () => {
    const collection = (await createCollection('For review'))!;
    await patchLibrary([{ op: 'addTo', ids: ['a', 'b'], collection: collection.id }, { op: 'pin', ids: ['b'] }]);
    await deleteCollection(collection.id);
    const state = (await readLibraryState())!;
    expect(state.collections).toEqual([]);
    expect(state.meta.has('a')).toBe(false);
    expect(state.meta.get('b')).toEqual({ pinned: 2 });
  });

  it('refuses a derived record asked for before the cache was cleared, and keeps decisions', async () => {
    await patchLibrary([{ op: 'pin', ids: ['a'] }]);
    expect(await putDerived(0, [{ id: 'a', revision: 'r', derived }])).toBe(true);
    expect((await readDerived(0)).size).toBe(1);
    const epoch = await clearLibraryCache();
    expect(epoch).toBe(1);
    expect(await putDerived(0, [{ id: 'a', revision: 'r', derived }])).toBe(false);
    expect((await readDerived(1)).size).toBe(0);
    expect((await readLibraryState())!.meta.get('a')).toEqual({ pinned: 1 });
  });
});

function shopDocument(title: string) {
  return addNodes(createDocument(title), [createNode({ type: 'service', x: 0, y: 0, text: `${title} service` })]);
}

function workerClient(): LibraryClient {
  return new LibraryClient(() => {
    const { page, worker } = inPagePorts();
    serveLibrary(worker);
    return page;
  });
}

async function settled(library: WebLibrary, read: number): Promise<void> {
  for (let i = 0; i < 200 && library.snapshot().coverage[0]!.read < read; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
}

describe('WebLibrary', () => {
  it('lists at once, reads in the background, and keeps what it read for the next session', async () => {
    const repository = new MemoryRepository();
    const orders = shopDocument('Orders');
    await repository.save(orders);
    await repository.save(shopDocument('Billing'));
    const library = new WebLibrary(repository, workerClient());
    await library.start();
    expect(library.snapshot().entries).toHaveLength(2);
    await settled(library, 2);
    expect(library.snapshot().coverage[0]).toMatchObject({ listed: 2, read: 2 });
    expect((await library.search('orders service'))?.result.hits[0]).toMatchObject({ id: orders.metadata.id, tier: 'label-exact' });
    library.close();

    // Next session: nothing to read again.
    const again = new WebLibrary(repository, workerClient());
    await again.start();
    expect(again.snapshot().coverage[0]!.read).toBe(2);
    again.close();
  });

  it('reads nothing while paused, and carries on when resumed', async () => {
    const repository = new MemoryRepository();
    await repository.save(shopDocument('Orders'));
    const library = new WebLibrary(repository, workerClient());
    library.pause();
    await library.start();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(library.snapshot().coverage[0]!.read).toBe(0);
    library.resume();
    await settled(library, 1);
    expect(library.snapshot().coverage[0]!.read).toBe(1);
    library.close();
  });

  it('reads a diagram again when its content changes', async () => {
    const repository = new MemoryRepository();
    const doc = shopDocument('Orders');
    await repository.save(doc);
    const library = new WebLibrary(repository, workerClient());
    await library.start();
    await settled(library, 1);
    const edited = addNodes(doc, [createNode({ type: 'queue', x: 400, y: 0, text: 'Shipments' })]);
    // The memory store has no content stamp; a later edit time is its revision.
    await repository.save({ ...edited, metadata: { ...edited.metadata, updatedAt: doc.metadata.updatedAt + 1_000 } });
    await library.relist();
    await settled(library, 1);
    expect((await library.search('shipments'))?.result.hits).toHaveLength(1);
    library.close();
  });

  it('pins through the store and the search index at once', async () => {
    const repository = new MemoryRepository();
    const a = shopDocument('Orders a');
    const b = shopDocument('Orders b');
    await repository.save(a);
    await repository.save(b);
    const library = new WebLibrary(repository, workerClient());
    await library.start();
    await library.update([{ op: 'pin', ids: [b.metadata.id] }]);
    expect(library.snapshot().entries.find((entry) => entry.id === b.metadata.id)?.meta.pinned).toBe(1);
    expect((await library.search('orders'))?.result.hits[0]?.id).toBe(b.metadata.id);
    library.close();
  });
});

describe('backup and restore of library decisions', () => {
  it('carries pins and collections, mapped onto restored copies', async () => {
    const source = new MemoryRepository();
    const doc = shopDocument('Orders');
    await source.save(doc);
    const collection = (await createCollection('For review'))!;
    await patchLibrary([{ op: 'pin', ids: [doc.metadata.id] }, { op: 'addTo', ids: [doc.metadata.id], collection: collection.id }]);
    const backup = await buildBackup(source);
    expect(backup.count).toBe(1);

    // Restore into a library that already has this diagram: it arrives as a copy, with the decisions.
    await __resetLibraryStore();
    const target = new MemoryRepository();
    await target.save(doc);
    await restoreBackup(target, backup.bytes);
    const copy = (await target.list()).find((summary) => summary.id !== doc.metadata.id)!;
    const state = (await readLibraryState())!;
    expect(state.collections).toEqual([collection]);
    expect(state.meta.get(copy.id)).toMatchObject({ pinned: expect.any(Number), collections: { [collection.id]: expect.any(Number) } });
    expect(state.meta.has(doc.metadata.id)).toBe(false);
  });

  it('keeps a collection here and adds the backup’s beside it when the names differ', async () => {
    const source = new MemoryRepository();
    const doc = shopDocument('Orders');
    await source.save(doc);
    const collection = (await createCollection('Review'))!;
    await patchLibrary([{ op: 'addTo', ids: [doc.metadata.id], collection: collection.id }]);
    const backup = await buildBackup(source);
    // Here, the same collection id now has another name.
    const { renameCollection } = await import('../../src/storage/libraryStore');
    await renameCollection(collection.id, 'Done');
    await restoreBackup(new MemoryRepository(), backup.bytes);
    const names = (await readLibraryState())!.collections.map((c) => c.name).sort();
    expect(names).toEqual(['Done', 'Review (restored)']);
  });
});
