import { roomsFor } from '../document/belonging';
import { growToHold } from '../document/boundaryFit';
import { suggestedSpot } from '../document/companion';
import { familyKindOf } from '../document/dataStoreGeometry';
import { capabilityFor, categoryOf, inferRelationship } from '../document/connectorSemantics';
import { relationshipCaptionLabel } from '../document/edgeSemantics';
import { BOUNDARY_HEADER_BAND } from '../document/boundaryHeader';
import { createEdge, createNode, defaultSizeFor } from '../document/factory';
import { isFloor, shownNodes } from '../document/folding';
import type { Bounds } from '../document/geometry';
import { incidenceOf } from '../document/incidence';
import {
  addNodes,
  anchorOffsetY,
  clearSpotNear,
  COMPANION_GAP,
  companionRegion,
  containsRect,
  reconcileMembership,
  type CompanionDirection,
} from '../document/operations';
import type { DraftDocument, DraftEdge, DraftNode, EdgeAnchor } from '../document/types';
import { connectorClearance } from '../edges/clearance';
import { recoveryBranchAnchor } from '../edges/compensationMarker';
import { LABEL_ARROW_CLEARANCE, chooseSides, type Rect } from '../edges/routing';
import { FONTS } from '../render/text/fonts';
import { getMeasurer } from '../render/text/measure';
import { derivedName } from './naming';
import { compassBetween, flowDirectionAt, siblingSlot } from './composition';
import type { Continuation, MaterializedContinuation } from './types';

export interface MaterializeOptions {
  /** Top-left for the fragment's first node — the drop point when the user chose where. It lands
   *  there, or on the closest spot to it that is clear of other shapes and leaves its connector room
   *  to be seen (`clearSpotNear`), and belongs to the boundary it lands in. Otherwise the node goes
   *  where `placeNear` would put a generated companion. */
  at?: { x: number; y: number };
  /**
   * `'automatic'` leaves the new connectors' ends unpinned, as a connector drawn by hand has them:
   * for a shape the person placed themselves by dragging a connector out to it (#180). A pin there
   * was one they never made, and it kept the side it was drawn on after the shapes moved, wrapping
   * round both boxes. The default pins connectors between shapes placed here, together.
   */
  ends?: 'automatic';
}

/**
 * Turns a continuation into the real nodes and connectors accepting it would add — positioned,
 * with ids, with every connector's semantics read from the capability matrix exactly as a
 * hand-drawn one would be. The preview draws this; the accept commits this; nothing is computed
 * twice, so what you see is what you get.
 *
 * Returns `undefined` when there is no clear place to put it. A suggestion that would land on
 * top of the user's own content is worse than no suggestion.
 */
export function materialize(
  doc: DraftDocument,
  continuation: Continuation,
  options: MaterializeOptions = {},
): MaterializedContinuation | undefined {
  const anchor = doc.nodes.find((n) => n.id === continuation.anchorId);
  if (!anchor) return undefined;
  const existing = new Map<string, DraftNode>();
  for (const ref of continuation.fragment.existing ?? []) {
    const node = doc.nodes.find((n) => n.id === ref.nodeId);
    if (!node) return undefined;
    existing.set(ref.key, node);
  }
  // What placement falls back to wherever the drawing gives no clear direction: the way the
  // anchor's own connectors meet it, right or below — what every continuation did before #181.
  const fallback = preferredDirection(doc, anchor);

  const byKey = new Map<string, DraftNode>();
  const resolve = (ref: string) => (ref === 'anchor' ? anchor : (byKey.get(ref) ?? existing.get(ref)));
  const nodes: DraftNode[] = [];
  // The way each node placed here went from its own host, so the next link of a chain carries on.
  const went = new Map<string, CompanionDirection | undefined>();
  const existingHosts = new Set<DraftNode>(existing.values());
  // The straight run from each host to the node placed beside it: this fragment's own lines, which a
  // later node of it must not sit on either. Cheap — boxes between centres, no routing.
  const ownLines: Bounds[] = [];
  let working = doc;
  let previous: DraftNode = anchor;

  for (const [index, spec] of continuation.fragment.nodes.entries()) {
    const size = defaultSizeFor(spec.type, familyKindOf(spec));
    // The connector into this node decides everything about where it goes: which shape it hangs
    // off, the relation it will carry, the caption that must fit, and which way the work there
    // already flows. Taken from this node's own connector — never the fragment's first — so a
    // chain whose links mean different things places each link by its own meaning.
    const inbound = continuation.fragment.edges.find((e) => e.to === spec.key);
    const hostForGap = inbound ? resolve(inbound.from) : undefined;
    const host = hostForGap ?? previous;
    const semantic = hostForGap ? (inbound?.semantic ?? capabilityFor(categoryOf(hostForGap), categoryOf(spec))?.defaultRelation) : undefined;
    const caption =
      semantic && hostForGap
        ? relationshipCaptionLabel(semantic, {
            deliveryAttempts: inbound?.deliveryAttempts,
            source: categoryOf(hostForGap),
            target: categoryOf(spec),
          })
        : undefined;

    const gap = gapForCaption(caption);
    const link = { host, node: { ...spec, ...size }, semantic: inbound?.semantic };
    // A shape already drawn is read for the flow through it; a node placed a moment ago by this
    // fragment has no connectors yet, so the chain carries on the way that node went.
    const direction = (went.has(host.id) ? went.get(host.id) : flowDirectionAt(doc, link)) ?? fallback;
    // A Worker for a Queue already drawn belongs with that Queue — and in that Queue's boundary. So
    // does what follows a shape put down by hand: with it, wherever that was.
    const member = existingHosts.has(host) || (options.at && index > 0) ? host : anchor;
    const { within, notIn } = roomsFor(working, member, spec);
    // The two ends of the connector into this node, level: its anchor is a Queue's tube or a Data
    // Store's glyph, not its box's middle, so top-aligning the boxes drew most suggestions' connectors
    // with a jog — and a jog is where a caption loses its room.
    const align = { host: anchorOffsetY(host), self: anchorOffsetY({ type: spec.type, serviceKind: spec.serviceKind, componentKind: spec.componentKind, ...size }) };
    // Where the connectors already drawn through here are, so a candidate that would sit on one
    // ranks behind a candidate that wouldn't. A preference only: see `PlaceNearOptions.avoid`.
    // `doc` has neither the nodes placed so far nor the fragment's own new connectors, so a chain is
    // never asked to dodge the connector it is about to draw to itself. It is also the document whose
    // routes the canvas already cached: a `working` that differs by a node re-routes every connector
    // in the diagram on each fragment node (half a second at 1000 nodes). The boundary's title row
    // is on the list too: a shape set down in it reads as part of the heading.
    const region = companionRegion(host, size, gap, { direction, align, notIn });
    const avoid = [...connectorClearance(doc, region), ...titleRowsOver(doc, region), ...ownLines];

    // A drop is where the person chose; otherwise the next slot of a steady row or column the
    // anchor's branches already stand in (#182), and only then the ordinary search.
    const byHand = index === 0 ? options.at : undefined;
    // Let go inside the boundary it was pulled from, it goes there: kept clear of that one, it was put
    // down outside, a long way from the pointer.
    const letGoInside = byHand && isFloor(host) && holds(host, { x: byHand.x + size.width / 2, y: byHand.y + size.height / 2 });
    const position: { x: number; y: number; parentId?: string } | undefined = byHand
      ? rounded(clearSpotNear(doc, { ...byHand, ...size }, letGoInside ? undefined : { from: host, beside: gap, below: COMPANION_GAP }))
      : ((index === 0 && host === anchor ? siblingSlot(doc, link, size, anchorOffsetY) : undefined) ??
          suggestedSpot(working, host, createNode({ ...spec, ...size, x: 0, y: 0 }), gap, { direction, within, notIn, avoid, align }));
    if (!position) return undefined;

    const derived = spec.text === undefined ? derivedName(hostForGap, spec) : undefined;
    const created = createNode({
      type: spec.type,
      x: position.x,
      y: position.y,
      z: anchor.z,
      text: spec.text ?? derived,
      accent: spec.accent,
      serviceKind: spec.serviceKind,
      databaseKind: spec.databaseKind,
      queueKind: spec.queueKind,
      actorKind: spec.actorKind,
      componentKind: spec.componentKind,
      deliveryRole: spec.deliveryRole,
      kindOrigin: spec.kindOrigin,
      // In the innermost of the anchor's boundaries it lies in, or the one that will grow round it — one
      // poking out of a boundary would otherwise *mean* membership it visibly hasn't.
      parentId: position.parentId ?? within.find((boundary) => containsRect(boundary, { ...position, ...size }))?.id,
    });
    // A derived name is still a default: it stays `auto`, so changing the kind renames it as usual.
    const textOrigin = spec.textOrigin ?? (derived !== undefined ? 'auto' : undefined);
    const named = textOrigin ? { ...created, textOrigin } : created;
    // Put down by hand it belongs to the boundary under it, by the rule a moved shape follows: chosen
    // from the picker inside one, it used to be left behind when that boundary was dragged.
    const node = byHand ? reconcileMembership(addNodes(working, [named]), [named.id]).nodes.at(-1)! : named;
    byKey.set(spec.key, node);
    nodes.push(node);
    went.set(node.id, compassBetween(host, node));
    ownLines.push(runBetween(host, node));
    working = growToHold(addNodes(working, [node]), [node.id]);
    previous = node;
  }

  const edges: DraftEdge[] = [];
  for (const spec of continuation.fragment.edges) {
    const from = resolve(spec.from);
    const to = resolve(spec.to);
    if (!from || !to) return undefined;
    const relationship = inferRelationship(from, to);
    const parent = spec.compensationFor ? doc.edges.find((edge) => edge.id === spec.compensationFor) : undefined;
    const linkedRecovery = spec.semantic === 'compensates' && parent && parent.semantic !== 'compensates';
    const parentTarget = linkedRecovery ? doc.nodes.find((node) => node.id === parent.target) : undefined;
    // A named semantic is the rule choosing among what the matrix offers (the engine has already
    // checked it's listed) — stamped explicit, as a starter's or the user's own pick would be, so
    // re-inference never quietly turns a compensation back into `calls`.
    edges.push(
      createEdge({
        source: from.id,
        target: to.id,
        ...relationship,
        ...(spec.semantic ? { semantic: spec.semantic } : {}),
        ...(linkedRecovery ? {
          compensationFor: parent.id,
          compensationVisible: true,
          compensationProtocol: parent.semantic === 'http' || parent.semantic === 'grpc' ? parent.semantic : 'calls' as const,
        } : {}),
        semanticsOrigin: spec.semantic ? 'explicit' : relationship ? 'inferred' : undefined,
        deliveryAttempts: spec.deliveryAttempts,
        // Pinned only between nodes placed here, together. A connector to a node the user drew
        // routes dynamically, like any connector drawn by hand to it — preview included. So does
        // every connector of a fragment the user dragged out themselves (`MaterializeOptions.ends`).
        ...(options.ends === 'automatic' || existing.has(spec.from) || existing.has(spec.to) ? {} : anchorsForPlacement(from, to)),
        ...(linkedRecovery && parent.source === from.id && parentTarget ? { sourceAnchor: recoveryBranchAnchor(parent, from, parentTarget, to) } : {}),
      }),
    );
  }

  // The sentence ends where the fragment's last connector lands: a chain's tail, or the existing
  // node a connect-only fragment reaches.
  const continueFromId = edges.at(-1)!.target;
  return { ...continuation, nodes, edges, continueFromId };
}

/** A plain `{x,y,width,height}` view of anything with those fields — `chooseSides` doesn't need a
 *  full `DraftNode`, and building a `DraftNode`-shaped object just to call it would be backwards. */
function toRect(n: Pick<DraftNode, 'x' | 'y' | 'width' | 'height'>): Rect {
  return { x: n.x, y: n.y, width: n.width, height: n.height };
}

/**
 * Which way the diagram is already flowing at `anchor`: predominantly left/right (horizontal) or
 * predominantly top/bottom (vertical), read from its existing edges' sides via the same
 * `chooseSides` a real connector's routing uses. A continuation with no direction of its own to
 * go on (a Topic with only an inbound publisher, say) continues the direction already established
 * around it instead of always defaulting rightward regardless of how the diagram is laid out.
 * Ties, and an anchor with no edges yet, default to `'right'` — today's only behaviour.
 */
function preferredDirection(doc: DraftDocument, anchor: DraftNode): CompanionDirection {
  let horizontal = 0;
  let vertical = 0;
  const { byId, incident } = incidenceOf(doc);
  for (const edge of incident(anchor.id)) {
    const fromAnchor = edge.source === anchor.id;
    const other = byId.get(fromAnchor ? edge.target : edge.source);
    if (!other) continue;
    const sides = fromAnchor ? chooseSides(toRect(anchor), toRect(other)) : chooseSides(toRect(other), toRect(anchor));
    const anchorSide = fromAnchor ? sides.source : sides.target;
    if (anchorSide === 'left' || anchorSide === 'right') horizontal += 1;
    else vertical += 1;
  }
  return vertical > horizontal ? 'below' : 'right';
}

/**
 * The anchors a continuation's own connector should be pinned to — computed once, here, and
 * carried on the created edge so the ghost that previews it and the edge that results from
 * accepting it resolve to the exact same route. Uses the same `chooseSides` real, hand-drawn
 * connectors resolve dynamically against, so a pinned continuation edge looks exactly like one
 * `chooseSides` would have picked anyway; the difference is only that this locks it in rather
 * than leaving both preview and real edge to (hopefully) agree by recomputing it twice.
 */
function anchorsForPlacement(
  source: Pick<DraftNode, 'x' | 'y' | 'width' | 'height' | 'type'>,
  target: Pick<DraftNode, 'x' | 'y' | 'width' | 'height' | 'type'>,
): { sourceAnchor: EdgeAnchor; targetAnchor: EdgeAnchor } {
  const { source: sourceSide, target: targetSide } = chooseSides(toRect(source), toRect(target));
  return {
    sourceAnchor: { side: sourceSide, offset: 0.5 },
    targetAnchor: { side: targetSide, offset: 0.5 },
  };
}

/**
 * Explicit anchors for the plain "companion placed directly to the right" case, and only that
 * case — used by `addConsumer`/`addDeadLetterQueue`, which (unlike Intent Continuation's own
 * `anchorsForPlacement` above) still want dynamic, unpinned routing everywhere else. Kept
 * unchanged and separate rather than folded into the general version, so generalizing continuation
 * edges' anchors doesn't also change those two commands' existing, already-tested behaviour.
 */
export function horizontalAnchorsFor(source: DraftNode, target: DraftNode): { sourceAnchor?: EdgeAnchor; targetAnchor?: EdgeAnchor } {
  // By the level their connector meets each of them at, which is what the companion was placed by.
  const apart = Math.abs(source.y + anchorOffsetY(source) - target.y - anchorOffsetY(target));
  const isHorizontal = apart <= 1 && target.x >= source.x + source.width;
  if (!isHorizontal) return {};
  return {
    // Pinning the side (not the offset) is all a queue-family end needs: routing itself lands a
    // left/right anchor on the tube band (`anchorBandOf`), so the plain midpoint is the glyph's.
    sourceAnchor: source.type === 'queue' ? { side: 'right', offset: 0.5 } : undefined,
    targetAnchor: target.type === 'queue' ? { side: 'left', offset: 0.5 } : undefined,
  };
}

/**
 * Clearance kept on each side of a connector's own caption, past what routing itself holds back.
 * Routing keeps a caption `LABEL_ARROW_CLEARANCE` clear of the arrowhead and, symmetrically about
 * the line's middle, of the shape at the other end — so the room a caption is laid out in is the gap
 * less twice that, and a gap of the caption's width plus 16 on each side left it four pixels of room,
 * which any jog took away and an ellipsis ("sends…") filled. 8 more than the arrow's clearance gives
 * the caption its whole width and 16 to spare on a straight run.
 */
const CAPTION_CLEARANCE = LABEL_ARROW_CLEARANCE + 8;

/**
 * How far apart a generated companion needs to land so its connector's own caption — "after 3
 * attempts", "consumes", … — fits in the gap without overlapping either node, given the plain
 * horizontal placement `placeNear` prefers puts the caption right in the middle of that gap.
 * Never smaller than the default companion spacing, so a short/absent caption keeps the compact
 * placement exactly as it was.
 */
export function gapForCaption(caption: string | undefined): number {
  if (!caption) return COMPANION_GAP;
  const width = getMeasurer().width(caption, FONTS.connectorCaption);
  return Math.max(COMPANION_GAP, width + CAPTION_CLEARANCE * 2);
}

const rounded = (at: { x: number; y: number }) => ({ x: Math.round(at.x), y: Math.round(at.y) });

const holds = (box: Bounds, at: { x: number; y: number }) => at.x > box.x && at.x < box.x + box.width && at.y > box.y && at.y < box.y + box.height;

/** The title row of every boundary reaching into `region`: a shape set down in one reads as part of
 *  the heading, whichever boundary it is — not only the anchor's own. */
function titleRowsOver(doc: DraftDocument, region: Bounds): Bounds[] {
  const rows: Bounds[] = [];
  for (const node of shownNodes(doc.nodes)) {
    if (!isFloor(node)) continue;
    const row = { x: node.x, y: node.y, width: node.width, height: BOUNDARY_HEADER_BAND };
    if (row.x < region.x + region.width && row.x + row.width > region.x && row.y < region.y + region.height && row.y + row.height > region.y) rows.push(row);
  }
  return rows;
}

/** The box a straight line from one shape's centre to another's runs through, a little thick. */
function runBetween(a: Bounds, b: Bounds): Bounds {
  const ax = a.x + a.width / 2;
  const ay = a.y + a.height / 2;
  const bx = b.x + b.width / 2;
  const by = b.y + b.height / 2;
  const x = Math.min(ax, bx) - 4;
  const y = Math.min(ay, by) - 4;
  return { x, y, width: Math.abs(bx - ax) + 8, height: Math.abs(by - ay) + 8 };
}
