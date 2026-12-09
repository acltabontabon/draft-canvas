/**
 * The library worker's side (`worker.ts` starts it on a thread; tests call it in-process).
 *
 * One queue, five priorities, small units. A unit is one search, or one diagram read; between units
 * the worker lets its inbox run, so a search typed while a thousand diagrams are being read is
 * answered after at most one diagram's worth of work. A newer search replaces one still waiting.
 */

import { sha256Hex } from '../lib/sha256';
import { extract } from './extract';
import type { PreviewLook } from './preview';
import type { FromWorker, Port, Priority, ReadItem, ReadResult, ToWorker } from './protocol';
import { SearchIndex } from './searchIndex';

interface ReadJob {
  kind: 'read';
  job: number;
  root: string;
  generation: number;
  epoch: number;
  items: ReadItem[];
  next: number;
  results: ReadResult[];
}

interface RenderJob {
  kind: 'render';
  job: number;
  id: string;
  input: unknown;
  look: PreviewLook;
}

interface SearchJob {
  kind: 'search';
  job: number;
  query: string;
  limit?: number;
  archived?: boolean;
}

interface RelatedJob {
  kind: 'related';
  job: number;
  id: string;
  limit?: number;
}

type Job = ReadJob | SearchJob | RenderJob | RelatedJob;

/** The SHA-256 of a text, as hex: the platform's digest where there is one, the plain one otherwise. */
async function digest(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return sha256Hex(text);
  const bytes = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(text)));
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/** Waits for the next turn of the event loop, so messages that arrived meanwhile are handled. */
function nextTurn(): Promise<void> {
  if (typeof MessageChannel === 'undefined') return new Promise((resolve) => setTimeout(resolve, 0));
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

export interface ServeOptions {
  /** `false` where this runs on the page: reads are refused, never done on the main thread. */
  reads?: boolean;
  /** `false` where text can't be measured off the page: previews are refused and tiles keep silhouettes. */
  renders?: boolean;
}

export function serveLibrary(port: Port<ToWorker, FromWorker>, index = new SearchIndex(), options: ServeOptions = {}): void {
  const reads = options.reads ?? true;
  const renders = reads && (options.renders ?? true);
  const queues: Job[][] = [[], [], [], [], []];
  const current = new Map<string, { generation: number; epoch: number }>();
  let running = false;
  /** The job a unit of which is running now: it is answered by its own step, never as superseded. */
  let active: Job | undefined;

  const isCurrent = (job: ReadJob) => {
    const now = current.get(job.root);
    return !now || (now.generation === job.generation && now.epoch === job.epoch);
  };

  const enqueue = (priority: Priority, job: Job) => {
    if (job.kind === 'search') {
      // Only the newest search is worth answering. Searches alone are replaced: a related request
      // shares the queue, and dropping it would leave its asker waiting for ever.
      const queue = queues[0]!;
      const superseded = queue.filter((old): old is SearchJob => old.kind === 'search' && old !== active);
      queues[0] = queue.filter((old) => !superseded.includes(old as SearchJob));
      for (const old of superseded) port.postMessage({ kind: 'search', job: old.job, result: { hits: [], total: 0 }, listed: index.size, read: index.readCount, superseded: true });
    }
    queues[priority]!.push(job);
    void pump();
  };

  const take = (): Job | undefined => queues.find((queue) => queue.length > 0)?.[0];

  const finish = (job: Job) => {
    for (const queue of queues) {
      const at = queue.indexOf(job);
      if (at >= 0) queue.splice(at, 1);
    }
  };

  /** The answer for a job that could not be run: what its asker takes for nothing found. */
  const gaveUp = (job: Job) => {
    if (job.kind === 'render') port.postMessage({ kind: 'render', job: job.job, id: job.id, failed: 'unreadable' });
    else if (job.kind === 'related') port.postMessage({ kind: 'related', job: job.job, related: [] });
    else if (job.kind === 'search') port.postMessage({ kind: 'search', job: job.job, result: { hits: [], total: 0 }, listed: index.size, read: index.readCount });
    else port.postMessage({ kind: 'read', job: job.job, root: job.root, generation: job.generation, epoch: job.epoch, results: [], dropped: true });
  };

  /** Runs one unit of `job`. Returns whether the job is done. */
  const step = async (job: Job): Promise<boolean> => {
    if (job.kind === 'render') {
      if (!renders) {
        port.postMessage({ kind: 'render', job: job.job, id: job.id, failed: 'unsupported' });
        return true;
      }
      // The renderer is loaded the first time a preview is asked for, and only on the worker.
      const { renderPreview } = await import('./preview');
      const outcome = await renderPreview(job.input, job.look).catch(() => ({ ok: false as const, reason: 'unreadable' as const }));
      port.postMessage(outcome.ok ? { kind: 'render', job: job.job, id: job.id, svg: outcome.svg, width: outcome.width, height: outcome.height, background: outcome.background } : { kind: 'render', job: job.job, id: job.id, failed: outcome.reason });
      return true;
    }
    if (job.kind === 'related') {
      port.postMessage({ kind: 'related', job: job.job, related: index.related(job.id, { limit: job.limit }) });
      return true;
    }
    if (job.kind === 'search') {
      const result = index.search(job.query, { limit: job.limit, archived: job.archived });
      port.postMessage({ kind: 'search', job: job.job, result, listed: index.size, read: index.readCount });
      return true;
    }
    if (!reads || !isCurrent(job)) {
      port.postMessage({ kind: 'read', job: job.job, root: job.root, generation: job.generation, epoch: job.epoch, results: [], dropped: true });
      return true;
    }
    const item = job.items[job.next]!;
    job.next += 1;
    const outcome = extract(item.input);
    if (outcome.ok) {
      const derived = { ...outcome.value.derived, contentHash: await digest(outcome.value.canonical) };
      if (isCurrent(job)) index.putRead(item.id, derived);
      job.results.push({ id: item.id, revision: item.revision, derived });
    } else {
      job.results.push({ id: item.id, revision: item.revision, failed: outcome.reason });
    }
    if (job.next < job.items.length) return false;
    const fresh = isCurrent(job);
    port.postMessage({ kind: 'read', job: job.job, root: job.root, generation: job.generation, epoch: job.epoch, results: fresh ? job.results : [], ...(fresh ? {} : { dropped: true as const }) });
    return true;
  };

  async function pump(): Promise<void> {
    if (running) return;
    running = true;
    try {
      for (let job = take(); job; job = take()) {
        active = job;
        let done: boolean;
        try {
          done = await step(job);
        } catch {
          // A job that throws (the preview renderer's chunk not arriving, a diagram that breaks a
          // reader) is answered as one that found nothing, and leaves the queue. Left at its head it
          // was taken again by every message, threw again, and nothing behind it was ever reached:
          // search sat on "Searching…" and no preview was drawn for the rest of the session.
          gaveUp(job);
          done = true;
        }
        if (done) finish(job);
        active = undefined;
        await nextTurn();
      }
    } finally {
      active = undefined;
      running = false;
    }
  }

  port.onmessage = ({ data }) => {
    switch (data.kind) {
      case 'rows':
        if (data.replace) {
          const keep = new Set(data.rows.map((row) => row.id));
          for (const id of index.ids()) if (!keep.has(id)) index.remove(id);
        }
        for (const row of data.rows) index.updateRow(row);
        return;
      case 'load':
        for (const { row, derived } of data.records) index.put(row, derived);
        return;
      case 'forget':
        for (const id of data.ids) index.remove(id);
        return;
      case 'current':
        current.set(data.root, { generation: data.generation, epoch: data.epoch });
        return;
      case 'read':
        enqueue(data.priority, { kind: 'read', job: data.job, root: data.root, generation: data.generation, epoch: data.epoch, items: data.items, next: 0, results: [] });
        return;
      case 'search':
        enqueue(0, { kind: 'search', job: data.job, query: data.query, limit: data.limit, archived: data.archived });
        return;
      case 'render':
        enqueue(1, { kind: 'render', job: data.job, id: data.id, input: data.input, look: data.look });
        return;
      case 'related':
        // Asked by someone looking at one diagram: as soon as a search.
        enqueue(0, { kind: 'related', job: data.job, id: data.id, limit: data.limit });
        return;
    }
  };
}
