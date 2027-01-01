import { playbackFlowOf } from '../document/sequenceFlow';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useReactFlow, useReactFlowStoreApi, useViewportStore } from '@xyflow/react';
import { useShallow } from 'zustand/react/shallow';
import { CAMERA_MS, JUMP_MS } from '../camera/moves';
import { landingCamera } from '../canvas/depthCamera';
import { measureDrawn, type DrawnBoxes } from '../canvas/drawnBoxes';
import { headingTo, settle as settleCamera, settled } from '../canvas/liveCamera';
import { betweenRooms, cross } from '../commands/presentation';
import { flowIsPlayable } from '../document/flow';
import { drawnLookup, shownNodes } from '../document/folding';
import type { Bounds } from '../document/geometry';
import type { DraftEdge, DraftFlow, DraftNode, DraftViewport } from '../document/types';
import { clamp } from '../lib/math';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { flowOverviewBounds, roomContentBounds, stepComposition, toldOf } from './composition';
import { composeStep, establishingBox, fitFrame, frameEstablishing, frameManualStep, frameOverview, frameStep } from './framing';
import { establishInsets, narrativeFootprint, PRESENTATION_INSETS, READER_INSETS } from './insets';
import { regionFor } from './narrativePlacement';
import { RESPONSE_PHASE_DELAY_MS } from './responsePhase';
import { motionMs } from '../lib/motion';

import { captionFootprint } from './landing';
import { stagingFor, stagingLocked, type Staging } from './scene';
import { resolveFlowStep, resolveFlowSteps, type FlowPlaybackStep } from './steps';

// Re-exported for the editor's own callers: the resolver itself lives in `steps.ts`, free of React.
export { resolveFlowStep, resolveFlowSteps, type FlowPlaybackStep };

/** Where the presentation is in its telling of a flow — see `FlowPlaybackState.stage`. */
export type PlaybackStage = 'opening' | 'step' | 'closing';

export interface FlowPlaybackController {
  /** The document's *playable* flows (at least one step that resolves) — what the picker, the
   *  palette's "Present flow…" stage and `start()` choose from. An empty flow is never offered. */
  flows: DraftFlow[];
  flow: DraftFlow | null;
  /** 0-based position of `flow` within `flows` — what "Flow 2 of 5" counts — or `-1` for none.
   *  Deliberately an index into the *playable* list: that is the set `nextFlow` can reach, so a
   *  denominator drawn from anywhere else would promise a move that doesn't happen. */
  flowIndex: number;
  steps: FlowPlaybackStep[];
  step: number;
  /** The step being shown — `null` in the opening and closing overviews, where no single step is. */
  current: FlowPlaybackStep | null;
  active: boolean;
  /** The flow being told is a walk — worked out from the diagram, not one the file holds. */
  derived: boolean;
  /** Playback is active but no flow has been chosen yet — show the picker. */
  picking: boolean;
  /**
   * How many steps that went inside a shape are waiting to be come back to (`commands/presentation.ts`):
   * `0` for a flow told in the room presenting began in.
   */
  depth: number;
  /** Inside a shape a step went into, with no flow of that room being told: the room is shown as a whole. */
  wholeRoom: boolean;
  /** The flow a step meant to tell in here and could not — see `FlowPlaybackState.unplayed`. */
  unplayed: { flowId: string; title?: string } | null;
  /** The opening (title and overview, before step 1), a step, or the closing overview after the last. */
  stage: PlaybackStage;
  /** The closing of the last flow: nothing follows, and the strip says so. */
  atEnd: boolean;
  canStart: boolean;
  start: () => void;
  pickFlow: (flowId: string, sequenceNodeId?: string) => void;
  /** Present a walk (`presentation/walk.ts`): a flow the file does not hold, from its opening. */
  startWalk: (walk: DraftFlow) => void;
  stop: () => void;
  /** Forward through the story: opening → step 1 … last step → closing → the next flow's opening. */
  next: () => void;
  /** Back through it: closing → last step … step 1 → opening. The opening is where it stops. */
  previous: () => void;
  goTo: (step: number) => void;
  first: () => void;
  last: () => void;
  /** Back to step 1 from wherever the story is — the closing's "again". */
  replay: () => void;
  /** Pull the camera back to the whole flow, keeping the step. `resumeFraming` returns to it. */
  overview: () => void;
  /**
   * Hand the camera back to the flow after a manual pan or zoom, or an overview. In a room a step
   * went inside, shown as a whole, there is no flow to hand it to: the room is landed again.
   */
  resumeFraming: () => void;
  /**
   * Show the room as a whole, with no flow chosen: what the picker is asked over, and what Present
   * shows when there is nothing to tell. The same establishing view a flow opens on.
   */
  showRoom: () => void;
  /** The next/previous flow in document order, started at its own opening. Never wraps: running
   *  off the end of the last flow is the end of the walkthrough, and silently looping back to the
   *  beginning mid-sentence is the one thing a presenter can't recover from gracefully. */
  nextFlow: () => void;
  previousFlow: () => void;
  /** How much of the diagram the flow is told against (`scene.ts`): the author's where the flow has one. */
  staging: Staging;
  /** The flow's author chose how it is staged (`DraftFlow.buildUp`), so the presenter cannot. */
  stagingLocked: boolean;
  /** The presenter's choice, for this presentation. Does nothing while the author's holds. */
  setStaging: (staging: Staging) => void;
  /** Play the step's own motion once more, where it is: nothing else moves. Only while a step is told. */
  replayStep: () => void;
}

// The insets and card footprints live apart from the hook (`insets.ts`), for whoever frames without
// React; named here as they always were for the editor's own callers.
export { PRESENTATION_INSETS };

/** How long each camera move takes — a slide is quicker than a cut, and an overview settles slowest.
 *  The camera's own named moves (`camera/moves.ts`), shared with every other way it travels. */
const { nudge: NUDGE_MS, cut: CUT_MS, overview: OVERVIEW_MS, resize: RESIZE_MS } = CAMERA_MS;

/**
 * Presentation Mode: walking someone through a flow, one connection at a time.
 *
 * Reads directly from the selected flow's ordered steps — there is no
 * separate presentation model to keep in step with the document, and a step
 * referencing a since-deleted connector simply drops out of `steps`.
 *
 * A flow is told in three kinds of moment (`stage`): the opening frames the whole flow under its
 * title, each step frames one interaction, and the closing returns to the whole path. The camera
 * is directed rather than centred (`framing.ts`): it holds still when the next interaction already
 * reads, slides when it has to, and cuts only when it must — and it never fights a presenter who
 * has taken the camera by hand (`uiStore.presentation.framing`).
 */
export function useFlowPlayback({ reader = false }: { reader?: boolean } = {}): FlowPlaybackController {
  const insets = reader ? READER_INSETS : PRESENTATION_INSETS;
  // Every field but `phase`: the response pulse writes it twice per reply step, and a whole-object
  // subscription re-rendered `EditorScreen` and rebuilt this controller (and the keyboard listener
  // keyed on it) for each write. Nothing here reads `phase`.
  const flowPlayback = useEditorStore(
    useShallow((state) => ({
      active: state.flowPlayback.active,
      flowId: state.flowPlayback.flowId,
      sequenceNodeId: state.flowPlayback.sequenceNodeId,
      walk: state.flowPlayback.walk,
      step: state.flowPlayback.step,
      stage: state.flowPlayback.stage,
      depth: state.flowPlayback.outer?.length ?? 0,
      unplayed: state.flowPlayback.unplayed,
      staging: state.flowPlayback.staging,
      again: state.flowPlayback.again ?? 0,
    })),
  );
  const setFlowPlayback = useEditorStore((state) => state.setFlowPlayback);
  // Only what render needs, never the whole document: this hook lives in `EditorScreen`, and a
  // whole-document subscription re-rendered the entire editor on every commit. Edges and nodes are
  // only watched while a flow is actually being presented; everything else reads `getState()`.
  const flow = useEditorStore((state) =>
    flowPlayback.flowId ? (playbackFlowOf(state.document, flowPlayback.flowId, flowPlayback.sequenceNodeId, flowPlayback.walk) ?? null) : null,
  );
  const edges = useEditorStore((state) => (flow ? state.document.edges : NO_EDGES));
  const nodes = useEditorStore((state) => (flow ? state.document.nodes : NO_NODES));
  // Only flows that would actually show a step. The picker, the palette's "Present flow…"
  // and `start()` all draw from this — an empty flow is never offered, so "Present" never
  // silently does nothing. Compared element-wise, so it keeps its identity until a flow's
  // playability (or the flow itself) actually changes.
  const playableFlows = useEditorStore(
    useShallow((state) => state.document.flows.filter((candidate) => flowIsPlayable(state.document, candidate))),
  );
  const { setViewport, getViewport } = useReactFlow();
  const { optionsStore: storeApi, viewportStore } = useReactFlowStoreApi();
  // Selected separately: returning an object literal from a store selector
  // creates a new identity on every store change and re-renders forever.
  const viewWidth = useViewportStore((state) => state.width);
  const viewHeight = useViewportStore((state) => state.height);

  const steps = useMemo(() => (flow ? resolveFlowSteps(flow, edges, nodes) : []), [edges, nodes, flow]);

  const stage: PlaybackStage = flowPlayback.stage ?? 'step';
  const current = stage === 'step' ? (steps.find((entry) => entry.step === flowPlayback.step) ?? null) : null;

  /**
   * The camera the presentation last asked for, and until when it is still on its way there.
   * React Flow reports the camera mid-flight, so a fast burst of moves judged against the live
   * camera would see one only halfway to the previous frame and skip a reframe it needed. Judging
   * against the intended camera while a move is in flight is what makes rapid stepping converge
   * on the right frame — and a presenter's own gesture (`framing: 'manual'`) always reads the live
   * camera, because by then the intended one is nobody's.
   */
  const intended = useRef<{ camera: DraftViewport; until: number } | null>(null);
  const cameraNow = useCallback((): DraftViewport => {
    const pending = intended.current;
    if (pending && useUiStore.getState().presentation.framing !== 'manual' && performance.now() < pending.until) {
      return pending.camera;
    }
    // A room this presentation has just come into is still being landed: where that move ends is
    // where the camera is (`canvas/liveCamera.ts`), unless a hand has taken it since.
    return useUiStore.getState().presentation.framing === 'manual' ? getViewport() : settled(getViewport());
  }, [getViewport]);
  const moveTo = useCallback(
    (camera: DraftViewport, ms: number, framing: 'guided' | 'overview' = 'guided') => {
      // Never nought: React Flow starts no transition for it, and only a transition replaces one
      // still in flight (`JUMP_MS`). With motion reduced a step cut to at once, while the room's
      // landing or a resize was still on its way, was overtaken by the move it should have ended.
      const duration = Math.max(JUMP_MS, motionMs(ms));
      intended.current = { camera, until: performance.now() + duration + 40 };
      // The same for anything outside the presentation that asks where the camera is: a room left
      // mid-move is remembered as the frame the move was going to (`canvas/liveCamera.ts`).
      headingTo(camera, duration);
      useUiStore.getState().setPresentation({ framing });
      void setViewport(camera, { duration });
    },
    [setViewport],
  );

  /**
   * Where a step's connectors are actually drawn, read from the canvas (`canvas/drawnBoxes.ts`): a
   * bent or bundled route swings outside its endpoints and its label sits wherever that left room,
   * and the frame must include both. With no step, the same for the whole room. Read once per
   * transition, never per frame; absent (no canvas yet, a headless caller) the shapes suffice.
   */
  const drawnFor = useCallback(
    (target?: FlowPlaybackStep): DrawnBoxes | undefined => {
      const root = storeApi.getState().domNode;
      if (!root) return undefined;
      return measureDrawn(root, viewportStore.getState().transform, target?.edges.map((edge) => edge.id));
    },
    [storeApi, viewportStore],
  );
  /** One step's composition, with what the canvas has drawn of it. */
  const composeFor = useCallback(
    (target: FlowPlaybackStep, nodes: readonly DraftNode[]) => {
      const drawn = drawnFor(target);
      return stepComposition(target, drawnLookup(nodes), drawn?.routes, drawn?.labels);
    },
    [drawnFor],
  );
  /** One step's parts, as drawn: what its words keep off (`toldOf`). */
  const toldFor = useCallback(
    (target: FlowPlaybackStep, nodes: readonly DraftNode[]) => {
      const drawn = drawnFor(target);
      return toldOf(target, drawnLookup(nodes), drawn?.paths, drawn?.labels);
    },
    [drawnFor],
  );

  /**
   * The composition of the step after `target`, for a camera that looks one step ahead
   * (`frameStep`). Nothing where the next move is not the camera's to anticipate: the last step, a
   * step that goes inside a shape (the next press changes rooms), and a next step that brings a
   * picture of its own (a scene, a `frame`, a `viewport`). And nothing for a step resolved by hand
   * while the list lags a render behind (`pickFlow`): its neighbour there is another flow's.
   */
  const aheadOf = useCallback(
    (target: FlowPlaybackStep, nodes: readonly DraftNode[]): Bounds | null => {
      if (target.enter || steps[target.step - 1] !== target) return null;
      const following = steps[target.step];
      if (!following || following.scene || following.frame || following.viewport) return null;
      return composeFor(following, nodes)?.bounds ?? null;
    },
    [composeFor, steps],
  );

  /** Everything drawn in the room on screen: its shapes, and its connectors' routes and words. */
  const roomBounds = useCallback(
    (nodes: readonly DraftNode[]) => {
      const drawn = drawnFor();
      return roomContentBounds(nodes, drawn ? [...drawn.routes.values(), ...[...drawn.labels.values()].flat()] : undefined);
    },
    [drawnFor],
  );

  /**
   * Frame one step: hold, slide or cut (`frameStep`), and seat its words in the part of the picture
   * it leaves clear (`regionFor`).
   *
   * `settle` is the move out of an overview: the opening composed the flow over its title, and as
   * the title leaves, the whole picture settles into the room it took when the step still reads
   * there: one calm move that says "now we are in it". A step that needs its own frame gets it as
   * usual. The words start afresh then too: where a title sat says nothing about where a step's go.
   */
  const frameStepFor = useCallback(
    (target: FlowPlaybackStep, { resize = false, settle = false, fresh = false } = {}) => {
      const ui = useUiStore.getState();
      // A step with a picture of its own shows that picture, fitted to this window and clear of
      // its caption (`fitFrame`): what its author framed, on whatever screen it is told.
      if (target.frame) {
        const pane = { width: viewWidth, height: viewHeight };
        if (pane.width <= 0 || pane.height <= 0) return;
        const lit = composeFor(target, useEditorStore.getState().document.nodes);
        moveTo(fitFrame(target.frame, pane, insets, captionFootprint(target)), resize ? RESIZE_MS : CUT_MS);
        // The frame was fitted above the row its words take: they sit in it.
        ui.setPresentation({ focus: lit?.bounds ?? null, narrative: 'bottom-left', told: null });
        return;
      }
      // An explicit per-step viewport is shown verbatim — no bounds, no fit.
      if (target.viewport) {
        moveTo(target.viewport, resize ? RESIZE_MS : CUT_MS);
        ui.setPresentation({ focus: null, narrative: 'bottom-left', told: null });
        return;
      }
      const { document } = useEditorStore.getState();
      const composed = composeFor(target, document.nodes);
      const view = { width: viewWidth, height: viewHeight };
      // A camera the presenter took by hand moves only for a step that left the screen; anything
      // else just reseats the caption (`frameManualStep`), so Re-centre stays on offer.
      const manual = ui.presentation.framing === 'manual' && !fresh;
      if (!composed) {
        // Words with nothing lit, or an outage of its own: the room as it stands, as at an opening.
        const room = roomBounds(document.nodes);
        if (room && !manual && view.width > 0 && view.height > 0) moveTo(frameEstablishing(room, view, reader ? insets : establishInsets(view)), resize ? RESIZE_MS : CUT_MS);
        ui.setPresentation({ focus: null, narrative: 'bottom-left', told: null });
        return;
      }
      // A camera in the presenter's hand is not composed for what comes next: it moves only when
      // it must, to this step and no further.
      let frame = manual
        ? frameManualStep(composed.bounds, cameraNow(), view, insets)
        : frameStep(composed.bounds, cameraNow(), view, insets, aheadOf(target, document.nodes));
      // Re-centre promised a frame, not a verdict: compose the step afresh even if the camera the
      // presenter left would have done.
      if (fresh && view.width > 0 && view.height > 0) frame = { camera: composeStep(composed.bounds, view, insets), kind: 'fit' };
      // Settling out of the opening is a guided move; a hand on the camera keeps it.
      if (settle && !manual && flow && view.width > 0 && view.height > 0) {
        const whole = flowOverviewBounds(document.nodes, document.edges, flow);
        const centred = whole ? frameOverview(whole, view, insets) : null;
        if (centred && frameStep(composed.bounds, centred, view, insets).kind === 'stay') {
          frame = { camera: centred, kind: 'fit' };
        }
      }
      if (frame.kind !== 'stay') moveTo(frame.camera, resize ? RESIZE_MS : frame.kind === 'nudge' ? NUDGE_MS : CUT_MS);
      else if (ui.presentation.framing === 'overview') ui.setPresentation({ framing: 'guided' });
      const told = toldFor(target, document.nodes);
      // Against the camera the step is shown under, which is where this move ends. The place held
      // for the step before is kept while it still reads, so the words do not hop about.
      const narrative = regionFor(told, frame.camera, view, insets, narrativeFootprint(view, target.scene), settle ? null : ui.presentation.narrative);
      ui.setPresentation({ focus: composed.bounds, told, narrative });
    },
    [aheadOf, cameraNow, composeFor, flow, insets, moveTo, reader, roomBounds, toldFor, viewHeight, viewWidth],
  );

  /**
   * Frame the whole flow. `guided` is the establishing view, for the opening and the closing: the
   * room the flow is told in when that still reads, else the flow's own path (`establishingBox`),
   * in the middle of the window. `overview` is the Overview action, a step kept: the flow's path
   * alone, since the question it answers is where in the story this step is. The step kept is
   * `kept`: its words stay on screen, so they are seated again for the camera the overview ends at.
   */
  const frameFlow = useCallback(
    (target: DraftFlow, framing: 'guided' | 'overview', ms: number = OVERVIEW_MS, kept?: FlowPlaybackStep | null) => {
      const { document } = useEditorStore.getState();
      const path = flowOverviewBounds(document.nodes, document.edges, target);
      const ui = useUiStore.getState();
      if (!path || viewWidth === 0 || viewHeight === 0) {
        ui.setPresentation({ focus: path, framing });
        return;
      }
      const view = { width: viewWidth, height: viewHeight };
      if (framing === 'overview') {
        // A step kept shows no card, so the whole safe area is the picture.
        const camera = frameOverview(path, view, insets);
        moveTo(camera, ms, framing);
        if (!kept) {
          ui.setPresentation({ focus: path });
          return;
        }
        // Its words are still on screen: seated against where the step is under this camera, as
        // `frameStepFor` seats them under its own. Left where the step's camera had them, they sat
        // over the step once the overview had moved it there.
        const told = toldFor(kept, document.nodes);
        const narrative = regionFor(told, camera, view, insets, narrativeFootprint(view, kept.scene), ui.presentation.narrative);
        ui.setPresentation({ focus: path, told, narrative });
        return;
      }
      // The reader has no title to leave a band for; the editor's sits under the picture.
      const around = reader ? insets : establishInsets(view);
      const bounds = establishingBox(roomBounds(document.nodes), path, view, around) ?? path;
      moveTo(frameEstablishing(bounds, view, around), ms, framing);
      ui.setPresentation({ focus: bounds, narrative: 'bottom-left', told: null });
    },
    [insets, moveTo, reader, roomBounds, toldFor, viewHeight, viewWidth],
  );

  const showRoom = useCallback(
    (ms: number = NUDGE_MS) => {
      if (betweenRooms()) return;
      if (viewWidth === 0 || viewHeight === 0) return;
      const bounds = roomBounds(useEditorStore.getState().document.nodes);
      // An empty room has nothing to fit, and a fit asked of one springs onto the first shape placed.
      if (!bounds) return;
      moveTo(frameEstablishing(bounds, { width: viewWidth, height: viewHeight }, insets), ms);
    },
    [insets, moveTo, roomBounds, viewHeight, viewWidth],
  );

  // Between rooms (a step went inside a shape, or the telling is on its way back out) the camera is
  // the landing's, and the room on screen is on its way out. Everything below that moves the camera
  // or changes what is told asks `betweenRooms` first and drops the press: stepping and jumping,
  // another flow (the picker, ⇧←/⇧→, the palette), Overview and Re-centre. Dropped, not kept for
  // when the room has landed: it was aimed at a step or a flow of the room being left. Only Next
  // and Previous used to ask, and any of the others flew the camera against the landing.
  const goTo = useCallback(
    (target: number) => {
      if (betweenRooms()) return;
      if (steps.length === 0) return;
      const clamped = clamp(target, 1, steps.length);
      const settle = useEditorStore.getState().flowPlayback.stage !== undefined;
      setFlowPlayback({ step: clamped, stage: undefined });
      const landed = steps.find((entry) => entry.step === clamped);
      if (landed) frameStepFor(landed, { settle });
    },
    [frameStepFor, setFlowPlayback, steps],
  );

  const pickFlow = useCallback(
    (flowId: string, sequenceNodeId?: string) => {
      if (betweenRooms()) return;
      const { document } = useEditorStore.getState();
      const chosen = playbackFlowOf(document, flowId, sequenceNodeId);
      if (!chosen || !flowIsPlayable(document, chosen)) return;
      // Switching to or from a named variant (e.g. a failure path) lands on the step sharing the
      // connector being left, rather than always resetting to the first step — matched by the two
      // flows actually sharing a connector, never by index: nothing says step 3 of one flow is the
      // same moment as step 3 of another. Any other switch (including between two unrelated flows)
      // opens the destination: its title over the whole path, with the story a keypress away.
      const isVariantSwitch = sequenceNodeId === undefined && flowPlayback.sequenceNodeId === undefined && flow !== null && (chosen.variantOf === flow.id || flow.variantOf === chosen.id);
      const leavingEdgeId = current?.edge?.id;
      const matchedIndex = isVariantSwitch && leavingEdgeId ? chosen.steps.findIndex((entry) => entry.edgeId === leavingEdgeId) : -1;
      // Canvas step badges follow whichever flow is being presented — a flow the file holds, that is:
      // a sequence telling itself is not one of them, and the lens has nothing to show for it.
      if (sequenceNodeId === undefined) useEditorStore.getState().setSelectedFlowId(flowId);
      if (matchedIndex < 0) {
        setFlowPlayback({ active: true, flowId, sequenceNodeId, walk: undefined, step: 0, stage: 'opening', unplayed: undefined });
        frameFlow(chosen, 'guided');
        return;
      }
      // `steps` lags one render behind the store update, so the matched step is resolved by hand
      // — as the step number it will have once dangling steps ahead of it have dropped out.
      const edgesById = new Map(document.edges.map((e) => [e.id, e]));
      const nodesById = new Map(document.nodes.map((n) => [n.id, n]));
      let position = 0;
      let landed: FlowPlaybackStep | null = null;
      for (const [index, stepEntry] of chosen.steps.entries()) {
        const resolved = resolveFlowStep(stepEntry, index, position + 1, edgesById, nodesById);
        if (!resolved) continue;
        position += 1;
        if (index === matchedIndex) {
          landed = resolved;
          break;
        }
      }
      if (!landed) {
        setFlowPlayback({ active: true, flowId, sequenceNodeId, walk: undefined, step: 0, stage: 'opening' });
        frameFlow(chosen, 'guided');
        return;
      }
      setFlowPlayback({ active: true, flowId, sequenceNodeId, walk: undefined, step: landed.step, stage: undefined });
      frameStepFor(landed);
    },
    [current, flow, flowPlayback.sequenceNodeId, frameFlow, frameStepFor, setFlowPlayback],
  );

  const start = useCallback(() => {
    if (playableFlows.length === 0) return;
    // The active flow is what the user has been building and looking at — present that. Only
    // without one (or with an empty one) fall back to the single playable flow, then the picker.
    const active = useEditorStore.getState().selectedFlowId;
    const preferred = playableFlows.find((candidate) => candidate.id === active) ?? (playableFlows.length === 1 ? playableFlows[0] : undefined);
    if (preferred) {
      pickFlow(preferred.id);
      return;
    }
    setFlowPlayback({ active: true, flowId: null, sequenceNodeId: undefined, walk: undefined, step: 0, stage: undefined });
  }, [playableFlows, pickFlow, setFlowPlayback]);

  const startWalk = useCallback(
    (walk: DraftFlow) => {
      // Not the lens: step badges belong to flows the file holds, and a walk is not one yet.
      setFlowPlayback({ active: true, flowId: walk.id, sequenceNodeId: undefined, walk, step: 0, stage: 'opening' });
      frameFlow(walk, 'guided');
    },
    [frameFlow, setFlowPlayback],
  );

  const stop = useCallback(() => {
    intended.current = null;
    // A move still in flight is nobody's now: whatever reads the camera next (the editor's own
    // camera coming back, a room remembered) reads where it is, not where a step was taking it.
    settleCamera();
    useUiStore.getState().resetPresentation();
    setFlowPlayback({ active: false, flowId: null, sequenceNodeId: undefined, walk: undefined, step: 0, stage: undefined });
  }, [setFlowPlayback]);

  const flowIndex = flow && flowPlayback.sequenceNodeId === undefined ? playableFlows.findIndex((candidate) => candidate.id === flow.id) : -1;
  const upcoming = flowIndex >= 0 ? playableFlows[flowIndex + 1] : undefined;

  // Moving between flows is `pickFlow` and nothing else: the destination opens with its own
  // framing, which is also what resets the request/response phase and lets go of any reveal the
  // presenter left open on the flow being left behind.
  const goToFlow = useCallback(
    (delta: -1 | 1) => {
      // In the picker there is no "current" flow to move from, and the whole list is already on
      // screen — stepping off it sideways would just pick one at random.
      if (flowIndex === -1) return;
      const destination = playableFlows[flowIndex + delta];
      if (!destination) return;
      pickFlow(destination.id);
    },
    [flowIndex, playableFlows, pickFlow],
  );
  const nextFlow = useCallback(() => goToFlow(1), [goToFlow]);
  const previousFlow = useCallback(() => goToFlow(-1), [goToFlow]);

  const close = useCallback(() => {
    if (!flow) return;
    setFlowPlayback({ stage: 'closing' });
    frameFlow(flow, 'guided');
  }, [flow, frameFlow, setFlowPlayback]);

  const open = useCallback(() => {
    if (!flow) return;
    setFlowPlayback({ step: 0, stage: 'opening' });
    frameFlow(flow, 'guided');
  }, [flow, frameFlow, setFlowPlayback]);

  // Stepping on or back across a room (a step that goes inside a shape, and the way back out of
  // it) is decided and made in `commands/presentation.ts`; everything else is a step within the flow.
  const next = useCallback(() => {
    if (betweenRooms()) return;
    if (!reader && cross('next')) return;
    if (stage === 'opening') goTo(1);
    else if (stage === 'closing') nextFlow();
    else if (flowPlayback.step >= steps.length) close();
    else goTo(flowPlayback.step + 1);
  }, [close, flowPlayback.step, goTo, nextFlow, reader, stage, steps.length]);

  const previous = useCallback(() => {
    if (betweenRooms()) return;
    if (!reader && cross('previous')) return;
    if (stage === 'closing') goTo(steps.length);
    else if (stage === 'opening') return;
    else if (flowPlayback.step <= 1) open();
    else goTo(flowPlayback.step - 1);
  }, [flowPlayback.step, goTo, open, reader, stage, steps.length]);

  const first = useCallback(() => goTo(1), [goTo]);
  const last = useCallback(() => goTo(steps.length), [goTo, steps.length]);
  const replay = first;

  const locked = stagingLocked(flow ?? undefined);
  const staging = stagingFor(flow ?? undefined, flowPlayback);
  const setStaging = useCallback(
    (next: Staging) => {
      // The author's choice stands: nothing is written that would not be read.
      if (locked) return;
      setFlowPlayback({ staging: next === 'spotlight' ? undefined : next });
    },
    [locked, setFlowPlayback],
  );
  const replayStep = useCallback(() => {
    if (betweenRooms()) return;
    const playback = useEditorStore.getState().flowPlayback;
    if (!playback.active || !playback.flowId || playback.stage || playback.step < 1) return;
    setFlowPlayback({ again: (playback.again ?? 0) + 1 });
  }, [setFlowPlayback]);

  const overview = useCallback(() => {
    if (betweenRooms()) return;
    if (!flow) return;
    if (stage === 'step') frameFlow(flow, 'overview', OVERVIEW_MS, current);
    else frameFlow(flow, 'guided');
  }, [current, flow, frameFlow, stage]);

  const resumeFraming = useCallback(() => {
    if (betweenRooms()) return;
    if (!flow) {
      // The room a step went inside, shown as a whole, has no flow to hand the camera back to: it
      // is landed again as it was on arrival, by the room's own rule (`landingCamera`). `R` used to
      // do nothing here, and a presenter who had panned away had no way back to the picture.
      const editor = useEditorStore.getState();
      const { active, flowId, outer } = editor.flowPlayback;
      if (!active || flowId !== null || !outer?.length) return;
      const room = landingCamera(shownNodes(editor.document.nodes), { width: viewWidth, height: viewHeight }, null, editor.path.length > 0);
      if (!room) return;
      intended.current = null;
      // Back to the whole of something, as a flow's own overview is.
      moveTo(room, OVERVIEW_MS);
      return;
    }
    // Nothing in flight is the presenter's any more: judge against the live camera.
    intended.current = null;
    useUiStore.getState().setPresentation({ framing: 'guided' });
    if (current) frameStepFor(current, { fresh: true });
    else frameFlow(flow, 'guided');
  }, [current, flow, frameFlow, frameStepFor, moveTo, viewHeight, viewWidth]);

  // Deleting the connection you are standing on, or the flow itself, should
  // not strand playback in a broken state.
  useEffect(() => {
    if (!flowPlayback.active || flowPlayback.flowId === null) return; // Picker showing — nothing to reconcile yet.
    if (steps.length === 0 && flowPlayback.depth > 0) {
      // Inside a shape a step went into, the walkthrough is still under way: the room is shown as a
      // whole (as it is when the step names a flow that is not there) and stepping on comes back out.
      setFlowPlayback({ flowId: null, sequenceNodeId: undefined, walk: undefined, step: 0, stage: undefined, unplayed: { flowId: flowPlayback.flowId } });
      return;
    }
    if (steps.length === 0) {
      // Losing the flow you were on is not a reason to lose the presentation. With other flows
      // still worth showing, fall back to the picker — the presenter picks up on another story
      // instead of being dropped back into the editor mid-sentence. Only with nothing left to
      // present does playback end outright. (`flowId: null` is the picker, which this effect's
      // own first line steps over, so there is no second pass.)
      setFlowPlayback(
        playableFlows.length > 0
          ? { active: true, flowId: null, sequenceNodeId: undefined, walk: undefined, step: 0, stage: undefined }
          : { active: false, flowId: null, sequenceNodeId: undefined, walk: undefined, step: 0, stage: undefined },
      );
      return;
    }
    if (flowPlayback.step > steps.length) setFlowPlayback({ step: steps.length });
  }, [flowPlayback.active, flowPlayback.depth, flowPlayback.flowId, flowPlayback.step, playableFlows.length, setFlowPlayback, steps.length]);

  // A step's own two-phase request/response pulse (see `DraftEdge.hasResponse`, `FlowPlaybackState.phase`).
  // Reset happens here, in exactly one place, keyed only on what actually identifies "a new step to
  // animate" — not scattered across `goTo`/`pickFlow`/the reconciliation effect/the edit-mode reset
  // above, which would need to individually remember to also patch `phase` (`setFlowPlayback`'s
  // shallow merge otherwise lets a stale `'response'` bleed into the next step). `current` is
  // deliberately not a dependency: it's derived from these same values one render later, and
  // listing it would just double-fire this effect on the render where it catches up.
  useEffect(() => {
    setFlowPlayback({ phase: 'request' });
    if (!current?.edge?.hasResponse) return;
    const timer = window.setTimeout(() => setFlowPlayback({ phase: 'response' }), RESPONSE_PHASE_DELAY_MS);
    return () => window.clearTimeout(timer);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- current intentionally excluded, see comment above.
    // `again`: the presenter asked for this step once more, which is the request and its reply over.
  }, [flowPlayback.step, flowPlayback.flowId, flowPlayback.sequenceNodeId, flowPlayback.active, flowPlayback.stage, flowPlayback.again, setFlowPlayback]);

  // A step's detail (`D`) belongs to the step it was asked on, so arriving anywhere else closes it:
  // kept as `flowId:step` until `D` again, it used to be shown open on coming back to that step, or
  // on a replay, which is opening it by itself. Keyed like the pulse above, without `again`: the same
  // step told once more is still the step it was asked on.
  useEffect(() => {
    const ui = useUiStore.getState();
    if (ui.presentation.detail !== null) ui.setPresentation({ detail: null });
  }, [flowPlayback.step, flowPlayback.flowId, flowPlayback.sequenceNodeId, flowPlayback.active, flowPlayback.stage, flowPlayback.depth]);

  // The view changed size under a guided camera — the editor chrome leaving as presenting starts,
  // a window resized — so the same moment is framed again for the new size. A camera the presenter
  // took by hand, or pulled back to the overview, is theirs and stays where it is.
  // Keyed on size alone: `active` used to be a dependency too, so starting a presentation reframed
  // straight away and replaced the opening's 520ms overview move with a 240ms resize one. Starting
  // frames itself (`pickFlow`); `active` is read fresh here, like the moment.
  const picking = flowPlayback.active && flowPlayback.flowId === null && flowPlayback.depth === 0;
  const momentRef = useRef({ active: flowPlayback.active, current, flow, stage, picking, frameStepFor, frameFlow, showRoom });
  momentRef.current = { active: flowPlayback.active, current, flow, stage, picking, frameStepFor, frameFlow, showRoom };
  useEffect(() => {
    const moment = momentRef.current;
    if (!moment.active || viewWidth === 0 || viewHeight === 0) return;
    if (useUiStore.getState().presentation.framing !== 'guided') return;
    // Between rooms the camera is the landing's, like every other move here.
    if (betweenRooms()) return;
    // The picker is asked over the whole room, which was fitted for the window as it was with the
    // editor's chrome still round it: fitted again for the window presenting leaves.
    if (!moment.flow) {
      if (moment.picking) moment.showRoom(RESIZE_MS);
      return;
    }
    if (moment.current) moment.frameStepFor(moment.current, { resize: true });
    else moment.frameFlow(moment.flow, 'guided', RESIZE_MS);
  }, [viewWidth, viewHeight]);

  // A walk reshaped under the presenter (`editorStore.tellWalkNext`: a connector clicked to be
  // told next) lands on a step nobody framed, since the store has no camera. Keyed on the walk
  // alone: starting one frames its own opening, where there is no step to frame here.
  //
  // Reshaped means a walk took a walk's place. A walk appearing where there was none is one being
  // picked up again after the presenter looked inside a shape (`commands/telling.ts`), and the
  // room they came back to has already landed on the view it was told in: framing it here moved
  // the camera a second time, under that room's flight.
  const walkBefore = useRef(flowPlayback.walk);
  useEffect(() => {
    const reshaped = walkBefore.current !== undefined && flowPlayback.walk !== undefined;
    walkBefore.current = flowPlayback.walk;
    const moment = momentRef.current;
    if (!reshaped || !moment.active || !moment.current) return;
    moment.frameStepFor(moment.current);
  }, [flowPlayback.walk]);

  // One stable object per actual change, so consumers keyed on it (`useKeyboard`'s window listener,
  // `useCommandContext`, `FlowBar`) don't tear down and rebuild on unrelated renders.
  return useMemo(
    () => ({
      flows: playableFlows,
      flow,
      flowIndex,
      steps,
      step: flowPlayback.step,
      current,
      active: flowPlayback.active,
      derived: flow !== null && flow === flowPlayback.walk,
      picking,
      depth: flowPlayback.depth,
      wholeRoom: flowPlayback.active && flowPlayback.flowId === null && flowPlayback.depth > 0,
      unplayed: flowPlayback.unplayed ?? null,
      stage,
      // Inside a shape a step went into, the end of what is told here is the way back out. Not for
      // a walk or a sequence told in there, which the walkthrough leaves alone (`crossingFor`):
      // nothing follows its closing, and the strip must not offer a Next that does nothing.
      atEnd: stage === 'closing' && !upcoming && (flowPlayback.depth === 0 || flowIndex < 0),
      canStart: playableFlows.length > 0,
      start,
      pickFlow,
      startWalk,
      stop,
      next,
      previous,
      goTo,
      first,
      last,
      replay,
      overview,
      resumeFraming,
      showRoom,
      nextFlow,
      previousFlow,
      staging,
      stagingLocked: locked,
      setStaging,
      replayStep,
    }),
    [
      playableFlows,
      flow,
      flowIndex,
      steps,
      flowPlayback.step,
      flowPlayback.active,
      flowPlayback.flowId,
      flowPlayback.walk,
      flowPlayback.depth,
      flowPlayback.unplayed,
      picking,
      current,
      stage,
      upcoming,
      start,
      pickFlow,
      startWalk,
      stop,
      next,
      previous,
      goTo,
      first,
      last,
      replay,
      overview,
      resumeFraming,
      showRoom,
      nextFlow,
      previousFlow,
      staging,
      locked,
      setStaging,
      replayStep,
    ],
  );
}

const NO_EDGES: readonly DraftEdge[] = [];
const NO_NODES: readonly DraftNode[] = [];
