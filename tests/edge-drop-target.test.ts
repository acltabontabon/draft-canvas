import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boundaryAt, shapeAt } from '../src/canvas/dragTargets';
import { findEdgeDropCandidate } from '../src/canvas/edgeDropTarget';
import { createNode } from '../src/document/factory';

/**
 * `elementsFromPoint` lists every element at a point, visible or not, so a connector running under a
 * panel is in the list as much as one in the open. jsdom has no layout and no `elementsFromPoint`, so
 * the stack is stood in for directly: what these check is which of its members count.
 */

function mount(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}

function stackOf(...elements: Element[]) {
  Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => elements });
}

beforeEach(() => {
  // Ids here are plain, so escaping is the identity; jsdom does not always provide `CSS.escape`.
  vi.stubGlobal('CSS', { escape: (value: string) => value });
});

afterEach(() => {
  document.body.innerHTML = '';
  Reflect.deleteProperty(document, 'elementsFromPoint');
  vi.unstubAllGlobals();
});

const canvas = `
  <div class="react-flow">
    <div class="react-flow__edge" data-id="e1"><path id="hit" class="dc-edge-hit" d="M0 0 L100 0" /></div>
    <div class="react-flow__pane" id="pane"></div>
  </div>
  <aside class="dc-points"><span id="panel-text">Open points</span></aside>
  <div class="react-flow"><div class="dc-popover" id="popover"></div></div>
`;
const aim = { x: 50, y: 0 };

describe('the connector a dragged note would attach to', () => {
  it('is the one under the pointer in the open', () => {
    mount(canvas);
    stackOf(document.getElementById('hit')!);
    expect(findEdgeDropCandidate(50, 0, 'dragged', aim)).toBe('e1');
  });

  it('is not a connector hidden under a panel, even though it is in the stack', () => {
    mount(canvas);
    stackOf(document.getElementById('panel-text')!, document.getElementById('hit')!, document.getElementById('pane')!);
    expect(findEdgeDropCandidate(50, 0, 'dragged', aim)).toBeNull();
  });

  it("is not one hidden under a popover that sits in the canvas's own layer", () => {
    mount(canvas);
    stackOf(document.getElementById('popover')!, document.getElementById('hit')!);
    expect(findEdgeDropCandidate(50, 0, 'dragged', aim)).toBeNull();
  });

  it('still sees through the dragged shape itself, which is always on top of the point', () => {
    mount(`
      <div class="react-flow">
        <div class="react-flow__node" data-id="dragged"><span id="card">note</span></div>
        <div class="react-flow__edge" data-id="e1"><path id="hit" class="dc-edge-hit" d="M0 0 L100 0" /></div>
      </div>
    `);
    stackOf(document.getElementById('card')!, document.getElementById('hit')!);
    expect(findEdgeDropCandidate(50, 0, 'dragged', aim)).toBe('e1');
  });
});

describe('the shape a connector let go of over the canvas lands on', () => {
  const boundary = createNode({ id: 'platform', type: 'group', x: 0, y: 0, width: 600, height: 400 });
  const inner = createNode({ id: 'orders', type: 'group', x: 40, y: 60, width: 300, height: 240 });
  const under = { ...createNode({ id: 'under', type: 'service', x: 80, y: 120 }), z: 1 };
  const over = { ...createNode({ id: 'over', type: 'service', x: 120, y: 140 }), z: 2 };
  const nodes = [boundary, inner, over, under];
  const both = { x: 140, y: 160 };

  it('is the one drawn on top, which a selected shape is whatever its place in the stack', () => {
    expect(shapeAt(nodes, both)?.id).toBe('over');
    expect(shapeAt(nodes, both, ['under'])?.id).toBe('under');
    expect(shapeAt(nodes, { x: 90, y: 125 })?.id).toBe('under');
  });

  it('is never a boundary, which is found on its own as the innermost round the point', () => {
    expect(shapeAt(nodes, { x: 330, y: 280 })).toBeUndefined();
    expect(boundaryAt(nodes, { x: 330, y: 280 })?.id).toBe('orders');
    expect(boundaryAt(nodes, { x: 500, y: 380 })?.id).toBe('platform');
    expect(boundaryAt(nodes, { x: 900, y: 380 })).toBeUndefined();
  });
});
