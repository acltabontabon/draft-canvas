import { SourceEvidenceDetails } from './SourceEvidenceDetails';
import { autoSwatch } from './autoSwatch';
import { createContext, memo, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNodesStore, useReactFlowStoreApi } from '@xyflow/react';
import { edgesBehind, saidAtCard } from '../document/folding';
import {
  ACCENTS,
  CONNECTOR_KINDS,
  EDGE_SEMANTICS,
  type ConnectorKind,
  type DeliveryGuarantee,
  type ReplicationMode,
  type DraftEdge,
  type DraftFlow,
  type DraftNode,
  type EdgeSemantic,
  type EdgeRouting,
} from '../document/types';
import { accentName } from '../commands/recolour';
import { clusterEnd, resourceMadeIn } from '../document/destinations';
import { displayNameFor } from '../document/factory';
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
import type { EdgeEnd } from '../document/operations';
import { drawnDocument, drawnNodes, lineOf } from '../store/drawn';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { useAuthoring } from '../store/authoring';
import { edgeIndex, nodeIndex } from '../store/selectors';
import { useThemeValue } from '../theme/useTheme';
import { Button } from '../ui/common/Button';
import { Icon } from '../ui/common/Icon';
import { Tooltip, TooltipGroup } from '../ui/common/Tooltip';
import { useToolbarHeight } from './useToolbarHeight';
import { useOverlayPosition } from './useOverlayPosition';
import { usePopoverDrag } from './usePopoverDrag';
import { overlayBounds } from './canvasFrame';
import { placeOverlay, type OverlayName, type OverlayPlacementResult } from './overlayPlacement';
import { connectorOverlayInput, connectorOverlayOf, gestureNear, shapesNear } from './connectorOverlay';
import { useCanvasChrome } from './useCanvasChrome';
import { OverlayHeader } from './OverlayHeader';
import { CONNECTOR_GLYPH, RECOVERY_GLYPH } from './overlayGlyphs';
import { useLastPresent, usePopoverPresence } from './usePopoverPresence';
import { usePopoverKeyboard } from './usePopoverKeyboard';
import { useCanvasFocusReturn } from './canvasFocus';
import { InspectorSelect, type InspectorSelectOption } from './InspectorSelect';
import { copiesData, handsMessages } from '../document/standing';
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
  enters: 'Enters',
  leaves: 'Goes out to',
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

const REPLICATION_OPTIONS: InspectorSelectOption[] = [
  { value: '', label: 'Not said', description: 'The drawing does not say whether a write waits for its copy.' },
  { value: 'sync', label: 'Synchronously', description: 'A write waits for the copy.' },
  { value: 'async', label: 'Asynchronously', description: 'The copy follows the write.' },
];

const DELIVERY_OPTIONS: InspectorSelectOption[] = [
  { value: '', label: 'Not said', description: 'The drawing does not say what this hand-off promises.' },
  { value: 'at-most-once', label: 'At most once', description: 'A message is handed out once, and not again if that fails.' },
  { value: 'at-least-once', label: 'At least once', description: 'A message is handed out again until it is acknowledged.' },
  { value: 'exactly-once', label: 'Exactly once', description: 'As documented for this hand-off, and for nothing done with the message after.' },
];

const CONNECTOR_KIND_LABELS: Record<ConnectorKind, string> = {
  sync: 'Sync',
  async: 'Async',
  event: 'Event',
  callback: 'Callback',
  conditional: 'Conditional',
  retry: 'Retry',
  failure: 'Failure',
  fallback: 'Fallback',
  failover: 'Failover',
};

/** Must match this component's own `dc-edge-inspector-*` CSS animation duration. */
const POPOVER_EXIT_MS = 120;

/** Between the connector's words and the editor: clear of a label chip's own line clearance. */
const POPOVER_GAP = 14;
/** Between the editor and its companion: just room for the companion's pointer to bridge. Must match
 *  `.dc-overlay-companion` in `canvas.css`. */
const COMPANION_GAP = 10;
/** The least a scrolling body is cut to and still worth showing. */
const MIN_BODY_HEIGHT = 180;
/** What is left of the editor when it gives the canvas to a drag: its header (as wide as the panel),
 *  then a tab. Must match `.dc-overlay-head` in `canvas.css`. */
const HEADER_HEIGHT = 36;
const TAB_SIZE = { width: 36, height: 36 };
/** Screen pixels round the anchor within which another shape may end up under the editor. */
const AROUND_REACH = 720;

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
  const authoring = useAuthoring();
  const selectedEdge = useEditorStore((state) => {
    if (!authoring || state.selection.nodes.length !== 0 || state.selection.edges.length !== 1) return null;
    // Just drawn (or selected by an undo): no panel until it is clicked — see `quietEdgeId`.
    if (state.selection.edges[0] === quietEdgeId) return null;
    return edgeIndex(state.document.edges).get(state.selection.edges[0]!) ?? null;
  });
  // The shapes its line is drawn between: the card, for one that leads into a collapsed boundary.
  const line = useEditorStore((state) => (selectedEdge ? lineOf(state, selectedEdge.id) : undefined));
  const measured = useNodesStore((state) => (line ? state.nodeLookup.has(line.source) && state.nodeLookup.has(line.target) : false));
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
  const expanded = useUiStore((state) => state.connectorOptions?.edgeId === edgeId && state.connectorOptions.state === 'expanded');
  const theme = useThemeValue();
  const { optionsStore } = useReactFlowStoreApi();
  const overlay = connectorOverlayOf(optionsStore);
  const chrome = useCanvasChrome();

  const liveEdge = edgeIndex(document.edges).get(edgeId);

  const [membershipOpen, setMembershipOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const companionRef = useRef<HTMLDivElement>(null);
  const [companionSlot, setCompanionSlot] = useState<HTMLDivElement | null>(null);
  // Where the editor is now, and where the person moved it to (an offset from its anchor), if they did.
  const held = useRef<OverlayPlacementResult | null>(null);
  const preferred = useRef<{ dx: number; dy: number } | null>(null);
  const anchorCentre = useRef<{ x: number; y: number } | null>(null);
  // Given the canvas for a drag that came near: until that drag ends.
  const yielding = useRef(false);
  usePopoverKeyboard(panelRef);
  useCanvasFocusReturn(panelRef, closing);

  // Observed rather than read per placement: a value that only changes when the toolbar wraps.
  const toolbarHeight = useToolbarHeight(true);

  // Cached so the popover keeps rendering the connector it was showing while
  // it fades out, instead of going blank the instant it's deleted.
  const displayEdge = useLastPresent(liveEdge ?? null) ?? undefined;

  // Whether the line is drawn clear of the shapes — from the routes the canvas just drew. Not asked
  // while a gesture reshapes it: those frames are never checked.
  const routeStatus = useSyncExternalStore(overlay.subscribe, () => {
    const rest = overlay.rest();
    return rest?.edgeId === edgeId ? rest.status : undefined;
  });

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

  // Opened by hand over the connector's controls (there was no room clear of them): Escape takes
  // that back first, before it deselects anything. Leaving the connector forgets it either way.
  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || window.document.querySelector('.dc-inspector-select-menu') || overlayAboveCanvasIsOpen()) return;
      event.stopPropagation();
      useUiStore.getState().setConnectorOptions(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [expanded]);
  useEffect(() => () => {
    if (useUiStore.getState().connectorOptions?.edgeId === edgeId) useUiStore.getState().setConnectorOptions(null);
  }, [edgeId]);
  // A window losing focus mid-drag gets no pointer-up: end the drag's hold on the editor too.
  useEffect(() => {
    const onBlur = () => overlay.endGesture(edgeId);
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [overlay, edgeId]);

  const sources = useMemo(() => [overlay.subscribe, chrome.subscribe], [overlay, chrome]);

  const { target, placement, place } = useOverlayPosition<OverlayName>(panelRef, 'above', (frame) => {
    const rest = overlay.rest();
    // Only the snapshot of this connector, in this document as it is drawn: anything else is stale.
    if (!rest || rest.edgeId !== edgeId || rest.doc !== drawnDocument(useEditorStore.getState())) return null;
    const origin = frame.flowToScreenPosition({ x: 0, y: 0 });
    const zoom = frame.flowToScreenPosition({ x: 1, y: 0 }).x - origin.x;
    const screen = { toScreen: frame.flowToScreenPosition, zoom };
    const gesture = overlay.gesture();
    const live = gesture?.edgeId === edgeId ? gesture : null;
    const ui = useUiStore.getState();
    const byHand = ui.connectorOptions?.edgeId === edgeId && ui.connectorOptions.state === 'expanded';
    if (live) {
      // A drag takes back anything opened by hand over the controls.
      if (byHand) ui.setConnectorOptions(null);
      // Held still while the drag runs, unless it comes near: then the editor gives it the canvas,
      // retracting to its header, until the drag ends.
      if (!yielding.current) {
        if (!held.current || !gestureNear(live, screen, held.current.footprint, overlay.zoom())) return null;
        yielding.current = true;
      }
    } else {
      yielding.current = false;
    }
    // Other shapes within an editor's reach of the anchor: the diagram it should cover least of.
    const reach = AROUND_REACH / Math.max(zoom, 0.05);
    const words = rest.anchor;
    const around = shapesNear(drawnNodes(useEditorStore.getState()), {
      x: words.x - reach,
      y: words.y - reach,
      width: words.width + reach * 2,
      height: words.height + reach * 2,
    });
    const parts = connectorOverlayInput(rest, live, screen, overlay.zoom(), around);
    anchorCentre.current = { x: parts.anchor.x + parts.anchor.width / 2, y: parts.anchor.y + parts.anchor.height / 2 };
    const input = {
      ...parts,
      size: frame.size,
      header: { width: frame.size.width, height: HEADER_HEIGHT },
      tab: TAB_SIZE,
      minHeight: MIN_BODY_HEIGHT,
      companion: frame.companion
        ? { width: frame.companion.width, height: frame.companion.height, top: frame.companion.top, gap: COMPANION_GAP }
        : null,
      exclusions: chrome.rects(),
      bounds: overlayBounds(frame.root, toolbarHeight ?? null),
      gap: POPOVER_GAP,
      current: held.current,
      preferred: preferred.current,
      retract: yielding.current,
    };
    // Opened by hand: wherever it fits, controls or not — the person's choice, shown as such — and
    // on a canvas too small even for that, from its top corner with its body scrolling.
    const byHandResult = byHand && !live ? placeOverlay({ ...input, protected: [], current: null, preferred: null }) : null;
    const result = !byHandResult
      ? placeOverlay(input)
      : byHandResult.presentation === 'full' || byHandResult.presentation === 'compact'
        ? byHandResult
        : openedAnyway(input.bounds, frame.size);
    held.current = result;
    const away = result.presentation === 'away';
    if (away && !byHand) ui.setConnectorOptions({ edgeId, state: 'away' });
    else if (!away && ui.connectorOptions?.edgeId === edgeId && ui.connectorOptions.state === 'away') ui.setConnectorOptions(null);
    const at = frame.screenToOverlay({ x: result.x, y: result.y });
    return {
      placement: result.name,
      hidden: result.hidden || away,
      transform: `translate(${at.x}px, ${at.y}px)`,
      inert: result.presentation === 'retracted' || result.presentation === 'tucked' || away,
      again: result.confirm !== undefined,
      data: {
        presentation: result.presentation,
        caret: result.caret?.edge,
        companion: result.companionSide,
        overriding: byHand ? 'true' : undefined,
        hidden: result.hidden || away ? 'true' : undefined,
      },
      vars: {
        // The placement's height is the whole panel's; what scrolls is the body under the header.
        '--dc-overlay-max-height': result.maxHeight !== undefined ? `${result.maxHeight - HEADER_HEIGHT}px` : 'none',
        '--dc-caret-offset': `${result.caret?.offset ?? 0}px`,
        '--dc-companion-top': `${result.companionTop}px`,
        '--dc-companion-max-height': result.companionMaxHeight !== undefined ? `${result.companionMaxHeight}px` : 'none',
        // The companion's pointer, level with the middle of its row wherever the companion had to sit.
        '--dc-companion-caret': frame.companion
          ? `${Math.max(16, Math.round(frame.companion.top + frame.companion.rowHeight / 2 - result.companionTop))}px`
          : '22px',
      },
    };
  }, { contentRef, companionRef, sources });
  // Moved by hand: kept as where the person wants it, relative to its connector, and placed there
  // at once — unless that covers one of the connector's controls (`placeOverlay`'s `preferred`).
  const dragControl = usePopoverDrag(panelRef, edgeId, (offset) => {
    const at = held.current;
    const anchor = anchorCentre.current;
    if (!at || !anchor) return;
    preferred.current = { dx: at.x + offset.x - anchor.x, dy: at.y + offset.y - anchor.y };
    place();
  });
  const companion = useMemo<CompanionSlot | null>(
    () => companionSlot && {
      slot: companionSlot,
      show: (open, id) => {
        const host = companionRef.current;
        if (!host) return;
        if (host.hidden === !open) return;
        host.hidden = !open;
        host.id = id;
        place();
      },
    },
    [companionSlot, place],
  );

  if (!displayEdge || !target) return null;

  const draftNodes = nodeIndex(document.nodes);
  const sourceDraftNode = draftNodes.get(displayEdge.source);
  const targetDraftNode = draftNodes.get(displayEdge.target);

  return createPortal(
      <div
        ref={panelRef}
        className="dc-popover dc-overlay dc-edge-inspector"
        role="toolbar"
        aria-label="Connector options"
        data-closing={closing ? 'true' : undefined}
        data-placement={placement}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <span className="dc-popover-caret" aria-hidden="true" />
        <OverlayHeader
          icon={displayEdge.compensationFor ? RECOVERY_GLYPH : CONNECTOR_GLYPH}
          title={displayEdge.compensationFor ? 'Recovery' : 'Connector'}
          meta={headerTitle(displayEdge, sourceDraftNode, targetDraftNode)}
          closeLabel="Close connector options"
          onClose={() => useEditorStore.getState().setSelection({ nodes: [], edges: [] })}
          drag={dragControl.handle}
          // Retracted to this header (a drag has the canvas, or there is no room): a click opens it.
          onExpand={() => useUiStore.getState().setConnectorOptions({ edgeId, state: 'expanded' })}
          expandLabel="Show connector options"
        />
        <div className="dc-popover-inner" data-overlay-body>
          <div className="dc-overlay-content" ref={contentRef}>
            {(routeStatus === 'blocked' || routeStatus === 'budget') && !interactionActive && <RouteBlockedNotice edge={displayEdge} status={routeStatus} />}
            {/* Keyed on the edge id: switching to a different connector must remount this subtree
                fresh — otherwise `ExpandedPanel`'s own local state (the colour palette, "show all
                behaviours") would leak from the previously-selected connector. */}
            <CompanionSlotContext.Provider value={companion}>
              <EdgeInspectorRow
                key={displayEdge.id}
                edge={displayEdge}
                sourceNode={sourceDraftNode}
                targetNode={targetDraftNode}
                membershipOpen={membershipOpen}
                setMembershipOpen={setMembershipOpen}
                theme={theme}
              />
            </CompanionSlotContext.Provider>
          </div>
        </div>
        {/* The companion editor — one element, beside the panel or under it, never remounted when
            it moves: what is half-typed in it stays. `RecoverySection` portals the open action into it. */}
        <div className="dc-overlay-companion" ref={companionRef} data-overlay-body hidden>
          <div className="dc-overlay-companion-content" ref={setCompanionSlot} />
        </div>
      </div>,
    target,
  );
}

/** The editor opened by hand on a canvas too small for it anywhere: its top corner, body scrolling. */
function openedAnyway(bounds: { x: number; y: number; width: number; height: number }, size: { width: number; height: number }): OverlayPlacementResult {
  const maxHeight = Math.max(120, Math.floor(bounds.height));
  return {
    name: 'docked',
    presentation: 'compact',
    tier: 4,
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    maxHeight,
    companionSide: 'inline',
    companionTop: Math.min(size.height, maxHeight) + COMPANION_GAP,
    caret: null,
    footprint: { x: bounds.x, y: bounds.y, width: size.width, height: Math.min(size.height, maxHeight) },
    hidden: false,
  };
}

/** Where the open recovery action's fields go: the editor's companion, beside or under the panel. */
interface CompanionSlot {
  slot: HTMLElement;
  /** Shows or hides the companion — the placement measures and places it only while shown. */
  show: (open: boolean, id: string) => void;
}
const CompanionSlotContext = createContext<CompanionSlot | null>(null);

/** Beside the header's title: the relationship (`calls`, `writes`), which no field below repeats. A
 *  connector's label, a recovery's name and an operation each have a field of their own just under it,
 *  so the header leaves them to it. */
function headerTitle(edge: DraftEdge, source: DraftNode | undefined, target: DraftNode | undefined): string | undefined {
  if (edge.compensationFor) return undefined;
  return edge.semantic ? relationLabel(edge.semantic, source && categoryOf(source), target && categoryOf(target)) : undefined;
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
  // The open action's fields live in the editor's companion, beside the panel (or under it): one
  // element the placement moves, never remounted, so what is half-typed there stays.
  const companion = useContext(CompanionSlotContext);
  const companionId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const titleRefs = useRef(new Map<string, HTMLButtonElement>());
  const focusName = useRef(false);
  const open = !singleAction && openId !== null && actions.some((action) => action.id === openId);
  useLayoutEffect(() => {
    if (!companion) return;
    companion.show(open, companionId);
    return () => companion.show(false, companionId);
  }, [companion, open, companionId]);
  // Opened from its row: straight to its name, the first thing a new action needs.
  useLayoutEffect(() => {
    if (!open || !focusName.current) return;
    focusName.current = false;
    nameRef.current?.focus({ preventScroll: true });
  }, [open, openId]);
  // Escape closes the open action first, back to its row — before it deselects anything.
  useEffect(() => {
    if (!openId || singleAction) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || window.document.querySelector('.dc-inspector-select-menu') || overlayAboveCanvasIsOpen()) return;
      const active = window.document.activeElement;
      const row = nameRef.current?.closest('.dc-recovery-action');
      if (!active || !(companion?.slot.contains(active) || row?.contains(active))) return;
      event.stopPropagation();
      const closing = openId;
      setOpenId(null);
      window.requestAnimationFrame(() => titleRefs.current.get(closing)?.focus({ preventScroll: true }));
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [openId, singleAction, companion]);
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
      {!singleAction && <div className="dc-recovery-section-heading">
        <span className="dc-inspector-section-label">Recovery</span>
        <Tooltip content={{ title: 'Add a compensating action', description: 'Counteract this step later: choose the shape that receives the recovery action.' }}>
          {(tip) => (
            <Button variant="quiet" className="dc-recovery-add" aria-label="+ Add compensating action" onClick={add} {...tip}>
              + Add
            </Button>
          )}
        </Tooltip>
      </div>}
      {actions.map((action, index) => {
        const open = openId === action.id;
        const protocol = action.compensationProtocol ?? (parent.semantic === 'http' ? 'http' : 'calls');
        const operation = action.label?.trim() ?? '';
        const hasOperation = Boolean(operation && !/^(?:GET|POST|PUT|PATCH|DELETE)$/i.test(operation));
        const callers = participants.filter((option) => option.value === action.source || supportsCompensation(option.value, action.target));
        const targets = participants.filter((option) => option.value === action.target || supportsCompensation(action.source, option.value));
        const fields = (
                <div className="dc-recovery-companion-body">
                  <label className="dc-recovery-field">
                    <span className="dc-recovery-field-label">Name</span>
                    <input
                      ref={nameRef}
                      className="dc-inspector-control dc-recovery-action-name"
                      aria-label="Compensating action name"
                      key={action.compensationName ?? ''}
                      defaultValue={action.compensationName ?? ''}
                      maxLength={LIMITS.maxCompensationNameLength}
                      placeholder="Release reservation"
                      onBlur={(event) => useEditorStore.getState().updateEdgeById(action.id, { compensationName: event.currentTarget.value.trim() || undefined }, 'Name compensating action')}
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key === 'Enter' && !isImeKeyEvent(event)) event.currentTarget.blur();
                      }}
                    />
                  </label>
                  <div className="dc-recovery-field">
                    <span className="dc-recovery-field-label">Operation</span>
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
                      placeholder={protocol === 'grpc' ? 'Service.Method' : 'What it calls'}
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
                  <Tooltip content={{ title: 'Remove', description: 'Take this compensating action and its arrow away.' }}>
                    {(tip) => (
                      <Button variant="ghost" className="dc-recovery-remove" aria-label="Remove compensating action" {...tip} onClick={() => useEditorStore.getState().removeCompensation(action.id)}>
                        <Icon name="trash" size={14} />
                      </Button>
                    )}
                  </Tooltip>
                </div>
                </div>
        );
        // The recovery arrow itself selected: this action is the whole subject — its fields are the
        // panel, under the panel's own header, with nothing to open beside it.
        if (singleAction) {
          return (
            <div className="dc-recovery-single" key={action.id}>
              {fields}
              {action.compensationVisible === false && (
                <button type="button" className="dc-recovery-show-arrow" onClick={() => useEditorStore.getState().setCompensationVisible(action.id, true)}>
                  Show arrow
                </button>
              )}
            </div>
          );
        }
        return (
          <div className="dc-recovery-action" data-open={open ? 'true' : undefined} key={action.id}>
            <div className="dc-recovery-action-heading" data-companion-row={open ? '' : undefined}>
              {/* One row per action, like a menu item whose submenu is the companion: selecting it
                  opens the action's fields beside the panel, selecting it again closes them. */}
              <button
                type="button"
                ref={(element) => {
                  if (element) titleRefs.current.set(action.id, element);
                  else titleRefs.current.delete(action.id);
                }}
                className="dc-recovery-action-title"
                aria-expanded={open}
                aria-controls={companionId}
                onClick={() => {
                  if (open) {
                    setOpenId(null);
                    return;
                  }
                  focusName.current = true;
                  setOpenId(action.id);
                }}
              >
                <span className="dc-recovery-action-symbol" aria-hidden="true">
                  {RECOVERY_GLYPH}
                  {actions.length > 1 && <small>{index + 1}</small>}
                </span>
                <span className="dc-recovery-action-summary">
                  <span className={action.compensationName ? undefined : 'dc-recovery-action-unnamed'}>{action.compensationName || 'Name recovery action'}</span>
                  <span className="dc-recovery-action-operation">{hasOperation ? operation : 'Add an operation'}</span>
                </span>
                <span className="dc-recovery-action-chevron" aria-hidden="true" />
              </button>
              {action.compensationVisible === false && (
                <button type="button" className="dc-recovery-show-arrow" onClick={() => useEditorStore.getState().setCompensationVisible(action.id, true)}>
                  Show arrow
                </button>
              )}
            </div>
            {open && companion && createPortal(
              <div className="dc-recovery-action-fields" role="group" aria-label={`Counteraction${action.compensationName ? `: ${action.compensationName}` : ''}`}>
                <OverlayHeader
                  icon={RECOVERY_GLYPH}
                  title="Counteraction"
                  closeLabel="Collapse compensating action"
                  onClose={() => {
                    setOpenId(null);
                    window.requestAnimationFrame(() => titleRefs.current.get(action.id)?.focus({ preventScroll: true }));
                  }}
                />
                {fields}
              </div>,
              companion.slot,
            )}
          </div>
        );
      })}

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
 * At a collapsed boundary one line can stand for several connectors, and what is edited here is one of them:
 * which, and the way to each of the others. Nothing where the line is one connector's own.
 */
function BehindSection({ edge }: { edge: DraftEdge }) {
  const document = useEditorStore((state) => state.document);
  const line = useEditorStore((state) => lineOf(state, edge.id));
  const behind = new Set(line ? edgesBehind(line) : []);
  if (behind.size < 2) return null;
  // In the diagram's order: the line leads with whichever is picked, and a list that did would move under the hand.
  const all = document.edges.filter((each) => behind.has(each.id));
  return (
    <section className="dc-inspector-section">
      <span className="dc-inspector-section-label">{`One of ${all.length} on this line`}</span>
      <div className="dc-inspector-section-row">
        <InspectorSelect
          value={edge.id}
          ariaLabel={`Connector, one of ${all.length} on this line`}
          options={all.map((each) => ({ value: each.id, label: saidAtCard(document.nodes, each) || 'No caption' }))}
          onChange={(id) => useEditorStore.getState().setSelection({ nodes: [], edges: [id] })}
        />
      </div>
    </section>
  );
}

/**
 * Which topic of a cluster this connector means, for one that ends at a cluster or at a topic in one:
 * the only place that says so where several run along one line, or where the cluster is drawn closed.
 */
function TopicSection({ edge, nodes }: { edge: DraftEdge; nodes: DraftNode[] }) {
  const found = clusterEnd({ nodes }, edge);
  if (!found) return null;
  const { cluster, at, end } = found;
  const label = resourceMadeIn({ nodes }, cluster).text;
  const name = at.id === cluster.id ? 'Whole cluster' : displayNameFor(at).split('\n')[0]!;
  return (
    <section className="dc-inspector-section">
      <span className="dc-inspector-section-label">{label}</span>
      <div className="dc-inspector-section-row">
        <button
          type="button"
          className="dc-inspector-control dc-inspector-select-button dc-edge-inspector-topic"
          aria-haspopup="dialog"
          aria-label={`${label}: ${name}`}
          title={at.id === cluster.id ? undefined : `${name}, in ${displayNameFor(cluster).split('\n')[0]}`}
          onClick={(event) => {
            const { x, y, width, height } = event.currentTarget.getBoundingClientRect();
            useUiStore.getState().setDestinationMenu({ edges: [edge.id], end, at: { x, y, width, height } });
          }}
        >
          <span className="dc-inspector-select-value">{name}</span>
          <span className="dc-inspector-select-chevron" aria-hidden="true" />
        </button>
      </div>
    </section>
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

  const pinned = Boolean(edge.sourceAnchor || edge.targetAnchor);
  const [showEnds, setShowEnds] = useState(pinned);
  if (pinned && !showEnds) setShowEnds(true);
  const detailsOpen = useUiStore((state) => state.connectorMoreOpen);
  const detailsId = useId();
  const evidence = edge.evidence?.length ?? 0;
  const ends = (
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
  );

  return (
    <div className="dc-edge-inspector-panel dc-edge-inspector-expanded">
      <BehindSection edge={edge} />
      <RelationshipGuidance edge={edge} capability={capability} />
      <TopicSection edge={edge} nodes={nodes} />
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

      {/* Only on a connector that copies data: whether a write waits for its copy. A field of its
          own, apart from the kind and the dashed line, and "not said" until someone says. */}
      {copiesData(edge) && (
        <section className="dc-inspector-section">
          <span className="dc-inspector-section-label">Copies</span>
          <div className="dc-inspector-section-row">
            <InspectorSelect
              value={edge.replicationMode ?? ''}
              ariaLabel="Whether a write waits for its copy"
              options={REPLICATION_OPTIONS}
              onChange={(value) => useEditorStore.getState().setEdgeReplicationMode(edge.id, (value || undefined) as ReplicationMode | undefined)}
            />
          </div>
        </section>
      )}

      {/* Only where messages are handed to what processes them: what that hand-off promises. */}
      {handsMessages(edge, sourceNode, targetNode) && (
        <section className="dc-inspector-section">
          <span className="dc-inspector-section-label">Delivery</span>
          <div className="dc-inspector-section-row">
            <InspectorSelect
              value={edge.delivery ?? ''}
              ariaLabel="What this hand-off promises"
              options={DELIVERY_OPTIONS}
              onChange={(value) => useEditorStore.getState().setEdgeDelivery(edge.id, (value || undefined) as DeliveryGuarantee | undefined)}
            />
          </div>
        </section>
      )}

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
                  aria-label="Arrowhead"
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
        {/* How its ends attach — in view while either end is pinned (and from then on, for this
            connector), under Details while both find their own side, as most do. Dragging an end to
            a side pins it there, so the panel is rarely where pinning starts. */}
        {showEnds && ends}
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
                title={accentName(accent)}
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

      {/* What is wanted less often: how the ends attach (while both are automatic), whether this
          connector exists or is proposed, and what it was read from — the same Details a shape's
          editor keeps them under. Open or shut, that stays as the person left it while they edit. */}
      <div className="dc-connector-details">
        <button
          type="button"
          className="dc-connector-details-toggle"
          aria-expanded={detailsOpen}
          aria-controls={detailsId}
          onClick={() => useUiStore.getState().setConnectorMoreOpen(!detailsOpen)}
        >
          <span>Details</span>
          {evidence > 0 && <span className="dc-connector-details-count">{evidence === 1 ? '1 source' : `${evidence} sources`}</span>}
          <span className="dc-inspector-disclosure-chevron" aria-hidden="true" />
        </button>
        {detailsOpen && (
          <div className="dc-connector-details-body" id={detailsId}>
            {!showEnds && ends}
            {/* What exists, or a change someone proposes: a fact about this drawing (`document/proposed.ts`).
                Two named states side by side, the current one pressed — so it reads as a choice, and
                neither word is a command that could be mistaken for a state. */}
            <div className="dc-connector-attachment-mode dc-connector-proposed">
              <span className="dc-inspector-section-label">Status</span>
              <div className="dc-connector-route-picker dc-connector-attachment-picker" role="group" aria-label="Status">
                <button
                  type="button"
                  className="dc-connector-route-option"
                  aria-pressed={!edge.proposed}
                  onClick={() => edge.proposed && useEditorStore.getState().markProposed({ edges: [edge.id] }, false)}
                >
                  Existing
                </button>
                <button
                  type="button"
                  className="dc-connector-route-option"
                  aria-pressed={Boolean(edge.proposed)}
                  onClick={() => !edge.proposed && useEditorStore.getState().markProposed({ edges: [edge.id] }, true)}
                >
                  Proposed
                </button>
              </div>
            </div>
            <SourceEvidenceDetails sources={edge.evidence} />
          </div>
        )}
      </div>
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
