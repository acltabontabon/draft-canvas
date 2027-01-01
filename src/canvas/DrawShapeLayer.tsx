import { useReactFlow } from '@xyflow/react';
import { memo, useEffect, useState, type RefObject } from 'react';
import { createNode, maxSizeFor } from '../document/factory';
import type { DraftNode } from '../document/types';
import type { Rect } from '../edges/routing';
import { isEditableTarget } from '../lib/isEditableTarget';
import { asksForMenu } from '../lib/platform';
import type { Preset } from '../lib/presets';
import { drawnNodes } from '../store/drawn';
import { useEditorStore } from '../store/editorStore';
import { presetInput } from '../store/presetInput';
import { useUiStore } from '../store/uiStore';
import { useThemeValue } from '../theme/useTheme';
import { GhostNode } from './ContinuationGhost';
import { drawnBox } from './drawShape';
import { DRAW_THRESHOLD_PX } from './gestureThresholds';
import { GuideLines } from './GuideLines';
import { minResizeSizeFor, neighboursOf, type Neighbour, type SizeLimits } from './resizeSnap';
import { wholeRect } from './resizeGesture';
import { snapBypassed } from './snapBypass';
import { snapReach, type Guide } from './snapping';
import { ignoreNextClick, withoutContextMenu } from './strayEvents';
import { useDiagramStyle } from './useDiagramStyle';

/** What on the canvas is pressed for itself, tool in hand or not. */
const CONTROLS = '.react-flow__handle, .react-flow__resize-control, .react-flow__edgeupdater, button, [role="button"], a';

/** Shapes whose size is not the person's to draw: a Junction is a dot, and a sequence is as big as
 *  what is in it. Dragged, they are put down where the drag ends. */
const isSized = (type: DraftNode['type']): boolean => type !== 'ellipse' && type !== 'sequence';

/**
 * Drawing the shape in hand by dragging: a tool picked and dragged across the canvas makes that
 * shape where it was dragged, at the size it was dragged to, as any drawing tool does. A drag used to
 * draw a selection rectangle and leave the tool in hand with nothing made, which is how somebody who
 * has used another diagram tool first tries to draw a boundary round what they have.
 *
 * A click still places a shape at its own size: nothing is taken until the press has travelled
 * further than a click ever slips. A drag may start on a shape as well as on the canvas (a boundary
 * is drawn round what is there), but never on a dot, a grip or a button. A finger's drag pans, tool
 * in hand or not, and so does any drag with Space held.
 */
export const DrawShapeLayer = memo(function DrawShapeLayer({ paneRef, onDraw }: { paneRef: RefObject<HTMLDivElement | null>; onDraw: (preset: Preset, box: Rect) => void }) {
  const armed = useUiStore((state) => state.armed);
  const { screenToFlowPosition, getZoom } = useReactFlow();
  const theme = useThemeValue();
  const diagramStyle = useDiagramStyle();
  const [drawn, setDrawn] = useState<{ node: DraftNode; guides: readonly Guide[] } | null>(null);

  useEffect(() => {
    const pane = paneRef.current;
    if (!armed || !pane) return;
    const shape = createNode({ ...presetInput(armed, theme), x: 0, y: 0, id: 'being-drawn' });
    const limits: SizeLimits = { min: minResizeSizeFor(shape), max: maxSizeFor(shape.type) ?? { width: Infinity, height: Infinity } };
    let press: { pointerId: number; client: { x: number; y: number }; from: { x: number; y: number }; statics: readonly Neighbour[] | null } | null = null;
    let spaceHeld = false;

    const boxTo = (event: PointerEvent, { from, statics }: { from: { x: number; y: number }; statics: readonly Neighbour[] }) => {
      const to = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      if (!isSized(shape.type)) return { rect: { x: to.x - shape.width / 2, y: to.y - shape.height / 2, width: shape.width, height: shape.height }, guides: [] };
      return drawnBox(from, to, limits, snapBypassed() ? [] : statics, snapReach(getZoom()).threshold);
    };

    /** Ends the gesture with nothing made. */
    const giveUp = () => {
      const was = press;
      press = null;
      if (!was?.statics) return;
      useUiStore.getState().setInteractionActive(false);
      setDrawn(null);
      if (pane.hasPointerCapture(was.pointerId)) pane.releasePointerCapture(was.pointerId);
    };

    const onPointerDown = (event: PointerEvent) => {
      if (press?.statics || spaceHeld || event.button !== 0 || asksForMenu(event) || !event.isPrimary || event.pointerType === 'touch') return;
      // One let go where this canvas does not hear it (on the toolbar) is over with the next.
      press = null;
      const { target } = event;
      if (!(target instanceof Element) || !target.closest('.react-flow__renderer') || target.closest(CONTROLS) || isEditableTarget(target)) return;
      const client = { x: event.clientX, y: event.clientY };
      press = { pointerId: event.pointerId, client, from: screenToFlowPosition(client), statics: null };
    };
    // A shape under the press would be dragged by it: React Flow's own drag listens for the mouse.
    const onMouseDown = (event: MouseEvent) => {
      if (press) event.stopPropagation();
    };
    // Another button pressed meanwhile gives it up, as it does a connector's line: its menu opened over
    // the drawing, and over the name of the shape that was then made.
    const onOtherButton = (event: MouseEvent) => {
      if (!press || event.button === 0) return;
      event.preventDefault();
      event.stopPropagation();
      giveUp();
      ignoreNextClick();
      withoutContextMenu();
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointerId) return;
      // It was let go where this page never heard it; a pen goes on being heard over the canvas.
      if (event.buttons === 0) return giveUp();
      let { statics } = press;
      if (!statics) {
        if (Math.hypot(event.clientX - press.client.x, event.clientY - press.client.y) < DRAW_THRESHOLD_PX) return;
        statics = neighboursOf(drawnNodes(useEditorStore.getState()), shape);
        press.statics = statics;
        pane.setPointerCapture(event.pointerId);
        const ui = useUiStore.getState();
        // A gesture in flight, as every drag says: keys, paste and other people's changes wait for it.
        ui.setInteractionActive(true);
        // A click here would have gone into the connector under it; a drag draws over it.
        ui.setSpliceArmedEdgeTarget(null);
      }
      event.preventDefault();
      event.stopPropagation();
      const { rect, guides } = boxTo(event, { from: press.from, statics });
      setDrawn({ node: { ...shape, ...wholeRect(rect) }, guides });
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointerId) return;
      const { from, statics } = press;
      // Never became a drag: the click that follows places the shape, as it always has.
      if (!statics) {
        press = null;
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const { rect } = boxTo(event, { from, statics });
      giveUp();
      ignoreNextClick();
      onDraw(armed, wholeRect(rect));
    };
    const onPointerCancel = (event: PointerEvent) => {
      if (press && event.pointerId === press.pointerId) giveUp();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Space' && !isEditableTarget(event.target)) spaceHeld = true;
      if (event.key !== 'Escape' || !press?.statics) return;
      // The drawing is what is given up. The tool stays in hand for another try, and Escape again puts it down.
      event.preventDefault();
      event.stopPropagation();
      giveUp();
      ignoreNextClick();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') spaceHeld = false;
    };
    const onBlur = () => {
      spaceHeld = false;
      // Let go back on the canvas, what was being drawn is not a click that places a shape.
      if (press?.statics) ignoreNextClick();
      giveUp();
    };

    pane.addEventListener('pointerdown', onPointerDown, true);
    pane.addEventListener('mousedown', onMouseDown, true);
    pane.addEventListener('pointermove', onPointerMove, true);
    pane.addEventListener('pointerup', onPointerUp, true);
    pane.addEventListener('pointercancel', onPointerCancel, true);
    pane.addEventListener('lostpointercapture', onPointerCancel, true);
    window.addEventListener('mousedown', onOtherButton, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      pane.removeEventListener('pointerdown', onPointerDown, true);
      pane.removeEventListener('mousedown', onMouseDown, true);
      pane.removeEventListener('pointermove', onPointerMove, true);
      pane.removeEventListener('pointerup', onPointerUp, true);
      pane.removeEventListener('pointercancel', onPointerCancel, true);
      pane.removeEventListener('lostpointercapture', onPointerCancel, true);
      window.removeEventListener('mousedown', onOtherButton, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      giveUp();
    };
  }, [armed, getZoom, onDraw, paneRef, screenToFlowPosition, theme]);

  if (!drawn) return null;
  return (
    <>
      <GuideLines guides={drawn.guides} />
      <div className="dc-being-drawn" data-type={drawn.node.type} aria-hidden="true">
        <GhostNode node={drawn.node} theme={theme} diagramStyle={diagramStyle} />
      </div>
    </>
  );
});
