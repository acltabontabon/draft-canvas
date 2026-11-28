/**
 * What this device keeps of a diagram's connected sources, in an IndexedDB database of its own
 * (`draft-canvas-sources`): the folder each is kept to, the revision last seen, the last snapshots,
 * and what the person decided about what was found. None of it is ever in the diagram's file.
 *
 * Everything is kept under the diagram's id and the source's id together. A copy of a diagram has
 * another id, so it lists the same sources by name and has nothing here until it is connected
 * itself; removing a diagram removes all of this for it (`removeDiagramSources`).
 *
 * Each source also has a key, made at random when it is connected and kept here and nowhere else
 * (`sourceKey`). A run is handed it, so the digest a snapshot carries of the files it read
 * (`revision.content`) is keyed: whoever has only the snapshot cannot use it to test a guess at a
 * file's text. The key is no part of a snapshot, so exporting one never exports it; it is never in
 * the diagram, never shown, and goes when the source is forgotten.
 *
 * Bounded: `SNAPSHOTS_KEPT` snapshots a source (the latest and the one before it), none over
 * `MAX_SNAPSHOT_BYTES`, `MAX_TOTAL_BYTES` of snapshots over every source (the oldest are let go
 * first, a source's earlier one before anyone's latest), and `MAX_DECISIONS` decisions a source.
 *
 * Every read tolerates a missing or blocked database, and whatever is read is held to its contract
 * again: a snapshot through `parseSnapshot`, a scope through `normalizeScope`. A record another
 * build or another tab wrote never reaches the editor unchecked.
 */

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { checkedSourceId, COMMIT, DISCOVERY_LIMITS, parseSnapshot, snapshotText, type ParseResult, type Snapshot } from '../discovery/contract';
import { normalizeScope } from '../discovery/reader';
import { LIMITS } from '../document/limits';
import { isRecord } from '../lib/isRecord';

const SOURCES_DB_NAME = 'draft-canvas-sources';
const SOURCES_DB_VERSION = 1;

/** The latest snapshot of a source, and the one before it. */
export const SNAPSHOTS_KEPT = 2;
/** The most one snapshot may be, as written: what a snapshot read from a file may be. */
export const MAX_SNAPSHOT_BYTES = DISCOVERY_LIMITS.bytes;
/** The most all snapshots on this device may be together. */
export const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
/** Decisions kept for one source, and how long a key and a value may be. */
export const MAX_DECISIONS = 2_000;
export const MAX_DECISION_KEY = 128;
export const MAX_DECISION_BYTES = 4 * 1024;

/** What a person decided about something a snapshot found. The shape is the next slice's; here it is a value kept under a key. */
export type Decision = string | number | boolean | null | { readonly [key: string]: Decision } | readonly Decision[];

/** What is kept of one source, apart from its snapshots. */
export interface SourceRecord {
  diagramId: string;
  sourceId: string;
  /** The folder of the source to keep to; `''` for all of it. */
  scope: string;
  /** The revision the last run saw. */
  revision?: { commit?: string };
  decisions: Record<string, Decision>;
  updatedAt: number;
}

/** A record as it is stored: with the source's key, which no reader of a record is given. */
interface StoredRecord extends SourceRecord {
  key?: string;
}

/** A key as this file makes one: 32 random bytes, in hex. Nothing else is taken for one. */
const KEY = /^[0-9a-f]{64}$/;

interface SnapshotRow {
  diagramId: string;
  sourceId: string;
  /** 0 is the latest, 1 the one before it. */
  slot: number;
  /** `snapshotText`: the snapshot exactly as it would be written to a file. */
  text: string;
  bytes: number;
  savedAt: number;
}

interface SourcesDb extends DBSchema {
  sources: { key: [string, string]; value: StoredRecord };
  snapshots: { key: [string, string, number]; value: SnapshotRow };
  /** The browser's handle to a picked folder (`browserAccess.ts`). Never present on the desktop. */
  folders: { key: [string, string]; value: { diagramId: string; sourceId: string; handle: unknown; name: string } };
}

let opening: Promise<IDBPDatabase<SourcesDb> | null> | null = null;

function database(): Promise<IDBPDatabase<SourcesDb> | null> {
  opening ??= openDB<SourcesDb>(SOURCES_DB_NAME, SOURCES_DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('sources')) db.createObjectStore('sources', { keyPath: ['diagramId', 'sourceId'] });
      if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: ['diagramId', 'sourceId', 'slot'] });
      if (!db.objectStoreNames.contains('folders')) db.createObjectStore('folders', { keyPath: ['diagramId', 'sourceId'] });
    },
  }).catch(() => {
    opening = null;
    return null;
  });
  return opening;
}

/** Forgets the open database, so a test that swaps `indexedDB` starts from an empty one. */
export function __resetSourcesDbForTests(): void {
  opening = null;
  sessionKeys.clear();
}

/** A diagram's id as a key: bounded, with nothing hidden in it. The same rule a source's id is held to. */
export function checkedDiagramId(value: unknown): string | null {
  const id = checkedSourceId(value);
  return id !== null && id.length <= LIMITS.maxIdLength ? id : null;
}

const pair = (diagramId: string, sourceId: string): [string, string] | null => {
  const diagram = checkedDiagramId(diagramId);
  const source = checkedSourceId(sourceId);
  return diagram === null || source === null ? null : [diagram, source];
};

/** Every key of one diagram: arrays compare element by element, and an array sorts after any string. */
const ofDiagram = (diagramId: string): IDBKeyRange => IDBKeyRange.bound([diagramId], [diagramId, []]);
const ofSource = (diagramId: string, sourceId: string): IDBKeyRange => IDBKeyRange.bound([diagramId, sourceId], [diagramId, sourceId, []]);

const byteLength = (text: string): number => new TextEncoder().encode(text).byteLength;

/** A value that is plain JSON and small, or `undefined`. */
function decisionOf(raw: unknown): Decision | undefined {
  let text: string | undefined;
  try {
    text = JSON.stringify(raw);
  } catch {
    return undefined;
  }
  if (text === undefined || text.length > MAX_DECISION_BYTES) return undefined;
  return JSON.parse(text) as Decision;
}

/** A stored record made safe to use, key and all, or `null` when it is not one. */
function storedOf(raw: unknown): StoredRecord | null {
  const record = recordOf(raw);
  if (!record) return null;
  const key = (raw as { key?: unknown }).key;
  return typeof key === 'string' && KEY.test(key) ? { ...record, key } : record;
}

/** A stored record as it is handed out: checked, and without the source's key. */
function recordOf(raw: unknown): SourceRecord | null {
  if (!isRecord(raw)) return null;
  const key = pair(raw.diagramId as string, raw.sourceId as string);
  if (!key) return null;
  const scope = typeof raw.scope === 'string' ? (normalizeScope(raw.scope) ?? '') : '';
  const decisions: Record<string, Decision> = {};
  if (isRecord(raw.decisions)) {
    for (const [name, value] of Object.entries(raw.decisions).slice(0, MAX_DECISIONS)) {
      const kept = name.length > 0 && name.length <= MAX_DECISION_KEY ? decisionOf(value) : undefined;
      if (kept !== undefined) decisions[name] = kept;
    }
  }
  const commit = isRecord(raw.revision) && typeof raw.revision.commit === 'string' && COMMIT.test(raw.revision.commit) ? raw.revision.commit : undefined;
  return {
    diagramId: key[0],
    sourceId: key[1],
    scope,
    ...(commit === undefined ? {} : { revision: { commit } }),
    decisions,
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
  };
}

const blank = (diagramId: string, sourceId: string): StoredRecord => ({ diagramId, sourceId, scope: '', decisions: {}, updatedAt: 0 });

/** What is kept of a source, or `null` when nothing is. */
export async function readSource(diagramId: string, sourceId: string): Promise<SourceRecord | null> {
  const key = pair(diagramId, sourceId);
  if (!key) return null;
  try {
    return recordOf(await (await database())?.get('sources', key));
  } catch {
    return null;
  }
}

/** Changes what is kept of a source, making the record when there is none. `false` when it could not be kept. */
async function change(diagramId: string, sourceId: string, edit: (record: StoredRecord) => void, now: number): Promise<boolean> {
  const key = pair(diagramId, sourceId);
  if (!key) return false;
  try {
    const db = await database();
    if (!db) return false;
    const tx = db.transaction('sources', 'readwrite');
    const record = storedOf(await tx.store.get(key)) ?? blank(key[0], key[1]);
    edit(record);
    record.updatedAt = now;
    await tx.store.put(record);
    await tx.done;
    return true;
  } catch {
    return false;
  }
}

/** Keys made this session for sources whose record could not be kept: a run is keyed all the same. */
const sessionKeys = new Map<string, string>();

function newKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

/**
 * The key of one connected source: the one it has, or a new random one, made and kept the first
 * time it is asked for (when the source is connected, or before its first run). For `discover`'s
 * `key` and nothing else: it is not handed to the interface, written to the diagram, or put in
 * anything that is exported. `null` only for ids that are not ids.
 */
export async function sourceKey(diagramId: string, sourceId: string): Promise<string | null> {
  const pairKey = pair(diagramId, sourceId);
  if (!pairKey) return null;
  const session = JSON.stringify(pairKey);
  let made: string | undefined;
  try {
    const db = await database();
    if (db) {
      const tx = db.transaction('sources', 'readwrite');
      const record = storedOf(await tx.store.get(pairKey)) ?? blank(pairKey[0], pairKey[1]);
      if (record.key === undefined) {
        record.key = sessionKeys.get(session) ?? newKey();
        await tx.store.put(record);
      }
      made = record.key;
      await tx.done;
    }
  } catch {
    // No storage: the key lasts as long as this page does.
  }
  if (made === undefined) {
    made = sessionKeys.get(session) ?? newKey();
    sessionKeys.set(session, made);
  } else sessionKeys.delete(session);
  return made;
}

export function writeScope(diagramId: string, sourceId: string, scope: string, now = Date.now()): Promise<boolean> {
  const normal = normalizeScope(scope);
  if (normal === null) return Promise.resolve(false);
  return change(diagramId, sourceId, (record) => void (record.scope = normal), now);
}

export function writeRevision(diagramId: string, sourceId: string, revision: { commit?: string }, now = Date.now()): Promise<boolean> {
  const commit = typeof revision.commit === 'string' && COMMIT.test(revision.commit) ? revision.commit : undefined;
  return change(
    diagramId,
    sourceId,
    (record) => {
      if (commit === undefined) delete record.revision;
      else record.revision = { commit };
    },
    now,
  );
}

/** Keeps `value` under `key` for a source, or lets the key go when `value` is `undefined`. */
export function writeDecision(diagramId: string, sourceId: string, key: string, value: Decision | undefined, now = Date.now()): Promise<boolean> {
  if (key.length === 0 || key.length > MAX_DECISION_KEY) return Promise.resolve(false);
  const kept = value === undefined ? undefined : decisionOf(value);
  if (value !== undefined && kept === undefined) return Promise.resolve(false);
  let fits = true;
  return change(
    diagramId,
    sourceId,
    (record) => {
      if (kept === undefined) delete record.decisions[key];
      else if (key in record.decisions || Object.keys(record.decisions).length < MAX_DECISIONS) record.decisions[key] = kept;
      else fits = false;
    },
    now,
  ).then((kept) => kept && fits);
}

/**
 * Keeps `snapshot` as a source's latest; the one that was latest becomes the one before it, and the
 * one before that is let go. `false` when it was not kept: too large, or no storage. Other sources'
 * oldest snapshots are let go when the device's total is over its cap.
 */
export async function saveSnapshot(diagramId: string, sourceId: string, snapshot: Snapshot, now = Date.now()): Promise<boolean> {
  const key = pair(diagramId, sourceId);
  // Two connections are two sources: a snapshot is kept only for the source it is of.
  if (!key || snapshot.source.id !== key[1]) return false;
  const text = snapshotText(snapshot);
  const bytes = byteLength(text);
  if (bytes > MAX_SNAPSHOT_BYTES) return false;
  try {
    const db = await database();
    if (!db) return false;
    const tx = db.transaction('snapshots', 'readwrite');
    const latest = await tx.store.get([key[0], key[1], 0]);
    for (const slot of await tx.store.getAllKeys(ofSource(key[0], key[1]))) await tx.store.delete(slot);
    if (latest && SNAPSHOTS_KEPT > 1) await tx.store.put({ ...latest, slot: 1 });
    await tx.store.put({ diagramId: key[0], sourceId: key[1], slot: 0, text, bytes, savedAt: now });
    // Over the device's cap: earlier snapshots go first, oldest first, then others' latest. Never
    // the one just kept.
    const rows = (await tx.store.getAll()).filter((row) => !(row.diagramId === key[0] && row.sourceId === key[1] && row.slot === 0));
    let total = bytes + rows.reduce((sum, row) => sum + (Number.isFinite(row.bytes) ? row.bytes : 0), 0);
    rows.sort((a, b) => b.slot - a.slot || a.savedAt - b.savedAt);
    for (const row of rows) {
      if (total <= MAX_TOTAL_BYTES) break;
      await tx.store.delete([row.diagramId, row.sourceId, row.slot]);
      total -= row.bytes;
    }
    await tx.done;
    return true;
  } catch {
    return false;
  }
}

/** A stored snapshot, parsed again. One that no longer passes, or is of another source, is not returned. */
function snapshotOf(row: SnapshotRow | undefined, sourceId: string): Snapshot | undefined {
  if (!row || typeof row.text !== 'string' || row.text.length > MAX_SNAPSHOT_BYTES) return undefined;
  const parsed = importSnapshot(row.text);
  return parsed.ok && parsed.snapshot.source.id === sourceId ? parsed.snapshot : undefined;
}

export async function readSnapshots(diagramId: string, sourceId: string): Promise<{ latest?: Snapshot; previous?: Snapshot }> {
  const key = pair(diagramId, sourceId);
  if (!key) return {};
  try {
    const db = await database();
    if (!db) return {};
    const latest = snapshotOf(await db.get('snapshots', [key[0], key[1], 0]), key[1]);
    const previous = snapshotOf(await db.get('snapshots', [key[0], key[1], 1]), key[1]);
    return { ...(latest ? { latest } : {}), ...(previous ? { previous } : {}) };
  } catch {
    return {};
  }
}

/** A snapshot from a file's text: bounded before it is parsed, then `parseSnapshot`, which refuses anything that is not one. */
export function importSnapshot(text: string): ParseResult {
  if (text.length > MAX_SNAPSHOT_BYTES) return { ok: false, error: 'The snapshot is too large.' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'The snapshot is not JSON.' };
  }
  return parseSnapshot(raw);
}

/** The bytes a snapshot is written to a file as. Nothing here writes one: that is the caller's, when the person asks. */
export function exportSnapshot(snapshot: Snapshot): Uint8Array {
  return new TextEncoder().encode(snapshotText(snapshot));
}

/** The browser's handle to the folder picked for a source, with the folder's own name. */
export async function readFolder(diagramId: string, sourceId: string): Promise<{ handle: unknown; name: string } | null> {
  const key = pair(diagramId, sourceId);
  if (!key) return null;
  try {
    const row = await (await database())?.get('folders', key);
    return row && typeof row.name === 'string' ? { handle: row.handle, name: row.name } : null;
  } catch {
    return null;
  }
}

export async function writeFolder(diagramId: string, sourceId: string, handle: unknown, name: string): Promise<boolean> {
  const key = pair(diagramId, sourceId);
  if (!key) return false;
  try {
    const db = await database();
    if (!db) return false;
    await db.put('folders', { diagramId: key[0], sourceId: key[1], handle, name });
    return true;
  } catch {
    return false;
  }
}

/** Lets go of everything kept for one source: its folder, its snapshots, its decisions. */
export async function removeSource(diagramId: string, sourceId: string): Promise<void> {
  const key = pair(diagramId, sourceId);
  if (!key) return;
  sessionKeys.delete(JSON.stringify(key));
  try {
    const db = await database();
    if (!db) return;
    const tx = db.transaction(['sources', 'snapshots', 'folders'], 'readwrite');
    await tx.objectStore('sources').delete(key);
    await tx.objectStore('folders').delete(key);
    await tx.objectStore('snapshots').delete(ofSource(key[0], key[1]));
    await tx.done;
  } catch {
    // Nothing to remove it from.
  }
}

/** Lets go of everything kept for every source of a diagram: what removing the diagram calls. */
export async function removeDiagramSources(diagramId: string): Promise<void> {
  const diagram = checkedDiagramId(diagramId);
  if (diagram === null) return;
  for (const held of [...sessionKeys.keys()]) if ((JSON.parse(held) as [string, string])[0] === diagram) sessionKeys.delete(held);
  try {
    const db = await database();
    if (!db) return;
    const tx = db.transaction(['sources', 'snapshots', 'folders'], 'readwrite');
    for (const name of ['sources', 'snapshots', 'folders'] as const) await tx.objectStore(name).delete(ofDiagram(diagram));
    await tx.done;
  } catch {
    // Nothing to remove it from.
  }
}

/**
 * The same document under a new key: on the desktop, a draft saved to a file, or a file the app
 * renamed or moved. Everything kept for it goes with it, in place of anything the new key had.
 */
export async function moveDiagramSources(from: string, to: string): Promise<void> {
  const [before, after] = [checkedDiagramId(from), checkedDiagramId(to)];
  if (before === null || after === null || before === after) return;
  for (const held of [...sessionKeys.keys()]) {
    const [diagram, source] = JSON.parse(held) as [string, string];
    if (diagram !== before) continue;
    sessionKeys.set(JSON.stringify([after, source]), sessionKeys.get(held)!);
    sessionKeys.delete(held);
  }
  try {
    const db = await database();
    if (!db) return;
    const tx = db.transaction(['sources', 'snapshots', 'folders'], 'readwrite');
    for (const name of ['sources', 'snapshots', 'folders'] as const) {
      const store = tx.objectStore(name);
      const rows = await store.getAll(ofDiagram(before));
      if (rows.length === 0) continue;
      await store.delete(ofDiagram(after));
      await store.delete(ofDiagram(before));
      for (const row of rows) await store.put({ ...row, diagramId: after } as never);
    }
    await tx.done;
  } catch {
    // Not moved: the document reads as one with nothing kept, and can be connected again.
  }
}

/** The sources this device keeps anything for, of one diagram. */
export async function listSources(diagramId: string): Promise<SourceRecord[]> {
  const diagram = checkedDiagramId(diagramId);
  if (diagram === null) return [];
  try {
    const rows = (await (await database())?.getAll('sources', ofDiagram(diagram))) ?? [];
    return rows.map(recordOf).filter((record): record is SourceRecord => record !== null);
  } catch {
    return [];
  }
}
