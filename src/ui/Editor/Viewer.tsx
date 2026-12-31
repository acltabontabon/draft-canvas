import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useReactFlow, useViewportStore } from '@xyflow/react';
import { dimensionsOf } from '../../classifications/names';
import { namedKey } from '../../commands/chords';
import { effectiveConnectorText } from '../../document/edgeSemantics';
import { displayNameFor } from '../../document/factory';
import { drawnFor, drawnLookup, shownNodes } from '../../document/folding';
import { linkLabel, webAddress } from '../../document/partContext';
import { CAMERA_MS } from '../../camera/moves';
import { LANDING_MAX_ZOOM } from '../../camera/view';
import { fitCamera } from '../../canvas/depthCamera';
import { ExploreLine } from '../../canvas/ElementInspectorPopover';
import { LinkHost } from '../../canvas/LinkHost';
import { hasInside, pathKey, viewOf } from '../../depth/tree';
import type { DraftDocument } from '../../document/types';
import { collectRooms } from '../../export/rooms';
import { openLink } from '../../host/openLink';
import { readerAttachments, type ReaderContextItem } from '../../share/context';
import type { ElementTarget } from '../../openPoints/locate';
import { announce } from '../../lib/announce';
import { fitPadding } from '../../lib/fitPadding';
import { fullscreenAvailable, isFullscreen, leaveIfEntered, onFullscreenChange, syncFullscreen, toggleFullscreen } from '../../lib/fullscreen';
import { isActivatableTarget, isEditableTarget, overlayAboveCanvasIsOpen } from '../../lib/isEditableTarget';
import { coarsePointer } from '../../lib/pointer';
import { motionMs } from '../../lib/motion';
import { PRODUCT } from '../../product';
import { describeFlowStep } from '../../presentation/flowChrome';
import { useStepVoice } from '../../presentation/useStepVoice';
import { dimensionShown, hideClasses, showClasses } from '../../store/classView';
import { useExplore } from '../../store/explore';
import { nodeIndex } from '../../store/selectors';
import { resolveFlowSteps, type FlowPlaybackController, type FlowPlaybackStep } from '../../presentation/useFlowPlayback';
import { fileOf, useEditorStore } from '../../store/editorStore';
import { useUiStore, viewerReasonIn } from '../../store/uiStore';
import type { DocumentSession } from '../../store/useDocumentSession';
import { ReadOnlyCode } from '../../canvas/AttachmentPresentation';
import { Button } from '../common/Button';
import { BrandMark } from '../common/BrandMark';
import { Icon } from '../common/Icon';
import type { CommandContext } from '../../commands/types';
import { navigateToRoom } from '../../commands/depthNavigation';
import { setViewOnly } from '../../commands/experience';
import { followJunction } from '../../commands/junctions';
import { SharedReaderAttachments, type ReaderAttachmentSelection } from './SharedReaderAttachments';
import { SharedReaderWalkthrough } from './SharedReaderWalkthrough';

/** Air around the shapes an attachment is on, when the camera goes to them. */
const REVEAL_PADDING = fitPadding(0.65);

/**
 * Whose diagram is being read: a snapshot from a share link, the person's own diagram (a window too
 * small to edit in, or their own "View only"), or their place in someone's live session.
 */
type ViewerSource = 'shared' | 'own' | 'session';

/** The one line that says why this is the viewer, in the reader's terms. `null` where the chrome already says it. */
function reasonLine(source: ViewerSource, reason: 'permission' | 'requested' | 'workspace' | null): string | null {
  if (source === 'shared') return 'Shared snapshot · changes to the original are not synced';
  if (source === 'session') return 'Live session · view only. The owner can let you edit.';
  if (reason === 'requested') return 'You chose view only';
  return 'Editing needs a larger window';
}

/**
 * The viewer: what is on screen when a diagram is being read, not drawn. It exists to understand an
 * architecture, so everything here looks, moves about or explains, and nothing changes the diagram.
 *
 * It is chrome only. The canvas under it is the editor's own `<Canvas>`, the same mounted one the
 * editor uses (`EditorScreen`), so the camera, the level, Back and Forward and what is selected are
 * simply where the person is, in both directions. The pieces are rendered into the places
 * `EditorScreen` keeps for them around that canvas (`top`, `below`), from this one component, so
 * they share what is open and what is chosen without the screen having to know.
 */
export function Viewer({ session, playback, top, below, fitOnOpen, following, buildCommandContext, onHome, onExport, onShare, onKeepCopy }: {
  session: DocumentSession;
  playback: FlowPlaybackController;
  top: HTMLElement | null;
  below: HTMLElement | null;
  /** The diagram was opened into the viewer, so it is shown whole. Otherwise the camera is the person's and is left where it is. */
  fitOnOpen: boolean;
  /** A presenter in the live session is being followed: the flow on screen is theirs, and so are its controls. */
  following: boolean;
  buildCommandContext: () => CommandContext;
  onHome: () => void;
  onExport: () => void;
  onShare: () => void;
  onKeepCopy: () => void;
}) {
  const document = useEditorStore((state) => state.document);
  // The whole file as it is now (`fileOf` is kept per room, so this is the same object until the
  // diagram changes): a live diagram's levels and attachments change under a reader, a snapshot's do not.
  const file = useEditorStore((state) => fileOf(state));
  const path = useEditorStore((state) => state.path);
  const selection = useEditorStore((state) => state.selection);
  const selectedFlowId = useEditorStore((state) => state.selectedFlowId);
  const readOnly = useUiStore((state) => state.readOnly);
  const reason = useUiStore(viewerReasonIn);
  const canEdit = useUiStore((state) => state.readOnly === null && state.workspace === 'adequate');
  const source: ViewerSource = readOnly ? (readOnly.collaborative ? 'session' : 'shared') : 'own';
  const rooms = useMemo(() => collectRooms(file), [file]);
  const attachments = useMemo(() => readerAttachments(file), [file]);
  const dimensions = useMemo(() => dimensionsOf(file), [file]);
  const classView = useUiStore((state) => state.classView);
  const classesShown = useEditorStore((state) => dimensionShown(state, classView) !== undefined);
  const { fitView, zoomIn, zoomOut, getViewport } = useReactFlow();
  const zoom = useViewportStore((state) => Math.round(state.transform[2] * 100));
  const viewWidth = useViewportStore((state) => state.width);
  const viewHeight = useViewportStore((state) => state.height);
  const [contentsOpen, setContentsOpen] = useState(false);
  const [elementsOpen, setElementsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [hinted, setHinted] = useState(false);
  const attachmentScope = `${pathKey(path)}:${playback.active ? `${playback.flow?.id}:${playback.stage}:${playback.step}` : 'idle'}`;
  const [attachmentChoice, setAttachmentChoice] = useState<{ scope: string; value: ReaderAttachmentSelection | null } | null>(null);
  const attachmentTrigger = useRef<HTMLElement | null>(null);
  const detailsTrigger = useRef<HTMLElement | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const contentsId = useId();
  const menuId = useId();
  const pendingStep = useRef<{ flowId: string; step: number } | null>(null);
  const chosen = playback.flow ?? playback.flows.find((flow) => flow.id === selectedFlowId) ?? playback.flows[0];
  const readerPadding = fitPadding(0.08);
  const steps = useMemo(() => chosen ? resolveFlowSteps(chosen, document.edges, document.nodes) : [], [chosen, document.edges, document.nodes]);
  const nodesById = useMemo(() => nodeIndex(document.nodes), [document.nodes]);
  const voice = useStepVoice(steps);
  const stories = useMemo(() => steps.map((step) => describeFlowStep(step, nodesById, voice)), [steps, nodesById, voice]);
  const node = selection.nodes.length === 1 && selection.edges.length === 0 ? nodesById.get(selection.nodes[0]!) : undefined;
  const edge = selection.edges.length === 1 && selection.nodes.length === 0 ? document.edges.find((entry) => entry.id === selection.edges[0]) : undefined;
  const { flow: liveFlow, steps: liveSteps, goTo } = playback;
  const playbackActive = playback.active;

  // A step's default detail is derived; a reader's explicit choice wins for that step only.
  const stepAttachment = attachmentForStep(playback.current, attachments, path);
  const attachment = attachmentChoice?.scope === attachmentScope ? attachmentChoice.value : stepAttachment;
  const setAttachment = (value: ReaderAttachmentSelection | null) => {
    const state = useEditorStore.getState();
    const flow = state.flowPlayback;
    const scope = `${pathKey(state.path)}:${flow.active ? `${flow.flowId}:${flow.stage ?? 'step'}:${flow.step}` : 'idle'}`;
    setAttachmentChoice({ scope, value });
  };
  const closeAttachment = () => { setAttachment(null); attachmentTrigger.current?.focus(); };
  const closeDetails = () => {
    // A question asked of this shape ("Reaches 3") is answered on the canvas: put away with it.
    if (useEditorStore.getState().focus.active) useEditorStore.getState().exitFocus();
    useEditorStore.getState().setSelection({ nodes: [], edges: [] });
    detailsTrigger.current?.focus();
    detailsTrigger.current = null;
  };

  // Opened into the viewer, the diagram is shown whole, and kept whole as the window settles, until
  // the reader moves it. Come to from the editor (the window was made smaller, "View only" was
  // chosen), the camera is where the person left it: it is theirs already, and is not taken.
  const opened = useRef(fitOnOpen);
  useLayoutEffect(() => {
    useUiStore.getState().setPresentation({ framing: opened.current ? 'guided' : 'manual' });
  }, []);

  // The room a level change is on its way to, which it will land already framed for the reader
  // (`visit`). Until it has, the fit below stands aside: it must not frame that room a second time,
  // nor refit the room being left because the walkthrough in it was stopped on the way out.
  const landedRoom = useRef<string | null>(null);
  /** Whether the view on screen is one a level change landed (`LANDING_MAX_ZOOM`), not one the reader asked to have fitted. */
  const landedAtFullSize = useRef(false);
  useEffect(() => {
    if (landedRoom.current !== null) {
      if (landedRoom.current === pathKey(path)) landedRoom.current = null;
      return;
    }
    if (playbackActive || viewWidth <= 0 || viewHeight <= 0) return;
    if (useUiStore.getState().presentation.framing === 'manual') return;
    // A level that was landed is shown no closer than it is drawn, and stays so when the pane
    // changes size under it; the reader's own Fit diagram goes as close as the pane allows.
    if (landedAtFullSize.current) {
      // The landing was already fitted for the pane the level lands in (`visit`'s `refit`), with
      // these inputs. When the pane settles after it (the heading laying out), fitting again
      // changed nothing a reader could see and was a second camera move: found in Firefox, as a
      // move of 0.008px.
      const fit = fitCamera(shownNodes(useEditorStore.getState().document.nodes), { width: viewWidth, height: viewHeight }, readerPadding, LANDING_MAX_ZOOM);
      const now = getViewport();
      if (fit && Math.abs(fit.x - now.x) < 0.5 && Math.abs(fit.y - now.y) < 0.5 && Math.abs(fit.zoom - now.zoom) < 1e-3) return;
    }
    void fitView({ padding: readerPadding, duration: 0, ...(landedAtFullSize.current ? { maxZoom: LANDING_MAX_ZOOM } : {}) });
  }, [playbackActive, viewWidth, viewHeight, path, readerPadding, fitView, getViewport]);

  useEffect(() => {
    const pending = pendingStep.current;
    if (!pending || liveFlow?.id !== pending.flowId || liveSteps.length === 0) return;
    pendingStep.current = null;
    goTo(pending.step);
  }, [liveFlow?.id, liveSteps, goTo]);

  // A share link that starts on a flow opens on its walkthrough. Read here, where a walkthrough is
  // a reading (`pickFlow`), not through Present: the viewer never presents.
  const introduction = useUiStore((state) => state.sharedFlowIntroduction);
  const { pickFlow } = playback;
  useEffect(() => {
    if (!introduction || introduction.documentId !== fileOf(useEditorStore.getState()).metadata.id) return;
    const frame = requestAnimationFrame(() => {
      useUiStore.setState({ sharedFlowIntroduction: null });
      pickFlow(introduction.flowId);
    });
    return () => cancelAnimationFrame(frame);
  }, [introduction, pickFlow]);

  // The example, opened from What's New to be followed: the same reading, owed to that one diagram.
  const walkthroughOwed = useUiStore((state) => state.exampleWalkthrough);
  useEffect(() => {
    if (!walkthroughOwed || walkthroughOwed !== fileOf(useEditorStore.getState()).metadata.id) return;
    const frame = requestAnimationFrame(() => {
      useUiStore.setState({ exampleWalkthrough: null });
      const flowId = fileOf(useEditorStore.getState()).flows[0]?.id;
      if (flowId) pickFlow(flowId);
    });
    return () => cancelAnimationFrame(frame);
  }, [walkthroughOwed, pickFlow]);

  // A walkthrough belongs to the viewer. Leaving the viewer ends it: the editor has its own way to present.
  const { stop } = playback;
  useEffect(() => () => { if (useEditorStore.getState().flowPlayback.active && useEditorStore.getState().mode === 'edit') stop(); }, [stop]);

  // A walkthrough read on the whole screen. Offered with the walkthrough's own controls and only
  // where the window can be made so; followed, not held, because the browser's own key and the
  // system's controls change it without asking anyone here. Entered only from a press or a key
  // (`toggleScreen`), and given back when the walkthrough's controls go, if it was taken from them.
  const guided = Boolean(chosen) && !following;
  const fullScreenNow = useSyncExternalStore(onFullscreenChange, isFullscreen, () => false);
  const fullScreen = fullscreenAvailable() ? fullScreenNow : null;
  useEffect(() => {
    if (!guided) return;
    // Where a shell is asked, what it last said may be old by now.
    void syncFullscreen();
    return () => { void leaveIfEntered(); };
  }, [guided]);
  const toggleScreen = () => {
    if (!fullscreenAvailable()) return;
    void toggleFullscreen().then((on) => announce(on ? 'Full screen' : 'Full screen off'));
  };

  // The reading mode and whether Contents is open are states of the whole screen: the styles lay
  // the viewer out by them, on the editor's own root element.
  useLayoutEffect(() => {
    // Found from the place this viewer was given, which exists by now; the root's own ref is not
    // attached yet when a child's first layout effect runs.
    const element = top?.closest<HTMLElement>('.dc-editor');
    if (!element) return;
    element.dataset.readingMode = chosen ? 'guided' : 'focus';
    if (contentsOpen) element.dataset.contents = 'true';
    else delete element.dataset.contents;
    return () => {
      delete element.dataset.readingMode;
      delete element.dataset.contents;
    };
  }, [top, chosen, contentsOpen]);

  const fit = () => {
    if (playback.active) playback.overview();
    else {
      useUiStore.getState().setPresentation({ framing: 'guided' });
      landedAtFullSize.current = false;
      void fitView({ padding: readerPadding, duration: motionMs(CAMERA_MS.reader) });
    }
  };
  const changeZoom = (direction: 'in' | 'out') => {
    useUiStore.getState().setPresentation({ framing: 'manual' });
    void (direction === 'in' ? zoomIn : zoomOut)({ duration: motionMs(CAMERA_MS.zoom) });
  };
  const next = () => {
    if ((!playback.active || playback.stage === 'closing') && chosen) jump(1);
    else playback.next();
  };
  const previous = () => playback.previous();
  const jump = (step: number) => {
    if (!chosen) return;
    if (!playback.active || playback.flow?.id !== chosen.id) {
      pendingStep.current = { flowId: chosen.id, step };
      playback.pickFlow(chosen.id);
    } else playback.goTo(step);
  };
  /**
   * Goes to another level. Where the camera stops is worked out before the room changes and handed
   * to it as its landing (`uiStore.arrival`): the whole room fitted as the reader fits, or, with
   * `show`, the shapes an attachment is on. It used to change rooms, land as the editor frames a
   * room, and then be fitted again here: two moves for one.
   */
  const visit = async (roomPath: readonly string[], show?: (room: DraftDocument) => readonly string[]) => {
    const room = viewOf(fileOf(useEditorStore.getState()), roomPath);
    const pane = { width: viewWidth, height: viewHeight };
    const ids = room && show ? show(room) : null;
    // A fit either way, so it is worked out again for the pane the room lands in: the heading above
    // the canvas gains a line inside a level, and the pane is that much shorter by then.
    const refit = ids ? { padding: REVEAL_PADDING, closest: LANDING_MAX_ZOOM, ids } : { padding: readerPadding, closest: LANDING_MAX_ZOOM };
    const landing = !room ? null : fitCamera(ids ? ids.flatMap((id) => drawnLookup(room.nodes).get(id) ?? []) : shownNodes(room.nodes), pane, refit.padding, refit.closest);
    landedRoom.current = landing && pathKey(roomPath) !== pathKey(useEditorStore.getState().path) ? pathKey(roomPath) : null;
    pendingStep.current = null;
    setAttachment(null);
    playback.stop();
    useUiStore.getState().setPresentation({ framing: 'guided' });
    // A snapshot's reader has its own list of levels and nothing to go back through. The person's
    // own diagram keeps the way back: the same Back and Forward the editor has, and still has
    // when editing returns.
    const arrived = await navigateToRoom(roomPath, { ...(source === 'shared' ? { unrecorded: true } : {}), ...(landing ? { landing, refit } : {}) });
    if (!arrived) landedRoom.current = null;
    else if (landing) landedAtFullSize.current = true;
    setContentsOpen(false);
    return arrived && landing !== null;
  };
  const revealAttachment = async (item: ReaderContextItem, target: ElementTarget, reveal = false) => {
    const active = window.document.activeElement;
    if (active instanceof HTMLElement && !active.closest('.dc-reader-attachment-card')) attachmentTrigger.current = active;
    const changedRoom = pathKey(target.path) !== pathKey(useEditorStore.getState().path);
    // What the attachment is on: a shape, or the two shapes its connector runs between.
    const on = (room: Pick<DraftDocument, 'edges'>): string[] => {
      const edge = target.kind === 'edge' ? room.edges.find((entry) => entry.id === target.id) : undefined;
      return edge ? [edge.source, edge.target] : target.kind === 'node' ? [target.id] : [];
    };
    // In another level, the room change lands on them itself.
    const landed = changedRoom ? await visit(target.path, on) : false;
    const editor = useEditorStore.getState();
    editor.setSelection({ nodes: [], edges: [] });
    setAttachment({ id: item.id, target });
    if (!reveal && !changedRoom) return;
    useUiStore.getState().setPresentation({ framing: 'manual' });
    if (landed) return;
    // As they are drawn: a shape inside a collapsed boundary is its card.
    const ids = [...new Set(on(editor.document).map((id) => drawnFor(editor.document.nodes, id)))];
    requestAnimationFrame(() => { void fitView({ nodes: ids.map((id) => ({ id })), padding: REVEAL_PADDING, maxZoom: 1, duration: motionMs(CAMERA_MS.reader) }); });
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (menuOpen) { setMenuOpen(false); menuButton.current?.focus(); return; }
        closeAttachment();
        setContentsOpen(false);
        if (useEditorStore.getState().focus.active) useEditorStore.getState().exitFocus();
        // One thing at a time: what was picked out of the legend first, then the legend.
        else hideClasses();
        useEditorStore.getState().setSelection({ nodes: [], edges: [] });
        return;
      }
      if (isEditableTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      // With Export or Share open over the diagram, an arrow told the next step behind it.
      if (overlayAboveCanvasIsOpen()) return;
      // The window's key, taken with a control focused too: a letter is not a button's, and the
      // press that made the walkthrough the whole screen leaves the focus on its button.
      if (namedKey(event).toLowerCase() === 'f' && !event.shiftKey && !menuOpen && guided && fullScreen !== null) { event.preventDefault(); toggleScreen(); return; }
      if (isActivatableTarget(event.target)) return;
      if (event.key === 'ArrowRight' && chosen) { event.preventDefault(); next(); }
      else if (event.key === 'ArrowLeft' && playback.active) { event.preventDefault(); previous(); }
      else if (event.key === ' ' && chosen) { event.preventDefault(); next(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // A press anywhere else puts Contents and the menu away: the diagram is what was reached for.
  useEffect(() => {
    if (!contentsOpen && !menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (contentsOpen && !target?.closest('.dc-reader-sidebar, .dc-reader-toggle')) setContentsOpen(false);
      if (menuOpen && !target?.closest('.dc-reader-menu, .dc-reader-menu-button')) setMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [contentsOpen, menuOpen]);

  // What had the focus when a shape was chosen gets it back when its details are put away.
  const detailId = node?.id ?? edge?.id ?? null;
  useEffect(() => {
    if (!detailId) return;
    setHinted(true);
    const active = window.document.activeElement;
    if (!detailsTrigger.current && active instanceof HTMLElement && !active.closest('.dc-reader-details')) detailsTrigger.current = active;
  }, [detailId]);

  const currentRoom = rooms.find((room) => pathKey(room.path) === pathKey(path));
  const detailTitle = node ? displayNameFor(node) : edge ? effectiveConnectorText(edge) || 'Connector' : '';
  const title = document.metadata.title || fileOf(useEditorStore.getState()).metadata.title || 'Untitled diagram';
  const mode = chosen ? 'Guided reader' : 'Focus view';
  const why = reasonLine(source, reason);
  const choose = (run: () => void) => () => { setMenuOpen(false); run(); };
  const links = node?.links ?? [];
  // What the arrows say about this part: what it reaches, what reaches it, the flows it is in. The
  // editor's own line, asked the same way. Its references open in the editor's panel, which is not here.
  const exploring = useExplore(node?.id ?? null);
  const explore = useMemo(() => (exploring ? { ...exploring, sources: [] } : null), [exploring]);

  const header = (
    <>
      <header className="dc-reader-header">
        {source === 'shared' ? (
          <span className="dc-reader-brand"><BrandMark /><span className="dc-reader-brand-name">{PRODUCT.name}</span></span>
        ) : (
          <span className="dc-reader-brand" data-own="">
            <Button variant="quiet" icon="arrowLeft" aria-label={source === 'session' ? 'Leave the session' : 'Back to your diagrams'} onClick={onHome} />
            <BrandMark /><span className="dc-reader-brand-name">{PRODUCT.name}</span>
          </span>
        )}
        <div className="dc-reader-header-actions">
          <Button className="dc-reader-toggle" icon="alignLeft" active={contentsOpen} aria-expanded={contentsOpen} aria-controls={contentsId} onClick={() => setContentsOpen(!contentsOpen)}><span className="dc-reader-action-label">Contents</span></Button>
          {attachments.length > 0 && <Button icon="file" active={attachment !== null} aria-expanded={attachment !== null} onClick={() => {
            if (attachment) { setAttachment(null); return; }
            const first = attachments.find((item) => item.targets.some((target) => pathKey(target.path) === pathKey(path))) ?? attachments[0]!;
            const target = first.targets.find((target) => pathKey(target.path) === pathKey(path)) ?? first.targets[0];
            if (target) void revealAttachment(first, target, true);
          }}><span className="dc-reader-action-label">Attachments</span></Button>}
          {/* Only in a diagram that classifies something; which of several is chosen in the legend itself. */}
          {dimensions.length > 0 && <Button icon="tag" active={classesShown} aria-pressed={classesShown} onClick={() => (classesShown ? hideClasses() : showClasses(dimensions[0]!.name))}><span className="dc-reader-action-label">Classifications</span></Button>}
          {source === 'shared' && session.sharedLink && <Button variant="quiet" icon="lock" onClick={session.sharedLink.lock}>Lock</Button>}
          {source === 'shared' && <Button variant="quiet" icon="close" aria-label="Close shared diagram" onClick={() => void session.closeDocument()} />}
          {/* The person chose to look, in a window they can draw in: the way back is one press, in plain sight. */}
          {source === 'own' && reason === 'requested' && canEdit && <Button variant="solid" icon="pencil" onClick={() => setViewOnly(false)}>Edit</Button>}
          {source !== 'shared' && (
            <>
              <Button ref={menuButton} className="dc-reader-menu-button" variant="quiet" icon="more" aria-label="More" aria-haspopup="menu" aria-expanded={menuOpen} aria-controls={menuId} onClick={() => setMenuOpen(!menuOpen)} />
              {menuOpen && (
                <div className="dc-reader-menu" id={menuId} role="menu" aria-label="More">
                  {/* Why this is the viewer, once, where someone looking for a way to edit will look. */}
                  {why && <p className="dc-reader-menu-note">{why}</p>}
                  {source === 'own' && <button type="button" role="menuitem" onClick={choose(onShare)}><Icon name="external" size={14} />Share a read-only link…</button>}
                  <button type="button" role="menuitem" onClick={choose(onExport)}><Icon name="export" size={14} />Export…</button>
                  {source === 'session' && window.isSecureContext && <button type="button" role="menuitem" onClick={choose(onKeepCopy)}><Icon name="file" size={14} />Make an editable copy</button>}
                </div>
              )}
            </>
          )}
        </div>
      </header>
      <section className="dc-reader-heading" aria-label={mode}>
        <div>
          <p className="dc-reader-eyebrow">{source === 'shared' ? 'Shared diagram' : source === 'session' ? 'Live session' : 'Your diagram'}<span aria-hidden="true"> / </span><span>{mode}</span></p>
          <h1>{title}</h1>
          {path.length > 0 && <nav aria-label="Current level"><button type="button" onClick={() => void visit([])}>Overview</button><span> / {currentRoom?.owners.map(displayNameFor).join(' / ')}</span></nav>}
        </div>
        <span className="dc-reader-view-only"><Icon name="present" size={14} />View only</span>
      </section>
    </>
  );

  const panels = (
    <>
      <aside className="dc-reader-sidebar" id={contentsId} aria-label="Diagram contents">
        <header className="dc-reader-sidebar-heading"><h2 className="dc-reader-label">Explore</h2><Button className="dc-reader-sidebar-close" icon="close" variant="quiet" aria-label="Close contents" onClick={() => setContentsOpen(false)} /></header>
        <nav className="dc-reader-levels" aria-label="Diagram levels">{rooms.map((room) => <button key={pathKey(room.path)} type="button" aria-current={pathKey(room.path) === pathKey(path) ? 'location' : undefined} style={{ paddingInlineStart: 10 + Math.min(room.path.length, 6) * 12 }} onClick={() => void visit(room.path)}><Icon name={room.path.length ? 'forward' : 'overview'} size={14} /><span>{room.owners.at(-1) ? displayNameFor(room.owners.at(-1)!) : 'Diagram overview'}</span></button>)}</nav>
        <button type="button" className="dc-reader-browse" aria-expanded={elementsOpen} onClick={() => setElementsOpen(!elementsOpen)}>Browse shapes <Icon name={elementsOpen ? 'up' : 'down'} size={12} /></button>
        {elementsOpen && <ul className="dc-reader-elements">{document.nodes.map((entry) => <li key={entry.id}><button type="button" onClick={() => useEditorStore.getState().setSelection({ nodes: [entry.id], edges: [] })}>{displayNameFor(entry)}</button></li>)}</ul>}
      </aside>
      <SharedReaderAttachments items={attachments} selected={attachment} onSelect={(item, target, reveal) => void revealAttachment(item, target, reveal)} onClose={closeAttachment} />
      {chosen && !following && <SharedReaderWalkthrough key={chosen.id} flow={chosen} stories={stories} playback={playback} availableHeight={viewHeight} fullScreen={fullScreen} onFullScreen={toggleScreen} onJump={jump} onNext={next} onPrevious={previous} />}
      {(node || edge) && (
        <section className="dc-reader-details" aria-label="Element details">
          <div>
            <h2>{detailTitle}</h2>
            {node?.technology && <p className="dc-reader-muted">{node.technology}</p>}
            {node?.classifications && <p className="dc-reader-muted">{Object.entries(node.classifications).map(([dimension, value]) => `${dimension}: ${value}`).join(' · ')}</p>}
            <p>{node ? node.description || ((node.type === 'note' || node.type === 'text') ? node.text : '') : edge?.label || effectiveConnectorText(edge!)}</p>
            {node?.code && <ReadOnlyCode code={node.code} language={node.language ?? 'plaintext'} />}
            {node && explore && <ExploreLine nodeId={node.id} reading={explore} inside={null} onSources={() => {}} buildCommandContext={buildCommandContext} />}
            {links.length > 0 && (
              <ul className="dc-reader-links" aria-label="Links">
                {links.map((link) => (
                  <li key={link.url}>
                    <button type="button" className="dc-part-link" title={link.url} onClick={() => { const url = webAddress(link.url); if (url) openLink(url); }}>
                      <span className="dc-part-link-title">{linkLabel(link)}</span>
                      <LinkHost link={link} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            {node && hasInside(node) && <Button icon="forward" onClick={() => void visit([...path, node.id])}>Look inside</Button>}
            {node?.link && <Button icon="forward" onClick={() => void followJunction(buildCommandContext(), node.id)}>Go to where it continues</Button>}
            <Button icon="close" variant="quiet" aria-label="Close details" onClick={closeDetails} />
          </div>
        </section>
      )}
      <footer className="dc-reader-footer">
        {/* Said as it becomes true: a collaborator made view-only hears it, as they did from the editor's banner. */}
        {why && <span role={source === 'session' ? 'status' : undefined}>{why}</span>}
        {source === 'shared' && <span>{session.sharedLink ? <><Icon name="lock" size={12} />Passphrase protected</> : 'Made with Draft Canvas'}</span>}
      </footer>
    </>
  );

  return (
    <>
      {document.nodes.length === 0 && <p className="dc-reader-empty">{source === 'shared' ? 'This shared diagram has no shapes.' : path.length > 0 ? 'Nothing is drawn inside this shape yet.' : 'Nothing is drawn here yet.'}</p>}
      {!hinted && document.nodes.length > 0 && !playbackActive && attachment === null && !classesShown && <p className="dc-reader-hint" aria-hidden="true">{coarsePointer() ? 'Tap' : 'Click'} a shape to see its details</p>}
      <div className="dc-reader-camera"><Button icon="overview" aria-label="Fit diagram" onClick={fit} /><Button aria-label="Zoom out" onClick={() => changeZoom('out')}>−</Button><span>{zoom}%</span><Button icon="plus" aria-label="Zoom in" onClick={() => changeZoom('in')} /></div>
      {top && createPortal(header, top)}
      {below && createPortal(panels, below)}
    </>
  );
}

function attachmentForStep(step: FlowPlaybackStep | null, attachments: ReaderContextItem[], path: readonly string[]): ReaderAttachmentSelection | null {
  if (!step) return null;
  const candidates = [
    ...step.edges.map((edge) => ({ kind: 'edge', id: edge.id })),
    ...step.edges.map((edge) => ({ kind: 'node', id: edge.target })),
    ...step.extraNodes.map((node) => ({ kind: 'node', id: node.id })),
    ...step.edges.map((edge) => ({ kind: 'node', id: edge.source })),
  ];
  for (const candidate of candidates) {
    const item = attachments.find((entry) => !entry.point?.resolved && entry.targets.some((target) => target.id === candidate.id && target.kind === candidate.kind && pathKey(target.path) === pathKey(path)));
    const target = item?.targets.find((target) => target.id === candidate.id && target.kind === candidate.kind);
    if (item && target) return { id: item.id, target };
  }
  return null;
}
