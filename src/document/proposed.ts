/**
 * What exists, and what someone proposes.
 *
 * `proposed` is a fact about one drawing (`DraftNode.proposed`, `DraftEdge.proposed`): this shape or
 * connector shows a change someone sketched in the diagram it would change. What the file says
 * exists follows from those marks and nothing else:
 *
 * - **A part exists when any drawing of it does.** Shapes that share `same` are drawings of one
 *   thing; one drawn as existing in any view makes the thing exist, and a proposed drawing of it is
 *   then only a drawing. A part is proposed only when every drawing of it is.
 * - **A connector is proposed when it is marked, or when either end is a proposed part.** Nothing
 *   that exists can have a relation to something that does not.
 * - **A Junction that is left with no way in, or no way on, goes too**, with its other legs: it
 *   joined what is proposed, and on its own it says nothing (`withoutStrandedJunctions`).
 *
 * `proposedIn` is also what the canvas, every export and a step shown as it is draw as proposed, so
 * what is drawn double is what the checks leave out.
 *
 * `existingOf` is the one projection: the file as it is, with what is proposed left out. Every
 * analysis that describes the architecture (the model, checks, impact, the outage walk, the CLI and
 * agents) reads it by default, and reads the file itself only when the proposed design is asked
 * for. A file with nothing proposed is returned as it is, so that costs nothing.
 *
 * Pure, and free of React, the store and the DOM. It walks rooms itself: `document/` reads no
 * other layer.
 */
import { isArchitecture } from './architectureShapes';
import type { DraftDocument, DraftEdge, DraftFlow, DraftNode } from './types';

/** What a file leaves out of what exists: shape and connector ids, every room. Ids are unique across the file. */
export interface ProposedSet {
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
  /** Shapes drawn as proposed whose part exists because another drawing of it does. */
  existsElsewhere: ReadonlySet<string>;
}

const NOTHING: ProposedSet = { nodes: new Set(), edges: new Set(), existsElsewhere: new Set() };

interface Room {
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
}

/** Every room of `file`, outermost first, each shape's inside after the room it is drawn in. */
function* rooms(file: Room): Generator<Room> {
  const pending: Room[] = [file];
  // Each inside is visited once: validation keeps a file's rooms a tree.
  for (let at = 0; at < pending.length; at += 1) {
    const room = pending[at]!;
    yield room;
    for (const node of room.nodes) if (node.inside && node.inside.nodes.length > 0) pending.push(node.inside);
  }
}

const setCache = new WeakMap<DraftDocument, ProposedSet>();

/**
 * Which shapes and connectors `file` leaves out of what exists, and which proposed drawings stand
 * for a part that exists anyway. The same file object answers from memory; a file with nothing
 * proposed is one pass that allocates nothing.
 */
export function proposedIn(file: DraftDocument): ProposedSet {
  const known = setCache.get(file);
  if (known) return known;
  let any = false;
  for (const room of rooms(file)) {
    for (const node of room.nodes) if (node.proposed) any = true;
    for (const edge of room.edges) if (edge.proposed) any = true;
    if (any) break;
  }
  if (!any) {
    setCache.set(file, NOTHING);
    return NOTHING;
  }

  // The things some drawing shows as existing. Only `same` joins drawings; a shape without one is
  // its own thing, and proposed or not on its own. A drawing inside a proposed shape goes with that shape's inside, unless the shape is itself a
  // drawing of a part that exists: so an inside is read only once its owner is known to be kept,
  // which can take another drawing read later. Each inside is read at most once.
  const standing = new Set<string>();
  const waiting: DraftNode[] = [];
  const visit = (from: Room) => {
    const queue: Room[] = [from];
    for (let at = 0; at < queue.length; at += 1) {
      for (const node of queue[at]!.nodes) {
        if (!node.proposed && node.same) standing.add(node.same);
        if (!node.inside || node.inside.nodes.length === 0) continue;
        if (node.proposed) waiting.push(node);
        else queue.push(node.inside);
      }
    }
  };
  visit(file);
  // Each pass reads at least one inside, or stops: at most as many passes as proposed owners.
  for (;;) {
    const ready = waiting.filter((owner) => owner.same !== undefined && standing.has(owner.same));
    if (ready.length === 0) break;
    for (const owner of ready) waiting.splice(waiting.indexOf(owner), 1);
    for (const owner of ready) visit(owner.inside!);
  }

  const nodes = new Set<string>();
  const existsElsewhere = new Set<string>();
  for (const room of rooms(file)) {
    for (const node of room.nodes) {
      if (!node.proposed) continue;
      if (node.same && standing.has(node.same)) existsElsewhere.add(node.id);
      else nodes.add(node.id);
    }
  }
  const edges = new Set<string>();
  for (const room of rooms(file)) {
    for (const edge of room.edges) if (edge.proposed || nodes.has(edge.source) || nodes.has(edge.target)) edges.add(edge.id);
  }
  withoutStrandedJunctions(file, nodes, edges);
  const set: ProposedSet = { nodes, edges, existsElsewhere };
  setCache.set(file, set);
  return set;
}

/**
 * A Junction (`ellipse`, restated here: `document/` reads no other layer) says nothing on its own:
 * it joins what comes in to what goes on. One whose every way in, or every way on, is proposed is
 * left out with them, and so are its other legs, or what exists would hold a Junction that leads
 * nowhere only because a proposed part was taken out. Linked Junctions (`link`) are one Junction:
 * the group goes when the group has nothing left on one side. Repeated along a chain of Junctions
 * until none is left with a side gone, each group at most once. A side that had no leg in the whole
 * drawing is not one the projection took away, so a Junction that dangled anyway stays to be found.
 */
function withoutStrandedJunctions(file: DraftDocument, nodes: Set<string>, edges: Set<string>): void {
  const groupOf = new Map<string, string>();
  const members = new Map<string, string[]>();
  for (const room of rooms(file)) {
    for (const node of room.nodes) {
      if (node.type !== 'ellipse' || nodes.has(node.id)) continue;
      const group = node.link ? `link:${node.link}` : `node:${node.id}`;
      groupOf.set(node.id, group);
      const list = members.get(group);
      if (list) list.push(node.id);
      else members.set(group, [node.id]);
    }
  }
  if (groupOf.size === 0) return;
  interface Sides { in: number; out: number; inLeft: number; outLeft: number; legs: DraftEdge[] }
  const sides = new Map<string, Sides>();
  const sidesOf = (group: string) => {
    let known = sides.get(group);
    if (!known) sides.set(group, (known = { in: 0, out: 0, inLeft: 0, outLeft: 0, legs: [] }));
    return known;
  };
  for (const room of rooms(file)) {
    for (const edge of room.edges) {
      const left = !edges.has(edge.id);
      const into = groupOf.get(edge.target);
      const from = groupOf.get(edge.source);
      if (into) {
        const at = sidesOf(into);
        at.in += 1;
        if (left) at.inLeft += 1;
        at.legs.push(edge);
      }
      if (from) {
        const at = sidesOf(from);
        at.out += 1;
        if (left) at.outLeft += 1;
        if (from !== into) at.legs.push(edge);
      }
    }
  }
  const stranded = (at: Sides) => (at.in > 0 && at.inLeft === 0) || (at.out > 0 && at.outLeft === 0);
  const pending = [...sides].filter(([, at]) => stranded(at)).map(([group]) => group);
  const gone = new Set<string>();
  while (pending.length > 0) {
    const group = pending.pop()!;
    if (gone.has(group)) continue;
    gone.add(group);
    for (const id of members.get(group) ?? []) nodes.add(id);
    for (const leg of sides.get(group)?.legs ?? []) {
      if (edges.has(leg.id)) continue;
      edges.add(leg.id);
      // The leg's other end loses a way in or on: a Junction there may now have a side gone too.
      for (const [end, side] of [[leg.target, 'inLeft'], [leg.source, 'outLeft']] as const) {
        const other = groupOf.get(end);
        if (!other || other === group || gone.has(other)) continue;
        const at = sides.get(other)!;
        at[side] -= 1;
        if (stranded(at)) pending.push(other);
      }
    }
  }
}

/** Whether `file` proposes anything at all: any shape or connector left out of what exists. */
export function hasProposed(file: DraftDocument): boolean {
  const set = proposedIn(file);
  return set.nodes.size > 0 || set.edges.size > 0 || set.existsElsewhere.size > 0;
}

const fileCache = new WeakMap<DraftDocument, DraftDocument>();

/**
 * `file` as it exists: every proposed part and connector left out, in every room, with a proposed
 * part's inside going with it; a proposed drawing of a part that exists is kept as a drawing of it,
 * without the mark. A flow's steps keep only the connectors and shapes that are left. The same
 * object when nothing is proposed, and every shape, connector and flow nothing changed is the same
 * object it was, so a reading memoized on them keeps its answer.
 */
export function existingOf(file: DraftDocument): DraftDocument {
  const known = fileCache.get(file);
  if (known) return known;
  const set = proposedIn(file);
  if (set === NOTHING || (set.nodes.size === 0 && set.edges.size === 0 && set.existsElsewhere.size === 0)) {
    fileCache.set(file, file);
    return file;
  }
  const room = existingRoom(file, set);
  const out: DraftDocument = room.nodes === file.nodes && room.edges === file.edges && room.flows === file.flows ? file : { ...file, nodes: room.nodes, edges: room.edges, flows: room.flows };
  fileCache.set(file, out);
  return out;
}

interface RoomOf {
  nodes: DraftNode[];
  edges: DraftEdge[];
  flows: DraftFlow[];
}

function existingRoom(room: RoomOf, set: ProposedSet): RoomOf {
  let nodes: DraftNode[] | undefined;
  room.nodes.forEach((node, index) => {
    let next: DraftNode | null = node;
    if (set.nodes.has(node.id)) next = null;
    else {
      if (set.existsElsewhere.has(node.id)) {
        const { proposed: _mark, ...rest } = node;
        next = rest;
      }
      if (next.inside && next.inside.nodes.length > 0) {
        const inner = existingRoom(next.inside, set);
        if (inner.nodes !== next.inside.nodes || inner.edges !== next.inside.edges || inner.flows !== next.inside.flows) {
          next = { ...next, inside: { ...next.inside, ...inner } };
        }
      }
    }
    if (next === node && !nodes) return;
    nodes ??= room.nodes.slice(0, index);
    if (next) nodes.push(next);
  });
  const edges = room.edges.some((edge) => set.edges.has(edge.id)) ? room.edges.filter((edge) => !set.edges.has(edge.id)) : room.edges;
  const flows = edges === room.edges && !nodes ? room.flows : existingFlows(room.flows, set);
  return { nodes: nodes ?? room.nodes, edges, flows };
}

/** Flows whose steps name only what is left: a step whose connector is proposed goes, extras are filtered. */
function existingFlows(flows: DraftFlow[], set: ProposedSet): DraftFlow[] {
  let out: DraftFlow[] | undefined;
  flows.forEach((flow, index) => {
    const touched = flow.steps.some((step) => (step.edgeId && set.edges.has(step.edgeId)) || step.extraEdgeIds?.some((id) => set.edges.has(id)) || step.extraNodeIds?.some((id) => set.nodes.has(id)) || step.down?.some((id) => set.nodes.has(id)));
    if (!touched) {
      out?.push(flow);
      return;
    }
    out ??= flows.slice(0, index);
    const steps = flow.steps
      .filter((step) => !(step.edgeId && set.edges.has(step.edgeId)))
      .map((step) => {
        const extraEdgeIds = step.extraEdgeIds?.filter((id) => !set.edges.has(id));
        const extraNodeIds = step.extraNodeIds?.filter((id) => !set.nodes.has(id));
        // What does not exist yet cannot be down.
        const down = step.down?.filter((id) => !set.nodes.has(id));
        if (extraEdgeIds?.length === step.extraEdgeIds?.length && extraNodeIds?.length === step.extraNodeIds?.length && down?.length === step.down?.length) return step;
        const { extraEdgeIds: _e, extraNodeIds: _n, down: _d, ...rest } = step;
        return { ...rest, ...(extraEdgeIds?.length ? { extraEdgeIds } : {}), ...(extraNodeIds?.length ? { extraNodeIds } : {}), ...(down?.length ? { down } : {}) };
      });
    out.push({ ...flow, steps });
  });
  return out ?? flows;
}

/** The file to read for an analysis: as it exists, or with what is proposed when that is asked for. */
export function readingFile(file: DraftDocument, withProposed: boolean): DraftDocument {
  return withProposed ? file : existingOf(file);
}

/**
 * `doc` (one room) with the given shapes and connectors marked proposed, or marked as existing
 * again. Only architecture shapes carry the mark; anything else named is left as it is. The same
 * document when nothing changes.
 */
export function withProposed(doc: DraftDocument, ids: { nodes?: Iterable<string>; edges?: Iterable<string> }, proposed: boolean): DraftDocument {
  const nodeIds = new Set(ids.nodes ?? []);
  const edgeIds = new Set(ids.edges ?? []);
  let nodesChanged = false;
  const nodes = nodeIds.size === 0 ? doc.nodes : doc.nodes.map((node) => {
    if (!nodeIds.has(node.id) || !isArchitecture(node) || Boolean(node.proposed) === proposed) return node;
    nodesChanged = true;
    if (proposed) return { ...node, proposed: true as const };
    const { proposed: _mark, ...rest } = node;
    return rest;
  });
  let edgesChanged = false;
  const edges = edgeIds.size === 0 ? doc.edges : doc.edges.map((edge) => {
    if (!edgeIds.has(edge.id) || Boolean(edge.proposed) === proposed) return edge;
    edgesChanged = true;
    if (proposed) return { ...edge, proposed: true as const };
    const { proposed: _mark, ...rest } = edge;
    return rest;
  });
  if (!nodesChanged && !edgesChanged) return doc;
  return { ...doc, ...(nodesChanged ? { nodes } : {}), ...(edgesChanged ? { edges } : {}) };
}

/** Whether any of the named shapes and connectors could take the mark, and whether all of them already carry it. */
export function proposedStanding(doc: Pick<DraftDocument, 'nodes' | 'edges'>, ids: { nodes?: readonly string[]; edges?: readonly string[] }): { markable: number; proposed: number } {
  let markable = 0;
  let proposed = 0;
  if (ids.nodes?.length) {
    const wanted = new Set(ids.nodes);
    for (const node of doc.nodes) {
      if (!wanted.has(node.id) || !isArchitecture(node)) continue;
      markable += 1;
      if (node.proposed) proposed += 1;
    }
  }
  if (ids.edges?.length) {
    const wanted = new Set(ids.edges);
    for (const edge of doc.edges) {
      if (!wanted.has(edge.id)) continue;
      markable += 1;
      if (edge.proposed) proposed += 1;
    }
  }
  return { markable, proposed };
}
