/**
 * The library this app runs (`storage/libraryHost.ts` in a browser, `desktop/libraryHost.ts` on the
 * desktop), set once at start by whoever creates it and read by Home, the Library and search.
 */

import { useSyncExternalStore } from 'react';
import type { LibraryHost } from '../library/host';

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

export function useLibraryHost(): LibraryHost | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
