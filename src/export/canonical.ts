/**
 * The canonical shape of a `.draftcanvas` file: every object written with its keys in one fixed
 * order, whatever order the in-memory objects happened to acquire them in.
 *
 * Two documents that mean the same thing must serialize to the same bytes — that is what makes a
 * file diffable in a repository and lets the desktop tell "unchanged" from "changed" by comparing
 * text. An object's key order is an accident of how it was built (a spread here, a migration
 * there, a `validate.ts` pass on import), so nothing about it may reach the file.
 *
 * The order is the one `document/types.ts` declares: `id` first, then the interface's fields in
 * declaration order. A key the interface doesn't name (a field from a newer build, kept by a
 * lenient reader) goes after the known ones, sorted, with its own value deep-sorted the same way.
 * A key whose value is `undefined` is not written at all — "absent" is the only spelling of none.
 */
import { canonicalSources } from '../document/sources';
import { canonicalStyle } from '../document/style';
import type {
  Attachment,
  DraftDocument,
  DraftEdge,
  DraftFlow,
  DraftFlowStep,
  DraftStepEnter,
  DraftStepFrame,
  DraftInk,
  DraftInside,
  DraftNode,
  DraftSequence,
  DraftSettings,
  DraftViewport,
  EdgeAnchor,
  EdgeDetails,
  NodeLink,
  OpenPoint,
  OpenPointReply,
  OpenPointTarget,
  SeqFragment,
  SeqGroup,
  SeqMessage,
  SeqNote,
  SeqOperand,
  SeqParticipant,
} from '../document/types';

type Plain = Record<string, unknown>;

/** Every key of `T`, in the order `types.ts` declares them — `satisfies` keeps the list complete. */
type KeysOf<T> = readonly (keyof T & string)[];

const VIEWPORT_KEYS = ['x', 'y', 'zoom'] as const satisfies KeysOf<DraftViewport>;
const ANCHOR_KEYS = ['side', 'offset', 'participantId'] as const satisfies KeysOf<EdgeAnchor>;
const EDGE_DETAILS_KEYS = ['language', 'code'] as const satisfies KeysOf<EdgeDetails>;
const ATTACHMENT_KEYS = ['id', 'type', 'text', 'noteKind', 'language', 'code', 'accent', 'width', 'height'] as const satisfies KeysOf<Attachment>;
const NODE_KEYS = [
  'id',
  'type',
  'x',
  'y',
  'width',
  'height',
  'z',
  'parentId',
  'text',
  'description',
  'technology',
  'kindOrigin',
  'textOrigin',
  'accent',
  'noteKind',
  'language',
  'code',
  'serviceKind',
  'replicas',
  'databaseKind',
  'queueKind',
  'actorKind',
  'actorFrame',
  'componentKind',
  'artifactKind',
  'boundaryPreset',
  'failureDomain',
  'folded',
  'attachments',
  'evidence',
  'deliveryRole',
  'annotation',
  'textRole',
  'textAlign',
  'textBold',
  'textItalic',
  'textFont',
  'textBackground',
  'inside',
  'sequence',
  'held',
  'link',
  'same',
  'ownName',
  'proposed',
  'kept',
  'owner',
  'links',
  'classifications',
  'standsAs',
  'standsWith',
  'succession',
  'successionOrder',
  'durability',
  'recovery',
] as const satisfies KeysOf<DraftNode>;
const NODE_LINK_KEYS = ['title', 'url'] as const satisfies KeysOf<NodeLink>;
const SEQUENCE_KEYS = ['participants', 'groups', 'items', 'numberMessages'] as const satisfies KeysOf<DraftSequence>;
const SEQ_PARTICIPANT_KEYS = [
  'id',
  'name',
  'type',
  'serviceKind',
  'databaseKind',
  'queueKind',
  'deliveryRole',
  'actorKind',
  'componentKind',
  'technology',
  'kindOrigin',
  'accent',
  'ref',
] as const satisfies KeysOf<SeqParticipant>;
const SEQ_GROUP_KEYS = ['id', 'name', 'accent', 'participantIds'] as const satisfies KeysOf<SeqGroup>;
// One order for the three kinds of item, so every item starts `id`, `t` and reads on from there.
const SEQ_ITEM_KEYS = [
  'id',
  't',
  'from',
  'to',
  'kind',
  'label',
  'replyTo',
  'attachments',
  'activate',
  'deactivate',
  'kindOrigin',
  'operator',
  'covers',
  'operands',
  'text',
  'over',
  'side',
] as const satisfies readonly (keyof SeqMessage | keyof SeqFragment | keyof SeqNote)[];
const SEQ_OPERAND_KEYS = ['id', 'guard', 'items'] as const satisfies KeysOf<SeqOperand>;
const EDGE_KEYS = [
  'id',
  'source',
  'target',
  'label',
  'directed',
  'routing',
  'accent',
  'details',
  'semantic',
  'compensationFor',
  'compensationVisible',
  'compensationName',
  'compensationProtocol',
  'compensationDescription',
  'condition',
  'cadence',
  'portal',
  'response',
  'hasResponse',
  'kind',
  'async',
  'sourceAnchor',
  'targetAnchor',
  'routeMode',
  'waypoints',
  'captionAt',
  'semanticsOrigin',
  'attachments',
  'evidence',
  'confirmed',
  'proposed',
  'kept',
  'deliveryAttempts',
  'replicationMode',
  'delivery',
] as const satisfies KeysOf<DraftEdge>;
const STEP_KEYS = ['id', 'edgeId', 'extraEdgeIds', 'extraNodeIds', 'viewport', 'frame', 'enter', 'caption', 'note', 'show', 'down'] as const satisfies KeysOf<DraftFlowStep>;
const STEP_FRAME_KEYS = ['x', 'y', 'width', 'height'] as const satisfies KeysOf<DraftStepFrame>;
const STEP_ENTER_KEYS = ['nodeId', 'flowId'] as const satisfies KeysOf<DraftStepEnter>;
const FLOW_KEYS = ['id', 'title', 'steps', 'accent', 'variantOf', 'buildUp'] as const satisfies KeysOf<DraftFlow>;
const INSIDE_KEYS = ['nodes', 'edges', 'flows', 'ink', 'viewport', 'level'] as const satisfies KeysOf<DraftInside>;
const INK_KEYS = ['id', 'tool', 'color', 'size', 'x', 'y', 'points', 'pressure'] as const satisfies KeysOf<DraftInk>;
const SETTINGS_KEYS = ['showSequence', 'grid'] as const satisfies KeysOf<DraftSettings>;
const OPEN_POINT_TARGET_KEYS = ['kind', 'id'] as const satisfies KeysOf<OpenPointTarget>;
const OPEN_POINT_KEYS = ['id', 'kind', 'context', 'targets', 'resolved', 'resolution', 'replies'] as const satisfies KeysOf<OpenPoint>;
const OPEN_POINT_REPLY_KEYS = ['id', 'by', 'text', 'at'] as const satisfies KeysOf<OpenPointReply>;

type Nested = Partial<Record<string, (value: unknown) => unknown>>;

/** Whatever this file has no order for: keys sorted, all the way down, arrays kept in order. */
function deepSorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(deepSorted);
  if (value === null || typeof value !== 'object') return value;
  const source = value as Plain;
  const out: Plain = {};
  for (const key of Object.keys(source).sort()) {
    if (source[key] !== undefined) out[key] = deepSorted(source[key]);
  }
  return out;
}

/**
 * `value` rewritten with `known` first (in that order, skipping what it lacks), then any other
 * key sorted. `nested` says how a known key's value is itself canonicalized; an unknown key's
 * value is deep-sorted.
 */
function ordered(value: object, known: readonly string[], nested: Nested = {}): Plain {
  const source = value as Plain;
  const out: Plain = {};
  const put = (key: string, canonical: (v: unknown) => unknown) => {
    const raw = source[key];
    if (raw !== undefined) out[key] = canonical(raw);
  };
  for (const key of known) {
    if (key in source) put(key, nested[key] ?? ((v) => v));
  }
  const extra = Object.keys(source).filter((key) => !known.includes(key)).sort();
  for (const key of extra) put(key, deepSorted);
  return out;
}

const list =
  (each: (value: unknown) => unknown) =>
  (value: unknown): unknown =>
    Array.isArray(value) ? value.map(each) : deepSorted(value);

const orderedIfObject =
  (known: readonly string[], nested: Nested = {}) =>
  (value: unknown): unknown =>
    value !== null && typeof value === 'object' && !Array.isArray(value) ? ordered(value, known, nested) : deepSorted(value);

const viewport = orderedIfObject(VIEWPORT_KEYS);
const anchor = orderedIfObject(ANCHOR_KEYS);
const attachment = orderedIfObject(ATTACHMENT_KEYS);
const attachments = list(attachment);
const edge = orderedIfObject(EDGE_KEYS, {
  evidence: deepSorted,
  details: orderedIfObject(EDGE_DETAILS_KEYS),
  sourceAnchor: anchor,
  targetAnchor: anchor,
  attachments,
});
const step = orderedIfObject(STEP_KEYS, { viewport, frame: orderedIfObject(STEP_FRAME_KEYS), enter: orderedIfObject(STEP_ENTER_KEYS) });
const flow = orderedIfObject(FLOW_KEYS, { steps: list(step) });
const flows = list(flow);
const edges = list(edge);
const ink = list(orderedIfObject(INK_KEYS));
const openPoint = orderedIfObject(OPEN_POINT_KEYS, { targets: list(orderedIfObject(OPEN_POINT_TARGET_KEYS)), replies: list(orderedIfObject(OPEN_POINT_REPLY_KEYS)) });

// An item may be a fragment, whose branches hold items.
function sequenceItem(value: unknown): unknown {
  return orderedIfObject(SEQ_ITEM_KEYS, {
    attachments,
    operands: list(orderedIfObject(SEQ_OPERAND_KEYS, { items: list(sequenceItem) })),
  })(value);
}
const sequence = orderedIfObject(SEQUENCE_KEYS, {
  participants: list(orderedIfObject(SEQ_PARTICIPANT_KEYS)),
  groups: list(orderedIfObject(SEQ_GROUP_KEYS)),
  items: list(sequenceItem),
});

// `node` and `inside` refer to each other: a room holds nodes, and a node may hold a room.
function node(value: unknown): unknown {
  return orderedIfObject(NODE_KEYS, { attachments, evidence: deepSorted, inside, sequence, links: list(orderedIfObject(NODE_LINK_KEYS)), classifications: deepSorted })(value);
}
function inside(value: unknown): unknown {
  return orderedIfObject(INSIDE_KEYS, { nodes: list(node), edges, flows, ink, viewport })(value);
}

const settings = orderedIfObject(SETTINGS_KEYS);

/** The body of a document, every level in canonical key order. `format`, `version` and `metadata`
 *  are the serializer's own to write, so this covers the rest. */
export const canonical = {
  nodes: list(node) as (nodes: DraftNode[]) => unknown,
  edges: edges as (edges: DraftEdge[]) => unknown,
  viewport: viewport as (viewport: DraftViewport) => unknown,
  settings: settings as (settings: DraftSettings) => unknown,
  flows: flows as (flows: DraftFlow[]) => unknown,
  ink: ink as (strokes: DraftInk[]) => unknown,
  openPoints: list(openPoint) as (points: OpenPoint[]) => unknown,
  // A style orders its own keys: the check that makes it safe is also what makes it canonical.
  style: canonicalStyle,
  // Id then name, in id order: the one order the list is kept in.
  sources: canonicalSources,
} satisfies Partial<Record<keyof DraftDocument, unknown>>;
