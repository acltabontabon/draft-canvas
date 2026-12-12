import { readPreference, writePreference } from '../lib/preferences';
import { parseVersion } from '../lib/semver';

/**
 * Once after an upgrade to a new major version, a short welcome on Home. Only where there was a
 * workspace before (never a fresh install), never after a patch or minor update, and never again
 * once put away. Reusable for every major after this one.
 */

/** The highest major version this device was welcomed to. Set only when the welcome is put away. */
export const WELCOMED_MAJOR_PREFERENCE = 'welcomed-major';

export interface WelcomeInput {
  /** What the device had acknowledged before this run, or null when it had nothing. */
  previous: string | null;
  current: string;
  welcomedMajor: number | null;
  /** Something an earlier build left: diagrams in the Library, or on desktop recents, recovery, history or settings. */
  earlierWorkspace: boolean;
}

const majorOf = (version: string | null) => (version === null ? null : (parseVersion(version)?.major ?? null));

export function shouldWelcome({ previous, current, welcomedMajor, earlierWorkspace }: WelcomeInput): boolean {
  const now = majorOf(current);
  if (now === null || now < 2) return false;
  if ((welcomedMajor ?? 0) >= now) return false;
  const before = majorOf(previous);
  // An install that remembered a version: welcomed only when that was an earlier major.
  if (before !== null) return before < now;
  // One that remembered none (it predates the preference, or it is new): only with a workspace to welcome back to.
  return earlierWorkspace;
}

export function readWelcomedMajor(): number | null {
  const stored = Number(readPreference(WELCOMED_MAJOR_PREFERENCE));
  return Number.isInteger(stored) && stored > 0 ? stored : null;
}

export function markWelcomed(current: string): void {
  const major = majorOf(current);
  if (major !== null) writePreference(WELCOMED_MAJOR_PREFERENCE, String(major));
}

/**
 * What the welcome may say, each only when shown to be true. Nothing here loads a diagram: the
 * Library's own list, the count of kept copies and the style profiles are read as they are.
 */
export interface WelcomeEvidence {
  /** The browser's storage opened (the upgrade to this version's database went through). */
  storageOpened: boolean;
  /** Diagrams the Library lists, or null when there is no Library (desktop). */
  diagrams: number | null;
  /** Copies kept from before this version, when known. */
  originals: number | null;
  /** The person's own styles, when read. */
  styles: number | null;
}
