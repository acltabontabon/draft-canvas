import type { DraftPoint } from '../document/types';
import { LIMITS } from '../document/limits';
import { flattenPath } from './routing';
import { isLevel } from './waypoints';

/** A run shorter than this, in screen pixels, is too short to grab without hiding its own line. */
export const MIN_HANDLE_RUN_PX = 18;

export type BendHandle =
  /** A stepped connector's run, slid sideways. `index` is the run's start in `polyline`. */
  | { kind: 'run'; index: number; level: boolean; x: number; y: number }
  /** A straight or curved connector's bend, moved freely; removed with a double-click. */
  | { kind: 'bend'; index: number; x: number; y: number }
  /** Between two of a straight or curved connector's points: dragging it adds a bend there. */
  | { kind: 'add'; index: number; x: number; y: number };

/** `zoom` rounded to a sixteenth of an octave: relative steps, so it never rounds to zero far out. */
export function quantizedZoom(zoom: number): number {
  return zoom > 0 ? 2 ** (Math.round(Math.log2(zoom) * 16) / 16) : 1;
}

/**
 * Where a selected connector's bend handles go on the line as drawn, in flow units. Shared by the
 * handles themselves (`canvas/EdgeBendHandles.tsx`) and by the popover placement that must keep
 * clear of them, so the two can never disagree about where a handle is.
 */
export function handlesFor(polyline: readonly DraftPoint[], stepped: boolean, d: string, minRun: number): BendHandle[] {
  const handles: BendHandle[] = [];
  if (stepped) {
    for (let i = 0; i < polyline.length - 1; i += 1) {
      const a = polyline[i]!;
      const b = polyline[i + 1]!;
      const level = isLevel(a, b);
      if (level === undefined || Math.hypot(b.x - a.x, b.y - a.y) < minRun) continue;
      handles.push({ kind: 'run', index: i, level, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    }
    return handles;
  }
  const curve = flattenPath(d);
  // Ends are not bends: at the cap a new one would push the last bend out.
  const full = polyline.length - 2 >= LIMITS.maxWaypointsPerEdge;
  for (let i = 0; !full && i < polyline.length - 1; i += 1) {
    const a = polyline[i]!;
    const b = polyline[i + 1]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) < minRun * 2) continue;
    // On the line itself: a curve's chord midpoint is off it, so take the drawn point nearest that.
    const mid = nearestOn(curve, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    handles.push({ kind: 'add', index: i, x: mid.x, y: mid.y });
  }
  for (let i = 1; i < polyline.length - 1; i += 1) handles.push({ kind: 'bend', index: i - 1, x: polyline[i]!.x, y: polyline[i]!.y });
  return handles;
}

function nearestOn(points: readonly DraftPoint[], target: DraftPoint): DraftPoint {
  let best = target;
  let bestDistance = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((target.x - a.x) * dx + (target.y - a.y) * dy) / lengthSq));
    const p = { x: a.x + dx * t, y: a.y + dy * t };
    const distance = (p.x - target.x) ** 2 + (p.y - target.y) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = p;
    }
  }
  return best;
}
