/**
 * What one gesture composes: a replica, a standby or a peer of the shapes it is asked of, drawn,
 * placed and said for what it is.
 *
 * Three actions, related and not interchangeable, and each creates only what it says:
 *
 * - a **replica** is a copy: a matching shape labelled "replica" and a connector that copies to it,
 *   with whether a write waits for the copy left unsaid. It is in no set and takes over nothing: a
 *   replica for reading, reporting or distribution is exactly that until someone says more.
 * - a **standby** is said to be next in line: the two stand in one set, the one asked of holds the
 *   work and the new one may take it over. Nothing is drawn to take a caller's work to it.
 * - a **peer** holds the same work: one set, both holding. Nothing copies between them.
 *
 * Whatever else follows is a choice the request makes outright (`canTakeOver`, `replication`,
 * `pathsFrom`), never something read into the action. The editor offers those choices in its
 * preview and an agent states them in its request; both run this function, so what is drawn is the
 * same whoever asked.
 *
 * Placement is part of the meaning here, so it is not left to chance: a shape put in another
 * failure domain is in that Boundary and the Boundary is grown to hold it; one put beside its
 * source stays in its source's Boundary. Nothing already drawn is moved to make room. Where there
 * is no clear place that keeps those promises the plan is refused, with the reason, rather than a
 * shape set down somewhere that says something untrue.
 *
 * Pure: `document/` only, so it runs in the editor and in the agent's worker alike.
 */
import { isArchitecture } from '../document/architectureShapes';
import { BOUNDARY_PAD, boundaryHeaderRoom, fitGroups } from '../document/boundaryFit';
import { createEdge, createNode } from '../document/factory';
import { drawnFor, isFloor, isFolded, shownNodes } from '../document/folding';
import { isHeld } from '../document/held';
import { createId } from '../document/ids';
import { LIMITS } from '../document/limits';
import { addEdges, addNodes, standTogether, updateNode } from '../document/operations';
import { failureDomainLabel, failureDomainsOf, keepsState } from '../document/standing';
import type { DraftDocument, DraftEdge, DraftNode, ReplicationMode } from '../document/types';

export type StandInAs = 'replica' | 'standby' | 'peer';

/** Where what is composed goes. */
export type StandInPlacement =
  /** Next to what it is a copy of, in the same Boundary. */
  | { kind: 'beside' }
  /** In this failure domain, where its source sits in another of the same sort. */
  | { kind: 'domain'; id: string }
  /** In a new failure domain made for it, beside its source's (or, where its source is in none, with one made round the source too). */
  | { kind: 'new-domain' }
  /** Centred on a point someone chose. */
  | { kind: 'at'; x: number; y: number };

/** Whether a connector that copies is drawn, and what it says of waiting: `unsaid` draws it and says nothing. */
export type StandInReplication = 'none' | 'unsaid' | ReplicationMode;

export interface StandInRequest {
  /** The shapes to compose for. Several are composed as one block that keeps their arrangement. */
  of: readonly string[];
  as: StandInAs;
  where: StandInPlacement;
  /** A replica only: say it can take over from what it copies. A standby can, and a peer holds the work. */
  canTakeOver?: boolean;
  /** Whether a copying connector is drawn. Absent: `unsaid` for a replica and for a standby of something that keeps state, `none` otherwise. */
  replication?: StandInReplication;
  /** Callers to draw a way to the new shape for: a path held in reserve, or for a peer the route they already use. */
  pathsFrom?: readonly string[];
  /** Ids for what is made, in order, where the caller must know them beforehand (an agent's request). */
  ids?: { nodes?: readonly string[] };
}

export interface StandInPlan {
  document: DraftDocument;
  /** What was made, in the order of `of`. */
  nodes: string[];
  edges: string[];
  /** Failure domains made for it. */
  boundaries: string[];
}

export interface StandInRefusal {
  refused: 'nothing-to-compose' | 'no-room' | 'locked' | 'not-a-domain' | 'full';
  why: string;
}

/** Between a shape and its stand-in: room for a connector's words between them. */
const GAP = 96;
/** Between two failure domains made side by side. */
const DOMAIN_GAP = 72;
/** How close to another shape a composed one may come. */
const CLEAR = 20;

type Box = { x: number; y: number; width: number; height: number };

const overlap = (a: Box, b: Box, clear = 0): boolean => a.x < b.x + b.width + clear && a.x + a.width + clear > b.x && a.y < b.y + b.height + clear && a.y + a.height + clear > b.y;
const within = (inner: Box, outer: Box): boolean => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

function boundsOf(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
}

/** What can have a stand-in composed for it, and as what. */
export function canStandIn(node: Pick<DraftNode, 'type' | 'serviceKind'>, as: StandInAs): boolean {
  if (node.type === 'database' || node.type === 'queue') return true;
  // A copy is of something that keeps what it is given; a service has a standby or a peer. Somebody
  // else's system has neither that is ours to draw, nor has the network, nor an app on a phone.
  if (node.type === 'service') return as !== 'replica' && node.serviceKind !== 'external' && node.serviceKind !== 'internet' && node.serviceKind !== 'mobile-app';
  return false;
}

/** The action a shape's own tile offers: the commonest thing to add for what it is. */
export function usualStandIn(node: Pick<DraftNode, 'type' | 'serviceKind'>): StandInAs | undefined {
  if (node.type === 'database') return 'replica';
  return canStandIn(node, 'standby') ? 'standby' : undefined;
}

function ancestorsOf(node: Pick<DraftNode, 'parentId'>, byId: ReadonlyMap<string, DraftNode>): DraftNode[] {
  const chain: DraftNode[] = [];
  const seen = new Set<string>();
  for (let at = node.parentId; at && !seen.has(at); at = byId.get(at)?.parentId) {
    seen.add(at);
    const parent = byId.get(at);
    if (!parent) break;
    chain.push(parent);
  }
  return chain;
}

/**
 * The Boundary in the domain `there` that answers to the one these shapes are in at home: where a store is in
 * its zone's data subnet, the other zone's data subnet. The only one of its kind, or the only one of its kind and
 * name; `undefined` where they are in none of their own, and where which one it is would be a guess.
 */
function answeringBoundary(doc: DraftDocument, sources: readonly DraftNode[], home: DraftNode, there: DraftNode, byId: ReadonlyMap<string, DraftNode>): { own: DraftNode; into: DraftNode } | undefined {
  const own = byId.get(sources[0]!.parentId ?? '');
  if (!own || own.id === home.id || sources.some((source) => source.parentId !== own.id)) return undefined;
  const alike = doc.nodes.filter(
    (node) => isFloor(node) && drawnFor(doc.nodes, node.id) === node.id && node.boundaryPreset === own.boundaryPreset && ancestorsOf(node, byId).some((parent) => parent.id === there.id),
  );
  const name = (node: DraftNode) => node.text?.trim().toLowerCase();
  const named = alike.filter((node) => name(node) === name(own));
  // A plain Boundary's kind says nothing, so only its name can.
  const said = own.boundaryPreset !== undefined && own.boundaryPreset !== 'boundary' && own.boundaryPreset !== 'group';
  const into = named.length === 1 ? named[0] : said && alike.length === 1 ? alike[0] : undefined;
  return into && { own, into };
}

/** A placement the drawing offers, as a person is shown it. */
export interface StandInChoice {
  key: string;
  /** "Zone B", "A new zone", "Beside it". */
  label: string;
  where: StandInPlacement;
}

/**
 * Where a stand-in of these shapes can go, read from the drawing: the first is the one to offer
 * first. Another failure domain of the sort its source sits in comes before the same one, since
 * that is what a stand-in is usually for; where the drawing has no failure domains it goes beside
 * its source, and a pair of them is offered, never made unasked.
 */
export function standInChoices(doc: DraftDocument, ids: readonly string[]): StandInChoice[] {
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const sources = ids.map((id) => byId.get(id)).filter((node): node is DraftNode => !!node && isArchitecture(node));
  if (sources.length === 0) return [];
  const home = failureDomainsOf(sources[0]!, byId)[0];
  // Several are composed as a block, which has one place to go: they have to start in one.
  const together = sources.every((node) => failureDomainsOf(node, byId)[0]?.id === home?.id);
  const choices: StandInChoice[] = [];
  if (home && together) {
    const noun = failureDomainLabel(home.failureDomain!).toLowerCase();
    const mates = new Set(sources.map((node) => node.standsWith).filter((set): set is string => !!set));
    const siblings = doc.nodes.filter((node) => node.type === 'group' && node.id !== home.id && node.failureDomain === home.failureDomain && node.parentId === home.parentId);
    // One that holds none of its set comes first: a stand-in beside another stand-in covers less.
    const holds = (domain: DraftNode) => doc.nodes.some((node) => node.standsWith && mates.has(node.standsWith) && ancestorsOf(node, byId).some((parent) => parent.id === domain.id));
    for (const domain of [...siblings.filter((domain) => !holds(domain)), ...siblings.filter(holds)]) {
      choices.push({ key: `domain:${domain.id}`, label: domain.text?.trim() || `Another ${noun}`, where: { kind: 'domain', id: domain.id } });
    }
    choices.push({ key: 'new-domain', label: `A new ${noun}`, where: { kind: 'new-domain' } });
    choices.push({ key: 'beside', label: `The same ${noun}`, where: { kind: 'beside' } });
    return choices;
  }
  choices.push({ key: 'beside', label: sources.length === 1 ? 'Beside it' : 'Beside them', where: { kind: 'beside' } });
  if (together) choices.push({ key: 'new-domain', label: 'Another zone', where: { kind: 'new-domain' } });
  return choices;
}

/** The shapes that reach any of these with work of their own: who a path could be drawn from. */
export function callersOf(doc: DraftDocument, ids: readonly string[]): { id: string; edge: DraftEdge }[] {
  const targets = new Set(ids);
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const sets = new Set(ids.map((id) => byId.get(id)?.standsWith).filter((set): set is string => !!set));
  const seen = new Set<string>();
  const callers: { id: string; edge: DraftEdge }[] = [];
  for (const edge of doc.edges) {
    if (!edge.directed || !targets.has(edge.target) || targets.has(edge.source) || seen.has(edge.source)) continue;
    // Not a copy, not a path already held in reserve, and not one of its own set copying to it.
    if (edge.semantic === 'replicates' || edge.semantic === 'syncs' || edge.semantic === 'cdc' || edge.kind === 'failover' || edge.kind === 'fallback') continue;
    const source = byId.get(edge.source);
    if (!source || !isArchitecture(source) || (source.standsWith && sets.has(source.standsWith))) continue;
    seen.add(edge.source);
    callers.push({ id: edge.source, edge });
  }
  return callers;
}

/** The next name in a run a Boundary's own name is part of: "Zone A" gives "Zone B", "Region 1" "Region 2". */
function nextName(like: string | undefined, taken: ReadonlySet<string>, fallback: string): string {
  const base = like?.trim() ?? '';
  // A letter that stands alone, as in "Zone A" or "AZ-B": the last letter of "Primary DC" or "AWS"
  // is part of a word, and the next of it would be "Primary DD".
  const lettered = /^(.*[\s_-])?([A-Z])$/.exec(base);
  if (lettered) {
    for (let code = lettered[2]!.charCodeAt(0) + 1; code <= 90; code += 1) {
      const name = `${lettered[1] ?? ''}${String.fromCharCode(code)}`;
      if (!taken.has(name.toLowerCase())) return name;
    }
  }
  const numbered = /^(.*?)(\d+)$/.exec(base);
  if (numbered) {
    for (let n = Number(numbered[2]) + 1; n < Number(numbered[2]) + 100; n += 1) {
      const name = `${numbered[1]}${n}`;
      if (!taken.has(name.toLowerCase())) return name;
    }
  }
  // A neutral name, never a place: nobody said which zone or region this is.
  for (let code = 65; code <= 90; code += 1) {
    const name = `${fallback} ${String.fromCharCode(code)}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
  return fallback;
}

/**
 * A failure domain beside `from`, the size `from` is and on its top edge: to the right of its row
 * at the gap the drawing already keeps between its domains, else below them all. `undefined` when
 * neither place is clear. Named as the next in the run `template` is part of ("Zone A" gives
 * "Zone B"), and drawn as `template` is.
 */
function domainBeside(doc: DraftDocument, from: Box & { parentId?: string }, siblings: readonly DraftNode[], template: DraftNode, word: string, taken: ReadonlySet<string>): DraftNode | undefined {
  const row = [from, ...siblings.filter((node) => Math.abs(node.y - from.y) < from.height / 2)];
  const right = Math.max(...row.map((node) => node.x + node.width));
  // The gap the drawing already keeps between its domains, where it keeps one.
  const sorted = [...row].sort((a, b) => a.x - b.x);
  const gaps = sorted.slice(1).map((node, index) => node.x - (sorted[index]!.x + sorted[index]!.width)).filter((gap) => gap > 0);
  const gap = gaps.length > 0 ? Math.min(...gaps) : DOMAIN_GAP;
  const frame: Box = { x: right + gap, y: from.y, width: from.width, height: from.height };
  const byId = new Map(doc.nodes.map((entry) => [entry.id, entry]));
  const around = new Set(ancestorsOf(from, byId).map((parent) => parent.id));
  const blocked = (box: Box) => shownNodes(doc.nodes).some((node) => node.id !== from.parentId && !around.has(node.id) && overlap(box, node, 8));
  const below: Box = { x: from.x, y: Math.max(...[from, ...siblings].map((node) => node.y + node.height)) + gap, width: from.width, height: from.height };
  const place = !blocked(frame) ? frame : !blocked(below) ? below : undefined;
  if (!place) return undefined;
  return {
    ...createNode({
      type: 'group',
      boundaryPreset: template.boundaryPreset ?? 'deployment',
      x: place.x,
      y: place.y,
      width: place.width,
      height: place.height,
      z: template.z,
      text: nextName(template.text, taken, failureDomainLabel(word)),
      ...(template.accent ? { accent: template.accent } : {}),
      ...(from.parentId ? { parentId: from.parentId } : {}),
    }),
    failureDomain: word,
  };
}

/**
 * Another failure domain beside one that is drawn: an empty zone or region to put things in, the
 * same size and on the same line, named as the next of its run. Nothing else moves; a Boundary
 * round them both grows to hold it. Refused where there is no clear place.
 */
export function planAnotherDomain(doc: DraftDocument, groupId: string): { document: DraftDocument; id: string } | StandInRefusal {
  const home = doc.nodes.find((node) => node.id === groupId);
  if (!home || home.type !== 'group' || !home.failureDomain) return { refused: 'not-a-domain', why: 'That is not a Boundary said to fail together.' };
  const siblings = doc.nodes.filter((node) => node !== home && node.type === 'group' && node.failureDomain === home.failureDomain && node.parentId === home.parentId);
  const taken = new Set(doc.nodes.filter((node) => node.type === 'group').map((node) => (node.text ?? '').trim().toLowerCase()));
  const made = domainBeside(doc, home, siblings, home, home.failureDomain, taken);
  if (!made) return { refused: 'no-room', why: 'There is no room beside it for another without moving something.' };
  const added = addNodes(doc, [made]);
  // Whatever is drawn round them both (a region round its zones) grows to hold it; never shrinks.
  return { document: fitGroups(added, made.id), id: made.id };
}

/** A shape as its stand-in starts: what it is and how it looks, and nothing that is one drawing's own. */
function copyOf(source: DraftNode, at: { x: number; y: number }, id: string | undefined): DraftNode {
  const node = createNode({
    ...(id ? { id } : {}),
    type: source.type,
    x: at.x,
    y: at.y,
    width: source.width,
    height: source.height,
    z: source.z,
    ...(source.text !== undefined ? { text: source.text } : {}),
    ...(source.accent ? { accent: source.accent } : {}),
    ...(source.serviceKind ? { serviceKind: source.serviceKind } : {}),
    ...(source.databaseKind ? { databaseKind: source.databaseKind } : {}),
    ...(source.queueKind ? { queueKind: source.queueKind } : {}),
    ...(source.technology ? { technology: source.technology } : {}),
    ...(source.kindOrigin ? { kindOrigin: source.kindOrigin } : {}),
  });
  return {
    ...node,
    ...(source.textOrigin ? { textOrigin: source.textOrigin } : {}),
    ...(source.durability ? { durability: source.durability } : {}),
    // A stand-in for something only proposed is proposed with it.
    ...(source.proposed ? { proposed: true as const } : {}),
  };
}

/**
 * Composes stand-ins for `request.of` in `doc`: one document with everything added, or the reason
 * it was refused. Nothing is changed but what the request names: the shapes asked of take a role
 * or a place only where the action says so and nobody had said otherwise.
 */
export function planStandIn(doc: DraftDocument, request: StandInRequest): StandInPlan | StandInRefusal {
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const sources = request.of
    .filter((id, index, all) => all.indexOf(id) === index)
    .map((id) => byId.get(id))
    .filter((node): node is DraftNode => !!node && isArchitecture(node) && canStandIn(node, request.as));
  if (sources.length === 0) return { refused: 'nothing-to-compose', why: 'Nothing named can have one added: a replica is of a data store or a queue, a standby or a peer of a service, a data store or a queue.' };
  if (doc.nodes.length + sources.length + 2 > LIMITS.maxNodes || doc.edges.length + sources.length * 4 > LIMITS.maxEdges) {
    return { refused: 'full', why: 'This diagram holds as many shapes or connectors as it can.' };
  }
  const block = boundsOf(sources);
  const home = failureDomainsOf(sources[0]!, byId)[0];
  const boundaries: string[] = [];
  let next = doc;
  let delta: { dx: number; dy: number } | undefined;
  /** Placed at the same offset in another failure domain as its source has in its own. */
  let mirrored = false;
  let parentOf: (source: DraftNode) => string | undefined = (source) => source.parentId;

  /** Everything already drawn that a new shape must keep clear of. */
  const solid = shownNodes(doc.nodes).filter((node) => !isFloor(node));
  /** Whether the block, moved by `by`, lands clear of every shape and inside or outside each Boundary whole. */
  const fits = (by: { dx: number; dy: number }, into: DraftNode | undefined, document: DraftDocument = doc): boolean => {
    const boxes = sources.map((source) => ({ x: source.x + by.dx, y: source.y + by.dy, width: source.width, height: source.height }));
    if (boxes.some((box) => solid.some((node) => overlap(box, node, CLEAR)))) return false;
    const mine = new Set<string>(into ? [into.id, ...ancestorsOf(into, new Map(document.nodes.map((node) => [node.id, node]))).map((node) => node.id)] : []);
    // A Boundary it is not going into must not be entered, or straddled: that would say it is a member.
    for (const group of shownNodes(document.nodes)) {
      if (!isFloor(group) || mine.has(group.id)) continue;
      if (boxes.some((box) => overlap(box, group))) return false;
    }
    if (!into) return true;
    // Growing the Boundary to hold it must not swallow something that is not in it.
    const pad = BOUNDARY_PAD;
    const header = boundaryHeaderRoom(into);
    const held = boundsOf(boxes);
    const grown: Box = boundsOf([into, { x: held.x - pad, y: held.y - header, width: held.width + pad * 2, height: held.height + header + pad }]);
    if (grown.width === into.width && grown.height === into.height) return true;
    if (isHeld(into)) return false;
    const members = new Set<string>();
    for (const node of document.nodes) if (ancestorsOf(node, new Map(document.nodes.map((entry) => [entry.id, entry]))).some((parent) => parent.id === into.id)) members.add(node.id);
    return !shownNodes(document.nodes).some((node) => node.id !== into.id && !members.has(node.id) && !mine.has(node.id) && overlap(grown, node) && !overlap(into, node));
  };

  if (request.where.kind === 'at') {
    delta = { dx: Math.round(request.where.x - (block.x + block.width / 2)), dy: Math.round(request.where.y - (block.y + block.height / 2)) };
    const boxes = sources.map((source) => ({ x: source.x + delta!.dx, y: source.y + delta!.dy, width: source.width, height: source.height }));
    // Inside the smallest Boundary that holds all of it, as a shape put down by hand is.
    const holder = doc.nodes
      .filter((node) => isFloor(node) && drawnFor(doc.nodes, node.id) === node.id && boxes.every((box) => within(box, node)))
      .sort((a, b) => a.width * a.height - b.width * b.height)[0];
    parentOf = () => holder?.id;
  } else if (request.where.kind === 'domain') {
    const target = byId.get(request.where.id);
    if (!target || target.type !== 'group') return { refused: 'not-a-domain', why: 'The place named is not a Boundary of this view.' };
    if (isFolded(target) || drawnFor(doc.nodes, target.id) !== target.id) return { refused: 'no-room', why: 'That Boundary is collapsed. Expand it to put one in it.' };
    const step = block.height + 28;
    const corner = (of: DraftNode) => ({ dx: of.x + BOUNDARY_PAD - block.x, dy: of.y + boundaryHeaderRoom(of) - block.y });
    const answering = home && answeringBoundary(doc, sources, home, target, byId);
    let into = target;
    for (const place of [...(answering ? [answering] : []), { own: home, into: target }]) {
      // The same place in the other domain as it has in its own: the two read as a pair. An answering Boundary
      // with less in it than its own is not stretched to show the same gaps.
      const same = place.own && { dx: place.into.x - place.own.x, dy: place.into.y - place.own.y };
      const alike = same && (place.into === target || within({ ...block, x: block.x + same.dx, y: block.y + same.dy }, place.into)) ? same : undefined;
      const from = place.into === target ? (alike ?? corner(target)) : corner(place.into);
      const tries = [...(alike ? [alike] : []), ...[0, 1, 2, 3, 4].map((n) => ({ dx: from.dx, dy: from.dy + n * step }))];
      delta = tries.find((by) => fits(by, place.into));
      mirrored = alike !== undefined && delta === alike;
      into = place.into;
      if (delta) break;
    }
    if (!delta) return isHeld(target) ? { refused: 'locked', why: 'That Boundary is locked in place and has no room for it.' } : { refused: 'no-room', why: 'There is no clear place for it there without moving something.' };
    parentOf = () => into.id;
  } else if (request.where.kind === 'new-domain') {
    const word = home?.failureDomain ?? 'zone';
    const taken = new Set(doc.nodes.filter((node) => node.type === 'group').map((node) => (node.text ?? '').trim().toLowerCase()));
    let from: Box & { parentId?: string; z: number };
    if (home) from = home;
    else {
      // No failure domain yet: one is made round what was asked of, and another beside it. Only
      // because this placement was chosen: a Boundary is never drawn round something unasked.
      const pad = BOUNDARY_PAD;
      const header = boundaryHeaderRoom({ boundaryPreset: 'deployment' });
      const around: Box = { x: block.x - pad, y: block.y - header, width: block.width + pad * 2, height: block.height + header + pad };
      if (solid.some((node) => !sources.includes(node) && overlap(around, node))) return { refused: 'no-room', why: 'There is no room to draw a zone round it without taking in something else.' };
      const parentId = sources.every((source) => source.parentId === sources[0]!.parentId) ? sources[0]!.parentId : undefined;
      const first = nextName(undefined, taken, failureDomainLabel(word));
      taken.add(first.toLowerCase());
      const made: DraftNode = {
        ...createNode({ type: 'group', boundaryPreset: 'deployment', x: around.x, y: around.y, width: around.width, height: around.height, z: Math.min(...sources.map((source) => source.z)) - 1, text: first, ...(parentId ? { parentId } : {}) }),
        failureDomain: word,
      };
      next = addNodes(next, [made]);
      for (const source of sources) next = updateNode(next, source.id, { parentId: made.id });
      boundaries.push(made.id);
      from = made;
      next = fitGroups(next, made.id);
    }
    const siblings = home ? doc.nodes.filter((node) => node.type === 'group' && node.failureDomain === home.failureDomain && node.parentId === home.parentId) : [];
    const template = home ?? next.nodes.find((node) => node.id === boundaries[0])!;
    const made = domainBeside(next, from, siblings, template, word, taken);
    if (!made) return { refused: 'no-room', why: 'There is no room beside it for another without moving something.' };
    const place = made;
    next = addNodes(next, [made]);
    boundaries.push(made.id);
    // A region round its zones grows to hold the new one: the copy sits within its own zone, so
    // nothing below would grow what is drawn round that.
    next = fitGroups(next, made.id);
    delta = { dx: place.x - from.x, dy: place.y - from.y };
    mirrored = true;
    parentOf = () => made.id;
  } else {
    // Beside it, in its own Boundary: to the right first, then below, then the other two sides.
    const into = sources.every((source) => source.parentId === sources[0]!.parentId) && sources[0]!.parentId ? byId.get(sources[0]!.parentId) : undefined;
    const tries = [
      { dx: block.width + GAP, dy: 0 },
      { dx: 0, dy: block.height + GAP },
      { dx: -(block.width + GAP), dy: 0 },
      { dx: 0, dy: -(block.height + GAP) },
      { dx: block.width + GAP, dy: block.height + GAP },
    ];
    delta = tries.find((by) => fits(by, into));
    if (!delta) return into && isHeld(into) ? { refused: 'locked', why: 'Its Boundary is locked in place and has no room for another.' } : { refused: 'no-room', why: 'There is no clear place beside it without moving something.' };
  }

  // What is made, and what is said of it.
  const made: DraftNode[] = [];
  const edges: DraftEdge[] = [];
  const stateful = (node: DraftNode) => keepsState(node);
  for (const [index, source] of sources.entries()) {
    const copy = copyOf(source, { x: source.x + delta.dx, y: source.y + delta.dy }, request.ids?.nodes?.[index]);
    const parentId = parentOf(source);
    const node: DraftNode = { ...copy, ...(parentId ? { parentId } : {}) };
    if (!parentId) delete node.parentId;
    node.standsAs = request.as === 'peer' ? (source.standsAs ?? 'active') : request.as;
    made.push(node);
  }
  if (made.some((node) => next.nodes.some((existing) => existing.id === node.id))) return { refused: 'nothing-to-compose', why: 'An id asked for is already taken in this view.' };
  next = addNodes(next, made);
  for (const [index, source] of sources.entries()) {
    const node = made[index]!;
    const takesOver = request.as === 'standby' || (request.as === 'replica' && request.canTakeOver === true);
    if (request.as === 'peer' || takesOver) {
      next = standTogether(next, [source.id, node.id]);
      const now = next.nodes.find((entry) => entry.id === source.id)!;
      // What a person already said of the source stands: only what nobody said is said here.
      if (now.succession === undefined) next = updateNode(next, source.id, { succession: 'holds' });
      if (!now.standsAs) next = updateNode(next, source.id, { standsAs: request.as === 'peer' ? 'active' : stateful(source) ? 'primary' : 'active' });
      if (request.as === 'peer') next = updateNode(next, node.id, { succession: 'holds' });
      else {
        // In line behind whoever already is, where the set keeps an order; unplaced where it keeps none.
        const others = next.nodes.filter((entry) => entry.standsWith === now.standsWith && entry.id !== node.id && entry.succession === 'candidate');
        const placed = others.map((entry) => entry.successionOrder).filter((order): order is number => order !== undefined);
        next = updateNode(next, node.id, { succession: 'candidate', ...(placed.length > 0 && placed.length === others.length ? { successionOrder: Math.min(LIMITS.maxSuccessionOrder, Math.max(...placed) + 1) } : {}) });
      }
    }
    const replication = request.replication ?? (request.as === 'replica' || (request.as === 'standby' && stateful(source)) ? 'unsaid' : 'none');
    if (replication !== 'none' && stateful(source)) {
      edges.push({
        // Said outright: a copy between two queues is not something a pairing is read as by itself.
        ...createEdge({ source: source.id, target: node.id, semantic: 'replicates', semanticsOrigin: 'explicit' }),
        ...(replication !== 'unsaid' ? { replicationMode: replication } : {}),
      });
    }
  }
  // A way from each caller named: held in reserve for a copy or a standby, the route it already uses for a peer.
  if (request.pathsFrom?.length) {
    const wanted = new Set(request.pathsFrom);
    for (const [index, source] of sources.entries()) {
      for (const caller of callersOf(doc, [source.id])) {
        if (!wanted.has(caller.id)) continue;
        const { semantic, async, kind } = caller.edge;
        edges.push(
          request.as === 'peer'
            ? { ...createEdge({ source: caller.id, target: made[index]!.id, ...(semantic ? { semantic } : {}), semanticsOrigin: 'explicit', ...(kind ? { kind } : {}), ...(async ? { async: true } : {}) }) }
            : createEdge({ source: caller.id, target: made[index]!.id, ...(semantic ? { semantic } : {}), semanticsOrigin: 'explicit', kind: 'failover' }),
        );
      }
    }
  }
  next = addEdges(next, edges);
  // A shape set in another domain at the place it has in its own keeps the air its own keeps, so
  // the two frames stay the one size and read as a pair; the Boundary grows only if it must.
  for (const node of made) {
    const parent = node.parentId ? next.nodes.find((entry) => entry.id === node.parentId) : undefined;
    if (!mirrored || !parent || !within(node, parent)) next = fitGroups(next, node.id);
  }
  // A Boundary that had to grow and could not (it is locked) would leave its new member outside it.
  const after = new Map(next.nodes.map((node) => [node.id, node]));
  for (const node of made) {
    const parent = node.parentId ? after.get(node.parentId) : undefined;
    if (parent && !within(after.get(node.id)!, parent)) return { refused: 'locked', why: 'A Boundary it would sit in is locked in place and cannot grow to hold it.' };
  }
  return { document: next, nodes: made.map((node) => node.id), edges: edges.map((edge) => edge.id), boundaries };
}

/** Whether a plan was refused. */
export function refused(plan: StandInPlan | StandInRefusal): plan is StandInRefusal {
  return 'refused' in plan;
}

/** A new set id, for a caller that needs one before any shape carries it. */
export function newSetId(): string {
  return createId('r');
}
