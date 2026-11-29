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
 * again: a snapshot through `parseSnapshot`, a scope through `folderOf` (one that is not a folder
 * of the source is said to be lost, never widened to all of it). A record another build or
 * another tab wrote never reaches the editor unchecked.
 */

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { checkedPath, checkedSourceId, COMMIT, DISCOVERY_LIMITS, parseSnapshot, snapshotText, type ParseResult, type Ref, type Snapshot } from '../discovery/contract';
import { LISTING_TOKEN, normalizeScope } from '../discovery/reader';
import { utf8Length } from '../discovery/refusals';
import { LIMITS } from '../document/limits';
import { isRecord } from '../lib/isRecord';
import type { Awareness, Freshness, IdentitySignal, Relocated, Subject } from '../living/contract';

const SOURCES_DB_NAME = 'draft-canvas-sources';
const SOURCES_DB_VERSION = 3;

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

/**
 * Baselines a source keeps, one for each line of work its folder has been compared on (a branch,
 * a detached commit, no repository): returning to a branch finds what was reviewed there as it was.
 * The least recently kept goes first.
 */
export const BASELINE_CONTEXTS = 4;
/** The most all baselines on this device may be together; the oldest kept go first. */
export const MAX_BASELINE_BYTES = 64 * 1024 * 1024;
/** Quiet resolutions one baseline carries. */
export const MAX_MOVES = 2_000;

/**
 * Which line of work a baseline was kept for: a context token from the shell, `none` for a folder
 * with no repository, `unknown` where nobody can tell (a browser, a snapshot brought in).
 */
export const CONTEXT = /^(?:[0-9a-f]{32}|none|unknown)$/;

/**
 * What a source was last reviewed as, on one line of work. The comparison's earlier side: records
 * are what the current reading says differently from this. Never advanced by a reading alone.
 *
 * - `first-read`: the first complete reading, after every reference was checked against it.
 * - `held`: a snapshot this device already held when Living Architecture first looked.
 * - `carried`: carried over from another line of work at the same commit, or by "Compare on this
 *   branch"; `settled` once this branch has been compared with nothing waiting.
 * - `reviewed`: the person's own review left nothing waiting.
 */
export interface Baseline {
  context: string;
  origin: 'first-read' | 'held' | 'carried' | 'reviewed';
  settled?: true;
  /** When it was kept (ms since the epoch). */
  at: number;
  snapshot: Snapshot;
  /** The tokens the reader gave the files that were read, by path: how a file that moved unchanged is known. */
  files: readonly (readonly [string, string])[];
  /** References this device resolved quietly against it, which the file still cites the old way. */
  moves: readonly Relocated[];
}

/** A baseline without its snapshot: what choosing one needs. */
export type BaselineInfo = Omit<Baseline, 'snapshot' | 'files' | 'moves'> & { commit?: string };

/** What a person decided about something a snapshot found. The shape is the next slice's; here it is a value kept under a key. */
export type Decision = string | number | boolean | null | { readonly [key: string]: Decision } | readonly Decision[];

/** What is kept of one source, apart from its snapshots. */
export interface SourceRecord {
  diagramId: string;
  sourceId: string;
  /** The folder of the source to keep to; `''` for all of it. */
  scope: string;
  /**
   * The folder that was stored is not one (a record written by something else, or damaged): which
   * folder the source is kept to is not known. Never read as "all of it", which would be wider
   * than what the person chose: whoever runs the source asks again.
   */
  scopeLost?: true;
  /** The revision the last run saw. */
  revision?: { commit?: string };
  decisions: Record<string, Decision>;
  /** What the last reading said of this source for this diagram, for a library tile. */
  awareness?: Awareness;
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

interface BaselineRow {
  diagramId: string;
  sourceId: string;
  context: string;
  origin: Baseline['origin'];
  settled?: true;
  at: number;
  /** The snapshot's own commit, kept beside it so choosing a baseline does not parse every one. */
  commit?: string;
  /** `snapshotText` of the baseline's snapshot. */
  text: string;
  bytes: number;
  files: unknown;
  moves: unknown;
}

interface SourcesDb extends DBSchema {
  sources: { key: [string, string]; value: StoredRecord };
  /** One row a source and line of work (`Baseline`). */
  baselines: { key: [string, string, string]; value: BaselineRow };
  snapshots: { key: [string, string, number]; value: SnapshotRow };
  /** The browser's handle to a picked folder (`browserAccess.ts`). Never present on the desktop. */
  folders: { key: [string, string]; value: { diagramId: string; sourceId: string; handle: unknown; name: string } };
  /** Which diagram each key was last used for (`claimDocument`): the id inside the document. */
  owners: { key: string; value: { key: string; diagramId: string } };
}

let opening: Promise<IDBPDatabase<SourcesDb> | null> | null = null;

function database(): Promise<IDBPDatabase<SourcesDb> | null> {
  opening ??= openDB<SourcesDb>(SOURCES_DB_NAME, SOURCES_DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('sources')) db.createObjectStore('sources', { keyPath: ['diagramId', 'sourceId'] });
      if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: ['diagramId', 'sourceId', 'slot'] });
      if (!db.objectStoreNames.contains('folders')) db.createObjectStore('folders', { keyPath: ['diagramId', 'sourceId'] });
      if (!db.objectStoreNames.contains('owners')) db.createObjectStore('owners', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('baselines')) db.createObjectStore('baselines', { keyPath: ['diagramId', 'sourceId', 'context'] });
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
  claims.clear();
  wanted.clear();
}

/** Whose each key was last said to be (`claimDocument`), until something under the key is used. */
const wanted = new Map<string, string>();
/** Claims being settled, by key: whatever reads or writes under a key waits for its claim first. */
const claims = new Map<string, Promise<void>>();

/**
 * Says which diagram a key is being used for now. On the desktop a key is a working copy (a
 * file's place), and a file can be deleted outside the app and another diagram saved in its place:
 * that diagram must find nothing of the first one's here. So the first use of a key by a diagram
 * other than the one that used it last lets go of everything under it. In a browser the key is the
 * diagram's own id and nobody calls this.
 *
 * Only noted here, at once and without touching storage: opening a diagram costs nothing. It is
 * settled by the first thing that reads or writes under the key, which waits for it (`claimed`),
 * so nothing is read from under a key before it is known whose it is.
 */
export function claimDocument(key: string, diagramId: string): void {
  const [checkedKey, owner] = [checkedDiagramId(key), checkedDiagramId(diagramId)];
  if (checkedKey !== null && owner !== null) wanted.set(checkedKey, owner);
}

/** Settles whatever was said of a key, and waits for it. Awaited before anything under the key is read or written. */
function claimed(key: string): Promise<void> {
  const owner = wanted.get(key);
  const before = claims.get(key) ?? Promise.resolve();
  if (owner === undefined) return before;
  wanted.delete(key);
  const claim = before.then(async () => {
    try {
      const db = await database();
      if (!db) return;
      const held = await db.get('owners', key);
      if (held?.diagramId === owner) return;
      if (held) await clearDiagram(db, key);
      await db.put('owners', { key, diagramId: owner });
    } catch {
      // No storage: nothing is kept, so nothing can be another diagram's.
    }
  });
  claims.set(key, claim);
  return claim;
}

async function clearDiagram(db: IDBPDatabase<SourcesDb>, diagram: string): Promise<void> {
  const tx = db.transaction(['sources', 'snapshots', 'folders', 'baselines', 'owners'], 'readwrite');
  for (const name of ['sources', 'snapshots', 'folders', 'baselines'] as const) await tx.objectStore(name).delete(ofDiagram(diagram));
  await tx.objectStore('owners').delete(diagram);
  await tx.done;
  for (const held of [...sessionKeys.keys()]) if ((JSON.parse(held) as [string, string])[0] === diagram) sessionKeys.delete(held);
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

/**
 * A scope as one is kept: a folder inside the source, written the one way a path is, and one a
 * snapshot could hold (`checkedPath`: bounded, nothing hidden in it). `null` for anything else.
 */
function folderOf(scope: string): string | null {
  const normal = normalizeScope(scope);
  return normal === null || (normal !== '' && checkedPath(normal) === null) ? null : normal;
}

/** A stored record as it is handed out: checked, and without the source's key. */
function recordOf(raw: unknown): SourceRecord | null {
  if (!isRecord(raw)) return null;
  const key = pair(raw.diagramId as string, raw.sourceId as string);
  if (!key) return null;
  // A stored scope that is not a folder inside the source is not known, which is not the same as
  // "all of the source".
  const scope = raw.scope === undefined ? '' : typeof raw.scope === 'string' ? folderOf(raw.scope) : null;
  const decisions: Record<string, Decision> = {};
  if (isRecord(raw.decisions)) {
    for (const [name, value] of Object.entries(raw.decisions).slice(0, MAX_DECISIONS)) {
      const kept = name.length > 0 && name.length <= MAX_DECISION_KEY ? decisionOf(value) : undefined;
      if (kept !== undefined) decisions[name] = kept;
    }
  }
  const commit = isRecord(raw.revision) && typeof raw.revision.commit === 'string' && COMMIT.test(raw.revision.commit) ? raw.revision.commit : undefined;
  const awareness = awarenessOf(raw.awareness);
  return {
    diagramId: key[0],
    sourceId: key[1],
    scope: scope ?? '',
    ...(scope === null || raw.scopeLost === true ? { scopeLost: true as const } : {}),
    ...(commit === undefined ? {} : { revision: { commit } }),
    decisions,
    ...(awareness ? { awareness } : {}),
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
  };
}

const blank = (diagramId: string, sourceId: string): StoredRecord => ({ diagramId, sourceId, scope: '', decisions: {}, updatedAt: 0 });

/** What is kept of a source, or `null` when nothing is. */
export async function readSource(diagramId: string, sourceId: string): Promise<SourceRecord | null> {
  const key = pair(diagramId, sourceId);
  if (!key) return null;
  await claimed(key[0]);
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
  await claimed(key[0]);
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
  await claimed(pairKey[0]);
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
  const normal = folderOf(scope);
  if (normal === null) return Promise.resolve(false);
  return change(
    diagramId,
    sourceId,
    (record) => {
      record.scope = normal;
      // Chosen again: it is known once more.
      delete record.scopeLost;
    },
    now,
  );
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
  await claimed(key[0]);
  try {
    const db = await database();
    if (!db) return false;
    const tx = db.transaction('snapshots', 'readwrite');
    const latest = rowOf(await tx.store.get([key[0], key[1], 0]));
    for (const slot of await tx.store.getAllKeys(ofSource(key[0], key[1]))) await tx.store.delete(slot);
    if (latest && SNAPSHOTS_KEPT > 1) await tx.store.put({ ...latest, slot: 1 });
    await tx.store.put({ diagramId: key[0], sourceId: key[1], slot: 0, text, bytes, savedAt: now });

    // What else is kept, sized from what it is: a row's own word for its size is not taken (one
    // claiming to be enormous made room by evicting everything else). A row that is not a
    // snapshot row at all goes first, whatever the total.
    // Read one at a time, and only its size and place kept: the texts are never all held at once.
    const others: Pick<SnapshotRow, 'diagramId' | 'sourceId' | 'slot' | 'bytes' | 'savedAt'>[] = [];
    for (let cursor = await tx.store.openCursor(); cursor; cursor = await cursor.continue()) {
      const row = rowOf(cursor.value);
      if (!row) await cursor.delete();
      else if (!(row.diagramId === key[0] && row.sourceId === key[1] && row.slot === 0)) others.push({ diagramId: row.diagramId, sourceId: row.sourceId, slot: row.slot, bytes: row.bytes, savedAt: row.savedAt });
    }
    let total = bytes + others.reduce((sum, row) => sum + row.bytes, 0);
    // Over the device's cap: earlier snapshots go first (other sources' oldest, then this
    // source's own), and only then another source's latest, oldest first. So nobody's latest is
    // ever let go to make room for somebody's earlier one, and never the one just kept.
    const mine = (row: (typeof others)[number]): boolean => row.diagramId === key[0] && row.sourceId === key[1];
    const order = (row: (typeof others)[number]): number => (row.slot === 1 ? (mine(row) ? 1 : 0) : 2);
    others.sort((a, b) => order(a) - order(b) || a.savedAt - b.savedAt);
    for (const row of others) {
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

/**
 * A stored snapshot row as far as it can be trusted without parsing it: its ids are ids, its slot
 * is one there is, its text is text no longer than a snapshot may be, and its size is worked out
 * from that text. `null` for anything else.
 */
function rowOf(raw: unknown): SnapshotRow | null {
  if (!isRecord(raw)) return null;
  const key = pair(raw.diagramId as string, raw.sourceId as string);
  if (!key || (raw.slot !== 0 && raw.slot !== 1) || typeof raw.text !== 'string' || raw.text.length > MAX_SNAPSHOT_BYTES) return null;
  const bytes = utf8Length(raw.text);
  if (bytes > MAX_SNAPSHOT_BYTES) return null;
  return { diagramId: key[0], sourceId: key[1], slot: raw.slot, text: raw.text, bytes, savedAt: typeof raw.savedAt === 'number' && Number.isFinite(raw.savedAt) ? raw.savedAt : 0 };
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
  await claimed(key[0]);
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
  await claimed(key[0]);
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
    const tx = db.transaction(['sources', 'snapshots', 'folders', 'baselines'], 'readwrite');
    await tx.objectStore('sources').delete(key);
    await tx.objectStore('folders').delete(key);
    await tx.objectStore('snapshots').delete(ofSource(key[0], key[1]));
    await tx.objectStore('baselines').delete(ofSource(key[0], key[1]));
    await tx.done;
  } catch {
    // Nothing to remove it from.
  }
}

/**
 * Lets go of everything kept for every source of a diagram: what removing the diagram calls, in a
 * browser, and on the desktop what discarding a draft calls.
 */
export async function removeDiagramSources(diagramId: string): Promise<void> {
  const diagram = checkedDiagramId(diagramId);
  if (diagram === null) return;
  await claimed(diagram);
  for (const held of [...sessionKeys.keys()]) if ((JSON.parse(held) as [string, string])[0] === diagram) sessionKeys.delete(held);
  try {
    const db = await database();
    if (db) await clearDiagram(db, diagram);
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
  await Promise.all([claimed(before), claimed(after)]);
  try {
    const db = await database();
    if (!db) return;
    const tx = db.transaction(['sources', 'snapshots', 'folders', 'baselines', 'owners'], 'readwrite');
    const owners = tx.objectStore('owners');
    const owner = await owners.get(before);
    const names = ['sources', 'snapshots', 'folders', 'baselines'] as const;
    const held = [];
    for (const name of names) held.push(await tx.objectStore(name).getAll(ofDiagram(before)));
    // Nothing was ever kept or claimed under the old key: no document is known to have been
    // there, so there is nothing to say of the new one (a move told twice changes nothing more).
    if (!owner && held.every((rows) => rows.length === 0)) {
      await tx.done;
      return;
    }
    for (const [index, name] of names.entries()) {
      const store = tx.objectStore(name);
      // The new key is this document's now, whether or not it brings anything: what a file that
      // was at that place before had kept is not its.
      await store.delete(ofDiagram(after));
      await store.delete(ofDiagram(before));
      for (const row of held[index]!) await store.put({ ...row, diagramId: after } as never);
    }
    await owners.delete(after);
    await owners.delete(before);
    if (owner) await owners.put({ key: after, diagramId: owner.diagramId });
    await tx.done;
  } catch {
    // Not moved: the document reads as one with nothing kept, and can be connected again.
  }
}

/** The sources this device keeps anything for, of one diagram. */
export async function listSources(diagramId: string): Promise<SourceRecord[]> {
  const diagram = checkedDiagramId(diagramId);
  if (diagram === null) return [];
  await claimed(diagram);
  try {
    const rows = (await (await database())?.getAll('sources', ofDiagram(diagram))) ?? [];
    return rows.map(recordOf).filter((record): record is SourceRecord => record !== null);
  } catch {
    return [];
  }
}

const FRESHNESS: readonly Freshness[] = ['checked', 'pending', 'checking', 'partial', 'unavailable'];
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 100_000 ? value : null);
const time = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);

/** A stored awareness held to its contract, or `undefined`. */
function awarenessOf(raw: unknown): Awareness | undefined {
  if (!isRecord(raw)) return undefined;
  const pending = count(raw.pending);
  const uncertain = count(raw.uncertain);
  if (pending === null || uncertain === null || uncertain > pending || !FRESHNESS.includes(raw.freshness as Freshness)) return undefined;
  return { pending, uncertain, freshness: raw.freshness as Freshness, at: time(raw.at) };
}

/** Keeps what the last reading said of a source for a diagram, for the library. */
export function writeAwareness(diagramId: string, sourceId: string, awareness: Awareness, now = Date.now()): Promise<boolean> {
  const kept = awarenessOf(awareness);
  if (!kept) return Promise.resolve(false);
  return change(diagramId, sourceId, (record) => void (record.awareness = kept), now);
}

/**
 * What every diagram's sources said together, by diagram id: the browser's library reads this in
 * one pass. A diagram with nothing noted is not in it. The freshest reading's time is kept, and
 * the least fresh standing: one source unreachable makes the whole say so.
 */
export async function listAwareness(): Promise<Map<string, Awareness>> {
  const out = new Map<string, Awareness>();
  try {
    const db = await database();
    if (!db) return out;
    for (let cursor = await db.transaction('sources').store.openCursor(); cursor; cursor = await cursor.continue()) {
      const record = recordOf(cursor.value);
      if (!record?.awareness) continue;
      const held = out.get(record.diagramId);
      const next = record.awareness;
      out.set(
        record.diagramId,
        held
          ? {
              pending: held.pending + next.pending,
              uncertain: held.uncertain + next.uncertain,
              freshness: FRESHNESS.indexOf(next.freshness) > FRESHNESS.indexOf(held.freshness) ? next.freshness : held.freshness,
              at: Math.max(held.at, next.at),
            }
          : next,
      );
    }
  } catch {
    // Nothing to read: no diagram says anything.
  }
  return out;
}

const SIGNALS: readonly IdentitySignal[] = ['same-symbol', 'file-moved', 'same-relations'];
const MAX_SYMBOL = 512;

function refOf(raw: unknown): Ref | null {
  if (!isRecord(raw)) return null;
  const path = checkedPath(raw.path);
  if (path === null) return null;
  const line = typeof raw.line === 'number' && Number.isSafeInteger(raw.line) && raw.line > 0 ? raw.line : undefined;
  const symbol = typeof raw.symbol === 'string' && raw.symbol.length > 0 && raw.symbol.length <= MAX_SYMBOL ? raw.symbol : undefined;
  return { path, ...(line === undefined ? {} : { line }), ...(symbol === undefined ? {} : { symbol }) };
}

function subjectOf(raw: unknown): Subject | null {
  if (!isRecord(raw) || (raw.kind !== 'node' && raw.kind !== 'edge')) return null;
  const id = checkedDiagramId(raw.id);
  if (id === null || !Array.isArray(raw.path) || raw.path.length > LIMITS.maxInsideDepth) return null;
  const path: string[] = [];
  for (const step of raw.path) {
    const checked = checkedDiagramId(step);
    if (checked === null) return null;
    path.push(checked);
  }
  return { kind: raw.kind, id, path };
}

/** Stored quiet resolutions, each held to its contract; any that is not one is dropped alone. */
function movesOf(raw: unknown): Relocated[] {
  if (!Array.isArray(raw)) return [];
  const out: Relocated[] = [];
  for (const entry of raw.slice(0, MAX_MOVES)) {
    if (!isRecord(entry) || !SIGNALS.includes(entry.because as IdentitySignal)) continue;
    const subject = subjectOf(entry.subject);
    const from = refOf(entry.from);
    const to = refOf(entry.to);
    if (subject && from && to) out.push({ subject, from, to, because: entry.because as IdentitySignal });
  }
  return out;
}

/** Stored file tokens: pairs of a path and a token, in path order with no repeats, or none at all. */
function filesOf(raw: unknown, most: number): (readonly [string, string])[] {
  if (!Array.isArray(raw) || raw.length > most) return [];
  const out: (readonly [string, string])[] = [];
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length !== 2) return [];
    const [path, token] = entry as unknown[];
    if (checkedPath(path) === null || typeof token !== 'string' || token === '' || !LISTING_TOKEN.test(token)) return [];
    if (out.length > 0 && !((out[out.length - 1]![0] as string) < (path as string))) return [];
    out.push([path as string, token]);
  }
  return out;
}

const ORIGINS: readonly Baseline['origin'][] = ['first-read', 'held', 'carried', 'reviewed'];

/** A stored baseline row as far as it can be trusted without parsing its snapshot, or `null`. */
function baselineRowOf(raw: unknown): BaselineRow | null {
  if (!isRecord(raw)) return null;
  const key = pair(raw.diagramId as string, raw.sourceId as string);
  if (!key || typeof raw.context !== 'string' || !CONTEXT.test(raw.context) || !ORIGINS.includes(raw.origin as Baseline['origin'])) return null;
  if (typeof raw.text !== 'string' || raw.text.length > MAX_SNAPSHOT_BYTES) return null;
  const bytes = utf8Length(raw.text);
  if (bytes > MAX_SNAPSHOT_BYTES) return null;
  return {
    diagramId: key[0],
    sourceId: key[1],
    context: raw.context,
    origin: raw.origin as Baseline['origin'],
    ...(raw.settled === true ? { settled: true as const } : {}),
    at: time(raw.at),
    ...(typeof raw.commit === 'string' && COMMIT.test(raw.commit) ? { commit: raw.commit } : {}),
    text: raw.text,
    bytes,
    files: raw.files,
    moves: raw.moves,
  };
}

/** The baseline a source keeps for one line of work, parsed again, or `undefined`. */
export async function readBaseline(diagramId: string, sourceId: string, context: string): Promise<Baseline | undefined> {
  const key = pair(diagramId, sourceId);
  if (!key || !CONTEXT.test(context)) return undefined;
  await claimed(key[0]);
  try {
    const row = baselineRowOf(await (await database())?.get('baselines', [key[0], key[1], context]));
    if (!row) return undefined;
    const parsed = importSnapshot(row.text);
    if (!parsed.ok || parsed.snapshot.source.id !== key[1]) return undefined;
    return {
      context: row.context,
      origin: row.origin,
      ...(row.settled ? { settled: true as const } : {}),
      at: row.at,
      snapshot: parsed.snapshot,
      files: filesOf(row.files, parsed.snapshot.units.length),
      moves: movesOf(row.moves),
    };
  } catch {
    return undefined;
  }
}

/** Every baseline a source keeps, without their snapshots, the most recently kept first. */
export async function listBaselines(diagramId: string, sourceId: string): Promise<BaselineInfo[]> {
  const key = pair(diagramId, sourceId);
  if (!key) return [];
  await claimed(key[0]);
  try {
    const rows = (await (await database())?.getAll('baselines', ofSource(key[0], key[1]))) ?? [];
    const out: BaselineInfo[] = [];
    for (const raw of rows) {
      const row = baselineRowOf(raw);
      if (!row) continue;
      out.push({ context: row.context, origin: row.origin, ...(row.settled ? { settled: true as const } : {}), at: row.at, ...(row.commit ? { commit: row.commit } : {}) });
    }
    return out.sort((a, b) => b.at - a.at || (a.context < b.context ? -1 : 1));
  } catch {
    return [];
  }
}

/**
 * Keeps a source's baseline for one line of work, in place of the one it had. The source keeps at
 * most `BASELINE_CONTEXTS` (the least recently kept goes), and the device `MAX_BASELINE_BYTES`
 * (the oldest kept anywhere goes, never the one just kept). Only a complete reading may be one:
 * `false` for any other, and for one that does not fit.
 */
export async function saveBaseline(diagramId: string, sourceId: string, baseline: Baseline): Promise<boolean> {
  const key = pair(diagramId, sourceId);
  if (!key || baseline.snapshot.source.id !== key[1] || !CONTEXT.test(baseline.context) || !ORIGINS.includes(baseline.origin)) return false;
  // A partial reading proves nothing absent: it never becomes what later readings are compared with.
  if (!baseline.snapshot.listing.complete) return false;
  const text = snapshotText(baseline.snapshot);
  const bytes = byteLength(text);
  if (bytes > MAX_SNAPSHOT_BYTES) return false;
  const files = filesOf([...baseline.files], baseline.snapshot.units.length);
  const moves = movesOf([...baseline.moves].slice(0, MAX_MOVES));
  await claimed(key[0]);
  try {
    const db = await database();
    if (!db) return false;
    const tx = db.transaction('baselines', 'readwrite');
    const row: BaselineRow = {
      diagramId: key[0],
      sourceId: key[1],
      context: baseline.context,
      origin: baseline.origin,
      ...(baseline.settled ? { settled: true as const } : {}),
      at: time(baseline.at),
      ...(baseline.snapshot.revision.commit ? { commit: baseline.snapshot.revision.commit } : {}),
      text,
      bytes,
      files,
      moves,
    };
    await tx.store.put(row);
    const mine = [];
    const others = [];
    for (let cursor = await tx.store.openCursor(); cursor; cursor = await cursor.continue()) {
      const held = baselineRowOf(cursor.value);
      if (!held) {
        await cursor.delete();
        continue;
      }
      if (held.diagramId === key[0] && held.sourceId === key[1] && held.context === baseline.context) continue;
      const entry = { key: [held.diagramId, held.sourceId, held.context] as [string, string, string], at: held.at, bytes: held.bytes };
      if (held.diagramId === key[0] && held.sourceId === key[1]) mine.push(entry);
      others.push(entry);
    }
    mine.sort((a, b) => b.at - a.at);
    const gone = new Set<string>();
    for (const entry of mine.slice(BASELINE_CONTEXTS - 1)) {
      await tx.store.delete(entry.key);
      gone.add(JSON.stringify(entry.key));
    }
    let total = bytes;
    const left = others.filter((entry) => !gone.has(JSON.stringify(entry.key))).sort((a, b) => a.at - b.at);
    for (const entry of left) total += entry.bytes;
    for (const entry of left) {
      if (total <= MAX_BASELINE_BYTES) break;
      await tx.store.delete(entry.key);
      total -= entry.bytes;
    }
    await tx.done;
    return true;
  } catch {
    return false;
  }
}
