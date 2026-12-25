/**
 * The desktop's library: diagrams in the linked projects and the drafts, as the shell lists them
 * (`src-tauri/src/library/`), read by the library worker and joined with what the person decided.
 *
 * The shell holds every path and every identity; the page sees entry ids, roots and
 * project-relative paths. One listing arrives at start (`libraryList`, from the shell's own files:
 * nothing walked); after that only what a scan changed, root by root. File text crosses the boundary
 * only in the shell's bounded batches (64 files or 8 MiB), one batch in flight, and is handed
 * straight to the worker: the page keeps no diagram's words. Reading stops while a diagram is open.
 */

import { LibraryClient, type SearchReply } from '../library/client';
import type { RelatedResult } from '../library/searchIndex';
import { factsOf } from '../library/facts';
import type { LibraryHost } from '../library/host';
import type { PreviewLook } from '../library/preview';
import { Previews, type PreviewImage } from '../storage/previews';
import { applyPatch, byCollectionName, cleanCollectionName, newCollectionId, readCollection, readMeta, type Collection, type MetaPatch, type SavedSearch } from '../library/meta';
import { givenName } from '../library/titles';
import { EXTRACTOR_VERSION, type CatalogRow, type DeletedItem, type Folio, type FolioChange, type Coverage, type Derived, type LibraryEntry, type LibrarySnapshot, type UserMeta } from '../library/types';
import { isRecord } from '../lib/isRecord';
import { projectFilePath } from './paths';
import type { DeskEntry, DesktopApi, LibraryCacheRecord, LibraryListing, LibraryPatch, LibraryRootState, LibraryUserMeta } from './api';

type LibraryShell = Pick<
  DesktopApi,
  | 'libraryList'
  | 'libraryScan'
  | 'libraryReadBatch'
  | 'libraryCachePut'
  | 'libraryMetaUpdate'
  | 'librarySetPolicy'
  | 'libraryClearCache'
  | 'peekDocument'
  | 'recoveryTrash'
  | 'recoveryDeleted'
  | 'recoveryRestore'
  | 'recoveryPurge'
>;

/** Files asked of the shell at once; it answers at most this many and 8 MiB of text. */
const SHELL_BATCH = 64;
/** Diagrams handed to the worker at once: small, so a search waits behind little. */
const WORKER_BATCH = 8;
const DRAFTS = 'drafts';
/** Files opened outside any project: shown by name, opened by handle, nothing kept about them. */
const RECENT = 'recent';
const RECENT_PREFIX = 'recent:';

/** A file the shell lists as opened lately, with the path it writes for a person (`RecentItem.displayPath`). */
export interface RecentFile {
  handle: string;
  name: string;
  lastOpenedMs: number;
  displayPath: string;
}

const sameRecents = (a: readonly RecentFile[], b: readonly RecentFile[]) =>
  a.length === b.length && a.every((item, at) => item.handle === b[at]!.handle && item.name === b[at]!.name && item.lastOpenedMs === b[at]!.lastOpenedMs && item.displayPath === b[at]!.displayPath);

/** The shell's record of a decision, in the library's own terms. */
export function metaFromShell(meta: LibraryUserMeta): UserMeta {
  return readMeta({
    pinned: meta.pinned?.seq,
    archived: meta.archived?.seq,
    collections: meta.collections,
    manualTitle: meta.manualTitle?.text,
    openedAt: meta.openedAt,
    editedDays: meta.editedDays,
    dismissed: meta.dismissed,
  });
}

/** One library patch as the shell takes it: one per entry. */
export function patchesForShell(patch: MetaPatch): LibraryPatch[] {
  // The shell keeps deleted drafts itself (`recovery/deleted/`): no entry is marked deleted here.
  if (patch.op === 'delete' || patch.op === 'undelete') return [];
  const kept = patch as Exclude<MetaPatch, { op: 'delete' | 'undelete' }>;
  return kept.ids.map((entry): LibraryPatch => {
    switch (kept.op) {
      case 'addTo':
      case 'removeFrom':
        return { op: kept.op, entry, collection: kept.collection };
      case 'setTitle':
        return { op: 'setTitle', entry, text: kept.text };
      case 'dismiss':
        return { op: 'dismiss', entry, key: kept.key };
      default:
        return { op: kept.op, entry };
    }
  });
}

/** A kept record the shell handed back, if it is one this build reads. */
function derivedOf(record: unknown): Derived | null {
  return isRecord(record) && record.v === EXTRACTOR_VERSION && Array.isArray(record.labels) && Array.isArray(record.rooms) ? (record as unknown as Derived) : null;
}

interface Root {
  state: LibraryRootState;
  /** Set when a scan is under way for it, so two never overlap. */
  scanning: boolean;
}

export class DesktopLibrary implements LibraryHost {
  private readonly shell: LibraryShell;
  private readonly client: LibraryClient;
  private entries = new Map<string, LibraryEntry>();
  private roots = new Map<string, Root>();
  private collections: Collection[] = [];
  private epoch = 0;
  private readOnly = false;
  private folios = new Map<string, Folio>();
  private paused = false;
  /** A refresh or disk change heard while paused, looked at on resume. */
  private missed = false;
  private reading = false;
  private closed = false;
  private relistWanted = false;
  private recentItems: readonly RecentFile[] = [];
  private readonly urgent = new Set<string>();
  /** Roots asked to be scanned while a scan of them was under way. */
  private readonly again = new Set<string>();
  private readonly listeners = new Set<(snapshot: LibrarySnapshot) => void>();
  private snapshotCache: LibrarySnapshot | null = null;

  private readonly previews: Previews;

  constructor(shell: LibraryShell, client: LibraryClient = new LibraryClient()) {
    this.shell = shell;
    this.client = client;
    this.previews = new Previews(client, (ids) => this.textsOf(ids));
  }

  /** File text for previews, root by root through the shell's bounded read. */
  private async textsOf(ids: string[]): Promise<Map<string, unknown>> {
    const out = new Map<string, unknown>();
    for (const id of ids.filter((candidate) => candidate.startsWith(RECENT_PREFIX))) {
      const text = await this.shell.peekDocument(id.slice(RECENT_PREFIX.length)).catch(() => null);
      if (text !== null) out.set(id, text);
    }
    const byRoot = new Map<string, string[]>();
    for (const id of ids) {
      const entry = this.entries.get(id);
      if (!entry || !entry.available || entry.derivedState === 'namesOnly' || !this.roots.has(entry.root)) continue;
      byRoot.set(entry.root, [...(byRoot.get(entry.root) ?? []), id]);
    }
    for (const [root, wanted] of byRoot) {
      const items = await this.shell.libraryReadBatch(root, this.roots.get(root)!.state.generation, wanted).catch(() => []);
      for (const item of items) {
        if (item.rebound || item.replaced) this.relistWanted = true;
        if (item.outcome === 'ok' && item.text !== undefined) out.set(item.id, item.text);
      }
    }
    return out;
  }

  /** Lists the roots again: on coming back to Home, after a save. */
  /** While a diagram is open nothing is listed or read: what changed is looked at back on Home. */
  refresh(): Promise<void> {
    if (this.paused) {
      this.missed = true;
      return Promise.resolve();
    }
    return this.scanAll();
  }

  preview(id: string, look: PreviewLook, lookKey: string): Promise<PreviewImage | null> {
    const entry = this.entries.get(id);
    return entry && entry.available ? this.previews.get(id, entry.revision, look, lookKey) : Promise.resolve(null);
  }

  draw(input: unknown, look: PreviewLook): Promise<{ svg: string; background?: string } | null> {
    if (!this.client.renders) return Promise.resolve(null);
    return this.client.render('draw', input, { ...look, whole: true }).then((reply) => ('failed' in reply ? null : { svg: reply.svg, ...(reply.background ? { background: reply.background } : {}) }));
  }


  /** The handle a recent file opens by, for an entry that is one. */
  static recentHandle(entry: LibraryEntry): string | null {
    return entry.id.startsWith(RECENT_PREFIX) ? entry.id.slice(RECENT_PREFIX.length) : null;
  }

  /** Where each entry is, for `entryAt`: made when first asked and dropped with the snapshot, since every tile asks. */
  private places: { files: Map<string, LibraryEntry>; drafts: Map<string, LibraryEntry> } | null = null;

  /** The entry a project file or a draft is, for tiles that list files by place. */
  entryAt(root: string, place: { relPath?: string; draft?: string }): LibraryEntry | undefined {
    if (!this.places) {
      const files = new Map<string, LibraryEntry>();
      const drafts = new Map<string, LibraryEntry>();
      for (const entry of this.entries.values()) {
        // The first one listed, as a walk of the list would have found.
        if (entry.relPath !== undefined && !files.has(`${entry.root}\0${entry.relPath}`)) files.set(`${entry.root}\0${entry.relPath}`, entry);
        if (entry.draft !== undefined && !drafts.has(`${entry.root}\0${entry.draft}`)) drafts.set(`${entry.root}\0${entry.draft}`, entry);
      }
      this.places = { files, drafts };
    }
    return (place.relPath !== undefined ? this.places.files.get(`${root}\0${place.relPath}`) : undefined) ?? (place.draft !== undefined ? this.places.drafts.get(`${root}\0${place.draft}`) : undefined);
  }

  /** Lists what the shell keeps, then scans each root in the background. Resolves once listed. */
  async start(): Promise<void> {
    await this.relist();
    void this.scanAll();
  }

  close(): void {
    this.closed = true;
    this.previews.close();
    this.client.close();
    this.listeners.clear();
  }

  entry(id: string): LibraryEntry | undefined {
    return this.entries.get(id);
  }

  subscribe(listener: (snapshot: LibrarySnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  snapshot(): LibrarySnapshot {
    if (this.snapshotCache) return this.snapshotCache;
    const entries = [...this.entries.values()];
    const coverage: Coverage[] = [...this.roots.values()].map(({ state }) => ({
      root: state.root,
      state: state.coverage.state,
      listed: state.coverage.listed,
      read: entries.filter((entry) => entry.root === state.root && entry.derivedState === 'fresh').length,
    }));
    const projects = [...this.roots.values()]
      .filter(({ state }) => state.root !== DRAFTS)
      .map(({ state }) => {
        const folio = this.folios.get(state.root);
        return { id: state.root, name: state.name, ...(folio ? { folio } : {}) };
      });
    this.snapshotCache = { entries, projects, collections: this.collections, coverage, readOnly: this.readOnly };
    return this.snapshotCache;
  }

  private changed(): void {
    this.snapshotCache = null;
    this.places = null;
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }

  private rowOf(entry: LibraryEntry): CatalogRow {
    return {
      id: entry.id,
      name: givenName(entry),
      project: entry.project,
      projectName: entry.project ? this.roots.get(entry.project)?.state.name : undefined,
      pinned: entry.meta.pinned,
      archived: entry.meta.archived !== undefined,
      activity: Math.max(entry.updatedAt, entry.meta.openedAt ?? 0),
    };
  }

  private entryOf(desk: DeskEntry, derived: Derived | null): LibraryEntry {
    const location = desk.locations[0];
    const root = location?.root ?? '';
    const policy = this.roots.get(root)?.state.policy;
    return {
      id: desk.id,
      root,
      origin: location?.draft ? 'draft' : 'file',
      name: desk.name,
      // The shell knows a file's `metadata.id` only once it has been read; a kept record knows it too.
      documentId: desk.documentId ?? derived?.documentId,
      relPath: location?.relPath,
      draft: location?.draft,
      project: root && root !== DRAFTS ? root : undefined,
      updatedAt: desk.mtimeMs,
      available: desk.available,
      revision: desk.revision,
      // Waiting only while something will read it: after the worker failed it says it was not read.
      derivedState: policy === 'namesOnly' ? 'namesOnly' : derived ? 'fresh' : this.unread(),
      ...(derived && policy !== 'namesOnly' ? { facts: factsOf(derived) } : {}),
      meta: metaFromShell(desk.meta),
    };
  }

  /** Takes in desk entries; their kept records go to the worker and are not kept here. */
  private take(desks: readonly DeskEntry[]): void {
    const load: { row: CatalogRow; derived: Derived }[] = [];
    const rows: CatalogRow[] = [];
    for (const desk of desks) {
      const derived = desk.derived && desk.derived.revision === desk.revision ? derivedOf(desk.derived.record) : null;
      const entry = { ...this.entryOf(desk, derived), shape: derived?.shape };
      this.entries.set(entry.id, entry);
      const row = this.rowOf(entry);
      if (derived && entry.derivedState === 'fresh') load.push({ row, derived });
      else rows.push(row);
    }
    this.client.rows(rows);
    this.client.load(load);
  }

  /** The listing running now, and the one asked for while it ran (which every later ask joins). */
  private listing: Promise<void> = Promise.resolve();
  private nextListing: Promise<void> | null = null;
  /** Scans taken in so far: a listing that ran while one finished may be older than what it found. */
  private scansTaken = 0;

  /**
   * Everything the shell keeps, again: at start, and after a read found a move or a replaced file.
   * One at a time, and the newest ask always runs after the one in flight: two running at once could
   * finish out of order and leave the older listing standing over the newer.
   */
  relist(): Promise<void> {
    if (this.nextListing) return this.nextListing;
    const next = this.listing.then(() => {
      this.nextListing = null;
      return this.listNow();
    });
    this.nextListing = next;
    this.listing = next.catch(() => {});
    return next;
  }

  private async listNow(): Promise<void> {
    const taken = this.scansTaken;
    let listing: LibraryListing;
    try {
      listing = await this.shell.libraryList();
    } catch {
      return;
    }
    if (this.closed) return;
    this.readOnly = listing.readOnly;
    this.epoch = listing.epoch;
    // Listed by name: the shell keeps them by their random ids.
    this.collections = listing.collections.map(readCollection).filter((collection): collection is Collection => collection !== null).sort(byCollectionName);
    this.folios = new Map(
      listing.folios.map((folio) => [folio.root, { pinned: folio.pinned, ...(folio.entry ? { entry: folio.entry } : {}), ...(folio.cover ? { cover: folio.cover } : {}) }]),
    );
    this.roots = new Map(listing.roots.map((state) => [state.root, { state, scanning: this.roots.get(state.root)?.scanning ?? false }]));
    for (const { state } of this.roots.values()) this.client.current(state.root, state.generation, this.epoch);
    // A set, not a search of the listing for each entry: a library of ten thousand is a hundred million looks otherwise.
    const listed = new Set(listing.entries.map((desk) => desk.id));
    const gone = [...this.entries.keys()].filter((id) => !listed.has(id));
    this.entries = new Map();
    this.client.forget(gone);
    this.client.rows([], true);
    this.take(listing.entries);
    this.takeRecents();
    this.changed();
    void this.readOn();
    // A scan taken in while the shell was asked may have written what this listing was worked out
    // before: its added files would be missing until something else looked. List again, after this
    // one. Walking again could not bring them back: the shell reports only what is new to its own
    // store, and they are already there. A walk still under way lands on top of this listing.
    if (this.scansTaken !== taken) void this.relist();
  }

  /**
   * Files opened outside any linked project (the shell's Recent): listed so the Library and search
   * reach them as Home's Recent row does. They are not the library's to read or organize.
   */
  /** Each project's folder as the shell writes it for a person (`ProjectInfo.displayPath`), by handle. */
  private projectPaths: ReadonlyMap<string, string> = new Map();

  /** Told on every change of the desktop's state, so what has not changed is let alone. */
  setProjectPaths(paths: ReadonlyMap<string, string>): void {
    const same = paths.size === this.projectPaths.size && [...paths].every(([project, folder]) => this.projectPaths.get(project) === folder);
    if (same) return;
    this.projectPaths = paths;
    // A project file's place is worked out from its folder: which recents are the same file changes with it.
    if (this.takeRecents()) this.changed();
  }

  /** A project file's display path: its project's, then its place in it, with the shell's separator. */
  filePath(entry: LibraryEntry): string | null {
    const folder = entry.origin === 'file' && entry.relPath !== undefined ? this.projectPaths.get(entry.root) : undefined;
    if (folder === undefined || entry.relPath === undefined) return null;
    return projectFilePath(folder, entry.relPath);
  }

  /**
   * Told on every change of the desktop's state, not only of Recent: a list that is the same one
   * changes nothing and tells nobody (a snapshot rebuilt and a worker written to for every keystroke
   * elsewhere in the app was the cost of taking it in again each time).
   */
  setRecents(items: readonly RecentFile[]): void {
    if (sameRecents(this.recentItems, items)) return;
    this.recentItems = items;
    if (this.takeRecents()) this.changed();
  }

  /**
   * Lists the recent files that are not a project's: a file made or opened in a linked project is in
   * the shell's Recent as well as in the project's own listing, and is one diagram, shown once, as
   * the project's. Worked out again whenever either side changes. `true` when the list changed.
   */
  private takeRecents(): boolean {
    const inProjects = new Set<string>();
    for (const entry of this.entries.values()) {
      if (!entry.available) continue;
      const path = this.filePath(entry);
      if (path !== null) inProjects.add(path);
    }
    const wanted = new Map<string, LibraryEntry>();
    for (const item of this.recentItems) {
      if (inProjects.has(item.displayPath)) continue;
      const entry: LibraryEntry = {
        id: `${RECENT_PREFIX}${item.handle}`,
        root: RECENT,
        origin: 'file',
        name: item.name,
        updatedAt: item.lastOpenedMs,
        available: true,
        revision: String(item.lastOpenedMs),
        derivedState: 'namesOnly',
        meta: {},
        organizable: false,
      };
      wanted.set(entry.id, entry);
    }
    const held = [...this.entries.keys()].filter((id) => id.startsWith(RECENT_PREFIX));
    const unchanged = held.length === wanted.size && held.every((id) => {
      const had = this.entries.get(id)!;
      const next = wanted.get(id);
      return next !== undefined && had.name === next.name && had.updatedAt === next.updatedAt;
    });
    if (unchanged) return false;
    const dropped = held.filter((id) => !wanted.has(id));
    for (const id of dropped) this.entries.delete(id);
    // What search holds for a recent file that is no longer listed goes with it.
    this.client.forget(dropped);
    const rows: CatalogRow[] = [];
    for (const entry of wanted.values()) {
      this.entries.set(entry.id, entry);
      rows.push(this.rowOf(entry));
    }
    this.client.rows(rows);
    return true;
  }

  /** Scans every root, one at a time. */
  async scanAll(): Promise<void> {
    for (const root of [...this.roots.keys()]) await this.scan(root);
  }

  /**
   * Scans one root and takes in what changed. Only a listing the shell calls complete (or partial,
   * for the folders it finished) ever marks an entry unavailable; the shell decides that.
   */
  async scan(root: string): Promise<void> {
    const held = this.roots.get(root);
    if (!held || this.closed || this.readOnly) return;
    if (held.scanning) {
      // Asked because something changed: the walk under way may have passed it already, so one more follows it.
      this.again.add(root);
      return;
    }
    held.scanning = true;
    try {
      const delta = await this.shell.libraryScan(root);
      if (this.closed) return;
      // A project forgotten while its folder was being walked is not brought back by the walk, and a
      // listing that came in meanwhile is the newer account of the root.
      const now = this.roots.get(root);
      if (!now) return;
      const state = { ...now.state, generation: delta.generation, coverage: delta.coverage };
      this.roots.set(root, { state, scanning: false });
      this.client.current(root, delta.generation, this.epoch);
      this.take(delta.added);
      const touched: CatalogRow[] = [];
      for (const desk of delta.changed) {
        const entry = this.entries.get(desk.id);
        if (!entry) continue;
        // As it is now: where it is (a file renamed or moved, a draft saved to a file, are the same entry
        // in another place), its date, and the revision a read of it will answer with. What was read
        // from it and what was decided about it stay.
        const moved = this.entryOf(desk, null);
        const next: LibraryEntry = {
          ...entry,
          root: moved.root,
          origin: moved.origin,
          name: moved.name,
          relPath: moved.relPath,
          draft: moved.draft,
          project: moved.project,
          available: moved.available,
          updatedAt: moved.updatedAt,
          revision: moved.revision,
          ...(entry.derivedState !== 'namesOnly' ? { derivedState: this.unread() } : {}),
        };
        this.entries.set(desk.id, next);
        touched.push(this.rowOf(next));
      }
      if (touched.length > 0) this.client.rows(touched);
      for (const id of delta.unavailable) {
        const entry = this.entries.get(id);
        if (entry) this.entries.set(id, { ...entry, available: false });
      }
      // A file new in a project may be one Recent already listed; one gone is a recent file again.
      this.takeRecents();
      this.scansTaken += 1;
      this.changed();
      void this.readOn();
    } catch {
      // An unreachable root stays as it was last known; the next scan tries again.
    } finally {
      const now = this.roots.get(root);
      if (now) now.scanning = false;
      if (this.again.delete(root)) await this.scan(root);
    }
  }

  /** The shell said these projects changed on disk (`disk-changed`); all of them when it lost count. */
  diskChanged(projects: readonly string[] | undefined, overflow: boolean | undefined): void {
    if (this.paused) {
      this.missed = true;
      return;
    }
    const roots = overflow || !projects ? [...this.roots.keys()] : projects.filter((root) => this.roots.has(root));
    void (async () => {
      for (const root of roots) await this.scan(root);
    })();
  }

  pause(): void {
    this.paused = true;
    // A draft saved while open changes no watched folder: always look again back on Home.
    this.missed = true;
  }

  readingPaused(): boolean {
    return this.paused;
  }

  resume(): void {
    this.paused = false;
    if (this.missed) {
      this.missed = false;
      void this.scanAll();
    }
    void this.readOn();
  }

  /** Diagrams naming the same parts, still listed and not in Recently deleted. */
  async related(id: string): Promise<RelatedResult[]> {
    const found = await this.client.related(id);
    return found.filter((item) => {
      const entry = this.entries.get(item.id);
      return entry !== undefined && entry.available && entry.meta.deleted === undefined;
    });
  }

  prioritize(ids: readonly string[]): void {
    for (const id of ids) if (this.entries.get(id)?.derivedState === 'pending') this.urgent.add(id);
    void this.readOn();
  }

  /** The next root's worth of entries to read: urgent ones first, all from one root. */
  private nextBatch(): { root: string; ids: string[]; urgent: boolean } | null {
    const pending = (id: string) => {
      const entry = this.entries.get(id);
      return entry && entry.available && entry.derivedState === 'pending' && this.roots.has(entry.root) ? entry : undefined;
    };
    let root: string | undefined;
    const ids: string[] = [];
    const consider = (id: string) => {
      const entry = pending(id);
      if (!entry || ids.includes(id) || (root !== undefined && entry.root !== root)) return;
      root = entry.root;
      ids.push(id);
    };
    for (const id of this.urgent) {
      this.urgent.delete(id);
      consider(id);
      if (ids.length === SHELL_BATCH) break;
    }
    // Worked out now: by the time the batch is handed to the worker the urgent ones are no longer waiting.
    const urgent = ids.length > 0;
    for (const id of this.entries.keys()) {
      if (ids.length === SHELL_BATCH) break;
      consider(id);
    }
    return root === undefined ? null : { root, ids, urgent };
  }

  private async readOn(): Promise<void> {
    if (this.reading || this.paused || this.closed || this.readOnly || !this.client.reads) return;
    this.reading = true;
    let relist = false;
    try {
      for (let batch = this.nextBatch(); batch && !this.paused && !this.closed; batch = this.nextBatch()) {
        await this.readBatch(batch.root, batch.ids, batch.urgent);
        if (this.relistWanted) {
          this.relistWanted = false;
          relist = true;
          break;
        }
      }
    } finally {
      this.reading = false;
    }
    // Listed again only once this loop has let go: the listing starts reading again itself, and a
    // loop that was still unwinding cleared the flag under it, so two ran over the same entries.
    if (relist) await this.relist();
  }

  private async readBatch(root: string, ids: string[], urgent: boolean): Promise<void> {
    const generation = this.roots.get(root)!.state.generation;
    const epoch = this.epoch;
    let items;
    try {
      items = await this.shell.libraryReadBatch(root, generation, ids);
    } catch {
      for (const id of ids) this.mark(id, 'unreadable');
      return;
    }
    if (items.length === 0) {
      // Nothing answered at all: leave these rather than ask for them forever.
      for (const id of ids) this.mark(id, 'unreadable');
      return;
    }
    const texts: { id: string; revision: string; input: unknown }[] = [];
    let vanished = false;
    for (const item of items) {
      // What the shell read is the file as it is now: a file saved since the page last heard of it (a scan
      // names it changed without its new revision, or it changed again after) is at this revision, and an
      // entry kept at the old one is never marked read, so it was read again, without end.
      const held = this.entries.get(item.id);
      if (held && item.revision && held.revision !== item.revision) this.entries.set(item.id, { ...held, revision: item.revision });
      // The shell found a move or a different document at a path: entries changed, list again.
      if (item.rebound || item.replaced) this.relistWanted = true;
      if (item.outcome === 'ok' && item.text !== undefined && item.revision) texts.push({ id: item.id, revision: item.revision, input: item.text });
      else if (item.outcome === 'stale') {
        // The root moved on under this read (forgotten, switched to names only): list again.
        this.relistWanted = true;
        return;
      }
      else if (item.outcome === 'gone') {
        const entry = this.entries.get(item.id);
        if (entry) this.entries.set(item.id, { ...entry, available: false });
        vanished = true;
      }
      else if (item.outcome !== 'ok') this.mark(item.id, item.outcome === 'namesOnly' ? 'namesOnly' : item.outcome === 'oversize' ? 'oversize' : 'unreadable');
    }
    // What the shell left out (past its byte budget) stays pending and comes round in the next batch.
    for (let i = 0; i < texts.length; i += WORKER_BATCH) {
      const chunk = texts.slice(i, i + WORKER_BATCH);
      const reply = await this.client.read(root, generation, epoch, urgent ? 2 : 3, chunk);
      if (reply.dropped || this.closed) {
        // A worker that has failed answers every read as dropped, and its entries stay waiting: asked
        // for again, their files were read by the shell again for it, without end.
        if (!this.client.reads && !this.closed) this.giveUpReading();
        return;
      }
      const records: LibraryCacheRecord[] = [];
      for (const result of reply.results) {
        if (result.derived) {
          records.push({ id: result.id, revision: result.revision, record: result.derived });
          this.mark(result.id, 'fresh', result.revision);
          const read = this.entries.get(result.id);
          // Only onto the revision that was read: a scan may have named the file changed meanwhile.
          if (read && read.revision === result.revision) this.entries.set(result.id, { ...read, documentId: result.derived.documentId, shape: result.derived.shape, facts: factsOf(result.derived) });
        } else this.mark(result.id, result.failed ?? 'unreadable', result.revision);
      }
      if (records.length > 0) {
        const put = await this.shell.libraryCachePut(root, generation, epoch, records).catch(() => ({ stored: 0, stale: true }));
        // A stale put means the root or the cache moved on: what was read must not stand.
        if (put.stale) for (const record of records) this.mark(record.id, 'pending');
      }
      this.changed();
    }
    if (vanished) this.takeRecents();
    this.changed();
  }

  /** What an entry not read yet is: waiting while the worker reads, else not read (`giveUpReading`). */
  private unread(): 'pending' | 'stale' {
    return this.client.reads ? 'pending' : 'stale';
  }

  /** Nothing more will be read this session (the worker failed): what waited says it was not read. */
  private giveUpReading(): void {
    for (const [id, entry] of this.entries) if (entry.derivedState === 'pending') this.entries.set(id, { ...entry, derivedState: 'stale' });
    this.changed();
  }

  private mark(id: string, state: LibraryEntry['derivedState'], revision?: string): void {
    const entry = this.entries.get(id);
    if (entry && (revision === undefined || entry.revision === revision)) this.entries.set(id, { ...entry, derivedState: state });
  }

  search(query: string, options: { limit?: number; archived?: boolean } = {}): Promise<SearchReply | null> {
    return this.client.search(query, options);
  }

  /** Applies decisions in one write; the list and the search index follow. */
  async update(asked: readonly MetaPatch[]): Promise<boolean> {
    if (this.readOnly) return false;
    // Nothing is kept about a file outside the library's projects.
    const patches = asked.map((patch) => ({ ...patch, ids: patch.ids.filter((id) => !id.startsWith(RECENT_PREFIX)) })).filter((patch) => patch.ids.length > 0);
    if (patches.length === 0) return false;
    let seq: number;
    try {
      const updated = await this.shell.libraryMetaUpdate(patches.flatMap(patchesForShell));
      if (updated.readOnly) {
        this.readOnly = true;
        this.changed();
        return false;
      }
      seq = updated.seq;
    } catch {
      return false;
    }
    // The shell stamps one write with one `seq`, applying the patches in order; do the same here.
    const now = Date.now();
    const rows: CatalogRow[] = [];
    for (const patch of patches) {
      for (const id of patch.ids) {
        const entry = this.entries.get(id);
        if (!entry) continue;
        const next = { ...entry, meta: applyPatch(entry.meta, patch, seq, now) };
        this.entries.set(id, next);
        rows.push(this.rowOf(next));
      }
    }
    this.client.rows(rows);
    this.changed();
    return true;
  }

  private async collections_(patches: LibraryPatch[]): Promise<boolean> {
    if (this.readOnly) return false;
    try {
      await this.shell.libraryMetaUpdate(patches);
    } catch {
      return false;
    }
    await this.relist();
    return true;
  }

  async createCollection(name: string, rule?: SavedSearch): Promise<{ id: string; name: string } | null> {
    const clean = cleanCollectionName(name);
    const id = newCollectionId();
    return clean && (await this.collections_([{ op: 'createCollection', id, name: clean, ...(rule ? { rule } : {}) }])) ? { id, name: clean } : null;
  }

  renameCollection(id: string, name: string): Promise<boolean> {
    const clean = cleanCollectionName(name);
    return clean ? this.collections_([{ op: 'renameCollection', id, name: clean }]) : Promise.resolve(false);
  }

  /** Kept in the shell's library metadata under the project's folder (`SetFolio`), never in it. */
  setFolio(project: string, change: FolioChange): Promise<boolean> {
    return this.collections_([{ op: 'setFolio', root: project, ...change }]);
  }

  deleteCollection(id: string): Promise<boolean> {
    return this.collections_([{ op: 'deleteCollection', id }]);
  }

  /** Told when Quick Drafts went to or came back from Recently deleted, so Home lists them again. */
  onDraftsChanged: () => void = () => {};

  /** Only a Quick Draft goes to Recently deleted; a file goes to the system's Trash, asked for apart. */
  removable(entry: LibraryEntry): boolean {
    return entry.origin === 'draft' && entry.draft !== undefined && entry.draft.startsWith('q_') && entry.available;
  }

  async remove(ids: readonly string[]): Promise<boolean> {
    const drafts = ids.map((id) => this.entries.get(id)).filter((entry): entry is LibraryEntry => entry !== undefined && this.removable(entry));
    if (drafts.length === 0) return false;
    let moved = false;
    for (const entry of drafts) {
      try {
        await this.shell.recoveryTrash(entry.draft!);
        this.entries.set(entry.id, { ...entry, available: false });
        moved = true;
      } catch {
        // Left where it was: nothing is half moved.
      }
    }
    if (moved) {
      this.changed();
      this.onDraftsChanged();
    }
    return moved;
  }

  async deleted(): Promise<DeletedItem[]> {
    try {
      return (await this.shell.recoveryDeleted()).map((draft) => ({ id: draft.id, title: draft.title, deletedAt: draft.deletedAtMs, expiresAt: draft.expiresAtMs }));
    } catch {
      return [];
    }
  }

  /** Ids here are Recently deleted's own (the drafts' ids), as `deleted` lists them. */
  async restore(ids: readonly string[]): Promise<boolean> {
    let restored = false;
    for (const id of ids) {
      try {
        await this.shell.recoveryRestore(id);
        restored = true;
      } catch {
        // Still in Recently deleted, where it can be restored again.
      }
    }
    if (restored) {
      this.onDraftsChanged();
      await this.scan(DRAFTS);
    }
    return restored;
  }

  async purge(ids: readonly string[]): Promise<string[]> {
    const gone: string[] = [];
    for (const id of ids) {
      try {
        if (await this.shell.recoveryPurge(id)) gone.push(id);
      } catch {
        // Kept: deleting for good can be asked again.
      }
    }
    return gone;
  }

  /** Throws away everything read from diagrams and reads them again; decisions are untouched. */
  async clearCache(): Promise<boolean> {
    try {
      this.epoch = (await this.shell.libraryClearCache()).epoch;
    } catch {
      return false;
    }
    for (const { state } of this.roots.values()) this.client.current(state.root, state.generation, this.epoch);
    for (const [id, entry] of this.entries) if (entry.derivedState !== 'namesOnly') this.entries.set(id, { ...entry, derivedState: this.unread() });
    this.changed();
    void this.readOn();
    return true;
  }
}
