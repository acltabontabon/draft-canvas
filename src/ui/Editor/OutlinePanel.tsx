import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent } from 'react';
import { useReactFlow } from '@xyflow/react';
import type { CommandContext } from '../../commands/types';
import { drawnLookup } from '../../document/folding';
import type { DraftDocument } from '../../document/types';
import { canvasBounds } from '../../canvas/canvasFrame';
import { focusCanvas } from '../../canvas/canvasFocus';
import { isImeKeyEvent } from '../../lib/isEditableTarget';
import { centerOf } from '../../lib/math';
import { CAMERA_MS } from '../../camera/moves';
import { motionMs } from '../../lib/motion';
import { useEditorStore } from '../../store/editorStore';
import { selectEdge, selectNode } from '../../store/selectors';
import { useUiStore } from '../../store/uiStore';
import { Button } from '../common/Button';
import { Icon } from '../common/Icon';
import { buildOutline, rowKeyForSelection, type OutlineRow } from './outlineModel';

/**
 * The Outline — this view as a list.
 *
 * The canvas is a picture, and a picture is hard to walk with a keyboard or hear through a screen
 * reader. This is the same room as a tree: boundaries holding their members, every shape holding
 * the connectors that touch it, in reading order. It is a view of the selection, both ways — a row
 * chosen here is selected on the canvas (and brought on screen if it was off it), and a shape
 * clicked on the canvas lights its row — and Enter on a row does what Enter does on the canvas:
 * edits the element. Nothing here changes the document except through that one request.
 *
 * ARIA tree with a roving tab stop: one Tab stop for the whole list, arrows to move, Left/Right to
 * fold and unfold. Docked beside the canvas rather than floating over it, so it never covers the
 * shape it just selected.
 */
export function OutlinePanel({ buildCommandContext }: { buildCommandContext: () => CommandContext }) {
  const open = useUiStore((state) => state.outlinePanelOpen);
  const presenting = useEditorStore((state) => state.mode === 'present');
  // Asked for, the list takes the keyboard: opened by its key, the arrows went on moving the
  // selected shape instead. Closed by it, the canvas has the keyboard back.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open === wasOpen.current) return;
    wasOpen.current = open;
    if (open) document.querySelector<HTMLElement>('.dc-outline [role="treeitem"][tabindex="0"]')?.focus();
    else if (document.activeElement === document.body) focusCanvas();
  }, [open]);
  if (!open || presenting) return null;
  // Its Close button hands focus back to the canvas too, as Escape in the tree does: the button going
  // away with the panel dropped focus to <body>.
  const close = () => {
    useUiStore.getState().setOutlinePanelOpen(false);
    focusCanvas();
  };
  return (
    <aside
      className="dc-outline"
      role="complementary"
      aria-label="Outline"
      data-dc-keyboard-region=""
      // Escape on the header's Close button too, not only in the tree (which claims its own first).
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || isImeKeyEvent(event)) return;
        event.stopPropagation();
        close();
      }}
    >
      <div className="dc-outline-header">
        <strong className="dc-outline-title">Outline</strong>
        <Button variant="quiet" icon="close" aria-label="Close outline" onClick={close} />
      </div>
      <OutlineTree buildCommandContext={buildCommandContext} />
    </aside>
  );
}

const subscribeToRoom = (onChange: () => void) => {
  const offEditor = useEditorStore.subscribe(onChange);
  const offUi = useUiStore.subscribe(onChange);
  return () => {
    offEditor();
    offUi();
  };
};

/**
 * The current room, held still while a drag or resize is in flight. Every frame of a gesture is a
 * new document, and rebuilding and re-sorting the whole tree for each one is wasted work: the
 * names and nesting don't change, only positions (and so, at most, the reading order — caught up
 * the moment the gesture ends).
 */
function useSettledRoom(): DraftDocument {
  const held = useRef<DraftDocument | null>(null);
  const getSnapshot = useCallback(() => {
    if (!held.current || !useUiStore.getState().interactionActive) held.current = useEditorStore.getState().document;
    return held.current;
  }, []);
  return useSyncExternalStore(subscribeToRoom, getSnapshot);
}

function OutlineTree({ buildCommandContext }: { buildCommandContext: () => CommandContext }) {
  const room = useSettledRoom();
  const selection = useEditorStore((state) => state.selection);
  const rows = useMemo(() => buildOutline(room), [room]);
  const byKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const treeRef = useRef<HTMLUListElement>(null);
  const { flowToScreenPosition, setCenter, getZoom } = useReactFlow();

  const hidden = useCallback(
    (row: OutlineRow): boolean => {
      for (let parent = row.parentKey; parent; parent = byKey.get(parent)?.parentKey ?? null) {
        if (collapsed.has(parent)) return true;
      }
      return false;
    },
    [byKey, collapsed],
  );
  const visible = useMemo(() => rows.filter((row) => !hidden(row)), [rows, hidden]);

  // The roving tab stop. It follows the canvas selection whenever that changes — a shape clicked on
  // the canvas is the one Tab then lands on — and otherwise stays where the arrows last put it.
  const [activeKey, setActiveKey] = useState<string | null>(() => rowKeyForSelection(selection, rows));
  const selectedKey = useMemo(() => rowKeyForSelection(selection, rows, activeKey), [selection, rows, activeKey]);
  // Adjusted during render, React's own pattern for state that follows a prop: the canvas selection
  // moved, so the stop moves with it — and whatever folded the row away unfolds, since a row the
  // canvas just selected must be reachable and visible.
  const [followed, setFollowed] = useState(selectedKey);
  if (selectedKey !== followed) {
    setFollowed(selectedKey);
    if (selectedKey) {
      setActiveKey(selectedKey);
      const row = byKey.get(selectedKey);
      if (row && hidden(row)) {
        const next = new Set(collapsed);
        for (let parent = row.parentKey; parent; parent = byKey.get(parent)?.parentKey ?? null) next.delete(parent);
        setCollapsed(next);
      }
    }
  }
  const current = activeKey && byKey.has(activeKey) && !hidden(byKey.get(activeKey)!) ? activeKey : (visible[0]?.key ?? null);

  // Keep the selected row in view as the canvas selection moves — nearest edge, never a jump. Keyed
  // on the selection alone: `visible` is a new list whenever the room changes, which ran this lookup
  // and its forced layout on every frame of a drag. A row the selection unfolds is in the DOM by now.
  useEffect(() => {
    if (!selectedKey) return;
    treeRef.current?.querySelector<HTMLElement>(`[data-outline-key="${CSS.escape(selectedKey)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selectedKey]);

  const focusRow = useCallback((key: string) => {
    setActiveKey(key);
    treeRef.current?.querySelector<HTMLElement>(`[data-outline-key="${CSS.escape(key)}"]`)?.focus();
  }, []);

  /** Selects the row's element on the canvas and pans it on screen if it was off it — never zooms. */
  const select = useCallback(
    (row: OutlineRow) => {
      const editor = useEditorStore.getState();
      let center: { x: number; y: number } | null = null;
      if (row.kind === 'node') {
        const node = selectNode(editor.document, row.id);
        if (!node) return;
        editor.setSelection({ nodes: [row.id], edges: [] });
        // Inside a collapsed boundary, what there is to see of it is the card.
        center = centerOf(drawnLookup(editor.document.nodes).get(row.id) ?? node);
      } else {
        const edge = selectEdge(editor.document, row.id);
        if (!edge) return;
        editor.setSelection({ nodes: [], edges: [row.id] });
        const drawn = drawnLookup(editor.document.nodes);
        const source = drawn.get(edge.source);
        const target = drawn.get(edge.target);
        if (source && target) {
          const a = centerOf(source);
          const b = centerOf(target);
          center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        }
      }
      if (!center) return;
      const screen = flowToScreenPosition(center);
      const margin = 96;
      const { right, bottom } = canvasBounds();
      const left = document.querySelector('.dc-editor-canvas')?.getBoundingClientRect().left ?? 0;
      const onScreen = screen.x > left + margin && screen.x < right - margin && screen.y > margin && screen.y < bottom - margin;
      if (!onScreen) void setCenter(center.x, center.y, { zoom: getZoom(), duration: motionMs(CAMERA_MS.reveal) });
    },
    [flowToScreenPosition, getZoom, setCenter],
  );

  const toggle = useCallback((key: string, open?: boolean) => {
    setCollapsed((currentSet) => {
      const next = new Set(currentSet);
      const shouldOpen = open ?? next.has(key);
      if (shouldOpen) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const edit = useCallback(
    (row: OutlineRow) => {
      select(row);
      if (useUiStore.getState().flowTrace) {
        if (row.kind === 'edge') useEditorStore.getState().traceEdge(row.id);
        return;
      }
      buildCommandContext().ui.requestEdit(row.id);
    },
    [buildCommandContext, select],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (!current) return;
    const row = byKey.get(current);
    if (!row) return;
    const index = visible.findIndex((candidate) => candidate.key === current);
    const go = (target: OutlineRow | undefined) => {
      if (!target) return;
      focusRow(target.key);
      select(target);
    };
    switch (event.key) {
      case 'ArrowDown':
        go(visible[index + 1]);
        break;
      case 'ArrowUp':
        go(visible[index - 1]);
        break;
      case 'Home':
        go(visible[0]);
        break;
      case 'End':
        go(visible.at(-1));
        break;
      case 'ArrowRight':
        if (row.childKeys.length === 0) break;
        if (collapsed.has(row.key)) toggle(row.key, true);
        else go(byKey.get(row.childKeys[0]!));
        break;
      case 'ArrowLeft':
        if (row.childKeys.length > 0 && !collapsed.has(row.key)) toggle(row.key, false);
        else if (row.parentKey) go(byKey.get(row.parentKey));
        break;
      case 'Enter':
        edit(row);
        break;
      case ' ':
        select(row);
        break;
      case 'Escape':
        useUiStore.getState().setOutlinePanelOpen(false);
        focusCanvas();
        break;
      default:
        return;
    }
    // Claimed here, so the window handler never also nudges the selection or drops a shape.
    event.preventDefault();
    event.stopPropagation();
  };

  // An empty tree is not a tree (it has no items for its role to own), and a bare panel says nothing:
  // say what to do. The keys are the real ones — S makes a Service, a double-click opens the chooser.
  if (rows.length === 0) {
    return (
      <p className="dc-outline-empty dc-muted">
        Nothing in this view yet. Press <kbd>S</kbd> to add a Service, or double-click the canvas to choose a shape. Shapes and
        their connectors list here as you draw.
      </p>
    );
  }

  const selectedIds = new Set([...selection.nodes, ...selection.edges]);

  const renderRow = (row: OutlineRow) => {
    const isCollapsed = collapsed.has(row.key);
    const hasChildren = row.childKeys.length > 0;
    const onClick = (event: MouseEvent) => {
      event.stopPropagation();
      focusRow(row.key);
      select(row);
    };
    const onDoubleClick = (event: MouseEvent) => {
      event.stopPropagation();
      edit(row);
    };
    return (
      <li
        key={row.key}
        role="treeitem"
        aria-level={row.depth}
        aria-expanded={hasChildren ? !isCollapsed : undefined}
        aria-selected={selectedIds.has(row.id)}
        aria-label={row.reading}
        tabIndex={row.key === current ? 0 : -1}
        className="dc-outline-item"
        data-outline-key={row.key}
        data-kind={row.kind}
        data-selected={selectedIds.has(row.id) ? 'true' : undefined}
        onFocus={(event) => { if (event.target === event.currentTarget) setActiveKey(row.key); }}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
      >
        <div className="dc-outline-row" style={{ paddingLeft: 4 + (row.depth - 1) * 14 }}>
          <span
            className="dc-outline-twisty"
            aria-hidden="true"
            data-foldable={hasChildren ? 'true' : undefined}
            onClick={
              hasChildren
                ? (event) => {
                    event.stopPropagation();
                    toggle(row.key);
                  }
                : undefined
            }
          >
            {hasChildren && <Icon name={isCollapsed ? 'forward' : 'down'} size={10} />}
          </span>
          {row.direction && (
            <span className="dc-outline-arrow" aria-hidden="true">
              {row.direction === 'out' ? '→' : row.direction === 'in' ? '←' : '—'}
            </span>
          )}
          <span className="dc-outline-name">{row.label}</span>
          {/* The space is for whoever reads the row as text (axe, a copy): the gap on screen is the row's. */}
          {row.detail && ' '}
          {row.detail && <span className="dc-outline-detail">{row.detail}</span>}
        </div>
      </li>
    );
  };

  return (
    <div className="dc-outline-scroll">
      <ul ref={treeRef} role="tree" aria-label="Shapes and connectors in this view" className="dc-outline-tree" onKeyDown={onKeyDown}>
        {/*
          One flat list, nesting said by `aria-level` alone. A row that held its children's rows had
          their text inside it, and its own name ("Orders API, service, 2 connectors") then left out
          most of what it showed: the name a row is given has to contain the words on it.
        */}
        {visible.map(renderRow)}
      </ul>
    </div>
  );
}
