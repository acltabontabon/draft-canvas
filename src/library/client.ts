/**
 * The page's side of the library worker: starts it, numbers requests and hands each answer back to
 * whoever asked. Holds nothing durable; the hosts (`storage/libraryHost.ts`, `desktop/libraryHost.ts`)
 * decide what is listed, kept and current.
 *
 * Where no worker can be started the index runs on the page for names only: searching what is
 * listed still works, and nothing is read from a diagram there, so the page never does a worker's
 * reading on its own thread.
 */

import type { FromWorker, Port, Priority, ReadItem, ReadResult, RelatedResult, SearchResult, ToWorker } from './protocol';
import type { PreviewLook } from './preview';
import { serveLibrary } from './serve';
import type { CatalogRow, Derived } from './types';

export type ClientPort = Port<FromWorker, ToWorker> & {
  terminate?(): void;
  /** A worker's own: its script failed to load or threw outside a message, or a message could not be read. */
  onerror?: ((event: unknown) => void) | null;
  onmessageerror?: ((event: unknown) => void) | null;
};

export interface ReadReply {
  results: ReadResult[];
  /** The root's generation or the cache epoch moved on while it was read: keep none of it. */
  dropped: boolean;
}

export type RenderReply = { svg: string; width: number; height: number; background?: string } | { failed: 'unreadable' | 'complex' | 'unsupported' };

export interface SearchReply {
  result: SearchResult;
  /** Entries listed and entries read, so a partial index can say so. */
  listed: number;
  read: number;
}

function spawnWorker(): ClientPort | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'draft-canvas-library' }) as unknown as ClientPort;
  } catch {
    return null;
  }
}

/** Two ends of an in-page channel, delivering on the next task like a worker would. */
export function inPagePorts(): { page: ClientPort; worker: Port<ToWorker, FromWorker> } {
  const page: ClientPort = { onmessage: null, postMessage: (message) => setTimeout(() => worker.onmessage?.({ data: message }), 0) };
  const worker: Port<ToWorker, FromWorker> = { onmessage: null, postMessage: (message) => setTimeout(() => page.onmessage?.({ data: message }), 0) };
  return { page, worker };
}

export class LibraryClient {
  private readonly port: ClientPort;
  /** Whether diagrams can be read: only on a worker, and not on one that has failed. */
  reads: boolean;
  /** Whether previews can be drawn: only on a worker that can measure text. Set false by its first refusal. */
  renders: boolean;
  private nextJob = 1;
  private readonly reading = new Map<number, (reply: ReadReply) => void>();
  private readonly searching = new Map<number, (reply: SearchReply | null) => void>();
  private readonly relating = new Map<number, (related: RelatedResult[]) => void>();
  private readonly rendering = new Map<number, (reply: RenderReply) => void>();

  constructor(spawn: () => ClientPort | null = spawnWorker) {
    const spawned = spawn();
    if (spawned) {
      this.port = spawned;
      this.reads = true;
      this.renders = true;
    } else {
      const { page, worker } = inPagePorts();
      serveLibrary(worker, undefined, { reads: false });
      this.port = page;
      this.reads = false;
      this.renders = false;
    }
    this.port.onmessage = ({ data }) => this.receive(data);
    if (spawned) {
      // A worker whose script never loads (offline when the Library was first opened, a release
      // gone from the server under an open tab) or that dies says so here and nowhere else. Nobody
      // was listening: every question already asked, and every one after, waited for ever.
      this.port.onerror = () => this.gaveOut();
      this.port.onmessageerror = () => this.gaveOut();
    }
  }

  /** Set once the worker has failed: nothing more is sent, and every question is answered at once. */
  private failed = false;

  private gaveOut(): void {
    if (this.failed) return;
    this.failed = true;
    this.reads = false;
    this.renders = false;
    this.settle();
  }

  /** Answers everything still waiting as a closed library would. */
  private settle(): void {
    for (const resolve of this.reading.values()) resolve({ results: [], dropped: true });
    for (const resolve of this.searching.values()) resolve(null);
    for (const resolve of this.relating.values()) resolve([]);
    for (const resolve of this.rendering.values()) resolve({ failed: 'unsupported' });
    this.reading.clear();
    this.searching.clear();
    this.relating.clear();
    this.rendering.clear();
  }

  private receive(message: FromWorker): void {
    if (message.kind === 'render') {
      // A worker that can't measure text says so once; nothing more is asked of it.
      if (message.failed === 'unsupported') this.renders = false;
      const resolve = this.rendering.get(message.job);
      this.rendering.delete(message.job);
      resolve?.(message.svg !== undefined ? { svg: message.svg, width: message.width ?? 0, height: message.height ?? 0, background: message.background } : { failed: message.failed ?? 'unreadable' });
      return;
    }
    if (message.kind === 'read') {
      const resolve = this.reading.get(message.job);
      this.reading.delete(message.job);
      resolve?.({ results: message.results, dropped: message.dropped === true });
      return;
    }
    if (message.kind === 'related') {
      const resolve = this.relating.get(message.job);
      this.relating.delete(message.job);
      resolve?.(message.related);
      return;
    }
    const resolve = this.searching.get(message.job);
    this.searching.delete(message.job);
    resolve?.(message.superseded ? null : { result: message.result, listed: message.listed, read: message.read });
  }

  private send(message: ToWorker): void {
    if (this.failed) return;
    this.port.postMessage(message);
  }

  rows(rows: CatalogRow[], replace = false): void {
    this.send({ kind: 'rows', rows, replace });
  }

  load(records: { row: CatalogRow; derived: Derived }[]): void {
    if (records.length > 0) this.send({ kind: 'load', records });
  }

  forget(ids: string[]): void {
    if (ids.length > 0) this.send({ kind: 'forget', ids });
  }

  current(root: string, generation: number, epoch: number): void {
    this.send({ kind: 'current', root, generation, epoch });
  }

  read(root: string, generation: number, epoch: number, priority: Extract<Priority, 2 | 3>, items: ReadItem[]): Promise<ReadReply> {
    const job = this.nextJob++;
    if (this.failed) return Promise.resolve({ results: [], dropped: true });
    return new Promise((resolve) => {
      this.reading.set(job, resolve);
      this.send({ kind: 'read', job, root, generation, epoch, priority, items });
    });
  }

  /** Draws one diagram's preview on the worker, ahead of reading. */
  render(id: string, input: unknown, look: PreviewLook): Promise<RenderReply> {
    const job = this.nextJob++;
    if (this.failed) return Promise.resolve({ failed: 'unsupported' });
    return new Promise((resolve) => {
      this.rendering.set(job, resolve);
      this.send({ kind: 'render', job, id, input, look });
    });
  }

  /** Answers with `null` when a newer search replaced this one before it ran. */
  search(query: string, options: { limit?: number; archived?: boolean } = {}): Promise<SearchReply | null> {
    const job = this.nextJob++;
    if (this.failed) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.searching.set(job, resolve);
      this.send({ kind: 'search', job, query, ...options });
    });
  }

  /** Diagrams naming the same parts as `id`; none where its words were never read. */
  related(id: string, limit = 8): Promise<RelatedResult[]> {
    const job = this.nextJob++;
    if (this.failed) return Promise.resolve([]);
    return new Promise((resolve) => {
      this.relating.set(job, resolve);
      this.send({ kind: 'related', job, id, limit });
    });
  }

  close(): void {
    this.port.onmessage = null;
    this.port.terminate?.();
    this.settle();
  }
}
