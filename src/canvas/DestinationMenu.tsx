import { useReactFlow } from '@xyflow/react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { destinationsFor, takeDestination, type Destination } from '../commands/destinations';
import { rank } from '../commands/fuzzy';
import { middleOfLine } from '../edges/seat';
import { isImeKeyEvent } from '../lib/isEditableTarget';
import { drawnDocument, lineOf } from '../store/drawn';
import { useEditorStore } from '../store/editorStore';
import { useUiStore, type DestinationMenuState } from '../store/uiStore';
import type { Placement, PlacementRect } from './popoverPlacement';
import { QuickConnectShape } from './QuickConnectMenu';
import { useMenuPlacement } from './useMenuPlacement';
import { drawnFor, drawnLookup } from '../document/folding';

/** Of names that answer equally the shorter goes first (`fuzzy.ts`), which is no order to a list of topics:
 *  they stay as they are drawn. */
const inDrawnOrder = (row: Destination) => row.title.length * 0.01;

/** The topics an arrow could mean, beside it — see `commands/destinations.ts`. */
export function DestinationMenu() {
  const asked = useUiStore((state) => state.destinationMenu);
  return asked ? <DestinationList key={JSON.stringify(asked)} asked={asked} /> : null;
}

/** A row's height, the most the rows take before they scroll, and what stands over them (`.dc-destinations`). */
const ROW = 34;
const ROWS_MAX = 264;
const HEAD = 84;

/** Whether two names are the same one, typed. */
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * One field and the rows under it. The field both finds a topic among many and names a new one, so
 * there is never a second thing to fill in; the arrows move through the rows from it, and the row they
 * are on is outlined on the canvas. Escape, or a click anywhere else, leaves the arrow as it is.
 */
function DestinationList({ asked }: { asked: DestinationMenuState }) {
  const document = useEditorStore((state) => state.document);
  const { flowToScreenPosition } = useReactFlow();
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  // Only the keys bring their row into view: one under the pointer is in view already, and scrolling
  // it would slide the next one beneath the pointer.
  const reveal = useRef(true);

  const all = useMemo(() => destinationsFor(document, asked), [document, asked]);
  const typed = query.trim();
  const rows = useMemo(() => {
    const drawn = all.filter((row) => row.kind !== 'new');
    // The name typed is one that is there: a second topic of that name is not what was meant.
    const known = typed !== '' && drawn.some((row) => row.kind === 'existing' && sameName(row.title, typed));
    return [...rank(typed, drawn, inDrawnOrder, () => true).map((entry) => entry.entry), ...(known ? [] : all.filter((row) => row.kind === 'new'))];
  }, [all, typed]);
  // Where the arrow ends now leads, until something is typed: Enter on an untouched list changes nothing.
  const active = Math.min(picked ?? (typed ? 0 : Math.max(0, rows.findIndex((row) => row.current))), rows.length - 1);
  const current = rows[active];

  const dismiss = useCallback(() => useUiStore.getState().setDestinationMenu(null), []);
  const take = (row: Destination | undefined) => {
    if (!row) return;
    if (row.named && !typed) return setAsking(true);
    dismiss();
    if (!row.current) takeDestination(asked, row, row.kind === 'new' && typed ? typed : undefined);
  };

  // What it was about is gone (undone, or removed by somebody else).
  const empty = all.length === 0;
  useEffect(() => {
    if (empty) dismiss();
  }, [empty, dismiss]);

  // As `QuickConnectMenu`: takes the keyboard, and gives it back unless a choice moved it on.
  const [returnFocusTo] = useState(() => (globalThis.document.activeElement instanceof HTMLElement ? globalThis.document.activeElement : null));
  useLayoutEffect(() => {
    const menu = panel.current;
    input.current?.focus({ preventScroll: true });
    return () => {
      const focused = globalThis.document.activeElement;
      const unclaimed = !focused || focused === globalThis.document.body || (menu?.contains(focused) ?? false);
      if (unclaimed && returnFocusTo?.isConnected) returnFocusTo.focus({ preventScroll: true });
    };
  }, [returnFocusTo]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (panel.current && !panel.current.contains(event.target as Node)) dismiss();
    };
    // Pinned to the screen, like the other menus: a resize or losing the window closes it.
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    // Deferred, so the release that drew the arrow is not itself the click elsewhere.
    const timer = window.setTimeout(() => window.addEventListener('pointerdown', onPointerDown), 0);
    return () => {
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('pointerdown', onPointerDown);
      window.clearTimeout(timer);
    };
  }, [dismiss]);

  // The row is outlined where it stands, the way an end being dragged outlines what it would land on.
  const outlined = current && 'id' in current.to ? drawnFor(document.nodes, current.to.id) : null;
  useEffect(() => {
    useUiStore.getState().setReconnectHoverTarget(outlined);
    return () => useUiStore.getState().setReconnectHoverTarget(null);
  }, [outlined]);

  useEffect(() => {
    if (reveal.current) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
    reveal.current = false;
  }, [active]);

  // Held at the height it opened with: a list that shrank as a name was typed moved out from under the
  // hand, and to the other side of what it stands beside once it was short enough to fit there.
  const [held] = useState(() => Math.min(all.length * ROW, ROWS_MAX));
  // Measured once, for the same reason.
  const [{ box, side }] = useState(() => standing(asked, held + HEAD, flowToScreenPosition));
  const { transform, maxHeight } = useMenuPlacement(panel, box, side);

  if (empty) return null;
  const word = all.find((row) => row.kind === 'new')?.title.replace(/^New /, '') ?? 'topic';
  const heading = 'edges' in asked ? `Which ${word}?` : asked.way === 'publish' ? 'Publish to' : 'Consume from';
  const move = (to: number) => {
    reveal.current = true;
    setPicked((to + rows.length) % rows.length);
  };

  return (
    <div ref={panel} className="dc-quick-connect dc-destinations" role="dialog" aria-label={heading} style={{ transform, maxHeight }}>
      <div className="dc-quick-connect-heading" aria-hidden="true">
        <span>{heading}</span>
        <kbd>Esc</kbd>
      </div>
      <input
        ref={input}
        className="dc-destinations-field"
        role="combobox"
        aria-expanded="true"
        aria-controls={`${id}-rows`}
        aria-activedescendant={current ? `${id}-row-${active}` : undefined}
        aria-autocomplete="list"
        aria-label={`Find or name a ${word}`}
        placeholder={asking ? `Name the new ${word}` : `Find or name a ${word}`}
        value={query}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          setPicked(null);
          reveal.current = true;
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (isImeKeyEvent(event)) return;
          switch (event.key) {
            case 'ArrowDown':
            case 'ArrowUp':
              event.preventDefault();
              move(active + (event.key === 'ArrowDown' ? 1 : -1));
              return;
            case 'Enter':
            case 'Tab':
              // Tab takes the row, as Enter does and as it does in Quick Connect; Shift+Tab steps back.
              event.preventDefault();
              if (event.shiftKey) move(active - 1);
              else take(current);
              return;
            case 'Escape':
              event.preventDefault();
              dismiss();
              return;
            default:
          }
        }}
      />
      <ul ref={list} id={`${id}-rows`} className="dc-destinations-rows" role="listbox" aria-label={heading} style={{ minHeight: held }}>
        {rows.map((row, index) => (
          <li
            key={row.id}
            id={`${id}-row-${index}`}
            role="option"
            aria-selected={index === active}
            className="dc-quick-connect-item"
            data-highlighted={index === active ? 'true' : undefined}
            data-kind={row.kind}
            onPointerMove={() => {
              if (index !== active) setPicked(index);
            }}
            // The field keeps the keyboard: a press on a row would take it away before the click lands.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => take(row)}
          >
            {row.kind === 'new' ? <span className="dc-destinations-plus" aria-hidden="true">+</span> : <QuickConnectShape node={row.shape} />}
            <span className="dc-quick-connect-label">{row.kind === 'new' && typed ? `${row.title} “${typed}”` : row.title}</span>
            {(row.hint ?? (row.named && !typed)) && <span className="dc-destinations-hint">{row.named && !typed ? 'type its name' : row.hint}</span>}
            {row.current && (
              <svg className="dc-destinations-current" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Where it ends now">
                <path d="m3.5 8.5 3 3 6-7" />
              </svg>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The list's own size, and how far from where the arrow was let go it may open to stand clear of the cluster. */
const WIDTH = 268;
const REACH = 380;
const MARGIN = { top: 66, side: 12, bottom: 44, gap: 6 };

/**
 * What the list stands beside, and on which side. After a drop that is the cluster: the topics in it
 * are what is being chosen between, and the row the arrows are on is outlined among them. The side
 * away from the arrow first, so the line just drawn stays in sight; only where the list would open
 * near the hand that let go. Else where the arrow was let go, its middle, or the shape it is about.
 */
function standing(asked: DestinationMenuState, height: number, toScreen: (point: { x: number; y: number }) => { x: number; y: number }): { box: PlacementRect; side?: Placement } {
  const state = useEditorStore.getState();
  const document = drawnDocument(state);
  const shapes = drawnLookup(state.document.nodes);
  const rect = (id: string | undefined): PlacementRect | undefined => {
    const node = shapes.get(id ?? '');
    if (!node) return undefined;
    const from = toScreen({ x: node.x, y: node.y });
    const to = toScreen({ x: node.x + node.width, y: node.y + node.height });
    return { ...from, width: to.x - from.x, height: to.y - from.y };
  };
  const edge = 'edges' in asked && asked.edges[0] ? lineOf(state, asked.edges[0]) : undefined;
  const { at } = asked;
  const cluster = rect(asked.beside);
  const far = 'edges' in asked ? rect(edge?.[asked.end === 'target' ? 'source' : 'target']) : undefined;
  if (at && cluster && far) {
    const right = cluster.x + cluster.width;
    const bottom = cluster.y + cluster.height;
    const room: Record<Placement, boolean> = {
      right: right + MARGIN.gap + WIDTH <= window.innerWidth - MARGIN.side && right - at.x <= REACH,
      left: cluster.x - MARGIN.gap - WIDTH >= MARGIN.side && at.x - cluster.x <= REACH,
      below: bottom + MARGIN.gap + height <= window.innerHeight - MARGIN.bottom && bottom - at.y <= REACH,
      above: cluster.y - MARGIN.gap - height >= MARGIN.top && at.y - cluster.y <= REACH,
    };
    const fromLeft = far.x + far.width / 2 <= cluster.x + cluster.width / 2;
    const side = (fromLeft ? (['right', 'below', 'above', 'left'] as const) : (['left', 'below', 'above', 'right'] as const)).find((entry) => room[entry]);
    if (side) return { box: cluster, side };
  }
  if (at) return { box: { width: 0, height: 0, ...at } };
  const about = 'shape' in asked ? rect(asked.shape) : undefined;
  return { box: about ?? { ...toScreen((edge && middleOfLine(document, edge)) ?? { x: 0, y: 0 }), width: 0, height: 0 } };
}
