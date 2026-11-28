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
 * anything else sees it: it was made from a source's own text.
 */

import { parseSnapshot, type Snapshot } from '../discovery/contract';
import type { FromWorker, RunProgress, RunRequest, ToWorker } from '../discovery/protocol';
import type { RepoReader } from '../discovery/reader';

/** How long a cancelled run has to say what it had before its worker is ended. */
export const CANCEL_GRACE_MS = 10_000;

export type RunOutcome =
  | { status: 'done'; snapshot: Snapshot }
  /** Stopped by the person. The snapshot is what was reached, when the run said. */
  | { status: 'cancelled'; snapshot?: Snapshot }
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
  /** Test seam: how a worker is started. */
  spawn?: () => DiscoveryWorker | null;
  /** Test seam: `CANCEL_GRACE_MS`. */
  graceMs?: number;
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
}

const NO_WORKER = 'This browser cannot read a source in the background.';
const BROKEN = 'The source could not be read.';

let nextRun = 1;

/**
 * Runs discovery over `reader` on a worker of its own. Never rejects: what went wrong is an
 * outcome. Where a worker cannot be started the run fails; it is never done on the page instead,
 * which would bring the providers and their parser into the editor.
 */
export function runDiscovery(options: RunOptions): Promise<RunOutcome> {
  const { reader, request, signal, progress } = options;
  if (signal?.aborted) return Promise.resolve({ status: 'cancelled' });
  const worker = (options.spawn ?? spawnOverride ?? spawnWorker)();
  if (!worker) return Promise.resolve({ status: 'failed', reason: NO_WORKER });
  const run = nextRun++;

  return new Promise<RunOutcome>((resolve) => {
    let cancelled = false;
    let ended = false;
    let grace: ReturnType<typeof setTimeout> | undefined;

    const end = (outcome: RunOutcome) => {
      if (ended) return;
      ended = true;
      if (grace !== undefined) clearTimeout(grace);
      signal?.removeEventListener('abort', cancel);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      resolve(outcome);
    };

    function cancel() {
      if (cancelled || ended) return;
      cancelled = true;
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

    worker.onmessage = (event) => {
      const message = event.data;
      if (!message || typeof message !== 'object' || message.run !== run) return;
      if (message.type === 'list') {
        if (!live()) return;
        void reader.list().then(
          (listing) => live() && worker.postMessage({ type: 'listed', run, ask: message.ask, listing }),
          () => live() && worker.postMessage({ type: 'listed', run, ask: message.ask, listing: { paths: [], truncated: true } }),
        );
      } else if (message.type === 'read') {
        if (!live() || typeof message.path !== 'string') return;
        void reader.read(message.path).then(
          (result) => live() && worker.postMessage({ type: 'file', run, ask: message.ask, result }),
          () => live() && worker.postMessage({ type: 'file', run, ask: message.ask, result: { status: 'unreadable' } }),
        );
      } else if (message.type === 'progress') {
        if (live()) progress?.(message.progress);
      } else if (message.type === 'done') {
        const parsed = parseSnapshot(message.snapshot);
        if (!parsed.ok) end(cancelled ? { status: 'cancelled' } : { status: 'failed', reason: BROKEN });
        else end({ status: cancelled ? 'cancelled' : 'done', snapshot: parsed.snapshot });
      } else if (message.type === 'failed') {
        end(cancelled ? { status: 'cancelled' } : { status: 'failed', reason: typeof message.reason === 'string' ? message.reason : BROKEN });
      }
    };
    // A worker that fails to load, or throws, must not leave the run waiting for ever.
    worker.onerror = () => end(cancelled ? { status: 'cancelled' } : { status: 'failed', reason: BROKEN });

    signal?.addEventListener('abort', cancel, { once: true });
    try {
      worker.postMessage({ type: 'run', run, request });
    } catch {
      end({ status: 'failed', reason: BROKEN });
    }
  });
}
