import { useEffect } from 'react';
import { coarsePointer } from '../../../lib/pointer';
import { useUiStore } from '../../../store/uiStore';

/** How long the controls wait, with no pointer or key, before resting. */
export const REST_AFTER_MS = 2800;

/**
 * Lets the presentation's controls rest while the presenter talks: nothing moved, nothing pressed
 * for a while, and they fade back until the first movement, keypress or focus. One idea of "the
 * chrome is resting" (`presentation.idle`) for everything that fades, written to the store only on
 * the flip, never per pointer frame (`setPresentation` refuses an unchanged write).
 *
 * `held` keeps them up whatever the clock says: a menu is open, a note is being read, the camera
 * is in the presenter's hands and the way back is one of the controls. So does a finger: with no
 * pointer to move there is nothing to bring faded controls back short of pressing where they were,
 * so on a coarse pointer they never rest. Hover and keyboard focus are the stylesheet's to hold
 * (`:hover`, `:focus-within`), which knows them without a listener.
 */
export function useChromeRest(active: boolean, held: boolean): void {
  useEffect(() => {
    if (!active) return;
    const ui = () => useUiStore.getState();
    if (held || coarsePointer()) {
      ui().setPresentation({ idle: false });
      return;
    }
    let timer = 0;
    const rest = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => ui().setPresentation({ idle: true }), REST_AFTER_MS);
    };
    const wake = () => {
      ui().setPresentation({ idle: false });
      rest();
    };
    window.addEventListener('pointermove', wake, { passive: true });
    window.addEventListener('pointerdown', wake, { passive: true });
    window.addEventListener('keydown', wake);
    rest();
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', wake);
      ui().setPresentation({ idle: false });
    };
  }, [active, held]);
}
