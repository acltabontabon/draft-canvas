import type { CSSProperties } from 'react';
import type { AnchorBand } from '../document/queueGeometry';
import type { DraftNode, Side } from '../document/types';
import { ANCHOR_OFFSETS, HANDLE_ANCHORS, anchorPoint, type Anchor, type Rect } from '../edges/routing';
import { drawnOf, touching } from '../nodes/contact';
import type { ResolvedStyle } from '../render/style/resolve';
import { HANDLE_DOT } from './hitRings';

export type HandlePlaces = ReadonlyMap<string, CSSProperties>;

/** Where the dots of a shape drawn to its box stand: by shares of the box, so a resize moves nothing here. */
export const BOX_HANDLES: HandlePlaces = new Map(
  HANDLE_ANCHORS.map((anchor) => [
    anchor.id,
    anchor.side === 'top' || anchor.side === 'bottom' ? { left: `${anchor.offset * 100}%` } : { top: `${anchor.offset * 100}%` },
  ]),
);

/** The least room between the middles of two dots of one side, each 9 units across: some of the side
 *  is left between them. */
const PITCH = 12;
/** And between two of different sides, which only have to stay apart. */
const CLEAR = 10.5;
const SIDES_FIRST: readonly Side[] = ['left', 'right', 'top', 'bottom'];
const apart = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

export interface HandleLayout {
  places: HandlePlaces;
  /**
   * The outer two dots of a side with no room for three: a line of text, a queue's end, or a top
   * whose corners come down on the sides' own (a person's shoulders, a folded page). They ran into
   * one another like beads, over the first letter of a Text, and left nothing of the side to pull it
   * wider by. The middle one stands for the side until a connector is being drawn, when every point
   * is there to aim at (`.dc-handle-spare` in `canvas.css`).
   */
  spare: ReadonlySet<string>;
  /**
   * How far it is along an upright side (`y`) and a level one (`x`) from one dot to the next, or to
   * the corner where a side shows only one. While the shape is selected a dot answers for half of that
   * at most: a target that kept its size on screen met the next one below 60%, and a Service's whole
   * side drew arrows. There was no resize pointer on it, and nothing to pull it wider by.
   */
  pitch: { x: number; y: number };
}

/**
 * Where a shape's connection dots stand in its box: the router's own points, each run on to what is
 * drawn there, so a dot is where the end of a line pinned to it would be. `band` is the shape's
 * anchor band from the box's own corner.
 */
export function handleLayout(node: DraftNode, band: AnchorBand | undefined, style: ResolvedStyle): HandleLayout {
  const rect: Rect = { x: 0, y: 0, width: node.width, height: node.height, ...(band ? { anchorBand: band } : {}) };
  const drawn = drawnOf(node, rect, style);
  const dots = HANDLE_ANCHORS.map((anchor) => ({ anchor, at: touching({ ...anchorPoint(rect, anchor.side, anchor.offset), side: anchor.side }, drawn) }));
  // Every side has its middle one. Then three or one, never two, the sides before the top: a line
  // between two shapes runs level more often than not.
  const shown = dots.filter((dot) => dot.anchor.offset === 0.5);
  const spare = new Set<string>();
  const pitch = { x: Infinity, y: Infinity };
  for (const side of SIDES_FIRST) {
    const outer = dots.filter((dot) => dot.anchor.side === side && dot.anchor.offset !== 0.5);
    const fits = outer.every((dot) => shown.every((other) => apart(other.at, dot.at) >= (other.anchor.side === side ? PITCH : CLEAR)));
    if (fits) shown.push(...outer);
    else for (const dot of outer) spare.add(dot.anchor.id);
    const axis = side === 'left' || side === 'right' ? 'y' : 'x';
    const middle = dots.find((dot) => dot.anchor.side === side && dot.anchor.offset === 0.5)!.at[axis];
    const next = fits ? outer.map((dot) => dot.at[axis]) : [0, axis === 'y' ? node.height : node.width];
    pitch[axis] = Math.min(pitch[axis], ...next.map((at) => Math.abs(at - middle)));
  }
  if (!band && !drawn) return { places: BOX_HANDLES, spare, pitch };
  const places = new Map(
    dots.map(({ anchor, at: { x, y } }) => {
      // `right` and `bottom` are distances from the box's own right and bottom edges, which is what
      // React Flow's `right: 0` and `translate(50%)` for a right handle are relative to.
      const place: CSSProperties = anchor.side === 'bottom' ? { left: `${x}px`, bottom: `${node.height - y}px` }
        : anchor.side === 'right' ? { right: `${node.width - x}px`, top: `${y}px` }
          : { left: `${x}px`, top: `${y}px` };
      return [anchor.id, place] as const;
    }),
  );
  return { places, spare, pitch };
}

/**
 * How far along its side a connector's `end` is from the next dot there, which its grab area stops
 * short of (`.dc-edge-endpoint` in `canvas.css`). The dot it stands on is its own; a side with no room
 * for three has only its middle one. None where no other dot is on that side.
 */
export function roomBeside(rect: Rect, end: Anchor): number | undefined {
  const upright = end.side === 'left' || end.side === 'right';
  const along = (point: { x: number; y: number }) => (upright ? point.y : point.x);
  const dots = ANCHOR_OFFSETS.map((offset) => along(anchorPoint(rect, end.side, offset)));
  const shown = Math.abs(dots[1]! - dots[0]!) >= PITCH ? dots : [dots[1]!];
  const gaps = shown.map((dot) => Math.abs(dot - along(end))).filter((gap) => gap > HANDLE_DOT / 2);
  return gaps.length > 0 ? Math.min(...gaps) : undefined;
}

/** For a shape that is not there to be drawn. */
export const NO_HANDLES: HandleLayout = { places: BOX_HANDLES, spare: new Set(), pitch: { x: 0, y: 0 } };

/** Shapes whose handles moved in this turn, for each canvas that has any. */
const waiting = new WeakMap<object, Set<string>>();

/**
 * Has React Flow measure a shape's handles again, with every other shape that asked in the same turn.
 *
 * Asked one shape at a time it is one store update each, and every update runs every handle's and
 * connector's selector. Changing the diagram's style can move the dots of every shape on it.
 */
export function remeasure(id: string, canvas: object, measure: (ids: string[]) => void): void {
  let ids = waiting.get(canvas);
  if (!ids) {
    const asked = new Set<string>();
    ids = asked;
    waiting.set(canvas, asked);
    queueMicrotask(() => {
      waiting.delete(canvas);
      measure([...asked]);
    });
  }
  ids.add(id);
}

/** What `measureNow` needs of React Flow's two stores. */
interface Measured {
  getState: () => { nodeLookup: Map<string, { measured?: { width?: number; height?: number } }> };
}
interface Measures {
  getState: () => { updateNodeInternals: (updates: Map<string, { id: string; nodeElement: HTMLDivElement; force?: boolean }>) => void };
}

/**
 * Has React Flow measure a shape at once, where what it knows is not what is on screen. It hears of a
 * new size from the browser, a frame later; a gesture that starts from the size cannot wait for that.
 */
export function measureNow(id: string, inside: Element, nodes: Measured, options: Measures): void {
  const nodeElement = inside.closest<HTMLDivElement>('.react-flow__node');
  const known = nodes.getState().nodeLookup.get(id)?.measured;
  if (!nodeElement || (known?.width === nodeElement.offsetWidth && known.height === nodeElement.offsetHeight)) return;
  options.getState().updateNodeInternals(new Map([[id, { id, nodeElement, force: true }]]));
}
