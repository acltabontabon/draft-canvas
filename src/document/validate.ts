import { canClassify, cleanClassifications } from './classifications';
import { finite, oneOf, oneOfOptional, safeId, text } from './validationValues';
import { parseAttachments, validateAttachableFields } from './validateAttachments';
import { confirmedHolds, parseEvidence } from './evidence';
import { parseKept } from './intent';
import { heldJoins, normalizeSources } from './sources';
import { isArchitecture } from './architectureShapes';
import { cleanDelivery, cleanReplicationMode, standingOfNode } from './standing';
/**
 * The untrusted-input boundary.
 *
 * Everything entering the app from a file or from a possibly-corrupted
 * IndexedDB record passes through `normalizeDocument`. The policy is *repair,
 * don't reject*: a diagram with three broken edges should open with the other
 * ninety-seven intact and tell the user what was dropped. Only a file we cannot
 * recognise at all, or one written by a newer format, is refused outright.
 */
import { createId } from './ids';
import { cleanStepFrame } from './flow';
import { LIMITS } from './limits';
import { cleanDescription, cleanEdgeLabel, cleanTechnology, cleanTitle, DEFAULT_TITLE } from './sanitize';
import { repairCompensationLinks } from './compensation';
import { migrateToCurrent, UnsupportedVersionError } from './migrate';
import { defaultSizeFor } from './factory';
import { anchorOnShape } from './queueGeometry';
import { normalizeCaptionAt } from './captionAt';
import {
  ACCENTS,
  ACTOR_KINDS,
  ACTOR_FRAMES,
  ARTIFACT_KINDS,
  BOUNDARY_PRESETS,
  CODE_LANGUAGES,
  COMPONENT_KINDS,
  CONNECTOR_KINDS,
  CURRENT_VERSION,
  DATABASE_KINDS,
  DELIVERY_ROLES,
  DRAFT_FORMAT,
  EDGE_ROUTINGS,
  GRID_MODES,
  NODE_TYPES,
  C4_TEXT_TYPES,
  EDGE_SEMANTICS,
  QUEUE_KINDS,
  ROUTE_MODES,
  SERVICE_KINDS,
  SIDES,
  TEXT_ALIGNS,
  TEXT_BACKGROUNDS,
  TEXT_FONTS,
  TEXT_ROLES,
  VIEW_LEVELS,
  type Accent,
  type ActorKind,
  type ActorFrame,
  type ArtifactKind,
  type BoundaryPreset,
  type CodeLanguage,
  type ComponentKind,
  type ConnectorKind,
  type DraftPoint,
  type DatabaseKind,
  type DeliveryRole,
  type DraftDocument,
  type DraftEdge,
  type DraftFlow,
  type DraftFlowStep,
  type DraftStepEnter,
  type DraftNode,
  type DraftNodeType,
  type EdgeAnchor,
  type EdgeRouting,
  type EdgeSemantic,
  type GridMode,
  type QueueKind,
  type RouteMode,
  type ServiceKind,
  type TextAlign,
  type TextBackground,
  type TextFont,
  type TextRole,
  type OpenPoint,
  type OpenPointKind,
  type OpenPointTarget,
  OPEN_POINT_KINDS,
  STEP_SHOWS,
  type StepShow,
  type ViewLevel,
  type DraftOrigin,
} from './types';
import { clamp } from '../lib/math';
import { isRecord } from '../lib/isRecord';
import { count } from '../lib/plural';
import { normalizeOpenPointText, normalizeTargets, OPEN_POINT_ID_PREFIX, parseReplies } from './openPoints';
import { cleanOwner, parseLinks } from './partContext';
import { normalizeSequence } from './validateSequence';
import { INK_ID_PREFIX, parseInkStroke } from './ink';
import { normalizeStyle } from './style';

export type NormalizeResult =
  | {
      ok: true;
      document: DraftDocument;
      repairs: string[];
      /** The document format it was read in, when that was older than today's and it was migrated in
       *  memory. Absent for a current-format document. Asked instead of reading `version` anywhere
       *  but `migrate.ts`. */
      migratedFrom?: number;
    }
  /** `reason: 'newer'` — written by a later version of Draft Canvas: nothing is wrong with the file.
   *  `'foreign'` — it was never one of ours. */
  | { ok: false; error: string; reason?: 'newer' | 'foreign' };

/**
 * Whether `node`'s chain of boundaries ends within `LIMITS.maxGroupDepth` steps. Walked no further
 * than that, so a hostile chain costs no more; a loop never ends, and fails it too.
 */
export function withinGroupDepth(node: { parentId?: string }, byId: ReadonlyMap<string, { parentId?: string }>): boolean {
  let cursor = node.parentId;
  for (let depth = 0; cursor; depth += 1) {
    if (depth >= LIMITS.maxGroupDepth) return false;
    cursor = byId.get(cursor)?.parentId;
  }
  return true;
}



/**
 * Like `oneOfOptional` (`validationValues.ts`: an absent or invalid value stays absent rather than
 * being coerced to a fallback), but for a number: absent or non-finite stays absent (never a fabricated
 * default — genuine absence is meaningful, e.g. a `deadLetters` edge someone hasn't configured a
 * count for yet), while a present-but-out-of-range value (zero, negative, a hand-edited million)
 * is clamped into range rather than dropped — the same "repair the value, don't reject the field"
 * discipline every other numeric field in this file already follows.
 */
function positiveIntOptional(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return clamp(Math.round(value), min, max);
}

/** An edge's `sourceAnchor`/`targetAnchor`: a closed-enum side plus a clamped
 *  0..1 offset. Absent or malformed collapses to `undefined` — same repair
 *  discipline as `semantic` — rather than a coerced fallback, since "no
 *  anchor" is a meaningful, common state (see `EdgeAnchor` in `types.ts`). */
function parseAnchor(value: unknown): EdgeAnchor | undefined {
  if (!isRecord(value)) return undefined;
  const side = oneOfOptional(value.side, SIDES);
  if (!side) return undefined;
  const participantId = safeId(value.participantId);
  return { side, offset: clamp(finite(value.offset, 0.5), 0, 1), ...(participantId ? { participantId } : {}) };
}

/** A connector's bend points: finite numbers kept on the canvas, at most `maxWaypointsPerEdge`.
 *  An unreadable point is dropped rather than the whole route — the line still passes through the
 *  rest. Nothing left means no hand route at all. */
function parseWaypoints(value: unknown): DraftPoint[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const points: DraftPoint[] = [];
  for (const raw of value) {
    if (points.length >= LIMITS.maxWaypointsPerEdge) break;
    if (!isRecord(raw) || typeof raw.x !== 'number' || typeof raw.y !== 'number') continue;
    if (!Number.isFinite(raw.x) || !Number.isFinite(raw.y)) continue;
    points.push({
      x: clamp(raw.x, -LIMITS.maxCoordinate, LIMITS.maxCoordinate),
      y: clamp(raw.y, -LIMITS.maxCoordinate, LIMITS.maxCoordinate),
    });
  }
  return points.length > 0 ? points : undefined;
}

/** A starter id and a SHA-256, or nothing: anything else in `metadata.origin` is dropped. */
function originOf(value: unknown): DraftOrigin | null {
  if (!isRecord(value)) return null;
  const { starter, sha256 } = value;
  if (typeof starter !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(starter) || starter.length > 64) return null;
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) return null;
  return { starter, sha256 };
}


/**
 * A node id, which unlike every other id is also a path segment: `depth/tree.ts` joins them with a
 * control character to name a room. An id carrying a control character itself could name the same
 * room as two other nodes and be handed the wrong room's contents, so only those are refused here;
 * a refused id is reissued like a duplicate one, and every reference to it remapped.
 */
function safeNodeId(value: unknown): string | null {
  const id = safeId(value);
  if (id === null) return null;
  for (let i = 0; i < id.length; i += 1) {
    const code = id.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return null;
  }
  return id;
}

/** Node types that may own a room. Narrower than what the app offers "Look inside" on: a Service
 *  retyped to a Data Store must keep its contents (`depth/tree.ts`'s `canCreateInside` is the
 *  narrower, authoring-time rule), but a Note claiming to have an inside is a hand-edited file. */
export const CAN_HOLD_INSIDE: readonly DraftNodeType[] = ['service', 'component', 'database', 'queue', 'actor'];

/**
 * One room waiting to be validated, held over rather than recursed into on the spot.
 *
 * Rooms are processed a level at a time, and that ordering is the whole point: the document's
 * limits are a budget for the *file*, and spending it breadth-first means an enormous file loses
 * its deepest detail rather than the overview everything else hangs off.
 */
interface PendingInside {
  node: DraftNode;
  raw: unknown;
  depth: number;
}

/** What is shared by every room in one file: id uniqueness, the remaining budget, and the queue. */
interface FileContext {
  depth: number;
  nodeIds: Set<string>;
  edgeIds: Set<string>;
  flowIds: Set<string>;
  inkIds: Set<string>;
  budget: { nodes: number; edges: number; flows: number; ink: number };
  pending: PendingInside[];
  dropped: { deep: number; unreadable: number; overBudget: number };
}

/** The same file's context, one room deeper. Everything but `depth` is shared on purpose. */
function childContext(ctx: FileContext, depth: number): FileContext {
  return {
    depth,
    nodeIds: ctx.nodeIds,
    edgeIds: ctx.edgeIds,
    flowIds: ctx.flowIds,
    inkIds: ctx.inkIds,
    budget: ctx.budget,
    pending: ctx.pending,
    dropped: ctx.dropped,
  };
}

function rootContext(): FileContext {
  return {
    depth: 0,
    nodeIds: new Set(),
    edgeIds: new Set(),
    flowIds: new Set(),
    inkIds: new Set(),
    budget: { nodes: LIMITS.maxNodes, edges: LIMITS.maxEdges, flows: LIMITS.maxFlows, ink: LIMITS.maxInkStrokes },
    pending: [],
    dropped: { deep: 0, unreadable: 0, overBudget: 0 },
  };
}

/**
 * Validates every queued room, level by level, attaching each to the node that owns it.
 *
 * A room is validated by the same function as the document that contains it, so every repair the
 * top level makes — whitelisted enums, clamped coordinates, dropped dangling references — applies
 * identically however deep the shape sits. Two rules are enforced only here: nesting stops at
 * `maxInsideDepth`, and an empty room is not a room (see `DraftInside`), so a file hand-edited to
 * contain one opens without it rather than showing a shape that claims an inside it hasn't got.
 */
function drainInsides(ctx: FileContext, repairs: string[]): void {
  while (ctx.pending.length > 0) {
    const level = ctx.pending;
    ctx.pending = [];
    for (const { node, raw, depth } of level) {
      if (depth > LIMITS.maxInsideDepth) {
        ctx.dropped.deep += 1;
        continue;
      }
      if (ctx.budget.nodes <= 0) {
        ctx.dropped.overBudget += 1;
        continue;
      }
      // Deliberately the same context, one level down: the id sets, the remaining allowance, the
      // queue and the tally are the *file's*, and every room has to spend and add to the same ones.
      // Only `depth` differs, and `pending` is safe to hand on because this loop is iterating over
      // a list it already took off `ctx`.
      const result = normalizeDocument(raw, repairs, childContext(ctx, depth));
      if (!result.ok || result.document.nodes.length === 0) {
        ctx.dropped.unreadable += 1;
        continue;
      }
      const { nodes, edges, flows, ink, viewport, level } = result.document;
      node.inside = { nodes, edges, flows, ...(ink === undefined ? {} : { ink }), viewport, ...(level === undefined ? {} : { level }) };
    }
  }

  if (ctx.dropped.unreadable > 0) {
    repairs.push(`Left out what was inside ${count(ctx.dropped.unreadable, 'shape')}: it couldn’t be read, or was empty.`);
  }
  if (ctx.dropped.deep > 0) {
    repairs.push(`Left out what was inside ${count(ctx.dropped.deep, 'shape')}: nested deeper than ${LIMITS.maxInsideDepth} levels.`);
  }
  if (ctx.dropped.overBudget > 0) {
    repairs.push(`Left out what was inside ${count(ctx.dropped.overBudget, 'shape')}: the diagram was already full.`);
  }
}

const UPGRADED = 'Upgraded document format from';

/**
 * The repairs worth telling a person about: `parseDocument` lists bringing an older file up to
 * this version's format with them, and that is no repair. Told as one, every valid older export,
 * share link and desktop file opened "with repairs" and looked damaged.
 */
export function realRepairs(repairs: readonly string[]): string[] {
  return repairs.filter((line) => !line.startsWith(UPGRADED));
}

/** Said to the person holding the file, so in their words: what a diagram's file lacks is no help to them. */
const NOT_A_DIAGRAM = { ok: false, error: 'That file isn’t a Draft Canvas diagram.', reason: 'foreign' } as const;

/**
 * Parses a `.draftcanvas` payload. Accepts either a JSON string or an
 * already-parsed value so callers can reuse it for IndexedDB records.
 */
export function parseDocument(input: unknown): NormalizeResult {
  let raw: unknown = input;

  if (typeof input === 'string') {
    if (input.length > LIMITS.maxFileBytes) {
      return { ok: false, error: 'That file is too large to open.' };
    }
    if (!input.trim()) return { ok: false, error: 'That file is empty.' };
    try {
      raw = JSON.parse(input);
    } catch {
      // One of ours, by how it starts, that stops short or was changed on the way.
      return new RegExp(`"format"\\s*:\\s*"${DRAFT_FORMAT}"`).test(input.slice(0, 4096))
        ? { ok: false, error: 'That file is damaged or cut short, so it can’t be opened. If it was sent or downloaded, get it again.' }
        : NOT_A_DIAGRAM;
    }
  }

  if (!isRecord(raw) || raw.format !== DRAFT_FORMAT) return NOT_A_DIAGRAM;

  let migrated: Record<string, unknown>;
  let migratedFrom: number | undefined;
  const repairs: string[] = [];
  try {
    const result = migrateToCurrent(raw);
    migrated = result.doc;
    if (result.applied.length > 0) {
      migratedFrom = result.applied[0];
      repairs.push(`${UPGRADED} v${result.applied[0]} to v${CURRENT_VERSION}.`);
    }
  } catch (error) {
    if (error instanceof UnsupportedVersionError) return { ok: false, error: error.message, reason: 'newer' };
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not read that file.',
    };
  }

  const normalized = normalizeDocument(migrated, repairs);
  return normalized.ok && migratedFrom !== undefined ? { ...normalized, migratedFrom } : normalized;
}

/** Whether `at` can be when something was made or edited: not later than a day from `now`. */
export function isPlausibleDate(at: number, now = Date.now()): boolean {
  return at <= now + 24 * 60 * 60 * 1000;
}

/**
 * Repairs and reshapes a raw value into a valid `DraftDocument` — does NOT
 * run schema migrations (see `migrateToCurrent` / `parseDocument`). Calling
 * this directly on a document whose `version` predates the current schema
 * will leave old-shaped fields unrecognised rather than migrated. Every real
 * document source (IndexedDB, file import, clipboard) goes through
 * `parseDocument`, which runs `migrateToCurrent` first — this is exported
 * separately only so tests can exercise repair behaviour in isolation,
 * already at current-schema shape.
 */
export function normalizeDocument(raw: unknown, repairs: string[] = [], parent?: FileContext): NormalizeResult {
  if (!isRecord(raw)) return { ok: false, error: 'That document is empty or unreadable.' };

  // Rooms are validated through this same function, sharing one context: ids stay unique across
  // the whole file, and the node/connector limits are one budget for all of it rather than a
  // fresh allowance per room.
  const ctx = parent ?? rootContext();
  const isRoot = parent === undefined;
  // The same function validates the document and every room in it, so anything it reports has to
  // say which one it is talking about; "Document had 800 nodes" about a room is a lie about the file.
  const here = isRoot ? 'The diagram' : 'What was inside a shape';

  const meta = isRecord(raw.metadata) ? raw.metadata : {};
  const now = Date.now();
  // A date later than tomorrow is not one: a file dated years ahead (a wrong clock, or a hand-written
  // number) stayed first in the library for good, because every edit's fresh `updatedAt` was raised
  // back to it below on the next load. Such a date becomes now, not "tomorrow": a limit that moves
  // with the clock would keep the file first on every load just the same. A day's grace covers a
  // clock that is merely a time zone out. `storage/IndexedDbRepository.ts` writes the corrected
  // dates back when it opens a row stored with one (`hasImplausibleDate`).
  const dated = (value: unknown): number => {
    const at = finite(value, now);
    return isPlausibleDate(at, now) ? Math.max(0, at) : now;
  };
  const createdAt = dated(meta.createdAt);

  const rawNodes = Array.isArray(raw.nodes) ? raw.nodes : [];
  const rawEdges = Array.isArray(raw.edges) ? raw.edges : [];

  if (isRoot && !Array.isArray(raw.nodes)) {
    repairs.push('The file lists no shapes, so it opened as an empty diagram.');
  }
  if (rawNodes.length > ctx.budget.nodes) {
    repairs.push(`${here} had ${rawNodes.length} shapes; kept the first ${Math.max(0, ctx.budget.nodes)}.`);
  }
  if (rawEdges.length > ctx.budget.edges) {
    repairs.push(`${here} had ${rawEdges.length} connectors; kept the first ${Math.max(0, ctx.budget.edges)}.`);
  }

  /* --------------------------------------------------------------- nodes -- */

  const seenNodeIds = ctx.nodeIds;
  const nodes: DraftNode[] = [];
  let droppedNodes = 0;
  let unknownTypes = 0;
  let renamedNodes = 0;
  let droppedAttachments = 0;
  /** Ids given afresh because the file's were missing or repeated: nodes, connectors, flows, steps, attachments. */
  let renamedAttachments = 0;
  let renamedEdges = 0;
  let renamedFlows = 0;
  let renamedSteps = 0;
  let truncatedAttachments = 0;
  let droppedInsides = 0;
  let droppedSequenceParts = 0;
  let droppedEdgeAttachments = 0;
  let truncatedEdgeAttachments = 0;
  /** Maps the id as written in the file to the id we actually used. */
  const nodeIdRemap = new Map<string, string>();

  for (const candidate of rawNodes.slice(0, Math.max(0, ctx.budget.nodes))) {
    if (!isRecord(candidate)) {
      droppedNodes += 1;
      continue;
    }
    const originalId = typeof candidate.id === 'string' ? candidate.id : null;
    let id = safeNodeId(candidate.id);
    if (!id || seenNodeIds.has(id)) {
      // Missing or duplicate ids would make selection and edge routing ambiguous.
      id = createId('n');
      renamedNodes += 1;
    }
    seenNodeIds.add(id);
    if (originalId && !nodeIdRemap.has(originalId)) nodeIdRemap.set(originalId, id);

    const type = oneOf<DraftNodeType>(candidate.type, NODE_TYPES, 'note');
    if (type !== candidate.type) unknownTypes += 1;
    const fallbackSize = defaultSizeFor(type);
    const maxSize = type === 'sequence' ? LIMITS.maxSequenceNodeSize : LIMITS.maxNodeSize;

    const node: DraftNode = {
      id,
      type,
      x: clamp(finite(candidate.x, 0), -LIMITS.maxCoordinate, LIMITS.maxCoordinate),
      y: clamp(finite(candidate.y, 0), -LIMITS.maxCoordinate, LIMITS.maxCoordinate),
      // Whole pixels, like every size the editor writes (`clampSize`): the canvas renders rounded sizes,
      // and a fractional one would never match them — a fresh node object on every render.
      width: Math.round(
        clamp(finite(candidate.width, fallbackSize.width), LIMITS.minNodeSize, maxSize),
      ),
      height: Math.round(
        clamp(finite(candidate.height, fallbackSize.height), LIMITS.minNodeSize, maxSize),
      ),
      z: Math.round(clamp(finite(candidate.z, 0), -LIMITS.maxZ, LIMITS.maxZ)),
    };

    const label = text(candidate.text, LIMITS.maxTextLength);
    if (label !== undefined) node.text = label;
    if ((C4_TEXT_TYPES as readonly DraftNodeType[]).includes(type)) {
      // Trimmed and empty-dropped: an empty line would still reserve room under the name.
      const description = typeof candidate.description === 'string' ? cleanDescription(candidate.description) : undefined;
      if (description) node.description = description;
      const technology = typeof candidate.technology === 'string' ? cleanTechnology(candidate.technology) : undefined;
      if (technology) node.technology = technology;
    }

    if (type === 'group') {
      // The product a Boundary is, one line like any technology. No description: a Boundary has a
      // title and nothing under it.
      const technology = typeof candidate.technology === 'string' ? cleanTechnology(candidate.technology) : undefined;
      if (technology) node.technology = technology;
    }

    // Absent stays absent, same reasoning as `semanticsOrigin` below: a document saved before
    // this field existed has no way to say its label was auto-generated, so it's left with no
    // marker at all — `DraftNode.textOrigin`'s own doc comment covers why that reads as
    // `'explicit'` wherever it's consulted, rather than defaulting the field itself to that value.
    const textOrigin = oneOfOptional<'auto' | 'explicit'>(candidate.textOrigin, ['auto', 'explicit']);
    if (textOrigin !== undefined) node.textOrigin = textOrigin;

    // `oneOfOptional`, not `oneOf`, is what this needs: a node's own accent is
    // an explicit override of its type's default colour, and neutral (grey)
    // is one of the choices a user can make, not a synonym for "unset". Using
    // `oneOf`'s forced fallback and then treating that fallback as "leave it
    // off" made an explicit choice of neutral indistinguishable from never
    // having set one, so it never survived a save/reload round trip (which
    // always passes through here) — the node would revert to its type's own
    // default colour (e.g. teal for a Service) instead of staying grey.
    const accent = oneOfOptional<Accent>(candidate.accent, ACCENTS);
    if (accent !== undefined) node.accent = accent;

    // An empty one is no parent: the second pass skips it as it skips none at all, so it stayed
    // on the node and was written back into the file on every save.
    if (typeof candidate.parentId === 'string' && candidate.parentId) {
      // Resolved in a second pass, once every node id is known.
      node.parentId = candidate.parentId;
    }

    Object.assign(node, validateAttachableFields(candidate, type));

    if (type === 'group') {
      node.boundaryPreset = oneOf<BoundaryPreset>(candidate.boundaryPreset, BOUNDARY_PRESETS, 'boundary');
      // The size it opens to is read like any other. One that is unreadable leaves the Boundary open, at
      // the size it has: smaller than it was, and nothing hidden.
      const folded = isRecord(candidate.folded) ? candidate.folded : undefined;
      if (folded && typeof folded.width === 'number' && typeof folded.height === 'number' && Number.isFinite(folded.width) && Number.isFinite(folded.height)) {
        node.folded = {
          width: Math.round(clamp(folded.width, LIMITS.minNodeSize, LIMITS.maxNodeSize)),
          height: Math.round(clamp(folded.height, LIMITS.minNodeSize, LIMITS.maxNodeSize)),
        };
      }
    }
    if (type === 'service') node.serviceKind = oneOf<ServiceKind>(candidate.serviceKind, SERVICE_KINDS, 'generic');
    if (type === 'service' || node.boundaryPreset === 'cluster') {
      const replicas = candidate.replicas;
      if (typeof replicas === 'number' && Number.isInteger(replicas) && replicas >= 2) {
        node.replicas = Math.min(replicas, LIMITS.maxReplicas);
      }
    }
    if ((type === 'service' || type === 'database' || type === 'queue') && (candidate.kindOrigin === 'technology' || candidate.kindOrigin === 'inferred')) {
      node.kindOrigin = candidate.kindOrigin;
    }
    if (type === 'database') {
      node.databaseKind = oneOf<DatabaseKind>(candidate.databaseKind, DATABASE_KINDS, 'generic');
    }
    if (type === 'queue') {
      node.queueKind = oneOf<QueueKind>(candidate.queueKind, QUEUE_KINDS, 'queue');
      const deliveryRole = oneOfOptional<DeliveryRole>(candidate.deliveryRole, DELIVERY_ROLES);
      if (deliveryRole) node.deliveryRole = deliveryRole;
    }
    if (type === 'actor') {
      node.actorKind = oneOf<ActorKind>(candidate.actorKind, ACTOR_KINDS, 'human');
      const actorFrame = oneOfOptional<ActorFrame>(candidate.actorFrame, ACTOR_FRAMES);
      if (actorFrame !== undefined) node.actorFrame = actorFrame;
    }
    if (type === 'component') {
      node.componentKind = oneOf<ComponentKind>(candidate.componentKind, COMPONENT_KINDS, 'generic');
    }
    if (type === 'artifact') {
      node.artifactKind = oneOf<ArtifactKind>(candidate.artifactKind, ARTIFACT_KINDS, 'file');
    }
    if (type === 'text' && candidate.annotation === true) {
      node.annotation = true;
    }
    if (candidate.held === true) node.held = true;
    if (type === 'ellipse') {
      // Read on its own, never against the other Junctions: a shared session checks one node at a
      // time (`collab/sanitize.ts`), and a group of one is a Junction waiting for its counterpart.
      const link = safeId(candidate.link);
      if (link) node.link = link;
    }
    if (isArchitecture(node)) {
      // The thing this shape is a drawing of. Read on its own for the same reason a Junction's
      // link is: a shared session checks one shape at a time, and a thing drawn once is no error.
      // Held to what a node id is, because the first group a shape founds is named by its own id.
      const same = safeNodeId(candidate.same);
      if (same) {
        node.same = same;
        // Only beside `same`: a shape that is its own thing has no other drawings to differ from.
        if (candidate.ownName === true) node.ownName = true;
      }
      // A fact about this drawing, read on its own: whether the part exists is the file's to say
      // (`document/proposed.ts`), never one shape's against another's.
      if (candidate.proposed === true) node.proposed = true;
      const kept = parseKept(candidate.kept, 'node');
      if (kept) node.kept = kept;
      const owner = cleanOwner(candidate.owner);
      if (owner) node.owner = owner;
      const links = parseLinks(candidate.links);
      if (links) node.links = links;
    }
    if (canClassify(node)) {
      const classifications = cleanClassifications(candidate.classifications);
      if (classifications) node.classifications = classifications;
    }
    // How the part stands among others like it, and the scope a Boundary fails in. Read on its
    // own, like `link` and `same`: a set is an id on each member, never checked against the rest.
    Object.assign(node, standingOfNode(candidate, node));
    if (type === 'text') {
      const textRole = oneOfOptional<TextRole>(candidate.textRole, TEXT_ROLES);
      if (textRole !== undefined) node.textRole = textRole;
      const textAlign = oneOfOptional<TextAlign>(candidate.textAlign, TEXT_ALIGNS);
      if (textAlign !== undefined) node.textAlign = textAlign;
      if (candidate.textBold === true) node.textBold = true;
      if (candidate.textItalic === true) node.textItalic = true;
      const textFont = oneOfOptional<TextFont>(candidate.textFont, TEXT_FONTS);
      if (textFont !== undefined) node.textFont = textFont;
      const textBackground = oneOfOptional<TextBackground>(candidate.textBackground, TEXT_BACKGROUNDS);
      if (textBackground !== undefined) node.textBackground = textBackground;
    }

    if (type === 'sequence') {
      const read = normalizeSequence(candidate.sequence);
      node.sequence = read.sequence;
      droppedSequenceParts += read.dropped;
    }

    const nodeAttachments = parseAttachments(candidate.attachments, LIMITS.maxAttachmentsPerNode);
    droppedAttachments += nodeAttachments.dropped;
    renamedAttachments += nodeAttachments.renamed;
    truncatedAttachments += nodeAttachments.truncated;
    if (nodeAttachments.attachments.length > 0) node.attachments = nodeAttachments.attachments;

    // Held over rather than validated here — see `PendingInside`.
    if (candidate.inside !== undefined) {
      if (isRecord(candidate.inside) && CAN_HOLD_INSIDE.includes(type)) {
        ctx.pending.push({ node, raw: candidate.inside, depth: ctx.depth + 1 });
      } else {
        droppedInsides += 1;
      }
    }

    const nodeEvidence = parseEvidence(candidate.evidence);
    if (nodeEvidence) node.evidence = nodeEvidence;
    nodes.push(node);
  }

  // Second pass: resolve parents, dropping dangling, self-, non-boundary and cyclic links.
  let droppedParents = 0;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const node of nodes) {
    if (!node.parentId) continue;
    const mapped = nodeIdRemap.get(node.parentId);
    // Only a boundary contains anything: delete cascades through `parentId`, so a note
    // "inside" a service would vanish with it.
    if (!mapped || mapped === node.id || byId.get(mapped)?.type !== 'group') {
      delete node.parentId;
      droppedParents += 1;
      continue;
    }
    node.parentId = mapped;
  }
  // A participant's link follows a shape whose id was reissued above. One that leads nowhere is
  // kept: see `SeqParticipant.ref`.
  for (const node of nodes) {
    if (!node.sequence) continue;
    for (const participant of node.sequence.participants) {
      const mapped = participant.ref ? nodeIdRemap.get(participant.ref) : undefined;
      if (mapped && mapped !== participant.ref) participant.ref = mapped;
    }
  }
  // A link is only broken where the node itself sits on the cycle. A node whose chain merely
  // leads into a cycle keeps its parent — the cycle is cut at one of its own members instead.
  for (const node of nodes) {
    if (!node.parentId) continue;
    const visited = new Set<string>();
    let cursor = byId.get(node.parentId);
    // Bounded: a cycle longer than the depth limit is cut by the depth pass below, and an unbounded
    // walk here made a hostile chain of thousands of boundaries quadratic.
    for (let steps = 0; cursor && steps <= LIMITS.maxGroupDepth && !visited.has(cursor.id); steps += 1) {
      if (cursor.id === node.id) {
        delete node.parentId;
        droppedParents += 1;
        break;
      }
      visited.add(cursor.id);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
  }
  // Nested too deep: the link that takes it past the limit goes. In list order, each walk bounded, so
  // it costs at most the limit per node — and the same rule as live repair (`collab/repair.ts`).
  for (const node of nodes) {
    if (node.parentId && !withinGroupDepth(node, byId)) {
      delete node.parentId;
      droppedParents += 1;
    }
  }

  /* --------------------------------------------------------------- edges -- */

  const seenEdgeIds = ctx.edgeIds;
  let edges: DraftEdge[] = [];
  let droppedEdges = 0;
  let droppedSelfLoopEdges = 0;
  /** Maps the edge id as written in the file to the id we actually used — flows resolve through this. */
  const edgeIdRemap = new Map<string, string>();
  const compensationParentIds = new Map<string, string>();

  for (const candidate of rawEdges.slice(0, Math.max(0, ctx.budget.edges))) {
    if (!isRecord(candidate)) {
      droppedEdges += 1;
      continue;
    }
    const source =
      typeof candidate.source === 'string' ? nodeIdRemap.get(candidate.source) : undefined;
    const target =
      typeof candidate.target === 'string' ? nodeIdRemap.get(candidate.target) : undefined;
    if (!source || !target || !byId.has(source) || !byId.has(target)) {
      droppedEdges += 1;
      continue;
    }
    // In-app `connect()` already refuses a self-loop; a file can still
    // contain one (hand-edited, or written by a different tool), and nothing
    // downstream (routing, hit-testing) expects a connector with the same
    // node at both ends.
    if (source === target) {
      droppedSelfLoopEdges += 1;
      continue;
    }

    const originalEdgeId = typeof candidate.id === 'string' ? candidate.id : null;
    let id = safeId(candidate.id);
    if (!id || seenEdgeIds.has(id)) {
      id = createId('e');
      renamedEdges += 1;
    }
    seenEdgeIds.add(id);
    if (originalEdgeId && !edgeIdRemap.has(originalEdgeId)) edgeIdRemap.set(originalEdgeId, id);

    const edge: DraftEdge = {
      id,
      source,
      target,
      directed: candidate.directed !== false,
      routing: oneOf<EdgeRouting>(candidate.routing, EDGE_ROUTINGS, 'smoothstep'),
    };

    const label = typeof candidate.label === 'string' ? cleanEdgeLabel(candidate.label) : undefined;
    if (label) edge.label = label;

    // See the matching comment on the node's own accent above: `neutral` is a
    // real, explicit choice here too, not an absence to collapse away.
    const accent = oneOfOptional<Accent>(candidate.accent, ACCENTS);
    if (accent !== undefined) edge.accent = accent;

    const condition = text(candidate.condition, LIMITS.maxConditionLength)?.trim();
    if (condition) edge.condition = condition;
    const cadence = text(candidate.cadence, LIMITS.maxCadenceLength)?.trim();
    if (cadence) edge.cadence = cadence;
    if (candidate.portal === true) edge.portal = true;

    const response = text(candidate.response, LIMITS.maxResponseLength)?.trim();
    if (response) edge.response = response;

    if (candidate.hasResponse === true) edge.hasResponse = true;

    if (candidate.async === true) edge.async = true;

    if (isRecord(candidate.details)) {
      const code = text(candidate.details.code, LIMITS.maxCodeLength);
      if (code) {
        edge.details = {
          language: oneOf<CodeLanguage>(candidate.details.language, CODE_LANGUAGES, 'json'),
          code,
        };
      }
    }

    // Unlike node sub-kinds, an absent or unrecognised semantic stays absent
    // rather than being coerced to a fallback value — a freshly-drawn edge
    // has no semantic by default, and an unknown string from a newer format
    // should not silently become e.g. "http".
    const semantic = oneOfOptional<EdgeSemantic>(candidate.semantic, EDGE_SEMANTICS);
    if (semantic) edge.semantic = semantic;
    if (semantic === 'compensates') {
      const parentId = safeId(candidate.compensationFor);
      if (parentId) compensationParentIds.set(id, parentId);
      if (typeof candidate.compensationVisible === 'boolean') edge.compensationVisible = candidate.compensationVisible;
      const name = text(candidate.compensationName, LIMITS.maxCompensationNameLength)?.trim();
      if (name) edge.compensationName = name;
      const protocol = oneOfOptional<'http' | 'calls' | 'grpc'>(candidate.compensationProtocol, ['http', 'calls', 'grpc']);
      if (protocol) edge.compensationProtocol = protocol;
      const description = text(candidate.compensationDescription, LIMITS.maxDescriptionLength)?.trim();
      if (description) edge.compensationDescription = description;
    }

    // Not gated on `semantic === 'deadLetters'` at parse time — same "repair the value, don't
    // reject the field based on a sibling" discipline `response`/`hasResponse` already follow.
    const deliveryAttempts = positiveIntOptional(candidate.deliveryAttempts, 1, 50);
    if (deliveryAttempts !== undefined) edge.deliveryAttempts = deliveryAttempts;

    // Kept whatever the semantic beside them, by the same discipline: a reader asks what the
    // connector is before it reads either (`document/standing.ts`'s `copiesData`).
    const replicationMode = cleanReplicationMode(candidate.replicationMode);
    if (replicationMode) edge.replicationMode = replicationMode;
    const delivery = cleanDelivery(candidate.delivery);
    if (delivery) edge.delivery = delivery;

    // Same discipline as semantic: absent or unrecognised stays absent, not
    // coerced to a fallback kind.
    const kind = oneOfOptional<ConnectorKind>(candidate.kind, CONNECTOR_KINDS);
    if (kind) edge.kind = kind;

    // Same discipline again: absent or unrecognised stays absent — a
    // connector saved before this field existed reads as legacy-explicit via
    // `isEligibleForReinference`, not as blank-and-inferrable.
    const semanticsOrigin = oneOfOptional<'inferred' | 'explicit'>(candidate.semanticsOrigin, [
      'inferred',
      'explicit',
    ]);
    if (semanticsOrigin) edge.semanticsOrigin = semanticsOrigin;

    // Absent means Smart Routing, so an unrecognised value must fall back to
    // absent rather than to a literal — see `DraftEdge.routeMode`. This also
    // carries the override through copy/paste: `clipboardCodec.ts` round-trips
    // a fragment through this same normalizer, so an omission here would
    // silently strip the user's choice on every paste.
    const routeMode = oneOfOptional<RouteMode>(candidate.routeMode, ROUTE_MODES);
    if (routeMode) edge.routeMode = routeMode;

    // Carried through copy/paste for the same reason as `routeMode` above.
    const waypoints = parseWaypoints(candidate.waypoints);
    if (waypoints) edge.waypoints = waypoints;
    const captionAt = normalizeCaptionAt(candidate.captionAt);
    if (captionAt !== undefined) edge.captionAt = captionAt;

    // An end pinned where its shape has no point (a Junction's "left@2", which agent layouts once
    // wrote) is moved onto the one it has, so the connector is drawn rather than dropped.
    const sourceAnchor = parseAnchor(candidate.sourceAnchor);
    if (sourceAnchor) edge.sourceAnchor = anchorOnShape(byId.get(source)?.type, sourceAnchor);
    const targetAnchor = parseAnchor(candidate.targetAnchor);
    if (targetAnchor) edge.targetAnchor = anchorOnShape(byId.get(target)?.type, targetAnchor);

    // The identical `Attachment` shape a node carries, just hosted on a connector.
    const edgeAttachments = parseAttachments(candidate.attachments, LIMITS.maxAttachmentsPerEdge);
    droppedEdgeAttachments += edgeAttachments.dropped;
    renamedAttachments += edgeAttachments.renamed;
    truncatedEdgeAttachments += edgeAttachments.truncated;
    if (edgeAttachments.attachments.length > 0) edge.attachments = edgeAttachments.attachments;

    const edgeEvidence = parseEvidence(candidate.evidence);
    if (edgeEvidence) edge.evidence = edgeEvidence;
    // A person's join of two references stands only while the references it joined are there.
    if (candidate.confirmed === true && confirmedHolds(edge.evidence)) edge.confirmed = true;
    if (candidate.proposed === true) edge.proposed = true;
    const kept = parseKept(candidate.kept, 'edge');
    if (kept) edge.kept = kept;
    edges.push(edge);
  }

  for (const edge of edges) {
    const authoredParent = compensationParentIds.get(edge.id);
    if (authoredParent) edge.compensationFor = edgeIdRemap.get(authoredParent) ?? authoredParent;
  }
  edges = repairCompensationLinks(edges);

  if (unknownTypes > 0) repairs.push(`Drew ${count(unknownTypes, 'shape')} of an unknown type as a note.`);
  if (droppedNodes > 0) repairs.push(`Left out ${count(droppedNodes, 'shape')} that couldn’t be read.`);
  if (renamedNodes > 0) {
    repairs.push(`Told apart ${count(renamedNodes, 'shape')} with a missing or repeated id.`);
  }
  if (droppedParents > 0) repairs.push(`Took ${count(droppedParents, 'shape')} out of a boundary that is missing, nested too deep or inside itself.`);
  if (renamedAttachments > 0) repairs.push(`Told apart ${count(renamedAttachments, 'attachment')} with a missing or repeated id.`);
  if (droppedAttachments > 0) {
    repairs.push(`Left out ${count(droppedAttachments, 'attachment')} that couldn’t be read.`);
  }
  if (truncatedAttachments > 0) {
    repairs.push(`A shape had too many attachments; kept the first ${LIMITS.maxAttachmentsPerNode}.`);
  }
  if (droppedInsides > 0) {
    repairs.push(`Left out what was inside ${count(droppedInsides, 'shape')}: shapes of that kind hold nothing.`);
  }
  if (droppedSequenceParts > 0) {
    repairs.push(`Left out ${count(droppedSequenceParts, 'part')} of a sequence that couldn’t be read.`);
  }
  if (renamedEdges > 0) repairs.push(`Told apart ${count(renamedEdges, 'connector')} with a missing or repeated id.`);
  if (droppedEdges > 0) {
    repairs.push(`Left out ${count(droppedEdges, 'connector')} with nothing at one end.`);
  }
  if (droppedSelfLoopEdges > 0) {
    repairs.push(`Left out ${count(droppedSelfLoopEdges, 'connector')} from a shape to itself.`);
  }
  if (droppedEdgeAttachments > 0) {
    repairs.push(`Left out ${count(droppedEdgeAttachments, 'attachment')} on a connector that couldn’t be read.`);
  }
  if (truncatedEdgeAttachments > 0) {
    repairs.push(`A connector had too many attachments; kept the first ${LIMITS.maxAttachmentsPerEdge}.`);
  }

  /* --------------------------------------------------------------- flows -- */

  const rawFlows = Array.isArray(raw.flows) ? raw.flows : [];
  const flows: DraftFlow[] = [];
  let droppedFlows = 0;
  let droppedFlowSteps = 0;
  let truncatedFlowSteps = 0;
  const seenFlowIds = ctx.flowIds;
  const flowAllowance = Math.max(0, ctx.budget.flows);
  if (rawFlows.length > flowAllowance) {
    repairs.push(`${here} had too many flows; kept the first ${flowAllowance}.`);
  }
  // A raw `variantOf` names another flow by its *authored* id, which may not survive (a duplicate is
  // reassigned above just like any other id) — resolved against this once every flow in the room has
  // its final id, so the hub-and-spoke check below sees the same ids the rest of the file will.
  const flowIdRemap = new Map<string, string>();
  const pendingVariantOf = new Map<string, string>();

  for (const candidateFlow of rawFlows.slice(0, flowAllowance)) {
    if (!isRecord(candidateFlow)) {
      droppedFlows += 1;
      continue;
    }
    const rawId = typeof candidateFlow.id === 'string' ? candidateFlow.id : undefined;
    let id = safeId(candidateFlow.id);
    if (!id || seenFlowIds.has(id)) {
      id = createId('f');
      renamedFlows += 1;
    }
    seenFlowIds.add(id);
    // First claimant keeps the name, as for shapes and connectors: of two flows with one id the
    // first keeps it, so that is the one another flow's `variantOf` means.
    if (rawId && !flowIdRemap.has(rawId)) flowIdRemap.set(rawId, id);
    if (typeof candidateFlow.variantOf === 'string') pendingVariantOf.set(id, candidateFlow.variantOf);
    const title = text(candidateFlow.title, LIMITS.maxFlowTitleLength)?.trim() || 'Untitled flow';
    // Same discipline as a node/edge's own accent: absent or unrecognised
    // stays absent rather than being coerced to a fallback.
    const flowAccent = oneOfOptional<Accent>(candidateFlow.accent, ACCENTS);
    const rawSteps = Array.isArray(candidateFlow.steps) ? candidateFlow.steps : [];

    const steps: DraftFlowStep[] = [];
    const seenStepEdgeIds = new Set<string>();
    const seenStepIds = new Set<string>();
    if (rawSteps.length > LIMITS.maxStepsPerFlow) truncatedFlowSteps += 1;
    for (const candidateStep of rawSteps.slice(0, LIMITS.maxStepsPerFlow)) {
      if (!isRecord(candidateStep)) {
        droppedFlowSteps += 1;
        continue;
      }
      const rawEdgeId = typeof candidateStep.edgeId === 'string' ? candidateStep.edgeId : undefined;
      let edgeId = rawEdgeId ? edgeIdRemap.get(rawEdgeId) : undefined;
      // A primary connector that was dropped, or that duplicates one already
      // used as a primary elsewhere in this flow, is repaired away — but
      // unlike before `extraEdgeIds`/`extraNodeIds`/`viewport` existed, that
      // no longer means dropping the whole step; see below.
      if (edgeId && seenStepEdgeIds.has(edgeId)) edgeId = undefined;
      if (edgeId) seenStepEdgeIds.add(edgeId);

      const rawExtraEdgeIds = Array.isArray(candidateStep.extraEdgeIds) ? candidateStep.extraEdgeIds : [];
      const extraEdgeIds: string[] = [];
      for (const raw of rawExtraEdgeIds.slice(0, LIMITS.maxExtraMembersPerStep)) {
        if (typeof raw !== 'string') continue;
        const mapped = edgeIdRemap.get(raw);
        if (mapped && mapped !== edgeId && !extraEdgeIds.includes(mapped)) extraEdgeIds.push(mapped);
      }

      const rawExtraNodeIds = Array.isArray(candidateStep.extraNodeIds) ? candidateStep.extraNodeIds : [];
      const extraNodeIds: string[] = [];
      for (const raw of rawExtraNodeIds.slice(0, LIMITS.maxExtraMembersPerStep)) {
        if (typeof raw !== 'string') continue;
        const mapped = nodeIdRemap.get(raw);
        if (mapped && byId.has(mapped) && !extraNodeIds.includes(mapped)) extraNodeIds.push(mapped);
      }

      const rawViewport = candidateStep.viewport;
      const viewport = isRecord(rawViewport)
        ? {
            x: clamp(finite(rawViewport.x, 0), -LIMITS.maxCoordinate, LIMITS.maxCoordinate),
            y: clamp(finite(rawViewport.y, 0), -LIMITS.maxCoordinate, LIMITS.maxCoordinate),
            zoom: clamp(finite(rawViewport.zoom, 1), LIMITS.minZoom, LIMITS.maxZoom),
          }
        : undefined;

      // The picture a step shows, fitted to whatever window presents it. Unreadable, it is dropped
      // rather than guessed at: the step then frames itself, as one without it always has.
      const frame = isRecord(candidateStep.frame) ? cleanStepFrame(candidateStep.frame) : undefined;

      // The shape a step goes inside must be one of this room that can hold an inside. The flow it
      // names is in that shape's room, not this one, and is kept as given: it is looked up when the
      // step is played, and one that is not there by then shows the room instead.
      const rawEnter = isRecord(candidateStep.enter) ? candidateStep.enter : undefined;
      const enterNodeId = typeof rawEnter?.nodeId === 'string' ? nodeIdRemap.get(rawEnter.nodeId) : undefined;
      const enterNode = enterNodeId ? byId.get(enterNodeId) : undefined;
      const enter: DraftStepEnter | undefined =
        enterNode && CAN_HOLD_INSIDE.includes(enterNode.type)
          ? { nodeId: enterNode.id, ...(safeId(rawEnter?.flowId) ? { flowId: safeId(rawEnter?.flowId)! } : {}) }
          : undefined;

      // What the step takes down: shapes and Boundaries of this room, each once. One that is gone
      // is dropped, and a step left with none is a step as it always was.
      const rawDown = Array.isArray(candidateStep.down) ? candidateStep.down : [];
      const down: string[] = [];
      for (const raw of rawDown.slice(0, LIMITS.maxStepDown)) {
        if (typeof raw !== 'string') continue;
        const mapped = nodeIdRemap.get(raw);
        if (mapped && byId.has(mapped) && !down.includes(mapped)) down.push(mapped);
      }
      const caption = text(candidateStep.caption, LIMITS.maxLabelLength)?.trim();
      const note = text(candidateStep.note, LIMITS.maxStepNoteLength)?.trim();

      // A step with nothing left to show at all — no primary, no extras, no view of its own, no
      // shape to go inside or to take down — is the only case actually dropped. One that never named
      // anything and has words of its own has lost nothing: it is told over the diagram as it stands
      // (`stepIsOnlyWords`), and what was written in it stays.
      if (!edgeId && extraEdgeIds.length === 0 && extraNodeIds.length === 0 && !viewport && !frame && !enter && down.length === 0) {
        const named = rawEdgeId || rawExtraEdgeIds.length > 0 || rawExtraNodeIds.length > 0 || rawDown.length > 0 || rawViewport || candidateStep.frame || rawEnter;
        if (named || !(caption || note)) {
          droppedFlowSteps += 1;
          continue;
        }
      }

      let stepId = safeId(candidateStep.id);
      if (!stepId || seenStepIds.has(stepId)) {
        stepId = createId('fs');
        renamedSteps += 1;
      }
      seenStepIds.add(stepId);

      const step: DraftFlowStep = { id: stepId };
      if (edgeId) step.edgeId = edgeId;
      if (extraEdgeIds.length > 0) step.extraEdgeIds = extraEdgeIds;
      if (extraNodeIds.length > 0) step.extraNodeIds = extraNodeIds;
      // One view of its own, never two: a frame is what is shown, and the older camera beside it
      // would only be something to disagree with.
      if (frame) step.frame = frame;
      else if (viewport) step.viewport = viewport;
      if (enter) step.enter = enter;
      if (caption) step.caption = caption;
      if (note) step.note = note;
      const show = oneOfOptional<StepShow>(candidateStep.show, STEP_SHOWS);
      if (show) step.show = show;
      if (down.length > 0) step.down = down;
      steps.push(step);
    }

    const flow: DraftFlow = { id, title, steps };
    if (flowAccent !== undefined) flow.accent = flowAccent;
    if (candidateFlow.buildUp === true) flow.buildUp = true;
    flows.push(flow);
  }

  // Hub-and-spoke, enforced by construction rather than a cycle walk: a variant's target may never
  // itself be a variant, and a flow that already has variants may not become one. Resolved in array
  // order, so of two flows each naming the other, or a chain A → B → C, only the first link processed
  // survives — every later one meets a flow that is already one side of a link.
  const flowsById = new Map(flows.map((f) => [f.id, f]));
  let droppedVariantOf = 0;
  for (const [flowId, rawVariantOf] of pendingVariantOf) {
    const targetId = flowIdRemap.get(rawVariantOf) ?? rawVariantOf;
    const target = targetId === flowId ? undefined : flowsById.get(targetId);
    const hasVariants = flows.some((f) => f.variantOf === flowId);
    if (target && target.variantOf === undefined && !hasVariants) flowsById.get(flowId)!.variantOf = targetId;
    else droppedVariantOf += 1;
  }
  if (droppedVariantOf > 0) repairs.push(`Left out ${count(droppedVariantOf, 'link')} from a flow to the one it varies: it pointed at itself, at another variant, or at nothing.`);

  if (renamedFlows > 0) repairs.push(`Told apart ${count(renamedFlows, 'flow')} with a missing or repeated id.`);
  if (renamedSteps > 0) repairs.push(`Told apart ${count(renamedSteps, 'flow step')} with a missing or repeated id.`);
  if (droppedFlows > 0) repairs.push(`Left out ${count(droppedFlows, 'flow')} that couldn’t be read.`);
  if (droppedFlowSteps > 0) {
    repairs.push(`Left out ${count(droppedFlowSteps, 'flow step')} that couldn’t be read or had nothing left to show.`);
  }
  if (truncatedFlowSteps > 0) {
    repairs.push(`${count(truncatedFlowSteps, 'flow')} had too many steps; kept the first ${LIMITS.maxStepsPerFlow} of each.`);
  }

  /* ----------------------------------------------------------------- ink -- */

  /*
   * Handwritten strokes, per room like flows. Repaired stroke by stroke (`parseInkStroke`); one that
   * cannot be read is dropped and reported, never the room. Ids are unique across the file, as for
   * every other element, so a collaborator's change can name a stroke without saying where it is.
   */
  const ink: NonNullable<DraftDocument['ink']> = [];
  {
    const rawInk = Array.isArray(raw.ink) ? raw.ink : [];
    const allowance = Math.max(0, ctx.budget.ink);
    if (rawInk.length > allowance) {
      repairs.push(`${here} had more sketch strokes than a canvas holds; kept the first ${allowance}.`);
    }
    let droppedInk = 0;
    for (const candidate of rawInk.slice(0, allowance)) {
      let id = isRecord(candidate) ? safeId(candidate.id) : null;
      if (!id || ctx.inkIds.has(id)) id = createId(INK_ID_PREFIX);
      const stroke = parseInkStroke(candidate, id);
      if (!stroke) {
        droppedInk += 1;
        continue;
      }
      ctx.inkIds.add(stroke.id);
      ink.push(stroke);
    }
    if (droppedInk > 0) repairs.push(`Left out ${count(droppedInk, 'sketch stroke')} that couldn’t be read.`);
  }

  /* --------------------------------------------------------- open points -- */

  /*
   * Root-only, unlike flows — a room is a room, but the meeting is the file: a point may concern shapes in
   * several rooms, so it belongs to the file. Targets are only shape-checked here — whether each
   * still points at something is settled once every room is in, below — and a point that ends up
   * with none is dropped there rather than kept as a marker on nothing.
   */
  const openPoints: OpenPoint[] = [];
  if (isRoot) {
    const rawPoints = Array.isArray(raw.openPoints) ? raw.openPoints : [];
    let droppedPoints = 0;
    const seenPointIds = new Set<string>();
    if (rawPoints.length > LIMITS.maxOpenPoints) {
      repairs.push(`The diagram had too many open points; kept the first ${LIMITS.maxOpenPoints}.`);
    }
    for (const candidate of rawPoints.slice(0, LIMITS.maxOpenPoints)) {
      if (!isRecord(candidate)) {
        droppedPoints += 1;
        continue;
      }
      const kind = oneOfOptional<OpenPointKind>(candidate.kind, OPEN_POINT_KINDS);
      if (!kind) {
        droppedPoints += 1;
        continue;
      }
      const rawTargets = Array.isArray(candidate.targets) ? candidate.targets : [];
      const targets: OpenPointTarget[] = [];
      for (const entry of rawTargets) {
        if (!isRecord(entry)) continue;
        const targetId = safeId(entry.id);
        if (targetId && (entry.kind === 'node' || entry.kind === 'edge')) targets.push({ kind: entry.kind, id: targetId });
      }
      if (targets.length === 0) {
        droppedPoints += 1;
        continue;
      }
      let id = safeId(candidate.id) ?? createId(OPEN_POINT_ID_PREFIX);
      if (seenPointIds.has(id)) id = createId(OPEN_POINT_ID_PREFIX);
      seenPointIds.add(id);

      // Every readable target for now: the cap waits until the ones that lead nowhere are gone (below).
      const point: OpenPoint = { id, kind, targets };
      const context = text(candidate.context, LIMITS.maxOpenPointContextLength);
      const normalizedContext = context === undefined ? '' : normalizeOpenPointText(context);
      if (normalizedContext) point.context = normalizedContext;
      if (candidate.resolved === true) point.resolved = true;
      const resolution = text(candidate.resolution, LIMITS.maxOpenPointContextLength);
      const normalizedResolution = resolution === undefined ? '' : normalizeOpenPointText(resolution);
      if (normalizedResolution) point.resolution = normalizedResolution;
      const replies = parseReplies(candidate.replies);
      if (replies) point.replies = replies;
      openPoints.push(point);
    }
    if (droppedPoints > 0) {
      repairs.push(`Left out ${count(droppedPoints, 'open point')} that couldn’t be read or had nothing to be about.`);
    }
  }

  /* ------------------------------------------------------------ document -- */

  const viewportRaw = isRecord(raw.viewport) ? raw.viewport : {};
  const settingsRaw = isRecord(raw.settings) ? raw.settings : {};

  const document: DraftDocument = {
    format: DRAFT_FORMAT,
    version: CURRENT_VERSION,
    metadata: {
      id: safeId(meta.id) ?? createId('d'),
      title: typeof meta.title === 'string' ? cleanTitle(meta.title) : DEFAULT_TITLE,
      createdAt,
      updatedAt: Math.max(createdAt, dated(meta.updatedAt)),
      ...(safeId(meta.projectId) ? { projectId: safeId(meta.projectId)! } : {}),
      ...(originOf(meta.origin) ? { origin: originOf(meta.origin)! } : {}),
    },
    nodes,
    edges,
    viewport: {
      x: clamp(finite(viewportRaw.x, 0), -LIMITS.maxCoordinate, LIMITS.maxCoordinate),
      y: clamp(finite(viewportRaw.y, 0), -LIMITS.maxCoordinate, LIMITS.maxCoordinate),
      zoom: clamp(finite(viewportRaw.zoom, 1), LIMITS.minZoom, LIMITS.maxZoom),
    },
    settings: {
      showSequence: settingsRaw.showSequence !== false,
      grid: oneOf<GridMode>(settingsRaw.grid, GRID_MODES, 'dots'),
    },
    flows,
    ...(ink.length > 0 ? { ink } : {}),
    openPoints,
    // Absent stays absent: a view with no level behaves exactly as every canvas did before
    // levels existed, and nothing here ever invents one.
    ...(() => {
      const level = oneOfOptional<ViewLevel>(raw.level, VIEW_LEVELS);
      return level === undefined ? {} : { level };
    })(),
    // The file's own look, read at the root only: a room is drawn the way its file is. Absent stays
    // absent, which is what keeps an unstyled diagram following the device that opens it.
    ...(() => {
      if (!isRoot) return {};
      const { style, repairs: styleRepairs } = normalizeStyle(raw.style);
      repairs.push(...styleRepairs);
      return style === undefined ? {} : { style };
    })(),
    // The sources the file is connected to, read at the root only and rebuilt from an id and a name
    // each: nothing else written beside them is kept. Absent stays absent.
    ...(() => {
      if (!isRoot) return {};
      const { sources, repairs: sourceRepairs } = normalizeSources(raw.sources);
      repairs.push(...sourceRepairs);
      return sources === undefined ? {} : { sources };
    })(),
  };

  // What this room kept comes off the file's allowance before any room inside it is looked at.
  ctx.budget.nodes -= nodes.length;
  ctx.budget.edges -= edges.length;
  ctx.budget.flows -= flows.length;
  ctx.budget.ink -= ink.length;
  if (isRoot) {
    drainInsides(ctx, repairs);
    // Every room is read: a join stands only on references of two sources this file lists.
    const held = heldJoins(document);
    document.nodes = held.nodes;
    document.edges = held.edges;
    // Only now does `ctx` know every id in the file, rooms included, so only now can a target be told
    // from a dangling one. An open point is *about* its targets: an attachment to a shape that is gone
    // is dropped, and a point with none left is dropped with it
    // — a marker on nothing would be a lie the canvas could never show. Shared points keep going
    // on whatever they still concern.
    let strandedTargets = 0;
    let orphanedPoints = 0;
    const survivingPoints: OpenPoint[] = [];
    for (const point of document.openPoints) {
      const live = point.targets.filter((target) => (target.kind === 'node' ? ctx.nodeIds : ctx.edgeIds).has(target.id));
      strandedTargets += point.targets.length - live.length;
      if (live.length === 0) {
        orphanedPoints += 1;
        continue;
      }
      // Capped after the dangling ones are out, not before: a point whose first forty attachments had
      // all gone lost the one that was still there, and the point with it.
      point.targets = normalizeTargets(live);
      survivingPoints.push(point);
    }
    if (survivingPoints.length !== document.openPoints.length) document.openPoints = survivingPoints;
    if (strandedTargets > 0) {
      repairs.push(
        `Open points let go of ${count(strandedTargets, 'thing')} no longer here${orphanedPoints > 0 ? `; left out ${count(orphanedPoints, 'point')} with nothing left to be about` : ''}.`,
      );
    }
  }

  return { ok: true, document, repairs };
}
