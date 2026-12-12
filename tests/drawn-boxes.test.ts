import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MEASURED_CONNECTORS_MOST, measureDrawn } from '../src/canvas/drawnBoxes';

/**
 * Where connectors are drawn, read back from the canvas: a route from the path it was given, a
 * label from where the browser laid it out, taken back through the camera into the diagram's own
 * units. One reading for whatever frames a picture and whatever keeps off one.
 */
const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

function canvas(connectors: { id: string; d: string; labels?: DOMRect[] }[]): HTMLElement {
  const root = document.createElement('div');
  root.getBoundingClientRect = () => rect(100, 50, 1200, 800);
  for (const connector of connectors) {
    const edge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    edge.setAttribute('class', 'react-flow__edge');
    edge.setAttribute('data-id', connector.id);
    const hit = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    hit.setAttribute('class', 'dc-edge-hit');
    hit.setAttribute('d', connector.d);
    edge.append(hit);
    root.append(edge);
    const overlay = document.createElement('div');
    overlay.className = 'dc-edge-overlay';
    overlay.setAttribute('data-edge-overlay', connector.id);
    for (const box of connector.labels ?? []) {
      const label = document.createElement('div');
      label.className = 'dc-edge-label';
      label.getBoundingClientRect = () => box;
      overlay.append(label);
    }
    root.append(overlay);
  }
  document.body.append(root);
  return root;
}

describe('measureDrawn', () => {
  beforeEach(() => {
    // jsdom does not always provide it; ids here are plain, so escaping is the identity.
    vi.stubGlobal('CSS', { escape: (value: string) => value });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('reads a route as the box its drawn path takes, bends and all', () => {
    const root = canvas([{ id: 'e', d: 'M 0 0 L 200 0 L 200 -120 L 400 -120' }]);
    expect(measureDrawn(root, [0, 0, 1], ['e']).routes.get('e')).toEqual({ x: 0, y: -120, width: 400, height: 120 });
  });

  it('keeps the route itself as a few points, its two ends always among them', () => {
    // A bent connector's box is mostly empty: whatever keeps off the line has to know where it is.
    const root = canvas([{ id: 'e', d: 'M 0 0 L 200 0 L 200 -120 L 400 -120' }]);
    expect(measureDrawn(root, [0, 0, 1], ['e']).paths.get('e')).toEqual([
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: -120 },
      { x: 400, y: -120 },
    ]);
    // A long run of points is thinned, never cut short.
    const long = Array.from({ length: 200 }, (_, index) => `${index === 0 ? 'M' : 'L'} ${index * 10} ${index % 2 ? 6 : 0}`).join(' ');
    const thinned = measureDrawn(canvas([{ id: 'long', d: long }]), [0, 0, 1], ['long']).paths.get('long')!;
    expect(thinned.length).toBeLessThanOrEqual(26);
    expect(thinned[0]).toEqual({ x: 0, y: 0 });
    expect(thinned.at(-1)).toEqual({ x: 1990, y: 6 });
    // A whole room is measured for its size, not for one step: no points are kept for it.
    expect(measureDrawn(root, [0, 0, 1]).paths.size).toBe(0);
  });

  it('takes a label from the screen back to its place in the diagram, whatever the camera', () => {
    // On screen at (400, 250), 140 by 22: under a camera at (60, 40) and half size, with the canvas
    // itself 100 across and 50 down the page.
    const root = canvas([{ id: 'e', d: 'M 0 0 L 400 0', labels: [rect(400, 250, 140, 22)] }]);
    expect(measureDrawn(root, [60, 40, 0.5], ['e']).labels.get('e')).toEqual([{ x: 480, y: 320, width: 280, height: 44 }]);
  });

  it('answers only for the connectors asked about, and for every one when none is named', () => {
    const root = canvas([
      { id: 'a', d: 'M 0 0 L 10 0', labels: [rect(110, 60, 20, 10)] },
      { id: 'b', d: 'M 50 50 L 90 90', labels: [rect(200, 200, 20, 10)] },
    ]);
    const one = measureDrawn(root, [0, 0, 1], ['b']);
    expect([...one.routes.keys()]).toEqual(['b']);
    expect([...one.labels.keys()]).toEqual(['b']);
    const all = measureDrawn(root, [0, 0, 1]);
    expect([...all.routes.keys()]).toEqual(['a', 'b']);
    expect([...all.labels.keys()]).toEqual(['a', 'b']);
  });

  it('leaves out what is not laid out: a connector with no path, a label with no size', () => {
    const root = canvas([{ id: 'e', d: '', labels: [rect(0, 0, 0, 0)] }]);
    const drawn = measureDrawn(root, [0, 0, 1], ['e', 'missing']);
    expect(drawn.routes.size).toBe(0);
    expect(drawn.labels.size).toBe(0);
  });

  it('does not read back a room too large for it to matter: the shapes say how big that one is', () => {
    const many = Array.from({ length: MEASURED_CONNECTORS_MOST + 1 }, (_, index) => ({ id: `e${index}`, d: 'M 0 0 L 10 10', labels: [rect(110, 60, 20, 10)] }));
    const drawn = measureDrawn(canvas(many), [0, 0, 1]);
    expect(drawn.routes.size).toBe(0);
    expect(drawn.labels.size).toBe(0);
  });

  it('measures no labels under a camera that is not one', () => {
    const root = canvas([{ id: 'e', d: 'M 0 0 L 10 0', labels: [rect(110, 60, 20, 10)] }]);
    expect(measureDrawn(root, [0, 0, 0], ['e']).labels.size).toBe(0);
  });
});
