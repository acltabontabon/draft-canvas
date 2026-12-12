import { FEEDBACK_MS } from '../camera/moves';
import { motionMs } from '../lib/motion';

/**
 * The beat between raising the opening veil (`ui/common/OpeningVeil.tsx`) and replacing the screen
 * under it. The veil fades in over what is being left (Home, the Library, another diagram), and
 * only once it covers is that screen swapped for the editor: leaving fades, as arriving does,
 * and neither is a cut.
 *
 * It is the one wait an open is given, the length of the veil's own fade (`--dc-dur-fast`), and it
 * is skipped wherever there is nothing to fade: no veil on screen (a session driven without the
 * app around it), or motion reduced, where the veil simply appears.
 */

/** Past the fade itself, so the swap lands under a veil that has finished and not on its last frame. */
const SETTLE_MS = 32;

let veils = 0;

/** The veil is mounted: opens wait for it to cover. Returns what says it is gone. */
export function veilOnScreen(): () => void {
  veils += 1;
  return () => {
    veils -= 1;
  };
}

/** Resolves once a veil raised now covers the screen: at once where there is none to wait for. */
export function veilCovers(): Promise<void> {
  const fade = veils > 0 ? motionMs(FEEDBACK_MS) : 0;
  if (fade === 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, fade + SETTLE_MS));
}
