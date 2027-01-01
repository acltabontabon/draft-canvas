import { isFloor } from '../document/folding';
import type { DraftNode } from '../document/types';
import { boundaryMarks } from '../nodes/describe';

/**
 * What the Boundaries in a view draw that a connector crosses and should not run along: their edges, the
 * rule under a header, and their titles.
 *
 * A Boundary is no obstacle (`obstacles.ts`): lines go in and out of it as they must. One drawn on top of
 * its edge is another matter. It disappears into the edge, or reads as a part of it, and with a subnet
 * in a network and a cluster in the subnet there is an edge every few pixels for it to land on, and a title
 * for it to be drawn through. So a shared trunk is put down beside such a line and not on it (`bundles.ts`),
 * and a connector's own run is moved off (`separation.ts`). Presentation only, like everything those decide.
 */
export interface BoundaryLine {
  /** Where it is across its direction, and what it spans along it. */
  coord: number;
  from: number;
  to: number;
  /** How far it reaches to either side of `coord`: nothing for an edge, half its height or width for a title. */
  half: number;
}

export interface BoundaryLines {
  upright: readonly BoundaryLine[];
  level: readonly BoundaryLine[];
}

/** Nearer an edge than this, a run beside it reads as the edge (`separation.ts`'s own `SAME_LINE`). */
const ON_LINE = 6;
/** A run that is moved off one keeps this far from every other: once moved, it should look it. */
export const BESIDE_LINE = 10;
/** What a run may share with an edge: turning a corner beside one is not running along it. Of a title, whichever way
 *  the run goes through it, nothing. */
const ALONG = 24;
const NONE: BoundaryLines = { upright: [], level: [] };
const byCoord = (a: BoundaryLine, b: BoundaryLine) => a.coord - b.coord;

export function boundaryLines(nodes: readonly DraftNode[]): BoundaryLines {
  const upright: BoundaryLine[] = [];
  const level: BoundaryLine[] = [];
  for (const node of nodes) {
    if (!isFloor(node)) continue;
    const { x, y, width, height } = node;
    const [right, bottom] = [x + width, y + height];
    const { behind, rule, title } = boundaryMarks(node);
    // A cluster has a second edge at its right and bottom, inside its box.
    for (const coord of behind ? [x, right, right - behind] : [x, right]) upright.push({ coord, from: y, to: bottom, half: 0 });
    for (const coord of behind ? [y, bottom, bottom - behind] : [y, bottom]) level.push({ coord, from: x, to: right, half: 0 });
    if (rule !== undefined) level.push({ coord: y + rule, from: x, to: right, half: 0 });
    if (!title) continue;
    const [left, top] = [x + title.x, y + title.y];
    level.push({ coord: top + title.height / 2, from: left, to: left + title.width, half: title.height / 2 });
    upright.push({ coord: left + title.width / 2, from: top, to: top + title.height, half: title.width / 2 });
  }
  return upright.length === 0 ? NONE : { upright: upright.sort(byCoord), level: level.sort(byCoord) };
}

const reaches = new WeakMap<readonly BoundaryLine[], number>();
/** The furthest any of `lines` reaches from its own place. */
function widest(lines: readonly BoundaryLine[]): number {
  let most = reaches.get(lines);
  if (most === undefined) reaches.set(lines, (most = lines.reduce((far, line) => Math.max(far, line.half), 0)));
  return most;
}

/** Whether two shapes with the same box give lines the same to stand clear of (`sameGeometry.ts`): a kind changed adds
 *  an edge or takes one away, and a name changed makes the title longer or shorter. */
export function sameFloor(a: DraftNode, b: DraftNode): boolean {
  if (!isFloor(a) || !isFloor(b)) return isFloor(a) === isFloor(b);
  const [one, other] = [boundaryMarks(a), boundaryMarks(b)];
  return one.behind === other.behind && one.rule === other.rule && one.title?.x === other.title?.x && one.title?.width === other.title?.width;
}

/** The one that a run at `coord`, from `from` to `to`, is drawn along: the nearest within `near` of it, or none. */
export function lineAlong(lines: readonly BoundaryLine[], coord: number, from: number, to: number, near = ON_LINE): BoundaryLine | undefined {
  // The first that could be near enough: they are in order, and there can be hundreds.
  const reach = near + widest(lines);
  let low = 0;
  for (let high = lines.length; low < high; ) {
    const middle = (low + high) >> 1;
    if (lines[middle]!.coord <= coord - reach) low = middle + 1;
    else high = middle;
  }
  let found: BoundaryLine | undefined;
  let nearest = near;
  for (let i = low; i < lines.length && lines[i]!.coord < coord + reach; i += 1) {
    const line = lines[i]!;
    const away = Math.abs(line.coord - coord) - line.half;
    if (away >= nearest || Math.min(to, line.to) - Math.max(from, line.from) < (line.half > 0 ? 1 : ALONG)) continue;
    found = line;
    nearest = away;
  }
  return found;
}
