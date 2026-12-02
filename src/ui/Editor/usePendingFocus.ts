import { useEffect } from 'react';
import { navigateToElement, navigateToRoom } from '../../commands/depthNavigation';
import type { CommandContext } from '../../commands/types';
import { viewOf } from '../../depth/tree';
import { fileOf, useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';

/**
 * Lands on the element a search result pointed at (`uiStore.pendingFocus`), once the diagram it
 * belongs to is on screen: in its room, framed and briefly lit, as a jump inside a diagram is.
 * An element no longer there lands on its room and says so; a room no longer there says so and
 * stays where the diagram opened. Never another element in its place.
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
    if (pending.documentId !== documentId) return;
    ui.setPendingFocus(null);
    const file = fileOf(useEditorStore.getState());
    const room = viewOf(file, pending.room);
    if (!room) {
      ui.notify('That part of the diagram isn’t there any more.');
      return;
    }
    const kind = room.nodes.some((node) => node.id === pending.elementId) ? 'node' : room.edges.some((edge) => edge.id === pending.elementId) ? 'edge' : null;
    // Let the canvas lay out first: the camera frames what it has measured.
    requestAnimationFrame(() => {
      if (kind) void navigateToElement({ kind, id: pending.elementId, path: pending.room }, buildCommandContext);
      else {
        void navigateToRoom(pending.room);
        useUiStore.getState().notify('That shape isn’t in this diagram any more.');
      }
    });
  }, [pending, documentId, buildCommandContext]);
}
