import { describe, expect, it } from 'vitest';
import { frameRate } from '../src/canvas/edgePan';

/** When frames were drawn, from the gaps between them in milliseconds. */
const drawn = (...gaps: number[]) => gaps.reduce<number[]>((at, gap) => [...at, at.at(-1)! + gap], [1000]);

/** Held at the edge, the view moves so far a frame: what a frame is has to be known. */
describe('frameRate', () => {
  it('is what the display draws at, however many of the frames were late', () => {
    expect(frameRate(drawn(16.7, 16.7, 16.6, 16.7, 16.7, 16.7))).toBe(60);
    expect(frameRate(drawn(8.3, 8.4, 8.3, 8.3, 8.4, 8.3))).toBe(120);
    expect(frameRate(drawn(120, 50, 8.3, 41.7, 8.3, 33.3, 8.4))).toBeGreaterThan(115);
  });

  it('never makes the view crawl or bolt on a clock that cannot be read', () => {
    expect(frameRate([])).toBe(60);
    expect(frameRate(drawn(0, 0, 0, 0))).toBe(240);
    expect(frameRate(drawn(500, 500, 500))).toBe(30);
  });
});
