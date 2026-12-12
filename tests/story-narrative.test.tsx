import { act, fireEvent, render, screen } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftFlow } from '../src/document/types';
import { resolveFlowSteps } from '../src/presentation/steps';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { FlowBar } from '../src/ui/Editor/FlowBar';
import { stubPlayback } from './commandStubs';

/**
 * The words of a presentation, as type on the picture. They say each thing once: which step this
 * is belongs to the control strip, so a step's words are the story alone (who to whom, what it
 * says, what the connector means), and a chapter's title is the flow's name and where it goes.
 * Only someone following a presenter, who has no strip, is told the count in the words.
 */
const flow: DraftFlow = {
  id: 'f',
  title: 'A visit',
  steps: [
    { id: 's1', edgeId: 'ab', caption: 'The shopper pays.' },
    { id: 's2', edgeId: 'bc' },
  ],
};
const variant: DraftFlow = { id: 'v', title: 'A visit, declined', variantOf: 'f', steps: [{ id: 'v1', edgeId: 'ab' }] };

function playing(told: DraftFlow, step: number, overrides: Parameters<typeof stubPlayback>[0] = {}) {
  const { document } = useEditorStore.getState();
  const steps = resolveFlowSteps(told, document.edges, document.nodes);
  const flows = document.flows;
  return stubPlayback({
    active: true,
    flow: told,
    flows,
    flowIndex: flows.findIndex((each) => each.id === told.id),
    steps,
    step,
    current: steps[step - 1] ?? null,
    stage: 'step',
    ...overrides,
  });
}
const mount = (playback: ReturnType<typeof stubPlayback>, follower = false) =>
  render(
    <ReactFlowProvider>
      <FlowBar playback={playback} follower={follower} />
    </ReactFlowProvider>,
  );
const words = () => document.querySelector<HTMLElement>('.dc-present-caption');
const title = (kind: 'opening' | 'closing') => document.querySelector<HTMLElement>(`.dc-present-card[data-kind="${kind}"]`);

beforeEach(() => {
  __resetInteraction();
  const a = createNode({ id: 'a', type: 'service', x: 0, y: 0, text: 'Shop' });
  const b = createNode({ id: 'b', type: 'service', x: 300, y: 0, text: 'Pay' });
  const c = createNode({ id: 'c', type: 'service', x: 600, y: 0, text: 'Ledger' });
  useEditorStore.setState({
    document: {
      ...createDocument('Checkout'),
      nodes: [a, b, c],
      edges: [
        createEdge({ id: 'ab', source: 'a', target: 'b', kind: 'event', condition: 'card on file' }),
        createEdge({ id: 'bc', source: 'b', target: 'c' }),
      ],
      flows: [flow, variant],
    },
    path: [],
    outer: null,
    mode: 'present',
    flowPlayback: { active: true, flowId: 'f', step: 1 },
  });
});

afterEach(() => {
  document.body.innerHTML = '';
  useUiStore.getState().resetPresentation();
});

describe('a step’s words', () => {
  it('are the story alone: who to whom, what the step says, and the connector’s own meaning', () => {
    mount(playing(flow, 1));
    const names = [...words()!.querySelectorAll('.dc-present-name')].map((name) => name.textContent);
    expect(names).toEqual(['Shop', 'Pay']);
    expect(words()!.querySelector('.dc-present-text')?.textContent).toBe('The shopper pays.');
    expect([...words()!.querySelectorAll('.dc-present-chip')].map((chip) => chip.textContent)).toEqual(['[card on file]', 'event']);
    expect(screen.getByRole('region', { name: 'Step details' })).toBe(words());
  });

  it('keep the code a connector carries until it is asked for, and close it with the step', () => {
    const { document } = useEditorStore.getState();
    const edges = document.edges.map((edge) => (edge.id === 'ab' ? { ...edge, details: { language: 'json' as const, code: '{ "card": "4242" }' } } : edge));
    useEditorStore.setState({ document: { ...document, edges } });
    const view = mount(playing(flow, 1));
    const toggle = () => screen.getByRole('button', { name: /detail/i });
    // There to be asked for, and not shown: it may hold what nobody meant an audience to read.
    expect(toggle().textContent).toBe('Show detail');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(words()!.querySelector('.dc-present-detail')).toBeNull();
    expect(globalThis.document.querySelector('.dc-explain-detail')).toBeNull();

    fireEvent.click(toggle());
    expect(toggle().textContent).toBe('Hide detail');
    expect(words()!.getAttribute('data-detail')).toBe('open');
    expect(words()!.querySelector('.dc-present-detail')?.textContent).toContain('4242');
    // The key is the same control.
    fireEvent.keyDown(window, { key: 'd' });
    expect(words()!.querySelector('.dc-present-detail')).toBeNull();
    fireEvent.keyDown(window, { key: 'D' });
    expect(words()!.querySelector('.dc-present-detail')).not.toBeNull();

    // Asked for on one step is asked for on that step: the next opens nothing.
    view.unmount();
    mount(playing(flow, 2));
    expect(words()!.querySelector('.dc-present-detail')).toBeNull();
    expect(screen.queryByRole('button', { name: /detail/i })).toBeNull();
    // A step whose connector carries none has no key for it either.
    fireEvent.keyDown(window, { key: 'd' });
    expect(useUiStore.getState().presentation.detail).toBe('f:1');
  });

  it('offer someone following a presenter the same control over their own copy', () => {
    const { document } = useEditorStore.getState();
    const edges = document.edges.map((edge) => (edge.id === 'ab' ? { ...edge, details: { language: 'json' as const, code: '{}' } } : edge));
    useEditorStore.setState({ document: { ...document, edges } });
    mount(playing(flow, 1), true);
    expect(words()!.querySelector('.dc-present-detail')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show detail' }));
    expect(words()!.querySelector('.dc-present-detail')).not.toBeNull();
  });

  it('do not repeat which step this is: the strip says it, once', () => {
    mount(playing(flow, 1));
    expect(words()!.textContent).not.toMatch(/Step 1/);
    expect(words()!.querySelector('.dc-present-eyebrow')).toBeNull();
    expect(document.querySelectorAll('.dc-explain-count')).toHaveLength(1);
    expect(document.querySelector('.dc-explain-count')?.textContent).toMatch(/1\s*\/\s*2/);
  });

  it('tell someone following a presenter the count, who has no strip to read it from', () => {
    mount(playing(flow, 2), true);
    expect(words()!.querySelector('.dc-present-eyebrow')?.textContent).toBe('Step 2 of 2');
    expect(document.querySelector('.dc-explain-count')).toBeNull();
  });

  it('say which flow a variant is a variant of', () => {
    useEditorStore.setState({ flowPlayback: { active: true, flowId: 'v', step: 1 } });
    mount(playing(variant, 1));
    expect(words()!.querySelector('.dc-present-eyebrow')?.textContent).toBe('Variant of A visit');
  });

  it('sit where the step leaves room, and move when that changes', () => {
    mount(playing(flow, 1));
    expect(words()!.getAttribute('data-region')).toBe('bottom-left');
    act(() => useUiStore.getState().setPresentation({ narrative: 'top-right' }));
    expect(words()!.getAttribute('data-region')).toBe('top-right');
    act(() => useUiStore.getState().setPresentation({ narrative: 'lower-third' }));
    expect(words()!.getAttribute('data-region')).toBe('lower-third');
  });

  it('are set for the window they are shown in', () => {
    mount(playing(flow, 1));
    // Under jsdom the pane has no size, which is life size.
    expect(words()!.style.getPropertyValue('--dc-narrative-scale')).toBe('1');
  });
});

describe('a chapter’s title', () => {
  it('opens on the diagram’s name, the flow’s title and where it goes', () => {
    mount(playing(flow, 0, { stage: 'opening', current: null }));
    const opening = title('opening')!;
    expect(opening.querySelector('.dc-present-eyebrow')?.textContent).toBe('Checkout');
    expect(opening.querySelector('.dc-present-title')?.textContent).toBe('A visit');
    expect([...opening.querySelectorAll('.dc-present-route-stop')].map((stop) => stop.textContent?.replace('→', ''))).toEqual(['Shop', 'Pay', 'Ledger']);
    expect(opening.querySelector('.dc-present-hint')?.textContent).toContain('to begin');
    // How many steps is the strip's to say, as it is while they are told.
    expect(opening.textContent).not.toMatch(/\d+ steps/);
    expect(words()).toBeNull();
  });

  it('keeps a flow that builds its picture up from giving its story away at the opening', () => {
    const built: DraftFlow = { ...flow, buildUp: true };
    mount(playing(built, 0, { stage: 'opening', current: null }));
    expect(title('opening')!.querySelector('.dc-present-route')).toBeNull();
  });

  it('closes by offering to tell it again, or the flow after it', () => {
    const playback = playing(flow, 2, { stage: 'closing', current: null, atEnd: true });
    mount(playback);
    const closing = title('closing')!;
    expect(closing.querySelector('.dc-present-eyebrow')?.textContent).toBe('End of flow');
    screen.getByRole('button', { name: 'Replay' }).click();
    expect(playback.replay).toHaveBeenCalledTimes(1);
    screen.getByRole('button', { name: 'Next: A visit, declined' }).click();
    expect(playback.nextFlow).toHaveBeenCalledTimes(1);
  });

  it('says a walk nobody wrote is a walk, at both ends', () => {
    mount(playing(flow, 0, { stage: 'opening', current: null, derived: true }));
    expect(title('opening')!.textContent).toContain('Following the arrows.');
    document.body.innerHTML = '';
    mount(playing(flow, 2, { stage: 'closing', current: null, derived: true, atEnd: true }));
    expect(title('closing')!.querySelector('.dc-present-eyebrow')?.textContent).toBe('End of the walk');
  });
});
