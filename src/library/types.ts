/**
 * The library's contract: what Home, the Library and search know about a diagram without opening
 * it. Shared by the browser and the desktop app, and by the worker that reads diagrams for them.
 *
 * Four identities are kept apart, and only the first carries anything a person decided:
 * - **entry id**: the library's own name for one diagram in one place. In the browser it is the
 *   diagram's storage key; on the desktop an `e_…` id Rust mints the first time it sees a document
 *   at a location. Pins, collections and titles are keyed by it, never by a path or a document id.
 * - **location**: where it is. Only the desktop shell holds paths; the page sees a root and a
 *   project-relative path at most.
 * - **document id**: `metadata.id` from inside the file. Copies share it, so it groups copies and
 *   helps relink a move; it is never an entry's identity.
 * - **revision**: what changes when the content may have changed. It decides when a derived record
 *   is stale, and nothing else.
 */

import type { LibraryShape } from '../document/types';
import type { DepthPath } from '../depth/tree';
import type { Collection } from './meta';

/** Bump when `deriveRecord` changes what it records: every cached record is read again. */
export const EXTRACTOR_VERSION = 3;

/** Caps on what is kept of one diagram, so one huge file cannot crowd out the library. */
export const DERIVED_LIMITS = {
  labels: 400,
  labelChars: 120,
  labelBytes: 16 * 1024,
  kinds: 64,
  sources: 32,
} as const;

/**
 * One piece of text a diagram is found by, and where it is drawn: the words, the element's id, the
 * room it is in (an index into `Derived.rooms`) and whether it names the element (`0`: a shape's or
 * flow's name) or describes it (`1`: a connector's words, a technology, a description). A tuple, so
 * ten thousand diagrams' worth of labels are not ten thousand times their key names.
 */
export type Label = readonly [text: string, elementId: string, room: number, detail: 0 | 1];

/**
 * What the library reads out of one diagram. Rebuildable at any time from the file itself, so it
 * may be thrown away whole; it never holds anything a person chose.
 */
export interface Derived {
  v: number;
  /** The title written in the file, as it is. */
  title: string;
  documentId: string;
  labels: Label[];
  /** The rooms labels are in, outermost first; `[]`, the top of the diagram, is always first. */
  rooms: DepthPath[];
  /** Each room's name, the name of the shape it is inside (`''` for the top), for saying where a label is. */
  roomNames: string[];
  /** Shape types and kinds present, folded (`service`, `database`, `postgres`…), sorted. */
  kinds: string[];
  counts: { nodes: number; edges: number; flows: number; rooms: number };
  shape: LibraryShape;
  /** SHA-256 of what is drawn, without the title, ids of the file, cameras or times: equal for copies. */
  contentHash: string;
  /** The names of the sources this diagram lists as connected. Names only, never where they are. */
  sources: string[];
  /** Shapes that stand for a piece of architecture (`C4_TEXT_TYPES`), in every room. */
  parts: number;
  /** A name worked out from what it draws (`titles.ts`), for when nobody named it. */
  suggestion?: string;
}

/**
 * The little the page keeps about a diagram it has read, worked out from its derived record as it
 * arrives (`facts.ts`): enough to name it, place it in the Library's smart places and find its
 * copies, and no more of its words than its suggested name.
 */
export interface Facts {
  suggestion?: string;
  contentHash: string;
  /** Three or more parts and two or more connectors: drawn as an architecture. */
  architecture: boolean;
  /** A flow or a sequence: drawn as interactions. */
  interactions: boolean;
  /** One or more connected sources. */
  code: boolean;
  /** Their names, as the diagram lists them: names only, never where they are. */
  sources: string[];
}

/** Why an entry has no fresh derived record. */
export type DerivedState = 'fresh' | 'pending' | 'stale' | 'unreadable' | 'oversize' | 'namesOnly';

/**
 * What a person decided about one entry. Ordering stamps (`pinned`, `archived`, collection
 * membership) are sequence numbers from the store that wrote them, never wall-clock times, so two
 * devices or tabs with different clocks still agree on what came later.
 */
export interface UserMeta {
  pinned?: number;
  archived?: number;
  /** Collection id → the sequence number it was added at. */
  collections?: Readonly<Record<string, number>>;
  manualTitle?: string;
  /** Wall-clock milliseconds, for display and recency only. */
  openedAt?: number;
  /** Days since 1970 (UTC) the diagram was edited on, newest last, at most 14. */
  editedDays?: readonly number[];
  /** Suggestions this entry's person has said no to, by key. */
  dismissed?: readonly string[];
  /**
   * In Recently deleted since this sequence number (a browser diagram; the diagram itself is
   * untouched until it is deleted for good), and since when on the clock, for the 30 days it is kept.
   */
  deleted?: number;
  deletedAt?: number;
}

/** How long Recently deleted keeps a diagram before it is deleted for good. */
export const DELETED_KEPT_MS = 30 * 86_400_000;

/** A diagram in Recently deleted, as the Library lists it. */
export interface DeletedItem {
  id: string;
  title: string;
  deletedAt: number;
  /** When it will be deleted for good. */
  expiresAt: number;
  /** Where it came back to on restore, when it was in a project (browser). */
  project?: string;
}

export type Origin = 'browser' | 'file' | 'draft';

/** One diagram as the library lists it. */
export interface LibraryEntry {
  id: string;
  /** Which root it was found under: `browser`, `drafts` or a desktop project handle. */
  root: string;
  origin: Origin;
  /** What to call it before (or without) reading it: the stored title or the file's name. */
  name: string;
  /** Its silhouette, for a tile until its drawing is ready (`document/shape.ts`). */
  shape?: LibraryShape;
  /** `metadata.id` inside it, when known: what tells an opened diagram is this entry's. */
  documentId?: string;
  /** A desktop file's place inside its project, `/`-separated; absent elsewhere. */
  relPath?: string;
  /** A desktop draft's recovery id, which opens it. */
  draft?: string;
  /** The project it belongs to, when it belongs to one: a browser project id or a desktop root. */
  project?: string;
  updatedAt: number;
  createdAt?: number;
  /** `false` for one the library only shows and keeps nothing about (a file opened outside any project). */
  organizable?: boolean;
  /** `false` when it was known and is not where it was: a missing file, a folder not connected. */
  available: boolean;
  revision: string;
  derivedState: DerivedState;
  /** Known once it has been read (or its kept record loaded); absent says nothing about it. */
  facts?: Facts;
  meta: UserMeta;
}

/** How much of one root the library has looked at. Said where it matters, never hidden. */
export interface Coverage {
  root: string;
  /**
   * `complete`: listed to the end, so absence there means absent. `partial`: stopped at a cap;
   * `interrupted`: cancelled or failed; `unavailable`: could not be reached. Only `complete` (and a
   * partial listing, for the folders it finished) may conclude that a diagram is gone.
   */
  state: 'complete' | 'partial' | 'interrupted' | 'unavailable';
  listed: number;
  /** How many of those have a fresh derived record. */
  read: number;
}

/** The light row the worker ranks with: enough to break ties and say where a result is. */
export interface CatalogRow {
  id: string;
  name: string;
  project?: string;
  projectName?: string;
  pinned?: number;
  archived?: boolean;
  /** Newest of opened and updated, for recency ties. */
  activity: number;
}

/** A preview for a tile: an object URL of the drawing, and the canvas colour around it. */
export interface PreviewImage {
  url: string;
  background?: string;
}

/** What Home, the Library and search are shown: the same shape from either host. */
export interface LibrarySnapshot {
  entries: readonly LibraryEntry[];
  /** Projects: a browser project, or a desktop project folder. */
  projects: readonly LibraryProject[];
  collections: readonly Collection[];
  /** One per root: the browser's storage, or each linked project and the drafts. */
  coverage: readonly Coverage[];
  /** Decisions can't be stored (storage blocked, or written by a newer version): nothing can change. */
  readOnly: boolean;
}

/**
 * A project's folio (#285): the diagram it starts at, the one on its cover and whether it is pinned.
 * Entry ids, kept by the library apart from the project and its files, so nothing moves or changes
 * on disk when they are chosen.
 */
export interface Folio {
  entry?: string;
  cover?: string;
  pinned: boolean;
}

export interface LibraryProject {
  id: string;
  name: string;
  folio?: Folio;
}

/** A change to a folio: a field given is set (`null` clears it), one left out stays. */
export interface FolioChange {
  entry?: string | null;
  cover?: string | null;
  pinned?: boolean;
}
