/**
 * The room a Boundary keeps round what it holds, and growing one to keep it.
 *
 * Shared by the agent's layout (`agent/arrange.ts`, `agent/compose.ts`) and by what the editor
 * composes in one gesture (`resilience/plan.ts`): a shape put into a Boundary by either leaves the
 * Boundary the same air round its contents. It lived in `agent/` until the editor needed it too,
 * and one implementation is the rule.
 */
import { foldedAway, isFolded, shownNodes } from './folding';
import type { Bounds } from './geometry';
import { isHeld } from './held';
import { rectsOverlap, updateNode } from './operations';
import type { DraftDocument, DraftNode } from './types';

/** Left, right and bottom breathing room inside a boundary. */
export const BOUNDARY_PAD = 36;

/**
 * Top breathing room inside a boundary. `nodes/describe.ts`'s `group()` draws one header row —
 * marker, title and kind caption — ending at y 27 (the Domain tab and the Deployment rule sit on
 * that line), so this leaves a clear band of air between the header and the first child.
 */
export const BOUNDARY_HEADER = 56;

/**
 * The same, for a generic boundary (`boundaryPreset: 'boundary'`) — no marker and no kind caption
 * in `nodes/describe.ts`'s `BOUNDARY_STYLES`, just the title. Kept as its own named constant rather
 * than reused ad hoc: a boundary that wants a real title with nothing else in its header is a
 * real, nameable shape a future starter can reach for.
 */
export const BOUNDARY_HEADER_TITLE_ONLY = 44;

/** The air a Boundary keeps above its first child: less for one whose header is a title alone. */
export function boundaryHeaderRoom(group: { boundaryPreset?: string }): number {
  return group.boundaryPreset === 'boundary' ? BOUNDARY_HEADER_TITLE_ONLY : BOUNDARY_HEADER;
}

/** Grows every boundary above `id` (never shrinking one) so it holds its contents with its padding. */
export function fitGroups(view: DraftDocument, id: string): DraftDocument {
  let doc = view;
  let current = doc.nodes.find((n) => n.id === id)?.parentId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    const group = doc.nodes.find((n) => n.id === current);
    if (!group) break;
    const inside = doc.nodes.filter((n) => n.parentId === group.id);
    // A collapsed one is as big as its words, whatever is put in it.
    if (inside.length && !isFolded(group)) {
      const pad = BOUNDARY_PAD;
      const header = boundaryHeaderRoom(group);
      const minX = Math.min(group.x, ...inside.map((n) => n.x - pad));
      const minY = Math.min(group.y, ...inside.map((n) => n.y - header));
      const maxX = Math.max(group.x + group.width, ...inside.map((n) => n.x + n.width + pad));
      const maxY = Math.max(group.y + group.height, ...inside.map((n) => n.y + n.height + pad));
      doc = updateNode(doc, group.id, { x: minX, y: minY, width: maxX - minX, height: maxY - minY });
    }
    current = group.parentId;
  }
  return doc;
}

/**
 * How far inside a Boundary another has to stand, where the app drew it and nobody placed it there: with less
 * the two edges lie on one another, or one is drawn through the other's title. A shape needs none.
 */
const EDGES_APART = { side: 12, top: 32 };
const NO_AIR = { side: 0, top: 0 };

const holds = (outer: Bounds, inner: Bounds, air: typeof NO_AIR) =>
  inner.x - air.side >= outer.x &&
  inner.y - air.top >= outer.y &&
  inner.x + inner.width + air.side <= outer.x + outer.width &&
  inner.y + inner.height + air.side <= outer.y + outer.height;

/**
 * Grows the Boundaries round what was just put down, where it sticks out of one: a shape dropped over
 * the edge belongs to the Boundary, and drawn half out of it looked like a slip. Only one that sticks
 * out grows anything, so a shape set close to an edge on purpose leaves the edge where it is.
 *
 * Nothing shrinks, a locked Boundary stays as it is, and so does one that could only grow over a
 * shape that is not in it. A note or a line of text beside an edge is a remark, not a part.
 *
 * `made` says that what was put down is a Boundary the app drew round something, which has to keep
 * clear of the edges round it as well (`EDGES_APART`), as one that is grown here always does.
 */
export function growToHold(view: DraftDocument, ids: Iterable<string>, made = false): DraftDocument {
  let doc = view;
  const put = new Set(ids);
  const away = foldedAway(view.nodes);
  for (const id of put) {
    let inner = doc.nodes.find((node) => node.id === id);
    if (!inner || inner.type === 'note' || inner.type === 'text' || away.has(id)) continue;
    const seen = new Set<string>();
    let air = made ? EDGES_APART : NO_AIR;
    while (inner?.parentId && !seen.has(inner.parentId)) {
      const outer: DraftNode | undefined = doc.nodes.find((node) => node.id === inner!.parentId);
      // Carried along with what it holds, it was put down whole.
      if (!outer || isHeld(outer) || (put.has(outer.id) && inner.id === id) || holds(outer, inner, air)) break;
      seen.add(outer.id);
      const grown = grownRound(doc, outer, inner, air);
      if (!grown) break;
      doc = updateNode(doc, outer.id, grown);
      inner = doc.nodes.find((node) => node.id === outer.id);
      air = EDGES_APART;
    }
  }
  return doc;
}

/** `outer` grown to hold `inner`, on the sides it sticks out of (or comes nearer than `air`) alone: with its usual air, or as much as there is. */
function grownRound(doc: DraftDocument, outer: DraftNode, inner: DraftNode, air: typeof NO_AIR): Bounds | undefined {
  const parents = new Map(doc.nodes.map((node) => [node.id, node.parentId]));
  const under = (id: string, root: string) => {
    const seen = new Set<string>();
    for (let at: string | undefined = id; at && !seen.has(at); at = parents.get(at)) {
      if (at === root) return true;
      seen.add(at);
    }
    return false;
  };
  const strangers = shownNodes(doc.nodes).filter((node) => !under(node.id, outer.id) && !under(outer.id, node.id) && !rectsOverlap(node, outer));
  for (const share of [1, 0.35]) {
    const pad = Math.round(BOUNDARY_PAD * share);
    const left = inner.x - air.side < outer.x ? inner.x - pad : outer.x;
    const top = inner.y - air.top < outer.y ? inner.y - Math.round(boundaryHeaderRoom(outer) * share) : outer.y;
    const right = inner.x + inner.width + air.side > outer.x + outer.width ? inner.x + inner.width + pad : outer.x + outer.width;
    const bottom = inner.y + inner.height + air.side > outer.y + outer.height ? inner.y + inner.height + pad : outer.y + outer.height;
    const grown = { x: left, y: top, width: right - left, height: bottom - top };
    if (!strangers.some((node) => rectsOverlap(node, grown))) return grown;
  }
  return undefined;
}

/** The gap between two things a Boundary was asked to hold, one under the other or side by side. */
const INSIDE_GAP = 36;

/**
 * Where the next thing put into a Boundary goes: its first corner when it is empty, else under the
 * last thing in it (topics of a cluster read as a list) or beside it (`across`: what runs on a
 * compute cluster reads as a row). Another way is taken where it needs no more room than the Boundary
 * has and the first would, or where the first would push the Boundary, grown to hold it, over a shape
 * that is not in it. Past all of them the first way is kept: a Boundary that has to be moved is better
 * than a shape nobody can find.
 */
export function placeInside(view: DraftDocument, group: DraftNode, size: { width: number; height: number }, across = false): { x: number; y: number } {
  const members = view.nodes.filter((node) => node.parentId === group.id && node.type !== 'note' && node.type !== 'text');
  const header = boundaryHeaderRoom(group);
  if (members.length === 0) return { x: group.x + BOUNDARY_PAD, y: group.y + header };
  const left = Math.min(...members.map((node) => node.x));
  const top = Math.min(...members.map((node) => node.y));
  const last = members[members.length - 1]!;
  const under = { x: last.x + Math.round((last.width - size.width) / 2), y: Math.max(...members.map((node) => node.y + node.height)) + INSIDE_GAP };
  const beside = { x: Math.max(...members.map((node) => node.x + node.width)) + INSIDE_GAP, y: last.y + Math.round((last.height - size.height) / 2) };
  // A second row or column started where the first one is.
  const corner = across ? { x: left, y: under.y } : { x: beside.x, y: top };
  const ways = across ? [beside, corner, under] : [under, corner, beside];

  const inside = new Set([group.id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const node of view.nodes) if (node.parentId && inside.has(node.parentId) && !inside.has(node.id)) grew = Boolean(inside.add(node.id));
  }
  const above = new Set<string>();
  for (let at = group.parentId; at && !above.has(at); at = view.nodes.find((node) => node.id === at)?.parentId) above.add(at);
  const around = shownNodes(view.nodes).filter((node) => !inside.has(node.id) && !above.has(node.id));
  const clear = (at: { x: number; y: number }) => {
    const grown: Bounds = {
      x: Math.min(group.x, at.x - BOUNDARY_PAD),
      y: Math.min(group.y, at.y - header),
      width: Math.max(group.x + group.width, at.x + size.width + BOUNDARY_PAD) - Math.min(group.x, at.x - BOUNDARY_PAD),
      height: Math.max(group.y + group.height, at.y + size.height + BOUNDARY_PAD) - Math.min(group.y, at.y - header),
    };
    return !members.some((node) => rectsOverlap(node, { ...at, ...size })) && !around.some((node) => rectsOverlap(node, grown) && !rectsOverlap(node, group));
  };
  const roomy = (at: { x: number; y: number }) => at.x + size.width + BOUNDARY_PAD <= group.x + group.width && at.y + size.height + BOUNDARY_PAD <= group.y + group.height;
  const possible = ways.filter(clear);
  return possible.find(roomy) ?? possible[0] ?? ways[0]!;
}
