import { useReactFlow } from '@xyflow/react';
import { memo, useEffect, useRef, useState, type RefObject } from 'react';
import { createNode } from '../document/factory';
import { clearSpotNear } from '../document/operations';
import type { DraftNode } from '../document/types';
import { seatOnLine } from '../edges/seat';
import { isFloor } from '../document/folding';
import { drawnNodes } from '../store/drawn';
import { useEditorStore } from '../store/editorStore';
import { presetInput } from '../store/presetInput';
import { useUiStore } from '../store/uiStore';
import { useThemeValue } from '../theme/useTheme';
import { GhostNode } from './ContinuationGhost';
import { NO_GUIDES } from './dragSnap';
import { shapeAt } from './dragTargets';
import { GuideLines } from './GuideLines';
import { snapBypassed } from './snapBypass';
import { computeSnap, snapReach, type Guide } from './snapping';
import { ignoreNextClick, withoutContextMenu } from './strayEvents';
import { useDiagramStyle } from './useDiagramStyle';

/** A point on screen. */
interface Spot {
  clientX: number;
  clientY: number;
}

/** What is often meant to sit on something, or to go round it. Any other shape would hide what it covered. */
const COVERS: ReadonlySet<DraftNode['type']> = new Set(['group', 'text', 'note', 'code']);

interface Landing {
  /** The middle of the shape, on the canvas. */
  centre: { x: number; y: number };
  guides: readonly Guide[];
  /** The connector it would go into the middle of. */
  into: string | null;
}

/**
 * The shape being dragged off the toolbar, or out of the Shapes list: it follows the pointer and goes
 * down where it is let go, at its own size. A tool there is picked with a click and the canvas
 * clicked next, but anyone who has used a palette of shapes drags one out of it first, and nothing
 * came of that.
 *
 * What is drawn is where it lands: lined up with what is around as any dragged shape is, and beside a
 * shape it is held over rather than hiding it. Over a connector it can go into, or on a sequence it
 * can join, letting go does what a click there does with the tool in hand (`onDrop`). Let go anywhere but
 * the canvas, or given up with Escape, nothing is made; back on the toolbar the tool stays picked.
 */
export const CarriedShape = memo(function CarriedShape({
  paneRef,
  connectorAt,
  onDrop,
}: {
  paneRef: RefObject<HTMLDivElement | null>;
  /** The connector under a point that a shape could be put into the middle of. */
  connectorAt: (at: Spot, type: DraftNode['type']) => string | null;
  onDrop: (centre: { x: number; y: number }, into: string | null) => void;
}) {
  const carried = useUiStore((state) => (state.carrying === null ? null : state.armed));
  const { screenToFlowPosition, getZoom } = useReactFlow();
  const theme = useThemeValue();
  const diagramStyle = useDiagramStyle();
  const [held, setHeld] = useState<{ node: DraftNode; guides: readonly Guide[] } | null>(null);
  // Read when they are needed: a render of the canvas part way must not end the drag.
  const latest = useRef({ screenToFlowPosition, getZoom, theme, connectorAt, onDrop });
  useEffect(() => {
    latest.current = { screenToFlowPosition, getZoom, theme, connectorAt, onDrop };
  });

  useEffect(() => {
    const pane = paneRef.current;
    const { carrying: pointerId } = useUiStore.getState();
    if (!carried || !pane || pointerId === null) return;
    const { document } = useEditorStore.getState();
    const shape = createNode({ ...presetInput(carried, latest.current.theme), x: 0, y: 0, id: 'being-carried' });
    const shown = drawnNodes({ document });
    const statics = shown.map(({ x, y, width, height }) => ({ x, y, width, height }));
    // A Boundary's own box holds the shapes it would space.
    const spacing = shown.filter((node) => !isFloor(node));

    const landingAt = (at: Spot): Landing => {
      const { connectorAt, getZoom, screenToFlowPosition } = latest.current;
      const point = screenToFlowPosition({ x: at.clientX, y: at.clientY });
      const size = { width: shape.width, height: shape.height };
      const free = { x: point.x - size.width / 2, y: point.y - size.height / 2, ...size };
      const into = connectorAt(at, shape.type);
      if (into) {
        const seat = seatOnLine(document, into, { ...shape, ...free });
        return { centre: { x: seat.x + size.width / 2, y: seat.y + size.height / 2 }, guides: NO_GUIDES, into };
      }
      // A sequence takes it in where the pointer is.
      if (shapeAt(shown, point)?.type === 'sequence') return { centre: point, guides: NO_GUIDES, into: null };
      const snap = snapBypassed() ? null : computeSnap(free, statics, snapReach(getZoom()).threshold, { spacing });
      const wanted = { ...free, x: free.x + (snap?.dx ?? 0), y: free.y + (snap?.dy ?? 0) };
      const spot = COVERS.has(shape.type) ? wanted : clearSpotNear(document, wanted);
      const moved = spot.x !== wanted.x || spot.y !== wanted.y;
      return { centre: { x: spot.x + size.width / 2, y: spot.y + size.height / 2 }, guides: moved || !snap ? NO_GUIDES : snap.guides, into: null };
    };

    let over = false;
    const letGo = () => {
      if (over) return;
      over = true;
      const ui = useUiStore.getState();
      ui.setInteractionActive(false);
      ui.setSpliceArmedEdgeTarget(null);
      setHeld(null);
      if (pane.hasPointerCapture(pointerId)) pane.releasePointerCapture(pointerId);
    };
    const end = () => {
      letGo();
      useUiStore.getState().setCarrying(null);
    };

    // A gesture in flight, as every drag says: keys, paste and other people's changes wait for it.
    useUiStore.getState().setInteractionActive(true);
    // Held by the canvas from here, so nothing the pointer passes on the way lights up or opens.
    try {
      pane.setPointerCapture(pointerId);
    } catch {
      // The press is already over; its release is on the way, or the next move says so.
    }

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      // The button came up where this page never heard it.
      if (event.pointerType === 'mouse' && event.buttons === 0) {
        end();
        return useUiStore.getState().arm(null);
      }
      event.preventDefault();
      event.stopPropagation();
      const { centre, guides, into } = landingAt(event);
      useUiStore.getState().setSpliceArmedEdgeTarget(into);
      setHeld({ node: { ...shape, x: centre.x - shape.width / 2, y: centre.y - shape.height / 2 }, guides });
    };
    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      event.preventDefault();
      event.stopPropagation();
      const under = window.document.elementFromPoint(event.clientX, event.clientY);
      const landing = under?.closest('.react-flow') ? landingAt(event) : null;
      end();
      ignoreNextClick();
      if (landing) latest.current.onDrop(landing.centre, landing.into);
      // Back where it came from it is a tool that was pressed, however far the press slipped.
      else if (!under?.closest('.dc-create-rail')) useUiStore.getState().arm(null);
    };
    const giveUp = () => {
      end();
      useUiStore.getState().arm(null);
    };
    const onPointerCancel = (event: PointerEvent) => {
      if (event.pointerId === pointerId) giveUp();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      giveUp();
      ignoreNextClick();
    };
    // Another button pressed meanwhile gives it up too, and has no menu for the asking.
    const onOtherButton = (event: MouseEvent) => {
      if (event.button === 0) return;
      event.preventDefault();
      event.stopPropagation();
      giveUp();
      ignoreNextClick();
      withoutContextMenu();
    };
    const onBlur = () => {
      giveUp();
      ignoreNextClick();
    };

    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('mousedown', onOtherButton, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('mousedown', onOtherButton, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
      // Not `end`: an effect may be run twice as it starts (development does), and the second finds
      // what is carried by the store still saying so. Whatever puts the tool down clears that.
      letGo();
    };
  }, [carried, paneRef]);

  if (!held) return null;
  return (
    <>
      <GuideLines guides={held.guides} />
      <div className="dc-being-drawn" data-type={held.node.type} aria-hidden="true">
        <GhostNode node={held.node} theme={theme} diagramStyle={diagramStyle} />
      </div>
    </>
  );
});
