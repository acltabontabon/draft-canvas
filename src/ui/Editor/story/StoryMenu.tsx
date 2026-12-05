import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { useFocusReturn } from '../../common/useFocusReturn';

/**
 * A short menu over the presentation's strip: how much of the diagram a flow is told against, and
 * the few things a presenter reaches for once a talk. It opens above the strip the way the flow
 * picker does and keeps the picker's rules, which were each learned the hard way: focus is inside
 * before the first paint (an Escape in that gap ended the presentation), its own Escape stops dead
 * (the editor's cascade would take it for "leave"), and the arrows are consumed even with nowhere
 * to go (one that got out stepped the walkthrough underneath).
 */
export interface StoryMenuItem {
  key: string;
  label: string;
  /** One line under the label: what choosing it does, as a fact. */
  hint?: string;
  /** The key that does the same, shown and not bound here. */
  shortcut?: string;
  /** Present for one choice among several: the item is then a radio. */
  checked?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export function StoryMenu({
  heading,
  items,
  note,
  onClose,
  toggleRef,
}: {
  heading: string;
  items: readonly StoryMenuItem[];
  /** A line under the choices: why they cannot be changed, when they cannot. */
  note?: string;
  onClose: () => void;
  /** The control that opens this, which closes it on its own click. */
  toggleRef?: RefObject<HTMLElement | null>;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  useFocusReturn(true);

  const entries = () => Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? []);

  useLayoutEffect(() => {
    const all = entries();
    (all.find((entry) => entry.getAttribute('aria-checked') === 'true') ?? all[0] ?? rootRef.current)?.focus();
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      // Not on the toggle: closing here re-rendered it closed before its click, which opened it again.
      if (rootRef.current?.contains(event.target) || toggleRef?.current?.contains(event.target)) return;
      onClose();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [onClose, toggleRef]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const consume = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const all = entries();
    switch (event.key) {
      case 'Escape':
        consume();
        onClose();
        return;
      case 'ArrowDown':
      case 'ArrowUp': {
        consume();
        const at = all.indexOf(event.target as HTMLElement);
        all[at + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
        return;
      }
      case 'Home':
      case 'End':
        consume();
        (event.key === 'Home' ? all[0] : all[all.length - 1])?.focus();
        return;
      case 'Tab':
        // A menu is left by choosing or by Escape; Tab out of it would leave it open behind the focus.
        consume();
        onClose();
        return;
      default:
        // Left and Right stay the walkthrough's: the strip stands down while a menu is open
        // (`overlayAboveCanvasIsOpen`), so they do nothing here and never mean two things.
        return;
    }
  };

  return (
    <div className="dc-story-menu" ref={rootRef} role="menu" aria-label={heading} tabIndex={-1} onKeyDown={onKeyDown}>
      <span className="dc-story-menu-title" aria-hidden="true">
        {heading}
      </span>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          className="dc-story-menu-item"
          role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
          aria-checked={item.checked}
          aria-label={item.label}
          aria-description={item.hint}
          disabled={item.disabled}
          onClick={() => {
            item.onSelect();
            onClose();
          }}
        >
          <span className="dc-story-menu-text">
            <span className="dc-story-menu-label">{item.label}</span>
            {item.hint && <span className="dc-story-menu-hint">{item.hint}</span>}
          </span>
          {item.shortcut && <kbd className="dc-story-menu-key">{item.shortcut}</kbd>}
        </button>
      ))}
      {note && <span className="dc-story-menu-note">{note}</span>}
    </div>
  );
}
