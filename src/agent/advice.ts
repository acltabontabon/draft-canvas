/**
 * What an agent could change in its *request* to get a clearer diagram — the part of legibility the
 * layout can't fix on its own, because it is in what was asked for. Each piece of advice names the
 * ids involved and, where there is one, the `update_diagram` op that would act on it, so the agent can
 * apply it in the same turn instead of guessing.
 *
 * Pure: it reads the checked request and the arrangement's legibility, and imports nothing that
 * touches the page, so it runs on the agent worker with the rest of `compose`.
 */

import { samePath } from '../depth/tree';
import { count } from '../lib/plural';
import { sha256Hex } from '../lib/sha256';
import { productNamedIn } from '../nodes/technology';
import type { Legibility } from './legibility';
import type { RelationshipSpec, RoomSpec } from './input';
import type { UpdateMetrics } from './metrics';
import type { QualityIssue } from './quality';

/** More elements than this in one view read as a wall; the next C4 level is where the rest go. */
export const CROWDED_VIEW = 15;
/** A boundary holding more than this is a view of its own waiting to happen. */
export const CROWDED_BOUNDARY = 8;
/** Past this many crossings, the request's reading order is worth a second look. */
const MANY_CROSSINGS = 6;

const quote = (ids: readonly string[], max = 4) => ids.slice(0, max).map((id) => `"${id}"`).join(', ') + (ids.length > max ? `, …` : '');

/**
 * Technologies that will show the neutral mark but name a known product first: the logo shows for one
 * product, as it is called, with an optional version ("Spring Boot 3"); the rest belongs in the
 * description. Each with the update that fixes it. At most three, the rest counted.
 */
export function technologyAdvice(elements: readonly { id: string; technology?: string }[]): string[] {
  const fixes = elements.flatMap((e) => {
    const product = productNamedIn(e.technology);
    return product ? [{ id: e.id, technology: e.technology!, product }] : [];
  });
  if (fixes.length === 0) return [];
  const shown = fixes.slice(0, 3).map((f) => `"${f.id}" ("${f.technology}" → ${JSON.stringify({ op: 'update', id: f.id, set: { technology: f.product } })})`);
  return [
    `Technology shows its logo only as one product's own name, optionally with a version ("Spring Boot 3", "PostgreSQL 16"); qualifiers go in description. These show a plain mark: ${shown.join(', ')}${fixes.length > 3 ? `, and ${fixes.length - 3} more` : ''}.`,
  ];
}

/** What a plain service's name says it is: a kind of service, which an update can make it… */
const SERVICE_KINDS: readonly [RegExp, string][] = [
  [/\b(api )?gateway$|\bingress$/i, 'gateway'],
  [/\bapi$/i, 'api'],
  [/\b(worker|consumer)$/i, 'worker'],
  [/\b(scheduler|cron( job)?)$/i, 'scheduler'],
  [/\bload balancer$/i, 'load-balancer'],
  [/\b(database proxy|db proxy|rds proxy|(connection )?pooler|connection pool|pgbouncer|proxysql)$/i, 'database-proxy'],
  [/\b(proxy|cdn)$/i, 'proxy'],
  [/\b(firewall|waf)$/i, 'firewall'],
  [/\b(lambda|function)$/i, 'function'],
  [/\b(web ?app|web ?site|web portal|front ?end|spa)$/i, 'web-app'],
  [/\b(mobile|ios|android|iphone) app$/i, 'mobile-app'],
  [/^(the )?internet$/i, 'internet'],
];
/** …or something that is not a service at all, which has to be added again as what it is. */
const OTHER_KINDS: readonly [RegExp, string][] = [
  [/\bcache$/i, 'cache'],
  [/\b(db|database|data ?store)$/i, 'database'],
  [/\b(dead.?letter queue|dlq)$/i, 'dead-letter-queue'],
  [/\bqueue$/i, 'queue'],
  [/\b(topic|event bus)$/i, 'topic'],
  [/\b(stream|event log)$/i, 'stream'],
  [/\b(bucket|object storage|blob storage)$/i, 'object-storage'],
  [/\b(search )?index$/i, 'search-index'],
];

/**
 * Plain services whose own names say they are something more particular.
 *
 * Every kind has its own drawing: an API's ports, a gateway's fan, a worker's belt, a web app's
 * window, a store's cylinder, a queue's tube. They are how a reader tells the parts of an architecture apart before
 * reading a word, and how the layout knows a store hangs off its service. An agent that sends
 * everything as `service` gets a diagram of identical boxes with the differences written inside
 * them. A kind of service is one update away; anything else is a different shape, and an element
 * is not turned into another shape in place, so that one is named with what to add it as.
 */
export function kindAdvice(elements: readonly { id: string; label: string; shape: { type: string; serviceKind?: string } }[]): string[] {
  const plain = elements.filter((e) => e.shape.type === 'service' && (e.shape.serviceKind ?? 'generic') === 'generic');
  const named = (table: readonly [RegExp, string][]) =>
    plain.flatMap((e) => {
      const kind = table.find(([words]) => words.test(e.label.trim()))?.[1];
      return kind ? [{ id: e.id, kind }] : [];
    });
  const out: string[] = [];
  const kinds = named(SERVICE_KINDS);
  if (kinds.length) {
    const shown = kinds.slice(0, 4).map((k) => JSON.stringify({ op: 'update', id: k.id, set: { type: k.kind } }));
    out.push(`${quote(kinds.map((k) => k.id))} ${kinds.length > 1 ? 'are' : 'is'} drawn as ${kinds.length > 1 ? 'plain services' : 'a plain service'} but named for a kind that has its own drawing, which tells the parts apart at a glance: ${shown.join(', ')}${kinds.length > 4 ? `, and ${kinds.length - 4} more` : ''}.`);
  }
  const taken = new Set(kinds.map((k) => k.id));
  const others = named(OTHER_KINDS).filter((k) => !taken.has(k.id));
  if (others.length) {
    out.push(`${others.slice(0, 4).map((k) => `"${k.id}" is named for a ${k.kind} (type "${k.kind}")`).join('; ')}${others.length > 4 ? `; and ${others.length - 4} more` : ''}, but drawn as ${others.length > 1 ? 'plain services' : 'a plain service'}. A service can't be turned into another shape in place: remove ${others.length > 1 ? 'each' : 'it'} and add it again with that type and the same relationships.`);
  }
  return out;
}


/** The longest new id and the longest link: `input.ts`'s `NEW_ID` and `AGENT_LIMITS.linkLength`. */
export const ID_AND_LINK_LENGTH = 64;

/**
 * A relationship id cut to fit the ids and link made from it, the same way every time: a long id
 * whole made `<id>-out` and `via-<id>` longer than a new id or a link may be, so the advice's own ops
 * were refused.
 */
function idBase(id: string): string {
  // The longest base: `-out` and `via-` both take four of the 64 a new id (`NEW_ID`) and a link
  // (`AGENT_LIMITS.linkLength`) may have. Written out: importing `input.ts` here joins the import
  // cycle `tests/layering.test.ts` holds (compile → arrange → advice → input).
  const max = ID_AND_LINK_LENGTH - 4;
  if (id.length <= max) return id;
  const tag = sha256Hex(id).slice(0, 8);
  return `${id.slice(0, max - tag.length - 1)}-${tag}`;
}

/** A connector has to cross this many others before a pair of junctions is worth what it costs. */
const MANY_CROSSED = 3;

/**
 * Connectors a pair of linked junctions would replace: one that goes the long way round the view,
 * or cuts across several others, between two shapes that stand far apart.
 *
 * A linked junction is "continues at A", drawn where the line leaves and again where it arrives.
 * People use it for exactly this, and an agent that does not know it exists draws the line the
 * whole way. Never for a step of a flow: a flow follows drawn connectors, and a junction pair is
 * two of them. The ops are given whole, because the pair is easy to get half right.
 */
export function junctionAdvice(room: Pick<RoomSpec, 'relationships' | 'flows'>, legibility: Pick<Legibility, 'detours' | 'crossed'>): string[] {
  const steps = new Set(room.flows.flatMap((flow) => flow.steps.flatMap((step) => [...(step.relationship ? [step.relationship] : []), ...(step.extraEdgeIds ?? [])])));
  const crossedBy = new Map<string, number>();
  for (const [a, b] of legibility.crossed) for (const id of [a, b]) crossedBy.set(id, (crossedBy.get(id) ?? 0) + 1);
  // One that carries more than that (attachments, evidence, a reply line) is not offered to be taken apart.
  const plain = (r: RelationshipSpec) => !r.attachments && !r.evidence && !r.response && !r.proposed && !r.compensationFor && !r.deliveryAttempts && !r.replicationMode && !r.delivery;
  const far = room.relationships.filter((r) => !steps.has(r.id) && plain(r) && (legibility.detours.includes(r.id) || (crossedBy.get(r.id) ?? 0) >= MANY_CROSSED));
  const [first] = far;
  if (!first) return [];
  const base = idBase(first.id);
  const link = `via-${base}`;
  // What the connector says goes with it: rebuilt with its label alone, a call became whatever the pair of ends implied.
  const { semantic, kind, directed, async, condition, color, lineStyle } = first;
  const says = Object.fromEntries(Object.entries({ label: first.label, semantic, kind, directed, async, condition, color, lineStyle }).filter(([, value]) => value !== undefined));
  const ops = [
    { op: 'remove', ids: [first.id] },
    {
      op: 'add',
      nodes: [{ id: `${base}-out`, type: 'junction', label: 'A', link }, { id: `${base}-in`, type: 'junction', label: 'A', link }],
      relationships: [{ id: `${base}-a`, from: first.from, to: `${base}-out`, ...says }, { id: `${base}-b`, from: `${base}-in`, to: first.to }],
    },
  ];
  return [`${quote(far.map((r) => r.id))} ${far.length > 1 ? 'run' : 'runs'} round or across the rest of the view to join shapes that stand far apart. Where the line itself is not the point, a pair of linked junctions ("continues at A") replaces it: one beside where it leaves, one beside where it arrives. For "${first.id}": ${JSON.stringify(ops)}. Keep the line when it is a step someone will follow.`];
}

export function adviceFor(room: RoomSpec, legibility: Legibility, primaryFlow?: string): string[] {
  const out: string[] = [...technologyAdvice(room.nodes), ...kindAdvice(room.nodes)];
  const byId = new Map(room.nodes.map((n) => [n.id, n]));

  // A boundary of external systems (or people) each called from a different shape: laid out as one
  // block, its members can only line up with one caller between them — the rest reach round.
  for (const group of room.groups) {
    const members = room.nodes.filter((n) => n.group === group.id);
    if (members.length < 2 || room.groups.some((g) => g.parent === group.id)) continue;
    const outside = members.every((n) => n.shape.serviceKind === 'external' || n.shape.type === 'actor');
    if (!outside) continue;
    const inside = (id: string) => byId.get(id)?.group === group.id;
    const crossing = room.relationships.filter((r) => inside(r.from) !== inside(r.to));
    const callers = new Set(crossing.map((r) => (inside(r.from) ? r.to : r.from)));
    // Only when it shows: the layout lines such a column up with its callers where it can. It shows
    // as one of the boundary's own connectors going the long way round or crossing another, or as any
    // connector cutting through the boundary (the column sits in the way of what runs between its callers).
    const troubled = new Set([...legibility.detours, ...legibility.throughBoundaries]);
    // Or as one of them crossing another connector on its way to a caller across the view.
    for (const [a, b] of legibility.crossed) troubled.add(a).add(b);
    if (callers.size < 2 || !(crossing.some((r) => troubled.has(r.id)) || legibility.crossedBoundaries.includes(group.id))) continue;
    const ops = members.map((m) => ({ op: 'update', id: m.id, set: { group: null } }));
    out.push(
      `Boundary "${group.id}" only gathers external systems that ${callers.size} different elements call, so it is placed as one block and most of its connectors reach around it. Unless it is a real boundary, ungroup its members so each sits beside its caller: ${JSON.stringify([...ops, { op: 'remove', ids: [group.id] }, { op: 'arrange' }])}.`,
    );
  }

  // Too much in one view: the next C4 level down is where detail goes, inside the element it details.
  const elements = room.nodes.length;
  const boundaries = room.groups
    .map((g) => ({ id: g.id, count: room.nodes.filter((n) => n.group === g.id).length }))
    .filter((g) => g.count > CROWDED_BOUNDARY)
    .sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1));
  if (boundaries.length) {
    const [biggest] = boundaries;
    out.push(
      `Boundary "${biggest!.id}" holds ${biggest!.count} elements. Consider drawing its detail one C4 level down instead: keep one element for it here and move the rest into that element's "inside" view.`,
    );
  } else if (elements > CROWDED_VIEW) {
    // A nested boundary (a domain inside the system) is the natural thing to move down a level.
    const nested = room.groups
      .filter((g) => g.parent)
      .map((g) => ({ id: g.id, count: room.nodes.filter((n) => n.group === g.id).length }))
      .filter((g) => g.count >= 3)
      .sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1))[0];
    out.push(
      nested
        ? `${elements} elements in one view is a lot to read. Consider drawing boundary "${nested.id}" (${nested.count} elements) one C4 level down: keep its main element here and move the rest into that element's "inside" view.`
        : `${elements} elements in one view is a lot to read. Consider moving an element's internals into its "inside" view (the next C4 level) and keeping only that element here.`,
    );
  }

  // A note that says nothing about where it belongs lands after the diagram, far from what it means.
  const loose = room.notes.filter((n) => !n.near && !n.group && !n.attachTo).map((n) => n.id);
  if (loose.length) {
    out.push(`Note(s) ${quote(loose)} have no "about", so they were placed after the diagram. Give each the element, boundary or relationship it describes, e.g. {op:"update", id:"${loose[0]}", set:{about:"<element id>"}}.`);
  }

  // Lines everywhere: the request's order and main path are what the layout reads first. Not "try
  // another direction": the layout compares both itself, and an agent told to try one went on to
  // try every direction, spacing and hand placement in turn without the count moving.
  if (legibility.crossings >= MANY_CROSSINGS || legibility.detours.length >= 2 || legibility.throughBoundaries.length >= 3) {
    const hint = primaryFlow
      ? 'the main path is already drawn straight, so look at the connectors named: one that only restates another (a caller reaching past an orchestrator to what the orchestrator already calls) can go, and a cluster of them is often one element\'s internals that belong in its "inside" view'
      : 'name the main path as a flow and pass it as layout.primaryFlow (or {op:"arrange", primaryFlow:"<flow id>"}) so it is drawn straight, and list elements in reading order, entry point first';
    const where = [...legibility.detours, ...legibility.throughBoundaries];
    const pairs = legibility.crossed.slice(0, 3).map(([a, b]) => `"${a}" × "${b}"`);
    out.push(
      `The arrangement has ${count(legibility.crossings, 'crossing')}${pairs.length ? ` (${pairs.join(', ')}${legibility.crossed.length > 3 ? ', …' : ''})` : ''}${where.length ? `, and ${new Set(where).size === 1 ? 'connector' : 'connectors'} ${quote([...new Set(where)])} run around or through other parts` : ''}. Automatic routing could not remove these without worsening the drawing; a direction left out is chosen by comparing both. To help: ${hint}.`,
    );
  }
  out.push(...junctionAdvice(room, legibility));
  return out;
}

/**
 * What an edit's own connectors could change to read better, for an update receipt — each with the
 * op that does it, so the agent can apply it in the same turn. Only connectors the edit touched, or
 * that run to a shape it touched: an edit is not told to fix what it never went near.
 */
export function routingAdvice(view: { edges: readonly { id: string; source: string; target: string; sourceAnchor?: unknown; targetAnchor?: unknown }[] }, l: Legibility, touched: ReadonlySet<string>, helps: (op: Record<string, unknown>) => boolean = () => true): string[] {
  const byId = new Map(view.edges.map((e) => [e.id, e]));
  const mine = (id: string) => {
    const edge = byId.get(id);
    return Boolean(edge && (touched.has(id) || touched.has(edge.source) || touched.has(edge.target)));
  };
  const out: string[] = [];
  for (const id of l.unresolved.filter(mine).slice(0, 3)) {
    const edge = byId.get(id)!;
    const pinned = [edge.sourceAnchor ? 'from' : null, edge.targetAnchor ? 'to' : null].filter(Boolean) as string[];
    out.push(pinned.length
      ? `Relationship "${id}" can't be drawn clear of the shapes from its pinned ${pinned.join(' and ')} end${pinned.length > 1 ? 's' : ''}; let ${pinned.length > 1 ? 'them' : 'it'} attach automatically: ${JSON.stringify({ op: 'update', id, set: { route: Object.fromEntries(pinned.map((end) => [end, 'auto'])) } })}.`
      : `Relationship "${id}" has no clear line between its shapes: move one of them, or ${JSON.stringify({ op: 'arrange', move: false })} to choose its sides again.`);
  }
  // Offered only where it was tried and leaves fewer lines crossing or going round: sent back as they
  // stood, these ops cleared a crossing in one receipt of nineteen, and most came back with the same advice.
  const again = { op: 'arrange', move: false };
  const crossed = l.crossed.filter(([a, b]) => mine(a) || mine(b)).slice(0, 3);
  const detours = l.detours.filter(mine).slice(0, 3);
  const sides = (crossed.length > 0 || detours.length > 0) && helps(again);
  if (crossed.length) {
    const free = { op: 'update', id: crossed[0]![0], set: { route: null } };
    const ops = sides ? `${JSON.stringify(again)} chooses their sides again without moving a shape, with fewer crossings.` : helps(free) ? `${JSON.stringify(free)} lets it attach where it crosses less.` : 'Choosing their sides again does not help: only moving a shape, or an arrange, could.';
    out.push(`${crossed.map(([a, b]) => `"${a}" crosses "${b}"`).join('; ')}. ${ops}`);
  }
  if (detours.length) out.push(`${quote(detours)} ${detours.length > 1 ? 'go' : 'goes'} the long way round${sides ? `: ${JSON.stringify(again)} chooses ${detours.length > 1 ? 'their' : 'its'} sides again` : ''}.`);
  return out;
}

/**
 * Where an edit left what it added, as warnings for its receipt (`metrics.ts`'s `updateMetrics`).
 *
 * An edit never moves what was there, so a new shape goes where there is room, and sometimes the
 * only room is far from the shape it connects to, or on the wrong side of it. Every one of those
 * used to come back as a clean receipt, and an agent told nothing is wrong reports the diagram done.
 * Each warning says what happened in the picture; the receipt carries the arrange that fixes it.
 */
export function changeWarnings(change: UpdateMetrics, disturbed: readonly string[], view: { nodes: readonly { id: string; text?: string }[]; edges: readonly { id: string; source: string; target: string }[] }, direction: 'right' | 'down'): QualityIssue[] {
  const name = (id: string) => `"${view.nodes.find((node) => node.id === id)?.text?.trim() || id}"`;
  const ends = (id: string) => {
    const edge = view.edges.find((one) => one.id === id);
    return edge ? [edge.source, edge.target] : [];
  };
  const reads = direction === 'right' ? 'left to right' : 'top to bottom';
  return [
    ...change.farAdded.map((id): QualityIssue => ({ kind: 'far-added', ids: [id], message: `${name(id)} was set down far from everything it connects to: there was no room nearer.` })),
    ...change.offPath.map((id): QualityIssue => ({ kind: 'off-path', ids: [id], message: `${name(id)} is a step between two shapes that were already there, but stands beside them: there was no room between, so the path doubles back through it.` })),
    ...change.backward.map((id): QualityIssue => ({ kind: 'backward', ids: [id, ...ends(id)], message: `Connector ${id} points back against the way this view reads (${reads}): ${ends(id).map(name).join(' and ')} stand the wrong way round for it.` })),
    ...change.longConnectors.map((id): QualityIssue => ({ kind: 'long-connector', ids: [id, ...ends(id)], message: `Connector ${id} runs far longer than this view's others, between ${ends(id).map(name).join(' and ')}.` })),
    ...disturbed.map((id): QualityIssue => ({ kind: 'disturbed', ids: [id, ...ends(id)], message: `Connector ${id}, between ${ends(id).map(name).join(' and ')}, was drawn clear before this change and now goes round or across another: something was set down where it ran.` })),
  ];
}

/** What an update's own `arrange` op asked for (`arrangeAsked`), when the request had one. */
export interface ArrangeAsked {
  primaryFlow?: string;
  direction?: string;
  scoped: boolean;
  /** The arrange the refusal suggests instead (`details.suggestedOp`), when there is one. */
  suggestedOp?: Record<string, unknown>;
}

/** The first `arrange` op among `ops`, as far as a refusal needs to know it. */
export function arrangeAsked(ops: unknown): ArrangeAsked | undefined {
  if (!Array.isArray(ops)) return undefined;
  const op = ops.find((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object' && (entry as Record<string, unknown>).op === 'arrange');
  if (!op) return undefined;
  return {
    ...(typeof op.primaryFlow === 'string' ? { primaryFlow: op.primaryFlow } : {}),
    ...(typeof op.direction === 'string' ? { direction: op.direction } : {}),
    scoped: op.scope !== undefined,
  };
}

/** One thing an agent can change so a refused request goes through, with what it applies to. */
export interface Recovery {
  action: 'move-inside' | 'arrange' | 'route' | 'shorten-text';
  /** The ids it is about: a boundary's members, connectors, an element. */
  targets: string[];
  /** The inside view it is in, when not the top one. */
  view?: readonly string[];
  /** The boundary whose members move down a level (`move-inside`): it is kept, not removed. */
  boundary?: string;
  /** The op that does it, where one op can: an update's arrange, or a move for an amended create. */
  op?: Record<string, unknown>;
  note: string;
}

/** What `recoveryFor` needs to know of a view: which elements each boundary holds. */
export interface RoomShape {
  elements: readonly { id: string; group?: string }[];
  groups: readonly { id: string; parent?: string }[];
}

/** A create request's room, as `recoveryFor` reads it. */
export const shapeOfSpec = (room: RoomSpec): RoomShape => ({ elements: room.nodes, groups: room.groups });

/** A drawn view, as `recoveryFor` reads it: boundaries are the group shapes, members by `parentId`. */
export function shapeOfView(view: { nodes: readonly { id: string; type: string; parentId?: string }[] }): RoomShape {
  return {
    elements: view.nodes.filter((n) => n.type !== 'group' && n.type !== 'note').map((n) => ({ id: n.id, group: n.parentId })),
    groups: view.nodes.filter((n) => n.type === 'group').map((n) => ({ id: n.id, parent: n.parentId })),
  };
}

/** The boundary to draw one C4 level down when a view is too much to read (as `adviceFor` names it). */
function crowdedBoundary(shape: RoomShape): { id: string; members: string[] } | undefined {
  const members = (id: string) => shape.elements.filter((e) => e.group === id).map((e) => e.id);
  const ranked = (minimum: number, groups: readonly { id: string }[]) =>
    groups.map((g) => ({ id: g.id, members: members(g.id) })).filter((g) => g.members.length >= minimum)
      .sort((a, b) => b.members.length - a.members.length || (a.id < b.id ? -1 : 1))[0];
  return ranked(CROWDED_BOUNDARY + 1, shape.groups)
    ?? (shape.elements.length > CROWDED_VIEW ? ranked(3, shape.groups.filter((g) => g.parent)) ?? ranked(3, shape.groups) : undefined);
}

/**
 * What a refused request can change to go through, from the problems it was refused for: machine-
 * readable, so an agent acts on ids instead of resending the same request (which gives the same
 * answer) or dropping boundaries until something passes. Never "ungroup" or "remove": a layout
 * problem is never fixed by taking out what the diagram means.
 *
 * `arrange`, for an update, gives the op that re-lays out the part a problem is in (`smallestArrange`);
 * a create has nothing to arrange but its request.
 *
 * `home` is the view the request itself changes: a problem with no `view` is there. A problem in the
 * top view (`view: []`) is not the same as one with no view when the request is inside another; both
 * read as `[]` once, so an update inside "orders" had a top-view overlap merged with its own and was
 * told to arrange "orders" for it. `shapeAt` and `arrange` are asked with the view in full.
 */
export function recoveryFor(
  issues: readonly QualityIssue[],
  shapeAt: (view: readonly string[]) => RoomShape | undefined,
  arrange?: (issues: readonly QualityIssue[], view: readonly string[]) => Record<string, unknown> | undefined,
  home: readonly string[] = [],
): Recovery[] {
  const out: Recovery[] = [];
  const views = new Map<string, { view: readonly string[]; issues: QualityIssue[] }>();
  for (const issue of issues) {
    const view = issue.view ?? home;
    const key = JSON.stringify(view);
    const entry = views.get(key) ?? { view, issues: [] };
    entry.issues.push(issue);
    views.set(key, entry);
  }
  for (const { view, issues: here } of views.values()) {
    // Said only where it is not the request's own view: the top view, from inside one, is `view: []`.
    const at = samePath(view, home) ? {} : { view };
    const kinds = new Set(here.map((i) => i.kind));
    const shape = shapeAt(view);
    const crowded = shape ? crowdedBoundary(shape) : undefined;
    if (crowded && (kinds.has('dense-crossings') || here.length > 2)) {
      out.push({
        action: 'move-inside',
        ...at,
        boundary: crowded.id,
        targets: crowded.members,
        // A create has no arrange of its own, and is corrected by amending it (`amend.ts`).
        ...(arrange ? {} : { op: { op: 'moveInside', owner: crowded.id } }),
        note: `Draw boundary "${crowded.id}" one C4 level down: one element stands for it in this view, and its ${crowded.members.length} members move into that element's inside view, where they keep their own boundaries. The boundary's meaning is kept, not removed.${arrange ? '' : ' Connectors that then join the same two ends are drawn once, and a flow told in both views is split: change those in the same ops.'}`,
      });
    } else if (kinds.has('dense-crossings')) {
      const dense = here.find((i) => i.kind === 'dense-crossings')!;
      out.push({ action: 'move-inside', ...at, targets: dense.ids, note: `Too many lines cross in one view: move the internals of the elements these connectors meet into their inside views, keeping one element for each here.` });
    }
    const lines = [...new Set(here.filter((i) => i.kind === 'shared-run' || i.kind === 'through-node').map((i) => i.ids[0]!))];
    if (lines.length) {
      out.push({ action: 'route', ...at, targets: lines.slice(0, 6), note: 'Give one of these connectors its sides with route: {from, to} (on a create, on the relationship; on an update, {op:"update", id, set:{route:{from, to}}}).' });
    }
    const op = arrange?.(here.filter((i) => i.kind !== 'dense-crossings'), view);
    if (op && (kinds.has('overlap') || kinds.has('outside-group') || lines.length)) {
      out.push({ action: 'arrange', ...at, targets: [...new Set(here.flatMap((i) => i.ids))].slice(0, 12), op, note: 'Add this op as the last op of the same request: it lays out again only the part these are in.' });
    }
    const clipped = here.filter((i) => i.kind === 'clipped-text').map((i) => i.ids[0]!);
    if (clipped.length) out.push({ action: 'shorten-text', ...at, targets: clipped.slice(0, 6), note: 'Their name or description does not fit the largest shape drawn for them: shorten it.' });
  }
  return out.slice(0, 6);
}

/** What every refusal for readability adds: the same request gets the same answer. */
export const RETRY_NOTE = 'The same request gives the same layout and the same answer: change what details.recovery names before sending it again.';

/**
 * Words still crowded once the caption repair has run, said as what they are — not a refusal — with
 * what frees them. Not promised to Tidy up: it may not find room either.
 */
export function captionAdvice(left: readonly QualityIssue[]): string[] {
  if (!left.length) return [];
  const ids = [...new Set(left.map((i) => i.ids[0]!))];
  return [`${count(ids.length, 'connector caption')} could not be moved clear (${quote(ids)}): ${ids.length === 1 ? 'it sits' : 'they sit'} on other words, a shape or a boundary's header. A shorter label frees ${ids.length === 1 ? 'it' : 'them'}, or an arrange of the part ${ids.length === 1 ? 'it is' : 'they are'} in.`];
}

/**
 * What a refusal of an unreadable update tells the agent to do. One that already arranged was told to
 * "add {op:"arrange"}" (a real agent asked for an arrange along its main flow, was refused with that, and
 * found the plain arrange that worked only by trying it): say what its arrange held fixed instead.
 */
export function constrainedHint(elsewhere: string | undefined, asked: ArrangeAsked | undefined, noArrange = false): string {
  if (elsewhere) return `Nothing changed. ${elsewhere} Don't create a replacement diagram.`;
  if (noArrange) return "Nothing changed. An arrange does not fix this: change what the message and details.recovery name, or ask the person to unlock what is position-locked. Don't create a replacement diagram.";
  if (!asked) return 'Nothing changed. Existing shapes are only moved by an arrange op: add {op:"arrange"} (for the view, or a scope) to the same request, or shorten long text. Don\'t create a replacement diagram.';
  // Said as the op suggested: it may keep a scope of its own ({group}), and then "without its scope"
  // told the agent the opposite of the op it was handed.
  const suggested = asked.suggestedOp;
  const held = [
    ...(asked.primaryFlow ? [`primaryFlow "${asked.primaryFlow}"`] : []),
    ...(asked.direction ? [`direction "${asked.direction}"`] : []),
    ...(asked.scoped && suggested?.scope === undefined ? ['its scope'] : []),
  ];
  const op = suggested ? ` (details.suggestedOp: ${JSON.stringify(suggested)})` : ' (details.suggestedOp)';
  const instead = held.length ? `arrange again without ${held.join(' or ')}${op}` : 'arrange again with spacing "spacious"';
  return `Nothing changed. The arrange in this request still leaves this: ${instead}, or shorten long text. Don't create a replacement diagram.`;
}
