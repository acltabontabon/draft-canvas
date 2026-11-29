import { useCallback, useEffect, useRef, useState } from 'react';
import { useReactFlow, useViewportStore } from '@xyflow/react';
import { headingTo } from '../../canvas/liveCamera';
import { CAMERA_MS } from '../../camera/moves';
import { focusBoundsInView } from '../../commands/search';
import { shortcutFor } from '../../commands/shortcutLookup';
import { boundsOf } from '../../document/operations';
import { fitPadding } from '../../lib/fitPadding';
import { motionMs } from '../../lib/motion';
import { flowFitViewNodes, hasSomethingToFit, useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import { ToolbarMenu, type ToolbarMenuItem } from './toolbar/ToolbarMenu';

/**
 * The zoom percentage, and the menu it opens. Wheel, pinch and the keyboard zoom as they always
 * have; the number is no longer a fit button, because that click now opens this menu.
 *
 * Fit requests from anywhere else (Arrange, a command) are answered by `FitRequests`, which stays
 * mounted while presenting — this control does not.
 */

/** Answers `uiStore.requestFit`. Kept mounted in every mode, including presentation. */
export function FitRequests() {
  const { fitView } = useReactFlow();
  const fitRequestId = useUiStore((state) => state.fitRequestId);
  useEffect(() => {
    if (fitRequestId === 0) return;
    const state = useEditorStore.getState();
    if (hasSomethingToFit(state)) void fitView({ padding: fitPadding(0.2), duration: motionMs(CAMERA_MS.nudge), nodes: flowFitViewNodes(state) });
    useUiStore.getState().clearFitRequest(fitRequestId);
  }, [fitRequestId, fitView]);
  return null;
}

export function ZoomControl() {
  const percent = useViewportStore((state) => Math.round(state.transform[2] * 100));
  const width = useViewportStore((state) => state.width);
  const height = useViewportStore((state) => state.height);
  const selected = useEditorStore((state) => state.selection.nodes.length);
  const { zoomIn, zoomOut, zoomTo, fitView, setViewport } = useReactFlow();
  const ref = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ rect: DOMRect; trigger: HTMLElement } | null>(null);
  const close = useCallback(() => {
    setMenu(null);
    ref.current?.focus();
  }, []);
  const choose = (action: () => void) => () => {
    close();
    action();
  };
  const zoomFor = motionMs(CAMERA_MS.zoom);
  const fitDiagram = () => {
    const state = useEditorStore.getState();
    if (hasSomethingToFit(state)) void fitView({ padding: fitPadding(0.2), duration: motionMs(CAMERA_MS.nudge), nodes: flowFitViewNodes(state) });
  };
  const fitSelection = () => {
    const state = useEditorStore.getState();
    const wanted = new Set(state.selection.nodes);
    const bounds = boundsOf(state.document.nodes.filter((node) => wanted.has(node.id)));
    focusBoundsInView(
      {
        viewWidth: width,
        viewHeight: height,
        setViewport: (viewport, options) => {
          const duration = options?.duration ?? motionMs(CAMERA_MS.nudge);
          headingTo(viewport, duration);
          return setViewport(viewport, { duration });
        },
      },
      bounds,
    );
  };
  const items: ToolbarMenuItem[] = [
    { id: 'in', label: 'Zoom in', shortcut: shortcutFor('zoom-in'), onSelect: choose(() => void zoomIn({ duration: zoomFor })) },
    { id: 'out', label: 'Zoom out', shortcut: shortcutFor('zoom-out'), onSelect: choose(() => void zoomOut({ duration: zoomFor })) },
    { id: '100', label: 'Zoom to 100%', shortcut: shortcutFor('zoom-reset'), onSelect: choose(() => void zoomTo(1, { duration: zoomFor })) },
    { id: '50', label: '50%', onSelect: choose(() => void zoomTo(0.5, { duration: zoomFor })) },
    { id: '200', label: '200%', onSelect: choose(() => void zoomTo(2, { duration: zoomFor })) },
    { id: 'fit', label: 'Fit diagram', shortcut: shortcutFor('fit'), separated: true, onSelect: choose(fitDiagram) },
    ...(selected > 0 ? [{ id: 'fit-selection', label: 'Fit selection', onSelect: choose(fitSelection) }] : []),
  ];
  return (
    <>
      <button
        ref={ref}
        type="button"
        className="dc-zoom-value"
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        aria-label={`${percent}%, zoom`}
        onClick={(event) => {
          const trigger = event.currentTarget;
          setMenu((open) => (open ? null : { rect: trigger.getBoundingClientRect(), trigger }));
        }}
      >
        {percent}%
      </button>
      {menu && (
        <ToolbarMenu label="Zoom" anchorRect={menu.rect} trigger={menu.trigger} items={items} onDismiss={close} placement="above" />
      )}
    </>
  );
}
