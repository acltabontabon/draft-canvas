import { describe, expect, it } from 'vitest';
import { createNode } from '../src/document/factory';
import { describeContext, describeNode, noteLayout } from '../src/nodes/describe';
import { LIGHT } from '../src/render/theme/tokens';
import { computeSnap, SNAP_THRESHOLD } from '../src/canvas/snapping';
import { aroundItsMiddle, minResizeSizeFor, neighboursOf, snapResize } from '../src/canvas/resizeSnap';

/**
 * Resize snapping reuses `computeSnap` unmodified — see `snapResizeChanges`
 * in `src/canvas/dragSnap.ts`, which feeds it the in-progress resized rect
 * instead of a moved one. These tests exercise that same math directly
 * against a resize-shaped scenario, since `computeSnap` itself has no idea
 * whether the rect it was given came from a drag or a resize.
 */
describe('resize snapping', () => {
  const neighbour = { x: 300, y: 100, width: 176, height: 68 };

  it('snaps and produces a guide when the resized edge lands within threshold', () => {
    // A node being resized from its bottom-right handle — width has grown so
    // its right edge sits just inside SNAP_THRESHOLD of the neighbour's left edge.
    const resizing = { x: 0, y: 100, width: 300 - (SNAP_THRESHOLD - 2), height: 68 };
    const snap = computeSnap(resizing, [neighbour]);

    expect(snap.dx).not.toBe(0);
    expect(snap.guides.some((guide) => guide.axis === 'x')).toBe(true);
    // The corrected right edge lands exactly on the neighbour's left edge.
    expect(resizing.x + resizing.width + snap.dx).toBe(neighbour.x);
  });

  it('does not snap once the gap exceeds the threshold', () => {
    // Offset vertically too, so no other axis coincidentally aligns.
    const resizing = { x: 0, y: 250, width: 300 - (SNAP_THRESHOLD + 10), height: 68 };
    const snap = computeSnap(resizing, [neighbour]);

    expect(snap.dx).toBe(0);
    expect(snap.dy).toBe(0);
    expect(snap.guides).toHaveLength(0);
  });

  it('also snaps vertically, independently of the horizontal axis', () => {
    const resizing = { x: 0, y: 100 - (SNAP_THRESHOLD - 1), width: 300, height: 68 };
    const snap = computeSnap(resizing, [neighbour]);

    expect(snap.dy).not.toBe(0);
    expect(resizing.y + snap.dy).toBe(neighbour.y);
  });
});

// Was: a second shape made as big as the first by eye, a pixel or two out.
describe('snapResize — a neighbour’s own width and height', () => {
  const limits = { min: { width: 24, height: 24 }, max: { width: 600, height: 600 } };
  const start = { x: 0, y: 500, width: 176, height: 68 };
  const wide = createNode({ id: 'wide', type: 'service', x: 900, y: 0, width: 240, height: 96 });
  const store = createNode({ id: 'store', type: 'database', x: 900, y: 900, width: 243, height: 300 });
  const boundary = createNode({ id: 'boundary', type: 'group', x: 2000, y: 2000, width: 238, height: 97 });
  const service = { id: 'self', type: 'service' as const };

  it('takes the nearest one within reach, and measures it on both shapes', () => {
    const { rect, guides } = snapResize(start, { ...start, width: 237, height: 93 }, neighboursOf([wide, store, boundary], service), limits);
    expect(rect).toEqual({ x: 0, y: 500, width: 240, height: 96 });
    expect(guides.map(({ axis, kind, label, from, to }) => [axis, kind, label, from, to])).toEqual([
      ['y', 'size', '240', 0, 240],
      ['y', 'size', '240', 900, 1140],
      ['x', 'size', '96', 500, 596],
      ['x', 'size', '96', 0, 96],
    ]);
  });

  it('keeps the far edge where it is when the near one is dragged', () => {
    const { rect } = snapResize(start, { x: -61, y: 477, width: 237, height: 91 }, neighboursOf([wide], service), limits);
    expect(rect).toEqual({ x: -64, y: 472, width: 240, height: 96 });
  });

  it('stops at a line of the shapes around when that is nearer, and past the smallest it may be not at all', () => {
    const at = createNode({ id: 'at', type: 'service', x: 238, y: 3000, width: 500, height: 500 });
    expect(snapResize(start, { ...start, width: 237 }, neighboursOf([wide, at], service), limits).rect.width).toBe(238);
    expect(snapResize(start, { ...start, width: 237 }, neighboursOf([wide], service), { ...limits, min: { width: 241, height: 24 } }).guides).toEqual([]);
  });

  it('compares like with like: a boundary with boundaries, and never with a Junction', () => {
    expect(snapResize(start, { ...start, width: 241 }, neighboursOf([wide, boundary], { id: 'zone', type: 'group' }), limits).rect.width).toBe(238);
    const junction = createNode({ id: 'j', type: 'ellipse', x: 5000, y: 5000, width: 36, height: 36 });
    expect(snapResize(start, { ...start, width: 38 }, neighboursOf([junction], service), limits).rect.width).toBe(38);
  });
});

// Was: grown from its far corner, so the point its lines run through moved and each of them got a step.
describe('aroundItsMiddle', () => {
  it('grows and shrinks a Junction round its middle, as far as it may go', () => {
    const limits = { min: { width: 24, height: 24 }, max: { width: 64, height: 64 } };
    const junction = { x: 400, y: 216, width: 36, height: 36 };
    const sizes = [43.4, 30, 900, 0].map((width) => aroundItsMiddle(junction, width, limits));
    expect(sizes.map(({ width, height }) => [width, height])).toEqual([[50, 50], [24, 24], [64, 64], [24, 24]]);
    for (const { x, y, width, height } of sizes) expect([x + width / 2, y + height / 2]).toEqual([418, 234]);
  });
});

describe('snapResize — only the edges being dragged snap', () => {
  const limits = { min: { width: 24, height: 24 }, max: { width: Infinity, height: Infinity } };
  const start = { x: 0, y: 200, width: 176, height: 68 };
  const neighbour = { x: 300, y: 100, width: 176, height: 68 };

  it('a top-right handle snaps the right edge and leaves the left edge where it was', () => {
    // Right edge dragged to 297 (3 short of the neighbour's left edge), top edge dragged up a little.
    const rect = { x: 0, y: 190, width: 297, height: 78 };
    const { rect: snapped, guides } = snapResize(start, rect, [neighbour], limits);
    expect(snapped.x).toBe(0);
    expect(snapped.x + snapped.width).toBe(300);
    expect(guides.some((guide) => guide.axis === 'x' && guide.at === 300)).toBe(true);
  });

  it('a left handle snaps the left edge and keeps the right edge fixed', () => {
    const wide = { x: 250, y: 200, width: 400, height: 68 };
    const dragged = { x: 303, y: 200, width: wide.x + wide.width - 303, height: 68 };
    const { rect: snapped } = snapResize(wide, dragged, [neighbour], limits);
    expect(snapped.x).toBe(300);
    expect(snapped.x + snapped.width).toBe(wide.x + wide.width);
  });

  it('a bottom-left handle snaps the bottom edge without moving the top', () => {
    const tall = { x: 600, y: 0, width: 176, height: 160 };
    const dragged = { x: 590, y: 0, width: 186, height: 166 };
    const { rect: snapped } = snapResize(tall, dragged, [neighbour], limits);
    expect(snapped.y).toBe(0);
    expect(snapped.y + snapped.height).toBe(neighbour.y + neighbour.height);
  });

  // The guide went out at the very pixel the two lined up, and came back a pixel later.
  it('keeps its guide when the edge is dragged exactly onto the line', () => {
    const { rect: snapped, guides } = snapResize(start, { x: 0, y: 200, width: 300, height: 68 }, [neighbour], limits);
    expect(snapped.width).toBe(300);
    expect(guides.map((guide) => [guide.axis, guide.at])).toEqual([['x', 300]]);
  });

  it('drops a snap that would break the size limits instead of clamping short of the guide', () => {
    const tiny = { x: 280, y: 400, width: 24, height: 24 };
    const dragged = { x: 280, y: 400, width: 22, height: 24 };
    const { rect: snapped, guides } = snapResize(tiny, dragged, [{ x: 300, y: 0, width: 10, height: 10 }], limits);
    expect(snapped).toEqual(dragged);
    expect(guides).toHaveLength(0);
  });
});


describe('note resize floors', () => {
  it.each(['note', 'question', 'warning', 'decision'] as const)('keeps the tag and one body line within a %s card', (noteKind) => {
    const node = createNode({ type: 'note', noteKind, x: 0, y: 0, text: 'Review this' });
    const min = minResizeSizeFor(node);
    const drawn = describeNode({ ...node, ...min }, describeContext(LIGHT));
    for (const shape of drawn.shapes) {
      if (shape.t === 'text') expect(shape.y + shape.layout.height).toBeLessThanOrEqual(min.height);
    }
    const geo = noteLayout(node);
    expect(geo.top + geo.lineHeight + geo.bottom).toBeLessThanOrEqual(min.height);
  });
});
