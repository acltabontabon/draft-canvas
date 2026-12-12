/**
 * The Evidence lens: what every shape and connector cites in its connected sources, and how each
 * place stands in the reading in hand. A view (`uiStore.sourceLens`), worked out from the file, the
 * records (`living/drift.ts`) and the reading they were worked out from, and from nothing else.
 * Pure: the same inputs give the same marks in the same order.
 *
 * It says nothing the records do not. A drawing a record names reads as that record does; one no
 * record names is `matched` when a place it cites is in the reading, and otherwise only "could not
 * be compared" or "not read yet": an absence is never worked out here.
 *
 * Intent changes what is offered, never what is read, and this is where that shows. `withoutIntent`
 * is the file with `kept` and `leftOut` taken off; the records of that file that the real one does
 * not raise are what intent holds back. They are listed on the drawing that keeps them (`held`) and,
 * for something new the person left out, beside the lens (`leftOut`). Nothing here is offered,
 * counted as waiting or applied.
 */

import { mapRooms, roomsOf } from '../depth/tree';
import type { KeptAspect } from '../document/intent';
import type { DraftDocument, SourceEvidence } from '../document/types';
import type { Ref, Snapshot } from '../discovery/contract';
import type { ChangeRecord, ContextStanding, Drift, Freshness, Relocated, Subject } from './contract';
import { placeOf } from './shapes';

/**
 * How a drawing stands to what it cites, most in need of a look first.
 *
 * - `not-found`: a record says it is no longer found, or not where it is cited.
 * - `differs`: a record says it reads differently.
 * - `uncompared`: it could not be compared, or none of its places is in the reading and nothing
 *   more is known.
 * - `unread`: its source has no reading on this device yet, or is on a line of work not compared.
 * - `matched`: a place it cites is in the reading, and no record is about it.
 */
export const LENS_READINGS = ['not-found', 'differs', 'uncompared', 'unread', 'matched'] as const;
export type LensReading = (typeof LENS_READINGS)[number];

/**
 * One reference, as the reading has it.
 *
 * - `found`: the reading has something at this place.
 * - `moved`: this device resolved it to another place (`to`); the file still cites the old one.
 * - `absent`: the reading has nothing at this place. Not "gone": only a record says that.
 * - `unread`: there is no reading to look in.
 */
export type PlaceState = 'found' | 'moved' | 'absent' | 'unread';

export interface LensPlace {
  source: string;
  sourceName: string;
  path: string;
  symbol?: string;
  line?: number;
  state: PlaceState;
  /** Where it was resolved to, for `moved`. */
  to?: Ref;
  /** Written by a reader (`via`), or by a person or an agent: only a reader's is checked on its own. */
  by: 'reader' | 'hand';
}

export interface LensMark {
  subject: Subject;
  /** What is drawn: the shape's words or the connector's label, for a name to read it by. */
  label: string;
  reading: LensReading;
  /** What the records say of it, each a sentence of `words.ts`. */
  says: readonly string[];
  places: readonly LensPlace[];
  /** What the person keeps as drawn. */
  kept: readonly KeptAspect[];
  /** What the source reads differently that `kept` holds back: still read, still compared. */
  held: readonly string[];
  /** A record about it was put off for later on this device. */
  later: boolean;
}

/** Something new in a source that the person left out of this diagram. */
export interface LeftOut {
  source: string;
  sourceName: string;
  says: string;
}

export interface Lens {
  /** Every drawing that cites a connected source, room by room, in reading order. */
  marks: readonly LensMark[];
  tally: Readonly<Record<LensReading, number>>;
  /** Drawings the person keeps as drawn in something. */
  kept: number;
  /** Of them, the ones whose source reads differently in what is kept. */
  heldBack: number;
  leftOut: readonly LeftOut[];
  /** Shapes and connectors that cite no connected source: drawn by hand, or cited some other way. */
  uncited: number;
}

export interface LensSource {
  id: string;
  name: string;
  freshness?: Freshness;
  standing?: ContextStanding;
  /** The records of the file as it is. */
  drift?: Drift;
  /** The records of `withoutIntent(file)` against the same readings, when they were worked out. */
  lifted?: Drift;
  /** The reading the records were worked out from. */
  current?: Snapshot;
  /** References resolved quietly before this reading (`Baseline.moves`). */
  moves?: readonly Relocated[];
}

export interface LensInput {
  file: DraftDocument;
  sources: readonly LensSource[];
}

/** The file with what the person keeps as drawn and leaves out taken off: what is read, without what is silenced. */
export function withoutIntent(file: DraftDocument): DraftDocument {
  const lifted = mapRooms(file, (graph) => {
    if (!graph.nodes.some((node) => node.kept) && !graph.edges.some((edge) => edge.kept)) return graph;
    return {
      ...graph,
      nodes: graph.nodes.map((node) => {
        if (!node.kept) return node;
        const { kept: _kept, ...rest } = node;
        return rest;
      }),
      edges: graph.edges.map((edge) => {
        if (!edge.kept) return edge;
        const { kept: _kept, ...rest } = edge;
        return rest;
      }),
    };
  });
  if (!lifted.sources?.some((source) => source.leftOut)) return lifted;
  return {
    ...lifted,
    sources: lifted.sources.map((source) => {
      if (!source.leftOut) return source;
      const { leftOut: _leftOut, ...rest } = source;
      return rest;
    }),
  };
}

/** A drawing as a key: its kind, the room it is in and its id. What `uiStore.sourceLens.at` holds. */
export const lensKey = (subject: Subject): string => `${subject.kind}:${[...subject.path, subject.id].join('/')}`;
const keyOf = lensKey;

const READING_OF: Readonly<Record<ChangeRecord['kind'], LensReading | undefined>> = {
  'part-new': undefined,
  'link-new': undefined,
  'part-gone': 'not-found',
  'link-gone': 'not-found',
  'reference-unresolved': 'not-found',
  'part-renamed': 'differs',
  'part-changed': 'differs',
  'link-changed': 'differs',
  'evidence-unavailable': 'uncompared',
};

const RANK = new Map(LENS_READINGS.map((reading, index) => [reading, index]));
const first = (a: LensReading, b: LensReading): LensReading => (RANK.get(a)! <= RANK.get(b)! ? a : b);

/** Whether a source has a reading that was compared: anything else is `unread`, whatever it holds. */
const wasRead = (source: LensSource): boolean => source.drift !== undefined && source.current !== undefined && source.drift.standing !== 'other' && source.drift.standing !== 'busy';

interface Known {
  source: LensSource;
  read: boolean;
  /** Places the reading has a fact at, and a link at. */
  facts: Set<string>;
  links: Set<string>;
  /** Records and quiet moves by the drawing they are about. */
  records: Map<string, ChangeRecord[]>;
  moved: Map<string, Relocated[]>;
  heldBack: Map<string, ChangeRecord[]>;
}

function knownOf(source: LensSource): Known {
  const read = wasRead(source);
  const facts = new Set<string>();
  const links = new Set<string>();
  if (read) {
    for (const fact of source.current!.facts) for (const ref of fact.refs) facts.add(placeOf(ref));
    for (const link of source.current!.links) for (const ref of link.refs) links.add(placeOf(ref));
  }
  const records = new Map<string, ChangeRecord[]>();
  const moved = new Map<string, Relocated[]>();
  const heldBack = new Map<string, ChangeRecord[]>();
  const into = <T>(map: Map<string, T[]>, key: string, value: T): void => {
    const list = map.get(key) ?? [];
    list.push(value);
    map.set(key, list);
  };
  if (read) {
    for (const record of source.drift!.records) for (const subject of record.subjects) into(records, keyOf(subject), record);
    for (const move of [...(source.moves ?? []), ...source.drift!.quiet.relocated]) into(moved, keyOf(move.subject), move);
    if (source.lifted) {
      const raised = new Set(source.drift!.records.map((record) => record.id));
      for (const record of source.lifted.records) {
        if (raised.has(record.id)) continue;
        for (const subject of record.subjects) into(heldBack, keyOf(subject), record);
      }
    }
  }
  return { source, read, facts, links, records, moved, heldBack };
}

function placeFor(entry: SourceEvidence, kind: Subject['kind'], known: Known, key: string): LensPlace {
  const place = placeOf(entry);
  const move = known.moved.get(key)?.find((candidate) => placeOf(candidate.from) === place);
  const state: PlaceState = !known.read ? 'unread' : move ? 'moved' : (kind === 'node' ? known.facts : known.links).has(place) ? 'found' : 'absent';
  return {
    source: known.source.id,
    sourceName: known.source.name,
    path: entry.path,
    ...(entry.symbol === undefined ? {} : { symbol: entry.symbol }),
    ...(entry.line === undefined ? {} : { line: entry.line }),
    state,
    ...(move ? { to: move.to } : {}),
    by: entry.via === undefined ? 'hand' : 'reader',
  };
}

/** What the lens shows of a diagram: every drawing that cites a connected source, and how it stands. */
export function lensOf(input: LensInput): Lens {
  const known = new Map(input.sources.map((source) => [source.id, knownOf(source)]));
  const marks: LensMark[] = [];
  const tally: Record<LensReading, number> = { 'not-found': 0, differs: 0, uncompared: 0, unread: 0, matched: 0 };
  let kept = 0;
  let heldBack = 0;
  let uncited = 0;

  const markOf = (subject: Subject, label: string, evidence: readonly SourceEvidence[] | undefined, aspects: readonly KeptAspect[] | undefined): void => {
    const cited = (evidence ?? []).filter((entry) => entry.source !== undefined && known.has(entry.source));
    if (cited.length === 0) {
      uncited += 1;
      return;
    }
    const key = keyOf(subject);
    const places = cited.map((entry) => placeFor(entry, subject.kind, known.get(entry.source!)!, key));
    const says: string[] = [];
    const held: string[] = [];
    let later = false;
    let reading: LensReading | undefined;
    let heldReading: LensReading | undefined;
    const keptHere = aspects ?? [];
    for (const id of [...new Set(cited.map((entry) => entry.source!))].sort()) {
      const source = known.get(id)!;
      for (const record of source.records.get(key) ?? []) {
        const of = READING_OF[record.kind];
        if (!of) continue;
        reading = reading ? first(reading, of) : of;
        if (!says.includes(record.says)) says.push(record.says);
        if (record.later) later = true;
      }
      // What `kept` holds back is said only of a drawing that keeps something: a record that names
      // it only beside another drawing is that other's.
      if (keptHere.length === 0) continue;
      for (const record of source.heldBack.get(key) ?? []) {
        const of = READING_OF[record.kind];
        if (!of) continue;
        heldReading = heldReading ? first(heldReading, of) : of;
        if (!held.includes(record.says)) held.push(record.says);
      }
    }
    // No record is about it: it reads as what is kept holds back, and otherwise as its places do.
    // A place is not one fact's alone, so a kept drawing is never called matched by its places
    // while what `kept` holds back was not worked out: it was not compared, and that is all.
    const unlifted = keptHere.length > 0 && cited.some((entry) => known.get(entry.source!)!.read && !known.get(entry.source!)!.source.lifted);
    reading ??=
      heldReading ??
      (places.every((place) => place.state === 'unread') ? 'unread' : unlifted ? 'uncompared' : places.some((place) => place.state === 'found' || place.state === 'moved') ? 'matched' : 'uncompared');
    tally[reading] += 1;
    if (keptHere.length > 0) kept += 1;
    if (held.length > 0) heldBack += 1;
    marks.push({ subject, label, reading, says, places, kept: keptHere, held, later });
  };

  for (const room of roomsOf(input.file)) {
    for (const node of room.graph.nodes) markOf({ kind: 'node', id: node.id, path: room.path }, node.text ?? '', node.evidence, node.kept);
    for (const edge of room.graph.edges) markOf({ kind: 'edge', id: edge.id, path: room.path }, edge.label ?? '', edge.evidence, edge.kept);
  }

  const leftOut: LeftOut[] = [];
  for (const source of input.sources) {
    if (!source.lifted || !wasRead(source)) continue;
    const raised = new Set(source.drift!.records.map((record) => record.id));
    // Something new has no drawing of its own: what the real file does not offer of it was left out.
    for (const record of source.lifted.records) if (!raised.has(record.id) && record.subjects.length === 0 && (record.kind === 'part-new' || record.kind === 'link-new')) leftOut.push({ source: source.id, sourceName: source.name, says: record.says });
  }

  return { marks, tally, kept, heldBack, leftOut, uncited };
}

/** A drawing's reading in two or three words, as the lens and its bar say it. */
export const READING_WORDS: Readonly<Record<LensReading, string>> = {
  matched: 'Matched',
  differs: 'Reads differently',
  'not-found': 'Not found',
  uncompared: 'Not compared',
  unread: 'Not read yet',
};

/** A place's state in a few words. */
export const PLACE_WORDS: Readonly<Record<PlaceState, string>> = {
  found: 'Found',
  moved: 'Now read at',
  absent: 'Not in this reading',
  unread: 'Not read yet',
};

/** What the lens says of the whole diagram, in one calm line: only the readings there are any of. */
export function lensSummary(lens: Lens): string {
  const parts: string[] = [];
  const count = (n: number, one: string, many: string): void => {
    if (n > 0) parts.push(`${n} ${n === 1 ? one : many}`);
  };
  count(lens.tally.matched, 'matched', 'matched');
  count(lens.tally.differs, 'reads differently', 'read differently');
  count(lens.tally['not-found'], 'not found', 'not found');
  count(lens.tally.uncompared, 'not compared', 'not compared');
  count(lens.tally.unread, 'not read yet', 'not read yet');
  count(lens.kept, 'kept as drawn', 'kept as drawn');
  count(lens.leftOut.length, 'left out', 'left out');
  if (parts.length === 0) return 'Nothing here cites a connected source.';
  return `${parts.join(' · ')}.`;
}
