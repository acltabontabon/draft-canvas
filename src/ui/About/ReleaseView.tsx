import { useMemo, type RefObject } from 'react';
import { readArticle } from '../../releases/article';
import { countsOf } from '../../releases/describe';
import { versionFace } from '../../releases/standing';
import type { ProductRelease } from '../../releases/types';
import { Loading } from '../common/DrawingLoader';
import { Icon } from '../common/Icon';
import { Article } from './Article';
import { EmptySketch } from './illustrations';
import { Highlights, OutLink, ReleaseOpening } from './parts';
import { useReleaseNotes } from './useReleaseNotes';

/*
 * One release, in full: its opening, what it was glad to tell in short, and then its notes set as
 * an article. A fix release is a few lines and a major one is long; both are the same page. The
 * way back is a bar that stays at the top however far the notes have been read, and says where it
 * goes.
 */

export function ReleaseView({
  release,
  releases,
  installed,
  backLabel,
  headingRef,
  onBack,
  onTurn,
}: {
  /** The release to read, or undefined when its version is not one this copy knows. */
  release: ProductRelease | undefined;
  /** The releases this copy may show, newest first: where the neighbours come from. */
  releases: ProductRelease[];
  installed: string;
  /** The section this was opened from, as the way back names it. */
  backLabel: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onBack: () => void;
  onTurn: (version: string) => void;
}) {
  const { notes, failed, retry } = useReleaseNotes();
  const parts = release ? notes?.[release.version] : undefined;
  const sections = useMemo(() => (release && parts ? readArticle(parts, release.version) : []), [release, parts]);
  const at = release ? releases.indexOf(release) : -1;
  const newer = at > 0 ? releases[at - 1] : undefined;
  const older = at >= 0 ? releases[at + 1] : undefined;
  const kinds = countsOf(release?.counts);

  return (
    <div className="dc-release">
      <div className="dc-release-bar">
        <button type="button" className="dc-release-back" onClick={onBack}>
          <Icon name="back" size={13} />
          <span>
            <span className="dc-sr-only">Back to</span> {backLabel}
          </span>
        </button>
        {(newer || older) && (
          <nav className="dc-release-turn" aria-label="Neighbouring releases">
            {newer && (
              <button type="button" className="dc-about-textlink" onClick={() => onTurn(newer.version)}>
                <span aria-hidden="true">↑ </span>Newer <span className="dc-release-turn-version">{versionFace(newer.version).number}</span>
              </button>
            )}
            {older && (
              <button type="button" className="dc-about-textlink" onClick={() => onTurn(older.version)}>
                <span aria-hidden="true">↓ </span>Older <span className="dc-release-turn-version">{versionFace(older.version).number}</span>
              </button>
            )}
          </nav>
        )}
      </div>

      {!release ? (
        <div className="dc-about-empty">
          <EmptySketch />
          <h3 className="dc-about-empty-title" ref={headingRef} tabIndex={-1}>
            That release isn’t one this copy knows
          </h3>
          <p>It may be newer than the version installed here.</p>
        </div>
      ) : (
        <article className="dc-release-page">
          <ReleaseOpening release={release} installed={installed} headingRef={headingRef} />

          {kinds.length > 0 && (
            <p className="dc-release-kinds">
              {kinds.map((kind) => (
                <span key={kind.category} data-category={kind.category}>
                  {kind.count} {kind.label.toLowerCase()}
                </span>
              ))}
            </p>
          )}

          {release.highlights.length > 0 && (
            <section className="dc-release-short" aria-labelledby="dc-release-short-title">
              <h4 className="dc-about-label" id="dc-release-short-title">
                In short
              </h4>
              {/* With the notes to read below, the names are enough; without them, the sentences are all there is. */}
              <Highlights highlights={release.highlights} brief={sections.length > 0} />
            </section>
          )}

          {sections.length > 0 ? (
            <Article sections={sections} />
          ) : !notes && !failed ? (
            <Loading className="dc-release-waiting">Opening the full notes</Loading>
          ) : failed ? (
            <div className="dc-release-waiting">
              <p>The full notes couldn’t be opened just now. What’s above is kept with the app.</p>
              <button type="button" className="dc-about-textlink" onClick={retry}>
                Try again
              </button>
            </div>
          ) : (
            release.highlights.length === 0 && <p className="dc-release-waiting">Nothing was written down for this release.</p>
          )}

          {release.changelogUrl && (
            <footer className="dc-release-foot">
              <OutLink className="dc-about-textlink" href={release.changelogUrl}>
                Version {release.version} in the changelog on GitHub<span aria-hidden="true"> ↗</span>
              </OutLink>
            </footer>
          )}
        </article>
      )}
    </div>
  );
}
