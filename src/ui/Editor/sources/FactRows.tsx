import { Fragment, memo, useCallback, useState, useSyncExternalStore } from 'react';
import { navigateToElement } from '../../../commands/depthNavigation';
import type { CommandContext } from '../../../commands/types';
import type { Ref } from '../../../discovery/contract';
import { sourceEditorReach, sourceEditorState, subscribeSourceEditor } from '../../../store/sourceEditor';
import { Icon } from '../../common/Icon';
import { differenceWords, GROUPS, selectable, type Difference, type FactRow, type GroupKey, type SourceRows } from './model';

/** Rows a heading shows to begin with, and how many more each ask for more brings. */
const FIRST = 60;
const MORE = 240;
/** No heading ever lists more than this: past it, the count says what is left. */
const MOST = 2_000;

/**
 * What a read found, under small headings, in the order a person would look for it. Each row says
 * how the fact is known and nothing about what it is worth. Nothing is ticked to begin with; a row
 * that is already a shape says so and leads to it, and cannot be ticked again.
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
  const [open, setOpen] = useState<ReadonlySet<string>>(EMPTY);
  const [limits, setLimits] = useState<Partial<Record<GroupKey, number>>>({});
  const editor = useSyncExternalStore(subscribeSourceEditor, sourceEditorState, sourceEditorState);
  const opens = connected && editor === 'open';

  const toggle = useCallback(
    (id: string, on: boolean) => {
      if (!onChoose) return;
      const next = new Set(chosen);
      if (on) next.add(id);
      else next.delete(id);
      onChoose(next);
    },
    [chosen, onChoose],
  );
  const expand = useCallback((id: string) => setOpen((known) => (known.has(id) ? without(known, id) : new Set(known).add(id))), []);
  const goTo = useCallback((drawn: { id: string; path: string[] }) => void navigateToElement({ kind: 'node', id: drawn.id, path: drawn.path }, buildCommandContext), [buildCommandContext]);
  const openRef = useCallback((ref: Ref) => void sourceEditorReach()?.open(sourceId, ref.path, ref.line), [sourceId]);

  return (
    <div className="dc-sources-groups">
      {GROUPS.map((group) => {
        const all = rows.byGroup[group.key];
        const listed = filter ? all.filter((row) => row.difference === filter) : all;
        if (listed.length === 0) return null;
        const limit = Math.min(limits[group.key] ?? FIRST, MOST);
        const shown = listed.slice(0, limit);
        return (
          <section key={group.key} className="dc-sources-group" aria-label={group.title}>
            <h4 className="dc-sources-group-title">{group.title}</h4>
            <ul className="dc-points-list">
              {shown.map((row, index) => (
                <Fragment key={`${row.fact.id}${row.past ? ':past' : ''}`}>
                  {/* Parts sit under the name of what they are part of, said once for all of them. */}
                  {row.parent && row.parent.id !== shown[index - 1]?.parent?.id && (
                    <li className="dc-sources-parent" dir="auto">
                      {row.parent.name}
                    </li>
                  )}
                  <Row
                    row={row}
                    checked={chosen.has(row.fact.id)}
                    expanded={open.has(row.fact.id)}
                    onToggle={onChoose && selectable(row) ? toggle : undefined}
                    onExpand={expand}
                    onGoTo={goTo}
                    onOpenRef={opens ? openRef : undefined}
                  />
                </Fragment>
              ))}
            </ul>
            {listed.length > shown.length &&
              (limit < MOST ? (
                <button type="button" className="dc-sources-more" onClick={() => setLimits((known) => ({ ...known, [group.key]: limit + MORE }))}>
                  Show more ({listed.length - shown.length} left)
                </button>
              ) : (
                <p className="dc-sources-line">{listed.length - shown.length} more are not listed.</p>
              ))}
          </section>
        );
      })}
      {filter && GROUPS.every((group) => !rows.byGroup[group.key].some((row) => row.difference === filter)) && <p className="dc-sources-line">Nothing reads “{differenceWords(filter)}” now.</p>}
    </div>
  );
}

const EMPTY: ReadonlySet<string> = new Set();

function without(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set);
  next.delete(id);
  return next;
}

/** `docker-compose.yml:12`. */
const placeOf = (ref: Ref): string => `${ref.path}${ref.line ? `:${ref.line}` : ''}`;

const Row = memo(function Row({
  row,
  checked,
  expanded,
  onToggle,
  onExpand,
  onGoTo,
  onOpenRef,
}: {
  row: FactRow;
  checked: boolean;
  expanded: boolean;
  onToggle?: (id: string, on: boolean) => void;
  onExpand: (id: string) => void;
  onGoTo: (drawn: { id: string; path: string[] }) => void;
  onOpenRef?: (ref: Ref) => void;
}) {
  const { fact } = row;
  // Only what carries information: what kind of project it is, that it was inferred, that it is not
  // resolved, how it differs from the read before. Found in source and resolved is the plain case,
  // and says nothing here; the opened row says it once.
  const words = [row.kind, row.said, row.state, row.difference ? differenceWords(row.difference) : undefined].filter(Boolean).join(' · ');
  return (
    <li className="dc-points-row dc-sources-row" data-past={row.past || undefined} data-part={row.parent ? '' : undefined}>
      <div className="dc-sources-row-line">
        {onToggle ? (
          <label className="dc-check dc-sources-row-name">
            <input type="checkbox" checked={checked} onChange={(event) => onToggle(fact.id, event.target.checked)} />
            <span dir="auto">{fact.name}</span>
          </label>
        ) : (
          <span className="dc-sources-row-name" data-plain="" dir="auto">
            {fact.name}
          </span>
        )}
        {words && <span className="dc-sources-row-words">{words}</span>}
        {row.drawn && !row.past && (
          <>
            <span className="dc-sources-row-words">Drawn</span>
            <button type="button" className="dc-sources-inline" aria-label={`Go to the shape for ${fact.name}`} onClick={() => onGoTo(row.drawn!)}>
              Go to it
            </button>
          </>
        )}
        <button type="button" className="dc-sources-expand" aria-expanded={expanded} aria-label={`Where ${fact.name} was read`} onClick={() => onExpand(fact.id)}>
          <Icon name={expanded ? 'down' : 'forward'} size={11} />
        </button>
      </div>
      {expanded && (
        <div className="dc-sources-row-more">
          {fact.origin === 'found' && <span>Found in source.</span>}
          {fact.why && <span>{fact.why}</span>}
          {row.unsure && <span>{row.unsure}</span>}
          {row.reader && <span>Its reader changed between the two reads: this may not be a change in the source.</span>}
          <Places refs={fact.refs} onOpenRef={onOpenRef} />
          {/* The project read from the same folder: the same thing, read in a second place. */}
          {row.also && (
            <>
              <span>{row.kind ? `Also ${row.kind}, read from the same folder.` : 'Also a project, read from the same folder.'}</span>
              <Places refs={row.also.refs} onOpenRef={onOpenRef} />
            </>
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
