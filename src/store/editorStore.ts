import { canClassify, classIn, classify } from '../document/classifications';
import { failureDomainNoun } from '../document/standing';
import { planAnotherDomain } from '../resilience/plan';
import { playbackFlowOf } from '../document/sequenceFlow';
import { create } from 'zustand';
import { reconnectProblem } from '../document/reconnect';
import { decodeClipboard, encodeClipboard } from '../document/clipboardCodec';
// UI feedback for document limits and rejected reconnects stays outside document operations.
import type { ArrangePreset } from '../agent/layoutPlan';
import type { Job, JobResult } from '../agent/jobs';
import { editingLockedIn, PRESENTATION_AT_REST, useUiStore, viewingIn, type ArrangePreview, type ComposePreview, type ContinuationOffer, type TidyNothing, type TidyPreview } from './uiStore';
import { edgeIndex, nodeIndex, selectSequenceMessage } from './selectors';
import {
  createAttachment,
  createDocument,
  createEdge,
  createNode,
  defaultSizeFor,
  boxForKind,
  defaultTextFor,
  type CreateNodeInput,
  displayNameFor,
  minSizeFor,
} from '../document/factory';
import { gapForCaption, horizontalAnchorsFor, previewSignature, revalidateOffer, RULES, type MaterializedContinuation } from '../continuation';
import { EMPTY_PLACES } from '../depth/history';
import { effectiveLevel } from '../depth/level';
import {
  canCreateInside,
  embed,
  hasInside,
  mapRooms,
  pathKey,
  resolvePath,
  roomsOf,
  ROOT_PATH,
  samePath,
  totals,
  viewOf,
  withCamerasOf,
  type DepthPath,
} from '../depth/tree';
import { handOverInsides, type HandedOver } from '../appearances/inside';
import { count } from '../lib/plural';
import { whereOf } from '../appearances/places';
import { junctionOf, linkJunctions as linkJunctionsIn, renameJunctionGroup as renameJunctionGroupIn, unlinkJunctions as unlinkJunctionsIn } from '../junctions/groups';
import {
  applyEverywhere,
  drawAgain as drawAgainIn,
  keepNameHere as keepNameHereIn,
  separate,
  settleSame,
  shareNameHere as shareNameHereIn,
  touchesSame,
  appearanceIndex,
  appearancesOf,
  type SettledSame,
  type SharedField,
} from '../appearances/groups';
import { getMeasurer } from '../render/text/measure';
import { boundaryHeaderTextBox, foldedCardSize, naturalArchitectureSize, naturalBoundaryWidth, naturalNoteHeight, naturalSequenceSizeFor, naturalTextHeight, sizingContext } from '../nodes/describe';
import { fitSequences, recoverCappedSequence } from '../nodes/sequenceFit';
import { liveSequenceFocus, sequenceEditStillThere } from '../sequence/focus';
import { syncLinks } from '../document/sequenceLinks';
import {
  addEdges,
  addNodes,
  alignNodes,
  attachToEdge as attachToEdgeOp,
  attachToNode as attachToNodeOp,
  boundsOf,
  bringForward,
  bringToFront,
  carryDescendants,
  costOf,
  detachFromEdge as detachFromEdgeOp,
  detachFromNode,
  distributeNodes,
  matchNodeSizes,
  extractFragment,
  freeOriginFor,
  hasAttachmentRoom,
  isCanvasEmpty,
  moveNodes,
  pasteDocument,
  pasteFragment,
  onItsLevel,
  fitsGroupDepth,
  reconnectEdge as reconnectEdgeOp,
  reverseEdge as reverseEdgeOp,
  removeAttachment as removeAttachmentOp,
  removeEdgeAttachment as removeEdgeAttachmentOp,
  removeElements,
  reorderAttachment as reorderAttachmentOp,
  reconcileMembership as reconcileMembershipOp,
  settleMove,
  alignConflict,
  distributeBlocked,
  homeNewBoundary,
  reconcileAfterResize,
  reorderEdgeAttachment as reorderEdgeAttachmentOp,
  replaceLabels,
  sendBackward,
  sendToBack,
  setParent,
  setSettings,
  setStyle,
  setTitle,
  setViewport,
  touch,
  updateAttachment as updateAttachmentOp,
  setEdgeWaypoints as setEdgeWaypointsOp,
  updateEdge,
  updateEdges,
  autoAttachEnds as autoAttachEndsOp,
  pinEnds as pinEndsOp,
  type EdgeEnd,
  updateEdgeAttachment as updateEdgeAttachmentOp,
  updateNode,
  standApart as standApartOp,
  standTogether as standTogetherOp,
  type AlignEdge,
  type Clipboard,
  type ReplaceOptions,
} from '../document/operations';
import {
  addFlow,
  appendFlowTrace,
  stepIndexOf,
  createFlow as createFlowEntity,
  addStepToFlow,
  addStepExtraEdge,
  addStepExtraNode,
  deleteFlow,
  findFlow,
  flowHasMembers,
  flowMemberNodeIds,
  moveStepInFlow,
  nextFlowTitle,
  pruneFlowSteps,
  spliceEdgeInFlows,
  removeStepExtraEdge,
  removeStepExtraNode,
  removeStepFromFlow,
  renameFlow,
  setFlowAccent as setFlowAccentOp,
  setStepViewport,
  addSceneStep,
  setFlowBuildUp as setFlowBuildUpOp,
  setStepEnter,
  setStepFrame,
  updateFlowStepCaption as updateFlowStepCaptionOp,
  updateFlowStepNote as updateFlowStepNoteOp,
  setStepShow as setStepShowOp,
  setStepDown as setStepDownOp,
  type SceneStepInput,
} from '../document/flow';
import {
  addOpenPoint as addOpenPointOp,
  addOpenPointTargets as addOpenPointTargetsOp,
  createOpenPoint,
  pruneOpenPoints,
  removeOpenPoint as removeOpenPointOp,
  removeOpenPointTarget as removeOpenPointTargetOp,
  reopenOpenPoint as reopenOpenPointOp,
  resolveOpenPoint as resolveOpenPointOp,
  addOpenPointReply as addOpenPointReplyOp,
  editOpenPointReply as editOpenPointReplyOp,
  removeOpenPointReply as removeOpenPointReplyOp,
  retargetOpenPoints,
  setOpenPointContext as setOpenPointContextOp,
  setOpenPointKind as setOpenPointKindOp,
  setOpenPointResolution as setOpenPointResolutionOp,
} from '../document/openPoints';
import { defaultResponseFor, relationshipCaptionLabel } from '../document/edgeSemantics';
import { DEFAULTS, LIMITS } from '../document/limits';
import { cleanDescription, cleanEdgeLabel, cleanTechnology, cleanText, cleanTextFields, DEFAULT_TITLE } from '../document/sanitize';
import {
  capabilityFor,
  categoryOf,
  isServiceInteraction,
  inferRelationship,
  baseCategory,
} from '../document/connectorSemantics';
import { inferRelationshipThroughJunctions, reinferIfEligible } from '../document/reinfer';
import { plainShortcut } from '../lib/platform';
import { technologyKindPatch } from '../document/technologyKind';
import { lineageOf } from '../document/dataFlow';
import { reachScope, type ReachWay } from '../checks/impact';
import { makeRoom as makeRoomOp, type RoomPush } from '../document/makeRoom';
import { fixedIds, keepHeld } from '../document/held';
import { keepHeldEverywhere } from '../depth/held';
import { withProposed } from '../document/proposed';
import { replicasField, splitReplicaCount } from '../document/replicas';
import { boundaryHeaderRoom, BOUNDARY_PAD, fitGroups, growToHold, placeInside } from '../document/boundaryFit';
import { canCollapse, canExpand, collapseBoundary, drawnForLayout, keepFolded, laidOut, openBoundary, resizeCard, withOpen } from '../document/collapse';
import { boundariesFor, fitToContents, putInside, takeOut } from '../document/containment';
import { drawnFor, holdsInWords, isFolded, pickedAsDrawn, shownNodes } from '../document/folding';
import { accentForKindChange, defaultBoundaryAccent } from '../document/boundaryKinds';
import { CONVERTIBLE_TYPE_NAMES, convertNodeType, isConvertibleType, type ConvertibleType } from '../document/convert';
import { retargetCompensations } from '../document/compensation';
import { directCallers, POOLER_NAME, proxiesFor, reachesDatabase, takesProxy, throughProxy } from '../document/databaseProxy';
import { placeStep } from '../document/insertStep';
import { placeCompanion } from '../document/companion';
import { resourceMadeIn } from '../document/destinations';
import { bridgeThrough, canSpliceInto, legOf, removeAndBridge, spliceNodeIntoEdge } from '../document/splice';
import type {
  BoundaryPreset,
  Accent,
  AttachableType,
  Attachment,
  DraftDocument,
  DraftEdge,
  DraftFlow,
  DraftInk,
  DraftMetadata,
  DraftNode,
  DraftOrigin,
  DraftPoint,
  EdgeAnchor,
  ConnectorKind,
  DeliveryGuarantee,
  ReplicationMode,
  DatabaseKind,
  DraftSettings,
  DraftStepEnter,
  DraftStepFrame,
  DraftViewport,
  EdgeSemantic,
  QueueKind,
  RouteMode,
  OpenPointKind,
  OpenPointTarget,
  OpenPointReply,
  StepShow,
  ServiceKind,
  Side,
  ViewLevel,
} from '../document/types';
import type { DocumentStyle } from '../document/style';
import { ACTOR_KINDS, C4_TEXT_TYPES } from '../document/types';
import { addInk, inkOf, inkUnionBounds, reissueInk, removeInk, translateInk } from '../document/ink';
import { createId } from '../document/ids';
import { flowFromWalk, tellNext } from '../presentation/walk';
import { routingPlan } from '../edges/bundles';
import { anchorOnSide, anchorPoint, rectOf, trunkCoordinate } from '../edges/routing';
import { connectorRoutes } from '../edges/connectorRoutes';
import { withBendsThatServe } from '../edges/bends';
import { middleOfLine, seatOnLine } from '../edges/seat';
import { straightenConnectors } from '../edges/straighten';
import { recoveryBranchAnchor } from '../edges/compensationMarker';
import { centerOf, clamp } from '../lib/math';
import {
  EMPTY_HISTORY,
  EMPTY_SELECTION,
  canRedo,
  canUndo,
  foldIntoPrevious,
  markCrossed,
  pushEntry,
  redo as redoStack,
  undo as undoStack,
  type FlowSessionSnapshot,
  type HistoryEntry,
  type HistoryState,
  type Selection,
} from '../history/HistoryStack';
import type { SaveState } from '../storage/autosave';
import { idsUnique, withinLimits } from '../collab/limits';
import { changeKeys, revertKeys } from '../collab/selective';
import { withLocalView } from '../collab/localView';
import { isSharedEditing, useCollabStore } from './collabStore';
import type { SharedMetadata } from '../storage/DraftRepository';
import { removeClass, renameClass } from '../classifications/names';
import type { ClassPick } from '../classifications/view';

export type EditorMode = 'edit' | 'present';

/**
 * Presentation Mode's playback state: which flow is being narrated (`null`
 * while a picker is shown, when playback is active but no flow is chosen
 * yet) and which step it is on. Never persisted, never pushed to history —
 * playing a flow is not an editorial action.
 */
export interface FlowPlaybackState {
  active: boolean;
  flowId: string | null;
  sequenceNodeId?: string;
  /**
   * The walk being presented, when `flowId` names one (`presentation/walk.ts`): the diagram's own
   * arrows followed because nobody has made a flow of them. The file does not hold it — it lives
   * here, with the rest of playback, until the presenter keeps it (`keepWalk`) or stops.
   */
  walk?: DraftFlow;
  step: number;
  /**
   * Which half of the current step's exchange is animating — irrelevant (and never read) unless
   * the step's primary edge has a `response` (see `DraftEdge.response`). Reset to `'request'` by
   * `useFlowPlayback`'s own effect on every step/flow/active change, regardless of what triggered
   * it — `setFlowPlayback`'s shallow merge means a caller that patches `step` without also patching
   * `phase` would otherwise leave a stale `'response'` bleeding into the next step, so no other call
   * site sets this directly. Absent reads exactly like `'request'`.
   */
  phase?: 'request' | 'response';
  /**
   * Which moment of the flow's telling this is, beyond a numbered step. `'opening'` frames the
   * whole flow with its title before the first step (`step` is `0` there); `'closing'` is the
   * overview the story returns to after its last step (`step` stays at the last one, so "back"
   * lands where the walkthrough ended). Absent means an ordinary step. Both overview stages light
   * the flow's whole path at once; only a step lights one interaction. Never persisted — see above.
   */
  stage?: 'opening' | 'closing';
  /**
   * How much of the diagram the presenter asked to keep in the picture while a flow is followed
   * (`presentation/scene.ts`): only what the flow touches, or its parts arriving as they are told.
   * Absent is all of it, the story lit and the rest quiet. The presenter's, for this presentation:
   * it stays from flow to flow and room to room, and goes when playback stops. A flow built up by
   * its author (`DraftFlow.buildUp`) is told that way whatever this says. Never persisted.
   */
  staging?: 'isolation' | 'unfold';
  /**
   * How many times the presenter has asked to see the step's own motion again ("Play this step
   * again"). It keys that motion and nothing else: the step, the camera and the words stay as they
   * are. Goes when playback stops. Never persisted.
   */
  again?: number;
  /**
   * The tellings a step that went inside a shape left waiting, outermost first: with the fields
   * above (what is being told in the room on screen) they are the whole stack of a walkthrough
   * across views. Stepping past the end of what is told here comes back out to the last of them, at
   * the step after the one that went inside; stepping back from its start returns to that step.
   * Written only by `commands/presentation.ts`, and never present while playback is off.
   *
   * With frames waiting, `flowId: null` is not the picker: it is the room shown as a whole, because
   * the step named no flow to tell in it (or named one that could not be told, `unplayed`).
   */
  outer?: PlaybackFrame[];
  /**
   * The flow a step meant to tell in the room on screen, when it could not be: gone since the step
   * was written (no `title`), or with nothing left to show (`title` is its name). The room is
   * shown as a whole instead, never another flow in its place, and the bar says so.
   */
  unplayed?: { flowId: string; title?: string };
}

/**
 * One telling left waiting by a step that went inside a shape (`FlowPlaybackState.outer`). Always
 * a flow at a step: only a step of a flow the file holds can go inside, so a waiting frame is
 * never the picker, an opening or a closing.
 */
export interface PlaybackFrame {
  /** The room that flow is told in. */
  path: DepthPath;
  flowId: string;
  /** The step that went inside, as playback numbers them. */
  step: number;
}

/**
 * An arbitrary, freely-edited set of nodes/edges to keep lit while everything
 * else fades — a sibling of `FlowPlaybackState`, not a variant of it. Flow
 * playback is ordered and step-indexed; Focus has no ordering and is just as
 * usable in edit mode as in present mode, so folding the two together would
 * force playback's single-current-step shape to also express an arbitrary
 * set. Never persisted, never pushed to history — the same treatment as
 * `flowPlayback`.
 */
export interface FocusState {
  active: boolean;
  nodeIds: string[];
  edgeIds: string[];
  /**
   * Set when what is lit answers a question about one part ("What does this reach?"), so the
   * indicator can say which. What was asked and of which shape, never the answer: that is read
   * from the drawing (`store/explore.ts`) for as long as the focus is on. Absent for a spotlight
   * someone put together by hand.
   */
  question?: FocusQuestion;
  /**
   * Set when what is lit is picked from a classification's legend, which says so itself. Only what is
   * listed is lit then: a connector between two lit shapes is no part of "what runs between CDE and NCDE".
   */
  declared?: ClassPick;
}

/** A question whose answer a focus shows: which way the arrows are followed, and from which shape of this view. */
export interface FocusQuestion {
  ask: ReachWay;
  nodeId: string;
}

/**
 * An outage walk (`src/traffic/outage.ts`): `active` while the canvas is asking "what if this goes
 * down?", `down` the shape or Boundary taken down (none yet while one is still to be picked), and
 * `whole` whether every instance of a Service drawn with several is down rather than one. `cut` is
 * a connector taken down instead of a shape: both its ends stay up and nothing travels it. What the
 * outage does is never stored — `store/outage.ts` derives it from the room on demand — so it can't
 * describe a graph that has since changed. Like Focus: transient, never saved, never in history,
 * never shared with collaborators, and dropped by `resetViewSession` along with everything else
 * about the room being left.
 */
export interface OutageView {
  active: boolean;
  down: string | null;
  whole: boolean;
  cut: string | null;
  /** Shapes and Boundaries down along with `down`, in the order they were taken. Empty beside `cut`. */
  also: readonly string[];
}

/** One empty list for every walk with one thing down: a selector comparing it sees no change. */
const NOTHING_ELSE: readonly string[] = Object.freeze([]);

export const OUTAGE_OFF: OutageView = { active: false, down: null, whole: false, cut: null, also: NOTHING_ELSE };

/**
 * An edge counts as focused if it was explicitly added, or if both of its
 * endpoints are focused nodes — inferred automatically so a user tracing a
 * path through Focus Mode does not have to click every connecting arrow one
 * by one. A kept-separate function (rather than folding inferred membership
 * into `focus.edgeIds` itself) so explicit and inferred membership never get
 * confused when toggling or exiting.
 */
export function isEdgeFocused(
  focus: FocusState,
  edge: { id: string; source: string; target: string },
): boolean {
  if (!focus.active) return false;
  const ids = focusIdSets(focus);
  if (ids.edges.has(edge.id)) return true;
  if (focus.declared?.between) return false;
  return ids.nodes.has(edge.source) && ids.nodes.has(edge.target);
}

/** Whether a node is lit by Focus — see `isEdgeFocused`. */
export function isNodeFocused(focus: FocusState, nodeId: string): boolean {
  return focus.active && focusIdSets(focus).nodes.has(nodeId);
}

/** Every node and edge selector asks on every store update while Focus is on; the id lists become
 *  Sets once per focus state rather than being scanned per element. */
const focusSetCache = new WeakMap<FocusState, { nodes: ReadonlySet<string>; edges: ReadonlySet<string> }>();

function focusIdSets(focus: FocusState) {
  let sets = focusSetCache.get(focus);
  if (!sets) focusSetCache.set(focus, (sets = { nodes: new Set(focus.nodeIds), edges: new Set(focus.edgeIds) }));
  return sets;
}

interface Interaction {
  label: string;
  document: DraftDocument;
  /** `outer` as the gesture started: an edit inside it may have written other rooms (`settledEdit`). */
  outer: DraftDocument | null;
  /** The whole file as the gesture started, so the entry it pushes spans every room. */
  file: DraftDocument;
  path: DepthPath;
  selection: Selection;
}

/** The kind of node an "Add <companion>" quick action creates — type plus its sub-kind, and a name
 *  where what it is called says more than its kind does ("CDC Connector" is a Worker). */
export type CompanionSpec = (
  | { type: 'service'; serviceKind: ServiceKind }
  | { type: 'database'; databaseKind: DatabaseKind }
  | { type: 'queue'; queueKind: QueueKind }
) & { text?: string };

/**
 * A shape an action makes and names, in a box that shows the whole name. One made to be typed on
 * grows as it is typed; nobody types this one, and "Connection Pooler" arrived as "Connection…".
 */
function madeWhole(input: CreateNodeInput): DraftNode {
  const accent = input.type === 'group' ? defaultBoundaryAccent(input.boundaryPreset) : undefined;
  const node = createNode({ ...(accent ? { accent } : {}), ...input });
  const [sized] = growArchitectureToFit({ ...createDocument(), nodes: [node] }, node.id).nodes;
  return { ...node, width: sized!.width, height: sized!.height };
}

/** A shape made for a Boundary, where the next thing in it goes. Compute runs side by side; topics and queues are a list. */
function insideNode(doc: DraftDocument, boundary: DraftNode, what: Omit<CreateNodeInput, 'x' | 'y' | 'parentId'>): DraftNode {
  const sized = madeWhole({ ...what, x: 0, y: 0 });
  const at = placeInside(doc, boundary, sized, what.type !== 'queue');
  return { ...sized, x: Math.round(at.x), y: Math.round(at.y), z: boundary.z, parentId: boundary.id };
}

/**
 * `doc` with a new shape in `boundary`, where the next thing in it goes, and the shape. A collapsed one stays
 * collapsed: what is added finds its place among what is already there, and the card counts one more.
 */
function withInside(doc: DraftDocument, boundary: DraftNode, what: Omit<CreateNodeInput, 'x' | 'y' | 'parentId'>): { doc: DraftDocument; made: DraftNode } {
  let made!: DraftNode;
  const next = withOpen(doc, boundary.id, (open) => {
    made = insideNode(open, open.nodes.find((node) => node.id === boundary.id)!, what);
    return fitGroups(addNodes(open, [made]), made.id);
  }, cardSize);
  return { doc: next, made };
}

/** The least box a Boundary shows all of its header in: its name, and the product and count beside it. */
export function headerRoom(boundary: DraftNode): { width: number; height: number } {
  const least = minSizeFor('group', boundary.boundaryPreset);
  // Read where there is room for all of it: a narrow Boundary leaves words out, which is what this is for.
  const words = boundaryHeaderTextBox({ ...boundary, width: LIMITS.maxNodeSize }, sizingContext());
  const shown = words ? words.x + words.width + BOUNDARY_PAD / 2 : 0;
  return { width: Math.ceil(Math.max(least.width, naturalBoundaryWidth(boundary, sizingContext()), shown)), height: least.height };
}

/** How big a collapsed Boundary is drawn: its name, and what it holds. */
function cardSize(doc: Pick<DraftDocument, 'nodes'>, card: DraftNode): { width: number; height: number } {
  return foldedCardSize(card, holdsInWords(doc.nodes, card.id), sizingContext());
}

/**
 * `after` with its collapsed Boundaries as they should be, whatever the edit was: everything inside one
 * standing where it stood off its card (`keepFolded`), and each card as big as what it says now. An edit may
 * rename one, give it a product, or change what is inside it in a room nobody sees.
 */
function cardsSettled<T extends Pick<DraftDocument, 'nodes' | 'edges'>>(before: Pick<DraftDocument, 'nodes' | 'edges'>, after: T): T {
  if (before.nodes === after.nodes || !after.nodes.some(isFolded)) return after;
  const kept = keepFolded(before, after);
  return kept.nodes.filter(isFolded).reduce((next, card) => resizeCard(next, card.id, cardSize(next, card)), kept);
}

/** How far apart two shapes stand so the words of the connector that will join them fit between. */
function gapBetween(from: DraftNode, to: DraftNode): number {
  const semantic = inferRelationship(from, to)?.semantic;
  return gapForCaption(semantic && relationshipCaptionLabel(semantic, { source: categoryOf(from), target: categoryOf(to) }));
}

/**
 * Which Service kinds own data of their own — the ones "Add Data Store" makes sense for. An
 * external system's storage is not ours to draw; a scheduler fires jobs and a gateway routes —
 * neither should be shown writing to a store of its own (`service>database`'s own `gateway` row
 * calls that unusual) — and an app on a phone reaches its data through somebody's API. A database
 * proxy keeps nothing, and is here because a store is the one thing it leads to. One list, so
 * the popover and the store can't disagree.
 */
const OWNS_DATA: ReadonlySet<ServiceKind> = new Set<ServiceKind>(['generic', 'api', 'worker', 'function', 'server', 'web-app', 'database-proxy']);

export function ownsData(node: Pick<DraftNode, 'type' | 'serviceKind'>): boolean {
  return node.type === 'service' && OWNS_DATA.has(node.serviceKind ?? 'generic');
}

/** What a request goes on to a service from: a gateway and its kin, but not what only ever leads to a database. */
export function routesToServices(node: DraftNode): boolean {
  const category = categoryOf(node);
  return baseCategory(category) === 'gateway' && category !== 'databaseProxy';
}

export type { ArrangePreset };

export interface EditorStore {
  /**
   * The room being edited — the whole file at the root (by identity), and one shape's inside
   * when you have looked inside something. Everything downstream of the store reads this and
   * never needs to know which: a room is an ordinary document. The whole file is reassembled by
   * `fileOf`, and only the few places that persist or export a *file* rather than a view use it.
   */
  document: DraftDocument;
  /** Which room `document` is: owner node ids from the file outward-in. Empty at the root. */
  path: DepthPath;
  /** The file as of entering the current room; `null` at the root, where `document` is the file. */
  outer: DraftDocument | null;
  history: HistoryState;
  selection: Selection;
  clipboard: Clipboard | null;
  /** Consecutive pastes of unchanged clipboard content, so repeats step
   *  diagonally instead of stacking exactly — see `paste`. */
  pasteRepeat: number;
  save: SaveState;
  mode: EditorMode;
  flowPlayback: FlowPlaybackState;
  /**
   * What the editor was looking at when the presentation started, so leaving one puts the
   * presenter back rather than wherever the last flow happened to end. Transient session state:
   * never saved, never in history, and dropped by `resetViewSession` so a different document can
   * never be handed a selection from this one (moving between rooms while presenting keeps it).
   * `null` whenever nothing is being presented.
   *
   * The selection half is restored here — `setMode` is the one door every exit goes through. The
   * camera lives in React Flow rather than the store, so `EditorScreen` captures and restores that
   * half; this carries it only so the two can't disagree about whether there is anything to go
   * back to.
   *
   * `from` is the room presenting started in, which is the room `viewport` is a view of and no
   * other: a presenter may look inside a shape by hand and tell a flow there.
   *
   * `room` is set while a walkthrough is inside a shape one of its steps went into
   * (`commands/presentation.ts`): the room its outermost flow is told in, and that flow. The
   * presenter did not choose to be in there, so leaving Present from inside goes back to that room
   * first, with the flow that was being told there selected, as it is on leaving without having
   * gone in. Its camera is restored only when it is the room presenting started in; any other
   * lands as a room does. Looking inside a shape by hand leaves this unset, and leaving Present
   * from there stays there.
   *
   * Nobody sets `room`: every write of a telling under way keeps it in step with the frames that
   * telling has waiting (`returnFor`). Set by one caller and cleared by another, it outlived a
   * step back out by hand, and an Escape much later threw the presenter out of a shape they had
   * chosen to look inside.
   */
  editReturn: { selection: Selection; viewport: DraftViewport | null; from: DepthPath; room?: { path: DepthPath; flowId: string } } | null;
  focus: FocusState;
  outage: OutageView;
  /** The active flow: which flow's step badges show on the canvas, which the Flows panel
   *  highlights, and which a connector's "Add to …" chip appends to. Independent of playback;
   *  never mutates anything by itself. See `lensFlow` for when it also dims the canvas. */
  selectedFlowId: string | null;
  /** Bumped on every document write; autosave watches this rather than deep-diffing. */
  revision: number;
  /**
   * Bumped on every move between rooms, and by nothing else. Autosave needs to tell navigation
   * (which must stay silent: no save, no new stamp, no other tab told the file changed) from an
   * edit that happens to land you somewhere else — a cross-room undo does both. Comparing `path`
   * cannot answer that, because undo moves you too; this can.
   */
  navigation: number;
  /**
   * Where the camera actually is, once the user has panned or zoomed since the document was set —
   * `null` until then. Kept out of `document` on purpose: every scroll gesture writing a new
   * document re-rendered everything subscribed to it, stamped `updatedAt` (reordering the
   * Library), and counted as an edit. It is folded back in only where the document leaves the
   * editor — autosave and export — via `documentWithLiveViewport`.
   */
  liveViewport: DraftViewport | null;

  /* Document access */
  setDocument: (document: DraftDocument, options?: { keepPath?: boolean }) => void;
  apply: (label: string, recipe: (doc: DraftDocument) => DraftDocument, options?: ApplyOptions) => void;
  /**
   * One undoable edit to the whole *file*, not the room on screen — for a change that arrives from
   * outside the canvas (an agent's batch) and may touch any room. `false` when nothing changed, or
   * when `expectedRevision` no longer matches — the caller's own snapshot went stale between reading
   * it and calling this, checked inside the same synchronous pass that commits, so nothing can land
   * in between (`ProposalPanel`'s Accept is what needs this; a caller with no such snapshot to
   * protect passes nothing and keeps today's behaviour). Never coalesces, so the next keystroke
   * can't fold into it.
   */
  applyToFile: (label: string, recipe: (file: DraftDocument) => DraftDocument, expectedRevision?: number, options?: ApplyToFileOptions) => boolean;
  /**
   * The file as a collaboration session says it now is — somebody else's edit, or the owner's
   * answer to one of this person's own. Not an edit made here: no undo step, and it lands on a
   * read-only collaborator's copy too. Every room keeps this person's own camera, they stay in the
   * room they are in while it exists, and anything on screen pointing at something now gone (the
   * selection, a menu, a popover) lets go of it. `false` while a gesture is held, when the session
   * waits and tries again.
   */
  applyRemote: (file: DraftDocument) => boolean;

  /* Interactions (drag, resize) collapse into one undo entry */
  beginInteraction: (label: string) => void;
  /** `label` overrides the one `beginInteraction` opened with, when the gesture turned out to be
   *  something else (a drag that ended as an attach). */
  endInteraction: (label?: string) => void;
  /**
   * Gives up the step `beginInteraction` opened: the document goes back to exactly what it was when
   * it began, and nothing is recorded. For a thing made and then let go before it was finished — a
   * participant added and left unnamed — where putting things back by hand would leave an undo step
   * that does nothing.
   */
  abandonInteraction: () => void;

  /* Editing commands */
  addNode: (input: CreateNodeInput) => DraftNode;

  /* Sketches (`DraftInk`) */
  /** Keeps a finished stroke. False when it could not be kept (the canvas is full, or the room is empty). */
  drawInk: (stroke: DraftInk) => boolean;
  eraseInk: (ids: readonly string[]) => void;
  moveInk: (ids: readonly string[], dx: number, dy: number) => void;
  /** One undoable bulk add. `flows` (a starter's predefined walkthroughs) join the same entry, so
   *  a single ⌘Z takes the whole composition back out — nodes, edges and flows together. False
   *  (and nothing added) when the result would pass the document limits. */
  addNodesWithEdges: (nodes: DraftNode[], edges: DraftEdge[], label: string, flows?: DraftFlow[], title?: string) => boolean;
  /** Adds a laid-out document's shapes and connectors to this room, at the free origin, as one
   *  undo step with the new shapes selected — how an imported flowchart lands in an open diagram.
   *  Ids are reissued, so the same document can be inserted twice. Returns the new node ids. */
  insertComposed: (composed: DraftDocument, label: string, title?: string) => string[];
  /**
   * Adds a whole starter document — shapes, connectors and its flows — clear of whatever is already
   * on the canvas, as one undo step, with fresh ids and the new shapes selected. Returns the new
   * node ids: a caller that wants to move the camera onto them cannot find them in its own
   * `CommandContext`, whose document predates this call. `origin` records the starter on the file
   * (`metadata.origin`) in the same step. See `src/gallery/`.
   */
  insertStarterDocument: (starter: DraftDocument, name: string, options?: { title?: string; origin?: DraftOrigin }) => string[];
  /**
   * Accepts an Intent Continuation offer (see `src/continuation/`): the previewed nodes and
   * connectors become real in one undoable step, the node the fragment ends on is selected (so the
   * next offer can chain from it) and new nodes settle in. The offer itself is cleared here, not
   * by the caller, so every accept path — Tab, click, ⌘K — leaves the UI in the same state.
   */
  /** Adds what a continuation previews. A ghost's offer (`trigger: 'select'`) is checked against the
   *  live drawing first and refreshed instead when it no longer adds the same (`revalidateOffer`). */
  acceptContinuation: (offer: MaterializedContinuation & Partial<Pick<ContinuationOffer, 'trigger' | 'alternatives' | 'signature'>>) => void;
  connect: (
    source: string,
    target: string,
    sourceSide?: Side,
    targetSide?: Side,
    sourceOffset?: number,
    targetOffset?: number,
  ) => DraftEdge | null;
  /** Connects every one of `sources` to `target` as one undo step — the fan-in a drag from one of
   *  several selected shapes makes. Pairs already connected, and `target` itself, are skipped; the
   *  new connectors come back selected. Empty when nothing could be connected. */
  connectMany: (sources: readonly string[], target: string) => DraftEdge[];
  updateNodeById: (id: string, patch: Partial<Omit<DraftNode, 'id'>>, label?: string) => void;
  /** Sets or clears (with `''`) an architecture shape's C4 technology/description, growing the
   *  shape — never shrinking it — so what was typed shows in full. */
  setNodeC4Text: (id: string, patch: { technology?: string; description?: string }) => void;
  /** `height` lets a note commit its grown-to-fit box in the same undo step as the text. */
  updateNodeText: (id: string, text: string, options?: { height?: number }) => void;
  /**
   * Call at every exit from editing a `text` node, with the resulting text — the just-committed
   * value on blur/Enter, or the node's own already-committed `text` on an Escape-revert (which
   * never commits). Deletes the node, as its own undo step, only when it's empty *and* has never
   * received a real commit (`textOrigin` still `'auto'`) — the fix for an abandoned, never-typed
   * Text element that would otherwise sit on the canvas invisible forever. A node whose content was
   * typed and later deliberately cleared (`textOrigin: 'explicit'`) is left alone. No-op for every
   * other node type, and for a `text` node that isn't actually empty.
   */
  finishTextEdit: (id: string, resultingText: string) => void;
  updateEdgeById: (id: string, patch: Partial<Omit<DraftEdge, 'id' | 'source' | 'target'>>, label?: string) => void;
  /** Dragging an existing connector's endpoint to a new node/side. */
  reconnectEdge: (
    id: string,
    endpoint: 'source' | 'target',
    newNodeId: string,
    newSide: Side | undefined,
    newOffset?: number,
    participantId?: string,
  ) => void;
  /**
   * Moves the end these connectors have at a messaging cluster: to the cluster itself or something in
   * it (`id`), or to a topic made there for them, by the name given or one still to be typed. Their
   * meaning is read again for what they now join. `joins` makes it part of the step that drew them,
   * while that is still the last thing done. The id they end at, or `null` when nothing moved.
   */
  landEnds: (
    edgeIds: readonly string[],
    end: 'source' | 'target',
    to: { id: string } | { inside: string; text?: string },
    options?: { joins?: boolean },
  ) => string | null;
  /** Swaps a connector's source and target (and their anchors) — nothing else. See `reverseEdge`. */
  reverseEdge: (id: string) => void;
  /** Puts a new shape into the middle of a connector, with a gap opened for it, in one undo step: the
   *  splice a shape dropped onto the line makes. Its id, or `null` where it could not. */
  insertOnEdge: (edgeId: string, what: CompanionSpec, label: string) => string | null;
  /** The "Insert Worker" quick fix (see `document/connectorSemantics.ts`'s `RelationshipQuickFix`):
   *  replaces one edge with a new Worker service node and two new edges (source→worker,
   *  worker→target), their semantics drawn from the same capability matrix as everywhere else —
   *  one undo step. A no-op if the edge or either endpoint no longer resolves. */
  insertWorkerOnEdge: (edgeId: string) => void;
  /** A connection pooler put into the connector between a service and its database. */
  insertPoolerOnEdge: (edgeId: string) => void;
  /** Turns a service's connector to a proxy that already stands in front of the same database. */
  connectThroughProxy: (edgeId: string, proxyId: string) => void;
  /** A pooler in front of a database, taking over every service that reached it directly. */
  addPooler: (databaseId: string) => void;
  /** Puts an existing shape into the middle of a connector: `A → B` becomes `A → node → B`.
   *  False (and nothing changes) when that shape can't stand there — see `canSpliceInto`. */
  spliceIntoEdge: (nodeId: string, edgeId: string) => boolean;
  /** "Add DLQ" — creates a compact, connected Dead Letter Queue companion for a plain Queue. A
   *  no-op if the node isn't a plain queue, is itself a generated DLQ, or already has one. */
  addDeadLetterQueue: (queueId: string) => void;
  /** Draws the way back out of a dead-letter queue: a "replays" connector to the queue it serves.
   *  One undo step; the existing connector's id when the two are already joined that way. */
  addReplayRoute: (deadLetterId: string, queueId: string) => string | null;
  /**
   * Puts architecture shapes of the room on screen into one set of stand-ins (`DraftNode.standsWith`):
   * one undo step. Joins the set one of them is already in, else makes one. `false` when nothing changed.
   */
  standTogether: (ids: readonly string[]) => boolean;
  /** Takes shapes out of their set, keeping each shape, its role and its connectors. */
  standApart: (ids: readonly string[]) => boolean;
  /**
   * Says that `heirId` can take over from `holderId`: puts the two in one set if they are not, marks
   * the holder as holding the work where nothing was said of it, and the heir as a candidate. One
   * undo step. What a person already said of either is kept.
   */
  letTakeOver: (heirId: string, holderId: string) => boolean;
  /**
   * Draws a path held in reserve from `fromId` to `toId` (`kind: 'failover'`): what `fromId` is
   * drawn to use once what it usually reaches is lost. `like` names the connector it stands in
   * for, whose meaning it takes (a write stays a write). One undo step; the existing connector's
   * id when the two are already joined that way.
   */
  addFailoverPath: (fromId: string, toId: string, like?: string) => string | null;
  /** Says whether a write waits for its copy on a connector that copies data, or clears what was said. */
  setEdgeReplicationMode: (id: string, mode: ReplicationMode | undefined) => void;
  /** Says what one hand-off of a message promises, or clears what was said. */
  setEdgeDelivery: (id: string, delivery: DeliveryGuarantee | undefined) => void;
  /** Adds a folded business action linked to this interaction; a canvas gesture may choose its target. */
  addCompensation: (edgeId: string, targetId?: string) => string | null;
  setCompensationVisible: (id: string, visible: boolean) => void;
  setCompensationParticipants: (id: string, sourceId: string, targetId: string) => void;
  removeCompensation: (id: string) => void;
  /** Removes a generated DLQ and its connecting edge — never deletes a node the edge was manually
   *  reconnected onto (see `deliveryRole` guard in the implementation). A no-op if there's no
   *  outgoing `deadLetters` edge. */
  removeDeadLetterQueue: (queueId: string) => void;
  /** "Add Consumer" — creates a Worker service connected with whatever semantic/kind the
   *  capability matrix already resolves for this pairing (`consumes` for a queue/stream,
   *  `deliversTo` for a topic — though this is never offered for a topic; see
   *  `commands/registry.ts`). */
  /** Puts a new shape inside a Boundary, which grows to hold it. Answers what was made, or null. */
  addInside: (boundaryId: string, what: Omit<CreateNodeInput, 'x' | 'y' | 'parentId'>, label: string) => DraftNode | null;
  addConsumer: (sourceId: string) => void;
  /** "Add Subscriber" — a Topic's own fan-out companion: creates a Queue connected with the
   *  matrix's `topic>queue` relation (`fansOut`). Repeatable, unlike the DLQ toggle — a topic
   *  fanning out to several queues is normal, so this never becomes "Remove Subscriber"; the
   *  created queue deletes like any other node. A no-op if the node isn't a Topic. */
  addSubscriber: (topicId: string) => void;
  /** "Add Data Store" — a Service's own companion: a Data Store connected with the matrix's
   *  `service>database` relation (`writes`). Repeatable; a no-op for a kind that doesn't own data
   *  (an external system, a scheduler, a gateway — see `commands/registry.ts`). */
  addDataStore: (serviceId: string) => void;
  /** "Add Service" — a Gateway's own companion: a Service it `routes` to. A no-op for a
   *  non-gateway. */
  addRoutedService: (gatewayId: string) => void;
  /**
   * The one motion behind every "Add <companion>" quick action: a new node of `companion`'s kind
   * placed beside `sourceId`, connected with whatever semantic/kind the capability matrix already
   * resolves for the pairing — exactly what a hand-drawn connector between the two would read —
   * as one undo entry that selects the companion. `addConsumer`/`addSubscriber`/`addDataStore`/
   * `addRoutedService` are this with their kind filled in.
   */
  addCompanion: (sourceId: string, companion: CompanionSpec, label: string) => void;
  /** Sets a `deadLetters` edge's delivery-attempts count, clamped to a sane range. */
  setEdgeDeliveryAttempts: (id: string, attempts: number) => void;
  updateEdgeLabel: (id: string, label: string) => void;
  /** Sets (or clears) a semantic type — fills the default label only if the
   *  edge has none, and never touches `accent`. See `document/edgeSemantics.ts`. */
  setEdgeSemantic: (id: string, semantic: EdgeSemantic | undefined) => void;
  /** Free-text condition chip, e.g. "approved" — display only, never evaluated. */
  /** How often a connector moves its data ("hourly"); empty clears it. */
  setEdgeCadence: (id: string, cadence: string | undefined) => void;
  /** Draws connectors as portals (a labelled stub at each end, `DraftEdge.portal`) or as lines
   *  again. One undo step; `false` when nothing changed. */
  setEdgesPortal: (ids: readonly string[], portal: boolean) => boolean;
  /** Spotlights everything `nodeId`'s data comes from and everything it feeds (`lineageOf`). */
  showLineage: (nodeId: string) => void;
  /** Lights the answer to a question about this shape in the view: what its arrows lead to, what
   *  leads to it, or both, by any relation, however many relations on. The focus remembers the
   *  question, so the indicator can say it and count what is in other views. `false`, and nothing
   *  changed, when the drawing has no answer. A view like the spotlight. */
  askAbout: (nodeId: string, ask: ReachWay) => boolean;
  setEdgeCondition: (id: string, condition: string) => void;
  /** Free-text response chip, e.g. "200 Customer" — display only, see `DraftEdge.response`. */
  setEdgeResponse: (id: string, response: string) => void;
  /** Toggles the reply line's existence, independent of `response`'s text — see `DraftEdge.hasResponse`. */
  setEdgeHasResponse: (id: string, hasResponse: boolean) => void;
  /** Takes one connector's routing out of the router's hands, or hands it back
   *  — see `DraftEdge.routeMode`. */
  setEdgeRouteMode: (id: string, mode: RouteMode | undefined) => void;
  /** Draws a connector through the bends the user dragged it to, or with none hands its whole path
   *  back to the router — see `DraftEdge.waypoints`. One undo step per drag. */
  setEdgeWaypoints: (id: string, waypoints: readonly DraftPoint[] | undefined) => void;
  /** Hands every manually-routed connector back to Smart Routing, in one undo
   *  step. Never moves a node, and never touches an anchor. */
  tidyConnections: () => void;
  /** Lets connectors' pinned ends attach automatically again — the start, the end or both — in one
   *  undo step (see the pin contract in `edges/routing.ts`). */
  autoAttachEnds: (ids: readonly string[], end: EdgeEnd) => void;
  /** Pins connectors' automatic ends exactly where they are drawn now, in one undo step. */
  pinEnds: (ids: readonly string[], end: EdgeEnd) => void;
  /**
   * Works out what Arrange would do and applies none of it: the room on screen laid out again from
   * scratch (or, with `selection`, the selected shapes), reading each way the person may choose
   * between, for `ArrangeBar` to show. The engine is the AI agent's `{op:"arrange"}`, loaded on
   * demand and run on a worker thread (`agent/offThread.ts`) so the page stays free; `signal` cancels
   * it. A `preset` (`commands/arrange.ts`'s `ARRANGE_PRESETS`) names what the default leaves to the engine: a reading
   * direction kept as asked, the spacing, or a flow to lay out straight. Resolves the preview,
   * `'unchanged'` when arranging moves nothing, `'no-room'` when a selection can't be put back without
   * running into its surroundings, or `null` when the room changed while it was worked out, the work
   * was cancelled, or it can't be edited right now.
   */
  planArrange: (selection?: boolean, options?: { preset?: ArrangePreset; signal?: AbortSignal }) => Promise<ArrangePreview | 'unchanged' | 'no-room' | null>;
  /**
   * Applies the direction a preview from `planArrange` shows, as one undo step labelled "Arrange".
   * False, and nothing applied, when the room has changed since it was worked out. The only way an
   * Arrange reaches the diagram.
   */
  commitArrange: (preview: ArrangePreview) => boolean;
  /**
   * Works out what Tidy up would do and applies none of it: the gentle cleanup of `agent/tidy.ts`
   * (straighten connectors that draw a visible kink, re-attach ones drawn through a shape) on the room
   * on screen, or on the selection's neighbourhood when shapes are selected. Run like `planArrange`.
   * Resolves the preview to show, `{ nothing }` when there is nothing to tidy (`stopped`: it ran out of
   * its work budget on a large diagram before it could tell; `reads`: what reads badly all the same,
   * which laying the room out again may fix), or `null` when the room changed, the work was cancelled,
   * or it cannot be edited right now.
   */
  planTidy: (options?: { signal?: AbortSignal }) => Promise<TidyPreview | TidyNothing | null>;
  /**
   * Applies a preview from `planTidy` as one undo step labelled "Tidy up". False, and nothing
   * applied, when the room has changed since it was worked out: the preview describes a room that
   * no longer exists.
   */
  commitTidy: (preview: TidyPreview) => boolean;
  /**
   * Applies what one gesture composed (`uiStore.composePreview`, worked out by `resilience/plan.ts`)
   * as one undo step, with what it added selected. Refused once the room is no longer the one the
   * plan was worked out from. `false` when nothing changed.
   */
  commitCompose: (preview: ComposePreview) => boolean;
  /**
   * Adds an empty failure domain beside one that is drawn (`resilience/plan.ts`'s
   * `planAnotherDomain`): the same size, on the same line, named as the next of its run. One undo
   * step, with the new Boundary selected. Says why, and changes nothing, where there is no place.
   */
  addDomainBeside: (groupId: string) => boolean;
  /**
   * Puts shapes into a Boundary, wherever each is, arranged among themselves as they were
   * (`document/containment.ts`). The Boundary grows to hold them; a locked shape stays. One undo step.
   * Whether anything was put in it.
   */
  putInBoundary: (ids: readonly string[], boundaryId: string) => boolean;
  /** Takes shapes out of the Boundary they share, beside it, into the one round it if there is one. */
  takeOutOfBoundary: (ids: readonly string[]) => boolean;
  /** Draws Boundaries in (or out) to what they hold, moving nothing in them. Whether one changed. */
  fitBoundaries: (ids: readonly string[]) => boolean;
  /** Draws Boundaries collapsed into cards, or opens them again. One undo step; nothing in them changes. */
  collapseBoundaries: (ids: readonly string[], collapsed: boolean) => boolean;
  /**
   * Declares shapes and Boundaries to be `value` in `dimension`, or nothing in it for `null`. One undo step,
   * carried to every drawing of the same thing. Whether anything changed.
   */
  classify: (ids: readonly string[], dimension: string, value: string | null) => boolean;
  /**
   * Gives a dimension, or one value of it, another name everywhere in the file, as one undo step. A value
   * given another's name joins it; a dimension never does, because an element may be in both.
   */
  renameClassification: (dimension: string, value: string | null, name: string) => boolean;
  /** Takes a dimension, or one value of it, off everything in the file, as one undo step. */
  removeClassification: (dimension: string, value: string | null) => boolean;
  /**
   * Replaces `find` with `replace` in every label of every room of the file (shape names, connector
   * labels, attachment text, flow titles) as one undo step, staying in the room on screen. Returns
   * how many occurrences changed — `0` when nothing matched, in which case nothing was recorded.
   */
  findAndReplace: (find: string, replace: string, options?: ReplaceOptions) => number;
  /** Materializes a real Junction where a connector's shared routing trunk
   *  already appears to branch, and re-points that bundle's members through
   *  it — the deliberate step from automatic routing to explicit control. */
  convertBundleToJunction: (edgeId: string) => void;
  /**
   * Puts Junctions into one group (`DraftNode.link`, `src/junctions/`), wherever in the file they
   * are — one undo step. `into` names a group to join; without it the first that already has one
   * decides, or a new group is made. The group's link, or `null` when nothing changed.
   */
  linkJunctions: (ids: readonly string[], into?: string) => string | null;
  /** Takes Junctions out of their groups, keeping each shape, its label and its connectors. */
  unlinkJunctions: (ids: readonly string[]) => boolean;
  /** Renames a group: the label on every member, in every room, as one undo step. */
  renameJunctionGroup: (link: string, label: string) => boolean;
  /**
   * Adds a counterpart of a Junction to the room on screen, centred on `center` and selected: the
   * same label, colour and size, in the same group. A Junction that had no group yet gets one in the
   * same undo step. `null` when the Junction is gone or the file is full.
   */
  addJunctionCounterpart: (sourceId: string, center: { x: number; y: number }) => DraftNode | null;
  /**
   * Draws the part `sourceId` again in the room on screen, its top-left corner at `at`, and selects
   * the new drawing: the same thing, in one more view (`appearances/groups.ts`). One undo step,
   * which also founds the group when the part was drawn only once. `null` when it cannot go here:
   * the thing is already in this view, the view is inside one of its drawings, or the file is full.
   */
  drawAgain: (sourceId: string, at: { x: number; y: number }) => string | null;
  /** Makes one drawing its own thing: it keeps what it says and stops following the others. */
  separateDrawing: (id: string) => boolean;
  /** Writes what this drawing says on the thing's other drawings: every shared field, or those named. */
  applySharedEverywhere: (id: string, fields?: readonly SharedField[]) => boolean;
  /** This drawing keeps its own name from here on; the thing's name no longer reaches it. */
  keepNameHere: (id: string) => boolean;
  /** This drawing goes by the thing's name again. */
  shareNameHere: (id: string) => boolean;
  setEdgeInteractionMode: (id: string, mode: 'sync' | 'async') => void;
  toggleEdgeAsync: (id: string) => void;
  /** Sets (or clears) a connector's flow-behaviour kind — see `ConnectorKind`. */
  setEdgeKind: (id: string, kind: ConnectorKind | undefined) => void;
  commitPositions: (positions: Map<string, { x: number; y: number }>) => void;
  /** Moves every selected node by a pixel delta — repeated taps coalesce. */
  /** Moves the selection by `(dx, dy)` — or the shapes `ids`, when the keys that asked were pressed on
   *  a selection that has changed since (`nudgeCoalescer.ts` applies a frame late). */
  nudgeSelection: (dx: number, dy: number, ids?: readonly string[]) => void;
  deleteSelection: () => void;
  /** Deletes the selection and joins the lines through each removed shape back up
   *  (`removeAndBridge`). Refused with a toast when a shape has several ways in and out. */
  deleteSelectionKeepingLines: () => void;
  /** Turns every selected architecture shape into `type` in place, keeping its connectors, flows,
   *  attachments and room (`convertNodeType`). One undo step; nothing happens if none changes. */
  convertSelection: (type: ConvertibleType) => void;
  duplicateSelection: () => void;
  /** Returns what went onto the clipboard, encoded, or `null` when nothing was copied — so a
   *  native `copy` event can also hand it to the system clipboard (see `EditorScreen`). */
  copySelection: () => string | null;
  /** Copies the selection, then deletes it — one undo entry (the delete). Returns like `copySelection`. */
  cutSelection: () => string | null;
  /** `targetCenter` is where the pasted fragment's center should land, in
   *  document coordinates — typically the pointer or current viewport
   *  center. Omitted falls back to a small offset from the fragment's own
   *  original position. `exact: true` (the right-click menu's "Paste at this
   *  point") skips the repeated-paste diagonal stagger `targetCenter` alone
   *  would otherwise still pick up — a deliberate "land exactly here" click
   *  should never drift because an earlier, unrelated paste happened first. */
  paste: (targetCenter?: { x: number; y: number }, options?: { exact?: boolean }) => void;
  /** Decodes clipboard text obtained some other way (a native `paste` event's
   *  `clipboardData`, or a menu's own read of it) and, if it's
   *  a Draft Canvas fragment, adopts it as the in-memory clipboard. Returns
   *  whether it actually was Draft Canvas content — foreign text is a silent
   *  no-op, not an error. */
  applyExternalClipboardText: (text: string) => boolean;
  align: (edge: AlignEdge) => void;
  distribute: (axis: 'x' | 'y') => void;
  /** Gives the selected shapes the largest width (or height) among them — one undo step. */
  matchSize: (dimension: 'width' | 'height') => void;
  /**
   * Nudges shapes a few pixels so every connector that is drawn with a kink of no more than
   * `STRAIGHTEN_LIMIT` runs straight (one the router already draws level is left alone) — the light
   * alternative to Arrange. Only the selected shapes move when there is a selection. One undo step;
   * false when there was nothing to straighten.
   */
  straighten: () => boolean;
  /** Puts a boundary round the selection: a plain one, or already of the kind asked for. */
  groupSelection: (as?: { boundaryPreset?: BoundaryPreset; text?: string; failureDomain?: string }) => void;
  ungroupSelection: () => void;
  raise: (toFront?: boolean) => void;
  lower: (toBack?: boolean) => void;

  /* Attachments */
  attachToNode: (hostId: string, attachment: Attachment, insertIndex?: number) => void;
  /** Folds an existing canvas node into a host's attachments (drag-to-attach). */
  /** Returns the id of the attachment the card became, or `null` when the fold was refused (a
   *  full host, or a card carrying attachments of its own) — the caller can then mark it as
   *  freshly arrived, which is what gives a dropped capsule its landing animation. */
  attachExistingNode: (nodeId: string, hostId: string) => string | null;
  detachAttachment: (hostId: string, attachmentId: string) => void;
  updateAttachment: (hostId: string, attachmentId: string, patch: Partial<Omit<Attachment, 'id'>>) => void;
  removeAttachment: (hostId: string, attachmentId: string) => void;
  reorderAttachment: (hostId: string, attachmentId: string, direction: -1 | 1) => void;

  /* Edge attachments — see `AttachmentChipRow` in `AttachmentPresentation.tsx`. */
  attachToEdge: (edgeId: string, attachment: Attachment) => void;
  /** Dragging an existing Note/Code node onto a connector folds it into that connector's
   *  attachment — the same idea as `attachExistingNode`, mirrored for an edge target. Returns the
   *  new attachment's id, or `null` when refused. */
  attachExistingNodeToEdge: (nodeId: string, edgeId: string) => string | null;
  updateEdgeAttachment: (edgeId: string, attachmentId: string, patch: Partial<Omit<Attachment, 'id'>>) => void;
  removeEdgeAttachment: (edgeId: string, attachmentId: string) => void;
  detachEdgeAttachment: (edgeId: string, attachmentId: string) => void;
  reorderEdgeAttachment: (edgeId: string, attachmentId: string, direction: -1 | 1) => void;

  /* Boundary containment */
  /** Commits a finished drag: the new positions, and — in the same write — each moved shape's
   *  boundary membership agreeing with where it landed, so a later delete or boundary drag acts on
   *  what is visibly inside. One write, because every write re-derives the whole diagram's routing
   *  and crossings, and doing that twice per drop was the largest part of its cost. */
  commitMove: (positions: Map<string, { x: number; y: number }>, movedIds: Iterable<string>) => void;
  /** Locks the position of the selected shapes (`DraftNode.held`), or unlocks them: nothing moves or
   *  resizes a locked shape. Moves nothing itself. One undo step; `false` when nothing changed. */
  holdSelection: (held: boolean) => boolean;
  /** `holdSelection` for the shapes named, selected or not. */
  holdNodes: (ids: readonly string[], held: boolean) => boolean;
  /** One frame of the Make room drag: `base` (the room as the drag found it) with everything past
   *  the line moved by `push.delta`. Inside the drag's interaction, so the whole drag is one step. */
  pushRoom: (base: DraftDocument, push: RoomPush) => void;
  /** A resize handle let go: the new box, with membership following (see `reconcileAfterResize`). */
  resizeNode: (id: string, box: { x?: number; y?: number; width: number; height: number }) => void;
  /** Explicitly expand saved or manually resized architecture labels, as one undoable change. */
  fitSelectedLabels: () => void;

  /* Flows */
  /** Returns the new flow's id, or `null` when the document is already at `LIMITS.maxFlows`. */
  beginFlowTrace: (flowId?: string) => void;
  traceEdge: (edgeId: string) => void;
  finishFlowTrace: () => boolean;
  createFlow: (title?: string) => string | null;
  /** Saves the walk being presented as a flow of the file, in one undo step, and carries on
   *  presenting it from the same moment. The new flow's id, or `null` when nothing was kept. */
  keepWalk: () => string | null;
  /** Tells a connector next in the walk being presented (`presentation/walk.ts`'s `tellNext`):
   *  the walk is reshaped to the order the presenter takes. Never touches the document. */
  tellWalkNext: (edgeId: string) => boolean;
  renameFlow: (flowId: string, title: string) => void;
  /** Sets, or clears (`accent: null`), a flow's lens accent — see `DraftFlow.accent`. */
  setFlowAccent: (flowId: string, accent: Accent | null) => void;
  deleteFlow: (flowId: string) => void;
  addEdgeToFlow: (flowId: string, edgeId: string, caption?: string) => void;
  removeFlowStep: (flowId: string, stepId: string) => void;
  moveFlowStep: (flowId: string, stepId: string, direction: -1 | 1) => void;
  updateFlowStepCaption: (flowId: string, stepId: string, caption: string) => void;
  /** Adds/removes a node from a step's `extraNodeIds` — a "frame" step's spotlight beyond its primary connector. */
  addFlowStepExtraNode: (flowId: string, stepId: string, nodeId: string) => void;
  removeFlowStepExtraNode: (flowId: string, stepId: string, nodeId: string) => void;
  addFlowStepExtraEdge: (flowId: string, stepId: string, edgeId: string) => void;
  removeFlowStepExtraEdge: (flowId: string, stepId: string, edgeId: string) => void;
  /** Sets, or clears (`viewport: null`), a step's explicit playback viewport. */
  setFlowStepViewport: (flowId: string, stepId: string, viewport: DraftViewport | null) => void;
  /** What the presenter wants to remember to say at a step; empty takes it away. */
  updateFlowStepNote: (flowId: string, stepId: string, note: string) => void;
  /** Appends a step with no connector of its own: a view, some shapes and connectors lit, or both. */
  addFlowSceneStep: (flowId: string, scene: SceneStepInput) => void;
  /** Sets, or clears (`null`), the part of the room a step shows. Takes the place of a pinned viewport. */
  setFlowStepFrame: (flowId: string, stepId: string, frame: DraftStepFrame | null) => void;
  /** Sets, or clears (`null`), the shape a step goes inside, and the flow told in there. */
  setFlowStepEnter: (flowId: string, stepId: string, enter: DraftStepEnter | null) => void;
  /** Whether a flow's picture is built up as it is told. */
  setFlowBuildUp: (flowId: string, buildUp: boolean) => void;
  /** What of a proposed change a step shows while presenting; `undefined` shows everything as drawn. */
  setFlowStepShow: (flowId: string, stepId: string, show: StepShow | undefined) => void;
  /**
   * Sets, or clears, what a step takes down while it is told (`DraftFlowStep.down`): the step then
   * shows that outage. One undo step. Nothing about the diagram itself changes: nothing is down.
   */
  setFlowStepDown: (flowId: string, stepId: string, ids: readonly string[] | undefined) => void;
  /** Which flow's step badges show on the canvas. `null` shows none. */
  setSelectedFlowId: (flowId: string | null) => void;

  /* Open points — what the discussion has not settled yet, attached to the elements it concerns */
  /** Raises one point about every target at once; `null` when it couldn't land (nothing to attach
   *  to, or the cap). */
  addOpenPoint: (kind: OpenPointKind, targets: readonly OpenPointTarget[], context?: string) => string | null;
  setOpenPointKind: (pointId: string, kind: OpenPointKind) => void;
  /** Coalesces a burst of typing into one undo step, like `updateNodeText`. */
  setOpenPointContext: (pointId: string, context: string) => void;
  /** Settles a point. Changes nothing about the shapes it concerns; the point stays, folded away. */
  resolveOpenPoint: (pointId: string, resolution?: string) => void;
  setOpenPointResolution: (pointId: string, resolution: string) => void;
  reopenOpenPoint: (pointId: string) => void;
  removeOpenPoint: (pointId: string) => void;
  addOpenPointTargets: (pointId: string, targets: readonly OpenPointTarget[]) => void;
  /** Detaches one element from a shared point; the last one takes the point with it. */
  removeOpenPointTarget: (pointId: string, target: OpenPointTarget) => void;
  /** A reply under a point, after the others; `false` when it could not land (nothing said, or the cap). */
  addOpenPointReply: (pointId: string, reply: OpenPointReply) => boolean;
  /** Coalesces a burst of typing into one undo step. Down to nothing removes the reply. */
  editOpenPointReply: (pointId: string, replyId: string, text: string) => void;
  removeOpenPointReply: (pointId: string, replyId: string) => void;
  /**
   * Marks the shapes and connectors named (in the room on screen) as proposed, or as existing again.
   * Only architecture shapes take the mark. One undo step; `false` when nothing changed.
   */
  markProposed: (ids: { nodes?: readonly string[]; edges?: readonly string[] }, proposed: boolean) => boolean;
  /** Puts plain text on the system clipboard.
   *  Not a document edit — no undo step, nothing touched. */
  /** Resolves to whether the text reached the system clipboard. */
  copyText: (text: string) => Promise<boolean>;

  /* Document-level */
  rename: (title: string) => void;
  /** `coalesceKey` folds a continuous control (a slider drag) into one undo step. */
  updateSettings: (patch: Partial<DraftSettings>, options?: { coalesceKey?: string }) => void;
  /** Gives the open diagram its own look, or with `undefined` lets it follow this device again. One undo step. */
  setDocumentStyle: (style: DocumentStyle | undefined, options?: { coalesceKey?: string }) => void;
  persistViewport: (viewport: DraftViewport) => void;

  /* History */
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;

  /* Selection and modes */
  setSelection: (selection: Selection) => void;
  setSaveState: (state: SaveState) => void;
  /** Takes on a title/project changed in another tab, without an undo step or a new save. */
  adoptStoredMetadata: (documentId: string, metadata: SharedMetadata) => void;
  /** Switches between editing and presenting. `viewport` is the camera to come back to when the
   *  presentation ends — passed only by the one entry point that starts a presentation. */
  setMode: (mode: EditorMode, viewport?: DraftViewport) => void;
  setFlowPlayback: (playback: Partial<FlowPlaybackState>) => void;

  /* Focus mode */
  /** `question` only when what is lit is the answer to one (`askAbout`). */
  enterFocus: (nodeIds: string[], edgeIds: string[], question?: FocusQuestion) => void;
  /** Lights what a classification's legend picked out. Exits like any focus. */
  lightDeclared: (pick: ClassPick, lit: { nodeIds: string[]; edgeIds: string[] }) => void;
  exitFocus: () => void;

  /* Outage walk */
  /** Starts an outage walk with nothing down yet: the next shape chosen is taken down. Ends Focus:
   *  one dimming system at a time. */
  startOutage: () => void;
  /** Takes a shape (or a Boundary and what is in it) down and shows what follows across the room.
   *  `whole` takes every instance of a Service drawn with several, rather than one of them. */
  takeDown: (nodeId: string, whole?: boolean) => void;
  /** Takes a connector down: its two ends stay up, and nothing travels between them. */
  cutConnector: (edgeId: string) => void;
  /** Takes another shape or Boundary down beside what is already down: several at once. */
  alsoTakeDown: (nodeId: string) => void;
  /** Brings one of the things that are down back up. The last one leaves the walk open, with nothing down. */
  bringBack: (nodeId: string) => void;
  endOutage: () => void;

  /* Depth */
  /** Step into a shape's inside. Pure navigation: nothing is written, and an inside that does not
   *  exist yet stays unwritten until the first shape is drawn there. `false` when it can't. */
  enterInside: (nodeId: string) => boolean;
  /** Climb back out to `depth` rooms below the root (0 is the document itself). */
  exitTo: (depth: number) => void;
  /** Says what this view is showing — or, with `undefined`, that nothing is claimed about it. */
  setViewLevel: (level: ViewLevel | undefined) => void;
  /** Says what the room `depth` levels out from the canvas is showing. See the implementation. */
  setOuterViewLevel: (depth: number, level: ViewLevel | undefined) => void;
}

/** What `applyToFile` may be told about the file it is handed. */
export interface ApplyToFileOptions {
  /**
   * The file goes in exactly as handed over, and nothing is carried between the drawings of a
   * part. For a file that is already whole: one made somewhere that settled it (an agent's
   * commit, a proposal), one put back (a revision restored, a merge, one person's changes taken
   * back), and an action that wrote a group itself and means exactly what it wrote ("Use the
   * shared name", find and replace, "Make this its own thing"). Settling any of those again reads
   * the drawings the action deliberately left alone as edits to carry, and overwrites them.
   *
   * Without it, an edit to one drawing is carried to the others (`settleSame`), which is right for
   * a plain edit to one place in the file and for nothing else.
   */
  asGiven?: boolean;
}

/** A file that goes in as it was handed over (`ApplyToFileOptions.asGiven`). */
const AS_GIVEN: ApplyToFileOptions = Object.freeze({ asGiven: true });

export interface ApplyOptions {
  /** Entries with the same key merge, so text editing is one undo step. */
  coalesceKey?: string;
  selection?: Selection;
  /** See `FlowSessionSnapshot` in `history/HistoryStack.ts`. Only `deleteFlow` sets these. */
  flowSessionBefore?: FlowSessionSnapshot;
  flowSessionAfter?: FlowSessionSnapshot;
  /**
   * The edit deletes shapes. When one of them held what is inside a part that is drawn in another
   * view too, that inside is handed to a drawing that remains, in the same step
   * (`appearances/inside.ts`). Set by the deletes a person makes; a cut takes its inside along.
   */
  handsOver?: boolean;
}

/** The node fields whose value changes a node's `categoryOf` result (see
 *  `document/connectorSemantics.ts`) — a change to any of these can make an incident edge's
 *  inferred relationship stale, so `updateNodeById` re-runs `reinferIfEligible` on every edge
 *  touching the node whenever a patch touches one of these. */
const KIND_FIELDS = ['serviceKind', 'databaseKind', 'queueKind', 'actorKind', 'componentKind', 'artifactKind'] as const;
/** Where a shape is and how big: a change that names one of these is the person's own word on it. */
const BOX_FIELDS = ['x', 'y', 'width', 'height'] as const;

/**
 * Re-evaluates every edge incident to a node after a patch changes one of `KIND_FIELDS` — the same
 * "don't silently keep an obviously stale relationship, don't silently delete the edge either"
 * correction `reinferIfEligible` already gives a reconnected/reversed edge, generalized to a plain
 * subtype change (switching a Service node from Generic to Worker, a Data Store from Generic to
 * Cache, etc.). Reuses `reinferIfEligible` unchanged: an edge with an explicit (user-picked)
 * semantic is never touched; one whose semantic was inferred or never set gets recomputed against
 * the node's new category.
 */
function reinferIncidentEdges(doc: DraftDocument, nodeId: string, before: DraftDocument): DraftDocument {
  const incidentIds = doc.edges.filter((e) => e.source === nodeId || e.target === nodeId).map((e) => e.id);
  return incidentIds.reduce((d, edgeId) => reinferIfEligible(d, edgeId, before), doc);
}

/**
 * Follows a Service node's primary label to its new `serviceKind` — "Generic" becomes "Service",
 * "API" becomes "API", etc. — but only while the label is still system-managed. `before` is the
 * node as it stood *before* this patch (so a caller-supplied `text` in the same patch, however
 * unlikely alongside a `serviceKind` change, is respected — this only steps in when the patch
 * itself left `text` untouched). Reuses `defaultTextFor` — the exact function `createNode` itself
 * calls — so a node created with a subtype and one that later changes to it always land on the
 * same name, never a second, drifting copy of the naming table.
 */
function applyServiceAutoLabel(doc: DraftDocument, nodeId: string, before: DraftNode, patch: Partial<DraftNode>): DraftDocument {
  if (before.type !== 'service' || before.textOrigin !== 'auto' || patch.text !== undefined) return doc;
  const node = doc.nodes.find((n) => n.id === nodeId);
  if (!node) return doc;
  return updateNode(doc, nodeId, { text: defaultTextFor('service', node.serviceKind) });
}

/**
 * The same idea as `applyServiceAutoLabel`, for Component's own subtype/label pairing — kept as a
 * separate function rather than one shared, parameterized helper so each stays a plain, obviously
 * correct three-line check, not a body threading two different field names through one signature.
 */
function applyComponentAutoLabel(doc: DraftDocument, nodeId: string, before: DraftNode, patch: Partial<DraftNode>): DraftDocument {
  if (before.type !== 'component' || before.textOrigin !== 'auto' || patch.text !== undefined) return doc;
  const node = doc.nodes.find((n) => n.id === nodeId);
  if (!node) return doc;
  return updateNode(doc, nodeId, { text: defaultTextFor('component', undefined, node.componentKind) });
}

/** And for an Artifact: "File" becomes "Certificate" while nobody has named it. */
function applyArtifactAutoLabel(doc: DraftDocument, nodeId: string, before: DraftNode, patch: Partial<DraftNode>): DraftDocument {
  if (before.type !== 'artifact' || before.textOrigin !== 'auto' || patch.text !== undefined) return doc;
  const node = doc.nodes.find((n) => n.id === nodeId);
  if (!node) return doc;
  return updateNode(doc, nodeId, { text: defaultTextFor('artifact', undefined, undefined, undefined, node.artifactKind) });
}

/**
 * The same idea for Actor, with one extra case: a label that is still one of the kinds' own names
 * ("User", "System", "AI Agent"…) follows too, whatever `textOrigin` says. Actors were created with
 * an explicit "User" whatever their kind until this followed the kind, so most saved ones carry that
 * placeholder marked as a typed name; a user who switches one to AI Agent means the robot to stop
 * being called "User". Any other name, typed or from a starter, stays.
 */
function applyActorAutoLabel(doc: DraftDocument, nodeId: string, before: DraftNode, patch: Partial<DraftNode>): DraftDocument {
  if (before.type !== 'actor' || patch.text !== undefined) return doc;
  const text = (before.text ?? '').trim();
  const placeholder =
    before.textOrigin === 'auto' || ACTOR_KINDS.some((kind) => defaultTextFor('actor', undefined, undefined, kind) === text);
  if (!placeholder) return doc;
  const node = doc.nodes.find((n) => n.id === nodeId);
  if (!node) return doc;
  return updateNode(doc, nodeId, { text: defaultTextFor('actor', undefined, undefined, node.actorKind), textOrigin: 'auto' });
}

/**
 * Best-effort: a missing/denied Clipboard API (insecure context, an older browser, a test env) never
 * breaks same-tab copy/paste, which the in-memory `clipboard` already covers on its own.
 *
 * Resolves to whether the text actually left the app. Copying shapes doesn't care (it has the
 * in-memory clipboard), but a copy whose whole point is *the system clipboard* — text copied for
 * another app — must not tell someone it worked when it didn't.
 */
async function writeSystemClipboard(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

let interaction: Interaction | null = null;
/**
 * Every `setDocument`, and those that opened a canvas rather than reloading the one on screen
 * (`keepPath`: the desktop shell after an outside edit). An id alone can't say the canvas is the same
 * one — an import keeps its id, and so does a share link of a diagram you hold — and a live session
 * must not take a different file put in its place for an edit to share (`collabBridge`).
 */
const documentLoads = { all: 0, openings: 0 };
/** The last system-clipboard text `syncClipboardFromSystem` has already
 *  applied, so an unchanged clipboard doesn't keep resetting `pasteRepeat`. */
let lastSystemClipboardText: string | null = null;
const PASTE_STAGGER_STEP = 16;

const stepped = (offset: { x: number; y: number }, by: number) => ({ x: offset.x + by, y: offset.y + by });

/**
 * Where a copy goes so that none of it is right on top of a shape its own size: two of the same in
 * one place look like one, and the person who copied it saw nothing happen and pasted again. It
 * steps down and to the right until it can be told from what is there.
 */
function besideTwins(doc: DraftDocument, copies: readonly DraftNode[], offset: { x: number; y: number }, step: number): { x: number; y: number } {
  const bySize = new Map<string, DraftNode[]>();
  for (const node of shownNodes(doc.nodes)) {
    const size = `${node.width}x${node.height}`;
    bySize.set(size, [...(bySize.get(size) ?? []), node]);
  }
  const twins = copies.map((copy) => ({ copy, there: bySize.get(`${copy.width}x${copy.height}`) ?? [] })).filter((pair) => pair.there.length > 0);
  const covers = (at: { x: number; y: number }) =>
    twins.some(({ copy, there }) => there.some((node) => Math.abs(copy.x + at.x - node.x) < step / 2 && Math.abs(copy.y + at.y - node.y) < step / 2));
  let at = offset;
  // As many steps as there are shapes to step past, at the most.
  for (let tries = 0; tries < doc.nodes.length && covers(at); tries += 1) at = stepped(at, step);
  return at;
}
/** Where the last paste was aimed — see `paste`. */
let lastPasteTarget: { x: number; y: number } | null = null;
const CONNECTORS_NEED_SHAPES = 'Connectors are copied with the shapes they join — select those too.';

/**
 * The selection with anything the edit removed taken out — a command that deletes elements without
 * naming a new selection (removing a DLQ, say) must not leave the store, and every redo, holding ids
 * that no longer exist.
 *
 * Judged by the ids themselves, never by counting: an edit that removes one shape and adds another
 * leaves the totals where they were and a selected id gone. Each selected id is looked up in the
 * index its array already has, so the cost is the selection's, not the document's — and an edit that
 * touched neither array (a rename of the title, a flow) is answered without a lookup at all.
 */
function selectionIn(next: DraftDocument, before: DraftDocument, selection: Selection): Selection {
  if (selection.nodes.length === 0 && selection.edges.length === 0) return selection;
  const nodesChanged = next.nodes !== before.nodes;
  const edgesChanged = next.edges !== before.edges;
  if (!nodesChanged && !edgesChanged) return selection;
  const nodeIds = nodesChanged ? nodeIndex(next.nodes) : null;
  const edgeIds = edgesChanged ? edgeIndex(next.edges) : null;
  const nodes = nodeIds ? selection.nodes.filter((id) => nodeIds.has(id)) : selection.nodes;
  const edges = edgeIds ? selection.edges.filter((id) => edgeIds.has(id)) : selection.edges;
  return nodes.length === selection.nodes.length && edges.length === selection.edges.length ? selection : { nodes, edges };
}

/**
 * `adoptStoredMetadata` patches `title`/`projectId` straight onto the live document, deliberately
 * bypassing `apply()` so a cross-tab rename/move doesn't create its own undo step. But `undo`/`redo`
 * swap `document` for an older/newer history snapshot taken *before* that adoption ran, so without
 * this, time-traveling past it would silently revert the adopted value — and the next autosave
 * would then write that reverted value back over the rename/move made in the other tab.
 *
 * Per field, only take the snapshot's value when this specific entry actually changed that field
 * (its `before`/`after` differ there) — that's a real Rename/Move the user is undoing or redoing.
 * Otherwise keep whatever the live document currently carries, so an out-of-band adoption rides
 * through time travel unaffected.
 */
function carryAdoptedMetadata(
  target: DraftDocument,
  before: DraftMetadata,
  after: DraftMetadata,
  live: DraftMetadata,
): DraftDocument {
  const metadata = { ...target.metadata };
  if (before.title === after.title) metadata.title = live.title;
  if (before.projectId === after.projectId) {
    if (live.projectId) metadata.projectId = live.projectId;
    else delete metadata.projectId;
  }
  return { ...target, metadata };
}

/**
 * Closes an open attachment card whose host an edit just took away — deleted, its last attachment
 * gone, or (for a connector's card, which names one attachment) that attachment gone. The card
 * itself unmounts with its host, and its outside-click/Escape listeners with it, so nothing else
 * would ever clear `openAttachmentDetail`: left set, it quietly keeps bare Enter-to-edit, Tab
 * and `]`/`[` standing down, and pops the card back open on redo. A node's popover naming one
 * attachment that's gone keeps showing the rest, as before.
 */
function closeStaleAttachmentDetail(doc: DraftDocument): void {
  closeStaleSequenceFocus(doc);
  const detail = useUiStore.getState().openAttachmentDetail;
  if (!detail) return;
  const host =
    detail.hostKind === 'node'
      ? nodeIndex(doc.nodes).get(detail.hostId)
      : detail.hostKind === 'edge'
        ? edgeIndex(doc.edges).get(detail.hostId)
        : selectSequenceMessage(doc, detail.hostId, detail.messageId);
  const attachments = host?.attachments ?? [];
  const alive =
    attachments.length > 0 &&
    (detail.hostKind === 'node' || detail.attachmentId === null || attachments.some((a) => a.id === detail.attachmentId));
  if (!alive) useUiStore.getState().setOpenAttachmentDetail(null);
}

/** `after` with every link between a participant and its shape brought back into step. */
function linksInStep(before: DraftDocument, after: DraftDocument): DraftDocument {
  const synced = syncLinks(before, after);
  // A shape renamed from inside a sequence may need more room for its new name, as if it had been renamed where it stands.
  return synced.shapes.reduce((doc, id) => growArchitectureToFit(doc, id), synced.doc);
}

/**
 * One selection at a time: what is chosen beside the selection is put down when the selection no
 * longer leaves room for it. `setSelection` and every place the store installs a selection itself
 * (an edit that names one, undo and redo, a gesture given up) go through here. Those used to skip
 * it, and the next Delete or arrow key acted on a message inside a sequence that was no longer
 * selected, or erased chosen strokes along with the shape just added. Writes the UI store, so it is
 * called outside updaters.
 */
function settleSubSelections(selection: Selection, previous?: Selection): void {
  const ui = useUiStore.getState();
  // What is selected inside a sequence belongs to a selection of that sequence alone.
  const inside = ui.sequenceFocus;
  if (inside && !(selection.nodes.length === 1 && selection.edges.length === 0 && selection.nodes[0] === inside.nodeId)) {
    useUiStore.setState({ sequenceFocus: null, sequenceEdit: null });
  }
  // Choosing shapes or connectors puts any chosen sketch strokes down. An edit that leaves the
  // selection as it was (a nudge or recolour of a marquee of shapes and strokes) chose nothing: the
  // strokes stay chosen, so the next Delete still takes them along.
  if (previous && sameSelection(previous, selection)) return;
  if (selection.nodes.length > 0 || selection.edges.length > 0) ui.setInkSelection([]);
}

function sameSelection(a: Selection, b: Selection): boolean {
  if (a === b) return true;
  return a.nodes.length === b.nodes.length && a.edges.length === b.edges.length
    && a.nodes.every((id, i) => b.nodes[i] === id) && a.edges.every((id, i) => b.edges[i] === id);
}

/** After an edit, an undo or someone else's change: what was selected inside a sequence may be gone. */
function closeStaleSequenceFocus(doc: DraftDocument): void {
  const ui = useUiStore.getState();
  if (!ui.sequenceFocus && !ui.sequenceEdit) return;
  const hostId = ui.sequenceFocus?.nodeId ?? ui.sequenceEdit?.nodeId;
  const host = hostId ? nodeIndex(doc.nodes).get(hostId) : undefined;
  const focus = ui.sequenceFocus && host?.sequence ? liveSequenceFocus(host.sequence, ui.sequenceFocus) : null;
  if (focus !== ui.sequenceFocus) ui.setSequenceFocus(focus);
  if (ui.sequenceEdit && (!host?.sequence || !sequenceEditStillThere(host.sequence, ui.sequenceEdit.target))) ui.setSequenceEdit(null);
}

/** `document` carrying a stored title/project — the one place both fields are written together. */
function withSharedMetadata(document: DraftDocument, shared: SharedMetadata): DraftDocument {
  const metadata = { ...document.metadata, title: shared.title };
  if (shared.projectId) metadata.projectId = shared.projectId;
  else delete metadata.projectId;
  return { ...document, metadata };
}

/** The entry with an adopted title/project written into both of its snapshots, on each field it
 *  didn't change itself — see `adoptStoredMetadata`. The same entry when there was nothing to do. */
function rebaseEntryMetadata(entry: HistoryEntry, shared: SharedMetadata): HistoryEntry {
  const { before, after } = entry;
  const titleKept = before.metadata.title === after.metadata.title;
  const projectKept = before.metadata.projectId === after.metadata.projectId;
  const rebase = (document: DraftDocument): DraftDocument =>
    withSharedMetadata(document, {
      title: titleKept ? shared.title : document.metadata.title,
      projectId: projectKept ? shared.projectId : document.metadata.projectId,
    });
  const unchanged = (document: DraftDocument) =>
    (!titleKept || document.metadata.title === shared.title) &&
    (!projectKept || document.metadata.projectId === shared.projectId);
  if (unchanged(before) && unchanged(after)) return entry;
  return { ...entry, before: rebase(before), after: rebase(after) };
}

/**
 * `undo`/`redo` swap `document` without going through `setDocument` (which
 * intentionally resets everything for an unrelated document) — so unlike a
 * fresh open, they need to keep whatever of `selectedFlowId`/`focus` still
 * resolves against the *restored* document, and drop only what doesn't.
 * `flowPlayback` already self-heals this way via its own effect
 * (`useFlowPlayback.ts`) for the same reason: landing on a document where the
 * flow/nodes/edges you had selected no longer exist shouldn't strand you in a
 * mode with no visible way out.
 */
function reconcileSessionState(
  document: DraftDocument,
  state: Pick<EditorStore, 'selectedFlowId' | 'focus'>,
): Partial<EditorStore> {
  const patch: Partial<EditorStore> = {};

  if (state.selectedFlowId && !document.flows.some((flow) => flow.id === state.selectedFlowId)) {
    patch.selectedFlowId = null;
  }

  if (state.focus.active) {
    const nodeIds = new Set(document.nodes.map((node) => node.id));
    const edgeIds = new Set(document.edges.map((edge) => edge.id));
    const survivingNodeIds = state.focus.nodeIds.filter((id) => nodeIds.has(id));
    const survivingEdgeIds = state.focus.edgeIds.filter((id) => edgeIds.has(id));
    const { question } = state.focus;
    if (
      survivingNodeIds.length !== state.focus.nodeIds.length ||
      survivingEdgeIds.length !== state.focus.edgeIds.length
    ) {
      // A question about a shape that is gone has no answer left to show: what it reached stays
      // drawn, but nothing on screen would say what the lit shapes have in common.
      patch.focus =
        survivingNodeIds.length + survivingEdgeIds.length === 0 || (question && !nodeIds.has(question.nodeId))
          ? { active: false, nodeIds: [], edgeIds: [] }
          : { active: true, nodeIds: survivingNodeIds, edgeIds: survivingEdgeIds, ...(question ? { question } : {}) };
    }
  }

  return patch;
}

/** Focus pruned to what still exists after an edit — deleting the focused elements must not
 *  leave Focus on with nothing lit and the whole canvas dimmed. Only the focus half of
 *  `reconcileSessionState`: an edit that removes the selected flow already clears it itself. */
function focusThatSurvives(document: DraftDocument, state: Pick<EditorStore, 'selectedFlowId' | 'focus'>) {
  if (!state.focus.active) return {};
  const { focus } = reconcileSessionState(document, { selectedFlowId: null, focus: state.focus });
  return focus ? { focus } : {};
}

/** The document as it should be saved or exported: `document` with the camera where it really is. */
export function documentWithLiveViewport(state: Pick<EditorStore, 'document' | 'liveViewport'>): DraftDocument {
  return state.liveViewport ? { ...state.document, viewport: state.liveViewport } : state.document;
}

export type FileState = Pick<EditorStore, 'document' | 'path' | 'outer'>;

/**
 * Reassembling a file costs one owner chain, and everything that saves, exports or posts a
 * document asks for it — so the result is remembered against the room it was built from. A room
 * only ever gets a new identity when it is edited, which is exactly when the file changes too.
 */
const fileCache = new WeakMap<DraftDocument, { outer: DraftDocument; key: string; file: DraftDocument }>();

/**
 * The whole file, with the current room folded back into it.
 *
 * At the root this is `document` itself, so a canvas nobody has looked inside pays nothing.
 * Used only where a *file* is the unit — autosave, the desktop shell, `.draftcanvas` export,
 * conflict resolution and the document-wide limits — never for drawing.
 */
export function fileOf(state: FileState): DraftDocument {
  const { document, path, outer } = state;
  if (path.length === 0 || !outer) return document;
  const key = pathKey(path);
  const cached = fileCache.get(document);
  if (cached && cached.outer === outer && cached.key === key) return cached.file;
  const file = embed(outer, path, document);
  fileCache.set(document, { outer, key, file });
  return file;
}

/** The whole file as it should be saved or exported, camera included. */
export function fileWithLiveViewport(state: FileState & Pick<EditorStore, 'liveViewport'>): DraftDocument {
  return fileOf({ ...state, document: documentWithLiveViewport(state) });
}

/**
 * The room to show after an edit took its last shape, and the file it is part of; `null` for any
 * other edit. A room exists only while it holds a shape (`depth/tree.ts`), so the room has just left
 * the file with its sketches, flows and level. The edited view still carried them: the canvas kept
 * drawing the sketches and the Flows panel listing the flows, every edit to them was an undo step
 * that changed nothing, and they vanished on the next move or reload. Shown instead is the room as
 * the file now has it, with that file as `outer`, so `fileOf` hands back the very file recorded.
 */
function emptiedRoom(state: FileState, next: DraftDocument): { view: DraftDocument; file: DraftDocument } | null {
  if (state.path.length === 0 || next.nodes.length > 0) return null;
  const file = fileOf({ ...state, document: next });
  const view = viewOf(file, state.path);
  return view ? { view, file } : null;
}

/**
 * `settled.file` with every drawing `settleSame` wrote on given room for its words, and every
 * sequence in those rooms given room for its participants'. A name carried to a drawing in another
 * view may be longer than the one it had; the shape somebody renamed grew to show it
 * (`growArchitectureToFit`), and the ones that followed must too, or they are left cutting the
 * name short where nobody is looking. A participant that stands for one of them was renamed with
 * it (`syncLinks`, as the settle writes each room), so the sequence it sits in is refitted exactly
 * as it would be had the rename been made in that room (`fitSequences`). `before` is the file the
 * edit started from, which is what says which sequences changed. Each room is read from the file
 * as it now stands, so the order the rooms are visited in does not matter.
 */
function fittedDrawings(before: DraftDocument, settled: SettledSame): DraftDocument {
  let file = settled.file;
  const rooms = new Map<string, DepthPath>();
  for (const { id, path } of settled.changed) {
    rooms.set(pathKey(path), path);
    const room = viewOf(file, path);
    if (!room) continue;
    const grown = growArchitectureToFit(room, id);
    if (grown !== room) file = embed(file, path, grown);
  }
  for (const path of rooms.values()) {
    const was = viewOf(before, path);
    const room = viewOf(file, path);
    if (!was || !room) continue;
    const fitted = fitSequences(was, room, () => sizingContext());
    if (fitted !== room) file = embed(file, path, fitted);
  }
  // A drawing locked where it is stays where, and as big as, it was: the edit reached it in a view
  // `apply`'s own `keepHeld` never looks at (a new kind's box, a name grown to fit).
  return keepHeldEverywhere(before, file);
}

/**
 * Whether a change to the whole file could give `settleSame` anything to do: `touchesSame`, asked
 * of every room whose shapes changed. Rooms that are the same list by identity are passed over
 * without being read, so a recipe that changed one room costs that room, and one that changed
 * nothing about a shared part builds nothing. `before` and `after` are a room's shapes either side.
 */
function touchesSameAnywhere(before: readonly DraftNode[], after: readonly DraftNode[]): boolean {
  if (before === after) return false;
  // Shapes new to this room, or changed in it, their own rooms included when they are new.
  if (touchesSame(before, after)) return true;
  let was: Map<string, DraftNode> | null = null;
  for (let index = 0; index < after.length; index += 1) {
    const now = after[index]!;
    if (!now.inside) continue;
    // Nearly always the same shape in the same place; a list that was reordered is looked up once.
    let old: DraftNode | undefined = before[index];
    if (old?.id !== now.id) {
      was ??= new Map(before.map((node) => [node.id, node]));
      old = was.get(now.id);
    }
    // A shape that is new here was read whole by `touchesSame` above.
    if (!old || old === now || old.inside?.nodes === now.inside.nodes) continue;
    if (touchesSameAnywhere(old.inside?.nodes ?? [], now.inside.nodes)) return true;
  }
  return false;
}

/**
 * The room to show and the file to record after an edit to a part drawn in more than one view:
 * what the edit changed about the thing, written on its other drawings wherever they are
 * (`appearances/groups.ts`). `null` when the others already say the same. Only ever asked once
 * `touchesSame` has said the edit could reach another drawing: an edit to anything else builds no
 * file and no index here.
 */
function settledEdit(state: FileState, next: DraftDocument): { view: DraftDocument; file: DraftDocument } | null {
  const before = fileOf(state);
  const settled = settleSame(before, fileOf({ ...state, document: next }));
  if (settled.changed.length === 0) return null;
  const file = fittedDrawings(before, settled);
  const view = viewOf(file, state.path);
  return view ? { view, file } : null;
}

/**
 * `after` with every drawing of the thing `same` that the edit rewrote given room for its words:
 * `fittedDrawings` for an edit that wrote on a group itself ("Use this name everywhere") rather
 * than leaving it to `settleSame`.
 */
function fittedGroup(before: DraftDocument, after: DraftDocument, same: string | undefined): DraftDocument {
  if (after === before || !same) return after;
  const was = appearanceIndex(before).byId;
  const changed = appearancesOf(after, same)
    .filter((member) => was.get(member.node.id)?.node !== member.node)
    .map((member) => ({ id: member.node.id, path: member.path }));
  return fittedDrawings(before, { file: after, changed });
}

/**
 * What was last cut: the clipboard it made and the diagram it was cut from. A copy clears it, and
 * so does a clipboard that arrives as text from somewhere else, so only a fragment this editor cut
 * itself is ever a move.
 */
let cutFrom: { fragment: Clipboard; documentId: string } | null = null;
/** The last paste that put a cut part back down: the clipboard it came from and the shapes it made. */
let movedByPaste: { fragment: Clipboard; ids: readonly string[] } | null = null;

/**
 * The things (`DraftNode.same`) a paste carries over as they are, because it is a move: what was
 * cut and is put down again in the same diagram is the same drawing somewhere else, where a copy
 * is a new thing (`pasteFragment`'s `keepSame`).
 *
 * A move is known, never inferred from what the file happens to lack: the clipboard is the very
 * one a cut made (`cutFrom`), in the diagram it was cut from. A copy, a fragment pasted into
 * another diagram, and one that came in as text from another tab or app are all copies, however
 * absent the shapes they were taken from. Of a cut, only the first paste moves: once that paste is
 * in the file a second one is a copy, and if the cut itself was undone (its shapes are back) there
 * is nothing left to move. An undone paste can be made again. `undefined` for a clipboard with no
 * shared part in it, which is nearly every one and is answered without reading the file.
 */
function movedThings(state: FileState, fragment: Clipboard): ReadonlySet<string> | undefined {
  if (cutFrom?.fragment !== fragment) return undefined;
  const drawings: DraftNode[] = [];
  const collect = (nodes: readonly DraftNode[]) => {
    for (const node of nodes) {
      if (node.same) drawings.push(node);
      if (node.inside) collect(node.inside.nodes);
    }
  };
  collect(fragment.nodes);
  if (drawings.length === 0) return undefined;
  const file = fileOf(state);
  if (file.metadata.id !== cutFrom.documentId) return undefined;
  const present = new Set<string>();
  for (const room of roomsOf(file)) for (const node of room.graph.nodes) present.add(node.id);
  if (movedByPaste?.fragment === fragment && movedByPaste.ids.some((id) => present.has(id))) return undefined;
  const moved = new Set<string>();
  const copied = new Set<string>();
  for (const node of drawings) (present.has(node.id) ? copied : moved).add(node.same!);
  for (const same of copied) moved.delete(same);
  return moved.size > 0 ? moved : undefined;
}

/**
 * The sets of stand-ins (`DraftNode.standsWith`) a paste carries over as they are, by the rule
 * `movedThings` follows: a cut put down again in the diagram it came from is a move, so two members
 * cut together stay with the third they left behind. A member whose original is still in the file
 * (the cut was undone) is a copy, and so is every paste after the first.
 */
function movedSets(state: FileState, fragment: Clipboard): ReadonlySet<string> | undefined {
  return movedGroups(state, fragment, 'standsWith');
}

/**
 * The groups of linked Junctions (`DraftNode.link`) a paste carries over as they are, by the same
 * rule: two Junctions of a group cut and put down again are still the group's, so its other members
 * still lead to them.
 */
function movedLinks(state: FileState, fragment: Clipboard): ReadonlySet<string> | undefined {
  return movedGroups(state, fragment, 'link');
}

function movedGroups(state: FileState, fragment: Clipboard, field: 'standsWith' | 'link'): ReadonlySet<string> | undefined {
  if (cutFrom?.fragment !== fragment) return undefined;
  const members: DraftNode[] = [];
  const collect = (nodes: readonly DraftNode[]) => {
    for (const node of nodes) {
      if (node[field]) members.push(node);
      if (node.inside) collect(node.inside.nodes);
    }
  };
  collect(fragment.nodes);
  if (members.length === 0) return undefined;
  const file = fileOf(state);
  if (file.metadata.id !== cutFrom.documentId) return undefined;
  const present = new Set<string>();
  for (const room of roomsOf(file)) for (const node of room.graph.nodes) present.add(node.id);
  if (movedByPaste?.fragment === fragment && movedByPaste.ids.some((id) => present.has(id))) return undefined;
  const moved = new Set<string>();
  for (const node of members) if (!present.has(node.id)) moved.add(node[field]!);
  for (const node of members) if (present.has(node.id)) moved.delete(node[field]!);
  return moved.size > 0 ? moved : undefined;
}

/** Whether `node`, or anything in its rooms, holds the inside of a part that may be drawn elsewhere. */
function holdsHome(node: DraftNode): boolean {
  if (!node.inside || node.inside.nodes.length === 0) return false;
  return node.same !== undefined || node.inside.nodes.some(holdsHome);
}

/**
 * The room to show and the file to record after a delete that took the drawing holding a thing's
 * inside, when another drawing of the thing took the inside over (`handOverInsides`); `null` for
 * every other delete, which is nearly all of them and costs one pass over what was removed.
 */
function handedOver(state: FileState, before: DraftDocument, next: DraftDocument, fileAfter: DraftDocument | undefined): { view: DraftDocument; file: DraftDocument; handed: HandedOver[] } | null {
  if (before.nodes === next.nodes || before.nodes.length <= next.nodes.length) return null;
  const kept = nodeIndex(next.nodes);
  if (!before.nodes.some((node) => !kept.has(node.id) && holdsHome(node))) return null;
  const result = handOverInsides(fileOf(state), fileAfter ?? fileOf({ ...state, document: next }));
  if (result.handed.length === 0) return null;
  const view = viewOf(result.file, state.path);
  return view ? { view, file: result.file, handed: result.handed } : null;
}

/** Says, in one quiet line, where an inside went when the drawing that held it was deleted. */
function sayHandedOver(handed: readonly HandedOver[]): void {
  const [first] = handed;
  if (!first) return;
  useUiStore
    .getState()
    .notify(
      handed.length === 1
        ? `What was inside ${first.name} is now with its drawing ${whereOf(first.to.owners)}.`
        : `What was inside ${first.name} and ${count(handed.length - 1, 'other')} is now with their other drawings.`,
    );
}

/**
 * Puts down what is in hand (`uiStore.junctionPlacing`) when the shape it was taken from is no
 * longer in the file: an undo took it back, or somebody else deleted it. The bar that shows what
 * is in hand does the same when it is on screen; it is not while presenting or reading, and the
 * next click must never try to place a drawing of nothing. Costs one read of the UI store unless
 * something is in hand.
 */
function putDownIfGone(file: DraftDocument): void {
  const placing = useUiStore.getState().junctionPlacing;
  if (!placing) return;
  for (const room of roomsOf(file)) if (room.graph.nodes.some((node) => node.id === placing.sourceId)) return;
  useUiStore.getState().setJunctionPlacing(null);
}

/** An outage walk starts with nothing in hand: its clicks take things down, and went to the tool instead. */
function emptyHandsForWalk(state: EditorStore): void {
  if (state.mode !== 'present' && !state.outage.active) useUiStore.getState().emptyHands();
}

/** Says what went with a room's last shape (`emptiedRoom`); strokes chosen there are let go of. */
function sayRoomEmptied(edited: DraftDocument): void {
  const ui = useUiStore.getState();
  if (ui.inkSelection.length > 0) ui.setInkSelection([]);
  const gone = [inkOf(edited).length > 0 ? 'sketches' : '', edited.flows.length > 0 ? 'flows' : ''].filter(Boolean);
  if (gone.length > 0) ui.notify(`A room goes with its last shape, so its ${gone.join(' and ')} went too. Undo brings them back.`);
}

/**
 * What the room on screen is showing, if anything is known about that — its own level, or the one
 * that follows from the room outside it. `undefined` for every canvas nobody has said anything
 * about, which is the state in which nothing behaves differently at all.
 */
export function viewLevel(state: FileState): ViewLevel | undefined {
  return effectiveLevel(fileOf(state), state.path);
}

/**
 * Everything that was about the room you were in, cleared because you are no longer in it.
 *
 * Shared by `setDocument` and by depth navigation for the same reason: a popover, an armed tool,
 * a flow lens or a half-offered suggestion all point at contents that are no longer on screen,
 * and node ids survive both a reload of the same file and a step into another room. Deliberately
 * leaves `mode` alone — presenting is a way of looking at any room, not a property of one.
 */
function resetViewSession(): Pick<EditorStore, 'selection' | 'flowPlayback' | 'editReturn' | 'focus' | 'outage' | 'selectedFlowId'> {
  const ui = useUiStore.getState();
  if (ui.flowTrace) { ui.setFlowTrace(null); ui.notify('Tracing cancelled because the diagram or level changed.'); }
  ui.resetContinuation();
  ui.arm(null);
  useUiStore.setState({
    openAttachmentDetail: null,
    sequenceFocus: null,
    sequenceEdit: null,
    sequenceAttachmentTarget: null,
    sequenceDropTarget: null,
    sequenceLinkTarget: null,
    quickConnect: null,
    destinationMenu: null,
    contextMenu: null,
    presentationReveal: null,
    presentation: PRESENTATION_AT_REST,
    flowRenameRequestId: null,
    jumpFlashId: null,
    lockRefused: null,
    // An outline of a part of the room being left.
    framePreview: null,
    editRequestId: null,
    recoveryRequestEdgeId: null,
    recoveryRequestActionId: null,
    recoveryConnect: null,
    hoveredRecoveryParentId: null,
    // A shape hovered as the room changed is no longer under the pointer to say it has left.
    depthShapeHoverId: null,
    depthPlateFocusId: null,
    // Anchored to an element of the canvas being left.
    openPointPopover: null,
    junctionPeek: null,
    junctionPeerLink: null,
    // Chosen strokes belong to the room being left.
    inkSelection: [],
  });
  return {
    selection: EMPTY_SELECTION,
    flowPlayback: { active: false, flowId: null, step: 0 },
    // Whatever was selected belonged to the canvas being left, not the one arriving.
    editReturn: null,
    focus: { active: false, nodeIds: [], edgeIds: [] },
    // An analysis of the room being left says nothing about the one arriving.
    outage: OUTAGE_OFF,
    selectedFlowId: null,
  };
}

/**
 * What leaving Present goes back to, in step with the telling just written (`editReturn.room`):
 * the room of the outermost frame it has waiting, or none with nothing waiting.
 *
 * Only a telling under way says anything. Playback that is off is on its way out (Escape stops it
 * before it leaves Present) or was put down by a room change, with the walkthrough kept for the
 * way back (`commands/telling.ts`): the room to go back to is still the one it began in.
 */
function returnFor(editReturn: EditorStore['editReturn'], playback: FlowPlaybackState): EditorStore['editReturn'] {
  if (!editReturn || !playback.active) return editReturn;
  const began = playback.outer?.[0];
  if (!began) {
    if (!editReturn.room) return editReturn;
    const { room: _inside, ...rest } = editReturn;
    return rest;
  }
  if (editReturn.room && editReturn.room.flowId === began.flowId && samePath(editReturn.room.path, began.path)) return editReturn;
  return { ...editReturn, room: { path: began.path, flowId: began.flowId } };
}

/**
 * The flow currently acting as the canvas lens (members lit, everything else dimmed), or
 * `undefined` when there is none. The single source of truth for "is a lens on" — the canvas
 * container, every node and edge, and fit-to-view all ask this rather than each re-deriving it,
 * so they can never disagree. There is no lens during playback or Focus (those own dimming), and
 * — deliberately — none for a flow with nothing in it: a brand-new empty flow is the *selected*
 * flow (the panel highlights it, the connector chip offers "Add to it") but must not grey out the
 * entire diagram before it has a single step. Step badges follow `selectedFlowId` directly; they
 * are moot for an empty flow anyway.
 */
export function lensFlow(
  state: Pick<EditorStore, 'document' | 'selectedFlowId' | 'flowPlayback' | 'focus' | 'outage'>,
): DraftFlow | undefined {
  // An outage walk owns the dimming while it shows, the way Focus and playback do.
  if (!state.selectedFlowId || state.flowPlayback.active || state.focus.active || state.outage.active) return undefined;
  const flow = findFlow(state.document, state.selectedFlowId);
  return flow && flowHasMembers(state.document, flow) ? flow : undefined;
}

/**
 * React Flow `fitView({ nodes })` input scoped to the flow in view, or `undefined` to fit
 * everything.
 *
 * The lens flow while editing — and, while presenting, the flow being presented. Deliberately
 * *not* `lensFlow` alone: that one is the single source of truth for "is the dimming lens on", and
 * it is off during playback because playback owns its own dimming. Fitting has no such conflict,
 * so asking it "is the lens on?" quietly made "Fit" during a presentation frame the whole diagram
 * instead of the story being told — which is the one moment scoping it matters most.
 */
/**
 * Whether a fit has anything to frame. React Flow 12 never drops a `fitView` with nothing to
 * measure: it queues it and fits, animated, on the first node update after — so a fit asked of an
 * empty room sprang the camera onto the first shape placed there, out from under the pointer that
 * had just placed it (and the next click landed somewhere else). Every fit checks this first.
 */
export function hasSomethingToFit(state: EditorStore): boolean {
  return state.document.nodes.length > 0;
}

export function flowFitViewNodes(state: EditorStore): { id: string }[] | undefined {
  const flow =
    lensFlow(state) ??
    (state.flowPlayback.active && state.flowPlayback.flowId
      ? playbackFlowOf(state.document, state.flowPlayback.flowId, state.flowPlayback.sequenceNodeId, state.flowPlayback.walk)
      : undefined);
  if (!flow) return undefined;
  // As they are drawn: a member inside a collapsed boundary is its card.
  const ids = [...new Set(flowMemberNodeIds(state.document, flow).map((id) => drawnFor(state.document.nodes, id)))];
  return ids.length > 0 ? ids.map((id) => ({ id })) : undefined;
}

/**
 * Whether a bulk add still fits the document limits. `LIMITS` is otherwise enforced only on a whole
 * document (import, load) and on paste — past it, the next load would keep the first nodes and
 * silently drop the newest, so an add that doesn't fit is refused up front and said out loud.
 */
function labelForLevel(level: ViewLevel | undefined): string {
  return level === undefined ? 'Clear view level' : `View level: ${level}`;
}

function withLevel(doc: DraftDocument, level: ViewLevel | undefined): DraftDocument {
  if (doc.level === level) return doc;
  const next = { ...doc };
  if (level === undefined) delete next.level;
  else next.level = level;
  return next;
}

export const CUT_SHORT = 'That was longer than this field holds, so the end was cut off.';

/**
 * Tells the person when what they typed was longer than the field holds. The operation itself cuts
 * it (`cleanTextFields`), the same way a load would — this only makes that visible, where before the
 * text came back shorter on the next open with nothing having said so.
 */
function noticeTruncation(patch: object): void {
  if (cleanTextFields(patch).truncated) useUiStore.getState().notify(CUT_SHORT, 'info');
}

/** The same, for words kept in a field `cleanTextFields` doesn't know: a flow's name, a title. */
function noticeCut(value: string, max: number): void {
  if (value.trim().length > max) useUiStore.getState().notify(CUT_SHORT, 'info');
}

/** An undo or redo that lands on one connector selects it without opening its panel — see `quietEdgeId`. */
function quietIfOneConnector(selection: Selection): void {
  useUiStore.getState().setQuietEdge(selection.nodes.length === 0 && selection.edges.length === 1 ? selection.edges[0]! : null);
}

/** The selected shapes that aren't inside another selected shape, in document order. */
export function outermostSelected(nodes: readonly DraftNode[], selectedIds: readonly string[]): DraftNode[] {
  const selected = new Set(selectedIds);
  const byId = nodeIndex(nodes);
  const hasSelectedAncestor = (node: DraftNode) => {
    const seen = new Set<string>();
    for (let p = node.parentId ? byId.get(node.parentId) : undefined; p && !seen.has(p.id); p = p.parentId ? byId.get(p.parentId) : undefined) {
      if (selected.has(p.id)) return true;
      seen.add(p.id);
    }
    return false;
  };
  return nodes.filter((node) => selected.has(node.id) && !hasSelectedAncestor(node));
}

/**
 * The name a blank diagram takes from what is first put on it — a starter's name, an imported
 * flowchart's title — so it isn't left "Untitled diagram" in the Library. Only for an empty file at
 * the top level that still has the default name (this one, or the one diagrams made before it were
 * given): a name someone chose, or any drawing, is kept.
 */
function namingBlank(state: EditorStore, title: string | undefined): string | undefined {
  if (!title || state.path.length > 0 || (state.document.metadata.title !== DEFAULT_TITLE && state.document.metadata.title !== 'Untitled canvas')) return undefined;
  return isCanvasEmpty(state.document) ? title : undefined;
}

function notifyNothingAdded(tooDeep: boolean): void {
  useUiStore
    .getState()
    .notify(
      tooDeep
        ? 'Nothing added — that would nest shapes deeper than a canvas goes.'
        : 'Nothing added — that would make this diagram too large.',
      'error',
    );
}

/** How much more the file can hold. Counted across every room, not just the one being edited: the
 *  limits bound what a file can hold, and a load that kept the first 5000 nodes would silently lose
 *  whichever rooms came last. */
export function spareRoom(): { nodes: number; edges: number; flows: number } {
  const used = totals(fileOf(useEditorStore.getState()));
  return { nodes: LIMITS.maxNodes - used.nodes, edges: LIMITS.maxEdges - used.edges, flows: LIMITS.maxFlows - used.flows };
}

/**
 * Whether the file can take this much more, without saying so: what a ghost asks before it is shown,
 * so it is never offered where accepting it would only be refused.
 */
export function hasRoomFor(nodeCount: number, edgeCount: number, flowCount = 0): boolean {
  const spare = spareRoom();
  return nodeCount <= spare.nodes && edgeCount <= spare.edges && flowCount <= spare.flows;
}

/** `hasRoomFor`, telling the person when the answer is no — what every command that adds to the file asks. */
export function roomFor(nodeCount: number, edgeCount: number, flowCount = 0): boolean {
  if (hasRoomFor(nodeCount, edgeCount, flowCount)) return true;
  useUiStore.getState().notify('Nothing added — that would make this diagram too large.', 'error');
  return false;
}

/**
 * The history entry for one change to the file: every place that records a step builds it here.
 *
 * While edits are shared it also carries what the step touched (`keys`), which selective undo
 * depends on. That was four hand-written entries each having to remember it; an entry made here
 * cannot leave it out.
 */
function recorded(
  label: string,
  before: DraftDocument,
  after: DraftDocument,
  path: readonly string[],
  selectionBefore: Selection,
  selectionAfter: Selection,
  extra?: Pick<HistoryEntry, 'coalesceKey' | 'flowSessionBefore' | 'flowSessionAfter'>,
): HistoryEntry {
  return {
    label,
    before,
    after,
    path,
    selectionBefore,
    selectionAfter,
    at: Date.now(),
    ...extra,
    ...(isSharedEditing() ? { keys: changeKeys(before, after) } : {}),
  };
}

/**
 * Whether the diagram takes no edits just now: opened read-only from a share link, or showing a
 * flow being traced. What `apply` and the actions that write the file themselves all ask, and what
 * chrome offering an edit asks too (`editingLockedIn`).
 */
function editingLocked(): boolean {
  // The history lens shows a past revision over the live diagram: an edit made "on" it would land on
  // the hidden live diagram instead, so none is taken while it is open (one guard, not one per tool).
  return editingLockedIn(useUiStore.getState()) || authoringHeld();
}

/**
 * How many settlements are running: the moments, while a change to the viewer waits, in which what
 * was already under way is allowed to finish. See `settling`.
 */
let settlement = 0;

/**
 * Runs what finishes work already under way while a change to the viewer waits
 * (`uiStore.experiencePending`): committing the text in a field being left, or the handlers of the
 * release that ends the gesture in hand. Nothing else may write while the change waits, so this is
 * called only by `commands/experience.ts`, around exactly those two things.
 */
export function settling<T>(run: () => T): T {
  settlement += 1;
  try {
    return run();
  } finally {
    settlement -= 1;
  }
}

/** Opens a settlement that outlasts one call (a release is several events); the returned function closes it, once. */
export function beginSettlement(): () => void {
  settlement += 1;
  let open = true;
  return () => {
    if (!open) return;
    open = false;
    settlement -= 1;
  };
}

/**
 * Whether a change to the viewer is waiting and this write is not part of what it waits for. A
 * gesture that began before the wait keeps its bracket and finishes inside it; a write from
 * anywhere else (a key, a command, a worker's answer, a callback resuming after an `await`) is new
 * work, and is refused exactly as it will be once the viewer is on screen.
 */
function authoringHeld(): boolean {
  return useUiStore.getState().experiencePending !== null && settlement === 0 && interaction === null;
}

/**
 * Whether the diagram is being read, not edited, through this window: read-only access, or the
 * viewer. Narrower than `editingLocked()` on purpose. It is what a write to the whole file by the
 * person here asks (`applyToFile`), which, unlike `apply`, is also how History and Sources finish
 * their work while the history lens is open or a flow is being traced.
 */
function readingLocked(): boolean {
  const ui = useUiStore.getState();
  return viewingIn(ui) || authoringHeld();
}

/** The selection without anything `document` no longer holds — checked by id, not by count: a remote
 *  change that adds one shape and removes another leaves the counts equal. */
function selectionThatExists(document: DraftDocument, selection: Selection): Selection {
  if (selection.nodes.length === 0 && selection.edges.length === 0) return selection;
  const nodes = selection.nodes.filter((id) => nodeIndex(document.nodes).has(id));
  const edges = selection.edges.filter((id) => edgeIndex(document.edges).has(id));
  return pickedAsDrawn(document, nodes.length === selection.nodes.length && edges.length === selection.edges.length ? selection : { nodes, edges });
}

/**
 * Closes what is open on an element somebody else just removed: a menu, a quick-connect from it (and
 * the suggestion it was previewing), an open-point popover beside it, a pending request to start editing it. Editing here closes these by
 * the same gesture that removes the element; an edit from elsewhere has no gesture to do it.
 */
function closeWhatPointsAtRemoved(document: DraftDocument): void {
  const ui = useUiStore.getState();
  const nodes = nodeIndex(document.nodes);
  const edges = edgeIndex(document.edges);
  const gone = (target: { kind: string; id?: string } | undefined) =>
    target !== undefined && ((target.kind === 'node' && !nodes.has(target.id!)) || (target.kind === 'edge' && !edges.has(target.id!)));
  const patch: Partial<ReturnType<typeof useUiStore.getState>> = {};
  if (ui.contextMenu && gone(ui.contextMenu.target)) patch.contextMenu = null;
  if (ui.quickConnect?.source !== undefined && !nodes.has(ui.quickConnect.source)) patch.quickConnect = null;
  // The picker's live preview goes with it. Left behind, a `'drop'` offer for a vanished source
  // keeps the quiet suggestions switched off (`useContinuation` leaves a drop offer alone), and
  // undoing the removal brings back a ghost with no menu to own it.
  if (ui.continuation && !nodes.has(ui.continuation.anchorId)) patch.continuation = null;
  if (ui.openPointPopover && gone(ui.openPointPopover.anchor)) patch.openPointPopover = null;
  if (ui.editRequestId !== null && !nodes.has(ui.editRequestId) && !edges.has(ui.editRequestId)) patch.editRequestId = null;
  if (ui.recoveryRequestEdgeId !== null && !edges.has(ui.recoveryRequestEdgeId)) patch.recoveryRequestEdgeId = null;
  if (ui.recoveryRequestActionId !== null && !edges.has(ui.recoveryRequestActionId)) patch.recoveryRequestActionId = null;
  if (ui.recoveryConnect && (!edges.has(ui.recoveryConnect.parentEdgeId) || !nodes.has(ui.recoveryConnect.sourceNodeId))) patch.recoveryConnect = null;
  if (ui.hoveredRecoveryParentId !== null && !edges.has(ui.hoveredRecoveryParentId)) patch.hoveredRecoveryParentId = null;
  if (Object.keys(patch).length > 0) useUiStore.setState(patch);
}

/**
 * Undo or redo while edits are shared: only what the entry touched, and only where nobody has
 * changed it since — see `collab/selective.ts`. Stands the person where the change was, as a
 * snapshot undo does.
 */
function selectiveStep(set: SetEditorState, get: GetEditorState, direction: 'undo' | 'redo'): void {
  const state = get();
  const step = direction === 'undo' ? undoStack(state.history) : redoStack(state.history);
  const entry = step.entry;
  if (!entry) return;
  const current = fileOf(state);
  const keys = entry.keys ?? changeKeys(entry.before, entry.after);
  const reverted = direction === 'undo' ? revertKeys(current, entry.after, entry.before, keys) : revertKeys(current, entry.before, entry.after, keys);
  const notify = useUiStore.getState().notify;
  // A move made before somebody locked the shape is not taken back through the lock: a shape locked
  // now, and still locked after the step, stays where it is (`keepHeld`), in whichever room. The
  // rest of the step is taken as usual. Only here: a plain undo walks back through the lock itself.
  const unlocked = reverted.blocked || reverted.file === current ? reverted.file : keepHeldEverywhere(current, reverted.file);
  const lockKept = unlocked !== reverted.file;
  const result = lockKept ? { ...reverted, file: changeKeys(current, unlocked).length === 0 ? current : unlocked } : reverted;
  if (lockKept && result.file === current) {
    const { past, future } = state.history;
    set({ history: direction === 'undo' ? { past: past.slice(0, -1), future } : { past, future: future.slice(1) } });
    notify(`Couldn’t ${direction} "${entry.label}" — the shape’s position has been locked since.`);
    return;
  }
  // What the step puts back meets an id somebody else has used since: it can't come back as it was.
  if (result.blocked || (result.file !== current && !idsUnique(result.file))) {
    // Dropped rather than kept: left on the stack it would block every step behind it.
    const { past, future } = state.history;
    set({ history: direction === 'undo' ? { past: past.slice(0, -1), future } : { past, future: future.slice(1) } });
    notify(`Couldn’t ${direction} "${entry.label}" — someone else has built on it since.`);
    return;
  }
  if (result.file === current) {
    // Dropped, not moved to the other stack: a step that took nothing back has nothing to put back,
    // and left there its redo read "still as it was before my edit" off a name somebody else had
    // since typed back, and wrote the owner's over it.
    const { past, future } = state.history;
    set({ history: direction === 'undo' ? { past: past.slice(0, -1), future } : { past, future: future.slice(1) } });
    notify(`Nothing left to ${direction} in "${entry.label}" — someone else changed it since.`);
    return;
  }
  // Alone, the step and what others added since each fit the file's limits; together they may not.
  // Committed anyway, the file went to everyone past them: their copies refused it and resynced to a
  // cut-down one, and it reopened with a repair. The same check `undoChangesOf` makes. Left on the
  // stack, since it can be taken once there is room again.
  if (!withinLimits(result.file)) {
    notify(`Couldn’t ${direction} "${entry.label}" — that would make this diagram too large.`, 'error');
    return;
  }
  // The entry goes to the other stack as what this step did, no more: from the file it left to the
  // file it started from. Stepping back the other way then touches only what was taken back here,
  // never the parts of the edit this step had to leave to somebody else.
  const stepped: HistoryEntry =
    direction === 'undo'
      ? { ...entry, before: result.file, after: current, keys: changeKeys(result.file, current) }
      : { ...entry, before: current, after: result.file, keys: changeKeys(current, result.file) };
  const { past, future } = step.history;
  restoreSnapshot(set, get, {
    history: direction === 'undo' ? { past, future: [stepped, ...future.slice(1)] } : { past: [...past.slice(0, -1), stepped], future },
    file: result.file,
    path: entry.path,
    selection: direction === 'undo' ? entry.selectionBefore : entry.selectionAfter,
    flowSession: direction === 'undo' ? entry.flowSessionBefore : entry.flowSessionAfter,
  });
  if (lockKept) notify(`Part of "${entry.label}" was left as it is: a shape’s position has been locked since.`);
  else if (result.partial) notify(`Part of "${entry.label}" was changed by someone else since, and was left as they made it.`);
  quietIfOneConnector(get().selection);
}

type SetEditorState = (
  partial: Partial<EditorStore> | ((state: EditorStore) => Partial<EditorStore>),
) => void;
type GetEditorState = () => EditorStore;

/**
 * Puts a whole-file snapshot back and stands you where the change was made.
 *
 * Undo is linear across rooms, so the entry being restored may belong to one you are not in.
 * Following it there is the honest behaviour: an edit undone out of sight would otherwise be a
 * change you were told about but could not see. The path is re-resolved against the restored
 * file, because the shape that owned the room may itself be part of what changed.
 */
function restoreSnapshot(
  set: SetEditorState,
  get: GetEditorState,
  restored: {
    history: HistoryState;
    file: DraftDocument;
    path: DepthPath;
    selection: Selection;
    flowSession?: FlowSessionSnapshot;
  },
): void {
  const state = get();
  // An undo is a change to what is stored, so it is stamped like one. The snapshot's own stamp is the
  // older one it was taken at: a reload right after Ctrl+Z then judged the stashed (undone) copy older
  // than the autosaved edit (`openDocument`) and brought the undone edit back, and the Library's
  // "edited" time ran backwards.
  // Undo moves content, not the camera: every room keeps the camera it has now — the one on screen
  // for this room (`liveViewport`), the last one folded in for the others. The snapshot's cameras are
  // those of its moment, and restoring them left the stored camera somewhere the person no longer
  // was (pan, step into a shape, back out, undo: the next save kept the old one). It also covers
  // leaving a room by undo, which has to carry the panned view with it as `navigateTo` does.
  const touched = touch(withCamerasOf(restored.file, fileWithLiveViewport(state)));
  const path = resolvePath(touched, restored.path);
  const target = (path.length > 0 ? viewOf(touched, path) : touched) ?? touched;
  const inside = target !== touched;
  const moved = pathKey(inside ? path : ROOT_PATH) !== pathKey(state.path);
  const file = touched;
  const view = inside ? target : file;
  const cleared = moved ? resetViewSession() : undefined;
  set((s) => ({
    history: restored.history,
    document: view,
    path: inside ? path : ROOT_PATH,
    outer: inside ? file : null,
    revision: s.revision + 1,
    // The camera belongs to the room it was panned in. Every other move between rooms folds it
    // into the room being left and starts the next one clean; undo has to do the same, or the
    // room you land in is saved with a view from the one you were standing in.
    ...(moved ? { liveViewport: null } : {}),
    ...(cleared ?? reconcileSessionState(view, s)),
    // After the reset: the entry's selection belongs to the room the entry was recorded in, which
    // is the room we just moved to — as far as it is still there. Someone else may have removed part
    // of it since (a selective step), and a file change that took away the room you stood in (an
    // agent's) is recorded at the root with that room's selection: put back raw, it selected ids the
    // root has not got, and ⌘D on them said the diagram was too large.
    selection: selectionThatExists(view, restored.selection),
    ...(restored.flowSession ?? {}),
  }));
  settleSubSelections(get().selection);
  closeStaleAttachmentDetail(get().document);
  pruneInkSelection(get().document);
  putDownIfGone(touched);
}

/**
 * Moves to another room. Navigation, not an edit: no history entry, no `revision` bump (so
 * autosave stays quiet and no other tab is told the file changed), and no room is created for a
 * shape you merely looked inside — `embed` only keeps a room that holds something.
 *
 * The one thing it writes is the camera of the room being left, folded from `liveViewport` into
 * the file so coming back finds the view where you left it.
 */
function navigateTo(set: SetEditorState, get: GetEditorState, path: DepthPath): void {
  const state = get();
  const file = fileOf({ ...state, document: documentWithLiveViewport(state) });
  const resolved = resolvePath(file, path);
  const view = resolved.length > 0 ? viewOf(file, resolved) : file;
  if (!view) return;
  const inside = resolved.length > 0;
  // Outside the updater, as `setDocument` does: it writes the UI store, and development mode may
  // run an updater twice.
  const cleared = resetViewSession();
  set((s) => ({
    ...cleared,
    // Presenting is a way of looking at any room, and what to come back to when it ends goes along:
    // `setMode` keeps only the part of it the room it ends in holds. Dropped here, a presenter who
    // followed a Junction or looked inside a shape and came back lost the selection from before.
    ...(s.mode === 'present' ? { editReturn: s.editReturn } : {}),
    document: view,
    path: inside ? resolved : ROOT_PATH,
    outer: inside ? file : null,
    liveViewport: null,
    navigation: s.navigation + 1,
  }));
}

export const useEditorStore = create<EditorStore>((set, get) => ({
  document: createDocument(),
  path: ROOT_PATH,
  outer: null,
  navigation: 0,
  history: EMPTY_HISTORY,
  selection: EMPTY_SELECTION,
  clipboard: null,
  pasteRepeat: 0,
  save: { status: 'idle' },
  mode: 'edit',
  flowPlayback: { active: false, flowId: null, step: 0 },
  editReturn: null,
  focus: { active: false, nodeIds: [], edgeIds: [] },
  outage: OUTAGE_OFF,
  selectedFlowId: null,
  revision: 0,
  liveViewport: null,

  setDocument(document, options) {
    const context = sizingContext();
    document = mapRooms(document, (graph) => {
      const nodes = graph.nodes.map((node) => recoverCappedSequence(node, context));
      return nodes.some((node, index) => node !== graph.nodes[index]) ? { ...graph, nodes } : graph;
    });
    documentLoads.all += 1;
    if (!options?.keepPath) documentLoads.openings += 1;
    interaction = null;
    // Popovers, menus and one-shot requests aimed at the previous contents: node ids survive a
    // reload of the same file (the desktop shell reopens it on every outside change), so an open
    // attachment card or quick-connect menu would otherwise reattach to whatever those ids are now.
    // The armed tool goes too — one armed on the canvas just closed would place a node on the
    // next one's first click.
    const cleared = resetViewSession();
    // So do the tools that outlast a move between rooms on purpose (Make room, the Pencil, a linked
    // Junction's counterpart in hand) and the Appearance panel: they are about the canvas being
    // closed. Left, the next diagram's first drag pushed its shapes apart or drew a stroke, and it
    // opened under the panel. A reload of the same canvas (`keepPath`) keeps them.
    if (!options?.keepPath) useUiStore.setState({ makeRoom: null, pencil: null, junctionPlacing: null, stylePanelOpen: false });
    // Where moving about the last diagram led is not somewhere in this one, and a landing asked for
    // there must never greet a room here. A reload of the same canvas keeps the way back.
    useUiStore.setState(options?.keepPath ? { arrival: null } : { places: EMPTY_PLACES, arrival: null });
    set((state) => {
      // A reload of the same file — the desktop shell posts one on every outside edit — should leave you
      // standing where you were, as long as the shape you were inside is still there.
      const path = options?.keepPath ? resolvePath(document, state.path) : ROOT_PATH;
      const view = path.length > 0 ? viewOf(document, path) : undefined;
      return {
        ...cleared,
        document: view ?? document,
        path: view ? path : ROOT_PATH,
        outer: view ? document : null,
        history: EMPTY_HISTORY,
        // A presentation-mode selection ring or playback state from the diagram just closed has no
        // meaning for the one being opened — without this, opening a new diagram right after
        // presenting another lands you straight into presentation mode for it too.
        mode: 'edit',
        revision: state.revision + 1,
        liveViewport: null,
      };
    });
  },

  apply(label, recipe, options) {
    // A diagram opened from a share link is read-only (`uiStore.readOnly`): every operation funnels
    // through here or `applyToFile`, so refusing at this one gate is what keeps a shared diagram
    // exactly as it arrived, whichever key or menu asked. Camera moves don't come this way.
    if (editingLocked()) return;
    const state = get();
    const before = state.document;
    // A sequence is sized by what it holds, whichever edit changed that — typing a message, a paste,
    // a renamed title — so it is done here, once, rather than remembered by every action.
    // And a participant that stands for a shape is that shape: renaming either renames both, here,
    // in the same step (`sequenceLinks.ts`).
    // And a position-locked shape stays where and as big as it was, whichever action this is
    // (`keepHeld`): the operations work around a lock themselves, and this is the same rule kept
    // once more for whatever did not go through them.
    // What is inside a collapsed Boundary goes wherever its card does, and the card is as big as its words.
    const next = touch(cardsSettled(before, keepHeld(before, fitSequences(before, linksInStep(before, recipe(before)), () => sizingContext()))));
    // Structural sharing means an operation that changed nothing returns the
    // same object, so no-op commands never create a dead undo step.
    if (next === before || shallowEqualDocument(next, before)) return;
    const emptied = emptiedRoom(state, next);
    // An edit to one drawing of a part is an edit to the part: its other drawings, in whichever
    // rooms they are, are written in the same step. Asked of the room's own shapes first, which is
    // all an edit to anything else ever costs.
    const settled = !emptied && touchesSame(before.nodes, next.nodes) ? settledEdit(state, next) : null;
    // A delete that took the drawing which held a part's inside hands the inside to a drawing of
    // the part that remains, wherever that is.
    const handed = options?.handsOver ? handedOver(state, before, next, emptied?.file) : null;
    // Whichever it was, the room shown is the one the file now holds, with that file as `outer`
    // when there is one, so `fileOf` hands back the very file recorded.
    const replaced = handed ?? emptied ?? settled;
    const shown = replaced?.view ?? next;
    const outerAfter = replaced && state.path.length > 0 ? { outer: replaced.file } : {};

    if (interaction) {
      set((s) => ({
        document: shown,
        ...outerAfter,
        selection: pickedAsDrawn(next, options?.selection ?? selectionIn(next, before, s.selection)),
        revision: s.revision + 1,
        ...focusThatSurvives(shown, s),
      }));
      settleSubSelections(get().selection, state.selection);
      if (emptied) sayRoomEmptied(next);
      if (handed) sayHandedOver(handed.handed);
      return;
    }

    const selectionAfter = pickedAsDrawn(next, options?.selection ?? selectionIn(next, before, state.selection));
    // History spans the whole file, not the room the edit happened in: undo has to be able to put
    // back a shape you deleted two rooms ago, and it carries the path so it can take you there.
    const fileBefore = fileOf(state);
    const fileAfter = replaced?.file ?? fileOf({ ...state, document: next });
    const entry = recorded(label, fileBefore, fileAfter, state.path, state.selection, selectionAfter, {
      coalesceKey: options?.coalesceKey,
      flowSessionBefore: options?.flowSessionBefore,
      flowSessionAfter: options?.flowSessionAfter,
    });
    set((s) => ({
      document: shown,
      ...outerAfter,
      selection: selectionAfter,
      revision: s.revision + 1,
      ...focusThatSurvives(shown, s),
      history: pushEntry(s.history, entry),
    }));
    settleSubSelections(selectionAfter, state.selection);
    closeStaleAttachmentDetail(shown);
    if (emptied) sayRoomEmptied(next);
    if (handed) sayHandedOver(handed.handed);
  },

  applyToFile(label, recipe, expectedRevision, options) {
    // A gesture in flight would otherwise absorb this change into its own undo entry — or record
    // its baseline over it. The caller refuses while `isInteracting()`; this is the last guard.
    if (interaction) return false;
    // This is the person at this window changing the file (find and replace, a linked Junction, a
    // source, a review, History): refused when the diagram is being read here, whether by access or
    // by the viewer. Narrower than `editingLocked()`, which `apply` asks, and on purpose: these
    // finish while the history lens is open or a flow is being traced. Checked here, at the write,
    // so one that resumes after an `await` is held to what is true now, not when it was asked for.
    if (readingLocked()) return false;
    return writeFile(label, recipe, expectedRevision, options);
  },

  applyRemote(incoming) {
    // A held gesture owns the document until it ends; the session waits for it.
    if (interaction) return false;
    const state = get();
    const current = fileOf(state);
    const shared = withLocalView(incoming, current);
    if (shared === current) return true;
    const nextFile = touch(shared);
    const path = resolvePath(nextFile, state.path);
    const room = path.length > 0 ? viewOf(nextFile, path) : undefined;
    const inside = room !== undefined;
    const moved = inside ? pathKey(path) !== pathKey(state.path) : state.path.length > 0;
    const document = room ?? nextFile;
    // Outside the updater, as everywhere else: these write the UI store.
    const cleared = moved ? resetViewSession() : undefined;
    if (!cleared) closeWhatPointsAtRemoved(document);
    set((s) => ({
      ...(cleared ?? reconcileSessionState(document, s)),
      document,
      path: inside ? path : ROOT_PATH,
      outer: inside ? nextFile : null,
      ...(moved ? { liveViewport: null } : {}),
      selection: cleared ? EMPTY_SELECTION : selectionThatExists(document, s.selection),
      revision: s.revision + 1,
      // Someone else's edit now sits between every recorded step and the file: undo stays
      // selective for all of them, during the session and after it.
      history: markCrossed(s.history),
    }));
    closeStaleAttachmentDetail(document);
    // A stroke someone else erased is no longer chosen here: left named, Delete took the "erase the
    // chosen strokes" path for a stroke that was gone, and did nothing.
    pruneInkSelection(document);
    putDownIfGone(nextFile);
    return true;
  },

  beginInteraction(label) {
    // A still-open interaction here means the gesture that should have called `endInteraction`
    // never did (e.g. a resize interrupted mid-drag by a new gesture starting on the same node
    // before its own end event fires). Closing it out first — rather than overwriting `interaction`
    // with a fresh baseline — keeps that earlier gesture's change on the undo stack as its own
    // entry instead of silently baking it into whatever comes next with no way to undo it alone.
    if (interaction) get().endInteraction();
    // A change to the viewer is waiting for the gesture in hand: no new one begins meanwhile.
    if (authoringHeld()) return;
    const state = get();
    interaction = {
      label,
      document: state.document,
      outer: state.outer,
      file: fileOf(state),
      path: state.path,
      selection: state.selection,
    };
  },

  endInteraction(label) {
    const active = interaction;
    interaction = null;
    if (!active) return;
    const state = get();
    // A click that moved nothing leaves the document identical; no entry.
    if (state.document === active.document) return;
    // Whatever replaced the document underneath a live gesture (an outside reload, a discarded
    // conflict) already discarded the gesture's baseline; recording it against the room we are
    // standing in now would write the old room's shapes at the new room's address.
    if (!samePath(active.path, state.path)) return;
    const after = fileOf(state);
    set((s) => ({
      history: pushEntry(s.history, recorded(label ?? active.label, active.file, after, active.path, active.selection, s.selection)),
    }));
  },

  abandonInteraction() {
    const active = interaction;
    interaction = null;
    if (!active) return;
    // Only in the room it began in; anywhere else the baseline is no longer ours to put back.
    if (get().document === active.document || !samePath(active.path, get().path)) return;
    // Stamped like any change to what is stored, as `restoreSnapshot` does: the baseline's own stamp
    // is older than one autosave may have written mid-gesture, and the Library's edited time ran
    // backwards (a reload's stash comparison misjudged which copy was newer, too).
    const restored = touch(active.document);
    // The rest of the file goes back too. An edit made inside the gesture may have reached other
    // rooms (a rename carried to a part's other drawings), and those are written to `outer`: put
    // back the room alone, the others kept what the abandoned gesture gave them.
    set((s) => ({ document: restored, ...(active.outer ? { outer: active.outer } : {}), selection: active.selection, revision: s.revision + 1 }));
    settleSubSelections(active.selection);
    closeStaleAttachmentDetail(restored);
  },

  addNode(input) {
    const node = createNode(input);
    // Made inside a boundary (a key pressed over it, a tool clicked on it), it belongs to it, by the
    // rule a moved shape follows; left out, the boundary's next drag left it behind. A boundary holds
    // what it is put down round as well. A caller that chose the parent itself keeps its choice, and
    // the boundary grows to it.
    const home = (doc: DraftDocument) => {
      if (input.parentId !== undefined) return growToHold(doc, [node.id]);
      return node.type === 'group' ? homeNewBoundary(doc, node.id) : growToHold(reconcileMembershipOp(doc, [node.id]), [node.id]);
    };
    get().apply(`Add ${input.type}`, (doc) => home(addNodes(doc, [node])), {
      selection: { nodes: [node.id], edges: [] },
    });
    return node;
  },

  drawInk(stroke) {
    const state = get();
    if (!canKeepSketches(state)) return false;
    if (totals(fileOf(state)).ink >= LIMITS.maxInkStrokes) {
      useUiStore.getState().notify('This canvas holds as many sketch strokes as it can. Erase some to draw more.', 'error');
      return false;
    }
    state.apply('Sketch', (doc) => addInk(doc, [stroke]), { selection: state.selection });
    return inkOf(get().document).some((existing) => existing.id === stroke.id);
  },

  eraseInk(ids) {
    if (ids.length === 0) return;
    get().apply(ids.length === 1 ? 'Erase stroke' : 'Erase strokes', (doc) => removeInk(doc, ids));
    pruneInkSelection(get().document);
  },

  moveInk(ids, dx, dy) {
    if (ids.length === 0) return;
    get().apply('Move sketch', (doc) => translateInk(doc, ids, dx, dy));
  },

  addNodesWithEdges(nodes, edges, label, flows = [], title) {
    const cost = costOf(nodes);
    if (!roomFor(cost.nodes, cost.edges + edges.length)) return false;
    // A flow that doesn't fit is dropped and the diagram still lands. The limit is file-wide, but
    // `addFlow` only sees this room's flows, so inside a room with none of its own it would let a
    // starter past the cap — and the next load would trim it back with a repair note.
    const flowRoom = Math.max(0, LIMITS.maxFlows - totals(fileOf(get())).flows);
    const fitting = flows.slice(0, flowRoom);
    get().apply(
      label,
      (doc) => {
        const added = fitting.reduce((next, flow) => addFlow(next, flow), addEdges(addNodes(doc, nodes), edges));
        return title ? setTitle(added, title) : added;
      },
      { selection: { nodes: nodes.map((n) => n.id), edges: [] } },
    );
    return true;
  },

  acceptContinuation(offer) {
    const state = get();
    // A stale offer (its anchor, or an existing node it connects to, was deleted underneath it)
    // adds nothing.
    const present = new Set(state.document.nodes.map((n) => n.id));
    for (const node of offer.nodes) present.add(node.id);
    if (!present.has(offer.anchorId) || !offer.edges.every((e) => present.has(e.source) && present.has(e.target))) return;
    if (!roomFor(offer.nodes.length, offer.edges.length)) return;
    // A ghost is worked out a render ahead and may have been on screen a while: asked again here, in
    // the same update as the commit. What changed since is shown instead, and waits to be accepted
    // again; nothing materially different from what was seen is ever committed. A Quick Connect row
    // is worked out the moment it is picked, so it has nothing to fall behind.
    if (offer.trigger === 'select') {
      const check = revalidateOffer(state.document, offer, { level: viewLevel(state) });
      if (check.kind !== 'same') {
        const ui = useUiStore.getState();
        if (check.kind === 'gone') {
          ui.setContinuation(null);
          ui.noteContinuation('That suggestion no longer fits.');
        } else {
          ui.setContinuation({ ...check.fresh, trigger: 'select', alternatives: offer.alternatives, signature: previewSignature(state.document, check.fresh) });
          ui.noteContinuation('The suggestion changed. Check it, then press Tab again.');
        }
        return;
      }
    }
    // Selects where the sentence now ends — not every node the fragment added — so the next offer
    // chains from the tail. Flows are never touched: a continuation is drawing, not narrating.
    state.apply(offer.actionLabel, (doc) => growToHold(addEdges(addNodes(doc, offer.nodes), offer.edges), offer.nodes.map((node) => node.id)), {
      selection: { nodes: [offer.continueFromId], edges: [] },
    });
    const ui = useUiStore.getState();
    ui.setContinuation(null);
    ui.setContinuationCycle(null);
    ui.setSettleNodeIds(offer.nodes.map((n) => n.id));
    // Only what ranking can match: a Quick Connect preset row is no rule, and would just crowd real
    // ones out of the capped list.
    if (offer.ruleId === 'connect-existing' || RULES.some((rule) => rule.id === offer.ruleId)) {
      ui.recordContinuationAccepted(offer.ruleId);
    }
  },

  insertComposed(composed, label, title) {
    // Refused here, not only by `apply` below: the ids handed back are fitted and announced as
    // "added" by whoever asked.
    if (editingLocked()) return [];
    const state = get();
    const bounds = boundsOf(composed.nodes);
    if (!bounds) return [];
    // The composed document is laid out around its own origin; the paste machinery already knows
    // how to reissue ids, re-home members under their boundaries and respect the file's caps, so
    // this is a paste of it, shifted onto the free space beside what is drawn (`freeOriginFor`,
    // the same spot a starter lands). Flows it carries are not brought along: a flowchart has none.
    const origin = freeOriginFor(state.document, { width: bounds.width, height: bounds.height });
    const offset = { x: origin.x - bounds.x, y: origin.y - bounds.y };
    const result = pasteFragment(state.document, { nodes: composed.nodes, edges: composed.edges }, offset, {
      ...totals(fileOf(state)),
      depth: state.path.length,
    });
    if (result.nodeIds.length === 0) {
      notifyNothingAdded(result.tooDeep);
      return [];
    }
    const named = namingBlank(state, title);
    state.apply(label, () => (named ? setTitle(result.doc, named) : result.doc), { selection: { nodes: result.nodeIds, edges: result.edgeIds } });
    if (result.truncated) useUiStore.getState().notify('Imported the first part — the rest would make this diagram too large.');
    return result.nodeIds;
  },

  insertStarterDocument(starter, name, options = {}) {
    const state = get();
    const bounds = boundsOf(starter.nodes);
    if (!bounds) return [];
    // A paste of the whole file (`pasteDocument`), flows included, onto the free space beside what
    // is drawn — the same spot `insertComposed` lands at.
    const origin = freeOriginFor(state.document, { width: bounds.width, height: bounds.height });
    const offset = { x: origin.x - bounds.x, y: origin.y - bounds.y };
    const result = pasteDocument(state.document, starter, offset, { ...totals(fileOf(state)), depth: state.path.length });
    // A starter is all or nothing: half an architecture, cut off by the file's caps, is a broken one.
    if (result.nodeIds.length === 0 || result.truncated) {
      notifyNothingAdded(result.tooDeep);
      return [];
    }
    const named = namingBlank(state, options.title);
    const startedAs = options.origin;
    state.apply(
      `Insert ${name}`,
      () => {
        const titled = named ? setTitle(result.doc, named) : result.doc;
        return startedAs ? { ...titled, metadata: { ...titled.metadata, origin: startedAs } } : titled;
      },
      { selection: { nodes: result.nodeIds, edges: [] } },
    );
    return result.nodeIds;
  },

  connect(source, target, sourceSide, targetSide, sourceOffset = 0.5, targetOffset = 0.5) {
    const state = get();
    if (source === target) return null;
    const sourceNode = state.document.nodes.find((n) => n.id === source);
    const targetNode = state.document.nodes.find((n) => n.id === target);
    // Mirrors `addEdges`' own guard: a stale id (its node deleted since the caller looked it up —
    // e.g. a context-menu "Connect to" target picked before an intervening delete) must not return
    // a truthy edge that never actually gets persisted.
    if (!sourceNode || !targetNode) return null;
    // A second arrow between a pair already joined is nearly always a slip, so it's refused — with
    // one exception: a saga's step and its undo. Where the pairing offers `compensates`
    // (`service>service`, `service>external`), the second connector is drawn as the half that's
    // missing: the compensation beside a step, or the step beside a compensation. Never a third.
    const between = state.document.edges.filter((e) => e.source === source && e.target === target);
    let twinOf: 'step' | 'compensation' | undefined;
    if (between.length > 0) {
      const offersCompensation = capabilityFor(categoryOf(sourceNode), categoryOf(targetNode))?.relations.includes('compensates');
      if (between.length > 1 || !offersCompensation) {
        // Refused, but not silently: dropping a second connector used to do nothing at all. The one
        // already there is selected, so relabelling or re-pointing it is a click away.
        get().setSelection({ nodes: [], edges: [between[between.length - 1]!.id] });
        useUiStore.getState().notify(between.length > 1 ? 'These two are already connected both ways a saga step needs.' : 'Already connected — that connector is selected.');
        return null;
      }
      twinOf = between[0]!.semantic === 'compensates' ? 'compensation' : 'step';
    }
    if (!roomFor(0, 1)) return null;
    // Infer a relationship from what's actually being connected — see
    // `inferRelationshipThroughJunctions`'s doc comment for exactly which pairings apply, and how
    // a Junction on either end resolves transparently rather than blocking inference outright.
    const inferred = inferRelationshipThroughJunctions(state.document, sourceNode, targetNode);
    const relationship = twinOf === 'step' ? { ...inferred, semantic: 'compensates' as const } : inferred;
    const edge = createEdge({
      source,
      target,
      // The side (and, along it, the position) the user actually dragged
      // from/dropped onto is intent — capture it so routing never has to
      // guess for this edge again. See `document/types.ts`'s `EdgeAnchor`
      // doc comment.
      sourceAnchor: sourceSide ? { side: sourceSide, offset: sourceOffset } : undefined,
      targetAnchor: targetSide ? { side: targetSide, offset: targetOffset } : undefined,
      kind: relationship?.kind,
      semantic: relationship?.semantic,
      compensationFor: twinOf === 'step' ? between[0]!.id : undefined,
      compensationVisible: twinOf === 'step' ? true : undefined,
      async: relationship?.async,
      // No reply line by default, even between two services. At the altitude
      // an architecture diagram works at the return path is implied, and
      // drawing it unasked doubles the lines on the busiest kind of diagram.
      // It stays one click away in the connector's own editor ("Show response
      // path"), and any document that already persisted `hasResponse: true`
      // keeps rendering exactly as it did.
      semanticsOrigin: twinOf === 'step' ? 'explicit' : relationship ? 'inferred' : undefined,
    });
    state.apply(twinOf === 'step' ? 'Add compensation' : 'Connect', (doc) => addEdges(doc, [edge]), {
      selection: { nodes: [], edges: [edge.id] },
    });
    // Selected so it can be labelled or deleted at once, without its panel covering the drawing.
    useUiStore.getState().setQuietEdge(edge.id);
    return edge;
  },

  connectMany(sources, target) {
    const state = get();
    const targetNode = state.document.nodes.find((n) => n.id === target);
    if (!targetNode) return [];
    const unique = [...new Set(sources)].filter((id) => id !== target);
    const fresh = unique.filter((id) => !state.document.edges.some((e) => e.source === id && e.target === target));
    const skipped = unique.length - fresh.length;
    const sourceNodes = fresh.flatMap((id) => {
      const node = state.document.nodes.find((n) => n.id === id);
      return node ? [node] : [];
    });
    if (sourceNodes.length === 0) {
      if (skipped > 0) useUiStore.getState().notify('Already connected.');
      return [];
    }
    if (!roomFor(0, sourceNodes.length)) return [];
    // Each connector means what a single drag between that pair would have meant.
    const edges = sourceNodes.map((sourceNode) => {
      const relationship = inferRelationshipThroughJunctions(state.document, sourceNode, targetNode);
      return createEdge({
        source: sourceNode.id,
        target,
        kind: relationship?.kind,
        semantic: relationship?.semantic,
        async: relationship?.async,
        semanticsOrigin: relationship ? 'inferred' : undefined,
      });
    });
    state.apply('Connect', (doc) => addEdges(doc, edges), { selection: { nodes: [], edges: edges.map((e) => e.id) } });
    if (skipped > 0) useUiStore.getState().notify(`Connected ${edges.length} · ${skipped} already connected.`);
    return edges;
  },

  updateNodeById(id, patch, label = 'Change shape') {
    noticeTruncation(patch);
    // A kind picked here is the person's from now on: a later technology no longer moves it.
    const picked = KIND_FIELDS.some((field) => field in patch) && !('kindOrigin' in patch);
    get().apply(label, (doc) => {
      const before = doc.nodes.find((n) => n.id === id);
      let next = updateNode(doc, id, picked && before?.kindOrigin ? { ...patch, kindOrigin: undefined } : patch);
      if (before?.type === 'group' && patch.boundaryPreset) {
        // Its colour follows the kind while it is still the one its old kind was made with.
        if (!('accent' in patch)) next = updateNode(next, id, accentForKindChange(before, patch.boundaryPreset));
        // Only a cluster has a number of members: kept, a load would drop it.
        if (before.replicas && patch.boundaryPreset !== 'cluster') next = updateNode(next, id, { replicas: undefined });
      }
      if (before && 'serviceKind' in patch) {
        next = applyServiceAutoLabel(next, id, before, patch);
        // A card becoming a glyph (or back) takes the box that drawing needs.
        const box = boxForKind(before, before.serviceKind, patch.serviceKind);
        if (box && !('width' in patch) && !('height' in patch)) next = updateNode(next, id, box);
      }
      if (before && 'componentKind' in patch) {
        next = applyComponentAutoLabel(next, id, before, patch);
        const box = boxForKind(before, before.componentKind, patch.componentKind);
        if (box && !('width' in patch) && !('height' in patch)) next = updateNode(next, id, box);
      }
      if (before && 'actorKind' in patch) next = applyActorAutoLabel(next, id, before, patch);
      if (before && 'artifactKind' in patch) next = applyArtifactAutoLabel(next, id, before, patch);
      if (before?.type === 'note' && 'noteKind' in patch) next = growNoteToFit(next, id);
      if (before?.type === 'text' && TEXT_STYLE_FIELDS.some((field) => field in patch)) {
        next = growTextToFit(next, id);
      }
      const changesKind = KIND_FIELDS.some((field) => field in patch);
      // A replica stack takes a little of the box, so it can need room too.
      if (changesKind || 'text' in patch || 'replicas' in patch) next = growArchitectureToFit(next, id);
      if (!BOX_FIELDS.some((field) => field in patch)) next = onItsLevel(next, before);
      return changesKind ? reinferIncidentEdges(next, id, doc) : next;
    });
  },

  setNodeC4Text(id, patch) {
    // The same rule a load and a patch to the node follow (`cleanTechnology`, `cleanDescription`).
    const fields: Partial<DraftNode> = {};
    if (patch.technology !== undefined) fields.technology = cleanTechnology(patch.technology);
    if (patch.description !== undefined) fields.description = cleanDescription(patch.description);
    get().apply(
      patch.description !== undefined ? 'Edit description' : 'Edit technology',
      (doc) => {
        const before = doc.nodes.find((n) => n.id === id);
        // The technology can fix the kind: Redis makes a Data Store a cache (`technologyKind.ts`).
        const kind = before && 'technology' in fields ? technologyKindPatch(before, fields.technology) : null;
        let next = updateNode(doc, id, kind ? { ...fields, ...kind } : fields);
        // A cluster still called what its product is called is called what its new product is.
        if (before?.type === 'group' && 'technology' in fields && fields.technology && before.textOrigin === 'auto' && before.text === before.technology) {
          next = updateNode(next, id, { text: fields.technology });
        }
        if (kind && before) {
          // The same follow-ups as a kind picked in the inspector: an automatic name follows the
          // kind, and connectors whose meaning was inferred are inferred again.
          next = applyServiceAutoLabel(next, id, before, kind);
          const box = boxForKind(before, before.serviceKind, (kind as Partial<DraftNode>).serviceKind ?? before.serviceKind);
          if (box) next = updateNode(next, id, box);
          next = reinferIncidentEdges(next, id, doc);
        } else if ('technology' in fields) {
          // A technology can change what a connector means without moving the kind: a Worker
          // named as Debezium tails the database drawn into it (`refinementBetween`).
          next = reinferIncidentEdges(next, id, doc);
        }
        return onItsLevel(growArchitectureToFit(next, id), before);
      },
      { coalesceKey: `node-c4:${id}` },
    );
  },

  updateNodeText(id, rawText, options) {
    // Held to what a load keeps (`parseDocument`), so a save never holds text the next open trims.
    noticeTruncation({ text: rawText });
    const text = cleanText(rawText, LIMITS.maxTextLength);
    // A linked Junction's label is its group's: typed on one, it is the same words on every one,
    // in every room, as one undo step (`junctions/groups.ts`).
    const junction = get().document.nodes.find((n) => n.id === id);
    if (junction?.type === 'ellipse' && junction.link) {
      get().renameJunctionGroup(junction.link, text);
      return;
    }
    // A manual edit is permanent intent from this point on, even if the typed value happens to
    // match a subtype's own default (e.g. renaming an API to literally "API") — see
    // `DraftNode.textOrigin`'s doc comment. `updateNodeById`'s Service auto-relabeling never
    // touches a node once this is set.
    get().apply(
      'Edit text',
      (doc) => {
        const patch: Partial<DraftNode> = { text, textOrigin: 'explicit' };
        if (options?.height !== undefined) patch.height = options.height;
        // "Fulfilment ×3" on a Service is a name and a replica count; the count is kept apart.
        const replicas = doc.nodes.find((n) => n.id === id)?.type === 'service' ? splitReplicaCount(text) : null;
        if (replicas) {
          patch.text = replicas.name;
          patch.replicas = replicasField(replicas.count);
        }
        // A queue-family node's name stacks above its kind caption under the tube, so naming one
        // moves it between the two default boxes (`DEFAULTS.queueHeight`/`queueNamedHeight`):
        // grow when a name first appears, shrink back only when the name is cleared from a box
        // still at exactly the named default — a box the user has sized by hand is never touched.
        const node = doc.nodes.find((n) => n.id === id);
        if (node?.type === 'queue') {
          const named = text.trim().length > 0;
          if (named && node.height < DEFAULTS.queueNamedHeight) patch.height = DEFAULTS.queueNamedHeight;
          else if (!named && node.height === DEFAULTS.queueNamedHeight) patch.height = DEFAULTS.queueHeight;
        }
        return onItsLevel(growArchitectureToFit(updateNode(doc, id, patch), id), node);
      },
      { coalesceKey: `text:${id}` },
    );
  },

  finishTextEdit(id, resultingText) {
    if (resultingText.trim()) return;
    // Taking back "Add text" writes the document without going through `apply`, so it asks what
    // `apply` asks: a field left empty on a diagram that takes no edits removes nothing.
    if (editingLocked()) return;
    const node = get().document.nodes.find((n) => n.id === id);
    if (!node || node.type !== 'text' || node.textOrigin !== 'auto') return;
    // Abandoned straight after creation (nothing else happened in between): take back the "Add
    // text" step itself instead of recording a delete on top of it — otherwise one ⌘Z brings back
    // an empty, invisible node, the very thing this cleanup exists to prevent.
    const state = get();
    const { document, history, revision } = state;
    const top = history.past[history.past.length - 1];
    // Snapshots span the file, so the comparison does too — and the counting looks at the room
    // that entry was recorded in, which is this one when the step is still the top of the stack.
    const topBefore = top ? (viewOf(top.before, top.path) ?? top.before) : undefined;
    // Only when that step added this one node and nothing else — a Duplicate/Paste that merely
    // *included* an empty auto-text must not be reverted wholesale along with it.
    const topAddedOnlyThisNode =
      top !== undefined &&
      topBefore !== undefined &&
      // That entry has to belong to the room being edited. It always does today, because entering
      // a room commits an open edit first — but the collapse installs the entry's room as the
      // current document while leaving `path` alone, so if the two ever parted the file would be
      // rebuilt with one room's contents written at another room's address.
      samePath(top.path, state.path) &&
      top.after === fileOf(state) &&
      document.nodes.length === topBefore.nodes.length + 1 &&
      document.edges.length === topBefore.edges.length &&
      !topBefore.nodes.some((n) => n.id === id);
    if (topAddedOnlyThisNode) {
      // Stamped like any other change, as `restoreSnapshot` does: the snapshot's own stamp is older
      // than the autosaved "Add text", so the Library's edited time ran backwards and a reload stash
      // of this state was judged stale, bringing the removed node back.
      // And, as there, the camera stays where it is: the snapshot's is the one of its moment, and
      // clearing the live one saved the camera the diagram was opened with.
      const restored = touch(withCamerasOf(top.before, fileWithLiveViewport(state)));
      set({
        document: viewOf(restored, top.path) ?? restored,
        outer: state.path.length > 0 ? restored : null,
        // Redo entries were recorded on top of a document that still had this node.
        history: { past: history.past.slice(0, -1), future: [] },
        selection: EMPTY_SELECTION,
        revision: revision + 1,
      });
      return;
    }
    get().apply('Delete empty text', (doc) => removeElements(doc, [id]), { selection: EMPTY_SELECTION });
  },

  updateEdgeById(id, patch, label = 'Change connector') {
    noticeTruncation(patch);
    get().apply(label, (doc) => updateEdge(doc, id, patch));
  },

  // Swapping direction changes which node is source and which is target — exactly the same
  // structural change `reconnectEdge` makes to one endpoint, so it reuses the identical
  // re-inference rule: reclassify only when nothing has claimed the semantic yet (or inference
  // already owns it), never touch a user's explicit choice. Without this, reversing an inferred
  // `service→database` "writes" edge would leave it *still* labeled "writes" pointing the other
  // way — stale relative to what the matrix itself would infer for the reversed pairing.
  reverseEdge(id) {
    const { document, apply } = get();
    // Turned round it would lie on top of the one already going that way. It used to stay as it was
    // without a word, and still take an undo step.
    if (reverseEdgeOp(document, id) === document) {
      if (document.edges.some((edge) => edge.id === id)) useUiStore.getState().notify('These two are already connected in that direction.');
      return;
    }
    apply('Reverse direction', (doc) => reinferIfEligible(reverseEdgeOp(doc, id), id, doc));
  },

  reconnectEdge(id, endpoint, newNodeId, newSide, newOffset = 0.5, participantId) {
    const state = get();
    const edge = state.document.edges.find((item) => item.id === id);
    if (edge && reconnectProblem(state.document, edge, endpoint, newNodeId) === 'duplicate') {
      useUiStore.getState().notify('Already connected to that shape.');
      return;
    }
    get().apply('Reconnect', (doc) => {
      const reconnected = reconnectEdgeOp(doc, id, endpoint, newNodeId, newSide, newOffset, participantId);
      // A refused reconnect (onto the other endpoint, or a vanished node) must stay a no-op:
      // re-inference always rebuilds the edges array, which would record a dead undo step.
      if (reconnected === doc) return doc;
      const was = doc.edges.find((item) => item.id === id)!;
      // The same shape on another side is the person's own choice for the line they bent.
      const moved = (endpoint === 'source' ? was.source : was.target) !== newNodeId;
      return reinferIfEligible(moved ? withBendsThatServe(doc, reconnected, was, [id]) : reconnected, id, doc);
    });
  },

  landEnds(edgeIds, end, to, options) {
    const state = get();
    const { document } = state;
    const cluster = 'inside' in to ? document.nodes.find((n) => n.id === to.inside && n.type === 'group') : undefined;
    if ('inside' in to && (!cluster || !roomFor(1, 0))) return null;
    const added = cluster && 'inside' in to ? withInside(document, cluster, { ...resourceMadeIn(document, cluster), ...(to.text ? { text: to.text } : {}) }) : undefined;
    const made = added?.made;
    const landing = made?.id ?? ('id' in to ? to.id : undefined);
    if (!landing) return null;
    const moving = document.edges.filter((edge) => edgeIds.includes(edge.id) && edge[end] !== landing);
    // Judged on the diagram as it stands: a topic made here cannot be joined to anything yet.
    const free = made ? moving : moving.filter((edge) => reconnectProblem(document, edge, end, landing) === undefined);
    if (moving.some((edge) => reconnectProblem(document, edge, end, landing) === 'duplicate')) useUiStore.getState().notify('Already connected to that shape.');
    if (free.length === 0) return null;

    const last = state.history.past.at(-1);
    // Only into the step that put these ends here: anything done since is a step of its own.
    const broughtThem = last && viewOf(last.before, last.path)?.edges.every((edge) => !free.some((moved) => moved.id === edge.id && moved[end] === edge[end]));
    const joins = Boolean(options?.joins) && !interaction && broughtThem === true && last !== undefined && last.after === fileOf(state) && samePath(last.path, state.path);
    state.apply(
      'Reconnect',
      (doc) =>
        free.reduce(
          (next, was) => {
            const turned = reconnectEdgeOp(next, was.id, end, landing, undefined);
            return turned === next ? next : reinferIfEligible(withBendsThatServe(next, turned, was, [was.id]), was.id, next);
          },
          added?.doc ?? doc,
        ),
      // A topic nobody has named is what is typed on next; otherwise the connectors stay in hand.
      { selection: made && 'inside' in to && !to.text ? { nodes: [made.id], edges: [] } : { nodes: [], edges: free.map((edge) => edge.id) } },
    );
    // Refused (a diagram that takes no edits), nothing was recorded and there is nothing to fold.
    if (joins && get().history.past.at(-1) !== last) set((s) => ({ history: foldIntoPrevious(s.history) }));
    if (made) useUiStore.getState().setSettleNodeIds([made.id]);
    return landing;
  },

  insertOnEdge(edgeId, what, label) {
    const state = get();
    const edge = state.document.edges.find((e) => e.id === edgeId);
    const source = edge && state.document.nodes.find((n) => n.id === edge.source);
    const target = edge && state.document.nodes.find((n) => n.id === edge.target);
    if (!edge || !source || !target) return null;
    // One connector becomes two, plus what goes between them.
    if (!roomFor(1, 1)) return null;

    const made = madeWhole({ ...what, x: 0, y: 0, z: Math.max(source.z, target.z) });
    // A line somebody bent keeps its bends, so nothing moves: the step is seated on the line itself.
    const bent = Boolean(edge.waypoints?.length);
    const place = placeStep(state.document, edge, made, { into: gapBetween(source, made), out: gapBetween(made, target) });
    const middle = bent ? middleOfLine(state.document, edge) : undefined;
    const step: DraftNode = middle
      ? { ...made, x: Math.round(middle.x - made.width / 2), y: Math.round(middle.y - made.height / 2), ...(place.parentId ? { parentId: place.parentId } : {}) }
      : { ...made, x: place.x, y: place.y, ...(place.parentId ? { parentId: place.parentId } : {}) };
    const seat = middle ? seatOnLine(state.document, edgeId, step) : undefined;

    // What the connector said rides on the leg into the step, and both legs' meanings come from
    // the capability matrix, so `Queue → Worker`/`Worker → Topic` fall out as `consumes`/
    // `publishes` — the same splice a shape dropped onto a connector makes (`spliceNodeIntoEdge`).
    state.apply(
      label,
      (doc) => {
        const base = middle ? doc : place.doc;
        const node = seat ? { ...step, x: seat.x, y: seat.y } : step;
        return growToHold(spliceNodeIntoEdge(addNodes(base, [node]), edgeId, node.id, seat?.bends).doc, [node.id]);
      },
      { selection: { nodes: [step.id], edges: [] } },
    );
    useUiStore.getState().setSettleNodeIds([step.id]);
    return step.id;
  },

  insertWorkerOnEdge(edgeId) {
    get().insertOnEdge(edgeId, { type: 'service', serviceKind: 'worker' }, 'Insert worker');
  },

  insertPoolerOnEdge(edgeId) {
    const { document } = get();
    const edge = document.edges.find((e) => e.id === edgeId);
    if (!edge || !reachesDatabase(document, edge)) return;
    get().insertOnEdge(edgeId, { type: 'service', serviceKind: 'database-proxy', text: POOLER_NAME }, 'Insert connection pooler');
  },

  connectThroughProxy(edgeId, proxyId) {
    const { document } = get();
    const edge = document.edges.find((e) => e.id === edgeId);
    const found = edge && proxiesFor(document, edge).find(({ proxy }) => proxy.id === proxyId);
    if (!edge || !found) return;
    get().apply('Connect through proxy', (doc) => {
      const turned = throughProxy(doc, edgeId, found.onward.id);
      return turned === doc ? doc : withBendsThatServe(doc, turned, edge, [edgeId]);
    });
  },

  addPooler(databaseId) {
    const state = get();
    const { document } = state;
    const database = document.nodes.find((n) => n.id === databaseId);
    if (!database || !takesProxy(database)) return;
    if (!roomFor(1, 1)) return;
    const callers = directCallers(document, databaseId);
    const made = madeWhole({ type: 'service', serviceKind: 'database-proxy', text: POOLER_NAME, x: 0, y: 0, z: database.z });
    const nodeOf = (id: string) => document.nodes.find((n) => n.id === id)!;
    const away = (node: DraftNode) => Math.hypot(centerOf(node).x - centerOf(database).x, centerOf(node).y - centerOf(database).y);
    // Several services share the one pooler, so it stands between the database and the nearest of them.
    const nearest = callers
      .map((edge) => ({ edge, node: nodeOf(edge.source) }))
      .sort((a, b) => away(a.node) - away(b.node))[0];
    const place = nearest
      ? placeStep(document, nearest.edge, made, { into: gapBetween(nearest.node, made), out: gapBetween(made, database) })
      : placeCompanion(document, database, made, gapBetween(made, database), { direction: 'left' });
    const pooler: DraftNode = { ...made, x: place.x, y: place.y, ...(place.parentId ? { parentId: place.parentId } : {}) };
    const onward = createEdge({ source: pooler.id, target: databaseId, ...inferRelationship(pooler, database), semanticsOrigin: 'inferred' });
    state.apply(
      'Add connection pooler',
      () => {
        const base = addEdges(addNodes(place.doc, [pooler]), [onward]);
        const shared = callers.reduce((view, edge) => {
          const turned = throughProxy(view, edge.id, onward.id);
          return turned === view ? view : withBendsThatServe(view, turned, edge, [edge.id]);
        }, base);
        return growToHold(shared, [pooler.id]);
      },
      { selection: { nodes: [pooler.id], edges: [] } },
    );
    useUiStore.getState().setSettleNodeIds([pooler.id]);
  },

  spliceIntoEdge(nodeId, edgeId) {
    const state = get();
    if (!canSpliceInto(state.document, edgeId, nodeId)) return false;
    // One connector becomes two.
    if (!roomFor(0, 1)) return false;
    const shape = nodeIndex(state.document.nodes).get(nodeId)!;
    const seat = seatOnLine(state.document, edgeId, shape);
    state.apply(
      'Insert into connector',
      (doc) => {
        const was = doc.edges.find((edge) => edge.id === edgeId)!;
        const { doc: next, legs } = spliceNodeIntoEdge(moveNodes(doc, new Map([[nodeId, seat]])), edgeId, nodeId, seat.bends);
        // Being put on the line can carry it over a boundary's edge, out of the one it was let go in.
        return withBendsThatServe(doc, settleMove(doc, next, [nodeId]), was, legs ?? []);
      },
      { selection: { nodes: [nodeId], edges: [] } },
    );
    return true;
  },

  addDeadLetterQueue(queueId) {
    const state = get();
    const source = state.document.nodes.find((n) => n.id === queueId);
    // A DLQ belongs only to a plain Queue — never a Topic (real failure handling belongs to a
    // subscription/consumer path, which Draft Canvas doesn't model as a first-class concept yet),
    // never a Stream (its dead-letter destination is typically a separate topic, not a
    // queue-shaped DLQ), and never a node that is itself already a generated DLQ.
    if (!source || source.type !== 'queue' || source.queueKind !== 'queue' || source.deliveryRole === 'dead-letter') {
      return;
    }
    const alreadyHasDlq = state.document.edges.some((e) => e.source === queueId && e.semantic === 'deadLetters');
    if (alreadyHasDlq) return;
    if (!roomFor(1, 1)) return;

    const caption = relationshipCaptionLabel('deadLetters', { deliveryAttempts: 3 });
    const made = createNode({ type: 'queue', queueKind: 'queue', deliveryRole: 'dead-letter', x: 0, y: 0, z: source.z });
    // A queue beside a queue is level by its top.
    const place = placeCompanion(state.document, source, made, gapForCaption(caption), { level: false });
    const dlq: DraftNode = { ...made, x: place.x, y: place.y, ...(place.parentId ? { parentId: place.parentId } : {}) };
    // The relationship comes from the same capability matrix a hand-drawn Queue → DLQ connector
    // reads (`queue>deadLetter`: dead-letters, failure, dashed) — not restated here — and stays
    // `inferred` exactly like that hand-drawn one, so re-pointing it later re-reads it the same way.
    // Only the attempt count is this action's own opinion: three is the conventional default.
    const edge = createEdge({
      source: source.id,
      target: dlq.id,
      ...inferRelationship(source, dlq),
      semanticsOrigin: 'inferred',
      deliveryAttempts: 3,
      ...horizontalAnchorsFor(source, dlq),
    });
    state.apply('Add DLQ', () => growToHold(addEdges(addNodes(place.doc, [dlq]), [edge]), [dlq.id]), {
      selection: { nodes: [dlq.id], edges: [] },
    });
    useUiStore.getState().setSettleNodeIds([dlq.id]);
  },

  addReplayRoute(deadLetterId, queueId) {
    const state = get();
    const dlq = state.document.nodes.find((n) => n.id === deadLetterId);
    const queue = state.document.nodes.find((n) => n.id === queueId);
    if (!dlq || !queue || dlq.id === queue.id || dlq.type !== 'queue' || queue.type !== 'queue' || dlq.deliveryRole !== 'dead-letter') return null;
    const existing = state.document.edges.find((e) => e.source === dlq.id && e.target === queue.id);
    if (existing) return existing.id;
    if (!roomFor(0, 1)) return null;
    // Said outright rather than inferred: the matrix has no reading of its own for a connector
    // that leaves a dead-letter queue, and "replays" is the whole point of drawing this one.
    const edge = createEdge({
      source: dlq.id,
      target: queue.id,
      semantic: 'deliversTo',
      semanticsOrigin: 'explicit',
      label: 'replays',
      async: true,
    });
    state.apply('Draw replay route', (doc) => addEdges(doc, [edge]));
    return edge.id;
  },

  standTogether(ids) {
    const before = get().document;
    get().apply('Stand in for each other', (doc) => standTogetherOp(doc, ids));
    return get().document !== before;
  },

  letTakeOver(heirId, holderId) {
    const before = get().document;
    get().apply('Let it take over', (doc) => {
      let next = standTogetherOp(doc, [holderId, heirId]);
      const holder = next.nodes.find((n) => n.id === holderId);
      const heir = next.nodes.find((n) => n.id === heirId);
      if (!holder?.standsWith || holder.standsWith !== heir?.standsWith) return doc;
      if (holder.succession === undefined) next = updateNode(next, holderId, { succession: 'holds' });
      if (heir.succession !== 'candidate') next = updateNode(next, heirId, { succession: 'candidate' });
      return next;
    });
    return get().document !== before;
  },

  standApart(ids) {
    const before = get().document;
    get().apply('Stop standing in', (doc) => standApartOp(doc, ids));
    return get().document !== before;
  },

  addFailoverPath(fromId, toId, like) {
    const state = get();
    const from = state.document.nodes.find((n) => n.id === fromId);
    const to = state.document.nodes.find((n) => n.id === toId);
    if (!from || !to || from.id === to.id) return null;
    const existing = state.document.edges.find((e) => e.source === from.id && e.target === to.id && e.kind === 'failover');
    if (existing) return existing.id;
    if (!roomFor(0, 1)) return null;
    // It carries what the route it stands in for carries, said outright: a path in reserve whose
    // meaning was re-read from the pairing could come to say something its author never did.
    const model = like ? state.document.edges.find((e) => e.id === like) : undefined;
    const semantic = model?.semantic ?? inferRelationship(from, to)?.semantic;
    const edge = createEdge({
      source: from.id,
      target: to.id,
      ...(semantic ? { semantic } : {}),
      semanticsOrigin: 'explicit',
      kind: 'failover',
    });
    state.apply('Draw failover path', (doc) => addEdges(doc, [edge]));
    return get().document.edges.some((e) => e.id === edge.id) ? edge.id : null;
  },

  setEdgeReplicationMode(id, mode) {
    get().apply('Change replication', (doc) => updateEdge(doc, id, { replicationMode: mode }));
  },

  setEdgeDelivery(id, delivery) {
    get().apply('Change delivery', (doc) => updateEdge(doc, id, { delivery }));
  },

  addCompensation(edgeId, targetId) {
    const state = get();
    const step = state.document.edges.find((e) => e.id === edgeId);
    if (!step || step.semantic === 'compensates') return null;
    const source = state.document.nodes.find((n) => n.id === step.source);
    const target = state.document.nodes.find((n) => n.id === (targetId ?? step.target));
    const stepTarget = state.document.nodes.find((n) => n.id === step.target);
    if (!source || !target) return null;
    // Only where the matrix offers the relationship at all (`service>service`, `service>external`).
    if (source.id === target.id || !capabilityFor(categoryOf(source), categoryOf(target))?.relations.includes('compensates')) return null;
    if (!roomFor(0, 1)) return null;
    // The target was chosen on the canvas, so the resulting action stays drawn there.
    const edge = createEdge({
      source: source.id,
      target: target.id,
      semantic: 'compensates',
      semanticsOrigin: 'explicit',
      compensationFor: step.id,
      compensationVisible: true,
      compensationProtocol: step.semantic === 'http' || step.semantic === 'grpc' ? step.semantic : 'calls',
      ...(stepTarget ? { sourceAnchor: recoveryBranchAnchor(step, source, stepTarget, target) } : {}),
    });
    state.apply('Add compensating action', (doc) => addEdges(doc, [edge]), { selection: { nodes: [], edges: [step.id] } });
    return edge.id;
  },

  setCompensationVisible(id, visible) {
    const state = get();
    const edge = state.document.edges.find((item) => item.id === id);
    if (!edge || edge.semantic !== 'compensates' || !edge.compensationFor) return;
    state.apply(visible ? 'Show compensation' : 'Fold compensation', (doc) => updateEdge(doc, id, { compensationVisible: visible }), {
      selection: !visible && state.selection.edges.includes(id) ? { nodes: [], edges: [edge.compensationFor] } : state.selection,
    });
  },

  setCompensationParticipants(id, sourceId, targetId) {
    const state = get();
    const edge = state.document.edges.find((item) => item.id === id);
    if (!edge || edge.semantic !== 'compensates' || !edge.compensationFor || sourceId === targetId) return;
    const source = state.document.nodes.find((node) => node.id === sourceId);
    const target = state.document.nodes.find((node) => node.id === targetId);
    if (!source || !target || !capabilityFor(categoryOf(source), categoryOf(target))?.relations.includes('compensates')) return;
    if (sourceId === edge.source && targetId === edge.target) return;
    state.apply('Set compensation participants', (doc) => ({ ...doc, edges: doc.edges.map((item) => {
      if (item.id !== id) return item;
      const { sourceAnchor: _sourceAnchor, targetAnchor: _targetAnchor, waypoints: _waypoints, routeMode: _routeMode, captionAt: _captionAt, ...rest } = item;
      return { ...rest, source: sourceId, target: targetId };
    }) }));
  },

  removeCompensation(id) {
    const state = get();
    const edge = state.document.edges.find((item) => item.id === id);
    if (!edge || edge.semantic !== 'compensates' || !edge.compensationFor) return;
    state.apply('Remove compensating action', (doc) => removeElements(doc, [], [id]), {
      selection: { nodes: [], edges: [edge.compensationFor] },
    });
  },

  removeDeadLetterQueue(queueId) {
    const state = get();
    const edge = state.document.edges.find((e) => e.source === queueId && e.semantic === 'deadLetters');
    if (!edge) return;
    const dlqNode = state.document.nodes.find((n) => n.id === edge.target);
    // Since "has a DLQ" is derived purely from this edge's existence, a user could have manually
    // reconnected it (via the edge inspector's "Show all…" escape hatch) onto an unrelated,
    // important node — never delete that node, only one still marked as a generated DLQ.
    const nodeIdsToRemove = dlqNode?.deliveryRole === 'dead-letter' ? [dlqNode.id] : [];
    state.apply('Remove DLQ', (doc) => removeElements(doc, nodeIdsToRemove, [edge.id]));
  },

  addCompanion(sourceId, companion, label) {
    const state = get();
    const source = state.document.nodes.find((n) => n.id === sourceId);
    if (!source) return;
    if (!roomFor(1, 1)) return;

    const made = madeWhole({ ...companion, x: 0, y: 0, z: source.z });
    // Same inference every other connection reads — it correctly differentiates a queue's
    // competing-consumer `consumes` from a topic's fan-out `deliversTo`, a service's `writes` from
    // a gateway's `routes`, a database read by a query from one whose change log is tailed, with no
    // special-casing here. Resolved ahead of placement so the caption it implies can size the gap
    // between source and companion.
    const relationship = inferRelationship(source, made);
    const place = placeCompanion(state.document, source, made, gapBetween(source, made));
    const node: DraftNode = { ...made, x: place.x, y: place.y, ...(place.parentId ? { parentId: place.parentId } : {}) };
    // Not restated here, and stays `inferred` so re-pointing it later re-reads it the same way.
    const edge = createEdge({
      source: source.id,
      target: node.id,
      ...relationship,
      semanticsOrigin: relationship ? 'inferred' : undefined,
      ...horizontalAnchorsFor(place.doc.nodes.find((n) => n.id === sourceId)!, node),
    });
    state.apply(label, () => growToHold(addEdges(addNodes(place.doc, [node]), [edge]), [node.id]), {
      selection: { nodes: [node.id], edges: [] },
    });
    // Arrives as a suggestion taken does, and is brought into view like one (`useNamedInView`).
    useUiStore.getState().setSettleNodeIds([node.id]);
  },

  addInside(boundaryId, what, label) {
    const state = get();
    const boundary = state.document.nodes.find((n) => n.id === boundaryId);
    if (!boundary || boundary.type !== 'group' || !roomFor(1, 0)) return null;
    const { doc, made: node } = withInside(state.document, boundary, what);
    state.apply(label, () => doc, { selection: { nodes: [node.id], edges: [] } });
    // Brought into view like any new shape beside another (`useNamedInView`).
    useUiStore.getState().setSettleNodeIds([node.id]);
    return node;
  },

  addConsumer(sourceId) {
    get().addCompanion(sourceId, { type: 'service', serviceKind: 'worker' }, 'Add Consumer');
  },

  addSubscriber(topicId) {
    const source = get().document.nodes.find((n) => n.id === topicId);
    if (!source || categoryOf(source) !== 'topic') return;
    get().addCompanion(topicId, { type: 'queue', queueKind: 'queue' }, 'Add Subscriber');
  },

  addDataStore(serviceId) {
    const source = get().document.nodes.find((n) => n.id === serviceId);
    if (!source || !ownsData(source)) return;
    get().addCompanion(serviceId, { type: 'database', databaseKind: 'generic' }, 'Add Data Store');
  },

  addRoutedService(gatewayId) {
    const source = get().document.nodes.find((n) => n.id === gatewayId);
    if (!source || !routesToServices(source)) return;
    get().addCompanion(gatewayId, { type: 'service', serviceKind: 'api' }, 'Add Service');
  },

  setEdgeDeliveryAttempts(id, attempts) {
    const clamped = clamp(Math.round(attempts), 1, 50);
    get().apply('Set delivery attempts', (doc) => updateEdge(doc, id, { deliveryAttempts: clamped }), {
      coalesceKey: `delivery-attempts:${id}`,
    });
  },

  updateEdgeLabel(id, rawLabel) {
    // Held to what a load keeps (`parseDocument`), so a save never holds text the next open trims:
    // trimmed like the other connector texts, and none at all when nothing is left — an unlabeled
    // connector committed empty is the same connector, not one with a field that reads blank.
    noticeTruncation({ label: rawLabel });
    const label = cleanEdgeLabel(rawLabel);
    get().apply(
      'Label connector',
      (doc) => ((doc.edges.find((e) => e.id === id)?.label ?? undefined) === label ? doc : updateEdge(doc, id, { label })),
      { coalesceKey: `edge-label:${id}` },
    );
  },

  setEdgeSemantic(id, semantic) {
    if (!get().document.edges.some((e) => e.id === id)) return;
    // Only the relationship itself. The caption renders from `semantic` in the arrow's own
    // direction (`relationshipCaptionLabel`), so writing its words into `label` would only freeze
    // them: a stored "writes to" can't be told from one the user typed, and goes stale the moment
    // the connector is reversed. `label` stays the user's own text, which always wins.
    const patch: Partial<Omit<DraftEdge, 'id' | 'source' | 'target'>> = { semantic, semanticsOrigin: 'explicit' };
    get().apply('Set connector type', (doc) => updateEdge(doc, id, patch));
  },

  setEdgeCadence(id, cadence) {
    noticeTruncation({ cadence });
    const value = cadence?.slice(0, LIMITS.maxCadenceLength).trim() || undefined;
    get().apply('Set cadence', (doc) => updateEdge(doc, id, { cadence: value }), { coalesceKey: `edge-cadence:${id}` });
  },

  setEdgesPortal(ids, portal) {
    const wanted = new Set(ids);
    let changed = false;
    get().apply(portal ? 'Draw as portal' : 'Draw as line', (doc) => {
      const edges = doc.edges.map((edge) => {
        if (!wanted.has(edge.id) || Boolean(edge.portal) === portal) return edge;
        changed = true;
        if (portal) return { ...edge, portal: true };
        const { portal: _portal, ...line } = edge;
        return line;
      });
      return changed ? { ...doc, edges } : doc;
    });
    return changed;
  },

  showLineage(nodeId) {
    const { nodeIds, edgeIds } = lineageOf(get().document, nodeId);
    get().enterFocus(nodeIds, edgeIds);
  },

  askAbout(nodeId, ask) {
    const state = get();
    const { nodeIds, edgeIds, total } = reachScope(fileOf(state), state.path, nodeId, ask);
    // With nothing reached there is no answer to show: the shape alone, lit, would say nothing.
    if (total === 0 || nodeIds.length === 0) return false;
    state.enterFocus(nodeIds, edgeIds, { ask, nodeId });
    return true;
  },

  setEdgeCondition(id, condition) {
    noticeTruncation({ condition });
    const value = condition.slice(0, LIMITS.maxConditionLength).trim() || undefined;
    get().apply('Set condition', (doc) => updateEdge(doc, id, { condition: value }), {
      coalesceKey: `edge-condition:${id}`,
    });
  },

  setEdgeResponse(id, response) {
    noticeTruncation({ response });
    const value = response.slice(0, LIMITS.maxResponseLength).trim() || undefined;
    get().apply('Set response', (doc) => updateEdge(doc, id, { response: value }), {
      coalesceKey: `edge-response:${id}`,
    });
  },

  setEdgeHasResponse(id, hasResponse) {
    const state = get();
    const edge = state.document.edges.find((item) => item.id === id);
    if (!edge) return;
    if (hasResponse && edge.kind === 'async' && isServiceInteraction(state.document, edge)) return;
    // Already as asked: nothing to toggle. Left to run, it still recorded a step, and marked an
    // inferred connector explicit for a choice that changed nothing.
    if (hasResponse ? edge.hasResponse === true && Boolean(edge.response) : edge.hasResponse !== true) return;
    get().apply('Toggle response', (doc) =>
      updateEdge(doc, id, {
        hasResponse: hasResponse || undefined,
        // One click creates a useful editable reply, and undo removes both the line and its default.
        response: hasResponse && edge && !edge.response ? defaultResponseFor(edge) : edge?.response,
        semanticsOrigin: 'explicit',
      }),
    );
  },

  setEdgeRouteMode(id, mode) {
    get().apply(mode === 'direct' ? 'Use direct routing' : 'Use smart routing', (doc) =>
      updateEdge(doc, id, { routeMode: mode }),
    );
  },

  setEdgeWaypoints(id, waypoints) {
    get().apply(waypoints?.length ? 'Bend connector' : 'Reset route', (doc) => setEdgeWaypointsOp(doc, id, waypoints));
  },

  tidyConnections() {
    const state = get();
    // Deliberately the *only* thing this clears. An anchor is where the user
    // dragged a connector to attach, and `docs/reference/architecture.md` is explicit
    // that routing never moves one — so "Tidy connectors" stays safe to run
    // without first checking what it will do. Everything else Smart Routing
    // would tidy is derived per render and needs nothing persisted to undo.
    // Bends the user dragged in go too — they are the most manual routing there is. A caption spot
    // chosen along a line that is being redrawn goes with it.
    const manual = state.document.edges.filter((edge) => edge.routeMode || edge.waypoints);
    if (manual.length === 0) return;
    const ids = new Set(manual.map((edge) => edge.id));
    // One pass over the edges, not one `updateEdge` (and one new edges array) per manual connector.
    state.apply('Tidy connectors', (doc) => updateEdges(doc, ids, { routeMode: undefined, waypoints: undefined, captionAt: undefined }));
  },

  autoAttachEnds(ids, end) {
    get().apply(end === 'both' ? 'Auto attach' : end === 'source' ? 'Auto attach start' : 'Auto attach end', (doc) =>
      autoAttachEndsOp(doc, new Set(ids), end),
    );
  },

  pinEnds(ids, end) {
    get().apply('Pin ends', (doc) => {
      const byId = new Map(doc.nodes.map((node) => [node.id, node]));
      const pins = new Map<string, { source?: EdgeAnchor; target?: EdgeAnchor }>();
      for (const edge of doc.edges) {
        if (!ids.includes(edge.id)) continue;
        const source = byId.get(edge.source);
        const target = byId.get(edge.target);
        // Where the line is drawn now is where it stays: the end's side and its exact point on it.
        const drawn = source && target ? connectorRoutes(edge, doc, 'transient', byId)?.request : undefined;
        if (!source || !target || !drawn) continue;
        const pin: { source?: EdgeAnchor; target?: EdgeAnchor } = {};
        if (end !== 'target' && !edge.sourceAnchor) pin.source = anchorOnSide(rectOf(source), drawn.source.side, drawn.source);
        if (end !== 'source' && !edge.targetAnchor) pin.target = anchorOnSide(rectOf(target), drawn.target.side, drawn.target);
        if (pin.source || pin.target) pins.set(edge.id, pin);
      }
      return pinEndsOp(doc, pins);
    });
  },

  async planTidy(options = {}) {
    const before = get();
    if (interaction || editingLocked()) return null;
    const [{ runOffThread, cancelled }, { reuseOf }] = await Promise.all([import('../agent/offThread'), import('../agent/layoutPlan')]);
    const current = get();
    // The room, or what is selected in it, changed while the engine loaded: what was asked for is
    // no longer what is on screen, so nothing is offered rather than a cleanup of something else.
    if (current.document !== before.document || current.path !== before.path || current.selection !== before.selection || interaction) return null;
    const scope = current.selection.nodes.length > 0 ? [...current.selection.nodes] : undefined;
    const done = await runLayoutJob({ kind: 'tidy', doc: current.document, ...(scope ? { scope } : {}) }, options.signal, runOffThread, cancelled);
    if (done === null || done.kind !== 'tidy') return null;
    if (roomChanged(current)) return null;
    const result = done.result;
    const crowded = (left: number, unchecked: number) => ({ ...(left ? { captionsLeft: left } : {}), ...(unchecked ? { captionsUnchecked: unchecked } : {}) });
    if (result.kind === 'unchanged') return { nothing: true, stopped: result.partial, reads: result.reads, ...crowded(result.captionsLeft, result.captionsUnchecked) };
    const view = reuseOf(current.document, result.plan.view);
    if (view === current.document) return { nothing: true, stopped: result.plan.partial, reads: [], ...crowded(result.plan.captionsLeft, result.plan.captionsUnchecked) };
    return {
      path: current.path,
      base: current.document,
      view,
      moved: result.plan.moved,
      reattached: result.plan.reattached,
      ...(result.plan.captions ? { captions: result.plan.captions } : {}),
      ...(result.plan.captionLines ? { captionLines: result.plan.captionLines } : {}),
      ...(result.plan.captionShapes ? { captionShapes: result.plan.captionShapes } : {}),
      ...crowded(result.plan.captionsLeft, result.plan.captionsUnchecked),
      scoped: Boolean(scope),
      partial: result.plan.partial,
      sketches: inkOf(current.document).length,
      ...(result.plan.held ? { held: result.plan.held } : {}),
    };
  },

  async planArrange(selection = false, options = {}) {
    const before = get();
    if (selection && before.selection.nodes.length === 0) return null;
    if (interaction || editingLocked()) return null;
    const [{ runOffThread, cancelled }, { reuseOf }] = await Promise.all([import('../agent/offThread'), import('../agent/layoutPlan')]);
    const current = get();
    // As `planTidy`: what was asked about is no longer what is on screen.
    if (current.document !== before.document || current.path !== before.path || current.selection !== before.selection || interaction) return null;
    if (editingLocked()) return null;
    const done = await runLayoutJob(
      { kind: 'arrange', doc: current.document, ...(selection ? { selection: [...current.selection.nodes] } : {}), ...(options.preset ? { preset: options.preset } : {}) },
      options.signal,
      runOffThread,
      cancelled,
    );
    if (done === null || done.kind !== 'arrange') return null;
    if (roomChanged(current)) return null;
    const result = done.result;
    if (result.kind !== 'plan') return result.kind;
    const { plan } = result;
    const options2: ArrangePreview['options'] = {};
    for (const direction of ['right', 'down'] as const) {
      const view = plan.options[direction];
      if (view) options2[direction] = reuseOf(current.document, view);
    }
    return {
      path: current.path,
      base: current.document,
      options: options2,
      direction: plan.direction,
      suggested: plan.suggested,
      current: plan.current,
      scoped: plan.scoped,
      show: 'result',
      fixes: plan.fixes,
      partial: plan.partial,
      alternativeSkipped: plan.alternativeSkipped,
      sketches: inkOf(current.document).length,
      crossings: plan.crossings,
      ...(plan.held ? { held: plan.held } : {}),
      ...(plan.followed ? { followed: plan.followed } : {}),
    };
  },

  commitArrange(preview) {
    const state = get();
    const view = preview.options[preview.direction];
    if (interaction || !view || state.document !== preview.base || state.path !== preview.path) return false;
    state.apply(preview.scoped ? 'Arrange selection' : 'Arrange', () => view);
    return get().document !== preview.base;
  },

  commitTidy(preview) {
    const state = get();
    if (interaction || state.document !== preview.base || state.path !== preview.path) return false;
    state.apply('Tidy up', () => preview.view);
    return get().document !== preview.base;
  },

  commitCompose(preview) {
    const state = get();
    if (interaction || !preview.view || state.document !== preview.base || state.path !== preview.path) return false;
    if (!roomFor(preview.view.nodes.length - preview.base.nodes.length, preview.view.edges.length - preview.base.edges.length)) return false;
    const label = preview.as === 'replica' ? 'Add replica' : preview.as === 'standby' ? 'Add standby' : 'Add peer';
    const view = preview.view;
    // Nothing is left selected: what was composed is the thing to look at, whole, and a selected
    // shape's popover would open over the zone and the connectors just drawn beside it.
    state.apply(label, () => view, { selection: EMPTY_SELECTION });
    return get().document !== preview.base;
  },

  putInBoundary(ids, boundaryId) {
    const state = get();
    const boundary = state.document.nodes.find((node) => node.id === boundaryId);
    const members = outermostSelected(state.document.nodes, ids).map((node) => node.id);
    if (interaction || !boundary || boundary.type !== 'group' || refusedForLock(members)) return false;
    // A locked shape stays where it is, so it stays in what it stands in.
    const moving = members.filter((id) => !state.document.nodes.some((node) => node.id === id && node.held));
    if (!boundariesFor(state.document, moving).some((entry) => entry.boundary.id === boundaryId)) return false;
    // Put into a collapsed one they are out of sight at once: its card is what is left to look at.
    const shown = isFolded(boundary) ? [boundaryId] : moving;
    state.apply(`Put in ${displayNameFor(boundary).split('\n')[0]}`, (doc) => withOpen(doc, boundaryId, (open) => putInside(open, moving, boundaryId), cardSize), { selection: { nodes: shown, edges: [] } });
    useUiStore.getState().setSettleNodeIds(shown);
    return true;
  },

  takeOutOfBoundary(ids) {
    const state = get();
    const members = outermostSelected(state.document.nodes, ids);
    // Out of the one they share. Shapes from several are each somewhere else, and have no "out" in common.
    const from = members[0]?.parentId;
    if (interaction || !from || members.some((node) => node.parentId !== from) || refusedForLock(members.map((node) => node.id))) return false;
    const boundary = state.document.nodes.find((node) => node.id === from);
    if (!boundary) return false;
    const moving = members.filter((node) => !node.held).map((node) => node.id);
    state.apply(`Take out of ${displayNameFor(boundary).split('\n')[0]}`, (doc) => takeOut(doc, moving, from), { selection: { nodes: moving, edges: [] } });
    useUiStore.getState().setSettleNodeIds(moving);
    return true;
  },

  fitBoundaries(ids) {
    if (interaction || refusedForLock(ids)) return false;
    const before = get().document;
    get().apply('Fit to contents', (doc) => fitToContents(doc, ids, headerRoom));
    return get().document !== before;
  },

  collapseBoundaries(ids, collapsed) {
    if (interaction) return false;
    const { document } = get();
    const boundaries = document.nodes.filter((node) => ids.includes(node.id) && isFolded(node) !== collapsed);
    if (refusedForLock(boundaries.map((node) => node.id))) return false;
    const changing = boundaries.filter((node) => (collapsed ? canCollapse(document, node) : canExpand(node)));
    if (changing.length === 0) return false;
    const verb = collapsed ? 'Collapse' : 'Expand';
    const label = changing.length === 1 ? `${verb} ${displayNameFor(changing[0]!).split('\n')[0]}` : `${verb} ${changing.length} boundaries`;
    get().apply(
      label,
      (doc) => changing.reduce((next, { id }) => (collapsed ? collapseBoundary(next, id, cardSize(next, next.nodes.find((node) => node.id === id)!)) : openBoundary(next, id)), doc),
      { selection: { nodes: changing.map((node) => node.id), edges: [] } },
    );
    return get().document !== document;
  },

  classify(ids, dimension, value) {
    if (interaction) return false;
    const { document } = get();
    const chosen = document.nodes.filter((node) => ids.includes(node.id) && canClassify(node));
    const next = classify(document, chosen.map((node) => node.id), dimension, value ?? undefined);
    if (value !== null && chosen.some((node) => classIn(next.nodes[document.nodes.indexOf(node)]!, dimension) !== value)) {
      useUiStore.getState().notify(`Not classified: an element holds ${LIMITS.maxClassifications} classifications at most.`, 'error');
      return false;
    }
    if (next === document) return false;
    get().apply(value === null ? `Remove ${dimension}` : `Classify as ${value}`, () => next);
    return get().document !== document;
  },

  renameClassification(dimension, value, name) {
    return get().applyToFile(value === null ? 'Rename classification' : `Rename ${value}`, (file) => renameClass(file, dimension, value, name), undefined, AS_GIVEN);
  },

  removeClassification(dimension, value) {
    return get().applyToFile(`Remove ${value ?? dimension}`, (file) => removeClass(file, dimension, value), undefined, AS_GIVEN);
  },

  addDomainBeside(groupId) {
    const state = get();
    if (interaction) return false;
    const plan = planAnotherDomain(state.document, groupId);
    if ('refused' in plan) {
      useUiStore.getState().notify(plan.why, 'info');
      return false;
    }
    if (!roomFor(1, 0)) return false;
    const word = failureDomainNoun(state.document.nodes.find((node) => node.id === groupId)?.failureDomain ?? 'zone');
    state.apply(`Add another ${word}`, () => plan.document, { selection: { nodes: [plan.id], edges: [] } });
    return true;
  },

  findAndReplace(find, replace, options) {
    if (find.length === 0) return 0;
    let count = 0;
    // One file-wide step: `applyToFile` records the whole file and keeps the room on screen, so an
    // undo puts every room's text back at once rather than one room per step.
    // As given: every room was read and each label rewritten by what it says. Settled as well, a
    // drawing whose words did not match would be overwritten by one of its thing's that did.
    const changed = get().applyToFile(
      'Find and replace',
      (file) =>
        mapRooms(file, (graph) => {
          const result = replaceLabels(graph, find, replace, options);
          count += result.count;
          return result.doc;
        }),
      undefined,
      AS_GIVEN,
    );
    return changed ? count : 0;
  },

  convertBundleToJunction(edgeId) {
    const state = get();
    const plan = routingPlan(state.document.nodes, state.document.edges);
    const spine = plan.spineFor(edgeId);
    if (!spine) return;
    const memberIds = plan.membersOf(spine.id);
    const members = memberIds
      .map((id: string) => state.document.edges.find((e: DraftEdge) => e.id === id))
      .filter((e): e is DraftEdge => Boolean(e));
    if (members.length === 0) return;

    const hubId = spine.hub === 'source' ? members[0]!.source : members[0]!.target;
    const hub = state.document.nodes.find((n) => n.id === hubId);
    if (!hub) return;
    // The junction, and a trunk connector on top of the members it re-points.
    if (!roomFor(1, 1)) return;

    // Placed exactly where the trunk already meets the stem, so materializing
    // the Junction is visually a no-op — the user gets a handle on the point
    // they were already looking at, not a diagram that jumps.
    const hubRect = rectOf(hub);
    const trunk = trunkCoordinate(hubRect, spine);
    const anchor = spine.hub === 'source' ? members[0]!.sourceAnchor : members[0]!.targetAnchor;
    const offset = anchor?.offset ?? 0.5;
    const vertical = spine.hubSide === 'left' || spine.hubSide === 'right';
    const stemPoint = anchorPoint(hubRect, spine.hubSide, offset);
    const cross = vertical ? stemPoint.y : stemPoint.x;
    const size = defaultSizeFor('ellipse');
    const junction = createNode({
      type: 'ellipse',
      x: Math.round((vertical ? trunk : cross) - size.width / 2),
      y: Math.round((vertical ? cross : trunk) - size.height / 2),
      z: Math.max(hub.z, ...members.map((edge: DraftEdge) => {
        const far = state.document.nodes.find((n) => n.id === (spine.hub === 'source' ? edge.target : edge.source));
        return far?.z ?? 0;
      })),
    });

    // The compatibility gate that formed this bundle already guarantees every
    // member agrees on all of these, so the shared leg can carry them without
    // having to reconcile anything.
    const template = members[0]!;
    /** What every member says alike, which the leg they share may say too. */
    const agreed = <K extends 'delivery' | 'replicationMode' | 'proposed'>(field: K): Partial<Pick<DraftEdge, K>> => {
      const value = template[field];
      return value !== undefined && members.every((edge: DraftEdge) => edge[field] === value) ? ({ [field]: value } as Partial<Pick<DraftEdge, K>>) : {};
    };
    const shared: DraftEdge = {
      ...createEdge({
        source: spine.hub === 'source' ? hubId : junction.id,
        target: spine.hub === 'source' ? junction.id : hubId,
        semantic: template.semantic,
        kind: template.kind,
        directed: template.directed,
        async: template.async,
        hasResponse: template.hasResponse,
        accent: template.accent,
        semanticsOrigin: template.semanticsOrigin,
        // The hub end keeps exactly the anchor the members already used; the
        // Junction end gets none — it only has four handles, all at a side's
        // midpoint, so a 0.25/0.75 offset would be meaningless there.
        sourceAnchor: spine.hub === 'source' ? template.sourceAnchor : undefined,
        targetAnchor: spine.hub === 'source' ? undefined : template.targetAnchor,
      }),
      // A queue's guarantee is read on the connector that leaves the queue, which is now this one.
      ...agreed('delivery'),
      ...agreed('replicationMode'),
      ...agreed('proposed'),
    };

    // Everything that belongs to one specific relationship — its label, its condition, how often it
    // runs, its attachments and evidence — stays with that member's own leg, never the shared one.
    const legs = members.map((edge: DraftEdge) => legOf(edge, spine.hub === 'source' ? { source: junction.id } : { target: junction.id }));

    // One entry, exactly like `insertWorkerOnEdge` — undo restores the bundle
    // in a single step rather than unpicking six separate edits.
    // Each member's flow steps are spliced onto its new path — through the shared trunk and
    // then its own leg, in travel order — before the member goes, same as `insertWorkerOnEdge`;
    // `removeElements` alone would prune those steps and the flow would silently lose beats.
    state.apply(
      'Convert to junction',
      (doc) => {
        let next = addEdges(addNodes(doc, [junction]), [shared, ...legs]);
        members.forEach((member: DraftEdge, index: number) => {
          const leg = legs[index]!.id;
          next = spliceEdgeInFlows(next, member.id, spine.hub === 'source' ? [shared.id, leg] : [leg, shared.id]);
          // A point about one relationship follows it onto its own leg, the one that keeps its
          // label and attachments; `removeElements` alone would prune it with the member.
          next = retargetOpenPoints(next, { kind: 'edge', id: member.id }, { kind: 'edge', id: leg });
          // And so does what undoes it, which would otherwise go with the member.
          next = retargetCompensations(next, member.id, leg);
        });
        return removeElements(next, [], memberIds);
      },
      { selection: { nodes: [junction.id], edges: [] } },
    );
  },

  setEdgeInteractionMode(id, mode) {
    const edge = get().document.edges.find((item) => item.id === id);
    if (!edge) return;
    get().apply('Set interaction mode', (doc) => updateEdge(doc, id, {
      kind: mode === 'async' ? 'async' : undefined,
      hasResponse: mode === 'async' ? undefined : edge.hasResponse,
      semanticsOrigin: 'explicit',
    }));
  },

  toggleEdgeAsync(id) {
    const state = get();
    const edge = state.document.edges.find((e) => e.id === id);
    if (!edge) return;
    if (isServiceInteraction(state.document, edge)) {
      state.setEdgeInteractionMode(id, edge.kind === 'async' ? 'sync' : 'async');
      return;
    }
    state.apply('Toggle async', (doc) => updateEdge(doc, id, { async: edge.async ? undefined : true }));
  },

  setEdgeKind(id, kind) {
    const state = get();
    const edge = state.document.edges.find((e) => e.id === id);
    if (!edge) return;
    const patch: Partial<Omit<DraftEdge, 'id' | 'source' | 'target'>> = { kind, semanticsOrigin: 'explicit' };
    // A fill-in-the-blank default, same discipline as semantic→label: choosing
    // the 'async' kind gives the connector its dashed line via the existing
    // `async` flag, but never fights the user afterward if they turn it back
    // off independently, and never touches it for any other kind.
    if (kind === 'async' && !edge.async) patch.async = true;
    state.apply('Set connector kind', (doc) => updateEdge(doc, id, patch));
  },

  commitPositions(positions) {
    get().apply('Move', (doc) => moveNodes(doc, positions));
  },

  linkJunctions(ids, into) {
    let link: string | null = null;
    // Junctions only, here and in the three actions below: nothing a part's drawings share.
    const changed = get().applyToFile(
      ids.length > 1 ? 'Link junctions' : 'Link junction',
      (file) => {
        const result = linkJunctionsIn(file, ids, into);
        link = result.link;
        return result.file;
      },
      undefined,
      AS_GIVEN,
    );
    return changed ? link : null;
  },

  unlinkJunctions(ids) {
    return get().applyToFile(ids.length > 1 ? 'Unlink junctions' : 'Unlink junction', (file) => unlinkJunctionsIn(file, ids), undefined, AS_GIVEN);
  },

  renameJunctionGroup(link, label) {
    return get().applyToFile('Rename junction group', (file) => renameJunctionGroupIn(file, link, label), undefined, AS_GIVEN);
  },

  addJunctionCounterpart(sourceId, center) {
    // `applyToFile` refuses only a read-only diagram, on purpose (see there); a counterpart is an
    // edit like any other, and none is taken under the history lens or while a flow is traced.
    if (editingLocked()) return null;
    if (!roomFor(1, 0)) return null;
    const state = get();
    let made: DraftNode | null = null;
    const changed = state.applyToFile('Add linked junction', (file) => {
      // The source first: one that had no group yet starts it, and takes the next free letter.
      const linked = linkJunctionsIn(file, [sourceId]);
      const source = junctionOf(linked.file, sourceId)?.node;
      if (!source?.link) return file;
      const room = viewOf(linked.file, state.path);
      if (!room) return file;
      const node = createNode({
        type: 'ellipse',
        x: Math.round(center.x - source.width / 2),
        y: Math.round(center.y - source.height / 2),
        width: source.width,
        height: source.height,
        text: source.text ?? '',
        link: source.link,
        ...(source.accent !== undefined ? { accent: source.accent } : {}),
      });
      made = node;
      return embed(linked.file, state.path, reconcileMembershipOp(addNodes(room, [node]), [node.id]));
    }, undefined, AS_GIVEN);
    const node = made as DraftNode | null;
    if (!changed || !node) return null;
    // Selected where it landed, like any shape just made — `applyToFile` keeps the old selection.
    if (get().document.nodes.some((other) => other.id === node.id)) set({ selection: { nodes: [node.id], edges: [] } });
    return node;
  },

  // The five actions on a part drawn in more than one view. Each writes the file itself, so each
  // asks what `apply` asks before it does (`editingLocked`): under the history lens an edit would
  // land on the live diagram hidden behind it. And each means exactly what it wrote (`AS_GIVEN`):
  // settled again, the drawings it left alone on purpose would be read as edits to carry.
  drawAgain(sourceId, at) {
    if (editingLocked()) return null;
    const state = get();
    let made: string | null = null;
    const changed = state.applyToFile(
      'Draw in another view',
      (file) => {
        const drawn = drawAgainIn(file, sourceId, state.path, { x: Math.round(at.x), y: Math.round(at.y) });
        if (!drawn) return file;
        made = drawn.id;
        // Put down on a boundary it belongs to it, as a shape dropped there does.
        const room = viewOf(drawn.file, state.path);
        return room ? embed(drawn.file, state.path, reconcileMembershipOp(room, [drawn.id])) : drawn.file;
      },
      undefined,
      AS_GIVEN,
    );
    const id = made as string | null;
    if (!changed || !id) return null;
    // Selected where it landed, like any shape just made — `applyToFile` keeps the old selection.
    if (get().document.nodes.some((node) => node.id === id)) set({ selection: { nodes: [id], edges: [] } });
    return id;
  },

  separateDrawing(id) {
    if (editingLocked()) return false;
    return get().applyToFile('Make its own thing', (file) => separate(file, id), undefined, AS_GIVEN);
  },

  applySharedEverywhere(id, fields) {
    if (editingLocked()) return false;
    return get().applyToFile(
      fields?.every((field) => field === 'text' || field === 'textOrigin') ? 'Use name everywhere' : 'Use everywhere',
      (file) => fittedGroup(file, applyEverywhere(file, id, fields), appearanceIndex(file).byId.get(id)?.node.same),
      undefined,
      AS_GIVEN,
    );
  },

  keepNameHere(id) {
    if (editingLocked()) return false;
    return get().applyToFile('Keep name here', (file) => keepNameHereIn(file, id), undefined, AS_GIVEN);
  },

  shareNameHere(id) {
    if (editingLocked()) return false;
    return get().applyToFile(
      'Use shared name',
      (file) => fittedGroup(file, shareNameHereIn(file, id), appearanceIndex(file).byId.get(id)?.node.same),
      undefined,
      AS_GIVEN,
    );
  },

  holdSelection(held) {
    return get().holdNodes(get().selection.nodes, held);
  },

  holdNodes(named, held) {
    const { apply } = get();
    const ids = new Set(named);
    if (ids.size === 0) return false;
    let changed = false;
    const many = get().document.nodes.filter((node) => ids.has(node.id) && Boolean(node.held) !== held).length > 1;
    apply(held ? (many ? 'Lock positions' : 'Lock position') : many ? 'Unlock positions' : 'Unlock position', (doc) => {
      const nodes = doc.nodes.map((node) => {
        if (!ids.has(node.id) || Boolean(node.held) === held) return node;
        changed = true;
        if (held) return { ...node, held: true };
        const { held: _held, ...free } = node;
        return free;
      });
      return changed ? { ...doc, nodes } : doc;
    });
    return changed;
  },

  pushRoom(base, push) {
    get().apply('Make room', () => makeRoomOp(base, push));
  },

  commitMove(positions, movedIds) {
    get().apply('Move', (doc) => growToHold(settleMove(doc, moveNodes(doc, positions), movedIds), movedIds));
  },

  resizeNode(id, box) {
    if (refusedForLock([id])) return;
    get().apply('Resize', (doc) => {
      // A sequence can be given room, never less than it needs: its text does not shrink to fit.
      const node = doc.nodes.find((candidate) => candidate.id === id);
      const floor = node?.type === 'sequence' ? naturalSequenceSizeFor(node, sizingContext()) : null;
      const held = floor ? { ...box, width: Math.max(box.width, floor.width), height: Math.max(box.height, floor.height) } : box;
      return reconcileAfterResize(updateNode(doc, id, held), id);
    });
  },

  fitSelectedLabels() {
    const ids = get().selection.nodes;
    if (ids.length === 0 || editingLocked() || refusedForLock(ids)) return;
    const before = get().document;
    get().apply('Fit shapes to text', (doc) => ids.reduce((next, id) => growArchitectureToFit(next, id), doc));
    // Asked for by name, it says so when there was nothing to do: silence reads as a command that is broken.
    if (get().document === before) useUiStore.getState().notify(ids.length === 1 ? 'This shape already shows all its words.' : 'These shapes already show all their words.');
  },

  nudgeSelection(dx, dy, ids) {
    const state = get();
    const nudged = ids ?? state.selection.nodes;
    if (nudged.length === 0 || refusedForLock(nudged)) return;
    const byId = nodeIndex(state.document.nodes);
    const positions = new Map(
      nudged
        .map((id) => byId.get(id))
        .filter((node) => node !== undefined)
        .map((node) => [node.id, { x: node.x + dx, y: node.y + dy }] as const),
    );
    // Keyed on *which* nodes: nudging one selection and then another within the coalesce window
    // are two separate moves, and must undo separately.
    // Membership follows, the way it does for a drag (`commitMove`): nudged out of a boundary, a
    // shape leaves it — otherwise it stayed a member from across the canvas, carried by the
    // boundary's next drag and deleted with it.
    state.apply('Nudge', (doc) => settleMove(doc, carryDescendants(doc, moveNodes(doc, positions), positions.keys()), positions.keys()), {
      coalesceKey: `nudge:${[...positions.keys()].sort().join(',')}`,
    });
  },

  deleteSelection() {
    const { selection, apply } = get();
    const ink = useUiStore.getState().inkSelection;
    if (selection.nodes.length === 0 && selection.edges.length === 0 && ink.length === 0) return;
    const onlyInk = selection.nodes.length === 0 && selection.edges.length === 0;
    apply(onlyInk ? (ink.length === 1 ? 'Erase stroke' : 'Erase strokes') : 'Delete', (doc) => removeInk(removeElements(doc, selection.nodes, selection.edges), ink), {
      selection: EMPTY_SELECTION,
      handsOver: true,
    });
    if (ink.length > 0) useUiStore.getState().setInkSelection([]);
  },

  convertSelection(type) {
    const { selection, apply, document } = get();
    const ids = selection.nodes.filter((id) => {
      const node = document.nodes.find((n) => n.id === id);
      return node !== undefined && node.type !== type && isConvertibleType(node.type);
    });
    if (ids.length === 0) return;
    apply(`Turn into ${CONVERTIBLE_TYPE_NAMES[type]}`, (doc) =>
      ids.reduce((next, id) => {
        const converted = onItsLevel(growArchitectureToFit(convertNodeType(next, id, type), id), next.nodes.find((n) => n.id === id));
        // The shape's category changed, so every connector whose meaning was inferred is inferred
        // again — exactly what a kind change does. A relationship the person chose stays.
        return reinferIncidentEdges(converted, id, next);
      }, doc),
    );
  },

  deleteSelectionKeepingLines() {
    const { selection, apply, document } = get();
    if (selection.nodes.length === 0 && selection.edges.length === 0) return;
    // Connectors picked alongside the shapes go first: a connector the person chose to delete is
    // not one to join through.
    const withoutEdges = removeElements(document, [], selection.edges);
    const attempt = bridgeThrough(withoutEdges, selection.nodes);
    if ('problem' in attempt) {
      const plain = `${plainShortcut('Backspace')} deletes without joining.`;
      useUiStore.getState().notify(
        attempt.problem === 'attachments'
          ? `A connector holds ${LIMITS.maxAttachmentsPerEdge} notes and code cards, so these lines can't be joined into one. ${plain}`
          : `${plainShortcut('Alt Backspace')} joins up shapes with one way in or one way out. ${plain}`,
      );
      return;
    }
    apply('Delete', (doc) => removeAndBridge(removeElements(doc, [], selection.edges), selection.nodes)?.doc ?? doc, {
      selection: EMPTY_SELECTION,
      handsOver: true,
    });
  },

  duplicateSelection() {
    const state = get();
    const strokes = chosenInk(state.document);
    if (state.selection.nodes.length === 0) {
      // Chosen sketch strokes duplicate beside themselves, like shapes do.
      if (strokes.length === 0) return;
      const copies = reissueInk(strokes, 24, 24);
      if (totals(fileOf(state)).ink + copies.length > LIMITS.maxInkStrokes) return;
      state.apply('Duplicate sketch', (doc) => addInk(doc, copies), { selection: EMPTY_SELECTION });
      useUiStore.getState().setInkSelection(copies.map((stroke) => stroke.id));
      return;
    }
    const fragment = withChosenInk(extractFragment(state.document, state.selection.nodes), strokes);
    const result = pasteFragment(state.document, fragment, besideTwins(state.document, shownNodes(fragment.nodes), { x: 24, y: 24 }, 24), { ...totals(fileOf(state)), depth: state.path.length });
    if (result.nodeIds.length === 0) {
      notifyNothingAdded(result.tooDeep);
      return;
    }
    state.apply('Duplicate', () => result.doc, {
      selection: { nodes: result.nodeIds, edges: result.edgeIds },
    });
    useUiStore.getState().setInkSelection(result.inkIds);
    if (result.truncated) {
      useUiStore.getState().notify(result.tooDeep
          ? 'Duplicated the first part — the rest holds shapes nested deeper than a canvas goes.'
          : 'Duplicated the first part — the rest would make this diagram too large.');
    }
  },

  copySelection() {
    const state = get();
    const strokes = chosenInk(state.document);
    if (state.selection.nodes.length === 0 && strokes.length > 0) {
      const fragment = { nodes: [], edges: [], ink: strokes };
      const text = encodeClipboard(fragment);
      lastSystemClipboardText = text;
      cutFrom = null;
      set({ clipboard: fragment, pasteRepeat: 0 });
      void writeSystemClipboard(text);
      return text;
    }
    if (state.selection.nodes.length === 0) {
      // A connector can't be pasted without the shapes at its ends. Said, rather than leaving an
      // older copy on the clipboard for the next paste to drop in unexpectedly.
      if (state.selection.edges.length > 0) useUiStore.getState().notify(CONNECTORS_NEED_SHAPES);
      return null;
    }
    const fragment = withChosenInk(extractFragment(state.document, state.selection.nodes), strokes);
    const text = encodeClipboard(fragment);
    // Remembered so the paste of this very text keeps the in-memory fragment: decoding it back
    // (`applyExternalClipboardText`) drops a `parentId` whose boundary wasn't copied.
    lastSystemClipboardText = text;
    // A copy, whatever was cut before it: pasted, its shapes are new things (`movedThings`).
    cutFrom = null;
    set({ clipboard: fragment, pasteRepeat: 0 });
    void writeSystemClipboard(text);
    return text;
  },

  cutSelection() {
    // Nothing is cut from a diagram that takes no edits, and nothing is put on the clipboard as if
    // it had been: a cut that only copied left the person thinking the shapes were gone.
    if (editingLocked()) return null;
    const state = get();
    const { selection } = state;
    const strokes = chosenInk(state.document);
    if (selection.nodes.length === 0 && selection.edges.length === 0) {
      if (strokes.length === 0) return null;
      const text = get().copySelection();
      state.apply('Cut sketch', (doc) => removeInk(doc, strokes.map((stroke) => stroke.id)), { selection: EMPTY_SELECTION });
      useUiStore.getState().setInkSelection([]);
      return text;
    }
    // Only a node-bearing selection has a meaningful, self-contained
    // fragment to put on the clipboard — an edge-only cut, like an
    // edge-only copy, just removes what's selected. See `copySelection`.
    let text: string | null = null;
    if (selection.nodes.length === 0) useUiStore.getState().notify(`Deleted — ${CONNECTORS_NEED_SHAPES.charAt(0).toLowerCase()}${CONNECTORS_NEED_SHAPES.slice(1)}`);
    if (selection.nodes.length > 0) {
      const fragment = withChosenInk(extractFragment(state.document, selection.nodes), strokes);
      text = encodeClipboard(fragment);
      lastSystemClipboardText = text;
      set({ clipboard: fragment, pasteRepeat: 0 });
      // Cut, and from this diagram: the one clipboard whose paste is a move (`movedThings`).
      cutFrom = { fragment, documentId: fileOf(state).metadata.id };
      void writeSystemClipboard(text);
    }
    state.apply('Cut', (doc) => removeInk(removeElements(doc, selection.nodes, selection.edges), strokes.map((stroke) => stroke.id)), {
      selection: EMPTY_SELECTION,
    });
    if (strokes.length > 0) useUiStore.getState().setInkSelection([]);
    return text;
  },

  paste(targetCenter, options) {
    const state = get();
    const fragment = state.clipboard;
    if (!fragment || (fragment.nodes.length === 0 && !fragment.ink?.length)) return;
    if (fragment.nodes.length === 0 && !canKeepSketches(state)) return;
    const inkBox = fragment.ink?.length ? inkUnionBounds(fragment.ink) : null;
    // Aimed by what is seen of it: a collapsed boundary is copied whole and lands as its card.
    const seen = shownNodes(fragment.nodes);
    const bounds = boundsOf([...seen, ...(inkBox ? [inkBox] : [])]);
    const fragmentCenter = bounds ? centerOf(bounds) : { x: 0, y: 0 };
    const target = targetCenter ?? { x: fragmentCenter.x + 32, y: fragmentCenter.y + 32 };
    // Consecutive pastes of the same clipboard content step diagonally so they don't perfectly
    // overlap; a fresh copy/cut resets the count. `exact` (a right-click "Paste" at a captured
    // point) opts out — that gesture means "land exactly here," not "here, plus whatever drift an
    // unrelated earlier paste happened to leave behind."
    // Staggering is for pasting again *in the same place*. Pasted somewhere new, the copy lands on the
    // pointer — carrying the count over put the sixth paste ~100px from wherever it was aimed.
    const samePlace = lastPasteTarget !== null && Math.hypot(target.x - lastPasteTarget.x, target.y - lastPasteTarget.y) < PASTE_STAGGER_STEP / 2;
    const repeat = samePlace ? state.pasteRepeat : 0;
    lastPasteTarget = target;
    const aimed = { x: target.x - fragmentCenter.x, y: target.y - fragmentCenter.y };
    const offset = options?.exact ? aimed : besideTwins(state.document, seen, stepped(aimed, repeat * PASTE_STAGGER_STEP), PASTE_STAGGER_STEP);
    // A part that was cut is the same part where it is put down; one that was copied is a new one.
    const moved = movedThings(state, fragment);
    const sets = movedSets(state, fragment);
    const links = movedLinks(state, fragment);
    const result = pasteFragment(
      state.document,
      fragment,
      offset,
      { ...totals(fileOf(state)), depth: state.path.length },
      moved || sets || links ? { ...(moved ? { keepSame: moved } : {}), ...(sets ? { keepSets: sets } : {}), ...(links ? { keepLinks: links } : {}) } : undefined,
    );
    if (fragment.nodes.length === 0) {
      if (result.inkIds.length === 0) {
        useUiStore.getState().notify('This canvas holds as many sketch strokes as it can.', 'error');
        return;
      }
      state.apply('Paste sketch', () => result.doc, { selection: EMPTY_SELECTION });
    } else if (result.nodeIds.length === 0) {
      notifyNothingAdded(result.tooDeep);
      return;
    } else {
      // Pasted onto a boundary, the copy joins it, as a shape dropped there does.
      const homed = reconcileMembershipOp(result.doc, result.nodeIds);
      state.apply('Paste', () => homed, { selection: { nodes: result.nodeIds, edges: result.edgeIds } });
      if (moved || sets || links) movedByPaste = { fragment, ids: result.nodeIds };
    }
    useUiStore.getState().setInkSelection(result.inkIds);
    set({ pasteRepeat: repeat + 1 });
    if (result.truncated) {
      useUiStore.getState().notify(result.tooDeep
          ? 'Pasted the first part — the rest holds shapes nested deeper than a canvas goes.'
          : 'Pasted the first part — the rest would make this diagram too large.');
    }
  },

  applyExternalClipboardText(text) {
    if (!text) return false;
    // Our own copy comes straight back on the next paste: it has already been decoded and validated,
    // so a large one isn't parsed again on every ⌘V.
    if (text === lastSystemClipboardText && get().clipboard) return true;
    const fragment = decodeClipboard(text);
    if (!fragment || (fragment.nodes.length === 0 && !fragment.ink?.length)) return false;
    // A repeat paste of unchanged text is still a real paste (still returns `true`) — this
    // dedup guard only decides whether to re-`set` identical content and reset the stagger.
    if (text !== lastSystemClipboardText) {
      lastSystemClipboardText = text;
      // Decoded from text, so from another tab, another app or another time: a copy.
      cutFrom = null;
      set({ clipboard: fragment, pasteRepeat: 0 });
    }
    return true;
  },

  align(edge) {
    const { selection, document, apply } = get();
    // The outermost shapes only: ⌘A or a marquee also selects a boundary's contents, and lining
    // those up on their own pulled them out of the boundary and onto each other. They travel with
    // it instead (`carryDescendants`). See `nudgeSelection` on why membership follows.
    const chosen = outermostSelected(document.nodes, selection.nodes);
    const ids = chosen.map((node) => node.id);
    if (refusedForLock(ids)) return;
    // Locked shapes are what the others line up against. Two of them on different lines leave no
    // line to move anything to, and saying so beats a command that quietly does nothing.
    if (!editingLocked() && alignConflict(chosen, edge)) {
      sayPositionLocked(chosen.filter((node) => node.held).map((node) => node.id), 'The locked shapes are on different lines, so nothing was aligned.');
      return;
    }
    apply('Align', (doc) => settleMove(doc, carryDescendants(doc, alignNodes(doc, ids, edge), ids), ids));
  },

  distribute(axis) {
    const { selection, document, apply } = get();
    const chosen = outermostSelected(document.nodes, selection.nodes);
    const ids = chosen.map((node) => node.id);
    if (refusedForLock(ids)) return;
    if (!editingLocked() && distributeBlocked(chosen, axis)) {
      sayPositionLocked(chosen.filter((node) => node.held).map((node) => node.id), 'Not enough room between the locked shapes to space the others evenly.');
      return;
    }
    apply('Distribute', (doc) => settleMove(doc, carryDescendants(doc, distributeNodes(doc, ids, axis), ids), ids));
  },

  matchSize(dimension) {
    const { selection, document, apply } = get();
    const ids = outermostSelected(document.nodes, selection.nodes).map((node) => node.id);
    if (refusedForLock(ids)) return;
    // Each resized shape settles its membership as a hand resize does: a boundary that grew may now
    // hold shapes it covers, and a shape that grew out of one leaves it.
    apply(dimension === 'width' ? 'Same width' : 'Same height', (doc) => {
      const matched = matchNodeSizes(doc, ids, dimension);
      return matched === doc ? doc : ids.reduce((next, id) => reconcileAfterResize(next, id), matched);
    });
  },

  straighten() {
    if (interaction) return false;
    const { selection, apply } = get();
    const chosen = selection.nodes.length > 0 ? new Set(selection.nodes) : undefined;
    let moved = false;
    apply('Straighten', (doc) => {
      // A held shape is never nudged, selected or not.
      const fixed = fixedIds(doc.nodes);
      const movable = fixed.size > 0 ? new Set([...(chosen ?? doc.nodes.map((node) => node.id))].filter((id) => !fixed.has(id))) : chosen;
      const drawn = drawnForLayout(doc);
      const next = laidOut(doc, drawn, straightenConnectors(drawn, movable));
      moved = next !== doc;
      return next;
    });
    return moved;
  },

  groupSelection(as = {}) {
    const state = get();
    const byId = new Map(state.document.nodes.map((n) => [n.id, n] as const));
    // Only the outermost selected nodes move into the new boundary. A marquee that also caught
    // a selected boundary's own children must not pull them out of it and leave it empty.
    // One is enough: wrapping a single shape (or a boundary) in a boundary is a way to start one.
    const members = outermostSelected(state.document.nodes, state.selection.nodes);
    if (members.length < 1) return;
    // Past the cap the boundary would be the node a reload drops, leaving its children orphaned.
    if (!roomFor(1, 0)) return;
    // Grouping inside an existing boundary keeps the new one nested there, so dragging or
    // deleting that outer boundary still carries everything it held. Members from different
    // boundaries group inside the innermost boundary they all share — not at the top level, which
    // pulled every one of them out of the architecture they were drawn in.
    const ancestry = (node: DraftNode): string[] => {
      const chain: string[] = [];
      for (let p = node.parentId ? byId.get(node.parentId) : undefined; p && !chain.includes(p.id); p = p.parentId ? byId.get(p.parentId) : undefined) {
        chain.push(p.id);
      }
      return chain;
    };
    const chains = members.map(ancestry);
    const sharedParent = chains[0]!.find((id) => chains.every((chain) => chain.includes(id)));
    // A member that sat in a boundary the new one doesn't live in is taken out of it. The new
    // boundary stacks above that one, so the two never tie on z and leave which draws — and takes
    // clicks — on top to the order they happen to be stored in.
    const leftBehind = [...new Set(members.map((n) => n.parentId).filter((id): id is string => id !== undefined && id !== sharedParent))];

    // The room every Boundary keeps, so one made round shapes is no tighter than one they were put into.
    const bounds = boundsOf(members)!;
    const minX = bounds.x - BOUNDARY_PAD;
    const minY = bounds.y - boundaryHeaderRoom({ boundaryPreset: as.boundaryPreset ?? 'boundary' });
    const maxX = bounds.x + bounds.width + BOUNDARY_PAD;
    const maxY = bounds.y + bounds.height + BOUNDARY_PAD;
    const accent = defaultBoundaryAccent(as.boundaryPreset);
    const minZ = Math.min(...members.map((n) => n.z));

    const boundary = createNode({
      type: 'group',
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
      // Boundaries stack among themselves by z (see `projection.ts`), so a nested one must sit
      // above the boundary it lives in or it would render — and hit-test — underneath it.
      z: Math.max(
        sharedParent ? Math.max(minZ - 1, (byId.get(sharedParent)?.z ?? 0) + 1) : minZ - 1,
        ...leftBehind.map((id) => (byId.get(id)?.z ?? 0) + 1),
      ),
      text: as.text ?? 'Boundary',
      ...(as.boundaryPreset ? { boundaryPreset: as.boundaryPreset } : {}),
      ...(as.failureDomain ? { failureDomain: as.failureDomain } : {}),
      ...(accent ? { accent } : {}),
      ...(sharedParent ? { parentId: sharedParent } : {}),
    });

    // Boundaries nest only so far (`LIMITS.maxGroupDepth`): past it the next open would repair the
    // grouping away, and in a live session the owner's nesting was silently undone. Said, like the cap above.
    const memberIds = members.map((n) => n.id);
    if (!fitsGroupDepth(addNodes(state.document, [boundary]), memberIds, boundary.id)) {
      useUiStore.getState().notify(`Nothing grouped — boundaries can be nested ${LIMITS.maxGroupDepth} levels deep at most.`, 'error');
      return;
    }
    // The Boundary round it held the same shapes with the same air, so the new one's edges would lie on its own.
    state.apply(
      'Group',
      (doc) => growToHold(setParent(addNodes(doc, [boundary]), memberIds, boundary.id), [boundary.id], true),
      { selection: { nodes: [boundary.id], edges: [] } },
    );
    if (leftBehind.length > 0) {
      const names = leftBehind.map((id) => `“${byId.get(id)?.text || 'Boundary'}”`).join(', ');
      useUiStore.getState().notify(`Grouped — the selected shapes left ${names}. ⌘Z puts them back.`);
    }
  },

  ungroupSelection() {
    const state = get();
    const boundaries = state.document.nodes.filter(
      (n) => n.type === 'group' && state.selection.nodes.includes(n.id),
    );
    if (boundaries.length === 0) return;
    const boundaryIds = new Set(boundaries.map((b) => b.id));
    const byId = new Map(state.document.nodes.map((n) => [n.id, n] as const));
    // Children move up to the nearest ancestor that survives the ungroup — not to the top
    // level, which would also pull them out of any boundary the ungrouped one sat inside.
    const survivingParentOf = (id: string | undefined): string | undefined => {
      let current = id;
      while (current && boundaryIds.has(current)) current = byId.get(current)?.parentId;
      return current;
    };
    const children = state.document.nodes.filter((n) => n.parentId && boundaryIds.has(n.parentId));

    state.apply(
      'Ungroup',
      (doc) => {
        // What a collapsed one holds comes back into sight, so it is given its room first.
        let detached = boundaries.reduce((next, boundary) => openBoundary(next, boundary.id), doc);
        for (const child of children) detached = setParent(detached, [child.id], survivingParentOf(child.parentId));
        // Remove only the boundary; `removeElements` would take the contents too — but that also
        // means skipping its cascade, so it is repeated here: connectors drawn to the boundary
        // itself, the compensating actions linked to those (left behind, one was linked to nothing,
        // drawn nowhere and out of reach, and came back unlinked on the next open), and flow steps
        // that spotlit it or walked those connectors.
        const removedEdgeIds = new Set(detached.edges.filter((e) => boundaryIds.has(e.source) || boundaryIds.has(e.target)).map((e) => e.id));
        for (const edge of detached.edges) if (edge.compensationFor && removedEdgeIds.has(edge.compensationFor)) removedEdgeIds.add(edge.id);
        const edges = detached.edges.filter((e) => !removedEdgeIds.has(e.id));
        // A point about the boundary itself was about its scope, not its members — it goes with the
        // boundary rather than being spread over the children; one about a member is untouched.
        return pruneOpenPoints(
          pruneFlowSteps(
            { ...detached, nodes: detached.nodes.filter((n) => !boundaryIds.has(n.id)), edges },
            removedEdgeIds,
            boundaryIds,
          ),
          boundaryIds,
          removedEdgeIds,
        );
      },
      // A nested boundary ungrouped in the same pass is gone, so it can't stay selected.
      { selection: { nodes: children.filter((child) => !boundaryIds.has(child.id)).map((child) => child.id), edges: [] } },
    );
  },

  attachToNode(hostId, attachment, insertIndex) {
    get().apply('Attach', (doc) => attachToNodeOp(doc, hostId, attachment, insertIndex));
  },

  attachExistingNode(nodeId, hostId) {
    const state = get();
    const node = state.document.nodes.find((n) => n.id === nodeId);
    const host = state.document.nodes.find((n) => n.id === hostId);
    // The node is deleted in the same step, so anything the attachment can't carry is refused
    // up front: a full host, or a card with attachments of its own.
    if (!node || !host || !hasAttachmentRoom(host, 'node') || node.attachments?.length) return null;
    // Callers only invoke this for a node whose type is already attachable
    // (checked against ATTACHABLE_TYPES before the drag is even armed).
    const attachment = createAttachment({
      type: node.type as AttachableType,
      text: node.text,
      accent: node.accent,
      noteKind: node.noteKind,
      language: node.language,
      code: node.code,
      width: node.width,
      height: node.height,
    });
    state.apply(
      'Attach',
      (doc) => attachToNodeOp(removeElements(doc, [nodeId]), hostId, attachment),
      { selection: EMPTY_SELECTION },
    );
    return attachment.id;
  },

  detachAttachment(hostId, attachmentId) {
    const state = get();
    if (!roomFor(1, 0)) return;
    const result = detachFromNode(state.document, hostId, attachmentId);
    if (!result.extractedNode) return;
    state.apply('Detach', () => result.doc, {
      selection: { nodes: [result.extractedNode!.id], edges: [] },
    });
  },

  updateAttachment(hostId, attachmentId, patch) {
    noticeTruncation(patch);
    get().apply('Edit attachment', (doc) => updateAttachmentOp(doc, hostId, attachmentId, patch));
  },

  removeAttachment(hostId, attachmentId) {
    get().apply('Remove attachment', (doc) => removeAttachmentOp(doc, hostId, attachmentId));
  },

  reorderAttachment(hostId, attachmentId, direction) {
    get().apply('Reorder attachment', (doc) => reorderAttachmentOp(doc, hostId, attachmentId, direction));
  },

  attachToEdge(edgeId, attachment) {
    get().apply('Attach', (doc) => attachToEdgeOp(doc, edgeId, attachment));
  },

  attachExistingNodeToEdge(nodeId, edgeId) {
    const state = get();
    const node = state.document.nodes.find((n) => n.id === nodeId);
    const edge = state.document.edges.find((e) => e.id === edgeId);
    if (!node || !edge || !hasAttachmentRoom(edge, 'edge') || node.attachments?.length) return null;
    // Removing the node below also removes its own connectors — this one included — so the
    // attachment would have nowhere to land and the card would simply be deleted.
    if (edge.source === nodeId || edge.target === nodeId) return null;
    // Callers only invoke this for a note/code node — checked before the drag is even armed.
    const attachment = createAttachment({
      type: node.type as AttachableType,
      text: node.text,
      accent: node.accent,
      noteKind: node.noteKind,
      language: node.language,
      code: node.code,
      width: node.width,
      height: node.height,
    });
    state.apply(
      'Attach',
      (doc) => attachToEdgeOp(removeElements(doc, [nodeId]), edgeId, attachment),
      { selection: EMPTY_SELECTION },
    );
    return attachment.id;
  },

  updateEdgeAttachment(edgeId, attachmentId, patch) {
    noticeTruncation(patch);
    get().apply('Edit attachment', (doc) => updateEdgeAttachmentOp(doc, edgeId, attachmentId, patch));
  },

  removeEdgeAttachment(edgeId, attachmentId) {
    get().apply('Remove attachment', (doc) => removeEdgeAttachmentOp(doc, edgeId, attachmentId));
  },

  detachEdgeAttachment(edgeId, attachmentId) {
    const state = get();
    if (!roomFor(1, 0)) return;
    const result = detachFromEdgeOp(state.document, edgeId, attachmentId);
    if (!result.extractedNode) return;
    state.apply('Detach', () => result.doc, {
      selection: { nodes: [result.extractedNode!.id], edges: [] },
    });
  },

  reorderEdgeAttachment(edgeId, attachmentId, direction) {
    get().apply('Reorder attachment', (doc) => reorderEdgeAttachmentOp(doc, edgeId, attachmentId, direction));
  },

  raise(toFront = false) {
    const { selection, apply } = get();
    apply('Bring forward', (doc) =>
      toFront ? bringToFront(doc, selection.nodes) : bringForward(doc, selection.nodes),
    );
  },

  lower(toBack = false) {
    const { selection, apply } = get();
    apply('Send backward', (doc) =>
      toBack ? sendToBack(doc, selection.nodes) : sendBackward(doc, selection.nodes),
    );
  },

  beginFlowTrace(flowId) {
    const state = get();
    const ui = useUiStore.getState();
    if (state.mode !== 'edit' || viewingIn(ui) || interaction) return;
    const flow = flowId ? findFlow(state.document, flowId) : undefined;
    if (flowId && !flow) return;
    if (!flow && totals(fileOf(state)).flows >= LIMITS.maxFlows) {
      ui.notify('This diagram has reached its flow limit.', 'error');
      return;
    }
    ui.arm(null);
    ui.setQuickConnect(null);
    ui.setContextMenu(null);
    ui.setContinuation(null);
    state.setSelectedFlowId(flowId ?? null);
    ui.setFlowTrace({ documentId: state.document.metadata.id, path: [...state.path], revision: state.revision,
      flowId, title: flow?.title ?? '', edgeIds: [], choices: [], message: 'Choose connectors in the order you want to explain them.' });
  },

  traceEdge(edgeId) {
    const ui = useUiStore.getState();
    const trace = ui.flowTrace;
    const state = get();
    if (!trace || trace.revision !== state.revision || trace.documentId !== state.document.metadata.id || JSON.stringify(trace.path) !== JSON.stringify(state.path)) return;
    if (!state.document.edges.some((edge) => edge.id === edgeId)) return;
    const flow = trace.flowId ? findFlow(state.document, trace.flowId) : undefined;
    const existing = flow ? stepIndexOf(flow, edgeId) : undefined;
    const previewIndex = trace.edgeIds.indexOf(edgeId);
    const position = existing ?? (previewIndex < 0 ? undefined : (flow?.steps.length ?? 0) + previewIndex + 1);
    if (position !== undefined) {
      ui.setFlowTrace({ ...trace, choices: [], message: `Already included at step ${position}.` });
      return;
    }
    const count = (flow?.steps.length ?? 0) + trace.edgeIds.length;
    if (count >= LIMITS.maxStepsPerFlow) {
      ui.setFlowTrace({ ...trace, choices: [], message: 'This flow has reached its step limit.' });
      return;
    }
    ui.setFlowTrace({ ...trace, choices: [], edgeIds: [...trace.edgeIds, edgeId], message: `Added step ${count + 1}.` });
  },

  finishFlowTrace() {
    const ui = useUiStore.getState();
    const trace = ui.flowTrace;
    const state = get();
    if (!trace || !trace.edgeIds.length || trace.revision !== state.revision || trace.documentId !== state.document.metadata.id || JSON.stringify(trace.path) !== JSON.stringify(state.path)) return false;
    const flow = trace.flowId ? findFlow(state.document, trace.flowId) : createFlowEntity({ title: trace.title.trim() || nextFlowTitle(state.document) });
    if (!flow || (!trace.flowId && totals(fileOf(state)).flows >= LIMITS.maxFlows)) return false;
    const next = appendFlowTrace(state.document, flow, trace.edgeIds);
    if (next === state.document || ui.readOnly) return false;
    ui.setFlowTrace(null);
    state.apply(trace.flowId ? 'Extend flow' : 'Trace flow', () => next);
    get().setSelectedFlowId(flow.id);
    ui.setFlowPanelOpen(true);
    return true;
  },

  createFlow(title) {
    const state = get();
    // A room exists only once it holds a shape, so an empty one has nowhere to keep a flow: it was
    // listed and selected with an undo step, and was never in the file (as `setViewLevel` refuses).
    if (state.path.length > 0 && state.document.nodes.length === 0) {
      useUiStore.getState().notify('Draw something here first — then tell a flow through it.');
      return null;
    }
    if (totals(fileOf(state)).flows >= LIMITS.maxFlows) return null;
    const flow = createFlowEntity({ title: title?.trim() || nextFlowTitle(get().document) });
    get().apply('Create flow', (doc) => addFlow(doc, flow));
    // `addFlow` silently refuses at the cap; without this check a caller would go on to select
    // and append steps to a flow that doesn't exist.
    return get().document.flows.some((f) => f.id === flow.id) ? flow.id : null;
  },

  tellWalkNext(edgeId) {
    const state = get();
    const { active, walk, flowId, step, stage } = state.flowPlayback;
    if (state.mode !== 'present' || !active || !walk || walk.id !== flowId) return false;
    const next = tellNext(walk, edgeId, stage === 'opening' ? 0 : step, new Set(state.document.edges.map((edge) => edge.id)));
    if (!next) return false;
    set((s) => ({ flowPlayback: { ...s.flowPlayback, walk: next.flow, step: next.step, stage: undefined } }));
    return true;
  },

  keepWalk() {
    const { walk, flowId } = get().flowPlayback;
    if (!walk || walk.id !== flowId || useUiStore.getState().readOnly) return null;
    const full = () => {
      useUiStore.getState().notify(`A diagram holds up to ${LIMITS.maxFlows} flows. Delete one to keep this.`, 'error');
      return null;
    };
    if (totals(fileOf(get())).flows >= LIMITS.maxFlows) return full();
    const taken = new Set(get().document.flows.map((flow) => flow.title));
    let title = walk.title;
    for (let n = 2; taken.has(title); n += 1) title = `${walk.title} ${n}`;
    const flow = flowFromWalk(walk, createId('f'), () => createId('fs'), title);
    get().apply('Keep as a flow', (doc) => addFlow(doc, flow));
    if (!get().document.flows.some((f) => f.id === flow.id)) return full();
    // The same telling, now the file's: the step and stage stay where the presenter is.
    set((s) => ({ selectedFlowId: flow.id, flowPlayback: { ...s.flowPlayback, flowId: flow.id, walk: undefined } }));
    // Says where it went: the Flows panel is out of sight for as long as the presentation lasts.
    useUiStore.getState().notify('Kept as a flow. Rename or reorder it in Flows.');
    return flow.id;
  },

  renameFlow(flowId, title) {
    noticeCut(title, LIMITS.maxFlowTitleLength);
    get().apply('Rename flow', (doc) => renameFlow(doc, flowId, title), {
      coalesceKey: `flow-title:${flowId}`,
    });
  },

  setFlowAccent(flowId, accent) {
    get().apply('Set flow colour', (doc) => setFlowAccentOp(doc, flowId, accent ?? undefined), {
      coalesceKey: `flow-accent:${flowId}`,
    });
  },

  deleteFlow(flowId) {
    const state = get();
    // Deleting a flow forcibly clears any session state that referenced it, outside the document
    // itself — captured here so undoing the delete can restore it too, rather than leave "which
    // flow's step badges were showing" reset with no way back. See `FlowSessionSnapshot`.
    const flowSessionBefore: FlowSessionSnapshot = {
      selectedFlowId: state.selectedFlowId,
      flowPlayback: state.flowPlayback,
    };
    const nextSelectedFlowId = state.selectedFlowId === flowId ? null : state.selectedFlowId;
    const nextFlowPlayback: FlowSessionSnapshot['flowPlayback'] =
      state.flowPlayback.flowId === flowId ? { active: false, flowId: null, step: 0 } : state.flowPlayback;
    const flowSessionAfter: FlowSessionSnapshot = {
      selectedFlowId: nextSelectedFlowId,
      flowPlayback: nextFlowPlayback,
    };
    get().apply('Delete flow', (doc) => deleteFlow(doc, flowId), { flowSessionBefore, flowSessionAfter });
    // `apply` is a no-op (no history entry, nothing to undo) when `flowId` no longer exists — in
    // that case leave selection/playback alone too, rather than clearing them with no way back.
    if (get().document !== state.document) set({ selectedFlowId: nextSelectedFlowId, flowPlayback: nextFlowPlayback });
  },

  addEdgeToFlow(flowId, edgeId, caption) {
    get().apply('Add step', (doc) => addStepToFlow(doc, flowId, edgeId, caption));
  },

  removeFlowStep(flowId, stepId) {
    get().apply('Remove step', (doc) => removeStepFromFlow(doc, flowId, stepId));
  },

  moveFlowStep(flowId, stepId, direction) {
    get().apply('Reorder step', (doc) => moveStepInFlow(doc, flowId, stepId, direction));
  },

  updateFlowStepCaption(flowId, stepId, caption) {
    get().apply('Edit caption', (doc) => updateFlowStepCaptionOp(doc, flowId, stepId, caption), {
      coalesceKey: `flow-step-caption:${stepId}`,
    });
  },

  addFlowStepExtraNode(flowId, stepId, nodeId) {
    get().apply('Add to step', (doc) => addStepExtraNode(doc, flowId, stepId, nodeId));
  },

  removeFlowStepExtraNode(flowId, stepId, nodeId) {
    get().apply('Remove from step', (doc) => removeStepExtraNode(doc, flowId, stepId, nodeId));
  },

  addFlowStepExtraEdge(flowId, stepId, edgeId) {
    get().apply('Add to step', (doc) => addStepExtraEdge(doc, flowId, stepId, edgeId));
  },

  removeFlowStepExtraEdge(flowId, stepId, edgeId) {
    get().apply('Remove from step', (doc) => removeStepExtraEdge(doc, flowId, stepId, edgeId));
  },

  setFlowStepViewport(flowId, stepId, viewport) {
    get().apply('Set step view', (doc) => setStepViewport(doc, flowId, stepId, viewport ?? undefined));
  },

  updateFlowStepNote(flowId, stepId, note) {
    get().apply('Edit note', (doc) => updateFlowStepNoteOp(doc, flowId, stepId, note), {
      coalesceKey: `flow-step-note:${stepId}`,
    });
  },

  addFlowSceneStep(flowId, scene) {
    get().apply('Add step', (doc) => addSceneStep(doc, flowId, scene));
  },

  setFlowStepFrame(flowId, stepId, frame) {
    get().apply('Set step view', (doc) => setStepFrame(doc, flowId, stepId, frame ?? undefined));
  },

  setFlowStepEnter(flowId, stepId, enter) {
    get().apply(enter ? 'Go inside at step' : 'Stay outside at step', (doc) => {
      // The same shapes Look inside is offered on, or one that already has an inside.
      const node = enter ? doc.nodes.find((candidate) => candidate.id === enter.nodeId) : undefined;
      if (enter && !(node && (hasInside(node) || canCreateInside(node)))) return doc;
      return setStepEnter(doc, flowId, stepId, enter ?? undefined);
    });
  },

  setFlowBuildUp(flowId, buildUp) {
    get().apply(buildUp ? 'Build up flow' : 'Show flow whole', (doc) => setFlowBuildUpOp(doc, flowId, buildUp));
  },

  setFlowStepDown(flowId, stepId, ids) {
    get().apply(ids && ids.length > 0 ? 'Take down at this step' : 'Bring back up at this step', (doc) => setStepDownOp(doc, flowId, stepId, ids));
  },

  setFlowStepShow(flowId, stepId, show) {
    get().apply(show === 'existing' ? 'Show as it is' : show === 'proposed' ? 'Show as proposed' : 'Show everything', (doc) => setStepShowOp(doc, flowId, stepId, show));
  },

  markProposed(ids, proposed) {
    const before = get().document;
    get().apply(proposed ? 'Mark as proposed' : 'Mark as existing', (doc) => withProposed(doc, ids, proposed));
    return get().document !== before;
  },

  setSelectedFlowId(flowId) {
    set({ selectedFlowId: flowId });
  },

  addOpenPoint(kind, targets, context) {
    const point = createOpenPoint(kind, targets, context);
    if (!point) return null;
    get().apply('Add open point', (doc) => addOpenPointOp(doc, point));
    // `addOpenPoint` refuses at the cap rather than dropping the oldest, so the caller has to be
    // told it didn't land — the same contract `createFlow` has.
    return get().document.openPoints.some((entry) => entry.id === point.id) ? point.id : null;
  },

  setOpenPointKind(pointId, kind) {
    get().apply('Change open point', (doc) => setOpenPointKindOp(doc, pointId, kind));
  },

  setOpenPointContext(pointId, context) {
    get().apply('Edit open point', (doc) => setOpenPointContextOp(doc, pointId, context), {
      coalesceKey: `open-point-context:${pointId}`,
    });
  },

  resolveOpenPoint(pointId, resolution) {
    get().apply('Resolve open point', (doc) => resolveOpenPointOp(doc, pointId, resolution));
  },

  setOpenPointResolution(pointId, resolution) {
    get().apply('Edit resolution', (doc) => setOpenPointResolutionOp(doc, pointId, resolution), {
      coalesceKey: `open-point-resolution:${pointId}`,
    });
  },

  reopenOpenPoint(pointId) {
    get().apply('Reopen open point', (doc) => reopenOpenPointOp(doc, pointId));
  },

  removeOpenPoint(pointId) {
    get().apply('Delete open point', (doc) => removeOpenPointOp(doc, pointId));
  },

  addOpenPointReply(pointId, reply) {
    get().apply('Reply', (doc) => addOpenPointReplyOp(doc, pointId, reply));
    return get().document.openPoints.some((point) => point.id === pointId && point.replies?.some((entry) => entry.id === reply.id));
  },

  editOpenPointReply(pointId, replyId, text) {
    get().apply('Edit reply', (doc) => editOpenPointReplyOp(doc, pointId, replyId, text), { coalesceKey: `open-point-reply:${replyId}` });
  },

  removeOpenPointReply(pointId, replyId) {
    get().apply('Delete reply', (doc) => removeOpenPointReplyOp(doc, pointId, replyId));
  },

  addOpenPointTargets(pointId, targets) {
    get().apply('Attach open point', (doc) => addOpenPointTargetsOp(doc, pointId, targets));
  },

  removeOpenPointTarget(pointId, target) {
    get().apply('Detach open point', (doc) => removeOpenPointTargetOp(doc, pointId, target));
  },

  copyText(text) {
    // The same writer `copySelection` uses.
    return writeSystemClipboard(text);
  },

  rename(title) {
    noticeCut(title, LIMITS.maxTitleLength);
    get().apply('Rename', (doc) => setTitle(doc, title), { coalesceKey: 'title' });
  },

  updateSettings(patch, options) {
    get().apply('Change settings', (doc) => setSettings(doc, patch), { coalesceKey: options?.coalesceKey });
  },

  setDocumentStyle(style, options) {
    get().apply(style === undefined ? 'Remove style' : 'Change style', (doc) => setStyle(doc, style), { coalesceKey: options?.coalesceKey });
  },

  persistViewport(viewport) {
    // Saved, but not an edit: no undo step (nobody wants ⌘Z to undo a scroll), no new document,
    // no `updatedAt`. See `liveViewport`.
    const state = get();
    const current = state.liveViewport ?? state.document.viewport;
    // Clamped and finite like a loaded camera; a part that is not a number stays where it was.
    const next = setViewport({ ...state.document, viewport: current }, viewport).viewport;
    if (next.x === current.x && next.y === current.y && next.zoom === current.zoom) return;
    set({ liveViewport: next });
  },

  undo() {
    // Read-only takes undo too: a collaborator the owner made view-only undoing here would change a
    // copy the owner never hears about, and the next edit once they may edit again sends it all.
    if (editingLocked()) return;
    const state = get();
    // Mid-gesture (a drag or resize still held), swapping the document out from under it would
    // fold the restored state into the gesture's own entry and clear the redo stack.
    if (interaction) return;
    if (isSharedEditing() || state.history.past.at(-1)?.crossed) return selectiveStep(set, get, 'undo');
    const { history, entry } = undoStack(state.history);
    if (!entry) return;
    restoreSnapshot(set, get, {
      history,
      file: carryAdoptedMetadata(entry.before, entry.before.metadata, entry.after.metadata, fileOf(state).metadata),
      path: entry.path,
      selection: entry.selectionBefore,
      // Overrides whatever reconcileSessionState computes for selectedFlowId — focus isn't part
      // of the snapshot and still goes through the reconciler's own pruning regardless.
      // See `FlowSessionSnapshot`.
      flowSession: entry.flowSessionBefore,
    });
    quietIfOneConnector(get().selection);
  },

  redo() {
    if (editingLocked()) return;
    const state = get();
    if (interaction) return;
    if (isSharedEditing() || state.history.future[0]?.crossed) return selectiveStep(set, get, 'redo');
    const { history, entry } = redoStack(state.history);
    if (!entry) return;
    restoreSnapshot(set, get, {
      history,
      file: carryAdoptedMetadata(entry.after, entry.before.metadata, entry.after.metadata, fileOf(state).metadata),
      path: entry.path,
      selection: entry.selectionAfter,
      flowSession: entry.flowSessionAfter,
    });
    quietIfOneConnector(get().selection);
  },

  canUndo: () => canUndo(get().history),
  canRedo: () => canRedo(get().history),

  setSelection(asked) {
    const selection = pickedAsDrawn(get().document, asked);
    // Anything but the quiet connector on its own is a new selection, and a panel opens as usual.
    const quiet = useUiStore.getState().quietEdgeId;
    if (quiet !== null && !(selection.nodes.length === 0 && selection.edges.length === 1 && selection.edges[0] === quiet)) {
      useUiStore.getState().setQuietEdge(null);
    }
    settleSubSelections(selection);
    // A tap on empty canvas with nothing selected, or a click on what is already selected, writes
    // nothing: every subscriber would otherwise run for a selection that did not change.
    const current = get().selection;
    if (sameIdList(current.nodes, selection.nodes) && sameIdList(current.edges, selection.edges)) return;
    set({ selection });
  },

  adoptStoredMetadata(documentId, shared) {
    const { document, history } = get();
    if (document.metadata.id !== documentId) return;
    // A collaborator's copy carries the owner's document id but is not stored here: a Library entry
    // of the same id in this browser (the owner's own tab, say) is a different copy, not this one.
    if (useCollabStore.getState().role === 'guest') return;
    // An undo step still being built — a held drag, or a burst that keeps coalescing — took its
    // `before` ahead of this adoption, and would end with `before`/`after` disagreeing on the title,
    // which `carryAdoptedMetadata` reads as this editor's own rename: undo would put the old title
    // back and the next save would write it over the other tab's. So those baselines take the
    // adopted value too, on every field the step itself didn't change. Older entries can't grow
    // any more and already agree with themselves, so they need nothing.
    // One patched object per original: a held gesture's baseline is often the live document (or the
    // file is the document, at the root), and patching each separately turned one object into two —
    // `endInteraction`, which compares by identity, then recorded a gesture that moved nothing.
    const patched = new Map<DraftDocument, DraftDocument>();
    const patch = (doc: DraftDocument) => {
      let next = patched.get(doc);
      if (!next) patched.set(doc, (next = withSharedMetadata(doc, shared)));
      return next;
    };
    if (interaction) {
      interaction = {
        ...interaction,
        document: patch(interaction.document),
        outer: interaction.outer ? patch(interaction.outer) : null,
        file: patch(interaction.file),
      };
    }
    const top = history.past[history.past.length - 1];
    const rebasedTop = top && rebaseEntryMetadata(top, shared);
    const outer = get().outer;
    set({
      // The title lives on the file, and `embed` carries a room's metadata back up to it, so
      // patching the room is all it takes however deep the editor currently is.
      document: patch(document),
      ...(outer ? { outer: patch(outer) } : {}),
      ...(rebasedTop && rebasedTop !== top ? { history: { ...history, past: [...history.past.slice(0, -1), rebasedTop] } } : {}),
    });
  },

  setSaveState(save) {
    // Autosave reports every transition, and reports "saved" again for an unchanged file; an
    // identical state is not news, and each write re-runs every connector's and shape's selectors.
    set((state) =>
      state.save.status === save.status &&
      state.save.message === save.message &&
      state.save.lastSavedAt === save.lastSavedAt &&
      state.save.conflict === save.conflict
        ? state
        : { save },
    );
  },

  setMode(mode, viewport) {
    // A card left open from editing carries edit actions (Delete, Detach) that presentation must
    // never offer — while presenting, attachments speak through the callout instead.
    if (mode === 'present') useUiStore.getState().setOpenAttachmentDetail(null);
    // What is in hand is an edit about to be made: a drag with room being made would move shapes
    // while presenting. Nothing is placed there, and nothing may be waiting in hand when it ends.
    if (mode === 'present') useUiStore.getState().emptyHands();
    // The pointer, a manual camera, a receded strip: all of it was about the walkthrough that is
    // ending, and none of it may greet the next one.
    if (mode === 'edit') useUiStore.getState().resetPresentation();
    // Out of a walkthrough that went inside a shape: back to the room it began in, so what is
    // restored below (and the camera, by `EditorScreen`) belongs to the room being shown. One move,
    // room and landing together. Not mid-gesture, where no room changes.
    const leavingFrom = get();
    const back = leavingFrom.mode === 'present' && mode === 'edit' ? leavingFrom.editReturn : null;
    const began = back?.room;
    let toldThere: string | null = null;
    if (back && began && !samePath(began.path, leavingFrom.path) && !interaction) {
      // The camera kept on the way in is a view of the room presenting started in, and lands that
      // room only. Presenting started at the top, a shape looked inside by hand, its flow told and
      // a step of it followed further in: leaving used to land that shape on the top level's camera.
      // Any other room lands as a room does, with nothing asked of it.
      const camera = samePath(began.path, back.from) ? back.viewport : null;
      useUiStore.getState().setArrival(camera ? { path: began.path, camera } : null);
      navigateTo(set, get, began.path);
      // That room is gone too: wherever was nearest is landed as a room always is.
      if (!samePath(get().path, began.path)) useUiStore.getState().setArrival(null);
      // The room change let go of the lens with everything else about the room left. The flow that
      // was being told here is the one a presentation left without going inside leaves selected.
      else if (get().document.flows.some((flow) => flow.id === began.flowId)) toldThere = began.flowId;
    }
    set((s) => {
      const entering = mode === 'present' && s.mode !== 'present';
      const leaving = mode === 'edit' && s.mode === 'present';
      return {
        mode,
        // An outage walk already open is shown as it is: what the person took down, read the same
        // way, with nothing in it that edits. A flow that starts being told puts it away
        // (`setFlowPlayback`); none is started from Present, where nothing is selected to start it on.
        outage: s.outage,
        flowPlayback: mode === 'edit' ? { active: false, flowId: null, step: 0 } : s.flowPlayback,
        // A selection ring left over from editing has no meaning in a
        // read-only presentation — nothing there can show why it is
        // highlighted, so it just reads as a stray mark on one box. It is put
        // back on the way out: presenting is a way of looking at the diagram,
        // not a thing that should cost you your place in it.
        // What it was, less anything gone since — a collaborator may have deleted it meanwhile.
        selection: entering ? EMPTY_SELECTION : leaving && s.editReturn ? selectionThatExists(s.document, s.editReturn.selection) : s.selection,
        ...(leaving && toldThere ? { selectedFlowId: toldThere } : {}),
        // Captured on the way in and spent on the way out, in the one place every entry and every
        // one of the six exits already passes through.
        editReturn: entering ? { selection: s.selection, viewport: viewport ?? null, from: s.path } : leaving ? null : s.editReturn,
      };
    });
  },

  setFlowPlayback(playback) {
    set((s) => {
      const unchanged = (Object.keys(playback) as (keyof typeof playback)[]).every(
        (key) => playback[key] === s.flowPlayback[key],
      );
      // Mutually exclusive with Focus — starting playback exits it, rather
      // than the two dimming systems ever needing to combine.
      const exitsFocus = playback.active === true && s.focus.active;
      const exitsOutage = playback.active === true && s.outage.active;
      // Playback re-asserts its phase on every step (and on mount, while editing): a write that changes
      // nothing would still hand every subscriber new objects and re-render them all.
      if (unchanged && !exitsFocus && !exitsOutage) return s;
      const merged = { ...s.flowPlayback, ...playback };
      // A stack of waiting frames belongs to a telling under way: playback that has stopped keeps
      // none, so the next one cannot start in the middle of a walkthrough that ended.
      if (!merged.active) {
        delete merged.outer;
        delete merged.unplayed;
        // A choice made for one presentation: the next starts as presentations do.
        delete merged.staging;
        delete merged.again;
      }
      return {
        flowPlayback: unchanged ? s.flowPlayback : merged,
        focus: exitsFocus ? { active: false, nodeIds: [], edgeIds: [] } : s.focus,
        outage: exitsOutage ? OUTAGE_OFF : s.outage,
        editReturn: returnFor(s.editReturn, merged),
      };
    });
  },

  enterFocus(nodeIds, edgeIds, question) {
    set((s) => ({
      focus: { active: true, nodeIds, edgeIds, ...(question ? { question } : {}) },
      flowPlayback: s.flowPlayback.active ? { active: false, flowId: null, step: 0 } : s.flowPlayback,
      outage: s.outage.active ? OUTAGE_OFF : s.outage,
    }));
  },

  lightDeclared(declared, { nodeIds, edgeIds }) {
    set((s) => ({
      focus: { active: true, nodeIds, edgeIds, declared },
      flowPlayback: s.flowPlayback.active ? { active: false, flowId: null, step: 0 } : s.flowPlayback,
      outage: s.outage.active ? OUTAGE_OFF : s.outage,
    }));
  },

  exitFocus() {
    set({ focus: { active: false, nodeIds: [], edgeIds: [] } });
  },

  startOutage() {
    emptyHandsForWalk(get());
    set((s) => {
      if (s.mode === 'present' || s.outage.active) return s;
      return {
        outage: { active: true, down: null, whole: false, cut: null, also: NOTHING_ELSE },
        focus: s.focus.active ? { active: false, nodeIds: [], edgeIds: [] } : s.focus,
      };
    });
  },

  takeDown(nodeId, whole = false) {
    emptyHandsForWalk(get());
    set((s) => {
      // While presenting, a walk carried in may be steered; none is started, and never under a flow.
      if (s.mode === 'present' && (!s.outage.active || s.flowPlayback.active)) return s;
      if (s.outage.down === nodeId && s.outage.whole === whole && s.outage.also.length === 0) return s;
      if (!s.document.nodes.some((node) => node.id === nodeId)) return s;
      return {
        outage: { active: true, down: nodeId, whole, cut: null, also: NOTHING_ELSE },
        focus: s.focus.active ? { active: false, nodeIds: [], edgeIds: [] } : s.focus,
      };
    });
  },

  cutConnector(edgeId) {
    emptyHandsForWalk(get());
    set((s) => {
      if ((s.mode === 'present' && (!s.outage.active || s.flowPlayback.active)) || s.outage.cut === edgeId) return s;
      if (!s.document.edges.some((edge) => edge.id === edgeId)) return s;
      return {
        outage: { active: true, down: null, whole: false, cut: edgeId, also: NOTHING_ELSE },
        focus: s.focus.active ? { active: false, nodeIds: [], edgeIds: [] } : s.focus,
      };
    });
  },

  alsoTakeDown(nodeId) {
    set((s) => {
      if (s.flowPlayback.active || !s.outage.active || s.outage.cut !== null) return s;
      if (!s.document.nodes.some((node) => node.id === nodeId)) return s;
      // The first thing down is simply taken down: there is nothing yet for it to be beside.
      if (s.outage.down === null) return { outage: { active: true, down: nodeId, whole: false, cut: null, also: NOTHING_ELSE } };
      if (s.outage.down === nodeId || s.outage.also.includes(nodeId)) return s;
      // Several down at once are each down whole: one instance of several is a reading of its own.
      return { outage: { ...s.outage, whole: true, also: [...s.outage.also, nodeId] } };
    });
  },

  bringBack(nodeId) {
    set((s) => {
      if (!s.outage.active || s.outage.cut !== null) return s;
      if (s.outage.down === nodeId) {
        const [next, ...rest] = s.outage.also;
        return { outage: { active: true, down: next ?? null, whole: next !== undefined && rest.length > 0, cut: null, also: rest.length > 0 ? rest : NOTHING_ELSE } };
      }
      if (!s.outage.also.includes(nodeId)) return s;
      const rest = s.outage.also.filter((id) => id !== nodeId);
      return { outage: { ...s.outage, whole: rest.length > 0 ? s.outage.whole : false, also: rest.length > 0 ? rest : NOTHING_ELSE } };
    });
  },

  endOutage() {
    set((s) => (s.outage.active ? { outage: OUTAGE_OFF } : s));
  },

  enterInside(nodeId) {
    const state = get();
    // Mid-gesture the canvas is still streaming positions into a room that is about to stop
    // being the one on screen; the gesture would end up recorded against the wrong one.
    if (interaction) return false;
    const node = state.document.nodes.find((n) => n.id === nodeId);
    if (!node) return false;
    // Literal: the shape asked for, and nothing cleverer. Where "Look inside" should lead for a
    // part that is taken apart in another of its drawings is decided by the command a person runs
    // (`commands/appearances.ts`'s `lookInsideFrom`). Decided here, it also diverted everything
    // that walks a path one room at a time (following a presenter, restoring where a session was),
    // which then stood somewhere the path did not say.
    // An inside that already exists stays reachable whatever the shape became later; only
    // creating a new one is limited to the shapes whose internals are architecture.
    if (!hasInside(node) && !canCreateInside(node)) {
      // Said out loud, because the shortcut is the one way in that is offered on every shape: the
      // menus simply leave it off, and silence reads as the app having missed the keystroke.
      useUiStore.getState().notify('Only a service or a component has an inside.');
      return false;
    }
    if (state.path.length >= LIMITS.maxInsideDepth) {
      useUiStore.getState().notify('That is as deep as a canvas goes.', 'error');
      return false;
    }
    navigateTo(set, get, [...state.path, nodeId]);
    return true;
  },

  exitTo(depth) {
    const state = get();
    if (interaction) return;
    if (depth < 0 || depth >= state.path.length) return;
    navigateTo(set, get, state.path.slice(0, depth));
  },

  setViewLevel(level) {
    const state = get();
    // A room exists only once it holds a shape, so an empty one has nowhere to keep what it shows —
    // writing it anyway would leave an undo step that changes nothing and a choice that vanishes on
    // the way out.
    if (state.path.length > 0 && state.document.nodes.length === 0) {
      useUiStore.getState().notify('Draw something here first — then say what this view shows.');
      return;
    }
    state.apply(labelForLevel(level), (doc) => withLevel(doc, level));
  },

  /**
   * Says what an *outer* room is showing, from inside one of its shapes.
   *
   * The one edit in the app that is not to the room on screen, and it exists for one reason: the
   * question "is this a system overview?" is asked in an empty room, and an empty room is not a
   * room — there is nowhere to write the answer. So the answer goes where the claim was about,
   * and this room derives its level from it, exactly as if it had always been there. One entry,
   * recorded against the room it changed, so undo takes it back where it happened.
   */
  setOuterViewLevel(depth, level) {
    // Its own gates, since this writes the file and history itself: a gesture in flight would record
    // its baseline over the change, and a shared or traced diagram takes none (as `apply` refuses).
    if (interaction || editingLocked()) return;
    const state = get();
    if (depth < 0 || depth >= state.path.length) return;
    const file = fileOf(state);
    const at = state.path.slice(0, depth);
    const before = at.length === 0 ? file : viewOf(file, at);
    if (!before || before.level === level) return;
    const after = touch(withLevel(before, level));
    const nextFile = at.length === 0 ? after : embed(file, at, after);
    const room = viewOf(nextFile, state.path);
    if (!room) return;
    set((s) => ({
      document: room,
      outer: nextFile,
      revision: s.revision + 1,
      history: pushEntry(s.history, recorded(labelForLevel(level), file, nextFile, at, s.selection, s.selection)),
    }));
  },
}));

function sameIdList(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
  return true;
}

/* ------------------------------------------------------------ Sketches -- */

/** The chosen sketch strokes, as they are in the room. */
function chosenInk(document: DraftDocument): DraftInk[] {
  const chosen = new Set(useUiStore.getState().inkSelection);
  return chosen.size === 0 ? [] : inkOf(document).filter((stroke) => chosen.has(stroke.id));
}

/** A nested room with no shapes is omitted from the file, along with any ink drawn or pasted there. */
function canKeepSketches(state: EditorStore): boolean {
  if (state.path.length === 0 || state.document.nodes.length > 0) return true;
  useUiStore.getState().notify('Sketches sit over a view’s shapes — add a shape here first.');
  return false;
}

function withChosenInk<T extends { ink?: DraftInk[] }>(fragment: T, strokes: DraftInk[]): T {
  return strokes.length > 0 ? { ...fragment, ink: strokes } : fragment;
}

/** Ink selection that still names strokes in the room — after an erase, an undo, a remote change. */
function pruneInkSelection(document: DraftDocument): void {
  const ui = useUiStore.getState();
  if (ui.inkSelection.length === 0) return;
  const present = new Set(inkOf(document).map((stroke) => stroke.id));
  const kept = ui.inkSelection.filter((id) => present.has(id));
  if (kept.length !== ui.inkSelection.length) ui.setInkSelection(kept);
}

/**
 * Guards against writes that produce an equal-but-new document object, which
 * would otherwise fill the undo stack with entries that change nothing.
 */
function shallowEqualDocument(a: DraftDocument, b: DraftDocument): boolean {
  return (
    a.nodes === b.nodes &&
    a.edges === b.edges &&
    a.flows === b.flows &&
    // Sketches are content: drawing, erasing or moving one is an edit like any other.
    a.ink === b.ink &&
    a.settings === b.settings &&
    a.viewport === b.viewport &&
    // Raising, editing or resolving an open point touches nothing on the canvas, so leaving this out
    // would discard every one of those edits as a write that changed nothing.
    a.openPoints === b.openPoints &&
    // The diagram's own look changes nothing else in the file either.
    a.style === b.style &&
    // Connecting, renaming or disconnecting a source touches nothing else in the file.
    a.sources === b.sources &&
    // Saying what a view shows changes nothing else about it, so without this the one edit that
    // only ever changes `level` would be thrown away as a no-op.
    a.level === b.level &&
    a.metadata.title === b.metadata.title
  );
}

/** How many times a canvas has been put in the store: see `documentLoads`. */
export function documentLoadCount(kind: 'all' | 'openings'): number {
  return documentLoads[kind];
}

/**
 * Puts down everything that exists to draw, as the viewer comes on screen: the tool in hand, a
 * preview waiting for an answer, the panels and menus that edit, a flow being traced, an analysis
 * whose controls belong to the editor. What is being looked at is left exactly as it is: the
 * selection, the room, the camera, the flow chosen. Called by `commands/experience.ts` and nowhere else.
 */
export function putDownAuthoring(): void {
  const ui = useUiStore.getState();
  if (ui.flowTrace) ui.setFlowTrace(null);
  ui.resetContinuation();
  ui.arm(null);
  useUiStore.setState({
    openAttachmentDetail: null,
    sequenceFocus: null,
    sequenceEdit: null,
    sequenceAttachmentTarget: null,
    sequenceDropTarget: null,
    sequenceLinkTarget: null,
    quickConnect: null,
    destinationMenu: null,
    contextMenu: null,
    framePreview: null,
    editRequestId: null,
    recoveryRequestEdgeId: null,
    recoveryRequestActionId: null,
    recoveryConnect: null,
    hoveredRecoveryParentId: null,
    openPointPopover: null,
    inkSelection: [],
    makeRoom: null,
    pencil: null,
    junctionPlacing: null,
    stylePanelOpen: false,
    tidyPreview: null,
    arrangePreview: null,
    shortcutsOpen: false,
    findReplaceOpen: false,
  });
  const state = useEditorStore.getState();
  if (state.outage.active || state.focus.active) useEditorStore.setState({ outage: OUTAGE_OFF, focus: { active: false, nodeIds: [], edgeIds: [] } });
}

/**
 * The write behind `applyToFile` and the two writers from outside it (`applyExternalChange`,
 * `applyRecovery`): one undo step over the whole file. It decides nothing about who may write; each
 * caller has asked already.
 */
function writeFile(label: string, recipe: (file: DraftDocument) => DraftDocument, expectedRevision?: number, options?: ApplyToFileOptions): boolean {
  const state = useEditorStore.getState();
  if (expectedRevision !== undefined && state.revision !== expectedRevision) return false;
  const file = fileOf(state);
  const given = recipe(file);
  const made = options?.asGiven || given === file ? given : mapRooms(given, (graph, at) => cardsSettled(viewOf(file, at) ?? graph, graph));
  // A change to one drawing of a part reaches its other drawings in the same step, as it does
  // from the canvas (`apply`). A file put in as given (`asGiven`) is left as it was handed
  // over. Asked room by room first (`touchesSameAnywhere`): a recipe that changed no shared part
  // builds no index and settles nothing.
  const settled = !options?.asGiven && touchesSameAnywhere(file.nodes, made.nodes) ? settleSame(file, made) : null;
  const nextFile = touch(settled && settled.changed.length > 0 ? fittedDrawings(file, settled) : made);
  if (nextFile === file || shallowEqualDocument(nextFile, file)) return false;
  // The room on screen may itself be what changed — or be gone. Stay where you are when it
  // still exists, fall back to the top when it doesn't.
  const path = resolvePath(nextFile, state.path);
  const room = path.length > 0 ? viewOf(nextFile, path) : undefined;
  const inside = room !== undefined;
  const moved = inside ? pathKey(path) !== pathKey(state.path) : state.path.length > 0;
  const document = room ?? nextFile;
  const cleared = moved ? resetViewSession() : undefined;
  // A file recipe can remove and add elements in one step, so equal or growing counts do not
  // mean every selected id survived (unlike the room actions selectionIn optimizes for).
  const selectionAfter = cleared ? EMPTY_SELECTION : selectionThatExists(document, state.selection);
  useEditorStore.setState((s) => ({
    ...(cleared ?? {}),
    document,
    path: inside ? path : ROOT_PATH,
    outer: inside ? nextFile : null,
    ...(moved ? { liveViewport: null } : {}),
    selection: selectionAfter,
    revision: s.revision + 1,
    ...focusThatSurvives(document, s),
    history: pushEntry(s.history, recorded(label, file, nextFile, inside ? path : ROOT_PATH, s.selection, selectionAfter)),
  }));
  closeStaleAttachmentDetail(document);
  return true;
}

/**
 * A change to the file made by the person's own agent or CLI (`host/agentBridge.ts`), not by the
 * person at this window. It is refused where access is read-only, and only there: the viewer shown
 * because a window is small, or because the person chose to look, is a matter of this window, and
 * says nothing about what their agent may do to their file. It also lands during a flow trace and
 * cancels the trace, so nothing provisional is saved over it (`e2e/explanation-journey.spec.ts`,
 * "an external edit cancels a trace"); `agentBridge`'s `busyReason` keeps an agent waiting meanwhile.
 *
 * `host/agentBridge.ts` is the only caller, and `tests/mutation-origins.test.ts` keeps it so: this
 * is an entry point for one kind of writer, not a way round `applyToFile`.
 */
export function applyExternalChange(label: string, recipe: (file: DraftDocument) => DraftDocument, expectedRevision?: number, options?: ApplyToFileOptions): boolean {
  if (interaction) return false;
  if (useUiStore.getState().readOnly) return false;
  return writeFile(label, recipe, expectedRevision, options);
}

/**
 * Finishes a History operation that a crash left half done (`store/evolution/operations.ts`,
 * `recoverOperations`): the person already asked for it, and the file on disk is between two
 * states until it lands. Like every recovery it is not held back by the viewer; it is refused where
 * access is read-only. That one function is its only caller (`tests/mutation-origins.test.ts`).
 */
export function applyRecovery(label: string, recipe: (file: DraftDocument) => DraftDocument, options?: ApplyToFileOptions): boolean {
  if (interaction) return false;
  if (useUiStore.getState().readOnly) return false;
  return writeFile(label, recipe, undefined, options);
}


/** How long a refused shape stays outlined: long enough to see, gone before the next attempt. */
const LOCK_REFUSED_MS = 900;
let lockRefusedTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Says a position lock refused a move, where the person is looking: the locked shapes are outlined
 * for a moment, and one quiet line names why with the way out beside it. `message: false` keeps it
 * to the outline, for a move that went ahead without them. A line already showing is left as it
 * is, so an arrow key held down, or a second tug, says it once and never flickers. Nothing is said
 * where the diagram is only being read: nothing could have moved there anyway.
 */
export function sayPositionLocked(ids: readonly string[], message: string | false = ids.length === 1 ? 'Position locked.' : 'Positions locked.'): void {
  if (ids.length === 0 || editingLocked()) return;
  const ui = useUiStore.getState();
  ui.setLockRefused(new Set(ids));
  if (lockRefusedTimer) clearTimeout(lockRefusedTimer);
  lockRefusedTimer = setTimeout(() => {
    lockRefusedTimer = null;
    useUiStore.getState().setLockRefused(null);
  }, LOCK_REFUSED_MS);
  if (message === false || ui.toasts.some((toast) => toast.message === message)) return;
  const locked = [...ids];
  ui.notify(message, 'info', { label: locked.length === 1 ? 'Unlock' : 'Unlock all', run: () => void useEditorStore.getState().holdNodes(locked, false) });
}

/**
 * Whether a command that only moves or resizes `ids` has nothing to do because every one of them
 * is position-locked, saying so when it is. With some free, the command goes ahead for those and
 * the locked ones are outlined, so it is plain which stayed.
 */
function refusedForLock(ids: readonly string[]): boolean {
  if (ids.length === 0) return false;
  // By id, from the index the canvas already keeps: asked on every arrow key of a nudge.
  const byId = nodeIndex(useEditorStore.getState().document.nodes);
  const held = ids.filter((id) => byId.get(id)?.held === true);
  if (held.length === 0) return false;
  sayPositionLocked(held, held.length === ids.length ? undefined : false);
  return held.length === ids.length;
}

/** Whether a drag or resize is in progress — an outside edit waits rather than joining it. */
export function isInteracting(): boolean {
  return interaction !== null;
}

/** Test seam: interaction state lives outside the store, so it needs resetting. */
export function __resetInteraction(): void {
  interaction = null;
}

/** Test seam: the last-synced system-clipboard text lives outside the store too. */
export function __resetClipboardSync(): void {
  lastSystemClipboardText = null;
  lastPasteTarget = null;
  movedByPaste = null;
  cutFrom = null;
}

/**
 * Runs an Arrange or Tidy job off the page's thread (`agent/offThread.ts`), with a visible busy state
 * and a Cancel for as long as it takes. `null` when it was cancelled; a failure rejects. The editor
 * itself keeps no state for it beyond `uiStore.layoutBusy`, so a job that outlives its room costs
 * nothing: `roomChanged` is asked when it is back.
 */
async function runLayoutJob(
  job: Job,
  signal: AbortSignal | undefined,
  run: typeof import('../agent/offThread').runOffThread,
  cancelled: typeof import('../agent/offThread').cancelled,
): Promise<JobResult | null> {
  try {
    return await run(job, undefined, signal);
  } catch (error) {
    if (error instanceof DOMException && error.name === cancelled().name) return null;
    throw error;
  }
}

/** Whether the room on screen is no longer the one a job was started for: said, since the person asked. */
function roomChanged(was: Pick<EditorStore, 'document' | 'path'>): boolean {
  const now = useEditorStore.getState();
  if (now.document === was.document && now.path === was.path) return false;
  useUiStore.getState().notify('The diagram changed while it was being worked out. Choose it again.');
  return true;
}

/**
 * Switching a note to a tagged kind (Question, Warning, Decision) pushes its body down by a tag
 * line; without this the last line of a note that fit exactly would turn into an ellipsis. The
 * same grow-only rule the canvas applies when text is committed — never shrinks.
 */
function growNoteToFit(doc: DraftDocument, id: string): DraftDocument {
  const node = doc.nodes.find((n) => n.id === id);
  if (!node || node.type !== 'note') return doc;
  const needed = naturalNoteHeight(node, node.text ?? '', { measurer: getMeasurer() });
  return needed > node.height ? updateNode(doc, id, { height: needed }) : doc;
}

/** Same grow-only rule for an architecture shape given C4 detail: enough room for the name and the
 *  detail to show in full, never smaller than the box already was. Light theme only for measuring —
 *  colour never changes where text goes. */
function growArchitectureToFit(doc: DraftDocument, id: string): DraftDocument {
  const node = doc.nodes.find((n) => n.id === id);
  if (!node) return doc;
  if (isFolded(node)) return resizeCard(doc, id, cardSize(doc, node));
  if (node.type === 'group') {
    const width = Math.min(LIMITS.maxNodeSize, Math.max(node.width, naturalBoundaryWidth(node, sizingContext())));
    return width > node.width ? updateNode(doc, id, { width }) : doc;
  }
  if (!(C4_TEXT_TYPES as readonly string[]).includes(node.type)) return doc;
  if (!node.text?.trim() && !node.technology && !node.description) return doc;
  const needed = naturalArchitectureSize(node, sizingContext(), {
    maxWidth: Math.max(node.width, 640),
    maxHeight: LIMITS.maxNodeSize,
    maxNameLines: Number.POSITIVE_INFINITY,
    // A technology with no logo is written on the shape: typed in Details, it gets its line.
    technologyLine: true,
  });
  // An unnamed shape draws no detail. If no searched box can show everything, avoid growing it
  // to a giant empty box merely to reach the search ceiling.
  if (!needed.fits) return doc;
  if (needed.width <= node.width && needed.height <= node.height) return doc;
  return onItsLevel(updateNode(doc, id, { width: Math.max(node.width, needed.width), height: Math.max(node.height, needed.height) }), node);
}

/** The Text fields that change how its words are set, and so how much room they need. */
const TEXT_STYLE_FIELDS = ['textRole', 'textBold', 'textItalic', 'textFont', 'textBackground'] as const;

/** Same idea as `growNoteToFit`: a role/bold/italic/font/background change can make the same text wrap onto more
 *  lines (a bigger font, a heavier — hence wider — weight), so the box has to be re-checked, not
 *  just the text re-rendered inside whatever height it already had. Grow-only, never shrinks a box
 *  sized by hand. */
function growTextToFit(doc: DraftDocument, id: string): DraftDocument {
  const node = doc.nodes.find((n) => n.id === id);
  if (!node || node.type !== 'text') return doc;
  const needed = naturalTextHeight(node, node.text ?? '', { measurer: getMeasurer() });
  return needed > node.height ? updateNode(doc, id, { height: needed }) : doc;
}
