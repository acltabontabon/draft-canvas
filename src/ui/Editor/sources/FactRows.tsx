import { memo, useCallback, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { navigateToElement } from '../../../commands/depthNavigation';
import type { CommandContext } from '../../../commands/types';
import type { Ref } from '../../../discovery/contract';
import { isImeKeyEvent } from '../../../lib/isEditableTarget';
import { sourceEditorReach, sourceEditorState, subscribeSourceEditor } from '../../../store/sourceEditor';
import { Icon } from '../../common/Icon';
import { childrenShown, differenceWords, GROUPS, projectWords, selectable, type Difference, type FactRow, type GroupKey, type SourceRows } from './model';

/** Rows one node, or one heading, lists to begin with, and how many more each ask for more brings. */
const FIRST = 60;
const MORE = 240;
/** No node ever lists more than this: past it, the count says what is left. */
const MOST = 2_000;

/** What is on screen, in the order it is read: a row, or the line that offers the rest of what a node holds. */
type Item =
  | { type: 'row'; key: string; row: FactRow; level: number; group: GroupKey; open: boolean }
  /** `rest`: the detail a node holds beyond its overview. `cap`: more of a long list. */
  | { type: 'more'; key: string; level: number; group: GroupKey; left: number; reveal: 'rest' | 'cap'; of: string; parent?: string };

interface Shown {
  /** What this was worked out for: another read starts again from what that read opens on. */
  of: unknown;
  /** Rows whose parts are shown. */
  open: ReadonlySet<string>;
  /** Rows whose detail, beyond the overview, was asked for. */
  rest: ReadonlySet<string>;
  /** Rows opened on where they were read. */
  told: ReadonlySet<string>;
  /** By row id or heading: how many of a long list are shown. */
  limits: Readonly<Record<string, number>>;
  /** The row the keyboard is on. */
  active: string | null;
}

const NONE: ReadonlySet<string> = new Set();
const flipped = (set: ReadonlySet<string>, id: string): ReadonlySet<string> => {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
};

/**
 * What a read found, as a tree under small headings. A heading holds what is part of nothing; what
 * a reader said is part of something is listed under it, set in. It opens on the overview
 * (`overviewOf`): applications and how each is organised, where requests come in, what each talks
 * to, the channels and the stores. Component candidates, producers, consumers, schedules and
 * single endpoints are detail, shown inside what they belong to once that is asked for.
 *
 * Each row says what it is and nothing about what it is worth. Nothing is ticked to begin with. A
 * row that is already a shape says so and leads to it; one that is never a shape of its own (an
 * endpoint of a controller) has no box to tick, and says what it is drawn as part of.
 *
 * One stop for the Tab key: ↑ and ↓ move between rows, → opens a row or steps into it, ← closes it
 * or steps out, Space ticks, Enter shows where a row was read.
 */
export function FactGroups({
  sourceId,
  rows,
  filter,
  chosen,
  onChoose,
  connected,
  buildCommandContext,
}: {
  sourceId: string;
  rows: SourceRows;
  filter: Difference | null;
  chosen: ReadonlySet<string>;
  /** Absent where nothing can be chosen: a read that was stopped, a diagram that takes no change. */
  onChoose?: (ids: ReadonlySet<string>) => void;
  /** Whether the source's folder can be read here: a place it was read is then a way to open the file. */
  connected: boolean;
  buildCommandContext: () => CommandContext;
}) {
  const [state, setState] = useState<Shown>(() => ({ of: rows.byId, open: new Set(rows.opened), rest: NONE, told: NONE, limits: {}, active: null }));
  // Another read: its own tree, opened on its own overview. Decided while rendering, so no frame shows the old one's state against the new rows.
  if (state.of !== rows.byId) setState({ of: rows.byId, open: new Set(rows.opened), rest: NONE, told: NONE, limits: {}, active: null });
  const root = useRef<HTMLDivElement>(null);
  const editor = useSyncExternalStore(subscribeSourceEditor, sourceEditorState, sourceEditorState);
  const opens = connected && editor === 'open';

  /** Everything on screen, heading by heading, in reading order. */
  const items = useMemo(() => {
    const out: Record<GroupKey, Item[]> = { applications: [], stores: [], channels: [], outside: [], projects: [], other: [] };
    if (filter) {
      // A difference is looked for across the whole read: every row that has it, under the heading it belongs to, with nothing folded away.
      const groupOf = (row: FactRow): GroupKey => {
        let top = row;
        for (let guard = 0; top.parent && guard < 64; guard += 1) top = rows.byId.get(top.parent.id) ?? top;
        return top.group;
      };
      const found = rows.rows.filter((row) => row.difference === filter).sort((a, b) => a.fact.name.localeCompare(b.fact.name));
      for (const row of found.slice(0, MOST)) out[groupOf(row)].push({ type: 'row', key: row.id, row, level: 1, group: groupOf(row), open: false });
      return out;
    }
    const list = (group: GroupKey, of: string, parent: string | undefined, level: number, children: readonly FactRow[], held: number) => {
      const limit = Math.min(state.limits[of] ?? FIRST, MOST);
      for (const row of children.slice(0, limit)) {
        const open = row.children.length > 0 && state.open.has(row.id);
        out[group].push({ type: 'row', key: row.id, row, level, group, open });
        if (!open) continue;
        const inside = childrenShown(row, state.rest.has(row.id));
        list(group, row.id, row.id, level + 1, inside.shown, inside.held);
      }
      if (children.length > limit && limit < MOST) out[group].push({ type: 'more', key: `${of}:cap`, level, group, left: children.length - limit, reveal: 'cap', of, ...(parent ? { parent } : {}) });
      else if (held > 0) out[group].push({ type: 'more', key: `${of}:rest`, level, group, left: held, reveal: 'rest', of, ...(parent ? { parent } : {}) });
    };
    for (const group of GROUPS) list(group.key, `group:${group.key}`, undefined, 1, rows.roots[group.key], 0);
    return out;
  }, [rows, filter, state.open, state.rest, state.limits]);

  const order = useMemo(() => GROUPS.flatMap((group) => items[group.key]), [items]);
  // One row holds the Tab stop: the one the keyboard was last on, or the first.
  const active = order.some((item) => item.key === state.active) ? state.active : (order[0]?.key ?? null);

  const focusOn = useCallback((key: string) => {
    setState((now) => (now.active === key ? now : { ...now, active: key }));
    // Looked for by what it holds, not by a selector: an id is whatever a snapshot made it.
    for (const element of root.current?.querySelectorAll<HTMLElement>('[data-item]') ?? []) if (element.dataset.item === key) return element.focus();
  }, []);
  const toggleOpen = useCallback((id: string) => setState((now) => ({ ...now, open: flipped(now.open, id) })), []);
  const toggleTold = useCallback((id: string) => setState((now) => ({ ...now, told: flipped(now.told, id) })), []);
  const reveal = useCallback(
    (item: Extract<Item, { type: 'more' }>) =>
      setState((now) => (item.reveal === 'rest' ? { ...now, rest: new Set(now.rest).add(item.of) } : { ...now, limits: { ...now.limits, [item.of]: Math.min(now.limits[item.of] ?? FIRST, MOST) + MORE } })),
    [],
  );
  const tick = useCallback(
    (id: string, on?: boolean) => {
      if (!onChoose) return;
      const next = new Set(chosen);
      if (on ?? !next.has(id)) next.add(id);
      else next.delete(id);
      onChoose(next);
    },
    [chosen, onChoose],
  );
  const goTo = useCallback((drawn: { id: string; path: string[] }) => void navigateToElement({ kind: 'node', id: drawn.id, path: drawn.path }, buildCommandContext), [buildCommandContext]);
  const openRef = useCallback((ref: Ref) => void sourceEditorReach()?.open(sourceId, ref.path, ref.line), [sourceId]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Only on a row itself: a key pressed on a button inside one is that button's.
    const target = event.target as HTMLElement;
    const key = target.dataset.item;
    if (key === undefined || isImeKeyEvent(event) || event.metaKey || event.ctrlKey || event.altKey) return;
    const at = order.findIndex((item) => item.key === key);
    const item = order[at];
    if (!item) return;
    const done = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const move = (to: Item | undefined) => {
      if (to) focusOn(to.key);
      done();
    };
    if (event.key === 'ArrowDown') return move(order[at + 1]);
    if (event.key === 'ArrowUp') return move(order[at - 1]);
    if (event.key === 'Home') return move(order[0]);
    if (event.key === 'End') return move(order.at(-1));
    if (item.type === 'more') {
      if (event.key === ' ' || event.key === 'Enter') {
        reveal(item);
        return done();
      }
      if (event.key === 'ArrowLeft' && item.parent) return move(order.find((entry) => entry.key === item.parent));
      return;
    }
    const { row } = item;
    const parts = !filter && row.children.length > 0;
    if (event.key === 'ArrowRight') {
      if (parts && !item.open) toggleOpen(row.id);
      else if (parts) return move(order[at + 1]);
      return done();
    }
    if (event.key === 'ArrowLeft') {
      if (parts && item.open) toggleOpen(row.id);
      else if (row.parent && !filter) return move(order.find((entry) => entry.key === row.parent!.id));
      return done();
    }
    if (event.key === ' ') {
      if (selectable(rows, row)) tick(row.id);
      return done();
    }
    if (event.key === 'Enter') {
      toggleTold(row.id);
      return done();
    }
  };

  return (
    <div ref={root} className="dc-sources-groups" onKeyDown={onKeyDown}>
      {GROUPS.map((group) => {
        const listed = items[group.key];
        if (listed.length === 0) return null;
        return (
          <section key={group.key} className="dc-sources-group" aria-label={group.title}>
            <h4 className="dc-sources-group-title">{group.title}</h4>
            <ul className="dc-points-list" role="tree" aria-label={group.title}>
              {listed.map((item) =>
                item.type === 'more' ? (
                  <li
                    key={item.key}
                    role="treeitem"
                    aria-level={item.level}
                    className="dc-sources-more dc-sources-more-row"
                    style={{ paddingLeft: indent(item.level) + TWIST }}
                    data-item={item.key}
                    tabIndex={item.key === active ? 0 : -1}
                    onClick={() => reveal(item)}
                    onFocus={() => setState((now) => (now.active === item.key ? now : { ...now, active: item.key }))}
                  >
                    Show more ({item.left} left)
                  </li>
                ) : (
                  <Row
                    key={item.key}
                    row={item.row}
                    level={item.level}
                    open={item.open}
                    twist={!filter && item.row.children.length > 0}
                    drawn={rows.drawn.get(item.row.id)}
                    checked={chosen.has(item.row.id)}
                    told={state.told.has(item.row.id)}
                    active={item.key === active}
                    tickable={Boolean(onChoose) && selectable(rows, item.row)}
                    onTick={tick}
                    onOpen={toggleOpen}
                    onTell={toggleTold}
                    onActive={focusOn}
                    onGoTo={goTo}
                    onOpenRef={opens ? openRef : undefined}
                  />
                ),
              )}
            </ul>
          </section>
        );
      })}
      {filter && order.length === 0 && <p className="dc-sources-line">Nothing reads “{differenceWords(filter)}” now.</p>}
    </div>
  );
}

/** How far a row is set in for its level, and the room its triangle takes. */
const STEP = 16;
const TWIST = 16;
const indent = (level: number): number => (level - 1) * STEP;

/** `docker-compose.yml:12`. */
const placeOf = (ref: Ref): string => `${ref.path}${ref.line ? `:${ref.line}` : ''}`;

const Row = memo(function Row({
  row,
  level,
  open,
  twist,
  drawn,
  checked,
  told,
  active,
  tickable,
  onTick,
  onOpen,
  onTell,
  onActive,
  onGoTo,
  onOpenRef,
}: {
  row: FactRow;
  level: number;
  /** Its parts are shown. */
  open: boolean;
  /** It has parts to show: a triangle stands before its name. */
  twist: boolean;
  drawn: { id: string; path: string[] } | undefined;
  checked: boolean;
  /** Opened on where it was read. */
  told: boolean;
  /** It holds the Tab stop. */
  active: boolean;
  tickable: boolean;
  onTick: (id: string, on?: boolean) => void;
  onOpen: (id: string) => void;
  onTell: (id: string) => void;
  onActive: (key: string) => void;
  onGoTo: (drawn: { id: string; path: string[] }) => void;
  onOpenRef?: (ref: Ref) => void;
}) {
  const { fact } = row;
  const project = row.also.find((entry) => entry.how === 'project');
  const readers = row.also.filter((entry) => entry.how === 'reader');
  // What it is, then only what else carries information: that it was inferred, that it is not
  // resolved, how it differs from the read before. Found in source and resolved is the plain case,
  // and says nothing here; the opened row says it once.
  const words = [row.label, project ? projectWords(project.fact) : undefined, row.said, row.state, row.difference ? differenceWords(row.difference) : undefined].filter(Boolean).join(' · ');
  const inner = active ? 0 : -1;
  const isDrawn = drawn !== undefined && !row.past;
  return (
    // The row is the tree's item; where it was read is beside it, not inside it, so the item is
    // named by what is on its own line and nothing else.
    <li role="none" className="dc-points-row dc-sources-row" data-past={row.past || undefined}>
      <div
        role="treeitem"
        aria-level={level}
        aria-expanded={twist ? open : undefined}
        // Space ticks it: its name stands for all of it, so the tick is said by the row, not the box inside.
        aria-checked={tickable ? checked : undefined}
        // Every word on the line, in the order it is read: a voice command for what is seen finds it.
        aria-label={`${fact.name}, ${words}${isDrawn ? ', Drawn, Go to it' : ''}`}
        className="dc-sources-row-line"
        style={{ paddingLeft: indent(level) }}
        data-item={row.id}
        tabIndex={inner}
        onFocus={(event) => {
          if (event.target === event.currentTarget && !active) onActive(row.id);
        }}
      >
        {/* The triangle is the mouse's way to what the arrow keys do: the row itself says whether it is open. */}
        <span className="dc-sources-twist" data-open={open || undefined} aria-hidden="true" onClick={twist ? () => onOpen(row.id) : undefined}>
          {twist && <Icon name={open ? 'down' : 'forward'} size={11} />}
        </span>
        {/* One run of text, so a long name and what it is wrap as words do, never mid-word for want of room. */}
        <span className="dc-sources-row-text">
          {tickable ? (
            <label className="dc-sources-row-name">
              <input type="checkbox" tabIndex={-1} checked={checked} onChange={(event) => onTick(row.id, event.target.checked)} />
              <span dir="auto">{fact.name}</span>
            </label>
          ) : (
            <span className="dc-sources-row-name" data-plain="" dir="auto">
              {fact.name}
            </span>
          )}{' '}
          <span className="dc-sources-row-words">{words}</span>
          {isDrawn && (
            <>
              {' '}
              <span className="dc-sources-row-words">Drawn</span>{' '}
              <button type="button" className="dc-sources-inline" tabIndex={inner} aria-label={`Go to the shape for ${fact.name}`} onClick={() => onGoTo(drawn)}>
                Go to it
              </button>
            </>
          )}
        </span>
        <button type="button" className="dc-sources-expand" tabIndex={inner} aria-expanded={told} aria-label={`Where ${fact.name} was read`} onClick={() => onTell(row.id)}>
          <Icon name="info" size={13} />
        </button>
      </div>
      {told && (
        <div className="dc-sources-row-more" style={{ marginLeft: indent(level) + TWIST + 20 }}>
          {fact.origin === 'found' && <span>Found in source.</span>}
          {fact.why && <span>{fact.why}</span>}
          {row.unsure && <span>{row.unsure}</span>}
          {row.reader && <span>Its reader changed between the two reads: this may not be a change in the source.</span>}
          {/* Never a shape of its own: said, with what it is drawn as part of, so the missing box is no puzzle. */}
          {!row.drawable && !row.past && <span>{row.parent ? `Drawn as part of ${row.parent.name}.` : 'Not drawn as a shape of its own.'}</span>}
          {readers.length > 0 && <span>Read by {fact.by}:</span>}
          <Places refs={fact.refs} onOpenRef={onOpenRef} />
          {/* The same thing as another reader read it: one row, every reader's place. */}
          {readers.map((entry) => (
            <span key={entry.fact.id} className="dc-sources-also">
              <span>Also read by {entry.fact.by}:</span>
              <Places refs={entry.fact.refs} onOpenRef={onOpenRef} />
            </span>
          ))}
          {/* The project read from the same folder: the same thing, read in a second place. */}
          {project && (
            <span className="dc-sources-also">
              <span>Also {projectWords(project.fact) ?? 'a project'}, read from the same folder.</span>
              <Places refs={project.fact.refs} onOpenRef={onOpenRef} />
            </span>
          )}
        </div>
      )}
    </li>
  );
});

/** Where something was read: each place a way to open the file when an editor can, plain text otherwise. */
function Places({ refs, onOpenRef }: { refs: readonly Ref[]; onOpenRef?: (ref: Ref) => void }) {
  return (
    <span className="dc-sources-refs">
      {refs.map((ref, index) =>
        onOpenRef ? (
          <button key={index} type="button" className="dc-sources-ref" title="Open in editor" onClick={() => onOpenRef(ref)}>
            {placeOf(ref)}
          </button>
        ) : (
          <code key={index} className="dc-sources-ref">
            {placeOf(ref)}
          </code>
        ),
      )}
    </span>
  );
}
