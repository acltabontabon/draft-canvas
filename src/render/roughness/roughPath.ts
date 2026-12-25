import { LIMITS } from '../../document/limits';
import { Lru } from '../../lib/lru';
import { bowControlPoint } from './roughRect';
import { jitter } from './seed';

interface PathSegment {
  cmd: string;
  nums: number[];
}

const NUMBER_RE = /-?\d*\.?\d+(?:[eE][-+]?\d+)?/g;

/**
 * `Z` is read as the line it draws, back to where its outline started, unless the outline is already
 * there. It used to be passed over, and a shape that leaves its last side to it was drawn by hand
 * with that side missing: every lozenge of a Cache, the triangle behind a Gateway.
 */
function parseSegments(d: string): PathSegment[] {
  const segments: PathSegment[] = [];
  const commandRe = /([MLQCZ])([^MLQCZ]*)/g;
  let start: { x: number; y: number } | undefined;
  let match: RegExpExecArray | null;
  while ((match = commandRe.exec(d))) {
    if (match[1] === 'Z') {
      const last = segments[segments.length - 1];
      if (!start || !last) continue;
      const at = segmentEndpoint(last);
      if (Math.hypot(at.x - start.x, at.y - start.y) > CLOSED) segments.push({ cmd: 'L', nums: [start.x, start.y] });
      continue;
    }
    const segment = { cmd: match[1]!, nums: (match[2]?.match(NUMBER_RE) ?? []).map(Number) };
    if (segment.cmd === 'M') start = segmentEndpoint(segment);
    segments.push(segment);
  }
  return segments;
}

/** How near its start an outline has to end to count as closed already: less than the pen is wide. */
const CLOSED = 0.05;

function segmentEndpoint(segment: PathSegment): { x: number; y: number } {
  const n = segment.nums;
  return { x: n[n.length - 2]!, y: n[n.length - 1]! };
}

/**
 * Perturbs an already-routed path's intermediate points (endpoints and control points alike),
 * leaving the very first and very last point exactly where `route.d` put them — a connector's
 * actual attachment coordinates never move, only the line drawn between them wobbles. Only
 * handles the `M`/`L`/`Q`/`C`, all-absolute-uppercase command set `edges/routing.ts` actually
 * produces (React Flow's own path builders plus the hand-built detour/step-corner paths), and the
 * `Z` a shape's outline closes with. `amplitude === 0 && bow === 0` is the identity
 * function, so Clean's line is byte-for-byte what it always was.
 *
 * `bow` is a second, independent pass: it adds a perpendicular mid-segment curve to every
 * straight `L` run by converting it into a `Q` through a new offset control point — it never
 * moves an existing point, only inserts one. This is what makes a `routing: 'straight'` connector
 * (a bare two-point `M ... L ...`, with no intermediate point for the `amplitude` pass above to
 * touch at all — its single point is simultaneously "first" and "last") wobble for the first
 * time; `Q`/`C` segments are left to the `amplitude` pass alone, since they're already curved.
 */
/** Pure in its inputs, and every connector re-renders far more often than its path changes (a
 *  selection, a lens, a playback step) — so each wobble is computed once, not on every render.
 *
 *  Sized for a whole diagram at the document limits: a connector draws up to three paths (its line,
 *  a second sketch stroke, a reply) and every shape outline comes through here too. At 4,096 one
 *  Sketch pass over 1,500 connectors evicted itself before it finished, so nothing was ever reused. */
const roughened = new Lru<string, string>(LIMITS.maxEdges * 3 + LIMITS.maxNodes);

/**
 * `cache: false` is for a path that will not be drawn again — a frame of a drag, whose route changes
 * every frame. Those still roughen exactly the same way; they just don't push the settled diagram's
 * paths out of the cache.
 */
export function roughenPath(d: string, seedId: string, amplitude: number, bow = 0, cache = true): string {
  if (amplitude === 0 && bow === 0) return d;
  const key = `${amplitude}|${bow}|${seedId}|${d}`;
  if (!cache) return roughened.get(key) ?? roughenPathUncached(d, seedId, amplitude, bow);
  return roughened.getOrCreate(key, () => roughenPathUncached(d, seedId, amplitude, bow));
}

function roughenPathUncached(d: string, seedId: string, amplitude: number, bow: number): string {
  const segments = parseSegments(d);
  if (segments.length === 0) return d;

  if (amplitude > 0) {
    const points: { segIndex: number; at: number }[] = [];
    segments.forEach((segment, segIndex) => {
      for (let i = 0; i + 1 < segment.nums.length; i += 2) points.push({ segIndex, at: i });
    });

    if (points.length > 1) {
      let seedIndex = 0;
      points.forEach((point, i) => {
        if (i === 0 || i === points.length - 1) return;
        const segment = segments[point.segIndex]!;
        segment.nums[point.at] = segment.nums[point.at]! + jitter(seedId, seedIndex, amplitude);
        segment.nums[point.at + 1] = segment.nums[point.at + 1]! + jitter(seedId, seedIndex + 1, amplitude);
        seedIndex += 2;
      });
    }
  }

  if (bow > 0) {
    // A large, disjoint seed-index band (starting at 1000) — well clear of anything the
    // `amplitude` pass above could reach even on the most elaborate detour path — so the two
    // passes can never accidentally correlate.
    let current = segmentEndpoint(segments[0]!);
    let bowIndex = 0;
    for (let s = 1; s < segments.length; s += 1) {
      const segment = segments[s]!;
      const end = segmentEndpoint(segment);
      if (segment.cmd === 'L') {
        const c = bowControlPoint(current, end, seedId, 1000 + bowIndex, bow);
        segment.cmd = 'Q';
        segment.nums = [c.x, c.y, end.x, end.y];
        bowIndex += 1;
      }
      current = end;
    }
  }

  return segments
    .map((segment) => `${segment.cmd}${segment.nums.map((value) => Math.round(value * 100) / 100).join(' ')}`)
    .join('');
}
