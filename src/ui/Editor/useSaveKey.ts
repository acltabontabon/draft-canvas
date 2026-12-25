import { useEffect, useRef } from 'react';
import { namedKey } from '../../commands/chords';
import { hostKind } from '../../host/hostInfo';
import { overlayAboveCanvasIsOpen } from '../../lib/isEditableTarget';
import { authoringNow } from '../../store/authoring';
import { useCollabStore } from '../../store/collabStore';
import { useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';

/**
 * ⌘S in a browser. Pressed from habit, it opened the browser's own "Save page" over a diagram that
 * had already been saved. It writes what is waiting (`save`) and says where that went, with the one
 * thing somebody may have meant instead: a file of their own. In the desktop app the key is the
 * menu's; a copy this device does not keep (a guest's, one held in memory only) is left to the
 * browser, and a save that fails says so itself.
 */
export function useSaveKey(save: () => Promise<boolean>, durable: boolean): void {
  const latest = useRef(save);
  useEffect(() => {
    latest.current = save;
  }, [save]);
  useEffect(() => {
    if (!durable || hostKind() !== null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || namedKey(event).toLowerCase() !== 's') return;
      // On the way down, since a name or a connector's words being typed keep their keys to themselves.
      // A dialog hears it first: it may be waiting for the keys somebody wants for a command.
      if (overlayAboveCanvasIsOpen() === (event.eventPhase === Event.CAPTURING_PHASE)) return;
      if (!authoringNow() || useCollabStore.getState().role === 'guest') return;
      event.preventDefault();
      // With two copies of the diagram to choose between, the status corner is already asking.
      if (event.repeat || useEditorStore.getState().save.conflict) return;
      void latest.current().then((saved) => {
        if (!saved) return;
        useUiStore.getState().notify('Saved in this browser, as every change is.', 'info', {
          label: 'Keep a file too',
          run: () => useUiStore.getState().setExportOpen(true),
        });
      });
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [durable]);
}
