/**
 * The browser library's own storage, in two IndexedDB databases apart from diagrams:
 *
 * - `draft-canvas-library`: what a person decided (pins, archive, collections, titles, activity),
 *   keyed by the diagram's storage id, and the cache epoch. Never rebuilt, never cleared by a reset.
 * - `draft-canvas-library-cache`: what was read from each diagram (`Derived`). Rebuildable, so
 *   clearing it is deleting the whole database, which cannot reach a person's organization.
 *
 * `draft-canvas` itself is not touched and stays at version 5, the fence that keeps 1.x tabs out.
 * Stable and Preview are separate origins, so each has its own pair of databases.
 *
 * Every patch is one readwrite transaction over its reads and its writes; IndexedDB runs those one
 * after another across tabs, so the sequence number it stamps is the order they happened in. Other
 * tabs hear about a change through a `BroadcastChannel` and read again.
 */

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { isRecord } from '../lib/isRecord';
import { applyPatch, cleanCollectionName, isEmptyMeta, META_LIMITS, mergeMeta, newCollectionId, readCollection, readMeta, readSavedSearch, type Collection, type MetaPatch, type SavedSearch } from '../library/meta';
import { EXTRACTOR_VERSION, type Derived, type Folio, type FolioChange, type UserMeta } from '../library/types';

const META_DB = 'draft-canvas-library';
const CACHE_DB = 'draft-canvas-library-cache';
const CHANNEL = 'draft-canvas-library';

interface MetaDb extends DBSchema {
  entries: { key: string; value: UserMeta };
  collections: { key: string; value: Collection };
  /**
   * `seq`: the last sequence number given out. `epoch`: the cache epoch now current. `folios`: each
   * project's folio by project id (`readFolios` reads it back).
   */
  state: { key: 'seq' | 'epoch' | 'folios'; value: unknown };
}

interface CachedRecord {
  revision: string;
  epoch: number;
  derived: Derived;
}

/** A diagram's drawn preview, kept for the look it was drawn in (`key`). */
export interface CachedPreview {
  key: string;
  svg: string;
  /** The canvas colour around the drawing (`library/preview.ts`). */
  background?: string;
  bytes: number;
  /** When a tile last showed it: the least recently shown go first when the cache is full. */
  shownAt: number;
}

interface CacheDb extends DBSchema {
  derived: { key: string; value: CachedRecord };
  previews: { key: string; value: CachedPreview; indexes: { shownAt: number } };
}

/** What the preview cache may hold (`LIBRARY_BUDGET`): this many, and this many bytes. */
export const PREVIEW_CACHE = { count: 4_000, bytes: 128 * 1024 * 1024 } as const;

export interface LibraryState {
  meta: Map<string, UserMeta>;
  collections: Collection[];
  folios: Map<string, Folio>;
  seq: number;
  epoch: number;
}

let metaOpening: Promise<IDBPDatabase<MetaDb> | null> | null = null;
let cacheOpening: Promise<IDBPDatabase<CacheDb> | null> | null = null;

function metaDb(): Promise<IDBPDatabase<MetaDb> | null> {
  metaOpening ??= openDB<MetaDb>(META_DB, 1, {
    upgrade(db) {
      db.createObjectStore('entries');
      db.createObjectStore('collections', { keyPath: 'id' });
      db.createObjectStore('state');
    },
    // Another tab of a newer build wants a newer version: let it, and open again next time.
    blocking(_current, _next, event) {
      (event.target as IDBDatabase | null)?.close();
      metaOpening = null;
    },
  }).catch(() => {
    metaOpening = null;
    return null;
  });
  return metaOpening;
}

function cacheDb(): Promise<IDBPDatabase<CacheDb> | null> {
  cacheOpening ??= openDB<CacheDb>(CACHE_DB, 2, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) db.createObjectStore('derived');
      if (oldVersion < 2) db.createObjectStore('previews').createIndex('shownAt', 'shownAt');
    },
    blocking(_current, _next, event) {
      (event.target as IDBDatabase | null)?.close();
      cacheOpening = null;
    },
  }).catch(() => {
    cacheOpening = null;
    return null;
  });
  return cacheOpening;
}

let channel: BroadcastChannel | null = null;
/**
 * This tab, on the messages it sends. Each listener has a channel of its own, and a channel hears
 * every other one in the same tab too: without this a tab's own write came back to it as if
 * another tab had made it.
 */
const TAB = Math.random().toString(36).slice(2);

function announce(): void {
  if (typeof BroadcastChannel === 'undefined') return;
  channel ??= new BroadcastChannel(CHANNEL);
  channel.postMessage({ from: TAB });
}

/**
 * Calls `listener` when the library's metadata changed, saying whether it was this tab that changed
 * it: what this tab wrote it has already taken in, and only another tab's change needs looking at.
 */
export function onLibraryChanged(listener: (fromHere: boolean) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const ear = new BroadcastChannel(CHANNEL);
  ear.onmessage = (event: MessageEvent<unknown>) => listener(isRecord(event.data) && event.data.from === TAB);
  return () => ear.close();
}

/** Everything decided, or `null` when the database can't be opened (the library is then read-only). */
export async function readLibraryState(): Promise<LibraryState | null> {
  const db = await metaDb();
  if (!db) return null;
  try {
    const tx = db.transaction(['entries', 'collections', 'state'], 'readonly');
    const [keys, values, collections, seq, epoch, folios] = await Promise.all([
      tx.objectStore('entries').getAllKeys(),
      tx.objectStore('entries').getAll(),
      tx.objectStore('collections').getAll(),
      tx.objectStore('state').get('seq'),
      tx.objectStore('state').get('epoch'),
      tx.objectStore('state').get('folios'),
    ]);
    const meta = new Map<string, UserMeta>();
    keys.forEach((key, i) => {
      const read = readMeta(values[i]);
      if (!isEmptyMeta(read)) meta.set(key, read);
    });
    return {
      meta,
      collections: collections.map(readCollection).filter((c): c is Collection => c !== null),
      folios: readFolios(folios),
      seq: typeof seq === 'number' ? seq : 0,
      epoch: typeof epoch === 'number' ? epoch : 0,
    };
  } catch {
    return null;
  }
}

/**
 * Applies patches in one transaction, in order, each with the next sequence number. Returns the
 * records as they now stand, or `null` when nothing could be written. An `undelete` leaves out
 * (and does not return) a record that is not in Recently deleted.
 */
export async function patchLibrary(patches: readonly MetaPatch[], now = Date.now()): Promise<Map<string, UserMeta> | null> {
  const db = await metaDb();
  if (!db) return null;
  try {
    const tx = db.transaction(['entries', 'state'], 'readwrite');
    const entries = tx.objectStore('entries');
    const state = tx.objectStore('state');
    const stored = await state.get('seq');
    let seq = typeof stored === 'number' ? stored : 0;
    const changed = new Map<string, UserMeta>();
    for (const patch of patches) {
      seq += 1;
      for (const id of patch.ids) {
        const before = changed.get(id) ?? readMeta(await entries.get(id));
        // Only what is in Recently deleted comes back from it. One a purge already claimed (its
        // record taken in `claimDeleted`) is gone, and restoring it must say so, not succeed.
        if (patch.op === 'undelete' && before.deleted === undefined) continue;
        const after = applyPatch(before, patch, seq, now);
        changed.set(id, after);
      }
    }
    for (const [id, meta] of changed) {
      if (isEmptyMeta(meta)) await entries.delete(id);
      else await entries.put(meta, id);
    }
    await state.put(seq, 'seq');
    await tx.done;
    announce();
    return changed;
  } catch {
    return null;
  }
}

export async function createCollection(name: string, asked?: SavedSearch): Promise<Collection | null> {
  const clean = cleanCollectionName(name);
  // Held to the bounds a stored one is read back with (and the desktop shell holds it to): one
  // saved unchecked would be dropped on the next read, leaving a collection that finds nothing.
  const rule = asked === undefined ? undefined : readSavedSearch(asked);
  if (asked !== undefined && rule === undefined) return null;
  const db = await metaDb();
  if (!clean || !db) return null;
  try {
    const tx = db.transaction('collections', 'readwrite');
    if ((await tx.store.count()) >= META_LIMITS.collections) return null;
    const collection: Collection = { id: newCollectionId(), name: clean, ...(rule ? { rule } : {}) };
    await tx.store.put(collection);
    await tx.done;
    announce();
    return collection;
  } catch {
    return null;
  }
}

export async function renameCollection(id: string, name: string): Promise<boolean> {
  const clean = cleanCollectionName(name);
  const db = await metaDb();
  if (!clean || !db) return false;
  try {
    const tx = db.transaction('collections', 'readwrite');
    const here = readCollection(await tx.store.get(id));
    if (!here) return false;
    // A renamed saved search finds what it found before.
    await tx.store.put({ ...here, name: clean });
    await tx.done;
    announce();
    return true;
  } catch {
    return false;
  }
}

/** Removes a collection and every membership in it. Diagrams themselves are untouched. */
export async function deleteCollection(id: string): Promise<boolean> {
  const db = await metaDb();
  if (!db) return false;
  try {
    const tx = db.transaction(['collections', 'entries'], 'readwrite');
    await tx.objectStore('collections').delete(id);
    const entries = tx.objectStore('entries');
    for (let cursor = await entries.openCursor(); cursor; cursor = await cursor.continue()) {
      const meta = readMeta(cursor.value);
      if (meta.collections?.[id] === undefined) continue;
      const collections = { ...meta.collections };
      delete collections[id];
      const next: { -readonly [K in keyof UserMeta]: UserMeta[K] } = { ...meta };
      if (Object.keys(collections).length > 0) next.collections = collections;
      else delete next.collections;
      if (isEmptyMeta(next)) await cursor.delete();
      else await cursor.update(next);
    }
    await tx.done;
    announce();
    return true;
  } catch {
    return false;
  }
}

/** Stored folios, held to their shape and bounds; anything else is dropped. */
export function readFolios(raw: unknown): Map<string, Folio> {
  const folios = new Map<string, Folio>();
  if (!isRecord(raw)) return folios;
  for (const [project, value] of Object.entries(raw).slice(0, 500)) {
    if (!isRecord(value) || project.length > 64) continue;
    const id = (field: unknown) => (typeof field === 'string' && field.length > 0 && field.length <= 128 ? field : undefined);
    const entry = id(value.entry);
    const cover = id(value.cover);
    folios.set(project, { pinned: value.pinned === true, ...(entry ? { entry } : {}), ...(cover ? { cover } : {}) });
  }
  return folios;
}

/** Changes one project's folio in one transaction. Nothing about the project or its diagrams changes. */
export async function patchFolio(project: string, change: FolioChange): Promise<boolean> {
  const db = await metaDb();
  if (!db || project.length > 64) return false;
  try {
    const tx = db.transaction('state', 'readwrite');
    const folios = readFolios(await tx.store.get('folios'));
    const next: Folio = { ...(folios.get(project) ?? { pinned: false }) };
    if (change.entry !== undefined) {
      if (change.entry) next.entry = change.entry;
      else delete next.entry;
    }
    if (change.cover !== undefined) {
      if (change.cover) next.cover = change.cover;
      else delete next.cover;
    }
    if (change.pinned !== undefined) next.pinned = change.pinned;
    if (!next.entry && !next.cover && !next.pinned) folios.delete(project);
    else folios.set(project, next);
    await tx.store.put(Object.fromEntries(folios), 'folios');
    await tx.done;
    announce();
    return true;
  } catch {
    return false;
  }
}

/** The browser diagrams in Recently deleted; empty when the library's store can't be read. */
export async function readDeletedIds(): Promise<Set<string>> {
  const db = await metaDb();
  const ids = new Set<string>();
  if (!db) return ids;
  try {
    const tx = db.transaction('entries', 'readonly');
    for (let cursor = await tx.store.openCursor(); cursor; cursor = await cursor.continue()) {
      if (readMeta(cursor.value).deleted !== undefined) ids.add(String(cursor.key));
    }
    await tx.done;
  } catch {
    // Unreadable: nothing is hidden, so a deleted diagram shows again rather than going missing.
    ids.clear();
  }
  return ids;
}

/**
 * Takes these diagrams out of Recently deleted to be deleted for good: in one transaction, only
 * those still marked deleted, and their records go with the mark. A restore that got there first
 * cleared the mark, so its diagram is not claimed; one that comes after finds nothing to restore.
 * Returns the ids claimed; only those may be deleted. Whoever deletes them says so once it is done
 * (`forgetEntries`): told between the two, a tab with one of them open took it for restored.
 */
export async function claimDeleted(ids: readonly string[]): Promise<string[]> {
  const db = await metaDb();
  if (!db) return [];
  try {
    const tx = db.transaction('entries', 'readwrite');
    const claimed: string[] = [];
    for (const id of ids) {
      if (readMeta(await tx.store.get(id)).deleted === undefined) continue;
      await tx.store.delete(id);
      claimed.push(id);
    }
    await tx.done;
    return claimed;
  } catch {
    return [];
  }
}

/** Drops what was decided about diagrams that no longer exist (a permanent delete). */
export async function forgetEntries(ids: readonly string[]): Promise<void> {
  const db = await metaDb();
  const cache = await cacheDb();
  try {
    if (db) {
      const tx = db.transaction('entries', 'readwrite');
      for (const id of ids) await tx.store.delete(id);
      await tx.done;
    }
    if (cache) {
      const tx = cache.transaction(['derived', 'previews'], 'readwrite');
      for (const id of ids) {
        await tx.objectStore('derived').delete(id);
        await tx.objectStore('previews').delete(id);
        await tx.objectStore('previews').delete(`${id}#whole`);
      }
      await tx.done;
    }
    announce();
  } catch {
    // Kept as an orphan record, never a lost one: it is harmless and the next restore may want it.
  }
}

/** What was read from each diagram, by id, for the current epoch and extractor. */
export async function readDerived(epoch: number): Promise<Map<string, { revision: string; derived: Derived }>> {
  const out = new Map<string, { revision: string; derived: Derived }>();
  const db = await cacheDb();
  if (!db) return out;
  try {
    const tx = db.transaction('derived', 'readonly');
    const [keys, values] = await Promise.all([tx.store.getAllKeys(), tx.store.getAll()]);
    keys.forEach((key, i) => {
      const record = values[i];
      if (isRecord(record) && record.epoch === epoch && typeof record.revision === 'string' && isRecord(record.derived) && record.derived.v === EXTRACTOR_VERSION) {
        out.set(key, { revision: record.revision, derived: record.derived as unknown as Derived });
      }
    });
  } catch {
    // An unreadable cache is an empty one: everything is read again.
  }
  return out;
}

/**
 * Keeps what was read, unless the cache was cleared since it was asked for (`epoch` moved on): a
 * read still in flight when someone pressed Clear must not bring the cleared records back.
 */
export async function putDerived(epoch: number, records: readonly { id: string; revision: string; derived: Derived }[]): Promise<boolean> {
  const meta = await metaDb();
  const db = await cacheDb();
  if (!meta || !db || records.length === 0) return false;
  try {
    if (((await meta.get('state', 'epoch')) ?? 0) !== epoch) return false;
    const tx = db.transaction('derived', 'readwrite');
    for (const record of records) await tx.store.put({ revision: record.revision, epoch, derived: record.derived }, record.id);
    await tx.done;
    return true;
  } catch {
    return false;
  }
}

/** A kept preview for this look, marked as shown now; `null` when none fits. */
export async function readPreview(id: string, key: string, now = Date.now()): Promise<{ svg: string; background?: string } | null> {
  const db = await cacheDb();
  if (!db) return null;
  try {
    const tx = db.transaction('previews', 'readwrite');
    const kept = await tx.store.get(id);
    if (!kept || kept.key !== key || typeof kept.svg !== 'string') return null;
    // Marked at most once a minute: showing a tile should not be a write each time.
    if (now - kept.shownAt > 60_000) await tx.store.put({ ...kept, shownAt: now }, id);
    await tx.done;
    return { svg: kept.svg, background: typeof kept.background === 'string' ? kept.background : undefined };
  } catch {
    return null;
  }
}

/** How many drawings are put between two weighings of the whole cache (`putPreview`). */
const WEIGH_EVERY = 64;
/** Drawings put since the cache was last weighed. Starts due, so a session's first put weighs it. */
let putsUnweighed = WEIGH_EVERY - 1;

/**
 * Keeps a preview, replacing any other look of the same diagram, and lets the least recently shown
 * go while the cache holds more than `limits` allow. Going over by count takes the oldest few and
 * reads nothing else; the bytes kept are added up only once every `WEIGH_EVERY` drawings put, since
 * that reads every drawing in it (and at the limit it was done for every drawing put, in a
 * transaction every tile's lookup waited behind). Counted by puts, never by rows: at the count limit
 * every new row is evicted for, so the row count stood still and a weighing timed by it never came,
 * and a drawing put again in place of a smaller one grows the cache as surely as a new one.
 */
export async function putPreview(id: string, key: string, svg: string, background: string | undefined, now = Date.now(), limits: { count: number; bytes: number } = PREVIEW_CACHE): Promise<void> {
  const db = await cacheDb();
  if (!db) return;
  try {
    const tx = db.transaction('previews', 'readwrite');
    const had = (await tx.store.getKey(id)) !== undefined;
    await tx.store.put({ key, svg, background, bytes: svg.length, shownAt: now }, id);
    putsUnweighed += 1;
    const weigh = putsUnweighed >= WEIGH_EVERY;
    if (weigh) putsUnweighed = 0;
    if (!had || weigh) {
      let count = await tx.store.count();
      let bytes = 0;
      if (weigh) for (let cursor = await tx.store.openCursor(); cursor; cursor = await cursor.continue()) bytes += cursor.value.bytes;
      for (let cursor = await tx.store.index('shownAt').openCursor(); cursor && (count > limits.count || bytes > limits.bytes); cursor = await cursor.continue()) {
        if (cursor.primaryKey === id) continue;
        bytes -= cursor.value.bytes;
        count -= 1;
        await cursor.delete();
      }
    }
    await tx.done;
  } catch {
    // Not kept: it is drawn again next time.
  }
}

/** Clears everything read from diagrams; what people decided stays. Returns the new epoch. */
export async function clearLibraryCache(): Promise<number | null> {
  const db = await metaDb();
  if (!db) return null;
  try {
    const tx = db.transaction('state', 'readwrite');
    const was = await tx.store.get('epoch');
    const epoch = (typeof was === 'number' ? was : 0) + 1;
    await tx.store.put(epoch, 'epoch');
    await tx.done;
    const cache = await cacheDb();
    if (cache) {
      const clear = cache.transaction(['derived', 'previews'], 'readwrite');
      await Promise.all([clear.objectStore('derived').clear(), clear.objectStore('previews').clear()]);
      await clear.done;
    }
    announce();
    return epoch;
  } catch {
    return null;
  }
}

/** What a backup carries: decisions only, never anything read from a diagram. */
export interface LibraryBackup {
  v: 1;
  entries: Record<string, UserMeta>;
  collections: Collection[];
  /** Each project's folio (where it starts, its cover, its pin), by project id. Absent when there is none. */
  folios?: Record<string, Folio>;
}

export async function exportLibrary(ids: ReadonlySet<string>): Promise<LibraryBackup | null> {
  const state = await readLibraryState();
  if (!state) return null;
  const entries: Record<string, UserMeta> = Object.create(null) as Record<string, UserMeta>;
  for (const [id, meta] of state.meta) if (ids.has(id)) entries[id] = meta;
  const folios = foliosOf(state.folios, (id) => (ids.has(id) ? id : undefined));
  return { v: 1, entries, collections: state.collections, ...(folios ? { folios } : {}) };
}

/** Folios with each diagram they name put through `to`, one that has gone left out; none at all is `undefined`. */
function foliosOf(folios: ReadonlyMap<string, Folio>, to: (id: string) => string | undefined): Record<string, Folio> | undefined {
  const out: Record<string, Folio> = Object.create(null) as Record<string, Folio>;
  for (const [project, folio] of folios) {
    const entry = folio.entry && to(folio.entry);
    const cover = folio.cover && to(folio.cover);
    if (entry || cover || folio.pinned) out[project] = { pinned: folio.pinned, ...(entry ? { entry } : {}), ...(cover ? { cover } : {}) };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function readLibraryBackup(raw: unknown): LibraryBackup | null {
  if (!isRecord(raw) || raw.v !== 1 || !isRecord(raw.entries) || !Array.isArray(raw.collections)) return null;
  const entries: Record<string, UserMeta> = Object.create(null) as Record<string, UserMeta>;
  for (const [id, meta] of Object.entries(raw.entries)) {
    const read = readMeta(meta);
    if (!isEmptyMeta(read)) entries[id] = read;
  }
  const collections = raw.collections
    .map(readCollection)
    .filter((c): c is Collection => c !== null)
    .slice(0, META_LIMITS.collections);
  const folios = Object.fromEntries(readFolios(raw.folios));
  return { v: 1, entries, collections, ...(Object.keys(folios).length > 0 ? { folios } : {}) };
}

/**
 * Joins a backup's decisions into this library: `ids` maps each restored diagram's id in the backup
 * to the id it now has here. What is here wins wherever both say something. A collection with the
 * backup's id but another name here is kept, and the backup's arrives beside it as "… (restored)",
 * once: restoring the same backup again joins that one. Never past `META_LIMITS.collections`.
 * `projects` are the ones that exist here: a project restored without its folio had lost where it
 * starts, its cover and its pin. `stayed` are the diagrams that were here all along: one that was
 * archived or deleted when the backup was made, and has been taken out since, is not put away again.
 */
export async function importLibrary(backup: LibraryBackup, ids: ReadonlyMap<string, string>, projects: ReadonlySet<string> = new Set(), stayed: ReadonlySet<string> = new Set()): Promise<boolean> {
  const db = await metaDb();
  if (!db) return false;
  try {
    const tx = db.transaction(['entries', 'collections', 'state'], 'readwrite');
    const collections = tx.objectStore('collections');
    const known = ((await collections.getAll()) as unknown[]).map(readCollection).filter((c): c is Collection => c !== null);
    const renamed = new Map<string, string>();
    /** Collections there was no room for (`META_LIMITS.collections`): their memberships are left out too. */
    const left = new Set<string>();
    const sameRule = (a: Collection, b: Collection) => JSON.stringify(a.rule ?? null) === JSON.stringify(b.rule ?? null);
    for (const collection of backup.collections) {
      const here = known.find((candidate) => candidate.id === collection.id);
      if (here && here.name === collection.name) continue;
      const made = here ? { ...collection, id: newCollectionId(), name: cleanCollectionName(`${collection.name} (restored)`) } : collection;
      // The same backup restored again joins what it restored the first time: one "(restored)".
      const before = here ? known.find((candidate) => candidate.name === made.name && sameRule(candidate, made)) : undefined;
      if (before) {
        renamed.set(collection.id, before.id);
        continue;
      }
      if (known.length >= META_LIMITS.collections) {
        left.add(collection.id);
        continue;
      }
      if (here) renamed.set(collection.id, made.id);
      await collections.put(made);
      known.push(made);
    }
    const entries = tx.objectStore('entries');
    for (const [from, all] of Object.entries(backup.entries)) {
      const to = ids.get(from);
      if (!to) continue;
      const { archived: _archived, deleted: _deleted, deletedAt: _deletedAt, ...shown } = all;
      const meta: UserMeta = stayed.has(to) ? shown : all;
      const incoming: UserMeta = meta.collections
        ? (() => {
            const kept = Object.entries(meta.collections).filter(([id]) => !left.has(id));
            const { collections: _all, ...rest } = meta;
            return kept.length > 0 ? { ...rest, collections: Object.fromEntries(kept.map(([id, seq]) => [renamed.get(id) ?? id, seq])) } : rest;
          })()
        : meta;
      // One that was in Recently deleted when the backup was made comes back there, with its 30
      // days starting now. With the day it was deleted, a backup restored a month on reported the
      // diagram restored and the next start deleted it for good.
      const arriving = incoming.deletedAt === undefined ? incoming : { ...incoming, deletedAt: Date.now() };
      const joined = mergeMeta(readMeta(await entries.get(to)), arriving);
      if (!isEmptyMeta(joined)) await entries.put(joined, to);
    }
    const arrived = foliosOf(readFolios(backup.folios), (id) => ids.get(id));
    if (arrived) {
      const folios = readFolios(await tx.objectStore('state').get('folios'));
      for (const [project, folio] of Object.entries(arrived)) {
        const here = folios.get(project);
        if (projects.has(project)) folios.set(project, { ...folio, ...here, pinned: here?.pinned || folio.pinned });
      }
      await tx.objectStore('state').put(Object.fromEntries(folios), 'folios');
    }
    await tx.done;
    announce();
    return true;
  } catch {
    return false;
  }
}

/** Test seam: closes and deletes both databases, so the next call starts empty. */
export async function __resetLibraryStore(): Promise<void> {
  const [meta, cache] = await Promise.all([metaOpening, cacheOpening]);
  meta?.close();
  cache?.close();
  metaOpening = null;
  cacheOpening = null;
  putsUnweighed = WEIGH_EVERY - 1;
  await Promise.all([META_DB, CACHE_DB].map((name) => new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = request.onerror = request.onblocked = () => resolve();
  })));
}
