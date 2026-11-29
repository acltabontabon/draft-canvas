import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { addEdges, addNodes } from '../src/document/operations';
import { presentationOffered } from '../src/presentation/offer';

describe('presentationOffered', () => {
  it('is quiet for an empty canvas and for shapes with nothing to tell', () => {
    const empty = createDocument('Empty');
    expect(presentationOffered(empty, empty)).toBe(false);
    const boxes = addNodes(createDocument('Boxes'), [createNode({ type: 'service', x: 0, y: 0, id: 'a' })]);
    expect(presentationOffered(boxes, boxes)).toBe(false);
    const named = addNodes(createDocument('Named'), [createNode({ type: 'service', x: 0, y: 0, id: 'a' })]);
    named.flows = [{ id: 'f', title: 'Checkout', steps: [] }];
    expect(presentationOffered(named, named)).toBe(false);
  });

  it('is offered for a connector on screen, and for a playable flow in another room', () => {
    const a = createNode({ type: 'service', x: 0, y: 0, id: 'a' });
    const b = createNode({ type: 'service', x: 200, y: 0, id: 'b' });
    const linked = addEdges(addNodes(createDocument('Linked'), [a, b]), [createEdge({ source: 'a', target: 'b', id: 'e' })]);
    expect(presentationOffered(linked, linked)).toBe(true);

    const childA = createNode({ type: 'service', x: 0, y: 0, id: 'c1' });
    const childB = createNode({ type: 'service', x: 80, y: 0, id: 'c2' });
    const parent = {
      ...createNode({ type: 'service', x: 0, y: 0, id: 'p' }),
      inside: {
        nodes: [childA, childB],
        edges: [createEdge({ source: 'c1', target: 'c2', id: 'ie' })],
        flows: [{ id: 'inner', title: 'Inside', steps: [{ id: 's', edgeId: 'ie' }] }],
        viewport: { x: 0, y: 0, zoom: 1 },
      },
    };
    const outer = addNodes(createDocument('Outer'), [parent]);
    expect(outer.edges).toHaveLength(0);
    expect(presentationOffered(outer, outer)).toBe(true);
  });

  it('keeps its answer when only positions change, and drops it when the connectors do', () => {
    const a = createNode({ type: 'service', x: 0, y: 0, id: 'a' });
    const b = createNode({ type: 'service', x: 200, y: 0, id: 'b' });
    const file = addEdges(addNodes(createDocument('Held'), [a, b]), [createEdge({ source: 'a', target: 'b', id: 'e' })]);
    expect(presentationOffered(file, file)).toBe(true);
    const moved = { ...file, nodes: file.nodes.map((node) => ({ ...node, x: node.x + 40 })) };
    expect(presentationOffered(moved, moved)).toBe(true);
    const cleared = { ...moved, edges: [] };
    expect(presentationOffered(cleared, cleared)).toBe(false);
  });
});
