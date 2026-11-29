import { samePath, type DepthPath } from '../depth/tree';
import { useUiStore } from '../store/uiStore';
import type { AskedLanding } from './depthCamera';

/**
 * The landing asked for the room at `path` (`uiStore.arrival`), taken so it is used exactly once.
 *
 * Two things can land a room: the picture of stepping through a shape (`DepthTransition`) and, with
 * no picture to fly or under reduced motion, the canvas's own room camera. Whichever gets there
 * first takes it, and the other finds nothing and frames the room as it always did.
 *
 * One asked for another room is left where it is: a jump across the file passes through rooms on
 * the way, each of which lands before the one the camera was worked out for.
 */
export function takeArrival(path: DepthPath): AskedLanding | null {
  const ui = useUiStore.getState();
  const arrival = ui.arrival;
  if (!arrival || !samePath(arrival.path, path)) return null;
  ui.setArrival(null);
  return { camera: arrival.camera, ...(arrival.show ? { show: arrival.show } : {}), ...(arrival.refit ? { refit: arrival.refit } : {}) };
}
