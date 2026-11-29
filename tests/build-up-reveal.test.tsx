import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, render } from '@testing-library/react';
import { ReactFlowProvider, type EdgeProps, type NodeProps } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DraftEdgeView } from '../src/canvas/DraftEdgeView';
import { DraftNodeView } from '../src/canvas/DraftNodeView';
import { commandsFor } from '../src/commands/registry';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftDocument, DraftFlow, DraftNode } from '../src/document/types';
import { useEditorStore, type FlowPlaybackState } from '../src/store/editorStore';
import { PRESENTATION_AT_REST, useUiStore } from '../src/store/uiStore';
import { stubContext } from './commandStubs';

/**
 * A built-up flow on the canvas: what the views do with `presentation/buildUp.ts`'s answer.
 *
 * The room inside a shape: a shop that calls payments, told in one step, with a ledger a later
 * step brings in. A walkthrough lands in it on step 1, so both views mount as "arriving", having
 * never been "unseen" here.
 */
const shop = createNode({ id: 'shop', type: 'service', x: 0, y: 0, width: 160, height: 80, text: 'Shop' });
const pay = createNode({ id: 'pay', type: 'service', x: 400, y: 0, width: 160, height: 80, text: 'Payments' });
const ledger: DraftNode = {
  ...createNode({ id: 'ledger', type: 'service', x: 800, y: 0, width: 160, height: 80, text: 'Ledger' }),
  attachments: [{ id: 'n1', type: 'note', text: 'Append only' }],
};
const call = createEdge({ id: 'shop>pay', source: 'shop', target: 'pay' });
const write = createEdge({ id: 'pay>ledger', source: 'pay', target: 'ledger', label: 'records' });
const paying: DraftFlow = {
  id: 'paying',
  title: 'Paying',
  buildUp: true,
  steps: [
    { id: 's1', edgeId: 'shop>pay', extraNodeIds: ['shop'] },
    { id: 's2', edgeId: 'pay>ledger' },
  ],
};
const room: DraftDocument = { ...createDocument('Inside the store'), nodes: [shop, pay, ledger], edges: [call, write], flows: [paying] };

const REST: FlowPlaybackState = { active: false, flowId: null, step: 0 };
const frame = { path: [], flowId: 'tour', step: 2 };
const OUTSIDE: FlowPlaybackState = { active: true, flowId: 'tour', step: 2 };
/** Step 1 in here, with the step that went inside left waiting. */
const INSIDE: FlowPlaybackState = { active: true, flowId: 'paying', step: 1, outer: [frame] };

/** The telling as `commands/presentation.ts` writes it across a room change: put to rest, then told in the room arrived in. */
function arriveIn(playback: FlowPlaybackState, from: FlowPlaybackState, flying = true) {
  useEditorStore.setState({ mode: 'present', flowPlayback: from });
  useUiStore.getState().setPresentation({ crossing: flying });
  useEditorStore.setState({ flowPlayback: REST });
  useEditorStore.setState({ document: room, flowPlayback: playback });
}

/** A frame goes by: what was held for the room to land is let go on the next one. */
function nextFrame() {
  act(() => vi.advanceTimersByTime(20));
}

function landed() {
  act(() => useUiStore.getState().setPresentation({ crossing: false }));
  nextFrame();
}

const rfNodes = room.nodes.map((node) => ({ id: node.id, position: { x: node.x, y: node.y }, width: node.width, height: node.height, data: {} }));

function mountEdge(id: string) {
  const props = { id, source: '', target: '', selected: false } as unknown as EdgeProps;
  const view = render(
    <ReactFlowProvider initialNodes={rfNodes}>
      <svg>
        <DraftEdgeView {...props} />
      </svg>
    </ReactFlowProvider>,
  );
  return { ...view, edge: () => view.container.querySelector('.dc-edge') };
}

function mountNode(id: string) {
  const node = room.nodes.find((candidate) => candidate.id === id)!;
  const props = {
    id, selected: false, width: node.width, height: node.height, positionAbsoluteX: 0, positionAbsoluteY: 0, dragging: false,
    type: 'draft', data: { id }, zIndex: 0, isConnectable: true, selectable: true, draggable: true, deletable: true,
  } as NodeProps;
  const view = render(
    <ReactFlowProvider>
      <DraftNodeView {...props} />
    </ReactFlowProvider>,
  );
  return { ...view, shape: () => view.container.querySelector('.dc-node') };
}

function reducedMotion(reduce: boolean) {
  window.matchMedia = ((query: string) => ({ matches: reduce && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  vi.useFakeTimers();
  reducedMotion(false);
  useEditorStore.setState({ document: createDocument('Outside'), path: [], mode: 'edit', flowPlayback: REST, selection: { nodes: [], edges: [] }, selectedFlowId: null });
  useUiStore.setState({ presentation: PRESENTATION_AT_REST });
});

afterEach(() => {
  vi.useRealTimers();
  // @ts-expect-error jsdom has none of its own: put back as found.
  delete window.matchMedia;
});

describe('the first step shown after a room change', () => {
  it('draws its connector once the room has landed, and not while it is still flying in', () => {
    arriveIn(INSIDE, OUTSIDE);
    const { edge, container } = mountEdge('shop>pay');
    // Under the picture of the room being left: not in the picture yet, and no pen.
    expect(edge()).toHaveAttribute('data-buildup', 'unseen');
    expect(container.querySelector('.dc-edge-draw')).toBeNull();

    landed();
    expect(edge()).toHaveAttribute('data-buildup', 'arriving');
    expect(edge()).toHaveAttribute('data-drawing', 'true');
    expect(container.querySelector('.dc-edge-draw')).not.toBeNull();

    // Once, and then the connector is itself.
    act(() => vi.advanceTimersByTime(2000));
    expect(edge()).not.toHaveAttribute('data-drawing');
    expect(container.querySelector('.dc-edge-draw')).toBeNull();
  });

  it('draws once: a connector mounted again on the same step is simply there', () => {
    // React Flow mounts a connector afresh when its shapes move.
    arriveIn(INSIDE, OUTSIDE);
    const first = mountEdge('shop>pay');
    landed();
    expect(first.container.querySelector('.dc-edge-draw')).not.toBeNull();
    act(() => vi.advanceTimersByTime(2000));
    first.unmount();
    const again = mountEdge('shop>pay');
    nextFrame();
    expect(again.edge()).toHaveAttribute('data-buildup', 'arriving');
    expect(again.container.querySelector('.dc-edge-draw')).toBeNull();
  });

  it('draws at once when no move is played for the room change', () => {
    arriveIn(INSIDE, OUTSIDE, false);
    const { edge, container } = mountEdge('shop>pay');
    // Painted as unseen first, so the reveal has something to come in from.
    expect(edge()).toHaveAttribute('data-buildup', 'unseen');
    nextFrame();
    expect(edge()).toHaveAttribute('data-drawing', 'true');
    expect(container.querySelector('.dc-edge-draw')).not.toBeNull();
  });

  it('brings in the shape the line points at as the line reaches it', () => {
    arriveIn(INSIDE, OUTSIDE);
    const { shape } = mountNode('pay');
    expect(shape()).toHaveAttribute('data-buildup', 'unseen');
    landed();
    expect(shape()).toHaveAttribute('data-buildup', 'arriving');
    // The shop arrives with the line, so Payments waits for it and then for the line.
    expect(shape()).toHaveAttribute('data-reveal', 'source-line');
    act(() => vi.advanceTimersByTime(2000));
    expect(shape()).not.toHaveAttribute('data-reveal');
  });

  it('leaves alone a shape that waits for no line: it is there with the room', () => {
    arriveIn(INSIDE, OUTSIDE);
    const { shape } = mountNode('shop');
    expect(shape()).toHaveAttribute('data-buildup', 'arriving');
    expect(shape()).not.toHaveAttribute('data-reveal');
  });

  it('never draws stepping back onto a step', () => {
    // Back out of a shape, onto the step that went inside it: told before, so nothing performs.
    const deeper: FlowPlaybackState = { active: true, flowId: 'cards', step: 1, outer: [frame, { path: ['pay'], flowId: 'paying', step: 1 }] };
    arriveIn(INSIDE, deeper);
    const { edge, container } = mountEdge('shop>pay');
    expect(edge()).toHaveAttribute('data-buildup', 'arriving');
    landed();
    expect(edge()).not.toHaveAttribute('data-drawing');
    expect(container.querySelector('.dc-edge-draw')).toBeNull();
  });

  it('never draws under reduced motion', () => {
    reducedMotion(true);
    arriveIn(INSIDE, OUTSIDE, false);
    const { edge, container } = mountEdge('shop>pay');
    nextFrame();
    expect(edge()).toHaveAttribute('data-buildup', 'arriving');
    expect(container.querySelector('.dc-edge-draw')).toBeNull();
  });

  it('never draws for a room opened by hand at the same step', () => {
    // Looked inside something else in the middle of a walkthrough, and came back: the telling is
    // picked up where it was, and what it had shown is simply there.
    useEditorStore.setState({ mode: 'present', document: room, flowPlayback: INSIDE });
    useEditorStore.setState({ flowPlayback: REST });
    useEditorStore.setState({ flowPlayback: { ...INSIDE } });
    const { edge, container } = mountEdge('shop>pay');
    nextFrame();
    expect(edge()).toHaveAttribute('data-buildup', 'arriving');
    expect(container.querySelector('.dc-edge-draw')).toBeNull();
  });

  it('still draws a connector the next step brings in, as it always did', () => {
    arriveIn(INSIDE, OUTSIDE);
    const { edge, container } = mountEdge('pay>ledger');
    landed();
    expect(edge()).toHaveAttribute('data-buildup', 'unseen');
    act(() => useEditorStore.setState({ flowPlayback: { ...INSIDE, step: 2 } }));
    expect(edge()).toHaveAttribute('data-buildup', 'arriving');
    expect(container.querySelector('.dc-edge-draw')).not.toBeNull();
  });
});

describe('what is not in the picture yet is not there for assistive technology either', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/buildUp.css'), 'utf8');
  const buildUpCss = css.slice(css.indexOf('- build-up ---'));

  it('hides the connector React Flow names, not only the drawing inside it', () => {
    // React Flow puts the connector's sentence (`aria-label`) on its own wrapper.
    expect(buildUpCss).toMatch(/\.react-flow__edge:has\(\.dc-edge\[data-buildup='unseen'\]\)\s*\{[^}]*visibility:\s*hidden/);
  });

  it('keeps an unseen shape out of the tree and out of the Tab order, handles included', () => {
    expect(buildUpCss).toMatch(/\.dc-node\[data-buildup='unseen'\] \.dc-handle[^{]*\{[^}]*visibility:\s*hidden/);
    useEditorStore.setState({ mode: 'present', document: room, flowPlayback: { active: true, flowId: 'paying', step: 1 } });
    const { shape, container } = mountNode('ledger');
    expect(shape()).toHaveAttribute('data-buildup', 'unseen');
    expect(shape()).toHaveAttribute('aria-hidden', 'true');
    // Presenting makes a shape's attachment tab a Tab stop; not one nobody can see.
    expect(container.querySelector('.dc-attachment-badge')).toHaveAttribute('tabindex', '-1');

    act(() => useEditorStore.setState({ flowPlayback: { active: true, flowId: 'paying', step: 2 } }));
    expect(shape()).not.toHaveAttribute('aria-hidden');
    expect(container.querySelector('.dc-attachment-badge')).toHaveAttribute('tabindex', '0');
  });
});

describe('following a built-up telling while editing', () => {
  it('Select all picks only what is in the picture', () => {
    // A collaborator following along: still editing, with the presenter's telling on screen.
    useEditorStore.setState({ mode: 'edit', document: room, flowPlayback: { active: true, flowId: 'paying', step: 1 } });
    const ctx = stubContext();
    const selectAll = commandsFor(ctx).find((command) => command.id === 'select-all');
    expect(selectAll).toBeDefined();
    void selectAll!.run!(ctx);
    expect(useEditorStore.getState().selection).toEqual({ nodes: ['shop', 'pay'], edges: [] });

    // With nothing being told, everything.
    useEditorStore.setState({ flowPlayback: REST, selection: { nodes: [], edges: [] } });
    const plain = stubContext();
    void commandsFor(plain).find((command) => command.id === 'select-all')!.run!(plain);
    expect(useEditorStore.getState().selection.nodes).toEqual(['shop', 'pay', 'ledger']);
  });
});
