/**
 * The sentences a change record says. One place, so every record reads the same way and the words
 * stay what AGENTS.md allows: what a source reads as and where, never a verdict on a drawing.
 * `tests/living/words.test.ts` holds every sentence here to the list of words never used.
 */

import type { LinkKind } from '../discovery/contract';

/** How a link reads in a sentence: what the source declares, in its own terms. */
const VERBS: Readonly<Record<LinkKind, string>> = {
  contains: 'contains',
  calls: 'calls',
  publishes: 'publishes to',
  consumes: 'consumes from',
  reads: 'reads',
  writes: 'writes to',
  depends: 'depends on',
};

const quoted = (name: string): string => `“${name.length > 80 ? `${name.slice(0, 79)}…` : name}”`;
const between = (from: string, kind: LinkKind, to: string): string => `${quoted(from)} ${VERBS[kind]} ${quoted(to)}`;

export const say = {
  partNew: (name: string, source: string): string => `${quoted(name)} is new in ${source}.`,
  partGone: (name: string, source: string): string => `${quoted(name)} is no longer found in ${source}.`,
  renamed: (before: string, after: string, source: string): string => `${quoted(before)} may now be ${quoted(after)} in ${source}.`,
  named: (before: string, after: string, source: string): string => `${quoted(before)} reads as ${quoted(after)} in ${source}.`,
  technology: (name: string, before: string | undefined, after: string | undefined, source: string): string =>
    `${quoted(name)} reads differently in ${source}: ${before ? quoted(before) : 'no technology'} → ${after ? quoted(after) : 'no technology'}.`,
  linkNew: (from: string, kind: LinkKind, to: string, source: string): string => `${between(from, kind, to)} is new in ${source}.`,
  linkGone: (from: string, kind: LinkKind, to: string, source: string): string => `${between(from, kind, to)} is no longer found in ${source}.`,
  linkMeaning: (from: string, before: LinkKind, after: LinkKind, to: string, source: string): string =>
    `${quoted(from)} → ${quoted(to)} reads differently in ${source}: ${VERBS[before]} → ${VERBS[after]}.`,
  mayNowBe: (label: string, path: string): string => `${quoted(label)} may now be at ${path}.`,
  mayNowBeOneOf: (label: string, count: number): string => `${quoted(label)} may now be at one of ${count} places.`,
  notWhereCited: (label: string, path: string, source: string): string => `${quoted(label)} is not found where it cites ${path} in ${source}.`,
  uncompared: (label: string, why: string): string => `${quoted(label)} could not be compared. ${why}`,
  uncomparedLink: (from: string, kind: LinkKind, to: string, why: string): string => `${between(from, kind, to)} could not be compared. ${why}`,
  otherBranch: (): string => 'On another branch than the one compared. Not compared here.',
  busy: (): string => 'The repository is part way through a checkout, merge or rebase. Compared when it settles.',
  carried: (): string => 'Compared with what was reviewed on another branch: what is no longer found is reviewed one at a time.',
  firstRead: (): string => 'The first complete reading: references were checked against it, and nothing is new yet.',
  unchecked: (count: number): string => `${count} ${count === 1 ? 'reference was' : 'references were'} not written by a reader, and ${count === 1 ? 'is' : 'are'} checked with Check now.`,
} as const;
