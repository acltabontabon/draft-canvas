/**
 * One run of discovery: the providers it was given, over the reader it was given, into a snapshot.
 *
 * The run owns everything a provider could otherwise get wrong by accident. It lists once and hands
 * every provider the same listing. It is the only thing that reads: a provider asks through
 * `ProviderContext.read`, which stops at the scope, at the work budget and at a cancellation, and
 * remembers what was read so the snapshot can say exactly which files its findings rest on.
 *
 * And it keeps the account of units itself. Every file a provider chose gets a unit, whatever the
 * provider goes on to do: read to its end and reported as such is `scanned`; anything a provider
 * read and said nothing of, or was handed and never read, is `not-scanned`, never silently
 * missing; a file past the provider's limit for one run is `skipped` by the run. A provider that
 * forgets a file therefore cannot make a later comparison say something is no longer there.
 *
 * A provider's sentences (`why`, a unit's `reason`) are taken only when they were made by the
 * `because` this run handed it: one of the sentences its reader declared, around identifiers that
 * were sanitized. Any other string in their place is refused, with the fact it came on.
 *
 * What comes out holds together the way `parseSnapshot` asks: a fact or a link is kept only when
 * every file it was read from ends with a unit that says the file was read, and no more units are
 * made than a snapshot holds, so nothing is cut after the fact.
 *
 * Nothing here depends on a clock or on the order a file system lists things in: the same files,
 * providers and budget give the same snapshot, apart from `taken`. The budget counts work (files
 * and their size), never time, so a slow machine reads exactly what a fast one does.
 */

import { cleanSourceName } from '../document/sources';
import { hmacSha256Hex, sha256Hex } from '../lib/sha256';
import {
  canonicalSnapshot,
  checkedFact,
  checkedLink,
  checkedPath,
  checkedSourceId,
  COMMIT,
  DISCOVERY_LIMITS,
  DISCOVERY_SCHEMA,
  factId,
  linkId,
  READ_STATES,
  type CheckContext,
  type FactKind,
  type Fact,
  type Link,
  type LinkKind,
  type Origin,
  type Ref,
  type Resolution,
  type Said,
  type Snapshot,
  type Unit,
  type UnitState,
} from './contract';
import { normalizeRepoPath, normalizeScope, REPO_LIMITS, scopedReader, type ReadResult, type RepoListing, type RepoReader } from './reader';
import { HIDDEN_IN_PATH, SANITIZE, type Kept, type Sanitize } from './sanitize';
import { declareReader, RUN_SENTENCES, type ReaderDeclaration } from './sentences';

/** What a provider is told when it asks for a file: the file, why it was not read, or that the run has stopped. */
export type ProviderRead = ReadResult | { status: 'stopped'; why: 'budget' | 'cancelled' };

/** A fact as a provider reports it: the run gives it its id and says who read it. */
export interface FoundFact {
  kind: FactKind;
  /** What tells this fact from every other of its kind this provider reports: stable while the thing it names is. */
  key: string;
  name: Kept;
  origin: Origin;
  resolution?: Resolution;
  /** The id of the fact this one is part of (`ProviderContext.factId`). */
  within?: string;
  refs: FoundRef[];
  attrs?: Record<string, Kept | number | boolean>;
  why?: Said;
}

/** Where a provider read something: one of its files, and the sanitized name of what is there. */
export interface FoundRef {
  path: string;
  line?: number;
  symbol?: Kept;
}

export interface FoundLink {
  kind: LinkKind;
  from: string;
  to: string | { unresolved: Kept };
  origin: Origin;
  resolution?: Resolution;
  refs: FoundRef[];
  why?: Said;
  /** Only when two links of one kind join the same two ends and are not the same link. */
  key?: string;
}

/**
 * What a provider says of a file it read. `scanned` is "read to its end and understood", and has to
 * be said: a file read and not reported on is not taken as understood.
 */
export interface FoundUnit {
  path: string;
  state: Extract<UnitState, 'scanned' | 'skipped' | 'unsupported' | 'unresolved'>;
  reason?: Said;
}

/**
 * Makes a sentence: `because('product', technology)` writes the sentence the provider's reader
 * declared under `product`, with `technology` in its place. The words were declared up front
 * (`declareReader`); what goes in a place is an identifier a sanitizer let through, or a count.
 * The only way a provider gets a `Said`: there is no way to hand it words of one's own.
 */
export type Because = (sentence: string, ...identifiers: readonly (Kept | number)[]) => Said;

export interface ProviderContext {
  /** The files this provider chose (`Provider.select`), in the order it chose them, up to its limit. */
  files: readonly string[];
  /** Every file of the scope, for a provider that needs to know what sits beside what. */
  listing: Readonly<RepoListing>;
  /** What the person calls the source, when it can be kept as a name. Their word, not the source's. */
  source: { name: Kept | null };
  /** Reads one of `files`. Anything else is answered `outside`. */
  read(path: string): Promise<ProviderRead>;
  /** Spends work beyond what a read costs. `false` when the budget is gone: stop, and return what there is. */
  charge(units: number): boolean;
  /** Raised when the person stopped the run. `read` checks it; a provider doing long work checks it too. */
  signal: AbortSignal;
  /** The only way a string from the source is kept. */
  sanitize: Sanitize;
  /** The only way a sentence is made. */
  because: Because;
  /** The id a fact of this provider will have, for `within` and for the ends of a link. */
  factId(kind: FactKind, key: string): string;
}

export interface ProviderResult {
  facts: FoundFact[];
  links: FoundLink[];
  units: FoundUnit[];
}

export interface Provider {
  /** Lower case, short: `compose`. With `version`, what evidence names as having read it. */
  id: string;
  /** Raised whenever the same source could read differently: a comparison says so. */
  version: number;
  /** The files it means to read, out of the listing, in the order to read them. No reading, no waiting: names only. */
  select(paths: readonly string[]): string[];
  /** The most of them it reads in one run. The run marks the rest as skipped; the provider never sees them. */
  limit?: number;
  /**
   * The declaration of this reader: its id, its version, and every sentence it can write
   * (`declareReader`, once, in `sentences.ts` for a reader that ships). A provider without one
   * writes no sentence.
   */
  reader?: ReaderDeclaration;
  discover(context: ProviderContext): Promise<ProviderResult>;
}

/** Work a run may do before it stops: one unit a file, one more for every `BYTES_PER_UNIT` of it. */
export const DEFAULT_BUDGET = 20_000;
const BYTES_PER_UNIT = 4096;

export interface DiscoverOptions {
  source: { id: string; name: string };
  /** A folder of the source to keep to; `''` or absent for all of it. */
  scope?: string;
  providers: readonly Provider[];
  /** Units of work (`DEFAULT_BUDGET`). */
  budget?: number;
  signal?: AbortSignal;
  /** The snapshot of an earlier run over the same source, so files it read that are gone can be said to be. */
  previous?: Snapshot;
  /** What whoever runs this knows of the source's revision. Never worked out here: nothing is run. */
  revision?: { commit?: string; dirty?: boolean };
  /**
   * A secret kept with this one connection, at least 16 characters. With it `revision.content` is a
   * keyed digest: the same for the same files under the same key, and no test of a guess at a
   * file's text to anyone who has only the snapshot. Without it the digest is plain.
   */
  key?: string;
  /** Milliseconds now, for `taken` alone. */
  now?: () => number;
  /**
   * Told how far the run is: listing, then how many of the files the readers chose have been read.
   * For whoever shows a run going on, and nothing else: it is no part of the snapshot, it decides
   * nothing, and whatever it does (throw included) changes nothing about what is found.
   */
  onProgress?: (progress: RunProgress) => void;
}

/** How far a run is. `read` and `of` are 0 while the source is being listed. */
export interface RunProgress {
  phase: 'listing' | 'reading';
  read: number;
  of: number;
}

/** The request itself was wrong: not a failure of the source, and never a snapshot. */
export class DiscoveryError extends Error {}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The run's own sentences, declared like any reader's (`RUN_SENTENCES`). */
const said = (key: string, ...values: number[]): Said => RUN_SENTENCES.say(key, values)!;

const REASON = {
  failed: said('failed'),
  notRead: said('notRead'),
  notReported: said('notReported'),
  missing: said('missing'),
  tooLarge: said('tooLarge'),
  binary: said('binary'),
  outside: said('outside'),
  unreadable: said('unreadable'),
  unkept: said('unkept'),
  stopped: said('stopped'),
  incomplete: said('incomplete'),
} as const;

interface Attempt {
  result: ProviderRead['status'];
}

export async function discover(reader: RepoReader, options: DiscoverOptions): Promise<Snapshot> {
  const now = options.now ?? Date.now;
  const started = now();
  const sourceId = checkedSourceId(options.source.id);
  if (!sourceId) throw new DiscoveryError('The source has no readable id.');
  const sourceName = cleanSourceName(options.source.name);
  const scope = normalizeScope(options.scope ?? '');
  if (scope === null || (scope !== '' && checkedPath(scope) === null)) throw new DiscoveryError('The scope must be a folder inside the source.');
  if (options.revision?.commit !== undefined && !COMMIT.test(options.revision.commit)) throw new DiscoveryError('The commit is not one.');
  const providers = [...options.providers].sort((a, b) => compare(a.id, b.id));
  if (providers.length > DISCOVERY_LIMITS.providers) throw new DiscoveryError('Too many providers.');
  for (const [index, provider] of providers.entries()) {
    if (typeof provider.id !== 'string' || provider.id.length > 32 || !/^[a-z][a-z0-9-]{0,31}$/.test(provider.id) || !Number.isSafeInteger(provider.version) || provider.version < 1) throw new DiscoveryError('A provider has no readable id or version.');
    if (index > 0 && providers[index - 1]!.id === provider.id) throw new DiscoveryError(`Two providers are called "${provider.id}".`);
    if (provider.reader && (provider.reader.id !== provider.id || provider.reader.version !== provider.version)) throw new DiscoveryError(`The reader declared for "${provider.id}" is another reader's.`);
  }
  if (options.key !== undefined && (typeof options.key !== 'string' || options.key.length < 16 || options.key.length > 512)) throw new DiscoveryError('The key must be at least 16 characters.');
  // Two connections are two sources. An earlier snapshot of another one says nothing about this one.
  if (options.previous && options.previous.source.id !== sourceId) throw new DiscoveryError('The earlier snapshot is of another source.');

  const signal = options.signal ?? new AbortController().signal;
  const tell = (progress: RunProgress): void => {
    try {
      options.onProgress?.(progress);
    } catch {
      // Whoever is watching is not part of the run.
    }
  };
  const scoped = scopedReader(reader, scope);
  const check: CheckContext = { scope, sourceName };
  let left = Math.max(0, Math.floor(options.budget ?? DEFAULT_BUDGET));
  let stopped: 'budget' | 'cancelled' | undefined;
  const halted = (): 'budget' | 'cancelled' | undefined => (stopped ??= signal.aborted ? 'cancelled' : undefined);

  // Listed once, sorted here whatever the reader did: the order of a file system must not show.
  // A path that cannot be kept as one (too long, something hidden in it) is not read and has no
  // unit; it is counted, and a listing with any is not complete, so nothing is said to be absent.
  let listing: RepoListing = { paths: [], truncated: true };
  let listed = false;
  let refused = 0;
  /** Files a reader chose that were left out because a snapshot holds no more units. */
  let overflow = 0;
  if (!halted()) {
    try {
      tell({ phase: 'listing', read: 0, of: 0 });
      const raw = await scoped.list();
      const paths = new Set<string>();
      for (const candidate of Array.isArray(raw.paths) ? raw.paths : []) {
        // Kept only as it was listed: a path that has to be rewritten to be one names a file the
        // reader did not list, and one outside the scope is not this run's to read.
        if (checkedPath(candidate, scope) === null) refused += 1;
        else paths.add(candidate);
      }
      listing = { paths: [...paths].sort(compare), truncated: raw.truncated === true || !Array.isArray(raw.paths) };
      listed = true;
    } catch {
      // A listing that failed is an incomplete one: nothing below may say a file is not there.
    }
  }
  halted();
  const known = new Set(listing.paths);

  /** SHA-256 of every file a provider was really given, by path: what `revision.content` covers. */
  const hashes = new Map<string, string>();
  const facts = new Map<string, Fact>();
  const links = new Map<string, Link>();
  const units: Unit[] = [];
  let reads = 0;

  // What each reader chose, asked once, before any of them reads: the same lists the loop below
  // works through, and how many files that is for whoever is watching.
  const selected = providers.map((provider) => (listed ? uniquePaths(provider, listing.paths, known) : []));
  let of = 0;
  for (let index = 0, held = 0; index < providers.length; index += 1) {
    const fits = Math.min(selected[index]!.length, Math.max(0, DISCOVERY_LIMITS.units - held));
    const limit = providers[index]!.limit;
    of += Number.isSafeInteger(limit) && limit! > 0 ? Math.min(fits, limit!) : fits;
    held += fits;
  }
  let done = 0;
  if (listed && !halted()) tell({ phase: 'reading', read: 0, of });

  for (const [index, provider] of providers.entries()) {
    const every = selected[index]!;
    // No more units than a snapshot holds. What does not fit is not read and not cut later: it is
    // counted, and the listing is then not complete, so nothing is concluded from its not being here.
    const chosen = every.slice(0, Math.max(0, DISCOVERY_LIMITS.units - units.length));
    overflow += every.length - chosen.length;
    const reader = provider.reader ?? declareReader(provider.id, provider.version, {});
    const limit = Number.isSafeInteger(provider.limit) && provider.limit! > 0 ? provider.limit! : chosen.length;
    const wanted = chosen.slice(0, limit);
    const mine = new Set(wanted);
    const attempts = new Map<string, Attempt>();
    /** The sentences this provider made here. None other is taken from it. */
    const spoken = new Set<string>();

    const read = async (path: string): Promise<ProviderRead> => {
      const normal = normalizeRepoPath(path);
      if (!normal || !mine.has(normal)) return { status: 'outside' };
      const why = halted();
      if (why) return { status: 'stopped', why };
      if (left <= 0 || reads >= REPO_LIMITS.maxReads) {
        stopped = 'budget';
        return { status: 'stopped', why: 'budget' };
      }
      left -= 1;
      reads += 1;
      let result: ReadResult;
      try {
        result = await scoped.read(normal);
      } catch {
        result = { status: 'unreadable' };
      }
      // Stopped while the file was being read: what came back is not used, and is not accounted as read.
      if (signal.aborted) {
        stopped = 'cancelled';
        return { status: 'stopped', why: 'cancelled' };
      }
      if (result.status === 'ok') {
        left -= Math.ceil(result.text.length / BYTES_PER_UNIT);
        hashes.set(normal, sha256Hex(result.text));
      }
      attempts.set(normal, { result: result.status });
      done += 1;
      tell({ phase: 'reading', read: done, of });
      return result;
    };

    const context: ProviderContext = {
      files: wanted,
      listing,
      // A name with a space in it is still the person's name for the source; one with something
      // hidden in it is not kept.
      source: { name: HIDDEN_IN_PATH.test(sourceName) ? null : (sourceName as Kept) },
      read,
      charge: (amount) => {
        if (halted()) return false;
        left -= Math.max(0, Math.ceil(amount));
        if (left >= 0) return true;
        stopped = 'budget';
        return false;
      },
      signal,
      sanitize: SANITIZE,
      because: (key, ...identifiers) => {
        const text = reader.say(key, identifiers);
        // Not a sentence this reader declared, or an identifier that does not fit its place: it
        // comes back unrecorded, and the run takes nothing that carries it.
        if (text === null) return '' as Said;
        spoken.add(text);
        return text;
      },
      factId: (kind, key) => factId(provider.id, kind, key),
    };

    let result: ProviderResult | undefined;
    let threw = false;
    if (!halted() && wanted.length > 0) {
      try {
        result = await provider.discover(context);
      } catch {
        threw = true;
      }
    }

    const reported = new Map<string, FoundUnit>();
    if (result && !threw) for (const unit of Array.isArray(result.units) ? result.units : []) if (unit && typeof unit.path === 'string' && mine.has(unit.path)) reported.set(unit.path, unit);
    const kept = result && !threw ? keep(provider, result, attempts, spoken, check, facts, links) : NOTHING_KEPT;

    const states = new Map<string, UnitState>();
    for (const path of wanted) {
      const unit = unitFor(provider.id, path, attempts.get(path), reported.get(path), spoken, threw, stopped, kept.unkept);
      states.set(path, unit.state);
      units.push(unit);
    }
    // A finding rests on files that were read, and said to be: one whose file ended any other way
    // (read and never reported on, cut short) is not kept.
    const rests = (item: Fact | Link) => item.refs.every((ref) => READ_STATES.includes(states.get(ref.path) as UnitState));
    for (const id of kept.facts) if (!rests(facts.get(id)!)) facts.delete(id);
    for (const id of kept.links) if (!rests(links.get(id)!)) links.delete(id);
    // Chosen, and past what this provider reads in one run: there, and said to be unread.
    const past = said('pastLimit', limit);
    for (const path of chosen.slice(limit)) units.push({ path, provider: provider.id, state: 'skipped', reason: past });
  }
  const complete = listed && !listing.truncated && refused === 0 && overflow === 0;

  // What an earlier run read and this one did not list. Only a listing that ran to its end may say
  // a file is not there; any other can only say it was not read this time.
  if (options.previous) {
    const ran = new Set(providers.map((provider) => provider.id));
    const have = new Set(units.map((unit) => `${unit.path}\u0000${unit.provider}`));
    for (const unit of options.previous.units) {
      if (units.length >= DISCOVERY_LIMITS.units) break;
      if (!ran.has(unit.provider) || checkedPath(unit.path, scope) === null || have.has(`${unit.path}\u0000${unit.provider}`) || known.has(unit.path)) continue;
      // Only a file the earlier run read can be said to be gone, or not to have been read this
      // time: one it skipped, did not reach or had already found gone was never this run's to miss.
      if (!WAS_READ.includes(unit.state)) continue;
      if (complete) units.push({ path: unit.path, provider: unit.provider, state: 'absent' });
      else units.push({ path: unit.path, provider: unit.provider, state: 'not-scanned', reason: stopped === 'cancelled' ? REASON.stopped : REASON.incomplete });
    }
  }

  // Dropping a fact can leave another's `within`, or a link's end, pointing at nothing.
  for (const [id, fact] of facts) {
    if (fact.within !== undefined && !facts.has(fact.within)) {
      const { within: _within, ...rest } = fact;
      facts.set(id, rest);
    }
  }
  // And being part of something leads somewhere: a ring of facts each within the next is undone.
  for (const [id, fact] of facts) {
    const seen = new Set([id]);
    for (let above = fact.within; above !== undefined; above = facts.get(above)?.within) {
      if (seen.has(above)) {
        const { within: _within, ...rest } = facts.get(id)!;
        facts.set(id, rest);
        break;
      }
      seen.add(above);
    }
  }
  const read = [...hashes.keys()].sort(compare).map((path) => `${path}\u0000${hashes.get(path)}\n`).join('');
  const content = options.key === undefined ? sha256Hex(read) : hmacSha256Hex(options.key, read);
  const ended = now();
  return canonicalSnapshot({
    schema: DISCOVERY_SCHEMA,
    source: { id: sourceId, name: sourceName },
    scope,
    providers: providers.map(({ id, version }) => ({ id, version })),
    revision: {
      ...(options.revision?.commit === undefined ? {} : { commit: options.revision.commit }),
      ...(options.revision?.dirty === undefined ? {} : { dirty: options.revision.dirty }),
      content,
      ...(options.key === undefined ? {} : { keyed: true as const }),
    },
    listing: { complete, files: listing.paths.length, ...(refused > 0 ? { refused } : {}), ...(overflow > 0 ? { overflow } : {}) },
    units,
    facts: [...facts.values()],
    links: [...links.values()].filter((link) => facts.has(link.from) && (typeof link.to !== 'string' || facts.has(link.to))),
    taken: { at: new Date(started).toISOString(), ms: Math.max(0, Math.round(ended - started)) },
  });
}

/** What a provider chose, held to the listing: names it was given, each once, in its order. A provider that fails to choose reads nothing. */
function uniquePaths(provider: Provider, paths: readonly string[], known: ReadonlySet<string>): string[] {
  let chosen: unknown;
  try {
    chosen = provider.select(paths);
  } catch {
    return [];
  }
  if (!Array.isArray(chosen)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const path of chosen) {
    if (typeof path !== 'string' || !known.has(path) || seen.has(path)) continue;
    seen.add(path);
    out.push(path);
  }
  return out;
}

/** What a provider reported that the snapshot does not hold: the files it was read from, or `loose` when it named none that count. */
interface Unkept {
  paths: Set<string>;
  loose: boolean;
}

/** What was taken from one provider: the facts and links it added, and what of its report was not kept. */
interface Taken {
  facts: Set<string>;
  links: Set<string>;
  unkept: Unkept;
}

const NOTHING_KEPT: Taken = { facts: new Set(), links: new Set(), unkept: { paths: new Set(), loose: false } };

/** The states in which an earlier run had read a file: the only ones a later run can find it gone from. */
const WAS_READ: readonly UnitState[] = ['scanned', 'unresolved', 'unsupported'];

/**
 * A provider's facts and links, each rebuilt and checked as a snapshot from a file would be, and
 * kept only when every file it points at is one this provider really read and any sentence on it is
 * one this provider made here. Returns where what was not kept had been read from, so those files
 * are not said to be fully accounted for.
 */
function keep(provider: Provider, result: ProviderResult, attempts: ReadonlyMap<string, Attempt>, spoken: ReadonlySet<string>, check: CheckContext, facts: Map<string, Fact>, links: Map<string, Link>): Taken {
  const unkept: Unkept = { paths: new Set(), loose: false };
  const drop = (found: { refs?: unknown } | null | undefined): void => {
    const paths = Array.isArray(found?.refs) ? found.refs.map((ref: unknown) => (ref as Ref | null)?.path).filter((path): path is string => typeof path === 'string' && attempts.has(path)) : [];
    if (paths.length === 0) unkept.loose = true;
    for (const path of paths) unkept.paths.add(path);
  };
  const readOk = (refs: readonly FoundRef[]) => Array.isArray(refs) && refs.length > 0 && refs.every((ref) => attempts.get(ref?.path)?.result === 'ok');
  const saidHere = (why: unknown) => why === undefined || (typeof why === 'string' && spoken.has(why));
  const mine = new Set<string>();
  const added = new Set<string>();
  for (const found of Array.isArray(result.facts) ? result.facts : []) {
    if (facts.size >= DISCOVERY_LIMITS.facts) {
      drop(found);
      continue;
    }
    const fact = found && typeof found.key === 'string' && readOk(found.refs) && saidHere(found.why)
      ? checkedFact({ ...found, id: factId(provider.id, found.kind, found.key), resolution: found.resolution ?? 'resolved', by: provider.id }, check)
      : null;
    if (!fact) {
      drop(found);
      continue;
    }
    const earlier = facts.get(fact.id);
    // The same key twice is the same fact seen in two places: one fact, with both locations.
    if (earlier) facts.set(fact.id, { ...earlier, refs: [...earlier.refs, ...fact.refs].slice(0, DISCOVERY_LIMITS.refs) });
    else facts.set(fact.id, fact);
    mine.add(fact.id);
  }
  for (const id of mine) {
    const fact = facts.get(id)!;
    if (fact.within !== undefined && !facts.has(fact.within)) {
      const { within: _within, ...rest } = fact;
      facts.set(id, rest);
    }
  }
  for (const found of Array.isArray(result.links) ? result.links : []) {
    if (links.size >= DISCOVERY_LIMITS.links) {
      drop(found);
      continue;
    }
    const link = found && readOk(found.refs) && saidHere(found.why)
      ? checkedLink({ ...found, id: linkId(provider.id, found.kind, found.from, found.to, found.key), resolution: found.resolution ?? (typeof found.to === 'string' ? 'resolved' : 'unresolved'), by: provider.id }, check)
      : null;
    if (!link || !facts.has(link.from) || (typeof link.to === 'string' && !facts.has(link.to))) {
      drop(found);
      continue;
    }
    if (!links.has(link.id)) {
      links.set(link.id, link);
      added.add(link.id);
    }
  }
  return { facts: mine, links: added, unkept };
}

/** The states a provider may give a file it read. Every other state is the run's to give. */
const SAID: readonly string[] = ['scanned', 'skipped', 'unsupported', 'unresolved'];

/** One unit's state, from what happened to it and not from what anything claims. */
function unitFor(provider: string, path: string, attempt: Attempt | undefined, said: FoundUnit | undefined, spoken: ReadonlySet<string>, threw: boolean, stopped: 'budget' | 'cancelled' | undefined, unkept: Unkept): Unit {
  const unit = (state: UnitState, reason?: Said): Unit => ({ path, provider, state, ...(reason ? { reason } : {}) });
  /** What the provider gave as its reason, when it is a sentence it made here. */
  const reason = typeof said?.reason === 'string' && spoken.has(said.reason) ? said.reason : undefined;
  if (threw) return unit('failed', REASON.failed);
  if (!attempt) {
    if (stopped === 'cancelled') return unit('cancelled');
    if (stopped === 'budget') return unit('budget');
    // Handed to the provider, and never asked for. A provider may say it left a file alone, and why;
    // one that says nothing has not accounted for it.
    return said?.state === 'skipped' && reason ? unit('skipped', reason) : unit('not-scanned', REASON.notRead);
  }
  switch (attempt.result) {
    case 'ok':
      break;
    case 'missing':
      return unit('not-scanned', REASON.missing);
    case 'too-large':
      return unit('skipped', REASON.tooLarge);
    case 'binary':
      return unit('skipped', REASON.binary);
    case 'outside':
      return unit('failed', REASON.outside);
    default:
      return unit('failed', REASON.unreadable);
  }
  // Read whole. What the provider said of it stands when it is something a provider may say, with
  // a reason it made here; with nothing said, the file was read and that is all that is known.
  if (!said || !SAID.includes(said.state)) return stopped ? unit(stopped) : unit('not-scanned', REASON.notReported);
  if (said.state !== 'scanned') return said.reason === undefined || reason ? unit(said.state, reason) : unit('unresolved', REASON.unkept);
  // Something read from it was not kept: the file is not fully accounted for by what the snapshot holds.
  if (unkept.loose || unkept.paths.has(path)) return unit('unresolved', REASON.unkept);
  return unit('scanned');
}
