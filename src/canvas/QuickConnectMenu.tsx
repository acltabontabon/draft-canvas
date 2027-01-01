import { familyKindOf } from '../document/dataStoreGeometry';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMenuPlacement } from './useMenuPlacement';
import { minSizeFor } from '../document/factory';
import type { DraftNode } from '../document/types';
import type { QuickConnectItem } from './quickConnectItems';
import { ShapePreview } from './ShapePreview';

export interface QuickConnectMenuProps {
  /** Screen coordinates — fixed for the life of the menu. */
  screenPosition: { x: number; y: number };
  /** The screen-space box the menu should sit clear of — the ghost previewing the highlighted row
   *  is centred on the drop point, and a menu anchored to that point would cover half of it. Fixed
   *  for the life of the menu like `screenPosition`; absent for a picker with nothing to preview. */
  anchorRect?: { x: number; y: number; width: number; height: number };
  /** Rows, best first — see `quickConnectItems`. */
  items: QuickConnectItem[];
  onSelect: (item: QuickConnectItem) => void;
  /** The row the keyboard/pointer is on, so the caller can preview it. Called with the first row
   *  on open, then on every change; never with an out-of-range index. */
  onHighlight?: (item: QuickConnectItem) => void;
  onDismiss: () => void;
  /** One quiet line above the rows — why there is no suggestion, when `]` opened the picker on a
   *  shape Draft Canvas won't guess for (`continuation/ambiguity.ts`). Not a row: never
   *  highlighted, never chosen. */
  note?: string;
}

/**
 * The tiny type picker offered whenever Draft Canvas needs the user to choose a type rather than
 * guess one: a connection dragged onto empty canvas, a double-click on empty canvas with no
 * tool armed, or `]` on a shape continuation deliberately has no suggestion for (with a `note`
 * saying why) — see `QuickConnectState` in `store/uiStore.ts`.
 *
 * Its rows are data (`quickConnectItems`), best first: when the source node has an obvious next
 * move, that move leads and is already highlighted, so Enter (or Tab) takes it and the ghost on
 * the canvas shows what that means before anything is created. Arrows move the highlight — and
 * the ghost with it — through every row, suggested or not. A choice, still, never a guess; the
 * suggestion just goes first.
 *
 * Clamped to the viewport the same way the flow-anchored popovers are (`useMenuPlacement`).
 */
export function QuickConnectMenu({
  screenPosition,
  anchorRect,
  items,
  onSelect,
  onHighlight,
  onDismiss,
  note,
}: QuickConnectMenuProps) {
  const panel = useRef<HTMLDivElement>(null);
  const [highlighted, setHighlighted] = useState(0);
  // Read by the key listener through refs, so moving the highlight doesn't tear down and re-add the
  // window listeners (and restart the deferred outside-click one) on every arrow press.
  const highlightedRef = useRef(highlighted);
  highlightedRef.current = highlighted;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  // Set by the keys that move the highlight: only they bring its row into view. A row the pointer
  // highlights is already under the pointer, and scrolling it would slide the next one beneath it.
  const revealHighlight = useRef(false);

  // Same focus handling as `ContextMenu`: the menu takes focus so a screen reader follows the
  // highlight (`aria-activedescendant`), and gives it back on close unless a choice moved it on.
  const [returnFocusTo] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useLayoutEffect(() => {
    const menu = panel.current;
    menu?.focus({ preventScroll: true });
    return () => {
      const active = document.activeElement;
      const unclaimed = !active || active === document.body || (menu?.contains(active) ?? false);
      if (unclaimed && returnFocusTo?.isConnected) returnFocusTo.focus({ preventScroll: true });
    };
  }, [returnFocusTo]);

  // The highlighted row is what the canvas previews; report it whenever it (or the row set) changes.
  const current = items[Math.min(highlighted, items.length - 1)];
  useEffect(() => {
    if (current) onHighlight?.(current);
  }, [current, onHighlight]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      switch (event.key) {
        case 'Escape':
          event.stopPropagation();
          onDismiss();
          return;
        case 'ArrowDown':
        case 'ArrowUp': {
          event.preventDefault();
          event.stopPropagation();
          const delta = event.key === 'ArrowDown' ? 1 : -1;
          const count = itemsRef.current.length;
          revealHighlight.current = true;
          setHighlighted((index) => (index + delta + count) % count);
          return;
        }
        case 'Home':
        case 'End': {
          event.preventDefault();
          event.stopPropagation();
          revealHighlight.current = true;
          setHighlighted(event.key === 'Home' ? 0 : Math.max(0, itemsRef.current.length - 1));
          return;
        }
        case 'Enter':
        case 'Tab': {
          event.preventDefault();
          event.stopPropagation();
          // Tab takes the highlighted row, as Enter does; Shift+Tab is its way back, not a second way
          // to choose — it steps the highlight up, and focus stays in the menu either way.
          if (event.key === 'Tab' && event.shiftKey) {
            const count = itemsRef.current.length;
            revealHighlight.current = true;
            setHighlighted((index) => (index - 1 + count) % count);
            return;
          }
          const item = itemsRef.current[Math.min(highlightedRef.current, itemsRef.current.length - 1)];
          if (item) onSelect(item);
          return;
        }
        default:
          return;
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (panel.current && !panel.current.contains(event.target as Node)) onDismiss();
    };
    window.addEventListener('keydown', onKeyDown, true);
    // Screen-pinned, like `ContextMenu`: a resize or losing the window closes it.
    window.addEventListener('resize', onDismiss);
    window.addEventListener('blur', onDismiss);
    // Deferred so the pointerup that released the connection drag does not
    // itself count as the "click outside" that dismisses the menu.
    const id = window.setTimeout(() => window.addEventListener('pointerdown', onPointerDown), 0);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onDismiss);
      window.removeEventListener('blur', onDismiss);
      window.removeEventListener('pointerdown', onPointerDown);
      window.clearTimeout(id);
    };
  }, [onDismiss, onSelect]);

  const { transform, maxHeight } = useMenuPlacement(panel, anchorRect ?? { x: screenPosition.x, y: screenPosition.y, width: 0, height: 0 });

  // The keyboard can move the highlight onto a row scrolled out of view — a row that would then be
  // previewed on the canvas and taken by Enter without its name ever being seen.
  useEffect(() => {
    if (!revealHighlight.current) return;
    revealHighlight.current = false;
    panel.current?.querySelector(`#dc-quick-connect-item-${highlighted}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [highlighted]);

  const firstPreset = items.findIndex((item) => item.kind === 'preset');
  const hasSuggestions = firstPreset > 0;

  return (
    <div
      ref={panel}
      className="dc-quick-connect"
      role="menu"
      aria-label="Add to canvas"
      aria-activedescendant={current ? `dc-quick-connect-item-${Math.min(highlighted, items.length - 1)}` : undefined}
      aria-describedby={note ? 'dc-quick-connect-note' : undefined}
      tabIndex={-1}
      style={{ transform, maxHeight }}
    >
      <div className="dc-quick-connect-heading" aria-hidden="true">
        <span>Add to canvas</span>
        <kbd>Esc</kbd>
      </div>
      {note && (
        <p id="dc-quick-connect-note" className="dc-quick-connect-note">
          {note}
        </p>
      )}
      {items.map((item, index) => (
        <div key={item.id} className="dc-quick-connect-row">
          {hasSuggestions && index === firstPreset && <div className="dc-quick-connect-separator" role="separator" />}
          <button
            id={`dc-quick-connect-item-${index}`}
            type="button"
            role="menuitem"
            className="dc-quick-connect-item"
            data-highlighted={index === highlighted ? 'true' : undefined}
            data-suggested={item.kind === 'continuation' ? 'true' : undefined}
            onPointerEnter={() => setHighlighted(index)}
            onClick={() => onSelect(item)}
          >
            <QuickConnectShape node={item.node} />
            <span className="dc-quick-connect-label">{item.label}</span>
          </button>
        </div>
      ))}
    </div>
  );
}

/** Fixed-pixel details need a real node's logical size; CSS alone scales the result to an icon. */
export function QuickConnectShape({ node }: { node: Pick<DraftNode, 'type'> & Partial<DraftNode> }) {
  const size = minSizeFor(node.type, familyKindOf(node));
  return <ShapePreview node={node} width={size.width} height={size.height} />;
}
