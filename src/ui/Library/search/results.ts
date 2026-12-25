/**
 * What the library's search shows for a query, in the groups Search A draws: diagrams, the parts
 * inside them, projects and commands. Every row says why it is there, as a fact ("Title",
 * "Name in Checkout saga · inside Payments"), never a score.
 */

import type { SearchReply } from '../../../library/client';
import type { SearchHit } from '../../../library/searchIndex';
import { givenName } from '../../../library/titles';
import { fold, tokensOf, wantedOf } from '../../../library/tokens';
import type { LibraryEntry, LibrarySnapshot } from '../../../library/types';
import { relativeTime } from '../../../lib/relativeTime';
import { waiting } from '../workspace/model';

/** Something to run from search: navigation only, never anything that changes or removes. */
export interface SearchCommand {
  id: string;
  title: string;
  keywords?: string;
  run: () => void;
}

export type SearchRow =
  | { kind: 'diagram'; key: string; entryId: string; title: string; why: string }
  | { kind: 'inside'; key: string; entryId: string; elementId: string; room: readonly string[]; title: string; why: string }
  | { kind: 'project'; key: string; projectId: string; title: string; why: string }
  | { kind: 'command'; key: string; command: SearchCommand; title: string; why: string };

export interface SearchGroup {
  label: 'Recent' | 'Diagrams' | 'Inside diagrams' | 'Projects' | 'Commands';
  rows: SearchRow[];
}

const LIMITS = { diagrams: 6, inside: 8, projects: 4, commands: 4, recent: 6 } as const;

/** What an entry is called in the library: the name someone gave it here, else its own. */
export function titleOf(entry: LibraryEntry): string {
  return givenName(entry);
}

function placeOf(entry: LibraryEntry, snapshot: LibrarySnapshot): string {
  const project = entry.project ? snapshot.projects.find((candidate) => candidate.id === entry.project)?.name : undefined;
  return [project, `edited ${relativeTime(entry.updatedAt)}`].filter(Boolean).join(' · ');
}

function whyOf(hit: SearchHit): string {
  switch (hit.tier) {
    case 'title-exact':
    case 'title-prefix':
    case 'title-words':
      return 'Title';
    case 'kind':
      return `Has a ${hit.text}`;
    case 'alias':
      return hit.alias ? `Matched “${hit.alias}”` : 'Matched another name';
    default:
      return 'Every word, across its names';
  }
}

/** Whether every word of the query starts a word of `text`. */
function matches(query: string, text: string): boolean {
  const tokens = tokensOf(text);
  return wantedOf(query).every((alternatives) => tokens.some((token) => alternatives.some((term) => token.startsWith(term))));
}

export function searchGroups(query: string, reply: SearchReply | null, snapshot: LibrarySnapshot, commands: readonly SearchCommand[]): SearchGroup[] {
  const byId = new Map(snapshot.entries.map((entry) => [entry.id, entry]));
  if (!query.trim()) {
    const recent = [...snapshot.entries]
      .filter((entry) => entry.available && entry.meta.archived === undefined && entry.meta.deleted === undefined)
      .sort((a, b) => Math.max(b.updatedAt, b.meta.openedAt ?? 0) - Math.max(a.updatedAt, a.meta.openedAt ?? 0))
      .slice(0, LIMITS.recent)
      .map((entry): SearchRow => ({ kind: 'diagram', key: `d:${entry.id}`, entryId: entry.id, title: titleOf(entry), why: placeOf(entry, snapshot) }));
    const groups: SearchGroup[] = [];
    if (recent.length > 0) groups.push({ label: 'Recent', rows: recent });
    groups.push({ label: 'Commands', rows: commands.slice(0, LIMITS.commands).map((command) => ({ kind: 'command', key: `c:${command.id}`, command, title: command.title, why: 'Command' })) });
    return groups;
  }
  const diagrams: SearchRow[] = [];
  const inside: SearchRow[] = [];
  for (const hit of reply?.result.hits ?? []) {
    const entry = byId.get(hit.id);
    if (!entry || !entry.available) continue;
    if (hit.elementId && hit.tier.startsWith('label')) {
      if (inside.length >= LIMITS.inside) continue;
      const where = [`${hit.detail ? 'Words' : 'Name'} in ${titleOf(entry)}`, hit.roomName ? `inside ${hit.roomName}` : ''].filter(Boolean).join(' · ');
      inside.push({ kind: 'inside', key: `i:${hit.id}:${hit.elementId}`, entryId: hit.id, elementId: hit.elementId, room: hit.room ?? [], title: hit.text, why: where });
    } else if (diagrams.length < LIMITS.diagrams) {
      diagrams.push({ kind: 'diagram', key: `d:${hit.id}`, entryId: hit.id, title: titleOf(entry), why: [whyOf(hit), placeOf(entry, snapshot)].join(' · ') });
    }
  }
  const projects = snapshot.projects
    .filter((project) => matches(query, project.name))
    .slice(0, LIMITS.projects)
    .map((project): SearchRow => {
      const count = snapshot.entries.filter((entry) => entry.project === project.id).length;
      return { kind: 'project', key: `p:${project.id}`, projectId: project.id, title: project.name, why: `${count} ${count === 1 ? 'diagram' : 'diagrams'}` };
    });
  const found = commands
    .filter((command) => matches(query, `${command.title} ${command.keywords ?? ''}`))
    .slice(0, LIMITS.commands)
    .map((command): SearchRow => ({ kind: 'command', key: `c:${command.id}`, command, title: command.title, why: 'Command' }));
  const groups: SearchGroup[] = [];
  if (diagrams.length > 0) groups.push({ label: 'Diagrams', rows: diagrams });
  if (inside.length > 0) groups.push({ label: 'Inside diagrams', rows: inside });
  if (projects.length > 0) groups.push({ label: 'Projects', rows: projects });
  if (found.length > 0) groups.push({ label: 'Commands', rows: found });
  return groups;
}

/**
 * How much of the library a search could look into, said only when it is not all of it: every
 * diagram is found by its name, and by its words once it has been read.
 */
export function coverageLine(reply: SearchReply | null, snapshot: LibrarySnapshot, paused = false): string | null {
  const notListed = snapshot.coverage.some((root) => root.state === 'partial' || root.state === 'interrupted');
  // What is still to be read, not every diagram without words: one that will never be read (names
  // only, unreadable, too large, a Recent file outside every project) kept this line up for good.
  const unread = reply ? Math.min(reply.listed - reply.read, waiting(snapshot)) : 0;
  const rest = paused ? 'the rest are read back on Home' : `${unread.toLocaleString()} still being read`;
  const reading = reply && unread > 0 ? `Words read in ${reply.read.toLocaleString()} of ${reply.listed.toLocaleString()} diagrams · ${rest}` : null;
  const listing = notListed ? 'Some project folders are not listed yet' : null;
  return [reading, listing].filter(Boolean).join(' · ') || null;
}

/** The parts of `text` a query's words start: for underlining what matched. */
export function matchedRanges(query: string, text: string): [number, number][] {
  const terms = wantedOf(query).flat();
  if (terms.length === 0) return [];
  const ranges: [number, number][] = [];
  const pattern = /[\p{L}\p{N}]+/gu;
  for (const match of text.matchAll(pattern)) {
    const word = fold(match[0]);
    const term = terms.find((candidate) => word.startsWith(candidate));
    // Only where folding kept the length can the matched part be marked exactly.
    if (term && word.length === match[0].length) ranges.push([match.index, match.index + term.length]);
  }
  return ranges;
}
