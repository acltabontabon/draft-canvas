import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { composeProvider, discover, manifestProvider, memoryReader, snapshotText, type Snapshot } from '../../src/discovery';
import { cloneDocumentAsNew, createDocument } from '../../src/document/factory';
import { withSources } from '../../src/document/sources';
import {
  __resetSourcesDbForTests,
  exportSnapshot,
  importSnapshot,
  listSources,
  moveDiagramSources,
  MAX_DECISIONS,
  MAX_SNAPSHOT_BYTES,
  MAX_TOTAL_BYTES,
  readFolder,
  readSnapshots,
  readSource,
  removeDiagramSources,
  removeSource,
  saveSnapshot,
  sourceKey,
  SNAPSHOTS_KEPT,
  writeDecision,
  writeFolder,
  writeRevision,
  writeScope,
} from '../../src/sources/storage';
import { COMPOSE } from './support';

/** What this device keeps of connected sources: bounded, keyed by diagram and source together, and gone with the diagram. */

const read = (id = 'src_shop', files: Record<string, string> = { 'docker-compose.yml': COMPOSE }, at = 0): Promise<Snapshot> =>
  discover(memoryReader(files), { source: { id, name: 'shop' }, providers: [composeProvider, manifestProvider], now: () => at });

beforeEach(() => {
  // A device with nothing on it.
  globalThis.indexedDB = new IDBFactory();
  __resetSourcesDbForTests();
});

describe('what a device keeps of a source', () => {
  it('keeps the latest snapshot and the one before it, and no more', async () => {
    expect(SNAPSHOTS_KEPT).toBe(2);
    const [first, second, third] = [await read('src_shop', { 'a/pom.xml': 'x' }, 1), await read('src_shop', { 'b/pom.xml': 'x' }, 2), await read('src_shop', { 'c/pom.xml': 'x' }, 3)];
    expect(await readSnapshots('d_one', 'src_shop')).toEqual({});
    expect(await saveSnapshot('d_one', 'src_shop', first)).toBe(true);
    expect(await readSnapshots('d_one', 'src_shop')).toEqual({ latest: first });
    await saveSnapshot('d_one', 'src_shop', second);
    expect(await readSnapshots('d_one', 'src_shop')).toEqual({ latest: second, previous: first });
    await saveSnapshot('d_one', 'src_shop', third);
    expect(await readSnapshots('d_one', 'src_shop')).toEqual({ latest: third, previous: second });
  });

  it('keys everything by the diagram and the source together', async () => {
    const snapshot = await read();
    await saveSnapshot('d_one', 'src_shop', snapshot);
    await writeScope('d_one', 'src_shop', 'services/orders');
    // The same source id in another diagram is another source.
    expect(await readSnapshots('d_two', 'src_shop')).toEqual({});
    expect(await readSource('d_two', 'src_shop')).toBeNull();
    expect(await readSnapshots('d_one', 'src_other')).toEqual({});
    expect((await readSource('d_one', 'src_shop'))?.scope).toBe('services/orders');
  });

  it('gives a duplicated diagram nothing: it lists the same sources and has no connection', async () => {
    const original = withSources(createDocument('Shop'), [{ id: 'src_shop', name: 'shop' }]);
    await saveSnapshot(original.metadata.id, 'src_shop', await read());
    await writeScope(original.metadata.id, 'src_shop', 'orders');
    await writeDecision(original.metadata.id, 'src_shop', 'f_1', 'ignored');
    await writeFolder(original.metadata.id, 'src_shop', { kind: 'directory' }, 'shop');
    const copy = cloneDocumentAsNew(original, 'Shop copy');
    // The copy shows the same names...
    expect(copy.sources).toEqual(original.sources);
    expect(copy.metadata.id).not.toBe(original.metadata.id);
    // ...and nothing device-local came with it.
    expect(await readSource(copy.metadata.id, 'src_shop')).toBeNull();
    expect(await readSnapshots(copy.metadata.id, 'src_shop')).toEqual({});
    expect(await readFolder(copy.metadata.id, 'src_shop')).toBeNull();
    expect(await listSources(copy.metadata.id)).toEqual([]);
    expect(await listSources(original.metadata.id)).toHaveLength(1);
  });

  it('lets go of everything a diagram had when the diagram is deleted, and of nothing else', async () => {
    const snapshot = await read();
    for (const diagram of ['d_one', 'd_one_longer', 'd_two']) {
      await saveSnapshot(diagram, 'src_shop', snapshot);
      await saveSnapshot(diagram, 'src_shop', snapshot);
      await writeScope(diagram, 'src_shop', 'orders');
      await writeFolder(diagram, 'src_shop', { kind: 'directory' }, 'shop');
    }
    await saveSnapshot('d_one', 'src_other', await read('src_other'));
    await removeDiagramSources('d_one');
    for (const source of ['src_shop', 'src_other']) {
      expect(await readSource('d_one', source)).toBeNull();
      expect(await readSnapshots('d_one', source)).toEqual({});
      expect(await readFolder('d_one', source)).toBeNull();
    }
    // A diagram whose id only begins the same way is another diagram.
    for (const diagram of ['d_one_longer', 'd_two']) {
      expect((await readSource(diagram, 'src_shop'))?.scope).toBe('orders');
      expect(await readSnapshots(diagram, 'src_shop')).toMatchObject({ latest: snapshot, previous: snapshot });
      expect(await readFolder(diagram, 'src_shop')).not.toBeNull();
    }
  });

  it('forgets one source and leaves the diagram\'s others', async () => {
    await saveSnapshot('d_one', 'src_shop', await read());
    await saveSnapshot('d_one', 'src_other', await read('src_other'));
    await writeDecision('d_one', 'src_shop', 'f_1', true);
    await removeSource('d_one', 'src_shop');
    expect(await readSource('d_one', 'src_shop')).toBeNull();
    expect(await readSnapshots('d_one', 'src_shop')).toEqual({});
    expect((await readSnapshots('d_one', 'src_other')).latest).toBeDefined();
  });

  it('keeps a snapshot only for the source it is of, and only one that passes the contract', async () => {
    const other = await read('src_other');
    expect(await saveSnapshot('d_one', 'src_shop', other)).toBe(false);
    expect(await readSnapshots('d_one', 'src_shop')).toEqual({});
    for (const [diagram, source] of [['', 'src_shop'], ['d_one', ''], [' d_one', 'src_shop'], ['d\u0000one', 'src_shop'], ['d'.repeat(200), 'src_shop']] as const) {
      expect(await saveSnapshot(diagram, source, await read())).toBe(false);
      expect(await writeScope(diagram, source, '')).toBe(false);
    }
  });

  it('reads back only what still passes: a record written by another build never arrives unchecked', async () => {
    const { openDB } = await import('idb');
    const snapshot = await read();
    await saveSnapshot('d_one', 'src_shop', snapshot);
    const db = await openDB('draft-canvas-sources', 1);
    await db.put('snapshots', { diagramId: 'd_one', sourceId: 'src_shop', slot: 0, text: snapshotText(snapshot).replace('"shop"', '"/Users/me/work/shop\\u202e"'), bytes: 1, savedAt: 1 });
    await db.put('snapshots', { diagramId: 'd_one', sourceId: 'src_shop', slot: 1, text: '{"schema":"draftcanvas.discovery/1","facts":[{"name":"password=hunter2"}]}', bytes: 1, savedAt: 1 });
    await db.put('sources', { diagramId: 'd_one', sourceId: 'src_shop', scope: '../../etc', revision: { commit: 'not a commit' }, decisions: { ok: 'kept', big: 'x'.repeat(10_000), ['k'.repeat(500)]: 1 }, updatedAt: 'yesterday', path: '/Users/me/work/shop' });
    db.close();
    const held = await readSnapshots('d_one', 'src_shop');
    expect(held.previous).toBeUndefined();
    expect(JSON.stringify(held)).not.toContain('hunter2');
    const record = await readSource('d_one', 'src_shop');
    expect(record).toEqual({ diagramId: 'd_one', sourceId: 'src_shop', scope: '', decisions: { ok: 'kept' }, updatedAt: 0 });
    expect(JSON.stringify(record)).not.toContain('/Users/');
  });

  it('refuses a snapshot past the size one may be', async () => {
    const snapshot = await read();
    const huge = { ...snapshot, source: { id: 'src_shop', name: 'x'.repeat(MAX_SNAPSHOT_BYTES) } };
    expect(await saveSnapshot('d_one', 'src_shop', huge)).toBe(false);
    expect(importSnapshot('x'.repeat(MAX_SNAPSHOT_BYTES + 1))).toEqual({ ok: false, error: 'The snapshot is too large.' });
  });

  it('lets the oldest snapshots go when the device holds too much, earlier ones first', async () => {
    const { openDB } = await import('idb');
    const snapshot = await read();
    await saveSnapshot('d_old', 'src_shop', snapshot, 1);
    await saveSnapshot('d_old', 'src_shop', snapshot, 2);
    await saveSnapshot('d_mid', 'src_shop', snapshot, 3);
    // As if those were as large as snapshots get: the device is now well past its cap.
    const db = await openDB('draft-canvas-sources', 1);
    for (const row of await db.getAll('snapshots')) await db.put('snapshots', { ...row, bytes: MAX_TOTAL_BYTES / 2 });
    db.close();
    expect(await saveSnapshot('d_new', 'src_shop', snapshot, 4)).toBe(true);
    // The earlier snapshot of the oldest source went first, then the oldest latest; the newest stays.
    expect(await readSnapshots('d_old', 'src_shop')).toEqual({});
    expect((await readSnapshots('d_mid', 'src_shop')).latest).toBeDefined();
    expect((await readSnapshots('d_new', 'src_shop')).latest).toEqual(snapshot);
  });

  it('keeps a scope, a revision and decisions, each checked', async () => {
    expect(await writeScope('d_one', 'src_shop', './services//orders/')).toBe(true);
    expect(await writeScope('d_one', 'src_shop', '../outside')).toBe(false);
    expect(await writeScope('d_one', 'src_shop', '/etc')).toBe(false);
    expect(await writeRevision('d_one', 'src_shop', { commit: 'a'.repeat(40) })).toBe(true);
    expect(await writeDecision('d_one', 'src_shop', 'f_0123', { drawnAs: 'orders' })).toBe(true);
    expect(await writeDecision('d_one', 'src_shop', 'l_0456', 'ignored')).toBe(true);
    expect(await writeDecision('d_one', 'src_shop', '', 'x')).toBe(false);
    expect(await writeDecision('d_one', 'src_shop', 'k'.repeat(200), 'x')).toBe(false);
    expect(await writeDecision('d_one', 'src_shop', 'big', 'x'.repeat(5000))).toBe(false);
    expect(await readSource('d_one', 'src_shop')).toMatchObject({ scope: 'services/orders', revision: { commit: 'a'.repeat(40) }, decisions: { f_0123: { drawnAs: 'orders' }, l_0456: 'ignored' } });
    await writeDecision('d_one', 'src_shop', 'l_0456', undefined);
    await writeRevision('d_one', 'src_shop', { commit: '/Users/me' });
    const record = await readSource('d_one', 'src_shop');
    expect(record?.decisions).toEqual({ f_0123: { drawnAs: 'orders' } });
    expect(record?.revision).toBeUndefined();
  });

  it('stops at the most decisions one source may have', async () => {
    const { openDB } = await import('idb');
    const db = await openDB('draft-canvas-sources', 1, {
      upgrade(made) {
        made.createObjectStore('sources', { keyPath: ['diagramId', 'sourceId'] });
        made.createObjectStore('snapshots', { keyPath: ['diagramId', 'sourceId', 'slot'] });
        made.createObjectStore('folders', { keyPath: ['diagramId', 'sourceId'] });
      },
    });
    await db.put('sources', { diagramId: 'd_one', sourceId: 'src_shop', scope: '', decisions: Object.fromEntries(Array.from({ length: MAX_DECISIONS }, (_, n) => [`k${n}`, n])), updatedAt: 1 });
    db.close();
    expect(await writeDecision('d_one', 'src_shop', 'one-more', 1)).toBe(false);
    // One already there can still be changed, or let go to make room.
    expect(await writeDecision('d_one', 'src_shop', 'k0', 'changed')).toBe(true);
    expect(await writeDecision('d_one', 'src_shop', 'k1', undefined)).toBe(true);
    expect(await writeDecision('d_one', 'src_shop', 'one-more', 1)).toBe(true);
  });

  it('exports a snapshot only as the bytes of a file, and imports one only through the contract', async () => {
    const snapshot = await read();
    const text = new TextDecoder().decode(exportSnapshot(snapshot));
    expect(text).toBe(snapshotText(snapshot));
    expect(importSnapshot(text)).toEqual({ ok: true, snapshot });
    expect(importSnapshot('not json').ok).toBe(false);
    expect(importSnapshot('{"schema":"something else"}').ok).toBe(false);
    const withPath = importSnapshot(text.replace('"docker-compose.yml"', '"/Users/me/docker-compose.yml"'));
    expect(withPath.ok).toBe(false);
  });

  it('makes one random key a source and keeps it, apart from everything that is handed out', async () => {
    const key = (await sourceKey('d_one', 'src_shop'))!;
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    // The same source keeps its key; another source, and the same source of another diagram, has its own.
    expect(await sourceKey('d_one', 'src_shop')).toBe(key);
    expect(await sourceKey('d_one', 'src_other')).not.toBe(key);
    expect(await sourceKey('d_two', 'src_shop')).not.toBe(key);
    expect(await sourceKey('', 'src_shop')).toBeNull();
    // Changing anything else about the source leaves it.
    await writeScope('d_one', 'src_shop', 'orders');
    await writeDecision('d_one', 'src_shop', 'f_1', true);
    await writeRevision('d_one', 'src_shop', { commit: 'a'.repeat(40) });
    expect(await sourceKey('d_one', 'src_shop')).toBe(key);
    // No record that is handed out carries it, and no snapshot does.
    expect(JSON.stringify(await readSource('d_one', 'src_shop'))).not.toContain(key);
    expect(JSON.stringify(await listSources('d_one'))).not.toContain(key);
    const snapshot = await discover(memoryReader({ 'docker-compose.yml': COMPOSE }), { source: { id: 'src_shop', name: 'shop' }, providers: [composeProvider, manifestProvider], key, now: () => 0 });
    expect(snapshot.revision.keyed).toBe(true);
    expect(new TextDecoder().decode(exportSnapshot(snapshot))).not.toContain(key);
    // The digest is the key's: the same files without it, or under another key, give another value.
    const plain = await read();
    expect(plain.revision.keyed).toBeUndefined();
    expect(plain.revision.content).not.toBe(snapshot.revision.content);
    // Forgetting the source lets the key go: connected again, it starts over.
    await removeSource('d_one', 'src_shop');
    expect(await sourceKey('d_one', 'src_shop')).not.toBe(key);
  });

  it('takes nothing for a key that is not one it made', async () => {
    const { openDB } = await import('idb');
    await writeScope('d_one', 'src_shop', '');
    const db = await openDB('draft-canvas-sources', 1);
    await db.put('sources', { diagramId: 'd_one', sourceId: 'src_shop', scope: '', decisions: {}, updatedAt: 1, key: 'guessable' } as never);
    db.close();
    expect(await sourceKey('d_one', 'src_shop')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('moves everything kept for a document to its new key, on a rename or a first save', async () => {
    const snapshot = await read();
    await saveSnapshot('copy_before', 'src_shop', snapshot);
    await saveSnapshot('copy_before', 'src_shop', snapshot);
    await writeScope('copy_before', 'src_shop', 'orders');
    await writeFolder('copy_before', 'src_shop', { kind: 'directory' }, 'shop');
    const key = await sourceKey('copy_before', 'src_shop');
    await saveSnapshot('copy_other', 'src_shop', snapshot);
    await writeScope('copy_after', 'src_stale', 'old');

    await moveDiagramSources('copy_before', 'copy_after');

    expect(await readSource('copy_before', 'src_shop')).toBeNull();
    expect(await readSnapshots('copy_before', 'src_shop')).toEqual({});
    expect((await readSource('copy_after', 'src_shop'))?.scope).toBe('orders');
    expect(await readSnapshots('copy_after', 'src_shop')).toEqual({ latest: snapshot, previous: snapshot });
    expect(await readFolder('copy_after', 'src_shop')).not.toBeNull();
    expect(await sourceKey('copy_after', 'src_shop')).toBe(key);
    // What the new key held before is replaced, and other documents are left alone.
    expect(await readSource('copy_after', 'src_stale')).toBeNull();
    expect((await readSnapshots('copy_other', 'src_shop')).latest).toBeDefined();
    await moveDiagramSources('copy_missing', 'copy_after');
    expect((await readSource('copy_after', 'src_shop'))?.scope).toBe('orders');
  });

  it('works for the session, and keeps nothing, where the browser gives no storage', async () => {
    globalThis.indexedDB = undefined as never;
    __resetSourcesDbForTests();
    expect(await saveSnapshot('d_one', 'src_shop', await read())).toBe(false);
    expect(await readSnapshots('d_one', 'src_shop')).toEqual({});
    expect(await readSource('d_one', 'src_shop')).toBeNull();
    expect(await writeScope('d_one', 'src_shop', '')).toBe(false);
    await removeDiagramSources('d_one');
    await removeSource('d_one', 'src_shop');
    expect(await listSources('d_one')).toEqual([]);
    // A run is still keyed: the key lasts as long as the page does.
    const key = await sourceKey('d_one', 'src_shop');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(await sourceKey('d_one', 'src_shop')).toBe(key);
  });
});
