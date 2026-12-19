/**
 * The library this app runs (`storage/libraryHost.ts` in a browser, `desktop/libraryHost.ts` on the
 * desktop), set once at start by whoever creates it and read by Home, the Library and search.
 */

import { useSyncExternalStore } from 'react';
import type { LibraryHost } from '../library/host';
import type { LibraryEntry } from '../library/types';
import { fileOf, useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';

let current: LibraryHost | null = null;
const listeners = new Set<() => void>();

export function setLibraryHost(host: LibraryHost | null): void {
  if (current === host) return;
  current?.close();
  current = host;
  for (const listener of listeners) listener();
}

export function libraryHost(): LibraryHost | null {
  return current;
}

/** How this host opens a library entry: a stored diagram in a browser, a file or a draft on the desktop. */
export type EntryOpener = (entry: LibraryEntry) => Promise<void>;

let opener: EntryOpener | null = null;

export function setEntryOpener(next: EntryOpener | null): void {
  opener = next;
}

/** How long a result's place waits for its diagram to open before it is let go. */
const FOCUS_WAIT_MS = 15_000;

/** The entry last opened through `openEntry`: which copy is on screen when copies share a document id. */
let shown: { entryId: string; documentId?: string } | null = null;

/**
 * Opens a library entry; with `focus`, the editor lands on that element once this entry's diagram
 * is on screen (`ui/Editor/usePendingFocus.ts`). `false` when there is nothing to open: the entry is
 * gone or not where it was.
 */
export async function openEntry(id: string, focus?: { elementId: string; room: readonly string[] }): Promise<boolean> {
  const entry = current?.entry(id);
  if (!entry || !entry.available || !opener) return false;
  const pending = focus ? { entryId: entry.id, ...(entry.documentId ? { documentId: entry.documentId } : {}), opened: false, ...focus, until: Date.now() + FOCUS_WAIT_MS } : null;
  useUiStore.getState().setPendingFocus(pending);
  await opener(entry);
  // Kept as the library's own record of it (Last opened, Recent, From a while ago read it): nothing
  // else wrote it, so a diagram opened every day but not edited went "from a while ago". Writing it
  // never holds the open, and one that fails loses only the date.
  void current?.update([{ op: 'opened', ids: [entry.id] }]).catch(() => {});
  // The document id the diagram opened with, when the library has not read the entry yet: kept
  // without one, `shown` matched whatever diagram was opened next some other way (File > Open).
  shown = { entryId: entry.id, documentId: entry.documentId ?? fileOf(useEditorStore.getState()).metadata.id };
  // Only now is the place this entry's: a copy that was on screen before shares its document id.
  if (pending && useUiStore.getState().pendingFocus === pending) useUiStore.getState().setPendingFocus({ ...pending, opened: true });
  return true;
}

/**
 * The library entry showing the open diagram, whose `metadata.id` is `documentId`: the one last
 * opened through `openEntry` while it still holds that diagram, else the only entry that does.
 * `null` when the library can't tell (none, or several copies).
 */
export function entryShowing(documentId: string): LibraryEntry | null {
  if (!current) return null;
  if (shown && (shown.documentId === undefined || shown.documentId === documentId)) {
    const entry = current.entry(shown.entryId);
    if (entry && (entry.documentId === undefined || entry.documentId === documentId)) return entry;
  }
  const holding = current.snapshot().entries.filter((entry) => entry.available && entry.documentId === documentId);
  return holding.length === 1 ? holding[0]! : null;
}

let documentOpener: ((documentId: string) => Promise<void>) | null = null;

/** Where a diagram opens by its own id, without the library (a browser's storage). */
export function setDocumentOpener(next: ((documentId: string) => Promise<void>) | null): void {
  documentOpener = next;
}

/**
 * Opens the diagram with this `metadata.id`. With `entryId`, that entry and no other: its document
 * id only confirms it still holds that diagram, since copies share one. Without, its library entry
 * when the library lists one, else by its id where the host can (one made since the library last
 * looked, while a diagram was open).
 */
export async function openDocumentEntry(documentId: string, entryId: string | null = null): Promise<boolean> {
  if (entryId !== null) {
    const entry = current?.entry(entryId);
    if (entry?.available && (entry.documentId === undefined || entry.documentId === documentId)) return openEntry(entry.id);
  } else {
    const entry = current?.snapshot().entries.find((candidate) => candidate.available && candidate.documentId === documentId);
    if (entry) return openEntry(entry.id);
  }
  // In a browser a diagram's own id is its entry's, so this is that same diagram.
  if (!documentOpener) return false;
  await documentOpener(documentId);
  return true;
}

export function useLibraryHost(): LibraryHost | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
