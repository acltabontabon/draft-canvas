import { useLayoutEffect, useState, type RefObject } from 'react';
import { useUiStore } from '../store/uiStore';
import { rightClearance } from './canvasFrame';
import { anchorsForRect, placementTransform, resolvePlacement, type Placement, type PlacementPoint, type PlacementRect } from './popoverPlacement';
import { useToolbarHeight } from './useToolbarHeight';

/** No conversion needed: a menu pinned to the screen is already in screen space, unlike the flow-space
 *  anchors the other popovers place from — `popoverPlacement.ts`'s math only cares that some space maps
 *  to screen space. */
const identity = (point: PlacementPoint) => point;

/** Same basis as `ElementInspectorPopover`'s `TOP_CLEARANCE`/`EdgeInspectorPopover`'s
 *  `TOOLBAR_CLEARANCE` (`--dc-bar-height: 46px` + margin), kept as its own independent constant
 *  for the same reason those two are — this file can never regress theirs and vice versa. */
const TOP_CLEARANCE = 56;
const BOTTOM_CLEARANCE = 44;
const LEFT_CLEARANCE = 12;
const GAP = 6;

/**
 * Where a small menu pinned to the screen stands: beside the box it was opened for, clear of the
 * toolbar, the Flows panel and the window's edges, and no taller than the room there is.
 *
 * No placement-stability state is needed here, unlike the popovers that follow a shape: the box never
 * moves while the menu is open, so there is nothing to flip against.
 */
export function useMenuPlacement(panel: RefObject<HTMLElement | null>, box: PlacementRect, side: Placement = 'below'): { transform: string; maxHeight: number } {
  const flowPanelOpen = useUiStore((state) => state.flowPanelOpen);
  const [measuredSize, setMeasuredSize] = useState({ width: 0, height: 0 });
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const rect = panel.current?.getBoundingClientRect();
    if (!rect) return;
    if (rect.width > 0 && rect.height > 0 && (rect.width !== measuredSize.width || rect.height !== measuredSize.height)) {
      setMeasuredSize({ width: rect.width, height: rect.height });
    }
  });

  // The toolbar wraps to two rows on a narrow window, and isn't there at all while presenting — so
  // its real height, with `TOP_CLEARANCE` only until it's been measured (same as the inspectors).
  const measuredToolbarHeight = useToolbarHeight(true);
  const toolbarClearance = measuredToolbarHeight !== undefined ? measuredToolbarHeight + 10 : TOP_CLEARANCE;
  const clearances = {
    gap: GAP,
    top: toolbarClearance,
    bottom: BOTTOM_CLEARANCE,
    left: LEFT_CLEARANCE,
    right: rightClearance(flowPanelOpen, LEFT_CLEARANCE),
  };
  const anchors = anchorsForRect(box);
  const placement = resolvePlacement(side, anchors, identity, measuredSize, clearances);
  return {
    transform: placementTransform(placement, anchors, measuredSize, clearances, identity, identity),
    // The list can be taller than a short or magnified window. Capped to the room between the toolbar
    // and the bottom clearance it scrolls instead, as `ContextMenu` does; a resize closes the menu, so
    // nothing can invalidate this.
    maxHeight: Math.max(0, window.innerHeight - toolbarClearance - BOTTOM_CLEARANCE),
  };
}
