import { create } from 'zustand';
import type { SequenceEdit, SequenceFocus } from '../sequence/focus';
import type { AcrossChoice } from '../agent/discovered';
import type { CommandStage } from '../commands/types';
import type { ArrangeFix } from '../lib/arrangeFixes';
import type { StandInAs, StandInChoice, StandInReplication } from '../resilience/plan';
import type { Preset } from '../lib/presets';
import { ANY_CANDIDATE, dismissalKey } from '../continuation/dismissal';
import type { DismissalKey, MaterializedContinuation } from '../continuation';
import { experienceFor, type ViewerReason, type Workspace } from '../capability/policy';
import { EMPTY_PLACES, type Places } from '../depth/history';
import type { DepthPath } from '../depth/tree';
import type { Accent, DraftDocument, DraftEdge, DraftNode, DraftViewport, InkColor, OpenPointTarget } from '../document/types';
import type { Told } from '../presentation/composition';
import type { NarrativeRegion } from '../presentation/narrativePlacement';
import type { ExportMode } from '../export/exportTypes';
import type { PresentationReveal } from '../presentation/presentationAttachments';
import { readPreference, writePreference } from '../lib/preferences';
import { PRODUCT } from '../product';
import { markLastSeenRelease, readLastSeenRelease } from '../releases/seen';

/**
 * The linked places of one Junction, shown beside it (`canvas/JunctionPeek.tsx`).
 *
 * `hover`: the pointer rested on it; the card goes when the pointer leaves both. `ask`: somebody
 * asked for it (the Go key on a Junction with several counterparts, the menu, a click while
 * presenting); it stays until dismissed and takes the keyboard.
 */
export interface JunctionPeekState {
  id: string;
  by: 'hover' | 'ask';
}

export type NewCanvasRequest =
  /** The bundled example. `walkthrough`: it starts its walkthrough once it has opened. */
  | { kind: 'example'; walkthrough?: true }
  /** A blank canvas, made the way this host makes one. */
  | { kind: 'blank' }
  | { kind: 'canvas'; document: DraftDocument };

export interface FlowTrace {
  documentId: string;
  path: string[];
  revision: number;
  flowId?: string;
  title: string;
  edgeIds: string[];
  choices: string[];
  message: string;
}

/** The Settings pages the editor itself can ask for, on the web and the desktop. */
/** The Appearance panel's three short pages: what to draw in, the paper, and the pen. */
export type StylePanelTab = 'styles' | 'canvas' | 'drawing';

export type ToastAction = { label: string; run: () => void };

/** What the Library shows and where it was left (`ui/Library/workspace/model.ts` for the shapes). */
export interface LibraryWorkspaceView {
  scope: { kind: 'everything' | 'recent' | 'pinned' | 'drafts' | 'archive' } | { kind: 'project'; id: string; folder?: string } | { kind: 'collection'; id: string } | { kind: 'deleted' } | { kind: 'smart'; id: 'unfinished' | 'architecture' | 'interactions' | 'code' | 'attention' | 'older' | 'duplicates' } | { kind: 'connections'; id: string };
  filters: { projects: readonly string[]; range: 'any' | 'today' | 'week' | 'month' | 'older' };
  query: string;
  focused: number;
  scrollTop: number;
}
/**
 * A toast's optional button — e.g. "Undo" for something that was just removed — and, for the rare
 * question with more than one answer (a join request while presenting), the other answers beside it.
 */
export type Toast = { id: number; message: string; tone: 'info' | 'error'; action?: ToastAction; alternatives?: ToastAction[] };

/**
 * Drives the small type-picker menu (`QuickConnectMenu`) for the two
 * gestures that need to ask "what should appear here?" rather than guessing:
 * a connection handle dragged onto empty canvas (`source` present — the
 * chosen type is created *and* wired to `source`), and a double-click on
 * empty canvas with no tool armed (`source` absent — the chosen type is
 * simply created at `flowPosition`) — plus `]` on a shape continuation has
 * no suggestion for (`asked`), which asks the same question back instead of
 * doing nothing. Screen coordinates are fixed for the life of the menu so it
 * does not drift if the user pans while choosing.
 */
export interface QuickConnectState {
  /** Absent for a plain double-click-to-create; present for a connector dropped on empty canvas. */
  source?: string;
  /** The other selected shapes the drag carried (`fanInSources`): the chosen row is connected from
   *  each of them too, as a drop on an existing shape would be. */
  fanIn?: readonly string[];
  flowPosition: { x: number; y: number };
  screenPosition: { x: number; y: number };
  /** The raw drop point in flow coordinates (`flowPosition` is that point already offset for a
   *  default-sized box) — so a picker row of any size can be centred on where the user let go. */
  center?: { x: number; y: number };
  /**
   * Opened by `]` on a shape Draft Canvas won't guess for, rather than by a drop: there is no
   * point anyone let go of, so a row is placed beside `source` the way a `]` suggestion would be
   * (`flowPosition` only when nothing fits) — see `offerFor`.
   */
  asked?: boolean;
  /** One line above the rows saying why there is no suggestion (`continuation/ambiguity.ts`). */
  note?: string;
}

/**
 * The list that says which topic an arrow means (`commands/destinations.ts`): for connectors that end
 * at a messaging cluster, or for a shape asked where it publishes or what it consumes.
 */
export type DestinationMenuState = (
  | {
      edges: readonly string[];
      end: 'source' | 'target';
      /** The gesture that opened the list drew them: what is chosen is part of that undo step. */
      drawn?: boolean;
    }
  | { shape: string; way: 'publish' | 'consume' }
) & {
  /** Where it opens, on screen: a point, or the button that asked for it. Absent, beside what it is about. */
  at?: { x: number; y: number; width?: number; height?: number };
  /** The cluster it asks about, to stand clear of while there is room near `at`: its topics are the answer. */
  beside?: string;
};

/** A Note/Code card standing in as its own capsule mid-drag — see `dragCapsule` below and
 *  `src/canvas/dragCapsule.ts` for when a card collapses into one. */
export interface DragCapsuleState {
  nodeId: string;
  /** Where the grab landed on the card, in flow units from its top-left. The capsule is drawn
   *  from here, so it stays under the cursor no matter which corner of a large card was grabbed. */
  offsetX: number;
  offsetY: number;
  /** A small lean toward an armed connector's landing point, in screen pixels. Zero otherwise. */
  nudgeX: number;
  nudgeY: number;
}

/** What was right-clicked (or Shift+F10'd) to open the context menu — `id` is absent for `pane`
 *  (nothing under the pointer) and `selection` (the target is "whatever's currently selected", not
 *  one specific id, since a multi-selection has no single owner). */
export type ContextMenuTarget =
  | { kind: 'pane' }
  | { kind: 'node'; id: string }
  | { kind: 'edge'; id: string }
  | { kind: 'selection' }
  /** Chosen sketch strokes (`inkSelection`). */
  | { kind: 'ink' };

/**
 * Drives the right-click context menu — mirrors `QuickConnectState`'s shape and reasoning exactly.
 * `screenPosition` is fixed for the life of the menu (it does not track pan/zoom); `flowPosition` is
 * the same click converted to document coordinates, used by the pane menu's "Add …"/"Paste" rows —
 * meaningless for `node`/`edge`/`selection` targets, which act on the target itself, not a point.
 */
/** What is in hand to be put down (`UiStore.junctionPlacing`). */
export interface PlacingState {
  /** The Junction to link to, or the part to draw again. */
  sourceId: string;
  /** Present when it is a part drawn in another view; absent for a Junction's counterpart. */
  part?: true;
}

export interface ContextMenuState {
  target: ContextMenuTarget;
  screenPosition: { x: number; y: number };
  flowPosition: { x: number; y: number };
  /** Opened with Shift+F10 or the menu key: the first row starts highlighted so arrows and Enter
   *  work at once. A right-click starts with nothing highlighted, as a native menu does. */
  viaKeyboard?: boolean;
}

/**
 * The one continuation Draft Canvas is currently offering — see `src/continuation/` for how it is
 * chosen and `canvas/ContinuationGhost.tsx` for how it is shown. `trigger` records which moment
 * produced it: a `'select'` offer is owned by `useContinuation` (recomputed as the document and
 * selection move); a `'drop'` offer is owned by the Quick Connect menu for as long as it is open.
 * Ephemeral by construction — never persisted, never in history, never in the document.
 */
/** An AI agent's provisional change to the view on screen (see `UiState.agentPreview`). */
export interface AgentPreview {
  opId: number;
  /** Numbered with the preparation's progress: a later candidate replaces an earlier one. */
  seq: number;
  /** The room it was prepared for; shown only while the person is in that room. */
  path: readonly string[];
  /** The whole view as it would be after the change. */
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
  /** The view as the agent read it, what the change is told apart from: diffed against the view on
   *  screen instead, a shape the person added meanwhile would show as one the agent removes. */
  base?: { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] };
}

/**
 * What one gesture would compose in the room on screen (a replica, a standby or a peer of the shapes
 * asked of), worked out and not yet applied: shown on the canvas as ghosts where it would go
 * (`canvas/AgentPreviewLayer.tsx`) with its few choices beside it (`ui/Editor/ComposeBar.tsx`).
 * Transient like every preview here: never saved, undone or exported, and dropped the moment the
 * room it was worked out from changes. Every choice made in the bar works the plan out again
 * (`commands/standIn.ts`); only `editorStore.commitCompose` applies one, as one undo step.
 */
export interface ComposePreview {
  /** The room it was worked out for, and that room exactly as it was then. */
  path: readonly string[];
  base: DraftDocument;
  /** What it is composed for, and as what. */
  of: readonly string[];
  as: StandInAs;
  /** Where it can go, the first being the one offered first, and where it goes now. */
  choices: readonly StandInChoice[];
  choice: string;
  /** A replica only: said to be able to take over. */
  canTakeOver: boolean;
  /** Whether a copying connector is drawn, and what it says of waiting. */
  replication: StandInReplication;
  /** Who a path could be drawn from, and whether one is. */
  callers: readonly string[];
  paths: boolean;
  /** The room with it added, or `null` with the reason when there is no place for it as chosen. */
  view: DraftDocument | null;
  refused?: string;
  /** What it adds, for the selection once applied. */
  nodes: readonly string[];
}

/**
 * What Tidy up would do to the room on screen, worked out and not yet applied: shown on the canvas
 * as a tracing sheet (`canvas/AgentPreviewLayer.tsx`) with Apply and Cancel beside it
 * (`ui/Editor/TidyBar.tsx`). Transient like every preview here: never saved, undone or exported, and
 * dropped the moment the room it was worked out from changes.
 */
export interface TidyPreview {
  /** The room it was worked out for, and that room exactly as it was then: applying is refused,
   *  and the preview dropped, once either differs from what is on screen. */
  path: readonly string[];
  base: DraftDocument;
  /** That room after tidying. */
  view: DraftDocument;
  /** How many shapes it nudges, connectors it re-attaches and captions it moves, for the bar's summary. */
  moved: number;
  reattached: number;
  captions?: number;
  /** Connectors re-attached, and shapes nudged, to clear a crowded caption. */
  captionLines?: number;
  captionShapes?: number;
  /** Crowded captions it found no safe way to clear, which the bar says. */
  captionsLeft?: number;
  /** Crowded captions not looked at again because the work budget ran out. */
  captionsUnchecked?: number;
  /** Whether only the selection was tidied. */
  scoped: boolean;
  /** The work budget was spent before every repair was tried (a large diagram): running Tidy up
   *  again on the result continues. */
  partial?: boolean;
  /** How many sketches the room holds: they stay where they are, which the bar says. */
  sketches?: number;
  /** Shapes held in place that the cleanup left alone. */
  held?: number;
}

/** Tidy up found nothing to change. */
export interface TidyNothing {
  nothing: true;
  /** It ran out of its work budget on a large diagram before it could tell. */
  stopped: boolean;
  /** What reads badly all the same (`agent/proportion.ts`): laying the room out again may fix it. */
  reads: ArrangeFix[];
  /** Crowded captions Tidy up found no safe way to clear: it is not "already tidy" then. */
  captionsLeft?: number;
  /** Crowded captions it never got to, having stopped early. */
  captionsUnchecked?: number;
}

/**
 * What Arrange would do to the room on screen: the room laid out again from scratch, reading each
 * way the person can choose between, shown like Tidy up's preview (a tracing sheet with a bar beside
 * it, `ui/Editor/ArrangeBar.tsx`) and applied only on Apply, as one undo step. Transient like every
 * preview here: never saved, undone or exported, and dropped the moment the room changes.
 */
export interface ArrangePreview {
  /** The room it was worked out for, and that room exactly as it was then (see `TidyPreview`). */
  path: readonly string[];
  base: DraftDocument;
  /** That room arranged, by the reading direction it was laid out in. A selection, which has to
   *  read the way the rest of the view does, has only that one. */
  options: Partial<Record<ArrangeDirection, DraftDocument>>;
  /** The direction shown, and the one Apply applies: the suggested one until the person picks. */
  direction: ArrangeDirection;
  /** What the layout recommends: the way the room reads now, unless the other reads clearly better
   *  or fits a screen clearly better (`agent/arrange.ts`). */
  suggested: ArrangeDirection;
  /** The way the room reads now. */
  current: ArrangeDirection;
  /** Whether only the selection was arranged. */
  scoped: boolean;
  /** What the canvas shows while the person decides: see `ArrangeShow`. */
  show: ArrangeShow;
  /** What each arrangement fixes that reads badly now (`agent/proportion.ts`): names stacked into
   *  columns, captions with no room, header-heavy boundaries, an overview too small to read. Only
   *  what that arrangement resolves, so nothing is reported that Apply would not change. */
  fixes?: Partial<Record<ArrangeDirection, ArrangeFix[]>>;
  /** The work budget was spent before every repair was tried (a large diagram). */
  partial?: boolean;
  /** Only one direction is offered because the budget was spent on the first, not because the other
   *  adds nothing: the bar says why the choice is missing. */
  alternativeSkipped?: boolean;
  /** How many sketches the room holds: they stay where they are, which the bar says. */
  sketches?: number;
  /** Shapes held in place that the arrangement was worked out around: the bar says they stay. */
  held?: number;
  /** Places two connectors cross, now and in each arrangement offered: the bar's "Crossings 12 → 3". */
  crossings?: { before: number; after: Partial<Record<ArrangeDirection, number>> };
  /** The flow this arrangement lays out in one line, when one was chosen. */
  followed?: string;
  /** The spacing this arrangement was asked for, when one was chosen; absent for the standard one. */
  spacing?: 'compact' | 'spacious';
  /** Asked for with a preset (a direction, a spacing, a flow to follow): Apply plays the
   *  rearrangement (`canvas/arrangeMotion.ts`) instead of cutting to it. */
  motion?: boolean;
}

export type { ArrangeFix };

/** A layout job in flight (see `UiStore.layoutBusy`). */
export interface LayoutBusy {
  kind: 'arrange' | 'tidy';
  /** Whether only the selection is being worked on. */
  scoped: boolean;
  cancel: () => void;
}

export type ArrangeDirection = 'right' | 'down';

/**
 * What an Arrange preview puts on the canvas. `result` is the proposal alone, framed to fit, since
 * that is the picture being judged; `before` lifts the sheet off the diagram as it is, in the view the
 * person had; `moves` lays both in one frame, every shape trailing back to where it stands now. The
 * last used to be the only one, and made the decision harder: framing both made the result smaller,
 * and a whole re-layout's outlines and trails crossed it everywhere.
 */
export type ArrangeShow = 'result' | 'before' | 'moves';

/**
 * A pending MCP proposal's reviewed result, shown as a ghost on the canvas alongside
 * `ProposalPanel`'s text diff (see `UiState.proposalPreview`). Keyed by `proposalId` rather than
 * `agentPreview`'s `opId`/`seq` — a proposal under review and an agent mid live-write are two
 * independent, simultaneously-possible things, and switching between two proposals must replace
 * this wholesale rather than merge into whatever the last one left behind.
 */
export interface ProposalPreview {
  proposalId: string;
  /** The room the proposal targets; shown only while the person is in that room. */
  path: readonly string[];
  /** The whole view as it would be after the proposal is accepted. */
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
  /** The review panel's "Show on canvas" toggle — ghost data stays cached while this is off. */
  visible: boolean;
}

/**
 * What adding a person's choice from a connected source would put in the diagram, worked out and
 * not yet added: drawn as a ghost on the canvas (`canvas/AgentPreviewLayer.tsx`) with Add and
 * Cancel beside it (`ui/Editor/sources/SourcePreviewBar.tsx`). Transient like every preview here:
 * never saved, undone, shared or exported, and dropped the moment the diagram changes. Add works
 * the same choice out again on the diagram as it is then (`sourcesStore.addFromSnapshot`).
 */
export interface SourcePreview {
  sourceId: string;
  /** What the person calls the source, for the bar. */
  sourceName: string;
  /** The view the new shapes go into; the ghost shows only while the person is in it. */
  path: readonly string[];
  /** That view as it would be after adding. */
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
  /**
   * The whole diagram as it would be after adding. What is added may go inside shapes: a view the
   * person looks into while the preview is up shows its own part of it, read from here.
   */
  after: DraftDocument;
  /**
   * Of the new shapes, the ones that go inside shapes and not into the view the preview opened on:
   * how many, in how many views. `unseen`: some of those views are inside shapes that are
   * themselves new, so there is nowhere to look until they are added.
   */
  within?: { shapes: number; views: number; unseen: boolean };
  /** What is placed or shown another way than asked, as sentences. */
  notes?: readonly string[];
  /** `editorStore.revision` when it was worked out: any edit since makes it stale. */
  revision: number;
  /** New shapes, new connectors, and shapes or connectors that only gain a reference. */
  shapes: number;
  connectors: number;
  references: number;
  /** The ids that are new, selected once they are added. */
  added: { nodes: readonly string[]; edges: readonly string[] };
  /** The shape it goes inside of, when the person asked for that: its name, and where they stood before stepping in. */
  inside?: { name: string; from: readonly string[] };
  /** Add was pressed and is being worked out: the diagram changing now is this preview going in, not going stale. */
  committing?: boolean;
  /** The choice itself, handed to `addFromSnapshot` on Add. */
  selection: { facts?: readonly string[]; links?: readonly string[]; drawnAs?: Readonly<Record<string, string>>; attach?: readonly string[]; view?: readonly string[]; inside?: string };
  /**
   * A candidate across two sources being confirmed, handed to `addAcross` on Add in place of
   * `selection`: Add draws it and keeps the decision; Cancel decides nothing.
   */
  across?: AcrossChoice;
  /** What the bar says it is, when it is about one thing: the candidate's own sentence. */
  title?: string;
}

/** How a change read from a source is shown while it is reviewed: the drawing, the ghosts over it, or the result. */
export type LivingShow = 'existing' | 'proposed' | 'result';

/**
 * The change from a connected source being reviewed on the canvas (Living Architecture). Transient:
 * never saved, undone, shared or exported, and cleared when another diagram opens, when presenting
 * starts and when the bar is closed. Set only by the person entering review.
 */
export interface LivingReview {
  sourceId: string;
  recordId: string;
  show: LivingShow;
}

/** The Evidence lens while it is on, and the drawing whose references are listed (`kind:path/id`), when one is. */
export interface SourceLens {
  at?: string;
}

/** What the reviewed change would make of the view it is in, worked out and not applied. */
export interface LivingPreview {
  recordId: string;
  path: readonly string[];
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
  /** `editorStore.revision` it was worked out on: any edit since makes it stale. */
  revision: number;
  /** Shapes whose label it changes, as drawn now and as it would be. */
  renames: readonly { id: string; before: string; after: string }[];
  /** The change is potential: drawn with a dotted outline and a question mark. */
  uncertain: boolean;
}

export interface ContinuationOffer extends MaterializedContinuation {
  trigger: 'select' | 'drop';
  /**
   * Every candidate id the user could cycle to from here, best first (this offer's own `id`
   * included). Only `'select'` offers carry it; one entry or none means there is nothing to cycle.
   */
  alternatives?: readonly string[];
  /**
   * What the preview would add, as it was shown (`previewSignature`): accepting checks the live
   * drawing still gives exactly this (`revalidateOffer`) and refreshes the ghost instead when it
   * doesn't. Only on offers shown ahead of being accepted — the selection's ghost and `]`.
   */
  signature?: string;
}

/**
 * The candidate the user cycled to (or asked for with `]`) at one anchor. Pinned to the
 * neighborhood it was chosen in: once that changes — an accept, a new connector — the choice no
 * longer applies and the quiet suggestion takes over again.
 */
export interface ContinuationCycle {
  anchorId: string;
  neighborhoodKey: string;
  candidateId: string;
}

/** How many accepted continuations the session remembers for ranking. */
const RECENT_LIMIT = 12;

/** How long accepted nodes keep their one-shot settle marker — just past the 180 ms animation. */
const SETTLE_MS = 240;
let settleTimer: ReturnType<typeof setTimeout> | undefined;
/** How long a continuation notice ("No other suggestions") stays up — long enough to read, and to be announced once. */
const CONTINUATION_NOTICE_MS = 1800;
let continuationNoticeTimer: ReturnType<typeof setTimeout> | undefined;
/** Long enough for the slowest change animation in `canvas.css` (a connector drawing itself, ~420 ms). */
const CHANGE_MARK_MS = 560;
let changeTimer: ReturnType<typeof setTimeout> | undefined;
const NO_IDS: ReadonlySet<string> = new Set();

const CONTINUATION_PREFERENCE = 'continuation';
const LEGEND_PREFERENCE = 'legend';
const NO_MOVING_NODES: ReadonlySet<string> = new Set();

/** Off unless this device asked for it. Read once at startup, as `initialContinuationsEnabled` is. */
function initialLegendShown(): boolean {
  try {
    return readPreference(LEGEND_PREFERENCE) === 'on';
  } catch {
    return false;
  }
}

/** On unless the device says otherwise. Read once at startup; a preference store that is not
 *  usable at that moment (blocked storage, a test harness still wiring up) means "on". */
function initialContinuationsEnabled(): boolean {
  try {
    return readPreference(CONTINUATION_PREFERENCE) !== 'off';
  } catch {
    return true;
  }
}


/**
 * Presentation Mode's own transient state — everything about *how the story is being shown* that
 * is not the story itself (that is `editorStore.flowPlayback`). Never persisted. Reset whenever
 * presenting ends (`resetPresentation`), so nothing here outlives the walkthrough it was made in.
 */
export interface PresentationState {
  /**
   * `'guided'` while the camera goes where the flow leads; `'manual'` from the moment the presenter
   * pans or zooms by hand until they ask for the guided frame back (or a step needs it);
   * `'overview'` after the Overview action pulled back to the whole flow with the step kept. Guided
   * framing never fights a hand on the camera: a manual camera is left alone by resizes, and only a
   * step that has left the screen moves it.
   */
  framing: 'guided' | 'manual' | 'overview';
  /** Where the step's words sit: the part of the picture the step leaves clear (`narrativePlacement.ts`). */
  narrative: NarrativeRegion;
  /**
   * What the step puts on stage, part by part, in the diagram's units (`composition.ts`'s
   * `toldOf`): what its words keep off, asked again when the presenter moves the camera by hand.
   * `null` with no step told, or one that brought a picture of its own.
   */
  told: Told | null;
  /** The soft pointer that follows the cursor for calling attention to an area. */
  pointer: boolean;
  /** The control strip has receded: no pointer or key for a while, and nothing in it focused. */
  idle: boolean;
  /** The flow-space box the camera was last asked to frame (a step's interaction, or a whole flow)
   *  — `null` with nothing framed. Read by the caption to stay off it as the camera moves. */
  focus: { x: number; y: number; width: number; height: number } | null;
  /**
   * The presenter's notes are showing in the control strip (`N`). Off until asked for: they are on
   * the screen being presented from, so anyone who can see that screen can read them.
   */
  notes: boolean;
  /**
   * A walkthrough is between rooms (`commands/presentation.ts`): a step went inside a shape, or
   * the telling is coming back out, and the room has not landed yet. The words wait for the
   * picture: no caption shows and the strip holds what it said, until the audience is looking at
   * what the words are about.
   */
  crossing: boolean;
  /**
   * The step whose detail has been asked for (`D`, or the control under its words), as
   * `flowId:step`: the code a connector carries (`DraftEdge.details`: a payload, a header block,
   * an error) is shown only then, and only for that step, so stepping on closes it. It may hold
   * what nobody meant an audience to read, and used to open by itself with every step that had one.
   */
  detail: string | null;
}

export const PRESENTATION_AT_REST: PresentationState = {
  framing: 'guided',
  narrative: 'bottom-left',
  told: null,
  pointer: false,
  idle: false,
  focus: null,
  notes: false,
  crossing: false,
  detail: null,
};

/**
 * The open-point popover: which element it is anchored to, what a point raised from it would be
 * about, and whether it opened to raise one. Transient like every other popover here — never saved,
 * and cleared when the document changes underneath it.
 */
export interface OpenPointPopoverState {
  /** The element the popover sits beside and lists points for. */
  anchor: OpenPointTarget;
  /** Every element a new point raised from here concerns: the anchor alone, or a whole selection. */
  targets: OpenPointTarget[];
  /** Opened to raise a new point — the kind picker leads, and applies on the first click. */
  creating: boolean;
  /** One point to bring into view, when opened from the overview's list. */
  pointId?: string;
}

/** `startEditing` opens the card ready to type — for an attachment that was just made on purpose
 *  ("Attach note" is a request to write one), never for a click on an existing chip, which only reads. */
export type AttachmentDetail = (
  | { hostKind: 'node'; hostId: string }
  | { hostKind: 'edge'; hostId: string }
  | { hostKind: 'message'; hostId: string; messageId: string }
) & { attachmentId: string | null; startEditing?: boolean };
/** What the Pencil draws with: a pen, a highlighter, or the eraser that takes whole strokes away. */
export type PencilTool = 'pen' | 'highlighter' | 'eraser';
export type InkSizeName = 's' | 'm' | 'l';

/** The Pencil's settings — a device preference, like the theme, never document data. */
export interface InkPrefs {
  penColor: InkColor;
  highlighterColor: InkColor;
  penSize: InkSizeName;
  highlighterSize: InkSizeName;
}

export const DEFAULT_INK_PREFS: InkPrefs = { penColor: 'graphite', highlighterColor: 'yellow', penSize: 'm', highlighterSize: 'm' };

export interface UiStore {
  sharedFlowIntroduction: { documentId: string; flowId: string } | null;
  shareFromHere: boolean;
  requestShareFromHere: () => void;
  /** A mode the Export dialog should open on, once — set by a command such as "Use in docs…". */
  exportModeRequest: ExportMode | null;
  openExportAt: (mode: ExportMode) => void;
  exampleDocumentId: string | null;
  setExampleDocumentId: (id: string | null) => void;
  /** A new canvas to open, once: the bundled example, or a gallery starter's diagram. Handled by
   *  the shell (`App.tsx`), which knows how this host makes a canvas. */
  newCanvasRequest: NewCanvasRequest | null;
  requestExample: (options?: { walkthrough?: boolean }) => void;
  requestCanvas: (document: DraftDocument) => void;
  /** A blank canvas, from somewhere with no session of its own to ask (What's New). */
  requestQuickDraft: () => void;
  /**
   * The id of an example that has just opened and is owed its walkthrough ("Present the example" in
   * What's New). Started once, by whichever of the editor and the viewer shows that diagram, and
   * cleared as it starts. Transient: never saved.
   */
  exampleWalkthrough: string | null;
  flowTrace: FlowTrace | null;
  setFlowTrace: (trace: FlowTrace | null) => void;

  /** The preset a canvas click will place, or null for plain selection. */
  armed: Preset | null;
  /**
   * The pointer dragging the shape in hand off the toolbar (`canvas/CarriedShape.tsx`), or null when
   * it was picked with a click and is waiting for one on the canvas. Only while `armed`. Transient.
   */
  carrying: number | null;
  /** The Pencil in hand, or null. Exclusive with `armed`: picking up one puts the other down. */
  pencil: PencilTool | null;
  setPencil: (tool: PencilTool | null) => void;
  inkPrefs: InkPrefs;
  setInkPrefs: (patch: Partial<InkPrefs>) => void;
  /** Selected sketch strokes, by id — apart from `editorStore.selection`, which holds shapes and connectors. */
  inkSelection: readonly string[];
  setInkSelection: (ids: readonly string[]) => void;
  shortcutsOpen: boolean;
  /** The Find and replace dialog (⌘H, or the palette's "Find and replace…"). */
  findReplaceOpen: boolean;
  /**
   * A one-shot "fit the whole diagram" ask from a surface that has no camera of its own (the
   * toolbar's Arrange item). Consumed — set back to `0` — by the status bar's zoom controls, which
   * hold the React Flow instance; `0` is "nothing asked". A counter rather than a flag so two asks
   * in a row both run.
   */
  fitRequestId: number;
  exportOpen: boolean;
  aboutOpen: boolean;
  /** Which section About opens on: itself, What's New (the major-version welcome's way in, and ⌘K's) or the release history. */
  aboutView: 'about' | 'whats-new' | 'history';
  diagnosticsOpen: boolean;
  /** Whether the Collaborate dialog (`ui/collab/CollaborateDialog.tsx`) is open. */
  collabOpen: boolean;
  /**
   * An invite this page was opened with (`#join=…`), read off the address and then cleared from it,
   * waiting for the person to say who they are and join. Transient: never stored.
   */
  joinInvite: string | null;
  /** "Join a live session": the dialog a session link is pasted into (how the desktop app joins). */
  joinLinkOpen: boolean;
  /** Draft Canvas Preview's Bring to Stable dialog (`ui/Library/BringToStable.tsx`). Transient. */
  bringToStableOpen: boolean;
  /** Settings → Collaboration, as the web shows it: the page alone (the desktop opens its own Settings there). */
  collabSettingsOpen: boolean;
  /**
   * Set while a diagram opened from a share link (`src/share/`) is on screen. It is nobody's file:
   * not in the library, never autosaved, and `editorStore.apply`/`applyToFile` refuse every change
   * while this is set — the camera still moves. Cleared by closing it or by making an editable copy.
   */
  /** `collaborative`: a collaborator's copy in a live session (view-only, or a session that ended), not a share link. */
  readOnly: { sharedTitle: string; collaborative?: true } | null;
  /**
   * Whether this window has room for the editor (`capability/policy.ts`). A fact about the window
   * and nothing more: it locks nothing by itself. `'adequate'` until the window is measured
   * (`store/capabilityWatch.ts`), which happens before the first paint. Transient.
   */
  workspace: Workspace;
  /** The person asked to look without editing ("View only"). Theirs to undo; dropped with the diagram. Transient. */
  viewOnlyRequested: boolean;
  /**
   * The local reason the viewer is on screen, as last committed: the window is too small to edit
   * in (`'workspace'`), or the person chose to look (`'requested'`). `null` when neither holds.
   * This, not what the window or the person would like next, is what locks the diagram: a change
   * is decided first and committed here once nothing is in flight (`commands/experience.ts`).
   *
   * Read-only access is not kept here. It is `readOnly`, and it puts the viewer on screen by being
   * set, with nothing to commit and nothing that can lag behind it (`viewingIn`). So permission is
   * never a state this field has to catch up with, and lifting it leaves whatever is here in charge.
   * Being in the viewer is not presenting: `editorStore.mode` says that.
   * Never saved, undone, shared or exported.
   */
  viewerFor: Exclude<ViewerReason, 'permission'> | null;
  /**
   * A change to the viewer that is waiting for a gesture already under way to finish. While set,
   * nothing new is authored (`editorStore`'s `authoringHeld`), and the gesture in hand ends by its
   * own rules. Cleared by committing the change or by its cause going away.
   */
  experiencePending: { reason: Exclude<ViewerReason, 'permission'> } | null;
  /**
   * A past revision is on screen in the history lens (`canvas/HistoryLens.tsx`): the live diagram is
   * hidden and takes no edits from here until the lens closes. Changes from elsewhere (a
   * collaborator, an agent) still land on the live diagram underneath. Transient.
   */
  historyLens: boolean;
  toasts: Toast[];
  quickConnect: QuickConnectState | null;
  destinationMenu: DestinationMenuState | null;
  contextMenu: ContextMenuState | null;
  /** The node id a dragged attachable node is currently armed against. */
  attachArmedTarget: string | null;
  /** The edge id a dragged note/code node is currently armed against — see `Canvas.tsx`'s
   *  drag-to-attach wiring and `dragTargets.ts`'s `findEdgeDropCandidate`. */
  attachArmedEdgeTarget: string | null;
  /** The connector a dragged, unconnected shape would be put into the middle of if dropped now
   *  (`spliceIntoEdge`), and whether such a shape is being carried at all — which widens every
   *  connector's hit corridor for the gesture, as carrying a Note/Code capsule does. */
  spliceArmedEdgeTarget: string | null;
  spliceDrag: boolean;
  /** The other selected shapes a connection drag started from one of them will also connect from
   *  (`connectMany`) — `null` outside such a drag. */
  fanInSources: string[] | null;
  /**
   * The Note/Code card currently collapsed into its drag capsule, and where on that card the
   * grab started (`offsetX`/`offsetY`, in flow units from its own top-left — the aim point).
   *
   * Written twice per gesture, not per frame: the capsule is rendered *inside* the dragged node
   * (`DraftNodeView.tsx`), so React Flow's own transform is what moves it and nothing re-renders
   * while the pointer travels. Every other node's selector reads a stable `null`.
   */
  dragCapsule: DragCapsuleState | null;
  /**
   * The node id a connector-endpoint drag (see `DraftEdgeView.tsx`) is
   * currently hovering as a candidate drop target. Node handles always keep
   * real pointer events (see their own CSS comment), which is what makes a
   * reconnect drag have to be driven by hand rather than through React
   * Flow's own reconnect machinery — this is that drag's one piece of
   * reactive state, kept to discrete node/attachment ids rather than a raw pointer position
   * so a drag does not re-render anything on every pointer-move frame.
   */
  reconnectHoverTarget: string | null;
  reconnectHoverHandle: string | null;
  /**
   * True for the duration of a reconnect drag (dragging an existing
   * connector's endpoint) — distinct from `reconnectHoverTarget` (which node,
   * if any, it's currently over): this is "is one happening at all,"
   * regardless of node. See `DraftEdgeView.tsx`'s `EdgeEndpointHandle`.
   */
  reconnectDragActive: boolean;
  /**
   * The connector under the pointer, as `canvas/edgePick.ts` decides it — the one a click would
   * select. Only that connector (and the one it replaces) re-renders as it changes. Transient view
   * state: never saved, never exported, cleared whenever a gesture or a tool takes the pointer.
   */
  hoveredEdgeId: string | null;
  hoveredRecoveryParentId: string | null;
  /**
   * The attachment UI currently open, shared by both node and edge hosts — see `AttachmentChip`/
   * `AttachmentChipRow` in `AttachmentPresentation.tsx`. For an edge, `attachmentId` is always
   * non-null when this is set (one click pins one specific chip's card open for editing). For a
   * node, `attachmentId: null` means "the badge was clicked, the chip row is open, nothing pinned
   * yet"; non-null means a specific chip is additionally pinned open — a node's badge click and an
   * edge's chip click both write here, just at different granularity.
   */
  openAttachmentDetail: AttachmentDetail | null;
  /**
   * What is selected *inside* a sequence: a participant, one or more messages, a branch, a group.
   * The editor's selection holds only whole shapes and connectors, and a sequence is one shape — so
   * this sits beside it, naming its host, and is dropped the moment the host stops being the one
   * thing selected. Never saved, undone or shared.
   */
  sequenceFocus: SequenceFocus | null;
  /** The piece of a sequence whose words are being typed, or the place a new participant is being named. */
  sequenceEdit: SequenceEdit | null;
  /** Which of the offered next messages is showing, for the selection inside a sequence. Back to the first whenever that selection changes. */
  sequenceGhost: number;
  /** The message under a dragged note or code card. */
  sequenceAttachmentTarget: { nodeId: string; messageId: string } | null;
  /**
   * Where a shape being dragged over a sequence would join it as a participant. `stays`: the shape
   * is part of a diagram (it has connectors, notes or an inside), so it stays where it is and the
   * participant stands for it; otherwise the shape itself moves in.
   */
  sequenceDropTarget: { nodeId: string; index: number; stays: boolean } | null;
  sequenceLinkTarget: { nodeId: string; participantId: string } | null;
  /**
   * The element a presenter clicked open while presenting — a chip on a connector, or a node's
   * attachment badge. Presentation Mode's callout shows that element's attachments instead of
   * whatever the step would say on its own (`resolvePresentationSubject`). A read-only counterpart
   * to `openAttachmentDetail`, kept separate because that one also unlocks editing, which
   * presentation must never do. Scoped to the step it was made on (`presentationScope`), so it
   * never speaks for an unrelated later step; clicking the same element again, or Escape, lets it go.
   */
  presentationReveal: PresentationReveal | null;
  /** How the presentation is being shown — see `PresentationState`. */
  presentation: PresentationState;
  /** The open-point popover, when one is up — see `OpenPointPopoverState`. */
  openPointPopover: OpenPointPopoverState | null;
  /** Whether the Open points overview (`OpenPointsPanel.tsx`) is showing. */
  openPointsPanelOpen: boolean;
  /** Whether the overview's resolved section is unfolded — kept for the session, like a disclosure. */
  openPointsResolvedOpen: boolean;
  /** Whether the Checks list (`ChecksPanel.tsx`) is showing. It shares the Open points corner. */
  checksPanelOpen: boolean;
  /**
   * Whether the Sources panel (`ui/Editor/sources/SourcesPanel.tsx`) is showing, in the corner Checks
   * and Open points share. A view of what a connected source holds: never saved, undone, shared or exported.
   */
  sourcesPanelOpen: boolean;
  /** What the Sources panel opens on: one source's block, or the way to connect one. `null` is the list as it stands. */
  sourcesPanelFocus: string | 'connect' | null;
  /** Whether the Flows panel — the one surface for flows (`FlowPanel.tsx`) — is visible. */
  flowPanelOpen: boolean;
  /** Whether the Outline — this view as a navigable list (`OutlinePanel.tsx`) — is docked open. */
  outlinePanelOpen: boolean;
  /** The Appearance panel, docked beside the canvas so a change is seen on the diagram itself. Never saved. */
  stylePanelOpen: boolean;
  stylePanelTab: StylePanelTab;
  /** Flips each time a different style is chosen, so the canvas can settle into it. Never saved. */
  restyleBeat: 'a' | 'b' | null;
  /** Whether the proposal review panel (`desktop/ui/ProposalPanel.tsx`, desktop only) is open, and
   *  which proposal it's showing — `null` shows the list for the current diagram. */
  proposalPanelOpen: boolean;
  proposalPanelId: string | null;
  /**
   * A flow id the panel should open in rename mode, with its title selected — set by every
   * "new flow" entry point so naming is part of creating, not a separate errand. One-shot, like
   * `editRequestId`: `FlowPanel` consumes and clears it, so a remount (leaving present mode) or a
   * document switch never re-enters rename mode on its own.
   */
  flowRenameRequestId: string | null;
  /**
   * True for the duration of a node drag or resize gesture. Distinct from
   * `editorStore`'s own `interaction` bracket, which only decides history
   * grouping and is not reactive — this exists so connector rendering can
   * skip obstacle avoidance (and any other route refinement heavier than a
   * direct path) while a gesture is in flight, and run it once the gesture
   * commits. See `edges/routing.ts`'s obstacle-avoidance notes.
   */
  interactionActive: boolean;
  /** What the outage list's row under the pointer (or with focus) is about, so the canvas can
   *  circle it: the shapes, and whether that outage reaches a person. A pointer, never a reading:
   *  nothing is taken down until the row is chosen. */
  outagePointer: { ids: readonly string[]; reaches: boolean } | null;
  /**
   * The nodes the in-flight gesture is moving or resizing (empty otherwise). Their committed rects
   * are stale until it ends, so a connector touching one skips obstacle avoidance for the gesture
   * and every other connector just leaves them out — instead of every connector on the canvas
   * dropping its detours the moment anything moves.
   */
  movingNodeIds: ReadonlySet<string>;
  /**
   * A node or edge id that `Enter` just asked to start editing. There is no
   * ref-based imperative API into the memoized node/edge components, so this
   * is the simplest hook: they watch it via an effect and clear it once
   * editing has actually started.
   */
  editRequestId: string | null;
  /** One-shot request from a connector's recovery marker to open its linked action in the inspector. */
  recoveryRequestEdgeId: string | null;
  recoveryRequestActionId: string | null;
  /** A new compensating action awaiting its destination on the canvas. Transient gesture only. */
  recoveryConnect: { parentEdgeId: string; sourceNodeId: string } | null;
  /**
   * The Text element whose Markdown is open in its inline editor, if any. The element's popover
   * shows the format bar instead of its own row for exactly as long as this names it.
   */
  editingTextId: string | null;
  /**
   * How tall the Note or Text being typed into has grown. The diagram hears of it only as the field
   * is left, and until then whatever stands round the shape has to go by this: its toolbar stood over
   * the words being typed, and near the foot of the window they went on out of sight.
   */
  grownBox: { id: string; height: number } | null;
  /**
   * A connector selected by the app rather than picked by the person — the one a drag just drew, or
   * one an undo/redo selected — whose editing panel stays closed until it is clicked. Opening that
   * panel after every connection covered the shape just connected to and half the new line, on
   * the gesture people repeat most.
   */
  quietEdgeId: string | null;
  /**
   * The selected connector's editor, when the canvas has no room for it clear of the connector's own
   * controls: `away` hands it to the status bar, `expanded` is the person opening it there anyway —
   * over whatever it covers, by their choice, until their next drag or Escape. Transient: never saved.
   */
  connectorOptions: { edgeId: string; state: 'away' | 'expanded' } | null;
  /** Whether the connector editor's "More" section is open — a view preference while editing, never saved. */
  connectorMoreOpen: boolean;
  /** True once a newer app build has finished downloading in the background
   *  and is waiting to be activated — see `serviceWorker.ts`
   *  and About's update-ready line (`ui/About/parts.tsx`). */
  updateReady: boolean;
  /** The version whose About → What's New notes this device has acknowledged — see
   *  `releases/seen.ts`'s `readLastSeenRelease`/`markLastSeenRelease`. */
  lastSeenProductRelease: string;
  /** Whether the ⌘K command palette is showing. See `CommandPalette.tsx`. */
  commandPaletteOpen: boolean;
  /**
   * What the palette should already have typed in it when it opens, so a surface that knows which
   * command it means can hand the user straight to it rather than to a blank search. Cleared by
   * every ordinary open, so ⌘K is always a fresh start.
   */
  commandPaletteQuery: string;
  /**
   * A picker the palette should open straight onto: a surface that already knows which second step
   * it means (the Go key on a part drawn in several views) hands it over, and the palette shows its
   * options instead of the command list. Read once, by the open that carried it, and cleared by
   * every ordinary open like the query. Transient.
   */
  commandPaletteStage: CommandStage | null;
  /**
   * The node or edge id the palette's "Jump to" just landed on, so its view can flash
   * once. Cleared by the palette itself a moment later — the same shape as `editRequestId`: a
   * one-shot request into memoized views that have no imperative API.
   */
  jumpFlashId: string | null;
  /**
   * Position-locked shapes (`DraftNode.held`) a move was just asked of and refused by: outlined for
   * a moment so it is plain why nothing happened (`canvas.css`, "position lock"). Cleared a moment
   * later by whoever set it (`editorStore.ts`'s `sayPositionLocked`); never saved.
   */
  lockRefused: ReadonlySet<string> | null;
  /**
   * The part of the room a flow's step shows (`DraftFlowStep.frame`), outlined on the canvas while
   * its row in Flows is looked at, or for a moment after `Add this view` took it (`flash`). Canvas
   * chrome: transient, never saved, undone, shared or exported.
   *
   * It is of one step (`flowId`, `stepId`), and that is how the Flows panel lets go of it: when
   * that step's view changes or goes, when the step or its row goes, and with the panel
   * (`setFlowPanelOpen`). Told apart by the frame object instead, an outline whose step had just
   * lost its view matched nothing and stayed on the canvas.
   */
  framePreview: {
    flowId: string;
    stepId: string;
    frame: { x: number; y: number; width: number; height: number };
    accent?: Accent;
    flash?: boolean;
  } | null;
  /** The Junction whose linked places are showing. Transient: never saved, undone or exported. */
  junctionPeek: JunctionPeekState | null;
  /**
   * Something in hand waiting to be put down in a view: the next click on the canvas places it.
   * A counterpart of a linked Junction, which is what this was made for and is named after, or,
   * with `part`, another drawing of the part `sourceId` (`commands/appearances.ts`). One state for
   * both, since only one thing is in hand at a time. Kept apart from `armed` because it has to
   * outlast a move to another room, which is exactly where either is wanted. Transient: never
   * saved, undone, shared or exported.
   */
  junctionPlacing: PlacingState | null;
  /**
   * The group whose other members are pointed out on the canvas while one of them is selected or
   * its linked places are showing. One string, so each Junction's selector is one comparison.
   */
  junctionPeerLink: string | null;
  /** Where moving through the diagram has led, for Back and Forward and for coming back out of a
   *  shape to the view it was entered from (`depth/history.ts`). Session-local: never saved, undone,
   *  shared or exported, and it never touches the document. */
  places: Places;
  /**
   * The camera the room at `path` is to be arrived in with, in place of Fit to view: the view it
   * was left with, or the frame of what a jump is going to. Set by the command that changes rooms,
   * before it does, and taken exactly once by whatever lands the room (`canvas/arrival.ts`), so the
   * room change and its landing are one move and nothing flies a second one after it. `show` names
   * a shape the camera must still have on screen to be worth using (the shape come back out of);
   * without one, any of the room's content will do. `refit` says the camera is a fit, to be worked
   * out again for the pane the room lands in (`canvas/depthCamera.ts`'s `Refit`). Transient: never
   * saved, undone, shared or exported.
   */
  arrival: { path: DepthPath; camera: DraftViewport; show?: string; refit?: { padding: `${number}%`; closest: number; ids?: readonly string[] } } | null;
  /**
   * The shapes and connectors lit while Shift rests the pointer on a shape: everything its data comes
   * from and everything it feeds (`canvas/useHoverTrace.ts`). Transient: never saved, undone or
   * exported. A set, so each node's and edge's selector is one lookup, and only members re-render.
   */
  traceIds: ReadonlySet<string> | null;
  /**
   * The Make room tool in hand (`canvas/useMakeRoom.ts`), and while its one drag is under way the
   * line it pushes from and how far: what the canvas draws as its guide. `null` when put down.
   * Transient: never saved, undone or exported.
   */
  makeRoom: { line: { axis: 'x' | 'y'; at: number; delta: number } | null } | null;
  /**
   * The Arrow tool in hand (`canvas/useArrowTool.ts`), and the shape clicked first when somebody
   * clicks the two rather than dragging. `null` when put down. Transient: never saved, undone or exported.
   */
  arrow: { from: string | null } | null;
  /**
   * Whether the canvas shows the legend of line styles in use (`edges/legend.ts`), and an image
   * export carries it. A device preference, like the drawing style: never part of the file.
   */
  legendShown: boolean;
  /**
   * The id of a document that has just arrived and still needs its opening viewport computed —
   * set once as it arrives (see `arriveWith` in `useDocumentSession.ts`) for a genuine new open,
   * never for reopening the canvas already on screen or for a freshly created one (which already
   * carries the right viewport, or none is needed). `Canvas.tsx` consumes it — clears it back to
   * `null` — the moment it can measure the pane and fit the diagram, so it can never re-fire from
   * an edit, an autosave, or an ordinary rerender.
   */
  openFitDocumentId: string | null;
  /**
   * A diagram on its way to the screen: set as it arrives (`arriveWith`), cleared the moment its
   * canvas is drawn and fitted (`canvas/OpeningWatch.tsx`). While it is set the opening veil
   * (`ui/common/OpeningVeil.tsx`) covers the editor being put together underneath, so what is seen
   * is one picture arriving and never its parts. Transient: never saved, undone, shared or exported.
   */
  opening: { id: string; title: string } | null;
  /**
   * A one-shot request for the Export dialog to open with "Selection only" already checked —
   * how the palette's "Export selection…" reaches a dialog that otherwise owns that toggle
   * locally. Consumed (cleared) by `ExportDialog` the moment it opens.
   */
  exportSelectionRequested: boolean;
  /** Intent Continuation's current offer, if any. */
  continuation: ContinuationOffer | null;
  /**
   * What an AI agent is preparing for the view on screen, drawn on top of it as a provisional layer
   * (`canvas/AgentPreviewLayer.tsx`) until the change is committed or dropped. Never part of the
   * document, its history or autosave; set and cleared by the desktop's agent activity alone.
   */
  agentPreview: AgentPreview | null;
  /**
   * A pending proposal's reviewed result, drawn the same way as `agentPreview` while
   * `ProposalPanel` shows it. Set and cleared by the panel alone — never by autosave, history or
   * the document itself; cleared on Accept/Reject/Dismiss, on switching proposals or documents,
   * and on closing the panel.
   */
  proposalPreview: ProposalPreview | null;
  /** What Tidy up would change, while the person decides: see `TidyPreview`. */
  tidyPreview: TidyPreview | null;
  /** What one gesture would compose, while the person decides: see `ComposePreview`. */
  composePreview: ComposePreview | null;
  /** What Arrange would change, while the person decides: see `ArrangePreview`. */
  arrangePreview: ArrangePreview | null;
  /** What adding from a connected source would put in the view on screen, while the person decides — see `SourcePreview`. */
  sourcePreview: SourcePreview | null;
  livingReview: LivingReview | null;
  livingPreview: LivingPreview | null;
  /**
   * The Evidence lens: what every drawing cites in its connected sources and how each stands in the
   * reading in hand (`living/lens.ts`). Transient like the review: never saved, undone, shared or
   * exported, turned on only by the person, and off when another diagram opens or presenting starts.
   */
  sourceLens: SourceLens | null;
  /**
   * The classification on show, and the diagram it is shown over: a tag on everything declared in it and the
   * legend that counts them (`classifications/view.ts`). Transient like the lens: never saved, undone or
   * shared. It stays on while presenting, where it is what is being explained, and never follows its name
   * into another diagram.
   */
  classView: { document: string; dimension: string } | null;
  /** Arrange or Tidy up is being worked out, off the page's thread: what `LayoutBusyBar` says, and the
   *  Cancel that stops it. Transient like the previews it leads to. */
  layoutBusy: LayoutBusy | null;
  setLayoutBusy: (busy: LayoutBusy | null) => void;
  /**
   * Offers the user has waved away this session, pinned to the exact neighborhood they were made
   * in (`dismissalKey`): Escape on a ghost keeps it away for that node until something about that
   * node's connections changes, and no longer. Session-only — cleared on document switch, never
   * saved, never profiled.
   */
  continuationDismissals: ReadonlySet<DismissalKey>;
  /** The device preference for Intent Continuation — on unless switched off in Canvas Settings. */
  continuationsEnabled: boolean;
  /** The alternative the user cycled to at the selected node, if they did. */
  continuationCycle: ContinuationCycle | null;
  /**
   * A line the suggestion has for the person who just pressed `]` or `[` when nothing came of it
   * ("No other suggestions" — one alternative has nothing to step to). Read out by the screen-reader
   * announcer and echoed in the pill; expires on its own, and is never a toast.
   */
  continuationNotice: string | null;
  /**
   * Rule ids of recently accepted continuations, newest last — a light ranking hint ("you keep
   * adding Data Stores") and nothing more. Session-only: cleared on document switch, never saved.
   */
  continuationRecent: readonly string[];
  /**
   * The nodes an accepted continuation just created, so their views can play the one-shot "settle"
   * (ghost → real) animation. Each view consumes and clears its own id.
   */
  settleNodeIds: readonly string[];
  /**
   * Shapes and connectors that just appeared on the canvas — placed, pasted, connected, undone back,
   * or added by a collaborator or an agent — so their views can settle in or draw themselves once
   * (`canvas/useChangeFeedback.ts`). Sets, for an O(1) per-element selector. Expires on its own.
   */
  arrivingIds: ReadonlySet<string>;
  /** Elements an undo or redo changed in place, so they can show it with a brief pulse. Expires on its own. */
  changedIds: ReadonlySet<string>;
  /**
   * The one-shot "the shape opened into a room" (or closed back into a shape) animation: which way
   * it goes, the shape it belongs to, and the screen rectangle it starts from — the room in the
   * shape's depth glyph going in, the room's frame coming out (null: the room had no frame, so the
   * canvas). Where it ends is measured live, frame by frame, since the camera is still gliding.
   *
   * Purely visual, and deliberately set *after* the navigation it illustrates: the editor is
   * already showing the new room by the time this arrives, so nothing about being in the right
   * place waits on an animation, and mashing ⌘↓/⌘↑ can only ever replace one token with the next.
   */
  /**
   * The two directions of one link between the depth map (`DepthStack`) and the canvas.
   * `depthPlateFocusId`: a shape whose plate is hovered or focused in the panel — the canvas shows
   * that shape's layer, so "which one is that?" is answered on the drawing. `depthShapeHoverId`: a
   * shape with an inside the pointer is over on the canvas — an open panel lights its plate. Both
   * purely visual and never persisted.
   */
  depthPlateFocusId: string | null;
  depthShapeHoverId: string | null;
  /** "No thanks" to treating a canvas as a system overview — put away for the rest of the session. */
  overviewOfferDismissed: boolean;

  dismissOverviewOffer: () => void;
  depthTransition: {
    id: number;
    direction: 'in' | 'out';
    nodeId: string;
    from: { x: number; y: number; width: number; height: number } | null;
  } | null;

  /** The web gallery stays open when returning from a diagram opened there. */
  libraryBrowsing: boolean;
  /**
   * Where the Library was left (`ui/Library/workspace/`): what it showed and where, kept across a trip
   * to the editor and back. Transient; the view mode, sidebar and order are also kept as preferences.
   */
  libraryWorkspace: LibraryWorkspaceView;
  /** Whether the library's search (`ui/Library/search/UniversalSearch.tsx`) is open. Transient. */
  universalSearchOpen: boolean;
  /**
   * Where a diagram opened from search should land: the element a result pointed at, taken once by
   * the editor when library entry `entryId` has been opened (`opened`, set by `host/library.ts`'s
   * `openEntry`) and its diagram is on screen (`ui/Editor/usePendingFocus.ts`). Copies share a
   * document id, so `documentId` is only a check, never what decides. Transient: never saved, undone
   * or shared, and forgotten after `until`.
   */
  pendingFocus: { entryId: string; documentId?: string; opened: boolean; elementId: string; room: readonly string[]; until: number } | null;
  /**
   * The diagram a search in the editor jumped away from, offered as the way back while the diagram it
   * jumped to is on screen (`ui/Editor/CameFrom.tsx`). The way back is the library entry left
   * (`entryId`, `null` when the library did not list it), with its document id as a check. Transient.
   */
  cameFrom: { entryId: string | null; documentId: string; title: string; toDocumentId: string } | null;
  /**
   * A pending "may we read your clipboard?" ask — see `ClipboardPermissionDialog.tsx` and
   * `lib/clipboardPermission.ts`'s `requestClipboardRead`, the only caller. Holds the resolver for
   * the promise that call is awaiting, since the dialog's outcome (Allow / Not now / dismissed) is
   * necessarily async and there is exactly one such ask in flight at a time.
   */
  clipboardPermissionRequest: { resolve: (allowed: boolean) => void } | null;

  arm: (preset: Preset | null) => void;
  setCarrying: (pointerId: number | null) => void;
  /** Puts down what is about to go on the canvas. Not the Pencil, which only waits while nothing can be drawn. */
  emptyHands: () => void;
  setShortcutsOpen: (open: boolean) => void;
  setFindReplaceOpen: (open: boolean) => void;
  requestFit: () => void;
  clearFitRequest: (id: number) => void;
  setExportOpen: (open: boolean) => void;
  setReadOnly: (readOnly: UiStore['readOnly']) => void;
  setWorkspace: (workspace: Workspace) => void;
  setViewOnlyRequested: (requested: boolean) => void;
  /** The one write that puts the viewer on screen, or takes it off, for a local reason. Called by `commands/experience.ts` once nothing is in flight. */
  commitViewer: (reason: UiStore['viewerFor']) => void;
  setExperiencePending: (pending: UiStore['experiencePending']) => void;
  setHistoryLens: (open: boolean) => void;
  setAboutOpen: (open: boolean, view?: 'about' | 'whats-new' | 'history') => void;
  setDiagnosticsOpen: (open: boolean) => void;
  setCollabOpen: (open: boolean) => void;
  setJoinInvite: (payload: string | null) => void;
  setJoinLinkOpen: (open: boolean) => void;
  setBringToStableOpen: (open: boolean) => void;
  setCollabSettingsOpen: (open: boolean) => void;
  setQuickConnect: (state: QuickConnectState | null) => void;
  setDestinationMenu: (state: DestinationMenuState | null) => void;
  setContextMenu: (state: ContextMenuState | null) => void;
  setAttachArmedTarget: (nodeId: string | null) => void;
  setAttachArmedEdgeTarget: (edgeId: string | null) => void;
  setSpliceArmedEdgeTarget: (edgeId: string | null) => void;
  setSpliceDrag: (spliceDrag: boolean) => void;
  setFanInSources: (sources: string[] | null) => void;
  setDragCapsule: (dragCapsule: DragCapsuleState | null) => void;
  setReconnectHoverTarget: (nodeId: string | null, handleId?: string | null) => void;
  setReconnectDragActive: (active: boolean) => void;
  setHoveredEdge: (id: string | null) => void;
  setHoveredRecoveryParent: (id: string | null) => void;
  setOpenAttachmentDetail: (
    target: AttachmentDetail | null,
  ) => void;
  setPresentationReveal: (target: PresentationReveal | null) => void;
  /** Patches presentation state — a no-op (same object, no re-render) when nothing changes. */
  setPresentation: (patch: Partial<PresentationState>) => void;
  /** Everything back to rest: the exit every way out of presenting goes through. */
  resetPresentation: () => void;
  setOpenPointPopover: (state: OpenPointPopoverState | null) => void;
  setOpenPointsPanelOpen: (open: boolean) => void;
  setOpenPointsResolvedOpen: (open: boolean) => void;
  setChecksPanelOpen: (open: boolean) => void;
  /** Opens the Sources panel, on `focus` when one is said (a source's id, or `'connect'`), or closes it. */
  setSourcesPanelOpen: (open: boolean, focus?: string | 'connect' | null) => void;
  setFlowPanelOpen: (open: boolean) => void;
  setOutlinePanelOpen: (open: boolean) => void;
  /** Opens it on `tab` (Styles when not said), or closes it. */
  setStylePanelOpen: (open: boolean, tab?: StylePanelTab) => void;
  setStylePanelTab: (tab: StylePanelTab) => void;
  /** A different style was chosen (not a change to one): the canvas plays its small arrival. */
  beatRestyle: () => void;
  requestFlowRename: (flowId: string | null) => void;
  /** Opens the proposal panel (optionally straight to one proposal), or closes it. */
  setProposalPanelOpen: (open: boolean, proposalId?: string | null) => void;
  setInteractionActive: (active: boolean, movingNodeIds?: Iterable<string>) => void;
  setOutagePointer: (pointer: { ids: readonly string[]; reaches: boolean } | null) => void;
  requestEdit: (id: string | null) => void;
  setSequenceFocus: (focus: SequenceFocus | null) => void;
  setSequenceEdit: (edit: SequenceEdit | null) => void;
  setSequenceGhost: (index: number) => void;
  setSequenceAttachmentTarget: (target: UiStore['sequenceAttachmentTarget']) => void;
  setSequenceDropTarget: (target: { nodeId: string; index: number; stays: boolean } | null) => void;
  setSequenceLinkTarget: (target: { nodeId: string; participantId: string } | null) => void;
  requestRecovery: (edgeId: string | null, actionId?: string | null) => void;
  setRecoveryConnect: (gesture: UiStore['recoveryConnect']) => void;
  setEditingText: (id: string | null) => void;
  setGrownBox: (box: { id: string; height: number } | null) => void;
  setQuietEdge: (id: string | null) => void;
  setConnectorOptions: (options: { edgeId: string; state: 'away' | 'expanded' } | null) => void;
  setConnectorMoreOpen: (open: boolean) => void;
  notify: (message: string, tone?: Toast['tone'], action?: ToastAction, alternatives?: ToastAction[]) => void;
  dismiss: (id: number) => void;
  /** Holds every toast's auto-dismiss while the pointer or focus is on them, so there's time to
   *  read one — or reach its action — and restarts the countdowns once it leaves. */
  pauseToasts: () => void;
  resumeToasts: () => void;
  /** Marks an update as downloaded and ready to activate on the next reload. */
  setUpdateReady: () => void;
  /** Wired once by `main.tsx` at startup to the Service Worker's own
   *  activate-and-reload function — see `serviceWorker.ts`. */
  registerActivateUpdate: (activate: (() => void) | null) => void;
  /** Reloads onto the downloaded update. A no-op until `registerActivateUpdate`
   *  has run (e.g. unsupported browser, or no update staged). */
  activateUpdate: () => void;
  /** Records that this device has now seen every currently-applicable release's notes —
   *  called only when About → What's New is actually opened, never just from having the app
   *  open. */
  markProductReleaseSeen: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  openCommandPaletteAt: (query: string) => void;
  /** Opens the palette on a picker's options rather than its command list (`commandPaletteStage`). */
  openCommandPaletteOn: (stage: CommandStage) => void;
  requestExportSelection: (requested: boolean) => void;
  setJumpFlashId: (id: string | null) => void;
  setLockRefused: (ids: ReadonlySet<string> | null) => void;
  setFramePreview: (preview: UiStore['framePreview']) => void;
  setJunctionPeek: (peek: JunctionPeekState | null) => void;
  setJunctionPlacing: (placing: PlacingState | null) => void;
  setJunctionPeerLink: (link: string | null) => void;
  setPlaces: (places: Places) => void;
  setArrival: (arrival: UiStore['arrival']) => void;
  setTraceIds: (ids: ReadonlySet<string> | null) => void;
  setMakeRoom: (makeRoom: UiStore['makeRoom']) => void;
  setArrow: (arrow: UiStore['arrow']) => void;
  setLegendShown: (shown: boolean) => void;
  /** Marks `documentId` as just arrived and awaiting its opening viewport fit. */
  requestOpenFit: (documentId: string) => void;
  /** Consumes the pending fit for `documentId` — a no-op if a newer request has already replaced
   *  it, so a stale caller can never clear a request that isn't its own. */
  clearOpenFit: (documentId: string) => void;
  /** A diagram is arriving: the opening veil goes up until `endOpening` says it is drawn. */
  beginOpening: (documentId: string, title: string) => void;
  /** Lifts the opening veil. With an id, only that diagram's: a stale caller never lifts another's. */
  endOpening: (documentId?: string) => void;
  /** Identity-preserving: an offer equal in trigger, rule, anchor and neighborhood keeps the node
   *  and edge ids already held (re-keying the fresh geometry onto them), so unrelated document
   *  changes never re-mint a ghost's React keys. */
  setContinuation: (offer: ContinuationOffer | null) => void;
  setAgentPreview: (preview: AgentPreview | null) => void;
  /** Replaces the whole proposal ghost — a proposalId change never merges onto the previous one. */
  setProposalPreview: (preview: ProposalPreview | null) => void;
  setSourcePreview: (preview: SourcePreview | null) => void;
  setLivingReview: (review: LivingReview | null) => void;
  setLivingPreview: (preview: LivingPreview | null) => void;
  setSourceLens: (lens: SourceLens | null) => void;
  setClassView: (view: UiStore['classView']) => void;
  setTidyPreview: (preview: TidyPreview | null) => void;
  setComposePreview: (preview: ComposePreview | null) => void;
  setArrangePreview: (preview: ArrangePreview | null) => void;
  /** Flips the review panel's "Show on canvas" toggle without recomputing or dropping the ghost data. */
  setProposalPreviewVisible: (visible: boolean) => void;
  /**
   * Waves continuation away at the offer's anchor — every candidate, not just the one showing —
   * for as long as that anchor's neighborhood stays the same. Asking again with `]` still works.
   */
  dismissContinuation: () => void;
  /** Moves the showing offer to the next (`+1`) or previous (`-1`) alternative, wrapping. */
  cycleContinuation: (delta: 1 | -1) => void;
  /** Pins a chosen candidate (or clears the choice with `null`). */
  setContinuationCycle: (cycle: ContinuationCycle | null) => void;
  /** Says `text` through the pill and the live region for a moment; `null` takes it back at once. */
  noteContinuation: (text: string | null) => void;
  /** Remembers an accepted continuation's rule for ranking. */
  recordContinuationAccepted: (ruleId: string) => void;
  /** On document switch: nothing about the previous diagram's offers applies to the next. */
  resetContinuation: () => void;
  setContinuationsEnabled: (enabled: boolean) => void;
  setDepthPlateFocusId: (id: string | null) => void;
  setDepthShapeHoverId: (id: string | null) => void;
  /** Plays (or clears) the depth transition — see `depthTransition`. */
  setDepthTransition: (transition: UiStore['depthTransition']) => void;
  /** Marks freshly accepted nodes for their settle animation; the marker expires on its own. */
  setSettleNodeIds: (ids: readonly string[]) => void;
  /** Marks the elements a change brought in, and those an undo or redo changed; both expire together. */
  markCanvasChange: (arriving: readonly string[], changed: readonly string[]) => void;
  setLibraryBrowsing: (browsing: boolean) => void;
  setUniversalSearchOpen: (open: boolean) => void;
  setLibraryWorkspace: (patch: Partial<LibraryWorkspaceView>) => void;
  setPendingFocus: (focus: UiStore['pendingFocus']) => void;
  setCameFrom: (cameFrom: UiStore['cameFrom']) => void;
  /** Opens the pre-permission dialog and resolves once the user answers — `true` for "Allow
   *  clipboard access", `false` for "Not now" or a dismissal (Escape/outside click). */
  requestClipboardPermission: () => Promise<boolean>;
  /** Answers the pending request from `requestClipboardPermission`, if any, and closes the dialog. */
  resolveClipboardPermissionRequest: (allowed: boolean) => void;
}

let toastId = 0;
/** The most toasts on screen at once; a new one past this retires the oldest. */
const MAX_TOASTS = 3;
/** Remaining display time per toast, with the running timer when not paused. */
const toastTimers = new Map<number, { remaining: number; startedAt: number; handle: ReturnType<typeof setTimeout> | null }>();
let toastsPaused = false;

/** One thing is in hand at a time, and owns the pointer: taking anything puts down whatever else was. */
const NOTHING_IN_HAND = {
  armed: null,
  carrying: null,
  arrow: null,
  pencil: null,
  makeRoom: null,
  junctionPlacing: null,
  recoveryConnect: null,
  spliceArmedEdgeTarget: null,
} satisfies Partial<UiStore>;

/** Set by `registerActivateUpdate`; kept outside the store's own state since
 *  it's a function reference, not something a component should re-render on. */
let activateFn: (() => void) | null = null;

/* -------------------------------------------------------- Pencil prefs -- */

const INK_PREFS_KEY = 'pencil';
/**
 * Where 1.x kept the same settings, behind a first field that said whether Smart Ink was on
 * (`1|graphite|yellow|m|m`). Read once, when nothing is under the current key yet, so an upgrade
 * keeps the inks and widths someone chose and drops that field with the feature. A new key rather
 * than a shorter value under the old one: 1.x reads its key by position, and would take the pen's
 * ink for the Smart Ink field. `lib/preferences.ts` retires the old key.
 */
const LEGACY_INK_PREFS_KEY = 'ink';
const INK_COLOR_SET = new Set<string>(['graphite', 'red', 'blue', 'green', 'yellow']);
const INK_SIZE_SET = new Set<string>(['s', 'm', 'l']);

/** `penColor|highlighterColor|penSize|highlighterSize` — a few short words, well inside a preference's cap. */
function encodeInkPrefs(prefs: InkPrefs): string {
  return [prefs.penColor, prefs.highlighterColor, prefs.penSize, prefs.highlighterSize].join('|');
}

/** Anything not a known ink or width is the default for that field: a preference is never trusted. */
function decodeInkPrefs(fields: readonly (string | undefined)[]): InkPrefs {
  const [penColor, highlighterColor, penSize, highlighterSize] = fields;
  return {
    penColor: INK_COLOR_SET.has(penColor ?? '') ? (penColor as InkColor) : DEFAULT_INK_PREFS.penColor,
    highlighterColor: INK_COLOR_SET.has(highlighterColor ?? '') ? (highlighterColor as InkColor) : DEFAULT_INK_PREFS.highlighterColor,
    penSize: INK_SIZE_SET.has(penSize ?? '') ? (penSize as InkSizeName) : DEFAULT_INK_PREFS.penSize,
    highlighterSize: INK_SIZE_SET.has(highlighterSize ?? '') ? (highlighterSize as InkSizeName) : DEFAULT_INK_PREFS.highlighterSize,
  };
}

/** Read once at startup. As with `initialContinuationsEnabled`, a preference store not usable at
 *  that moment (blocked storage, a test harness still wiring up) means the defaults. */
function readInkPrefs(): InkPrefs {
  try {
    const raw = readPreference(INK_PREFS_KEY);
    if (raw) return decodeInkPrefs(raw.split('|'));
    const legacy = readPreference(LEGACY_INK_PREFS_KEY);
    if (!legacy) return DEFAULT_INK_PREFS;
    // Past the Smart Ink field. Written under the current key now: the old one is about to be retired.
    const prefs = decodeInkPrefs(legacy.split('|').slice(1));
    writePreference(INK_PREFS_KEY, encodeInkPrefs(prefs));
    return prefs;
  } catch {
    return DEFAULT_INK_PREFS;
  }
}

export const useUiStore = create<UiStore>((set, get) => ({
  sharedFlowIntroduction: null,
  shareFromHere: false,
  exportModeRequest: null,
  openExportAt: (mode) => set({ exportModeRequest: mode, exportOpen: true, shareFromHere: false, exportSelectionRequested: false }),
  requestShareFromHere: () => set({ shareFromHere: true, exportOpen: true, exportSelectionRequested: false }),
  exampleDocumentId: null,
  setExampleDocumentId: (exampleDocumentId) => set({ exampleDocumentId }),
  newCanvasRequest: null,
  requestExample: (options) => set({ newCanvasRequest: options?.walkthrough ? { kind: 'example', walkthrough: true } : { kind: 'example' } }),
  requestQuickDraft: () => set({ newCanvasRequest: { kind: 'blank' } }),
  exampleWalkthrough: null,
  requestCanvas: (document) => set({ newCanvasRequest: { kind: 'canvas', document } }),
  flowTrace: null,
  // Tracing takes no edits (`editingLockedIn`): whatever was in hand to be placed is put down.
  setFlowTrace: (flowTrace) => set(flowTrace ? { flowTrace, junctionPlacing: null } : { flowTrace }),
  armed: null,
  carrying: null,
  pencil: null,
  setPencil: (pencil) => set(pencil ? { ...NOTHING_IN_HAND, pencil } : { pencil }),
  inkPrefs: readInkPrefs(),
  setInkPrefs: (patch) =>
    set((state) => {
      const inkPrefs = { ...state.inkPrefs, ...patch };
      writePreference(INK_PREFS_KEY, encodeInkPrefs(inkPrefs));
      return { inkPrefs };
    }),
  inkSelection: [],
  setInkSelection: (ids) => set((state) => (ids.length === 0 && state.inkSelection.length === 0 ? state : { inkSelection: ids })),
  shortcutsOpen: false,
  findReplaceOpen: false,
  fitRequestId: 0,
  exportOpen: false,
  aboutOpen: false,
  aboutView: 'about',
  diagnosticsOpen: false,
  collabOpen: false,
  joinInvite: null,
  joinLinkOpen: false,
  bringToStableOpen: false,
  collabSettingsOpen: false,
  readOnly: null,
  workspace: 'adequate',
  viewOnlyRequested: false,
  viewerFor: null,
  experiencePending: null,
  historyLens: false,
  toasts: [],
  quickConnect: null,
  destinationMenu: null,
  contextMenu: null,
  attachArmedTarget: null,
  attachArmedEdgeTarget: null,
  spliceArmedEdgeTarget: null,
  spliceDrag: false,
  fanInSources: null,
  dragCapsule: null,
  reconnectHoverTarget: null,
  reconnectHoverHandle: null,
  reconnectDragActive: false,
  hoveredEdgeId: null,
  hoveredRecoveryParentId: null,
  openAttachmentDetail: null,
  sequenceFocus: null,
  sequenceEdit: null,
  sequenceGhost: 0,
  sequenceAttachmentTarget: null,
  sequenceDropTarget: null,
  sequenceLinkTarget: null,
  presentationReveal: null,
  presentation: PRESENTATION_AT_REST,
  openPointPopover: null,
  openPointsPanelOpen: false,
  openPointsResolvedOpen: false,
  checksPanelOpen: false,
  sourcesPanelOpen: false,
  sourcesPanelFocus: null,
  flowPanelOpen: false,
  outlinePanelOpen: false,
  stylePanelOpen: false,
  stylePanelTab: 'styles',
  restyleBeat: null,
  proposalPanelOpen: false,
  proposalPanelId: null,
  flowRenameRequestId: null,
  interactionActive: false,
  outagePointer: null,
  movingNodeIds: NO_MOVING_NODES,
  editRequestId: null,
  recoveryRequestEdgeId: null,
  recoveryRequestActionId: null,
  recoveryConnect: null,
  editingTextId: null,
  grownBox: null,
  quietEdgeId: null,
  connectorOptions: null,
  connectorMoreOpen: false,
  updateReady: false,
  lastSeenProductRelease: readLastSeenRelease(),
  commandPaletteOpen: false,
  commandPaletteQuery: '',
  commandPaletteStage: null,
  exportSelectionRequested: false,
  jumpFlashId: null,
  lockRefused: null,
  framePreview: null,
  junctionPeek: null,
  junctionPlacing: null,
  junctionPeerLink: null,
  places: EMPTY_PLACES,
  arrival: null,
  traceIds: null,
  makeRoom: null,
  arrow: null,
  legendShown: initialLegendShown(),
  openFitDocumentId: null,
  opening: null,
  continuation: null,
  agentPreview: null,
  proposalPreview: null,
  tidyPreview: null,
  composePreview: null,
  arrangePreview: null,
  sourcePreview: null,
  livingReview: null,
  livingPreview: null,
  sourceLens: null,
  classView: null,
  layoutBusy: null,
  setLayoutBusy: (layoutBusy) => set({ layoutBusy }),
  continuationDismissals: new Set<DismissalKey>(),
  continuationsEnabled: initialContinuationsEnabled(),
  continuationCycle: null,
  continuationNotice: null,
  continuationRecent: [],
  settleNodeIds: [],
  arrivingIds: NO_IDS,
  changedIds: NO_IDS,
  depthTransition: null,
  depthPlateFocusId: null,
  depthShapeHoverId: null,
  overviewOfferDismissed: false,
  libraryBrowsing: false,
  universalSearchOpen: false,
  libraryWorkspace: {
    scope: { kind: 'everything' },
    filters: { projects: [], range: 'any' },
    query: '',
    focused: 0,
    scrollTop: 0,
  },
  pendingFocus: null,
  cameFrom: null,
  clipboardPermissionRequest: null,

  // A connector a placed shape would have gone into is not one any more once the tool changes.
  // Picking up a shape tool puts the Pencil down; putting a shape tool down (`null`) leaves it be.
  // The Arrow is a tool of the same rail: whatever puts a shape tool down puts it down too.
  arm: (armed) => set(armed ? { ...NOTHING_IN_HAND, armed } : { armed, carrying: null, arrow: null, spliceArmedEdgeTarget: null }),
  setCarrying: (carrying) => set({ carrying }),
  emptyHands: () => set((state) => ({ ...NOTHING_IN_HAND, pencil: state.pencil })),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setFindReplaceOpen: (findReplaceOpen) => set({ findReplaceOpen }),
  requestFit: () => set((state) => ({ fitRequestId: state.fitRequestId + 1 })),
  clearFitRequest: (id) => set((state) => (state.fitRequestId === id ? { fitRequestId: 0 } : state)),
  setExportOpen: (exportOpen) => set({ exportOpen, ...(!exportOpen ? { shareFromHere: false } : {}) }),
  // A diagram that takes no edits has nothing in hand to place: left there, the next click would
  // try to put a drawing on a diagram that is being read, or on the live one behind the lens.
  // Access taken away is the viewer, at once: `viewingIn` reads `readOnly` itself, so there is no
  // second write for the lock to wait on, and a change that was waiting has nothing left to wait for.
  setReadOnly: (readOnly) => set(readOnly ? { readOnly, junctionPlacing: null, experiencePending: null } : { readOnly }),
  setWorkspace: (workspace) => set((state) => (state.workspace === workspace ? state : { workspace })),
  setViewOnlyRequested: (viewOnlyRequested) => set((state) => (state.viewOnlyRequested === viewOnlyRequested ? state : { viewOnlyRequested })),
  commitViewer: (viewerFor) =>
    set((state) =>
      state.viewerFor === viewerFor && state.experiencePending === null
        ? state
        : { viewerFor, experiencePending: null, ...(viewerFor ? { junctionPlacing: null } : {}) },
    ),
  setExperiencePending: (experiencePending) => set({ experiencePending }),
  setHistoryLens: (historyLens) => set(historyLens ? { historyLens, junctionPlacing: null } : { historyLens }),
  setAboutOpen: (aboutOpen, aboutView = 'about') => set({ aboutOpen, aboutView }),
  setDiagnosticsOpen: (diagnosticsOpen) => set({ diagnosticsOpen }),
  setCollabOpen: (collabOpen) => set({ collabOpen }),
  setJoinInvite: (joinInvite) => set({ joinInvite }),
  setJoinLinkOpen: (joinLinkOpen) => set({ joinLinkOpen }),
  setBringToStableOpen: (bringToStableOpen) => set({ bringToStableOpen }),
  setCollabSettingsOpen: (collabSettingsOpen) => set({ collabSettingsOpen }),
  setQuickConnect: (quickConnect) => set({ quickConnect }),
  setDestinationMenu: (destinationMenu) => set({ destinationMenu }),
  setContextMenu: (contextMenu) => set({ contextMenu }),
  setAttachArmedTarget: (attachArmedTarget) =>
    set((state) => (state.attachArmedTarget === attachArmedTarget ? state : { attachArmedTarget })),
  setAttachArmedEdgeTarget: (attachArmedEdgeTarget) =>
    set((state) => (state.attachArmedEdgeTarget === attachArmedEdgeTarget ? state : { attachArmedEdgeTarget })),
  setSpliceArmedEdgeTarget: (spliceArmedEdgeTarget) =>
    set((state) => (state.spliceArmedEdgeTarget === spliceArmedEdgeTarget ? state : { spliceArmedEdgeTarget })),
  setSpliceDrag: (spliceDrag) => set((state) => (state.spliceDrag === spliceDrag ? state : { spliceDrag })),
  setFanInSources: (fanInSources) => set((state) => (state.fanInSources === fanInSources ? state : { fanInSources })),
  setDragCapsule: (dragCapsule) =>
    set((state) => {
      const current = state.dragCapsule;
      if (current === dragCapsule) return state;
      // The nudge changes while an edge stays armed, so identity alone isn't enough to tell a
      // real change from a repeat — but every field matching still means nothing to re-render.
      if (
        current &&
        dragCapsule &&
        current.nodeId === dragCapsule.nodeId &&
        current.offsetX === dragCapsule.offsetX &&
        current.offsetY === dragCapsule.offsetY &&
        current.nudgeX === dragCapsule.nudgeX &&
        current.nudgeY === dragCapsule.nudgeY
      ) {
        return state;
      }
      return { dragCapsule };
    }),
  setReconnectHoverTarget: (reconnectHoverTarget, reconnectHoverHandle = null) =>
    set((state) => (state.reconnectHoverTarget === reconnectHoverTarget && state.reconnectHoverHandle === reconnectHoverHandle ? state : { reconnectHoverTarget, reconnectHoverHandle })),
  setReconnectDragActive: (reconnectDragActive) =>
    set((state) => (state.reconnectDragActive === reconnectDragActive ? state : { reconnectDragActive })),
  setHoveredEdge: (hoveredEdgeId) => set((state) => (state.hoveredEdgeId === hoveredEdgeId ? state : { hoveredEdgeId })),
  setHoveredRecoveryParent: (hoveredRecoveryParentId) => set((state) => (state.hoveredRecoveryParentId === hoveredRecoveryParentId ? state : { hoveredRecoveryParentId })),
  setOpenAttachmentDetail: (openAttachmentDetail) => set({ openAttachmentDetail }),
  setSequenceFocus: (sequenceFocus) =>
    set((state) => {
      const same =
        state.sequenceFocus === sequenceFocus ||
        (state.sequenceFocus !== null &&
          sequenceFocus !== null &&
          state.sequenceFocus.nodeId === sequenceFocus.nodeId &&
          state.sequenceFocus.kind === sequenceFocus.kind &&
          Boolean(state.sequenceFocus.quiet) === Boolean(sequenceFocus.quiet) &&
          state.sequenceFocus.ids.length === sequenceFocus.ids.length &&
          state.sequenceFocus.ids.every((id, index) => id === sequenceFocus.ids[index]));
      return same ? state : { sequenceFocus, sequenceGhost: 0 };
    }),
  setSequenceGhost: (sequenceGhost) => set({ sequenceGhost }),
  setSequenceEdit: (sequenceEdit) => set({ sequenceEdit }),
  setSequenceAttachmentTarget: (sequenceAttachmentTarget) =>
    set((state) => state.sequenceAttachmentTarget?.nodeId === sequenceAttachmentTarget?.nodeId &&
      state.sequenceAttachmentTarget?.messageId === sequenceAttachmentTarget?.messageId ? state : { sequenceAttachmentTarget }),
  setSequenceDropTarget: (sequenceDropTarget) =>
    set((state) =>
      state.sequenceDropTarget?.nodeId === sequenceDropTarget?.nodeId &&
      state.sequenceDropTarget?.index === sequenceDropTarget?.index &&
      state.sequenceDropTarget?.stays === sequenceDropTarget?.stays
        ? state
        : { sequenceDropTarget },
    ),
  setSequenceLinkTarget: (sequenceLinkTarget) =>
    set((state) => state.sequenceLinkTarget?.nodeId === sequenceLinkTarget?.nodeId &&
      state.sequenceLinkTarget?.participantId === sequenceLinkTarget?.participantId ? state : { sequenceLinkTarget }),
  setPresentationReveal: (presentationReveal) => set({ presentationReveal }),
  setPresentation: (patch) =>
    set((state) => {
      const current = state.presentation;
      // The pointer and the idle flag flip on pointer events, so an unchanged write must cost
      // nothing: every node's and connector's selectors run on each store update.
      const same = (Object.keys(patch) as (keyof PresentationState)[]).every((key) =>
        key === 'focus' ? sameBox(patch.focus, current.focus) : patch[key] === current[key],
      );
      return same ? state : { presentation: { ...current, ...patch } };
    }),
  resetPresentation: () =>
    set((state) => (state.presentation === PRESENTATION_AT_REST ? state : { presentation: PRESENTATION_AT_REST })),
  setOpenPointPopover: (openPointPopover) => set({ openPointPopover }),
  // Open points and Checks grow out of the same corner of the status bar: one at a time.
  // One list in the corner at a time: opening any of the three closes the other two.
  setOpenPointsPanelOpen: (openPointsPanelOpen) => set(openPointsPanelOpen ? { openPointsPanelOpen, checksPanelOpen: false, sourcesPanelOpen: false } : { openPointsPanelOpen }),
  setChecksPanelOpen: (checksPanelOpen) => set(checksPanelOpen ? { checksPanelOpen, openPointsPanelOpen: false, sourcesPanelOpen: false } : { checksPanelOpen }),
  setSourcesPanelOpen: (sourcesPanelOpen, focus = null) =>
    set(sourcesPanelOpen ? { sourcesPanelOpen, sourcesPanelFocus: focus, openPointsPanelOpen: false, checksPanelOpen: false } : { sourcesPanelOpen, sourcesPanelFocus: null }),
  setOpenPointsResolvedOpen: (openPointsResolvedOpen) => set({ openPointsResolvedOpen }),
  // Closing takes the outline of a step's view with it, in the same update: the rows that would
  // let go of it are gone, and for a frame the canvas would show an outline belonging to nothing.
  setFlowPanelOpen: (flowPanelOpen) => set(flowPanelOpen ? { flowPanelOpen } : { flowPanelOpen, framePreview: null }),
  // One panel is docked beside the canvas at a time: two would leave little canvas to look at.
  setOutlinePanelOpen: (outlinePanelOpen) => set(outlinePanelOpen ? { outlinePanelOpen, stylePanelOpen: false } : { outlinePanelOpen }),
  setStylePanelOpen: (stylePanelOpen, stylePanelTab = 'styles') => set(stylePanelOpen ? { stylePanelOpen, stylePanelTab, outlinePanelOpen: false } : { stylePanelOpen }),
  setStylePanelTab: (stylePanelTab) => set({ stylePanelTab }),
  beatRestyle: () => set((state) => ({ restyleBeat: state.restyleBeat === 'a' ? 'b' : 'a' })),
  setProposalPanelOpen: (proposalPanelOpen, proposalId = null) => set({ proposalPanelOpen, proposalPanelId: proposalPanelOpen ? proposalId : null }),
  requestFlowRename: (flowRenameRequestId) => set({ flowRenameRequestId }),
  setInteractionActive: (interactionActive, movingNodeIds) =>
    set((state) => {
      const moving = interactionActive && movingNodeIds ? new Set(movingNodeIds) : NO_MOVING_NODES;
      if (state.interactionActive === interactionActive && moving.size === 0 && state.movingNodeIds.size === 0) {
        return state;
      }
      return { interactionActive, movingNodeIds: moving.size === 0 ? NO_MOVING_NODES : moving };
    }),
  setOutagePointer: (outagePointer) => set((state) => (state.outagePointer === outagePointer ? state : { outagePointer })),
  requestEdit: (editRequestId) => set({ editRequestId }),
  requestRecovery: (recoveryRequestEdgeId, recoveryRequestActionId = null) => set({ recoveryRequestEdgeId, recoveryRequestActionId }),
  setRecoveryConnect: (recoveryConnect) => set(recoveryConnect ? { ...NOTHING_IN_HAND, recoveryConnect } : { recoveryConnect }),
  setEditingText: (editingTextId) => set({ editingTextId }),
  setGrownBox: (grownBox) => set({ grownBox }),
  setQuietEdge: (quietEdgeId) => set((state) => (state.quietEdgeId === quietEdgeId ? state : { quietEdgeId })),
  setConnectorOptions: (connectorOptions) =>
    set((state) =>
      state.connectorOptions?.edgeId === connectorOptions?.edgeId && state.connectorOptions?.state === connectorOptions?.state
        ? state
        : { connectorOptions },
    ),
  setConnectorMoreOpen: (connectorMoreOpen) => set((state) => (state.connectorMoreOpen === connectorMoreOpen ? state : { connectorMoreOpen })),

  notify(message, tone = 'info', action, alternatives) {
    // The same message again (a paste refused twice in a row) restarts the one already showing
    // rather than stacking a copy; and only the newest few stay, so a burst can't bury the canvas.
    const repeat = get().toasts.find((t) => t.message === message && t.tone === tone && t.action?.label === action?.label);
    if (repeat) get().dismiss(repeat.id);
    const overflow = get().toasts.slice(0, Math.max(0, get().toasts.length - (MAX_TOASTS - 1)));
    for (const old of overflow) get().dismiss(old.id);
    toastId += 1;
    const toast: Toast = { id: toastId, message, tone, ...(action ? { action } : {}), ...(action && alternatives?.length ? { alternatives } : {}) };
    set((state) => ({ toasts: [...state.toasts, toast] }));
    // An action needs time to be reached, not just read; a choice between several, time to be made.
    const remaining = toast.alternatives ? 12000 : tone === 'error' ? 8000 : action ? 6000 : 3500;
    const timer = { remaining, startedAt: Date.now(), handle: null as ReturnType<typeof setTimeout> | null };
    toastTimers.set(toast.id, timer);
    if (!toastsPaused) timer.handle = setTimeout(() => get().dismiss(toast.id), remaining);
  },

  dismiss: (id) => {
    const timer = toastTimers.get(id);
    if (timer?.handle) clearTimeout(timer.handle);
    toastTimers.delete(id);
    // The last toast leaving from under a still pointer may never fire a pointer-leave; nothing
    // is left to hold open, so the next toast must count down normally.
    if (toastTimers.size === 0) toastsPaused = false;
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
  },

  pauseToasts: () => {
    if (toastsPaused) return;
    toastsPaused = true;
    const now = Date.now();
    for (const timer of toastTimers.values()) {
      if (!timer.handle) continue;
      clearTimeout(timer.handle);
      timer.handle = null;
      timer.remaining = Math.max(0, timer.remaining - (now - timer.startedAt));
    }
  },

  resumeToasts: () => {
    if (!toastsPaused) return;
    toastsPaused = false;
    const now = Date.now();
    for (const [id, timer] of toastTimers) {
      timer.startedAt = now;
      // Never snatched away the instant the pointer leaves.
      timer.handle = setTimeout(() => get().dismiss(id), Math.max(timer.remaining, 1500));
    }
  },

  setUpdateReady: () => set({ updateReady: true }),
  registerActivateUpdate: (activate) => {
    activateFn = activate;
  },
  activateUpdate: () => activateFn?.(),
  markProductReleaseSeen: () => {
    markLastSeenRelease();
    set({ lastSeenProductRelease: PRODUCT.version });
  },
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen, commandPaletteQuery: '', commandPaletteStage: null }),
  openCommandPaletteAt: (commandPaletteQuery) => set({ commandPaletteOpen: true, commandPaletteQuery, commandPaletteStage: null }),
  openCommandPaletteOn: (commandPaletteStage) => set({ commandPaletteOpen: true, commandPaletteQuery: '', commandPaletteStage }),
  requestExportSelection: (exportSelectionRequested) => set({ exportSelectionRequested }),
  setJumpFlashId: (jumpFlashId) =>
    set((state) => (state.jumpFlashId === jumpFlashId ? state : { jumpFlashId })),
  setLockRefused: (lockRefused) => set((state) => (state.lockRefused === lockRefused ? state : { lockRefused })),
  setFramePreview: (framePreview) => set((state) => (state.framePreview === framePreview ? state : { framePreview })),
  setJunctionPeek: (junctionPeek) =>
    set((state) => (state.junctionPeek?.id === junctionPeek?.id && state.junctionPeek?.by === junctionPeek?.by ? state : { junctionPeek })),
  setJunctionPlacing: (junctionPlacing) =>
    set((state) => (junctionPlacing ? { ...NOTHING_IN_HAND, junctionPlacing, junctionPeek: null } : state.junctionPlacing ? { junctionPlacing } : state)),
  setJunctionPeerLink: (junctionPeerLink) => set((state) => (state.junctionPeerLink === junctionPeerLink ? state : { junctionPeerLink })),
  setPlaces: (places) => set({ places }),
  setArrival: (arrival) => set((state) => (state.arrival === arrival ? state : { arrival })),
  setTraceIds: (traceIds) => set((state) => (state.traceIds === traceIds ? state : { traceIds })),
  setLegendShown: (legendShown) => {
    writePreference(LEGEND_PREFERENCE, legendShown ? 'on' : 'off');
    set({ legendShown });
  },
  setMakeRoom: (makeRoom) => set((state) => (makeRoom && !state.makeRoom ? { ...NOTHING_IN_HAND, makeRoom } : { makeRoom })),
  setArrow: (arrow) => set((state) => (arrow && !state.arrow ? { ...NOTHING_IN_HAND, arrow } : { arrow })),
  requestOpenFit: (documentId) => set({ openFitDocumentId: documentId }),
  clearOpenFit: (documentId) =>
    set((state) => (state.openFitDocumentId === documentId ? { openFitDocumentId: null } : state)),
  // The same diagram raised twice (a door, then `arriveWith`) is one veil, not a second one.
  beginOpening: (id, title) => set((state) => (state.opening?.id === id && state.opening.title === title ? state : { opening: { id, title } })),
  endOpening: (documentId) =>
    set((state) => (state.opening && (documentId === undefined || state.opening.id === documentId) ? { opening: null } : state)),
  setAgentPreview: (agentPreview) => set({ agentPreview }),
  setProposalPreview: (proposalPreview) => set({ proposalPreview }),
  setSourcePreview: (sourcePreview) => set({ sourcePreview }),
  // One reading of the sources at a time over the canvas: a review and the lens share the bar's place.
  setLivingReview: (livingReview) => set(livingReview ? { livingReview, sourceLens: null } : { livingReview: null, livingPreview: null }),
  setSourceLens: (sourceLens) => set(sourceLens ? { sourceLens, livingReview: null, livingPreview: null, classView: null } : { sourceLens }),
  // One reading of the diagram at a time: the lens's marks and these tags would both be on every shape.
  setClassView: (classView) => set(classView ? { classView, sourceLens: null } : { classView }),
  setLivingPreview: (livingPreview) => set({ livingPreview }),
  // One cleanup decided at a time: opening either preview closes the other.
  // One preview at a time: each is a question about the same canvas.
  setTidyPreview: (tidyPreview) => set(tidyPreview ? { tidyPreview, arrangePreview: null, composePreview: null } : { tidyPreview }),
  setArrangePreview: (arrangePreview) => set(arrangePreview ? { arrangePreview, tidyPreview: null, composePreview: null } : { arrangePreview }),
  setComposePreview: (composePreview) => set(composePreview ? { composePreview, tidyPreview: null, arrangePreview: null } : { composePreview }),
  setProposalPreviewVisible: (visible) =>
    set((state) => (state.proposalPreview ? { proposalPreview: { ...state.proposalPreview, visible } } : state)),
  setContinuation: (next) =>
    set((state) => {
      const previous = state.continuation;
      if (previous === next) return state;
      // A different suggestion has no use for a line said about the last one.
      if (!sameOffer(previous, next)) return { continuation: next, ...(state.continuationNotice !== null ? { continuationNotice: null } : {}) };
      if (!previous || !next) return { continuation: next };
      return { continuation: reidentify(previous, next) };
    }),
  dismissContinuation: () =>
    set((state) => {
      const offer = state.continuation;
      if (!offer) return state;
      const continuationDismissals = new Set(state.continuationDismissals);
      continuationDismissals.add(dismissalKey(offer.anchorId, ANY_CANDIDATE, offer.neighborhoodKey));
      return { continuation: null, continuationDismissals, continuationCycle: null };
    }),
  cycleContinuation: (delta) =>
    set((state) => {
      const offer = state.continuation;
      const ids = offer?.alternatives ?? [];
      if (!offer || offer.trigger !== 'select' || ids.length < 2) return state;
      const index = Math.max(0, ids.indexOf(offer.id));
      const candidateId = ids[(index + delta + ids.length) % ids.length]!;
      return {
        continuationCycle: { anchorId: offer.anchorId, neighborhoodKey: offer.neighborhoodKey, candidateId },
      };
    }),
  setContinuationCycle: (continuationCycle) =>
    set((state) => (sameCycle(state.continuationCycle, continuationCycle) ? state : { continuationCycle })),
  noteContinuation: (text) => {
    clearTimeout(continuationNoticeTimer);
    set({ continuationNotice: text });
    if (text === null) return;
    continuationNoticeTimer = setTimeout(() => set({ continuationNotice: null }), CONTINUATION_NOTICE_MS);
  },
  recordContinuationAccepted: (ruleId) =>
    set((state) => ({ continuationRecent: [...state.continuationRecent, ruleId].slice(-RECENT_LIMIT) })),
  resetContinuation: () => {
    clearTimeout(settleTimer);
    clearTimeout(continuationNoticeTimer);
    set({
      continuation: null,
      continuationDismissals: new Set<DismissalKey>(),
      continuationCycle: null,
      continuationNotice: null,
      continuationRecent: [],
      settleNodeIds: [],
    });
  },
  setContinuationsEnabled: (continuationsEnabled) => {
    writePreference(CONTINUATION_PREFERENCE, continuationsEnabled ? 'on' : 'off');
    set((state) => ({
      continuationsEnabled,
      continuation: continuationsEnabled ? state.continuation : null,
      continuationCycle: continuationsEnabled ? state.continuationCycle : null,
    }));
  },
  setDepthTransition: (depthTransition) => set({ depthTransition }),
  setDepthPlateFocusId: (depthPlateFocusId) => set({ depthPlateFocusId }),
  // Guarded: a hover fires on every entry and exit, and every write re-runs every subscriber's
  // selector — a few thousand of them on a large diagram — whether or not anything changed.
  setDepthShapeHoverId: (depthShapeHoverId) =>
    set((state) => (state.depthShapeHoverId === depthShapeHoverId ? state : { depthShapeHoverId })),
  dismissOverviewOffer: () => set({ overviewOfferDismissed: true }),
  setSettleNodeIds: (settleNodeIds) => {
    clearTimeout(settleTimer);
    set((state) => (settleNodeIds.length === 0 && state.settleNodeIds.length === 0 ? state : { settleNodeIds }));
    if (settleNodeIds.length === 0) return;
    // One expiry for the whole fragment, owned here rather than by each node's view: a node undone
    // mid-animation unmounts without a chance to clear itself, and would replay on redo.
    settleTimer = setTimeout(() => {
      if (get().settleNodeIds === settleNodeIds) set({ settleNodeIds: [] });
    }, SETTLE_MS);
  },
  markCanvasChange: (arriving, changed) => {
    clearTimeout(changeTimer);
    // Joined with what is still in flight: a quick second change (two pastes in a row) must not
    // strip the first one's marker and cut its animation short.
    const { arrivingIds: arrivingNow, changedIds: changedNow } = get();
    const arrivingIds = arriving.length > 0 ? new Set([...arrivingNow, ...arriving]) : arrivingNow;
    const changedIds = changed.length > 0 ? new Set([...changedNow, ...changed]) : changedNow;
    set((state) =>
      arrivingIds === state.arrivingIds && changedIds === state.changedIds ? state : { arrivingIds, changedIds },
    );
    if (arrivingIds === NO_IDS && changedIds === NO_IDS) return;
    // Owned here, not by each view, for the reason `setSettleNodeIds` gives: an element undone
    // mid-animation unmounts without clearing itself, and would replay when redone.
    changeTimer = setTimeout(() => {
      if (get().arrivingIds === arrivingIds && get().changedIds === changedIds) set({ arrivingIds: NO_IDS, changedIds: NO_IDS });
    }, CHANGE_MARK_MS);
  },
  setLibraryBrowsing: (libraryBrowsing) => set({ libraryBrowsing }),
  setUniversalSearchOpen: (universalSearchOpen) => set({ universalSearchOpen }),
  setLibraryWorkspace: (patch) => set((state) => ({ libraryWorkspace: { ...state.libraryWorkspace, ...patch } })),
  setPendingFocus: (pendingFocus) => set({ pendingFocus }),
  setCameFrom: (cameFrom) => set({ cameFrom }),
  requestClipboardPermission: () =>
    new Promise<boolean>((resolve) => {
      // A second ask while the dialog is already up waits on the same answer — replacing the
      // pending resolver would leave the first caller's promise unsettled forever.
      const pending = get().clipboardPermissionRequest;
      set({
        clipboardPermissionRequest: {
          resolve: pending
            ? (allowed) => {
                pending.resolve(allowed);
                resolve(allowed);
              }
            : resolve,
        },
      });
    }),
  resolveClipboardPermissionRequest: (allowed) => {
    get().clipboardPermissionRequest?.resolve(allowed);
    set({ clipboardPermissionRequest: null });
  },
}));

function sameCycle(a: ContinuationCycle | null, b: ContinuationCycle | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.anchorId === b.anchorId && a.neighborhoodKey === b.neighborhoodKey && a.candidateId === b.candidateId;
}

/**
 * Whether two offers are *the same suggestion* — same trigger, same candidate, same anchor, same
 * neighborhood. That quadruple is already a deterministic fingerprint of "what this offer is"
 * (see `continuation/context.ts`'s `neighborhoodKey`), so it alone decides identity. Position is
 * deliberately excluded: a fresh `materialize()` can legitimately place the same logical offer a
 * few pixels differently as unrelated nodes move, and treating that as a *different* offer was the
 * flicker — a new object, with new random node/edge ids from `materialize`, remounted the ghost's
 * whole DOM subtree and replayed its mount-in animation on every unrelated edit.
 */
function sameOffer(a: ContinuationOffer | null, b: ContinuationOffer | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.trigger === b.trigger &&
    a.id === b.id &&
    a.anchorId === b.anchorId &&
    a.neighborhoodKey === b.neighborhoodKey &&
    // A suggestion that took something from the room (`basis`) is a different suggestion once the
    // room says something else — though nothing at this shape changed.
    a.basis === b.basis
  );
}

/**
 * Re-keys a freshly materialized offer onto the ids of the offer it is replacing. `materialize()`
 * mints fresh node/edge ids on every call, so without this, every recompute of the *same* offer
 * (per `sameOffer`) would still hand the ghost a brand-new key set. Fragment order is deterministic
 * for a given rule, so pairing by index is safe. Falls back to `next` unmerged if the shapes ever
 * disagree — should not happen for equal `neighborhoodKey`s, but a rule's fragment must never be
 * able to crash the store.
 *
 * When nothing changed at all (the common case: an edit somewhere else), `previous` itself comes
 * back, so the ghost doesn't redraw for an edit that isn't about it. Offers are a handful of small
 * plain objects, so comparing their serialized form is cheap and exhaustive.
 */
function reidentify(previous: ContinuationOffer, next: ContinuationOffer): ContinuationOffer {
  if (previous.nodes.length !== next.nodes.length || previous.edges.length !== next.edges.length) return next;
  const idMap = new Map(next.nodes.map((node, i) => [node.id, previous.nodes[i]!.id]));
  const nodes = next.nodes.map((node, i) => ({ ...node, id: previous.nodes[i]!.id }));
  const edges = next.edges.map((edge, i) => ({
    ...edge,
    id: previous.edges[i]!.id,
    source: idMap.get(edge.source) ?? edge.source,
    target: idMap.get(edge.target) ?? edge.target,
  }));
  const continueFromId = idMap.get(next.continueFromId) ?? next.continueFromId;
  const merged = { ...next, nodes, edges, continueFromId };
  return JSON.stringify(merged) === JSON.stringify(previous) ? previous : merged;
}

/**
 * Whether the diagram takes no edits just now: opened read-only (a share link, a view-only
 * collaborator), shown in the viewer (a window too small to edit in, or the person's own "View
 * only"), showing a past revision in the history lens, or showing a flow being traced. The one
 * answer the store refuses edits by (`editorStore`'s `editingLocked`) and chrome offering an edit asks.
 */
export function editingLockedIn(ui: Pick<UiStore, 'readOnly' | 'viewerFor' | 'flowTrace' | 'historyLens'>): boolean {
  return Boolean(ui.readOnly || ui.viewerFor || ui.flowTrace || ui.historyLens);
}

/**
 * Whether the viewer is on screen: the diagram is being read, not drawn, through this window.
 * Read-only access says so by itself; the window and the person's own choice say so once committed
 * (`viewerFor`). The one question for "which experience is this".
 */
export function viewingIn(ui: Pick<UiStore, 'readOnly' | 'viewerFor'>): boolean {
  // Truthiness, not `!== null`: a state built by hand for a command or a test may leave either out.
  return Boolean(ui.readOnly) || Boolean(ui.viewerFor);
}

/**
 * Why the viewer is on screen, or `null` in the editor. When several reasons hold, the one that
 * cannot be argued with is named first: access, then the person's own choice, then the window.
 * Only `'permission'` is authorization.
 */
export function viewerReasonIn(ui: Pick<UiStore, 'readOnly' | 'viewerFor'>): ViewerReason | null {
  return ui.readOnly ? 'permission' : (ui.viewerFor ?? null);
}

/**
 * The local reason the window and the person ask for now, whatever is committed. Access is left
 * out on purpose: it needs no committing. `commands/experience.ts` brings `viewerFor` to this, when
 * it is safe to.
 */
export function desiredViewerIn(ui: Pick<UiStore, 'viewOnlyRequested' | 'workspace'>): UiStore['viewerFor'] {
  const { reason } = experienceFor({ permission: false, requested: ui.viewOnlyRequested, workspace: ui.workspace });
  return reason === 'permission' ? null : reason;
}

/**
 * The last pointer position over the canvas, in screen pixels. `known` is false while the pointer is
 * off the canvas.
 *
 * Kept outside React deliberately: keyboard shortcuts need to know where the
 * cursor is so a new note appears under it, and re-rendering the canvas on
 * every mouse move to track that would be absurd. Only the screen point is stored per move: where
 * it is on the canvas (`pointerFlow`) is worked out when a shortcut asks, from the camera as it is
 * then — a zoom, fit, trackpad pan or step inside moves the canvas under a cursor that has not,
 * and converting on every move (a layout read each) and again on every camera frame to keep a
 * flow-space copy fresh was work for a question asked a few times a minute.
 */
export const pointer = {
  screenX: 0,
  screenY: 0,
  known: false,
  /** The canvas's own screen → canvas conversion, set while it is mounted. */
  toFlow: null as ((point: { x: number; y: number }) => { x: number; y: number }) | null,
};

/** Where the pointer is on the canvas, in canvas coordinates, as the camera stands now. */
export function pointerFlow(): { x: number; y: number } {
  const screen = { x: pointer.screenX, y: pointer.screenY };
  return pointer.toFlow ? pointer.toFlow(screen) : screen;
}

function sameBox(
  a: PresentationState['focus'] | undefined,
  b: PresentationState['focus'],
): boolean {
  if (a === undefined) return true;
  if (a === null || b === null) return a === b;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}
