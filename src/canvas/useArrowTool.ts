import { useReactFlow } from '@xyflow/react';
import { useEffect, type RefObject } from 'react';
import { sayOfArrow } from '../commands/arrowTool';
import { isEditableTarget, isImeKeyEvent, overlayAboveCanvasIsOpen } from '../lib/isEditableTarget';
import { asksForMenu } from '../lib/platform';
import { drawnNodes } from '../store/drawn';
import { useEditorStore } from '../store/editorStore';
import { nodeIndex } from '../store/selectors';
import { useUiStore } from '../store/uiStore';
import { shapeAt } from './dragTargets';
import { DRAW_THRESHOLD_PX } from './gestureThresholds';

/** A point on screen: a mouse's, or a finger's. */
interface Spot {
  clientX: number;
  clientY: number;
}

const spotOf = (event: MouseEvent | TouchEvent): Spot | undefined => ('touches' in event ? event.touches[0] : event);

const elementOf = (pane: Element, id: string): Element | null => pane.querySelector(`.react-flow__node[data-id=${JSON.stringify(id)}]`);

/** The dot of a drawn shape on the side a drag is heading for. Hidden or not, a dot is always there. */
function dotTowards(shape: Element, from: Spot, to: Spot): Element | null {
  const away = Math.hypot(to.clientX - from.clientX, to.clientY - from.clientY) || 1;
  const along = { x: (to.clientX - from.clientX) / away, y: (to.clientY - from.clientY) / away };
  let best: Element | null = null;
  let most = -Infinity;
  for (const dot of shape.querySelectorAll('.react-flow__handle')) {
    const box = dot.getBoundingClientRect();
    const x = box.x + box.width / 2 - from.clientX;
    const y = box.y + box.height / 2 - from.clientY;
    // As far along the way as it goes, less how far off it.
    const reach = x * along.x + y * along.y - Math.abs(x * along.y - y * along.x) / 2;
    if (reach <= most) continue;
    most = reach;
    best = dot;
  }
  return best;
}

/** What a click with the Arrow in hand does: the first says where the arrow starts, the next where it goes. */
export function clickWithArrow(shape: string | undefined, at: Spot, onLand: (source: string, at: Spot) => void): void {
  const { arrow, setArrow } = useUiStore.getState();
  if (!arrow) return;
  if (arrow.from) {
    if (shape === arrow.from) return;
    setArrow(null);
    onLand(arrow.from, at);
  } else if (shape) {
    setArrow({ from: shape });
    sayOfArrow('Now click the shape it points to.');
  } else sayOfArrow('An arrow goes from one shape to another. Start on a shape.');
}

/**
 * The Arrow tool: picked from the Shapes list or ⌘K, then one drag from anywhere on a shape to
 * anywhere on another, or a click on the one and then on the other. Drawing from a shape's own dots
 * needs no tool and stays the quick way; this is for whoever looks for an arrow among the shapes, where
 * every other drawing tool has one, and found nothing.
 *
 * It is not a second way of connecting. Once a press on a shape has travelled further than a click ever
 * slips it is handed to the dot on the side it is heading for, so the line, what it snaps to, what takes
 * it, Escape and a drop on bare canvas (which asks for a shape to connect to) are the ordinary gesture's
 * (`Canvas.tsx`), and so is the connector. `onLand` is that gesture's end, for the second of two clicks.
 *
 * It puts itself down after one arrow, as a shape tool does after one shape. A finger on bare canvas
 * still pans, and so does a drag there with Space held.
 */
export function useArrowTool(paneRef: RefObject<HTMLDivElement | null>, interactive: boolean, onLand: (source: string, at: Spot) => void): void {
  const held = useUiStore((state) => interactive && state.arrow !== null);
  const from = useUiStore((state) => state.arrow?.from ?? null);
  const { screenToFlowPosition } = useReactFlow();

  // The shape clicked first wears the ring a shape wears when a line is about to land on it.
  useEffect(() => {
    const shape = from && paneRef.current ? elementOf(paneRef.current, from) : null;
    shape?.setAttribute('data-arrow-from', '');
    return () => shape?.removeAttribute('data-arrow-from');
  }, [from, paneRef]);

  // Deleted, undone or taken away by somebody else, it is no longer a place to start from.
  const gone = useEditorStore((state) => from !== null && !nodeIndex(state.document.nodes).has(from));
  useEffect(() => {
    if (gone) useUiStore.getState().setArrow({ from: null });
  }, [gone]);

  useEffect(() => {
    const pane = paneRef.current;
    if (!held || !pane) return;
    let press: { at: Spot; shape: Element | null; handed: boolean } | null = null;
    let handing = false;
    let spaceHeld = false;

    const onTheCanvas = (event: Event) => event.target instanceof Element && event.target.closest('.react-flow__renderer') !== null;
    const shapeUnder = (event: Event, at: Spot): string | undefined => {
      // A dot is its shape's, though half of it lies outside the shape.
      const dot = (event.target as Element).closest('.react-flow__handle');
      if (dot) return dot.closest('.react-flow__node')?.getAttribute('data-id') ?? undefined;
      const state = useEditorStore.getState();
      return shapeAt(drawnNodes(state), screenToFlowPosition({ x: at.clientX, y: at.clientY }), state.selection.nodes)?.id;
    };
    const travelled = (from: Spot, to: Spot) => Math.hypot(to.clientX - from.clientX, to.clientY - from.clientY) >= DRAW_THRESHOLD_PX;

    // The press is the arrow's: it moves and selects nothing.
    const onPress = (event: MouseEvent | TouchEvent) => {
      if (handing) return;
      press = null;
      const spot = spotOf(event);
      if (!spot || !onTheCanvas(event)) return;
      // Two fingers are the camera's, and so is any button but the first.
      const fingers = 'touches' in event ? event.touches.length : 0;
      if (fingers > 1 || (!('touches' in event) && (event.button !== 0 || asksForMenu(event)))) return;
      const at = { clientX: spot.clientX, clientY: spot.clientY };
      const under = shapeUnder(event, at);
      press = { at, shape: under ? elementOf(pane, under) : null, handed: false };
      if (under || (fingers === 0 && !spaceHeld)) event.stopPropagation();
    };
    const onMove = (event: MouseEvent | TouchEvent) => {
      if (!press) return;
      // Joined by another finger, or let go where this page never heard it.
      if ('touches' in event ? event.touches.length > 1 : event.buttons === 0) press = null;
      const spot = spotOf(event);
      if (!press?.shape || press.handed || !spot || !travelled(press.at, spot)) return;
      press.handed = true;
      handing = true;
      // Pressed where the drag began, the dot takes this very move for the line's first.
      dotTowards(press.shape, press.at, spot)?.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true, view: window, button: 0, buttons: 1, ...press.at }),
      );
      handing = false;
    };
    const onClick = (event: MouseEvent) => {
      if (!onTheCanvas(event)) return;
      event.stopPropagation();
      const was = press;
      press = null;
      // A line that was drawn, or given up: where it ended has said all there is to say.
      if (was?.handed) return;
      // Dragged from bare canvas, wherever to, it is not a click on what it was let go on.
      const dragged = was !== null && travelled(was.at, event) && !useUiStore.getState().arrow?.from;
      clickWithArrow(dragged ? undefined : shapeUnder(event, event), event, onLand);
    };
    const onDoubleClick = (event: MouseEvent) => {
      if (onTheCanvas(event)) event.stopPropagation();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Space' && !isEditableTarget(event.target)) spaceHeld = true;
      // With a line under way Escape gives up the line (its own listener); the tool stays in hand. And
      // it is the word being typed's, the menu's or ⌘K's before it is the tool's.
      if (event.key !== 'Escape' || useUiStore.getState().interactionActive) return;
      if (isImeKeyEvent(event) || isEditableTarget(event.target) || overlayAboveCanvasIsOpen()) return;
      event.preventDefault();
      event.stopPropagation();
      const { arrow, setArrow } = useUiStore.getState();
      setArrow(arrow?.from ? { from: null } : null);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') spaceHeld = false;
    };
    const onBlur = () => {
      spaceHeld = false;
    };

    pane.addEventListener('mousedown', onPress, true);
    pane.addEventListener('touchstart', onPress, true);
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('touchmove', onMove, true);
    pane.addEventListener('click', onClick, true);
    pane.addEventListener('dblclick', onDoubleClick, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      pane.removeEventListener('mousedown', onPress, true);
      pane.removeEventListener('touchstart', onPress, true);
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('touchmove', onMove, true);
      pane.removeEventListener('click', onClick, true);
      pane.removeEventListener('dblclick', onDoubleClick, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [held, onLand, paneRef, screenToFlowPosition]);
}
