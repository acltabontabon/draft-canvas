import { isArchitecture } from './architectureShapes';
import { boundariesRound, holdsOutsiders, roomsFor, standsOutside } from './belonging';
import { BOUNDARY_PAD, growToHold } from './boundaryFit';
import { isFloor, shownNodes } from './folding';
import { isHeld } from './held';
import { makeRoom } from './makeRoom';
import { addNodes, againstBoundaries, anchorOffsetY, clearSpotsNear, COMPANION_GAP, containsRect, placeNear, rectsOverlap, tryPlaceNear, type PlaceNearOptions } from './operations';
import type { DraftDocument, DraftNode } from './types';

/**
 * Where a shape goes that is made beside another, or by its name with nothing pointed at.
 *
 * In the open that is the first free spot `placeNear` knows. In a Boundary what is added is usually part of
 * the same thing, and those spots are fixed: with no room for one inside, the choice was among spots
 * outside, and a connector made for a database in a subnet came down across the edge of the network round
 * it, the one place that says nothing true. So the Boundary makes the room: it grows round the new shape as
 * it does round one dropped over its edge, and where something stands in the way of that, what is past the
 * host moves along, as it does for a step put into a connector.
 */

export interface CompanionPlace {
  /** The document with room opened, or the one given where there was room. */
  doc: DraftDocument;
  x: number;
  y: number;
  /** The Boundary it goes in, which grows to hold it (`growToHold`) where it reaches over the edge. */
  parentId?: string;
}

const sizeOf = ({ width, height }: Pick<DraftNode, 'width' | 'height'>) => ({ width, height });

/** Whether every Boundary round it would hold `made` at a spot in `home`, each grown as a drop grows it. */
function holdsGrown(doc: DraftDocument, home: DraftNode, made: DraftNode, at: { x: number; y: number }): boolean {
  const node: DraftNode = { ...made, x: at.x, y: at.y, parentId: home.id };
  const grown = growToHold(addNodes(doc, [node]), [node.id]);
  let inner = node;
  for (const outer of boundariesRound(new Map(grown.nodes.map((entry) => [entry.id, entry])), node.id).reverse()) {
    if (!containsRect(outer, inner)) return false;
    inner = outer;
  }
  return true;
}

/**
 * The first spot beside `host` that is in its Boundary as it stands, else the first that would be once the
 * Boundary grew. What goes in front of the host stays in front: under it, the arrow would run backwards.
 */
export function spotInside(doc: DraftDocument, host: DraftNode, made: DraftNode, gap: number, options: PlaceNearOptions & { within: readonly DraftNode[] }): { x: number; y: number; parentId: string } | undefined {
  const [home] = options.within;
  if (!home) return undefined;
  const spots = (ranked: PlaceNearOptions) => clearSpotsNear(doc, host, sizeOf(made), gap, ranked).filter((spot) => options.direction !== 'left' || spot.x + spot.width <= host.x);
  // Growing, the nearest spot is the one: which lies outside today, or across an edge, says nothing any more.
  const spot = spots(options).find((at) => containsRect(home, at)) ?? (isHeld(home) ? undefined : spots({ ...options, within: undefined }).find((at) => holdsGrown(doc, home, made, at)));
  return spot && { x: Math.round(spot.x), y: Math.round(spot.y), parentId: home.id };
}

/**
 * Where a suggested shape is shown, or `undefined` with nowhere clear for it: wholly on one side of every
 * Boundary's edge where there is such a spot, in the one it lies in or visibly in none. Where every spot
 * crosses an edge it is one its Boundary would grow round, as it does when the suggestion is taken.
 */
export function suggestedSpot(doc: DraftDocument, host: DraftNode, made: DraftNode, gap: number, options: PlaceNearOptions & { within: readonly DraftNode[] }): { x: number; y: number; parentId?: string } | undefined {
  const at = tryPlaceNear(doc, host, sizeOf(made), gap, options);
  if (!at) return undefined;
  const lies = againstBoundaries(options.within, { ...at, ...sizeOf(made) });
  const grown = lies > options.within.length ? spotInside(doc, host, made, gap, options) : undefined;
  return grown ?? { ...at, ...(options.within[lies] ? { parentId: options.within[lies].id } : {}) };
}

/** The document with room beside `host` for `made` and its connector, on the side it goes. */
function withRoomBeside(doc: DraftDocument, host: DraftNode, made: DraftNode, gap: number, options: PlaceNearOptions & { within: readonly DraftNode[]; notIn: readonly DraftNode[] }): DraftDocument {
  const home = options.within[0]!;
  const left = options.direction === 'left';
  const edge = options.notIn.at(-1) ?? host;
  const line = left ? edge.x : edge.x + edge.width;
  const top = host.y + anchorOffsetY(host) - anchorOffsetY(made);
  const round = new Set([...options.within, ...options.notIn].map((node) => node.id));
  const row = shownNodes(doc.nodes).filter((node) => node.id !== host.id && !round.has(node.id) && node.y < top + made.height && node.y + node.height > top);
  const free = left
    ? line - Math.max(home.x + BOUNDARY_PAD, ...row.filter((node) => node.x + node.width <= line).map((node) => node.x + node.width + COMPANION_GAP))
    : Math.min(home.x + home.width - BOUNDARY_PAD, ...row.filter((node) => node.x >= line).map((node) => node.x - COMPANION_GAP)) - line;
  const short = Math.ceil(made.width + gap - free);
  return short > 0 ? makeRoom(doc, { axis: 'x', at: line, delta: short }) : doc;
}

/**
 * Where a shape an action makes goes: beside `host`, on the side the work runs, `gap` apart so their
 * connector's words fit, and in the host's Boundary where it can be.
 */
export function placeCompanion(doc: DraftDocument, host: DraftNode, made: DraftNode, gap: number, { direction = 'right', level = true }: { direction?: 'right' | 'left'; level?: boolean } = {}): CompanionPlace {
  const within = (view: DraftDocument, at: DraftNode) => ({
    ...roomsFor(view, at, made),
    direction,
    // On one level with what it hangs off, so the arrow between them runs straight: a tube's middle is
    // higher than a glyph's, and set down top to top the two were joined by a line with a step in it.
    ...(level ? { align: { host: anchorOffsetY(at), self: anchorOffsetY(made) } } : {}),
  });
  const options = within(doc, host);
  const spot = spotInside(doc, host, made, gap, options);
  if (spot) return { doc, ...spot };
  if (options.within[0] && !isHeld(options.within[0])) {
    const view = withRoomBeside(doc, host, made, gap, options);
    const moved = view.nodes.find((node) => node.id === host.id)!;
    const opened = view === doc ? undefined : spotInside(view, moved, made, gap, within(view, moved));
    if (opened) return { doc: view, ...opened };
  }
  const at = placeNear(doc, host, sizeOf(made), gap, options);
  const home = options.within.find((boundary) => containsRect(boundary, { ...at, ...sizeOf(made) }));
  return { doc, ...at, ...(home ? { parentId: home.id } : {}) };
}

/** How far from a shape a new one lands that an arrow is likely to join to it: room for the arrow with
 *  its words on it. A UX choice, not a rule. */
export const NEW_NEIGHBOUR_GAP = 120;

/**
 * Where someone or something goes that the Boundaries round `host` are drawn to leave out: beside the
 * outermost of them, level with its middle, on the side the work comes from.
 */
function spotOutside(doc: DraftDocument, made: DraftNode, host: DraftNode): { x: number; y: number; parentId?: string } | undefined {
  const round = [...boundariesRound(new Map(doc.nodes.map((node) => [node.id, node])), host.id), ...(isFloor(host) ? [host] : [])];
  const index = round.findIndex((boundary) => !holdsOutsiders(doc, boundary));
  const edge = round[index];
  if (!edge) return undefined;
  const within = round.slice(0, index).reverse();
  const at = placeNear(doc, edge, sizeOf(made), NEW_NEIGHBOUR_GAP, { direction: 'left', within, align: { host: edge.height / 2, self: anchorOffsetY(made) } });
  return { ...at, parentId: within.find((boundary) => containsRect(boundary, { ...at, ...sizeOf(made) }))?.id };
}

/**
 * Where a shape made without a gesture goes: by its key, from the palette, from the toolbar. The
 * top-left of `shape`, and the Boundary it joins where that is more than where it lies says.
 *
 * Under the pointer when it is over the canvas, near the one selected shape (`host`) when it is not,
 * and in the middle of the view otherwise. Wherever that is, a shape already there is not covered:
 * the new one goes beside it (`placeNear`).
 *
 * Under the pointer, pressing a shape's key again without moving the mouse once put each new shape
 * exactly on the one before. The middle used to be taken as it was, too: a diagram is opened with
 * its content fitted to the view, so the middle is where a shape most likely already is, and the
 * first "Add" from the palette, before the mouse had moved over the canvas, landed on top of it.
 *
 * With nothing pointed at, whoever calls on a system from outside is put outside it (`spotOutside`).
 *
 * Beside another part of the architecture it stands on one level with it, and far enough off for an
 * arrow between them to say something: a Service and then a Queue, by their keys, stood 32 px apart,
 * and the arrow drawn next was too short for its words.
 */
export function placeNewShape(
  doc: DraftDocument,
  shape: { width: number; height: number } & Partial<DraftNode>,
  where: { pointer?: { x: number; y: number }; host?: DraftNode; middle: { x: number; y: number } },
): { x: number; y: number; parentId?: string } {
  const size = sizeOf(shape);
  const beside = (host: DraftNode): { x: number; y: number; parentId?: string } => {
    const { type } = shape;
    if (!type || !isArchitecture({ type }) || !isArchitecture(host)) return placeNear(doc, host, size);
    const made = shape as DraftNode;
    const options = { ...roomsFor(doc, host, made), align: { host: anchorOffsetY(host), self: anchorOffsetY(made) } };
    const at = spotInside(doc, host, made, NEW_NEIGHBOUR_GAP, options) ?? placeNear(doc, host, size, NEW_NEIGHBOUR_GAP, options);
    // The middle of a tube is on a part of a pixel, and each step along a row rounds it: a Service, a
    // Queue and a Service left the second Service a pixel lower than the first.
    const twin = doc.nodes.find((node) => node.type === type && node.height === size.height && Math.abs(node.y - at.y) < 2);
    return twin ? { ...at, y: twin.y } : at;
  };
  const { host } = where;
  if (!where.pointer && shape.type && standsOutside({ type: shape.type, serviceKind: shape.serviceKind }) && !(host && standsOutside(host))) {
    const inWay = host ?? shownNodes(doc.nodes).findLast((node) => isFloor(node) && rectsOverlap(node, { ...where.middle, width: 1, height: 1 }));
    const spot = inWay && spotOutside(doc, shape as DraftNode, inWay);
    if (spot) return spot;
  }
  if (!where.pointer && host) return beside(host);
  const centre = where.pointer ?? where.middle;
  const spot = { x: centre.x - size.width / 2, y: centre.y - size.height / 2 };
  // A Boundary is not in the way: a shape put down inside one is the usual thing to do.
  const covered = shownNodes(doc.nodes).find((node) => !isFloor(node) && rectsOverlap(node, { ...spot, ...size }));
  return covered ? beside(covered) : spot;
}
