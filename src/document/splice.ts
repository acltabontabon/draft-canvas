/**
 * Putting a shape into the middle of a connector, and taking one back out of the middle of a line.
 * The two halves of the same edit: `A → B` with a Queue dropped on it becomes `A → Q → B`, and
 * deleting a Gateway from `Client → Gateway → API` with its lines kept gives `Client → API` again.
 * Both keep what was said about the connector — its label, attachments, flows and open points —
 * and both let the capability matrix decide what each new connector means, so a Queue spliced in
 * reads as an asynchronous command in and a consume out without anything here knowing that.
 */

import { linkedCompensations, retargetCompensations } from './compensation';
import { capabilityFor, categoryOf } from './connectorSemantics';
import { withoutJoin } from './evidence';
import { createEdge } from './factory';
import { mergeEdgesInFlows, spliceEdgeInFlows } from './flow';
import { createId } from './ids';
import { LIMITS } from './limits';
import { retargetOpenPoints } from './openPoints';
import { addEdges, removeElements, updateEdge } from './operations';
import { reinferIfEligible } from './reinfer';
import { copiesData, handsMessages } from './standing';
import type { DraftDocument, DraftEdge, DraftNode, DraftPoint } from './types';

/** Shapes that make sense standing in the middle of a connection: something a message passes
 *  through. Actors, boundaries, text, notes and code never do. */
const SPLICEABLE_TYPES: ReadonlySet<DraftNode['type']> = new Set(['service', 'database', 'queue', 'component', 'ellipse']);

export function canSpliceType(type: DraftNode['type']): boolean {
  return SPLICEABLE_TYPES.has(type);
}

/** Whether `nodeId` could be put into `edgeId` right now: both exist, the shape is a kind that
 *  passes messages on, it is neither end of the connector, and it isn't wired to either end
 *  already (the legs would duplicate a connector that exists). */
export function canSpliceInto(doc: DraftDocument, edgeId: string, nodeId: string): boolean {
  const edge = doc.edges.find((e) => e.id === edgeId);
  const node = doc.nodes.find((n) => n.id === nodeId);
  if (!edge || !node || !canSpliceType(node.type)) return false;
  if (edge.source === nodeId || edge.target === nodeId) return false;
  if (!doc.nodes.some((n) => n.id === edge.source) || !doc.nodes.some((n) => n.id === edge.target)) return false;
  return !doc.edges.some(
    (e) =>
      (e.source === edge.source && e.target === nodeId) ||
      (e.source === nodeId && e.target === edge.target),
  );
}

/** What was written about a connector, carried onto the leg that now tells it. Not the response
 *  fields: a shape in between makes the hop a relay, not a request with an answer. */
function carried(from: DraftEdge): Partial<DraftEdge> {
  const fields: Partial<DraftEdge> = {};
  if (from.label) fields.label = from.label;
  if (from.condition) fields.condition = from.condition;
  if (from.accent !== undefined) fields.accent = from.accent;
  if (from.cadence) fields.cadence = from.cadence;
  if (from.attachments) fields.attachments = from.attachments;
  if (from.details) fields.details = from.details;
  if (from.evidence) fields.evidence = from.evidence;
  if (from.kept) fields.kept = from.kept;
  return { ...fields, ...undoing(from) };
}

/** What makes a connector the undoing of another. Kept as the person drew it: what a refund is does
 *  not follow from the two shapes it now runs between. */
function undoing(edge: DraftEdge): Partial<DraftEdge> {
  if (edge.semantic !== 'compensates' || !edge.compensationFor) return {};
  const { compensationFor, compensationVisible, compensationName, compensationProtocol, compensationDescription } = edge;
  return {
    semantic: 'compensates',
    semanticsOrigin: 'explicit',
    compensationFor,
    ...(compensationVisible !== undefined ? { compensationVisible } : {}),
    ...(compensationName ? { compensationName } : {}),
    ...(compensationProtocol ? { compensationProtocol } : {}),
    ...(compensationDescription ? { compensationDescription } : {}),
  };
}

/**
 * The undoing a connector joined from `legs` takes over from them once `nodeId` has gone: only of a
 * connector that is still there, which its own other half is not, and none where something else undoes
 * either leg, since an undoing has nothing that undoes it.
 */
function undoingAcross(doc: DraftDocument, nodeId: string, legs: readonly DraftEdge[]): Partial<DraftEdge> {
  const stays = (edge: DraftEdge | undefined) => edge !== undefined && edge.source !== nodeId && edge.target !== nodeId;
  if (legs.some((leg) => linkedCompensations(doc.edges, leg.id).some(stays))) return {};
  const leg = legs.find((one) => one.compensationFor && stays(doc.edges.find((edge) => edge.id === one.compensationFor)));
  return leg ? undoing(leg) : {};
}

/**
 * What `said` says of one kind of connector only (a hand-off's delivery guarantee, whether a write
 * waits for its copy, the attempts before a dead letter), put on whichever of `legs` is that kind now
 * that each has its meaning. A guarantee follows the hand-off to the leg that still is one; with none
 * left there is nothing for it to be about.
 */
function withClaims(doc: DraftDocument, legs: readonly string[], said: Pick<DraftEdge, 'delivery' | 'replicationMode' | 'deliveryAttempts'>): DraftDocument {
  if (!said.delivery && !said.replicationMode && !said.deliveryAttempts) return doc;
  const nodeOf = (id: string) => doc.nodes.find((node) => node.id === id);
  const edges = legs.flatMap((id) => doc.edges.find((edge) => edge.id === id) ?? []);
  let next = doc;
  const claim = (patch: Partial<DraftEdge>, reads: (edge: DraftEdge) => boolean) => {
    const leg = edges.find(reads);
    if (leg) next = updateEdge(next, leg.id, patch);
  };
  if (said.delivery) claim({ delivery: said.delivery }, (edge) => handsMessages(edge, nodeOf(edge.source), nodeOf(edge.target)));
  if (said.replicationMode) claim({ replicationMode: said.replicationMode }, copiesData);
  if (said.deliveryAttempts) claim({ deliveryAttempts: said.deliveryAttempts }, (edge) => edge.semantic === 'deadLetters');
  return next;
}

/**
 * What somebody chose a connector to mean, kept on the leg into a database proxy. A proxy passes on
 * what it is given: a service that reads from the database still reads from it, through the pooler.
 * Any other step does something of its own with what arrives, and the legs say what.
 */
function chosen(doc: DraftDocument, from: DraftEdge, nodeId: string): Partial<DraftEdge> {
  if (from.semantic === undefined || from.semanticsOrigin !== 'explicit') return {};
  const [source, step] = [from.source, nodeId].map((id) => doc.nodes.find((node) => node.id === id)!);
  if (categoryOf(step!) !== 'databaseProxy' || !capabilityFor(categoryOf(source!), 'databaseProxy')?.relations.includes(from.semantic)) return {};
  return { semantic: from.semantic, semanticsOrigin: 'explicit' };
}

/**
 * `edge` with one end moved to another shape, as a connector of its own: a leg of what it was, with
 * everything that was said about it. Not where its line ran, or where on the shape it left it was
 * pinned, nor that a person joined its two references, which was said of the ends it had.
 */
export function legOf(edge: DraftEdge, ends: { source?: string; target?: string }): DraftEdge {
  const leg: DraftEdge = { ...withoutJoin(edge), ...ends, id: createId('e') };
  delete leg.waypoints;
  delete leg.captionAt;
  if (ends.source !== undefined) delete leg.sourceAnchor;
  if (ends.target !== undefined) delete leg.targetAnchor;
  return leg;
}

/**
 * `A → B` becomes `A → node → B`. The leg into the node carries the connector's label, how often it
 * runs, its attachments, details and evidence; both are proposed if it was; the ends that did not
 * move stay where they were pinned, or on the lifeline they were on; flows that told `A → B`
 * now tell both legs; an open point about the connector, and what undoes it, move onto the first leg.
 * Each leg's meaning is inferred from what it now joins, through Junctions too, but for one somebody
 * chose that a database proxy passes on (`chosen`). Returns the document unchanged when the splice isn't possible
 * (`canSpliceInto`), and the ids of both legs otherwise.
 */
export function spliceNodeIntoEdge(
  doc: DraftDocument,
  edgeId: string,
  nodeId: string,
  bends: readonly [DraftPoint[], DraftPoint[]] = [[], []],
): { doc: DraftDocument; legs: [string, string] | null } {
  if (!canSpliceInto(doc, edgeId, nodeId)) return { doc, legs: null };
  const edge = doc.edges.find((e) => e.id === edgeId)!;
  const proposed = edge.proposed ? { proposed: true as const } : {};
  const into: DraftEdge = { ...createEdge({ source: edge.source, target: nodeId, directed: edge.directed, routing: edge.routing }), ...chosen(doc, edge, nodeId), ...carried(edge), ...proposed, ...(edge.sourceAnchor ? { sourceAnchor: edge.sourceAnchor } : {}), ...(bends[0].length ? { waypoints: bends[0] } : {}) };
  const out: DraftEdge = { ...createEdge({ source: nodeId, target: edge.target, directed: edge.directed, routing: edge.routing }), ...proposed, ...(edge.targetAnchor ? { targetAnchor: edge.targetAnchor } : {}), ...(bends[1].length ? { waypoints: bends[1] } : {}) };
  // Replacements are added and spliced into flow steps *before* the original goes, so a flow keeps
  // its beat instead of `removeElements` pruning it.
  let next = addEdges(doc, [into, out]);
  next = spliceEdgeInFlows(next, edgeId, [into.id, out.id]);
  next = retargetOpenPoints(next, { kind: 'edge', id: edgeId }, { kind: 'edge', id: into.id });
  next = retargetCompensations(next, edgeId, into.id);
  next = removeElements(next, [], [edgeId]);
  // Inferred once the old connector is gone, so a Junction resolves through the legs, not it.
  next = reinferIfEligible(next, into.id);
  next = reinferIfEligible(next, out.id);
  return { doc: withClaims(next, [into.id, out.id], edge), legs: [into.id, out.id] };
}

/** Why a shape can't be taken out with its lines joined: no single way to join them, or a joined
 *  connector that couldn't hold the attachments both of its legs carry. */
export type BridgeProblem = 'many-to-many' | 'attachments';

interface Bridge {
  incoming: DraftEdge;
  outgoing: DraftEdge;
}

/** The connectors a shape has on each side, ignoring a loop on itself. */
function sidesOf(doc: DraftDocument, nodeId: string) {
  const incoming = doc.edges.filter((e) => e.target === nodeId && e.source !== nodeId);
  const outgoing = doc.edges.filter((e) => e.source === nodeId && e.target !== nodeId);
  return { incoming, outgoing };
}

/** Whether `inEdge` and `outEdge` become a connector of their own: not a way back to where the line
 *  came from, and not a pair that is already connected. */
function joins(doc: DraftDocument, inEdge: DraftEdge, outEdge: DraftEdge): boolean {
  return inEdge.source !== outEdge.target && !doc.edges.some((e) => e.source === inEdge.source && e.target === outEdge.target);
}

/** Whether the connector joining these legs would carry more attachments than a connector holds.
 *  It carries every one of both legs', so such a join is refused rather than trimmed, as attaching
 *  to a full connector is: the next open would keep the first ones and drop the rest for good. */
function overfull(inEdge: DraftEdge, outEdge: DraftEdge): boolean {
  return (inEdge.attachments?.length ?? 0) + (outEdge.attachments?.length ?? 0) > LIMITS.maxAttachmentsPerEdge;
}

/**
 * Which of `nodeIds` can't be removed with their lines joined: those with several ways in *and*
 * several ways out, since joining every one to every other would invent connections nobody drew,
 * and those whose joined connector couldn't hold every attachment its two legs carry.
 */
export function bridgeProblems(doc: DraftDocument, nodeIds: readonly string[]): string[] {
  return nodeIds.filter((id) => problemOf(doc, id) !== null);
}

function problemOf(doc: DraftDocument, nodeId: string): BridgeProblem | null {
  const { incoming, outgoing } = sidesOf(doc, nodeId);
  if (incoming.length > 1 && outgoing.length > 1) return 'many-to-many';
  return incoming.some((inEdge) => outgoing.some((outEdge) => overfull(inEdge, outEdge) && joins(doc, inEdge, outEdge)))
    ? 'attachments'
    : null;
}

/**
 * Removes `nodeIds` and joins the lines through each one back up: `A → G → B` leaves `A → B`.
 * A shape with one way in and several out (or the reverse) is joined to each of them. Removed one
 * at a time, so a chain of selected shapes (`A → G1 → G2 → B`) joins all the way through. The new
 * connector keeps the incoming leg's label (or the outgoing one's, when only that had one) and how
 * often it runs, both legs' attachments, flow steps, open points and what undoes either, is proposed
 * if either was, and has its meaning inferred from what it now joins. A pair that is already connected isn't connected twice. Everything else about removal is
 * `removeElements`'s, so a boundary's contents and the shapes' own open points go as with Delete.
 * Returns `null` when a shape can't be joined unambiguously, or when a joined connector couldn't
 * hold every attachment its legs carry (`bridgeProblems`).
 */
export function removeAndBridge(
  doc: DraftDocument,
  nodeIds: readonly string[],
): { doc: DraftDocument; joined: number } | null {
  const result = bridgeThrough(doc, nodeIds);
  return 'problem' in result ? null : result;
}

/** `removeAndBridge`, saying why it can't when it can't: what a refusal tells the person. The reason
 *  is the one that stopped it, so a chain whose notes only add up past the limit as it is joined
 *  through isn't told its shapes have too many ways in and out, as a check of each shape alone said. */
export function bridgeThrough(
  doc: DraftDocument,
  nodeIds: readonly string[],
): { doc: DraftDocument; joined: number } | { problem: BridgeProblem } {
  for (const id of nodeIds) {
    const problem = problemOf(doc, id);
    if (problem) return { problem };
  }
  let next = doc;
  let joined = 0;
  const merged: { id: string; said: Parameters<typeof withClaims>[2] }[] = [];
  for (const nodeId of nodeIds) {
    if (!next.nodes.some((n) => n.id === nodeId)) continue;
    const { incoming, outgoing } = sidesOf(next, nodeId);
    // Joining an earlier shape of the selection can give a later one several ways in as well as
    // out; that one is just as ambiguous as if it had been drawn so.
    if (incoming.length > 1 && outgoing.length > 1) return { problem: 'many-to-many' };
    const bridges: Bridge[] = incoming.flatMap((inEdge) => outgoing.map((outEdge) => ({ incoming: inEdge, outgoing: outEdge })));
    // The ids this shape's joined connectors already carry. The leg every bridge shares (the one way
    // in, or the one way out) is copied onto each of them, and a copy gets an id of its own, as a
    // paste's does. A load keeps ids unique per connector only, so the same id on two would last,
    // and whatever finds an attachment by its id (an agent's `read_attachment`) would always answer
    // from the first.
    const given = new Set<string>();
    for (const { incoming: inEdge, outgoing: outEdge } of bridges) {
      if (!joins(next, inEdge, outEdge)) continue;
      // Asked again here, as above for many-to-many: a chain adds up as it is joined through, so a
      // later shape's way in can be a connector that already carries an earlier one's two legs.
      if (overfull(inEdge, outEdge)) return { problem: 'attachments' };
      const label = inEdge.label ?? outEdge.label;
      const attachments = [...(inEdge.attachments ?? []), ...(outEdge.attachments ?? [])].map((attachment) => {
        if (!given.has(attachment.id)) {
          given.add(attachment.id);
          return attachment;
        }
        return { ...attachment, id: createId('a') };
      });
      const edge: DraftEdge = {
        ...createEdge({
          source: inEdge.source,
          target: outEdge.target,
          directed: inEdge.directed || outEdge.directed,
          routing: inEdge.routing,
          label,
          condition: inEdge.condition ?? outEdge.condition,
          accent: inEdge.accent ?? outEdge.accent,
        }),
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(inEdge.details ?? outEdge.details ? { details: inEdge.details ?? outEdge.details } : {}),
        ...(inEdge.cadence ?? outEdge.cadence ? { cadence: inEdge.cadence ?? outEdge.cadence } : {}),
        ...(inEdge.proposed || outEdge.proposed ? { proposed: true } : {}),
        ...undoingAcross(next, nodeId, [inEdge, outEdge]),
      };
      next = addEdges(next, [edge]);
      next = mergeEdgesInFlows(next, inEdge.id, outEdge.id, edge.id);
      next = retargetOpenPoints(next, { kind: 'edge', id: inEdge.id }, { kind: 'edge', id: edge.id });
      next = retargetOpenPoints(next, { kind: 'edge', id: outEdge.id }, { kind: 'edge', id: edge.id });
      next = retargetCompensations(retargetCompensations(next, inEdge.id, edge.id), outEdge.id, edge.id);
      merged.push({
        id: edge.id,
        said: {
          delivery: inEdge.delivery ?? outEdge.delivery,
          replicationMode: inEdge.replicationMode ?? outEdge.replicationMode,
          deliveryAttempts: inEdge.deliveryAttempts ?? outEdge.deliveryAttempts,
        },
      });
      joined += 1;
    }
    next = removeElements(next, [nodeId], []);
  }
  // Inferred last, against the finished graph: a joined connector may run through a Junction
  // whose other side was only joined up later in the loop.
  for (const { id } of merged) next = reinferIfEligible(next, id);
  for (const { id, said } of merged) next = withClaims(next, [id], said);
  return { doc: next, joined };
}
