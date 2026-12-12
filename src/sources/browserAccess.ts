/**
 * A connected source in a browser: a folder the person picks with the browser's own folder picker,
 * where there is one (`showDirectoryPicker`). Where there is not, no folder can be connected and
 * the only way in is a snapshot file read elsewhere (`storage.ts`'s `importSnapshot`). Nothing is
 * polyfilled: without the picker there is no honest way to be handed a folder.
 *
 * The picker is asked for reading only. The handle it gives is kept in this device's storage under
 * the diagram's id and the source's id (`storage.ts`), so the same folder can be read again in a
 * later session, once the browser says the person still allows it. Nothing is ever sent anywhere:
 * the folder is read here, on the page.
 *
 * A browser tells a page nothing of which commit a folder is at, so a snapshot read this way
 * carries none.
 */

import { normalizeScope, scopedReader } from '../discovery/reader';
import type { SourceAccess } from './access';
import { directoryHandleReader, type DirectoryHandleLike } from './directoryReader';
import { readFolder, removeSource, writeFolder, writeScope } from './storage';

type Permission = 'granted' | 'denied' | 'prompt';

/** A picked folder, with the two questions a browser answers about it. */
interface PickedFolder extends DirectoryHandleLike {
  queryPermission?(descriptor: { mode: 'read' }): Promise<Permission>;
  requestPermission?(descriptor: { mode: 'read' }): Promise<Permission>;
}

type Picker = (options: { mode: 'read' }) => Promise<PickedFolder>;

const pickerOf = (): Picker | null => {
  const picker = (globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker;
  return typeof picker === 'function' ? (picker.bind(globalThis) as Picker) : null;
};

/** Whether this browser can hand over a folder at all. */
export function canPickFolder(): boolean {
  return pickerOf() !== null;
}

function isFolder(value: unknown): value is PickedFolder {
  const folder = value as Partial<PickedFolder> | null;
  return !!folder && typeof folder === 'object' && folder.kind === 'directory' && typeof folder.name === 'string' && typeof folder.entries === 'function';
}

async function pick(): Promise<PickedFolder | null> {
  const picker = pickerOf();
  if (!picker) return null;
  try {
    const folder = await picker({ mode: 'read' });
    return isFolder(folder) ? folder : null;
  } catch {
    // Closed without choosing, or refused by the browser: either way nothing was picked.
    return null;
  }
}

/**
 * Whether the browser says the folder may be read now. A browser that cannot say (no
 * `queryPermission`) is not taken to have said yes: a folder picked in this session was allowed by
 * the pick itself, and one kept from an earlier session has to be allowed again.
 */
async function allowed(folder: PickedFolder, pickedNow: boolean): Promise<Permission> {
  try {
    // Kept from an earlier session by a browser that can neither say nor be asked: picked again.
    if (!folder.queryPermission) return pickedNow ? 'granted' : folder.requestPermission ? 'prompt' : 'denied';
    const state = await folder.queryPermission({ mode: 'read' });
    return state === 'granted' || state === 'denied' ? state : 'prompt';
  } catch {
    return 'denied';
  }
}

/** `null` where the browser has no folder picker: there, sources come in as snapshot files only. */
export function browserSourceAccess(): SourceAccess | null {
  if (!canPickFolder()) return null;
  const stored = async (diagramId: string, sourceId: string): Promise<PickedFolder | null> => {
    const kept = await readFolder(diagramId, sourceId);
    return kept && isFolder(kept.handle) ? kept.handle : null;
  };
  /** Folders picked this session, for a browser that cannot keep a handle between sessions. */
  const held = new Map<string, PickedFolder>();
  const keyOf = (diagramId: string, sourceId: string) => JSON.stringify([diagramId, sourceId]);

  const keep = async (diagramId: string, sourceId: string, folder: PickedFolder) => {
    held.set(keyOf(diagramId, sourceId), folder);
    await writeFolder(diagramId, sourceId, folder, folder.name);
    await writeScope(diagramId, sourceId, '');
    return { name: folder.name };
  };
  const connect: SourceAccess['connect'] = async (diagramId, sourceId) => {
    const folder = await pick();
    return folder ? keep(diagramId, sourceId, folder) : null;
  };

  return {
    connect,
    // A dropped folder is handed over by the drop itself, as the picker hands one over: the person
    // chose it. The browser grants reading it with the drop, and is asked again in a later session.
    connectDropped: async (diagramId, sourceId, dropped) => (isFolder(dropped) ? keep(diagramId, sourceId, dropped) : null),
    reconnect: async (diagramId, sourceId) => {
      const picked = await connect(diagramId, sourceId);
      return picked ? { name: picked.name, commit: 'unknown' } : null;
    },
    // The browser is asked whether it still allows the folder: the folder itself is not touched.
    standing: async (diagramId, sourceId) => {
      const picked = held.get(keyOf(diagramId, sourceId));
      const folder = picked ?? (await stored(diagramId, sourceId));
      if (!folder) return 'not-connected';
      const state = await allowed(folder, picked !== undefined);
      return state === 'granted' ? 'connected' : state === 'prompt' ? 'permission' : 'unreachable';
    },
    open: async (diagramId, sourceId, scope) => {
      const picked = held.get(keyOf(diagramId, sourceId));
      const folder = picked ?? (await stored(diagramId, sourceId));
      if (!folder) return { unavailable: 'not-connected' };
      const state = await allowed(folder, picked !== undefined);
      if (state !== 'granted') return { unavailable: state === 'prompt' ? 'permission' : 'unreachable' };
      const normal = normalizeScope(scope);
      if (normal === null) return { unavailable: 'unreachable' };
      return { reader: scopedReader(directoryHandleReader(folder), normal) };
    },
    setScope: async (diagramId, sourceId, scope) => normalizeScope(scope) !== null && (await writeScope(diagramId, sourceId, scope)),
    forget: async (diagramId, sourceId) => {
      held.delete(keyOf(diagramId, sourceId));
      await removeSource(diagramId, sourceId);
    },
    allowAgain: async (diagramId, sourceId) => {
      const folder = held.get(keyOf(diagramId, sourceId)) ?? (await stored(diagramId, sourceId));
      if (!folder?.requestPermission) return false;
      try {
        return (await folder.requestPermission({ mode: 'read' })) === 'granted';
      } catch {
        return false;
      }
    },
  };
}
