import { describe, expect, it } from 'vitest';
import { drawnBox } from '../src/canvas/drawShape';

/** A shape drawn by dragging with a tool in hand (`canvas/DrawShapeLayer.tsx`). */
describe('the box a drag draws', () => {
  const limits = { min: { width: 96, height: 48 }, max: { width: Infinity, height: Infinity } };

  it('runs from where the drag began to where it is, whichever way it went', () => {
    const box = { x: 100, y: 200, width: 300, height: 150 };
    expect(drawnBox({ x: 100, y: 200 }, { x: 400, y: 350 }, limits, [], 6).rect).toEqual(box);
    expect(drawnBox({ x: 400, y: 350 }, { x: 100, y: 200 }, limits, [], 6).rect).toEqual(box);
    expect(drawnBox({ x: 100, y: 350 }, { x: 400, y: 200 }, limits, [], 6).rect).toEqual(box);
  });

  it('is never smaller than the shape can be made, and grows the way the drag went', () => {
    expect(drawnBox({ x: 100, y: 200 }, { x: 120, y: 210 }, limits, [], 6).rect).toEqual({ x: 100, y: 200, width: 96, height: 48 });
    expect(drawnBox({ x: 100, y: 200 }, { x: 80, y: 190 }, limits, [], 6).rect).toEqual({ x: 4, y: 152, width: 96, height: 48 });
  });

  it('pulls the edges being drawn onto the shapes around, and leaves the corner it began from', () => {
    const { rect, guides } = drawnBox({ x: 101, y: 200 }, { x: 397, y: 350 }, limits, [{ x: 98, y: 600, width: 302, height: 80 }], 6);
    expect(rect).toEqual({ x: 101, y: 200, width: 299, height: 150 });
    expect(guides.map((guide) => guide.at)).toEqual([400]);
  });
});
