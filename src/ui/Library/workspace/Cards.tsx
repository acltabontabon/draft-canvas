import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import type { LibraryEntry } from '../../../library/types';
import { relativeTime } from '../../../lib/relativeTime';
import { Icon } from '../../common/Icon';
import { DiagramPreview } from '../DiagramPreview';
import { titleKindOf, titleOf } from './model';

/** The smallest a gallery card gets before a column goes. */
const CARD_MIN = 248;
const GAP = 24;
/** A card's text under its picture: title, where and when, and why it matched. */
const CARD_TEXT = 86;
const LIST_ROW = 48;
/** Rows drawn beyond the screen on either side, so scrolling never shows a gap. */
const OVERSCAN = 3;

export interface CardEvents {
  open(entry: LibraryEntry): void;
  quickLook(entry: LibraryEntry): void;
  menu(entry: LibraryEntry, at: { x: number; y: number }): void;
  /** A click with ⌘/Ctrl toggles one; with Shift selects from the last one picked. */
  select(entry: LibraryEntry, how: 'toggle' | 'range'): void;
  pointerDown?(event: PointerEvent<HTMLElement>, entry: LibraryEntry, element: HTMLElement): void;
}

interface CardsProps {
  entries: readonly LibraryEntry[];
  mode: 'grid' | 'list';
  selected: ReadonlySet<string>;
  /** Why each entry is here, when searching ("Shape “Checkout” · inside Orders"). */
  why: ReadonlyMap<string, string>;
  projectName: (id: string | undefined) => string | undefined;
  noteOf?: (entry: LibraryEntry) => string | null;
  events: CardEvents;
  scroller: RefObject<HTMLElement | null>;
  /** Where focus was in this list, kept by the Library across a trip to the editor. */
  focused: number;
  onFocused: (index: number) => void;
}

function useSize(ref: RefObject<HTMLElement | null>): { width: number; height: number; top: number } {
  const [size, setSize] = useState({ width: 0, height: 0, top: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight, top: element.scrollTop });
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    element.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer?.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, [ref]);
  return size;
}

/**
 * The Library's diagrams as a gallery of drawings or a compact list. Only the rows near the screen
 * are mounted, so a thousand diagrams scroll as lightly as ten; the keyboard moves across all of
 * them (arrows, Home, End), bringing a row on screen before focusing it.
 */
export function Cards({ entries, mode, selected, why, projectName, noteOf, events, scroller, focused, onFocused }: CardsProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const { height, top } = useSize(scroller);
  // The list's own width decides the columns: measured as it is laid out, and again on every resize.
  const inner = useSize(listRef).width;
  const columns = mode === 'list' ? 1 : Math.max(1, Math.floor((inner + GAP) / (CARD_MIN + GAP)));
  const cardWidth = mode === 'list' ? inner : (inner - GAP * (columns - 1)) / columns;
  const rowHeight = mode === 'list' ? LIST_ROW : Math.round(cardWidth * 0.6) + CARD_TEXT + GAP;
  const rows = Math.ceil(entries.length / columns);
  const offset = listRef.current ? listRef.current.offsetTop : 0;
  const first = Math.max(0, Math.floor((top - offset) / rowHeight) - OVERSCAN);
  const last = Math.min(rows, Math.ceil((top - offset + (height || 800)) / rowHeight) + OVERSCAN);
  const shown = entries.slice(first * columns, last * columns);
  const index = Math.min(focused, entries.length - 1);
  const wantFocus = useRef(false);

  const move = (to: number) => {
    const next = Math.max(0, Math.min(entries.length - 1, to));
    const element = scroller.current;
    if (element) {
      const rowTop = offset + Math.floor(next / columns) * rowHeight;
      if (rowTop < element.scrollTop) element.scrollTop = rowTop;
      else if (rowTop + rowHeight > element.scrollTop + element.clientHeight) element.scrollTop = rowTop + rowHeight - element.clientHeight;
    }
    wantFocus.current = true;
    onFocused(next);
  };
  useEffect(() => {
    if (!wantFocus.current) return;
    wantFocus.current = false;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"] .dc-ws-card-open`)?.focus({ preventScroll: true });
  });

  const onKeyDown = (event: KeyboardEvent<HTMLElement>, at: number, entry: LibraryEntry) => {
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns };
    if (event.key in step && !(mode === 'list' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight'))) {
      event.preventDefault();
      move(at + step[event.key]!);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      move(event.key === 'Home' ? 0 : entries.length - 1);
    } else if (event.key === ' ') {
      event.preventDefault();
      events.quickLook(entry);
    } else if ((event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      events.menu(entry, { x: rect.left + 16, y: rect.top + 16 });
    }
  };

  const onClick = (event: MouseEvent, entry: LibraryEntry) => {
    if (event.metaKey || event.ctrlKey) events.select(entry, 'toggle');
    else if (event.shiftKey) events.select(entry, 'range');
    else events.open(entry);
  };

  const card = (entry: LibraryEntry, at: number): ReactNode => {
    const title = titleOf(entry);
    // A name nobody gave it reads as one: quieter, and saying where it came from on hover.
    const named = titleKindOf(entry);
    const isSelected = selected.has(entry.id);
    // Where it is: its project, and the folder inside it when it is in one.
    const folder = entry.relPath?.includes('/') ? entry.relPath.slice(0, entry.relPath.lastIndexOf('/')) : '';
    const meta = [[projectName(entry.project), folder].filter(Boolean).join(' / '), relativeTime(entry.updatedAt)].filter(Boolean).join(' · ');
    const note = noteOf?.(entry);
    const reason = why.get(entry.id);
    return (
      <div
        key={entry.id}
        className="dc-ws-card"
        data-index={at}
        data-selected={isSelected ? '' : undefined}
        data-unavailable={entry.available ? undefined : ''}
        role="listitem"
        onContextMenu={(event) => {
          event.preventDefault();
          events.menu(entry, { x: event.clientX, y: event.clientY });
        }}
        onPointerDown={(event) => events.pointerDown?.(event, entry, event.currentTarget)}
      >
        <button
          type="button"
          // `dc-library-item`: the name the gallery's cards have always had, which tests and guides find them by.
          className="dc-ws-card-open dc-library-item"
          tabIndex={at === index ? 0 : -1}
          // Named by what it shows, in the order shown (spaces between the parts), so the name a person
          // hears and the words they see are the same.
          onFocus={() => {
            if (at !== focused) onFocused(at);
          }}
          onClick={(event) => onClick(event, entry)}
          onKeyDown={(event) => onKeyDown(event, at, entry)}
        >
          {mode === 'grid' && <DiagramPreview entryId={entry.id} shape={entry.shape} />}
          <span className="dc-ws-card-text">
            {/* One line under the drawing; a name too long for it is there in full on hover and to a screen reader. */}
            <span
              className="dc-ws-card-title dc-library-item-title"
              data-derived={named === 'authored' ? undefined : ''}
              title={named === 'derived' ? `${title} (named from its drawing)` : title.length > 40 ? title : undefined}
            >
              {entry.meta.pinned !== undefined && <Icon name="check" size={12} className="dc-ws-pin" />}
              {title}
            </span>{' '}
            {entry.meta.pinned !== undefined && <span className="dc-sr-only">pinned </span>}
            <span className="dc-ws-card-meta">
              {meta}
              {note && <>{' '}<span className="dc-ws-card-note">{note}</span></>}
              {!entry.available && <>{' '}<span className="dc-ws-card-note">Not where it was</span></>}
            </span>
            {reason && <>{' '}<span className="dc-ws-card-why">{reason}</span></>}
          </span>
        </button>
        <button
          type="button"
          className="dc-ws-card-check"
          aria-pressed={isSelected}
          aria-label={`Select ${title}`}
          tabIndex={-1}
          onClick={() => events.select(entry, 'toggle')}
        >
          {isSelected && <Icon name="check" size={12} />}
        </button>
        <button
          type="button"
          className="dc-ws-card-more"
          aria-label={`More for ${title}`}
          aria-haspopup="menu"
          tabIndex={-1}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            events.menu(entry, { x: rect.left, y: rect.bottom + 4 });
          }}
        >
          <Icon name="more" size={14} />
        </button>
      </div>
    );
  };

  return (
    <div ref={listRef} className="dc-ws-cards" data-mode={mode} role="list" aria-label="Diagrams" style={{ height: rows * rowHeight }}>
      <div
        className="dc-ws-cards-window"
        style={{
          transform: `translateY(${first * rowHeight}px)`,
          gridTemplateColumns: mode === 'grid' ? `repeat(${columns}, minmax(0, 1fr))` : undefined,
          gridAutoRows: `${rowHeight - (mode === 'grid' ? GAP : 0)}px`,
        }}
      >
        {shown.map((entry, i) => card(entry, first * columns + i))}
      </div>
    </div>
  );
}
