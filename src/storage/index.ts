import { hostKind } from '../host/hostInfo';
import { activateShell, earlierShellHere, ensureShellInstalled } from '../lib/shellFence';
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
 *
 * Neither does a first visit. With no database there is no 1.x tab holding one, and with no shell
 * registered here no earlier build can answer the next load: there is nobody to fence, and this
 * build's shell installs in the background as it always has (`lib/serviceWorker.ts`). A first
 * visit used to sit on "Opening local storage…" until the whole app had been cached: about a
 * second on a fast machine, and up to the shell's six-second wait on a slow connection, before
 * anyone new saw Home. A database that is missing where some build's shell is registered (site
 * data partly cleared) still waits: that shell could be 1.x's.
 */
async function openBrowserStorage(): Promise<DraftRepository> {
  const opening = await IndexedDbRepository.openingWill();
  const fences = opening === 'upgrade' || opening === 'unknown' || (opening === 'create' && (await earlierShellHere()));
  if (fences) await ensureShellInstalled();
  const repository = await IndexedDbRepository.open();
  if (repository.upgradedFrom !== null) void activateShell();
  return repository;
}

/** Test seam. */
export function __setRepository(repository: DraftRepository | null): void {
  cached = repository ? Promise.resolve(repository) : null;
}

export * from './DraftRepository';
