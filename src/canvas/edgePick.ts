/**
 * Which connector a pointer is on — the one question clicking and hovering a connector both ask.
 *
 * The DOM alone answered it badly. Every connector draws a wide invisible hit path, but two other
 * things sat in front of it: a node's connection handles, each with an invisible hit ring pushed
 * *outward* off the node — exactly where connectors arrive, so the last stretch of every arrow and
 * the whole of a short one clicked a handle instead — and the hit paths of neighbouring connectors,
 * where the one painted last won however far it was from the pointer. Only the HTML label chip was
 * reliably clickable, because it sits in its own layer above everything.
 *
 * So the stack at the point (`elementsFromPoint`, which the browser answers with its own geometry)
 * is read top down: canvas chrome and node bodies still win, a handle ring outside its node's body
 * is looked through, and among every connector whose hit path is there, the nearest route wins
 * (`edges/nearest.ts`, the same measure drag-to-attach uses). Routes the pointer is equally close to
 * — a shared trunk, where several connectors draw the very same segment — come back together as
 * `tied`, in paint order, so a click can step through them.
 *
 * Nothing here scans the graph: the browser has already narrowed the question to the handful of
 * elements under one point, and only those connectors' own routes are measured.
 */
import { distanceToPath, type Point } from '../edges/nearest';

export type EdgeHitPart =
  /** The line itself, its arrowhead, or something drawn on it (a caption, a glyph). */
  | 'line'
  /** Its label chip, step badge, condition or reply label: clicking one selects the connector. */
  | 'label'
  /** One of its own controls (an attachment chip, an endpoint handle): hovered, never clicked through. */
  | 'control';

export interface EdgePick {
  id: string;
  part: EdgeHitPart;
  /** The connectors as close as `id` — `id` first, then the rest in paint order. At least `[id]`. */
  tied: string[];
  /** Set when `part` is `'label'` on a label several connectors share (see `labelGroups.ts`). */
  group?: string[];
}

/** Routes closer together than this, on screen, count as the same place: nobody can aim between them. */
const TIE_PX = 1;

const EDGE_SELECTOR = '.react-flow__edge[data-id]';
const OVERLAY_SELECTOR = '[data-edge-overlay]';
/** The bottom of the canvas's stack: nothing that can be clicked lies beneath it. */
const PANE_SELECTOR = '.react-flow__pane, .react-flow__background';
/** Canvas surfaces with nothing of their own to click: looked through, never a reason to stop. */
const BACKDROP_SELECTOR = '.react-flow__pane, .react-flow__renderer, .react-flow__viewport, .react-flow__edges, .react-flow__edgelabel-renderer, .react-flow__nodes, .react-flow__background';

function insideRect(clientX: number, clientY: number, element: Element): boolean {
  const box = element.getBoundingClientRect();
  return clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom;
}

/**
 * A node's element the pointer may look through to a connector underneath: a connection handle's
 * hit ring, or a side's, where it reaches past the node's own body, and a boundary's empty interior (a selected
 * boundary used to be lifted above the connectors inside it, which made every one of them
 * unclickable; `projection.ts` no longer lifts one, but a boundary given a high enough z still sits
 * above them). Anything else of a node — its body, a resize grip, a boundary's title, a collapsed boundary — is the node's.
 */
function seeThrough(element: Element, clientX: number, clientY: number): boolean {
  const node = element.closest('.react-flow__node');
  if (!node) return false;
  if (element.closest('.react-flow__handle, .dc-resize-line')) return !insideRect(clientX, clientY, node);
  const body = node.querySelector('.dc-node');
  if (body?.getAttribute('data-type') !== 'group' || body.hasAttribute('data-collapsed')) return false;
  if (element.closest('button, input, textarea, [contenteditable="true"], .react-flow__resize-control')) return false;
  return element === node || element === body || element instanceof SVGElement;
}

/** How far `aim` is from any of a connector's hit paths (a request/response connector has two). */
function distanceTo(edge: Element, aim: Point): number | null {
  let best: number | null = null;
  for (const path of edge.querySelectorAll('.dc-edge-hit')) {
    const d = path.getAttribute('d');
    const distance = d ? distanceToPath(aim, d) : null;
    if (distance !== null && (best === null || distance < best)) best = distance;
  }
  return best;
}

/**
 * Something with no connector to look through to — a node's body, its title, a resize grip: the loop
 * in `pickEdgeAt` would stop on it with nothing found. What that loop does with a stack's first element.
 */
function ownsThePoint(element: Element, clientX: number, clientY: number): boolean {
  if (element.closest(OVERLAY_SELECTOR) || element.closest(EDGE_SELECTOR)) return false;
  return !seeThrough(element, clientX, clientY) && !element.matches(BACKDROP_SELECTOR);
}

function overlayPick(overlay: Element, element: Element): EdgePick | null {
  const id = overlay.getAttribute('data-edge-overlay');
  if (!id) return null;
  // A bend handle sits on the line itself — at the middle of a run, where a click on a connector
  // usually lands — so a click on it (not a drag) is a click on the line.
  if (element.closest('.dc-edge-bend')) return { id, part: 'line', tied: [id] };
  // Its relationship caption is words drawn along the line, not a label to edit: a click on the line.
  if (element.closest('.dc-edge-caption')) return { id, part: 'line', tied: [id] };
  const label = element.closest('.dc-edge-label, .dc-edge-step, .dc-edge-meta, .dc-edge-response-label');
  if (!label) return { id, part: 'control', tied: [id] };
  const members = label.getAttribute('data-label-group');
  const group = members ? members.split(' ').filter(Boolean) : undefined;
  return { id, part: 'label', tied: [id], ...(group && group.length > 1 ? { group } : {}) };
}

/**
 * The connector at a screen point, or `null` when the point is on something else — a node, a panel,
 * a popover, an empty stretch of canvas.
 *
 * @param aim The same point in flow coordinates, the space every route's `d` is written in — or a
 *   function giving it, called only once a connector is actually under the pointer: converting means
 *   reading the canvas's box, a forced layout that most picks (a shape, empty canvas) never need.
 * @param zoom The canvas zoom, so "equally close" means the same thing on screen at every zoom.
 */
export function pickEdgeAt(clientX: number, clientY: number, aim: Point | (() => Point), zoom: number): EdgePick | null {
  // The topmost element alone settles the commonest cases — a shape's body, a panel — and the browser
  // finds it without visiting everything else at the point. The full stack means stroke-testing every
  // connector's hit path there: 20 ms a click on a large diagram, for an answer already known.
  const top = document.elementFromPoint(clientX, clientY);
  // A panel, toolbar or popover over the canvas: whatever it covers can't be seen or aimed at.
  if (!top || !top.closest('.react-flow') || top.closest('[class*="dc-popover"], .dc-context-menu')) return null;
  if (ownsThePoint(top, clientX, clientY)) return null;
  // Empty canvas on top: every connector's hit path paints above the pane, so none is here. The
  // commonest hover of all, and the full stack below is the expensive question — the browser
  // stroke-tests every hit path at the point.
  if (top.matches(PANE_SELECTOR)) return null;

  let flowAim: Point | null = typeof aim === 'function' ? null : aim;
  const aimPoint = () => (flowAim ??= (aim as () => Point)());
  const stack = document.elementsFromPoint(clientX, clientY);
  const candidates: { id: string; distance: number; order: number }[] = [];
  const seen = new Set<string>();
  for (const element of stack) {
    const overlay = element.closest(OVERLAY_SELECTOR);
    if (overlay) {
      // A connector's own chip above the lines: it names its connector outright. Below a line that
      // is already under the pointer, it is only something that line runs across.
      if (candidates.length > 0) break;
      return overlayPick(overlay, element);
    }
    const edge = element.closest(EDGE_SELECTOR);
    if (edge) {
      const id = edge.getAttribute('data-id');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      // Drawn on the line — a glyph — rather than the hit path around it: that connector.
      if (!element.classList.contains('dc-edge-hit') && candidates.length === 0 && element.closest('.dc-edge-glyph')) {
        return { id, part: 'line', tied: [id] };
      }
      const distance = distanceTo(edge, aimPoint());
      candidates.push({ id, distance: distance ?? Number.POSITIVE_INFINITY, order: candidates.length });
      continue;
    }
    if (seeThrough(element, clientX, clientY) || element.matches(BACKDROP_SELECTOR)) continue;
    // A node's body, or anything else that is its own thing to click: it is in front of whatever
    // connector runs beneath it, and it wins.
    break;
  }
  if (candidates.length === 0) return null;

  const nearest = Math.min(...candidates.map((candidate) => candidate.distance));
  const tolerance = TIE_PX / Math.max(zoom, 0.01);
  const tied = candidates
    .filter((candidate) => candidate.distance - nearest <= tolerance || (!Number.isFinite(nearest) && candidate.order === 0))
    .sort((a, b) => a.order - b.order)
    .map((candidate) => candidate.id);
  return { id: tied[0]!, part: 'line', tied };
}

/**
 * The connector a click selects, given what is under the pointer and what is selected already.
 * A second click on a spot several connectors share steps to the next of them, so each stays
 * reachable without a modifier; any other click takes the nearest (or the label's own connector).
 */
export function edgeToSelect(pick: EdgePick, selectedEdges: readonly string[]): string {
  const choices = pick.group ?? pick.tied;
  if (choices.length < 2 || selectedEdges.length !== 1) return pick.group ? choices[0]! : pick.id;
  const at = choices.indexOf(selectedEdges[0]!);
  return at < 0 ? (pick.group ? choices[0]! : pick.id) : choices[(at + 1) % choices.length]!;
}
