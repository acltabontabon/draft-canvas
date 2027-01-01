/**
 * From a checked request to real, positioned document elements: native nodes (sized by the renderer's
 * own measurement), native connectors (semantics from the capability matrix, exactly as a hand-drawn
 * one gets them), boundaries sized around what they hold, anchors chosen from the final geometry, and
 * flows over those connectors. Nothing here is special to agents — the output is indistinguishable
 * from a diagram someone drew and arranged by hand.
 */

import { copiesData, handsMessages, standingOfNode } from '../document/standing';
import { dataStoreScale, familyKindOf, isGlyphShape } from '../document/dataStoreGeometry';
import { technologyKindPatch } from '../document/technologyKind';
import { capabilityFor, categoryOf, inferRelationship, isSyncPairing } from '../document/connectorSemantics';
import { createAttachment, createDocument, createEdge, createNode, defaultSizeFor } from '../document/factory';
import { createFlow, setFlowVariantOf } from '../document/flow';
import { DEFAULTS } from '../document/limits';
import type { Attachment, DraftDocument, DraftEdge, DraftFlow, DraftFlowStep, DraftNode, DraftNodeType, Side, ViewLevel } from '../document/types';
import { hasAttachmentRoom } from '../document/operations';
import { anchorBandOf, bandOf, bandPoint, bandSpan, middlePointsOnly } from '../document/queueGeometry';
import { roomOf } from '../depth/tree';
import { mayTakeDown } from '../traffic/outage';
import { layoutGraph, LayoutError, type Direction, type LayoutEdge } from '../layout/layered';
import { assignAnchors, MIN_LABELLED_FAN, type Anchors, type AnchorRect, type TitleSpan } from '../layout/anchors';
import { compatibilityKey } from '../edges/bundles';
import { routedCaption, routedLabel } from '../edges/edgeRoutes';
import { connectorWordsSize } from '../edges/labelLayout';
import { boundaryHeaderTextBox, nameLineCount, naturalArchitectureSize, naturalCodeSize, naturalNoteHeight, naturalTextSize, type DescribeContext, sizingContext } from '../nodes/describe';
import { FONTS } from '../render/text/fonts';
import { getMeasurer } from '../render/text/measure';
import { BAND, BOUNDARY_HEADER, INNER_BAND, BOUNDARY_HEADER_TITLE_ONLY, BOUNDARY_PAD, GUTTER } from './compose';
import { AgentError } from './errors';
import type { AttachmentSpec, FlowSpec, LayoutSpec, NodeSpec, NoteSpec, RelationshipSpec, RoomSpec } from './input';
import { sequenceNode } from './sequences';
import { drawnRoute, repairAnchors, segmentHitsBox } from './route';
import { defaultBoundaryAccent } from '../document/boundaryKinds';
import { GROUP_KINDS, LINE_STYLES } from './vocabulary';
import { applyRoutes } from './placement';
import { applyPlaces } from './placeExplicit';

const SPACING_FACTOR = { compact: 0.8, comfortable: 1, spacious: 1.3 } as const;

export interface PlacedRoom {
  nodes: DraftNode[];
  edges: DraftEdge[];
  flows: DraftFlow[];
  level?: Exclude<ViewLevel, 'none'>;
  /** Non-blocking remarks for the receipt (a semantic the matrix doesn't offer, and so on). */
  advisories: string[];
}

export function measureContext(): DescribeContext {
  // Colour never changes where text goes; the light theme is as good as any for measuring.
  return { ...sizingContext(), measurer: getMeasurer() };
}

/**
 * By shape, the titles of the boundaries around it, where they sit now: a connector reaching a shape's
 * top from outside its boundary keeps its line out of the title's words (`assignAnchors`).
 */
export function titlesOf(nodes: readonly DraftNode[], ctx: DescribeContext): Map<string, TitleSpan[]> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const inside = new Map<string, Set<string>>();
  for (const node of nodes) {
    const seen = new Set<string>();
    for (let at = node.parentId; at && !seen.has(at); at = byId.get(at)?.parentId) {
      seen.add(at);
      if (byId.get(at)?.type !== 'group') continue;
      const members = inside.get(at) ?? new Set<string>();
      members.add(node.id);
      inside.set(at, members);
    }
  }
  const out = new Map<string, TitleSpan[]>();
  for (const [id, members] of inside) {
    const group = byId.get(id)!;
    const box = boundaryHeaderTextBox(group, ctx);
    if (!box) continue;
    const span: TitleSpan = { from: group.x + box.x, to: group.x + box.x + box.width, inside: members };
    for (const member of members) out.set(member, [...(out.get(member) ?? []), span]);
  }
  return out;
}

export function spacingOf(layout: Pick<LayoutSpec, 'spacing'>) {
  const f = SPACING_FACTOR[layout.spacing];
  return {
    layer: Math.round(BAND * f),
    tight: Math.round(INNER_BAND * f),
    sibling: Math.round(GUTTER * 0.75 * f),
    pad: BOUNDARY_PAD,
    component: Math.round(GUTTER * 1.5 * f),
  };
}

function attachmentsOf(specs: AttachmentSpec[] | undefined) {
  return (specs ?? []).map((a) =>
    createAttachment(
      a.kind === 'code'
        ? { type: 'code', code: a.code ?? '', language: a.language ?? 'plaintext', ...naturalCodeSize(a.code ?? '', measureContext()) }
        : { type: 'note', text: a.text ?? '', noteKind: a.noteKind ?? 'note' },
    ),
  );
}

/** A native element for a spec, at its natural size (grown, never shrunk, from the type's default). */
function elementFor(spec: NodeSpec, ctx: DescribeContext, parentId?: string): DraftNode {
  // The technology fixes the kind for an agent's shape as it does for a person's: a "database" that
  // is Redis arrives as a cache. Only from the type's plain kind — "sql" with Redis stays SQL.
  const implied = spec.technology ? technologyKindPatch(spec.shape as DraftNode, spec.technology) : null;
  const shape: NodeSpec['shape'] & Pick<DraftNode, 'kindOrigin'> = implied ? { ...spec.shape, ...implied } : spec.shape;
  const node = createNode({
    id: spec.id,
    type: shape.type,
    x: 0,
    y: 0,
    text: spec.label,
    ...(shape.serviceKind ? { serviceKind: shape.serviceKind } : {}),
    ...(shape.databaseKind ? { databaseKind: shape.databaseKind } : {}),
    ...(shape.queueKind ? { queueKind: shape.queueKind } : {}),
    ...(shape.actorKind ? { actorKind: shape.actorKind } : {}),
    ...(shape.componentKind ? { componentKind: shape.componentKind } : {}),
    ...(shape.artifactKind ? { artifactKind: shape.artifactKind } : {}),
    ...(shape.deliveryRole ? { deliveryRole: shape.deliveryRole } : {}),
    ...(spec.description ? { description: spec.description } : {}),
    ...(spec.technology ? { technology: spec.technology } : {}),
    ...(shape.kindOrigin ? { kindOrigin: shape.kindOrigin } : {}),
    ...(spec.color ? { accent: spec.color } : {}),
    ...(spec.link ? { link: spec.link } : {}),
    ...(parentId ? { parentId } : {}),
  });
  if (spec.evidence?.length) node.evidence = spec.evidence;
  if (spec.replicas && node.type === 'service') node.replicas = spec.replicas;
  if (spec.proposed) node.proposed = true;
  if (spec.owner) node.owner = spec.owner;
  if (spec.links?.length) node.links = spec.links;
  if (spec.classifications) node.classifications = spec.classifications;
  // How it stands among others like it, kept as a load keeps it (`document/standing.ts`).
  Object.assign(node, standingOfNode(spec as unknown as Record<string, unknown>, node));
  const attachments = attachmentsOf(spec.attachments);
  if (attachments.length) node.attachments = attachments;
  return sizeToFit(node, ctx);
}

/** Which field tells two shapes of the same type apart for peer sizing — an API service and a
 *  message queue are both `service`s but read as different rows if grouped together. */
const PEER_SUBKIND_FIELD: Partial<Record<DraftNodeType, keyof DraftNode>> = {
  service: 'serviceKind',
  database: 'databaseKind',
  queue: 'queueKind',
  actor: 'actorKind',
  component: 'componentKind',
  artifact: 'artifactKind',
};

/** The shapes drawn as a glyph with their words beneath it, whose box nobody sees. */
const isGlyphForm = (node: DraftNode) => node.type === 'database' || node.type === 'artifact' || isGlyphShape(node);
/** How far a glyph's scale may move when its box is made a peer's size and still be the same glyph. */
const GLYPH_STEADY = 0.05;

/** How much larger than its group's typical size a shape may be before it is left as its own case
 *  instead of being folded into (or stretching) the shared size — one long description must not
 *  balloon every sibling that happens to share its type. */
const PEER_OUTLIER_FACTOR = 1.5;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/**
 * How far each id sits from a source along `edges`, by longest path — the same idea
 * `layout/layered.ts`'s own rank assignment uses, independently and much more loosely: this is only
 * ever a grouping signal (are two shapes actually side by side, or is one downstream of the other?),
 * never a layout decision, so it skips that module's careful, deterministic cycle-breaking. A cycle
 * here just stops contributing extra depth past the point it's re-entered — fine for "roughly which
 * layer," not fine for laying anything out.
 */
function rankOf(ids: Iterable<string>, edges: readonly { source: string; target: string }[]): Map<string, number> {
  const known = new Set(ids);
  const preds = new Map<string, string[]>();
  for (const id of known) preds.set(id, []);
  for (const e of edges) {
    if (!known.has(e.source) || !known.has(e.target) || e.source === e.target) continue;
    preds.get(e.target)?.push(e.source);
  }
  const rank = new Map<string, number>();
  const visiting = new Set<string>();
  const rankOfId = (id: string): number => {
    const cached = rank.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const p = preds.get(id) ?? [];
    const r = p.length ? Math.max(...p.map((pid) => rankOfId(pid) + 1)) : 0;
    visiting.delete(id);
    rank.set(id, r);
    return r;
  };
  for (const id of known) rankOfId(id);
  return rank;
}

/**
 * Gives peer shapes — same type, same sub-kind, same parent, and (by `rankOf`) roughly the same
 * distance along the graph — one shared size, so a row of actors or external systems reads as a row
 * instead of whatever each one's own content happened to need. The rank check is what keeps a merge
 * point or a hub out of a group of the parallel shapes that feed it: same type and sub-kind isn't
 * enough on its own to make two shapes read as peers when one is structurally downstream of, or
 * central to, the other. Runs after every element already has its own content-fitting size
 * (`sizeToFit`/`grown`), so this only ever grows a box: shrinking one would clip text that already
 * fit. A member far larger than its group's typical size (`PEER_OUTLIER_FACTOR`) is left at its own
 * size and excluded from the shared one, so it can never grow its peers to match it.
 */
export function peerNormalize(elements: Map<string, DraftNode>, edges: readonly DraftEdge[], ctx: DescribeContext): void {
  const rank = rankOf(elements.keys(), edges);
  const groups = new Map<string, DraftNode[]>();
  for (const node of elements.values()) {
    const field = PEER_SUBKIND_FIELD[node.type];
    if (!field) continue;
    const key = `${node.type}\u0000${String(node[field] ?? '')}\u0000${node.parentId ?? ''}\u0000${rank.get(node.id) ?? 0}`;
    const list = groups.get(key) ?? [];
    list.push(node);
    groups.set(key, list);
  }
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const medianWidth = median(members.map((n) => n.width));
    const medianHeight = median(members.map((n) => n.height));
    // Area too, not just each side: a long description can grow a box a little wider and a lot
    // taller, staying under the factor on both sides while being half as big again.
    const core = members.filter(
      (n) =>
        n.width <= medianWidth * PEER_OUTLIER_FACTOR &&
        n.height <= medianHeight * PEER_OUTLIER_FACTOR &&
        n.width * n.height <= medianWidth * medianHeight * PEER_OUTLIER_FACTOR,
    );
    if (core.length < 2) continue;
    const sharedWidth = Math.max(...core.map((n) => n.width));
    const sharedHeight = Math.max(...core.map((n) => n.height));
    for (const node of core) {
      const width = Math.max(node.width, sharedWidth);
      const height = Math.max(node.height, sharedHeight);
      if (width === node.width && height === node.height) continue;
      // A glyph is what a glyph shape is seen as, not its box, and a glyph grows into a box with
      // room to spare (`dataStoreScale`): given the box of a peer with a sentence under it, the
      // one with no sentence was drawn the larger of the two. It takes as much of the shared size
      // as leaves its glyph the size it is: all of it, its width alone, or none.
      const sizes = isGlyphForm(node) ? [{ width, height }, { width, height: node.height }] : [{ width, height }];
      for (const size of sizes) {
        if (size.width === node.width && size.height === node.height) continue;
        if (isGlyphForm(node) && Math.abs(dataStoreScale({ ...node, ...size }) - dataStoreScale(node)) > GLYPH_STEADY) continue;
        // Growing can only help text fit, but verified rather than assumed: a member that somehow
        // still wouldn't fit at the shared size is left at its own size instead of clipping.
        const check = naturalArchitectureSize({ ...node, ...size }, ctx, { maxWidth: size.width, maxHeight: size.height });
        if (!check.fits) continue;
        node.width = size.width;
        node.height = size.height;
        break;
      }
    }
  }
}

export function sizeToFit(node: DraftNode, ctx: DescribeContext): DraftNode {
  if (node.type === 'ellipse' || node.type === 'group' || node.type === 'text' || node.type === 'code') return node;
  if (node.type === 'note') {
    const height = Math.max(node.height, naturalNoteHeight(node, node.text ?? '', { measurer: ctx.measurer }));
    return { ...node, height };
  }
  const natural = balancedSize(node, ctx);
  if (!natural) {
    throw new AgentError('LIMIT_EXCEEDED', `"${node.text}" is too long to show in full on one shape.`, {
      hint: 'Shorten the label or description; keep long explanations in a note.',
      details: { id: node.id },
    });
  }
  return { ...node, width: natural.width, height: natural.height };
}

/** The usual widest box for a name in two lines… */
const NAME_WIDTH = 280;
/** …and how much wider a long name may make it before it takes a third line. */
const LONG_NAME_WIDTH = 360;
const NAME_HEIGHT = 320;

/**
 * The box a shape's text reads best in, grown from its current size: the usual one when the name
 * fits two lines in `NAME_WIDTH`; for a longer name, a wider box first, and a third line only when
 * even that is not enough. A long name set as a narrow column (five lines in a default-width box)
 * reads as a paragraph and makes its layer as deep as three of its neighbours; set wider, it reads
 * as a name. `undefined` when nothing in reach shows everything.
 */
export function balancedSize(node: DraftNode, ctx: DescribeContext): { width: number; height: number } | undefined {
  // With a line for a technology that is written on the shape (`technologyWritten`): a box made
  // for a shape's words is made for all of them. Unless the view has no room for it (`leanWords`).
  const technologyLine = !ctx.leanWords;
  for (const bounds of [
    { maxWidth: NAME_WIDTH, maxHeight: NAME_HEIGHT, technologyLine },
    { maxWidth: LONG_NAME_WIDTH, maxHeight: NAME_HEIGHT, technologyLine },
    { maxWidth: LONG_NAME_WIDTH, maxHeight: NAME_HEIGHT, maxNameLines: 3, technologyLine },
  ]) {
    const natural = naturalArchitectureSize(node, ctx, bounds);
    if (natural.fits) return { width: natural.width, height: natural.height };
  }
  return undefined;
}

/**
 * A shape as Arrange gives it: at least as big as it was and big enough for its text — except that a
 * name wrapped onto more lines than a balanced box needs is re-proportioned. Typing a long name grows
 * a default-width box taller line by line; laying the view out again from scratch is the moment to
 * give it the wider, shorter box its name reads best in (`balancedSize`). A box that is tall for any
 * other reason (a description, a hand-set size) keeps its height.
 */
export function arrangedSize(node: DraftNode, ctx: DescribeContext): { width: number; height: number } {
  const own = { width: node.width, height: node.height };
  if (node.type === 'ellipse' || node.type === 'group' || node.type === 'text' || node.type === 'code' || node.type === 'note') {
    try {
      const sized = sizeToFit(node, ctx);
      return { width: Math.max(node.width, sized.width), height: Math.max(node.height, sized.height) };
    } catch {
      return own;
    }
  }
  const lines = node.text?.trim() ? nameLineCount(node, ctx) : 0;
  if (lines > 2) {
    // From the type's own height, so the search can find a shorter box than the column it was.
    const floor = Math.min(node.height, defaultSizeFor(node.type, familyKindOf(node)).height);
    const balanced = balancedSize({ ...node, height: floor }, ctx);
    if (balanced && nameLineCount({ ...node, ...balanced }, ctx) < lines) {
      return { width: Math.max(node.width, balanced.width), height: balanced.height };
    }
  }
  const sized = balancedSize(node, ctx);
  return sized ? { width: Math.max(node.width, sized.width), height: Math.max(node.height, sized.height) } : own;
}

/** A native connector for a spec: the matrix's semantics unless the request named ones it offers. */
export function connectorFor(spec: RelationshipSpec, source: DraftNode, target: DraftNode, advisories: string[]): DraftEdge {
  const offered = capabilityFor(categoryOf(source), categoryOf(target));
  const inferred = inferRelationship(source, target);
  let semantic = inferred?.semantic;
  let origin: DraftEdge['semanticsOrigin'] = inferred?.semantic ? 'inferred' : undefined;
  if (spec.semantic) {
    if (offered?.relations.includes(spec.semantic)) {
      semantic = spec.semantic;
      origin = 'explicit';
    } else {
      advisories.push(
        `${spec.id}: "${spec.semantic}" isn't a relationship Draft Canvas offers from ${categoryOf(source)} to ${categoryOf(target)}${semantic ? `; used "${semantic}"` : ''}.`,
      );
    }
  }
  if (spec.turned) advisories.push(`${spec.id}: a topic delivers to what reads it, so this is drawn from the topic ("deliversTo").`);
  let kind = inferred?.kind;
  if (spec.kind) {
    if (!offered || offered.behaviors.length === 0 || offered.behaviors.includes(spec.kind)) {
      kind = spec.kind;
      origin = 'explicit';
    } else {
      advisories.push(`${spec.id}: behaviour "${spec.kind}" isn't offered for this pairing; kept "${kind ?? 'none'}".`);
    }
  }
  if (offered?.status && offered.status !== 'valid' && offered.guidance) {
    advisories.push(`${spec.id}: ${offered.guidance}`);
  }
  const edge = createEdge({
    id: spec.id,
    source: source.id,
    target: target.id,
    ...(spec.label ? { label: spec.label } : {}),
    ...(spec.condition ? { condition: spec.condition } : {}),
    ...(spec.directed === false ? { directed: false } : {}),
    ...(semantic ? { semantic } : {}),
    ...(kind ? { kind } : {}),
    ...(spec.async ?? inferred?.async ? { async: true } : {}),
    ...(origin ? { semanticsOrigin: origin } : {}),
    ...(spec.color ? { accent: spec.color } : {}),
    ...(spec.lineStyle ? { routing: LINE_STYLES[spec.lineStyle] } : {}),
    ...(semantic === 'compensates' && spec.compensationFor ? { compensationFor: spec.compensationFor, compensationVisible: spec.compensationVisible ?? true } : {}),
    ...(semantic === 'compensates' && spec.compensationName ? { compensationName: spec.compensationName } : {}),
    ...(semantic === 'compensates' && spec.compensationProtocol ? { compensationProtocol: spec.compensationProtocol } : {}),
    ...(semantic === 'compensates' && spec.compensationDescription ? { compensationDescription: spec.compensationDescription } : {}),
  });
  if (spec.response !== undefined) {
    // The inspector's own gate: a reply line belongs to a synchronous call.
    if (isSyncPairing(categoryOf(source), categoryOf(target)) && (edge.kind === undefined || edge.kind === 'sync')) {
      edge.hasResponse = true;
      if (typeof spec.response === 'string') edge.response = spec.response;
    } else {
      advisories.push(`${spec.id}: a reply line is only drawn on a synchronous call (a person or service calling a service); left out.`);
    }
  }
  if (spec.deliveryAttempts !== undefined) {
    if (edge.semantic === 'deadLetters') edge.deliveryAttempts = spec.deliveryAttempts;
    else advisories.push(`${spec.id}: delivery attempts belong to a dead-letter route (semantic "deadLetters"); left out.`);
  }
  if (spec.replicationMode !== undefined) {
    if (copiesData(edge)) edge.replicationMode = spec.replicationMode;
    else advisories.push(`${spec.id}: replicationMode belongs to a connector that copies data (semantic "replicates", "syncs" or "cdc"); left out.`);
  }
  if (spec.delivery !== undefined) {
    if (handsMessages(edge, source, target)) edge.delivery = spec.delivery;
    else advisories.push(`${spec.id}: delivery belongs to a queue, topic or stream handing messages to what processes them; left out.`);
  }
  const attachments = attachmentsOf(spec.attachments);
  if (attachments.length) edge.attachments = attachments;
  if (spec.evidence?.length) edge.evidence = spec.evidence;
  if (spec.proposed) edge.proposed = true;
  return edge;
}

/**
 * The size a connector's words take on the canvas: what its chip shows (`routedLabel`: a named
 * recovery action's name, else its own label), or the relationship caption. Sized from the label
 * alone, a named action with none was judged as its caption, a box no renderer draws.
 */
export function edgeLabelSize(edge: DraftEdge, source: DraftNode, target: DraftNode, ctx: DescribeContext): { width: number; height: number } {
  // Exactly the words the canvas draws, measured as it measures them (`connectorWordsSize`).
  const size = connectorWordsSize(routedLabel(edge)?.trim() || undefined, routedCaption(edge, categoryOf(source), categoryOf(target)), ctx.measurer);
  return { width: Math.ceil(size.width), height: Math.ceil(size.height) };
}

/** Where a connector meets a shape along one side: the side's axis coordinate (y for left/right). */
function anchorCoordinate(node: DraftNode, side: 'left' | 'right' | 'top' | 'bottom', offset: number): number {
  return bandPoint(node, bandOf(node), side, offset);
}

/** Past this, two ends are meant to be at different heights; under it, the difference is a jog. A
 *  balanced arrangement (the repair fallback) snaps only the last few pixels, as it always did. */
const JOG = { align: 72, balance: 10 } as const;

/** Ends this close are level: what is left of a difference worked out in floating point. */
const LEVEL = 1e-6;

/**
 * The last straightening, after anchors are known: a connector whose two ends are nearly level (or
 * plumb) steps sideways on its way, and the router hangs its caption on the step — across the line.
 * The target (or else the source) moves by the difference when that collides with nothing, keeps it
 * inside its boundary, and leaves more of that shape's connectors straight than before (a shape can
 * line up with only so many neighbours; moving it for one must not skew two others).
 */
export function snapLevelJogs(edges: DraftEdge[], elements: Map<string, DraftNode>, groups: Map<string, DraftNode>, limit: number, besideNotes: ReadonlyMap<string, DraftNode[]> = new Map(), memberNotes: ReadonlyMap<string, DraftNode> = new Map()): void {
  // What a nudged shape must keep clear of. A boundary's heading note (`memberNotes`) is placed by the
  // layout like a shape and stays where it is: left out of this list, a shape nudged sideways to meet
  // a neighbour's line ran into the heading beside it (a 200 px Text over "Query API").
  const all = () => [...elements.values(), ...[...besideNotes.values()].flat(), ...memberNotes.values()];
  // A shape moves with the notes about it, as the one box the layout placed.
  const unit = (node: DraftNode) => [node, ...(besideNotes.get(node.id) ?? [])];
  const free = (node: DraftNode, dx: number, dy: number) => {
    const moving = unit(node);
    return moving.every((part) => {
      const box = { x: part.x + dx, y: part.y + dy, width: part.width, height: part.height };
      const clear = all().every(
        (other) =>
          moving.includes(other) ||
          box.x + box.width + 12 <= other.x ||
          other.x + other.width + 12 <= box.x ||
          box.y + box.height + 12 <= other.y ||
          other.y + other.height + 12 <= box.y,
      );
      const parent = part.parentId ? groups.get(part.parentId) : undefined;
      const inside = !parent || (box.x >= parent.x && box.y >= parent.y + 36 && box.x + box.width <= parent.x + parent.width && box.y + box.height <= parent.y + parent.height);
      return clear && inside;
    });
  };
  /** How far `edge`'s ends are out of line, or undefined when its sides don't face along one axis. */
  const skew = (edge: DraftEdge): { delta: number; horizontal: boolean } | undefined => {
    const s = edge.sourceAnchor;
    const t = edge.targetAnchor;
    const source = elements.get(edge.source);
    const target = elements.get(edge.target);
    if (!s || !t || !source || !target) return undefined;
    const horizontal = (s.side === 'left' || s.side === 'right') && (t.side === 'left' || t.side === 'right');
    const vertical = (s.side === 'top' || s.side === 'bottom') && (t.side === 'top' || t.side === 'bottom');
    if (!horizontal && !vertical) return undefined;
    return { delta: anchorCoordinate(source, s.side, s.offset) - anchorCoordinate(target, t.side, t.offset), horizontal };
  };
  const level = (delta: number) => Math.abs(delta) <= LEVEL;
  const straightAt = (id: string) => edges.filter((e) => {
    if (e.source !== id && e.target !== id) return false;
    const off = skew(e);
    return off !== undefined && level(off.delta);
  }).length;
  const tryMove = (node: DraftNode, dx: number, dy: number) => {
    if (!free(node, dx, dy)) return false;
    const before = straightAt(node.id);
    const parts = unit(node);
    // Put back exactly where it was. Moved back by the difference, a shape kept the round-off (3e-14
    // px), and its straight connectors stopped counting as straight: following the Microservices
    // starter's Order dinner, the second pass then moved the API Gateway 67 px off the flow's line to
    // straighten a side branch, every candidate stepped sideways on the flow, none came out clean,
    // and Arrange ran out of its budget trying every spacing.
    const was = parts.map((part) => ({ x: part.x, y: part.y }));
    for (const part of parts) {
      part.x += dx;
      part.y += dy;
    }
    if (straightAt(node.id) > before) return true;
    parts.forEach((part, k) => Object.assign(part, was[k]));
    return false;
  };
  for (let pass = 0; pass < 2; pass += 1) {
    for (const edge of edges) {
      const off = skew(edge);
      if (!off || level(off.delta) || Math.abs(off.delta) > limit) continue;
      const [dx, dy] = off.horizontal ? [0, off.delta] : [off.delta, 0];
      const source = elements.get(edge.source) as DraftNode;
      const target = elements.get(edge.target) as DraftNode;
      if (!tryMove(target, dx, dy)) tryMove(source, -dx, -dy);
    }
  }
}

/** A node as anchor assignment sees it: its box, plus the band a queue's or Data Store's connectors use. */
/** Where a connector meets `node` squarely: the middle of its tube or glyph, else of its box. */
export function lineOf(node: DraftNode): { x: number; y: number } {
  const band = bandOf(node);
  return {
    x: band?.left !== undefined && band.right !== undefined ? (band.left + band.right) / 2 : node.x + node.width / 2,
    y: band ? (band.top + band.bottom) / 2 : node.y + node.height / 2,
  };
}

export function anchorRectOf(node: DraftNode): AnchorRect {
  const band = bandOf(node);
  const across = bandSpan(node, band, 'top');
  return {
    x: node.x, y: node.y, width: node.width, height: node.height,
    ...(band ? { bandTop: band.top, bandBottom: band.bottom } : {}),
    ...(across.length !== node.width ? { bandLeft: across.start, bandRight: across.start + across.length } : {}),
    ...(band?.reach ? { reach: band.reach } : {}),
    ...(middlePointsOnly(node.type) ? { middleOnly: true } : {}),
  };
}

/** Caption sizes for connectors among `nodes`, for the route check (`route.ts`). */
export function captionSizer(nodes: readonly DraftNode[], ctx: DescribeContext) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return (edge: DraftEdge) => {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    return source && target ? edgeLabelSize(edge, source, target, ctx) : { width: 0, height: 0 };
  };
}

function titleWidth(text: string, ctx: DescribeContext): number {
  return ctx.measurer.width(text, FONTS.groupTitle) + 12 * 2 + 16;
}

/** What `arrangeParts` arranges: native shapes, sized, whose positions (and connector anchors) it sets. */
export interface RoomParts {
  elements: Map<string, DraftNode>;
  groups: Map<string, DraftNode>;
  /** Free notes laid out as members of their boundary. */
  memberNotes: Map<string, DraftNode>;
  /** Free notes about one element, by that element's id: laid out with it, as one box (see
   *  `arrangeParts`), so the layout keeps room for them right beside what they describe. */
  besideNotes?: Map<string, DraftNode[]>;
  edges: DraftEdge[];
  /** The relationships of the flow to lay out as the main path, if one was named. */
  primaryEdges: ReadonlySet<string>;
}

/** Room between a shape and its loop companion: two arrowheads, and the pair's captions beside them. */
const COMPANION_GAP = 72;
/** Between a shape and a note about it, and between two notes about one shape. No connector runs
 *  there (the side is reserved, see `assignAnchors`), so it only has to read as "this one's". */
export const NOTE_GAP = 20;

/**
 * Loop companions, by host: a shape joined to exactly one other, by connectors both ways — a retry
 * queue and the worker it hands messages back to. Given a layer of its own, the way back becomes a
 * detour around the diagram; kept beside its host, across the flow, the loop is a short pair of
 * parallel connectors. Only within one boundary, never a host that is itself someone's companion,
 * and never a pair that is all there is (two shapes and nothing else read fine as they are).
 */
function companionsOf(elements: Map<string, DraftNode>, edges: readonly DraftEdge[]): Map<string, string> {
  const neighbours = new Map<string, Set<string>>();
  const directed = new Set<string>();
  for (const edge of edges) {
    if (!elements.has(edge.source) || !elements.has(edge.target) || edge.source === edge.target) continue;
    for (const [a, b] of [[edge.source, edge.target], [edge.target, edge.source]] as const) {
      const set = neighbours.get(a) ?? new Set<string>();
      set.add(b);
      neighbours.set(a, set);
    }
    directed.add(`${edge.source}\u0000${edge.target}`);
  }
  const hostOf = new Map<string, string>();
  for (const [id, set] of neighbours) {
    if (set.size !== 1) continue;
    const host = [...set][0] as string;
    if ((neighbours.get(host)?.size ?? 0) < 2) continue;
    if (!directed.has(`${id}\u0000${host}`) || !directed.has(`${host}\u0000${id}`)) continue;
    if (elements.get(id)?.parentId !== elements.get(host)?.parentId) continue;
    hostOf.set(id, host);
  }
  const byHost = new Map<string, string>();
  for (const [id, host] of [...hostOf].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (hostOf.has(host) || byHost.has(host)) continue;
    byHost.set(host, id);
  }
  return byHost;
}

export function applyLayoutAnchors(edge: DraftEdge, anchors: Anchors | undefined): void {
  if (!anchors) return;
  if (!edge.sourceAnchor?.participantId) edge.sourceAnchor = anchors.sourceAnchor;
  if (!edge.targetAnchor?.participantId) edge.targetAnchor = anchors.targetAnchor;
}

/**
 * The deterministic arrangement shared by a new diagram and an `arrange` of an existing one: the
 * layered layout (boundaries sized around what they hold, captions given room), anchors chosen from
 * the final geometry, then the last straightening of nearly-level connectors. Mutates the parts in
 * place — they are the caller's fresh copies — and returns the size of what it arranged, from (0, 0).
 */
export function arrangeParts(parts: RoomParts, layout: LayoutSpec, ctx: DescribeContext): { width: number; height: number } {
  const { elements, groups, edges } = parts;
  const ended = edges.filter((edge) => groups.has(edge.source) || groups.has(edge.target));
  if (ended.length === 0) return arrangeElements(parts, layout, ctx);
  // The layout ranks shapes. A connector that ends at a boundary pulls the boundary to its side of
  // the view through the first shape in it, and is then drawn to the boundary itself. One to an empty
  // boundary, or between two that hold the same shape, says nothing about where things go.
  const first = (id: string): string | undefined => {
    if (elements.has(id)) return id;
    for (const node of elements.values()) {
      const seen = new Set<string>();
      for (let at = node.parentId; at && !seen.has(at); at = groups.get(at)?.parentId) {
        if (at === id) return node.id;
        seen.add(at);
      }
    }
    return undefined;
  };
  const standing = edges.flatMap((edge) => {
    if (!ended.includes(edge)) return [edge];
    const [source, target] = [first(edge.source), first(edge.target)];
    return source && target && source !== target ? [{ ...edge, source, target }] : [];
  });
  const size = arrangeElements({ ...parts, edges: standing }, layout, ctx);
  const rects = new Map([...elements.values(), ...groups.values()].map((node) => [node.id, anchorRectOf(node)]));
  const anchors = assignAnchors(ended, rects, layout.direction, undefined, undefined, { titles: titlesOf([...elements.values(), ...groups.values()], ctx), ...(layout.fans ? { fans: layout.fans } : {}) });
  for (const edge of ended) applyLayoutAnchors(edge, anchors.get(edge.id));
  return size;
}

function arrangeElements(parts: RoomParts, layout: LayoutSpec, ctx: DescribeContext): { width: number; height: number } {
  const { elements, groups, memberNotes, edges, primaryEdges } = parts;
  const besideNotes = parts.besideNotes ?? new Map<string, DraftNode[]>();
  if (layout.normalizePeerSizes) peerNormalize(elements, edges, ctx);
  const right = layout.direction === 'right';
  // A loop companion rides with its host as one box (see `companionsOf`): the host first, the
  // companion beyond it across the flow, and the host's own line what the layout aligns on.
  const companionOf = companionsOf(elements, edges);
  const companions = new Set(companionOf.values());
  // The pair's two connectors leave one and reach the other at the same fractions of a side, so
  // they run straight only if that side is as long on both: the shorter one grows to match.
  for (const [hostId, mateId] of companionOf) {
    const host = elements.get(hostId)!;
    const mate = elements.get(mateId)!;
    if (right) {
      host.width = mate.width = Math.max(host.width, mate.width);
    } else if (!anchorBandOf({ ...host, x: 0, y: 0 }) && !anchorBandOf({ ...mate, x: 0, y: 0 })) {
      host.height = mate.height = Math.max(host.height, mate.height);
    }
  }
  const lineAcross = (n: DraftNode) => {
    const band = anchorBandOf({ ...n, x: 0, y: 0 });
    return right ? (band ? (band.top + band.bottom) / 2 : n.height / 2) : n.width / 2;
  };
  // Notes about a shape sit across the flow from it, on the side its loop companion doesn't take
  // (before it: above, reading right; to its left, reading down) — stacked, nearest first.
  const notesAcross = (id: string) => {
    const notes = besideNotes.get(id) ?? [];
    return notes.reduce((sum, note) => sum + (right ? note.height : note.width) + NOTE_GAP, 0);
  };
  const notesAlong = (id: string) => Math.max(0, ...(besideNotes.get(id) ?? []).map((note) => (right ? note.width : note.height)));
  // Labelled connectors that `assignAnchors` will put on one shared trunk (enough of them out of one
  // shape, or into one, meaning the same thing) — so the layout keeps room for a caption per branch.
  const bundled = new Set<string>();
  if (layout.fans !== 'unlabelled') {
    const fans = new Map<string, string[]>();
    for (const edge of edges) {
      // Words of its own: what its chip shows (`routedLabel`), a named recovery action's name too. A
      // fan of those was laid out with no room on its branches for the names they carry.
      if (!routedLabel(edge)) continue;
      // The main path's own steps bundle only with each other (see `assignAnchors`).
      const main = primaryEdges.has(edge.id) ? '\u0000main' : '';
      for (const key of [`s\u0000${edge.source}\u0000${compatibilityKey(edge)}${main}`, `t\u0000${edge.target}\u0000${compatibilityKey(edge)}${main}`]) fans.set(key, [...(fans.get(key) ?? []), edge.id]);
    }
    for (const ids of fans.values()) if (ids.length >= MIN_LABELLED_FAN) for (const id of ids) bundled.add(id);
  }
  const layoutEdges: LayoutEdge[] = edges
    .filter((edge) => !companions.has(edge.source) && !companions.has(edge.target))
    .map((edge) => {
      const size = edgeLabelSize(edge, elements.get(edge.source)!, elements.get(edge.target)!, ctx);
      const target = elements.get(edge.target);
      const minor = edge.kind === 'failure' || edge.kind === 'retry' || edge.kind === 'failover' || edge.semantic === 'deadLetters' || target?.deliveryRole === 'dead-letter';
      return { id: edge.id, source: edge.source, target: edge.target, labelWidth: size.width, labelHeight: size.height, primary: primaryEdges.has(edge.id), minor, ...(bundled.has(edge.id) ? { bundled: true } : {}) };
    });
  let placed;
  try {
    placed = layoutGraph({
      boxes: [...elements.values(), ...memberNotes.values()]
        .filter((n) => !companions.has(n.id))
        .map((n) => {
          const band = anchorBandOf({ ...n, x: 0, y: 0 });
          const parent = n.parentId && groups.has(n.parentId) ? { parent: n.parentId } : {};
          const mate = elements.get(companionOf.get(n.id) ?? '');
          const before = notesAcross(n.id);
          const along = notesAlong(n.id);
          if (mate) {
            return right
              ? { id: n.id, width: Math.max(n.width, mate.width, along), height: before + n.height + COMPANION_GAP + mate.height, lead: before + lineAcross(n), ...parent }
              : { id: n.id, width: before + n.width + COMPANION_GAP + mate.width, height: Math.max(n.height, mate.height, along), lead: before + lineAcross(n), ...parent };
          }
          if (before > 0) {
            return right
              ? { id: n.id, width: Math.max(n.width, along), height: before + n.height, lead: before + lineAcross(n), ...parent }
              : { id: n.id, width: before + n.width, height: Math.max(n.height, along), lead: before + lineAcross(n), ...parent };
          }
          // Reading down, a glyph's middle is what lines up with its row, not the middle of the box
          // that holds it and its words.
          return { id: n.id, width: n.width, height: n.height, ...parent, ...(band ? { band: (band.top + band.bottom) / 2 } : {}), ...(band && !right ? { alongLead: (band.top + band.bottom) / 2 } : {}), ...(memberNotes.has(n.id) ? { first: true } : {}) };
        }),
      groups: [...groups.values()].map((g) => ({
        id: g.id,
        ...(g.parentId && groups.has(g.parentId) ? { parent: g.parentId } : {}),
        header: g.boundaryPreset === 'boundary' ? BOUNDARY_HEADER_TITLE_ONLY : BOUNDARY_HEADER,
        minWidth: titleWidth(g.text ?? '', ctx),
      })),
      edges: layoutEdges,
      direction: layout.direction as Direction,
      spacing: spacingOf(layout),
      ...(layout.ties ? { ties: layout.ties } : {}),
      ...(layout.peers ? { peers: layout.peers } : {}),
      ...(layout.wrap ? { wrap: true } : {}),
    });
  } catch (error) {
    if (error instanceof LayoutError) throw new AgentError('LAYOUT_FAILED', error.message);
    throw error;
  }

  const rects = new Map<string, AnchorRect>();
  for (const [id, node] of elements) {
    if (companions.has(id)) continue;
    const placedAt = placed.boxes.get(id)!;
    const mate = elements.get(companionOf.get(id) ?? '');
    const notes = besideNotes.get(id) ?? [];
    // The box the layout placed holds the notes first, then the shape (and its companion).
    const before = notesAcross(id);
    const at = right ? { x: placedAt.x, y: placedAt.y + before } : { x: placedAt.x + before, y: placedAt.y };
    node.x = at.x;
    node.y = at.y;
    if (notes.length) {
      const span = right ? Math.max(node.width, mate?.width ?? 0, notesAlong(id)) : Math.max(node.height, mate?.height ?? 0, notesAlong(id));
      // Centred on the shape along the flow when the box is only as wide as the notes, else on the box.
      let cursor = right ? at.y : at.x;
      for (const note of notes) {
        cursor -= (right ? note.height : note.width) + NOTE_GAP;
        if (right) {
          note.x = Math.round(placedAt.x + (span - note.width) / 2);
          note.y = Math.round(cursor);
        } else {
          note.x = Math.round(cursor);
          note.y = Math.round(placedAt.y + (span - note.height) / 2);
        }
        note.parentId = node.parentId;
        if (!note.parentId) delete note.parentId;
      }
      if (!mate) {
        if (right) node.x = Math.round(placedAt.x + (span - node.width) / 2);
        else node.y = Math.round(placedAt.y + (span - node.height) / 2);
      }
    }
    if (mate) {
      // Centred on each other across the pair, so the two connectors between them run straight.
      if (right) {
        const width = Math.max(node.width, mate.width);
        node.x = at.x + (width - node.width) / 2;
        mate.x = at.x + (width - mate.width) / 2;
        mate.y = at.y + node.height + COMPANION_GAP;
      } else {
        const height = Math.max(node.height, mate.height);
        node.y = at.y + (height - node.height) / 2;
        mate.y = at.y + (height - mate.height) / 2;
        mate.x = at.x + node.width + COMPANION_GAP;
      }
      node.x = Math.round(node.x);
      node.y = Math.round(node.y);
      mate.x = Math.round(mate.x);
      mate.y = Math.round(mate.y);
      rects.set(mate.id, anchorRectOf(mate));
    }
    rects.set(id, anchorRectOf(node));
  }
  for (const [id, note] of memberNotes) {
    const at = placed.boxes.get(id)!;
    note.x = at.x;
    note.y = at.y;
  }
  // Boundaries behind what they hold, a nested one in front of its container — `buildStarter`'s rule.
  const depthOf = (id: string): number => {
    let depth = 0;
    let at = groups.get(id)?.parentId;
    while (at && groups.has(at)) {
      depth += 1;
      at = groups.get(at)?.parentId;
    }
    return depth;
  };
  const deepest = Math.max(0, ...[...groups.keys()].map(depthOf));
  for (const [id, group] of groups) {
    const rect = placed.groups.get(id)!;
    Object.assign(group, { x: rect.x, y: rect.y, width: rect.width, height: rect.height, z: depthOf(id) - deepest - 1 });
  }
  // A shape's note side is taken: no connector may leave or arrive there, or it would run through the note.
  const noteSide: Side = right ? 'top' : 'left';
  const reserved = new Map([...besideNotes.keys()].filter((id) => besideNotes.get(id)?.length).map((id) => [id, noteSide]));
  const anchors = assignAnchors(edges, rects, layout.direction, undefined, reserved, {
    keepApart: primaryEdges,
    sides: placed.sides,
    titles: titlesOf([...elements.values(), ...groups.values()], ctx),
    ...(layout.fans ? { fans: layout.fans } : {}),
  });
  for (const edge of edges) {
    const a = anchors.get(edge.id);
    if (a) {
      edge.sourceAnchor = a.sourceAnchor;
      edge.targetAnchor = a.targetAnchor;
    }
  }
  snapLevelJogs(edges, elements, groups, JOG[layout.ties ?? 'align'], besideNotes, memberNotes);
  return { width: placed.width, height: placed.height };
}

/** A native Boundary for a spec: of its kind, in the colour the editor makes that kind with. */
export function boundaryFor(g: RoomSpec['groups'][number]): DraftNode {
  const boundaryPreset = GROUP_KINDS[g.kind]?.preset ?? 'boundary';
  const accent = g.color ?? defaultBoundaryAccent(boundaryPreset);
  return {
    ...createNode({ id: g.id, type: 'group', x: 0, y: 0, text: g.label, boundaryPreset, ...(g.parent ? { parentId: g.parent } : {}), ...(accent ? { accent } : {}) }),
    ...(g.technology ? { technology: g.technology } : {}),
    ...(g.replicas ? { replicas: g.replicas } : {}),
    ...(g.failureDomain ? { failureDomain: g.failureDomain } : {}),
    ...(g.classifications ? { classifications: g.classifications } : {}),
  };
}

/** Lays out one room (and, recursively, every inside view it declares). */
export function placeRoom(room: RoomSpec, layout: LayoutSpec, ctx: DescribeContext, primaryFlow?: string, insideRooms?: ReadonlyMap<RoomSpec, PlacedRoom>): PlacedRoom {
  const advisories: string[] = [];
  const groupNodes = new Map<string, DraftNode>();
  for (const g of room.groups) {
    groupNodes.set(
      g.id,
      boundaryFor(g),
    );
  }
  const elements = new Map<string, DraftNode>();
  for (const spec of room.nodes) {
    const node = elementFor(spec, ctx, spec.group);
    if (spec.inside) {
      const inner = insideRooms?.get(spec.inside) ?? placeRoom(spec.inside, layout, ctx, undefined, insideRooms);
      advisories.push(...inner.advisories.map((a) => `${spec.id} ▸ ${a}`));
      const inside = roomOf({ nodes: inner.nodes, edges: inner.edges, flows: inner.flows, viewport: { x: 0, y: 0, zoom: 1 }, ...(inner.level ? { level: inner.level } : {}) });
      if (inside) node.inside = inside;
    }
    elements.set(spec.id, node);
  }
  let edges: DraftEdge[] = [];
  for (const spec of room.relationships) {
    edges.push(connectorFor(spec, (elements.get(spec.from) ?? groupNodes.get(spec.from))!, (elements.get(spec.to) ?? groupNodes.get(spec.to))!, advisories));
  }
  // A note attached to an element or connector rides on it; one inside a boundary is laid out as a
  // member of it, so the boundary is sized to hold it. The rest are placed after (`placeNotes`).
  const memberNotes = new Map<string, DraftNode>();
  // A note about an element is laid out with it, so the layout keeps room for it right there (inside
  // the element's boundary, when it has one) instead of fitting it into whatever space is left.
  const besideNotes = new Map<string, DraftNode[]>();
  const beside = (spec: NoteSpec, host: string) => besideNotes.set(host, [...(besideNotes.get(host) ?? []), noteNode(spec, ctx)]);
  for (const spec of room.notes) {
    if (spec.attachTo) {
      const target = spec.attachTo;
      const host = target.kind === 'node' ? (elements.get(target.id) ?? groupNodes.get(target.id)) : edges.find((e) => e.id === target.id);
      if (host && !hasAttachmentRoom(host, target.kind) && target.kind === 'node') {
        // A full host never refuses the note: it goes beside the element (or heads the boundary)
        // instead, and the receipt says so.
        advisories.push(`"${spec.id}" was placed ${groupNodes.has(host.id) ? 'inside' : 'beside'} "${host.id}" instead of attached: it already holds ${host.attachments?.length ?? 0} attachments.`);
        if (groupNodes.has(host.id)) memberNotes.set(spec.id, noteNode({ ...spec, group: host.id }, ctx));
        else beside(spec, target.id);
      } else attachNote(host, target.kind, spec);
    } else if (spec.group) {
      memberNotes.set(spec.id, noteNode(spec, ctx));
    } else if (spec.near && elements.has(spec.near)) {
      beside(spec, spec.near);
    }
  }

  const primary = room.flows.find((f) => f.id === (primaryFlow ?? layout.primaryFlow));
  const placed = arrangeParts({ elements, groups: groupNodes, memberNotes, besideNotes, edges, primaryEdges: new Set(primary?.steps.flatMap((s) => (s.relationship ? [s.relationship] : [])) ?? []) }, layout, ctx);
  let nodes = [...groupNodes.values(), ...elements.values(), ...memberNotes.values(), ...[...besideNotes.values()].flat()];
  nodes.push(...placeNotes(room, nodes, edges, placed.width, placed.height, layout.direction, ctx));
  nodes.push(...placeSequences(room, nodes, ctx, advisories));
  // What the request placed or routed itself goes where it said, over the layout's choice.
  const places = new Map(room.nodes.flatMap((n) => (n.place ? [[n.id, n.place] as const] : [])));
  const routes = new Map(room.relationships.flatMap((e) => (e.route ? [[e.id, e.route] as const] : [])));
  if (places.size || routes.size) {
    const view = applyRoutes(applyPlaces({ ...createDocument(), nodes, edges }, places, ctx, '/place', layout), routes);
    nodes = view.nodes;
    edges = view.edges;
  }
  // A connector routed by hand keeps its sides; the repair works around it.
  repairAnchors(routes.size ? edges.filter((e) => !routes.has(e.id)) : edges, nodes, captionSizer(nodes, ctx), edges);

  const flows = linkVariants(room.flows.map((spec) => settleDown(flowFromSpec(spec), nodes, advisories)), room.flows, advisories);

  return { nodes, edges, flows, ...(room.level ? { level: room.level } : {}), advisories };
}

/** A native flow for a spec. Step ids follow from the flow's, so the same request always writes the same file. */
export function flowFromSpec(spec: FlowSpec): DraftFlow {
  const flow = createFlow({ id: spec.id, title: spec.title });
  if (spec.color) flow.accent = spec.color;
  if (spec.buildUp) flow.buildUp = true;
  flow.steps = spec.steps.map((s, i): DraftFlowStep => ({
    id: `${spec.id}.s${i + 1}`,
    ...(s.relationship ? { edgeId: s.relationship } : {}),
    ...(s.extraNodeIds ? { extraNodeIds: [...s.extraNodeIds] } : {}),
    ...(s.extraEdgeIds ? { extraEdgeIds: [...s.extraEdgeIds] } : {}),
    ...(s.inside ? { enter: { nodeId: s.inside.shape, ...(s.inside.flow ? { flowId: s.inside.flow } : {}) } } : {}),
    ...(s.caption ? { caption: s.caption } : {}),
    ...(s.note ? { note: s.note } : {}),
    ...(s.show ? { show: s.show } : {}),
    ...(s.down ? { down: [...s.down] } : {}),
  }));
  return flow;
}

/**
 * A new flow's steps held to what can be taken down, now that the view is placed: what a step takes
 * down keeps only what the Flows panel offers for it (`mayTakeDown`: something that runs, or a
 * Boundary holding one), and what it leaves out is said, as `settleInside` says a way in it drops.
 * A step that names only things that cannot be down is told as a plain step.
 */
export function settleDown(flow: DraftFlow, nodes: readonly DraftNode[], advisories: string[]): DraftFlow {
  if (!flow.steps.some((step) => step.down)) return flow;
  const steps = flow.steps.map((step, index) => {
    if (!step.down) return step;
    const kept = step.down.filter((id) => mayTakeDown(nodes, id));
    if (kept.length === step.down.length) return step;
    const left = step.down.filter((id) => !kept.includes(id));
    advisories.push(`Step ${index + 1} of flow "${flow.id}" does not take ${left.map((id) => `"${id}"`).join(', ')} down: ${downRule}.`);
    if (kept.length) return { ...step, down: kept };
    const { down: _dropped, ...rest } = step;
    return rest;
  });
  return { ...flow, steps };
}

/** What can be taken down, as `settleDown` and an update's refusal say it. */
export const downRule = 'only something that runs (a service, a worker, a queue, a data store) or a Boundary holding one can be down';

/**
 * `flows` with each spec's `variantOf` linked, in request order, by the editor's own hub-and-spoke
 * rule (`setFlowVariantOf`): a variant's base is never itself a variant. A link that rule refuses is
 * left out and said so in the receipt, never dropped quietly.
 */
export function linkVariants(flows: DraftFlow[], specs: readonly FlowSpec[], advisories: string[]): DraftFlow[] {
  let doc: DraftDocument = { ...createDocument(), flows };
  for (const spec of specs) {
    if (!spec.variantOf) continue;
    doc = setFlowVariantOf(doc, spec.id, spec.variantOf);
    if (doc.flows.find((f) => f.id === spec.id)?.variantOf !== spec.variantOf) {
      advisories.push(`Flow "${spec.id}" was not linked as a variant of "${spec.variantOf}": variants are one level deep — a variant's base can't be a variant itself, and a flow with variants can't become one.`);
    }
  }
  return doc.flows;
}

// A sequence is laid out by its own rules and is not part of the graph being arranged: like a note,
// it keeps its size and is set down beside the shapes.
export const isNoteLike = (n: DraftNode) => n.type === 'note' || n.type === 'text' || n.type === 'code' || n.type === 'sequence';

/** Clear space kept around a placed block. */
const BLOCK_MARGIN = 28;
/** The least room left between a new part and the shape it connects to. */
const LEAST_GAP = 72;
/** Room past the words on a connector: its arrowhead, and air at both ends. */
const WORDS_AIR = 40;

/**
 * How far from its host a new part is set for the words on the connectors between them to sit clear:
 * their width where the connector runs across, their height where it runs down.
 */
export function gapForWords(words: readonly { width: number; height: number }[]): { x: number; y: number } {
  return {
    x: Math.max(LEAST_GAP, ...words.map((size) => size.width + WORDS_AIR)),
    y: Math.max(LEAST_GAP, ...words.map((size) => size.height + WORDS_AIR)),
  };
}

/** Whether a block of `size` stands clear at a point: of every shape and boundary but the one it
 *  belongs in (`intoGroup`) and those around that, and of `lines`. */
function clearIn(
  view: DraftDocument,
  size: { width: number; height: number },
  intoGroup: string | undefined,
  lines: readonly { x: number; y: number }[][] = [],
): (x: number, y: number) => boolean {
  const allowed = new Set<string>();
  let at = intoGroup;
  while (at && !allowed.has(at)) {
    allowed.add(at);
    at = view.nodes.find((n) => n.id === at)?.parentId;
  }
  const blocked = view.nodes.filter((n) => !allowed.has(n.id));
  return (x, y) => {
    const box = { x: x - BLOCK_MARGIN / 2, y: y - BLOCK_MARGIN / 2, width: size.width + BLOCK_MARGIN, height: size.height + BLOCK_MARGIN };
    return (
      blocked.every(
        (n) =>
          x + size.width + BLOCK_MARGIN <= n.x ||
          n.x + n.width + BLOCK_MARGIN <= x ||
          y + size.height + BLOCK_MARGIN <= n.y ||
          n.y + n.height + BLOCK_MARGIN <= y,
      ) && lines.every((line) => line.every((point, k) => k === 0 || !segmentHitsBox(line[k - 1]!, point, box)))
    );
  };
}

/**
 * Where a block of new elements goes: beside `host`, in the reading direction first, then the other
 * sides, further out each round — the first spot that overlaps nothing. A boundary counts as
 * something unless the block belongs in it (`intoGroup`, or one of its ancestors), which then grows
 * to hold it. Being drawn inside a boundary would read as belonging to it, so a block that doesn't
 * belong never lands in one. `undefined` when nothing near is free.
 */
export function placeBlock(
  view: DraftDocument,
  host: DraftNode,
  size: { width: number; height: number },
  direction: 'right' | 'down',
  intoGroup: string | undefined,
  /** How far from the host the first ring stands: beside it (`x`), and above or below it (`y`). */
  firstGap: number | { x: number; y: number } = LEAST_GAP,
  upstream = false,
  /** Connector paths to keep clear of, as polylines — a note must not land on a line. */
  lines: readonly { x: number; y: number }[][] = [],
  /** Where, from the block's top-left, the connector to the host meets it: set on the host's own
   *  line, so the connector between them runs straight. The block's middle when not given. */
  lead?: { x: number; y: number },
  /**
   * Which spots, in what order. `slide` (as it always was): along the side ahead before any other
   * side. `square`: the side ahead and the two across it squarely first, then slid, and the side
   * behind the host last. `ahead`: only straight ahead of the host on its own line, right beside
   * it, the one spot that needs no bend, and `undefined` when that is taken.
   */
  order: 'slide' | 'square' | 'ahead' = 'slide',
): { x: number; y: number } | undefined {
  const free = clearIn(view, size, intoGroup, lines);
  const first = typeof firstGap === 'number' ? { x: firstGap, y: firstGap } : firstGap;
  const line = lineOf(host);
  const cx = line.x - (lead ? lead.x - size.width / 2 : 0);
  const cy = line.y - (lead ? lead.y - size.height / 2 : 0);
  // Downstream of the host when the block is fed by it, upstream when the block feeds it: the new
  // part keeps the diagram's reading direction instead of looping back against it. An annotation
  // (`lines` given) sits across the flow instead — the reading direction is where connectors run.
  const forward = direction === 'right' ? ['right', 'below', 'above', 'left'] : ['below', 'right', 'left', 'above'];
  const backward = direction === 'right' ? ['left', 'below', 'above', 'right'] : ['above', 'left', 'right', 'below'];
  const across = direction === 'right' ? ['below', 'above', 'left', 'right'] : ['right', 'left', 'above', 'below'];
  const sides = lines.length ? across : upstream ? backward : forward;
  // A new part keeps the reading direction first (sliding along that side before trying another);
  // an annotation is about its host, so every side squarely beside it comes before any slid spot —
  // slid far enough along, a note sits beside the neighbour instead and reads as that one's.
  //
  // `square` is that rule for a part too, as an addition asks for it (`patch.ts`'s `addBlock`):
  // beside a host with a neighbour already ahead of it, the first free spot slid along the side
  // ahead is diagonally off the host and squarely under the neighbour, and a cache added for the app
  // was drawn as the API's. The side behind the host comes last of all.
  const [ahead, ...rest] = sides;
  const behind = rest.pop() as string;
  const slides = [0, 1, -1, 2, -2];
  const spots =
    order === 'ahead'
      ? [{ side: ahead as string, slide: 0 }]
      : lines.length
        ? slides.flatMap((slide) => sides.map((side) => ({ side, slide })))
        : order === 'square'
          ? [...slides.flatMap((slide) => [ahead as string, ...rest].map((side) => ({ side, slide }))), ...slides.map((slide) => ({ side: behind, slide }))]
          : sides.flatMap((side) => slides.map((slide) => ({ side, slide })));
  // `ahead` is the first ring only: a ring further out is the far side of whatever took the first.
  for (let ring = 0; ring < (order === 'ahead' ? 1 : 8); ring += 1) {
    for (const { side, slide } of spots) {
      const gap = (side === 'right' || side === 'left' ? first.x : first.y) + ring * 48;
      // Along the side, centred on the host first, then sliding either way.
      const step = slide * (side === 'right' || side === 'left' ? size.height / 2 + 24 : size.width / 2 + 24);
      const x = side === 'right' ? host.x + host.width + gap : side === 'left' ? host.x - gap - size.width : cx - size.width / 2 + step;
      const y = side === 'below' ? host.y + host.height + gap : side === 'above' ? host.y - gap - size.height : cy - size.height / 2 + step;
      if (free(x, y)) return { x: Math.round(x), y: Math.round(y) };
    }
  }
  return undefined;
}

/** How far a new part moves to stand level with a row: towards what it is connected to, and away. */
const LEVEL_NEARER = 24;
const LEVEL_FURTHER = 56;
/** How far across the reading direction a shape may be and still be of the same row. */
const LEVEL_ACROSS = 400;

/**
 * `spot` (`placeBlock`'s, ahead of `host` or behind it) moved straight along the reading direction
 * until the block stands level with the nearest shape of the row it joins. A row stands as far from the
 * one before it as its longest words need, and a new part was set down by its own words alone: a
 * store added under a service stood a little lower than the stores beside it. `lead` is where, from the
 * block's top-left, its own line is. A spot with no row near it, or none it can stand level with
 * clear of everything, stays where it is: levelled with an unrelated shape at the other end of the
 * view, a new part only lost the room its words needed.
 */
export function levelWithRow(
  view: DraftDocument,
  host: DraftNode,
  size: { width: number; height: number },
  direction: 'right' | 'down',
  spot: { x: number; y: number },
  lead: { x: number; y: number },
  intoGroup: string | undefined,
): { x: number; y: number } {
  const axis = direction === 'right' ? 'x' : 'y';
  const side = direction === 'right' ? 'width' : 'height';
  const ahead = spot[axis] >= host[axis] + host[side];
  if (!ahead && spot[axis] + size[side] > host[axis]) return spot;
  const away = ahead ? 1 : -1;
  const at = spot[axis] + lead[axis];
  const free = clearIn(view, size, intoGroup);
  const [across, breadth] = direction === 'right' ? (['y', 'height'] as const) : (['x', 'width'] as const);
  const beside = (n: DraftNode) => n[across] - (spot[across] + size[breadth]) <= LEVEL_ACROSS && spot[across] - (n[across] + n[breadth]) <= LEVEL_ACROSS;
  const steps = view.nodes
    .filter((n) => n.id !== host.id && n.type !== 'group' && !isNoteLike(n) && beside(n))
    .map((n) => Math.round(lineOf(n)[axis] - at))
    .filter((by) => by * away >= -LEVEL_NEARER && by * away <= LEVEL_FURTHER)
    .sort((a, b) => Math.abs(a) - Math.abs(b));
  for (const by of steps) {
    const level = { ...spot, [axis]: spot[axis] + by };
    if (free(level.x, level.y)) return level;
  }
  return spot;
}

/**
 * A free card for a spec — a note at its natural height, a code card big enough for its snippet (as a
 * paste makes one), a label as wide as its words — inside its boundary when it names one.
 */
export function noteNode(spec: NoteSpec, ctx: DescribeContext): DraftNode {
  // A label's `style.color` is its colour too, and the more specific of the two.
  const parent = { ...(spec.group ? { parentId: spec.group } : {}), ...(spec.color ? { accent: spec.color } : {}) };
  if (spec.type === 'code') {
    const code = spec.code ?? '';
    return createNode({ id: spec.id, type: 'code', x: 0, y: 0, code, language: spec.language ?? 'plaintext', ...naturalCodeSize(code, ctx), ...parent });
  }
  if (spec.type === 'text') {
    const node = createNode({ id: spec.id, type: 'text', x: 0, y: 0, text: spec.text, ...parent, ...spec.style });
    return { ...node, ...naturalTextSize(node, spec.text, ctx, { width: 40, height: DEFAULTS.textHeight }) };
  }
  return sizeToFit(createNode({ id: spec.id, type: 'note', x: 0, y: 0, text: spec.text, noteKind: spec.kind, ...parent }), ctx);
}

/** The attachment a spec folds into, under the spec's own id — sized as the card it detaches to. */
function attachmentFor(spec: NoteSpec, ctx: DescribeContext): Attachment {
  const accent = spec.color ? { accent: spec.color } : {};
  if (spec.type === 'code') {
    const code = spec.code ?? '';
    return createAttachment({ id: spec.id, type: 'code', code, language: spec.language ?? 'plaintext', ...naturalCodeSize(code, ctx), ...accent });
  }
  if (spec.type === 'text') return createAttachment({ id: spec.id, type: 'text', text: spec.text, ...accent });
  return createAttachment({ id: spec.id, type: 'note', text: spec.text, noteKind: spec.kind, ...accent });
}

/**
 * Folds a note onto an element or connector as a native attachment, under the note's own id so it
 * can be edited or removed by it later. Full is a refusal, never a trim.
 */
export function attachNote(host: { id: string; attachments?: Attachment[] } | undefined, kind: 'node' | 'edge', spec: NoteSpec): void {
  if (!host) return;
  if (!hasAttachmentRoom(host, kind)) {
    throw new AgentError('LIMIT_EXCEEDED', `"${host.id}" can't hold another attachment.`, {
      hint: 'Put the note beside it instead (about without attach), or remove an attachment first.',
      details: { id: spec.id },
    });
  }
  host.attachments = [...(host.attachments ?? []), attachmentFor(spec, measureContext())];
}

/** Notes beside what they're about when they say (placed clear of shapes and connectors, the way
 *  Intent Continuation places a companion); the rest in a column after the diagram. */
/**
 * A room's sequences, below everything else in it, side by side. A sequence is about the
 * architecture and not part of its graph: it takes no part in the layout above and moves nothing in it.
 */
function placeSequences(room: RoomSpec, placed: readonly DraftNode[], ctx: DescribeContext, advisories: string[]): DraftNode[] {
  if (room.sequences.length === 0) return [];
  const shapes = new Map(placed.map((n) => [n.id, n]));
  let x = placed.length ? Math.min(...placed.map((n) => n.x)) : 0;
  const y = placed.length ? Math.max(...placed.map((n) => n.y + n.height)) + GUTTER : 0;
  return room.sequences.map((spec) => {
    const node = { ...sequenceNode(spec, shapes, ctx, advisories), x: Math.round(x), y: Math.round(y) };
    x += node.width + GUTTER;
    return node;
  });
}

function placeNotes(room: RoomSpec, placed: DraftNode[], edges: DraftEdge[], width: number, height: number, direction: Direction, ctx: DescribeContext): DraftNode[] {
  const out: DraftNode[] = [];
  let loose = 0;
  // The connectors as they will be drawn, so a note never lands on one.
  const byId = new Map(placed.map((n) => [n.id, n]));
  const lines = edges.flatMap((edge) => {
    const drawn = drawnRoute(edge, placed, edges, undefined, byId);
    return drawn ? [drawn.points] : [];
  });
  for (const spec of room.notes) {
    if (spec.group || placed.some((n) => n.id === spec.id) || (spec.attachTo && !spec.near)) continue;
    const note = noteNode(spec, ctx);
    const host = spec.near ? [...placed, ...out].find((n) => n.id === spec.near) : undefined;
    const doc: DraftDocument = { ...createDocument(), nodes: [...placed, ...out] };
    // Beside what it is about, but never inside a boundary it doesn't belong to.
    const at = host ? placeBlock(doc, host, { width: note.width, height: note.height }, direction, undefined, 32, false, lines.length ? lines : [[]]) : undefined;
    if (at) {
      note.x = Math.round(at.x);
      note.y = Math.round(at.y);
    } else if (direction === 'right') {
      note.x = Math.round(width + GUTTER);
      note.y = Math.round(loose);
      loose += note.height + 24;
    } else {
      note.x = Math.round(loose);
      note.y = Math.round(height + GUTTER);
      loose += note.width + 24;
    }
    out.push(note);
  }
  return out;
}
