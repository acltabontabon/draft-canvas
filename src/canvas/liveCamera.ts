import type { View } from '../camera/view';
import type { DraftViewport } from '../document/types';

/**
 * Where the camera really is, for code that holds no React Flow hook: the commands that step into
 * a shape and back out are called with a shape's id and nothing else.
 *
 * `editorStore.liveViewport` cannot answer this. It hears a person's own gestures and nothing else
 * (`Canvas`'s `onMoveEnd`): never one of the app's moves, and nothing at all while presenting. A
 * view arrived at by Fit, a jump or a step of a presentation would be remembered as wherever the
 * last drag happened to end. React Flow owns the camera, so the canvas that holds it says where it
 * is; with no canvas on screen (a test, a headless caller) there is no answer, and the caller falls
 * back on what the document has.
 */
export interface Standing {
  camera: DraftViewport;
  /** The canvas pane's size. Zero until React Flow has measured it. */
  view: View;
}

let reader: (() => Standing) | null = null;
let placer: ((camera: DraftViewport) => void) | null = null;

/**
 * The camera a move in flight is going to, and until when it is still on its way. React Flow
 * reports the camera mid-flight, so a room left during a glide (or right after a room change that
 * had no picture to fly, where the camera itself is animated) was remembered at some point along
 * the way: a view nobody chose, and nothing to come back to. While a move the app started is under
 * way, where the camera "is" is where that move ends. The same reasoning as `useFlowPlayback`'s
 * `intended` camera, for the same reason.
 */
let heading: { camera: DraftViewport; until: number } | null = null;

const now = (): number => (typeof performance === 'undefined' ? Date.now() : performance.now());

/** The app has sent the camera to `camera`, over `ms` (as it will be taken: after reduced motion). */
export function headingTo(camera: DraftViewport, ms: number): void {
  heading = ms > 0 ? { camera, until: now() + ms } : null;
}

/**
 * The camera is where it is: a person's own hand on it, or a move that set it at once, ends
 * whatever the app had under way.
 */
export function settle(): void {
  heading = null;
}

/** Where a camera reported as `camera` should be taken to be: where its move ends, while one is in flight. */
export function settled(camera: DraftViewport): DraftViewport {
  if (heading && now() < heading.until) return heading.camera;
  heading = null;
  return camera;
}

/** The canvas on screen says how to read its camera, and how to set it. Returns how to take that back. */
export function provideCamera(read: () => Standing, place: (camera: DraftViewport) => void = () => {}): () => void {
  reader = read;
  placer = place;
  return () => {
    if (reader === read) reader = placer = null;
  };
}

/**
 * Stops a move of the app's own where it has got to, for a gesture that measures on the canvas. The view
 * slides to keep new words in the window; a corner pulled before it had arrived changed the shape by
 * the slide as well, and cut off a paragraph's last line. A slide's zoom dips a hair on its way, which
 * would leave every line a little soft: it is held at the zoom the move was going to.
 */
export function holdStill(): void {
  const going = heading && now() < heading.until ? heading.camera.zoom : undefined;
  heading = null;
  if (!reader || !placer) return;
  const { camera } = reader();
  placer(going !== undefined && Math.abs(going - camera.zoom) < 0.01 ? { ...camera, zoom: going } : camera);
}

/**
 * Where the camera is and how large its pane is, or `null` with no canvas on screen. With a move of
 * the app's own in flight, where that move ends (`headingTo`).
 */
export function cameraNow(): Standing | null {
  if (!reader) return null;
  const { camera, view } = reader();
  return { camera: settled(camera), view };
}
