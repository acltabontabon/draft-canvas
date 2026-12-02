/**
 * What the Library shows: which entries a scope holds, how filters narrow them and in what order,
 * worked out from the library's snapshot alone. Pure, so the same library and view give the same
 * list on every machine; nothing here reads the DOM, a store or the clock (`now` is passed in).
 */

import { compareText, fold } from '../../../library/tokens';
import type { LibraryEntry, LibrarySnapshot } from '../../../library/types';

export type Scope =
  | { kind: 'everything' | 'recent' | 'pinned' | 'drafts' | 'archive' }
  | { kind: 'project'; id: string; folder?: string }
  | { kind: 'collection'; id: string }
  /** Recently deleted: listed by the host (`LibraryHost.deleted`), not from the snapshot. */
  | { kind: 'deleted' };

export type TimeRange = 'any' | 'today' | 'week' | 'month' | 'older';
export type Sort = 'edited' | 'opened' | 'name';

export interface Filters {
  /** Only these projects; none listed means every project. */
  projects: readonly string[];
  range: TimeRange;
}

export const NO_FILTERS: Filters = { projects: [], range: 'any' };

/** How long "Recent" reaches back. */
export const RECENT_DAYS = 14;
const DAY = 86_400_000;

export const activityOf = (entry: LibraryEntry) => Math.max(entry.updatedAt, entry.meta.openedAt ?? 0);
export const titleOf = (entry: LibraryEntry) => entry.meta.manualTitle ?? entry.name;
const archived = (entry: LibraryEntry) => entry.meta.archived !== undefined;

/** Whether `entry` belongs to `scope`. Archived entries are in Archive only, and in a collection someone put them in. */
export function inScope(entry: LibraryEntry, scope: Scope, now: number): boolean {
  // A diagram no longer found where it was is kept only where someone organized it (pinned, archived,
  // in a collection); everywhere else it would stand for a file that is not there.
  if (!entry.available && scope.kind !== 'pinned' && scope.kind !== 'archive' && scope.kind !== 'collection') return false;
  // In Recently deleted it is in no other place, organized or not.
  if (entry.meta.deleted !== undefined) return false;
  switch (scope.kind) {
    case 'everything':
      return !archived(entry);
    case 'recent':
      return !archived(entry) && now - activityOf(entry) <= RECENT_DAYS * DAY;
    case 'pinned':
      return entry.meta.pinned !== undefined && !archived(entry);
    case 'drafts':
      // A Quick Draft on the desktop; in a browser, a diagram in no project.
      return !archived(entry) && (entry.origin === 'draft' || (entry.origin === 'browser' && !entry.project));
    case 'archive':
      return archived(entry);
    case 'project':
      return !archived(entry) && entry.project === scope.id && (!scope.folder || (entry.relPath ?? '').startsWith(`${scope.folder}/`));
    case 'collection':
      return entry.meta.collections?.[scope.id] !== undefined;
    case 'deleted':
      return false;
  }
}

function inRange(entry: LibraryEntry, range: TimeRange, now: number): boolean {
  const age = now - entry.updatedAt;
  switch (range) {
    case 'any':
      return true;
    case 'today':
      return age <= DAY;
    case 'week':
      return age <= 7 * DAY;
    case 'month':
      return age <= 31 * DAY;
    case 'older':
      return age > 31 * DAY;
  }
}

export function passes(entry: LibraryEntry, filters: Filters, now: number): boolean {
  return (filters.projects.length === 0 || (entry.project !== undefined && filters.projects.includes(entry.project))) && inRange(entry, filters.range, now);
}

/** The order entries are listed in, ties broken by title in code-point order, then id. */
export function compareEntries(sort: Sort): (a: LibraryEntry, b: LibraryEntry) => number {
  const byTitle = (a: LibraryEntry, b: LibraryEntry) => compareText(fold(titleOf(a)), fold(titleOf(b))) || compareText(a.id, b.id);
  switch (sort) {
    case 'name':
      return byTitle;
    case 'opened':
      return (a, b) => (b.meta.openedAt ?? 0) - (a.meta.openedAt ?? 0) || b.updatedAt - a.updatedAt || byTitle(a, b);
    case 'edited':
      return (a, b) => b.updatedAt - a.updatedAt || byTitle(a, b);
  }
}

export interface Listing {
  entries: LibraryEntry[];
  /** When searching: how many more match in Archive, left out of every other scope. */
  inArchive: number;
}

/**
 * The entries a view shows. With `matched` (search results, best first) the order is the search's
 * and only matches are kept; otherwise the scope's own order: Recent and Pinned by recency, the rest
 * by `sort`.
 */
export function listing(snapshot: LibrarySnapshot, scope: Scope, filters: Filters, sort: Sort, now: number, matched?: readonly string[]): Listing {
  const kept = (entry: LibraryEntry) => inScope(entry, scope, now) && passes(entry, filters, now);
  if (matched) {
    const byId = new Map(snapshot.entries.map((entry) => [entry.id, entry]));
    const found = matched.map((id) => byId.get(id)).filter((entry): entry is LibraryEntry => entry !== undefined);
    const inArchive = scope.kind === 'archive' ? 0 : found.filter((entry) => archived(entry) && passes(entry, filters, now)).length;
    return { entries: found.filter(kept), inArchive };
  }
  const entries = snapshot.entries.filter(kept);
  const order = scope.kind === 'recent' ? (a: LibraryEntry, b: LibraryEntry) => activityOf(b) - activityOf(a) || compareEntries('name')(a, b) : compareEntries(sort);
  return { entries: entries.sort(order), inArchive: 0 };
}

/** How many entries each built-in scope, project and collection holds, for the rail. */
export function counts(snapshot: LibrarySnapshot, now: number): Map<string, number> {
  const out = new Map<string, number>();
  const add = (key: string) => out.set(key, (out.get(key) ?? 0) + 1);
  for (const entry of snapshot.entries) {
    for (const kind of ['everything', 'recent', 'pinned', 'drafts', 'archive'] as const) if (inScope(entry, { kind }, now)) add(kind);
    if (entry.project && entry.available && !archived(entry) && entry.meta.deleted === undefined) add(`project:${entry.project}`);
    if (entry.meta.deleted === undefined) for (const id of Object.keys(entry.meta.collections ?? {})) add(`collection:${id}`);
  }
  return out;
}

export const scopeKey = (scope: Scope): string =>
  scope.kind === 'project' ? `project:${scope.id}${scope.folder ? `/${scope.folder}` : ''}` : scope.kind === 'collection' ? `collection:${scope.id}` : scope.kind;

/** The folders directly inside `folder` (or the project's top) that hold diagrams, by name. */
export function foldersIn(snapshot: LibrarySnapshot, project: string, folder = ''): string[] {
  const prefix = folder ? `${folder}/` : '';
  const names = new Set<string>();
  for (const entry of snapshot.entries) {
    if (entry.project !== project || !entry.relPath?.startsWith(prefix)) continue;
    const rest = entry.relPath.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash > 0) names.add(rest.slice(0, slash));
  }
  return [...names].sort((a, b) => compareText(fold(a), fold(b)));
}
