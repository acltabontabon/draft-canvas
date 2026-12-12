import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CONTEXTUAL_MAX_MS } from '../../../camera/moves';
import { useLibraryHost } from '../../../host/library';
import type { LibraryEntry, PreviewImage } from '../../../library/types';
import { relativeTime } from '../../../lib/relativeTime';
import { Button } from '../../common/Button';
import { Loading, LoadingMark } from '../../common/DrawingLoader';
import { useFocusReturn } from '../../common/useFocusReturn';
import { usePreviewLook } from '../usePreviewLook';
import type { DraftDocument } from '../../../document/types';
import { parseDocument } from '../../../document/validate';
import { titleKey } from '../../../library/titles';
import { relatedKey, relationsOf } from './relations';
import { versionsOf, versionText, type Version } from './versions';
import { titleKindOf, titleOf } from './model';

interface QuickLookProps {
  entries: readonly LibraryEntry[];
  at: number;
  /** Where the tile was on screen, for the overlay to grow from. */
  from: DOMRect | null;
  projectName: (id: string | undefined) => string | undefined;
  onMove: (at: number) => void;
  onOpen: (entry: LibraryEntry) => void;
  /** Shows what relates to this diagram, in the Library's Connections. */
  onConnections?: (entry: LibraryEntry) => void;
  /** Opens a saved version as a new diagram beside this one (the host's own way to make one). */
  onOpenVersion?: (entry: LibraryEntry, document: DraftDocument, at: number) => void;
  onClose: () => void;
}

/**
 * A closer look at one diagram without opening it (Space on a card): the whole drawing, not a tile's
 * frame, with where it is and when it was edited, and Open. ← and → move through the list; Escape
 * closes it and focus goes back to the card. It grows from its tile, and appears with no motion
 * at all where reduced motion is asked for.
 */
export function QuickLook({ entries, at, from, projectName, onMove, onOpen, onConnections, onOpenVersion, onClose }: QuickLookProps) {
  useFocusReturn(true);
  const host = useLibraryHost();
  const { look, key } = usePreviewLook();
  const entry = entries[at];
  const [image, setImage] = useState<{ id: string; image: PreviewImage | null } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  // Related (#288): the same part names or the same connected source, each with its reason. Shown
  // only when there is one; a dismissed one stays dismissed for this diagram. Project neighbours
  // are left to Connections: in Quick Look they would say only what the card already does.
  const [related, setRelated] = useState<{ id: string; rows: { entry: LibraryEntry; why: string }[] } | null>(null);
  useEffect(() => {
    if (!host || !entry || entry.organizable === false) return;
    let live = true;
    const id = entry.id;
    void relationsOf(host, entry).then((relations) => {
      if (!live) return;
      const rows = new Map<string, { entry: LibraryEntry; why: string[] }>();
      for (const relation of relations) {
        if (relation.kind === 'project') continue;
        const row = rows.get(relation.entry.id) ?? { entry: relation.entry, why: [] };
        row.why.push(relation.why);
        rows.set(relation.entry.id, row);
      }
      setRelated({ id, rows: [...rows.values()].slice(0, 5).map((row) => ({ entry: row.entry, why: row.why.join('; ') })) });
    });
    return () => {
      live = false;
    };
  }, [host, entry]);

  // Versions: asked for, then listed; one picked is drawn here as it was, read-only.
  const [versions, setVersions] = useState<{ id: string; list: Version[] | null } | null>(null);
  const [past, setPast] = useState<{ id: string; version: Version; url: string | null; background?: string; document: DraftDocument } | null>(null);
  // What is being looked at now, read when a version's drawing comes back: a value captured with
  // the request would only ever equal itself.
  const lookingAt = useRef<{ id: string | undefined; version: string | null }>({ id: entry?.id, version: null });
  useEffect(() => {
    lookingAt.current = { id: entry?.id, version: null };
    setVersions(null);
    setPast(null);
  }, [entry?.id]);
  /** Back to the diagram as it is now: a version still being drawn is no longer wanted. */
  const leavePast = () => {
    lookingAt.current.version = null;
    setPast(null);
  };
  useEffect(() => () => {
    if (past?.url) URL.revokeObjectURL(past.url);
  }, [past]);
  const showVersions = () => {
    if (!entry) return;
    const id = entry.id;
    setVersions({ id, list: null });
    void versionsOf(entry, host).then((list) => setVersions((now) => (now?.id === id ? { id, list } : now)));
  };
  const showVersion = async (version: Version) => {
    if (!entry || !host) return;
    const id = entry.id;
    lookingAt.current.version = version.oid;
    const still = () => lookingAt.current.id === id && lookingAt.current.version === version.oid;
    const text = await versionText(entry, host, version.oid);
    let parsed: unknown = null;
    try {
      parsed = text === null ? null : JSON.parse(text);
    } catch {
      parsed = null;
    }
    const read = parsed === null ? null : parseDocument(parsed);
    if (!read?.ok || !still()) return;
    // Drawn on the library worker like every preview, never on the page's thread.
    const drawn = await host.draw(read.document, look);
    // Moved on meanwhile (another diagram, another version): this drawing is no longer wanted.
    if (!still()) return;
    const url = drawn ? URL.createObjectURL(new Blob([drawn.svg], { type: 'image/svg+xml' })) : null;
    setPast({ id, version, url, ...(drawn?.background ? { background: drawn.background } : {}), document: read.document });
  };

  useEffect(() => {
    if (!host || !entry) return;
    let live = true;
    void host.preview(entry.id, { ...look, whole: true }, key).then((next) => {
      if (live) setImage({ id: entry.id, image: next });
    });
    return () => {
      live = false;
    };
  }, [host, entry, look, key]);

  useLayoutEffect(() => {
    openRef.current?.focus({ preventScroll: true });
    const element = panel.current;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (!element || !from || reduced || typeof element.animate !== 'function') return;
    const to = element.getBoundingClientRect();
    const scale = Math.min(from.width / to.width, from.height / to.height);
    element.animate(
      [
        { transform: `translate(${from.left + from.width / 2 - (to.left + to.width / 2)}px, ${from.top + from.height / 2 - (to.top + to.height / 2)}px) scale(${scale})`, opacity: 0.4 },
        { transform: 'none', opacity: 1 },
      ],
      // A contextual move: it grows out of the card it was asked from. The curve is `--dc-ease-out`.
      { duration: CONTEXTUAL_MAX_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    );
    // Once, as it opens: moving to the next diagram changes the drawing, not where the panel is.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === ' ') {
        if (event.key === ' ' && (event.target as HTMLElement | null)?.tagName === 'BUTTON' && event.target !== openRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        event.stopPropagation();
        onMove(Math.max(0, Math.min(entries.length - 1, at + (event.key === 'ArrowRight' ? 1 : -1))));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [at, entries.length, onClose, onMove]);

  if (!entry) return null;
  const shown = image && image.id === entry.id ? image.image : null;
  const meta = [projectName(entry.project), `edited ${relativeTime(entry.updatedAt)}`, entry.meta.openedAt ? `opened ${relativeTime(entry.meta.openedAt)}` : ''].filter(Boolean).join(' · ');
  return (
    <div className="dc-ws-quicklook-backdrop" onPointerDown={onClose}>
      <div
        ref={panel}
        className="dc-ws-quicklook"
        role="dialog"
        aria-modal="true"
        aria-label={`Quick Look: ${titleOf(entry)}`}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="dc-ws-quicklook-picture" style={(past ? past.background : shown?.background) ? { backgroundColor: past ? past.background : shown?.background } : undefined}>
          {past && past.id === entry.id ? (
            past.url ? (
              <img src={past.url} alt={`${titleOf(entry)} as it was ${relativeTime(past.version.at)}`} />
            ) : (
              <span className="dc-ws-quicklook-wait">This version can’t be drawn here.</span>
            )
          ) : shown ? (
            <img src={shown.url} alt={`The whole of ${titleOf(entry)}`} />
          ) : (
            <span className="dc-ws-quicklook-wait">{!image && <LoadingMark size="line" />}{image ? 'This diagram can’t be shown here.' : 'Drawing it…'}</span>
          )}
          {versions?.id === entry.id && (
            <aside className="dc-ws-versions" aria-label="Saved versions">
              {versions.list === null ? (
                <Loading className="dc-ws-versions-note">Reading its history…</Loading>
              ) : versions.list.length === 0 ? (
                <p className="dc-ws-versions-note">No saved versions of this diagram on this device.</p>
              ) : (
                <ul>
                  <li>
                    <button type="button" aria-current={!past ? 'true' : undefined} onClick={leavePast}>
                      <span>As it is now</span>
                    </button>
                  </li>
                  {versions.list.map((version) => (
                    <li key={version.oid}>
                      <button type="button" aria-current={past?.version.oid === version.oid ? 'true' : undefined} onClick={() => void showVersion(version)}>
                        <span>{new Date(version.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
                        {version.message && <span className="dc-ws-versions-message">{version.message}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </aside>
          )}
        </div>
        <div className="dc-ws-quicklook-text">
          <h2 className="dc-ws-quicklook-title" data-derived={titleKindOf(entry) === 'authored' ? undefined : ''}>
            {titleOf(entry)}
          </h2>
          {/* A name from the drawing is offered, never kept unasked: Use keeps it as the diagram's name in the library (the file is untouched). */}
          {titleKindOf(entry) === 'derived' && entry.organizable !== false && host && (
            <p className="dc-ws-quicklook-suggest">
              Named from its drawing.
              <Button variant="quiet" onClick={() => void host.update([{ op: 'setTitle', ids: [entry.id], text: titleOf(entry) }])}>
                Use this name
              </Button>
              <Button variant="quiet" onClick={() => void host.update([{ op: 'dismiss', ids: [entry.id], key: titleKey(entry.facts!.suggestion!) }])}>
                Dismiss
              </Button>
            </p>
          )}
          <p className="dc-ws-quicklook-meta">{meta}</p>
          {related?.id === entry.id && related.rows.length > 0 && host && (
            <section className="dc-ws-related" aria-label="Related diagrams">
              <h3 className="dc-ws-related-title">Related</h3>
              <ul>
                {related.rows.map((row) => (
                  <li key={row.entry.id}>
                    <button type="button" className="dc-ws-related-open" onClick={() => onOpen(row.entry)}>
                      <span className="dc-ws-related-name">{titleOf(row.entry)}</span> <span className="dc-ws-related-why">{row.why}</span>
                    </button>
                    <button
                      type="button"
                      className="dc-ws-related-dismiss"
                      aria-label={`Not related: ${titleOf(row.entry)}`}
                      title="Not related"
                      onClick={() => void host.update([{ op: 'dismiss', ids: [entry.id], key: relatedKey(row.entry.id) }])}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="dc-ws-quicklook-actions">
            <Button ref={openRef} variant="solid" icon="forward" onClick={() => onOpen(entry)}>
              Open
            </Button>
            {entry.organizable !== false && onConnections && (
              <Button variant="quiet" icon="flow" onClick={() => onConnections(entry)}>
                Connections
              </Button>
            )}
            {entry.organizable !== false && (
              <Button variant="quiet" icon="timeline" aria-expanded={versions?.id === entry.id} onClick={() => (versions?.id === entry.id ? (setVersions(null), leavePast()) : showVersions())}>
                Versions
              </Button>
            )}
            {past && past.id === entry.id && onOpenVersion && (
              <Button variant="quiet" icon="copy" onClick={() => onOpenVersion(entry, past.document, past.version.at)}>
                Open this version as a copy
              </Button>
            )}
            <Button variant="quiet" onClick={onClose}>
              Close
            </Button>
            <span className="dc-ws-quicklook-hint" aria-hidden="true">
              ← → for the next one
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
