import { offerDestinations } from '../commands/destinations';
import { playbackFlowOf } from '../document/sequenceFlow';
import { CONNECTOR_STYLE, connectorStrokePath, styledConnectorPath } from '../render/connectorStyle';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { returnFocusToCanvas } from './canvasFocus';
import { LIMITS } from '../document/limits';
import { updateEdge, updateEdgeAttachment } from '../document/operations';
import { reconnectProblem } from '../document/reconnect';
import { TEXT_FIELD_LIMITS } from '../document/sanitize';
import { anchorOnShape } from '../document/queueGeometry';
import { useInternalNode, useReactFlow, useReactFlowStoreApi, type EdgeProps } from '@xyflow/react';
import { useShallow } from 'zustand/react/shallow';
import { lentAccent } from '../document/boundaryKinds';
import { behindOf, edgesBehind, isFloor } from '../document/folding';
import type { DraftEdge, DraftNode, DraftPoint, EdgeRouting } from '../document/types';
import { sequenceLayoutFor, sizingContext } from '../nodes/describe';
import { columnNear, offsetOnLifeline, participantAt } from '../sequence/layout';
import { capabilityFor, categoryOf, type NodeCategory } from '../document/connectorSemantics';
import { edgeTierInPlayback, findFlow, lensEdgeTier, stepIndexOf, type ExplainTier } from '../document/flow';
import { dimming } from '../presentation/scene';
import { explaining, stepContextOf } from '../presentation/stepContext';
import { junctionEndOf, messagingForEdge, signalForEdge, waitForEdge } from '../presentation/stepSignal';
import { citedOf } from '../presentation/evidence';
import { EdgeSignal } from './presentation/EdgeSignal';
import { EvidenceMark } from './presentation/EvidenceMark';
import { hatchRef, markerRef, originRef } from '../render/svg/markers';
import {
  rectOf,
  snappedAnchorForDrop,
  handleIdForAnchor,
  LABEL_LINE_GAP,
  RESPONSE_SEED_SUFFIX,
  arrowSeed,
  captionAwayForLane,
  endTangent,
  labelChipSide,
  labelLaneOffset,
  laneIndex,
  responseAwayAt,
  saidByTrunk,
  strokeSeed,
  type Rect,
  type RoutedEdge,
  type Side,
} from '../edges/routing';
import { routingPlan } from '../edges/bundles';
import { labelGroupPlan, labelLeader, pointAlong, pointFromEnd } from '../edges/labelGroups';
import { replyLabelPlan } from '../edges/replyLabels';
import { wordsYield, wordsYieldStyle } from './wordsYield';
import { CAPTION_PADDING_X, CAPTION_PADDING_Y, LABEL_PADDING_X, LABEL_PADDING_Y, fittedConnectorCaption, labelChipSize, layoutEdgeLabel, layoutEdgeResponse, layoutRecoveryLabel } from '../edges/labelLayout';
import { RESPONSE_DASH, dashForEdge, markerVariantForEdge, resolveEdgeColor } from '../edges/kindStyle';
import { proposedSleeve } from '../edges/proposed';
import { ENTRY_RADIUS, ENTRY_WIDTH, entryRings } from '../edges/entry';
import { RESERVE_LANE_OPACITY, heldInReserve, reserveLane, reserveLine } from '../edges/reserve';
import { drawnAsProposed } from '../store/proposed';
import { compensationLabelParts } from '../edges/compensationMarker';
import { compensationDisplayLabel } from '../document/compensation';
import { EdgeLabels } from './EdgeLabels';
import { boundaryAt, shapeAt } from './dragTargets';
import { rectOfInternal } from './edgeGeometry';
import { connectorMarkRow, markRowAttachmentsWidth } from '../edges/connectorMarks';
import { getMeasurer } from '../render/text/measure';
import { drawnOf, touching } from '../nodes/contact';
import { obstaclesForEdge, withoutNodes } from '../edges/obstacles';
import { badgeCrowds, badgePoint } from '../edges/badgePoint';
import { bridgePath } from '../edges/bridge';
import { NO_CROSSINGS, crossingPlan, withoutMoving } from '../edges/crossings';
import { AttachmentChipRow, type AttachmentActions } from './AttachmentPresentation';
import { OpenPointMarker } from './OpenPointMarker';
import { unresolvedOpenPointsFor } from '../document/openPoints';
import { captionAnchor as captionAnchorRect, conditionChipRect, conditionChipSize, edgeMetaText, labelChipRect } from '../edges/describe';
import type { OccupiedRect } from '../openPoints/marker';
import { connectorCaptionText } from '../edges/captionText';
import { sketchArrowPath } from '../render/roughness/roughArrow';
import { accentOf } from '../render/theme/tokens';
import { isEdgeFocused, lensFlow, useEditorStore, type EditorStore } from '../store/editorStore';
import { drawnDocument, drawnEdge, drawnEdges, drawnNodes } from '../store/drawn';
import { outageEdgeOf } from '../store/outage';
import { selectEdge, selectNode } from '../store/selectors';
import { useUiStore } from '../store/uiStore';
import { useAuthoring } from '../store/authoring';
import { holdWords, letGoOfWords } from '../store/wordsInHand';
import { useDiagramStyle } from './useDiagramStyle';
import { useThemeValue } from '../theme/useTheme';
import { FONTS, cssFont } from '../render/text/fonts';
import { Lru } from '../lib/lru';
import { CAMERA_MS, REVEAL_SOURCE_MS, drawInMs } from '../camera/moves';
import { motionMs, prefersReducedMotion } from '../lib/motion';
import { buildUpOf, edgeBuildUp, edgeRevealLate } from '../presentation/buildUp';
import { seenCrossings } from '../presentation/visibleEdges';
import { useHeldForLanding } from './buildUpArrival';
import { isImeKeyEvent } from '../lib/isEditableTarget';
import { EdgeBendHandles, type BendPreview } from './EdgeBendHandles';
import { stepPolyline, translateWaypoints } from '../edges/waypoints';
import { connectorOverlayOf, type LabelSide } from './connectorOverlay';
import { computeEdgeRoutes, edgeRoutes, routedCaption, routedLabel, searchAllowed, withCaptionAt, type EdgeRouteInputs, type EdgeRoutes } from '../edges/edgeRoutes';
import { endpointPlan } from '../edges/endpoints';
import { sequenceAnchorRect } from '../edges/sequenceAnchors';
import { separationPlan } from '../edges/separation';
import { withWords, wordsPlan } from '../edges/wordsPlan';
import { DRAG_THRESHOLD_PX } from './gestureThresholds';
import { DOT_REACH } from './hitRings';
import { roomBeside } from './handlePlaces';
import { heldShort, touchingLine, type TouchingLine } from '../edges/contact';
import { PORTAL_RING, portalName, portalOf, portalWordsRect, slotPoint, type PortalEnd } from '../edges/portal';
import { portalPlan } from '../edges/portalPlan';
import { morphRoute, settleRoute } from './routeMorph';

const NO_OBSTACLES: readonly Rect[] = [];

function RecoveryHoverTooltip({ parentId, x, y, side }: { parentId: string; x: number; y: number; side: Side }) {
  const parent = useEditorStore((state) => selectEdge(state.document, parentId));
  const source = useEditorStore((state) => selectNode(state.document, parent?.source ?? ''));
  const target = useEditorStore((state) => selectNode(state.document, parent?.target ?? ''));
  if (!parent) return null;
  const anchor = side === 'right' ? `translate(0, -100%) translate(${x + 16}px, ${y - 10}px)`
    : side === 'left' ? `translate(-100%, -100%) translate(${x - 16}px, ${y - 10}px)`
      : `translate(-50%, -100%) translate(${x}px, ${y - 18}px)`;
  return (
    <div className="dc-recovery-hover-tooltip" role="tooltip" style={{ transform: anchor }}>
      <span className="dc-recovery-hover-glyph" aria-hidden="true">↶</span>
      <span className="dc-recovery-hover-copy">
        <span className="dc-recovery-hover-eyebrow">Recovery for</span>
        <span className="dc-recovery-hover-route">
          <span title={source?.text || source?.type}>{source?.text || source?.type || 'Source'}</span>
          <span aria-hidden="true">→</span>
          <span title={target?.text || target?.type}>{target?.text || target?.type || 'Target'}</span>
        </span>
      </span>
    </div>
  );
}

/** Each connector's last routes and every input they were made from, compared by identity. Most
 *  renders (selection, lens, playback, hover) move none of them, and building the shared cache's
 *  string key meant serialising every obstacle rect on each of those renders, for every connector. */
const LAST_ROUTES = new Lru<string, { inputs: readonly unknown[]; routes: EdgeRoutes; line: TouchingLine; reply: TouchingLine | null }>(LIMITS.maxEdges);

/** The route each connector was last drawn along, before wobble or bridges: what a changed route
 *  eases from (`routeMorph.ts`). */
const LAST_DRAWN = new Lru<string, string>(LIMITS.maxEdges);

interface DragOverride {
  endpoint: 'source' | 'target';
  point: { x: number; y: number };
}

/** A degenerate rect at a single point — `anchorPoint` resolves it to exactly
 *  that point regardless of side/offset, which is what lets a live drag point
 *  stand in for a node's rect in `routeBetween` with no special-casing there. */
function pointRect(point: { x: number; y: number }): Rect {
  return { x: point.x, y: point.y, width: 0, height: 0 };
}

/**
 * Anchors the label chip to whichever side of the line `labelSide` picked, instead of centering
 * it on the line itself — the fix for a label visually cut through by its own connector. Only
 * this chip moves; the event dot, conditional diamond, caption, and condition chip all keep
 * anchoring straight at `(x, y)` as before, since they were never the ones being cut through.
 */
function labelChipTransform(side: Side, x: number, y: number): string {
  // Set back by the chip's padding, so the text — not the chip — is `LABEL_LINE_GAP` from the line,
  // where a relationship caption's text sits.
  switch (side) {
    case 'right':
      return `translate(0, -50%) translate(${x + LABEL_LINE_GAP - LABEL_PADDING_X}px, ${y}px)`;
    case 'left':
      return `translate(-100%, -50%) translate(${x - LABEL_LINE_GAP + LABEL_PADDING_X}px, ${y}px)`;
    case 'top':
      return `translate(-50%, -100%) translate(${x}px, ${y - LABEL_LINE_GAP + LABEL_PADDING_Y}px)`;
    case 'bottom':
      return `translate(-50%, 0) translate(${x}px, ${y + LABEL_LINE_GAP - LABEL_PADDING_Y}px)`;
  }
}

/**
 * A settled route that differs from the one this line last had eases into place (`routeMorph.ts`).
 * Not while `still`: a gesture's frames are already continuous, Sketch's arrowhead is its own path
 * and would be left behind, and a line drawing itself in for the first time has nothing to leave.
 *
 * The route it last had is kept by id, outside React: React Flow mounts a connector afresh when its
 * shapes move, and a ref would forget the very line it is leaving. Its own component, drawing
 * nothing, so the effect is declared unconditionally whatever the connector's render returns early on.
 */
function RouteMorph({ id, line, styledPath, still }: { id: string; line: React.RefObject<SVGPathElement | null>; styledPath: string; still: boolean }) {
  useLayoutEffect(() => {
    const element = line.current;
    const was = LAST_DRAWN.get(id);
    LAST_DRAWN.set(id, styledPath);
    if (!element) return;
    if (still) settleRoute(element);
    else if (was !== undefined && was !== styledPath) morphRoute(element, was, styledPath);
  }, [id, line, styledPath, still]);
  useEffect(() => {
    const element = line.current;
    return () => {
      if (element) settleRoute(element);
    };
  }, [line]);
  return null;
}

/**
 * One end of a portal's words ("→ Billing"): where the connector goes, said at the stub. A click
 * takes the view to the shape at the other end — the line that is not drawn, travelled.
 */
function PortalWords({ end, jumpTo, about, dimmed }: { end: PortalEnd; jumpTo: { x: number; y: number; width: number; height: number }; about: string; dimmed: boolean }) {
  const { setCenter, getZoom } = useReactFlow();
  // Placed by the same rule the export uses (`portalWordsRect`), with the box's own size left to CSS.
  const anchor = portalWordsRect(end, 0, 0);
  const shift = end.side === 'right' ? 'translate(0, -50%)' : end.side === 'left' ? 'translate(-100%, -50%)' : end.side === 'top' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)';
  return (
    <button
      type="button"
      className="dc-edge-portal-label nodrag nopan"
      data-dimmed={dimmed ? 'true' : undefined}
      title={about}
      aria-label={about}
      style={{ transform: `${shift} translate(${anchor.left}px, ${anchor.top}px)` }}
      onClick={(event) => {
        event.stopPropagation();
        void setCenter(jumpTo.x + jumpTo.width / 2, jumpTo.y + jumpTo.height / 2, { zoom: getZoom(), duration: motionMs(CAMERA_MS.seek) });
      }}
    >
      {end.text}
    </button>
  );
}

/** Same idea for the condition chip — stacked below the caption for a horizontal line
 *  (unchanged), stacked beside the line for a vertical one. */
function conditionTransform(side: Side, x: number, top: number): string {
  switch (side) {
    case 'right':
      return `translate(0, 0) translate(${x + LABEL_LINE_GAP}px, ${top}px)`;
    case 'left':
      return `translate(-100%, 0) translate(${x - LABEL_LINE_GAP}px, ${top}px)`;
    case 'top':
    case 'bottom':
      return `translate(-50%, 0) translate(${x}px, ${top}px)`;
  }
}

/** The chip row where `connectorMarkRow` puts it, pinned by the edge that must not move: the browser
 *  measures the chips, and a row a pixel wider than measured grows away from the tab or the words. */
function attachmentRowTransform(anchor: 'start' | 'middle' | 'end', x: number, top: number): string {
  const shift = anchor === 'start' ? '0' : anchor === 'end' ? '-100%' : '-50%';
  return `translate(${shift}, 0) translate(${x}px, ${top}px)`;
}

/**
 * Connector rendering.
 *
 * Geometry comes from `routeBetween` — the same function the SVG exporter
 * calls — so an exported connector traces exactly the path drawn here. The
 * rectangles it is given come from React Flow's live node measurements rather
 * than from the document, which is what lets a connector follow a node smoothly
 * while it is being dragged, before anything has been committed.
 */
/** How far short of a connector's far end its source mark sits: past the arrowhead and the shape's halo. */
const EVIDENCE_BACK = 40;

export const DraftEdgeView = memo(function DraftEdgeView({ id, selected }: EdgeProps) {
  // As it is drawn: at a collapsed boundary it ends at the card, and says what it leads to in there.
  const edge = useEditorStore((state) => drawnEdge(state, id));
  const behind = edge && behindOf(edge);
  // A primitive (an accent, or undefined), not the node object — so this
  // connector only re-renders when its *source's* colour actually changes,
  // and automatically follows both a recoloured source and a reconnected one.
  const sourceAccent = useEditorStore((state) => lentAccent(selectNode(state.document, edge?.source ?? '')));
  // A primitive, same reasoning as `sourceAccent` above — only re-renders when the pairing's
  // opinion of itself actually changes (e.g. a reconnect), not on every unrelated node edit. Not
  // Junction-transparent (unlike `EdgeInspectorPopover.tsx`'s own resolution): a false negative
  // (no marker on a Junction-mediated unusual pairing) is an acceptable, deliberately cheap
  // simplification for an ambient canvas hint — it never shows a *wrong* marker, only sometimes
  // omits one the popover's fuller resolution would have shown.
  // The pairing is read as one `"source>target"` category string, again a primitive, so both the
  // status marker and the caption's direction-aware wording (`relationshipCaptionLabel`) derive
  // from the same subscription.
  const pairing = useEditorStore((state) => {
    const source = selectNode(state.document, edge?.source ?? '');
    const target = selectNode(state.document, edge?.target ?? '');
    return source && target ? `${categoryOf(source)}>${categoryOf(target)}` : undefined;
  });
  const [sourceCategory, targetCategory] = (pairing?.split('>') ?? []) as [NodeCategory?, NodeCategory?];
  // What a line at a card joins is inside it: the card itself is no pairing to have an opinion of.
  const relationshipStatus =
    !behind && sourceCategory && targetCategory ? capabilityFor(sourceCategory, targetCategory)?.status : undefined;
  const showSequence = useEditorStore((state) => state.document.settings.showSequence);
  // Playback, step badges and Focus are read as small per-edge primitives, not as the whole
  // `flows`/`flowPlayback`/`focus` objects: a step change then re-renders only the connectors whose
  // own tier actually flipped, instead of every connector on the canvas (same as `DraftNodeView`).
  const tier = useEditorStore((state) => explainTierForEdge(state, id));
  // Not merely "presenting": a scene (a step that lights nothing) shows the diagram as it is, so
  // nothing here is dimmed or shown-as-told for it (`explaining`).
  const playbackActive = useEditorStore(explaining);
  // …and whether the rest is quietened for what is told: at a step, never at the opening or the
  // closing, which tell the whole path with the room at full strength round it (`dimming`).
  const playbackDimming = useEditorStore(dimming);
  // A flow that is built up as it is told: this connector is not in the picture yet, or has just
  // come into it (`presentation/buildUp.ts`). Derived from the flow and the step, never stored.
  const toldBuildUp = useEditorStore((state) => buildUpOfLine(state, id));
  // The step a walkthrough lands on in a new room mounts this connector already arriving. It is
  // kept out of the picture until the room has landed, and then comes in like any other
  // (`buildUpArrival.ts`): to everything below, one more connector that was unseen a moment ago.
  const buildUp = useHeldForLanding('edge', id, toldBuildUp === 'arriving') ? 'unseen' : toldBuildUp;
  // Coming into the picture going forward, the connector draws itself once, from where it leaves
  // to where it arrives. Only on the way in (unseen, then arriving): stepping back onto the step
  // that brought it finds it already drawn, and it does not perform again. The previous value is
  // kept in state and compared during render, which is how React asks for "what changed" without
  // an effect a frame late.
  // Leaving from a shape that is arriving with it, the line waits a beat for that shape.
  const drawsLate = useEditorStore((state) => edgeRevealLate(state, id));
  const [buildUpBefore, setBuildUpBefore] = useState(buildUp);
  const [drawingIn, setDrawingIn] = useState(false);
  if (buildUpBefore !== buildUp) {
    setBuildUpBefore(buildUp);
    setDrawingIn(buildUpBefore === 'unseen' && buildUp === 'arriving' && !prefersReducedMotion());
  }
  const groupRef = useRef<SVGGElement>(null);
  // The opening and closing overviews draw the whole path with a little more presence than an
  // already-told step has mid-story — the width is inline, so it has to be decided here.
  const overview = useEditorStore((state) => state.flowPlayback.active && state.flowPlayback.stage !== undefined);
  // Only the active connector can be in its response phase, so only it re-renders when that flips.
  const responsePhase = useEditorStore(
    (state) => state.flowPlayback.phase === 'response' && explainTierForEdge(state, id) === 'active',
  );
  const playingAccent = useEditorStore((state) => playingFlowOf(state)?.accent);
  // The one-shot signal replays exactly when this key changes (a new step, flow or reply phase)
  // and only the active connector carries one — every other connector reads a constant `null`.
  const transitionKey = useEditorStore((state) =>
    explainTierForEdge(state, id) === 'active' ? (stepContextOf(state)?.transitionKey ?? null) : null,
  );
  // What kind of interaction the step tells this connector as, and which of its ends is a Junction:
  // strings out of the step's one reading, and `null` for every connector but the step's own.
  const signal = useEditorStore((state) => (explainTierForEdge(state, id) === 'active' ? signalForEdge(state, id) : null));
  const signalVia = useEditorStore((state) => (explainTierForEdge(state, id) === 'active' ? junctionEndOf(state, id) : null));
  // The messaging shape an event goes into or comes from, and whether this connector waits for
  // another of the same step to land first: a string and a number, constant for every connector
  // but the step's own.
  const signalThrough = useEditorStore((state) => (explainTierForEdge(state, id) === 'active' ? messagingForEdge(state, id) : null));
  const signalWait = useEditorStore((state) => (explainTierForEdge(state, id) === 'active' ? waitForEdge(state, id) : 0));
  // A step a walkthrough lands on in another room is told when the room is there: while the room
  // is still flying in (`presentation.crossing`) its signal waits, where it used to play out under
  // the picture of the flight and be over by the time anyone could see it. `false` for every
  // connector but the step's own, so a room change re-renders only that one.
  const heldForLanding = useUiStore((state) => tier === 'active' && state.presentation.crossing);
  const stepNumber = useEditorStore((state) =>
    state.selectedFlowId ? stepIndexOf(findFlow(state.document, state.selectedFlowId), id) : undefined,
  );
  const focusDimmed = useEditorStore((state) => {
    if (!state.focus.active) return false;
    const self = drawnEdge(state, id);
    // A line is in focus with any of the connectors it stands for.
    return self ? !edgesBehind(self).some((each) => isEdgeFocused(state.focus, selectEdge(state.document, each) ?? self)) : false;
  });
  // The flow object comes straight out of `document.flows`, so its identity only changes when the
  // flow itself does — this subscription doesn't re-render every edge on unrelated store writes.
  const lensFlowValue = useEditorStore(lensFlow);
  // During an outage walk: a string out of the room's one memoized reading — see `store/outage.ts`.
  const outageReading = useEditorStore((state) => outageOfLine(state, id));
  const mode = useEditorStore((state) => state.mode);
  // Whether the diagram is being drawn (`store/authoring.ts`): what every editing affordance here
  // asks. `mode` is asked only by what presenting itself changes.
  const authoring = useAuthoring();
  // Identity-stable out of a per-document index — see `DraftNodeView`'s matching subscription.
  const openPoints = useEditorStore((state) => unresolvedOpenPointsFor(state.document.openPoints, { kind: 'edge', id }));
  // Bound to this edge's own id here, since `AttachmentActions` takes only an attachment id — the
  // host id is already known to the caller, not something every attachment mutation should have
  // to repeat. Actions are read when called, not subscribed to: they never change, and a
  // subscription per action per connector was thousands of selector calls on every store update.
  const attachmentActions: AttachmentActions = useMemo(
    () => ({
      update: (attachmentId, patch) => useEditorStore.getState().updateEdgeAttachment(id, attachmentId, patch),
      remove: (attachmentId) => useEditorStore.getState().removeEdgeAttachment(id, attachmentId),
      detach: (attachmentId) => useEditorStore.getState().detachEdgeAttachment(id, attachmentId),
      reorder: (attachmentId, direction) => useEditorStore.getState().reorderEdgeAttachment(id, attachmentId, direction),
      put: (room, attachmentId, patch) => updateEdgeAttachment(room, id, attachmentId, patch),
    }),
    [id],
  );
  const theme = useThemeValue();
  const diagramStyle = useDiagramStyle();

  // A primitive, not the `LaneAssignment` object — see `laneIndex`'s comment.
  // Only the edges whose own lane actually shifts re-render when a sibling
  // connector is added or removed between the same two nodes.
  const laneOffset = useEditorStore((state) => laneIndex(drawnEdges(state)).get(id)?.offset ?? 0);
  const recoveryAssociated = useUiStore((state) => state.hoveredRecoveryParentId !== null &&
    (state.hoveredRecoveryParentId === id || state.hoveredRecoveryParentId === edge?.compensationFor));
  // The shared fan-out/fan-in trunk this connector belongs to, if any. Safe to
  // subscribe to as an object: `routingPlan` is memoized on the (nodes, edges)
  // array pair, so an unchanged document hands back the very same spine and
  // zustand's default equality skips the re-render. A node move invalidates
  // the plan, but every bundled connector's geometry has genuinely changed by
  // then anyway.
  const spine = useEditorStore((state) => routingPlan(drawnNodes(state), drawnEdges(state)).spineFor(id));
  // Whether this connector may still search for a clear line: a boolean, from a plan memoized on the
  // document's arrays (`searchAllowed`).
  const searchable = useEditorStore((state) => searchAllowed(id, { nodes: drawnNodes(state), edges: drawnEdges(state) }, 'canvas'));
  // Where this connector's automatic ends sit among others on the same sides: an interned object
  // that keeps its identity while it doesn't change (`endpointPlan`).
  const spread = useEditorStore((state) => endpointPlan(drawnNodes(state), drawnEdges(state)).spreadFor(id));
  // This connector's runs moved onto their own tracks, clear of others' (`separationPlan`); interned.
  const tracks = useEditorStore((state) => separationPlan(drawnNodes(state), drawnEdges(state)).tracksFor(id));
  // The live pointer position while this edge's own endpoint is being dragged — local state, not the
  // shared store, so only this one edge re-renders per pointer-move frame. Exactly the same "stream to
  // the rendered element for smoothness, commit to the document only at the end" pattern node dragging
  // already uses (see the module doc comment above). Declared up here because the crossings below depend
  // on whether a drag is under way.
  const [dragOverride, setDragOverride] = useState<DragOverride | null>(null);
  // The bends while one is being dragged — local for the same reason as `dragOverride`.
  const [bendPreview, setBendPreview] = useState<BendPreview | null>(null);
  // Obstacle avoidance only ever looks at nodes overlapping the box between this connector's own
  // endpoints (see `obstaclesForEdge`), each as a rect that keeps its identity while its node is
  // untouched — so under `useShallow` a commit elsewhere on the canvas re-renders nothing here.
  // While a gesture moves nodes, a connector attached to one skips avoidance until it commits (its
  // route changes every frame anyway); every other connector keeps its detours, minus the moving
  // nodes' own stale rects. Both read `movingNodeIds` through selectors that settle to a boolean or
  // an unchanged list, so a gesture starting or ending re-renders only the connectors it touches —
  // not all of them because the set is a new object.
  const endpointMoving = useUiStore(
    (state) => edge !== undefined && (state.movingNodeIds.has(edge.source) || state.movingNodeIds.has(edge.target)),
  );
  const nearbyObstacles = useEditorStore(
    useShallow((state) =>
      endpointMoving || !edge ? NO_OBSTACLES : obstaclesForEdge(drawnNodes(state), edge.source, edge.target),
    ),
  );
  const obstacles = useUiStore(useShallow((state) => withoutNodes(nearbyObstacles, state.movingNodeIds)));
  // Where this connector crosses another, and so draws a small arc over it. Safe to subscribe to
  // as an array for the same reason `spine` is safe as an object: the plan is memoized on the
  // (nodes, edges) pair and hands back a frozen, identity-stable list — the very same empty one
  // for every connector that crosses nothing, which is most of them.
  // A connector a built-up telling has not reached is not there to step over: its arcs are left
  // out of what is drawn, never out of the plan, so no route, lane or label moves as the picture
  // fills in (`seenCrossings`, which keeps the list's identity: the plan's own, or one per step).
  const planned = useEditorStore((state) =>
    seenCrossings(crossingPlan(drawnNodes(state), drawnEdges(state)).crossingsFor(id), buildUpOf(state)),
  );
  // A gesture makes three kinds of crossing unreliable, and all three are dropped for its duration
  // rather than recomputed per frame: this connector's own endpoint moving, the crossed
  // connector's endpoint moving, and — the quiet one — this connector merely detouring around a
  // node that is moving, which reroutes it live while the plan still holds its committed route.
  // `withoutNodes` having shortened the obstacle list is exactly that third case, already measured.
  // Its own reconnect or bend drag too: the line is being reshaped every frame while the plan still holds
  // the committed one, so arcs over crossings it no longer has would hang in empty space until the drop.
  const reshaping = dragOverride !== null || bendPreview !== null;
  const routeUnsettled = endpointMoving || reshaping || obstacles.length !== nearbyObstacles.length;
  // `withoutMoving` hands back a fresh array whenever it drops *some* of the crossings — the very
  // case of a connector hopping over two others when a shape on just one of them is picked up.
  // zustand 5 re-reads a selector to check it is stable, so an unguarded fresh array is an
  // infinite render loop that takes the whole canvas down; `useShallow` compares the crossings
  // themselves (identity-stable, straight out of the frozen plan) rather than the array holding them.
  const crossings = useUiStore(
    useShallow((state) => (routeUnsettled ? NO_CROSSINGS : withoutMoving(planned, state.movingNodeIds))),
  );
  // Connectors leaving together under one label draw it once, on the run they share — see
  // `edges/labelGroups.ts`. The group is identity-stable out of a memoized plan, like `spine`.
  const labelGroup = useEditorStore((state) => labelGroupPlan(drawnNodes(state), drawnEdges(state)).groupFor(id));
  // How far this connector's reply label moves to keep clear of a neighbour's
  // (`edges/replyLabels.ts`): identity-stable out of a memoized plan, and `undefined` for most.
  const replyShift = useEditorStore((state) => replyLabelPlan(drawnNodes(state), drawnEdges(state)).shiftFor(id));
  // Where its words go when another connector runs through the place its route gave them
  // (`edges/wordsPlan.ts`): identity-stable out of a memoized plan, and `undefined` for most.
  const wordsSpot = useEditorStore((state) => wordsPlan(drawnNodes(state), drawnEdges(state)).spotFor(id));
  // A numbered step rides inside each connector's own label chip, so while a flow's steps show, a
  // group whose members carry them keeps separate labels.
  const groupStepped = useEditorStore((state) => {
    if (!labelGroup || !state.document.settings.showSequence || !state.selectedFlowId) return false;
    const flow = findFlow(state.document, state.selectedFlowId);
    return labelGroup.members.some((member) => stepIndexOf(flow, member) !== undefined);
  });
  const sharedLabel = labelGroup && !groupStepped ? labelGroup : undefined;
  // Which member draws it — a string, so only the group's own members re-render when it moves.
  const sharedLabelLeader = useEditorStore((state) =>
    sharedLabel
      ? labelLeader(sharedLabel, {
          selectedEdges: state.selection.edges,
          tierOf: state.flowPlayback.active ? (member) => explainTierForEdge(state, member) : undefined,
        })
      : null,
  );
  // The two shapes, for what decides where a line meets each: the type and kind it is drawn as, and
  // the words a glyph grows around. Set against React Flow's live positions they also say whether a
  // gesture is carrying both ends (and so this connector's bends) along. The objects the store
  // already holds, so nothing is built here, and each is a new one only when that shape was changed.
  const sourceShape = useEditorStore((state) => selectNode(state.document, edge?.source ?? ''));
  const targetShape = useEditorStore((state) => selectNode(state.document, edge?.target ?? ''));
  // Whether this connector is drawn as proposed: what the file leaves out of what exists, the
  // analyses' own rule (`store/proposed.ts`). One set for every connector, kept between updates.
  const drawnProposed = useEditorStore((state) => drawnAsProposed(state, id));
  const attachTarget = useUiStore((state) => state.attachArmedEdgeTarget === id);
  /** A dragged, unconnected shape would go into the middle of this connector on drop. Tinted like
   *  an attach target, with no landing dot: the shape lands where it is, not at the label point. */
  const spliceTarget = useUiStore((state) => state.spliceArmedEdgeTarget === id);

  const sourceNode = useInternalNode(edge?.source ?? '');
  const targetNode = useInternalNode(edge?.target ?? '');

  // Enter or Escape finishes an edit with its field still focused, and the field unmounts: focus fell
  // to <body>, where a screen reader lost its place and the next Tab skipped the canvas. It goes back
  // to the canvas, as a shape's name edit does (`DraftNodeView`), only once the field has gone:
  // focused while it is still there, its blur would commit what Escape is reverting. A blur (a click
  // or Tab elsewhere) has already put focus where it was going, and is left alone.
  const returnFocus = useRef(false);
  // Anything a diagram shows on a connector, the person looking at it can double-click and change:
  // its label, its condition, its reply. One at a time, since there is one keyboard.
  const [typing, setTyping] = useState<ConnectorWordsField | null>(null);
  const editing = typing === 'label';
  // The connector itself, while its words are being typed: at a collapsed boundary its line says more than they do.
  const ownEdge = useEditorStore((state) => (typing ? selectEdge(state.document, id) : undefined));
  const stopTyping = useCallback((byKey = false) => {
    returnFocus.current = byKey;
    setTyping(null);
  }, []);
  useLayoutEffect(() => {
    // Left or taken away, its words are in the diagram or were taken back.
    if (typing) return letGoOfWords;
    if (!returnFocus.current) return;
    returnFocus.current = false;
    returnFocusToCanvas(null);
  }, [typing]);
  const editRequested = useUiStore((state) => state.editRequestId === id);
  const compensating = Boolean(edge?.compensationFor);
  const isPortal = Boolean(edge?.portal);
  const jumpFlash = useUiStore((state) => state.jumpFlashId === id);
  const traced = useUiStore((state) => state.traceIds?.has(id) ?? false);
  // The drawn line, for `RouteMorph` below. Declared here, before this component's early returns.
  const lineRef = useRef<SVGPathElement>(null);
  // How long the draw takes is the line's own to say (`drawInMs`: one length, eased a little for a
  // very short or very long one), read once as it begins and handed to the CSS that plays it. When
  // it is over the connector is itself again, dashes, arrowhead and all, and its signal plays.
  useLayoutEffect(() => {
    if (!drawingIn) return;
    const length = typeof lineRef.current?.getTotalLength === 'function' ? lineRef.current.getTotalLength() : 0;
    const ms = motionMs(drawInMs(length));
    const wait = drawsLate ? motionMs(REVEAL_SOURCE_MS) : 0;
    groupRef.current?.style.setProperty('--dc-draw-ms', `${ms}ms`);
    groupRef.current?.style.setProperty('--dc-draw-wait', `${wait}ms`);
    const timer = window.setTimeout(() => setDrawingIn(false), wait + ms);
    return () => window.clearTimeout(timer);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- read as the draw begins; a draw under way keeps its timing.
  }, [drawingIn]);
  // Stable per plan: the plan interns nothing, but its slot objects live as long as it does, and it
  // is rebuilt only when the document's shapes or connectors change.
  const portalSlots = useEditorStore((state) => (edge?.portal ? portalPlan(drawnNodes(state), drawnEdges(state)).slotsFor(id) : undefined));
  // Just connected (or undone back, or added by someone else): drawn on once, source to target.
  // An undo or redo that changed this connector in place pulses it instead. See `useChangeFeedback.ts`.
  const arriving = useUiStore((state) => state.arrivingIds.has(id));
  const changed = useUiStore((state) => state.changedIds.has(id));

  // Tracked in JS, not left to a pure `.dc-edge:hover` CSS rule: the response label and the
  // attachment chip row both live in React Flow's `EdgeLabels` portal, a sibling overlay div
  // elsewhere in the DOM tree, not real descendants of this `<g>` — so no ancestor-based CSS
  // selector can ever reach them, the same reason
  // `.dc-edge-label`'s own `data-active`/`data-dimmed`/etc. are passed as explicit props rather than
  // relied on to cascade from a parent. This one boolean covers both the response line (a real SVG
  // child, which *could* use plain `:hover`, but sharing one mechanism avoids two divergent ones)
  // and its portaled label.
  // Which connector that is comes from `canvas/edgePick.ts`, via the store, rather than from this
  // `<g>`'s own enter/leave: a node's handle ring in front of the line, or a neighbour's overlapping
  // hit path, used to take the pointer without this connector ever hearing of it.
  const hovering = useUiStore((state) => state.hoveredEdgeId === id);
  useEffect(
    () => () => {
      // A connector deleted (or undone away) under the pointer must not come back already hovered.
      if (useUiStore.getState().hoveredEdgeId === id) useUiStore.getState().setHoveredEdge(null);
    },
    [id],
  );

  // Bend handles belong to the one connector being worked on: with a whole selection, every line
  // sprouting bars would bury the diagram under them.
  const soleSelection = useEditorStore(
    (state) => state.selection.nodes.length === 0 && state.selection.edges.length === 1 && state.selection.edges[0] === id,
  );

  // Same transient-id hook `DraftNodeView` uses for `Enter` — no ref-based
  // imperative API exists into this memoized component either.
  useEffect(() => {
    if (!editRequested) return;
    useUiStore.getState().requestEdit(null);
    // A recovery connector's chip shows its action's name, not the label this editor would rewrite;
    // double-click refuses it too, and the inspector's name field is where it is renamed.
    // A portal draws no label, so there would be no field to type in or leave.
    // oxlint-disable-next-line react/set-state-in-effect -- one-shot external command, see comment above.
    if (authoring && !compensating && !isPortal) setTyping('label');
  }, [editRequested, authoring, compensating, isPortal]);

  // Computed here, ahead of the early returns below, purely so the hooks
  // that follow (`lensPulsing`'s state/ref/effect) never run conditionally —
  // React requires the same hooks in the same order on every render, even
  // one where this edge (or a node it references) has just been deleted and
  // this component is about to render nothing. `edge` may still be
  // undefined at this point, hence the optional-chained guards throughout.
  const isActiveStep = playbackActive && tier === 'active';
  const isShownStep = playbackActive && tier === 'shown';
  const dimmed = playbackDimming && tier === 'hidden';
  // Which of a request/response connector's two lines the active step's pulse animates — see
  // `FlowPlaybackState.phase`. Irrelevant, and always `'request'`, for a plain edge (no
  // `hasResponse`) or one not the active step, so existing single-line playback is entirely
  // unchanged.
  const pulseTarget: 'request' | 'response' =
    isActiveStep && edge?.hasResponse && responsePhase ? 'response' : 'request';
  // An asynchronous interaction's signal is a short packet let go of, a synchronous one a longer
  // stroke that reads as a call being made — the same distinction the dashed line already draws.
  const asyncSignal = Boolean(edge?.async) || edge?.kind === 'event' || edge?.kind === 'async';

  // Merely *selecting* a flow (not presenting it) is a gentler lens: every
  // member reads equally lit, there is no step progression — see
  // `lensEdgeTier`'s own comment for why this is a distinct primitive from
  // `explainEdgeTier` above, not a degenerate case of it. `lensFlow` decides
  // when the lens is on at all (not during Presentation/Focus, and not for an
  // empty flow); step badges above follow `selectedFlowId` regardless.
  const lensActive = lensFlowValue !== undefined;
  const lensTier = lensActive && edge ? lensEdgeTier(lensFlowValue, edge.id) : 'dimmed';
  const lensMember = lensActive && lensTier === 'member';
  // An outage walk dims what carries no work the way a lens dims what isn't in the flow, through the
  // same attribute, so labels, chips and open-point markers fade with their connector without a second path.
  const lensDimmed = (lensActive && lensTier === 'dimmed') || outageReading === 'none';
  // The flow's own identity colour, temporarily worn by its member
  // connectors while it's the active lens — never a permanent per-edge
  // colour, since a connector can belong to several flows. See
  // `DraftFlow.accent`.
  const lensAccent = lensMember && lensFlowValue?.accent ? accentOf(theme, lensFlowValue.accent).chip : undefined;
  // Presentation gets the same identity colour, but only on the one
  // connector actively being explained right now — not every member at
  // once, the way the selection lens above does. Presentation already layers
  // its own active/shown/hidden opacity tiers; tinting all of them with the
  // flow's colour at the same time would read as busy rather than calm.
  // With no flow accent, a connector the diagram itself coloured keeps that colour while it is the
  // one being explained — a red compensation path stays red — and only a plain one borrows the
  // selection colour to stand out.
  const presentationAccent = !isActiveStep
    ? undefined
    : playingAccent
      ? accentOf(theme, playingAccent).chip
      : edge?.accent && edge.accent !== 'neutral'
        ? accentOf(theme, edge.accent).chip
        : undefined;
  const color =
    presentationAccent ?? lensAccent ?? (edge ? resolveEdgeColor(edge, { accent: sourceAccent }, theme, diagramStyle.connector.colour) : theme.edge);

  // A brief, one-shot path pulse the moment this connector newly joins the
  // active lens (switching flows, or a flow being selected for the first
  // time) — not a loop like Presentation's `dc-flow-pulse`, and not
  // retriggered by anything else that causes a re-render.
  const [lensPulsing, setLensPulsing] = useState(false);
  // Keyed on the *lens* flow, not `selectedFlowId`: a lens appearing or switching is the moment
  // to pulse — which includes a brand-new flow gaining its first step, and excludes selecting an
  // empty one (no lens yet, nothing to announce).
  const lensFlowId = lensFlowValue?.id ?? null;
  const prevLensFlowRef = useRef(lensFlowId);
  useEffect(() => {
    // The `switched` guard, not the dependency array, is what actually
    // decides whether to pulse — so listing `lensMember` here only means the
    // effect also runs (and immediately no-ops) when it flips on its own
    // (e.g. presenting starts/stops) without the lens flow changing.
    const switched = prevLensFlowRef.current !== lensFlowId;
    prevLensFlowRef.current = lensFlowId;
    if (!switched || !lensMember) return;
    setLensPulsing(true);
    const timeout = setTimeout(() => setLensPulsing(false), 650);
    // Reset on cleanup too: a second lens switch inside the 650ms that no longer includes this
    // edge returns early above, so the timeout cancelled here would otherwise leave it pulsing.
    return () => {
      clearTimeout(timeout);
      setLensPulsing(false);
    };
  }, [lensFlowId, lensMember]);

  if (!edge || !sourceNode || !targetNode) return null;

  const sourceRect = rectOfInternal(sourceNode, sourceShape);
  const targetRect = rectOfInternal(targetNode, targetShape);
  if (!sourceRect || !targetRect) return null;

  // While an endpoint is being dragged, the path tracks the live pointer
  // position instead of the node it's still (until drop) actually attached
  // to — a degenerate zero-size rect at that point, which `anchorPoint`
  // already resolves to exactly that point regardless of side/offset. The
  // dragged end's persisted anchor is set aside too, so the route picks
  // whichever side reads best against the live point rather than fighting
  // to honour an anchor that's about to change anyway.
  const effectiveSourceRect = dragOverride?.endpoint === 'source' ? pointRect(dragOverride.point) : sourceRect;
  const effectiveTargetRect = dragOverride?.endpoint === 'target' ? pointRect(dragOverride.point) : targetRect;
  // Same rule as a moving endpoint node: a pointer-tracked end reroutes every frame, refine on drop.
  const routeObstacles = dragOverride ? NO_OBSTACLES : obstacles;
  // The bends this frame draws through: a drag's preview, else the stored ones — carried along live
  // while a gesture moves both shapes by the same amount, the way the commit will move them
  // (`moveNodes`), so a bent connector moves with its shapes instead of jumping on the drop.
  const waypoints = bendPreview
    ? bendPreview.waypoints
    : carriedWaypoints(edge.waypoints, sourceShape, targetShape, sourceNode, targetNode);
  const displayLabel = compensationDisplayLabel(edge);
  const recoveryParts = compensationLabelParts(edge);

  const routedCaptionText = routedCaption(edge, sourceCategory, targetCategory);
  const routeInputs = [
    edge,
    sourceNode,
    targetNode,
    sourceShape,
    targetShape,
    diagramStyle,
    dragOverride,
    bendPreview,
    laneOffset,
    spine,
    routeObstacles,
    searchable,
    spread,
    tracks,
    wordsSpot,
  ] as const;
  const known = LAST_ROUTES.get(id) ?? null;
  const unmoved = known !== null && known.inputs.every((input, index) => input === routeInputs[index]);
  // Every frame of a drag, resize, reconnect or bend has inputs no later frame repeats: filed in the
  // shared cache, a few long drags of a busy hub pushed out the routes of connectors still on screen,
  // and the next canvas-wide render routed them all again. Those frames are computed and dropped; the
  // settled route goes to the shared cache (`edges/edgeRoutes.ts`) once the gesture ends — where the
  // crossing plan has usually filed it already.
  const transient = routeUnsettled;
  const routeRequest: EdgeRouteInputs = {
    source: sequenceAnchorRect(sourceShape, effectiveSourceRect, dragOverride?.endpoint === 'source' ? undefined : edge.sourceAnchor),
    target: sequenceAnchorRect(targetShape, effectiveTargetRect, dragOverride?.endpoint === 'target' ? undefined : edge.targetAnchor),
    routing: edge.routing,
    // The words its chip shows — a named recovery action's name — as every other reader routes them.
    label: routedLabel(edge),
    // Its caption is placed with its size in view too, as every other renderer routes it.
    ...(routedCaptionText ? { caption: routedCaptionText } : {}),
    // A dragged end's persisted anchor is set aside (see `effectiveSourceRect` above).
    sourceAnchor: dragOverride?.endpoint === 'source' ? undefined : edge.sourceAnchor,
    targetAnchor: dragOverride?.endpoint === 'target' ? undefined : edge.targetAnchor,
    hasResponse: edge.hasResponse,
    lane: laneOffset,
    // An endpoint being dragged is on its way out of this bundle — keeping it
    // on the trunk would rubber-band it back to a group it is leaving.
    spine: dragOverride ? undefined : spine,
    obstacles: routeObstacles,
    waypoints,
    // A gesture's frames are drawn the quick way; the drop checks and, if need be, searches.
    ...(transient ? { mode: 'gesture' as const } : {}),
    ...(searchable ? {} : { fallback: false }),
    // A dragged end is on its way to another shape: its planned point means nothing there.
    ...(spread ? { spread: dragOverride ? { [dragOverride.endpoint === 'source' ? 'target' : 'source']: spread[dragOverride.endpoint === 'source' ? 'target' : 'source'] } : spread } : {}),
    // Tracks were planned for the shapes at rest; a gesture's frames go without them.
    ...(tracks && !transient ? { tracks } : {}),
    // Where Tidy up moved its words along the line, if it did — as every renderer routes it.
    ...withCaptionAt(edge.captionAt),
  };
  const routes = unmoved ? known.routes : withWords(transient ? computeEdgeRoutes(routeRequest) : edgeRoutes(routeRequest), wordsSpot);
  const route = routes.request;
  // What each end meets (`nodes/contact.ts`): the strokes alone run on to touch what the shapes are
  // drawn as, and everything placed along the route below still reads the route itself. An end being
  // dragged follows the pointer, and an end on one part of a sequence is on that part's own edge.
  const metSource = unmoved || !sourceShape || dragOverride?.endpoint === 'source' || edge.sourceAnchor?.participantId ? null : drawnOf(sourceShape, sourceRect, diagramStyle);
  const metTarget = unmoved || !targetShape || dragOverride?.endpoint === 'target' || edge.targetAnchor?.participantId ? null : drawnOf(targetShape, targetRect, diagramStyle);
  const line = unmoved ? known.line : touchingLine(route, metSource, metTarget);
  const reply = unmoved ? known.reply : routes.response && touchingLine(routes.response, metTarget, metSource);
  if (!unmoved) LAST_ROUTES.set(id, { inputs: routeInputs, routes, line, reply });
  // Drawn as a portal (`edges/portal.ts`): two stubs and their words, and nothing between them. The
  // route above is still worked out in full, so its ends attach exactly where the line's would.
  const portalEnds = portalSlots && !dragOverride ? { source: slotPoint(sourceRect, portalSlots.source), target: slotPoint(targetRect, portalSlots.target) } : null;
  const portal = portalEnds
    ? portalOf(portalEnds, edge, { source: portalName(sourceShape), target: portalName(targetShape) }, {
        source: touching(portalEnds.source, sourceShape ? drawnOf(sourceShape, sourceRect, diagramStyle) : null),
        target: touching(portalEnds.target, targetShape ? drawnOf(targetShape, targetRect, diagramStyle) : null),
      })
    : null;
  // A label chip is far taller than the line's own lane nudge — extra
  // separation on top of it is what keeps parallel labels from stacking.
  const labelNudge = labelLaneOffset(route.source.side, route.target.side, laneOffset);
  const labelX = route.labelX + labelNudge.x;
  const labelY = route.labelY + labelNudge.y;
  // Everything that sits beside the label point takes the side away from the reply line, so the
  // reply's own chip has the outer side of its line to itself — see `labelChipSide`.
  // Mirrors `edges/describe.ts`.
  const responseAway = responseAwayAt(route, routes.response, laneOffset);
  const labelSide = labelChipSide(route.labelSide, responseAway);

  const hasLabel = Boolean(displayLabel);
  // In a label group, the leader draws the one label at the group's point — along its own live line
  // while a gesture reroutes it, so the label rides the line instead of waiting for the drop — and
  // every other member draws none (unless it is the one being edited).
  const drawsSharedLabel = sharedLabel !== undefined && sharedLabelLeader === id;
  const hidesOwnLabel = sharedLabel !== undefined && !drawsSharedLabel && !editing;
  const sharedAt = drawsSharedLabel || (sharedLabel !== undefined && editing)
    ? routeUnsettled || dragOverride
      ? (pointAlong(route.d, sharedLabel!.distance) ?? sharedLabel!)
      : sharedLabel!
    : null;
  const chipSide = sharedAt ? sharedLabel!.side
    : recoveryParts && (labelSide === 'top' || labelSide === 'bottom') ? 'bottom' : labelSide;
  const chipX = sharedAt ? sharedAt.x : labelX;
  const chipY = sharedAt ? sharedAt.y : labelY;
  // Fitted to the room this line leaves before a shape or the arrowhead, as the exporter does; a
  // group's shared label sits at the group's point, where this line's room means nothing.
  const labelLayout = displayLabel ? layoutEdgeLabel(displayLabel, undefined, sharedLabel ? undefined : route.labelRoom) : null;
  const recoveryLayout = recoveryParts ? layoutRecoveryLabel(recoveryParts.name, recoveryParts.operation) : null;
  const responseLayout = edge.response ? layoutEdgeResponse(edge.response) : null;
  const hasStep = showSequence && typeof stepNumber === 'number';
  // The very point the exporter puts it at — one function, so the two can't drift apart.
  const badgeAt = hasStep ? badgePoint(route, edge.routing) : null;
  // A bundle's members all share one relationship, so repeating its caption down every branch is
  // the exact "calls / calls / calls" column Smart Routing exists to remove: every member draws it
  // at the same point on the shared stem instead, where the identical copies overdraw into one
  // label. An architecturally unusual pairing keeps its own caption on its own branch — that
  // warning is about this relationship, not its siblings. Mirrors `edges/describe.ts`.
  const captionIsUnusual = relationshipStatus === 'unusual' || relationshipStatus === 'questionable';
  const captionCollapsed = saidByTrunk(route, captionIsUnusual);
  const captionAt = captionCollapsed ? route.trunkLabel! : { x: labelX, y: labelY };
  // The relationship caption, laid out as the exporter lays it out (`layoutConnectorCaption`): one
  // line fitted to its line's room, the whole caption in its tooltip.
  const caption = !hasLabel ? connectorCaptionText(edge, sourceCategory, targetCategory) : null;
  const captionText = caption?.text ?? null;
  const captionLayout = caption ? fittedConnectorCaption(caption.text, undefined, captionCollapsed ? route.trunkLabelRoom : route.labelRoom, caption.short) : null;
  // Being a numbered step must never cost a connector its words — only the step badge physically
  // landing on them may, which is a question about two points and nothing else (`badgeCrowds`).
  // The glyphs below sit at the midpoint whatever the bundle does; only the caption follows the
  // trunk, so the two are measured separately.
  const badgeOverCaption = badgeAt !== null && badgeCrowds(badgeAt, captionAt);
  const badgeOverMidpoint = badgeAt !== null && badgeCrowds(badgeAt, { x: labelX, y: labelY });
  // The step being explained is the one thing that should stand out.
  // `style` renders as an inline attribute, which always wins over an
  // external stylesheet rule — so a selected connector's stroke and width
  // must be decided here, not in CSS (only the halo in `canvas.css` — a
  // `filter`, never set inline — can safely live there). The active step
  // wears its flow's own accent when it has one (`presentationAccent`,
  // already folded into `color`); with no accent set, it falls back to the
  // plain selection colour exactly as it always has. A mark, not words:
  // `selectionMark`, which keeps its hue on a style's canvas.
  const strokeColor =
    selected || attachTarget || spliceTarget ? theme.selectionMark : isActiveStep ? (presentationAccent ?? theme.selectionMark) : color;
  // Condition and cadence share one chip, worded once for the canvas and the export (`edgeMetaText`).
  const conditionText = edgeMetaText(edge);

  // Where the caption's text sits — the box the exporter draws it in (`captionAnchor` in
  // `edges/describe.ts`), on the side away from the reply and the neighbouring lane.
  const captionBox = captionLayout && !badgeOverCaption
    ? (() => {
        const side = captionCollapsed ? (route.trunkLabelSide ?? route.labelSide) : route.labelSide;
        const at = captionAnchorRect(side, captionAt.x, captionAt.y, captionLayout, captionAwayForLane(captionCollapsed ? 0 : laneOffset, responseAway, route.captionAway));
        const left = at.align === 'start' ? at.x : at.align === 'end' ? at.x - captionLayout.width : at.x - captionLayout.width / 2;
        return { left, top: at.y, width: captionLayout.width, height: captionLayout.height };
      })()
    : null;

  // The words this connector draws at its own label point: its label chip, or its caption. Followers
  // in a label group, and captions hoisted onto a shared trunk, have none of their own there. The
  // same box `edges/describe.ts` measures for the export.
  const ownWords = ((): OccupiedRect | undefined => {
    if (hasLabel && !hidesOwnLabel && labelLayout && !sharedLabel) {
      // `.dc-edge-label`: its padding, and — for a numbered step — its badge and gap.
      const { width: w, height: h } = labelChipSize({ width: recoveryLayout?.width ?? labelLayout.width, height: recoveryLayout?.height ?? labelLayout.height }, hasStep);
      const { left, top } = labelChipRect(chipSide, chipX, chipY, w, h);
      return { left, top, width: w, height: h };
    }
    if (captionBox && !captionCollapsed) return captionBox;
    return undefined;
  })();
  // Where its words give way to the handles of the two shapes it joins (`wordsYield.ts`): a short
  // connector's caption or label fills the gap between them, across the handles that face each other.
  const captionYield = captionBox
    ? wordsYieldStyle(
        wordsYield(
          { x: captionBox.left - CAPTION_PADDING_X, y: captionBox.top - CAPTION_PADDING_Y, width: captionBox.width + CAPTION_PADDING_X * 2, height: captionBox.height + CAPTION_PADDING_Y * 2 },
          [sourceRect, targetRect],
        ),
      )
    : undefined;
  const labelYield = (() => {
    if (!hasLabel || hidesOwnLabel || editing || !labelLayout) return undefined;
    const size = labelChipSize({ width: recoveryLayout?.width ?? labelLayout.width, height: recoveryLayout?.height ?? labelLayout.height }, hasStep);
    const at = labelChipRect(chipSide, chipX, chipY, size.width, size.height);
    return wordsYieldStyle(wordsYield({ x: at.left, y: at.top, width: size.width, height: size.height }, [sourceRect, targetRect]));
  })();
  // The condition chip, stacked under the words when they already hang where it would go.
  const conditionBox = (() => {
    if (!conditionText) return undefined;
    const { width, height } = conditionChipSize(conditionText);
    const { left, top } = conditionChipRect(labelSide, labelX, labelY, width, height, ownWords);
    return { x: left, y: top, width, height };
  })();
  // Its attachment chips and open-point tab, in one row beyond its words — the export's own row
  // (`edges/connectorMarks.ts`).
  const markRow = connectorMarkRow({
    point: { x: labelX, y: labelY },
    upright: route.labelSide === 'left' || route.labelSide === 'right',
    side: labelSide,
    ...(ownWords ? { words: { x: ownWords.left, y: ownWords.top, width: ownWords.width, height: ownWords.height } } : {}),
    ...(conditionBox ? { condition: conditionBox } : {}),
    attachmentsWidth: markRowAttachmentsWidth(edge.attachments, getMeasurer()),
    openPoint: openPoints.length > 0,
    source: sourceRect,
    target: targetRect,
  });
  const openPointCenter = openPoints.length > 0 ? markRow?.openPoint ?? null : null;

  // Only the drawn stroke wobbles — every geometry value above (`route`,
  // `labelX`/`labelY`, attachment points) already reads from the unperturbed
  // route, matching `edges/describe.ts`'s dual-renderer contract. Hit-testing
  // below reads from the styled route before roughening (never `drawnPath`), so it stays
  // exactly as precise as Clean regardless of how bold Sketch's wobble gets —
  // see the hit-path/decorative-path split further down.
  const profile = diagramStyle.hand;
  const styledPath = portal ? portal.d : styledConnectorPath(line.d, edge, !transient);
  /** The ends that meet a boundary, whose dot shows under the line there (`DOT_REACH`). */
  const atBoundary =
    sourceShape && targetShape && (isFloor(sourceShape) || isFloor(targetShape)) ? { source: isFloor(sourceShape), target: isFloor(targetShape) } : null;
  // Bundle members each draw the whole shared trunk, so they must wobble it
  // identically or it frays into a rope — see `strokeSeed`.
  const seed = strokeSeed(edge.id, route.trunkLabel ? spine : undefined);
  // Crossing bridges go on *after* the wobble, never before. `roughenPath` jitters by point
  // ordinal, so inserting an arc's points first would change the wobble of everything downstream
  // of it — the whole line would visibly re-settle whenever an unrelated crossing appeared, and a
  // bundle's members would each wobble the shared trunk differently, which is exactly what
  // `strokeSeed` exists to prevent. Going on afterwards leaves the wobble byte-identical.
  // A gesture's frames each have a route no later frame repeats: wobbled, but never filed, so a long
  // drag can't push out the settled wobble of every other connector on screen.
  const keepWobble = !transient;
  // A portal's stubs are drawn as they are: two short straight lines have nothing to wobble or bridge.
  const drawnPath = portal ? portal.d : bridgePath(connectorStrokePath(styledPath, `${seed}:0`, profile, keepWobble, crossings.length > 0), crossings);
  // The step's own connector, when it cites source: where on its drawn line the mark for that
  // sits, clear of the arrowhead. Worked out for that one connector and no other.
  const cited = isActiveStep ? citedOf(edge) : null;
  const evidenceAt = cited ? pointFromEnd(drawnPath, EVIDENCE_BACK) : null;
  const secondStrokePath =
    profile.strokes === 2 && !portal
      ? bridgePath(connectorStrokePath(styledPath, `${seed}:1`, profile, keepWobble, crossings.length > 0), crossings)
      : null;
  // Sketch draws its own arrowhead inline instead of referencing the shared marker — see
  // `render/roughness/roughArrow.ts`.
  // A portal's head belongs on its stub, as the export draws it: the hand-drawn head is placed by the
  // hidden line's end, which is somewhere else.
  const usesHandDrawnArrow = edge.directed && profile.arrowStyle === 'per-edge-hand' && !portal;
  const arrowPath = usesHandDrawnArrow
    ? sketchArrowPath(
        line.target,
        endTangent(route, edge.routing, 'target'),
        arrowSeed(edge.id, route.trunkLabel ? spine : undefined),
        profile.arrowJitter,
        markerVariantForEdge(edge),
        diagramStyle.connector.head,
      )
    : null;

  // The reply half of a request/response connector — reuses `routeBetween` a second time with
  // source/target (and their anchors) swapped, so the path naturally runs target → source, and a
  // small addition to this edge's own lane slot, so it reads as a quieter sibling of the request
  // line rather than a whole new routing system. `responseRoute.target` therefore lands on the
  // *original source* node — that's what makes its `markerEnd` correctly point back at A; don't
  // "fix" the apparent reversal. See `responseLaneFor`'s own doc comment in `edges/routing.ts`.
  const responseRoute = portal ? null : routes.response;
  const responseStyledPath = responseRoute && reply ? styledConnectorPath(reply.d, edge, keepWobble) : null;
  const responseDrawnPath = responseStyledPath
    ? connectorStrokePath(responseStyledPath, `${seed}${RESPONSE_SEED_SUFFIX}`, profile, keepWobble)
    : null;
  const responseUsesHandDrawnArrow = responseRoute && edge.directed && profile.arrowStyle === 'per-edge-hand';
  const responseArrowPath = responseUsesHandDrawnArrow
    ? sketchArrowPath(
        reply!.target,
        endTangent(responseRoute, edge.routing, 'target'),
        `${edge.id}:response-head`,
        profile.arrowJitter,
        'open',
        diagramStyle.connector.head,
      )
    : null;
  // Deliberately not labelLaneOffset: its extra clearance is for real sibling edges. Stacking
  // that nudge on top of the response lane used to push the response label tens of pixels
  // further away than the line it sits against. This paired anchor is cached with the routes
  // and shared with edges/describe.ts.
  // …then moved along its run when a neighbour's reply label would be written over it.
  const responseLabel = routes.responseLabel && replyShift && !routeUnsettled
    ? { ...routes.responseLabel, x: routes.responseLabel.x + replyShift.x, y: routes.responseLabel.y + replyShift.y }
    : routes.responseLabel;
  const replyYield = responseLabel && responseLayout && typing !== 'response'
    ? wordsYieldStyle(wordsYield(replyBox(responseLabel, responseLayout), [sourceRect, targetRect]))
    : undefined;
  // Compact by default; the response's own half of a two-phase presentation pulse also counts as
  // "useful to see right now", same as hover/selection.
  const responseRevealed = selected || hovering || pulseTarget === 'response';
  // The hover emphasis itself is an editing affordance — "click to select this" — so Present, where
  // nothing is selected, keeps only the reveals above.
  const hoverShown = hovering && !selected && authoring;
  const lineWidthNow = Math.max(diagramStyle.connector.lineWidth,
    isActiveStep
      ? 2.6
      : selected || attachTarget || spliceTarget
        ? 2.4
        : lensMember || (overview && isShownStep) || hoverShown || outageReading === 'recovery'
          ? 2.0
          : diagramStyle.connector.lineWidth);
  // A proposed connector's sleeve: the hatching along its drawn path (`edges/proposed.ts`).
  const proposedSleeveWidth = !portal && drawnProposed ? proposedSleeve(lineWidthNow) : null;
  // A path held in reserve: a hairline down a pale lane (`edges/reserve.ts`). The hairline is drawn
  // at a connector's own weight whenever something has thickened the line (a selection, a step,
  // an outage walk bringing the path into use), so "in use" needs no second treatment.
  const reserve = !portal && heldInReserve(edge);
  const reserveLaneWidth = reserve && proposedSleeveWidth === null ? reserveLane(diagramStyle.connector.lineWidth) : null;
  const lineWidthDrawn = reserve && lineWidthNow <= diagramStyle.connector.lineWidth ? reserveLine(lineWidthNow) : lineWidthNow;

  return (
    <g
      ref={groupRef}
      className="dc-edge"
      data-buildup={buildUp ?? undefined}
      data-drawing={drawingIn ? 'true' : undefined}
      data-selected={selected ? 'true' : undefined}
      data-active={isActiveStep ? 'true' : undefined}
      data-shown={isShownStep ? 'true' : undefined}
      data-dimmed={dimmed ? 'true' : undefined}
      data-focus-dimmed={focusDimmed ? 'true' : undefined}
      data-flow-active={isActiveStep ? pulseTarget : undefined}
      data-attach-target={attachTarget ? 'true' : undefined}
      data-splice-target={spliceTarget ? 'true' : undefined}
      data-lens-member={lensMember ? 'true' : undefined}
      data-jump-flash={jumpFlash ? 'true' : undefined}
      data-traced={traced ? 'true' : undefined}
      data-portal={portal ? 'true' : undefined}
      data-arriving={arriving ? 'true' : undefined}
      data-changed={changed ? 'true' : undefined}
      data-lens-dimmed={lensDimmed ? 'true' : undefined}
      data-outage={outageReading ?? undefined}
      data-reserve={reserve ? 'true' : undefined}
      data-lens-pulse={lensPulsing ? 'true' : undefined}
      data-hovered={hoverShown ? 'true' : undefined}
      data-recovery-associated={recoveryAssociated ? 'true' : undefined}
    >
{/*
        Two sibling paths, same shape `BaseEdge` itself renders internally — but decoupled onto
        different `d`s. The invisible, wide interaction path always uses the styled route before roughening,
        never `drawnPath`, so this edge's click/hover/reconnect hit area stays exactly as precise
        as Clean at every preset, regardless of how far Sketch's wobble pushes the visible stroke.
        Class names match what `BaseEdge` used, so React Flow's own click dispatch (bound to the
        ancestor `.react-flow__edge`, not to either path itself) and `.react-flow__edge-interaction`'s
        cursor styling keep working unchanged.
      */}
      {/* A real stroke, fully transparent — not `stroke: none`. `pointer-events: visibleStroke` hits a
          stroke of none just the same, but Chrome culls hit-testing to the shape's bounding box, and
          without a stroke that box is the bare geometry: a straight connector's box has no height at
          all, and a bent one's stops at its outermost run, so half of the band past it was dead. */}
      <path
        className="dc-edge-hit react-flow__edge-interaction"
        d={atBoundary ? heldShort(styledPath, DOT_REACH, atBoundary) : styledPath}
        fill="none"
        stroke="#000"
        strokeOpacity={0}
        strokeWidth={12}
      />
      {/* The reply line is part of the same connector, and as clickable as the request line. */}
      {responseRoute && (
        <path
          className="dc-edge-hit react-flow__edge-interaction"
          d={atBoundary ? heldShort(responseStyledPath!, DOT_REACH, { source: atBoundary.target, target: atBoundary.source }) : responseStyledPath!}
          fill="none"
          stroke="#000"
          strokeOpacity={0}
          strokeWidth={12}
        />
      )}
      {/* Hover, not selection: a faint wash of the selection colour under the line, so "this is the
          one a click takes" reads without looking selected. Mounted only while hovered — canvas
          chrome, never exported (`edges/describe.ts` has no counterpart, deliberately). */}
      {hoverShown && (
        <path className="dc-edge-hover" d={drawnPath} fill="none" pointerEvents="none" stroke={theme.selectionMark} strokeLinecap="round" />
      )}
      <RouteMorph id={id} line={lineRef} styledPath={styledPath} still={transient || usesHandDrawnArrow || arriving || Boolean(portal) || proposedSleeveWidth !== null || reserveLaneWidth !== null} />
      {/* A proposed connector is the line as it always is, over a sleeve of hatching along the very
          path drawn: square-ended so it stops at the shapes, never dashed, and never hit, so the
          connector's own hit path above stays its whole interactive area (`edges/proposed.ts`).
          Under the line, so a selected line's glow and every line-only state stay the line's.
          Mirrors `edges/describe.ts`. */}
      {proposedSleeveWidth !== null && (
        <path
          className="dc-edge-proposed"
          d={drawnPath}
          fill="none"
          pointerEvents="none"
          stroke={hatchRef(strokeColor)}
          strokeWidth={proposedSleeveWidth}
          strokeLinecap="butt"
          strokeLinejoin="round"
        />
      )}
      {/* A path held in reserve: the lane kept open under its hairline. The sleeve's geometry without
          the hatching, never hit. Mirrors `edges/describe.ts`. */}
      {reserveLaneWidth !== null && (
        <path
          className="dc-edge-reserve"
          d={drawnPath}
          fill="none"
          pointerEvents="none"
          stroke={strokeColor}
          strokeOpacity={RESERVE_LANE_OPACITY}
          strokeWidth={reserveLaneWidth}
          strokeLinecap="butt"
          strokeLinejoin="round"
        />
      )}
      <path
        ref={lineRef}
        className="react-flow__edge-path dc-edge-line"
        d={drawnPath}
        fill="none"
        pointerEvents="none"
        markerEnd={edge.directed && !usesHandDrawnArrow ? markerRef(strokeColor, markerVariantForEdge(edge)) : undefined}
        // Where a directed line leaves its shape: the origin dot. Mirrors `edges/describe.ts`.
        markerStart={edge.directed && !usesHandDrawnArrow ? originRef(strokeColor) : undefined}
        style={{
          stroke: strokeColor,
          strokeWidth: lineWidthDrawn,
          strokeLinecap: 'round',
          strokeDasharray: dashForEdge(edge)?.join(' '),
        }}
      />
      {/* The route an outage brings into use (a fallback, a dead-letter route): light travelling
          along the very path drawn, so what now carries the work reads at a glance. Pure CSS — see
          `.dc-outage-flow` — and still under reduced motion. Chrome: never exported. */}
      {/* The connector taken down: struck through at its middle, as a shape taken down is. */}
      {outageReading === 'cut' && (
        <g className="dc-outage-cut" fill="none" pointerEvents="none">
          <path d={`M ${labelX - 15} ${labelY - 14} Q ${labelX - 1} ${labelY + 3} ${labelX + 15} ${labelY + 14}`} />
          <path d={`M ${labelX + 15} ${labelY - 14} Q ${labelX + 2} ${labelY - 2} ${labelX - 15} ${labelY + 14}`} />
        </g>
      )}
      {outageReading === 'recovery' && (
        <g className="dc-outage-flow" fill="none" pointerEvents="none">
          <path className="dc-outage-channel" d={drawnPath} />
          <path className="dc-outage-tail" d={drawnPath} />
          <path className="dc-outage-spark" d={drawnPath} />
        </g>
      )}
      {secondStrokePath && (
        <path
          className="dc-edge-retrace"
          d={secondStrokePath}
          fill="none"
          pointerEvents="none"
          style={{
            stroke: strokeColor,
            strokeWidth: 1,
            strokeLinecap: 'round',
            opacity: 0.5,
          }}
        />
      )}
      {arrowPath && (
        <path
          className="dc-edge-arrow"
          d={arrowPath}
          pointerEvents="none"
          fill={markerVariantForEdge(edge) === 'closed' ? strokeColor : 'none'}
          stroke={markerVariantForEdge(edge) === 'open' ? strokeColor : undefined}
          strokeWidth={markerVariantForEdge(edge) === 'open' ? CONNECTOR_STYLE.openArrowWidth : undefined}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {responseDrawnPath && (
        // Deliberately *not* `pointerEvents="none"`: unlike the second stroke and the arrowhead,
        // this is a real interactive affordance — hovering directly over it is how
        // `hoveringResponse`/`responseRevealed` gets set, and it has no separate wide hit path of
        // its own the way the primary line does, so roughening it doesn't widen or blur any
        // existing hitbox — its clickable area was always just this thin stroke.
        <path
          className="dc-edge-response-line"
          data-revealed={responseRevealed ? 'true' : undefined}
          d={responseDrawnPath}
          fill="none"
          markerEnd={edge.directed && !responseUsesHandDrawnArrow ? markerRef(strokeColor, 'open') : undefined}
          style={{
            stroke: strokeColor,
            strokeWidth: Math.max(1.1, diagramStyle.connector.lineWidth * 0.6),
            strokeLinecap: 'round',
            strokeDasharray: RESPONSE_DASH.join(' '),
          }}
        />
      )}
      {responseArrowPath && (
        <path
          className="dc-edge-arrow"
          d={responseArrowPath}
          pointerEvents="none"
          fill="none"
          stroke={strokeColor}
          strokeWidth={CONNECTOR_STYLE.openArrowWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={0.8}
        />
      )}
      {/* The pen that draws a new connector: one solid stroke in the line's own colour, source to
          target, that the real line (dashed or not, arrowhead and all) resolves out of as it fades.
          Mounted only while the arrival marker lasts; CSS opts in only when motion is welcome. */}
      {arriving && (
        <path
          className="dc-edge-ink"
          d={drawnPath}
          pathLength={1}
          fill="none"
          stroke={strokeColor}
          strokeWidth={diagramStyle.connector.lineWidth + 0.4}
          strokeLinecap="round"
          pointerEvents="none"
        />
      )}
      {/* One short directional cue per hover. CSS opts in only when motion is welcome; the paths
          unmount as soon as the pointer leaves, a gesture starts or presentation takes over. */}
      {hoverShown && !routeUnsettled && outageReading === null && (
        <>
          <path className="dc-edge-trace" d={drawnPath} pathLength={1} fill="none" stroke={theme.selectionMark} strokeWidth={2} pointerEvents="none" />
          {responseDrawnPath && <path className="dc-edge-trace dc-edge-trace-reply" d={responseDrawnPath} pathLength={1} fill="none" stroke={theme.selectionMark} strokeWidth={1.6} pointerEvents="none" />}
        </>
      )}

      {/* Presentation's signal (`EdgeSignal`): once per step transition, keyed on it so a repeat of
          the same connector at a later step plays again, and unmounted the moment the step moves on.
          A connector coming into a built-up picture draws itself first (below), and is then told. */}
      {isActiveStep && transitionKey !== null && !drawingIn && !heldForLanding && (
        <EdgeSignal
          key={transitionKey}
          path={pulseTarget === 'response' && responseDrawnPath ? responseDrawnPath : drawnPath}
          color={strokeColor}
          signal={signal}
          via={signalVia}
          through={signalThrough}
          wait={signalWait}
          asynchronous={asyncSignal}
        />
      )}

      {/* The step's connector cites source: said on the line, just short of where it lands
          (`EvidenceMark`). Only for the step being told, so a diagram at rest carries nothing. It
          comes in as the signal lands, so it is held with the signal while a room is landed, and
          waits its turn with it where the step's connectors go one after another. */}
      {isActiveStep && evidenceAt && cited && !drawingIn && !heldForLanding && (
        <EvidenceMark x={evidenceAt.x} y={evidenceAt.y} cited={cited} color={strokeColor} canvas={theme.canvas} wait={signalWait} />
      )}

      {/* Build-up's draw: one plain stroke along the connector's own path, source to target, once,
          while everything else of the connector waits underneath. A stroke of its own rather than
          the line's dashes animated, so a dashed connector keeps its pattern and the arrowhead
          lands when the line does. `pathLength="1"` as the signal uses it: one keyframe for a short
          bend and a long sweep. Canvas-only chrome, never exported. */}
      {drawingIn && (
        <path
          className="dc-edge-draw"
          d={drawnPath}
          pathLength={1}
          fill="none"
          pointerEvents="none"
          stroke={strokeColor}
          strokeWidth={Math.max(diagramStyle.connector.lineWidth, 2.6)}
          strokeLinecap="butt"
          aria-hidden="true"
        />
      )}

      {/* Where a dropped Note/Code will actually land: this connector's own label point, the
          same one its chip row hangs from below. Mounted only while this connector is the armed
          target of a drag, so a connector carries no extra mark the rest of the time. Drag chrome,
          like the selection ring — deliberately not mirrored into `edges/describe.ts`, because it
          must never reach an exported image. */}
      {attachTarget && (
        <circle
          className="dc-edge-landing"
          cx={labelX}
          cy={labelY}
          r={3.5}
          fill={theme.selectionMark}
          // Punched out of the line rather than drawn on top of it — the dot sits on a connector
          // already tinted with the selection colour, and without this it reads as a thickening of
          // the stroke instead of as a point on it.
          stroke={theme.canvas}
          strokeWidth={1.5}
        />
      )}

      {/* A small glyph at the path's midpoint — see the matching comment in
          `edges/describe.ts`. Only when nothing else already occupies that spot. */}
      {portal && (
        <>
          <circle className="dc-edge-portal-ring" cx={portal.out.ring.x} cy={portal.out.ring.y} r={PORTAL_RING} fill="none" stroke={strokeColor} strokeWidth={CONNECTOR_STYLE.openArrowWidth} />
          <circle className="dc-edge-portal-ring" cx={portal.into.ring.x} cy={portal.into.ring.y} r={PORTAL_RING} fill="none" stroke={strokeColor} strokeWidth={CONNECTOR_STYLE.openArrowWidth} />
        </>
      )}
      {/* Where it goes through a Boundary's edge. Mirrors `edges/describe.ts`. */}
      {!portal &&
        atBoundary &&
        entryRings(sourceShape, targetShape, route).map((ring, index) => (
          <circle key={index} className="dc-edge-entry" cx={ring.x} cy={ring.y} r={ENTRY_RADIUS} fill="none" stroke={strokeColor} strokeWidth={ENTRY_WIDTH} pointerEvents="none" />
        ))}
      {!portal && !hasLabel && !badgeOverMidpoint && edge.kind === 'event' && (
        <circle cx={labelX} cy={labelY} r={3} fill={strokeColor} />
      )}
      {!portal && !hasLabel && !badgeOverMidpoint && edge.kind === 'conditional' && (
        <polygon
          points={`${labelX},${labelY - 5} ${labelX + 5},${labelY} ${labelX},${labelY + 5} ${labelX - 5},${labelY}`}
          fill={theme.edgeLabelBg}
          stroke={strokeColor}
          strokeWidth={1.3}
        />
      )}
      {/* Async's own visual cue — two short diagonal ticks at the path's midpoint, the
          conventional "cable break" glyph, so an async call reads as one at a glance without
          resorting to a dashed *request* line (that's `edge.async`'s own, deliberately separate,
          concern — see `setEdgeKind`'s doc comment in `editorStore.ts`). Unlike the event/
          conditional glyphs above, this shows *alongside* a real label — it sits on the line
          itself, not in the label chip's own off-path spot, so the two never compete for room.
          Deliberately not rotated to match the local path tangent: the same fixed diagonal glyph
          reads fine crossing a horizontal run, but for a vertical one it would visually merge
          into the line it's meant to interrupt — see the `isVerticalConnector` branch below,
          which is the one thing that *does* differ by orientation, and only to keep the glyph
          itself looking identical either way. */}
      {!portal &&
        edge.kind === 'async' &&
        !edge.async &&
        (() => {
          // `labelSideFor` (`edges/routing.ts`) already resolved this exact question when it
          // picked the label's own side: 'left'/'right' means it read the connector as more
          // vertical than horizontal, 'top'/'bottom' the reverse — reusing it here keeps the
          // marker's orientation call and the label's own placement never able to disagree.
          const isVerticalConnector = route.labelSide === 'left' || route.labelSide === 'right';
          return (
            <g className="dc-edge-async-marker">
              {isVerticalConnector && (
                // A small masked gap so the two ticks sit *inside* a break in the line rather
                // than crossing an unbroken run — on a vertical connector the fixed-diagonal
                // glyph would otherwise read as a stray zigzag on top of the line instead of an
                // interruption of it. Filled with the theme's own canvas colour, the same
                // "erase, don't compute a real path split" trick the edge labels' own halo
                // already relies on — see `styles/canvas.css`'s `.dc-edge-label`.
                <rect x={labelX - 4} y={labelY - 8} width={8} height={16} fill={theme.canvas} />
              )}
              <g stroke={strokeColor} strokeWidth={1.6} strokeLinecap="round">
                <line x1={labelX - 5.5} y1={labelY + 5} x2={labelX - 1.5} y2={labelY - 5} />
                <line x1={labelX + 1.5} y1={labelY + 5} x2={labelX + 5.5} y2={labelY - 5} />
              </g>
            </g>
          );
        })()}
      <EdgeLabels>
        {/* `display: contents` — no box of its own, so every chip below still positions against the
            label layer. It only tells `edgePick.ts` whose chip the pointer is on. */}
        <div
          className="dc-edge-overlay"
          data-edge-overlay={edge.id}
          data-traced={traced ? 'true' : undefined}
          // Its words and chips come into a built-up picture with the line, not ahead of it.
          data-buildup={drawingIn ? 'unseen' : (buildUp ?? undefined)}
          // Not in the picture, so not in the tree: the fade that hides them takes a moment to run.
          aria-hidden={buildUp === 'unseen' ? true : undefined}
        >
          {hovering && edge.compensationFor && (
            <RecoveryHoverTooltip parentId={edge.compensationFor} x={labelX} y={labelY} side={route.labelSide} />
          )}
        {/* Where this connector starts and ends, hinted while it is hovered: the same dots selecting it
            makes draggable, smaller and hollow, and not yet anything to grab. */}
        {hoverShown && (
          <>
            <div className="dc-edge-endpoint-hint" style={{ transform: `translate(-50%, -50%) translate(${line.source.x}px, ${line.source.y}px)` }} />
            <div className="dc-edge-endpoint-hint" style={{ transform: `translate(-50%, -50%) translate(${line.target.x}px, ${line.target.y}px)` }} />
          </>
        )}
        {/*
          Draggable endpoint handles. Rendered here, in React Flow's HTML
          overlay portal — which always paints above the nodes layer — rather
          than as SVG elements alongside the path: a node's own connection
          handles keep real pointer events at every opacity (see their CSS
          comment) and physically sit at these same coordinates, so anything
          drawn in the SVG layer underneath the nodes can never win the
          pointer-down that starts a drag. Driven entirely by hand — not
          React Flow's `onReconnect`/`edgesReconnectable` — for the same
          reason: those key off React Flow's own handle-position lookup,
          which has no notion of this app's per-side offsets or custom routing.
        */}
        {selected && authoring && (
          <ConnectorOverlayPublisher
            edgeId={edge.id}
            routing={edge.routing}
            route={route}
            ends={line}
            still={!reshaping}
            anchor={ownWords ? { x: ownWords.left, y: ownWords.top, width: ownWords.width, height: ownWords.height } : { x: labelX - 4, y: labelY - 4, width: 8, height: 8 }}
            labelSide={chipSide}
            condition={conditionBox}
            marks={markRow?.box}
            reply={responseLabel && responseLayout && !portal ? replyBox(responseLabel, responseLayout) : undefined}
            bends={soleSelection && !edge.portal && !behind}
            source={sourceRect}
            target={targetRect}
            nearby={routeObstacles}
          />
        )}
        {selected && authoring && (
          <EdgeEditHandles
            edge={edge}
            route={route}
            ends={line}
            source={sourceRect}
            target={targetRect}
            waypoints={waypoints}
            soleSelection={soleSelection}
            reshaping={dragOverride !== null}
            onDrag={setDragOverride}
            onBendPreview={setBendPreview}
          />
        )}

        {/* A subtle caption of the relationship — independent of `kind`'s glyph, so a plain
            call/read/write connector reads just as clearly as an event one. Yields entirely to a
            real label the moment there is one. A request/response connector gets one too (see
            `relationshipCaptionLabel`): the two-line shape says "this is a call", not what kind.
            Drawn up here with the labels, above every line, on the same quiet canvas-toned backing:
            in the connector's own SVG it sat under any line drawn after it, struck through. */}
        {portal && (
          <>
            <PortalWords end={portal.out} jumpTo={targetRect} about={`Go to ${portalName(targetShape)}`} dimmed={dimmed} />
            <PortalWords end={portal.into} jumpTo={sourceRect} about={`Go to ${portalName(sourceShape)}`} dimmed={dimmed} />
          </>
        )}
        {/* The words a connector says for itself give way to the field that would replace them. */}
        {!portal && captionBox && captionLayout && !editing && (
          <div
            className="dc-edge-caption"
            data-unusual={captionIsUnusual ? 'true' : undefined}
            data-arriving={arriving ? 'true' : undefined}
            data-dimmed={dimmed ? 'true' : undefined}
            data-focus-dimmed={focusDimmed ? 'true' : undefined}
            data-shown={isShownStep ? 'true' : undefined}
            data-lens-dimmed={lensDimmed ? 'true' : undefined}
            data-yields={captionYield ? '' : undefined}
            title={captionLayout.truncated ? (captionText ?? undefined) : undefined}
            style={{
              transform: `translate(${captionBox.left - CAPTION_PADDING_X}px, ${captionBox.top - CAPTION_PADDING_Y}px)`,
              color: captionIsUnusual ? theme.accents.amber.text : theme.edgeText,
              font: cssFont(FONTS.connectorCaption),
              lineHeight: `${captionLayout.lineHeight}px`,
              ...captionYield,
            }}
            onDoubleClick={() => authoring && !edge.compensationFor && setTyping('label')}
          >
            {captionLayout.lines[0]?.text ?? captionText}
          </div>
        )}

        {!portal && (hasLabel || editing) && !hidesOwnLabel && (
          <div
            className="dc-edge-label"
            data-recovery-detail={recoveryLayout ? 'true' : undefined}
            data-editing={editing ? 'true' : undefined}
            // Named for `edgePick.ts`: a click on a label several connectors share steps through them.
            data-label-group={drawsSharedLabel ? sharedLabel!.members.join(' ') : undefined}
            data-arriving={arriving ? 'true' : undefined}
            data-dimmed={dimmed ? 'true' : undefined}
            data-focus-dimmed={focusDimmed ? 'true' : undefined}
            data-shown={isShownStep ? 'true' : undefined}
            data-active={isActiveStep ? 'true' : undefined}
            data-lens-dimmed={lensDimmed ? 'true' : undefined}
            data-yields={labelYield ? '' : undefined}
            style={{ transform: labelChipTransform(chipSide, chipX, chipY), ...labelYield }}
            onDoubleClick={() => authoring && !edge.compensationFor && setTyping('label')}
          >
            {hasStep && (
              <span className="dc-edge-label-step" style={{ color }}>
                {stepNumber}
              </span>
            )}
            {editing ? (
              // What was typed on the connector, not what its line at a card adds to it.
              <WordsField edge={ownEdge ?? edge} field="label" placeholder={captionText ?? undefined} done={stopTyping} />
            ) : (
              // The same lines the exporter draws (`layoutEdgeLabel`): wrapped at 220 units, two
              // lines at most, then an ellipsis — with the whole label in the tooltip.
              <span
                className="dc-edge-label-text"
                dir="auto"
                title={
                  recoveryLayout && (recoveryLayout.primary.truncated || recoveryLayout.secondary.truncated)
                    ? `${recoveryParts!.name} · ${recoveryParts!.operation}`
                    : drawsSharedLabel && authoring
                    ? `${labelLayout?.truncated ? `${displayLabel} — ` : ''}Shared by ${sharedLabel!.members.length} connectors. Click again for the next one.`
                    : labelLayout?.truncated
                      ? displayLabel
                      : undefined
                }
              >
                {recoveryLayout ? (
                  <>
                    <span className="dc-edge-label-line dc-edge-recovery-name">{recoveryLayout.primary.lines[0]?.text}</span>
                    <span className="dc-edge-label-line dc-edge-recovery-operation">{recoveryLayout.secondary.lines[0]?.text}</span>
                  </>
                ) : labelLayout?.lines.map((line, index) => (
                  <span key={index} className="dc-edge-label-line">{line.text}</span>
                ))}
              </span>
            )}
          </div>
        )}

        {/*
          A standalone badge only when there is no label to carry it. On a short
          connector the two would otherwise sit on top of each other.

          `hidesOwnLabel` is the exception: a follower in a label group draws no chip of its own
          (the group's leader draws the one label for all of them), so there is nothing to carry
          its number and without this its step is invisible on screen — while `edges/describe.ts`
          drew it anyway, which is exactly the silent drift the two-renderer split risks.
        */}
        {!portal && hasStep && (!hasLabel || hidesOwnLabel) && !editing && (
          <div
            className="dc-edge-step"
            data-active={isActiveStep ? 'true' : undefined}
            data-shown={isShownStep ? 'true' : undefined}
            data-dimmed={dimmed ? 'true' : undefined}
            data-focus-dimmed={focusDimmed ? 'true' : undefined}
            data-lens-dimmed={lensDimmed ? 'true' : undefined}
            style={{
              transform: `translate(-50%, -50%) translate(${badgeAt?.x ?? 0}px, ${badgeAt?.y ?? 0}px)`,
              borderColor: color,
              color,
            }}
          >
            {stepNumber}
          </div>
        )}

        {!portal && conditionText && (
          <div
            className="dc-edge-meta"
            data-dimmed={dimmed ? 'true' : undefined}
            data-focus-dimmed={focusDimmed ? 'true' : undefined}
            data-shown={isShownStep ? 'true' : undefined}
            data-active={isActiveStep ? 'true' : undefined}
            data-lens-dimmed={lensDimmed ? 'true' : undefined}
            style={{
              transform: conditionTransform(labelSide, labelX, conditionBox?.y ?? labelY + 16),
            }}
          >
            <span
              className="dc-edge-condition"
              data-editing={typing === 'condition' ? 'true' : undefined}
              style={{ color }}
              title={authoring && typing !== 'condition' ? 'Double-click to edit' : undefined}
              onDoubleClick={() => authoring && edge.condition && setTyping('condition')}
            >
              {typing === 'condition' ? <WordsField edge={edge} field="condition" done={stopTyping} /> : conditionText}
            </span>
          </div>
        )}

        {/* The reply's own path and local direction anchor its label, paired with the request
            via responseLabelAnchor. Retained text stays hidden while the reply is off. */}
        {!portal && responseLabel && (edge.response || typing === 'response') && (
          <div
            className="dc-edge-response-label"
            data-editing={typing === 'response' ? 'true' : undefined}
            data-revealed={responseRevealed ? 'true' : undefined}
            data-dimmed={dimmed ? 'true' : undefined}
            data-focus-dimmed={focusDimmed ? 'true' : undefined}
            data-shown={isShownStep ? 'true' : undefined}
            data-active={isActiveStep ? 'true' : undefined}
            data-lens-dimmed={lensDimmed ? 'true' : undefined}
            data-yields={replyYield ? '' : undefined}
            style={{ transform: labelChipTransform(responseLabel.side, responseLabel.x, responseLabel.y), ...replyYield }}
            onDoubleClick={() => authoring && setTyping('response')}
          >
            {typing === 'response' ? (
              <WordsField edge={edge} field="response" done={stopTyping} />
            ) : (
              <span className="dc-edge-label-line" title={responseLayout?.truncated ? edge.response : undefined}>
                {responseLayout?.lines[0]?.text}
              </span>
            )}
          </div>
        )}

        {/* Mounted only when there is something to reveal — no cost, no listeners, when an
            edge has no attachment. Stays mounted in presentation mode (click-to-reveal still
            works there); only pinning and editing are kept to authoring (`useAuthoring`), below:
            not in a presentation, and not in the viewer either. */}
        {!portal && edge.attachments?.length && markRow?.attachments ? (
          <AttachmentChipRow
            hostKind="edge"
            hostId={edge.id}
            attachments={edge.attachments}
            cardSide={markRow?.below ? 'below' : 'above'}
            editable={authoring}
            actions={attachmentActions}
            dimmed={lensDimmed}
            explainTier={playbackActive ? tier : undefined}
            revealed={selected || hovering}
            anchor={markRow.attachments}
            style={{ position: 'absolute', transform: attachmentRowTransform(markRow.attachments.anchor, markRow.attachments.anchorX, markRow.attachments.box.y) }}
          />
        ) : null}

        {!portal && openPointCenter && (
          <OpenPointMarker
            targetKind="edge"
            targetId={edge.id}
            points={openPoints}
            variant="edge"
            tabbable={Boolean(selected) || mode === 'present'}
            dimmed={dimmed}
            focusDimmed={focusDimmed}
            lensDimmed={lensDimmed}
            explainTier={playbackActive ? tier : undefined}
            x={openPointCenter.x}
            y={openPointCenter.y}
          />
        )}
        </div>
      </EdgeLabels>
    </g>
  );
});

/** What can be typed on a connector where it stands. */
type ConnectorWordsField = 'label' | 'condition' | 'response';

const WORDS_FIELDS: Record<ConnectorWordsField, { name: string; className: string; keep: (id: string, words: string) => void }> = {
  label: { name: 'Connector label', className: 'dc-edge-label-input', keep: (id, words) => useEditorStore.getState().updateEdgeLabel(id, words) },
  condition: { name: 'Condition', className: 'dc-edge-condition-input', keep: (id, words) => useEditorStore.getState().setEdgeCondition(id, words) },
  response: { name: 'Reply', className: 'dc-edge-label-input', keep: (id, words) => useEditorStore.getState().setEdgeResponse(id, words) },
};

/** The field a connector's words are changed in. Enter or leaving it keeps them, Escape puts back what
 *  was there; a copy saved while they are typed has them too (`holdWords`). */
function WordsField({ edge, field, placeholder, done }: { edge: DraftEdge; field: ConnectorWordsField; placeholder?: string; done: (byKey?: boolean) => void }) {
  const { name, className, keep } = WORDS_FIELDS[field];
  return (
    <input
      autoFocus
      aria-label={name}
      className={className}
      defaultValue={edge[field] ?? ''}
      placeholder={placeholder}
      // Held to what a load keeps, as it's typed, rather than cut off after the fact.
      maxLength={TEXT_FIELD_LIMITS[field]}
      dir="auto"
      spellCheck={false}
      onInput={(event) => {
        const words = event.currentTarget.value.trim() || undefined;
        holdWords((room) => updateEdge(room, edge.id, { [field]: words }), useEditorStore.getState());
      }}
      onBlur={(event) => {
        keep(edge.id, event.currentTarget.value.trim());
        done();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (isImeKeyEvent(event)) return;
        if (event.key === 'Enter') {
          keep(edge.id, event.currentTarget.value.trim());
          done(true);
        }
        if (event.key === 'Escape') done(true);
      }}
    />
  );
}

type BoxLike = { x: number; y: number; width: number; height: number };

/** The reply's words as drawn — the box `edges/describe.ts` measures for the export. */
function replyBox(at: { x: number; y: number; side: Side }, layout: { width: number; height: number }): BoxLike {
  const width = layout.width + LABEL_PADDING_X * 2;
  const height = layout.height + LABEL_PADDING_Y * 2;
  const { left, top } = labelChipRect(at.side, at.x, at.y, width, height);
  return { x: left, y: top, width, height };
}
const boxKey = (box: BoxLike | undefined) => (box ? `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)},${Math.round(box.height)}` : '');

/**
 * Hands the selected connector's geometry, as this view just drew it, to the canvas editor that has
 * to keep clear of it (`connectorOverlay.ts`). Mounted only for a selected connector, so no other
 * connector pays for it; it publishes once per real change — never mid-drag, when the drawn line is a
 * preview and the drag itself says where the pointer is — and forgets on unmount, which covers a
 * deselect, a delete, an undo, a remote change and leaving the room alike.
 */
function ConnectorOverlayPublisher({
  edgeId,
  routing,
  route,
  ends,
  still,
  anchor,
  labelSide,
  condition,
  marks,
  reply,
  bends,
  source,
  target,
  nearby,
}: {
  edgeId: string;
  routing: EdgeRouting;
  route: RoutedEdge;
  /** Where the line is drawn to, which the editor must not cover: on the drawings, not their sides. */
  ends: Pick<TouchingLine, 'source' | 'target'>;
  still: boolean;
  anchor: BoxLike;
  labelSide: LabelSide;
  condition: BoxLike | undefined;
  marks: BoxLike | undefined;
  reply: BoxLike | undefined;
  bends: boolean;
  source: BoxLike;
  target: BoxLike;
  nearby: readonly BoxLike[];
}) {
  const { optionsStore } = useReactFlowStoreApi();
  const store = connectorOverlayOf(optionsStore);
  const document = useEditorStore(drawnDocument);
  // Every render of the selected connector offers its geometry; the store keeps it only when
  // something it says changed (`key`), so an unchanged connector re-places nothing.
  useLayoutEffect(() => {
    if (!still) return;
    const stepped = routing !== 'straight' && routing !== 'bezier';
    store.publish({
      key: [route.d, ends.source.x, ends.source.y, ends.target.x, ends.target.y, labelSide, bends ? 1 : 0, route.status ?? '', boxKey(anchor), boxKey(condition), boxKey(marks), boxKey(reply), boxKey(source), boxKey(target), nearby.length].join('|'),
      edgeId,
      doc: document,
      routing,
      source: ends.source,
      target: ends.target,
      polyline: route.points ?? (stepped ? stepPolyline(route.d) : [route.source, route.target]),
      d: route.d,
      anchor,
      labelSide,
      chips: [condition, marks, reply].filter((box): box is BoxLike => box !== undefined),
      bends,
      ends: [source, target],
      nearby: nearby.slice(0, 24),
      ...(route.status ? { status: route.status } : {}),
    });
  });
  useEffect(() => () => store.clear(edgeId), [store, edgeId]);
  return null;
}

/**
 * A selected connector's handles: one at each end, to re-point it, and — beside them, for the same
 * pointer-priority reason — the bend handles. Hidden while an end is being re-pointed: the line the
 * bend handles sit on is then a preview.
 *
 * A component of its own for the one thing they need beyond the connector: whether this copy can be
 * edited at all. A shared or view-only one cannot (the store refuses the write, and the drag only
 * snapped back), and nothing is being traced. One boolean selector, mounted only for the connector
 * that is selected — never another subscription on every connector in the diagram.
 */
function EdgeEditHandles({
  edge,
  route,
  ends,
  source,
  target,
  waypoints,
  soleSelection,
  reshaping,
  onDrag,
  onBendPreview,
}: {
  edge: DraftEdge;
  route: RoutedEdge;
  /** Where the line is drawn to at each shape: on the drawing, a little past the route's own ends. */
  ends: Pick<TouchingLine, 'source' | 'target'>;
  /** The shapes it joins, for how far each end is from the next dot of its side. */
  source: Rect;
  target: Rect;
  waypoints: DraftPoint[] | undefined;
  soleSelection: boolean;
  reshaping: boolean;
  onDrag: (override: DragOverride | null) => void;
  onBendPreview: (preview: BendPreview | null) => void;
}) {
  const editable = useUiStore((state) => state.readOnly === null && state.flowTrace === null);
  if (!editable) return null;
  // At a collapsed boundary the line is not the connector's own: that end is on something inside, and the
  // bends are the open boundary's. Neither can be taken hold of until it is opened.
  const behind = behindOf(edge);
  return (
    <>
      {!behind?.source && (
        <EdgeEndpointHandle
          edgeId={edge.id}
          endpoint="source"
          x={ends.source.x}
          y={ends.source.y}
          side={ends.source.side}
          room={edge.sourceAnchor?.participantId ? undefined : roomBeside(source, ends.source)}
          pinned={edge.sourceAnchor !== undefined}
          oppositeNodeId={edge.target}
          onDrag={onDrag}
        />
      )}
      {!behind?.target && (
        <EdgeEndpointHandle
          edgeId={edge.id}
          endpoint="target"
          x={ends.target.x}
          y={ends.target.y}
          side={ends.target.side}
          room={edge.targetAnchor?.participantId ? undefined : roomBeside(target, ends.target)}
          pinned={edge.targetAnchor !== undefined}
          oppositeNodeId={edge.source}
          onDrag={onDrag}
        />
      )}
      {soleSelection && !reshaping && !edge.portal && !behind && (
        <EdgeBendHandles edgeId={edge.id} routing={edge.routing} route={route} waypoints={waypoints} onPreview={onBendPreview} />
      )}
    </>
  );
}

/**
 * One draggable connector endpoint. Grabbing it and dropping it on a node
 * (the same one, a different side, or an entirely different node) reconnects
 * that end; dropping on empty canvas is a no-op — the connection is never
 * touched until a valid drop commits it, and Escape cancels outright.
 *
 * Hit-testing mirrors `Canvas.tsx`'s `onConnectEnd`: node rectangles straight
 * from the document, topmost z first, groups excluded. Target highlighting
 * only writes to the store when the hovered node or attachment id changes, so a
 * drag does not re-render anything on every pointer-move frame.
 *
 * Exported for its gesture-lifecycle test.
 */
export function EdgeEndpointHandle({
  edgeId,
  endpoint,
  x,
  y,
  side,
  room,
  pinned,
  oppositeNodeId,
  onDrag,
}: {
  edgeId: string;
  endpoint: 'source' | 'target';
  x: number;
  y: number;
  /** The side of its shape it ends on, and how far along it the next dot is (`roomBeside`). */
  side?: Side;
  room?: number;
  /** Pinned ends show filled, automatic ones as a ring — see the pin contract in `edges/routing.ts`. */
  pinned: boolean;
  /** The other end's node — never a drop target, since `reconnectEdge` refuses a self-loop. */
  oppositeNodeId: string;
  onDrag: (override: DragOverride | null) => void;
}) {
  const { screenToFlowPosition } = useReactFlow();
  const overlay = connectorOverlayOf(useReactFlowStoreApi().optionsStore);
  // Only a selected connector mounts these handles, so this whole-array subscription is paid by
  // at most two components — never by every connector on the canvas.
  const nodes = useEditorStore(drawnNodes);
  const cancelled = useRef(false);
  const lastHover = useRef<string | null>(null);
  // A plain click always carries a pixel or two of pointer jitter between
  // down and up — without a real-movement threshold, that jitter alone was
  // enough to nudge the connector's anchor or even hop it to a neighbouring
  // node, which read as "clicking a node drags it." Nothing (the live
  // preview, target highlighting, the eventual reconnect) engages until the
  // pointer has actually moved past this distance.
  const dragStarted = useRef(false);
  const startClient = useRef<{ x: number; y: number } | null>(null);
  /** The pointer driving the drag. A second finger landing mid-drag (to pinch, say) is ignored
   *  rather than restarting the gesture from where it touched. */
  const activePointer = useRef<number | null>(null);

  // A shape under the pointer wins; with none, the innermost boundary around it takes the end — a
  // connector can be drawn to a boundary, and re-pointing one there used to snap back silently. What is
  // under the pointer and is the other end is no place for this one, and nothing behind it was meant.
  const findDropNode = useCallback(
    (point: { x: number; y: number }) => {
      const under = shapeAt(nodes, point) ?? boundaryAt(nodes, point);
      return under?.id === oppositeNodeId ? undefined : under;
    },
    [nodes, oppositeNodeId],
  );

  /** Where on a sequence's lifelines an end that is on one goes: along its own, or onto another. It
   *  used to leave the lifeline for the diagram's edge, however short the slide. */
  const lifelineFor = useCallback(
    (node: DraftNode, point: { x: number; y: number }) => {
      const edge = useEditorStore.getState().document.edges.find((item) => item.id === edgeId);
      const held = endpoint === 'source' ? edge?.sourceAnchor : edge?.targetAnchor;
      if (!held?.participantId || node.type !== 'sequence') return undefined;
      const layout = sequenceLayoutFor(node, sizingContext());
      const local = { x: point.x - node.x, y: point.y - node.y };
      const column = participantAt(layout, local) ?? columnNear(layout, local.x);
      if (!column) return undefined;
      const other = nodes.find((item) => item.id === oppositeNodeId);
      const rightward = !other || other.x + other.width / 2 >= node.x + column.x;
      return { side: rightward ? ('right' as const) : ('left' as const), offset: offsetOnLifeline(column, local.y), participantId: column.id };
    },
    [edgeId, endpoint, nodes, oppositeNodeId],
  );

  const onKeyDownRef = useRef<(event: KeyboardEvent) => void>(undefined);

  const endDrag = useCallback(() => {
    if (onKeyDownRef.current) window.removeEventListener('keydown', onKeyDownRef.current);
    // Only what this handle took. These fields are shared with every other gesture, and this runs
    // on unmount too (below): a selected connector's handles unmount the moment a shape drag starts
    // and selects the shape instead, and clearing `interactionActive` there switched the keyboard's
    // mid-gesture guard off for the rest of that drag, so Delete could remove the shape being dragged.
    if (dragStarted.current) {
      useUiStore.getState().setReconnectHoverTarget(null);
      useUiStore.getState().setSequenceLinkTarget(null);
      useUiStore.getState().setReconnectDragActive(false);
      useUiStore.getState().setInteractionActive(false);
    }
    lastHover.current = null;
    dragStarted.current = false;
    startClient.current = null;
    activePointer.current = null;
    overlay.endGesture(edgeId);
    onDrag(null);
  }, [onDrag, overlay, edgeId]);

  // `endDrag` already runs on a normal pointer-up/Escape, but if the component unmounts mid-drag
  // — this edge is deleted while its endpoint is being dragged, or `mode` flips to `'present'`
  // (which un-renders this handle entirely) — that path never runs. Without also resetting the
  // shared `uiStore` fields here, `interactionActive` is left stuck `true`, which silently
  // freezes every open popover's placement and suppresses continuation offers until an unrelated
  // gesture happens to flip it back off. `endDrag` gives back only what this handle's own drag took,
  // so calling it on every unmount is safe: with no drag under way it touches nothing shared.
  const endDragRef = useRef(endDrag);
  useEffect(() => {
    endDragRef.current = endDrag;
  }, [endDrag]);
  useEffect(() => {
    return () => {
      if (onKeyDownRef.current) window.removeEventListener('keydown', onKeyDownRef.current);
      endDragRef.current();
    };
  }, []);

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.stopPropagation();
      // Only the primary button repoints — a right-click here is a context-menu gesture, not a drag.
      if (event.button !== 0 || activePointer.current !== null) return;
      activePointer.current = event.pointerId;
      cancelled.current = false;
      dragStarted.current = false;
      startClient.current = { x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
      // A second pointer landing mid-drag (multi-touch) must not orphan the first Escape listener.
      if (onKeyDownRef.current) window.removeEventListener('keydown', onKeyDownRef.current);
      onKeyDownRef.current = (keyEvent) => {
        if (keyEvent.key !== 'Escape') return;
        cancelled.current = true;
        endDrag();
      };
      window.addEventListener('keydown', onKeyDownRef.current);
    },
    [endDrag],
  );

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (cancelled.current || event.pointerId !== activePointer.current) return;
      if (!dragStarted.current) {
        const start = startClient.current;
        if (!start) return;
        const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
        if (moved < DRAG_THRESHOLD_PX) return; // Still just a click so far.
        dragStarted.current = true;
        useUiStore.getState().setInteractionActive(true);
        useUiStore.getState().setReconnectDragActive(true);
      }
      const point = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      onDrag({ endpoint, point });
      const candidate = findDropNode(point);
      const document = useEditorStore.getState().document;
      const edge = document.edges.find((item) => item.id === edgeId);
      const node = candidate && edge && !reconnectProblem(document, edge, endpoint, candidate.id) ? candidate : undefined;
      const hoverId = node?.id ?? null;
      const lifeline = node && lifelineFor(node, point);
      const handleId = node && !lifeline ? handleIdForAnchor(snappedAnchorForDrop(rectOf(node), point), node.type) ?? null : null;
      const hoverKey = hoverId ? `${hoverId}:${lifeline?.participantId ?? handleId ?? ''}` : null;
      if (hoverKey !== lastHover.current) {
        lastHover.current = hoverKey;
        useUiStore.getState().setReconnectHoverTarget(hoverId, handleId);
        useUiStore.getState().setSequenceLinkTarget(node && lifeline ? { nodeId: node.id, participantId: lifeline.participantId } : null);
      }
      // Where the drag is, for the editor beside the connector to keep out of its way.
      overlay.setGesture({ edgeId, kind: 'endpoint', endpoint, point, drop: node ? rectOf(node) : null });
    },
    [edgeId, endpoint, findDropNode, lifelineFor, onDrag, screenToFlowPosition, overlay],
  );

  const onPointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.pointerId !== activePointer.current) return;
      const wasCancelled = cancelled.current;
      const didDrag = dragStarted.current;
      // Ended before capture is released, so the `lostpointercapture` that follows finds no drag.
      endDrag();
      event.currentTarget.releasePointerCapture(event.pointerId);
      if (wasCancelled || !didDrag) return; // A plain click never reconnects anything.
      const point = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const node = findDropNode(point);
      if (!node) return; // Empty canvas: leave the connection exactly as it was.
      const lifeline = lifelineFor(node, point);
      if (lifeline) {
        useEditorStore.getState().reconnectEdge(edgeId, endpoint, node.id, lifeline.side, lifeline.offset, lifeline.participantId);
        return;
      }
      // A deliberate side drop is a pin; a body-center drop keeps smart attachment.
      // Only a point the shape has: a Junction takes the middle of the side it was dropped on.
      const dropped = snappedAnchorForDrop(rectOf(node), point);
      const anchor = dropped && anchorOnShape(node.type, dropped);
      useEditorStore.getState().reconnectEdge(edgeId, endpoint, node.id, anchor?.side, anchor?.offset);
      offerDestinations([edgeId], { x: event.clientX, y: event.clientY });
    },
    [edgeId, endDrag, endpoint, findDropNode, lifelineFor, screenToFlowPosition],
  );

  // An interrupted gesture (e.g. a touch/stylus drag cancelled by the OS) fires `pointercancel`
  // instead of `pointerup` — without a handler for it, nothing ever called `endDrag()`, leaving
  // the drag preview and `uiStore`'s reconnect flags stuck exactly as `onPointerUp` would if it
  // were simply never called. No commit here, same as an Escape cancel.
  const onPointerCancel = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.pointerId !== activePointer.current) return;
      cancelled.current = true;
      endDrag();
    },
    [endDrag],
  );

  return (
    <div
      className="dc-edge-endpoint"
      data-pinned={pinned ? 'true' : undefined}
      data-side={side}
      title={pinned ? 'Pinned here. Drag to reconnect; right-click to auto attach.' : 'Attaches automatically. Drag to reconnect.'}
      style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`, ...(room !== undefined && { '--dc-end-room': `${room}px` }) } as React.CSSProperties}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      // Capture lost some other way (the element re-rendered away from under it, a system gesture)
      // gets no pointer-up: without this the preview and reconnect flags would stay stuck.
      onLostPointerCapture={onPointerCancel}
    />
  );
}

/**
 * Stored bends, moved by however far a live gesture has carried both of the connector's shapes —
 * only when both moved by the same amount. One shape moving on its own leaves the bends where the
 * user put them, as the commit does too.
 */
function carriedWaypoints(
  waypoints: DraftPoint[] | undefined,
  committedSource: DraftNode | undefined,
  committedTarget: DraftNode | undefined,
  sourceNode: InternalNodeLike,
  targetNode: InternalNodeLike,
): DraftPoint[] | undefined {
  if (!waypoints || !committedSource || !committedTarget) return waypoints;
  const source = sourceNode.internals.positionAbsolute;
  const target = targetNode.internals.positionAbsolute;
  // Whole units, as the commit rounds them: React Flow places each dragged node at pointer minus its own
  // grab offset in flow coordinates, so two shapes moved by the same amount differ in the last bits at
  // most zooms. Compared exactly, the bends snapped back on about one frame in four of a multi-drag.
  const dx = Math.round(source.x) - committedSource.x;
  const dy = Math.round(source.y) - committedSource.y;
  if ((dx === 0 && dy === 0) || Math.round(target.x) - committedTarget.x !== dx || Math.round(target.y) - committedTarget.y !== dy) return waypoints;
  return translateWaypoints(waypoints, dx, dy);
}

type InternalNodeLike = { internals: { positionAbsolute: { x: number; y: number } } };

/** The flow being presented, if any. */
function playingFlowOf(state: EditorStore) {
  const { active, flowId, sequenceNodeId, walk } = state.flowPlayback;
  return active && flowId ? playbackFlowOf(state.document, flowId, sequenceNodeId, walk) : undefined;
}

/** This connector's Presentation tier — a string, so only connectors whose tier flips re-render.
 *  In the opening and closing overviews every member reads `shown` at once (`edgeTierInPlayback`). */
function explainTierForEdge(state: EditorStore, id: string): ExplainTier {
  const flow = playingFlowOf(state);
  return flow ? edgeTierInPlayback(flow, id, state.flowPlayback) : 'hidden';
}

/** Whether this line is in a built-up picture yet: as soon as any connector it stands for is. */
function buildUpOfLine(state: EditorStore, id: string): ReturnType<typeof edgeBuildUp> {
  const own = edgeBuildUp(state, id);
  if (own === null) return null;
  const line = drawnEdge(state, id);
  const all = line ? edgesBehind(line).map((each) => edgeBuildUp(state, each)) : [own];
  return all.includes(null) ? null : all.includes('arriving') ? 'arriving' : 'unseen';
}

/** What an outage does to this line: the worst it does to any connector the line stands for. */
function outageOfLine(state: EditorStore, id: string): ReturnType<typeof outageEdgeOf> {
  const own = outageEdgeOf(state, id);
  const line = own === null ? undefined : drawnEdge(state, id);
  if (!line || edgesBehind(line).length === 1) return own;
  const all = edgesBehind(line).map((each) => outageEdgeOf(state, each));
  return (['cut', 'failing', 'stopped', 'recovery', 'rerouted', 'flow'] as const).find((reading) => all.includes(reading)) ?? 'none';
}
