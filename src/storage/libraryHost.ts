/**
 * The browser's library: diagrams in this origin's storage, what the person decided about them,
 * and what the library worker read from them, joined into one list that Home, the Library and
 * search share.
 *
 * Nothing here blocks the page. The list comes from summaries and decisions alone; reading
 * diagrams happens in the background, one small batch at a time on the worker, and stops while a
 * diagram is open (`pause`) so the editor never shares its frames with it. What was read is kept
 * (`libraryStore.ts`), so the next session starts with it.
 */

import type { DraftSummary, Project } from '../document/types';
import { LibraryClient, type SearchReply } from '../library/client';
import type { RelatedResult } from '../library/searchIndex';
import { factsOf } from '../library/facts';
import type { LibraryHost } from '../library/host';
import type { PreviewLook } from '../library/preview';
import { Previews, type PreviewImage } from './previews';
import { byCollectionName, type Collection, type MetaPatch, type SavedSearch } from '../library/meta';
import { givenName } from '../library/titles';
import { DELETED_KEPT_MS, type CatalogRow, type DeletedItem, type Derived, type Facts, type Folio, type FolioChange, type LibraryEntry, type LibrarySnapshot, type UserMeta } from '../library/types';
import type { DraftRepository } from './DraftRepository';
import {
  claimDeleted,
  patchFolio,
  clearLibraryCache,
  forgetEntries,
  createCollection,
  deleteCollection,
  renameCollection,
  onLibraryChanged,
  patchLibrary,
  putDerived,
  readDerived,
  readLibraryState,
} from './libraryStore';

/** Diagrams read in one batch: small, so one batch never holds up a search for long. */
export const READ_BATCH = 8;
const ROOT = 'browser';

const revisionOf = (summary: DraftSummary) => summary.contentStamp ?? `u:${summary.updatedAt}`;

export class WebLibrary implements LibraryHost {
  private entries = new Map<string, LibraryEntry>();
  /** The revision each kept derived record was read from. The records themselves go to the worker: the page keeps no diagram's words. */
  private fresh = new Map<string, string>();
  /** What was worked out from each record read (`facts.ts`), for the revision it was read at. */
  private facts = new Map<string, { revision: string; facts: Facts }>();
  private loaded = false;
  private projects = new Map<string, Project>();
  private collections: Collection[] = [];
  private folios = new Map<string, Folio>();
  private epoch = 0;
  private readOnly = false;
  private paused = false;
  /** A refresh asked for while paused, done on resume. */
  private missed = false;
  private reading = false;
  private closed = false;
  /** Read next, before the rest: diagrams just saved or on screen. */
  private readonly urgent = new Set<string>();
  private readonly listeners = new Set<(snapshot: LibrarySnapshot) => void>();
  private snapshotCache: LibrarySnapshot | null = null;
  private stopListening: () => void = () => {};

  private readonly repository: DraftRepository;
  private readonly client: LibraryClient;

  private readonly previews: Previews;

  constructor(repository: DraftRepository, client: LibraryClient = new LibraryClient()) {
    this.repository = repository;
    this.client = client;
    this.previews = new Previews(client, async (ids) => (await repository.peekBodies?.(ids)) ?? new Map());
  }

  /** While a diagram is open nothing is listed or read: a save there is looked at back on Home. */
  refresh(): Promise<void> {
    if (this.paused) {
      this.missed = true;
      return Promise.resolve();
    }
    return this.relist();
  }

  preview(id: string, look: PreviewLook, lookKey: string): Promise<PreviewImage | null> {
    const entry = this.entries.get(id);
    return entry ? this.previews.get(id, entry.revision, look, lookKey) : Promise.resolve(null);
  }

  draw(input: unknown, look: PreviewLook): Promise<{ svg: string; background?: string } | null> {
    if (!this.client.renders) return Promise.resolve(null);
    return this.client.render('draw', input, { ...look, whole: true }).then((reply) => ('failed' in reply ? null : { svg: reply.svg, ...(reply.background ? { background: reply.background } : {}) }));
  }

  /** Lists the library and starts reading what has not been read. Resolves once listed. */
  /** Told which diagrams were deleted for good, to forget what else was kept for them. */
  onPurged: (ids: readonly string[]) => void = () => {};

  async start(now = Date.now()): Promise<void> {
    await this.relist();
    // Another tab's change; what this one wrote is in already.
    this.stopListening = onLibraryChanged((fromHere) => {
      if (!fromHere) void this.relist();
    });
    // What has been in Recently deleted for 30 days goes now, and only once the library's own store
    // was read: a store that can't be read marks nothing deleted, so nothing goes.
    const expired = [...this.entries.values()].filter((entry) => entry.meta.deletedAt !== undefined && now - entry.meta.deletedAt >= DELETED_KEPT_MS);
    if (!this.readOnly && expired.length > 0) await this.purge(expired.map((entry) => entry.id));
    void this.readOn();
  }

  async setFolio(project: string, change: FolioChange): Promise<boolean> {
    const done = !this.readOnly && (await patchFolio(project, change));
    if (done) await this.relist();
    return done;
  }

  removable(entry: LibraryEntry): boolean {
    return !this.readOnly && entry.origin === 'browser';
  }

  remove(ids: readonly string[]): Promise<boolean> {
    return this.update([{ op: 'delete', ids: [...ids] }]);
  }

  /** `true` only when every one of them was in Recently deleted and is back: one purged meanwhile is gone. */
  async restore(ids: readonly string[]): Promise<boolean> {
    const changed = await this.apply([{ op: 'undelete', ids: [...ids] }]);
    return changed !== null && ids.every((id) => changed.has(id));
  }

  async deleted(): Promise<DeletedItem[]> {
    return [...this.entries.values()]
      .filter((entry) => entry.meta.deleted !== undefined)
      .map((entry) => {
        const at = entry.meta.deletedAt ?? entry.updatedAt;
        return { id: entry.id, title: givenName(entry), deletedAt: at, expiresAt: at + DELETED_KEPT_MS, ...(entry.project ? { project: entry.project } : {}) };
      })
      .sort((a, b) => b.deletedAt - a.deletedAt || (a.id < b.id ? -1 : 1));
  }

  /** Deletes for good what is still in Recently deleted: claimed first, then the diagram itself. */
  async purge(ids: readonly string[]): Promise<string[]> {
    if (this.readOnly) return [];
    const claimed = await claimDeleted(ids);
    const gone: string[] = [];
    for (const id of claimed) {
      try {
        await this.repository.remove(id);
        gone.push(id);
      } catch {
        // Claimed but still there: it shows again as an ordinary diagram, never lost.
      }
    }
    if (claimed.length > 0) await forgetEntries(gone);
    if (gone.length > 0) this.onPurged(gone);
    await this.relist();
    return gone;
  }

  close(): void {
    this.closed = true;
    this.stopListening();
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
    const read = entries.filter((entry) => entry.derivedState === 'fresh').length;
    this.snapshotCache = {
      entries,
      projects: [...this.projects.values()].map((project) => {
        const folio = this.folios.get(project.id);
        return { id: project.id, name: project.name, ...(folio ? { folio } : {}) };
      }),
      collections: this.collections,
      coverage: [{ root: ROOT, state: 'complete', listed: entries.length, read }],
      readOnly: this.readOnly,
    };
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
      name: givenName(entry),
      project: entry.project,
      projectName: entry.project ? this.projects.get(entry.project)?.name : undefined,
      pinned: entry.meta.pinned,
      archived: entry.meta.archived !== undefined,
      activity: Math.max(entry.updatedAt, entry.meta.openedAt ?? 0),
    };
  }

  /** The relist running now, and the one asked for while it ran (which every later ask joins). */
  private listing: Promise<void> = Promise.resolve();
  private nextListing: Promise<void> | null = null;

  /**
   * Lists summaries and decisions again; call after a save, delete or import. One at a time: two
   * running at once could finish out of order and leave the older listing standing. An ask while
   * one runs waits for a fresh one after it, so the newest always wins and its asker sees it.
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
    const [summaries, projects, state] = await Promise.all([
      this.repository.list(),
      this.repository.listProjects().catch(() => [] as Project[]),
      readLibraryState(),
    ]);
    if (this.closed) return;
    this.readOnly = state === null;
    // Listed by name: the store hands them back in the order of their random ids.
    this.collections = [...(state?.collections ?? [])].sort(byCollectionName);
    this.folios = state?.folios ?? new Map();
    this.projects = new Map(projects.map((project) => [project.id, project]));
    if (state && state.epoch !== this.epoch) {
      this.epoch = state.epoch;
      this.fresh = new Map();
      this.loaded = false;
    }
    // Kept records are read once a session (and again after a clear), handed to the worker and let go.
    const kept = this.loaded ? new Map<string, { revision: string; derived: Derived }>() : await readDerived(this.epoch);
    this.loaded = true;
    for (const [id, record] of kept) {
      this.fresh.set(id, record.revision);
      this.facts.set(id, { revision: record.revision, facts: factsOf(record.derived) });
    }
    this.client.current(ROOT, 0, this.epoch);
    const next = new Map<string, LibraryEntry>();
    for (const summary of summaries) {
      const revision = revisionOf(summary);
      const freshAt = this.fresh.get(summary.id);
      next.set(summary.id, {
        id: summary.id,
        root: ROOT,
        origin: 'browser',
        name: summary.title,
        documentId: summary.id,
        shape: summary.shape,
        project: summary.projectId,
        updatedAt: summary.updatedAt,
        createdAt: summary.createdAt,
        available: true,
        revision,
        derivedState: freshAt === revision ? 'fresh' : this.client.reads && this.repository.peekBodies ? 'pending' : 'stale',
        ...(this.facts.get(summary.id)?.revision === revision ? { facts: this.facts.get(summary.id)!.facts } : {}),
        meta: state?.meta.get(summary.id) ?? {},
      });
    }
    const gone = [...this.entries.keys()].filter((id) => !next.has(id));
    this.entries = next;
    this.client.forget(gone);
    this.client.rows([...next.values()].map((entry) => this.rowOf(entry)), true);
    this.client.load(
      [...next.values()].flatMap((entry) => {
        const record = kept.get(entry.id);
        return record && record.revision === entry.revision ? [{ row: this.rowOf(entry), derived: record.derived }] : [];
      }),
    );
    this.changed();
    void this.readOn();
  }

  /** Stops reading diagrams (a diagram is open); `resume` carries on where it stopped. */
  pause(): void {
    this.paused = true;
  }

  readingPaused(): boolean {
    return this.paused;
  }

  resume(): void {
    this.paused = false;
    if (this.missed) {
      this.missed = false;
      void this.relist();
    } else void this.readOn();
  }

  /** Reads these next, ahead of the rest: a diagram just saved, or entries on screen. */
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

  /** The next diagrams to read, urgent ones first, and whether any were (said now: `urgent` is emptied here). */
  private nextBatch(): { ids: string[]; urgent: boolean } {
    const batch: string[] = [];
    for (const id of this.urgent) {
      this.urgent.delete(id);
      if (this.entries.get(id)?.derivedState === 'pending') batch.push(id);
      if (batch.length === READ_BATCH) return { ids: batch, urgent: true };
    }
    const urgent = batch.length > 0;
    for (const entry of this.entries.values()) {
      if (entry.derivedState === 'pending' && !batch.includes(entry.id)) batch.push(entry.id);
      if (batch.length === READ_BATCH) break;
    }
    return { ids: batch, urgent };
  }

  /** One batch at a time, until nothing is left, the library is closed or a diagram opens. */
  private async readOn(): Promise<void> {
    if (this.reading || this.paused || this.closed || !this.client.reads || !this.repository.peekBodies) return;
    this.reading = true;
    try {
      for (let next = this.nextBatch(); next.ids.length > 0 && !this.paused && !this.closed; next = this.nextBatch()) {
        const batch = next.ids;
        const epoch = this.epoch;
        const revisions = new Map(batch.map((id) => [id, this.entries.get(id)!.revision]));
        const bodies = await this.repository.peekBodies(batch);
        const items = batch.flatMap((id) => (bodies.has(id) ? [{ id, revision: revisions.get(id)!, input: bodies.get(id) }] : []));
        for (const id of batch) if (!bodies.has(id)) this.mark(id, revisions.get(id)!, 'unreadable');
        const reply = items.length > 0 ? await this.client.read(ROOT, 0, epoch, next.urgent ? 2 : 3, items) : { results: [], dropped: false };
        if (reply.dropped || epoch !== this.epoch || this.closed) {
          // A worker that has failed answers every read as dropped, and its entries stay waiting: asked
          // for again, their bodies were read out of storage again for it, without end.
          if (!this.client.reads) this.giveUpReading();
          continue;
        }
        const keep: { id: string; revision: string; derived: Derived }[] = [];
        for (const result of reply.results) {
          if (result.derived) {
            keep.push({ id: result.id, revision: result.revision, derived: result.derived });
            this.fresh.set(result.id, result.revision);
            const facts = factsOf(result.derived);
            this.facts.set(result.id, { revision: result.revision, facts });
            this.mark(result.id, result.revision, 'fresh');
            const entry = this.entries.get(result.id);
            if (entry && entry.revision === result.revision) this.entries.set(result.id, { ...entry, facts });
          } else {
            this.mark(result.id, result.revision, result.failed ?? 'unreadable');
          }
        }
        await putDerived(epoch, keep);
        this.changed();
      }
    } finally {
      this.reading = false;
    }
  }

  /** Nothing more will be read this session (the worker failed): what waited says it was not read. */
  private giveUpReading(): void {
    for (const [id, entry] of this.entries) if (entry.derivedState === 'pending') this.entries.set(id, { ...entry, derivedState: 'stale' });
    this.changed();
  }

  /** Sets an entry's read state, if it is still at the revision that was read. */
  private mark(id: string, revision: string, state: LibraryEntry['derivedState']): void {
    const entry = this.entries.get(id);
    if (entry && entry.revision === revision) this.entries.set(id, { ...entry, derivedState: state });
  }

  /** Diagrams in Recently deleted are left out of what search finds. */
  async search(query: string, options: { limit?: number; archived?: boolean } = {}): Promise<SearchReply | null> {
    const reply = await this.client.search(query, options);
    if (!reply) return reply;
    const hits = reply.result.hits.filter((hit) => this.entries.get(hit.id)?.meta.deleted === undefined);
    return hits.length === reply.result.hits.length ? reply : { ...reply, result: { ...reply.result, hits, total: reply.result.total - (reply.result.hits.length - hits.length) } };
  }

  /** Applies decisions; the list and the search index follow at once. */
  async update(patches: readonly MetaPatch[]): Promise<boolean> {
    return (await this.apply(patches)) !== null;
  }

  private async apply(patches: readonly MetaPatch[]): Promise<Map<string, UserMeta> | null> {
    if (this.readOnly) return null;
    const changed = await patchLibrary(patches);
    if (!changed) return null;
    const rows: CatalogRow[] = [];
    for (const [id, meta] of changed) {
      const entry = this.entries.get(id);
      if (!entry) continue;
      const next = { ...entry, meta: meta as UserMeta };
      this.entries.set(id, next);
      rows.push(this.rowOf(next));
    }
    this.client.rows(rows);
    this.changed();
    return changed;
  }

  async createCollection(name: string, rule?: SavedSearch): Promise<{ id: string; name: string } | null> {
    if (this.readOnly) return null;
    const made = await createCollection(name, rule);
    if (made) await this.relist();
    return made;
  }

  async renameCollection(id: string, name: string): Promise<boolean> {
    const done = !this.readOnly && (await renameCollection(id, name));
    if (done) await this.relist();
    return done;
  }

  async deleteCollection(id: string): Promise<boolean> {
    const done = !this.readOnly && (await deleteCollection(id));
    if (done) await this.relist();
    return done;
  }

  /** Throws away everything read from diagrams and reads them again; decisions are untouched. */
  async clearCache(): Promise<boolean> {
    const epoch = await clearLibraryCache();
    if (epoch === null) return false;
    this.epoch = epoch;
    this.fresh = new Map();
    this.client.current(ROOT, 0, epoch);
    // Waiting only while something will read it, as a listing has it.
    const unread = this.client.reads && this.repository.peekBodies ? 'pending' : 'stale';
    for (const [id, entry] of this.entries) this.entries.set(id, { ...entry, derivedState: unread });
    this.changed();
    void this.readOn();
    return true;
  }
}
