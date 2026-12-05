/**
 * A diagram's saved versions, for the Library to show (#287): read from the history this device
 * already keeps (Canvas Evolution, `store/evolution/`), never written, checked out or fetched.
 * A history belongs to a copy of a diagram (`evolution/identity.ts`), so it is looked up by the
 * entry, never by the document id copies share: a browser's diagram and a desktop Quick Draft by
 * their own ids, a desktop file by its path (`LibraryHost.filePath`), with the document id it was
 * bound with as a check. Anything else says there is nothing to show rather than guessing.
 */

import { copyIdOf, type CopyKey } from '../../../evolution/identity';
import { MAIN_REF } from '../../../evolution/refs';
import type { LibraryHost } from '../../../library/host';
import type { LibraryEntry } from '../../../library/types';

export interface Version {
  oid: string;
  at: number;
  message: string;
}

/** At most this many, newest first. */
const SHOWN = 30;

/** The working copy this entry is, as its history knows it; `null` when that can't be told. */
function copyOf(entry: LibraryEntry, host: Pick<LibraryHost, 'filePath'> | null): CopyKey | null {
  if (entry.origin === 'browser') return { kind: 'library', documentId: entry.id };
  if (entry.origin === 'draft') return entry.draft ? { kind: 'draft', recoveryId: entry.draft } : null;
  const path = host?.filePath?.(entry) ?? null;
  return path ? { kind: 'file', path } : null;
}

async function storeOf(entry: LibraryEntry, host: Pick<LibraryHost, 'filePath'> | null) {
  const copy = copyOf(entry, host);
  if (!copy) return null;
  const { libraryHistoryBackend } = await import('../../../store/evolution/bridge');
  const backend = libraryHistoryBackend();
  const copyId = copyIdOf(copy);
  const binding = (await backend.bindings()).find((candidate) => candidate.copyId === copyId);
  // A file at that path that is now another diagram has no past here.
  if (binding && copy.kind === 'file' && entry.documentId !== undefined && binding.documentId !== entry.documentId) return null;
  if (!binding) return null;
  const store = await backend.open(binding.repoId);
  return store ? { store, head: binding.lastSeen ?? (await store.readRef(MAIN_REF)) } : null;
}

export async function versionsOf(entry: LibraryEntry, host: Pick<LibraryHost, 'filePath'> | null): Promise<Version[]> {
  try {
    const found = await storeOf(entry, host);
    if (!found?.head) return [];
    const commits = await found.store.log({ from: [found.head], limit: SHOWN });
    return commits.map((commit) => ({ oid: commit.oid, at: commit.committer.timestamp * 1000, message: commit.message.split('\n')[0]!.trim() }));
  } catch {
    // A history that can't be read shows nothing, and says so: never an error over the Library.
    return [];
  }
}

/** One version's text, as it was saved. */
export async function versionText(entry: LibraryEntry, host: Pick<LibraryHost, 'filePath'> | null, oid: string): Promise<string | null> {
  try {
    const found = await storeOf(entry, host);
    return found ? await found.store.readSnapshot(oid) : null;
  } catch {
    return null;
  }
}
