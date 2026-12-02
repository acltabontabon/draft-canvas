/**
 * What Home, the Library and search ask of a library, whichever host keeps it: the browser's
 * (`storage/libraryHost.ts`) or the desktop shell's (`desktop/libraryHost.ts`).
 */

import type { SearchReply } from './client';
import type { MetaPatch } from './meta';
import type { PreviewLook } from './preview';
import type { LibraryEntry, LibrarySnapshot, PreviewImage } from './types';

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
  /** An object URL of an entry's preview drawn in this look, or `null` for its silhouette. */
  preview(id: string, look: PreviewLook, lookKey: string): Promise<PreviewImage | null>;
  update(patches: readonly MetaPatch[]): Promise<boolean>;
  /** Collections: names a person gives to sets of diagrams. Removing one leaves its diagrams as they are. */
  createCollection(name: string): Promise<{ id: string; name: string } | null>;
  renameCollection(id: string, name: string): Promise<boolean>;
  deleteCollection(id: string): Promise<boolean>;
  clearCache(): Promise<boolean>;
  close(): void;
}
