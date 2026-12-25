import { useEffect } from 'react';
import { namedKey } from '../../../commands/chords';
import { isImeKeyEvent } from '../../../lib/isEditableTarget';
import { useUiStore } from '../../../store/uiStore';

/**
 * ⌘K on macOS, Ctrl+K elsewhere, opens the library's search wherever Home or the Library is on
 * screen (the editor keeps ⌘K for its own palette, which reaches other diagrams too). Not while
 * another dialog is open: its keys are its own.
 */
export function useSearchShortcut(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented || isImeKeyEvent(event)) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || namedKey(event).toLowerCase() !== 'k') return;
      const ui = useUiStore.getState();
      if (!ui.universalSearchOpen && document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      ui.setUniversalSearchOpen(!ui.universalSearchOpen);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
