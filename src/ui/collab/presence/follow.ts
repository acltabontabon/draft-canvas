import { CAMERA_MS, easeOut } from '../../../camera/moves';
import type { View } from '../../../camera/view';
import type { FollowState } from '../../../collab/protocol';
import type { DepthPath } from '../../../depth/tree';
import { drawnLookup } from '../../../document/folding';
import { playbackFlowOf } from '../../../document/sequenceFlow';
import type { DraftDocument, DraftViewport } from '../../../document/types';
import { toldOf, type Told } from '../../../presentation/composition';
import { narrativeFootprint, PRESENTATION_INSETS } from '../../../presentation/insets';
import { regionFor, type NarrativeRegion } from '../../../presentation/narrativePlacement';
import { resolveFlowSteps } from '../../../presentation/useFlowPlayback';

/**
 * Following the presenter — the camera half, as pure arithmetic beside `presentation/framing.ts`.
 *
 * The presenter and the people following them look through windows of different sizes, so a raw
 * React Flow camera (`{ x, y, zoom }`, measured from the top-left corner of one window) would put
 * the presenter's subject in a different place on every screen. What travels in
 * `FollowState.viewport` is therefore measured from the *centre* of the presenter's view: the same
 * zoom, and the offset of the flow origin from the middle of the window. Each follower re-anchors
 * it on the middle of their own. Presentation framing composes every step around the centre of the
 * safe area (`frameStep`), so the subject lands in the middle of every follower's screen at the
 * size the presenter chose; a larger window shows more around it, a smaller one less.
 */

/** The camera as it travels: React Flow's camera re-measured from the middle of `view`. */
export function encodeFollowViewport(camera: DraftViewport, view: View): DraftViewport {
  return { x: camera.x - view.width / 2, y: camera.y - view.height / 2, zoom: camera.zoom };
}

/**
 * The camera that shows a follower with a window of `view` what the presenter is showing. Given the
 * presenter's own window, a smaller one zooms out until all of it fits — never in: a bigger screen
 * simply shows more around the subject.
 */
export function decodeFollowViewport(shared: DraftViewport, view: View, presenterView?: View): DraftViewport {
  const scale = presenterView ? Math.min(1, view.width / presenterView.width, view.height / presenterView.height) : 1;
  return { x: shared.x * scale + view.width / 2, y: shared.y * scale + view.height / 2, zoom: shared.zoom * scale };
}

export interface FollowMotion {
  duration: number;
  /** `'linear'` slides; `'smooth'` is d3's zoom flight, which pulls back to show where it is going. */
  interpolate: 'linear' | 'smooth';
  /** A glide that starts at speed and settles, so a stream of updates reads as one motion. */
  easeOut: boolean;
}

/** Updates arrive ~10 a second; each glide outlasts the gap to the next a little, so they chain.
 *  A length of its own (`camera/moves.ts`'s `follow`), and not the camera's glide, which shortens
 *  with the distance: the smallest of those ended before a late update came. */
const GLIDE_MS = CAMERA_MS.follow;
/** A cut across the diagram — a new step framed, a different room — gets a flight it can be read in:
 *  as long as the presenter's own camera takes to pull back to a whole flow (`camera/moves.ts`). */
const FLIGHT_MS = CAMERA_MS.overview;
/** Past this share of the view's diagonal, or this zoom ratio, a move is a flight rather than a glide. */
const FLIGHT_DISTANCE = 0.6;
const FLIGHT_ZOOM_RATIO = 1.6;

/**
 * How the follower's camera gets from `current` to `target`, or `null` when it is already there.
 * Small changes — the presenter panning, the tail of their own eased move — glide; a jump flies.
 */
export function followMotion(current: DraftViewport, target: DraftViewport, view: View): FollowMotion | null {
  const dx = target.x - current.x;
  const dy = target.y - current.y;
  const ratio = Math.max(target.zoom, current.zoom) / Math.max(1e-6, Math.min(target.zoom, current.zoom));
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && ratio < 1.001) return null;
  const flight = Math.hypot(dx, dy) > Math.hypot(view.width, view.height) * FLIGHT_DISTANCE || ratio > FLIGHT_ZOOM_RATIO;
  return flight
    ? { duration: FLIGHT_MS, interpolate: 'smooth', easeOut: false }
    : { duration: GLIDE_MS, interpolate: 'linear', easeOut: true };
}

/** Cubic ease-out: fast away, soft landing. The camera's own (`camera/moves.ts`). */
export { easeOut };

/**
 * The way from room `from` to room `to`: climb out to the depth the two share, then step into each
 * room after it. `exitTo` is `null` when no climbing is needed.
 */
export function roomRoute(from: DepthPath, to: DepthPath): { exitTo: number | null; enter: string[] } {
  let shared = 0;
  while (shared < from.length && shared < to.length && from[shared] === to[shared]) shared += 1;
  return { exitTo: shared < from.length ? shared : null, enter: to.slice(shared) };
}

/** The moment of the presenter's walkthrough a follower's canvas shows, as `flowPlayback` holds it. */
export interface FollowedPlayback {
  flowId: string;
  sequenceNodeId: string | undefined;
  step: number;
  stage: 'opening' | 'closing' | undefined;
  /** The presenter's choice of how much stays in the picture; `undefined` is all of it. */
  staging: 'isolation' | 'unfold' | undefined;
}

/**
 * Which moment the presenter is telling: the opening, a numbered step or the closing. A presenter
 * on an older version sends no stage, and its opening is the only moment with no step number.
 */
export function followedStage(presenter: Pick<FollowState, 'step' | 'stage'>): 'opening' | 'closing' | undefined {
  return presenter.stage ?? (presenter.step !== null && presenter.step < 1 ? 'opening' : undefined);
}

/**
 * The presenter's step as this copy of their room can show it, or `null` when there is nothing to
 * show: no flow chosen yet, or a flow (or its connectors) that has not arrived here. Never a flow
 * with no steps — playback's own reconciliation would put that straight back to the picker.
 */
export function followedPlayback(presenter: FollowState, document: Pick<DraftDocument, 'flows' | 'nodes' | 'edges'>): FollowedPlayback | null {
  if (presenter.step === null) return null;
  const flow = playbackFlowOf(document, presenter.flowId, presenter.sequenceNodeId);
  if (!flow) return null;
  const steps = resolveFlowSteps(flow, document.edges, document.nodes).length;
  if (steps === 0) return null;
  return {
    flowId: flow.id,
    sequenceNodeId: presenter.sequenceNodeId,
    step: Math.min(steps, Math.max(0, presenter.step)),
    stage: followedStage(presenter),
    staging: presenter.staging,
  };
}

/** What the words of a followed step keep off, and whether they are a scene's caption. */
export interface FollowedTold {
  told: Told;
  scene: boolean;
}

/**
 * What the words of the step a follower is shown keep off (`toldOf`, from the shapes alone: this
 * copy measures nothing of the presenter's drawing). A follower is shown the step by `flowPlayback`
 * alone, and nothing else worked this out, so the words stayed bottom left, over the step when it
 * was there. `null` at the opening, the closing, or with nothing shown: there are no step's words.
 */
export function followedTold(followed: FollowedPlayback | null, document: Pick<DraftDocument, 'flows' | 'nodes' | 'edges'>): FollowedTold | null {
  if (!followed || followed.stage || followed.step < 1) return null;
  const flow = playbackFlowOf(document, followed.flowId, followed.sequenceNodeId);
  const step = flow ? resolveFlowSteps(flow, document.edges, document.nodes)[followed.step - 1] : undefined;
  return step ? { told: toldOf(step, drawnLookup(document.nodes)), scene: !!step.scene } : null;
}

/** Where those words sit under `camera`, the one the follower's is going to; `current` with none to seat. */
export function followedRegion(followed: FollowedTold | null, camera: DraftViewport, view: View, current: NarrativeRegion): NarrativeRegion {
  if (!followed) return current;
  return regionFor(followed.told, camera, view, PRESENTATION_INSETS, narrativeFootprint(view, followed.scene), current);
}
