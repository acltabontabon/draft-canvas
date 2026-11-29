/**
 * Candidates across sources: what in one connected source PROBABLY talks to what in another, put
 * side by side for the person to decide on, and only where an explicit key both sources declare
 * says so. Nothing here joins anything: a candidate is a question with its reason, and it stays one
 * until the person confirms it (`agent/discovered.ts`'s `projectAcross`). Confirming records their
 * reading; it never makes either side's evidence stronger.
 *
 * A candidate is offered only from a key both sides state, read where both were read to their end
 * (every file under each end has a unit of its reader that is `scanned`):
 *
 * - `calls`, by host: a declared client in one source whose address the files settle to a host
 *   (and port, when either says one) that an OpenAPI document in another source lists among its
 *   servers, in a source that is not only specifications. The end is the application that
 *   document describes.
 * - `calls`, by service name: a Feign client given a name and no address (`serviceName`), and an
 *   application in another source whose `spring.application.name` the files settle to that name.
 * - `publishes-consumes`: a producer in one source and a consumer in another on the same channel
 *   name, carried the same way (Kafka, RabbitMQ; an exchange is never a queue), on brokers each
 *   source's own files settle to the same set of hosts (the Spring Boot reader's `broker` fact).
 * - `same-thing`: a specification in a source that holds specifications and nothing built from
 *   code (no application of code, no build file but a specification's), whose server host an
 *   OpenAPI document of another source lists too.
 *
 * And a key is a key only when it points at exactly one thing on the other side. A host that more
 * than one document lists is a gateway or a shared front, and a name more than one application
 * carries is no one's: nothing is offered for it, and `notes` says so once. So there is never a
 * choice between candidates for the person to make blind.
 *
 * And never otherwise. Not from names alone: two applications called `orders` in two sources are
 * two applications, and a specification titled what an application is named is no key either.
 * Not from a topic name on brokers that are unknown or differ, not from the same
 * endpoint path on two hosts, not from a setting that is not settled (an unresolved fact is never
 * a key), and not from what holds only under a profile (`conditional`). A source with no
 * application in it (a library) has no end. A Compose service name is never a key here: no
 * snapshot says which network a Compose file puts a service on, and without that the same name in
 * two files says nothing. Nor is an endpoint path matched to a document a client's configuration
 * names: nothing read says which document that is.
 *
 * A host is a key only when it names one machine whoever reads it (`hostIsKey`): never
 * `localhost` or a name of one label, which mean a different machine in every place.
 *
 * Pure and worker-safe: snapshots in, candidates out, the same for the same snapshots in any order.
 * The work is linear in the facts and links: everything is indexed by its key once, ends are paired
 * only within one key and at most `MAX_PAIRS` a key, and every step is counted against a budget
 * (`AcrossOptions.budget`); a reading that ran out says `partial` and offers what it reached.
 */

import { shortHash, type Fact, type Link, type Ref, type Snapshot } from './contract';
import { ACROSS_SENTENCES, SPRING_READER, type Said } from './sentences';

export const CANDIDATE_KINDS = ['calls', 'publishes-consumes', 'same-thing'] as const;
export type CandidateKind = (typeof CANDIDATE_KINDS)[number];

/**
 * What the two ends share. `host`: a client's host is a server of a specification. `service`: a
 * Feign client's name is an application's name. `channel`: the same channel on the same brokers.
 * `server`: two specifications list one server host.
 */
export const KEY_KINDS = ['host', 'service', 'channel', 'server'] as const;
export type KeyKind = (typeof KEY_KINDS)[number];

export interface CandidateEnd {
  /** The connected source, by its id in the diagram. */
  source: string;
  /** What the person calls that source, for the words. */
  sourceName: string;
  /** An application fact of that source: the shape this end is drawn as. */
  fact: string;
  /** Its name, as the snapshot holds it. */
  name: string;
  /**
   * The end is a specification's own application, not the code it describes: its source holds
   * more than one application of code, and which one the document is of is not said.
   */
  specification?: true;
}

export interface CandidateKey {
  kind: KeyKind;
  /** The host, the name or the channel itself, as each snapshot holds it. */
  value: string;
  /** For a channel: the first host of the brokers both are set against, and how it is carried. */
  broker?: string;
  via?: string;
}

export interface Candidate {
  /** Stable: a hash of the kind, both ends and the key. The same candidate has it after any refresh. */
  id: string;
  kind: CandidateKind;
  from: CandidateEnd;
  to: CandidateEnd;
  key: CandidateKey;
  /** Why, in declared words (`ACROSS_SENTENCES`) around what both sources hold. */
  why: Said;
  /** Where each side says it: the places of the facts that hold the key. */
  evidence: { from: Ref[]; to: Ref[] };
  /** Those facts, by id: what a confirmed join cites from each source. */
  cites: { from: string; to: string };
}

export interface AcrossOptions {
  /**
   * The sources the diagram lists: a snapshot of any other is not read, and one listed with no
   * snapshot handed in has not been read. Ids, or ids with what the person calls each. Every
   * snapshot handed in, when absent.
   */
  listed?: readonly (string | { id: string; name: string })[];
  /** Steps of work (`ACROSS_BUDGET`). */
  budget?: number;
}

export interface Across {
  candidates: Candidate[];
  /**
   * Why something was not offered, each said once, in plain words: a key that points at more than
   * one thing, or at something not read to its end; a host that is no key; a source not read, or
   * read from the same files as another; a cap that was reached.
   */
  notes: string[];
  /** The budget ran out: what was reached is offered, and not everything was looked at. */
  partial: boolean;
  /** Steps of work done, for whoever holds the reading to a bound. */
  work: number;
}

/** Steps a reading may take: well past a hundred snapshots at the most a snapshot holds. */
export const ACROSS_BUDGET = 2_000_000;
/** Ends paired on one key: more than this many is a key too common to say anything by. */
export const MAX_PAIRS = 16;
/** Candidates offered in all. */
export const MAX_CANDIDATES = 2_000;

const NAMED_BY_CONFIG = SPRING_READER.say('namedByConfig', [])!;

/**
 * Why a host is no key, or `null` when it is one: when it names one machine whoever reads it.
 *
 * Not this machine, in any spelling (`localhost`, `127.1`, `0177.0.0.1`, `localhost.localdomain`,
 * a name that has an address inside it, as `127.0.0.1.nip.io` does); not a private or link-local
 * address (`10/8`, `172.16/12`, `192.168/16`, `169.254/16`, `100.64/10`); not a name a container
 * network, a cluster or the local network resolves (`kafka`, `host.docker.internal`,
 * `payments.default.svc`, `*.cluster.local`, `*.local`); and not a name kept for examples and tests
 * (`example.com`, `*.test`, `*.invalid`). Each means a different machine in every place it is
 * read, so two sources that both say it say nothing about each other. A host is compared as the
 * sanitizer keeps it: lower case, ASCII (an international name only as punycode), no trailing dot.
 */
export function hostRefusal(host: string): string | null {
  const name = host.toLowerCase();
  const labels = name.split('.');
  const under = (...suffixes: string[]): boolean => suffixes.some((suffix) => name === suffix || name.endsWith(`.${suffix}`));
  // Every label a number, in any base: an address, however it is written.
  if (labels.every((label) => /^(?:0x[0-9a-f]{1,8}|[0-9]{1,10})$/.test(label))) {
    const octets = labels.length === 4 && labels.every((label) => /^(?:0|[1-9][0-9]{0,2})$/.test(label)) ? labels.map(Number) : null;
    if (!octets || octets.some((octet) => octet > 255)) return 'it is an address written in a way that hides which one';
    const [a, b] = octets as [number, number, number, number];
    if (a === 127 || a === 0) return 'it is this machine wherever it is read';
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)) return 'it is a private address, another machine in every network';
    return null;
  }
  if (labels.length === 1) return 'it is a name of one label, which every network resolves for itself';
  if (under('localhost', 'localdomain') || name === 'localhost.localdomain') return 'it is this machine wherever it is read';
  // A name with an address in it, for whoever looks it up: the address is what it means.
  if (under('nip.io', 'sslip.io', 'xip.io', 'localtest.me', 'lvh.me', 'vcap.me')) return 'it is a name that stands for an address inside it';
  if (under('docker.internal')) return 'it is a name a container network resolves';
  if (under('svc', 'cluster.local') || /\.svc\.[a-z0-9-]+$/.test(name)) return 'it is a name a cluster resolves for itself';
  if (under('local', 'home.arpa', 'lan', 'intranet')) return 'it is a name the local network resolves for itself';
  if (under('example', 'example.com', 'example.net', 'example.org', 'test', 'invalid')) return 'it is a name kept for examples and tests';
  return null;
}

/** Whether a host is a key: it names one machine whoever reads it (`hostRefusal`). */
export function hostIsKey(host: string): boolean {
  return hostRefusal(host) === null;
}

const CARRIED: ReadonlySet<string> = new Set(['kafka', 'rabbit']);
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** One source, read once: its facts by id, which of them rest on files read to their end, and what each is part of. */
interface Prepared {
  snapshot: Snapshot;
  facts: Map<string, Fact>;
  conclusive(item: Fact | Link): boolean;
  /** The application a fact is part of, the fact itself when it is one; `undefined` when none is usable. */
  applicationOf(fact: Fact): Fact | undefined;
  /** Its applications of code (Spring Boot) read to their end, named, and settled. */
  code: Fact[];
  /** It has an application of code at all, settled or not. */
  anyCode: boolean;
}

function prepare(snapshot: Snapshot, step: () => boolean): Prepared | null {
  const scanned = new Set<string>();
  for (const unit of snapshot.units) {
    if (!step()) return null;
    if (unit.state === 'scanned') scanned.add(`${unit.path}\u0000${unit.provider}`);
  }
  const facts = new Map<string, Fact>();
  for (const fact of snapshot.facts) {
    if (!step()) return null;
    facts.set(fact.id, fact);
  }
  const conclusive = (item: Fact | Link): boolean => item.refs.length > 0 && item.refs.every((ref) => scanned.has(`${ref.path}\u0000${item.by}`));
  const usable = (fact: Fact | undefined): fact is Fact => !!fact && fact.kind === 'application' && fact.resolution === 'resolved' && conclusive(fact);
  const apps = new Map<string, Fact | null>();
  const applicationOf = (fact: Fact): Fact | undefined => {
    const held = apps.get(fact.id);
    if (held !== undefined) return held ?? undefined;
    let found: Fact | undefined;
    let at: Fact | undefined = fact;
    for (let steps = 0; at && steps < 24; steps += 1) {
      if (at.kind === 'application') {
        found = usable(at) ? at : undefined;
        break;
      }
      at = at.within === undefined ? undefined : facts.get(at.within);
    }
    apps.set(fact.id, found ?? null);
    return found;
  };
  const code: Fact[] = [];
  let anyCode = false;
  for (const fact of facts.values()) {
    if (fact.kind !== 'application' || fact.by !== 'spring') continue;
    anyCode = true;
    if (usable(fact)) code.push(fact);
  }
  return { snapshot, facts, conclusive, applicationOf, code, anyCode };
}

/** How far a run got, when not to its end: no listing to the end, or a file a reader chose and did not read. */
const UNREAD: ReadonlySet<string> = new Set(['not-scanned', 'skipped', 'budget', 'cancelled', 'failed']);
function readInPart(snapshot: Snapshot): boolean {
  return !snapshot.listing.complete || snapshot.units.some((unit) => UNREAD.has(unit.state));
}

/** The readers that state the keys compared here, at the versions that state them. */
function readByEveryReader(snapshot: Snapshot): boolean {
  const version = (id: string): number => snapshot.providers.find((provider) => provider.id === id)?.version ?? 0;
  return version('openapi') >= 1 && version('spring') >= 2;
}

/** The hosts an OpenAPI application lists among its servers, as `host:port`. */
function serverHostsOf(fact: Fact): string[] {
  const out: string[] = [];
  for (let index = 1; index <= 8; index += 1) {
    const suffix = index === 1 ? '' : String(index);
    const host = fact.attrs?.[`host${suffix}`];
    if (typeof host !== 'string') continue;
    const port = fact.attrs?.[`port${suffix}`];
    out.push(`${host}:${typeof port === 'number' ? port : ''}`);
  }
  return out;
}

/** A host and port as a key, and as the words say it. */
const hostWords = (key: string): string => (key.endsWith(':') ? key.slice(0, -1) : key);
const bareHost = (key: string): string => key.slice(0, key.lastIndexOf(':'));

interface Side {
  prepared: Prepared;
  app: Fact;
  /** The fact that holds the key: a client, a producer, a consumer, an application. */
  holds: Fact;
}

/** One that states a key: where, and whether what it states was read to its end and settled. */
interface Lister {
  side: Side;
  settled: boolean;
}

const endOf = (side: Side, specification = false): CandidateEnd => ({ source: side.prepared.snapshot.source.id, sourceName: side.prepared.snapshot.source.name, fact: side.app.id, name: side.app.name, ...(specification ? { specification: true as const } : {}) });

/**
 * A candidate's id: its kind, both ends with their names, and its key. An end renamed (a document
 * retitled for another service) is another candidate, and what was decided about the first one
 * is not taken for it.
 */
export function candidateId(kind: CandidateKind, from: Pick<CandidateEnd, 'source' | 'fact' | 'name'>, to: Pick<CandidateEnd, 'source' | 'fact' | 'name'>, key: Pick<CandidateKey, 'kind' | 'value'>): string {
  return `c_${shortHash('candidate', kind, from.source, from.fact, from.name, to.source, to.fact, to.name, key.kind, key.value)}`;
}

/**
 * The candidates between the latest snapshots of the sources one diagram is connected to. Each
 * source once: a second snapshot of a source already read is not read. In id order. Nothing is
 * offered while a listed source has not been read, or was read only in part: it could state any
 * key, and what it states is not known.
 */
export function candidatesAcross(snapshots: readonly Snapshot[], options: AcrossOptions = {}): Across {
  const budget = Math.max(0, Math.floor(options.budget ?? ACROSS_BUDGET));
  let work = 0;
  let partial = false;
  const step = (cost = 1): boolean => {
    work += cost;
    if (work <= budget) return true;
    partial = true;
    return false;
  };
  /** Said once each, in the order of what they are about. */
  const notes = new Map<string, string>();
  const note = (about: string, words: string): void => {
    if (!notes.has(about)) notes.set(about, words);
  };
  const said = (): string[] => [...notes].sort(([a], [b]) => compare(a, b)).map(([, words]) => words);
  const nothing = (): Across => ({ candidates: [], notes: said(), partial, work });

  const listed = options.listed ? new Map(options.listed.map((entry) => (typeof entry === 'string' ? [entry, entry] : [entry.id, entry.name]))) : null;
  const latest = new Map<string, Snapshot>();
  for (const snapshot of [...snapshots].sort((a, b) => compare(a.source.id, b.source.id))) {
    if (latest.has(snapshot.source.id) || (listed && !listed.has(snapshot.source.id))) continue;
    latest.set(snapshot.source.id, snapshot);
  }
  // A source that has not been read, or was read only in part, could state any key: nothing is
  // offered until it is, and that is said.
  let waiting = false;
  for (const [id, name] of listed ?? []) {
    const snapshot = latest.get(id);
    if (!snapshot) note(`0 ${id}`, `${name} has not been read, so nothing is offered yet.`);
    else if (readInPart(snapshot)) note(`0 ${id}`, `${name} was read only in part, so nothing is offered yet.`);
    else if (!readByEveryReader(snapshot)) note(`0 ${id}`, `${name} was read by an earlier version that did not read everything this one does, so nothing is offered yet.`);
    else continue;
    waiting = true;
  }
  if (!listed) {
    for (const snapshot of latest.values()) {
      if (readInPart(snapshot)) note(`0 ${snapshot.source.id}`, `${snapshot.source.name} was read only in part, so nothing is offered yet.`);
      else if (!readByEveryReader(snapshot)) note(`0 ${snapshot.source.id}`, `${snapshot.source.name} was read by an earlier version that did not read everything this one does, so nothing is offered yet.`);
      else continue;
      waiting = true;
    }
  }
  if (latest.size < 2 || waiting) return nothing();

  const sources: Prepared[] = [];
  for (const snapshot of latest.values()) {
    const prepared = prepare(snapshot, step);
    if (!prepared) return { candidates: [], notes: said(), partial: true, work };
    sources.push(prepared);
  }

  // Two sources read from the same files (one repository connected twice) say nothing about each
  // other: whatever is in one is in the other.
  const twins = new Set<string>();
  for (let a = 0; a < sources.length; a += 1) {
    for (let b = a + 1; b < sources.length; b += 1) {
      const [one, other] = [sources[a]!.snapshot, sources[b]!.snapshot];
      const sameText = one.revision.content === other.revision.content && one.revision.keyed === other.revision.keyed;
      const sameCommit = one.revision.commit !== undefined && one.revision.commit === other.revision.commit && one.scope === other.scope && one.revision.dirty !== true && other.revision.dirty !== true;
      if (!sameText && !sameCommit) continue;
      twins.add(`${one.source.id}\u0000${other.source.id}`).add(`${other.source.id}\u0000${one.source.id}`);
      note(`1 ${one.source.id} ${other.source.id}`, `${one.source.name} and ${other.source.name} were read from the same files.`);
    }
  }

  const out = new Map<string, Candidate>();
  let full = false;
  const offer = (kind: CandidateKind, from: Side, to: Side, key: CandidateKey, why: Said | null, cites: Fact = to.holds, toIsSpecification = false): void => {
    if (!why || from.prepared === to.prepared || twins.has(`${from.prepared.snapshot.source.id}\u0000${to.prepared.snapshot.source.id}`)) return;
    // The same fact on both sides is one thing read twice, never two that talk to each other.
    if (from.app.id === to.app.id) return;
    const ends = { from: endOf(from), to: endOf(to, toIsSpecification) };
    const id = candidateId(kind, ends.from, ends.to, key);
    // The same two applications on the same key, from another of their parts: one candidate, from
    // the first part in id order.
    if (out.has(id)) return;
    if (out.size >= MAX_CANDIDATES) {
      full = true;
      return;
    }
    out.set(id, { id, kind, ...ends, key, why, evidence: { from: from.holds.refs.map((ref) => ({ ...ref })), to: cites.refs.map((ref) => ({ ...ref })) }, cites: { from: from.holds.id, to: cites.id } });
  };

  /* ------------------------------------------------- what each side holds -- */

  const push = <T>(map: Map<string, T[]>, key: string, value: T): void => {
    const held = map.get(key);
    if (held) held.push(value);
    else map.set(key, [value]);
  };
  /** Hosts OpenAPI documents list, beside code (where something is served) and in sources with none (descriptions). */
  const served = new Map<string, Lister[]>();
  const described = new Map<string, Lister[]>();
  /** Documents whose servers were not all read, or say no host: they may list any host. */
  const servedAnywhere: Side[] = [];
  const describedAnywhere: Side[] = [];
  /** What `spring.application.name` sets each application of code to, and those it is not settled for. */
  const named = new Map<string, Lister[]>();
  const namedAnything: Side[] = [];

  for (const prepared of sources) {
    for (const app of prepared.facts.values()) {
      if (!step()) break;
      if (app.kind !== 'application') continue;
      const side: Side = { prepared, app, holds: app };
      const settled = app.resolution === 'resolved' && prepared.conclusive(app);
      if (app.by === 'openapi') {
        // Beside an application of code, a document is of something served; with none, it describes.
        const beside = prepared.anyCode;
        // Beside code none of which was read to its end, which one it is of is not settled.
        const certain = settled && (!beside || prepared.code.length > 0);
        if (app.attrs?.serversComplete !== true) (beside ? servedAnywhere : describedAnywhere).push(side);
        for (const host of new Set(serverHostsOf(app))) {
          if (hostIsKey(bareHost(host))) push(beside ? served : described, host, { side, settled: certain });
        }
      } else if (app.by === 'spring') {
        if (app.why === NAMED_BY_CONFIG && app.resolution === 'resolved') push(named, app.name, { side, settled });
        // Named by a setting the files do not settle, or not named in them at all: it may take any name.
        else namedAnything.push(side);
      }
    }
  }

  /**
   * The one thing a key points at on the other side, or nothing, said once. Nothing when another
   * also states it (a gateway, a shared front, a name no one's alone), when the one that does was
   * not read to its end, or when something that could state any key of its kind might.
   */
  const onlyOne = (listers: readonly Lister[] | undefined, anywhere: readonly Side[], about: string, words: { many: (count: number) => string; unread: string; anywhere: (side: Side) => string }): Side | undefined => {
    if (!listers || listers.length === 0) return undefined;
    if (listers.length > 1) {
      note(`2 ${about}`, words.many(listers.length));
      return undefined;
    }
    if (!listers[0]!.settled) {
      note(`2 ${about}`, words.unread);
      return undefined;
    }
    if (anywhere.length > 0) {
      note(`3 ${about}`, words.anywhere(anywhere[0]!));
      return undefined;
    }
    return listers[0]!.side;
  };
  const hostWordsFor = (key: string) => ({
    many: (count: number) => `${hostWords(key)} is listed by ${count} specifications, so it does not say which one is which.`,
    unread: `${hostWords(key)} is listed by a specification that was not read to its end, so nothing is offered for it.`,
    anywhere: (side: Side) => `The servers of ${side.app.name} in ${side.prepared.snapshot.source.name} are not all known, so ${hostWords(key)} is not matched.`,
  });
  /** A host as a key, or why it is not one, said once. */
  const hostKey = (host: string, port: unknown): string | null => {
    const refused = hostRefusal(host);
    if (refused) {
      note(`4 ${host}`, `${host} is not used to match: ${refused}.`);
      return null;
    }
    if (typeof port !== 'number') {
      note(`4 ${host}`, `${host} is written without a port or a scheme, so it is not compared.`);
      return null;
    }
    return `${host}:${port}`;
  };
  /**
   * The end a document's key points at: the one application of code beside it, citing the
   * document; or, where its source holds more than one, the document's own application, said to be one.
   */
  const servedEnd = (side: Side): { to: Side; cites: Fact; specification: boolean } =>
    side.prepared.code.length === 1 ? { to: { prepared: side.prepared, app: side.prepared.code[0]!, holds: side.prepared.code[0]! }, cites: side.app, specification: false } : { to: side, cites: side.app, specification: true };

  /* ------------------------------------------------------------- calls -- */

  for (const prepared of sources) {
    if (prepared.code.length === 0) continue;
    for (const fact of prepared.facts.values()) {
      if (!step()) break;
      if (fact.kind !== 'client' || fact.by !== 'spring' || fact.resolution !== 'resolved' || !prepared.conclusive(fact)) continue;
      const app = prepared.applicationOf(fact);
      if (!app || app.by !== 'spring') continue;
      const from: Side = { prepared, app, holds: fact };
      if (typeof fact.attrs?.host === 'string') {
        const key = hostKey(fact.attrs.host, fact.attrs.port);
        if (key === null) continue;
        const lister = onlyOne(served.get(key), servedAnywhere, `host ${key}`, hostWordsFor(key));
        if (!lister) continue;
        const end = servedEnd(lister);
        offer('calls', from, end.to, { kind: 'host', value: hostWords(key) }, ACROSS_SENTENCES.say('sameHost', [fact.attrs.host]), end.cites, end.specification);
        continue;
      }
      const service = typeof fact.attrs?.serviceName === 'string' ? fact.attrs.serviceName : undefined;
      if (service === undefined) continue;
      const to = onlyOne(named.get(service), namedAnything, `name ${service}`, {
        many: (count) => `${service} is the name of ${count} applications, so it does not say which one is which.`,
        unread: `${service} names an application that was not read to its end, so nothing is offered for it.`,
        anywhere: (side) => `An application in ${side.prepared.snapshot.source.name} is named by a setting the files do not settle, so ${service} is not matched.`,
      });
      if (to) offer('calls', from, to, { kind: 'service', value: service }, ACROSS_SENTENCES.say('serviceName', [service, service]));
    }
  }

  /* -------------------------------------------------------- messaging -- */

  /** By the way it is carried, whether it is an exchange, the brokers and the channel's name: who sends, and who receives. */
  const channels = new Map<string, { senders: Side[]; receivers: Side[]; broker: string; via: string; name: string }>();
  for (const prepared of sources) {
    if (prepared.code.length === 0) continue;
    // The brokers each application is set against, by how they carry: one set, or not known.
    const brokers = new Map<string, Fact | null>();
    for (const link of prepared.snapshot.links) {
      if (!step()) break;
      if (link.kind !== 'depends' || link.by !== 'spring' || typeof link.to !== 'string' || link.resolution !== 'resolved' || !prepared.conclusive(link)) continue;
      const broker = prepared.facts.get(link.to);
      const app = prepared.facts.get(link.from);
      if (!broker || broker.kind !== 'broker' || broker.by !== 'spring' || broker.resolution !== 'resolved' || !prepared.conclusive(broker) || !app || prepared.applicationOf(app) !== app) continue;
      // Brokers named only where they are read (`localhost`, a one-label name) are not the same brokers anywhere else.
      if (broker.attrs?.hostsAreKeys !== true) continue;
      const refused = hostRefusal(broker.name);
      if (refused) {
        note(`4 ${broker.name}`, `${broker.name} is not used to match: ${refused}.`);
        continue;
      }
      const via = typeof broker.attrs?.via === 'string' ? broker.attrs.via : '';
      if (!CARRIED.has(via)) continue;
      const key = `${app.id}\u0000${via}`;
      // Two sets for one application: which one a channel is on is not known.
      brokers.set(key, brokers.has(key) && brokers.get(key)?.id !== broker.id ? null : broker);
    }
    for (const link of prepared.snapshot.links) {
      if (!step()) break;
      if ((link.kind !== 'publishes' && link.kind !== 'consumes') || link.by !== 'spring' || typeof link.to !== 'string' || link.resolution !== 'resolved' || !prepared.conclusive(link)) continue;
      const part = prepared.facts.get(link.from);
      const channel = prepared.facts.get(link.to);
      if (!part || part.kind !== (link.kind === 'publishes' ? 'producer' : 'consumer') || part.resolution !== 'resolved' || !prepared.conclusive(part)) continue;
      if (!channel || channel.kind !== 'channel' || channel.resolution !== 'resolved' || !prepared.conclusive(channel)) continue;
      const via = typeof channel.attrs?.via === 'string' ? channel.attrs.via : '';
      if (!CARRIED.has(via)) continue;
      const app = prepared.applicationOf(part);
      if (!app || app.by !== 'spring') continue;
      const broker = brokers.get(`${app.id}\u0000${via}`);
      if (!broker) continue;
      // The broker's fact is the set of its hosts, and a virtual host's (`providers/spring.ts`): the same set, the same fact.
      const key = `${via}\u0000${channel.attrs?.exchange === true ? 'exchange' : 'queue'}\u0000${broker.id}\u0000${channel.name}`;
      let held = channels.get(key);
      if (!held) channels.set(key, (held = { senders: [], receivers: [], broker: broker.name, via, name: channel.name }));
      (link.kind === 'publishes' ? held.senders : held.receivers).push({ prepared, app, holds: part });
    }
  }
  for (const held of [...channels.values()].sort((a, b) => compare(`${a.via} ${a.broker} ${a.name}`, `${b.via} ${b.broker} ${b.name}`))) {
    const byId = (a: Side, b: Side) => compare(a.prepared.snapshot.source.id, b.prepared.snapshot.source.id) || compare(a.holds.id, b.holds.id);
    let pairs = 0;
    // Each sender with each receiver in another source: a fan-out is as many joins as it has ends.
    paired: for (const from of held.senders.sort(byId)) {
      for (const to of held.receivers.sort(byId)) {
        if (from.prepared === to.prepared || from.app.id === to.app.id) continue;
        if (pairs >= MAX_PAIRS) {
          note(`5 ${held.via} ${held.broker} ${held.name}`, `${held.name} has more senders and receivers than are paired; only the first ${MAX_PAIRS} pairs are offered.`);
          break paired;
        }
        if (!step()) break paired;
        pairs += 1;
        offer('publishes-consumes', from, to, { kind: 'channel', value: held.name, broker: held.broker, via: held.via }, ACROSS_SENTENCES.say('sameChannel', [held.name, held.broker]));
      }
    }
  }

  /* ------------------------------------------------------- same thing -- */

  for (const [key, listers] of [...described].sort(([a], [b]) => compare(a, b))) {
    if (!step()) break;
    if (!served.has(key)) continue;
    // One description listing it, read to its end, and one thing served there: otherwise the host says nothing of which is which.
    const from = onlyOne(listers, describedAnywhere, `described ${key}`, hostWordsFor(key));
    const lister = from && onlyOne(served.get(key), servedAnywhere, `host ${key}`, hostWordsFor(key));
    if (!from || !lister) continue;
    const end = servedEnd(lister);
    offer('same-thing', from, end.to, { kind: 'server', value: hostWords(key) }, ACROSS_SENTENCES.say('sameServer', [bareHost(key)]), end.cites, end.specification);
  }

  if (full) note('6', `Only the first ${MAX_CANDIDATES} candidates are offered.`);
  const candidates = [...out.values()].sort((a, b) => compare(a.id, b.id));
  return { candidates, notes: said(), partial, work };
}

/* ------------------------------------------------------------- words -- */

/** What a candidate says, as a sentence about the two ends: `orders-api calls payments-service`. */
export function candidateWords(candidate: Pick<Candidate, 'kind' | 'from' | 'to' | 'key'>, to: string = candidate.to.name): string {
  switch (candidate.kind) {
    // An end that is a specification's own application is said to be: what the document describes,
    // not one application of code beside it.
    case 'calls':
      return candidate.to.specification && to === candidate.to.name ? `${candidate.from.name} calls what the ${to} specification describes` : `${candidate.from.name} calls ${to}`;
    case 'publishes-consumes':
      return `${candidate.from.name} publishes ${candidate.key.value}, ${to} consumes it`;
    case 'same-thing':
      return candidate.to.specification && to === candidate.to.name ? `The ${candidate.from.name} specification describes what the ${to} specification does` : `The ${candidate.from.name} specification describes ${to}`;
  }
}

/** The key, in a few quiet words: `same host payments.internal`, `same topic on kafka-1.internal`. */
export function keyWords(key: CandidateKey): string {
  switch (key.kind) {
    case 'host':
      return `same host ${key.value}`;
    case 'service':
      return `same service name ${key.value}`;
    case 'channel':
      return `same ${key.via === 'kafka' ? 'topic' : 'queue'} on ${key.broker ?? 'the same brokers'}`;
    case 'server':
      return `same server host ${key.value}`;
  }
}

/* --------------------------------------------------------- decisions -- */

/**
 * What a person decided about a candidate. `confirmed`: drawn as they confirmed it. `ignored`: not
 * the same. `chosen`: the end in the other source is another fact, which they named. Kept with the
 * candidate's ends and key, so it can be said what it was about once the candidate is no longer
 * offered. Device-local, never in the diagram.
 */
export interface AcrossDecision {
  decided: 'confirmed' | 'ignored' | 'chosen';
  /** When, in milliseconds. */
  at: number;
  kind: CandidateKind;
  from: CandidateEnd;
  to: CandidateEnd;
  key: CandidateKey;
  /** For `chosen`: the fact of the other source the person named in place of `to`. */
  chosen?: { fact: string; name: string };
}

const CANDIDATE_ID = /^c_[0-9a-f]{16}$/;
const FACT_ID = /^f_[0-9a-f]{16}$/;

export const isCandidateId = (value: unknown): value is string => typeof value === 'string' && CANDIDATE_ID.test(value);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const short = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max && !/[\p{C}]/u.test(value);

function endFrom(raw: unknown): CandidateEnd | null {
  if (!isRecord(raw) || !short(raw.source, 128) || !short(raw.sourceName, 200) || typeof raw.fact !== 'string' || !FACT_ID.test(raw.fact) || !short(raw.name, 200)) return null;
  if (raw.specification !== undefined && raw.specification !== true) return null;
  return { source: raw.source, sourceName: raw.sourceName, fact: raw.fact, name: raw.name, ...(raw.specification === true ? { specification: true as const } : {}) };
}

/** The moments a decision may be dated: from 2000 to 2200. Anything else was not made by a person here. */
const EARLIEST = Date.UTC(2000, 0, 1);
const LATEST = Date.UTC(2200, 0, 1);

/**
 * A stored decision, held to its shape again: anything that is not one is not a decision. Read
 * from this device's storage, which another build or another tab may have written. With the key
 * it was stored under, it is one only when its own ends and key make that id: a body moved under
 * another candidate's id is not that candidate's decision.
 */
export function acrossDecisionOf(raw: unknown, id?: string): AcrossDecision | null {
  if (!isRecord(raw)) return null;
  const decided = raw.decided;
  if (decided !== 'confirmed' && decided !== 'ignored' && decided !== 'chosen') return null;
  if (typeof raw.at !== 'number' || !Number.isFinite(raw.at) || raw.at < EARLIEST || raw.at > LATEST) return null;
  if (!(CANDIDATE_KINDS as readonly unknown[]).includes(raw.kind)) return null;
  const from = endFrom(raw.from);
  const to = endFrom(raw.to);
  if (!from || !to || !isRecord(raw.key) || !(KEY_KINDS as readonly unknown[]).includes(raw.key.kind) || !short(raw.key.value, 260)) return null;
  const key: CandidateKey = { kind: raw.key.kind as KeyKind, value: raw.key.value, ...(short(raw.key.broker, 260) ? { broker: raw.key.broker } : {}), ...(short(raw.key.via, 32) ? { via: raw.key.via } : {}) };
  let chosen: AcrossDecision['chosen'];
  if (decided === 'chosen') {
    if (!isRecord(raw.chosen) || typeof raw.chosen.fact !== 'string' || !FACT_ID.test(raw.chosen.fact) || !short(raw.chosen.name, 200)) return null;
    chosen = { fact: raw.chosen.fact, name: raw.chosen.name };
  }
  const decision: AcrossDecision = { decided, at: raw.at, kind: raw.kind as CandidateKind, from, to, key, ...(chosen ? { chosen } : {}) };
  return id === undefined || candidateId(decision.kind, from, to, key) === id ? decision : null;
}

/** A decision about `candidate`, as it is kept. */
export function decisionFor(candidate: Candidate, decided: AcrossDecision['decided'], at: number, chosen?: { fact: string; name: string }): AcrossDecision {
  return { decided, at, kind: candidate.kind, from: { ...candidate.from }, to: { ...candidate.to }, key: { ...candidate.key }, ...(decided === 'chosen' && chosen ? { chosen: { ...chosen } } : {}) };
}

export interface Decided {
  id: string;
  decision: AcrossDecision;
  /** The candidate as it is offered now; absent when it is no longer offered. */
  candidate?: Candidate;
}

/**
 * The candidates split by what the person decided: the ones still to look at, and the ones
 * decided, each with the candidate when it is still offered. A decision whose candidate is no
 * longer offered is kept here, and said to be no longer offered: never dropped, never applied.
 */
export function withDecisions(candidates: readonly Candidate[], decisions: ReadonlyMap<string, AcrossDecision>): { open: Candidate[]; decided: Decided[] } {
  const offered = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const open = candidates.filter((candidate) => !decisions.has(candidate.id));
  const decided = [...decisions]
    .map(([id, decision]) => ({ id, decision, ...(offered.has(id) ? { candidate: offered.get(id)! } : {}) }))
    .sort((a, b) => b.decision.at - a.decision.at || compare(a.id, b.id));
  return { open, decided };
}
