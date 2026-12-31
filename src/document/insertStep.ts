/**
 * Where a step goes when an action puts it into a connector that is already drawn: a Worker between a
 * queue and a topic, a pooler between a service and its database.
 *
 * Two shapes stand a caption apart, which leaves no room between them for a third shape and the two
 * captions it brings. Set down on the middle of the line regardless, it covered both ends and the
 * person had to pull the drawing apart by hand. So what stands past the connector moves along first,
 * by what the step needs and no more (`makeRoom`, the editor's own Make room, which a locked shape
 * stops as it always does).
 */

import { drawnFor, isFloor, shownNodes } from './folding';
import { isHeld } from './held';
import { makeRoom, type RoomAxis } from './makeRoom';
import { anchorOffsetY, clearSpotNear, containsRect, rectsOverlap } from './operations';
import type { DraftDocument, DraftEdge, DraftNode } from './types';

/** Room above and below a step in a line that runs down the page: its captions lie across the line. */
const DOWN_GAP = 64;
/** How far apart two ends may stand and still have the step between their levels, not on the target's. */
const NEARLY_LEVEL = 24;

export interface StepPlace {
  /** The document with the gap opened, or the one given where there was room. */
  doc: DraftDocument;
  x: number;
  y: number;
  /** The boundary both ends are in, which the step joins. */
  parentId?: string;
}

/**
 * The step stands between the outermost boundaries its two ends do not share: put inside one of them
 * it would be a part of it. `gaps` is how wide the words of each leg are, with their clearance.
 */
export function placeStep(doc: DraftDocument, edge: Pick<DraftEdge, 'source' | 'target'>, step: DraftNode, gaps: { into: number; out: number }): StepPlace {
  const nodeOf = (view: DraftDocument, id: string) => view.nodes.find((node) => node.id === id)!;
  const aboveOf = (id: string) => {
    const chain: string[] = [];
    for (let at = nodeOf(doc, id).parentId; at && !chain.includes(at); at = doc.nodes.find((node) => node.id === at)?.parentId) chain.push(at);
    return chain;
  };
  const [sourceIn, targetIn] = [aboveOf(edge.source), aboveOf(edge.target)];
  const shared = sourceIn.find((id) => targetIn.includes(id));
  const outermost = (id: string, chain: string[]) => chain[(shared ? chain.indexOf(shared) : chain.length) - 1] ?? id;
  const [fromId, toId] = [outermost(edge.source, sourceIn), outermost(edge.target, targetIn)];

  const start = (node: DraftNode, axis: RoomAxis) => (axis === 'x' ? node.x : node.y);
  const end = (node: DraftNode, axis: RoomAxis) => (axis === 'x' ? node.x + node.width : node.y + node.height);
  const [from, to] = [nodeOf(doc, fromId), nodeOf(doc, toId)];
  const apart = (axis: RoomAxis) => Math.max(start(to, axis) - end(from, axis), start(from, axis) - end(to, axis));
  const axis: RoomAxis = apart('y') >= 0 && apart('y') > apart('x') ? 'y' : 'x';

  const forward = start(from, axis) <= start(to, axis);
  const [nearId, farId] = forward ? [fromId, toId] : [toId, fromId];
  const words = axis === 'x' ? gaps : { into: DOWN_GAP, out: DOWN_GAP };
  const [before, after] = forward ? [words.into, words.out] : [words.out, words.into];
  const length = axis === 'x' ? step.width : step.height;
  const needed = length + before + after;
  const gap = apart(axis);
  const view = gap >= 0 && gap < needed ? makeRoom(doc, { axis, at: start(nodeOf(doc, farId), axis), delta: Math.ceil(needed - gap) }) : doc;

  const [near, far] = [nodeOf(view, nearId), nodeOf(view, farId)];
  const room = start(far, axis) - end(near, axis);
  // Any room to spare is shared out as the words are; one that could not be opened leaves it in the middle.
  const lead = room >= needed ? before + (room - needed) * (before / (before + after)) : (room - length) / 2;
  // Level with what the line is drawn to: an end inside a collapsed boundary is drawn at its card.
  const [source, target] = [nodeOf(view, drawnFor(view.nodes, edge.source)), nodeOf(view, drawnFor(view.nodes, edge.target))];
  const level = (a: number, b: number) => (Math.abs(a - b) <= NEARLY_LEVEL ? (a + b) / 2 : b);
  // Vertically it is the anchors that meet, not the boxes: a glyph's connection points are up on the
  // drawing, over its name, and a step centred by its box put a jog in both legs, where a caption
  // loses its room ("consumed by" was cut to "consum…").
  const wanted =
    axis === 'x'
      ? { x: end(near, axis) + lead, y: level(source.y + anchorOffsetY(source), target.y + anchorOffsetY(target)) - anchorOffsetY(step) }
      : { x: level(source.x + source.width / 2, target.x + target.width / 2) - step.width / 2, y: end(near, axis) + lead };
  const size = { width: step.width, height: step.height };
  const taken = shownNodes(view.nodes).some((node) => !isFloor(node) && rectsOverlap(node, { ...wanted, ...size }));
  const at = taken ? clearSpotNear(view, { ...wanted, ...size }) : wanted;
  const spot = { x: Math.round(at.x), y: Math.round(at.y) };
  const parent = shared ? nodeOf(view, shared) : undefined;
  // A boundary that cannot grow takes in only what already fits.
  return { doc: view, ...spot, ...(parent && (!isHeld(parent) || containsRect(parent, { ...spot, ...size })) ? { parentId: parent.id } : {}) };
}
