import { describe, expect, it } from 'vitest';
import { measureContext, sizeToFit } from '../../src/agent/place';
import { proportionAdvice, proportionFindings, proportionReceipt } from '../../src/agent/proportion';
import { dataStoreScale } from '../../src/document/dataStoreGeometry';
import { createEdge, createNode, defaultSizeFor } from '../../src/document/factory';
import type { DraftNode } from '../../src/document/types';

/**
 * The size a shape is given for its words, and what that does to how it is drawn. A box is made
 * for the words; the drawing in it should still read as one of its kind, the size its kind is.
 */

const SENTENCE = 'The last known position of every courier on shift, kept for ninety days for dispute handling and route analysis';
const fitted = (patch: Partial<DraftNode> & Pick<DraftNode, 'type'>) => sizeToFit(createNode({ id: 'n', text: 'Courier positions', x: 0, y: 0, ...patch }), measureContext());
const usual = (type: DraftNode['type']) => dataStoreScale({ type, text: 'Name', ...defaultSizeFor(type) });

describe('a glyph keeps its size under its words', () => {
  it('draws a store with a sentence under it at the size of a store with none', () => {
    const store = fitted({ type: 'database', description: SENTENCE });
    // Wider, for the sentence: three lines, not a column under a narrow glyph…
    expect(store.width).toBeGreaterThanOrEqual(200);
    // …and the cylinder the size it is in a default box. It was drawn at twice that.
    expect(dataStoreScale(store)).toBeCloseTo(usual('database'), 1);
    const artifact = fitted({ type: 'artifact', text: 'Nightly export', description: SENTENCE });
    expect(dataStoreScale(artifact)).toBeLessThanOrEqual(usual('artifact') * 1.1);
  });

  it('keeps the drawing of a store whose box was sized under the older rule', () => {
    // The box an arrangement gave this store before: big enough for a glyph at twice the size and
    // its words. Connectors were laid against that glyph, so it stays exactly where and as it was.
    const old = createNode({ id: 'old', type: 'database', text: 'Courier positions', description: SENTENCE, x: 0, y: 0, width: 240, height: 181 });
    expect(dataStoreScale(old)).toBeCloseTo(Math.min(240 / 90, 181 / 88), 5);
    // A box too small for that glyph over its words was never drawn that way: it has the limit.
    expect(dataStoreScale({ ...old, height: 150 })).toBeLessThan(1.5);
  });

  it('gives a card a wider box before a taller one', () => {
    const card = fitted({ type: 'service', text: 'Delivery tracking app', description: `${SENTENCE}, and more besides for the driver` });
    // It held this as a column six lines deep in a box 176 across.
    expect(card.width).toBeGreaterThan(176);
    expect(card.height).toBeLessThanOrEqual(card.width * 0.85);
  });
});

describe('what a receipt says of a long fan', () => {
  const service = (id: string, x: number, y: number) => createNode({ id, type: 'service', text: id, x, y });
  const calls = (targets: DraftNode[]) => targets.map((target) => createEdge({ id: `e-${target.id}`, source: 'hub', target: target.id, semantic: 'calls', kind: 'sync' }));

  it('names a shape whose six targets stand in one file, and not one whose targets are staggered in two', () => {
    const hub = service('hub', 0, 300);
    const file = Array.from({ length: 6 }, (_, i) => service(`t${i}`, 400, i * 122));
    const single = proportionFindings({ nodes: [hub, ...file], edges: calls(file) }, measureContext());
    expect(single.filter((finding) => finding.kind === 'deep-fan').map((finding) => finding.id)).toEqual(['hub']);
    expect(proportionReceipt(single)).toMatchObject({ deepFans: ['hub'] });
    expect(proportionAdvice(single).join('\n')).toContain('"hub" calls six or more shapes that stand in one file');
    // Every second one a layer on, half a step down: each overlaps the next, none overlaps them all.
    const staggered = file.map((node, i) => (i % 2 ? { ...node, x: 650, y: node.y - 61 } : node));
    expect(proportionFindings({ nodes: [hub, ...staggered], edges: calls(staggered) }, measureContext()).filter((finding) => finding.kind === 'deep-fan')).toEqual([]);
    // Five in a file are a fan.
    expect(proportionFindings({ nodes: [hub, ...file.slice(0, 5)], edges: calls(file.slice(0, 5)) }, measureContext()).filter((finding) => finding.kind === 'deep-fan')).toEqual([]);
  });
});

describe('what a receipt says of a shape drawn out of proportion', () => {
  const view = (nodes: DraftNode[]) => ({ nodes, edges: [] });

  it('names a glyph drawn clearly larger than its kind, and a card that is a column', () => {
    // A store in a box somebody made far bigger than its words need, and a card as deep as it is wide.
    const big = createNode({ id: 'big', type: 'database', text: 'Orders DB', x: 0, y: 0, width: 260, height: 260 });
    const plain = createNode({ id: 'plain', type: 'database', text: 'Stock DB', x: 400, y: 0 });
    const column = createNode({ id: 'column', type: 'service', text: 'Orders', description: SENTENCE, x: 800, y: 0, width: 176, height: 170 });
    const findings = proportionFindings(view([big, plain, column]), measureContext());
    expect(findings.filter((finding) => finding.kind === 'large-glyph').map((finding) => finding.id)).toEqual(['big']);
    expect(findings.filter((finding) => finding.kind === 'column-card').map((finding) => finding.id)).toEqual(['column']);
    expect(proportionReceipt(findings)).toMatchObject({ largeGlyphs: ['big'], columnCards: ['column'] });
    const advice = proportionAdvice(findings).join('\n');
    expect(advice).toContain('"big" is drawn clearly larger than its kind');
    expect(advice).toContain('"column" holds its words as a column');
  });
});
