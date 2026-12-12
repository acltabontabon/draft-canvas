/**
 * Where connectors are actually drawn, read back from the canvas: the box each route takes and the
 * boxes of the words on it, in the diagram's own units.
 *
 * A route is worked out by the router and a label is placed by the browser's own text layout, so
 * neither can be known from the file alone: a bent or bundled connector swings outside the two
 * shapes it joins, and its label sits wherever that route left room. Whatever frames a picture
 * (`presentation/useFlowPlayback.ts`) or keeps something off one (`PresentationCallout`) asks here
 * so both mean the same thing by "what is drawn".
 *
 * Reading, never per frame: one pass forces one layout, so it is asked once per transition.
 */
import { boundsOf, type Bounds } from '../document/geometry';
import { flattenPath } from '../edges/routing';

/** Everything that is words on or beside a connector, and what is attached to one. */
export const DRAWN_LABELS = '.dc-edge-label, .dc-edge-caption, .dc-edge-meta, .dc-attachment-chip-row';

/**
 * The most connectors a whole room is measured for. Past it the shapes alone say how big the room
 * is, near enough: a room that large is shown from far off, where a label hanging past its edge is
 * a pixel, and reading several thousand boxes back to find that pixel is a pause at the very moment
 * a presentation starts.
 */
export const MEASURED_CONNECTORS_MOST = 400;

/** The most points one route is kept as: enough to follow a curve, few enough to test against. */
const PATH_POINTS_MOST = 24;

export interface DrawnBoxes {
  /** By connector id: the box its drawn route takes. */
  routes: Map<string, Bounds>;
  /**
   * By connector id: the route itself, as a few points along it. A bent connector's box is mostly
   * empty, and whatever keeps off the line (a step's words) has to know where the line is.
   */
  paths: Map<string, { x: number; y: number }[]>;
  /** By connector id: its words, one box each. */
  labels: Map<string, Bounds[]>;
}

const NOTHING_DRAWN: DrawnBoxes = { routes: new Map(), paths: new Map(), labels: new Map() };

/** A route as its box and a thinned run of its points, the two ends always kept. */
function routeOf(path: SVGPathElement | null): { box: Bounds; points: { x: number; y: number }[] } | null {
  if (!path) return null;
  const vertices = flattenPath(path.getAttribute('d') ?? '');
  const box = boundsOf(vertices.map((vertex) => ({ x: vertex.x, y: vertex.y, width: 0, height: 0 })));
  if (!box) return null;
  const every = Math.max(1, Math.ceil(vertices.length / PATH_POINTS_MOST));
  const points = vertices.filter((_, index) => index % every === 0 || index === vertices.length - 1).map((vertex) => ({ x: vertex.x, y: vertex.y }));
  return { box, points };
}

/**
 * The routes and labels of `edgeIds`, or of every connector in the room when none are named (up to
 * `MEASURED_CONNECTORS_MOST`; a larger room answers with nothing, and its caller falls back on the
 * shapes). `transform` is the camera the canvas is drawn under now, which is what takes a label's
 * place on screen back to its place in the diagram.
 */
export function measureDrawn(root: HTMLElement, transform: readonly [number, number, number], edgeIds?: readonly string[]): DrawnBoxes {
  // An id goes into a selector only escaped, and where nothing can escape one nothing is asked by id.
  if (edgeIds && typeof CSS === 'undefined') return NOTHING_DRAWN;
  const routes = new Map<string, Bounds>();
  const paths = new Map<string, { x: number; y: number }[]>();
  const labels = new Map<string, Bounds[]>();

  if (edgeIds) {
    for (const id of edgeIds) {
      const route = routeOf(root.querySelector<SVGPathElement>(`.react-flow__edge[data-id="${CSS.escape(id)}"] .dc-edge-hit`));
      if (!route) continue;
      routes.set(id, route.box);
      paths.set(id, route.points);
    }
  } else {
    const drawn = root.querySelectorAll<SVGGElement>('.react-flow__edge[data-id]');
    if (drawn.length > MEASURED_CONNECTORS_MOST) return NOTHING_DRAWN;
    // The whole room is asked for its size, never for its lines: only the boxes are kept.
    for (const edge of drawn) {
      const route = routeOf(edge.querySelector<SVGPathElement>('.dc-edge-hit'));
      if (route) routes.set(edge.getAttribute('data-id')!, route.box);
    }
  }

  const [tx, ty, zoom] = transform;
  if (!(zoom > 0)) return { routes, paths, labels };
  const rootRect = root.getBoundingClientRect();
  const overlays = edgeIds
    ? edgeIds.map((id) => root.querySelector<HTMLElement>(`[data-edge-overlay="${CSS.escape(id)}"]`)).filter((overlay): overlay is HTMLElement => !!overlay)
    : [...root.querySelectorAll<HTMLElement>('[data-edge-overlay]')];
  for (const overlay of overlays) {
    const boxes: Bounds[] = [];
    for (const element of overlay.querySelectorAll(DRAWN_LABELS)) {
      const rect = element.getBoundingClientRect();
      // Nothing laid out: an empty caption, or a label the canvas is not drawing at this zoom.
      if (rect.width <= 0 || rect.height <= 0) continue;
      boxes.push({
        x: (rect.left - rootRect.left - tx) / zoom,
        y: (rect.top - rootRect.top - ty) / zoom,
        width: rect.width / zoom,
        height: rect.height / zoom,
      });
    }
    if (boxes.length > 0) labels.set(overlay.getAttribute('data-edge-overlay')!, boxes);
  }
  return { routes, paths, labels };
}
