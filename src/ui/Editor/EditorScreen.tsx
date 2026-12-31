// The editor's own stylesheet, loaded with this lazy chunk rather than in the entry: nothing the
// Library, Home or desktop shell draws uses its rules. It still lands after `app.css` (and React
// Flow's base styles), so its overrides keep winning.
import '../../styles/canvas.css';
// The canvas's own pointers: custom properties only, which `canvas.css` asks for by name.
import '../../styles/cursors.css';
// The words of a presentation: only the editor presents, so they ship with it.
import '../../styles/presentation.css';
import { ExampleBanner } from './ExampleBanner';
import { StarterUpdateBanner } from './StarterUpdateBanner';
import { StartersDialog } from '../Gallery/StartersDialog';
import { FlowTraceBar } from './FlowTraceBar';
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { AttachmentPopover } from '../../canvas/AttachmentPopover';
import { PresentationCalloutLayer } from '../../canvas/presentation/PresentationCalloutLayer';
import { AttachmentPeekLayer } from '../../canvas/presentation/AttachmentPeekLayer';
import { Canvas, type CanvasProps } from '../../canvas/Canvas';
import { ContextMenu } from '../../canvas/ContextMenu';
import { EdgeInspectorPopover } from '../../canvas/EdgeInspectorPopover';
import { ElementInspectorPopover } from '../../canvas/ElementInspectorPopover';
import { canvasBounds, canvasCenter } from '../../canvas/canvasFrame';
import { DRAG_THRESHOLD_PX } from '../../canvas/gestureThresholds';
import { slideIntoView } from '../../canvas/keepInView';
import { sameView } from '../../camera/view';
import { cameraNow } from '../../canvas/liveCamera';
import { inkOf } from '../../document/ink';
import { drawnLookup, seenDocument, shownNodes } from '../../document/folding';
import type { DraftNode, DraftViewport } from '../../document/types';
import { fitPadding } from '../../lib/fitPadding';
import { loadFailureNotice } from '../../lib/staleChunk';
import { presetForShortcut, type Preset } from '../../lib/presets';
import { isConvertibleType, type ConvertibleType } from '../../document/convert';
import { nearestInDirection, nextRelationshipNeighbor, type Direction } from '../../canvas/spatialNav';
import { QuickConnectMenu } from '../../canvas/QuickConnectMenu';
import { DestinationMenu } from '../../canvas/DestinationMenu';
import { offerFor, quickConnectItems, type QuickConnectItem } from '../../canvas/quickConnectItems';
import { stepContinuation, type AskInstead } from '../../canvas/stepContinuation';
import { editClassesStage } from '../../commands/classify';
import { contextMenuCommandsFor } from '../../commands/contextMenu';
import { openPointTargetsOf, readSafeMenu, starterCommands } from '../../commands/registry';
import type { Command } from '../../commands/types';
import { useCommandContext } from '../../commands/useCommandContext';
import { chordOf, namedKey } from '../../commands/chords';
import { insertMermaidText, namesOfCopied, pasteHeld } from '../../commands/pasting';
import { looksLikeMermaid } from '../../import/mermaid/sniff';
import { deleteSelected } from '../../commands/deleting';
import { groupSelected } from '../../commands/grouping';
import { turnSelectedInto } from '../../commands/turning';
import { builtInKeyStands, commandForChord, hasChosenKeys, isReleased } from '../../commands/keymap';
import { runCommandById } from '../../commands/run';
import { createNode, defaultSizeFor } from '../../document/factory';
import { goesInside, standsOutside } from '../../document/belonging';
import { technologyStart } from '../../document/technologyKind';
import { DEFAULTS } from '../../document/limits';
import { pathKey } from '../../depth/tree';
import { placeNewShape } from '../../document/companion';
import { boundsOf } from '../../document/operations';
import type { Rect } from '../../edges/routing';
import { isActivatableTarget, isEditableTarget, isImeKeyEvent, isInOwnKeyboardRegion, isTextChord, modalIsOpen, runsOver, takesWords } from '../../lib/isEditableTarget';
import { leaveField } from '../../lib/leaveField';
import { pointInBox } from '../../lib/math';
import { MOD_SYMBOL } from '../../lib/platform';
import { followJunction, junctionKey, type JunctionKeyAction } from '../../commands/junctions';
import { drawingKey, lookInsideFrom, placeInHandAtCentre } from '../../commands/appearances';
import { JunctionPeek } from '../../canvas/JunctionPeek';
import { JunctionPlacing, JunctionTrail } from './JunctionTrail';
import { CameFrom } from './CameFrom';
import { usePendingFocus } from './usePendingFocus';
import { sourceDropOf, takeSourceDrop } from './sourceDrop';
import { handleSequenceKey } from '../../canvas/sequence/sequenceKeys';
import { dimensionShown, hideClasses } from '../../store/classView';
import { presetInput } from '../../store/presetInput';
import { onSettle } from '../../store/settle';
import { sequenceActions, sequenceSeatAt } from '../../store/sequenceActions';
import { isLinkable } from '../../document/sequenceLinks';
import { displayNameFor as nameOfShape } from '../../document/factory';
import type { SeqParticipant } from '../../document/types';
import { centerOf } from '../../lib/math';
import { logDiagnostic } from '../../lib/diagnostics';
import { CUT_SHORT, flowFitViewNodes, hasSomethingToFit, lensFlow, roomFor, useEditorStore, viewLevel } from '../../store/editorStore';
import { pointer, pointerFlow, useUiStore, viewingIn, type ContextMenuTarget } from '../../store/uiStore';
import { authoringNow } from '../../store/authoring';
import { installExperience } from '../../commands/experience';
import { useCollabStore } from '../../store/collabStore';
import { END_MESSAGES } from '../collab/collabCopy';
import { PresenceDock } from '../collab/PresenceDock';
import { keepCollaborativeCopy } from '../collab/guestCopy';
import { SessionEnded } from '../collab/SessionEnded';
import type { DocumentSession } from '../../store/useDocumentSession';
import { isWalkId, WALK_OF_DIAGRAM, WALK_OF_SELECTION, walkOfDiagram, walkOfSelection, walkToPresent } from '../../presentation/walk';
import { useFlowPlayback } from '../../presentation/useFlowPlayback';
import { buildUpOf, pickable } from '../../presentation/buildUp';
import { presentationScope, revealIn } from '../../presentation/presentationAttachments';
import { useThemeValue } from '../../theme/useTheme';
import { backOut, lookInside, shapeLeft } from '../../commands/depthNavigation';
import { OpenPointsPanel } from './OpenPointsPanel';
import { ChecksPanel } from './ChecksPanel';
import { OutlinePanel } from './OutlinePanel';
import { StylePanel } from './StylePanel';
import { useEditorDress } from '../../canvas/useEditorDress';
import { createNudgeCoalescer } from './nudgeCoalescer';
import { focusPlacedByPointer, watchFocusOrigin } from './focusOrigin';
import { useSelectionAnnouncements } from './useSelectionAnnouncements';
import { OpenPointPopover } from '../../canvas/OpenPointPopover';
import { DepthAnnouncer, DepthStack } from './DepthStack';
import { DepthTransition } from './DepthTransition';
import { EmptyState } from './EmptyState';
import { FlowBar } from './FlowBar';
import { FlowPanel } from './FlowPanel';
import { Viewer } from './Viewer';
import { FocusIndicator } from './FocusIndicator';
import { TidyBar } from './TidyBar';
import { ComposeBar } from './ComposeBar';
import { ArrangeBar } from './ArrangeBar';
import { Timeline } from './history/Timeline';
import { useEvolutionStore } from '../../store/evolution/evolutionStore';
import { LayoutBusyBar } from './LayoutBusyBar';
import { FlowLensIndicator } from './FlowLensIndicator';
import { importSeveral } from '../common/importFiles';
import { dragCarriesImport, importDroppedFile } from './importIntoEditor';
import { CommandPalette } from './CommandPalette';
import { ContinuationAnnouncer } from './ContinuationAnnouncer';
import { Inspector } from './Inspector';
import { StatusBar } from './StatusBar';
import { presentable } from '../../presentation/presentable';
import { Toolbar } from './Toolbar';
import { useSaveKey } from './useSaveKey';
import { Button } from '../common/Button';
import { ClipboardPermissionDialog } from '../common/ClipboardPermissionDialog';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { PanelBoundary } from '../common/PanelBoundary';
import { retryableLazy } from '../common/retryableLazy';
import { leaveIfEntered } from '../../lib/fullscreen';
import { motionMs } from '../../lib/motion';
import { CAMERA_MS } from '../../camera/moves';
import { returnHome } from '../../host/hostInfo';
import { APP_TITLE } from '../../product';

// Export (its panels, previews, and exporters) is a sizeable slice of the editor that most sessions
// never open — fetched the first time it is, then kept mounted so its in-session choices survive.
const CollaborateChunk = retryableLazy(() => import('../collab/CollaborateDialog').then((module) => ({ default: module.CollaborateDialog })));
const ExportDialogChunk = retryableLazy(() => import('./ExportDialog').then((module) => ({ default: module.ExportDialog })));
// Proposal review is desktop-only (an AI agent's own feature); `__DESKTOP__` drops it from the web
// build entirely, the same way `App.tsx` gates every other desktop-only chunk.
// Connected sources: the panel, its preview bar and everything they read with, loaded the first time
// the panel is opened. A diagram that never connects a source never loads any of it.
const SourcesChunk = retryableLazy(() => import('./sources').then((module) => ({ default: module.SourcesSurface })));
/** Reviewing what a connected source reads differently: loaded the first time a review opens. */
const LivingChunk = retryableLazy(() => import('./living').then((module) => ({ default: module.ReviewSurface })));
/** The legend of a classification on show: loaded the first time one is. */
const ClassLegendChunk = retryableLazy(() => import('./ClassLegend').then((module) => ({ default: module.ClassLegend })));
const EvidenceLensChunk = retryableLazy(() => import('./living/EvidenceLens').then((module) => ({ default: module.EvidenceLens })));
const ProposalPanelChunk = __DESKTOP__ ? retryableLazy(() => import('../../desktop/ui/ProposalPanel').then((module) => ({ default: module.ProposalPanel }))) : null;

/**
 * What a ⌘C/⌘X keydown just copied, for the browser's copy event that follows it to write — see
 * `onCopyOrCut`. Cleared as soon as that event reads it; a keystroke whose event never comes (Safari
 * with nothing selected) leaves it to be overwritten by the next one.
 */
let keyedClipboardText: string | null = null;

/** Whether keyboard focus is on the canvas itself (or nowhere in particular) rather than on a
 *  control around it — the only place a bare Tab may mean "accept the suggestion". */
function focusIsOnCanvas(): boolean {
  const active = document.activeElement;
  if (!active || active === document.body) return true;
  // `.dc-canvas` (not `.react-flow`) is the check now that it — not any individual node/edge —
  // is the canvas's one real Tab stop; `.react-flow` is always a descendant of it, so this still
  // covers anything inside React Flow's own tree too, not just the wrapper itself.
  return active.closest('.dc-canvas, .dc-ghost') !== null;
}

/** Shapes that open ready to be typed into when they are made — see `createAt`. A Junction has no text. */
function hasNameToType(type: DraftNode['type']): boolean {
  // Nor is a sequence named first: what it wants first is someone to take part.
  return type !== 'ellipse' && type !== 'sequence';
}

/** Focus sits on a control that was reached from the keyboard, not by a click. Asked of how focus
 *  arrived (`focusOrigin.ts`), not of `:focus-visible`: Chromium turns that on for whatever has focus
 *  the moment a key goes down, before this page hears the key. */
function keyboardFocusIsOnControl(): boolean {
  const active = document.activeElement;
  if (!active || active === document.body) return false;
  return !focusPlacedByPointer(active);
}

/** The editor as the app shell mounts it: React Flow's provider travels with the editor's own
 *  chunk, so the Library never loads React Flow at all. */
export function EditorRoute({ session }: { session: DocumentSession }) {
  // Before the editor's first render, not after it: what is on screen follows the window, the
  // person and their access from here on (`commands/experience.ts`), so a diagram opened in a
  // window too small to edit in is the viewer from its first frame and is never the editor first.
  // Idempotent, and for the life of the app.
  useState(installExperience);
  return (
    <ReactFlowProvider>
      <EditorScreen session={session} />
    </ReactFlowProvider>
  );
}

function EditorScreen({ session }: { session: DocumentSession }) {
  const walkingOutage = useEditorStore((state) => state.outage.active);
  const tracing = useUiStore((state) => state.flowTrace !== null);
  const title = useEditorStore((state) => state.document.metadata.title);
  const mode = useEditorStore((state) => state.mode);
  const rename = useEditorStore((state) => state.rename);
  const setMode = useEditorStore((state) => state.setMode);

  // Several open canvases (tabs, history, a screen reader's page title) can be told apart.
  useEffect(() => {
    document.title = `${title} — ${APP_TITLE}`;
    return () => {
      document.title = APP_TITLE;
    };
  }, [title]);

  const armed = useUiStore((state) => state.armed);
  const arm = useUiStore((state) => state.arm);
  // Shared diagrams use the dedicated reader; the store also refuses document edits throughout.
  const readOnly = useUiStore((state) => state.readOnly);
  // The viewer is on screen (`viewingIn`): the diagram is read, for whichever reason. The
  // canvas below is the same mounted one either way; only the chrome around it differs.
  const viewing = useUiStore(viewingIn);
  const setExportOpen = useUiStore((state) => state.setExportOpen);
  const setShortcutsOpen = useUiStore((state) => state.setShortcutsOpen);
  const collabOpen = useUiStore((state) => state.collabOpen);
  const collabStatus = useCollabStore((state) => state.status);
  const collabGuest = useCollabStore((state) => state.role === 'guest');
  // While they follow a presenter, the playback on this canvas is the presenter's (`useFollowPresenter`).
  const collabFollowing = useCollabStore((state) => state.role === 'guest' && state.following);
  const collabEnd = useCollabStore((state) => state.endReason);
  // The session ended on this collaborator (not left on purpose): the copy on screen is nobody's
  // file now, so the canvas closes behind a card rather than staying there to fiddle with.
  const sessionOver = collabGuest && collabStatus === 'ended' && collabEnd !== null && readOnly?.collaborative === true;
  const onCollabFailed = useCallback((error: Error, componentStack: string) => {
    logDiagnostic(error, { operation: 'collab-panel' }, componentStack);
    CollaborateChunk.reset();
    const ui = useUiStore.getState();
    ui.setCollabOpen(false);
    const notice = loadFailureNotice(error, 'Collaborate couldn’t open. Check your connection and try again.');
    ui.notify(notice.message, 'error', notice.action);
  }, []);
  const exportOpen = useUiStore((state) => state.exportOpen);
  const [exportMounted, setExportMounted] = useState(exportOpen);
  if (exportOpen && !exportMounted) setExportMounted(true);
  // A panel that fails to load (or to render) closes with a toast rather than taking the editor down
  // with it — and unmounts, so the next open tries a fresh import.
  const onExportFailed = useCallback((error: Error, componentStack: string) => {
    logDiagnostic(error, { operation: 'export-panel' }, componentStack);
    ExportDialogChunk.reset();
    setExportMounted(false);
    const ui = useUiStore.getState();
    ui.setExportOpen(false);
    // Otherwise a later plain ⌘⇧E would open still forced to "Selection only".
    ui.requestExportSelection(false);
    const notice = loadFailureNotice(error, 'Export couldn’t open. Check your connection and try again.');
    ui.notify(notice.message, 'error', notice.action);
  }, []);
  // Mounted for the diagram the panel was opened on, and kept while that one is open, so a preview
  // outlives the panel being closed; another diagram starts with nothing of it mounted.
  const sourcesOpen = useUiStore((state) => state.sourcesPanelOpen);
  const reviewingSources = useUiStore((state) => state.livingReview !== null);
  const evidenceLens = useUiStore((state) => state.sourceLens !== null);
  const classView = useUiStore((state) => state.classView);
  const classesShown = useEditorStore((state) => classView !== null && dimensionShown(state, classView) !== undefined);
  // Living Architecture listens while the editor is up: it reads connected sources on its own and
  // changes nothing in a diagram (`store/living/runs.ts`).
  // Loaded after the editor: its reading of sources is no part of what the canvas needs to draw.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let live = true;
    void import('../../store/living/runs').then((living) => {
      if (live) stop = living.installLiving();
    });
    return () => {
      live = false;
      stop?.();
    };
  }, []);
  const sourcesDocumentId = useEditorStore((state) => state.document.metadata.id);
  const [sourcesMountedFor, setSourcesMountedFor] = useState<string | null>(null);
  if (sourcesOpen && sourcesMountedFor !== sourcesDocumentId) setSourcesMountedFor(sourcesDocumentId);
  const onSourcesFailed = useCallback((error: Error, componentStack: string) => {
    logDiagnostic(error, { operation: 'sources-panel' }, componentStack);
    SourcesChunk.reset();
    setSourcesMountedFor(null);
    const ui = useUiStore.getState();
    ui.setSourcesPanelOpen(false);
    ui.setSourcePreview(null);
    const notice = loadFailureNotice(error, 'Sources couldn’t open. Check your connection and try again.');
    ui.notify(notice.message, 'error', notice.action);
  }, []);
  const quickConnect = useUiStore((state) => state.quickConnect);
  const setQuickConnect = useUiStore((state) => state.setQuickConnect);
  const reconnecting = useUiStore((state) => state.reconnectDragActive);
  const contextMenu = useUiStore((state) => state.contextMenu);
  const openPointPopoverOpen = useUiStore((state) => state.openPointPopover !== null);
  const setContextMenu = useUiStore((state) => state.setContextMenu);
  // Memoized so `QuickConnectMenu`/`ContextMenu`'s own listener-cleanup effects (keyed on
  // `onDismiss`) don't tear down and re-register on every unrelated `EditorScreen` re-render
  // while the menu is open — a fresh inline arrow here would give them a new identity every time.
  const setContinuation = useUiStore((state) => state.setContinuation);
  const dismissQuickConnect = useCallback(() => {
    setQuickConnect(null);
    // The menu owned that preview; it goes with the menu.
    if (useUiStore.getState().continuation?.trigger === 'drop') setContinuation(null);
  }, [setQuickConnect, setContinuation]);
  const dismissContextMenu = useCallback(() => setContextMenu(null), [setContextMenu]);
  // Reactive only so an open menu's own contents stay correct if the world changes underneath it
  // (e.g. an undo from elsewhere) — read live via `getState()` inside `buildContext`/
  // `contextMenuCommandsFor` otherwise, same split `CommandPalette.tsx` uses. Subscribed only while
  // a menu is actually open: otherwise every commit would re-render the whole editor.
  const menuOpen = quickConnect !== null || contextMenu !== null;
  const selection = useEditorStore((state) => (menuOpen ? state.selection : null));
  const editorDocument = useEditorStore((state) => (menuOpen ? state.document : null));

  const theme = useThemeValue();
  const playback = useFlowPlayback({ reader: viewing });
  const { getViewport, setViewport, screenToFlowPosition, flowToScreenPosition } = useReactFlow();

  // Bumped to force a clean remount of the boundary + Canvas below, e.g. from
  // the "Reload canvas" recovery action — a fresh `key` discards whatever
  // local component state the crashed instance was carrying.
  const [canvasInstanceKey, setCanvasInstanceKey] = useState(0);

  /**
   * Puts the picked shape on the canvas: at a point, at its own size, exactly in `box` when it was
   * drawn by dragging, or in the Boundary `into`, where the next thing in it goes. `parentId` is the
   * Boundary one at a point joins where the point alone does not say (`placeNewShape`).
   */
  const createAt = useCallback(
    (preset: Preset, position: { x: number; y: number }, autoEdit = true, { spliceEdgeId, box, into, parentId }: { spliceEdgeId?: string; box?: Rect; into?: string; parentId?: string } = {}) => {
      // A piece of architecture put down on a sequence joins it: a participant of that kind, where
      // the pointer is. The same whichever way it was put
      // down — a tool from the toolbar, a key over the canvas, the palette, the right-click menu.
      // (`position` is the corner of a default shape centred on the point: see below.)
      if (!spliceEdgeId && !into && isLinkable({ type: preset.type })) {
        const seat = sequenceSeatAt({ x: position.x + 88, y: position.y + 34 });
        if (seat) {
          const started = preset.technology ? technologyStart(preset.type, preset.technology) : {};
          const is = { type: preset.type, ...preset.start, ...started } as Omit<SeqParticipant, 'id' | 'name'>;
          const name = preset.technology ?? preset.text ?? nameOfShape({ ...is, text: undefined });
          sequenceActions.addParticipant(seat.nodeId, { ...is, name }, seat.index);
          arm(null);
          return null;
        }
      }
      // Refused past the node cap, with a toast — the store's `addNode` itself stays unconditional.
      if (!roomFor(1, 0)) return null;
      // Asking for a shape puts the Pencil down: kept, the next press on that shape drew over it.
      if (useUiStore.getState().pencil) useUiStore.getState().setPencil(null);
      const input = presetInput(preset, theme);
      const natural = defaultSizeFor(preset.type, input.serviceKind ?? input.componentKind);
      // Every caller hands the top-left a default 176×68 shape centred on the point would have
      // (`point - 88,34`); centred by its own size instead, a Junction lands under the cursor rather
      // than beside it, and a Boundary or code card doesn't hang off below and to the right.
      const at = box ?? {
        x: Math.round(position.x + 88 - (input.width ?? natural.width) / 2),
        y: Math.round(position.y + 34 - (input.height ?? natural.height) / 2),
      };
      // Placed onto a connector: made and put into its middle as one undo step.
      const editor = useEditorStore.getState();
      const startSequence = autoEdit && preset.type === 'sequence';
      if (startSequence) editor.beginInteraction('Add sequence');
      if (spliceEdgeId) editor.beginInteraction('Insert into connector');
      if (preset.holds) editor.beginInteraction(`Add ${preset.label}`);
      const node = (into && editor.addInside(into, input, `Add ${preset.label}`)) || editor.addNode({ ...input, ...at, ...(parentId ? { parentId } : {}) });
      // A messaging cluster arrives with its first topic, and it is the topic that gets named: the
      // cluster goes by its product already. One step to undo, the two of them.
      const held = preset.holds ? editor.addInside(node.id, { type: preset.holds.type, text: preset.holds.text, ...preset.holds.start }, `Add ${preset.label}`) : null;
      if (preset.holds) useEditorStore.getState().endInteraction(`Add ${preset.label}`);
      if (spliceEdgeId) {
        editor.spliceIntoEdge(node.id, spliceEdgeId);
        useEditorStore.getState().endInteraction('Insert into connector');
      }
      arm(null);
      // Whatever made it — a key, the palette, the double-click picker, a click with a tool armed —
      // a new shape opens ready to name, its placeholder selected so typing replaces it. "Service"
      // is a placeholder, not a name: nobody wants a diagram of boxes called Service, and making
      // every shape take an extra Enter before it could be named was the slowest step in drawing
      // one. Escape or a click away keeps the placeholder. A code card (it arrives with sample code
      // to edit, not a name) and a junction (an `ellipse`, nothing to name) are left as they are.
      const named = held ?? node;
      if (autoEdit && hasNameToType(named.type)) useUiStore.getState().requestEdit(named.id);
      if (startSequence) {
        sequenceActions.addDefaultParticipant(node.id);
        useUiStore.getState().setSequenceFocus(null);
        editor.endInteraction('Add sequence');
      }
      return named;
    },
    [arm, theme],
  );

  /**
   * The picker's rows for the current Quick Connect state — the engine's suggestions for the
   * source node first, then the standing presets. Recomputed only when the menu opens or the
   * document changes underneath it (same reasoning as `contextMenuEntries` below). The ranking
   * hint is read as the menu opens: it only changes on an accept, which closes the menu.
   */
  const quickConnectRows = useMemo(
    () =>
      quickConnect && editorDocument
        ? quickConnectItems(editorDocument, quickConnect, useUiStore.getState().continuationRecent, viewLevel(useEditorStore.getState()))
        : [],
    [quickConnect, editorDocument],
  );

  /**
   * Where the drop ghost sits on screen, so the menu can stand clear of it. Sized to the largest
   * default box any row previews (a Service), centred on the drop point, and measured once when
   * the menu opens — the menu itself is screen-fixed, so its anchor must be too.
   */
  const quickConnectAnchorRect = useMemo(() => {
    if (quickConnect?.asked && quickConnect.source) {
      // Asked with `]`: there is no drop point to centre on. Stand clear of the shape and of where
      // the first row's preview lands beside it — the one the menu opens highlighting — so the menu
      // never covers the very thing it is previewing.
      const doc = useEditorStore.getState().document;
      const node = doc.nodes.find((n) => n.id === quickConnect.source);
      if (!node) return undefined;
      const first = quickConnectRows[0];
      const preview = first ? offerFor(doc, quickConnect, first) : undefined;
      const rects = [node, ...(preview?.nodes ?? [])];
      const left = Math.min(...rects.map((r) => r.x));
      const top = Math.min(...rects.map((r) => r.y));
      const topLeft = flowToScreenPosition({ x: left, y: top });
      const bottomRight = flowToScreenPosition({
        x: Math.max(...rects.map((r) => r.x + r.width)),
        y: Math.max(...rects.map((r) => r.y + r.height)),
      });
      return { x: topLeft.x, y: topLeft.y, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y };
    }
    if (!quickConnect?.center) return undefined;
    const { center } = quickConnect;
    // The first row's shape too, where it was moved off a neighbour the drop would have covered: the
    // menu stands clear of where the ghost really is, not only of where it was aimed.
    const first = quickConnect.source ? quickConnectRows[0] : undefined;
    const moved = first ? offerFor(useEditorStore.getState().document, quickConnect, first)?.nodes[0] : undefined;
    const box = { x: center.x - DEFAULTS.nodeWidth / 2, y: center.y - DEFAULTS.nodeHeight / 2, width: DEFAULTS.nodeWidth, height: DEFAULTS.nodeHeight };
    const left = Math.min(box.x, moved?.x ?? box.x);
    const top = Math.min(box.y, moved?.y ?? box.y);
    const topLeft = flowToScreenPosition({ x: left, y: top });
    const bottomRight = flowToScreenPosition({
      x: Math.max(box.x + box.width, moved ? moved.x + moved.width : -Infinity),
      y: Math.max(box.y + box.height, moved ? moved.y + moved.height : -Infinity),
    });
    return { x: topLeft.x, y: topLeft.y, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y };
    // Measured once per menu: `quickConnect` identity is the open/close signal.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [quickConnect, quickConnectRows]);

  /** The row under the highlight becomes the ghost on the canvas — a preview, not a creation. */
  const onQuickConnectHighlight = useCallback(
    (item: QuickConnectItem) => {
      if (!quickConnect?.source) return;
      const offer = offerFor(useEditorStore.getState().document, quickConnect, item);
      setContinuation(offer ?? null);
    },
    [quickConnect, setContinuation],
  );

  /**
   * Creates the chosen row at the Quick Connect drop point. With a `source` (a connector dropped
   * on empty canvas) the new node is wired to it through the very same materialized offer the
   * ghost was drawn from — one undoable step, matrix-inferred semantics, no second opinion.
   * Without one (a plain double-click-to-create) it is simply created at `flowPosition`.
   */
  const onQuickConnectSelect = useCallback(
    (item: QuickConnectItem) => {
      if (!quickConnect) return;
      if (!quickConnect.source) {
        if (item.kind === 'preset') createAt(item.preset, quickConnect.flowPosition);
        setQuickConnect(null);
        return;
      }
      const offer = offerFor(useEditorStore.getState().document, quickConnect, item);
      if (offer) {
        useEditorStore.getState().acceptContinuation(offer);
        // Picked from the menu, like any other creation — named next (see `createAt`).
        const made = offer.nodes[0];
        if (made && hasNameToType(made.type)) useUiStore.getState().requestEdit(made.id);
      }
      setContinuation(null);
      setQuickConnect(null);
    },
    [createAt, quickConnect, setContinuation, setQuickConnect],
  );

  /**
   * Places a new element under the cursor, near the current selection, or in the middle of the
   * view, in that order, and beside whatever already sits there (`placeNewShape`). The selection
   * tier exists for a keyboard-only sequence with no mouse movement between creations (⌘K "Add X", "Add Y", "Add Z" with nothing in between to move
   * `pointer`): without it, every one of those lands on the exact same viewport-center point and
   * stacks perfectly on top of the last, since `pointer.known` never becomes true. Reusing
   * `placeNear` — the same collision-avoiding companion search Intent Continuation and
   * drag-to-attach's "detach" already use — means a keyboard-created run of elements fans out
   * sensibly instead, the same way related elements already do everywhere else in the app.
   *
   * A pointer that has not moved since it said where the last shape goes says nothing about this
   * one: a run of keys goes each beside the one before. By then the view may have slid under it to
   * show the last one. A view the person has moved since is another matter: what is under the pointer
   * now is what they brought there.
   *
   * A Boundary is there to be put into, so with one selected and nothing pointed at, what is added
   * goes in it (`goesInside`), as its own **Add subnet** would put it. A Boundary does so with the
   * pointer over the selected one too: it is far too big to stand under a pointer, and a cluster put
   * down in the middle of a subnet lay across its edges.
   */
  const pointedAt = useRef<{ x: number; y: number; view: DraftViewport | undefined } | null>(null);
  const createAtPointer = useCallback(
    (preset: Preset) => {
      const state = useEditorStore.getState();
      const { nodes: selectedNodes } = state.selection;
      const host = selectedNodes.length === 1 ? state.document.nodes.find((n) => n.id === selectedNodes[0]) : undefined;
      // As it will be drawn: a Load Balancer is not the size of a Service, nor is its anchor where a
      // Service's is.
      const shape = createNode({ ...presetInput(preset, theme), x: 0, y: 0 });
      // Under the pointer, near the selection or in the middle of the view, and never on top of a
      // shape already there (`placeNewShape`).
      const last = pointedAt.current;
      const view = cameraNow()?.camera;
      const unmoved = last?.view && view && sameView(last.view, view) && Math.hypot(pointer.screenX - last.x, pointer.screenY - last.y) <= DRAG_THRESHOLD_PX;
      const over = pointer.known ? pointerFlow() : undefined;
      const inHost = over && host ? pointInBox(over, host) : false;
      const into = host && goesInside(state.document, shape, host) && (!over || (shape.type === 'group' ? unmoved || inHost : unmoved && !inHost)) ? host.id : undefined;
      const pointed = pointer.known && !(unmoved && host && (host.type !== 'group' || standsOutside(shape)));
      const spot = placeNewShape(state.document, shape, {
        pointer: pointed ? over : undefined,
        host,
        middle: screenToFlowPosition(canvasCenter()),
      });
      // That is a top-left for the real size; `createAt` takes the default-centred one.
      const position = { x: spot.x - 88 + shape.width / 2, y: spot.y - 34 + shape.height / 2 };
      // Both of this function's own call sites (the bare-letter shortcut, the palette's "Add
      // <type>") are keyboard/command-driven, never a mouse gesture — so unlike `createAt` itself,
      // this one always opens the new element ready to name.
      const made = createAt(preset, position, true, { into, parentId: spot.parentId });
      // Opening its name brings a shape into view (`useNamedInView`); one with no name to type is
      // brought into view here.
      if (made && !hasNameToType(made.type)) slideIntoView(made, setViewport);
      if (pointer.known) pointedAt.current = { x: pointer.screenX, y: pointer.screenY, view: cameraNow()?.camera };
      return made;
    },
    [createAt, screenToFlowPosition, setViewport, theme],
  );

  // The one way to start presenting — the toolbar's Present button, the ⌘Enter chord, the palette
  // and the Flows panel all come through here, so "Present" means the same thing wherever it is
  // pressed: start the flow, frame it, and remember where the editing was left.
  //
  // With a `flowId`, that flow. Without one, a selection that makes a story is walked
  // (`presentation/walk.ts`); else whatever `start()` decides (the active flow, the one playable
  // flow, else the picker); and a diagram with no flows at all is walked in arrow order, so the
  // first Present anyone presses has something to step through.
  const onPresent = useCallback(
    (requested?: string, sequenceNodeId?: string) => {
      // Every consumer types this as `() => void`, so nothing stops a `onClick={onPresent}` from
      // handing it a click event as the flow id — truthy, and the presentation would then start on
      // a flow that doesn't exist and silently do nothing. Cheap to make impossible.
      const flowId = typeof requested === 'string' ? requested : undefined;
      // The camera has to be read before the fit below moves it. React Flow owns it, not the
      // store, which is why it is handed over rather than picked up there.
      // Read before `setMode`, which puts the selection away for the length of the presentation.
      const editing = useEditorStore.getState();
      // Nothing drawn in this room is nothing to present (`presentation/presentable.ts`). The toolbar
      // hides Present then and the palette leaves it out; ⌘Enter and the Flows panel end here too.
      if (editing.mode === 'edit' && !presentable(editing.document)) return;
      // A walk can be asked for by name too (the toolbar's menu, the palette), whatever flows exist.
      const named = isWalkId(flowId);
      const walk =
        editing.mode !== 'edit'
          ? null
          : flowId === WALK_OF_DIAGRAM
            ? walkOfDiagram(editing.document)
            : flowId === WALK_OF_SELECTION
              ? walkOfSelection(editing.document, editing.selection)
              : flowId
                ? null
                : walkToPresent(editing.document, editing.selection, playback.canStart);
      setMode('present', getViewport());
      // An outage walk on screen is what is being presented: it stays as it is, where it is, and
      // no flow starts under it. A flow asked for by name is asked for, and puts the walk away.
      if (editing.mode === 'edit' && editing.outage.active && !flowId) return;
      if (flowId && !named) playback.pickFlow(flowId, sequenceNodeId);
      else if (walk) playback.startWalk(walk.flow);
      else if (playback.canStart) playback.start();
      // A flow that started has framed its own opening (`useFlowPlayback`'s directed camera). Only
      // with none chosen — the picker, or nothing to present — is the whole room shown, by the same
      // rule an opening is: everything drawn in it, in the middle of what the control bar leaves.
      if (useEditorStore.getState().flowPlayback.flowId) return;
      playback.showRoom();
    },
    [playback, getViewport, setMode],
  );

  // "Present the example", asked for from What's New: the example opens like any diagram, and then
  // presents its walkthrough once. Owed to that one diagram (`uiStore.exampleWalkthrough`) and
  // cleared as it starts, so nothing presents itself later. The viewer reads it its own way.
  const walkthroughOwed = useUiStore((state) => state.exampleWalkthrough);
  useEffect(() => {
    if (!walkthroughOwed || viewing) return;
    const frame = requestAnimationFrame(() => {
      const editing = useEditorStore.getState();
      if (editing.document.metadata.id !== walkthroughOwed || editing.mode !== 'edit') return;
      useUiStore.setState({ exampleWalkthrough: null });
      const flowId = editing.document.flows[0]?.id;
      if (flowId) onPresent(flowId);
    });
    return () => cancelAnimationFrame(frame);
  }, [walkthroughOwed, viewing, onPresent]);

  // Coming back out. The selection is restored by the store (`setMode` is the one door every exit
  // goes through); the camera can only be restored here, because React Flow owns it. Keyed on the
  // transition rather than on any one exit path, so all six of them — Escape, ⌘Enter, the bar's
  // Exit, the corner control, the palette, opening another document — get it for free. The camera
  // is remembered with the room and document it belongs to: after ⌘↓/⌘↑ while presenting, or an
  // exit by opening another document, it would frame a different canvas, so it is dropped instead.
  const presentedFrom = useRef<{ viewport: DraftViewport; documentId: string; roomKey: string } | null>(null);
  useEffect(() => {
    const state = useEditorStore.getState();
    if (mode === 'present') {
      const viewport = state.editReturn?.viewport ?? null;
      presentedFrom.current = viewport ? { viewport, documentId: state.document.metadata.id, roomKey: pathKey(state.path) } : null;
      return;
    }
    // The screen, given back if presenting took it: a fullscreen someone chose themselves stays.
    void leaveIfEntered();
    const going = presentedFrom.current;
    presentedFrom.current = null;
    if (!going || going.documentId !== state.document.metadata.id || going.roomKey !== pathKey(state.path)) return;
    // Nothing fights this: playback has stopped by the time the mode flips, so no step focus is
    // in flight to animate over the top of it.
    void setViewport(going.viewport, { duration: motionMs(CAMERA_MS.nudge) });
  }, [mode, setViewport]);

  // Filled in below, once the command context exists: the keyboard is wired before it.
  const junctionKeys = useRef<(action: JunctionKeyAction) => boolean>(() => false);
  const drawingKeys = useRef<DrawingKeys>({ inside: (id) => void lookInside(id), place: () => false });
  const runChosenKey = useRef<(commandId: string) => void>(() => {});
  useKeyboard({ createAtPointer, onPresent, playback, junctionKeys, drawingKeys, runChosenKey });
  useSaveKey(session.retrySave, session.durable);
  useSelectionAnnouncements();

  // A file or flowchart text dropped onto the canvas. The browser's default for a dropped file is
  // to navigate away from the editor — and lose the diagram's unsaved edits — so `dragover` is
  // claimed for anything the canvas can take and nothing else. A drop onto a text field (a note
  // being edited) is that field's.
  useEffect(() => {
    const onDragOver = (event: DragEvent) => {
      if (isEditableTarget(event.target) || !dragCarriesImport(event.dataTransfer)) return;
      event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      if (isEditableTarget(event.target) || !dragCarriesImport(event.dataTransfer)) return;
      event.preventDefault();
      // Nothing is brought in while the diagram is presented or read (`store/authoring.ts`).
      if (modalIsOpen() || !authoringNow()) return;
      // A folder of source or a discovery snapshot connects a source (`sourceDrop.ts`); a `.json`
      // that turns out to be neither comes back here as the file import it always was.
      const source = sourceDropOf(event.dataTransfer);
      if (source) {
        void takeSourceDrop(source, (file) => void importDroppedFile(file, session));
        return;
      }
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files[0]) {
        // One is a diagram to look at; several are filed, and the diagram being drawn stays.
        void (files.length === 1 ? importDroppedFile(files[0], session) : importSeveral(files, session));
        return;
      }
      const text = event.dataTransfer?.getData('text/plain');
      if (text && looksLikeMermaid(text)) void insertMermaidText(text);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [session]);

  const buildCommandContext = useCommandContext({ createAt, createAtPointer, playback, onPresent });
  // A search result in another diagram lands here once that diagram is on screen.
  usePendingFocus(buildCommandContext);
  useEffect(() => {
    // G follows a linked Junction first; on a part drawn in more than one view it goes to where
    // else that part is. Back and forward along the trail are the same keys for both.
    junctionKeys.current = (action) => {
      const ctx = buildCommandContext();
      return junctionKey(ctx, action) || (action === 'follow' && drawingKey(ctx));
    };
    // ⌘↓ on a drawing whose thing is detailed in another of its drawings goes there by the trail,
    // so Back returns; on any other shape it steps in as ever. Enter, with a part in hand, puts it
    // down in the middle of the view (`commands/appearances.ts`).
    drawingKeys.current = {
      inside: (id) => void lookInsideFrom(buildCommandContext(), id),
      place: () => placeInHandAtCentre(buildCommandContext()),
    };
    // A key the person gave a command runs it as ⌘K would, out of what applies right now.
    runChosenKey.current = (commandId) => void runCommandById(buildCommandContext(), commandId);
  }, [buildCommandContext]);

  // The empty canvas's starter row runs the palette's own command rather than calling the store
  // itself, so the two entry points can never drift apart — the same discipline the right-click
  // menu follows (`commands/contextMenu.ts`).
  const addStarter = useCallback(
    (id: string) => {
      const command = starterCommands().find((entry) => entry.id === `starter-${id}`);
      command?.run(buildCommandContext());
    },
    [buildCommandContext],
  );

  const contextMenuEntries = useMemo(() => {
    if (!contextMenu) return [];
    const ctx = buildCommandContext();
    const entries = contextMenuCommandsFor(ctx, contextMenu.target, contextMenu.flowPosition);
    // A shared diagram keeps only what leaves the document as it is — the palette's same allowlist,
    // applied to the finished menu so the pane's "Add here" grid and every edit row go with it.
    return ctx.ui.readOnly ? readSafeMenu(entries) : entries;
    // `selection`/`editorDocument` aren't read directly here — they're what make this recompute
    // when the thing the menu is showing changes underneath it (see the effect right below).
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [contextMenu, buildCommandContext, selection, editorDocument]);

  // A target that stops resolving (its node/edge got deleted, or a multi-selection collapsed below
  // 2 members) makes its command list come back empty — closing then, rather than the menu itself
  // re-validating its own target, keeps all of "does this still make sense" in one place.
  useEffect(() => {
    if (contextMenu && contextMenuEntries.length === 0) setContextMenu(null);
  }, [contextMenu, contextMenuEntries, setContextMenu]);

  const runContextMenuCommand = useCallback(
    (command: Command) => {
      const ctx = buildCommandContext();
      setContextMenu(null);
      try {
        command.run(ctx);
      } catch (error) {
        ctx.ui.notify(error instanceof Error ? error.message : 'That command failed.', 'error');
      }
    },
    [buildCommandContext, setContextMenu],
  );

  const presenting = mode === 'present';
  // Where the viewer puts its chrome: above the canvas and below it. State, not refs, so the
  // viewer renders into them in the same commit they appear.
  const [viewerTop, setViewerTop] = useState<HTMLDivElement | null>(null);
  const [viewerBelow, setViewerBelow] = useState<HTMLDivElement | null>(null);
  // Whether this diagram was opened into the viewer: then it is shown whole. Come to from the
  // editor, the camera is the person's and stays; leaving the viewer once settles which it was.
  const openedId = useEditorStore((state) => (state.outer ?? state.document).metadata.id);
  const [openedIn, setOpenedIn] = useState({ id: openedId, viewer: viewing });
  if (openedIn.id !== openedId) setOpenedIn({ id: openedId, viewer: viewing });
  else if (openedIn.viewer && !viewing) setOpenedIn({ id: openedId, viewer: false });
  // The chrome round the canvas changes with the experience, and the canvas's box moves with it. The
  // diagram must not: every shape stays where it was on the screen, and the box only shows more or
  // less of it. So the camera is shifted by exactly as much as the box's corner moved, at once, as
  // a move of the app's own (nothing is saved, nothing is fitted). Where the box was is read as the
  // store changes, before React has drawn anything new; where it is now is read once the new chrome
  // is laid out, which for the viewer is the commit after its places appear.
  const canvasBox = useRef<HTMLDivElement>(null);
  const cornerBefore = useRef<{ left: number; top: number } | null>(null);
  useEffect(
    () =>
      useUiStore.subscribe((state, previous) => {
        if (viewingIn(state) === viewingIn(previous)) return;
        const box = canvasBox.current?.getBoundingClientRect();
        cornerBefore.current = box ? { left: box.left, top: box.top } : null;
      }),
    [],
  );
  useLayoutEffect(() => {
    const before = cornerBefore.current;
    const box = canvasBox.current?.getBoundingClientRect();
    if (!before || !box) return;
    const dx = box.left - before.left;
    const dy = box.top - before.top;
    cornerBefore.current = { left: box.left, top: box.top };
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    const camera = getViewport();
    void setViewport({ x: camera.x - dx, y: camera.y - dy, zoom: camera.zoom }, { duration: 0 });
  }, [viewing, viewerTop, viewerBelow, getViewport, setViewport]);
  // A review is the editor's: presenting shows the diagram as it is, never a change being looked at.
  useEffect(() => {
    if (presenting && useUiStore.getState().livingReview) useUiStore.getState().setLivingReview(null);
    if (presenting && useUiStore.getState().sourceLens) useUiStore.getState().setSourceLens(null);
  }, [presenting]);
  const junctionPlacesOpen = useUiStore((state) => state.junctionPeek?.by === 'ask');
  const chromeReceded = useUiStore((state) => state.presentation.idle);

  // Stable, so the memoized `Canvas` (and React Flow under it) skips renders the editor makes for
  // its own chrome.
  const onCanvasCreateAt = useCallback(
    (position: { x: number; y: number }, spliceEdgeId?: string) => {
      if (armed) createAt(armed, position, true, { spliceEdgeId });
    },
    [armed, createAt],
  );
  const onDrawShape = useCallback(
    (preset: Preset, box: Rect) => void createAt(preset, { x: box.x + box.width / 2 - 88, y: box.y + box.height / 2 - 34 }, true, { box }),
    [createAt],
  );
  const editClasses = useCallback((dimension: string) => useUiStore.getState().openCommandPaletteOn(editClassesStage(buildCommandContext(), dimension)), [buildCommandContext]);
  const onFollowJunction = useCallback((nodeId: string) => void followJunction(buildCommandContext(), nodeId), [buildCommandContext]);
  const onQuickConnectMenu = useCallback<NonNullable<CanvasProps['onQuickConnectMenu']>>(
    (source, flowPosition, screenPosition, center, fanIn) => setQuickConnect({ source, flowPosition, screenPosition, center, ...(fanIn?.length ? { fanIn } : {}) }),
    [setQuickConnect],
  );
  const onEmptyCanvasMenu = useCallback<NonNullable<CanvasProps['onEmptyCanvasMenu']>>(
    (flowPosition, screenPosition) => setQuickConnect({ flowPosition, screenPosition }),
    [setQuickConnect],
  );

  // The studio state is the Appearance panel's, so it holds only where that panel is drawn: asked
  // for from the desktop menu while reading in the viewer, it hid the Depth chip and the status
  // bar's save state behind a panel that was never there, with no Done to bring them back.
  const studio = useUiStore((state) => state.stylePanelOpen) && mode !== 'present' && !viewing;
  const timelineOpen = useEvolutionStore((state) => state.timelineOpen);
  const restyleBeat = useUiStore((state) => state.restyleBeat);
  // The whole editor wears the open diagram's colours, not the canvas alone.
  const editorRoot = useRef<HTMLDivElement>(null);
  useEditorDress(editorRoot);

  // The status corners (`StatusBar.tsx`). Over the canvas while drawing or presenting; in the viewer,
  // whose canvas is its own stacking context under the reader's sheets, at the editor's level, so a
  // failed save's way out is never under the details sheet.
  const status = (
    <StatusBar
      durable={session.durable}
      // In the viewer, as while presenting, only what must not be lost is shown: a save that
      // failed or a conflict to settle. Recovery is never part of what the viewer takes away.
      presenting={presenting || viewing}
      onResolveConflict={(choice) => void session.resolveConflict(choice)}
      onSaveFailure={{
        retry: () => void session.retrySave(),
        exportCopy: () => void session.exportUnsaved(),
        leave: () => returnHome(session.leaveWithoutSaving),
      }}
    />
  );

  return (
    <div
      ref={editorRoot}
      // One root and, below, one canvas for the editor and the viewer alike: changing experience
      // changes the chrome around the canvas and never remounts it, so the camera, the level and
      // what is selected are simply still there. `dc-shared-reader` is the viewer's own dress.
      className={viewing ? 'dc-editor dc-shared-reader' : 'dc-editor'}
      data-mode={mode}
      // The diagram is being drawn (`store/authoring.ts`). Styles that exist only to author ask this.
      data-authoring={!viewing && !presenting ? '' : undefined}
      // Appearance is open: the rest of the editor steps back, so the diagram and the panel are all there is.
      data-studio={studio ? '' : undefined}
      data-restyled={restyleBeat ?? undefined}
      data-tracing={tracing || undefined}
      data-walk={(presenting && playback.derived) || undefined}
      data-armed={armed ? 'true' : undefined}
      data-reconnecting={reconnecting ? 'true' : undefined}
      data-session-ended={sessionOver ? 'true' : undefined}
      // The timeline is open: it takes the status bar's place at the foot of the editor.
      data-timeline={timelineOpen && !presenting ? '' : undefined}
    >
      {viewing ? (
        <div className="dc-viewer-top" ref={setViewerTop} />
      ) : !presenting && (
        <div style={{ display: 'contents' }} inert={tracing || sessionOver}>
        <Toolbar
          title={title}
          onTitleChange={rename}
          onBack={() => returnHome(session.closeDocument)}
          onPresent={onPresent}
          onExport={() => setExportOpen(true)}
          onPlaceShape={createAtPointer}
          readOnly={readOnly !== null}
        />
        </div>
      )}

      <div className="dc-editor-body" inert={sessionOver}>
        <div className={viewing ? 'dc-editor-canvas dc-reader-canvas' : 'dc-editor-canvas'} ref={canvasBox}>
          {!viewing && readOnly && !presenting && !sessionOver && (
            <div className="dc-read-only-banner" role="status">
              <span>
                {!readOnly.collaborative
                  ? 'Shared diagram — read only'
                  : collabStatus === 'ended' && collabEnd
                    ? END_MESSAGES[collabEnd]
                    : collabStatus === 'ended' || collabStatus === 'idle'
                      ? 'You left the session — this copy isn’t saved anywhere'
                      : 'Live session — view only. The owner can let you edit.'}
              </span>
              <span aria-hidden="true">·</span>
              {readOnly.collaborative && !window.isSecureContext ? (
                // Opened from the owner's local network link, a plain-http address: a copy kept in this
                // browser there could be read by whatever answers at that address next. An export is
                // the person's own file.
                <Button variant="quiet" onClick={() => setExportOpen(true)}>
                  Export a copy
                </Button>
              ) : (
                <Button variant="quiet" onClick={() => void keepCollaborativeCopy(session)}>
                  Make an editable copy
                </Button>
              )}
            </div>
          )}
          <PresenceDock />
          <ErrorBoundary
            key={canvasInstanceKey}
            message="Something went wrong while rendering this canvas."
            actions={[
              { label: 'Reload canvas', onClick: () => setCanvasInstanceKey((k) => k + 1) },
              {
                label: 'Restore last-known-good',
                onClick: () => {
                  // Autosave has usually already written the state that crashed, so reloading from
                  // disk would crash again. Step back past the last change instead (redo keeps it);
                  // only with nothing to undo does the stored copy stand in.
                  const editor = useEditorStore.getState();
                  if (editor.history.past.length > 0) {
                    editor.undo();
                    setCanvasInstanceKey((k) => k + 1);
                    return;
                  }
                  void session.openDocument(session.openId!).then(() => setCanvasInstanceKey((k) => k + 1));
                },
              },
              { label: 'Return home', onClick: () => returnHome(session.closeDocument) },
            ]}
            onError={(error, componentStack) =>
              logDiagnostic(error, { operation: 'canvas-render', documentId: session.openId }, componentStack)
            }
          >
            <Canvas
              onCreateAt={onCanvasCreateAt}
              onDrawShape={onDrawShape}
              onQuickConnectMenu={onQuickConnectMenu}
              onEmptyCanvasMenu={onEmptyCanvasMenu}
              onFollowJunction={onFollowJunction}
            />
          </ErrorBoundary>
          {viewing ? (
            <>
              <Viewer
                session={session}
                playback={playback}
                top={viewerTop}
                below={viewerBelow}
                fitOnOpen={openedIn.viewer}
                following={collabFollowing}
                buildCommandContext={buildCommandContext}
                onHome={() => returnHome(session.closeDocument)}
                onExport={() => setExportOpen(true)}
                onShare={() => useUiStore.getState().requestShareFromHere()}
                onKeepCopy={() => void keepCollaborativeCopy(session)}
              />
              {/* Following a presenter in a live session: their step, lit and captioned, as in the editor.
                  The walkthrough's controls stay the presenter's. */}
              {collabFollowing && <FlowBar playback={playback} follower />}
              {/* The way back through the levels and linked Junctions travelled, as in the editor. */}
              <JunctionTrail buildCommandContext={buildCommandContext} />
              <CameFrom />
              <DepthAnnouncer />
              <DepthTransition />
            </>
          ) : (
          <>
          {quickConnect && (
            <QuickConnectMenu
              screenPosition={quickConnect.screenPosition}
              anchorRect={quickConnectAnchorRect}
              items={quickConnectRows}
              note={quickConnect.note}
              onSelect={onQuickConnectSelect}
              onHighlight={onQuickConnectHighlight}
              onDismiss={dismissQuickConnect}
            />
          )}
          {!presenting && !tracing && !readOnly && <DestinationMenu />}
          {!presenting && contextMenu && (
            <ContextMenu
              screenPosition={contextMenu.screenPosition}
              entries={contextMenuEntries}
              viaKeyboard={contextMenu.viaKeyboard ?? false}
              onSelect={runContextMenuCommand}
              onDismiss={dismissContextMenu}
            />
          )}
          {!tracing && <AttachmentPopover />}
          {/* In every mode: while presenting it opens read-only, so a presenter can show what is still
              open here without any editing surface appearing over the story. */}
          <OpenPointPopover />
          {/* Where a linked Junction continues, the way back, and a counterpart being placed. In every
              mode that can follow one: reading and presenting travel exactly as editing does. */}
          {!tracing && <JunctionPeek buildCommandContext={buildCommandContext} />}
          {!tracing && <JunctionTrail buildCommandContext={buildCommandContext} />}
          {!tracing && <CameFrom />}
          {!presenting && !tracing && !readOnly && <JunctionPlacing />}
          {/* A right-click selects what it lands on, which would also raise that element's inspector
              right under the menu; an open point's popover sits beside the same element — one
              floating surface at a time. */}
          {/* A view-only collaborator gets no editing surface: the store refuses every change they make. */}
          {!presenting && !tracing && !walkingOutage && !contextMenu && !openPointPopoverOpen && !readOnly && <EdgeInspectorPopover />}
          {/* …and a Junction's places, asked for, are that one surface: its inspector steps aside. */}
          {!presenting && !tracing && !walkingOutage && !contextMenu && !openPointPopoverOpen && !junctionPlacesOpen && !readOnly && (
            <ElementInspectorPopover buildCommandContext={buildCommandContext} />
          )}
          {!presenting && !tracing && <ExampleBanner onPresent={onPresent} />}
          {!presenting && !tracing && <StarterUpdateBanner />}
          <StartersDialog onAdd={addStarter} />
          <FlowTraceBar />
          <PresentationCalloutLayer />
          {/* Resting on a shape tells its notes and code; the editing popover stays a click away. */}
          {!presenting && !tracing && !walkingOutage && <AttachmentPeekLayer />}
          <EmptyState onAddStarter={addStarter} onPlace={createAtPointer} />
          {!presenting && <ContinuationAnnouncer />}
          {!presenting && !tracing && !walkingOutage && !readOnly && <Inspector />}
          {!presenting && !tracing && <FlowPanel onPresent={onPresent} />}
          {!presenting && ProposalPanelChunk && (
            <Suspense fallback={null}>
              <ProposalPanelChunk.Component />
            </Suspense>
          )}
          {!presenting && !tracing && <OpenPointsPanel buildCommandContext={buildCommandContext} />}
          {!presenting && !tracing && <ChecksPanel buildCommandContext={buildCommandContext} />}
          {!tracing && sourcesMountedFor === sourcesDocumentId && (
            <PanelBoundary onError={onSourcesFailed}>
              <Suspense fallback={null}>
                <SourcesChunk.Component buildCommandContext={buildCommandContext} />
              </Suspense>
            </PanelBoundary>
          )}
          <FlowBar playback={playback} follower={collabFollowing && mode !== 'present'} />
          <FocusIndicator />
          <LayoutBusyBar />
          <TidyBar />
          <ComposeBar />
          <ArrangeBar />
          {!presenting && reviewingSources && (
            <PanelBoundary onError={() => useUiStore.getState().setLivingReview(null)}>
              <Suspense fallback={null}>
                <LivingChunk.Component buildCommandContext={buildCommandContext} />
              </Suspense>
            </PanelBoundary>
          )}
          {!presenting && evidenceLens && (
            <PanelBoundary onError={() => useUiStore.getState().setSourceLens(null)}>
              <Suspense fallback={null}>
                <EvidenceLensChunk.Component />
              </Suspense>
            </PanelBoundary>
          )}
          {!presenting && <Timeline />}
          {!presenting && !tracing && <FlowLensIndicator />}
          <DepthStack />
          <DepthAnnouncer />
          <DepthTransition />
          </>
          )}

          {/* Only with nothing being told: once a flow or its picker is up, the strip's own Exit is the
              one way out on screen, and a second in the corner was the same control twice. */}
          {!viewing && presenting && !playback.active && (
            <div className="dc-present-exit" data-receded={chromeReceded ? 'true' : undefined}>
              {playback.canStart && (
                <Button variant="quiet" icon="play" onClick={playback.start}>
                  Present a flow
                </Button>
              )}
              <Button variant="quiet" icon="close" onClick={() => setMode('edit')}>
                Exit presentation
              </Button>
            </div>
          )}
          {/* In every mode: what is declared is read, and explained, as often as it is written. */}
          {classesShown && !tracing && (
            <PanelBoundary onError={() => useUiStore.getState().setClassView(null)}>
              <Suspense fallback={null}>
                <ClassLegendChunk.Component onEdit={viewing || presenting || readOnly ? undefined : editClasses} />
              </Suspense>
            </PanelBoundary>
          )}
          {/* The two quiet corners, over the foot of the canvas: the canvas runs on beneath them. */}
          {!viewing && status}
        </div>
        {/* Docked to the right of the canvas, outside it: `canvasFrame.ts` measures the canvas column, so
            every "is it on screen" and "stay clear of the edge" check already accounts for the panel. */}
        {viewing && <div className="dc-viewer-below" ref={setViewerBelow} />}
        {!viewing && !presenting && <OutlinePanel buildCommandContext={buildCommandContext} />}
        {!viewing && !presenting && <StylePanel />}
      </div>
      {viewing && <div style={{ display: 'contents' }} inert={sessionOver}>{status}</div>}

      {sessionOver && (
        <SessionEnded
          // As the banner offers it: over the local network link's plain-http page, an export.
          exportOnly={!window.isSecureContext}
          onKeep={() => (window.isSecureContext ? void keepCollaborativeCopy(session) : setExportOpen(true))}
          onHome={() => returnHome(session.closeDocument)}
        />
      )}

      {exportMounted && (
        <PanelBoundary onError={onExportFailed}>
          <Suspense fallback={null}>
            <ExportDialogChunk.Component />
          </Suspense>
        </PanelBoundary>
      )}
      {collabOpen && (
        <PanelBoundary onError={onCollabFailed}>
          <Suspense fallback={null}>
            <CollaborateChunk.Component />
          </Suspense>
        </PanelBoundary>
      )}
      <ClipboardPermissionDialog />
      {!viewing && <CommandPalette createAt={createAt} createAtPointer={createAtPointer} playback={playback} onPresent={onPresent} />}

      {/* Hidden control kept reachable for screen readers in presentation mode. */}
      {presenting && (
        <button type="button" className="dc-sr-only" onClick={() => setShortcutsOpen(true)}>
          Keyboard shortcuts
        </button>
      )}
    </div>
  );
}

/** The keys that nudge the selection; see `nudgeCoalescer.ts`. */
const PLAIN_ARROWS: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/**
 * Keyboard handling for the whole editor.
 *
 * Anything typed into a field belongs to that field, so the handler bails out
 * the moment focus is inside an input — otherwise pressing "n" while renaming a
 * node would spawn a note.
 *
 * Exported only for `tests/keyboard-dispatch.test.tsx`, which renders this hook directly (via
 * `renderHook`) to fire real `keydown` events against the actual dispatch switch below — so a
 * binding changed here can't silently drift from what `shortcutLookup.ts` tells the palette and
 * Shortcut Sheet to display. Not part of the app's own render path otherwise; `EditorScreen`
 * below still calls it exactly as before. The export costs this file fast refresh (edits to it
 * reload the editor rather than patching it in place), which is a development convenience only;
 * moving the hook out would split the dispatch from the helpers it shares with this screen.
 */
/**
 * What two keys do for a part drawn in more than one view, handed in because both need the camera:
 * `inside` steps into a shape, or goes to where its thing is taken apart when that is another
 * drawing (`⌘↓`); `place` puts down the part in hand in the middle of the view (`Enter`), `false`
 * when nothing was placed.
 */
export interface DrawingKeys {
  inside: (id: string) => void;
  place: () => boolean;
}

const ZOOM_KEYS = { '+': 'zoom-in', '-': 'zoom-out', '0': 'zoom-reset' } as const;

/** The zoom key a press is (`⌘+`, `⌘−`, `⌘0`), or null: also when it has been given to something else. */
function zoomKeyOf(event: KeyboardEvent): keyof typeof ZOOM_KEYS | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || isImeKeyEvent(event)) return null;
  const named = namedKey(event);
  const key = named === '=' ? '+' : named;
  return (key === '+' || key === '-' || key === '0') && builtInKeyStands(ZOOM_KEYS[key]) ? key : null;
}

/** ⌘D, ⌘G and ⇧⌘G as they are in a field: they finish what is being typed and then do what they do
 *  on the canvas, or inside a sequence to the message that was being typed. Null for any other key,
 *  and for ⌃D on a Mac, which deletes the next letter. */
function canvasChordOf(event: KeyboardEvent): (() => void) | null {
  if ((MOD_SYMBOL === '⌘' ? !event.metaKey : !event.ctrlKey) || event.altKey || isImeKeyEvent(event)) return null;
  const letter = namedKey(event).toLowerCase();
  const does = (id: string, run: () => void) => (builtInKeyStands(id) ? () => { leaveField(); if (!handleSequenceKey(event)) run(); } : null);
  if (letter === 'd' && !event.shiftKey) return does('duplicate', () => useEditorStore.getState().duplicateSelection());
  if (letter !== 'g') return null;
  return event.shiftKey ? does('ungroup', () => useEditorStore.getState().ungroupSelection()) : does('group', groupSelected);
}

// oxlint-disable-next-line react/only-export-components -- see above
export function useKeyboard({
  createAtPointer,
  onPresent,
  playback,
  junctionKeys,
  drawingKeys,
  runChosenKey,
}: {
  createAtPointer: (preset: Preset) => void;
  onPresent: (flowId?: string) => void;
  playback: ReturnType<typeof useFlowPlayback>;
  /** Follows the selected Junction, or steps along where following has led. False when there is nothing to do. */
  junctionKeys?: RefObject<(action: JunctionKeyAction) => boolean>;
  /** What the keys do for a part drawn in more than one view (`DrawingKeys`). */
  drawingKeys?: RefObject<DrawingKeys>;
  /** Runs the command a chosen key belongs to (`commands/keymap.ts`), by its id. */
  runChosenKey?: RefObject<(commandId: string) => void>;
}) {
  const setExportOpen = useUiStore((state) => state.setExportOpen);
  const setShortcutsOpen = useUiStore((state) => state.setShortcutsOpen);
  const arm = useUiStore((state) => state.arm);
  const setFlowPanelOpen = useUiStore((state) => state.setFlowPanelOpen);
  const setCommandPaletteOpen = useUiStore((state) => state.setCommandPaletteOpen);
  const { fitView, zoomIn, zoomOut, zoomTo, screenToFlowPosition, flowToScreenPosition, setCenter, getZoom } =
    useReactFlow();

  // Relationship-navigation (Alt+Shift+Left/Right) cycle state — which node the cycle started
  // from, which direction it's cycling, and which of its neighbors was last landed on.
  // Deliberately *not* re-derived from the live selection: once a press selects a neighbor, that
  // neighbor *is* the selection, so the only way to tell "still mid-cycle from the original
  // anchor" apart from "the user selected this node some other way" is to remember it here. A
  // press whose live selection no longer matches `relCycleLastLanded` — or that switches direction, e.g.
  // Right then Left — starts a brand-new cycle/walk from whatever is selected now: switching
  // direction reads as "go back from here", not "keep exploring the original anchor's other
  // siblings", so it must not silently keep the old anchor.
  const relCycleAnchor = useRef<string | null>(null);
  const relCycleDirection = useRef<'outgoing' | 'incoming' | null>(null);
  const relCycleLastLanded = useRef<string | null>(null);

  /** Selects `nodeId` and pans (never zooms) it into view if it isn't comfortably on screen — a
   *  keyboard navigation that lands somewhere invisible would otherwise feel like it did nothing. */
  const selectAndReveal = useCallback(
    (nodeId: string) => {
      const state = useEditorStore.getState();
      const target = drawnLookup(state.document.nodes).get(nodeId);
      if (!target) return;
      state.setSelection({ nodes: [target.id], edges: [] });
      const center = centerOf(target);
      const screen = flowToScreenPosition(center);
      const margin = 96; // clear of the toolbar and edges, not flush against them
      const { right, bottom } = canvasBounds();
      const onScreen = screen.x > margin && screen.x < right - margin && screen.y > margin && screen.y < bottom - margin;
      if (!onScreen) void setCenter(center.x, center.y, { zoom: getZoom(), duration: motionMs(CAMERA_MS.reveal) });
    },
    [flowToScreenPosition, getZoom, setCenter],
  );

  /**
   * The keyboard-only path into the context menu (Shift+F10 / the Menu key, standard desktop
   * convention) — anchors the menu to the current selection instead of a click point, since there's
   * no pointer position to use. A single node/edge/multi-selection each resolve their own screen
   * anchor; with nothing selected the pane menu (Add here, Paste, Tidy up, Arrange) opens at the
   * middle of the canvas, the one point a keyboard has — it was mouse-only, which left Paste and the
   * layout commands with no keyboard route to them from the canvas itself. Presentation Mode, a flow
   * trace and a read-only view have no pane menu (`Canvas`'s `interactive` and `readOnly` guards),
   * so they stay a no-op.
   */
  const openContextMenuFromKeyboard = useCallback(() => {
    const state = useEditorStore.getState();
    const { nodes, edges } = state.selection;
    let flowPoint: { x: number; y: number } | undefined;
    let target: ContextMenuTarget | undefined;

    if (nodes.length === 1 && edges.length === 0) {
      const node = state.document.nodes.find((n) => n.id === nodes[0]);
      if (node) {
        flowPoint = centerOf(node);
        target = { kind: 'node', id: node.id };
      }
    } else if (edges.length === 1 && nodes.length === 0) {
      const edge = state.document.edges.find((e) => e.id === edges[0]);
      const drawn = drawnLookup(state.document.nodes);
      const source = edge ? drawn.get(edge.source) : undefined;
      const edgeTarget = edge ? drawn.get(edge.target) : undefined;
      if (edge && source && edgeTarget) {
        // Same source/target-center-average heuristic `detachFromEdge` already uses for placement —
        // not the full routing engine, for the same "not worth the coupling" reason that op gives.
        flowPoint = {
          x: (source.x + source.width / 2 + edgeTarget.x + edgeTarget.width / 2) / 2,
          y: (source.y + source.height / 2 + edgeTarget.y + edgeTarget.height / 2) / 2,
        };
        target = { kind: 'edge', id: edge.id };
      }
    } else if (nodes.length + edges.length >= 2) {
      const bounds = boundsOf(state.document.nodes.filter((n) => nodes.includes(n.id)));
      flowPoint = bounds
        ? centerOf(bounds)
        // An edges-only multi-selection has no node bounds to anchor to — the viewport center is a
        // reasonable, simple fallback; the menu's own content is correct regardless of where it opens.
        : screenToFlowPosition(canvasCenter());
      target = { kind: 'selection' };
    } else if (nodes.length + edges.length === 0) {
      const ui = useUiStore.getState();
      if (!authoringNow() || ui.flowTrace) return;
      const middle = screenToFlowPosition(canvasCenter());
      flowPoint = { x: Math.round(middle.x), y: Math.round(middle.y) };
      target = { kind: 'pane' };
    }

    if (!flowPoint || !target) return;
    useUiStore.getState().setContextMenu({
      target,
      screenPosition: flowToScreenPosition(flowPoint),
      flowPosition: flowPoint,
      viaKeyboard: true,
    });
  }, [flowToScreenPosition, screenToFlowPosition]);

  /**
   * `]` found nothing to suggest: ask back instead — the add-element picker, opened on the
   * selected shape the way a connector dropped beside it would open it, with why there was no
   * guess above the rows. The menu sits below the shape; each row's preview is placed beside it
   * like any `]` suggestion (`asked`), with a point just to its right only as the fallback.
   */
  const openQuickConnectFromKeyboard = useCallback(
    ({ ask, note }: AskInstead) => {
      const node = useEditorStore.getState().document.nodes.find((n) => n.id === ask);
      if (!node) return;
      useUiStore.getState().setQuickConnect({
        source: node.id,
        asked: true,
        note,
        flowPosition: { x: node.x + node.width + 80, y: node.y + node.height / 2 - DEFAULTS.nodeHeight / 2 },
        screenPosition: flowToScreenPosition({ x: node.x + node.width / 2, y: node.y + node.height }),
      });
    },
    [flowToScreenPosition],
  );

  // Cmd/Ctrl+V is a real OS paste gesture, so the browser fires a native `paste` event carrying
  // `clipboardData` synchronously — reading that needs no `navigator.clipboard` permission at all,
  // unlike the async Clipboard API's read. This is why plain ⌘V never
  // triggers a permission prompt; only the context-menu/palette "Paste" commands do (they have no
  // real `ClipboardEvent` to read from — see `requestClipboardRead` in `lib/clipboardPermission.ts`).
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (isEditableTarget(event.target)) {
        // Copied shapes travel as text only this app reads. Pasted into a name, they are their names;
        // into code, that text may be just what was wanted.
        const inCode = event.target instanceof Element && event.target.matches('.dc-node-editor-code, .dc-attachment-editor-code');
        const pasted = event.clipboardData?.getData('text/plain') ?? '';
        const names = inCode ? null : namesOfCopied(pasted);
        // A field that stops at a length drops the rest of a paste without a word.
        if (runsOver(event.target, names ?? pasted)) useUiStore.getState().notify(CUT_SHORT);
        if (names === null) return;
        event.preventDefault();
        window.document.execCommand('insertText', false, names);
        return;
      }
      if (useUiStore.getState().commandPaletteOpen) return;
      if (useUiStore.getState().contextMenu) return;
      // Nothing lands behind a dialog, and a presentation is read-only.
      if (modalIsOpen() || !authoringNow()) return;
      // Nor mid-drag: it would fold into the gesture's own undo step.
      if (useUiStore.getState().interactionActive) return;
      event.preventDefault();
      // Nothing at all (a blocked or failed clipboard write elsewhere) is not an error: the copy this
      // tab holds in memory is pasted then.
      const data = event.clipboardData;
      pasteHeld(
        { text: data?.getData('text/plain'), picture: Boolean(data && Array.from(data.items ?? []).some((item) => item.type.startsWith('image/'))) },
        pointer.known ? pointerFlow() : screenToFlowPosition(canvasCenter()),
      );
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [screenToFlowPosition]);

  // The same gesture's other half: the browser's copy/cut event, from its Edit menu or following a
  // ⌘C/⌘X keydown (which leaves its text in `keyedClipboardText`). Its event can write
  // `clipboardData` even where `navigator.clipboard` is refused.
  useEffect(() => {
    const onCopyOrCut = (event: ClipboardEvent) => {
      if (isEditableTarget(event.target)) return;
      // Text selected on the page (a dialog) copies as text.
      const selected = window.getSelection();
      if (selected && !selected.isCollapsed) return;
      const ui = useUiStore.getState();
      if (ui.commandPaletteOpen || ui.contextMenu || ui.interactionActive || modalIsOpen()) return;
      const state = useEditorStore.getState();
      if (event.type === 'cut' && !authoringNow()) return;
      if (ui.sequenceFocus && state.selection.nodes.includes(ui.sequenceFocus.nodeId)) {
        keyedClipboardText = null;
        event.preventDefault();
        ui.notify('Select the sequence frame to copy or cut it.');
        return;
      }
      // The ⌘C/⌘X keydown already copied (or cut) and left its text here: write that, don't repeat
      // the gesture — a second cut would find nothing left to cut.
      const keyed = keyedClipboardText;
      keyedClipboardText = null;
      const text = keyed ?? (event.type === 'cut' ? state.cutSelection() : state.copySelection());
      if (text === null || !event.clipboardData) return;
      event.preventDefault();
      event.clipboardData.setData('text/plain', text);
    };
    window.addEventListener('copy', onCopyOrCut);
    window.addEventListener('cut', onCopyOrCut);
    return () => {
      window.removeEventListener('copy', onCopyOrCut);
      window.removeEventListener('cut', onCopyOrCut);
    };
  }, []);

  // Escape on a ghost, ahead of everyone else. React Flow deselects a focused node on Escape from
  // its own handler on the node element, and every popover has its own capture-phase Escape; a
  // capture-phase listener registered here runs before any of them, so one Escape means exactly
  // "wave the suggestion away" — the selection it was offered for stays put — and nothing else.
  useEffect(() => {
    const onEscapeCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isEditableTarget(event.target)) return;
      // An Escape meant for a dialog is its own, not the ghost's.
      if (isInOwnKeyboardRegion(event.target) || modalIsOpen()) return;
      const uiState = useUiStore.getState();
      if (uiState.continuation?.trigger !== 'select') return;
      if (uiState.quickConnect || uiState.contextMenu || uiState.commandPaletteOpen) return;
      // A panel open on the selected node's popover (colour, typography, a type dropdown, an
      // attachment card) closes first, and so does Zoom or History in the canvas's corners. Those
      // listen on `window` in the capture phase too, where `stopPropagation` can't hold them back, so
      // one Escape would otherwise do both. (The corner's own keyboard region is no answer: Safari
      // leaves the keyboard with the page when one of its buttons is pressed.)
      if (uiState.openAttachmentDetail || document.querySelector('.dc-popover-panel, .dc-inspector-select-menu, .dc-ambient-popover')) return;
      event.preventDefault();
      event.stopPropagation();
      uiState.dismissContinuation();
    };
    window.addEventListener('keydown', onEscapeCapture, true);
    return () => window.removeEventListener('keydown', onEscapeCapture, true);
  }, []);

  // Typing on the canvas, some ⌘ keys are still the canvas's: no field has a use for them, and left to
  // the browser ⌘+ blew up the whole page, ⌘D asked to bookmark it and ⌘G searched it. In the capture
  // phase, since a field keeps its keys to itself.
  useEffect(() => {
    const onCanvasKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !isEditableTarget(event.target) || !(event.target instanceof Element) || !event.target.closest('.dc-canvas')) return;
      const zoom = zoomKeyOf(event);
      const act = zoom ? () => void (zoom === '0' ? zoomTo(1) : zoom === '-' ? zoomOut() : zoomIn()) : canvasChordOf(event);
      if (!act) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat || zoom) act();
    };
    window.addEventListener('keydown', onCanvasKey, true);
    return () => window.removeEventListener('keydown', onCanvasKey, true);
  }, [zoomIn, zoomOut, zoomTo]);

  // ⌃ with the wheel, or a pinch on a trackpad, is the canvas's own zoom. Over a toolbar, a shape's
  // options or a panel nothing claimed it, and the browser zoomed the whole page, controls and all.
  useEffect(() => {
    const claimPageZoom = (event: WheelEvent) => {
      if (event.ctrlKey) event.preventDefault();
    };
    window.addEventListener('wheel', claimPageZoom, { passive: false });
    return () => window.removeEventListener('wheel', claimPageZoom);
  }, []);

  // A browser may read a Backspace nobody claims as Back (WebKit does, where that is switched on), and
  // pressed with an arrow in hand, in a menu, while presenting or in the viewer it left the diagram for
  // Home. In the capture phase, since a menu keeps the bare keys to itself.
  useEffect(() => {
    const claimBackspace = (event: KeyboardEvent) => {
      if (event.key === 'Backspace' && !takesWords(event.target)) event.preventDefault();
    };
    window.addEventListener('keydown', claimBackspace, true);
    return () => window.removeEventListener('keydown', claimBackspace, true);
  }, []);

  // The bare keys below ask how focus reached a control (`keyboardFocusIsOnControl`), so how it
  // arrives is followed from the moment the editor is up.
  useEffect(() => watchFocusOrigin(), []);

  useEffect(() => {
    const nudges = createNudgeCoalescer((dx, dy, ids) => useEditorStore.getState().nudgeSelection(dx, dy, ids));
    // A nudge waits for its frame; the editor being left must not cost the last arrow pressed.
    const stopSettling = onSettle(() => nudges.flush());
    const onKeyDown = (event: KeyboardEvent) => {
      // Whatever this key does sees every nudge pressed before it: only a plain arrow goes on adding
      // to the one waiting for its frame.
      if (!PLAIN_ARROWS.has(event.key) || event.altKey || event.metaKey || event.ctrlKey) nudges.flush();
      // The viewer has its own few keys (`Viewer.tsx`): none of the editor's reach a diagram being read.
      if (isEditableTarget(event.target) || useUiStore.getState().flowTrace || viewingIn(useUiStore.getState())) return;

      // While the command palette is up it owns the keyboard outright — even if focus has
      // somehow left its input, a stray "t" must never spawn a Text node behind it.
      if (useUiStore.getState().commandPaletteOpen) return;
      // Same reasoning for the context menu: it has its own capture-phase listener for
      // Escape/Arrows/Enter, but any other key (e.g. a shape shortcut) would otherwise fall
      // through to here and spawn a node behind an open menu.
      if (useUiStore.getState().contextMenu) return;
      // …and Quick Connect, which owns only Escape/arrows/Enter/Tab: a letter would drop a shape behind
      // it, and Backspace would delete the very node it is connecting from.
      if (useUiStore.getState().quickConnect || useUiStore.getState().destinationMenu) return;
      // Choosing a recovery destination owns the next canvas click and Escape; ordinary shape
      // shortcuts must not create something behind its waiting arrow.
      if (useUiStore.getState().recoveryConnect && event.key !== 'Escape') return;
      // A modal (Export, Settings, Shortcuts, About) focuses its own panel, which
      // `isEditableTarget` doesn't count — without this, Backspace deleted the selection
      // behind the dialog and letter keys dropped nodes under it. Its own Escape/Tab
      // handling is untouched. (A keyboard region stops bare keys further down, after the ⌘ chords.)
      if (modalIsOpen()) return;
      // Mid-gesture (a node dragged or resized, a connector end being repointed), commands wait:
      // Delete removes the node React Flow is dragging, which aborts the drag without its stop
      // callback and strands the undo bracket open; Escape or ⌘A rebuild the nodes under the drag;
      // ⌘Enter commits a move into a presentation. A repoint's own Escape has its own listener.
      if (useUiStore.getState().interactionActive) return;

      const meta = event.metaKey || event.ctrlKey;
      const state = useEditorStore.getState();
      const letter = namedKey(event).toLowerCase();
      // Presenting is read-only: the canvas already refuses pointer edits and the palette
      // offers present-only commands, so the keyboard must not be the one way to edit.
      const presenting = state.mode === 'present';

      // G follows the selected Junction to where it continues; ⇧G and ⌥G go back and forward along
      // that trail. Ahead of everything a presentation turns away: a presenter follows one too, and
      // comes back the same way.
      if (letter === 'g' && !meta && !event.repeat && !(!focusIsOnCanvas() && keyboardFocusIsOnControl())) {
        if (junctionKeys?.current(event.shiftKey ? 'back' : event.altKey ? 'forward' : 'follow')) {
          event.preventDefault();
          return;
        }
      }

      // Something selected inside a sequence takes its keys first: Delete is then that message, not
      // the sequence; an arrow moves it, not the whole shape. See `sequenceKeys.ts`.
      if (!presenting && !playback.active && useUiStore.getState().readOnly === null && handleSequenceKey(event)) return;

      // `]` / `[` step through Intent Continuation's alternatives — or, with nothing showing, ask
      // for them. Matched on the produced character, not the physical key, and ahead of the
      // Cmd/Ctrl branch because AltGr arrives as Ctrl+Alt on Windows (German `[` is AltGr+8, and
      // Option+5 on a Mac — hence Alt is allowed too). Cmd and plain Ctrl chords are left alone.
      if ((event.key === ']' || event.key === '[') && !event.metaKey && !(event.ctrlKey && !event.altKey)) {
        // A read-only copy adds nothing, so it is offered nothing either.
        if (event.repeat || presenting || playback.active || state.focus.active || useUiStore.getState().readOnly !== null || !focusIsOnCanvas() || modalIsOpen()) return;
        const stepped = stepContinuation(state, event.key === ']' ? 1 : -1);
        if (!stepped) return;
        event.preventDefault();
        if (stepped !== true) openQuickConnectFromKeyboard(stepped);
        return;
      }

      // A key the person gave a command themselves (`commands/keymap.ts`), ahead of every built-in
      // key below: it runs that command, or, for a built-in key whose command has been given
      // another, does nothing at all. Not while presenting, where the walkthrough owns the
      // keyboard. Reserved keys (Enter, arrows, ⌘C…) are never anyone's, so they never stop here.
      if (!presenting && hasChosenKeys()) {
        const chord = chordOf(event);
        const chosen = chord ? commandForChord(chord) : undefined;
        if (chord && (chosen || isReleased(chord))) {
          // A key with no ⌘ or ⌥ is typed, like the shape letters: pressed on a control someone
          // Tabbed to, or inside a panel with keys of its own, it is that control's.
          const typed = !meta && !event.altKey;
          if (typed && (isInOwnKeyboardRegion(event.target) || (!focusIsOnCanvas() && keyboardFocusIsOnControl()))) return;
          event.preventDefault();
          // Held down, the key would run its command once per repeat.
          if (chosen && !event.repeat) runChosenKey?.current(chosen);
          return;
        }
      }

      if (meta) {
        const key = letter;
        // ⌘⌥ and a letter is no key of ours, and on Windows Ctrl and Alt together are AltGr: € is typed
        // on the E key, and read as that key it opened Export.
        if (event.altKey && /^[a-z]$/.test(key)) return;
        if (presenting && ['z', 'y', 'x', 'd', 'a', 'g', 'b', 'i'].includes(key)) return;
        if ((key === 'c' || key === 'x' || key === 'a') && !event.shiftKey && isTextChord(event)) return;
        switch (key) {
          case 'z':
            event.preventDefault();
            if (event.shiftKey) state.redo();
            else state.undo();
            return;
          case 'y':
            event.preventDefault();
            state.redo();
            return;
          case 'c':
          case 'x': {
            const focus = useUiStore.getState().sequenceFocus;
            if (focus && state.selection.nodes.includes(focus.nodeId)) {
              event.preventDefault();
              useUiStore.getState().notify('Select the sequence frame to copy or cut it.');
              return;
            }
            // Not `preventDefault`: the browser's own copy event still follows, and `onCopyOrCut`
            // writes this text through `clipboardData` — the one path that reaches the system
            // clipboard where `navigator.clipboard` is refused (a self-hosted copy over plain HTTP,
            // say). The work itself happens here, because Safari sends no copy event at all when
            // nothing on the page is selected.
            const text = key === 'c' ? state.copySelection() : state.cutSelection();
            keyedClipboardText = text;
            return;
          }
          case 'v':
            // The native paste event does the work — see `onPaste`.
            return;
          case 'd':
            event.preventDefault();
            // Held down, key repeat would stamp out a copy per repeat tick.
            if (event.repeat) return;
            state.duplicateSelection();
            return;
          case 'e':
            // ⌘E and ⌘⇧E both (`key` is lowercased above). ⌘⇧E is the one shown everywhere: a
            // browser extension can claim a bare ⌘E before this page receives it.
            event.preventDefault();
            setExportOpen(true);
            return;
          case 'k':
            // The command palette. Only opens from here — while it's open its own
            // capture-phase listener owns every key, including the ⌘K that closes it again.
            event.preventDefault();
            setCommandPaletteOpen(true);
            return;
          case 'a': {
            event.preventDefault();
            // Less what a built-up telling being followed has not reached, as the command does.
            state.setSelection(
              pickable(buildUpOf(state), {
                nodes: shownNodes(state.document.nodes).map((node) => node.id),
                edges: [],
              }),
            );
            return;
          }
          case 'g':
            event.preventDefault();
            // Held down, each repeat wrapped the boundary just made in another one.
            if (event.repeat) return;
            if (event.shiftKey) state.ungroupSelection();
            else groupSelected();
            return;
          case 'enter':
            event.preventDefault();
            if (state.mode === 'present') state.setMode('edit');
            else onPresent();
            return;
          // The Finder chord, for the same two moves: open the thing you have, and go back out to
          // what contains it. Works while presenting too — stepping into a system mid-walkthrough
          // is the whole point.
          case 'arrowdown': {
            const { nodes, edges } = state.selection;
            if (event.shiftKey || event.altKey) return;
            // Nothing can be selected while presenting, so ⌘↑ leaves no shape chosen for ⌘↓ to go
            // straight back into, as it does while editing. The history knows which it was.
            const left = presenting && nodes.length === 0 && edges.length === 0 ? shapeLeft() : undefined;
            if (left) {
              event.preventDefault();
              if (!event.repeat) void lookInside(left);
              return;
            }
            if (nodes.length !== 1 || edges.length > 0) {
              // Only when something was selected: with nothing chosen, ⌘↓ is someone scrolling,
              // not someone asking to go somewhere, and a toast would be an answer to no question.
              if (nodes.length > 1) {
                event.preventDefault();
                useUiStore.getState().notify('Look inside one shape at a time.');
              }
              return;
            }
            event.preventDefault();
            if (drawingKeys) drawingKeys.current.inside(nodes[0]!);
            else void lookInside(nodes[0]!);
            return;
          }
          case 'arrowup':
            if (event.shiftKey || event.altKey || state.path.length === 0) return;
            // Held down, the key would climb all the way out one room per repeat.
            if (event.repeat) {
              event.preventDefault();
              return;
            }
            event.preventDefault();
            void backOut();
            return;
          case '=':
          case '+':
          case '-':
          case '0':
            event.preventDefault();
            // A presenter's own zoom, like their pan, hands them the camera. Moved by the keyboard,
            // the canvas never hears of it, and the next step or a resize snapped the camera back.
            if (presenting) useUiStore.getState().setPresentation({ framing: 'manual' });
            // ⌘0 is reset-to-100%, the browser/VS Code/design-tool convention for this chord — it
            // keeps the current viewport center rather than recentering on the document.
            void (key === '0' ? zoomTo(1) : key === '-' ? zoomOut() : zoomIn());
            return;
          case 'b':
          case 'i': {
            // A whole-node toggle, not per-character formatting — only meaningful for exactly one
            // selected Text node. The same toggle also works mid-typing, wired separately in
            // `DraftNodeView.tsx`'s own textarea `onKeyDown` (this handler never fires there, since
            // `isEditableTarget` already returned above).
            const only =
              state.selection.nodes.length === 1 && state.selection.edges.length === 0
                ? state.document.nodes.find((n) => n.id === state.selection.nodes[0])
                : undefined;
            if (only?.type !== 'text') return;
            event.preventDefault();
            if (key === 'b') {
              state.updateNodeById(only.id, { textBold: !only.textBold }, 'Toggle bold');
            } else {
              state.updateNodeById(only.id, { textItalic: !only.textItalic }, 'Toggle italic');
            }
            return;
          }
          default:
            return;
        }
      }

      // Wherever a keyboard has its "?" (⇧ß in German, ⇧, in French), and where it is on a US one for
      // a layout that types something else there. Ahead of ⇧ and a letter below: on a French
      // keyboard the key that types "?" is where a US one has M.
      if (!event.altKey && (event.key === '?' || (event.shiftKey && event.code === 'Slash' && !/^[a-z]$/.test(letter)))) {
        // Otherwise the "?" that opened the sheet types itself into the sheet's own filter.
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }

      // Alt+O: the Outline. Ahead of the keyboard-region check so the
      // chord that opened the panel also closes it from inside; dead while presenting, where the
      // panel is not shown.
      if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && letter === 'o') {
        if (presenting || modalIsOpen()) return;
        event.preventDefault();
        const ui = useUiStore.getState();
        ui.setOutlinePanelOpen(!ui.outlinePanelOpen);
        return;
      }

      // Focus in a surface that owns its keys (`data-dc-keyboard-region`, e.g. the Open points panel):
      // its buttons and links own the bare keys — a letter must not drop a shape behind it, nor
      // Backspace delete the selection. ⌘ chords above still reach the canvas.
      if (isInOwnKeyboardRegion(event.target) || modalIsOpen()) return;

      // By where the key is: ⇧1 types something else on every layout.
      if (event.shiftKey && event.code === 'Digit1') {
        // Dead while presenting, like the bare keys below: a plain fit ignores the presentation's
        // insets and leaves guided framing on, so the next step would snap the camera back. The
        // walkthrough's own O (overview) and R (re-centre) are the camera keys there.
        if (presenting) return;
        event.preventDefault();
        if (hasSomethingToFit(state)) void fitView({ padding: fitPadding(0.2), duration: motionMs(CAMERA_MS.nudge), nodes: flowFitViewNodes(state) });
        return;
      }

      // Every bare key but Escape is dead while presenting: the walkthrough owns the keyboard.
      if (presenting && event.key !== 'Escape') return;
      // Enter and Space belong to a focused button, menu item or tab — they activate it.
      if ((event.key === 'Enter' || event.key === ' ') && isActivatableTarget(event.target)) return;

      switch (event.key.length === 1 ? letter : event.key) {
        case 'Backspace':
        case 'Delete':
          // The same guard as the letters below: Tabbed onto Share or a status-bar chip, Backspace is
          // a key pressed on that control. It deleted the canvas selection behind the person's back,
          // with nothing on screen to say so. A button that merely kept focus after a click still
          // lets Delete delete, as it lets a letter drop a shape.
          if (!focusIsOnCanvas() && keyboardFocusIsOnControl()) return;
          event.preventDefault();
          // ⌥⌫ takes a shape out of the middle of a line and joins the line back up.
          deleteSelected({ keepLines: event.altKey });
          return;
        case 'Escape': {
          if (useUiStore.getState().recoveryConnect) {
            useUiStore.getState().setRecoveryConnect(null);
            useUiStore.getState().setQuietEdge(null);
            event.preventDefault();
            return;
          }
          // Mid endpoint drag, Escape cancels that drag (the handle's own listener) — and only that.
          if (useUiStore.getState().reconnectDragActive) return;
          // A linked Junction in hand, or a part being drawn in another view, is put away, and
          // nothing else: Escape backs out one thing.
          if (useUiStore.getState().junctionPlacing) {
            useUiStore.getState().setJunctionPlacing(null);
            return;
          }
          arm(null);
          // The Pencil goes down first: Escape is how you get back to selecting.
          if (useUiStore.getState().pencil) {
            useUiStore.getState().setPencil(null);
            return;
          }
          // Chosen sketch strokes are put down before anything else is.
          if (useUiStore.getState().inkSelection.length > 0) {
            useUiStore.getState().setInkSelection([]);
            return;
          }
          // The Open points panel is a surface you opened, so it closes before anything you were
          // doing on the canvas does. (The open-point popover has its own capture-phase Escape, like
          // every popover.) Only when it is actually on screen: presentation hides the panel without
          // closing it, and consuming a press to shut something invisible would make the first
          // Escape of a walkthrough do nothing at all.
          if (useUiStore.getState().openPointsPanelOpen && state.mode !== 'present') {
            useUiStore.getState().setOpenPointsPanelOpen(false);
            return;
          }
          // The Checks list is the same kind of surface, in the same corner.
          if (useUiStore.getState().checksPanelOpen && state.mode !== 'present') {
            useUiStore.getState().setChecksPanelOpen(false);
            return;
          }
          // And so is the Sources panel.
          if (useUiStore.getState().sourcesPanelOpen && state.mode !== 'present') {
            useUiStore.getState().setSourcesPanelOpen(false);
            return;
          }
          // A presenter's reveal closes first — Escape backs out one thing, not the whole presentation.
          if (
            state.mode === 'present' &&
            revealIn(useUiStore.getState().presentationReveal, presentationScope(state.flowPlayback))
          ) {
            useUiStore.getState().setPresentationReveal(null);
            return;
          }
          if (state.focus.active) state.exitFocus();
          else if (playback.active) {
            playback.stop();
            if (state.mode === 'present') state.setMode('edit');
          }
          // A walk carried into Present is put away first: Escape backs out one thing.
          else if (state.mode === 'present' && state.outage.active) state.endOutage();
          else if (state.mode === 'present') state.setMode('edit');
          // An outage walk is a view you asked for, like a flow's lens: Escape deselects first, and
          // with nothing selected puts the walk away.
          else if (
            state.outage.active &&
            state.selection.nodes.length === 0 &&
            state.selection.edges.length === 0 &&
            !(event.target instanceof Element && event.target.closest('.react-flow__node, .react-flow__edge'))
          ) {
            state.endOutage();
          }
          // What shapes are declared to be is on show the same way, and goes the same way.
          else if (
            state.selection.nodes.length === 0 &&
            state.selection.edges.length === 0 &&
            !(event.target instanceof Element && event.target.closest('.react-flow__node, .react-flow__edge')) &&
            dimensionShown(state, useUiStore.getState().classView)
          ) {
            hideClasses();
          }
          // A chosen flow dimming the canvas is a view you stepped into, so with nothing selected
          // Escape steps back out to the whole diagram — before leaving the shape it lives in. Only
          // while the lens is actually on: an empty flow just created dims nothing, and clearing it
          // would quietly turn off its connector chip's "Add to …". Not from a focused shape or
          // connector either: React Flow's own handler there has already deselected it by now, so
          // the selection reads empty — but deselecting was all that press was for.
          else if (
            state.selection.nodes.length === 0 &&
            state.selection.edges.length === 0 &&
            !(event.target instanceof Element && event.target.closest('.react-flow__node, .react-flow__edge')) &&
            lensFlow(state)
          ) {
            state.setSelectedFlowId(null);
          }
          // Last of all, and only with nothing selected: Escape steps back out of a shape, the way
          // it steps back out of everything else. Anything still selected is what Escape means
          // first — backing out of a room is never what someone wanted from their first press.
          else if (state.selection.nodes.length === 0 && state.selection.edges.length === 0 && state.path.length > 0) {
            void backOut();
          } else state.setSelection({ nodes: [], edges: [] });
          return;
        }
        case 'Tab': {
          // Tab accepts the ghost — and only then. With no offer showing, or with focus anywhere
          // but the canvas itself (a toolbar button, say), Tab stays the browser's: `isEditableTarget`
          // above only knows inputs, so this is the check that keeps focus traversal intact.
          if (event.shiftKey || event.altKey) break;
          if (playback.active || state.focus.active) break;
          const uiState = useUiStore.getState();
          const offer = uiState.continuation;
          // The Pencil hides the ghost; Tab must not add a shape nobody can see.
          if (!offer || offer.trigger !== 'select' || uiState.quickConnect || uiState.openAttachmentDetail || uiState.pencil) break;
          if (!focusIsOnCanvas()) break;
          event.preventDefault();
          state.acceptContinuation(offer);
          return;
        }
        case 'ContextMenu':
          event.preventDefault();
          openContextMenuFromKeyboard();
          return;
        case 'F10':
          if (!event.shiftKey) break; // plain F10 is unclaimed; only the Shift chord opens the menu
          event.preventDefault();
          openContextMenuFromKeyboard();
          return;
        case 'i': {
          // Raise an open point about the selection — the same request the palette's and the context
          // menu's `open-point-add` make. Nothing selected means nothing to be about, so the key
          // falls through unclaimed rather than opening a popover on nothing.
          if (event.shiftKey || event.altKey) break;
          // A shared (read-only) diagram refuses the point the popover would raise, the same reason
          // the palette and context menu don't offer `open-point-add` there.
          if (useUiStore.getState().readOnly) break;
          const targets = openPointTargetsOf(state.selection);
          if (targets.length === 0) break;
          event.preventDefault();
          useUiStore.getState().setOpenPointPopover({ anchor: targets[0]!, targets, creating: true });
          return;
        }
        case 'f':
          // Plain F only — Cmd/Ctrl+F already returned above via the `meta`
          // branch; Shift+F falls through unhandled rather than toggling.
          if (event.shiftKey || event.altKey) break;
          event.preventDefault();
          setFlowPanelOpen(!useUiStore.getState().flowPanelOpen);
          return;
        case 'ArrowUp':
        case 'ArrowDown':
        case 'ArrowLeft':
        case 'ArrowRight': {
          const direction: Direction =
            event.key === 'ArrowLeft' ? 'left' : event.key === 'ArrowRight' ? 'right' : event.key === 'ArrowUp' ? 'up' : 'down';

          if (event.altKey) {
            if (!focusIsOnCanvas()) return;
            event.preventDefault();

            // Alt+Shift+Left/Right: relationship-aware navigation — cycle through the selected
            // node's outgoing (Right) / incoming (Left) neighbors. Up/Down are left unbound here
            // (no equally natural graph meaning); Alt+Up/Down still falls through to plain spatial
            // navigation below.
            if (event.shiftKey && (direction === 'left' || direction === 'right')) {
              const { nodes: selected } = state.selection;
              if (selected.length !== 1) return;
              const selectedId = selected[0]!;
              const relDirection = direction === 'right' ? 'outgoing' : 'incoming';
              const continuingCycle =
                relCycleAnchor.current !== null &&
                relCycleDirection.current === relDirection &&
                relCycleLastLanded.current === selectedId;
              const anchorId = continuingCycle ? relCycleAnchor.current! : selectedId;
              if (!continuingCycle) {
                relCycleAnchor.current = anchorId;
                relCycleDirection.current = relDirection;
                relCycleLastLanded.current = null;
              }
              const next = nextRelationshipNeighbor(seenDocument(state.document), anchorId, relDirection, relCycleLastLanded.current);
              if (!next) return;
              relCycleLastLanded.current = next;
              selectAndReveal(next);
              return;
            }

            relCycleAnchor.current = null;
            relCycleDirection.current = null;
            relCycleLastLanded.current = null;
            const { nodes: selected } = state.selection;
            const originNode =
              selected.length === 1 ? state.document.nodes.find((n) => n.id === selected[0]) : undefined;
            const origin = originNode
              ? centerOf(originNode)
              : screenToFlowPosition(canvasCenter());
            const next = nearestInDirection(shownNodes(state.document.nodes), origin, direction, originNode?.id);
            if (!next) return;
            selectAndReveal(next);
            return;
          }

          // Tabbed onto a button of the toolbar or the status bar, an arrow is a key pressed there: it
          // moved the shapes left selected, as Delete used to remove them (above).
          if (!focusIsOnCanvas() && keyboardFocusIsOnControl()) {
            // Left to itself, Firefox takes the focus off the button and onto the page with the key, and
            // the next arrow was the canvas's again.
            event.preventDefault();
            return;
          }
          const inkChosen = useUiStore.getState().inkSelection;
          if (state.selection.nodes.length === 0 && inkChosen.length > 0) {
            event.preventDefault();
            const step = event.shiftKey ? 10 : 1;
            state.moveInk(inkChosen, direction === 'left' ? -step : direction === 'right' ? step : 0, direction === 'up' ? -step : direction === 'down' ? step : 0);
            return;
          }
          if (state.selection.nodes.length === 0) return;
          event.preventDefault();
          const magnitude = event.shiftKey ? 10 : 1;
          const dx = direction === 'left' ? -magnitude : direction === 'right' ? magnitude : 0;
          const dy = direction === 'up' ? -magnitude : direction === 'down' ? magnitude : 0;
          // Held down, the key repeats faster than a large diagram can plan its connectors: the
          // presses of one frame are applied as one nudge (`nudgeCoalescer.ts`).
          nudges.push(dx, dy, state.selection.nodes);
          return;
        }
        case 'Enter':
        case 'F2': {
          // F2 too: the rename key in Windows, Linux file managers and most editors.
          // Bare Enter only — and only when it is unambiguous what to edit,
          // and nothing else is already claiming keyboard input (the
          // walkthrough and Focus have their own controls; the Quick Connect
          // menu and an open attachment popover have their own Enter/Escape).
          if (event.shiftKey || event.altKey) return;
          if (playback.active || state.focus.active) return;
          const uiState = useUiStore.getState();
          if (uiState.quickConnect || uiState.openAttachmentDetail) return;
          // A part in hand: Enter puts it down in the middle of the view, where the view takes it.
          // The key is the part's while it is held, so it never also opens a name for editing.
          if (event.key === 'Enter' && uiState.junctionPlacing?.part) {
            event.preventDefault();
            drawingKeys?.current.place();
            return;
          }
          const { nodes, edges } = state.selection;
          if (nodes.length === 1 && edges.length === 0) {
            const target = state.document.nodes.find((n) => n.id === nodes[0]);
            if (!target) return;
            event.preventDefault();
            uiState.requestEdit(target.id);
          } else if (edges.length === 1 && nodes.length === 0) {
            event.preventDefault();
            // A connector just drawn keeps its panel closed until asked for; Enter is asking.
            uiState.setQuietEdge(null);
            uiState.requestEdit(edges[0]!);
          } else if (event.key === 'F2' && nodes.length === 0 && edges.length === 0) {
            // Nothing selected: F2 renames the diagram itself. Not Enter — with nothing selected
            // that is too easily a stray press.
            const title = window.document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Diagram title"]:not([readonly])');
            if (!title) return;
            event.preventDefault();
            title.focus();
            title.select();
          }
          return;
        }
        default:
          break;
      }

      // ⇧ + a shape's letter turns the selected shapes into that shape (⇧Q → Queue, ⇧D → Data
      // Store…), keeping their connectors. Shift has to be down: Caps Lock's capital letter still
      // drops a shape rather than converting one.
      if (event.shiftKey && !event.altKey && !meta) {
        const target = presetForShortcut(letter);
        const convertible =
          target !== undefined &&
          isConvertibleType(target.type) &&
          state.selection.nodes.some((id) => {
            const node = state.document.nodes.find((n) => n.id === id);
            return node !== undefined && isConvertibleType(node.type) && node.type !== target.type;
          });
        if (convertible && !playback.active && !state.focus.active && !(!focusIsOnCanvas() && keyboardFocusIsOnControl())) {
          event.preventDefault();
          // Said, with a way back: a name typed over a selected shape starts with ⇧ and a letter too.
          if (!event.repeat) turnSelectedInto(target.type as ConvertibleType);
          return;
        }
      }

      if (event.shiftKey || event.altKey) return;
      // The Pencil: P picks it up to sketch, H highlights, E erases. Each key is one tool: pressed
      // again, it keeps the tool it already has in hand.
      // Read-only canvases and presentations returned above; a view-only collaborator draws nothing.
      if (['p', 'h', 'e'].includes(letter) && !(!focusIsOnCanvas() && keyboardFocusIsOnControl())) {
        if (useUiStore.getState().readOnly) return;
        event.preventDefault();
        if (event.repeat) return;
        // With nothing sketched there is nothing to erase, and an eraser in hand is a canvas that
        // has stopped answering.
        if (letter === 'e' && useUiStore.getState().pencil === null && inkOf(state.document).length === 0) return;
        useUiStore.getState().setPencil(letter === 'p' ? 'pen' : letter === 'h' ? 'highlighter' : 'eraser');
        return;
      }
      // Not while someone is working a control from the keyboard — Tabbed onto a toolbar, panel or
      // popover button, a letter is them moving through it, and dropping a shape at the pointer
      // behind their back is the last thing it means. A button that merely kept focus after a click
      // doesn't count: click Service, press S, and a shape still arrives.
      if (!focusIsOnCanvas() && keyboardFocusIsOnControl()) return;
      const preset = presetForShortcut(letter);
      if (preset) {
        event.preventDefault();
        if (event.repeat) return;
        createAtPointer(preset);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      stopSettling();
      // A press nobody saw applied yet must not be lost with the listener.
      nudges.flush();
    };
  }, [
    arm,
    createAtPointer,
    drawingKeys,
    junctionKeys,
    onPresent,
    openContextMenuFromKeyboard,
    openQuickConnectFromKeyboard,
    playback,
    runChosenKey,
    fitView,
    screenToFlowPosition,
    selectAndReveal,
    setCommandPaletteOpen,
    setExportOpen,
    setFlowPanelOpen,
    setShortcutsOpen,
    zoomIn,
    zoomOut,
    zoomTo,
  ]);
}
