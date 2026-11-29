import { SourceEvidenceDetails } from './SourceEvidenceDetails';
import { autoSwatch } from './autoSwatch';
import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useInternalNode, useNodesStore } from '@xyflow/react';
import {
  ACCENTS,
  CONNECTOR_KINDS,
  EDGE_SEMANTICS,
  type ConnectorKind,
  type DraftEdge,
  type DraftFlow,
  type DraftNode,
  type EdgeSemantic,
  type EdgeRouting,
} from '../document/types';
import { stepIndexOf } from '../document/flow';
import { normalizeCompensationHttpLabel } from '../document/compensation';
import { LIMITS } from '../document/limits';
import {
  capabilityFor,
  categoryOf,
  defaultsToResponse,
  isSyncPairing,
  quickFixesFor,
  resolveTransparentCategory,
  type ConnectionCapability,
} from '../document/connectorSemantics';
import { relationLabel } from '../document/edgeSemantics';
import type { Rect } from '../edges/routing';
import { connectorRoutes } from '../edges/connectorRoutes';
import type { EdgeEnd } from '../document/operations';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { edgeIndex, nodeIndex } from '../store/selectors';
import { useThemeValue } from '../theme/useTheme';
import { Button } from '../ui/common/Button';
import { Icon } from '../ui/common/Icon';
import { Tooltip, TooltipGroup } from '../ui/common/Tooltip';
import {
  attachmentRowBelowsSourceOrTarget,
  clampPopoverCenterX,
  edgeLabelPoint,
  rectOfInternal,
  type ScreenRect,
} from './edgeGeometry';
import { useToolbarHeight } from './useToolbarHeight';
import { useOverlayPosition } from './useOverlayPosition';
import { usePopoverDrag } from './usePopoverDrag';
import { rightClearance } from './canvasFrame';
import { clampCenterX } from './popoverPlacement';
import { useLastPresent, usePopoverPresence } from './usePopoverPresence';
import { usePopoverKeyboard } from './usePopoverKeyboard';
import { useCanvasFocusReturn } from './canvasFocus';
import { InspectorSelect, type InspectorSelectOption } from './InspectorSelect';
import { CADENCE_PRESETS, DATA_SEMANTICS } from '../document/dataFlow';
import { isImeKeyEvent, overlayAboveCanvasIsOpen } from '../lib/isEditableTarget';
const EDGE_SEMANTIC_LABELS: Record<EdgeSemantic, string> = {
  http: 'HTTP',
  grpc: 'gRPC',
  event: 'Event',
  command: 'Command',
  query: 'Query',
  reads: 'Reads',
  writes: 'Writes',
  readsWrites: 'Reads / writes',
  publishes: 'Publishes',
  consumes: 'Consumes',
  calls: 'Calls',
  dependsOn: 'Depends on',
  uses: 'Uses',
  fansOut: 'Fans out',
  deliversTo: 'Delivers to',
  ingests: 'Ingests',
  replicates: 'Replicates',
  cdc: 'CDC',
  syncs: 'Syncs',
  deadLetters: 'Dead-letters to',
  invalidates: 'Invalidates',
  watches: 'Watches',
  searches: 'Searches',
  indexes: 'Indexes',
  routes: 'Routes',
  triggers: 'Triggers',
  implementedBy: 'Implemented by',
  implements: 'Implements',
  compensates: 'Compensates',
  transforms: 'Transforms',
  asks: 'Asks',
  delegates: 'Delegates to',
  escalates: 'Escalates to',
  notifies: 'Notifies',
};

const ROUTE_PREVIEWS: { value: EdgeRouting; label: string; path: string }[] = [
  { value: 'straight', label: 'Straight', path: 'M4 15 30 5' },
  { value: 'smoothstep', label: 'Stepped', path: 'M4 15h12V5h14' },
  { value: 'bezier', label: 'Curved', path: 'M4 15C15 15 19 5 30 5' },
];

const isStepped = (routing: EdgeRouting) => routing !== 'straight' && routing !== 'bezier';

/** A stepped line's bends are its elbows: a curve through them comes out as a wave, and a stepped
 *  line through free bends adds a jog at each. Crossing between the two starts the route afresh,
 *  in the same undo step; straight ⇄ curved keeps the bends, which mean the same to both. */
function routingPatch(edge: DraftEdge, routing: EdgeRouting): Partial<DraftEdge> {
  return edge.waypoints && isStepped(edge.routing) !== isStepped(routing) ? { routing, waypoints: undefined } : { routing };
}

const CONNECTOR_KIND_LABELS: Record<ConnectorKind, string> = {
  sync: 'Sync',
  async: 'Async',
  event: 'Event',
  callback: 'Callback',
  conditional: 'Conditional',
  retry: 'Retry',
  failure: 'Failure',
  fallback: 'Fallback',
};

/** Must match this component's own `dc-edge-inspector-*` CSS animation duration. */
const POPOVER_EXIT_MS = 120;

/**
 * Gap between the connector's own label point and the popover. Deliberately larger than
 * the attachment chip row's 12px: that row sits right at the label point because nothing else lives
 * there, but this popover's anchor point is also where the request label itself now renders
 * (tight to its line, by design) — a 12px gap put the two directly on top of each other. 28px
 * clears a typical single-line label chip's own height plus its line clearance.
 */
const POPOVER_GAP = 28;

/** The toolbar's own height (`--dc-bar-height` in `tokens.css`) plus a small margin — sitting
 *  above the connector must never mean sitting *behind* the toolbar. */
const TOOLBAR_CLEARANCE = 56;

/** The least room kept between the popover and either side edge of the visible canvas. */
const SCREEN_MARGIN = 12;

/**
 * The contextual control for a single selected connector — anchored at its
 * own label point instead of docked at the bottom of the screen (the thing
 * `Inspector.tsx`'s old `EdgeControls`/`EdgeFlowMembership` did). Mounted
 * only while exactly one edge, and no node, is selected; `Inspector` itself
 * no longer renders anything for that case, so this is the only edge UI a
 * single-connector selection shows.
 *
 * Selecting a connector shows its full contextual editor immediately — no extra "More options"
 * step. The compact header (label, flow-membership chip) sits above sections (Interaction,
 * Request/Response, Route, Style) that only include what's relevant to *this* connector's actual
 * pairing — see `ExpandedPanel`'s own comment. "+ Flow" is the one remaining, genuinely optional
 * disclosure: a small membership checklist, since listing every flow permanently would be the
 * wrong default for a document with several.
 */
export function EdgeInspectorPopover() {
  // The shell subscribes to nothing but "which single connector, if any" — the body below, with
  // its whole-document subscription, is mounted only while there's a popover to show (or fade out).
  const quietEdgeId = useUiStore((state) => state.quietEdgeId);
  const selectedEdge = useEditorStore((state) => {
    if (state.mode === 'present' || state.selection.nodes.length !== 0 || state.selection.edges.length !== 1) return null;
    // Just drawn (or selected by an undo): no panel until it is clicked — see `quietEdgeId`.
    if (state.selection.edges[0] === quietEdgeId) return null;
    return edgeIndex(state.document.edges).get(state.selection.edges[0]!) ?? null;
  });
  const measured = useNodesStore((state) =>
    selectedEdge ? state.nodeLookup.has(selectedEdge.source) && state.nodeLookup.has(selectedEdge.target) : false,
  );
  const open = selectedEdge !== null && measured;
  const { mounted, closing } = usePopoverPresence(open, POPOVER_EXIT_MS);
  // The connector it was showing, kept for the fade-out after selection has already moved on.
  const shownEdgeId = useLastPresent(open ? selectedEdge.id : null);
  if (!mounted || !shownEdgeId) return null;
  return <EdgeInspectorBody key={shownEdgeId} edgeId={shownEdgeId} closing={closing} />;
}

function EdgeInspectorBody({ edgeId, closing }: { edgeId: string; closing: boolean }) {
  const document = useEditorStore((state) => state.document);
  const interactionActive = useUiStore((state) => state.interactionActive);
  const movingNodeIds = useUiStore((state) => state.movingNodeIds);
  const theme = useThemeValue();

  const liveEdge = edgeIndex(document.edges).get(edgeId);
  const liveSource = useInternalNode(liveEdge?.source ?? '');
  const liveTarget = useInternalNode(liveEdge?.target ?? '');

  const [membershipOpen, setMembershipOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const dragControl = usePopoverDrag(panelRef, edgeId);
  usePopoverKeyboard(panelRef);
  useCanvasFocusReturn(panelRef, closing);

  // Observed rather than read per placement: a value that only changes when the toolbar wraps.
  const toolbarHeight = useToolbarHeight(true);

  // Cached so the popover keeps rendering the connector it was showing while
  // it fades out, instead of going blank the instant it's deleted.
  const shown = useLastPresent(
    liveEdge && liveSource && liveTarget ? { edge: liveEdge, source: liveSource, target: liveTarget } : null,
  );

  // Selecting a *different* connector while the membership checklist is open must close it —
  // otherwise it keeps showing the connector it was opened for. So must the popover starting to
  // close.
  const membershipOwner = closing ? null : edgeId;
  const [openMembershipOwner, setOpenMembershipOwner] = useState(membershipOwner);
  if (openMembershipOwner !== membershipOwner) {
    setOpenMembershipOwner(membershipOwner);
    setMembershipOpen(false);
  }

  // Escape closes the open membership checklist first, without touching the selection — the
  // global Escape handler still clears selection on a second press. Click-away closes it the
  // same way, but never deselects.
  useEffect(() => {
    if (!membershipOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // This listener runs in the *capture* phase (see the `addEventListener` call below) so
      // it reliably beats the app's own global Escape-deselect handler regardless of mount
      // order — but capture on `window` necessarily fires before the event ever reaches an
      // open `InspectorSelect` menu's own (bubble-phase) Escape handling, no matter which
      // mounted first. Defer to it when one is open: closing just the menu, not the whole
      // checklist, is what a single Escape press should do there.
      // `window.document`, not the bare global: this component's own top-level `document` is
      // the store's `DraftDocument`, shadowing it.
      if (window.document.querySelector('.dc-inspector-select-menu') || overlayAboveCanvasIsOpen()) return;
      event.stopPropagation();
      setMembershipOpen(false);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) setMembershipOpen(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    const id = window.setTimeout(() => window.addEventListener('pointerdown', onPointerDown), 0);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown);
      window.clearTimeout(id);
    };
  }, [membershipOpen]);

  const displayEdge = shown?.edge;
  const displaySource = shown?.source;
  const displayTarget = shown?.target;

  const draftNodes = nodeIndex(document.nodes);
  const sourceRect =
    displayEdge && displaySource ? rectOfInternal(displaySource, draftNodes.get(displayEdge.source)) : null;
  const targetRect =
    displayEdge && displayTarget ? rectOfInternal(displayTarget, draftNodes.get(displayEdge.target)) : null;

  // Routed the same way the live edge component draws it, or the panel anchors to a point the
  // line never passes through — see `edgeLabelPoint`.
  const labelPoint =
    displayEdge && sourceRect && targetRect
      ? edgeLabelPoint(document, displayEdge, sourceRect, targetRect, { interactionActive, moving: movingNodeIds })
      : null;
  // Whether the line is drawn clear of the shapes — from the routes the canvas draws. Not asked while
  // a gesture reshapes it: those frames are never checked.
  const routeStatus = displayEdge && !interactionActive ? connectorRoutes(displayEdge, document, 'transient')?.request.status : undefined;

  const { target, placement } = useOverlayPosition<'above' | 'below'>(panelRef, 'above', (frame) => {
    if (!labelPoint || !sourceRect || !targetRect) return null;
    const { flowToScreenPosition, size } = frame;
    // Two independent reasons to prefer sitting below the connector instead of above it: the
    // node-overlap heuristic every popover/attachment row already shares (a short connector whose
    // label point sits close to its own source/target), and not enough screen room above the
    // label point before the toolbar — the expanded editor is tall enough to matter.
    const screenLabelPoint = flowToScreenPosition(labelPoint);
    // Measured, not guessed: the toolbar wraps to two rows below 720px (the later `@media (max-width: 720px)`
    // block in app.css, the one with `.dc-toolbar`'s grid areas — not the Library's), and a long diagram title can force that wrap even above
    // it — a static constant can't account for either. `TOOLBAR_CLEARANCE` stays as the fallback
    // for the (rare) frame where `.dc-toolbar` isn't in the DOM yet.
    const toolbarClearance = toolbarHeight ? toolbarHeight + 10 : TOOLBAR_CLEARANCE;
    const aboveSpace = Math.max(0, screenLabelPoint.y - POPOVER_GAP - Math.max(frame.root.top + SCREEN_MARGIN, toolbarClearance));
    const belowSpace = Math.max(0, frame.root.bottom - SCREEN_MARGIN - screenLabelPoint.y - POPOVER_GAP);
    const nearNode = attachmentRowBelowsSourceOrTarget(labelPoint.x, labelPoint.y, sourceRect, targetRect);
    const flipBelow = belowSpace >= size.height
      ? nearNode || aboveSpace < size.height
      : aboveSpace < size.height && belowSpace > aboveSpace;

    // Horizontal collision guard: `attachmentRowBelowsSourceOrTarget` above only checks a single
    // point at the label's own x, so it can't see the popover's actual *width* reaching sideways
    // into a neighbour — exactly what happens on a short connector between two nearby nodes (the
    // label point itself sits in open canvas, but the panel is several times wider than the gap).
    // Computed in screen space, since that's what both the node rects and the panel's own measured
    // size are naturally in, then mapped into the overlay the popover is positioned in.
    const toScreenRect = (rect: Rect): ScreenRect => {
      const topLeft = flowToScreenPosition({ x: rect.x, y: rect.y });
      const bottomRight = flowToScreenPosition({ x: rect.x + rect.width, y: rect.y + rect.height });
      return { left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y };
    };
    const popoverScreenTop = flipBelow ? screenLabelPoint.y + POPOVER_GAP : screenLabelPoint.y - POPOVER_GAP - size.height;
    const popoverScreenBottom = flipBelow ? screenLabelPoint.y + POPOVER_GAP + size.height : screenLabelPoint.y - POPOVER_GAP;
    const clampedScreenX = clampPopoverCenterX(
      screenLabelPoint.x,
      size.width / 2,
      POPOVER_GAP,
      popoverScreenTop,
      popoverScreenBottom,
      [toScreenRect(sourceRect), toScreenRect(targetRect)],
    );
    // …and never past the canvas's own edges: React Flow's root clips, and a docked panel or the
    // Flows panel can end the visible canvas well short of the window's right edge.
    const onCanvasX = clampCenterX(
      clampedScreenX,
      size.width / 2,
      SCREEN_MARGIN,
      rightClearance(useUiStore.getState().flowPanelOpen, SCREEN_MARGIN, frame.root.right),
    );
    const sidecarWidth = 310;
    const roomRight = frame.root.right - SCREEN_MARGIN - (onCanvasX + size.width / 2);
    const roomLeft = onCanvasX - size.width / 2 - frame.root.left - SCREEN_MARGIN;
    const sidecarGap = Math.max(10, Math.min(56, Math.max(roomRight, roomLeft) - sidecarWidth));
    const sidecarLeft = roomRight >= sidecarWidth + sidecarGap || roomRight >= roomLeft
      ? `calc(100% + ${sidecarGap}px)`
      : `calc(-${sidecarWidth + sidecarGap}px)`;
    const labelAt = frame.screenToOverlay({ x: onCanvasX, y: screenLabelPoint.y });
    return {
      placement: flipBelow ? 'below' : 'above',
      vars: {
        '--dc-edge-popover-max-height': `${Math.max(100, flipBelow ? belowSpace : aboveSpace)}px`,
        '--dc-recovery-sidecar-left': sidecarLeft,
      },
      transform: flipBelow
        ? `translate(-50%, 0) translate(${labelAt.x}px, ${labelAt.y + POPOVER_GAP}px)`
        : `translate(-50%, -100%) translate(${labelAt.x}px, ${labelAt.y - POPOVER_GAP}px)`,
    };
  }, dragControl.moved);

  if (!displayEdge || !labelPoint || !target) return null;

  const sourceDraftNode = draftNodes.get(displayEdge.source);
  const targetDraftNode = draftNodes.get(displayEdge.target);

  return createPortal(
      <div
        ref={panelRef}
        className="dc-popover dc-edge-inspector"
        role="toolbar"
        aria-label="Connector options"
        data-closing={closing ? 'true' : undefined}
        data-reshaping={interactionActive && displayEdge.compensationFor ? 'true' : undefined}
        data-placement={placement}
        data-moved={dragControl.moved ? 'true' : undefined}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <span className="dc-popover-caret" aria-hidden="true" />
        <button type="button" className="dc-popover-drag-zone" aria-label="Move connector popup" tabIndex={-1} data-pointer-only {...dragControl.handle} />
        <div className="dc-popover-inner">
          {/* Keyed on the edge id: the editor below is now always mounted (no more "⋯" to
              unmount it on collapse), so switching to a different connector must remount this
              subtree fresh — otherwise `ExpandedPanel`'s own local state (the colour palette,
              "show all behaviours") would leak from the previously-selected connector. */}
          <EdgeInspectorRow
            key={displayEdge.id}
            edge={displayEdge}
            sourceNode={sourceDraftNode}
            targetNode={targetDraftNode}
            membershipOpen={membershipOpen}
            setMembershipOpen={setMembershipOpen}
            theme={theme}
          />
          {(routeStatus === 'blocked' || routeStatus === 'budget') && <RouteBlockedNotice edge={displayEdge} status={routeStatus} />}
        </div>
      </div>,
    target,
  );
}

/**
 * Said when no clear line could be drawn: from pinned ends (which the router never moves — see the
 * pin contract in `edges/routing.ts`), between shapes with nothing clear between them, or in a
 * diagram too busy to search. Offers to let the pinned ends attach automatically.
 */
function RouteBlockedNotice({ edge, status }: { edge: DraftEdge; status: 'blocked' | 'budget' }) {
  const pinned = Boolean(edge.sourceAnchor || edge.targetAnchor);
  const text = status === 'budget'
    ? 'Too busy here to find a clear line.'
    : pinned ? 'No clear line from these pinned ends.' : 'No clear line between these shapes.';
  const autoAttach = (end: EdgeEnd) => useEditorStore.getState().autoAttachEnds([edge.id], end);
  return (
    <div className="dc-popover-row dc-edge-inspector-blocked" role="status">
      <span className="dc-edge-inspector-blocked-text">{text}</span>
      {edge.sourceAnchor && edge.targetAnchor && (
        <Button variant="quiet" onClick={() => autoAttach('both')}>Auto attach both</Button>
      )}
      {edge.sourceAnchor && <Button variant="quiet" onClick={() => autoAttach('source')}>Auto attach start</Button>}
      {edge.targetAnchor && <Button variant="quiet" onClick={() => autoAttach('target')}>Auto attach end</Button>}
    </div>
  );
}

/** Memoized: the body re-renders every frame an endpoint is dragged (it tracks the live label
 *  point), and none of these props change just because a node moved. */
const EdgeInspectorRow = memo(function EdgeInspectorRow({
  edge,
  sourceNode,
  targetNode,
  membershipOpen,
  setMembershipOpen,
  theme,
}: {
  edge: DraftEdge;
  sourceNode: DraftNode | undefined;
  targetNode: DraftNode | undefined;
  membershipOpen: boolean;
  setMembershipOpen: (open: boolean) => void;
  theme: ReturnType<typeof useThemeValue>;
}) {
  const flows = useEditorStore((state) => state.document.flows);
  const selectedFlowId = useEditorStore((state) => state.selectedFlowId);
  const memberOf = flows.filter((flow) => stepIndexOf(flow, edge.id) !== undefined);
  const [editingLabel, setEditingLabel] = useState(false);
  // Leaving the label field from the keyboard (Enter keeps what was typed, Escape takes it back)
  // lands on the chip that opened it. The field unmounting with focus in it dropped focus to <body>,
  // with the toolbar still open round it. Once the field has gone: a click or Tab away has already put
  // focus somewhere, and keeps it there.
  const captionRef = useRef<HTMLButtonElement>(null);
  const refocusCaption = useRef(false);
  useLayoutEffect(() => {
    if (editingLabel || !refocusCaption.current) return;
    refocusCaption.current = false;
    const active = window.document.activeElement;
    if (active === null || active === window.document.body) captionRef.current?.focus({ preventScroll: true });
  }, [editingLabel]);

  const relation = edge.semantic
    ? relationLabel(edge.semantic, sourceNode && categoryOf(sourceNode), targetNode && categoryOf(targetNode))
    : undefined;
  const caption = edge.label || relation || null;
  const flowChip = flowChipFor(flows, selectedFlowId, memberOf, edge.id);
  const compactFlow = memberOf.length === 0;
  const hasOperationEditor = Boolean(edge.compensationFor || (sourceNode && targetNode &&
    defaultsToResponse(categoryOf(sourceNode), categoryOf(targetNode))));
  const flowAction = (
    <Tooltip content={{ title: flowChip.label }}>
      {(tip) => (
        <button
          type="button"
          className={`dc-edge-inspector-flows${compactFlow ? ' dc-edge-inspector-flow-icon' : ''}`}
          data-empty={memberOf.length === 0 ? 'true' : undefined}
          data-flow-state={flowChip.state}
          aria-expanded={flowChip.state === 'list' ? membershipOpen : undefined}
          aria-label={compactFlow ? flowChip.label : undefined}
          {...tip}
          onClick={() => {
            const state = useEditorStore.getState();
            switch (flowChip.state) {
              case 'none':
                startFlowWithEdge(edge.id);
                return;
              case 'add':
                state.addEdgeToFlow(flowChip.flow.id, edge.id);
                return;
              default:
                setMembershipOpen(!membershipOpen);
            }
          }}
        >
          {compactFlow ? (
            <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3.5 3.5h5v5h-5zM11.5 11.5h5v5h-5zM8.5 6h3v8h-3" />
            </svg>
          ) : flowChip.label}
        </button>
      )}
    </Tooltip>
  );

  // A connector fanning *out* of a Junction is a branch — the branching structure itself already
  // communicates that ("approved"/"rejected", "yes"/"no"), so a contextual placeholder nudges
  // toward a branch label instead of the generic empty-connector copy, without requiring any
  // separate branch-type field (see `ExpandedPanel`'s own Junction handling).
  const sourceIsJunction = Boolean(sourceNode && categoryOf(sourceNode) === 'junction');
  const emptyLabelText = sourceIsJunction ? 'Add branch label…' : 'Add label…';

  return (
    <>
      {(!hasOperationEditor || memberOf.length > 0) && <div className="dc-popover-row">
        {!hasOperationEditor && (editingLabel ? (
          <input
            autoFocus
            className="dc-edge-inspector-caption-input"
            aria-label="Connector label"
            defaultValue={edge.label ?? ''}
            placeholder={relation ?? emptyLabelText}
            spellCheck={false}
            onFocus={(event) => event.currentTarget.select()}
            onBlur={(event) => {
              useEditorStore.getState().updateEdgeLabel(edge.id, event.currentTarget.value.trim());
              setEditingLabel(false);
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (isImeKeyEvent(event)) return;
              if (event.key === 'Enter') {
                // Kept from the chip focus lands on, which the same Enter would otherwise press, and
                // so open the field again.
                event.preventDefault();
                refocusCaption.current = true;
                event.currentTarget.blur();
              }
              if (event.key === 'Escape') {
                refocusCaption.current = true;
                setEditingLabel(false);
              }
            }}
          />
        ) : (
          // Directly editable — no need to open anything just to rename a connector. See
          // `ExpandedPanel`'s own "Interaction" section for the semantic *type* picker, a
          // distinct concept this chip no longer doubles as a shortcut to.
          <button
            ref={captionRef}
            type="button"
            className="dc-edge-inspector-caption"
            data-empty={caption ? undefined : 'true'}
            // The chip truncates at 180px, so the tooltip carries the whole caption.
            title={caption ? `${caption} — click to rename` : 'Rename connector'}
            onClick={() => setEditingLabel(true)}
          >
            {caption ?? emptyLabelText}
          </button>
        ))}
        {memberOf.length > 0 && flowAction}
      </div>}

      {membershipOpen && <MembershipPanel edgeId={edge.id} />}
      <ExpandedPanel edge={edge} sourceNode={sourceNode} targetNode={targetNode} theme={theme} flowAction={memberOf.length === 0 ? flowAction : null} />
    </>
  );
});

/**
 * What the connector's flow chip says and does, in order of how much the app already knows.
 * `none`: no flows exist — clicking starts one with this connector. `add`: there is an active
 * flow and this connector isn't in it — clicking appends it, one click, no picker; the active
 * flow *is* the context, so "Add to Checkout" is the honest label. Otherwise (`list`) the chip
 * names where the connector already is, with its step number, and clicking opens the checklist
 * for the less common moves: joining another flow, leaving one, starting a second.
 */
function flowChipFor(
  flows: DraftFlow[],
  selectedFlowId: string | null,
  memberOf: DraftFlow[],
  edgeId: string,
): { state: 'none'; label: string } | { state: 'add'; label: string; flow: DraftFlow } | { state: 'list'; label: string } {
  if (flows.length === 0) return { state: 'none', label: 'Add to flow' };
  const active = selectedFlowId ? flows.find((flow) => flow.id === selectedFlowId) : undefined;
  if (memberOf.length === 0) {
    return active ? { state: 'add', label: `Add to ${active.title}`, flow: active } : { state: 'list', label: 'Add to flow' };
  }
  // Lead with the active flow when the connector is in it; otherwise the first flow it's in.
  const lead = (active && memberOf.includes(active) ? active : memberOf[0])!;
  const others = memberOf.length - 1;
  return { state: 'list', label: `${lead.title} · ${stepIndexOf(lead, edgeId)}${others > 0 ? ` +${others}` : ''}` };
}

/** Starts a new flow with this connector as its first step, makes it the active flow, and hands
 *  it to the Flows panel to be named — the same create-and-name motion the panel and palette use. */
function startFlowWithEdge(edgeId: string) {
  const state = useEditorStore.getState();
  const flowId = state.createFlow();
  if (!flowId) return;
  state.addEdgeToFlow(flowId, edgeId);
  state.setSelectedFlowId(flowId);
  const ui = useUiStore.getState();
  ui.setFlowPanelOpen(true);
  ui.requestFlowRename(flowId);
}

/**
 * One checkbox per flow — checked means this connector is a step of it, and the row says which
 * step. Toggling is immediate and reversible, no separate commit step. Deliberately does not
 * expose rename or step reordering here — that is the Flows panel's job; a membership checklist
 * is not the place for it.
 */
function MembershipPanel({ edgeId }: { edgeId: string }) {
  const flows = useEditorStore((state) => state.document.flows);

  return (
    // `dc-edge-inspector-membership` (alongside the shared `dc-edge-inspector-panel` box style)
    // is a bare selector hook — `ExpandedPanel`'s own box now permanently shares the same base
    // class, so tests/tools that need *this* panel specifically need a distinguishing one.
    <div className="dc-edge-inspector-panel dc-edge-inspector-membership">
      <ul className="dc-edge-inspector-membership-list">
        {flows.map((flow) => {
          const step = flow.steps.find((s) => s.edgeId === edgeId || s.extraEdgeIds?.includes(edgeId));
          const position = stepIndexOf(flow, edgeId);
          return (
            <li key={flow.id}>
              <label className="dc-edge-inspector-membership-row">
                <input
                  type="checkbox"
                  checked={step !== undefined}
                  onChange={() => {
                    const state = useEditorStore.getState();
                    if (step) {
                      // Leaving a step it merely spotlights must not delete the step itself.
                      if (step.edgeId === edgeId) state.removeFlowStep(flow.id, step.id);
                      else state.removeFlowStepExtraEdge(flow.id, step.id, edgeId);
                    } else {
                      state.addEdgeToFlow(flow.id, edgeId);
                      // Immediate visual feedback: this flow's lens lights up right away.
                      state.setSelectedFlowId(flow.id);
                    }
                  }}
                />
                <span className="dc-edge-inspector-membership-title">{flow.title}</span>
                {position !== undefined && (
                  <span className="dc-edge-inspector-membership-step">step {position}</span>
                )}
              </label>
            </li>
          );
        })}
      </ul>
      <Button variant="quiet" onClick={() => startFlowWithEdge(edgeId)}>
        + New flow
      </Button>
    </div>
  );
}

/** A queue relationship's behaviour reads as an event carried asynchronously
 *  — spelling both out is more legible in a compact badge than the bare
 *  `ConnectorKind` label. Kept in sync with `Inspector.tsx`'s copy of the
 *  same helper — see that file's `behaviorBadgeLabel` for the original. */
function behaviorBadgeLabel(kind: ConnectorKind): string {
  return kind === 'event' ? 'Event · Async' : CONNECTOR_KIND_LABELS[kind];
}

/**
 * A small two-field editor for a "verb + subject"-shaped string (a request label like "GET
 * Customer", a response like "200 Customer") — splits purely for display/editing convenience,
 * never persisted as two values: both fields commit back to the same single string field
 * (`edge.label`/`edge.response`) the rest of the app already reads. `key`-remounted by the
 * caller whenever that string changes from elsewhere (e.g. undo/redo) since
 * these inputs are intentionally uncontrolled.
 */
function SplitTextEditor({
  value,
  onCommit,
  firstPlaceholder,
  restPlaceholder,
  ariaLabel,
  firstName,
}: {
  value: string;
  onCommit: (next: string) => void;
  firstPlaceholder: string;
  restPlaceholder: string;
  ariaLabel: string;
  /** What the first field holds, for its accessible name: "method", "status". */
  firstName: string;
}) {
  const firstRef = useRef<HTMLInputElement>(null);
  const restRef = useRef<HTMLInputElement>(null);
  const trimmed = value.trim();
  const spaceIndex = trimmed.indexOf(' ');
  const initialFirst = spaceIndex === -1 ? trimmed : trimmed.slice(0, spaceIndex);
  const initialRest = spaceIndex === -1 ? '' : trimmed.slice(spaceIndex + 1).trim();

  const commit = () => {
    const first = firstRef.current?.value.trim() ?? '';
    const rest = restRef.current?.value.trim() ?? '';
    onCommit([first, rest].filter(Boolean).join(' '));
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === 'Enter' && !isImeKeyEvent(event)) event.currentTarget.blur();
  };

  return (
    <div className="dc-inspector-split" role="group" aria-label={ariaLabel}>
      <input
        ref={firstRef}
        aria-label={`${ariaLabel} ${firstName}`}
        className="dc-inspector-control dc-inspector-split-first"
        defaultValue={initialFirst}
        placeholder={firstPlaceholder}
        spellCheck={false}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
      <input
        ref={restRef}
        aria-label={`${ariaLabel} resource`}
        className="dc-inspector-control dc-inspector-split-rest"
        defaultValue={initialRest}
        placeholder={restPlaceholder}
        spellCheck={false}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}

/** A single free-text field for a request/response value with no "verb + subject" shape to
 *  split — Generic Call's Request/Response, which (unlike HTTP) has no fixed vocabulary to
 *  decompose into two boxes. `key`-remounted by the caller on external changes, same discipline
 *  as `SplitTextEditor`'s own inputs. */
function SingleTextEditor({
  value,
  onCommit,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onCommit: (next: string) => void;
  placeholder: string;
  ariaLabel: string;
}) {
  return (
    <input
      className="dc-inspector-control"
      aria-label={ariaLabel}
      defaultValue={value}
      placeholder={placeholder}
      spellCheck={false}
      onBlur={(event) => onCommit(event.currentTarget.value.trim())}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter' && !isImeKeyEvent(event)) event.currentTarget.blur();
      }}
    />
  );
}

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

/**
 * Like `SplitTextEditor`, but the first field is a fixed-vocabulary `InspectorSelect` (HTTP
 * verbs) instead of free text — used only for a Service→Service Request in HTTP mode. Commits
 * to the same single string field `SplitTextEditor` does (`"METHOD resource"`, e.g. "GET
 * /customers"); switching protocols back to Generic Call just changes how this one string is
 * *edited*, never its shape.
 */
function HttpRequestEditor({
  value,
  onCommit,
  ariaLabel = 'Request',
  defaultMethod = 'GET',
  resourcePlaceholder = '/customers',
  unknownMethodAsResource = false,
}: {
  value: string;
  onCommit: (next: string) => void;
  ariaLabel?: string;
  defaultMethod?: string;
  resourcePlaceholder?: string;
  unknownMethodAsResource?: boolean;
}) {
  const restRef = useRef<HTMLInputElement>(null);
  const trimmed = value.trim();
  const spaceIndex = trimmed.indexOf(' ');
  const rawMethod = (spaceIndex === -1 ? trimmed : trimmed.slice(0, spaceIndex)).toUpperCase();
  const isKnownMethod = (HTTP_METHODS as readonly string[]).includes(rawMethod);
  // Older generic recovery labels are free text. When edited as HTTP, show POST as the
  // method and carry that text into the resource field instead of offering "OK" as a verb.
  const useAsResource = unknownMethodAsResource && rawMethod !== '' && !isKnownMethod;
  const initialRest = useAsResource ? (rawMethod === 'OK' ? '' : trimmed)
    : spaceIndex === -1 ? '' : trimmed.slice(spaceIndex + 1).trim();
  const method = useAsResource ? defaultMethod : rawMethod || defaultMethod;

  // A pre-existing label whose first word isn't a real HTTP verb (free text written before
  // switching into HTTP mode) stays selectable rather than silently discarded — the same
  // "never clobber an unusual existing value" principle `ServiceInteractionSection`'s own
  // Protocol/Mode selects follow.
  const methodOptions: InspectorSelectOption[] = [
    ...((HTTP_METHODS as readonly string[]).includes(method) ? [] : [{ value: method, label: method }]),
    ...HTTP_METHODS.map((m) => ({ value: m, label: m })),
  ];

  const commit = (nextMethod: string, rest: string) => onCommit([nextMethod, rest].filter(Boolean).join(' '));

  return (
    <div className="dc-inspector-split" role="group" aria-label={ariaLabel}>
      <InspectorSelect
        className="dc-inspector-select-split-first"
        value={method}
        options={methodOptions}
        ariaLabel={`${ariaLabel} method`}
        preferredDirection={unknownMethodAsResource ? 'up' : 'down'}
        onChange={(nextMethod) => commit(nextMethod, restRef.current?.value.trim() ?? initialRest)}
      />
      <input
        ref={restRef}
        aria-label={`${ariaLabel} resource`}
        className="dc-inspector-control dc-inspector-split-rest"
        defaultValue={initialRest}
        placeholder={resourcePlaceholder}
        spellCheck={false}
        onBlur={(event) => commit(method, event.currentTarget.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter' && !isImeKeyEvent(event)) event.currentTarget.blur();
        }}
      />
    </div>
  );
}

const SERVICE_PROTOCOL_OPTIONS: InspectorSelectOption[] = [
  { value: 'http', label: 'HTTP' },
  { value: 'calls', label: 'Generic Call' },
];

const SERVICE_MODE_OPTIONS: InspectorSelectOption[] = [
  { value: 'sync', label: 'Sync' },
  { value: 'async', label: 'Async' },
];

/**
 * The opinionated Service→Service editor — replaces the generic Interaction section (the full
 * `EdgeSemantic`/`ConnectorKind` vocabulary: Event, Publishes, Reads, Retry, Fallback, …) with
 * just the handful of concepts that actually apply to two services talking to each other: HTTP
 * or a Generic Call, Sync or Async. Gated by `defaultsToResponse` at the call site below — every
 * other pairing (Queue, Database, Actor, generic shapes) keeps the generic section untouched.
 *
 * Sync/Async is deliberately *not* wired through `setEdgeKind` — that action's `kind: 'async'`
 * → `edge.async: true` side effect (see its own comment in `editorStore.ts`) is exactly right
 * for the generic kind picker, where "async" and "dashed line" are meant to read as one thing,
 * but wrong here: a request line's solid/dashed styling is a Style concern, not what Sync/Async
 * means for a service call. The shared interaction-mode action is also used by the context menu
 * and palette, preserving the same stroke and response visibility rule from every entry point.
 */
function ServiceInteractionSection({ edge, relations }: { edge: DraftEdge; relations: readonly EdgeSemantic[] }) {
  const isCompensation = edge.semantic === 'compensates';
  // Generic Call ('calls') is the fallback reading for anything outside {http, calls} too —
  // including an edge that predates this editor and was left on some other `EdgeSemantic`.
  const protocol = edge.semantic === 'http' ? 'http' : 'calls';
  // A saga's compensation is the one thing two services do to each other that isn't a way of
  // calling — it's *why* the call happens — and nothing else can set it, so it's always offered
  // where the pairing allows it (`service>service`, `service>external`), not only once a starter
  // has drawn one.
  const offered: InspectorSelectOption[] = relations.includes('compensates')
    ? [...SERVICE_PROTOCOL_OPTIONS, { value: 'compensates', label: EDGE_SEMANTIC_LABELS.compensates }]
    : SERVICE_PROTOCOL_OPTIONS;
  const protocolOptions: InspectorSelectOption[] =
    edge.semantic === undefined || offered.some((option) => option.value === edge.semantic)
      ? offered
      : [...offered, { value: edge.semantic, label: EDGE_SEMANTIC_LABELS[edge.semantic] }];

  const isAsync = edge.kind === 'async';
  const modeOptions: InspectorSelectOption[] =
    edge.kind === undefined || edge.kind === 'sync' || edge.kind === 'async'
      ? SERVICE_MODE_OPTIONS
      : [...SERVICE_MODE_OPTIONS, { value: edge.kind, label: CONNECTOR_KIND_LABELS[edge.kind] }];

  const isHttp = !isCompensation && protocol === 'http';

  return (
    <>
      <section className="dc-inspector-section dc-inspector-service-top" aria-label="Interaction">
        {isCompensation && <span className="dc-inspector-section-label">Undo relationship</span>}
        <div className="dc-inspector-section-row dc-inspector-interaction-row">
          <InspectorSelect
            value={edge.semantic ?? 'calls'}
            options={protocolOptions}
            ariaLabel={isCompensation ? 'Relationship' : 'Protocol'}
            // Deliberately not `setEdgeSemantic` — that action's "fill in the blank" convenience
            // (auto-labelling an unlabelled edge with the semantic's own default text, e.g.
            // "HTTP") is right for the generic vocabulary but wrong here: Protocol and Request
            // are independent fields in this editor, and choosing a protocol must never
            // overwrite the Request text underneath it.
            onChange={(value) =>
              useEditorStore
                .getState()
                .updateEdgeById(edge.id, { semantic: value as EdgeSemantic, semanticsOrigin: 'explicit' }, 'Set relationship')
            }
          />
          {(!isCompensation || edge.hasResponse || edge.kind === 'async') && (
            <InspectorSelect
              className="dc-inspector-mode-select"
              value={edge.kind ?? 'sync'}
              options={modeOptions}
              ariaLabel="Interaction mode"
              onChange={(value) => useEditorStore.getState().setEdgeInteractionMode(edge.id, value === 'async' ? 'async' : 'sync')}
            />
          )}
        </div>
        {isCompensation && (
          <p className="dc-inspector-help">A business action that counteracts an earlier step.</p>
        )}
      </section>

      <section className="dc-inspector-section dc-inspector-request-section" aria-label={isCompensation ? 'Undo action' : 'Operation'}>
        <div className="dc-inspector-operation-row">
          <span className="dc-inspector-section-label">{isCompensation ? 'Undo action' : 'Operation'}</span>
          {isHttp ? (
            <HttpRequestEditor
              key={edge.label ?? ''}
              value={edge.label ?? ''}
              onCommit={(next) => useEditorStore.getState().updateEdgeLabel(edge.id, next)}
            />
          ) : (
            // Wrapped in the same `.dc-inspector-section-row` every other single-control row in
            // this panel uses (Response's own Generic Call field included) — `.dc-inspector-control`'s
            // `flex: 1` assumes a *row* flex context to size its width; as a bare child of this
            // section's own *column* flex container, `flex: 1` instead governs the column's main
            // (vertical) axis, collapsing the input's height down to its content minimum instead of
            // the intended 32px.
            <div className="dc-inspector-section-row">
              <SingleTextEditor
                key={edge.label ?? ''}
                value={edge.label ?? ''}
                placeholder={isCompensation ? 'Release reservation' : 'Validate customer'}
                ariaLabel={isCompensation ? 'Undo action' : 'Request'}
                onCommit={(next) => useEditorStore.getState().updateEdgeLabel(edge.id, next)}
              />
            </div>
          )}
        </div>
        {!isAsync && (!isCompensation || edge.hasResponse) && !edge.hasResponse && (
          <button
            type="button"
            className="dc-reply-add dc-inspector-add-reply-row"
            aria-label="Add reply"
            title="Add a reply line from the target back to the caller"
            onClick={() => useEditorStore.getState().setEdgeHasResponse(edge.id, true)}
          >
            + Add reply
          </button>
        )}
        {!isAsync && edge.hasResponse && (
          <div className="dc-inspector-reply-line">
            <span className="dc-inspector-reply-label">Reply</span>
            <div className="dc-inspector-section-row">
              {isHttp ? (
                <SplitTextEditor
                  key={edge.response ?? ''}
                  ariaLabel="Response"
                  firstName="status"
                  value={edge.response ?? ''}
                  firstPlaceholder="200"
                  restPlaceholder="Customers"
                  onCommit={(next) => useEditorStore.getState().setEdgeResponse(edge.id, next)}
                />
              ) : (
                <SingleTextEditor
                  key={edge.response ?? ''}
                  value={edge.response ?? ''}
                  placeholder="OK"
                  ariaLabel="Response"
                  onCommit={(next) => useEditorStore.getState().setEdgeResponse(edge.id, next)}
                />
              )}
            </div>
            <button
              type="button"
              className="dc-inspector-reply-hide"
              aria-label="Hide reply"
              title="Hide reply line"
              onClick={() => useEditorStore.getState().setEdgeHasResponse(edge.id, false)}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                <path d="M3 3l10 10M13 3 3 13" />
              </svg>
            </button>
          </div>
        )}
      </section>
    </>
  );
}

const COMPENSATION_PROTOCOL_OPTIONS: InspectorSelectOption[] = [
  { value: 'http', label: 'HTTP' },
  { value: 'calls', label: 'Call' },
  { value: 'grpc', label: 'gRPC' },
];

interface RecoveryThreadPoints {
  actionId: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
}

function RecoveryThread({ points }: { points: RecoveryThreadPoints }) {
  const left = Math.min(points.from.x, points.to.x) - 6;
  const top = Math.min(points.from.y, points.to.y) - 6;
  const width = Math.max(points.from.x, points.to.x) - left + 6;
  const height = Math.max(points.from.y, points.to.y) - top + 6;
  const fx = points.from.x - left;
  const fy = points.from.y - top;
  const tx = points.to.x - left;
  const ty = points.to.y - top;
  const dx = tx - fx;
  const dy = ty - fy;
  const mx = (fx + tx) / 2;
  // A tiny, repeatable wobble reads like a pencil thread between two pieces of UI, while
  // the smoothstep/dashed connectors behind it keep their own distinct canvas vocabulary.
  const ink = `M ${fx} ${fy} C ${fx + dx * 0.19} ${fy - 3}, ${mx - dx * 0.12} ${fy + dy * 0.12 + 5}, ${mx - dx * 0.04} ${fy + dy * 0.27} C ${mx + dx * 0.04} ${fy + dy * 0.42 - 5}, ${mx - dx * 0.05} ${fy + dy * 0.63 + 4}, ${mx + dx * 0.02} ${fy + dy * 0.75} C ${mx + dx * 0.13} ${fy + dy * 0.93 - 3}, ${tx - dx * 0.17} ${ty + 3}, ${tx} ${ty}`;
  return (
    <svg className="dc-recovery-thread" viewBox={`0 0 ${width} ${height}`} style={{ left, top, width, height }} aria-hidden="true">
      <path className="dc-recovery-thread-path" d={ink} />
      <circle className="dc-recovery-thread-end" cx={fx} cy={fy} r="2" />
      <circle className="dc-recovery-thread-end" cx={tx} cy={ty} r="2" />
    </svg>
  );
}

/** Linked recovery actions are ordinary edges underneath, but edited in the context of the
 * interaction they counteract. Nothing here guesses the business action for the user. */
function RecoverySection({
  parent,
  actions,
  nodes,
  compact = false,
  singleAction = false,
}: {
  parent: DraftEdge;
  actions: readonly DraftEdge[];
  nodes: readonly DraftNode[];
  compact?: boolean;
  singleAction?: boolean;
}) {
  const [openId, setOpenId] = useState<string | null>(singleAction ? actions[0]?.id ?? null : null);
  const threadRowRef = useRef<HTMLDivElement>(null);
  const threadCardRef = useRef<HTMLDivElement>(null);
  const [threadPoints, setThreadPoints] = useState<RecoveryThreadPoints | null>(null);
  useLayoutEffect(() => {
    const row = threadRowRef.current;
    const card = threadCardRef.current;
    const host = row?.closest<HTMLElement>('.dc-edge-inspector');
    if (!openId || !row || !card || !host) return;
    const measure = () => {
      const hostRect = host.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      const scale = host.offsetWidth ? hostRect.width / host.offsetWidth : 1;
      if (!scale) return;
      const side = cardRect.left >= rowRect.right ? 'right' : 'left';
      const from = {
        x: ((side === 'right' ? rowRect.right : rowRect.left) - hostRect.left) / scale,
        y: (rowRect.top + rowRect.height / 2 - hostRect.top) / scale,
      };
      const rowCenterY = rowRect.top + rowRect.height / 2;
      const cardAttachmentY = Math.max(cardRect.top + 20, Math.min(rowCenterY, cardRect.bottom - 20));
      const to = {
        x: ((side === 'right' ? cardRect.left : cardRect.right) - hostRect.left) / scale,
        y: (cardAttachmentY - hostRect.top) / scale,
      };
      setThreadPoints((previous) => previous && previous.actionId === openId && previous.from.x === from.x && previous.from.y === from.y && previous.to.x === to.x && previous.to.y === to.y
        ? previous : { actionId: openId, from, to });
    };
    const frame = window.requestAnimationFrame(measure);
    const resize = new ResizeObserver(measure);
    resize.observe(host);
    resize.observe(row);
    resize.observe(card);
    const movement = new MutationObserver(measure);
    movement.observe(host, { attributes: true, attributeFilter: ['style'] });
    window.addEventListener('resize', measure);
    return () => {
      window.cancelAnimationFrame(frame);
      resize.disconnect();
      movement.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [openId]);
  const recoveryRequestId = useUiStore((state) => state.recoveryRequestEdgeId);
  const recoveryRequestActionId = useUiStore((state) => state.recoveryRequestActionId);
  useEffect(() => {
    if (recoveryRequestId !== parent.id || actions.length === 0) return;
    // A canvas request opens this action after selecting its parent.
    // oxlint-disable-next-line react/set-state-in-effect
    setOpenId(actions.find((action) => action.id === recoveryRequestActionId)?.id ?? actions[0]!.id);
    useUiStore.getState().requestRecovery(null);
  }, [recoveryRequestId, recoveryRequestActionId, parent.id, actions]);
  const eligible = nodes.filter((node) => {
    const category = categoryOf(node);
    return category === 'service' || category === 'external' || actions.some((action) => action.source === node.id || action.target === node.id);
  });
  const names = new Map<string, number>();
  for (const node of eligible) names.set(node.text || node.type, (names.get(node.text || node.type) ?? 0) + 1);
  const seenNames = new Map<string, number>();
  const participants: InspectorSelectOption[] = eligible.map((node) => {
    const name = node.text || node.type;
    const ordinal = (seenNames.get(name) ?? 0) + 1;
    seenNames.set(name, ordinal);
    return { value: node.id, label: names.get(name) === 1 ? name : `${name} ${ordinal}` };
  });
  const byId = new Map(eligible.map((node) => [node.id, node]));
  const supportsCompensation = (sourceId: string, targetId: string) => {
    const source = byId.get(sourceId);
    const target = byId.get(targetId);
    return Boolean(source && target && sourceId !== targetId &&
      capabilityFor(categoryOf(source), categoryOf(target))?.relations.includes('compensates'));
  };

  const add = () => {
    const ui = useUiStore.getState();
    ui.setRecoveryConnect({ parentEdgeId: parent.id, sourceNodeId: parent.source });
    ui.setQuietEdge(parent.id);
    ui.setContinuation(null);
  };

  if (compact && actions.length === 0) {
    return <Button variant="quiet" onClick={add}>+ Add compensating action</Button>;
  }

  return (
    <section className="dc-inspector-section dc-recovery-section" data-single-action={singleAction ? 'true' : undefined} aria-label="Recovery and compensation">
      <div className="dc-recovery-section-heading">
        <span className="dc-inspector-section-label">{singleAction ? 'Compensating action' : 'Recovery'}</span>
        {!singleAction && (
          <Button variant="quiet" className="dc-recovery-add" aria-label="+ Add compensating action" onClick={add}>
            + Add
          </Button>
        )}
      </div>
      {actions.map((action, index) => {
        const open = openId === action.id;
        const protocol = action.compensationProtocol ?? (parent.semantic === 'http' ? 'http' : 'calls');
        const operation = action.label?.trim() ?? '';
        const hasOperation = Boolean(operation && !/^(?:GET|POST|PUT|PATCH|DELETE)$/i.test(operation));
        const callers = participants.filter((option) => option.value === action.source || supportsCompensation(option.value, action.target));
        const targets = participants.filter((option) => option.value === action.target || supportsCompensation(action.source, option.value));
        return (
          <div className="dc-recovery-action" data-open={open ? 'true' : undefined} key={action.id}>
            <div className="dc-recovery-action-heading" ref={open ? threadRowRef : undefined}>
              <span className="dc-recovery-action-symbol" aria-hidden="true">↶<small>{index + 1}</small></span>
              {open ? (
                <input
                  className="dc-recovery-action-name"
                  aria-label="Compensating action name"
                  key={action.compensationName ?? ''}
                  defaultValue={action.compensationName ?? ''}
                  maxLength={LIMITS.maxCompensationNameLength}
                  placeholder="Name the recovery action"
                  onBlur={(event) => useEditorStore.getState().updateEdgeById(action.id, { compensationName: event.currentTarget.value.trim() || undefined }, 'Name compensating action')}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Enter' && !isImeKeyEvent(event)) event.currentTarget.blur();
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="dc-recovery-action-title"
                  aria-expanded={false}
                  onClick={() => setOpenId(action.id)}
                >
                  <span className="dc-recovery-action-summary">
                    <span className={action.compensationName ? undefined : 'dc-recovery-action-unnamed'}>{action.compensationName || 'Name recovery action'}</span>
                    <span className="dc-recovery-action-operation">{hasOperation ? operation : 'Add an operation'}</span>
                  </span>
                </button>
              )}
              {open && (
                <button type="button" className="dc-recovery-collapse" aria-label="Collapse compensating action" title="Collapse action" onClick={() => setOpenId(null)}>
                  <span className="dc-inspector-disclosure-chevron" aria-hidden="true" />
                </button>
              )}
              {action.compensationVisible === false && (
                <button type="button" className="dc-recovery-show-arrow" onClick={() => useEditorStore.getState().setCompensationVisible(action.id, true)}>
                  Show arrow
                </button>
              )}
            </div>
            {open && (
              <div className="dc-recovery-action-fields" ref={threadCardRef}>
                <div className="dc-recovery-operation-header">
                  <span className="dc-recovery-operation-title">
                    <span className="dc-inspector-section-label">Counteraction</span>
                    {action.compensationName && <span className="dc-recovery-operation-name" title={action.compensationName}>{action.compensationName}</span>}
                  </span>
                  <div className="dc-recovery-protocols" role="group" aria-label="Compensation protocol">
                    {COMPENSATION_PROTOCOL_OPTIONS.map((option) => (
                      <button
                        type="button"
                        key={option.value}
                        className="dc-recovery-protocol-button"
                        // The three-way control has no room for "Generic Call", the name the
                        // protocol picker and the guides use for it.
                        {...(option.value === 'calls' ? { 'aria-label': 'Generic Call', title: 'Generic Call' } : {})}
                        aria-pressed={protocol === option.value}
                        onClick={() => useEditorStore.getState().updateEdgeById(action.id, {
                          compensationProtocol: option.value as DraftEdge['compensationProtocol'],
                          ...(option.value === 'http' ? { label: normalizeCompensationHttpLabel(action.label) } : {}),
                        }, 'Set compensating protocol')}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="dc-inspector-section-row dc-recovery-operation-input">
                  {protocol === 'http' ? (
                    <HttpRequestEditor
                      key={action.label ?? ''}
                      ariaLabel="Compensation operation"
                      defaultMethod="POST"
                      unknownMethodAsResource
                      resourcePlaceholder="/reservations/{id}/release"
                      value={action.label ?? ''}
                      onCommit={(next) => useEditorStore.getState().updateEdgeLabel(action.id, next)}
                    />
                  ) : (
                    <SingleTextEditor
                      key={action.label ?? ''}
                      ariaLabel="Compensation operation"
                      placeholder={protocol === 'grpc' ? 'ReleaseReservation' : 'Release reservation'}
                      value={action.label ?? ''}
                      onCommit={(next) => useEditorStore.getState().updateEdgeLabel(action.id, next)}
                    />
                  )}
                </div>
                <div className="dc-recovery-route" role="group" aria-label="Compensation route">
                  <InspectorSelect
                    value={action.source}
                    options={callers}
                    ariaLabel="Compensation caller"
                    onChange={(value) => useEditorStore.getState().setCompensationParticipants(action.id, value, action.target)}
                  />
                  <span className="dc-recovery-route-arrow" aria-hidden="true">→</span>
                  <InspectorSelect
                    value={action.target}
                    options={targets}
                    ariaLabel="Compensation target"
                    onChange={(value) => useEditorStore.getState().setCompensationParticipants(action.id, action.source, value)}
                  />
                </div>
                <div className="dc-recovery-action-footer">
                  <Button variant="quiet" className="dc-recovery-remove" onClick={() => useEditorStore.getState().removeCompensation(action.id)}>
                    Remove
                  </Button>
                </div>
              </div>
            )}
          </div>
        );
      })}
      {openId && threadPoints?.actionId === openId && <RecoveryThread points={threadPoints} />}
      {actions.length === 0 && <p className="dc-inspector-help">Counteract this step later.</p>}
    </section>
  );
}

/**
 * The "is this pairing itself unusual" nudge — see `connectorSemantics.ts`'s `RelationshipStatus`/
 * `quickFixesFor`. Renders nothing for the ordinary case (a `'valid'` pairing whose edge already
 * picked something `capability.relations` recognizes) — this is a subtle, occasional aside, not a
 * standing panel. `capability.guidance` covers "this pairing itself is unusual" (e.g. Queue →
 * Topic, Gateway → any storage kind) and is shown on its own whenever the matrix sets it, whether
 * or not a `quickFix` exists — a static "this is unusual" opinion doesn't need a one-click
 * resolution to be worth surfacing (Gateway → storage has no clean graph transform to offer, so it
 * has guidance with no fix). The fallback message covers the narrower case of an edge whose *own*
 * explicit `semantic` no longer fits its (possibly re-pointed) endpoints even though the pairing
 * itself is ordinary — see the spec's "Service → Database 'writes' re-pointed to a Topic" example.
 * Never both messages at once: one quiet line is the point.
 */
function RelationshipGuidance({
  edge,
  capability,
}: {
  edge: DraftEdge;
  capability: ConnectionCapability | undefined;
}) {
  const fixes = quickFixesFor(capability, edge);
  const retarget = fixes.find((fix) => fix.id === 'retarget-relation');
  const message =
    capability?.guidance ??
    (retarget && edge.semantic
      ? `"${EDGE_SEMANTIC_LABELS[edge.semantic]}" doesn’t typically apply to this connector.`
      : undefined);
  if (!message) return null;

  return (
    <div className="dc-relationship-guidance">
      <span className="dc-relationship-guidance-text">{message}</span>
      {fixes.length > 0 && (
        <div className="dc-relationship-guidance-actions">
          {fixes.map((fix) => (
            <button
              key={fix.id}
              type="button"
              className="dc-relationship-guidance-fix"
              onClick={() =>
                fix.id === 'insert-worker'
                  ? useEditorStore.getState().insertWorkerOnEdge(edge.id)
                  : useEditorStore.getState().setEdgeSemantic(edge.id, fix.semantic)
              }
            >
              {fix.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The connector's contextual editor — shown immediately under the compact row for every selected
 * connector, no click required (see this file's own top comment) — grouped into labelled sections
 * rather than one flat control grid. Only the sections/fields relevant to *this* connector render:
 * a generic connector never sees Request/Response, a predetermined-behaviour pairing never sees a
 * bare "no kind" picker, the Interaction type list itself narrows to what the pairing actually
 * supports (falling back to the full vocabulary for an unclassified/generic pairing with no
 * capability-matrix entry), and so on.
 */
function ExpandedPanel({
  edge,
  sourceNode,
  targetNode,
  theme,
  flowAction,
}: {
  edge: DraftEdge;
  sourceNode: DraftNode | undefined;
  targetNode: DraftNode | undefined;
  theme: ReturnType<typeof useThemeValue>;
  flowAction: ReactNode;
}) {
  const [editingBehavior, setEditingBehavior] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [conditionOpen, setConditionOpen] = useState(false);
  const swatchRef = useRef<HTMLButtonElement>(null);

  // Escape closes the colour flyout alone, as it closes the shape toolbar's colour panel: it fell
  // through to the editor's Escape, which deselected the connector and took the whole toolbar, and
  // focus with it. Captured and deferred like the membership checklist's (see its comment above).
  useEffect(() => {
    if (!paletteOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isImeKeyEvent(event)) return;
      if (window.document.querySelector('.dc-inspector-select-menu') || overlayAboveCanvasIsOpen()) return;
      event.stopPropagation();
      // Back to the swatch that opened it when focus was in the toolbar (on a colour, say), not the page.
      const toolbar = swatchRef.current?.closest('.dc-edge-inspector');
      const active = window.document.activeElement;
      setPaletteOpen(false);
      if (toolbar && active && toolbar.contains(active)) swatchRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [paletteOpen]);

  // A Junction is a routing/convergence point, not a system component of its own — it has no
  // semantic identity, so every capability lookup below resolves *through* it to whatever it
  // actually connects (`resolveTransparentCategory`) rather than stopping at the Junction and
  // treating the connector as generic. A Junction still isn't a component itself, though: its own
  // branch label (`sourceIsJunction` above) is what matters on the way out of one, so the
  // free-text Condition field — a separate, narrower field — stays hidden whenever either end is
  // a Junction. This never strips an already-persisted `condition` from an older document, it
  // only stops offering the control that would edit it.
  const nodes = useEditorStore((state) => state.document.nodes);
  const edges = useEditorStore((state) => state.document.edges);
  const graph = { nodes, edges };
  const touchesJunction =
    (sourceNode && categoryOf(sourceNode) === 'junction') || (targetNode && categoryOf(targetNode) === 'junction');

  const resolvedSourceCategory = sourceNode ? resolveTransparentCategory(graph, sourceNode.id, 'source') : undefined;
  const resolvedTargetCategory = targetNode ? resolveTransparentCategory(graph, targetNode.id, 'target') : undefined;

  const capability: ConnectionCapability | undefined =
    resolvedSourceCategory && resolvedTargetCategory
      ? capabilityFor(resolvedSourceCategory, resolvedTargetCategory)
      : undefined;

  const behaviorIsPredetermined = Boolean(capability) && capability!.behaviors.length === 0;
  const behaviorMatchesPolicy = !edge.kind || edge.kind === capability?.defaultBehavior;
  const showBehaviorPicker = !behaviorIsPredetermined || !behaviorMatchesPolicy || editingBehavior;
  const behaviorBase = capability && capability.behaviors.length > 0 ? capability.behaviors : CONNECTOR_KINDS;
  const hideSyncOption = behaviorBase.includes('sync') && edge.kind !== 'sync';
  const behaviorOptions = hideSyncOption ? behaviorBase.filter((kind) => kind !== 'sync') : behaviorBase;
  // A Junction connector never gets the free-text Condition field either — see
  // `touchesJunction`'s own comment above: the connector's label is the one field that matters
  // here, whether that's a plain optional label or a branch name.
  const showCondition = !touchesJunction && (edge.semantic !== 'compensates' || Boolean(edge.condition)) && (showBehaviorPicker || Boolean(edge.condition));

  // Only offered where a connector already reads as an unambiguous synchronous call — see
  // `isSyncPairing`'s own doc comment for exactly which pairings that covers and why. A connector
  // that already carries a response never loses the section just because the pairing or kind
  // changed underneath it, same discipline as `showCondition` above.
  const canHaveResponse =
    Boolean(resolvedSourceCategory && resolvedTargetCategory) &&
    isSyncPairing(resolvedSourceCategory!, resolvedTargetCategory!) &&
    (edge.kind === undefined || edge.kind === 'sync');
  const showRequestResponse = canHaveResponse || Boolean(edge.hasResponse);

  // The opinionated editor (`ServiceInteractionSection`) replaces the generic Interaction
  // section below for exactly the pairing `defaultsToResponse` already means "two services
  // talking to each other" for (see its own doc comment) — everything else, Actor→Service
  // included, keeps the generic, unrestricted vocabulary exactly as it reads today. A Junction
  // resolving transparently to a service on both sides (e.g. Service → Junction → Service) reads
  // the same way, reusing this same editor rather than inventing a Junction-specific one.
  const isServiceToService =
    Boolean(resolvedSourceCategory && resolvedTargetCategory) &&
    defaultsToResponse(resolvedSourceCategory!, resolvedTargetCategory!);
  const compensations = edges.filter((candidate) => candidate.compensationFor === edge.id);
  const linkedParent = edge.compensationFor ? edges.find((candidate) => candidate.id === edge.compensationFor) : undefined;
  const canAddRecovery = Boolean(sourceNode && targetNode &&
    capabilityFor(categoryOf(sourceNode), categoryOf(targetNode))?.relations.includes('compensates'));
  const showRecovery = edge.semantic !== 'compensates' && (canAddRecovery || compensations.length > 0);
  const deferGetRecovery = showRecovery && compensations.length === 0 && edge.semantic === 'http' && /^GET(?:\s|$)/i.test(edge.label?.trim() ?? '');

  const currentAccentChip = edge.accent !== undefined ? theme.accents[edge.accent].chip : undefined;

  // Narrowed to what this pairing actually supports (`capability.relations`, already in display
  // order) instead of the full `EdgeSemantic` vocabulary — Service→Queue sees only
  // Publishes/Event/Depends on, Queue→Service only Consumes/Event/Depends on, and so on. A
  // pairing with no capability-matrix entry at all (generic/unclassified shapes) keeps the full
  // list, exactly as before. Same "never clobber an unusual existing value" principle
  // `ServiceInteractionSection`'s own Protocol/Mode selects already follow: a pre-existing
  // `edge.semantic` outside the narrowed set stays selectable as an extra option.
  const relationOptions: InspectorSelectOption[] = capability
    ? [
        { value: '', label: 'No type' },
        ...capability.relations.map((semantic) => ({ value: semantic, label: EDGE_SEMANTIC_LABELS[semantic] })),
        ...(edge.semantic && !capability.relations.includes(edge.semantic)
          ? [{ value: edge.semantic, label: EDGE_SEMANTIC_LABELS[edge.semantic] }]
          : []),
      ]
    : [
        { value: '', label: 'No type' },
        ...EDGE_SEMANTICS.map((semantic) => ({ value: semantic, label: EDGE_SEMANTIC_LABELS[semantic] })),
      ];

  return (
    <div className="dc-edge-inspector-panel dc-edge-inspector-expanded">
      <RelationshipGuidance edge={edge} capability={capability} />
      <SourceEvidenceDetails sources={edge.evidence} />
      {linkedParent ? (
        <RecoverySection parent={linkedParent} actions={[edge]} nodes={nodes} singleAction />
      ) : isServiceToService ? (
        <>
          <ServiceInteractionSection edge={edge} relations={capability?.relations ?? []} />
          {showRecovery && (deferGetRecovery
            ? <RecoverySection parent={edge} actions={compensations} nodes={nodes} compact />
            : <RecoverySection parent={edge} actions={compensations} nodes={nodes} />)}
        </>
      ) : (
        <>
          <section className="dc-inspector-section">
            <div className="dc-inspector-section-header">
              <span className="dc-inspector-section-label">Interaction</span>
            </div>
            <div className="dc-inspector-section-row">
              <InspectorSelect
                value={edge.semantic ?? ''}
                ariaLabel="Interaction type"
                options={relationOptions}
                onChange={(value) =>
                  useEditorStore.getState().setEdgeSemantic(edge.id, (value || undefined) as EdgeSemantic | undefined)
                }
              />
              {showBehaviorPicker ? (
                <InspectorSelect
                  value={edge.kind ?? ''}
                  ariaLabel="Flow kind"
                  options={[
                    { value: '', label: capability?.behaviors.includes('sync') ? 'Sync' : 'No kind' },
                    ...behaviorOptions.map((kind) => ({ value: kind, label: CONNECTOR_KIND_LABELS[kind] })),
                  ]}
                  onChange={(value) =>
                    useEditorStore.getState().setEdgeKind(edge.id, (value || undefined) as ConnectorKind | undefined)
                  }
                />
              ) : (
                capability?.defaultBehavior && (
                  <button
                    type="button"
                    className="dc-inspector-badge"
                    title="Inferred from what this connects — click to change"
                    onClick={() => setEditingBehavior(true)}
                  >
                    {behaviorBadgeLabel(capability.defaultBehavior)}
                  </button>
                )
              )}
            </div>
          </section>

          {showRequestResponse && (
            <>
              <section className="dc-inspector-section">
                <span className="dc-inspector-section-label">Request</span>
                <SplitTextEditor
                  key={edge.label ?? ''}
                  ariaLabel="Request"
                  firstName="method"
                  value={edge.label ?? ''}
                  firstPlaceholder="GET"
                  restPlaceholder="Customer"
                  onCommit={(next) => useEditorStore.getState().updateEdgeLabel(edge.id, next)}
                />
              </section>

              <section className="dc-inspector-section">
                <div className="dc-inspector-section-header">
                  <span className="dc-inspector-section-label">Response</span>
                  <button
                    type="button"
                    className="dc-inspector-toggle"
                    data-active={edge.hasResponse ? 'true' : undefined}
                    aria-pressed={Boolean(edge.hasResponse)}
                    title="Draw a quieter reply line back to the caller"
                    onClick={() => useEditorStore.getState().setEdgeHasResponse(edge.id, !edge.hasResponse)}
                  >
                    {edge.hasResponse ? 'On' : 'Off'}
                  </button>
                </div>
                {edge.hasResponse && (
                  <div className="dc-inspector-section-row">
                    <SplitTextEditor
                      key={edge.response ?? ''}
                      ariaLabel="Response"
                      firstName="status"
                      value={edge.response ?? ''}
                      firstPlaceholder="200"
                      restPlaceholder="Customer"
                      onCommit={(next) => useEditorStore.getState().setEdgeResponse(edge.id, next)}
                    />
                  </div>
                )}
              </section>
            </>
          )}
        </>
      )}

      {edge.semantic === 'deadLetters' && (
        <section className="dc-inspector-section">
          <span className="dc-inspector-section-label">Delivery attempts</span>
          <div className="dc-inspector-section-row">
            <Button
              variant="ghost"
              aria-label="Decrease delivery attempts"
              onClick={() => useEditorStore.getState().setEdgeDeliveryAttempts(edge.id, (edge.deliveryAttempts ?? 3) - 1)}
            >
              −
            </Button>
            <span>{edge.deliveryAttempts ?? 3}</span>
            <Button
              variant="ghost"
              aria-label="Increase delivery attempts"
              onClick={() => useEditorStore.getState().setEdgeDeliveryAttempts(edge.id, (edge.deliveryAttempts ?? 3) + 1)}
            >
              +
            </Button>
          </div>
        </section>
      )}

      {/* What exists, or a change someone proposes: a fact about this drawing (`document/proposed.ts`). */}
      <div className="dc-part-proposed dc-connector-proposed">
        <Button
          variant="quiet"
          className="dc-part-proposed-toggle"
          // Its words name what it does, so it is no toggle: a pressed "Mark as existing" read as both.
          onClick={() => useEditorStore.getState().markProposed({ edges: [edge.id] }, !edge.proposed)}
        >
          {edge.proposed ? 'Mark as existing' : 'Mark as proposed'}
        </Button>
      </div>

      <section className="dc-connector-drawing-tools" aria-label="Route and style">
        <TooltipGroup>
          <div className="dc-connector-drawing-row">
            <span className="dc-inspector-section-label">Route</span>
            <div className="dc-connector-route-picker" role="group" aria-label="Connector shape">
              {ROUTE_PREVIEWS.map((route) => (
                <Tooltip key={route.value} content={{ title: `${route.label} route` }}>
                  {(tip) => (
                    <button
                      type="button"
                      className="dc-connector-route-option"
                      aria-label={`${route.label} route`}
                      aria-pressed={edge.routing === route.value}
                      {...tip}
                      onClick={() => useEditorStore.getState().updateEdgeById(edge.id, routingPatch(edge, route.value), 'Change routing')}
                    >
                      <svg viewBox="0 0 34 20" width="27" height="17" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d={route.path} />
                        <path d="m27 2 3 3-3 3" />
                      </svg>
                    </button>
                  )}
                </Tooltip>
              ))}
            </div>
            {edge.waypoints && (
              <Tooltip content={{ title: 'Reset route', description: 'Remove the bends and route it automatically.' }}>
                {(tip) => (
                  <Button
                    variant="ghost"
                    className="dc-connector-icon-button"
                    aria-label="Reset route"
                    {...tip}
                    onClick={() => useEditorStore.getState().setEdgeWaypoints(edge.id, undefined)}
                  >
                    <Icon name="refresh" size={14} />
                  </Button>
                )}
              </Tooltip>
            )}
          </div>
          <div className="dc-connector-drawing-row">
            <span className="dc-inspector-section-label">Style</span>
            <Tooltip content={{ title: edge.directed ? 'Remove arrowhead' : 'Add arrowhead', description: 'Choose whether this connector points to its target.' }}>
              {(tip) => (
                <Button
                  variant="ghost"
                  className="dc-connector-arrow-button"
                  active={edge.directed}
                  aria-label="Arrow"
                  aria-pressed={edge.directed}
                  {...tip}
                  onClick={() => useEditorStore.getState().updateEdgeById(edge.id, { directed: !edge.directed }, 'Change direction')}
                >
                  <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M2.5 10h14M11.5 5l5 5-5 5" />
                  </svg>
                </Button>
              )}
            </Tooltip>
            <Tooltip content={{ title: currentAccentChip ? 'Connector colour' : 'Automatic colour', description: currentAccentChip ? 'Choose a fixed colour or return to automatic.' : 'This connector follows its source colour. Click to choose a fixed colour.' }}>
              {(tip) => (
                <button
                  ref={swatchRef}
                  type="button"
                  className="dc-inspector-color-swatch dc-connector-color-swatch"
                  data-auto={currentAccentChip ? undefined : 'true'}
                  aria-label="Connector colour"
                  aria-expanded={paletteOpen}
                  {...tip}
                  style={{ background: currentAccentChip ?? autoSwatch(theme) }}
                  onClick={() => {
                    setConditionOpen(false);
                    setPaletteOpen((open) => !open);
                  }}
                />
              )}
            </Tooltip>
            {showCondition && (
              <Tooltip content={{ title: edge.condition ? `Condition: ${edge.condition}` : 'Add condition', description: 'Show when this connector should be followed.' }}>
                {(tip) => (
                  <button
                    type="button"
                    className="dc-connector-icon-button dc-connector-condition-button"
                    data-active={edge.condition ? 'true' : undefined}
                    aria-label="Condition"
                    aria-expanded={conditionOpen}
                    {...tip}
                    onClick={() => {
                      setPaletteOpen(false);
                      setConditionOpen((open) => !open);
                    }}
                  >
                    <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M4 4h5.5l-5.5 6 5.5 6H4M12 5.5h4M12 10h4M12 14.5h4" />
                    </svg>
                    {edge.condition && <span className="dc-connector-icon-dot" />}
                  </button>
                )}
              </Tooltip>
            )}
            {flowAction && <div className="dc-inspector-flow-action">{flowAction}</div>}
          </div>
          {(edge.cadence || (edge.semantic && DATA_SEMANTICS.has(edge.semantic))) && (
            <div className="dc-connector-drawing-row">
              <span className="dc-inspector-section-label">Cadence</span>
              <InspectorSelect
                ariaLabel="Cadence"
                value={edge.cadence ?? ''}
                options={cadenceOptions(edge.cadence)}
                onChange={(value) => useEditorStore.getState().setEdgeCadence(edge.id, value || undefined)}
              />
            </div>
          )}
        </TooltipGroup>
        <div className="dc-connector-attachment-mode">
          <span className="dc-inspector-section-label">Attachment</span>
          <div className="dc-connector-route-picker dc-connector-attachment-picker" role="group" aria-label="Attachment">
            <button
              type="button"
              className="dc-connector-route-option"
              aria-pressed={!edge.sourceAnchor && !edge.targetAnchor}
              onClick={() => useEditorStore.getState().autoAttachEnds([edge.id], 'both')}
            >
              Auto
            </button>
            <button
              type="button"
              className="dc-connector-route-option"
              aria-pressed={Boolean(edge.sourceAnchor || edge.targetAnchor)}
              onClick={() => {
                if (!edge.sourceAnchor && !edge.targetAnchor) useEditorStore.getState().pinEnds([edge.id], 'both');
              }}
            >
              Pinned
            </button>
          </div>
        </div>
        {conditionOpen && showCondition && (
          <div className="dc-connector-flyout dc-connector-condition-flyout">
            <input
              autoFocus
              className="dc-inspector-control dc-inspector-condition"
              aria-label="Condition text"
              placeholder="Condition…"
              defaultValue={edge.condition ?? ''}
              spellCheck={false}
              onBlur={(event) => {
                useEditorStore.getState().setEdgeCondition(edge.id, event.currentTarget.value);
                setConditionOpen(false);
              }}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'Enter' && !isImeKeyEvent(event)) event.currentTarget.blur();
                if (event.key === 'Escape') setConditionOpen(false);
              }}
            />
          </div>
        )}
        {paletteOpen && (
          <div className="dc-connector-flyout dc-connector-palette-flyout dc-swatches">
            {ACCENTS.map((accent) => (
              <button
                key={accent}
                type="button"
                className="dc-swatch"
                title={accent}
                aria-label={`Colour ${accent}`}
                aria-pressed={edge.accent === accent}
                style={{ background: theme.accents[accent].chip }}
                onClick={() => {
                  useEditorStore.getState().updateEdgeById(edge.id, { accent }, 'Recolour');
                  setPaletteOpen(false);
                }}
              />
            ))}
            {edge.accent !== undefined && (
              <Button
                variant="ghost"
                title="Derive this connector’s colour from its source shape instead of a fixed one"
                onClick={() => {
                  useEditorStore.getState().updateEdgeById(edge.id, { accent: undefined }, 'Reset colour');
                  setPaletteOpen(false);
                }}
              >
                Auto
              </Button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

/** "How often does this move data?" — the common answers, plus whatever this connector already
 *  says when it is something else ("every 15 min" typed by an agent or a file). */
function cadenceOptions(current: string | undefined): InspectorSelectOption[] {
  const presets = CADENCE_PRESETS.map((value) => ({ value, label: value[0]!.toUpperCase() + value.slice(1) }));
  const custom = current && !(CADENCE_PRESETS as readonly string[]).includes(current) ? [{ value: current, label: current }] : [];
  return [{ value: '', label: 'Not shown' }, ...custom, ...presets];
}
