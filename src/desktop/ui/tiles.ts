import { relativeTime } from '../../lib/relativeTime';
import { awarenessWords } from '../../living/review';
import { sourceKeyOf } from '../sources';
import { reviewWhenRead } from '../../store/living/review';
import type { Handle, RecentItem, RecoveryEntry } from '../api';
import type { DesktopController } from '../controller';
import { desktopStore, type FileTarget } from '../store';
import type { DocTileProps } from './DocTile';
import { openEntry } from '../../host/library';
import type { LibraryEntry } from '../../library/types';

/** Where "View all" on Home opens the Library: a built-in place or a project's folder. */
export type BrowseScope = 'all' | 'unsaved' | 'recent' | { project: Handle; relPath: string };

/** A tile on desktop Home. */
export type BrowseTile = Omit<DocTileProps, 'index' | 'onKeyDown'> & {
  description: string;
  /** What a search matches: the name, the folder it's in, the project. */
  haystack: string;
  /** The file on disk a tile stands for. */
  file?: FileTarget;
  /** When it last changed: what "Last edited" sorts by. A folder has none. */
  when?: number;
};

/** Tile-building shared by Home's row and the browse view, so each diagram looks the same in both. */


/** What a working copy's sources last said here, by the key its sources are kept under. */
const livingOf = (key: string) => desktopStore.getSnapshot().awareness.get(key);

/** `named`: what the library calls a Quick Draft nobody named (`library/titles.ts`), when it has read it. */
export function draftTile(entry: RecoveryEntry, controller: DesktopController, named?: string): BrowseTile {
  const fromFile = entry.origin.kind === 'file';
  const name = entry.origin.kind === 'file' ? entry.origin.name : (named ?? entry.title);
  const when = relativeTime(entry.updatedAt);
  return {
    entryKey: `draft:${entry.id}`,
    kind: 'document',
    name,
    // Changes to a file were left unsaved when the app closed without asking: that one is a warning.
    meta: [fromFile ? `Unsaved changes · ${when}` : when, awarenessWords(livingOf(sourceKeyOf({ kind: 'draft', recoveryId: entry.id })))].filter(Boolean).join(' · '),
    ...((livingOf(sourceKeyOf({ kind: 'draft', recoveryId: entry.id }))?.pending ?? 0) > 0 ? { living: true } : {}),
    edited: true,
    when: entry.updatedAt,
    label: fromFile ? `Recover unsaved changes to ${name}` : `Open ${name}, a draft not saved to a file`,
    description: fromFile ? `Changes to ${name} that were never saved · ${when}` : `Saved locally, not to a file · ${when}`,
    haystack: name.toLowerCase(),
    thumbnail: { key: `draft:${entry.id}:${entry.updatedAt}`, load: () => controller.peek({ kind: 'draft', id: entry.id }), place: { root: 'drafts', draft: entry.id } },
    onOpen: () => {
      if ((livingOf(sourceKeyOf({ kind: 'draft', recoveryId: entry.id }))?.pending ?? 0) > 0) reviewWhenRead();
      void controller.recover(entry.id);
    },
    // A Quick Draft goes to Recently deleted; unsaved changes to a file are asked about and discarded.
    action: entry.id.startsWith('q_') ? { label: `Delete ${name}`, icon: 'trash', run: () => void controller.trashDraft(entry.id) } : { label: `Discard ${name}`, icon: 'trash', run: () => void controller.discardRecovery(entry.id) },
  };
}

export function recentTile(item: RecentItem, controller: DesktopController): BrowseTile {
  return {
    entryKey: `recent:${item.handle}`,
    kind: 'document',
    name: item.name,
    meta: [relativeTime(item.lastOpenedMs), awarenessWords(livingOf(sourceKeyOf({ kind: 'file', path: item.displayPath })))].filter(Boolean).join(' · '),
    ...((livingOf(sourceKeyOf({ kind: 'file', path: item.displayPath }))?.pending ?? 0) > 0 ? { living: true } : {}),
    // A file outside every project is only ever known by when it was last opened.
    when: item.lastOpenedMs,
    label: `Open ${item.name}`,
    description: `${item.displayPath} · opened ${relativeTime(item.lastOpenedMs)}`,
    haystack: `${item.name} ${item.displayPath}`.toLowerCase(),
    thumbnail: { key: `${item.displayPath}:${item.lastOpenedMs}`, load: () => controller.peek({ kind: 'recent', handle: item.handle }) },
    onOpen: () => void controller.openHandle(item.handle),
    action: { label: `Remove ${item.name} from Recent`, icon: 'close', run: () => void controller.forgetRecent(item.handle) },
    ...fileBacked(item.name, { kind: 'recent', handle: item.handle, name: item.name, displayPath: item.displayPath }),
  };
}

/** Rename and Move, for any tile that stands for a file on disk — and the file, for a drag to carry. */
function fileBacked(name: string, file: FileTarget): Pick<BrowseTile, 'file' | 'fileActions'> {
  return {
    file,
    fileActions: [
      { label: `Rename ${name}…`, icon: 'pencil', run: () => desktopStore.update({ renameTarget: file }) },
      { label: `Move ${name} to a project…`, icon: 'move', run: () => desktopStore.update({ moveTarget: { file } }) },
    ],
  };
}

/** A pinned diagram in a project, as the library lists it: on Home's Continue working row. */
export function pinnedTile(entry: LibraryEntry, name: string, projectName: string | undefined, controller: DesktopController): BrowseTile {
  const relPath = entry.relPath ?? '';
  return {
    entryKey: `file:${entry.id}`,
    kind: 'document',
    name,
    meta: ['Pinned', projectName, relativeTime(entry.updatedAt)].filter(Boolean).join(' · '),
    when: entry.updatedAt,
    label: `Open ${name}`,
    description: [projectName, relPath].filter(Boolean).join(' / '),
    haystack: `${name} ${relPath}`.toLowerCase(),
    thumbnail: { key: `pinned:${entry.root}:${relPath}:${entry.revision}`, load: () => controller.peek({ kind: 'project', project: entry.root, relPath }), place: { root: entry.root, relPath } },
    onOpen: () => void openEntry(entry.id),
  };
}
