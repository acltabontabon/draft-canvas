/**
 * A diagram's saved versions, for the Library to show (#287): read from the history this device
 * already keeps (Canvas Evolution, `store/evolution/`), never written, checked out or fetched.
 * A history belongs to a copy of a diagram (`evolution/identity.ts`): a browser's diagram and a
 * desktop Quick Draft by their own ids; a desktop file by its path, which the page never holds, so
 * it is found only when exactly one file's history was started for that diagram's id. Anything
 * else says there is nothing to show rather than guessing.
 */

import { MAIN_REF } from '../../../evolution/refs';
import type { LibraryEntry } from '../../../library/types';

export interface Version {
  oid: string;
  at: number;
  message: string;
}

/** At most this many, newest first. */
const SHOWN = 30;

async function storeOf(entry: LibraryEntry) {
  const { libraryHistoryBackend } = await import('../../../store/evolution/bridge');
  const backend = libraryHistoryBackend();
  const bindings = await backend.bindings();
  const binding =
    entry.origin === 'browser'
      ? bindings.find((candidate) => candidate.copyId === `lib_${entry.id}`)
      : entry.origin === 'draft' && entry.draft
        ? bindings.find((candidate) => candidate.copyId === `draft_${entry.draft}`)
        : (() => {
            const files = bindings.filter((candidate) => candidate.copyId.startsWith('file_') && entry.documentId !== undefined && candidate.documentId === entry.documentId);
            return files.length === 1 ? files[0] : undefined;
          })();
  if (!binding) return null;
  const store = await backend.open(binding.repoId);
  return store ? { store, head: binding.lastSeen ?? (await store.readRef(MAIN_REF)) } : null;
}

export async function versionsOf(entry: LibraryEntry): Promise<Version[]> {
  try {
    const found = await storeOf(entry);
    if (!found?.head) return [];
    const commits = await found.store.log({ from: [found.head], limit: SHOWN });
    return commits.map((commit) => ({ oid: commit.oid, at: commit.committer.timestamp * 1000, message: commit.message.split('\n')[0]!.trim() }));
  } catch {
    // A history that can't be read shows nothing, and says so: never an error over the Library.
    return [];
  }
}

/** One version's text, as it was saved. */
export async function versionText(entry: LibraryEntry, oid: string): Promise<string | null> {
  try {
    const found = await storeOf(entry);
    return found ? await found.store.readSnapshot(oid) : null;
  } catch {
    return null;
  }
}
