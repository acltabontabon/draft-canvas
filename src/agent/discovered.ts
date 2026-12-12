/**
 * From what a discovery run found to a change to a diagram: the facts and links a person chose, as
 * the same `update_diagram` operations an agent sends.
 *
 * Nothing here draws. It writes requests for `applyUpdate`, so where a new shape goes, how big it
 * is, what is refused and how the change is listed for review are the agent pipeline's, done one
 * way. And it only ever adds: a new shape for a fact, a new connector for a link, a reference on a
 * shape or connector that is already there. It never moves, renames, restyles or removes anything,
 * and a fact that is already drawn gets its references, never a second shape.
 *
 * Every reference it writes says which source it was read from, at which commit, whether the tree
 * was clean and what read it. One reference per place a fact was read; entries are added beside the
 * ones an element has and never merged with them. Citing the same place of the same source again
 * (the same file and the same name in it) is the same reference, read later: it takes the earlier
 * one's place, so an element does not fill up with one reference per commit.
 *
 * It trusts nothing about the diagram that the person did not say. The snapshot's source must be
 * one the diagram lists. A shape is taken to be a fact only when the person named it (`drawnAs`) or
 * when it already cites that fact from that source: never because of its id, which whoever can put
 * a shape in the file can choose. And only what a unit of the snapshot says was read is cited.
 *
 * The requests it returns are the only ones that may say where a reference was read from
 * (`trustEvidence`): an agent's own `update_diagram` cannot, whatever it sends.
 */

import { canCreateInside, mapRooms, roomsOf, samePath } from '../depth/tree';
import { confirmedHolds, EVIDENCE_LIMIT, isEvidence } from '../document/evidence';
import type { DraftDocument, DraftEdge, DraftNode, SourceEvidence } from '../document/types';
import type { Candidate } from '../discovery/across';
import { READ_STATES, shortHash, type Fact, type Link, type Ref, type Snapshot } from '../discovery/contract';
import type { Drift, Relocated, Subject } from '../living/contract';
import { isKept, type KeptAspect } from '../document/intent';
import { proposedIn } from '../document/proposed';
import { cites, drawnAsShape, endpointOf, relationshipIdFor, samePlace, SEMANTIC_OF, SHAPE_OF, shapeIdFor } from '../living/shapes';
import { evidenceKey } from '../model/model';
import { AGENT_LIMITS, trustEvidence } from './input';
import { ELEMENT_TYPES } from './vocabulary';

export { drawnAsShape, overviewOf, relationshipIdFor, shapeIdFor } from '../living/shapes';

export interface DiscoverySelection {
  /** Facts to draw as new shapes. One already drawn (by an earlier selection, or named in `drawnAs`) is not drawn again. */
  facts?: readonly string[];
  /** Links to draw as new connectors. Both ends must be shapes: drawn by this selection or already there. */
  links?: readonly string[];
  /** Facts that are shapes the diagram already has: fact id to shape id. Nothing is drawn for these. */
  drawnAs?: Readonly<Record<string, string>>;
  /** Of the facts in `drawnAs`, the ones whose references are added to their shape. Nothing else about the shape changes. */
  attach?: readonly string[];
  /** The view new shapes go into: owner ids from the top. The top view when absent. */
  view?: readonly string[];
  /** A shape of that view to put the new shapes inside of, in place of beside it. */
  inside?: string;
}

/** One `update_diagram` request: a view, and the operations to run in it. */
export interface ProjectedRequest {
  view: string[];
  ops: Record<string, unknown>[];
}

export interface Projection {
  /** In the order to send them. Each passes `update_diagram`'s own validation. */
  requests: ProjectedRequest[];
  /** What was chosen and not written, each with why. */
  skipped: { id: string; reason: string }[];
  /**
   * What was written another way than a shape inside what it is part of or a connector of its own:
   * a shape put beside its whole, a link shown by one shape being inside another. Each with how.
   * Absent when there is none.
   */
  notes?: { id: string; note: string }[];
}

/** Whether a shape of that element type can hold a view of its own: the rule `canCreateInside` holds a shape to, for one not yet made. */
function holdsInside(type: string): boolean {
  const native = ELEMENT_TYPES[type];
  return !!native && (native.type === 'service' || (native.type === 'component' && (native.componentKind ?? 'generic') !== 'port'));
}

/** The references a fact or a link becomes: one for each place it was read. */
export function evidenceOf(snapshot: Snapshot, item: Fact | Link): SourceEvidence[] {
  const version = snapshot.providers.find((provider) => provider.id === item.by)?.version;
  const out: SourceEvidence[] = [];
  for (const ref of item.refs) {
    const entry: SourceEvidence = {
      path: ref.path,
      basis: item.origin === 'found' ? 'observed' : 'inferred',
      ...(ref.symbol === undefined ? {} : { symbol: ref.symbol }),
      ...(snapshot.revision.commit === undefined ? {} : { commit: snapshot.revision.commit }),
      ...(ref.line === undefined ? {} : { line: ref.line }),
      ...(item.why === undefined ? {} : { explanation: item.why.slice(0, 300) }),
      source: snapshot.source.id,
      ...(snapshot.revision.dirty === true ? { dirty: true as const } : {}),
      ...(version === undefined ? {} : { via: `${item.by}/${version}` }),
    };
    if (isEvidence(entry)) out.push(entry);
  }
  return out;
}

/**
 * A request `projectDiscovery` made, after it was copied (sent to another thread and back, kept and
 * read again): a copy is not the list that was made, so it is said again that this code made it.
 * For the code that applies a projection; never for anything that arrived as tool input.
 */
export function projected(request: ProjectedRequest): ProjectedRequest {
  trustEvidence(request.ops);
  return request;
}

interface Placed {
  path: readonly string[];
  node?: DraftNode;
}

export function projectDiscovery(file: DraftDocument, snapshot: Snapshot, selection: DiscoverySelection): Projection {
  const skipped: Projection['skipped'] = [];
  const skip = (id: string, reason: string): void => void skipped.push({ id, reason });
  // Two connections are two sources: a snapshot of one the diagram does not list is not this diagram's.
  if (!(file.sources ?? []).some((source) => source.id === snapshot.source.id)) return { requests: [], skipped: [{ id: snapshot.source.id, reason: 'The diagram is not connected to this source.' }] };
  const facts = new Map(snapshot.facts.map((fact) => [fact.id, fact]));
  const links = new Map(snapshot.links.map((link) => [link.id, link]));
  // Only what a unit says was read is cited, whatever else the snapshot holds.
  const readUnits = new Set(snapshot.units.filter((unit) => READ_STATES.includes(unit.state)).map((unit) => `${unit.path}\u0000${unit.provider}`));
  const wasRead = (item: Fact | Link): boolean => item.refs.length > 0 && item.refs.every((ref) => readUnits.has(`${ref.path}\u0000${item.by}`));
  const UNREAD = 'The snapshot does not say the file it was read from was read.';

  const shapes = new Map<string, Placed>();
  const edges = new Map<string, { path: readonly string[]; edges: readonly DraftEdge[] }>();
  for (const room of roomsOf(file)) {
    for (const node of room.graph.nodes) shapes.set(node.id, { path: room.path, node });
    edges.set(keyOf(room.path), { path: room.path, edges: room.graph.edges });
  }

  // Where new shapes go: a view, or the inside of one of its shapes.
  const view = [...(selection.view ?? [])];
  let target: string[] | undefined = view;
  let whyNot = '';
  if (view.length > 0 && !samePath(shapes.get(view[view.length - 1]!)?.path ?? ['?'], view.slice(0, -1))) {
    target = undefined;
    whyNot = 'The view to add it to is not in the diagram.';
  } else if (selection.inside !== undefined) {
    const owner = shapes.get(selection.inside);
    if (!owner?.node || !samePath(owner.path, view)) {
      target = undefined;
      whyNot = 'The shape to put it inside is not in that view.';
    } else if (!canCreateInside(owner.node)) {
      target = undefined;
      whyNot = 'That shape cannot hold a view of its own.';
    } else if (view.length + 1 > AGENT_LIMITS.insideDepth) {
      target = undefined;
      whyNot = 'That would be deeper than a diagram goes.';
    } else target = [...view, selection.inside];
  }

  /** What each fact is drawn as, after this selection: the shape's id, the view it is in, and whether it can hold a view of its own. */
  const drawn = new Map<string, { id: string; path: readonly string[]; holds: boolean }>();
  for (const [fact, shape] of Object.entries(selection.drawnAs ?? {})) {
    const placed = shapes.get(shape);
    if (!facts.has(fact)) skip(fact, 'It is not in the snapshot.');
    else if (!placed) skip(fact, 'The shape it is said to be is not in the diagram.');
    else drawn.set(fact, { id: shape, path: placed.path, holds: !!placed.node && canCreateInside(placed.node) });
  }
  const notes: NonNullable<Projection['notes']> = [];
  /** How many things a fact is part of, one inside the next: what it is part of is drawn before it is. */
  const levelOf = (id: string): number => {
    let level = 0;
    for (let above = facts.get(id)?.within; above !== undefined && level < 16; above = facts.get(above)?.within) level += 1;
    return level;
  };

  const adds = new Map<string, { nodes: Record<string, unknown>[]; relationships: Record<string, unknown>[] }>();
  const updates = new Map<string, Map<string, SourceEvidence[]>>();
  const addsIn = (path: readonly string[]) => {
    const key = keyOf(path);
    let entry = adds.get(key);
    if (!entry) adds.set(key, (entry = { nodes: [], relationships: [] }));
    return entry;
  };
  /** Adds `entries` to what the element at `id` cites, beside what it has: the ones it lacks, as many as fit. */
  const cite = (subject: string, path: readonly string[], id: string, existing: readonly SourceEvidence[] | undefined, entries: readonly SourceEvidence[]): void => {
    const key = keyOf(path);
    const inView = updates.get(key) ?? new Map<string, SourceEvidence[]>();
    updates.set(key, inView);
    const current = inView.get(id) ?? [...(existing ?? [])];
    const has = new Set(current.map(evidenceKey));
    let left = 0;
    let added = 0;
    for (const entry of entries) {
      if (has.has(evidenceKey(entry))) continue;
      // The same place of the same source, read again: the later reading, where the earlier one was.
      const earlier = current.findIndex((held) => samePlace(held, entry));
      if (earlier !== -1) {
        has.delete(evidenceKey(current[earlier]!));
        has.add(evidenceKey(entry));
        current[earlier] = entry;
        added += 1;
        continue;
      }
      if (current.length >= EVIDENCE_LIMIT) {
        left += 1;
        continue;
      }
      has.add(evidenceKey(entry));
      current.push(entry);
      added += 1;
    }
    if (added > 0) inView.set(id, current);
    if (left > 0) skip(subject, `${left} of its references did not fit: an element holds ${EVIDENCE_LIMIT}.`);
  };

  const wanted = [...new Set(selection.facts ?? [])].sort((a, b) => levelOf(a) - levelOf(b) || (a < b ? -1 : a > b ? 1 : 0));
  const attach = new Set(selection.attach ?? []);
  for (const id of wanted) {
    const fact = facts.get(id);
    if (!fact) {
      skip(id, 'It is not in the snapshot.');
      continue;
    }
    if (!wasRead(fact)) {
      skip(id, UNREAD);
      continue;
    }
    if (drawn.has(id)) {
      attach.add(id);
      continue;
    }
    // Drawn by an earlier selection from this same source: its references, never a second shape.
    // Known by what it cites, not by its id: a shape someone else put under that id is not the fact.
    const known = shapes.get(shapeIdFor(snapshot.source.id, id));
    if (known && cites(known.node, snapshot.source.id, fact)) {
      drawn.set(id, { id: shapeIdFor(snapshot.source.id, id), path: known.path, holds: !!known.node && canCreateInside(known.node) });
      attach.add(id);
      continue;
    }
    if (known) {
      skip(id, 'A shape with the id it would be given is already there, and does not cite it. Say which shape it is, or draw it elsewhere.');
      continue;
    }
    const shape = endpointOf(fact, facts) ? undefined : SHAPE_OF[fact.kind];
    if (!shape) {
      skip(id, 'A fact of this kind is not drawn as a shape.');
      continue;
    }
    // Where it goes: inside the nearest thing it is part of that is drawn, since depth is what a
    // view is for; beside that thing when its shape holds no view of its own or the view would be
    // deeper than a diagram goes; and where the person said, when nothing it is part of is drawn.
    let home: readonly string[] | undefined = target;
    for (let above = fact.within, steps = 0; above !== undefined && steps < 16; above = facts.get(above)?.within, steps += 1) {
      const whole = facts.get(above);
      if (!whole) break;
      const existing = drawn.has(above) ? undefined : existingShape(shapes, snapshot, whole);
      const parent = drawn.get(above) ?? (existing ? { ...existing, holds: canCreateInside(shapes.get(existing.id)!.node!) } : undefined);
      if (!parent) continue;
      if (!parent.holds) {
        home = parent.path;
        notes.push({ id, note: 'What it is part of is drawn as a shape that holds no view of its own, so it is beside it.' });
      } else if (parent.path.length + 1 > AGENT_LIMITS.insideDepth) {
        home = parent.path;
        notes.push({ id, note: 'Inside what it is part of would be deeper than a diagram goes, so it is beside it.' });
      } else home = [...parent.path, parent.id];
      break;
    }
    if (!home) {
      skip(id, whyNot);
      continue;
    }
    const technology = typeof fact.attrs?.technology === 'string' ? fact.attrs.technology : undefined;
    const evidence = evidenceOf(snapshot, fact).slice(0, EVIDENCE_LIMIT);
    const type = home.length > 0 ? shape.inside : shape.top;
    addsIn(home).nodes.push({
      id: shapeIdFor(snapshot.source.id, id),
      type,
      label: fact.name.slice(0, AGENT_LIMITS.labelLength),
      ...(technology ? { technology: technology.slice(0, AGENT_LIMITS.technologyLength) } : {}),
      ...(evidence.length > 0 ? { evidence } : {}),
    });
    drawn.set(id, { id: shapeIdFor(snapshot.source.id, id), path: home, holds: holdsInside(type) });
  }

  for (const id of [...attach].sort()) {
    const fact = facts.get(id);
    const at = drawn.get(id);
    if (!fact || !at) {
      if (!skipped.some((entry) => entry.id === id)) skip(id, 'It is not a shape in the diagram, so there is nothing to add its references to.');
      continue;
    }
    if (!wasRead(fact)) {
      if (!skipped.some((entry) => entry.id === id)) skip(id, UNREAD);
      continue;
    }
    cite(id, at.path, at.id, shapes.get(at.id)?.node?.evidence, evidenceOf(snapshot, fact));
  }

  /**
   * A connector joins two shapes of one view. A link whose ends are in one view is drawn there. One
   * whose ends are in different views is drawn where the two meet: between the outermost shapes
   * that hold each end in the deepest view both are under, once for a pair of shapes however many
   * links come to it. Never across views.
   */
  const pending = new Map<string, { evidence?: SourceEvidence[] }>();
  const pairKey = (path: readonly string[], from: string, to: string): string => `${keyOf(path)}${SEPARATOR}${SEPARATOR}${from}${SEPARATOR}${to}`;
  const chosenLinks = [...new Set(selection.links ?? [])].sort();
  const lifted: { id: string; link: Link; from: string; to: string; path: readonly string[] }[] = [];
  const connect = (id: string, link: Link, semantic: string, path: readonly string[], from: string, to: string, once: boolean): void => {
    const evidence = evidenceOf(snapshot, link);
    // A connector that already joins the two, the same way round, is the link: it gets the references.
    const already = edges.get(keyOf(path))?.edges.find((edge) => edge.source === from && edge.target === to);
    if (already) {
      cite(id, path, already.id, already.evidence, evidence);
      return;
    }
    const held = pending.get(pairKey(path, from, to));
    if (held && once) {
      // The pair is joined by this selection already: its references go on that connector, as many as fit.
      const has = new Set((held.evidence ?? []).map(evidenceKey));
      for (const entry of evidence) if (!has.has(evidenceKey(entry)) && (held.evidence ?? []).length < EVIDENCE_LIMIT) (held.evidence ??= []).push(entry);
      return;
    }
    const relationship: Record<string, unknown> & { evidence?: SourceEvidence[] } = { id: relationshipIdFor(snapshot.source.id, id), from, to, semantic, ...(evidence.length > 0 ? { evidence: evidence.slice(0, EVIDENCE_LIMIT) } : {}) };
    addsIn(path).relationships.push(relationship);
    if (!held) pending.set(pairKey(path, from, to), relationship);
  };
  for (const id of chosenLinks) {
    const link = links.get(id);
    if (!link) {
      skip(id, 'It is not in the snapshot.');
      continue;
    }
    const semantic = SEMANTIC_OF[link.kind];
    if (!semantic) {
      skip(id, 'A link of this kind is shown by where a shape is, not by a connector.');
      continue;
    }
    if (typeof link.to !== 'string') {
      skip(id, 'Its other end was not resolved.');
      continue;
    }
    if (!wasRead(link)) {
      skip(id, UNREAD);
      continue;
    }
    const from = drawn.get(link.from) ?? existingShape(shapes, snapshot, facts.get(link.from));
    const to = drawn.get(link.to) ?? existingShape(shapes, snapshot, facts.get(link.to));
    if (!from || !to) {
      skip(id, 'One of its ends is not drawn.');
      continue;
    }
    if (!samePath(from.path, to.path)) {
      // In different views: joined where the two meet, after every link that is in one view.
      let common = 0;
      while (common < from.path.length && common < to.path.length && from.path[common] === to.path[common]) common += 1;
      lifted.push({ id, link, path: from.path.slice(0, common), from: from.path.length > common ? from.path[common]! : from.id, to: to.path.length > common ? to.path[common]! : to.id });
      continue;
    }
    if (from.id === to.id) {
      skip(id, 'Both of its ends are the same shape.');
      continue;
    }
    connect(id, link, semantic, from.path, from.id, to.id, false);
  }
  for (const { id, link, path, from, to } of lifted) {
    // One end is inside the other: where it is says so, and no connector does.
    if (from === to) notes.push({ id, note: 'One of its ends is inside the other: shown by where the shape is, not by a connector.' });
    else connect(id, link, SEMANTIC_OF[link.kind]!, path, from, to, true);
  }

  // One request for each view touched, outermost first: a shape is there before anything goes inside it.
  const paths = [...new Set([...adds.keys(), ...updates.keys()])].sort((a, b) => depthOf(a) - depthOf(b) || (a < b ? -1 : a > b ? 1 : 0));
  const requests: ProjectedRequest[] = [];
  for (const key of paths) {
    const ops: Record<string, unknown>[] = [];
    const added = adds.get(key);
    if (added && (added.nodes.length > 0 || added.relationships.length > 0)) {
      for (let at = 0; at < Math.max(added.nodes.length, 1); at += AGENT_LIMITS.nodesPerRequest) {
        const nodes = added.nodes.slice(at, at + AGENT_LIMITS.nodesPerRequest);
        // Connectors go with the last of the shapes, when every end they could name is there.
        const last = at + AGENT_LIMITS.nodesPerRequest >= added.nodes.length;
        ops.push({ op: 'add', ...(nodes.length > 0 ? { nodes } : {}), ...(last && added.relationships.length > 0 ? { relationships: added.relationships.slice(0, AGENT_LIMITS.relationshipsPerRequest) } : {}) });
      }
      for (const left of added.relationships.slice(AGENT_LIMITS.relationshipsPerRequest)) skip(String(left.id), 'More connectors than one request adds.');
    }
    for (const [id, evidence] of [...(updates.get(key) ?? [])].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) ops.push({ op: 'update', id, set: { evidence } });
    const view = key === '' ? [] : key.split(SEPARATOR);
    // Made here, from a snapshot: these, and nothing an agent sends, say where a reference was read from.
    for (let at = 0; at < ops.length; at += AGENT_LIMITS.opsPerRequest) requests.push({ view, ops: trustEvidence(ops.slice(at, at + AGENT_LIMITS.opsPerRequest)) });
  }
  return { requests, skipped, ...(notes.length > 0 ? { notes } : {}) };
}

/* ----------------------------------------------------- across sources -- */

/** What confirming a candidate across two sources is to write. */
export interface AcrossChoice {
  /** The candidate, as `discovery/across.ts` offered it. */
  candidate: Candidate;
  /** "Pick another": the fact of the other source the person named in place of the candidate's `to`. */
  to?: string;
  /** The view a shape that is not drawn yet goes into. The top view when absent. */
  view?: readonly string[];
}

export interface AcrossProjection extends Projection {
  /**
   * The connector the person's join is marked on (`DraftEdge.confirmed`), once the requests have
   * run: one drawn by them, or one that was there. Absent for a `same-thing`, which draws no
   * connector, and when nothing can be joined.
   */
  confirm?: { view: string[]; edge: string };
}

/** The semantic a confirmed candidate's connector is drawn with, and its words. */
const ACROSS_SEMANTIC = { calls: 'calls', 'publishes-consumes': 'event' } as const;

/** The semantics that say the same kind of thing as each candidate: a request and its answer, or a message sent and taken. */
const ACROSS_FAMILY: Readonly<Record<'calls' | 'publishes-consumes', ReadonlySet<string>>> = {
  calls: new Set(['calls', 'http', 'grpc', 'query', 'command']),
  'publishes-consumes': new Set(['event', 'publishes', 'consumes', 'fansOut', 'deliversTo']),
};

/**
 * Whether a connector the person already has between the two shapes may carry a confirmed
 * candidate: it says nothing of what it is, or it says the same kind of thing, whoever gave it that
 * meaning. Anything else is left exactly as it is.
 */
function joinsAs(edge: DraftEdge, kind: 'calls' | 'publishes-consumes'): boolean {
  // Inferred or chosen, a meaning of another kind (`replicates`) is not this one.
  return edge.semantic === undefined || ACROSS_FAMILY[kind].has(edge.semantic);
}

/** Where a fact is drawn: the one shape that cites it from that source, the one under its own id first. */
function shapeCiting(file: DraftDocument, snapshot: Snapshot, fact: Fact): { id: string; path: readonly string[] } | 'many' | undefined {
  const own = shapeIdFor(snapshot.source.id, fact.id);
  let found: { id: string; path: readonly string[] } | undefined;
  let count = 0;
  for (const room of roomsOf(file)) {
    for (const node of room.graph.nodes) {
      if (!cites(node, snapshot.source.id, fact)) continue;
      if (node.id === own) return { id: node.id, path: room.path };
      found = { id: node.id, path: room.path };
      count += 1;
    }
  }
  return count > 1 ? 'many' : found;
}

/**
 * Confirming a candidate across two sources, as `update_diagram` requests, the way a choice from
 * one snapshot is (`projectDiscovery`): each end is the shape that already cites it from its own
 * source, or is drawn first, as a choice of that fact would draw it. Then ONE connector between
 * the two, carrying the references of both sides as each reader wrote them, and nothing more; a
 * connector already joining the two, the same way round, is cited instead of drawing a second one.
 * A `same-thing` draws no connector: the specification's references go on the shape that draws
 * the application it describes.
 *
 * The person's join is not in the requests: `confirm` says which connector it goes on, and only
 * the code that applies a projection marks it (`withConfirmed`). Nothing an agent sends can.
 */
export function projectAcross(file: DraftDocument, from: Snapshot, to: Snapshot, choice: AcrossChoice): AcrossProjection {
  const { candidate } = choice;
  const listed = new Set((file.sources ?? []).map((source) => source.id));
  if (!listed.has(from.source.id) || !listed.has(to.source.id) || from.source.id === to.source.id) return { requests: [], skipped: [{ id: candidate.id, reason: 'The diagram is not connected to both sources.' }] };
  if (candidate.from.source !== from.source.id || candidate.to.source !== to.source.id) return { requests: [], skipped: [{ id: candidate.id, reason: 'These are not the sources the candidate is between.' }] };
  const fromFact = from.facts.find((fact) => fact.id === candidate.from.fact);
  const toFact = to.facts.find((fact) => fact.id === (choice.to ?? candidate.to.fact));
  const fromCites = from.facts.find((fact) => fact.id === candidate.cites.from);
  // Another end the person chose cites itself: it is their pick, and what it is is all there is to say of it.
  const toCites = choice.to === undefined ? to.facts.find((fact) => fact.id === candidate.cites.to) : toFact;
  if (!fromFact || !toFact || !fromCites || !toCites) return { requests: [], skipped: [{ id: candidate.id, reason: 'What it was read from is not in the latest read of both sources.' }] };
  if (!drawnAsShape(toFact, to) || !drawnAsShape(fromFact, from)) return { requests: [], skipped: [{ id: candidate.id, reason: 'A fact of this kind is not drawn as a shape.' }] };

  const view = [...(choice.view ?? [])];
  const requests: ProjectedRequest[] = [];
  const skipped: Projection['skipped'] = [];
  const notes: NonNullable<Projection['notes']> = [];
  /** The shape an end is, drawn now when it is not there: its id and its view. */
  const endShape = (snapshot: Snapshot, fact: Fact): { id: string; path: readonly string[] } | undefined => {
    const there = shapeCiting(file, snapshot, fact);
    if (there === 'many') {
      skipped.push({ id: fact.id, reason: 'More than one shape cites it. Draw the connector between the one you mean.' });
      return undefined;
    }
    if (there) return there;
    const drawn = projectDiscovery(file, snapshot, { facts: [fact.id], view });
    skipped.push(...drawn.skipped);
    notes.push(...(drawn.notes ?? []));
    const id = shapeIdFor(snapshot.source.id, fact.id);
    const at = drawn.requests.find((request) => request.ops.some((op) => op.op === 'add' && Array.isArray(op.nodes) && (op.nodes as { id?: unknown }[]).some((node) => node.id === id)));
    if (!at) return undefined;
    requests.push(...drawn.requests);
    return { id, path: at.view };
  };

  /**
   * The shape the other end is. A specification's own application (its source holds more than one
   * application of code) is never drawn a second time for what is drawn already: a shape citing it
   * is it, and so is the one shape citing an application whose files sit beside the document. Only
   * then is it drawn, and the preview says so.
   */
  const otherEnd = (): { id: string; path: readonly string[] } | undefined => {
    if (!candidate.to.specification || choice.to !== undefined) return endShape(to, toFact);
    const cited = shapeCiting(file, to, toFact);
    if (cited && cited !== 'many') return cited;
    const folder = toFact.refs[0]?.path.includes('/') ? toFact.refs[0]!.path.slice(0, toFact.refs[0]!.path.lastIndexOf('/') + 1) : '';
    if (folder !== '') {
      const beside = to.facts.filter((fact) => fact.kind === 'application' && fact.id !== toFact.id && fact.refs.some((ref) => ref.path.startsWith(folder)));
      const shapes = beside.map((fact) => shapeCiting(file, to, fact)).filter((shape): shape is { id: string; path: readonly string[] } => shape !== undefined && shape !== 'many');
      const distinct = [...new Map(shapes.map((shape) => [shape.id, shape])).values()];
      if (distinct.length === 1) return distinct[0];
    }
    notes.push({ id: toFact.id, note: `${candidate.to.name} is drawn for its specification: ${candidate.to.sourceName} holds more than one application, and which one it describes is not said.` });
    return endShape(to, toFact);
  };
  /** The specification a code application was found by, cited on that application's shape too. */
  const citeSpecification = (shape: { id: string; path: readonly string[] }): void => {
    if (choice.to !== undefined || toCites.id === toFact.id || toCites.kind !== 'application') return;
    const node = roomsOf(file).find((room) => samePath(room.path, shape.path))?.graph.nodes.find((entry) => entry.id === shape.id);
    const held = lastEvidence(requests, shape.id) ?? node?.evidence ?? addedEvidence(requests, shape.id) ?? [];
    const evidence = joinedEvidence(held, evidenceOf(to, toCites), []);
    if (!sameEvidence(held, evidence)) requests.push({ view: [...shape.path], ops: trustEvidence([{ op: 'update', id: shape.id, set: { evidence } }]) });
  };

  if (candidate.kind === 'same-thing') {
    const shape = otherEnd();
    if (!shape) return { requests: [], skipped, ...(notes.length ? { notes } : {}) };
    citeSpecification(shape);
    // What the shape cites by now: an update above, the shape as it is, or as it is drawn here.
    const latest = lastEvidence(requests, shape.id) ?? roomsOf(file).find((room) => samePath(room.path, shape.path))?.graph.nodes.find((entry) => entry.id === shape.id)?.evidence ?? addedEvidence(requests, shape.id) ?? [];
    const evidence = joinedEvidence(latest, evidenceOf(from, fromCites), []);
    if (!sameEvidence(latest, evidence)) requests.push({ view: [...shape.path], ops: trustEvidence([{ op: 'update', id: shape.id, set: { evidence } }]) });
    return { requests, skipped, ...(notes.length ? { notes } : {}) };
  }

  const a = endShape(from, fromFact);
  const b = otherEnd();
  if (!a || !b) return { requests: [], skipped, ...(notes.length ? { notes } : {}) };
  citeSpecification(b);
  // A connector joins two shapes of one view: in different views, the outermost shapes holding
  // each end in the deepest view both are under, as a choice from one source is drawn.
  let common = 0;
  while (common < a.path.length && common < b.path.length && a.path[common] === b.path[common]) common += 1;
  const path = a.path.slice(0, common);
  const source = a.path.length > common ? a.path[common]! : a.id;
  const target = b.path.length > common ? b.path[common]! : b.id;
  if (source === target) return { requests: [], skipped: [...skipped, { id: candidate.id, reason: 'One of its ends is inside the other: there is no connector to draw between them.' }], ...(notes.length ? { notes } : {}) };
  const fromEvidence = evidenceOf(from, fromCites);
  const toEvidence = evidenceOf(to, toCites);
  const room = roomsOf(file).find((entry) => samePath(entry.path, path));
  const already = room?.graph.edges.find((edge) => edge.source === source && edge.target === target);
  if (already && !joinsAs(already, candidate.kind)) {
    // What the person drew says something else: it is never relabelled or cited for this. A second
    // ordinary connector the same way round is not one a diagram takes (`update_diagram`, Connect),
    // so nothing is drawn, and the reason is the person's to read.
    const named = (id: string): string => room?.graph.nodes.find((node) => node.id === id)?.text?.trim() || id;
    return { requests: [], skipped: [...skipped, { id: candidate.id, reason: `${named(source)} and ${named(target)} are already joined by "${already.semantic}"; it is left as it is, so nothing is drawn.` }], ...(notes.length ? { notes } : {}) };
  }
  if (already) {
    const evidence = joinedEvidence(already.evidence, fromEvidence, toEvidence);
    // A join is of two references: with no room on it for one of each side, it is not made.
    const holds = (entries: readonly SourceEvidence[]): boolean => entries.some((entry) => evidence.some((kept) => evidenceKey(kept) === evidenceKey(entry)));
    if (!holds(fromEvidence) || !holds(toEvidence)) {
      return { requests: [], skipped: [...skipped, { id: candidate.id, reason: `The connector between them already holds ${EVIDENCE_LIMIT} references, so there is no room for both sides'. Nothing was joined.` }], ...(notes.length ? { notes } : {}) };
    }
    // Confirmed again with nothing new to cite: nothing to write, and the join stands as it is.
    if (!sameEvidence(already.evidence ?? [], evidence)) requests.push({ view: [...path], ops: trustEvidence([{ op: 'update', id: already.id, set: { evidence } }]) });
    return { requests, skipped, ...(notes.length ? { notes } : {}), confirm: { view: [...path], edge: already.id } };
  }
  const id = `r_${shortHash('across', candidate.id, toFact.id)}`;
  const relationship = {
    id,
    from: source,
    to: target,
    semantic: ACROSS_SEMANTIC[candidate.kind],
    ...(candidate.kind === 'publishes-consumes' ? { label: candidate.key.value.slice(0, AGENT_LIMITS.relationshipLabelLength) } : {}),
    evidence: joinedEvidence(undefined, fromEvidence, toEvidence),
  };
  requests.push({ view: [...path], ops: trustEvidence([{ op: 'add', relationships: [relationship] }]) });
  return { requests, skipped, ...(notes.length ? { notes } : {}), confirm: { view: [...path], edge: id } };
}

/** Whether two lists of references hold the same entries in the same order. */
function sameEvidence(a: readonly SourceEvidence[], b: readonly SourceEvidence[]): boolean {
  return a.length === b.length && a.every((entry, index) => evidenceKey(entry) === evidenceKey(b[index]!));
}

/** The references the last update in `requests` gives an element, when one does. */
function lastEvidence(requests: readonly ProjectedRequest[], id: string): SourceEvidence[] | undefined {
  let found: SourceEvidence[] | undefined;
  for (const request of requests) for (const op of request.ops) if (op.op === 'update' && op.id === id && Array.isArray((op.set as { evidence?: unknown } | undefined)?.evidence)) found = (op.set as { evidence: SourceEvidence[] }).evidence;
  return found;
}

/** The references a request in `requests` gives a new shape, for one whose references are added to before it is there. */
function addedEvidence(requests: readonly ProjectedRequest[], id: string): SourceEvidence[] | undefined {
  for (const request of requests) {
    for (const op of request.ops) {
      const node = op.op === 'add' && Array.isArray(op.nodes) ? (op.nodes as { id?: unknown; evidence?: SourceEvidence[] }[]).find((entry) => entry.id === id) : undefined;
      if (node) return node.evidence;
    }
  }
  return undefined;
}

/**
 * What an element cites with both sides' references beside it: each side's as its reader wrote
 * them, none merged with another, at least one of each when both have any, and no more than an
 * element holds. The same place of the same source read again takes the earlier one's place.
 */
function joinedEvidence(held: readonly SourceEvidence[] | undefined, one: readonly SourceEvidence[], other: readonly SourceEvidence[]): SourceEvidence[] {
  const out = [...(held ?? [])];
  const room = Math.max(0, EVIDENCE_LIMIT - out.length);
  // Shared fairly: half each, and what one side does not use the other may.
  const firstShare = Math.min(one.length, Math.max(Math.ceil(room / 2), room - other.length));
  const add = (entries: readonly SourceEvidence[], most: number): void => {
    let added = 0;
    for (const entry of entries) {
      if (added >= most) break;
      const keyOf = evidenceKey(entry);
      if (out.some((existing) => evidenceKey(existing) === keyOf)) continue;
      const earlier = out.findIndex((existing) => samePlace(existing, entry));
      if (earlier !== -1) out[earlier] = entry;
      else if (out.length < EVIDENCE_LIMIT) out.push(entry);
      else break;
      added += 1;
    }
  };
  add(one, firstShare);
  add(other, EVIDENCE_LIMIT);
  return out;
}

/**
 * `file` with the connector a projection named marked as one a person confirmed: for the code that
 * applies an `AcrossProjection`, after its requests ran, and for nothing else. The same file when
 * there is no such connector, or its references do not name two sources (`confirmedHolds`).
 */
export function withConfirmed(file: DraftDocument, confirm: { view: readonly string[]; edge: string }): DraftDocument {
  return mapRooms(file, (graph, path) => {
    if (!samePath(path, confirm.view)) return graph;
    const index = graph.edges.findIndex((edge) => edge.id === confirm.edge);
    if (index === -1 || graph.edges[index]!.confirmed || !confirmedHolds(graph.edges[index]!.evidence)) return graph;
    const edges = graph.edges.slice();
    edges[index] = { ...edges[index]!, confirmed: true };
    return { ...graph, edges };
  });
}

/** A view's path as a map key. Shape ids hold no control character, so this one never sits inside one. */
const SEPARATOR = '\u0000';
const keyOf = (path: readonly string[]): string => path.join(SEPARATOR);
const depthOf = (key: string): number => (key === '' ? 0 : key.split(SEPARATOR).length);

/** The shape an earlier selection drew for `fact`, when the diagram has it: under the id it was given, and citing the fact. */
function existingShape(shapes: ReadonlyMap<string, Placed>, snapshot: Snapshot, fact: Fact | undefined): { id: string; path: readonly string[] } | undefined {
  if (!fact) return undefined;
  const id = shapeIdFor(snapshot.source.id, fact.id);
  const placed = shapes.get(id);
  return placed && cites(placed.node, snapshot.source.id, fact) ? { id, path: placed.path } : undefined;
}

/* ------------------------------------------------- Living Architecture -- */

/** A reference an accepted change rewrites, said in the change's review before it is applied. */
export interface Repaired {
  subject: Subject;
  from: Ref;
  to: Ref;
}

export interface ChangesProjection extends Projection {
  /** Every reference the requests rewrite, old place to new: nothing is rewritten that is not listed here. */
  repaired: Repaired[];
}

/**
 * The accepted change records of one source as `update_diagram` requests: the one place a reading
 * of a source may rename, change or remove what is drawn, and only the subjects of what the person
 * accepted. Something new is drawn by `projectDiscovery`, joining what the record says is already
 * drawn; a property is set to what the source reads now; something no longer found is removed with
 * what `removeElements` takes with it (the review lists that before Apply). It never moves or
 * restyles anything, and refuses a record about something `proposed` or kept as drawn in that
 * aspect, or one it cannot be sure of (`unknown`).
 *
 * References move only as `repairs` says: with `'subjects'`, those of the accepted records'
 * subjects; with `'all'`, every reference this device resolved quietly ("Update N references").
 */
export function projectChanges(file: DraftDocument, current: Snapshot, drift: Drift, accepted: readonly string[], repairs: 'subjects' | 'all' = 'subjects'): ChangesProjection {
  const skipped: Projection['skipped'] = [];
  const notes: NonNullable<Projection['notes']> = [];
  const repaired: Repaired[] = [];
  if (current.source.id !== drift.source || !(file.sources ?? []).some((source) => source.id === drift.source)) return { requests: [], skipped: [{ id: drift.source, reason: 'The diagram is not connected to this source.' }], repaired };
  const records = new Map(drift.records.map((record) => [record.id, record]));
  const proposed = proposedIn(file);
  const located = new Map<string, { path: readonly string[]; node?: DraftNode; edge?: DraftEdge }>();
  for (const room of roomsOf(file)) {
    for (const node of room.graph.nodes) located.set(`node:${node.id}`, { path: room.path, node });
    for (const edge of room.graph.edges) located.set(`edge:${edge.id}`, { path: room.path, edge });
  }
  const factsNow = new Map(current.facts.map((fact) => [fact.id, fact]));
  const linksNow = new Map(current.links.map((link) => [link.id, link]));
  const ops = new Map<string, { path: readonly string[]; ops: Record<string, unknown>[] }>();
  const opIn = (path: readonly string[], op: Record<string, unknown>): void => {
    const key = keyOf(path);
    const held = ops.get(key) ?? { path, ops: [] };
    held.ops.push(op);
    ops.set(key, held);
  };
  const additions: Projection[] = [];
  const touched = new Set<string>();

  for (const id of [...new Set(accepted)].sort()) {
    const record = records.get(id);
    if (!record) {
      skipped.push({ id, reason: 'It is no longer read so. Look at the changes again.' });
      continue;
    }
    if (record.certainty === 'unknown' || record.kind === 'evidence-unavailable' || record.kind === 'reference-unresolved') {
      skipped.push({ id, reason: 'Nothing can be applied for it: it is a question about a reference, not a change.' });
      continue;
    }
    const subjects = record.subjects.filter((subject) => {
      const at = located.get(`${subject.kind}:${subject.id}`);
      if (!at || !samePath(at.path, subject.path)) return false;
      if (subject.kind === 'node' ? proposed.nodes.has(subject.id) : proposed.edges.has(subject.id)) return false;
      return true;
    });
    if (record.kind === 'part-new' || record.kind === 'link-new') {
      const selection: DiscoverySelection = {
        ...(record.kind === 'part-new' ? { facts: [record.after!] } : {}),
        links: record.kind === 'link-new' ? [record.after!] : current.links.filter((link) => typeof link.to === 'string' && SEMANTIC_OF[link.kind] !== undefined && ((link.from === record.after && record.drawnAs?.[link.to] !== undefined) || (link.to === record.after && record.drawnAs?.[link.from] !== undefined))).map((link) => link.id),
        drawnAs: record.drawnAs ?? {},
        view: [...(record.anchor?.path ?? [])],
      };
      const projection = projectDiscovery(file, current, selection);
      additions.push(projection);
      continue;
    }
    if (subjects.length === 0) {
      skipped.push({ id, reason: 'What it is about is no longer drawn where it was.' });
      continue;
    }
    for (const subject of subjects) {
      const at = located.get(`${subject.kind}:${subject.id}`)!;
      if (record.kind === 'part-gone' || record.kind === 'link-gone') {
        if (isKept((at.node ?? at.edge)!, 'presence')) {
          skipped.push({ id, reason: 'It is kept as drawn.' });
          continue;
        }
        opIn(subject.path, { op: 'remove', ids: [subject.id] });
        continue;
      }
      const set: Record<string, unknown> = {};
      for (const field of record.fields ?? []) {
        const aspect: KeptAspect = field.field === 'meaning' ? 'meaning' : field.field;
        if (isKept((at.node ?? at.edge)!, aspect)) continue;
        if (field.field === 'name') set.label = field.after ?? null;
        else if (field.field === 'technology') set.technology = field.after ?? null;
        else if (field.field === 'meaning') set.semantic = field.after ?? null;
      }
      if (Object.keys(set).length === 0) {
        skipped.push({ id, reason: 'It is kept as drawn.' });
        continue;
      }
      opIn(subject.path, { op: 'update', id: subject.id, set });
      touched.add(`${subject.kind}:${subject.id}`);
    }
  }

  // References: rewritten only where said, and every one listed.
  const byElement = new Map<string, Relocated[]>();
  for (const move of drift.quiet.relocated) {
    const key = `${move.subject.kind}:${move.subject.id}`;
    if (repairs === 'subjects' && !touched.has(key)) continue;
    byElement.set(key, [...(byElement.get(key) ?? []), move]);
  }
  for (const [key, moves] of [...byElement].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const at = located.get(key);
    const element = at?.node ?? at?.edge;
    if (!at || !element?.evidence) continue;
    let changed = false;
    const evidence = element.evidence.map((entry) => {
      const move = moves.find((candidate) => entry.source === drift.source && entry.path === candidate.from.path && (entry.symbol ?? '') === (candidate.from.symbol ?? ''));
      if (!move) return entry;
      // The place it moved to, as the current reading has it: the line it is on now, and its commit.
      const item = [...factsNow.values(), ...linksNow.values()].find((candidate) => candidate.refs.some((ref) => ref.path === move.to.path && (ref.symbol ?? '') === (move.to.symbol ?? '')));
      const ref = item?.refs.find((candidate) => candidate.path === move.to.path && (candidate.symbol ?? '') === (move.to.symbol ?? ''));
      changed = true;
      repaired.push({ subject: move.subject, from: move.from, to: move.to });
      const { line: _line, commit: _commit, ...rest } = entry;
      return {
        ...rest,
        path: move.to.path,
        ...(move.to.symbol === undefined ? {} : { symbol: move.to.symbol }),
        ...(ref?.line === undefined ? {} : { line: ref.line }),
        ...(current.revision.commit === undefined ? {} : { commit: current.revision.commit }),
      } satisfies SourceEvidence;
    });
    if (changed) opIn(at.path, { op: 'update', id: element.id, set: { evidence } });
  }

  const requests: ProjectedRequest[] = [];
  for (const projection of additions) {
    requests.push(...projection.requests);
    skipped.push(...projection.skipped);
    notes.push(...(projection.notes ?? []));
  }
  for (const { path, ops: list } of [...ops.values()].sort((a, b) => a.path.length - b.path.length || (keyOf(a.path) < keyOf(b.path) ? -1 : 1))) {
    // Removals last in their view, so an update in the same request never names what is gone.
    const ordered = [...list.filter((op) => op.op !== 'remove'), ...list.filter((op) => op.op === 'remove')];
    for (let at = 0; at < ordered.length; at += AGENT_LIMITS.opsPerRequest) requests.push({ view: [...path], ops: trustEvidence(ordered.slice(at, at + AGENT_LIMITS.opsPerRequest)) });
  }
  return { requests, skipped, ...(notes.length > 0 ? { notes } : {}), repaired };
}
