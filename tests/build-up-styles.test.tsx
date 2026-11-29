import { render } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BuildUpStyles } from '../src/canvas/BuildUpStyles';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftFlow } from '../src/document/types';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';

/**
 * The build-up stylesheet is in the page only while a flow that builds its picture up is being
 * presented. Its rules are `:has` rules over every shape and connector, and a browser keeps them
 * answered for as long as they exist: always in the page, they slowed every drag, keystroke and
 * click with nothing being presented (`tests/performance.test.ts`).
 */
const flow = (buildUp: boolean): DraftFlow => ({ id: buildUp ? 'built' : 'plain', title: 'Told', ...(buildUp ? { buildUp: true as const } : {}), steps: [{ id: 's1', edgeId: 'ab' }] });
const sheet = () => document.querySelector('style[data-dc-build-up]');

beforeEach(() => {
  __resetInteraction();
  const nodes = [createNode({ id: 'a', type: 'service', x: 0, y: 0 }), createNode({ id: 'b', type: 'service', x: 300, y: 0 })];
  useEditorStore.setState({
    document: { ...createDocument('Sheet'), nodes, edges: [createEdge({ id: 'ab', source: 'a', target: 'b' })], flows: [flow(true), flow(false)] },
    path: [],
    outer: null,
    mode: 'edit',
    flowPlayback: { active: false, flowId: null, step: 0 },
  });
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the build-up stylesheet', () => {
  it('is not in the page while editing, whatever the diagram holds', () => {
    render(<BuildUpStyles />);
    expect(sheet()).toBeNull();
    // An edit, a selection, a flow chosen for its lens: none of them is a presentation.
    act(() => useEditorStore.getState().updateNodeText('a', 'Shop'));
    act(() => useEditorStore.getState().setSelectedFlowId('built'));
    expect(sheet()).toBeNull();
  });

  it('comes with a presentation that builds up, and goes with it', () => {
    render(<BuildUpStyles />);
    act(() => useEditorStore.getState().setFlowPlayback({ active: true, flowId: 'built', step: 0, stage: 'opening' }));
    expect(sheet()).not.toBeNull();
    act(() => useEditorStore.getState().setFlowPlayback({ active: false, flowId: null, step: 0, stage: undefined }));
    expect(sheet()).toBeNull();
  });

  it('stays out for a presentation that does not build up', () => {
    render(<BuildUpStyles />);
    act(() => useEditorStore.getState().setFlowPlayback({ active: true, flowId: 'plain', step: 1, stage: undefined }));
    expect(sheet()).toBeNull();
  });
});
