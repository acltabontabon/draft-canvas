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

/** The canvas on screen says how to read its camera. Returns how to take that back. */
export function provideCamera(read: () => Standing): () => void {
  reader = read;
  return () => {
    if (reader === read) reader = null;
  };
}

/** Where the camera is right now and how large its pane is, or `null` with no canvas on screen. */
export function cameraNow(): Standing | null {
  return reader ? reader() : null;
}
