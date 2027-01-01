/**
 * What one presentation step is a picture *of* — the box the camera composes around, and the
 * architecture the story has to acknowledge on the way (a boundary the interaction crosses).
 *
 * Pure: reads resolved steps and nodes, never React or React Flow. The connector's own drawn
 * route is an optional input (`routeBoxes`, measured by the canvas from what is actually on
 * screen), because a bent or bundled connector can swing well outside the box its two endpoints
 * span, and a frame that cut its corner off would look like a mistake. So are the words drawn on
 * it (`labelBoxes`): a label sits wherever its route leaves room, which is as often outside the
 * two shapes as between them, and a step framed without it showed the call and cut off what it
 * was called. Without either the endpoints alone are used — which is also what a headless caller
 * gets.
 */
import { boundsOf, type Bounds } from '../document/geometry';
import { lensNodeTier } from '../document/flow';
import { drawnLookup, isFloor, shownNodes } from '../document/folding';
import type { DraftEdge, DraftFlow, DraftNode, SeqMessage } from '../document/types';
import { segmentBoxes } from '../lib/math';
import { sequenceLayoutFor, sizingContext } from '../nodes/describe';
import type { FlowPlaybackStep } from './steps';

export interface StepComposition {
  /** The flow-space box the camera frames. */
  bounds: Bounds;
  /** Boundaries (group nodes) the step's connectors cross, outermost first — ids. */
  crossed: string[];
  /** Ids of the shapes a connector of this step leaves from, and arrives at. */
  sources: string[];
  targets: string[];
}

/**
 * What a step puts on stage, part by part, in the diagram's own units: the shapes it lights, the
 * line between them and the words on that line. `StepComposition.bounds` is the one box round all
 * of it, which is what a camera frames; a step's own words have to keep off the parts, and may sit
 * in the empty middle of that box (`narrativePlacement.ts`).
 */
export interface Told {
  shapes: Bounds[];
  /** The route in short boxes, one a segment. */
  route: Bounds[];
  labels: Bounds[];
}

/** How wide a connector counts as, for something that must not sit on it: the line and its arrowhead. */
const ROUTE_THICKNESS = 18;

/** A boundary's header strip: where its name is drawn, and all the camera needs of a large one. */
const BOUNDARY_HEADER_HEIGHT = 44;
const BOUNDARY_HEADER_WIDTH = 260;
/** A crossed boundary joins the frame only while it keeps the frame within this much growth;
 *  past it the strip alone is taken, and past *that* the boundary is left to the caption's chip. */
const BOUNDARY_GROWTH = 1.8;
const BOUNDARY_GROWTH_SLACK = 240;
/** Deep enough for any file `LIMITS.maxInsideDepth` allows and every nesting a boundary can have. */
const MAX_ANCESTRY = 64;

function rectOf(node: DraftNode): Bounds {
  return { x: node.x, y: node.y, width: node.width, height: node.height };
}

/** Room left around a message when the camera frames it: the rows either side stay in the picture. */
const SEQUENCE_STEP_MARGIN = 36;

/**
 * What a step of a sequence puts on stage, in flow space: its message, and the heads of the two
 * participants it runs between, so who is talking is in view with what is said. Null when the
 * message is not drawn (a sequence changed under a step) — the whole sequence is framed instead.
 */
export function sequenceStepBounds(host: DraftNode | undefined, message: SeqMessage): Bounds | null {
  if (host?.type !== 'sequence') return null;
  const layout = sequenceLayoutFor(host, sizingContext());
  const boxes = [message.id, message.from, message.to].map((id) => layout.boxes.get(id)).filter((box): box is NonNullable<typeof box> => !!box);
  if (!layout.boxes.has(message.id) || boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.x)) - SEQUENCE_STEP_MARGIN;
  const top = Math.min(...boxes.map((box) => box.y)) - SEQUENCE_STEP_MARGIN;
  const right = Math.max(...boxes.map((box) => box.x + box.w)) + SEQUENCE_STEP_MARGIN;
  const bottom = Math.max(...boxes.map((box) => box.y + box.h)) + SEQUENCE_STEP_MARGIN;
  return { x: host.x + left, y: host.y + top, width: right - left, height: bottom - top };
}

/** A node's enclosing boundaries, nearest first. Guarded against a cyclic `parentId` in a hand-edited file. */
export function ancestorsOf(nodesById: ReadonlyMap<string, DraftNode>, id: string): DraftNode[] {
  const chain: DraftNode[] = [];
  const seen = new Set<string>([id]);
  let current = nodesById.get(id);
  while (current?.parentId && chain.length < MAX_ANCESTRY) {
    const parent = nodesById.get(current.parentId);
    if (!parent || seen.has(parent.id)) break;
    seen.add(parent.id);
    chain.push(parent);
    current = parent;
  }
  return chain;
}

/**
 * The boundaries a connector from `sourceId` to `targetId` crosses: every boundary around one end
 * that isn't also around the other, outermost first. Empty when both sit in the same place, which
 * includes both being at the top level.
 */
export function crossedBoundaries(nodesById: ReadonlyMap<string, DraftNode>, sourceId: string, targetId: string): DraftNode[] {
  const from = ancestorsOf(nodesById, sourceId).filter((node) => node.type === 'group');
  const to = ancestorsOf(nodesById, targetId).filter((node) => node.type === 'group');
  const shared = new Set(from.filter((node) => to.includes(node)).map((node) => node.id));
  // Outermost first: the boundary being left, then the one being entered, each from the outside in.
  return [...from.reverse(), ...to.reverse()].filter((node) => !shared.has(node.id));
}

function grows(base: Bounds, candidate: Bounds): boolean {
  const union = boundsOf([base, candidate])!;
  return (
    union.width > base.width * BOUNDARY_GROWTH + BOUNDARY_GROWTH_SLACK ||
    union.height > base.height * BOUNDARY_GROWTH + BOUNDARY_GROWTH_SLACK
  );
}

/**
 * The composition for one step. `null` for a step that puts nothing on stage (an
 * explicit-viewport-only step, which the camera shows verbatim instead).
 */
export function stepComposition(
  step: FlowPlaybackStep,
  nodesById: ReadonlyMap<string, DraftNode>,
  routeBoxes?: ReadonlyMap<string, Bounds>,
  labelBoxes?: ReadonlyMap<string, readonly Bounds[]>,
): StepComposition | null {
  // A step of a sequence is framed on its message and the two heads it runs between — the part of
  // the sequence the step is about — rather than on a sequence that may be several screens tall.
  const part = step.part ? sequenceStepBounds(nodesById.get(step.part.nodeId), step.part.message) : null;
  const boxes: Bounds[] = part ? [part] : step.extraNodes.map((node) => rectOf(nodesById.get(node.id) ?? node));
  const sources: string[] = [];
  const targets: string[] = [];
  const crossed: DraftNode[] = [];
  for (const edge of step.edges) {
    const source = nodesById.get(edge.source);
    const target = nodesById.get(edge.target);
    if (source) {
      boxes.push(rectOf(source));
      sources.push(source.id);
    }
    if (target) {
      boxes.push(rectOf(target));
      targets.push(target.id);
    }
    const route = routeBoxes?.get(edge.id);
    if (route) boxes.push(route);
    const labels = labelBoxes?.get(edge.id);
    if (labels) boxes.push(...labels);
    if (source && target) {
      for (const boundary of crossedBoundaries(nodesById, source.id, target.id)) {
        if (!crossed.includes(boundary)) crossed.push(boundary);
      }
    }
  }
  const base = boundsOf(boxes);
  if (!base) return null;

  // A crossed boundary is part of the picture — whole when it is about the size of the
  // interaction, its named header when it is much larger, nothing when even that would push the
  // camera out too far to read the shapes (the caption still names it).
  let bounds = base;
  for (const boundary of crossed) {
    const whole = rectOf(boundary);
    if (!grows(base, whole)) {
      bounds = boundsOf([bounds, whole])!;
      continue;
    }
    const header: Bounds = {
      x: whole.x,
      y: whole.y,
      width: Math.min(whole.width, BOUNDARY_HEADER_WIDTH),
      height: Math.min(whole.height, BOUNDARY_HEADER_HEIGHT),
    };
    if (!grows(base, header)) bounds = boundsOf([bounds, header])!;
  }
  return { bounds, crossed: crossed.map((node) => node.id), sources, targets };
}

/**
 * The box a flow's overview frames: every member shape, with the boundaries that hold them — the
 * architectural context the opening establishes and the closing returns to. `null` for a flow
 * with no members on this canvas.
 */
export function flowOverviewBounds(
  nodes: readonly DraftNode[],
  edges: readonly DraftEdge[],
  flow: DraftFlow,
): Bounds | null {
  const nodesById = drawnLookup(nodes);
  const boxes: Bounds[] = [];
  for (const { id } of nodes) {
    if (lensNodeTier(flow, edges, id) !== 'member') continue;
    boxes.push(rectOf(nodesById.get(id)!));
    for (const boundary of ancestorsOf(nodesById, id)) {
      if (boundary.type === 'group') boxes.push(rectOf(boundary));
    }
  }
  return boundsOf(boxes);
}

/**
 * The box everything drawn in a room takes up: every shape and boundary, and, where the canvas
 * could measure them (`drawn`), the routes and words of its connectors. What a presentation
 * establishes before a flow is told and returns to once it has been. `null` for an empty room.
 *
 * Every shape, not the shapes a flow touches: the opening is the architecture as it stands, with
 * nothing yet picked out of it.
 */
export function roomContentBounds(nodes: readonly DraftNode[], drawn?: Iterable<Bounds>): Bounds | null {
  const boxes: Bounds[] = shownNodes(nodes).map(rectOf);
  if (boxes.length === 0) return null;
  // Only alongside shapes: a route or a label measured in a room with nothing in it is a leftover
  // of the room before, and framing it would open on empty canvas.
  if (drawn) for (const box of drawn) boxes.push(box);
  return boundsOf(boxes);
}

/**
 * The parts of `step` (`Told`). `paths` and `labels` are what the canvas has drawn of its
 * connectors (`canvas/drawnBoxes.ts`); without them a connector is taken as the straight line
 * between its two shapes, which is where it is near enough when nothing has been drawn yet. A
 * Boundary a step names is taken by its header strip: its box is most of the picture, and words
 * that kept off all of it would have nowhere to go. A Boundary the step's connector crosses is lit
 * along its outline while the step is told, so it is taken by that outline: its name and its four
 * sides, and nothing of what it holds.
 */
export function toldOf(
  step: FlowPlaybackStep,
  nodesById: ReadonlyMap<string, DraftNode>,
  paths?: ReadonlyMap<string, readonly { x: number; y: number }[]>,
  labels?: ReadonlyMap<string, readonly Bounds[]>,
): Told {
  const told: Told = { shapes: [], route: [], labels: [] };
  if (step.part) {
    const host = nodesById.get(step.part.nodeId);
    const box = sequenceStepBounds(host, step.part.message) ?? (host ? rectOf(host) : null);
    if (box) told.shapes.push(box);
    return told;
  }
  const seen = new Set<string>();
  const add = (node: DraftNode | undefined) => {
    if (!node || seen.has(node.id)) return;
    seen.add(node.id);
    told.shapes.push(
      isFloor(node) ? { x: node.x, y: node.y, width: Math.min(node.width, BOUNDARY_HEADER_WIDTH), height: Math.min(node.height, BOUNDARY_HEADER_HEIGHT) } : rectOf(node),
    );
  };
  for (const edge of step.edges) {
    const source = nodesById.get(edge.source);
    const target = nodesById.get(edge.target);
    add(source);
    add(target);
    const drawn = paths?.get(edge.id);
    const line = drawn && drawn.length > 1 ? drawn : source && target ? [centreOf(source), centreOf(target)] : null;
    if (line) told.route.push(...segmentBoxes(inShortRuns(line), ROUTE_THICKNESS));
    for (const label of labels?.get(edge.id) ?? []) told.labels.push(label);
    for (const crossed of crossedBoundaries(nodesById, edge.source, edge.target)) {
      if (seen.has(crossed.id)) continue;
      add(crossed);
      told.shapes.push(...outlineOf(crossed));
    }
  }
  for (const node of step.extraNodes) add(nodesById.get(node.id) ?? node);
  return told;
}

/** A box's four sides, as strips the thickness a line counts as. */
function outlineOf(box: Bounds): Bounds[] {
  const half = ROUTE_THICKNESS / 2;
  const across = { x: box.x - half, width: box.width + ROUTE_THICKNESS, height: ROUTE_THICKNESS };
  const down = { y: box.y - half, width: ROUTE_THICKNESS, height: box.height + ROUTE_THICKNESS };
  return [
    { ...across, y: box.y - half },
    { ...across, y: box.y + box.height - half },
    { ...down, x: box.x - half },
    { ...down, x: box.x + box.width - half },
  ];
}

/** How far a run of a route may lean before it is cut in two: its box is then mostly the line. */
const RUN_LEAN = 48;
/** The most pieces one run is cut into. */
const RUN_PIECES_MOST = 24;

/**
 * A route with its slanted runs cut short. A line takes part in placement as boxes, and the box of
 * a long diagonal is the whole rectangle it crosses: a straight connector from one corner of the
 * picture to the other would have claimed the entire screen, and its step's words would have had
 * nowhere to go. Runs along an axis are already their own box and are left alone.
 */
function inShortRuns(points: readonly { x: number; y: number }[]): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  points.forEach((point, index) => {
    const from = points[index - 1];
    if (from) {
      const pieces = Math.min(RUN_PIECES_MOST, Math.ceil(Math.min(Math.abs(point.x - from.x), Math.abs(point.y - from.y)) / RUN_LEAN));
      for (let piece = 1; piece < pieces; piece++) {
        const t = piece / pieces;
        out.push({ x: from.x + (point.x - from.x) * t, y: from.y + (point.y - from.y) * t });
      }
    }
    out.push({ x: point.x, y: point.y });
  });
  return out;
}

function centreOf(node: DraftNode): { x: number; y: number } {
  return { x: node.x + node.width / 2, y: node.y + node.height / 2 };
}
