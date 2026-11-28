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
import { playbackFlowOf } from '../document/sequenceFlow';
import { useEditorStore, type EditorStore, type FlowPlaybackState } from '../store/editorStore';
import { useUiStore, type PresentationState } from '../store/uiStore';

export interface Telling {
  path: DepthPath;
  playback: Pick<FlowPlaybackState, 'flowId' | 'sequenceNodeId' | 'walk' | 'step' | 'stage'>;
  selectedFlowId: string | null;
  /**
   * How it was being shown: whose the camera was, and where the caption sat to keep off the step.
   * Leaving a room puts all of it back to rest; the camera returns to where it was, so these do too.
   */
  shown: Pick<PresentationState, 'framing' | 'captionCorner' | 'focus'>;
}

const toldAt = new WeakMap<Stop, Telling>();

/** The presentation under way, if one is being told, to carry on with on the way back. */
export function tellingOf(editor: EditorStore): Telling | undefined {
  const { mode, flowPlayback, selectedFlowId, path } = editor;
  if (mode !== 'present' || !flowPlayback.active || flowPlayback.flowId === null) return undefined;
  const { flowId, sequenceNodeId, walk, step: at, stage } = flowPlayback;
  const { framing, captionCorner, focus } = useUiStore.getState().presentation;
  return { path, playback: { flowId, sequenceNodeId, walk, step: at, stage }, selectedFlowId, shown: { framing, captionCorner, focus } };
}

/** Keeps what was being told with the place it was told in, for `resumeTelling` on the way back. */
export function keepTelling(stop: Stop, telling: Telling): void {
  toldAt.set(stop, telling);
}

/** Whether something being told is kept with `stop`, waiting for the way back. */
export function hasTelling(stop: Stop): boolean {
  return toldAt.has(stop);
}

/**
 * Carries on with what was being told at `stop`, once back in its room, while presenting and if it
 * is still there. `true` when it was picked up again.
 */
export function resumeTelling(stop: Stop): boolean {
  const told = toldAt.get(stop);
  if (!told) return false;
  toldAt.delete(stop);
  const editor = useEditorStore.getState();
  if (editor.mode !== 'present' || editor.flowPlayback.active || !samePath(editor.path, told.path)) return false;
  const { flowId, sequenceNodeId, walk } = told.playback;
  if (!playbackFlowOf(editor.document, flowId, sequenceNodeId, walk)) return false;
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
  if (!toldAt.delete(stop)) return;
  const editor = useEditorStore.getState();
  if (editor.mode === 'present' && !editor.flowPlayback.active) editor.setMode('edit');
}
