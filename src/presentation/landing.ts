/**
 * Where a walkthrough lands when it changes rooms: the camera for the step it carries on with, or
 * for the flow it comes back to the end of, worked out from the room as the file has it before
 * anything moves. A room change and its landing are one move (`uiStore.arrival`), so what
 * `useFlowPlayback` decides step by step against the camera on screen has to be decided here
 * against none: there is no camera in the room yet to hold still or slide from.
 *
 * Pure, like `framing.ts`, which it composes.
 */
import type { Insets, View } from '../camera/view';
import type { Bounds } from '../document/geometry';
import type { DraftEdge, DraftFlow, DraftNode, DraftViewport } from '../document/types';
import { flowOverviewBounds, stepComposition } from './composition';
import { captionCornerFor, composeStep, fitFrame, frameOverview, frameStep, screenRectOf, type CaptionCorner } from './framing';
import { CAPTION_SIZE, SCENE_CAPTION_SIZE, overviewInsets } from './insets';
import type { FlowPlaybackStep } from './steps';

export interface Landing {
  camera: DraftViewport;
  /** What the camera frames, for the caption to keep off (`PresentationState.focus`). */
  focus: Bounds | null;
  captionCorner: CaptionCorner;
}

interface Room {
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
}

/**
 * The footprint of the caption card a step with its own `frame` is fitted clear of, or none when
 * the step shows no card: a scene with nothing to say is the picture and nothing else.
 */
export function captionFootprint(step: FlowPlaybackStep): View | undefined {
  if (!step.scene) return CAPTION_SIZE;
  return step.caption?.trim() ? SCENE_CAPTION_SIZE : undefined;
}

/**
 * The camera a room is arrived in with to show `step` of `flow`. A step with a view of its own
 * gets it. Any other is shown in the whole flow's frame when it reads there, so the audience
 * arrives seeing where in the room the story is, and gets a frame of its own only when it would be
 * too small or off to one side in that one: the same choice `useFlowPlayback` makes leaving a
 * flow's opening. `null` with no view to frame against, or nothing left of the step to frame.
 */
export function stepLanding(step: FlowPlaybackStep, room: Room, flow: DraftFlow, view: View, insets: Insets): Landing | null {
  if (view.width <= 0 || view.height <= 0) return null;
  const nodesById = new Map(room.nodes.map((node) => [node.id, node]));
  const composed = stepComposition(step, nodesById);
  if (step.frame) {
    return { camera: fitFrame(step.frame, view, insets, captionFootprint(step)), focus: composed?.bounds ?? null, captionCorner: 'bottom-left' };
  }
  if (step.viewport) return { camera: step.viewport, focus: null, captionCorner: 'bottom-left' };
  if (!composed) return null;
  const whole = flowOverviewBounds(room.nodes as DraftNode[], room.edges as DraftEdge[], flow);
  const centred = whole ? frameOverview(whole, view, insets) : null;
  const camera = centred && frameStep(composed.bounds, centred, view, insets).kind === 'stay' ? centred : composeStep(composed.bounds, view, insets);
  return {
    camera,
    focus: composed.bounds,
    captionCorner: captionCornerFor(screenRectOf(composed.bounds, camera), view, insets, CAPTION_SIZE),
  };
}

/** The camera a room is arrived in with to show the end of `flow`: its whole path, beside its card. */
export function closingLanding(room: Room, flow: DraftFlow, view: View): Landing | null {
  if (view.width <= 0 || view.height <= 0) return null;
  const bounds = flowOverviewBounds(room.nodes as DraftNode[], room.edges as DraftEdge[], flow);
  if (!bounds) return null;
  return { camera: frameOverview(bounds, view, overviewInsets(view)), focus: bounds, captionCorner: 'bottom-left' };
}
