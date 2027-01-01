import { BOUNDARY_HEADER_BAND } from '../document/boundaryHeader';
import { categoryOf } from '../document/connectorSemantics';
import { drawnFor, drawnLookup, isFloor, shownNodes } from '../document/folding';
import type { Bounds } from '../document/geometry';
import { incidenceOf } from '../document/incidence';
import { LIMITS } from '../document/limits';
import { COMPANION_GAP, DROP_CLEARANCE, containsRect, rectsOverlap, type CompanionDirection } from '../document/operations';
import type { DraftDocument, DraftEdge, DraftNode, EdgeSemantic } from '../document/types';
import { connectorClearance } from '../edges/clearance';
import { classifyConnector } from '../traffic/classify';

/**
 * How a continuation reads the composition already drawn around the shape it hangs off: which way
 * the work there flows (#181) and whether the shape's earlier branches stand in a row or a column it
 * can extend (#182). Both are readings of what the person drew, never a layout of it — nothing here
 * moves a shape, and whenever the drawing does not say clearly, the answer is "nothing to go on" and
 * placement stays exactly what it always was.
 *
 * Which connectors count, and which way work travels along each, is the outage walk's reading
 * (`traffic/classify.ts`), not a second one: a Worker drawn pulling from its Queue (`consumes`,
 * arrow at the Queue) is still work flowing from the Queue to the Worker.
 */

/** A connector a continuation is about to draw, seen from the shape it hangs off. */
export interface ProposedLink {
  /** The shape already on the canvas the new one connects to. */
  host: DraftNode;
  /** The new shape: its kind and size, nothing positioned yet. */
  node: Pick<DraftNode, 'type' | 'width' | 'height'> & Partial<DraftNode>;
  /** The relation the fragment names, if it names one; otherwise the matrix default for the pair. */
  semantic?: EdgeSemantic;
}

type WorkClass = ReturnType<typeof classifyConnector>['class'];

/** Work moving along the main path of the system: a request, a message sent, a message handed on. */
const FLOW: ReadonlySet<WorkClass> = new Set<WorkClass>(['request', 'publish', 'deliver']);
/** Supporting relationships that still have a direction worth following: reading or writing data,
 *  background copies, failure paths. Each is only ever compared with its own kind. */
const SUPPORTING: ReadonlySet<WorkClass> = new Set<WorkClass>(['data', 'background', 'failure']);

/** Where the new shape sits along a proposed connector's work: downstream of its host, or feeding it. */
interface ProposedWork {
  class: WorkClass;
  /** True when work leaves the host towards the new shape. */
  outward: boolean;
}

const NEW_ID = '\u0000proposed';

function proposedWork(link: ProposedLink): ProposedWork | undefined {
  const node = { ...link.node, id: NEW_ID, x: 0, y: 0 } as DraftNode;
  const read = classifyConnector({ directed: true, semantic: link.semantic }, link.host, node);
  if (!FLOW.has(read.class) && !SUPPORTING.has(read.class)) return undefined;
  return { class: read.class, outward: read.from === link.host.id };
}

/** Whether connectors of class `seen` speak to a proposed connector of class `wanted`. */
function comparable(wanted: WorkClass, seen: WorkClass): boolean {
  return FLOW.has(wanted) ? FLOW.has(seen) : seen === wanted;
}

interface Reading {
  neighbor: DraftNode;
  /** The shape drawn for it: its own, or the card of the collapsed boundary it is in. */
  drawn: DraftNode;
  /** Work arrives at the host from this neighbor. */
  arrives: boolean;
  /** Work leaves the host for this neighbor. */
  leaves: boolean;
}

/**
 * The host's neighbors joined to it by connectors comparable to the proposed one, each with which
 * way work runs between them. A neighbor counted twice (two connectors to it) is one reading; one
 * with work running both ways says nothing about direction and is kept only so siblings can ignore it.
 */
function readingsAt(doc: Pick<DraftDocument, 'nodes' | 'edges'>, host: DraftNode, wanted: WorkClass): Reading[] {
  const { byId, incident } = incidenceOf(doc);
  const shapes = drawnLookup(doc.nodes);
  const readings = new Map<string, Reading>();
  for (const edge of incident(host.id)) {
    if (edge.source === edge.target) continue;
    const neighborId = edge.source === host.id ? edge.target : edge.source;
    const neighbor = byId.get(neighborId);
    if (!neighbor || neighbor.type === 'group') continue;
    const read = classifyOf(edge, byId);
    if (!read || !comparable(wanted, read.class)) continue;
    const reading = readings.get(neighborId) ?? { neighbor, drawn: shapes.get(neighborId) ?? neighbor, arrives: false, leaves: false };
    if (read.to === host.id) reading.arrives = true;
    else reading.leaves = true;
    readings.set(neighborId, reading);
  }
  return [...readings.values()];
}

function classifyOf(edge: DraftEdge, byId: ReadonlyMap<string, DraftNode>): ReturnType<typeof classifyConnector> | undefined {
  const source = byId.get(edge.source);
  const target = byId.get(edge.target);
  return source && target ? classifyConnector(edge, source, target) : undefined;
}

/**
 * The compass direction from one box to another, read from their centres — never from where a
 * connector happens to attach or how its route bends, so a pin, a detour or a lane offset cannot
 * decide which way the diagram reads. Only a clear one counts: the boxes must not overlap along
 * that axis, and it must dominate the other axis by half again. A diagonal says nothing.
 */
export function compassBetween(from: Bounds, to: Bounds): CompanionDirection | undefined {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  const apartX = to.x >= from.x + from.width || to.x + to.width <= from.x;
  const apartY = to.y >= from.y + from.height || to.y + to.height <= from.y;
  if (apartX && Math.abs(dx) >= 1.5 * Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  if (apartY && Math.abs(dy) >= 1.5 * Math.abs(dx)) return dy > 0 ? 'below' : 'above';
  return undefined;
}

const OPPOSITE: Record<CompanionDirection, CompanionDirection> = { right: 'left', left: 'right', below: 'above', above: 'below' };

/**
 * Which way a proposed connector's new shape should go to read as the next step of the flow
 * already drawn at its host — or `undefined` when the drawing doesn't say, and the caller keeps its
 * ordinary placement.
 *
 * Precedence, smallest set that works:
 * 1. Only connectors comparable to the proposed one are read: a request or message being passed on
 *    reads the host's other flow connectors; a supporting one (a Data Store's reads and writes)
 *    reads only its own kind. A Service whose flow runs right and whose stores hang below gets a
 *    Queue to the right and a Data Store below.
 * 2. Each neighbor gives one vote, taken from box centres: work arriving from the left votes
 *    "continue right"; work leaving to the right votes the same. A neighbor with work both ways, a
 *    self-loop or a connector with no direction gives none.
 * 3. Every vote must agree. One dissent, or no votes, and there is nothing to go on.
 *
 * A new shape that feeds its host (work runs towards the host) goes the opposite way.
 */
export function flowDirectionAt(doc: Pick<DraftDocument, 'nodes' | 'edges'>, link: ProposedLink): CompanionDirection | undefined {
  const work = proposedWork(link);
  if (!work) return undefined;
  let agreed: CompanionDirection | undefined;
  for (const { drawn, arrives, leaves } of readingsAt(doc, link.host, work.class)) {
    if (arrives === leaves) continue;
    const vote = arrives ? compassBetween(drawn, link.host) : compassBetween(link.host, drawn);
    if (!vote) continue;
    if (agreed !== undefined && agreed !== vote) return undefined;
    agreed = vote;
  }
  if (agreed === undefined) return undefined;
  return work.outward ? agreed : OPPOSITE[agreed];
}

/** Tolerance, in canvas units, for siblings to count as lined up. */
const ALIGNED = 2;
/** How far intervals may differ between three or more siblings and still count as one rhythm. */
const STEADY = 4;
/** The widest gap two siblings alone may set: past it, the gap is more likely a choice about that
 *  one pair than a spacing the next branch should copy. */
const WIDEST_PAIR_GAP = COMPANION_GAP * 4;

type Axis = 'column' | 'row';

interface Rhythm {
  axis: Axis;
  /** Places the new box across the axis: its x in a column, its y in a row. */
  across: (size: { width: number; height: number }) => number;
  /** Siblings in order along the axis. */
  siblings: DraftNode[];
  /** Centre pitch when every sibling has one size along the axis; otherwise the edge-to-edge gap. */
  step: { kind: 'pitch' | 'gap'; value: number };
}

const startOf = (axis: Axis, b: Bounds) => (axis === 'column' ? b.y : b.x);
const lengthOf = (axis: Axis, b: Bounds) => (axis === 'column' ? b.height : b.width);
const centreOf = (axis: Axis, b: Bounds) => startOf(axis, b) + lengthOf(axis, b) / 2;

function inOrder(axis: Axis, nodes: readonly DraftNode[]): DraftNode[] {
  return [...nodes].sort((a, b) => startOf(axis, a) - startOf(axis, b) || (a.id < b.id ? -1 : 1));
}

/**
 * The line the siblings stand on, in fixed order of preference — the first that every sibling
 * agrees on within `ALIGNED` wins. A column is read by centres, then left edges, then right edges;
 * a row by the line their connectors meet them at, then tops, then bottoms.
 */
function lineOf(axis: Axis, siblings: readonly DraftNode[], lineOffset: (node: DraftNode) => number, selfLine: number): Rhythm['across'] | undefined {
  const modes: Array<[(n: DraftNode) => number, (size: { width: number; height: number }, at: number) => number]> =
    axis === 'column'
      ? [
          [(n) => n.x + n.width / 2, (size, at) => at - size.width / 2],
          [(n) => n.x, (_size, at) => at],
          [(n) => n.x + n.width, (size, at) => at - size.width],
        ]
      : [
          [(n) => n.y + lineOffset(n), (_size, at) => at - selfLine],
          [(n) => n.y, (_size, at) => at],
          [(n) => n.y + n.height, (size, at) => at - size.height],
        ];
  for (const [read, place] of modes) {
    const at = read(siblings[0]!);
    if (siblings.every((n) => Math.abs(read(n) - at) <= ALIGNED)) return (size) => Math.round(place(size, at));
  }
  return undefined;
}

function rhythmOf(axis: Axis, siblings: DraftNode[], lineOffset: (node: DraftNode) => number, selfLine: number): Rhythm | undefined {
  const ordered = inOrder(axis, siblings);
  for (let i = 1; i < ordered.length; i += 1) {
    const prev = ordered[i - 1]!;
    if (startOf(axis, ordered[i]!) < startOf(axis, prev) + lengthOf(axis, prev)) return undefined;
  }
  const across = lineOf(axis, ordered, lineOffset, selfLine);
  if (!across) return undefined;
  const sameLength = ordered.every((n) => Math.abs(lengthOf(axis, n) - lengthOf(axis, ordered[0]!)) <= 1);
  const steps: number[] = [];
  for (let i = 1; i < ordered.length; i += 1) {
    const prev = ordered[i - 1]!;
    const next = ordered[i]!;
    steps.push(sameLength ? centreOf(axis, next) - centreOf(axis, prev) : startOf(axis, next) - (startOf(axis, prev) + lengthOf(axis, prev)));
  }
  if (ordered.length === 2) {
    // One interval is not yet a rhythm. Two siblings set one only when they are plainly a pair of
    // the same thing — same shape, same size — at an ordinary distance.
    const [a, b] = ordered as [DraftNode, DraftNode];
    const gap = startOf(axis, b) - (startOf(axis, a) + lengthOf(axis, a));
    if (a.type !== b.type || Math.abs(a.width - b.width) > 1 || Math.abs(a.height - b.height) > 1) return undefined;
    if (gap < DROP_CLEARANCE || gap > WIDEST_PAIR_GAP) return undefined;
  } else if (Math.max(...steps) - Math.min(...steps) > STEADY) {
    return undefined;
  }
  const value = Math.round(steps.reduce((sum, step) => sum + step, 0) / steps.length);
  return { axis, across, siblings: ordered, step: { kind: sameLength ? 'pitch' : 'gap', value } };
}

/** The new box one step past `end` (`+1`) or before `start` (`-1`). */
function slotBeyond(rhythm: Rhythm, sideOf: 1 | -1, size: { width: number; height: number }): Bounds {
  const { axis, siblings, step } = rhythm;
  const edge = sideOf === 1 ? siblings[siblings.length - 1]! : siblings[0]!;
  const length = axis === 'column' ? size.height : size.width;
  const start =
    step.kind === 'pitch'
      ? centreOf(axis, edge) + sideOf * step.value - length / 2
      : sideOf === 1
        ? startOf(axis, edge) + lengthOf(axis, edge) + step.value
        : startOf(axis, edge) - step.value - length;
  const rounded = Math.round(start);
  const across = rhythm.across(size);
  return axis === 'column' ? { x: across, y: rounded, ...size } : { x: rounded, y: across, ...size };
}

/**
 * Where the next of the host's branches goes when its earlier ones already stand in a steady row or
 * column — or `undefined`, and ordinary placement decides.
 *
 * Siblings are the shapes the host's comparable connectors already reach the same way (same class
 * of work, same direction from the host), of the new shape's category, all in one boundary. Two
 * slots are tried, in order: one step past the sibling furthest from the host (a tie: the one
 * further along), then one step before the other end. A slot is taken only when it is plainly free:
 * `DROP_CLEARANCE` clear of every shape, inside the siblings' boundary and no other, off every
 * boundary's title row, and off every connector and caption already drawn. Siblings never move.
 */
export function siblingSlot(
  doc: Pick<DraftDocument, 'nodes' | 'edges'>,
  link: ProposedLink,
  size: { width: number; height: number },
  /** Where a left/right connector meets a shape, down from its top (`anchorOffsetY`). */
  lineOffset: (node: DraftNode) => number,
): { x: number; y: number } | undefined {
  const work = proposedWork(link);
  if (!work) return undefined;
  const category = categoryOf(link.node as DraftNode);
  const siblings = readingsAt(doc, link.host, work.class)
    .filter((r) => r.arrives !== r.leaves && (work.outward ? r.leaves : r.arrives) && categoryOf(r.neighbor) === category)
    .map((r) => r.neighbor);
  if (siblings.length < 2) return undefined;
  const parentId = siblings[0]!.parentId;
  if (siblings.some((n) => n.parentId !== parentId)) return undefined;
  // Branches inside a collapsed boundary stand where nobody sees them: there is no row to go on with.
  if (siblings.some((n) => drawnFor(doc.nodes, n.id) !== n.id)) return undefined;

  const selfLine = lineOffset({ ...link.node, id: NEW_ID, x: 0, y: 0, ...size } as DraftNode);
  const rhythm = rhythmOf('column', siblings, lineOffset, selfLine) ?? rhythmOf('row', siblings, lineOffset, selfLine);
  if (!rhythm) return undefined;

  const hostCentre = centreOf(rhythm.axis, link.host);
  const first = rhythm.siblings[0]!;
  const last = rhythm.siblings[rhythm.siblings.length - 1]!;
  const far: 1 | -1 = Math.abs(centreOf(rhythm.axis, last) - hostCentre) >= Math.abs(centreOf(rhythm.axis, first) - hostCentre) ? 1 : -1;
  for (const sideOf of [far, -far as 1 | -1]) {
    const slot = slotBeyond(rhythm, sideOf, size);
    if (isPlainlyFree(doc, slot, parentId)) return { x: slot.x, y: slot.y };
  }
  return undefined;
}

function isPlainlyFree(doc: Pick<DraftDocument, 'nodes' | 'edges'>, slot: Bounds, parentId: string | undefined): boolean {
  if (Math.abs(slot.x) > LIMITS.maxCoordinate || Math.abs(slot.y) > LIMITS.maxCoordinate) return false;
  if (Math.abs(slot.x + slot.width) > LIMITS.maxCoordinate || Math.abs(slot.y + slot.height) > LIMITS.maxCoordinate) return false;
  const { byId } = incidenceOf(doc);
  const enclosing = new Set<string>();
  for (let id = parentId; id !== undefined && !enclosing.has(id); id = byId.get(id)?.parentId) enclosing.add(id);
  if (parentId !== undefined) {
    const parent = byId.get(parentId);
    if (!parent || parent.type !== 'group' || !containsRect(parent, slot)) return false;
  }
  const padded = { x: slot.x - DROP_CLEARANCE, y: slot.y - DROP_CLEARANCE, width: slot.width + DROP_CLEARANCE * 2, height: slot.height + DROP_CLEARANCE * 2 };
  for (const node of shownNodes(doc.nodes)) {
    if (isFloor(node)) {
      if (rectsOverlap(slot, { x: node.x, y: node.y, width: node.width, height: BOUNDARY_HEADER_BAND })) return false;
      if (!enclosing.has(node.id) && rectsOverlap(slot, node)) return false;
    } else if (rectsOverlap(padded, node)) {
      return false;
    }
  }
  return !connectorClearance(doc, slot).some((line) => rectsOverlap(slot, line));
}

/**
 * The kind most Data Stores in this view already are, when the view says so plainly — #19. A
 * suggested Data Store takes it, as a convention of this drawing and never as a fact anyone checked.
 *
 * Every Data Store shape in the room counts (`type === 'database'`), whatever its kind: Generic, a
 * Cache, a Table all weigh against SQL and NoSQL alike. SQL or NoSQL is the convention only when at
 * least two stores are that kind and they are more than half of all of them. A tie, a plurality, a
 * single match or a majority of anything else is no convention, and the suggestion stays Generic.
 * Only the room it is given: the store lens hands each view its own shapes, so a nested view never
 * counts the stores of the one around it.
 *
 * Kept per `nodes` array, so it is worked out once per change to the room's shapes and never while a
 * shape is being dragged (a drag writes the document only when it ends).
 */
export interface StoreConvention {
  kind: 'sql' | 'nosql';
  matching: number;
  total: number;
}

const conventions = new WeakMap<readonly DraftNode[], StoreConvention | null>();

export function storeConventionOf(nodes: readonly DraftNode[]): StoreConvention | undefined {
  const known = conventions.get(nodes);
  if (known !== undefined) return known ?? undefined;
  let total = 0;
  let sql = 0;
  let nosql = 0;
  for (const node of nodes) {
    if (node.type !== 'database') continue;
    total += 1;
    if (node.databaseKind === 'sql') sql += 1;
    else if (node.databaseKind === 'nosql') nosql += 1;
  }
  const strict = (count: number) => count >= 2 && count * 2 > total;
  const found: StoreConvention | null = strict(sql) ? { kind: 'sql', matching: sql, total } : strict(nosql) ? { kind: 'nosql', matching: nosql, total } : null;
  conventions.set(nodes, found);
  return found ?? undefined;
}

/**
 * The one Queue this Service already hands work to that nothing processes yet — what "Queue → Worker"
 * completes instead of drawing a second Queue (#21). Read as work, not as arrows: the Service's
 * connector to it must send work into it (`publish`), and the Queue must have no connector handing
 * work out of it to anything (`deliver`), whichever way that connector is drawn — a Worker drawn
 * pulling from it counts. A dead-letter queue, a Topic or a Stream is not this. Its other
 * connectors (a dead-letter route, a dependency) say nothing either way.
 *
 * `undefined` unless exactly one Queue qualifies: with two, which one the person means is a guess,
 * and the suggestion draws its own Queue rather than make it.
 */
export function waitingQueue(nb: {
  node: DraftNode;
  out: readonly { edge: DraftEdge; other: DraftNode }[];
  in: readonly { edge: DraftEdge; other: DraftNode }[];
  outOfOut: ReadonlyMap<string, readonly { edge: DraftEdge; other: DraftNode }[]>;
  inOfOut: ReadonlyMap<string, readonly { edge: DraftEdge; other: DraftNode }[]>;
}): DraftNode | undefined {
  const fed = new Map<string, DraftNode>();
  for (const { edge, other } of nb.out) {
    if (other.type !== 'queue' || (other.queueKind ?? 'queue') !== 'queue' || other.deliveryRole !== undefined) continue;
    const read = classifyConnector(edge, nb.node, other);
    if (read.class === 'publish' && read.from === nb.node.id) fed.set(other.id, other);
  }
  const waiting = [...fed.values()].filter((queue) => {
    const around = [
      ...(nb.outOfOut.get(queue.id) ?? []).map(({ edge, other }) => classifyConnector(edge, queue, other)),
      ...(nb.inOfOut.get(queue.id) ?? []).map(({ edge, other }) => classifyConnector(edge, other, queue)),
      // The Service itself taking work back out of it.
      ...nb.in.filter(({ other }) => other.id === queue.id).map(({ edge }) => classifyConnector(edge, queue, nb.node)),
      ...nb.out.filter(({ other }) => other.id === queue.id).map(({ edge }) => classifyConnector(edge, nb.node, queue)),
    ];
    return !around.some((read) => read.class === 'deliver' && read.from === queue.id);
  });
  return waiting.length === 1 ? waiting[0] : undefined;
}
