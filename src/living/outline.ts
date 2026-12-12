/**
 * Two readings of one source with no diagram between them: what reads differently among the parts
 * of a system, and between them.
 *
 * `drift.ts` answers for a diagram, and says only what touches something drawn. Where nothing is
 * drawn, this answers for the level a person is shown first and no deeper: the applications, what
 * they talk to, their channels, brokers and stores (`PARTS`), and the relationships between those.
 * How an application is organised inside (its modules, where requests come in, its components) is
 * detail of a drawing someone chose to make, and is never said here: measured on other people's
 * pull requests, that detail was most of what a reviewer had no use for.
 *
 * The rules are the comparison's (`discovery/diff.ts`) and drift's own:
 *
 * 1. "New" and "no longer found" are said only of what both readings read to the end. Anything
 *    else is counted as not compared, and never listed as either.
 * 2. A part that is gone and one that is new are one part that moved under drift's pairing
 *    (`pairFacts`), or when they are the one part of that reader, kind and name on each side. A
 *    move says nothing; a move that reads under another name says the name.
 * 3. A relationship is what it joins, however many places declare it: new only when nothing in the
 *    earlier reading joined those two parts that way, no longer found only when nothing in the
 *    later one does. The same two parts joined another way read differently, in one line.
 * 4. A part is said on its own only where no relationship said here names it, or one of its kind
 *    and name: two readers that each found a service are one service to whoever reads the line.
 *
 * Pure: the same two readings give the same lines in the same order. The sentences are the change
 * records' (`words.ts`), so they are held to the same words.
 */

import type { Fact, FactKind, Link, LinkKind, Ref, Snapshot } from '../discovery/contract';
import { compareSnapshots, type Compared } from '../discovery/diff';
import { exactMoves, pairFacts } from './drift';
import type { IdentitySignal } from './contract';
import { SEMANTIC_OF } from './shapes';
import { say } from './words';

/** The parts of a system: what runs, and what it talks to and through. Never what is inside one. */
export const PARTS: readonly FactKind[] = ['application', 'client', 'channel', 'broker', 'store', 'external'];

export const OUTLINE_KINDS = ['link-new', 'link-gone', 'link-changed', 'part-new', 'part-gone', 'part-renamed', 'part-changed'] as const;
export type OutlineKind = (typeof OUTLINE_KINDS)[number];

/** Lines kept; past it they are counted (`more`). */
export const OUTLINE_LINES = 200;

export interface OutlineLine {
  kind: OutlineKind;
  /** `potential`: it rests on a pairing by relationships alone, on several places it may be, or on a reader that changed. */
  certainty: 'confirmed' | 'potential';
  /** One sentence, in the words of `words.ts`. */
  says: string;
  /** Where it was read: in the later reading, or the earlier one's where nothing is later. */
  refs: readonly Ref[];
}

export interface Outline {
  /** Relationships first, then parts no relationship here names; each in the order of its sentence. */
  lines: OutlineLine[];
  /** Lines past `OUTLINE_LINES`. */
  more: number;
  /**
   * Parts and relationships that could not be compared, each as the files it was read from: never
   * said new, never said gone. Whoever holds the files can tell which of them a change touched.
   */
  uncompared: readonly (readonly string[])[];
  /** The parts each reading found. None in either means there was nothing of this kind to compare. */
  parts: { before: number; now: number };
  /** What limits the comparison as a whole, as sentences (`Comparison.notes`). */
  notes: readonly string[];
}

export interface OutlineInput {
  baseline: Snapshot;
  current: Snapshot;
  /** The tokens of the files each reading rests on, when there are any: a file that moved with its bytes pairs what was read from it. */
  files?: { before: readonly (readonly [string, string])[]; now: readonly (readonly [string, string])[] };
}

const technologyOf = (fact: Fact): string | undefined => (typeof fact.attrs?.technology === 'string' ? fact.attrs.technology : undefined);
const nameKey = (fact: Fact): string => `${fact.by}\u0000${fact.kind}\u0000${fact.name}`;
const KIND_ORDER = new Map(OUTLINE_KINDS.map((kind, index) => [kind, index]));

interface Relationship {
  from: string;
  kind: LinkKind;
  to: string;
  /** Every link that declares it, as the comparison stands each. */
  links: Compared<Link>[];
}

export function outlineOf(input: OutlineInput): Outline {
  const { baseline, current } = input;
  const source = current.source.name;
  const comparison = compareSnapshots(baseline, current);
  const factsBefore = new Map(baseline.facts.map((fact) => [fact.id, fact]));
  const factsNow = new Map(current.facts.map((fact) => [fact.id, fact]));
  const isPart = (fact: Fact | undefined): fact is Fact => fact !== undefined && PARTS.includes(fact.kind);

  /* ------------------------------------------------------------ what moved -- */

  const gone = comparison.facts.filter((item) => item.standing === 'gone').map((item) => item.before!);
  const fresh = comparison.facts.filter((item) => item.standing === 'new').map((item) => item.after!);
  const { pairs, open } = pairFacts(gone, fresh, baseline, current, exactMoves(input.files?.before, input.files?.now));
  const moved = new Map<string, { to: string; because?: IdentitySignal }>(pairs);
  const arrived = new Set([...pairs.values()].map((pair) => pair.to));

  // The one part of that reader, kind and name on each side is the same part, read under another id.
  const named = (facts: readonly Fact[]): Map<string, Fact[]> => {
    const by = new Map<string, Fact[]>();
    for (const fact of facts) if (isPart(fact)) by.set(nameKey(fact), [...(by.get(nameKey(fact)) ?? []), fact]);
    return by;
  };
  const namedBefore = named(baseline.facts);
  const namedNow = named(current.facts);
  const freshIds = new Set(fresh.map((fact) => fact.id));
  for (const fact of gone) {
    if (!isPart(fact) || moved.has(fact.id) || open.has(fact.id)) continue;
    const was = namedBefore.get(nameKey(fact)) ?? [];
    const is = namedNow.get(nameKey(fact)) ?? [];
    const target = is[0];
    if (was.length !== 1 || is.length !== 1 || !target || arrived.has(target.id) || !freshIds.has(target.id)) continue;
    moved.set(fact.id, { to: target.id });
    arrived.add(target.id);
  }
  const mapId = (id: string): string => moved.get(id)?.to ?? id;

  const said: (OutlineLine & { names: readonly string[] })[] = [];
  const certaintyOf = (reader: boolean, base: OutlineLine['certainty'] = 'confirmed'): OutlineLine['certainty'] => (reader ? 'potential' : base);
  const uncompared: string[][] = [];
  const notCompared = (items: readonly (Fact | Link | undefined)[]): void => {
    uncompared.push([...new Set(items.flatMap((item) => (item ? item.refs.map((ref) => ref.path) : [])))].sort());
  };

  /* --------------------------------------------------------- relationships -- */

  const standings = new Map(comparison.links.map((item) => [item.id, item]));
  const relationships = (links: readonly Link[], facts: ReadonlyMap<string, Fact>, map: (id: string) => string): Map<string, Relationship> => {
    const out = new Map<string, Relationship>();
    for (const link of links) {
      if (SEMANTIC_OF[link.kind] === undefined || typeof link.to !== 'string') continue;
      if (!isPart(facts.get(link.from)) || !isPart(facts.get(link.to))) continue;
      const from = map(link.from);
      const to = map(link.to);
      const key = `${from}\u0000${link.kind}\u0000${to}`;
      const held = out.get(key) ?? { from, kind: link.kind, to, links: [] };
      held.links.push(standings.get(link.id)!);
      out.set(key, held);
    }
    return out;
  };
  const before = relationships(baseline.links, factsBefore, mapId);
  const now = relationships(current.links, factsNow, (id) => id);

  /** The relationships only one reading has, where every link that declares one was compared. */
  const onlyIn = (mine: ReadonlyMap<string, Relationship>, other: ReadonlyMap<string, Relationship>, standing: 'new' | 'gone'): Relationship[] => {
    const out: Relationship[] = [];
    for (const [key, relationship] of [...mine].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (other.has(key)) continue;
      if (relationship.links.every((item) => item.standing === standing)) out.push(relationship);
      else if (relationship.links.some((item) => item.standing === 'inconclusive')) notCompared(relationship.links.flatMap((item) => [item.before, item.after]));
    }
    return out;
  };
  const linksNew = onlyIn(now, before, 'new');
  const linksGone = onlyIn(before, now, 'gone');
  const endsOf = (relationship: Relationship): string => `${relationship.from}\u0000${relationship.to}`;
  const count = (list: readonly Relationship[]): Map<string, number> => {
    const by = new Map<string, number>();
    for (const relationship of list) by.set(endsOf(relationship), (by.get(endsOf(relationship)) ?? 0) + 1);
    return by;
  };
  const newBetween = count(linksNew);
  const goneBetween = count(linksGone);
  /** The two ends joined one way before and one other way now: one relationship that reads differently. */
  const reread = (relationship: Relationship): boolean => newBetween.get(endsOf(relationship)) === 1 && goneBetween.get(endsOf(relationship)) === 1;
  const first = (relationship: Relationship, side: 'before' | 'after'): Link => relationship.links.map((item) => item[side]!).sort((a, b) => (a.id < b.id ? -1 : 1))[0]!;
  const byReader = (relationship: Relationship): boolean => relationship.links.some((item) => item.reader === true);
  const nameOf = (id: string, facts: ReadonlyMap<string, Fact>): string => facts.get(id)?.name ?? id;

  for (const relationship of linksNew) {
    const link = first(relationship, 'after') as Link & { to: string };
    if (reread(relationship)) {
      const was = linksGone.find((other) => endsOf(other) === endsOf(relationship))!;
      said.push({
        kind: 'link-changed',
        certainty: certaintyOf(byReader(relationship) || byReader(was)),
        says: say.linkMeaning(nameOf(link.from, factsNow), was.kind, relationship.kind, nameOf(link.to, factsNow), source),
        refs: link.refs,
        names: [link.from, link.to],
      });
      continue;
    }
    said.push({ kind: 'link-new', certainty: certaintyOf(byReader(relationship)), says: say.linkNew(nameOf(link.from, factsNow), link.kind, nameOf(link.to, factsNow), source), refs: link.refs, names: [link.from, link.to] });
  }
  for (const relationship of linksGone) {
    if (reread(relationship)) continue;
    const link = first(relationship, 'before') as Link & { to: string };
    said.push({ kind: 'link-gone', certainty: certaintyOf(byReader(relationship)), says: say.linkGone(nameOf(link.from, factsBefore), link.kind, nameOf(link.to, factsBefore), source), refs: link.refs, names: [link.from, link.to] });
  }

  /* ----------------------------------------------------------------- parts -- */

  /** A part read both times, maybe under another id: said only where its name or its technology reads differently. */
  const compareOne = (was: Fact, is: Fact, reader: boolean, because?: IdentitySignal): void => {
    const base = because === 'same-relations' ? 'potential' : 'confirmed';
    if (was.name !== is.name) {
      const renamed = because === 'same-relations';
      said.push({ kind: 'part-renamed', certainty: certaintyOf(reader, base), says: renamed ? say.renamed(was.name, is.name, source) : say.named(was.name, is.name, source), refs: is.refs, names: [] });
    } else if (technologyOf(was) !== technologyOf(is)) {
      said.push({ kind: 'part-changed', certainty: certaintyOf(reader, base), says: say.technology(is.name, technologyOf(was), technologyOf(is), source), refs: is.refs, names: [] });
    }
  };
  const inLine = new Set(said.flatMap((line) => line.names));
  const kindAndName = (fact: Fact): string => `${fact.kind}\u0000${fact.name}`;
  const namedInLine = new Set([...inLine].flatMap((id) => [factsNow.get(id), factsBefore.get(id)]).flatMap((fact) => (fact ? [kindAndName(fact)] : [])));
  const inALine = (fact: Fact): boolean => inLine.has(fact.id) || namedInLine.has(kindAndName(fact));

  for (const compared of comparison.facts) {
    const was = compared.before;
    const is = compared.after;
    if (!isPart(is ?? was)) continue;
    const reader = compared.reader === true;
    if (compared.standing === 'same') continue;
    if (compared.standing === 'inconclusive') {
      notCompared([was, is]);
    } else if (compared.standing === 'changed') {
      compareOne(was!, is!, reader);
    } else if (compared.standing === 'gone') {
      const pair = moved.get(was!.id);
      if (pair) {
        compareOne(was!, factsNow.get(pair.to)!, reader, pair.because);
        continue;
      }
      const candidates = open.get(was!.id);
      if (candidates) {
        said.push({ kind: 'part-gone', certainty: 'potential', says: say.mayNowBeOneOf(was!.name, candidates.length), refs: candidates.flatMap((id) => factsNow.get(id)!.refs).slice(0, 8), names: [] });
        continue;
      }
      // Still read under that name, by that reader: nothing of it is said to be gone.
      if ((namedNow.get(nameKey(was!)) ?? []).length > 0 || inALine(was!)) continue;
      said.push({ kind: 'part-gone', certainty: certaintyOf(reader), says: say.partGone(was!.name, source), refs: was!.refs, names: [] });
    } else {
      if (arrived.has(is!.id) || inALine(is!)) continue;
      // Already read under that name, by that reader: nothing of it is said to be new.
      if ((namedBefore.get(nameKey(is!)) ?? []).length > 0) continue;
      said.push({ kind: 'part-new', certainty: certaintyOf(reader), says: say.partNew(is!.name, source), refs: is!.refs, names: [] });
    }
  }

  said.sort((a, b) => KIND_ORDER.get(a.kind)! - KIND_ORDER.get(b.kind)! || (a.says < b.says ? -1 : a.says > b.says ? 1 : 0));
  // Two declarations that come to one sentence are said once.
  const lines: OutlineLine[] = [];
  const seen = new Set<string>();
  for (const { names: _names, ...line } of said) {
    if (seen.has(line.says)) continue;
    seen.add(line.says);
    lines.push(line);
  }
  return {
    lines: lines.slice(0, OUTLINE_LINES),
    more: Math.max(0, lines.length - OUTLINE_LINES),
    uncompared,
    parts: { before: baseline.facts.filter(isPart).length, now: current.facts.filter(isPart).length },
    notes: comparison.notes,
  };
}
