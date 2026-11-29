/**
 * What the step a walkthrough lands on brings into a built-up picture, held until the room is there.
 *
 * Within a room, a connector draws itself in when it goes from unseen to arriving, and its view is
 * there to see that happen. Across a room change it is not: the room mounts already in the state of
 * the step it lands on (`commands/presentation.ts` writes the telling in the same breath as the
 * room), so a connector that step is the first to name is born "arriving" and was never "unseen"
 * here. Left at that, the first step of every room simply appeared.
 *
 * So the view is told how the telling got here. Stepping on into a room (`steppedOnInto`), what
 * the step brings in is held as unseen while the room is still flying in (`presentation.crossing`)
 * and let go once it has landed, which the view then sees as the ordinary unseen-to-arriving
 * reveal: the same draw, the same order, nothing of its own. Stepping back onto a step, a room
 * opened by hand, a reload, reduced motion: none of them is a step on, and nothing is held.
 *
 * Transient like the rest of presentation: nothing here is stored, undone, shared or exported.
 */
import { useEffect, useState } from 'react';
import { prefersReducedMotion } from '../lib/motion';
import { steppedOnInto } from '../presentation/buildUp';
import { useEditorStore, type FlowPlaybackState } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';

/** The telling as it last stood. A room change puts it to rest on its way, so this is kept across that. */
let told: FlowPlaybackState | null = null;
/** The moment a room was arrived in by stepping on, while the telling still stands on it. */
let arrived: FlowPlaybackState | null = null;
/**
 * What has already come in with that arrival. Once is once: React Flow mounts a connector afresh
 * when its shapes move, and one a collaborator nudged while the presenter stood on the step would
 * otherwise draw itself in a second time.
 */
const cameIn = { edge: new Set<string>(), node: new Set<string>() };

function sameMoment(a: FlowPlaybackState, b: FlowPlaybackState): boolean {
  return a.flowId === b.flowId && a.step === b.step && a.stage === b.stage && (a.outer?.length ?? 0) === (b.outer?.length ?? 0);
}

// One listener for the whole canvas, and nothing in it but comparisons: it hears every store update.
useEditorStore.subscribe((state, previous) => {
  const playback = state.flowPlayback;
  if (playback === previous.flowPlayback) return;
  if (!playback.active) {
    // At rest: between rooms, or over. Either way the room arrived in has been left, so a telling
    // picked up there again later (a room looked into by hand, and come back from) performs nothing.
    arrived = null;
    return;
  }
  if (told && steppedOnInto(told, playback)) {
    arrived = playback;
    cameIn.edge.clear();
    cameIn.node.clear();
  } else if (arrived && !sameMoment(arrived, playback)) {
    // The same moment written again (its reply phase) is still the landing; a step on or back is not.
    arrived = null;
  }
  told = playback;
});

/** Whether the telling on screen is standing where a walkthrough has just stepped on into this room. */
function steppedOnHere(): boolean {
  return arrived !== null && sameMoment(arrived, useEditorStore.getState().flowPlayback);
}

/**
 * Whether a view that mounted as part of what its step brings in (`arriving`) is still being held
 * back for its room to land. Decided once, as the view mounts, and let go on the first frame after
 * the room has landed (the frame after it mounts, when no move is being played for the room): a
 * frame late on purpose, so what is held has been painted as unseen and its reveal has something
 * to come in from.
 *
 * Every shape and connector calls this. The ones that hold nothing, which is nearly all of them,
 * subscribe to nothing and never render again because of it.
 */
export function useHeldForLanding(kind: 'edge' | 'node', id: string, arriving: boolean): boolean {
  const [held, setHeld] = useState(() => arriving && !prefersReducedMotion() && steppedOnHere() && !cameIn[kind].has(id));
  useEffect(() => {
    if (!held) return;
    let frame: number | null = null;
    const letGo = () => {
      cameIn[kind].add(id);
      setHeld(false);
    };
    const whenLanded = () => {
      if (frame === null && !useUiStore.getState().presentation.crossing) frame = requestAnimationFrame(letGo);
    };
    const stop = useUiStore.subscribe(whenLanded);
    whenLanded();
    return () => {
      stop();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [held, kind, id]);
  return held && arriving;
}
