/**
 * What Draft Canvas opens on (#281): Home, as it always has, or the diagram that was open last.
 * A device preference (`lib/preferences.ts`). An explicit request (a link, a file opened with the
 * app, a share) always wins over it, and a diagram that is no longer there is said to be gone.
 */

import { readPreference, writePreference } from './preferences';

export type LaunchChoice = 'home' | 'last';

const KEY = 'on-open';
const LAST = 'last-open';

export function launchChoice(): LaunchChoice {
  return readPreference(KEY) === 'last' ? 'last' : 'home';
}

export function setLaunchChoice(choice: LaunchChoice): void {
  writePreference(KEY, choice);
}

/** The browser diagram open last, by id; the desktop finds its own from Recent and drafts. */
export function lastOpened(): string | null {
  return readPreference(LAST);
}

export function rememberOpened(id: string): void {
  writePreference(LAST, id);
}
