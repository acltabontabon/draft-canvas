import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hitRing, hitRingVariables, sideReach } from '../src/canvas/hitRings';

/**
 * A hit ring's size has one definition (`canvas/hitRings.ts`): the canvas sizes its rings from the
 * variables it publishes, and the connector editor keeps clear of exactly those sizes. A formula
 * written into the stylesheet again would let the two drift apart.
 */
describe('hit rings', () => {
  it('stays a comfortable size on screen as the canvas zooms', () => {
    expect(hitRing('handle', 1)).toBe(18);
    expect(hitRing('endpoint', 1)).toBe(20);
    expect(hitRing('bend', 1)).toBe(18);
    // Zoomed out to a quarter: rings grow in flow units, so on screen they hold.
    expect(hitRing('endpoint', 0.25) * 0.25).toBe(20);
    expect(hitRing('handle', 0.25)).toBe(36);
    expect(hitRing('bend', 0.25)).toBe(36);
    // Zoomed in: never smaller than the dot it rings.
    expect(hitRing('handle', 4)).toBe(9);
    expect(hitRing('endpoint', 4)).toBe(9);
  });

  it('is at least 32 screen pixels for a finger, whatever the zoom', () => {
    for (const zoom of [0.1, 0.25, 0.5, 1, 2, 4]) {
      expect(hitRing('endpoint', zoom, true) * zoom).toBeGreaterThanOrEqual(32);
      expect(hitRing('handle', zoom, true)).toBeGreaterThanOrEqual(32);
    }
  });

  it("leaves the side of a selected shape to be pulled by, between its dots", () => {
    // Three dots along a Service's 68 units: what they leave is the side's own, more than half of it.
    expect(68 - 3 * hitRing('along', 1)).toBeGreaterThan(34);
    for (const zoom of [0.1, 0.25, 0.5, 1, 2, 4]) {
      // Never less than the dot it is drawn as, never more than the ring it is cut from.
      expect(hitRing('along', zoom)).toBeGreaterThanOrEqual(9);
      expect(hitRing('along', zoom)).toBeLessThanOrEqual(hitRing('handle', zoom));
      // The side itself is a few pixels thick on screen, mostly outside the shape, and never takes
      // more of a small shape's body than a sliver.
      const side = sideReach(zoom);
      expect(side.out).toBeGreaterThan(side.in);
      expect(side.in).toBeLessThanOrEqual(4);
    }
    expect(sideReach(1)).toEqual({ out: 5, in: 3 });
    // Five pixels beside it still, on a diagram seen from a quarter of its size.
    expect(sideReach(0.25).out * 0.25).toBe(5);
    expect(sideReach(1, true).out + sideReach(1, true).in).toBeGreaterThan(sideReach(1).out + sideReach(1).in);
  });

  it('reaches as far past a corner at every zoom', () => {
    // React Flow scales a grip by 1/zoom while zoomed out, ring and all: a ring that grew for the
    // zoom as well took the presses meant for the shape next door.
    for (const zoom of [0.1, 0.25, 0.5, 1]) expect(hitRing('grip', zoom)).toBe(18);
    expect(hitRing('grip', 0.25, true)).toBe(32);
    expect(hitRing('grip', 2)).toBe(9);
  });

  it('publishes every ring the stylesheet sizes from', () => {
    const variables = hitRingVariables(1);
    const css = readFileSync('src/styles/canvas.css', 'utf8');
    const read = [...css.matchAll(/var\((--dc-hit-[a-z-]+)/g)].map((match) => match[1]!);
    expect(read.length).toBeGreaterThan(0);
    for (const name of read) expect(Object.keys(variables)).toContain(name);
  });

  it('leaves no hit-ring formula of its own in the stylesheet', () => {
    const css = readFileSync('src/styles/canvas.css', 'utf8');
    for (const [, value] of css.matchAll(/--dc-hit:\s*([^;]+);/g)) {
      expect(value!.trim()).toMatch(/^var\(--dc-hit-[a-z-]+, \d+px\)$/);
    }
  });
});
