import { useEffect, useState } from 'react';
import { CONTEXTUAL_MAX_MS } from '../../camera/moves';
import { veilOnScreen } from '../../store/openingCover';
import { useUiStore } from '../../store/uiStore';
import { LoadingMark } from './DrawingLoader';

/**
 * How long the veil waits for a canvas that never says it is drawn before lifting anyway. Only a
 * hang guard: whatever is under it (a message, a canvas that could not measure) is better seen
 * than covered for good.
 */
const OPENING_HANG_MS = 8000;

/**
 * What a diagram arrives behind. From the moment one is on its way (`uiStore.opening`) the canvas
 * ground fades in over the screen being left, and only once it covers is that screen replaced
 * (`store/openingCover.ts`); the mark and the diagram's name show once the wait is long enough to
 * read them; the editor is fetched, mounted, measured and fitted underneath; and when the canvas
 * says it is drawn (`canvas/OpeningWatch.tsx`) the veil dissolves. Without it an open was a cut
 * from Home to a canvas still assembling: shapes first, connectors a frame or two later.
 *
 * One element from start to finish, mounted beside the screens, never inside the editor, so the
 * mark keeps its place and its beat while everything under it is replaced.
 *
 * It is paint only and never takes the pointer: the editor answers the moment it can, and the
 * dissolve plays over one that already does. The one wait it asks for is its own fade in.
 */
export function OpeningVeil() {
  const opening = useUiStore((state) => state.opening);
  // What is on screen: kept through the dissolve, after `opening` itself has been cleared.
  const [shown, setShown] = useState(opening);
  const [leaving, setLeaving] = useState(false);
  if (opening && (shown !== opening || leaving)) {
    setShown(opening);
    setLeaving(false);
  } else if (!opening && shown && !leaving) {
    setLeaving(true);
  }

  // While this is mounted an open waits for the fade in before it replaces the screen.
  useEffect(() => veilOnScreen(), []);

  useEffect(() => {
    if (!opening) return;
    const id = window.setTimeout(() => useUiStore.getState().endOpening(opening.id), OPENING_HANG_MS);
    return () => window.clearTimeout(id);
  }, [opening]);

  useEffect(() => {
    if (!leaving) return;
    // The dissolve is `--dc-dur-slow` (`app.css`), the same number under its other name.
    const id = window.setTimeout(() => {
      setShown(null);
      setLeaving(false);
    }, CONTEXTUAL_MAX_MS);
    return () => window.clearTimeout(id);
  }, [leaving]);

  if (!shown) return null;
  return (
    <div className="dc-opening-veil" data-leaving={leaving ? '' : undefined} role="status" aria-busy={!leaving} aria-label={`Opening ${shown.title}`}>
      <div className="dc-opening-card" aria-hidden="true">
        <LoadingMark />
        <p className="dc-opening-word">Opening</p>
        <p className="dc-opening-title">{shown.title}</p>
      </div>
    </div>
  );
}
