import { useState } from 'react';
import { readPreference, writePreference } from '../../lib/preferences';
import { PRODUCT } from '../../product';
import { useUiStore } from '../../store/uiStore';
import { Button } from '../common/Button';
import { BROUGHT_AT_PREFERENCE, PREVIEW_INTRO_PREFERENCE, READY_FOR_STABLE_PREFERENCE, stableCanTakeThis } from './transferPreferences';
import './preview-intro.css';


/**
 * The first visit to Draft Canvas Preview: what this place is, that its diagrams live apart from
 * the everyday ones, and the way back to Stable. Shown once, in Home's notice slot, never over a
 * canvas; one click puts it away for good.
 */
export function PreviewIntro({ hasDiagrams = false }: { hasDiagrams?: boolean }) {
  const [seen, setSeen] = useState(() => readPreference(PREVIEW_INTRO_PREFERENCE) !== null);
  if (seen) return hasDiagrams ? <ReadyForStable /> : null;
  const dismiss = () => {
    writePreference(PREVIEW_INTRO_PREFERENCE, '1');
    setSeen(true);
  };
  return (
    <section className="dc-preview-intro" aria-labelledby="dc-preview-intro-title">
      <p className="dc-preview-intro-eyebrow" aria-hidden="true">
        Preview
      </p>
      <h2 id="dc-preview-intro-title" className="dc-preview-intro-title">
        A little ahead of what’s next.
      </h2>
      <p className="dc-preview-intro-body">
        You’re using Draft Canvas Preview. Explore upcoming features before they reach Stable.
      </p>
      <p className="dc-preview-intro-body">
        Your Preview workspace is separate from your everyday diagrams. Some features and file formats may
        still change.
      </p>
      <div className="dc-preview-intro-actions">
        <Button variant="solid" onClick={dismiss}>
          Start exploring
        </Button>
        <a className="dc-preview-intro-link" href={PRODUCT.web.app} target="_blank" rel="noopener noreferrer">
          Open Stable
        </a>
        <a className="dc-preview-intro-link dc-preview-intro-link--quiet" href={PRODUCT.links.feedback} target="_blank" rel="noopener noreferrer">
          Send feedback
        </a>
      </div>
    </section>
  );
}

/** Once Stable can take Preview's diagrams: one quiet offer to bring them, until put away. */
function ReadyForStable() {
  // Put away for this version, or already acted on: Bring to Stable stays in the Library and ⌘K.
  const [dismissed, setDismissed] = useState(() => readPreference(READY_FOR_STABLE_PREFERENCE) === PRODUCT.version || readPreference(BROUGHT_AT_PREFERENCE) !== null);
  if (dismissed || !stableCanTakeThis()) return null;
  const dismiss = () => {
    writePreference(READY_FOR_STABLE_PREFERENCE, PRODUCT.version);
    setDismissed(true);
  };
  return (
    <section className="dc-preview-intro" aria-labelledby="dc-ready-for-stable-title">
      <p className="dc-preview-intro-eyebrow" aria-hidden="true">
        Preview
      </p>
      <h2 id="dc-ready-for-stable-title" className="dc-preview-intro-title">
        Ready for Stable?
      </h2>
      <p className="dc-preview-intro-body">The latest stable release is available. Bring your Preview diagrams with you and continue where you left off.</p>
      <div className="dc-preview-intro-actions">
        <Button variant="solid" icon="forward" onClick={() => useUiStore.getState().setBringToStableOpen(true)}>
          Bring to Stable
        </Button>
        <button type="button" className="dc-preview-intro-link dc-preview-intro-link--quiet dc-preview-intro-button" onClick={dismiss}>
          Keep exploring
        </button>
      </div>
    </section>
  );
}
