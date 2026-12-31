/**
 * Reading an agent's request: every field checked, every reference resolved, every bound enforced —
 * before anything is laid out or changed. What comes back is typed and trustworthy; what doesn't is
 * refused with the JSON path of each problem, so a single correction round fixes all of them.
 *
 * Permissive about architecture, strict about structure. An unusual pairing (a queue feeding a topic,
 * a component at context level) is the person's call and at most an advisory later on. A reference to
 * nothing, a containment cycle, an unknown type or text past its limit is refused here.
 */

import { canClassify, cleanClassifications } from '../document/classifications';
import {
  ACCENTS,
  CODE_LANGUAGES,
  CONNECTOR_KINDS,
  EDGE_SEMANTICS,
  OPEN_POINT_KINDS,
  TEXT_ALIGNS,
  TEXT_BACKGROUNDS,
  TEXT_FONTS,
  TEXT_ROLES,
  STEP_SHOWS,
  type Accent,
  type AttachableType,
  type CodeLanguage,
  type ConnectorKind,
  type EdgeSemantic,
  type NoteKind,
  type QueueKind,
  type OpenPointKind,
  type DraftNode,
  type DraftNodeType,
  type NodeLink,
  type StepShow,
  type ViewLevel,
  type Classifications,
} from '../document/types';
import { isArchitecture } from '../document/architectureShapes';
import { cleanOwner, parseLinks, webAddress } from '../document/partContext';
import { LIMITS } from '../document/limits';
import { DEFAULT_TITLE } from '../document/sanitize';
import { safeId } from '../document/validationValues';
import { Problems } from './errors';
import { starterFor, starterIds, starterTaken, type AgentStarter } from './starter';
import { downRule } from './place';
import { mayTakeDown } from '../traffic/outage';
import { isEvidence, EVIDENCE_LIMIT, provenanceAsHeld } from '../document/evidence';
import { DELIVERY_GUARANTEES, DURABILITIES, REPLICATION_MODES, SUCCESSIONS, type DeliveryGuarantee, type Durability, type ReplicationMode, type SourceEvidence, type Succession } from '../document/types';
import { cleanFailureDomain, cleanRecovery, cleanStandsAs } from '../document/standing';
import { CREATE_FIELDS, ROOM_FIELDS, unknownFieldHint } from './fields';
import { readPlace, readRoute, type PlaceSpec, type RouteSpec } from './placement';
import { readSequences, SEQUENCE_LIMITS, type SequenceSpec } from './sequences';
import { ELEMENT_TYPE_NAMES, GROUP_KINDS, LINE_STYLE_NAMES, NOTE_FORM_NAMES, NOTE_KIND_NAMES, resolveType, suggestTypes, type LineStyleName, type NativeShape } from './vocabulary';
import { spelledAs, type ClassSpelling } from '../classifications/names';

/** What one request may carry. Published through `get_capabilities` and the tool schemas. */
export const AGENT_LIMITS = {
  nodesPerRequest: 300,
  relationshipsPerRequest: 600,
  groupsPerRequest: 60,
  flowsPerRequest: 20,
  stepsPerFlow: 60,
  notesPerRequest: 60,
  ...SEQUENCE_LIMITS,
  openPointsPerRequest: 50,
  openPointContextLength: LIMITS.maxOpenPointContextLength,
  openPointTargets: LIMITS.maxOpenPointTargets,
  opsPerRequest: 100,
  attachmentsPerElement: 4,
  idLength: 64,
  labelLength: 120,
  descriptionLength: LIMITS.maxDescriptionLength,
  technologyLength: LIMITS.maxTechnologyLength,
  relationshipLabelLength: 80,
  groupLabelLength: 80,
  noteLength: 1_000,
  codeLength: 4_000,
  flowTitleLength: LIMITS.maxFlowTitleLength,
  captionLength: 120,
  /** A presenter's note on a flow step. As long as the app keeps one, so a step read is a step that can be sent back. */
  stepNoteLength: LIMITS.maxStepNoteLength,
  /** Extra elements, and extra relationships, one flow step may light (each, not together). */
  highlightsPerStep: LIMITS.maxExtraMembersPerStep,
  responseLength: LIMITS.maxResponseLength,
  /** `deliveryAttempts` is a whole number in this range — the inspector's own stepper bounds. */
  deliveryAttempts: { min: 1, max: 50 },
  /** A Service's `replicas`: one instance up to the document's own cap. */
  replicas: { min: 1, max: LIMITS.maxReplicas },
  /** A Junction's `link`: the name of its group. Short: it is an identifier, never shown. */
  linkLength: 64,
  insideDepth: LIMITS.maxInsideDepth,
  /** A captured selection passed back as `scope`: at most this many shapes, and as many relationships. */
  scopeIds: 300,
} as const;

/** New ids an agent chooses. Existing ids — including the editor's own `n_…` ones — are addressed as they are. */
export const NEW_ID = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

export interface AttachmentSpec {
  kind: 'note' | 'code';
  text?: string;
  noteKind?: NoteKind;
  language?: CodeLanguage;
  code?: string;
}

export interface NodeSpec {
  evidence?: SourceEvidence[];
  id: string;
  typeWord: string;
  shape: NativeShape;
  label: string;
  description?: string;
  technology?: string;
  /** Services only; 2 or more (one instance is the default and isn't stored). */
  replicas?: number;
  /** Junctions only: the group it continues in (`DraftNode.link`). */
  link?: string;
  /** Architecture elements only: a change someone proposes, not what exists. */
  proposed?: true;
  owner?: string;
  links?: NodeLink[];
  classifications?: Classifications;
  /** How it stands among others like it (`document/standing.ts`): what a person or a source said. */
  standsAs?: string;
  standsWith?: string;
  succession?: Succession;
  successionOrder?: number;
  durability?: Durability;
  recovery?: string;
  group?: string;
  color?: Accent;
  attachments?: AttachmentSpec[];
  inside?: RoomSpec;
  /** Where it goes, when the request says — see `placement.ts`. */
  place?: PlaceSpec;
}

export interface RelationshipSpec {
  evidence?: SourceEvidence[];
  /** A relation someone proposes, not one that exists. */
  proposed?: true;
  id: string;
  from: string;
  to: string;
  label?: string;
  semantic?: EdgeSemantic;
  kind?: ConnectorKind;
  directed?: boolean;
  async?: boolean;
  condition?: string;
  color?: Accent;
  lineStyle?: LineStyleName;
  /** The reply line of a synchronous call: `true` draws it unlabelled, a string labels it. */
  response?: string | true;
  deliveryAttempts?: number;
  attachments?: AttachmentSpec[];
  /** Its sides and bends, when the request says — see `placement.ts`. */
  route?: RouteSpec;
  compensationFor?: string;
  compensationVisible?: boolean;
  compensationName?: string;
  compensationProtocol?: 'http' | 'calls' | 'grpc';
  compensationDescription?: string;
  /** On a connector that copies data: whether a write waits for the copy. */
  replicationMode?: ReplicationMode;
  /** On a hand-off of messages: what it promises. */
  delivery?: DeliveryGuarantee;
  /** Sent the other way round, from the reader to the topic it reads (`fromReader`). */
  turned?: true;
}

export interface GroupSpec {
  id: string;
  label: string;
  kind: keyof typeof GROUP_KINDS;
  /** What a cluster runs ("Amazon MSK", "Kubernetes"). */
  technology?: string;
  /** How many brokers or nodes a cluster has. */
  replicas?: number;
  /** What fails together inside it, where someone said (`DraftNode.failureDomain`). */
  failureDomain?: string;
  classifications?: Classifications;
  parent?: string;
  color?: Accent;
}

export interface FlowSpec {
  id: string;
  title: string;
  color?: Accent;
  /** The flow this is a named alternative telling of (e.g. a failure path) — see `setFlowVariantOf`
   *  for the hub-and-spoke rule this must still pass once the whole room has been read. */
  variantOf?: string;
  /** The picture is built up as the flow is told — see `DraftFlow.buildUp`. */
  buildUp?: boolean;
  steps: StepSpec[];
}

/**
 * One step of a new flow. A relationship step plays that connector and may light more with it
 * (`extraNodeIds`/`extraEdgeIds`, the Flows panel's "+ Selection"). A spotlight step has no
 * relationship: it lights just its extras — an overview, a boundary, a starting state — and the
 * presentation frames them, as it does any step whose connector is gone.
 */
export interface StepSpec {
  relationship?: string;
  caption?: string;
  /** What the presenter wants to remember to say — see `DraftFlowStep.note`. */
  note?: string;
  /** The element the step goes inside, and the flow of its inside view to play — `DraftFlowStep.enter`.
   *  Whether the element can hold an inside is checked once the room is placed (`place.ts`). */
  inside?: { shape: string; flow?: string };
  /** What of a proposed change the step shows while presenting — `DraftFlowStep.show`. */
  show?: StepShow;
  /** What is down while the step is told — `DraftFlowStep.down`. */
  down?: string[];
  extraNodeIds?: string[];
  extraEdgeIds?: string[];
}

/**
 * What a step takes down while it is told: ids of elements or groups of its view, each once.
 * `undefined` when refused, with the reason said. With the view's `nodes` (an edit of a step of a
 * flow already drawn), an id the Flows panel would not offer (`mayTakeDown`) is refused too; a new
 * flow's are held to it once placed (`place.ts`'s `settleDown`).
 */
export function readStepDown(r: Reader, raw: unknown, at: string, nodeIds: ReadonlySet<string>, nodes?: readonly DraftNode[]): string[] | undefined {
  if (!Array.isArray(raw) || raw.some((id) => typeof id !== 'string')) {
    r.problems.add('INVALID_INPUT', at, 'is a list of element or group ids of this view');
    return undefined;
  }
  const ids = [...new Set(raw as string[])];
  if (ids.length > LIMITS.maxStepDown) {
    r.problems.add('LIMIT_EXCEEDED', at, `takes at most ${LIMITS.maxStepDown} ids: a scenario, not an inventory`);
    return undefined;
  }
  const missing = ids.find((id) => !nodeIds.has(id));
  if (missing !== undefined) {
    r.problems.add('INVALID_REFERENCE', at, `no element or group "${missing}" in this view`);
    return undefined;
  }
  const still = nodes ? ids.find((id) => !mayTakeDown(nodes, id)) : undefined;
  if (still !== undefined) {
    r.problems.add('INVALID_INPUT', at, `"${still}" can't be taken down: ${downRule}`);
    return undefined;
  }
  return ids;
}

/**
 * A step's `note` and `inside` as a new flow gives them. `inside.shape` must be an element of this
 * view; the flow it names is in another view and is looked up when the flow is placed.
 */
export function readStepExtras(r: Reader, step: Json, at: string, known: Lightable): Pick<StepSpec, 'note' | 'inside' | 'show' | 'down'> {
  const out: Pick<StepSpec, 'note' | 'inside' | 'show' | 'down'> = {};
  if (step.down !== undefined && step.down !== null) {
    const down = readStepDown(r, step.down, `${at}/down`, known.nodeIds);
    if (down && down.length > 0) out.down = down;
  }
  if (step.show !== undefined && step.show !== null) {
    const show = r.oneOf(step.show, `${at}/show`, STEP_SHOWS);
    if (show) out.show = show;
  }
  if (step.note !== undefined && step.note !== null) {
    const note = r.text(step.note, `${at}/note`, AGENT_LIMITS.stepNoteLength);
    if (note) out.note = note;
  }
  if (step.inside !== undefined && step.inside !== null) {
    const inside = r.object(step.inside, `${at}/inside`, ['shape', 'flow']);
    if (inside) {
      const shape = typeof inside.shape === 'string' && known.nodeIds.has(inside.shape) ? inside.shape : undefined;
      if (!shape) r.problems.add('INVALID_REFERENCE', `${at}/inside/shape`, typeof inside.shape === 'string' ? `no element "${inside.shape}" in this view` : 'must be an element id');
      // A flow that is not there yet is kept as named (`settleInside` says so), so the name is held
      // to what the app keeps as an id, as a load holds it: trimmed, and no longer than one. Kept
      // as sent, a name of any length went into the file and was gone, with the rest of the way
      // in said to play it, at the next open. An empty name is no flow named, as it always was.
      const flow = typeof inside.flow === 'string' ? safeId(inside.flow) : undefined;
      if (inside.flow !== undefined && (typeof inside.flow !== 'string' || (!flow && inside.flow.trim() !== ''))) {
        r.problems.add('INVALID_INPUT', `${at}/inside/flow`, `must be the id of a flow of that element's inside view (at most ${LIMITS.maxIdLength} characters)`);
      }
      if (shape) out.inside = { shape, ...(flow ? { flow } : {}) };
    }
  }
  return out;
}

/**
 * A note, and how it relates to the diagram — kept to what the document model can actually hold:
 * - `attachTo`: a native attachment (the chip on an element or connector) — it moves, exports and is
 *   removed with its host;
 * - `group`: a member of a boundary, placed inside it (the boundary grows to hold it);
 * - `near`: placed beside an element — placement only; nothing records the link afterwards.
 */
export interface NoteSpec {
  id: string;
  /** The card it is in the editor: a note, a code snippet (`code` + `language`) or a Text label. */
  type: AttachableType;
  /** A note's or a label's words; empty for a code snippet. */
  text: string;
  /** Note kind; `note` for a snippet or a label, which have none. */
  kind: NoteKind;
  code?: string;
  language?: CodeLanguage;
  near?: string;
  group?: string;
  attachTo?: { kind: 'node' | 'edge'; id: string };
  /** A label's look on the canvas. Labels only. */
  style?: LabelStyle;
  /** Its colour: the card's, or the attachment's when it folds onto a host. */
  color?: Accent;
}

/** A Text label's look, as the node fields it sets. */
export type LabelStyle = Partial<Pick<DraftNode, 'textRole' | 'textFont' | 'textBackground' | 'textAlign' | 'textBold' | 'textItalic' | 'accent'>>;

const STYLE_KEYS = ['role', 'font', 'background', 'align', 'bold', 'italic', 'color'] as const;

/**
 * A label's `style` object: its role (body, label, heading, title, technical), font, background,
 * alignment, emphasis and colour. `null` (in an update) is "back to plain", every field cleared.
 * `undefined` when absent or wrong (a problem is recorded).
 */
export function readLabelStyle(r: Reader, value: unknown, at: string): LabelStyle | undefined {
  const item = r.object(value, at, STYLE_KEYS);
  if (!item) return undefined;
  const style: LabelStyle = {};
  const role = r.oneOf(item.role, `${at}/role`, TEXT_ROLES);
  if (role) style.textRole = role;
  const font = r.oneOf(item.font, `${at}/font`, TEXT_FONTS);
  if (font) style.textFont = font;
  const background = r.oneOf(item.background, `${at}/background`, ['none', ...TEXT_BACKGROUNDS] as const);
  if (background && background !== 'none') style.textBackground = background;
  const align = r.oneOf(item.align, `${at}/align`, TEXT_ALIGNS);
  if (align) style.textAlign = align;
  if (r.bool(item.bold, `${at}/bold`)) style.textBold = true;
  if (r.bool(item.italic, `${at}/italic`)) style.textItalic = true;
  const color = r.oneOf(item.color, `${at}/color`, ACCENTS);
  if (color) style.accent = color;
  return style;
}

/** An open point an agent raises: its kind, what it is about (one or more ids), and optional context. */
export interface OpenPointSpec {
  id?: string;
  kind: OpenPointKind;
  context?: string;
  about: string[];
}

export interface RoomSpec {
  level?: Exclude<ViewLevel, 'none'>;
  nodes: NodeSpec[];
  relationships: RelationshipSpec[];
  groups: GroupSpec[];
  flows: FlowSpec[];
  notes: NoteSpec[];
  /** Sequences, each a native sequence element beside the architecture (`sequences.ts`). */
  sequences: SequenceSpec[];
}

export interface LayoutSpec {
  direction: 'right' | 'down';
  /** The caller named the direction — a repair never overrides it. */
  directionChosen?: boolean;
  spacing: 'compact' | 'comfortable' | 'spacious';
  /** Relative placements inherit spacing only when the caller named it; otherwise their gap is 48. */
  spacingChosen?: boolean;
  primaryFlow?: string;
  allowDegraded: boolean;
  /**
   * Keep peer shapes (same type, sub-kind and parent) a uniform size. Left `undefined` when the
   * caller didn't say — each call site resolves its own default: a new diagram or a newly-added
   * block has nothing manual to preserve (default on); an existing diagram being re-arranged keeps
   * whatever sizes it already has unless normalization is explicitly requested (default off). See
   * `peerNormalize` (`agent/place.ts`).
   */
  normalizePeerSizes?: boolean;
  /** The intended presentation frame, `[width, height]` px — see `agent/quality.ts`'s `FitReport`. */
  viewport?: [number, number];
  /**
   * An add may open a gap for a step put into a path: what stands past the gap slides along the
   * reading direction, as Make room does in the editor (`document/makeRoom.ts`). Nothing is laid
   * out again and a position-locked shape stays where it is. `false` keeps every existing shape
   * exactly where it stands; left out, room is made.
   */
  makeRoom?: boolean;
  /** Internal to repair (never read from a request): see `LayoutInput.ties`. */
  ties?: 'align' | 'balance';
  /** Internal (never read from a request): `unlabelled` keeps labelled connectors off shared trunks,
   *  `unshared` keeps them off trunks on a side other connectors use too — arrangements compared
   *  against one with them (see `AnchorOptions.fans`). */
  fans?: 'all' | 'unshared' | 'unlabelled';
  /** Internal (never read from a request): see `LayoutInput.peers`. */
  peers?: 'rank' | 'layer';
  /** Internal (never read from a request): see `LayoutInput.wrap`. */
  wrap?: boolean;
}

export interface StarterSpec {
  id: string;
  prefix: string;
  overrides: Record<string, { label?: string; description?: string; technology?: string }>;
}

export interface CreateSpec extends RoomSpec {
  title: string;
  starter?: StarterSpec;
  layout: LayoutSpec;
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Field readers that record a problem and return `undefined` rather than throwing, so one pass
 *  finds everything wrong with a request. */
/**
 * Lists of operations made by Draft Canvas's own code, which may say where a reference was read
 * from (`trustEvidence`). Held by identity: what arrives as tool input is parsed from text, a new
 * object every time, and is never one of these.
 */
const TRUSTED_EVIDENCE = new WeakSet<object>();

/**
 * Marks `ops` as written here, by code that read a connected source, so the references in them
 * keep `source`, `via` and `dirty`. For `agent/discovered.ts`; nothing an agent sends reaches it.
 */
export function trustEvidence<T extends object>(ops: T): T {
  TRUSTED_EVIDENCE.add(ops);
  return ops;
}

export function evidenceTrusted(ops: unknown): boolean {
  return typeof ops === 'object' && ops !== null && TRUSTED_EVIDENCE.has(ops);
}

/** What an update is told when it wrote references and those three fields were left off them. */
export const EVIDENCE_ORIGIN_DROPPED =
  'Source, via and dirty say Draft Canvas read a reference from a connected source, so they were left off the references written here. An entry read_diagram returned may be sent back as it was.';

export class Reader {
  readonly problems: Problems;
  /** The request was made by Draft Canvas's own reading of a source, not by an agent (`trustEvidence`). */
  trustedEvidence = false;
  /** A reference in the request claimed where it was read from, and the claim was left off. */
  evidenceDropped = false;
  /** A refusal of an unknown type has already given the types there are. */
  typesListed = false;

  constructor(problems: Problems) {
    this.problems = problems;
  }

  fields(value: Json, path: string, allowed: readonly string[]): void {
    for (const key of Object.keys(value)) if (!allowed.includes(key)) this.problems.add('INVALID_INPUT', `${path}/${key}`, `unknown or unsupported field${unknownFieldHint(key, allowed)}`);
  }

  object(value: unknown, path: string, allowed?: readonly string[]): Json | undefined {
    if (isObject(value)) {
      if (allowed) this.fields(value, path, allowed);
      return value;
    }
    this.problems.add('INVALID_INPUT', path, 'must be an object');
    return undefined;
  }

  array(value: unknown, path: string, max: number): unknown[] {
    if (value === undefined) return [];
    if (!Array.isArray(value)) {
      this.problems.add('INVALID_INPUT', path, 'must be an array');
      return [];
    }
    if (value.length > max) {
      this.problems.add('LIMIT_EXCEEDED', path, `at most ${max} items (got ${value.length}); split the work into several requests`);
      return value.slice(0, max);
    }
    return value;
  }

  text(value: unknown, path: string, max: number, options: { required?: boolean; singleLine?: boolean; code?: boolean } = {}): string | undefined {
    if (value === undefined || value === null) {
      if (options.required) this.problems.add('INVALID_INPUT', path, 'is required');
      return undefined;
    }
    if (typeof value !== 'string') {
      this.problems.add('INVALID_INPUT', path, 'must be a string');
      return undefined;
    }
    // Control characters never reach a document (the importer would strip them anyway).
    // oxlint-disable-next-line no-control-regex -- matching them is the point
    let text = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    if (options.singleLine) text = text.replace(/\s+/g, ' ');
    // Code keeps its first line's indentation: only blank lines before it and whitespace after go.
    text = options.code ? text.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd() : text.trim();
    if (!text) {
      if (options.required) this.problems.add('INVALID_INPUT', path, 'must not be empty');
      return undefined;
    }
    if ([...text].length > max) {
      this.problems.add('LIMIT_EXCEEDED', path, `at most ${max} characters (got ${[...text].length}); keep long explanations in a note`);
      return undefined;
    }
    return text;
  }

  bool(value: unknown, path: string): boolean | undefined {
    if (value === undefined) return undefined;
    if (typeof value === 'boolean') return value;
    this.problems.add('INVALID_INPUT', path, 'must be true or false');
    return undefined;
  }

  oneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): T | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T;
    this.problems.add('INVALID_INPUT', path, `must be one of: ${allowed.join(', ')}`);
    return undefined;
  }

  newId(value: unknown, path: string, taken: Set<string>): string | undefined {
    if (typeof value !== 'string' || !NEW_ID.test(value)) {
      this.problems.add('INVALID_INPUT', path, 'must be an id: a letter, then letters, digits, "_", "." or "-" (at most 64)');
      return undefined;
    }
    if (taken.has(value)) {
      this.problems.add('DUPLICATE_ID', path, `id "${value}" is already used in this diagram or request`, { id: value });
      return undefined;
    }
    taken.add(value);
    return value;
  }
}

/**
 * The references a request writes on an element. `source`, `via` and `dirty` say that Draft Canvas
 * read the reference from a connected source: an agent did not, so it may hand back an entry the
 * element already holds (`held`) exactly as it is, and on any other entry the three are left off.
 * A reference an agent wrote never says a reader found it.
 */
export function readEvidence(r: Reader, value: unknown, path: string, held: readonly SourceEvidence[] = []): SourceEvidence[] | undefined {
  if (value === undefined) return undefined;
  const entries = r.array(value, path, EVIDENCE_LIMIT);
  for (const [index, entry] of entries.entries()) if (!isEvidence(entry)) r.problems.add('INVALID_INPUT', `${path}/${index}`, 'must be a relative source path, observed/inferred basis and bounded optional symbol, commit, line and explanation (source, dirty and via only as read_diagram returned them)');
  const valid = entries.filter(isEvidence);
  if (r.trustedEvidence) return valid.map((entry) => ({ ...entry }));
  const read = provenanceAsHeld(valid, held);
  if (read.dropped) r.evidenceDropped = true;
  return read.entries;
}

function readAttachments(r: Reader, value: unknown, path: string): AttachmentSpec[] | undefined {
  const items = r.array(value, path, AGENT_LIMITS.attachmentsPerElement);
  if (items.length === 0) return undefined;
  const out: AttachmentSpec[] = [];
  items.forEach((raw, i) => {
    const at = `${path}/${i}`;
    const item = r.object(raw, at, ['kind', 'text', 'noteKind', 'language', 'code']);
    if (!item) return;
    const kind = r.oneOf(item.kind, `${at}/kind`, ['note', 'code'] as const) ?? 'note';
    if (kind === 'code') {
      const code = r.text(item.code, `${at}/code`, AGENT_LIMITS.codeLength, { required: true, code: true });
      const language = r.oneOf(item.language, `${at}/language`, CODE_LANGUAGES) ?? 'plaintext';
      if (code !== undefined) out.push({ kind, code, language });
    } else {
      const text = r.text(item.text, `${at}/text`, AGENT_LIMITS.noteLength, { required: true });
      const noteKind = r.oneOf(item.noteKind, `${at}/noteKind`, NOTE_KIND_NAMES);
      if (text !== undefined) out.push({ kind, text, ...(noteKind ? { noteKind } : {}) });
    }
  });
  return out;
}

export interface RoomContext {
  /** Every id already in use in the file, and every one this request has claimed so far. */
  taken: Set<string>;
  /**
   * The label each junction `link` was first given in this request, and where: junctions sharing a
   * link are one point, so one request that labels them differently contradicts itself. Shared with
   * the rooms nested inside, since a group may span them.
   */
  junctionLabels?: Map<string, { label: string; at: string }>;
  /** The one spelling of each classification: the document's, then the first in this request. Shared the same way. */
  spell?: ClassSpelling;
  /** Elements, groups and relationships already in the room being edited (updates only), and its
   *  flows (each with the flow it is a variant of, if any). */
  existing?: {
    elements: Set<string>;
    groups: Set<string>;
    /** The boundary each of them stands in: a connector never ends at one that holds its other end. */
    parents?: ReadonlyMap<string, string | undefined>;
    relationships: Set<string>;
    /** Which of `elements` hold messages, and how: what decides who reads whom (`fromReader`). */
    messaging?: ReadonlyMap<string, QueueKind>;
    relationshipSemantics?: ReadonlyMap<string, EdgeSemantic | undefined>;
    /** The semantics of the relationships already running each way between two elements, keyed
     *  `from\u0000to` — so an add is held to the editor's one-ordinary-line-per-direction rule
     *  against what is there, not only against the rest of its own batch. */
    pairs?: ReadonlyMap<string, readonly (EdgeSemantic | undefined)[]>;
    flows?: ReadonlyMap<string, string | undefined>;
    /** How many boundaries each of `groups` sits inside (`boundaryDepths`): what a new member adds to. */
    groupDepths?: ReadonlyMap<string, number>;
  };
  depth: number;
  fallbackType?: NativeShape;
}

/** How many boundaries each boundary of a room sits inside, by id (under `prefix`, for a starter's). */
export function boundaryDepths(nodes: readonly Pick<DraftNode, 'id' | 'type' | 'parentId'>[], prefix = ''): Map<string, number> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const depths = new Map<string, number>();
  for (const node of nodes) {
    if (node.type !== 'group') continue;
    let count = 0;
    const seen = new Set([node.id]);
    for (let at = node.parentId; at !== undefined && !seen.has(at); at = byId.get(at)?.parentId) {
      seen.add(at);
      count += 1;
    }
    depths.set(`${prefix}${node.id}`, count);
  }
  return depths;
}

/**
 * The id of a relationship sent without one: its ends as sent, `orders-billing`, which is what a flow
 * step in the same request can name it by. Most are never named, and forty of them written out were
 * paid for in every create.
 */
export function relationshipId(item: Json, taken: ReadonlySet<string>, named: ReadonlySet<string> = taken): string | undefined {
  if (typeof item.from !== 'string' || typeof item.to !== 'string') return undefined;
  const base = `${item.from}-${item.to}`.slice(0, 60);
  for (let n = 1; ; n += 1) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!taken.has(id) && !named.has(id)) return id;
  }
}

/**
 * What a relationship drawn from a reader to what holds its messages means. A queue or a stream may
 * be read from that end (`consumes`); a topic only delivers, so its connector is turned to run from
 * the topic. `undefined` for anything that is not a reader saying it reads.
 */
function fromReader(semantic: EdgeSemantic | undefined, from: QueueKind | '' | undefined, to: QueueKind | '' | undefined): { semantic: EdgeSemantic; turned?: true } | undefined {
  if (from || !to || (semantic !== 'consumes' && semantic !== 'reads')) return undefined;
  return to === 'topic' ? { semantic: 'deliversTo', turned: true } : { semantic: 'consumes' };
}

/** Reads a room: its elements, relationships, groups, flows and notes. References are resolved
 *  within the room (plus, for an update, what the room already holds). */
export function readRoom(r: Reader, raw: Json, path: string, ctx: RoomContext): RoomSpec {
  const level = r.oneOf(raw.level, `${path}/level`, ['context', 'container', 'component'] as const);
  const spell = (ctx.spell ??= spelledAs([]));
  const groups: GroupSpec[] = [];
  r.array(raw.groups, `${path}/groups`, AGENT_LIMITS.groupsPerRequest).forEach((g, i) => {
    const at = `${path}/groups/${i}`;
    const item = r.object(g, at, CREATE_FIELDS.group);
    if (!item) return;
    const id = r.newId(item.id, `${at}/id`, ctx.taken);
    const label = r.text(item.label, `${at}/label`, AGENT_LIMITS.groupLabelLength, { required: true, singleLine: true });
    const kind = r.oneOf(item.kind, `${at}/kind`, Object.keys(GROUP_KINDS) as (keyof typeof GROUP_KINDS)[]) ?? 'boundary';
    const parent = typeof item.parent === 'string' ? item.parent : undefined;
    if (item.parent !== undefined && parent === undefined) r.problems.add('INVALID_INPUT', `${at}/parent`, 'must be a group id');
    const color = r.oneOf(item.color, `${at}/color`, ACCENTS);
    const failureDomain = readFailureDomain(r, item.failureDomain, `${at}/failureDomain`);
    const technology = r.text(item.technology, `${at}/technology`, AGENT_LIMITS.technologyLength, { singleLine: true });
    const replicas = readClusterCount(r, item.replicas, `${at}/replicas`, kind);
    const classifications = declared(readClassifications(r, item.classifications, `${at}/classifications`, spell));
    if (id && label) groups.push({ id, label, kind, ...(technology ? { technology } : {}), ...(replicas ? { replicas } : {}), ...(failureDomain ? { failureDomain } : {}), ...(classifications ? { classifications } : {}), ...(parent ? { parent } : {}), ...(color ? { color } : {}) });
  });
  const groupIds = new Set([...groups.map((g) => g.id), ...(ctx.existing?.groups ?? [])]);
  groups.forEach((g, i) => {
    if (g.parent !== undefined && !groupIds.has(g.parent)) {
      r.problems.add('INVALID_REFERENCE', `${path}/groups/${i}/parent`, `no group "${g.parent}" in this view`);
    }
  });
  // Containment must be a tree.
  const parentOf = new Map(groups.map((g) => [g.id, g.parent]));
  for (const g of groups) {
    const seen = new Set<string>();
    let at: string | undefined = g.id;
    while (at !== undefined && parentOf.has(at)) {
      if (seen.has(at)) {
        r.problems.add('CONTAINMENT_CYCLE', `${path}/groups`, `groups nest in a cycle through "${g.id}"`);
        break;
      }
      seen.add(at);
      at = parentOf.get(at);
    }
  }
  // Boundaries nest only as deep as a file keeps them (`LIMITS.maxGroupDepth`): deeper, the next open
  // cut a grouping link, which a create answered only as INTERNAL and an open diagram took as it was.
  const above = new Map<string, number>();
  const boundariesAbove = (id: string): number => {
    const known = above.get(id);
    if (known !== undefined) return known;
    above.set(id, 0); // A cycle, refused above, counts no further.
    const parent = parentOf.get(id);
    const count = parentOf.has(id) ? (parent === undefined ? 0 : 1 + boundariesAbove(parent)) : (ctx.existing?.groupDepths?.get(id) ?? 0);
    above.set(id, count);
    return count;
  };
  const tooDeep = (at: string, id: string, inside: number): void => {
    if (inside > LIMITS.maxGroupDepth) {
      r.problems.add('LIMIT_EXCEEDED', at, `boundaries nest at most ${LIMITS.maxGroupDepth} deep, and "${id}" would be inside ${inside}; put it in a boundary further out, or draw that detail in an inside view`);
    }
  };
  groups.forEach((g, i) => {
    if (g.parent !== undefined && groupIds.has(g.parent)) tooDeep(`${path}/groups/${i}/parent`, g.id, 1 + boundariesAbove(g.parent));
  });

  const nodes: NodeSpec[] = [];
  r.array(raw.nodes, `${path}/nodes`, AGENT_LIMITS.nodesPerRequest).forEach((n, i) => {
    const at = `${path}/nodes/${i}`;
    const item = r.object(n, at, CREATE_FIELDS.element);
    if (!item) return;
    const id = r.newId(item.id, `${at}/id`, ctx.taken);
    const typeWord = typeof item.type === 'string' ? item.type : '';
    let shape = typeWord ? resolveType(typeWord) : undefined;
    if (!shape) {
      if (ctx.fallbackType && typeWord) shape = ctx.fallbackType;
      else {
        const suggestions = typeWord ? suggestTypes(typeWord) : [];
        r.problems.add(
          'UNSUPPORTED_TYPE',
          `${at}/type`,
          typeWord
            ? `unknown type "${typeWord}"${suggestions.length ? ` — did you mean ${suggestions.map((s) => `"${s}"`).join(', ')}?` : ''} (get_capabilities lists every type)`
            : 'is required',
          // The whole list, once: looking it up was another call before the same request again.
          r.typesListed ? undefined : { types: ELEMENT_TYPE_NAMES },
        );
        r.typesListed = true;
      }
    }
    const label = r.text(item.label, `${at}/label`, AGENT_LIMITS.labelLength, { required: true });
    const description = r.text(item.description, `${at}/description`, AGENT_LIMITS.descriptionLength);
    const technology = r.text(item.technology, `${at}/technology`, AGENT_LIMITS.technologyLength, { singleLine: true });
    const replicas = readReplicas(r, item.replicas, `${at}/replicas`, shape?.type);
    const link = readLink(r, item.link, `${at}/link`, shape?.type);
    const proposed = readProposed(r, item.proposed, `${at}/proposed`, shape?.type);
    const owner = readOwner(r, item.owner, `${at}/owner`, shape?.type);
    const links = readLinks(r, item.links, `${at}/links`, shape?.type);
    const classifications = declared(readClassifications(r, item.classifications, `${at}/classifications`, spell, shape?.type));
    const standing = readStanding(r, item, at, shape?.type);
    if (standing.succession && !standing.standsWith) r.problems.add('INVALID_INPUT', `${at}/succession`, 'says its place in a set, so it needs standsWith: the set it stands in');
    if (standing.successionOrder && standing.succession !== 'candidate') r.problems.add('INVALID_INPUT', `${at}/successionOrder`, 'is the place in line of a candidate (succession: "candidate")');
    if (link && label) {
      const labels = (ctx.junctionLabels ??= new Map());
      const first = labels.get(link);
      if (!first) labels.set(link, { label: label.trim(), at });
      else if (first.label !== label.trim()) {
        r.problems.add('INVALID_INPUT', `${at}/label`, `junctions with link "${link}" are one point and read as one label: ${first.at} says "${first.label}", this one "${label.trim()}"`);
      }
    }
    const color = r.oneOf(item.color, `${at}/color`, ACCENTS);
    const group = typeof item.group === 'string' ? item.group : undefined;
    if (group !== undefined && !groupIds.has(group)) r.problems.add('INVALID_REFERENCE', `${at}/group`, `no group "${group}" in this view`);
    else if (group !== undefined) tooDeep(`${at}/group`, id ?? String(item.id), 1 + boundariesAbove(group));
    const evidence = readEvidence(r, item.evidence, `${at}/evidence`);
    const attachments = readAttachments(r, item.attachments, `${at}/attachments`);
    const place = item.place !== undefined ? readPlace(r, item.place, `${at}/place`) : undefined;
    let inside: RoomSpec | undefined;
    if (item.inside !== undefined) {
      const insideAt = `${at}/inside`;
      const insideRaw = r.object(item.inside, insideAt, ROOM_FIELDS);
      const canHold = shape && (shape.type === 'service' || (shape.type === 'component' && shape.componentKind !== 'port'));
      if (insideRaw && !canHold) {
        r.problems.add('UNSUPPORTED', insideAt, 'only a service-like element or a (non-port) component can have an inside view');
      } else if (insideRaw && ctx.depth + 1 > AGENT_LIMITS.insideDepth) {
        r.problems.add('LIMIT_EXCEEDED', insideAt, `inside views nest at most ${AGENT_LIMITS.insideDepth} deep`);
      } else if (insideRaw) {
        inside = readRoom(r, insideRaw, insideAt, { taken: ctx.taken, depth: ctx.depth + 1, fallbackType: ctx.fallbackType, junctionLabels: (ctx.junctionLabels ??= new Map()), spell });
        if (inside.nodes.length === 0) {
          r.problems.add('INVALID_INPUT', `${insideAt}/nodes`, 'an inside view needs at least one element');
          inside = undefined;
        }
      }
    }
    if (id && shape && label) {
      nodes.push({
        id,
        typeWord,
        shape,
        label,
        ...(description ? { description } : {}),
        ...(technology ? { technology } : {}),
        ...(replicas ? { replicas } : {}),
        ...(link ? { link } : {}),
        ...(proposed ? { proposed } : {}),
        ...(owner ? { owner } : {}),
        ...(links ? { links } : {}),
        ...(classifications ? { classifications } : {}),
        ...(standing.standsAs ? { standsAs: standing.standsAs } : {}),
        ...(standing.standsWith ? { standsWith: standing.standsWith } : {}),
        ...(standing.succession ? { succession: standing.succession } : {}),
        ...(standing.successionOrder ? { successionOrder: standing.successionOrder } : {}),
        ...(standing.durability ? { durability: standing.durability } : {}),
        ...(standing.recovery ? { recovery: standing.recovery } : {}),
        ...(group ? { group } : {}),
        ...(color ? { color } : {}),
        ...(attachments ? { attachments } : {}),
        ...(evidence?.length ? { evidence } : {}),
        ...(inside ? { inside } : {}),
        ...(place ? { place } : {}),
      });
    }
  });

  const elementIds = new Set([...nodes.map((n) => n.id), ...(ctx.existing?.elements ?? [])]);
  // A connector may end at a boundary: an arrow into a network or a cluster. Not at one it starts in.
  const endIds = new Set([...elementIds, ...groupIds]);
  const holderOf = new Map<string, string | undefined>([...nodes.map((n) => [n.id, n.group] as const), ...groups.map((g) => [g.id, g.parent] as const), ...(ctx.existing?.parents ?? [])]);
  const stands = (id: string, inside: string) => {
    const seen = new Set<string>();
    for (let at = holderOf.get(id); at && !seen.has(at); at = holderOf.get(at)) {
      if (at === inside) return true;
      seen.add(at);
    }
    return false;
  };
  const messaging = new Map<string, QueueKind>([...nodes.flatMap((n) => (n.shape.type === 'queue' ? [[n.id, n.shape.queueKind ?? 'queue'] as const] : [])), ...(ctx.existing?.messaging ?? [])]);
  const relationships: RelationshipSpec[] = [];
  // Seeded with what the view already holds: an add drawing a second ordinary line beside an existing
  // one used to pass here (only its own batch was compared) and land as a duplicate the editor's own
  // Connect refuses.
  const pairs = new Map<string, { semantic?: EdgeSemantic }[]>([...(ctx.existing?.pairs ?? [])].map(([key, semantics]) => [key, semantics.map((semantic) => ({ semantic }))]));
  // Ids the request does give, so one made for a relationship without an id never takes a later one's.
  const named = new Set(Array.isArray(raw.relationships) ? raw.relationships.flatMap((e) => (isObject(e) && typeof e.id === 'string' ? [e.id] : [])) : []);
  r.array(raw.relationships, `${path}/relationships`, AGENT_LIMITS.relationshipsPerRequest).forEach((e, i) => {
    const at = `${path}/relationships/${i}`;
    const item = r.object(e, at, CREATE_FIELDS.relationship);
    if (!item) return;
    const id = r.newId(item.id ?? relationshipId(item, ctx.taken, named), `${at}/id`, ctx.taken);
    let from = typeof item.from === 'string' ? item.from : undefined;
    let to = typeof item.to === 'string' ? item.to : undefined;
    if (!from || !endIds.has(from)) r.problems.add('INVALID_REFERENCE', `${at}/from`, from ? `no element "${from}" in this view` : 'is required');
    if (!to || !endIds.has(to)) r.problems.add('INVALID_REFERENCE', `${at}/to`, to ? `no element "${to}" in this view` : 'is required');
    if (from && to && (stands(from, to) || stands(to, from))) {
      r.problems.add('UNSUPPORTED', at, 'one end stands inside the other: connect it to an element, or to a boundary it is not in');
      return;
    }
    if (from && from === to) r.problems.add('UNSUPPORTED', at, 'a relationship from an element to itself is not supported; describe the loop in the label of a note instead');
    const label = r.text(item.label, `${at}/label`, AGENT_LIMITS.relationshipLabelLength, { singleLine: true });
    let semantic = r.oneOf(item.semantic, `${at}/semantic`, EDGE_SEMANTICS);
    const kind = r.oneOf(item.kind, `${at}/kind`, CONNECTOR_KINDS);
    const directed = r.bool(item.directed, `${at}/directed`);
    const async = r.bool(item.async, `${at}/async`);
    const condition = r.text(item.condition, `${at}/condition`, LIMITS.maxConditionLength, { singleLine: true });
    const color = r.oneOf(item.color, `${at}/color`, ACCENTS);
    const lineStyle = r.oneOf(item.lineStyle, `${at}/lineStyle`, LINE_STYLE_NAMES);
    const response = readResponse(r, item.response, `${at}/response`);
    const deliveryAttempts = readDeliveryAttempts(r, item.deliveryAttempts, `${at}/deliveryAttempts`);
    const replicationMode = r.oneOf(item.replicationMode, `${at}/replicationMode`, REPLICATION_MODES);
    const delivery = r.oneOf(item.delivery, `${at}/delivery`, DELIVERY_GUARANTEES);
    const compensationFor = r.text(item.compensationFor, `${at}/compensationFor`, AGENT_LIMITS.idLength, { singleLine: true });
    const compensationVisible = r.bool(item.compensationVisible, `${at}/compensationVisible`);
    const compensationName = r.text(item.compensationName, `${at}/compensationName`, LIMITS.maxCompensationNameLength, { singleLine: true });
    const compensationProtocol = r.oneOf(item.compensationProtocol, `${at}/compensationProtocol`, ['http', 'calls', 'grpc'] as const);
    const compensationDescription = r.text(item.compensationDescription, `${at}/compensationDescription`, LIMITS.maxDescriptionLength);
    const evidence = readEvidence(r, item.evidence, `${at}/evidence`);
    const attachments = readAttachments(r, item.attachments, `${at}/attachments`);
    let route = item.route !== undefined ? readRoute(r, item.route, `${at}/route`) : undefined;
    const proposed = readProposed(r, item.proposed, `${at}/proposed`);
    // "Billing consumes the orders topic", sent from billing: a topic is never consumed from that end,
    // so it was drawn as Billing publishing to it, the opposite of what was said.
    const reads = fromReader(semantic, from && messaging.get(from), to && messaging.get(to));
    if (reads) semantic = reads.semantic;
    if (reads?.turned) {
      [from, to] = [to, from];
      if (route) route = { ...(route.to ? { from: route.to } : {}), ...(route.from ? { to: route.from } : {}), ...(route.via ? { via: [...route.via].reverse() } : {}) };
    }
    if (!id || !from || !to || from === to || !endIds.has(from) || !endIds.has(to)) return;
    const spec: RelationshipSpec = {
      id,
      from,
      to,
      ...(label ? { label } : {}),
      ...(semantic ? { semantic } : {}),
      ...(kind ? { kind } : {}),
      ...(directed !== undefined ? { directed } : {}),
      ...(async !== undefined ? { async } : {}),
      ...(condition ? { condition } : {}),
      ...(color ? { color } : {}),
      ...(lineStyle ? { lineStyle } : {}),
      ...(response !== undefined && response !== null ? { response } : {}),
      ...(deliveryAttempts !== undefined && deliveryAttempts !== null ? { deliveryAttempts } : {}),
      ...(replicationMode ? { replicationMode } : {}),
      ...(delivery ? { delivery } : {}),
      ...(compensationFor ? { compensationFor } : {}),
      ...(compensationVisible !== undefined ? { compensationVisible } : {}),
      ...(compensationName ? { compensationName } : {}),
      ...(compensationProtocol ? { compensationProtocol } : {}),
      ...(compensationDescription ? { compensationDescription } : {}),
      ...(attachments ? { attachments } : {}),
      ...(evidence?.length ? { evidence } : {}),
      ...(route ? { route } : {}),
      ...(proposed ? { proposed } : {}),
      ...(reads?.turned ? { turned: true } : {}),
    };
    const key = `${from}\u0000${to}`;
    const same = pairs.get(key) ?? [];
    // Recovery actions can share a direction; ordinary relationships still have one line per pair.
    if (spec.semantic !== 'compensates' && same.some((edge) => edge.semantic !== 'compensates')) {
      r.problems.add('UNSUPPORTED', at, `${id ? `"${id}": ` : ''}an ordinary relationship already runs from "${from}" to "${to}"; draw it once and tell each exchange in a flow step's caption, or draw the reverse direction`);
      return;
    }
    same.push(spec);
    pairs.set(key, same);
    relationships.push(spec);
  });

  const semantics = new Map(ctx.existing?.relationshipSemantics ?? []);
  for (const edge of relationships) semantics.set(edge.id, edge.semantic);
  relationships.forEach((edge, i) => {
    const at = `${path}/relationships/${i}`;
    if (edge.compensationFor) {
      const parent = semantics.get(edge.compensationFor);
      if (!semantics.has(edge.compensationFor) || edge.compensationFor === edge.id || parent === 'compensates') {
        r.problems.add('INVALID_REFERENCE', `${at}/compensationFor`, 'must name a different, non-compensation relationship in this view');
      }
      if (edge.semantic !== 'compensates') r.problems.add('INVALID_INPUT', `${at}/semantic`, 'a linked action needs semantic "compensates"');
    } else if (edge.compensationVisible !== undefined) {
      r.problems.add('INVALID_INPUT', `${at}/compensationVisible`, 'requires compensationFor');
    }
    if (edge.semantic !== 'compensates' && (edge.compensationName || edge.compensationProtocol || edge.compensationDescription)) {
      r.problems.add('INVALID_INPUT', at, 'counteraction details require semantic "compensates"');
    }
  });

  const relationshipIds = new Set([...relationships.map((e) => e.id), ...(ctx.existing?.relationships ?? [])]);
  // What a step may light beyond its own relationship: elements and boundaries, and relationships.
  const lightable = { nodeIds: new Set([...elementIds, ...groupIds]), relationshipIds };
  const flows: FlowSpec[] = [];
  r.array(raw.flows, `${path}/flows`, AGENT_LIMITS.flowsPerRequest).forEach((f, i) => {
    const at = `${path}/flows/${i}`;
    const item = r.object(f, at, CREATE_FIELDS.flow);
    if (!item) return;
    const flow = readFlow(r, item, at, ctx.taken, lightable);
    if (flow) flows.push(flow);
  });
  // A variant must name a flow that exists — here or already in the view. Which of two conflicting
  // links in one batch survives is left to `setFlowVariantOf`'s hub-and-spoke rule, applied in order.
  const flowIds = new Set([...flows.map((f) => f.id), ...(ctx.existing?.flows?.keys() ?? [])]);
  flows.forEach((f, i) => {
    if (f.variantOf !== undefined && (f.variantOf === f.id || !flowIds.has(f.variantOf))) {
      r.problems.add('INVALID_REFERENCE', `${path}/flows/${i}/variantOf`, `no other flow "${f.variantOf}" in this view`);
    }
  });

  const notes: NoteSpec[] = [];
  r.array(raw.notes, `${path}/notes`, AGENT_LIMITS.notesPerRequest).forEach((n, i) => {
    const at = `${path}/notes/${i}`;
    const item = r.object(n, at, CREATE_FIELDS.note);
    if (!item) return;
    const id = r.newId(item.id, `${at}/id`, ctx.taken);
    const body = readNoteBody(r, item, at);
    const relation = readNoteRelation(r, item, at, { elementIds, groupIds, relationshipIds }, body?.type ?? 'note');
    if (relation?.group) tooDeep(`${at}/${item.about !== undefined ? 'about' : 'near'}`, id ?? String(item.id), 1 + boundariesAbove(relation.group));
    let style: LabelStyle | undefined;
    if (item.style !== undefined) {
      if (body?.type !== 'text') {
        r.problems.add('INVALID_INPUT', `${at}/style`, 'only a note of kind "label" has a style');
      } else if (relation?.attachTo) {
        // An attachment is a chip on its host: there is no canvas text to style.
        r.problems.add('UNSUPPORTED', `${at}/style`, 'an attached label is a chip on its host and has no style; give attach: false to place it beside, styled');
      } else {
        style = readLabelStyle(r, item.style, `${at}/style`);
      }
    }
    const color = r.oneOf(item.color, `${at}/color`, ACCENTS);
    if (id && body && relation) notes.push({ id, ...body, ...relation, ...(color ? { color } : {}), ...(style && Object.keys(style).length > 0 ? { style } : {}) });
  });

  const sequences = readSequences(r, raw.sequences, `${path}/sequences`, ctx.taken, elementIds, CREATE_FIELDS.sequence);

  return { ...(level ? { level } : {}), nodes, relationships, groups, flows, notes, sequences };
}

/**
 * What a note is (`kind`): one of the note kinds with its `text`, a code snippet (`code` and an
 * optional `language`, shown as code and never run) or a plain label (`text`). `undefined` when the
 * request is wrong (a problem is recorded).
 */
function readNoteBody(r: Reader, item: Json, at: string): Pick<NoteSpec, 'type' | 'text' | 'kind' | 'code' | 'language'> | undefined {
  const form = r.oneOf(item.kind, `${at}/kind`, NOTE_FORM_NAMES) ?? 'note';
  if (form === 'code') {
    if (item.text !== undefined) r.problems.add('INVALID_INPUT', `${at}/text`, 'a code snippet has code, not text; say what it shows in a note beside it');
    const code = r.text(item.code, `${at}/code`, AGENT_LIMITS.codeLength, { required: true, code: true });
    const language = r.oneOf(item.language, `${at}/language`, CODE_LANGUAGES) ?? 'plaintext';
    return code === undefined || item.text !== undefined ? undefined : { type: 'code', text: '', kind: 'note', code, language };
  }
  for (const field of ['code', 'language'] as const) {
    if (item[field] !== undefined) r.problems.add('INVALID_INPUT', `${at}/${field}`, 'only a note of kind "code" has code');
  }
  const text = r.text(item.text, `${at}/text`, AGENT_LIMITS.noteLength, { required: true });
  if (text === undefined || item.code !== undefined || item.language !== undefined) return undefined;
  return form === 'label' ? { type: 'text', text, kind: 'note' } : { type: 'note', text, kind: form };
}

/**
 * What a note is about (`about`, or the older `near`) and whether it is attached (`attach`), as the
 * model can hold it: attached to an element, relationship or boundary, a member of a group, or placed
 * beside an element. A note about an element attaches unless `attach: false` asks for it beside —
 * attached, the link is stored and the note moves, exports and goes with its host; beside, only its
 * position says what it is about. A relationship has no "beside", so a note about one is always
 * attached. A note about a boundary heads it as a member, unless `attach: true` folds it onto the
 * boundary as a chip — the boundary's own Add Note / Add Code. Labels follow the editor's drag rule:
 * they fold onto elements only. `undefined` when the request is wrong (a problem is recorded).
 */
function readNoteRelation(
  r: Reader,
  item: Json,
  at: string,
  known: { elementIds: ReadonlySet<string>; groupIds: ReadonlySet<string>; relationshipIds: ReadonlySet<string> },
  type: AttachableType = 'note',
): Pick<NoteSpec, 'near' | 'group' | 'attachTo'> | undefined {
  const field = item.about !== undefined ? 'about' : 'near';
  const about = typeof item[field] === 'string' ? (item[field] as string) : undefined;
  if (item[field] !== undefined && about === undefined) {
    r.problems.add('INVALID_INPUT', `${at}/${field}`, 'must be the id of an element, group or relationship');
    return undefined;
  }
  const attach = r.bool(item.attach, `${at}/attach`);
  if (about === undefined) {
    if (attach) r.problems.add('INVALID_INPUT', `${at}/attach`, 'needs about: the element, relationship or boundary to attach it to');
    return attach ? undefined : {};
  }
  if (known.relationshipIds.has(about)) {
    if (type === 'text') {
      r.problems.add('UNSUPPORTED', `${at}/about`, `a label can't attach to a relationship; put the words in the relationship's label, or make this a note`);
      return undefined;
    }
    return { attachTo: { kind: 'edge', id: about } };
  }
  if (known.groupIds.has(about)) {
    if (!attach) return { group: about };
    if (type === 'text') {
      r.problems.add('UNSUPPORTED', `${at}/attach`, `a label can't attach to a boundary; leave attach out to place it inside "${about}"`);
      return undefined;
    }
    return { attachTo: { kind: 'node', id: about } };
  }
  if (known.elementIds.has(about)) return attach === false ? { near: about } : { attachTo: { kind: 'node', id: about } };
  r.problems.add('INVALID_REFERENCE', `${at}/${field}`, `no element, group or relationship "${about}" in this view`);
  return undefined;
}

/** What a flow step may light, by id: elements and boundaries (`nodeIds`), and relationships. */
export interface Lightable {
  nodeIds: ReadonlySet<string>;
  relationshipIds: ReadonlySet<string>;
}

/**
 * A step's extra highlights (`highlight` on a relationship step, `spotlight` on a spotlight step):
 * one list of ids, split into the extra elements and the extra relationships the step lights.
 * Repeats are folded; the step's own relationship is refused (it is lit already).
 */
export function readHighlight(r: Reader, value: unknown, at: string, known: Lightable, own?: string): { nodes: string[]; edges: string[] } | undefined {
  if (!Array.isArray(value)) {
    r.problems.add('INVALID_INPUT', at, 'must be a list of element, boundary or relationship ids');
    return undefined;
  }
  const nodes: string[] = [];
  const edges: string[] = [];
  let ok = true;
  value.forEach((id, k) => {
    if (typeof id !== 'string') {
      r.problems.add('INVALID_INPUT', `${at}/${k}`, 'must be an id');
      ok = false;
    } else if (id === own) {
      r.problems.add('INVALID_INPUT', `${at}/${k}`, `"${id}" is this step's own relationship, lit already`);
      ok = false;
    } else if (known.nodeIds.has(id)) {
      if (!nodes.includes(id)) nodes.push(id);
    } else if (known.relationshipIds.has(id)) {
      if (!edges.includes(id)) edges.push(id);
    } else {
      r.problems.add('INVALID_REFERENCE', `${at}/${k}`, `no element, boundary or relationship "${id}" in this view`);
      ok = false;
    }
  });
  const cap = AGENT_LIMITS.highlightsPerStep;
  if (nodes.length > cap || edges.length > cap) {
    r.problems.add('LIMIT_EXCEEDED', at, `a step lights at most ${cap} extra elements and ${cap} extra relationships`);
    ok = false;
  }
  return ok ? { nodes, edges } : undefined;
}

function readFlow(r: Reader, item: Json, at: string, taken: Set<string> | null, known: Lightable): FlowSpec | undefined {
  const id = taken ? r.newId(item.id, `${at}/id`, taken) : typeof item.id === 'string' ? item.id : undefined;
  const title = r.text(item.title, `${at}/title`, AGENT_LIMITS.flowTitleLength, { required: true, singleLine: true });
  const color = r.oneOf(item.color, `${at}/color`, ACCENTS);
  // Checked against the batch and the view once the whole room is read (`readRoom`); hub-and-spoke
  // itself is `setFlowVariantOf`'s, applied as the flows are linked.
  const variantOf = typeof item.variantOf === 'string' ? item.variantOf : undefined;
  if (item.variantOf !== undefined && variantOf === undefined) r.problems.add('INVALID_INPUT', `${at}/variantOf`, 'must be a flow id');
  const buildUp = item.buildUp === undefined ? undefined : r.bool(item.buildUp, `${at}/buildUp`);
  const steps: StepSpec[] = [];
  const seen = new Set<string>();
  r.array(item.steps, `${at}/steps`, AGENT_LIMITS.stepsPerFlow).forEach((s, j) => {
    const stepAt = `${at}/steps/${j}`;
    // A bare relationship id is a step too — the common case, kept short.
    const step = typeof s === 'string' ? { relationship: s } : r.object(s, stepAt);
    if (!step) return;
    if (step.frame !== undefined) {
      // Agents read frame as "name this step" and invent an id for it; say what to send instead.
      r.problems.add('INVALID_INPUT', `${stepAt}/frame`, 'frame keeps a step a flow already has, and a new flow has none: drop frame and send {spotlight: [ids], caption?}');
      return;
    }
    if (step.spotlight !== undefined || step.relationship === undefined) {
      r.fields(step, stepAt, ['spotlight', 'caption', 'note', 'inside', 'show', 'down']);
      if (step.spotlight === undefined) {
        r.problems.add('INVALID_INPUT', `${stepAt}/relationship`, 'is required (or spotlight: the ids a step lights without a relationship)');
        return;
      }
      const lit = readHighlight(r, step.spotlight, `${stepAt}/spotlight`, known);
      if (lit && lit.nodes.length + lit.edges.length === 0) r.problems.add('INVALID_INPUT', `${stepAt}/spotlight`, 'needs at least one id');
      const caption = r.text(step.caption, `${stepAt}/caption`, AGENT_LIMITS.captionLength, { singleLine: true });
      if (lit && lit.nodes.length + lit.edges.length > 0) steps.push({ ...extrasOf(lit), ...(caption ? { caption } : {}), ...readStepExtras(r, step, stepAt, known) });
      return;
    }
    r.fields(step, stepAt, ['relationship', 'caption', 'highlight', 'note', 'inside', 'show', 'down']);
    const relationship = typeof step.relationship === 'string' ? step.relationship : undefined;
    if (!relationship || !known.relationshipIds.has(relationship)) {
      r.problems.add('INVALID_REFERENCE', `${stepAt}/relationship`, relationship ? `no relationship "${relationship}" in this view` : 'must be a relationship id');
      return;
    }
    if (seen.has(relationship)) {
      // Native flows visit each connector once; a repeat would be dropped on the next load.
      r.problems.add('UNSUPPORTED', stepAt, `relationship "${relationship}" is already a step of this flow; a flow visits each relationship once — use a second flow for the return trip`);
      return;
    }
    seen.add(relationship);
    const caption = r.text(step.caption, `${stepAt}/caption`, AGENT_LIMITS.captionLength, { singleLine: true });
    const lit = step.highlight === undefined ? undefined : readHighlight(r, step.highlight, `${stepAt}/highlight`, known, relationship);
    steps.push({ relationship, ...(caption ? { caption } : {}), ...(lit ? extrasOf(lit) : {}), ...readStepExtras(r, step, stepAt, known) });
  });
  if (!id || !title) return undefined;
  return { id, title, ...(color ? { color } : {}), ...(variantOf ? { variantOf } : {}), ...(buildUp ? { buildUp: true } : {}), steps };
}

/** A step's extras as the document stores them — absent rather than empty. */
export function extrasOf(lit: { nodes: string[]; edges: string[] }): Pick<StepSpec, 'extraNodeIds' | 'extraEdgeIds'> {
  return { ...(lit.nodes.length ? { extraNodeIds: lit.nodes } : {}), ...(lit.edges.length ? { extraEdgeIds: lit.edges } : {}) };
}

/**
 * A synchronous call's reply line: `true` draws it unlabelled, text labels it ("200 Order"), and
 * `false` (or `null`, on an update) takes it away — returned as `null`. Whether the pairing is a
 * synchronous call is checked where both ends are known.
 */
export function readResponse(r: Reader, value: unknown, at: string): string | true | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === false) return null;
  if (value === true) return true;
  return r.text(value, at, AGENT_LIMITS.responseLength, { singleLine: true, required: true });
}

/**
 * Whether a drawing shows a change someone proposes (`DraftNode.proposed`, `DraftEdge.proposed`):
 * `true` marks it, `false` or `null` marks it as existing again. Only an architecture element or a
 * relationship carries it. An agent's mark is a change like any other, reviewed before it lands.
 */
export function readProposed(r: Reader, value: unknown, at: string, type?: string): true | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === false) return null;
  if (value !== true) {
    r.problems.add('INVALID_INPUT', at, 'must be true (proposed) or false (exists)');
    return undefined;
  }
  if (type !== undefined && !isArchitecture({ type: type as DraftNodeType })) {
    r.problems.add('UNSUPPORTED', at, 'proposed belongs to an architecture element (service, data store, queue, actor, component, artifact) or a relationship');
    return undefined;
  }
  return true;
}

/** What an element says of how it stands, each as read: a value, `null` to clear it, or absent when not sent. */
export interface StandingRead {
  standsAs?: string | null;
  standsWith?: string | null;
  succession?: Succession | null;
  successionOrder?: number | null;
  durability?: Durability | null;
  recovery?: string | null;
}

/**
 * How an element stands among others like it (`document/standing.ts`): its role as written, the set
 * it stands in (a name the agent chooses, as a junction's `link` is), its place when one of the set
 * is lost, what a store keeps and an objective someone documented. Architecture elements only, and
 * `durability` only on a data store or a queue. `null` clears a field. Nothing here is checked
 * against another element: a set is a name each member carries.
 */
export function readStanding(r: Reader, item: Record<string, unknown>, at: string, type?: string): StandingRead {
  const read: StandingRead = {};
  const part = type === undefined || isArchitecture({ type: type as DraftNodeType });
  const only = (field: string, ok: boolean, who: string): boolean => {
    if (ok) return true;
    r.problems.add('UNSUPPORTED', `${at}/${field}`, `${field} belongs to ${who}`);
    return false;
  };
  if (item.standsAs !== undefined) {
    if (item.standsAs === null) read.standsAs = null;
    else {
      const text = r.text(item.standsAs, `${at}/standsAs`, LIMITS.maxRoleLength, { singleLine: true });
      if (text !== undefined && only('standsAs', part, 'an architecture element')) read.standsAs = cleanStandsAs(text) ?? null;
    }
  }
  if (item.standsWith !== undefined) {
    if (item.standsWith === null) read.standsWith = null;
    else {
      const text = r.text(item.standsWith, `${at}/standsWith`, AGENT_LIMITS.idLength, { singleLine: true });
      if (text !== undefined && only('standsWith', part, 'an architecture element')) read.standsWith = text.trim() || null;
    }
  }
  if (item.succession !== undefined) {
    if (item.succession === null) read.succession = null;
    else {
      const value = r.oneOf(item.succession, `${at}/succession`, SUCCESSIONS);
      if (value && only('succession', part, 'an architecture element')) read.succession = value;
    }
  }
  if (item.successionOrder !== undefined) {
    if (item.successionOrder === null) read.successionOrder = null;
    else if (typeof item.successionOrder !== 'number' || !Number.isInteger(item.successionOrder) || item.successionOrder < 1 || item.successionOrder > LIMITS.maxSuccessionOrder) {
      r.problems.add('INVALID_INPUT', `${at}/successionOrder`, `must be a whole number from 1 to ${LIMITS.maxSuccessionOrder}`);
    } else if (only('successionOrder', part, 'an architecture element')) read.successionOrder = item.successionOrder;
  }
  if (item.durability !== undefined) {
    if (item.durability === null) read.durability = null;
    else {
      const value = r.oneOf(item.durability, `${at}/durability`, DURABILITIES);
      if (value && only('durability', type === undefined || type === 'database' || type === 'queue', 'a data store or a queue')) read.durability = value;
    }
  }
  if (item.recovery !== undefined) {
    if (item.recovery === null) read.recovery = null;
    else {
      const text = r.text(item.recovery, `${at}/recovery`, LIMITS.maxRecoveryLength, { singleLine: true });
      if (text !== undefined && only('recovery', part, 'an architecture element')) read.recovery = cleanRecovery(text) ?? null;
    }
  }
  return read;
}

/** What fails together inside a group, as written; `null` clears it. */
export function readFailureDomain(r: Reader, value: unknown, at: string): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const text = r.text(value, at, LIMITS.maxRoleLength, { singleLine: true });
  return text === undefined ? undefined : (cleanFailureDomain(text) ?? null);
}

/** Who looks after an element, in a few words; `null` clears it. Architecture elements only. */
export function readOwner(r: Reader, value: unknown, at: string, type?: string): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const text = r.text(value, at, LIMITS.maxOwnerLength, { singleLine: true });
  if (text === undefined) return undefined;
  if (type !== undefined && !isArchitecture({ type: type as DraftNodeType })) {
    r.problems.add('UNSUPPORTED', at, 'owner belongs to an architecture element');
    return undefined;
  }
  return cleanOwner(text) ?? null;
}

/**
 * What an element or a group is declared to be, `{"Security zone": "CDE"}`: names a person gave, in the
 * spelling the diagram has for them. Each pair as sent, `null` where the value was: that one is taken away.
 * `null` for the whole clears them all. What is not named is not touched, so one more can be said without
 * knowing the others.
 */
export function readClassifications(r: Reader, value: unknown, at: string, spell: ClassSpelling, type?: string): Map<string, string | null> | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    r.problems.add('INVALID_INPUT', at, 'must be an object of names, each with its value: {"Security zone": "CDE"}');
    return undefined;
  }
  if (type !== undefined && !canClassify({ type: type as DraftNodeType })) {
    r.problems.add('UNSUPPORTED', at, 'classifications belong to an architecture element or a group');
    return undefined;
  }
  const entries = Object.entries(value);
  // Every one an element holds, taken away and replaced in one request, and no more.
  if (entries.length > LIMITS.maxClassifications * 2) {
    r.problems.add('LIMIT_EXCEEDED', at, `at most ${LIMITS.maxClassifications} classifications on one element`);
    return undefined;
  }
  const out = new Map<string, string | null>();
  for (const [name, given] of entries) {
    const dimension = r.text(name, at, LIMITS.maxClassificationLength, { required: true, singleLine: true });
    const said = given === null ? null : r.text(given, `${at}/${name}`, LIMITS.maxClassificationLength, { required: true, singleLine: true });
    if (dimension === undefined || said === undefined) continue;
    const spelled = spell(dimension, said);
    out.set(spelled.dimension, spelled.value);
  }
  if ([...out.values()].filter((said) => said !== null).length > LIMITS.maxClassifications) {
    r.problems.add('LIMIT_EXCEEDED', at, `at most ${LIMITS.maxClassifications} classifications on one element`);
  }
  return out;
}

/** The same for something new, where there is nothing to take away. */
function declared(read: ReturnType<typeof readClassifications>): Classifications | undefined {
  return read ? cleanClassifications(Object.fromEntries(read)) : undefined;
}

/**
 * An element's links: at most `LIMITS.maxNodeLinks` `{title?, url}`, each an http(s) address with no
 * credentials. Never fetched. `null` or `[]` clears them. A link that is not a web address is
 * refused, never rewritten.
 */
export function readLinks(r: Reader, value: unknown, at: string, type?: string): NodeLink[] | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!Array.isArray(value)) {
    r.problems.add('INVALID_INPUT', at, 'must be a list of {title?, url}');
    return undefined;
  }
  if (value.length > LIMITS.maxNodeLinks) {
    r.problems.add('LIMIT_EXCEEDED', at, `at most ${LIMITS.maxNodeLinks} links`);
    return undefined;
  }
  if (type !== undefined && !isArchitecture({ type: type as DraftNodeType })) {
    r.problems.add('UNSUPPORTED', at, 'links belong to an architecture element');
    return undefined;
  }
  let ok = true;
  value.forEach((entry, index) => {
    const item = r.object(entry, `${at}/${index}`, ['title', 'url']);
    if (!item) {
      ok = false;
      return;
    }
    if (!webAddress(item.url)) {
      r.problems.add('INVALID_INPUT', `${at}/${index}/url`, `must be an http or https address of at most ${LIMITS.maxLinkUrlLength} characters, with no user name or password`);
      ok = false;
    }
    if (item.title !== undefined && r.text(item.title, `${at}/${index}/title`, LIMITS.maxLinkTitleLength, { singleLine: true }) === undefined) ok = false;
  });
  if (!ok) return undefined;
  return parseLinks(value) ?? null;
}

/** A Service's instance count; `null` (or 1) is one instance. Refused on any other shape. */
export function readReplicas(r: Reader, value: unknown, at: string, type: string | undefined): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const { min, max } = AGENT_LIMITS.replicas;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    r.problems.add('INVALID_INPUT', at, `must be a whole number from ${min} to ${max}`);
    return undefined;
  }
  if (type !== undefined && type !== 'service') {
    r.problems.add('UNSUPPORTED', at, 'replicas belong to a service-like element');
    return undefined;
  }
  return value >= 2 ? value : null;
}

/** A cluster's brokers or nodes; `null` (or 1) says no number. Refused on any other boundary. */
export function readClusterCount(r: Reader, value: unknown, at: string, preset: string | undefined): number | null | undefined {
  if (value !== undefined && value !== null && preset !== 'cluster') {
    r.problems.add('UNSUPPORTED', at, 'replicas on a boundary count the brokers or nodes of a cluster (kind "cluster")');
    return undefined;
  }
  return readReplicas(r, value, at, undefined);
}

/**
 * A Junction's group: every junction in the file with the same `link` is the same continuation
 * point drawn in another place. A name the agent chooses ("payment-handoff"), kept as given; `null`
 * takes the junction out of its group. Refused on any other shape.
 */
export function readLink(r: Reader, value: unknown, at: string, type: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const link = typeof value === 'string' ? value.trim() : '';
  // No control characters: it is stored as an id (`document/validate.ts`).
  if (!link || link.length > AGENT_LIMITS.linkLength || CONTROL_CHARACTER.test(link)) {
    r.problems.add('INVALID_INPUT', at, `must be a name of 1 to ${AGENT_LIMITS.linkLength} characters`);
    return undefined;
  }
  if (type !== undefined && type !== 'ellipse') {
    r.problems.add('UNSUPPORTED', at, 'link belongs to a junction');
    return undefined;
  }
  return link;
}

// oxlint-disable-next-line no-control-regex -- control characters are exactly what is refused.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

/** How many delivery attempts come before a dead-letter route is taken; `null` clears it. */
export function readDeliveryAttempts(r: Reader, value: unknown, at: string): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const { min, max } = AGENT_LIMITS.deliveryAttempts;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    r.problems.add('INVALID_INPUT', at, `must be a whole number from ${min} to ${max}`);
    return undefined;
  }
  return value;
}

/**
 * Open points an `add` op raises. `about` is required and must name elements or relationships in the
 * view (existing or added in the same op) — a point about nothing is refused, and an agent never
 * marks anything it wasn't asked to: nothing here infers a kind from a label's wording.
 */
export function readOpenPoints(r: Reader, value: unknown, path: string, taken: Set<string>, anchorable: Set<string>): OpenPointSpec[] {
  const out: OpenPointSpec[] = [];
  r.array(value, path, AGENT_LIMITS.openPointsPerRequest).forEach((raw, i) => {
    const at = `${path}/${i}`;
    const item = r.object(raw, at);
    if (!item) return;
    const id = item.id === undefined ? undefined : r.newId(item.id, `${at}/id`, taken);
    const kind = r.oneOf(item.kind, `${at}/kind`, OPEN_POINT_KINDS);
    const context = r.text(item.context, `${at}/context`, AGENT_LIMITS.openPointContextLength);
    const aboutRaw = typeof item.about === 'string' ? [item.about] : r.array(item.about, `${at}/about`, AGENT_LIMITS.openPointTargets);
    const about = aboutRaw.filter((entry): entry is string => typeof entry === 'string');
    if (about.length === 0) r.problems.add('INVALID_INPUT', `${at}/about`, 'is required: the id(s) of what this point is about');
    for (const target of about) {
      if (!anchorable.has(target)) r.problems.add('INVALID_REFERENCE', `${at}/about`, `no element or relationship "${target}"`);
    }
    if (kind && about.length && about.every((target) => anchorable.has(target))) {
      out.push({ ...(id ? { id } : {}), kind, ...(context ? { context } : {}), about });
    }
  });
  return out;
}

/** Layout objects Draft Canvas made itself that may keep a layout the readability check refused. */
const DEGRADED_ALLOWED = new WeakSet<object>();

/**
 * Lets `layout` keep a layout the readability check refuses (`LayoutSpec.allowDegraded`). Only Draft
 * Canvas's own importers ask for that — a Mermaid flowchart is drawn as it was written, and there is no
 * one to send it again — never an agent: tool input is never such an object, so `allowDegraded` in an
 * agent's request is never read, whatever got past the schema.
 */
export function allowDegraded<T extends object>(layout: T): T & { allowDegraded: true } {
  const marked = { ...layout, allowDegraded: true as const };
  DEGRADED_ALLOWED.add(marked);
  return marked;
}

export function readLayout(r: Reader, value: unknown, path: string, flowIds: Set<string>): LayoutSpec {
  const raw = value === undefined ? {} : r.object(value, path) ?? {};
  const direction = r.oneOf(raw.direction, `${path}/direction`, ['right', 'down'] as const) ?? 'right';
  const spacing = r.oneOf(raw.spacing, `${path}/spacing`, ['compact', 'comfortable', 'spacious'] as const) ?? 'comfortable';
  const primaryFlow = typeof raw.primaryFlow === 'string' ? raw.primaryFlow : undefined;
  if (primaryFlow !== undefined && !flowIds.has(primaryFlow)) r.problems.add('INVALID_REFERENCE', `${path}/primaryFlow`, `no flow "${primaryFlow}"`);
  const allowDegraded = typeof value === 'object' && value !== null && DEGRADED_ALLOWED.has(value) && raw.allowDegraded === true;
  const normalizePeerSizes = r.bool(raw.normalizePeerSizes, `${path}/normalizePeerSizes`);
  const viewport = readViewport(r, raw.viewport, `${path}/viewport`);
  const makeRoom = r.bool(raw.makeRoom, `${path}/makeRoom`);
  return {
    ...(makeRoom !== undefined ? { makeRoom } : {}),
    direction,
    ...(raw.direction !== undefined ? { directionChosen: true } : {}),
    spacing,
    ...(raw.spacing !== undefined ? { spacingChosen: true } : {}),
    ...(primaryFlow && flowIds.has(primaryFlow) ? { primaryFlow } : {}),
    allowDegraded,
    ...(normalizePeerSizes !== undefined ? { normalizePeerSizes } : {}),
    ...(viewport ? { viewport } : {}),
  };
}

function readViewport(r: Reader, value: unknown, path: string): [number, number] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length !== 2 || !value.every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0)) {
    r.problems.add('INVALID_INPUT', path, 'must be [width, height] in px, both greater than 0');
    return undefined;
  }
  return [value[0] as number, value[1] as number];
}


/** A whole `create_diagram` request. `taken` starts empty: a new file has no ids yet. */
/** `resolved` is the gallery starter the request names, if the page found it downloaded. */
export function readCreate(raw: unknown, resolved?: AgentStarter): CreateSpec {
  const problems = new Problems();
  const r = new Reader(problems);
  const body = r.object(raw, '', CREATE_FIELDS.request) ?? {};
  const title = r.text(body.title, '/title', LIMITS.maxTitleLength, { required: true, singleLine: true }) ?? DEFAULT_TITLE;
  const taken = new Set<string>();
  let starter: StarterSpec | undefined;
  if (body.starter !== undefined) {
    const s = r.object(body.starter, '/starter', ['id', 'prefix', 'overrides']);
    if (s) {
      const id = typeof s.id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s.id) && s.id.length <= 64 ? s.id : undefined;
      if (!id) problems.add('INVALID_INPUT', '/starter/id', 'must be a starter id from get_capabilities (topics: ["starters"])');
      const prefix = s.prefix === undefined ? '' : typeof s.prefix === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,15}$|^$/.test(s.prefix) ? s.prefix : undefined;
      if (prefix === undefined) problems.add('INVALID_INPUT', '/starter/prefix', 'must be a short id prefix (a letter, then up to 15 letters, digits, "_", "." or "-")');
      const overrides = Object.create(null) as StarterSpec['overrides'];
      const rawOverrides = s.overrides === undefined ? {} : r.object(s.overrides, '/starter/overrides') ?? {};
      for (const [key, value] of Object.entries(rawOverrides)) {
        const at = `/starter/overrides/${key}`;
        const o = r.object(value, at, ['label', 'description', 'technology']);
        if (!o) continue;
        const label = r.text(o.label, `${at}/label`, AGENT_LIMITS.labelLength);
        const description = r.text(o.description, `${at}/description`, AGENT_LIMITS.descriptionLength);
        const technology = r.text(o.technology, `${at}/technology`, AGENT_LIMITS.technologyLength, { singleLine: true });
        overrides[key] = { ...(label ? { label } : {}), ...(description ? { description } : {}), ...(technology ? { technology } : {}) };
      }
      if (id && prefix !== undefined) starter = { id, prefix, overrides };
    }
  }
  const fallbackWord = typeof body.fallbackType === 'string' ? body.fallbackType : undefined;
  const fallbackType = fallbackWord ? resolveType(fallbackWord) : undefined;
  if (fallbackWord && !fallbackType) problems.add('UNSUPPORTED_TYPE', '/fallbackType', `unknown type "${fallbackWord}"`);
  // A starter's elements exist before the request's own: relationships and flows may name them.
  let existing: RoomContext['existing'];
  if (starter) {
    const chosen = starterFor(starter.id, resolved);
    const ids = starterIds(chosen, starter.prefix);
    existing = {
      elements: new Set(ids.nodes.filter((n) => !n.group).map((n) => n.id)),
      groups: new Set(ids.nodes.filter((n) => n.group).map((n) => n.id)),
      relationships: new Set(ids.edges),
      messaging: new Map(chosen.file.nodes.flatMap((n) => (n.type === 'queue' ? [[`${starter!.prefix}${n.id}`, n.queueKind ?? 'queue'] as const] : []))),
      relationshipSemantics: new Map(ids.edges.map((id, index) => [id, chosen.file.edges[index]?.semantic])),
      groupDepths: boundaryDepths(chosen.file.nodes, starter.prefix),
    };
    for (const id of starterTaken(chosen, starter.prefix)) taken.add(id);
  }
  const room = readRoom(r, body, '', { taken, depth: 0, fallbackType, ...(existing ? { existing } : {}) });
  const layout = readLayout(r, body.layout, '/layout', new Set(room.flows.map((f) => f.id)));
  if (!starter && room.nodes.length === 0 && room.sequences.length === 0) problems.add('INVALID_INPUT', '/nodes', 'a diagram needs at least one element (or a starter)');
  problems.throwIfAny();
  return { ...room, title, ...(starter ? { starter } : {}), layout };
}
