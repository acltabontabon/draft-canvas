import type { ReactNode, RefObject } from 'react';
import { desktopStore } from '../../desktop/store';
import { useDesktopState } from '../../desktop/useDesktop';
import { formatReleaseDate } from '../../lib/date';
import { installedLine, isPreviewVersion, newerLine, newerOf, versionFace, type Newer as Known } from '../../releases/standing';
import type { ProductRelease, ProductReleaseHighlight } from '../../releases/types';
import type { Channel } from '../../lib/channel';
import { useUiStore } from '../../store/uiStore';
import { ReleaseSketch } from './illustrations';
import { hasReleaseSketch } from './sketchNames';

/** A link that leaves the app: a new tab on the web, the system browser on the desktop (`useHostDocument`). */
export function OutLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  return (
    <a className={className} href={href} target="_blank" rel="noreferrer">
      {children}
      <span className="dc-sr-only"> (opens in your browser)</span>
    </a>
  );
}

/** When a release shipped, and what this copy has to do with it: said in words, never by colour alone. */
export function ReleaseWhen({ release, installed, long = true }: { release: ProductRelease; installed: string; long?: boolean }) {
  const facts = [
    release.date ? formatReleaseDate(release.date, long ? 'long' : 'short') : null,
    isPreviewVersion(release.version) ? 'Preview' : null,
  ].filter((fact): fact is string => fact !== null);
  const here = release.version === installed;
  if (facts.length === 0 && !here) return null;
  return (
    <p className="dc-release-when">
      {facts.join(' · ')}
      {here && (
        <>
          {facts.length > 0 && <span className="dc-release-when-sep"> · </span>}
          <span className="dc-release-installed">Installed</span>
        </>
      )}
    </p>
  );
}

/**
 * A release's own opening: its number set as a title, when it shipped, and whatever it said about
 * itself (a headline, an introduction, a drawing). How large it is set follows the number alone: a
 * major release is an occasion, a fix is a line. A release that said nothing is just its number and
 * date, and reads as complete.
 */
export function ReleaseOpening({
  release,
  installed,
  headingRef,
  eyebrow,
  edition = false,
  settled = false,
}: {
  release: ProductRelease;
  installed: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  eyebrow?: string;
  /** It opens an edition (`EditionFolio`): its drawing is given the room an occasion warrants. */
  edition?: boolean;
  /** Its drawing has been made once already in this visit: it is simply there, not drawn again. */
  settled?: boolean;
}) {
  const face = versionFace(release.version);
  const drawn = hasReleaseSketch(release.illustration);
  return (
    <header
      className="dc-release-opening"
      data-kind={face.kind}
      data-drawn={drawn ? '' : undefined}
      data-edition={edition ? '' : undefined}
      data-settled={settled ? '' : undefined}
    >
      <div className="dc-release-opening-words">
        {eyebrow && (
          <p className="dc-about-eyebrow" aria-hidden="true">
            {eyebrow}
          </p>
        )}
        <h3 className="dc-release-face" ref={headingRef} tabIndex={-1} aria-label={`${eyebrow ? `${eyebrow} ` : ''}version ${release.version}`}>
          <span className="dc-release-face-number">{face.number}</span>
          {face.pre && <span className="dc-release-face-pre">{face.pre}</span>}
        </h3>
        <ReleaseWhen release={release} installed={installed} />
        {release.summary && <p className="dc-release-headline">{release.summary}</p>}
        {release.introduction?.split(/\n{2,}/).map((paragraph) => (
          <p key={paragraph} className="dc-release-intro">
            {paragraph}
          </p>
        ))}
      </div>
      {drawn && <ReleaseSketch name={release.illustration} />}
    </header>
  );
}

/**
 * What a release is glad to tell: each highlight's name and, where it has one, a sentence. `brief`
 * is the names alone, for a fix release's few lines and for the top of a release's own page.
 */
export function Highlights({ highlights, brief = false }: { highlights: ProductReleaseHighlight[]; brief?: boolean }) {
  if (highlights.length === 0) return null;
  return (
    <ul className="dc-release-highlights" data-brief={brief ? '' : undefined}>
      {highlights.map((highlight) => (
        <li key={highlight.title}>
          <strong>{highlight.title}</strong>
          {!brief && highlight.description && <p>{highlight.description}</p>}
        </li>
      ))}
    </ul>
  );
}

/**
 * What is known about a newer version, and the one thing to do about it. Nothing where nothing is
 * known: the installed version is never called the latest for want of news.
 */
function NewerNote({ newer, channel, onAct }: { newer: Known | null; channel: Channel; onAct: (kind: 'reload' | 'update') => void }) {
  const line = newerLine(newer, installedLine('', channel).channel);
  if (!line) return null;
  return (
    <p className="dc-about-newer" data-news={line.action ? '' : undefined}>
      {line.text}
      {line.action && (
        <>
          {' '}
          <button
            type="button"
            className="dc-about-textlink"
            onClick={() => onAct(line.action!.kind)}
            title={line.action.kind === 'reload' ? 'Saves your work, then reloads this tab with the new version' : undefined}
          >
            {line.action.label}
          </button>
        </>
      )}
    </p>
  );
}

function WebNewer({ channel }: { channel: Channel }) {
  const updateReady = useUiStore((state) => state.updateReady);
  const activateUpdate = useUiStore((state) => state.activateUpdate);
  return <NewerNote newer={newerOf(updateReady, null)} channel={channel} onAct={activateUpdate} />;
}

function DesktopNewer({ channel }: { channel: Channel }) {
  const { update } = useDesktopState();
  return (
    <NewerNote
      newer={newerOf(false, update)}
      channel={channel}
      onAct={() => {
        // The update has a panel of its own; About steps aside for it instead of sitting under it.
        useUiStore.getState().setAboutOpen(false);
        desktopStore.update({ updateOpen: true });
      }}
    />
  );
}

/** What this copy knows of anything newer: the desktop app from its updater, the web app from a build already fetched. */
export function NewerVersion({ channel }: { channel: Channel }) {
  return __DESKTOP__ ? <DesktopNewer channel={channel} /> : <WebNewer channel={channel} />;
}

/** The version that is running and its channel, as one line. */
export function InstalledVersion({ version, channel }: { version: string; channel: Channel }) {
  const line = installedLine(version, channel);
  return (
    <span className="dc-about-version">
      {/* Set as a version and a small label; said as one sentence, since a label alone reads as a stray word. */}
      <span aria-hidden="true">
        {line.text}
        {line.channel && (
          <span className="dc-about-channel" data-channel={channel}>
            {line.channel}
          </span>
        )}
      </span>
      <span className="dc-sr-only">{line.spoken}</span>
    </span>
  );
}
