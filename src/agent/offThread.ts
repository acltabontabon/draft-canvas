/**
 * Runs an agent request's heavy half (`jobs.ts`) off the page's main thread, on a worker, so the
 * editor stays responsive however large the request — and bounds it: repairs stop at a soft budget,
 * and a worker still busy at the hard limit is terminated and the request refused with nothing
 * changed. Where a worker isn't available, can't measure text or measures it otherwise than the
 * page does (`measureSample`), the page runs the job itself,
 * after yielding once so it can paint, under the same soft budget.
 *
 * Progress (`progress.ts`) arrives as the worker posts it, numbered, before the result; the page
 * fallback reports synchronously, so there it only ever amounts to the final state.
 */

import { getMeasurer, measureSample } from '../render/text/measure';
import { AgentError, type AgentErrorJson } from './errors';
import { runJob, type Job, type JobResult } from './jobs';
import type { Candidate, Stage } from './progress';

/** Repairs stop here; what is left unrepaired is reported, not waited for. */
export const SOFT_BUDGET_MS = 6_000;
/** A worker still busy by now is stopped. Below the shell's 30 s budget before a commit. */
export const HARD_LIMIT_MS = 20_000;
/**
 * The same for the editor's Arrange and Tidy up. Nothing waits on them but a person who can press
 * Cancel, and their own budget (`layoutPlan.ts`) ends the search long before; this is only the net
 * under a layout that does not end at all.
 */
export const LAYOUT_HARD_LIMIT_MS = 90_000;

const hardLimitOf = (job: Job) => (job.kind === 'arrange' || job.kind === 'tidy' ? LAYOUT_HARD_LIMIT_MS : HARD_LIMIT_MS);

/** What `runOffThread` rejects with when its `signal` aborts: nothing was changed or kept. */
export const cancelled = () => new DOMException('The job was cancelled.', 'AbortError');

export interface Progress {
  /** Increases with every report of one job: an older one arriving late is ignored. */
  seq: number;
  stage: Stage;
  candidate?: Candidate;
}

type Reply =
  | { id: number; unsupported: true }
  /** The worker was stopped under this job — another job ran past the hard limit — not refused by it. */
  | { id: number; stopped: true }
  | { id: number; ok: true; value: JobResult }
  | { id: number; ok: false; error: AgentErrorJson }
  | { id: number; progress: Progress };

interface Waiting {
  resolve: (reply: Exclude<Reply, { progress: Progress }>) => void;
  progress?: (progress: Progress) => void;
}

let worker: Worker | null = null;
/** The worker said it can't measure text here, or not as the page does: every job runs on the page from now on. */
let workerUnusable = false;
let nextId = 1;
const pending = new Map<number, Waiting>();

function startWorker(): Worker | null {
  if (worker) return worker;
  if (workerUnusable || typeof Worker === 'undefined') return null;
  try {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'draft-canvas-agent' });
  } catch {
    workerUnusable = true;
    return null;
  }
  worker.onmessage = (event: MessageEvent<Reply>) => {
    const waiting = pending.get(event.data.id);
    if ('progress' in event.data) {
      waiting?.progress?.(event.data.progress);
      return;
    }
    pending.delete(event.data.id);
    waiting?.resolve(event.data);
  };
  worker.onerror = () => {
    // A worker that fails to load (a CSP or bundling fault — see `workerSafeEntities` in
    // `vite.config.ts` for one that did) must not strand requests.
    workerUnusable = true;
    stopWorker('unusable');
  };
  return worker;
}

/**
 * Terminates the worker. Jobs still waiting on it are told why: `unusable` (it can't run here — they go
 * to the page) or `stopped` (another job ran away and took it down — they go to a fresh worker). The
 * two used to be one answer, so one timeout sent every later job to the main thread for the rest of the
 * session, with no hard limit left to stop them freezing the editor.
 */
function stopWorker(reason: 'unusable' | 'stopped') {
  worker?.terminate();
  worker = null;
  for (const waiting of pending.values()) {
    waiting.resolve(reason === 'unusable' ? { id: 0, unsupported: true } : { id: 0, stopped: true });
  }
  pending.clear();
}

const onPage = async (job: Job, progress?: (progress: Progress) => void, signal?: AbortSignal): Promise<JobResult> => {
  // One turn of the event loop first, so what asked for the job (a busy state, a Cancel) paints and
  // can be pressed before the page is held. A Cancel that lands in that turn stops it before it starts;
  // once it runs, the page runs it through.
  await new Promise((resolve) => setTimeout(resolve, 0));
  if (signal?.aborted) throw cancelled();
  let seq = 0;
  const result = runJob(job, performance.now() + SOFT_BUDGET_MS, (stage, candidate) => progress?.({ seq: (seq += 1), stage, ...(candidate ? { candidate } : {}) }));
  if (signal?.aborted) throw cancelled();
  return result;
};

/**
 * The worker runs one job at a time, so requests take turns here. Posting them all at once started
 * every request's hard-limit timer while it only waited in the worker's queue: a request that had
 * run for a moment could "time out", terminate the worker under the job that was really running,
 * and blame its size.
 */
let turn: Promise<unknown> = Promise.resolve();

/**
 * Runs `job` on the worker, or on the page when there is none. `signal` cancels it: the worker is
 * stopped (the only way to stop a computation) and this rejects with `cancelled()`, nothing kept; a job
 * still waiting its turn never starts.
 */
export function runOffThread(job: Job, progress?: (progress: Progress) => void, signal?: AbortSignal): Promise<JobResult> {
  if (signal?.aborted) return Promise.reject(cancelled());
  const run = turn.then(() => runNow(job, progress, signal));
  turn = run.catch(() => undefined);
  if (!signal) return run;
  // Cancel the caller's wait immediately. The queue still waits for the running job, then skips this one.
  return new Promise((resolve, reject) => {
    const abort = () => reject(cancelled());
    signal.addEventListener('abort', abort, { once: true });
    void run.then(resolve, reject).then(() => signal.removeEventListener('abort', abort));
  });
}

async function runNow(job: Job, progress?: (progress: Progress) => void, signal?: AbortSignal): Promise<JobResult> {
  if (signal?.aborted) throw cancelled();
  const thread = startWorker();
  if (!thread) return onPage(job, progress, signal);
  const id = nextId++;
  const limit = hardLimitOf(job);
  let stopOnAbort: (() => void) | undefined;
  const reply = await new Promise<Exclude<Reply, { progress: Progress }> | 'timeout'>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      // The only way to stop a runaway computation: the next request starts a fresh worker.
      stopWorker('stopped');
      resolve('timeout');
    }, limit);
    stopOnAbort = () => {
      clearTimeout(timer);
      // Jobs take turns, so the worker holds only this one: stopping it stops nothing else.
      if (pending.has(id)) stopWorker('stopped');
      resolve('timeout');
    };
    signal?.addEventListener('abort', stopOnAbort, { once: true });
    pending.set(id, {
      resolve: (answer) => {
        clearTimeout(timer);
        resolve(answer);
      },
      ...(progress ? { progress } : {}),
    });
    try {
      // With what the page measures, so a worker that measures otherwise hands the job back.
      thread.postMessage({ id, job, budgetMs: SOFT_BUDGET_MS, sample: measureSample(getMeasurer()) });
    } catch (error) {
      // A cloning failure never started a job. Its timer must not kill a later job on this worker.
      clearTimeout(timer);
      pending.delete(id);
      reject(error);
    }
  }).finally(() => {
    if (stopOnAbort) signal?.removeEventListener('abort', stopOnAbort);
  });
  // Cancelled while it ran (or while a stopped worker's job was about to start over): not a timeout,
  // not a retry.
  if (signal?.aborted) throw cancelled();
  if (reply === 'timeout') {
    throw new AgentError('LAYOUT_FAILED', `Arranging this took longer than ${limit / 1000} s and was stopped. Nothing changed.`, {
      hint: job.kind === 'arrange' || job.kind === 'tidy' ? 'Arrange or tidy a selection instead, or split the diagram into views with inside.' : 'Send fewer elements per request — build the diagram in steps, or split it into views with inside.',
    });
  }
  if ('stopped' in reply) return runNow(job, progress, signal);
  if ('unsupported' in reply) {
    workerUnusable = true;
    stopWorker('unusable');
    return onPage(job, progress, signal);
  }
  if (!reply.ok) throw new AgentError(reply.error.code, reply.error.message, { hint: reply.error.hint, retryable: reply.error.retryable, details: reply.error.details });
  return reply.value;
}

/** Test seam: whether jobs are going to the worker (false once it has failed to load or measure). */
export function __workerUsable(): boolean {
  return !workerUnusable && typeof Worker !== 'undefined';
}

/** Test seam: forget the worker, so the next job starts afresh. */
export function __resetOffThread(): void {
  stopWorker('stopped');
  workerUnusable = false;
}
