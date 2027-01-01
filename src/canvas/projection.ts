import type { Edge, Node } from '@xyflow/react';
import { handleIdForAnchor } from '../edges/routing';
import type { DraftDocument, DraftEdge, DraftNode } from '../document/types';
import { visibleEdges } from '../document/compensation';
import { drawnEdges, isFloor, shownNodes } from '../document/folding';
import { containsRect } from '../document/operations';
import { connectorReading, nodeLookupOf } from '../nodes/readings';
import { BULK } from './bulkSelection';
import { SIDE_CAP } from './hitRings';

/**
 * Projects the document into the arrays React Flow renders.
 *
 * Two rules make this cheap. First, `data` carries nothing but the node id:
 * node components read their own state from the store, so editing one node's
 * text does not touch the projected array at all and re-renders exactly one
 * component. Second, projection preserves object identity for nodes whose
 * geometry has not changed, so React Flow skips them.
 */
export type DraftNodeData = { id: string };
export type DraftRfNode = Node<DraftNodeData>;
export type DraftRfEdge = Edge<{ id: string }>;

export const NODE_COMPONENT = 'draft';
export const EDGE_COMPONENT = 'draft';

/** How far React Flow lifts a selected node (`elevateNodesOnSelect`, on by default). */
const SELECTED_LIFT = 1000;

/**
 * Boundaries always sit behind their contents, whatever their z value — selected or not. React Flow
 * lifts a selected node by `SELECTED_LIFT`, which is right for a shape (it comes up to be dragged
 * over its neighbours) and wrong for a boundary: it rose back level with the shapes, over every
 * boundary nested in it and every connector inside, so selecting the outer of two boundaries made
 * the inner one impossible to click until the outer was let go. A selected boundary is projected
 * that much lower, and rises among the boundaries only as `boundaryLift` says.
 */
function zIndexOf(node: DraftNode, selected: boolean, lift: BoundaryLift): number {
  // A collapsed one is a shape: it has nothing in front of it to stay behind.
  if (!isFloor(node)) return node.z;
  return node.z + BOUNDARY_Z + (lift.ids.has(node.id) ? lift.by : 0) - (selected ? SELECTED_LIFT : 0);
}

/** Where the boundaries are, below everything that has a `z` of its own. */
const BOUNDARY_Z = -1000;

interface BoundaryLift {
  ids: ReadonlySet<string>;
  by: number;
}
const NO_LIFT: BoundaryLift = { ids: new Set(), by: 0 };

/**
 * How far a selected boundary comes forward, and what comes with it. Where another boundary lay over
 * its edge its grips were drawn and could not be reached: no resize pointer, and a press on one took
 * the boundary in front. So it comes in front of the boundaries it overlaps, and those lying in it come
 * along, as far in front of it as they were: selecting the outer one still buries nothing.
 *
 * Nothing when no boundary is selected or none is in the way, which is nearly always; nothing for a
 * bulk selection, which nobody resizes by its sides; and nothing where it would come up among the
 * shapes, in a file whose boundaries are numbered that far apart.
 */
function boundaryLift(nodes: readonly DraftNode[], selectedNodes: ReadonlySet<string>): BoundaryLift {
  if (selectedNodes.size === 0 || selectedNodes.size >= BULK) return NO_LIFT;
  const selected = nodes.filter((node) => isFloor(node) && selectedNodes.has(node.id));
  if (selected.length === 0) return NO_LIFT;
  const boundaries = nodes.filter(isFloor);
  const parents = new Map(boundaries.map((node) => [node.id, node.parentId]));
  const isIn = (node: DraftNode, outer: DraftNode): boolean => {
    for (let at = node.parentId, steps = 0; at !== undefined && steps < boundaries.length; at = parents.get(at), steps += 1) if (at === outer.id) return true;
    // One of the very same size lies over its edge all the way round.
    return containsRect(outer, node) && (node.width < outer.width || node.height < outer.height);
  };
  const ids = new Set(selected.map((node) => node.id));
  let lowest = Math.min(...selected.map((node) => node.z));
  let highest = -Infinity;
  let over = -Infinity;
  for (const node of boundaries) {
    if (ids.has(node.id) || selected.some((outer) => isIn(node, outer))) {
      ids.add(node.id);
      lowest = Math.min(lowest, node.z);
      highest = Math.max(highest, node.z);
    } else if (selected.some((outer) => reaches(outer, node))) over = Math.max(over, node.z);
  }
  const by = over - lowest + 1;
  return by <= 0 || highest + by + BOUNDARY_Z >= -1 ? NO_LIFT : { ids, by };
}

/** Whether `other` comes as near to a boundary as the side of it answers to a press. */
function reaches(boundary: DraftNode, other: DraftNode): boolean {
  const { out } = SIDE_CAP;
  return (
    other.x < boundary.x + boundary.width + out && other.x + other.width > boundary.x - out &&
    other.y < boundary.y + boundary.height + out && other.y + other.height > boundary.y - out
  );
}

/**
 * A connector never lies in front of a shape it ends at. Its last stretch covers the outer half of the
 * dot it meets there, so the dot went as the pointer reached it, and the press meant to draw another
 * arrow took the connector. That is what happened at the far end of every connector of a selected
 * shape while React Flow lifted them along with it (`elevateEdgesOnSelect`, off in `Canvas.tsx`).
 *
 *  - Selected itself, it comes up: it is what is being worked on, and its ends have grips of their own.
 *  - One drawn to a participant lands inside the sequence, so it is in front of that one shape.
 *  - While a selected shape is carried its connectors come up in front of it: nobody aims at a dot
 *    then. The carried shape is on a compositor layer, so what is drawn after it gets one too; drawn
 *    before it they shared the diagram's own, and every frame painted all that lay round them again.
 *    At 500 shapes a drag missed one frame in five.
 */
function edgeZIndexOf(edge: DraftEdge, selected: boolean, lookup: ReturnType<typeof nodeLookupOf>, { selectedNodes, carried }: ProjectionOptions): number {
  let z = 0;
  let over = -Infinity;
  for (const [id, anchor] of [[edge.source, edge.sourceAnchor], [edge.target, edge.targetAnchor]] as const) {
    const node = lookup(id);
    if (!node || isFloor(node)) continue;
    if (anchor?.participantId) over = Math.max(over, node.z + (selectedNodes.has(id) ? SELECTED_LIFT : 0) + 1);
    else z = Math.min(z, node.z);
  }
  const held = (id: string) => carried !== undefined && carried.has(id) && selectedNodes.has(id);
  if (held(edge.source) || held(edge.target)) return Math.max(over, lookup(edge.source)?.z ?? 0, lookup(edge.target)?.z ?? 0) + 2 * SELECTED_LIFT;
  return Math.max(z, over) + (selected ? SELECTED_LIFT : 0);
}

function isSameGeometry(a: DraftRfNode, node: DraftNode, selected: boolean, zIndex: number): boolean {
  return (
    a.position.x === node.x &&
    a.position.y === node.y &&
    a.width === node.width &&
    a.height === node.height &&
    a.zIndex === zIndex &&
    a.selected === selected &&
    a.draggable !== undefined
  );
}

export interface ProjectionOptions {
  selectedNodes: ReadonlySet<string>;
  selectedEdges: ReadonlySet<string>;
  interactive: boolean;
  /** The shapes a drag or a resize has hold of (`uiStore.movingNodeIds`); empty between gestures. */
  carried?: ReadonlySet<string>;
}

export function projectNodes(
  document: DraftDocument,
  previous: readonly DraftRfNode[],
  options: ProjectionOptions,
): DraftRfNode[] {
  const before = new Map(previous.map((node) => [node.id, node]));
  // What is inside a collapsed boundary is not on the canvas at all.
  const shown = shownNodes(document.nodes);
  const lift = boundaryLift(shown, options.selectedNodes);
  let changed = previous.length !== shown.length;

  const projected = shown.map((node) => {
    const selected = options.selectedNodes.has(node.id);
    const zIndex = zIndexOf(node, selected, lift);
    const existing = before.get(node.id);
    // A position-locked shape (`DraftNode.held`) is never React Flow's to drag: grabbed, it stays,
    // and in a selection being dragged it is left out of what moves. So no frame of a drag shows it
    // anywhere but where it is, and there is nothing to put back on release. It is still selected,
    // connected and edited like any other.
    const draggable = options.interactive && node.held !== true;
    if (
      existing &&
      existing.draggable === draggable &&
      existing.selectable === options.interactive &&
      isSameGeometry(existing, node, selected, zIndex)
    ) {
      return existing;
    }
    changed = true;
    const next: DraftRfNode = {
      id: node.id,
      type: NODE_COMPONENT,
      position: { x: node.x, y: node.y },
      width: node.width,
      height: node.height,
      zIndex,
      selected,
      draggable,
      selectable: options.interactive,
      connectable: options.interactive,
      data: { id: node.id },
    };
    // What React Flow measured of the shape goes with it while its size is the same. A node handed
    // over without it is one React Flow has never measured: it forgets where the handles are and
    // waits for its resize observer to say, and until that answers (the next frame at best, and a
    // long one on a large diagram) a press on a handle of that shape starts nothing at all. Every
    // selection, undo, nudge and change from outside used to put each shape it touched through
    // that, and be measured again, twelve handles a shape, to learn what it already knew.
    // `DraftNodeView` asks for a new measurement when the handles themselves move.
    if (existing?.measured && existing.width === node.width && existing.height === node.height) next.measured = existing.measured;
    return next;
  });

  return changed ? projected : (previous as DraftRfNode[]);
}

/** A connector's spoken sentence, kept while it and both its shapes are the same objects: every
 *  selection change re-projects every connector, and rebuilding 800 sentences per click was most
 *  of what that cost. */
const readings = new WeakMap<DraftEdge, { source: DraftNode | undefined; target: DraftNode | undefined; text: string }>();

function readingOf(edge: DraftEdge, lookup: ReturnType<typeof nodeLookupOf>): string {
  const source = lookup(edge.source);
  const target = lookup(edge.target);
  const known = readings.get(edge);
  if (known && known.source === source && known.target === target) return known.text;
  const text = connectorReading(edge, lookup);
  readings.set(edge, { source, target, text });
  return text;
}

export function projectEdges(
  document: DraftDocument,
  previous: readonly DraftRfEdge[],
  options: ProjectionOptions,
  displayEdges: readonly DraftEdge[] = drawnEdges(document.nodes, visibleEdges(document.edges)),
): DraftRfEdge[] {
  const before = new Map(previous.map((edge) => [edge.id, edge]));
  let changed = previous.length !== displayEdges.length;
  const lookup = nodeLookupOf(document.nodes);

  const projected = displayEdges.map((edge) => {
    const selected = options.selectedEdges.has(edge.id);
    const existing = before.get(edge.id);
    const sourceHandle = handleIdForAnchor(edge.sourceAnchor, lookup(edge.source)?.type);
    const targetHandle = handleIdForAnchor(edge.targetAnchor, lookup(edge.target)?.type);
    const zIndex = edgeZIndexOf(edge, selected, lookup, options);
    // What a screen reader says for the connector. React Flow's wrapper is `role="img"` named
    // "Edge from <id> to <id>" by default, and an `img` makes everything inside it presentational —
    // so the sentence has to be given to the wrapper here, not drawn in `DraftEdgeView`. Computed
    // from the document once per projection, never per edge per store update.
    const ariaLabel = readingOf(edge, lookup);
    if (
      existing &&
      existing.selected === selected &&
      existing.source === edge.source &&
      existing.target === edge.target &&
      existing.sourceHandle === sourceHandle &&
      existing.targetHandle === targetHandle &&
      existing.zIndex === zIndex &&
      existing.selectable === options.interactive &&
      existing.ariaLabel === ariaLabel
    ) {
      return existing;
    }
    changed = true;
    return {
      id: edge.id,
      type: EDGE_COMPONENT,
      source: edge.source,
      target: edge.target,
      // React Flow's own position lookups — notably the native reconnect-drag
      // hit zones — key off these to find the right handle among a node's
      // twelve. Leaving them unset (as this used to) makes React Flow fall
      // back to an arbitrary handle, silently misplacing that hit zone; our
      // own rendering never used these, since `DraftEdgeView` computes its
      // own route from the document, which is why this went unnoticed.
      sourceHandle,
      targetHandle,
      zIndex,
      selected,
      selectable: options.interactive,
      // No `focusable`: the canvas is the diagram's one Tab stop (`edgesFocusable={false}` in
      // `Canvas.tsx`), and a connector's own `focusable` overrode that — every connector became a Tab
      // stop that drew no focus at all, where Enter edited a label nobody could see was focused. The
      // Outline is how a keyboard reaches a connector. Unfocusable, React Flow draws it as an image
      // named by `ariaLabel` (see above).
      ariaLabel,
      // Geometry is derived by the edge component from live node rectangles, so
      // nothing about the shape of the connector is carried here.
      data: { id: edge.id },
    } satisfies DraftRfEdge;
  });

  return changed ? projected : (previous as DraftRfEdge[]);
}

/**
 * Resolves which edges belong in a `Canvas.tsx` `onSelectionChange` report, given the node
 * selection that report just settled on and the one it replaces.
 *
 * React Flow's own report of *which edges* go with a given node selection keeps disagreeing
 * with itself — forever — once a marquee spans (or un-spans) two or more nodes that share an
 * edge: `Canvas.tsx`'s `onEdgesChange` only prevents its own controlled-prop patch from
 * double-applying *during* the drag, but React Flow's post-gesture bookkeeping and this app's
 * own `projectEdges` recompute can still never agree on a final answer once released, each
 * perceiving the other's patch as a further change and looping forever ("Maximum update depth
 * exceeded", crashing the whole app).
 *
 * Deriving the connected edges ourselves — filtering `document.edges` (which does not change
 * just because a render happened) for both endpoints in the *new* node set — is a value that
 * cannot itself oscillate, breaking that cycle at the source. Scoped to only where that
 * ambiguity actually exists — the new selection has more than one node, or it *shrank down
 * from* one (a marquee being released or replaced) — so an ordinary single edge click or
 * deselect, where neither side of the change is ever a multi-node selection, keeps trusting
 * React Flow's own report exactly as before; overriding it unconditionally on any node-selection
 * change previously broke that case. A *plain* node click's edges still resolve correctly under
 * this narrower rule too, since a lone selected node can never be "both endpoints" of any real
 * edge.
 */
export function resolveSelectedEdgeIds(
  nodeIds: readonly string[],
  previousNodeIds: readonly string[],
  reportedEdgeIds: readonly string[],
  documentEdges: readonly Pick<DraftEdge, 'id' | 'source' | 'target'>[],
): string[] {
  const useDerivedEdges = nodeIds.length > 1 || previousNodeIds.length > 1;
  if (!useDerivedEdges) return [...reportedEdgeIds];
  // Runs on every marquee step: a Set keeps it one pass over the edges, not edges × selection.
  const selected = new Set(nodeIds);
  return documentEdges
    .filter((edge) => selected.has(edge.source) && selected.has(edge.target))
    .map((edge) => edge.id);
}

/** React Flow reports document order; the store may hold the order things were selected in.
 *  Equal membership acknowledges the controlled selection without rewriting that order or
 *  triggering another projection. */
export function sameSelection(
  a: { nodes: readonly string[]; edges: readonly string[] },
  b: { nodes: readonly string[]; edges: readonly string[] },
): boolean {
  return sameIds(a.nodes, b.nodes) && sameIds(a.edges, b.edges);
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  if (a.every((id, index) => b[index] === id)) return true;
  const members = new Set(a);
  return b.every((id) => members.has(id));
}
