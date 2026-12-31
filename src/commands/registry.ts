import { isFolded } from '../document/folding';
import { failureDomainNoun } from '../document/standing';
import { presentable } from '../presentation/presentable';
import { mayTakeDown } from '../traffic';
import { dimensionShown } from '../store/classView';
import { useLivingStore } from '../store/livingStore';
import { startReview } from '../store/living/review';
import { livingOff } from '../store/living/watching';
import { closeEvidenceLens, openEvidenceLens } from '../store/living/lens';
import { takeArrow } from './arrowTool';
import { classifyCommands, classNamesCommands, classViewCommands, SHOW_CLASSES } from './classify';
import { startOutage } from './outage';
import { beginStandIn, canComposeFor } from './standIn';
import { isArchitecture } from '../document/architectureShapes';
import type { StandInAs } from '../resilience/plan';
import { PREVIEW, PRODUCT } from '../product';
import { openLink } from '../host/openLink';
import { fitPadding } from '../lib/fitPadding';
import { ALL_PRESETS, ARROW_TOOL, basePresetFor, DEV_PRESETS, PRESET_KEYWORDS, type Preset } from '../lib/presets';
import { CONCEPT_PRESETS, conceptKeywords } from '../lib/conceptPresets';
import { sequenceCommands, sequenceFromSelectionCommands, sequenceQuickCommands } from './sequence';
import { checksOf } from '../store/checks';
import { sequenceActions } from '../store/sequenceActions';
import { bridgeProblems } from '../document/splice';
import { CONVERTIBLE_TYPES, CONVERTIBLE_TYPE_NAMES, isConvertibleType } from '../document/convert';
import { proposedStanding } from '../document/proposed';
import { reconnectProblem } from '../document/reconnect';
import { capabilityFor, categoryOf, edgeRelationLabel, holdsTheOther, isServiceInteraction } from '../document/connectorSemantics';
import { relationLabel } from '../document/edgeSemantics';
import { createAttachment, createNode, defaultSizeFor, displayNameFor } from '../document/factory';
import { stepIndexOf } from '../document/flow';
import { LIMITS } from '../document/limits';
import { routingPlan } from '../edges/bundles';
import { goesInside } from '../document/belonging';
import { placeNewShape } from '../document/companion';
import { boundsOf, descendantsOf, sizeMatchTargets } from '../document/operations';
import {
  CONNECTOR_KINDS,
  EDGE_SEMANTICS,
  TEXT_ROLES,
  type AttachableType,
  type ConnectorKind,
  type DraftEdge,
  type DraftNode,
  type ViewLevel,
} from '../document/types';
import { TEXT_ROLE_OPTION_LABELS, NODE_TYPE_LABELS } from '../lib/nodeKindLabels';
import { requestClipboardRead } from '../lib/clipboardPermission';
import { effectiveTextRole } from '../nodes/describe';
import { continuationsFor, materialize } from '../continuation';
import { ALT_SYMBOL, MOD_SYMBOL } from '../lib/platform';
import { canCreateInside, hasInside, ownerAt, totals } from '../depth/tree';
import { backOut } from './depthNavigation';
import { inheritedLevel, LEVEL_HINTS, LEVEL_LABELS } from '../depth/level';
import { buildUpOf, pickable } from '../presentation/buildUp';
import { WALK_OF_DIAGRAM, walkOfSelection } from '../presentation/walk';
import { historyCommands } from './evolution';
import { fileOf, fileWithLiveViewport, outermostSelected, ownsData, routesToServices, useEditorStore, viewLevel } from '../store/editorStore';
import { pointer, pointerFlow, type UiStore } from '../store/uiStore';
import { authoringIn } from '../store/authoring';
import { deleteSelected } from './deleting';
import { GROUP_KINDS, groupSelected } from './grouping';
import { databaseCommands, databaseConnectorCommands, sinkConnectorCommand } from './dataPaths';
import { containmentCommands, foldCommands, runtimeCommands } from './containing';
import { destinationCommands, messagingCommands } from './destinations';
import { insideBoundaryCommands } from './insideBoundary';
import { pasteHeld } from './pasting';
import { colourStage } from './recolour';
import { setViewOnly } from './experience';
import { hostKind } from '../host/hostInfo';
import { setFollowing, useCollabStore } from '../store/collabStore';
import { leaveSessionKeepingView, stopHosting } from '../store/collabBridge';
import type { CopyResult } from '../export/clipboard';
// Type-only: `contextMenu.ts` builds its menus from this module, so a value import would be a cycle.
import type { ContextMenuEntry } from './contextMenu';
import { inkOf } from '../document/ink';
import { CAMERA_MS } from '../camera/moves';
import { ARRANGE_PRESETS, startArrange, startCheckLayout, startTidy } from './arrange';
import type { PencilTool } from '../store/uiStore';

// The exporters (the SVG writer and the rasterizer) load when a copy command runs, not with the editor.
const clipboard = () => import('../export/clipboard');

/**
 * Starts loading the exporters behind the Copy commands. Called when the palette or a context menu
 * opens, so the chunk is in by the time one is picked: Safari honours a clipboard write only when it
 * begins inside the keypress or click that asked for it, and waiting on the network for the
 * exporters would outlast that. Not when the commands are merely built — that happens on every
 * editor open (shortcut tooltips build the catalog), and would load every exporter with it.
 */
export function warmCopyExports(): void {
  void clipboard().catch(() => {});
}
import { readEditableImagePreference } from '../export/exportPreferences';
import { systemTheme } from '../theme/systemTheme';
import { deviceHand } from '../theme/deviceHand';
import { deviceStyle, shapeStartFrom, useStyleStore } from '../store/styleStore';
import { copyText } from '../ui/collab/clipboard';
import { focusBounds, focusNodes } from './search';
import { junctionCommands, junctionSelectionCommands } from './junctions';
import { trailCommands } from './travel';
import { detailElsewhere, drawingCommands, lookInsideFrom, WHERE_ELSE } from './appearances';
import { AROUND, exploreCommands, FLOWS, REACHED_BY, REACHES } from './explore';
import { lensOption } from './flowLens';
import { whereOf } from '../appearances/places';
import type { GalleryCategory } from '../gallery';
import { useGalleryStore } from '../store/galleryStore';
import type { Command, CommandContext, CommandGroup, CommandOption, CommandStage } from './types';
import { count, selectionCount } from '../lib/plural';
import { openPointsOverview, unresolvedTargetsIn } from '../openPoints/collect';
import { pipelineEnd } from '../document/technologyKind';
import type { OpenPointTarget } from '../document/types';

/**
 * The whole command catalog, derived fresh from context on every call. Nothing
 * here is registered ahead of time or kept in a store: `commandsFor` reads the selection, the
 * mode, and the document, and returns exactly the commands that make sense *right now*, in the
 * order they should list. Cheap (a few dozen entries), pure, and trivially testable.
 *
 * Every `run` is one call into an existing store action or hook — see `types.ts`.
 */

/**
 * How far a shape-by-name command (`conceptPresets.ts`) stands behind everything else. More than a
 * keyword match costs (`fuzzy.ts`), so "events" is still the Event-Driven starter and "service"
 * still Add Service, and "load balancer", which nothing else answers to, is still found.
 */
const CONCEPT_HANDICAP = 4;

/** Less than any real difference between two matches: enough only to settle a tie for the family's first command. */
const ARRANGE_VARIANT_HANDICAP = 0.5;

/**
 * "Add <shape>", for any preset `createAtPointer` can make: the built-in shapes, the same shapes by
 * the names people call them, and a shape offered as a technology (`technologyCommand`).
 */
function createCommand(preset: Preset): Command {
  return {
    id: `add-${preset.id}`,
    title: `Add ${preset.label}`,
    group: 'create',
    // The shape it makes, drawn as the toolbar draws it: a Load Balancer leads with a Service.
    glyph: preset.glyph ?? basePresetFor(preset).id,
    keywords: PRESET_KEYWORDS[preset.id] ?? conceptKeywords(preset),
    hint: preset.hint,
    shortcut: preset.shortcut || undefined,
    run: (ctx) => {
      const node = ctx.createAtPointer(preset);
      // Select what was just made, so "Add Service → Connect to…" chains without a mouse.
      if (node) ctx.editor.setSelection({ nodes: [node.id], edges: [] });
    },
  };
}

/**
 * A shape offered as a technology ("postgres" is a Data Store that is PostgreSQL), as the command
 * that adds it. Which technologies a query names is the shape picker's own table to say
 * (`ui/Editor/toolbar/technologyShapes.ts`); the palette lists what it answers after every command
 * the query matched, so these are never ranked and carry no keywords of their own.
 */
export function technologyCommand(preset: Preset): Command {
  return { ...createCommand(preset), id: `${TECHNOLOGY_COMMAND}${preset.id}`, keywords: [] };
}

/**
 * How the id of every one of those starts, whether the product is a shape or a cluster. They are words from
 * one search: no other list has them, so whoever runs one asks whether a shape can be added at all.
 */
export const TECHNOLOGY_COMMAND = 'add-technology:';

/** Same as `createCommand`, but places the new node at an explicit document coordinate instead of
 *  the tracked pointer — for a caller that already knows exactly where (the right-click menu's own
 *  click point), where `createAtPointer`'s tracked position would be stale by the time a menu item
 *  is actually clicked (the pointer has moved to hover the menu itself by then). */
export function createCommandAt(preset: Preset, position: { x: number; y: number }): Command {
  return {
    id: `add-${preset.id}`,
    title: `Add ${preset.label}`,
    group: 'create',
    glyph: preset.glyph ?? basePresetFor(preset).id,
    keywords: PRESET_KEYWORDS[preset.id],
    hint: preset.hint,
    shortcut: preset.shortcut,
    run: (ctx) => {
      const node = ctx.createAt(preset, position);
      if (node) ctx.editor.setSelection({ nodes: [node.id], edges: [] });
    },
  };
}

/** The context-menu "Paste" — same underlying command as `canvasCommands`' pointer-tracked one,
 *  just landing at an explicit document coordinate (the right-click point, captured when the menu
 *  opened) with `exact: true` so it never inherits the ⌘V stagger meant for repeated same-spot
 *  pastes. Always offered: `ctx.editor.clipboard` only reflects a prior in-app copy/cut, not
 *  content the OS clipboard actually holds — that's only known after `requestClipboardRead`
 *  resolves, inside `run` — so gating the row on it here would hide Paste after a copy made
 *  outside the app. */
export function pasteAtCommand(position: { x: number; y: number }): Command {
  return {
    id: 'paste',
    title: 'Paste',
    group: 'canvas',
    keywords: ['clipboard'],
    shortcut: `${MOD_SYMBOL} V`,
    run: (inner) => {
      void (async () => {
        pasteHeld(await requestClipboardRead(inner.ui), position, { exact: true });
      })();
    },
  };
}

/** `EditorScreen`'s own `onPresent`, not a second copy of it: starting a presentation has to mean
 *  the same thing from the palette as from the toolbar — the same framing, and the same memory of
 *  where the editing was left. */
function startPresentation(ctx: CommandContext) {
  ctx.onPresent();
}

function presentFlowStage(ctx: CommandContext): CommandStage {
  return {
    prompt: 'Present flow',
    // Only flows with something to show — see `useFlowPlayback`'s `flows`.
    options: ctx.playback.flows.map((flow) => ({
      id: `present-flow:${flow.id}`,
      title: flow.title,
      hint: count(flow.steps.length, 'step'),
      run: (inner) => inner.onPresent(flow.id),
    })),
  };
}

/** Jumping to another flow from inside a presentation — the palette's twin of the bar's own
 *  picker. Already presenting, so this is `pickFlow`, not a fresh `onPresent`: the camera the
 *  presenter will be put back into on the way out was captured when they started. */
function switchFlowStage(ctx: CommandContext): CommandStage {
  return {
    prompt: 'Switch flow',
    options: ctx.playback.flows.map((flow, index) => ({
      id: `switch-to-flow:${flow.id}`,
      title: flow.title,
      hint:
        flow.id === ctx.playback.flow?.id
          ? 'Current'
          : `Flow ${index + 1} · ${count(flow.steps.length, 'step')}`,
      run: (inner) => inner.playback.pickFlow(flow.id),
    })),
  };
}

/** What the palette offers while presenting: moving through the story, never rewriting it. */
function presentModeCommands(ctx: CommandContext): Command[] {
  const { playback } = ctx;
  const commands: Command[] = [];
  if (playback.active && playback.flow) {
    const last = playback.steps.length;
    commands.push(
      {
        id: 'step-next',
        title: 'Next step',
        group: 'flow',
        shortcut: '→',
        hint: playback.step < last ? `Step ${playback.step + 1} of ${last}` : 'At the end',
        run: (inner) => inner.playback.next(),
      },
      {
        id: 'step-previous',
        title: 'Previous step',
        group: 'flow',
        shortcut: '←',
        hint: playback.step > 1 ? `Step ${playback.step - 1} of ${last}` : 'At the start',
        run: (inner) => inner.playback.previous(),
      },
      {
        id: 'step-go-to',
        title: 'Go to step…',
        group: 'flow',
        keywords: ['jump', 'skip'],
        run: (inner) => ({
          prompt: 'Go to step',
          options: inner.playback.steps.map((step) => ({
            id: `step:${step.step}`,
            title: `${step.step}. ${step.caption ?? stepTitle(inner, step.edge?.id)}`,
            hint: step.step === inner.playback.step ? 'Current' : undefined,
            run: (deep) => deep.playback.goTo(step.step),
          })),
        }),
      },
      {
        id: 'step-first',
        title: 'First step',
        group: 'flow',
        shortcut: 'Home',
        keywords: ['start', 'beginning', 'replay', 'again'],
        run: (inner) => inner.playback.first(),
      },
      {
        id: 'step-last',
        title: 'Last step',
        group: 'flow',
        shortcut: 'End',
        keywords: ['end', 'finish'],
        run: (inner) => inner.playback.last(),
      },
      // The camera's two moves, named so the palette teaches them: pull back to the whole flow
      // without losing the step, and hand the camera back after a manual pan.
      {
        id: 'present-overview',
        title: ctx.ui.presentation.framing === 'overview' ? 'Back to the step' : 'Overview — keep the step',
        group: 'view',
        shortcut: 'O',
        keywords: ['whole', 'flow', 'zoom out', 'context', 'camera'],
        run: (inner) => (inner.ui.presentation.framing === 'overview' ? inner.playback.resumeFraming() : inner.playback.overview()),
      },
      {
        id: 'present-reframe',
        title: 'Re-centre on the step',
        group: 'view',
        shortcut: 'R',
        keywords: ['camera', 'frame', 'follow', 'resume', 'guided'],
        hint: ctx.ui.presentation.framing === 'manual' ? 'The camera was moved by hand' : undefined,
        run: (inner) => inner.playback.resumeFraming(),
      },
      {
        id: 'present-pointer',
        title: ctx.ui.presentation.pointer ? 'Pointer off' : 'Pointer',
        group: 'view',
        shortcut: 'P',
        keywords: ['spotlight', 'laser', 'cursor', 'point', 'attention'],
        run: (inner) => inner.ui.setPresentation({ pointer: !inner.ui.presentation.pointer }),
      },
    );
    // A walk is nobody's until it is kept (`presentation/walk.ts`) — the bar's own button, by name.
    if (playback.derived && !ctx.ui.readOnly) {
      commands.push({
        id: 'present-keep',
        title: 'Keep as a flow',
        group: 'flow',
        shortcut: 'K',
        keywords: ['save', 'walk', 'walkthrough', 'steps', 'remember'],
        run: (inner) => {
          inner.editor.keepWalk();
        },
      });
    }
    // Moving between flows, offered *while* a flow is playing — the whole point being that a
    // question from the room doesn't have to end the presentation to be answered.
    if (playback.flows.length > 1) {
      const upcoming = playback.flows[playback.flowIndex + 1];
      const previous = playback.flowIndex > 0 ? playback.flows[playback.flowIndex - 1] : undefined;
      commands.push(
        {
          id: 'flow-next',
          title: 'Next flow',
          group: 'flow',
          shortcut: 'Shift →',
          keywords: ['switch', 'another', 'skip'],
          hint: upcoming ? `Next: ${upcoming.title}` : 'At the last flow',
          run: (inner) => inner.playback.nextFlow(),
        },
        {
          id: 'flow-previous',
          title: 'Previous flow',
          group: 'flow',
          shortcut: 'Shift ←',
          keywords: ['switch', 'back'],
          hint: previous ? `Back to: ${previous.title}` : 'At the first flow',
          run: (inner) => inner.playback.previousFlow(),
        },
        {
          id: 'flow-switch',
          title: 'Switch flow…',
          group: 'flow',
          shortcut: 'Shift F',
          keywords: ['jump', 'another', 'change', 'pick'],
          run: switchFlowStage,
        },
      );
    }
  } else if (playback.canStart) {
    commands.push({
      id: 'present-flow',
      title: 'Present a flow…',
      group: 'flow',
      keywords: ['walkthrough', 'play', 'story'],
      run: presentFlowStage,
    });
  }
  commands.push(
    {
      id: 'fit',
      title: 'Fit to view',
      group: 'view',
      keywords: ['zoom', 'center', 'all'],
      // No Shift 1 here: that key is dead while presenting (see `EditorScreen`), and this fit is a
      // presenter's own camera move, so it hands framing to them like a pan does — otherwise the
      // next guided move would snap the camera straight back.
      run: (inner) => {
        inner.ui.setPresentation({ framing: 'manual' });
        void inner.camera.fitView({ padding: fitPadding(0.2), duration: CAMERA_MS.nudge });
      },
    },
    // What things are declared to be is often what is being explained.
    ...classViewCommands(ctx),
    {
      id: 'present-exit',
      title: 'Exit presentation',
      group: 'view',
      keywords: ['stop', 'edit', 'leave'],
      shortcut: `${MOD_SYMBOL} Enter`,
      run: (inner) => inner.editor.setMode('edit'),
    },
  );
  // A presenter who followed a Junction to where the story continues can come back the same way.
  commands.push(...trailCommands(ctx));
  return commands;
}

function stepTitle(ctx: CommandContext, edgeId: string | undefined): string {
  if (!edgeId) return 'Frame';
  const edge = ctx.editor.document.edges.find((entry) => entry.id === edgeId);
  if (!edge) return 'Step';
  const names = new Map(ctx.editor.document.nodes.map((node) => [node.id, node]));
  const from = names.get(edge.source);
  const to = names.get(edge.target);
  const label = edge.label?.trim();
  return `${from ? displayNameFor(from) : '?'} → ${to ? displayNameFor(to) : '?'}${label ? ` · ${label}` : ''}`;
}



/**
 * Open points — what the discussion has not settled yet.
 *
 * Three names for three existing surfaces, like every other entry here: raising a point opens the
 * popover (`canvas/OpenPointPopover.tsx`) in its raise-a-point face, the overview is the panel the
 * status bar's count opens, and Focus is the editor's own Focus mode over the elements that carry a
 * marker. Raising is offered for whatever is selected — one element, or several as one shared point,
 * said as such in the title so nobody is surprised by one marker on each.
 */
/** What a point raised right now would be about: the selection, shapes first, as targets. */
export function openPointTargetsOf(selection: { nodes: readonly string[]; edges: readonly string[] }): OpenPointTarget[] {
  return [
    ...selection.nodes.map((id) => ({ kind: 'node', id }) as const),
    ...selection.edges.map((id) => ({ kind: 'edge', id }) as const),
  ];
}

export function openPointCommands(ctx: CommandContext): Command[] {
  const commands: Command[] = [];
  const { selection, document, mode, focus } = ctx.editor;
  const targets = openPointTargetsOf(selection);
  const anchor = targets[0];
  if (authoringIn(ctx.editor, ctx.ui) && anchor) {
    const subject = anchor.kind === 'node' ? document.nodes.find((node) => node.id === anchor.id) : undefined;
    commands.push({
      id: 'open-point-add',
      title: targets.length === 1 ? 'Add open point…' : `Add open point for ${count(targets.length, 'element')}…`,
      group: 'openPoints',
      keywords: ['tentative', 'awaiting input', 'parked', 'unsettled', 'undecided', 'assumption', 'tbd', 'still open', 'mark'],
      hint: targets.length === 1 ? (subject ? displayNameFor(subject) : 'Connector') : 'One shared point',
      // The key the old capture line had, kept for the same job — say what is still open — and
      // dispatched by `EditorScreen`'s `useKeyboard`, like every other bare key.
      shortcut: 'I',
      run: (inner) => inner.ui.setOpenPointPopover({ anchor, targets, creating: true }),
    });
  }

  if (mode !== 'present') {
    const found = checksOf(fileOf(ctx.editor)).findings.length;
    commands.push({
      id: 'checks',
      title: 'Check this diagram',
      group: 'view',
      keywords: ['checks', 'findings', 'review', 'problems', 'lint', 'validate', 'loop', 'cycle', 'unfinished'],
      hint: found > 0 ? count(found, 'finding') : 'Nothing found',
      run: (inner) => inner.ui.setChecksPanelOpen(true),
    });
  }

  // Connected sources. The one entry a diagram with no source ever shows is the way to connect
  // one, and only while editing; the panel itself is listed once the diagram lists a source.
  const listed = document.sources?.length ?? 0;
  if (authoringIn(ctx.editor, ctx.ui)) {
    commands.push({
      id: 'sources-connect',
      title: 'Connect a source…',
      group: 'canvas',
      keywords: ['repository', 'repo', 'folder', 'discover', 'snapshot', 'compose'],
      hint: 'Read a folder of source',
      run: (inner) => inner.ui.setSourcesPanelOpen(true, 'connect'),
    });
  }
  if (listed > 0 && mode !== 'present') {
    commands.push({
      id: 'sources',
      title: 'Sources',
      group: 'view',
      keywords: ['connected', 'repository', 'repo', 'folder', 'found in source', 'references', 'evidence', 'snapshot'],
      hint: count(listed, 'source'),
      run: (inner) => inner.ui.setSourcesPanelOpen(true),
    });
    // What connected sources read differently, reviewed on the canvas: listed only while something waits.
    const waiting = useLivingStore.getState().pending;
    if (waiting > 0) {
      commands.push({
        id: 'sources-review',
        title: 'Review changes from source',
        group: 'view',
        keywords: ['living', 'changes', 'source', 'review', 'reconcile', 'since you last looked'],
        hint: `${waiting} to review`,
        run: () => void startReview(),
      });
    }
    // What every drawing cites and how it stands in the reading in hand: a view, turned on by the person.
    if (!livingOff()) {
      const lensOn = ctx.ui.sourceLens !== null;
      commands.push({
        id: 'sources-lens',
        title: lensOn ? 'Close the Evidence lens' : 'Evidence lens',
        group: 'view',
        keywords: ['evidence', 'lens', 'cites', 'references', 'matched', 'kept as drawn', 'left out', 'source', 'living'],
        run: () => void (lensOn ? closeEvidenceLens() : openEvidenceLens()),
      });
    }
  }

  const overview = openPointsOverview(fileOf(ctx.editor));
  if (overview.open.length + overview.resolved.length > 0 && mode !== 'present') {
    commands.push({
      id: 'open-points',
      title: 'Open points',
      group: 'openPoints',
      keywords: ['review', 'unresolved', 'still open', 'resume', 'where we left off'],
      hint: overview.open.length > 0 ? `${overview.open.length} open` : 'All resolved',
      run: (inner) => inner.ui.setOpenPointsPanelOpen(true),
    });
  }

  const here = unresolvedTargetsIn(document);
  const marked = here.nodeIds.length + here.edgeIds.length;
  // Leaving it is `focus-exit`'s ("Exit spotlight"): the same state however it was entered, so a
  // second row for it here only listed two names for one action.
  if (marked > 0 && mode !== 'present' && !focus.active) {
    commands.push({
      id: 'open-points-focus',
      title: 'Spotlight open points',
      group: 'openPoints',
      keywords: ['focus', 'dim others', 'unresolved', 'review'],
      hint: count(marked, 'element'),
      run: (inner) => inner.editor.enterFocus(here.nodeIds, here.edgeIds),
    });
  }
  return commands;
}

function flowCommands(ctx: CommandContext): Command[] {
  const { flows } = ctx.editor.document;
  const commands: Command[] = ctx.ui.readOnly ? [] : [{
    id: 'flow-trace', title: 'Trace a flow', group: 'flow', keywords: ['story', 'path', 'steps'],
    run: (inner) => inner.editor.beginFlowTrace(),
  }, ...flows.map((flow): Command => ({
    id: `flow-trace-${flow.id}`, title: `Trace more steps: ${flow.title}`, group: 'flow',
    run: (inner) => inner.editor.beginFlowTrace(flow.id),
  }))];
  // Present walks a selection that makes a story before anything else (`presentation/walk.ts`).
  const selectionWalk = walkOfSelection(ctx.editor.document, ctx.editor.selection);
  // A room with nothing drawn has nothing to present (`presentation/presentable.ts`), so no Present
  // is offered; the Flows panel and New flow below still are, since flows are not presentation.
  const canPresent = presentable(ctx.editor.document);
  if (canPresent && flows.length > 0) {
    commands.push({
      id: 'present',
      title: selectionWalk ? 'Present selection' : 'Start presentation',
      group: 'flow',
      keywords: ['present', 'walkthrough', 'play', 'story', 'meeting'],
      shortcut: `${MOD_SYMBOL} Enter`,
      hint: selectionWalk ? selectionWalk.flow.title : flows.length === 1 ? flows[0]!.title : `${flows.length} flows`,
      run: startPresentation,
    });
    // With flows, Present chooses one of them; the diagram's own order is still a command away.
    commands.push({
      id: 'present-diagram',
      title: 'Present the whole diagram',
      group: 'flow',
      keywords: ['walk', 'walkthrough', 'arrows', 'everything', 'play'],
      hint: 'Following the arrows',
      run: (inner) => inner.onPresent(WALK_OF_DIAGRAM),
    });
    if (flows.length > 1) {
      commands.push({
        id: 'present-flow',
        title: 'Present a flow…',
        group: 'flow',
        keywords: ['walkthrough', 'play'],
        run: presentFlowStage,
      });
    }
  } else if (canPresent) {
    commands.push({
      id: 'present',
      title: selectionWalk ? 'Present selection' : 'Start presentation',
      group: 'flow',
      keywords: ['present', 'walkthrough', 'play'],
      shortcut: `${MOD_SYMBOL} Enter`,
      hint: selectionWalk ? selectionWalk.flow.title : 'Walks the diagram in arrow order',
      run: startPresentation,
    });
  }
  // Choosing which flow the canvas is lit for is drawing, not presenting: offered whenever there are flows.
  if (flows.length > 0) {
    commands.push({
      id: 'switch-flow',
      title: 'Switch flow…',
      group: 'flow',
      keywords: ['lens', 'view', 'select flow', 'whole diagram', 'leave flow'],
      run: (inner) => ({
        prompt: 'Switch flow',
        options: [
          {
            id: 'switch-flow:diagram',
            title: 'Whole diagram',
            hint: inner.editor.selectedFlowId === null ? 'Current' : 'No flow lens',
            run: (deep) => deep.editor.setSelectedFlowId(null),
          },
          ...inner.editor.document.flows.map((flow) => lensOption(inner, flow, (deep, flowId) => deep.editor.setSelectedFlowId(flowId))),
        ],
      }),
    });
  }
  // Not offered once the document holds `LIMITS.maxFlows` — `createFlow` would silently refuse.
  if (flowTotal(ctx) < LIMITS.maxFlows) {
    commands.push({
      id: 'flow-new',
      title: 'New flow',
      group: 'flow',
      keywords: ['create flow', 'story', 'path', 'walkthrough'],
      run: (inner) => {
        newFlow(inner);
      },
    });
  }
  commands.push(
    {
      id: 'flow-manage',
      // `F` toggles the panel, so the row says which way it goes now.
      title: ctx.ui.flowPanelOpen ? 'Hide flows' : 'Show flows',
      group: 'flow',
      keywords: ['manage', 'rename', 'reorder', 'steps', 'panel'],
      shortcut: 'F',
      run: (inner) => inner.ui.setFlowPanelOpen(!inner.ui.flowPanelOpen),
    },
  );
  // A flow is an order somebody gave: it can be drawn as a sequence without guessing at one.
  if (ctx.playback.flows.length > 0) {
    commands.push({
      id: 'flow-to-sequence',
      title: ctx.playback.flows.length === 1 ? 'Draw the flow as a sequence' : 'Draw a flow as a sequence…',
      group: 'flow',
      keywords: ['sequence diagram', 'lifelines', 'convert', 'messages'],
      hint: 'A sequence beside the diagram, still linked to its shapes',
      run: (inner) => {
        const { flows } = inner.playback;
        if (flows.length === 1) return void sequenceActions.createFromFlow(flows[0]!.id);
        return {
          prompt: 'Draw as a sequence',
          options: flows.map((flow) => ({
            id: `flow-to-sequence:${flow.id}`,
            title: flow.title,
            hint: count(flow.steps.length, 'step'),
            run: () => void sequenceActions.createFromFlow(flow.id),
          })),
        };
      },
    });
  }
  return commands;
}

export function viewCommands(ctx: CommandContext): Command[] {
  const commands: Command[] = [
    {
      id: 'toggle-legend',
      title: ctx.ui.legendShown ? 'Hide legend' : 'Show legend',
      group: 'view',
      keywords: ['legend', 'key', 'line styles', 'dashed', 'dotted', 'arrows', 'notation', 'what do the lines mean'],
      hint: ctx.ui.legendShown ? 'On the canvas and in exported images' : 'Name the kinds of line this diagram uses, here and in exported images',
      run: (inner) => inner.ui.setLegendShown(!inner.ui.legendShown),
    },
    ...classViewCommands(ctx),
    {
      id: 'fit',
      title: 'Fit to view',
      group: 'view',
      keywords: ['zoom', 'center', 'all', 'canvas'],
      shortcut: 'Shift 1',
      run: (inner) => void inner.camera.fitView({ padding: fitPadding(0.2), duration: CAMERA_MS.nudge }),
    },
    // The person's own choice to look without editing (`commands/experience.ts`): the viewer, in a
    // window that could edit. Its Edit button is the way back.
    {
      id: 'view-only',
      title: 'View only',
      group: 'view',
      keywords: ['read', 'reader', 'viewer', 'look', 'lock', 'browse', 'no editing'],
      hint: 'Look without editing',
      run: () => setViewOnly(true),
    },
    ...backOutCommands(ctx),
    {
      id: 'zoom-in',
      title: 'Zoom in',
      group: 'view',
      shortcut: `${MOD_SYMBOL} +`,
      run: (inner) => void inner.camera.zoomIn({ duration: CAMERA_MS.zoom }),
    },
    {
      id: 'zoom-out',
      title: 'Zoom out',
      group: 'view',
      shortcut: `${MOD_SYMBOL} −`,
      run: (inner) => void inner.camera.zoomOut({ duration: CAMERA_MS.zoom }),
    },
    {
      id: 'zoom-reset',
      title: 'Zoom to 100%',
      group: 'view',
      keywords: ['actual size', 'reset zoom'],
      shortcut: `${MOD_SYMBOL} 0`,
      run: (inner) => void inner.camera.zoomTo(1, { duration: CAMERA_MS.zoom }),
    },
  ];
  if (ctx.editor.selection.nodes.length > 0) {
    commands.push({
      id: 'fit-selection',
      title: 'Fit selection',
      group: 'view',
      keywords: ['zoom to', 'center on', 'frame'],
      run: (inner) => focusNodes(inner, inner.editor.selection.nodes),
    });
  }
  commands.push(...trailCommands(ctx));
  commands.push(...historyCommands());
  if (ctx.editor.focus.active) {
    commands.push({
      id: 'focus-exit',
      title: 'Exit spotlight',
      group: 'view',
      keywords: ['focus', 'clear', 'unhighlight'],
      shortcut: 'Esc',
      run: (inner) => inner.editor.exitFocus(),
    });
  }
  // Offered once the room has a connector, the way the status bar chip is; the walk itself says
  // so when there turns out to be nothing it can read.
  if (ctx.editor.outage?.active) {
    commands.push({
      id: 'outage-end',
      title: 'Bring it back up',
      group: 'view',
      hint: 'End the outage walk',
      keywords: ['outage', 'failure', 'restore', 'recover', 'clear', 'end', 'what if'],
      shortcut: 'Esc',
      run: (inner) => inner.editor.endOutage(),
    });
  } else if (ctx.editor.mode === 'edit' && ctx.editor.document.edges.length > 0) {
    commands.push({
      id: 'outage-start',
      title: 'Take something down…',
      group: 'view',
      hint: 'What fails, what holds, what is left open',
      keywords: ['outage', 'failure', 'what if', 'down', 'blast radius', 'resilience', 'fails', 'break', 'single point of failure', 'spof', 'dead letter', 'fallback', 'failover', 'standby', 'replica', 'zone'],
      run: (inner) => startOutage(inner.editor),
    });
  }
  commands.push({
    id: 'continuation-toggle',
    title: ctx.ui.continuationsEnabled ? 'Turn off next-shape suggestions' : 'Turn on next-shape suggestions',
    group: 'view',
    keywords: ['suggest', 'suggestion', 'suggestions', 'next-shape', 'ghost', 'next', 'continue', 'continuation', 'intent', 'assist', 'autocomplete'],
    run: (inner) => inner.ui.setContinuationsEnabled(!inner.ui.continuationsEnabled),
  });
  return commands;
}

/**
 * The Export dialog's Copy buttons, named for the palette: the room on screen, in the palette the
 * way it looks on screen, with the whole file inside the image when the dialog's "Editable" default
 * for that format says so. Each is the same `export/clipboard.ts` call the dialog makes — the
 * palette never renders anything of its own — and the toast says whether the clipboard took it or
 * a file was downloaded instead.
 */
function copyExportCommands(): Command[] {
  const announce = (ui: UiStore, what: string) => (result: CopyResult) =>
    ui.notify(result.copied ? `${what} copied.` : `${what} downloaded — ${__DESKTOP__ ? 'the clipboard isn’t available here' : 'this browser can’t copy it to the clipboard'}.`);
  const fail = (ui: UiStore, what: string) => (error: unknown) =>
    ui.notify(error instanceof Error ? `${what} failed: ${error.message}` : `${what} failed.`, 'error');
  const editable = (inner: CommandContext, format: 'svg' | 'png') =>
    readEditableImagePreference(format) ? fileWithLiveViewport(inner.editor) : undefined;
  return [
    {
      id: 'copy-image',
      title: 'Copy as image',
      group: 'canvas',
      keywords: ['png', 'clipboard', 'picture', 'screenshot', 'paste'],
      run: (inner) => {
        void clipboard()
          .then(({ copyImage }) => copyImage(inner.editor.document, { theme: systemTheme(), preset: deviceHand(), deviceStyle: deviceStyle(), classes: dimensionShown(inner.editor, inner.ui.classView), editable: editable(inner, 'png') }))
          .then(announce(inner.ui, 'Image'))
          .catch(fail(inner.ui, 'Copy as image'));
      },
    },
    {
      id: 'copy-svg',
      title: 'Copy as SVG',
      group: 'canvas',
      keywords: ['svg', 'clipboard', 'vector', 'markup', 'readme'],
      run: (inner) => {
        void clipboard()
          .then(({ copySvg }) => copySvg(inner.editor.document, { theme: systemTheme(), preset: deviceHand(), deviceStyle: deviceStyle(), classes: dimensionShown(inner.editor, inner.ui.classView), editable: editable(inner, 'svg') }))
          .then(announce(inner.ui, 'SVG'))
          .catch(fail(inner.ui, 'Copy as SVG'));
      },
    },
  ];
}

/**
 * Lock position and Unlock position (`DraftNode.held`): a locked shape stays exactly where and as
 * big as it is, and everything else in the editor works around it. Offered by what the selection
 * is: lock what is free, unlock what is locked, and both when it is mixed, so one command never
 * flips each shape to the opposite of what it was. In the palette, the shape's menu and a
 * selection's menu alike (`contextMenu.ts`).
 */
export function lockCommands(ctx: CommandContext): Command[] {
  if (ctx.ui.readOnly || ctx.editor.selection.nodes.length === 0) return [];
  const chosen = new Set(ctx.editor.selection.nodes);
  const picked = ctx.editor.document.nodes.filter((node) => chosen.has(node.id));
  const free = picked.filter((node) => !node.held).length;
  const locked = picked.length - free;
  const commands: Command[] = [];
  if (free > 0) {
    commands.push({
      id: 'lock-position',
      title: free > 1 ? 'Lock positions' : 'Lock position',
      group: 'selection',
      keywords: ['pin', 'hold', 'fix', 'keep', 'anchor', 'stay', 'freeze', 'protect', 'arrange', 'layout'],
      hint: 'Stays where it is and as big as it is; you can still edit and connect it',
      run: (inner) => void inner.editor.holdSelection(true),
    });
  }
  if (locked > 0) {
    commands.push({
      id: 'unlock-position',
      title: locked > 1 ? 'Unlock positions' : 'Unlock position',
      group: 'selection',
      keywords: ['unpin', 'release', 'free', 'let go', 'unhold', 'move', 'arrange', 'layout'],
      hint: 'Can be moved, resized and arranged again',
      run: (inner) => void inner.editor.holdSelection(false),
    });
  }
  return commands;
}

export function canvasCommands(ctx: CommandContext): Command[] {
  const commands: Command[] = classNamesCommands(ctx);
  if (ctx.editor.canUndo()) {
    commands.push({
      id: 'undo',
      title: 'Undo',
      group: 'canvas',
      shortcut: `${MOD_SYMBOL} Z`,
      run: (inner) => inner.editor.undo(),
    });
  }
  if (ctx.editor.canRedo()) {
    commands.push({
      id: 'redo',
      title: 'Redo',
      group: 'canvas',
      shortcut: `${MOD_SYMBOL} Shift Z`,
      run: (inner) => inner.editor.redo(),
    });
  }
  // Tidy, Arrange and Find and replace edit the document, which a shared (read-only) diagram
  // refuses — offering them only produced a misleading error.
  const arrangeable = ctx.editor.document.nodes.some((node) => node.type !== 'group' && node.type !== 'note' && node.type !== 'text' && node.type !== 'code');
  // The one cleanup to reach for first. It keeps every shape where it was put, shows what it would
  // change before changing anything, and with shapes selected tidies only their neighbourhood. The
  // specialised commands below stay for someone who wants exactly one of them.
  if (!ctx.ui.readOnly && arrangeable) {
    const scoped = ctx.editor.selection.nodes.length > 0;
    commands.push({
      id: 'tidy',
      title: scoped ? 'Tidy up selection' : 'Tidy up',
      group: 'canvas',
      keywords: ['tidy', 'clean', 'clean up', 'cleanup', 'neaten', 'messy', 'untidy', 'overlap', 'overlapping', 'fix layout', 'straighten', 'untangle', 'preview', 'polish'],
      hint: scoped
        ? 'Preview a gentle cleanup of the selected shapes — nothing else moves'
        : 'Preview a gentle cleanup — shapes stay where you put them',
      run: (inner) => void startTidy(scoped, inner),
    });
  }
  if (!ctx.ui.readOnly && ctx.editor.document.edges.some((edge) => edge.routeMode || edge.waypoints)) {
    commands.push({
      id: 'tidy-connections',
      title: 'Tidy connectors',
      group: 'canvas',
      keywords: ['route', 'routing', 'clean up', 'arrange', 'straighten', 'smart'],
      hint: 'Re-route every connector automatically',
      run: (inner) => inner.editor.tidyConnections(),
    });
  }
  // Diagrams drawn before ends could attach automatically keep their pins; this is the one step that
  // lets every connector in the view follow its shapes.
  if (!ctx.ui.readOnly && ctx.editor.document.edges.some((edge) => edge.sourceAnchor || edge.targetAnchor)) {
    commands.push({
      id: 'auto-attach-all',
      title: 'Auto attach all connectors',
      group: 'canvas',
      keywords: ['anchor', 'attach', 'unpin', 'pins', 'automatic', 'route', 'routing', 'follow', 'sides'],
      hint: 'Let every connector’s ends follow the shapes — one undo step',
      run: (inner) => inner.editor.autoAttachEnds(inner.editor.document.edges.map((edge) => edge.id), 'both'),
    });
  }
  // Only with shapes to move: the layout engine has nothing to do with an empty room, and a
  // command that does nothing is worse than one that is absent.
  if (!ctx.ui.readOnly && ctx.editor.document.edges.length > 0) {
    commands.push({
      id: 'straighten',
      title: 'Straighten connectors',
      group: 'canvas',
      keywords: ['straighten', 'straight lines', 'kinks', 'jogs', 'bends', 'line up', 'align connectors', 'tidy', 'clean up', 'nudge'],
      hint: 'Nudge shapes a few pixels so connectors run straight — one undo step',
      run: (inner) => {
        if (!inner.editor.straighten() && !inner.ui.readOnly) inner.ui.notify('Already straight.');
      },
    });
  }
  commands.push(...lockCommands(ctx));
  // A connector that crosses the whole diagram can be drawn as a portal instead: a short labelled
  // stub at each end. Offered by what the selection is, as a position lock is.
  if (!ctx.ui.readOnly && ctx.editor.selection.edges.length > 0) {
    const chosen = new Set(ctx.editor.selection.edges);
    const picked = ctx.editor.document.edges.filter((edge) => chosen.has(edge.id));
    // A reply line and a sequence message have no stub to become.
    const able = picked.filter((edge) => !edge.hasResponse && !edge.sourceAnchor?.participantId && !edge.targetAnchor?.participantId);
    if (able.some((edge) => !edge.portal)) {
      commands.push({
        id: 'draw-as-portal',
        title: able.length === 1 ? 'Draw as portal' : 'Draw as portals',
        group: 'selection',
        keywords: ['portal', 'off-page', 'jump', 'stub', 'teleport', 'long connector', 'hide line', 'declutter', 'crossing'],
        hint: 'A labelled stub at each end instead of a line across the diagram',
        run: (inner) => void inner.editor.setEdgesPortal(able.map((edge) => edge.id), true),
      });
    }
    if (picked.some((edge) => edge.portal)) {
      commands.push({
        id: 'draw-as-line',
        title: 'Draw as line',
        group: 'selection',
        keywords: ['portal', 'line', 'connector', 'show line', 'restore'],
        hint: 'Draw the whole connector again',
        run: (inner) => void inner.editor.setEdgesPortal(picked.filter((edge) => edge.portal).map((edge) => edge.id), false),
      });
    }
  }
  // Room for one more shape in the middle of a finished diagram, without dragging half of it over
  // by hand: only worth offering once there is something to push.
  if (!ctx.ui.readOnly && ctx.editor.document.nodes.length > 1) {
    commands.push({
      id: 'make-room',
      title: 'Make room',
      group: 'canvas',
      keywords: ['space', 'insert space', 'push', 'spread', 'gap', 'open up', 'close gap', 'shove', 'room'],
      hint: 'Then drag across or down: everything past the pointer moves away, or back',
      run: (inner) => inner.ui.setMakeRoom({ line: null }),
    });
  }
  if (!ctx.ui.readOnly && arrangeable) {
    commands.push({
      id: 'arrange',
      title: 'Arrange diagram',
      group: 'canvas',
      keywords: ['layout', 'auto layout', 'tidy', 'clean up', 'organize', 'rearrange', 'align'],
      hint: 'Preview this view laid out again from scratch, and choose which way it reads',
      run: (inner) => void startArrange({}, inner),
    });
    // Arrange with one thing said: a reading direction kept as asked, or how much room. Each stands
    // a step behind Arrange diagram, which offers all of them in its preview: "arrange" and "layout"
    // lead with the one command, and a variant's own words ("top down", "snug") still find it.
    for (const named of ARRANGE_PRESETS) {
      commands.push({
        id: named.id,
        title: named.title,
        group: 'canvas',
        handicap: ARRANGE_VARIANT_HANDICAP,
        keywords: ['layout', 'auto layout', 'rearrange', ...named.keywords],
        hint: named.hint,
        run: (inner) => void startArrange({ preset: named.preset }, inner),
      });
    }
    // A flow somebody authored is the path a reader follows: laid out in one straight line, the rest
    // hangs off it. Only flows with a connector to follow — a flow of shapes alone has no line to draw.
    const followable = ctx.editor.document.flows.filter((flow) => flow.steps.some((step) => step.edgeId));
    if (followable.length > 0) {
      commands.push({
        id: 'arrange-around-flow',
        title: followable.length === 1 ? `Arrange around “${followable[0]!.title}”` : 'Arrange around a flow…',
        group: 'canvas',
        keywords: ['layout', 'auto layout', 'spine', 'happy path', 'straight', 'follow', 'flow', 'rearrange', 'main path'],
        hint: 'Preview the view with one flow in a straight line and the rest around it',
        run: (inner) => {
          const flows = inner.editor.document.flows.filter((flow) => flow.steps.some((step) => step.edgeId));
          if (flows.length === 1) return void startArrange({ preset: { primaryFlow: flows[0]!.id } }, inner);
          return {
            prompt: 'Arrange around',
            options: flows.map((flow) => ({
              id: `arrange-around-flow:${flow.id}`,
              title: flow.title,
              hint: count(flow.steps.length, 'step'),
              run: () => void startArrange({ preset: { primaryFlow: flow.id } }, inner),
            })),
          };
        },
      });
    }
    commands.push({
      id: 'check-layout',
      title: 'Check layout',
      group: 'canvas',
      keywords: ['check', 'review', 'quality', 'readable', 'legible', 'problems', 'issues', 'lint', 'names', 'captions', 'spacing', 'messy', 'cramped'],
      hint: 'Find names, captions, boundaries and spacing that read badly, and preview the fix',
      run: (inner) => void startCheckLayout(inner),
    });
  }
  if (!ctx.ui.readOnly && ctx.editor.selection.nodes.some((id) => {
    const node = ctx.editor.document.nodes.find((item) => item.id === id);
    return node && ['service', 'database', 'queue', 'actor', 'component', 'group'].includes(node.type);
  })) {
    commands.push({
      id: 'fit-shapes-to-text',
      title: 'Fit shapes to text',
      group: 'selection',
      keywords: ['expand', 'readable', 'resize', 'long names', 'untruncate'],
      hint: 'Expand selected shapes to show their full names — one undo step',
      run: (inner) => inner.editor.fitSelectedLabels(),
    });
  }
  // The colour button is on the popover beside the shape, where nobody who types "colour" is looking.
  if (!ctx.ui.readOnly && ctx.editor.selection.nodes.length + ctx.editor.selection.edges.length > 0) {
    commands.push({
      id: 'recolour',
      title: 'Colour…',
      group: 'selection',
      keywords: ['color', 'change colour', 'recolour', 'recolor', 'accent', 'paint', 'fill', 'tint'],
      run: colourStage,
    });
  }
  if (!ctx.ui.readOnly) commands.push({
    id: 'find-replace',
    title: 'Find and replace…',
    group: 'canvas',
    // Not "text" or "label": those words must keep leading to Add Text (see label-text-semantics).
    keywords: ['search', 'rename', 'replace', 'every room'],
    hint: 'Across every shape, connector, note and flow in the file',
    // ⌘H would be the OS's Hide on a Mac, so the Mac chord is the one editors use for replace.
    shortcut: MOD_SYMBOL === '⌘' ? '⌘ ⌥ F' : `${MOD_SYMBOL} H`,
    run: (inner) => inner.ui.setFindReplaceOpen(true),
  });
  if (ctx.editor.document.nodes.length > 0) {
    commands.push({
      id: 'select-all',
      title: 'Select all',
      group: 'canvas',
      shortcut: `${MOD_SYMBOL} A`,
      // "All" is all that is there: following a telling that builds its picture up, what it has
      // not reached yet is not on screen to be picked (`pickable`).
      run: (inner) =>
        inner.editor.setSelection(
          pickable(buildUpOf(inner.editor), {
            nodes: inner.editor.document.nodes.map((node) => node.id),
            edges: [],
          }),
        ),
    });
  }
  // Always offered — see `pasteAtCommand`'s doc comment: `editor.clipboard` alone can't tell
  // whether the OS clipboard actually holds something pasteable.
  commands.push({
    id: 'paste',
    title: 'Paste',
    group: 'canvas',
    keywords: ['clipboard'],
    shortcut: `${MOD_SYMBOL} V`,
    run: (inner) => {
      void (async () => {
        const held = await requestClipboardRead(inner.ui);
        pasteHeld(held, pointer.known ? pointerFlow() : undefined);
      })();
    },
  });
  commands.push(viewLevelCommand(ctx));
  commands.push(
    {
      id: 'export',
      title: 'Export…',
      group: 'canvas',
      keywords: ['png', 'svg', 'download', 'save', 'share', 'image'],
      // ⌘⇧E leads because it always reaches the page: browser extensions (Claude's, among others)
      // claim a bare ⌘E before Draft Canvas ever sees it. ⌘E still works wherever it gets through.
      shortcut: `${MOD_SYMBOL} Shift E`,
      run: (inner) => inner.ui.setExportOpen(true),
    },
    {
      id: 'use-in-docs',
      title: 'Use in docs…',
      group: 'canvas',
      keywords: ['markdown', 'readme', 'documentation', 'docs', 'embed', 'publish', 'svg', 'adr', 'github'],
      run: (inner) => inner.ui.openExportAt('docs'),
    },
    ...copyExportCommands(),
    {
      id: 'copy-share-link',
      // Named as in the Share menu. It opens the link's options (a passphrase is on by default), so
      // "Copy" promised more than it did; "Share from here…", the same action twice, is gone.
      title: 'Share read-only link…',
      group: 'canvas',
      keywords: ['share', 'link', 'url', 'read only', 'send', 'clipboard', 'passphrase', 'copy share link', 'share from here'],
      hint: 'Read-only snapshot · optional passphrase',
      run: (inner) => inner.ui.requestShareFromHere(),
    },
    // A read-only copy (a share link, a session left behind) is nobody's file: hosting it would let
    // others edit a canvas nobody saves. A view-only collaborator still needs it to see who's here.
    ...(ctx.ui.readOnly && useCollabStore.getState().role === 'off'
      ? []
      : [
          {
            id: 'collaborate',
            title: useCollabStore.getState().role === 'off' ? 'Collaborate…' : 'Live session…',
            group: 'canvas' as const,
            keywords: ['collaborate', 'live', 'invite', 'share', 'together', 'real time', 'multiplayer', 'session', 'people'],
            hint: useCollabStore.getState().role === 'off' ? 'Edit together, live — peer to peer, or through a relay you choose' : 'People, invites and roles',
            run: (inner: CommandContext) => inner.ui.setCollabOpen(true),
          },
        ]),
    {
      id: 'collaboration-settings',
      title: 'Collaboration settings…',
      group: 'canvas',
      keywords: ['relay', 'custom relay', 'byor', 'bring your own relay', 'self-hosted', 'peer to peer', 'collaborate', 'access token'],
      hint: 'How sessions connect, and your relays',
      run: (inner) => inner.ui.setCollabSettingsOpen(true),
    },
    ...(useCollabStore.getState().role === 'off'
      ? [
          {
            id: 'join-session',
            title: 'Join a live session…',
            group: 'canvas' as const,
            keywords: ['join', 'session', 'link', 'invite', 'collaborate', 'live', 'relay'],
            hint: 'Paste a session link you were sent',
            run: (inner: CommandContext) => inner.ui.setJoinLinkOpen(true),
          },
        ]
      : []),
    ...collabCommands(),
    {
      id: 'settings',
      title: 'Canvas settings…',
      group: 'canvas',
      keywords: ['preferences', 'intent continuation', 'suggestions'],
      // The canvas's settings are a page of Appearance, the panel beside the canvas.
      run: (inner) => inner.ui.setStylePanelOpen(true, 'canvas'),
    },
    {
      id: 'appearance',
      title: 'Appearance…',
      group: 'canvas',
      keywords: ['style', 'my style', 'drawing style', 'clean', 'draft', 'sketch', 'colours', 'colors', 'palette', 'line weight', 'corners', 'shadow', 'arrowhead', 'customise', 'customize', 'personalise', 'personalize', 'look'],
      // Beside the canvas, not over it: the diagram is the preview.
      run: (inner) => inner.ui.setStylePanelOpen(true),
    },
    {
      // The one way a diagram's own look changes outside Settings: asked for by name, one undo step.
      id: 'style-apply',
      title: 'Use my style in this diagram',
      group: 'canvas',
      keywords: ['appearance', 'restyle', 'look', 'drawing style', 'theme', 'colours', 'colors', 'apply style'],
      run: (inner) => {
        inner.editor.setDocumentStyle(deviceStyle());
        inner.ui.notify('This diagram is now drawn in your style.');
      },
    },
    {
      id: 'outline',
      title: 'Outline',
      group: 'canvas',
      keywords: ['tree', 'list', 'structure', 'navigate', 'screen reader', 'shapes', 'connectors', 'accessibility'],
      hint: ctx.ui.outlinePanelOpen ? 'Showing' : 'This view as a list',
      shortcut: `${ALT_SYMBOL} O`,
      run: (inner) => inner.ui.setOutlinePanelOpen(!inner.ui.outlinePanelOpen),
    },
    {
      id: 'shortcuts',
      title: 'Keyboard shortcuts',
      group: 'canvas',
      keywords: ['help', 'keys', 'hotkeys'],
      shortcut: '?',
      run: (inner) => inner.ui.setShortcutsOpen(true),
    },
    {
      id: 'open-docs',
      title: 'Open the documentation',
      group: 'canvas',
      keywords: ['help', 'docs', 'how', 'guide', 'manual', 'learn'],
      hint: 'Opens in a new tab',
      run: () => openLink(PRODUCT.links.docs),
    },
    {
      id: 'about',
      title: 'About Draft Canvas',
      group: 'canvas',
      keywords: ['version', 'update', 'info', 'licence', 'license', 'support'],
      run: (inner) => inner.ui.setAboutOpen(true),
    },
    // The two other sections of About, each a press away once it is open; here for whoever asks by name.
    {
      id: 'whats-new',
      title: 'What’s new in Draft Canvas',
      group: 'canvas',
      keywords: ['release', 'changes', 'changelog', 'new', 'version'],
      run: (inner) => inner.ui.setAboutOpen(true, 'whats-new'),
    },
    {
      id: 'release-history',
      title: 'Release history',
      group: 'canvas',
      keywords: ['releases', 'changelog', 'versions', 'previous', 'older'],
      run: (inner) => inner.ui.setAboutOpen(true, 'history'),
    },
  );
  // Draft Canvas Preview on the web: copy diagrams to Stable (`ui/Library/BringToStable.tsx`).
  if (PREVIEW && !__DESKTOP__ && !hostKind()) {
    commands.push({
      id: 'bring-to-stable',
      title: 'Bring diagrams to Stable…',
      group: 'canvas',
      keywords: ['preview', 'stable', 'copy', 'transfer', 'move'],
      hint: 'Copies them to app.draftcanvas.dev',
      run: (inner) => inner.ui.setBringToStableOpen(true),
    });
  }
  return commands;
}


/* ------------------------------------------------------------ selection -- */

const KIND_TITLES: Record<ConnectorKind, string> = {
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

const TYPE_CAPTIONS: Record<DraftNode['type'], string> = {
  text: 'Text',
  note: 'Note',
  code: 'Code',
  service: 'Service',
  database: 'Data Store',
  queue: 'Queue',
  actor: 'Actor',
  component: 'Component',
  group: 'Boundary',
  ellipse: 'Junction',
  sequence: 'Sequence',
  artifact: 'Artifact',
};

function captionFor(node: DraftNode): string {
  return TYPE_CAPTIONS[node.type] ?? node.type;
}

/** Nodes worth offering as a connector endpoint: everything but the node itself and a boundary it
 *  stands in, which an arrow from inside says nothing to. */
function endpointCandidates(ctx: CommandContext, exclude: string[]): DraftNode[] {
  const { nodes } = ctx.editor.document;
  const from = nodes.filter((node) => exclude.includes(node.id));
  return nodes.filter((node) => !exclude.includes(node.id) && !(node.type === 'group' && from.some((other) => holdsTheOther(other, node, nodes))));
}

function nodeOptions(nodes: DraftNode[], prefix: string, run: (node: DraftNode, ctx: CommandContext) => void): CommandOption[] {
  return nodes.map((node) => ({
    id: `${prefix}:${node.id}`,
    title: displayNameFor(node),
    hint: captionFor(node),
    // The shape it is, as the toolbar draws it; a Boundary is the one whose glyph is not its type.
    glyph: node.type === 'group' ? 'boundary' : node.type,
    run: (ctx) => run(node, ctx),
  }));
}

function connectToStage(ctx: CommandContext, source: DraftNode): CommandStage {
  const existing = nodeOptions(endpointCandidates(ctx, [source.id]), 'connect', (target, inner) => {
    const edge = inner.editor.connect(source.id, target.id);
    if (edge) inner.editor.setSelection({ nodes: [], edges: [edge.id] });
  });
  // Not a Junction (nothing to name) and not a Sequence (a connector does not lead to one).
  const fresh: CommandOption[] = DEV_PRESETS.filter((preset) => preset.id !== 'ellipse' && preset.id !== 'sequence' && preset.id !== 'artifact').map((preset) => ({
    id: `connect-new:${preset.id}`,
    title: `New ${preset.label}`,
    glyph: preset.id,
    keywords: PRESET_KEYWORDS[preset.id],
    hint: 'Create and connect',
    run: (inner) => {
      // The options were built when the picker opened. Read the source again now: if it has been
      // deleted since (an undo, another tab, an agent), creating the new shape would leave it an
      // orphan with nothing to connect to — and if it moved, the neighbour belongs by where it is now.
      const live = inner.editor.document.nodes.find((node) => node.id === source.id);
      if (!live) return;
      const size = defaultSizeFor(preset.type);
      // One gesture, one undo step — the same as Quick Connect — not an orphan left behind by ⌘Z.
      inner.editor.beginInteraction(`Add and connect ${preset.label}`);
      try {
        // Beside the source where there is room — a fixed spot to its right could land on a
        // neighbour already there. `createAt` takes the top-left a default 176×68 shape centred on
        // the point would have, so the real-size spot is handed over in that form.
        const spot = placeNewShape(inner.editor.document, createNode({ type: preset.type, ...preset.start, x: 0, y: 0 }), { host: live, middle: live });
        const created = inner.createAt(
          preset,
          { x: spot.x - 88 + size.width / 2, y: spot.y - 34 + size.height / 2 },
          // Only reachable via ⌘K/Shift+F10 on a selected node — never a mouse gesture — so this
          // opens ready to name, same as every other keyboard-driven creation path.
          true,
          { parentId: spot.parentId },
        );
        if (!created) return;
        inner.editor.connect(source.id, created.id);
        inner.editor.setSelection({ nodes: [created.id], edges: [] });
      } finally {
        inner.editor.endInteraction();
      }
    },
  }));
  // A shape with nothing attached yet is the start of a chain, and what comes next is usually a new
  // shape, not one already drawn: leading with "New Service / Data Store / Queue" makes the
  // keyboard-only chain S, ⌘K, Enter, Enter. Once it has connectors, the existing shapes lead again.
  const attached = ctx.editor.document.edges.some((edge) => edge.source === source.id || edge.target === source.id);
  return { prompt: 'Connect to', options: attached ? [...existing, ...fresh] : [...fresh, ...existing] };
}

/**
 * The one way a flow comes into being from a command: created, made the active flow, and handed
 * to the panel to be named right away (`requestFlowRename`) — naming is part of creating, not a
 * separate "manage" errand. Returns the id, or `null` at the flow cap (nothing happens then).
 */
function newFlow(ctx: CommandContext): string | null {
  const flowId = ctx.editor.createFlow();
  if (!flowId) return null;
  ctx.editor.setSelectedFlowId(flowId);
  ctx.ui.setFlowPanelOpen(true);
  ctx.ui.requestFlowRename(flowId);
  return flowId;
}

function startFlowWith(ctx: CommandContext, edge: DraftEdge) {
  const flowId = newFlow(ctx);
  if (!flowId) return;
  ctx.editor.addEdgeToFlow(flowId, edge.id);
  ctx.editor.setSelection({ nodes: [], edges: [edge.id] });
}

function edgeTitle(ctx: CommandContext, edge: DraftEdge): string {
  const nodes = ctx.editor.document.nodes;
  const from = nodes.find((node) => node.id === edge.source);
  const to = nodes.find((node) => node.id === edge.target);
  return `${from ? displayNameFor(from) : '?'} → ${to ? displayNameFor(to) : '?'}`;
}

function bringToFrontCommand(): Command {
  return {
    id: 'bring-to-front',
    title: 'Bring to front',
    group: 'selection',
    keywords: ['raise', 'z-order', 'top'],
    run: (inner) => inner.editor.raise(true),
  };
}

function sendToBackCommand(): Command {
  return {
    id: 'send-to-back',
    title: 'Send to back',
    group: 'selection',
    keywords: ['lower', 'z-order', 'bottom'],
    run: (inner) => inner.editor.lower(true),
  };
}

/** One step at a time, unlike `bringToFrontCommand`/`sendToBackCommand` — the store's `raise`/
 *  `lower` already support both (`toFront`/`toBack` default `false`); no UI surface called the
 *  single-step form until now. */
function bringForwardCommand(): Command {
  return {
    id: 'bring-forward',
    title: 'Bring forward',
    group: 'selection',
    keywords: ['raise', 'z-order'],
    run: (inner) => inner.editor.raise(false),
  };
}

function sendBackwardCommand(): Command {
  return {
    id: 'send-backward',
    title: 'Send backward',
    group: 'selection',
    keywords: ['lower', 'z-order'],
    run: (inner) => inner.editor.lower(false),
  };
}

function copyCommand(): Command {
  return {
    id: 'copy',
    title: 'Copy',
    group: 'selection',
    keywords: ['clipboard'],
    shortcut: `${MOD_SYMBOL} C`,
    run: (inner) => void inner.editor.copySelection(),
  };
}

function cutCommand(): Command {
  return {
    id: 'cut',
    title: 'Cut',
    group: 'selection',
    keywords: ['clipboard', 'remove'],
    shortcut: `${MOD_SYMBOL} X`,
    run: (inner) => void inner.editor.cutSelection(),
  };
}

/** "Attach note"/"Attach code" on a shape's or connector's own menu — creates a brand-new, empty
 *  attachment directly (`attachToNode`/`createAttachment` already existed with zero UI call sites;
 *  every attachment before this was created by dragging an existing standalone Note/Code node onto
 *  a host and folding it in). Opens the new attachment's card immediately, ready to type
 *  (`startEditing`): asking to attach a note is asking to write one, and a card that waited for a
 *  click on its pencil read as the command not working — the guide's "Type, then press Esc" is
 *  true because of it. (Clicking an existing chip still opens read-only first.) The title is
 *  "Attach …", the menu's own wording, so the palette's two note rows are told apart by their verb:
 *  "Attach note" to the selection, "Add Note" for a standalone Note on the canvas. Id is
 *  `attach-*`, not `add-*` — `add-note`/`add-code` are already taken by the "create a standalone
 *  Note/Code node" preset commands, and sharing an id would corrupt `commands/history.ts`'s by-id
 *  "Recent" lookup in the palette (two different commands silently shadowing each other under one
 *  key). */
function addAttachmentCommand(
  host: { hostKind: 'node'; node: DraftNode } | { hostKind: 'edge'; edge: DraftEdge },
  type: AttachableType,
  group: CommandGroup,
): Command {
  const hostId = host.hostKind === 'node' ? host.node.id : host.edge.id;
  return {
    id: `attach-${type}`,
    title: type === 'note' ? 'Attach note' : 'Attach code',
    group,
    keywords: ['add', 'attach', 'context', 'detail'],
    run: (inner) => {
      const attachment = createAttachment({ type });
      if (host.hostKind === 'node') inner.editor.attachToNode(hostId, attachment);
      else inner.editor.attachToEdge(hostId, attachment);
      inner.ui.setOpenAttachmentDetail({ hostKind: host.hostKind, hostId, attachmentId: attachment.id, startEditing: true });
    },
  };
}

/**
 * The keyboard-free, hover-free path to Intent Continuation's current offer for this node — the
 * same accept Tab and a click on the ghost perform. Prefers the offer already on screen (same ids,
 * same placement); otherwise asks the engine directly, so ⌘K still offers it when there was no
 * room to draw a ghost.
 */
function continuationCommandFor(ctx: CommandContext, node: DraftNode): Command | undefined {
  if (!ctx.ui.continuationsEnabled) return undefined;
  const shown = ctx.ui.continuation;
  const offer =
    shown && shown.anchorId === node.id && shown.trigger === 'select'
      ? shown
      : (() => {
          const [first] = continuationsFor(ctx.editor.document, node.id, 'select', {
            dismissed: ctx.ui.continuationDismissals,
            recent: ctx.ui.continuationRecent,
            level: viewLevel(ctx.editor),
          });
          return first ? materialize(ctx.editor.document, first) : undefined;
        })();
  if (!offer) return undefined;
  return {
    id: 'accept-continuation',
    title: offer.actionLabel,
    group: 'selection',
    keywords: ['suggested', 'continue', 'next', 'ghost', offer.label.toLowerCase()],
    hint: 'Suggested',
    shortcut: 'Tab',
    run: (inner) => inner.editor.acceptContinuation(offer),
  };
}

/** A Queue-family node's own shape-native quick actions — Add Consumer, Add DLQ/Remove DLQ, and
 *  (for a Topic) Add Subscriber — computed once here and reused by both the full `nodeCommands`
 *  list and `primaryCommandsFor`'s fast path for the primary popover, so there is exactly one
 *  place that decides what a queue/topic/stream node can do; neither surface can drift from the
 *  other. Caller must already know `node.type === 'queue'`. */
function queueQuickCommands(ctx: CommandContext, node: DraftNode): Command[] {
  const commands: Command[] = [];
  const category = categoryOf(node);
  // Consuming from it is universally valid for a plain Queue, a Stream (its own category since
  // `categoryOf` stopped folding `queueKind: 'stream'` into `queue` — a consumer *reads* a stream,
  // but it is still a consumer) or a DLQ (a re-drive worker reads a dead-letter queue like any
  // other) but not for a Topic: a fan-out subscriber is a different relationship, offered below
  // instead.
  if (category === 'queue' || category === 'stream' || category === 'deadLetter') {
    commands.push({
      id: 'add-consumer',
      title: 'Add consumer',
      group: 'selection',
      keywords: ['worker', 'subscriber', 'consume'],
      primary: true,
      run: (inner) => inner.editor.addConsumer(node.id),
    });
  }
  // A DLQ belongs only to a plain Queue — deliberately the literal `queueKind === 'queue'`, not
  // `categoryOf`, since a Stream never dead-letters itself: it is a retained log, and the consumer
  // that gives up on a record parks it (the `stream-consumer-dead-letter` continuation rule adds
  // that queue from the consumer, not from here). A Topic's failure handling likewise belongs to
  // a subscription/consumer path Draft Canvas doesn't model yet — and never on a node that is
  // itself already a generated DLQ.
  if (node.queueKind === 'queue' && node.deliveryRole !== 'dead-letter') {
    const hasDlq = ctx.editor.document.edges.some((edge) => edge.source === node.id && edge.semantic === 'deadLetters');
    commands.push(
      hasDlq
        ? {
            id: 'remove-dead-letter-queue',
            title: 'Remove DLQ',
            group: 'selection',
            keywords: ['dlq', 'dead letter', 'failure', 'reliability'],
            primary: true,
            run: (inner) => inner.editor.removeDeadLetterQueue(node.id),
          }
        : {
            id: 'add-dead-letter-queue',
            title: 'Add DLQ',
            group: 'selection',
            keywords: ['dlq', 'dead letter', 'failure', 'reliability'],
            primary: true,
            run: (inner) => inner.editor.addDeadLetterQueue(node.id),
          },
    );
  }
  // A Topic's own fan-out companion. Repeatable — a topic fanning out to several queues is
  // normal — so there's no "Remove Subscriber" counterpart; the created queue deletes like any
  // other node.
  if (category === 'topic') {
    commands.push({
      id: 'add-subscriber',
      title: 'Add subscriber',
      group: 'selection',
      keywords: ['queue', 'fan out', 'subscribe'],
      primary: true,
      run: (inner) => inner.editor.addSubscriber(node.id),
    });
  }
  return commands;
}

/** A Service's own shape-native quick actions — "Add Data Store" for a service kind that owns
 *  data, "Add Service" (a routed target) for a Gateway — computed once here and reused by both
 *  `nodeCommands` and `primaryCommandsFor`, the same single-source discipline as
 *  `queueQuickCommands`. An External System and a Scheduler are left alone: the natural
 *  continuation for those isn't a companion this command could name honestly. */
/**
 * "View level" — what this view is showing, said out loud.
 *
 * The one place a level is ever written down by hand, and deliberately a plain choice rather than
 * anything Draft Canvas decides for itself. It matters because a level narrows what gets
 * suggested here (see `src/continuation/`), and nothing should narrow anything on a guess the
 * user never made and cannot see.
 */
function viewLevelCommand(ctx: CommandContext): Command {
  const stored = ctx.editor.document.level;
  const effective = viewLevel(ctx.editor);
  // Clearing a room's own level would hand it the one outside again, so under a known level
  // "nothing in particular" has to be said out loud.
  const inherited = inheritedLevel(fileOf(ctx.editor), ctx.editor.path);
  return {
    id: 'view-level',
    title: 'View level…',
    group: 'canvas',
    keywords: ['c4', 'context', 'container', 'component', 'abstraction', 'altitude', 'zoom level'],
    hint: effective && effective !== 'none' ? LEVEL_LABELS[effective] : 'Not set',
    run: () => ({
      prompt: 'This view shows',
      options: [
        ...(['context', 'container', 'component'] as const).map((level) => ({
          id: `view-level:${level}`,
          title: LEVEL_LABELS[level],
          hint: effective === level ? 'Current' : LEVEL_HINTS[level],
          run: (inner: CommandContext) => inner.editor.setViewLevel(level),
        })),
        {
          id: 'view-level:none',
          title: 'Nothing in particular',
          hint: 'Just a drawing — no suggestions narrowed',
          run: (inner: CommandContext) =>
            inner.editor.setViewLevel(stored === undefined || inherited !== undefined ? 'none' : undefined),
        },
      ],
    }),
  };
}

/**
 * The way back out, one room at a time, plus a direct jump to the canvas itself once you are more
 * than one room deep. Nothing at all at the top, where there is nowhere to go.
 */
function backOutCommands(ctx: CommandContext): Command[] {
  const { path } = ctx.editor;
  if (path.length === 0) return [];
  const parentName = path.length > 1 ? nameOfOwner(ctx, path.slice(0, -1)) : undefined;
  const commands: Command[] = [
    {
      id: 'back-out',
      title: 'Back out',
      group: 'view',
      keywords: ['outside', 'up', 'leave', 'out', 'parent', 'exit inside'],
      hint: parentName ? `Back to ${parentName}` : 'Back to the whole canvas',
      shortcut: `${MOD_SYMBOL} ↑`,
      run: () => void backOut(),
    },
  ];
  if (path.length > 1) {
    commands.push({
      id: 'back-out-all',
      title: 'Back to the whole canvas',
      group: 'view',
      keywords: ['outside', 'top', 'root', 'overview'],
      run: () => void backOut(0),
    });
  }
  return commands;
}

/** Flows across the whole file, since that is what the cap counts. */
function flowTotal(ctx: CommandContext): number {
  return totals(fileOf(ctx.editor)).flows;
}

/** What the shape owning the room at `path` is called — for a hint, so a fallback is fine. */
function nameOfOwner(ctx: CommandContext, path: readonly string[]): string {
  const owner = ownerAt(fileOf(ctx.editor), path);
  return owner ? displayNameFor(owner) : 'the canvas';
}

/**
 * "Look inside" — the way into a shape's own architecture.
 *
 * Deliberately the same wording whether or not there is anything in there yet: stepping into an
 * empty shape writes nothing, so the difference between "has an inside" and "could have one" is
 * something the canvas shows (a shape with contents stands in front of a faint plane), not a
 * different action to choose between.
 */
/** Whether stepping into `node` from where you stand can succeed — not at the deepest a canvas goes. */
function canLookInside(ctx: CommandContext, node: DraftNode): boolean {
  // Detailed in another of its drawings: the way there is open however deep this one sits.
  if (detailElsewhere(ctx, node)) return true;
  if (ctx.editor.path.length >= LIMITS.maxInsideDepth) return false;
  return hasInside(node) || canCreateInside(node);
}

/**
 * A part drawn in several views is taken apart in one of them. From a drawing that holds nothing,
 * the same command goes to the one that does (`editorStore.enterInside`) and says so, rather than
 * offering to start a second inside for the same thing.
 */
function lookInsideCommand(ctx: CommandContext, node: DraftNode): Command {
  const detail = detailElsewhere(ctx, node);
  return {
    id: 'look-inside',
    title: detail ? 'Go to where it’s detailed' : 'Look inside',
    group: 'selection',
    keywords: ['inside', 'internals', 'deeper', 'contains', 'drill down', 'zoom in', 'c4', 'container', 'component', ...(detail ? ['look inside', 'detailed', 'detail'] : [])],
    hint: detail
      ? `What runs inside ${displayNameFor(node)}, drawn ${whereOf(detail.owners)}`
      : hasInside(node)
        ? `What runs inside ${displayNameFor(node)}`
        : `Draw what runs inside ${displayNameFor(node)}`,
    primary: hasInside(node) || detail !== undefined,
    shortcut: `${MOD_SYMBOL} ↓`,
    run: (inner) => void lookInsideFrom(inner, node.id),
  };
}

function serviceQuickCommands(ctx: CommandContext, node: DraftNode, level?: ViewLevel): Command[] {
  const messaging = messagingCommands(ctx, node);
  const commands: Command[] = messaging.filter((command) => command.primary);
  // What a system keeps its data in is true, and a level down from a view that has said it is a
  // system overview — the same reason `SERVICE_NEXT`'s data rows go quiet there. Offering it as
  // the shape's *first* action is the loudest way to pull a picture of a business out of altitude.
  // What brings data in leads to a topic, not to a store of its own.
  if (ownsData(node) && pipelineEnd(node) !== 'source' && level !== 'context') {
    commands.push({
      // Titled for the relationship it draws, never "Add Data Store" — that is the creation
      // command's own title, and an identical title would take the palette's "data store" query
      // away from it whenever a service happens to be selected.
      id: 'add-data-store',
      title: 'Connect Data Store',
      group: 'selection',
      keywords: ['database', 'db', 'storage', 'writes', 'persist'],
      primary: true,
      run: (inner) => inner.editor.addDataStore(node.id),
    });
  }
  if (routesToServices(node)) {
    commands.push({
      id: 'add-routed-service',
      title: 'Route to Service',
      group: 'selection',
      keywords: ['route', 'routes', 'downstream', 'target'],
      primary: true,
      run: (inner) => inner.editor.addRoutedService(node.id),
    });
  }
  return [...commands, ...messaging.filter((command) => !command.primary)];
}

/**
 * A replica, a standby or a peer of what is named: each opens a preview and changes nothing until
 * it is applied (`commands/standIn.ts`). Offered only of what can have one, so a note, a person or
 * a plain Boundary is offered none. The one a kind of shape most often wants is its tile.
 */
function standInCommands(ctx: CommandContext, ids: readonly string[], tile?: StandInAs): Command[] {
  const { document } = ctx.editor;
  const several = ids.length > 1;
  const commands: Command[] = [];
  const offer = (as: StandInAs, title: string, hint: string, keywords: string[]) => {
    if (!canComposeFor(document, ids, as)) return;
    commands.push({
      id: `add-${as}`,
      title: several ? `${title} for each` : title,
      group: 'selection',
      hint,
      keywords,
      ...(tile === as ? { primary: true } : {}),
      run: () => {
        beginStandIn(ids, as);
      },
    });
  };
  offer('replica', 'Add replica', 'A copy it replicates to', ['replica', 'replication', 'read replica', 'copy', 'mirror', 'secondary', 'reader']);
  offer('standby', 'Add standby', 'One that can take over from it', ['standby', 'secondary', 'failover', 'passive', 'backup', 'follower', 'redundant', 'disaster recovery', 'dr', 'zone', 'region']);
  offer('peer', 'Add peer', 'Another that holds the same work', ['peer', 'active-active', 'active active', 'redundant', 'cluster', 'second', 'make redundant']);
  return commands;
}

/** Which shapes stand in for one another, said by hand: for parts already drawn. */
function standingCommands(ctx: CommandContext, ids: readonly string[]): Command[] {
  const nodes = ids.map((id) => ctx.editor.document.nodes.find((node) => node.id === id)).filter((node): node is DraftNode => !!node && isArchitecture(node));
  if (nodes.length === 0 || nodes.length !== ids.length) return [];
  const commands: Command[] = [];
  const sets = new Set(nodes.map((node) => node.standsWith));
  if (nodes.length >= 2 && (sets.size > 1 || sets.has(undefined))) {
    commands.push({
      id: 'stand-together',
      title: 'Stand in for each other',
      group: 'selection',
      hint: 'One set, with no box round it',
      keywords: ['redundant', 'redundancy', 'set', 'replica', 'standby', 'peer', 'cluster', 'failover', 'stands with'],
      run: (inner) => {
        inner.editor.standTogether(ids);
      },
    });
  }
  if (nodes.some((node) => node.standsWith)) {
    commands.push({
      id: 'stand-apart',
      title: 'Stop standing in',
      group: 'selection',
      hint: nodes.length === 1 ? 'Leave its set' : 'Leave their sets',
      keywords: ['redundant', 'set', 'unlink', 'separate', 'standby', 'replica'],
      run: (inner) => {
        inner.editor.standApart(ids);
      },
    });
  }
  return commands;
}

/** A Boundary's own structural action — reused by both `nodeCommands` (single-node selection) and
 *  `primaryCommandsFor`. Multi-selection's own "Ungroup" (`multiCommands`) is a separate command
 *  object, since it acts over the whole selection rather than one specific node. */
function boundaryUngroupCommand(node: DraftNode): Command {
  return {
    id: 'ungroup',
    title: 'Ungroup',
    group: 'selection',
    keywords: ['dissolve boundary', 'remove group'],
    shortcut: `${MOD_SYMBOL} Shift G`,
    // On a collapsed one, opening it comes first.
    ...(isFolded(node) ? {} : { primary: true }),
    run: (inner) => inner.editor.ungroupSelection(),
  };
}

/** The 0-3 shape-native actions worth surfacing in the primary popover for a single selected
 *  node — the same commands `nodeCommands` would include (same ids, same `run`), just computed
 *  directly instead of building the full palette/context-menu list (continuation suggestions,
 *  `connectToStage`, attachments, z-order, …) only to filter it down. Cheap enough to call on
 *  every render; callers should still memoize on the node fields that can change the result
 *  (`type`, `queueKind`, `deliveryRole`, and whether a `deadLetters` edge exists) rather than on
 *  node position, so dragging a node doesn't recompute this every animation frame. */
/**
 * Mark as proposed / Mark as existing, for the shapes and connectors named: each offered while any
 * of them could take it. Only architecture shapes carry the mark (`document/proposed.ts`); one undo
 * step through `editorStore.markProposed`.
 */
function proposedCommands(ctx: CommandContext, ids: { nodes: readonly string[]; edges: readonly string[] }): Command[] {
  // A context built for one question (a test, a preview) may carry no UI: then nothing is read-only.
  if (ctx.ui?.readOnly) return [];
  const { markable, proposed } = proposedStanding(ctx.editor.document, ids);
  if (markable === 0) return [];
  const commands: Command[] = [];
  if (proposed < markable) {
    commands.push({
      id: 'mark-proposed',
      title: 'Mark as proposed',
      group: 'selection',
      keywords: ['proposed', 'proposal', 'planned', 'future', 'to be', 'change', 'sketch', 'new', 'draft', 'not built'],
      hint: 'A change someone proposes, not part of what exists',
      run: (inner) => void inner.editor.markProposed(ids, true),
    });
  }
  if (proposed > 0) {
    commands.push({
      id: 'mark-existing',
      title: 'Mark as existing',
      group: 'selection',
      keywords: ['existing', 'exists', 'built', 'current', 'as is', 'accept', 'unpropose'],
      hint: 'Part of what exists',
      run: (inner) => void inner.editor.markProposed(ids, false),
    });
  }
  return commands;
}

export function primaryCommandsFor(ctx: CommandContext, node: DraftNode): Command[] {
  // Offered first wherever it applies: once a shape has architecture inside it, going in is the
  // likeliest thing anyone wants from it. A shape that merely *could* hold one still gets the
  // action, just after whatever else it offers — nothing about it says "fill me in".
  const inside = canLookInside(ctx, node) ? [lookInsideCommand(ctx, node)] : [];
  if (node.type === 'queue') return [...inside, ...queueQuickCommands(ctx, node)];
  if (node.type === 'service') {
    const quick = serviceQuickCommands(ctx, node, viewLevel(ctx.editor)).filter((command) => command.primary);
    return inside[0]?.primary ? [...inside, ...quick] : [...quick, ...inside];
  }
  // A Data Store's first tile: the copy a store most often gets. Whether it can take over, and where
  // it goes, are chosen in its preview. One known to be a database also has what callers reach it
  // through and what reads its changes. Everything else keeps the tiles it had: a standby or a peer
  // is in the shape's menu and the palette.
  if (node.type === 'database') return [...inside, ...[...standInCommands(ctx, [node.id], 'replica'), ...databaseCommands(ctx, node)].filter((command) => command.primary)];
  // A collapsed one is opened first: what it holds, and what could be added to it, is behind that.
  if (isFolded(node)) return foldCommands(ctx, [node]);
  if (node.type === 'group') return [...insideBoundaryCommands(ctx, node), boundaryUngroupCommand(node)];
  if (node.type === 'sequence') return sequenceQuickCommands(node).filter((command) => command.primary);
  // Where it continues, and the way to give it somewhere to continue.
  if (node.type === 'ellipse') return junctionCommands(ctx, node).filter((command) => command.primary);
  return inside;
}

export function nodeCommands(ctx: CommandContext, node: DraftNode): Command[] {
  const commands: Command[] = [];
  // What a sequence offers, and what the thing selected inside it does, come first: with a message
  // selected, "Delete" in the palette should be that message.
  if (node.type === 'sequence') commands.push(...sequenceCommands(ctx, node));
  const isBoundary = node.type === 'group';
  const suggested = continuationCommandFor(ctx, node);
  if (suggested) commands.push(suggested);
  if (!isBoundary) {
    commands.push({
      id: 'connect-to',
      title: 'Connect to…',
      group: 'selection',
      keywords: ['link', 'edge', 'arrow', 'wire', 'draw connection'],
      hint: displayNameFor(node),
      run: (inner) => connectToStage(inner, node),
    });
  }
  // "Make it yours" from the canvas: the next shape of this type starts like this one. A device
  // preference, so it changes no diagram and is no undo step.
  const start = node.type === 'sequence' ? null : shapeStartFrom(node);
  const typeName = NODE_TYPE_LABELS[node.type];
  // Only when it would change something: a shape exactly as its type starts has nothing to save.
  if (start && JSON.stringify(start) !== JSON.stringify(useStyleStore.getState().starts[node.type] ?? null)) {
    commands.push({
      id: 'save-shape-default',
      title: `Save as my default ${typeName}`,
      group: 'selection',
      keywords: ['default', 'my style', 'always', 'remember', 'new shapes', 'appearance', 'preset'],
      run: (inner) => {
        const was = useStyleStore.getState().starts[node.type] ?? null;
        useStyleStore.getState().setStart(node.type, start);
        inner.ui.notify(`New ${typeName} shapes will start like this one.`, 'info', { label: 'Undo', run: () => useStyleStore.getState().setStart(node.type, was) });
      },
    });
  }
  if (useStyleStore.getState().starts[node.type]) {
    commands.push({
      id: 'reset-shape-default',
      title: `Reset my default ${typeName}`,
      group: 'selection',
      keywords: ['default', 'forget', 'built-in', 'new shapes'],
      run: (inner) => {
        useStyleStore.getState().setStart(node.type, null);
        inner.ui.notify(`New ${typeName} shapes start as they come again.`);
      },
    });
  }
  commands.push(...junctionCommands(ctx, node));
  commands.push({
    id: 'edit-text',
    // A linked Junction's label is its group's: the same words in every place it is drawn.
    title: isBoundary ? 'Edit caption' : node.type === 'ellipse' && node.link ? 'Rename junction' : 'Edit text',
    group: 'selection',
    keywords: ['rename', 'label', 'name'],
    ...(node.type === 'ellipse' && node.link ? { hint: 'Everywhere it is linked' } : {}),
    shortcut: 'Enter',
    run: (inner) => inner.ui.requestEdit(node.id),
  });
  if (node.type === 'text') {
    const currentRole = effectiveTextRole(node);
    commands.push(
      {
        id: 'text-role',
        title: 'Text role…',
        group: 'selection',
        keywords: ['body', 'label', 'heading', 'title', 'technical', 'style', 'hierarchy'],
        hint: TEXT_ROLE_OPTION_LABELS[currentRole],
        run: () => ({
          prompt: 'Text role',
          options: TEXT_ROLES.map((role) => ({
            id: `text-role:${role}`,
            title: TEXT_ROLE_OPTION_LABELS[role],
            hint: role === currentRole ? 'Current' : undefined,
            run: (inner: CommandContext) =>
              inner.editor.updateNodeById(node.id, { textRole: role }, 'Change text role'),
          })),
        }),
      },
      {
        id: 'text-toggle-bold',
        title: node.textBold ? 'Remove bold' : 'Bold',
        group: 'selection',
        keywords: ['emphasis', 'weight', 'strong'],
        shortcut: `${MOD_SYMBOL} B`,
        run: (inner) => inner.editor.updateNodeById(node.id, { textBold: !node.textBold }, 'Toggle bold'),
      },
      {
        id: 'text-toggle-italic',
        title: node.textItalic ? 'Remove italic' : 'Italic',
        group: 'selection',
        keywords: ['emphasis', 'oblique', 'slant'],
        shortcut: `${MOD_SYMBOL} I`,
        run: (inner) => inner.editor.updateNodeById(node.id, { textItalic: !node.textItalic }, 'Toggle italic'),
      },
    );
  }
  const outgoing = ctx.editor.document.edges.filter((edge) => edge.source === node.id);
  if (outgoing.length > 0) {
    commands.push({
      id: 'flow-start-here',
      title: 'Start flow here',
      group: 'selection',
      keywords: ['new flow', 'story', 'walkthrough', 'begin'],
      hint:
        outgoing.length === 1
          ? `${displayNameFor(node)} → ${edgeTitle(ctx, outgoing[0]!).split(' → ')[1]}`
          : `${outgoing.length} outgoing connectors`,
      run: (inner) => {
        if (outgoing.length === 1) {
          startFlowWith(inner, outgoing[0]!);
          return;
        }
        return {
          prompt: 'Start flow with',
          options: outgoing.map((edge) => ({
            id: `flow-start:${edge.id}`,
            title: edgeTitle(inner, edge),
            hint: edge.label?.trim() || undefined,
            run: (deep) => startFlowWith(deep, edge),
          })),
        };
      },
    });
  }
  if (canLookInside(ctx, node)) {
    commands.push(lookInsideCommand(ctx, node));
  }
  // The same thing drawn in another view. A part that is drawn again leads with where else it is;
  // for one that is not, the single way to draw it again waits at the end of the list, so the
  // commands a shape has always had keep the order they had.
  const drawing = drawingCommands(ctx, node);
  const drawnAgain = drawing.some((command) => command.id === WHERE_ELSE);
  if (drawnAgain) commands.push(...drawing);
  const attachmentCount = node.attachments?.length ?? 0;
  if (attachmentCount < LIMITS.maxAttachmentsPerNode) {
    commands.push(
      addAttachmentCommand({ hostKind: 'node', node }, 'note', 'selection'),
      addAttachmentCommand({ hostKind: 'node', node }, 'code', 'selection'),
    );
  }
  if (node.type === 'queue') {
    commands.push(...queueQuickCommands(ctx, node));
    if (categoryOf(node) === 'topic' || categoryOf(node) === 'stream') commands.push(sinkConnectorCommand(node));
  }
  if (node.type === 'service') {
    commands.push(...serviceQuickCommands(ctx, node));
  }
  commands.push(...databaseCommands(ctx, node));
  commands.push(
    {
      id: 'spotlight',
      title: 'Spotlight selection',
      group: 'selection',
      keywords: ['focus', 'highlight', 'dim others'],
      run: (inner) => inner.editor.enterFocus([node.id], []),
    },
    // An outage walk needs something that runs and something connected to it.
    ...(ctx.editor.mode === 'edit' ? takeDownCommands(ctx, node) : []),
    // Where its data comes from and what it feeds: offered once a shape has a connector at all.
    ...(node.type !== 'group' && ctx.editor.document.edges.some((e) => e.source === node.id || e.target === node.id)
      ? [
          {
            id: 'show-lineage',
            title: 'Show lineage',
            group: 'selection' as const,
            keywords: ['upstream', 'downstream', 'where does this come from', 'impact', 'data flow', 'trace'],
            run: (inner: CommandContext) => inner.editor.showLineage(node.id),
          },
        ]
      : []),
    // What is around a part, by any relation where lineage follows data alone; one way at a time;
    // and the flows that pass over it. Only for a part, and only where the drawing has an answer.
    ...exploreCommands(ctx, node),
    {
      id: 'duplicate',
      title: 'Duplicate',
      group: 'selection',
      keywords: ['copy', 'clone'],
      shortcut: `${MOD_SYMBOL} D`,
      run: (inner) => inner.editor.duplicateSelection(),
    },
    copyCommand(),
    cutCommand(),
    bringToFrontCommand(),
    bringForwardCommand(),
    sendBackwardCommand(),
    sendToBackCommand(),
  );
  if (isBoundary) {
    commands.push(...insideBoundaryCommands(ctx, node));
    const descendantIds = descendantsOf(ctx.editor.document, node.id);
    if (descendantIds.length > 0 && !isFolded(node)) {
      const descendantSet = new Set(descendantIds);
      commands.push({
        id: 'select-contents',
        title: 'Select contents',
        group: 'selection',
        keywords: ['children', 'members', 'inside'],
        hint: count(descendantIds.length, 'element'),
        run: (inner) => {
          const edgeIds = inner.editor.document.edges
            .filter((edge) => descendantSet.has(edge.source) && descendantSet.has(edge.target))
            .map((edge) => edge.id);
          inner.editor.setSelection({ nodes: descendantIds, edges: edgeIds });
        },
      });
    }
    commands.push(boundaryUngroupCommand(node));
    // A zone or a region is rarely drawn alone: the next one, empty, the same size and beside it.
    if (node.failureDomain && !isFolded(node)) {
      const word = failureDomainNoun(node.failureDomain);
      commands.push({
        id: 'add-domain-beside',
        title: `Add another ${word}`,
        group: 'selection',
        hint: 'Empty, the same size, beside this one',
        keywords: ['zone', 'region', 'availability zone', 'az', 'data center', 'site', 'failure domain', 'second', 'another', 'multi-region', 'multi-az'],
        run: (inner) => {
          inner.editor.addDomainBeside(node.id);
        },
      });
    }
  }
  // Wrapping one shape is how a boundary is often started, as ⌘G already does.
  const runtime = runtimeCommands(ctx, node);
  // "Put in connector runtime" is that one, said for the shape it is about.
  commands.push(groupCommand(1), ...groupAsCommands(ctx, [node]).filter(({ id }) => runtime.length === 0 || id !== 'group-as-runtime'));
  commands.push(...turnIntoCommands(ctx));
  commands.push(deleteCommand('Delete'));
  const keepingLines = deleteKeepingLinesCommand(ctx);
  if (keepingLines) commands.push(keepingLines);
  if (!drawnAgain) commands.push(...drawing);
  commands.push(...proposedCommands(ctx, { nodes: [node.id], edges: [] }));
  // Where it stands: after what a shape has always had, so none of that has moved.
  commands.push(...containmentCommands(ctx, [node.id]), ...runtime, ...classifyCommands(ctx, [node.id]));
  // What stands in for it, after everything the shape already offered: each opens a preview.
  commands.push(...standInCommands(ctx, [node.id], node.type === 'database' ? 'replica' : undefined), ...standingCommands(ctx, [node.id]));
  return commands;
}

function groupCommand(members: number): Command {
  return {
    id: 'group',
    title: 'Group into boundary',
    group: 'selection',
    keywords: ['boundary', 'system', 'domain', 'container', 'wrap'],
    shortcut: `${MOD_SYMBOL} G`,
    hint: count(members, 'shape'),
    run: () => groupSelected(),
  };
}

/**
 * The same, already the kind that was asked for: found by typing it, and in no menu. Round what that kind
 * usually holds it answers to the looser words for it too. Round anything else it answers to its name
 * alone, and gives way to the shape of that name: with a network selected, "cluster" is one to add in it.
 */
function groupAsCommands(ctx: CommandContext, selected: readonly DraftNode[]): Command[] {
  return GROUP_KINDS.map(({ id, title, keywords, products: _, ...as }) => {
    // A namespace is in a cluster, and holds what one does.
    const made = createNode({ type: 'group', ...as, ...(id === 'namespace' ? { boundaryPreset: 'cluster' as const } : {}), x: 0, y: 0 });
    const usual = selected.every((node) => goesInside(ctx.editor.document, node, made));
    return {
      id: `group-as-${id}`,
      title: `Group as ${title}`,
      group: 'selection' as const,
      glyph: 'boundary' as const,
      keywords: ['group', 'wrap', 'boundary', ...(usual ? keywords : [])],
      ...(usual ? {} : { handicap: CONCEPT_HANDICAP + 1 }),
      run: () => groupSelected(as),
    };
  });
}

function deleteCommand(title: string): Command {
  return {
    id: 'delete',
    title,
    group: 'selection',
    keywords: ['remove', 'trash'],
    shortcut: 'Backspace',
    run: () => deleteSelected(),
  };
}

/**
 * "Turn into Queue" and the rest: one flat command per shape the selection could become, each with
 * its ⇧ + shape-letter key, so the palette finds each by name ("queue") and shows its key. The
 * context menu has one row for them all (`contextMenu.ts`'s `turnIntoRow`), which opens on these.
 * Offered for the types some selected architecture shape isn't already.
 */
export function turnIntoCommands(ctx: CommandContext): Command[] {
  const { document, selection } = ctx.editor;
  const types = new Set(
    selection.nodes.flatMap((id) => {
      const node = document.nodes.find((n) => n.id === id);
      return node && isConvertibleType(node.type) ? [node.type] : [];
    }),
  );
  if (types.size === 0) return [];
  return CONVERTIBLE_TYPES.filter((type) => !(types.size === 1 && types.has(type))).map((type) => {
    const letter = ALL_PRESETS.find((preset) => preset.type === type)?.shortcut;
    return {
      id: `turn-into-${type}`,
      title: `Turn into ${CONVERTIBLE_TYPE_NAMES[type]}`,
      group: 'selection',
      // Not the shape's own name: an exact keyword hit outranks a title, and "data store" must keep
      // finding Add Data Store first. The title already carries it.
      keywords: ['convert', 'change shape', 'change type', 'become', 'swap'],
      ...(letter ? { shortcut: `Shift ${letter}` } : {}),
      run: (inner) => inner.editor.convertSelection(type),
    };
  });
}

/**
 * Deleting shapes out of the middle of a line and joining it back up (`removeAndBridge`). Offered
 * only when some selected shape has a way in and a way out, and none has several of both.
 */
function deleteKeepingLinesCommand(ctx: CommandContext): Command | null {
  const { document, selection } = ctx.editor;
  if (selection.nodes.length === 0) return null;
  const through = selection.nodes.some(
    (id) => document.edges.some((e) => e.target === id && e.source !== id) && document.edges.some((e) => e.source === id && e.target !== id),
  );
  if (!through || bridgeProblems(document, selection.nodes).length > 0) return null;
  return {
    id: 'delete-keep-lines',
    title: 'Delete and join connectors',
    group: 'selection',
    keywords: ['remove', 'bridge', 'reconnect', 'keep line', 'splice out', 'bypass'],
    shortcut: `${ALT_SYMBOL} Backspace`,
    run: () => deleteSelected({ keepLines: true }),
  };
}

/** Whether this connector is currently drawn through a shared routing trunk —
 *  the one situation where "Convert to junction" has something to convert. */
function isBundled(ctx: CommandContext, edge: DraftEdge): boolean {
  return routingPlan(ctx.editor.document.nodes, ctx.editor.document.edges).spineFor(edge.id) !== undefined;
}

/**
 * Pinning and unpinning a connector's ends (see the pin contract in `edges/routing.ts`). A pinned end
 * keeps its side and point however the shapes move; an automatic one faces the other shape. Each
 * applies to every selected connector when this one is among them.
 */
function attachCommands(ctx: CommandContext, edge: DraftEdge): Command[] {
  const ids = ctx.editor.selection.edges.includes(edge.id) ? ctx.editor.selection.edges : [edge.id];
  const keywords = ['anchor', 'attach', 'pin', 'unpin', 'side', 'automatic', 'route', 'routing', 'follow'];
  const commands: Command[] = [];
  if (edge.sourceAnchor && edge.targetAnchor) {
    commands.push({
      id: 'edge-auto-attach',
      title: 'Auto attach both ends',
      group: 'connector',
      keywords,
      hint: 'Let both ends follow the shapes as they move',
      run: (inner) => inner.editor.autoAttachEnds(ids, 'both'),
    });
  }
  if (edge.sourceAnchor) {
    commands.push({
      id: 'edge-auto-attach-start',
      title: 'Auto attach start',
      group: 'connector',
      keywords,
      hint: 'Let the start follow the shapes as they move',
      run: (inner) => inner.editor.autoAttachEnds(ids, 'source'),
    });
  }
  if (edge.targetAnchor) {
    commands.push({
      id: 'edge-auto-attach-end',
      title: 'Auto attach end',
      group: 'connector',
      keywords,
      hint: 'Let the end follow the shapes as they move',
      run: (inner) => inner.editor.autoAttachEnds(ids, 'target'),
    });
  }
  if (!edge.sourceAnchor || !edge.targetAnchor) {
    commands.push({
      id: 'edge-pin-ends',
      title: 'Pin ends here',
      group: 'connector',
      keywords,
      hint: 'Keep the ends exactly where they are drawn now',
      run: (inner) => inner.editor.pinEnds(ids, 'both'),
    });
  }
  return commands;
}

/** "Take this connection down": both ends stay up and nothing travels between them. Offered where
 *  an outage could say something, which is the room having anything that runs at all. */
function cutConnectorCommands(ctx: CommandContext, edge: DraftEdge): Command[] {
  const { document, outage } = ctx.editor;
  if (outage?.cut === edge.id) return [];
  if (!mayTakeDown(document.nodes, edge.source) && !mayTakeDown(document.nodes, edge.target)) return [];
  return [{
    id: 'cut-connector',
    title: 'Take this connection down',
    group: 'selection',
    hint: 'What happens if these two cannot reach each other',
    keywords: ['outage', 'failure', 'what if', 'down', 'partition', 'network', 'unreachable', 'disconnect', 'cut'],
    run: (inner) => inner.editor.cutConnector(edge.id),
  }];
}

export function edgeCommands(ctx: CommandContext, edge: DraftEdge): Command[] {
  const doc = ctx.editor.document;
  const serviceCall = isServiceInteraction(doc, edge);
  const asyncMode = serviceCall ? edge.kind === 'async' : edge.async;
  const semanticTitle = edgeRelationLabel(doc, edge) ?? 'Plain';
  // What this pairing usually means leads the list, in the arrow's own wording; every other
  // relationship follows, so nothing unusual is ever out of reach.
  const sourceNode = doc.nodes.find((n) => n.id === edge.source);
  const targetNode = doc.nodes.find((n) => n.id === edge.target);
  const sourceCategory = sourceNode && categoryOf(sourceNode);
  const targetCategory = targetNode && categoryOf(targetNode);
  const suggested = sourceCategory && targetCategory ? (capabilityFor(sourceCategory, targetCategory)?.relations ?? []) : [];
  const orderedSemantics = [...suggested, ...EDGE_SEMANTICS.filter((semantic) => !suggested.includes(semantic))];
  // `stepIndexOf`, not a primary-`edgeId` scan: a connector that is only an *extra* member of a
  // step is still in that flow, and offering to add it again would be a silent no-op.
  const flowsContaining = ctx.editor.document.flows.filter((flow) => stepIndexOf(flow, edge.id) !== undefined);
  // A flow already at `LIMITS.maxStepsPerFlow` can't take the connector; listing it would switch the
  // lens to a flow that silently didn't change.
  const flowsAvailable = ctx.editor.document.flows.filter(
    (flow) => !flowsContaining.includes(flow) && flow.steps.length < LIMITS.maxStepsPerFlow,
  );
  const canStartFlow = flowTotal(ctx) < LIMITS.maxFlows;
  const commands: Command[] = [
    {
      id: 'edge-semantic',
      title: 'Change relationship…',
      group: 'connector',
      keywords: ['semantic', 'http', 'event', 'reads', 'writes', 'publishes', 'consumes', 'calls', 'implements', 'implemented by', 'compensates', 'compensation', 'saga', 'transforms', 'refine', 'etl', 'meaning', 'type'],
      hint: semanticTitle,
      run: () => ({
        prompt: 'Relationship',
        options: [
          ...orderedSemantics.map((semantic) => ({
            id: `edge-semantic:${semantic}`,
            title: relationLabel(semantic, sourceCategory, targetCategory),
            hint: edge.semantic === semantic ? 'Current' : undefined,
            run: (inner: CommandContext) => inner.editor.setEdgeSemantic(edge.id, semantic),
          })),
          {
            id: 'edge-semantic:none',
            title: 'None',
            hint: edge.semantic ? 'Clear the relationship' : 'Current',
            run: (inner) => inner.editor.setEdgeSemantic(edge.id, undefined),
          },
        ],
      }),
    },
    // A saga's undo for this step: the one second connector between a pair a drag won't draw.
    ...(edge.semantic !== 'compensates' && suggested.includes('compensates')
      ? [
          {
            id: 'edge-add-compensation',
            title: 'Add compensation',
            group: 'connector',
            keywords: ['compensate', 'compensates', 'saga', 'undo', 'rollback', 'release'],
            run: (inner: CommandContext) => { inner.editor.addCompensation(edge.id); },
          } satisfies Command,
        ]
      : []),
    {
      id: 'edge-kind',
      title: 'Change kind…',
      group: 'connector',
      keywords: ['behaviour', 'behavior', 'sync', 'async', 'callback', 'retry', 'failure', 'fallback', 'failover', 'standby', 'reserve', 'conditional', 'line style'],
      hint: edge.kind ? KIND_TITLES[edge.kind] : 'Plain',
      run: () => ({
        prompt: 'Kind',
        options: [
          ...CONNECTOR_KINDS.map((kind) => ({
            id: `edge-kind:${kind}`,
            title: KIND_TITLES[kind],
            hint: edge.kind === kind ? 'Current' : undefined,
            run: (inner: CommandContext) => inner.editor.setEdgeKind(edge.id, kind),
          })),
          {
            id: 'edge-kind:none',
            title: 'None',
            hint: edge.kind ? 'Clear the kind' : 'Current',
            run: (inner) => inner.editor.setEdgeKind(edge.id, undefined),
          },
        ],
      }),
    },
    {
      id: 'edge-async',
      title: asyncMode ? 'Make synchronous' : 'Make asynchronous',
      group: 'connector',
      keywords: serviceCall ? ['async', 'sync', 'interaction', 'mode'] : ['async', 'sync', 'dashed', 'solid', 'toggle'],
      hint: serviceCall ? 'Interaction mode' : edge.async ? 'Solid line' : 'Dashed line',
      run: (inner) => inner.editor.toggleEdgeAsync(edge.id),
    },
    ...(!serviceCall || !asyncMode ? [{
      id: 'edge-response',
      title: edge.hasResponse ? 'Remove reply line' : 'Add reply line',
      group: 'connector' as const,
      keywords: ['response', 'return', 'request response', '200'],
      run: (inner: CommandContext) => inner.editor.setEdgeHasResponse(edge.id, !edge.hasResponse),
    }] : []),
    {
      id: 'edge-route-direct',
      title: edge.routeMode === 'direct' ? 'Use smart routing' : 'Use direct routing',
      group: 'connector',
      keywords: ['route', 'routing', 'bundle', 'trunk', 'straighten', 'manual', 'auto'],
      hint: edge.routeMode === 'direct' ? 'Let the router bundle this again' : 'Route this one on its own',
      run: (inner) => inner.editor.setEdgeRouteMode(edge.id, edge.routeMode === 'direct' ? undefined : 'direct'),
    },
    ...attachCommands(ctx, edge),
    ...(edge.waypoints
      ? [
          {
            id: 'edge-reset-route',
            title: 'Reset route',
            group: 'connector' as const,
            keywords: ['bend', 'bends', 'waypoint', 'smart', 'auto', 'straighten', 'route', 'routing'],
            hint: 'Remove the bends and route it automatically',
            run: (inner: CommandContext) => inner.editor.setEdgeWaypoints(edge.id, undefined),
          },
        ]
      : []),
    {
      id: 'edge-reverse',
      title: 'Reverse direction',
      group: 'connector',
      keywords: ['flip', 'swap', 'invert', 'arrow'],
      hint: edgeTitle(ctx, edge),
      run: (inner) => inner.editor.reverseEdge(edge.id),
    },
    ...destinationCommands(ctx, edge),
    {
      id: 'edge-reconnect-source',
      title: 'Reconnect source…',
      group: 'connector',
      keywords: ['move start', 'from', 'origin', 'retarget'],
      run: (inner) => ({
        prompt: 'Source',
        options: nodeOptions(endpointCandidates(inner, [edge.source, edge.target]).filter((node) => !reconnectProblem(inner.editor.document, edge, 'source', node.id)), 'reconnect-source', (node, deep) =>
          deep.editor.reconnectEdge(edge.id, 'source', node.id, undefined),
        ),
      }),
    },
    {
      id: 'edge-reconnect-target',
      title: 'Reconnect target…',
      group: 'connector',
      keywords: ['move end', 'to', 'destination', 'retarget'],
      run: (inner) => ({
        prompt: 'Target',
        options: nodeOptions(endpointCandidates(inner, [edge.source, edge.target]).filter((node) => !reconnectProblem(inner.editor.document, edge, 'target', node.id)), 'reconnect-target', (node, deep) =>
          deep.editor.reconnectEdge(edge.id, 'target', node.id, undefined),
        ),
      }),
    },
    {
      id: 'edge-add-to-flow',
      title: 'Add to flow…',
      group: 'connector',
      keywords: ['step', 'story', 'walkthrough', 'sequence'],
      hint: flowsContaining.length > 0 ? `In ${flowsContaining.map((flow) => flow.title).join(', ')}` : undefined,
      run: () => ({
        prompt: 'Add to flow',
        options: [
          ...flowsAvailable.map((flow) => ({
            id: `edge-add-to-flow:${flow.id}`,
            title: flow.title,
            hint: count(flow.steps.length, 'step'),
            run: (deep: CommandContext) => {
              deep.editor.addEdgeToFlow(flow.id, edge.id);
              deep.editor.setSelectedFlowId(flow.id);
            },
          })),
          ...(canStartFlow
            ? [
                {
                  id: 'edge-add-to-flow:new',
                  title: 'New flow',
                  hint: 'Starts a flow with this connector',
                  run: (deep: CommandContext) => startFlowWith(deep, edge),
                },
              ]
            : []),
        ],
      }),
    },
    {
      id: 'spotlight',
      title: 'Spotlight selection',
      group: 'connector',
      keywords: ['focus', 'highlight', 'dim others'],
      run: (inner) => inner.editor.enterFocus([], [edge.id]),
    },
    {
      id: 'edit-text',
      title: 'Edit label',
      group: 'connector',
      keywords: ['rename', 'caption', 'name'],
      shortcut: 'Enter',
      run: (inner) => inner.ui.requestEdit(edge.id),
    },
    { ...deleteCommand('Delete connector'), group: 'connector' },
  ];
  if (isBundled(ctx, edge)) {
    commands.push({
      id: 'edge-convert-to-junction',
      title: 'Convert to junction',
      group: 'connector',
      keywords: ['junction', 'branch', 'trunk', 'bundle', 'split', 'explicit'],
      hint: 'Turn this shared route into a real element',
      run: (inner) => inner.editor.convertBundleToJunction(edge.id),
    });
  }
  if ((edge.attachments?.length ?? 0) < LIMITS.maxAttachmentsPerEdge) {
    commands.push(
      addAttachmentCommand({ hostKind: 'edge', edge }, 'note', 'connector'),
      addAttachmentCommand({ hostKind: 'edge', edge }, 'code', 'connector'),
    );
  }
  commands.push(...databaseConnectorCommands(ctx, edge), ...cutConnectorCommands(ctx, edge));
  // Nowhere left to add it: every flow already has it or is full, and no room for a new one.
  if (flowsAvailable.length === 0 && !canStartFlow) return commands.filter((command) => command.id !== 'edge-add-to-flow');
  commands.push(...proposedCommands(ctx, { nodes: [], edges: [edge.id] }));
  return commands;
}

export function multiCommands(ctx: CommandContext): Command[] {
  const { selection, document } = ctx.editor;
  const nodes = document.nodes.filter((node) => selection.nodes.includes(node.id));
  // What group, align and distribute act on: a boundary's selected contents travel with it.
  const outer = outermostSelected(document.nodes, selection.nodes);
  const commands: Command[] = [];
  // One is enough: a boundary and its own contents selected together wrap as the boundary alone.
  if (outer.length >= 1) commands.push(groupCommand(outer.length), ...groupAsCommands(ctx, outer), ...containmentCommands(ctx, outer.map((node) => node.id)));
  // Every one that was picked, a boundary's own contents with it: a classification goes where it is put.
  commands.push(...classifyCommands(ctx, selection.nodes));
  if (nodes.some((node) => node.type === 'group')) {
    commands.push({
      id: 'ungroup',
      title: 'Ungroup',
      group: 'selection',
      keywords: ['dissolve boundary', 'remove group'],
      shortcut: `${MOD_SYMBOL} Shift G`,
      run: (inner) => inner.editor.ungroupSelection(),
    });
  }
  if (outer.length >= 2) {
    const aligns: [string, string, Parameters<CommandContext['editor']['align']>[0]][] = [
      ['align-left', 'Align left', 'left'],
      ['align-right', 'Align right', 'right'],
      ['align-top', 'Align top', 'top'],
      ['align-bottom', 'Align bottom', 'bottom'],
      ['align-center-x', 'Align centres horizontally', 'centerX'],
      ['align-center-y', 'Align centres vertically', 'centerY'],
    ];
    for (const [id, title, edge] of aligns) {
      commands.push({
        id,
        title,
        group: 'selection',
        keywords: ['align', 'line up', 'tidy'],
        run: (inner) => inner.editor.align(edge),
      });
    }
  }
  if (sizeMatchTargets(outer).length >= 2) {
    commands.push(
      {
        id: 'match-width',
        title: 'Same width',
        group: 'selection',
        keywords: ['match size', 'match width', 'equal width', 'same size', 'resize', 'tidy'],
        hint: 'The widest one’s width — one undo step',
        run: (inner) => inner.editor.matchSize('width'),
      },
      {
        id: 'match-height',
        title: 'Same height',
        group: 'selection',
        keywords: ['match size', 'match height', 'equal height', 'same size', 'resize', 'tidy'],
        hint: 'The tallest one’s height — one undo step',
        run: (inner) => inner.editor.matchSize('height'),
      },
    );
  }
  if (outer.length >= 3) {
    commands.push(
      {
        id: 'distribute-x',
        title: 'Distribute horizontally',
        group: 'selection',
        keywords: ['space evenly', 'spread', 'tidy'],
        run: (inner) => inner.editor.distribute('x'),
      },
      {
        id: 'distribute-y',
        title: 'Distribute vertically',
        group: 'selection',
        keywords: ['space evenly', 'spread', 'tidy'],
        run: (inner) => inner.editor.distribute('y'),
      },
    );
  }
  commands.push({
    id: 'spotlight',
    title: 'Spotlight selection',
    group: 'selection',
    keywords: ['focus', 'highlight', 'dim others'],
    hint: selectionCount(selection.nodes.length, selection.edges.length),
    run: (inner) => inner.editor.enterFocus(inner.editor.selection.nodes, inner.editor.selection.edges),
  });
  if (nodes.length > 0) {
    // `duplicateSelection`/`copySelection`/`cutSelection` all no-op on an edges-only selection (an
    // edge has no meaningful standalone duplicate/clipboard identity apart from its endpoints) —
    // gated here to match, rather than showing a command that silently does nothing.
    commands.push(
      {
        id: 'duplicate',
        title: 'Duplicate',
        group: 'selection',
        keywords: ['copy', 'clone'],
        shortcut: `${MOD_SYMBOL} D`,
        run: (inner) => inner.editor.duplicateSelection(),
      },
      copyCommand(),
      cutCommand(),
      bringToFrontCommand(),
      sendToBackCommand(),
      {
        id: 'export-selection',
        title: 'Export selection…',
        group: 'selection',
        keywords: ['png', 'svg', 'image', 'share', 'only'],
        run: (inner) => {
          inner.ui.requestExportSelection(true);
          inner.ui.setExportOpen(true);
        },
      },
    );
  }
  commands.push(...turnIntoCommands(ctx));
  commands.push(deleteCommand('Delete selection'));
  const keepingLines = deleteKeepingLinesCommand(ctx);
  if (keepingLines) commands.push(keepingLines);
  commands.push(...proposedCommands(ctx, { nodes: selection.nodes, edges: selection.edges }));
  return commands;
}

export function arrangeSelectionCommands(ctx: CommandContext): Command[] {
  if (ctx.ui.readOnly || !ctx.editor.selection.nodes.some((id) => {
    const node = ctx.editor.document.nodes.find((item) => item.id === id);
    // A collapsed Boundary is laid out as the one shape it is drawn as: alone, there is nothing to arrange.
    if (isFolded(node)) return ctx.editor.selection.nodes.length > 1;
    if (node?.type === 'group') return descendantsOf(ctx.editor.document, id).some((childId) => {
      const child = ctx.editor.document.nodes.find((item) => item.id === childId);
      return child && !['group', 'note', 'text', 'code'].includes(child.type);
    });
    return node && !['note', 'text', 'code'].includes(node.type);
  })) return [];
  return [{ id: 'arrange-selection', title: 'Arrange selection', group: 'selection', keywords: ['layout', 'tidy'], run: (inner) => void startArrange({ selection: true }, inner) }];
}

/** "Take down" on a shape or a Boundary, and — for a Service drawn with several instances — the
 *  choice between losing one of them and losing them all. */
function takeDownCommands(ctx: CommandContext, node: DraftNode): Command[] {
  const { document, outage } = ctx.editor;
  if (!mayTakeDown(document.nodes, node.id)) return [];
  // A shape with no connectors says nothing by going down, unless it stands in for something.
  if (node.type !== 'group' && !node.standsWith && !document.edges.some((edge) => edge.source === node.id || edge.target === node.id)) return [];
  const keywords = ['outage', 'failure', 'what if', 'down', 'blast radius', 'resilience', 'fails', 'break'];
  const several = node.type === 'service' && (node.replicas ?? 1) >= 2;
  const isDown = outage?.down === node.id;
  const alsoDown = outage?.also.includes(node.id) ?? false;
  const commands: Command[] = [];
  // With something already down, this one can go down beside it: two things lost at once.
  if (outage?.active && outage.down !== null && outage.cut === null && !isDown && !alsoDown) {
    commands.push({
      id: 'take-down-also',
      title: node.type === 'group' ? 'Also take everything inside down' : 'Also take down',
      group: 'selection',
      hint: 'What happens if this fails as well',
      keywords: [...keywords, 'both', 'together', 'as well', 'simultaneous'],
      run: (inner) => inner.editor.alsoTakeDown(node.id),
    });
  }
  if (outage?.active && (isDown || alsoDown) && outage.also.length > 0) {
    commands.push({
      id: 'bring-back-up',
      title: 'Bring back up',
      group: 'selection',
      hint: 'Leave the rest down',
      keywords: [...keywords, 'restore', 'recover', 'up'],
      run: (inner) => inner.editor.bringBack(node.id),
    });
  }
  if (alsoDown) return commands;
  if (!isDown || (several && outage.whole)) {
    commands.push({
      id: 'take-down',
      title: several ? 'Take one instance down' : node.type === 'group' ? 'Take everything inside down' : 'Take down',
      group: 'selection',
      hint: 'What happens if this fails',
      keywords,
      run: (inner) => inner.editor.takeDown(node.id),
    });
  }
  if (several && !(isDown && outage.whole)) {
    commands.push({
      id: 'take-down-all',
      title: `Take all ${node.replicas} instances down`,
      group: 'selection',
      hint: 'What happens if every instance fails',
      keywords,
      run: (inner) => inner.editor.takeDown(node.id, true),
    });
  }
  return commands;
}

function selectionCommands(ctx: CommandContext): Command[] {
  const { nodes, edges } = ctx.editor.selection;
  const { document } = ctx.editor;
  if (nodes.length === 1 && edges.length === 0) {
    const node = document.nodes.find((entry) => entry.id === nodes[0]);
    return node ? [...nodeCommands(ctx, node), ...sequenceFromSelectionCommands(ctx)] : [];
  }
  if (edges.length === 1 && nodes.length === 0) {
    const edge = document.edges.find((entry) => entry.id === edges[0]);
    return edge ? edgeCommands(ctx, edge) : [];
  }
  if (nodes.length + edges.length >= 2) {
    // Several shapes and nothing else: what stands in for them, and whether they stand in for each other.
    const standing = edges.length === 0 ? [...standingCommands(ctx, nodes), ...standInCommands(ctx, nodes)] : [];
    return [...junctionSelectionCommands(ctx), ...standing, ...multiCommands(ctx), ...sequenceFromSelectionCommands(ctx)];
  }
  return [];
}

const STARTER_CATEGORY_GROUP: Record<GalleryCategory, CommandGroup> = {
  architecture: 'starter',
  data: 'data',
  pattern: 'pattern',
  example: 'canvas',
};

/**
 * Starters — one row per starter in the gallery this device has downloaded (`src/gallery/`), under
 * the gallery's own headers: *Architectures*, *Data Architectures* and *Patterns*. Before the person
 * has chosen to load the gallery there are none; "Browse starters…" (`canvasCommands`) offers it.
 *
 * These are not a template browser and deliberately not a separate surface: a starter is a name for
 * `galleryStore.addToCanvas`, exactly as "Add Service" is a name for `addNode`. The row adds only the
 * camera move that puts the result on screen, so ⌘K → "microservices" → Enter is the whole
 * interaction.
 *
 * They never depend on `ctx`, so unlike the selection-driven builders this one takes no argument —
 * a starter applies to any canvas, empty or not. Exported for the same reason `nodeCommands` is:
 * the empty canvas's starter row is a second surface over these identical commands, not a second
 * implementation of them (`ui/Editor/EmptyState.tsx`). The gallery lists every architecture, then
 * every data architecture, then every pattern, which is what keeps the headers contiguous without
 * sorting here.
 */
export function starterCommands(): Command[] {
  const starters = useGalleryStore.getState().snapshot?.starters ?? [];
  return starters
    // The worked example has its own command ("Try an example"), which opens it as its own canvas.
    .filter((starter) => starter.availability === 'ready' && starter.category !== 'example')
    .map((starter) => ({
      id: `starter-${starter.id}`,
      title: starter.name,
      group: STARTER_CATEGORY_GROUP[starter.category],
      keywords: starter.aliases,
      hint: starter.summary,
      // On the web a blank "Untitled diagram" takes the starter's name; elsewhere the name is the file's.
      run: (inner) =>
        void useGalleryStore
          .getState()
          .addToCanvas(starter.id, { title: hostKind() === null ? starter.name : undefined })
          .then((ids) => {
            const added = new Set(ids);
            focusBounds(inner, boundsOf(useEditorStore.getState().document.nodes.filter((node) => added.has(node.id))));
          }),
    }));
}

/**
 * A live session's own commands, offered only while they apply: the owner copies the session link or
 * ends the session; a collaborator leaves, or follows (or stops following) whoever is presenting.
 * Each calls the session's own action (`store/collabBridge.ts`, `store/collabStore.ts`).
 */
function collabCommands(): Command[] {
  const collab = useCollabStore.getState();
  const commands: Command[] = [];
  if (collab.role === 'host') {
    if (collab.sessionLink) {
      const link = collab.sessionLink;
      commands.push({
        id: 'copy-session-link',
        title: 'Copy session link',
        group: 'canvas',
        keywords: ['invite', 'collaborate', 'live', 'share', 'join'],
        hint: 'Anyone who opens it asks to join',
        run: (inner) => {
          // Where the clipboard can't be written (or is missing altogether), the dialog shows the link to copy by hand.
          void copyText(link).then((copied) => (copied ? inner.ui.notify('Session link copied. Anyone who opens it asks to join.') : inner.ui.setCollabOpen(true)));
        },
      });
    }
    commands.push({
      id: 'end-session',
      title: 'End live session',
      group: 'canvas',
      keywords: ['stop', 'collaborate', 'live', 'disconnect'],
      run: (inner) => {
        stopHosting('ended');
        inner.ui.notify('Session ended. The canvas is just yours again.');
      },
    });
  }
  if (collab.role === 'guest' && collab.status !== 'ended') {
    commands.push({
      id: 'leave-session',
      title: 'Leave live session',
      group: 'canvas',
      keywords: ['exit', 'collaborate', 'live', 'disconnect'],
      run: () => leaveSessionKeepingView(),
    });
    if (collab.presenter) {
      commands.push({
        id: 'follow-presenter',
        title: collab.following ? 'Stop following the presenter' : 'Follow the presenter',
        group: 'canvas',
        keywords: ['presentation', 'camera', 'live', 'follow'],
        run: () => setFollowing(!useCollabStore.getState().following),
      });
    }
  }
  return commands;
}

/**
 * The top-level commands a shared (read-only) diagram still offers: looking, moving the camera,
 * presenting, copying out and the app's own panels and dialogs — nothing that writes the document.
 * An allowlist rather than a per-command flag, so a command added later is hidden from a shared
 * diagram until someone decides it is safe there: `editorStore.apply` refuses every change while
 * `uiStore.readOnly` is set, so an edit command offered anyway only does nothing, or says why not.
 * Stage options are not listed: a read-safe command's picker (Present flow…, Switch flow…) is
 * read-safe by construction.
 */
const READ_SAFE_COMMANDS: ReadonlySet<string> = new Set([
  // Presenting and flows, without changing any.
  'present',
  'present-flow',
  'switch-flow',
  'flow-manage',
  // A sequence telling itself is a presentation like any other: nothing is written.
  'seq-present',
  // Open points: the panel and Focus are views; raising or resolving one is not.
  'open-points',
  // What the diagram is connected to and what was read from it: a view. Connecting one is not.
  'sources',
  // A list of what the drawing says, and a way to each part: it changes nothing.
  'checks',
  'open-points-focus',
  // What shapes are declared to be, shown on them: a view. Declaring it is not.
  SHOW_CLASSES,
  'classes-hide',
  // Camera, depth and spotlight — all transient view state.
  'fit',
  'fit-selection',
  'zoom-in',
  'zoom-out',
  'zoom-reset',
  'back-out',
  'back-out-all',
  'look-inside',
  // Following a Junction, and the way back, move the camera and nothing else.
  'junction-follow',
  'junction-back',
  'junction-forward',
  // So does going to where else a part is drawn. Drawing it again, or making it its own thing, does not.
  WHERE_ELSE,
  'spotlight',
  // Lineage lights where a shape's data comes from and goes: a focus, like the spotlight.
  'show-lineage',
  // Questions asked of one part light their answer and change nothing: a focus, or a flow's lens.
  AROUND,
  REACHES,
  REACHED_BY,
  FLOWS,
  'focus-exit',
  'select-all',
  'select-contents',
  // A device preference, not a document setting.
  'continuation-toggle',
  // The person's own styles are theirs on any diagram; the one action that restyles a diagram is not here.
  'appearance',
  // Copying out of the diagram.
  'copy',
  'export',
  'export-selection',
  'copy-image',
  'copy-svg',
  'copy-share-link',
  // The app's own panels and dialogs.
  // Collaborate is how a view-only collaborator sees who is here and leaves; following and leaving
  // change only this copy's own view and session, never the document.
  'collaborate',
  'leave-session',
  'follow-presenter',
  'settings',
  'outline',
  'shortcuts',
  'open-docs',
  'about',
  'whats-new',
  'release-history',
]);

/** Whether `command` leaves the document as it is — what a shared (read-only) diagram may offer. */
export function isReadSafe(command: Pick<Command, 'id'>): boolean {
  return READ_SAFE_COMMANDS.has(command.id);
}

/**
 * A context menu with only its read-safe entries, for a shared diagram: a grid or icon row keeps
 * the items that survive, and separators are re-laid so none leads, trails or doubles up. Empty
 * when nothing runnable survives, so the menu does not open on a header alone.
 */
export function readSafeMenu(entries: ContextMenuEntry[]): ContextMenuEntry[] {
  const kept: ContextMenuEntry[] = [];
  let runnable = false;
  for (const entry of entries) {
    if (entry.type === 'command') {
      if (!isReadSafe(entry.command)) continue;
      kept.push(entry);
    } else if (entry.type === 'grid') {
      const items = entry.items.filter((item) => isReadSafe(item.command));
      if (items.length === 0) continue;
      kept.push({ ...entry, items });
    } else if (entry.type === 'icons') {
      const items = entry.items.filter((item) => isReadSafe(item.command));
      if (items.length === 0) continue;
      kept.push({ ...entry, items });
    } else if (entry.type === 'separator') {
      const last = kept[kept.length - 1];
      if (last && last.type !== 'separator' && last.type !== 'header') kept.push(entry);
      continue;
    } else {
      kept.push(entry);
      continue;
    }
    runnable = true;
  }
  if (kept[kept.length - 1]?.type === 'separator') kept.pop();
  return runnable ? kept : [];
}

/** Every command that applies to `ctx` right now, in display order. */

export function commandsFor(ctx: CommandContext): Command[] {
  if (ctx.ui.flowTrace) return [{ id: 'trace-cancel', title: 'Cancel tracing', group: 'flow', run: (inner) => inner.ui.setFlowTrace(null) }];
  if (ctx.editor.mode === 'present') return presentModeCommands(ctx);
  const commands = editCommands(ctx);
  return ctx.ui.readOnly ? commands.filter(isReadSafe) : commands;
}

function editCommands(ctx: CommandContext): Command[] {
  return [
    ...inkCommands(ctx),
    ...selectionCommands(ctx),
    ...ALL_PRESETS.map(createCommand),
    // The same shapes by the names people call them: "Add Load Balancer", "Add TLS Certificate".
    ...CONCEPT_PRESETS.map((preset) => ({ ...createCommand(preset), handicap: CONCEPT_HANDICAP })),
    ...arrowCommand(ctx),
    ...pencilCommands(ctx),
    { id: 'try-example', title: 'Try an example', group: 'canvas', keywords: ['order', 'processing', 'learn'], run: (inner) => inner.ui.requestExample() },
    { id: 'browse-starters', title: 'Browse starters…', group: 'canvas', keywords: ['starter', 'gallery', 'template', 'example', 'architecture', 'pattern'], hint: 'Ready-made architectures from the starters gallery', run: () => useGalleryStore.getState().openDialog() },
    ...starterCommands(),
    ...flowCommands(ctx),
    ...openPointCommands(ctx),
    ...viewCommands(ctx),
    ...arrangeSelectionCommands(ctx),
    ...canvasCommands(ctx),
  ];
}

/**
 * The Pencil and the sketches it leaves: picking up each of its tools, and what can be done with
 * chosen strokes. Each is the same store action the toolbar, a key or the right-click menu uses.
 */
export function inkCommands(ctx: CommandContext): Command[] {
  if (ctx.ui.readOnly) return [];
  const commands: Command[] = [];
  // `?? []`: the shortcut sheet builds its catalogue from a stand-in context that predates sketches.
  const chosen = ctx.ui.inkSelection ?? [];
  if (chosen.length > 0) {
    commands.push({
      id: 'ink-delete',
      title: chosen.length === 1 ? 'Erase stroke' : 'Erase strokes',
      group: 'selection',
      keywords: ['delete', 'remove', 'sketch', 'ink'],
      // Backspace and Delete erase chosen strokes through `delete`'s own key; one key, one command.
      run: (inner) => inner.editor.deleteSelection(),
    });
  }
  const strokes = inkOf(ctx.editor.document);
  if (strokes.length > 0) {
    commands.push({
      id: 'ink-select-all',
      title: 'Select all sketches',
      group: 'selection',
      keywords: ['ink', 'strokes', 'drawings', 'annotations'],
      run: (inner) => {
        inner.editor.setSelection({ nodes: [], edges: [] });
        inner.ui.setPencil(null);
        inner.ui.setInkSelection(inkOf(inner.editor.document).map((stroke) => stroke.id));
      },
    });
  }
  return commands;
}


/** The Arrow, by the names people look for it under. */
function arrowCommand(ctx: CommandContext): Command[] {
  if (ctx.ui.readOnly || !ctx.editor.document.nodes.some((node) => node.type !== 'group')) return [];
  return [
    {
      id: 'draw-arrow',
      title: 'Draw an arrow',
      group: 'create',
      glyph: ARROW_TOOL.id,
      keywords: [...ARROW_TOOL.keywords],
      hint: ARROW_TOOL.hint,
      run: () => takeArrow(),
    },
  ];
}

/** Picking up each of the Pencil's tools — the toolbar's Pencil and tray, by name. */
export function pencilCommands(ctx: CommandContext): Command[] {
  if (ctx.ui.readOnly) return [];
  const commands: Command[] = [];
  const pick = (tool: PencilTool) => (inner: CommandContext) => inner.ui.setPencil(tool);
  commands.push(
    { id: 'pencil-sketch', title: 'Sketch', group: 'create', glyph: 'pencil', keywords: ['pencil', 'pen', 'draw', 'freehand', 'annotate', 'ink', 'handwriting'], hint: 'Draw freehand over the diagram', shortcut: 'P', run: pick('pen') },
    { id: 'pencil-highlighter', title: 'Highlighter', group: 'create', glyph: 'highlighter', keywords: ['pencil', 'marker', 'highlight', 'emphasis', 'annotate'], shortcut: 'H', run: pick('highlighter') },
    { id: 'pencil-eraser', title: 'Eraser', group: 'create', glyph: 'eraser', keywords: ['pencil', 'erase', 'rubber', 'remove sketch'], shortcut: 'E', run: pick('eraser') },
  );
  return commands;
}

