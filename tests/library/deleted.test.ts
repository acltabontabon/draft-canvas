import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../../src/document/factory';
import { addNodes } from '../../src/document/operations';
import { LibraryClient, inPagePorts } from '../../src/library/client';
import { applyPatch, readMeta } from '../../src/library/meta';
import { serveLibrary } from '../../src/library/serve';
import { DELETED_KEPT_MS } from '../../src/library/types';
import { buildBackup, restoreBackup } from '../../src/storage/backup';
import { WebLibrary } from '../../src/storage/libraryHost';
import { __resetLibraryStore, claimDeleted, patchLibrary, readDeletedIds, readLibraryState } from '../../src/storage/libraryStore';
import { MemoryRepository } from '../../src/storage/MemoryRepository';
import { counts, listing, NO_FILTERS } from '../../src/ui/Library/workspace/model';

/**
 * Recently deleted in a browser (#312): a mark in the library's own store, the diagram itself
 * untouched until it is deleted for good, and a restore racing a permanent delete always kept.
 */

beforeEach(() => __resetLibraryStore());
afterEach(() => __resetLibraryStore());

const workerClient = () =>
  new LibraryClient(() => {
    const { page, worker } = inPagePorts();
    serveLibrary(worker);
    return page;
  });
const shop = (title: string) => addNodes(createDocument(title), [createNode({ type: 'service', x: 0, y: 0, text: `${title} service` })]);

describe('the deleted mark', () => {
  it('stamps the sequence number and the time, and clears both', () => {
    const deleted = applyPatch({ pinned: 2 }, { op: 'delete', ids: ['a'] }, 5, 1_000);
    expect(deleted).toEqual({ pinned: 2, deleted: 5, deletedAt: 1_000 });
    expect(applyPatch(deleted, { op: 'undelete', ids: ['a'] }, 6, 2_000)).toEqual({ pinned: 2 });
  });

  it('is read back only when well formed; one without a time is never deleted by expiry', () => {
    expect(readMeta({ deleted: 3, deletedAt: 10 })).toEqual({ deleted: 3, deletedAt: 10 });
    expect(readMeta({ deleted: 3, deletedAt: 'x' })).toEqual({ deleted: 3 });
    expect(readMeta({ deleted: -1, deletedAt: 10 })).toEqual({});
  });
});

describe('claiming before a permanent delete', () => {
  it('refuses a restore once a purge claimed the record', async () => {
    const repository = new MemoryRepository();
    const doc = shop('Orders');
    await repository.save(doc);
    const library = new WebLibrary(repository, workerClient());
    await library.start();
    await library.remove([doc.metadata.id]);
    // Another tab deleted it for good first.
    expect(await claimDeleted([doc.metadata.id])).toEqual([doc.metadata.id]);
    expect(await library.restore([doc.metadata.id])).toBe(false);
    // Nothing was written for it: no record comes back from nowhere.
    expect((await readLibraryState())!.meta.has(doc.metadata.id)).toBe(false);
    library.close();
  });

  it('claims only what is still marked, and takes its record with the mark', async () => {
    await patchLibrary([{ op: 'pin', ids: ['a', 'b'] }, { op: 'delete', ids: ['a', 'b'] }]);
    await patchLibrary([{ op: 'undelete', ids: ['b'] }]);
    expect(await claimDeleted(['a', 'b', 'c'])).toEqual(['a']);
    const state = (await readLibraryState())!;
    expect(state.meta.has('a')).toBe(false);
    expect(state.meta.get('b')).toMatchObject({ pinned: expect.any(Number) });
    // Claimed once: a second purge finds nothing.
    expect(await claimDeleted(['a'])).toEqual([]);
  });

  it('keeps the diagram when a restore and a permanent delete race', async () => {
    const repository = new MemoryRepository();
    const doc = shop('Orders');
    await repository.save(doc);
    const library = new WebLibrary(repository, workerClient());
    await library.start();
    await library.remove([doc.metadata.id]);
    // Both asked at once, as two tabs would.
    const [restored, purged] = await Promise.all([library.restore([doc.metadata.id]), library.purge([doc.metadata.id])]);
    const kept = (await repository.list()).some((summary) => summary.id === doc.metadata.id);
    // Whichever came first, the diagram is either back or deleted for good, never half of each,
    // and the restore says which.
    expect(kept).toBe(purged.length === 0);
    expect(restored).toBe(kept);
    expect((await readDeletedIds()).has(doc.metadata.id)).toBe(false);
    library.close();
  });

  it('keeps the diagram when the restore came first', async () => {
    const repository = new MemoryRepository();
    const doc = shop('Orders');
    await repository.save(doc);
    const library = new WebLibrary(repository, workerClient());
    await library.start();
    await library.remove([doc.metadata.id]);
    await library.restore([doc.metadata.id]);
    expect(await library.purge([doc.metadata.id])).toEqual([]);
    expect(await repository.list()).toHaveLength(1);
    library.close();
  });
});

describe('WebLibrary and Recently deleted', () => {
  it('lists a deleted diagram only in Recently deleted, out of search, and back where it was on restore', async () => {
    const repository = new MemoryRepository();
    const doc = { ...shop('Orders'), metadata: { ...shop('Orders').metadata, projectId: 'p1' } };
    await repository.save(doc);
    await repository.save(shop('Billing'));
    const library = new WebLibrary(repository, workerClient());
    await library.start();
    const id = doc.metadata.id;
    await library.update([{ op: 'pin', ids: [id] }]);
    await library.remove([id]);

    const snapshot = library.snapshot();
    const now = Date.now();
    expect(listing(snapshot, { kind: 'everything' }, NO_FILTERS, 'name', now).entries.map((entry) => entry.name)).toEqual(['Billing']);
    expect(listing(snapshot, { kind: 'pinned' }, NO_FILTERS, 'name', now).entries).toEqual([]);
    expect(counts(snapshot, now).get('project:p1')).toBeUndefined();
    expect(await library.deleted()).toEqual([expect.objectContaining({ id, title: 'Orders', project: 'p1' })]);
    const [item] = await library.deleted();
    expect(item!.expiresAt - item!.deletedAt).toBe(DELETED_KEPT_MS);
    expect((await library.search('orders'))?.result.hits).toEqual([]);
    // The diagram itself was never touched.
    expect((await repository.list()).map((summary) => summary.id)).toContain(id);

    await library.restore([id]);
    const back = library.snapshot().entries.find((entry) => entry.id === id)!;
    expect(back.meta).toMatchObject({ pinned: expect.any(Number) });
    expect(back.meta.deleted).toBeUndefined();
    expect(back.project).toBe('p1');
    library.close();
  });

  it('deletes for good what has been there 30 days, and nothing sooner', async () => {
    const repository = new MemoryRepository();
    const old = shop('Old');
    const recent = shop('Recent');
    await repository.save(old);
    await repository.save(recent);
    const now = Date.now();
    await patchLibrary([{ op: 'delete', ids: [old.metadata.id] }], now - DELETED_KEPT_MS - 1);
    await patchLibrary([{ op: 'delete', ids: [recent.metadata.id] }], now - 1_000);
    const purged: string[] = [];
    const library = new WebLibrary(repository, workerClient());
    library.onPurged = (ids) => purged.push(...ids);
    await library.start(now);
    expect(purged).toEqual([old.metadata.id]);
    expect((await repository.list()).map((summary) => summary.id)).toEqual([recent.metadata.id]);
    library.close();
  });

  it('carries the mark through a backup: a restored copy arrives in Recently deleted', async () => {
    const source = new MemoryRepository();
    const doc = shop('Orders');
    await source.save(doc);
    await patchLibrary([{ op: 'delete', ids: [doc.metadata.id] }]);
    const backup = await buildBackup(source);
    await __resetLibraryStore();
    const target = new MemoryRepository();
    await restoreBackup(target, backup.bytes);
    const [restored] = await target.list();
    expect((await readDeletedIds()).has(restored!.id)).toBe(true);
  });

  it('gives a restored copy its 30 days from the restore, not from the day it was deleted', async () => {
    const source = new MemoryRepository();
    const doc = shop('Orders');
    await source.save(doc);
    // Deleted 29 days before the backup was made; restored whenever.
    await patchLibrary([{ op: 'delete', ids: [doc.metadata.id] }], Date.now() - DELETED_KEPT_MS + 86_400_000);
    const backup = await buildBackup(source);
    await __resetLibraryStore();
    const target = new MemoryRepository();
    const before = Date.now();
    await restoreBackup(target, backup.bytes);
    const [restored] = await target.list();
    const meta = (await readLibraryState())!.meta.get(restored!.id)!;
    expect(meta.deletedAt).toBeGreaterThanOrEqual(before);
    // So the start that follows, even two days on, deletes nothing for good.
    const library = new WebLibrary(target, workerClient());
    await library.start(Date.now() + 2 * 86_400_000);
    expect(await target.list()).toHaveLength(1);
    library.close();
  });
});
