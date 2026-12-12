import { openDB, unwrap, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb';
import { requestPersistentStorage } from '../lib/storagePersistence';
import { isPlausibleDate, parseDocument, realRepairs } from '../document/validate';
import { isV1Format } from '../document/migrate';
import { decryptDocument } from '../crypto/documentCipher';
import { getMasterKey } from '../crypto/keyStore';
import { isEncryptedBody, isLegacyBody, isPlainBody, type LegacyBody } from '../crypto/bodyShapes';
import { PLAIN_STORAGE_VERSION, type EncryptedBody, type PlainBody } from '../crypto/types';
import {
  DocumentConflictError,
  OriginalNotKeptError,
  QuotaExceededError,
  StorageUnavailableError,
  isQuotaError,
  reconcileMetadata,
  sharedMetadataOf,
  summarize,
  type DraftRepository,
  type LoadFailure,
  type SaveOptions,
  type SharedMetadata,
} from './DraftRepository';
import { createId } from '../document/ids';
import { cleanTitle } from '../document/sanitize';
import { isLibraryShape, libraryShapeOf } from '../document/shape';
import type { DraftDocument, DraftSummary, Project } from '../document/types';
import type { Receipt } from './transfer/plan';
import { isRecord } from '../lib/isRecord';
import { setStorageBlocked } from './upgradeFence';

const DB_NAME = 'draft-canvas';
/**
 * 5 adds `originals` and `transfers` and changes nothing else. It is also a fence: a 1.x tab (1.10
 * on) let go of the database when a newer version asks for it and cannot save again, and a new 1.x
 * tab is refused the database outright. A 1.x "keep mine" saves with `overwrite`, past every stamp
 * check, so nothing short of the version keeps it from writing over 2.x's work.
 */
export const DB_VERSION = 5;

/** Ask for persistent storage once there's something worth protecting, not
 *  on every save — see `requestPersistentStorage`. */
let persistenceRequested = false;

/** How many times a metadata-only edit (rename, move) re-reads and retries when another tab
 *  saved the same document between its read and its write. */
const METADATA_WRITE_ATTEMPTS = 3;

/** Why this tab's database connection is gone: a newer build in another tab asked for it to upgrade
 *  the database, or the browser closed it on its own (Safari does, for a tab left in the background). */
export type StorageLossReason = 'upgraded' | 'lost';

const supersededListeners = new Set<(reason: StorageLossReason) => void>();

/**
 * Called when this tab's connection is gone for good. A newer build, opened in another tab, needs it
 * closed to upgrade the database — this tab closes it (otherwise that tab's open hangs forever) — or
 * the browser terminated it. Either way this tab can no longer save, and nothing reopens it; the
 * listener's job is to tell the user to reload.
 */
export function onStorageSuperseded(listener: (reason: StorageLossReason) => void): () => void {
  supersededListeners.add(listener);
  return () => {
    supersededListeners.delete(listener);
  };
}

/**
 * Meta and body live in separate stores on purpose: rendering the library only
 * needs titles and timestamps, and pulling a dozen full documents — code cards
 * and all — just to draw a list would make the landing screen sluggish.
 *
 * A `bodies` row is one of three shapes, told apart by shape rather than a flag — the same
 * repair-don't-reject discipline `document/validate.ts` uses (see `crypto/bodyShapes.ts`):
 * `PlainBody`, what every save since 1.12 writes; `EncryptedBody`, what builds 1.0–1.11 wrote and
 * this build still reads with the key those builds left in `draft-canvas-keys`; and the
 * versionless `LegacyBody` from before 1.0. A row keeps its shape until it is next written:
 * `load()` rewrites only what it always did (a legacy row, or a schema migration), and an encrypted
 * row becomes plain on its next real save. Nothing sweeps the store.
 */
type BodyRow = EncryptedBody | LegacyBody | PlainBody;

/** The row a save writes: the document as it is, under a fresh stamp (see `sameBody`). */
function plainBody(document: DraftDocument): PlainBody {
  return { id: document.metadata.id, storageVersion: PLAIN_STORAGE_VERSION, stamp: createId('b'), document };
}

/**
 * A `bodies` row exactly as 1.x left it, kept the moment 2.x first replaced it (see `putBody`). Kept
 * as it was stored: an encrypted row stays ciphertext and IV, never decrypted to be kept.
 */
export interface OriginalRow {
  docId: string;
  keptAt: number;
  row: BodyRow;
}

/** `[docId, rowIdentity]`, or `[docId, rowIdentity, n]` for a different row that met a taken key. */
export type OriginalKey = [string, string] | [string, string, number];

interface DraftDb extends DBSchema {
  // Preserve the v4 store opened by development builds. Links are dormant; diagrams remain usable.
  fileAssociations: { key: string; value: unknown };
  documents: {
    key: string;
    value: DraftSummary;
    indexes: { updatedAt: number };
  };
  bodies: {
    key: string;
    value: BodyRow;
  };
  // Where diagrams kept a background image before a canvas became part of its style. Kept, and
  // kept empty (see `open`), so a build from before that still finds the store it expects.
  backgroundImages: { key: string; value: unknown };
  projects: {
    key: string;
    value: Project;
  };
  originals: { key: OriginalKey; value: OriginalRow };
  // Receipts of diagrams brought from Preview to Stable. Created with v5 so that work needs no
  // version of its own; out-of-line keys, so it can choose them.
  transfers: { key: IDBValidKey; value: unknown };
}

type BodyTransaction = IDBPTransaction<DraftDb, ('documents' | 'bodies' | 'originals')[], 'readwrite'>;

const BODY_STORES = ['documents', 'bodies', 'originals'] as const;

export class IndexedDbRepository implements DraftRepository {
  readonly kind = 'indexeddb' as const;
  readonly durable = true;

  private readonly db: IDBPDatabase<DraftDb>;
  /**
   * Per document this tab has read or written, the summary's `contentStamp` as it was then. A save
   * from an open editor compares it with the row to catch another tab's delete or newer content.
   */
  private readonly stamps = new Map<string, string | undefined>();
  /** See `DraftRepository.writingContentStamp`. */
  private readonly writingStamps = new Map<string, string>();
  /** See `DraftRepository.takeRepairs`. */
  private readonly repairs = new Map<string, string[]>();
  /** See `DraftRepository.takeLoadFailure`. */
  private readonly loadFailures = new Map<string, LoadFailure>();

  /** The version this open upgraded the database from (0: there was none), or null: no upgrade. */
  readonly upgradedFrom: number | null;

  private constructor(db: IDBPDatabase<DraftDb>, upgradedFrom: number | null) {
    this.db = db;
    this.upgradedFrom = upgradedFrom;
  }

  /**
   * What opening will do to the database, asked without opening it (opening would create it):
   * nothing (`current`), take an older one to this build's version (`upgrade`), or make one where
   * there is none (`create`). A browser that can't list databases answers `unknown`, so the caller
   * prepares for an upgrade that may not come.
   */
  static async openingWill(): Promise<'current' | 'upgrade' | 'create' | 'unknown'> {
    if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return 'unknown';
    try {
      const found = (await indexedDB.databases()).find((database) => database.name === DB_NAME);
      if (!found) return 'create';
      return (found.version ?? 0) < DB_VERSION ? 'upgrade' : 'current';
    } catch {
      return 'unknown';
    }
  }

  /** Whether opening will upgrade the database: it is older than this build's version, or not there yet. */
  static async needsUpgrade(): Promise<boolean> {
    return (await IndexedDbRepository.openingWill()) !== 'current';
  }

  static async open(): Promise<IndexedDbRepository> {
    if (typeof indexedDB === 'undefined') throw new StorageUnavailableError();
    try {
      let opened: IDBPDatabase<DraftDb> | undefined;
      let upgradedFrom: number | null = null;
      const db = await openDB<DraftDb>(DB_NAME, DB_VERSION, {
        upgrade(database, oldVersion) {
          upgradedFrom = oldVersion;
          if (!database.objectStoreNames.contains('fileAssociations')) database.createObjectStore('fileAssociations', { keyPath: 'documentId' });
          if (!database.objectStoreNames.contains('documents')) {
            const store = database.createObjectStore('documents', { keyPath: 'id' });
            store.createIndex('updatedAt', 'updatedAt');
          }
          if (!database.objectStoreNames.contains('bodies')) {
            database.createObjectStore('bodies', { keyPath: 'id' });
          }
          if (!database.objectStoreNames.contains('backgroundImages')) {
            database.createObjectStore('backgroundImages', { keyPath: 'id' });
          }
          if (!database.objectStoreNames.contains('projects')) {
            database.createObjectStore('projects', { keyPath: 'id' });
          }
          if (!database.objectStoreNames.contains('originals')) database.createObjectStore('originals');
          if (!database.objectStoreNames.contains('transfers')) database.createObjectStore('transfers');
        },
        blocked() {
          // A tab older than 1.10 has no handler to let go: this open waits until it closes.
          console.warn('[draft-canvas] Another tab is holding an older database version open.');
          setStorageBlocked(true);
        },
        blocking() {
          opened?.close();
          for (const listener of supersededListeners) listener('upgraded');
        },
        terminated() {
          console.warn('[draft-canvas] The local database connection was closed unexpectedly.');
          // Every save from here fails, and would otherwise only say storage "may be full".
          for (const listener of supersededListeners) listener('lost');
        },
      });
      opened = db;
      setStorageBlocked(false);
      // Background images are gone: bytes stored for one must not linger on the device. The store
      // itself stays, since removing it takes a version an earlier build could no longer open.
      await db.clear('backgroundImages').catch(() => {});
      return new IndexedDbRepository(db, upgradedFrom);
    } catch (error) {
      setStorageBlocked(false);
      throw new StorageUnavailableError(error);
    }
  }

  takeRepairs(id: string): string[] | undefined {
    const found = this.repairs.get(id);
    this.repairs.delete(id);
    return found;
  }

  takeLoadFailure(id: string): LoadFailure | undefined {
    const found = this.loadFailures.get(id);
    this.loadFailures.delete(id);
    return found;
  }

  knownContentStamp(id: string): string | undefined {
    return this.stamps.get(id);
  }

  writingContentStamp(id: string): string | undefined {
    return this.writingStamps.get(id);
  }

  async has(id: string): Promise<boolean> {
    return (await this.db.getKey('bodies', id)) !== undefined;
  }

  async list(): Promise<DraftSummary[]> {
    const rows = await this.db.getAllFromIndex('documents', 'updatedAt');
    // The index sorts ascending; the library wants most-recent first.
    return rows.reverse();
  }

  /**
   * Loads, decodes, migrates, and re-validates. A record can be corrupted by
   * a crashed write, or be sitting in an older schema because it was last saved
   * by an earlier build (`parseDocument` handles this, the same way it does
   * for an imported `.draftcanvas` file). Both are repaired here, in place, on
   * next open, rather than staying frozen in their old shape forever.
   *
   * Only a versionless legacy row is written straight back (keeping it first, see `putBody`): its
   * shape is one no build writes any more. A format migration is not: it is redone in memory on
   * each open until the next real edit writes it, because the stored copy may be a 1.x diagram that
   * a 1.x build, or a person going back to one, still needs exactly as it is. A same-version repair
   * (a dangling edge dropped) waits for the next edit too, and so does an encrypted row's move to
   * the plain shape: opening a diagram is not a reason to rewrite it.
   */
  async load(id: string): Promise<DraftDocument | null> {
    // Both stores are read from one transaction so the stamp recorded below always describes the
    // exact body just decoded — two separate reads could otherwise straddle another tab's save
    // (which writes `documents` and `bodies` together) and pair a fresh body with a stale stamp,
    // making this tab's next save report a spurious conflict against its own just-loaded content.
    let summary: DraftSummary | undefined;
    let fetchedBody: BodyRow | undefined;
    this.loadFailures.delete(id);
    try {
      const tx = this.db.transaction(['documents', 'bodies'], 'readonly');
      [summary, fetchedBody] = await Promise.all([
        tx.objectStore('documents').get(id),
        tx.objectStore('bodies').get(id),
      ]);
      await tx.done;
    } catch (error) {
      console.warn(`[draft-canvas] Local record ${id} could not be read from IndexedDB:`, error);
      this.loadFailures.set(id, 'unreadable');
      return null;
    }
    if (!fetchedBody) return null;
    const read = await this.decodeBody(id, fetchedBody);
    if (!read) return null;
    this.stamps.set(id, summary?.contentStamp);
    const { document } = read;
    if (isLegacyBody(read.row)) {
      // Best-effort: the caller still gets the correctly migrated in-memory
      // document either way, and the next real edit persists it through the
      // ordinary `save()` path — a failure here only loses the "derive once"
      // optimisation, never correctness.
      try {
        await this.saveVerified(document, read.row);
      } catch (error) {
        console.warn(
          `[draft-canvas] Could not persist the migrated copy of record ${id}; continuing with the in-memory version:`,
          error,
        );
      }
    } else if (read.misdated && summary) {
      // The stored diagram is dated years ahead, so the load above dated it "now". The summary is
      // what the library sorts by and what the person has been shown, so it holds the dates:
      if (isPlausibleDate(summary.updatedAt) && isPlausibleDate(summary.createdAt)) {
        // put right on an earlier open. This read keeps them. Dated afresh on every open instead,
        // a diagram only looked at and panned was saved with that fresh date and went to the top
        // of Recent as though it had been edited.
        return { ...document, metadata: { ...document.metadata, createdAt: summary.createdAt, updatedAt: summary.updatedAt } };
      }
      await this.redateSummary(id, document.metadata.createdAt, document.metadata.updatedAt);
    }
    return document;
  }

  /**
   * Puts right the dates on a stored summary that is dated years ahead: such a row sorts first in
   * the library for good, and the listing reads the summary, never the copy a load corrects.
   *
   * The summary's two dates and nothing else. The stored diagram is not touched: whatever else the
   * load repaired in memory (a dangling connector dropped) is still "kept on your next edit", as
   * the person is told, and not written because a date happened to be wrong too. Best-effort, like
   * the migration write-back: the next real save writes the dates in any case.
   */
  private async redateSummary(id: string, createdAt: number, updatedAt: number): Promise<void> {
    try {
      const tx = this.db.transaction('documents', 'readwrite');
      const current = await tx.store.get(id);
      // Only a row still dated ahead: another tab may have saved it properly in the meantime.
      if (current && !(isPlausibleDate(current.updatedAt) && isPlausibleDate(current.createdAt))) {
        await tx.store.put({ ...current, createdAt, updatedAt });
      }
      await tx.done;
    } catch (error) {
      console.warn(`[draft-canvas] Could not correct the stored dates of record ${id}:`, error);
    }
  }

  /**
   * A stored diagram, decoded and migrated in memory, with nothing written and nothing this tab
   * remembers about it changed: no stamp, no repair note, no load failure. What a backup reads.
   */
  async read(id: string): Promise<DraftDocument | null> {
    return (await this.readBody(id, false))?.document ?? null;
  }

  /**
   * Stored diagrams as they are, unparsed, for the library worker to read off the page's thread
   * (`storage/libraryHost.ts`). One read transaction; nothing is written, migrated or remembered.
   * A row encrypted by an earlier build is decrypted here, since only this module holds the key;
   * a row that can't be decoded is `null`, and the library says it couldn't be read.
   */
  async peekBodies(ids: readonly string[]): Promise<Map<string, unknown>> {
    const out = new Map<string, unknown>();
    let rows: (BodyRow | undefined)[];
    try {
      const tx = this.db.transaction('bodies', 'readonly');
      rows = await Promise.all(ids.map((id) => tx.store.get(id)));
    } catch {
      return out;
    }
    for (let i = 0; i < ids.length; i += 1) {
      const row = rows[i];
      if (!row) continue;
      if (isPlainBody(row) || isLegacyBody(row)) out.set(ids[i]!, row.document);
      else if (isEncryptedBody(row)) {
        const key = await getMasterKey();
        out.set(ids[i]!, key ? await decryptDocument(row, key).catch(() => null) : null);
      } else out.set(ids[i]!, null);
    }
    return out;
  }

  /**
   * The read half of `load()` — decode the row, then validate and migrate in
   * memory — with none of its write-back. Split out so `backfillSummaries()`
   * can look at a body without also rewriting it.
   */
  private async readBody(
    id: string,
    remember = true,
  ): Promise<{
    document: DraftDocument;
    row: BodyRow;
  } | null> {
    let fetched;
    try {
      fetched = await this.db.get('bodies', id);
    } catch (error) {
      console.warn(`[draft-canvas] Local record ${id} could not be read from IndexedDB:`, error);
      return null;
    }
    if (!fetched) return null;
    return this.decodeBody(id, fetched, remember);
  }

  /** Decode the row (plain, encrypted with the key an earlier build left, or legacy plaintext), then
   *  validate and migrate in memory — the shared second half of `readBody()` and `load()`, which
   *  fetch the raw row differently (the latter reads it alongside its `documents` summary in one
   *  transaction, see `load()`). A row this cannot read is left exactly as it is. */
  private async decodeBody(
    id: string,
    row: BodyRow,
    remember = true,
  ): Promise<{
    document: DraftDocument;
    row: BodyRow;
    /** The stored diagram carries a date no diagram can have; `document`'s are the time of this read. */
    misdated: boolean;
  } | null> {
    let rawDocument: unknown;
    const loadFailures = remember ? this.loadFailures : new Map<string, LoadFailure>();
    loadFailures.set(id, 'unreadable');
    if (isPlainBody(row)) {
      rawDocument = row.document;
    } else if (isEncryptedBody(row)) {
      const key = await getMasterKey();
      if (!key) {
        console.warn(`[draft-canvas] Local record ${id} is encrypted, but this browser profile has no key for it.`);
        return null;
      }
      rawDocument = await decryptDocument(row, key);
      if (rawDocument === null) {
        console.warn(
          `[draft-canvas] Local record ${id} could not be decrypted or has been corrupted.`,
        );
        return null;
      }
    } else if (isLegacyBody(row)) {
      rawDocument = row.document;
    } else {
      console.warn(`[draft-canvas] Local record ${id} is not in a recognised shape.`);
      return null;
    }

    const result = parseDocument(rawDocument);
    if (!result.ok) {
      console.warn(`[draft-canvas] Local record ${id} is unreadable: ${result.error}`);
      loadFailures.set(id, result.reason === 'newer' ? 'newer' : 'unreadable');
      return null;
    }
    loadFailures.delete(id);

    if (remember) {
      const changed = realRepairs(result.repairs);
      if (changed.length > 0) this.repairs.set(id, changed);
      else this.repairs.delete(id);
    }
    return { document: result.document, row, misdated: isMisdated(rawDocument) };
  }

  /**
   * Gives every summary written before fingerprints existed its `shape`, once.
   *
   * Kicked off at startup, never blocking, each row independent; a row it hasn't reached yet is
   * simply a list entry without a thumbnail. Reading a body is the expensive part, so a library
   * already carrying its shapes is not read at all.
   *
   * Only the `documents` store is written, and only its `shape` field. The
   * merge happens against the row as it is *at write time*, inside one
   * transaction, so a rename or autosave that landed while this body was
   * being decrypted keeps its title, project, and — critically — `updatedAt`,
   * which is the index the library is sorted by. Bodies are never touched:
   * that is `load()`'s job, not this one's.
   */
  async backfillSummaries(): Promise<{ updated: number; failed: number; skipped: number }> {
    const rows = await this.db.getAll('documents');
    // A shape is only expected of a row that has nodes.
    const needsShape = (row: DraftSummary) => row.nodeCount > 0 && !isLibraryShape(row.shape);
    const stale = rows.filter(needsShape);
    let updated = 0;
    let failed = 0;
    let skipped = 0;
    for (const row of stale) {
      try {
        const read = await this.readBody(row.id);
        if (!read) {
          failed += 1;
          continue;
        }
        const shape = libraryShapeOf(read.document.nodes, read.document.edges);
        const tx = this.db.transaction('documents', 'readwrite');
        const current = await tx.store.get(row.id);
        // Re-read inside the transaction: an ordinary save landing while this body was read has
        // already written the shape correctly, and must not be overwritten with an older one.
        if (!current || !needsShape(current)) {
          skipped += 1;
        } else {
          await tx.store.put({ ...current, shape });
          updated += 1;
        }
        await tx.done;
      } catch (error) {
        failed += 1;
        console.warn(`[draft-canvas] Could not fingerprint local record ${row.id}:`, error);
      }
    }
    return { updated, failed, skipped };
  }

  /**
   * An open editor's save (with `base`) of a document this tab has read or written is checked against
   * the row first: gone means another tab deleted it, and a different `contentStamp` means another tab
   * saved other content since. Either throws `DocumentConflictError` without writing — unless
   * `options.overwrite` says the user chose this copy. A rename or move made elsewhere isn't a
   * conflict: it keeps the stamp, and is merged in (`reconcileMetadata`).
   */
  async save(document: DraftDocument, base?: SharedMetadata, options?: SaveOptions): Promise<SharedMetadata | void> {
    const id = document.metadata.id;
    const checked = base !== undefined && this.stamps.has(id) && !options?.overwrite;
    const known = this.stamps.get(id);
    // A camera move is written only against a copy this tab knows is still the stored one: without a
    // stamp to compare there is nothing to say the write is safe, and a camera position is never worth
    // replacing content for.
    const cameraOnly = options?.cameraOnly === true && !options.overwrite;
    if (cameraOnly && !checked) return;
    const conflictIn = (row: DraftSummary | undefined) =>
      !checked ? null : !row ? 'deleted' : row.contentStamp !== known ? 'changed' : null;
    // A camera move keeps the stamp it found (`checked` guarantees `known` is that stamp), so what
    // other tabs last read is still true of the content.
    const stamp = cameraOnly ? known! : createId('s');
    // Before the first `await`, so a page leaving straight after starting this write can stash it.
    this.writingStamps.set(id, stamp);
    // Queue content edits behind the read before the first await so a closing page has a chance to
    // keep them. The answer aborts a conflicting write or merges metadata within the transaction.
    // A camera position can wait for that answer: closing during a pan must never replace another
    // tab's content or change when the Library says its diagram was edited.
    const tx = this.db.transaction(BODY_STORES, 'readwrite');
    const documents = tx.objectStore('documents');
    const requests: Promise<unknown>[] = [];
    const bodyWrites: BodyWrite[] = [];
    const write = (doc: DraftDocument) => {
      // A synchronous put failure (for example a clone error) must abort the summary already queued.
      // Keep each promise before queuing the next request, so that abort cannot reject an orphan.
      const summary = documents.put({ ...summarize(doc), contentStamp: stamp });
      requests.push(summary);
      const body = putBody(tx, plainBody(doc));
      bodyWrites.push(body);
      requests.push(body.settled);
      const result = Promise.all([summary, body.settled]);
      requests.push(result);
      return result;
    };
    try {
      const read = base || checked ? documents.get(id) : Promise.resolve(undefined);
      requests.push(read);
      // A camera move waits for its answer anyway, so it also asks what the stored body is.
      const storedBody = cameraOnly ? tx.objectStore('bodies').get(id) : undefined;
      if (storedBody) requests.push(storedBody);
      const first = cameraOnly ? undefined : write(document);
      const before = await read;
      const conflict = conflictIn(before);
      // Looking around a diagram from before 2.0 is not a reason to replace it: the row stays as 1.x
      // wrote it until a real edit (which keeps it first). The camera is remembered from then on.
      const keepsV1Row = cameraOnly && keepsOriginal(await storedBody);
      if (conflict || keepsV1Row) {
        if (cameraOnly) {
          await tx.done;
          return;
        }
        throw new DocumentConflictError(conflict!);
      }
      const reconciled = base && before ? reconcileMetadata(document, base, before) : document;
      if (cameraOnly && before) {
        const { createdAt, updatedAt } = before;
        await write({ ...reconciled, metadata: { ...reconciled.metadata, createdAt, updatedAt } });
      } else if (reconciled !== document) {
        await write(reconciled);
      }
      await Promise.all([first, tx.done]);
      this.stamps.set(id, stamp);
      requestPersistenceOnce();
      if (reconciled !== document) return sharedMetadataOf(reconciled.metadata);
      return;
    } catch (error) {
      try { tx.abort(); } catch { /* A failed transaction may already have aborted. */ }
      await Promise.allSettled([...requests, tx.done]);
      throw saveError(error, bodyWrites);
    } finally {
      if (this.writingStamps.get(id) === stamp) this.writingStamps.delete(id);
    }
  }

  /** Bring to Stable: the receipts stored under these keys (`storage/transfer/plan.ts`). */
  async transferReceipts(keys: string[]): Promise<Map<string, Receipt>> {
    const tx = this.db.transaction('transfers', 'readonly');
    const rows = await Promise.all(keys.map((key) => tx.store.get(receiptKey(key))));
    await tx.done;
    const found = new Map<string, Receipt>();
    rows.forEach((row, index) => {
      if (isReceipt(row) && row.key === keys[index]) found.set(keys[index]!, row);
    });
    return found;
  }

  /**
   * A diagram brought from Preview and its receipt, in one transaction: both are stored or neither.
   * Its id must still be free (another tab may have taken it since the plan); the receipt's
   * generation is raised over an earlier one under the same key, whose diagram has since gone.
   */
  async saveTransferred(document: DraftDocument, receipt: Receipt): Promise<void> {
    const id = document.metadata.id;
    const tx = this.db.transaction(['documents', 'bodies', 'originals', 'transfers'] as const, 'readwrite');
    const transfers = tx.objectStore('transfers');
    const bodyWrites: BodyWrite[] = [];
    try {
      // Each await below is an IndexedDB request answered inside this transaction, so it stays active.
      const [taken, earlier] = await Promise.all([tx.objectStore('documents').get(id), transfers.get(receiptKey(receipt.key))]);
      if (taken) throw new DocumentConflictError('changed');
      const summary = tx.objectStore('documents').put({ ...summarize(document), contentStamp: createId('s') });
      const body = putBody(tx as unknown as BodyTransaction, plainBody(document));
      bodyWrites.push(body);
      const generation = isReceipt(earlier) ? earlier.generation + 1 : 1;
      const stored = transfers.put({ ...receipt, generation }, receiptKey(receipt.key));
      await Promise.all([summary, body.settled, stored, tx.done]);
      requestPersistenceOnce();
    } catch (error) {
      try { tx.abort(); } catch { /* Already finished or aborted. */ }
      await tx.done.catch(() => {});
      throw saveError(error, bodyWrites);
    }
  }

  /** What a transfer's history became, recorded on its receipt. */
  async recordTransferredHistory(key: string, history: NonNullable<Receipt['history']>): Promise<void> {
    const tx = this.db.transaction('transfers', 'readwrite');
    const row = await tx.store.get(receiptKey(key));
    if (isReceipt(row)) await tx.store.put({ ...row, history }, receiptKey(key));
    await tx.done;
  }

  /**
   * Same write `save()` does, plus one extra step: the row is read back inside the same transaction
   * and checked — it is the write that was just made, and it parses — before the transaction is
   * allowed to commit; anything else aborts it and the original row stays exactly as it was. Scoped
   * to `load()`'s migration resave only, not the far hotter ordinary `save()` path autosave calls on
   * every edit, where the extra round trip would add cost with no evidence it's needed.
   */
  private async saveVerified(document: DraftDocument, readRow: BodyRow): Promise<void> {
    const body = plainBody(document);
    const tx = this.db.transaction(BODY_STORES, 'readwrite');
    const bodyWrites: BodyWrite[] = [];
    try {
      // Only if the row is still the one that was read: another tab may have saved real edits while
      // this one migrated, and the migrated copy of the older row must not win.
      const [current, summary] = await Promise.all([
        tx.objectStore('bodies').get(document.metadata.id),
        tx.objectStore('documents').get(document.metadata.id),
      ]);
      if (!current || !sameBody(current, readRow)) {
        await tx.done;
        return;
      }
      // The same content in its current shape: an editor holding this row isn't looking at stale work.
      const summaryPut = tx.objectStore('documents').put(withStamp(summarize(document), summary?.contentStamp));
      const write = putBody(tx, body);
      bodyWrites.push(write);
      await Promise.all([summaryPut, write.settled]);
      const written = await tx.objectStore('bodies').get(document.metadata.id);
      if (!written || !sameBody(written, body) || !isPlainBody(written) || !parseDocument(written.document).ok) {
        tx.abort();
        throw new Error(
          `Migrated record ${document.metadata.id} failed self-verification; leaving the original on disk untouched.`,
        );
      }
      await tx.done;
    } catch (error) {
      try { tx.abort(); } catch { /* Already finished or aborted. */ }
      await tx.done.catch(() => {});
      throw saveError(error, bodyWrites);
    }
    requestPersistenceOnce();
  }

  /**
   * A metadata-only edit (rename, move to a project) is a read → change → write round trip whose
   * read may decode an old encrypted row, so it can't sit inside one IndexedDB transaction. Instead
   * the write commits only if the body row is still the very one that was read — otherwise another
   * tab saved in between, and the edit is redone against that newer content rather than overwriting
   * it. The body, not the summary's `updatedAt`: a viewport-only autosave rewrites the body without
   * touching `updatedAt`. Reads via `readBody`, not `load`, so an outdated row is migrated once, by
   * this write, not twice.
   */
  private async updateMetadata(
    id: string,
    change: (metadata: DraftDocument['metadata']) => DraftDocument['metadata'],
  ): Promise<void> {
    for (let attempt = 0; attempt < METADATA_WRITE_ATTEMPTS; attempt += 1) {
      const read = await this.readBody(id);
      // Deleted (nothing to change) is fine; a body that exists but can't be read is not — reporting
      // success would leave the summary disagreeing with what the user just asked for.
      if (!read) {
        if (await this.db.get('bodies', id)) throw new Error(`[draft-canvas] ${id} could not be read; its details were not changed.`);
        return;
      }
      const { document } = read;
      const next = { ...document, metadata: change({ ...document.metadata, updatedAt: Date.now() }) };
      const bodyWrites: BodyWrite[] = [];
      const tx = this.db.transaction(BODY_STORES, 'readwrite');
      try {
        const body = plainBody(next);
        const [summary, current] = await Promise.all([
          tx.objectStore('documents').get(id),
          tx.objectStore('bodies').get(id),
        ]);
        // Deleted meanwhile: nothing to rename, and writing would resurrect it.
        if (!summary || !current) {
          await tx.done;
          return;
        }
        if (sameBody(current, read.row)) {
          const summaryPut = tx.objectStore('documents').put(withStamp(summarize(next), summary.contentStamp));
          const write = putBody(tx, body);
          bodyWrites.push(write);
          await Promise.all([summaryPut, write.settled, tx.done]);
          return;
        }
        await tx.done;
      } catch (error) {
        try { tx.abort(); } catch { /* Already finished or aborted. */ }
        await tx.done.catch(() => {});
        throw saveError(error, bodyWrites);
      }
    }
    throw new Error(`[draft-canvas] ${id} kept changing in another tab; the change was not saved.`);
  }

  /**
   * How many copies from before 2.0 are kept, their stored size, and how many of them were
   * encrypted by the build that wrote them. Read as stored: nothing is decrypted to count it.
   */
  async originalsSummary(): Promise<OriginalsSummary> {
    const kept = await this.db.getAll('originals');
    let bytes = 0;
    let encrypted = 0;
    for (const original of kept) {
      bytes += storedSize(original.row);
      if (isEncryptedBody(original.row)) encrypted += 1;
    }
    return { count: kept.length, bytes, encrypted };
  }

  /**
   * Every kept copy's diagram exactly as its 1.x build wrote it, never migrated. An encrypted one is
   * decrypted here, in memory, with the key that build left (outside any transaction), and the
   * plaintext is handed to the caller only: nothing new is stored. One that cannot be read (no key,
   * damaged) is returned without a document, so a download can say so.
   */
  async readOriginals(): Promise<KeptOriginal[]> {
    const tx = this.db.transaction('originals', 'readonly');
    const [keys, values] = await Promise.all([tx.store.getAllKeys(), tx.store.getAll(), tx.done]);
    const result: KeptOriginal[] = [];
    let key: CryptoKey | null | undefined;
    for (let index = 0; index < values.length; index += 1) {
      const original = values[index]!;
      const { row } = original;
      let document: unknown = null;
      if (isEncryptedBody(row)) {
        key ??= await getMasterKey().catch(() => null);
        if (key) document = await decryptDocument(row, key).catch(() => null);
      } else if (isRecord(row) && 'document' in row) {
        document = row.document;
      }
      result.push({ key: keys[index]!, docId: original.docId, keptAt: original.keptAt, encrypted: isEncryptedBody(row), document });
    }
    return result;
  }

  /** Removes every kept copy from before 2.0. Never the key store: an encrypted row anywhere else
   *  still needs it, and a person may still go back to the build that made it. */
  async removeOriginals(): Promise<void> {
    await this.db.clear('originals');
  }

  async remove(id: string): Promise<void> {
    const tx = this.db.transaction(['documents', 'bodies', 'fileAssociations'], 'readwrite');
    await Promise.all([
      tx.objectStore('fileAssociations').delete(id),
      tx.objectStore('documents').delete(id),
      tx.objectStore('bodies').delete(id),
      tx.done,
    ]);
  }

  async rename(id: string, title: string): Promise<void> {
    // The one rule every title follows (`cleanTitle`), whichever door it came through.
    const clean = cleanTitle(title);
    await this.updateMetadata(id, (metadata) => ({ ...metadata, title: clean }));
  }

  async listProjects(): Promise<Project[]> {
    return this.db.getAll('projects');
  }

  async saveProject(project: Project): Promise<void> {
    await this.db.put('projects', project);
  }

  /**
   * Reassigns every member canvas to Unorganized before removing the
   * project row, mirroring `rename()`'s load-mutate-save shape for each one
   * so the body and the summary stay in sync exactly as
   * a title edit already does. Projects are never large enough (this is a
   * flat, un-nested grouping, not a file tree) for that per-canvas cost to
   * matter at the scale this feature targets.
   */
  async deleteProject(id: string): Promise<void> {
    const members = (await this.list()).filter((summary) => summary.projectId === id);
    // Every member gets its chance: one unreadable canvas mustn't strand the rest half-moved. The
    // project is kept (and the first failure rethrown) when any couldn't move, so none is orphaned.
    let firstFailure: unknown = null;
    for (const member of members) {
      try {
        await this.moveDocumentToProject(member.id, undefined);
      } catch (error) {
        firstFailure ??= error;
      }
    }
    if (firstFailure !== null) throw firstFailure;
    await this.db.delete('projects', id);
  }

  async moveDocumentToProject(id: string, projectId: string | undefined): Promise<void> {
    await this.updateMetadata(id, (metadata) => {
      const next = { ...metadata };
      if (projectId) next.projectId = projectId;
      else delete next.projectId;
      return next;
    });
  }

  async usage(): Promise<{ usage: number; quota: number } | null> {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
    try {
      const estimate = await navigator.storage.estimate();
      return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
    } catch {
      return null;
    }
  }
}

export interface OriginalsSummary {
  count: number;
  /** Bytes as stored: the ciphertext of an encrypted row, the JSON of a plain one. */
  bytes: number;
  /** How many were encrypted by the 1.x build that wrote them. */
  encrypted: number;
}

export interface KeptOriginal {
  key: OriginalKey;
  docId: string;
  keptAt: number;
  encrypted: boolean;
  /** The diagram as 1.x wrote it, unmigrated; null when it could not be read (no key, damaged). */
  document: unknown;
}

/** One body write through `putBody`: settled once the body and, when one was owed, its original
 *  are written; `keepingOriginal` says whether one was. */
interface BodyWrite {
  settled: Promise<void>;
  keepingOriginal: boolean;
}

/**
 * The one write that replaces a `bodies` row. `save`, `saveVerified` and `updateMetadata` all go
 * through it; restore, import and handoff only add rows, and delete is explicit.
 *
 * 2.x never replaces a 1.x row without keeping its exact stored value: both happen in this
 * transaction or neither does. So, on the transaction the caller opened:
 *  1. the stored row is read first (`bodies.get`, queued before the put, so it answers with the row
 *     as it was);
 *  2. the new row is put;
 *  3. in that read's own success event — no await in between, so the transaction cannot have gone
 *     inactive — the read row is added to `originals` when it is in a 1.x format.
 * A failure of any of them (a full disk, most likely) aborts the transaction: the body stays as it
 * was, and the save fails with `OriginalNotKeptError`. Nothing async happens in the transaction:
 * no hashing and no decryption — encrypted and legacy rows are v1 by construction, and a plain row's
 * format is read straight off it.
 *
 * `originals.add` never replaces. A key already taken is compared with this row: the same row is
 * already kept; a different one is kept under `[docId, rowIdentity, n]`.
 */
function putBody(tx: BodyTransaction, body: PlainBody): BodyWrite {
  const bodies = rawStore(tx.objectStore('bodies'));
  const originals = rawStore(tx.objectStore('originals'));
  const write: BodyWrite = { settled: Promise.resolve(), keepingOriginal: false };
  const stored = bodies.get(body.id);
  // Thrown here, synchronously, like any put: the caller aborts what it already queued.
  const put = bodies.put(body);
  write.settled = new Promise<void>((resolve, reject) => {
    let pending = 2;
    const done = () => {
      pending -= 1;
      if (pending === 0) resolve();
    };
    stored.addEventListener('error', () => reject(stored.error ?? new DOMException('Read failed', 'AbortError')));
    stored.addEventListener('success', () => {
      const row = stored.result as BodyRow | undefined;
      if (!row || !keepsOriginal(row)) {
        done();
        return;
      }
      write.keepingOriginal = true;
      try {
        keepOriginal(originals, row, done, reject);
      } catch (error) {
        // A synchronous refusal (a clone error) must not leave the body put to commit alone.
        try { tx.abort(); } catch { /* Already aborting. */ }
        reject(error);
      }
    });
    put.addEventListener('success', done);
    put.addEventListener('error', () => reject(put.error ?? new DOMException('Write failed', 'AbortError')));
  });
  return write;
}

/** The plain `IDBObjectStore` behind idb's wrapper, whose requests take event listeners: an error
 *  can then be stopped from aborting the transaction. Unwrapped until it is the real one, since a
 *  wrapper can itself be wrapped (a spy put on the database in tests does that). */
function rawStore(store: object): IDBObjectStore {
  const peel = unwrap as unknown as (value: object) => object | undefined;
  let raw = store;
  for (let next = peel(raw); next; next = peel(raw)) raw = next;
  return raw as IDBObjectStore;
}

/** Adds `row` to `originals` under its identity, or beside a different row already kept there. */
function keepOriginal(originals: IDBObjectStore, row: BodyRow, done: () => void, fail: (error: unknown) => void): void {
  const identity = rowIdentity(row);
  const value: OriginalRow = { docId: row.id, keptAt: Date.now(), row };
  const add = originals.add(value, [row.id, identity]);
  add.addEventListener('success', done);
  add.addEventListener('error', (event) => {
    if (add.error?.name !== 'ConstraintError') {
      fail(add.error);
      return;
    }
    // A taken key is not a failure yet: it may be this very row, kept by an earlier save that a later
    // 1.x write then put back. Stop it aborting the transaction (or reaching `tx.done`), and compare.
    event.preventDefault();
    event.stopPropagation();
    const range = IDBKeyRange.bound([row.id, identity], [row.id, identity, Infinity]);
    const kept = originals.getAll(range);
    const keys = originals.getAllKeys(range);
    const failed = (request: IDBRequest) => () => fail(request.error);
    kept.addEventListener('error', failed(kept));
    keys.addEventListener('error', failed(keys));
    // Requests answer in order, so both results are in when the second one is.
    keys.addEventListener('success', () => {
      if ((kept.result as OriginalRow[]).some((original) => sameStoredRow(original.row, row))) {
        done();
        return;
      }
      let next = 1;
      for (const key of keys.result as OriginalKey[]) if (key.length === 3) next = Math.max(next, key[2] + 1);
      const again = originals.add(value, [row.id, identity, next]);
      again.addEventListener('success', done);
      again.addEventListener('error', () => fail(again.error));
    });
  });
}

/** Whether replacing this stored row must keep it first: anything not written by 2.x. Encrypted and
 *  legacy rows are 1.x by construction; a plain row is 1.x when its document's format is. */
function keepsOriginal(row: BodyRow | undefined): boolean {
  if (!row) return false;
  if (isPlainBody(row)) return isV1Format(row.document);
  return true;
}

/** What `sameBody` compares, as a key: a plain row's stamp, an encrypted row's IV, or `'legacy'`. */
function rowIdentity(row: BodyRow): string {
  if (isPlainBody(row)) return row.stamp;
  if (isEncryptedBody(row)) return `iv:${[...row.iv].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  return 'legacy';
}

/** Structural equality of two stored rows, bytes included. Synchronous: it runs in the transaction. */
function sameStoredRow(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b) || isArrayBuffer(a) || isArrayBuffer(b)) {
    const bytesA = bytesOf(a);
    const bytesB = bytesOf(b);
    if (!bytesA || !bytesB || bytesA.length !== bytesB.length) return false;
    return bytesA.every((byte, index) => byte === bytesB[index]);
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => Object.hasOwn(b, key) && sameStoredRow((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

function isArrayBuffer(value: unknown): value is ArrayBuffer {
  return Object.prototype.toString.call(value) === '[object ArrayBuffer]';
}

function bytesOf(value: unknown): Uint8Array | null {
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (isArrayBuffer(value)) return new Uint8Array(value);
  return null;
}

function storedSize(row: BodyRow): number {
  if (isEncryptedBody(row)) return row.ciphertext.byteLength + row.iv.byteLength;
  try {
    return new TextEncoder().encode(JSON.stringify(row)).byteLength;
  } catch {
    return 0;
  }
}

/** What a failed body write throws. A write that was keeping an original says so, whatever broke:
 *  nothing was saved, and the person is told it was to keep the copy from before 2.0. */
function saveError(error: unknown, writes: BodyWrite[]): unknown {
  if (error instanceof DocumentConflictError) return error;
  if (writes.some((write) => write.keepingOriginal)) return new OriginalNotKeptError(error);
  if (isQuotaError(error)) return new QuotaExceededError(error);
  return error;
}

function withStamp(summary: DraftSummary, stamp: string | undefined): DraftSummary {
  return stamp === undefined ? summary : { ...summary, contentStamp: stamp };
}

function requestPersistenceOnce(): void {
  if (persistenceRequested) return;
  persistenceRequested = true;
  requestPersistentStorage();
}

/** Whether a stored diagram, as written, carries a creation or edit date no diagram can have. */
function isMisdated(rawDocument: unknown): boolean {
  const metadata = isRecord(rawDocument) && isRecord(rawDocument.metadata) ? rawDocument.metadata : null;
  if (!metadata) return false;
  const ahead = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && !isPlausibleDate(value);
  return ahead(metadata.createdAt) || ahead(metadata.updatedAt);
}

/** Whether two reads of a `bodies` row are the same write. A plain row carries a fresh stamp per
 *  write and an encrypted one a fresh IV, so an unchanged stamp or IV means an unchanged row. A
 *  legacy row has neither and can only ever be replaced by a stamped or encrypted row, so two legacy
 *  reads are the same write; a pair of different shapes never is. */
function sameBody(a: BodyRow, b: BodyRow): boolean {
  if (isPlainBody(a) && isPlainBody(b)) return a.stamp === b.stamp;
  if (isEncryptedBody(a) && isEncryptedBody(b)) {
    return a.iv.length === b.iv.length && a.iv.every((byte, i) => byte === b.iv[i]);
  }
  return isLegacyBody(a) && isLegacyBody(b);
}

/** Where a transfer's receipt is kept in `transfers`. */
const receiptKey = (key: string) => `receipt:${key}`;

function isReceipt(value: unknown): value is Receipt {
  if (!isRecord(value)) return false;
  const { key, generation, destinationId, at, history } = value;
  if (typeof key !== 'string' || typeof destinationId !== 'string' || typeof at !== 'number') return false;
  if (typeof generation !== 'number' || !Number.isInteger(generation) || generation < 1) return false;
  if (history === undefined) return true;
  return isRecord(history) && typeof history.key === 'string' && typeof history.repoId === 'string' && typeof history.at === 'number';
}
