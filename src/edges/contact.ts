/**
 * A connector as it is drawn: its route, run on at each end until it touches the shape there
 * (`nodes/contact.ts`). Shared by both connector renderers, so a line meets the same point on the
 * canvas and in a picture.
 *
 * Only the drawn line. Where the words, the marks and the crossings go is worked out from the route
 * as it was, and all of it is still true: the line keeps its course and is a few pixels longer.
 */
import { touching, type Drawn } from '../nodes/contact';
import type { RoutedEdge } from './routing';

export interface TouchingLine {
  d: string;
  source: RoutedEdge['source'];
  target: RoutedEdge['target'];
}

const NUMBER = '(-?[\\d.]+(?:[eE][-+]?\\d+)?)';
const FIRST = new RegExp(`^M\\s*${NUMBER}[ ,]\\s*${NUMBER}`);
/** The point a path ends at, and the one before it. */
const LAST = new RegExp(`${NUMBER}[ ,]\\s*${NUMBER}\\s*$`);
const NEXT = new RegExp(`^\\s*L\\s*${NUMBER}[ ,]\\s*${NUMBER}`);

/** The direction from `a` to `b`, or `undefined` when they are one point. */
function headingTo(a: { x: number; y: number }, b: { x: number; y: number }): { x: number; y: number } | undefined {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  return length < 0.01 ? undefined : { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
}

/** `route` as it is drawn between the two drawings it joins, or the route itself when both of its ends are on them already. */
export function touchingLine(route: RoutedEdge, source: Drawn | null, target: Drawn | null): TouchingLine {
  if (!source && !target) return route;
  let d = route.d;

  const first = FIRST.exec(d);
  if (!first) return route;
  const afterFirst = d.slice(first[0].length);
  const next = NEXT.exec(afterFirst);
  const start = touching(route.source, source, next ? headingTo({ x: Number(next[1]), y: Number(next[2]) }, route.source) : undefined);
  // A straight first piece simply starts further back; a curve keeps its shape and is led into.
  if (start !== route.source) d = next ? `M${start.x} ${start.y}${afterFirst}` : `M${start.x} ${start.y}L${route.source.x} ${route.source.y}${afterFirst}`;

  const last = LAST.exec(d);
  if (!last) return route;
  const beforeLast = d.slice(0, last.index).trimEnd();
  const previous = beforeLast.endsWith('L') ? LAST.exec(beforeLast.slice(0, -1).trimEnd()) : null;
  const finish = touching(route.target, target, previous ? headingTo({ x: Number(previous[1]), y: Number(previous[2]) }, route.target) : undefined);
  if (finish !== route.target) d = previous ? `${d.slice(0, last.index)}${finish.x} ${finish.y}` : `${d}L${finish.x} ${finish.y}`;

  return d === route.d ? route : { d, source: start, target: finish };
}

/**
 * `d` as a press finds it: `short` of the ends that say so, or half way along a last piece shorter
 * than twice that. An end that comes in on a curve is left as it is.
 */
export function heldShort(d: string, short: number, ends: { source: boolean; target: boolean }): string {
  const pulled = (x: number, y: number, towards: RegExpExecArray): string => {
    const to = { x: Number(towards[1]), y: Number(towards[2]) };
    const heading = headingTo({ x, y }, to);
    const by = Math.min(short, Math.hypot(to.x - x, to.y - y) / 2);
    return heading ? `${x + heading.x * by} ${y + heading.y * by}` : `${x} ${y}`;
  };
  const first = ends.source ? FIRST.exec(d) : null;
  const next = first && NEXT.exec(d.slice(first[0].length));
  if (first && next) d = `M${pulled(Number(first[1]), Number(first[2]), next)}${d.slice(first[0].length)}`;
  const last = ends.target ? LAST.exec(d) : null;
  const beforeLast = last && d.slice(0, last.index).trimEnd();
  const previous = beforeLast?.endsWith('L') ? LAST.exec(beforeLast.slice(0, -1).trimEnd()) : null;
  return last && previous ? `${d.slice(0, last.index)}${pulled(Number(last[1]), Number(last[2]), previous)}` : d;
}
