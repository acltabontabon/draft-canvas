/**
 * One dimension, as one view of the diagram shows it: what is declared what, what is not declared anything,
 * and which connectors run between things declared differently.
 *
 * Only what is drawn and declared. An end nobody classified is counted as that and never guessed at, from
 * the Boundary round it or from anything else, and a connector between two values is a line on the drawing:
 * whether it should be there is for the person reading it.
 *
 * Read from the diagram as it is stored, so a collapsed Boundary changes none of the numbers.
 */
import { classIn } from '../document/classifications';
import { isArchitecture } from '../document/architectureShapes';
import { visibleEdges } from '../document/compensation';
import { categoryOf } from '../document/connectorSemantics';
import { foldedInside } from '../document/folding';
import type { Accent, DraftEdge, DraftNode } from '../document/types';
import { inOrder, tintsOf, type Dimension } from './names';

export interface ClassRow {
  value: string;
  tint: Accent;
  /** The shapes and Boundaries of this view that are declared it. */
  ids: readonly string[];
}

/** A connector between things declared differently: the values at its two ends, seen through Junctions. */
export interface Crossing {
  edge: string;
  /** What it joins as drawn, a Junction included: what to keep lit with it. */
  ends: readonly [string, string];
  /** Each pair it runs between, the way its arrow points. */
  between: readonly (readonly [string, string])[];
}

export interface ClassView {
  dimension: string;
  rows: readonly ClassRow[];
  /** Shapes declared nothing in it. A Boundary without a value is left out: what is round a thing is a different question. */
  undeclared: readonly string[];
  crossings: readonly Crossing[];
  /** Connectors with something undeclared at an end, of which nothing can be said. */
  unknown: number;
}

type Graph = { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] };

/** What stands at each end of a connector: the shape itself, or what a Junction leads on to. */
function ends(graph: Graph): (edge: DraftEdge) => { from: readonly DraftNode[]; to: readonly DraftNode[] } {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const into = new Map<string, string[]>();
  const outOf = new Map<string, string[]>();
  const push = (map: Map<string, string[]>, key: string, value: string) => void (map.get(key)?.push(value) ?? map.set(key, [value]));
  for (const edge of graph.edges) {
    push(outOf, edge.source, edge.target);
    push(into, edge.target, edge.source);
  }
  const reach = (start: string, onward: ReadonlyMap<string, string[]>): DraftNode[] => {
    const found: DraftNode[] = [];
    const seen = new Set<string>();
    const pending = [start];
    while (pending.length > 0) {
      const id = pending.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const node = byId.get(id);
      if (!node) continue;
      if (categoryOf(node) === 'junction') pending.push(...(onward.get(id) ?? []));
      else found.push(node);
    }
    return found;
  };
  return (edge) => ({ from: reach(edge.source, into), to: reach(edge.target, outOf) });
}

/** What `graph` shows of `dimension`. */
export function readClasses(graph: Graph, dimension: Dimension): ClassView {
  const tint = tintsOf(dimension);
  const byValue = new Map<string, string[]>();
  const undeclared: string[] = [];
  for (const node of graph.nodes) {
    const value = classIn(node, dimension.name);
    if (value === undefined) {
      if (isArchitecture(node)) undeclared.push(node.id);
      continue;
    }
    const ids = byValue.get(value);
    if (ids) ids.push(node.id);
    else byValue.set(value, [node.id]);
  }
  const crossings: Crossing[] = [];
  let unknown = 0;
  const edges = visibleEdges(graph.edges);
  const endsOf = ends({ nodes: graph.nodes, edges });
  for (const edge of edges) {
    const { from, to } = endsOf(edge);
    const values = (nodes: readonly DraftNode[]) => [...new Set(nodes.map((node) => classIn(node, dimension.name)))];
    const [a, b] = [values(from), values(to)];
    const between = a.flatMap((one) => b.flatMap((other) => (one !== undefined && other !== undefined && one !== other ? [[one, other] as const] : [])));
    if (between.length > 0) crossings.push({ edge: edge.id, ends: [edge.source, edge.target], between });
    else if ([...a, ...b].includes(undefined)) unknown += 1;
  }
  return {
    dimension: dimension.name,
    rows: inOrder(dimension.name, byValue.keys()).map((value) => ({ value, tint: tint.get(value) ?? 'neutral', ids: byValue.get(value)! })),
    undeclared,
    crossings,
    unknown,
  };
}

/** Values picked out of a view, `null` for what has none, and whether what runs between them is what is asked for. */
export interface ClassPick {
  dimension: string;
  values: readonly (string | null)[];
  between: boolean;
}

/** The connectors `pick` asks for: between any two values, from the one picked to the others, or among several picked. */
export function pickedCrossings(view: ClassView, values: ClassPick['values']): readonly Crossing[] {
  const picked = new Set(values.filter((value) => value !== null));
  if (picked.size === 0) return view.crossings;
  return view.crossings.filter(({ between }) => between.some(([a, b]) => (picked.size === 1 ? picked.has(a) || picked.has(b) : picked.has(a) && picked.has(b))));
}

/** What is lit for `pick`: the shapes, and for a question about connectors those connectors with what they join. */
export function litFor(view: ClassView, pick: ClassPick): { nodeIds: string[]; edgeIds: string[] } {
  if (pick.between) {
    const crossings = pickedCrossings(view, pick.values);
    return { nodeIds: [...new Set(crossings.flatMap((crossing) => crossing.ends))], edgeIds: crossings.map((crossing) => crossing.edge) };
  }
  const nodeIds = view.rows.flatMap((row) => (pick.values.includes(row.value) ? row.ids : []));
  return { nodeIds: pick.values.includes(null) ? [...nodeIds, ...view.undeclared] : nodeIds, edgeIds: [] };
}

/* ---------------------------------------------------------------- tags -- */

/** What is written on an element while its dimension is shown. */
export interface ClassTag {
  text: string;
  tint: Accent;
}

/** Values a tag spells out before it counts the rest. */
const NAMED = 2;

/**
 * What `node` is tagged with. A collapsed Boundary says what it is declared itself, and apart from that what
 * it holds: what is inside it is not said of the Boundary, open or closed.
 */
export function tagOf(nodes: readonly DraftNode[], node: DraftNode, dimension: Dimension): ClassTag | undefined {
  const tint = tintsOf(dimension);
  const own = classIn(node, dimension.name);
  const held = node.folded ? new Set((foldedInside(nodes).get(node.id) ?? []).map((id) => heldValue(nodes, id, dimension.name))) : undefined;
  held?.delete(undefined);
  if (own !== undefined) held?.delete(own);
  if (!held || held.size === 0) return own === undefined ? undefined : { text: own, tint: tint.get(own) ?? 'neutral' };
  const names = inOrder(dimension.name, held as Set<string>);
  const listed = names.length > NAMED ? `${names.slice(0, NAMED).join(', ')} +${names.length - NAMED}` : names.join(', ');
  if (own !== undefined) return { text: `${own} · holds ${listed}`, tint: tint.get(own) ?? 'neutral' };
  return { text: `Holds ${listed}`, tint: names.length === 1 ? (tint.get(names[0]!) ?? 'neutral') : 'neutral' };
}

const indexes = new WeakMap<readonly DraftNode[], ReadonlyMap<string, DraftNode>>();
function heldValue(nodes: readonly DraftNode[], id: string, dimension: string): string | undefined {
  let index = indexes.get(nodes);
  if (!index) indexes.set(nodes, (index = new Map(nodes.map((node) => [node.id, node]))));
  const node = index.get(id);
  return node ? classIn(node, dimension) : undefined;
}
