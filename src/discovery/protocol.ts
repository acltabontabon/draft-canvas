/**
 * What the page and the discovery worker say to each other (`serve.ts` is the worker's end,
 * `src/sources/discoveryClient.ts` the page's).
 *
 * The worker holds no way to the source. It asks the page for the listing and for each file by
 * path, and the page answers through the reader it was handed for that run: the desktop's, which
 * goes to the shell with a handle only the page holds, or the browser's, over a folder the person
 * picked. So one conversation serves both, the rules about what is read are applied in one place
 * on the page's side, and the thread that parses what a source holds has nothing but paths to ask
 * with.
 *
 * Every message names its run. A message for a run that has ended is dropped by whoever gets it.
 */

import type { Snapshot } from './contract';
import type { ReadResult, RepoListing } from './reader';
import type { RunProgress } from './run';

/** `DiscoverOptions` without what cannot cross a thread: the providers and the signal are the worker's own. */
export interface RunRequest {
  source: { id: string; name: string };
  scope?: string;
  budget?: number;
  previous?: Snapshot;
  revision?: { commit?: string; dirty?: boolean };
  /** `DiscoverOptions.key`: the connection's own secret, so the snapshot's digest of what was read is keyed. */
  key?: string;
  /**
   * A key the page built from this connection's own observation in this run of the app (the folder,
   * its tree, the line of work, the commit, the readers, the budget, the source's name). A kept
   * worker that found something under the same key tells it again under this request's source,
   * key and earlier snapshot without listing or reading. Never sent with a run that must be sure.
   */
  share?: string;
  /** `DiscoverOptions.root`: the folder the listing's tokens were made for. */
  root?: string;
  /** `DiscoverOptions.tokens`: `'ignore'` for a run that must be sure. */
  tokens?: 'use' | 'ignore';
}

/** How a run went on the worker, for whoever measures it: no part of the snapshot, and nothing is decided by it. */
export interface RunCounts {
  /** `false` when what was found was told again from an earlier run under the same `share`. */
  discovered: boolean;
  /** Files the worker asked the page for. */
  read: number;
  /** Files whose text a reader parsed. */
  parsed: number;
  /** Files answered from what an earlier run parsed of the same text. */
  cachedParses: number;
}

export type ToWorker =
  | { type: 'run'; run: number; request: RunRequest }
  /** The answer to a `list`. */
  | { type: 'listed'; run: number; ask: number; listing: RepoListing }
  /** The answer to a `read`. */
  | { type: 'file'; run: number; ask: number; result: ReadResult }
  /** Stop: ask for nothing more, and say what there is. */
  | { type: 'cancel'; run: number };

export type { RunProgress } from './run';

export type FromWorker =
  | { type: 'list'; run: number; ask: number }
  | { type: 'read'; run: number; ask: number; path: string }
  | { type: 'progress'; run: number; progress: RunProgress }
  /** The run ended, stopped or not: the snapshot says which files it reached. */
  | { type: 'done'; run: number; snapshot: Snapshot; counts?: RunCounts }
  /** The request itself was wrong. Never a failure of the source: that is a snapshot too. */
  | { type: 'failed'; run: number; reason: string };

/** One end of the conversation: a worker's own scope, or the page's hold on a worker. */
export interface Port<In, Out> {
  postMessage(message: Out): void;
  onmessage: ((event: { data: In }) => void) | null;
}
