/**
 * What the Library shows: which entries a scope holds, how filters narrow them and in what order,
 * worked out from the library's snapshot alone. Pure, so the same library and view give the same
 * list on every machine; nothing here reads the DOM, a store or the clock (`now` is passed in).
 */

import { displayTitle, titleKey } from '../../../library/titles';
import { compareText, fold } from '../../../library/tokens';
import type { LibraryEntry, LibrarySnapshot } from '../../../library/types';

/**
 * The Library's smart places: each a rule over what the library has read, said in its own words
 * (`SMART`). A diagram not read yet is in none of them, which says nothing about it.
 */
export type SmartId = 'unfinished' | 'architecture' | 'interactions' | 'code' | 'attention' | 'older' | 'duplicates';

export type Scope =
  | { kind: 'everything' | 'recent' | 'pinned' | 'drafts' | 'archive' }
  | { kind: 'project'; id: string; folder?: string }
  | { kind: 'collection'; id: string }
  /** Recently deleted: listed by the host (`LibraryHost.deleted`), not from the snapshot. */
  | { kind: 'deleted' }
  | { kind: 'smart'; id: SmartId }
  /** Connections around one diagram (`Connections.tsx`): not a list of the snapshot either. */
  | { kind: 'connections'; id: string };

/** What a smart place needs beyond an entry: what the host knows (changes waiting) and the copies found. */
export interface ScopeContext {
  attention?: (entry: LibraryEntry) => boolean;
  duplicates?: ReadonlyMap<string, Duplicate>;
}

/** The smart places, in the rail's order, each with the rule it lists by. */
export const SMART: readonly { id: SmartId; label: string; rule: string }[] = [
  { id: 'unfinished', label: 'Unfinished thoughts', rule: 'Diagrams nobody has named yet, in no project.' },
  { id: 'architecture', label: 'Architecture', rule: 'Drawn with three or more parts and two or more connectors.' },
  { id: 'interactions', label: 'Interactions', rule: 'Drawn with a flow or a sequence.' },
  { id: 'code', label: 'Connected to code', rule: 'Connected to one or more sources.' },
  { id: 'attention', label: 'Needs attention', rule: 'Changes read from their sources are waiting to be reviewed.' },
  { id: 'older', label: 'From a while ago', rule: 'Not opened or edited in the last 90 days.' },
  { id: 'duplicates', label: 'Duplicates', rule: 'The same drawing kept more than once. Nothing here is changed or merged.' },
];

/** How long before a diagram is "from a while ago". */
export const OLDER_DAYS = 90;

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
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2 Dec": the same words on every machine, no locale or `Intl`. */
export const dayLabel = (ms: number) => {
  const date = new Date(ms);
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
};
/** What an entry is called: the name someone gave it, else one from its drawing, else "Untitled draft" and when. */
export const titleOf = (entry: LibraryEntry) => displayTitle(entry, dayLabel).text;
export const titleKindOf = (entry: LibraryEntry) => displayTitle(entry, dayLabel).kind;

/** Another entry with the same drawing: of the same diagram (same id), or the same content under another. */
export interface Duplicate {
  hash: string;
  others: string[];
  sameDiagram: boolean;
}

/**
 * The key a dismissed duplicate is kept under (`UserMeta.dismissed`): the content hash cut to 40
 * characters, so it fits the desktop shell's 64-character keys (`is_key` in `library/store.rs`).
 */
export const duplicateKey = (hash: string) => `dup:${hash.slice(0, 40)}`;

/** Whether "not a duplicate" was said for this drawing, under either form of key (a browser kept the whole hash before). */
const isDuplicateDismissed = (dismissed: readonly string[] | undefined, hash: string) =>
  dismissed !== undefined && (dismissed.includes(duplicateKey(hash)) || dismissed.includes(`dup:${hash}`.slice(0, 120)));

/**
 * Entries whose drawings are the same (`Facts.contentHash`), read so far, still listed, and not
 * said to be no duplicate. A copy made on purpose is still a copy: it is offered, never acted on.
 * Nothing drawn is no drawing (two blank pages are not copies of anything), and a copy put in
 * Archive is dealt with: it neither stays on the one that is left nor is named as its twin.
 */
export function duplicatesOf(snapshot: LibrarySnapshot): Map<string, Duplicate> {
  const groups = new Map<string, LibraryEntry[]>();
  for (const entry of snapshot.entries) {
    const hash = entry.facts?.contentHash;
    if (!hash || !entry.available || entry.meta.deleted !== undefined || archived(entry) || entry.shape?.nodes.length === 0 || isDuplicateDismissed(entry.meta.dismissed, hash)) continue;
    const group = groups.get(hash);
    if (group) group.push(entry);
    else groups.set(hash, [entry]);
  }
  const out = new Map<string, Duplicate>();
  for (const [hash, group] of groups) {
    if (group.length < 2) continue;
    const ids = new Set(group.map((entry) => entry.documentId ?? entry.id));
    for (const entry of group) out.set(entry.id, { hash, others: group.filter((other) => other !== entry).map((other) => other.id), sameDiagram: ids.size === 1 });
  }
  return out;
}

function inSmart(entry: LibraryEntry, id: SmartId, now: number, context: ScopeContext): boolean {
  switch (id) {
    case 'unfinished':
      return !entry.project && entry.organizable !== false && titleKindOf(entry) !== 'authored';
    case 'architecture':
      return entry.facts?.architecture === true;
    case 'interactions':
      return entry.facts?.interactions === true;
    case 'code':
      return entry.facts?.code === true;
    case 'attention':
      return context.attention?.(entry) ?? false;
    case 'older':
      return now - activityOf(entry) > OLDER_DAYS * DAY;
    case 'duplicates':
      return context.duplicates?.has(entry.id) ?? false;
  }
}
const archived = (entry: LibraryEntry) => entry.meta.archived !== undefined;

/** Whether `entry` belongs to `scope`. Archived entries are in Archive only, and in a collection someone put them in. */
export function inScope(entry: LibraryEntry, scope: Scope, now: number, context: ScopeContext = {}): boolean {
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
    case 'smart':
      return !archived(entry) && inSmart(entry, scope.id, now, context);
    case 'connections':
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

/**
 * What an entry sorts by, worked out once for each entry as it is: a sort asks it of each entry about
 * log₂(n) times, each a regular expression and a hash, and the list is sorted again after every batch
 * the library reads. An entry is a new object whenever anything about it changes.
 */
const titleKeys = new WeakMap<LibraryEntry, string>();
const titleKeyOf = (entry: LibraryEntry): string => {
  let key = titleKeys.get(entry);
  if (key === undefined) {
    key = fold(titleOf(entry));
    titleKeys.set(entry, key);
  }
  return key;
};

/** The order entries are listed in, ties broken by title in code-point order, then id. */
export function compareEntries(sort: Sort): (a: LibraryEntry, b: LibraryEntry) => number {
  const byTitle = (a: LibraryEntry, b: LibraryEntry) => compareText(titleKeyOf(a), titleKeyOf(b)) || compareText(a.id, b.id);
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
export function listing(snapshot: LibrarySnapshot, scope: Scope, filters: Filters, sort: Sort, now: number, matched?: readonly string[], context: ScopeContext = {}): Listing {
  // Inside a project the project filter says nothing: it is already the only one listed.
  const within = scope.kind === 'project' ? { ...filters, projects: [] } : filters;
  const kept = (entry: LibraryEntry) => inScope(entry, scope, now, context) && passes(entry, within, now);
  if (matched) {
    const byId = new Map(snapshot.entries.map((entry) => [entry.id, entry]));
    const found = matched.map((id) => byId.get(id)).filter((entry): entry is LibraryEntry => entry !== undefined);
    const inArchive = scope.kind === 'archive' ? 0 : found.filter((entry) => archived(entry) && passes(entry, within, now)).length;
    return { entries: found.filter(kept), inArchive };
  }
  const entries = snapshot.entries.filter(kept);
  const byName = compareEntries('name');
  const order =
    scope.kind === 'recent'
      ? (a: LibraryEntry, b: LibraryEntry) => activityOf(b) - activityOf(a) || byName(a, b)
      : scope.kind === 'smart' && scope.id === 'duplicates'
        ? // Copies side by side: grouped by what they draw, each group by name.
          (a: LibraryEntry, b: LibraryEntry) => compareText(context.duplicates?.get(a.id)?.hash ?? '', context.duplicates?.get(b.id)?.hash ?? '') || byName(a, b)
        : compareEntries(sort);
  return { entries: entries.sort(order), inArchive: 0 };
}

/** How many entries each built-in scope, project and collection holds, for the rail. */
export function counts(snapshot: LibrarySnapshot, now: number, context: ScopeContext = {}): Map<string, number> {
  const out = new Map<string, number>();
  const add = (key: string) => out.set(key, (out.get(key) ?? 0) + 1);
  for (const entry of snapshot.entries) {
    for (const kind of ['everything', 'recent', 'pinned', 'drafts', 'archive'] as const) if (inScope(entry, { kind }, now)) add(kind);
    for (const smart of SMART) if (inScope(entry, { kind: 'smart', id: smart.id }, now, context)) add(`smart:${smart.id}`);
    if (entry.project && entry.available && !archived(entry) && entry.meta.deleted === undefined) add(`project:${entry.project}`);
    if (entry.meta.deleted === undefined) for (const id of Object.keys(entry.meta.collections ?? {})) add(`collection:${id}`);
  }
  return out;
}

export const scopeKey = (scope: Scope): string =>
  scope.kind === 'project'
    ? `project:${scope.id}${scope.folder ? `/${scope.folder}` : ''}`
    : scope.kind === 'collection'
      ? `collection:${scope.id}`
      : scope.kind === 'smart'
        ? `smart:${scope.id}`
        : scope.kind;

export { titleKey };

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

/** The built-in places, by what the sidebar and the page call them. */
export const PLACES = { everything: 'Everything', recent: 'Recent', pinned: 'Pinned', drafts: 'Drafts', archive: 'Archive', deleted: 'Recently deleted', connections: 'Connections' } as const;

/** Where a new diagram goes: a project, and a folder inside it. */
export interface NewDiagramPlace {
  project: string;
  folder?: string;
}

/**
 * Where "New diagram" makes one from a view. A project (and the folder on screen) is a place files
 * are kept, so it goes there. A smart view, a collection, Pinned and Recent are ways of looking, not
 * places: there it starts wherever the host starts one (`'default'`), and is never filed somewhere a
 * person did not choose. Archive and Recently deleted hold what was put away: nothing is made there.
 */
export function newDiagramPlace(scope: Scope): NewDiagramPlace | 'default' | null {
  if (scope.kind === 'project') return { project: scope.id, ...(scope.folder ? { folder: scope.folder } : {}) };
  return scope.kind === 'archive' || scope.kind === 'deleted' ? null : 'default';
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** What the page says about where it is: the kind of place, the places above it, its name and what is known of it. */
export interface Heading {
  /** The kind of place: `Library` for the built-in ones, else `Project`, `Collection`, `Saved search` or `Smart view`. */
  eyebrow: string;
  /** The places above this one, outermost first: a project above its folders. */
  trail: { label: string; scope: Scope }[];
  title: string;
  /** Facts about what this place holds, most telling first. Never the whole library's beside a project's. */
  facts: string[];
}

/**
 * The page's heading for a view: its own name and its own numbers. `ago` words a time ("27 days
 * ago"); it is passed in so this stays free of the clock and of `Intl`.
 */
export function headingOf(snapshot: LibrarySnapshot, scope: Scope, now: number, ago: (ms: number) => string, context: ScopeContext = {}): Heading {
  const held = snapshot.entries.filter((entry) => inScope(entry, scope, now, context));
  // An empty place says so under its heading; "0 diagrams" over that would say it twice.
  const count = held.length > 0 ? [plural(held.length, 'diagram')] : [];
  switch (scope.kind) {
    case 'everything': {
      const projects = snapshot.projects.length;
      return { eyebrow: 'Library', trail: [], title: PLACES.everything, facts: [...count, ...(projects > 0 ? [plural(projects, 'project')] : [])] };
    }
    case 'recent':
      return { eyebrow: 'Library', trail: [], title: PLACES.recent, facts: [...count, `Opened or edited in the last ${RECENT_DAYS} days`] };
    case 'pinned':
      return { eyebrow: 'Library', trail: [], title: PLACES.pinned, facts: count };
    case 'drafts':
      return { eyebrow: 'Library', trail: [], title: PLACES.drafts, facts: count };
    case 'archive':
      return { eyebrow: 'Library', trail: [], title: PLACES.archive, facts: [...count, 'Hidden everywhere else, and kept'] };
    case 'deleted':
      return { eyebrow: 'Library', trail: [], title: PLACES.deleted, facts: [] };
    case 'connections':
      return { eyebrow: 'Library', trail: [], title: PLACES.connections, facts: [] };
    case 'smart': {
      const smart = SMART.find((candidate) => candidate.id === scope.id);
      return { eyebrow: 'Smart view', trail: [], title: smart?.label ?? 'Smart view', facts: count };
    }
    case 'collection': {
      const collection = snapshot.collections.find((candidate) => candidate.id === scope.id);
      // A saved search holds nothing itself: what it finds is counted where it is listed.
      return { eyebrow: collection?.rule ? 'Saved search' : 'Collection', trail: [], title: collection?.name ?? 'Collection', facts: collection?.rule ? [] : count };
    }
    case 'project': {
      const project = snapshot.projects.find((candidate) => candidate.id === scope.id);
      const name = project?.name ?? 'Project';
      const parts = scope.folder ? scope.folder.split('/') : [];
      const trail = parts.map((_, at) => ({ label: at === 0 ? name : parts[at - 1]!, scope: { kind: 'project' as const, id: scope.id, ...(at > 0 ? { folder: parts.slice(0, at).join('/') } : {}) } }));
      const latest = held.reduce((best, entry) => Math.max(best, entry.updatedAt), 0);
      const sources = [...new Set(held.flatMap((entry) => entry.facts?.sources ?? []))].sort();
      return {
        eyebrow: scope.folder ? 'Folder' : 'Project',
        trail,
        title: parts.length > 0 ? parts[parts.length - 1]! : name,
        facts: [...count, ...(latest > 0 ? [`Edited ${ago(latest)}`] : []), ...(sources.length > 0 ? [`Connected to ${sources.join(', ')}`] : [])],
      };
    }
  }
}

/**
 * What the Library says about keeping a view in step with its folders, and only when it matters: a
 * folder that can't be reached, a listing that stopped short, or diagrams still being read. `null`
 * when all is well, which is most of the time and says nothing.
 */
export interface SyncNote {
  /** `caution`: something is not as listed and may need a person. `quiet`: work under way, said in passing. */
  tone: 'caution' | 'quiet';
  text: string;
  /** The project to look at again, when looking again may help. */
  retry?: string;
}

/**
 * Diagrams listed and still to be read. One that can't be read (unreadable, too large, names only) is
 * not waiting, and neither is one left `stale` because nothing will read it this session (the worker
 * failed, or there is none): said as waiting, the note read "Reading N more diagrams…" for good.
 */
export const waiting = (snapshot: LibrarySnapshot, project?: string) =>
  snapshot.entries.filter((entry) => (project === undefined || entry.project === project) && entry.available && entry.meta.deleted === undefined && entry.derivedState === 'pending').length;

export function syncNote(snapshot: LibrarySnapshot, scope: Scope): SyncNote | null {
  const names = new Map(snapshot.projects.map((project) => [project.id, project.name]));
  if (scope.kind === 'project') {
    // A project that is a folder has a listing of its own to speak of; a browser's project has none.
    const coverage = snapshot.coverage.find((root) => root.root === scope.id);
    if (coverage?.state === 'unavailable') return { tone: 'caution', text: 'This folder can’t be reached right now. What was last known about it is kept.', retry: scope.id };
    if (coverage?.state === 'interrupted') return { tone: 'caution', text: 'Looking through this folder was cut short, so this may not be all of it.', retry: scope.id };
    if (coverage?.state === 'partial') return { tone: 'quiet', text: 'This folder holds more than is listed here' };
    const unread = waiting(snapshot, scope.id);
    return unread > 0 ? { tone: 'quiet', text: `Reading ${plural(unread, 'more diagram')}…` } : null;
  }
  if (scope.kind === 'deleted' || scope.kind === 'connections') return null;
  const away = snapshot.coverage.filter((root) => root.state === 'unavailable' && names.has(root.root));
  if (away.length > 0) return { tone: 'caution', text: away.length === 1 ? `${names.get(away[0]!.root)} can’t be reached right now` : `${away.length} projects can’t be reached right now` };
  const unread = waiting(snapshot);
  return unread > 0 ? { tone: 'quiet', text: `Reading ${plural(unread, 'more diagram')}…` } : null;
}

/** Whether a project's folder could be reached when it was last looked at. */
export const projectReachable = (snapshot: LibrarySnapshot, project: string) => snapshot.coverage.find((root) => root.root === project)?.state !== 'unavailable';

/**
 * Where an entry is, said only as far as the view does not already say it: inside a project its
 * project's name is left out and a folder is given from the folder on screen. A draft says so.
 */
export function whereOf(entry: LibraryEntry, scope: Scope, projectName: (id: string | undefined) => string | undefined): string {
  if (entry.origin === 'draft') return scope.kind === 'drafts' ? '' : 'Draft';
  const folder = entry.relPath?.includes('/') ? entry.relPath.slice(0, entry.relPath.lastIndexOf('/')) : '';
  if (scope.kind === 'project' && entry.project === scope.id) {
    const inside = scope.folder && folder.startsWith(scope.folder) ? folder.slice(scope.folder.length).replace(/^\//, '') : folder;
    return inside;
  }
  return [projectName(entry.project), folder].filter(Boolean).join(' / ');
}

/**
 * When an entry was last touched, as its card says it: when it was edited, unless the view is in
 * order of opening and it was opened since, where saying "edited" would be the wrong date to read.
 */
export function whenOf(entry: LibraryEntry, byOpening: boolean, ago: (ms: number) => string): string {
  const opened = entry.meta.openedAt ?? 0;
  return byOpening && opened > entry.updatedAt ? `Opened ${ago(opened)}` : ago(entry.updatedAt);
}
