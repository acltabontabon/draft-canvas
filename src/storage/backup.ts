/**
 * Back up every diagram in the Library to one ZIP, and put a ZIP's diagrams back — into any
 * `DraftRepository`, so both halves run unchanged against `MemoryRepository` in tests.
 *
 * A backup is nothing but `.draftcanvas` files, one per stored document, exactly as Export writes
 * them: a backup you can't open any other way is a hostage, not a backup. `projects.json` beside
 * them carries the Library's project folders and which diagram sits in which, since a document
 * file doesn't say (the project is this browser's grouping, not part of the diagram).
 *
 * Restoring never overwrites. A diagram whose id is already stored comes back as a new copy —
 * `cloneDocumentAsNew`, the same rule an imported file follows — so restoring an old backup over
 * a library that has moved on loses nothing on either side.
 */

import { cloneDocumentAsNew } from '../document/factory';
import { historyContent } from '../document/content';
import { titleWithSuffix } from '../document/sanitize';
import { LIMITS } from '../document/limits';
import { cleanText } from '../document/sanitize';
import type { DraftDocument, Project } from '../document/types';
import { parseDocument, realRepairs } from '../document/validate';
import { fileNameFor, serializeDocument } from '../export/project';
import { unzipFilesLeniently, zipFiles } from '../export/zip';
import type { DraftRepository } from './DraftRepository';
import { count } from '../lib/plural';
import { exportLibrary, importLibrary, patchLibrary, readDeletedIds, readLibraryBackup, type LibraryBackup } from './libraryStore';
import { saveFailureOf, type SaveFailure } from './saveFailure';

export { backupIsStale, LAST_BACKUP_PREFERENCE, worthBackingUp } from './backupStatus';

const DOCUMENT_EXTENSION = '.draftcanvas';
const MANIFEST_NAME = 'projects.json';
/** What the person decided in the Library (pins, archive, collections, titles): never anything read from a diagram. */
const LIBRARY_NAME = 'library.json';

interface Manifest {
  projects: Project[];
  /** Document id → project id, for every diagram that sat in a project when the backup was made. */
  membership: Record<string, string>;
}

export interface BackupResult {
  bytes: Uint8Array<ArrayBuffer>;
  /** Diagrams written. */
  count: number;
  /** Unreadable document ids. A partial archive must never reset the complete-backup reminder. */
  skipped: string[];
}

export interface RestoreResult {
  /** Diagrams now in the Library that weren't before — copies included. */
  restored: number;
  /** Of those, how many arrived as a new copy because their id was already taken. */
  renamed: number;
  /** Diagrams that were here already, just as the backup has them: left alone, not copied. */
  already?: number;
  /** Entries that couldn't be read as a diagram, by archive path. */
  skipped: string[];
  /** Diagrams that came back without something of theirs that was damaged, with what the reader said of each. */
  repaired?: { title: string; repairs: string[] }[];
  /** Diagrams that were read and could not be stored, and why: a full disk is no damaged file. */
  unsaved?: { count: number; why: SaveFailure };
}

/** `draft-canvas-backup-2026-10-01.zip` — the day, local time, so two backups a week apart sort. */
export function backupFileName(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `draft-canvas-backup-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.zip`;
}

/** The archive path of one diagram: a slug of its title, then its id so two "Untitled" never collide. */
function entryNameFor(document: DraftDocument, index: number): string {
  const slug = fileNameFor(document.metadata.title, '');
  // IDs are opaque model keys, not paths. Restored files may legitimately contain slashes, dots,
  // control characters or lone surrogates; escaping UTF-16 units keeps distinct IDs distinct.
  const encoded = document.metadata.id.replace(/[^a-z0-9_-]/g, (char) => `~${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
  // Keep a portable component length. This marker cannot occur in an escaped ID, and the archive
  // index makes truncated IDs unique without rewriting their identity inside the document.
  const limit = Math.min(128, 225 - new TextEncoder().encode(slug).length);
  const marker = `~long-${index}`;
  const id = encoded.length > limit ? `${encoded.slice(0, limit - marker.length)}${marker}` : encoded;
  return `${slug}-${id}${DOCUMENT_EXTENSION}`;
}

/**
 * Every readable document in the repository as a ZIP. A document that fails to load is left out
 * rather than failing the whole backup — one unreadable row must not stop the other hundred from
 * being saved — and the count says how many made it.
 */
export async function buildBackup(repository: DraftRepository): Promise<BackupResult> {
  const summaries = await repository.list();
  const entries: { name: string; data: string }[] = [];
  // Opaque ids such as "__proto__" are data keys, not inherited object properties.
  const membership: Record<string, string> = Object.create(null) as Record<string, string>;
  const skipped: string[] = [];
  const names = new Set<string>();
  for (const summary of summaries) {
    // Read, never load: a backup changes nothing it reads. Loading could write a migrated copy back
    // over a diagram from before 2.0, and would change what an open editor's tab remembers about it.
    const document = await (repository.read ? repository.read(summary.id) : repository.load(summary.id)).catch(() => null);
    if (!document) {
      skipped.push(summary.id);
      continue;
    }
    let name = entryNameFor(document, entries.length);
    const key = (value: string) => value.normalize('NFC').toLowerCase();
    // Title + id concatenation can collide too (a/b-c versus a-b/c). This marker cannot occur in
    // the escaped name and its index is unique; the component budget leaves room for it.
    if (names.has(key(name))) name = `${name.slice(0, -DOCUMENT_EXTENSION.length)}~copy-${entries.length}${DOCUMENT_EXTENSION}`;
    names.add(key(name));
    // A backup is the person's own store: each diagram whole, its source references and its list
    // of connected sources included, so restoring one loses nothing.
    entries.push({ name, data: serializeDocument(document) });
    if (document.metadata.projectId) membership[document.metadata.id] = document.metadata.projectId;
  }
  const projects = await repository.listProjects();
  const manifest: Manifest = { projects, membership };
  entries.push({ name: MANIFEST_NAME, data: `${JSON.stringify(manifest, null, 2)}\n` });
  // Optional, like the Library's own storage: a backup without it restores exactly as before.
  const library = await exportLibrary(new Set(summaries.map((summary) => summary.id))).catch(() => null);
  if (library && (Object.keys(library.entries).length > 0 || library.collections.length > 0 || library.folios)) {
    entries.push({ name: LIBRARY_NAME, data: `${JSON.stringify(library, null, 2)}\n` });
  }
  return { bytes: zipFiles(entries), count: entries.filter((entry) => entry.name.endsWith(DOCUMENT_EXTENSION)).length, skipped };
}

const decoder = new TextDecoder();

/**
 * One manifest project, rebuilt from its known fields: `saveProject` stores what it is given, so
 * extra keys, a 10 MB name or a `NaN` date in a hand-edited archive went into the database as is.
 * The name is held to the rule a typed one is (control characters out, the dialog's 200-character
 * cap); a project with no id has nothing for its diagrams to point at.
 */
function readProject(raw: unknown, now: number): Project | null {
  if (!raw || typeof raw !== 'object') return null;
  const { id, name, createdAt, updatedAt } = raw as Record<string, unknown>;
  if (typeof id !== 'string' || id === '' || typeof name !== 'string') return null;
  const created = typeof createdAt === 'number' && Number.isFinite(createdAt) ? createdAt : undefined;
  const updated = typeof updatedAt === 'number' && Number.isFinite(updatedAt) ? updatedAt : undefined;
  return {
    id,
    name: cleanText(name, LIMITS.maxTitleLength).trim() || 'Untitled project',
    createdAt: created ?? updated ?? now,
    updatedAt: updated ?? created ?? now,
  };
}

/** `projects.json` read defensively: a hand-edited or foreign archive must not throw. */
function readManifest(data: Uint8Array | undefined): Manifest {
  const empty: Manifest = { projects: [], membership: {} };
  if (!data) return empty;
  try {
    const raw = JSON.parse(decoder.decode(data)) as Partial<Manifest> | null;
    if (!raw || typeof raw !== 'object') return empty;
    const now = Date.now();
    const projects = Array.isArray(raw.projects)
      ? (raw.projects as unknown[]).map((p) => readProject(p, now)).filter((p): p is Project => p !== null)
      : [];
    const membership: Record<string, string> = Object.create(null) as Record<string, string>;
    if (raw.membership && typeof raw.membership === 'object') {
      for (const [id, projectId] of Object.entries(raw.membership)) if (typeof projectId === 'string') membership[id] = projectId;
    }
    return { projects, membership };
  } catch {
    return empty;
  }
}

/** `library.json` read as defensively: `null` when it is there and says nothing that can be read. */
function readLibraryFile(data: Uint8Array): LibraryBackup | null {
  try {
    return readLibraryBackup(JSON.parse(decoder.decode(data)));
  } catch {
    return null;
  }
}

/** The stored diagram with this one's id, when it is this one: all of it but when it was saved and
 *  where somebody was looking. */
async function sameHere(repository: DraftRepository, document: DraftDocument): Promise<DraftDocument | null> {
  const { id } = document.metadata;
  const stored = await (repository.read ? repository.read(id) : repository.load(id)).catch(() => null);
  return stored && serializeDocument(historyContent(stored)) === serializeDocument(historyContent(document)) ? stored : null;
}

/**
 * Puts every diagram in `bytes` into the repository without overwriting anything there. Projects
 * named by the manifest are recreated when missing (an existing project with the same id is kept
 * as it is), and each restored diagram lands in the project the backup had it in, when that
 * project now exists; otherwise it is simply unorganized, never invisible.
 *
 * A diagram that is here just as the backup has it stays the one it is: only one that has changed
 * since comes back as a copy beside it. A restore that ran out of room says to try again, and each
 * try used to double everything the one before had brought back.
 */
export async function restoreBackup(repository: DraftRepository, bytes: Uint8Array): Promise<RestoreResult> {
  // One entry that cannot be read (compressed by some other tool, corrupt) is named and left; the rest
  // of the archive is still the person's backup.
  const { entries, unreadable } = unzipFilesLeniently(bytes);
  const manifest = readManifest(entries.find((entry) => entry.name === MANIFEST_NAME)?.data);

  const result: RestoreResult = { restored: 0, renamed: 0, skipped: [...unreadable] };
  // `saveProject` is a put, so recreating a project we merely failed to *see* would overwrite a
  // real one with the backup's name. When the list can't be read, create no project at all: the
  // diagrams still restore, unorganized, and the manifest is reported as skipped.
  let existing: Set<string> | null = null;
  try {
    existing = new Set((await repository.listProjects()).map((project) => project.id));
  } catch {
    existing = null;
  }
  const manifestUsed = manifest.projects.length > 0 || Object.keys(manifest.membership).length > 0;
  let manifestFailed = existing === null && manifestUsed;
  /** Projects that were not here until now. */
  const brought = new Set<string>();
  if (existing) {
    for (const project of manifest.projects) {
      if (existing.has(project.id)) continue;
      try {
        await repository.saveProject(project);
        existing.add(project.id);
        brought.add(project.id);
      } catch {
        manifestFailed = true;
      }
    }
  }
  if (manifestFailed) result.skipped.push(MANIFEST_NAME);
  // Each restored diagram's id in the backup → the id it has here (a copy when the id was taken).
  const restoredIds = new Map<string, string>();
  const libraryData = entries.find((entry) => entry.name === LIBRARY_NAME)?.data;
  const library = libraryData ? readLibraryFile(libraryData) : null;
  const deleted = await readDeletedIds();
  const stayed = new Set<string>();

  for (const entry of entries) {
    if (!entry.name.endsWith(DOCUMENT_EXTENSION)) continue;
    // One entry failing (a decode, a storage write) must not strand the rest of the archive.
    try {
      const parsed = parseDocument(decoder.decode(entry.data));
      if (!parsed.ok) {
        result.skipped.push(entry.name);
        continue;
      }
      let document = parsed.document;
      const wanted = manifest.membership[document.metadata.id];
      const metadata = { ...document.metadata };
      if (wanted && existing?.has(wanted)) metadata.projectId = wanted;
      else delete metadata.projectId;
      document = { ...document, metadata };
      // Taken means stored under that id, readable or not — the same question an import asks.
      const taken = await repository.has(document.metadata.id).catch(() => true);
      const backupId = document.metadata.id;
      const here = taken ? await sameHere(repository, document) : null;
      const outOfSight = deleted.has(backupId);
      // In Recently deleted here, and not when the backup was made: it comes back from there.
      const back = outOfSight && library?.entries[backupId]?.deleted === undefined;
      if (here && (!back || (await patchLibrary([{ op: 'undelete', ids: [backupId] }]))?.has(backupId))) {
        // Its project was gone and is back, so it goes back in. Out of one that was here all along,
        // it was taken out.
        if (metadata.projectId && brought.has(metadata.projectId) && !here.metadata.projectId) await repository.moveDocumentToProject(backupId, metadata.projectId).catch(() => {});
        restoredIds.set(backupId, backupId);
        if (back) result.restored += 1;
        else stayed.add(backupId);
        continue;
      }
      // A copy under the same title would be indistinguishable in the Library from the diagram it
      // clashed with, unless that one is in Recently deleted.
      const renamed = taken && !outOfSight;
      if (taken) document = cloneDocumentAsNew(document, renamed ? titleWithSuffix(document.metadata.title, ' copy') : document.metadata.title);
      try {
        await repository.save(document);
      } catch (error) {
        result.unsaved = { count: (result.unsaved?.count ?? 0) + 1, why: saveFailureOf(error) };
        continue;
      }
      restoredIds.set(backupId, document.metadata.id);
      result.restored += 1;
      if (renamed) result.renamed += 1;
      const repairs = realRepairs(parsed.repairs);
      if (repairs.length > 0) (result.repaired ??= []).push({ title: document.metadata.title, repairs });
    } catch {
      result.skipped.push(entry.name);
    }
  }
  if (stayed.size > 0) result.already = stayed.size;
  if (libraryData && (!library || !(await importLibrary(library, restoredIds, existing ?? undefined, stayed)))) result.skipped.push(LIBRARY_NAME);
  return result;
}

/** "Restored 12 diagrams (3 renamed as copies)" — what the toast says. */
export function describeRestore(result: RestoreResult): string {
  const { already = 0 } = result;
  // A ZIP of something else altogether: "Restored 0 diagrams; 1 file couldn't be read" left the
  // person wondering what had been lost.
  if (result.restored === 0 && !result.unsaved && !result.skipped.some((name) => name.endsWith(DOCUMENT_EXTENSION))) {
    if (already === 0) return 'That archive has no Draft Canvas diagrams in it. Nothing was restored.';
    return already === 1 ? 'The diagram in that backup is already here.' : `All ${already} diagrams in that backup are already here.`;
  }
  const diagrams = result.restored === 1 ? '1 diagram' : `${result.restored} diagrams`;
  const renamed = result.renamed === 0 ? '' : ` (${result.renamed} renamed as ${result.renamed === 1 ? 'a copy' : 'copies'})`;
  const skipped = result.skipped.length === 0 ? '' : `; ${result.skipped.length} ${result.skipped.length === 1 ? 'file' : 'files'} couldn’t be read`;
  return `Restored ${diagrams}${renamed}${skipped}.${alreadyHere(result)}${restoreTroubles(result)}`;
}

/** What a restore says of the diagrams it had no need to bring back. */
export function alreadyHere({ already = 0 }: Pick<RestoreResult, 'already'>): string {
  return already === 0 ? '' : ` ${already} ${already === 1 ? 'was' : 'were'} already here.`;
}

/** What else there is to know of a restore: what could not be stored, and what came back repaired.
 *  `again` is what the person does to have the rest. */
export function restoreTroubles({ unsaved, repaired = [] }: Pick<RestoreResult, 'unsaved' | 'repaired'>, again = 'restore again'): string {
  const room = { full: `this browser is out of storage space. Free some, then ${again}`, closed: `Draft Canvas lost its connection to this browser’s storage. Reload the page, then ${again}` };
  const kept = unsaved ? ` ${count(unsaved.count, 'diagram')} couldn’t be saved: ${unsaved.why === 'full' || unsaved.why === 'closed' ? room[unsaved.why] : 'this browser’s storage didn’t accept it'}.` : '';
  const [first] = repaired;
  if (!first) return kept;
  if (repaired.length === 1) return `${kept} “${first.title}” was repaired: ${first.repairs.join(' ')}`;
  const named = repaired.slice(0, 3).map((entry) => `“${entry.title}”`).join(', ');
  return `${kept} ${repaired.length} were damaged and repaired: ${named}${repaired.length > 3 ? ` and ${repaired.length - 3} more` : ''}.`;
}
