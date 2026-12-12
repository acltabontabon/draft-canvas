import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import { addEdges, addNodes } from '../../src/document/operations';
import type { DraftDocument } from '../../src/document/types';
import { canonicalJson, extract, extractDocument } from '../../src/library/extract';
import { DERIVED_LIMITS } from '../../src/library/types';

function shop(): DraftDocument {
  const checkout = createNode({ type: 'service', x: 0, y: 0, text: 'Checkout' });
  const orders = createNode({ type: 'database', x: 300, y: 0, text: 'Orders DB' });
  const inner = createNode({ type: 'component', x: 0, y: 0, text: 'PaymentAdapter' });
  const withRoom = { ...checkout, technology: 'Spring Boot', inside: { nodes: [inner], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } } };
  const doc = addNodes(createDocument('Online store'), [withRoom, orders]);
  return addEdges(doc, [createEdge({ source: withRoom.id, target: orders.id, label: 'writes orders' })]);
}

describe('extract', () => {
  it('reads the title, every room’s words with where they are, kinds and counts', () => {
    const doc = shop();
    const { derived } = extractDocument(doc);
    expect(derived.title).toBe('Online store');
    expect(derived.documentId).toBe(doc.metadata.id);
    const checkout = doc.nodes.find((node) => node.text === 'Checkout')!;
    expect(derived.rooms).toEqual([[], [checkout.id]]);
    expect(derived.roomNames).toEqual(['', 'Checkout']);
    expect(derived.labels).toEqual([
      ['Checkout', checkout.id, 0, 0],
      ['Orders DB', expect.any(String), 0, 0],
      ['PaymentAdapter', expect.any(String), 1, 0],
      ['Spring Boot', checkout.id, 0, 1],
      ['writes orders', expect.any(String), 0, 1],
    ]);
    expect(derived.kinds).toEqual(expect.arrayContaining(['component', 'database', 'service']));
    expect(derived.counts).toEqual({ nodes: 3, edges: 1, flows: 0, rooms: 2 });
  });

  it('gives copies the same fingerprint whatever their title, id or camera', () => {
    const doc = shop();
    const copy: DraftDocument = {
      ...doc,
      metadata: { ...doc.metadata, id: 'd_other', title: 'Copy of store', updatedAt: doc.metadata.updatedAt + 999 },
      viewport: { x: 40, y: 40, zoom: 2 },
    };
    expect(extractDocument(copy).canonical).toBe(extractDocument(doc).canonical);
    const moved = { ...doc, nodes: doc.nodes.map((node, i) => (i === 0 ? { ...node, x: node.x + 1 } : node)) };
    expect(extractDocument(moved).canonical).not.toBe(extractDocument(doc).canonical);
  });

  it('writes canonical JSON in key order, leaving out what is undefined', () => {
    expect(canonicalJson({ b: 1, a: [1, { d: undefined, c: 'x' }] })).toBe('{"a":[1,{"c":"x"}],"b":1}');
  });

  it('caps what one diagram may keep', () => {
    const nodes = Array.from({ length: 900 }, (_, i) => createNode({ type: 'service', x: i * 10, y: 0, text: `Service number ${i} ${'x'.repeat(200)}` }));
    const { derived } = extractDocument(addNodes(createDocument('Big'), nodes));
    expect(derived.labels.length).toBeLessThanOrEqual(DERIVED_LIMITS.labels);
    expect(derived.labels.every((label) => label[0].length <= DERIVED_LIMITS.labelChars)).toBe(true);
    expect(derived.labels.reduce((sum, label) => sum + label[0].length, 0)).toBeLessThanOrEqual(DERIVED_LIMITS.labelBytes);
  });

  it('reads file text, says what it could not read, and never throws', () => {
    const doc = shop();
    expect(extract(JSON.stringify(doc)).ok).toBe(true);
    expect(extract('{"not":"a diagram"')).toEqual({ ok: false, reason: 'unreadable' });
    expect(extract(42)).toEqual({ ok: false, reason: 'unreadable' });
    expect(extract('x'.repeat(30 * 1024 * 1024))).toEqual({ ok: false, reason: 'oversize' });
  });
});
