import { useEffect, useState } from 'react';
import { prefersReducedMotion } from '../../../lib/motion';

/** How long "Saved" is read before it recedes. */
const SAVED_SHOWN_MS = 1600;
const SAVED_FADE_MS = 400;

/**
 * A word that is read for a moment and then recedes: "Saved", once a save lands. It never leaves
 * the label itself — a screen reader (and anything reading the corner's text) still finds it — it
 * only folds away, so the corner returns to its resting size. With motion reduced it stays folded.
 */
export function useRecede(arrived: boolean): 'shown' | 'fading' | 'hidden' {
  const [recede, setRecede] = useState<'shown' | 'fading' | 'hidden'>('hidden');
  useEffect(() => {
    if (!arrived || prefersReducedMotion()) return;
    const show = window.setTimeout(() => setRecede('shown'), 0);
    const fade = window.setTimeout(() => setRecede('fading'), SAVED_SHOWN_MS);
    const hide = window.setTimeout(() => setRecede('hidden'), SAVED_SHOWN_MS + SAVED_FADE_MS);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(fade);
      window.clearTimeout(hide);
      setRecede('hidden');
    };
  }, [arrived]);
  return recede;
}
