/**
 * Obstacle lookup for routing — shared by the live canvas (`DraftEdgeView`, `EdgeInspectorPopover`)
 * and the exporter (`render/svg/document.ts`), so both route each connector against the same small
 * set of nearby nodes instead of every node on the canvas.
 */
import { bandKey } from '../document/queueGeometry';
import { isFloor } from '../document/folding';
import type { DraftNode } from '../document/types';
import { OBSTACLE_REACH, rectOf, type Rect } from './routing';
import { sameNodeGeometry, type PlanScope } from './sameGeometry';

const OBSTACLE_CELL = 512;
const NO_RECTS: readonly Rect[] = [];

interface ObstacleGrid {
  byId: Map<string, DraftNode>;
  cells: Map<string, DraftNode[]>;
  order: Map<DraftNode, number>;
  /** By source id, then target id: a lookup per connector per render allocates no key. */
  results: Map<string, Map<string, readonly Rect[]>>;
}

const obstacleRects = new WeakMap<DraftNode, Rect>();
/** Which node each cached obstacle rect stands for — see `withoutNodes`. */
const obstacleNodeIds = new WeakMap<Rect, string>();
/** The obstacle lists this module has handed out, which nothing changes afterwards — see `obstacleKey`. */
const ownLists = new WeakSet<readonly Rect[]>([NO_RECTS]);
const listKeys = new WeakMap<readonly Rect[], string>();
const rectKeys = new WeakMap<Rect, string>();
const obstacleGrids = new WeakMap<readonly DraftNode[], ObstacleGrid>();
/** The canvas's most recent grid and the array it was built from — see `gridFor`. */
let lastGrid: { nodes: readonly DraftNode[]; grid: ObstacleGrid } | null = null;

function stableRectOf(node: DraftNode): Rect {
  let rect = obstacleRects.get(node);
  if (!rect) {
    obstacleRects.set(node, (rect = rectOf(node)));
    obstacleNodeIds.set(rect, node.id);
  }
  return rect;
}

function gridFor(nodes: readonly DraftNode[], scope: PlanScope): ObstacleGrid {
  let grid = obstacleGrids.get(nodes);
  if (grid) return grid;
  // A rename or a colour is a new `nodes` array with every shape where it was: the grid, and every
  // connector's obstacle list in it, still stands — rebuilding it handed each connector near the
  // edited shape a new list for the same rects. Its nodes are read for their boxes and kinds only,
  // which is exactly what `sameNodeGeometry` compares.
  if (lastGrid && sameNodeGeometry(lastGrid.nodes, nodes)) {
    grid = lastGrid.grid;
    obstacleGrids.set(nodes, grid);
    if (scope === 'canvas') lastGrid = { nodes, grid };
    return grid;
  }
  grid = { byId: new Map(), cells: new Map(), order: new Map(), results: new Map() };
  nodes.forEach((node, index) => {
    grid!.byId.set(node.id, node);
    if (isFloor(node)) return;
    grid!.order.set(node, index);
    for (let cx = Math.floor(node.x / OBSTACLE_CELL); cx <= Math.floor((node.x + node.width) / OBSTACLE_CELL); cx += 1) {
      for (let cy = Math.floor(node.y / OBSTACLE_CELL); cy <= Math.floor((node.y + node.height) / OBSTACLE_CELL); cy += 1) {
        const key = `${cx}:${cy}`;
        const cell = grid!.cells.get(key);
        if (cell) cell.push(node);
        else grid!.cells.set(key, [node]);
      }
    }
  });
  obstacleGrids.set(nodes, grid);
  if (scope === 'canvas') lastGrid = { nodes, grid };
  return grid;
}

/**
 * The obstacles that could bend the connector between `sourceId` and `targetId` — every
 * non-boundary node other than its endpoints near the box the two span, including room for label
 * placement beside the line. The canvas and exporter use the same scoped set.
 *
 * Built for a per-connector store subscription: the grid and results are cached per `nodes` array
 * and each rect per node object, so under `useShallow` a connector re-renders only when a node
 * near it actually moves — not whenever any node anywhere commits.
 */
export function obstaclesForEdge(
  nodes: readonly DraftNode[],
  sourceId: string,
  targetId: string,
  scope: PlanScope = 'canvas',
): readonly Rect[] {
  const grid = gridFor(nodes, scope);
  let bySource = grid.results.get(sourceId);
  if (!bySource) grid.results.set(sourceId, (bySource = new Map()));
  const cached = bySource.get(targetId);
  if (cached) return cached;

  const source = grid.byId.get(sourceId);
  const target = grid.byId.get(targetId);
  if (!source || !target) {
    bySource.set(targetId, NO_RECTS);
    return NO_RECTS;
  }
  const minX = Math.min(source.x, target.x) - OBSTACLE_REACH;
  const minY = Math.min(source.y, target.y) - OBSTACLE_REACH;
  const maxX = Math.max(source.x + source.width, target.x + target.width) + OBSTACLE_REACH;
  const maxY = Math.max(source.y + source.height, target.y + target.height) + OBSTACLE_REACH;

  const found = new Set<DraftNode>();
  const consider = (node: DraftNode) => {
    if (node === source || node === target || isFloor(node)) return;
    if (node.x < maxX && node.x + node.width > minX && node.y < maxY && node.y + node.height > minY) found.add(node);
  };
  const cellsX = Math.floor(maxX / OBSTACLE_CELL) - Math.floor(minX / OBSTACLE_CELL) + 1;
  const cellsY = Math.floor(maxY / OBSTACLE_CELL) - Math.floor(minY / OBSTACLE_CELL) + 1;
  if (cellsX * cellsY > grid.order.size) {
    // A connector spanning most of a sparse canvas: visiting every cell would cost more than
    // simply checking every node.
    for (const node of grid.order.keys()) consider(node);
  } else {
    for (let cx = Math.floor(minX / OBSTACLE_CELL); cx <= Math.floor(maxX / OBSTACLE_CELL); cx += 1) {
      for (let cy = Math.floor(minY / OBSTACLE_CELL); cy <= Math.floor(maxY / OBSTACLE_CELL); cy += 1) {
        for (const node of grid.cells.get(`${cx}:${cy}`) ?? []) consider(node);
      }
    }
  }
  const result =
    found.size === 0
      ? NO_RECTS
      : [...found].sort((a, b) => grid.order.get(a)! - grid.order.get(b)!).map(stableRectOf);
  ownLists.add(result);
  bySource.set(targetId, result);
  return result;
}

/**
 * A connector's obstacles as part of its route's cache key (`edgeRoutes.ts`): every rect's box and
 * band, by value, so the same shapes in a new list still find the route already worked out.
 *
 * The key used to be the obstacle list serialised whole for every route asked for. A long connector's
 * list grows with the diagram, so a plan of every connector spent time and memory in proportion to
 * the connectors times the shapes: on 10,000 elements, 68 MiB of key text a pass and well over a
 * third of a commit. A list this module handed out, and each rect in it, never changes afterwards, so
 * its key is worked out once and kept with it; any other list is read afresh each time. Numbers
 * never hold `,` or `;`, so no two different lists share a key.
 */
export function obstacleKey(obstacles: readonly Rect[]): string {
  const known = listKeys.get(obstacles);
  if (known !== undefined) return known;
  let key = '';
  for (let i = 0; i < obstacles.length; i += 1) key += (i ? ';' : '') + rectKey(obstacles[i]!);
  if (ownLists.has(obstacles)) listKeys.set(obstacles, key);
  return key;
}

function rectKey(rect: Rect): string {
  const own = obstacleNodeIds.has(rect);
  const known = own ? rectKeys.get(rect) : undefined;
  if (known !== undefined) return known;
  const key = `${rect.x},${rect.y},${rect.width},${rect.height}${rect.anchorBand ? `,${bandKey(rect.anchorBand)}` : ''}`;
  if (own) rectKeys.set(rect, key);
  return key;
}

/**
 * `obstacles` (from `obstaclesForEdge`) minus the nodes in `excludedIds` — the nodes a gesture is
 * moving right now, whose committed rects are stale until it ends. Returns `obstacles` itself when
 * nothing is removed.
 */
export function withoutNodes(obstacles: readonly Rect[], excludedIds: ReadonlySet<string>): readonly Rect[] {
  if (excludedIds.size === 0 || obstacles.length === 0) return obstacles;
  // Most connectors are nowhere near what is moving: answer them without a copy to throw away.
  if (!obstacles.some((rect) => excludedIds.has(obstacleNodeIds.get(rect) ?? ''))) return obstacles;
  const kept = obstacles.filter((rect) => !excludedIds.has(obstacleNodeIds.get(rect) ?? ''));
  if (kept.length === obstacles.length) return obstacles;
  if (kept.length === 0) return NO_RECTS;
  // A new list, but only of rects already handed out, and changed by nothing after this.
  if (ownLists.has(obstacles)) ownLists.add(kept);
  return kept;
}
