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

import { canCreateInside, roomsOf } from '../depth/tree';
import { EVIDENCE_LIMIT, isEvidence } from '../document/evidence';
import type { DraftDocument, DraftEdge, DraftNode, SourceEvidence } from '../document/types';
import { READ_STATES, shortHash, type Fact, type FactKind, type Link, type LinkKind, type Snapshot } from '../discovery/contract';
import { evidenceKey } from '../model/model';
import { AGENT_LIMITS, trustEvidence } from './input';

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
}

/** The element type a fact is drawn as, at the top of a diagram and inside a shape; `undefined` for a kind that is not a shape. */
const SHAPE_OF: Readonly<Record<FactKind, { top: string; inside: string } | undefined>> = {
  application: { top: 'service', inside: 'component' },
  module: { top: 'service', inside: 'module' },
  component: { top: 'component', inside: 'component' },
  store: { top: 'database', inside: 'database' },
  // A named topic or queue is a Queue. What carries them is a service that runs, drawn as one with
  // its technology: a broker is never drawn as a Queue.
  channel: { top: 'queue', inside: 'queue' },
  broker: { top: 'service', inside: 'service' },
  external: { top: 'external-system', inside: 'external-system' },
  // What serves requests (a controller) is a part of its application. One of its endpoints is a
  // detail of it and never a shape: `endpointOf` decides.
  'entry-point': { top: 'component', inside: 'component' },
  // A declared client: beside the application it is what the application talks to, inside it the
  // part that does the talking.
  client: { top: 'external-system', inside: 'component' },
  producer: undefined,
  consumer: undefined,
  schedule: undefined,
};

/**
 * Whether a fact is one endpoint of what serves it (`GET /orders/{id}`): named by a path, or part of
 * another entry point. A detail of that one, listed under it and never drawn as a shape.
 */
function endpointOf(fact: Fact, facts: ReadonlyMap<string, Fact>): boolean {
  return fact.kind === 'entry-point' && (fact.name.includes('/') || (fact.within !== undefined && facts.get(fact.within)?.kind === 'entry-point'));
}

/**
 * Whether choosing `fact` draws a shape: its kind is one, and it is not a single endpoint. For
 * whoever lists facts to choose from, so nothing is offered that would only be skipped.
 */
export function drawnAsShape(fact: Fact, snapshot: Snapshot): boolean {
  return SHAPE_OF[fact.kind] !== undefined && !endpointOf(fact, new Map(snapshot.facts.filter((entry) => entry.id === fact.within).map((entry) => [entry.id, entry])));
}

/** The kinds a person is shown first: what there is and what it talks to, never the parts inside the parts. */
const OVERVIEW: readonly FactKind[] = ['application', 'module', 'entry-point', 'client', 'channel', 'broker', 'store', 'external'];

/**
 * The overview of a snapshot: its applications, how each is organised, where requests come in, what
 * it talks to, its channels and its stores, in id order. Components, producers, consumers,
 * schedules and single endpoints are detail: offered under what they are part of, and never part
 * of this. Whoever shows a snapshot starts from here; it chooses nothing by itself.
 */
export function overviewOf(snapshot: Snapshot): string[] {
  const facts = new Map(snapshot.facts.map((fact) => [fact.id, fact]));
  return snapshot.facts
    .filter((fact) => OVERVIEW.includes(fact.kind) && !endpointOf(fact, facts))
    .map((fact) => fact.id)
    .sort();
}

/** What a link is drawn as. `contains` is where a shape is, never a connector. */
const SEMANTIC_OF: Readonly<Record<LinkKind, string | undefined>> = {
  contains: undefined,
  calls: 'calls',
  publishes: 'publishes',
  consumes: 'consumes',
  reads: 'reads',
  writes: 'writes',
  depends: 'dependsOn',
};

/**
 * The id a fact's shape is given. The source is part of it: the same fact id read from two sources
 * is two shapes, because two connections are two sources whatever they hold.
 */
export function shapeIdFor(source: string, fact: string): string {
  return `s_${shortHash('shape', source, fact)}`;
}

export function relationshipIdFor(source: string, link: string): string {
  return `r_${shortHash('relationship', source, link)}`;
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

/** Whether `element` already cites `item` from this source: a reference of the source to a place the item was read. */
function cites(element: { evidence?: SourceEvidence[] } | undefined, source: string, item: Fact | Link): boolean {
  return (element?.evidence ?? []).some((entry) => entry.source === source && item.refs.some((ref) => ref.path === entry.path && (ref.symbol ?? '') === (entry.symbol ?? '')));
}

/** The same place of the same source: the file, and the name in it. */
const samePlace = (a: SourceEvidence, b: SourceEvidence): boolean => a.source !== undefined && a.source === b.source && a.path === b.path && (a.symbol ?? '') === (b.symbol ?? '');

const samePath = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, index) => id === b[index]);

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

  /** What each fact is drawn as, after this selection: the shape's id and the view it is in. */
  const drawn = new Map<string, { id: string; path: readonly string[] }>();
  for (const [fact, shape] of Object.entries(selection.drawnAs ?? {})) {
    const placed = shapes.get(shape);
    if (!facts.has(fact)) skip(fact, 'It is not in the snapshot.');
    else if (!placed) skip(fact, 'The shape it is said to be is not in the diagram.');
    else drawn.set(fact, { id: shape, path: placed.path });
  }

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

  const wanted = [...new Set(selection.facts ?? [])].sort();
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
      drawn.set(id, { id: shapeIdFor(snapshot.source.id, id), path: known.path });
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
    if (!target) {
      skip(id, whyNot);
      continue;
    }
    const technology = typeof fact.attrs?.technology === 'string' ? fact.attrs.technology : undefined;
    const evidence = evidenceOf(snapshot, fact).slice(0, EVIDENCE_LIMIT);
    addsIn(target).nodes.push({
      id: shapeIdFor(snapshot.source.id, id),
      type: target.length > 0 ? shape.inside : shape.top,
      label: fact.name.slice(0, AGENT_LIMITS.labelLength),
      ...(technology ? { technology: technology.slice(0, AGENT_LIMITS.technologyLength) } : {}),
      ...(evidence.length > 0 ? { evidence } : {}),
    });
    drawn.set(id, { id: shapeIdFor(snapshot.source.id, id), path: target });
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

  for (const id of [...new Set(selection.links ?? [])].sort()) {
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
      skip(id, 'Its ends are in different views.');
      continue;
    }
    if (from.id === to.id) {
      skip(id, 'Both of its ends are the same shape.');
      continue;
    }
    const evidence = evidenceOf(snapshot, link);
    // A connector that already joins the two, the same way round, is the link: it gets the references.
    const already = edges.get(keyOf(from.path))?.edges.find((edge) => edge.source === from.id && edge.target === to.id);
    if (already) {
      cite(id, from.path, already.id, already.evidence, evidence);
      continue;
    }
    addsIn(from.path).relationships.push({ id: relationshipIdFor(snapshot.source.id, id), from: from.id, to: to.id, semantic, ...(evidence.length > 0 ? { evidence: evidence.slice(0, EVIDENCE_LIMIT) } : {}) });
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
  return { requests, skipped };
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
