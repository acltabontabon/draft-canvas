import { describe, expect, it } from 'vitest';
import { addInk, inkRound, translateInk } from '../../src/document/ink';
import { createDocument } from '../../src/document/factory';
import { LIMITS } from '../../src/document/limits';
import type { DraftInk } from '../../src/document/types';
import { buildStroke, simplifyIndices, simplifyWork, type InkSample } from '../../src/ink/capture';
import { inkPaint } from '../../src/render/ink';
import { renderDocumentSvg } from '../../src/render/svg/document';
import { diffFile } from '../../src/collab/diff';

/** A canvas at the stroke limit, each stroke a hand-length scribble of 120 points. */
function crowded(): DraftInk[] {
  return Array.from({ length: LIMITS.maxInkStrokes }, (_, i) => ({
    id: `k${i}`,
    tool: i % 5 === 0 ? 'highlighter' : 'pen',
    color: 'blue',
    size: i % 5 === 0 ? 20 : 3,
    x: (i % 80) * 40,
    y: Math.floor(i / 80) * 40,
    points: Array.from({ length: 240 }, (_, k) => (k % 2 === 0 ? k * 0.4 : Math.sin(k / 9) * 12)),
    ...(i % 3 === 0 ? { pressure: Array.from({ length: 120 }, (_, k) => 30 + (k % 50)) } : {}),
  }));
}

describe('a canvas full of sketches', () => {
  it('paints every stroke quickly, and repaints from cache', () => {
    const strokes = crowded();
    let start = performance.now();
    for (const stroke of strokes) inkPaint(stroke, 'dark');
    const first = performance.now() - start;
    start = performance.now();
    for (const stroke of strokes) inkPaint(stroke, 'dark');
    const again = performance.now() - start;
    expect(first).toBeLessThan(1500);
    expect(again).toBeLessThan(first);
  });

  it('moving one stroke is a one-element change, however many there are', () => {
    const doc = addInk(createDocument(), crowded());
    const start = performance.now();
    const moved = translateInk(doc, ['k17'], 4, 4);
    const changes = diffFile(doc, moved);
    expect(performance.now() - start).toBeLessThan(200);
    expect(changes).toHaveLength(1);
  });

  it('exports a crowded canvas', () => {
    const doc = addInk(createDocument(), crowded().slice(0, 1000));
    const start = performance.now();
    const { svg } = renderDocumentSvg(doc);
    expect(performance.now() - start).toBeLessThan(3000);
    expect(svg.length).toBeGreaterThan(100_000);
  });
});

/** A seeded generator (mulberry32): the same scribble every run, so a failure repeats. */
function rng(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A hand going back and forth inside 600 × 400 for as long as asked, one sample every ~3 units. */
function scribble(count: number, seed = 1): InkSample[] {
  const random = rng(seed);
  const out: InkSample[] = [];
  let x = 300;
  let y = 200;
  let heading = 0;
  for (let i = 0; i < count; i += 1) {
    heading += (random() - 0.5) * 0.6;
    x += Math.cos(heading) * 3;
    y += Math.sin(heading) * 3;
    if (x < 0 || x > 600) heading = Math.PI - heading;
    if (y < 0 || y > 400) heading = -heading;
    out.push({ x, y, pressure: 0.3 + 0.4 * random() });
  }
  return out;
}

const pen = { tool: 'pen', color: 'graphite', size: 3 } as const;

describe('a long stroke', () => {
  it('is kept at pen-up in bounded time, and exactly as simplifying again for each epsilon kept it', () => {
    // What `buildStroke` used to do: simplify the whole stroke again at every larger epsilon, then
    // keep each point as a rounded offset from the first. (These samples are 3 apart, so none is
    // dropped as a repeat first.)
    const again = (samples: readonly InkSample[], zoom: number) => {
      let epsilon = 0.33 / zoom;
      let kept = simplifyIndices(samples, epsilon);
      while (kept.length > LIMITS.maxInkPoints) {
        epsilon *= 1.6;
        kept = simplifyIndices(samples, epsilon);
      }
      const origin = { x: inkRound(samples[0]!.x), y: inkRound(samples[0]!.y) };
      return kept.flatMap((index) => [inkRound(samples[index]!.x - origin.x), inkRound(samples[index]!.y - origin.y)]);
    };
    for (const [count, zoom] of [[3_000, 1], [12_000, 0.5], [20_000, 2]] as const) {
      const samples = scribble(count, count);
      expect(buildStroke(samples, pen, { zoom, pressure: true })!.points, `${count} samples`).toEqual(again(samples, zoom));
    }
    // A spiral of 100,000 samples, minutes of drawing: 17.8 s here before, one simplification now.
    // Counted rather than timed: CI's coverage run took 6.4 s over a 6 s limit with no regression.
    // One pass measures about 40 million distances for this spiral; simplifying again at each
    // epsilon measured over ten times as many (72 million against 6.6 million at 40,000 samples).
    const spiral = Array.from({ length: 100_000 }, (_, i) => ({ x: Math.cos(i / 40) * (200 + i / 50) + i * 0.05, y: Math.sin(i / 40) * (200 + i / 50), pressure: 0.5 }));
    simplifyWork.distances = 0;
    const kept = buildStroke(spiral, pen, { zoom: 1, pressure: false })!;
    expect(simplifyWork.distances).toBeGreaterThan(0);
    expect(simplifyWork.distances).toBeLessThan(50_000_000);
    expect(kept.points.length / 2).toBeLessThanOrEqual(LIMITS.maxInkPoints);
  }, 60_000);
});
