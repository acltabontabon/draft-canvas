import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetKeyCacheForTests, getMasterKey, getOrCreateMasterKey } from '../src/crypto/keyStore';
import { IdbKv } from '../src/evolution/browser/historyDb';
import { readFile, writeFile } from '../src/gallery/cache';
import { keptDatabase } from '../src/lib/keptDatabase';
import { __resetSourcesDbForTests, readSource, writeScope } from '../src/sources/storage';
import { __resetLibraryStore, createCollection, putPreview, readLibraryState, readPreview } from '../src/storage/libraryStore';
import { __resetStyleDbForTests, readShapeStarts, writeShapeStarts } from '../src/storage/styleProfiles';
import { __resetRelayDbForTests, readRelayProfiles, writeRelayProfile } from '../src/storage/relayProfiles';

/**
 * Every connection opened, so a test can end one the way a browser does: closed, with a word about
 * it. fake-indexeddb never says that word, so whoever listens for it is told here.
 */
const connections: { close: () => void; tell: () => void }[] = [];
const dropAll = () => {
  for (const connection of connections.splice(0)) {
    connection.close();
    connection.tell();
  }
};

beforeEach(async () => {
  __resetSourcesDbForTests();
  __resetStyleDbForTests();
  __resetRelayDbForTests();
  __resetKeyCacheForTests();
  await __resetLibraryStore();
  globalThis.indexedDB = new IDBFactory();
  const open = indexedDB.open.bind(indexedDB);
  vi.spyOn(indexedDB, 'open').mockImplementation((...args) => {
    const request = open(...args);
    request.addEventListener('success', () => {
      const db = request.result;
      const heard: (() => void)[] = [];
      const listen = db.addEventListener.bind(db);
      db.addEventListener = ((type: string, run: () => void) => (type === 'close' ? heard.push(run) : listen(type as 'close', run))) as typeof db.addEventListener;
      connections.push({ close: () => db.close(), tell: () => heard.forEach((run) => run()) });
    });
    return request;
  });
});
afterEach(() => {
  connections.length = 0;
  vi.restoreAllMocks();
});

const RELAY = { id: 'r_abcdefgh', name: 'Ours', endpoint: 'wss://relay.example.com', auth: 'none', source: 'user', updatedAt: 1 } as Parameters<typeof writeRelayProfile>[0];

describe('a connection the browser dropped', () => {
  // Was: every one of these failed from then on, most of them by saying there was nothing there.
  it.each<[string, () => Promise<unknown>, () => Promise<unknown>]>([
    ['connected sources', () => writeScope('d1', 'src_a', 'orders'), async () => (await readSource('d1', 'src_a'))?.scope],
    ['styles', () => writeShapeStarts({ service: { accent: 'blue' } }), readShapeStarts],
    ['relays', () => writeRelayProfile(RELAY), readRelayProfiles],
    ['the gallery', () => writeFile('abc', 'text'), () => readFile('abc')],
    ['the library', () => createCollection('Payments'), async () => (await readLibraryState())?.collections.map((c) => c.name)],
    ['previews', () => putPreview('d1', 'look', '<svg/>', undefined), async () => (await readPreview('d1', 'look'))?.svg],
    ['history', () => new IdbKv().put('/r/a', { type: 'dir' } as never), () => new IdbKv().get('/r/a')],
    ['an earlier build’s key', () => getOrCreateMasterKey(), async () => (await getMasterKey())?.type],
  ])('is opened again for %s', async (_, write, read) => {
    await write();
    expect(connections.length).toBeGreaterThan(0);
    dropAll();
    const after = await read();
    expect(after).toBeTruthy();
    expect(after).not.toEqual([]);
    expect(after).not.toEqual({});
  });
});

describe('keptDatabase', () => {
  const make = () => keptDatabase('kept-test', 1, (db: { createObjectStore: (name: never) => unknown }) => void db.createObjectStore('things' as never));

  it('opens once for every use while the connection stands', async () => {
    const kept = make();
    const [a, b] = await Promise.all([kept.open(), kept.open()]);
    expect(a).toBe(b);
    expect(indexedDB.open).toHaveBeenCalledTimes(1);
  });

  it('is not let go of by a late word about the connection before it', async () => {
    const kept = make();
    await kept.open();
    const [old] = connections;
    old!.close();
    old!.tell();
    const next = await kept.open();
    old!.tell();
    expect(await kept.open()).toBe(next);
  });

  it('tries again after an open that failed', async () => {
    const kept = make();
    vi.mocked(indexedDB.open).mockImplementationOnce(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    await expect(kept.open()).rejects.toThrow('Blocked');
    expect(await kept.open()).toBeTruthy();
  });

  it('makes way for a tab that needs a newer version', async () => {
    const kept = make();
    await kept.open();
    const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('kept-test', 2);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    expect(upgraded.version).toBe(2);
    upgraded.close();
  });
});
