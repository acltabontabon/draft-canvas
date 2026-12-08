import { useEffect, useMemo, useRef, type KeyboardEvent, type RefObject } from 'react';
import type { Channel } from '../../lib/channel';
import { formatReleaseDateCompact, formatReleaseMonth } from '../../lib/date';
import { isImeKeyEvent } from '../../lib/isEditableTarget';
import { releaseTitle } from '../../releases/describe';
import { groupReleasesByMonth } from '../../releases/productReleases';
import { searchReleases } from '../../releases/search';
import { isPreviewVersion, versionFace } from '../../releases/standing';
import type { ProductRelease } from '../../releases/types';
import { Icon } from '../common/Icon';
import { Loading } from '../common/DrawingLoader';
import { EmptySketch } from './illustrations';
import { InstalledVersion, NewerVersion } from './parts';
import { useReleaseNotes } from './useReleaseNotes';

/*
 * Release History: every release this copy can show, in the order they happened, grouped by the
 * month they shipped. A row is a release's number, what it was called and its day; its notes are
 * its own page, so the list stays a list however long the history gets. A release's weight on the
 * line is its number's own: a major release is set large, a fix is a quiet line.
 */

/**
 * One release on the line. Shared by the history and by the few rows under What's New, so a release
 * looks and opens the same wherever it is listed. `excerpt` is the line that matched a search, when
 * it is not one the row already shows.
 */
export function ReleaseRow({ release, installed, excerpt, onOpen }: { release: ProductRelease; installed: string; excerpt?: string; onOpen: (version: string) => void }) {
  const face = versionFace(release.version);
  const title = releaseTitle(release);
  const here = release.version === installed;
  const preview = isPreviewVersion(release.version);
  return (
    <button type="button" className="dc-chronicle-row" data-kind={face.kind} data-release={release.version} data-installed={here ? '' : undefined} onClick={() => onOpen(release.version)}>
      <span className="dc-chronicle-node" aria-hidden="true" />
      <span className="dc-chronicle-version">
        <span className="dc-sr-only">Version </span>
        {face.number}
        {face.pre && <span className="dc-chronicle-pre"> {face.pre}</span>}
      </span>
      <span className="dc-chronicle-words">
        {title && <span className="dc-chronicle-title">{title}</span>}
        {(here || preview) && (
          <span className="dc-chronicle-tags">
            {preview && <span className="dc-chronicle-tag">Preview</span>}
            {here && <span className="dc-chronicle-tag dc-release-installed">Installed</span>}
          </span>
        )}
        {excerpt && <span className="dc-chronicle-excerpt">{excerpt}</span>}
      </span>
      {release.date && <span className="dc-chronicle-date">{formatReleaseDateCompact(release.date)}</span>}
    </button>
  );
}

/** The month the history begins in, for the line under its title: the earliest release that says when it shipped. */
function since(releases: ProductRelease[]): string | null {
  const first = releases.findLast((release) => release.date)?.date;
  return first ? formatReleaseMonth(first.slice(0, 7)) : null;
}

export function HistoryView({
  releases,
  installed,
  channel,
  query,
  headingRef,
  onQuery,
  onOpen,
}: {
  /** The releases this copy may show, newest first. */
  releases: ProductRelease[];
  installed: string;
  channel: Channel;
  query: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onQuery: (query: string) => void;
  onOpen: (version: string) => void;
}) {
  // Asked for as the history opens: a search reads the notes too once they are here, and a
  // release's own page then opens with them already in hand.
  const { notes, failed } = useReleaseNotes();
  const matches = useMemo(() => searchReleases(releases, query, notes), [releases, query, notes]);
  const excerpts = useMemo(() => new Map(matches.map((match) => [match.release.version, match.excerpt])), [matches]);
  const groups = useMemo(() => groupReleasesByMonth(matches.map((match) => match.release)), [matches]);
  const list = useRef<HTMLDivElement>(null);
  const searching = query.trim() !== '';
  const began = since(releases);

  // Escape empties a search before it closes About, wherever in the dialog focus is. `Modal` leaves
  // Escape alone while the search field is marked (`data-dc-escape-local`); in the history it is
  // taken below, and from the section tabs, Close or the panel itself it arrives here instead, as it
  // does for `SessionScene`'s note. It used to do nothing at all from there.
  useEffect(() => {
    if (!searching) return;
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || isImeKeyEvent(event)) return;
      onQuery('');
      list.current?.querySelector<HTMLElement>('input')?.focus();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [searching, onQuery]);

  /** Up and down walk the line, from the search field into it and back; Home and End reach its ends. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // In the history, Escape stops here, so nothing behind the dialog takes it as well.
    if (event.key === 'Escape' && searching) {
      event.stopPropagation();
      onQuery('');
      list.current?.querySelector<HTMLElement>('input')?.focus();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || event.altKey || event.metaKey || event.ctrlKey) return;
    const target = event.target as HTMLElement;
    const inField = target instanceof HTMLInputElement;
    if (inField && event.key !== 'ArrowDown') return;
    const rows = Array.from(list.current?.querySelectorAll<HTMLElement>('[data-release]') ?? []);
    if (rows.length === 0) return;
    const at = rows.indexOf(target.closest<HTMLElement>('[data-release]') ?? target);
    const next =
      event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : inField ? 0 : event.key === 'ArrowDown' ? Math.min(rows.length - 1, at + 1) : at - 1;
    event.preventDefault();
    // Up from the first release is the search field again.
    if (next < 0) list.current?.querySelector<HTMLElement>('input')?.focus();
    else rows[next]!.focus();
  };

  return (
    <div className="dc-releases" ref={list} onKeyDown={onKeyDown}>
      <header className="dc-releases-head">
        <div className="dc-releases-head-words">
          <h3 className="dc-releases-title" ref={headingRef} tabIndex={-1}>
            Release History
          </h3>
          <p className="dc-releases-sub">
            {releases.length === 1 ? '1 release' : `${releases.length} releases`}
            {began ? ` since ${began}.` : '.'}
          </p>
        </div>
        <div className="dc-releases-standing">
          <InstalledVersion version={installed} channel={channel} />
          <NewerVersion channel={channel} />
        </div>
      </header>

      {releases.length > 0 && (
        <div className="dc-releases-search">
          <Icon name="search" size={14} />
          <input
            type="search"
            value={query}
            placeholder="Search releases"
            aria-label="Search releases"
            autoComplete="off"
            spellCheck={false}
            // `Modal` leaves Escape to whatever is marked so: a search is emptied before About closes.
            data-dc-escape-local={searching ? 'true' : undefined}
            onChange={(event) => onQuery(event.target.value)}
          />
          {searching && (
            <span className="dc-releases-count" role="status">
              {matches.length} of {releases.length}
            </span>
          )}
        </div>
      )}

      {searching && !notes && !failed && <Loading className="dc-releases-reading">Reading every release’s notes</Loading>}
      {searching && failed && <p className="dc-releases-reading">The full notes couldn’t be read, so this search is of titles and highlights.</p>}

      {groups.length === 0 ? (
        <div className="dc-about-empty">
          <EmptySketch />
          {searching ? (
            <>
              <p className="dc-about-empty-title">No release mentions “{query.trim()}”.</p>
              <button type="button" className="dc-about-textlink" onClick={() => onQuery('')}>
                Clear the search
              </button>
            </>
          ) : (
            <p className="dc-about-empty-title">No releases to show yet.</p>
          )}
        </div>
      ) : (
        <div className="dc-chronicle">
          {groups.map((group) => (
            <section key={group.month ?? 'undated'} className="dc-chronicle-month" aria-label={group.month ? formatReleaseMonth(group.month) : 'Not dated'}>
              <h4 className="dc-chronicle-month-title">{group.month ? formatReleaseMonth(group.month) : 'Not dated'}</h4>
              <ol className="dc-chronicle-rows">
                {group.releases.map((release) => (
                  <li key={release.version}>
                    <ReleaseRow release={release} installed={installed} excerpt={excerpts.get(release.version)} onOpen={onOpen} />
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
