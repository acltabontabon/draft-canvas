/**
 * What a canvas editor must keep clear of while a connector is selected — the connector's own
 * controls, and while a drag runs, the pointer and the shape it's about to land on.
 *
 * One small store per canvas (keyed on its React Flow instance, so two editors never share one and
 * it goes with its canvas). It holds three things and nothing else:
 *
 * - `rest`: the selected connector's geometry as `DraftEdgeView` last drew it at rest — its ends,
 *   its line, its words and chips — published once per change by the view that already worked it
 *   all out, so nothing here routes, measures or reads the DOM. Stamped with the connector and the
 *   room document it came from: a snapshot from anything else is never used.
 * - `gesture`: an end or a bend being dragged right now — where the pointer is, and the shape under it.
 * - `zoom`: the zoom the canvas last sized its hit rings for (`useZoomVariable`), which lags the
 *   camera; rings are as big as that zoom made them, seen at the camera's zoom.
 *
 * None of it is saved, undone, shared or exported: it is how the editor is placed, nothing more.
 */
import type { DraftPoint, EdgeRouting } from '../document/types';
import type { DraftNode } from '../document/types';
import { handlesFor, MIN_HANDLE_RUN_PX, quantizedZoom } from '../edges/bendHandles';
import { inflate, segmentBoxes, type Box } from '../lib/math';
import { coarsePointer, hitRing } from './hitRings';
import type { OverlayPlacementInput, OverlaySide, WeightedBox } from './overlayPlacement';

export type LabelSide = 'top' | 'bottom' | 'left' | 'right';

export interface ConnectorRest {
  /** What the snapshot says, in one string: a publish with the same key and document changes nothing. */
  key: string;
  edgeId: string;
  /** The room document it was drawn from. */
  doc: unknown;
  routing: EdgeRouting;
  source: DraftPoint;
  target: DraftPoint;
  polyline: readonly DraftPoint[];
  d: string;
  /** Its words (label chip or caption), else a small box at its label point — what the editor belongs to. */
  anchor: Box;
  labelSide: LabelSide;
  /** Its other chips: condition, attachments, open point, reply, step badge. */
  chips: readonly Box[];
  /** Whether it shows bend handles (a sole selection, not a portal). */
  bends: boolean;
  /** The shapes at either end, and nearby ones its route went round. */
  ends: readonly Box[];
  nearby: readonly Box[];
  status?: string;
}

export interface ConnectorGesture {
  edgeId: string;
  kind: 'endpoint' | 'bend';
  /** The end being dragged, whose own ring then moves with the pointer. */
  endpoint?: 'source' | 'target';
  point: DraftPoint;
  /** The shape the end would land on, when there is one. */
  drop?: Box | null;
}

export interface ConnectorOverlayStore {
  rest: () => ConnectorRest | null;
  gesture: () => ConnectorGesture | null;
  zoom: () => number;
  publish: (rest: ConnectorRest) => void;
  /** Forget the snapshot — only if it is still this connector's. */
  clear: (edgeId: string) => void;
  setGesture: (gesture: ConnectorGesture) => void;
  /** Every way a drag ends goes through here; only the connector's own gesture is ended. */
  endGesture: (edgeId?: string) => void;
  setZoom: (zoom: number) => void;
  subscribe: (listener: () => void) => () => void;
}

function createStore(): ConnectorOverlayStore {
  let rest: ConnectorRest | null = null;
  let gesture: ConnectorGesture | null = null;
  let zoom = 1;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of [...listeners]) listener();
  };
  return {
    rest: () => rest,
    gesture: () => gesture,
    zoom: () => zoom,
    publish: (next) => {
      if (rest && rest.key === next.key && rest.edgeId === next.edgeId && rest.doc === next.doc) return;
      rest = next;
      emit();
    },
    clear: (edgeId) => {
      if (rest?.edgeId !== edgeId) return;
      rest = null;
      emit();
    },
    setGesture: (next) => {
      gesture = next;
      emit();
    },
    endGesture: (edgeId) => {
      if (!gesture || (edgeId !== undefined && gesture.edgeId !== edgeId)) return;
      gesture = null;
      emit();
    },
    setZoom: (next) => {
      zoom = next;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const STORES = new WeakMap<object, ConnectorOverlayStore>();

/** Shapes, bucketed by where they are, once per version of the room's shape list. */
const GRID_CELL = 400;
interface ShapeGrid {
  cells: Map<string, Box[]>;
}
const GRIDS = new WeakMap<readonly unknown[], ShapeGrid>();

interface ShapeLike {
  x: number;
  y: number;
  width: number;
  height: number;
  type?: string;
  folded?: DraftNode['folded'];
}

function gridOf(nodes: readonly ShapeLike[]): ShapeGrid {
  let grid = GRIDS.get(nodes);
  if (grid) return grid;
  const cells = new Map<string, Box[]>();
  for (const node of nodes) {
    // A boundary holds shapes; covering part of its frame hides nothing anyone reaches for.
    if (node.type === 'group' && !node.folded) continue;
    const box = { x: node.x, y: node.y, width: node.width, height: node.height };
    for (let cx = Math.floor(box.x / GRID_CELL); cx <= Math.floor((box.x + box.width) / GRID_CELL); cx++) {
      for (let cy = Math.floor(box.y / GRID_CELL); cy <= Math.floor((box.y + box.height) / GRID_CELL); cy++) {
        const key = `${cx}:${cy}`;
        const list = cells.get(key);
        if (list) list.push(box);
        else cells.set(key, [box]);
      }
    }
  }
  grid = { cells };
  GRIDS.set(nodes, grid);
  return grid;
}

/** The shapes in a flow-space region — a few grid cells looked up, never the whole room scanned. */
export function shapesNear(nodes: readonly ShapeLike[], region: Box, limit = 60): Box[] {
  const grid = gridOf(nodes);
  const found = new Set<Box>();
  for (let cx = Math.floor(region.x / GRID_CELL); cx <= Math.floor((region.x + region.width) / GRID_CELL); cx++) {
    for (let cy = Math.floor(region.y / GRID_CELL); cy <= Math.floor((region.y + region.height) / GRID_CELL); cy++) {
      for (const box of grid.cells.get(`${cx}:${cy}`) ?? []) {
        if (found.size >= limit) return [...found];
        if (box.x < region.x + region.width && region.x < box.x + box.width && box.y < region.y + region.height && region.y < box.y + box.height) found.add(box);
      }
    }
  }
  return [...found];
}

/** The store for one canvas — `key` is that canvas's React Flow options store. */
export function connectorOverlayOf(key: object): ConnectorOverlayStore {
  let store = STORES.get(key);
  if (!store) {
    store = createStore();
    STORES.set(key, store);
  }
  return store;
}

/** Room a control's ring keeps around it on screen, beyond what the canvas hit-tests. */
const CONTROL_PADDING = 6;
/** Around the pointer while a drag runs: room for it to keep moving without landing on the editor. */
const POINTER_REACH = 40;

/** What the screen frame of a canvas looks like to the builder: a flow point → a client point. */
export interface ScreenFrame {
  toScreen: (point: DraftPoint) => DraftPoint;
  /** The camera's zoom right now. */
  zoom: number;
}

const ORDER: Record<LabelSide, readonly OverlaySide[]> = {
  top: ['above', 'below', 'right', 'left', 'above-right', 'above-left', 'below-right', 'below-left'],
  bottom: ['below', 'above', 'right', 'left', 'below-right', 'below-left', 'above-right', 'above-left'],
  left: ['left', 'right', 'above', 'below', 'above-left', 'below-left', 'above-right', 'below-right'],
  right: ['right', 'left', 'above', 'below', 'above-right', 'below-right', 'above-left', 'below-left'],
};

const ringAt = (point: DraftPoint, diameter: number): Box => ({
  x: point.x - diameter / 2,
  y: point.y - diameter / 2,
  width: diameter,
  height: diameter,
});

/**
 * The connector's part of the placement input: its controls as `protected` (each ring as big as the
 * canvas hit-tests it, plus a margin), its line and shapes as `soft`, and its words as the anchor,
 * with the side its words hang on tried first — the words then sit between the line and the editor.
 */
export function connectorOverlayInput(
  rest: ConnectorRest,
  gesture: ConnectorGesture | null,
  frame: ScreenFrame,
  publishedZoom: number,
  /** Other shapes the editor could land on, found around the anchor (`shapesNear`). */
  around: readonly Box[] = [],
): Pick<OverlayPlacementInput, 'anchor' | 'protected' | 'soft' | 'order'> {
  const coarse = coarsePointer();
  const { zoom } = frame;
  const screenBox = (box: Box): Box => {
    const a = frame.toScreen({ x: box.x, y: box.y });
    const b = frame.toScreen({ x: box.x + box.width, y: box.y + box.height });
    return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
  };
  const ring = (point: DraftPoint, flowDiameter: number) => ringAt(frame.toScreen(point), flowDiameter * zoom + CONTROL_PADDING * 2);
  const live = gesture && gesture.edgeId === rest.edgeId ? gesture : null;

  const guarded: Box[] = [];
  const endpointRing = hitRing('endpoint', publishedZoom, coarse);
  if (live?.endpoint !== 'source') guarded.push(ring(rest.source, endpointRing));
  if (live?.endpoint !== 'target') guarded.push(ring(rest.target, endpointRing));
  // Bend handles are hidden while an end is re-pointed; a bend being dragged is followed by the pointer.
  if (rest.bends && live?.kind !== 'endpoint') {
    const stepped = rest.routing !== 'straight' && rest.routing !== 'bezier';
    const bendRing = Math.max(hitRing('bend', publishedZoom, coarse), stepped ? 30 : 0);
    for (const handle of handlesFor(rest.polyline, stepped, rest.d, MIN_HANDLE_RUN_PX / quantizedZoom(zoom))) {
      guarded.push(ring(handle, bendRing));
    }
  }
  for (const chip of rest.chips) guarded.push(inflate(screenBox(chip), CONTROL_PADDING));
  if (live) {
    guarded.push(ringAt(frame.toScreen(live.point), POINTER_REACH * 2));
    if (live.drop) guarded.push(inflate(screenBox(live.drop), hitRing('handle', publishedZoom, coarse) * zoom));
  }

  const soft: WeightedBox[] = [
    ...rest.ends.map((box) => ({ box: screenBox(box), weight: 4 })),
    ...segmentBoxes(rest.polyline.map(frame.toScreen), 12).map((box) => ({ box, weight: 2 })),
    ...rest.nearby.map((box) => ({ box: screenBox(box), weight: 1 })),
    ...around
      .filter((box) => !rest.ends.some((end) => end.x === box.x && end.y === box.y && end.width === box.width && end.height === box.height))
      // Another shape hidden under the editor is worse than a line crossed: it is what someone reads.
      .map((box) => ({ box: screenBox(box), weight: 3 })),
  ];

  return {
    anchor: inflate(screenBox(rest.anchor), CONTROL_PADDING),
    protected: guarded,
    soft,
    order: ORDER[rest.labelSide],
  };
}

/** Is the pointer of a drag close enough to the editor that the editor should give it the canvas? */
export function gestureNear(gesture: ConnectorGesture, frame: ScreenFrame, footprint: Box, publishedZoom: number): boolean {
  const reach = inflate(footprint, POINTER_REACH);
  const point = frame.toScreen(gesture.point);
  if (point.x >= reach.x && point.x <= reach.x + reach.width && point.y >= reach.y && point.y <= reach.y + reach.height) return true;
  if (!gesture.drop) return false;
  const a = frame.toScreen({ x: gesture.drop.x, y: gesture.drop.y });
  const grow = hitRing('handle', publishedZoom, coarsePointer()) * frame.zoom;
  const drop = inflate({ x: a.x, y: a.y, width: gesture.drop.width * frame.zoom, height: gesture.drop.height * frame.zoom }, grow);
  return drop.x < footprint.x + footprint.width && footprint.x < drop.x + drop.width &&
    drop.y < footprint.y + footprint.height && footprint.y < drop.y + drop.height;
}
