/**
 * The page's end of a discovery run: starts the worker (`discovery/worker.ts`), answers its
 * questions through the reader it was handed for this run, and gives back the snapshot.
 *
 * The reader stays here. The desktop's goes to the shell with a handle only the page holds, and
 * the browser's holds the folder the person picked; neither is given to the worker, which parses
 * what a source holds and so is the last place to keep a way into it. The worker asks by path and
 * the page reads, for both, over one conversation (`discovery/protocol.ts`).
 *
 * Cancel is prompt on both sides, between files. From the moment it is asked for this side serves
 * no question, and a read already under way is dropped when it returns; the worker stops asking
 * and ends with what it had. It cannot stop in the middle of parsing one file: a parse runs to
 * its end on the worker's one thread, which hears nothing meanwhile, so the snapshot arrives when
 * the file in hand is done (files are bounded: a Compose file past its reader's limit is not
 * parsed at all). A run that was stopped still gives its snapshot, which says truthfully which
 * files it reached. One that does not end within `CANCEL_GRACE_MS` is taken down, with no snapshot
 * rather than an invented one.
 *
 * What the worker sends back is held to the snapshot contract again (`parseSnapshot`) before
 * anything else sees it: it was made from a source's own text. It is also held to the request
 * (`answers`): the worker parses what a source holds, so what it says it read is checked against
 * what it was asked to read. A well-formed snapshot of another source, another folder or another
 * commit is a failed run, never this source's latest.
 *
 * A run nobody stops still ends. The worker may ask only so many questions for the files it was
 * told there are (`asksFor`), which is a count and so the same on any machine; and a worker that
 * goes silent while nothing is being read for it is ended by a clock (`HANG_MS`), which is only
 * there for the parse that never returns.
 *
 * A run may keep its worker for the next (`keep`), so the parse cache and the findings it holds
 * (`discovery/serve.ts`) serve the runs after it. One worker is kept, for every run that asks to
 * keep one, and it is ended, and the next run starts cold, whenever anything goes wrong on it: a
 * hang, a cancel that did not end in time, an error, a failed run or an answer `answers` refuses.
 */

import { parseSnapshot, type Snapshot } from '../discovery/contract';
import type { FromWorker, RunCounts, RunProgress, RunRequest, ToWorker } from '../discovery/protocol';
import { normalizeScope, type RepoReader } from '../discovery/reader';
import { CURRENT_READERS } from '../discovery/sentences';
import { cleanSourceName } from '../document/sources';

/** How long a cancelled run has to say what it had before its worker is ended. */
export const CANCEL_GRACE_MS = 10_000;

/**
 * How long a worker may say nothing while nothing is being read for it. Far longer than any file a
 * reader accepts takes to parse: a hang guard, never how a run is paced.
 */
export const HANG_MS = 120_000;

/** How many times a run may ask for the listing. */
const MAX_LISTS = 8;

/**
 * How many files a run may ask for, for a listing of `files`: each reader may read each file, with
 * room for the few a run looks at twice. Past it the worker is not doing what a run does.
 */
const asksFor = (files: number): number => files * (CURRENT_READERS.length + 2) + 256;

export type RunOutcome =
  | { status: 'done'; snapshot: Snapshot; counts?: RunCounts }
  /** Stopped by the person. The snapshot is what was reached, when the run said. */
  | { status: 'cancelled'; snapshot?: Snapshot; counts?: RunCounts }
  | { status: 'failed'; reason: string };

/** A worker, as much of one as a run needs: the real thing, or a test's stand-in. */
export interface DiscoveryWorker {
  postMessage(message: ToWorker): void;
  onmessage: ((event: { data: FromWorker }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  terminate(): void;
}

export interface RunOptions {
  reader: RepoReader;
  request: RunRequest;
  signal?: AbortSignal;
  progress?: (progress: RunProgress) => void;
  /**
   * Keep the worker for the next run that asks to, with what it holds (`discovery/serve.ts`). It is
   * ended all the same when anything goes wrong, and the next run then starts a cold one.
   */
  keep?: boolean;
  /** Test seam: how a worker is started. */
  spawn?: () => DiscoveryWorker | null;
  /** Test seam: `CANCEL_GRACE_MS`. */
  graceMs?: number;
  /** Test seam: `HANG_MS`. */
  hangMs?: number;
}

function spawnWorker(): DiscoveryWorker | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('../discovery/worker.ts', import.meta.url), { type: 'module', name: 'draft-canvas-discovery' }) as unknown as DiscoveryWorker;
  } catch {
    return null;
  }
}

let spawnOverride: (() => DiscoveryWorker | null) | null = null;

/** Test seam: how every run starts its worker from here on; `null` for the real one. */
export function __setDiscoveryWorker(spawn: (() => DiscoveryWorker | null) | null): void {
  spawnOverride = spawn;
  // A worker kept from before was made some other way: the next run makes its own.
  endKeptWorker();
}

/** One run's ear on a worker that may be serving others. */
interface Listener {
  message(message: FromWorker): void;
  /** The worker failed or was ended under the run. */
  lost(): void;
}

/** A worker and the runs on it. Its messages go to the run they name. */
interface Hold {
  worker: DiscoveryWorker;
  runs: Map<number, Listener>;
  ended: boolean;
}

/** The worker kept between runs, when one is. */
let kept: Hold | null = null;

function holdOf(worker: DiscoveryWorker): Hold {
  const hold: Hold = { worker, runs: new Map(), ended: false };
  worker.onmessage = (event) => {
    const message = event.data;
    if (!message || typeof message !== 'object' || typeof message.run !== 'number') return;
    hold.runs.get(message.run)?.message(message);
  };
  // A worker that fails to load, or throws, must not leave a run waiting for ever.
  worker.onerror = () => endHold(hold);
  return hold;
}

/** Ends a worker, and every run still on it. */
function endHold(hold: Hold): void {
  if (hold.ended) return;
  hold.ended = true;
  if (kept === hold) kept = null;
  hold.worker.onmessage = null;
  hold.worker.onerror = null;
  hold.worker.terminate();
  for (const listener of [...hold.runs.values()]) listener.lost();
  hold.runs.clear();
}

/** Ends the kept worker, if there is one, and what it holds with it. The next run starts cold. */
export function endKeptWorker(): void {
  if (kept) endHold(kept);
}

/** Counts from the worker, as numbers it could have counted; anything else is not kept. */
function countsOf(raw: unknown): RunCounts | undefined {
  const counts = raw as Partial<RunCounts> | null;
  if (!counts || typeof counts !== 'object' || typeof counts.discovered !== 'boolean') return undefined;
  const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  if (!whole(counts.read) || !whole(counts.parsed) || !whole(counts.cachedParses)) return undefined;
  return { discovered: counts.discovered, read: counts.read, parsed: counts.parsed, cachedParses: counts.cachedParses };
}

const NO_WORKER = 'This browser cannot read a source in the background.';
const BROKEN = 'The source could not be read.';
const HUNG = 'Reading the source did not finish and was stopped.';

/**
 * Whether a snapshot is the answer to this request: the same source, called the same, the same
 * folder of it, read by the readers there are, at the commit and with the key it was asked with.
 */
function answers(snapshot: Snapshot, request: RunRequest): boolean {
  const readers = CURRENT_READERS.map(({ id, version }) => `${id}@${version}`).sort();
  const said = snapshot.providers.map(({ id, version }) => `${id}@${version}`).sort();
  return (
    snapshot.source.id === request.source.id &&
    snapshot.source.name === cleanSourceName(request.source.name) &&
    snapshot.scope === normalizeScope(request.scope ?? '') &&
    said.length === readers.length &&
    said.every((reader, index) => reader === readers[index]) &&
    snapshot.revision.commit === request.revision?.commit &&
    snapshot.revision.dirty === request.revision?.dirty &&
    (snapshot.revision.keyed === true) === (request.key !== undefined)
  );
}

let nextRun = 1;

/**
 * Runs discovery over `reader` on a worker of its own. Never rejects: what went wrong is an
 * outcome. Where a worker cannot be started the run fails; it is never done on the page instead,
 * which would bring the providers and their parser into the editor.
 */
export function runDiscovery(options: RunOptions): Promise<RunOutcome> {
  const { reader, request, signal, progress } = options;
  if (signal?.aborted) return Promise.resolve({ status: 'cancelled' });
  const keep = options.keep === true;
  let hold = keep && kept && !kept.ended ? kept : null;
  if (!hold) {
    const spawned = (options.spawn ?? spawnOverride ?? spawnWorker)();
    if (!spawned) return Promise.resolve({ status: 'failed', reason: NO_WORKER });
    hold = holdOf(spawned);
    if (keep) {
      if (kept) endHold(kept);
      kept = hold;
    }
  }
  const { worker } = hold;
  const run = nextRun++;

  return new Promise<RunOutcome>((resolve) => {
    let cancelled = false;
    let ended = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    /** Questions being answered on this side: the worker is waiting for the page, not hung. */
    let serving = 0;
    let lists = 0;
    let reads = 0;
    let allowed = asksFor(0);

    /** Ends the run. The worker is kept only when the run asked and it ended with a snapshot it answered. */
    const end = (outcome: RunOutcome, healthy = false) => {
      if (ended) return;
      ended = true;
      if (grace !== undefined) clearTimeout(grace);
      if (quiet !== undefined) clearTimeout(quiet);
      signal?.removeEventListener('abort', cancel);
      hold!.runs.delete(run);
      if (!keep || !healthy || hold !== kept) endHold(hold!);
      resolve(outcome);
    };

    function cancel() {
      if (cancelled || ended) return;
      cancelled = true;
      // From here the grace is the only clock.
      if (quiet !== undefined) clearTimeout(quiet);
      try {
        worker!.postMessage({ type: 'cancel', run });
      } catch {
        end({ status: 'cancelled' });
        return;
      }
      grace = setTimeout(() => end({ status: 'cancelled' }), options.graceMs ?? CANCEL_GRACE_MS);
    }

    /** Whether a question may still be served, or its answer sent. */
    const live = () => !cancelled && !ended;

    /** Starts the silence clock again, unless the page is the one being waited for. */
    const heard = () => {
      if (quiet !== undefined) clearTimeout(quiet);
      quiet = undefined;
      if (ended || cancelled || serving > 0) return;
      quiet = setTimeout(() => end({ status: 'failed', reason: HUNG }), options.hangMs ?? HANG_MS);
    };
    const served = () => {
      serving -= 1;
      heard();
    };
    const send = (message: ToWorker) => {
      if (!live()) return;
      try {
        worker.postMessage(message);
      } catch {
        end({ status: 'failed', reason: BROKEN });
      }
    };

    const hear = (message: FromWorker) => {
      if (message.type === 'list') {
        if (!live()) return;
        if (++lists > MAX_LISTS) return end({ status: 'failed', reason: BROKEN });
        serving += 1;
        heard();
        void reader
          .list()
          .then(
            (listing) => {
              if (Array.isArray(listing.paths)) allowed = Math.max(allowed, asksFor(listing.paths.length));
              send({ type: 'listed', run, ask: message.ask, listing });
            },
            () => send({ type: 'listed', run, ask: message.ask, listing: { paths: [], truncated: true } }),
          )
          .then(served);
      } else if (message.type === 'read') {
        if (!live() || typeof message.path !== 'string') return;
        // More questions than a run over this listing asks: whatever is asking is not one.
        if (++reads > allowed) return end({ status: 'failed', reason: BROKEN });
        serving += 1;
        heard();
        void reader
          .read(message.path)
          .then(
            (result) => send({ type: 'file', run, ask: message.ask, result }),
            () => send({ type: 'file', run, ask: message.ask, result: { status: 'unreadable' } }),
          )
          .then(served);
      } else if (message.type === 'progress') {
        heard();
        if (live()) progress?.(message.progress);
      } else if (message.type === 'done') {
        const parsed = parseSnapshot(message.snapshot);
        // Held to what was asked as well as to what a snapshot is. A stopped run's snapshot that
        // is not this request's is not kept either: stopped, with nothing. Nor is the worker that sent it.
        if (!parsed.ok || !answers(parsed.snapshot, request)) end(cancelled ? { status: 'cancelled' } : { status: 'failed', reason: BROKEN });
        else {
          const counts = countsOf(message.counts);
          end({ status: cancelled ? 'cancelled' : 'done', snapshot: parsed.snapshot, ...(counts ? { counts } : {}) }, true);
        }
      } else if (message.type === 'failed') {
        end(cancelled ? { status: 'cancelled' } : { status: 'failed', reason: typeof message.reason === 'string' ? message.reason : BROKEN });
      }
    };
    hold!.runs.set(run, {
      message: hear,
      lost: () => end(cancelled ? { status: 'cancelled' } : { status: 'failed', reason: BROKEN }),
    });

    signal?.addEventListener('abort', cancel, { once: true });
    try {
      worker.postMessage({ type: 'run', run, request });
      heard();
    } catch {
      end({ status: 'failed', reason: BROKEN });
    }
  });
}
