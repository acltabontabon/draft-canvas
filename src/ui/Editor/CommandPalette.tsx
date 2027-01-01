import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Preset } from '../../lib/presets';
import { namedKey } from '../../commands/chords';
import { rank, rankLoose, type RankedEntry } from '../../commands/fuzzy';
import { commandsFor, TECHNOLOGY_COMMAND, technologyCommand, warmCopyExports } from '../../commands/registry';
import { frequencyBonus, recentIds, recordUse } from '../../commands/history';
import { JUMP_LIMITS, JUMP_RANK_PENALTY, jumpCommands } from '../../commands/search';
import { junctionJumpCommands } from '../../commands/junctions';
import { suggestionsFor } from '../../commands/suggest';
import {
  GROUP_LABELS,
  isStage,
  type Command,
  type CommandGroup,
  type CommandOption,
  type CommandStage,
  type JumpDestination,
} from '../../commands/types';
import { useCommandContext } from '../../commands/useCommandContext';
import { canHaveKey, chosenKeyFor, shownShortcut, useKeymap } from '../../commands/keymap';
import { clusterProduct } from '../../document/boundaryKinds';
import type { DraftNode } from '../../document/types';
import { ariaShortcut } from '../../lib/platform';
import type { FlowPlaybackController } from '../../presentation/useFlowPlayback';
import { fileOf, useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import { Icon } from '../common/Icon';
import { handOffFocus, useFocusReturn } from '../common/useFocusReturn';
import { isImeKeyEvent } from '../../lib/isEditableTarget';
import { PaletteGlyph } from './paletteGlyph';
import { technologyShapes } from './toolbar/technologyShapes';
import { useOtherDiagrams } from './useOtherDiagrams';
import { recorderLine, useKeyRecorder } from './useKeyRecorder';

interface CommandPaletteProps {
  createAt: (preset: Preset, position: { x: number; y: number }) => DraftNode | null;
  createAtPointer: (preset: Preset) => DraftNode | null;
  playback: FlowPlaybackController;
  onPresent: (flowId?: string, sequenceNodeId?: string) => void;
}

/** A row in the list: a top-level command, or one option of a two-step command's stage. */
type Entry = Command | (CommandOption & { group?: undefined });

/**
 * One line of the list as it is drawn. `key` is the row's identity, kept across re-ranking and live
 * updates: the highlight follows it, never a position in the list, so a row arriving above the
 * highlighted one (another diagram's results, a collaborator's edit) cannot put Enter on a
 * different command.
 */
interface Row {
  key: string;
  entry: Entry;
  /** Highlight positions in the title. */
  indices: number[];
  /** The heading the row sits under; rows without one (a stage's options) have none. */
  section?: string;
  /** The word that matched when the title did not: "kafka" for Add Queue. */
  via?: string;
}

/**
 * The row that opens the whole catalogue from the short opening list. The palette's own: it runs
 * nothing and is in no registry, so it is never ranked, recorded or offered anywhere else.
 */
const SHOW_ALL: CommandOption = { id: 'show-all-commands', title: 'Show all commands', run: () => {} };

/** The headings of the full catalogue, in the order `CommandGroup` lists them. */
const GROUP_ORDER = Object.keys(GROUP_LABELS) as CommandGroup[];

const COMMANDS = 'Commands';
const DESTINATION_LABELS: Record<JumpDestination, string> = {
  view: 'In this view',
  elsewhere: 'In other views',
  flow: 'Flows',
};
/** The order headings fall back to when their best rows score the same: doing first, finding second. */
const SECTION_ORDER = [COMMANDS, DESTINATION_LABELS.view, DESTINATION_LABELS.elsewhere, DESTINATION_LABELS.flow];
/** How many rows each heading of places keeps (`JUMP_LIMITS`), by the heading's own words. */
const PLACE_LIMITS: Record<string, number> = {
  [DESTINATION_LABELS.view]: JUMP_LIMITS.view,
  [DESTINATION_LABELS.elsewhere]: JUMP_LIMITS.elsewhere,
  [DESTINATION_LABELS.flow]: JUMP_LIMITS.flow,
};

/** Commands listed for a query: a screenful when nothing else answers it, a few when places do. */
const COMMANDS_ALONE = 30;
const COMMANDS_BESIDE_PLACES = 7;
/** How many technologies a query may add as shapes to make ("postgres" → Add PostgreSQL). */
const TECHNOLOGIES_SHOWN = 3;
/** Shorter than this, only a technology with that very word in its name: "s3", "go", "c#". */
const TECHNOLOGY_MIN_QUERY = 3;

/**
 * A hint this short is context (a count, a kind, the shape's name) and reads beside the title. A
 * longer one is a sentence about the command: it is shown for the highlighted row only, on the
 * line under the list, so the right-hand column stays a column.
 */
const INLINE_HINT_MAX = 34;

/** How far Page Up and Page Down move the highlight: a little under the rows on screen at once. */
const PAGE_ROWS = 8;

const groupOf = (entry: Entry) => ('group' in entry ? entry.group : undefined);
const isPlace = (entry: Entry) => groupOf(entry) === 'jump' || groupOf(entry) === 'elsewhere';

function sectionOf(entry: Entry): string {
  const group = groupOf(entry);
  if (group === 'elsewhere') return GROUP_LABELS.elsewhere;
  if (group !== 'jump') return COMMANDS;
  return DESTINATION_LABELS[('destination' in entry && entry.destination) || 'view'];
}

/** A starter's gallery category: what tells "Microservices" the architecture from a command of that name. */
const STARTER_GROUPS: ReadonlySet<CommandGroup> = new Set(['starter', 'data', 'pattern']);

/**
 * What reads beside a row's title: its hint when that is short context, or nothing when the hint is
 * a sentence that belongs on the detail line instead. `searching` rows have no heading to say what
 * kind of thing they are, so a starter says its category here and its summary below.
 */
function contextOf(entry: Entry, searching: boolean): string | undefined {
  const group = groupOf(entry);
  if (searching && group && STARTER_GROUPS.has(group)) return GROUP_LABELS[group];
  if (!entry.hint) return undefined;
  // A place is told from its namesakes by its hint: what it is and where.
  if (isPlace(entry)) return entry.hint;
  if (shownShortcut(entry.id, entry.shortcut)) return undefined;
  return entry.hint.length <= INLINE_HINT_MAX ? entry.hint : undefined;
}

/** `via`, when saying it helps: the word is nowhere in what the row already shows. */
function matchedBy(row: Row): string | undefined {
  if (!row.via || isPlace(row.entry)) return undefined;
  const shown = `${row.entry.title} ${row.entry.hint ?? ''}`.toLowerCase();
  return shown.includes(row.via.toLowerCase()) ? undefined : row.via;
}

/**
 * The ⌘K command surface. One searchable list that adapts to what's selected, so a
 * developer narrating a system can keep talking and keep typing: `serv` adds a service, `conn`
 * connects it, `spot` spotlights it. Deterministic and offline — every row is a thin call onto a
 * store action that already exists (see `commands/registry.ts`); the palette owns nothing but
 * the list, the query, and the highlight.
 *
 * It opens on a short list of what is worth doing next from here (`commands/suggest.ts`), with the
 * whole catalogue behind "Show all commands"; typing searches everything that applies, whichever
 * list was showing.
 *
 * It is also where a command is given a key of the person's own: Tab on a row (or a click on its
 * keys) and the next keys pressed become its shortcut (`useKeyRecorder.ts`, `commands/keymap.ts`).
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
  // "Show all commands" was picked: the whole catalogue under its own headings, until Escape.
  const [browsing, setBrowsing] = useState(false);
  // The highlighted row, by its key. `null` is "the first row", which is where every new list starts.
  const [active, setActive] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Re-lists when a key is given or reset, so every row shows the keys as they now stand.
  useKeymap();
  // What the recorder last did, said aloud: the line under the list is not read by a screen reader.
  const [said, setSaid] = useState('');
  const recorder = useKeyRecorder(setSaid);
  const { recording } = recorder;

  // Separate memos, so a keystroke only re-ranks: the commands follow the reactive slices above, the
  // jump rows follow the file (they reach every room, which is the expensive part on a big file),
  // and only the ranking follows the query. One memo over all of it rebuilt both lists per key.
  const commands = useMemo<Command[] | null>(
    () => (stage ? null : commandsFor(buildContext())),
    // The reactive slices are what make this recompute; they aren't read here directly.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [stage, buildContext, mode, selection, document, path, outer, focus, flowPlayback, selectedFlowId],
  );
  // The opening list, worked out when the commands are: the same selection and view give the same
  // rows in the same order for as long as the palette is open, whatever is typed and cleared again.
  const suggestions = useMemo(
    () => (commands ? suggestionsFor(buildContext(), commands, recentIds()) : null),
    [commands, buildContext],
  );
  // Jump rows answer a typed query only, so browsing never builds them.
  const searching = query.trim().length > 0;
  // Not while presenting: a jump selected the shape and left a guided flow (or its room) behind,
  // where the palette otherwise offers only presentation commands. Linked Junctions are the
  // exception: following one is how a presenter moves to where the story continues, and it
  // selects nothing.
  const jumps = useMemo<Command[] | null>(() => {
    if (stage || !searching) return null;
    const file = fileOf({ document, path, outer });
    const junctions = junctionJumpCommands(file, path);
    return mode === 'present' ? junctions : [...jumpCommands(document, { file, path }), ...junctions];
  }, [stage, searching, mode, document, path, outer]);

  // Other diagrams found by the library's search, under this diagram's own rows; not while presenting.
  const others = useOtherDiagrams(query, !stage && searching && mode !== 'present');

  // A technology named in the query, as the shape it is: offered only where shapes can be made at
  // all, which the catalogue itself says (a view-only diagram or a presentation lists no Add Service).
  const canCreate = commands?.some((command) => command.id === 'add-service') ?? false;
  const technologies = useMemo<Preset[]>(
    () =>
      canCreate
        ? technologyShapes(query, { guess: false })
            .filter((preset) => query.trim().length >= TECHNOLOGY_MIN_QUERY || hasWord(preset.label, query))
            .slice(0, TECHNOLOGIES_SHOWN)
        : [],
    [canCreate, query],
  );

  const rows = useMemo<Row[]>(() => {
    // What a picker lists is mostly the diagram's own names.
    if (stage) {
      const typed = searching ? (stage.typed?.(query.trim()) ?? []).map((entry) => ({ entry, score: 0, indices: [] })) : [];
      const options = searching ? stage.options : stage.options.filter((entry) => !entry.whenTyped);
      // Something new can be typed here, so only what the words are really in is offered beside it.
      const listed = stage.typed ? rank(query, options, undefined, () => true) : found(query, options, undefined, () => true);
      return [...listed, ...typed].map((row) => ({ ...row, key: `stage:${row.entry.id}` }));
    }
    if (!commands) return [];
    if (!searching) {
      if (suggestions && !browsing) {
        const listed: Row[] = suggestions.sections.flatMap((section) =>
          // Keyed by the command alone: one that moves to another heading as the canvas changes
          // (Add Queue, from "Start drawing" to "Add") is still the same row to the highlight.
          section.commands.map((entry) => ({ key: `suggested:${entry.id}`, entry, indices: [], section: section.label })),
        );
        if (suggestions.omitted > 0) listed.push({ key: SHOW_ALL.id, entry: { ...SHOW_ALL, hint: `${suggestions.omitted} more` }, indices: [] });
        return listed;
      }
      // Everything that applies, in the registry's order, gathered under one heading per group: the
      // registry builds its list a part at a time, and a group it returns to would be headed twice.
      return [...commands]
        .sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group))
        .map((entry) => ({ key: `${entry.group}:${entry.id}`, entry, indices: [], section: GROUP_LABELS[entry.group] }));
    }

    // Searching: named elements answer a typed query too, ranked alongside commands (slightly
    // handicapped, see `JUMP_RANK_PENALTY`). Frequently used commands get a small nudge — never
    // enough to beat a better text match.
    const isJump = (entry: Entry) => groupOf(entry) === 'jump';
    const ranked = found(query, [...commands, ...(jumps ?? [])], (entry) => (isJump(entry) ? -JUMP_RANK_PENALTY : frequencyBonus(entry.id)), isJump);
    const sections = new Map<string, RankedEntry<Entry>[]>();
    for (const row of ranked) {
      const label = sectionOf(row.entry);
      const list = sections.get(label);
      if (list) list.push(row);
      else sections.set(label, [row]);
    }
    // Each heading keeps its best few, so a canvas with a hundred matching names never floods the
    // list. The cap on commands depends on this diagram alone: other diagrams' results arrive
    // later, and a row that was there must not vanish from under the highlight when they do.
    const places = [...sections.keys()].some((label) => label !== COMMANDS);
    const room = places ? COMMANDS_BESIDE_PLACES : COMMANDS_ALONE;
    const made = (sections.get(COMMANDS) ?? []).slice(0, room);
    // Technologies fill what room the commands leave, in the order their own table gives them: after
    // the commands the query means, and before those that are only a guess at what it meant.
    // One that is a cluster, by its own name, is what was meant before any shape that has the name among
    // its words: "kubernetes" is a cluster, and an Ingress was the first answer to it.
    const titles = new Set(commands.map((command) => command.title));
    const ownName = technologies[0]?.type === 'group' && technologies[0].technology === clusterProduct(query)?.name;
    const before = made[0]?.guess ? 0 : ownName ? made.findIndex((row) => row.via !== undefined && groupOf(row.entry) === 'create') : -1;
    const named = technologies
      .map(technologyCommand)
      .filter((entry) => !titles.has(entry.title))
      .slice(0, before < 0 ? room - made.length : room)
      .map((entry) => ({ entry, score: made[0]?.guess ? 0 : (made[before]?.score ?? 0), indices: [] }));
    const listedHere = before < 0 ? [...made, ...named] : [...made.slice(0, before), ...named, ...made.slice(before)].slice(0, room);
    if (listedHere.length > 0) sections.set(COMMANDS, listedHere);
    // The heading whose best row is the best match leads, so grouping never buries it: the first
    // row of the list is always the top-ranked one. Equal bests keep the usual order.
    const order = [...sections.entries()]
      .map(([label, list]) => ({ label, list: label === COMMANDS ? list : list.slice(0, PLACE_LIMITS[label]) }))
      .sort((a, b) => b.list[0]!.score - a.list[0]!.score || SECTION_ORDER.indexOf(a.label) - SECTION_ORDER.indexOf(b.label));
    const listed: Row[] = order.flatMap(({ label, list }) =>
      list.map((row) => ({ key: `${label}:${groupOf(row.entry) ?? ''}:${row.entry.id}`, entry: row.entry, indices: row.indices, via: row.via, section: label })),
    );
    // Already ranked by the library's own tiers, so listed as found rather than ranked again, last.
    for (const entry of others.rows) listed.push({ key: `elsewhere:${entry.id}`, entry, indices: [], section: GROUP_LABELS.elsewhere });
    return listed;
  }, [stage, query, searching, browsing, commands, suggestions, jumps, technologies, others.rows]);

  const at = active === null ? -1 : rows.findIndex((row) => row.key === active);
  // A highlighted row that is no longer listed hands the highlight to the first row, where it shows.
  const highlight = at >= 0 ? at : 0;
  const activeRow = rows[highlight];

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
    const list = listRef.current;
    // The first row is under a heading that scrolls with the list: back at the top shows both.
    if (highlight === 0) {
      if (list) list.scrollTop = 0;
      return;
    }
    const row = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    // Optional call: jsdom has no scrollIntoView.
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [highlight, rows]);

  const leaveStage = useCallback(() => {
    setStage(null);
    setStageRoot(null);
    setQuery('');
    setActive(null);
  }, []);

  const run = useCallback(
    (picked: Entry) => {
      if (picked.id === SHOW_ALL.id) {
        setBrowsing(true);
        setActive(null);
        return;
      }
      const ctx = buildContext();
      // A stage of commands (a menu's **More…**) is not one command's argument: what was chosen is.
      const root = stageRef.current?.commands ? picked.id : (stageRootRef.current ?? picked.id);
      // Close first: a command that opens another dialog must not end up underneath this one,
      // and a command that throws must never leave the overlay stuck open.
      // A dialog this command opens is mounted in the same render that closes the palette.
      handOffFocus(inputRef.current, returnFocusTo.current);
      setOpen(false);
      // The list was built a moment ago; what applies is asked again now. The diagram may have gone
      // view-only, a presentation started, or the selection changed since, in ways the list above
      // does not re-read. A command the registry no longer offers does not run, and its current
      // form is the one that does. Places check their own target (`search.ts`); a picker's options
      // were made by the command that just ran, but a stage of commands (a menu's **More…**) lists
      // commands gathered when the menu was pressed, so those are asked again like any other.
      let entry = picked;
      if ((!stageRef.current || stageRef.current.commands) && !isPlace(picked)) {
        const applicable = commandsFor(ctx);
        const sameId = picked.id.startsWith(TECHNOLOGY_COMMAND) ? 'add-service' : picked.id;
        const live = applicable.find((command) => command.id === sameId);
        if (!live) {
          ctx.ui.notify('That no longer applies here.');
          return;
        }
        if (live.id === picked.id) entry = live;
      }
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
        setActive(null);
        setOpen(true);
        return;
      }
      // Only a real command earns a place in history — a jump target is a place, not an action, and
      // a technology is a word from this one search, with no command to list under Recent next time.
      if (!root.startsWith('jump-') && !root.startsWith('elsewhere-') && !root.startsWith(TECHNOLOGY_COMMAND)) recordUse(root);
    },
    [buildContext, returnFocusTo, setOpen],
  );

  // A command may be given a key where commands are listed for their own sake: not a picker's
  // options, and not a presentation, whose few keys are the walkthrough's.
  const keyable = useCallback((entry: Entry) => !stage && mode !== 'present' && canHaveKey(entry), [stage, mode]);
  const keyableRef = useRef(keyable);
  keyableRef.current = keyable;
  const recorderRef = useRef(recorder);
  recorderRef.current = recorder;
  const record = useCallback(
    (entry: Entry) => {
      if (recorderRef.current.recording?.id === entry.id) recorderRef.current.cancel();
      else if (keyableRef.current(entry)) recorderRef.current.start(entry.id, entry.title, entry.shortcut);
    },
    [],
  );

  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const highlightRef = useRef(highlight);
  highlightRef.current = highlight;
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const stageRootRef = useRef(stageRoot);
  stageRootRef.current = stageRoot;
  const queryRef = useRef(query);
  queryRef.current = query;
  const browsingRef = useRef(browsing);
  browsingRef.current = browsing;

  useEffect(() => {
    const moveTo = (index: number) => {
      const list = rowsRef.current;
      // Clamped at both ends; on an empty list there is no row to name and the highlight stays "first".
      const row = list[Math.max(0, Math.min(list.length - 1, index))];
      setActive(row ? row.key : null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      // Enter confirming an IME conversion in the search box must not run the highlighted row.
      if (isImeKeyEvent(event)) return;
      // A key being recorded for a command: every press is the recorder's, ⌘K and Escape included.
      if (recorderRef.current.onKeyDown(event)) return;
      const meta = event.metaKey || event.ctrlKey;
      if (meta && namedKey(event).toLowerCase() === 'k') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        return;
      }
      switch (event.key) {
        case 'Escape':
          event.preventDefault();
          event.stopPropagation();
          // One step back at a time: out of a picker, then out of the full catalogue to the short
          // list it was opened from, then closed.
          if (stageRef.current) leaveStage();
          else if (browsingRef.current && !queryRef.current) {
            setBrowsing(false);
            setActive(null);
          } else setOpen(false);
          return;
        case 'ArrowDown':
          event.preventDefault();
          event.stopPropagation();
          moveTo(highlightRef.current + 1);
          return;
        case 'ArrowUp':
          event.preventDefault();
          event.stopPropagation();
          moveTo(highlightRef.current - 1);
          return;
        case 'Home':
        case 'End':
          if (queryRef.current) return; // let the input move its caret
          event.preventDefault();
          moveTo(event.key === 'Home' ? 0 : rowsRef.current.length - 1);
          return;
        case 'PageDown':
        case 'PageUp':
          // A screenful at a time through the full catalogue, as a list box moves.
          event.preventDefault();
          event.stopPropagation();
          moveTo(highlightRef.current + (event.key === 'PageDown' ? PAGE_ROWS : -PAGE_ROWS));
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
            leaveStage();
          }
          return;
        case 'Tab': {
          // Focus never leaves the search box, so Tab is free to mean the one other thing a row
          // has: its key. Tab on a command, then the keys it should answer to.
          event.preventDefault();
          event.stopPropagation();
          const row = rowsRef.current[highlightRef.current];
          if (row && !event.shiftKey) record(row.entry);
          return;
        }
        default:
          return;
      }
    };
    const onKeyUp = (event: KeyboardEvent) => recorderRef.current.onKeyUp(event);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [run, setOpen, leaveStage, record]);

  // The row being recorded is the highlighted one; moving the highlight (the pointer can) or
  // changing the list puts the recorder away rather than leaving it on a row out of sight.
  const recordingId = recording?.id;
  useEffect(() => {
    if (recordingId && activeRow?.entry.id !== recordingId) recorderRef.current.cancel();
  }, [recordingId, activeRow]);

  const placeholder = stage
    ? (stage.placeholder ?? 'Filter…')
    : mode === 'present'
      ? 'Next step, previous step, exit…'
      : 'Search commands, or jump to a name…';

  // Consecutive rows under one heading, each a labelled group of the listbox.
  const groups: { label?: string; rows: { row: Row; index: number }[] }[] = [];
  rows.forEach((row, index) => {
    const last = groups[groups.length - 1];
    if (last && last.label === row.section) last.rows.push({ row, index });
    else groups.push({ label: row.section, rows: [{ row, index }] });
  });
  // A stage whose options are not shapes has nothing to lead its rows with; an empty column would
  // only indent them.
  const plain = Boolean(stage) && !rows.some((row) => row.entry.glyph || row.entry.swatch);
  // What the highlighted row has to say that its own line does not show.
  const detail = recording
    ? recorderLine(recording)
    : activeRow && activeRow.entry.hint && contextOf(activeRow.entry, searching) !== activeRow.entry.hint
      ? activeRow.entry.hint
      : '';
  const stepsBack = Boolean(stage) || (browsing && !searching);
  const activeKeyable = Boolean(activeRow) && keyable(activeRow!.entry);

  return (
    <div className="dc-palette-backdrop dc-commands-backdrop" onPointerDown={() => setOpen(false)}>
      <div
        className="dc-palette dc-commands"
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
          {stage && (
            // The breadcrumb is the way back for a pointer, as Backspace and Escape are for keys.
            <button type="button" className="dc-palette-stage" tabIndex={-1} title="Back to all commands" onClick={leaveStage}>
              {stage.prompt}
            </button>
          )}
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
            aria-activedescendant={activeRow ? `dc-palette-row-${highlight}` : undefined}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(null);
            }}
          />
        </div>
        {/* What the recorder asks and what it did, for a screen reader: the line under the list is
            drawn for the eye and hidden from it. */}
        <span className="dc-sr-only" role="status">
          {recording ? recorderLine(recording) : said}
        </span>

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
        <div
          id="dc-palette-list"
          ref={listRef}
          className="dc-palette-list"
          role="listbox"
          aria-label={stage ? stage.prompt : 'Commands'}
          data-plain={plain || undefined}
          hidden={rows.length === 0}
        >
          {groups.map((group) => (
            <div
              key={group.label ?? group.rows[0]!.row.key}
              role="group"
              aria-label={group.label}
              className="dc-palette-section"
              data-unlabelled={group.label ? undefined : true}
            >
              {group.label && (
                <div className="dc-palette-group" aria-hidden="true">
                  {group.label}
                </div>
              )}
              {group.rows.map(({ row, index }) => {
                const { entry } = row;
                const recordingRow = recording?.id === entry.id && index === highlight ? recording : null;
                const context = recordingRow ? undefined : contextOf(entry, searching);
                const matched = recordingRow ? undefined : matchedBy(row);
                const keys = shownShortcut(entry.id, entry.shortcut);
                const canKey = keyable(entry);
                return (
                  <div
                    key={row.key}
                    id={`dc-palette-row-${index}`}
                    role="option"
                    aria-selected={index === highlight}
                    aria-keyshortcuts={ariaShortcut(keys)}
                    className="dc-palette-row"
                    data-quiet={entry.id === SHOW_ALL.id || undefined}
                    data-recording={recordingRow ? true : undefined}
                    onPointerMove={() => {
                      if (highlightRef.current !== index) setActive(row.key);
                    }}
                    onClick={() => run(entry)}
                  >
                    {!plain && <PaletteGlyph entry={entry} />}
                    <span className="dc-palette-title">{highlightTitle(entry.title, row.indices)}</span>
                    {matched && <span className="dc-palette-via">matches {matched}</span>}
                    {context && <span className="dc-palette-hint">{context}</span>}
                    {/* Said with the row for a screen reader, which never sees the detail line below. */}
                    {entry.hint && context !== entry.hint && <span className="dc-sr-only">{entry.hint}</span>}
                    {recordingRow ? (
                      // The recorder, where the keys were: what is held so far, or the key in question.
                      <span className="dc-palette-kbd dc-key-recorder" data-asking={recordingRow.pending ? true : undefined} aria-hidden="true">
                        {(recordingRow.pending ? recordingRow.pending.shortcut.split(' ') : recordingRow.held).map((key, i) => (
                          <kbd key={`${key}-${i}`}>{key}</kbd>
                        ))}
                        {!recordingRow.pending && <span className="dc-key-recorder-wait">{recordingRow.held.length > 0 ? '…' : 'Press keys'}</span>}
                      </span>
                    ) : (
                      (keys || (canKey && index === highlight)) && (
                        // The keys are the pointer's way to change them, as Tab is the keyboard's. A
                        // span, not a button: an option holds no controls, and the row is the option.
                        <span
                          className="dc-palette-kbd"
                          aria-hidden="true"
                          data-keyable={canKey || undefined}
                          data-fresh={recorder.fresh === entry.id || undefined}
                          title={canKey ? (keys ? 'Change its key' : 'Give it a key') : undefined}
                          onClick={
                            canKey
                              ? (event) => {
                                  event.stopPropagation();
                                  setActive(row.key);
                                  record(entry);
                                }
                              : undefined
                          }
                        >
                          {keys ? keys.split(' ').map((key, i) => <kbd key={`${key}-${i}`}>{key}</kbd>) : <span className="dc-palette-key-add">Set key</span>}
                        </span>
                      )
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        {/* One reserved line for what the highlighted command does, so the rows above stay one line
            each and the panel does not change height as the highlight moves. */}
        <div className="dc-palette-detail" aria-hidden="true" hidden={rows.length === 0} data-recording={recording ? true : undefined}>
          {detail}
        </div>
        <div className="dc-palette-footer" aria-hidden="true">
          {recording ? (
            <>
              {recording.pending && (
                <span>
                  <kbd>↵</kbd> use it
                </span>
              )}
              <span>
                <kbd>Esc</kbd> cancel
              </span>
              {chosenKeyFor(recording.id) && (
                <span>
                  <kbd>⌫</kbd> {recording.builtIn ? 'built-in key' : 'remove key'}
                </span>
              )}
            </>
          ) : (
            <>
              <span>
                <kbd>↑</kbd>
                <kbd>↓</kbd> navigate
              </span>
              <span>
                <kbd>↵</kbd> {activeRow && isPlace(activeRow.entry) ? 'go' : 'run'}
              </span>
              {activeKeyable && (
                <span>
                  <kbd>Tab</kbd> set key
                </span>
              )}
              <span>
                <kbd>Esc</kbd> {stepsBack ? 'back' : 'close'}
              </span>
            </>
          )}
          <span className="dc-palette-footer-spacer" />
          {others.coverage && <span className="dc-palette-coverage">{others.coverage}</span>}
        </div>
      </div>
    </div>
  );
}

/**
 * What a query finds in `entries`, best first. A query nothing matches gets one more try that
 * forgives a single slip ("arrnage"); a typo's guess is only ever shown when there is nothing else.
 */
function found<T extends CommandOption>(query: string, entries: T[], bonus?: (entry: T) => number, named?: (entry: T) => boolean): RankedEntry<T>[] {
  const ranked = rank(query, entries, bonus, named);
  return ranked.length > 0 ? ranked : rankLoose(query, entries, bonus);
}

/** Whether what was typed is one of the words of a name, whole: the S3 of Amazon S3. */
function hasWord(name: string, typed: string): boolean {
  return name.toLowerCase().split(/[\s/()]+/).includes(typed.trim().toLowerCase());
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
