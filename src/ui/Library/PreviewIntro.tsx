import { useState } from 'react';
import { readPreference, writePreference } from '../../lib/preferences';
import { PRODUCT } from '../../product';
import { Button } from '../common/Button';
import './preview-intro.css';

/** Set once the intro has been dismissed, in Preview's own storage. */
export const PREVIEW_INTRO_PREFERENCE = 'preview-intro-seen';

/**
 * The first visit to Draft Canvas Preview: what this place is, that its diagrams live apart from
 * the everyday ones, and the way back to Stable. Shown once, in Home's notice slot, never over a
 * canvas; one click puts it away for good.
 */
export function PreviewIntro() {
  const [seen, setSeen] = useState(() => readPreference(PREVIEW_INTRO_PREFERENCE) !== null);
  if (seen) return null;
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
