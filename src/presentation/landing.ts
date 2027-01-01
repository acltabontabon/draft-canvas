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
import { drawnLookup } from '../document/folding';
import type { DraftEdge, DraftFlow, DraftNode, DraftViewport } from '../document/types';
import { flowOverviewBounds, roomContentBounds, stepComposition, toldOf, type Told } from './composition';
import { composeStep, establishingBox, fitFrame, frameEstablishing, frameOverview, frameStep } from './framing';
import { CAPTION_SIZE, establishInsets, narrativeFootprint, SCENE_CAPTION_SIZE } from './insets';
import { regionFor, type NarrativeRegion } from './narrativePlacement';
import type { FlowPlaybackStep } from './steps';

export interface Landing {
  camera: DraftViewport;
  /** What the camera frames (`PresentationState.focus`). */
  focus: Bounds | null;
  /** Where the step's words sit, and the parts of the step they keep off (`PresentationState`). */
  narrative: NarrativeRegion;
  told: Told | null;
}

/** A step that brings a picture of its own, and a chapter's title, sit where they always have. */
const AT_REST = { narrative: 'bottom-left', told: null } as const;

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
  const nodesById = drawnLookup(room.nodes);
  const composed = stepComposition(step, nodesById);
  if (step.frame) {
    return { camera: fitFrame(step.frame, view, insets, captionFootprint(step)), focus: composed?.bounds ?? null, ...AT_REST };
  }
  if (step.viewport) return { camera: step.viewport, focus: null, ...AT_REST };
  if (!composed) {
    // Words with nothing lit, or an outage of its own: the room as it stands, as at an opening.
    const whole = roomContentBounds(room.nodes);
    return whole ? { camera: frameEstablishing(whole, view, establishInsets(view)), focus: null, ...AT_REST } : null;
  }
  const whole = flowOverviewBounds(room.nodes as DraftNode[], room.edges as DraftEdge[], flow);
  const centred = whole ? frameOverview(whole, view, insets) : null;
  const camera = centred && frameStep(composed.bounds, centred, view, insets).kind === 'stay' ? centred : composeStep(composed.bounds, view, insets);
  // From the file alone, as the camera is: the route is the line between the two shapes until it is drawn.
  const told = toldOf(step, nodesById);
  return { camera, focus: composed.bounds, told, narrative: regionFor(told, camera, view, insets, narrativeFootprint(view, step.scene)) };
}

/**
 * The camera a room is arrived in with to show the end of `flow`: the establishing view it was
 * opened on (`establishingBox`), the room when that reads and the flow's own path when it does
 * not. From the file alone: nothing of the room is drawn yet to measure a route or a label from.
 */
export function closingLanding(room: Room, flow: DraftFlow, view: View): Landing | null {
  if (view.width <= 0 || view.height <= 0) return null;
  const path = flowOverviewBounds(room.nodes as DraftNode[], room.edges as DraftEdge[], flow);
  if (!path) return null;
  const around = establishInsets(view);
  const bounds = establishingBox(roomContentBounds(room.nodes), path, view, around) ?? path;
  return { camera: frameEstablishing(bounds, view, around), focus: bounds, ...AT_REST };
}
