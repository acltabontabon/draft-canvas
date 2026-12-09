import type { RefObject } from 'react';
import { compareVersions } from '../../lib/semver';
import { countsLine } from '../../releases/describe';
import { whatsNewStory } from '../../releases/productReleases';
import { versionFace } from '../../releases/standing';
import type { ProductRelease } from '../../releases/types';
import { EmptySketch } from './illustrations';
import { Highlights, ReleaseOpening, ReleaseWhen } from './parts';
import { ReleaseRow } from './Timeline';

/*
 * What's New: the release this copy is on, told as a release rather than listed as a changelog. The
 * feature release of the line leads, set as large as its number warrants, with what it said about
 * itself and the few things it is glad to tell; a fix release since then is a few lines above it.
 * Everything else that changed is one press away, in the release's own notes.
 */

/** A fix release: its number, when, and what it fixed, in a few lines. */
function Since({ release, installed, headingRef, onOpen }: { release: ProductRelease; installed: string; headingRef?: RefObject<HTMLHeadingElement | null>; onOpen: (version: string) => void }) {
  return (
    <section className="dc-whats-new-since" aria-label={`Version ${release.version}`}>
      <div className="dc-whats-new-since-head">
        <h3 className="dc-whats-new-since-version" ref={headingRef} tabIndex={-1} aria-label={`Version ${release.version}`}>
          {versionFace(release.version).number}
        </h3>
        <ReleaseWhen release={release} installed={installed} />
      </div>
      <div className="dc-whats-new-since-body">
        {release.summary && <p className="dc-whats-new-since-summary">{release.summary}</p>}
        <Highlights highlights={release.highlights} />
        <button type="button" className="dc-about-textlink" onClick={() => onOpen(release.version)}>
          Release notes <span className="dc-sr-only">for version {release.version}</span>
          <span aria-hidden="true"> →</span>
        </button>
      </div>
    </section>
  );
}

export function WhatsNewView({
  releases,
  installed,
  headingRef,
  onOpen,
  onHistory,
}: {
  /** The releases this copy may show, newest first. */
  releases: ProductRelease[];
  installed: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onOpen: (version: string) => void;
  onHistory: () => void;
}) {
  const story = whatsNewStory(releases);

  if (!story) {
    return (
      <div className="dc-about-empty">
        <EmptySketch />
        <h3 className="dc-about-empty-title" ref={headingRef} tabIndex={-1}>
          Nothing to tell yet
        </h3>
        <p>Version {installed} has no release notes of its own.</p>
      </div>
    );
  }

  const { lead, since } = story;
  const counted = countsLine(lead.counts);
  const earlier = releases.filter((release) => compareVersions(release.version, lead.version) < 0).slice(0, 3);

  return (
    <div className="dc-whats-new">
      {since.map((release, at) => (
        <Since key={release.version} release={release} installed={installed} headingRef={at === 0 ? headingRef : undefined} onOpen={onOpen} />
      ))}

      <article className="dc-whats-new-lead">
        <ReleaseOpening release={lead} installed={installed} headingRef={since.length === 0 ? headingRef : undefined} eyebrow={since.length > 0 ? 'Part of' : 'What’s new in'} />
        <Highlights highlights={lead.highlights} />
        <div className="dc-whats-new-more">
          <button type="button" className="dc-about-textlink dc-about-textlink--strong" onClick={() => onOpen(lead.version)}>
            Read the full release notes <span className="dc-sr-only">for version {lead.version}</span>
            <span aria-hidden="true"> →</span>
          </button>
          {counted && <span className="dc-whats-new-counted">{counted}</span>}
        </div>
      </article>

      {earlier.length > 0 && (
        <section className="dc-whats-new-earlier" aria-labelledby="dc-whats-new-earlier-title">
          <h4 className="dc-about-label" id="dc-whats-new-earlier-title">
            Before this
          </h4>
          <ol className="dc-chronicle-rows">
            {earlier.map((release) => (
              <li key={release.version}>
                <ReleaseRow release={release} installed={installed} onOpen={onOpen} />
              </li>
            ))}
          </ol>
          <button type="button" className="dc-about-textlink" onClick={onHistory}>
            All releases<span aria-hidden="true"> →</span>
          </button>
        </section>
      )}
    </div>
  );
}
