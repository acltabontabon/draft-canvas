import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { createDocument, createNode } from '../src/document/factory';
import { addNodes } from '../src/document/operations';
import { isV1Format, LAST_V1_FORMAT } from '../src/document/migrate';
import { parseDocument } from '../src/document/validate';
import { CURRENT_VERSION, type DraftDocument } from '../src/document/types';
import { DB_VERSION, IndexedDbRepository } from '../src/storage/IndexedDbRepository';
import { MemoryRepository } from '../src/storage/MemoryRepository';
import { Autosave } from '../src/storage/autosave';
import { buildBackup, restoreBackup } from '../src/storage/backup';
import { buildOriginalsExport, defaultOriginalsForm } from '../src/storage/originalsExport';
import { OriginalNotKeptError } from '../src/storage/DraftRepository';
import { saveFailureMessage, saveFailureOf } from '../src/storage/saveFailure';
import { onStorageBlocked } from '../src/storage/upgradeFence';
import { unzipFiles } from '../src/export/zip';
import { decryptFromExport } from '../src/crypto/passphraseExport';
import { encryptDocument } from '../src/crypto/documentCipher';
import { getOrCreateMasterKey, __resetKeyCacheForTests } from '../src/crypto/keyStore';
import { isPlainBody } from '../src/crypto/bodyShapes';
import type { EncryptedBody, PlainBody } from '../src/crypto/types';

/* ------------------------------------------------------------- helpers ---- */

const FIXTURES = join(__dirname, 'fixtures', 'v1-files');
const fixtureNames = readdirSync(FIXTURES).filter((name) => name.endsWith('.draftcanvas')).sort();
const fixtureText = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');

function openRaw(version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = version === undefined ? indexedDB.open('draft-canvas') : indexedDB.open('draft-canvas', version);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function rawTx<T>(stores: string[], mode: IDBTransactionMode, run: (tx: IDBTransaction) => IDBRequest | void): Promise<T> {
  const db = await openRaw();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const request = run(tx);
    tx.oncomplete = () => {
      db.close();
      resolve((request ? request.result : undefined) as T);
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** The database as 1.10–1.22 left it: version 4, its five stores. Made only when there is none yet. */
async function ensureV1Database(): Promise<void> {
  const existing = (await indexedDB.databases()).find((database) => database.name === 'draft-canvas');
  if (existing) return;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('draft-canvas', 4);
    request.onupgradeneeded = () => {
      const created = request.result;
      created.createObjectStore('documents', { keyPath: 'id' }).createIndex('updatedAt', 'updatedAt');
      created.createObjectStore('bodies', { keyPath: 'id' });
      created.createObjectStore('projects', { keyPath: 'id' });
      created.createObjectStore('backgroundImages', { keyPath: 'id' });
      created.createObjectStore('fileAssociations', { keyPath: 'documentId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
}

/** What a 1.x build leaves: a `bodies` row and the `documents` summary beside it, written past the repository. */
async function seedV1(row: { id: string }, summary: Record<string, unknown>): Promise<void> {
  await ensureV1Database();
  await rawTx(['bodies', 'documents'], 'readwrite', (tx) => {
    tx.objectStore('documents').put(summary);
    tx.objectStore('bodies').put(row);
  });
}

const readBody = (id: string) => rawTx<unknown>(['bodies'], 'readonly', (tx) => tx.objectStore('bodies').get(id));
const readOriginals = () =>
  rawTx<{ docId: string; row: unknown }[]>(['originals'], 'readonly', (tx) => tx.objectStore('originals').getAll());
const readOriginalKeys = () => rawTx<IDBValidKey[]>(['originals'], 'readonly', (tx) => tx.objectStore('originals').getAllKeys());
const putRawBody = (row: unknown) => rawTx<void>(['bodies'], 'readwrite', (tx) => void tx.objectStore('bodies').put(row));

function summaryOf(document: Record<string, unknown>, stamp = 's_v1'): Record<string, unknown> {
  const metadata = document.metadata as Record<string, unknown>;
  return { id: metadata.id, title: metadata.title, createdAt: metadata.createdAt, updatedAt: metadata.updatedAt, nodeCount: 1, edgeCount: 0, contentStamp: stamp };
}

/** A v34 diagram as 1.22.1 stored it: the plain shape 1.12 introduced, under a 1.x stamp. */
function v34Document(title = 'From 1.22'): Record<string, unknown> {
  const fixture = JSON.parse(fixtureText('main-bff.draftcanvas')) as Record<string, unknown>;
  const metadata = { ...(fixture.metadata as Record<string, unknown>), id: `doc-${title.replace(/\W/g, '')}`, title };
  return { ...fixture, metadata };
}

async function seedPlainV1(document: Record<string, unknown>, stamp = 'b_v1'): Promise<PlainBody> {
  const row: PlainBody = { id: (document.metadata as { id: string }).id, storageVersion: 2, stamp, document };
  await seedV1(row, summaryOf(document));
  return row;
}

function edited(document: DraftDocument, title: string): DraftDocument {
  return { ...document, metadata: { ...document.metadata, title } };
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  __resetKeyCacheForTests();
});

/* --------------------------------------------------------------- format ---- */

describe('1.x formats', () => {
  it('names v34 as the last 1.x format and tells 1.x documents from 2.x ones without parsing', () => {
    expect(LAST_V1_FORMAT).toBe(34);
    expect(CURRENT_VERSION).toBeGreaterThan(LAST_V1_FORMAT);
    expect(isV1Format({ version: 34 })).toBe(true);
    expect(isV1Format({ version: 1 })).toBe(true);
    expect(isV1Format({})).toBe(true);
    expect(isV1Format({ version: 35 })).toBe(false);
    expect(isV1Format({ version: CURRENT_VERSION })).toBe(false);
    expect(isV1Format({ version: '34' })).toBe(false);
    expect(isV1Format(null)).toBe(false);
  });

  it('says what a document was migrated from, and nothing for a current one', () => {
    const parsed = parseDocument(fixtureText('main-online-store.draftcanvas'));
    expect(parsed.ok && parsed.migratedFrom).toBe(23);
    const current = parseDocument(JSON.stringify({ ...createDocument('Now') }));
    expect(current.ok && current.migratedFrom).toBeUndefined();
  });

  it('opens the database at v5 with the two new stores', async () => {
    // Nothing stored yet: opening makes the database, which is no upgrade of anyone's.
    expect(await IndexedDbRepository.openingWill()).toBe('create');
    const repository = await IndexedDbRepository.open();
    expect(DB_VERSION).toBe(5);
    expect(repository.upgradedFrom).toBe(0);
    const db = await openRaw();
    expect([...db.objectStoreNames]).toEqual(expect.arrayContaining(['documents', 'bodies', 'projects', 'originals', 'transfers']));
    db.close();
    expect((await IndexedDbRepository.open()).upgradedFrom).toBeNull();
  });

  it('upgrades a 1.x v4 database, leaving every 1.x row as it was', async () => {
    const row = await seedPlainV1(v34Document());
    expect(await IndexedDbRepository.needsUpgrade()).toBe(true);
    expect(await IndexedDbRepository.openingWill()).toBe('upgrade');
    const repository = await IndexedDbRepository.open();
    expect(repository.upgradedFrom).toBe(4);
    expect(await IndexedDbRepository.needsUpgrade()).toBe(false);
    expect(await IndexedDbRepository.openingWill()).toBe('current');
    expect(await readBody(row.id)).toEqual(row);
  });
});

/* ---------------------------------------------------------- the fence ---- */

describe('the upgrade fence', () => {
  it('closes a 1.x-style connection that lets go, and says nothing is blocked', async () => {
    const old = await openRaw();
    old.onversionchange = () => old.close();
    const seen: boolean[] = [];
    const stop = onStorageBlocked((blocked) => seen.push(blocked));
    await IndexedDbRepository.open();
    stop();
    expect(seen).not.toContain(true);
  });

  it('waits on a tab older than 1.10, says why, and continues on its own once it closes', async () => {
    // A connection with no versionchange handler: what builds before 1.10 held.
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('draft-canvas', 3);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('documents', { keyPath: 'id' }).createIndex('updatedAt', 'updatedAt');
        request.result.createObjectStore('bodies', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const seen: boolean[] = [];
    const stop = onStorageBlocked((blocked) => seen.push(blocked));
    const opening = IndexedDbRepository.open();
    await vi.waitFor(() => expect(seen).toContain(true));
    let opened = false;
    void opening.then(() => (opened = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(opened).toBe(false);
    old.close();
    const repository = await opening;
    expect(repository.upgradedFrom).toBe(3);
    expect(seen.at(-1)).toBe(false);
    stop();
  });

  it('refuses a 1.x open at its own version once the fence is up, so a new 1.x tab writes nothing', async () => {
    await IndexedDbRepository.open();
    await expect(openRaw(4)).rejects.toMatchObject({ name: 'VersionError' });
  });
});

/* ------------------------------------------------------- lazy migration ---- */

describe('lazy migration', () => {
  it('leaves a v34 row byte-identical after open and backup, and keeps it exactly when a rename replaces it', async () => {
    const row = await seedPlainV1(v34Document('Kept as is'));
    const repository = await IndexedDbRepository.open();

    const opened = await repository.load(row.id);
    expect(opened?.version).toBe(CURRENT_VERSION);
    expect(await readBody(row.id)).toEqual(row);

    const backup = await buildBackup(repository);
    expect(backup.count).toBe(1);
    expect(await readBody(row.id)).toEqual(row);
    expect(await readOriginals()).toEqual([]);

    await repository.rename(row.id, 'Renamed in 2.0');
    const kept = await readOriginals();
    expect(kept).toHaveLength(1);
    expect(kept[0]!.row).toEqual(row);
    expect(JSON.stringify(kept[0]!.row)).toBe(JSON.stringify(row));
    expect(await readOriginalKeys()).toEqual([[row.id, row.stamp]]);
    const now = (await readBody(row.id)) as PlainBody;
    expect(isV1Format(now.document)).toBe(false);
    expect((now.document as DraftDocument).metadata.title).toBe('Renamed in 2.0');
  });

  it('backs up without remembering anything: an open editor is not told the row changed', async () => {
    const repository = await IndexedDbRepository.open();
    const document = addNodes(createDocument('Open elsewhere'), [createNode({ type: 'service', x: 0, y: 0, text: 'A' })]);
    await repository.save(document);
    const known = repository.knownContentStamp(document.metadata.id);
    const loadSpy = vi.spyOn(repository, 'load');
    await buildBackup(repository);
    expect(loadSpy).not.toHaveBeenCalled();
    expect(repository.knownContentStamp(document.metadata.id)).toBe(known);
  });

  it('does not replace a v34 row for a camera move alone', async () => {
    const row = await seedPlainV1(v34Document('Panned'));
    const repository = await IndexedDbRepository.open();
    const document = (await repository.load(row.id))!;
    await repository.save({ ...document, viewport: { x: 40, y: 40, zoom: 2 } }, { title: document.metadata.title }, { cameraOnly: true });
    expect(await readBody(row.id)).toEqual(row);
    expect(await readOriginals()).toEqual([]);
  });

  it('still writes a versionless legacy row back on open, keeping it first', async () => {
    const document = createDocument('Before 1.0');
    const legacy = { id: document.metadata.id, document: { ...document, version: undefined } };
    await seedV1(legacy, summaryOf(document as unknown as Record<string, unknown>));
    const repository = await IndexedDbRepository.open();
    await repository.load(document.metadata.id);
    expect(isPlainBody(await readBody(document.metadata.id))).toBe(true);
    const kept = await readOriginals();
    expect(kept).toHaveLength(1);
    expect(kept[0]!.row).toEqual(legacy);
    expect(await readOriginalKeys()).toEqual([[document.metadata.id, 'legacy']]);
  });

  it.each(fixtureNames)('opens the 1.x file %s from storage with its authored content deep-equal', async (name) => {
    const text = fixtureText(name);
    const raw = JSON.parse(text) as Record<string, unknown>;
    const row = await seedPlainV1(raw, `b_${name}`);
    const repository = await IndexedDbRepository.open();
    const loaded = await repository.load(row.id);
    const parsed = parseDocument(text);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(loaded).toEqual(parsed.document);
    // Opening it wrote nothing; the first edit keeps the file's exact JSON.
    expect(await readBody(row.id)).toEqual(row);
    await repository.save(edited(loaded!, `${loaded!.metadata.title} (edited)`));
    const kept = await readOriginals();
    expect(kept).toHaveLength(1);
    expect(JSON.stringify((kept[0]!.row as PlainBody).document)).toBe(JSON.stringify(raw));
  });
});

/* ------------------------------------------------------------ originals ---- */

describe('keeping the original', () => {
  it('keeps exactly one original on the first save, and none after', async () => {
    const row = await seedPlainV1(v34Document('First save'));
    const repository = await IndexedDbRepository.open();
    const document = (await repository.load(row.id))!;
    await repository.save(edited(document, 'One'), { title: document.metadata.title });
    await repository.save(edited(document, 'Two'), { title: 'One' });
    await repository.save(edited(document, 'Three'), { title: 'Two' });
    const kept = await readOriginals();
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ docId: row.id, row });
    expect(await repository.originalsSummary()).toMatchObject({ count: 1, encrypted: 0 });
  });

  it('keeps nothing for a diagram 2.x wrote', async () => {
    const repository = await IndexedDbRepository.open();
    const document = createDocument('New in 2.0');
    await repository.save(document);
    await repository.save(edited(document, 'Again'));
    expect(await readOriginals()).toEqual([]);
  });

  it('adds the original in the same transaction as the body put, straight from the read', async () => {
    const row = await seedPlainV1(v34Document('Same transaction'));
    const repository = await IndexedDbRepository.open();
    const document = (await repository.load(row.id))!;
    const transactions: { store: string; tx: IDBTransaction }[] = [];
    const put = IDBObjectStore.prototype.put;
    const add = IDBObjectStore.prototype.add;
    const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
      transactions.push({ store: this.name, tx: this.transaction });
      return put.apply(this, args);
    });
    const addSpy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof add>) {
      transactions.push({ store: this.name, tx: this.transaction });
      return add.apply(this, args);
    });
    try {
      // Other work keeps the event loop busy while the save runs: the transaction must not go
      // inactive between the read and the add (fake-indexeddb throws if it does).
      const busy = Promise.all(Array.from({ length: 50 }, () => new Promise((resolve) => setTimeout(resolve, 0))));
      await Promise.all([repository.save(edited(document, 'Edited')), busy]);
    } finally {
      putSpy.mockRestore();
      addSpy.mockRestore();
    }
    const body = transactions.find((entry) => entry.store === 'bodies');
    const original = transactions.find((entry) => entry.store === 'originals');
    expect(original).toBeDefined();
    expect(original!.tx).toBe(body!.tx);
    expect(await readOriginals()).toHaveLength(1);
  });

  it('two tabs saving the same 1.x diagram at once keep exactly one original', async () => {
    const row = await seedPlainV1(v34Document('Two tabs'));
    const tabA = await IndexedDbRepository.open();
    const tabB = await IndexedDbRepository.open();
    const a = (await tabA.load(row.id))!;
    const b = (await tabB.load(row.id))!;
    const results = await Promise.allSettled([
      tabA.save(edited(a, 'From A'), { title: a.metadata.title }),
      tabB.save(edited(b, 'From B'), { title: b.metadata.title }),
    ]);
    // One wins; the other finds the row changed and asks, never writing over it.
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const kept = await readOriginals();
    expect(kept).toHaveLength(1);
    expect(kept[0]!.row).toEqual(row);
    expect(isV1Format(((await readBody(row.id)) as PlainBody).document)).toBe(false);
  });

  it('an abort after the original is queued leaves the body and the original as they were', async () => {
    const row = await seedPlainV1(v34Document('Aborted'));
    const repository = await IndexedDbRepository.open();
    const document = (await repository.load(row.id))!;
    const add = IDBObjectStore.prototype.add;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof add>) {
      const request = add.apply(this, args);
      // The page going away, or the browser giving up, just after the original was queued.
      this.transaction.abort();
      return request;
    });
    try {
      await expect(repository.save(edited(document, 'Lost'))).rejects.toBeInstanceOf(OriginalNotKeptError);
    } finally {
      spy.mockRestore();
    }
    expect(await readBody(row.id)).toEqual(row);
    expect(await readOriginals()).toEqual([]);
    // Nothing went half-way: the next save keeps it and writes.
    await repository.save(edited(document, 'Kept'));
    expect(await readOriginals()).toHaveLength(1);
  });

  it('a full disk while keeping the original saves nothing, says so, and keeps the edit for a retry', async () => {
    const row = await seedPlainV1(v34Document('Quota'));
    const repository = await IndexedDbRepository.open();
    const document = (await repository.load(row.id))!;
    const add = IDBObjectStore.prototype.add;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof add>) {
      if (this.name === 'originals') throw new DOMException('Disk full', 'QuotaExceededError');
      return add.apply(this, args);
    });
    const states: { status: string; failure?: string; message?: string }[] = [];
    const autosave = new Autosave({ repository, onStateChange: (state) => states.push(state), debounceMs: 0 });
    autosave.track(document);
    try {
      autosave.schedule(edited(document, 'Waiting for room'));
      expect(await autosave.flush()).toBe(false);
    } finally {
      spy.mockRestore();
    }
    expect(states.at(-1)).toMatchObject({ status: 'error', failure: 'original' });
    expect(states.at(-1)!.message).toBe(saveFailureMessage('original'));
    expect(await readBody(row.id)).toEqual(row);
    expect(await readOriginals()).toEqual([]);
    // The edit is still owed, and so is what a reload stash would carry.
    expect(autosave.unsavedForStash().map((entry) => entry.document.metadata.title)).toEqual(['Waiting for room']);
    expect(await autosave.flush()).toBe(true);
    expect(((await readBody(row.id)) as PlainBody).document).toMatchObject({ metadata: { title: 'Waiting for room' } });
    expect(await readOriginals()).toHaveLength(1);
    autosave.dispose();
  });

  it('names a failure to keep the original as its own kind', () => {
    expect(saveFailureOf(new OriginalNotKeptError(new DOMException('x', 'QuotaExceededError')))).toBe('original');
  });

  it('a page killed mid-transaction leaves the body and its original consistent', async () => {
    const row = await seedPlainV1(v34Document('Killed'));
    const repository = await IndexedDbRepository.open();
    const document = (await repository.load(row.id))!;
    const put = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
      const request = put.apply(this, args);
      // The connection dropped with the body put queued and the original not yet added.
      if (this.name === 'bodies') this.transaction.abort();
      return request;
    });
    try {
      await expect(repository.save(edited(document, 'Never landed'))).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
    expect(await readBody(row.id)).toEqual(row);
    expect(await readOriginals()).toEqual([]);
  });

  it('an encrypted 1.x row leaves exactly one ciphertext original, and no new plaintext is kept', async () => {
    const document = addNodes(createDocument('Encrypted secret title'), [createNode({ type: 'service', x: 0, y: 0, text: 'Hidden words' })]);
    const v18 = { ...document, version: 18 } as unknown as DraftDocument;
    const encrypted: EncryptedBody = await encryptDocument(v18, await getOrCreateMasterKey());
    await seedV1(encrypted, summaryOf(v18 as unknown as Record<string, unknown>));
    const repository = await IndexedDbRepository.open();
    const loaded = (await repository.load(document.metadata.id))!;
    expect(await readOriginals()).toEqual([]);
    await repository.save(edited(loaded, 'Encrypted secret title, edited'));
    await repository.save(edited(loaded, 'Encrypted secret title, edited twice'));

    const kept = await readOriginals();
    expect(kept).toHaveLength(1);
    const original = kept[0]!.row as EncryptedBody;
    expect(new Uint8Array(original.iv)).toEqual(new Uint8Array(encrypted.iv));
    expect(new Uint8Array(original.ciphertext)).toEqual(new Uint8Array(encrypted.ciphertext));
    const hex = [...encrypted.iv].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    expect(await readOriginalKeys()).toEqual([[document.metadata.id, `iv:${hex}`]]);
    // Plaintext lives only where 1.12+ already writes it: the live body. Not in the originals.
    const everythingButBodies = await rawTx<unknown[]>(['originals', 'transfers', 'projects'], 'readonly', (tx) => tx.objectStore('originals').getAll());
    expect(JSON.stringify(everythingButBodies)).not.toContain('Hidden words');
    expect(await repository.originalsSummary()).toMatchObject({ count: 1, encrypted: 1 });
    expect(defaultOriginalsForm(1)).toBe('protected');
  });

  it('a legacy-key collision with a different row keeps both rows', async () => {
    const document = createDocument('Legacy twice');
    const first = { id: document.metadata.id, document: { ...document, version: undefined, metadata: { ...document.metadata, title: 'First legacy' } } };
    await seedV1(first, summaryOf(document as unknown as Record<string, unknown>));
    const repository = await IndexedDbRepository.open();
    await repository.load(document.metadata.id);
    expect(await readOriginalKeys()).toEqual([[document.metadata.id, 'legacy']]);

    // A build from before 1.0 writes its own legacy row over 2.x's, and 2.x saves again.
    const second = { id: document.metadata.id, document: { ...document, version: undefined, metadata: { ...document.metadata, title: 'Second legacy' } } };
    await putRawBody(second);
    const reloaded = (await repository.load(document.metadata.id))!;
    expect(reloaded.metadata.title).toBe('Second legacy');
    // And the very same first row once more: already kept, so not kept again.
    await putRawBody(first);
    await repository.load(document.metadata.id);

    const keys = await readOriginalKeys();
    expect(keys).toEqual([
      [document.metadata.id, 'legacy'],
      [document.metadata.id, 'legacy', 1],
    ]);
    const rows = (await readOriginals()).map((original) => original.row);
    expect(rows).toEqual([first, second]);
  });

  it('delete keeps the originals, and removing them never touches the key store', async () => {
    const row = await seedPlainV1(v34Document('Deleted later'));
    await getOrCreateMasterKey();
    const repository = await IndexedDbRepository.open();
    const document = (await repository.load(row.id))!;
    await repository.save(edited(document, 'Edited'));
    await repository.remove(row.id);
    expect(await readOriginals()).toHaveLength(1);
    await repository.removeOriginals();
    expect(await readOriginals()).toEqual([]);
    const keys = await new Promise<string[]>((resolve, reject) => {
      const request = indexedDB.open('draft-canvas-keys');
      request.onsuccess = () => {
        const all = request.result.transaction('keys').objectStore('keys').getAllKeys();
        all.onsuccess = () => resolve(all.result as string[]);
      };
      request.onerror = () => reject(request.error);
    });
    expect(keys).toContain('master');
  });
});

/* -------------------------------------------------------------- exports ---- */

describe('downloading the copies from before 2.0', () => {
  async function keepTwo(): Promise<{ repository: IndexedDbRepository; plain: Record<string, unknown>; secret: DraftDocument }> {
    const plain = v34Document('Plain one');
    await seedPlainV1(plain);
    const secret = addNodes(createDocument('Encrypted one'), [createNode({ type: 'service', x: 0, y: 0, text: 'Secret' })]);
    const v18 = { ...secret, version: 18 } as unknown as DraftDocument;
    await seedV1(await encryptDocument(v18, await getOrCreateMasterKey()), summaryOf(v18 as unknown as Record<string, unknown>));
    const repository = await IndexedDbRepository.open();
    for (const summary of await repository.list()) {
      const document = (await repository.load(summary.id))!;
      await repository.save(edited(document, `${document.metadata.title} in 2.0`));
    }
    return { repository, plain, secret: v18 };
  }

  it('a .dcenc file holds exactly one document', async () => {
    const { repository } = await keepTwo();
    const result = await buildOriginalsExport(await repository.readOriginals(), { form: 'protected', passphrase: 'correct horse' });
    expect(result.count).toBe(2);
    const entries = unzipFiles(result.bytes);
    expect(entries.map((entry) => entry.name)).toEqual(['diagram-001.dcenc', 'diagram-002.dcenc']);
    for (const entry of entries) {
      const decrypted = await decryptFromExport(new TextDecoder().decode(entry.data), 'correct horse');
      expect(decrypted.ok).toBe(true);
      if (!decrypted.ok) continue;
      // One document, not a list or a bundle: what `readSecureProjectFile` opens.
      expect(parseDocument(decrypted.document).ok).toBe(true);
      expect(isV1Format(decrypted.document)).toBe(true);
    }
  });

  it('protected names give nothing away, and each file round-trips to the 1.x document', async () => {
    const { repository, plain, secret } = await keepTwo();
    const result = await buildOriginalsExport(await repository.readOriginals(), { form: 'protected', passphrase: 'correct horse' });
    const text = new TextDecoder().decode(result.bytes);
    expect(text).not.toContain('Plain one');
    expect(text).not.toContain('Encrypted one');
    const documents = [];
    for (const entry of unzipFiles(result.bytes)) {
      const decrypted = await decryptFromExport(new TextDecoder().decode(entry.data), 'correct horse');
      if (decrypted.ok) documents.push(decrypted.document);
    }
    expect(documents).toEqual(expect.arrayContaining([plain, JSON.parse(JSON.stringify(secret))]));
    await expect(buildOriginalsExport([], { form: 'protected', passphrase: 'short' })).rejects.toThrow();
  });

  it('the plain backup restores, as 1.x restores it, without overwriting anything', async () => {
    const { repository, plain } = await keepTwo();
    const result = await buildOriginalsExport(await repository.readOriginals(), { form: 'plain' });
    const entries = unzipFiles(result.bytes);
    expect(entries.map((entry) => entry.name).sort()).toEqual(['diagram-001.draftcanvas', 'diagram-002.draftcanvas', 'projects.json']);
    const first = entries.find((entry) => entry.name.endsWith('.draftcanvas'))!;
    // Byte for byte the document 1.x stored, unmigrated: a 1.x build's parser takes it.
    expect(isV1Format(JSON.parse(new TextDecoder().decode(first.data)))).toBe(true);

    const library = new MemoryRepository();
    const restored = await restoreBackup(library, result.bytes);
    expect(restored).toMatchObject({ restored: 2, skipped: [] });
    expect((await library.list()).map((summary) => summary.title).sort()).toEqual(['Encrypted one', (plain.metadata as { title: string }).title]);
  });

  it('leaves out a copy it cannot read, and says how many', async () => {
    const { repository } = await keepTwo();
    const originals = (await repository.readOriginals()).map((original) => (original.encrypted ? { ...original, document: null } : original));
    const result = await buildOriginalsExport(originals, { form: 'plain' });
    expect(result).toMatchObject({ count: 1, unreadable: 1 });
  });
});
