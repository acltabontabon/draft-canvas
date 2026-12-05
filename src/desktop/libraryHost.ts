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
import { applyPatch, cleanCollectionName, newCollectionId, readCollection, readMeta, type Collection, type MetaPatch, type SavedSearch } from '../library/meta';
import { EXTRACTOR_VERSION, type CatalogRow, type DeletedItem, type Folio, type FolioChange, type Coverage, type Derived, type LibraryEntry, type LibrarySnapshot, type UserMeta } from '../library/types';
import { isRecord } from '../lib/isRecord';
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
  private recentItems: readonly { handle: string; name: string; lastOpenedMs: number }[] = [];
  private readonly urgent = new Set<string>();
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

  /** The entry a project file or a draft is, for tiles that list files by place. */
  entryAt(root: string, place: { relPath?: string; draft?: string }): LibraryEntry | undefined {
    for (const entry of this.entries.values()) {
      if (entry.root !== root) continue;
      if (place.relPath !== undefined && entry.relPath === place.relPath) return entry;
      if (place.draft !== undefined && entry.draft === place.draft) return entry;
    }
    return undefined;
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
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }

  private rowOf(entry: LibraryEntry): CatalogRow {
    return {
      id: entry.id,
      name: entry.meta.manualTitle ?? entry.name,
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
      derivedState: policy === 'namesOnly' ? 'namesOnly' : derived ? 'fresh' : 'pending',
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

  /** Everything the shell keeps, again: at start, and after a read found a move or a replaced file. */
  async relist(): Promise<void> {
    let listing: LibraryListing;
    try {
      listing = await this.shell.libraryList();
    } catch {
      return;
    }
    if (this.closed) return;
    this.readOnly = listing.readOnly;
    this.epoch = listing.epoch;
    this.collections = listing.collections.map(readCollection).filter((collection): collection is Collection => collection !== null);
    this.folios = new Map(
      listing.folios.map((folio) => [folio.root, { pinned: folio.pinned, ...(folio.entry ? { entry: folio.entry } : {}), ...(folio.cover ? { cover: folio.cover } : {}) }]),
    );
    this.roots = new Map(listing.roots.map((state) => [state.root, { state, scanning: this.roots.get(state.root)?.scanning ?? false }]));
    for (const { state } of this.roots.values()) this.client.current(state.root, state.generation, this.epoch);
    const gone = [...this.entries.keys()].filter((id) => !listing.entries.some((desk) => desk.id === id));
    this.entries = new Map();
    this.client.forget(gone);
    this.client.rows([], true);
    this.take(listing.entries);
    this.takeRecents();
    this.changed();
    void this.readOn();
  }

  /**
   * Files opened outside any linked project (the shell's Recent): listed so the Library and search
   * reach them as Home's Recent row does. They are not the library's to read or organize.
   */
  /** Each project's folder as the shell writes it for a person (`ProjectInfo.displayPath`), by handle. */
  private projectPaths: ReadonlyMap<string, string> = new Map();

  setProjectPaths(paths: ReadonlyMap<string, string>): void {
    this.projectPaths = paths;
  }

  /** A project file's display path: its project's, then its place in it, with the shell's separator. */
  filePath(entry: LibraryEntry): string | null {
    const folder = entry.origin === 'file' && entry.relPath !== undefined ? this.projectPaths.get(entry.root) : undefined;
    if (folder === undefined || entry.relPath === undefined) return null;
    // Windows paths are written with `\`, as `display_path` writes them; everything else with `/`.
    const separator = /^[A-Za-z]:\\|^\\\\/.test(folder) ? '\\' : '/';
    return `${folder.replace(/[\\/]+$/, '')}${separator}${entry.relPath.split('/').join(separator)}`;
  }

  setRecents(items: readonly { handle: string; name: string; lastOpenedMs: number }[]): void {
    for (const id of [...this.entries.keys()]) if (id.startsWith(RECENT_PREFIX)) this.entries.delete(id);
    this.recentItems = items;
    this.takeRecents();
    this.changed();
  }

  private takeRecents(): void {
    const rows: CatalogRow[] = [];
    for (const item of this.recentItems) {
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
      this.entries.set(entry.id, entry);
      rows.push(this.rowOf(entry));
    }
    this.client.rows(rows);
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
    if (!held || held.scanning || this.closed || this.readOnly) return;
    held.scanning = true;
    try {
      const delta = await this.shell.libraryScan(root);
      if (this.closed) return;
      const state = { ...held.state, generation: delta.generation, coverage: delta.coverage };
      this.roots.set(root, { state, scanning: false });
      this.client.current(root, delta.generation, this.epoch);
      this.take(delta.added);
      for (const id of delta.changed) {
        const entry = this.entries.get(id);
        if (entry && entry.derivedState !== 'namesOnly') this.entries.set(id, { ...entry, derivedState: 'pending' });
      }
      for (const id of delta.unavailable) {
        const entry = this.entries.get(id);
        if (entry) this.entries.set(id, { ...entry, available: false });
      }
      this.changed();
      void this.readOn();
    } catch {
      // An unreachable root stays as it was last known; the next scan tries again.
    } finally {
      const now = this.roots.get(root);
      if (now) now.scanning = false;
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
    try {
      for (let batch = this.nextBatch(); batch && !this.paused && !this.closed; batch = this.nextBatch()) {
        await this.readBatch(batch.root, batch.ids, batch.urgent);
        if (this.relistWanted) {
          this.relistWanted = false;
          this.reading = false;
          await this.relist();
          return;
        }
      }
    } finally {
      this.reading = false;
    }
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
    for (const item of items) {
      // The shell found a move or a different document at a path: entries changed, list again.
      if (item.rebound || item.replaced) this.relistWanted = true;
      if (item.outcome === 'ok' && item.text !== undefined && item.revision) texts.push({ id: item.id, revision: item.revision, input: item.text });
      else if (item.outcome === 'stale') {
        // The root moved on under this read (forgotten, switched to names only): list again.
        this.relistWanted = true;
        return;
      }
      else if (item.outcome === 'gone') this.entries.set(item.id, { ...this.entries.get(item.id)!, available: false });
      else if (item.outcome !== 'ok') this.mark(item.id, item.outcome === 'namesOnly' ? 'namesOnly' : item.outcome === 'oversize' ? 'oversize' : 'unreadable');
    }
    // What the shell left out (past its byte budget) stays pending and comes round in the next batch.
    for (let i = 0; i < texts.length; i += WORKER_BATCH) {
      const chunk = texts.slice(i, i + WORKER_BATCH);
      const reply = await this.client.read(root, generation, epoch, urgent ? 2 : 3, chunk);
      if (reply.dropped || this.closed) return;
      const records: LibraryCacheRecord[] = [];
      for (const result of reply.results) {
        if (result.derived) {
          records.push({ id: result.id, revision: result.revision, record: result.derived });
          this.mark(result.id, 'fresh', result.revision);
          const read = this.entries.get(result.id);
          if (read) this.entries.set(result.id, { ...read, documentId: result.derived.documentId, shape: result.derived.shape, facts: factsOf(result.derived) });
        } else this.mark(result.id, result.failed ?? 'unreadable', result.revision);
      }
      if (records.length > 0) {
        const put = await this.shell.libraryCachePut(root, generation, epoch, records).catch(() => ({ stored: 0, stale: true }));
        // A stale put means the root or the cache moved on: what was read must not stand.
        if (put.stale) for (const record of records) this.mark(record.id, 'pending');
      }
      this.changed();
    }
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
    for (const [id, entry] of this.entries) if (entry.derivedState !== 'namesOnly') this.entries.set(id, { ...entry, derivedState: 'pending' });
    this.changed();
    void this.readOn();
    return true;
  }
}
