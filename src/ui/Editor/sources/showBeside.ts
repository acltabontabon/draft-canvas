import { useReactFlow, useReactFlowStoreApi } from '@xyflow/react';
import { useCallback } from 'react';
import { CAMERA_MS } from '../../../camera/moves';
import { drawnLookup } from '../../../document/folding';
import { boundsOf } from '../../../document/geometry';
import { motionMs } from '../../../lib/motion';
import { coveredBy, frameOverview } from '../../../presentation/framing';
import { useEditorStore } from '../../../store/editorStore';

/** Two frames: the panel is shown again on the render after its preview is gone, and measured once it is. */
const nextPaint = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

/** The Sources panel as it is on screen, when it is. */
function panelRect(): DOMRect | null {
  const panel = document.querySelector<HTMLElement>('.dc-sources:not([hidden])');
  const rect = panel?.getBoundingClientRect();
  return rect && rect.width > 0 && rect.height > 0 ? rect : null;
}

/**
 * Moves the view so the shapes named are in the part of the canvas the Sources panel does not lie
 * over: after something is added, so the person sees what they added and not the panel that came
 * back over it; after a reference is attached, so the shape it went on is not under the panel.
 *
 * What the panel takes from the view is the arithmetic the Flows panel uses for "Add this view"
 * (`coveredBy`). The zoom is never closer than it was: the view pans, and draws back only when the
 * shapes do not fit beside the panel. `onlyIfCovered` leaves the view alone when none of them is
 * under the panel, which is every time the person could already see what they pointed at.
 */
export function useShowBesidePanel(): (ids: readonly string[], options?: { onlyIfCovered?: boolean }) => Promise<void> {
  const { getViewport, setViewport } = useReactFlow();
  const store = useReactFlowStoreApi().optionsStore;
  return useCallback(
    async (ids, options = {}) => {
      await nextPaint();
      const shapes = drawnLookup(useEditorStore.getState().document.nodes);
      const box = boundsOf(ids.flatMap((id) => shapes.get(id) ?? []));
      const pane = store.getState().domNode?.getBoundingClientRect();
      if (!box || !pane || pane.width <= 0 || pane.height <= 0) return;
      const cover = panelRect();
      const view = { x: pane.left, y: pane.top, width: pane.width, height: pane.height };
      const insets = coveredBy(view, cover ? { x: cover.left, y: cover.top, width: cover.width, height: cover.height } : null);
      const camera = getViewport();
      if (options.onlyIfCovered) {
        // Where the shapes are on screen now, against the strip the panel takes.
        const left = pane.left + camera.x + box.x * camera.zoom;
        const right = left + box.width * camera.zoom;
        const clear = right <= pane.left + pane.width - insets.right && left >= pane.left + insets.left;
        if (clear) return;
      }
      void setViewport(frameOverview(box, { width: pane.width, height: pane.height }, insets, camera.zoom), { duration: motionMs(CAMERA_MS.nudge) });
    },
    [getViewport, setViewport, store],
  );
}
