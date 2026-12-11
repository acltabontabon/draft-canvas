/**
 * What a person sees wrong with an agent's diagram that the quality gate passes.
 *
 * `quality.ts` asks whether anything is hidden, `legibility.ts` whether the lines are tidy, and
 * `proportion.ts` whether names and captions have room. A view can pass all three and still look
 * badly made: a cylinder drawn twice the size of the one beside it because its description is long,
 * a card that holds its words as a column, one caller's seven targets in a single file down the
 * page, a new shape set down a screen away from the one it talks to. Each of those was found by
 * drawing plain requests and looking (`tests/fixtures/agent/requests.ts`), and each is measured here
 * so a test can hold it and a receipt can say it.
 *
 * Measures, never repairs. Pure geometry over a view as it is stored and drawn.
 */

import { visibleEdges } from '../document/compensation';
import { dataStoreScale, familyKindOf, isGlyphShape } from '../document/dataStoreGeometry';
import { defaultSizeFor } from '../document/factory';
import { bandWords } from '../document/queueGeometry';
import type { DraftEdge, DraftNode } from '../document/types';
import type { DescribeContext } from '../nodes/describe';
import type { Legibility } from './legibility';
import { lineOf } from './place';
import { proportionFindings } from './proportion';
import { drawnRoute } from './route';
import { lengthOf } from './routeMetrics';

type View = { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] };
type Direction = 'right' | 'down';

/** How a shape is drawn, for comparing like with like: a card around its words, a glyph with its
 *  words beneath, a figure, a tube. Anything else (a note, a boundary, a junction) is not compared. */
export type Form = 'card' | 'glyph' | 'actor' | 'queue';

export function formOf(node: DraftNode): Form | undefined {
  if (node.type === 'database' || node.type === 'artifact' || isGlyphShape(node)) return 'glyph';
  if (node.type === 'service' || node.type === 'component') return 'card';
  if (node.type === 'actor') return 'actor';
  if (node.type === 'queue') return 'queue';
  return undefined;
}

/** A glyph drawn this many times its kind's usual size reads as a different, bigger thing. */
export const LARGE_GLYPH = 1.35;
/** A card taller than this share of its width holds its words as a column, not as a caption. */
export const COLUMN_CARD = 0.85;
/** This many of one shape's targets in a single file is a list, not a picture. */
export const DEEP_FAN = 6;
/** Shapes of one line whose connector lines differ by more than this are visibly not level… */
const UNLEVEL_MIN = 3;
/** …and by more than this they are not meant to be one line at all. */
const UNLEVEL_MAX = 40;

export interface ViewMetrics {
  /** Glyph shapes drawn clearly larger than their kind is in its usual box. */
  largeGlyphs: string[];
  /** Cards as tall as they are wide, or nearly: their words set as a column. */
  columnCards: string[];
  /** Connectors whose label or caption is cut short or left out (`proportion.ts`). */
  hiddenCaptions: string[];
  /** Names wrapped into a column a wider box would hold in fewer lines (`proportion.ts`). */
  stackedNames: string[];
  /** Shapes with `DEEP_FAN` or more of their targets in one file across the reading direction. */
  deepFans: string[];
  /** Targets of one shape that share a line but do not sit level on it, a group of ids each. */
  unlevel: string[][];
  /** The drawn view's width over its height. */
  aspect: number;
}

/** The scale a glyph of this kind is drawn at in the box a new one gets. */
function usualScale(node: DraftNode): number {
  const size = defaultSizeFor(node.type, familyKindOf(node));
  return dataStoreScale({ type: node.type, ...bandWords({ ...node, text: 'Name', technology: undefined, description: undefined }), ...size });
}

/** Ids grouped where their extents along `axis` overlap: the shapes that stand in one line. */
function linesOf(nodes: readonly DraftNode[], direction: Direction): DraftNode[][] {
  // A line runs across the reading direction: a column when the view reads right, a row when down.
  const start = (n: DraftNode) => (direction === 'right' ? n.x : n.y);
  const end = (n: DraftNode) => (direction === 'right' ? n.x + n.width : n.y + n.height);
  const sorted = [...nodes].sort((a, b) => start(a) - start(b) || a.id.localeCompare(b.id));
  const lines: DraftNode[][] = [];
  let reach = -Infinity;
  for (const node of sorted) {
    if (lines.length && start(node) < reach) {
      lines[lines.length - 1]!.push(node);
      reach = Math.max(reach, end(node));
    } else {
      lines.push([node]);
      reach = end(node);
    }
  }
  return lines;
}

export function viewMetrics(view: View, ctx: DescribeContext, direction: Direction): ViewMetrics {
  const byId = new Map(view.nodes.map((node) => [node.id, node]));
  const largeGlyphs: string[] = [];
  const columnCards: string[] = [];
  for (const node of view.nodes) {
    const form = formOf(node);
    if (form === 'glyph' && dataStoreScale({ ...node, ...bandWords(node) }) > usualScale(node) * LARGE_GLYPH) largeGlyphs.push(node.id);
    if (form === 'card' && node.height > node.width * COLUMN_CARD) columnCards.push(node.id);
  }

  const findings = proportionFindings(view, ctx);
  const of = (kind: string) => findings.filter((finding) => finding.kind === kind).map((finding) => finding.id);

  // One shape's targets, line by line across the reading direction.
  const targets = new Map<string, DraftNode[]>();
  for (const edge of visibleEdges(view.edges)) {
    const target = byId.get(edge.target);
    if (!target || edge.source === edge.target || !formOf(target)) continue;
    const list = targets.get(edge.source) ?? [];
    if (!list.includes(target)) list.push(target);
    targets.set(edge.source, list);
  }
  const deepFans: string[] = [];
  const unlevel: string[][] = [];
  const seen = new Set<string>();
  for (const [source, list] of targets) {
    for (const line of linesOf(list, direction)) {
      if (line.length >= DEEP_FAN) deepFans.push(source);
      if (line.length < 2) continue;
      // Level means the lines connectors meet them on agree: a glyph's band, a card's middle.
      const at = line.map((node) => (direction === 'right' ? lineOf(node).x : lineOf(node).y));
      const spread = Math.max(...at) - Math.min(...at);
      const key = line.map((node) => node.id).sort().join('\u0000');
      if (spread > UNLEVEL_MIN && spread <= UNLEVEL_MAX && !seen.has(key)) {
        seen.add(key);
        unlevel.push(line.map((node) => node.id));
      }
    }
  }

  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const node of view.nodes) {
    left = Math.min(left, node.x);
    top = Math.min(top, node.y);
    right = Math.max(right, node.x + node.width);
    bottom = Math.max(bottom, node.y + node.height);
  }
  const aspect = bottom > top ? Math.round(((right - left) / (bottom - top)) * 100) / 100 : 1;

  return { largeGlyphs, columnCards, hiddenCaptions: of('hidden-caption'), stackedNames: of('stacked-name'), deepFans: [...new Set(deepFans)], unlevel, aspect };
}

/** A new shape further than this from every shape it connects to was not put beside any of them. */
export const FAR_ADDED = 312;
/** A new connector has to be this long, and twice the view's usual one, to count as long. */
export const LONG_CONNECTOR = 480;
/** How far back along the reading direction a new connector may point before it runs against it. */
const BACKWARD_SLACK = 24;

export interface UpdateMetrics {
  /** Added shapes set down far from everything they connect to. */
  farAdded: string[];
  /** Connectors to a new shape far longer than the view's connectors were. */
  longConnectors: string[];
  /** Connectors to or from a new shape that point back against the way the view reads. */
  backward: string[];
  /** New shapes on the way from one shape that was there to another, but not standing between them. */
  offPath: string[];
}

const gapBetween = (a: DraftNode, b: DraftNode) =>
  Math.hypot(Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width)), Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height)));

const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** How long a view's connectors usually are, as drawn: what a new one is long against. */
export function usualLength(view: View): number {
  return median(
    visibleEdges(view.edges)
      .map((edge) => drawnRoute(edge, view.nodes, view.edges))
      .flatMap((route) => (route && route.points.length > 1 ? [lengthOf(route.points)] : [])),
  );
}

/**
 * What an edit did to a view's picture: `before` as it was, `after` with the edit applied, read in
 * the direction `before` reads. Only what the edit added is judged, against what was already there.
 * `usual` is `usualLength(before)`, for a caller judging several candidates against one view.
 */
export function updateMetrics(before: View, after: View, direction: Direction, usual = usualLength(before)): UpdateMetrics {
  const was = new Set(before.nodes.map((node) => node.id));
  const wasEdge = new Set(before.edges.map((edge) => edge.id));
  const byId = new Map(after.nodes.map((node) => [node.id, node]));
  const edges = visibleEdges(after.edges);

  const farAdded: string[] = [];
  for (const node of after.nodes) {
    if (was.has(node.id) || !formOf(node)) continue;
    const neighbours = edges
      .filter((edge) => edge.source === node.id || edge.target === node.id)
      .map((edge) => byId.get(edge.source === node.id ? edge.target : edge.source))
      .filter((other): other is DraftNode => !!other && other.id !== node.id);
    if (neighbours.length && Math.min(...neighbours.map((other) => gapBetween(node, other))) > FAR_ADDED) farAdded.push(node.id);
  }

  const longConnectors: string[] = [];
  const backward: string[] = [];
  for (const edge of edges) {
    // A connector between two shapes that were both there runs as far as they stand apart, whichever
    // way that is: only where a new shape was put can make one long or turn it round.
    if (wasEdge.has(edge.id) || (was.has(edge.source) && was.has(edge.target))) continue;
    const route = drawnRoute(edge, after.nodes, after.edges, undefined, byId);
    const length = route && route.points.length > 1 ? lengthOf(route.points) : undefined;
    if (length !== undefined && length > Math.max(usual * 2, LONG_CONNECTOR)) longConnectors.push(edge.id);
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source || !target || source === target || edge.directed === false) continue;
    const along = direction === 'right' ? lineOf(target).x - lineOf(source).x : lineOf(target).y - lineOf(source).y;
    const across = direction === 'right' ? Math.abs(lineOf(target).y - lineOf(source).y) : Math.abs(lineOf(target).x - lineOf(source).x);
    // Beside its source across the flow is neither forward nor back; behind it by more than that is.
    if (along < -BACKWARD_SLACK && -along > across / 2) backward.push(edge.id);
  }
  // A step put into a path: called by a shape that was there and calling one that was there and
  // stands ahead of the first. It reads as a step only between the two; beside or past either, the
  // path doubles back through it.
  const start = (node: DraftNode) => (direction === 'right' ? node.x : node.y);
  const end = (node: DraftNode) => (direction === 'right' ? node.x + node.width : node.y + node.height);
  const offPath: string[] = [];
  for (const node of after.nodes) {
    if (was.has(node.id) || !formOf(node)) continue;
    const callers = edges.filter((edge) => edge.target === node.id && was.has(edge.source)).flatMap((edge) => byId.get(edge.source) ?? []);
    const callees = edges.filter((edge) => edge.source === node.id && was.has(edge.target)).flatMap((edge) => byId.get(edge.target) ?? []);
    const through = callers.some((caller) => callees.some((callee) => callee !== caller && start(callee) >= end(caller) && !(start(node) >= end(caller) && end(node) <= start(callee))));
    if (through) offPath.push(node.id);
  }
  return { farAdded, longConnectors, backward, offPath };
}

/**
 * The connectors that were there before an edit and read worse for it: one that now goes the long
 * way round, has no clear line, or crosses a connector it did not cross. `before` and `after` are
 * the view's legibility either side of the edit, `was` the connectors it already had.
 *
 * A spot is free for a new shape when no shape stands in it. A connector may still run through it,
 * and is then drawn another way: a provider set down in the space a line ran over sent that line
 * under the whole diagram and across another, and since an edit is judged on what it adds, nothing
 * saw it.
 */
export function disturbedBy(before: Legibility, after: Legibility, was: ReadonlySet<string>): string[] {
  const pair = (ids: readonly [string, string]) => [...ids].sort().join('\u0000');
  const crossed = new Set(before.crossed.map(pair));
  const out = new Set<string>();
  for (const id of after.detours) if (was.has(id) && !before.detours.includes(id)) out.add(id);
  for (const id of after.unresolved) if (was.has(id) && !before.unresolved.includes(id)) out.add(id);
  for (const ids of after.crossed) {
    if (was.has(ids[0]) && was.has(ids[1]) && !crossed.has(pair(ids))) {
      out.add(ids[0]);
      out.add(ids[1]);
    }
  }
  return [...out];
}

/** Every measure of a view that says something is wrong, by name: empty when it reads as made well. */
export function failingOf(metrics: ViewMetrics | UpdateMetrics | Record<string, unknown>): string[] {
  return Object.entries(metrics)
    .filter(([, value]) => Array.isArray(value) && value.length > 0)
    .map(([name]) => name);
}
