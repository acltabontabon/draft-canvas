import { describe, expect, it } from 'vitest';
import { applyChanges } from '../../src/collab/apply';
import { diffFile } from '../../src/collab/diff';
import { sanitizeChanges } from '../../src/collab/sanitize';
import { addInk, inkOf, removeInk, translateInk } from '../../src/document/ink';
import { createDocument, createNode } from '../../src/document/factory';
import { LIMITS } from '../../src/document/limits';
import type { DraftDocument, DraftInk } from '../../src/document/types';
import { buildStroke } from '../../src/ink/capture';
import { inkPaint } from '../../src/render/ink';
import { renderDocumentSvg } from '../../src/render/svg/document';

describe('capturing a stroke', () => {
  it('thins dense samples without changing the drawing, and stores it compactly', () => {
    const samples = Array.from({ length: 400 }, (_, i) => ({ x: 100 + i * 0.5, y: 50 + Math.sin(i / 40) * 20, pressure: 0.5 }));
    const stroke = buildStroke(samples, { tool: 'pen', color: 'blue', size: 3 }, { zoom: 1, pressure: false })!;
    expect(stroke.points.length / 2).toBeLessThan(80);
    expect(stroke).toMatchObject({ x: 100, y: 50, tool: 'pen', color: 'blue' });
    expect(stroke.pressure).toBeUndefined();
    expect(stroke.points.every((value) => Math.round(value * 10) === value * 10)).toBe(true);
  });

  it('keeps real stylus pressure, aligned with the points it kept; ignores a flat value', () => {
    const samples = Array.from({ length: 60 }, (_, i) => ({ x: i * 4, y: (i % 2) * 3, pressure: 0.2 + i / 100 }));
    const pressed = buildStroke(samples, { tool: 'pen', color: 'graphite', size: 3 }, { zoom: 1, pressure: true })!;
    expect(pressed.pressure).toHaveLength(pressed.points.length / 2);
    const flat = buildStroke(samples.map((s) => ({ ...s, pressure: 0.5 })), { tool: 'pen', color: 'graphite', size: 3 }, { zoom: 1, pressure: true })!;
    expect(flat.pressure).toBeUndefined();
  });

  it('caps a stroke at the point limit', () => {
    const samples = Array.from({ length: LIMITS.maxInkPoints * 4 }, (_, i) => ({ x: i, y: Math.sin(i) * 30, pressure: 0.5 }));
    const stroke = buildStroke(samples, { tool: 'pen', color: 'red', size: 3 }, { zoom: 1, pressure: false })!;
    expect(stroke.points.length / 2).toBeLessThanOrEqual(LIMITS.maxInkPoints);
  });

  it('a tap is a dot', () => {
    const dot = buildStroke([{ x: 5, y: 5, pressure: 0.5 }], { tool: 'pen', color: 'red', size: 3 }, { zoom: 1, pressure: false })!;
    expect(dot.points).toEqual([0, 0]);
    expect(inkPaint(dot, 'dark').d).toMatch(/^M0 0l0 0\.01$/);
  });
});

const stroke = (id: string, extra: Partial<DraftInk> = {}): DraftInk => ({ id, tool: 'pen', color: 'red', size: 3, x: 10, y: 20, points: [0, 0, 40, 10, 80, 0], ...extra });

describe('exporting sketches', () => {
  const doc = (): DraftDocument => addInk({ ...createDocument(), nodes: [createNode({ id: 'n_a', type: 'service', x: 0, y: 0 })] }, [stroke('k1', { x: 400, y: 300 }), stroke('k2', { tool: 'highlighter', color: 'yellow', size: 20 })]);

  it('draws every stroke into the picture, and frames the picture round them', () => {
    const plain = renderDocumentSvg({ ...createDocument(), nodes: doc().nodes });
    const drawn = renderDocumentSvg(doc());
    expect((drawn.svg.match(/<path[^>]*stroke="#ff6b6b"/g) ?? []).length).toBe(1);
    expect(drawn.svg).toContain('opacity="0.32"');
    expect(drawn.width).toBeGreaterThan(plain.width);
    expect(drawn.height).toBeGreaterThan(plain.height);
  });

  it('draws them in the light theme’s inks for a light export, and leaves them out on request', () => {
    expect(renderDocumentSvg(doc(), { theme: 'light' }).svg).toContain('stroke="#e03131"');
    expect(renderDocumentSvg(doc(), { ink: false }).svg).not.toContain('#ff6b6b');
    expect(renderDocumentSvg(doc(), { only: new Set(['n_a']) }).svg).not.toContain('#ff6b6b');
  });

  it('draws a pressure stroke as a filled outline', () => {
    const paint = inkPaint(stroke('k', { pressure: [10, 80, 30] }), 'dark');
    expect(paint.mode).toBe('fill');
    expect(paint.d).toMatch(/Z$/);
  });
});

describe('sketches between collaborators', () => {
  const base = (): DraftDocument => ({ ...createDocument(), nodes: [createNode({ id: 'n_a', type: 'service', x: 0, y: 0 })] });

  it('travels stroke by stroke: drawn, moved, restacked, erased', () => {
    const empty = base();
    const a = addInk(empty, [stroke('k1'), stroke('k2')]);
    const steps: DraftDocument[] = [a, translateInk(a, ['k1'], 5, 5), { ...a, ink: [...inkOf(a)].reverse() }, removeInk(a, ['k2']), removeInk(a, ['k1', 'k2'])];
    for (const next of steps) {
      const changes = diffFile(empty, next);
      expect(applyChanges(empty, changes)).toEqual(next);
      const again = diffFile(a, next);
      expect(applyChanges(a, again)).toEqual(next);
    }
    // A move is two numbers, not the stroke's every point redrawn into another stroke.
    const moved = diffFile(a, translateInk(a, ['k1'], 5, 5));
    expect(moved).toEqual([{ kind: 'ink', id: 'k1', room: '', value: { ...stroke('k1'), x: 15, y: 25 } }]);
  });

  it('checks a collaborator’s stroke the way a file’s is checked', () => {
    expect(sanitizeChanges([{ kind: 'ink', id: 'k1', room: '', value: stroke('k1', { size: 1e9 }) }], base())).toMatchObject({ ok: true, changes: [{ value: { size: LIMITS.maxInkSize } }] });
    expect(sanitizeChanges([{ kind: 'ink', id: 'k1', room: '', value: { id: 'k1', tool: 'laser' } }], base()).ok).toBe(false);
    expect(sanitizeChanges([{ kind: 'ink', id: 'k1', room: '', value: null }], base()).ok).toBe(true);
    expect(sanitizeChanges([{ kind: 'order', room: '', collection: 'ink', ids: ['k1'] }], base()).ok).toBe(true);
  });
});
