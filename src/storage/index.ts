import { hostKind } from '../host/hostInfo';
import { activateShell, ensureShellInstalled } from '../lib/shellFence';
import { IndexedDbRepository } from './IndexedDbRepository';
import { MemoryRepository } from './MemoryRepository';
import type { DraftRepository } from './DraftRepository';

let cached: Promise<DraftRepository> | null = null;

/**
 * Returns the best available local store, falling back to memory rather than
 * failing. The caller can check `repository.durable` to warn the user.
 *
 * With a host (the desktop app), the host's file is the store, so memory only holds the open
 * document and the browser's own library is never opened.
 */
export function getRepository(): Promise<DraftRepository> {
  if (hostKind()) return (cached ??= Promise.resolve(new MemoryRepository()));
  cached ??= openBrowserStorage().catch((error) => {
    console.warn('[draft-canvas] Falling back to in-memory storage.', error);
    return new MemoryRepository();
  });
  return cached;
}

/**
 * Shell before fence: when this open is the one that takes the database to v5 (shutting 1.x tabs
 * out), this build's offline shell is installed first, so whatever reloads next gets a build that
 * can still open storage; once v5 is open, that shell takes over. Opening an already-upgraded
 * database waits on nothing.
 */
async function openBrowserStorage(): Promise<DraftRepository> {
  if (await IndexedDbRepository.needsUpgrade()) await ensureShellInstalled();
  const repository = await IndexedDbRepository.open();
  if (repository.upgradedFrom !== null) void activateShell();
  return repository;
}

/** Test seam. */
export function __setRepository(repository: DraftRepository | null): void {
  cached = repository ? Promise.resolve(repository) : null;
}

export * from './DraftRepository';
