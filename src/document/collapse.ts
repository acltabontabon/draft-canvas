import { BOUNDARY_PAD, growToHold } from './boundaryFit';
import { drawnEdges, drawnLookup, foldedAway, holdsAnything, isFolded, keptApart, shownNodes } from './folding';
import { isHeld } from './held';
import { LIMITS } from './limits';
import { makeRoom } from './makeRoom';
import { containsRect, descendantsOf, rectsOverlap } from './operations';
import type { DraftDocument, DraftNode, DraftPoint } from './types';
import type { DraftEdge, DraftFlow } from './types';

/**
 * Collapsing a Boundary into its card and opening it again (`folding.ts` says what is drawn while it is).
 *
 * Neither touches what the Boundary holds. A collapsed one keeps its corner, so its name stays under the
 * pointer; what is inside keeps its place, is carried along when the card moves, and stands where it stood
 * when the Boundary is opened.
 */

/** Whether `node` can be collapsed: an open Boundary with something in it, that is not locked as it is. */
export function canCollapse(doc: Pick<DraftDocument, 'nodes'>, node: DraftNode | undefined): boolean {
  return node?.type === 'group' && !isFolded(node) && !isHeld(node) && holdsAnything(doc.nodes, node.id);
}

export function canExpand(node: DraftNode | undefined): boolean {
  return isFolded(node) && !isHeld(node);
}

/** `id` drawn as a card of `size`, from the corner it has now. */
export function collapseBoundary(doc: DraftDocument, id: string, size: { width: number; height: number }): DraftDocument {
  const boundary = doc.nodes.find((node) => node.id === id);
  if (!boundary || !canCollapse(doc, boundary)) return doc;
  const card: DraftNode = { ...boundary, width: Math.round(size.width), height: Math.round(size.height), folded: { width: boundary.width, height: boundary.height } };
  return { ...doc, nodes: doc.nodes.map((node) => (node.id === id ? card : node)) };
}

/** A card made as big as its words are now: its name changed, or what it holds. */
export function resizeCard<T extends Pick<DraftDocument, 'nodes'>>(doc: T, id: string, size: { width: number; height: number }): T {
  const card = doc.nodes.find((node) => node.id === id);
  if (!isFolded(card) || isHeld(card) || (card!.width === size.width && card!.height === size.height)) return doc;
  return { ...doc, nodes: doc.nodes.map((node) => (node.id === id ? { ...node, width: size.width, height: size.height } : node)) };
}

/** `id` with the size it opens to, and nothing else moved for it. */
function opened(doc: DraftDocument, id: string): DraftDocument {
  return {
    ...doc,
    nodes: doc.nodes.map((node) => {
      if (node.id !== id || !node.folded) return node;
      const { folded, ...open } = node;
      return { ...open, width: folded.width, height: folded.height };
    }),
  };
}

/**
 * `recipe`, which puts something into the Boundary `id`, made with it open and collapsed again after: what is
 * put down finds its place among the rest, and the diagram is still drawn as it was. The Boundary opens to a
 * size that holds what was added; the ones round it hold a card, and stay as they are.
 */
export function withOpen(doc: DraftDocument, id: string, recipe: (open: DraftDocument) => DraftDocument, sizeOf: (doc: DraftDocument, card: DraftNode) => { width: number; height: number }): DraftDocument {
  const card = doc.nodes.find((node) => node.id === id);
  if (!card || !isFolded(card)) return recipe(doc);
  const made = recipe(opened(doc, id));
  const now = made.nodes.find((node) => node.id === id);
  if (!now) return made;
  const inside = made.nodes.filter((node) => node.parentId === id);
  const folded = {
    width: Math.max(now.width, ...inside.map((node) => node.x + node.width + BOUNDARY_PAD - now.x)),
    height: Math.max(now.height, ...inside.map((node) => node.y + node.height + BOUNDARY_PAD - now.y)),
  };
  const round = new Map(roundIt(doc, card).map((outer) => [outer, doc.nodes.find((node) => node.id === outer)!]));
  const nodes = made.nodes.map((node) => {
    if (node.id === id) return { ...node, ...sizeOf(made, node), folded };
    const outer = round.get(node.id);
    return outer ? { ...node, x: outer.x, y: outer.y, width: outer.width, height: outer.height } : node;
  });
  return { ...made, nodes };
}

/**
 * `id` opened to the size it had, with everything in it where it was.
 *
 * Where nothing stands in that room now, this is all it does: collapsing and opening a Boundary gives back
 * the very diagram there was. Where something has been put there since, what is past the card moves along by
 * what is missing and no more (`makeRoom`, as when a step is put into a connector), and the Boundaries round
 * this one grow to hold it.
 */
export function openBoundary(doc: DraftDocument, id: string): DraftDocument {
  const card = doc.nodes.find((node) => node.id === id);
  if (!card || !isFolded(card)) return doc;
  const { width, height } = card.folded!;
  const across = { axis: 'x' as const, at: card.x + card.width, delta: width - card.width };
  const down = { axis: 'y' as const, at: card.y + card.height, delta: height - card.height };
  // Whichever way moves the rest least, and both where neither is enough by itself.
  const ways = [[], ...(across.delta <= down.delta ? [[across], [down]] : [[down], [across]]), [across, down]];
  let best: { doc: DraftDocument; trouble: number } | undefined;
  for (const pushes of ways) {
    const cleared = pushes.filter((push) => push.delta > 0).reduce((view, push) => makeRoom(view, push), doc);
    const made = growToHold(opened(cleared, id), [id]);
    const trouble = troubleAt(doc, made, card);
    if (!best || trouble < best.trouble) best = { doc: made, trouble };
    if (trouble === 0) break;
  }
  return best!.doc;
}

/** What is wrong with `made`, `card` opened in it: what it lies over now and did not before, and a frame it sticks out of. */
function troubleAt(doc: DraftDocument, made: DraftDocument, card: DraftNode): number {
  const now = made.nodes.find((node) => node.id === card.id)!;
  const own = new Set([card.id, ...descendantsOf(doc, card.id), ...roundIt(doc, card)]);
  const was = new Map(doc.nodes.map((node) => [node.id, node]));
  const over = shownNodes(made.nodes).filter((node) => {
    const before = was.get(node.id);
    // A note or a line of text beside a Boundary is a remark, not a part.
    return !own.has(node.id) && node.type !== 'note' && node.type !== 'text' && rectsOverlap(node, now) && !(before && rectsOverlap(before, card));
  }).length;
  const frame = made.nodes.find((node) => node.id === card.parentId);
  const before = frame && was.get(frame.id);
  return over + (frame && before && containsRect(before, card) && !containsRect(frame, now) ? 1 : 0);
}

function roundIt(doc: DraftDocument, node: DraftNode): string[] {
  const round: string[] = [];
  for (let at = node.parentId; at && !round.includes(at); at = doc.nodes.find((candidate) => candidate.id === at)?.parentId) round.push(at);
  return round;
}

const shifted = (point: DraftPoint, dx: number, dy: number): DraftPoint => ({ x: onCanvas(point.x + dx), y: onCanvas(point.y + dy) });
const onCanvas = (value: number) => Math.max(-LIMITS.maxCoordinate, Math.min(LIMITS.maxCoordinate, value));

/**
 * `after` with everything inside a collapsed Boundary standing off its card as it did in `before`.
 *
 * Stated once over a whole edit, as `keepHeld` is: a drag carries what is inside along, but Align, Arrange,
 * Tidy up, Make room and an agent each move the shapes they see, and a card moved without its contents would
 * open on a frame with nothing in it. A Boundary opened by the edit, or opened and collapsed again on the way
 * (`folded` is then another object), is the edit's own to place. The same object when nothing is out of step.
 */
export function keepFolded<T extends Pick<DraftDocument, 'nodes' | 'edges'>>(before: Pick<DraftDocument, 'nodes' | 'edges'>, after: T): T {
  if (before.nodes === after.nodes) return after;
  const away = foldedAway(after.nodes);
  if (away.size === 0) return after;
  const was = new Map(before.nodes.map((node) => [node.id, node]));
  const now = new Map(after.nodes.map((node) => [node.id, node]));
  /** How far each card went, for those that were and still are the same card. */
  const went = new Map<string, { dx: number; dy: number }>();
  for (const id of new Set(away.values())) {
    const [old, card] = [was.get(id), now.get(id)];
    if (old && card && old.folded === card.folded) went.set(id, { dx: card.x - old.x, dy: card.y - old.y });
  }
  if (went.size === 0) return after;
  let changed = false;
  const nodes = after.nodes.map((node) => {
    const by = went.get(away.get(node.id) ?? '');
    const old = by && was.get(node.id);
    if (!by || !old) return node;
    const at = shifted(old, by.dx, by.dy);
    if (node.x === at.x && node.y === at.y) return node;
    changed = true;
    return { ...node, ...at };
  });
  const bends = new Map(before.edges.flatMap((edge) => (edge.waypoints ? [[edge.id, edge.waypoints] as const] : [])));
  const edges = after.edges.map((edge) => {
    const card = away.get(edge.source);
    const by = card !== undefined && card === away.get(edge.target) ? went.get(card) : undefined;
    const old = by && edge.waypoints ? bends.get(edge.id) : undefined;
    if (!by || !old || old.length !== edge.waypoints!.length) return edge;
    const waypoints = old.map((point) => shifted(point, by.dx, by.dy));
    if (waypoints.every((point, index) => point.x === edge.waypoints![index]!.x && point.y === edge.waypoints![index]!.y)) return edge;
    changed = true;
    return { ...edge, waypoints };
  });
  return changed ? { ...after, nodes, edges } : after;
}

/**
 * The view as a layout works on it: the shapes and lines that are drawn. Laid out as it is stored, a collapsed
 * Boundary's contents would be made room for, and lines routed to them, that nobody sees. `flow` is one whose
 * steps the layout follows, which each keep a line of their own. The same object with nothing collapsed.
 */
export function drawnForLayout(doc: DraftDocument, flow?: DraftFlow): DraftDocument {
  const nodes = shownNodes(doc.nodes);
  return nodes === doc.nodes ? doc : { ...doc, nodes: nodes as DraftNode[], edges: drawnEdges(doc.nodes, doc.edges, [], keptApart(doc, flow)) as DraftEdge[] };
}

/**
 * `doc` with everything where a layout of `drawn` (`drawnForLayout`) put it in `view`, and what was added to
 * that. What is inside a card goes with it, and a connector drawn to a card is still the one it was: its ends
 * inside are its own, and only bends dragged for the old places are given up.
 */
export function laidOut(doc: DraftDocument, drawn: DraftDocument, view: DraftDocument): DraftDocument {
  if (drawn === doc || view === drawn) return view === drawn ? doc : view;
  const was = new Map(drawn.nodes.map((node) => [node.id, node]));
  const now = new Map(view.nodes.map((node) => [node.id, node]));
  const nodes = doc.nodes.map((node) => {
    const at = now.get(node.id);
    if (!at || at === was.get(node.id)) return node;
    return isFolded(node) ? { ...node, x: at.x, y: at.y } : at;
  });
  nodes.push(...view.nodes.filter((node) => !was.has(node.id)));
  const lines = new Map(drawn.edges.map((edge) => [edge.id, edge]));
  const after = new Map(view.edges.map((edge) => [edge.id, edge]));
  const shapes = drawnLookup(doc.nodes);
  const went = (id: string) => {
    const from = shapes.get(id);
    const to = from && now.get(from.id);
    return to ? `${to.x - from.x}:${to.y - from.y}` : '';
  };
  const edges = doc.edges.map((edge) => {
    const line = lines.get(edge.id);
    if (line === edge) return after.get(edge.id) ?? edge;
    if (!edge.waypoints && !edge.captionAt) return edge;
    if (went(edge.source) === went(edge.target)) return edge;
    const { waypoints: _bends, captionAt: _at, ...rest } = edge;
    return rest;
  });
  edges.push(...view.edges.filter((edge) => !lines.has(edge.id)));
  return keepFolded(doc, { ...view, nodes, edges });
}
