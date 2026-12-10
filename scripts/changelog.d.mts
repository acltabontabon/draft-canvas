// Types for changelog.mjs — read by vite.config.ts (What's New) and the tests.

export type Platform = 'shared' | 'desktop' | 'web';
export type Audience = 'desktop' | 'web' | 'all';

export interface ChangelogEntry {
  version: string;
  date: string | null;
  heading: string;
  anchor: string;
  line: number;
  format: 'platform' | 'legacy';
  /** The app drawing the section names with `<!-- illustration: name -->`, if it names one. */
  illustration: string | null;
  intro: string;
  sections: Partial<Record<Platform, string>>;
}

export type Category = 'added' | 'changed' | 'deprecated' | 'removed' | 'fixed' | 'security';

export interface WhatsNewRelease {
  version: string;
  date?: string;
  /** The intro's first paragraph: the release's headline. */
  summary?: string;
  /** The intro's other paragraphs, a blank line between them. */
  introduction?: string;
  illustration?: string;
  highlights: { title: string; description?: string }[];
  /** Top-level bullets under each Keep a Changelog heading, for this platform. */
  counts?: Partial<Record<Category, number>>;
  changelogUrl: string;
}

/** One stretch of a release's notes: a platform's part, or a prerelease's folded into it. */
export interface ReleaseNotePart {
  /** Absent for a section written before Shared/Desktop/Web. */
  platform?: Platform;
  /** The prerelease this part was first written for. */
  from?: string;
  /** The tag it was written at, said only when its version's shape would name another (`vX.Y.Z-rc.N`). */
  tag?: string;
  /** Markdown, unwrapped, with the editorial markers taken out. */
  body: string;
}

export interface Journal {
  releases: WhatsNewRelease[];
  notes: Record<string, ReleaseNotePart[]>;
}

export const REPO: string;
export const PLATFORMS: Platform[];
export const HIGHLIGHT: string;
export const CATEGORIES: Category[];
export const LABELS: Record<Platform, string>;
export class ChangelogError extends Error {}
export function parseVersion(version: string): { major: number; minor: number; patch: number; pre: string[] } | null;
export function compareVersions(a: string, b: string): number;
export function isPrerelease(version: string): boolean;
export function versionFromTag(tag: string): { version: string; desktopPreview: boolean };
export function headingAnchor(heading: string): string;
export function changelogUrl(entry: ChangelogEntry, tag: string): string;
export function releaseTags(changelog: string): (version: string) => string;
export function parseChangelog(text: string): ChangelogEntry[];
export function findEntry(entries: ChangelogEntry[], version: string): ChangelogEntry;
export function releaseRange(entries: ChangelogEntry[], version: string): ChangelogEntry[];
export function platformsFor(platform: Audience): Platform[];
export function unwrap(markdown: string): string;
export function releaseNotes(changelog: string, options: { version: string; platform: Audience; tag: string }): string;
export function plainText(markdown: string): string;
export function journal(changelog: string, platform: Audience): Journal;
export function whatsNew(changelog: string, platform: Audience): WhatsNewRelease[];
export function asRelease(changelog: string, version: string): string;
export function withDraft(changelog: string, version: string): string;
