import { render } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ProposalPreviewLayer } from '../src/canvas/AgentPreviewLayer';
import { previewTagAt } from '../src/canvas/previewTag';
import { createDocument, createNode } from '../src/document/factory';
import { useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';

/**
 * A proposal that moves shapes is shown as tracing paper over the diagram: the whole proposed
 * diagram on one sheet, moved shapes trailing back to where they stand, never each shape twice.
 * One that only adds keeps the light overlay.
 */

const api = createNode({ id: 'api', type: 'service', x: 0, y: 0, text: 'Orders API' });
const db = createNode({ id: 'db', type: 'service', x: 300, y: 0, text: 'Orders database' });

function show(nodes: ReturnType<typeof createNode>[]) {
  useUiStore.setState({ proposalPreview: { proposalId: 'p1', path: [], nodes, edges: [], visible: true } });
  return render(
    <ReactFlowProvider>
      <ProposalPreviewLayer />
    </ReactFlowProvider>,
  );
}

beforeEach(() => {
  useEditorStore.setState({ document: { ...createDocument('Orders'), nodes: [api, db] }, path: [], outer: null });
});

describe('the proposal preview', () => {
  it('lays a rearranging change on a tracing sheet, with trails from where shapes stand', () => {
    const { container } = show([{ ...api, x: 0, y: 200, text: 'Orders gateway' }, db]);
    const layer = container.querySelector('.dc-agent-preview');
    expect(layer?.getAttribute('data-mode')).toBe('sheet');
    expect(container.querySelector('.dc-preview-sheet')).not.toBeNull();
    expect(container.querySelectorAll('.dc-preview-was')).toHaveLength(1);
    expect(container.querySelectorAll('.dc-preview-trails line')).toHaveLength(1);
    // The whole proposed diagram is on the sheet: the renamed shape in ink, the one that stays plain.
    const inks = [...container.querySelectorAll('.dc-preview-ink')].map((el) => el.getAttribute('data-ink'));
    expect(inks.sort()).toEqual(['changed', 'plain']);
  });

  it('draws a shape that only moves plain: its trail says it moved', () => {
    const { container } = show([{ ...api, x: 0, y: 200 }, db]);
    const inks = [...container.querySelectorAll('.dc-preview-ink')].map((el) => el.getAttribute('data-ink'));
    expect(inks).toEqual(['plain', 'plain']);
    expect(container.querySelectorAll('.dc-preview-trails line')).toHaveLength(1);
  });

  it('keeps the light overlay for a change that only adds', () => {
    const cache = createNode({ id: 'cache', type: 'service', x: 300, y: 200, text: 'Orders cache' });
    const { container } = show([api, db, cache]);
    expect(container.querySelector('.dc-agent-preview')?.getAttribute('data-mode')).toBeNull();
    expect(container.querySelector('.dc-preview-sheet')).toBeNull();
  });

  it('lifts the sheet when the person looks at the diagram as it is now', () => {
    useUiStore.setState({ proposalPreview: { proposalId: 'p1', path: [], nodes: [{ ...api, x: 0, y: 200 }, db], edges: [], visible: false } });
    const { container } = render(
      <ReactFlowProvider>
        <ProposalPreviewLayer />
      </ReactFlowProvider>,
    );
    expect(container.querySelector('.dc-preview-sheet')).toBeNull();
  });
});

describe('the tag that names a preview', () => {
  const corner = { x: 100, y: 100 };
  const down = (x: number) => [{ x, y: 0, corner: false }, { x, y: 100, corner: false }];

  it('stands over the top-left corner of what is new', () => {
    expect(previewTagAt(corner, 60, [down(300)], [])).toEqual({ x: 100, y: 72 });
  });

  it('steps to the left of a connector that comes in through it', () => {
    const at = previewTagAt(corner, 60, [down(130)], []);
    expect(at.y).toBe(72);
    expect(at.x + 60).toBeLessThan(130);
  });

  it('steps to the right where a shape already stands on the left', () => {
    const at = previewTagAt(corner, 60, [down(130)], [{ x: 0, y: 40, width: 110, height: 60 }]);
    expect(at.x).toBeGreaterThan(130);
  });

  it('stays where it is when neither side is clear', () => {
    const at = previewTagAt(corner, 60, [down(130)], [{ x: 0, y: 40, width: 110, height: 60 }, { x: 150, y: 40, width: 110, height: 60 }]);
    expect(at).toEqual({ x: 100, y: 72 });
  });
});
