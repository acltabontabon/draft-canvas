import { useShallow } from 'zustand/react/shallow';
import { SourceEvidenceDetails } from './SourceEvidenceDetails';
import { LinkHost } from './LinkHost';
import { useFocusStays } from '../ui/common/useFocusStays';
import { TechnologyInput } from './TechnologyInput';
import { clusterMembers, isCluster } from '../document/boundaryKinds';
import { classifyStage } from '../commands/classify';
import { consumes, hasDestinations } from '../commands/destinations';
import { changesRead, proxiesOf } from '../document/databaseProxy';
import { insideOffers } from '../commands/insideBoundary';
import { boundariesRound } from '../document/belonging';
import { displayNameFor } from '../document/factory';
import { isFolded } from '../document/folding';
import { pipelineEnd } from '../document/technologyKind';
import { Fragment, memo, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { LIMITS } from '../document/limits';
import { updateNode } from '../document/operations';
import { cleanOwner, linkLabel, webAddress } from '../document/partContext';
import { openLink } from '../host/openLink';
import { createPortal } from 'react-dom';
import { useInternalNode, useNodesStore, useReactFlow } from '@xyflow/react';
import { nodeCommands, primaryCommandsFor } from '../commands/registry';
import { junctionPeerCount } from '../store/junctions';
import { drawnNodes } from '../store/drawn';
import { drawingPeerCount, drawingReading } from '../store/appearances';
import { whereElse } from '../commands/appearances';
import { ask, QUESTIONS, showFlows } from '../commands/explore';
import { useExplore, type Explore } from '../store/explore';
import type { ReachWay } from '../checks/impact';
import { count } from '../lib/plural';
import type { SharedField } from '../appearances/groups';
import { menuIconOf, menuLabelOf, nodeHeader, shapeGlyphOf } from '../commands/contextMenu';
import { DepthGlyph } from './DepthGlyph';
import { useDiagramStyle } from './useDiagramStyle';
import type { Command, CommandContext } from '../commands/types';
import {
  BOUNDARY_PRESETS,
  C4_TEXT_TYPES,
  CODE_LANGUAGES,
  NOTE_KINDS,
  TEXT_ALIGNS,
  TEXT_BACKGROUNDS,
  TEXT_FONTS,
  TEXT_ROLES,
  type Accent,
  type ActorKind,
  type ActorFrame,
  type BoundaryPreset,
  type CodeLanguage,
  type ArtifactKind,
  type ComponentKind,
  type DatabaseKind,
  type DraftNode,
  type NodeLink,
  type NoteKind,
  type QueueKind,
  type ServiceKind,
  type SourceEvidence,
  type TextAlign,
  type TextBackground,
  type TextFont,
  type TextRole,
} from '../document/types';
import { isImeKeyEvent, overlayAboveCanvasIsOpen } from '../lib/isEditableTarget';
import { coarsePointer } from '../lib/pointer';
import { MOD_SYMBOL } from '../lib/platform';
import { describeContext, effectiveTextRole, sequenceLayoutFor } from '../nodes/describe';
import { SequenceInspectorRow } from './sequence/SequenceInspectorRow';
import { LANGUAGE_LABELS } from '../render/code/highlight';
import { familyOf } from '../render/text/fonts';
import { useEditorStore } from '../store/editorStore';
import { sequenceActions } from '../store/sequenceActions';
import { countsInstances, replicasField } from '../document/replicas';
import { editingLockedIn, useUiStore } from '../store/uiStore';
import { useWordsInHand } from '../store/useWordsInHand';
import { useAuthoring } from '../store/authoring';
import { nodeIndex } from '../store/selectors';
import { useThemeValue } from '../theme/useTheme';
import { Button } from '../ui/common/Button';
import { Icon } from '../ui/common/Icon';
import { ToolGlyph } from '../ui/common/ToolGlyph';
import { Tooltip, TooltipGroup } from '../ui/common/Tooltip';
import {
  BOUNDARY_PRESET_DESCRIPTIONS,
  BOUNDARY_PRESET_OPTION_LABELS,
  NOTE_LABELS,
  TEXT_ROLE_OPTION_LABELS,
} from '../lib/nodeKindLabels';
import { shapeVariantOptions } from './shapeVariantOptions';
import { ACTOR_FRAME_OPTIONS, ACTOR_ICON_OPTIONS } from './actorOptions';
import { ARTIFACT_ICON_OPTIONS } from './artifactOptions';
import { COMPONENT_ICON_OPTIONS } from './componentOptions';
import { DATABASE_ICON_OPTIONS } from './dataStoreOptions';
import { rightClearance } from './canvasFrame';
import { rectOfInternal } from './edgeGeometry';
import type { Rect } from '../edges/routing';
import { useToolbarHeight } from './useToolbarHeight';
import { useCanvasChrome } from './useCanvasChrome';
import { OverlayHeader } from './OverlayHeader';
import { DetailsFoot, PopoverField } from './PopoverParts';
import { STATUS_OPTIONS } from './statusOptions';
import { useOverlayPosition, type OverlayFrame } from './useOverlayPosition';
import { useFocusPill } from './useFocusPill';
import { usePopoverDrag } from './usePopoverDrag';
import { useLastPresent, usePopoverPresence } from './usePopoverPresence';
import { InspectorSelect, type InspectorSelectOption } from './InspectorSelect';
import { FailureDomainControl, StandingFields } from './StandingFields';
import { InspectorColourButton, InspectorColourPalette } from './InspectorColour';
import { TextFormatBar } from './TextFormatBar';
import { usePopoverKeyboard } from './usePopoverKeyboard';
import { useCanvasFocusReturn } from './canvasFocus';
import { QUEUE_ICON_OPTIONS } from './queueOptions';
import { SERVICE_ICON_OPTIONS } from './serviceOptions';
import { turnedInto, turnIntoOptions } from './turnIntoOptions';
import {
  anchorsForRect,
  placementTransform,
  resolvePlacement,
  type Placement,
  type PlacementClearances,
} from './popoverPlacement';
import { shownShortcut } from '../commands/keymap';

const NOTE_OPTIONS: InspectorSelectOption[] = NOTE_KINDS.map((kind) => ({
  value: kind,
  label: NOTE_LABELS[kind],
}));
const CODE_OPTIONS: InspectorSelectOption[] = CODE_LANGUAGES.map((language) => ({
  value: language,
  label: LANGUAGE_LABELS[language],
}));
const SERVICE_OPTIONS: InspectorSelectOption[] = SERVICE_ICON_OPTIONS;
const DATABASE_OPTIONS: InspectorSelectOption[] = DATABASE_ICON_OPTIONS;
const QUEUE_OPTIONS: InspectorSelectOption[] = QUEUE_ICON_OPTIONS;
const ACTOR_OPTIONS: InspectorSelectOption[] = ACTOR_ICON_OPTIONS;
const COMPONENT_OPTIONS: InspectorSelectOption[] = COMPONENT_ICON_OPTIONS;
/** Boundary kinds differ more in purpose than in silhouette, so each option carries a live preview
 *  *and* a line saying what it is for. Previewed in the boundary's own colour — switching kind
 *  keeps the colour, and the picker shows exactly that. One list per accent, built once. */
const boundaryOptionsByAccent = new Map<Accent | undefined, InspectorSelectOption[]>();
function boundaryOptions(accent: Accent | undefined): InspectorSelectOption[] {
  let options = boundaryOptionsByAccent.get(accent);
  if (!options) {
    options = shapeVariantOptions(
      'group',
      BOUNDARY_PRESETS,
      BOUNDARY_PRESET_OPTION_LABELS,
      (preset) => ({ boundaryPreset: preset, accent }),
      // The corner, not the whole box: outline, plate, tab and rule are what tell kinds apart.
      { descriptions: BOUNDARY_PRESET_DESCRIPTIONS, size: { width: 160, height: 120 }, frame: { width: 72, height: 48 } },
    );
    boundaryOptionsByAccent.set(accent, options);
  }
  return options;
}
const TEXT_ROLE_OPTIONS: InspectorSelectOption[] = TEXT_ROLES.map((role) => ({
  value: role,
  label: TEXT_ROLE_OPTION_LABELS[role],
}));
const FONT_LABELS: Record<TextFont, string> = { sans: 'Sans', serif: 'Serif', mono: 'Mono', hand: 'Hand' };
const BACKGROUND_LABELS: Record<TextBackground | 'none', string> = { none: 'None', card: 'Card', marker: 'Marker', banner: 'Banner' };

const ALIGN_ICONS: Record<TextAlign, 'alignLeft' | 'alignCenter' | 'alignRight'> = {
  left: 'alignLeft',
  center: 'alignCenter',
  right: 'alignRight',
};

/** A slightly longer tooltip than the button's own visible label, for the quick-actions row —
 *  keyed by command id, same ids `primaryCommandsFor` (`commands/registry.ts`) returns. Falls back
 *  to the command's own title for anything not listed here. */
const QUICK_ACTION_HINTS: Record<string, string> = {
  'add-consumer': 'Add a service that consumes from this queue',
  'add-dead-letter-queue': 'Add a dead-letter queue for messages that fail delivery',
  'remove-dead-letter-queue': 'Remove this queue’s dead-letter queue',
  'add-subscriber': 'Add a queue subscriber that fans out from this topic',
  'add-data-store': 'Add a data store this service writes to',
  'add-routed-service': 'Add a service this gateway routes to',
  'add-replica': 'Add a copy it replicates to. You choose where it goes, and whether it can take over',
  'add-standby': 'Add one that can take over from it. You choose where it goes',
  'add-inside-topic': 'Add a topic to this cluster, which grows to hold it',
  'add-inside-queue': 'Add a queue to this cluster, which grows to hold it',
  'add-inside-service': 'Add a service that runs on this cluster, which grows to hold it',
  'add-inside-private-subnet': 'Add a subnet with no route from the internet, in this one, which grows to hold it',
  'add-inside-public-subnet': 'Add a subnet the internet can route to, in this one, which grows to hold it',
  'add-inside-zone': 'Add a zone: what stands in it fails together',
  'add-inside-network': 'Add a network in this region, which grows to hold it',
  'add-inside-namespace': 'Add a named part of this cluster, which grows to hold it',
  'add-inside-source': 'Add a connector that brings data in, running here',
  'add-inside-sink': 'Add a connector that takes data out, running here',
  'add-pooler': 'Put a connection pooler in front of this database. What calls it now will connect through it',
  'add-cdc-connector': 'Add a connector that reads this database’s change log',
  'publish-to-topic': 'Join this connector to the topic its changes go to',
  'consume-from-topic': 'Join this connector to the topic it takes messages from',
  'boundary-expand': 'Open it again, as it was',
  ungroup: 'Dissolve this boundary, keeping its contents',
  'junction-follow': 'Go where this junction continues',
  'junction-add-counterpart': 'Add a linked junction: click where this one continues',
};

/** How many views the "Also drawn" line names before it says "and N more". */
const VIEWS_NAMED = 3;

/** What a shared field is called where the popover says drawings differ on it. */
const SHARED_FIELD_WORDS: Partial<Record<SharedField, string>> = {
  type: 'shape',
  technology: 'technology',
  serviceKind: 'kind',
  databaseKind: 'kind',
  queueKind: 'kind',
  actorKind: 'kind',
  componentKind: 'kind',
  artifactKind: 'kind',
  deliveryRole: 'delivery',
  replicas: 'instances',
  owner: 'who looks after it',
  links: 'links',
  classifications: 'classifications',
  standsAs: 'role',
  standsWith: 'what it stands with',
  succession: 'what happens when one is lost',
  successionOrder: 'place in line',
  durability: 'what it keeps',
  recovery: 'documented recovery',
};

const NAME_FIELDS: readonly SharedField[] = ['text', 'textOrigin'];
const NO_FALLBACK = { current: null };

/**
 * What a drawing's popover says about the thing's other drawings: the views they are in, each a
 * way there, and, only when the drawings have come to disagree, what about and the one thing to do
 * with it. A line or two of secondary text and nothing more: the thing itself is edited with the
 * controls above, on whichever drawing is in front of you.
 */
function DrawnElsewhere({ nodeId, same, buildCommandContext }: { nodeId: string; same: string; buildCommandContext: () => CommandContext }) {
  const reading = useEditorStore((state) => drawingReading(state, nodeId, same));
  const locked = useUiStore((state) => editingLockedIn(state));
  // Settling a difference takes its line away, and the button pressed with it: the keyboard stays
  // in these lines, on what is now where it was.
  const { ref: sameRef, onClickCapture } = useFocusStays<HTMLDivElement>(NO_FALLBACK);
  if (!reading) return null;
  const named = reading.places.slice(0, VIEWS_NAMED);
  const more = reading.places.length - named.length;
  const words = [...new Set(reading.differs.map((field) => SHARED_FIELD_WORDS[field]).filter((word): word is string => word !== undefined))];
  const editor = () => useEditorStore.getState();
  return (
    <div ref={sameRef} className="dc-element-same" onClickCapture={onClickCapture}>
      <p>
        Also drawn{' '}
        {named.map((place, index) => (
          <Fragment key={place.id}>
            {/* Joined as a sentence is: "A", "A and B", "A, B and C", and "A, B, C and 2 more". */}
            {index > 0 && (index === named.length - 1 && more === 0 ? ' and ' : ', ')}
            <button type="button" className="dc-element-same-link" data-view="true" onClick={() => whereElse(buildCommandContext(), nodeId, place.id)}>
              {place.where}
            </button>
          </Fragment>
        ))}
        {more > 0 && (
          <>
            {' and '}
            <button type="button" className="dc-element-same-link" onClick={() => whereElse(buildCommandContext(), nodeId)}>
              {more} more
            </button>
          </>
        )}
      </p>
      {reading.ownName ? (
        <p className="dc-element-same-differs">
          <span>Keeps its own name here</span>
          {!locked && (
            <button type="button" className="dc-element-same-link" onClick={() => editor().shareNameHere(nodeId)}>
              Use the shared name
            </button>
          )}
        </p>
      ) : (
        reading.calledElsewhere !== null && (
          <p className="dc-element-same-differs">
            <span>{reading.calledElsewhere.trim() ? `Called “${reading.calledElsewhere.trim()}” elsewhere` : 'Unnamed elsewhere'}</span>
            {!locked && (
              <span className="dc-element-same-actions">
                <button type="button" className="dc-element-same-link" onClick={() => editor().applySharedEverywhere(nodeId, NAME_FIELDS)}>
                  Use this name everywhere
                </button>
                <button type="button" className="dc-element-same-link" onClick={() => editor().keepNameHere(nodeId)}>
                  Keep this name here
                </button>
              </span>
            )}
          </p>
        )
      )}
      {reading.existingAt !== null && (
        <p className="dc-element-same-differs" data-exists-elsewhere="true">
          <span>Exists elsewhere: drawn as existing {reading.existingAt}</span>
        </p>
      )}
      {words.length > 0 && (
        <p className="dc-element-same-differs">
          <span>Differs elsewhere: {words.join(' / ')}</span>
          {!locked && (
            <button type="button" className="dc-element-same-link" onClick={() => editor().applySharedEverywhere(nodeId, reading.differs)}>
              Use this everywhere
            </button>
          )}
        </p>
      )}
    </div>
  );
}

/**
 * What there is to explore about a part, as one quiet line under the popover's buttons: what is
 * inside it, what it reaches, what reaches it, the flows it is in and what it cites. Each is there
 * only when it is true, and each is a way to its answer: the view inside it, a focus on the canvas
 * that says what it is showing, a flow's lens, or the references in Details.
 *
 * A direction is said only when its answer is more than the shape's own arrows already show
 * (`Reached.beyond`), and its number is the parts the focus will count. So two boxes and an arrow,
 * or a hub and its neighbours, have nothing here that a glance at the canvas does not give. A
 * Boundary an arrow reaches is no part: it can be what lies beyond, and is never in the number.
 *
 * The words are what the arrows show ("reaches"), never what runs or what depends on what. While
 * one of the two directions is the focus on screen its item is pressed, and pressing it again
 * leaves the focus, so the two can be flipped between without going anywhere else.
 */
export function ExploreLine({
  nodeId,
  reading,
  inside,
  onSources,
  buildCommandContext,
}: {
  nodeId: string;
  reading: Explore;
  /** "Look inside", as this shape offers it: the same command, so a drawing whose detail is elsewhere leads there. */
  inside: { title: string; run: () => void } | null;
  onSources: () => void;
  buildCommandContext: () => CommandContext;
}) {
  // Which question about this shape the canvas is answering now, if one is.
  const asked = useEditorStore((state) => (state.focus.active && state.focus.question?.nodeId === nodeId ? state.focus.question.ask : null));
  const toggle = (way: ReachWay) => {
    if (asked === way) useEditorStore.getState().exitFocus();
    else ask(buildCommandContext(), nodeId, way);
  };
  // An item's title is the question it answers, in the words the palette asks it in. A plain title,
  // as the indicator's own buttons have, and not the toolbar's rich tooltip: that one can stay open
  // over the shape after a click, which is exactly where the answer is about to be read.
  const items: { key: string; label: string; title: string; pressed?: boolean; run: () => void }[] = [];
  if (reading.inside > 0 && inside) items.push({ key: 'inside', label: `${count(reading.inside, 'part')} inside`, title: inside.title, run: inside.run });
  if (reading.reaches.beyond && reading.reaches.parts > 0) items.push({ key: 'reaches', label: `Reaches ${reading.reaches.parts}`, title: QUESTIONS.reaches, pressed: asked === 'reaches', run: () => toggle('reaches') });
  if (reading.reachedBy.beyond && reading.reachedBy.parts > 0) items.push({ key: 'reached-by', label: `Reached by ${reading.reachedBy.parts}`, title: QUESTIONS.reachedBy, pressed: asked === 'reachedBy', run: () => toggle('reachedBy') });
  if (reading.flows.length > 0) items.push({ key: 'flows', label: `In ${count(reading.flows.length, 'flow')}`, title: QUESTIONS.flows, run: () => showFlows(buildCommandContext(), nodeId) });
  // "References", not "sources": beside "Reaches", a source reads as where data comes from.
  if (reading.sources.length > 0) items.push({ key: 'references', label: count(reading.sources.length, 'reference'), title: 'Show what it cites, in Details', run: onSources });
  // Connected, but with nothing a glance at the canvas does not already give: no line.
  if (items.length === 0) return null;
  return (
    <div className="dc-element-explore">
      <p>
        {items.map((item, index) => (
          <Fragment key={item.key}>
            {index > 0 && <span aria-hidden="true"> · </span>}
            <button type="button" className="dc-element-same-link dc-element-explore-item" data-explore={item.key} title={item.title} aria-pressed={item.pressed} onClick={item.run}>
              {item.label}
            </button>
          </Fragment>
        ))}
      </p>
    </div>
  );
}

/** Must match this component's own `dc-element-inspector-*` CSS animation duration. */
const POPOVER_EXIT_MS = 120;

/** Clears the 7px resize handles (which protrude ~3.5px past the node's own edge) plus the
 *  selection outline, so the popover reads as clearly outside the element, not touching it. */
const GAP = 14;

/** Same basis as `EdgeInspectorPopover`'s `TOOLBAR_CLEARANCE` (`--dc-bar-height: 46px` + margin).
 *  Kept as an independent constant rather than imported, so this file can never regress the
 *  connector popover and vice versa. */
const TOP_CLEARANCE = 56;
/** `--dc-status-height: 46px` (the status corners floating over the canvas's foot) + margin — the
 *  corners show whenever this popover can. */
const BOTTOM_CLEARANCE = 54;
/** No left rail exists; just a small screen-edge margin. */
const LEFT_CLEARANCE = 12;

/**
 * The contextual control for a single selected element — anchored right at its own rendered
 * bounds instead of docked at the bottom of the screen (the thing `Inspector.tsx`'s bottom bar
 * did for every selection, single or multi). Mounted only while exactly one node, and no edge, is
 * selected; `Inspector` itself no longer renders anything for that case, so this is the only
 * element UI a single-element selection shows — mirroring how `EdgeInspectorPopover` already
 * owns single-connector selection.
 *
 * Placement prefers above the element, then below, then right, then left — whichever the
 * viewport actually has room for — and clamps the cross-axis position so the popover never clips
 * off-screen even right at a corner. It only changes placement when the current one genuinely
 * stops fitting, so it doesn't flip mid-drag or mid-resize.
 */
export function ElementInspectorPopover({ buildCommandContext }: { buildCommandContext: () => CommandContext }) {
  // The shell subscribes to nothing but "which single element, if any" — the body below, with its
  // whole-document subscription, is mounted only while there's a popover to show (or fade out).
  const authoring = useAuthoring();
  const selectedNodeId = useEditorStore((state) =>
    authoring && state.selection.nodes.length === 1 && state.selection.edges.length === 0
      ? state.selection.nodes[0]!
      : null,
  );
  const measured = useNodesStore((state) => (selectedNodeId ? state.nodeLookup.has(selectedNodeId) : false));
  // Not while stepping between rooms: the camera is still gliding, and backing out selects the shape
  // it lands on — the popover waits for the move to settle instead of chasing it.
  const moving = useUiStore((state) => state.depthTransition !== null);
  // Something inside a sequence that was selected by being made a moment ago: see `SequenceFocus.quiet`.
  const justMade = useUiStore((state) => state.sequenceFocus?.quiet === true && state.sequenceFocus.nodeId === selectedNodeId);
  const sequenceEditing = useUiStore((state) => state.sequenceEdit?.nodeId === selectedNodeId);
  const attachmentOpen = useUiStore((state) => state.openAttachmentDetail?.hostKind === 'message' && state.openAttachmentDetail.hostId === selectedNodeId);
  const open = selectedNodeId !== null && measured && !moving && !justMade && !sequenceEditing && !attachmentOpen;
  const { mounted, closing } = usePopoverPresence(open, POPOVER_EXIT_MS);
  // The element it was showing, kept for the fade-out after selection has already moved on.
  const shownNodeId = useLastPresent(open ? selectedNodeId : null);
  // What inside a sequence it is about decides which side it stands on: beside the sequence, level
  // with a selected message, so no row is ever covered by it; above the sequence for a participant.
  // Remounted when that changes, because a placement is otherwise kept for as long as it fits.
  const inside = useUiStore((state) =>
    state.sequenceFocus && state.sequenceFocus.nodeId === shownNodeId
      ? state.sequenceFocus.kind === 'item' || state.sequenceFocus.kind === 'operand'
        ? 'row'
        : 'column'
      : 'whole',
  );
  // Clear the typing area immediately, including when the inspector would still be fading out.
  if (sequenceEditing || attachmentOpen || !mounted || !shownNodeId) return null;
  return <ElementInspectorBody key={`${shownNodeId}:${inside}`} nodeId={shownNodeId} closing={closing} beside={inside === 'row'} buildCommandContext={buildCommandContext} />;
}

/** A shape's box as tall as it has grown under the words being typed into it (`uiStore.grownBox`). */
function asTall(box: Rect | null, height: number): Rect | null {
  return box && height > box.height ? { ...box, height } : box;
}

function ElementInspectorBody({
  nodeId,
  closing,
  beside,
  buildCommandContext,
}: {
  nodeId: string;
  closing: boolean;
  /** Start to the side of the element rather than above it. */
  beside: boolean;
  buildCommandContext: () => CommandContext;
}) {
  const document = useEditorStore((state) => state.document);
  const flowPanelOpen = useUiStore((state) => state.flowPanelOpen);
  const interactionActive = useUiStore((state) => state.interactionActive);
  const theme = useThemeValue();
  const { getInternalNode, flowToScreenPosition } = useReactFlow();

  const liveNode = nodeIndex(document.nodes).get(nodeId);
  const liveInternal = useInternalNode(nodeId);
  // Cached so the popover keeps rendering the element it was showing while it fades out, instead
  // of going blank the instant it's deleted.
  const shown = useLastPresent(liveNode && liveInternal ? { node: liveNode, internal: liveInternal } : null);
  const displayNode = shown?.node;
  const displayInternal = shown?.internal;

  // One slot, not two independent booleans — a colour palette and a typography panel open from
  // the same row and would otherwise be able to stack under each other; this makes them mutually
  // exclusive for free and keeps the reset/Escape/click-away plumbing below written once.
  const [openPanel, setOpenPanel] = useState<ElementPanel | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const dragControl = usePopoverDrag(panelRef, nodeId);
  usePopoverKeyboard(panelRef);
  useCanvasFocusReturn(panelRef, closing);
  const sequenceFocus = useUiStore((state) => (state.sequenceFocus?.nodeId === nodeId ? state.sequenceFocus : null));

  // Close an open panel when the selection changes, including selection inside a sequence.
  const panelOwner = closing ? null : sequenceFocus ?? nodeId;
  const [openPanelOwner, setOpenPanelOwner] = useState(panelOwner);
  if (openPanelOwner !== panelOwner) {
    setOpenPanelOwner(panelOwner);
    setOpenPanel(null);
  }

  // Escape closes the open colour palette/typography panel first, without touching the selection.
  // Click-away closes it the same way, but never deselects.
  useEffect(() => {
    if (!openPanel) return;
    // Technology and Description save on blur, which WebKit and Firefox never fire on a field that is
    // removed: blurred here first, so what was typed is kept. Escape hands focus back to what
    // opened the panel rather than to the page: never to something folded open inside it.
    const closePanel = (refocus: boolean) => {
      const panel = panelRef.current;
      const active = window.document.activeElement;
      if (panel && active instanceof HTMLElement && panel.contains(active)) {
        active.blur();
        if (refocus) [...panel.querySelectorAll<HTMLElement>('[aria-expanded="true"]')].find((opener) => !opener.closest('.dc-popover-details'))?.focus();
      }
      setOpenPanel(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isImeKeyEvent(event)) return;
      // An open type/role dropdown closes first (its own handler), and so does anything stacked
      // above the canvas — same as `EdgeInspectorPopover`'s membership checklist.
      if (window.document.querySelector('.dc-inspector-select-menu, .dc-technology-suggestions') || overlayAboveCanvasIsOpen()) return;
      event.stopPropagation();
      closePanel(true);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) closePanel(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    const id = window.setTimeout(() => window.addEventListener('pointerdown', onPointerDown), 0);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown);
      window.clearTimeout(id);
    };
  }, [openPanel]);

  // With something inside a sequence selected, this is that thing's inspector: it sits by the
  // message or participant in question, not by the sequence as a whole, and offers what can be done
  // to it. The geometry is the sequence's own (kept by its identity), so this costs no new layout.
  const diagramStyle = useDiagramStyle();
  const insideSequence = sequenceFocus && displayNode?.type === 'sequence' && displayNode.sequence ? sequenceFocus : null;
  const grownHeight = useUiStore((state) => (state.grownBox?.id === nodeId ? state.grownBox.height : 0));
  const nodeRect = displayInternal ? asTall(rectOfInternal(displayInternal), grownHeight) : null;
  const rect = (() => {
    if (!nodeRect || !insideSequence || !displayNode) return nodeRect;
    const boxes = sequenceLayoutFor(displayNode, describeContext(theme, diagramStyle)).boxes;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const id of insideSequence.ids) {
      const box = boxes.get(id);
      if (!box) continue;
      left = Math.min(left, box.x);
      top = Math.min(top, box.y);
      right = Math.max(right, box.x + box.w);
      bottom = Math.max(bottom, box.y + box.h);
    }
    if (left === Infinity) return nodeRect;
    // A message, a note, a fragment or a branch: as wide as the sequence and as tall as its row, so
    // the inspector stands in the margin beside it. A branch is a tall band; its row is its header.
    if (insideSequence.kind === 'item' || insideSequence.kind === 'operand') {
      const height = insideSequence.kind === 'operand' ? 22 : Math.min(bottom - top, 44);
      return { x: nodeRect.x, y: nodeRect.y + top, width: nodeRect.width, height };
    }
    // A participant or a group: as wide as it is and as tall as the sequence, so the inspector
    // stands above the sequence, over the column in question.
    return { x: nodeRect.x + left, y: nodeRect.y, width: right - left, height: nodeRect.height };
  })();
  const editingText = useUiStore((state) => state.editingTextId !== null && state.editingTextId === nodeId);

  // The element's own screen-space vertical bounds, so a dropdown can shrink/flip rather than cover it
  // even when the popover itself barely had room on its preferred side. Read when the dropdown opens —
  // not during render, where a pan (which moves this popover without re-rendering it) left it stale.
  const getMenuAvoidRect = useCallback(() => {
    const internal = getInternalNode(nodeId);
    const box = internal ? asTall(rectOfInternal(internal), grownHeight) : null;
    if (!box) return null;
    const { x, y, height } = box;
    return { top: flowToScreenPosition({ x, y }).y, bottom: flowToScreenPosition({ x, y: y + height }).y };
  }, [getInternalNode, flowToScreenPosition, nodeId, grownHeight]);

  // The shapes this one is connected to, where they are right now: the popover avoids sitting on them.
  // Read at placement time, like the frame, so a pan or a neighbour's drag is never stale.
  const connectedRects = () => {
    const { edges } = useEditorStore.getState().document;
    const out: { x: number; y: number; width: number; height: number }[] = [];
    for (const edge of edges) {
      const other = edge.source === nodeId ? edge.target : edge.target === nodeId ? edge.source : null;
      if (!other) continue;
      const internal = getInternalNode(other);
      const box = internal ? rectOfInternal(internal) : null;
      if (box) out.push(box);
    }
    return out;
  };

  // Every other shape round this one, where it is drawn. A Boundary is ground to stand on, not
  // something hidden by being stood on, and what a selected one holds is inside it.
  const nearRects = () => drawnNodes(useEditorStore.getState()).filter((node) => node.id !== nodeId && node.type !== 'group');

  // The pill that says what a focus is showing sits at the top of the canvas, where the popover of
  // a shape near the top would cover part of it: one more thing not to sit on, in the same list.
  // The popover is placed again as the pill arrives or changes (`useFocusPill` re-renders this for
  // it), against a box measured then and not on every pan and zoom, with a little room around it
  // (it arrives 4px above where it rests).
  const focusPill = useFocusPill();
  // The editor's own chrome over the canvas (the Flows and Checks panels, the Depth chip…), watched
  // while this is open, so the popover never opens under any of it.
  const chrome = useCanvasChrome();
  const chromeSources = useMemo(() => [chrome.subscribe], [chrome]);
  const chromeRects = (frame: OverlayFrame) => {
    const origin = frame.flowToScreenPosition({ x: 0, y: 0 });
    const zoom = frame.flowToScreenPosition({ x: 1, y: 0 }).x - origin.x;
    return chrome.rects().map((box) => ({ x: (box.x - origin.x) / zoom, y: (box.y - origin.y) / zoom, width: box.width / zoom, height: box.height / zoom }));
  };
  const indicatorRects = (frame: OverlayFrame) => {
    const pill = focusPill.current;
    if (!pill) return [];
    const origin = frame.flowToScreenPosition({ x: 0, y: 0 });
    const zoom = frame.flowToScreenPosition({ x: 1, y: 0 }).x - origin.x;
    const room = 6;
    return [{ x: (pill.left - room - origin.x) / zoom, y: (pill.top - room - origin.y) / zoom, width: (pill.width + room * 2) / zoom, height: (pill.height + room * 2) / zoom }];
  };

  // Measured, not guessed: a long diagram title can wrap the toolbar onto a second line, which a
  // static constant can't account for. `TOP_CLEARANCE` stays as the fallback for the (rare) frame
  // where `.dc-toolbar` isn't in the DOM yet.
  const measuredToolbarHeight = useToolbarHeight(true);
  const toolbarClearance = measuredToolbarHeight ? measuredToolbarHeight + 10 : TOP_CLEARANCE;

  const baseClearances: PlacementClearances = {
    gap: GAP,
    top: toolbarClearance,
    bottom: BOTTOM_CLEARANCE,
    left: LEFT_CLEARANCE,
    right: LEFT_CLEARANCE,
  };
  const anchors: Record<Placement, { x: number; y: number }> | null = rect ? anchorsForRect(rect) : null;

  // Stable by construction: only searches for a new placement when the current one has genuinely
  // stopped fitting, instead of re-picking the "best" one every time — that's what keeps this
  // from flipping back and forth mid-drag or mid-resize.
  //
  // Frozen entirely while a gesture is in flight (`interactionActive`): a dragged or resized
  // node's `rect` moves every animation frame, and right at the boundary between two placements'
  // "fits" thresholds, that continuous motion can flip `fits('above')`/`fits('below')` back and
  // forth from one frame to the next — each flip re-rendering, which reads the still-moving `rect`
  // again, which can flip right back, past React's update-depth limit. Keeping the last-good side
  // while the element moves, then settling once against the final `rect` (this body re-renders as
  // `interactionActive` flips back to false), avoids that.
  // `frozen` while hidden mid-gesture: no layout read, no transform write per frame for a popover
  // nobody can see — it re-places on the render that ends the gesture.
  const { target, placement } = useOverlayPosition<Placement>(panelRef, beside || displayNode?.type === 'ellipse' ? 'right' : 'above', (frame, current) => {
    if (!anchors || !rect) return null;
    // Read at placement time, not render time: a docked panel changes where the canvas ends
    // after this rendered (see `useOverlayPosition`'s canvas observer) — plus the Flows panel while
    // it's open. See `canvasFrame.ts`.
    const clearances = { ...baseClearances, right: rightClearance(flowPanelOpen, LEFT_CLEARANCE, frame.root.right) };
    const opened = openPanel ? panelRef.current?.querySelector<HTMLElement>('.dc-popover-panel, .dc-popover-details')?.offsetHeight : 0;
    const size = { ...frame.size, opened };
    const next = interactionActive
      ? current
      : resolvePlacement(current, anchors, frame.flowToScreenPosition, size, clearances, [...connectedRects(), ...indicatorRects(frame), ...chromeRects(frame)], nearRects());
    // Clamped on screen, a popover whose shape is wholly out of view (the window was made smaller, or
    // the camera panned away) floats over empty canvas pointing at nothing. Hidden then, in place —
    // it returns, state and all, when the shape does.
    const from = frame.flowToScreenPosition({ x: rect.x, y: rect.y });
    const to = frame.flowToScreenPosition({ x: rect.x + rect.width, y: rect.y + rect.height });
    const hidden = to.x < frame.root.left || from.x > frame.root.right || to.y < frame.root.top || from.y > frame.root.bottom;
    return {
      placement: next,
      hidden,
      transform: placementTransform(next, anchors, size, clearances, frame.flowToScreenPosition, frame.screenToOverlay),
    };
  }, { frozen: interactionActive || dragControl.moved, sources: chromeSources });

  if (!displayNode || !displayInternal || !rect || !anchors || !target) return null;

  // A dropdown inside this popover should open away from the element, not toward it — mirror
  // whichever side the popover itself placed on. Left/right placement has no above/below
  // relationship to the element at all, so 'down' (today's only direction) is the sensible
  // default there; `InspectorSelect`'s own collision check (below) is what actually keeps a
  // dropdown uncovered/unclipped in that case, and as a backstop when the preferred side turns
  // out too cramped even for an 'above' or 'below' popover.
  const menuDirection: 'up' | 'down' = placement === 'above' ? 'up' : 'down';
  const header = editingText ? null : nodeHeader(displayNode);

  // Only a plain Queue can ever have a DLQ toggle, and the scan is skipped for every other kind.
  const hasDlqEdge =
    displayNode.type === 'queue' && displayNode.queueKind === 'queue' && displayNode.deliveryRole !== 'dead-letter'
      ? document.edges.some((edge) => edge.source === displayNode.id && edge.semantic === 'deadLetters')
      : false;

  return createPortal(
      <div
        ref={panelRef}
        className="dc-popover dc-element-inspector"
        role="toolbar"
        aria-label="Element options"
        aria-hidden={closing || undefined}
        data-closing={closing ? 'true' : undefined}
        data-dragging={interactionActive ? 'true' : undefined}
        data-placement={placement}
        data-node-type={displayNode.type}
        data-moved={dragControl.moved ? 'true' : undefined}
        onPointerDownCapture={(event) => {
          const target = event.target;
          if (!(target instanceof HTMLTextAreaElement)) return;
          const box = target.getBoundingClientRect();
          if (event.clientX >= box.right - 18 && event.clientY >= box.bottom - 18) dragControl.pin();
        }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        {/* The caret ties the popover to the element it belongs to — see `.dc-popover-caret`. */}
        <span className="dc-popover-caret" aria-hidden="true" />
        {/* The header every canvas editor wears: what it edits, and × — the same on a
            connector's editor. Left out while text is being written, when the format bar stands alone. */}
        {!editingText && (
          <OverlayHeader
            icon={<ToolGlyph id={shapeGlyphOf(displayNode.type)} />}
            title={header!.title}
            meta={header!.caption}
            closeLabel="Close element options"
            onClose={() => useEditorStore.getState().setSelection({ nodes: [], edges: [] })}
            drag={dragControl.handle}
          />
        )}
        <div className="dc-popover-inner">
          {insideSequence && displayNode.sequence ? (
            <SequenceInspectorRow
              node={displayNode}
              sequence={displayNode.sequence}
              focus={insideSequence}
              openPanel={openPanel === 'color' || openPanel === 'details' ? openPanel : null}
              setOpenPanel={setOpenPanel}
              menuDirection={menuDirection}
              getMenuAvoidRect={getMenuAvoidRect}
            />
          ) : editingText ? (
            <TextFormatBar theme={theme} />
          ) : (
          <>
          <Within nodeId={displayNode.id} />
          <Classified node={displayNode} buildCommandContext={buildCommandContext} />
          <ElementInspectorRow
            node={displayNode}
            hasDlqEdge={hasDlqEdge}
            openPanel={openPanel}
            setOpenPanel={setOpenPanel}
            menuDirection={menuDirection}
            getMenuAvoidRect={getMenuAvoidRect}
            buildCommandContext={buildCommandContext}
          />
          </>
          )}
        </div>
      </div>,
    target,
  );
}

/**
 * The Boundaries round the shape, outermost first, each one press away: with five inside each other
 * the edges stand a few pixels apart, and the outer ones are the hardest thing on the canvas to
 * click. Nothing for a shape that stands in none.
 */
function Within({ nodeId }: { nodeId: string }) {
  // Flat, so a Boundary dragged or resized with this open is still the same list.
  const round = useEditorStore(useShallow((state) => boundariesRound(nodeIndex(state.document.nodes), nodeId).flatMap((boundary) => [boundary.id, displayNameFor(boundary).split('\n')[0]!])));
  if (round.length === 0) return null;
  const names = round.flatMap((id, index) => (index % 2 === 0 ? [{ id, name: round[index + 1]! }] : []));
  return (
    <nav className="dc-element-within" aria-label="Boundaries around it">
      {names.map(({ id, name }, index) => (
        // The mark goes with the name after it, so a path that wraps never ends a line on one.
        <span key={id}>
          <span aria-hidden="true">{index === 0 ? 'In' : '›'}</span>
          <button type="button" title={`Select ${name}`} onClick={() => useEditorStore.getState().setSelection({ nodes: [id], edges: [] })}>
            {name}
          </button>
        </span>
      ))}
    </nav>
  );
}

/**
 * What the shape is declared to be, each a press away from being something else. Only once it is something:
 * a shape nobody classified says nothing about it, here as on the canvas.
 */
function Classified({ node, buildCommandContext }: { node: DraftNode; buildCommandContext: () => CommandContext }) {
  const declared = Object.entries(node.classifications ?? {});
  if (declared.length === 0) return null;
  const change = () => {
    const ctx = buildCommandContext();
    ctx.ui.openCommandPaletteOn(classifyStage(ctx, [node.id]));
  };
  return (
    <div className="dc-element-within" role="group" aria-label="Classifications">
      {declared.map(([dimension, value], index) => (
        <span key={dimension}>
          <span aria-hidden="true">{index === 0 ? 'Classified' : '·'}</span>
          <button type="button" title={`${dimension}: ${value}. Change…`} aria-label={`${dimension}: ${value}. Change`} onClick={change}>
            {value}
          </button>
        </span>
      ))}
    </div>
  );
}

/** The one panel open at a time: colours, text style, or the details at the foot. */
type ElementPanel = 'color' | 'typography' | 'details';

/** Said before the press, since nothing left on the canvas shows it afterwards. */
function whatDeleteTakes(node: DraftNode): string {
  if (node.type === 'group') return 'Remove this boundary and everything in it. Ungroup keeps what is in it.';
  return node.inside ? 'Remove this shape, its connectors and everything inside it.' : 'Remove this shape and its connectors.';
}

/** Shapes that can carry a C4 technology and description (`C4_TEXT_TYPES`). */
const C4_TYPES: ReadonlySet<string> = new Set(C4_TEXT_TYPES);
/** A Boundary asked what product it is: a cluster, or one that already says. No other is asked. */
const carriesProduct = (node: DraftNode): boolean => isCluster(node) || (node.type === 'group' && Boolean(node.technology));

/**
 * An architecture shape's C4 detail: what it is built with, and what it is responsible for. Each field
 * commits when it lets go (blur, or Enter in the one-line technology field) as one coalesced edit, and
 * the shape grows to show what was typed. Keyed by node id by the caller, so switching elements
 * starts from that element's own values — the description is also keyed by its own value, and the
 * technology input synchronizes its draft, so an undo shows through. Without that the field kept
 * the undone text, and the next blur committed it again, silently reversing the undo.
 */
function C4DetailsPanel({ node, sources, forSources, children }: { node: DraftNode; sources: readonly SourceEvidence[] | undefined; forSources: boolean; children?: ReactNode }) {
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const words = useWordsInHand();
  const locked = useUiStore((state) => editingLockedIn(state));
  const commit = (patch: { technology?: string; description?: string }) => useEditorStore.getState().setNodeC4Text(node.id, patch);
  const stop = (event: ReactKeyboardEvent<HTMLElement>) => event.stopPropagation();
  return (
    <>
      <TechnologyInput
        value={node.technology ?? ''}
        onCommit={(technology) => commit({ technology })}
        onConfirm={() => descriptionRef.current?.focus()}
        // Opened for the sources, the typing field is not what was asked for: focus stays where it was.
        autoFocus={!forSources}
      />
      {children}
      {/* Why it exists is what the part is responsible for: the C4 description, drawn small under its name. */}
      <label className="dc-c4-field">
        <span>Why it exists</span>
        <textarea
          ref={descriptionRef}
          dir="auto"
          key={node.description ?? ''}
          className="dc-inspector-control"
          defaultValue={node.description ?? ''}
          maxLength={LIMITS.maxDescriptionLength}
          rows={1}
          placeholder="In a sentence"
          onInput={(event) => {
            const description = event.currentTarget.value;
            words((room) => updateNode(room, node.id, { description }));
          }}
          onBlur={(event) => {
            if (event.currentTarget.value.trim() !== (node.description ?? '')) commit({ description: event.currentTarget.value });
            words(null);
          }}
          onKeyDown={stop}
        />
      </label>
      <OwnerField node={node} />
      <LinksField node={node} readOnly={locked} />
      <StandingFields node={node} readOnly={locked} />
      <ProposedField node={node} readOnly={locked} />
      <SourceEvidenceDetails sources={sources} open={forSources} />
    </>
  );
}

/**
 * Who looks after the part, in a few words. Shared by every drawing of one thing, so a change here
 * is the thing's (`appearances/groups.ts`). Keyed by its own value, so an undo shows through.
 */
function OwnerField({ node }: { node: DraftNode }) {
  const save = (raw: string) => {
    const owner = cleanOwner(raw);
    if (owner === node.owner) return;
    useEditorStore.getState().updateNodeById(node.id, { owner }, owner ? 'Set who looks after it' : 'Clear who looks after it');
  };
  return (
    <label className="dc-c4-field">
      <span>Looked after by</span>
      <input
        key={node.owner ?? ''}
        dir="auto"
        className="dc-inspector-control"
        defaultValue={node.owner ?? ''}
        maxLength={LIMITS.maxOwnerLength}
        placeholder="A team or a person"
        spellCheck={false}
        onBlur={(event) => save(event.currentTarget.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (isImeKeyEvent(event)) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

/**
 * Where to read more about the part: at most a few web addresses, each opened only when clicked,
 * never fetched or previewed. Only `http:` and `https:` are taken (`partContext.ts`).
 */
/**
 * The shape's position lock (`DraftNode.held`), with the other things done to the whole shape: one
 * press locks it where it is, the same press unlocks it, and the closed padlock stays pressed while
 * it is locked. Nothing moves either way.
 */
function PositionLockButton({ node }: { node: DraftNode }) {
  const reading = useUiStore((state) => editingLockedIn(state));
  if (reading) return null;
  const held = node.held === true;
  const label = held ? 'Unlock position' : 'Lock position';
  return (
    <Tooltip content={{ title: label, description: held ? 'It can be moved, resized and arranged again.' : 'It stays where it is and as big as it is. You can still edit and connect it.' }}>
      {(tip) => (
        <Button
          icon={held ? 'lock' : 'unlock'}
          variant="quiet"
          active={held}
          className="dc-popover-direct-action dc-position-lock"
          aria-label={label}
          {...tip}
          onClick={() => void useEditorStore.getState().holdNodes([node.id], !held)}
        />
      )}
    </Tooltip>
  );
}

function LinksField({ node, readOnly }: { node: DraftNode; readOnly: boolean }) {
  const links = node.links ?? [];
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const labelId = useId();
  const problemId = useId();
  const write = (next: NodeLink[], label: string) => useEditorStore.getState().updateNodeById(node.id, { links: next.length > 0 ? next : undefined }, label);
  const add = (input: HTMLInputElement) => {
    const raw = input.value.trim();
    if (!raw) return;
    // An address typed without its scheme is read as https; one with any other scheme is refused.
    const url = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? webAddress(raw) : webAddress(`https://${raw}`);
    if (!url) {
      setProblem('Only web addresses (http or https) can be kept.');
      return;
    }
    setProblem(null);
    if (links.some((link) => link.url === url)) {
      input.value = '';
      return;
    }
    write([...links, { url }], 'Add link');
    input.value = '';
  };
  if (readOnly && links.length === 0) return null;
  return (
    <div className="dc-c4-field dc-part-links">
      <span id={labelId}>Links</span>
      {links.length > 0 && (
        <ul className="dc-part-links-list" aria-labelledby={labelId}>
          {links.map((link) => (
            <li key={link.url}>
              <button
                type="button"
                className="dc-part-link"
                title={link.url}
                onClick={() => {
                  const url = webAddress(link.url);
                  if (url) openLink(url);
                }}
              >
                <span className="dc-part-link-title">{linkLabel(link)}</span>
                <LinkHost link={link} />
              </button>
              {!readOnly && (
                <Button
                  variant="quiet"
                  icon="close"
                  className="dc-part-link-remove"
                  aria-label={`Remove link ${linkLabel(link)}`}
                  onClick={() => {
                    write(links.filter((other) => other.url !== link.url), 'Remove link');
                    // The button pressed is gone with its link: the keyboard goes on to the field, not the page.
                    requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && links.length < LIMITS.maxNodeLinks && (
        <input
          ref={field}
          className="dc-inspector-control"
          aria-label="Add a link"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? problemId : undefined}
          placeholder="https://…"
          inputMode="url"
          spellCheck={false}
          maxLength={LIMITS.maxLinkUrlLength}
          onBlur={(event) => add(event.currentTarget)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (isImeKeyEvent(event)) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              add(event.currentTarget);
            }
          }}
        />
      )}
      {/* An alert, read as it appears: a status line that appears with its words is often not read at all. */}
      {problem && <p id={problemId} className="dc-part-links-problem" role="alert">{problem}</p>}
    </div>
  );
}

/** Whether this drawing shows what exists or a proposed change. One undo step; the drawing's own. */
function ProposedField({ node, readOnly }: { node: DraftNode; readOnly: boolean }) {
  if (readOnly) return node.proposed ? <p className="dc-part-proposed-note">Drawn as proposed</p> : null;
  return (
    <PopoverField label="Status">
      <InspectorSelect
        ariaLabel="Status"
        value={node.proposed ? 'proposed' : 'existing'}
        options={STATUS_OPTIONS}
        onChange={(value) => {
          if (Boolean(node.proposed) !== (value === 'proposed')) useEditorStore.getState().markProposed({ nodes: [node.id] }, value === 'proposed');
        }}
      />
    </PopoverField>
  );
}

/** Memoized: the body re-renders every frame its element is dragged or resized (it tracks the
 *  live position), and none of these props change just because the element moved. */
const ElementInspectorRow = memo(function ElementInspectorRow({
  node,
  hasDlqEdge,
  openPanel,
  setOpenPanel,
  menuDirection,
  getMenuAvoidRect,
  buildCommandContext,
}: {
  node: DraftNode;
  hasDlqEdge: boolean;
  openPanel: ElementPanel | null;
  setOpenPanel: (panel: ElementPanel | null) => void;
  menuDirection: 'up' | 'down';
  getMenuAvoidRect: () => { top: number; bottom: number } | null;
  buildCommandContext: () => CommandContext;
}) {
  const detailsId = useId();
  const diagramStyle = useDiagramStyle();

  // The 0-3 shape-native quick actions for this node — memoized on the specific fields that can
  // change the result, never on `node` itself or `document` wholesale. `node` gets a new identity
  // every animation frame while it's being dragged or resized (this popover tracks live position
  // via `useInternalNode`), and recomputing/rebuilding this list on every one of those frames is
  // exactly the wasted work to avoid; none of `type`/`queueKind`/`deliveryRole`/`hasDlqEdge` change
  // just because the node moved.
  // A Junction's own actions follow its group: one place to go, several to choose from, or none yet.
  const linkPeers = useEditorStore((state) => junctionPeerCount(state, node.link));
  // "Look inside" on a part drawn again leads to the drawing that holds its detail, which follows
  // how many drawings there are. Constant for a shape that is its own thing.
  const samePeers = useEditorStore((state) => drawingPeerCount(state, node.same));
  // What already stands round a shape, as one short word: its tiles are what is not there yet.
  const around = useEditorStore((state) =>
    node.type === 'database'
      ? `${proxiesOf(state.document, node.id).length > 0 ? 'proxied' : ''} ${changesRead(state.document, node.id) ? 'read' : ''}`
      : node.type === 'group'
        ? isFolded(node) ? 'collapsed' : insideOffers(state.document, node)
        : node.type === 'service' && pipelineEnd(node)
          ? `${hasDestinations(state.document) ? 'topics' : ''} ${consumes(state.document, node.id) ? 'consumes' : ''}`
          : '',
  );
  // What there is to explore about a part. Asked for a part alone: any other shape reads nothing.
  const explore = useExplore(C4_TYPES.has(node.type) ? node.id : null);
  // Details opened from the line's "references" shows them, open, rather than waiting on a second click.
  const [detailsForSources, setDetailsForSources] = useState(false);
  // What the shape is called is among them: "Look inside" says whose inside it is ("Draw what runs
  // inside Orders"), by its name or, unnamed, its kind. Without those a shape named a moment ago
  // was still called "Service" in the tooltip.
  const primaryCommands = useMemo(
    () => primaryCommandsFor(buildCommandContext(), node),
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [node.id, node.type, node.text, node.queueKind, node.serviceKind, node.databaseKind, node.actorKind, node.componentKind, node.artifactKind, node.boundaryPreset, node.technology, node.deliveryRole, hasDlqEdge, around, node.inside, node.link, linkPeers, node.same, samePeers],
  );
  // "Look inside" as the explore line offers it: the very command the button above runs.
  const lookInside = primaryCommands.find((command) => command.id === 'look-inside');

  const typeControl = ((): {
    options: InspectorSelectOption[];
    value: string;
    ariaLabel: string;
    onChange: (value: string) => void;
    layout?: 'list' | 'grid' | 'rich';
  } | null => {
    switch (node.type) {
      case 'note':
        return {
          options: NOTE_OPTIONS,
          value: node.noteKind ?? 'note',
          ariaLabel: 'Note kind',
          onChange: (value) =>
            useEditorStore.getState().updateNodeById(node.id, { noteKind: value as NoteKind }, 'Change note kind'),
        };
      case 'code':
        return {
          options: CODE_OPTIONS,
          value: node.language ?? 'plaintext',
          ariaLabel: 'Code language',
          onChange: (value) =>
            useEditorStore.getState().updateNodeById(node.id, { language: value as CodeLanguage }, 'Change language'),
        };
      case 'service':
        // Grid, like Data Store: each kind has its own real silhouette (see
        // `nodes/describe.ts`'s `serviceApi`/`serviceWorker`/`serviceExternal`/`serviceScheduler`/
        // `serviceGateway`), so the preview tiles are genuinely worth scanning visually rather than
        // reading as six copies of one shape with different text.
        return {
          options: SERVICE_OPTIONS,
          value: node.serviceKind ?? 'generic',
          ariaLabel: 'Service type',
          onChange: (value) =>
            useEditorStore.getState().updateNodeById(node.id, { serviceKind: value as ServiceKind }, 'Change service type'),
          layout: 'grid',
        };
      case 'database':
        return {
          options: DATABASE_OPTIONS,
          value: node.databaseKind ?? 'generic',
          ariaLabel: 'Data Store type',
          onChange: (value) =>
            useEditorStore
              .getState()
              .updateNodeById(node.id, { databaseKind: value as DatabaseKind }, 'Change data store type'),
          layout: 'grid',
        };
      case 'queue':
        return {
          options: QUEUE_OPTIONS,
          value: node.queueKind ?? 'queue',
          ariaLabel: 'Queue type',
          onChange: (value) =>
            useEditorStore.getState().updateNodeById(node.id, { queueKind: value as QueueKind }, 'Change queue type'),
        };
      case 'group':
        return {
          options: boundaryOptions(node.accent),
          value: node.boundaryPreset ?? 'boundary',
          ariaLabel: 'Boundary kind',
          onChange: (value) =>
            useEditorStore.getState().updateNodeById(node.id, { boundaryPreset: value as BoundaryPreset }, 'Change boundary kind'),
          layout: 'rich',
        };
      case 'actor':
        return {
          options: ACTOR_OPTIONS,
          value: node.actorKind ?? 'human',
          ariaLabel: 'Actor type',
          onChange: (value) =>
            useEditorStore.getState().updateNodeById(node.id, { actorKind: value as ActorKind }, 'Change actor type'),
        };
      case 'component':
        return {
          options: COMPONENT_OPTIONS,
          value: node.componentKind ?? 'generic',
          ariaLabel: 'Component type',
          onChange: (value) =>
            useEditorStore.getState().updateNodeById(node.id, { componentKind: value as ComponentKind }, 'Change component type'),
        };
      case 'artifact':
        return {
          options: ARTIFACT_ICON_OPTIONS,
          value: node.artifactKind ?? 'file',
          ariaLabel: 'Artifact type',
          onChange: (value) =>
            useEditorStore.getState().updateNodeById(node.id, { artifactKind: value as ArtifactKind }, 'Change artifact type'),
          layout: 'grid',
        };
      case 'text':
        return {
          options: TEXT_ROLE_OPTIONS,
          value: effectiveTextRole(node),
          ariaLabel: 'Text role',
          onChange: (value) =>
            useEditorStore.getState().updateNodeById(node.id, { textRole: value as TextRole }, 'Change text role'),
        };
      default:
        return null;
    }
  })();

  // A mouse has a double-click, Delete and the right-click menu for these. A finger has none of them,
  // so with one they stay here.
  const touch = coarsePointer();
  const directCommands = useMemo(() => {
    if (!touch) return [];
    const commands = nodeCommands(buildCommandContext(), node);
    const ids = ['edit-text', 'delete'];
    return ids
      .map((id) => commands.find((command) => command.id === id))
      .filter((command): command is Command => command !== undefined);
    // Position changes do not affect these commands; avoid rebuilding them during a drag.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [node.id, node.type, buildCommandContext, touch]);

  // How many there are is said beside the kind once there is more than one; until then it is a detail.
  const members = clusterMembers(node);
  const counted = (node.type === 'service' && countsInstances(node)) || Boolean(members);
  const instances = counted && (
    <PopoverField label={members ? `${members.charAt(0).toUpperCase()}${members.slice(1)}s` : 'Instances'}>
      <ReplicaStepper nodeId={node.id} replicas={node.replicas ?? 1} members={members} />
    </PopoverField>
  );
  // Where it was when the popover opened is where it stays: counting up from Details must not take the
  // button from under the pointer.
  const [several] = useState((node.replicas ?? 1) > 1);
  // The same for what fails together: a Boundary that says so shows it, one that only groups does not ask.
  const [scoped] = useState(node.failureDomain !== undefined);
  const failsTogether = node.type === 'group' && (
    <PopoverField label="Fails together">
      <FailureDomainControl node={node} preferredDirection={menuDirection} getAvoidRect={getMenuAvoidRect} />
    </PopoverField>
  );
  const hasDetails = C4_TYPES.has(node.type) || node.type === 'group';
  const toggleDetails = () => {
    setDetailsForSources(false);
    setOpenPanel(openPanel === 'details' ? null : 'details');
  };
  const colour = (
    <InspectorColourButton
      label="Element colour"
      accent={node.accent}
      open={openPanel === 'color'}
      onClick={() => setOpenPanel(openPanel === 'color' ? null : 'color')}
    />
  );

  return (
    <>
      <div className="dc-popover-fields">
        <PopoverField label={KIND_WORDS[node.type] ?? (typeControl ? 'Kind' : 'Colour')} aside={colour}>
          {typeControl && (
            <InspectorSelect
              ariaLabel={typeControl.ariaLabel}
              value={typeControl.value}
              options={[...typeControl.options, ...turnIntoOptions(node.type)]}
              onChange={(value) => {
                const type = turnedInto(value);
                if (type) useEditorStore.getState().convertSelection(type);
                else typeControl.onChange(value);
              }}
              preferredDirection={menuDirection}
              getAvoidRect={getMenuAvoidRect}
              layout={typeControl.layout}
            />
          )}
        </PopoverField>
        {node.type === 'sequence' && (
          <PopoverField label="Numbers">
            <Button
              variant="quiet"
              aria-label={`Message numbers: ${node.sequence?.numberMessages === false ? 'Hidden' : 'Shown'}`}
              aria-pressed={node.sequence?.numberMessages !== false}
              title="Show or hide message numbers on this sequence"
              onClick={() => sequenceActions.setMessageNumbering(node.id, node.sequence?.numberMessages === false)}
            >
              {node.sequence?.numberMessages === false ? 'Hidden' : 'Shown'}
            </Button>
          </PopoverField>
        )}
        {node.type === 'text' && (
          <PopoverField label="Style">
            <Button
              variant="quiet"
              active={openPanel === 'typography'}
              aria-expanded={openPanel === 'typography'}
              aria-label="Text style"
              title="Font, emphasis, alignment, background"
              onClick={() => setOpenPanel(openPanel === 'typography' ? null : 'typography')}
            >
              Aa
            </Button>
          </PopoverField>
        )}
        {several && instances}
        {scoped && failsTogether}
      </div>

      {primaryCommands.length > 0 && (
        <div className="dc-element-action-row">
          <TooltipGroup>
            {primaryCommands.map((command) => {
              const description = QUICK_ACTION_HINTS[command.id] ?? command.hint;
              return (
                <Tooltip
                  key={command.id}
                  content={{
                    title: menuLabelOf(command),
                    ...(description ? { description } : {}),
                    ...(shownShortcut(command.id, command.shortcut) ? { shortcut: shownShortcut(command.id, command.shortcut) } : {}),
                  }}
                >
                  {(tip) => (
                    <Button
                      variant="quiet"
                      className="dc-popover-action dc-element-action-tile"
                      {...tip}
                      onClick={() => command.run(buildCommandContext())}
                    >
                      <TileGlyph command={command.id} node={node} diagramStyle={diagramStyle} />
                      <span>{menuLabelOf(command)}</span>
                    </Button>
                  )}
                </Tooltip>
              );
            })}
          </TooltipGroup>
        </div>
      )}

      {directCommands.length > 0 && (
        <div className="dc-element-action-row dc-element-touch-row">
          {directCommands.map((command) => (
            <Fragment key={command.id}>
              {/* Before Delete, which stays last: the lock is something done to the shape, not its end. */}
              {command.id === 'delete' && <PositionLockButton node={node} />}
              <Button
                icon={command.id === 'delete' ? 'trash' : 'pencil'}
                variant={command.id === 'delete' ? 'danger' : 'quiet'}
                className="dc-popover-direct-action"
                aria-label={command.id === 'delete' ? 'Delete' : node.type === 'group' ? 'Edit caption' : 'Edit text'}
                title={command.id === 'delete' ? whatDeleteTakes(node) : undefined}
                onClick={() => command.run(buildCommandContext())}
              />
            </Fragment>
          ))}
        </div>
      )}

      {/* Only for a part with something to explore: a lone shape, and anything that is not a part, shows nothing. */}
      {explore && (
        <ExploreLine
          nodeId={node.id}
          reading={explore}
          inside={lookInside ? { title: menuLabelOf(lookInside), run: () => void lookInside.run(buildCommandContext()) } : null}
          onSources={() => {
            setDetailsForSources(true);
            setOpenPanel('details');
          }}
          buildCommandContext={buildCommandContext}
        />
      )}

      {/* Only for a part drawn in another view too: nothing is mounted, or asked, for any other shape. */}
      {node.same && samePeers > 0 && <DrawnElsewhere nodeId={node.id} same={node.same} buildCommandContext={buildCommandContext} />}

      {openPanel === 'color' && (
        <InspectorColourPalette accent={node.accent} onChange={(accent) => {
          useEditorStore.getState().updateNodeById(node.id, { accent }, 'Recolour');
          setOpenPanel(null);
        }} />
      )}

      {openPanel === 'typography' && node.type === 'text' && (
        <div className="dc-popover-panel dc-typography-panel">
          <div className="dc-emphasis-group">
            <Button
              variant="quiet"
              active={node.textBold}
              aria-pressed={Boolean(node.textBold)}
              aria-label="Bold"
              title={`Bold (${node.textBold ? 'on' : 'off'}, ${MOD_SYMBOL}B)`}
              style={{ fontWeight: 700 }}
              onClick={() => useEditorStore.getState().updateNodeById(node.id, { textBold: !node.textBold }, 'Toggle bold')}
            >
              B
            </Button>
            <Button
              variant="quiet"
              active={node.textItalic}
              aria-pressed={Boolean(node.textItalic)}
              aria-label="Italic"
              title={`Italic (${node.textItalic ? 'on' : 'off'}, ${MOD_SYMBOL}I)`}
              style={{ fontStyle: 'italic' }}
              onClick={() =>
                useEditorStore.getState().updateNodeById(node.id, { textItalic: !node.textItalic }, 'Toggle italic')
              }
            >
              I
            </Button>
          </div>
          <span className="dc-popover-divider" aria-hidden="true" />
          <div className="dc-font-group" role="group" aria-label="Font">
            {TEXT_FONTS.map((textFont) => {
              const current = (node.textFont ?? (effectiveTextRole(node) === 'technical' ? 'mono' : 'sans')) === textFont;
              return (
                <Button
                  key={textFont}
                  variant="quiet"
                  active={current}
                  aria-pressed={current}
                  aria-label={`${FONT_LABELS[textFont]} font`}
                  title={FONT_LABELS[textFont]}
                  style={{ fontFamily: familyOf(textFont) }}
                  onClick={() => useEditorStore.getState().updateNodeById(node.id, { textFont }, 'Change font')}
                >
                  Aa
                </Button>
              );
            })}
          </div>
          <span className="dc-popover-divider" aria-hidden="true" />
          <div className="dc-background-group" role="group" aria-label="Background">
            {(['none', ...TEXT_BACKGROUNDS] as const).map((background) => {
              const current = (node.textBackground ?? 'none') === background;
              return (
                <Button
                  key={background}
                  variant="quiet"
                  active={current}
                  aria-pressed={current}
                  aria-label={`${BACKGROUND_LABELS[background]} background`}
                  title={`Background: ${BACKGROUND_LABELS[background]}`}
                  className="dc-background-option"
                  data-background={background}
                  onClick={() =>
                    useEditorStore
                      .getState()
                      .updateNodeById(node.id, { textBackground: background === 'none' ? undefined : background }, 'Change background')
                  }
                >
                  <span aria-hidden="true">Ab</span>
                </Button>
              );
            })}
          </div>
          <span className="dc-popover-divider" aria-hidden="true" />
          <div className="dc-align-group" role="group" aria-label="Text alignment">
            {TEXT_ALIGNS.map((align) => (
              <Button
                key={align}
                icon={ALIGN_ICONS[align]}
                variant="quiet"
                active={(node.textAlign ?? 'left') === align}
                aria-pressed={(node.textAlign ?? 'left') === align}
                aria-label={`Align ${align}`}
                title={`Align ${align}`}
                onClick={() => useEditorStore.getState().updateNodeById(node.id, { textAlign: align }, 'Change alignment')}
              />
            ))}
          </div>
        </div>
      )}

      {hasDetails && (
        <>
          {openPanel === 'details' && (
            <div id={detailsId} className="dc-popover-details">
              {node.type === 'group' ? (
                <>
                  {carriesProduct(node) && (
                    <TechnologyInput key={node.id} cluster={isCluster(node)} autoFocus value={node.technology ?? ''} onCommit={(technology) => useEditorStore.getState().setNodeC4Text(node.id, { technology })} />
                  )}
                  {!several && instances}
                  {!scoped && failsTogether}
                </>
              ) : (
                // The sources are the part's, over all of its drawings: what the line above counted.
                <C4DetailsPanel key={node.id} node={node} sources={explore?.sources ?? node.evidence} forSources={detailsForSources}>
                  {!several && instances}
                  {node.type === 'actor' && (
                    <PopoverField label="Frame">
                      <InspectorSelect
                        ariaLabel="Actor frame"
                        value={node.actorFrame ?? 'framed'}
                        options={ACTOR_FRAME_OPTIONS}
                        onChange={(value) =>
                          useEditorStore.getState().updateNodeById(node.id, { actorFrame: value as ActorFrame }, 'Change actor frame')
                        }
                        preferredDirection={menuDirection}
                        getAvoidRect={getMenuAvoidRect}
                      />
                    </PopoverField>
                  )}
                </C4DetailsPanel>
              )}
            </div>
          )}
          <DetailsFoot open={openPanel === 'details'} controls={detailsId} onToggle={toggleDetails} />
        </>
      )}
    </>
  );
});

/** What the first line is called where "Kind" is not the word for it. */
const KIND_WORDS: Partial<Record<DraftNode['type'], string>> = { text: 'Role', code: 'Language' };

/** What a tile adds, as the toolbar draws it. */
const TILE_SHAPES: Record<string, string> = {
  'add-data-store': 'database',
  'add-replica': 'database',
  'add-standby': 'database',
  'add-dead-letter-queue': 'queue',
  'remove-dead-letter-queue': 'queue',
  'add-subscriber': 'queue',
  'add-consumer': 'service',
  'add-routed-service': 'gateway',
  'add-pooler': 'database-proxy',
  'add-cdc-connector': 'worker',
  'publish-to-topic': 'queue',
  'consume-from-topic': 'queue',
  'add-inside-topic': 'queue',
  'add-inside-queue': 'queue',
  'add-inside-service': 'service',
  'add-inside-source': 'worker',
  'add-inside-sink': 'worker',
};

function TileGlyph({ command, node, diagramStyle }: { command: string; node: DraftNode; diagramStyle: ReturnType<typeof useDiagramStyle> }) {
  // Something already inside is shown as it is; an empty inside is only the way in.
  if (command === 'look-inside' && node.inside) return <DepthGlyph diagramStyle={diagramStyle} seedId={node.id} />;
  const shape = TILE_SHAPES[command] ?? (command.startsWith('add-inside-') ? 'boundary' : null);
  if (shape) return <ToolGlyph id={shape} />;
  const icon = menuIconOf(command);
  return icon ? <Icon name={icon} size={17} /> : null;
}

/** How many instances a Service runs — "×3" on the canvas. One step either way per click; one
 *  instance is the floor and draws no stack. Typing "×3" after the name does the same. */
function ReplicaStepper({ nodeId, replicas, members }: { nodeId: string; replicas: number; members?: ReturnType<typeof clusterMembers> }) {
  const what = members ? `${members}s` : 'instances';
  const title = what.charAt(0).toUpperCase() + what.slice(1);
  const set = (count: number) =>
    useEditorStore.getState().updateNodeById(nodeId, { replicas: replicasField(count) }, `Change ${what}`);
  return (
    <Tooltip content={{ title, description: members ? `How many ${what} this cluster has.` : 'How many copies of this service run. Or type ×3 after its name.' }}>
      {(tip) => (
        <span className="dc-element-replicas" role="group" aria-label={`${title}: ${replicas}`} {...tip}>
          <Button variant="quiet" aria-label={`Fewer ${what}`} disabled={replicas <= 1} onClick={() => set(replicas - 1)}>
            −
          </Button>
          <span aria-hidden="true">×{replicas}</span>
          <Button variant="quiet" aria-label={`More ${what}`} disabled={replicas >= LIMITS.maxReplicas} onClick={() => set(replicas + 1)}>
            +
          </Button>
        </span>
      )}
    </Tooltip>
  );
}
