import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Preset } from '../../lib/presets';
import { rank, type RankedEntry } from '../../commands/fuzzy';
import { commandsFor, warmCopyExports } from '../../commands/registry';
import { frequencyBonus, recentIds, recordUse } from '../../commands/history';
import { JUMP_LIMIT, JUMP_RANK_PENALTY, jumpCommands } from '../../commands/search';
import { junctionJumpCommands } from '../../commands/junctions';
import {
  GROUP_LABELS,
  isStage,
  type Command,
  type CommandOption,
  type CommandStage,
} from '../../commands/types';
import { useCommandContext } from '../../commands/useCommandContext';
import type { DraftNode } from '../../document/types';
import { MOD_SYMBOL, ariaShortcut } from '../../lib/platform';
import type { FlowPlaybackController } from '../../presentation/useFlowPlayback';
import { fileOf, useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import { Icon } from '../common/Icon';
import { handOffFocus, useFocusReturn } from '../common/useFocusReturn';
import { isImeKeyEvent } from '../../lib/isEditableTarget';
import { useOtherDiagrams } from './useOtherDiagrams';

interface CommandPaletteProps {
  createAt: (preset: Preset, position: { x: number; y: number }) => DraftNode | null;
  createAtPointer: (preset: Preset) => DraftNode | null;
  playback: FlowPlaybackController;
  onPresent: (flowId?: string, sequenceNodeId?: string) => void;
}

/** How many recently used commands lead an empty palette. */
const RECENT_SHOWN = 5;

/** A row in the list: a top-level command, or one option of a two-step command's stage. */
type Entry = Command | (CommandOption & { group?: undefined });

/**
 * The ⌘K command surface. One searchable list that adapts to what's selected, so a
 * developer narrating a system can keep talking and keep typing: `serv` adds a service, `conn`
 * connects it, `spot` spotlights it. Deterministic and offline — every row is a thin call onto a
 * store action that already exists (see `commands/registry.ts`); the palette owns nothing but
 * the list, the query, and the highlight.
 *
 * Deliberately not built on `Modal`: a title bar and close button are exactly the chrome a
 * palette shouldn't have. It borrows `Modal`'s conventions instead — a capture-phase Escape
 * that stops before `EditorScreen`'s own Escape cascade, a backdrop that closes on pointer-down,
 * `role="dialog"` — and `ContextMenu`'s keyboard mechanics (a ref for the highlight so the
 * listener is registered once per open, not once per keystroke).
 */
export function CommandPalette(props: CommandPaletteProps) {
  const open = useUiStore((state) => state.commandPaletteOpen);
  // The body subscribes to the whole document so an open palette re-lists as it changes; mounting
  // it only while open keeps every drag frame from re-rendering a palette nobody can see, and
  // makes each open a fresh start.
  return open ? <CommandPaletteBody {...props} /> : null;
}

function CommandPaletteBody({ createAt, createAtPointer, playback, onPresent }: CommandPaletteProps) {
  useEffect(warmCopyExports, []);
  const setOpen = useUiStore((state) => state.setCommandPaletteOpen);
  const setQuickConnect = useUiStore((state) => state.setQuickConnect);
  // Reactive slices only so an open palette re-lists as the world changes underneath it — the
  // rest of the store is read live at call time via `getState()` inside `buildContext`.
  const mode = useEditorStore((state) => state.mode);
  const selection = useEditorStore((state) => state.selection);
  const document = useEditorStore((state) => state.document);
  // The jump rows reach every room, not just the one on screen, so they need the file as well.
  const path = useEditorStore((state) => state.path);
  const outer = useEditorStore((state) => state.outer);
  const focus = useEditorStore((state) => state.focus);
  const flowPlayback = useEditorStore((state) => state.flowPlayback);
  const selectedFlowId = useEditorStore((state) => state.selectedFlowId);
  const buildContext = useCommandContext({ createAt, createAtPointer, playback, onPresent });

  // Whatever had focus (a toolbar button, the canvas) when ⌘K was pressed gets it back on close —
  // shared with `Modal` so the two dialogs can't drift on this.
  const returnFocusTo = useFocusReturn(true);

  // Read once, on the open that carried it: the body remounts per open, so this is that open's
  // starting point and nothing else.
  const [query, setQuery] = useState(() => useUiStore.getState().commandPaletteQuery);
  // A picker handed over with the open (`uiStore.commandPaletteStage`) is where this one starts,
  // read once like the query. Backspace steps out of it to the command list, as from any stage.
  const [stage, setStage] = useState<CommandStage | null>(() => useUiStore.getState().commandPaletteStage);
  // The top-level command that opened the current stage — what history records once one of its
  // options actually runs, so "Connect to… → Ledger" counts as one use of "Connect to…".
  const [stageRoot, setStageRoot] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const highlightRef = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Three memos, so a keystroke only re-ranks: the commands follow the reactive slices above, the
  // jump rows follow the file (they reach every room, which is the expensive part on a big file),
  // and only the ranking follows the query. One memo over all of it rebuilt both lists per key.
  const commands = useMemo<Command[] | null>(
    () => (stage ? null : commandsFor(buildContext())),
    // The reactive slices are what make this recompute; they aren't read here directly.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [stage, buildContext, mode, selection, document, path, outer, focus, flowPlayback, selectedFlowId],
  );
  // Jump rows answer a typed query only, so browsing never builds them.
  const searching = query.trim().length > 0;
  // Not while presenting: a jump selected the shape and left a guided flow (or its room) behind,
  // where the palette otherwise offers only presentation commands. Linked Junctions are the
  // exception: following one is how a presenter moves to where the story continues, and it
  // selects nothing.
  const jumps = useMemo<Entry[] | null>(() => {
    if (stage || !searching) return null;
    const file = fileOf({ document, path, outer });
    const junctions = junctionJumpCommands(file);
    return mode === 'present' ? junctions : [...jumpCommands(document, { file, path }), ...junctions];
  }, [stage, searching, mode, document, path, outer]);

  // Other diagrams found by the library's search, under this diagram's own rows; not while presenting.
  const others = useOtherDiagrams(query, !stage && searching && mode !== 'present');

  const rows = useMemo<RankedEntry<Entry>[]>(() => {
    if (stage) return rank(query, stage.options);
    if (!commands) return [];
    if (!query.trim()) {
      // Browsing: the last few commands that still apply lead, then everything in its group.
      // The same command listed twice is deliberate — "Recent" is a shortcut, not a move.
      const byId = new Map(commands.map((command) => [command.id, command]));
      const recent: Entry[] = recentIds()
        .map((id) => byId.get(id))
        .filter((command): command is Command => command !== undefined)
        .slice(0, RECENT_SHOWN)
        .map((command) => ({ ...command, group: 'recent' as const }));
      return rank('', [...recent, ...commands]);
    }
    // Searching: named elements answer a typed query too, ranked alongside commands (slightly
    // handicapped, see `JUMP_RANK_PENALTY`) and capped so a big canvas never floods the list.
    // Frequently used commands get a small nudge — never enough to beat a better text match.
    const groupOf = (entry: Entry) => ('group' in entry ? entry.group : undefined);
    const ranked = rank(query, [...commands, ...(jumps ?? [])], (entry) =>
      groupOf(entry) === 'jump' ? -JUMP_RANK_PENALTY : frequencyBonus(entry.id),
    );
    let shown = 0;
    const here = ranked.filter((row) => (groupOf(row.entry) === 'jump' ? shown++ < JUMP_LIMIT : true));
    // Already ranked by the library's own tiers, so listed as found rather than ranked again.
    return [...here, ...others.rows.map((entry) => ({ entry, score: 0, indices: [] }))];
  }, [stage, query, commands, jumps, others.rows]);

  // Nothing else may keep competing for the keyboard. (State starts fresh on its own: the body
  // only exists while the palette is open.)
  useEffect(() => {
    setQuickConnect(null);
    // The menu owned that preview; it goes with the menu — same pairing `EditorScreen`'s
    // `dismissQuickConnect` and `Canvas`'s `onMoveStart` use, so a drop-ghost from an abandoned
    // Quick Connect can't outlive the menu it belongs to just because ⌘K opened over it instead.
    if (useUiStore.getState().continuation?.trigger === 'drop') useUiStore.getState().setContinuation(null);
    // Synchronous, not deferred to a frame: a backgrounded tab may not paint a frame for a
    // while, and the first keystroke must land in this input, not on the canvas behind it.
    inputRef.current?.focus();
  }, [setQuickConnect]);

  useEffect(() => {
    highlightRef.current = highlight;
  }, [highlight]);

  // Keep the highlight on a real row when the list shrinks underneath it.
  useEffect(() => {
    // Floored at 0 as well: an index that once went negative must not stay there.
    setHighlight((index) => Math.max(0, Math.min(index, rows.length - 1)));
  }, [rows.length]);

  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    // Optional call: jsdom has no scrollIntoView.
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [highlight, rows]);

  const run = useCallback(
    (entry: Entry) => {
      const ctx = buildContext();
      // A stage of commands (a menu's **More…**) is not one command's argument: what was chosen is.
      const root = stageRef.current?.commands ? entry.id : (stageRootRef.current ?? entry.id);
      // Close first: a command that opens another dialog must not end up underneath this one,
      // and a command that throws must never leave the overlay stuck open.
      // A dialog this command opens is mounted in the same render that closes the palette.
      handOffFocus(inputRef.current, returnFocusTo.current);
      setOpen(false);
      let result: void | CommandStage;
      try {
        result = entry.run(ctx);
      } catch (error) {
        ctx.ui.notify(error instanceof Error ? error.message : 'That command failed.', 'error');
        return;
      }
      // A command that opens the palette on a picker from any surface (`openCommandPaletteOn`) has
      // just handed one over; taken here, since this body is already open and will not remount.
      const next = isStage(result) ? result : useUiStore.getState().commandPaletteStage;
      if (next) {
        // Same event, so React batches this with the close above: the palette never blinks —
        // it just swaps its list for the stage's options and shows the breadcrumb.
        setStage(next);
        setStageRoot(root);
        setQuery('');
        setHighlight(0);
        setOpen(true);
        return;
      }
      // Only a real command earns a place in history — a jump target is a place, not an action.
      if (!root.startsWith('jump-') && !root.startsWith('elsewhere-')) recordUse(root);
    },
    [buildContext, returnFocusTo, setOpen],
  );

  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const stageRootRef = useRef(stageRoot);
  stageRootRef.current = stageRoot;
  const queryRef = useRef(query);
  queryRef.current = query;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Enter confirming an IME conversion in the search box must not run the highlighted row.
      if (isImeKeyEvent(event)) return;
      const meta = event.metaKey || event.ctrlKey;
      if (meta && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        return;
      }
      switch (event.key) {
        case 'Escape':
          event.preventDefault();
          event.stopPropagation();
          if (stageRef.current) {
            setStage(null);
            setStageRoot(null);
            setQuery('');
            setHighlight(0);
          } else {
            setOpen(false);
          }
          return;
        case 'ArrowDown':
          event.preventDefault();
          event.stopPropagation();
          // Floored at 0: on an empty list `length - 1` is -1, and a negative highlight survives
          // the list refilling, leaving no row selected for Enter.
          setHighlight((index) => Math.max(0, Math.min(rowsRef.current.length - 1, index + 1)));
          return;
        case 'ArrowUp':
          event.preventDefault();
          event.stopPropagation();
          setHighlight((index) => Math.max(0, index - 1));
          return;
        case 'Home':
        case 'End':
          if (queryRef.current) return; // let the input move its caret
          event.preventDefault();
          setHighlight(event.key === 'Home' ? 0 : Math.max(0, rowsRef.current.length - 1));
          return;
        case 'Enter': {
          event.preventDefault();
          event.stopPropagation();
          const row = rowsRef.current[highlightRef.current];
          if (row) run(row.entry);
          return;
        }
        case 'Backspace':
          // An empty query inside a stage: step back out of it, like a breadcrumb.
          if (stageRef.current && !queryRef.current) {
            event.preventDefault();
            event.stopPropagation();
            setStage(null);
            setStageRoot(null);
            setHighlight(0);
          }
          return;
        case 'Tab':
          event.preventDefault();
          event.stopPropagation();
          return;
        default:
          return;
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [run, setOpen]);

  const placeholder = stage
    ? 'Filter…'
    : mode === 'present'
      ? 'Next step, previous step, exit…'
      : 'Type a command, or a name to jump to…';

  return (
    <div className="dc-palette-backdrop" onPointerDown={() => setOpen(false)}>
      <div
        className="dc-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Commands"
        onPointerDown={(event) => event.stopPropagation()}
        // A click on the panel's padding or footer would otherwise take focus off the search box and
        // drop it on the page, where typing goes nowhere and Tab is swallowed.
        onMouseDown={(event) => {
          if (event.target !== inputRef.current) event.preventDefault();
        }}
      >
        <div className="dc-palette-input">
          <Icon name="search" size={16} className="dc-palette-input-icon" />
          {stage && <span className="dc-palette-stage">{stage.prompt}</span>}
          <input
            ref={inputRef}
            autoFocus
            type="text"
            value={query}
            placeholder={placeholder}
            spellCheck={false}
            autoComplete="off"
            role="combobox"
            aria-expanded={rows.length > 0}
            aria-autocomplete="list"
            aria-label={stage ? stage.prompt : 'Search commands'}
            aria-controls="dc-palette-list"
            aria-activedescendant={rows[highlight] ? `dc-palette-row-${highlight}` : undefined}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlight(0);
            }}
          />
        </div>

        {/* Outside the listbox — only options belong in one — and said aloud as the query changes. */}
        <span className="dc-sr-only" role="status">
          {query.trim() ? `${rows.length} ${rows.length === 1 ? 'result' : 'results'}` : ''}
        </span>
        {rows.length === 0 && (
          <div className="dc-palette-empty">
            {stage ? 'No matching options.' : 'No matching commands.'}
            <span> {stage ? 'Clear the search, or press Backspace to go back.' : 'Try another word — add, export, present — or press Esc to close.'}</span>
          </div>
        )}
        <div id="dc-palette-list" ref={listRef} className="dc-palette-list" role="listbox" hidden={rows.length === 0}>
          {rows.map(({ entry, indices }, index) => {
            const group = 'group' in entry ? entry.group : undefined;
            const previous = rows[index - 1]?.entry;
            const previousGroup = previous && 'group' in previous ? previous.group : undefined;
            const showHeader = !searching && group !== undefined && group !== previousGroup;
            return (
              <div key={`${group ?? 'stage'}:${entry.id}`}>
                {showHeader && (
                  <div className="dc-palette-group" aria-hidden="true">
                    {GROUP_LABELS[group]}
                  </div>
                )}
                <div
                  id={`dc-palette-row-${index}`}
                  role="option"
                  aria-selected={index === highlight}
                  aria-keyshortcuts={ariaShortcut(entry.shortcut)}
                  className="dc-palette-row"
                  onPointerMove={() => {
                    if (highlightRef.current !== index) setHighlight(index);
                  }}
                  onClick={() => run(entry)}
                >
                  <span className="dc-palette-title">{highlightTitle(entry.title, indices)}</span>
                  {entry.hint && <span className="dc-palette-hint">{entry.hint}</span>}
                  {searching && group && (
                    <span className="dc-palette-tag">{GROUP_LABELS[group]}</span>
                  )}
                  {entry.shortcut && (
                    <span className="dc-palette-kbd" aria-hidden="true">
                      {entry.shortcut.split(' ').map((key, i) => (
                        <kbd key={`${key}-${i}`}>{key}</kbd>
                      ))}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="dc-palette-footer" aria-hidden="true">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> navigate
          </span>
          <span>
            <kbd>↵</kbd> run
          </span>
          <span>
            <kbd>Esc</kbd> {stage ? 'back' : 'close'}
          </span>
          <span className="dc-palette-footer-spacer" />
          {others.coverage && <span className="dc-palette-coverage">{others.coverage}</span>}
          <span>
            <kbd>{MOD_SYMBOL}</kbd>
            <kbd>K</kbd>
          </span>
        </div>
      </div>
    </div>
  );
}

/** Wraps each fuzzy-matched character in `<mark>`, merging neighbours into one run. */
function highlightTitle(title: string, indices: number[]) {
  if (indices.length === 0) return title;
  const marked = new Set(indices);
  const parts: ReactNode[] = [];
  let run = '';
  let runMarked = false;
  const flush = () => {
    if (!run) return;
    parts.push(runMarked ? <mark key={parts.length}>{run}</mark> : run);
    run = '';
  };
  for (let i = 0; i < title.length; i += 1) {
    const isMarked = marked.has(i);
    if (isMarked !== runMarked) {
      flush();
      runMarked = isMarked;
    }
    run += title[i];
  }
  flush();
  return parts;
}
