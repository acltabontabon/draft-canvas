/**
 * The library this app runs (`storage/libraryHost.ts` in a browser, `desktop/libraryHost.ts` on the
 * desktop), set once at start by whoever creates it and read by Home, the Library and search.
 */

import { useSyncExternalStore } from 'react';
import type { LibraryHost } from '../library/host';
import type { LibraryEntry } from '../library/types';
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

/**
 * Opens a library entry; with `focus`, the editor lands on that element once the diagram is on
 * screen (`ui/Editor/usePendingFocus.ts`). `false` when there is nothing to open: the entry is gone
 * or not where it was.
 */
export async function openEntry(id: string, focus?: { elementId: string; room: readonly string[] }): Promise<boolean> {
  const entry = current?.entry(id);
  if (!entry || !entry.available || !opener) return false;
  useUiStore.getState().setPendingFocus(focus ? { documentId: entry.documentId ?? entry.id, ...focus, until: Date.now() + FOCUS_WAIT_MS } : null);
  await opener(entry);
  return true;
}

let documentOpener: ((documentId: string) => Promise<void>) | null = null;

/** Where a diagram opens by its own id, without the library (a browser's storage). */
export function setDocumentOpener(next: ((documentId: string) => Promise<void>) | null): void {
  documentOpener = next;
}

/**
 * Opens the diagram with this `metadata.id`: its library entry when the library lists one, else by
 * its id where the host can (one made since the library last looked, while a diagram was open).
 */
export async function openDocumentEntry(documentId: string): Promise<boolean> {
  const entry = current?.snapshot().entries.find((candidate) => candidate.available && (candidate.documentId ?? candidate.id) === documentId);
  if (entry) return openEntry(entry.id);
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
