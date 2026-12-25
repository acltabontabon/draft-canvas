/**
 * Pure document transforms. Every function returns a new document that shares
 * structure with the old one — untouched nodes and edges keep their object
 * identity, which is what lets the canvas memoize per node and lets the history
 * stack keep whole snapshots cheaply.
 */
import { reconnectProblem } from './reconnect';
import { repairCompensationLinks } from './compensation';
import { withoutJoin } from './evidence';
import { normalizeCaptionAt } from './captionAt';
import { createId } from './ids';
import { addInk, reissueInk } from './ink';
import { OPEN_POINT_ID_PREFIX, pruneOpenPoints } from './openPoints';
import { citingKnownSources } from './sources';
import { defaultSizeFor, maxSizeFor } from './factory';
import { anchorBandOf, bandWords } from './queueGeometry';
import { cleanStepFrame, pruneFlowSteps, stepIsOnlyWords, stepShowsSomething } from './flow';
import { LIMITS } from './limits';
import { cleanDescription, cleanEdgeLabel, cleanText, cleanTextFields, cleanTitle, cleanTechnology } from './sanitize';
import { replicasField } from './replicas';
import { STANDING_FIELDS, STANDING_SET_PREFIX, standingAsKept } from './standing';
import { finite, oneOf } from './validationValues';
import { dropParticipantLinks, mapSequenceText, repointParticipantLinks } from './sequenceOps';
import { centerOf, clamp, pointInBox } from '../lib/math';
import { boundsOf, clampCoord, type Bounds } from './geometry';
import { BOUNDARY_HEADER_BAND } from './boundaryHeader';
import { isHeld } from './held';
import { isArchitecture } from './architectureShapes';
import { GRID_MODES } from './types';
import { canonicalStyle, type DocumentStyle } from './style';
import type {
  DraftInk,
  Attachment,
  DraftDocument,
  DraftEdge,
  DraftFlow,
  DraftFlowStep,
  DraftStepEnter,
  DraftInside,
  DraftNode,
  DraftPoint,
  EdgeAnchor,
  DraftViewport,
  DraftSettings,
  GridMode,
  Side,
  OpenPoint,
  OpenPointTarget,
} from './types';

export { boundsOf, freeOriginFor, INSERT_GAP, type Bounds } from './geometry';

/** Whether the canvas holds any drawing. Connectors and rooms need shapes; sketches can stand alone. */
export function isCanvasEmpty(doc: Pick<DraftDocument, 'nodes' | 'ink'>): boolean {
  return doc.nodes.length === 0 && !doc.ink?.length;
}

const clampSize = (n: number, maxSize: number = LIMITS.maxNodeSize) =>
  Number.isFinite(n)
    ? clamp(Math.round(n), LIMITS.minNodeSize, maxSize)
    : LIMITS.minNodeSize;

/** `attachment.width`/`height` should always be set by `createAttachment` — this is a safety
 *  net for attachments predating that guarantee (e.g. loaded from an older saved document). */
function sizeForDetach(attachment: Attachment): { width: number; height: number } {
  if (attachment.width !== undefined && attachment.height !== undefined) {
    return { width: attachment.width, height: attachment.height };
  }
  return defaultSizeFor(attachment.type);
}

function withNodes(doc: DraftDocument, nodes: DraftNode[]): DraftDocument {
  return nodes === doc.nodes ? doc : { ...doc, nodes };
}

function withEdges(doc: DraftDocument, edges: DraftEdge[]): DraftDocument {
  return edges === doc.edges ? doc : { ...doc, edges };
}

/**
 * Spreads `patch` onto `base`, but a key explicitly set to `undefined` in the
 * patch is deleted rather than kept as an own property with value
 * `undefined` — the difference matters for optional fields like an edge's
 * `semantic`, where "clear it" must leave no trace, not a dangling key.
 */
function applyPatch<T extends object>(base: T, patch: Partial<T>): T {
  const next: T = { ...base, ...patch };
  for (const key of Object.keys(patch) as (keyof T)[]) {
    if (patch[key] === undefined) delete next[key];
  }
  return next;
}

/** Whether a patched copy carries exactly the same fields and values as the original — a label
 *  committed unchanged, a role re-picked. Identity per field, so a rebuilt nested object counts
 *  as a change; the point is only that a true no-op never becomes an undo step. */
function sameFields<T extends object>(a: T, b: T): boolean {
  const keys = Object.keys(a) as (keyof T)[];
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
}

export function addNodes(doc: DraftDocument, nodes: DraftNode[]): DraftDocument {
  if (nodes.length === 0) return doc;
  return withNodes(doc, [...doc.nodes, ...nodes]);
}

export function addEdges(doc: DraftDocument, edges: DraftEdge[]): DraftDocument {
  if (edges.length === 0) return doc;
  const existing = new Set(doc.edges.map((e) => e.id));
  const known = new Set(doc.nodes.map((n) => n.id));
  const accepted = edges.filter(
    (e) => !existing.has(e.id) && known.has(e.source) && known.has(e.target),
  );
  if (accepted.length === 0) return doc;
  return withEdges(doc, [...doc.edges, ...accepted]);
}

/**
 * What a patch to a node is held to, so a save never holds what the next open would change: the C4
 * text kept the way `normalizeDocument` keeps it (trimmed, a technology on one line, nothing left
 * means no field), `z` and `replicas` within what a load accepts. The editor used to store a patch
 * as given and a reload then clamped it, with nothing said.
 */
function heldToWhatALoadKeeps(patch: Partial<Omit<DraftNode, 'id'>>): Partial<Omit<DraftNode, 'id'>> {
  let next = patch;
  const set = <K extends Exclude<keyof DraftNode, 'id'>>(key: K, value: DraftNode[K]) => {
    if (next === patch) next = { ...patch };
    (next as Partial<DraftNode>)[key] = value;
  };
  if (typeof patch.technology === 'string') {
    const technology = cleanTechnology(patch.technology);
    if (technology !== patch.technology) set('technology', technology);
  }
  if (typeof patch.description === 'string') {
    const description = cleanDescription(patch.description);
    if (description !== patch.description) set('description', description);
  }
  if (typeof patch.z === 'number') {
    const z = Math.round(clamp(finite(patch.z, 0), -LIMITS.maxZ, LIMITS.maxZ));
    if (z !== patch.z) set('z', z);
  }
  if (typeof patch.replicas === 'number') {
    const replicas = replicasField(patch.replicas);
    if (replicas !== patch.replicas) set('replicas', replicas);
  }
  // A load keeps these only while they are true. Every "Toggle bold" writes `!node.textBold`, and
  // the `false` that left behind was a field one copy of a shared diagram had and another did not.
  if (patch.textBold === false) set('textBold', undefined);
  if (patch.textItalic === false) set('textItalic', undefined);
  return next;
}

/**
 * A patch to a position-locked shape, less where it is and how big (`DraftNode.held`): the words,
 * the kind and the look still change, and whatever would have grown the box to fit them (a longer
 * name, a bolder face) leaves it as the person sized it. A patch that itself unlocks the shape is
 * taken whole. A sequence keeps its place and is still sized by what it holds.
 */
function withoutLockedBox(node: DraftNode, patch: Partial<Omit<DraftNode, 'id'>>): Partial<Omit<DraftNode, 'id'>> {
  if (!isHeld(node) || ('held' in patch && patch.held !== true)) return patch;
  if (patch.x === undefined && patch.y === undefined && patch.width === undefined && patch.height === undefined) return patch;
  const { x: _x, y: _y, ...rest } = patch;
  if (node.type === 'sequence') return rest;
  const { width: _width, height: _height, ...words } = rest;
  return words;
}

function touchesStanding(patch: Partial<Omit<DraftNode, 'id'>>): boolean {
  if ('type' in patch) return true;
  for (const field of STANDING_FIELDS) if (field in patch) return true;
  return false;
}

export function updateNode(
  doc: DraftDocument,
  id: string,
  patch: Partial<Omit<DraftNode, 'id'>>,
): DraftDocument {
  let changed = false;
  const asked = heldToWhatALoadKeeps(cleanTextFields(patch).patch);
  const nodes = doc.nodes.map((node) => {
    if (node.id !== id) return node;
    const patch = withoutLockedBox(node, asked);
    let next: DraftNode = applyPatch<DraftNode>(node, patch);
    // A place in line with no set, or a set on a shape retyped into a note, is not kept by a load
    // either: what is saved is what is read back.
    if (touchesStanding(patch)) next = standingAsKept(next);
    if (patch.x !== undefined) next.x = clampCoord(patch.x);
    if (patch.y !== undefined) next.y = clampCoord(patch.y);
    const maxSize = next.type === 'sequence' ? LIMITS.maxSequenceNodeSize : LIMITS.maxNodeSize;
    if (patch.width !== undefined) next.width = clampSize(patch.width, maxSize);
    if (patch.height !== undefined) next.height = clampSize(patch.height, maxSize);
    if (sameFields(node, next)) return node;
    changed = true;
    return next;
  });
  return changed ? withNodes(doc, nodes) : doc;
}

/**
 * Puts architecture shapes of one room into one set of stand-ins (`DraftNode.standsWith`): they
 * stand in for one another from now on. `into` names the set to join; without it the first shape
 * that already has one decides, so adding a third to a pair keeps the pair's set, and only shapes
 * with none between them get a new one. Says nothing about which holds the work or takes over:
 * that is `succession`, each shape's own. Anything that is not an architecture shape is left out.
 */
export function standTogether(doc: DraftDocument, ids: readonly string[], into?: string): DraftDocument {
  const wanted = new Set(ids);
  const members = doc.nodes.filter((node) => wanted.has(node.id) && isArchitecture(node));
  if (members.length === 0) return doc;
  const set = into ?? members.find((node) => node.standsWith)?.standsWith ?? createId(STANDING_SET_PREFIX);
  let next = doc;
  for (const node of members) if (node.standsWith !== set) next = updateNode(next, node.id, { standsWith: set });
  return next;
}

/** Takes shapes out of their set. Each keeps its role; its place in line goes with the set. */
export function standApart(doc: DraftDocument, ids: readonly string[]): DraftDocument {
  let next = doc;
  for (const id of ids) {
    const node = next.nodes.find((entry) => entry.id === id);
    if (node?.standsWith) next = updateNode(next, id, { standsWith: undefined });
  }
  return next;
}

/** A connector's label as a load keeps it: trimmed, and none at all when nothing is left. */
function trimmedLabel(patch: Partial<Omit<DraftEdge, 'id' | 'source' | 'target'>>): Partial<Omit<DraftEdge, 'id' | 'source' | 'target'>> {
  if (typeof patch.label !== 'string') return patch;
  const label = cleanEdgeLabel(patch.label);
  return label === patch.label ? patch : { ...patch, label };
}

export function updateEdge(
  doc: DraftDocument,
  id: string,
  patch: Partial<Omit<DraftEdge, 'id' | 'source' | 'target'>>,
): DraftDocument {
  let changed = false;
  patch = trimmedLabel(cleanTextFields(patch).patch);
  const edges = doc.edges.map((edge) => {
    if (edge.id !== id) return edge;
    const next = rejoined(edge, applyPatch<DraftEdge>(edge, patch), patch);
    if (sameFields(edge, next)) return edge;
    changed = true;
    return next;
  });
  return changed ? withEdges(doc, repairCompensationLinks(edges)) : doc;
}

/** A connector after a patch: what a person joined goes when the references it joined are changed. */
function rejoined(edge: DraftEdge, next: DraftEdge, patch: object): DraftEdge {
  return edge.confirmed && 'evidence' in patch && !('confirmed' in patch) ? withoutJoin(next) : next;
}

/** `updateEdge` with one patch for several connectors, in one pass over the edges. */
export function updateEdges(
  doc: DraftDocument,
  ids: ReadonlySet<string>,
  patch: Partial<Omit<DraftEdge, 'id' | 'source' | 'target'>>,
): DraftDocument {
  if (ids.size === 0) return doc;
  let changed = false;
  patch = trimmedLabel(cleanTextFields(patch).patch);
  const edges = doc.edges.map((edge) => {
    if (!ids.has(edge.id)) return edge;
    const next = rejoined(edge, applyPatch<DraftEdge>(edge, patch), patch);
    if (sameFields(edge, next)) return edge;
    changed = true;
    return next;
  });
  return changed ? withEdges(doc, repairCompensationLinks(edges)) : doc;
}

/**
 * Sets the bends a connector is drawn through (`DraftEdge.waypoints`), or with none clears them and
 * hands the whole path back to the router. Capped and kept on the canvas like any coordinate; the
 * same points again is no change, so a click on a bend handle never becomes an undo step.
 */
export function setEdgeWaypoints(doc: DraftDocument, id: string, waypoints: readonly DraftPoint[] | undefined): DraftDocument {
  const next = waypoints?.length
    ? waypoints.slice(0, LIMITS.maxWaypointsPerEdge).map((point) => ({ x: clampCoord(point.x), y: clampCoord(point.y) }))
    : undefined;
  const edge = doc.edges.find((candidate) => candidate.id === id);
  if (!edge) return doc;
  const same =
    edge.waypoints === next ||
    (edge.waypoints !== undefined &&
      next !== undefined &&
      edge.waypoints.length === next.length &&
      edge.waypoints.every((point, i) => point.x === next[i]!.x && point.y === next[i]!.y));
  return same ? doc : updateEdge(doc, id, { waypoints: next });
}

/**
 * Grabbing an existing connector's endpoint and dropping it somewhere else —
 * a new node, or a new side of the same node — is how a user explicitly
 * overrides a previously persisted anchor (see `EdgeAnchor` in `types.ts`).
 * Only the endpoint actually dragged changes; the other one, and its anchor,
 * are untouched. `newSide` absent (a body-hit, not a handle) clears that
 * endpoint's anchor instead of leaving it stale, so routing falls back to
 * `chooseSides` for it going forward — the same as a freshly drawn edge
 * whose drop wasn't aimed at a specific side. `participantId` is the lifeline
 * of a sequence it was dropped on, and `newOffset` how far down it.
 *
 * A separate function from `updateEdge`, not a cast around it: that patch
 * type deliberately excludes `source`/`target` so nothing else can rewire an
 * edge's endpoints by accident. This is the one place that's the point.
 */
export function reconnectEdge(
  doc: DraftDocument,
  id: string,
  endpoint: 'source' | 'target',
  newNodeId: string,
  newSide: Side | undefined,
  newOffset = 0.5,
  participantId?: string,
): DraftDocument {
  // A stale target or a refused duplicate must leave the original document by identity.
  const current = doc.edges.find((edge) => edge.id === id);
  if (!current || reconnectProblem(doc, current, endpoint, newNodeId)) return doc;
  const anchor: EdgeAnchor | undefined = newSide ? { side: newSide, offset: newOffset, ...(participantId ? { participantId } : {}) } : undefined;
  let changed = false;
  const edges = doc.edges.map((edge) => {
    if (edge.id !== id) return edge;
    const anchorKey = endpoint === 'source' ? 'sourceAnchor' : 'targetAnchor';
    // Dropped back on the handle it came from: nothing moved, so no undo step.
    const previousAnchor = edge[anchorKey];
    const sameNode = (endpoint === 'source' ? edge.source : edge.target) === newNodeId;
    if (sameNode && previousAnchor?.participantId === anchor?.participantId && previousAnchor?.side === anchor?.side && previousAnchor?.offset === anchor?.offset) return edge;
    changed = true;
    // Re-pointed, it joins something else than the person confirmed it joins.
    const next: DraftEdge = withoutJoin(endpoint === 'source' ? { ...edge, source: newNodeId } : { ...edge, target: newNodeId });
    if (anchor) next[anchorKey] = anchor;
    else delete next[anchorKey];
    // A spot chosen on the old line says nothing about the new one.
    if (!sameNode) delete next.captionAt;
    return next;
  });
  return changed ? withEdges(doc, edges) : doc;
}

/** Which end (or both) of a connector an action is about. */
export type EdgeEnd = 'source' | 'target' | 'both';

/**
 * Lets connectors' ends attach automatically again: the anchor at `end` is dropped, so the end faces
 * the other shape and follows it as shapes move. The other end, and everything else, is untouched.
 */
export function autoAttachEnds(doc: DraftDocument, ids: ReadonlySet<string>, end: EdgeEnd): DraftDocument {
  let changed = false;
  const edges = doc.edges.map((edge) => {
    if (!ids.has(edge.id)) return edge;
    const clearSource = end !== 'target' && edge.sourceAnchor !== undefined;
    const clearTarget = end !== 'source' && edge.targetAnchor !== undefined;
    if (!clearSource && !clearTarget) return edge;
    changed = true;
    const next: DraftEdge = { ...edge };
    if (clearSource) delete next.sourceAnchor;
    if (clearTarget) delete next.targetAnchor;
    return next;
  });
  return changed ? withEdges(doc, edges) : doc;
}

/** Pins connectors' ends: each given anchor is stored as given (see the pin contract in
 *  `edges/routing.ts`'s `resolveEnds`). An end with no anchor given is left as it was. */
export function pinEnds(doc: DraftDocument, pins: ReadonlyMap<string, { source?: EdgeAnchor; target?: EdgeAnchor }>): DraftDocument {
  let changed = false;
  const edges = doc.edges.map((edge) => {
    const pin = pins.get(edge.id);
    if (!pin) return edge;
    const same = (a: EdgeAnchor | undefined, b: EdgeAnchor | undefined) => !b || (a?.side === b.side && a.offset === b.offset && a.participantId === b.participantId);
    if (same(edge.sourceAnchor, pin.source) && same(edge.targetAnchor, pin.target)) return edge;
    changed = true;
    return {
      ...edge,
      ...(pin.source ? { sourceAnchor: { ...pin.source } } : {}),
      ...(pin.target ? { targetAnchor: { ...pin.target } } : {}),
    };
  });
  return changed ? withEdges(doc, edges) : doc;
}

/**
 * Swaps a connector's direction. Only the two endpoints and their anchors move — the label, the
 * semantic, the kind, the condition/response chips, attachments, and `semanticsOrigin` all stay
 * exactly as they were here. Direction does change meaning, though: the store's `reverseEdge`
 * re-infers an *inferred* relationship for the reversed pairing afterwards, and captions read in
 * the arrow's direction (`relationshipCaptionLabel`). Flow steps reference the edge by id, so they
 * keep pointing at this connector too.
 */
export function reverseEdge(doc: DraftDocument, id: string): DraftDocument {
  let changed = false;
  const edges = doc.edges.map((edge) => {
    if (edge.id !== id) return edge;
    // Same duplicate guard as `connect()`/`reconnectEdge`: with B→A already there, reversing A→B
    // would stack two identical arrows.
    if (!(edge.semantic === 'compensates' && edge.compensationFor) && doc.edges.some((other) => other.id !== id && other.source === edge.target && other.target === edge.source)) {
      return edge;
    }
    changed = true;
    // Turned round, it says the other end calls, or sends: not what was confirmed.
    const next: DraftEdge = withoutJoin({ ...edge, source: edge.target, target: edge.source });
    // The line keeps its shape; only the direction it is read in turns round.
    if (edge.waypoints) next.waypoints = [...edge.waypoints].reverse();
    // So do its words: the same spot on the line, measured from the other end now.
    if (edge.captionAt !== undefined) next.captionAt = normalizeCaptionAt(1 - edge.captionAt);
    // Absent stays absent — never write an `undefined` own-property a serializer would emit.
    if (edge.targetAnchor) next.sourceAnchor = edge.targetAnchor;
    else delete next.sourceAnchor;
    if (edge.sourceAnchor) next.targetAnchor = edge.sourceAnchor;
    else delete next.targetAnchor;
    return next;
  });
  return changed ? withEdges(doc, edges) : doc;
}

/**
 * Applies a batch of positions in one pass — used to commit a drag gesture. A position-locked shape
 * (`DraftNode.held`) is never moved, whoever asked: everything that repositions shapes comes through
 * here, so this is where a lock holds for a drag, a nudge, Align and Distribute alike.
 */
export function moveNodes(
  doc: DraftDocument,
  positions: Map<string, { x: number; y: number }>,
  /** What the same move has already taken along, and how far (`carryDescendants`). */
  already: ReadonlyMap<string, Moved> = NOTHING_MOVED,
): DraftDocument {
  if (positions.size === 0) return doc;
  let changed = false;
  const moved = new Map<string, Moved>();
  const nodes = doc.nodes.map((node) => {
    const pos = positions.get(node.id);
    if (!pos || isHeld(node)) return node;
    const x = clampCoord(pos.x);
    const y = clampCoord(pos.y);
    if (x === node.x && y === node.y) return node;
    changed = true;
    moved.set(node.id, { dx: x - node.x, dy: y - node.y });
    return { ...node, x, y };
  });
  if (!changed) return doc;
  return carryWaypoints(withNodes(doc, nodes), moved, already);
}

interface Moved {
  dx: number;
  dy: number;
}
const NOTHING_MOVED: ReadonlyMap<string, Moved> = new Map();

/**
 * A bent connector whose two shapes both moved by the same amount moves its bends with them — a
 * selection dragged across the canvas keeps its hand-routed lines. One shape moving on its own, or
 * two moving apart (align, distribute), leaves the bends where the user put them; the line's ends
 * still follow their shapes. `already` is for a move made in two passes: a connector with an end in
 * each goes now, and one wholly in the first went then.
 */
function carryWaypoints(doc: DraftDocument, moved: ReadonlyMap<string, Moved>, already: ReadonlyMap<string, Moved>): DraftDocument {
  let changed = false;
  const edges = doc.edges.map((edge) => {
    if (!edge.waypoints || (!moved.has(edge.source) && !moved.has(edge.target))) return edge;
    const source = moved.get(edge.source) ?? already.get(edge.source);
    const target = moved.get(edge.target) ?? already.get(edge.target);
    if (!source || !target || source.dx !== target.dx || source.dy !== target.dy) return edge;
    changed = true;
    return { ...edge, waypoints: translatePoints(edge.waypoints, source.dx, source.dy) };
  });
  return changed ? withEdges(doc, edges) : doc;
}

function translatePoints(points: readonly DraftPoint[], dx: number, dy: number): DraftPoint[] {
  return points.map((point) => ({ x: clampCoord(point.x + dx), y: clampCoord(point.y + dy) }));
}

export function removeParticipantEdges(doc: DraftDocument, nodeId: string, removed: ReadonlySet<string>): DraftDocument {
  if (removed.size === 0) return doc;
  const edges = doc.edges.filter((edge) =>
    (edge.source === nodeId && edge.sourceAnchor?.participantId && removed.has(edge.sourceAnchor.participantId)) ||
    (edge.target === nodeId && edge.targetAnchor?.participantId && removed.has(edge.targetAnchor.participantId)),
  );
  return removeElements(doc, [], edges.map((edge) => edge.id));
}

/**
 * Deletes nodes and edges, cascading the references that would otherwise dangle:
 * edges attached to a deleted node, and children of a deleted group.
 */
export function removeElements(
  doc: DraftDocument,
  nodeIds: Iterable<string>,
  edgeIds: Iterable<string> = [],
): DraftDocument {
  const removingNodes = new Set(nodeIds);
  const removingEdges = new Set(edgeIds);
  if (removingNodes.size === 0 && removingEdges.size === 0) return doc;

  // Deleting a boundary deletes what it contains, transitively.
  let grew = true;
  while (grew) {
    grew = false;
    for (const node of doc.nodes) {
      if (node.parentId && removingNodes.has(node.parentId) && !removingNodes.has(node.id)) {
        removingNodes.add(node.id);
        grew = true;
      }
    }
  }

  // A compensating action belongs to the interaction it counteracts. Removing that interaction
  // takes its linked actions in the same history step, including actions to other participants.
  for (const edge of doc.edges) {
    if (removingNodes.has(edge.source) || removingNodes.has(edge.target)) removingEdges.add(edge.id);
  }
  for (const edge of doc.edges) {
    if (edge.compensationFor && removingEdges.has(edge.compensationFor)) removingEdges.add(edge.id);
  }

  const nodes = doc.nodes.filter((n) => !removingNodes.has(n.id));
  const edges = doc.edges.filter(
    (e) => !removingEdges.has(e.id) && !removingNodes.has(e.source) && !removingNodes.has(e.target),
  );
  if (nodes.length === doc.nodes.length && edges.length === doc.edges.length) return doc;

  const keptEdges = new Set(edges);
  const removedEdgeIds = new Set(doc.edges.filter((e) => !keptEdges.has(e)).map((e) => e.id));
  // A point attached to something in a removed shape's rooms is attached to something gone too:
  // the room leaves with its owner, so every id inside it counts as removed here.
  const removedNodes = doc.nodes.filter((n) => removingNodes.has(n.id));
  for (const node of removedNodes) collectInsideIds(node, removingNodes, removedEdgeIds);
  const pruned = pruneOpenPoints(pruneFlowSteps({ ...doc, nodes, edges }, removedEdgeIds, removingNodes), removingNodes, removedEdgeIds);
  // A sequence participant that stood for a deleted shape stays, on its own.
  return dropParticipantLinks(pruned, removingNodes);
}

/** Every node and connector id inside `node`'s rooms, however deep, added to the two sets. */
export function collectInsideIds(node: DraftNode, nodeIds: Set<string>, edgeIds: Set<string>): void {
  if (!node.inside) return;
  for (const inner of node.inside.nodes) {
    nodeIds.add(inner.id);
    collectInsideIds(inner, nodeIds, edgeIds);
  }
  for (const edge of node.inside.edges) edgeIds.add(edge.id);
}

export interface Clipboard {
  nodes: DraftNode[];
  edges: DraftEdge[];
  /**
   * The open points about anything in the fragment, cut down to the targets the fragment holds — a
   * point shared with something left behind travels with only its copied half, context and all, and
   * the original keeps every target it had. Absent on a fragment made before this existed.
   */
  openPoints?: OpenPoint[];
  /** Sketch strokes copied with (or instead of) the shapes. Absent when none were. */
  ink?: DraftInk[];
}

/**
 * Extracts a self-contained fragment: only edges whose endpoints are both copied. A boundary
 * brings its contents — cutting one deletes them (`removeElements`), so a copy of just the frame
 * would lose them on paste.
 */
export function extractFragment(doc: DraftDocument, nodeIds: Iterable<string>): Clipboard {
  const ids = new Set(nodeIds);
  for (const node of doc.nodes) {
    if (node.type === 'group' && ids.has(node.id)) for (const id of descendantsOf(doc, node.id)) ids.add(id);
  }
  const nodes = doc.nodes.filter((n) => ids.has(n.id));
  const edges = doc.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  const edgeIds = new Set(edges.map((e) => e.id));
  // A copied shape brings its rooms, so a point about something inside them travels too: dropping
  // it made a cut of a Service lose every question raised about its components, for good.
  const pointNodeIds = new Set(ids);
  for (const node of nodes) collectInsideIds(node, pointNodeIds, edgeIds);
  const openPoints: OpenPoint[] = [];
  for (const point of doc.openPoints ?? []) {
    const targets = point.targets.filter((target) => (target.kind === 'node' ? pointNodeIds.has(target.id) : edgeIds.has(target.id)));
    if (targets.length > 0) openPoints.push({ ...point, targets });
  }
  const fragment: Clipboard = { nodes: structuredClone(nodes), edges: structuredClone(edges) };
  if (openPoints.length > 0) fragment.openPoints = structuredClone(openPoints);
  return fragment;
}

/**
 * A room, wholesale, with every id in it replaced — nodes, connectors, attachments, boundary
 * membership, flows and their steps. Positions are untouched: an inside has its own space, and a
 * copy of it opens looking exactly like the original did.
 */
function reidentifyInside(inside: DraftInside, renamed?: IdRenames, flowRenames: Map<string, string> = new Map()): DraftInside {
  const nodeIds = new Map(inside.nodes.map((node) => [node.id, createId('n')]));
  const edgeIds = new Map(inside.edges.map((edge) => [edge.id, createId('e')]));
  if (renamed) {
    for (const [from, to] of nodeIds) renamed.nodes.set(from, to);
    for (const [from, to] of edgeIds) renamed.edges.set(from, to);
  }

  const nodes = inside.nodes.map((node) => {
    const next: DraftNode = { ...node, id: nodeIds.get(node.id)! };
    if (node.parentId) {
      const mapped = nodeIds.get(node.parentId);
      if (mapped) next.parentId = mapped;
      else delete next.parentId;
    }
    if (node.attachments) next.attachments = node.attachments.map((a) => ({ ...a, id: createId('a') }));
    if (node.inside) next.inside = reidentifyInside(node.inside, renamed, flowRenames);
    return repointParticipantLinks(next, nodeIds);
  });

  const edges = inside.edges.map((edge) => {
    // A copy joins other shapes: what a person confirmed was the original.
    const next: DraftEdge = withoutJoin({
      ...edge,
      id: edgeIds.get(edge.id)!,
      source: nodeIds.get(edge.source)!,
      target: nodeIds.get(edge.target)!,
    });
    if (edge.attachments) next.attachments = edge.attachments.map((a) => ({ ...a, id: createId('a') }));
    if (edge.compensationFor) {
      const parentId = edgeIds.get(edge.compensationFor);
      if (parentId) next.compensationFor = parentId;
      else {
        delete next.compensationFor;
        delete next.compensationVisible;
      }
    }
    return next;
  });

  // Every flow's new id first, so a variant points at the copy of the flow it varies. Carried over
  // as it was, it named the original room's flow, which validation then dropped on the next open.
  const flowIds = new Map(inside.flows.map((flow) => [flow.id, createId('f')]));
  // For the room above: a step there that goes inside one of its shapes names a flow of this room.
  for (const [from, to] of flowIds) flowRenames.set(from, to);
  const flows = inside.flows.map((flow) => {
    const next: DraftFlow = {
      ...flow,
      id: flowIds.get(flow.id)!,
      steps: flow.steps.map((step) => {
        const next: DraftFlowStep = { ...step, id: createId('fs') };
        if (step.edgeId) next.edgeId = edgeIds.get(step.edgeId) ?? step.edgeId;
        if (step.extraEdgeIds) next.extraEdgeIds = step.extraEdgeIds.map((id) => edgeIds.get(id) ?? id);
        if (step.extraNodeIds) next.extraNodeIds = step.extraNodeIds.map((id) => nodeIds.get(id) ?? id);
        if (step.down) next.down = step.down.map((id) => nodeIds.get(id) ?? id);
        // The shape it goes inside is a copy now, and so is the flow told in there (the rooms
        // below were copied first, above, and said what each of their flows became).
        if (step.enter) next.enter = copiedEnter(step.enter, nodeIds.get(step.enter.nodeId) ?? step.enter.nodeId, flowRenames);
        return next;
      }),
    };
    if (flow.variantOf !== undefined) {
      const variantOf = flowIds.get(flow.variantOf);
      if (variantOf) next.variantOf = variantOf;
      else delete next.variantOf;
    }
    return next;
  });

  const next: DraftInside = { nodes, edges, flows, viewport: inside.viewport };
  // Sketches over the room travel with it, each under a new id: ids are unique across the file.
  if (inside.ink && inside.ink.length > 0) next.ink = reissueInk(inside.ink);
  // What the room says it shows is part of the room, not part of its identity: a copy that lost it
  // would start deriving a level from whatever it was pasted under, and a room deliberately marked
  // as just a drawing would quietly stop being one.
  if (inside.level !== undefined) next.level = inside.level;
  return next;
}

/** A step's `enter`, re-pointed at the copy of its shape and of the flow told inside it. A flow
 *  that was not copied (it was never there) is left named as it was: nothing resolves it either way. */
function copiedEnter(enter: DraftStepEnter, nodeId: string, flowRenames: ReadonlyMap<string, string>): DraftStepEnter {
  const flowId = enter.flowId === undefined ? undefined : (flowRenames.get(enter.flowId) ?? enter.flowId);
  return flowId === undefined ? { nodeId } : { nodeId, flowId };
}

interface ContentCount {
  nodes: number;
  edges: number;
  flows: number;
  ink: number;
}

/** What one node costs against the document limits: itself, plus everything in its rooms. */
function insideCost(node: DraftNode): ContentCount {
  const inside = node.inside;
  if (!inside) return { nodes: 1, edges: 0, flows: 0, ink: 0 };
  const cost = costOf(inside.nodes);
  cost.nodes += 1;
  cost.edges += inside.edges.length;
  cost.flows += inside.flows.length;
  cost.ink += inside.ink?.length ?? 0;
  return cost;
}

/** How many rooms deep a node goes: 0 for a plain shape, 1 for one whose room holds only plain shapes. */
export function insideHeight(node: DraftNode): number {
  if (!node.inside) return 0;
  let deepest = 0;
  for (const inner of node.inside.nodes) deepest = Math.max(deepest, insideHeight(inner));
  return 1 + deepest;
}

/** What a set of nodes costs against the document limits, rooms and all. */
export function costOf(nodes: readonly DraftNode[]): ContentCount {
  const total: ContentCount = { nodes: 0, edges: 0, flows: 0, ink: 0 };
  for (const node of nodes) {
    const cost = insideCost(node);
    total.nodes += cost.nodes;
    total.edges += cost.edges;
    total.flows += cost.flows;
    total.ink += cost.ink;
  }
  return total;
}

type PasteUsage = Pick<ContentCount, 'nodes' | 'edges'> & Partial<Pick<ContentCount, 'flows' | 'ink'>> & { depth?: number };

function pasteUsage(doc: DraftDocument, used: PasteUsage | undefined): ContentCount {
  if (used?.flows !== undefined && used.ink !== undefined) {
    return { nodes: used.nodes, edges: used.edges, flows: used.flows, ink: used.ink };
  }
  const nested = costOf(doc.nodes);
  return {
    nodes: used?.nodes ?? nested.nodes,
    edges: used?.edges ?? nested.edges + doc.edges.length,
    flows: used?.flows ?? nested.flows + doc.flows.length,
    ink: used?.ink ?? nested.ink + (doc.ink?.length ?? 0),
  };
}

/** Old id to new, for everything `reidentifyInside` renamed — what a copied open point is re-pointed by. */
export interface IdRenames {
  nodes: Map<string, string>;
  edges: Map<string, string>;
  /** The flows of every room that was copied along, inside the shapes: what a step that goes
   *  inside one of those shapes is re-pointed by. Absent where no caller reads it. */
  flows?: Map<string, string>;
}

/**
 * What a copy does to linked Junctions (`DraftNode.link`), in every room of what was copied.
 *
 * A group copied together — two or more of its Junctions in the one fragment — becomes a group of
 * its own: the copied flow keeps its continuation points, and they lead to each other, never back
 * into the flow they were copied from. A Junction copied alone keeps its link: it is one more place
 * the same group is drawn, which is what duplicating a single "A" means. Pasted into a file that
 * has no such group it is simply a Junction waiting for a counterpart. A group named in `keep` is
 * carried over as it was: that paste is a move, and the Junctions it puts down are still the group's.
 */
function regroupCopiedJunctions(nodes: DraftNode[], keep: ReadonlySet<string>): DraftNode[] {
  const copies = new Map<string, number>();
  const count = (list: readonly DraftNode[]) => {
    for (const node of list) {
      if (node.link && !keep.has(node.link)) copies.set(node.link, (copies.get(node.link) ?? 0) + 1);
      if (node.inside) count(node.inside.nodes);
    }
  };
  count(nodes);
  const fresh = new Map<string, string>();
  for (const [link, seen] of copies) if (seen > 1) fresh.set(link, createId('j'));
  if (fresh.size === 0) return nodes;
  const relink = (list: DraftNode[]): DraftNode[] =>
    list.map((node) => {
      const link = node.link ? fresh.get(node.link) : undefined;
      const inner = node.inside ? relink(node.inside.nodes) : undefined;
      if (!link && !inner) return node;
      return { ...node, ...(link ? { link } : {}), ...(inner ? { inside: { ...node.inside!, nodes: inner } } : {}) };
    });
  return relink(nodes);
}

/**
 * What a copy does to a set of stand-ins (`DraftNode.standsWith`), in every room of what was copied.
 *
 * The Junction rule, for the same reason. Members copied together are a set of their own: a copied
 * pair of gateways stands in for each other, never for the pair they were copied from. A member
 * copied alone keeps its set, because duplicating a replica is how another replica is drawn; in a
 * file with no such set it is one member waiting for a second. A set named in `keep` is carried
 * over as it was: that paste is a move.
 */
function regroupCopiedSets(nodes: DraftNode[], keep: ReadonlySet<string>): DraftNode[] {
  // Counted in parts, not drawings: one part drawn twice (`same`, both drawings in the copy) is
  // one member copied alone and keeps its set, where counting drawings gave it a set of one.
  const copies = new Map<string, Set<string>>();
  const count = (list: readonly DraftNode[]) => {
    for (const node of list) {
      if (node.standsWith && !keep.has(node.standsWith)) {
        const parts = copies.get(node.standsWith) ?? new Set<string>();
        parts.add(node.same ?? node.id);
        copies.set(node.standsWith, parts);
      }
      if (node.inside) count(node.inside.nodes);
    }
  };
  count(nodes);
  const fresh = new Map<string, string>();
  for (const [set, parts] of copies) if (parts.size > 1) fresh.set(set, createId(STANDING_SET_PREFIX));
  if (fresh.size === 0) return nodes;
  const regroup = (list: DraftNode[]): DraftNode[] =>
    list.map((node) => {
      const standsWith = node.standsWith ? fresh.get(node.standsWith) : undefined;
      const inner = node.inside ? regroup(node.inside.nodes) : undefined;
      if (!standsWith && !inner) return node;
      return { ...node, ...(standsWith ? { standsWith } : {}), ...(inner ? { inside: { ...node.inside!, nodes: inner } } : {}) };
    });
  return regroup(nodes);
}

/** What a paste may be told about the fragment it is handed. */
export interface PasteOptions {
  /**
   * The things (`DraftNode.same`) whose drawings keep their group through this paste: what was cut
   * and is being put down again is the same drawing moved, not a new thing. Absent, every pasted
   * shape is a copy.
   */
  keepSame?: ReadonlySet<string>;
  /** The sets (`DraftNode.standsWith`) carried over as they were, for the same reason: a move. */
  keepSets?: ReadonlySet<string>;
  /** The groups of linked Junctions (`DraftNode.link`) carried over as they were, for the same reason. */
  keepLinks?: ReadonlySet<string>;
}

const KEEP_NONE: ReadonlySet<string> = new Set();

/**
 * What a copy does to the drawings of one thing (`DraftNode.same`), in every room of what was copied.
 *
 * A copy is a new thing. A shape copied alone drops `same` and `ownName`: duplicating a Service
 * never ties the two together, where a Junction copied alone stays in its group. Drawings of one
 * thing copied together (two or more of them in the one fragment) are one new thing between
 * themselves, each keeping whether its name is its own, and never the thing they were copied from.
 * Only a group named in `keep` is carried over as it was: that paste is a move.
 */
function regroupCopiedParts(nodes: DraftNode[], keep: ReadonlySet<string>): DraftNode[] {
  const copies = new Map<string, number>();
  const count = (list: readonly DraftNode[]) => {
    for (const node of list) {
      if (node.same && !keep.has(node.same)) copies.set(node.same, (copies.get(node.same) ?? 0) + 1);
      if (node.inside) count(node.inside.nodes);
    }
  };
  count(nodes);
  if (copies.size === 0) return nodes;
  const fresh = new Map<string, string>();
  for (const [same, seen] of copies) if (seen > 1) fresh.set(same, createId('s'));
  const regroup = (list: DraftNode[]): DraftNode[] =>
    list.map((node) => {
      const copied = node.same !== undefined && copies.has(node.same);
      const inner = node.inside ? regroup(node.inside.nodes) : undefined;
      if (!copied && !inner) return node;
      const next: DraftNode = { ...node, ...(inner ? { inside: { ...node.inside!, nodes: inner } } : {}) };
      if (copied) {
        const same = fresh.get(node.same!);
        if (same) next.same = same;
        else {
          delete next.same;
          delete next.ownName;
        }
      }
      return next;
    });
  return regroup(nodes);
}

/** Re-identifies a fragment and offsets it, so paste never collides with the original. */
function instantiateFragment(
  fragment: Clipboard,
  offset: { x: number; y: number },
  options: PasteOptions = {},
): Clipboard & { renamed: IdRenames } {
  const idMap = new Map<string, string>();
  for (const node of fragment.nodes) idMap.set(node.id, createId('n'));
  // Only collected when a point could need it: most fragments carry none.
  const inner: IdRenames | undefined = fragment.openPoints?.length ? { nodes: new Map(), edges: new Map() } : undefined;
  const innerFlows = new Map<string, string>();

  const copied = fragment.nodes.map((node) => {
    // A copy is a new shape to place: it starts free, whatever the original's position lock says.
    const { held: _held, ...free } = node;
    const next: DraftNode = {
      ...free,
      id: idMap.get(node.id)!,
      x: clampCoord(node.x + offset.x),
      y: clampCoord(node.y + offset.y),
    };
    // A parent inside the fragment is re-pointed at its copy. One outside it keeps its id for now:
    // `pasteFragment` keeps it only if that boundary is in the target document and still encloses
    // the copy (a duplicate nudged within its boundary), and un-parents it otherwise.
    if (node.parentId) {
      const mapped = idMap.get(node.parentId);
      if (mapped) next.parentId = mapped;
    }
    // Attachments are cloned with the node, so they need fresh ids too —
    // otherwise every paste/duplicate of a node with a note or code card
    // would share that attachment's id with the original.
    if (node.attachments) {
      next.attachments = node.attachments.map((a) => ({ ...a, id: createId('a') }));
    }
    // And so does everything inside it, all the way down: a copy that kept the original's inner
    // ids would give two shapes rooms full of the same nodes, and the second copy of a copy would
    // then be ambiguous to every id-keyed thing in the app.
    if (node.inside) next.inside = reidentifyInside(node.inside, inner, innerFlows);
    // A sequence copied with the shapes its participants stand for follows the copies; one copied
    // alone goes on standing for the originals.
    return repointParticipantLinks(next, idMap);
  });
  const nodes = regroupCopiedSets(regroupCopiedParts(regroupCopiedJunctions(copied, options.keepLinks ?? KEEP_NONE), options.keepSame ?? KEEP_NONE), options.keepSets ?? KEEP_NONE);

  const edgeIdMap = new Map(fragment.edges.map((edge) => [edge.id, createId('e')]));
  const edges = fragment.edges.map((edge) => {
    const id = edgeIdMap.get(edge.id)!;
    const next: DraftEdge = withoutJoin({
      ...edge,
      id,
      source: idMap.get(edge.source)!,
      target: idMap.get(edge.target)!,
    });
    if (edge.attachments) {
      next.attachments = edge.attachments.map((a) => ({ ...a, id: createId('a') }));
    }
    // Its bends land where its shapes do.
    if (edge.waypoints) next.waypoints = translatePoints(edge.waypoints, offset.x, offset.y);
    if (edge.compensationFor) {
      const parentId = edgeIdMap.get(edge.compensationFor);
      if (parentId) next.compensationFor = parentId;
      else {
        delete next.compensationFor;
        delete next.compensationVisible;
      }
    }
    return next;
  });

  // A copy's points are its own: fresh ids, and targets re-pointed at the copies — never at the
  // originals, or two independent copies would share one question.
  const openPoints: OpenPoint[] = [];
  for (const point of fragment.openPoints ?? []) {
    const targets: OpenPointTarget[] = [];
    for (const target of point.targets) {
      const mapped =
        target.kind === 'node'
          ? (idMap.get(target.id) ?? inner?.nodes.get(target.id))
          : (edgeIdMap.get(target.id) ?? inner?.edges.get(target.id));
      if (mapped) targets.push({ kind: target.kind, id: mapped });
    }
    if (targets.length > 0) openPoints.push({ ...point, id: createId(OPEN_POINT_ID_PREFIX), targets });
  }

  const renamed: IdRenames = { nodes: idMap, edges: edgeIdMap, flows: innerFlows };
  return openPoints.length > 0 ? { nodes, edges, openPoints, renamed } : { nodes, edges, renamed };
}

export function pasteFragment(
  doc: DraftDocument,
  fragment: Clipboard,
  offset: { x: number; y: number },
  /** What the whole file already holds, rooms included, and how deep `doc` sits. Defaults to this
   *  document it was handed, at the top. */
  used?: PasteUsage,
  options?: PasteOptions,
): { doc: DraftDocument; nodeIds: string[]; edgeIds: string[]; inkIds: string[]; nestedFlows: number; truncated: boolean; tooDeep: boolean; renamed: IdRenames } {
  // A reference copied from another diagram keeps where it points and loses the source it names:
  // that id is the other diagram's (`citingKnownSources`). Within one diagram nothing changes.
  const instantiated = instantiateFragment(citingKnownSources(fragment, doc.sources), offset, options);
  const current = pasteUsage(doc, used);
  // `LIMITS.maxNodes`/`maxEdges` are otherwise only enforced on a document taken as a whole (file
  // import, clipboard decode) — pasting/duplicating repeatedly into an already-open document has
  // no other choke point, so cap the *result* here rather than let a document grow without bound.
  const nodeRoom = Math.max(0, LIMITS.maxNodes - current.nodes);
  const edgeRoom = Math.max(0, LIMITS.maxEdges - current.edges);
  // A pasted shape costs whatever it brings with it: a Service with a room full of components is
  // not one node, and the cap has to know that or a paste could put the file over its own limit.
  // Flows and depth the same way: a room's flows count against the file, and a shape pasted into a
  // room already a few levels down must not carry rooms past the deepest a file keeps — the
  // reader would drop them on the next load.
  const flowRoom = Math.max(0, LIMITS.maxFlows - current.flows);
  const inkRoom = Math.max(0, LIMITS.maxInkStrokes - current.ink);
  const depthRoom = LIMITS.maxInsideDepth - (used?.depth ?? 0);
  let keptCount = 0;
  let spentNodes = 0;
  let spentEdges = 0;
  let spentFlows = 0;
  let spentInk = 0;
  let tooDeep = false;
  for (const node of instantiated.nodes) {
    if (insideHeight(node) > depthRoom) {
      tooDeep = true;
      break;
    }
    const cost = insideCost(node);
    if (spentNodes + cost.nodes > nodeRoom || spentEdges + cost.edges > edgeRoom ||
        spentFlows + cost.flows > flowRoom || spentInk + cost.ink > inkRoom) break;
    spentNodes += cost.nodes;
    spentEdges += cost.edges;
    spentFlows += cost.flows;
    spentInk += cost.ink;
    keptCount += 1;
  }
  // Keep rooms intact first. Strokes drawn in this room can be pasted independently up to the
  // remaining file budget, at the same offset as the shapes they were copied with.
  const strokes = fragment.ink ?? [];
  const pastedInk = reissueInk(strokes.slice(0, inkRoom - spentInk), offset.x, offset.y);
  const truncated = keptCount < instantiated.nodes.length ||
    instantiated.edges.length > edgeRoom - spentEdges || pastedInk.length < strokes.length;
  const keptNodeIds = new Set(instantiated.nodes.slice(0, keptCount).map((n) => n.id));
  const created = {
    // A boundary sits after its members in the fragment, so the cap can cut it while keeping
    // them — a kept child must not point at a parent that never arrived. A parent that was never
    // in the fragment survives only as the target document's own boundary still drawn around it.
    nodes: instantiated.nodes.slice(0, keptCount).map((node) => {
      if (!node.parentId || keptNodeIds.has(node.parentId)) return node;
      if (enclosingParentId(doc, node.parentId, node) === node.parentId) return node;
      const { parentId: _dropped, ...unparented } = node;
      return unparented;
    }),
    // An edge kept past the node cap would dangle, so it's dropped along with whatever edge-count
    // truncation removes — both filters collapse to one pass.
    edges: repairCompensationLinks(instantiated.edges
      .filter((e) => keptNodeIds.has(e.source) && keptNodeIds.has(e.target))
      .slice(0, Math.max(0, edgeRoom - spentEdges))),
  };
  let next = addInk(addEdges(addNodes(doc, created.nodes), created.edges), pastedInk);
  // Only what actually landed can be pointed at; a point cut down to nothing by the cap is dropped,
  // and past the file's own cap the rest are left out rather than the oldest pushed off.
  if (instantiated.openPoints?.length) {
    const keptEdgeIds = new Set(created.edges.map((e) => e.id));
    // What landed includes the rooms of the shapes that did.
    const landedNodeIds = new Set(keptNodeIds);
    for (const node of created.nodes) collectInsideIds(node, landedNodeIds, keptEdgeIds);
    const room = Math.max(0, LIMITS.maxOpenPoints - (doc.openPoints?.length ?? 0));
    const landed: OpenPoint[] = [];
    for (const point of instantiated.openPoints) {
      if (landed.length >= room) break;
      const targets = point.targets.filter((t) => (t.kind === 'node' ? landedNodeIds.has(t.id) : keptEdgeIds.has(t.id)));
      if (targets.length > 0) landed.push(targets.length === point.targets.length ? point : { ...point, targets });
    }
    if (landed.length > 0) next = { ...next, openPoints: [...next.openPoints, ...landed] };
  }
  // What each original id became, for the shapes and connectors that landed: a caller carrying
  // more than the fragment holds (a whole document's flows) re-points it with these.
  const landedNodes = new Set(created.nodes.map((n) => n.id));
  const landedEdges = new Set(created.edges.map((e) => e.id));
  return {
    doc: next,
    nodeIds: created.nodes.map((n) => n.id),
    edgeIds: created.edges.map((e) => e.id),
    inkIds: pastedInk.map((stroke) => stroke.id),
    nestedFlows: spentFlows,
    truncated,
    tooDeep,
    renamed: {
      nodes: new Map([...instantiated.renamed.nodes].filter(([, id]) => landedNodes.has(id))),
      edges: new Map([...instantiated.renamed.edges].filter(([, id]) => landedEdges.has(id))),
      flows: instantiated.renamed.flows,
    },
  };
}

/**
 * Adds all of `source` (another whole document, such as a starter) to `doc`, shifted by `offset`:
 * a paste of every shape and connector, then its flows, re-pointed at the copies. A step whose
 * connector didn't land (the file's caps) is dropped, a flow left with no steps is dropped, and
 * flows stop at `LIMITS.maxFlows`.
 */
export function pasteDocument(
  doc: DraftDocument,
  source: Pick<DraftDocument, 'nodes' | 'edges' | 'flows' | 'openPoints' | 'ink'>,
  offset: { x: number; y: number },
  used?: PasteUsage,
): ReturnType<typeof pasteFragment> & { flowIds: string[] } {
  const fragment = extractFragment(source as DraftDocument, source.nodes.map((n) => n.id));
  const current = pasteUsage(doc, used);
  const pasted = pasteFragment(doc, { ...fragment, ink: source.ink }, offset, { ...current, depth: used?.depth });
  const { nodes, edges } = pasted.renamed;
  const flowIds = new Map<string, string>();
  for (const flow of source.flows) flowIds.set(flow.id, createId('f'));
  const room = Math.max(0, LIMITS.maxFlows - current.flows - pasted.nestedFlows);
  const flows: DraftFlow[] = [];
  for (const flow of source.flows) {
    if (flows.length >= room) break;
    const steps: DraftFlowStep[] = [];
    for (const step of flow.steps) {
      const edgeId = step.edgeId ? edges.get(step.edgeId) : undefined;
      if (step.edgeId && !edgeId) continue;
      const next: DraftFlowStep = { ...step, id: createId('fs') };
      if (edgeId) next.edgeId = edgeId;
      // Only what landed: an empty list is dropped, as a file read back drops it (`validate.ts`).
      if (step.extraEdgeIds) {
        const extra = step.extraEdgeIds.flatMap((id) => edges.get(id) ?? []);
        if (extra.length > 0) next.extraEdgeIds = extra;
        else delete next.extraEdgeIds;
      }
      if (step.extraNodeIds) {
        const extra = step.extraNodeIds.flatMap((id) => nodes.get(id) ?? []);
        if (extra.length > 0) next.extraNodeIds = extra;
        else delete next.extraNodeIds;
      }
      // What it takes down, where that landed; one that was not copied is not taken down.
      if (step.down) {
        const down = step.down.flatMap((id) => nodes.get(id) ?? []);
        if (down.length > 0) next.down = down;
        else delete next.down;
      }
      // The shape it goes inside, where that landed; and the flow told in there, which was copied
      // with the shape under a new id.
      if (step.enter) {
        const entered = nodes.get(step.enter.nodeId);
        if (entered) next.enter = copiedEnter(step.enter, entered, pasted.renamed.flows ?? new Map());
        else delete next.enter;
      }
      // The picture it shows is of the same shapes, now `offset` away.
      if (step.frame) {
        const frame = cleanStepFrame({ ...step.frame, x: step.frame.x + offset.x, y: step.frame.y + offset.y });
        if (frame) next.frame = frame;
        else delete next.frame;
      }
      if (!stepShowsSomething(next) && !stepIsOnlyWords(step)) continue;
      // A step's camera looks at the same shapes, now `offset` away, and stays within the coordinate
      // limit as a load keeps it (unclamped, one beside the edge was moved by the next open).
      if (step.viewport) {
        next.viewport = {
          ...step.viewport,
          x: clamp(step.viewport.x - offset.x * step.viewport.zoom, -LIMITS.maxCoordinate, LIMITS.maxCoordinate),
          y: clamp(step.viewport.y - offset.y * step.viewport.zoom, -LIMITS.maxCoordinate, LIMITS.maxCoordinate),
        };
      }
      steps.push(next);
    }
    if (steps.length === 0) continue;
    const next: DraftFlow = { ...flow, id: flowIds.get(flow.id)!, steps };
    if (flow.variantOf) {
      const variantOf = flowIds.get(flow.variantOf);
      if (variantOf) next.variantOf = variantOf;
      else delete next.variantOf;
    }
    flows.push(next);
  }
  // A variant whose main flow was cut by the cap would name a flow that isn't there.
  const kept = new Set(flows.map((f) => f.id));
  for (const flow of flows) if (flow.variantOf && !kept.has(flow.variantOf)) delete flow.variantOf;
  return {
    ...pasted,
    doc: flows.length > 0 ? { ...pasted.doc, flows: [...pasted.doc.flows, ...flows] } : pasted.doc,
    flowIds: flows.map((f) => f.id),
  };
}

/* ---------------------------------------------------------------- z-order -- */

/** Whether every node in `set` is already in front of (or, with `back`, behind) all the others —
 *  where pressing again would keep climbing `z` with nothing visible changing, one undo step a press. */
function alreadyOutermost(doc: DraftDocument, set: ReadonlySet<string>, back: boolean): boolean {
  let others = back ? Infinity : -Infinity;
  for (const n of doc.nodes) if (!set.has(n.id)) others = back ? Math.min(others, n.z) : Math.max(others, n.z);
  return doc.nodes.every((n) => !set.has(n.id) || (back ? n.z < others : n.z > others));
}

export function bringForward(doc: DraftDocument, ids: Iterable<string>): DraftDocument {
  const set = new Set(ids);
  if (alreadyOutermost(doc, set, false)) return doc;
  const max = doc.nodes.reduce((m, n) => Math.max(m, n.z), 0);
  let changed = false;
  const nodes = doc.nodes.map((n) => {
    if (!set.has(n.id)) return n;
    changed = true;
    return { ...n, z: Math.min(max + 1, n.z + 1) };
  });
  return changed ? withNodes(doc, nodes) : doc;
}

export function sendBackward(doc: DraftDocument, ids: Iterable<string>): DraftDocument {
  const set = new Set(ids);
  if (alreadyOutermost(doc, set, true)) return doc;
  const min = doc.nodes.reduce((m, n) => Math.min(m, n.z), 0);
  let changed = false;
  const nodes = doc.nodes.map((n) => {
    if (!set.has(n.id)) return n;
    changed = true;
    return { ...n, z: Math.max(min - 1, n.z - 1) };
  });
  return changed ? withNodes(doc, nodes) : doc;
}

export function bringToFront(doc: DraftDocument, ids: Iterable<string>): DraftDocument {
  const set = new Set(ids);
  if (alreadyOutermost(doc, set, false)) return doc;
  const max = doc.nodes.reduce((m, n) => Math.max(m, n.z), 0);
  let changed = false;
  const nodes = doc.nodes.map((n) => {
    if (!set.has(n.id)) return n;
    changed = true;
    return { ...n, z: max + 1 };
  });
  return changed ? withNodes(doc, nodes) : doc;
}

export function sendToBack(doc: DraftDocument, ids: Iterable<string>): DraftDocument {
  const set = new Set(ids);
  if (alreadyOutermost(doc, set, true)) return doc;
  const min = doc.nodes.reduce((m, n) => Math.min(m, n.z), 0);
  let changed = false;
  const nodes = doc.nodes.map((n) => {
    if (!set.has(n.id)) return n;
    changed = true;
    return { ...n, z: min - 1 };
  });
  return changed ? withNodes(doc, nodes) : doc;
}

/* -------------------------------------------------------------- alignment -- */

export type AlignEdge = 'left' | 'right' | 'top' | 'bottom' | 'centerX' | 'centerY';

/** Where a shape sits on the line an alignment is made along. */
function alignLine(node: DraftNode, edge: AlignEdge): number {
  switch (edge) {
    case 'left':
      return node.x;
    case 'right':
      return node.x + node.width;
    case 'top':
      return node.y;
    case 'bottom':
      return node.y + node.height;
    case 'centerX':
      return node.x + node.width / 2;
    case 'centerY':
      return node.y + node.height / 2;
  }
}

/**
 * Whether the position-locked shapes among `nodes` sit on different lines for this alignment: two
 * locked shapes with different left edges cannot both be the left edge to align to, and neither may
 * move. Half a unit apart still counts as one line.
 */
export function alignConflict(nodes: readonly DraftNode[], edge: AlignEdge): boolean {
  let line: number | undefined;
  for (const node of nodes) {
    if (!isHeld(node)) continue;
    const at = alignLine(node, edge);
    if (line === undefined) line = at;
    else if (Math.abs(at - line) > 0.5) return true;
  }
  return false;
}

export function alignNodes(
  doc: DraftDocument,
  ids: Iterable<string>,
  edge: AlignEdge,
): DraftDocument {
  const set = new Set(ids);
  const targets = doc.nodes.filter((n) => set.has(n.id));
  if (targets.length < 2) return doc;

  // Position-locked shapes are what the rest line up against: they cannot move to meet a line
  // worked out from everything, so the line is theirs. Locked shapes on different lines leave no
  // line to move to, and nothing moves (`alignConflict`).
  const locked = targets.filter(isHeld);
  if (locked.length === targets.length || alignConflict(targets, edge)) return doc;
  const references = locked.length > 0 ? locked : targets;

  const lefts = references.map((n) => n.x);
  const rights = references.map((n) => n.x + n.width);
  const tops = references.map((n) => n.y);
  const bottoms = references.map((n) => n.y + n.height);

  const positions = new Map<string, { x: number; y: number }>();
  for (const node of targets) {
    let { x, y } = node;
    switch (edge) {
      case 'left':
        x = Math.min(...lefts);
        break;
      case 'right':
        x = Math.max(...rights) - node.width;
        break;
      case 'top':
        y = Math.min(...tops);
        break;
      case 'bottom':
        y = Math.max(...bottoms) - node.height;
        break;
      case 'centerX':
        x = (Math.min(...lefts) + Math.max(...rights)) / 2 - node.width / 2;
        break;
      case 'centerY':
        y = (Math.min(...tops) + Math.max(...bottoms)) / 2 - node.height / 2;
        break;
    }
    positions.set(node.id, { x, y });
  }
  return moveNodes(doc, positions);
}

export function distributeNodes(
  doc: DraftDocument,
  ids: Iterable<string>,
  axis: 'x' | 'y',
): DraftDocument {
  const set = new Set(ids);
  const targets = doc.nodes.filter((n) => set.has(n.id));
  if (targets.length < 3) return doc;

  const size = (n: DraftNode) => (axis === 'x' ? n.width : n.height);
  const start = (n: DraftNode) => (axis === 'x' ? n.x : n.y);
  const sorted = [...targets].sort((a, b) => start(a) - start(b));

  const positions = new Map<string, { x: number; y: number }>();
  const place = (node: DraftNode, at: number) => positions.set(node.id, axis === 'x' ? { x: at, y: node.y } : { x: node.x, y: at });

  if (sorted.some(isHeld)) {
    // Position-locked shapes stay, so they are anchors the way the two ends always were: the free
    // shapes between each pair of anchors are spaced evenly in the room that pair leaves. Order is
    // kept. A stretch too small for what lies in it would have to overlap a locked shape or pass
    // it, and then nothing moves at all (`distributeBlocked`).
    if (distributeBlocked(sorted, axis)) return doc;
    let from = 0;
    for (let to = 1; to < sorted.length; to += 1) {
      if (to !== sorted.length - 1 && !isHeld(sorted[to]!)) continue;
      const between = sorted.slice(from + 1, to);
      if (between.length > 0) {
        const open = start(sorted[to]!) - (start(sorted[from]!) + size(sorted[from]!));
        const gap = (open - between.reduce((sum, n) => sum + size(n), 0)) / (between.length + 1);
        let cursor = start(sorted[from]!) + size(sorted[from]!) + gap;
        for (const node of between) {
          place(node, cursor);
          cursor += size(node) + gap;
        }
      }
      from = to;
    }
    return moveNodes(doc, positions);
  }

  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const span = start(last) + size(last) - start(first);
  const occupied = sorted.reduce((sum, n) => sum + size(n), 0);
  const gap = (span - occupied) / (sorted.length - 1);

  let cursor = start(first);
  for (const node of sorted) {
    place(node, cursor);
    cursor += size(node) + gap;
  }
  return moveNodes(doc, positions);
}

/**
 * Whether spacing `nodes` evenly along `axis` cannot be done around the position-locked ones: some
 * stretch between two anchors (a locked shape, or either end) is too small for the free shapes in
 * it. `false` with no locked shape among them, where the ends are the only anchors and Distribute
 * spaces as it always has.
 */
export function distributeBlocked(nodes: readonly DraftNode[], axis: 'x' | 'y'): boolean {
  if (nodes.length < 3 || !nodes.some(isHeld)) return false;
  const size = (n: DraftNode) => (axis === 'x' ? n.width : n.height);
  const start = (n: DraftNode) => (axis === 'x' ? n.x : n.y);
  const sorted = [...nodes].sort((a, b) => start(a) - start(b));
  let from = 0;
  let free = 0;
  for (let to = 1; to < sorted.length; to += 1) {
    if (to !== sorted.length - 1 && !isHeld(sorted[to]!)) {
      free += size(sorted[to]!);
      continue;
    }
    if (free > 0 && start(sorted[to]!) - (start(sorted[from]!) + size(sorted[from]!)) < free) return true;
    from = to;
    free = 0;
  }
  return false;
}

/**
 * Same width / Same height: every shape in `ids` takes the largest width (or height) among them —
 * the largest, so no shape's text is squeezed below what it needs. Each keeps its top-left corner.
 * A Junction stays round and is left out, and a boundary is never sized below the shapes it holds
 * (it only ever grows here).
 */
/**
 * The shapes Same width / Same height resize among `selected`: never a Junction (a fixed dot), and
 * boundaries only when nothing but boundaries is selected. A boundary is a frame around shapes, so
 * ⌘A then Same height must not make every shape as tall as the boundary that holds them.
 */
export function sizeMatchTargets<T extends Pick<DraftNode, 'type'>>(selected: readonly T[]): T[] {
  // Nor a sequence, which is the size of what it holds.
  const sized = selected.filter((node) => node.type !== 'ellipse' && node.type !== 'sequence');
  const shapes = sized.filter((node) => node.type !== 'group');
  return shapes.length > 0 ? shapes : sized;
}

export function matchNodeSizes(
  doc: DraftDocument,
  ids: Iterable<string>,
  dimension: 'width' | 'height',
): DraftDocument {
  const set = new Set(ids);
  const targets = sizeMatchTargets(doc.nodes.filter((n) => set.has(n.id)));
  if (targets.length < 2) return doc;
  const resized = new Set(targets.map((n) => n.id));
  const size = Math.max(...targets.map((n) => n[dimension]));
  let changed = false;
  const nodes = doc.nodes.map((node) => {
    // A position-locked shape still counts toward the size the rest take; it keeps its own.
    if (!resized.has(node.id) || node[dimension] === size || isHeld(node)) return node;
    const max = maxSizeFor(node.type)?.[dimension] ?? Infinity;
    const next = Math.min(size, max);
    if (next === node[dimension]) return node;
    changed = true;
    return { ...node, [dimension]: next };
  });
  return changed ? withNodes(doc, nodes) : doc;
}

/* ----------------------------------------------------------- attachments --- */

function withAttachments(doc: DraftDocument, hostId: string, attachments: Attachment[]): DraftDocument {
  let changed = false;
  const nodes = doc.nodes.map((node) => {
    if (node.id !== hostId) return node;
    changed = true;
    return attachments.length > 0 ? { ...node, attachments } : withoutAttachmentsField(node);
  });
  return changed ? withNodes(doc, nodes) : doc;
}

function withoutAttachmentsField(node: DraftNode): DraftNode {
  if (!node.attachments) return node;
  const { attachments: _dropped, ...rest } = node;
  return rest;
}

/** Whether a node or connector can take one more attachment. */
export function hasAttachmentRoom(host: { attachments?: readonly Attachment[] }, kind: 'node' | 'edge'): boolean {
  const cap = kind === 'node' ? LIMITS.maxAttachmentsPerNode : LIMITS.maxAttachmentsPerEdge;
  return (host.attachments?.length ?? 0) < cap;
}

/** Folds an attachment onto a host node. `insertIndex` defaults to the end. */
export function attachToNode(
  doc: DraftDocument,
  hostId: string,
  attachment: Attachment,
  insertIndex?: number,
): DraftDocument {
  const host = doc.nodes.find((n) => n.id === hostId);
  if (!host) return doc;
  const existing = host.attachments ?? [];
  // Full is a refusal, never a trim: slicing after the insert would silently push an existing
  // attachment (or the new one) off the end.
  if (existing.length >= LIMITS.maxAttachmentsPerNode) return doc;
  const capped = clamp(insertIndex ?? existing.length, 0, existing.length);
  const next = [...existing.slice(0, capped), attachment, ...existing.slice(capped)];
  return withAttachments(doc, hostId, next);
}

/**
 * Removes an attachment and materializes it back into a real, freestanding
 * node — placed deterministically beside the host, never at its old canvas
 * position (an attachment has none once it is folded in).
 */
export function detachFromNode(
  doc: DraftDocument,
  hostId: string,
  attachmentId: string,
): { doc: DraftDocument; extractedNode: DraftNode | null } {
  const host = doc.nodes.find((n) => n.id === hostId);
  const attachment = host?.attachments?.find((a) => a.id === attachmentId);
  if (!host || !attachment) return { doc, extractedNode: null };

  const size = sizeForDetach(attachment);
  let x = host.x + host.width + 32;
  let y = host.y;
  if (x + size.width > LIMITS.maxCoordinate) {
    x = host.x;
    y = host.y + host.height + 32;
  }

  const extractedNode: DraftNode = {
    id: createId('n'),
    type: attachment.type,
    x: clampCoord(x),
    y: clampCoord(y),
    width: clampSize(size.width),
    height: clampSize(size.height),
    z: host.z,
  };
  if (attachment.text !== undefined) extractedNode.text = attachment.text;
  if (attachment.accent) extractedNode.accent = attachment.accent;
  if (attachment.noteKind) extractedNode.noteKind = attachment.noteKind;
  if (attachment.language) extractedNode.language = attachment.language;
  if (attachment.code !== undefined) extractedNode.code = attachment.code;

  const remaining = (host.attachments ?? []).filter((a) => a.id !== attachmentId);
  const next = addNodes(withAttachments(doc, hostId, remaining), [extractedNode]);
  return { doc: next, extractedNode };
}

export function updateAttachment(
  doc: DraftDocument,
  hostId: string,
  attachmentId: string,
  patch: Partial<Omit<Attachment, 'id'>>,
): DraftDocument {
  const host = doc.nodes.find((n) => n.id === hostId);
  if (!host?.attachments) return doc;
  const cleaned = cleanTextFields(patch).patch;
  let changed = false;
  const next = host.attachments.map((a) => {
    if (a.id !== attachmentId) return a;
    const patched = applyPatch<Attachment>(a, cleaned);
    if (sameFields(patched, a)) return a;
    changed = true;
    return patched;
  });
  return changed ? withAttachments(doc, hostId, next) : doc;
}

export function removeAttachment(doc: DraftDocument, hostId: string, attachmentId: string): DraftDocument {
  const host = doc.nodes.find((n) => n.id === hostId);
  if (!host?.attachments) return doc;
  const next = host.attachments.filter((a) => a.id !== attachmentId);
  return next.length === host.attachments.length ? doc : withAttachments(doc, hostId, next);
}

export function reorderAttachment(
  doc: DraftDocument,
  hostId: string,
  attachmentId: string,
  direction: -1 | 1,
): DraftDocument {
  const host = doc.nodes.find((n) => n.id === hostId);
  if (!host?.attachments) return doc;
  const index = host.attachments.findIndex((a) => a.id === attachmentId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= host.attachments.length) return doc;
  const next = [...host.attachments];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return withAttachments(doc, hostId, next);
}

/* ------------------------------------------------------- edge attachments --- */

function withEdgeAttachments(doc: DraftDocument, edgeId: string, attachments: Attachment[]): DraftDocument {
  let changed = false;
  const edges = doc.edges.map((edge) => {
    if (edge.id !== edgeId) return edge;
    changed = true;
    return attachments.length > 0 ? { ...edge, attachments } : withoutEdgeAttachmentsField(edge);
  });
  return changed ? withEdges(doc, edges) : doc;
}

function withoutEdgeAttachmentsField(edge: DraftEdge): DraftEdge {
  if (!edge.attachments) return edge;
  const { attachments: _dropped, ...rest } = edge;
  return rest;
}

/** Folds an attachment onto a connector. Mirrors `attachToNode` — see its own comment for why an
 *  edge attachment is the same `Attachment` type, not a parallel one. */
export function attachToEdge(doc: DraftDocument, edgeId: string, attachment: Attachment): DraftDocument {
  const edge = doc.edges.find((e) => e.id === edgeId);
  if (!edge) return doc;
  const existing = edge.attachments ?? [];
  if (existing.length >= LIMITS.maxAttachmentsPerEdge) return doc;
  return withEdgeAttachments(doc, edgeId, [...existing, attachment]);
}

export function updateEdgeAttachment(
  doc: DraftDocument,
  edgeId: string,
  attachmentId: string,
  patch: Partial<Omit<Attachment, 'id'>>,
): DraftDocument {
  const edge = doc.edges.find((e) => e.id === edgeId);
  if (!edge?.attachments) return doc;
  const cleaned = cleanTextFields(patch).patch;
  let changed = false;
  const next = edge.attachments.map((a) => {
    if (a.id !== attachmentId) return a;
    const patched = applyPatch<Attachment>(a, cleaned);
    if (sameFields(patched, a)) return a;
    changed = true;
    return patched;
  });
  return changed ? withEdgeAttachments(doc, edgeId, next) : doc;
}

export function removeEdgeAttachment(doc: DraftDocument, edgeId: string, attachmentId: string): DraftDocument {
  const edge = doc.edges.find((e) => e.id === edgeId);
  if (!edge?.attachments) return doc;
  const next = edge.attachments.filter((a) => a.id !== attachmentId);
  return next.length === edge.attachments.length ? doc : withEdgeAttachments(doc, edgeId, next);
}

/** Mirrors `reorderAttachment` — see its own comment for why an edge attachment shares the node
 *  version's exact logic, just against `edge.attachments`/`withEdgeAttachments`. */
export function reorderEdgeAttachment(
  doc: DraftDocument,
  edgeId: string,
  attachmentId: string,
  direction: -1 | 1,
): DraftDocument {
  const edge = doc.edges.find((e) => e.id === edgeId);
  if (!edge?.attachments) return doc;
  const index = edge.attachments.findIndex((a) => a.id === attachmentId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= edge.attachments.length) return doc;
  const next = [...edge.attachments];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return withEdgeAttachments(doc, edgeId, next);
}

/**
 * Removes an attachment and materializes it back into a real, freestanding node — mirrors
 * `detachFromNode`'s shape and field-copy logic exactly, but placement differs: an edge has no
 * single host rect to sit "beside," so this uses the midpoint between the source and target
 * nodes' own rect centers instead, offset up slightly off the line. Deliberately not
 * `routeBetween`'s live label point — pulling the full routing engine (anchors, lanes, obstacle
 * avoidance) into a pure document op for a one-time placement heuristic isn't worth the coupling.
 */
export function detachFromEdge(
  doc: DraftDocument,
  edgeId: string,
  attachmentId: string,
): { doc: DraftDocument; extractedNode: DraftNode | null } {
  const edge = doc.edges.find((e) => e.id === edgeId);
  const attachment = edge?.attachments?.find((a) => a.id === attachmentId);
  const source = edge ? doc.nodes.find((n) => n.id === edge.source) : undefined;
  const target = edge ? doc.nodes.find((n) => n.id === edge.target) : undefined;
  if (!edge || !attachment || !source || !target) return { doc, extractedNode: null };

  const size = sizeForDetach(attachment);
  const midX = (source.x + source.width / 2 + target.x + target.width / 2) / 2;
  const midY = (source.y + source.height / 2 + target.y + target.height / 2) / 2;
  const x = midX - size.width / 2;
  const y = midY - size.height / 2 - 60;

  const extractedNode: DraftNode = {
    id: createId('n'),
    type: attachment.type,
    x: clampCoord(x),
    y: clampCoord(y),
    width: clampSize(size.width),
    height: clampSize(size.height),
    z: Math.max(source.z, target.z),
  };
  if (attachment.text !== undefined) extractedNode.text = attachment.text;
  if (attachment.accent) extractedNode.accent = attachment.accent;
  if (attachment.noteKind) extractedNode.noteKind = attachment.noteKind;
  if (attachment.language) extractedNode.language = attachment.language;
  if (attachment.code !== undefined) extractedNode.code = attachment.code;

  const remaining = edge.attachments!.filter((a) => a.id !== attachmentId);
  const next = addNodes(withEdgeAttachments(doc, edgeId, remaining), [extractedNode]);
  return { doc: next, extractedNode };
}

/** Spacing between a generated companion node (a DLQ, a consumer) and the node that spawned it —
 *  the same value `detachFromNode`'s own unconditional offset already uses. Exported so a caller
 *  that needs a *larger* gap (e.g. to fit a connector's own caption text — see
 *  `continuation/materialize.ts`'s `gapForCaption`) has a floor to widen from, rather than a second,
 *  independently-drifting magic number. */
export const COMPANION_GAP = 32;

export function rectsOverlap(a: Bounds, b: Bounds): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/** Whether `inner` fits entirely within `outer` — a companion that fits inside its host's own
 *  boundary stays there rather than implying it left. Shared by placement (which boundary-contained
 *  candidates to prefer) and by whoever assigns the resulting node's `parentId`. */
export function containsRect(
  outer: Pick<DraftNode, 'x' | 'y' | 'width' | 'height'>,
  inner: Bounds,
): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/**
 * The boundary a node drawn at `rect` belongs to: `parentId`, when that boundary exists in `doc` and
 * the rect fits entirely inside it — otherwise none. A node visibly inside a boundary but not a member
 * would stay behind when the boundary is dragged and be orphaned when it's deleted; one poking out
 * would *mean* membership it visibly isn't.
 */
export function enclosingParentId(doc: DraftDocument, parentId: string | undefined, rect: Bounds): string | undefined {
  if (!parentId) return undefined;
  const parent = doc.nodes.find((n) => n.id === parentId);
  return parent?.type === 'group' && containsRect(parent, rect) ? parent.id : undefined;
}

/**
 * Which way a search for a companion's spot looks first. `'right'` and `'below'` are the two
 * directions every command has always used, and their candidate lists are unchanged; `'left'` and
 * `'above'` mirror them, for a continuation that follows a flow already running that way
 * (`continuation/composition.ts`). Both of those fall back to the `'right'` list, in order, when
 * everything their way is taken — a fixed alternative, not a search for the nearest free spot.
 */
export type CompanionDirection = 'right' | 'below' | 'left' | 'above';

export interface PlaceNearOptions {
  /** Try this primary direction's candidate first (default `'right'`, today's only behaviour). */
  direction?: CompanionDirection;
  /** When given, candidates that land fully inside this boundary are tried before ones that
   *  don't — a companion prefers to stay inside its host's boundary when there is room, without
   *  ever being forced there (its own boundary is never an obstacle; see `tryPlaceNear`). */
  parent?: Pick<DraftNode, 'x' | 'y' | 'width' | 'height'>;
  /**
   * Rects a candidate should stay off when it can — the connectors already drawn through this
   * stretch of canvas and their captions (`edges/clearance.ts`). **Never blocking:** a candidate
   * that hits one of these is only ranked behind a candidate that hits none, and is still chosen
   * when it is the best one clear of actual nodes. A node landing on a line is untidy; not
   * offering the node at all is worse, and `tryPlaceNear` returning `undefined` is how a
   * suggestion disappears.
   */
  avoid?: readonly Bounds[];
  /**
   * Level the connector the new node will be joined to the host by: a candidate to the right is set
   * at the height that puts the two ends of that line on one level, and one below at the x that
   * puts them one over the other — instead of top-to-top and left-to-left, which jogs the line
   * whenever the two shapes' anchors are not at their boxes' centres (a Queue's anchor is its tube,
   * a Data Store's its glyph). Without it, the candidates are exactly the fixed offsets they always
   * were: `addConsumer` and `addDeadLetterQueue` want those, since `horizontalAnchorsFor` pins their
   * connector only between shapes at the same `y`.
   */
  align?: PlaceAlignment;
}

/** Where each end of a left/right connector meets its shape, down from the shape's own top — see
 *  `anchorOffsetY`. Only the vertical offsets are needed: a top/bottom connector meets every shape at
 *  the middle of its width. */
export interface PlaceAlignment {
  host: number;
  self: number;
}

/**
 * How far down a shape a left/right connector meets it: the middle of its anchor band — a Queue's
 * tube, a Data Store's glyph, a person (`anchorBandOf`) — or of its height when the whole side is the anchor.
 * What `edges/routing.ts` resolves a centred (offset `0.5`) left or right anchor to, minus the top.
 */
export function anchorOffsetY(shape: Pick<DraftNode, 'type' | 'width' | 'height'> & Parameters<typeof bandWords>[0]): number {
  const band = anchorBandOf({ ...bandWords(shape), type: shape.type, x: 0, y: 0, width: shape.width, height: shape.height });
  return band ? (band.top + band.bottom) / 2 : shape.height / 2;
}

/** What a shape that grows leaves between itself and its boundary's title. */
const TITLE_AIR = 8;

/**
 * A part of the architecture whose box was changed by what was said about it — a name, a
 * description, its kind, another sort of shape — with its connection points where they were: its
 * left and right ones at the same height, its top and bottom ones over the same middle.
 *
 * Its box grew down and to the right, or was swapped for another round its own middle, and neither
 * keeps an arrow where it was. A description on a Service took every level arrow into it 15 px down
 * or more; a Service made an API took them 18 px up. An arrow that ran straight came out stepped, or
 * off the middle of what it points at, by an edit that had nothing to do with it.
 *
 * It never grows up over its boundary's title: from there on it grows down, as it always did.
 */
export function onItsLevel(doc: DraftDocument, was: DraftNode | undefined): DraftDocument {
  const node = was && isArchitecture(was) ? doc.nodes.find((entry) => entry.id === was.id) : undefined;
  if (!was || !node || !isArchitecture(node) || (node.width === was.width && node.height === was.height)) return doc;
  const dx = Math.round(was.x + was.width / 2 - node.x - node.width / 2);
  const level = Math.round(was.y + anchorOffsetY(was) - node.y - anchorOffsetY(node));
  const boundary = level < 0 && node.parentId ? doc.nodes.find((entry) => entry.id === node.parentId) : undefined;
  const dy = boundary ? Math.max(level, Math.min(0, Math.ceil(boundary.y + BOUNDARY_HEADER_BAND + TITLE_AIR - node.y))) : level;
  return dx === 0 && dy === 0 ? doc : updateNode(doc, node.id, { x: node.x + dx, y: node.y + dy });
}

/**
 * A small, bounded search for where a generated companion node should land near `host` — never
 * stacked on top of an unrelated node it happens to fall on. Tries a short, fixed list of
 * candidate offsets (right, below, below-right, above-right, further below) and returns the first
 * whose rect doesn't overlap any existing node, or `undefined` when every candidate collides (a
 * genuinely crowded corner of the diagram). A boundary (`group`) is never treated as an obstacle —
 * landing inside one is normal, not a collision, the same rule node-drag-to-attach detection
 * already applies for the same reason. This is deliberately not a general free-space solver: the
 * candidate list is fixed and ordered, so the same inputs always resolve to the same choice.
 *
 * `placeNear` is the forgiving wrapper every *committed* companion uses; this is for a caller that
 * would rather show nothing than something on top of the user's content — a preview.
 */
export function tryPlaceNear(
  doc: DraftDocument,
  host: Pick<DraftNode, 'id' | 'x' | 'y' | 'width' | 'height'>,
  size: { width: number; height: number },
  gap: number = COMPANION_GAP,
  options: PlaceNearOptions = {},
): { x: number; y: number } | undefined {
  const obstacles = doc.nodes.filter((n) => n.id !== host.id && n.type !== 'group');
  // A boundary the host isn't in counts as an obstacle too: a node set down inside one (or across
  // its edge) looks like a member while not being one, and stays behind when the boundary moves.
  const foreignBoundaries = doc.nodes.filter(
    (n) => n.type === 'group' && n.id !== host.id && n !== options.parent && !containsRect(n, host),
  );
  const candidates = candidatesFor(host, size, gap, options);
  const chosen = candidates.find(
    (rect) => !obstacles.some((n) => rectsOverlap(rect, n)) && !foreignBoundaries.some((n) => rectsOverlap(rect, n)),
  );
  if (!chosen) return undefined;
  return clampCompanion(chosen, host, size);
}

/** How far from a shape a new one lands that an arrow is likely to join to it: room for the arrow with
 *  its words on it. A UX choice, not a rule. */
export const NEW_NEIGHBOUR_GAP = 120;

/**
 * Where a shape made without a gesture goes: by its key, from the palette, from the toolbar. The
 * top-left of `shape`.
 *
 * Under the pointer when it is over the canvas, near the one selected shape (`host`) when it is not,
 * and in the middle of the view otherwise. Wherever that is, a shape already there is not covered:
 * the new one goes beside it (`placeNear`).
 *
 * Under the pointer, pressing a shape's key again without moving the mouse once put each new shape
 * exactly on the one before. The middle used to be taken as it was, too: a diagram is opened with
 * its content fitted to the view, so the middle is where a shape most likely already is, and the
 * first "Add" from the palette, before the mouse had moved over the canvas, landed on top of it.
 *
 * Beside another part of the architecture it stands on one level with it, and far enough off for an
 * arrow between them to say something: a Service and then a Queue, by their keys, stood 32 px apart,
 * and the arrow drawn next was too short for its words.
 */
export function placeNewShape(
  doc: DraftDocument,
  shape: { width: number; height: number } & Partial<Pick<DraftNode, 'type'>>,
  where: { pointer?: { x: number; y: number }; host?: DraftNode; middle: { x: number; y: number } },
): { x: number; y: number } {
  const size = { width: shape.width, height: shape.height };
  const beside = (host: DraftNode): { x: number; y: number } => {
    const { type } = shape;
    if (!type || !isArchitecture({ type }) || !isArchitecture(host)) return placeNear(doc, host, size);
    const at = placeNear(doc, host, size, NEW_NEIGHBOUR_GAP, {
      parent: doc.nodes.find((node) => node.id === host.parentId),
      align: { host: anchorOffsetY(host), self: anchorOffsetY({ ...shape, type }) },
    });
    // The middle of a tube is on a part of a pixel, and each step along a row rounds it: a Service, a
    // Queue and a Service left the second Service a pixel lower than the first.
    const twin = doc.nodes.find((node) => node.type === type && node.height === size.height && Math.abs(node.y - at.y) < 2);
    return twin ? { x: at.x, y: twin.y } : at;
  };
  if (!where.pointer && where.host) return beside(where.host);
  const centre = where.pointer ?? where.middle;
  const spot = { x: centre.x - size.width / 2, y: centre.y - size.height / 2 };
  // A Boundary is not in the way: a shape put down inside one is the usual thing to do.
  const covered = doc.nodes.find((node) => node.type !== 'group' && rectsOverlap(node, { ...spot, ...size }));
  return covered ? beside(covered) : spot;
}

/**
 * `tryPlaceNear`, but if every candidate collides it falls back to the first candidate for the
 * requested direction anyway, same as `detachFromNode` always has, just having tried a few smarter
 * positions first.
 */
export function placeNear(
  doc: DraftDocument,
  host: Pick<DraftNode, 'id' | 'x' | 'y' | 'width' | 'height'>,
  size: { width: number; height: number },
  gap: number = COMPANION_GAP,
  options: PlaceNearOptions = {},
): { x: number; y: number } {
  return (
    tryPlaceNear(doc, host, size, gap, options) ??
    clampCompanion(companionCandidates(host, size, gap, options.direction, options.align)[0]!, host, size)
  );
}

/**
 * Every candidate a search tries, best first: the requested direction's list, ordered by
 * `orderCandidates`, then — for `'left'` and `'above'` only — the ordinary `'right'` list, ordered
 * the same way, as a fixed alternative when everything the flow's way is taken. Each list is ordered
 * on its own, so a right-hand spot is never preferred to a left-hand one merely for being off a line.
 */
function candidatesFor(
  host: Pick<DraftNode, 'x' | 'y' | 'width' | 'height'>,
  size: { width: number; height: number },
  gap: number,
  options: PlaceNearOptions,
): Bounds[] {
  const own = orderCandidates(companionCandidates(host, size, gap, options.direction, options.align), options.parent, options.avoid);
  if (options.direction !== 'left' && options.direction !== 'above') return own;
  const seen = new Set(own.map((c) => `${c.x},${c.y}`));
  const ordinary = companionCandidates(host, size, gap, 'right', options.align).filter((c) => !seen.has(`${c.x},${c.y}`));
  return [...own, ...orderCandidates(ordinary, options.parent, options.avoid)];
}

/**
 * The candidate list, best first. Two preferences, in strict order of importance:
 *
 * 1. **Where it sits against the host's boundary** — membership is meaning, and a companion that
 *    leaves the boundary says something the diagram didn't. Fully inside is best (it becomes a
 *    member); fully outside is clean (it is visibly not one); a candidate that crosses the
 *    boundary's edge is worst, since it looks like a member while not being one and stays behind
 *    when the boundary moves. That last ranking applies even when no candidate fits inside.
 * 2. **Staying off the connectors already drawn here** (and a boundary's title row) — cosmetic, so
 *    it only ever reorders candidates that agree on the first question.
 *
 * Stable within each group, so with neither preference in play the order is exactly the authored
 * one. Neither preference can reject a candidate: that is `tryPlaceNear`'s own obstacle test.
 */
function orderCandidates(
  candidates: Bounds[],
  parent?: Pick<DraftNode, 'x' | 'y' | 'width' | 'height'>,
  avoid?: readonly Bounds[],
): Bounds[] {
  const crowded = avoid !== undefined && avoid.length > 0;
  if (parent === undefined && !crowded) return candidates;
  const against = (c: Bounds) => (parent === undefined || containsRect(parent, c) ? 0 : rectsOverlap(c, parent) ? 4 : 2);
  const rank = (c: Bounds) => against(c) + (crowded && avoid!.some((a) => rectsOverlap(c, a)) ? 1 : 0);
  return candidates
    .map((candidate, index) => ({ candidate, index }))
    .sort((a, b) => rank(a.candidate) - rank(b.candidate) || a.index - b.index)
    .map(({ candidate }) => candidate);
}

/**
 * The box every candidate `tryPlaceNear` will consider fits inside. A caller gathering soft
 * obstacles needs to know where to look, and deriving it here rather than restating the offsets is
 * what keeps the two from drifting apart.
 */
export function companionRegion(
  host: Pick<DraftNode, 'x' | 'y' | 'width' | 'height'>,
  size: { width: number; height: number },
  gap: number = COMPANION_GAP,
  direction: CompanionDirection = 'right',
  align?: PlaceAlignment,
): Bounds {
  return boundsOf(candidatesFor(host, size, gap, { direction, align }))!;
}

function companionCandidates(
  host: Pick<DraftNode, 'x' | 'y' | 'width' | 'height'>,
  size: { width: number; height: number },
  gap: number,
  direction: CompanionDirection = 'right',
  align?: PlaceAlignment,
): Bounds[] {
  // Levelled, the two ends of the line between host and companion meet at one height (beside) or one
  // x (above and below); see `PlaceNearOptions.align`. The diagonal candidates are not on a shared
  // axis with the host, so they keep their fixed offsets.
  const rightY = align ? host.y + align.host - align.self : host.y;
  const columnX = align ? host.x + (host.width - size.width) / 2 : host.x;
  const right = { x: host.x + host.width + gap, y: rightY, ...size };
  const below = { x: columnX, y: host.y + host.height + COMPANION_GAP, ...size };
  const belowRight = { x: host.x + host.width + gap, y: host.y + host.height + COMPANION_GAP, ...size };
  const aboveRight = { x: host.x + host.width + gap, y: host.y - size.height - COMPANION_GAP, ...size };
  const furtherBelow = { x: columnX, y: host.y + host.height + COMPANION_GAP * 2 + size.height, ...size };
  if (direction === 'below') return [below, right, belowRight, aboveRight, furtherBelow];
  if (direction === 'right') return [right, below, belowRight, aboveRight, furtherBelow];
  // The mirrored lists, for a flow already running left or up: the same five shapes of search,
  // turned to face the way the diagram reads.
  const leftX = host.x - gap - size.width;
  const left = { x: leftX, y: rightY, ...size };
  const above = { x: columnX, y: host.y - COMPANION_GAP - size.height, ...size };
  const belowLeft = { x: leftX, y: host.y + host.height + COMPANION_GAP, ...size };
  const aboveLeft = { x: leftX, y: host.y - size.height - COMPANION_GAP, ...size };
  const furtherAbove = { x: columnX, y: host.y - COMPANION_GAP * 2 - size.height * 2, ...size };
  return direction === 'left'
    ? [left, below, belowLeft, aboveLeft, furtherBelow]
    : [above, right, aboveRight, aboveLeft, furtherAbove];
}

/** Room left between a shape moved off a neighbour it was dropped on and that neighbour: enough to
 *  read as two shapes, small enough that it still lands where it was aimed. */
export const DROP_CLEARANCE = 16;

/** The shape a dropped one is joined to, and the room their connector needs: beside it, and above or
 *  below it. */
export interface DropLink {
  from: Bounds;
  beside: number;
  below: number;
}

/** How many of the closest shapes a drop is steered around. Past the ones it actually landed on,
 *  only their near neighbours can be in the way of the spot beside them. */
const DROP_NEIGHBOURS = 24;

/**
 * Where a shape dropped at `rect` should actually go: `rect` itself when it covers no other shape,
 * and otherwise the closest spot that is `DROP_CLEARANCE` clear of every shape around it. The point
 * a connector was let go at can be empty while the box centred on it reaches a neighbour (#178), and
 * a shape landing on another hides it and its attachments.
 *
 * Not a general free-space solver. The closest clear position to a point among boxes always has each
 * coordinate either unchanged or flush against some box's edge, so only those are tried: exact, and
 * the same inputs always give the same answer. A boundary is never an obstacle, as in `tryPlaceNear`:
 * landing inside one is normal. With no clear spot among the candidates (a packed corner) the drop
 * point is kept, as a committed companion's is by `placeNear`.
 *
 * `link` is the shape the drop is pulled out of. It is kept further from than any other: a connector
 * let go a little way out put the new shape against the one it came from, with a stub of an arrow
 * between them and nowhere for its words.
 */
export function clearSpotNear(doc: DraftDocument, rect: Bounds, link?: DropLink): { x: number; y: number } {
  const wanted = { x: clampCoord(rect.x), y: clampCoord(rect.y) };
  const shapes = doc.nodes.filter((n) => n.type !== 'group');
  const near = (at: { x: number; y: number }, n: Bounds, across: number, down: number) =>
    at.x < n.x + n.width + across && at.x + rect.width + across > n.x && at.y < n.y + n.height + down && at.y + rect.height + down > n.y;
  const cramped = (at: { x: number; y: number }) => link !== undefined && near(at, link.from, link.beside, link.below);
  if (!cramped(wanted) && !shapes.some((n) => rectsOverlap(rect, n))) return wanted;

  const reach = (rect.width + rect.height) * 2 + DROP_CLEARANCE;
  const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  // Edge-to-centre distance, so a long shape whose middle is far away still counts as near.
  const distanceTo = (n: Bounds) =>
    Math.hypot(Math.max(n.x - centre.x, 0, centre.x - (n.x + n.width)), Math.max(n.y - centre.y, 0, centre.y - (n.y + n.height)));
  const neighbours = shapes
    .map((shape) => ({ shape, distance: distanceTo(shape) }))
    .filter((entry) => entry.distance <= reach)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, DROP_NEIGHBOURS)
    .map((entry) => entry.shape);

  const beside = (n: Bounds, gap: number) => [n.x - rect.width - gap, n.x + n.width + gap];
  const below = (n: Bounds, gap: number) => [n.y - rect.height - gap, n.y + n.height + gap];
  const xs = [wanted.x, ...(link ? beside(link.from, link.beside) : []), ...neighbours.flatMap((n) => beside(n, DROP_CLEARANCE))];
  const ys = [wanted.y, ...(link ? below(link.from, link.below) : []), ...neighbours.flatMap((n) => below(n, DROP_CLEARANCE))];
  const blocked = (x: number, y: number) => cramped({ x, y }) || shapes.some((n) => near({ x, y }, n, DROP_CLEARANCE, DROP_CLEARANCE));
  let best: { x: number; y: number; distance: number } | undefined;
  for (const x of xs) {
    for (const y of ys) {
      const distance = (x - wanted.x) ** 2 + (y - wanted.y) ** 2;
      // Strictly closer only: on a tie the first found stays, so the answer never depends on more
      // than the order shapes were tried in.
      if (best && distance >= best.distance) continue;
      if (Math.abs(x) > LIMITS.maxCoordinate || Math.abs(y) > LIMITS.maxCoordinate || blocked(x, y)) continue;
      best = { x, y, distance };
    }
  }
  return best ? { x: clampCoord(best.x), y: clampCoord(best.y) } : wanted;
}

function clampCompanion(
  chosen: Bounds,
  host: Pick<DraftNode, 'x' | 'y' | 'width' | 'height'>,
  size: { width: number; height: number },
): { x: number; y: number } {
  let { x, y } = chosen;
  if (x + size.width > LIMITS.maxCoordinate) {
    x = host.x;
    y = host.y + host.height + COMPANION_GAP;
  }
  return { x: clampCoord(x), y: clampCoord(y) };
}


/* ---------------------------------------------------------------- groups --- */

/** Every node transitively parented under `id` — used so dragging a boundary
 *  can carry its contents with it, and so a node cannot be reparented under
 *  its own descendant. */
export function descendantsOf(doc: DraftDocument, id: string): string[] {
  const result = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const node of doc.nodes) {
      if (node.parentId && (node.parentId === id || result.has(node.parentId)) && !result.has(node.id)) {
        result.add(node.id);
        grew = true;
      }
    }
  }
  return [...result];
}

/**
 * `descendantsOf`, less what a moving boundary leaves behind: a position-locked shape
 * (`DraftNode.held`), and everything inside a locked boundary, which stays with its own frame.
 */
export function freeDescendants(doc: DraftDocument, id: string): string[] {
  if (!doc.nodes.some(isHeld)) return descendantsOf(doc, id);
  const result = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const node of doc.nodes) {
      if (isHeld(node) || !node.parentId || result.has(node.id)) continue;
      if (node.parentId === id || result.has(node.parentId)) {
        result.add(node.id);
        grew = true;
      }
    }
  }
  return [...result];
}

/**
 * Coordinates are absolute, so an op that repositions only the ids it was given (nudge, align,
 * distribute) leaves a boundary's contents behind. This moves every other node by whatever its
 * nearest repositioned ancestor moved between `before` and `after` — the same thing a canvas
 * drag does by sweeping descendants along.
 */
export function carryDescendants(
  before: DraftDocument,
  after: DraftDocument,
  positionedIds: Iterable<string>,
): DraftDocument {
  if (before === after) return after;
  const positioned = new Set(positionedIds);
  const beforeById = new Map(before.nodes.map((node) => [node.id, node]));
  const afterById = new Map(after.nodes.map((node) => [node.id, node]));
  const positions = new Map<string, { x: number; y: number }>();
  for (const node of after.nodes) {
    if (positioned.has(node.id) || !node.parentId) continue;
    // A position-locked shape stays, and so does what is inside a locked boundary that stayed: it
    // travels with the frame it sits in, never with one further out.
    if (isHeld(node)) continue;
    const seen = new Set<string>();
    let ancestor = afterById.get(node.parentId);
    while (ancestor && !positioned.has(ancestor.id) && !seen.has(ancestor.id) && !isHeld(ancestor)) {
      seen.add(ancestor.id);
      ancestor = ancestor.parentId ? afterById.get(ancestor.parentId) : undefined;
    }
    const was = ancestor && positioned.has(ancestor.id) ? beforeById.get(ancestor.id) : undefined;
    if (!ancestor || !was) continue;
    const dx = ancestor.x - was.x;
    const dy = ancestor.y - was.y;
    if (dx !== 0 || dy !== 0) positions.set(node.id, { x: node.x + dx, y: node.y + dy });
  }
  const already = new Map<string, Moved>();
  for (const id of positioned) {
    const was = beforeById.get(id);
    const now = afterById.get(id);
    if (was && now && (was.x !== now.x || was.y !== now.y)) already.set(id, { dx: now.x - was.x, dy: now.y - was.y });
  }
  return moveNodes(after, positions, already);
}

/**
 * Makes membership agree with where a gesture left things. A node is a member of a boundary exactly
 * when its centre is inside it — that is the rule a single dropped node has always followed — and
 * `parentId` is what a delete cascades along and a boundary drag carries, so a node whose parent no
 * longer holds it is one Delete away from vanishing while visibly nowhere near what removes it.
 *
 * `movedIds` is what the gesture repositioned, and only the *outermost* of them are considered: a
 * shape carried along with a boundary that is moving too keeps the boundary it is travelling in.
 *
 *  - A shape is re-homed to the deepest boundary under its centre, or to none.
 *  - A boundary only ever *leaves* one it was carried out of (its centre no longer inside its
 *    parent). Dropping a boundary onto another does not nest it — nesting boundaries is what
 *    Group is for, and a stray drop across a diagram should never do it silently.
 */
export function reconcileMembership(doc: DraftDocument, movedIds: Iterable<string>): DraftDocument {
  const moved = new Set(movedIds);
  if (moved.size === 0) return doc;
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  // Once, not per moved node: a marquee drag of hundreds of shapes scanned every node for every one
  // of them for the deepest boundary under it, then rebuilt the node list once per re-homed shape (`setParent`).
  const boundaries = doc.nodes.filter((node) => node.type === 'group');

  const carriedByAnother = (node: DraftNode): boolean => {
    const seen = new Set<string>();
    for (let at = node.parentId ? byId.get(node.parentId) : undefined; at && !seen.has(at.id); at = at.parentId ? byId.get(at.parentId) : undefined) {
      if (moved.has(at.id)) return true;
      seen.add(at.id);
    }
    return false;
  };
  // Whether `candidate` is `ancestorId` or sits anywhere inside it, as the document stood — what
  // `descendantsOf` answered, walked up from the candidate rather than scanned down the document.
  const within = (candidate: DraftNode, ancestorId: string): boolean => {
    const seen = new Set<string>();
    for (let at: DraftNode | undefined = candidate; at && !seen.has(at.id); at = at.parentId ? byId.get(at.parentId) : undefined) {
      if (at.id === ancestorId) return true;
      seen.add(at.id);
    }
    return false;
  };
  const deepestAt = (point: { x: number; y: number }, excluding: (boundary: DraftNode) => boolean): string | undefined => {
    let best: { id: string; area: number } | null = null;
    for (const node of boundaries) {
      if (!pointInBox(point, node) || excluding(node)) continue;
      const area = node.width * node.height;
      if (!best || area < best.area) best = { id: node.id, area };
    }
    return best?.id;
  };

  // Parents as the decisions so far leave them, so the cycle guard `setParent` applied one call at a
  // time still sees each earlier re-homing.
  const parents = new Map<string, string | undefined>();
  const parentOf = (id: string): string | undefined => (parents.has(id) ? parents.get(id) : byId.get(id)?.parentId);
  const isAncestorOf = (id: string, of: string): boolean => {
    const seen = new Set<string>();
    for (let at: string | undefined = of; at !== undefined && !seen.has(at); at = parentOf(at)) {
      if (at === id) return true;
      seen.add(at);
    }
    return false;
  };
  for (const id of moved) {
    const node = byId.get(id);
    if (!node || carriedByAnother(node)) continue;
    const centre = centerOf(node);
    let target: string | undefined;
    if (node.type === 'group') {
      const parent = node.parentId ? byId.get(node.parentId) : undefined;
      if (!parent || pointInBox(centre, parent)) continue;
      target = deepestAt(centre, (boundary) => within(boundary, id));
    } else {
      // Only a boundary can be a parent, so a plain shape has no descendants to exclude.
      target = deepestAt(centre, (boundary) => boundary.id === id);
      if (target === node.parentId) continue;
    }
    if (target === parentOf(id)) continue;
    // A node cannot be reparented under its own descendant (see `setParent`).
    if (target !== undefined && isAncestorOf(id, target)) continue;
    parents.set(id, target);
  }
  if (parents.size === 0) return doc;
  let changed = false;
  const nodes = doc.nodes.map((node) => {
    if (!parents.has(node.id)) return node;
    const parentId = parents.get(node.id);
    if (parentId === node.parentId) return node;
    changed = true;
    if (parentId === undefined) {
      const { parentId: _drop, ...rest } = node;
      return rest;
    }
    return { ...node, parentId };
  });
  return changed ? withNodes(doc, nodes) : doc;
}

/**
 * `reconcileMembership` for a move that position-locked shapes sat out. A boundary dragged away
 * leaves a locked member where it was, still parented to a frame that is now somewhere else: one
 * Delete of that boundary would take a shape lying nowhere near it. So each locked shape whose
 * boundary moved between `before` and `after` is re-homed by where it sits, as a moved shape is.
 */
export function settleMove(before: DraftDocument, after: DraftDocument, movedIds: Iterable<string>): DraftDocument {
  const settled = reconcileMembership(after, movedIds);
  if (before === after || !after.nodes.some((node) => isHeld(node) && node.parentId)) return settled;
  const was = new Map(before.nodes.map((node) => [node.id, node]));
  const now = new Map(after.nodes.map((node) => [node.id, node]));
  const left: string[] = [];
  for (const node of after.nodes) {
    if (!isHeld(node) || !node.parentId) continue;
    const parent = now.get(node.parentId);
    const old = was.get(node.parentId);
    if (parent && old && (parent.x !== old.x || parent.y !== old.y)) left.push(node.id);
  }
  return left.length > 0 ? reconcileMembership(settled, left) : settled;
}

/**
 * Membership after a resize. The resized shape is re-homed like a moved one. A resized *boundary*
 * also takes in the shapes it now surrounds and lets go of members it no longer covers: drawing a
 * boundary and then pulling its edges around services already on the canvas is how people group
 * them, and it used to leave a boundary that owned nothing — a drag of it left the services behind,
 * while a shrunk one still deleted members lying well outside it.
 *
 * The same rules as `reconcileMembership` decide: a shape belongs to the smallest boundary under its
 * centre, and a boundary is never nested into another by a gesture (that is what Group is for).
 */
export function reconcileAfterResize(doc: DraftDocument, id: string): DraftDocument {
  const node = doc.nodes.find((n) => n.id === id);
  if (!node) return doc;
  if (node.type !== 'group') return reconcileMembership(doc, [id]);
  const affected = doc.nodes
    .filter((n) => n.id !== id && (n.parentId === id || (n.type !== 'group' && pointInBox(centerOf(n), node))))
    .map((n) => n.id);
  return reconcileMembership(reconcileMembership(doc, [id]), affected);
}

/**
 * Settles a boundary just made among what is already there. Drawing one round shapes is how people
 * say those belong together, so it holds what it is round from the start: left holding nothing until
 * somebody resized it, its first drag went off without everything it had been drawn round.
 *
 *  - It belongs to the smallest boundary that holds all of it.
 *  - It takes in the boundaries lying wholly inside it that sat beside it, and the shapes whose centre
 *    it holds, by the usual rule: a shape in a smaller boundary keeps that one.
 *
 * That nests, which a drop or a resize never does (`reconcileMembership`): a boundary can be dropped on
 * another by accident, but it is only ever made on purpose where it is made.
 */
export function homeNewBoundary(doc: DraftDocument, id: string): DraftDocument {
  const made = doc.nodes.find((node) => node.id === id);
  if (made?.type !== 'group') return doc;
  const others = doc.nodes.filter((node) => node.type === 'group' && node.id !== id);
  const holders = others.filter((node) => containsRect(node, made)).sort((a, b) => a.width * a.height - b.width * b.height);
  // `setParent` leaves out what would nest deeper than a file may: it stays beside, as it was.
  let next = holders[0] ? setParent(doc, [id], holders[0].id) : doc;
  const outer = next.nodes.find((node) => node.id === id)?.parentId;
  next = setParent(next, others.filter((node) => node.parentId === outer && containsRect(made, node)).map((node) => node.id), id);
  next = stackBetween(next, id);
  return reconcileMembership(next, next.nodes.filter((node) => node.type !== 'group' && pointInBox(centerOf(node), made)).map((node) => node.id));
}

/**
 * Puts a boundary above the one it is in and below those it holds. Boundaries stack among themselves by
 * `z`; tied, which of two draws on top and takes the click is left to the order they are stored in.
 */
function stackBetween(doc: DraftDocument, id: string): DraftDocument {
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const boundary = byId.get(id)!;
  const inside = doc.nodes.filter((node) => node.type === 'group' && node.parentId === id);
  const floor = boundary.parentId === undefined ? -Infinity : (byId.get(boundary.parentId)?.z ?? 0) + 1;
  const z = Math.max(floor, Math.min(boundary.z, ...inside.map((node) => node.z - 1)));
  const stacked = new Map<string, number>([[id, z]]);
  // No room between the two: what is inside goes up, and every boundary inside that with it.
  for (const { id: insideId, z: was } of inside) {
    if (was > z) continue;
    stacked.set(insideId, z + 1);
    for (const deeper of descendantsOf(doc, insideId)) if (byId.get(deeper)?.type === 'group') stacked.set(deeper, byId.get(deeper)!.z + z + 1 - was);
  }
  if ([...stacked].every(([at, to]) => byId.get(at)?.z === to)) return doc;
  return withNodes(doc, doc.nodes.map((node) => (stacked.has(node.id) ? { ...node, z: stacked.get(node.id)! } : node)));
}

/**
 * A test of whether one node — carrying everything inside it — can sit under `parentId` without any
 * boundary chain passing `LIMITS.maxGroupDepth` (what `validate` keeps, and what it repairs away on
 * the next open, naming "invalid grouping links"). Built once for a parent so a group of hundreds
 * costs one pass over the document. Without a parent there is nothing to exceed.
 */
function groupDepthCheck(doc: DraftDocument, parentId: string | undefined): (id: string) => boolean {
  if (parentId === undefined) return () => true;
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  // Boundaries above the node once moved: the parent and each of its own.
  let above = 0;
  const seen = new Set<string>();
  for (let at = byId.get(parentId); at && !seen.has(at.id); at = at.parentId ? byId.get(at.parentId) : undefined) {
    seen.add(at.id);
    above += 1;
  }
  const below = new Map<string, string[]>();
  for (const node of doc.nodes) {
    if (!node.parentId) continue;
    const list = below.get(node.parentId);
    if (list) list.push(node.id);
    else below.set(node.parentId, [node.id]);
  }
  return (id) => {
    // The deepest descendant, level by level, with a guard against a loop in a damaged file.
    let levels = 0;
    const visited = new Set<string>([id]);
    for (let level = [id]; level.length > 0; levels += 1) {
      const next: string[] = [];
      for (const at of level) {
        for (const child of below.get(at) ?? []) {
          if (visited.has(child)) continue;
          visited.add(child);
          next.push(child);
        }
      }
      level = next;
    }
    // `levels` counts the node's own level too: a node with nothing inside it adds none.
    return above + (levels - 1) <= LIMITS.maxGroupDepth;
  };
}

/** `groupDepthCheck` for several nodes at once: whether every one of `childIds` fits under `parentId`. */
export function fitsGroupDepth(doc: DraftDocument, childIds: Iterable<string>, parentId: string | undefined): boolean {
  const fits = groupDepthCheck(doc, parentId);
  for (const id of childIds) if (!fits(id)) return false;
  return true;
}

export function setParent(
  doc: DraftDocument,
  childIds: Iterable<string>,
  parentId: string | undefined,
): DraftDocument {
  const set = new Set(childIds);
  let changed = false;
  // Walking up from the new parent is O(depth); asking for each child's whole subtree
  // (`descendantsOf`) was a full scan of the document per child.
  const byId = parentId === undefined ? null : new Map(doc.nodes.map((node) => [node.id, node]));
  // Only a boundary can hold children — anything else would make a delete cascade into nodes the
  // user never saw as contained, and a reload drops the link anyway.
  if (byId && byId.get(parentId!)?.type !== 'group') return doc;
  const fitsDepth = groupDepthCheck(doc, parentId);
  const isAncestorOfParent = (id: string) => {
    const seen = new Set<string>();
    for (let at = byId?.get(parentId!); at && !seen.has(at.id); at = at.parentId ? byId!.get(at.parentId) : undefined) {
      if (at.id === id) return true;
      seen.add(at.id);
    }
    return false;
  };
  const nodes = doc.nodes.map((node) => {
    if (!set.has(node.id) || node.id === parentId) return node;
    if (parentId === undefined) {
      if (!node.parentId) return node;
      changed = true;
      const { parentId: _drop, ...rest } = node;
      return rest;
    }
    if (node.parentId === parentId) return node;
    // A node cannot be reparented under its own descendant — that would
    // create a cycle `descendantsOf`'s own walk assumes can never exist.
    // The one caller today (`Canvas.tsx`'s drag-drop) already excludes
    // these targets before ever offering them as a drop candidate; the
    // guard lives here too so correctness doesn't depend on every future
    // caller remembering to pre-filter the same way.
    if (isAncestorOfParent(node.id)) return node;
    // Nor so deep that the next open would repair it away: it stays where it was.
    if (!fitsDepth(node.id)) return node;
    changed = true;
    return { ...node, parentId };
  });
  return changed ? withNodes(doc, nodes) : doc;
}

/* ------------------------------------------------------------- document ---- */

/**
 * A camera as a load keeps it: finite, and within the range the maths stays well-conditioned. A
 * value that is not a number (a NaN from a gesture that divided by nothing) leaves that part of the
 * camera where it was, rather than saving a position no file can hold.
 */
export function setViewport(doc: DraftDocument, viewport: DraftViewport): DraftDocument {
  const zoom = clamp(finite(viewport.zoom, doc.viewport.zoom), LIMITS.minZoom, LIMITS.maxZoom);
  const x = clamp(finite(viewport.x, doc.viewport.x), -LIMITS.maxCoordinate, LIMITS.maxCoordinate);
  const y = clamp(finite(viewport.y, doc.viewport.y), -LIMITS.maxCoordinate, LIMITS.maxCoordinate);
  return { ...doc, viewport: { x, y, zoom } };
}

export function setTitle(doc: DraftDocument, title: string): DraftDocument {
  const clean = cleanTitle(title);
  if (clean === doc.metadata.title) return doc;
  return { ...doc, metadata: { ...doc.metadata, title: clean } };
}

/**
 * Canvas settings as a load keeps them: a grid mode that exists. A value that is not one leaves
 * what was there. A patch that changes nothing is no change: the same document comes back, so
 * re-picking what is already picked never becomes an undo step.
 */
export function setSettings(doc: DraftDocument, patch: Partial<DraftSettings>): DraftDocument {
  const was = doc.settings;
  const next: DraftSettings = {
    showSequence: patch.showSequence === undefined ? was.showSequence : patch.showSequence !== false,
    grid: oneOf<GridMode>(patch.grid, GRID_MODES, was.grid),
  };
  const same = next.showSequence === was.showSequence && next.grid === was.grid;
  return same ? doc : { ...doc, settings: next };
}

/**
 * Gives the diagram a look of its own, or with `undefined` takes it away so the diagram follows
 * the device again. Held to the same rules as a style read from a file (`canonicalStyle`), and the
 * same document when nothing would change, so re-applying the style it already has is no undo step.
 */
export function setStyle(doc: DraftDocument, style: DocumentStyle | undefined): DraftDocument {
  const next = style === undefined ? undefined : canonicalStyle(style);
  if (next === doc.style) return doc;
  if (next !== undefined && doc.style !== undefined && JSON.stringify(next) === JSON.stringify(canonicalStyle(doc.style))) return doc;
  if (next === undefined) {
    const { style: _style, ...rest } = doc;
    return rest;
  }
  return { ...doc, style: next };
}

export function touch(doc: DraftDocument, at = Date.now()): DraftDocument {
  return { ...doc, metadata: { ...doc.metadata, updatedAt: at } };
}

/* --------------------------------------------------------- find/replace ---- */

export interface ReplaceOptions {
  /** Default `false`: "api" finds "API". */
  matchCase?: boolean;
  /** Default `false`: "order" also finds "orders". On, a match has no letter, digit or `_` on either side. */
  wholeWord?: boolean;
}

/** The text a find-and-replace sees: shape names, connector labels, attachment text, flow titles. */
type Labelled = Pick<DraftDocument, 'nodes' | 'edges' | 'flows'>;

/**
 * `find` as a regular expression that matches it literally, as many times as it occurs. Unicode
 * letters count as word characters, so "café" is a whole word and "設計" is not cut at a syllable.
 */
function matcherFor(find: string, options: ReplaceOptions): RegExp {
  const literal = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = options.wholeWord ? `(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])` : literal;
  return new RegExp(pattern, options.matchCase ? 'gu' : 'giu');
}

/**
 * Every occurrence of `find` across the room's labels replaced with `replace`, and how many there
 * were. Only the text a person typed is searched — a connector showing its inferred relationship
 * has no label to change, and a shape named by its kind has no text. Structural sharing: a node,
 * edge or flow nothing matched in keeps its identity, and so does the room when the count is zero,
 * which is what lets a file-wide pass over every room cost nothing where nothing matched.
 */
export function replaceLabels<T extends Labelled>(doc: T, find: string, replace: string, options: ReplaceOptions = {}): { doc: T; count: number } {
  if (find.length === 0) return { doc, count: 0 };
  const matcher = matcherFor(find, options);
  const replacement = cleanText(replace, LIMITS.maxTextLength);
  let count = 0;
  let changed = false;
  const swap = (text: string | undefined, max: number): string | undefined => {
    if (!text) return text;
    let next = '';
    let cursor = 0;
    let found = false;
    for (const match of text.matchAll(matcher)) {
      found = true;
      count += 1;
      // Keep only what the field can hold as we go. Expanding every character to a long replacement
      // before truncating can allocate hundreds of megabytes for one ordinary Text shape.
      if (next.length < max) next += (text.slice(cursor, match.index) + replacement).slice(0, max - next.length);
      cursor = match.index + match[0].length;
    }
    if (!found) return text;
    return next + text.slice(cursor, cursor + max - next.length);
  };
  const attachments = (list: Attachment[] | undefined): Attachment[] | undefined => {
    if (!list) return list;
    let changed = false;
    const next = list.map((attachment) => {
      const text = swap(attachment.text, LIMITS.maxTextLength);
      if (text === attachment.text) return attachment;
      changed = true;
      return { ...attachment, text };
    });
    return changed ? next : list;
  };
  const nodes = doc.nodes.map((node) => {
    const text = swap(node.text, LIMITS.maxTextLength);
    const list = attachments(node.attachments);
    // A sequence's names, messages, conditions and notes are labels too.
    const sequence = node.sequence ? mapSequenceText(node.sequence, (words, max) => swap(words, max) ?? words, attachments) : undefined;
    if (text === node.text && list === node.attachments && sequence === node.sequence) return node;
    changed = true;
    return {
      ...node,
      ...(text === node.text ? {} : { text, textOrigin: 'explicit' as const }),
      ...(list === node.attachments ? {} : { attachments: list }),
      ...(sequence === node.sequence ? {} : { sequence }),
    };
  });
  const edges = doc.edges.map((edge) => {
    // Kept as a load keeps a label (`cleanEdgeLabel`), which is what `updateEdge` stores: trimmed,
    // and no label at all once nothing is left of it. Stored as replaced, "Orders written" with
    // "Orders" taken out was " written" until the file was next opened, and an emptied label was
    // a field one copy of a shared diagram had and another did not.
    const swapped = swap(edge.label, LIMITS.maxLabelLength);
    const label = swapped === edge.label || swapped === undefined ? swapped : cleanEdgeLabel(swapped);
    const list = attachments(edge.attachments);
    if (label === edge.label && list === edge.attachments) return edge;
    changed = true;
    const { label: _was, ...unlabelled } = edge;
    return { ...(label === undefined ? unlabelled : { ...edge, label }), ...(list === edge.attachments ? {} : { attachments: list }) };
  });
  const flows = doc.flows.map((flow) => {
    const title = swap(flow.title, LIMITS.maxFlowTitleLength)?.trim() || 'Untitled flow';
    if (title === flow.title) return flow;
    changed = true;
    return { ...flow, title };
  });
  if (!changed) return { doc, count };
  return { doc: { ...doc, nodes, edges, flows }, count };
}

/** How many times `find` occurs in the room's labels — what `replaceLabels` would change. */
export function countLabelMatches(doc: Labelled, find: string, options: ReplaceOptions = {}): number {
  return replaceLabels(doc, find, '', options).count;
}
