import { playbackFlowOf } from '../document/sequenceFlow';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import { NodeResizer, useReactFlowStoreApi, useUpdateNodeInternals, type NodeProps, type OnResizeStart } from '@xyflow/react';
import { namedKey } from '../commands/chords';
import { builtInKeyStands } from '../commands/keymap';
import { displayNameFor, maxSizeFor } from '../document/factory';
import { canCollapse } from '../document/collapse';
import { foldedInside, isFolded, openPointsDrawn, tierDrawn } from '../document/folding';
import { lensNodeTier, nodeTierInPlayback, type ExplainTier } from '../document/flow';
import { REVEAL_MOST_MS } from '../camera/moves';
import { boundaryOffer, type BoundaryOffer } from '../lib/boundaryOffer';
import { leaveField } from '../lib/leaveField';
import { motionMs, prefersReducedMotion } from '../lib/motion';
import { nodeBuildUp, nodeRevealWait, type RevealWait } from '../presentation/buildUp';
import { stepContextOf } from '../presentation/stepContext';
import { arrivalFor, waitForArrival } from '../presentation/stepSignal';
import { ClassTag } from './ClassTag';
import { useHeldForLanding } from './buildUpArrival';
import { selectionFlipped } from './bulkSelection';
import { normalizeNoteText } from '../document/noteText';
import { updateNode } from '../document/operations';
import { anchorBandOf, bandKey, bandWords } from '../document/queueGeometry';
import { shapeKindOf } from '../document/style';
import type { DraftNode } from '../document/types';
import {
  CODE_LAYOUT,
  NOTE_ACCENTS,
  NOTE_AUTO_MAX_HEIGHT,
  TEXT_AUTO_MAX_HEIGHT,
  boundaryTitleX,
  describeContext,
  describeNode,
  fontForTextNode,
  naturalCodeSize,
  naturalNoteHeight,
  naturalTextHeight,
  noteLayout,
  textPaddingOf,
  describeSequenceFrame,
  sequenceLayoutFor,
  boundaryHeaderTextBox,
} from '../nodes/describe';
import { SequenceOverlay } from './sequence/SequenceOverlay';
import { SequenceStepLayer } from './sequence/SequenceStepLayer';
import { activeTextEditor, handleMarkdownKey } from './textEditor';
import { wordsFoot } from '../nodes/contact';
import { nodeReading } from '../nodes/readings';
import { handleAnchorsOf } from '../edges/routing';
import { beginClipScope, emitDisplayList } from '../render/svg/emit';
import { useSettle } from './useContinuation';
import { DragCapsule } from './DragCapsule';
import { DraftHandle } from './DraftHandle';
import { handleLayout, measureNow, NO_HANDLES, remeasure } from './handlePlaces';
import { useConnectingHandles } from './useConnectingHandles';
import { holdStill } from './liveCamera';
import { beginResize, cancelResize, endResize, resizeInHand } from './resizeGesture';
import { minResizeSizeFor } from './resizeSnap';
import { FONTS, LINE_HEIGHTS, cssFont } from '../render/text/fonts';
import type { Shape } from '../render/displayList';
import { tagShown } from '../store/classView';
import { isNodeFocused, lensFlow, useEditorStore, type EditorStore } from '../store/editorStore';
import { holdWords, letGoOfWords } from '../store/wordsInHand';
import { accentOf, type Theme } from '../render/theme/tokens';
import { junctionPeerCount } from '../store/junctions';
import { drawingPeerCount } from '../store/appearances';
import { focusedSet } from '../store/standing';
import { sameMarkPlace } from './sameMark';
import '../styles/appearances.css';
import '../styles/standing.css';
import { useUiStore } from '../store/uiStore';
import { useAuthoring } from '../store/authoring';
import { useDiagramStyle } from './useDiagramStyle';
import { useThemeValue } from '../theme/useTheme';
import { SvgSurface } from './SvgSurface';
import { layerBehind } from './insideMark';
import { emphasisColorOf, emphasisOf } from './emphasis';
import { anyDrawn, drawnNode, ofDrawn } from '../store/drawn';
import { outageNodeReading, outageOfMany } from '../store/outage';
import { FOLD_ROOM, FoldToggle } from './FoldToggle';
import { OpenPointMarker } from './OpenPointMarker';
import { unresolvedOpenPointsFor } from '../document/openPoints';
import { attachmentTabWidth, markerRail, RAIL_SIZE } from '../document/markerRail';
import { describeAttachmentTab } from '../edges/attachmentChips';
import { isImeKeyEvent } from '../lib/isEditableTarget';
import { count } from '../lib/plural';
import { returnFocusToCanvas } from './canvasFocus';
import { TechnologyDetails } from './TechnologyDetails';
import { useTechnologyIcon, useTechnologyRevision } from './useTechnologyIcon';
import { markTechnology, nodeTechnologyIcon } from '../nodes/technology';
import { presentationScope, toggledReveal } from '../presentation/presentationAttachments';

/**
 * One component renders every node type.
 *
 * The visual comes entirely from `describeNode`, so adding a node type means
 * writing one pure function — there is no per-type React component to keep in
 * step with the exporter. What lives here is only the interactive chrome:
 * connection handles, the resize frame, and the inline editor. None of that is
 * representable in a display list, which is exactly why it cannot leak into an
 * exported image.
 */
/** How far past a shape's box its emphasis may reach (`canvas.css` positions `.dc-emphasis` by the
 *  same amount): the heavier outline plus the halo's full extent, so neither is ever clipped. */
const EMPHASIS_BLEED = 12;

export const DraftNodeView = memo(function DraftNodeView({ id, selected, width, height }: NodeProps) {
  // As it is drawn: a collapsed boundary with the words for what it holds.
  const node = useEditorStore((state) => drawnNode(state, id));
  const folded = isFolded(node);
  const mode = useEditorStore((state) => state.mode);
  // Whether the diagram is being drawn (`store/authoring.ts`): two booleans, so a shape re-renders
  // only when the answer changes. `mode` is asked only by what presenting itself changes.
  const authoring = useAuthoring();
  // A string, not an object: the selector runs for every node on every store
  // change, and only the nodes whose tier actually flips re-render.
  const explainTier = useEditorStore((state) => explainTierFor(state, id));
  // A flow built up as it is told: not in the picture yet, or just come into it (`presentation/buildUp.ts`).
  const toldBuildUp = useEditorStore((state) => buildUpOfDrawn(state, id));
  // A shape an arriving connector points at appears as the line reaches it, not ahead of it. Only
  // on the way in (unseen, then arriving), and let go of once the reveal is over, so nothing the
  // step does afterwards is held back by it.
  const revealWait = useEditorStore((state) => ofDrawn(state, id, (each) => nodeRevealWait(state, each)));
  // The step a walkthrough lands on in a new room mounts this shape already arriving. One that
  // waits for a line is kept out of the picture until the room has landed and then comes in as
  // below (`buildUpArrival.ts`); one that waits for nothing is simply there with the room.
  const buildUp = useHeldForLanding('node', id, toldBuildUp === 'arriving' && revealWait !== null) ? 'unseen' : toldBuildUp;
  const [buildUpBefore, setBuildUpBefore] = useState(buildUp);
  const [waitingFor, setWaitingFor] = useState<RevealWait | null>(null);
  if (buildUpBefore !== buildUp) {
    setBuildUpBefore(buildUp);
    setWaitingFor(buildUpBefore === 'unseen' && buildUp === 'arriving' && !prefersReducedMotion() ? revealWait : null);
  }
  useEffect(() => {
    if (!waitingFor) return;
    const timer = window.setTimeout(() => setWaitingFor(null), motionMs(REVEAL_MOST_MS));
    return () => window.clearTimeout(timer);
  }, [waitingFor]);
  // Its part in the step being explained (where the signal leaves from, where it arrives, or the
  // boundary it crosses) — a string, for the same reason as the tier; `null` everywhere else.
  const explainRole = useEditorStore((state) => explainRoleFor(state, id));
  // The emphasis is remounted on this key: per transition where the signal arrives, so the arrival
  // plays once for each; constant where it leaves from, so a shape that stays the source across
  // steps holds still. `null` (no emphasis) for a crossed boundary and for everything else.
  const emphasisKey = useEditorStore((state) => {
    const role = explainRoleFor(state, id);
    if (role === 'target' || role === 'both') return stepContextOf(state)?.transitionKey ?? null;
    if (role === 'source') return 'source';
    return null;
  });
  // How the step's signal lands here (`presentation/interaction.ts`): a string, and `null` for
  // every shape nothing is on its way to.
  const arrival = useEditorStore((state) => ofDrawn(state, id, (each) => arrivalFor(state, each)));
  // Where the connector on its way here waits for another of the step to land first, the answer
  // waits with it: a number, 0 for nearly every shape.
  const arrivalWait = useEditorStore((state) => ofDrawn(state, id, (each) => waitForArrival(state, each) || null) ?? 0);
  // A step landed on in another room is told when the room is there (see `DraftEdgeView`): the
  // arrival is keyed again as the room lands, so it answers the signal that then sets off.
  // `false` for every shape nothing is on its way to, so a room change re-renders only those.
  const heldForLanding = useUiStore((state) => emphasisKey !== null && emphasisKey !== 'source' && state.presentation.crossing);
  // During an outage walk: what the outage does to this shape — a string out of the room's one
  // memoized reading (`store/outage.ts`), so only the shapes whose state changes re-render.
  const outageReading = useEditorStore((state) => outageOfDrawn(state, id));
  const focused = useEditorStore((state) => anyDrawn(state, id, (each) => isNodeFocused(state.focus, each)));
  const lensMember = useEditorStore((state) => lensMemberFor(state, id));
  const theme = useThemeValue();
  const lensAccent = useEditorStore((state) => lensAccentFor(state, theme, id));
  const diagramStyle = useDiagramStyle();
  const updateNodeInternals = useUpdateNodeInternals();
  const { optionsStore, nodesStore } = useReactFlowStoreApi();
  // A boolean, not the id itself: every node's selector runs on every drag
  // frame, so only the two nodes whose armed state actually flips re-render.
  const isAttachTarget = useUiStore((state) => state.attachArmedTarget === id);
  // The object, not a boolean, because the capsule is drawn from its grab offset — but only for
  // the one node being carried. Every other node reads a stable `null` and never re-renders,
  // which is the same discipline as `isAttachTarget` above with one extra step.
  const capsule = useUiStore((state) => (state.dragCapsule?.nodeId === id ? state.dragCapsule : null));
  // Same boolean-not-id discipline as `isAttachTarget` — see its comment.
  const reconnectHandle = useUiStore((state) => state.reconnectHoverTarget === id ? state.reconnectHoverHandle : null);
  const isReconnectTarget = useUiStore((state) => state.reconnectHoverTarget === id);
  const jumpFlash = useUiStore((state) => state.jumpFlashId === id);
  // A move its position lock just refused. A boolean per shape, from one set lookup.
  const lockRefused = useUiStore((state) => state.lockRefused?.has(id) ?? false);
  const traced = useUiStore((state) => state.traceIds?.has(id) ?? false);
  const settling = useSettle(id);
  // Just placed, pasted, undone back or added by someone else: settles in once. Changed in place by
  // an undo or redo: a brief pulse says what the step touched. See `useChangeFeedback.ts`.
  const arriving = useUiStore((state) => state.arrivingIds.has(id));
  const changed = useUiStore((state) => state.changedIds.has(id));
  // One subscription for all of this shape's handles (see `DraftHandle.tsx`).
  const connecting = useConnectingHandles(id);
  const popoverOpen = useUiStore(
    (state) => state.openAttachmentDetail?.hostKind === 'node' && state.openAttachmentDetail?.hostId === id,
  );
  const editRequested = useUiStore((state) => state.editRequestId === id);
  // Identity-stable out of a per-document index (`unresolvedIndex`), so this costs every node one
  // map lookup per store update and re-renders only the nodes whose own points changed.
  const openPoints = useEditorStore((state) => unresolvedOpenPointsFor(openPointsDrawn(state.document), { kind: 'node', id }));
  // A linked Junction (`DraftNode.link`): how many other places its group is drawn in, and whether
  // its group is the one being pointed out. Two lookups each, and constant for every other shape
  // (`store/junctions.ts`). Canvas chrome only: an export draws the Junction and its label.
  const linkPeers = useEditorStore((state) => junctionPeerCount(state, node?.link));
  const linkPointed = useUiStore((state) => state.junctionPeerLink !== null && state.junctionPeerLink === node?.link);
  // A part drawn in more than one view (`DraftNode.same`): how many other drawings it has. One
  // comparison for a shape that is its own thing, two lookups for one that is not
  // (`store/appearances.ts`). Canvas chrome only, like the ring: no export draws the mark.
  const samePeers = useEditorStore((state) => drawingPeerCount(state, node?.same));
  // An open boundary with something in it: one lookup, and none for any other shape.
  const foldable = useEditorStore((state) => node?.type === 'group' && canCollapse(state.document, node));
  // What it is declared to be, while that is shown: nothing is read of any shape until then.
  const classView = useUiStore((state) => state.classView);
  const classTag = useEditorStore(useShallow((state) => (classView && node ? tagShown(state, classView, node) : undefined)));
  // Beside the one selected member of its set: one lookup, and none for a shape in no set.
  const standsWithSelected = useEditorStore((state) => (node?.standsWith ? focusedSet(state) === node.standsWith : false));

  const [editing, setEditing] = useState(false);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  /** Nothing has been typed since the field opened: ⌘Z has no typing to take back in it. */
  const untouched = useRef(true);
  /**
   * A note grows as it is typed into. The grown height lives here, not in the store, until the
   * edit commits: writing the document on every keystroke would autosave and re-project the whole
   * canvas per character for a box only this component can see change. It is grow-only and capped
   * (`NOTE_AUTO_MAX_HEIGHT`), and the commit persists it in the same undo step as the text.
   * Handles and incoming connectors follow at commit rather than per keystroke.
   */
  const [liveHeight, setLiveHeight] = useState<number | null>(null);
  const [resizing, setResizing] = useState(false);
  // Stable, not inline: `NodeResizer` hands these to eight resize controls whose effects rebind
  // their drag handlers whenever a callback's identity changes — every drag or resize frame, since
  // a selected node re-renders on each one.
  const onResizeStart = useCallback<OnResizeStart>((event) => {
    useEditorStore.getState().beginInteraction('Resize');
    useUiStore.getState().setInteractionActive(true, [id]);
    beginResize(id, event.sourceEvent);
    setResizing(true);
  }, [id]);
  const onResizeEnd = useCallback(() => {
    useEditorStore.getState().endInteraction();
    useUiStore.getState().setInteractionActive(false);
    setResizing(false);
  }, []);
  /**
   * A grip is pressed, and the resize is about to start from the size React Flow last heard of. That
   * is a frame behind any change, and behind the words still being typed, which a field gives only as
   * it is left: after the press. A paragraph widened by its corner straight from the keyboard went
   * back to the one line it had started as, cut off. The words go in first, then, and the box is
   * measured as they leave it.
   */
  const onGripPress = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element) || !event.target.closest('.react-flow__resize-control')) return;
    flushSync(leaveField);
    holdStill();
    measureNow(id, event.currentTarget, nodesStore, optionsStore);
  }, [id, nodesStore, optionsStore]);
  const [copied, setCopied] = useState(false);
  const isCode = node?.type === 'code';
  const isNote = node?.type === 'note';
  const isText = node?.type === 'text';
  const isSequence = node?.type === 'sequence';
  // A sequence's own controls exist only while someone is at it: under the pointer, selected, or
  // with something inside it selected, being typed or being dropped onto.
  const [hovered, setHovered] = useState(false);
  const sequenceBusy = useUiStore(
    (state) => state.sequenceFocus?.nodeId === id || state.sequenceEdit?.nodeId === id || state.sequenceDropTarget?.nodeId === id || state.sequenceAttachmentTarget?.nodeId === id || state.sequenceLinkTarget?.nodeId === id,
  );
  const sequenceEditing = useUiStore((state) => state.sequenceEdit?.nodeId === id);
  // Which of its messages is being told, while this sequence is the one being presented: a number
  // (counted from 1), 0 for the opening and closing looks at the whole of it, null otherwise.
  const sequenceStep = useEditorStore((state) =>
    state.flowPlayback.active && state.flowPlayback.sequenceNodeId === id ? (state.flowPlayback.stage ? 0 : state.flowPlayback.step) : null,
  );
  const copiedTimeout = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (copiedTimeout.current !== null) window.clearTimeout(copiedTimeout.current);
    },
    [],
  );

  // Many shapes selected or cleared at once skip their handles' fade (`bulkSelection.ts`). Said from
  // a layout effect, so the canvas is marked in the commit that changes the shapes; never on mount,
  // where nothing fades.
  const shapeRef = useRef<HTMLDivElement>(null);
  const wasSelected = useRef(Boolean(selected));
  useLayoutEffect(() => {
    if (wasSelected.current === Boolean(selected)) return;
    wasSelected.current = Boolean(selected);
    selectionFlipped(shapeRef.current);
  }, [selected]);

  // `Enter` asks a node to start editing — there is no ref-based imperative
  // API into this memoized component, so a transient id in `uiStore` is the
  // simplest hook, cleared as soon as it has been acted on. Consuming a
  // one-shot external command, not deriving render state.
  useEffect(() => {
    if (!editRequested) return;
    useUiStore.getState().requestEdit(null);
    if (authoring) setEditing(true);
  }, [editRequested, authoring]);

  useLayoutEffect(() => {
    if (!editing) return;
    untouched.current = true;
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    // Multi-line content is appended to far more often than replaced, and select-all on a
    // paragraph means the next keystroke wipes it. A single-line label is the opposite case —
    // still the common one for Text (a short heading or identifier), so only a Text node that
    // already has a second line gets the append-friendly treatment; a fresh or single-line one
    // keeps the quick "retype the whole thing" convenience of select-all.
    const alreadyMultiline = isText && (node?.text ?? '').includes('\n');
    if (isNote || isCode || alreadyMultiline) {
      const end = el.value.length;
      el.setSelectionRange(end, end);
    } else {
      el.select();
    }
    // A note whose text already overflows its box (sized down by hand, or grown past what a
    // narrower width can hold) opens tall enough to show all of it — see `liveHeight`.
    if ((isNote || isText) && node) {
      const grown = isText ? grownTextHeight(node, el, node.height) : grownNoteHeight(node, el, node.height);
      if (grown !== null) setLiveHeight(grown);
    }
    // Only the transition into editing matters; the node's own fields are read once, at that moment.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  // Enter or Escape finishes an edit with the editor still focused, and the textarea holding focus
  // unmounts: focus fell to <body>, where a screen reader lost its place and the next Tab skipped the
  // canvas. It goes back to the canvas, as it does when the Outline closes. Only once the textarea
  // has gone: focused while it is still there, its blur would commit a name Escape is reverting. A
  // blur (a click or Tab elsewhere) has already put focus where it was going, and is left alone.
  const returnFocus = useRef(false);
  /** What the name being typed on a Boundary says it could be (`lib/boundaryOffer.ts`). */
  const [offer, setOffer] = useState<BoundaryOffer | undefined>(undefined);
  const stopEditing = useCallback(() => {
    returnFocus.current = editorRef.current !== null && editorRef.current === window.document.activeElement;
    setEditing(false);
    setOffer(undefined);
  }, []);
  useLayoutEffect(() => {
    // Left or taken away, its words are in the diagram or were taken back.
    if (editing) return letGoOfWords;
    if (!returnFocus.current) return;
    returnFocus.current = false;
    returnFocusToCanvas(null);
  }, [editing]);

  // A Text element's editor hands its textarea to the format bar (in the element's popover) and
  // tells the popover to show that bar, for exactly as long as it's open.
  useLayoutEffect(() => {
    if (!editing || !isText) return;
    activeTextEditor.current = editorRef.current;
    useUiStore.getState().setEditingText(id);
    return () => {
      if (activeTextEditor.current === editorRef.current) activeTextEditor.current = null;
      if (useUiStore.getState().editingTextId === id) useUiStore.getState().setEditingText(null);
      // The editor grew to fit the Markdown source; the drawing sizes itself from what the source
      // renders as, which is usually shorter. Let go of the source's height.
      setLiveHeight(null);
    };
  }, [editing, isText, id]);

  // What stands round the box while it is typed into goes by how tall it is on screen.
  useLayoutEffect(() => {
    if (liveHeight === null) return;
    useUiStore.getState().setGrownBox({ id, height: liveHeight });
    return () => {
      if (useUiStore.getState().grownBox?.id === id) useUiStore.getState().setGrownBox(null);
    };
  }, [id, liveHeight]);

  // `liveHeight` is kept until the committed document has caught up with it, so the box never
  // dips back to its old height for the frame between the commit and React Flow re-projecting.
  useEffect(() => {
    if (liveHeight !== null && !editing && node && node.height >= liveHeight) {
      setLiveHeight(null);
    }
  }, [liveHeight, editing, node]);

  /**
   * React Flow updates `width`/`height` on this node live, once per frame,
   * while `NodeResizer` is dragging — that live value is what must drive the
   * visible content. Reading `node.width/height` from the committed document
   * here instead is the bug this fixes: the store is only written once the
   * gesture ends, so the content would stay frozen at the old size for the
   * whole drag and jump on release.
   */
  const effectiveWidth = Math.round(width ?? node?.width ?? 0);
  const effectiveHeight = Math.round(liveHeight ?? height ?? node?.height ?? 0);
  const liveNode: DraftNode | null = !node
    ? null
    : effectiveWidth === node.width && effectiveHeight === node.height
      ? node
      : { ...node, width: effectiveWidth, height: effectiveHeight };
  // Relative to the node box (x, y: 0) — the handles are positioned inside it.
  const handleBand = liveNode
    ? anchorBandOf({ ...bandWords(liveNode), type: liveNode.type, x: 0, y: 0, width: effectiveWidth, height: effectiveHeight })
    : undefined;
  // `DraftHandle` is memoized, so each keeps its style object until something that places it changes:
  // twelve fresh objects per node render would re-render every handle every time.
  // The words are one of those things under a drawing: the bottom dots stand below the last line.
  const handleKey = liveNode ? `${liveNode.type}:${shapeKindOf(liveNode) ?? ''}:${effectiveWidth}x${effectiveHeight}:${bandKey(handleBand)}:${handleBand && liveNode.type !== 'ellipse' ? wordsFoot(liveNode) : ''}` : '';
  const art = liveNode ? diagramStyle.shape(liveNode).art : undefined;
  const { places: handleStyles, spare, pitch } = useMemo(
    () => (liveNode ? handleLayout(liveNode, handleBand, diagramStyle) : NO_HANDLES),
    // The shape and its style are read only through what is listed here.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [handleKey, art],
  );

  // Handles move with the node's size, so React Flow has to re-measure them — when the size changes,
  // not when the node mounts: React Flow measures a new node itself, every node that appeared in one
  // batch. Asking here on mount as well made opening a diagram one store update per node, and every
  // update re-runs every handle's and connector's selector: a 2.2 s freeze opening 500 shapes, 9 s at 1,000.
  //
  // They also move, or change in number, in a box that stays the same size: a glyph grows into the
  // room its words leave, a shape becomes another kind. React Flow keeps what it measured while the
  // box is the same (`projection.ts` carries it along), so it is told of those here too. Not while
  // the box is being resized by hand: its own observer measures every frame of that.
  const handleCount = handleAnchorsOf(node?.type).length;
  const settledSize = node !== undefined && effectiveWidth === node.width && effectiveHeight === node.height;
  const measuredAs = useRef<{ size: string; styles: unknown; count: number } | null>(null);
  useEffect(() => {
    if (!settledSize) return;
    const size = `${effectiveWidth}x${effectiveHeight}`;
    const last = measuredAs.current;
    if (last !== null && (last.size !== size || last.styles !== handleStyles || last.count !== handleCount)) remeasure(id, optionsStore, updateNodeInternals);
    measuredAs.current = { size, styles: handleStyles, count: handleCount };
  }, [id, effectiveWidth, effectiveHeight, handleStyles, handleCount, settledSize, optionsStore, updateNodeInternals]);

  /**
   * React Flow passes a fresh `positionAbsoluteX`/`positionAbsoluteY` prop into
   * every node component on every frame of a drag, even though this component
   * never reads them (position is applied by React Flow's own transform on the
   * wrapper div). The prop comparator skips those frames; this `useMemo` also
   * skips selection and preview changes, otherwise the display list —
   * layout, text measurement, code tokenization lookups — would rebuild on
   * every dragged frame for content that never changed. Called unconditionally
   * (ahead of the `!node` early return below) because hooks can't be
   * conditional; it degrades to an empty list while there is no node.
   */
  // `liveNode` only changes identity when width/height actually change (see
  // the ternary above); that *is* the memoization the linter can't see through.
  // While a note is being edited its body belongs to the textarea alone: drawing the committed
  // text underneath as well would show two copies wherever the two wrap differently by a word.
  const editingNote = editing && (isNote || isText);
  const technologyIcon = useTechnologyIcon(node && markTechnology(node));
  // A sequence's heads carry their participants' logos; it draws again as each arrives.
  const participants = node?.sequence?.participants;
  const participantTechnologies = useMemo(
    () => (participants ?? []).map((participant) => participant.technology ?? '').filter(Boolean).join('\n'),
    [participants],
  );
  const participantIcons = useTechnologyRevision(participantTechnologies);
  // Where the mark of a part drawn in more than one view stands on this shape: on what is drawn,
  // from the geometry its handles use (`sameMark.ts`). Worked out only for a drawing that has
  // others, and only when the shape itself changes; handed to the stylesheet as two variables.
  const drawnAgain = samePeers > 0;
  const sameMark = useMemo(
    () => (drawnAgain && liveNode ? sameMarkPlace(liveNode) : null),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- see the comment on `liveNode` above.
    [drawnAgain, liveNode],
  );
  const shapes = useMemo(() => {
    if (!liveNode) return [];
    beginClipScope(liveNode.id);
    // A Text element keeps its background (a zero-width space is "something", so no empty-state
    // outline) while its source is edited over it.
    const described = editingNote ? { ...liveNode, text: isText ? '\u200b' : '' } : liveNode;
    return emitDisplayList(describeNode(described, describeContext(theme, diagramStyle)));
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- see comment above.
  }, [liveNode, theme, diagramStyle, editingNote, technologyIcon, participantIcons]);

  /**
   * The font a plain shape label (Service/Component/Database/Queue/Actor/Group — everything but
   * Code/Note/Text, which already size their own editor from their own layout geometry) is
   * currently fitted to, read straight off `describeNode`'s own output rather than re-deriving
   * each shape's band here — the one thing that would let the editor and the render disagree.
   * `null` while not editing (the only time this is needed) or for a node with no fitted label.
   */
  const editingLabel = useMemo<Extract<Shape, { t: 'text' }> | null>(() => {
    if (!editing || !node || isCode || isNote || isText) return null;
    const described = node.text?.trim() ? node : { ...node, text: displayNameFor(node) };
    const drawn = describeNode(described, describeContext(theme, diagramStyle));
    const label = drawn.shapes.find(
      (s): s is Extract<Shape, { t: 'text' }> => s.t === 'text' && s.role === 'label',
    );
    return label ?? null;
  }, [editing, node, theme, diagramStyle, isCode, isNote, isText]);

  /**
   * The step's emphasis: this shape's silhouette, to be lit behind it (`canvas/emphasis.ts`). Built
   * only for the one or two shapes a step is about — the memo is a no-op for every other node — and
   * from the same `describeNode` as the surface, so it follows exactly the contour on screen at this
   * theme, personality and size. Chrome: it never reaches the display list or an export.
   */
  const emphasis = useMemo(() => {
    if (emphasisKey === null || !liveNode) return null;
    beginClipScope(`emphasis-${liveNode.id}`);
    // A sequence is lit along its frame, not along every head, bar and note inside it.
    const ctx = describeContext(theme, diagramStyle);
    const shapes = emphasisOf(liveNode.type === 'sequence' ? describeSequenceFrame(liveNode, ctx) : describeNode(liveNode, ctx).shapes);
    if (shapes.length === 0) return null;
    return { markup: emitDisplayList({ width: liveNode.width, height: liveNode.height, shapes }), color: emphasisColorOf(shapes) };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- same clip-scope reason as `shapes`.
  }, [liveNode, theme, diagramStyle, emphasisKey !== null]);

  /**
   * The plane behind a shape that has an inside — its own outline, from the same `describeNode`, so
   * it is a card behind a card, a cylinder behind a cylinder. In its own clip scope so ids stay unique.
   */
  // Named in the depth map (hovered or focused there): shown the way hovering it here would.
  const plateFocused = useUiStore((state) => state.depthPlateFocusId === id);
  const layer = useMemo(() => {
    if (!liveNode?.inside?.nodes.length) return null;
    beginClipScope(`layer-${liveNode.id}`);
    const drawn = describeNode(liveNode, describeContext(theme, diagramStyle));
    return emitDisplayList({ ...drawn, shapes: layerBehind(drawn.shapes) });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- same clip-scope reason as `shapes`.
  }, [liveNode, theme, diagramStyle]);

  // Doesn't depend on `node`, so — like `shapes` above — this is computed and its effect run
  // unconditionally, ahead of the `!node` early return below.
  // A diagram that is being read (the viewer) or presented refuses every change, so it offers no
  // handles to make one.
  const readOnly = !authoring;
  // Position-locked (`DraftNode.held`), where the diagram can be edited: the only place it shows.
  const held = node?.held === true && !readOnly;

  // A name that runs to the end of the header is read whole: the button to collapse it stands under the header then.
  const nameEnd = useMemo(() => {
    const words = foldable && liveNode ? boundaryHeaderTextBox(liveNode, describeContext(theme, diagramStyle)) : undefined;
    return words ? words.x + words.width : 0;
  }, [foldable, liveNode, theme, diagramStyle]);

  // The same geometry the display list above was drawn from (it is kept by the sequence's identity),
  // so every target sits exactly on what it is for.
  const sequenceLayout = useMemo(
    () => (isSequence && liveNode && authoring && (hovered || selected || sequenceBusy) ? sequenceLayoutFor(liveNode, describeContext(theme, diagramStyle)) : null),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `participantIcons` is the redraw signal for loaded logos.
    [isSequence, liveNode, authoring, hovered, selected, sequenceBusy, theme, diagramStyle, participantIcons],
  );

  // `NodeResizer` below is only rendered while `!readOnly`, so switching to Presentation Mode
  // mid-resize (e.g. Cmd/Ctrl+Enter pressed without releasing the resize handle) unmounts it
  // without its own `onResizeEnd` ever firing. Without this, the interaction bracket it opened
  // (`beginInteraction`/`setInteractionActive`) would stay open indefinitely — silently turning
  // every document edit the user makes next into more of the same "in progress" gesture, with no
  // history entry created for any of them, until an unrelated resize happened to close it.
  useEffect(() => {
    // A position lock takes the handles away the same way (`node.held`, below), and so does collapsing.
    // Nobody chose the size it had then, so the shape goes back to the one it has.
    if ((readOnly || held || folded) && resizing) {
      cancelResize();
      endResize();
      useEditorStore.getState().endInteraction();
      useUiStore.getState().setInteractionActive(false);
      setResizing(false);
    }
  }, [readOnly, held, folded, resizing]);
  // Same bracket, closed from the other direction: the node itself unmounting mid-resize (deleted
  // by a key press, or by undo in another path) also skips `onResizeEnd`.
  useEffect(() => {
    if (!resizing) return;
    return () => {
      if (resizeInHand()?.id === id) endResize();
      useEditorStore.getState().endInteraction();
      useUiStore.getState().setInteractionActive(false);
    };
  }, [resizing, id]);

  if (!node) return null;

  const beginEditing = () => {
    if (readOnly) return;
    setEditing(true);
  };

  /** What was typed so far, saved while the typing goes on (`store/wordsInHand.ts`). */
  const keepWords = (value: string) => {
    // A linked Junction's label is its group's, and is written on all of them or none.
    if (node.link) return;
    holdWords((room) => {
      const now = room.nodes.find((n) => n.id === node.id);
      // A Text with nothing in it yet is not there yet (`finishTextEdit`).
      if (!now || (isText && value.trim() === '')) return room;
      const context = describeContext(theme);
      const text = isNote ? normalizeNoteText(value) : value;
      const needed = isCode
        ? naturalCodeSize(value, context).height
        : isNote
          ? naturalNoteHeight(now, text, context)
          : isText
            ? naturalTextHeight(now, value, context)
            : 0;
      return updateNode(room, node.id, { ...(isCode ? { code: value } : { text, textOrigin: 'explicit' as const }), height: Math.max(needed, now.height) });
    }, useEditorStore.getState());
  };

  const commit = (value: string) => {
    if (isCode) {
      if (value !== (node.code ?? '')) {
        // The rendered (non-editing) view clips to the card's own height —
        // unlike the textarea the user was just typing into, it cannot
        // scroll. Growing to fit avoids silently hiding lines the user just
        // pasted; never shrinking respects a card the user sized on purpose.
        const needed = naturalCodeSize(value, describeContext(theme)).height;
        const patch = needed > node.height ? { code: value, height: needed } : { code: value };
        useEditorStore.getState().updateNodeById(node.id, patch, 'Edit code');
      }
    } else if (isNote) {
      const text = normalizeNoteText(value);
      // Grow-only, like a code card: the box always ends up tall enough for what was typed, and
      // a box the user made bigger on purpose is never taken back. The live (DOM-measured)
      // height is folded in so the store never lands below what is already on screen.
      const needed = Math.max(naturalNoteHeight(node, text, describeContext(theme)), liveHeight ?? 0);
      const height = needed > node.height ? needed : undefined;
      if (text !== (node.text ?? '') || height !== undefined) {
        useEditorStore.getState().updateNodeText(node.id, text, height === undefined ? undefined : { height });
      }
    } else if (isText) {
      // Same grow-only contract as a note's box, above — measured from what the Markdown renders
      // as, not from the source's height in the editor (headings, code and markers set differently).
      const needed = naturalTextHeight(node, value, describeContext(theme));
      const height = needed > node.height ? needed : undefined;
      if (value !== (node.text ?? '') || height !== undefined) {
        useEditorStore.getState().updateNodeText(node.id, value, height === undefined ? undefined : { height });
      }
      // Runs on every exit from editing, not just when something changed: a Text node that never
      // received a real commit (`textOrigin` still `'auto'`) and ends up empty here is removed
      // outright — the fix for a Text element that would otherwise become a permanently invisible,
      // selectable ghost the instant it's deselected. A node whose content was typed and later
      // deliberately cleared (`textOrigin: 'explicit'`) is left alone; see `finishTextEdit`.
      useEditorStore.getState().finishTextEdit(node.id, value);
    } else if (value !== (node.text ?? '')) {
      useEditorStore.getState().updateNodeText(node.id, value);
    }
  };

  /** The name and the kind it says, as one step. */
  const takeOffer = (taken: BoundaryOffer) => {
    useEditorStore.getState().updateNodeById(node.id, { ...taken.patch, textOrigin: 'explicit' }, `Make it: ${taken.label}`);
    if (editorRef.current) editorRef.current.value = taken.patch.text;
    stopEditing();
  };

  const growToFit = (el: HTMLTextAreaElement) => {
    const grown = isText ? grownTextHeight(node, el, effectiveHeight) : grownNoteHeight(node, el, effectiveHeight);
    if (grown !== null) setLiveHeight(grown);
  };

  const min = minResizeSizeFor(node);
  const max = maxSizeFor(node.type);
  const attachmentCount = node.attachments?.length ?? 0;
  const insideCount = node.inside?.nodes.length ?? 0;
  // One row for every mark the shape carries above its corner, so none lands on another.
  const rail = markerRail(
    // Its kind decides whether its technology mark stands in the rail or by its glyph, and a collapsed
    // boundary is marked above its corner, which holds the button that opens it.
    { type: node.type, width: effectiveWidth, serviceKind: node.serviceKind, componentKind: node.componentKind, folded: node.folded },
    {
      technology: Boolean(liveNode && nodeTechnologyIcon(liveNode)),
      attachments: attachmentCount,
      openPoints: openPoints.length > 0,
    },
  );

  return (
    <div
      ref={shapeRef}
      className="dc-node"
      // Named for assistive tech from what this component already has — React Flow's wrapper carries
      // no role of its own here (nodes are not DOM tab stops; see `Canvas.tsx`'s `nodesFocusable`),
      // so without this a screen reader reaches an unnamed box. `group`, not `img`: the attachment
      // chip and the text field inside stay reachable.
      role="group"
      aria-label={classTag ? `${nodeReading(node)}, ${classTag.text}` : nodeReading(node)}
      // Not in a built-up picture yet, so not in the tree either: the stylesheet hides it once its
      // fade has run (`canvas.css`, "build-up"), and this says so from the first moment.
      aria-hidden={buildUp === 'unseen' ? true : undefined}
      data-type={node.type}
      data-collapsed={folded ? 'true' : undefined}
      data-selected={selected ? 'true' : undefined}
      data-explain-active={explainTier === 'active' ? 'true' : undefined}
      data-explain-shown={explainTier === 'shown' ? 'true' : undefined}
      data-explain-role={explainRole === 'crossed' ? undefined : (explainRole ?? undefined)}
      data-explain-crossed={explainRole === 'crossed' ? 'true' : undefined}
      data-buildup={buildUp ?? undefined}
      data-reveal={waitingFor ?? undefined}
      data-focused={focused ? 'true' : undefined}
      data-lens-member={lensMember ? 'true' : undefined}
      data-outage={outageReading ?? undefined}
      data-editing={editing ? 'true' : undefined}
      data-attach-target={isAttachTarget ? 'true' : undefined}
      data-drag-capsule={capsule ? 'true' : undefined}
      data-reconnect-target={isReconnectTarget ? 'true' : undefined}
      data-jump-flash={jumpFlash ? 'true' : undefined}
      data-traced={traced ? 'true' : undefined}
      // Editor chrome: a diagram being read or presented shows nothing of a position lock.
      data-held={held ? 'true' : undefined}
      data-lock-refused={lockRefused && held ? 'true' : undefined}
      data-link={node.link ? (linkPeers > 0 ? 'linked' : 'waiting') : undefined}
      data-link-pointed={node.link && linkPointed ? 'true' : undefined}
      data-same={samePeers > 0 ? 'true' : undefined}
      data-stands-with={standsWithSelected && !selected ? 'true' : undefined}
      data-settle={settling ? 'true' : undefined}
      data-arriving={arriving && !settling ? 'true' : undefined}
      data-changed={changed ? 'true' : undefined}
      data-plate-focus={plateFocused ? 'true' : undefined}
      data-seq-editing={sequenceEditing ? 'true' : undefined}
      data-seq-telling={sequenceStep ? 'true' : undefined}
      style={
        {
          width: effectiveWidth,
          height: effectiveHeight,
          // How much of its sides the dots may take from a resize (`canvas.css`).
          ...(selected ? { ['--dc-dot-pitch-x']: `${pitch.x}px`, ['--dc-dot-pitch-y']: `${pitch.y}px` } : {}),
          ...(lensAccent ? { ['--dc-lens-accent']: lensAccent } : {}),
          ...(sameMark ? { ['--dc-same-x']: `${sameMark.x}px`, ['--dc-same-y']: `${sameMark.y}px` } : {}),
        } as CSSProperties
      }
      onPointerDownCapture={onGripPress}
      onDoubleClick={beginEditing}
      // A click that reaches the sequence itself was on none of its parts (they keep their own
      // clicks): it is the whole sequence that is meant now.
      onClick={isSequence ? () => useUiStore.getState().setSequenceFocus(null) : undefined}
      onMouseEnter={
        isSequence ? () => setHovered(true) : layer ? () => useUiStore.getState().setDepthShapeHoverId(id) : undefined
      }
      onMouseLeave={
        isSequence
          ? () => setHovered(false)
          : layer
            ? () => {
                if (useUiStore.getState().depthShapeHoverId === id) useUiStore.getState().setDepthShapeHoverId(null);
              }
            : undefined
      }
    >
      {/* A picture is all the depth glyph is, so what it means is said here as well. Part of the
          shape's own name rather than a separate thing to find: "has an inside" is a fact about
          this shape, like its kind. */}
      {insideCount > 0 && <span className="dc-sr-only">, has an inside, {count(insideCount, 'shape')}</span>}
      {held && <span className="dc-sr-only">, position locked</span>}
      {node.link && (
        <>
          <span className="dc-sr-only">{linkPeers > 0 ? `, continues in ${count(linkPeers, 'other place')}` : ', not linked to another junction yet'}</span>
          {/* The link, as the canvas shows it: a ring around the Junction, whole when it leads
              somewhere and dashed while it waits, with how many places when there are several. */}
          <span className="dc-junction-link" aria-hidden="true" />
          {linkPeers > 1 && (
            <span className="dc-junction-count" aria-hidden="true">
              {linkPeers}
            </span>
          )}
        </>
      )}
      {samePeers > 0 && (
        <>
          <span className="dc-sr-only">{`, also drawn in ${count(samePeers, 'other view')}`}</span>
          {/* The same thing as one drawn in another view: an equals sign in the corner
              (`styles/appearances.css`). Nothing at all for a thing drawn once. */}
          <span className="dc-same-mark" aria-hidden="true" />
        </>
      )}
      {/* A position-locked shape has no handles to pull: its size is part of what the lock keeps. Nor has a
          collapsed boundary, which is as big as its words. */}
      {!readOnly && !held && !folded && (
        <NodeResizer
          isVisible={Boolean(selected) && !sequenceEditing}
          minWidth={min.width}
          minHeight={min.height}
          maxWidth={max?.width}
          maxHeight={max?.height}
          keepAspectRatio={node.type === 'ellipse'}
          lineClassName="dc-resize-line"
          handleClassName="dc-resize-handle"
          onResizeStart={onResizeStart}
          onResizeEnd={onResizeEnd}
        />
      )}

      {resizing && (
        <div className="dc-resize-indicator">
          {effectiveWidth} × {effectiveHeight}
        </div>
      )}

      {(folded || foldable) && !readOnly && !held && !editing && (
        <FoldToggle
          id={node.id}
          name={displayNameFor(node)}
          folded={folded}
          selected={Boolean(selected)}
          at={folded ? 'end' : nameEnd > node.width - FOLD_ROOM ? 'under' : openPoints.length > 0 ? 'beside' : 'end'}
        />
      )}

      {isCode && (
        <button
          type="button"
          className="dc-code-copy"
          title="Copy code"
          // The canvas is one Tab stop; only the selected node's own controls join the order after it.
          tabIndex={selected ? 0 : -1}
          onPointerDown={(event) => event.stopPropagation()}
          // A quick second click copies again; it must not also open the card's text editor.
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            const failed = () =>
              useUiStore.getState().notify("Couldn’t copy — the browser blocked clipboard access.", 'error');
            // Absent outside a secure context (a self-hosted copy served over plain HTTP on a LAN).
            if (!navigator.clipboard?.writeText) {
              failed();
              return;
            }
            navigator.clipboard.writeText(node.code ?? '').then(
              () => {
                if (copiedTimeout.current !== null) window.clearTimeout(copiedTimeout.current);
                setCopied(true);
                copiedTimeout.current = window.setTimeout(() => {
                  copiedTimeout.current = null;
                  setCopied(false);
                }, 1200);
              },
              failed,
            );
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      )}
      {isCode && (
        <span className="dc-sr-only" aria-live="polite">
          {copied ? 'Code copied' : ''}
        </span>
      )}

      {layer && (
        // A shape with architecture inside it stands just in front of a faint plane — its own outline,
        // further back — which comes into focus when the shape is reached for. The same outlined plane
        // the depth map draws for a room below you. Chrome, so it never reaches an export.
        <span className="dc-inside-mark" aria-hidden="true">
          <SvgSurface className="dc-node-surface" width={effectiveWidth} height={effectiveHeight}>
            {layer}
          </SvgSurface>
        </span>
      )}

      {classTag && !capsule && (
        <ClassTag
          tag={classTag}
          node={node}
          width={effectiveWidth}
          technology={Boolean(liveNode && nodeTechnologyIcon(liveNode))}
          attachments={attachmentCount}
          openPoints={openPoints.length > 0}
        />
      )}

      {attachmentCount > 0 && (
        <button
          type="button"
          className="dc-attachment-badge"
          style={rail.attachments && { left: rail.attachments.x, top: rail.attachments.y, width: rail.attachments.width }}
          data-open={popoverOpen ? 'true' : undefined}
          title={count(attachmentCount, 'attachment')}
          aria-label={count(attachmentCount, 'attachment')}
          aria-expanded={popoverOpen}
          // Presenting clears the selection, so the badge is reachable there the way edge chips are.
          // Never on a shape a built-up telling has not reached: nothing unseen is a Tab stop.
          tabIndex={(selected || mode === 'present') && buildUp !== 'unseen' ? 0 : -1}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            // Presenting never opens the editing popover (`AttachmentPopover` refuses to render
            // then) — the presenter is asking this node to speak, and the presentation callout
            // shows its attachments read-only for this step; asked again, it lets go.
            if (mode === 'present') {
              const ui = useUiStore.getState();
              const scope = presentationScope(useEditorStore.getState().flowPlayback);
              ui.setPresentationReveal(toggledReveal(ui.presentationReveal, 'node', node.id, scope));
              return;
            }
            useUiStore.getState().setOpenAttachmentDetail(popoverOpen ? null : { hostKind: 'node', hostId: node.id, attachmentId: null });
          }}
        >
          <AttachmentTab count={attachmentCount} id={node.id} />
        </button>
      )}

      {rail.openPoint && !capsule && (() => {
        const origin = rail.openPoint;
        return (
          <OpenPointMarker
            targetKind="node"
            targetId={node.id}
            points={openPoints}
            variant="node"
            // Reachable while presenting for the same reason the attachment badge is: nothing is
            // selected then, and the presenter still has to be able to ask what is open here.
            tabbable={(Boolean(selected) || mode === 'present') && buildUp !== 'unseen'}
            x={origin.x}
            y={origin.y}
          />
        );
      })()}

      {/* The step's emphasis, behind the surface (`z-index: -1`, like the inside mark): the shape's
          own silhouette a little heavier, with one soft halo — the shape's opaque fill hides what
          falls inside the contour, so only the outline and the halo past it show. Keyed so the
          arrival plays once per transition and nothing lingers when the step moves on. */}
      {emphasis && (
        <SvgSurface
          key={heldForLanding ? 'landing' : (emphasisKey ?? undefined)}
          className="dc-emphasis"
          data-role={explainRole ?? undefined}
          data-arrival={heldForLanding ? 'none' : (arrival ?? undefined)}
          data-wait={arrivalWait > 0 ? arrivalWait : undefined}
          width={effectiveWidth}
          height={effectiveHeight}
          bleed={EMPHASIS_BLEED}
          style={
            emphasis.color || arrivalWait > 0
              ? ({ ...(emphasis.color ? { ['--dc-emphasis-color']: emphasis.color } : {}), ...(arrivalWait > 0 ? { ['--dc-signal-wait']: arrivalWait } : {}) } as CSSProperties)
              : undefined
          }
        >
          {emphasis.markup}
        </SvgSurface>
      )}

      <SvgSurface className="dc-node-surface" width={effectiveWidth} height={effectiveHeight}>
        {shapes}
      </SvgSurface>

      {isSequence && liveNode && sequenceStep ? <SequenceStepLayer node={liveNode} step={sequenceStep} theme={theme} diagramStyle={diagramStyle} /> : null}

      {sequenceLayout && liveNode && !capsule && (
        <SequenceOverlay node={liveNode} layout={sequenceLayout} readOnly={readOnly} selected={Boolean(selected)} diagramStyle={diagramStyle} />
      )}

      {!editing && !capsule && liveNode && nodeTechnologyIcon(liveNode) && (
        <TechnologyDetails key={`${node.id}:${node.technology}`} node={liveNode} />
      )}

      {/* Standing in for everything above while the card is being carried — `canvas.css` hides the
          surface and the chrome under `[data-drag-capsule]`, so this is all that shows. */}
      {capsule && <DragCapsule node={node} capsule={capsule} />}

      {isNote && !editing && !readOnly && !(node.text ?? '').trim() && (
        <div className="dc-note-placeholder" style={placeholderStyle(node)}>
          Add a note…
        </div>
      )}

      {editing && (
        // `nodrag`: React Flow's drag filter is class-based, so without it a mouse-drag to select
        // text moves the node instead. `nowheel`: same for scrolling a long editor, which would
        // otherwise pan the canvas.
        <textarea
          dir={isCode ? 'ltr' : 'auto'}
          ref={editorRef}
          className={`dc-node-editor nodrag nowheel${isCode ? ' dc-node-editor-code' : ''}${isNote ? ' dc-node-editor-note' : ''}`}
          defaultValue={isCode ? (node.code ?? '') : (node.text ?? '')}
          aria-label={isCode ? 'Code' : isNote ? 'Note' : isText ? 'Text' : 'Label'}
          data-own-undo=""
          placeholder={isNote ? 'Add a note…' : isText ? 'Type something… Markdown works: **bold**, - lists, ```code```' : undefined}
          spellCheck={false}
          style={editorStyle(node, effectiveHeight >= (isText ? TEXT_AUTO_MAX_HEIGHT : NOTE_AUTO_MAX_HEIGHT), editingLabel)}
          onInput={(event) => {
            untouched.current = false;
            if (isNote || isText) growToFit(event.currentTarget);
            if (node.type === 'group') setOffer(boundaryOffer(event.currentTarget.value, node));
            keepWords(event.currentTarget.value);
          }}
          onBlur={(event) => {
            commit(event.currentTarget.value);
            stopEditing();
          }}
          onKeyDown={(event) => {
            // First, always: the window-level shortcut handler is guarded by `isEditableTarget`,
            // but React Flow's own key bindings (Shift = box selection) are not guarded for a
            // modifier pressed inside an input.
            event.stopPropagation();
            // Enter/Escape that confirm or cancel an IME conversion aren't commit/cancel.
            if (isImeKeyEvent(event)) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              // One rule, by what the editor holds. Content — a note, free text, code — keeps what
              // was typed: losing a paragraph of meeting notes, or a block of pasted code, to a
              // reflexive Escape is the worse failure (Text and Code used to throw it away while
              // Note kept it). A shape's name reverts, the convention for a rename field; for a
              // shape just made, that keeps its placeholder. ⌘Z undoes a kept edit.
              // `commit` also removes a Text node that ends up empty and was never typed into.
              if (isNote || isText || isCode) commit(event.currentTarget.value);
              stopEditing();
              return;
            }
            // A shape just put down opens its name for typing, and the first thing after a slip is
            // ⌘Z: in a field with nothing to undo it did nothing, and the shape stayed.
            if (untouched.current && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && namedKey(event).toLowerCase() === 'z' && builtInKeyStands('undo')) {
              event.preventDefault();
              stopEditing();
              useEditorStore.getState().undo();
              return;
            }
            // Tab takes what a Boundary's name offers; with nothing offered it leaves the field, as ever.
            if (offer && event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
              event.preventDefault();
              takeOffer(offer);
              return;
            }
            // Markdown: format shortcuts on a selection, list continuation, Tab to nest.
            if (isText && handleMarkdownKey(event)) return;
            // With nothing selected, bold and italic stay whole-element toggles: they apply without
            // touching editing state or the caret.
            if (isText && (event.metaKey || event.ctrlKey) && namedKey(event).toLowerCase() === 'b') {
              event.preventDefault();
              useEditorStore.getState().updateNodeById(node.id, { textBold: !node.textBold }, 'Toggle bold');
              return;
            }
            if (isText && (event.metaKey || event.ctrlKey) && namedKey(event).toLowerCase() === 'i') {
              event.preventDefault();
              useEditorStore.getState().updateNodeById(node.id, { textItalic: !node.textItalic }, 'Toggle italic');
              return;
            }
            if (event.key !== 'Enter') return;
            // Enter is a newline in every multi-line editor (code, note, text) — multiline is
            // first-class for Text, not a rare Shift+Enter escape hatch, so it gets the same
            // Cmd/Ctrl+Enter-commits convention Note already uses, and so does Code. A node/service/etc. label is
            // still single-line by convention: it commits on plain Enter and takes Shift+Enter for
            // a rare second line.
            if (isCode || isNote || isText ? !(event.metaKey || event.ctrlKey) : event.shiftKey) return;
            event.preventDefault();
            commit(event.currentTarget.value);
            stopEditing();
          }}
        />
      )}
      {editing && offer && (
        <button
          type="button"
          className="dc-boundary-offer dc-overlay nodrag"
          style={offerStyle(node)}
          tabIndex={-1}
          // The field keeps the focus: losing it would keep the plain name first.
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            takeOffer(offer);
          }}
        >
          Make it: {offer.label} <kbd>Tab</kbd>
        </button>
      )}
      {node.type === 'group' && editing && (
        <span className="dc-sr-only" aria-live="polite">
          {offer ? `Press Tab to make it: ${offer.label}` : ''}
        </span>
      )}

      {/*
        Handles are rendered in every mode, including presentation. React Flow
        resolves an edge's endpoints through them, so a node without handles
        silently drops all of its connectors. They are hidden with CSS instead.

        Three per side (25%/50%/75%, see `HANDLE_ANCHORS`) rather than one at
        the midpoint — `position` still carries React Flow's own side
        classification, but a handle's precise place *along* that side has no
        equivalent in its `Position` enum, so it's set here via an inline
        percentage instead, layered on top of React Flow's own 50% centering
        transform.

        A Junction (`ellipse`) is a compact routing point, not a component —
        it keeps only the one midpoint anchor per side (offset 0.5) so its
        handles don't visually overwhelm a shape this small.

        A left/right handle sits on the node's anchor band (`anchorBandOf`: a
        queue-family node's tube glyph, the whole side for everything else).
        The dot starts the drawing gesture; after the drop an automatic end
        may move to another point or side as the shapes move.
      */}
      {handleAnchorsOf(node.type).map(
        (anchor) => (
          <DraftHandle
            key={anchor.id}
            nodeId={id}
            id={anchor.id}
            position={anchor.position}
            className={spare.has(anchor.id) ? 'dc-handle dc-handle-spare' : 'dc-handle'}
            style={handleStyles.get(anchor.id)}
            connectable={!readOnly}
            from={connecting.from === anchor.id}
            to={connecting.to === anchor.id || reconnectHandle === anchor.id}
          />
        ),
      )}
    </div>
  );
}, sameNodeViewProps);

/** React Flow owns placement on its wrapper. Only these props change this component's chrome;
 *  store subscriptions still deliver content, mode and preview changes independently. */
/** The attachment tab's picture: the exporter's own shapes, so the two can never drift apart. */
const AttachmentTab = memo(function AttachmentTab({ count, id }: { count: number; id: string }) {
  const theme = useThemeValue();
  const shapes = useMemo(() => {
    beginClipScope(`attachment-tab-${id}`);
    return emitDisplayList({ width: attachmentTabWidth(count), height: RAIL_SIZE, shapes: describeAttachmentTab(count, { theme }) });
  }, [count, id, theme]);
  return (
    <SvgSurface width={attachmentTabWidth(count)} height={RAIL_SIZE}>
      {shapes}
    </SvgSurface>
  );
});

function sameNodeViewProps(before: NodeProps, after: NodeProps): boolean {
  return (
    before.id === after.id &&
    before.selected === after.selected &&
    before.width === after.width &&
    before.height === after.height
  );
}

/**
 * The height a note needs for the text currently in its editor, measured from the textarea
 * itself (`scrollHeight` is the browser's own wrap, which is what the user is looking at), or
 * `null` when the box is already tall enough. Grow-only and capped; the one-pixel slack keeps a
 * fractional top inset (the tagged kinds) from rounding into a phantom pixel of growth.
 */
function grownNoteHeight(node: DraftNode, el: HTMLTextAreaElement, current: number): number | null {
  if (current >= NOTE_AUTO_MAX_HEIGHT) return null;
  const geo = noteLayout(node);
  const needed = Math.ceil(geo.top + el.scrollHeight + geo.bottom);
  if (needed <= current + 1) return null;
  return Math.min(NOTE_AUTO_MAX_HEIGHT, needed);
}

/** Same idea as `grownNoteHeight`, with a Text element's own inset — none, unless it has a
 *  background (`textPaddingOf`), which the editor sits inside of (see `editorStyle`). */
function grownTextHeight(node: DraftNode, el: HTMLTextAreaElement, current: number): number | null {
  if (current >= TEXT_AUTO_MAX_HEIGHT) return null;
  const needed = Math.ceil(el.scrollHeight + textPaddingOf(node).y * 2);
  if (needed <= current + 1) return null;
  return Math.min(TEXT_AUTO_MAX_HEIGHT, needed);
}

/** Chrome, not appearance: the hint sits where the first line of text will, and is never exported. */
function placeholderStyle(node: DraftNode): React.CSSProperties {
  const geo = noteLayout(node);
  return {
    top: geo.top,
    left: geo.left,
    right: geo.right,
    font: cssFont(geo.font),
    lineHeight: `${geo.lineHeight}px`,
  };
}

/**
 * The editor overlays the text it replaces, matching its font and metrics so
 * that committing an edit does not make the text visibly jump.
 */
/** The offer hangs under the name being typed, where the header ends (`BOUNDARY_HEADER`). */
function offerStyle(node: DraftNode): React.CSSProperties {
  return { top: 34, left: boundaryTitleX(node) - 4 };
}

function editorStyle(
  node: DraftNode,
  atGrowthCap: boolean,
  label?: Extract<Shape, { t: 'text' }> | null,
): React.CSSProperties {
  const labelFont = label?.font;
  if (node.type === 'code') {
    return {
      font: cssFont(FONTS.code),
      lineHeight: `${FONTS.code.size * LINE_HEIGHTS.code}px`,
      top: CODE_LAYOUT.headerHeight + CODE_LAYOUT.paddingY,
      left: CODE_LAYOUT.paddingX,
      right: 4,
      bottom: 4,
      textAlign: 'left',
    };
  }
  if (node.type === 'note') {
    const geo = noteLayout(node);
    const accent = node.accent ?? NOTE_ACCENTS[node.noteKind ?? 'note'];
    return {
      font: cssFont(geo.font),
      lineHeight: `${geo.lineHeight}px`,
      top: geo.top,
      left: geo.left,
      right: geo.right,
      bottom: geo.bottom,
      textAlign: 'left',
      // The note's own fill (the same token `describe.ts` paints with), so entering edit mode
      // changes nothing but the caret.
      background: `var(--dc-accent-${accent}-fill)`,
      // Hidden until the box stops growing: a scrollbar would narrow the wrap width and reflow
      // the text the moment it appeared.
      overflowY: atGrowthCap ? 'auto' : 'hidden',
    };
  }
  if (node.type === 'text') {
    // Same role/bold/italic resolution `freeText` renders with (`fontForTextNode`), so committing
    // an edit never makes the text visibly jump — and the same `textAlign` value CSS and the SVG
    // shape's `text-anchor` mapping (`TEXT_ALIGN_ANCHOR` in `describe.ts`) both key off.
    // The Markdown source is edited in the element's body font, inside its background's padding,
    // over the background itself (the drawing keeps it while editing).
    const font = fontForTextNode(node);
    const pad = textPaddingOf(node);
    const knockout = node.textBackground === 'banner';
    return {
      font: cssFont(font),
      lineHeight: `${font.size * LINE_HEIGHTS.body}px`,
      inset: `${pad.y}px ${pad.x}px`,
      textAlign: node.textAlign ?? 'left',
      background: node.textBackground === 'card' || knockout ? 'transparent' : undefined,
      color: knockout ? 'var(--dc-canvas)' : undefined,
      caretColor: knockout ? 'var(--dc-canvas)' : undefined,
      tabSize: 2,
      overflowY: atGrowthCap ? 'auto' : 'hidden',
    };
  }
  if (node.type === 'group') {
    // A boundary's name is one line in its header row, not the middle of the box — edit it where it
    // is drawn, after the kind marker, so the contents stay visible while renaming.
    const font = labelFont ?? FONTS.groupTitle;
    const lineHeight = font.size * LINE_HEIGHTS.label;
    return {
      font: cssFont(font),
      lineHeight: `${lineHeight}px`,
      top: label?.y ?? 8,
      left: label?.x ?? boundaryTitleX(node),
      right: 12,
      height: lineHeight + 2,
      textAlign: 'left',
      overflow: 'hidden',
      whiteSpace: 'nowrap',
    };
  }
  // Matches whatever the fitted label actually rendered at — see `editingLabel` above — so
  // finishing an edit never snaps the text to a visibly different size than what was just typed.
  // Falls back to the preferred size for a node this component didn't compute one for.
  const font = labelFont ?? FONTS.nodeLabel;
  if (label) {
    const width = label.labelWidth ?? Math.max(16, node.width - 20);
    const left = label.align === 'middle' ? label.x - width / 2 : label.align === 'end' ? label.x - width : label.x;
    return {
      font: cssFont(font),
      lineHeight: `${label.layout.lineHeight}px`,
      top: label.y,
      left,
      width,
      height: Math.max(label.layout.lineHeight, label.layout.height) + 2,
      textAlign: label.align === 'middle' ? 'center' : label.align === 'end' ? 'right' : 'left',
    };
  }
  return {
    font: cssFont(font),
    lineHeight: `${font.size * LINE_HEIGHTS.label}px`,
    inset: '4px 10px',
    textAlign: 'center',
  };
}

/** This node's Presentation Mode dimming tier — `hidden` whenever playback is off. In the opening
 *  and closing overviews every member reads `shown` at once (`nodeTierInPlayback`). */
function explainTierFor(state: EditorStore, id: string): ExplainTier {
  // Containment is context even when the step never crosses the boundary. Resolve once per step,
  // not by walking the parent chain in every node selector.
  if (stepContextOf(state)?.containing.has(id)) return 'active';
  if (!state.flowPlayback.active || !state.flowPlayback.flowId) return 'hidden';
  const flow = playbackFlowOf(state.document, state.flowPlayback.flowId, state.flowPlayback.sequenceNodeId, state.flowPlayback.walk);
  return tierDrawn(state.document.nodes, id, (each) => nodeTierInPlayback(flow, state.document.edges, each, state.flowPlayback));
}

/** What this node is to the step being explained — see `stepContextOf`. */
function explainRoleFor(state: EditorStore, id: string): 'source' | 'target' | 'both' | 'crossed' | null {
  const context = stepContextOf(state);
  if (!context) return null;
  const source = anyDrawn(state, id, (each) => context.sources.has(each));
  const target = anyDrawn(state, id, (each) => context.targets.has(each));
  if (source && target) return 'both';
  if (target) return 'target';
  if (source) return 'source';
  return context.crossed.has(id) ? 'crossed' : null;
}

/** Whether this node belongs to the selected (not presented) flow's lens —
 *  suppressed whenever Presentation or Focus already own the dimming. */
function lensMemberFor(state: EditorStore, id: string): boolean {
  const flow = lensFlow(state);
  return flow ? anyDrawn(state, id, (each) => lensNodeTier(flow, state.document.edges, each) === 'member') : false;
}

/** A member node's ring colour while lensed, if its flow has one set — mirrors the accent tint
 *  member edges already wear (`DraftEdgeView.tsx`'s `lensAccent`). Undefined (falling back to a
 *  neutral border token in CSS) when the flow has no accent, or the node isn't a member. */
function lensAccentFor(state: EditorStore, theme: Theme, id: string): string | undefined {
  const flow = lensFlow(state);
  return flow?.accent && lensMemberFor(state, id) ? accentOf(theme, flow.accent).chip : undefined;
}

/** How far a built-up telling has brought this shape in: a collapsed boundary is there as soon as anything in it is. */
function buildUpOfDrawn(state: EditorStore, id: string): ReturnType<typeof nodeBuildUp> {
  const own = nodeBuildUp(state, id);
  const inside = own === null ? undefined : foldedInside(state.document.nodes).get(id);
  if (!inside) return own;
  const all = [own, ...inside.map((each) => nodeBuildUp(state, each))];
  return all.includes(null) ? null : all.includes('arriving') ? 'arriving' : 'unseen';
}

/** What an outage does to this shape, or to what is inside it while it is a collapsed boundary. */
function outageOfDrawn(state: EditorStore, id: string): ReturnType<typeof outageNodeReading> {
  const own = outageNodeReading(state, id);
  const inside = own === null ? undefined : foldedInside(state.document.nodes).get(id);
  return inside ? outageOfMany([own, ...inside.map((each) => outageNodeReading(state, each))]) : own;
}

