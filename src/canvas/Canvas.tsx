import { outageStagedIn } from '../store/outage';
import { mayTakeDown } from '../traffic';
import { FlowTraceBadges } from './FlowTraceBadges';
import { OutageDock, OutageLayer, OutageStagedLayer, OutageStagedStyles } from './OutageLayer';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ConnectionMode,
  ReactFlow,
  EdgeChangeset,
  NodeChangeset,
  useOptionsStore,
  useReactFlow,
  useReactFlowStoreApi,
  useViewportStore,
  type Connection,
  type FinalConnectionState,
  type EdgeChange,
  type NodeChange,
  type OnSelectionChangeParams,
  type XYPosition,
} from '@xyflow/react';
import { offerDestinations } from '../commands/destinations';
import { defaultTextFor } from '../document/factory';
import { linkedCompensations } from '../document/compensation';
import { edgesBehind, isFloor, shownNodes } from '../document/folding';
import { openFitViewport } from '../document/geometry';
import { boundsOf, freeDescendants, hasAttachmentRoom } from '../document/operations';
import { canSpliceInto, canSpliceType } from '../document/splice';
import type { DraftDocument, DraftEdge, DraftNode, DraftNodeType } from '../document/types';
import { rectOf, type Rect } from '../edges/routing';
import { isEditableTarget } from '../lib/isEditableTarget';
import { motionMs } from '../lib/motion';
import { asksForMenu } from '../lib/platform';
import type { Preset } from '../lib/presets';
import { centerOf, pointInBox } from '../lib/math';
import { pathKey } from '../depth/tree';

import { beatOf, dimming, stagingOf, storyOn } from '../presentation/scene';
import { BuildUpStyles } from './BuildUpStyles';
import { OpeningWatch } from './OpeningWatch';
import { StoryStyles } from './StoryStyles';
import { FramePreview } from './FramePreview';
import { buildUpOf, pickable } from '../presentation/buildUp';
import { lensFlow, sayPositionLocked, useEditorStore } from '../store/editorStore';
import { PresentationPointer } from './presentation/PresentationPointer';
import { drawnDocument, drawnEdge, drawnEdges, drawnNodes } from '../store/drawn';
import { edgeIndex, nodeIndex, selectSequenceMessage, sequenceNodes } from '../store/selectors';
import { placeInHand, placingRefused } from '../commands/appearances';
import { placeComposing } from '../commands/standIn';
import { pointer, useUiStore, viewingIn } from '../store/uiStore';
import { useAuthoring } from '../store/authoring';
import { onCancelGestures } from '../commands/experience';
import { useThemeValue } from '../theme/useTheme';
import { useExplainAccent } from './useExplainAccent';
import { DiagramTheme } from './DiagramTheme';
import { StyleBackdrop } from './StyleBackdrop';
import { ATTACH_DWELL_MS, boundaryForArrow, evaluateAttachCandidates, isAttachableType, shapeAt } from './dragTargets';
import { useLockedDrag } from './useLockedDrag';
import { isLinkable, isPartOfDiagram } from '../document/sequenceLinks';
import { LIMITS } from '../document/limits';
import { sequenceLayoutFor, sizingContext } from '../nodes/describe';
import { hitSequence, participantIndexAt } from '../sequence/layout';
import { sequenceActions } from '../store/sequenceActions';
import {
  CAPSULE_MOVE_THRESHOLD_PX,
  CAPSULE_RELEASE_MARGIN_PX,
  EXPANDED,
  expandRect,
  nextCapsuleState,
  type CapsuleState,
} from './capsuleCollapse';
import { clearPathCache } from '../edges/nearest';
import { edgeLabelPoint, rectOfInternal, type InternalNode } from './edgeGeometry';
import { findEdgeDropCandidate } from './edgeDropTarget';
import { edgeToSelect, pickEdgeAt } from './edgePick';
import { endsBendDrag } from './bendDrag';
import { BULK } from './bulkSelection';
import { DraftEdgeView } from './DraftEdgeView';
import { EdgeLabelRoot } from './EdgeLabels';
import { ViewportLayer } from './ViewportLayer';
import { useChangeFeedback } from './useChangeFeedback';
import { CarriedShape } from './CarriedShape';
import { DrawShapeLayer } from './DrawShapeLayer';
import { FanInPreview } from './FanInPreview';
import { GuideLines } from './GuideLines';
import { takeArrival } from './arrival';
import { DEPTH_MOVE_MS, depthEase, landingCamera } from './depthCamera';
import { headingTo, provideCamera, settle } from './liveCamera';
import { DraftNodeView } from './DraftNodeView';
import { Markers } from './Markers';
import {
  EDGE_COMPONENT,
  NODE_COMPONENT,
  projectEdges,
  projectNodes,
  resolveSelectedEdgeIds,
  sameSelection,
  type DraftRfEdge,
  type DraftRfNode,
} from './projection';
import { sameGuides, type Guide } from './snapping';
import { neighboursOf, type Neighbour } from './resizeSnap';
import { NO_DRAG_SNAP, NO_GUIDES, snapChanges, snapResizeChanges, type DragLink, type DragSnapContext, type NodeLookup } from './dragSnap';
import { droppedPositions, streamPositions, type Streamed } from './dragStream';
import { cancelResize, endResize, onResizeCancelled, resizeInHand, streamResize, wholeRect, withCorner } from './resizeGesture';
import { CanvasLegend } from './CanvasLegend';
import { useEdgePanSpeed } from './edgePan';
import { useNamedInView } from './keepInView';
import { ignoreNextClick, withoutContextMenu } from './strayEvents';
import { clickWithArrow, useArrowTool } from './useArrowTool';
import { useMakeRoom } from './useMakeRoom';
import { makeRoomBand, viewAcross, type MakeRoomLine as MakeRoomBandLine } from './makeRoomBand';
import { useHoverTrace } from './useHoverTrace';
import { zoomBand } from './zoomBand';
import { hitRingVariables } from './hitRings';
import { connectorOverlayOf } from './connectorOverlay';
import { snapBypassed, trackSnapBypass } from './snapBypass';
import { useIdSet } from './useIdSet';
import { DRAG_THRESHOLD_PX, LONG_PRESS_DRIFT_PX, LONG_PRESS_MS } from './gestureThresholds';
import { AgentPreviewLayer, ArrangePreviewLayer, ComposePreviewLayer, LivingPreviewLayer, ProposalPreviewLayer, SourcePreviewLayer, TidyPreviewLayer } from './AgentPreviewLayer';
import { EvidenceLensLayer } from './EvidenceLensLayer';
import { ContinuationGhost } from './ContinuationGhost';
import { RecoveryConnectGhost } from './RecoveryConnectGhost';
import { RoomFrame } from './RoomFrame';
import { HistoryLens } from './HistoryLens';
import { CompareOverlay, CompareSplit } from './CompareLayers';
import { PresenceLayer } from './PresenceLayer';
import { FollowPrompt } from '../ui/collab/FollowPrompt';
import { stopFollowingOnGesture } from '../ui/collab/presence/useFollowPresenter';
import { useLivePresence } from '../ui/collab/presence/useLivePresence';
import { useContinuation } from './useContinuation';
import { InkLayer } from './InkLayer';
import { useInkInput } from './useInkInput';
import { CANVAS_ZOOM } from '../camera/view';
import { CanvasGrid } from './CanvasGrid';

/**
 * These must be module-scope constants. An object literal defined during render
 * is a new identity every time, which makes React Flow remount every node on
 * every parent render — the classic way to make a canvas feel slow.
 */
const nodeTypes = { [NODE_COMPONENT]: DraftNodeView };
const edgeTypes = { [EDGE_COMPONENT]: DraftEdgeView };

const PRO_OPTIONS = { hideAttribution: true } as const;

/** How far (screen px) a dragged card moves before the connector under it is hit-tested again. */
const EDGE_PROBE_STEP_PX = 4;

/** The furthest the capsule leans toward an armed connector's landing point, in screen pixels.
 *  Small on purpose: this says "the drop has a destination", it does not drag the pointer. */
const CAPSULE_NUDGE_MAX_PX = 10;

// Module-level: a fresh array per render defeats React Flow's memo and made its pan/zoom and key-press
// effects rebind their listeners on every drag frame (`CanvasBody` re-renders with each one).
const PAN_WITH_MIDDLE_BUTTON = [1];
const MULTI_SELECT_KEYS = ['Meta', 'Shift', 'Control'];

// Reader clicks inspect existing elements; they never enable React Flow's drag/edit projection.
function selectSharedNode(_event: unknown, node: { id: string }): void {
  useEditorStore.getState().setSelection({ nodes: [node.id], edges: [] });
}

function selectSharedEdge(_event: unknown, edge: { id: string }): void {
  useEditorStore.getState().setSelection({ nodes: [], edges: [edge.id] });
}

/** The screen point a drag started from, whichever kind of event React Flow handed over. Null for
 *  a gesture that carried no pointer at all (a multi-touch start), where the aim point falls back
 *  to the card's own centre. */
function pointerOf(event: MouseEvent | TouchEvent): XYPosition | null {
  if ('touches' in event) {
    const touch = event.touches[0];
    return touch ? { x: touch.clientX, y: touch.clientY } : null;
  }
  return { x: event.clientX, y: event.clientY };
}

/** Ties the capsule that was under the cursor to the chip it just became: the new chip plays the
 *  same one-shot arrival the accepted-continuation nodes do, and the marker expires on its own. */
function markArrived(attachmentId: string | null): void {
  if (attachmentId) useUiStore.getState().setSettleNodeIds([attachmentId]);
}

/** Where a connector's attachment chip will actually appear — its label point, the same one
 *  `DraftEdgeView` hangs its chip row from, so the capsule's lean and the landing dot can never
 *  disagree about the destination. */
function landingPointFor(
  document: DraftDocument,
  edge: DraftEdge,
  internalNode: (id: string) => InternalNode | undefined,
): XYPosition | null {
  const source = internalNode(edge.source);
  const target = internalNode(edge.target);
  if (!source || !target) return null;
  const byId = nodeIndex(document.nodes);
  const sourceRect = rectOfInternal(source, byId.get(edge.source));
  const targetRect = rectOfInternal(target, byId.get(edge.target));
  if (!sourceRect || !targetRect) return null;
  // A drag is in flight: routed the way the canvas draws the connector right now, which is as at
  // rest unless the dragged shape is one it detours around.
  return edgeLabelPoint(document, edge, sourceRect, targetRect, { interactionActive: true, moving: useUiStore.getState().movingNodeIds, own: true });
}

/** A capped step from `from` toward `to`, in screen pixels, rounded so sub-pixel drift never
 *  reaches the store. */
function leanToward(from: XYPosition, to: XYPosition | null, zoom: number): XYPosition {
  if (!to) return { x: 0, y: 0 };
  const dx = (to.x - from.x) * zoom;
  const dy = (to.y - from.y) * zoom;
  const distance = Math.hypot(dx, dy);
  if (distance < 1) return { x: 0, y: 0 };
  const scale = Math.min(CAPSULE_NUDGE_MAX_PX, distance) / distance;
  return { x: Math.round(dx * scale), y: Math.round(dy * scale) };
}

/** Shapes that join a fan-in when selected alongside the one a connection is dragged from. */
const FAN_IN_TYPES: ReadonlySet<DraftNode['type']> = new Set(['service', 'database', 'queue', 'actor', 'component', 'ellipse']);

/** A connection dropped on a shape: from every fan-in source when the drag carries them, else
 *  just the one it started from. */
function connectFrom(source: string, target: string, fanIn = useUiStore.getState().fanInSources): Drawn | null {
  // Brought back to the shape it started from, the drag was thought better of. With several selected
  // the others were joined to it all the same.
  if (source === target) return null;
  const editor = useEditorStore.getState();
  const made = fanIn ? editor.connectMany([source, ...fanIn], target) : [editor.connect(source, target)];
  const edges = made.flatMap((edge) => (edge ? [edge.id] : []));
  if (edges.length > 0) return { edges, made: true };
  // Refused, the two being joined already: the arrow that is there is the one this was about.
  const there = editor.document.edges.find((edge) => edge.source === source && edge.target === target);
  return there ? { edges: [there.id], made: false } : null;
}

/** Whether a tool in hand puts its shape down where this was clicked: the floor of a boundary, or a sequence. */
const takesAClick = (node: DraftNode | undefined): boolean => node !== undefined && (node.type === 'sequence' || isFloor(node));

/** The connectors a drag was about, and whether it is the drag that made them. */
interface Drawn {
  edges: string[];
  made: boolean;
}

/** Whether a point on screen is on the canvas itself, and not on a control over it or off the window. */
function isOnCanvas(point: { clientX: number; clientY: number }): boolean {
  return globalThis.document.elementFromPoint(point.clientX, point.clientY)?.closest('.react-flow') != null;
}

/** The release React Flow waits for on the document, for a line that will not be ended by its own. */
function releaseLine(at: { clientX: number; clientY: number } = { clientX: 0, clientY: 0 }): void {
  globalThis.document.dispatchEvent(new MouseEvent('mouseup', { view: window, bubbles: true, cancelable: true, clientX: at.clientX, clientY: at.clientY }));
}

/** See `onSelectionChange`: more reports than this inside the window is a feedback loop, not clicks. */
const SELECTION_BURST_WINDOW_MS = 300;
const SELECTION_BURST_LIMIT = 10;

interface ProjectionState {
  nodes: DraftRfNode[];
  edges: DraftRfEdge[];
  from: {
    document: DraftDocument;
    selectedNodes: ReadonlySet<string>;
    selectedEdges: ReadonlySet<string>;
    displayEdges: readonly DraftEdge[];
    interactive: boolean;
    carried: ReadonlySet<string>;
  } | null;
}

const EMPTY_VIEW: ProjectionState = { nodes: [], edges: [], from: null };

/**
 * Carries a dragged boundary's contents along with it. React Flow has no idea
 * `parentId` exists — this document-level containment concept never reaches
 * it (`projectNodes` never sets React Flow's own `parentId`/`parentNode`), so
 * a boundary's descendants are not part of React Flow's own drag gesture at
 * all. Each frame, every swept descendant is repositioned by the same delta
 * the boundary itself has moved, measured against the committed document
 * (which does not change mid-drag).
 */
function sweepDescendants(
  nodes: DraftRfNode[],
  swept: ReadonlyMap<string, readonly string[]>,
  doc: DraftDocument,
): DraftRfNode[] {
  if (swept.size === 0) return nodes;
  const byId = nodeIndex(doc.nodes);
  const liveGroups = new Map<string, DraftRfNode>();
  for (const node of nodes) if (swept.has(node.id)) liveGroups.set(node.id, node);
  const patches = new Map<string, { x: number; y: number }>();

  for (const [groupId, descendantIds] of swept) {
    const liveGroup = liveGroups.get(groupId);
    const docGroup = byId.get(groupId);
    if (!liveGroup || !docGroup) continue;
    const dx = liveGroup.position.x - docGroup.x;
    const dy = liveGroup.position.y - docGroup.y;
    if (dx === 0 && dy === 0) continue;
    for (const id of descendantIds) {
      const docNode = byId.get(id);
      if (docNode) patches.set(id, { x: docNode.x + dx, y: docNode.y + dy });
    }
  }
  if (patches.size === 0) return nodes;
  return nodes.map((node) => {
    const patch = patches.get(node.id);
    return patch ? { ...node, position: patch } : node;
  });
}

/** Make room's band: the room made (or closed), drawn across the whole canvas through the press point. */
const MakeRoomLine = memo(function MakeRoomLine({ line }: { line: MakeRoomBandLine }) {
  // Centred across its axis on where the view is (a number that holds while the view holds still),
  // so the band runs through the press point however far out the diagram is.
  const across = useViewportStore((state) => viewAcross(line.axis, state.transform, state.width, state.height));
  const style: CSSProperties = makeRoomBand(line, across);
  return <div className="dc-make-room-band" data-axis={line.axis} data-closing={line.delta < 0 ? 'true' : undefined} style={style} />;
});

/** How long the zoom must hold still before `--dc-zoom` follows it. */
const ZOOM_VARIABLE_SETTLE_MS = 140;

/**
 * Publishes the zoom as `--dc-zoom` on React Flow's root, for the few hit areas that must stay a
 * steady size on screen (`canvas.css`). Written from a store subscription — no React render per
 * zoom frame — in 5% steps, and only once the zoom has stopped moving.
 *
 * Every write restyles the whole canvas subtree (a custom property is inherited by every one of its
 * thousands of elements), which on a large diagram was 30–90 ms and happened on every step of a wheel
 * or pinch zoom — the hitches in an otherwise cheap gesture. What reads the value is hit-area sizing,
 * which nobody is exercising while the view is still moving, so it follows the zoom when it settles.
 * The first value is written at once: there is no earlier one to be stale against.
 *
 * The same subscription marks the root `data-zooming` while the zoom is moving, until it settles.
 * The diagram rides its own compositor layer so a pan or a drag costs one frame (`canvas.css`), but a
 * layer re-rasters whole at every new scale, which made each wheel-zoom step twice as slow; so the
 * layer is dropped for a zoom and comes back once it holds still. An attribute only restyles the one
 * element its selector names, unlike the inherited `--dc-zoom`.
 */
function useZoomVariable() {
  const { optionsStore, viewportStore } = useReactFlowStoreApi();
  useEffect(() => {
    let written: { node: HTMLElement; zoom: number } | null = null;
    let timer: number | undefined;
    let zooming: { node: HTMLElement; zoom: number; timer: number | undefined } | null = null;
    const settleZoom = () => {
      if (!zooming) return;
      zooming.node.removeAttribute('data-zooming');
      zooming.timer = undefined;
    };
    const followZoom = (domNode: HTMLElement | null, zoom: number) => {
      if (!domNode) return;
      if (zooming?.node !== domNode) {
        if (zooming) window.clearTimeout(zooming.timer);
        zooming = { node: domNode, zoom, timer: undefined };
        return;
      }
      if (zooming.zoom === zoom) return;
      zooming.zoom = zoom;
      if (zooming.timer === undefined) domNode.setAttribute('data-zooming', '');
      else window.clearTimeout(zooming.timer);
      zooming.timer = window.setTimeout(settleZoom, ZOOM_VARIABLE_SETTLE_MS);
    };
    const quantized = (transform: [number, number, number]) => Math.round(transform[2] * 20) / 20;
    const write = () => {
      timer = undefined;
      const { domNode } = optionsStore.getState();
      const { transform } = viewportStore.getState();
      // A room transition lands the camera once, then flies its layer. Publishing the inherited
      // hit-area scale during that flight restyled every shape halfway through the animation.
      if (domNode?.hasAttribute('data-depth-moving')) {
        timer = window.setTimeout(write, ZOOM_VARIABLE_SETTLE_MS);
        return;
      }
      const zoom = quantized(transform);
      if (!domNode || (written?.node === domNode && written.zoom === zoom)) return;
      domNode.style.setProperty('--dc-zoom', String(zoom));
      // The hit rings' sizes for this zoom, from their one definition (`hitRings.ts`) — written in
      // the same moment as `--dc-zoom`, so they cost no restyle of their own.
      for (const [name, value] of Object.entries(hitRingVariables(zoom))) domNode.style.setProperty(name, value);
      connectorOverlayOf(optionsStore).setZoom(zoom);
      // Semantic zoom (`zoomBand.ts`): one attribute on the root, restyled by `canvas.css`, so no
      // shape or connector subscribes to the camera to know how far out it is.
      const band = zoomBand(zoom);
      if (band) domNode.setAttribute('data-zoom-band', band);
      else domNode.removeAttribute('data-zoom-band');
      written = { node: domNode, zoom };
    };
    write();
    // The canvas element and the camera live in two of React Flow's stores; either changing is read alike.
    const follow = () => {
      const { domNode } = optionsStore.getState();
      const { transform } = viewportStore.getState();
      followZoom(domNode, transform[2]);
      if (written === null) {
        write();
        return;
      }
      if (timer !== undefined) window.clearTimeout(timer);
      // Back to the value already published: nothing to follow, so nothing is scheduled.
      timer = written.node === domNode && written.zoom === quantized(transform) ? undefined : window.setTimeout(write, ZOOM_VARIABLE_SETTLE_MS);
    };
    const offCamera = viewportStore.subscribe((state, previous) => {
      if (state.transform !== previous.transform) follow();
    });
    const offRoot = optionsStore.subscribe((state, previous) => {
      if (state.domNode !== previous.domNode) follow();
    });
    return () => {
      offCamera();
      offRoot();
      if (timer !== undefined) window.clearTimeout(timer);
      if (zooming) window.clearTimeout(zooming.timer);
      settleZoom();
    };
  }, [optionsStore, viewportStore]);
}

/** A host's name in the one-line "Attach to …" pill — a note can hold pages of text, and the pill
 *  never wraps, so anything past a short name would run off across the canvas. */
function truncateForAffordance(text: string): string {
  const firstLine = text.split('\n', 1)[0]!.trim();
  return firstLine.length > 40 ? `${firstLine.slice(0, 39)}…` : firstLine;
}

export interface CanvasProps {
  /**
   * Called when an armed tool is placed at a point on the canvas (toolbar click, or double-click
   * with a tool armed). `spliceEdgeId`: the click landed on a connector, so the new shape goes into
   * its middle.
   */
  onCreateAt?: (position: { x: number; y: number }, spliceEdgeId?: string) => void;
  /** The shape in hand was drawn by dragging: made exactly at this box (`DrawShapeLayer.tsx`). */
  onDrawShape?: (preset: Preset, box: Rect) => void;
  /**
   * Called instead of creating a node when a connection is dragged onto empty
   * canvas — the caller opens a small type picker and creates+connects once
   * the user chooses, rather than guessing a type immediately.
   */
  onQuickConnectMenu?: (
    sourceId: string,
    flowPosition: { x: number; y: number },
    screenPosition: { x: number; y: number },
    center: { x: number; y: number },
    /** The other selected shapes the drag carried, to be connected to whatever is chosen. */
    fanIn?: readonly string[],
  ) => void;
  /**
   * Called instead of `onCreateAt` when the canvas is double-clicked with no
   * tool armed — there is no default "blank" type to guess, so the caller
   * opens the same type picker `onQuickConnectMenu` uses, just with no
   * source node to wire up afterward.
   */
  onEmptyCanvasMenu?: (
    flowPosition: { x: number; y: number },
    screenPosition: { x: number; y: number },
  ) => void;
  /** Called when a linked Junction is clicked while presenting: go where it continues. */
  onFollowJunction?: (nodeId: string) => void;
}

/** What starts a gesture without moving the camera yet: in Present every plain click is one. */
const PRESS_EVENTS = new Set(['mousedown', 'pointerdown', 'touchstart']);

/**
 * The person's own hand on the camera where the app has been keeping it for them: a presentation's
 * guided framing, or the viewer holding the diagram whole. It stands down until asked back.
 */
function presenterMovedCamera(event: Event | null): void {
  if (!event) return;
  if (useEditorStore.getState().mode !== 'present' && !viewingIn(useUiStore.getState())) return;
  const ui = useUiStore.getState();
  if (ui.presentation.framing !== 'manual') ui.setPresentation({ framing: 'manual' });
}

const CanvasBody = memo(function CanvasBody({ onCreateAt, onDrawShape, onQuickConnectMenu, onEmptyCanvasMenu, onFollowJunction }: CanvasProps) {
  const document = useEditorStore((state) => state.document);
  // The lines there are to see: a folded recovery is out, and a collapsed boundary's are drawn to its card.
  const displayEdges = useEditorStore(drawnEdges);
  const selection = useEditorStore((state) => state.selection);
  const mode = useEditorStore((state) => state.mode);
  // Whether the presentation is singling something out. A scene (a step that lights nothing), a
  // room shown as a whole, and the opening and closing of a flow are presented with nothing
  // dimmed: the diagram as it is (`presentation/scene.ts`).
  const explainDimming = useEditorStore(dimming);
  // The viewer (`viewingIn`): the canvas is read, whatever the reason. A tap chooses what
  // to read about (`selectSharedNode`); nothing is dragged, connected or offered.
  const viewing = useUiStore(viewingIn);
  // A story being told (the editor's own presentation, or a flow read in the viewer), and where in
  // it: what its motion and its staging are styled by (`data-story`, `data-beat`). One attribute
  // each, so a beat costs no per-shape work.
  const story = useEditorStore((state) => (storyOn(state, viewing) ? stagingOf(state) : undefined));
  const beat = useEditorStore((state) => (storyOn(state, viewing) ? (beatOf(state.flowPlayback) ?? undefined) : undefined));
  // The opening and closing overviews light the whole path at full strength; a step lights one
  // interaction. One attribute on the container, so the switch costs no per-node work.
  const explainOverview = useEditorStore((state) => state.flowPlayback.active && state.flowPlayback.stage !== undefined);
  // The presentation's one accent — the flow's own colour when it has one, else the selection
  // colour — handed to every arrival ring, boundary outline and caption through a single variable.
  const explainAccent = useExplainAccent();
  const focusActive = useEditorStore((state) => state.focus.active);
  const traceActive = useUiStore((state) => state.traceIds !== null);
  // A flow merely selected (not presented) acts as a gentler lens — see
  // `docs/reference/architecture.md`'s "Flows and presentation". `lensFlow` owns the rule for when that
  // lens is on (never during Presentation/Focus, never for an empty flow).
  const lensActive = useEditorStore((state) => lensFlow(state) !== undefined);
  const outageActive = useEditorStore((state) => state.outage.active);
  // A step of the flow being told takes something down: the outage's states, none of a walk's chrome.
  const outageStaged = useEditorStore(outageStagedIn);
  const theme = useThemeValue();
  // A fresh object here would defeat React Flow's own memoized renderer on every drag frame.
  const connectionLineStyle = useMemo(() => ({ stroke: theme.selection, strokeWidth: 1.8 }), [theme.selection]);

  const { screenToFlowPosition, flowToScreenPosition, getNodes, getInternalNode, getZoom, setViewport, getViewport } =
    useReactFlow<DraftRfNode>();

  // The commands that change rooms hold no React Flow hook, and the store's own viewport hears only
  // gestures (`onMoveEnd` below): this canvas is where the camera really is (`liveCamera.ts`).
  const viewportApi = useReactFlowStoreApi().viewportStore;
  useEffect(
    () =>
      provideCamera(
        () => {
          const { width, height } = viewportApi.getState();
          return { camera: getViewport(), view: { width, height } };
        },
        (camera) => void setViewport(camera),
      ),
    [getViewport, setViewport, viewportApi],
  );

  // `defaultViewport` is read once, at mount — so stepping into or out of a shape has to move the
  // camera itself. Wherever a room was left, arriving in it frames all of it as Fit to view would:
  // it used to restore the room's own camera, and a room panned off to one side opened on an empty
  // corner of it.
  //
  // It restores a camera again now, but never the room's own stored one and never unconditionally:
  // only one a command asked for on the way here (`uiStore.arrival`: the view the room was left
  // with, coming back to it, or the frame of what a jump is going to), and only while that camera
  // still shows what it is for (`landingCamera`). Anything else is Fit to view, as above.
  //
  // Which room this *was* is remembered by value, not by a "first run" flag: React runs effects
  // twice on mount in development, and a flag would spend itself on the first run and then move
  // the camera on the second — for a move that never happened.
  const path = useEditorStore((state) => state.path);
  const shownPath = useRef<string | null>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = pathKey(path);
    if (shownPath.current === key) return;
    const first = shownPath.current === null;
    shownPath.current = key;
    if (first) return;
    const state = useEditorStore.getState();
    const duration = motionMs(DEPTH_MOVE_MS);
    const pane = paneRef.current?.getBoundingClientRect();
    // The compositor flight owns populated and empty rooms alike. An empty room used to start a
    // second camera animation here, racing the fixed camera underneath the departing picture.
    // It has taken the landing asked for, too: its effect runs before this one.
    const move = useUiStore.getState().depthTransition;
    if (duration > 0 && move && (move.direction === 'out' || move.nodeId === path[path.length - 1])) return;
    const landing = pane ? landingCamera(drawnNodes(state), pane, takeArrival(path), path.length > 0) : null;
    // An empty room starts where a new canvas does. Never a `fitView`: React Flow holds one with
    // nothing to measure and springs it on the first shape drawn in here (or, backing out first,
    // on the room left behind — overriding the camera it had just restored).
    if (!pane || !landing) {
      headingTo(state.document.viewport, duration);
      void setViewport(state.document.viewport, { duration });
      return;
    }
    // Direct store navigation has no picture to fly: move the camera itself instead. Until it gets
    // there, the landing is where the camera is for anything that asks (`liveCamera.ts`).
    headingTo(landing, duration);
    void setViewport(landing, { duration, ease: depthEase });
  }, [path, setViewport]);

  // A live session's presence and presenter-following. After the effect above on purpose: a
  // follower's camera for a room they were just taken to has to land after that room's own.
  useLivePresence(path);

  // The same `state.width`/`state.height` `useCommandContext.ts`'s `viewWidth`/`viewHeight` read —
  // zero until the pane's own `ResizeObserver` has measured it, which is exactly the "layout is
  // ready" signal `openFitDocumentId` below needs, with no observer of our own to set up or tear down.
  const openFitWidth = useViewportStore((state) => state.width);
  const openFitHeight = useViewportStore((state) => state.height);
  const openFitDocumentId = useUiStore((state) => state.openFitDocumentId);
  // The two fields the effect below reads of the document — it depends on those, not on the whole
  // document, which is a new object on every keystroke.
  const documentId = document.metadata.id;
  const documentNodes = shownNodes(document.nodes);
  const inRoom = path.length > 0;
  // Refines where an *opened* diagram starts, in a `useLayoutEffect` so it lands before the first
  // paint rather than after a visible frame at the saved (or default) camera — see `arriveWith` in
  // `useDocumentSession.ts` for who asks for this and why a mere reopen or a freshly created canvas
  // never does. One-shot: consuming `openFitDocumentId` back to `null` the moment it can run is what
  // keeps every later edit, autosave, or rerender of this same document from ever running it again.
  useLayoutEffect(() => {
    // Not a top-level open, or asking for a document that isn't (or is no longer) this one — a
    // second open racing ahead already pointed this at something else.
    if (inRoom || openFitDocumentId !== documentId) return;
    // The user (or the room-arrival effect above) already moved the camera since this document
    // arrived: nothing left here to override.
    if (useEditorStore.getState().liveViewport) {
      useUiStore.getState().clearOpenFit(documentId);
      return;
    }
    const bounds = boundsOf(documentNodes);
    if (!bounds) {
      // Nothing to fit — an empty diagram keeps its ordinary starting position.
      useUiStore.getState().clearOpenFit(documentId);
      return;
    }
    // The pane hasn't been measured yet. Leave the request pending rather than fit against a stale
    // zero — this effect runs again the moment `openFitWidth`/`openFitHeight` have real values.
    if (openFitWidth <= 0 || openFitHeight <= 0) return;
    const viewport = openFitViewport(bounds, { width: openFitWidth, height: openFitHeight });
    if (viewport) void setViewport(viewport, { duration: 0 });
    useUiStore.getState().clearOpenFit(documentId);
  }, [inRoom, openFitDocumentId, documentId, documentNodes, openFitWidth, openFitHeight, setViewport]);
  // This canvas's diagram is the one arriving behind the opening veil: `OpeningWatch` is mounted
  // for that moment only, to say when it is drawn.
  const arriving = useUiStore((state) => state.opening?.id === documentId);

  const tracing = useUiStore((state) => state.flowTrace !== null);
  // One answer for everything that draws: the editor is on screen, nothing is being presented
  // (`store/authoring.ts`), and no flow is being traced. Never `mode` alone: the viewer is not a
  // presentation, and asked of `mode` it would be handed handles and menus.
  const authoring = useAuthoring();
  const interactive = authoring && !tracing;
  const recoveryConnect = useUiStore((state) => state.recoveryConnect);
  const finishRecoveryConnect = useCallback((targetId: string) => {
    const ui = useUiStore.getState();
    const gesture = ui.recoveryConnect;
    if (!gesture) return;
    const editor = useEditorStore.getState();
    const actionId = editor.addCompensation(gesture.parentEdgeId, targetId);
    if (!actionId) {
      ui.notify('Choose a different service or external system for the recovery action.');
      return;
    }
    ui.setRecoveryConnect(null);
    ui.setQuietEdge(null);
    // Keep the newly drawn arrow in view. Its marker opens the compact editor on demand.
    editor.setSelection({ nodes: [], edges: [] });
  }, []);
  const onRecoveryNodeClick = useCallback((event: React.MouseEvent, node: { id: string }) => {
    if (useUiStore.getState().recoveryConnect) {
      event.preventDefault();
      event.stopPropagation();
      finishRecoveryConnect(node.id);
    } else if (interactive && placeComposing(screenToFlowPosition({ x: event.clientX, y: event.clientY }))) {
      // Placing a replica or a standby by hand: a click anywhere, a Boundary or a shape included,
      // says where it goes. The plan decides whether that place can take it.
    } else if (interactive && useUiStore.getState().junctionPlacing) {
      // On a Boundary too: it covers the pane, and "inside this section" is where a counterpart or
      // a drawing usually goes. On any other shape the click places nothing and selects it, as it
      // always does (`placeInHand`): that is how someone picks the shape to look inside on the way
      // to a deeper view.
      placeInHand(screenToFlowPosition({ x: event.clientX, y: event.clientY }), nodeIndex(useEditorStore.getState().document.nodes).get(node.id)?.type ?? 'service');
    } else if (useEditorStore.getState().mode === 'present' && nodeIndex(useEditorStore.getState().document.nodes).get(node.id)?.link) {
      // Nothing is selectable while presenting, so a click on a linked Junction can mean only one
      // thing: go where it continues (or show the places, when there are several). Any other shape
      // is left to what a click on it already meant.
      onFollowJunction?.(node.id);
    } else if (viewing) selectSharedNode(event, node);
    // During an outage walk a plain click on something that runs takes it down: the walk is for
    // trying one shape after another. A modified click still only selects.
    // A walk carried into Present is steered the same way; nothing else there answers a click.
    else if ((interactive || presentingWalk()) && useEditorStore.getState().outage.active && !useUiStore.getState().armed && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
      const editor = useEditorStore.getState();
      if (editor.outage.down !== node.id && mayTakeDown(editor.document.nodes, node.id)) editor.takeDown(node.id);
    }
    else if (
      interactive &&
      useUiStore.getState().armed &&
      // …and on a sequence, where a shape tool adds a participant (`EditorScreen`'s `createAt`).
      takesAClick(nodeIndex(useEditorStore.getState().document.nodes).get(node.id))
    ) {
      // A tool armed and clicked inside a boundary places there, as on empty canvas; the boundary
      // covering the pane swallowed the click and the tool stayed armed with nothing placed.
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      onCreateAt?.({ x: Math.round(position.x - 88), y: Math.round(position.y - 34) });
    }
  }, [interactive, finishRecoveryConnect, onCreateAt, onFollowJunction, screenToFlowPosition, viewing]);
  useContinuation(interactive);

  // The Pencil: drawing claims the pointer only while it is in hand on a canvas being drawn on.
  const pencil = useUiStore((state) => state.pencil);
  const armedShape = useUiStore((state) => state.armed !== null);
  const placing = useUiStore((state) => (interactive ? state.junctionPlacing : null));
  // A part in hand in a view that will not take it (its own, one that already shows it) is not
  // about to be placed: the pointer stays as it was. Constant `false` with nothing in hand.
  const placingRefusedHere = useEditorStore((state) => placingRefused(state, placing));
  const placingJunction = placing !== null && !placingRefusedHere;
  const drawing = interactive && pencil !== null && !outageActive;
  useInkInput(paneRef, drawing);

  useZoomVariable();
  useHoverTrace(mode === 'edit');
  useMakeRoom(paneRef);
  const arrowInHand = useUiStore((state) => interactive && state.arrow !== null);
  const makeRoomLine = useUiStore((state) => state.makeRoom?.line ?? null);
  const makingRoom = useUiStore((state) => state.makeRoom !== null);
  // With a tool in hand a drag that starts on a locked shape is the tool's, and moves nothing.
  useLockedDrag(paneRef, interactive && !drawing && !armedShape && !arrowInHand && !makingRoom);
  useChangeFeedback();

  const [guides, setGuides] = useState<Guide[]>([]);
  const attachArmedTarget = useUiStore((state) => state.attachArmedTarget);
  const attachTarget = attachArmedTarget ? nodeIndex(document.nodes).get(attachArmedTarget) : undefined;
  /** A boolean, not the capsule itself: this only widens the connector hit corridor for the
   *  length of the gesture, so it flips twice per drag and never re-renders on the nudge. */
  const carryingCapsule = useUiStore((state) => state.dragCapsule !== null || state.spliceDrag);

  /** Rectangles of everything not being dragged, and the connectors to them, rebuilt once per gesture. */
  const dragSnap = useRef<DragSnapContext>(NO_DRAG_SNAP);
  const draggingIds = useRef<Set<string>>(new Set());
  /** Where the gesture's frames have put what it moves: what a drop commits (`dragStream.ts`). */
  const streamed = useRef<Streamed>(new Map());
  /** Same idea for a resize gesture — resize starts inside `DraftNodeView`,
   *  not `onNodeDragStart`, so this is (re)built lazily, the first frame a
   *  new resizing node id is seen, rather than eagerly at gesture start. */
  const resizeStaticRects = useRef<Neighbour[]>([]);
  const resizingNodeId = useRef<string | null>(null);
  /** Dragged boundary id → its descendant ids, for the current gesture only. */
  const sweptDescendants = useRef<Map<string, string[]>>(new Map());
  /**
   * React Flow skips `onNodeDragStop` for a drag it aborts: a second touch landing mid-drag, or the
   * node under the pointer vanishing. The gesture's undo bracket and `interactionActive` would then
   * stay open, and every later edit would skip history until some other drag closed them. So the
   * drag finishes itself on exactly those two conditions — React Flow's own — rather than on a
   * release, which its drag handler swallows (`stopImmediatePropagation` on `mouseup`).
   */
  const grabbedId = useRef<string | null>(null);
  const stopWatchingTouches = useRef<(() => void) | null>(null);
  const finishDrag = useRef<() => void>(() => {});
  /** Same indirection as `finishDrag` above, for the Escape listener a drag installs: the listener
   *  is bound once at drag start, but the callback it should reach is rebuilt on every render. */
  const cancelDrag = useRef<() => void>(() => {});
  /** The one-id exclusion set a dragged card's attach evaluation is handed, for as long as it is the
   *  card being dragged — `evaluateAttachCandidates` caches its candidates against it. */
  const attachExclude = useRef<{ id: string; ids: ReadonlySet<string> } | null>(null);
  /**
   * Attach-arming dwell: while the pointer sits still, React Flow fires no
   * further drag events at all, so elapsed time can't be checked from inside
   * `onNodesChange` — it must be a real timer, armed independently once a
   * frame reports the dragged node's centre sitting over a candidate.
   */
  const dwellTimer = useRef<number | null>(null);
  const dwellTargetId = useRef<string | null>(null);
  /** The screen point the last connector hit-test ran at, while a note/code card is over no node.
   *  `elementsFromPoint` forces a layout, so it isn't repeated until the card has moved a few
   *  pixels; null whenever the previous frame took any other branch, so re-entry always probes. */
  const lastEdgeProbe = useRef<{ screen: XYPosition; flow: XYPosition } | null>(null);
  /** Where the right mouse button went down, in screen coordinates — compared against the native
   *  `contextmenu` event's own position to tell a stationary right-click from a right-drag. */
  const rightPointerDown = useRef<{ x: number; y: number } | null>(null);
  /** A touch/pen press being timed for a long-press, and the one that just fired — whose trailing
   *  `click` must not reach the canvas (it would deselect what the menu is for, or close the menu). */
  const longPress = useRef<{ x: number; y: number; target: EventTarget | null; timer: number } | null>(null);
  const longPressFired = useRef(false);
  /** What the last press was made with — a tap on empty canvas is answered differently from a click. */
  const lastPressPointerType = useRef<string>('mouse');
  /**
   * The aim point of a note/code drag: where on the card the grab landed, in flow units from its
   * own top-left. Recorded once, then added to the card's live position every frame — the card
   * moves by the pointer delta, so this tracks the pointer exactly without a pointer listener of
   * its own, and stays correct through zoom, pan and auto-pan for free.
   *
   * It is what the card is aimed *with*: attach targets are tested against this point rather than
   * against the card's (now unpainted) rectangle, so what arms is always whatever the capsule is
   * sitting on. See `dragCapsule.ts`.
   */
  const grabOffset = useRef<XYPosition | null>(null);
  /** The card's position when the grab started — the baseline for the movement threshold that
   *  keeps a card resting on a shape from collapsing the instant it is touched. */
  const grabOrigin = useRef<XYPosition | null>(null);
  const capsule = useRef<CapsuleState>(EXPANDED);
  /** The capsule's lean toward an armed connector's landing point, in screen pixels. Recomputed
   *  only on the throttled edge probe, never per frame. */
  const nudge = useRef<XYPosition>({ x: 0, y: 0 });
  /** The rect of whatever caused the current collapse, for the release margin to measure against —
   *  one rect test per frame instead of a second pass over every candidate. */
  const capsuleHostRect = useRef<Rect | null>(null);
  /**
   * Escape during a drag. React Flow has no cancel of its own and keeps streaming position
   * changes until the pointer is released, so cancelling is two halves: this flag makes
   * `onNodesChange` drop those changes (which is what actually pins the card), and makes
   * `onNodeDragStop` skip the commit entirely. Nothing was written to the document mid-gesture,
   * so `endInteraction` finds it unchanged and records no history entry.
   */
  const dragCancelled = useRef(false);
  const stopWatchingEscape = useRef<(() => void) | null>(null);
  /**
   * Escape while a new connector is being dragged out. Same shape as `dragCancelled`, for the same
   * reason: React Flow has no cancel of its own and completes the connection on release wherever it
   * lands, so cancelling is vetoing that (`onConnect` and `onConnectEnd` both check this) and
   * hiding the live line, which React Flow would otherwise keep redrawing on every move.
   */
  const connectCancelled = useRef(false);
  /** Abandons the connector being drawn from a handle, if one is; set while one is. */
  const cancelConnect = useRef<(() => void) | null>(null);
  // Access taken away mid-gesture (`commands/experience.ts`): what React Flow is tracking is let go
  // of here, since the store cannot see it. The drag is put back and the connector is not made.
  useEffect(
    () =>
      onCancelGestures(() => {
        cancelDrag.current();
        cancelConnect.current?.();
        cancelResize();
      }),
    [],
  );
  const stopWatchingConnect = useRef<(() => void) | null>(null);
  /** Where the line being drawn is, on screen: React Flow asks about a connection without saying. */
  const connectPointer = useRef<{ x: number; y: number } | null>(null);
  const [connectionCancelled, setConnectionCancelled] = useState(false);
  const rfStore = useReactFlowStoreApi().optionsStore;
  const clearDwell = useCallback(() => {
    if (dwellTimer.current !== null) {
      window.clearTimeout(dwellTimer.current);
      dwellTimer.current = null;
    }
    dwellTargetId.current = null;
  }, []);
  // Every other call site clears the dwell timer at a specific gesture
  // event; nothing previously cleared it if `Canvas` itself unmounted
  // mid-dwell (e.g. closing the document mid-drag).
  useEffect(() => clearDwell, [clearDwell]);

  /** Puts the dragged card back on screen and forgets everything the capsule was tracking. Called
   *  from every way a gesture can end — a drop, Escape, an abort, unmount. */
  const clearCapsule = useCallback(() => {
    capsule.current = EXPANDED;
    capsuleHostRect.current = null;
    nudge.current = { x: 0, y: 0 };
    grabOffset.current = null;
    grabOrigin.current = null;
    clearPathCache();
    useUiStore.getState().setDragCapsule(null);
    useUiStore.getState().setSequenceAttachmentTarget(null);
  }, []);
  useEffect(() => clearCapsule, [clearCapsule]);

  const selectedNodes = useIdSet(selection.nodes);
  const selectedEdges = useIdSet(selection.edges);
  // Changes twice a gesture, as a shape is taken hold of and as it is let go: never on a frame between.
  const carried = useUiStore((state) => state.movingNodeIds);

  // React Flow's own marquee (rubber-band) selection state — see `onEdgesChange`
  // for why this is read here.
  const userSelectionActive = useOptionsStore((state) => state.userSelectionActive);

  /**
   * The rendered arrays are derived from the document during render rather than
   * synced in an effect, so a document change costs one render instead of two.
   * `from` records the inputs the current projection was built from; while a
   * drag is in flight the document does not change, so the live positions in
   * `view` are left alone.
   */
  const [view, setView] = useState<ProjectionState>(EMPTY_VIEW);

  if (
    view.from === null ||
    // `projectNodes`/`projectEdges` only ever read `document.nodes`/`document.edges`, so a
    // metadata-only document swap (e.g. adopting a cross-tab rename mid-drag) must not retrigger
    // this — it would rebuild every node/edge from their last-committed geometry, snapping a live
    // drag back to its pre-gesture position for a frame even though nothing it renders changed.
    view.from.document.nodes !== document.nodes ||
    view.from.document.edges !== document.edges ||
    view.from.displayEdges !== displayEdges ||
    view.from.selectedNodes !== selectedNodes ||
    view.from.selectedEdges !== selectedEdges ||
    view.from.carried !== carried ||
    view.from.interactive !== interactive
  ) {
    const options = { selectedNodes, selectedEdges, interactive, carried };
    const from = view.from;
    // Each half only when its own inputs moved: a click on a shape needn't revisit 800 connectors.
    // A connector's reading names its shapes, so the edges follow a node change too.
    const nodesStale =
      from === null || from.document.nodes !== document.nodes || from.selectedNodes !== selectedNodes || from.interactive !== interactive;
    const edgesStale =
      from === null ||
      from.document.nodes !== document.nodes ||
      from.document.edges !== document.edges ||
      from.displayEdges !== displayEdges ||
      from.selectedEdges !== selectedEdges ||
      from.carried !== carried ||
      // Two of them do ask which shapes are selected (`edgeZIndexOf`): those of a shape being carried,
      // which React Flow selects only after it has said the drag began, and those drawn into a sequence.
      (from.selectedNodes !== selectedNodes &&
        (carried.size > 0 || displayEdges.some((edge) => edge.sourceAnchor?.participantId || edge.targetAnchor?.participantId))) ||
      from.interactive !== interactive;
    setView((current) => ({
      nodes: nodesStale ? projectNodes(document, current.nodes, options) : current.nodes,
      edges: edgesStale ? projectEdges(document, current.edges, options, displayEdges) : current.edges,
      from: { document, selectedNodes, selectedEdges, displayEdges, interactive, carried },
    }));
  }

  const { nodes, edges } = view;
  const setNodes = useCallback(
    (update: (current: DraftRfNode[]) => DraftRfNode[]) =>
      setView((current) => {
        const next = update(current.nodes);
        return next === current.nodes ? current : { ...current, nodes: next };
      }),
    [],
  );

  /**
   * A piece of architecture held over a sequence joins it as a participant when dropped, and goes
   * back to where it was: it belongs to the architecture, and only stands in the sequence.
   *
   * Armed like every other drop here — deliberately. The shape's centre has to rest inside the
   * sequence for the same dwell a note needs over a shape, and while it is armed a line shows where
   * the participant would stand, so a shape merely carried across a sequence never ends up in it.
   */
  const sequenceDwell = useRef<{ hostId: string; index: number; timer: number } | null>(null);
  const clearSequenceDrop = useCallback(() => {
    if (sequenceDwell.current) window.clearTimeout(sequenceDwell.current.timer);
    sequenceDwell.current = null;
    useUiStore.getState().setSequenceDropTarget(null);
  }, []);
  // The dwell is a real timer, so a canvas unmounting under it must not leave it to fire into the
  // store afterwards.
  useEffect(() => clearSequenceDrop, [clearSequenceDrop]);
  const armSequenceDrop = useCallback(
    (changes: readonly NodeChange<DraftRfNode>[]) => {
      const ui = useUiStore.getState();
      if (dragCancelled.current || draggingIds.current.size !== 1 || sweptDescendants.current.size !== 0) return clearSequenceDrop();
      const [draggedId] = draggingIds.current;
      const { nodes } = useEditorStore.getState().document;
      const dragged = nodeIndex(nodes).get(draggedId!);
      const change = changes.find((candidate) => candidate.type === 'position' && candidate.id === draggedId);
      const position = change?.type === 'position' ? change.position : undefined;
      // The drag's last frame carries no position; what was armed a moment ago still stands.
      if (!position) return;
      if (!dragged || !isLinkable(dragged) || ui.attachArmedTarget || ui.attachArmedEdgeTarget || ui.spliceArmedEdgeTarget) return clearSequenceDrop();
      const centre = centerOf({ ...position, width: dragged.width, height: dragged.height });
      let host: DraftNode | undefined;
      for (const node of sequenceNodes(nodes)) {
        if (!pointInBox(centre, node)) continue;
        if (!host || node.z >= host.z) host = node;
      }
      const sequence = host?.sequence;
      // Not twice: a shape that already stands in this sequence is only being moved past it.
      if (!host || !sequence || sequence.participants.length >= LIMITS.maxSequenceParticipants || sequence.participants.some((participant) => participant.ref === dragged.id)) {
        return clearSequenceDrop();
      }
      const index = participantIndexAt(sequenceLayoutFor(host, sizingContext()), centre.x - host.x);
      // A shape that is part of a diagram stays in it and is stood in for. One with nothing attached
      // to it is simply being put into the sequence: leaving a copy behind would be a duplicate.
      const stays = isPartOfDiagram(useEditorStore.getState().document, dragged);
      if (ui.sequenceDropTarget?.nodeId === host.id) return ui.setSequenceDropTarget({ nodeId: host.id, index, stays });
      if (sequenceDwell.current?.hostId === host.id) {
        sequenceDwell.current.index = index;
        return;
      }
      clearSequenceDrop();
      const hostId = host.id;
      sequenceDwell.current = {
        hostId,
        index,
        timer: window.setTimeout(() => {
          const waiting = sequenceDwell.current;
          if (waiting?.hostId === hostId) useUiStore.getState().setSequenceDropTarget({ nodeId: hostId, index: waiting.index, stays });
        }, ATTACH_DWELL_MS),
      };
    },
    [clearSequenceDrop],
  );

  /**
   * Position and size changes stream in per frame while a gesture runs.
   *
   * Snapping is applied to the change *before* it is applied, rather than by
   * repositioning the node afterwards: React Flow derives each frame's position
   * from the pointer delta against its own stored origin, so a correction
   * applied after the fact is simply overwritten on the next frame, and the
   * node ends up somewhere between the two.
   *
   * The document is only written when the gesture ends, which is what makes one
   * drag one undo entry and stops autosave firing sixty times a second.
   */
  const onNodesChange = useCallback(
    (changeset: NodeChangeset<DraftRfNode>) => {
      let changes = changeset.toArray();
      // A marquee picks by where a shape is, whether or not it can be seen. One a built-up telling
      // being followed has not reached is not there to pick: its selection is refused here, before
      // React Flow's copy of the shape can say it is selected (`onSelectionChange` reads that copy).
      const built = buildUpOf(useEditorStore.getState());
      if (built && built.unseenNodes.size > 0 && changes.some((change) => change.type === 'select')) {
        changes = changes.filter((change) => !(change.type === 'select' && change.selected && built.unseenNodes.has(change.id)));
        if (changes.length === 0) return;
      }
      // A cancelled drag (Escape) still receives frames until the pointer is released — React
      // Flow has no cancel of its own. Dropping their position changes is what pins the card
      // where `onDragCancel` put it back; everything else (a dimensions change, a selection
      // change) still applies normally.
      if (dragCancelled.current && draggingIds.current.size > 0) {
        const moving = draggingIds.current;
        changes = changes.filter((change) => !(change.type === 'position' && moving.has(change.id)));
        if (changes.length === 0) return;
      }
      const gesture = resizeInHand();
      // So does a resize given up (`resizeGesture.ts`), and one whose grips went away under it. The
      // last of its frames is the release, which ends it and commits nothing.
      const givenUp = changes.find((change) => change.type === 'dimensions' && change.resizing !== undefined && (gesture?.id !== change.id || gesture.cancelled));
      if (givenUp?.type === 'dimensions') {
        if (givenUp.resizing === false) {
          endResize();
          resizingNodeId.current = null;
          resizeStaticRects.current = [];
        }
        changes = changes.filter((change) => change !== givenUp && !(change.type === 'position' && change.id === givenUp.id));
        if (changes.length === 0) return;
      }
      // Per id, not `getNodes()`: that copies every node on every frame of a drag.
      const nodeById: NodeLookup = (id) => getInternalNode(id);
      // The same pull on screen at every zoom, and none at all while Alt is held.
      const frame = { zoom: getZoom(), bypass: snapBypassed() };
      const snappedMove = snapChanges(changes, nodeById, dragSnap.current, frame);

      // A dimensions change appears on every frame of a resize gesture,
      // including the terminal one (`resizing: false`) that commits to the
      // document — the static rects must still be populated for that frame,
      // so the reset below happens *after* this frame's snap, not before it.
      // `resizing !== undefined` is what distinguishes an actual NodeResizer
      // gesture from React Flow's own auto-measurement dimension changes
      // (fired on mount, or whenever a node's DOM size changes for any other
      // reason), which never carry that field — without this guard, opening
      // a diagram whose nodes happen to already be aligned would arm the
      // resize-snap machinery and show guides for a gesture that never
      // happened.
      const dimChange = changes.find(
        (change): change is Extract<NodeChange<DraftRfNode>, { type: 'dimensions' }> =>
          change.type === 'dimensions' && Boolean(change.dimensions) && change.resizing !== undefined,
      );
      if (dimChange && resizingNodeId.current !== dimChange.id) {
        resizingNodeId.current = dimChange.id;
        const nodes = drawnNodes(useEditorStore.getState());
        const resizing = nodeIndex(nodes).get(dimChange.id);
        resizeStaticRects.current = resizing ? neighboursOf(nodes, resizing) : [];
      }
      const resized = dimChange && nodeIndex(useEditorStore.getState().document.nodes).get(dimChange.id);
      const snapped = snapResizeChanges(
        gesture && resized && dimChange.resizing ? withCorner(gesture, snappedMove.changes, resized) : snappedMove.changes,
        nodeById,
        resizeStaticRects.current,
        nodeIndex(useEditorStore.getState().document.nodes),
        frame,
        gesture?.shown,
      );
      if (gesture && resized && dimChange.resizing) streamResize(gesture, snapped.changes, resized);
      // A move and a resize are never in progress in the same gesture, so at
      // most one side of this ever has guides to show. The terminal resize
      // frame (`resizing: false`) still reports a snap-adjusted dimensions
      // change here, but the gesture is over — showing its guide would leave
      // it stuck on screen forever, since (unlike a drag) nothing else ever
      // runs to clear it afterward.
      const guides =
        dimChange?.resizing === false
          ? NO_GUIDES
          : snapped.guides.length === 0
            ? snappedMove.guides
            : snappedMove.guides.length === 0
              ? snapped.guides
              : [...snappedMove.guides, ...snapped.guides];

      if (dimChange?.resizing === false) {
        endResize();
        resizingNodeId.current = null;
        resizeStaticRects.current = [];
      }

      // Attach-arming only applies to a genuine single-node drag — never a
      // multi-select move, and never the sweep a dragged boundary causes.
      let probingEdges = false;
      // Whether this frame leaves the dragged card collapsed into its capsule. Decided from the
      // same aim point that decides arming, so the capsule is never sitting on one thing while
      // something else is armed.
      let capsuleInside = false;
      /** The dragged card and where it is aimed, when this frame could collapse it at all. */
      let capsuleSubject: { node: DraftNode; aim: XYPosition } | null = null;
      if (!dragCancelled.current && draggingIds.current.size === 1 && sweptDescendants.current.size === 0) {
        const [draggedId] = draggingIds.current;
        const state = useEditorStore.getState();
        const draggedDoc = nodeIndex(state.document.nodes).get(draggedId!);
        const posChange = snapped.changes.find(
          (change) => change.type === 'position' && change.id === draggedId,
        );
        const livePosition = posChange?.type === 'position' ? posChange.position : undefined;
        // A frame with no real position for the dragged node — notably React
        // Flow's own drag-end pseudo-frame, which only flips `dragging` to
        // false and carries no `position` at all — must not re-evaluate
        // arming by falling back to the node's stale, still-uncommitted
        // document position: that silently overwrites whatever the last real
        // move frame correctly armed with a result computed for the wrong
        // (pre-drag) location, moments before `onNodeDragStop` reads it.
        // Leaving the existing armed state untouched here is what fixed a
        // real, reproducible failure to attach a dragged note/code card onto
        // a connector right at the very end of the gesture.
        // A card that itself carries attachments can't become one — an attachment has no
        // attachments of its own, so folding it in would silently drop them. It just moves.
        if (draggedDoc?.attachments?.length) {
          clearDwell();
          useUiStore.getState().setAttachArmedTarget(null);
          useUiStore.getState().setAttachArmedEdgeTarget(null);
          useUiStore.getState().setSequenceAttachmentTarget(null);
        } else if (draggedDoc && livePosition) {
          const liveRect: Rect = { ...livePosition, width: draggedDoc.width, height: draggedDoc.height };
          const collapsible = draggedDoc.type === 'note' || draggedDoc.type === 'code';
          // The point the card is aimed with. Falls back to its centre before a grab offset is
          // known (a drag started some way that carried no pointer event), which is what this
          // always used.
          const offset = grabOffset.current;
          const aim =
            collapsible && offset
              ? { x: livePosition.x + offset.x, y: livePosition.y + offset.y }
              : centerOf(liveRect);
          // A Note/Code card is tested as a point, not as its rectangle: its rectangle is not on
          // screen while the capsule stands in for it, so arming off it would highlight targets
          // nowhere near what the user is pointing at. A zero-size rect runs the *existing*
          // evaluation unchanged and yields exactly the semantics this wants — no overlap winner
          // (`overlapArea` is 0), so every shape arms through the deliberate dwell instead.
          const probeRect: Rect = collapsible ? { x: aim.x, y: aim.y, width: 0, height: 0 } : liveRect;
          // Only past a real movement threshold. Grabbing a note that already rests on a shape
          // would otherwise collapse it before the pointer had moved at all — the card would
          // simply vanish on mousedown.
          const origin = grabOrigin.current;
          const movedFar =
            origin !== null &&
            Math.hypot(livePosition.x - origin.x, livePosition.y - origin.y) * getZoom() >=
              CAPSULE_MOVE_THRESHOLD_PX;
          if (collapsible && offset && movedFar) capsuleSubject = { node: draggedDoc, aim };
          // Only a Note, Code or Text card can arm anything. Every other shape skips the evaluation
          // and the exclusion set it asks for, on every frame of its drag; the set is one id, kept
          // for the gesture rather than built again per frame.
          let overlapId: string | null = null;
          let centerHitId: string | null = null;
          if (isAttachableType(draggedDoc.type)) {
            if (attachExclude.current?.id !== draggedDoc.id) attachExclude.current = { id: draggedDoc.id, ids: new Set([draggedDoc.id]) };
            ({ overlapId, centerHitId } = evaluateAttachCandidates(probeRect, draggedDoc.type, drawnDocument(state), attachExclude.current.ids));
          }

          // The message under the cursor is more specific than its sequence frame. Outside its
          // hit area, the usual shape/connector drop behavior still applies.
          const host = collapsible && movedFar && !centerHitId && !overlapId
            ? sequenceNodes(drawnNodes(state)).reduce<DraftNode | undefined>((top, node) => {
              if (!pointInBox(aim, node)) return top;
              return !top || node.z >= top.z ? node : top;
            }, undefined)
            : undefined;
          const hit = host?.type === 'sequence'
            ? hitSequence(sequenceLayoutFor(host, sizingContext()), aim.x - host.x, aim.y - host.y)
            : null;
          const message = hit?.kind === 'message' && host?.sequence
            ? selectSequenceMessage(state.document, host.id, hit.id)
            : undefined;
          const messageTarget = message && host && hasAttachmentRoom(message, 'edge') ? { nodeId: host.id, messageId: message.id } : null;
          useUiStore.getState().setSequenceAttachmentTarget(messageTarget);
          if (messageTarget) {
            clearDwell();
            capsuleInside = true;
            capsuleHostRect.current = null;
            nudge.current = { x: 0, y: 0 };
            useUiStore.getState().setAttachArmedTarget(null);
            useUiStore.getState().setAttachArmedEdgeTarget(null);
          } else if (overlapId) {
            clearDwell();
            useUiStore.getState().setAttachArmedTarget(overlapId);
            useUiStore.getState().setAttachArmedEdgeTarget(null);
          } else if (centerHitId) {
            capsuleInside = true;
            const host = nodeIndex(state.document.nodes).get(centerHitId);
            if (host) capsuleHostRect.current = { x: host.x, y: host.y, width: host.width, height: host.height };
            if (dwellTargetId.current !== centerHitId) {
              clearDwell();
              dwellTargetId.current = centerHitId;
              dwellTimer.current = window.setTimeout(() => {
                if (dwellTargetId.current === centerHitId) {
                  useUiStore.getState().setAttachArmedTarget(centerHitId);
                }
              }, ATTACH_DWELL_MS);
            }
            // Armed for a stale target (an overlap winner that no longer
            // applies, or a previous dwell target) while this dwell is still
            // pending is not a valid armed state — only the dwell firing (or
            // an overlap hit above) may arm this exact target.
            const armed = useUiStore.getState().attachArmedTarget;
            if (armed !== null && armed !== centerHitId) useUiStore.getState().setAttachArmedTarget(null);
            useUiStore.getState().setAttachArmedEdgeTarget(null);
          } else if (draggedDoc.type === 'note' || draggedDoc.type === 'code') {
            // No node claimed this drop — a note/code card dragged onto a connector's own
            // hit corridor folds it into that connector's attachment instead. Reuses the exact
            // same corridor a click already uses (`findEdgeDropCandidate`), so this is precise
            // enough to arm instantly, the same way a strong node overlap does above — no dwell.
            clearDwell();
            useUiStore.getState().setAttachArmedTarget(null);
            probingEdges = true;
            const flowPoint = aim;
            const screenPoint = flowToScreenPosition(flowPoint);
            const lastProbe = lastEdgeProbe.current;
            // Flow space too: an auto-pan near the viewport edge slides connectors under a card
            // whose screen position hasn't changed.
            if (
              !lastProbe ||
              Math.hypot(screenPoint.x - lastProbe.screen.x, screenPoint.y - lastProbe.screen.y) >= EDGE_PROBE_STEP_PX ||
              Math.hypot(flowPoint.x - lastProbe.flow.x, flowPoint.y - lastProbe.flow.y) >= EDGE_PROBE_STEP_PX
            ) {
              lastEdgeProbe.current = { screen: screenPoint, flow: flowPoint };
              const edgeId = findEdgeDropCandidate(screenPoint.x, screenPoint.y, draggedDoc.id, flowPoint);
              const edge = edgeId ? drawnEdge(state, edgeId) : undefined;
              // The card's own connectors never arm: attaching removes the card, and them with it.
              const canAttach =
                edge !== undefined &&
                edge.source !== draggedDoc.id &&
                edge.target !== draggedDoc.id &&
                // A line that stands for several connectors has no one of them for a note to be about.
                edgesBehind(edge).length === 1 &&
                hasAttachmentRoom(edge, 'edge');
              useUiStore.getState().setAttachArmedEdgeTarget(canAttach ? edge.id : null);
              // A connector has no rect to hold a release margin against, so the corridor itself
              // is the margin — already generously widened for the length of this gesture (see
              // `.dc-canvas[data-attach-drag]`), and the minimum hold covers a fast crossing.
              if (canAttach) capsuleHostRect.current = null;
              // The capsule leans toward the exact spot the chip will appear — the connector's
              // own label point, the same one `DraftEdgeView` hangs its chip row from, so the
              // lean and the landing dot always agree. Capped hard: this is a hint that the drop
              // has a destination, not a real magnet that would fight the pointer.
              nudge.current = canAttach && edge ? leanToward(flowPoint, landingPointFor(drawnDocument(state), edge, getInternalNode), getZoom()) : { x: 0, y: 0 };
            }
            capsuleInside = useUiStore.getState().attachArmedEdgeTarget !== null;
          } else if (useUiStore.getState().spliceDrag) {
            // An unconnected Queue, Data Store, Service, Component or Junction held over a
            // connector goes into the middle of it on drop. Aimed with the pointer, the same point
            // a person reads as "on the line", through the same corridor a note/code card uses.
            clearDwell();
            useUiStore.getState().setAttachArmedTarget(null);
            useUiStore.getState().setAttachArmedEdgeTarget(null);
            probingEdges = true;
            const flowPoint = offset ? { x: livePosition.x + offset.x, y: livePosition.y + offset.y } : aim;
            const screenPoint = flowToScreenPosition(flowPoint);
            const lastProbe = lastEdgeProbe.current;
            if (
              !lastProbe ||
              Math.hypot(screenPoint.x - lastProbe.screen.x, screenPoint.y - lastProbe.screen.y) >= EDGE_PROBE_STEP_PX ||
              Math.hypot(flowPoint.x - lastProbe.flow.x, flowPoint.y - lastProbe.flow.y) >= EDGE_PROBE_STEP_PX
            ) {
              lastEdgeProbe.current = { screen: screenPoint, flow: flowPoint };
              const edgeId = findEdgeDropCandidate(screenPoint.x, screenPoint.y, draggedDoc.id, flowPoint);
              const canSplice = edgeId !== null && canSpliceInto(state.document, edgeId, draggedDoc.id);
              useUiStore.getState().setSpliceArmedEdgeTarget(canSplice ? edgeId : null);
            }
          } else {
            clearDwell();
            useUiStore.getState().setAttachArmedTarget(null);
            useUiStore.getState().setAttachArmedEdgeTarget(null);
          }
        }
      } else {
        clearDwell();
        useUiStore.getState().setAttachArmedTarget(null);
        useUiStore.getState().setAttachArmedEdgeTarget(null);
        useUiStore.getState().setSequenceAttachmentTarget(null);
      }
      if (!probingEdges) useUiStore.getState().setSpliceArmedEdgeTarget(null);
      if (!probingEdges) lastEdgeProbe.current = null;
      armSequenceDrop(snapped.changes);

      // Collapse/expand, decided from the same aim point that decided arming above. This is pure
      // paint — the card itself never moves or resizes — so neither direction can make it jump,
      // and a drop that attaches nothing lands exactly where it always did.
      if (capsuleSubject) {
        const { node: subject, aim } = capsuleSubject;
        const margin = CAPSULE_RELEASE_MARGIN_PX / Math.max(getZoom(), 0.01);
        const host = capsuleHostRect.current;
        const near = host !== null && pointInBox(aim, expandRect(host, margin));
        const next = nextCapsuleState(capsule.current, { inside: capsuleInside, near }, performance.now());
        if (next !== capsule.current) {
          capsule.current = next;
          if (!next.collapsed) capsuleHostRect.current = null;
        }
        const offset = grabOffset.current;
        useUiStore
          .getState()
          .setDragCapsule(
            next.collapsed && offset
              ? { nodeId: subject.id, offsetX: offset.x, offsetY: offset.y, nudgeX: nudge.current.x, nudgeY: nudge.current.y }
              : null,
          );
      } else if (capsule.current.collapsed) {
        capsule.current = EXPANDED;
        capsuleHostRect.current = null;
        useUiStore.getState().setDragCapsule(null);
      }

      // Kept as it is asked for, not read back after React has drawn it: a release can come first.
      if (draggingIds.current.size > 0) {
        streamPositions(streamed.current, snapped.changes, draggingIds.current, sweptDescendants.current, (id) =>
          nodeIndex(useEditorStore.getState().document.nodes).get(id),
        );
      }
      setNodes((current) => {
        const next = new NodeChangeset(snapped.changes).applyTo(current);
        return sweepDescendants(next, sweptDescendants.current, useEditorStore.getState().document);
      });

      // Guides appear and disappear; they do not move every frame. Updating
      // state only when the set actually changes is what keeps drags smooth.
      //
      // Read *after* the capsule decision above, never before it: alignment guides are measured
      // against the dragged card's own edges, so while the capsule stands in for it they would be
      // lining up a box nobody can see. Checking the flag earlier leaves the guide from the last
      // pre-collapse frame stranded on screen for the rest of the gesture.
      //
      // And only for a frame of the gesture. React Flow also reports what it measured of a shape, in
      // the middle of one too: a shape held on the centre line of one an odd number of units wide is
      // measured half a unit off, and the guide that had put it there went out a frame later.
      if (dimChange || changes.some((change) => change.type === 'position' && change.dragging !== undefined)) {
        const shown = capsule.current.collapsed ? NO_GUIDES : guides;
        setGuides((current) => (sameGuides(current, shown) ? current : shown));
      }

      // Committing from `snapped.changes` (not the raw `changes` argument) is
      // what makes the terminal frame's snap correction actually stick — the
      // raw terminal change still carries React Flow's own unsnapped size.
      for (const change of snapped.changes) {
        // A top/left handle moves the node as well as sizing it, but React Flow's terminal frame
        // carries only dimensions. What is committed is the whole of where the gesture's frames left
        // the shape (`resizeGesture.ts`), or projection snaps it back to its pre-resize x/y and it
        // appears to have grown the other way. A press that never moved leaves it as it is.
        if (change.type === 'dimensions' && change.resizing === false && gesture?.shown) {
          useEditorStore.getState().resizeNode(change.id, wholeRect(gesture.shown));
        }
      }
    },
    [armSequenceDrop, clearDwell, flowToScreenPosition, getInternalNode, getZoom, setNodes],
  );

  const setEdges = useCallback(
    (update: (current: DraftRfEdge[]) => DraftRfEdge[]) =>
      setView((current) => {
        const next = update(current.edges);
        return next === current.edges ? current : { ...current, edges: next };
      }),
    [],
  );

  /**
   * Edges are a controlled prop, so React Flow cannot mark one selected on its
   * own — for an ordinary click, this handler's `'select'` change is the only
   * place that ever happens, and skipping it would make clicking a connector
   * do nothing.
   *
   * A marquee (rubber-band) drag is different: React Flow drives edge
   * selection there through a second, internal pathway that bypasses the
   * controlled `edges` prop entirely (it selects every edge connected to a
   * newly-selected node directly in its own store), and *also* still calls
   * this handler with the equivalent `'select'` change. Applying both is a
   * race — this handler's patch to `view.edges` and the subsequent
   * `onSelectionChange` → `store.selection.edges` → `projectEdges` patch
   * could each make React Flow see the result as a further change, looping
   * forever ("Maximum update depth exceeded", crashing the whole app) the
   * moment a marquee drag included any edge. So only during a marquee is a
   * `'select'` change here redundant with what the store-driven path is
   * about to do anyway — skip it exactly then, and only then.
   *
   * `userSelectionActive` is React Flow's own store flag for "a marquee is
   * in progress" (read via `useOptionsStore` above), not a ref this file maintains
   * itself — React Flow resets it unconditionally on every qualifying
   * pointer-up via native pointer capture, so it can't desync from what's
   * actually happening the way a hand-rolled ref tracking the same thing
   * could (e.g. if an interrupted gesture ever left a local ref stuck).
   */
  const onEdgesChange = useCallback(
    (changeset: EdgeChangeset<DraftRfEdge>) => {
      const changes: EdgeChange<DraftRfEdge>[] = changeset.toArray();
      // A connector a built-up telling being followed has not reached is not there to pick, as
      // with a shape (`onNodesChange`).
      const built = buildUpOf(useEditorStore.getState());
      const rest = userSelectionActive
        ? changes.filter((change) => change.type !== 'select')
        : built && built.unseenEdges.size > 0
          ? changes.filter((change) => !(change.type === 'select' && change.selected && built.unseenEdges.has(change.id)))
          : changes;
      if (rest.length === 0) return;
      setEdges((current) => new EdgeChangeset(rest).applyTo(current));
    },
    [setEdges, userSelectionActive],
  );

  /**
   * `resolveSelectedEdgeIds` fixes the one specific way React Flow's own post-marquee selection
   * report is known to disagree with itself forever (two or more edges sharing a newly-(un)
   * selected node) — but it is not the only way that has happened across this app's history (see
   * the other "hardening pass" commits touching this file), and a *new* variant surfaced even
   * after that fix shipped: the reported *node* list itself, not just its edges, alternating
   * between empty and full call after call. Patching each newly-discovered oscillation
   * individually never closes off the next one, because the actual bug lives inside React Flow's
   * own internal box-selection bookkeeping, not in anything this app can fully audit.
   *
   * `selectionBurst` is the backstop for whatever the next one turns out to be. A normal
   * interaction — even an enthusiastic marquee sweeping many nodes one at a time as the box grows
   * — calls this a handful of times; only a genuine feedback loop calls it dozens of times inside
   * one short window. Below `SELECTION_BURST_LIMIT`, every call still commits to `store.selection`
   * synchronously, exactly as before — callers that act on the selection immediately after a
   * click (delete-via-Backspace, Enter-to-edit, and the like) depend on that. Only once a burst is
   * detected does it stop committing synchronously and start coalescing: the *latest* report is
   * held in `pendingSelectionRef` and committed on the next animation frame instead, so a run of
   * calls that would otherwise each be a further synchronous re-render collapses into one commit
   * per frame. If React Flow's own report is genuinely unstable this keeps it unstable — the
   * selection may still flicker — but each commit now happens in its own animation-frame callback
   * rather than as a continuation of the last render, so React's own nested-update counter (the
   * thing that throws "Maximum update depth exceeded") gets to reset between them and can never
   * be exhausted. A crash becomes, at worst, a rare visual flicker.
   */
  const selectionBurst = useRef({ count: 0, windowEndsAt: 0 });
  const pendingSelectionRef = useRef<{ nodes: string[]; edges: string[] } | null>(null);
  const selectionFrameRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (selectionFrameRef.current !== null) cancelAnimationFrame(selectionFrameRef.current);
    },
    [],
  );

  const onSelectionChange = useCallback(
    ({ nodes: selectedNodeList, edges: selectedEdgeList }: OnSelectionChangeParams) => {
      // Less what a built-up telling being followed has not reached (`pickable`): it is refused
      // where the gesture reports it (`onNodesChange`), and again here for whatever gets past.
      const reported = pickable(buildUpOf(useEditorStore.getState()), {
        nodes: selectedNodeList.map((node) => node.id),
        edges: selectedEdgeList.map((edge) => edge.id),
      });
      const nodeIds = reported.nodes;
      // Compares against whatever the *next* commit will actually see — a still-pending report
      // from earlier this same burst, if there is one, not the (about to be stale) store value.
      const baseline = pendingSelectionRef.current ?? useEditorStore.getState().selection;
      const reportedEdgeIds = reported.edges;
      // A report that already matches the store is the controlled view acknowledging our choice.
      // In particular, Shift-click may deliberately add an edge outside a multi-node selection;
      // deriving its edges again here would immediately erase that explicit choice.
      if (sameSelection(baseline, { nodes: nodeIds, edges: reportedEdgeIds })) return;
      // See `resolveSelectedEdgeIds`'s own doc comment (`projection.ts`) for why this can't
      // just trust React Flow's reported `selectedEdgeList` unconditionally.
      const lines = drawnEdges(useEditorStore.getState());
      const resolved = resolveSelectedEdgeIds(nodeIds, baseline.nodes, reportedEdgeIds, lines);
      // Between shapes picked together, every connector a line stands for; a line clicked by itself is
      // the one it is drawn under.
      const edgeIds = nodeIds.length > 1 ? resolved.flatMap((id) => edgesBehind(edgeIndex(lines).get(id)!)) : resolved;
      // The connectors between the shapes picked are worked out from the file, which knows
      // nothing of the telling: one not in the picture yet is left out of those too.
      const next = pickable(buildUpOf(useEditorStore.getState()), { nodes: nodeIds, edges: edgeIds });
      if (sameSelection(baseline, next)) return;

      const now = performance.now();
      const burst = selectionBurst.current;
      if (now > burst.windowEndsAt) burst.count = 0;
      burst.count += 1;
      burst.windowEndsAt = now + SELECTION_BURST_WINDOW_MS;

      if (burst.count <= SELECTION_BURST_LIMIT) {
        useEditorStore.getState().setSelection(next);
        return;
      }
      pendingSelectionRef.current = next;
      if (selectionFrameRef.current === null) {
        selectionFrameRef.current = requestAnimationFrame(() => {
          selectionFrameRef.current = null;
          const pending = pendingSelectionRef.current;
          pendingSelectionRef.current = null;
          if (pending) useEditorStore.getState().setSelection(pending);
        });
      }
    },
    [],
  );

  /**
   * React Flow reports exactly which nodes the gesture is moving — the whole
   * selection when the grab started on a selected node, otherwise just the one
   * under the cursor. Deriving it from our own selection instead would commit
   * the wrong node's position whenever those two disagree.
   */
  const onNodeDragStart = useCallback(
    (event: MouseEvent | TouchEvent, grabbed: DraftRfNode, dragged: DraftRfNode[]) => {
      const state = useEditorStore.getState();
      state.beginInteraction('Move');

      grabbedId.current = grabbed.id;
      dragCancelled.current = false;
      // Where on the card the grab landed. Recorded once here rather than tracked with a pointer
      // listener: React Flow moves the card by the pointer delta, so the card's live position plus
      // this offset *is* the pointer, in flow space, on every later frame.
      const grabPoint = pointerOf(event);
      const grabFlow = grabPoint ? screenToFlowPosition(grabPoint) : null;
      grabOffset.current = grabFlow
        ? { x: grabFlow.x - grabbed.position.x, y: grabFlow.y - grabbed.position.y }
        : null;
      grabOrigin.current = { x: grabbed.position.x, y: grabbed.position.y };
      capsule.current = EXPANDED;
      capsuleHostRect.current = null;
      nudge.current = { x: 0, y: 0 };

      // Escape cancels the drag. React Flow has none of its own, and `EditorScreen`'s global
      // Escape is gated on `interactionActive`, so nothing else is listening while this runs.
      stopWatchingEscape.current?.();
      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key !== 'Escape' || draggingIds.current.size === 0 || dragCancelled.current) return;
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        cancelDrag.current();
      };
      // The window losing focus mid-drag (Cmd-Tab, a system dialog) is the one way a button release
      // can go to somebody else's window, leaving the drag half-finished with nobody holding the
      // pointer. What the person meant is unknowable, so the only safe reading is the cancel one —
      // never a commit of wherever the card happened to be.
      const onBlur = () => {
        if (draggingIds.current.size === 0 || dragCancelled.current) return;
        cancelDrag.current();
      };
      // A release this page never saw (let go over another window or the browser's own chrome, or
      // swallowed on the way): the mouse moves with no button down while React Flow still waits for
      // one to come up. Its drag then follows the pointer until the next click anywhere, with
      // `interactionActive` set the whole time: the keyboard held off, a collaborator's changes and
      // an agent's writes kept waiting. Given up for the reason losing the window is, and ended by
      // the release that went missing, so every layer finishes the way it always does.
      //
      // Heard as a pointer move: React Flow's drag takes every mouse move for itself while it runs
      // (`stopImmediatePropagation`), and a pointer move comes first.
      const onButtonless = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerType !== 'mouse' || moveEvent.buttons !== 0 || draggingIds.current.size === 0) return;
        if (!dragCancelled.current) cancelDrag.current();
        // On the page, not the window: React Flow asks whether the release fell inside the shape,
        // and a window is not something a shape can contain.
        globalThis.document.documentElement.dispatchEvent(
          new MouseEvent('mouseup', { view: window, bubbles: true, cancelable: true, clientX: moveEvent.clientX, clientY: moveEvent.clientY }),
        );
      };
      // Another button pressed while the shape is held. React Flow ends its drag at whichever button
      // comes up first, so the shape was written where it happened to be, under a menu nobody could
      // have meant to open mid-drag. A connector in hand is given up the same way.
      const onOtherButton = (pressEvent: MouseEvent) => {
        if (pressEvent.button === 0 || draggingIds.current.size === 0) return;
        pressEvent.preventDefault();
        pressEvent.stopPropagation();
        withoutContextMenu();
        if (!dragCancelled.current) cancelDrag.current();
      };
      window.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('blur', onBlur);
      window.addEventListener('mousedown', onOtherButton, true);
      // A finger's drag is touch events; the mouse moves a browser makes up after it carry no button.
      if (!('touches' in event)) window.addEventListener('pointermove', onButtonless, true);
      stopWatchingEscape.current = () => {
        window.removeEventListener('mousedown', onOtherButton, true);
        window.removeEventListener('keydown', onKeyDown, true);
        window.removeEventListener('blur', onBlur);
        window.removeEventListener('pointermove', onButtonless, true);
        stopWatchingEscape.current = null;
      };

      stopWatchingTouches.current?.();
      const onTouchMove = (event: TouchEvent) => {
        if (event.touches.length > 1 && draggingIds.current.size > 0) finishDrag.current();
      };
      window.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
      stopWatchingTouches.current = () => {
        window.removeEventListener('touchmove', onTouchMove, { capture: true });
        stopWatchingTouches.current = null;
      };

      const moving = new Set(dragged.map((node) => node.id));
      draggingIds.current = moving;
      streamed.current = new Map();
      // A selection dragged by one of its free shapes goes without its position-locked ones (React
      // Flow was never handed them, `projection.ts`). Outlined for a moment, so it is plain they
      // stayed on purpose; nothing is said, since the move itself went ahead.
      if (state.selection.nodes.includes(grabbed.id)) {
        const index = nodeIndex(state.document.nodes);
        const stayed = state.selection.nodes.filter((id) => index.get(id)?.held === true);
        if (stayed.length > 0) sayPositionLocked(stayed, false);
      }

      const swept = new Map<string, string[]>();
      const byId = nodeIndex(state.document.nodes);
      for (const node of dragged) {
        const doc = byId.get(node.id);
        // What is inside a collapsed one is not on the canvas to be carried: it goes with the move (`keepFolded`).
        if (!doc || !isFloor(doc)) continue;
        // Less what is position-locked, and whatever sits inside a locked boundary: those stay
        // where they are while the frame around them moves (`carryDescendants` keeps the same rule
        // for a nudge), and `settleMove` re-homes them once it has.
        const descendants = freeDescendants(state.document, doc.id).filter((id) => !moving.has(id));
        if (descendants.length > 0) {
          swept.set(doc.id, descendants);
          for (const id of descendants) moving.add(id);
        }
      }
      sweptDescendants.current = swept;
      useUiStore.getState().setInteractionActive(true, moving);
      clearDwell();
      clearSequenceDrop();
      useUiStore.getState().setAttachArmedTarget(null);
      useUiStore.getState().setAttachArmedEdgeTarget(null);
      useUiStore.getState().setSpliceArmedEdgeTarget(null);
      // Only a shape with no connectors of its own can be dropped into the middle of one: moving a
      // wired service across lines must never rewire it by accident.
      const lone = dragged.length === 1 && swept.size === 0 ? byId.get(dragged[0]!.id) : undefined;
      useUiStore
        .getState()
        .setSpliceDrag(
          lone !== undefined &&
            canSpliceType(lone.type) &&
            !state.document.edges.some((edge) => edge.source === lone.id || edge.target === lone.id),
        );

      const resting = drawnNodes(state).filter((node) => !moving.has(node.id));
      const links: DragLink[] = [];
      // The connectors Straighten would straighten (`edges/straighten.ts`): drawn ones (a folded
      // compensation has no line to pull on) between two ordinary shapes, never a boundary's frame.
      for (const edge of drawnEdges(state)) {
        const sourceMoves = moving.has(edge.source);
        if (sourceMoves === moving.has(edge.target) || edge.source === edge.target) continue;
        const movingNode = byId.get(sourceMoves ? edge.source : edge.target);
        const fixedNode = byId.get(sourceMoves ? edge.target : edge.source);
        if (!movingNode || !fixedNode || isFloor(movingNode) || isFloor(fixedNode)) continue;
        links.push({ edge, moving: movingNode, fixed: rectOf(fixedNode), movingIsSource: sourceMoves });
      }
      dragSnap.current = {
        statics: resting.map((node) => ({ x: node.x, y: node.y, width: node.width, height: node.height })),
        spacing: resting.filter((node) => !isFloor(node)).map((node) => ({ x: node.x, y: node.y, width: node.width, height: node.height })),
        links,
        origin: new Map([...moving].flatMap((id) => {
          const node = byId.get(id);
          return node ? [[id, { x: node.x, y: node.y }] as const] : [];
        })),
      };
    },
    [clearDwell, clearSequenceDrop, screenToFlowPosition],
  );

  /**
   * Escape mid-drag. The card goes back where it started and nothing is committed — no move, no
   * attach, no reparent, and no history entry, since the document was never written during the
   * gesture in the first place. React Flow keeps streaming position changes until the pointer is
   * released; `onNodesChange` drops them from here on, which is what actually pins the card.
   */
  const onDragCancel = useCallback(() => {
    dragCancelled.current = true;
    clearDwell();
    clearSequenceDrop();
    clearCapsule();
    setGuides([]);
    useUiStore.getState().setAttachArmedTarget(null);
    useUiStore.getState().setAttachArmedEdgeTarget(null);
    useUiStore.getState().setSpliceArmedEdgeTarget(null);
    // Back to the committed positions. The document is the pre-drag truth, so there is nothing
    // extra to have remembered.
    const byId = nodeIndex(useEditorStore.getState().document.nodes);
    const moving = draggingIds.current;
    setNodes((current) =>
      current.map((node) => {
        if (!moving.has(node.id)) return node;
        const doc = byId.get(node.id);
        if (!doc || (node.position.x === doc.x && node.position.y === doc.y)) return node;
        return { ...node, position: { x: doc.x, y: doc.y }, dragging: false };
      }),
    );
  }, [clearCapsule, clearDwell, clearSequenceDrop, setNodes]);
  // Layout effects, not passive ones: the refs are what a window listener reaches the latest closure
  // through, and a key or touch landing between a commit and its passive effects found the last one.
  useLayoutEffect(() => {
    cancelDrag.current = onDragCancel;
  }, [onDragCancel]);
  // A resize given up goes back the same way: the document has the size and place it began with.
  useEffect(
    () =>
      onResizeCancelled((id) => {
        setGuides([]);
        const doc = nodeIndex(useEditorStore.getState().document.nodes).get(id);
        if (!doc) return;
        const size = { width: doc.width, height: doc.height };
        setNodes((current) => current.map((node) => (node.id === id ? { ...node, ...size, measured: size, position: { x: doc.x, y: doc.y }, resizing: false } : node)));
      }),
    [setNodes],
  );

  /**
   * Committing the drag reads the final positions from React Flow rather than
   * from inside a state updater. Updaters must stay pure: React invokes them
   * twice in development, which would write the move to history twice and make
   * a single undo look like it did nothing.
   *
   * A single node's drop can mean three different things, checked in this
   * order: (1) it was armed against an attach target — fold it into that
   * host's attachments; (2) failing that, its centre landed inside a
   * boundary (the deepest one, if several are nested) — reparent it there,
   * or clear its parent if it landed on bare canvas; (3) otherwise it is
   * simply a move. Attach is deliberately restricted to a single, unambiguous
   * node, but membership (2) is not: `reconcileMembership` applies the same
   * centre rule to every shape a multi-selection or a swept boundary moved,
   * because a shape that leaves its boundary while keeping its `parentId` is
   * deleted along with it.
   */
  const onNodeDragStop = useCallback(() => {
    stopWatchingTouches.current?.();
    stopWatchingEscape.current?.();
    grabbedId.current = null;
    setGuides([]);
    // A cancelled gesture commits nothing at all. `endInteraction` still runs below to close the
    // bracket, and is a guaranteed no-op: it bails when the document is unchanged, which it is.
    if (dragCancelled.current) {
      dragCancelled.current = false;
      useEditorStore.getState().endInteraction();
      useUiStore.getState().setInteractionActive(false);
      draggingIds.current = new Set();
      streamed.current = new Map();
      dragSnap.current = NO_DRAG_SNAP;
      lastEdgeProbe.current = null;
      sweptDescendants.current = new Map();
      clearDwell();
      clearSequenceDrop();
      clearCapsule();
      useUiStore.getState().setAttachArmedTarget(null);
      useUiStore.getState().setAttachArmedEdgeTarget(null);
      useUiStore.getState().setSpliceArmedEdgeTarget(null);
      useUiStore.getState().setSpliceDrag(false);
      return;
    }
    const state = useEditorStore.getState();
    const draggedIds = draggingIds.current;
    // Where the gesture's own frames left each shape, never where React Flow says its nodes are:
    // that is the last frame drawn, and a release can arrive before the last moves are (see
    // `dragStream.ts`). The document then said one place and the canvas showed another.
    const positions = droppedPositions(getNodes(), draggedIds, streamed.current);

    const singleId = draggedIds.size === 1 && sweptDescendants.current.size === 0 ? [...draggedIds][0]! : null;
    const armedHost = useUiStore.getState().attachArmedTarget;
    const armedEdge = useUiStore.getState().attachArmedEdgeTarget;
    const armedSplice = useUiStore.getState().spliceArmedEdgeTarget;
    const armedSequence = useUiStore.getState().sequenceDropTarget;
    const armedMessage = useUiStore.getState().sequenceAttachmentTarget;
    let label: string | undefined;

    if (singleId && armedMessage) {
      const attachment = sequenceActions.attachExistingNode(armedMessage.nodeId, armedMessage.messageId, singleId);
      if (attachment) {
        markArrived(attachment);
        label = 'Attach to message';
      } else {
        state.commitMove(positions, draggedIds);
      }
    } else if (singleId && armedSequence) {
      // Either way the shape is put back where it was before anything is written: a refused drop
      // would otherwise leave it lying on the sequence. One undo step, and no move in it.
      positions.delete(singleId);
      if (positions.size > 0) state.commitPositions(positions);
      const home = nodeIndex(state.document.nodes).get(singleId);
      if (home) setNodes((current) => current.map((node) => (node.id === singleId ? { ...node, position: { x: home.x, y: home.y }, dragging: false } : node)));
      if (armedSequence.stays) {
        // Part of a diagram: it stays in the architecture and the participant stands for it.
        if (sequenceActions.addParticipantFromShape(armedSequence.nodeId, singleId, armedSequence.index)) label = 'Add participant';
      } else if (sequenceActions.moveShapeIn(armedSequence.nodeId, singleId, armedSequence.index)) {
        // On its own: the shape itself goes into the sequence, and nothing is left on the canvas.
        label = 'Move into sequence';
      }
    } else if (singleId && armedHost) {
      positions.delete(singleId);
      if (positions.size > 0) state.commitPositions(positions);
      markArrived(state.attachExistingNode(singleId, armedHost));
    } else if (singleId && armedEdge) {
      positions.delete(singleId);
      if (positions.size > 0) state.commitPositions(positions);
      markArrived(state.attachExistingNodeToEdge(singleId, armedEdge));
    } else if (singleId && armedSplice) {
      // Lands where it was dropped — already over the line — then takes the connector's place.
      state.commitMove(positions, draggedIds);
      if (useEditorStore.getState().spliceIntoEdge(singleId, armedSplice)) label = 'Insert into connector';
    } else {
      // Membership follows where things landed, for a whole selection or a boundary and what it
      // carries as much as for one shape dropped on its own. `parentId` is what a delete cascades
      // along, so a shape carried out of its boundary but still parented to it would go with it.
      // Written together with the move: each write re-derives every connector's route and crossings.
      state.commitMove(positions, draggedIds);
    }

    state.endInteraction(singleId && (armedHost || armedEdge) ? 'Attach' : label);
    useUiStore.getState().setInteractionActive(false);
    draggingIds.current = new Set();
    streamed.current = new Map();
    dragSnap.current = NO_DRAG_SNAP;
    lastEdgeProbe.current = null;
    sweptDescendants.current = new Map();
    clearDwell();
    clearSequenceDrop();
    clearCapsule();
    useUiStore.getState().setAttachArmedTarget(null);
    useUiStore.getState().setAttachArmedEdgeTarget(null);
    useUiStore.getState().setSpliceArmedEdgeTarget(null);
    useUiStore.getState().setSpliceDrag(false);
  }, [clearCapsule, clearDwell, clearSequenceDrop, getNodes, setNodes]);

  useLayoutEffect(() => {
    finishDrag.current = onNodeDragStop;
  }, [onNodeDragStop]);
  useEffect(() => () => stopWatchingTouches.current?.(), []);
  useEffect(() => () => stopWatchingEscape.current?.(), []);
  // The canvas going away mid-drag (the document closes, a room is left, Present starts) is not a
  // release: React Flow's stop callback never comes, and the undo bracket and `interactionActive`
  // would stay open — every later edit skipping history. It reads as a cancel, for the reason the
  // window losing focus does: nobody chose where the shape was left.
  useEffect(
    () => () => {
      if (draggingIds.current.size === 0) return;
      cancelDrag.current();
      finishDrag.current();
    },
    [],
  );
  // The grabbed node gone from the document mid-drag (deleted some way other than a key, which
  // waits for the drag): React Flow abandons the gesture on its next move.
  useEffect(() => {
    const id = grabbedId.current;
    if (id && draggingIds.current.size > 0 && !nodeIndex(document.nodes).has(id)) finishDrag.current();
  }, [document.nodes]);

  /**
   * While a connector is drawn the canvas says so to the stylesheet alone, which reads it for the
   * pointer (a ring to aim with, filled over what will take the connector): `data-connecting` on
   * the canvas and on its pane, `data-connect-from` on the shape the line left, and
   * `data-connect-over` on the one shape or connector the pointer is over. Written straight to the
   * DOM and never rendered: the start and the end of the drag draw nothing again for it.
   *
   * The pointer is styled from the marks on those few elements and never from the canvas's own:
   * a rule under `.dc-canvas[data-connecting]` restyles every shape, every handle (twelve a shape)
   * and every connector when the mark comes and again when it goes. That made the frame a
   * connector lands in half as long again as 1.22.1's (a 64 ms task at 200 shapes where there had
   * been none), most of it forced in the middle of `onConnectEnd` by the measure that follows.
   */
  const connectMarks = useRef<{ pane: Element | null; from: Element | null; over: Element | null; edge: Element | null; stop: () => void } | null>(null);
  const unmarkConnecting = useCallback(() => {
    const marks = connectMarks.current;
    connectMarks.current = null;
    paneRef.current?.removeAttribute('data-connecting');
    if (!marks) return;
    marks.stop();
    marks.pane?.removeAttribute('data-connecting');
    marks.from?.removeAttribute('data-connect-from');
    marks.over?.removeAttribute('data-connect-over');
    marks.edge?.removeAttribute('data-connect-into');
  }, []);
  const markConnecting = useCallback(
    (from: string | null) => {
      const canvas = paneRef.current;
      if (!canvas) return;
      unmarkConnecting();
      canvas.setAttribute('data-connecting', '');
      const pane = canvas.querySelector('.react-flow__pane');
      pane?.setAttribute('data-connecting', '');
      const shape = from ? canvas.querySelector(`.react-flow__node[data-id=${JSON.stringify(from)}]`) : null;
      shape?.setAttribute('data-connect-from', '');
      // `pointerover` comes once for each thing the pointer crosses onto, not once a move, and the
      // mark moves only when that thing is another shape or connector.
      const onOver = (event: PointerEvent) => {
        const marks = connectMarks.current;
        if (!marks) return;
        const over = event.target instanceof Element ? event.target.closest('.react-flow__node, .react-flow__edge') : null;
        if (over === marks.over) return;
        marks.over?.removeAttribute('data-connect-over');
        over?.setAttribute('data-connect-over', '');
        marks.over = over;
      };
      // The boundary the line would end at if it were let go here. Asked on each move, over the few
      // boundaries there are and never the shapes, and written only when the answer changes.
      const shown = drawnNodes(useEditorStore.getState());
      const source = from ? nodeIndex(shown).get(from) : undefined;
      const boundaries = shown.filter(isFloor);
      const onMove = (event: PointerEvent) => {
        const marks = connectMarks.current;
        if (!marks) return;
        const over = marks.over?.classList.contains('react-flow__node') && !boundaries.some((node) => node.id === marks.over?.getAttribute('data-id'));
        const into = over || event.altKey ? undefined : boundaryForArrow(boundaries, screenToFlowPosition({ x: event.clientX, y: event.clientY }), source, shown);
        if (into?.id === (marks.edge?.getAttribute('data-id') ?? undefined)) return;
        marks.edge?.removeAttribute('data-connect-into');
        marks.edge = into ? canvas.querySelector(`.react-flow__node[data-id=${JSON.stringify(into.id)}]`) : null;
        marks.edge?.setAttribute('data-connect-into', '');
      };
      canvas.addEventListener('pointerover', onOver, true);
      if (boundaries.length > 0) window.addEventListener('pointermove', onMove);
      connectMarks.current = {
        pane,
        from: shape,
        over: null,
        edge: null,
        stop: () => {
          canvas.removeEventListener('pointerover', onOver, true);
          window.removeEventListener('pointermove', onMove);
        },
      };
    },
    [screenToFlowPosition, unmarkConnecting],
  );

  const onConnectStart = useCallback((startEvent: MouseEvent | TouchEvent, params: { nodeId: string | null }) => {
    connectCancelled.current = false;
    // Started from one of several selected shapes: the drop connects all of them (fan-in).
    const editor = useEditorStore.getState();
    const from = params.nodeId;
    const byId = nodeIndex(editor.document.nodes);
    const others =
      from && editor.selection.nodes.length > 1 && editor.selection.nodes.includes(from)
        ? editor.selection.nodes.filter((id) => {
            const node = byId.get(id);
            return id !== from && node !== undefined && FAN_IN_TYPES.has(node.type);
          })
        : [];
    useUiStore.getState().setFanInSources(others.length > 0 ? others : null);
    stopWatchingConnect.current?.();
    markConnecting(params.nodeId);
    // The keyboard waits, as it does for every other gesture: Backspace with a line in hand deleted
    // the shape it was being drawn from, and a letter key put down another shape.
    useUiStore.getState().setInteractionActive(true);
    // Capture phase, and stopped, so that one press cancels the line and nothing else hears it.
    const cancel = () => {
      connectCancelled.current = true;
      setConnectionCancelled(true);
      unmarkConnecting();
      rfStore.getState().cancelConnection();
    };
    cancelConnect.current = cancel;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || connectCancelled.current) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    // Losing the window mid-drag reads as a cancel for the same reason it does for a shape.
    const onBlur = () => {
      if (!connectCancelled.current) cancel();
    };
    // And a release that never arrived, as for a shape (`onNodeDragStart`): the line would follow a
    // mouse with no button down and connect to wherever the next click fell. Cancelled, then ended
    // by the release that went missing.
    const onButtonless = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerType !== 'mouse' || moveEvent.buttons !== 0) return;
      if (!connectCancelled.current) cancel();
      releaseLine(moveEvent);
    };
    // Another button pressed with the line in hand puts it down: its release would have ended the
    // line where it was, with a menu of its own over the one that offers a shape to connect to.
    const onOtherButton = (event: MouseEvent) => {
      if (event.button === 0) return;
      event.preventDefault();
      event.stopPropagation();
      withoutContextMenu();
      if (!connectCancelled.current) cancel();
    };
    const onPoint = (moveEvent: PointerEvent) => {
      connectPointer.current = { x: moveEvent.clientX, y: moveEvent.clientY };
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('mousedown', onOtherButton, true);
    window.addEventListener('pointermove', onPoint, true);
    if (!('touches' in startEvent)) window.addEventListener('pointermove', onButtonless, true);
    stopWatchingConnect.current = () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('mousedown', onOtherButton, true);
      window.removeEventListener('pointermove', onPoint, true);
      window.removeEventListener('pointermove', onButtonless, true);
      connectPointer.current = null;
      useUiStore.getState().setInteractionActive(false);
      unmarkConnecting();
      stopWatchingConnect.current = null;
      cancelConnect.current = null;
    };
  }, [rfStore, markConnecting, unmarkConnecting]);
  useEffect(() => () => stopWatchingConnect.current?.(), []);

  // A finger's press on a dot ends with a release that never comes when a second finger joins it (a
  // pinch keeps what follows to itself), or when the system takes the touch away for a call or a palm.
  // The press waited on, and the next finger, or a mouse with no button down, drew a line from that
  // dot; a line already under way held the keyboard off for good.
  useEffect(() => {
    const onFingers = (event: TouchEvent) => {
      if (event.type === 'touchstart' && event.touches.length < 2) return;
      cancelConnect.current?.();
      releaseLine();
    };
    window.addEventListener('touchstart', onFingers, { capture: true, passive: true });
    window.addEventListener('touchcancel', onFingers, { capture: true, passive: true });
    return () => {
      window.removeEventListener('touchstart', onFingers, true);
      window.removeEventListener('touchcancel', onFingers, true);
    };
  }, []);

  /**
   * Whether the dot React Flow offers is the one meant. It offers the nearest within
   * `connectionRadius`, whatever is in front of it: over one shape and close to a dot of another, one
   * beside it or hidden under it, the line was taken by the other. What is under the pointer counts,
   * and the nearest dot only over bare canvas; a shape turned down here is met by the drop itself.
   */
  const isValidConnection = useCallback(
    (connection: { target: string | null }) => {
      const at = connectPointer.current;
      if (!at) return true;
      const { document: shown, selection } = useEditorStore.getState();
      const under = shapeAt(shown.nodes, screenToFlowPosition(at), selection.nodes);
      if (!under || under.id === connection.target) return true;
      return globalThis.document.elementFromPoint(at.x, at.y)?.closest('.react-flow__handle') != null;
    },
    [screenToFlowPosition],
  );

  /** What a drop on a handle drew, for `onConnectEnd`, which is told where it was let go. */
  const drawnOnHandle = useRef<Drawn | null>(null);
  const onConnect = useCallback(
    (connection: Connection) => {
      if (connectCancelled.current) return;
      if (!connection.source || !connection.target) return;
      // Handles start the gesture, but a new connector follows its shapes by default. Pinning is
      // explicit through "Pin ends here" after the line is drawn.
      drawnOnHandle.current = connectFrom(connection.source, connection.target);
    },
    [],
  );

  /**
   * Where a dragged connection ends decides what happens.
   *
   * On a handle, React Flow has already made the connection. Anywhere on a
   * node's body, we make it here — insisting the user hit a nine-pixel dot is
   * exactly the fiddling this tool exists to avoid. On empty canvas, the node
   * the connection was heading for is created, so building a flow stays one
   * continuous gesture rather than create, aim, connect, repeat.
   */
  const landConnector = useCallback(
    (source: string, point: { clientX: number; clientY: number; altKey?: boolean }, fanIn: string[] | null = null) => {
      // Let go over a control or off the window, the line is put down: a shape offered there would be
      // made under the control, or where nobody can see it.
      if (!isOnCanvas(point)) return;
      const position = screenToFlowPosition({ x: point.clientX, y: point.clientY });
      const state = useEditorStore.getState();

      // React Flow only reports `toNode` when the pointer is within the
      // connection radius of a handle, so anywhere else on a node counts as a
      // miss. Hit-testing the drop point against node rectangles ourselves is
      // what makes "drag onto that box" work the way people expect.
      // Then a boundary: an arrow to a network or a cluster ends at it. Held down, ⌥ asks for a
      // shape to be made there instead, as bare canvas and the arrow's own boundary always do.
      const shown = drawnNodes(state);
      const droppedOn =
        shapeAt(shown, position, state.selection.nodes) ??
        (point.altKey ? undefined : boundaryForArrow(shown, position, nodeIndex(shown).get(source)));

      if (droppedOn) {
        const drawn = connectFrom(source, droppedOn.id, fanIn);
        if (drawn) offerDestinations(drawn.edges, { x: point.clientX, y: point.clientY }, drawn.made);
        return;
      }

      // Empty canvas: defer to the caller's Quick Connect picker rather than
      // guessing a type — the whole point is that the choice, not a guess,
      // decides what appears.
      onQuickConnectMenu?.(
        source,
        { x: Math.round(position.x - 88), y: Math.round(position.y - 34) },
        { x: point.clientX, y: point.clientY },
        position,
        // Carried into the picker: dropped here, the other sources the drag drew were lost (#177).
        fanIn ?? undefined,
      );
    },
    [onQuickConnectMenu, screenToFlowPosition],
  );

  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, connectionState: FinalConnectionState) => {
      stopWatchingConnect.current?.();
      // Read before it is cleared: `onConnect` (a drop on a handle) has already used it.
      const fanIn = useUiStore.getState().fanInSources;
      useUiStore.getState().setFanInSources(null);
      if (connectCancelled.current) {
        // Released after Escape: nothing connects, and nothing is offered in place of it.
        connectCancelled.current = false;
        setConnectionCancelled(false);
        return;
      }
      const source = connectionState.fromNode?.id;
      const point = 'changedTouches' in event ? event.changedTouches[0] : event;
      if (!source || !point) return;
      const { arrow, setArrow } = useUiStore.getState();
      if (arrow) {
        const { document: shown, selection } = useEditorStore.getState();
        const onto = connectionState.isValid
          ? connectionState.toNode?.id
          : isOnCanvas(point) && (shapeAt(shown.nodes, screenToFlowPosition({ x: point.clientX, y: point.clientY }), selection.nodes)?.id ?? 'canvas');
        // Let go over a control or off the window it drew nothing, and is still in hand.
        if (!onto) return;
        // Let go on the shape it was pressed on, it was a click that slipped.
        if (onto === source) return clickWithArrow(source, point, landConnector);
        // One arrow, and the tool that drew it is put down.
        setArrow(null);
      }
      const onHandle = drawnOnHandle.current;
      drawnOnHandle.current = null;
      if (!connectionState.isValid) landConnector(source, { clientX: point.clientX, clientY: point.clientY, altKey: event.altKey }, fanIn);
      else if (onHandle) offerDestinations(onHandle.edges, { x: point.clientX, y: point.clientY }, onHandle.made);
    },
    [landConnector, screenToFlowPosition],
  );
  useArrowTool(paneRef, interactive, landConnector);
  const edgePanSpeed = useEdgePanSpeed();
  useNamedInView();

  // Reconnecting an existing connector's endpoint is driven entirely by hand
  // in `DraftEdgeView.tsx`'s `EdgeEndpointHandle`, not through React Flow's
  // `onReconnect`/`edgesReconnectable` — see the long comment there for why:
  // a node's own connection handles always keep real pointer events (even
  // invisible), and being painted later in the DOM than an edge's SVG layer,
  // they physically intercept a pointer-down aimed at React Flow's built-in
  // reconnect hit zone whenever the two coincide, which they almost always
  // do. `document/operations.ts`'s `reconnectEdge` — the actual document
  // mutation — is unaffected; only what triggers it moved.

  /**
   * The selection as it stood the instant the right button went down — read again inside
   * `onNodeContextMenu`/`onEdgeContextMenu` instead of a fresh `useEditorStore.getState().selection`, because
   * by the time those fire, React Flow's own default click-to-select handling (on the node/edge's
   * own wrapper, a descendant of this div) has already run and collapsed the selection to just the
   * clicked element — confirmed empirically, not assumed. Capturing here, on `onPointerDownCapture`
   * (the capture phase always reaches an ancestor before any bubble-phase handler on a descendant
   * runs, regardless of DOM position), is what gets ahead of that collapse.
   */
  const selectionAtRightPointerDown = useRef<{ nodes: string[]; edges: string[] } | null>(null);

  const onCanvasPointerDown = useCallback(
    (event: React.PointerEvent) => {
      // Any other press clears the snapshot: a touch/pen long-press opens a context menu with
      // `button === 0`, and must not be measured against (or restore the selection of) some
      // earlier, unrelated right-click.
      if (event.button !== 2) {
        rightPointerDown.current = null;
        selectionAtRightPointerDown.current = null;
        return;
      }
      rightPointerDown.current = { x: event.clientX, y: event.clientY };
      selectionAtRightPointerDown.current = useEditorStore.getState().selection;
    },
    [],
  );

  /** True once the pointer has moved past `DRAG_THRESHOLD_PX` since the right button
   *  went down — a real gesture (jitter aside), not a click, so no menu should open for it. */
  const movedPastContextMenuThreshold = useCallback((event: { clientX: number; clientY: number }) => {
    const down = rightPointerDown.current;
    if (!down) return false;
    return Math.hypot(event.clientX - down.x, event.clientY - down.y) > DRAG_THRESHOLD_PX;
  }, []);

  /** Each right press is consumed by exactly one context menu: left in place, a later Shift+F10 /
   *  Menu-key menu (no pointer press in between) would be measured against — and restore the
   *  selection of — that old click. */
  const clearRightPointerSnapshot = useCallback(() => {
    rightPointerDown.current = null;
    selectionAtRightPointerDown.current = null;
  }, []);

  const onPaneContextMenu = useCallback(
    (event: MouseEvent | React.MouseEvent) => {
      if (!interactive) return;
      // A right-click landing inside a text field (there's no such surface on the bare pane today,
      // but see `onNodeContextMenu`) must never hijack the browser's own Copy/Paste menu.
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      const moved = movedPastContextMenuThreshold(event);
      clearRightPointerSnapshot();
      if (moved) return;
      // Matches the existing plain-left-click-on-empty-canvas precedent (React Flow's own default
      // pane-click deselect) — a right-click on empty canvas is the same "click on nothing" gesture.
      useEditorStore.getState().setSelection({ nodes: [], edges: [] });
      // The literal click point, in flow coordinates — no centering offset here. "Add X" needs one
      // (a node's `x`/`y` is its top-left, not its center), but "Paste" wants the raw point, since
      // `paste()` already computes its own offset from the pasted fragment's own bounding box; the
      // `-88,-34` convention is applied only at the "Add X" call site, inside `contextMenuCommandsFor`.
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      useUiStore.getState().setContextMenu({
        target: { kind: 'pane' },
        screenPosition: { x: event.clientX, y: event.clientY },
        flowPosition: { x: Math.round(position.x), y: Math.round(position.y) },
      });
    },
    [clearRightPointerSnapshot, interactive, movedPastContextMenuThreshold, screenToFlowPosition],
  );

  /** Mirrors `onNodeContextMenu` exactly, just against `selection.edges` — see its own comment. */
  const openEdgeContextMenu = useCallback(
    (event: React.MouseEvent, edgeId: string) => {
      event.preventDefault();
      const moved = movedPastContextMenuThreshold(event);
      const before = selectionAtRightPointerDown.current ?? useEditorStore.getState().selection;
      clearRightPointerSnapshot();
      if (moved) return;
      const partOfMultiSelection = before.nodes.length + before.edges.length >= 2 && before.edges.includes(edgeId);
      useEditorStore.getState().setSelection(partOfMultiSelection ? before : { nodes: [], edges: [edgeId] });
      useUiStore.getState().setContextMenu({
        target: partOfMultiSelection ? { kind: 'selection' } : { kind: 'edge', id: edgeId },
        screenPosition: { x: event.clientX, y: event.clientY },
        flowPosition: screenToFlowPosition({ x: event.clientX, y: event.clientY }),
      });
    },
    [clearRightPointerSnapshot, movedPastContextMenuThreshold, screenToFlowPosition],
  );

  /** The connector a pointer event is on, as a click would pick it — see `edgePick.ts`. */
  const edgeAtEvent = useCallback(
    (event: { clientX: number; clientY: number }) =>
      pickEdgeAt(event.clientX, event.clientY, () => screenToFlowPosition({ x: event.clientX, y: event.clientY }), getZoom()),
    [getZoom, screenToFlowPosition],
  );

  /**
   * Right-clicking a node that's already part of a multi-selection must preserve the whole
   * selection and open the multi-selection menu — never collapse it down to just the clicked
   * element (spec's own selection semantics). Right-clicking anything else (unselected, or the
   * single already-selected node) replaces the selection with just that node, same as a plain
   * left-click would.
   */
  const onNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: DraftRfNode) => {
      if (!interactive) return;
      if (isEditableTarget(event.target)) return;
      // A right-click on the end of an arrow lands on the node's handle ring in front of it — which
      // the connector under it should win, exactly as a left click there does.
      const pick = edgeAtEvent(event);
      if (pick && pick.part !== 'control') {
        openEdgeContextMenu(event, pick.id);
        return;
      }
      event.preventDefault();
      const moved = movedPastContextMenuThreshold(event);
      // The pre-click snapshot, not a fresh read — see `selectionAtRightPointerDown`'s own comment.
      const before = selectionAtRightPointerDown.current ?? useEditorStore.getState().selection;
      clearRightPointerSnapshot();
      if (moved) return;
      const partOfMultiSelection = before.nodes.length + before.edges.length >= 2 && before.nodes.includes(node.id);
      // Either restore the multi-selection React Flow's own default click handling already
      // collapsed by this point, or replace it with just the clicked node — never leave the live
      // store holding that collapsed-to-one-node state.
      useEditorStore.getState().setSelection(partOfMultiSelection ? before : { nodes: [node.id], edges: [] });
      useUiStore.getState().setContextMenu({
        target: partOfMultiSelection ? { kind: 'selection' } : { kind: 'node', id: node.id },
        screenPosition: { x: event.clientX, y: event.clientY },
        flowPosition: screenToFlowPosition({ x: event.clientX, y: event.clientY }),
      });
    },
    [clearRightPointerSnapshot, edgeAtEvent, interactive, movedPastContextMenuThreshold, openEdgeContextMenu, screenToFlowPosition],
  );

  const onEdgeContextMenu = useCallback(
    (event: React.MouseEvent, edge: DraftRfEdge) => {
      if (!interactive) return;
      if (isEditableTarget(event.target)) return;
      // React Flow names whichever connector is painted on top; the menu is for the one aimed at.
      const pick = edgeAtEvent(event);
      openEdgeContextMenu(event, pick && pick.part !== 'control' ? pick.id : edge.id);
    },
    [edgeAtEvent, interactive, openEdgeContextMenu],
  );

  /**
   * The finger's right-click. Pointer events rather than the browser's own contextmenu-on-hold:
   * Safari never fires one for touch, and Chrome's comes on its own schedule with its own thresholds,
   * so the two platforms would disagree about what a hold does. Resolves the target the way the
   * mouse handlers above do — a connector under the point wins over the node whose handle ring it
   * ends on, then a shape, then empty canvas — and keeps a multi-selection the press landed in.
   */
  const openContextMenuFromPress = useCallback(
    (clientX: number, clientY: number, target: EventTarget | null) => {
      if (!interactive || isEditableTarget(target)) return;
      const element = target instanceof Element ? target : null;
      const screenPosition = { x: clientX, y: clientY };
      const flowPosition = screenToFlowPosition(screenPosition);
      const editor = useEditorStore.getState();
      const before = editor.selection;
      const multiple = before.nodes.length + before.edges.length >= 2;
      const pick = edgeAtEvent({ clientX, clientY });
      if (pick && pick.part !== 'control') {
        const partOfMultiSelection = multiple && before.edges.includes(pick.id);
        editor.setSelection(partOfMultiSelection ? before : { nodes: [], edges: [pick.id] });
        useUiStore.getState().setContextMenu({
          target: partOfMultiSelection ? { kind: 'selection' } : { kind: 'edge', id: pick.id },
          screenPosition,
          flowPosition,
        });
        return;
      }
      const nodeId = element?.closest('.react-flow__node')?.getAttribute('data-id');
      if (nodeId) {
        const partOfMultiSelection = multiple && before.nodes.includes(nodeId);
        editor.setSelection(partOfMultiSelection ? before : { nodes: [nodeId], edges: [] });
        useUiStore.getState().setContextMenu({
          target: partOfMultiSelection ? { kind: 'selection' } : { kind: 'node', id: nodeId },
          screenPosition,
          flowPosition,
        });
        return;
      }
      if (!element?.classList.contains('react-flow__pane')) return;
      editor.setSelection({ nodes: [], edges: [] });
      useUiStore.getState().setContextMenu({
        target: { kind: 'pane' },
        screenPosition,
        flowPosition: { x: Math.round(flowPosition.x), y: Math.round(flowPosition.y) },
      });
    },
    [edgeAtEvent, interactive, screenToFlowPosition],
  );

  const cancelLongPress = useCallback(() => {
    const pending = longPress.current;
    if (!pending) return;
    window.clearTimeout(pending.timer);
    longPress.current = null;
  }, []);
  // A hold still being timed when the canvas goes away must not open a menu over whatever replaced it.
  useEffect(() => cancelLongPress, [cancelLongPress]);
  const recoveryClickConsumed = useRef(false);

  /** Every press reaches here first (capture phase): the right-click snapshot, then a long-press timer
   *  for a touch or pen. A mouse never qualifies — a held left button is a drag about to start — and
   *  a second finger cancels, since that is a pinch, not a hold. */
  const onCanvasPressStart = useCallback(
    (event: React.PointerEvent) => {
      const recoveryTarget = useUiStore.getState().recoveryConnect && event.button === 0 && event.isPrimary &&
        event.target instanceof Element ? event.target.closest<HTMLElement>('.react-flow__node') : null;
      if (recoveryTarget?.dataset.id) {
        // React Flow selects nodes on pointer-down. Complete the canvas gesture in capture so
        // that selection cannot replace the parent interaction before its editor reopens.
        event.preventDefault();
        event.stopPropagation();
        recoveryClickConsumed.current = true;
        finishRecoveryConnect(recoveryTarget.dataset.id);
        return;
      }
      onCanvasPointerDown(event);
      // Control with a Mac's one button is the second button. Safari still calls its release a click,
      // which went to the tool in hand, or picked what is under the menu.
      if (interactive && event.button === 0 && asksForMenu(event)) ignoreNextClick();
      cancelLongPress();
      longPressFired.current = false;
      lastPressPointerType.current = event.pointerType;
      if (event.pointerType === 'mouse' || event.button !== 0 || !event.isPrimary) return;
      // With a tool in hand, a finger held still is about to use it.
      const { armed, arrow, makeRoom } = useUiStore.getState();
      if (drawing || armed || arrow || makeRoom) return;
      const { clientX, clientY, target } = event;
      longPress.current = {
        x: clientX,
        y: clientY,
        target,
        timer: window.setTimeout(() => {
          longPress.current = null;
          longPressFired.current = true;
          openContextMenuFromPress(clientX, clientY, target);
        }, LONG_PRESS_MS),
      };
    },
    [cancelLongPress, drawing, finishRecoveryConnect, interactive, onCanvasPointerDown, openContextMenuFromPress],
  );

  /** One ref read per move while nothing is pending — nothing is measured unless a hold is being timed. */
  const onCanvasPressMove = useCallback(
    (event: React.PointerEvent) => {
      const pending = longPress.current;
      if (!pending) return;
      if (Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > LONG_PRESS_DRIFT_PX) cancelLongPress();
    },
    [cancelLongPress],
  );

  const onPaneDoubleClick = useCallback(
    (event: React.MouseEvent) => {
      if (!interactive) return;
      // React Flow has no `onPaneDoubleClick`, so this fires for the whole
      // canvas — including double-clicks on a node, which mean "edit this
      // label" and must not also drop a new element underneath it.
      const target = event.target as HTMLElement | null;
      if (!target?.classList.contains('react-flow__pane')) return;

      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const flowPosition = { x: Math.round(position.x - 88), y: Math.round(position.y - 34) };

      // A tool already armed (toolbar click) places that specific type, same
      // as a single click would. With nothing armed there is no default
      // "blank" type to guess anymore, so the caller opens a type picker
      // instead — see `onEmptyCanvasMenu`.
      if (useUiStore.getState().armed) {
        onCreateAt?.(flowPosition);
        return;
      }
      onEmptyCanvasMenu?.(flowPosition, { x: event.clientX, y: event.clientY });
    },
    [interactive, onCreateAt, onEmptyCanvasMenu, screenToFlowPosition],
  );

  /** A toolbar button arms a tool; the next click on empty canvas places it. */
  const onPaneClick = useCallback(
    (event: React.MouseEvent) => {
      // A click on empty canvas puts chosen sketch strokes down, as it does shapes.
      useUiStore.getState().setInkSelection([]);
      // A linked Junction in hand, or a part being drawn in another view, is put down where the
      // click lands (`commands/appearances.ts`).
      if (interactive && placeComposing(screenToFlowPosition({ x: event.clientX, y: event.clientY }))) return;
      if (interactive && useUiStore.getState().junctionPlacing) {
        placeInHand(screenToFlowPosition({ x: event.clientX, y: event.clientY }));
        return;
      }
      if (!interactive || !useUiStore.getState().armed) return;
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      onCreateAt?.({ x: Math.round(position.x - 88), y: Math.round(position.y - 34) });
    },
    [interactive, onCreateAt, screenToFlowPosition],
  );

  /** The connector under a point that a shape of `type` could be put into the middle of. */
  const connectorToTake = useCallback(
    (at: { clientX: number; clientY: number }, type: DraftNodeType) => {
      const pick = canSpliceType(type) ? edgeAtEvent(at) : null;
      return pick && pick.part !== 'control' ? pick.id : null;
    },
    [edgeAtEvent],
  );
  const onDropShape = useCallback(
    (centre: { x: number; y: number }, into: string | null) => onCreateAt?.({ x: Math.round(centre.x - 88), y: Math.round(centre.y - 34) }, into ?? undefined),
    [onCreateAt],
  );

  /**
   * Which connector the pointer is on, for its hover emphasis — measured once a frame at most, and
   * written to the store only when it changes, so moving across the canvas re-renders nothing but
   * the connector that gained the hover and the one that lost it. A press held down (a pan, a
   * marquee, a node or endpoint drag, a new connection), an armed tool, or a touch has no hover:
   * each of those is the pointer doing something else.
   */
  const hoverFrame = useRef<number | null>(null);
  const hoverAt = useRef<{ clientX: number; clientY: number } | null>(null);
  const hoverHandle = useRef<Element | null>(null);
  const setHover = useCallback((id: string | null, at?: { clientX: number; clientY: number }) => {
    const ui = useUiStore.getState();
    ui.setHoveredEdge(id);
    const edges = useEditorStore.getState().document.edges;
    const hovered = id ? edgeIndex(edges).get(id) : undefined;
    ui.setHoveredRecoveryParent(hovered?.compensationFor ?? (hovered && linkedCompensations(edges, hovered.id).length > 0 ? hovered.id : null));
    // A connection handle in front of the line keeps its own crosshair unless told otherwise, and so
    // does a selected shape's side with its resize arrows. Only the one under the pointer is told: an
    // attribute on the canvas restyled every handle in the diagram (twelve a shape) each time the
    // pointer met or left a connector — 18 ms at 500 shapes.
    const handle = id !== null && at ? (window.document.elementFromPoint(at.clientX, at.clientY)?.closest('.react-flow__handle, .dc-resize-line') ?? null) : null;
    if (handle === hoverHandle.current) return;
    hoverHandle.current?.removeAttribute('data-edge-hover');
    handle?.setAttribute('data-edge-hover', '');
    hoverHandle.current = handle;
  }, []);
  const scheduleHover = useCallback(
    (event: React.PointerEvent) => {
      const ui = useUiStore.getState();
      // A shape tool that can go into a connector's middle shows which one a click would put it in.
      if (ui.armed && canSpliceType(ui.armed.type) && event.pointerType !== 'touch' && event.buttons === 0 && !ui.interactionActive) {
        if (ui.hoveredEdgeId !== null) setHover(null);
        hoverAt.current = { clientX: event.clientX, clientY: event.clientY };
        if (hoverFrame.current !== null) return;
        hoverFrame.current = requestAnimationFrame(() => {
          hoverFrame.current = null;
          const at = hoverAt.current;
          if (!at || !useUiStore.getState().armed) return;
          const pick = edgeAtEvent(at);
          useUiStore.getState().setSpliceArmedEdgeTarget(pick && pick.part !== 'control' ? pick.id : null);
        });
        return;
      }
      if (event.pointerType === 'touch' || event.buttons !== 0 || ui.armed || ui.interactionActive || ui.reconnectDragActive) {
        hoverAt.current = null;
        if (ui.hoveredEdgeId !== null || hoverHandle.current) setHover(null);
        return;
      }
      hoverAt.current = { clientX: event.clientX, clientY: event.clientY };
      if (hoverFrame.current !== null) return;
      hoverFrame.current = requestAnimationFrame(() => {
        hoverFrame.current = null;
        const at = hoverAt.current;
        if (!at) return;
        const pick = edgeAtEvent(at);
        setHover(pick?.part === 'label' && pick.group ? edgeToSelect(pick, useEditorStore.getState().selection.edges) : (pick?.id ?? null), at);
      });
    },
    [edgeAtEvent, setHover],
  );
  const clearHover = useCallback(() => {
    hoverAt.current = null;
    if (useUiStore.getState().armed) useUiStore.getState().setSpliceArmedEdgeTarget(null);
    if (hoverFrame.current !== null) cancelAnimationFrame(hoverFrame.current);
    hoverFrame.current = null;
    // The connector can have gone, taking its hover with it, and left the mark on what it met.
    if (useUiStore.getState().hoveredEdgeId !== null || hoverHandle.current) setHover(null);
  }, [setHover]);
  useEffect(() => clearHover, [clearHover]);
  // Arming a tool or switching into (or out of) Present hands the pointer to something else.
  const armedTool = useUiStore((state) => state.armed);
  useEffect(() => {
    clearHover();
  }, [armedTool, mode, clearHover]);

  /**
   * Keyboard shortcuts create an element under the cursor, so the pointer
   * position is tracked outside React — re-rendering the canvas on every mouse
   * move to keep it in state would be indefensible. Only the screen point is
   * kept: the camera moves under a cursor that has not, and where it is on the canvas is worked out
   * when a shortcut asks (`pointerFlow`), through the conversion registered below.
   */
  const onPointerMove = useCallback(
    (event: React.PointerEvent) => {
      pointer.screenX = event.clientX;
      pointer.screenY = event.clientY;
      pointer.known = true;
      scheduleHover(event);
    },
    [scheduleHover],
  );
  useEffect(() => {
    pointer.toFlow = screenToFlowPosition;
    return () => {
      if (pointer.toFlow === screenToFlowPosition) pointer.toFlow = null;
    };
  }, [screenToFlowPosition]);
  useEffect(
    () => () => {
      pointer.known = false;
    },
    [],
  );
  // Alt switches alignment snapping off for as long as it is held (`snapBypass.ts`).
  useEffect(() => trackSnapBypass(), []);
  const onPointerLeave = useCallback(() => {
    // Off the canvas (over the toolbar, a panel, another window), a shortcut places near the
    // selection or mid-view instead of wherever the cursor last crossed the canvas.
    pointer.known = false;
    clearHover();
  }, [clearHover]);

  /**
   * A click on a connector selects the one `edgePick.ts` names — not React Flow's pick, which is
   * whatever is painted on top at that pixel: a node's invisible connection handle over the end of
   * an arrow, or a neighbouring connector's hit path. Taken in the capture phase so neither the
   * handle, the node behind it nor the pane sees the click. Anything that isn't a connector (a node,
   * an attachment chip, empty canvas) goes on to its own handler untouched.
   */
  const onCanvasClickCapture = useCallback(
    (event: React.MouseEvent) => {
      if (recoveryClickConsumed.current) {
        recoveryClickConsumed.current = false;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      // The lift after a long-press still produces a click; the menu is up and that click is not
      // a click on anything.
      if (longPressFired.current) {
        longPressFired.current = false;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (useUiStore.getState().recoveryConnect) {
        // While the recovery arrow is armed, only a shape can complete it. Empty canvas and
        // underlying connector clicks leave the gesture waiting instead of changing selection.
        if (event.target instanceof Element && event.target.closest('.react-flow__node')) return;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      // React Flow leaves a touch on empty canvas to its touch panning — `Pane`'s pointer-down
      // capture steps aside for `pointerType === 'touch'` — and with marquee selection on, its pane
      // click only ever fires from that pointer path. So a finger's tap on empty canvas reaches
      // neither its deselect nor `onPaneClick`; both are answered here instead.
      if (
        interactive &&
        event.button === 0 &&
        lastPressPointerType.current !== 'mouse' &&
        event.target instanceof Element &&
        event.target.classList.contains('react-flow__pane')
      ) {
        if (useUiStore.getState().armed) onPaneClick(event);
        else useEditorStore.getState().setSelection({ nodes: [], edges: [] });
        return;
      }
      // Presenting a walk: a connector clicked is the one told next, so an order nobody chose
      // becomes the one the presenter takes (`editorStore.tellWalkNext`). A flow the file holds
      // stays as written, and a click on a shape or a chip is still that shape's or chip's.
      const presented = useEditorStore.getState();
      if (presented.mode === 'present' && presented.flowPlayback.walk && event.button === 0) {
        if (event.target instanceof Element && event.target.closest('.react-flow__node, button, [role="button"], [data-callout-scroll]')) return;
        const pick = edgeAtEvent(event);
        if (pick && pick.part !== 'control' && presented.tellWalkNext(pick.id)) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
      // During an outage walk a plain click on a connector takes it down, the way one on a shape
      // does. A modified click still only selects, and the walk's own notes and list keep theirs.
      if (
        (interactive || presentingWalk()) &&
        presented.outage.active &&
        event.button === 0 &&
        !event.shiftKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !useUiStore.getState().armed &&
        !(event.target instanceof Element && event.target.closest('button, [role="button"], .react-flow__panel'))
      ) {
        const pick = edgeAtEvent(event);
        if (pick && pick.part !== 'control') {
          event.preventDefault();
          event.stopPropagation();
          presented.cutConnector(pick.id);
          return;
        }
      }
      const trace = useUiStore.getState().flowTrace;
      if (trace && event.button === 0) {
        const pick = edgeAtEvent(event);
        if (pick && pick.part !== 'control') {
          event.preventDefault();
          event.stopPropagation();
          const choices = pick.group ?? pick.tied;
          if (choices.length > 1) useUiStore.getState().setFlowTrace({ ...trace, choices });
          else useEditorStore.getState().traceEdge(pick.id);
        }
        return;
      }
      const armedTool = useUiStore.getState().armed;
      if (armedTool && interactive && event.button === 0 && !isEditableTarget(event.target) && canSpliceType(armedTool.type)) {
        // A Queue, Data Store, Service, Component or Junction placed onto a connector goes into its
        // middle — the same edit as dropping an unconnected one there.
        const pick = edgeAtEvent(event);
        if (pick && pick.part !== 'control') {
          event.stopPropagation();
          const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
          onCreateAt?.({ x: Math.round(position.x - 88), y: Math.round(position.y - 34) }, pick.id);
          return;
        }
      }
      if (!interactive || event.button !== 0 || armedTool) return;
      if (isEditableTarget(event.target)) return;
      // The click that ends dragging a bend is not a click on the connector.
      if (endsBendDrag()) {
        event.stopPropagation();
        return;
      }
      const pick = edgeAtEvent(event);
      if (!pick || pick.part === 'control') return;
      event.stopPropagation();
      // A click is the person asking for this connector: its panel opens, even if it was quiet.
      useUiStore.getState().setQuietEdge(null);
      const editor = useEditorStore.getState();
      const current = editor.selection;
      if (event.shiftKey || event.metaKey || event.ctrlKey) {
        const id = pick.group ? edgeToSelect(pick, []) : pick.id;
        const edges = current.edges.includes(id) ? current.edges.filter((known) => known !== id) : [...current.edges, id];
        editor.setSelection({ nodes: current.nodes, edges });
      } else {
        // Only the second click of a click is a repeat: a double-click (to edit a label) must edit the
        // connector its first click chose, not step past it.
        const id = event.detail > 1 ? (current.edges.length === 1 ? current.edges[0]! : pick.id) : edgeToSelect(pick, current.nodes.length === 0 ? current.edges : []);
        editor.setSelection({ nodes: [], edges: [id] });
      }
      setHover(pick.group ? edgeToSelect(pick, useEditorStore.getState().selection.edges) : pick.id, event);
    },
    [edgeAtEvent, interactive, onCreateAt, onPaneClick, screenToFlowPosition, setHover],
  );

  // A pan or zoom by the user slides the canvas out from under a menu pinned to a screen point, and
  // wheel/trackpad gestures never fire the pointerdown those menus close on. Programmatic moves
  // (fit, reveal) pass no event and leave them be.
  const onMoveStart = useCallback((event: MouseEvent | TouchEvent | null) => {
    clearHover();
    if (!event) return;
    // A wheel or trackpad scroll has already moved the camera when it starts (and a single step
    // reports nothing else); a press has only started a gesture that may never move (see `onMove`).
    if (!PRESS_EVENTS.has(event.type)) presenterMovedCamera(event);
    const ui = useUiStore.getState();
    if (ui.contextMenu) ui.setContextMenu(null);
    if (ui.destinationMenu) ui.setDestinationMenu(null);
    if (ui.quickConnect) {
      ui.setQuickConnect(null);
      if (ui.continuation?.trigger === 'drop') ui.setContinuation(null);
    }
  }, [clearHover]);

  // A presenter's own hand on the camera (a drag, a wheel — never the presentation's own moves,
  // which come with no event): guided framing stands down until asked back (`resumeFraming`). Judged
  // when the camera actually moves, not when a gesture starts: in Present every plain click starts
  // one, and clicking an attachment chip to reveal its note turned framing off.
  // A collaborator's own gesture lets go of a presenter they follow, the same way.
  const onMove = useCallback((event: MouseEvent | TouchEvent | null) => {
    presenterMovedCamera(event);
    stopFollowingOnGesture(event);
    // A hand on the camera ends whatever move the app had under way: it is where it is now.
    if (event) settle();
  }, []);

  const onMoveEnd = useCallback(
    (event: unknown, viewport: { x: number; y: number; zoom: number }) => {
      // A camera the app moved is not a camera anybody chose, and storing it would make merely
      // stepping into a shape a change to the file — a save, a new content stamp, and every other
      // tab told the canvas changed, for looking around. React Flow reports the gesture that
      // caused a move and nothing at all for its own, which is exactly the line to draw.
      if (!event) return;
      // Presentation is never saved: a presenter's pans (and, in Present, every plain click, which
      // starts and ends a gesture) wrote the presentation's camera into the file. Leaving Present
      // puts the editing camera back.
      if (useEditorStore.getState().mode === 'present') return;
      // Persisted as document state, deliberately not as an undo step: nobody
      // wants Ctrl+Z to undo a scroll.
      useEditorStore.getState().persistViewport(viewport);
    },
    [],
  );

  const grid = document.settings.grid;

  return (
    <div
      ref={paneRef}
      className="dc-canvas"
      // A bulk selection leaves out the resize handles' hit rings (`bulkSelection.ts`).
      data-bulk-selection={selection.nodes.length >= BULK ? 'true' : undefined}
      data-attach-drag={carryingCapsule ? 'true' : undefined}
      data-explain={explainDimming ? 'on' : undefined}
      data-explain-stage={explainOverview ? 'overview' : undefined}
      data-story={story}
      data-beat={beat}
      data-focus={focusActive ? 'on' : undefined}
      data-trace={traceActive ? 'on' : undefined}
      data-make-room={makingRoom ? (makeRoomLine?.axis ?? 'armed') : undefined}
      data-arrow={arrowInHand || undefined}
      data-lens={lensActive ? 'on' : undefined}
      data-outage={outageActive || outageStaged ? 'on' : undefined}
      data-outage-staged={outageStaged ? 'true' : undefined}
      data-connect-cancelled={connectionCancelled ? 'true' : undefined}
      data-pencil={drawing ? pencil : undefined}
      data-junction-placing={placingJunction ? 'true' : undefined}
      data-recovery-connecting={recoveryConnect ? 'true' : undefined}
      style={explainAccent ? ({ '--dc-explain-accent': explainAccent } as CSSProperties) : undefined}
      onPointerDownCapture={onCanvasPressStart}
      onPointerMoveCapture={onCanvasPressMove}
      onPointerUpCapture={cancelLongPress}
      onPointerCancelCapture={cancelLongPress}
      onClickCapture={onCanvasClickCapture}
      onDoubleClickCapture={(event) => {
        if (useUiStore.getState().flowTrace) { event.preventDefault(); event.stopPropagation(); }
      }}
      onPointerLeave={onPointerLeave}
      // The one Tab stop for the whole diagram — individual nodes/edges are deliberately not
      // real DOM tab stops (see `nodesFocusable`/`edgesFocusable` below); Tab reaches "the
      // canvas" once, and Alt+Arrow/arrow-key navigation moves *selection* from there on,
      // matching `ContextMenu.tsx`'s existing virtual-focus precedent rather than adding a
      // second, competing kind of per-node DOM focus.
      tabIndex={0}
      // A plain `div` can't carry a name on its own — many screen readers ignore `aria-label` there.
      role="application"
      aria-roledescription="diagram canvas"
      aria-label="Diagram canvas"
    >
      <StyleBackdrop />
      <Markers />
      {mode === 'present' && <PresentationPointer />}
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onSelectionChange={onSelectionChange}
        onNodeClick={onRecoveryNodeClick}
        onEdgeClick={viewing ? selectSharedEdge : undefined}
        onNodeDragStart={onNodeDragStart}
        onNodeDragStop={onNodeDragStop}
        onNodeContextMenu={onNodeContextMenu}
        onEdgeContextMenu={onEdgeContextMenu}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        onDoubleClick={onPaneDoubleClick}
        onPaneClick={onPaneClick}
        onPaneContextMenu={onPaneContextMenu}
        onPointerMove={onPointerMove}
        onMoveStart={onMoveStart}
        onMove={onMove}
        onMoveEnd={onMoveEnd}
        defaultViewport={document.viewport}
        minZoom={CANVAS_ZOOM.min}
        maxZoom={CANVAS_ZOOM.max}
        // Every handle both starts and accepts a connection. Strict mode would
        // force the user to aim at the one handle designated as a target, which
        // is exactly the fiddling this tool exists to avoid.
        connectionMode={ConnectionMode.Loose}
        // Slightly past React Flow's own default (20px) — with 3 handles per
        // side now sitting closer together, this is what lets its native
        // nearest-handle highlight/snap (`.connectingto.valid`) still engage
        // without pixel-precision aim. Short enough that a drop on a shape's body, away from its
        // handles, still reaches `onConnectEnd`'s own hit test (which connects to the shape, pinning
        // nothing) instead of always resolving to one specific handle. The centre dead zone
        // (`CENTER_DROP_TOLERANCE` in `routing.ts`) belongs to re-pointing an existing connector's
        // end, not to this drop.
        connectionRadius={28}
        // A press on a handle only becomes a new connector once it has really moved — the same 4px a
        // connector's own endpoint drag waits for. React Flow's default (1px) turned the jitter of a
        // plain click on the end of an arrow (where the handles sit) into a connection drag that ended
        // on empty canvas and offered to create a node there.
        connectionDragThreshold={DRAG_THRESHOLD_PX}
        // And a press on a shape only becomes a move once it has moved that far too. React Flow's
        // default (1px) started a Move — and could commit one, with snapping pulling the shape a few
        // units — from the jitter of an ordinary click. Measured in screen pixels, at any zoom.
        nodeDragThreshold={DRAG_THRESHOLD_PX}
        autoPanSpeed={edgePanSpeed}
        // React Flow's click-to-connect (click one handle, then another) is off: nothing in the app
        // offers it, and with a node's handles sitting over the end of every arrow, two clicks near two
        // arrowheads quietly drew a new connector between them.
        connectOnClick={false}
        nodesDraggable={interactive}
        nodesConnectable={interactive}
        elementsSelectable={interactive}
        // React Flow's own default per-node/edge keyboard handling (native `tabIndex`, and its own
        // Enter/Space/Escape select-or-deselect plus arrow-key move) is turned off outright rather
        // than coordinated with: left on, it ran independently of and after `EditorScreen.tsx`'s own
        // keyboard handling for the exact same keys — a focused+selected node's arrow press could be
        // double-handled (React Flow's own uncommitted move plus this app's committed, undo-tracked
        // `nudgeSelection`), and Tab landing on an unselected node then Enter would select-then-open
        // it as an uncoordinated two-hop side effect. It also made every node and edge its own Tab
        // stop, which doesn't scale past a handful of elements. `.dc-canvas`'s own `tabIndex` above
        // is the one Tab stop for the whole diagram now; `nudgeSelection` and the new spatial/
        // relationship navigation are the only way arrow keys move anything.
        nodesFocusable={false}
        edgesFocusable={false}
        // What a connector lies in front of is `projectEdges`'s to say.
        elevateEdgesOnSelect={false}
        panOnScroll
        // Off while the Pencil is in hand: React Flow starts its marquee from a React capture handler,
        // ahead of the Pencil's own listener, and a stroke drawn as a suggestion strip closed went on
        // to drag a selection rectangle across the canvas.
        // And while a shape is in hand, whose drag draws it (`DrawShapeLayer.tsx`), for the same reason.
        selectionOnDrag={interactive && !drawing && !armedShape && !arrowInHand}
        // Button 1 (middle-mouse-drag) still pans; button 2 (right) is freed for the context menu —
        // see `onPaneContextMenu`'s own comment for why React Flow's `Pane` would otherwise swallow
        // the native `contextmenu` event before it ever reaches that handler.
        panOnDrag={interactive ? PAN_WITH_MIDDLE_BUTTON : true}
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        multiSelectionKeyCode={MULTI_SELECT_KEYS}
        // A marquee is already a plain drag on empty canvas (`selectionOnDrag`). React Flow's own
        // selection key — Shift, the same key as adding to the selection — also turned a Shift-press
        // *on* a connector or shape into the start of a marquee, which swallowed Shift-click.
        selectionKeyCode={null}
        proOptions={PRO_OPTIONS}
        forceColorMode={theme.name}
        connectionLineStyle={connectionLineStyle}
      >
        {arriving && <OpeningWatch documentId={documentId} empty={documentNodes.length === 0} inRoom={inRoom} />}
        {grid !== 'none' && (
          <CanvasGrid grid={grid} color={theme.grid} bleed={authoring} />
        )}

        <ViewportLayer>
          {tracing && <FlowTraceBadges />}
          {interactive && <FanInPreview />}
          {/*
            Both of these are drag-in-progress chrome, meaningless once the
            gesture that produced them ends — and impossible to produce at all
            in present mode, where dragging and resizing are disabled. Gating
            on `interactive` here (rather than relying solely on clearing the
            state at the right moment) means a stale value can never render,
            including across a mode switch mid-gesture.
          */}
          {interactive && <GuideLines guides={guides} />}
          {interactive && armedShape && onDrawShape && <DrawShapeLayer paneRef={paneRef} onDraw={onDrawShape} />}
          {interactive && armedShape && <CarriedShape paneRef={paneRef} connectorAt={connectorToTake} onDrop={onDropShape} />}
          {/* Make room: the line everything past is pushed from, and the band of room made (or closed). */}
          {makeRoomLine && <MakeRoomLine line={makeRoomLine} />}

          {/* Where deleted shapes and connectors fade (`changeMotion.ts` fills it, imperatively and
              briefly). React renders it empty and never touches what is put inside. */}
          <div className="dc-departures" aria-hidden="true" />

          {/* Not gated on `interactive`: which room you are standing in is as true in a
              walkthrough as it is while drawing, and the frame is inert either way. */}
          <RoomFrame />

          {interactive && <ContinuationGhost />}
          {interactive && <RecoveryConnectGhost />}

          {/* An AI agent's change still being prepared (desktop only): drawn over the diagram, never in it. */}
          <AgentPreviewLayer />

          {/* A pending proposal's reviewed result (desktop only), while `ProposalPanel` shows it. */}
          <ProposalPreviewLayer />

          {/* What Tidy up would change, while the person decides (`TidyBar`). Never in the document. */}
          <TidyPreviewLayer />
          {/* What a replica, a standby or a peer would add, while the person decides (`ComposeBar`). */}
          <ComposePreviewLayer />
          {/* What Arrange would change, in the direction chosen (`ArrangeBar`). Never in the document. */}
          <ArrangePreviewLayer />
          {/* What adding from a connected source would put here, while the person decides. Never in the document. */}
          <SourcePreviewLayer />
          <LivingPreviewLayer />
          {/* The Evidence lens: what each drawing cites and how it stands, while the person looks. Never in the document. */}
          <EvidenceLensLayer />

          {/* Other people in a live session: their pointers and what they hold. Never exported. */}
          <PresenceLayer />

          {/* Handwritten sketches sit over everything else drawn in the room, as on a whiteboard. */}
          <InkLayer theme={theme.name} selectable={interactive && !drawing && !armedShape && !arrowInHand && !outageActive} />

          {/* What an outage does, written over the diagram like a whiteboard review. Never exported. */}
          {outageActive && <OutageLayer />}
          {outageStaged && <OutageStagedLayer />}

          {interactive && attachTarget && (
            <div
              className="dc-attach-affordance"
              style={{ transform: `translate(${attachTarget.x}px, ${attachTarget.y - 30}px)` }}
            >
              Attach to {truncateForAffordance(attachTarget.text || defaultTextFor(attachTarget.type))}
            </div>
          )}
        </ViewportLayer>
        {/* A past revision, drawn over the hidden live diagram while the timeline shows it. Never in the document. */}
        <HistoryLens />
        {/* Compare: what differs, marked on the lens, or both versions side by side. */}
        <CompareOverlay />
        <CompareSplit />
        {outageActive && <OutageDock />}
        {outageStaged && <OutageStagedStyles />}
        {authoring && <FramePreview />}
      </ReactFlow>
      <BuildUpStyles />
      <StoryStyles />
    </div>
  );
});

/** An outage walk shown while presenting, with no flow being told over it: a click still takes something down. */
function presentingWalk(): boolean {
  const state = useEditorStore.getState();
  return state.mode === 'present' && state.outage.active && !state.flowPlayback.active;
}

/**
 * The canvas, inside the one place that looks up React Flow's edge-label layer for every
 * connector's labels (`EdgeLabels.tsx`) — outside `CanvasBody` so that lookup isn't repeated per
 * connector, which is what made every pan frame and every click cost a DOM query per connector.
 */
export const Canvas = memo(function Canvas(props: CanvasProps) {
  return (
    <DiagramTheme>
      <EdgeLabelRoot>
        <CanvasBody {...props} />
      </EdgeLabelRoot>
      {/* Beside the canvas, not in it: the canvas's own press handlers (a touch long-press opens its
          context menu, a tap deselects) must never see a press on this offer's buttons. */}
      <FollowPrompt />
      <CanvasLegend />
    </DiagramTheme>
  );
});
