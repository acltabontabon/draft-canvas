import { useEffect, useState } from 'react';

/** How fast the view runs on, in screen pixels a second, while something is held right at its edge. */
const EDGE_PAN_SPEED = 600;
/** The display assumed until it has been timed: what almost every one draws at. */
const USUAL_RATE = 60;
/** Frames timed to learn how often this display draws. */
const FRAMES = 12;

/** What this display was found to draw a second, once per run of the app. */
let timed: number | null = null;

/** Frames a second, from when some were drawn. A busy page draws one late and never one early, so it
 *  is the short gaps that say it; the very shortest is left out, in case a clock was rounded. */
export function frameRate(drawnAt: readonly number[]): number {
  const gaps = drawnAt.slice(1).map((at, index) => at - drawnAt[index]!).sort((a, b) => a - b);
  const gap = gaps[1] ?? 1000 / USUAL_RATE;
  const rate = Math.min(240, Math.max(30, 1000 / Math.max(gap, 1)));
  return Math.abs(rate - USUAL_RATE) < 8 ? USUAL_RATE : Math.round(rate);
}

/**
 * How far the view moves in one frame while a shape or the end of a connector is held at its edge.
 *
 * React Flow counts that per frame, not per second, so a display that draws 120 frames a second ran
 * the view away at twice the speed of one that draws 60: 1,800 pixels a second, which nobody can stop
 * where they meant to, and the shape was let go of far from anything it belonged with.
 */
export function useEdgePanSpeed(): number {
  const [rate, setRate] = useState(timed ?? USUAL_RATE);
  useEffect(() => {
    if (timed !== null) return;
    const drawnAt: number[] = [];
    let frame = requestAnimationFrame(function drawn(now) {
      drawnAt.push(now);
      if (drawnAt.length <= FRAMES) frame = requestAnimationFrame(drawn);
      else setRate((timed = frameRate(drawnAt)));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return EDGE_PAN_SPEED / rate;
}
