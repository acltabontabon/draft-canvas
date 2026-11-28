/**
 * Two snapshots of one source, held against each other.
 *
 * The rule, for each fact and each link on its own:
 *
 * 1. It is compared only when both runs could have read it: the two snapshots are of the same
 *    source, the provider that read it ran both times, and every file it was read from is inside
 *    the scope of both runs.
 * 2. And only when both runs did read it: each of those files has a conclusive unit on both sides.
 *    Where the finding is, its file must be `scanned`. Where it is not, its file must be `scanned`
 *    (read to its end, and the finding is not in it) or `absent` (gone, said against an earlier
 *    snapshot under a complete listing); for the earlier run alone, a file with no unit under a
 *    complete listing was not there to read.
 * 3. Then: in both and reading the same is `same`; in both and reading differently is `changed`;
 *    only in the later is `new`; only in the earlier is `gone`, said "no longer found". What a fact
 *    is part of (`within`) counts as a difference only when the fact it is part of was itself read
 *    both times: a parent whose file could not be read one time has not gone anywhere.
 * 4. Everything else is `inconclusive`, said "not read this time", with why. It is never guessed.
 *
 * So `gone` needs: found before, and now either its file was read to its end and it is not there
 * (the file changed), or its file is `absent` under a complete listing (the file is gone). A later
 * run that was not handed the earlier snapshot has no unit for a file that is gone, and cannot say.
 *
 * None of the words is a judgement. A fact can also read differently because the reader changed:
 * when a provider's version differs between the two snapshots the comparison says so
 * (`reader: 'changed'`), and marks every difference in that provider's findings as possibly the
 * reader's doing.
 */

import { canonicalSnapshot, type Fact, type Link, type Ref, type Snapshot, type Unit } from './contract';
import { inScope } from './reader';

export const COMPARISON_SCHEMA = 'draftcanvas.discovery-compare/1';

/** `gone` is said "no longer found": it was read before, the same file was read to its end now, and it is not there. */
export const STANDINGS = ['new', 'gone', 'changed', 'same', 'inconclusive'] as const;
export type Standing = (typeof STANDINGS)[number];

/** The words a person reads for each standing. Nothing here says removed, broken or wrong. */
export const STANDING_WORDS: Readonly<Record<Standing, string>> = {
  new: 'new',
  gone: 'no longer found',
  changed: 'changed',
  same: 'same',
  inconclusive: 'not read this time',
};

export interface Compared<T> {
  id: string;
  standing: Standing;
  before?: T;
  after?: T;
  /** Only where it was read differs (a line moved): the fact itself reads the same. */
  moved?: true;
  /** Its provider's version differs between the two snapshots, so the difference may be the reader's. */
  reader?: true;
  /** Why the answer is open, for `inconclusive`. */
  why?: string;
}

export interface Comparison {
  schema: typeof COMPARISON_SCHEMA;
  before: { source: { id: string; name: string }; scope: string; content: string; complete: boolean };
  after: { source: { id: string; name: string }; scope: string; content: string; complete: boolean };
  /** `different`: the two snapshots are of two sources, and nothing in one says anything about the other. */
  source: 'same' | 'different';
  /** `changed`: the runs read different parts of the source. What both could have read is still compared. */
  scope: 'same' | 'changed';
  /** Whether the same providers ran, whatever their versions. What a provider that ran both times found is still compared. */
  providers: 'same' | 'changed';
  /** `changed`: a provider that ran both times has a different version. The ids, in `readers`. */
  reader: 'same' | 'changed';
  readers: string[];
  /** Whether every fact and link could be compared: nothing is `inconclusive`. */
  conclusive: boolean;
  facts: Compared<Fact>[];
  links: Compared<Link>[];
  counts: { facts: Record<Standing, number>; links: Record<Standing, number> };
  /** What limits the comparison, as sentences. */
  notes: string[];
}

function unitStates(snapshot: Snapshot): Map<string, Unit['state']> {
  return new Map(snapshot.units.map((unit) => [`${unit.path}\u0000${unit.provider}`, unit.state]));
}

/** A finding as it is compared: without its id, without the lines it was read on, and with what it is part of only where that can be told. */
function meaning(item: Fact | Link, lines: boolean, part = true): string {
  const { id: _id, refs, ...rest } = item;
  if (!part && 'within' in rest) delete (rest as { within?: string }).within;
  return JSON.stringify({ ...rest, refs: refs.map((ref: Ref) => (lines ? ref : { path: ref.path, ...(ref.symbol === undefined ? {} : { symbol: ref.symbol }) })) });
}

const WHY = {
  sources: 'The snapshots are of different sources.',
  reader: 'Its reader was not used in one of the reads.',
  scope: 'It was read from outside what one of the reads covered.',
  unread: 'A file it was read from was not read to its end in one of the reads.',
  unlisted: 'The earlier read did not list every file, and has no record of a file it was read from.',
  unknown: 'The later read has no record of a file it was read from. Hand it the earlier snapshot, and it can say whether the file is still there.',
} as const;

export function compareSnapshots(earlier: Snapshot, later: Snapshot): Comparison {
  const before = canonicalSnapshot(earlier);
  const after = canonicalSnapshot(later);
  const sameSource = before.source.id === after.source.id;
  const sameScope = before.scope === after.scope;
  const versions = (snapshot: Snapshot) => new Map(snapshot.providers.map((provider) => [provider.id, provider.version]));
  const was = versions(before);
  const now = versions(after);
  const sameProviders = was.size === now.size && [...was.keys()].every((id) => now.has(id));
  const readers = [...was.keys()].filter((id) => now.has(id) && now.get(id) !== was.get(id)).sort();

  const notes: string[] = [];
  if (!sameSource) notes.push('These are snapshots of two different sources. Nothing in one says anything about the other.');
  if (sameSource && !sameScope) notes.push('The two reads covered different parts of the source. Only what is inside both is compared.');
  if (sameSource && !sameProviders) notes.push('The two reads did not use the same readers. Only what a reader used both times found is compared.');
  if (!before.listing.complete) notes.push('The earlier read did not list every file.');
  if (!after.listing.complete) notes.push('The later read did not list every file.');
  if (readers.length > 0) notes.push(`The reader changed between the two reads (${readers.join(', ')}). A difference in what it found may come from the reader, not from the source.`);

  const statesBefore = unitStates(before);
  const statesAfter = unitStates(after);

  /** Why `item` cannot be compared, or `undefined` when it can. `a` is it in the earlier run, `b` in the later. */
  const open = (a: Fact | Link | undefined, b: Fact | Link | undefined): string | undefined => {
    if (!sameSource) return WHY.sources;
    const by = (a ?? b)!.by;
    if (!was.has(by) || !now.has(by)) return WHY.reader;
    const paths = new Set([...(a?.refs ?? []), ...(b?.refs ?? [])].map((ref) => ref.path));
    for (const path of paths) if (!inScope(path, before.scope) || !inScope(path, after.scope)) return WHY.scope;
    const foundBefore = new Set((a?.refs ?? []).map((ref) => ref.path));
    const foundAfter = new Set((b?.refs ?? []).map((ref) => ref.path));
    for (const path of paths) {
      const earlierState = statesBefore.get(`${path}\u0000${by}`);
      const laterState = statesAfter.get(`${path}\u0000${by}`);
      // Where the finding is, its file was read to its end. Where it is not, the file was read to
      // its end without it, or was not there.
      if (foundBefore.has(path) ? earlierState !== 'scanned' : earlierState !== 'scanned' && earlierState !== 'absent') {
        if (earlierState !== undefined || foundBefore.has(path)) return WHY.unread;
        if (!before.listing.complete) return WHY.unlisted;
      }
      if (foundAfter.has(path) ? laterState !== 'scanned' : laterState !== 'scanned' && laterState !== 'absent') return laterState === undefined ? WHY.unknown : WHY.unread;
    }
    return undefined;
  };

  const factsBefore = new Map(before.facts.map((fact) => [fact.id, fact]));
  const factsAfter = new Map(after.facts.map((fact) => [fact.id, fact]));
  /**
   * Whether what `a` and `b` are part of can be compared: every fact either names as its parent
   * was read to its end in both runs. A parent that is in neither snapshot was read in neither.
   */
  const partKnown = (a: Fact | Link, b: Fact | Link): boolean => {
    const parents = [(a as Fact).within, (b as Fact).within].filter((id): id is string => typeof id === 'string');
    return parents.every((id) => {
      const parent = factsBefore.get(id) ?? factsAfter.get(id);
      return parent !== undefined && parent.refs.every((ref) => statesBefore.get(`${ref.path}\u0000${parent.by}`) === 'scanned' && statesAfter.get(`${ref.path}\u0000${parent.by}`) === 'scanned');
    });
  };

  const compared = <T extends Fact | Link>(left: readonly T[], right: readonly T[]): Compared<T>[] => {
    const earlierById = new Map(left.map((item) => [item.id, item]));
    const laterById = new Map(right.map((item) => [item.id, item]));
    const ids = [...new Set([...earlierById.keys(), ...laterById.keys()])].sort();
    return ids.map((id) => {
      const a = earlierById.get(id);
      const b = laterById.get(id);
      const base = { id, ...(a ? { before: a } : {}), ...(b ? { after: b } : {}) };
      const why = open(a, b);
      if (why) return { ...base, standing: 'inconclusive' as const, why };
      const byReader = readers.includes((a ?? b)!.by) ? { reader: true as const } : {};
      if (a && b) {
        const part = partKnown(a, b);
        if (meaning(a, true, part) === meaning(b, true, part)) return { ...base, standing: 'same' as const };
        if (meaning(a, false, part) === meaning(b, false, part)) return { ...base, standing: 'same' as const, moved: true as const };
        return { ...base, standing: 'changed' as const, ...byReader };
      }
      return { ...base, standing: a ? ('gone' as const) : ('new' as const), ...byReader };
    });
  };

  const facts = compared(before.facts, after.facts);
  const links = compared(before.links, after.links);
  const count = (items: readonly Compared<unknown>[]): Record<Standing, number> => {
    const counts: Record<Standing, number> = { new: 0, gone: 0, changed: 0, same: 0, inconclusive: 0 };
    for (const item of items) counts[item.standing] += 1;
    return counts;
  };
  const side = (snapshot: Snapshot) => ({ source: { ...snapshot.source }, scope: snapshot.scope, content: snapshot.revision.content, complete: snapshot.listing.complete });
  const counts = { facts: count(facts), links: count(links) };

  return {
    schema: COMPARISON_SCHEMA,
    before: side(before),
    after: side(after),
    source: sameSource ? 'same' : 'different',
    scope: sameScope ? 'same' : 'changed',
    providers: sameProviders ? 'same' : 'changed',
    reader: readers.length > 0 ? 'changed' : 'same',
    readers,
    conclusive: sameSource && counts.facts.inconclusive === 0 && counts.links.inconclusive === 0,
    facts,
    links,
    counts,
    notes,
  };
}

/** How a sentence names a fact or the two ends of a link. */
function named(item: Fact | Link, facts: ReadonlyMap<string, Fact>): string {
  if ('name' in item) return `${item.kind} "${item.name}"`;
  const end = (id: string | { unresolved: string }) => (typeof id === 'string' ? `"${facts.get(id)?.name ?? id}"` : `"${id.unresolved}" (not resolved)`);
  return `${end(item.from)} ${item.kind} ${end(item.to)}`;
}

/**
 * The comparison as lines of text, in the words of `STANDING_WORDS`. What is the same is counted
 * and not listed.
 */
export function comparisonText(comparison: Comparison): string[] {
  const lines: string[] = [];
  const facts = new Map<string, Fact>();
  for (const item of comparison.facts) {
    if (item.before) facts.set(item.id, item.before);
    if (item.after) facts.set(item.id, item.after);
  }
  const { facts: f, links: l } = comparison.counts;
  const total = (counts: Record<Standing, number>) => `${counts.new} new, ${counts.gone} no longer found, ${counts.changed} changed, ${counts.same} the same, ${counts.inconclusive} not read this time`;
  lines.push(`Facts: ${total(f)}.`, `Links: ${total(l)}.`);
  for (const note of comparison.notes) lines.push(note);
  // Why each open answer is open, said once for all that share the reason.
  const reasons = new Map<string, number>();
  for (const item of [...comparison.facts, ...comparison.links]) if (item.standing === 'inconclusive' && item.why) reasons.set(item.why, (reasons.get(item.why) ?? 0) + 1);
  for (const [why, count] of reasons) lines.push(`${count} not read this time: ${why}`);
  // In the order a person would look them up: by file, then down the file, a fact before the links from it.
  const at = (item: Compared<Fact | Link>) => (item.after ?? item.before)!.refs[0];
  const listed = [...comparison.facts, ...comparison.links]
    .filter((item) => item.standing !== 'same')
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const [x, y] = [at(a.item), at(b.item)];
      return (x?.path ?? '') < (y?.path ?? '') ? -1 : (x?.path ?? '') > (y?.path ?? '') ? 1 : (x?.line ?? 0) - (y?.line ?? 0) || a.index - b.index;
    })
    .map(({ item }) => item);
  if (listed.length > 0) lines.push('');
  for (const standing of ['new', 'gone', 'changed', 'inconclusive'] as const) {
    for (const item of listed) {
      if (item.standing !== standing) continue;
      const shown = (item.after ?? item.before)!;
      const where = shown.refs[0] ? `  ${shown.refs[0].path}${shown.refs[0].line ? `:${shown.refs[0].line}` : ''}` : '';
      const reader = item.reader ? '  (the reader changed: this may not be a change in the source)' : '';
      lines.push(`${STANDING_WORDS[standing].padEnd(17)} ${named(shown, facts)}${where}${reader}`);
    }
  }
  return lines;
}
