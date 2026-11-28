/**
 * What the Sources panel says, worked out from a snapshot: the rows, their words, and the choice a
 * person's ticks become. Pure, so every sentence the panel shows can be held to in a test.
 *
 * The words are facts about a read, never a judgement of what was read. A fact is `found in
 * source` or `inferred`; a file was read or was not; a difference between two reads is `new`,
 * `changed`, `no longer found` or `not read this time`. Nothing here counts, scores or ranks.
 */

import type { DiscoverySelection } from '../../../agent/discovered';
import { canCreateInside, roomsOf } from '../../../depth/tree';
import type { Fact, FactKind, Resolution, Snapshot, UnitState } from '../../../discovery/contract';
import { compareSnapshots, STANDING_WORDS, type Standing } from '../../../discovery/diff';
import { displayNameFor } from '../../../document/factory';
import type { DraftDocument, DraftNode } from '../../../document/types';
import { relativeTime } from '../../../lib/relativeTime';

export type GroupKey = 'applications' | 'parts' | 'stores' | 'channels' | 'outside' | 'projects' | 'other';

/**
 * The headings, in the order they are shown. A heading is true of everything under it: a fact goes
 * by what it is and where it sits, so `Parts inside them` holds only facts a reader said are part
 * of another, and a project folder that is part of nothing is a project in the folder.
 */
export const GROUPS: readonly { key: GroupKey; title: string }[] = [
  { key: 'applications', title: 'Applications' },
  { key: 'parts', title: 'Parts inside them' },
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
  fact: Fact;
  group: GroupKey;
  /**
   * How it is known: `found in source` or `inferred`. A row says it only when it is `inferred`
   * (`said`): found in source and resolved is the plain case, said once when the row is opened.
   */
  known: string;
  /** What the row itself says about how it is known: `inferred`, or nothing. */
  said?: string;
  /** What kind of project it is, where the reader gave one: `a Node package`. */
  kind?: string;
  /** The fact it is part of, for a row under `Parts inside them`. */
  parent?: { id: string; name: string };
  /**
   * A project read from the same folder as this application, shown with it as one row. Folded only
   * on the folder the two were read from, never on a name; its places are listed when the row is opened.
   */
  also?: Fact;
  /** Its resolution in words, when it is not resolved. */
  state?: string;
  /** How it stands against the read before, when there was one and it differs. */
  difference?: Difference;
  /** Its reader's version differs between the two reads: the difference may be the reader's. */
  reader?: boolean;
  /** Why a comparison could not say, for `inconclusive`. */
  unsure?: string;
  /** The shape that already cites this fact from this source, and the view it is in. */
  drawn?: { id: string; path: string[] };
  /** In the read before and not in this one: shown, never chosen. */
  past?: boolean;
}

export interface Coverage {
  /** Files a reader chose and did not read. */
  notRead: number;
  /** The same, by why, in the order they are said. */
  parts: { words: string; count: number }[];
  /** Files read, but not to their end. */
  partial: number;
  /** The files themselves, for the list behind the sentence. */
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

/** What of a snapshot was not read, or `null` when everything a reader chose was read to its end under a full listing. */
export function coverageOf(snapshot: Snapshot): Coverage | null {
  const counts = new Map<string, number>();
  const files: Coverage['files'] = [];
  let notRead = 0;
  let partial = 0;
  for (const unit of snapshot.units) {
    // A file that is gone was not there to read: its facts say "no longer found", and it is no gap in this read.
    if (unit.state === 'scanned' || unit.state === 'absent') continue;
    const words = STATE_WORDS[unit.state];
    files.push({ path: unit.path, words, ...(unit.reason ? { reason: unit.reason } : {}) });
    if (unit.state === 'unresolved') {
      partial += 1;
      continue;
    }
    notRead += 1;
    counts.set(words, (counts.get(words) ?? 0) + 1);
  }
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

export interface SourceRows {
  rows: FactRow[];
  byGroup: Readonly<Record<GroupKey, FactRow[]>>;
  /** How many rows differ from the read before, by how. All zero when there was none. */
  differences: Readonly<Record<Difference, number>>;
  /** A reader's version differs between the two reads. */
  readerChanged: boolean;
}

const byName = (a: FactRow, b: FactRow): number => a.fact.name.localeCompare(b.fact.name) || (a.fact.id < b.fact.id ? -1 : a.fact.id > b.fact.id ? 1 : 0);
/** Parts by the thing they are part of, then by name: the rows of one parent sit together under its name. */
const byParent = (a: FactRow, b: FactRow): number => (a.parent?.name ?? '').localeCompare(b.parent?.name ?? '') || ((a.parent?.id ?? '') < (b.parent?.id ?? '') ? -1 : (a.parent?.id ?? '') > (b.parent?.id ?? '') ? 1 : 0) || byName(a, b);

const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
/** The one folder every place of `fact` is in, or `undefined` when it was read from more than one, or from none. */
function folderRead(fact: Fact): string | undefined {
  const folders = new Set(fact.refs.map((ref) => folderOf(ref.path)));
  return folders.size === 1 ? [...folders][0] : undefined;
}

/**
 * Projects that are the same thing as an application: project id to application id. Only on the
 * folder they were read from, and only when that leaves no doubt: one application and one project,
 * each read from that one folder and neither part of anything. Two applications declared in one
 * file, or a project in a folder of its own beside the file that declares the application, stay
 * two rows whatever they are called.
 */
function sameFolder(facts: readonly Fact[]): Map<string, string> {
  const applications = new Map<string, Fact[]>();
  const projects = new Map<string, Fact[]>();
  for (const fact of facts) {
    if (fact.within !== undefined || (fact.kind !== 'application' && fact.kind !== 'module')) continue;
    const folder = folderRead(fact);
    if (folder === undefined) continue;
    const into = fact.kind === 'application' ? applications : projects;
    into.set(folder, [...(into.get(folder) ?? []), fact]);
  }
  const folded = new Map<string, string>();
  for (const [folder, found] of applications) {
    const beside = projects.get(folder);
    if (found.length === 1 && beside?.length === 1) folded.set(beside[0]!.id, found[0]!.id);
  }
  return folded;
}

/**
 * The rows for one source: every fact of the latest read under the heading that is true of it, by
 * name, with how it is known, how it stands against the read before, and the shape that already
 * draws it. What the read before found and this one did not is listed too, said to be no longer
 * found, and cannot be chosen.
 */
export function rowsOf(file: DraftDocument, sourceId: string, latest: Snapshot, previous?: Snapshot): SourceRows {
  const places = citedPlaces(file, sourceId);
  const drawnAs = (fact: Fact) => {
    for (const ref of fact.refs) {
      const found = places.get(`${ref.path}\u0000${ref.symbol ?? ''}`);
      if (found) return found;
    }
    return undefined;
  };
  const comparison = previous ? compareSnapshots(previous, latest) : undefined;
  const compared = new Map((comparison?.facts ?? []).map((item) => [item.id, item]));
  const differences: Record<Difference, number> = { new: 0, changed: 0, gone: 0, inconclusive: 0 };
  // What a fact is part of is looked up among the facts of the read it is in.
  const known = new Map(latest.facts.map((fact) => [fact.id, fact]));
  const before = new Map((previous?.facts ?? []).map((fact) => [fact.id, fact]));
  const folded = sameFolder(latest.facts);
  const rows: FactRow[] = [];
  const row = (fact: Fact, past: boolean): FactRow => {
    const item = compared.get(fact.id);
    const difference = item && item.standing !== 'same' ? item.standing : undefined;
    if (difference) differences[difference] += 1;
    const drawn = drawnAs(fact);
    const parent = fact.within === undefined ? undefined : (past ? before : known).get(fact.within) ?? known.get(fact.within);
    const kind = projectWords(fact);
    return {
      fact,
      group: parent ? 'parts' : GROUP_OF[fact.kind],
      known: ORIGIN_WORDS[fact.origin],
      ...(fact.origin === 'inferred' ? { said: ORIGIN_WORDS.inferred } : {}),
      ...(kind ? { kind } : {}),
      ...(parent ? { parent: { id: parent.id, name: parent.name } } : {}),
      ...(fact.resolution === 'resolved' ? {} : { state: RESOLUTION_WORDS[fact.resolution] }),
      ...(difference ? { difference } : {}),
      ...(item?.reader ? { reader: true } : {}),
      ...(item?.why ? { unsure: item.why } : {}),
      ...(drawn ? { drawn } : {}),
      ...(past ? { past: true } : {}),
    };
  };
  const byId = new Map<string, FactRow>();
  for (const fact of latest.facts) {
    const made = row(fact, false);
    byId.set(fact.id, made);
    rows.push(made);
  }
  // A project read from the same folder as an application is that application's row: one thing, two places.
  const kept = rows.filter((entry) => {
    const application = folded.get(entry.fact.id);
    const into = application === undefined ? undefined : byId.get(application);
    // Said apart when either differs from the read before: a difference is about one of them, not both.
    if (!into || entry.difference || into.difference) return true;
    into.also = entry.fact;
    if (entry.kind) into.kind = entry.kind;
    if (!into.drawn && entry.drawn) into.drawn = entry.drawn;
    return false;
  });
  // What only the read before holds: no longer found, or not read this time. Shown so the line above the list has rows to go to.
  for (const item of comparison?.facts ?? []) if (!item.after && item.before) kept.push(row(item.before, true));
  kept.sort(byName);
  const byGroup: Record<GroupKey, FactRow[]> = { applications: [], parts: [], stores: [], channels: [], outside: [], projects: [], other: [] };
  for (const entry of kept) byGroup[entry.group].push(entry);
  byGroup.parts.sort(byParent);
  return { rows: kept, byGroup, differences, readerChanged: comparison?.reader === 'changed' };
}

/** `Since the last read: 2 new · 1 no longer found · 3 not read this time`, as its parts: only the ones that are not zero. */
export function differenceParts(differences: Readonly<Record<Difference, number>>): { difference: Difference; label: string }[] {
  return DIFFERENCES.filter((difference) => differences[difference] > 0).map((difference) => ({ difference, label: `${differences[difference]} ${differenceWords(difference)}` }));
}

/** Whether a row can be ticked: in the latest read, and not already a shape. */
export const selectable = (row: FactRow): boolean => !row.past && !row.drawn;

/**
 * The choice `Add to the diagram` makes of the ticked rows: the facts, and every link the snapshot
 * holds between two of them, or between one of them and a fact that is already a shape. A link
 * between two shapes that were both there before is not part of this choice.
 */
export function selectionFor(snapshot: Snapshot, rows: SourceRows, chosen: ReadonlySet<string>, view: readonly string[], inside?: string): DiscoverySelection {
  const facts = rows.rows.filter((row) => chosen.has(row.fact.id) && selectable(row)).map((row) => row.fact.id);
  const picked = new Set(facts);
  const drawn = new Set(rows.rows.filter((row) => row.drawn && !row.past).map((row) => row.fact.id));
  const links = snapshot.links
    .filter((link) => link.kind !== 'contains' && typeof link.to === 'string' && (picked.has(link.from) || picked.has(link.to)) && (picked.has(link.from) || drawn.has(link.from)) && (picked.has(link.to) || drawn.has(link.to)))
    .map((link) => link.id);
  return { facts, links, view: [...view], ...(inside === undefined ? {} : { inside }) };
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
  const within = rows[0]!.fact.within;
  return within !== undefined && rows.every((row) => row.group === 'parts' && row.fact.within === within);
}

/** How a shape is named in a button. */
export function shapeName(node: DraftNode): string {
  return displayNameFor(node);
}

/** `4 shapes and 3 connectors`, `1 shape`, `2 references`: what a preview would add, in words. */
export function addedWords(shapes: number, connectors: number, references: number): string {
  const parts = [shapes > 0 ? `${shapes} ${shapes === 1 ? 'shape' : 'shapes'}` : '', connectors > 0 ? `${connectors} ${connectors === 1 ? 'connector' : 'connectors'}` : ''].filter(Boolean);
  if (parts.length === 0) return `${references} ${references === 1 ? 'reference' : 'references'}`;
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
