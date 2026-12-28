import { openDB, type DBSchema, type IDBPDatabase, type OpenDBCallbacks } from 'idb';

export interface KeptDatabase<T extends DBSchema> {
  /** The open connection, opened on the first ask and again after it is gone. Rejects when it can't be. */
  open: () => Promise<IDBPDatabase<T>>;
  /** Lets go of the connection without closing it, for a test that swaps `indexedDB`. */
  forget: () => void;
  /** Closes the connection, if there is one. */
  close: () => Promise<void>;
}

/**
 * One connection to a database of the app's own, kept between uses.
 *
 * A connection can end without anyone here closing it: the browser drops it (storage under pressure,
 * a laptop waking, site data cleared), or another tab needs a newer version. Kept all the same, it
 * failed every read and write until the page was reloaded, and most of these stores read a failure as
 * "nothing there": saved styles, relays and connected sources looked gone. It is forgotten instead,
 * and the next use opens another. The diagrams' own database is not one of these: losing that one is
 * said on screen (`IndexedDbRepository.ts`).
 */
export function keptDatabase<T extends DBSchema>(name: string, version: number, upgrade: NonNullable<OpenDBCallbacks<T>['upgrade']>): KeptDatabase<T> {
  let kept: Promise<IDBPDatabase<T>> | null = null;
  // `async` so a browser that throws on the ask itself (storage switched off) is a rejection too.
  const open = async (): Promise<IDBPDatabase<T>> => {
    if (kept) return kept;
    // Only ever this connection: a late word about an old one must not let go of its replacement.
    const letGo = () => {
      if (kept === opening) kept = null;
    };
    const opening: Promise<IDBPDatabase<T>> = openDB<T>(name, version, {
      upgrade,
      blocking(_current, _next, event) {
        (event.target as IDBDatabase | null)?.close();
        letGo();
      },
      terminated: letGo,
    });
    // A failure kept would fail everything after it, too.
    kept = opening;
    opening.catch(letGo);
    return opening;
  };
  return {
    open,
    forget: () => void (kept = null),
    close: async () => {
      const opening = kept;
      kept = null;
      (await opening?.catch(() => null))?.close();
    },
  };
}
