import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { editionSetting } from '../../commands/whatsNew';
import type { Channel } from '../../lib/channel';
import { supportDestination, type SupportDestination } from '../../lib/support';
import { CHANNEL, PRODUCT } from '../../product';
import { SECTIONS, backLabel, placeName, scrollOf, sectionOf, startJourney, travel, type Section } from '../../releases/navigation';
import { applicableReleases, hasUnreadRelease, whatsNewStory } from '../../releases/productReleases';
import type { ProductRelease } from '../../releases/types';
import { useCollabStore } from '../../store/collabStore';
import { useUiStore } from '../../store/uiStore';
import { Modal } from '../common/Modal';
import { AboutView } from './AboutView';
import { ReleaseView } from './ReleaseView';
import { HistoryView } from './Timeline';
import { WhatsNewView } from './WhatsNewView';
import './about.css';

/*
 * About, as one place: what Draft Canvas is, what is new in it, and every release it has had.
 *
 * Three sections named in the dialog's own heading, a press apart, in a panel that keeps one size
 * whatever it shows. A release's notes are a page of their own, opened from What's New or from
 * the history and going back to whichever it came from, at the line it was left on. Where someone
 * is, and how they got there, is `releases/navigation.ts`; this draws it, and puts scroll and
 * focus where each move leaves them.
 */

export function AboutDialog({ diagramOpen = false }: { diagramOpen?: boolean }) {
  const open = useUiStore((state) => state.aboutOpen);
  // Mounted only while open, so every open starts where it was asked to rather than on whatever
  // release the last visit drilled into.
  return open ? <AboutExperience diagramOpen={diagramOpen} /> : null;
}

export interface AboutExperienceProps {
  /** The version that is running. */
  installed?: string;
  channel?: Channel;
  /** The releases this copy may show, newest first. */
  releases?: ProductRelease[];
  support?: SupportDestination | null;
  /** A diagram is on screen behind About, not Home: decides what an edition's chapters offer to try. */
  diagramOpen?: boolean;
}

/** The release with this version among those listed. */
const find = (releases: ProductRelease[], version: string) => releases.find((release) => release.version === version);

export function AboutExperience({
  installed = PRODUCT.version,
  channel = CHANNEL,
  releases: given,
  support = supportDestination(PRODUCT.support),
  diagramOpen = false,
}: AboutExperienceProps) {
  const setOpen = useUiStore((state) => state.setAboutOpen);
  const lastSeen = useUiStore((state) => state.lastSeenProductRelease);
  const markSeen = useUiStore((state) => state.markProductReleaseSeen);
  const releases = useMemo(() => given ?? applicableReleases(installed), [given, installed]);

  const [journey, move] = useReducer(travel, undefined, () => startJourney(useUiStore.getState().aboutView));
  const { place } = journey;
  const section = sectionOf(place);
  const placeKey = place.kind === 'release' ? `release:${place.version}` : place.kind;
  const unread = hasUnreadRelease(lastSeen, releases);

  // What an edition's chapters may offer here: read as it stands, so a window resized or a session
  // joined behind the dialog changes what is offered, not what a press does.
  const readOnly = useUiStore((state) => state.readOnly);
  const viewerFor = useUiStore((state) => state.viewerFor);
  const workspace = useUiStore((state) => state.workspace);
  const role = useCollabStore((state) => state.role);
  const setting = useMemo(() => editionSetting(diagramOpen, { readOnly, viewerFor, workspace }, role), [diagramOpen, readOnly, viewerFor, workspace, role]);
  // The chapter someone was on, and whether the opening has been drawn: kept while About is open.
  const [chapter, setChapter] = useState(0);
  const [openingSeen, setOpeningSeen] = useState(false);
  const sawOpening = useCallback(() => setOpeningSeen(true), []);
  const edition = useMemo(
    () => ({ setting, chapter, onTurn: setChapter, seen: openingSeen, onSeen: sawOpening }),
    [setting, chapter, openingSeen, sawOpening],
  );

  const scroller = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const scrollTop = () => scroller.current?.scrollTop ?? 0;

  // Reading What's New is what acknowledges it, however it was reached.
  useEffect(() => {
    if (place.kind === 'whats-new') markSeen();
  }, [place.kind, markSeen]);

  // Each move ends with the page where it belongs and focus on what was reached: a section where
  // it was left, a release at its top; coming back from a release, on the row that opened it.
  // Skipped for the first place, where `Modal` has just put focus on the dialog itself.
  const arrived = useRef(false);
  useLayoutEffect(() => {
    const view = scroller.current;
    if (!view) return;
    view.scrollTop = scrollOf(journey);
    if (!arrived.current) {
      arrived.current = true;
      return;
    }
    const row = journey.returnedFrom ? Array.from(view.querySelectorAll<HTMLElement>('[data-release]')).find((one) => one.dataset.release === journey.returnedFrom) : undefined;
    (row ?? heading.current)?.focus({ preventScroll: true });
    // The place alone decides: a search typed on the way does not move focus off its field.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [placeKey]);

  const go = (to: Section) => move({ type: 'go', section: to, scrollTop: scrollTop() });
  const open = (version: string) => move({ type: 'open', version, scrollTop: scrollTop() });
  const back = backLabel(place);

  return (
    <Modal
      title={placeName(place)}
      width={800}
      onClose={() => setOpen(false)}
      className="dc-modal-about"
      header={
        <nav className="dc-about-sections" aria-label="About">
          {SECTIONS.map((one) => (
            <button key={one.id} type="button" className="dc-about-section" aria-current={section === one.id ? 'page' : undefined} onClick={() => go(one.id)}>
              {one.id === 'history' ? (
                <span>
                  <span className="dc-about-wide">Release </span>History
                </span>
              ) : (
                one.label
              )}
              {one.id === 'whats-new' && unread && (
                <>
                  <span className="dc-release-dot" aria-hidden="true" />
                  <span className="dc-sr-only">, new</span>
                </>
              )}
            </button>
          ))}
        </nav>
      }
    >
      <div
        key={placeKey}
        ref={scroller}
        className="dc-about-view"
        data-direction={journey.direction}
        data-place={place.kind}
        onKeyDown={(event) => {
          // The way a browser goes back, for a page that has somewhere to go back to.
          if (back && event.altKey && event.key === 'ArrowLeft') {
            event.preventDefault();
            move({ type: 'back' });
          }
        }}
      >
        {place.kind === 'about' && (
          <AboutView
            installed={installed}
            channel={channel}
            latest={whatsNewStory(releases)?.lead ?? null}
            unread={unread}
            support={support}
            headingRef={heading}
            onWhatsNew={() => go('whats-new')}
            onHistory={() => go('history')}
          />
        )}
        {place.kind === 'whats-new' && (
          <WhatsNewView
            releases={releases}
            installed={installed}
            headingRef={heading}
            edition={edition}
            onOpen={open}
            onHistory={() => go('history')}
          />
        )}
        {place.kind === 'history' && (
          <HistoryView
            releases={releases}
            installed={installed}
            channel={channel}
            query={journey.query}
            headingRef={heading}
            onQuery={(query) => move({ type: 'search', query })}
            onOpen={open}
          />
        )}
        {place.kind === 'release' && (
          <ReleaseView
            release={find(releases, place.version)}
            releases={releases}
            installed={installed}
            backLabel={back ?? 'Release History'}
            headingRef={heading}
            onBack={() => move({ type: 'back' })}
            onTurn={(version) => move({ type: 'turn', version })}
          />
        )}
      </div>
    </Modal>
  );
}
