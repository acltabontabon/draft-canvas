/**
 * The worker's end of a discovery run: `discover`, over a reader that asks the page.
 *
 * Stopping is prompt and truthful. On `cancel` the run's signal is raised and every question still
 * waiting for the page is answered here, at once, as "not read": the run stops asking, takes
 * nothing that arrives late, and ends with the snapshot of what it had reached, each unread file
 * marked as such by the run itself. Nothing waits for the page to notice.
 *
 * Prompt between files, that is. A reader that is in the middle of parsing one file when the
 * signal is raised finishes that parse first: a parse cannot be interrupted on the thread it runs
 * on, and no message is heard until it returns. What bounds the wait is that the file being
 * parsed is bounded (a Compose file past its reader's limit is skipped, not parsed), and behind
 * that the page's own patience (`sources/discoveryClient.ts` ends a worker that stays silent).
 */

import { parseSnapshot } from './contract';
import type { FromWorker, Port, RunRequest, ToWorker } from './protocol';
import type { ReadResult, RepoListing, RepoReader } from './reader';
import { discover, DiscoveryError, type Provider } from './run';

const NOT_LISTED: RepoListing = { paths: [], truncated: true };
const NOT_READ: ReadResult = { status: 'unreadable' };

interface Running {
  cancel(): void;
  answer(ask: number, value: RepoListing | ReadResult): void;
}

function listingOf(value: unknown): RepoListing {
  const raw = value as Partial<RepoListing> | null;
  if (!raw || !Array.isArray(raw.paths)) return NOT_LISTED;
  return { paths: raw.paths.filter((path): path is string => typeof path === 'string'), truncated: raw.truncated !== false };
}

function start(port: Port<ToWorker, FromWorker>, providers: readonly Provider[], run: number, request: RunRequest, ended: () => void): Running {
  const stop = new AbortController();
  const waiting = new Map<number, { resolve: (value: RepoListing | ReadResult) => void; unread: RepoListing | ReadResult }>();
  let nextAsk = 1;

  const ask = <T extends RepoListing | ReadResult>(message: (ask: number) => FromWorker, unread: T): Promise<T> => {
    if (stop.signal.aborted) return Promise.resolve(unread);
    return new Promise<T>((resolve) => {
      const id = nextAsk++;
      waiting.set(id, { resolve: resolve as (value: RepoListing | ReadResult) => void, unread });
      port.postMessage(message(id));
    });
  };

  const reader: RepoReader = {
    list: async () => listingOf(await ask<RepoListing>((id) => ({ type: 'list', run, ask: id }), NOT_LISTED)),
    read: async (path) => ask<ReadResult>((id) => ({ type: 'read', run, ask: id, path }), NOT_READ),
  };

  // An earlier snapshot is the page's word; it is held to the contract again before it is used.
  const earlier = request.previous === undefined ? undefined : parseSnapshot(request.previous);
  void discover(reader, {
    source: request.source,
    ...(request.scope === undefined ? {} : { scope: request.scope }),
    ...(request.budget === undefined ? {} : { budget: request.budget }),
    ...(request.revision === undefined ? {} : { revision: request.revision }),
    ...(request.key === undefined ? {} : { key: request.key }),
    ...(earlier?.ok ? { previous: earlier.snapshot } : {}),
    providers,
    signal: stop.signal,
    // How far it is, as the run itself counts it. Nothing is said once it was stopped.
    onProgress: (progress) => void (stop.signal.aborted || port.postMessage({ type: 'progress', run, progress })),
  })
    .then(
      (snapshot) => port.postMessage({ type: 'done', run, snapshot }),
      (error: unknown) => port.postMessage({ type: 'failed', run, reason: error instanceof DiscoveryError ? error.message : 'The source could not be read.' }),
    )
    .finally(ended);

  return {
    cancel: () => {
      stop.abort();
      for (const { resolve, unread } of waiting.values()) resolve(unread);
      waiting.clear();
    },
    answer: (id, value) => {
      const asked = waiting.get(id);
      if (!asked) return;
      waiting.delete(id);
      asked.resolve(value);
    },
  };
}

/** Answers runs asked for over `port` with `providers`, until the worker is ended. */
export function serveDiscovery(port: Port<ToWorker, FromWorker>, providers: readonly Provider[]): void {
  const runs = new Map<number, Running>();
  port.onmessage = (event) => {
    const message = event.data;
    if (!message || typeof message !== 'object' || typeof message.run !== 'number') return;
    if (message.type === 'run') {
      if (runs.has(message.run)) return;
      runs.set(
        message.run,
        start(port, providers, message.run, message.request, () => runs.delete(message.run)),
      );
    } else if (message.type === 'cancel') {
      runs.get(message.run)?.cancel();
    } else if (message.type === 'listed') {
      runs.get(message.run)?.answer(message.ask, message.listing);
    } else if (message.type === 'file') {
      runs.get(message.run)?.answer(message.ask, message.result);
    }
  };
}
