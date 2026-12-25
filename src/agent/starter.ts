/**
 * A diagram that begins as a starter from the gallery the person has downloaded (`src/gallery/`):
 * the starter's own file — its geometry, connectors, semantics and flows — with ids the agent can
 * predict (`prefix` + the file's own readable ids), then the agent's overrides and extra elements on
 * top. Nothing marks the result as a starter, as when a person adds one from ⌘K.
 *
 * The starter arrives as data (`AgentStarter`), resolved by the page from its cache: this module
 * reads no storage and no network, so it runs on the worker like the rest of a compose.
 */

import { createDocument } from '../document/factory';
import { boundsOf } from '../document/geometry';
import type { Attachment, DraftDocument, DraftEdge, DraftNode } from '../document/types';
import { walkGraphs } from '../depth/tree';
import { assignAnchors } from '../layout/anchors';
import type { DescribeContext } from '../nodes/describe';
import { GUTTER } from './compose';
import { AgentError } from './errors';
import type { CreateSpec, LayoutSpec, RoomSpec } from './input';
import { anchorRectOf, attachNote, captionSizer, connectorFor, edgeLabelSize, flowFromSpec, gapForWords, levelWithRow, lineOf, linkVariants, placeBlock, placeRoom, settleDown, sizeToFit, type PlacedRoom } from './place';
import { repairAnchors } from './route';

/** A gallery starter as the agent sees it: what it is, and its diagram. */
export interface AgentStarter {
  id: string;
  name: string;
  category: string;
  summary: string;
  file: DraftDocument;
}

export function starterFor(id: string, starter: AgentStarter | undefined): AgentStarter {
  if (!starter || starter.id !== id) {
    throw new AgentError('NOT_FOUND', `No starter "${id}" is downloaded in Draft Canvas. Compose the diagram from elements instead, or ask the person to load starters (Starters → Load starters) and try again.`);
  }
  return starter;
}

/** The ids a starter's elements and connectors get under `prefix` — what an agent refers to them by. */
export function starterIds(starter: AgentStarter, prefix: string) {
  const nodes = starter.file.nodes.map((n) => ({ id: `${prefix}${n.id}`, key: n.id, group: n.type === 'group' }));
  const edges = starter.file.edges.map((e) => `${prefix}${e.id}`);
  const flows = starter.file.flows.map((f) => `${prefix}${f.id}`);
  return { nodes, edges, flows };
}

/**
 * The starter's elements and connectors a create left as they were drawn, in every view: what its
 * readability check has no say over. A shape the request renamed or resized is not among them, and
 * nothing the request added is.
 */
export function starterKeptIds(starter: AgentStarter, prefix: string, placed: readonly DraftNode[]): Set<string> {
  const kept = new Set<string>();
  const now = new Map(placed.map((node) => [node.id, node]));
  for (const node of starter.file.nodes) {
    const drawn = now.get(`${prefix}${node.id}`);
    if (drawn && drawn.text === node.text && drawn.width === node.width && drawn.height === node.height) kept.add(drawn.id);
  }
  for (const edge of starter.file.edges) kept.add(`${prefix}${edge.id}`);
  const inside = (nodes: readonly DraftNode[]) => {
    for (const node of nodes) {
      if (!node.inside) continue;
      for (const inner of node.inside.nodes) kept.add(`${prefix}${inner.id}`);
      for (const edge of node.inside.edges) kept.add(`${prefix}${edge.id}`);
      inside(node.inside.nodes);
    }
  };
  inside(starter.file.nodes);
  return kept;
}

/**
 * Every id a starter's file holds, in every view, under `prefix`: what a request's own ids must not
 * be. Its inside views and attached notes have ids of their own (`c.web` inside an API, the
 * convention the skill teaches), and one reused by the request was refused only by the last check
 * before writing, as INTERNAL "would be altered on its next open", naming neither the id nor the fix.
 */
export function starterTaken(starter: AgentStarter, prefix: string): string[] {
  const ids: string[] = [];
  walkGraphs(starter.file, (graph) => {
    for (const host of [...graph.nodes, ...graph.edges]) {
      ids.push(`${prefix}${host.id}`);
      for (const attachment of host.attachments ?? []) ids.push(`${prefix}${attachment.id}`);
    }
    for (const flow of graph.flows) ids.push(`${prefix}${flow.id}`);
  });
  return ids;
}

type Room = Pick<DraftDocument, 'nodes' | 'edges' | 'flows'>;

/** The starter's diagram with every id under `prefix`, in every view, its top-left corner at the origin. */
function prefixed(file: DraftDocument, prefix: string): Room {
  const bounds = boundsOf(file.nodes);
  return prefixedRoom(file, (value) => `${prefix}${value}`, bounds ? -bounds.x : 0, bounds ? -bounds.y : 0);
}

/** One room under the prefix (`id`), moved by `dx`, `dy`; the rooms inside it keep their own coordinates. */
function prefixedRoom(room: Room, id: (value: string) => string, dx = 0, dy = 0): Room {
  const attachments = (list: readonly Attachment[] | undefined) => (list ? { attachments: list.map((attachment) => ({ ...attachment, id: id(attachment.id) })) } : {});
  const nodes = room.nodes.map((node): DraftNode => ({
    ...node,
    id: id(node.id),
    x: node.x + dx,
    y: node.y + dy,
    ...(node.parentId ? { parentId: id(node.parentId) } : {}),
    ...attachments(node.attachments),
    ...(node.inside ? { inside: { ...node.inside, ...prefixedRoom(node.inside, id) } } : {}),
    // A participant that stands for a shape names it by its id, in the same view.
    ...(node.sequence ? { sequence: { ...node.sequence, participants: node.sequence.participants.map((participant) => (participant.ref ? { ...participant, ref: id(participant.ref) } : participant)) } } : {}),
  }));
  const edges = room.edges.map((edge) => {
    const next: DraftEdge = { ...edge, id: id(edge.id), source: id(edge.source), target: id(edge.target), ...attachments(edge.attachments) };
    if (edge.compensationFor) next.compensationFor = id(edge.compensationFor);
    if (edge.waypoints) next.waypoints = edge.waypoints.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    return next;
  });
  const flows = room.flows.map((flow) => ({
    ...flow,
    id: id(flow.id),
    ...(flow.variantOf ? { variantOf: id(flow.variantOf) } : {}),
    steps: flow.steps.map((step) => ({
      ...step,
      id: id(step.id),
      ...(step.edgeId ? { edgeId: id(step.edgeId) } : {}),
      ...(step.extraEdgeIds ? { extraEdgeIds: step.extraEdgeIds.map(id) } : {}),
      ...(step.extraNodeIds ? { extraNodeIds: step.extraNodeIds.map(id) } : {}),
      ...(step.down ? { down: step.down.map(id) } : {}),
    })),
  }));
  return { nodes, edges, flows };
}

export function buildFromStarter(spec: CreateSpec, layout: LayoutSpec, ctx: DescribeContext, insideRooms?: ReadonlyMap<RoomSpec, PlacedRoom>, resolved?: AgentStarter): PlacedRoom {
  const choice = spec.starter;
  if (!choice) throw new AgentError('INTERNAL', 'No starter requested.');
  const starter = starterFor(choice.id, resolved);
  const built = prefixed(starter.file, choice.prefix);
  const advisories: string[] = [];
  // Overrides: the agent's own names and C4 text on the starter's shapes. A shape grows (never
  // shrinks) to show them in full; the quality check refuses the result if that crowds a neighbour.
  const nodes: DraftNode[] = built.nodes.map((node) => {
    const key = node.id.slice(choice.prefix.length);
    const override = Object.hasOwn(choice.overrides, key) ? choice.overrides[key] : undefined;
    if (!override) return node;
    const next: DraftNode = {
      ...node,
      ...(override.label ? { text: override.label, textOrigin: 'explicit' as const } : {}),
      ...(override.description ? { description: override.description } : {}),
      ...(override.technology ? { technology: override.technology } : {}),
    };
    if (next.type === 'group') return next;
    const sized = sizeToFit(next, ctx);
    return { ...sized, width: Math.max(sized.width, node.width), height: Math.max(sized.height, node.height) };
  });
  const unknown = Object.keys(choice.overrides).filter((key) => !starter.file.nodes.some((n) => n.id === key));
  if (unknown.length) {
    throw new AgentError('INVALID_REFERENCE', `No element "${unknown[0]}" in the ${starter.name} starter.`, {
      path: `/starter/overrides/${unknown[0]}`,
      details: { keys: starter.file.nodes.map((n) => n.id) },
    });
  }
  const edges: DraftEdge[] = [...built.edges];

  // Anything the agent adds beside the starter: arranged on its own, then set to the side of it in
  // the reading direction, and connected to the starter's shapes.
  const starterIdSet = new Set(nodes.map((n) => n.id));
  const starterEdgeIds = new Set(edges.map((e) => e.id));
  const extras = spec.nodes;
  // A note attached to one of the starter's own shapes or connectors rides on it; it is not part of
  // the block laid out beside the starter (where its host is nowhere to be found).
  const onStarter = (note: CreateSpec['notes'][number]) => !!note.attachTo && (starterIdSet.has(note.attachTo.id) || starterEdgeIds.has(note.attachTo.id));
  const ownNotes = spec.notes.filter((note) => !onStarter(note));
  if (extras.length || spec.groups.length || ownNotes.length) {
    const own = new Set([...extras.map((n) => n.id)]);
    const inner = spec.relationships.filter((r) => own.has(r.from) && own.has(r.to));
    const room = placeRoom({ ...spec, relationships: inner, flows: [], notes: ownNotes }, layout, ctx, undefined, insideRooms);
    advisories.push(...room.advisories);
    const minX = Math.min(...room.nodes.map((n) => n.x));
    const minY = Math.min(...room.nodes.map((n) => n.y));
    const size = { width: Math.max(...room.nodes.map((n) => n.x + n.width)) - minX, height: Math.max(...room.nodes.map((n) => n.y + n.height)) - minY };
    // Beside the starter shape it connects to most, the way an update places an addition — so a
    // consumer added to a starter's topic sits on the topic's line, not off in a corner.
    const bridging = spec.relationships.filter((r) => own.has(r.from) !== own.has(r.to));
    const weight = new Map<string, number>();
    for (const r of bridging) {
      const outside = own.has(r.from) ? r.to : r.from;
      if (starterIdSet.has(outside)) weight.set(outside, (weight.get(outside) ?? 0) + 1);
    }
    const hostId = [...weight.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];
    const host = hostId ? nodes.find((n) => n.id === hostId) : undefined;
    const lookup = new Map([...nodes, ...room.nodes].map((node) => [node.id, node]));
    const gap = gapForWords(bridging.flatMap((r) => {
      const s = lookup.get(r.from);
      const t = lookup.get(r.to);
      return s && t ? [edgeLabelSize(connectorFor(r, s, t, []), s, t, ctx)] : [];
    }));
    const feedsHost = bridging.filter((r) => r.to === hostId).length > bridging.filter((r) => r.from === hostId).length;
    const touching = bridging.map((r) => (own.has(r.from) ? r.from : r.to)).map((id) => room.nodes.find((n) => n.id === id))[0];
    const meets = touching ? lineOf(touching) : undefined;
    const lead = meets && { x: meets.x - minX, y: meets.y - minY };
    const around = { ...createDocument(), nodes };
    const beside = host ? placeBlock(around, host, size, layout.direction, undefined, gap, feedsHost, [], lead) : undefined;
    const origin = (host && beside && lead ? levelWithRow(around, host, size, layout.direction, beside, lead, undefined) : beside) ?? {
      x: layout.direction === 'right' ? Math.max(...nodes.map((n) => n.x + n.width)) + GUTTER * 2 : 0,
      y: layout.direction === 'right' ? 0 : Math.max(...nodes.map((n) => n.y + n.height)) + GUTTER * 2,
    };
    for (const node of room.nodes) nodes.push({ ...node, x: Math.round(node.x - minX + origin.x), y: Math.round(node.y - minY + origin.y) });
    edges.push(...room.edges);
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const cross = spec.relationships.filter((r) => starterIdSet.has(r.from) || starterIdSet.has(r.to));
  const crossEdges = cross.map((r) => connectorFor(r, byId.get(r.from) as DraftNode, byId.get(r.to) as DraftNode, advisories));
  const rects = new Map(nodes.map((n) => [n.id, anchorRectOf(n)]));
  const anchors = assignAnchors(crossEdges, rects, layout.direction);
  for (const edge of crossEdges) {
    const a = anchors.get(edge.id);
    if (a) Object.assign(edge, a);
  }
  repairAnchors(crossEdges, nodes, captionSizer(nodes, ctx), [...edges, ...crossEdges]);
  edges.push(...crossEdges);
  for (const note of spec.notes.filter(onStarter)) {
    const target = note.attachTo!;
    const at = target.kind === 'node' ? nodes.findIndex((n) => n.id === target.id) : edges.findIndex((e) => e.id === target.id);
    const host = target.kind === 'node' ? { ...nodes[at]! } : { ...edges[at]! };
    attachNote(host, target.kind, note);
    if (target.kind === 'node') nodes[at] = host as DraftNode;
    else edges[at] = host as DraftEdge;
  }

  const flows = linkVariants([...built.flows, ...spec.flows.map((flow) => settleDown(flowFromSpec(flow), nodes, advisories))], spec.flows, advisories);
  return { nodes, edges, flows, ...(spec.level ? { level: spec.level } : {}), advisories };
}
