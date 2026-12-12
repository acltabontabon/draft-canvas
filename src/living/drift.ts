/**
 * What a diagram's connected source reads as now, against the reading the person last reviewed:
 * change records (`living/contract.ts`), worked out from the file, two snapshots and what the
 * device remembers, and from nothing else. Pure: the same inputs give the same records in the same
 * order, whoever asks and whenever.
 *
 * The order of the work, and what each step may say:
 *
 * 1. What is drawn: every shape and connector, in every room, that cites a place (a file and the
 *    name in it) read from this source. A drawing is known by what it cites, never by its id.
 *    References this device already resolved quietly (`Baseline.moves`) are read as where they went.
 * 2. Without a baseline (`first-read`), only references are checked: each place a reader wrote is
 *    looked for in the reading. Nothing is new, renamed or changed: there is nothing to compare with.
 * 3. With one, the two snapshots are compared fact by fact (`compareSnapshots`), so `gone` already
 *    means "its file was read to its end without it", and anything that could not be told is
 *    `inconclusive` and says only that.
 * 4. A fact that is gone and one that is new are one thing that moved only with one candidate on each
 *    side and a signal (`IdentitySignal`). A move resolves the reference quietly; what reads
 *    differently after it is still a change.
 * 5. Something new is offered only where the diagram shows that level; a change to a property only
 *    where the drawing still says what the baseline would have drawn: a label the person wrote is
 *    never proposed against.
 * 6. Intent filters what is offered, never what is read: `proposed`, `kept`, `leftOut`, and what this
 *    device put off for later (listed, not counted).
 */

import { roomsOf } from '../depth/tree';
import { isKept, type KeptAspect } from '../document/intent';
import { proposedIn } from '../document/proposed';
import type { DraftDocument, DraftEdge, DraftNode, SourceEvidence } from '../document/types';
import { READ_STATES, shortHash, type Fact, type Link, type LinkKind, type Ref, type Snapshot } from '../discovery/contract';
import { compareSnapshots, type Compared } from '../discovery/diff';
import {
  CHANGE_KINDS,
  LIVING_SCHEMA,
  type Certainty,
  type ChangeKind,
  type ChangeRecord,
  type ContextStanding,
  type Drift,
  type FieldChange,
  type IdentitySignal,
  type Relocated,
  type Subject,
} from './contract';
import { drawnAsShape, endpointOf, OVERVIEW, placeOf, relationshipIdFor, SEMANTIC_OF, shapeIdFor } from './shapes';
import { say } from './words';

export interface DriftInput {
  file: DraftDocument;
  source: string;
  /** How the current reading stands to the baseline: worked out by whoever chose the baseline. */
  standing: ContextStanding;
  current: Snapshot;
  /** The tokens the reader gave every file it listed now, in path order, when it gave any. */
  currentFiles?: readonly (readonly [string, string])[];
  baseline?: {
    snapshot: Snapshot;
    /** The tokens of the files the baseline was read from. */
    files?: readonly (readonly [string, string])[];
    /** References resolved quietly against the baseline. */
    moves?: readonly Relocated[];
  };
  /** Records put off for later on this device: record id to the fingerprint it was put off at. */
  later?: Readonly<Record<string, string>>;
}

/** How long a label the projection writes may be (`agent/input.ts`'s `AGENT_LIMITS.labelLength`). */
const LABEL_LENGTH = 120;

interface Drawing {
  subject: Subject;
  node?: DraftNode;
  edge?: DraftEdge;
  /**
   * Every place it is read as citing, to the place it cites in the file: its own references, and
   * where this device already resolved one of them to (`Baseline.moves`). A move found now is
   * recorded from the place the file cites, however many moves ago it was.
   */
  places: Map<string, Ref>;
}

/** A reference as a place: its file and the name in it. */
const refOf = (entry: SourceEvidence): Ref => ({ path: entry.path, ...(entry.symbol === undefined ? {} : { symbol: entry.symbol }) });

/** The relocations a drawing gets for `moved`: from the place the file cites to where it is now, once each. */
function relocationsFor(drawing: Drawing, moved: readonly { from: Ref; to: Ref }[], because: IdentitySignal): Relocated[] {
  const out: Relocated[] = [];
  for (const move of moved) {
    const actual = drawing.places.get(placeOf(move.from));
    if (actual && placeOf(actual) !== placeOf(move.to)) out.push({ subject: drawing.subject, from: actual, to: move.to, because });
  }
  return out;
}

const keyOfSubject = (subject: Subject): string => `${subject.kind}:${[...subject.path, subject.id].join('/')}`;

/** Every drawing that cites this source, by the place it cites: nodes and edges apart. */
function drawingsOf(file: DraftDocument, source: string, moves: readonly Relocated[]) {
  const nodes = new Map<string, Drawing[]>();
  const edges = new Map<string, Drawing[]>();
  const all: { drawing: Drawing; entry: SourceEvidence }[] = [];
  const movedFor = new Map<string, Relocated[]>();
  for (const move of moves) {
    const key = keyOfSubject(move.subject);
    const list = movedFor.get(key) ?? [];
    list.push(move);
    movedFor.set(key, list);
  }
  const add = (into: Map<string, Drawing[]>, place: string, drawing: Drawing): void => {
    const list = into.get(place) ?? [];
    if (!list.includes(drawing)) list.push(drawing);
    into.set(place, list);
  };
  for (const room of roomsOf(file)) {
    for (const node of room.graph.nodes) {
      const cited = (node.evidence ?? []).filter((entry) => entry.source === source);
      if (cited.length === 0) continue;
      const drawing: Drawing = { subject: { kind: 'node', id: node.id, path: room.path }, node, places: new Map() };
      for (const entry of cited) {
        add(nodes, placeOf(entry), drawing);
        drawing.places.set(placeOf(entry), refOf(entry));
        all.push({ drawing, entry });
      }
      for (const move of movedFor.get(keyOfSubject(drawing.subject)) ?? []) {
        const actual = drawing.places.get(placeOf(move.from));
        if (!actual) continue;
        add(nodes, placeOf(move.to), drawing);
        drawing.places.set(placeOf(move.to), actual);
      }
    }
    for (const edge of room.graph.edges) {
      const cited = (edge.evidence ?? []).filter((entry) => entry.source === source);
      if (cited.length === 0) continue;
      const drawing: Drawing = { subject: { kind: 'edge', id: edge.id, path: room.path }, edge, places: new Map() };
      for (const entry of cited) {
        add(edges, placeOf(entry), drawing);
        drawing.places.set(placeOf(entry), refOf(entry));
        all.push({ drawing, entry });
      }
      for (const move of movedFor.get(keyOfSubject(drawing.subject)) ?? []) {
        const actual = drawing.places.get(placeOf(move.from));
        if (!actual) continue;
        add(edges, placeOf(move.to), drawing);
        drawing.places.set(placeOf(move.to), actual);
      }
    }
  }
  return { nodes, edges, all };
}

const bySubject = (a: Drawing, b: Drawing): number => (keyOfSubject(a.subject) < keyOfSubject(b.subject) ? -1 : 1);

/**
 * Which drawings are drawings of which facts (or links) of one reading. Places are not one fact's
 * alone (an application's class is also where its store and its broker were read), so a drawing is
 * taken for the item whose places it cites the most; where two tie, for the one it was drawn as
 * (`shapeIdFor`, `relationshipIdFor`), else for each of them.
 */
function assign<T extends Fact | Link>(items: readonly T[], index: ReadonlyMap<string, Drawing[]>, idFor: (item: T) => string): Map<string, Drawing[]> {
  const scores = new Map<Drawing, Map<string, number>>();
  for (const item of items) {
    for (const place of new Set(item.refs.map(placeOf))) {
      for (const drawing of index.get(place) ?? []) {
        const held = scores.get(drawing) ?? new Map<string, number>();
        held.set(item.id, (held.get(item.id) ?? 0) + 1);
        scores.set(drawing, held);
      }
    }
  }
  const byId = new Map(items.map((item) => [item.id, item]));
  const out = new Map<string, Drawing[]>();
  for (const [drawing, held] of [...scores].sort(([a], [b]) => bySubject(a, b))) {
    const best = Math.max(...held.values());
    let chosen = [...held].filter(([, score]) => score === best).map(([id]) => id).sort();
    if (chosen.length > 1) {
      const named = chosen.filter((id) => idFor(byId.get(id)!) === drawing.subject.id);
      if (named.length === 1) chosen = named;
    }
    for (const id of chosen) out.set(id, [...(out.get(id) ?? []), drawing]);
  }
  return out;
}

/**
 * Files that moved with their bytes: a path the baseline read that is not listed now, whose token
 * is at exactly one path now that the baseline did not have, and at no other path then. One to one.
 */
export function exactMoves(before: readonly (readonly [string, string])[] | undefined, now: readonly (readonly [string, string])[] | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!before || !now || before.length === 0 || now.length === 0) return out;
  const nowPaths = new Map(now);
  const beforePaths = new Map(before);
  const count = (pairs: readonly (readonly [string, string])[]): Map<string, string[]> => {
    const by = new Map<string, string[]>();
    for (const [path, token] of pairs) if (token !== '') by.set(token, [...(by.get(token) ?? []), path]);
    return by;
  };
  const tokensBefore = count(before);
  const tokensNow = count(now);
  for (const [path, token] of before) {
    if (token === '' || nowPaths.has(path)) continue;
    const was = tokensBefore.get(token)!;
    const is = (tokensNow.get(token) ?? []).filter((candidate) => !beforePaths.has(candidate));
    if (was.length === 1 && is.length === 1) out.set(path, is[0]!);
  }
  return out;
}

/** What a fact is, wherever it was read: everything but its id, its places and what it is part of. */
function portableOf(fact: Fact): string {
  const attrs = fact.attrs ? Object.fromEntries(Object.entries(fact.attrs).sort(([a], [b]) => (a < b ? -1 : 1))) : undefined;
  return JSON.stringify([fact.kind, fact.by, fact.origin, fact.resolution, fact.name, attrs ?? null]);
}

/** The names a fact was read under, apart from where. */
const symbolsOf = (fact: Fact): string[] => [...new Set(fact.refs.map((ref) => ref.symbol).filter((symbol): symbol is string => symbol !== undefined))].sort();

export interface Pairing {
  /** Baseline fact id to the current fact it moved to, and why. */
  pairs: Map<string, { to: string; because: IdentitySignal }>;
  /** Baseline facts with more than one candidate that has a signal: the current candidates. */
  open: Map<string, string[]>;
}

/**
 * The facts that moved: a gone fact and a new one of the same reader and kind, paired only when each
 * is the other's one candidate with a signal. Signals, strongest first:
 *
 * - `file-moved`: every file it was read from moved with its bytes to a file the other was read from.
 * - `same-symbol`: the same names, which no other fact of that reader and kind carries in either
 *   reading.
 * - `same-relations`: the same parent and the same non-empty set of relationships, once the other
 *   moves are taken into account. The weakest: what it pairs is `potential`.
 */
export function pairFacts(gone: readonly Fact[], fresh: readonly Fact[], before: Snapshot, now: Snapshot, files: ReadonlyMap<string, string>): Pairing {
  const pairs = new Map<string, { to: string; because: IdentitySignal }>();
  const open = new Map<string, string[]>();
  const symbolUse = new Map<string, number>();
  for (const fact of [...before.facts, ...now.facts]) {
    const key = `${fact.by}\u0000${fact.kind}\u0000${symbolsOf(fact).join('\u0001')}`;
    symbolUse.set(key, (symbolUse.get(key) ?? 0) + 1);
  }
  const uniqueSymbols = (a: Fact, b: Fact): boolean => {
    const names = symbolsOf(a);
    if (names.length === 0 || names.join('\u0001') !== symbolsOf(b).join('\u0001')) return false;
    return symbolUse.get(`${a.by}\u0000${a.kind}\u0000${names.join('\u0001')}`) === 2;
  };
  const movedFile = (a: Fact, b: Fact): boolean => {
    const target = new Set(b.refs.map((ref) => ref.path));
    return a.refs.length > 0 && a.refs.every((ref) => files.has(ref.path) && target.has(files.get(ref.path)!));
  };
  const signal = (a: Fact, b: Fact): IdentitySignal | undefined => (movedFile(a, b) ? 'file-moved' : uniqueSymbols(a, b) ? 'same-symbol' : undefined);

  const settle = (candidates: Map<string, { to: string; because: IdentitySignal }[]>, byTarget: Map<string, string[]>): void => {
    for (const [from, list] of [...candidates].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (list.length === 1 && byTarget.get(list[0]!.to)!.length === 1) pairs.set(from, list[0]!);
      else if (list.length > 1) open.set(from, list.map((entry) => entry.to).sort());
    }
  };
  const collect = (test: (a: Fact, b: Fact) => IdentitySignal | undefined): void => {
    const taken = new Set([...pairs.values()].map((entry) => entry.to));
    const candidates = new Map<string, { to: string; because: IdentitySignal }[]>();
    const byTarget = new Map<string, string[]>();
    for (const a of gone) {
      if (pairs.has(a.id) || open.has(a.id)) continue;
      for (const b of fresh) {
        if (taken.has(b.id) || a.by !== b.by || a.kind !== b.kind) continue;
        const because = test(a, b);
        if (!because) continue;
        candidates.set(a.id, [...(candidates.get(a.id) ?? []), { to: b.id, because }]);
        byTarget.set(b.id, [...(byTarget.get(b.id) ?? []), a.id]);
      }
    }
    settle(candidates, byTarget);
  };
  collect(signal);

  // What something is part of and what it relates to, once the strong pairs are known.
  const mapped = (id: string | undefined): string | undefined => (id === undefined ? undefined : (pairs.get(id)?.to ?? id));
  const relationsOf = (fact: Fact, links: readonly Link[], map: (id: string) => string): string[] =>
    links
      .filter((link) => typeof link.to === 'string' && (link.from === fact.id || link.to === fact.id))
      .map((link) => (link.from === fact.id ? `>${link.kind}:${map(link.to as string)}` : `<${link.kind}:${map(link.from)}`))
      .sort();
  collect((a, b) => {
    if (mapped(a.within) !== b.within) return undefined;
    const was = relationsOf(a, before.links, (id) => mapped(id)!);
    const is = relationsOf(b, now.links, (id) => id);
    return was.length > 0 && was.join('\u0001') === is.join('\u0001') ? 'same-relations' : undefined;
  });
  return { pairs, open };
}

/** Each place of `from` paired with the place of `to` it is now at: by name, then the one left over. */
function placesMoved(from: readonly Ref[], to: readonly Ref[], files: ReadonlyMap<string, string>): { from: Ref; to: Ref }[] {
  const out: { from: Ref; to: Ref }[] = [];
  const nowPlaces = new Set(to.map(placeOf));
  for (const ref of from) {
    if (nowPlaces.has(placeOf(ref))) continue;
    const target =
      to.find((candidate) => candidate.symbol !== undefined && candidate.symbol === ref.symbol && files.get(ref.path) === candidate.path) ??
      to.find((candidate) => candidate.symbol !== undefined && candidate.symbol === ref.symbol && !from.some((other) => placeOf(other) === placeOf(candidate))) ??
      (from.length === 1 && to.length === 1 ? to[0] : undefined);
    if (target) out.push({ from: { path: ref.path, ...(ref.symbol === undefined ? {} : { symbol: ref.symbol }) }, to: { path: target.path, ...(target.symbol === undefined ? {} : { symbol: target.symbol }) } });
  }
  return out;
}

const technologyOf = (fact: Fact): string | undefined => (typeof fact.attrs?.technology === 'string' ? fact.attrs.technology : undefined);
const labelOf = (fact: Fact): string => fact.name.slice(0, LABEL_LENGTH);
const drawnLabel = (drawing: Drawing): string => drawing.node?.text ?? drawing.edge?.label ?? drawing.subject.id;

/**
 * The properties a drawing of `was` would change to read as `is`: only where it still says what
 * `was` would have been drawn as, and not kept as drawn.
 */
function fieldsFor(drawing: Drawing, was: Fact, is: Fact): { fields: FieldChange[]; kept: number } {
  const node = drawing.node;
  if (!node) return { fields: [], kept: 0 };
  const fields: FieldChange[] = [];
  let kept = 0;
  const offer = (aspect: KeptAspect, change: FieldChange): void => {
    if (isKept(node, aspect)) kept += 1;
    else fields.push(change);
  };
  if (labelOf(was) !== labelOf(is) && (node.text ?? '') === labelOf(was)) offer('name', { field: 'name', before: labelOf(was), after: labelOf(is) });
  if (technologyOf(was) !== technologyOf(is) && (node.technology ?? undefined) === technologyOf(was)) offer('technology', { field: 'technology', ...(technologyOf(was) ? { before: technologyOf(was) } : {}), ...(technologyOf(is) ? { after: technologyOf(is) } : {}) });
  return { fields, kept };
}

const KIND_ORDER = new Map(CHANGE_KINDS.map((kind, index) => [kind, index]));

export function driftOf(input: DriftInput): Drift {
  const { file, source, current } = input;
  const entry = file.sources?.find((listed) => listed.id === source);
  const sourceName = entry?.name ?? current.source.name;
  const leftOut = new Set(entry?.leftOut ?? []);
  const proposed = proposedIn(file);
  const notes: string[] = [];
  const records: ChangeRecord[] = [];
  const relocated: Relocated[] = [];
  const quiet = { later: 0, kept: 0, leftOut: 0, planned: 0, unrelated: { facts: 0, links: 0 } };
  const baseline = input.baseline;

  const result = (): Drift => {
    records.sort((a, b) => KIND_ORDER.get(a.kind)! - KIND_ORDER.get(b.kind)! || (a.says < b.says ? -1 : a.says > b.says ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    relocated.sort((a, b) => (keyOfSubject(a.subject) + placeOf(a.from) < keyOfSubject(b.subject) + placeOf(b.from) ? -1 : 1));
    return {
      schema: LIVING_SCHEMA,
      source,
      standing: input.standing,
      ...(baseline ? { baseline: { content: baseline.snapshot.revision.content, ...(baseline.snapshot.revision.commit ? { commit: baseline.snapshot.revision.commit } : {}) } } : {}),
      current: { content: current.revision.content, ...(current.revision.commit ? { commit: current.revision.commit } : {}), complete: current.listing.complete },
      records,
      quiet: { relocated, ...quiet },
      notes,
    };
  };

  if (current.source.id !== source || (baseline && baseline.snapshot.source.id !== source)) {
    notes.push('The reading is of another source.');
    return result();
  }
  if (input.standing === 'other') {
    notes.push(say.otherBranch());
    return result();
  }
  if (input.standing === 'busy') {
    notes.push(say.busy());
    return result();
  }

  const index = drawingsOf(file, source, baseline?.moves ?? []);
  const isPlanned = (drawing: Drawing): boolean => (drawing.subject.kind === 'node' ? proposed.nodes.has(drawing.subject.id) : proposed.edges.has(drawing.subject.id));

  const emit = (record: Omit<ChangeRecord, 'id' | 'fingerprint' | 'source' | 'later'>, seen: unknown): void => {
    const subjects = record.subjects.map(keyOfSubject).sort().join(',');
    const id = `c_${shortHash('change', source, record.kind, record.before ?? '', record.after ?? '', subjects)}`;
    const fingerprint = shortHash('seen', record.kind, JSON.stringify(seen), JSON.stringify(record.fields ?? []));
    const later = input.later?.[id] === fingerprint;
    if (later) quiet.later += 1;
    records.push({ id, fingerprint, source, ...record, ...(later ? { later: true as const } : {}) });
  };

  /** The drawings among `drawings` that are not planned, counting the ones that are. */
  const existing = (drawings: readonly Drawing[]): Drawing[] => {
    const out = drawings.filter((drawing) => !isPlanned(drawing));
    if (out.length < drawings.length && out.length === 0) quiet.planned += 1;
    return out;
  };

  /* ------------------------------------------------------ first reading -- */

  /**
   * References a reader wrote that the reading does not have: looked for where they may be now, or
   * said not to be where they are cited. Run for every drawing on the first reading, and on every
   * later one for the drawings nothing else accounts for, so a reference that was already off when
   * the baseline was kept is never hidden by it.
   */
  const checkReferences = (entries: readonly { drawing: Drawing; entry: SourceEvidence }[]): void => {
    const places = { nodes: new Map<string, (Fact | Link)[]>(), edges: new Map<string, (Fact | Link)[]>() };
    for (const fact of current.facts) for (const ref of fact.refs) places.nodes.set(placeOf(ref), [...(places.nodes.get(placeOf(ref)) ?? []), fact]);
    for (const link of current.links) for (const ref of link.refs) places.edges.set(placeOf(ref), [...(places.edges.get(placeOf(ref)) ?? []), link]);
    const units = new Map(current.units.map((unit) => [`${unit.path}\u0000${unit.provider}`, unit.state]));
    const listed = input.currentFiles ? new Set(input.currentFiles.map(([path]) => path)) : undefined;
    let unchecked = 0;
    const done = new Set<string>();
    for (const { drawing, entry: cited } of entries) {
      if (cited.via === undefined) {
        unchecked += 1;
        continue;
      }
      const key = keyOfSubject(drawing.subject);
      if (done.has(key) || isPlanned(drawing)) continue;
      const kind = drawing.subject.kind === 'node' ? 'nodes' : 'edges';
      // Found, where it is cited or where this device already resolved it to.
      if ([...drawing.places].some(([place, actual]) => placeOf(actual) === placeOf(cited) && places[kind].has(place))) continue;
      const by = cited.via.slice(0, cited.via.lastIndexOf('/'));
      const state = units.get(`${cited.path}\u0000${by}`);
      const fileGone = state === 'absent' || (state === undefined && current.listing.complete && listed !== undefined && !listed.has(cited.path));
      if (state !== 'scanned' && !fileGone) {
        if (state !== undefined && !READ_STATES.includes(state)) {
          done.add(key);
          emit({ kind: 'evidence-unavailable', certainty: 'unknown', subjects: [drawing.subject], says: say.uncompared(drawnLabel(drawing), 'The file it cites was not read to its end.'), refs: [refOf(cited)] }, ['unread', placeOf(cited)]);
        }
        continue;
      }
      done.add(key);
      // Where it may be now: things of the same reader carrying the same name, elsewhere.
      const elsewhere = cited.symbol === undefined ? [] : (kind === 'nodes' ? current.facts : current.links).filter((item) => item.by === by && item.refs.some((ref) => ref.symbol === cited.symbol && ref.path !== cited.path));
      const unique = elsewhere.length === 1 && current.facts.filter((fact) => fact.by === by && fact.refs.some((ref) => ref.symbol === cited.symbol)).length <= 1;
      if (unique && fileGone && kind === 'nodes') {
        const to = elsewhere[0]!.refs.find((ref) => ref.symbol === cited.symbol)!;
        relocated.push({ subject: drawing.subject, from: refOf(cited), to: { path: to.path, symbol: to.symbol! }, because: 'same-symbol' });
        continue;
      }
      const refs = elsewhere.flatMap((item) => item.refs.filter((ref) => ref.symbol === cited.symbol)).slice(0, 8);
      const says = elsewhere.length === 1 ? say.mayNowBe(drawnLabel(drawing), refs[0]!.path) : elsewhere.length > 1 ? say.mayNowBeOneOf(drawnLabel(drawing), elsewhere.length) : say.notWhereCited(drawnLabel(drawing), cited.path, sourceName);
      emit(
        { kind: 'reference-unresolved', certainty: elsewhere.length > 0 ? 'potential' : 'confirmed', subjects: [drawing.subject], says, refs: refs.length > 0 ? refs : [refOf(cited)] },
        ['cited', placeOf(cited), refs.map(placeOf)],
      );
    }
    if (unchecked > 0) notes.push(say.unchecked(unchecked));
  };

  if (!baseline) {
    notes.push(say.firstRead());
    checkReferences(index.all);
    return result();
  }

  /* ---------------------------------------------------- against a baseline -- */

  if (input.standing === 'carried') notes.push(say.carried());
  const comparison = compareSnapshots(baseline.snapshot, current);
  for (const note of comparison.notes) notes.push(note);
  const factsBefore = new Map(baseline.snapshot.facts.map((fact) => [fact.id, fact]));
  const factsNow = new Map(current.facts.map((fact) => [fact.id, fact]));
  const files = exactMoves(baseline.files, input.currentFiles);
  const goneFacts = comparison.facts.filter((item) => item.standing === 'gone').map((item) => item.before!);
  const newFacts = comparison.facts.filter((item) => item.standing === 'new').map((item) => item.after!);
  const { pairs, open } = pairFacts(goneFacts, newFacts, baseline.snapshot, current, files);
  const pairedTo = new Set([...pairs.values()].map((entry) => entry.to));
  const mapId = (id: string): string => pairs.get(id)?.to ?? id;

  /** Drawings of each fact as it is now: by where it is read now, and by where it was read before it moved. */
  const drawnNow = new Map<string, Drawing[]>();
  const note = (factId: string, drawings: readonly Drawing[]): void => {
    if (drawings.length === 0) return;
    const held = drawnNow.get(factId) ?? [];
    for (const drawing of drawings) if (!held.includes(drawing)) held.push(drawing);
    drawnNow.set(factId, held);
  };
  const ofShape = (item: Fact): string => shapeIdFor(source, item.id);
  const ofConnector = (item: Link): string => relationshipIdFor(source, item.id);
  const nodesBefore = assign(baseline.snapshot.facts, index.nodes, ofShape);
  const nodesNow = assign(current.facts, index.nodes, ofShape);
  const edgesBefore = assign(baseline.snapshot.links, index.edges, ofConnector);
  const edgesNow = assign(current.links, index.edges, ofConnector);
  const drawingsOfFact = (map: ReadonlyMap<string, Drawing[]>, id: string): Drawing[] => map.get(id) ?? [];
  // A drawing taken for a fact that is gone and for one that is still read is the one still read.
  const stillRead = new Set<Drawing>();
  for (const compared of comparison.facts) if (compared.standing !== 'gone' || pairs.has(compared.id)) for (const drawing of drawingsOfFact(nodesBefore, compared.id)) stillRead.add(drawing);
  const linkStillRead = new Set<Drawing>();
  for (const compared of comparison.links) if (compared.standing !== 'gone') for (const drawing of drawingsOfFact(edgesBefore, compared.id)) linkStillRead.add(drawing);
  for (const fact of current.facts) note(fact.id, drawingsOfFact(nodesNow, fact.id));

  const certaintyOf = (compared: Pick<Compared<Fact | Link>, 'reader'>, gone: boolean, base: Certainty = 'confirmed'): Certainty =>
    compared.reader || (gone && input.standing === 'carried') ? 'potential' : base;

  /** A fact read before and now, maybe under another id: its references move quietly, and what reads differently is offered. */
  const compareOne = (was: Fact, is: Fact, compared: Pick<Compared<Fact>, 'reader'>, because?: IdentitySignal): void => {
    const drawings = drawingsOfFact(nodesBefore, was.id);
    note(is.id, drawings);
    const moved = placesMoved(was.refs, is.refs, files);
    for (const drawing of drawings) relocated.push(...relocationsFor(drawing, moved, because ?? 'same-symbol'));
    const live = existing(drawings);
    const subjects: Subject[] = [];
    const fields = new Map<string, FieldChange>();
    let keptHere = 0;
    for (const drawing of live) {
      const offered = fieldsFor(drawing, was, is);
      keptHere += offered.kept;
      if (offered.fields.length === 0) continue;
      subjects.push(drawing.subject);
      for (const field of offered.fields) fields.set(field.field, field);
    }
    if (subjects.length === 0) {
      if (keptHere > 0) quiet.kept += 1;
      return;
    }
    const list = [...fields.values()].sort((a, b) => (a.field < b.field ? -1 : 1));
    const renamed = because === 'same-relations' && fields.has('name');
    const name = fields.get('name');
    const technology = fields.get('technology');
    const says = renamed
      ? say.renamed(name!.before!, name!.after!, sourceName)
      : name
        ? say.named(name.before!, name.after!, sourceName)
        : say.technology(labelOf(is), technology?.before, technology?.after, sourceName);
    emit(
      {
        kind: renamed ? 'part-renamed' : 'part-changed',
        certainty: certaintyOf(compared, false, because === 'same-relations' ? 'potential' : 'confirmed'),
        before: was.id,
        after: is.id,
        subjects,
        fields: list,
        ...(because ? { because } : {}),
        says,
        refs: is.refs,
      },
      [portableOf(was), portableOf(is)],
    );
  };

  for (const compared of comparison.facts) {
    const was = compared.before;
    const is = compared.after;
    if (compared.standing === 'same') continue;
    if (compared.standing === 'changed') {
      compareOne(was!, is!, compared);
      continue;
    }
    if (compared.standing === 'inconclusive') {
      const drawings = existing(was ? drawingsOfFact(nodesBefore, was.id) : drawingsOfFact(nodesNow, is!.id));
      if (drawings.length > 0) {
        emit(
          { kind: 'evidence-unavailable', certainty: 'unknown', ...(was ? { before: was.id } : {}), ...(is ? { after: is.id } : {}), subjects: drawings.map((drawing) => drawing.subject), says: say.uncompared(drawnLabel(drawings[0]!), compared.why ?? ''), refs: (is ?? was)!.refs },
          ['open', compared.why ?? ''],
        );
      }
      continue;
    }
    if (compared.standing === 'gone') {
      const pair = pairs.get(was!.id);
      if (pair) {
        compareOne(was!, factsNow.get(pair.to)!, compared, pair.because);
        continue;
      }
      const drawings = existing(drawingsOfFact(nodesBefore, was!.id).filter((drawing) => !stillRead.has(drawing)));
      if (drawings.length === 0) continue;
      const candidates = open.get(was!.id);
      if (candidates) {
        const refs = candidates.flatMap((id) => factsNow.get(id)!.refs).slice(0, 8);
        emit(
          { kind: 'reference-unresolved', certainty: 'potential', before: was!.id, subjects: drawings.map((drawing) => drawing.subject), says: say.mayNowBeOneOf(drawnLabel(drawings[0]!), candidates.length), refs },
          ['open', portableOf(was!), candidates],
        );
        continue;
      }
      const shown = drawings.filter((drawing) => !drawing.node || !isKept(drawing.node, 'presence'));
      if (shown.length === 0) {
        quiet.kept += 1;
        continue;
      }
      emit(
        { kind: 'part-gone', certainty: certaintyOf(compared, true), before: was!.id, subjects: shown.map((drawing) => drawing.subject), says: say.partGone(labelOf(was!), sourceName), refs: was!.refs },
        ['gone', portableOf(was!)],
      );
      continue;
    }
  }

  // Something new, offered only where the diagram already shows that level.
  const leftOutOf = (fact: Fact): boolean => {
    for (let at: Fact | undefined = fact, steps = 0; at && steps < 32; at = at.within === undefined ? undefined : factsNow.get(at.within), steps += 1) if (leftOut.has(at.id)) return true;
    return false;
  };
  const isDrawnNow = (id: string): boolean => (drawnNow.get(id) ?? []).some((drawing) => !isPlanned(drawing));
  const childrenOf = new Map<string, Fact[]>();
  for (const fact of current.facts) if (fact.within !== undefined) childrenOf.set(fact.within, [...(childrenOf.get(fact.within) ?? []), fact]);
  for (const compared of comparison.facts) {
    if (compared.standing !== 'new' || pairedTo.has(compared.id)) continue;
    const fact = compared.after!;
    if (isDrawnNow(fact.id)) continue;
    if (!drawnAsShape(fact, factsNow)) continue;
    if (leftOutOf(fact)) {
      quiet.leftOut += 1;
      continue;
    }
    let anchor: Drawing | undefined;
    let anchorFact: string | undefined;
    const parent = fact.within;
    if (parent !== undefined && isDrawnNow(parent) && (childrenOf.get(parent) ?? []).some((sibling) => sibling.id !== fact.id && isDrawnNow(sibling.id))) {
      anchorFact = parent;
      anchor = drawnNow.get(parent)!.find((drawing) => !isPlanned(drawing));
    } else if (OVERVIEW.includes(fact.kind) && !endpointOf(fact, factsNow)) {
      const other = current.links.find((link) => link.kind !== 'contains' && typeof link.to === 'string' && ((link.from === fact.id && isDrawnNow(link.to)) || (link.to === fact.id && isDrawnNow(link.from))));
      if (other) {
        anchorFact = other.from === fact.id ? (other.to as string) : other.from;
        anchor = drawnNow.get(anchorFact)!.find((drawing) => !isPlanned(drawing));
      }
    }
    if (!anchor) {
      quiet.unrelated.facts += 1;
      continue;
    }
    emit(
      { kind: 'part-new', certainty: certaintyOf(compared, false), after: fact.id, subjects: [], anchor: anchor.subject, drawnAs: { [anchorFact!]: anchor.subject.id }, says: say.partNew(labelOf(fact), sourceName), refs: fact.refs },
      ['new', portableOf(fact)],
    );
  }

  /* -------------------------------------------------------------- links -- */

  const nameOf = (id: string, facts: ReadonlyMap<string, Fact>): string => facts.get(id)?.name ?? id;
  const consumed = new Set<string>();
  const linksNow = comparison.links.filter((item) => item.standing === 'new').map((item) => item.after!);
  for (const compared of comparison.links) {
    const was = compared.before;
    const is = compared.after;
    if (compared.standing === 'same' || compared.standing === 'new') continue;
    if (compared.standing === 'changed') {
      // The same link read in another place: its connector's references move with it.
      for (const drawing of drawingsOfFact(edgesBefore, was!.id)) relocated.push(...relocationsFor(drawing, placesMoved(was!.refs, is!.refs, files), 'same-symbol'));
      continue;
    }
    if (compared.standing === 'inconclusive') {
      const drawings = existing(was ? drawingsOfFact(edgesBefore, was.id) : drawingsOfFact(edgesNow, is!.id));
      if (drawings.length > 0) {
        // Said by its two ends, as every other sentence about a link is: a connector with no label has only an id to go by.
        const link = (is ?? was)!;
        const facts = is ? factsNow : factsBefore;
        const says = typeof link.to === 'string' ? say.uncomparedLink(nameOf(link.from, facts), link.kind, nameOf(link.to, facts), compared.why ?? '') : say.uncompared(drawnLabel(drawings[0]!), compared.why ?? '');
        emit({ kind: 'evidence-unavailable', certainty: 'unknown', subjects: drawings.map((drawing) => drawing.subject), says, refs: link.refs }, ['open', compared.why ?? '']);
      }
      continue;
    }
    // Gone: the same ends read another way, the same link between ends that moved, or no longer found.
    const link = was!;
    if (typeof link.to !== 'string') continue;
    const drawings = existing(drawingsOfFact(edgesBefore, link.id).filter((drawing) => !linkStillRead.has(drawing)));
    const ends = [mapId(link.from), mapId(link.to)];
    const sameEnds = linksNow.filter((candidate) => !consumed.has(candidate.id) && candidate.by === link.by && candidate.from === ends[0] && candidate.to === ends[1]);
    const moved = sameEnds.find((candidate) => candidate.kind === link.kind);
    if (moved) {
      consumed.add(moved.id);
      for (const drawing of drawings) relocated.push(...relocationsFor(drawing, placesMoved(link.refs, moved.refs, files), 'same-relations'));
      continue;
    }
    const reread = sameEnds.find((candidate) => SEMANTIC_OF[candidate.kind] !== undefined && SEMANTIC_OF[link.kind] !== undefined);
    if (reread) {
      consumed.add(reread.id);
      const followed = drawings.filter((drawing) => drawing.edge?.semantic === SEMANTIC_OF[link.kind]);
      const shown = followed.filter((drawing) => !isKept(drawing.edge!, 'meaning'));
      if (followed.length > shown.length && shown.length === 0) quiet.kept += 1;
      if (shown.length === 0) continue;
      emit(
        {
          kind: 'link-changed',
          certainty: certaintyOf(compared, false),
          before: link.id,
          after: reread.id,
          subjects: shown.map((drawing) => drawing.subject),
          fields: [{ field: 'meaning', before: SEMANTIC_OF[link.kind], after: SEMANTIC_OF[reread.kind] }],
          says: say.linkMeaning(nameOf(reread.from, factsNow), link.kind, reread.kind as LinkKind, nameOf(reread.to as string, factsNow), sourceName),
          refs: reread.refs,
        },
        ['meaning', link.kind, reread.kind],
      );
      continue;
    }
    if (drawings.length === 0) continue;
    const shown = drawings.filter((drawing) => !isKept(drawing.edge!, 'presence'));
    if (shown.length === 0) {
      quiet.kept += 1;
      continue;
    }
    // A connector a person joined across two sources is never offered for removal.
    const removable = shown.filter((drawing) => drawing.edge?.confirmed !== true);
    if (removable.length === 0) continue;
    emit(
      { kind: 'link-gone', certainty: certaintyOf(compared, true), before: link.id, subjects: removable.map((drawing) => drawing.subject), says: say.linkGone(nameOf(link.from, factsBefore), link.kind, nameOf(link.to, factsBefore), sourceName), refs: link.refs },
      ['gone', link.kind, mapId(link.from), mapId(link.to)],
    );
  }

  for (const compared of comparison.links) {
    if (compared.standing !== 'new' || consumed.has(compared.id)) continue;
    const link = compared.after!;
    if (typeof link.to !== 'string' || SEMANTIC_OF[link.kind] === undefined) continue;
    if (drawingsOfFact(edgesNow, link.id).length > 0) continue;
    if (!isDrawnNow(link.from) || !isDrawnNow(link.to)) {
      quiet.unrelated.links += 1;
      continue;
    }
    if (leftOut.has(link.id) || leftOutOf(factsNow.get(link.from)!) || leftOutOf(factsNow.get(link.to)!)) {
      quiet.leftOut += 1;
      continue;
    }
    const from = drawnNow.get(link.from)!.find((drawing) => !isPlanned(drawing))!;
    const to = drawnNow.get(link.to)!.find((drawing) => !isPlanned(drawing))!;
    emit(
      { kind: 'link-new', certainty: certaintyOf(compared, false), after: link.id, subjects: [], anchor: from.subject, drawnAs: { [link.from]: from.subject.id, [link.to]: to.subject.id }, says: say.linkNew(nameOf(link.from, factsNow), link.kind, nameOf(link.to, factsNow), sourceName), refs: link.refs },
      ['new', link.kind, link.from, link.to],
    );
  }

  // What nothing above accounts for: a drawing read as no fact or link now, with no record and no move.
  const accounted = new Set<string>();
  for (const record of records) for (const subject of record.subjects) accounted.add(keyOfSubject(subject));
  for (const move of relocated) accounted.add(keyOfSubject(move.subject));
  for (const map of [nodesNow, edgesNow]) for (const drawings of map.values()) for (const drawing of drawings) accounted.add(keyOfSubject(drawing.subject));
  checkReferences(index.all.filter(({ drawing }) => !accounted.has(keyOfSubject(drawing.subject))));

  return result();
}

export { counted } from './contract';

/** What a change of `kind` keeps as drawn when the person says "Keep as drawn". */
export function keptAspectsOf(record: ChangeRecord): KeptAspect[] {
  switch (record.kind satisfies ChangeKind) {
    case 'part-gone':
    case 'link-gone':
      return ['presence'];
    case 'link-changed':
      return ['meaning'];
    case 'part-renamed':
    case 'part-changed':
      return (record.fields ?? []).map((field) => (field.field === 'meaning' ? 'meaning' : field.field)) as KeptAspect[];
    default:
      return [];
  }
}
