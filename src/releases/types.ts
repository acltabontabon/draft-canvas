/**
 * One curated line about a single capability — a product highlight, not a changelog bullet.
 * `description` is optional so a small patch release can list a few compact, title-only fixes
 * instead of forcing marketing-length prose onto something that doesn't warrant it.
 */
export interface ProductReleaseHighlight {
  title: string;
  description?: string;
}

/** Keep a Changelog's own headings: the only kinds of change a release's notes are told apart by. */
export type ChangeCategory = 'added' | 'changed' | 'deprecated' | 'removed' | 'fixed' | 'security';

/**
 * One release, as What's New and Release History tell it. From 1.10.0 it is read out of
 * CHANGELOG.md (see `journal` in `scripts/changelog.mjs` and the "Release notes" section of
 * `docs/reference/releases.md`); before that, its words are the archive's.
 *
 * Everything past `version` is optional, and the views are built to read well without any of it:
 * a release that says nothing about itself is still a row in the history with its notes behind it.
 * Nothing here is ever made up for a release that did not say it.
 */
export interface ProductRelease {
  version: string;
  /** ISO date it shipped. Omitted for a version whose changelog section isn't dated yet, so nothing
   *  here implies it has happened. */
  date?: string;
  /** The release's headline: the first paragraph of its changelog section. */
  summary?: string;
  /** What it adds up to, in a paragraph or two (a blank line between them): the rest of that intro. */
  introduction?: string;
  /** One of the app's own drawings, by name (`ui/About/illustrations.tsx`). A name the app doesn't
   *  have is no drawing, never a broken one. */
  illustration?: string;
  highlights: ProductReleaseHighlight[];
  /** How many changes its notes hold under each Keep a Changelog heading. Absent when they have none. */
  counts?: Partial<Record<ChangeCategory, number>>;
  /** Its full section of CHANGELOG.md, pinned to the release's own tag. */
  changelogUrl?: string;
}

/** One stretch of a release's notes: a platform's part, or a prerelease's folded into the release. */
export interface ReleaseNotePart {
  /** Who it is for. Absent for a section written before the changelog said. */
  platform?: 'shared' | 'desktop' | 'web';
  /** The prerelease this part was first written for. */
  from?: string;
  /**
   * The tag this part was written at, said only when the version's shape would name another: a
   * prerelease of everything is `vX.Y.Z-rc.N`, where every prerelease before 2.0 was `desktop-v…`.
   */
  tag?: string;
  /** Markdown as the changelog writes it, each paragraph and bullet on one line. */
  body: string;
}

/** Every release's notes in full, by version. A release with nothing written for this platform has none. */
export type ReleaseNotes = Record<string, ReleaseNotePart[]>;
