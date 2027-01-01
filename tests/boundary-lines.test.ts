import { describe, expect, it } from 'vitest';
import { createNode } from '../src/document/factory';
import { boundaryLines, lineAlong, type BoundaryLine } from '../src/edges/boundaryLines';

const frame = (id: string, x: number, y: number, width: number, height: number, extra = {}) => createNode({ id, type: 'group', x, y, width, height, ...extra });

describe('what the boundaries in a view draw for a line to keep off', () => {
  it('is the four edges of each, in order, and a cluster\'s second at its right and bottom', () => {
    const lines = boundaryLines([frame('vpc', 0, 0, 500, 400), frame('msk', 100, 100, 200, 100, { boundaryPreset: 'cluster' }), createNode({ type: 'service', x: 40, y: 40 })]);
    const edges = (of: readonly BoundaryLine[]) => of.filter((line) => line.half === 0);
    expect(edges(lines.upright).map((line) => line.coord)).toEqual([0, 100, 295, 300, 500]);
    // Under the cluster's header is a rule from side to side.
    expect(edges(lines.level).map((line) => line.coord)).toEqual([0, 100, 133, 195, 200, 400]);
    expect(edges(lines.upright)[1]).toEqual({ coord: 100, from: 100, to: 200, half: 0 });
  });

  it('is its title as well, as long as the title is', () => {
    const title = (text: string) => boundaryLines([frame('vpc', 100, 50, 500, 400, { text })]).level.find((line) => line.half > 0);
    const [short, long] = [title('Web')!, title('Web and storefront')!];
    expect(short.from).toBeGreaterThan(100);
    expect(long.to).toBeGreaterThan(short.to);
    // The whole of it, in the row above what the boundary holds.
    expect(short.coord - short.half).toBeGreaterThan(50);
    expect(short.coord + short.half).toBeLessThan(50 + 30);
    expect(title('')).toBeUndefined();
  });

  it('is that title for a line coming down through it too, with the mark before it', () => {
    const { upright } = boundaryLines([frame('msk', 100, 50, 500, 400, { text: 'Amazon MSK', boundaryPreset: 'cluster' })]);
    const [title, ...none] = upright.filter((line) => line.half > 0);
    expect(none).toEqual([]);
    expect(title!.coord - title!.half).toBeLessThan(100 + 10);
    expect([title!.from > 50, title!.to < 50 + 34]).toEqual([true, true]);
    // Through the middle of it, and past its end; not under it, where the boundary holds what it holds.
    expect(lineAlong(upright, title!.coord + 5, 0, 300)).toBe(title);
    expect(lineAlong(upright, title!.coord + title!.half + 20, 0, 300)).toBeUndefined();
    expect(lineAlong(upright, title!.coord + 5, 90, 300)).toBeUndefined();
  });

  it('is nothing for a boundary drawn as one card, which lines go round like any shape', () => {
    expect(boundaryLines([{ ...frame('msk', 0, 0, 200, 90), folded: { width: 600, height: 400 } }])).toEqual({ upright: [], level: [] });
  });

  it('finds the nearest one a run is drawn along, as looking at every one would', () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const lines: BoundaryLine[] = Array.from({ length: 60 }, () => {
      const from = Math.round(random() * 400);
      return { coord: Math.round(random() * 300), from, to: from + 20 + Math.round(random() * 300), half: random() < 0.3 ? 8.5 : random() < 0.1 ? 60 : 0 };
    }).sort((a, b) => a.coord - b.coord);
    let found = 0;
    for (let i = 0; i < 400; i += 1) {
      const [coord, from] = [random() * 320 - 10, random() * 500];
      const to = from + 10 + random() * 200;
      const away = (line: BoundaryLine) => Math.abs(line.coord - coord) - line.half;
      const near = lines.filter((line) => away(line) < 6 && Math.min(to, line.to) - Math.max(from, line.from) >= (line.half ? 1 : 24));
      const got = lineAlong(lines, coord, from, to);
      expect(got && away(got)).toBe(near.length === 0 ? undefined : Math.min(...near.map(away)));
      if (got) found += 1;
    }
    expect(found).toBeGreaterThan(100);
  });
});
