import { totals } from '../depth/tree';
import { libraryShapeOf } from '../document/shape';
import type { DraftDocument, DraftSummary, Project } from '../document/types';
import type { Receipt } from './transfer/plan';

/**
 * Persistence contract. Two implementations exist: IndexedDB (the real one) and
 * an in-memory fallback used when IndexedDB is blocked — private windows, some
 * embedded webviews, storage disabled by policy — and by unit tests.
 *
 * Nothing here talks to a network. That is the whole point.
 */
export interface DraftRepository {
  /** Human-readable name of the backing store, shown in the privacy panel. */
  readonly kind: 'indexeddb' | 'memory';
  /** True when writes survive a page reload. */
  readonly durable: boolean;

  list(): Promise<DraftSummary[]>;
  load(id: string): Promise<DraftDocument | null>;
  /**
   * The stored diagram, read with no side effects at all: nothing written back, nothing this tab
   * remembers about it changed. What a backup reads. Optional: a store whose `load` already has no
   * side effects need not offer it.
   */
  read?(id: string): Promise<DraftDocument | null>;
  /**
   * Stored diagrams as they are, unparsed, for the library worker to read (`null` for one that
   * can't be decoded, absent for one not stored). Nothing is written or remembered. Optional: a
   * store without it is listed by name only.
   */
  peekBodies?(ids: readonly string[]): Promise<Map<string, unknown>>;
  /**
   * What the last `load(id)` had to repair to open it (a dropped dangling connector, text cut to a
   * limit), handed over once and then forgotten. Optional: a store that never repairs has nothing to
   * say. A routine format upgrade isn't listed — only what changed the diagram itself.
   */
  takeRepairs?(id: string): string[] | undefined;
  /**
   * Why the last `load(id)` that returned `null` could not open the row, handed over once and then
   * forgotten — `null` alone means missing, damaged or never there. Optional, like `takeRepairs`.
   */
  takeLoadFailure?(id: string): LoadFailure | undefined;
  /**
   * The content stamp (`DraftSummary.contentStamp`) of the row as this tab last read or wrote it, if
   * it knows one. Optional: only a store that other tabs share has stamps to compare. Synchronous, so
   * a page leaving can record it beside its reload stash.
   */
  knownContentStamp?(id: string): string | undefined;
  /**
   * The content stamp a write of the document still in flight leaves on the row if it lands, set as
   * the write starts. Synchronous, for the same reason: a page leaving aborts that write, or doesn't,
   * and its reload stash can only tell which on the way back in.
   */
  writingContentStamp?(id: string): string | undefined;
  /**
   * Writes the document. With `base` — the title/project this editor last loaded or wrote — a
   * rename or move made meanwhile elsewhere (another tab's Library) is kept rather than reverted;
   * resolves with the metadata actually written when that differs from the document's own.
   */
  save(document: DraftDocument, base?: SharedMetadata, options?: SaveOptions): Promise<SharedMetadata | void>;
  /** Whether anything is stored under `id` — readable or not. */
  has(id: string): Promise<boolean>;
  /**
   * Bring to Stable (`storage/transfer/`): the receipts stored for these keys, whatever has become of
   * what they brought. Absent where a repository keeps none.
   */
  transferReceipts?(keys: string[]): Promise<Map<string, Receipt>>;
  /**
   * A brought diagram and its receipt, stored together or not at all. The receipt's generation is
   * raised over any earlier one under the same key, whose diagram has since gone.
   */
  saveTransferred?(document: DraftDocument, receipt: Receipt): Promise<void>;
  /** Records what an earlier transfer's history became, on its receipt. */
  recordTransferredHistory?(key: string, history: NonNullable<Receipt['history']>): Promise<void>;
  remove(id: string): Promise<void>;
  rename(id: string, title: string): Promise<void>;
  /** Estimated bytes used, when the browser will tell us. */
  usage(): Promise<{ usage: number; quota: number } | null>;

  /**
   * Projects — a flat, optional grouping of canvases (see `Project` in
   * `document/types.ts`). No nesting, no canvas in more than one project.
   */
  listProjects(): Promise<Project[]>;
  /** Creates or renames a project — `put`, same as `save()` for documents. */
  saveProject(project: Project): Promise<void>;
  /** Removes the project. Its canvases are reassigned to Unorganized, never deleted. */
  deleteProject(id: string): Promise<void>;
  /** Moves a canvas to a project, or to Unorganized when `projectId` is undefined. */
  moveDocumentToProject(id: string, projectId: string | undefined): Promise<void>;
}

/**
 * A stored diagram that is there but cannot be opened. `newer`: a later version of Draft Canvas
 * saved it, so it is kept exactly as it is and updating is the fix. `unreadable`: anything else.
 */
export type LoadFailure = 'newer' | 'unreadable';

export class StorageUnavailableError extends Error {
  constructor(cause?: unknown) {
    super(
      'This browser is not letting Draft Canvas store data locally. Your work is kept in memory only — export it before closing the tab.',
    );
    this.name = 'StorageUnavailableError';
    this.cause = cause;
  }
}

export interface SaveOptions {
  /** Write even though the stored copy changed or was deleted elsewhere — the user chose to keep
   *  this editor's version (see `DocumentConflictError`). */
  overwrite?: boolean;
  /**
   * The only thing that changed is where the camera is. It is remembered, but it is not content: it
   * keeps the stored copy's content stamp instead of minting a new one — otherwise another tab's next
   * real edit would be told this canvas "changed", when all anyone did was look around — and it
   * never wins against newer content. If the stored copy has moved on (another tab saved, or it was
   * deleted), the write is dropped without complaint: nobody should be asked to resolve a conflict
   * over a camera position, and the real one surfaces at the next real edit.
   */
  cameraOnly?: boolean;
}

/**
 * An open editor's save (one with a `base`) found the stored copy gone, or holding content another
 * tab saved since this one last read or wrote it. Nothing was written: carrying on would bring a
 * deleted canvas back, or replace newer work with an older copy. The user decides which wins.
 */
export class DocumentConflictError extends Error {
  readonly kind: 'changed' | 'deleted';

  constructor(kind: 'changed' | 'deleted') {
    super(
      kind === 'deleted'
        ? 'This diagram was deleted in another tab.'
        : 'This diagram was changed in another tab.',
    );
    this.name = 'DocumentConflictError';
    this.kind = kind;
  }
}

export class QuotaExceededError extends Error {
  constructor(cause?: unknown) {
    super(
      'This browser is out of storage space. Export this diagram, then free space by deleting diagrams in the Library.',
    );
    this.name = 'QuotaExceededError';
    this.cause = cause;
  }
}

/**
 * A save that would have replaced a diagram from before 2.0 could not keep a copy of it first (out
 * of space, most likely), so nothing was written: the diagram is stored as it was, and the edit is
 * still in this tab and its reload stash.
 */
export class OriginalNotKeptError extends Error {
  constructor(cause?: unknown) {
    super(
      'Couldn’t keep a copy of this diagram from before Draft Canvas 2.0, so this change isn’t saved yet. Free some space, then retry, or export the diagram.',
    );
    this.name = 'OriginalNotKeptError';
    this.cause = cause;
  }
}

export function isQuotaError(error: unknown): boolean {
  if (error instanceof QuotaExceededError) return true;
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    return error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED';
  }
  return false;
}

/** The part of a document's metadata the Library can change without opening it. */
export interface SharedMetadata {
  title: string;
  projectId?: string;
}

export function sharedMetadataOf(metadata: SharedMetadata): SharedMetadata {
  return metadata.projectId ? { title: metadata.title, projectId: metadata.projectId } : { title: metadata.title };
}

export function sameSharedMetadata(a: SharedMetadata, b: SharedMetadata): boolean {
  return a.title === b.title && a.projectId === b.projectId;
}

/**
 * Field by field: one that changed on disk since `base` while this document still carries the
 * `base` value was changed elsewhere, and wins. One this editor changed itself is kept — the
 * latest writer of a field it actually touched is the one the user last acted in.
 */
export function reconcileMetadata(document: DraftDocument, base: SharedMetadata, stored: SharedMetadata): DraftDocument {
  const metadata = { ...document.metadata };
  if (stored.title !== base.title && metadata.title === base.title) metadata.title = stored.title;
  if (stored.projectId !== base.projectId && metadata.projectId === base.projectId) {
    if (stored.projectId) metadata.projectId = stored.projectId;
    else delete metadata.projectId;
  }
  return sameSharedMetadata(metadata, document.metadata) ? document : { ...document, metadata };
}

export function summarize(document: DraftDocument): DraftSummary {
  const counts = totals(document);
  return {
    id: document.metadata.id,
    title: document.metadata.title,
    createdAt: document.metadata.createdAt,
    updatedAt: document.metadata.updatedAt,
    // Across every room: a canvas whose content lives one level down is not an empty canvas, and
    // reading it as one showed "0 shapes" in the Library and skipped it in the thumbnail sweep.
    nodeCount: counts.nodes,
    edgeCount: counts.edges,
    ...(document.metadata.projectId ? { projectId: document.metadata.projectId } : {}),
    ...(document.nodes.length > 0 ? { shape: libraryShapeOf(document.nodes, document.edges) } : {}),
  };
}
