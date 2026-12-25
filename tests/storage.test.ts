import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { cloneDocumentAsNew, createDocument, createEdge, createNode } from '../src/document/factory';
import { addNodes } from '../src/document/operations';
import { IndexedDbRepository } from '../src/storage/IndexedDbRepository';
import { MemoryRepository } from '../src/storage/MemoryRepository';
import { Autosave, flushAllAutosaves } from '../src/storage/autosave';
import { stashForReload, takeReloadStash } from '../src/storage/reloadStash';
import { DocumentConflictError, QuotaExceededError } from '../src/storage/DraftRepository';
import { getOrCreateMasterKey, __resetKeyCacheForTests } from '../src/crypto/keyStore';
import { isEncryptedBody, isLegacyBody, isPlainBody } from '../src/crypto/bodyShapes';
import { encryptDocument } from '../src/crypto/documentCipher';
import type { EncryptedBody, PlainBody } from '../src/crypto/types';
import { CURRENT_VERSION, type DraftDocument } from '../src/document/types';


function documentWith(title: string, nodeCount = 2): DraftDocument {
  const nodes = Array.from({ length: nodeCount }, (_, index) =>
    createNode({ type: 'service', x: index * 200, y: 0, text: `Service ${index}` }),
  );
  return addNodes(createDocument(title), nodes);
}

/** Writes a raw `bodies` row, bypassing `save()`: the way to seed what an older build left behind. */
function writeRawRow<T extends { id: string }>(row: T): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('draft-canvas');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction('bodies', 'readwrite');
      tx.objectStore('bodies').put(row);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
  });
}

/** A `bodies` row exactly as stored, read past the repository. */
function readRawBody(id: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('draft-canvas');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const get = req.result.transaction('bodies', 'readonly').objectStore('bodies').get(id);
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    };
  });
}

/** The versionless plaintext `{ id, document }` shape every `bodies` row had before 1.0. */
function writeLegacyPlaintextRow(document: unknown): Promise<void> {
  return writeRawRow({ id: (document as DraftDocument).metadata.id, document });
}

/** The encrypted row every build from 1.0 to 1.11 wrote, under the key such a build would have made. */
async function writeEncryptedRow(document: DraftDocument): Promise<EncryptedBody> {
  const row = await encryptDocument(document, await getOrCreateMasterKey());
  await writeRawRow(row);
  return row;
}

/** Empties the key store, as a profile that lost its key — the one loss plaintext rows cannot suffer.
 *  (The store rather than the database: the app holds a connection open, and deleting the database
 *  would wait on it forever.) */
function loseKey(): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('draft-canvas-keys');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction('keys', 'readwrite');
      tx.objectStore('keys').delete('master');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
  });
}

/** Reads a raw `bodies` row back, bypassing `load()`'s own decrypt/migrate. */
function readRawRow(id: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('draft-canvas');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction('bodies', 'readonly');
      const getReq = tx.objectStore('bodies').get(id);
      getReq.onsuccess = () => resolve(getReq.result);
      getReq.onerror = () => reject(getReq.error);
    };
  });
}

beforeEach(() => {
  // A fresh database per test, so ordering assertions cannot leak between them.
  globalThis.indexedDB = new IDBFactory();
  // The key store caches its db connection and the key itself at module
  // scope — both must be reset alongside `indexedDB` or a later test would
  // silently reuse a key tied to an IDBFactory instance no test can see anymore.
  __resetKeyCacheForTests();
});

describe('local persistence', () => {
  it('a body write that throws synchronously cannot commit a newer summary beside an older body', async () => {
    const repository = await IndexedDbRepository.open();
    const original = documentWith('Confirmed copy');
    await repository.save(original);
    const put = IDBObjectStore.prototype.put;
    const failure = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
      if (this.name === 'bodies') throw new DOMException('Disk full', 'QuotaExceededError');
      return put.apply(this, args);
    });
    try {
      await expect(repository.save({ ...original, metadata: { ...original.metadata, title: 'Unconfirmed copy' } })).rejects.toBeInstanceOf(QuotaExceededError);
    } finally {
      failure.mockRestore();
    }
    const reopened = await IndexedDbRepository.open();
    expect((await reopened.list())[0]!.title).toBe('Confirmed copy');
    expect((await reopened.load(original.metadata.id))!.metadata.title).toBe('Confirmed copy');
  });
  it('saves and restores a document across a fresh connection', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Payment Flow', 3);
    await repository.save(doc);

    // A second open stands in for reloading the page.
    const reopened = await IndexedDbRepository.open();
    const loaded = await reopened.load(doc.metadata.id);

    expect(loaded).not.toBeNull();
    expect(loaded!.metadata.title).toBe('Payment Flow');
    expect(loaded!.nodes).toHaveLength(3);
    expect(loaded!.nodes[0]!.text).toBe('Service 0');
  });

  it('lists documents most recently edited first, without loading their contents', async () => {
    const repository = await IndexedDbRepository.open();
    await repository.save({
      ...documentWith('Older'),
      metadata: { ...documentWith('Older').metadata, updatedAt: 1000 },
    });
    await repository.save({
      ...documentWith('Newer'),
      metadata: { ...documentWith('Newer').metadata, updatedAt: 2000 },
    });

    const list = await repository.list();
    expect(list.map((entry) => entry.title)).toEqual(['Newer', 'Older']);
    expect(list[0]!.nodeCount).toBe(2);
    // The listing is metadata only — no canvas contents come back with it.
    expect(list[0]).not.toHaveProperty('nodes');
  });

  it('a diagram already stored with a date years ahead stops being first once it has been opened', async () => {
    const repository = await IndexedDbRepository.open();
    const future = { ...documentWith('From the future'), metadata: { ...documentWith('From the future').metadata, createdAt: 1e15, updatedAt: 1e15 } };
    await repository.save(future);
    expect((await repository.list())[0]!.updatedAt).toBe(1e15);

    // Opened and nothing edited: the stored dates are put right all the same, because the library
    // sorts by what is stored.
    const before = Date.now();
    const opened = await repository.load(future.metadata.id);
    expect(opened!.metadata.updatedAt).toBeLessThanOrEqual(Date.now());
    const stored = (await repository.list())[0]!;
    expect(stored.updatedAt).toBeGreaterThanOrEqual(before);
    expect(stored.updatedAt).toBeLessThanOrEqual(Date.now());
    expect(stored.createdAt).toBeLessThanOrEqual(Date.now());

    // Anything edited later now sorts above it, today and on every later day.
    const later = { ...documentWith('Edited after'), metadata: { ...documentWith('Edited after').metadata, updatedAt: Date.now() + 1000 } };
    await repository.save(later);
    expect((await repository.list()).map((entry) => entry.title)).toEqual(['Edited after', 'From the future']);
    // And a second open leaves it where it is.
    await repository.load(future.metadata.id);
    expect((await repository.list()).map((entry) => entry.title)).toEqual(['Edited after', 'From the future']);
  });

  it('a diagram whose date was put right keeps that date when it is opened again and only panned', async () => {
    const repository = await IndexedDbRepository.open();
    const future = { ...documentWith('From the future'), metadata: { ...documentWith('From the future').metadata, createdAt: 1e15, updatedAt: 1e15 } };
    await repository.save(future);
    await repository.load(future.metadata.id);
    const repaired = (await repository.list())[0]!;

    // Something else is edited afterwards, so it is the most recent.
    await new Promise((resolve) => setTimeout(resolve, 15));
    const later = { ...documentWith('Edited after'), metadata: { ...documentWith('Edited after').metadata, updatedAt: Date.now() } };
    await repository.save(later);
    await new Promise((resolve) => setTimeout(resolve, 15));

    // Opened again: the dates it was given the first time, not this moment's.
    const reopened = (await repository.load(future.metadata.id))!;
    expect(reopened.metadata.updatedAt).toBe(repaired.updatedAt);
    expect(reopened.metadata.createdAt).toBe(repaired.createdAt);

    // Looked at and panned: a write of the camera alone, which carries the diagram's dates as they are.
    await repository.save({ ...reopened, viewport: { x: 40, y: 20, zoom: 1 } });
    const list = await repository.list();
    expect(list.map((entry) => entry.title)).toEqual(['Edited after', 'From the future']);
    expect(list[1]!.updatedAt).toBe(repaired.updatedAt);
    // And that write put the stored diagram's own dates right, so later opens need no special care.
    expect((await repository.load(future.metadata.id))!.metadata.updatedAt).toBe(repaired.updatedAt);
  });

  it('putting a stored date right writes the summary’s dates and leaves the stored diagram as it was', async () => {
    const repository = await IndexedDbRepository.open();
    // A date years ahead, and something else a load repairs: a connector to a shape that is gone.
    const base = documentWith('From the future');
    const dangling = createEdge({ source: base.nodes[0]!.id, target: 'gone' });
    const future: DraftDocument = { ...base, edges: [dangling], metadata: { ...base.metadata, createdAt: 1e15, updatedAt: 1e15 } };
    await repository.save(future);
    const bodyBefore = JSON.stringify(await readRawBody(future.metadata.id));
    expect(bodyBefore).toContain(dangling.id);
    const summaryBefore = (await repository.list())[0]!;

    const written: string[] = [];
    const put = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
      written.push(this.name);
      return put.apply(this, args);
    });
    const opened = await repository.load(future.metadata.id);
    spy.mockRestore();

    // In memory the connector is repaired away, to be kept on the next edit, as the person is told.
    expect(opened!.edges).toHaveLength(0);
    // In storage only the summary was written, and only its dates changed.
    expect(written).toEqual(['documents']);
    expect(JSON.stringify(await readRawBody(future.metadata.id))).toBe(bodyBefore);
    const summaryAfter = (await repository.list())[0]!;
    expect(summaryAfter.updatedAt).toBeLessThanOrEqual(Date.now());
    expect({ ...summaryAfter, createdAt: 0, updatedAt: 0 }).toEqual({ ...summaryBefore, createdAt: 0, updatedAt: 0 });
  });

  it('opening a diagram with ordinary dates writes nothing', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = { ...documentWith('Ordinary'), metadata: { ...documentWith('Ordinary').metadata, createdAt: 1000, updatedAt: 2000 } };
    await repository.save(doc);
    const put = vi.spyOn(IDBObjectStore.prototype, 'put');
    await repository.load(doc.metadata.id);
    expect(put).not.toHaveBeenCalled();
    put.mockRestore();
  });

  it('deletes a document and its contents together', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Temporary');
    await repository.save(doc);
    await repository.remove(doc.metadata.id);

    expect(await repository.load(doc.metadata.id)).toBeNull();
    expect(await repository.list()).toHaveLength(0);
  });

  it('an open editor never brings back a canvas another tab deleted, unless told to keep it', async () => {
    const tabA = await IndexedDbRepository.open();
    const tabB = await IndexedDbRepository.open();
    const doc = documentWith('Shared');
    await tabA.save(doc);
    const base = { title: 'Shared' };

    await tabB.remove(doc.metadata.id);
    const edited = addNodes(doc, [createNode({ type: 'note', x: 0, y: 400 })]);
    await expect(tabA.save(edited, base)).rejects.toMatchObject({ kind: 'deleted' });
    expect(await tabB.list()).toHaveLength(0);

    await tabA.save(edited, base, { overwrite: true });
    expect((await tabB.load(doc.metadata.id))!.nodes).toHaveLength(3);
  });

  it("an open editor's save refuses to replace content another tab saved since, but a rename there isn't a conflict", async () => {
    const tabA = await IndexedDbRepository.open();
    const tabB = await IndexedDbRepository.open();
    const doc = documentWith('Shared');
    await tabA.save(doc);
    const base = { title: 'Shared' };

    await tabB.rename(doc.metadata.id, 'Renamed in B');
    const editedA = addNodes(doc, [createNode({ type: 'note', x: 0, y: 400 })]);
    expect(await tabA.save(editedA, base)).toEqual({ title: 'Renamed in B' });

    const inB = (await tabB.load(doc.metadata.id))!;
    await tabB.save(addNodes(inB, [createNode({ type: 'note', x: 400, y: 400 })]), { title: 'Renamed in B' });
    const error = await tabA.save(editedA, { title: 'Renamed in B' }).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(DocumentConflictError);
    expect((error as DocumentConflictError).kind).toBe('changed');
    expect((await tabB.load(doc.metadata.id))!.nodes).toHaveLength(4);
  });

  it('names the stamp a write in flight will leave, from the moment it starts until it settles', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Stamped');
    await repository.save(doc);
    const before = repository.knownContentStamp(doc.metadata.id);
    expect(repository.writingContentStamp(doc.metadata.id)).toBeUndefined();

    const saving = repository.save({ ...doc, metadata: { ...doc.metadata, title: 'Edited' } }, { title: 'Stamped' });
    // Synchronously: a page leaving straight after starting the write stashes it.
    const writing = repository.writingContentStamp(doc.metadata.id);
    expect(writing).toBeDefined();
    expect(writing).not.toBe(before);
    await saving;
    expect(repository.knownContentStamp(doc.metadata.id)).toBe(writing);
    expect(repository.writingContentStamp(doc.metadata.id)).toBeUndefined();
  });

  describe('a camera move is not a content change', () => {
    const withCamera = (doc: DraftDocument, x: number): DraftDocument => ({ ...doc, viewport: { x, y: 0, zoom: 1 } });

    it("does not make another tab's next real edit conflict", async () => {
      const tabA = await IndexedDbRepository.open();
      const tabB = await IndexedDbRepository.open();
      const doc = documentWith('Shared');
      await tabA.save(doc);
      const base = { title: 'Shared' };
      // Tab B opens it: from here it knows which content it is looking at.
      const inB = (await tabB.load(doc.metadata.id))!;

      // Tab A only looks around — over and over, as panning does.
      await tabA.save(withCamera(doc, -300), base, { cameraOnly: true });
      await tabA.save(withCamera(doc, -640), base, { cameraOnly: true });

      // Tab B's real edit is not told the canvas changed underneath it.
      const editedB = addNodes(inB, [createNode({ type: 'note', x: 0, y: 400 })]);
      await expect(tabB.save(editedB, base)).resolves.toBeUndefined();
      expect((await tabA.load(doc.metadata.id))!.nodes).toHaveLength(3);
    });

    it('is remembered, so the canvas reopens where it was left', async () => {
      const repository = await IndexedDbRepository.open();
      const doc = documentWith('Camera');
      await repository.save(doc);

      await repository.save(withCamera(doc, -480), { title: 'Camera' }, { cameraOnly: true });

      expect((await repository.load(doc.metadata.id))!.viewport.x).toBe(-480);
    });

    it('keeps the edit date of a rename made in another tab', async () => {
      const tabA = await IndexedDbRepository.open();
      const tabB = await IndexedDbRepository.open();
      const original = documentWith('Shared');
      const doc = { ...original, metadata: { ...original.metadata, createdAt: 100, updatedAt: 100 } };
      const id = doc.metadata.id;
      await tabA.save(doc);
      await tabB.rename(id, 'Renamed');
      const [renamed] = await tabB.list();
      expect(renamed!.updatedAt).toBeGreaterThan(doc.metadata.updatedAt);

      await tabA.save(withCamera(doc, -480), { title: 'Shared' }, { cameraOnly: true });

      expect(await tabB.list()).toEqual([renamed]);
      const reopened = await tabB.load(id);
      expect(reopened?.metadata.updatedAt).toBe(renamed!.updatedAt);
      expect(reopened?.viewport.x).toBe(-480);
    });

    it("never replaces content another tab saved since, and doesn't ask anyone to resolve it", async () => {
      const tabA = await IndexedDbRepository.open();
      const tabB = await IndexedDbRepository.open();
      const doc = documentWith('Shared');
      await tabA.save(doc);
      const base = { title: 'Shared' };
      const inB = (await tabB.load(doc.metadata.id))!;
      await tabA.load(doc.metadata.id);

      // B saves real content. A, still looking at the old copy, then pans.
      await tabB.save(addNodes(inB, [createNode({ type: 'note', x: 0, y: 400 })]), base);
      await expect(tabA.save(withCamera(doc, -900), base, { cameraOnly: true })).resolves.toBeUndefined();

      // B's content stands, and A's camera did not overwrite it.
      const stored = (await tabB.load(doc.metadata.id))!;
      expect(stored.nodes).toHaveLength(3);
      expect(stored.viewport.x).not.toBe(-900);
    });

    it('is dropped rather than bringing back a canvas another tab deleted', async () => {
      const tabA = await IndexedDbRepository.open();
      const tabB = await IndexedDbRepository.open();
      const doc = documentWith('Shared');
      await tabA.save(doc);
      await tabB.remove(doc.metadata.id);

      await expect(tabA.save(withCamera(doc, -50), { title: 'Shared' }, { cameraOnly: true })).resolves.toBeUndefined();
      expect(await tabB.list()).toHaveLength(0);
    });
  });

  it('has() reports a stored id even when its body cannot be read', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Present');
    await writeLegacyPlaintextRow({ not: 'a document', metadata: doc.metadata });
    expect(await repository.load(doc.metadata.id)).toBeNull();
    expect(await repository.has(doc.metadata.id)).toBe(true);
    expect(await repository.has('missing')).toBe(false);
  });

  it('an open editor\'s save keeps a rename and move made in another tab, but still writes its own rename', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Before');
    await repository.save(doc);
    const base = { title: 'Before' };

    await repository.rename(doc.metadata.id, 'Renamed elsewhere');
    await repository.moveDocumentToProject(doc.metadata.id, 'p1');
    const edited = addNodes(doc, [createNode({ type: 'service', x: 900, y: 0 })]);
    const adopted = await repository.save(edited, base);

    expect(adopted).toEqual({ title: 'Renamed elsewhere', projectId: 'p1' });
    const loaded = (await repository.load(doc.metadata.id))!;
    expect(loaded.metadata.title).toBe('Renamed elsewhere');
    expect(loaded.metadata.projectId).toBe('p1');
    expect(loaded.nodes).toHaveLength(3);
    expect((await repository.list())[0]).toMatchObject({ title: 'Renamed elsewhere', projectId: 'p1' });

    // A rename made in this editor is its own change, and wins.
    const renamedHere = { ...edited, metadata: { ...edited.metadata, title: 'Mine', projectId: 'p1' } };
    expect(await repository.save(renamedHere, adopted!)).toBeUndefined();
    expect((await repository.load(doc.metadata.id))!.metadata.title).toBe('Mine');
  });

  it('a rename of a body that exists but cannot be read fails instead of reporting success', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Unreadable');
    await writeRawRow({ id: doc.metadata.id, storageVersion: 2, stamp: 'b_x', document: { not: 'a document' } });
    await expect(repository.rename(doc.metadata.id, 'After')).rejects.toThrow();
  });

  it('renames without disturbing the canvas', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Before', 4);
    await repository.save(doc);
    await repository.rename(doc.metadata.id, 'After');

    const loaded = await repository.load(doc.metadata.id);
    expect(loaded!.metadata.title).toBe('After');
    expect(loaded!.nodes).toHaveLength(4);
  });

  /** Runs `during` once, right after `rename()` has read the body and before it writes. */
  function raceAfterRead(repository: IndexedDbRepository, during: (loaded: DraftDocument) => Promise<void>) {
    type Readable = { readBody(id: string): Promise<{ document: DraftDocument } | null> };
    const target = repository as unknown as Readable;
    const realRead = target.readBody.bind(repository);
    let raced = false;
    vi.spyOn(target, 'readBody').mockImplementation(async (id) => {
      const read = await realRead(id);
      if (!raced && read) {
        raced = true;
        await during(read.document);
      }
      return read;
    });
  }

  it('a rename never overwrites edits another tab saved while it was decrypting', async () => {
    const repository = await IndexedDbRepository.open();
    const otherTab = await IndexedDbRepository.open();
    const doc = documentWith('Before', 2);
    await repository.save(doc);

    raceAfterRead(repository, async (loaded) => {
      const edited = addNodes(loaded, [createNode({ type: 'service', x: 999, y: 0 })]);
      await otherTab.save({ ...edited, metadata: { ...edited.metadata, updatedAt: Date.now() + 1 } });
    });

    await repository.rename(doc.metadata.id, 'After');
    vi.restoreAllMocks();

    const loaded = await otherTab.load(doc.metadata.id);
    expect(loaded!.metadata.title).toBe('After');
    expect(loaded!.nodes).toHaveLength(3);
  });

  it('a rename never overwrites a viewport-only save that kept the same updatedAt', async () => {
    const repository = await IndexedDbRepository.open();
    const otherTab = await IndexedDbRepository.open();
    const doc = documentWith('Before', 2);
    await repository.save(doc);

    raceAfterRead(repository, async (loaded) => {
      await otherTab.save({ ...loaded, viewport: { x: 321, y: 123, zoom: 1.5 } });
    });

    await repository.rename(doc.metadata.id, 'After');
    vi.restoreAllMocks();

    const loaded = await otherTab.load(doc.metadata.id);
    expect(loaded!.metadata.title).toBe('After');
    expect(loaded!.viewport).toEqual({ x: 321, y: 123, zoom: 1.5 });
  });

  it('closes its connection and tells listeners when a newer version needs the database', async () => {
    const { onStorageSuperseded } = await import('../src/storage/IndexedDbRepository');
    await IndexedDbRepository.open();
    const listener = vi.fn();
    const stop = onStorageSuperseded(listener);

    const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('draft-canvas', 99);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    stop();
    upgraded.close();
    expect(listener).toHaveBeenCalledExactlyOnceWith('upgraded');
  });

  it('duplicates into an independent document', async () => {
    const repository = await IndexedDbRepository.open();
    const original = documentWith('Original', 2);
    await repository.save(original);
    await repository.save(cloneDocumentAsNew(original, 'Original copy'));

    const list = await repository.list();
    expect(list).toHaveLength(2);
    expect(new Set(list.map((entry) => entry.id)).size).toBe(2);
  });

  it('repairs a corrupted record rather than failing to open it', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Damaged');
    await repository.save({
      ...doc,
      edges: [{ id: 'e', source: 'ghost', target: 'phantom' }] as never,
    });

    const loaded = await repository.load(doc.metadata.id);
    expect(loaded).not.toBeNull();
    expect(loaded!.edges).toHaveLength(0);
    expect(loaded!.nodes).toHaveLength(2);
  });

  it('migrates a record left in an older format by a previous build of the app', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('From an older build', 2);
    const [a, b] = doc.nodes;
    // Simulates a record actually written by pre-anchor, pre-encryption
    // code: plaintext, version 2, no sourceAnchor/targetAnchor at all.
    await writeLegacyPlaintextRow({
      ...doc,
      version: 2,
      edges: [{ id: 'e1', source: a!.id, target: b!.id, directed: true, routing: 'smoothstep' }],
    });

    const loaded = await repository.load(doc.metadata.id);
    expect(loaded).not.toBeNull();
    expect(loaded!.version).toBe(CURRENT_VERSION);
    expect(loaded!.edges[0]!.sourceAnchor).toBeDefined();
    expect(loaded!.edges[0]!.targetAnchor).toBeDefined();
  });

  it('persists a migrated record in the plain shape, with a stamp, so the migration is not redone every load', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Migrate once', 2);
    const [a, b] = doc.nodes;
    await writeLegacyPlaintextRow({
      ...doc,
      version: 2,
      edges: [{ id: 'e1', source: a!.id, target: b!.id, directed: true, routing: 'smoothstep' }],
    });

    await repository.load(doc.metadata.id);

    // A second `load()` call would recompute the same migration in memory
    // either way, so it can't distinguish "persisted" from "re-derived every
    // time" — read the raw stored bytes directly instead to confirm the record on disk was rewritten.
    const raw = await readRawRow(doc.metadata.id);
    expect(isPlainBody(raw)).toBe(true);
    expect(((raw as PlainBody).document as { version: number }).version).toBe(CURRENT_VERSION);
    expect(isEncryptedBody(raw)).toBe(false);
  });

  it('load() resolves null rather than rejecting when the raw record cannot be read', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Unreadable row', 2);
    await repository.save(doc);

    // `load()` reads `documents` and `bodies` from one transaction (see IndexedDbRepository.ts) so
    // a stale content-stamp can't be paired with a fresher body; simulating the failure there,
    // rather than on the old single-store `db.get`, matches how the read actually happens now.
    const dbField = (repository as unknown as { db: { transaction: (...args: unknown[]) => unknown } }).db;
    vi.spyOn(dbField, 'transaction').mockImplementationOnce(() => {
      throw new Error('simulated IndexedDB read failure');
    });

    await expect(repository.load(doc.metadata.id)).resolves.toBeNull();
  });

  it("load()'s summary and body reads happen in one transaction, so a cross-tab save can't land between them and pair a fresh body with a stale stamp", async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Atomic read');
    await repository.save(doc);

    const dbField = (repository as unknown as { db: { transaction: (...args: unknown[]) => unknown } }).db;
    const transactionSpy = vi.spyOn(dbField, 'transaction');

    await repository.load(doc.metadata.id);

    const summaryAndBodyReads = transactionSpy.mock.calls.filter(
      ([stores]) => Array.isArray(stores) && stores.includes('documents') && stores.includes('bodies'),
    );
    // Two separate `db.get()` calls (one per store) would let another tab's `save()` — which
    // writes both stores together — land in between and leave this tab's `stamps` entry
    // describing an older body than the one it actually just loaded, causing this tab's own next
    // save to report a spurious `'changed'` conflict against content that isn't actually behind.
    expect(summaryAndBodyReads).toHaveLength(1);
  });

  it('a migration resave that finds the row already replaced leaves the newer row alone', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Raced migration', 2);
    const [a, b] = doc.nodes;
    await writeLegacyPlaintextRow({
      ...doc,
      version: 2,
      edges: [{ id: 'e1', source: a!.id, target: b!.id, directed: true, routing: 'smoothstep' }],
    });
    // Another tab saves real edits between this tab's read and its write-back.
    const dbField = (repository as unknown as { db: { transaction: (...args: unknown[]) => unknown } }).db;
    const original = dbField.transaction.bind(dbField);
    let injected = false;
    vi.spyOn(dbField, 'transaction').mockImplementation((...args: unknown[]) => {
      const stores = args[0];
      if (!injected && Array.isArray(stores) && stores.includes('bodies') && args[1] === 'readwrite') {
        injected = true;
        void writeRawRow({ id: doc.metadata.id, storageVersion: 2, stamp: 'b_elsewhere', document: { ...doc, metadata: { ...doc.metadata, title: 'Newer' } } });
      }
      return original(...(args as Parameters<typeof original>));
    });

    const loaded = await repository.load(doc.metadata.id);
    expect(loaded).not.toBeNull();
    const raw = (await readRawRow(doc.metadata.id)) as PlainBody;
    expect(raw.stamp).toBe('b_elsewhere');
    expect((raw.document as DraftDocument).metadata.title).toBe('Newer');
  });

  it('returns null for a record too broken to recognise', async () => {
    const repository = await IndexedDbRepository.open();
    await repository.save(documentWith('Fine'));
    const list = await repository.list();
    expect(await repository.load(`${list[0]!.id}-does-not-exist`)).toBeNull();
  });

  it('falls back to memory without losing the in-flight document', async () => {
    const repository = new MemoryRepository();
    const doc = documentWith('Ephemeral');
    await repository.save(doc);
    expect((await repository.load(doc.metadata.id))!.metadata.title).toBe('Ephemeral');
    expect(repository.durable).toBe(false);
  });
});

/** Background images are gone. The store they were kept in stays, for a build from before that. */
it('empties the retired background image store on open, and leaves every diagram as it was', async () => {
  const repository = await IndexedDbRepository.open();
  const doc = documentWith('Had a backdrop', 2);
  await repository.save(doc);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('draft-canvas');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('backgroundImages', 'readwrite');
    tx.objectStore('backgroundImages').put({ id: doc.metadata.id, blob: new Blob(['x']), mimeType: 'image/png', width: 1, height: 1 });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  const reopened = await IndexedDbRepository.open();
  const left = await new Promise<unknown[]>((resolve, reject) => {
    const request = db.transaction('backgroundImages').objectStore('backgroundImages').getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  expect(left).toEqual([]);
  expect((await reopened.load(doc.metadata.id))!.nodes).toHaveLength(2);
});

/** Projects — a flat, optional grouping of canvases. See `document/types.ts`'s `Project`. */
describe.each([
  ['IndexedDbRepository', () => IndexedDbRepository.open()],
  ['MemoryRepository', () => Promise.resolve(new MemoryRepository())],
])('projects (%s)', (_name, open) => {
  it('creates, lists, and renames a project', async () => {
    const repository = await open();
    await repository.saveProject({ id: 'p1', name: 'Payments Platform', createdAt: 1, updatedAt: 1 });

    expect(await repository.listProjects()).toEqual([
      { id: 'p1', name: 'Payments Platform', createdAt: 1, updatedAt: 1 },
    ]);

    await repository.saveProject({ id: 'p1', name: 'Payments', createdAt: 1, updatedAt: 2 });
    expect(await repository.listProjects()).toEqual([{ id: 'p1', name: 'Payments', createdAt: 1, updatedAt: 2 }]);
  });

  it('moves a canvas into a project and back to Unorganized', async () => {
    const repository = await open();
    const doc = documentWith('Checkout');
    await repository.save(doc);
    await repository.saveProject({ id: 'p1', name: 'Payments Platform', createdAt: 1, updatedAt: 1 });

    await repository.moveDocumentToProject(doc.metadata.id, 'p1');
    let list = await repository.list();
    expect(list[0]!.projectId).toBe('p1');

    await repository.moveDocumentToProject(doc.metadata.id, undefined);
    list = await repository.list();
    expect(list[0]!.projectId).toBeUndefined();
  });

  it('deleting a project reassigns its canvases to Unorganized rather than deleting them', async () => {
    const repository = await open();
    const a = documentWith('Checkout');
    const b = documentWith('Refunds');
    await repository.save(a);
    await repository.save(b);
    await repository.saveProject({ id: 'p1', name: 'Payments Platform', createdAt: 1, updatedAt: 1 });
    await repository.moveDocumentToProject(a.metadata.id, 'p1');
    await repository.moveDocumentToProject(b.metadata.id, 'p1');

    await repository.deleteProject('p1');

    const list = await repository.list();
    expect(list).toHaveLength(2);
    expect(list.every((entry) => entry.projectId === undefined)).toBe(true);
    expect(await repository.listProjects()).toHaveLength(0);
  });

  it('duplicating a canvas keeps it in the same project', async () => {
    const repository = await open();
    const original = documentWith('Original');
    await repository.save(original);
    await repository.saveProject({ id: 'p1', name: 'Payments Platform', createdAt: 1, updatedAt: 1 });
    await repository.moveDocumentToProject(original.metadata.id, 'p1');

    const loaded = await repository.load(original.metadata.id);
    await repository.save(cloneDocumentAsNew(loaded!, 'Original copy'));

    const list = await repository.list();
    expect(list.every((entry) => entry.projectId === 'p1')).toBe(true);
  });
});

class RecordingRepository extends MemoryRepository {
  readonly saved: DraftDocument[] = [];

  async save(doc: DraftDocument): Promise<void> {
    this.saved.push(doc);
  }
}

class FullRepository extends MemoryRepository {
  async save(): Promise<void> {
    throw new QuotaExceededError();
  }
}

describe('autosave', () => {
  it('coalesces a burst of edits into a single write', async () => {
    vi.useFakeTimers();
    const repository = new RecordingRepository();
    const saved = repository.saved;

    const states: string[] = [];
    const autosave = new Autosave({
      repository,
      onStateChange: (state) => states.push(state.status),
      debounceMs: 100,
      maxWaitMs: 500,
    });

    // One document throughout: versions of different documents are each written.
    const { metadata } = documentWith('x');
    for (let i = 0; i < 20; i += 1) {
      autosave.schedule({ ...documentWith(`Edit ${i}`), metadata });
      await vi.advanceTimersByTimeAsync(10);
    }
    await vi.advanceTimersByTimeAsync(600);

    // Twenty edits, far fewer writes — and never one per keystroke.
    expect(saved.length).toBeGreaterThan(0);
    expect(saved.length).toBeLessThan(5);
    expect(states).toContain('dirty');
    expect(states).toContain('saved');

    autosave.dispose();
    vi.useRealTimers();
  });

  it('settles back to idle when the queued edit is undone to the stored copy before it writes', async () => {
    vi.useFakeTimers();
    const repository = new RecordingRepository();
    const states: string[] = [];
    const autosave = new Autosave({
      repository,
      onStateChange: (state) => states.push(state.status),
      debounceMs: 100,
      maxWaitMs: 500,
    });
    const doc = documentWith('Stored');
    autosave.track(doc);

    autosave.schedule(addNodes(doc, [createNode({ type: 'note', x: 0, y: 0 })]));
    autosave.schedule(doc);
    await vi.advanceTimersByTimeAsync(600);

    expect(states).toEqual(['dirty', 'idle']);
    expect(repository.saved).toHaveLength(0);

    autosave.dispose();
    vi.useRealTimers();
  });

  /** A repository whose next save waits until the test releases it — a write "in flight". */
  class GatedRepository extends MemoryRepository {
    release: (() => void) | null = null;
    failNext = false;
    readonly calls: Array<{ title: string; options: unknown }> = [];

    async save(document: DraftDocument, base?: Parameters<MemoryRepository['save']>[1], options?: Parameters<MemoryRepository['save']>[2]) {
      this.calls.push({ title: document.metadata.title, options });
      if (this.release === null) {
        await new Promise<void>((resolve) => (this.release = resolve));
        if (this.failNext) {
          this.failNext = false;
          throw new Error('transient');
        }
      }
      return super.save(document, base, options);
    }
  }

  it('hands a closing page what it still owes the store, and the stash gives it back once', async () => {
    const repository = new GatedRepository();
    const stored = documentWith('Original');
    await MemoryRepository.prototype.save.call(repository, stored);
    const autosave = new Autosave({ repository, onStateChange: () => {}, debounceMs: 0, maxWaitMs: 0 });
    autosave.track(stored);
    expect(autosave.unsavedForStash()).toEqual([]);

    // A camera move alone is not worth carrying across a refresh.
    autosave.schedule({ ...stored, viewport: { x: 5, y: 5, zoom: 1 } }, { cameraOnly: true });
    expect(autosave.unsavedForStash()).toEqual([]);
    const edited = { ...stored, metadata: { ...stored.metadata, title: 'Edited' } };
    autosave.schedule(edited);
    expect(autosave.unsavedForStash()).toEqual([{ document: edited, conflict: false }]);
    // Mid-write it is the write in flight — the one an unload is about to abort.
    await vi.waitFor(() => expect(repository.release).not.toBeNull());
    expect(autosave.unsavedForStash()).toEqual([{ document: edited, conflict: false }]);
    repository.release!();
    await vi.waitFor(async () => expect(await autosave.flush()).toBe(true));
    expect(autosave.unsavedForStash()).toEqual([]);

    stashForReload(edited);
    expect(takeReloadStash(stored.metadata.id)?.document.metadata.title).toBe('Edited');
    expect(takeReloadStash(stored.metadata.id)).toBeNull();
    stashForReload(edited);
    expect(takeReloadStash('d_someoneelse')).toBeNull();
    autosave.dispose();
  });

  it('stashes nothing for a camera-only write in flight, and says "saved" only once nothing is queued', async () => {
    const repository = new GatedRepository();
    const stored = documentWith('Original');
    await MemoryRepository.prototype.save.call(repository, stored);
    const states: string[] = [];
    const autosave = new Autosave({ repository, onStateChange: (state) => states.push(state.status), debounceMs: 0, maxWaitMs: 0 });
    autosave.track(stored);

    autosave.schedule({ ...stored, viewport: { x: 5, y: 5, zoom: 1 } }, { cameraOnly: true });
    await vi.waitFor(() => expect(repository.release).not.toBeNull());
    // Stashed, a pan would be rewritten as a content save on reopen — a conflict nobody caused.
    expect(autosave.unsavedForStash()).toEqual([]);
    const edited = { ...stored, metadata: { ...stored.metadata, title: 'Edited' } };
    autosave.schedule(edited);
    expect(autosave.unsavedForStash()).toEqual([{ document: edited, conflict: false }]);
    states.length = 0;
    repository.release!();

    await vi.waitFor(async () => expect(await autosave.flush()).toBe(true));
    // The pan landing with "Edited" still queued is not "saved"; "Edited" landing is.
    expect(states.filter((status) => status === 'saved')).toHaveLength(1);
    expect(states.at(-1)).toBe('saved');
    expect(states.indexOf('dirty')).toBeLessThan(states.indexOf('saved'));
    autosave.dispose();
  });

  it('writes an undo made while the edit it undoes is still being written', async () => {
    const repository = new GatedRepository();
    const stored = documentWith('Original');
    await MemoryRepository.prototype.save.call(repository, stored);
    const autosave = new Autosave({ repository, onStateChange: () => {}, debounceMs: 0, maxWaitMs: 0 });
    autosave.track(stored);

    autosave.schedule({ ...stored, metadata: { ...stored.metadata, title: 'Edited' } });
    await vi.waitFor(() => expect(repository.release).not.toBeNull());
    // ⌘Z hands back the very object tracked from disk while "Edited" is mid-write.
    autosave.schedule(stored);
    repository.release!();

    await vi.waitFor(async () => expect(await autosave.flush()).toBe(true));
    expect((await repository.load(stored.metadata.id))!.metadata.title).toBe('Original');
    expect(autosave.hasPendingWork).toBe(false);
    autosave.dispose();
  });

  it('keeps a content edit a content write when its write failed with a pan queued behind it', async () => {
    const repository = new GatedRepository();
    repository.failNext = true;
    const stored = documentWith('Original');
    await MemoryRepository.prototype.save.call(repository, stored);
    const autosave = new Autosave({ repository, onStateChange: () => {}, debounceMs: 0, maxWaitMs: 0 });
    autosave.track(stored);

    const edited = { ...stored, metadata: { ...stored.metadata, title: 'Edited' } };
    autosave.schedule(edited);
    await vi.waitFor(() => expect(repository.release).not.toBeNull());
    autosave.schedule({ ...edited, viewport: { x: 5, y: 5, zoom: 1 } }, { cameraOnly: true });
    repository.release!();

    await vi.waitFor(() => expect(repository.calls).toHaveLength(1));
    expect(await autosave.flush()).toBe(true);
    expect(repository.calls.at(-1)!.options).not.toEqual({ cameraOnly: true });
    expect((await repository.load(stored.metadata.id))!.metadata.title).toBe('Edited');
    autosave.dispose();
  });

  it('lets the canvas close once a failed edit is undone back to what is stored', async () => {
    const repository = new GatedRepository();
    repository.failNext = true;
    const stored = documentWith('Original');
    const states: string[] = [];
    const autosave = new Autosave({ repository, onStateChange: (state) => states.push(state.status), debounceMs: 0, maxWaitMs: 0 });
    autosave.track(stored);

    autosave.schedule({ ...stored, metadata: { ...stored.metadata, title: 'Edited' } });
    await vi.waitFor(() => expect(repository.release).not.toBeNull());
    repository.release!();
    await vi.waitFor(() => expect(states.at(-1)).toBe('error'));

    autosave.schedule(stored);
    expect(states.at(-1)).toBe('idle');
    expect(await autosave.flush()).toBe(true);
    expect(repository.calls).toHaveLength(1);
    autosave.dispose();
  });

  describe('camera-only writes', () => {
    type Options = { cameraOnly?: boolean } | undefined;

    class OptionsRepository extends MemoryRepository {
      readonly options: Options[] = [];

      async save(document: DraftDocument, base?: Parameters<MemoryRepository['save']>[1], options?: Options) {
        this.options.push(options);
        return super.save(document, base);
      }
    }

    const setup = () => {
      const repository = new OptionsRepository();
      const autosave = new Autosave({ repository, onStateChange: () => {} });
      const doc = documentWith('Camera');
      autosave.track(doc);
      return { repository, autosave, doc };
    };
    const moved = (doc: DraftDocument, x: number): DraftDocument => ({ ...doc, viewport: { x, y: 0, zoom: 1 } });

    it('passes a queue of only camera moves on as camera-only', async () => {
      const { repository, autosave, doc } = setup();
      autosave.schedule(moved(doc, -10), { cameraOnly: true });
      autosave.schedule(moved(doc, -20), { cameraOnly: true });
      await autosave.flush();
      expect(repository.options).toEqual([{ cameraOnly: true }]);
    });

    it('is a content write the moment a real edit is anywhere in what was queued', async () => {
      const { repository, autosave, doc } = setup();
      autosave.schedule(moved(doc, -10), { cameraOnly: true });
      autosave.schedule(addNodes(doc, [createNode({ type: 'note', x: 0, y: 400 })]));
      // …and a later camera move cannot turn that edit back into "just looking".
      autosave.schedule(moved(addNodes(doc, [createNode({ type: 'note', x: 0, y: 400 })]), -30), { cameraOnly: true });
      await autosave.flush();
      expect(repository.options).toEqual([undefined]);
    });

    it('starts afresh after each write', async () => {
      const { repository, autosave, doc } = setup();
      autosave.schedule(addNodes(doc, [createNode({ type: 'note', x: 0, y: 400 })]));
      await autosave.flush();
      autosave.schedule(moved(doc, -40), { cameraOnly: true });
      await autosave.flush();
      expect(repository.options).toEqual([undefined, { cameraOnly: true }]);
    });
  });

  it('takes on a rename made in another tab and keeps it across later saves', async () => {
    const repository = new MemoryRepository();
    const doc = documentWith('Before');
    await repository.save(doc);
    const adopted: string[] = [];
    const autosave = new Autosave({
      repository,
      onStateChange: () => {},
      onMetadataAdopted: (_id, metadata) => adopted.push(metadata.title),
    });
    autosave.track(doc);

    await repository.rename(doc.metadata.id, 'Renamed elsewhere');
    autosave.schedule(addNodes(doc, [createNode({ type: 'note', x: 0, y: 400 })]));
    await autosave.flush();
    // The editor store takes the adopted title on (`adoptStoredMetadata`) before the next edit.
    const adoptedDoc = { ...doc, metadata: { ...doc.metadata, title: adopted[0]! } };
    autosave.schedule(addNodes(adoptedDoc, [createNode({ type: 'note', x: 0, y: 800 })]));
    await autosave.flush();

    expect(adopted).toEqual(['Renamed elsewhere']);
    expect((await repository.load(doc.metadata.id))!.metadata.title).toBe('Renamed elsewhere');
    autosave.dispose();
  });

  it('pauses on a conflict — later edits wait — until the user keeps this copy', async () => {
    const repository = new MemoryRepository();
    const doc = documentWith('Doomed');
    await repository.save(doc);
    const conflicts: string[] = [];
    const states: { status: string; conflict?: string }[] = [];
    const autosave = new Autosave({
      repository,
      onStateChange: (state) => states.push({ status: state.status, conflict: state.conflict }),
      onConflict: (_id, kind) => conflicts.push(kind),
    });
    autosave.track(doc);

    await repository.remove(doc.metadata.id);
    autosave.schedule(addNodes(doc, [createNode({ type: 'note', x: 0, y: 400 })]));
    expect(await autosave.flush()).toBe(false);
    expect(conflicts).toEqual(['deleted']);
    expect(states.at(-1)).toEqual({ status: 'error', conflict: 'deleted' });

    const later = addNodes(doc, [createNode({ type: 'note', x: 0, y: 800 }), createNode({ type: 'note', x: 0, y: 1200 })]);
    autosave.schedule(later);
    expect(await autosave.flush()).toBe(false);
    expect(await repository.load(doc.metadata.id)).toBeNull();
    expect(conflicts).toHaveLength(1);

    expect(await autosave.resolveConflict('keep')).toBe(true);
    expect((await repository.load(doc.metadata.id))!.nodes).toHaveLength(4);
    expect(states.at(-1)!.conflict).toBeUndefined();
    autosave.dispose();
  });

  it('waits the same way for one moved to Recently deleted, whose row is still there', async () => {
    const repository = new MemoryRepository();
    const doc = documentWith('Binned');
    await repository.save(doc);
    const conflicts: string[] = [];
    let state: { status: string; conflict?: string } = { status: 'idle' };
    const autosave = new Autosave({ repository, onStateChange: (next) => (state = next), onConflict: (_id, kind) => conflicts.push(kind) });
    autosave.track(doc);
    const id = doc.metadata.id;
    const count = async () => (await repository.load(id))!.nodes.length;
    const wider = (by: number) => addNodes(doc, Array.from({ length: by }, (_, i) => createNode({ type: 'note', x: 0, y: 400 * (i + 1) })));
    const before = await count();

    // Said once, whether or not anything is waiting; nothing is written into it.
    autosave.setDeletedElsewhere(id, true);
    autosave.setDeletedElsewhere(id, true);
    expect(conflicts).toEqual(['deleted']);
    expect(state).toMatchObject({ status: 'error', conflict: 'deleted' });
    autosave.schedule(wider(1));
    expect(await autosave.flush()).toBe(false);
    expect(await autosave.flushToLeave(), 'an edit is owed: asked before it is left').toBe(false);
    expect(await count()).toBe(before);

    // Kept: written, and saving goes on.
    expect(await autosave.resolveConflict('keep')).toBe(true);
    expect(state.conflict).toBeUndefined();
    expect(await count()).toBe(before + 1);

    // Taken out again in the other tab: there is nothing left to ask, and what waited is written.
    autosave.setDeletedElsewhere(id, true);
    autosave.schedule(wider(2));
    autosave.setDeletedElsewhere(id, false);
    expect(await autosave.flush()).toBe(true);
    expect(state.conflict).toBeUndefined();
    expect(await count()).toBe(before + 2);

    // Nothing changed here since: it is left where it is without a question.
    autosave.setDeletedElsewhere(id, true);
    autosave.schedule({ ...wider(2), viewport: { x: 5, y: 5, zoom: 2 } }, { cameraOnly: true });
    expect(await autosave.flushToLeave()).toBe(true);
    // Asked until something else is on screen, which may be waiting to be written itself.
    expect(state.conflict).toBe('deleted');
    const next = documentWith('Next');
    await repository.save(next);
    autosave.track(next);
    autosave.schedule(addNodes(next, [createNode({ type: 'note', x: 0, y: 400 })]));
    autosave.leave('another');
    expect(state.conflict).toBe('deleted');
    autosave.leave(id);
    expect(await autosave.flush()).toBe(true);
    expect(state.conflict).toBeUndefined();
    expect((await repository.load(next.metadata.id))!.nodes).toHaveLength(next.nodes.length + 1);

    // Told of it while a write is under way: the question outlasts the write.
    autosave.schedule(wider(3));
    const writing = autosave.flush();
    autosave.setDeletedElsewhere(id, true);
    await writing;
    expect(state).toMatchObject({ status: 'error', conflict: 'deleted' });

    // Then deleted for good: still asked, once, and kept means stored again.
    autosave.schedule(wider(4));
    await repository.remove(id);
    autosave.setGoneElsewhere(id);
    expect(state).toMatchObject({ status: 'error', conflict: 'deleted' });
    expect(await autosave.resolveConflict('keep')).toBe(true);
    expect(await count()).toBe(before + 4);

    // And one that owes nothing is left as it is, gone or not.
    autosave.setDeletedElsewhere(id, true);
    await repository.remove(id);
    autosave.setGoneElsewhere(id);
    expect(await autosave.flushToLeave()).toBe(true);
    expect(await repository.has(id)).toBe(false);
    autosave.dispose();
  });

  it('asks about one deleted for good that nothing was asked about yet', async () => {
    let known: string | undefined;
    const repository = Object.assign(new MemoryRepository(), { knownContentStamp: () => known });
    const doc = documentWith('Gone');
    const id = doc.metadata.id;
    const conflicts: string[] = [];
    const autosave = new Autosave({ repository, onStateChange: () => {}, onConflict: (_id, kind) => conflicts.push(kind) });
    autosave.track(doc);

    // Never stored by this tab: a new diagram whose first save failed was deleted by nobody.
    autosave.setGoneElsewhere(id);
    expect(conflicts).toEqual([]);
    known = 's1';
    // A save that is owed finds out by itself; looking around owes nothing.
    autosave.schedule(addNodes(doc, [createNode({ type: 'note', x: 0, y: 400 })]));
    autosave.setGoneElsewhere(id);
    const writing = autosave.flush();
    autosave.setGoneElsewhere(id);
    expect(conflicts).toEqual([]);
    expect(await writing).toBe(true);
    await repository.remove(id);
    autosave.schedule({ ...doc, viewport: { x: 5, y: 5, zoom: 2 } }, { cameraOnly: true });
    autosave.setGoneElsewhere(id);
    autosave.setGoneElsewhere(id);
    expect(conflicts).toEqual(['deleted']);
    expect(await autosave.resolveConflict('keep')).toBe(true);
    expect(await repository.has(id)).toBe(true);
    autosave.dispose();
  });

  it('never re-writes the copy it just loaded (reopening after a conflict mints no new stamp)', async () => {
    const repository = new RecordingRepository();
    const states: string[] = [];
    const autosave = new Autosave({ repository, onStateChange: (state) => states.push(state.status) });
    const doc = documentWith('Stored');

    // An edit is queued, then the canvas is reopened in place: the store now holds the stored copy.
    autosave.schedule(addNodes(doc, [createNode({ type: 'note', x: 0, y: 400 })]));
    const reloaded = { ...doc };
    autosave.track(reloaded);
    autosave.schedule(reloaded);
    expect(await autosave.flush()).toBe(true);
    expect(repository.saved).toHaveLength(0);

    // A real edit after that still saves.
    autosave.schedule(addNodes(reloaded, [createNode({ type: 'note', x: 0, y: 800 })]));
    await autosave.flush();
    expect(repository.saved).toHaveLength(1);
    autosave.dispose();
  });

  it('writes the loaded object again once a later save has replaced it on disk', async () => {
    const repository = new RecordingRepository();
    const autosave = new Autosave({ repository, onStateChange: () => {} });
    const loaded = documentWith('Stored');
    autosave.track(loaded);

    // An edit saves; then the edit is taken back by restoring that very object (the way abandoning
    // a just-placed Text node hands back the history entry's `before`). Disk still has the edit.
    autosave.schedule(addNodes(loaded, [createNode({ type: 'text', x: 0, y: 400 })]));
    await autosave.flush();
    autosave.schedule(loaded);
    await autosave.flush();

    expect(repository.saved).toHaveLength(2);
    expect(repository.saved.at(-1)!.nodes).toHaveLength(loaded.nodes.length);
    autosave.dispose();
  });

  it('writes an edit queued for one canvas even when another canvas is scheduled before it lands', async () => {
    vi.useFakeTimers();
    const repository = new RecordingRepository();
    const autosave = new Autosave({ repository, onStateChange: () => {}, debounceMs: 700 });
    const first = documentWith('Still on screen');
    const second = documentWith('Opening');
    // An edit to the canvas on screen while the next one opens, then the new canvas's first pan.
    const edited = { ...first, metadata: { ...first.metadata, title: 'Edited while opening' } };
    autosave.schedule(edited);
    autosave.schedule({ ...second, viewport: { x: 40, y: 0, zoom: 1 } }, { cameraOnly: true });
    expect(autosave.unsavedForStash()).toEqual([{ document: edited, conflict: false }]);
    await vi.advanceTimersByTimeAsync(800);

    expect(repository.saved.map((doc) => doc.metadata.title)).toEqual(['Edited while opening', 'Opening']);
    expect(autosave.hasPendingWork).toBe(false);
    autosave.dispose();
    vi.useRealTimers();
  });

  it('owes a closing page a copy held back by a changed-elsewhere conflict, marked as such', async () => {
    const repository = new RecordingRepository();
    const conflicts: string[] = [];
    const autosave = new Autosave({ repository, onStateChange: () => {}, onConflict: (_id, kind) => conflicts.push(kind) });
    const doc = documentWith('Stashed edits');
    autosave.holdConflict(doc);
    expect(conflicts).toEqual(['changed']);
    expect(await autosave.flush()).toBe(false);
    expect(repository.saved).toHaveLength(0);
    expect(autosave.unsavedForStash()).toEqual([{ document: doc, conflict: true }]);

    // Taking the other copy drops it; keeping it overwrites.
    expect(await autosave.resolveConflict('discard')).toBe(true);
    expect(autosave.unsavedForStash()).toEqual([]);
    autosave.holdConflict(doc);
    expect(await autosave.resolveConflict('keep')).toBe(true);
    expect(repository.saved).toEqual([doc]);
    autosave.dispose();
  });

  it('offers save recovery when keeping a copy fails and restricts overwrite to that copy', async () => {
    const repository = new GatedRepository();
    const first = documentWith('Keep this copy');
    const other = documentWith('Other canvas');
    await MemoryRepository.prototype.save.call(repository, other);
    const states: { status: string; failure?: string; conflict?: string }[] = [];
    const autosave = new Autosave({ repository, onStateChange: (state) => states.push(state) });
    autosave.track(other);
    autosave.holdConflict(first);

    repository.failNext = true;
    const keeping = autosave.resolveConflict('keep');
    repository.release!();
    expect(await keeping).toBe(false);
    expect(states.at(-1)).toMatchObject({ status: 'error', failure: 'other' });
    expect(states.at(-1)?.conflict).toBeUndefined();

    // Leaving without saving that copy must not authorize overwriting a different canvas.
    autosave.discardPending(first.metadata.id);
    await repository.remove(other.metadata.id);
    autosave.schedule(addNodes(other, [createNode({ type: 'note', x: 0, y: 400 })]));
    expect(await autosave.flush()).toBe(false);
    expect(states.at(-1)).toMatchObject({ status: 'error', conflict: 'deleted' });
    expect(await repository.load(other.metadata.id)).toBeNull();
    autosave.dispose();
  });

  it('flushAllAutosaves reports false when a controller could not write', async () => {
    const autosave = new Autosave({ repository: new FullRepository(), onStateChange: () => {}, debounceMs: 0 });
    autosave.schedule(documentWith('Too big'));
    expect(await flushAllAutosaves()).toBe(false);
    autosave.dispose();
    expect(await flushAllAutosaves()).toBe(true);
  });

  it('untrack drops a closed document’s baseline', async () => {
    const repository = new MemoryRepository();
    const doc = documentWith('Before');
    await repository.save(doc);
    const autosave = new Autosave({ repository, onStateChange: () => {} });
    autosave.track(doc);

    autosave.untrack(doc.metadata.id);

    // With no baseline left, a later rename made elsewhere is no longer detected as "changed
    // elsewhere" — the stale in-memory title is written straight over it, same as a document that
    // was never tracked at all.
    await repository.rename(doc.metadata.id, 'Renamed elsewhere');
    autosave.schedule(addNodes(doc, [createNode({ type: 'note', x: 0, y: 400 })]));
    await autosave.flush();

    expect((await repository.load(doc.metadata.id))!.metadata.title).toBe('Before');
    autosave.dispose();
  });

  it('flushes immediately when asked, so a closing tab keeps the work', async () => {
    const repository = new MemoryRepository();
    const autosave = new Autosave({ repository, onStateChange: () => {} });
    const doc = documentWith('Closing');

    autosave.schedule(doc);
    await autosave.flush();

    expect((await repository.load(doc.metadata.id))!.metadata.title).toBe('Closing');
    autosave.dispose();
  });

  it('a flush during an in-flight write waits for it and then writes the newer version', async () => {
    const repository = new MemoryRepository();
    let release: () => void = () => {};
    const realSave = repository.save.bind(repository);
    let calls = 0;
    repository.save = async (doc) => {
      calls += 1;
      if (calls === 1) await new Promise<void>((resolve) => (release = resolve));
      return realSave(doc);
    };
    const autosave = new Autosave({ repository, onStateChange: () => {}, debounceMs: 0 });
    const first = documentWith('First');
    autosave.schedule(first);
    const firstFlush = autosave.flush();
    await Promise.resolve();
    autosave.schedule({ ...first, metadata: { ...first.metadata, title: 'Second' } });
    const secondFlush = autosave.flush();
    release();
    expect(await secondFlush).toBe(true);
    await firstFlush;
    expect((await repository.load(first.metadata.id))!.metadata.title).toBe('Second');
    autosave.dispose();
  });

  it('a single flush writes edits queued while it saves before it allows the canvas to close', async () => {
    const repository = new MemoryRepository();
    let release: () => void = () => {};
    const realSave = repository.save.bind(repository);
    let calls = 0;
    repository.save = async (doc) => {
      calls += 1;
      if (calls === 1) await new Promise<void>((resolve) => (release = resolve));
      return realSave(doc);
    };
    const autosave = new Autosave({ repository, onStateChange: () => {} });
    const first = documentWith('First');
    autosave.schedule(first);
    const flushed = autosave.flush();
    autosave.schedule({ ...first, metadata: { ...first.metadata, title: 'Last edit' } });
    release();

    expect(await flushed).toBe(true);
    autosave.dispose();

    expect((await repository.load(first.metadata.id))!.metadata.title).toBe('Last edit');
    expect(autosave.hasPendingWork).toBe(false);
  });

  it('keeps a version that failed to write so a later flush reports it unsaved', async () => {
    const repository = new FullRepository();
    const autosave = new Autosave({ repository, onStateChange: () => {}, debounceMs: 0 });
    autosave.schedule(documentWith('Too big'));
    expect(await autosave.flush()).toBe(false);
    expect(autosave.hasPendingWork).toBe(true);
    expect(await autosave.flush()).toBe(false);
    autosave.dispose();
  });

  it('reports a storage failure without discarding the document', async () => {
    const repository = new FullRepository();
    const states: { status: string; message?: string }[] = [];
    const autosave = new Autosave({
      repository,
      onStateChange: (state) => states.push(state),
      debounceMs: 0,
    });

    autosave.schedule(documentWith('Too big'));
    await autosave.flush();
    await new Promise((resolve) => setTimeout(resolve, 10));

    const failure = states.find((state) => state.status === 'error');
    expect(failure).toBeDefined();
    expect(failure!.message).toContain('storage space');
    autosave.dispose();
  });
});

/* ------------------------------------------------------- fingerprints ---- */

/** Writes a `documents` row as-is, standing in for a summary an older build
 *  wrote before `shape` existed. */
function putRawSummary(summary: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('draft-canvas');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction('documents', 'readwrite');
      tx.objectStore('documents').put(summary);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
  });
}

/** Writes an unrecognisable `bodies` row — a crashed write, say. */
function putGarbageBody(id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('draft-canvas');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction('bodies', 'readwrite');
      tx.objectStore('bodies').put({ id, nonsense: true });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
  });
}

async function stripShape(repository: IndexedDbRepository, id: string): Promise<void> {
  const row = (await repository.list()).find((entry) => entry.id === id)!;
  const { shape: _shape, ...rest } = row;
  await putRawSummary(rest);
}

describe('body shapes: plain since 1.12, encrypted and legacy still read', () => {
  it('save() writes a plain row with a fresh stamp per write, and makes no key', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Plain', 2);
    await repository.save(doc);
    const first = (await readRawRow(doc.metadata.id)) as PlainBody;
    expect(isPlainBody(first)).toBe(true);
    expect(first.storageVersion).toBe(2);
    expect((first.document as DraftDocument).metadata.title).toBe('Plain');
    await repository.save({ ...doc, metadata: { ...doc.metadata, title: 'Plain again' } });
    const second = (await readRawRow(doc.metadata.id)) as PlainBody;
    expect(second.stamp).not.toBe(first.stamp);
    const { getMasterKey } = await import('../src/crypto/keyStore');
    expect(await getMasterKey()).toBeNull();
  });

  it('an encrypted row from a 1.x build loads, and stays encrypted until it is next saved', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Encrypted', 3);
    const row = await writeEncryptedRow(doc);
    __resetKeyCacheForTests();

    const loaded = await repository.load(doc.metadata.id);
    expect(loaded?.metadata.title).toBe('Encrypted');
    expect(loaded?.nodes).toHaveLength(3);
    // Opening is not a reason to rewrite: the row on disk is byte-for-byte the one that was there.
    const raw = (await readRawRow(doc.metadata.id)) as EncryptedBody;
    expect(isEncryptedBody(raw)).toBe(true);
    expect(Array.from(raw.iv)).toEqual(Array.from(row.iv));
    expect(Array.from(new Uint8Array(raw.ciphertext))).toEqual(Array.from(new Uint8Array(row.ciphertext)));

    await repository.save({ ...loaded!, metadata: { ...loaded!.metadata, title: 'Edited' } });
    expect(isPlainBody(await readRawRow(doc.metadata.id))).toBe(true);
  });

  it('a rename of an encrypted row writes it back plain, with the new title', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Before', 1);
    await writeEncryptedRow(doc);
    await putRawSummary((await import('../src/storage/DraftRepository')).summarize(doc));
    __resetKeyCacheForTests();
    await repository.rename(doc.metadata.id, 'After');
    const raw = (await readRawRow(doc.metadata.id)) as PlainBody;
    expect(isPlainBody(raw)).toBe(true);
    expect((raw.document as DraftDocument).metadata.title).toBe('After');
    expect((await repository.list())[0]!.title).toBe('After');
  });

  it('an encrypted row whose key is gone is unreadable and untouched, and no key is invented', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Lost key', 2);
    const row = await writeEncryptedRow(doc);
    await loseKey();
    __resetKeyCacheForTests();

    expect(await repository.load(doc.metadata.id)).toBeNull();
    expect(await repository.has(doc.metadata.id)).toBe(true);
    const raw = (await readRawRow(doc.metadata.id)) as EncryptedBody;
    expect(Array.from(raw.iv)).toEqual(Array.from(row.iv));
    expect(Array.from(new Uint8Array(raw.ciphertext))).toEqual(Array.from(new Uint8Array(row.ciphertext)));
    const { getMasterKey } = await import('../src/crypto/keyStore');
    expect(await getMasterKey()).toBeNull();
    // A rename refuses rather than reporting a change it could not make.
    await expect(repository.rename(doc.metadata.id, 'Nope')).rejects.toThrow(/could not be read/);
  });

  it('a corrupted encrypted row is unreadable and untouched', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Corrupt', 2);
    const row = await writeEncryptedRow(doc);
    const bytes = new Uint8Array(row.ciphertext.slice(0));
    bytes[0] = (bytes[0] ?? 0) ^ 0xff;
    await writeRawRow({ ...row, ciphertext: bytes.buffer });
    __resetKeyCacheForTests();

    expect(await repository.load(doc.metadata.id)).toBeNull();
    const raw = (await readRawRow(doc.metadata.id)) as EncryptedBody;
    expect(Array.from(new Uint8Array(raw.ciphertext))).toEqual(Array.from(bytes));
  });

  it('a mixed store — legacy, encrypted and plain rows — lists and loads every one', async () => {
    const repository = await IndexedDbRepository.open();
    const legacy = documentWith('Legacy', 1);
    const encrypted = documentWith('Encrypted', 2);
    const plain = documentWith('Plain', 3);
    await writeLegacyPlaintextRow(legacy);
    await writeEncryptedRow(encrypted);
    await repository.save(plain);
    __resetKeyCacheForTests();

    expect((await repository.load(legacy.metadata.id))?.nodes).toHaveLength(1);
    expect((await repository.load(encrypted.metadata.id))?.nodes).toHaveLength(2);
    expect((await repository.load(plain.metadata.id))?.nodes).toHaveLength(3);
    // The legacy row gained a version and a stamp on its way through `load()`; the encrypted one did not move.
    expect(isPlainBody(await readRawRow(legacy.metadata.id))).toBe(true);
    expect(isEncryptedBody(await readRawRow(encrypted.metadata.id))).toBe(true);
  });
});

describe('library fingerprints', () => {
  it('every save writes a shape into the summary, and MemoryRepository derives one too', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Shaped', 2);
    await repository.save(doc);
    const [row] = await repository.list();
    expect(row!.shape?.nodes).toHaveLength(2);
    expect(row!.shape?.nodes[0]![0]).toBe('service');

    const memory = new MemoryRepository();
    await memory.save(doc);
    expect((await memory.list())[0]!.shape?.nodes).toHaveLength(2);
  });

  it('leaves an empty canvas without a shape', async () => {
    const repository = await IndexedDbRepository.open();
    await repository.save(createDocument('Blank'));
    expect((await repository.list())[0]!.shape).toBeUndefined();
  });

  it('backfills rows that lack a shape without touching their order, updatedAt, or bodies', async () => {
    const repository = await IndexedDbRepository.open();
    const older = documentWith('Older', 2);
    const newer = documentWith('Newer', 3);
    await repository.save(older);
    await repository.save({ ...newer, metadata: { ...newer.metadata, updatedAt: newer.metadata.updatedAt + 1000 } });
    const before = await repository.list();
    await stripShape(repository, older.metadata.id);
    await stripShape(repository, newer.metadata.id);
    expect((await repository.list()).every((row) => row.shape === undefined)).toBe(true);
    const bodyBefore = await readRawRow(older.metadata.id);

    expect(await repository.backfillSummaries()).toEqual({ updated: 2, failed: 0, skipped: 0 });

    const after = await repository.list();
    expect(after.map((row) => row.id)).toEqual(before.map((row) => row.id));
    expect(after.map((row) => row.updatedAt)).toEqual(before.map((row) => row.updatedAt));
    expect(after.find((row) => row.id === newer.metadata.id)!.shape?.nodes).toHaveLength(3);
    expect(await readRawRow(older.metadata.id)).toEqual(bodyBefore);

    // Nothing left to do: the second launch is free.
    expect(await repository.backfillSummaries()).toEqual({ updated: 0, failed: 0, skipped: 0 });
  });

  it('fingerprints a legacy plaintext body without rewriting it — only the summary is written', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Legacy', 2);
    await writeLegacyPlaintextRow(doc);
    const { shape: _shape, ...summary } = await (async () => {
      // Build the summary the old build would have written: counts, no shape.
      const { summarize } = await import('../src/storage/DraftRepository');
      return summarize(doc);
    })();
    await putRawSummary(summary);

    expect(await repository.backfillSummaries()).toMatchObject({ updated: 1, failed: 0 });
    expect((await repository.list())[0]!.shape?.nodes).toHaveLength(2);
    expect(isLegacyBody(await readRawRow(doc.metadata.id))).toBe(true);
  });

  it('skips empty canvases, counts unreadable bodies as failed, and keeps going', async () => {
    const repository = await IndexedDbRepository.open();
    const blank = createDocument('Blank');
    const good = documentWith('Good', 2);
    await repository.save(blank);
    await repository.save(good);
    await stripShape(repository, good.metadata.id);
    await putRawSummary({ id: 'ghost', title: 'Ghost', createdAt: 1, updatedAt: 1, nodeCount: 4, edgeCount: 0 });
    await putGarbageBody('ghost');

    expect(await repository.backfillSummaries()).toEqual({ updated: 1, failed: 1, skipped: 0 });
    const rows = await repository.list();
    expect(rows.find((row) => row.id === good.metadata.id)!.shape?.nodes).toHaveLength(2);
    expect(rows.find((row) => row.id === 'ghost')!.shape).toBeUndefined();
    expect(rows.find((row) => row.id === blank.metadata.id)!.shape).toBeUndefined();
  });

  /**
   * A canvas whose content lives one level down is not an empty canvas. Counting only the top
   * level read it as one: the Library said "0 shapes", and the thumbnail sweep, which skips
   * empty canvases, skipped it for good.
   */
  it('counts what is inside a shape as part of the canvas', async () => {
    const { summarize } = await import('../src/storage/DraftRepository');
    const owner = { ...createNode({ type: 'service', x: 0, y: 0 }), inside: {
      nodes: [createNode({ type: 'component', x: 0, y: 0 }), createNode({ type: 'database', x: 80, y: 0 })],
      edges: [],
      flows: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    } };
    const summary = summarize({ ...createDocument('Deep'), nodes: [owner] });
    expect(summary.nodeCount).toBe(3);

    const repository = await IndexedDbRepository.open();
    await repository.save({ ...createDocument('Deep'), metadata: { ...createDocument('Deep').metadata, title: 'Deep' }, nodes: [owner] });
    expect((await repository.list())[0]!.nodeCount).toBe(3);
  });

  it('never clobbers a rename that lands while a body is being read', async () => {
    const repository = await IndexedDbRepository.open();
    const doc = documentWith('Before', 2);
    await repository.save(doc);
    await stripShape(repository, doc.metadata.id);

    // `rename()` goes through `save()`, which writes a fresh, shaped summary —
    // exactly the row the backfill must then leave alone.
    const rename = repository.rename(doc.metadata.id, 'After');
    const backfill = repository.backfillSummaries();
    await Promise.all([rename, backfill]);

    const [row] = await repository.list();
    expect(row!.title).toBe('After');
    expect(row!.shape?.nodes).toHaveLength(2);
  });
});


it('preserves v4 development diagrams without using their obsolete file links', async () => {
  const repo = await IndexedDbRepository.open();
  const doc = createDocument('Linked');
  await repo.save(doc);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('draft-canvas', 5);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('fileAssociations', 'readwrite');
    tx.objectStore('fileAssociations').put({ documentId: doc.metadata.id, handle: { name: 'linked.draftcanvas' }, diskHash: 'disk' });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  const reopened = await IndexedDbRepository.open();
  expect((await reopened.load(doc.metadata.id))?.metadata.title).toBe('Linked');
  const copy = cloneDocumentAsNew(doc, 'Copy');
  await reopened.save(copy);
  expect(JSON.stringify(await reopened.load(doc.metadata.id))).not.toContain('diskHash');
  await reopened.remove(doc.metadata.id);
  const remaining = await new Promise<unknown[]>((resolve, reject) => {
    const request = db.transaction('fileAssociations').objectStore('fileAssociations').getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  expect(remaining).toEqual([]);
  expect(await reopened.has(copy.metadata.id)).toBe(true);
  db.close();
});
