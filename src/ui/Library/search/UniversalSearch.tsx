import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { namedKey } from '../../../commands/chords';
import { openEntry, useLibraryHost } from '../../../host/library';
import type { SearchReply } from '../../../library/client';
import type { LibraryHost } from '../../../library/host';
import type { LibrarySnapshot } from '../../../library/types';
import { isImeKeyEvent } from '../../../lib/isEditableTarget';
import { useUiStore } from '../../../store/uiStore';
import { Icon, type IconName } from '../../common/Icon';
import { useFocusReturn } from '../../common/useFocusReturn';
import { coverageLine, matchedRanges, searchGroups, type SearchCommand, type SearchRow } from './results';
import './search.css';

const EMPTY: LibrarySnapshot = { entries: [], projects: [], collections: [], coverage: [], readOnly: true };

function useSnapshot(host: LibraryHost | null): LibrarySnapshot {
  return useSyncExternalStore(
    (listener) => host?.subscribe(listener) ?? (() => {}),
    () => host?.snapshot() ?? EMPTY,
  );
}

const ICONS: Record<SearchRow['kind'], IconName> = { diagram: 'file', inside: 'layers', project: 'folder', command: 'keyboard' };

function Marked({ query, text }: { query: string; text: string }) {
  const ranges = matchedRanges(query, text);
  if (ranges.length === 0) return <>{text}</>;
  const parts: ReactNode[] = [];
  let at = 0;
  ranges.forEach(([start, end], i) => {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(<mark key={i}>{text.slice(start, end)}</mark>);
    at = end;
  });
  parts.push(text.slice(at));
  return <>{parts}</>;
}

interface UniversalSearchProps {
  /** What can be run from here: navigation only (a new draft, open a file), never a change. */
  commands: readonly SearchCommand[];
  onOpenProject: (projectId: string) => void;
}

/**
 * The library's search (⌘K / Ctrl+K on Home and in the Library): diagrams by their names, the parts
 * inside them by their words, projects and the few commands Home has, grouped, each row saying why
 * it is there. Typing never waits on reading: a search runs ahead of the library worker's reading,
 * a newer one replaces one still waiting, and the footer says when not every diagram has been read.
 */
export function UniversalSearch(props: UniversalSearchProps) {
  const open = useUiStore((state) => state.universalSearchOpen);
  return open ? <SearchBody {...props} /> : null;
}

function SearchBody({ commands, onOpenProject }: UniversalSearchProps) {
  const host = useLibraryHost();
  const snapshot = useSnapshot(host);
  const close = () => useUiStore.getState().setUniversalSearchOpen(false);
  // What had focus when search opened gets it back when it closes without opening anything.
  useFocusReturn(true);
  const [query, setQuery] = useState('');
  const [reply, setReply] = useState<{ query: string; reply: SearchReply } | null>(null);
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host || !query.trim()) return;
    let live = true;
    void host.search(query, { limit: 40 }).then((next) => {
      if (live && next) setReply({ query, reply: next });
    });
    return () => {
      live = false;
    };
  }, [host, query]);

  const current = reply && reply.query === query ? reply.reply : null;
  const groups = useMemo(() => searchGroups(query, current, snapshot, commands), [query, current, snapshot, commands]);
  const rows = useMemo(() => groups.flatMap((group) => group.rows), [groups]);
  const coverage = query.trim() ? coverageLine(current, snapshot) : null;

  useEffect(() => {
    setHighlight((index) => Math.max(0, Math.min(index, rows.length - 1)));
  }, [rows.length]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [highlight, rows]);

  const choose = (row: SearchRow | undefined) => {
    if (!row) return;
    close();
    if (row.kind === 'diagram') void openEntry(row.entryId);
    else if (row.kind === 'inside') void openEntry(row.entryId, { elementId: row.elementId, room: row.room });
    else if (row.kind === 'project') onOpenProject(row.projectId);
    else row.command.run();
  };

  // Keys are heard on the window, before anything behind the dialog, as the editor's palette does:
  // wherever focus is, ↑↓ move, Enter opens and Escape closes, and nothing else hears them.
  const keys = useRef({ rows, highlight, choose });
  keys.current = { rows, highlight, choose };
  useEffect(() => {
    inputRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      // Enter confirming an IME conversion must not open the highlighted row.
      if (isImeKeyEvent(event)) return;
      const { rows, highlight, choose } = keys.current;
      const stop = () => {
        event.preventDefault();
        event.stopPropagation();
      };
      switch (event.key) {
        case 'Escape':
          stop();
          close();
          return;
        case 'ArrowDown':
          stop();
          setHighlight((index) => Math.min(rows.length - 1, index + 1));
          return;
        case 'ArrowUp':
          stop();
          setHighlight((index) => Math.max(0, index - 1));
          return;
        case 'Enter':
          stop();
          choose(rows[highlight]);
          return;
        case 'Tab':
          stop();
          return;
        default:
          if ((event.metaKey || event.ctrlKey) && namedKey(event).toLowerCase() === 'k') {
            stop();
            close();
          }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  let index = -1;
  return (
    <div className="dc-palette-backdrop dc-search-backdrop" onPointerDown={close}>
      <div
        className="dc-palette dc-search"
        role="dialog"
        aria-modal="true"
        aria-label="Search the library"
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => {
          if (event.target !== inputRef.current) event.preventDefault();
        }}
      >
        <div className="dc-palette-input">
          <Icon name="search" size={16} className="dc-palette-input-icon" />
          <input
            ref={inputRef}
            autoFocus
            type="text"
            value={query}
            placeholder="Find a diagram, a shape, a project…"
            spellCheck={false}
            autoComplete="off"
            role="combobox"
            aria-expanded={rows.length > 0}
            aria-autocomplete="list"
            aria-label="Search the library"
            aria-controls="dc-search-list"
            aria-activedescendant={rows[highlight] ? `dc-search-row-${highlight}` : undefined}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlight(0);
            }}
          />
        </div>
        <span className="dc-sr-only" role="status">
          {query.trim() && current ? `${rows.length} ${rows.length === 1 ? 'result' : 'results'}` : ''}
        </span>
        {query.trim() && current && rows.length === 0 && (
          <div className="dc-palette-empty">
            Nothing here goes by that name.<span> Try part of a word, or another name for it.</span>
          </div>
        )}
        <div id="dc-search-list" ref={listRef} className="dc-palette-list dc-search-list" role="listbox" hidden={rows.length === 0}>
          {groups.map((group) => (
            <Fragment key={group.label}>
              <div className="dc-palette-group" aria-hidden="true">
                {group.label}
              </div>
              {group.rows.map((row) => {
                index += 1;
                const at = index;
                return (
                  <div
                    key={row.key}
                    id={`dc-search-row-${at}`}
                    role="option"
                    aria-selected={at === highlight}
                    className="dc-palette-row dc-search-row"
                    onPointerMove={() => {
                      if (highlight !== at) setHighlight(at);
                    }}
                    onClick={() => choose(row)}
                  >
                    <Icon name={ICONS[row.kind]} size={15} className="dc-search-row-icon" />
                    <span className="dc-search-row-text">
                      <span className="dc-palette-title">
                        <Marked query={query} text={row.title} />
                      </span>
                      <span className="dc-search-why">{row.why}</span>
                    </span>
                  </div>
                );
              })}
            </Fragment>
          ))}
        </div>
        <div className="dc-palette-footer dc-search-footer">
          <span aria-hidden="true">
            <kbd>↑</kbd>
            <kbd>↓</kbd> move <kbd>↵</kbd> open <kbd>esc</kbd> close
          </span>
          {coverage && <span className="dc-search-coverage">{coverage}</span>}
        </div>
      </div>
    </div>
  );
}
