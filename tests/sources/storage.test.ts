import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { composeProvider, discover, manifestProvider, memoryReader, snapshotText, type Snapshot } from '../../src/discovery';
import { cloneDocumentAsNew, createDocument } from '../../src/document/factory';
import { withSources } from '../../src/document/sources';
import {
  __resetSourcesDbForTests,
  claimDocument,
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
    const db = await openDB('draft-canvas-sources', 2);
    await db.put('snapshots', { diagramId: 'd_one', sourceId: 'src_shop', slot: 0, text: snapshotText(snapshot).replace('"shop"', '"/Users/me/work/shop\\u202e"'), bytes: 1, savedAt: 1 });
    await db.put('snapshots', { diagramId: 'd_one', sourceId: 'src_shop', slot: 1, text: '{"schema":"draftcanvas.discovery/1","facts":[{"name":"password=hunter2"}]}', bytes: 1, savedAt: 1 });
    await db.put('sources', { diagramId: 'd_one', sourceId: 'src_shop', scope: '../../etc', revision: { commit: 'not a commit' }, decisions: { ok: 'kept', big: 'x'.repeat(10_000), ['k'.repeat(500)]: 1 }, updatedAt: 'yesterday', path: '/Users/me/work/shop' });
    db.close();
    const held = await readSnapshots('d_one', 'src_shop');
    expect(held.previous).toBeUndefined();
    expect(JSON.stringify(held)).not.toContain('hunter2');
    const record = await readSource('d_one', 'src_shop');
    // A scope that is not a folder of the source is not known: said so, never read as "all of it".
    expect(record).toEqual({ diagramId: 'd_one', sourceId: 'src_shop', scope: '', scopeLost: true, decisions: { ok: 'kept' }, updatedAt: 0 });
    expect(JSON.stringify(record)).not.toContain('/Users/');
    // Chosen again, it is known again.
    expect(await writeScope('d_one', 'src_shop', 'orders')).toBe(true);
    expect(await readSource('d_one', 'src_shop')).toMatchObject({ scope: 'orders' });
    expect(await readSource('d_one', 'src_shop')).not.toHaveProperty('scopeLost');
  });

  it('says a stored scope is lost for anything that is not a folder inside the source', async () => {
    const { openDB } = await import('idb');
    for (const [index, scope] of ['/etc', '..', 'a/../../b', 7, null, { folder: 'orders' }, 'a\u0000b'].entries()) {
      await writeScope('d_one', `src_${index}`, '');
      const db = await openDB('draft-canvas-sources', 2);
      await db.put('sources', { diagramId: 'd_one', sourceId: `src_${index}`, scope, decisions: {}, updatedAt: 1 } as never);
      db.close();
      expect(await readSource('d_one', `src_${index}`), String(scope)).toMatchObject({ scope: '', scopeLost: true });
    }
    // None stored at all is the whole source, which is what a source starts as.
    await writeDecision('d_one', 'src_none', 'k', 1);
    expect(await readSource('d_one', 'src_none')).not.toHaveProperty('scopeLost');
  });

  it('refuses a snapshot past the size one may be', async () => {
    const snapshot = await read();
    const huge = { ...snapshot, source: { id: 'src_shop', name: 'x'.repeat(MAX_SNAPSHOT_BYTES) } };
    expect(await saveSnapshot('d_one', 'src_shop', huge)).toBe(false);
    expect(importSnapshot('x'.repeat(MAX_SNAPSHOT_BYTES + 1))).toEqual({ ok: false, error: 'The snapshot is too large.' });
  });

  describe('when the device holds too much', () => {
    it('sizes what is kept from what it is, never from what a row says of itself', async () => {
      const { openDB } = await import('idb');
      const snapshot = await read();
      await saveSnapshot('d_old', 'src_shop', snapshot, 1);
      await saveSnapshot('d_mid', 'src_shop', snapshot, 2);
      // A row that says it is as large as the whole device: nothing is let go on its word.
      const db = await openDB('draft-canvas-sources', 2);
      for (const row of await db.getAll('snapshots')) await db.put('snapshots', { ...row, bytes: MAX_TOTAL_BYTES * 4 });
      db.close();
      expect(await saveSnapshot('d_new', 'src_shop', snapshot, 3)).toBe(true);
      expect((await readSnapshots('d_old', 'src_shop')).latest).toEqual(snapshot);
      expect((await readSnapshots('d_mid', 'src_shop')).latest).toEqual(snapshot);
      expect((await readSnapshots('d_new', 'src_shop')).latest).toEqual(snapshot);
    });

    it('lets a row that is not a snapshot row go first, whatever the total', async () => {
      const { openDB } = await import('idb');
      const snapshot = await read();
      await saveSnapshot('d_old', 'src_shop', snapshot, 1);
      const db = await openDB('draft-canvas-sources', 2);
      await db.put('snapshots', { diagramId: 'd_bad', sourceId: 'src_shop', slot: 0, text: 7, bytes: -5, savedAt: 1 } as never);
      await db.put('snapshots', { diagramId: 'd_bad', sourceId: 'src_shop', slot: 5, text: '{}', bytes: 2, savedAt: 1 } as never);
      await db.put('snapshots', { diagramId: 'd_big', sourceId: 'src_shop', slot: 0, text: 'x'.repeat(MAX_SNAPSHOT_BYTES + 1), bytes: 1, savedAt: 1 } as never);
      db.close();
      expect(await saveSnapshot('d_new', 'src_shop', snapshot, 2)).toBe(true);
      const after = await openDB('draft-canvas-sources', 2);
      const kept = (await after.getAllKeys('snapshots')).map((key) => (key as unknown as [string, string, number])[0]).sort();
      after.close();
      expect(kept).toEqual(['d_new', 'd_old']);
    });

    it('lets earlier snapshots go before anybody\'s latest, and never another\'s latest for this one\'s earlier one', async () => {
      const { openDB } = await import('idb');
      const snapshot = await read();
      const text = snapshotText(snapshot);
      const size = new TextEncoder().encode(text).length;
      const keys = async (): Promise<string[]> => {
        const db = await openDB('draft-canvas-sources', 2);
        const kept = (await db.getAllKeys('snapshots')).map((key) => (key as unknown as [string, string, number]).join(' ')).sort();
        db.close();
        return kept;
      };
      expect(await saveSnapshot('d_mine', 'src_shop', snapshot, 100)).toBe(true);
      // Other diagrams fill the device to exactly what is left beside one snapshot of this size.
      // The padding is in the text itself, so the size is real; these rows are only ever weighed.
      const rows = MAX_TOTAL_BYTES / MAX_SNAPSHOT_BYTES;
      const db = await openDB('draft-canvas-sources', 2);
      for (let n = 0; n < rows; n += 1) {
        const bytes = MAX_SNAPSHOT_BYTES - (n === rows - 1 ? size : 0);
        await db.put('snapshots', { diagramId: `d_${n}`, sourceId: 'src_shop', slot: 0, text: text + ' '.repeat(bytes - size), bytes: 0, savedAt: 10 + n });
      }
      // And one of them has an earlier snapshot too.
      await db.put('snapshots', { diagramId: 'd_0', sourceId: 'src_shop', slot: 1, text, bytes: 0, savedAt: 1 });
      db.close();
      const others = Array.from({ length: rows }, (_, n) => `d_${n} src_shop 0`);

      // This diagram reads its source again: its first snapshot becomes its earlier one, and the
      // device is over by two snapshots. Both earlier ones go, the other diagram's first, and
      // nobody's latest does.
      expect(await saveSnapshot('d_mine', 'src_shop', snapshot, 101)).toBe(true);
      expect(await keys()).toEqual([...others, 'd_mine src_shop 0'].sort());
      // Again: its own earlier snapshot is what makes room, never another diagram's latest.
      expect(await saveSnapshot('d_mine', 'src_shop', snapshot, 102)).toBe(true);
      expect(await keys()).toEqual([...others, 'd_mine src_shop 0'].sort());

      // With no earlier snapshot left anywhere, a new one takes the place of the oldest latest,
      // and is itself never the one let go.
      expect(await saveSnapshot('d_new', 'src_shop', snapshot, 103)).toBe(true);
      expect(await keys()).toEqual([...others.slice(1), 'd_mine src_shop 0', 'd_new src_shop 0'].sort());
    });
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
    const db = await openDB('draft-canvas-sources', 2, {
      upgrade(made) {
        made.createObjectStore('sources', { keyPath: ['diagramId', 'sourceId'] });
        made.createObjectStore('snapshots', { keyPath: ['diagramId', 'sourceId', 'slot'] });
        made.createObjectStore('folders', { keyPath: ['diagramId', 'sourceId'] });
        made.createObjectStore('owners', { keyPath: 'key' });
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
    const db = await openDB('draft-canvas-sources', 2);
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
    // Told again, or from a key nothing was ever kept or claimed under: nothing more changes.
    await moveDiagramSources('copy_before', 'copy_after');
    await moveDiagramSources('copy_missing', 'copy_after');
    expect((await readSource('copy_after', 'src_shop'))?.scope).toBe('orders');
  });

  it('gives a document that brings nothing a clean place: what a file there kept is not its', async () => {
    await writeScope('copy_file', 'src_stale', 'old');
    claimDocument('copy_file', 'd_gone');
    // A draft that was opened, and connected to nothing, is saved where that file was.
    claimDocument('copy_draft', 'd_new');
    expect(await readSource('copy_draft', 'src_any')).toBeNull();
    await moveDiagramSources('copy_draft', 'copy_file');
    expect(await readSource('copy_file', 'src_stale')).toBeNull();
    // And the place is that document's from then on.
    await writeScope('copy_file', 'src_new', 'orders');
    claimDocument('copy_file', 'd_new');
    expect((await readSource('copy_file', 'src_new'))?.scope).toBe('orders');
  });

  it('lets go of everything under a key when another diagram is found there', async () => {
    const snapshot = await read();
    claimDocument('copy_plan', 'd_first');
    await saveSnapshot('copy_plan', 'src_shop', snapshot);
    await writeScope('copy_plan', 'src_shop', 'orders');
    await writeDecision('copy_plan', 'src_shop', 'f_1', true);
    await writeFolder('copy_plan', 'src_shop', { kind: 'directory' }, 'shop');
    const key = await sourceKey('copy_plan', 'src_shop');
    await saveSnapshot('copy_other', 'src_shop', snapshot);

    // The same diagram again, in this session or a later one: everything is as it was.
    claimDocument('copy_plan', 'd_first');
    expect((await readSource('copy_plan', 'src_shop'))?.scope).toBe('orders');
    __resetSourcesDbForTests();
    claimDocument('copy_plan', 'd_first');
    expect((await readSnapshots('copy_plan', 'src_shop')).latest).toEqual(snapshot);

    // Another diagram at that place: nothing of the first one's is read, by any reader, however
    // soon after the claim it asks.
    claimDocument('copy_plan', 'd_second');
    const [record, held, folder, listed] = await Promise.all([
      readSource('copy_plan', 'src_shop'),
      readSnapshots('copy_plan', 'src_shop'),
      readFolder('copy_plan', 'src_shop'),
      listSources('copy_plan'),
    ]);
    expect(record).toBeNull();
    expect(held).toEqual({});
    expect(folder).toBeNull();
    expect(listed).toEqual([]);
    expect(await sourceKey('copy_plan', 'src_shop')).not.toBe(key);
    // Other places are left alone.
    expect((await readSnapshots('copy_other', 'src_shop')).latest).toEqual(snapshot);
    // A claim that is not one changes nothing.
    claimDocument('copy_other', '');
    claimDocument('', 'd_x');
    expect((await readSnapshots('copy_other', 'src_shop')).latest).toEqual(snapshot);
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
