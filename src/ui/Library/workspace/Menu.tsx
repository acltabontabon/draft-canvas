import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface MenuItem {
  label: string;
  run: () => void;
  /** Shown with a check: a collection the entries are in. */
  checked?: boolean;
  /** Asks before it acts (its own dialog), so it is set apart. */
  careful?: boolean;
}

/** A word over the choices that follow it ("Edited", "Project"): read, never chosen. */
export interface MenuHeading {
  heading: string;
}

export type MenuEntry = MenuItem | MenuHeading | 'separator';

const isItem = (entry: MenuEntry): entry is MenuItem => entry !== 'separator' && !('heading' in entry);

/**
 * A small menu at a point or under an element: arrow keys move, Enter chooses, Escape and a click
 * outside close it, and focus goes back where it was. Used for a card's actions, a place's own (a
 * project's, a collection's) and the toolbar's Filter and order.
 */
export function Menu({ at, items, label, onClose }: { at: { x: number; y: number }; items: MenuEntry[]; label: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(at);
  const [active, setActive] = useState(0);
  const choices = items.filter(isItem);
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    setPlace({ x: Math.max(8, Math.min(at.x, window.innerWidth - width - 8)), y: Math.max(8, Math.min(at.y, window.innerHeight - height - 8)) });
  }, [at.x, at.y]);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Once a menu: focus its first choice, close on a press outside, and give focus back when it goes.
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')?.focus();
    const away = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) closeRef.current();
    };
    // Pinned to a point on screen, which means nothing once the window changes size: it was left off
    // the edge. The editor's own menus close the same way.
    const resized = () => closeRef.current();
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('resize', resized);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('resize', resized);
      if (back && document.contains(back)) back.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const item = ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')[active];
    item?.focus();
    item?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);
  const choose = (item: MenuItem) => {
    onClose();
    item.run();
  };
  let index = -1;
  return (
    <div
      ref={ref}
      className="dc-ws-menu dc-overlay"
      role="menu"
      aria-label={label}
      style={{ left: place.x, top: place.y }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          setActive((current) => (current + (event.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length);
        } else if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          setActive(event.key === 'Home' ? 0 : choices.length - 1);
        } else if (event.key === 'Tab') {
          event.preventDefault();
        }
      }}
    >
      {items.map((item, i) => {
        if (item === 'separator') return <div key={`s${i}`} className="dc-ws-menu-separator" role="separator" />;
        if (!isItem(item)) return <div key={`h${i}`} className="dc-ws-menu-heading" role="presentation">{item.heading}</div>;
        index += 1;
        const at = index;
        return (
          <button
            key={`${i}:${item.label}`}
            type="button"
            role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={item.checked}
            tabIndex={at === active ? 0 : -1}
            className="dc-ws-menu-item"
            data-careful={item.careful ? '' : undefined}
            onPointerMove={() => setActive(at)}
            onClick={() => choose(item)}
          >
            {item.checked !== undefined && <span className="dc-ws-menu-check" aria-hidden="true">{item.checked ? '✓' : ''}</span>}
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
