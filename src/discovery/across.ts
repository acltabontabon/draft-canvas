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
  /** The sources the diagram lists, by id: a snapshot of any other is not read. All when absent. */
  listed?: readonly string[];
  /** Steps of work (`ACROSS_BUDGET`). */
  budget?: number;
}

export interface Across {
  candidates: Candidate[];
  /**
   * Keys that point at more than one thing on the other side (a host several documents list, a
   * name several applications carry), each said once: nothing is offered for them.
   */
  notes: Said[];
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
 * Whether a host names one machine whoever reads it: not this machine (`localhost`, `127.0.0.1`,
 * `0.0.0.0`, `host.docker.internal`, anything under `.localhost`), and not a name of one label
 * (`kafka`, `payments`), which a Compose network, a cluster's namespace or a search domain makes
 * mean a different machine in every place it is read. Two sources that both say `localhost:9092`
 * or `kafka:9092` say nothing about each other, so such a host is never a key.
 */
export function hostIsKey(host: string): boolean {
  const name = host.toLowerCase();
  if (!name.includes('.') || name === 'host.docker.internal' || name === 'gateway.docker.internal' || name.endsWith('.localhost')) return false;
  if (/^(?:127|0)\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$/.test(name)) return false;
  return true;
}
const SPEC_READERS: ReadonlySet<string> = new Set(['openapi', 'asyncapi']);
const CARRIED: ReadonlySet<string> = new Set(['kafka', 'rabbit']);
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** One source, read once: its facts by id, which of them rest on files read to their end, and what each is part of. */
interface Prepared {
  snapshot: Snapshot;
  facts: Map<string, Fact>;
  conclusive(item: Fact | Link): boolean;
  /** The application a fact is part of, the fact itself when it is one; `undefined` when none is usable. */
  applicationOf(fact: Fact): Fact | undefined;
  /** It holds an application of the code (Spring Boot) read to its end. */
  code: boolean;
  /** It holds specifications, and no code application and no build of code: a repository of specifications. */
  specs: boolean;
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
  let code = false;
  let specs = false;
  // A build of code of any kind (Maven, Gradle, Node, Go, Rust): whatever else it holds, a source
  // with one is not a repository of specifications alone.
  let built = false;
  for (const fact of facts.values()) {
    if (fact.kind === 'module' && fact.by === 'manifest' && fact.attrs?.project !== 'openapi') built = true;
    if (!usable(fact)) continue;
    if (fact.by === 'spring') code = true;
    else if (SPEC_READERS.has(fact.by)) specs = true;
  }
  return { snapshot, facts, conclusive, applicationOf, code, specs: specs && !code && !built };
}

/** The hosts an OpenAPI application lists among its servers, as `host:port` (the port empty when none is said). */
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

interface Side {
  prepared: Prepared;
  app: Fact;
  /** The fact that holds the key: a client, a producer, a consumer, an application. */
  holds: Fact;
}

const endOf = (side: Side): CandidateEnd => ({ source: side.prepared.snapshot.source.id, sourceName: side.prepared.snapshot.source.name, fact: side.app.id, name: side.app.name });

export function candidateId(kind: CandidateKind, from: { source: string; fact: string }, to: { source: string; fact: string }, key: Pick<CandidateKey, 'kind' | 'value'>): string {
  return `c_${shortHash('candidate', kind, from.source, from.fact, to.source, to.fact, key.kind, key.value)}`;
}

/**
 * The candidates between the latest snapshots of the sources one diagram is connected to. Each
 * source once: a second snapshot of a source already read is not read. In id order.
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
  const listed = options.listed ? new Set(options.listed) : null;
  const seen = new Set<string>();
  const sources: Prepared[] = [];
  // In source order, whatever order they were handed in: the same candidates either way.
  for (const snapshot of [...snapshots].sort((a, b) => compare(a.source.id, b.source.id))) {
    if (seen.has(snapshot.source.id) || (listed && !listed.has(snapshot.source.id))) continue;
    seen.add(snapshot.source.id);
    const prepared = prepare(snapshot, step);
    if (!prepared) return { candidates: [], notes: [], partial: true, work };
    sources.push(prepared);
  }
  const out = new Map<string, Candidate>();
  const offer = (kind: CandidateKind, from: Side, to: Side, key: CandidateKey, why: Said | null): void => {
    if (!why || from.prepared === to.prepared || out.size >= MAX_CANDIDATES) return;
    const ends = { from: endOf(from), to: endOf(to) };
    const id = candidateId(kind, ends.from, ends.to, key);
    // The same two applications on the same key, from another of their parts: one candidate, from
    // the first part in id order.
    if (out.has(id)) return;
    out.set(id, { id, kind, ...ends, key, why, evidence: { from: from.holds.refs.map((ref) => ({ ...ref })), to: to.holds.refs.map((ref) => ({ ...ref })) }, cites: { from: from.holds.id, to: to.holds.id } });
  };
  if (sources.length < 2) return { candidates: [], notes: [], partial, work };

  /* ------------------------------------------------- what each side holds -- */

  /** Where an OpenAPI document of a source that is not only specifications says it is served: `host:port` to the documents. */
  const servedAt = new Map<string, Side[]>();
  /** What `spring.application.name` settles each application of code to. */
  const named = new Map<string, Side[]>();
  /** Server hosts of OpenAPI documents in repositories of specifications. */
  const specServers = new Map<string, Side[]>();
  const push = <T>(map: Map<string, T[]>, key: string, value: T): void => {
    const held = map.get(key);
    if (held) held.push(value);
    else map.set(key, [value]);
  };
  /** Said once each, in the order of what they are about: a key that points at more than one thing. */
  const notes = new Map<string, Said>();
  const note = (about: string, said: Said | null): void => {
    if (said && !notes.has(about)) notes.set(about, said);
  };
  /**
   * The one thing a key points at on the other side, or nothing. A host several documents list is
   * a gateway or a shared front, and a name several applications carry is no one's: neither says
   * which one is which, so nothing is offered for it, and that is said once.
   */
  const onlyOne = (ends: readonly Side[] | undefined, about: string, shared: () => Said | null): Side | undefined => {
    if (!ends || ends.length === 0) return undefined;
    if (ends.length === 1) return ends[0];
    note(about, shared());
    return undefined;
  };
  const bareHost = (key: string): string => key.slice(0, key.lastIndexOf(':'));

  for (const prepared of sources) {
    for (const fact of prepared.facts.values()) {
      if (!step()) break;
      if (fact.kind !== 'application') continue;
      const app = prepared.applicationOf(fact);
      if (!app) continue;
      const side: Side = { prepared, app, holds: app };
      if (app.by === 'openapi') {
        for (const host of new Set(serverHostsOf(app).filter((entry) => hostIsKey(bareHost(entry))))) {
          // A document in a repository of specifications describes; it is not where anything is
          // deployed, so it is never what a client calls. It may describe what is (`same-thing`).
          push(prepared.specs ? specServers : servedAt, host, side);
        }
      }
      if (app.by === 'spring' && app.why === NAMED_BY_CONFIG) push(named, app.name, side);
    }
  }

  /* ------------------------------------------------------------- calls -- */

  for (const prepared of sources) {
    if (!prepared.code) continue;
    for (const fact of prepared.facts.values()) {
      if (!step()) break;
      if (fact.kind !== 'client' || fact.by !== 'spring' || fact.resolution !== 'resolved' || !prepared.conclusive(fact)) continue;
      const app = prepared.applicationOf(fact);
      if (!app || app.by !== 'spring') continue;
      const from: Side = { prepared, app, holds: fact };
      const host = typeof fact.attrs?.host === 'string' ? `${fact.attrs.host}:${typeof fact.attrs.port === 'number' ? fact.attrs.port : ''}` : undefined;
      if (host !== undefined && hostIsKey(String(fact.attrs!.host))) {
        const served = servedAt.get(host) ?? [];
        const to = onlyOne(served, `host ${host}`, () => ACROSS_SENTENCES.say('sharedHost', [String(fact.attrs!.host), served.length]));
        if (to) offer('calls', from, to, { kind: 'host', value: hostWords(host) }, ACROSS_SENTENCES.say('sameHost', [String(fact.attrs!.host)]));
      }
      const service = typeof fact.attrs?.serviceName === 'string' ? fact.attrs.serviceName : undefined;
      if (service !== undefined && host === undefined) {
        const carrying = named.get(service) ?? [];
        const to = onlyOne(carrying, `name ${service}`, () => ACROSS_SENTENCES.say('sharedName', [service, carrying.length]));
        if (to) offer('calls', from, to, { kind: 'service', value: service }, ACROSS_SENTENCES.say('serviceName', [service, service]));
      }
    }
  }

  /* -------------------------------------------------------- messaging -- */

  /** By the way it is carried, whether it is an exchange, the brokers and the channel's name: who sends, and who receives. */
  const channels = new Map<string, { senders: Side[]; receivers: Side[]; broker: string; via: string; name: string }>();
  for (const prepared of sources) {
    if (!prepared.code) continue;
    // The brokers each application is set against, by how they carry: one set, or not known.
    const brokers = new Map<string, Fact | null>();
    for (const link of prepared.snapshot.links) {
      if (!step()) break;
      if (link.kind !== 'depends' || link.by !== 'spring' || typeof link.to !== 'string' || link.resolution !== 'resolved' || !prepared.conclusive(link)) continue;
      const broker = prepared.facts.get(link.to);
      const app = prepared.facts.get(link.from);
      if (!broker || broker.kind !== 'broker' || broker.by !== 'spring' || broker.resolution !== 'resolved' || !prepared.conclusive(broker) || !app || prepared.applicationOf(app) !== app) continue;
      // Brokers named only where they are read (`localhost`, a one-label name) are not the same brokers anywhere else.
      if (broker.attrs?.hostsAreKeys !== true || !hostIsKey(broker.name)) continue;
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
      // The broker's fact is the set of its hosts (`providers/spring.ts`): the same set, the same fact.
      const key = `${via}\u0000${channel.attrs?.exchange === true ? 'exchange' : 'queue'}\u0000${broker.id}\u0000${channel.name}`;
      let held = channels.get(key);
      if (!held) channels.set(key, (held = { senders: [], receivers: [], broker: broker.name, via, name: channel.name }));
      (link.kind === 'publishes' ? held.senders : held.receivers).push({ prepared, app, holds: part });
    }
  }
  for (const held of [...channels.values()].sort((a, b) => compare(`${a.via} ${a.broker} ${a.name}`, `${b.via} ${b.broker} ${b.name}`))) {
    const byId = (a: Side, b: Side) => compare(a.prepared.snapshot.source.id, b.prepared.snapshot.source.id) || compare(a.holds.id, b.holds.id);
    let pairs = 0;
    for (const from of held.senders.sort(byId)) {
      for (const to of held.receivers.sort(byId)) {
        if (from.prepared === to.prepared) continue;
        if (pairs >= MAX_PAIRS || !step()) break;
        pairs += 1;
        offer('publishes-consumes', from, to, { kind: 'channel', value: held.name, broker: held.broker, via: held.via }, ACROSS_SENTENCES.say('sameChannel', [held.name, held.broker]));
      }
    }
  }

  /* ------------------------------------------------------- same thing -- */

  for (const [host, specs] of [...specServers].sort(([a], [b]) => compare(a, b))) {
    if (!step()) break;
    const served = servedAt.get(host);
    if (!served) continue;
    // One specification, and one application it is listed by: otherwise the host says nothing of which is which.
    const from = onlyOne(specs, `host ${host}`, () => ACROSS_SENTENCES.say('sharedHost', [bareHost(host), specs.length]));
    const to = onlyOne(served, `host ${host}`, () => ACROSS_SENTENCES.say('sharedHost', [bareHost(host), served.length]));
    if (from && to) offer('same-thing', from, to, { kind: 'server', value: hostWords(host) }, ACROSS_SENTENCES.say('sameServer', [bareHost(host)]));
  }

  const candidates = [...out.values()].sort((a, b) => compare(a.id, b.id));
  return { candidates, notes: [...notes].sort(([a], [b]) => compare(a, b)).map(([, said]) => said), partial, work };
}

/* ------------------------------------------------------------- words -- */

/** What a candidate says, as a sentence about the two ends: `orders-api calls payments-service`. */
export function candidateWords(candidate: Pick<Candidate, 'kind' | 'from' | 'to' | 'key'>, to: string = candidate.to.name): string {
  switch (candidate.kind) {
    case 'calls':
      return `${candidate.from.name} calls ${to}`;
    case 'publishes-consumes':
      return `${candidate.from.name} publishes ${candidate.key.value}, ${to} consumes it`;
    case 'same-thing':
      return `The ${candidate.from.name} specification describes ${to}`;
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
  return { source: raw.source, sourceName: raw.sourceName, fact: raw.fact, name: raw.name };
}

/**
 * A stored decision, held to its shape again: anything that is not one is not a decision. Read
 * from this device's storage, which another build or another tab may have written.
 */
export function acrossDecisionOf(raw: unknown): AcrossDecision | null {
  if (!isRecord(raw)) return null;
  const decided = raw.decided;
  if (decided !== 'confirmed' && decided !== 'ignored' && decided !== 'chosen') return null;
  if (typeof raw.at !== 'number' || !Number.isFinite(raw.at) || raw.at < 0) return null;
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
  return { decided, at: raw.at, kind: raw.kind as CandidateKind, from, to, key, ...(chosen ? { chosen } : {}) };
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
