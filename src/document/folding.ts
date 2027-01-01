import { queueWord } from './boundaryKinds';
import { categoryOf } from './connectorSemantics';
import { effectiveConnectorText, severally } from './edgeSemantics';
import { displayNameFor } from './factory';
import type { ExplainTier } from './flow';
import { pipelineEnd } from './technologyKind';
import { unresolvedIndex } from './openPoints';
import type { DraftDocument, DraftEdge, DraftFlow, DraftNode, OpenPoint } from './types';

/**
 * A Boundary drawn collapsed (`DraftNode.folded`): a card with its name and what it holds, in place of
 * everything in it.
 *
 * Collapsing changes how the diagram is drawn and nothing it says. What is inside keeps its place, its
 * connectors, its steps and its meaning, and every reading of the graph (flows, outages, checks, an
 * agent) goes on seeing all of it. This module is the one place that says what is drawn instead:
 *
 *  - what is inside is not drawn, and the card is (`shownNodes`),
 *  - a connector that leads inside is drawn to the card, and says what it leads to there,
 *  - connectors that would then lie on one another are one line (`drawnEdges`), under the name of one
 *    of them, so whatever asks about a drawn connector by its id is still asking about a real one.
 *
 * Every function hands back the very array it was given while nothing in it is collapsed, and the same
 * object for a shape or connector that is drawn as it was a moment ago: the plans a line is drawn from
 * are kept by those identities.
 */

type Foldable = { type: string; folded?: DraftNode['folded'] };

export const isFolded = (node: Foldable | undefined): boolean => node?.type === 'group' && node.folded !== undefined;

/** A shape others stand on and lines may cross: a Boundary, until it is collapsed into a card. */
export const isFloor = (node: Foldable): boolean => node.type === 'group' && node.folded === undefined;

/** A collapsed Boundary as it is drawn: with the words for what it holds. */
export interface FoldedCard extends DraftNode {
  holds?: string;
}

/** A connector as it is drawn at a collapsed Boundary. */
export interface DrawnEdge extends DraftEdge {
  /** The connectors this line stands for, the one it is drawn under first; what it says, and what it says
   *  where that has no room; and which of its ends is at a card in place of something inside it. */
  behind?: { ids: readonly string[]; says: string; short?: string; source: boolean; target: boolean };
}

/* ------------------------------------------------------------------ shapes --- */

const NOTHING_AWAY: ReadonlyMap<string, string> = new Map();
const awayCache = new WeakMap<readonly DraftNode[], ReadonlyMap<string, string>>();

/** What is not drawn, by id, with the collapsed Boundary drawn in its place: the outermost one round it. */
export function foldedAway(nodes: readonly DraftNode[]): ReadonlyMap<string, string> {
  const known = awayCache.get(nodes);
  if (known) return known;
  let away = NOTHING_AWAY;
  if (nodes.some(isFolded)) {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const found = new Map<string, string>();
    for (const node of nodes) {
      const seen = new Set([node.id]);
      for (let at = node.parentId; at && !seen.has(at); at = byId.get(at)?.parentId) {
        seen.add(at);
        if (isFolded(byId.get(at))) found.set(node.id, at);
      }
    }
    if (found.size > 0) away = found;
  }
  awayCache.set(nodes, away);
  return away;
}

const holdersCache = new WeakMap<readonly DraftNode[], ReadonlySet<string>>();

/** Whether anything is in the Boundary `id`. */
export function holdsAnything(nodes: readonly DraftNode[], id: string): boolean {
  let holders = holdersCache.get(nodes);
  if (!holders) holdersCache.set(nodes, (holders = new Set(nodes.flatMap((node) => node.parentId ?? []))));
  return holders.has(id);
}

const insideCache = new WeakMap<ReadonlyMap<string, string>, ReadonlyMap<string, readonly string[]>>();

/** `foldedAway` the other way round: by collapsed Boundary, everything it is drawn in place of. */
export function foldedInside(nodes: readonly DraftNode[]): ReadonlyMap<string, readonly string[]> {
  const away = foldedAway(nodes);
  let inside = insideCache.get(away);
  if (!inside) {
    const found = new Map<string, string[]>();
    for (const [id, card] of away) {
      const members = found.get(card);
      if (members) members.push(id);
      else found.set(card, [id]);
    }
    insideCache.set(away, (inside = found));
  }
  return inside;
}

/** The shape drawn for `id`: itself, or the collapsed Boundary it is in. */
export function drawnFor(nodes: readonly DraftNode[], id: string): string {
  return foldedAway(nodes).get(id) ?? id;
}

const shownCache = new WeakMap<readonly DraftNode[], readonly DraftNode[]>();
const cardCache = new WeakMap<DraftNode, FoldedCard>();

/** The shapes that are drawn. What is in the way of a shape or a line is asked of these. */
export function shownNodes(nodes: readonly DraftNode[]): readonly DraftNode[] {
  const known = shownCache.get(nodes);
  if (known) return known;
  const away = foldedAway(nodes);
  const shown = nodes.some(isFolded) ? nodes.filter((node) => !away.has(node.id)).map((node) => cardOf(node, nodes)) : nodes;
  shownCache.set(nodes, shown);
  return shown;
}

const lookupCache = new WeakMap<readonly DraftNode[], ReadonlyMap<string, DraftNode>>();

/**
 * The shape drawn for each there is, by id: itself, or the card of the collapsed Boundary it is in. What
 * frames a step, travels to a shape or comes back out of one asks this where its shapes are.
 */
export function drawnLookup(nodes: readonly DraftNode[]): ReadonlyMap<string, DraftNode> {
  const known = lookupCache.get(nodes);
  if (known) return known;
  const lookup = new Map(shownNodes(nodes).map((node) => [node.id, node]));
  for (const [id, card] of foldedAway(nodes)) lookup.set(id, lookup.get(card)!);
  lookupCache.set(nodes, lookup);
  return lookup;
}

/** A collapsed Boundary is told as the most told of what is in it: `tierOf` asked of it and of all it holds. */
export function tierDrawn(nodes: readonly DraftNode[], id: string, tierOf: (id: string) => ExplainTier): ExplainTier {
  const own = tierOf(id);
  const inside = own === 'active' ? undefined : foldedInside(nodes).get(id);
  if (!inside) return own;
  const tiers = inside.map(tierOf);
  return tiers.includes('active') ? 'active' : own === 'shown' || tiers.includes('shown') ? 'shown' : own;
}

/** `node` with the words for what it holds, or as it is while it is open. */
export function cardOf(node: DraftNode, nodes: readonly DraftNode[]): FoldedCard {
  if (!isFolded(node)) return node;
  const holds = holdsInWords(nodes, node.id);
  const known = cardCache.get(node);
  if (known && known.holds === holds) return known;
  const card = { ...node, holds };
  cardCache.set(node, card);
  return card;
}

/* ------------------------------------------------------------------- words --- */

const BOUNDARY_WORDS: Partial<Record<NonNullable<DraftNode['boundaryPreset']>, string>> = {
  group: 'group',
  system: 'system',
  domain: 'domain',
  network: 'network',
  zone: 'zone',
  subnet: 'subnet',
  'public-subnet': 'subnet',
  'private-subnet': 'subnet',
  cluster: 'cluster',
  deployment: 'deployment',
};

/** What one of these is called when it is counted, or nothing for what only says something about others. */
function counted(node: DraftNode, byId: ReadonlyMap<string, DraftNode>): string | undefined {
  switch (node.type) {
    case 'group':
      return BOUNDARY_WORDS[node.boundaryPreset ?? 'boundary'] ?? 'boundary';
    case 'queue':
      return queueWord(node, byId);
    case 'service':
      return pipelineEnd(node) ? 'connector' : 'service';
    case 'database':
      return node.databaseKind === 'cache' ? 'cache' : 'data store';
    case 'actor':
    case 'component':
    case 'artifact':
    case 'sequence':
      return node.type;
    default:
      return undefined;
  }
}

const many = (word: string, count: number): string => `${count} ${count === 1 ? word : word === 'boundary' ? 'boundaries' : `${word}s`}`;

/** How many kinds a count names before the rest are only a number. */
const KINDS_NAMED = 3;

/** "5 topics · 1 queue": Boundaries first, then what there is most of. Empty for nothing that counts. */
export function countInWords(nodes: readonly DraftNode[], byId: ReadonlyMap<string, DraftNode>): string {
  const counts = new Map<string, { count: number; floor: boolean }>();
  for (const node of nodes) {
    const word = counted(node, byId);
    if (!word) continue;
    const entry = counts.get(word);
    if (entry) entry.count += 1;
    else counts.set(word, { count: 1, floor: node.type === 'group' });
  }
  const kinds = [...counts].sort(([, a], [, b]) => Number(b.floor) - Number(a.floor) || b.count - a.count);
  const named = kinds.slice(0, KINDS_NAMED).map(([word, { count }]) => many(word, count));
  const rest = kinds.slice(KINDS_NAMED).reduce((sum, [, { count }]) => sum + count, 0);
  return [...named, ...(rest > 0 ? [`${rest} more`] : [])].join(' · ');
}

/** What a collapsed Boundary says it holds: everything in it, at any depth. */
export function holdsInWords(nodes: readonly DraftNode[], id: string): string {
  const children = new Map<string, DraftNode[]>();
  for (const node of nodes) {
    if (!node.parentId || node.id === id) continue;
    const beside = children.get(node.parentId);
    if (beside) beside.push(node);
    else children.set(node.parentId, [node]);
  }
  const held = [...(children.get(id) ?? [])];
  const seen = new Set(held);
  for (let i = 0; i < held.length; i += 1) {
    for (const child of children.get(held[i]!.id) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      held.push(child);
    }
  }
  return countInWords(held, new Map(nodes.map((node) => [node.id, node]))) || (held.length > 0 ? `${held.length} inside` : 'Nothing in it');
}

/** A Junction has no name of its own to say. */
const nameOf = (node: DraftNode): string => (node.type === 'ellipse' ? '' : displayNameFor(node).split('\n')[0]!.trim());

/* ------------------------------------------------------------------- lines --- */

const movedCache = new WeakMap<DraftEdge, DraftEdge>();

/**
 * `edge` with its ends where they are drawn. Where a line bends, which side it leaves by and where its words
 * sit were chosen for the shape inside, so a line that now ends at the card is routed afresh. Opened again,
 * the connector is as it was: this is only ever drawn.
 */
function endingAtCards(edge: DraftEdge, away: ReadonlyMap<string, string>): DraftEdge {
  const source = away.get(edge.source) ?? edge.source;
  const target = away.get(edge.target) ?? edge.target;
  if (source === edge.source && target === edge.target) return edge;
  const known = movedCache.get(edge);
  if (known && known.source === source && known.target === target) return known;
  const { waypoints: _bends, captionAt: _at, routeMode: _mode, sourceAnchor, targetAnchor, ...rest } = edge;
  const moved: DraftEdge = {
    ...rest,
    source,
    target,
    ...(sourceAnchor && source === edge.source ? { sourceAnchor } : {}),
    ...(targetAnchor && target === edge.target ? { targetAnchor } : {}),
  };
  movedCache.set(edge, moved);
  return moved;
}

const seenCache = new WeakMap<DraftDocument, DraftDocument>();

/**
 * The view with its collapsed Boundaries closed: what is inside is gone, and every connector is still there
 * under its own id, ending at the card. What frames, lays out or picks shapes by what a connector joins asks
 * this, so a step told inside a collapsed cluster frames the cluster. A connector between two things in one
 * card starts and ends at it, and is never drawn (`drawnEdges`).
 */
export function seenDocument(doc: DraftDocument): DraftDocument {
  const nodes = shownNodes(doc.nodes);
  if (nodes === doc.nodes) return doc;
  const known = seenCache.get(doc);
  if (known) return known;
  const away = foldedAway(doc.nodes);
  const seen = { ...doc, nodes: nodes as DraftNode[], edges: doc.edges.map((edge) => endingAtCards(edge, away)) };
  seenCache.set(doc, seen);
  return seen;
}

/** The parts of a connector its line is drawn from. Two that agree on all of them would be drawn alike. */
const LOOKS = ['source', 'target', 'directed', 'routing', 'accent', 'semantic', 'hasResponse', 'kind', 'async', 'proposed', 'replicationMode', 'delivery', 'deliveryAttempts'] as const satisfies readonly (keyof DraftEdge)[];

/** What only this connector's line can say, or lead to: it stays a line of its own. */
const standsAlone = (edge: DraftEdge): boolean =>
  Boolean(edge.condition || edge.cadence || edge.response || edge.attachments?.length || edge.compensationFor || edge.portal);

const NONE: ReadonlySet<string> = new Set();

interface Lines {
  /** The lines with nothing picked. */
  usual: readonly DraftEdge[];
  /** By connector: the ones its line is shared with, itself among them. Only those that share one. */
  shared: ReadonlyMap<string, readonly DraftEdge[]>;
  /** The lines as they were last asked for with something picked: one selection is asked about at a time. */
  picked?: { key: string; lines: readonly DraftEdge[] };
}

const linesCache = new WeakMap<readonly DraftNode[], WeakMap<readonly DraftEdge[], WeakMap<ReadonlySet<string>, Lines>>>();

/**
 * The lines drawn for `edges`.
 *
 * Connectors that run between the same two ends and look the same are one line. `apart` are connectors that
 * each keep their own all the same: the steps of the flow on screen, told one by one. And a line several
 * share is `picked`'s when any of them is selected, and says only those: what Delete would take is what is
 * named.
 */
export function drawnEdges(nodes: readonly DraftNode[], edges: readonly DraftEdge[], picked: readonly string[] = [], apart: ReadonlySet<string> = NONE): readonly DraftEdge[] {
  const away = foldedAway(nodes);
  if (away.size === 0) return edges;
  let byEdges = linesCache.get(nodes);
  if (!byEdges) linesCache.set(nodes, (byEdges = new WeakMap()));
  let byApart = byEdges.get(edges);
  if (!byApart) byEdges.set(edges, (byApart = new WeakMap()));
  let lines = byApart.get(apart);
  if (!lines) byApart.set(apart, (lines = linesFor(nodes, edges, away, apart)));

  const { usual, shared } = lines;
  const leads = picked.filter((id) => shared.has(id));
  if (leads.length === 0) return usual;
  const key = leads.join('|');
  if (lines.picked?.key === key) return lines.picked.lines;
  const wanted = new Set(leads);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const result = usual.map((line) => {
    const together = shared.get(line.id) ?? [];
    const said = together.filter((edge) => wanted.has(edge.id));
    return said.length > 0 ? lineFor(said[0]!, [...said, ...together.filter((edge) => !wanted.has(edge.id))], said, away, byId) : line;
  });
  lines.picked = { key, lines: result };
  return result;
}

function linesFor(nodes: readonly DraftNode[], edges: readonly DraftEdge[], away: ReadonlyMap<string, string>, apart: ReadonlySet<string>): Lines {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  // A connector something is put back for is what its recovery is drawn beside.
  const recovered = new Set(edges.flatMap((edge) => edge.compensationFor ?? []));
  const order: (DraftEdge | DraftEdge[])[] = [];
  const groups = new Map<string, DraftEdge[]>();
  for (const edge of edges) {
    const moved = endingAtCards(edge, away);
    if (moved === edge) {
      order.push(edge);
      continue;
    }
    // Both ends in one card: nothing of it is outside to be drawn.
    if (moved.source === moved.target) continue;
    // A connector to something that is only proposed is drawn as proposed itself.
    const proposed = [edge.source, edge.target].some((id) => byId.get(id)?.proposed);
    const key = apart.has(edge.id) || standsAlone(edge) || recovered.has(edge.id) ? edge.id : JSON.stringify([proposed, ...LOOKS.map((field) => moved[field] ?? null)]);
    const group = groups.get(key);
    if (group) group.push(edge);
    else {
      const first = [edge];
      groups.set(key, first);
      order.push(first);
    }
  }
  const shared = new Map<string, readonly DraftEdge[]>();
  const usual = order.map((entry) => {
    if (!Array.isArray(entry)) return entry;
    if (entry.length > 1) for (const edge of entry) shared.set(edge.id, entry);
    return lineFor(entry[0]!, entry, entry, away, byId);
  });
  return { usual, shared };
}

const lineCache = new WeakMap<DraftEdge, DrawnEdge>();

/** The line for `edge`, standing for `together`, with the words of `said`. */
function lineFor(edge: DraftEdge, together: readonly DraftEdge[], said: readonly DraftEdge[], away: ReadonlyMap<string, string>, byId: ReadonlyMap<string, DraftNode>): DrawnEdge {
  const moved = endingAtCards(edge, away);
  // A recovery's words are its name over its operation, laid out as a pair with no place for more.
  if (edge.compensationFor) return moved;
  const { says, short } = saysOf(said, away, byId);
  const known = lineCache.get(edge);
  if (known?.behind && known.source === moved.source && known.target === moved.target && known.behind.says === says && known.behind.ids.length === together.length && known.behind.ids.every((id, index) => id === together[index]!.id)) return known;
  const { label, ...rest } = moved;
  const own = commonLabel(said);
  const line: DrawnEdge = { ...rest, ...(own ? { label: says } : {}), behind: { ids: together.map((each) => each.id), says, ...(short ? { short } : {}), source: away.has(edge.source), target: away.has(edge.target) } };
  lineCache.set(edge, line);
  return line;
}

/** What one connector of a view says at the cards it is drawn to: "publishes to orders.placed". */
export function saidAtCard(nodes: readonly DraftNode[], edge: DraftEdge): string {
  return saysOf([edge], foldedAway(nodes), new Map(nodes.map((node) => [node.id, node]))).says;
}

/** The words somebody typed on these connectors, when they typed the same on every one. */
function commonLabel(edges: readonly DraftEdge[]): string {
  const label = edges[0]?.label?.trim() ?? '';
  return edges.every((edge) => (edge.label?.trim() ?? '') === label) ? label : '';
}

/** Two names fit beside a caption while they are no longer than this together. */
const NAMES_AT_MOST = 36;

/** What a line says: what its connectors mean, and the names of what they lead to in the card. `short` is that
 *  with a pair counted instead of named, for a line with no room for both names. */
function saysOf(said: readonly DraftEdge[], away: ReadonlyMap<string, string>, byId: ReadonlyMap<string, DraftNode>): { says: string; short?: string } {
  const edge = said[0]!;
  const [source, target] = [byId.get(edge.source), byId.get(edge.target)];
  const inside = (end: 'source' | 'target', named = 2): string => {
    if (!away.has(edge[end])) return '';
    const shapes = [...new Set(said.map((each) => each[end]))].map((id) => byId.get(id)).filter((node): node is DraftNode => node !== undefined);
    const names = shapes.map(nameOf).filter(Boolean).join(', ');
    if (shapes.length <= 1 || (shapes.length <= named && names.length <= NAMES_AT_MOST)) return names;
    return countInWords(shapes, byId).replaceAll(' · ', ', ') || `${shapes.length} shapes`;
  };
  const own = commonLabel(said);
  if (own) return { says: [own, [inside('source'), inside('target')].filter(Boolean).join(' → ')].filter(Boolean).join(' · ') };
  // Labels that differ are each connector's own, and one line cannot say them all.
  const { label: _label, ...unlabelled } = edge;
  const means = effectiveConnectorText(unlabelled, { source: source && categoryOf(source), target: target && categoryOf(target) }) ?? '';
  const several = away.has(edge.source) && new Set(said.map((each) => each.source)).size > 1;
  const saying = (named: number) => [inside('source', named), several ? severally(means) : means, inside('target', named)].filter(Boolean).join(' ');
  const [says, short] = [saying(2), saying(1)];
  return short === says ? { says } : { says, short };
}

const NO_FLOW = {};
const apartCache = new WeakMap<readonly OpenPoint[], WeakMap<object, ReadonlySet<string>>>();

/**
 * The connectors that keep a line of their own at a card: the steps of `flow`, told one by one with a number
 * each, and those something is still open about, whose mark is about that one.
 */
export function keptApart(doc: Pick<DraftDocument, 'openPoints'>, flow: DraftFlow | undefined): ReadonlySet<string> {
  let byFlow = apartCache.get(doc.openPoints);
  if (!byFlow) apartCache.set(doc.openPoints, (byFlow = new WeakMap()));
  const known = byFlow.get(flow ?? NO_FLOW);
  if (known) return known;
  const ids = new Set<string>();
  for (const step of flow?.steps ?? []) for (const id of [step.edgeId, ...(step.extraEdgeIds ?? [])]) if (id) ids.add(id);
  for (const key of unresolvedIndex(doc.openPoints).keys()) if (key.startsWith('edge:')) ids.add(key.slice('edge:'.length));
  // None at all is the same none every time, so what was planned with nothing apart is found again.
  const kept = ids.size === 0 ? NONE : ids;
  byFlow.set(flow ?? NO_FLOW, kept);
  return kept;
}

/**
 * Where what is said of `target` is drawn: on it, or on the card of the collapsed Boundary that holds it. A
 * connector (`edge`) that leaves the card is still a line to be marked; one that runs inside it is not.
 */
export function targetDrawn<T extends { kind: 'node' | 'edge'; id: string }>(nodes: readonly DraftNode[], target: T, edge?: DraftEdge): T {
  const away = foldedAway(nodes);
  if (away.size === 0) return target;
  const source = away.get(edge?.source ?? '');
  const card = target.kind === 'node' ? away.get(target.id) : source !== undefined && source === away.get(edge!.target) ? source : undefined;
  return card === undefined ? target : { ...target, kind: 'node', id: card };
}

const pointsCache = new WeakMap<readonly OpenPoint[], { nodes: readonly DraftNode[]; edges: readonly DraftEdge[]; points: readonly OpenPoint[] }>();

/** The open points where they are drawn: one about something inside a collapsed Boundary is on its card. */
export function openPointsDrawn(doc: Pick<DraftDocument, 'nodes' | 'edges' | 'openPoints'>): readonly OpenPoint[] {
  if (foldedAway(doc.nodes).size === 0) return doc.openPoints;
  const known = pointsCache.get(doc.openPoints);
  if (known && known.nodes === doc.nodes && known.edges === doc.edges) return known.points;
  const edges = new Map(doc.edges.map((edge) => [edge.id, edge]));
  const points = doc.openPoints.map((point) => {
    const targets = point.targets.map((target) => targetDrawn(doc.nodes, target, target.kind === 'edge' ? edges.get(target.id) : undefined));
    if (targets.every((target, index) => target === point.targets[index])) return point;
    return { ...point, targets: targets.filter((target, index) => targets.findIndex((each) => each.kind === target.kind && each.id === target.id) === index) };
  });
  pointsCache.set(doc.openPoints, { nodes: doc.nodes, edges: doc.edges, points });
  return points;
}

/** `view` as it would be drawn: a preview is of a diagram nobody has taken yet, with nothing picked in it. */
export function asSeen<T extends { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] }>(view: T): T {
  const nodes = shownNodes(view.nodes);
  return nodes === view.nodes ? view : { ...view, nodes, edges: drawnEdges(view.nodes, view.edges) };
}

/**
 * What is picked, by what there is to see: something inside a collapsed Boundary is picked as its card, however
 * it was asked for (by name, in the Outline, by undo). Delete and the arrow keys never act on what nobody sees.
 */
export function pickedAsDrawn<T extends { nodes: string[]; edges: string[] }>(doc: Pick<DraftDocument, 'nodes' | 'edges'>, picked: T): T {
  const away = foldedAway(doc.nodes);
  if (away.size === 0) return picked;
  const within = new Map<string, string>();
  if (picked.edges.length > 0) {
    const wanted = new Set(picked.edges);
    for (const edge of doc.edges) {
      const card = wanted.has(edge.id) ? away.get(edge.source) ?? away.get(edge.target) : undefined;
      if (card !== undefined && drawnFor(doc.nodes, edge.source) === card && drawnFor(doc.nodes, edge.target) === card) within.set(edge.id, card);
    }
  }
  if (within.size === 0 && !picked.nodes.some((id) => away.has(id))) return picked;
  return {
    ...picked,
    nodes: [...new Set([...picked.nodes.map((id) => away.get(id) ?? id), ...within.values()])],
    edges: picked.edges.filter((id) => !within.has(id)),
  };
}

/** What a line at a card stands for and says, or nothing for a connector drawn as it is. */
export function behindOf(edge: DraftEdge): DrawnEdge['behind'] {
  return (edge as DrawnEdge).behind;
}

/** The connectors a drawn line stands for: more than one only where a collapsed Boundary put them together. */
export function edgesBehind(edge: DraftEdge): readonly string[] {
  return behindOf(edge)?.ids ?? [edge.id];
}
