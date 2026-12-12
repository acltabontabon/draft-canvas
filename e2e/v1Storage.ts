import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

/**
 * Browser storage as a 1.x build left it, written and read past the app.
 *
 * Seeding happens on a page of the same origin that is not the app (a source file Vite serves as
 * text), so nothing opens `draft-canvas` at v5 before the 1.x rows are in. The database is made the
 * way 1.10–1.22 made it: version 4, its five stores.
 */

/** A same-origin page with no app on it. */
export const QUIET_PAGE = '/src/product.ts';

const FIXTURES = join(process.cwd(), 'tests', 'fixtures', 'v1-files');

/** A 1.x diagram (a real 1.x file) under a new id and title. */
export function v1Document(file: string, id: string, title: string): Record<string, unknown> {
  const raw = JSON.parse(readFileSync(join(FIXTURES, file), 'utf8')) as Record<string, unknown>;
  return { ...raw, metadata: { ...(raw.metadata as Record<string, unknown>), id, title, createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000 } };
}

export interface SeedRow {
  /** The `bodies` row. `encrypt: true` stores it the way 1.0–1.11 did, with that build's own code. */
  document: Record<string, unknown>;
  encrypt?: boolean;
  stamp?: string;
}

/** Writes 1.x rows (and their summaries) into a 1.x-shaped database. Must run before the app opens storage. */
export async function seedV1(page: Page, rows: SeedRow[]): Promise<void> {
  await page.goto(QUIET_PAGE);
  await page.evaluate(async (seed) => {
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
    const bodies: unknown[] = [];
    for (const { document, encrypt, stamp } of seed) {
      const metadata = document.metadata as { id: string; title: string; createdAt: number; updatedAt: number };
      let body: unknown = { id: metadata.id, storageVersion: 2, stamp: stamp ?? `b_v1_${metadata.id}`, document };
      if (encrypt) {
        // The very code 1.0–1.11 encrypted with, and the key store it left behind.
        const keyStorePath: string = '/src/crypto/keyStore.ts';
        const cipherPath: string = '/src/crypto/documentCipher.ts';
        const keyStore = (await import(/* @vite-ignore */ keyStorePath)) as { getOrCreateMasterKey: () => Promise<CryptoKey> };
        const cipher = (await import(/* @vite-ignore */ cipherPath)) as { encryptDocument: (document: unknown, key: CryptoKey) => Promise<unknown> };
        body = await cipher.encryptDocument(document, await keyStore.getOrCreateMasterKey());
      }
      bodies.push(body);
      const summary = { id: metadata.id, title: metadata.title, createdAt: metadata.createdAt, updatedAt: metadata.updatedAt, nodeCount: 1, edgeCount: 0, contentStamp: `s_v1_${metadata.id}` };
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['documents', 'bodies'], 'readwrite');
        tx.objectStore('documents').put(summary);
        tx.objectStore('bodies').put(body);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
    db.close();
  }, rows);
}

export interface StoredSnapshot {
  version: number;
  /** Each row as JSON, bytes as hex: two snapshots are byte-identical when their strings are. */
  bodies: Record<string, string>;
  originals: { key: unknown; docId: string; row: string }[];
}

/** Every body and kept original, serialised with bytes spelled out, read past the app. */
export async function snapshot(page: Page): Promise<StoredSnapshot> {
  return page.evaluate(async () => {
    const encode = (value: unknown): string =>
      JSON.stringify(value, (_key, inner: unknown) => {
        if (inner instanceof ArrayBuffer) inner = new Uint8Array(inner);
        if (ArrayBuffer.isView(inner)) {
          const bytes = new Uint8Array(inner.buffer, inner.byteOffset, inner.byteLength);
          return `bytes:${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
        }
        return inner;
      });
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('draft-canvas');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const all = (store: string) =>
      new Promise<{ keys: IDBValidKey[]; values: unknown[] }>((resolve, reject) => {
        if (!db.objectStoreNames.contains(store)) return resolve({ keys: [], values: [] });
        const tx = db.transaction(store, 'readonly');
        const keys = tx.objectStore(store).getAllKeys();
        const values = tx.objectStore(store).getAll();
        tx.oncomplete = () => resolve({ keys: keys.result, values: values.result });
        tx.onerror = () => reject(tx.error);
      });
    const bodies = await all('bodies');
    const originals = await all('originals');
    const version = db.version;
    db.close();
    return {
      version,
      bodies: Object.fromEntries(bodies.values.map((row) => [(row as { id: string }).id, encode(row)])),
      originals: originals.values.map((value, index) => {
        const original = value as { docId: string; row: unknown };
        return { key: originals.keys[index], docId: original.docId, row: encode(original.row) };
      }),
    };
  });
}

/** Whether the body of `id` is still a 1.x row (encrypted, legacy, or plain at v34 or before). */
export function isV1Body(row: string | undefined): boolean {
  if (!row) return false;
  const parsed = JSON.parse(row) as { ciphertext?: unknown; storageVersion?: number; document?: { version?: number } };
  if (parsed.ciphertext) return true;
  const version = parsed.document?.version;
  return version === undefined || version <= 34;
}

/**
 * The invariant: a body still in its 1.x form has no original kept yet, and one 2.x replaced has
 * exactly one, equal to the 1.x row. Holds after anything, a crash included.
 */
export function consistent(before: string, after: StoredSnapshot, id: string): boolean {
  const kept = after.originals.filter((original) => original.docId === id);
  if (after.bodies[id] === before) return kept.length === 0;
  return !isV1Body(after.bodies[id]) && kept.length === 1 && kept[0]!.row === before;
}
