import { describe, expect, it } from 'vitest';
import {
  CAMERA_MS,
  CONTEXTUAL_MAX_MS,
  CONTEXTUAL_MIN_MS,
  FEEDBACK_MS,
  FLIGHT_MAX_MS,
  FLIGHT_MIN_MS,
  GLIDE_MAX_MS,
  GLIDE_MIN_MS,
  JUMP_MS,
  SCOPE_MS,
  easeInOut,
  easeOut,
  flightMs,
  glideMs,
  scopeEase,
} from '../src/camera/moves';
import { centredIn, inView, inside, onScreen, usableArea } from '../src/camera/view';

/**
 * The camera's one vocabulary (`camera/moves.ts`) and its rectangle arithmetic (`camera/view.ts`).
 * What uses them is tested where it lives (`presentation-framing`, `junctions/navigation`,
 * `depth-camera`); this holds the numbers themselves, so a tier cannot drift without a test saying so.
 */
describe('the named moves', () => {
  it('are the durations each move has always taken', () => {
    expect(FEEDBACK_MS).toBe(120);
    expect([CONTEXTUAL_MIN_MS, CONTEXTUAL_MAX_MS]).toEqual([160, 220]);
    expect(CAMERA_MS).toEqual({ nudge: 320, cut: 440, overview: 520, resize: 240, zoom: 160, reveal: 200, follow: 220, reader: 240, dock: 360, seek: 420 });
    expect(JUMP_MS).toBe(1);
    expect([GLIDE_MIN_MS, GLIDE_MAX_MS]).toEqual([180, 300]);
    expect([FLIGHT_MIN_MS, FLIGHT_MAX_MS]).toEqual([300, 850]);
    expect(SCOPE_MS).toBe(640);
  });

  it('grow a glide and a flight with the distance, within their limits', () => {
    expect(glideMs(0)).toBe(GLIDE_MIN_MS);
    expect(glideMs(0.45)).toBe(240);
    expect(glideMs(0.9)).toBe(GLIDE_MAX_MS);
    expect(glideMs(5)).toBe(GLIDE_MAX_MS);
    expect(flightMs(0)).toBe(FLIGHT_MIN_MS);
    expect(flightMs(2)).toBe(460);
    expect(flightMs(100)).toBe(FLIGHT_MAX_MS);
  });

  it('never bounce: every curve starts at 0, ends at 1 and stays between them', () => {
    for (const ease of [easeOut, easeInOut, scopeEase]) {
      expect(ease(0)).toBeCloseTo(0);
      expect(ease(1)).toBeCloseTo(1);
      let previous = 0;
      for (let i = 1; i <= 100; i += 1) {
        const value = ease(i / 100);
        expect(value).toBeGreaterThanOrEqual(previous);
        expect(value).toBeLessThanOrEqual(1 + 1e-9);
        previous = value;
      }
    }
  });
});

describe('what a camera shows', () => {
  const view = { width: 1000, height: 600 };
  const camera = { x: 100, y: 50, zoom: 2 };
  const box = { x: 10, y: 20, width: 100, height: 40 };

  it('puts a box of the diagram on screen', () => {
    expect(onScreen(box, camera)).toEqual({ x: 120, y: 90, width: 200, height: 80 });
  });

  it('leaves chrome its room', () => {
    expect(usableArea(view, { top: 60, right: 40, bottom: 100, left: 40 })).toEqual({ x: 40, y: 60, width: 920, height: 440 });
    expect(usableArea({ width: 50, height: 50 }, { top: 60, right: 40, bottom: 100, left: 40 })).toMatchObject({ width: 0, height: 0 });
  });

  it('knows a box within an area from one touching its margin', () => {
    const area = { x: 0, y: 0, width: 400, height: 300 };
    expect(inside({ x: 20, y: 20, width: 100, height: 100 }, area, 20)).toBe(true);
    expect(inside({ x: 19, y: 20, width: 100, height: 100 }, area, 20)).toBe(false);
    expect(inside({ x: 290, y: 20, width: 100, height: 100 }, area, 20)).toBe(false);
  });

  it('centres a box in an area at a zoom', () => {
    const centred = centredIn(box, { x: 0, y: 0, width: 1000, height: 600 }, 2);
    const shown = onScreen(box, centred);
    expect(shown.x + shown.width / 2).toBeCloseTo(500);
    expect(shown.y + shown.height / 2).toBeCloseTo(300);
  });

  it('counts a box as in view while any of it is', () => {
    expect(inView(box, camera, view)).toBe(true);
    expect(inView(box, { x: -400, y: 0, zoom: 2 }, view)).toBe(false);
    expect(inView(box, { x: 979, y: 0, zoom: 2 }, view)).toBe(true);
    expect(inView(box, { x: 980, y: 0, zoom: 2 }, view)).toBe(false);
  });
});
