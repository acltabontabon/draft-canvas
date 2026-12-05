/**
 * A presentation kept for the way back.
 *
 * A flow is told in its own room: going to another lets its playback go, since nothing of it is
 * there to show. Every way of leaving a room while presenting keeps what was being told with the
 * place left (`depth/history.ts`), and every way of coming back to that place carries it on from
 * the step it was on: the history's Back and Forward, and stepping into a shape and back out.
 * Stepping in and out used to end the flow where it stood and leave the presenter in Present with
 * nothing to present; only Junction travel kept it.
 *
 * As transient as the history it rides on: never saved, undone, shared or exported.
 */
import type { Stop } from '../depth/history';
import { samePath, type DepthPath } from '../depth/tree';
import { flowIsPlayable } from '../document/flow';
import { playbackFlowOf } from '../document/sequenceFlow';
import { useEditorStore, type EditorStore, type FlowPlaybackState } from '../store/editorStore';
import { useUiStore, type PresentationState } from '../store/uiStore';

export interface Telling {
  path: DepthPath;
  /**
   * The flow and the step it was on; with no flow, the picker was showing (`flowId: null`), or,
   * with frames waiting (`outer`), the room a step went inside shown as a whole. The frames a
   * walkthrough across views left waiting go with it: a look inside a shape and back by hand, in
   * the middle of one, carries on with the whole stack as it was.
   */
  playback: Pick<FlowPlaybackState, 'flowId' | 'sequenceNodeId' | 'walk' | 'step' | 'stage' | 'outer' | 'unplayed' | 'staging'>;
  selectedFlowId: string | null;
  /**
   * How it was being shown: whose the camera was, where the caption sat to keep off the step, and
   * whether the presenter's notes were up. Leaving a room puts all of it back to rest; the camera
   * returns to where it was, so these do too.
   */
  shown: Pick<PresentationState, 'framing' | 'narrative' | 'told' | 'focus' | 'notes'>;
}

/**
 * Which presentation this is: one more each time Present is left, or another diagram is opened. A
 * telling belongs to the presentation it was kept in. Without this, one kept by looking inside a
 * shape outlived an Escape to the editor, and the next presentation, started from inside that shape
 * and stepped back out of, carried on with the first one's flow at the first one's step.
 */
let presentation = 0;
let watching = false;

/** Starts counting presentations, the first time there is a telling to tie to one. */
function watch(): void {
  if (watching) return;
  watching = true;
  useEditorStore.subscribe((state, previous) => {
    if ((previous.mode === 'present' && state.mode !== 'present') || state.document.metadata.id !== previous.document.metadata.id) presentation += 1;
  });
}

/**
 * Which presentation is under way, for whoever has to know after a wait that it is still the one
 * that asked: a step of a walkthrough changing rooms (`commands/presentation.ts`).
 */
export function presentationNow(): number {
  watch();
  return presentation;
}

const toldAt = new WeakMap<Stop, { telling: Telling; presentation: number }>();

/** What is kept with `stop` for the presentation under way; one from an earlier presentation is let go of. */
function toldIn(stop: Stop): Telling | undefined {
  const kept = toldAt.get(stop);
  if (!kept) return undefined;
  if (kept.presentation === presentation && useEditorStore.getState().mode === 'present') return kept.telling;
  toldAt.delete(stop);
  return undefined;
}

/**
 * The presentation under way, if there is something of it to carry on with on the way back: a flow
 * being told, or the picker asking which. The picker counts: left out, stepping into a shape and
 * back from it ended in Present with nothing presented and nothing asking.
 */
export function tellingOf(editor: EditorStore): Telling | undefined {
  const { mode, flowPlayback, selectedFlowId, path } = editor;
  if (mode !== 'present' || !flowPlayback.active) return undefined;
  // How much of the diagram the presenter asked to keep in the picture goes with it: playback
  // stops for the look inside, and a choice made for the presentation is not one to make twice.
  const { flowId, sequenceNodeId, walk, step: at, stage, outer, unplayed, staging } = flowPlayback;
  const { framing, narrative, told, focus, notes } = useUiStore.getState().presentation;
  return { path, playback: { flowId, sequenceNodeId, walk, step: at, stage, outer, unplayed, staging }, selectedFlowId, shown: { framing, narrative, told, focus, notes } };
}

/** Keeps what was being told with the place it was told in, for `resumeTelling` on the way back. */
export function keepTelling(stop: Stop, telling: Telling): void {
  watch();
  toldAt.set(stop, { telling, presentation });
}

/** Whether something being told is kept with `stop`, waiting for the way back in this presentation. */
export function hasTelling(stop: Stop): boolean {
  return toldIn(stop) !== undefined;
}

/**
 * Carries on with what was being told at `stop`, once back in its room, while the same presentation
 * is still under way and if it is still there. `true` when it was picked up again.
 *
 * It writes playback and nothing else: never the camera. Whoever brought you back has already asked
 * for the view the telling was left in as the room's landing (`uiStore.arrival`).
 */
export function resumeTelling(stop: Stop): boolean {
  const told = toldIn(stop);
  if (!told) return false;
  toldAt.delete(stop);
  const editor = useEditorStore.getState();
  if (editor.flowPlayback.active || !samePath(editor.path, told.path)) return false;
  const { flowId, sequenceNodeId, walk } = told.playback;
  if (flowId === null && told.playback.outer?.length) {
    // A room a step went inside, shown as a whole: there is nothing in it that could be gone.
    editor.setFlowPlayback({ active: true, ...told.playback });
    useUiStore.getState().setPresentation(told.shown);
    return true;
  }
  if (flowId === null) {
    // The picker, while there is still something to pick.
    if (!editor.document.flows.some((flow) => flowIsPlayable(editor.document, flow))) return false;
    editor.setFlowPlayback({ active: true, flowId: null, sequenceNodeId: undefined, walk: undefined, step: 0, stage: undefined, outer: undefined, unplayed: undefined, staging: told.playback.staging });
    return true;
  }
  if (!playbackFlowOf(editor.document, flowId, sequenceNodeId, walk)) {
    // Gone while the presenter was elsewhere. Inside a shape a step went into, the walkthrough is
    // still under way: the room is shown as a whole, as it is when a step names a flow that is not
    // there, and stepping on comes back out. Anywhere else there is nothing to carry on with.
    if (!told.playback.outer?.length) return false;
    editor.setFlowPlayback({ active: true, flowId: null, sequenceNodeId: undefined, walk: undefined, step: 0, stage: undefined, outer: told.playback.outer, unplayed: { flowId }, staging: told.playback.staging });
    useUiStore.getState().setPresentation({ notes: told.shown.notes });
    return true;
  }
  editor.setFlowPlayback({ active: true, ...told.playback });
  if (told.selectedFlowId !== null && editor.document.flows.some((flow) => flow.id === told.selectedFlowId)) editor.setSelectedFlowId(told.selectedFlowId);
  useUiStore.getState().setPresentation(told.shown);
  return true;
}

/**
 * The place `stop` is gone (its room, or the shape it was about, deleted since), and what was being
 * told there cannot be come back to. A presenter left in Present with nothing presented, waiting on
 * a way back that no longer exists, is handed the editor instead: the presentation ends through the
 * one door every exit takes (`setMode`).
 */
export function abandonTelling(stop: Stop): void {
  const waiting = toldIn(stop) !== undefined;
  toldAt.delete(stop);
  if (!waiting) return;
  const editor = useEditorStore.getState();
  if (!editor.flowPlayback.active) editor.setMode('edit');
}
