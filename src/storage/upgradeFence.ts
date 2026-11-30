/**
 * Whether opening this browser's storage is waiting on another tab.
 *
 * Opening `draft-canvas` at a new version asks every other tab to let go of it first. A 1.x tab from
 * 1.10 on does so at once (it closes its connection and says it can't save any more). A tab older
 * than that has no handler and holds on: the open waits until that tab closes, and this tab has to
 * say why it is waiting rather than look stuck. Nothing is forced: the wait ends on its own.
 */

export const BLOCKED_BY_OLDER_TAB =
  'Draft Canvas is open in another tab running an older version. Switch to that tab and export or save your work there, then close it. This tab will continue on its own.';

let blocked = false;
const listeners = new Set<(blocked: boolean) => void>();

/** Told now, and on every change, whether opening storage waits on an older tab. */
export function onStorageBlocked(listener: (blocked: boolean) => void): () => void {
  listeners.add(listener);
  listener(blocked);
  return () => {
    listeners.delete(listener);
  };
}

export function setStorageBlocked(next: boolean): void {
  if (blocked === next) return;
  blocked = next;
  for (const listener of listeners) listener(next);
}
