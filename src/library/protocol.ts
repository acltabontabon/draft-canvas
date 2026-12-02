/**
 * What the page and the library worker say to each other (`serve.ts`, `client.ts`).
 *
 * The page owns everything durable: it lists entries, keeps the derived records the worker hands
 * back, and decides what is current. The worker holds the search index and does the reading. Every
 * read is tagged with the root's generation and the cache epoch it was asked under; a result from
 * an older generation or epoch is dropped on both sides, so a job still in flight when a root is
 * forgotten, switched to names only or its cache cleared cannot bring back what was removed.
 */

import type { RelatedResult, SearchHit, SearchResult } from './searchIndex';
import type { PreviewLook } from './preview';
import type { CatalogRow, Derived } from './types';

/**
 * Who goes first. 0 a search someone is typing; 1 a preview on screen; 2 a diagram that just
 * changed; 3 reading the rest of the library; 4 anything speculative.
 */
export type Priority = 0 | 1 | 2 | 3 | 4;

export interface ReadItem {
  id: string;
  revision: string;
  /** The file's text, or a stored row's document. */
  input: unknown;
}

export interface ReadResult {
  id: string;
  revision: string;
  derived?: Derived;
  failed?: 'unreadable' | 'oversize';
}

export type ToWorker =
  /** Rows to rank and name entries by. `replace` drops every row not in the list. */
  | { kind: 'rows'; rows: CatalogRow[]; replace?: boolean }
  /** Derived records kept from an earlier session, indexed without reading the diagrams again. */
  | { kind: 'load'; records: { row: CatalogRow; derived: Derived }[] }
  | { kind: 'forget'; ids: string[] }
  /** Which generation of each root, and which cache epoch, is current: older queued reads are dropped. */
  | { kind: 'current'; root: string; generation: number; epoch: number }
  | { kind: 'read'; job: number; root: string; generation: number; epoch: number; priority: 2 | 3; items: ReadItem[] }
  | { kind: 'search'; job: number; query: string; limit?: number; archived?: boolean }
  /** Diagrams naming the same parts as one (`SearchIndex.related`). */
  | { kind: 'related'; job: number; id: string; limit?: number }
  /** Draws one diagram's preview (`preview.ts`), ahead of any reading. */
  | { kind: 'render'; job: number; id: string; input: unknown; look: PreviewLook };

export type FromWorker =
  | { kind: 'read'; job: number; root: string; generation: number; epoch: number; results: ReadResult[]; dropped?: true }
  | { kind: 'search'; job: number; result: SearchResult; listed: number; read: number; superseded?: true }
  | { kind: 'related'; job: number; related: RelatedResult[] }
  | { kind: 'render'; job: number; id: string; svg?: string; width?: number; height?: number; background?: string; failed?: 'unreadable' | 'complex' | 'unsupported' };

export type { RelatedResult, SearchHit, SearchResult };

/** The two ends of a worker's messages, as a test can fake them. */
export interface Port<In, Out> {
  postMessage(message: Out): void;
  onmessage: ((event: { data: In }) => void) | null;
}
