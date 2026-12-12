import { describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../src/document/factory';
import { projectNodes, type DraftRfNode } from '../src/canvas/projection';

/**
 * What React Flow measured of a shape is kept while the shape is the same size.
 *
 * A node handed to React Flow without `measured` is one it has never seen: it forgets where the
 * handles are and waits for its resize observer. Until that answers, a press on one of that shape's
 * handles starts nothing. Selecting, moving, restacking and undoing change none of what was
 * measured, so none of them may cost a shape its handles.
 */

const OPTIONS = { selectedNodes: new Set<string>(), selectedEdges: new Set<string>(), interactive: true };

function measuredScene() {
  const doc = {
    ...createDocument('Measured'),
    nodes: [
      createNode({ id: 'outer', type: 'group', x: 0, y: 0, width: 600, height: 400, z: 0 }),
      createNode({ id: 'svc', type: 'service', x: 80, y: 120, width: 160, height: 80, z: 1, parentId: 'outer' }),
      createNode({ id: 'db', type: 'database', x: 320, y: 120, width: 160, height: 90, z: 1, parentId: 'outer' }),
    ],
  };
  // As React Flow leaves them once each has been measured.
  const first = projectNodes(doc, [], OPTIONS).map((node): DraftRfNode => ({ ...node, measured: { width: node.width, height: node.height } }));
  return { doc, first };
}

describe('what React Flow measured of a shape', () => {
  it('goes with it through a selection, a move and a restack', () => {
    const { doc, first } = measuredScene();
    const selected = projectNodes(doc, first, { ...OPTIONS, selectedNodes: new Set(['svc', 'outer']) });
    expect(selected.map((node) => node.measured)).toEqual(first.map((node) => node.measured));
    expect(selected.find((node) => node.id === 'svc')!.selected).toBe(true);

    const moved = { ...doc, nodes: doc.nodes.map((node) => ({ ...node, x: node.x + 40, y: node.y - 20, z: node.z + 3 })) };
    const after = projectNodes(moved, selected, OPTIONS);
    expect(after.every((node, index) => node !== selected[index])).toBe(true);
    expect(after.map((node) => node.measured)).toEqual(first.map((node) => node.measured));

    const readOnly = projectNodes(moved, after, { ...OPTIONS, interactive: false });
    expect(readOnly.map((node) => node.measured)).toEqual(first.map((node) => node.measured));
  });

  it('is left behind when the shape changes size, so React Flow measures it again', () => {
    const { doc, first } = measuredScene();
    const resized = { ...doc, nodes: doc.nodes.map((node) => (node.id === 'svc' ? { ...node, width: 220 } : node)) };
    const after = projectNodes(resized, first, OPTIONS);
    expect(after.find((node) => node.id === 'svc')!.measured).toBeUndefined();
    // The others are the very objects they were.
    expect(after.find((node) => node.id === 'db')).toBe(first.find((node) => node.id === 'db'));
  });

  it('is not invented for a shape that was never measured', () => {
    const { doc } = measuredScene();
    const unmeasured = projectNodes(doc, [], OPTIONS);
    const after = projectNodes(doc, unmeasured, { ...OPTIONS, selectedNodes: new Set(['svc']) });
    expect(after.find((node) => node.id === 'svc')!.measured).toBeUndefined();
  });
});
