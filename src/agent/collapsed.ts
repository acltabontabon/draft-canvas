import { BOUNDARY_PAD } from '../document/boundaryFit';
import { canCollapse, canExpand, collapseBoundary, drawnForLayout, keepFolded, laidOut, openBoundary, resizeCard, withOpen } from '../document/collapse';
import { putInside } from '../document/containment';
import { asSeen, drawnFor, edgesBehind, foldedAway, holdsInWords, isFolded, seenDocument } from '../document/folding';
import { descendantsOf } from '../document/operations';
import type { DraftDocument, DraftEdge, DraftNode } from '../document/types';
import { foldedCardSize, type DescribeContext } from '../nodes/describe';
import type { NoteSpec, RoomSpec } from './input';
import { connectorFor } from './place';

/**
 * A view with a collapsed Boundary in it (`document/folding.ts`), as an agent changes it.
 *
 * An agent reads and writes the whole graph: a topic in a collapsed cluster is there to be connected,
 * renamed and removed by its id, as it is with the cluster open. Only where things stand is different. What is
 * put down beside a collapsed cluster is placed by its card, what goes into one finds its place among the rest
 * while the card stays closed, and the result is judged by what is drawn.
 */

type Shapes = Pick<DraftDocument, 'nodes'>;
type Drawn = { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] };

const sizeWith = (ctx: DescribeContext) => (doc: Shapes, card: DraftNode) => foldedCardSize(card, holdsInWords(doc.nodes, card.id), ctx);

/** The collapsed Boundary that `id` is, or is out of sight in. */
export function cardOver(view: Shapes, id: string | undefined): string | undefined {
  if (id === undefined) return undefined;
  const card = foldedAway(view.nodes).get(id);
  return card ?? (isFolded(view.nodes.find((node) => node.id === id)) ? id : undefined);
}

/**
 * `room` added to `view` by `add`, which places things by the shapes it is given.
 *
 * With nothing collapsed that is the view. Otherwise it is asked twice: for what goes into a collapsed
 * Boundary, with that one open and nothing else there; and for the rest, with the view as it is drawn, where
 * a connector to a topic nobody sees is one to the cluster. What is only told of shapes (a flow, a note folded
 * onto one) goes in last, where every shape is there by its own id.
 */
export function addWhereDrawn(view: DraftDocument, room: RoomSpec, add: (view: DraftDocument, room: RoomSpec) => DraftDocument, ctx: DescribeContext): DraftDocument {
  if (seenDocument(view) === view) return add(view, room);
  const nothing = { nodes: [], groups: [], relationships: [], notes: [], flows: [], sequences: [] };
  const loose = room.notes.filter((note) => !note.attachTo);
  const parents = new Map<string, string | undefined>([
    ...room.nodes.map((node) => [node.id, node.group] as const),
    ...room.groups.map((group) => [group.id, group.parent] as const),
    ...loose.map((note) => [note.id, note.group] as const),
  ]);
  /** The collapsed Boundary a shape is in, whether it is there already or is being added. */
  const within = (id: string): string | undefined => {
    if (!parents.has(id)) return cardOver(view, id);
    let at = parents.get(id);
    for (let steps = 0; at !== undefined && parents.has(at) && steps < parents.size; steps += 1) at = parents.get(at);
    return cardOver(view, at);
  };
  const shared = (edge: { from: string; to: string }) => (within(edge.from) === within(edge.to) ? within(edge.from) : undefined);

  let next = view;
  for (const card of new Set([...[...parents.keys()].map(within), ...room.relationships.map(shared)])) {
    if (card === undefined) continue;
    const mine = <T extends { id: string }>(items: readonly T[]) => items.filter((item) => within(item.id) === card);
    next = withOpen(next, card, (open) => {
      const own = new Set([card, ...descendantsOf(open, card)]);
      const alone = { ...open, nodes: open.nodes.filter((node) => own.has(node.id)), edges: open.edges.filter((edge) => own.has(edge.source) && own.has(edge.target)) };
      const part = { ...room, ...nothing, nodes: mine(room.nodes), groups: mine(room.groups), notes: mine(loose), relationships: room.relationships.filter((edge) => shared(edge) === card) };
      const made = addWhereDrawn(alone, part, add, ctx);
      return { ...open, nodes: taken(open.nodes, made.nodes), edges: taken(open.edges, made.edges) };
    }, sizeWith(ctx));
  }

  const outside = <T extends { id: string }>(items: readonly T[]) => items.filter((item) => within(item.id) === undefined);
  const leading = room.relationships.filter((edge) => shared(edge) === undefined);
  const nodes = next.nodes;
  const at = (id: string) => drawnFor(nodes, id);
  const beside: RoomSpec = {
    ...room,
    ...nothing,
    nodes: outside(room.nodes),
    groups: outside(room.groups),
    notes: outside(loose).map((note): NoteSpec => (note.near ? { ...note, near: at(note.near) } : note)),
    relationships: leading.map((edge) => ({ ...edge, from: at(edge.from), to: at(edge.to) })),
  };
  if (beside.nodes.length || beside.groups.length || beside.notes.length || beside.relationships.length) {
    const seen = seenDocument(next);
    next = laidOut(next, seen, add(seen, beside));
    // What a connector means is read off what it joins, not off the card it is drawn to.
    const byId = new Map(next.nodes.map((node) => [node.id, node]));
    const meant = new Map(leading.filter((edge) => at(edge.from) !== edge.from || at(edge.to) !== edge.to).map((edge) => [edge.id, edge]));
    next = {
      ...next,
      edges: next.edges.map((edge) => {
        const spec = meant.get(edge.id);
        if (!spec) return edge;
        const { source, target } = edge;
        return {
          ...connectorFor(spec, byId.get(spec.from)!, byId.get(spec.to)!, []),
          ...(source === spec.from && edge.sourceAnchor ? { sourceAnchor: edge.sourceAnchor } : {}),
          ...(target === spec.to && edge.targetAnchor ? { targetAnchor: edge.targetAnchor } : {}),
        };
      }),
    };
  }

  const told = { ...room, ...nothing, notes: room.notes.filter((note) => note.attachTo), flows: room.flows, sequences: room.sequences };
  return told.notes.length || told.flows.length || told.sequences.length ? add(next, told) : next;
}

/** `items` with those of `made` in their places, and what is new in it after them. */
function taken<T extends { id: string }>(items: readonly T[], made: readonly T[]): T[] {
  const now = new Map(made.map((item) => [item.id, item]));
  const here = new Set(items.map((item) => item.id));
  return [...items.map((item) => now.get(item.id) ?? item), ...made.filter((item) => !here.has(item.id))];
}

/** `id` put into the collapsed Boundary `into` stands for or is in, or nothing when it is drawn open. */
export function putInCard(view: DraftDocument, id: string, into: string, ctx: DescribeContext): DraftDocument | undefined {
  const card = cardOver(view, into);
  return card === undefined ? undefined : withOpen(view, card, (open) => putInside(open, [id], into), sizeWith(ctx));
}

/** `node` collapsed or opened, or why it cannot be. */
export function setCollapsed(view: DraftDocument, node: DraftNode, collapsed: boolean, ctx: DescribeContext): DraftDocument | { code: 'INVALID_INPUT' | 'LAYOUT_CONSTRAINED'; message: string } {
  if (isFolded(node) === collapsed) return view;
  if (node.held) return { code: 'LAYOUT_CONSTRAINED', message: `"${node.id}" is position-locked by the person, so it stays as big as it is` };
  if (!collapsed) return canExpand(node) ? openBoundary(view, node.id) : view;
  if (!canCollapse(view, node)) return { code: 'INVALID_INPUT', message: `"${node.id}" holds nothing, so there is nothing to collapse` };
  return collapseBoundary(view, node.id, sizeWith(ctx)(view, node));
}

/**
 * `after` with its collapsed Boundaries as they should be, whatever was done to the view: what is inside one
 * stands where it stood off its card, the card is as big as what it says, and it opens to a size that holds
 * what was changed in it. The same object when that is how it is.
 */
export function settleCards<T extends Drawn>(before: Drawn | undefined, after: T, ctx: DescribeContext): T {
  if (!after.nodes.some(isFolded)) return after;
  const doc = after as unknown as Pick<DraftDocument, 'nodes' | 'edges'>;
  const was = new Map(before?.nodes.map((node) => [node.id, node]));
  let next = before ? keepFolded(before as Pick<DraftDocument, 'nodes' | 'edges'>, doc) : doc;
  for (const card of next.nodes.filter(isFolded)) {
    const changed = next.nodes.filter((node) => node.parentId === card.id && was.get(node.id) !== node);
    const { width, height } = card.folded!;
    const folded = {
      width: Math.max(width, ...changed.map((node) => node.x + node.width + BOUNDARY_PAD - card.x)),
      height: Math.max(height, ...changed.map((node) => node.y + node.height + BOUNDARY_PAD - card.y)),
    };
    if (folded.width !== width || folded.height !== height) next = { ...next, nodes: next.nodes.map((node) => (node.id === card.id ? { ...node, folded } : node)) };
    next = resizeCard(next, card.id, sizeWith(ctx)(next, card));
  }
  return next === doc ? after : ({ ...after, nodes: next.nodes, edges: next.edges } as T);
}

/** `view` laid out by `layout`, which is given the shapes and lines that are drawn. */
export function layDrawn(view: DraftDocument, layout: (drawn: DraftDocument) => DraftDocument | undefined): DraftDocument | undefined {
  const drawn = drawnForLayout(view);
  const next = layout(drawn);
  return next && laidOut(view, drawn, next);
}

/** The shapes and lines of `graph` as they are drawn, and what of `ids` can be seen in it. */
export function drawnOf<T extends Drawn>(graph: T): { graph: T; seen: (ids: ReadonlySet<string>) => ReadonlySet<string> } {
  const drawn = asSeen(graph);
  if (drawn === graph) return { graph, seen: (ids) => ids };
  return {
    graph: drawn,
    seen: (ids) => {
      const lines = new Map(drawn.edges.flatMap((line) => edgesBehind(line).map((id) => [id, line.id] as const)));
      return new Set([...ids].map((id) => lines.get(id) ?? drawnFor(graph.nodes, id)));
    },
  };
}
