import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CONTEXTUAL_MAX_MS } from '../../../camera/moves';
import { useLibraryHost } from '../../../host/library';
import type { LibraryEntry, PreviewImage } from '../../../library/types';
import { relativeTime } from '../../../lib/relativeTime';
import { Button } from '../../common/Button';
import { useFocusReturn } from '../../common/useFocusReturn';
import { usePreviewLook } from '../usePreviewLook';
import { titleKey } from '../../../library/titles';
import { titleKindOf, titleOf } from './model';

interface QuickLookProps {
  entries: readonly LibraryEntry[];
  at: number;
  /** Where the tile was on screen, for the overlay to grow from. */
  from: DOMRect | null;
  projectName: (id: string | undefined) => string | undefined;
  onMove: (at: number) => void;
  onOpen: (entry: LibraryEntry) => void;
  onClose: () => void;
}

/**
 * A closer look at one diagram without opening it (Space on a card): the whole drawing, not a tile's
 * frame, with where it is and when it was edited, and Open. ← and → move through the list; Escape
 * closes it and focus goes back to the card. It grows from its tile, and appears with no motion
 * at all where reduced motion is asked for.
 */
export function QuickLook({ entries, at, from, projectName, onMove, onOpen, onClose }: QuickLookProps) {
  useFocusReturn(true);
  const host = useLibraryHost();
  const { look, key } = usePreviewLook();
  const entry = entries[at];
  const [image, setImage] = useState<{ id: string; image: PreviewImage | null } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);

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
        <div className="dc-ws-quicklook-picture" style={shown?.background ? { backgroundColor: shown.background } : undefined}>
          {shown ? <img src={shown.url} alt={`The whole of ${titleOf(entry)}`} /> : <span className="dc-ws-quicklook-wait">{image ? 'This diagram can’t be shown here.' : 'Drawing it…'}</span>}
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
          <div className="dc-ws-quicklook-actions">
            <Button ref={openRef} variant="solid" icon="forward" onClick={() => onOpen(entry)}>
              Open
            </Button>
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
