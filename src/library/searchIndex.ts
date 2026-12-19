/**
 * The library's search index: every diagram's titles, the words drawn in it and its kinds, found
 * by the start of a word. Lives in the library worker, so the words of a whole library are never
 * held by the page.
 *
 * Ranking is in tiers a person can follow, never a hidden score:
 *
 *   0 the title is the query       3 a label is the query       6 a kind matches
 *   1 the title starts with it     4 a label starts with it     7 found only by another name
 *   2 every word is in the title   5 every word is in one label 8 every word, across fields
 *
 * Ties go to the pinned, then the most recent, then the title in code-point order, then the id:
 * the same library and query give the same order on every machine.
 *
 * Sized for ten thousand diagrams (`LIBRARY_BUDGET`): tokens are interned once and stored as
 * numbers; postings are per field, as lists of slot numbers; a diagram's labels are kept as a few
 * packed strings, unpacked only for the results shown.
 */

import type { DepthPath } from '../depth/tree';
import { compareText, fold, tokensOf, wantedOf } from './tokens';
import type { CatalogRow, Derived } from './types';

export const TIERS = [
  'title-exact',
  'title-prefix',
  'title-words',
  'label-exact',
  'label-prefix',
  'label-words',
  'kind',
  'alias',
  'across',
] as const;
export type Tier = (typeof TIERS)[number];

/** One result: which diagram, why it matched, and where the matching words are drawn. */
export interface SearchHit {
  id: string;
  tier: Tier;
  /** The words that matched, as written: a title, a label or a kind. */
  text: string;
  /** For a label: the element it belongs to, the room it is in and that room's name (`''` at the top). */
  elementId?: string;
  room?: DepthPath;
  roomName?: string;
  /** For a label: whether it describes the element (connector words, a technology) rather than names it. */
  detail?: boolean;
  /** The other name a term was found by (`kubernetes` for `k8s`), when one was needed. */
  alias?: string;
}

export interface SearchOptions {
  limit?: number;
  /** Archived diagrams are left out unless asked for. */
  archived?: boolean;
}

/** A diagram naming the same parts, and which (up to five, in the asking diagram's words). */
export interface RelatedResult {
  id: string;
  names: string[];
  count: number;
}

export interface SearchResult {
  hits: SearchHit[];
  /** How many matched before the limit. */
  total: number;
}

const TITLE = 0;
const LABEL = 1;
const KIND = 2;
/** A project's name: finds its diagrams, but only as words across fields, never as their title. */
const CONTEXT = 3;
const FIELDS = 4;

/** Separates packed labels; never inside one, since `plain` collapses whitespace. */
const NL = '\n';
const SEP = '\u0001';

interface Doc {
  id: string;
  row: CatalogRow;
  read: boolean;
  /** Titles as written, and folded; the first is the row's name. */
  titles: string[];
  titleFolded: string[];
  /** Each title's tokens as ` a b c `, for whole-token prefix checks with `includes`. */
  titleTokens: string[];
  /** `\nfolded label\nfolded label\n`: a whole-label match is one `indexOf`. */
  labelFolded: string;
  /** `\n a b \n c d \n`: each label's tokens, one label a line. */
  labelTokens: string;
  /** `text␁elementId␁room` a line, in the same order. */
  labelRefs: string;
  rooms: readonly DepthPath[];
  roomNames: readonly string[];
  kinds: string[];
  kindTokens: string;
  /** Interned token ids per field (title, label, kind, project), for postings. */
  fields: Int32Array[];
}

/** The slots holding one token in one field: four bytes a slot, grown by doubling. */
interface Posting {
  slots: Int32Array;
  n: number;
}

/** A label hit before its words are unpacked: where in which packed string it was found. */
type LabelHit = SearchHit & { at: number; in: 'folded' | 'tokens' };

const spaced = (tokens: readonly string[]) => ` ${tokens.join(' ')} `;
const words = (packed: string) => packed.split(/\s+/).filter(Boolean);

/** The index of the first of `alternatives` some token of a ` a b c ` string starts with, or -1. */
function prefixIn(tokens: string, alternatives: readonly string[]): number {
  for (let i = 0; i < alternatives.length; i += 1) if (tokens.includes(` ${alternatives[i]}`)) return i;
  return -1;
}

export class SearchIndex {
  private readonly slots: (Doc | null)[] = [];
  private readonly slotOf = new Map<string, number>();
  private dead = 0;
  private reads = 0;
  /** Interned tokens, and their ids by first character for prefix scans. */
  private readonly tokenIds = new Map<string, number>();
  private readonly tokens: string[] = [];
  private readonly byFirst = new Map<string, number[]>();
  /** `postings[field][tokenId]`: slots holding that token in that field. Dead slots are skipped. */
  private readonly postings: (Posting | undefined)[][] = Array.from({ length: FIELDS }, () => []);

  get size(): number {
    return this.slotOf.size;
  }

  /** How many entries have their drawn words indexed, not only their names. */
  get readCount(): number {
    return this.reads;
  }

  ids(): string[] {
    return [...this.slotOf.keys()];
  }

  private intern(token: string): number {
    let id = this.tokenIds.get(token);
    if (id === undefined) {
      id = this.tokens.length;
      this.tokens.push(token);
      this.tokenIds.set(token, id);
      const list = this.byFirst.get(token[0]!) ?? [];
      list.push(id);
      this.byFirst.set(token[0]!, list);
    }
    return id;
  }

  /** Adds or replaces an entry's row and, when given, what was read from it; without it, what was read before is kept. */
  put(row: CatalogRow, derived?: Derived | null): void {
    const previous = this.docOf(row.id);
    const doc = derived === undefined && previous ? this.rebuilt(previous, row) : this.build(row, derived ?? null);
    this.remove(row.id);
    const slot = this.slots.length;
    this.slots.push(doc);
    this.slotOf.set(row.id, slot);
    if (doc.read) this.reads += 1;
    this.post(doc, slot);
  }

  private post(doc: Doc, slot: number): void {
    doc.fields.forEach((ids, field) => {
      const lists = this.postings[field]!;
      for (const id of ids) {
        const posting = (lists[id] ??= { slots: new Int32Array(4), n: 0 });
        if (posting.n === posting.slots.length) {
          const grown = new Int32Array(posting.slots.length * 2);
          grown.set(posting.slots);
          posting.slots = grown;
        }
        posting.slots[posting.n++] = slot;
      }
    });
  }

  private build(row: CatalogRow, derived: Derived | null): Doc {
    const titles = [row.name];
    if (derived && fold(derived.title) !== fold(row.name)) titles.push(derived.title);
    const labels = derived?.labels ?? [];
    const labelTokens = labels.map((label) => spaced(tokensOf(label[0])));
    const kinds = derived?.kinds ?? [];
    return this.finish({
      id: row.id,
      row,
      read: derived !== null,
      titles,
      titleFolded: titles.map(fold),
      titleTokens: titles.map((title) => spaced(tokensOf(title))),
      labelFolded: NL + labels.map((label) => fold(label[0])).join(NL) + NL,
      labelTokens: NL + labelTokens.join(NL) + NL,
      labelRefs: labels.map(([text, elementId, room, detail]) => `${text}${SEP}${elementId}${SEP}${room}${SEP}${detail}`).join(NL),
      rooms: derived?.rooms ?? [],
      roomNames: derived?.roomNames ?? [],
      kinds,
      kindTokens: spaced(kinds.flatMap(tokensOf)),
      fields: [],
    });
  }

  /** The same document under a new row (a pin, a rename, new activity), keeping what was read. */
  private rebuilt(previous: Doc, row: CatalogRow): Doc {
    const titles = [row.name, ...previous.titles.slice(1).filter((title) => fold(title) !== fold(row.name))];
    return this.finish({ ...previous, row, titles, titleFolded: titles.map(fold), titleTokens: titles.map((title) => spaced(tokensOf(title))) });
  }

  private finish(doc: Doc): Doc {
    const byField: (readonly string[])[] = [];
    byField[TITLE] = doc.titleTokens.flatMap(words);
    byField[LABEL] = words(doc.labelTokens);
    byField[KIND] = words(doc.kindTokens);
    byField[CONTEXT] = doc.row.projectName ? tokensOf(doc.row.projectName) : [];
    doc.fields = byField.map((tokens) => Int32Array.from(new Set(tokens.map((token) => this.intern(token)))));
    return doc;
  }

  /** Indexes what was read from an entry already listed; one not listed (forgotten meanwhile) is left out. */
  putRead(id: string, derived: Derived): void {
    const doc = this.docOf(id);
    if (doc) this.put(doc.row, derived);
  }

  /**
   * Updates only the row (a pin, a rename, a new activity), keeping what was read. A row that is the
   * one held changes nothing: a listing sends every row again, and indexing each anew (its words
   * split and interned again, a dead slot left behind) was most of what a listing of ten thousand cost.
   */
  updateRow(row: CatalogRow): void {
    const held = this.docOf(row.id)?.row;
    if (held && held.name === row.name && held.project === row.project && held.projectName === row.projectName && held.pinned === row.pinned && held.archived === row.archived && held.activity === row.activity) return;
    this.put(row);
  }

  private docOf(id: string): Doc | undefined {
    const slot = this.slotOf.get(id);
    return slot === undefined ? undefined : this.slots[slot] ?? undefined;
  }

  remove(id: string): void {
    const slot = this.slotOf.get(id);
    if (slot === undefined) return;
    if (this.slots[slot]?.read) this.reads -= 1;
    this.slots[slot] = null;
    this.slotOf.delete(id);
    this.dead += 1;
    // Postings keep dead slots until a quarter of all slots are dead, then are rebuilt once.
    if (this.dead > 256 && this.dead * 4 > this.slots.length) this.compact();
  }

  private compact(): void {
    const live = this.slots.filter((doc): doc is Doc => doc !== null);
    this.slots.length = 0;
    this.slotOf.clear();
    this.dead = 0;
    for (const lists of this.postings) lists.length = 0;
    for (const doc of live) {
      const slot = this.slots.length;
      this.slots.push(doc);
      this.slotOf.set(doc.id, slot);
      this.post(doc, slot);
    }
  }

  /**
   * Marks, for one term and its other names, which slots hold it in each field: bit 1 by the term
   * itself, bit 2 by any of its names.
   */
  private mark(alternatives: readonly string[], into: Uint8Array[]): void {
    alternatives.forEach((term, i) => {
      const bit = i === 0 ? 3 : 2;
      for (const id of this.byFirst.get(term[0]!) ?? []) {
        if (!this.tokens[id]!.startsWith(term)) continue;
        for (let field = 0; field < FIELDS; field += 1) {
          const posting = this.postings[field]![id];
          if (!posting) continue;
          const marks = into[field]!;
          for (let i = 0; i < posting.n; i += 1) marks[posting.slots[i]!]! |= bit;
        }
      }
    });
  }

  /**
   * Diagrams that name the same parts as `id` (#288): exact names (folded), at least two shared,
   * found through the postings of each name's rarest word, so the work is bounded by how often the
   * names occur and not by the library's size. A name in more than `common` diagrams says nothing
   * about two of them and is left out. Same name is not same thing: callers say "names", never
   * "depends on".
   */
  related(id: string, options: { limit?: number; common?: number } = {}): RelatedResult[] {
    const doc = this.docOf(id);
    if (!doc || !doc.read) return [];
    const limit = options.limit ?? 8;
    const common = options.common ?? Math.max(25, Math.floor(this.size / 10));
    const refs = doc.labelRefs.split(NL);
    const folded = doc.labelFolded.split(NL).slice(1, -1);
    // Its own names (not details), each once, longest first, at most 40.
    const names = new Map<string, string>();
    folded.forEach((name, at) => {
      const ref = refs[at]?.split(SEP);
      if (ref?.[3] === '0' && name.length >= 3 && !names.has(name)) names.set(name, ref[0]!);
    });
    const mine = [...names.entries()].sort((a, b) => b[0].length - a[0].length || compareText(a[0], b[0])).slice(0, 40);
    const shared = new Map<number, string[]>();
    for (const [name, text] of mine) {
      const ids = tokensOf(name).map((token) => this.tokenIds.get(token)).filter((tokenId): tokenId is number => tokenId !== undefined);
      if (ids.length === 0) continue;
      const postings = ids.map((tokenId) => this.postings[LABEL]![tokenId]).filter((posting): posting is Posting => posting !== undefined);
      const rarest = postings.sort((a, b) => a.n - b.n)[0];
      if (!rarest) continue;
      const holders: number[] = [];
      for (let i = 0; i < rarest.n && holders.length <= common; i += 1) {
        const slot = rarest.slots[i]!;
        const other = this.slots[slot];
        if (!other || other.id === id || holders.includes(slot)) continue;
        if (other.labelFolded.includes(`${NL}${name}${NL}`)) holders.push(slot);
      }
      if (holders.length > common) continue;
      for (const slot of holders) {
        const list = shared.get(slot) ?? [];
        list.push(text);
        shared.set(slot, list);
      }
    }
    return [...shared.entries()]
      .filter(([, list]) => list.length >= 2)
      .map(([slot, list]) => ({ id: this.slots[slot]!.id, names: list.slice(0, 5), count: list.length }))
      .sort((a, b) => b.count - a.count || compareText(a.id, b.id))
      .slice(0, limit);
  }

  search(query: string, options: SearchOptions = {}): SearchResult {
    const wanted = wantedOf(query);
    if (wanted.length === 0) return { hits: [], total: 0 };
    const n = this.slots.length;
    // How many terms each slot holds in each field by the terms themselves (the last: in any
    // field), and how many by any name at all.
    const exact = Array.from({ length: FIELDS + 1 }, () => new Uint16Array(n));
    const named = new Uint16Array(n);
    for (const alternatives of wanted) {
      const marks = Array.from({ length: FIELDS }, () => new Uint8Array(n));
      this.mark(alternatives, marks);
      for (let slot = 0; slot < n; slot += 1) {
        let any = 0;
        for (let field = 0; field < FIELDS; field += 1) {
          const bits = marks[field]![slot]!;
          if (bits & 1) exact[field]![slot]! += 1;
          any |= bits;
        }
        if (any & 1) exact[FIELDS]![slot]! += 1;
        if (any) named[slot]! += 1;
      }
    }
    const terms = wanted.length;
    const whole = fold(query);
    const byTier: SearchHit[][] = TIERS.map(() => []);
    const into = (hit: SearchHit) => byTier[TIERS.indexOf(hit.tier)]!.push(hit);
    const labelled: Doc[] = [];
    let total = 0;
    for (let slot = 0; slot < n; slot += 1) {
      if (named[slot]! < terms) continue;
      const doc = this.slots[slot];
      if (!doc || (doc.row.archived && !options.archived)) continue;
      total += 1;
      const title = exact[TITLE]![slot] === terms ? this.titleHit(doc, whole, wanted) : null;
      if (title) into(title);
      else if (exact[LABEL]![slot] === terms) labelled.push(doc);
      else if (exact[KIND]![slot] === terms) into({ id: doc.id, tier: 'kind', text: doc.kinds.find((kind) => wanted.some((alternatives) => prefixIn(spaced(tokensOf(kind)), alternatives.slice(0, 1)) === 0)) ?? doc.titles[0]! });
      else if (exact[FIELDS]![slot] === terms) into({ id: doc.id, tier: 'across', text: doc.titles[0]! });
      else into(this.aliasHit(doc, wanted));
    }
    const limit = options.limit ?? 50;
    // Labels are weighed only when titles alone don't fill the page: a common word in ten thousand
    // diagrams' titles never makes every one of their labels be looked at.
    if (byTier[0]!.length + byTier[1]!.length + byTier[2]!.length < limit) {
      for (const doc of labelled) into(this.labelHit(doc, whole, wanted) ?? { id: doc.id, tier: 'across', text: doc.titles[0]! });
    }
    const hits: SearchHit[] = [];
    for (const tier of byTier) {
      if (hits.length >= limit) break;
      tier.sort((a, b) => this.order(a, b));
      hits.push(...tier.slice(0, limit - hits.length).map((hit) => this.resolve(hit)));
    }
    return { hits, total };
  }

  private titleHit(doc: Doc, whole: string, wanted: readonly (readonly string[])[]): SearchHit | null {
    const at = doc.titleFolded.indexOf(whole);
    if (at >= 0) return { id: doc.id, tier: 'title-exact', text: doc.titles[at]! };
    const prefix = doc.titleFolded.findIndex((title) => title.startsWith(whole));
    if (prefix >= 0) return { id: doc.id, tier: 'title-prefix', text: doc.titles[prefix]! };
    const all = doc.titleTokens.findIndex((tokens) => wanted.every((alternatives) => prefixIn(tokens, alternatives.slice(0, 1)) === 0));
    return all >= 0 ? { id: doc.id, tier: 'title-words', text: doc.titles[all]! } : null;
  }

  /**
   * The best label for a query: one that is the query, then one that starts with it, then one
   * holding every word. Each is one native search over a packed string; which label it was is
   * counted out only for the hits shown (`resolve`).
   */
  private labelHit(doc: Doc, whole: string, wanted: readonly (readonly string[])[]): LabelHit | null {
    const exact = doc.labelFolded.indexOf(`${NL}${whole}${NL}`);
    if (exact >= 0) return { id: doc.id, tier: 'label-exact', text: '', at: exact, in: 'folded' };
    const prefix = doc.labelFolded.indexOf(`${NL}${whole}`);
    if (prefix >= 0) return { id: doc.id, tier: 'label-prefix', text: '', at: prefix, in: 'folded' };
    // One term in the labels at all is one label holding it; more need one line holding them all.
    const at = wanted.length === 1 ? doc.labelTokens.indexOf(` ${wanted[0]![0]}`) : firstLineWithAll(doc.labelTokens, wanted);
    return at >= 0 ? { id: doc.id, tier: 'label-words', text: '', at, in: 'tokens' } : null;
  }

  /** A label hit's words and place, unpacked from its line. */
  private resolve(hit: SearchHit | LabelHit): SearchHit {
    if (!('at' in hit)) return hit;
    const doc = this.docOf(hit.id)!;
    const line = lineOf(hit.in === 'folded' ? doc.labelFolded : doc.labelTokens, hit.at);
    const [text = '', elementId, room, detail] = lineAt(doc.labelRefs, line).split(SEP);
    return { id: hit.id, tier: hit.tier, text, elementId, room: doc.rooms[Number(room)] ?? [], roomName: doc.roomNames[Number(room)] ?? '', detail: detail === '1' };
  }

  private aliasHit(doc: Doc, wanted: readonly (readonly string[])[]): SearchHit {
    const has = (name: string) => doc.titleTokens.some((tokens) => tokens.includes(` ${name}`)) || doc.labelTokens.includes(` ${name}`) || doc.kindTokens.includes(` ${name}`);
    return { id: doc.id, tier: 'alias', text: doc.titles[0]!, alias: wanted.flatMap((alternatives) => alternatives.slice(1)).find(has) };
  }

  private order(a: SearchHit, b: SearchHit): number {
    const da = this.docOf(a.id)!;
    const db = this.docOf(b.id)!;
    const pinned = (db.row.pinned !== undefined ? 1 : 0) - (da.row.pinned !== undefined ? 1 : 0);
    if (pinned !== 0) return pinned;
    if (db.row.activity !== da.row.activity) return db.row.activity - da.row.activity;
    return compareText(da.titleFolded[0]!, db.titleFolded[0]!) || compareText(a.id, b.id);
  }
}

/** Line `k` of `labelRefs` (no leading newline), counting from 0. */
function lineAt(packed: string, k: number): string {
  let start = 0;
  for (let i = 0; i < k; i += 1) {
    start = packed.indexOf(NL, start) + 1;
    if (start === 0) return '';
  }
  const end = packed.indexOf(NL, start);
  return packed.slice(start, end < 0 ? undefined : end);
}

/** Which line of a `\n…\n…\n` string, counted from 0, the character at `at` is on. */
function lineOf(packed: string, at: number): number {
  let line = -1;
  for (let i = packed.indexOf(NL); i >= 0 && i <= at; i = packed.indexOf(NL, i + 1)) line += 1;
  return line;
}

/** Where in `\n a b \n c d \n` the first line holding every term itself is, or -1. */
function firstLineWithAll(packed: string, wanted: readonly (readonly string[])[]): number {
  const first = ` ${wanted[0]![0]}`;
  for (let at = packed.indexOf(first); at >= 0; at = packed.indexOf(first, at + 1)) {
    const start = packed.lastIndexOf(NL, at);
    const line = packed.slice(start, packed.indexOf(NL, at));
    if (wanted.every((alternatives) => line.includes(` ${alternatives[0]}`))) return at;
  }
  return -1;
}
