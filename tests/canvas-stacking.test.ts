import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { projectEdges, projectNodes } from '../src/canvas/projection';
import { heldShort } from '../src/edges/contact';

/**
 * What sits in front of what on the canvas. React Flow lifts a selected node by 1,000
 * (`elevateNodesOnSelect`); a boundary must not rise with it, or selecting the outer of two
 * boundaries buries the inner one (and every connector inside) until the outer is let go.
 */

const SELECTED_LIFT = 1000;

function stacking(selected: string[]) {
  const doc = {
    ...createDocument('Stacking'),
    nodes: [
      createNode({ id: 'outer', type: 'group', x: 0, y: 0, width: 600, height: 400, z: 0 }),
      createNode({ id: 'inner', type: 'group', x: 40, y: 60, width: 300, height: 260, z: 1, parentId: 'outer' }),
      createNode({ id: 'svc', type: 'service', x: 80, y: 120, width: 160, height: 80, z: 2, parentId: 'inner' }),
    ],
  };
  const projected = projectNodes(doc, [], { selectedNodes: new Set(selected), selectedEdges: new Set(), interactive: true });
  // The z React Flow paints with: what we project, plus its own lift for a selected node.
  return Object.fromEntries(projected.map((node) => [node.id, node.zIndex! + (node.selected ? SELECTED_LIFT : 0)]));
}

describe('canvas stacking', () => {
  it('keeps a selected boundary below the boundaries nested in it', () => {
    const z = stacking(['outer']);
    expect(z.outer).toBeLessThan(z.inner!);
    expect(z.outer).toBeLessThan(z.svc!);
    expect(z).toEqual(stacking([]));
  });

  // Its grips were drawn under the other one: no resize pointer, and a press took the other boundary.
  it('brings a selected boundary in front of one that lies over its edge, with what is in it', () => {
    const boundary = (id: string, x: number, y: number, width: number, height: number, z: number) => createNode({ id, type: 'group', x, y, width, height, z });
    const nodes = [
      boundary('zone', 0, 0, 300, 300, 0),
      boundary('subnet', 40, 60, 120, 120, 1),
      boundary('region', 200, 100, 400, 300, 5),
      boundary('elsewhere', 2000, 2000, 300, 300, 9),
      createNode({ id: 'svc', type: 'service', x: 60, y: 80, z: 0 }),
    ];
    const z = (selected: string[], of = nodes, previous: ReturnType<typeof projectNodes> = []) => {
      const projected = projectNodes({ ...createDocument('Stacking'), nodes: of }, previous, { selectedNodes: new Set(selected), selectedEdges: new Set(), interactive: true });
      return { projected, at: Object.fromEntries(projected.map((node) => [node.id, node.zIndex! + (node.selected ? SELECTED_LIFT : 0)])) };
    };
    const resting = z([]);
    const { projected, at } = z(['zone'], nodes, resting.projected);
    expect(at.zone).toBeGreaterThan(at.region!);
    expect(at.subnet! - at.zone!).toBe(1);
    // Behind every shape and connector still, and nothing that is not in the way is touched.
    expect(Math.max(at.zone!, at.subnet!)).toBeLessThan(0);
    for (const id of [2, 3, 4]) expect(projected[id]).toBe(resting.projected[id]);
    expect(z([], nodes, projected).at).toEqual(resting.at);

    // Inside another that was drawn later, and the very same size as it.
    expect(z(['inner'], [boundary('inner', 50, 50, 100, 100, 0), boundary('outer', 0, 0, 400, 400, 0)]).at.inner).toBeGreaterThan(-1000);
    expect(z(['a'], [boundary('a', 0, 0, 400, 400, 0), boundary('b', 0, 0, 400, 400, 0)]).at.a).toBeGreaterThan(-1000);
    // Numbered so far apart that it would come up among the shapes: it stays where it was.
    expect(z(['a'], [boundary('a', 0, 0, 400, 400, 0), boundary('b', 100, 100, 400, 400, 1200)]).at.a).toBe(-1000);
  });

  it('still lifts a selected shape over its neighbours', () => {
    expect(stacking(['svc']).svc).toBe(stacking([]).svc! + SELECTED_LIFT);
  });

  // A connector in front of a shape it ends at covers half of the dot it meets there.
  it('never puts a connector in front of a shape it ends at, unless it is the one selected', () => {
    const doc = {
      ...createDocument('Stacking'),
      nodes: [
        createNode({ id: 'a', type: 'service', x: 0, y: 0, z: 3 }),
        createNode({ id: 'b', type: 'service', x: 400, y: 0, z: 0 }),
        createNode({ id: 'behind', type: 'service', x: 400, y: 200, z: -2 }),
        createNode({ id: 'boundary', type: 'group', x: 0, y: 400, width: 200, height: 200, z: 0 }),
        createNode({ id: 'sequence', type: 'sequence', x: 400, y: 400, width: 400, height: 300, z: 1 }),
      ],
      edges: [
        createEdge({ id: 'ab', source: 'a', target: 'b' }),
        createEdge({ id: 'a-behind', source: 'a', target: 'behind' }),
        createEdge({ id: 'a-boundary', source: 'a', target: 'boundary' }),
        createEdge({ id: 'a-inside', source: 'a', target: 'sequence', targetAnchor: { side: 'left', offset: 0.5, participantId: 'p' } }),
      ],
    };
    const z = (nodes: string[], edges: string[] = []) =>
      Object.fromEntries(projectEdges(doc, [], { selectedNodes: new Set(nodes), selectedEdges: new Set(edges), interactive: true }).map((edge) => [edge.id, edge.zIndex]));
    // One drawn to a participant lands inside the sequence, and has to be seen there.
    expect(z([])).toEqual({ ab: 0, 'a-behind': -2, 'a-boundary': 0, 'a-inside': 2 });
    expect(z(['a'])).toEqual(z([]));
    expect(z(['sequence'])['a-inside']).toBe(2 + SELECTED_LIFT);
    expect(z([], ['ab']).ab).toBe(SELECTED_LIFT);
  });

  // Among the others, a moving connector had everything round it painted again on every frame.
  it('brings the connectors of a selected shape up only while it is carried', () => {
    const doc = {
      ...createDocument('Stacking'),
      nodes: ['a', 'b', 'c'].map((id, index) => createNode({ id, type: 'service', x: index * 400, y: 0, z: 0 })),
      edges: [createEdge({ id: 'ab', source: 'a', target: 'b' }), createEdge({ id: 'bc', source: 'b', target: 'c' })],
    };
    const at = (nodes: string[], carried: string[], previous: ReturnType<typeof projectEdges> = []) =>
      projectEdges(doc, previous, { selectedNodes: new Set(nodes), selectedEdges: new Set(), interactive: true, carried: new Set(carried) });
    const z = (edges: ReturnType<typeof projectEdges>) => edges.map((edge) => edge.zIndex);

    const resting = at(['a'], []);
    expect(z(resting)).toEqual([0, 0]);
    const held = at(['a'], ['a'], resting);
    // In front of the shape itself, which React Flow lifts by one.
    expect(z(held)).toEqual([2 * SELECTED_LIFT, 0]);
    // The rest are the same objects, so picking a shape up renders its own connectors and no others.
    expect(held[1]).toBe(resting[1]);
    expect(z(at(['a'], [], held))).toEqual([0, 0]);
    // What a boundary carries along is not lifted, so neither is what is drawn to it.
    expect(z(at([], ['a']))).toEqual([0, 0]);
  });

  // A boundary lies behind every connector, so a press finds one only short of the dot it meets there.
  it('leaves the end of a connector at a boundary to the boundary, and nothing else of it', () => {
    const at = (source: boolean, target: boolean) => ({ source, target });
    const bent = 'M0 0L90 0Q100 0 100 10L100 80';
    expect(heldShort(bent, 6, at(true, false))).toBe('M6 0L90 0Q100 0 100 10L100 80');
    expect(heldShort(bent, 6, at(false, true))).toBe('M0 0L90 0Q100 0 100 10L100 74');
    expect(heldShort('M0 0L30 40', 5, at(true, true))).toBe('M3 4L27 36');
    // Never more than half of a last piece that is hardly there, and a curve is left whole.
    expect(heldShort('M0 0L8 0L8 50', 6, at(true, false))).toBe('M4 0L8 0L8 50');
    expect(heldShort('M0 0C40 0 60 80 100 80', 6, at(true, true))).toBe('M0 0C40 0 60 80 100 80');
  });
});
