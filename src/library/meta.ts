/**
 * What a person decides about library entries, as patches. A write is never a whole record: two
 * tabs pinning two diagrams, or one pinning while another adds to a collection, both keep their
 * change. Whoever applies patches does so inside one transaction (a browser) or one lock (the
 * desktop), and stamps what changed with the store's next sequence number, so "later" means later
 * in that order and never depends on a clock.
 */

import { isRecord } from '../lib/isRecord';
import { compareText, fold } from './tokens';
import type { UserMeta } from './types';

export const META_LIMITS = {
  title: 200,
  collectionName: 80,
  collections: 500,
  dismissed: 64,
  editedDays: 14,
} as const;

export type MetaPatch =
  | { op: 'pin' | 'unpin' | 'archive' | 'unarchive' | 'opened' | 'edited'; ids: string[] }
  /** To and from Recently deleted (a browser's diagrams; the desktop keeps deleted drafts itself). */
  | { op: 'delete' | 'undelete'; ids: string[] }
  | { op: 'addTo' | 'removeFrom'; ids: string[]; collection: string }
  | { op: 'setTitle'; ids: string[]; text: string | null }
  | { op: 'dismiss'; ids: string[]; key: string };

/** Days since 1970 (UTC), for "edited on" days: the same number the desktop shell writes. */
export function dayOf(ms: number): number {
  return Math.floor(ms / 86_400_000);
}

const cleanText = (text: string, max: number) =>
  text
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** `meta` with one patch applied for one entry. Pure; `seq` is the store's next sequence number. */
export function applyPatch(meta: UserMeta, patch: MetaPatch, seq: number, now: number): UserMeta {
  const next: { -readonly [K in keyof UserMeta]: UserMeta[K] } = { ...meta };
  switch (patch.op) {
    case 'pin':
      next.pinned = seq;
      break;
    case 'unpin':
      delete next.pinned;
      break;
    case 'archive':
      next.archived = seq;
      break;
    case 'unarchive':
      delete next.archived;
      break;
    case 'delete':
      next.deleted = seq;
      next.deletedAt = now;
      break;
    case 'undelete':
      delete next.deleted;
      delete next.deletedAt;
      break;
    case 'opened':
      next.openedAt = now;
      break;
    case 'edited': {
      const day = dayOf(now);
      const days = (meta.editedDays ?? []).filter((d) => d !== day);
      next.editedDays = [...days, day].slice(-META_LIMITS.editedDays);
      break;
    }
    case 'addTo': {
      const collections = { ...meta.collections };
      if (collections[patch.collection] === undefined) collections[patch.collection] = seq;
      next.collections = collections;
      break;
    }
    case 'removeFrom': {
      const collections = { ...meta.collections };
      delete collections[patch.collection];
      if (Object.keys(collections).length > 0) next.collections = collections;
      else delete next.collections;
      break;
    }
    case 'setTitle': {
      const text = patch.text === null ? '' : cleanText(patch.text, META_LIMITS.title);
      if (text) next.manualTitle = text;
      else delete next.manualTitle;
      break;
    }
    case 'dismiss': {
      const dismissed = (meta.dismissed ?? []).filter((key) => key !== patch.key);
      next.dismissed = [...dismissed, patch.key.slice(0, 120)].slice(-META_LIMITS.dismissed);
      break;
    }
  }
  return next;
}

/** Whether `meta` records anything at all: an empty record need not be kept. */
export function isEmptyMeta(meta: UserMeta): boolean {
  return Object.keys(meta).length === 0;
}

const isSeq = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * A stored or imported record, rebuilt from its known fields and held to the caps. Anything else is
 * dropped: a record from another build, a backup edited by hand or a corrupt row never reaches the
 * library as it is.
 */
export function readMeta(raw: unknown): UserMeta {
  if (!isRecord(raw)) return {};
  const meta: { -readonly [K in keyof UserMeta]: UserMeta[K] } = {};
  if (isSeq(raw.pinned)) meta.pinned = raw.pinned;
  if (isSeq(raw.archived)) meta.archived = raw.archived;
  if (isSeq(raw.deleted)) {
    meta.deleted = raw.deleted;
    // Without a time it is never deleted by expiry, only when someone asks: a record missing one loses nothing.
    if (typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) && raw.deletedAt > 0) meta.deletedAt = raw.deletedAt;
  }
  if (isRecord(raw.collections)) {
    const collections: Record<string, number> = Object.create(null) as Record<string, number>;
    for (const [id, seq] of Object.entries(raw.collections).slice(0, META_LIMITS.collections)) if (isSeq(seq) && id.length <= 64) collections[id] = seq;
    if (Object.keys(collections).length > 0) meta.collections = collections;
  }
  if (typeof raw.manualTitle === 'string') {
    const title = cleanText(raw.manualTitle, META_LIMITS.title);
    if (title) meta.manualTitle = title;
  }
  if (typeof raw.openedAt === 'number' && Number.isFinite(raw.openedAt) && raw.openedAt > 0) meta.openedAt = raw.openedAt;
  if (Array.isArray(raw.editedDays)) {
    const days = raw.editedDays.filter((day): day is number => Number.isSafeInteger(day)).slice(-META_LIMITS.editedDays);
    if (days.length > 0) meta.editedDays = days;
  }
  if (Array.isArray(raw.dismissed)) {
    const dismissed = raw.dismissed.filter((key): key is string => typeof key === 'string' && key.length <= 120).slice(-META_LIMITS.dismissed);
    if (dismissed.length > 0) meta.dismissed = dismissed;
  }
  return meta;
}

/**
 * Two records for one entry joined, as a restore joins a backup's into what is here: what is here
 * wins wherever both say something; what only the backup says is added; collections are the union.
 */
export function mergeMeta(here: UserMeta, incoming: UserMeta): UserMeta {
  const merged: { -readonly [K in keyof UserMeta]: UserMeta[K] } = { ...incoming, ...here };
  if (here.collections || incoming.collections) merged.collections = { ...incoming.collections, ...here.collections };
  if (here.dismissed || incoming.dismissed) merged.dismissed = [...new Set([...(incoming.dismissed ?? []), ...(here.dismissed ?? [])])].slice(-META_LIMITS.dismissed);
  return merged;
}

export interface Collection {
  id: string;
  name: string;
  /** A saved search: the collection lists what this finds, not what was put in it. */
  rule?: SavedSearch;
}

/** What a saved search finds: words, the projects it is held to (none is every one) and how recent. */
export interface SavedSearch {
  query: string;
  projects: string[];
  range: 'any' | 'today' | 'week' | 'month' | 'older';
}

const RANGES = new Set(['any', 'today', 'week', 'month', 'older']);

/** The longest saved search query, in characters (code points, as Rust counts them). */
export const RULE_QUERY_MAX = 200;
const RULE_PROJECTS_MAX = 50;
const RULE_PROJECT_MAX = 512;

/** Characters as Rust's `chars().count()` counts them: code points, not UTF-16 units. */
const charCount = (text: string) => {
  let count = 0;
  for (const _char of text) count += 1;
  return count;
};

/** No more than `most` characters and no control character, as `is_plausible` holds a rule's text. */
const fits = (text: unknown, most: number): text is string => typeof text === 'string' && charCount(text) <= most && !/\p{Cc}/u.test(text);

/**
 * A stored or imported saved search, held to the same bounds the desktop shell holds it to
 * (`SavedSearch::is_plausible`): one that breaks any of them is refused whole. Dropping only a bad
 * project would leave fewer projects, and none at all means every project: a widened search.
 */
export function readSavedSearch(raw: unknown): SavedSearch | undefined {
  if (!isRecord(raw) || !fits(raw.query, RULE_QUERY_MAX) || !Array.isArray(raw.projects) || typeof raw.range !== 'string') return undefined;
  if (!RANGES.has(raw.range) || raw.projects.length > RULE_PROJECTS_MAX || !raw.projects.every((project) => fits(project, RULE_PROJECT_MAX))) return undefined;
  return { query: raw.query, projects: [...(raw.projects as string[])], range: raw.range as SavedSearch['range'] };
}

/** A stored or imported collection, or `null` when it is not one. */
export function readCollection(raw: unknown): Collection | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id.length > 64 || typeof raw.name !== 'string') return null;
  const name = cleanCollectionName(raw.name);
  if (!name) return null;
  const rule = readSavedSearch(raw.rule);
  return { id: raw.id, name, ...(rule ? { rule } : {}) };
}

/** Collections in the order they are listed: by name, then id, the same on every device. */
export const byCollectionName = (a: Collection, b: Collection) => compareText(fold(a.name), fold(b.name)) || compareText(a.id, b.id);

/** A new collection's id: `c_` and 32 hex digits, a key the desktop shell takes (`is_key`). */
export const newCollectionId = () => `c_${crypto.randomUUID().replace(/-/g, '')}`;

export function cleanCollectionName(name: string): string {
  return cleanText(name, META_LIMITS.collectionName);
}
