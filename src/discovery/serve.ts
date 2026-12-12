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
 *
 * A worker may be kept between runs. Then it holds two things for the next: a parse cache of Java
 * and build files (`cache.ts`), keyed by their text's hash, and what its last few runs found
 * (`Findings`), each under the `share` key its request carried. A request with a key it holds is
 * told from that without listing or reading anything, as its own connection's snapshot. What is
 * held is facts, locations and hashes, never a file's text or a configuration value; it goes when
 * the worker does, and the page ends the worker on any failure, hang or refused answer.
 */

import { cleanSourceName } from '../document/sources';
import type { ParseCache } from './cache';
import { parseSnapshot, type Snapshot } from './contract';
import type { FromWorker, Port, RunCounts, RunRequest, ToWorker } from './protocol';
import { listingTokens, normalizeScope, type ReadResult, type RepoListing, type RepoReader } from './reader';
import { checkedConnection, DEFAULT_BUDGET, DiscoveryError, findingsOf, snapshotFrom, type Findings, type Provider, type SnapshotOptions } from './run';

const NOT_LISTED: RepoListing = { paths: [], truncated: true };
const NOT_READ: ReadResult = { status: 'unreadable' };

interface Running {
  cancel(): void;
  answer(ask: number, value: RepoListing | ReadResult): void;
}

function listingOf(value: unknown): RepoListing {
  const raw = value as Partial<RepoListing> | null;
  if (!raw || !Array.isArray(raw.paths)) return NOT_LISTED;
  // Tokens are kept only beside a list of paths that is kept whole, so each stays with its own.
  const whole = raw.paths.every((path) => typeof path === 'string');
  const tokens = whole ? listingTokens(raw.paths, raw.tokens) : undefined;
  return { paths: raw.paths.filter((path): path is string => typeof path === 'string'), truncated: raw.truncated !== false, ...(tokens ? { tokens } : {}) };
}

/** Findings kept for the next runs, by `share`. */
const MEMO = 4;

export interface ServeOptions {
  /** The parse cache this worker keeps for its life (`createParseCache`). */
  cache?: ParseCache;
}

/** What a kept worker remembers of what it found: at most `MEMO`, the least recently used going first. */
interface Memo {
  get(share: string): Findings | undefined;
  set(share: string, findings: Findings): void;
}

function memo(): Memo {
  const held = new Map<string, Findings>();
  return {
    get(share) {
      const findings = held.get(share);
      if (findings === undefined) return undefined;
      held.delete(share);
      held.set(share, findings);
      return findings;
    },
    set(share, findings) {
      held.delete(share);
      held.set(share, findings);
      while (held.size > MEMO) held.delete(held.keys().next().value!);
    },
  };
}

/**
 * Whether findings answer this request as a reading would: read under the same folder, name,
 * budget and readers. The key is the page's, so what it stands for is checked here too.
 */
function fits(findings: Findings, request: RunRequest, providers: readonly Provider[]): boolean {
  const readers = [...providers].map(({ id, version }) => `${id}@${version}`).sort();
  return (
    findings.scope === normalizeScope(request.scope ?? '') &&
    findings.sourceName === cleanSourceName(request.source.name) &&
    findings.budget === Math.max(0, Math.floor(request.budget ?? DEFAULT_BUDGET)) &&
    findings.providers.length === readers.length &&
    findings.providers.every(({ id, version }, index) => `${id}@${version}` === readers[index])
  );
}

/** Whether findings may be told again: a reading that ran as any other would, not one that was stopped or that the page failed. */
const shareable = (findings: Findings): boolean => findings.listed && findings.stopped !== 'cancelled' && !findings.counts.unreadable;

/**
 * A turn of the thread, so a `cancel` waiting to be heard is heard while files are answered from
 * the cache. A message to itself, not a timer: nothing waits on a clock.
 */
function turn(): Promise<void> {
  if (typeof MessageChannel === 'undefined') return Promise.resolve();
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

function start(port: Port<ToWorker, FromWorker>, providers: readonly Provider[], run: number, request: RunRequest, kept: { cache?: ParseCache; memo: Memo }, ended: () => void): Running {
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
  const connection: SnapshotOptions = {
    source: request.source,
    ...(request.revision === undefined ? {} : { revision: request.revision }),
    ...(request.key === undefined ? {} : { key: request.key }),
    ...(earlier?.ok ? { previous: earlier.snapshot } : {}),
  };
  const share = typeof request.share === 'string' && request.share !== '' ? request.share : undefined;

  const told = async (): Promise<{ snapshot: Snapshot; counts: RunCounts }> => {
    const started = Date.now();
    // The connection is held to what it must be before anything is read, as `discover` holds it.
    checkedConnection(connection);
    // A run that must be sure reads for itself, whatever was found before.
    const held = share !== undefined && request.tokens !== 'ignore' ? kept.memo.get(share) : undefined;
    if (held !== undefined && fits(held, request, providers)) return { snapshot: snapshotFrom(held, { ...connection, started }), counts: { discovered: false, read: 0, parsed: 0, cachedParses: 0 } };
    const findings = await findingsOf(reader, {
      source: request.source,
      ...(request.scope === undefined ? {} : { scope: request.scope }),
      ...(request.budget === undefined ? {} : { budget: request.budget }),
      ...(kept.cache === undefined ? {} : { cache: kept.cache, pause: turn }),
      ...(typeof request.root === 'string' ? { root: request.root } : {}),
      ...(request.tokens === 'ignore' || request.tokens === 'use' ? { tokens: request.tokens } : {}),
      providers,
      signal: stop.signal,
      // How far it is, as the run itself counts it. Nothing is said once it was stopped.
      onProgress: (progress) => void (stop.signal.aborted || port.postMessage({ type: 'progress', run, progress })),
    });
    if (share !== undefined && shareable(findings)) kept.memo.set(share, findings);
    const { read, parsed, cachedParses } = findings.counts;
    return { snapshot: snapshotFrom(findings, { ...connection, started }), counts: { discovered: true, read, parsed, cachedParses } };
  };

  void told()
    .then(
      ({ snapshot, counts }) => port.postMessage({ type: 'done', run, snapshot, counts }),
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
export function serveDiscovery(port: Port<ToWorker, FromWorker>, providers: readonly Provider[], options: ServeOptions = {}): void {
  const runs = new Map<number, Running>();
  const kept = { ...(options.cache === undefined ? {} : { cache: options.cache }), memo: memo() };
  port.onmessage = (event) => {
    const message = event.data;
    if (!message || typeof message !== 'object' || typeof message.run !== 'number') return;
    if (message.type === 'run') {
      if (runs.has(message.run)) return;
      runs.set(
        message.run,
        start(port, providers, message.run, message.request, kept, () => runs.delete(message.run)),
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
