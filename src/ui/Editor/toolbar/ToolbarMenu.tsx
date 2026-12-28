import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  anchorsForRect,
  placementTransform,
  resolvePlacement,
  type Placement,
  type PlacementPoint,
} from '../../../canvas/popoverPlacement';
import { isEditableTarget } from '../../../lib/isEditableTarget';
import { ariaShortcut } from '../../../lib/platform';
import { Icon, type IconName } from '../../common/Icon';

export interface ToolbarMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  /** A badge the collapsed trigger is also showing — repeated on the row so opening the menu
   *  says *which* item was asking for attention. */
  dot?: 'new' | 'update';
  /** A picture for the row, in a soft tile — for menus whose rows are choices rather than commands. */
  icon?: IconName;
  /** One plain line under the label: what the row does, for someone who has never used it. */
  detail?: string;
  onSelect: () => void;
}

interface ToolbarMenuProps {
  label?: string;
  /** The trigger's own rect, so the menu hangs off the button rather than off a bare point. */
  anchorRect: DOMRect;
  /** The trigger itself. Pointer events on it are not "outside": it owns the open/closed toggle,
   *  and dismissing here first would let its own click immediately re-open the menu. */
  trigger: HTMLElement | null;
  items: ToolbarMenuItem[];
  onDismiss: () => void;
  /** A heading above the rows (not a row itself, and never highlighted). */
  heading?: string;
  /** An extra class, for a menu dressed differently from the overflow menu. */
  className?: string;
  /** Which side of the trigger it prefers: below for the toolbar, above for the status bar. */
  placement?: Placement;
}

/** `popoverPlacement`'s math only needs a space that maps to itself — the anchor is already in
 *  screen coordinates. Same identity trick `ContextMenu` and `QuickConnectMenu` use. */
const identity = (point: PlacementPoint) => point;

/** Its own clearances, per `popoverPlacement.ts`'s house rule that no two callers share constants
 *  — the toolbar sits at the top of the window, so this one always wants to open downward. */
const TOP_CLEARANCE = 8;
const BOTTOM_CLEARANCE = 12;
const LEFT_CLEARANCE = 8;
const RIGHT_CLEARANCE = 8;
const GAP = 6;

/**
 * The toolbar's overflow menu — Canvas settings, documentation, shortcuts, About and web diagnostics.
 *
 * Structurally modelled on `canvas/ContextMenu.tsx` rather than extracted into a shared generic
 * Menu: the two menus want the same keyboard and
 * dismissal behaviour but different rows (this one has badge dots and key caps, which a
 * canvas right-click never needs), and a shared abstraction would have to grow both.
 */
export function ToolbarMenu({ label = 'More', anchorRect, trigger, items, onDismiss, heading, className, placement: preferred = 'below' }: ToolbarMenuProps) {
  const panel = useRef<HTMLDivElement>(null);
  const [measuredSize, setMeasuredSize] = useState({ width: 0, height: 0 });

  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const rect = panel.current?.getBoundingClientRect();
    if (!rect) return;
    if (
      rect.width > 0 &&
      rect.height > 0 &&
      (rect.width !== measuredSize.width || rect.height !== measuredSize.height)
    ) {
      setMeasuredSize({ width: rect.width, height: rect.height });
    }
  });

  useLayoutEffect(() => {
    panel.current?.focus();
  }, []);

  const [highlight, setHighlight] = useState(0);
  const highlightRef = useRef(highlight);
  highlightRef.current = highlight;
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // While it's open the menu owns bare keys, like the context menu and the palette: an arrow
      // would otherwise also nudge the selection behind it, a letter drop a shape, and Enter start
      // editing the selected node's label. ⌘ chords still reach the editor, and so does typing.
      if (!event.metaKey && !event.ctrlKey && !isEditableTarget(event.target)) event.stopPropagation();
      switch (event.key) {
        case 'Escape':
          event.stopPropagation();
          onDismiss();
          return;
        // Same as `ContextMenu`: leaving by keyboard closes the menu rather than stranding it open
        // over wherever focus landed.
        case 'Tab':
          event.preventDefault();
          event.stopPropagation();
          onDismiss();
          return;
        case 'ArrowDown':
          event.preventDefault();
          setHighlight((at) => Math.min(itemsRef.current.length - 1, at + 1));
          return;
        case 'ArrowUp':
          event.preventDefault();
          setHighlight((at) => Math.max(0, at - 1));
          return;
        case 'Home':
          event.preventDefault();
          setHighlight(0);
          return;
        case 'End':
          event.preventDefault();
          setHighlight(itemsRef.current.length - 1);
          return;
        case 'Enter':
        case ' ': {
          // Only while the menu has focus — never swallow a space typed into a field elsewhere.
          if (!panel.current?.contains(document.activeElement)) return;
          event.preventDefault();
          itemsRef.current[highlightRef.current]?.onSelect();
          return;
        }
        case 'k':
        case 'K':
          // ⌘K reaches the editor (it opens the palette) — the menu steps aside rather than staying
          // open under it, where both would answer the same arrows and one Escape closed the pair.
          if (event.metaKey || event.ctrlKey) onDismiss();
          return;
        default:
          return;
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (trigger?.contains(target)) return;
      if (panel.current && !panel.current.contains(target)) onDismiss();
    };
    window.addEventListener('keydown', onKeyDown, true);
    // A menu pinned to a screen point means nothing once the page under it resizes — same as
    // `ContextMenu` and `QuickConnectMenu`.
    window.addEventListener('resize', onDismiss);
    // Deferred so the click that opened this menu isn't itself the outside-click that closes it.
    const id = window.setTimeout(() => window.addEventListener('pointerdown', onPointerDown), 0);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onDismiss);
      window.removeEventListener('pointerdown', onPointerDown);
      window.clearTimeout(id);
    };
  }, [onDismiss, trigger]);

  const clearances = {
    gap: GAP,
    top: TOP_CLEARANCE,
    bottom: BOTTOM_CLEARANCE,
    left: LEFT_CLEARANCE,
    right: RIGHT_CLEARANCE,
  };
  const anchors = anchorsForRect({
    x: anchorRect.x,
    y: anchorRect.y,
    width: anchorRect.width,
    height: anchorRect.height,
  });
  const placement = resolvePlacement(preferred, anchors, identity, measuredSize, clearances);
  const transform = placementTransform(placement, anchors, measuredSize, clearances, identity, identity);

  // As tall as the window lets it be, then it scrolls (`ContextMenu` does the same): the Present menu
  // has a row for every flow, and a diagram with many of them had its last ones off the screen.
  const maxHeight = Math.max(0, window.innerHeight - TOP_CLEARANCE - BOTTOM_CLEARANCE);
  // The keyboard can move the highlight onto a row scrolled out of view.
  useEffect(() => {
    panel.current?.querySelector(`#dc-toolbar-menu-item-${highlight}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [highlight]);

  return (
    <div
      ref={panel}
      className={['dc-context-menu dc-toolbar-menu', className].filter(Boolean).join(' ')}
      role="menu"
      aria-label={label}
      aria-activedescendant={`dc-toolbar-menu-item-${highlight}`}
      tabIndex={-1}
      // Which side of its button the menu opened on, so it arrives from that button (app.css).
      data-placement={placement}
      style={{ transform, maxHeight }}
    >
      {heading && (
        <div className="dc-toolbar-menu-heading" role="presentation">
          {heading}
        </div>
      )}
      {items.map((item, index) => (
        <button
          key={item.id}
          id={`dc-toolbar-menu-item-${index}`}
          type="button"
          role="menuitem"
          // The visible caps are decoration for the name's purposes — announcing "Keyboard
          // shortcuts question mark" helps nobody. `aria-keyshortcuts` is what conveys this.
          aria-keyshortcuts={ariaShortcut(item.shortcut)}
          className="dc-context-menu-item dc-toolbar-menu-item"
          data-item={item.id}
          data-highlighted={index === highlight ? 'true' : undefined}
          onPointerMove={() => {
            if (highlightRef.current !== index) setHighlight(index);
          }}
          onClick={item.onSelect}
        >
          {item.icon && (
            <span className="dc-toolbar-menu-icon" aria-hidden="true">
              <Icon name={item.icon} />
            </span>
          )}
          {item.detail ? (
            <span className="dc-toolbar-menu-text">
              <span className="dc-context-menu-title">{item.label}</span>
              <span className="dc-toolbar-menu-detail">{item.detail}</span>
            </span>
          ) : (
            <span className="dc-context-menu-title">{item.label}</span>
          )}
          {item.dot && (
            <>
              <span
                className={item.dot === 'update' ? 'dc-update-dot' : 'dc-new-dot'}
                data-inline="true"
                aria-hidden="true"
              />
              {/* The dot is the whole reason the row is flagged — said, not only shown. */}
              <span className="dc-sr-only">{item.dot === 'update' ? ' — update ready' : ' — new'}</span>
            </>
          )}
          {item.shortcut && (
            <span className="dc-context-menu-kbd" aria-hidden="true">
              {item.shortcut.split(' ').map((key, i) => (
                <kbd key={`${key}-${i}`}>{key}</kbd>
              ))}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
