/**
 * What a presentation is doing at the moment being shown, read from where the telling is: which
 * beat of the story this is, how much of the diagram the presenter asked to keep in the picture,
 * and whether anything is quietened for it.
 *
 * A flow is told in four beats, and nobody authors them: they are the opening, the steps and the
 * closing a flow already has, named for what the audience is shown.
 *
 *   `establish`  the opening. The room as it stands, nothing picked out: where the story happens.
 *   `isolate`    the first step. The story's own path comes forward and the rest gives way.
 *   `follow`     every step after it, one interaction at a time.
 *   `resolve`    the closing. Everything back, with the path that was told still marked.
 *
 * Nothing here is stored, exported or shared as such: a pure reading of `flowPlayback` and the
 * room, so the canvas, the words and a follower's screen cannot disagree about it.
 */
import { playbackFlowOf } from '../document/sequenceFlow';
import type { DraftDocument, DraftFlow } from '../document/types';
import type { EditorMode, FlowPlaybackState } from '../store/editorStore';
import { explaining } from './stepContext';

export type Beat = 'establish' | 'isolate' | 'follow' | 'resolve';

/**
 * How much of the diagram is in the picture while a flow is followed.
 *
 *   `spotlight`  all of it, the story lit and the rest quiet. What a presentation always did.
 *   `isolation`  only what the story touches, and the boundaries that hold it.
 *   `unfold`     the story's parts arrive as they are told (`buildUp.ts`), against what no step names.
 */
export type Staging = 'spotlight' | 'isolation' | 'unfold';

export const STAGINGS: readonly Staging[] = ['spotlight', 'isolation', 'unfold'];

type Told = { document: DraftDocument; flowPlayback: FlowPlaybackState };

/** The beat being shown, or `null` with no flow being told (nothing playing, the picker, a room shown whole). */
export function beatOf(playback: Pick<FlowPlaybackState, 'active' | 'flowId' | 'step' | 'stage'>): Beat | null {
  if (!playback.active || !playback.flowId) return null;
  if (playback.stage === 'opening') return 'establish';
  if (playback.stage === 'closing') return 'resolve';
  return playback.step <= 1 ? 'isolate' : 'follow';
}

/**
 * Whether how `flow` is staged is its author's and not the presenter's to change. A flow built up
 * as it is told (`DraftFlow.buildUp`) was written to be seen that way: its steps say what arrives
 * when, and shown all at once they would point at things the words have not reached.
 */
export function stagingLocked(flow: DraftFlow | undefined): boolean {
  return flow?.buildUp === true;
}

/** How `flow` is staged: its author's choice when it has one, else the presenter's, else all of it. */
export function stagingFor(flow: DraftFlow | undefined, playback: Pick<FlowPlaybackState, 'staging'>): Staging {
  if (stagingLocked(flow)) return 'unfold';
  return playback.staging ?? 'spotlight';
}

/** How the flow being told is staged. */
export function stagingOf(state: Told): Staging {
  const { document, flowPlayback } = state;
  if (!flowPlayback.active || !flowPlayback.flowId) return 'spotlight';
  return stagingFor(playbackFlowOf(document, flowPlayback.flowId, flowPlayback.sequenceNodeId, flowPlayback.walk), flowPlayback);
}

/**
 * Whether the diagram is quietened round what is being told: only while a step is, never while
 * the whole is shown. The opening and the closing used to dim everything off the flow's path, so a
 * presentation began on a diagram already faded, before anyone had said what the story was.
 *
 * `explaining` still answers "is something being told" (what a connector's told and lit states
 * are read against, the opening's lit path among them). This answers "is the rest given way for
 * it", which is what dims.
 */
export function dimming(state: Told): boolean {
  const beat = beatOf(state.flowPlayback);
  return (beat === 'isolate' || beat === 'follow') && explaining(state);
}

/**
 * Whether a story is being told on a canvas nobody is drawing on: the editor's own presentation
 * with something shown, or a flow read in the viewer (`viewing`, which is `viewingIn`: a share
 * link, the person's own diagram being read, a view-only place in a session). This is what the
 * story's own styles and motion are mounted for.
 *
 * Not a collaborator following along while still editing: the canvas under them is one they are
 * drawing on, and rules that reach every shape are not put on it for somebody else's telling.
 * The viewer is still not a presentation: this reads `mode` for the editor's and never sets it.
 */
export function storyOn(state: { mode: EditorMode; flowPlayback: Pick<FlowPlaybackState, 'active'> }, viewing = false): boolean {
  return state.flowPlayback.active && (state.mode === 'present' || viewing);
}
