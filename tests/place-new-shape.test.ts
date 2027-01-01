import { describe, expect, it } from 'vitest';
import { createDocument, createNode, defaultSizeFor } from '../src/document/factory';
import type { DraftNode } from '../src/document/types';
import { NEW_NEIGHBOUR_GAP, placeNewShape } from '../src/document/companion';
import { addNodes, anchorOffsetY, containsRect, rectsOverlap } from '../src/document/operations';

/**
 * Where "Add <shape>" puts a shape when no gesture says where: a key over the canvas, the palette,
 * the toolbar. Whichever of the three places it takes, it must not cover a shape already there.
 */
describe('placeNewShape', () => {
  const size = defaultSizeFor('service');
  const centredOn = (point: { x: number; y: number }) => ({ x: point.x - size.width / 2, y: point.y - size.height / 2 });
  const middle = { x: 400, y: 300 };
  const withShapeAt = (point: { x: number; y: number }) => {
    const there = createNode({ id: 'there', type: 'service', ...centredOn(point) });
    return { doc: addNodes(createDocument(), [there]), there };
  };

  it('takes the middle of the view when nothing is there', () => {
    expect(placeNewShape(createDocument(), size, { middle })).toEqual(centredOn(middle));
  });

  it('goes beside a shape that is already in the middle of the view', () => {
    // A diagram just opened: its content fitted to the view, the mouse not yet over the canvas.
    const { doc, there } = withShapeAt(middle);
    const spot = placeNewShape(doc, size, { middle });
    expect(rectsOverlap(there, { ...spot, ...size })).toBe(false);
  });

  it('goes beside a shape that only partly covers the middle', () => {
    const { doc, there } = withShapeAt({ x: middle.x + size.width / 2, y: middle.y + size.height / 2 });
    const spot = placeNewShape(doc, size, { middle });
    expect(rectsOverlap(there, { ...spot, ...size })).toBe(false);
  });

  it('keeps adding without stacking: each one clear of every shape before it', () => {
    let doc = createDocument();
    for (let index = 0; index < 4; index += 1) {
      const spot = placeNewShape(doc, size, { middle });
      expect(doc.nodes.some((node) => rectsOverlap(node, { ...spot, ...size }))).toBe(false);
      doc = addNodes(doc, [createNode({ id: `n${index}`, type: 'service', ...spot })]);
    }
  });

  it('leaves room for an arrow with its words beside another part, level with it, and less beside a note', () => {
    const { doc, there } = withShapeAt(middle);
    const queue = createNode({ type: 'queue', x: 0, y: 0 });
    const spot = placeNewShape(doc, queue, { middle });
    expect(spot.x - (there.x + there.width)).toBe(NEW_NEIGHBOUR_GAP);
    // On one level, to the whole pixel a shape is put on.
    expect(Math.abs(spot.y + anchorOffsetY(queue) - there.y - anchorOffsetY(there))).toBeLessThan(0.51);
    const note = createNode({ type: 'note', x: 0, y: 0 });
    const beside = placeNewShape(doc, note, { host: there, middle });
    expect(beside.x - (there.x + there.width)).toBeLessThan(NEW_NEIGHBOUR_GAP / 2);
  });

  // Was: each step along a row rounded a part of a pixel, and the third shape stood lower than the first.
  it('keeps a row of the same shape on one line, whatever stands between them', () => {
    let doc = createDocument();
    const row: number[] = [];
    let host: DraftNode | undefined;
    for (const type of ['service', 'queue', 'service', 'database', 'service'] as const) {
      const made = createNode({ type, x: 0, y: 0, text: type === 'queue' ? 'Orders' : '' });
      const spot = placeNewShape(doc, made, { host, middle: { x: 401, y: 301 } });
      host = { ...made, x: Math.round(spot.x), y: Math.round(spot.y) };
      doc = addNodes(doc, [host]);
      if (type === 'service') row.push(host.y);
    }
    expect(new Set(row).size).toBe(1);
  });

  it('stays in the Boundary of the shape it goes beside while there is room in it', () => {
    const boundary = createNode({ id: 'b', type: 'group', x: 200, y: 180, width: 320, height: 400 });
    const { there } = withShapeAt(middle);
    const doc = addNodes(createDocument(), [boundary, { ...there, parentId: 'b' }]);
    const service = createNode({ type: 'service', x: 0, y: 0 });
    const spot = placeNewShape(doc, service, { middle });
    expect(containsRect(boundary, { ...spot, ...size })).toBe(true);
    expect(rectsOverlap(there, { ...spot, ...size })).toBe(false);
  });

  it('puts a shape inside a Boundary that fills the middle, not beside it', () => {
    const boundary = createNode({ id: 'b', type: 'group', x: 100, y: 100, width: 600, height: 400 });
    expect(placeNewShape(addNodes(createDocument(), [boundary]), size, { middle })).toEqual(centredOn(middle));
  });

  it('goes under the pointer when it is over the canvas, and beside what is under it', () => {
    const pointer = { x: 900, y: 120 };
    expect(placeNewShape(createDocument(), size, { pointer, middle })).toEqual(centredOn(pointer));
    const { doc, there } = withShapeAt(pointer);
    const spot = placeNewShape(doc, size, { pointer, middle });
    expect(rectsOverlap(there, { ...spot, ...size })).toBe(false);
  });

  it('goes near the selected shape when the pointer is nowhere, wherever the middle is', () => {
    const { doc, there } = withShapeAt({ x: 2000, y: 2000 });
    const spot = placeNewShape(doc, size, { host: there, middle });
    expect(rectsOverlap(there, { ...spot, ...size })).toBe(false);
    expect(Math.abs(spot.x - there.x)).toBeLessThan(size.width * 3);
    // The pointer, when it is known, still wins over the selection.
    const pointer = { x: 50, y: 50 };
    expect(placeNewShape(doc, size, { pointer, host: there, middle })).toEqual(centredOn(pointer));
  });
});
