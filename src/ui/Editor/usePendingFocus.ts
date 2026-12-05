import { useEffect } from 'react';
import { landOn } from '../../commands/landing';
import type { CommandContext } from '../../commands/types';
import { fileOf, useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';

/**
 * Lands on the element a search result pointed at (`uiStore.pendingFocus`), once the entry it
 * belongs to is the diagram on screen: in its room, framed and briefly lit, as a jump inside a
 * diagram is (`commands/landing.ts`). The entry is what decides it: only once `openEntry` has opened
 * that entry, with its document id as a check, so a copy on screen that shares the document id is
 * never landed in by mistake. Never another element in its place.
 *
 * Also lets `uiStore.cameFrom` go once a diagram other than the one it leads back from is opened.
 */
export function usePendingFocus(buildCommandContext: () => CommandContext): void {
  const documentId = useEditorStore((state) => fileOf(state).metadata.id);
  const pending = useUiStore((state) => state.pendingFocus);
  useEffect(() => {
    if (!pending) return;
    const ui = useUiStore.getState();
    if (Date.now() > pending.until) {
      ui.setPendingFocus(null);
      return;
    }
    if (!pending.opened || (pending.documentId !== undefined && pending.documentId !== documentId)) return;
    ui.setPendingFocus(null);
    // Let the canvas lay out first: the camera frames what it has measured.
    requestAnimationFrame(() => void landOn(pending, buildCommandContext));
  }, [pending, documentId, buildCommandContext]);

  // Read, not subscribed: `cameFrom` is set while the diagram it leads back to is still on screen,
  // and that diagram may be shown again for a moment on the way (an editor mounted afresh).
  useEffect(() => {
    const ui = useUiStore.getState();
    if (ui.cameFrom && documentId !== ui.cameFrom.toDocumentId && documentId !== ui.cameFrom.documentId) ui.setCameFrom(null);
  }, [documentId]);
}
