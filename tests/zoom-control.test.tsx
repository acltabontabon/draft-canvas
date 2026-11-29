import { ReactFlowProvider } from '@xyflow/react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../src/document/factory';
import { addNodes } from '../src/document/operations';
import { useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { ZoomControl } from '../src/ui/Editor/ZoomControl';

function mount() {
  return render(
    <ReactFlowProvider>
      <ZoomControl />
    </ReactFlowProvider>,
  );
}

beforeEach(() => {
  useEditorStore.setState({ document: createDocument('Zoom'), selection: { nodes: [], edges: [] } });
  useUiStore.setState({ fitRequestId: 0 });
});

describe('ZoomControl', () => {
  it('opens a zoom menu from the percentage, and does not fit the view', () => {
    mount();
    const percent = screen.getByRole('button', { name: '100%, zoom' });
    expect(percent).toHaveTextContent('100%');
    fireEvent.click(percent);
    expect(useUiStore.getState().fitRequestId).toBe(0);
    for (const name of [/^Zoom in/, /^Zoom out/, 'Zoom to 100%', '50%', '200%', /^Fit diagram/]) {
      expect(screen.getByRole('menuitem', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('menuitem', { name: 'Fit selection' })).toBeNull();
  });

  it('offers Fit selection only while something is selected', () => {
    const node = createNode({ type: 'service', x: 0, y: 0, id: 'a' });
    useEditorStore.setState({ document: addNodes(createDocument('Zoom'), [node]), selection: { nodes: ['a'], edges: [] } });
    mount();
    fireEvent.click(screen.getByRole('button', { name: '100%, zoom' }));
    expect(screen.getByRole('menuitem', { name: 'Fit selection' })).toBeInTheDocument();
  });
});
