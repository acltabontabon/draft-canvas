/**
 * What the Sources panel says, worked out from a snapshot: the rows, their words, and the choice a
 * person's ticks become. Pure, so every sentence the panel shows can be held to in a test.
 *
 * The words are facts about a read, never a judgement of what was read. A row says what it is and
 * the one thing that tells it from another of the same name; that it was `inferred`, when it was; a
 * file was read or was not; a difference between two reads is `new`, `changed`, `no longer found`
 * or `not compared`. Nothing here counts, scores or ranks.
 *
 * What a snapshot alone decides (the tree, the words, how two reads differ) is worked out once for
 * a pair of snapshots and kept; only which rows are already drawn is read from the diagram, so an
 * edit while the panel is open costs one pass over the diagram's references and nothing more.
 */

import { drawnAsShape, overviewOf, type DiscoverySelection } from '../../../agent/discovered';
import { canCreateInside, roomsOf } from '../../../depth/tree';
import { folderOf, type Fact, type FactKind, type Resolution, type Snapshot, type UnitState } from '../../../discovery/contract';
import { compareSnapshots, STANDING_WORDS, type Standing } from '../../../discovery/diff';
import { displayNameFor } from '../../../document/factory';
import type { DraftDocument, DraftNode } from '../../../document/types';
import { relativeTime } from '../../../lib/relativeTime';

export type GroupKey = 'applications' | 'stores' | 'channels' | 'outside' | 'projects' | 'other';

/**
 * The headings, in the order they are shown. Each holds the facts that are part of nothing, by
 * what they are; a fact a reader said is part of another is listed under that one, as a tree.
 */
export const GROUPS: readonly { key: GroupKey; title: string }[] = [
  { key: 'applications', title: 'Applications' },
  { key: 'stores', title: 'Stores' },
  { key: 'channels', title: 'Brokers and channels' },
  { key: 'outside', title: 'Outside systems' },
  { key: 'projects', title: 'Projects in the folder' },
  { key: 'other', title: 'Other' },
];

/** Where a fact that is part of nothing is listed, by what it is. */
const GROUP_OF: Readonly<Record<FactKind, GroupKey>> = {
  application: 'applications',
  store: 'stores',
  broker: 'channels',
  channel: 'channels',
  external: 'outside',
  module: 'projects',
  component: 'other',
  'entry-point': 'other',
  client: 'other',
  producer: 'other',
  consumer: 'other',
  schedule: 'other',
};

/** What kind of project a reader said a folder holds (`attrs.project`), in plain words. */
const PROJECT_WORDS: Readonly<Record<string, string>> = {
  maven: 'a Maven project',
  gradle: 'a Gradle project',
  node: 'a Node package',
  go: 'a Go module',
  rust: 'a Rust crate',
  openapi: 'an OpenAPI description',
};

/** `a Node package`, when the reader said what kind of project it is; nothing when it did not. */
export function projectWords(fact: Fact): string | undefined {
  const project = fact.attrs?.project;
  return fact.kind === 'module' && typeof project === 'string' ? PROJECT_WORDS[project] : undefined;
}

/** What something goes through (`attrs.via`), as it is written by the people who use it. */
const VIA_WORDS: Readonly<Record<string, string>> = {
  kafka: 'Kafka',
  rabbit: 'RabbitMQ',
  jms: 'JMS',
  sqs: 'SQS',
  stream: 'Spring Cloud Stream',
  'application-event': 'application event',
  feign: 'Feign',
  'rest-client': 'RestClient',
  'rest-template': 'RestTemplate',
  'web-client': 'WebClient',
  'http-exchange': 'HTTP interface',
};

const KIND_WORDS: Readonly<Record<FactKind, string>> = {
  application: 'application',
  module: 'module',
  'entry-point': 'entry point',
  component: 'component',
  client: 'client',
  producer: 'producer',
  consumer: 'consumer',
  channel: 'channel',
  broker: 'broker',
  store: 'store',
  schedule: 'schedule',
  external: 'outside system',
};

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.length > 0 ? value : undefined);

/**
 * What a row is, in the quiet words after its name: the kind, and the one attribute that tells it
 * from another row of the same name. `client · Feign · payments.internal`, `store · PostgreSQL`,
 * `component · repository of Order`. Only what the reader said: an attribute it did not give is
 * left out, and nothing is made up from a name.
 */
export function labelOf(fact: Fact): string {
  const attrs = fact.attrs ?? {};
  const via = text(attrs.via);
  const through = via === undefined ? undefined : (VIA_WORDS[via] ?? via);
  const parts: (string | undefined)[] = [];
  switch (fact.kind) {
    case 'module':
      parts.push(projectWords(fact) ?? KIND_WORDS.module);
      break;
    case 'entry-point': {
      const stereotype = text(attrs.stereotype);
      parts.push(KIND_WORDS['entry-point'], stereotype === 'rest-controller' ? 'REST controller' : stereotype === 'controller' ? 'controller' : undefined);
      break;
    }
    case 'client':
      parts.push(KIND_WORDS.client, through, text(attrs.host));
      break;
    case 'producer':
    case 'consumer':
      // An event inside the application is told apart by which event it is, not by how it travels.
      parts.push(KIND_WORDS[fact.kind], via === 'application-event' && text(attrs.event) ? `${through} ${text(attrs.event)}` : through);
      break;
    case 'channel':
      parts.push(KIND_WORDS.channel, through);
      break;
    case 'store':
    case 'broker':
      parts.push(KIND_WORDS[fact.kind], text(attrs.technology));
      break;
    case 'component': {
      const stereotype = text(attrs.stereotype);
      const entity = text(attrs.entity);
      const type = text(attrs.type);
      const what =
        stereotype === 'repository' ? (entity ? `repository of ${entity}` : 'repository') : stereotype === 'bean' ? (type ? `bean of type ${type}` : 'bean') : stereotype === 'component' ? undefined : stereotype;
      parts.push(KIND_WORDS.component, what);
      break;
    }
    case 'schedule':
      // Said only when the reader gave a trigger that reads as one: how often, or the cron
      // expression as written. Its kind alone (`fixed-delay`) says nothing a schedule can be read from.
      parts.push(KIND_WORDS.schedule, typeof attrs.everyMs === 'number' ? everyWords(attrs.everyMs) : text(attrs.cron) ? `cron ${text(attrs.cron)}` : undefined);
      break;
    default:
      parts.push(KIND_WORDS[fact.kind]);
  }
  return parts.filter(Boolean).join(' · ');
}

const UNITS: readonly [number, string][] = [
  [86_400_000, 'day'],
  [3_600_000, 'hour'],
  [60_000, 'minute'],
  [1_000, 'second'],
  [1, 'millisecond'],
];

/**
 * `every 15 minutes`, `every hour`, `every 90 seconds`: an interval in the largest unit it is a
 * whole number of, so nothing is rounded and nothing is left in milliseconds that reads as minutes.
 */
export function everyWords(ms: number): string | undefined {
  if (!Number.isSafeInteger(ms) || ms <= 0) return undefined;
  const [size, unit] = UNITS.find(([each]) => ms % each === 0)!;
  const count = ms / size;
  return count === 1 ? `every ${unit}` : `every ${count} ${unit}s`;
}

/** How a fact is known, in the panel's words. */
export const ORIGIN_WORDS = { found: 'found in source', inferred: 'inferred' } as const;

/** What a fact's resolution is called when it is not plainly resolved. */
export const RESOLUTION_WORDS: Readonly<Record<Exclude<Resolution, 'resolved'>, string>> = {
  unresolved: 'not resolved',
  ambiguous: 'more than one fits',
  conditional: 'only under a condition',
};

/** The differences a second read can show on a row; `same` shows nothing. */
export type Difference = Exclude<Standing, 'same'>;
export const DIFFERENCES: readonly Difference[] = ['new', 'changed', 'gone', 'inconclusive'];
export const differenceWords = (difference: Difference): string => STANDING_WORDS[difference];

/** The node types a fact of each kind may be said to be (`This is ‹shape›`). */
const SAME_AS: Readonly<Record<FactKind, readonly string[]>> = {
  application: ['service', 'component'],
  module: ['service', 'module', 'component'],
  component: ['component', 'module'],
  store: ['database'],
  channel: ['queue'],
  broker: ['service', 'queue'],
  external: ['external-system'],
  'entry-point': ['service', 'component', 'module'],
  client: ['service', 'component', 'module', 'external-system'],
  producer: ['service', 'component', 'module'],
  consumer: ['service', 'component', 'module'],
  schedule: ['service', 'component', 'module'],
};

export interface FactRow {
  /** The row's own id: its fact's, which is the id a tick carries. */
  id: string;
  fact: Fact;
  /** The heading a row that is part of nothing is listed under. */
  group: GroupKey;
  /** What it is: `client · Feign · payments.internal`. */
  label: string;
  /**
   * How it is known: `found in source` or `inferred`. A row says it only when it is `inferred`
   * (`said`): found in source and resolved is the plain case, said once when the row is opened.
   */
  known: string;
  /** What the row itself says about how it is known: `inferred`, or nothing. */
  said?: string;
  /** The row it is part of. */
  parent?: { id: string; name: string };
  /** What a reader said is part of it, by name. */
  children: FactRow[];
  /** 1 for a row that is part of nothing. */
  level: number;
  /** Among what a person is shown first (`overviewOf`): what there is and what it talks to. */
  overview: boolean;
  /** Whether choosing it draws a shape (`drawnAsShape`). An endpoint, a producer, a consumer and a schedule are details of what they belong to, and are never ticked on their own. */
  drawable: boolean;
  /**
   * The same thing as read a second time, shown as this one row: by another reader from the same
   * file or folder (`reader`), or as a project in the folder an application was read from
   * (`project`). Folded only on where they were read, never on a name. Each one's places are listed
   * when the row is opened.
   */
  also: { fact: Fact; how: 'reader' | 'project' }[];
  /** Its resolution in words, when it is not resolved. */
  state?: string;
  /** How it stands against the read before, when there was one and it differs. */
  difference?: Difference;
  /** Its reader's version differs between the two reads: the difference may be the reader's. */
  reader?: boolean;
  /** Why a comparison could not say, for `inconclusive`. */
  unsure?: string;
  /** In the read before and not in this one: shown, never chosen. */
  past?: boolean;
}

/* ------------------------------------------------------------- coverage -- */

export interface Coverage {
  /** Files a reader chose that no reader read. A file two readers chose is one file. */
  notRead: number;
  /** The same, by why, in the order they are said. */
  parts: { words: string; count: number }[];
  /** Files read, but not to their end. */
  partial: number;
  /** The files themselves, one line each, for the list behind the sentence. */
  files: { path: string; words: string; reason?: string }[];
  /** The listing did not reach every file. */
  listingStopped: boolean;
}

const STATE_WORDS: Readonly<Record<Exclude<UnitState, 'scanned' | 'absent'>, string>> = {
  skipped: 'skipped',
  unsupported: 'not supported',
  'not-scanned': 'not reached',
  budget: 'not reached',
  cancelled: 'not reached',
  failed: 'could not be read',
  unresolved: 'not read to the end',
};

/**
 * A reader's reason that says no more than the state's own words: shown beside them it reads
 * twice ("could not be read  It could not be read."), so it is left out. The sentence is the one
 * `discovery/sentences.ts` declares for it.
 */
const RESTATES: Readonly<Partial<Record<UnitState, string>>> = { failed: 'It could not be read.' };

/** How far from read a state is, for a file more than one reader chose: the least of them is the file's. */
const FAR: Readonly<Record<UnitState, number>> = { scanned: 0, unresolved: 1, skipped: 2, unsupported: 3, 'not-scanned': 4, budget: 4, cancelled: 4, failed: 5, absent: 6 };

/**
 * What of a snapshot was not read, or `null` when everything a reader chose was read to its end
 * under a full listing.
 *
 * It counts files, never units: two readers may choose one file (a build file is read for the kind
 * of project it is and again for what it declares), and each gives it a unit. A file was read if
 * any reader read it; otherwise it is as near to read as its nearest reader got.
 */
export function coverageOf(snapshot: Snapshot): Coverage | null {
  const nearest = new Map<string, { state: UnitState; reason?: string }>();
  for (const unit of snapshot.units) {
    const known = nearest.get(unit.path);
    if (!known || FAR[unit.state] < FAR[known.state]) nearest.set(unit.path, { state: unit.state, ...(unit.reason ? { reason: unit.reason } : {}) });
  }
  const counts = new Map<string, number>();
  const files: Coverage['files'] = [];
  let notRead = 0;
  let partial = 0;
  for (const [path, { state, reason }] of nearest) {
    // A file that is gone was not there to read: its facts say "no longer found", and it is no gap in this read.
    if (state === 'scanned' || state === 'absent') continue;
    const words = STATE_WORDS[state];
    files.push({ path, words, ...(reason && reason !== RESTATES[state] ? { reason } : {}) });
    if (state === 'unresolved') {
      partial += 1;
      continue;
    }
    notRead += 1;
    counts.set(words, (counts.get(words) ?? 0) + 1);
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const listingStopped = !snapshot.listing.complete;
  if (notRead === 0 && partial === 0 && !listingStopped) return null;
  return { notRead, partial, parts: [...counts].map(([words, count]) => ({ words, count })), files, listingStopped };
}

/** `12 files were not read: 9 skipped, 3 not supported.` */
export function coverageSentences(coverage: Coverage): string[] {
  const out: string[] = [];
  if (coverage.notRead > 0) {
    const parts = coverage.parts.map((part) => `${part.count} ${part.words}`).join(', ');
    out.push(`${coverage.notRead} ${coverage.notRead === 1 ? 'file was' : 'files were'} not read: ${parts}.`);
  }
  if (coverage.partial > 0) out.push(`${coverage.partial} ${coverage.partial === 1 ? 'file was' : 'files were'} not read to the end.`);
  if (coverage.listingStopped) out.push('The listing stopped early, so this is not everything.');
  return out;
}

/** When a snapshot was read and at what revision, in words. Never says the tree was clean. */
export function readLine(snapshot: Snapshot | undefined): string {
  if (!snapshot) return 'Not read yet';
  const at = Date.parse(snapshot.taken.at);
  const when = Number.isFinite(at) ? relativeTime(at) : 'earlier';
  const commit = snapshot.revision.commit;
  if (!commit) return `Read ${when}, from the folder as it was`;
  return `Read ${when} at ${commit.slice(0, 7)}${snapshot.revision.dirty === true ? ', with changes not committed' : ''}`;
}

/* ----------------------------------------------------------------- rows -- */

/** Shapes that cite something from `sourceId`, by the place cited: the file, and the name in it. */
function citedPlaces(file: DraftDocument, sourceId: string): Map<string, { id: string; path: string[] }> {
  const places = new Map<string, { id: string; path: string[] }>();
  if (!(file.sources ?? []).some((source) => source.id === sourceId)) return places;
  for (const room of roomsOf(file)) {
    for (const node of room.graph.nodes) {
      for (const entry of node.evidence ?? []) {
        if (entry.source !== sourceId) continue;
        const key = `${entry.path}\u0000${entry.symbol ?? ''}`;
        if (!places.has(key)) places.set(key, { id: node.id, path: [...room.path] });
      }
    }
  }
  return places;
}

/** How many references in `file` name `sourceId`, on shapes and connectors, in every view. */
export function referencesNaming(file: DraftDocument, sourceId: string): number {
  let total = 0;
  for (const room of roomsOf(file)) {
    for (const node of room.graph.nodes) for (const entry of node.evidence ?? []) if (entry.source === sourceId) total += 1;
    for (const edge of room.graph.edges) for (const entry of edge.evidence ?? []) if (entry.source === sourceId) total += 1;
  }
  return total;
}

/** What two snapshots decide between them, whatever the diagram holds. */
interface Structure {
  /** Every row, in no order a person sees. */
  rows: FactRow[];
  byId: ReadonlyMap<string, FactRow>;
  /** The rows that are part of nothing, under their headings, by name. */
  roots: Readonly<Record<GroupKey, FactRow[]>>;
  /**
   * The rows open to begin with: the ones that hold something of the overview, so what a person is
   * shown first is the overview and nothing under it.
   */
  opened: readonly string[];
  /** How many rows differ from the read before, by how. All zero when there was none. */
  differences: Readonly<Record<Difference, number>>;
  /** A reader's version differs between the two reads. */
  readerChanged: boolean;
}

export interface SourceRows extends Structure {
  /** By row id: the shape that already cites it from this source, and the view it is in. */
  drawn: ReadonlyMap<string, { id: string; path: string[] }>;
}

const byName = (a: FactRow, b: FactRow): number => a.fact.name.localeCompare(b.fact.name) || a.label.localeCompare(b.label) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/**
 * Where a row stands among its parent's: how the thing is organised first (its modules), then
 * what is in it, then what it owns outside itself (a channel or a store of its own).
 */
const STANDING: Readonly<Partial<Record<FactKind, number>>> = { module: 0, channel: 2, broker: 2, store: 2, external: 2 };
const amongParts = (a: FactRow, b: FactRow): number => (STANDING[a.fact.kind] ?? 1) - (STANDING[b.fact.kind] ?? 1) || byName(a, b);

/** The one folder every place of `fact` is in, or `undefined` when it was read from more than one, or from none. */
function folderRead(fact: Fact): string | undefined {
  const folders = new Set(fact.refs.map((ref) => folderOf(ref.path)));
  return folders.size === 1 ? [...folders][0] : undefined;
}

/**
 * Facts that are one thing read twice: the id of each one folded away, to the id of the fact whose
 * row it joins, and how.
 *
 * Only on where they were read, and only when that leaves no doubt.
 *
 * - Two readers report the same kind of thing from the same place: a file both read it from, or
 *   the one folder each read it from, where neither reader reports another of that kind. A build
 *   module is read by the reader of project kinds and again by the reader of what it declares.
 * - An application and a project, each the only one of its kind read from one folder.
 *
 * Two things that share a name and nothing else stay two rows.
 */
function sameThing(facts: readonly Fact[]): Map<string, { into: string; how: 'reader' | 'project' }> {
  const folded = new Map<string, { into: string; how: 'reader' | 'project' }>();
  // Same kind, by place: a file, or the single folder.
  const at = new Map<string, Fact[]>();
  const put = (key: string, fact: Fact) => {
    const list = at.get(key);
    if (list) list.push(fact);
    else at.set(key, [fact]);
  };
  for (const fact of facts) {
    for (const path of new Set(fact.refs.map((ref) => ref.path))) put(`${fact.kind}\u0000file\u0000${path}`, fact);
    const folder = folderRead(fact);
    if (folder !== undefined) put(`${fact.kind}\u0000folder\u0000${folder}`, fact);
  }
  const head = (id: string): string => folded.get(id)?.into ?? id;
  for (const key of [...at.keys()].sort()) {
    const found = at.get(key)!;
    const readers = new Set(found.map((fact) => fact.by));
    // One from each of two readers or more: any other count is two things, or one reader's own.
    if (found.length < 2 || readers.size !== found.length) continue;
    // The one with the most places speaks for the row; then the lower id, so the answer is the same every time.
    const ordered = [...found].sort((a, b) => b.refs.length - a.refs.length || (a.id < b.id ? -1 : 1));
    const into = head(ordered[0]!.id);
    for (const fact of ordered.slice(1)) if (head(fact.id) !== into && !folded.has(fact.id) && fact.id !== into) folded.set(fact.id, { into, how: 'reader' });
  }
  // An application and a project of one folder.
  const applications = new Map<string, Fact[]>();
  const projects = new Map<string, Fact[]>();
  for (const fact of facts) {
    if (folded.has(fact.id) || fact.within !== undefined || (fact.kind !== 'application' && fact.kind !== 'module')) continue;
    const folder = folderRead(fact);
    if (folder === undefined) continue;
    const into = fact.kind === 'application' ? applications : projects;
    into.set(folder, [...(into.get(folder) ?? []), fact]);
  }
  for (const [folder, found] of applications) {
    const beside = projects.get(folder);
    if (found.length === 1 && beside?.length === 1) folded.set(beside[0]!.id, { into: found[0]!.id, how: 'project' });
  }
  return folded;
}

const structures = new WeakMap<Snapshot, { previous: Snapshot | undefined; value: Structure }>();

/** What `latest` holds as rows, against `previous` when there is one. Kept for the pair: a snapshot does not change. */
function structureOf(latest: Snapshot, previous?: Snapshot): Structure {
  const kept = structures.get(latest);
  if (kept && kept.previous === previous) return kept.value;

  const comparison = previous ? compareSnapshots(previous, latest) : undefined;
  const compared = new Map((comparison?.facts ?? []).map((item) => [item.id, item]));
  const differences: Record<Difference, number> = { new: 0, changed: 0, gone: 0, inconclusive: 0 };
  const known = new Map(latest.facts.map((fact) => [fact.id, fact]));
  const overview = new Set(overviewOf(latest));

  const make = (fact: Fact, past: boolean): FactRow => {
    const item = compared.get(fact.id);
    const difference = item && item.standing !== 'same' ? item.standing : undefined;
    return {
      id: fact.id,
      fact,
      group: GROUP_OF[fact.kind],
      label: labelOf(fact),
      known: ORIGIN_WORDS[fact.origin],
      ...(fact.origin === 'inferred' ? { said: ORIGIN_WORDS.inferred } : {}),
      children: [],
      level: 1,
      overview: !past && overview.has(fact.id),
      drawable: !past && drawnAsShape(fact, known),
      also: [],
      ...(fact.resolution === 'resolved' ? {} : { state: RESOLUTION_WORDS[fact.resolution] }),
      ...(difference ? { difference } : {}),
      ...(item?.reader ? { reader: true } : {}),
      ...(item?.why ? { unsure: item.why } : {}),
      ...(past ? { past: true } : {}),
    };
  };

  const made = new Map<string, FactRow>();
  for (const fact of latest.facts) made.set(fact.id, make(fact, false));
  // One thing read twice is one row. Said apart when either differs from the read before: a
  // difference is about one of them, not both.
  const rowOf = new Map<string, FactRow>();
  const folded = sameThing(latest.facts);
  for (const [id, row] of made) {
    const fold = folded.get(id);
    const into = fold === undefined ? undefined : made.get(fold.into);
    if (fold && into && !row.difference && !into.difference && !folded.has(into.id)) {
      into.also.push({ fact: row.fact, how: fold.how });
      if (row.overview) into.overview = true;
      rowOf.set(id, into);
    } else rowOf.set(id, row);
  }
  const rows = [...new Set(rowOf.values())];
  // What only the read before holds: no longer found, or not compared. Shown so the line above the list has rows to go to.
  const past: FactRow[] = [];
  for (const item of comparison?.facts ?? []) if (!item.after && item.before) past.push(make(item.before, true));
  for (const row of past) rowOf.set(row.id, row);
  rows.push(...past);
  for (const row of rows) if (row.difference) differences[row.difference] += 1;

  // The tree: a row is under the row that holds what any reading of it is part of.
  const roots: Record<GroupKey, FactRow[]> = { applications: [], stores: [], channels: [], outside: [], projects: [], other: [] };
  for (const row of rows) {
    const within = [row.fact, ...row.also.map((entry) => entry.fact)].map((fact) => (fact.within === undefined ? undefined : rowOf.get(fact.within))).find((parent) => parent !== undefined && parent !== row);
    if (within) {
      row.parent = { id: within.id, name: within.fact.name };
      within.children.push(row);
    }
  }
  // A ring of parents is nobody's root: such rows are listed for what they are.
  const reached = new Set<FactRow>();
  const settle = (row: FactRow, level: number) => {
    if (reached.has(row)) return;
    reached.add(row);
    row.level = level;
    row.children = row.children.filter((child) => !reached.has(child)).sort(amongParts);
    for (const child of row.children) settle(child, level + 1);
  };
  for (const row of rows) if (!row.parent) settle(row, 1);
  for (const row of rows) {
    if (reached.has(row)) continue;
    delete row.parent;
    settle(row, 1);
  }
  for (const row of rows) if (!row.parent) roots[row.group].push(row);
  for (const key of Object.keys(roots) as GroupKey[]) roots[key].sort(byName);

  const value: Structure = {
    rows,
    byId: new Map(rows.map((row) => [row.id, row])),
    roots,
    opened: rows.filter((row) => row.children.some((child) => child.overview)).map((row) => row.id),
    differences,
    readerChanged: comparison?.reader === 'changed',
  };
  structures.set(latest, { previous, value });
  return value;
}

/**
 * The rows for one source: every fact of the latest read as a tree under the heading that is true
 * of it, with what it is, how it stands against the read before, and the shape that already draws
 * it. What the read before found and this one did not is listed too, said to be no longer found,
 * and cannot be chosen.
 */
export function rowsOf(file: DraftDocument, sourceId: string, latest: Snapshot, previous?: Snapshot): SourceRows {
  const structure = structureOf(latest, previous);
  const places = citedPlaces(file, sourceId);
  const drawn = new Map<string, { id: string; path: string[] }>();
  if (places.size > 0) {
    for (const row of structure.rows) {
      if (row.past) continue;
      for (const fact of [row.fact, ...row.also.map((entry) => entry.fact)]) {
        const found = fact.refs.map((ref) => places.get(`${ref.path}\u0000${ref.symbol ?? ''}`)).find((place) => place !== undefined);
        if (!found) continue;
        drawn.set(row.id, found);
        break;
      }
    }
  }
  return { ...structure, drawn };
}

/** `Since the last read: 2 new · 1 no longer found · 3 not compared`, as its parts: only the ones that are not zero. */
export function differenceParts(differences: Readonly<Record<Difference, number>>): { difference: Difference; label: string }[] {
  return DIFFERENCES.filter((difference) => differences[difference] > 0).map((difference) => ({ difference, label: `${differences[difference]} ${differenceWords(difference)}` }));
}

/** Whether a row can be ticked: in the latest read, drawn as a shape of its own, and not already one. */
export const selectable = (rows: Pick<SourceRows, 'drawn'>, row: FactRow): boolean => !row.past && row.drawable && !rows.drawn.has(row.id);

/**
 * What a row shows under it while it is open. What is of the overview comes first and is always
 * there; the rest (component candidates, producers, consumers, schedules, single endpoints) is the
 * detail, there once the person asks for it (`rest`), or at once in a row that holds nothing else.
 */
export function childrenShown(row: FactRow, rest: boolean): { shown: FactRow[]; held: number } {
  const first = row.children.filter((child) => child.overview);
  if (first.length === 0 || rest) return { shown: [...first, ...row.children.filter((child) => !child.overview)], held: 0 };
  return { shown: first, held: row.children.length - first.length };
}

/**
 * The choice `Add to the diagram` makes of the ticked rows: the facts, and every link the snapshot
 * holds between two of them, or between one of them and a fact that is already a shape. A link
 * between two shapes that were both there before is not part of this choice, and neither is one
 * between a thing and something inside it.
 */
export function selectionFor(snapshot: Snapshot, rows: SourceRows, chosen: ReadonlySet<string>, view: readonly string[], inside?: string): DiscoverySelection {
  const facts = rows.rows.filter((row) => chosen.has(row.id) && selectable(rows, row)).map((row) => row.id);
  const picked = new Set(facts);
  const drawn = new Set(rows.drawn.keys());
  const known = new Map(snapshot.facts.map((fact) => [fact.id, fact]));
  /** Whether `whole` is something `part` is part of, however far up. */
  const holds = (whole: string, part: string): boolean => {
    for (let above = known.get(part)?.within, steps = 0; above !== undefined && steps < 16; above = known.get(above)?.within, steps += 1) if (above === whole) return true;
    return false;
  };
  const links = snapshot.links
    .filter((link) => link.kind !== 'contains' && typeof link.to === 'string' && (picked.has(link.from) || picked.has(link.to)) && (picked.has(link.from) || drawn.has(link.from)) && (picked.has(link.to) || drawn.has(link.to)))
    // A link between a thing and what is inside it is shown by where the shape is: no connector is
    // drawn for it, so it is no part of what is asked for.
    .filter((link) => !holds(link.from, link.to as string) && !holds(link.to as string, link.from))
    .map((link) => link.id);
  // Which shape each fact that is already drawn is: the one that cites it from this source, the
  // same rule the rows say "Drawn" by. So a part goes inside the shape its whole was said to be
  // (`This is Orders`), and a link reaches it, whatever id that shape has. Nothing is written on them.
  const drawnAs: Record<string, string> = {};
  for (const [id, shape] of rows.drawn) {
    const row = rows.byId.get(id);
    for (const fact of row ? [row.fact, ...row.also.map((entry) => entry.fact)] : []) drawnAs[fact.id] = shape.id;
  }
  return { facts, links, view: [...view], ...(Object.keys(drawnAs).length > 0 ? { drawnAs } : {}), ...(inside === undefined ? {} : { inside }) };
}

/** The choice `This is ‹shape›` makes: the fact's references go on that shape, and nothing else is added. */
export function attachFor(factId: string, shapeId: string): DiscoverySelection {
  return { drawnAs: { [factId]: shapeId }, attach: [factId] };
}

/** Whether `node` is a shape a fact of this kind may be said to be. */
export function mayBe(fact: Fact, node: DraftNode): boolean {
  return SAME_AS[fact.kind].includes(node.type);
}

/**
 * Whether the ticked rows are parts of one thing, and `node` can hold a view of its own: when
 * `Add inside ‹shape›` is offered.
 */
export function mayGoInside(rows: readonly FactRow[], node: DraftNode): boolean {
  if (rows.length === 0 || !canCreateInside(node)) return false;
  const parent = rows[0]!.parent?.id;
  return parent !== undefined && rows.every((row) => row.parent?.id === parent);
}

/** How a shape is named in a button. */
export function shapeName(node: DraftNode): string {
  return displayNameFor(node);
}

const some = (count: number, one: string): string => `${count} ${count === 1 ? one : `${one}s`}`;

/**
 * `4 shapes and 3 connectors`, `1 shape`, `2 references`: what a preview would add, in words. When
 * some of it goes inside shapes (`inside`: how many shapes, in how many views), that is said, since
 * the view on screen shows only its own: `1 shape, with 9 more in 3 views inside it, and 4 connectors`.
 */
export function addedWords(shapes: number, connectors: number, references: number, inside?: { shapes: number; views: number }): string {
  const links = connectors > 0 ? some(connectors, 'connector') : '';
  if (inside && inside.shapes > 0) {
    const views = some(inside.views, 'view');
    const here = shapes - inside.shapes;
    // All of it goes inside what is already drawn: nothing new is in the view on screen.
    const what = here > 0 ? `${some(here, 'shape')}, with ${inside.shapes} more in ${views} inside ${here === 1 ? 'it' : 'them'}` : `${some(inside.shapes, 'shape')} in ${views} inside what is drawn`;
    return links ? `${what}, and ${links}` : what;
  }
  const parts = [shapes > 0 ? some(shapes, 'shape') : '', links].filter(Boolean);
  if (parts.length === 0) return some(references, 'reference');
  return parts.join(' and ');
}

/** The folders a snapshot's files sit in, for completing a path as it is typed. Bounded. */
export function foldersOf(snapshot: Snapshot | undefined, limit = 400): string[] {
  const folders = new Set<string>();
  for (const unit of snapshot?.units ?? []) {
    const parts = unit.path.split('/');
    for (let depth = 1; depth < parts.length && folders.size < limit; depth += 1) folders.add(parts.slice(0, depth).join('/'));
    if (folders.size >= limit) break;
  }
  return [...folders].sort();
}
