/**
 * A discovery snapshot (`draftcanvas.discovery/1`): what one run read from one source at one scope.
 *
 * A snapshot is facts and where each was read, never the text they were read from. It holds no file
 * contents, no absolute path, no environment value and no configuration value; a string that came
 * from source is in it only because one of the functions in `sanitize.ts` let it through, and
 * `parseSnapshot` holds a snapshot from a file to the same functions.
 *
 * What a run found is kept apart from how the run went. `taken` (when, how long) is the only part
 * that differs between two runs over the same input: `sameFindings` leaves it out, and
 * `snapshotText` writes everything else to the same bytes whatever order the file system listed its
 * files in.
 *
 * Every unit a provider meant to read is accounted for, with a state that says how far it got. A
 * snapshot never says a thing is not there: it says what was read, and what was not.
 *
 * Two kinds of string are in a snapshot that no sanitizer made. A path is a location, kept as it
 * is and held to being one: relative, normalized, bounded, inside the scope, with nothing hidden in
 * it. So the names of files and folders are part of what a snapshot holds, and a snapshot is as
 * confidential as the layout of the repository it was read from. And a sentence (`Said`: a `why`,
 * a unit's `reason`) is the reader's own words around identifiers that were sanitized, never text
 * from a file: a provider can only make one through `ProviderContext.because`.
 */

import { cleanSourceName } from '../document/sources';
import { sha256Hex } from '../lib/sha256';
import { inScope, normalizeRepoPath, normalizeScope } from './reader';
import { HIDDEN_IN_PATH, keyOnly, looksSecret, sanitizeChannel, sanitizeHost, sanitizeName, sanitizePathTemplate, sanitizeSymbol } from './sanitize';

export const DISCOVERY_SCHEMA = 'draftcanvas.discovery/1';

/**
 * How far a run got with one file for one provider.
 *
 * - `scanned`: read to its end and understood.
 * - `absent`: an earlier run read it and it is not in this run's listing. Only ever said by
 *   comparison with that earlier snapshot, and only when this run's listing ran to its end.
 * - `not-scanned`: this run cannot say: an earlier run read it and this listing is incomplete, the
 *   file was listed and was not there when it came to be read, or its reader was handed it and
 *   gave no account of it.
 * - `skipped`: there, and left unread: too large, not text, past the reader's limit for one run.
 * - `unsupported`: read, and not something the provider understands.
 * - `unresolved`: read, with something in it that could not be followed or kept.
 * - `budget`: the run's work budget ran out before it.
 * - `cancelled`: the run was stopped before it.
 * - `failed`: it could not be read, or the provider failed while it was at work.
 */
export const UNIT_STATES = ['scanned', 'absent', 'not-scanned', 'skipped', 'unsupported', 'unresolved', 'budget', 'cancelled', 'failed'] as const;
export type UnitState = (typeof UNIT_STATES)[number];

/**
 * `channel` is a named topic or queue. `broker` is the thing that carries them (Kafka, RabbitMQ):
 * a running service, not a channel.
 */
export const FACT_KINDS = ['application', 'module', 'entry-point', 'component', 'client', 'producer', 'consumer', 'channel', 'broker', 'store', 'schedule', 'external'] as const;
export type FactKind = (typeof FACT_KINDS)[number];

export const LINK_KINDS = ['contains', 'calls', 'publishes', 'consumes', 'reads', 'writes', 'depends'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

/** `found`: stated in the source text. `inferred`: worked out from it, with a `why`. */
export const ORIGINS = ['found', 'inferred'] as const;
export type Origin = (typeof ORIGINS)[number];

/**
 * `resolved`: it names one thing. `unresolved`: it names a setting or a thing the run did not find
 * (the name is then a key, never a value). `ambiguous`: it could be one of several.
 * `conditional`: it holds only under a profile, a flag or a condition the source states.
 */
export const RESOLUTIONS = ['resolved', 'unresolved', 'ambiguous', 'conditional'] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

declare const SAID: unique symbol;

/**
 * A sentence in a reader's own words: fixed text around identifiers that have been sanitized, never
 * text from a file. What a `why` and a unit's `reason` are. A provider makes one only through
 * `ProviderContext.because`; a snapshot from a file is held to `checkedSentence`.
 */
export type Said = string & { readonly [SAID]: true };

/** Where something was read: a file of the source, and optionally the line and the name there. */
export interface Ref {
  /** Relative to the source, forward slashes. Never absolute. */
  path: string;
  line?: number;
  symbol?: string;
}

export type AttrValue = string | number | boolean;

export interface Fact {
  /** Stable: a hash of the provider, the kind and a key the provider chose. Never a position, never random. */
  id: string;
  kind: FactKind;
  name: string;
  origin: Origin;
  resolution: Resolution;
  /** The provider that read it (`ProviderRef.id`). */
  by: string;
  /** The fact this one is part of. */
  within?: string;
  refs: Ref[];
  attrs?: Record<string, AttrValue>;
  /** For an inference: what it was worked out from, in the provider's own words. */
  why?: Said;
}

export interface Link {
  id: string;
  kind: LinkKind;
  from: string;
  /** A fact, or the key of something the run did not find. */
  to: string | { unresolved: string };
  origin: Origin;
  resolution: Resolution;
  by: string;
  refs: Ref[];
  why?: Said;
}

export interface Unit {
  path: string;
  provider: string;
  state: UnitState;
  /** Why, in a few plain words, when the state is not `scanned`. */
  reason?: Said;
}

export interface ProviderRef {
  id: string;
  version: number;
}

export interface Revision {
  /** The commit the source was at, when whoever ran the read knew it. */
  commit?: string;
  /** The working tree differed from `commit`. */
  dirty?: boolean;
  /**
   * SHA-256 over the path and the content hash of exactly the files the providers read, in path
   * order, and nothing else: unrelated files changing do not change it.
   */
  content: string;
}

export interface Snapshot {
  schema: typeof DISCOVERY_SCHEMA;
  source: { id: string; name: string };
  /** `''` for the whole source, else the folder of it that was read. */
  scope: string;
  providers: ProviderRef[];
  revision: Revision;
  /**
   * Whether the files of the scope were listed to the end, and how many there were. `refused` counts
   * files whose path could not be kept as one (too long, something hidden in it): they were not
   * read, and a listing with any is not complete.
   */
  listing: { complete: boolean; files: number; refused?: number };
  units: Unit[];
  facts: Fact[];
  links: Link[];
  /** How the run went: when it was taken and how long it took. No part of what was found. */
  taken: { at: string; ms: number };
}

export const DISCOVERY_LIMITS = {
  facts: 5_000,
  links: 10_000,
  units: 20_000,
  providers: 16,
  refs: 8,
  attrs: 12,
  why: 240,
  reason: 160,
  path: 500,
  /** Bytes of a snapshot read from a file. */
  bytes: 16 * 1024 * 1024,
} as const;

/* ------------------------------------------------------------------- ids -- */

const FACT_ID = /^f_[0-9a-f]{16}$/;
const LINK_ID = /^l_[0-9a-f]{16}$/;
const PROVIDER_ID = /^[a-z][a-z0-9-]{0,31}$/;

/** 64 bits of SHA-256: the same on every machine, and far from colliding within one snapshot. */
export function shortHash(...parts: readonly string[]): string {
  return sha256Hex(parts.join('\u0000')).slice(0, 16);
}

/** A fact's id. The provider is part of it: two providers that read the same thing say so separately. */
export function factId(provider: string, kind: FactKind, key: string): string {
  return `f_${shortHash('fact', provider, kind, key)}`;
}

/** A link's id: its provider, kind and ends, and a key when the provider tells two such links apart. */
export function linkId(provider: string, kind: LinkKind, from: string, to: string | { unresolved: string }, key = ''): string {
  return `l_${shortHash('link', provider, kind, from, typeof to === 'string' ? to : `?${to.unresolved}`, key)}`;
}

/* --------------------------------------------------------------- checks -- */

const METHODS = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS|ANY) (.+)$/;

/**
 * Whether `name` is one a fact of `kind` may carry: a string one of the sanitizers hands back
 * unchanged. An unresolved fact is named by a key.
 */
export function nameAllowed(kind: FactKind, name: string, resolution: Resolution, sourceName?: string): boolean {
  if (resolution === 'unresolved' && keyOnly(name) === name) return true;
  // The module at the top of a source has no folder to be named for: it is called what the person
  // calls the source, which is their word and not the source's.
  if (kind === 'module' && sourceName !== undefined && name === sourceName && !HIDDEN_IN_PATH.test(name)) return true;
  switch (kind) {
    case 'channel':
      return sanitizeChannel(name) === name;
    case 'entry-point': {
      const method = name.match(METHODS);
      return sanitizePathTemplate(method ? method[2] : name) === (method ? method[2] : name) || sanitizeName(name) === name;
    }
    case 'external':
      return sanitizeHost(name)?.host === name || sanitizeName(name) === name;
    default:
      return sanitizeName(name) === name;
  }
}

/** A string an attribute may hold: one a sanitizer hands back unchanged. */
function attrAllowed(value: string): boolean {
  return sanitizeName(value) === value || sanitizeChannel(value) === value || sanitizePathTemplate(value) === value || sanitizeHost(value)?.host === value;
}

/**
 * `value` as a sentence a snapshot may hold: one line of words and identifiers, bounded, with
 * nothing in it that has the shape of a secret. This is the check on a snapshot from a file and on
 * the run's own sentences. It cannot tell a reader's words from a file's, which is why a provider
 * is not handed it: a provider speaks through `ProviderContext.because`, and the run takes no
 * sentence from a provider that was not made there.
 */
export function checkedSentence(value: unknown, max: number): Said | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length === 0 || text.length > max || !/^[\p{L}\p{M}\p{N} .,;:'"()/_@{}#$*-]+$/u.test(text) || looksSecret(text)) return null;
  return text as Said;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const own = (value: Record<string, unknown>, key: string): unknown => (Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined);

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/**
 * A path as a snapshot holds one: relative, normalized, bounded, inside `scope`, with no control
 * character and no mark that changes the direction text reads in. A path is a location and is kept
 * as it is; it is the one string from a source no sanitizer rewrites, so this is all of its check.
 */
export function checkedPath(value: unknown, scope = ''): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > DISCOVERY_LIMITS.path || HIDDEN_IN_PATH.test(value)) return null;
  return normalizeRepoPath(value) === value && inScope(value, scope) ? value : null;
}

/** What a fact, a link or a unit is checked against: the scope its paths must be inside, and what the source is called. */
export interface CheckContext {
  scope?: string;
  sourceName?: string;
}

function refsOf(value: unknown, scope: string): Ref[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > DISCOVERY_LIMITS.refs) return null;
  const refs: Ref[] = [];
  for (const candidate of value) {
    if (!isRecord(candidate)) return null;
    const path = checkedPath(own(candidate, 'path'), scope);
    if (!path) return null;
    const ref: Ref = { path };
    const line = own(candidate, 'line');
    if (line !== undefined) {
      if (!Number.isSafeInteger(line) || (line as number) < 1) return null;
      ref.line = line as number;
    }
    const symbol = own(candidate, 'symbol');
    if (symbol !== undefined) {
      if (typeof symbol !== 'string' || sanitizeSymbol(symbol) !== symbol) return null;
      ref.symbol = symbol;
    }
    refs.push(ref);
  }
  return sortRefs(refs);
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function sortRefs(refs: Ref[]): Ref[] {
  const seen = new Set<string>();
  return refs
    .slice()
    .sort((a, b) => compare(a.path, b.path) || (a.line ?? 0) - (b.line ?? 0) || compare(a.symbol ?? '', b.symbol ?? ''))
    .filter((ref) => {
      const key = `${ref.path}\u0000${ref.line ?? ''}\u0000${ref.symbol ?? ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

const ATTR_KEY = /^[a-z][A-Za-z0-9]{0,31}$/;
const NEVER_A_KEY = new Set(['constructor', 'prototype']);

function attrsOf(value: unknown): Record<string, AttrValue> | null | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.length > DISCOVERY_LIMITS.attrs) return null;
  const out: Record<string, AttrValue> = {};
  for (const key of keys.sort()) {
    if (!ATTR_KEY.test(key) || NEVER_A_KEY.has(key)) return null;
    const entry = value[key];
    if (typeof entry === 'boolean' || (typeof entry === 'number' && Number.isFinite(entry))) out[key] = entry;
    else if (typeof entry === 'string' && attrAllowed(entry)) out[key] = entry;
    else return null;
  }
  return keys.length > 0 ? out : undefined;
}

/**
 * `raw` as a fact, rebuilt from the fields a fact has and nothing else, or `null` when any of them
 * fails its check. Both a provider's output and a snapshot from a file go through this.
 */
export function checkedFact(raw: unknown, context: CheckContext = {}): Fact | null {
  if (!isRecord(raw)) return null;
  const id = own(raw, 'id');
  const kind = oneOf(own(raw, 'kind'), FACT_KINDS);
  const origin = oneOf(own(raw, 'origin'), ORIGINS);
  const resolution = oneOf(own(raw, 'resolution'), RESOLUTIONS);
  const name = own(raw, 'name');
  const by = own(raw, 'by');
  const refs = refsOf(own(raw, 'refs'), context.scope ?? '');
  const attrs = attrsOf(own(raw, 'attrs'));
  if (typeof id !== 'string' || !FACT_ID.test(id) || !kind || !origin || !resolution || typeof by !== 'string' || !PROVIDER_ID.test(by) || !refs || attrs === null) return null;
  if (typeof name !== 'string' || !nameAllowed(kind, name, resolution, context.sourceName)) return null;
  const fact: Fact = { id, kind, name, origin, resolution, by, refs };
  const within = own(raw, 'within');
  if (within !== undefined) {
    if (typeof within !== 'string' || !FACT_ID.test(within) || within === id) return null;
    fact.within = within;
  }
  if (attrs) fact.attrs = attrs;
  const why = own(raw, 'why');
  if (why !== undefined) {
    const text = checkedSentence(why, DISCOVERY_LIMITS.why);
    if (!text) return null;
    fact.why = text;
  }
  // An inference that does not say what it was worked out from is a guess.
  if (origin === 'inferred' && !fact.why) return null;
  return fact;
}

export function checkedLink(raw: unknown, context: CheckContext = {}): Link | null {
  if (!isRecord(raw)) return null;
  const id = own(raw, 'id');
  const kind = oneOf(own(raw, 'kind'), LINK_KINDS);
  const origin = oneOf(own(raw, 'origin'), ORIGINS);
  const resolution = oneOf(own(raw, 'resolution'), RESOLUTIONS);
  const from = own(raw, 'from');
  const by = own(raw, 'by');
  const refs = refsOf(own(raw, 'refs'), context.scope ?? '');
  if (typeof id !== 'string' || !LINK_ID.test(id) || !kind || !origin || !resolution || typeof from !== 'string' || !FACT_ID.test(from) || typeof by !== 'string' || !PROVIDER_ID.test(by) || !refs) return null;
  const rawTo = own(raw, 'to');
  let to: Link['to'];
  if (typeof rawTo === 'string' && FACT_ID.test(rawTo)) to = rawTo;
  else if (isRecord(rawTo) && typeof own(rawTo, 'unresolved') === 'string' && keyOnly(own(rawTo, 'unresolved')) === own(rawTo, 'unresolved')) to = { unresolved: own(rawTo, 'unresolved') as string };
  else return null;
  // An end that was not found is not a resolved link, whatever it says.
  if (typeof to !== 'string' && resolution === 'resolved') return null;
  const link: Link = { id, kind, from, to, origin, resolution, by, refs };
  const why = own(raw, 'why');
  if (why !== undefined) {
    const text = checkedSentence(why, DISCOVERY_LIMITS.why);
    if (!text) return null;
    link.why = text;
  }
  if (origin === 'inferred' && !link.why) return null;
  return link;
}

export function checkedUnit(raw: unknown, context: CheckContext = {}): Unit | null {
  if (!isRecord(raw)) return null;
  const path = checkedPath(own(raw, 'path'), context.scope ?? '');
  const provider = own(raw, 'provider');
  const state = oneOf(own(raw, 'state'), UNIT_STATES);
  if (!path || typeof provider !== 'string' || !PROVIDER_ID.test(provider) || !state) return null;
  const unit: Unit = { path, provider, state };
  const reason = own(raw, 'reason');
  if (reason !== undefined) {
    const text = checkedSentence(reason, DISCOVERY_LIMITS.reason);
    if (!text) return null;
    unit.reason = text;
  }
  return unit;
}

export function checkedProvider(raw: unknown): ProviderRef | null {
  if (!isRecord(raw)) return null;
  const id = own(raw, 'id');
  const version = own(raw, 'version');
  if (typeof id !== 'string' || !PROVIDER_ID.test(id) || !Number.isSafeInteger(version) || (version as number) < 1 || (version as number) > 999_999) return null;
  return { id, version: version as number };
}

/** An id as a document holds one for a source: bounded, nothing around it, nothing hidden in it. */
export function checkedSourceId(value: unknown): string | null {
  // oxlint-disable-next-line no-control-regex -- an id must not contain hidden control characters
  if (typeof value !== 'string' || value.length === 0 || value.length > 128 || value.trim() !== value || /[\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}

export const COMMIT = /^[0-9a-f]{7,64}$/;
const CONTENT = /^[0-9a-f]{64}$/;
const TAKEN_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/* ------------------------------------------------------- canonical form -- */

const byId = (a: { id: string }, b: { id: string }): number => compare(a.id, b.id);

/** A fact with its fields in the one order they are written in. */
function orderedFact(fact: Fact): Fact {
  return {
    id: fact.id,
    kind: fact.kind,
    name: fact.name,
    origin: fact.origin,
    resolution: fact.resolution,
    by: fact.by,
    ...(fact.within === undefined ? {} : { within: fact.within }),
    refs: orderedRefs(fact.refs),
    ...(fact.attrs && Object.keys(fact.attrs).length > 0 ? { attrs: Object.fromEntries(Object.keys(fact.attrs).sort().map((key) => [key, fact.attrs![key]!])) } : {}),
    ...(fact.why === undefined ? {} : { why: fact.why }),
  };
}

function orderedLink(link: Link): Link {
  return {
    id: link.id,
    kind: link.kind,
    from: link.from,
    to: typeof link.to === 'string' ? link.to : { unresolved: link.to.unresolved },
    origin: link.origin,
    resolution: link.resolution,
    by: link.by,
    refs: orderedRefs(link.refs),
    ...(link.why === undefined ? {} : { why: link.why }),
  };
}

function orderedRefs(refs: readonly Ref[]): Ref[] {
  return sortRefs(refs.map((ref) => ({ path: ref.path, ...(ref.line === undefined ? {} : { line: ref.line }), ...(ref.symbol === undefined ? {} : { symbol: ref.symbol }) })));
}

/**
 * `snapshot` in its one written form: every object's fields in a fixed order, providers, units,
 * facts and links sorted, references sorted within each. What `snapshotText` writes and what two
 * snapshots are compared as.
 */
export function canonicalSnapshot(snapshot: Snapshot): Snapshot {
  return {
    schema: DISCOVERY_SCHEMA,
    source: { id: snapshot.source.id, name: snapshot.source.name },
    scope: snapshot.scope,
    providers: snapshot.providers.map(({ id, version }) => ({ id, version })).sort(byId),
    revision: {
      ...(snapshot.revision.commit === undefined ? {} : { commit: snapshot.revision.commit }),
      ...(snapshot.revision.dirty === undefined ? {} : { dirty: snapshot.revision.dirty }),
      content: snapshot.revision.content,
    },
    listing: { complete: snapshot.listing.complete, files: snapshot.listing.files, ...(snapshot.listing.refused ? { refused: snapshot.listing.refused } : {}) },
    units: snapshot.units
      .map((unit) => ({ path: unit.path, provider: unit.provider, state: unit.state, ...(unit.reason === undefined ? {} : { reason: unit.reason }) }))
      .sort((a, b) => compare(a.path, b.path) || compare(a.provider, b.provider)),
    facts: snapshot.facts.map(orderedFact).sort(byId),
    links: snapshot.links.map(orderedLink).sort(byId),
    taken: { at: snapshot.taken.at, ms: snapshot.taken.ms },
  };
}

/** The snapshot as it is written to a file: the same bytes for the same findings, apart from `taken`. */
export function snapshotText(snapshot: Snapshot): string {
  return `${JSON.stringify(canonicalSnapshot(snapshot), null, 2)}\n`;
}

/**
 * Whether two snapshots hold the same findings: everything a run read and how far it got, leaving
 * out how the run went (`taken`) and what the person calls the source, which is theirs to change.
 */
export function sameFindings(a: Snapshot, b: Snapshot): boolean {
  const findings = (snapshot: Snapshot): string => {
    const { taken: _taken, source, ...rest } = canonicalSnapshot(snapshot);
    return JSON.stringify({ source: source.id, ...rest });
  };
  return findings(a) === findings(b);
}

/* ---------------------------------------------------------------- parse -- */

export type ParseResult = { ok: true; snapshot: Snapshot } | { ok: false; error: string };

/**
 * A snapshot that arrived from a file, which is untrusted input.
 *
 * The rule is one of two things, and no third: a field this version does not know is dropped
 * (every object is rebuilt from the fields it has, so nothing unknown is ever copied); anything
 * else that fails its check refuses the whole snapshot. Nothing is repaired, because a snapshot
 * with a fact quietly left out would compare as that fact no longer being found. Sizes and counts
 * are bounded before they are walked, every string is held to the sanitizer for what it is, and
 * nothing is evaluated. It answers with a reason, which names where and never repeats the value;
 * it does not throw.
 */
export function parseSnapshot(raw: unknown): ParseResult {
  try {
    return parse(raw);
  } catch {
    // A value that fails when it is read (a getter, a proxy) is not a snapshot.
    return { ok: false, error: 'The snapshot could not be read.' };
  }
}

function parse(raw: unknown): ParseResult {
  const no = (where: string): ParseResult => ({ ok: false, error: `The snapshot is not readable at ${where}.` });
  if (!isRecord(raw)) return no('its top level');
  const schema = own(raw, 'schema');
  if (schema !== DISCOVERY_SCHEMA) {
    return { ok: false, error: typeof schema === 'string' && /^draftcanvas\.discovery\/\d{1,4}$/.test(schema) ? 'The snapshot was written in a format this version does not read.' : 'This is not a discovery snapshot.' };
  }

  const rawSource = own(raw, 'source');
  if (!isRecord(rawSource)) return no('source');
  const sourceId = checkedSourceId(own(rawSource, 'id'));
  const rawName = own(rawSource, 'name');
  if (!sourceId || typeof rawName !== 'string' || cleanSourceName(rawName) !== rawName) return no('source');

  const rawScope = own(raw, 'scope');
  if (typeof rawScope !== 'string' || rawScope.length > DISCOVERY_LIMITS.path || normalizeScope(rawScope) !== rawScope) return no('scope');

  const rawProviders = own(raw, 'providers');
  if (!Array.isArray(rawProviders) || rawProviders.length > DISCOVERY_LIMITS.providers) return no('providers');
  const providers: ProviderRef[] = [];
  const providerIds = new Set<string>();
  for (let index = 0; index < rawProviders.length; index += 1) {
    const provider = checkedProvider(rawProviders[index]);
    if (!provider || providerIds.has(provider.id)) return no(`providers/${index}`);
    providerIds.add(provider.id);
    providers.push(provider);
  }

  const rawRevision = own(raw, 'revision');
  if (!isRecord(rawRevision)) return no('revision');
  const content = own(rawRevision, 'content');
  const commit = own(rawRevision, 'commit');
  const dirty = own(rawRevision, 'dirty');
  if (typeof content !== 'string' || !CONTENT.test(content)) return no('revision/content');
  if (commit !== undefined && (typeof commit !== 'string' || !COMMIT.test(commit))) return no('revision/commit');
  if (dirty !== undefined && typeof dirty !== 'boolean') return no('revision/dirty');
  const revision: Revision = { ...(commit === undefined ? {} : { commit: commit as string }), ...(dirty === undefined ? {} : { dirty: dirty as boolean }), content };

  const rawListing = own(raw, 'listing');
  if (!isRecord(rawListing)) return no('listing');
  const complete = own(rawListing, 'complete');
  const files = own(rawListing, 'files');
  const refused = own(rawListing, 'refused');
  if (typeof complete !== 'boolean' || !Number.isSafeInteger(files) || (files as number) < 0) return no('listing');
  if (refused !== undefined && (!Number.isSafeInteger(refused) || (refused as number) < 1 || complete)) return no('listing');
  const context: CheckContext = { scope: rawScope, sourceName: rawName };

  const rawUnits = own(raw, 'units');
  if (!Array.isArray(rawUnits) || rawUnits.length > DISCOVERY_LIMITS.units) return no('units');
  const units: Unit[] = [];
  const unitKeys = new Set<string>();
  for (let index = 0; index < rawUnits.length; index += 1) {
    const unit = checkedUnit(rawUnits[index], context);
    const key = unit ? `${unit.path}\u0000${unit.provider}` : '';
    if (!unit || unitKeys.has(key) || !providerIds.has(unit.provider)) return no(`units/${index}`);
    // Only a listing that ran to its end can say a file is not there.
    if (unit.state === 'absent' && !complete) return no(`units/${index}`);
    unitKeys.add(key);
    units.push(unit);
  }

  const rawFacts = own(raw, 'facts');
  if (!Array.isArray(rawFacts) || rawFacts.length > DISCOVERY_LIMITS.facts) return no('facts');
  const facts: Fact[] = [];
  const factIds = new Set<string>();
  for (let index = 0; index < rawFacts.length; index += 1) {
    const fact = checkedFact(rawFacts[index], context);
    if (!fact || factIds.has(fact.id) || !providerIds.has(fact.by)) return no(`facts/${index}`);
    factIds.add(fact.id);
    facts.push(fact);
  }
  for (let index = 0; index < facts.length; index += 1) {
    if (facts[index]!.within !== undefined && !factIds.has(facts[index]!.within!)) return no(`facts/${index}/within`);
  }

  const rawLinks = own(raw, 'links');
  if (!Array.isArray(rawLinks) || rawLinks.length > DISCOVERY_LIMITS.links) return no('links');
  const links: Link[] = [];
  const linkIds = new Set<string>();
  for (let index = 0; index < rawLinks.length; index += 1) {
    const link = checkedLink(rawLinks[index], context);
    if (!link || linkIds.has(link.id) || !providerIds.has(link.by) || !factIds.has(link.from) || (typeof link.to === 'string' && !factIds.has(link.to))) return no(`links/${index}`);
    linkIds.add(link.id);
    links.push(link);
  }

  const rawTaken = own(raw, 'taken');
  if (!isRecord(rawTaken)) return no('taken');
  const at = own(rawTaken, 'at');
  const ms = own(rawTaken, 'ms');
  if (typeof at !== 'string' || !TAKEN_AT.test(at) || !Number.isSafeInteger(ms) || (ms as number) < 0) return no('taken');

  return {
    ok: true,
    snapshot: canonicalSnapshot({ schema: DISCOVERY_SCHEMA, source: { id: sourceId, name: rawName }, scope: rawScope, providers, revision, listing: { complete, files: files as number, ...(refused === undefined ? {} : { refused: refused as number }) }, units, facts, links, taken: { at, ms: ms as number } }),
  };
}
