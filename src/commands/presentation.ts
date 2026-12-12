/**
 * A walkthrough across views.
 *
 * A step of a flow may go inside a shape (`DraftFlowStep.enter`). Stepping on from it enters the
 * shape's own room and tells the flow the step names there, or shows the room as a whole; stepping
 * on past the end of that comes back out and carries on with the step after. Stepping back from
 * the start of it returns to the step that went inside, and stepping back onto that step from the
 * one after never goes in again.
 *
 * What is waiting is a stack (`FlowPlaybackState.outer`): one frame for each step that went
 * inside, outermost first, under what is being told in the room on screen. Every transition
 * between rooms is decided here, by `crossingFor`, and made here; `useFlowPlayback` asks before
 * each Next and Previous and steps within the flow itself when the answer is no.
 *
 * Built on `telling.ts`, not beside it. Going inside is a room change like ⌘↓, written on the same
 * history with what was being told kept with the place left, so looking inside something else by
 * hand in the middle of a walkthrough, and coming back, carries on exactly as it does anywhere:
 * the stack goes with the telling that is kept and comes back with it.
 *
 * A room change and its landing are one move: where the camera stops is worked out from the file
 * before anything moves (`presentation/landing.ts`) and handed over as the room's arrival.
 */
import { SCOPE_HANG_MS, SCOPE_MS } from '../camera/moves';
import { cameraNow } from '../canvas/liveCamera';
import { prefersReducedMotion } from '../lib/motion';
import type { View } from '../camera/view';
import { hasInside, samePath, viewOf, type DepthPath } from '../depth/tree';
import { flowIsPlayable } from '../document/flow';
import { LIMITS } from '../document/limits';
import type { DraftDocument, DraftFlow } from '../document/types';
import { PRESENTATION_INSETS } from '../presentation/insets';
import { closingLanding, stepLanding, type Landing } from '../presentation/landing';
import { resolveFlowSteps, type FlowPlaybackStep } from '../presentation/steps';
import { fileOf, useEditorStore, type EditorStore, type FlowPlaybackState, type PlaybackFrame } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { navigateToRoom, stepBackOut, stepInside } from './depthNavigation';
import { presentationNow } from './telling';

/** What stepping on, or back, does when it is not a step within the flow being told. */
export type Crossing =
  /** The step being shown goes inside this shape. */
  | { kind: 'enter'; step: FlowPlaybackStep; nodeId: string; flowId?: string }
  /** What is told in here is over (or was never begun): back out, to the step after or the step itself. */
  | { kind: 'leave'; to: 'after' | 'onto' };

type Told = Pick<EditorStore, 'document' | 'flowPlayback' | 'path'>;

/** The steps of the flow being told in the room on screen, as playback numbers them. */
function stepsNow(editor: Told): FlowPlaybackStep[] {
  const { flowId } = editor.flowPlayback;
  const flow = flowId ? editor.document.flows.find((candidate) => candidate.id === flowId) : undefined;
  return flow ? resolveFlowSteps(flow, editor.document.edges, editor.document.nodes) : [];
}

/**
 * Whether stepping on from `step`, told in a room `depth` shapes down, goes inside the shape it
 * names. A shape with nothing inside yet is not somewhere to go: the step is told as any other, and
 * starts going inside the day something is drawn there. Nor is one past the deepest a file goes.
 *
 * The one rule, for `crossingFor` and for the bar's Next control: asked in two places it was two
 * rules, and at the deepest level the control wore the mark of a move that never came.
 */
export function stepGoesInside(step: FlowPlaybackStep | null | undefined, depth: number): step is FlowPlaybackStep & Required<Pick<FlowPlaybackStep, 'enter'>> {
  return !!step?.enter && hasInside(step.enter.node) && depth < LIMITS.maxInsideDepth;
}

/**
 * Whether Next (or Previous) changes rooms from where the telling stands, and how. `null` is a
 * step within the flow, which is `useFlowPlayback`'s own.
 *
 * Pure: the whole of "when does a walkthrough go in and come out" is this function.
 */
export function crossingFor(direction: 'next' | 'previous', editor: Told): Crossing | null {
  const playback = editor.flowPlayback;
  if (!playback.active) return null;
  const waiting = playback.outer?.length ?? 0;
  // The room shown as a whole: one moment, with the way back out on either side of it.
  if (playback.flowId === null) return waiting > 0 ? { kind: 'leave', to: direction === 'next' ? 'after' : 'onto' } : null;
  // A walk, or a sequence telling itself, is not a flow the file holds: no step of it goes inside,
  // and it has no steps here to be at the end of. Read as a flow with none, its first Next was
  // "past the end", and left the room it had only just begun to tell. All of it is the hook's.
  if (playback.sequenceNodeId !== undefined || playback.walk) return null;
  const steps = stepsNow(editor);
  if (direction === 'next') {
    const current = playback.stage === undefined ? steps.find((entry) => entry.step === playback.step) : undefined;
    if (stepGoesInside(current, editor.path.length)) {
      return { kind: 'enter', step: current, nodeId: current.enter.node.id, ...(current.enter.flowId ? { flowId: current.enter.flowId } : {}) };
    }
    if (waiting === 0) return null;
    const ended = playback.stage === 'closing' || (playback.stage === undefined && playback.step >= steps.length);
    return ended ? { kind: 'leave', to: 'after' } : null;
  }
  if (waiting === 0) return null;
  const begun = playback.stage === 'opening' || (playback.stage === undefined && playback.step <= 1);
  return begun ? { kind: 'leave', to: 'onto' } : null;
}

/** The pane to frame against: the canvas says, and with none on screen there is nothing to frame. */
function viewNow(): View {
  return cameraNow()?.view ?? { width: 0, height: 0 };
}

/** How the room arrived in is shown, carried across the room change (which puts all of it to rest). */
function show(landing: Landing | null, notes: boolean): void {
  useUiStore.getState().setPresentation({
    framing: 'guided',
    notes,
    focus: landing?.focus ?? null,
    narrative: landing?.narrative ?? 'bottom-left',
    told: landing?.told ?? null,
    // Still between rooms (the room change put this to rest with everything else): the words of
    // the room arrived in wait until it has landed (`landed`).
    crossing: !prefersReducedMotion(),
  });
}

/**
 * The words wait for the picture. From the press until the room has landed, no caption shows and
 * the strip holds what it said (`PresentationState.crossing`): told at once, the audience read
 * about the inside of a shape for the length of the move while still looking at its outside.
 * Under reduced motion nothing moves, so nothing waits.
 */
function setOff(): void {
  if (!prefersReducedMotion()) useUiStore.getState().setPresentation({ crossing: true });
}

/** The room has landed (its move is over, or none was played): the words come in. */
function landed(): void {
  const ui = useUiStore.getState();
  if (!ui.presentation.crossing) return;
  if (!ui.depthTransition) {
    ui.setPresentation({ crossing: false });
    return;
  }
  const done = () => {
    stop();
    globalThis.clearTimeout(backstop);
    if (useUiStore.getState().presentation.crossing) useUiStore.getState().setPresentation({ crossing: false });
  };
  const stop = useUiStore.subscribe((state) => {
    if (!state.depthTransition) done();
  });
  // A move that never reports its end must not leave the presenter with no words at all. Longer
  // than the flight's own guard (`SCOPE_HANG_MS`, which ends it where it lands): a slow flight is
  // still a flight, and its words wait for it. At twice a move, WebKit on a slow machine showed
  // the caption of the room gone into while the picture was still on its way.
  const backstop = globalThis.setTimeout(done, SCOPE_HANG_MS + SCOPE_MS);
}

/** One crossing at a time: a second press while a room is changing would be decided against the room being left. */
let crossing = false;
/** Whether the presentation that pressed for it is still the one under way (`sameTelling`). */
let pressedIn: () => boolean = () => false;
let pending: Promise<unknown> = Promise.resolve();

/** Resolves once the room change under way (if any) has landed: for a caller that must wait for it. */
export function crossed(): Promise<void> {
  return pending.then(() => undefined);
}

/**
 * Whether a walkthrough is between rooms: from the press that changes rooms until the room gone to
 * has landed. Nothing else moves the camera or changes what is told meanwhile (`useFlowPlayback`
 * drops it): another flow picked, an overview or a re-centre in that time flew the camera against
 * the landing, in a room that was on its way out.
 */
export function betweenRooms(): boolean {
  // Not a room change still finishing for a presentation that has been left: Present started again
  // in that wait is nobody's crossing, and must not find its first flow dropped.
  return (crossing && pressedIn()) || useUiStore.getState().presentation.crossing;
}

/**
 * Asks, after a wait, whether the presentation that pressed is still the one under way. A room
 * change waits (for a field being typed in to be let go of, for a room on the way to be drawn), and
 * Escape can fall in the wait: what was to be told on arrival was then written over the editor, as
 * playback under way with Present already left. Present left and started again in the same wait is
 * another presentation, and not this press's to write to either.
 */
function sameTelling(): () => boolean {
  const asked = presentationNow();
  return () => useEditorStore.getState().mode === 'present' && presentationNow() === asked;
}

/**
 * Steps on, or back, across a room when the telling stands at one of its edges. `false` when it
 * does not (the caller steps within the flow), `true` when this module took the press, whether or
 * not the room could be changed just then (a drag still under way refuses, and nothing moves).
 */
export function cross(direction: 'next' | 'previous'): boolean {
  const editor = useEditorStore.getState();
  const decided = crossingFor(direction, editor);
  if (!decided) return false;
  if (crossing) return true;
  crossing = true;
  watch();
  setOff();
  const still = sameTelling();
  pressedIn = still;
  pending = (decided.kind === 'enter' ? goInside(decided, still) : comeOut(decided.to, still)).finally(() => {
    crossing = false;
    landed();
  });
  return true;
}

async function goInside(decided: Extract<Crossing, { kind: 'enter' }>, still: () => boolean): Promise<boolean> {
  const editor = useEditorStore.getState();
  const playback = editor.flowPlayback;
  const inside = decided.step.enter?.node.inside;
  if (!playback.flowId || !inside) return false;
  const frame: PlaybackFrame = { path: editor.path, flowId: playback.flowId, step: playback.step };
  const outer = [...(playback.outer ?? []), frame];
  // The flow the step names, in the shape's own room. One that is gone, or has nothing left to
  // show, is never replaced by another: the room is shown instead, and the bar says why.
  const named = decided.flowId ? inside.flows.find((flow) => flow.id === decided.flowId) : undefined;
  const steps = named ? resolveFlowSteps(named, inside.edges, inside.nodes) : [];
  const told = named && steps.length > 0 ? named : null;
  const unplayed = decided.flowId && !told ? { flowId: decided.flowId, ...(named ? { title: named.title } : {}) } : undefined;
  const landing = told ? stepLanding(steps[0]!, inside, told, viewNow(), PRESENTATION_INSETS) : null;
  const notes = useUiStore.getState().presentation.notes;
  const arrive = () => {
    if (!still()) return;
    const arrived = useEditorStore.getState();
    // With a frame waiting, this is also what says where leaving Present from in here goes back to
    // (`editReturn.room`).
    arrived.setFlowPlayback({
      active: true,
      flowId: told?.id ?? null,
      sequenceNodeId: undefined,
      walk: undefined,
      step: told ? 1 : 0,
      stage: undefined,
      outer,
      unplayed,
    });
    // Step badges follow whichever flow is being presented.
    if (told) arrived.setSelectedFlowId(told.id);
    show(landing, notes);
  };
  return stepInside(decided.nodeId, landing ? { camera: landing.camera } : null, arrive, still);
}

/** What a waiting frame comes back to: its flow as the file has it now, and the step to stand on. */
function resumed(file: DraftDocument, frame: PlaybackFrame, to: 'after' | 'onto'): { room: DraftDocument; flow: DraftFlow; steps: FlowPlaybackStep[]; playback: Pick<FlowPlaybackState, 'step' | 'stage'> } | null {
  const room = viewOf(file, frame.path);
  const flow = room?.flows.find((candidate) => candidate.id === frame.flowId);
  if (!room || !flow) return null;
  const steps = resolveFlowSteps(flow, room.edges, room.nodes);
  if (steps.length === 0) return null;
  // The step that went inside may have gone (its shape deleted meanwhile): the one that took its
  // number is where "the step after" now is, so the telling never skips one it has not shown.
  const at = Math.min(to === 'onto' ? frame.step : frame.step + 1, steps.length + 1);
  if (at > steps.length) return { room, flow, steps, playback: { step: steps.length, stage: 'closing' } };
  return { room, flow, steps, playback: { step: Math.max(1, at), stage: undefined } };
}

/**
 * Writes the telling a frame comes back to, with the frames still waiting under it. With none left
 * the walkthrough is out of every shape it went inside, and that write is what makes leaving
 * Present from here leave it where it is (`editReturn.room`).
 */
function carryOn(back: NonNullable<ReturnType<typeof resumed>>, rest: PlaybackFrame[], landing: Landing | null, notes: boolean): void {
  const editor = useEditorStore.getState();
  editor.setFlowPlayback({
    active: true,
    flowId: back.flow.id,
    sequenceNodeId: undefined,
    walk: undefined,
    ...back.playback,
    outer: rest.length > 0 ? rest : undefined,
    unplayed: undefined,
  });
  editor.setSelectedFlowId(back.flow.id);
  show(landing, notes);
}

/**
 * With nothing left of the telling to come back to (its flow deleted while the walkthrough was
 * inside), the presenter is not left in Present with nothing presented: the picker, while the room
 * has something to present, and the editor otherwise.
 */
function fallBack(): void {
  const editor = useEditorStore.getState();
  if (editor.mode !== 'present' || editor.flowPlayback.active) return;
  if (editor.document.flows.some((flow) => flowIsPlayable(editor.document, flow))) {
    editor.setFlowPlayback({ active: true, flowId: null, sequenceNodeId: undefined, walk: undefined, step: 0, stage: undefined, outer: undefined, unplayed: undefined });
  } else editor.setMode('edit');
}

async function comeOut(to: 'after' | 'onto', still: () => boolean): Promise<boolean> {
  const editor = useEditorStore.getState();
  const outer = editor.flowPlayback.outer ?? [];
  const frame = outer.at(-1);
  if (!frame) return false;
  const rest = outer.slice(0, -1);
  const back = resumed(fileOf(editor), frame, to);
  const view = viewNow();
  const landing = back
    ? back.playback.stage === 'closing'
      ? closingLanding(back.room, back.flow, view)
      : stepLanding(back.steps[back.playback.step - 1]!, back.room, back.flow, view, PRESENTATION_INSETS)
    : null;
  const notes = useUiStore.getState().presentation.notes;
  const arrive = () => {
    if (!still()) return;
    if (back) carryOn(back, rest, landing, notes);
    else fallBack();
  };
  const asked = landing ? { camera: landing.camera } : null;
  // The room above is where the frame was left, as a rule. After a room change the stack did not
  // make (a room between removed by someone else), it is wherever the frame says, in one journey.
  if (samePath(frame.path, editor.path.slice(0, -1))) return stepBackOut(asked, arrive, still, to === 'onto');
  const there = await navigateToRoom(frame.path, landing ? { landing: landing.camera } : {});
  if (there) arrive();
  return there;
}

/**
 * Picks the walkthrough up in the room the presenter has been put in, when the room it was inside
 * is gone (a collaborator deleted the shape, or emptied it): the nearest frame still waiting at or
 * above here carries on from the step that went inside. Without this the presenter is left in
 * Present, in a room nobody chose, with nothing presented.
 */
function recover(frames: readonly PlaybackFrame[], notes: boolean): void {
  const editor = useEditorStore.getState();
  if (editor.mode !== 'present' || editor.flowPlayback.active) return;
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const frame = frames[index]!;
    if (!samePath(frame.path, editor.path)) continue;
    const back = resumed(fileOf(editor), frame, 'onto');
    if (!back) break;
    // No landing: the room has already been landed by whatever moved the presenter here.
    carryOn(back, frames.slice(0, index), null, notes);
    return;
  }
  fallBack();
}

let watching = false;

/** Whether the room at `path` is still one that can be stood in. */
function stands(file: DraftDocument, path: DepthPath): boolean {
  return path.length === 0 || (viewOf(file, path)?.nodes.length ?? 0) > 0;
}

/**
 * Watches for the one room change a walkthrough does not make itself and cannot be carried through
 * by `telling.ts`: the room it was inside taken away under it. Started with the first step that
 * goes inside; idle for everyone who never presents one.
 */
function watch(): void {
  if (watching) return;
  watching = true;
  useEditorStore.subscribe((state, previous) => {
    const frames = previous.flowPlayback.outer;
    if (!frames?.length || state.mode !== 'present' || state.flowPlayback.active) return;
    if (samePath(state.path, previous.path) || state.document.metadata.id !== previous.document.metadata.id) return;
    // A room left by choice (⌘↑, Back, a jump) still stands, and what was told there is kept with it.
    if (stands(fileOf(state), previous.path)) return;
    const notes = useUiStore.getState().presentation.notes;
    // After the change that moved the presenter has finished being written.
    queueMicrotask(() => recover(frames, notes));
  });
}
