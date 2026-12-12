/**
 * What Home, the Library and search ask of a library, whichever host keeps it: the browser's
 * (`storage/libraryHost.ts`) or the desktop shell's (`desktop/libraryHost.ts`).
 */

import type { SearchReply } from './client';
import type { RelatedResult } from './searchIndex';
import type { MetaPatch, SavedSearch } from './meta';
import type { PreviewLook } from './preview';
import type { DeletedItem, FolioChange, LibraryEntry, LibrarySnapshot, PreviewImage } from './types';

export interface LibraryHost {
  snapshot(): LibrarySnapshot;
  /** One entry, by id, without going through the list. */
  entry(id: string): LibraryEntry | undefined;
  subscribe(listener: (snapshot: LibrarySnapshot) => void): () => void;
  /** Looks again at what may have changed: after a save, on coming back to Home. */
  refresh(): Promise<void>;
  /** Reading stops while a diagram is open, and carries on after. */
  pause(): void;
  resume(): void;
  /** Whether reading is stopped now (a diagram is open). */
  readingPaused(): boolean;
  /** Reads these entries next: they are on screen. */
  prioritize(ids: readonly string[]): void;
  search(query: string, options?: { limit?: number; archived?: boolean }): Promise<SearchReply | null>;
  /** Diagrams that name the same parts as this one, with which (#288): a fact about names, never identity. */
  related(id: string): Promise<RelatedResult[]>;
  /** An object URL of an entry's preview drawn in this look, or `null` for its silhouette. */
  preview(id: string, look: PreviewLook, lookKey: string): Promise<PreviewImage | null>;
  /**
   * One diagram that is not an entry as it stands (a saved version), drawn whole on the library
   * worker, never on the page's thread. `null` when it can't be drawn there.
   */
  draw(input: unknown, look: PreviewLook): Promise<{ svg: string; background?: string } | null>;
  /**
   * Where a project file entry is, as the shell writes a path for a person: what the file's history
   * is bound by (`evolution/identity.ts`). Desktop only; `null` when it can't be told.
   */
  filePath?(entry: LibraryEntry): string | null;
  update(patches: readonly MetaPatch[]): Promise<boolean>;
  /** Collections: names a person gives to sets of diagrams. Removing one leaves its diagrams as they are. */
  /** A collection, or with `rule` a saved search that lists what it finds. */
  createCollection(name: string, rule?: SavedSearch): Promise<{ id: string; name: string } | null>;
  renameCollection(id: string, name: string): Promise<boolean>;
  deleteCollection(id: string): Promise<boolean>;
  clearCache(): Promise<boolean>;
  /** A project's folio: where it starts, its cover, its pin. Never moves or changes a file. */
  setFolio(project: string, change: FolioChange): Promise<boolean>;
  /**
   * Recently deleted: what can go there (a browser's diagram, a desktop Quick Draft; never a file,
   * which goes to the system's Trash), what is there newest first, putting back, and deleting for
   * good. `purge` deletes only what is still there when it runs and says which ones it deleted.
   */
  removable(entry: LibraryEntry): boolean;
  remove(ids: readonly string[]): Promise<boolean>;
  deleted(): Promise<DeletedItem[]>;
  restore(ids: readonly string[]): Promise<boolean>;
  purge(ids: readonly string[]): Promise<string[]>;
  close(): void;
}
