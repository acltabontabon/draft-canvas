import type { ReleaseNotes } from './types';

/*
 * Every release's notes in full, as a module of its own: About opens without them, and a release's
 * page (or a search of the history) asks once. They ship with the app like any other part of it, so
 * they are there offline; nothing here reaches a network.
 */

let loading: Promise<ReleaseNotes> | null = null;
let loaded: ReleaseNotes | null = null;

/** The notes if they have arrived, without asking for them. */
export function releaseNotesNow(): ReleaseNotes | null {
  return loaded;
}

/**
 * Asks for the notes, once. A load that failed (a deploy replaced the file under an old tab) is
 * forgotten, so asking again tries again rather than failing for the rest of the session.
 */
export function loadReleaseNotes(): Promise<ReleaseNotes> {
  loading ??= import('virtual:release-notes').then(
    (module) => {
      loaded = module.default;
      return loaded;
    },
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** For tests: put notes in place of the bundled ones, or forget what was loaded. */
export function __setReleaseNotesForTests(notes: ReleaseNotes | null): void {
  loaded = notes;
  loading = notes ? Promise.resolve(notes) : null;
}
