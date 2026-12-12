import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/preferences', () => ({
  readPreference: () => null,
  writePreference: () => undefined,
  removePreference: () => undefined,
}));

import { createDocument, createEdge, createNode } from '../src/document/factory';
import { mergeEdgesInFlows, pruneFlowSteps, setStepDown } from '../src/document/flow';
import { LIMITS } from '../src/document/limits';
import type { DraftDocument, DraftNode } from '../src/document/types';
import { parseDocument } from '../src/document/validate';
import { serializeDocument } from '../src/export/project';
import { chipsFor } from '../src/presentation/stepChips';
import { explaining, stepContextOf } from '../src/presentation/stepContext';
import { signalForEdge } from '../src/presentation/stepSignal';
import { resolveFlowSteps } from '../src/presentation/steps';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { outageEdgeOf, outageIn, outageNodeReading, outageShown, outageStagedIn } from '../src/store/outage';
import { useUiStore } from '../src/store/uiStore';

/*
 * A flow step can be presented as an outage (`DraftFlowStep.down`). The outage is derived from the
 * step being told, the way a beat or a build-up is: read as a walk reads it, never stored as one,
 * and gone with the step. While it shows, the flow lights nothing of its own: two ways of picking
 * parts out are never on the canvas together.
 */

const shape = (id: string, type: DraftNode['type'], text: string, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type, text, x: 0, y: 0 }), ...extra });

/** Checkout writes to a primary with a standby, which it reaches by a path held in reserve. */
function shop(): DraftDocument {
  return {
    ...createDocument('Orders'),
    nodes: [
      shape('shopper', 'actor', 'Shopper'),
      shape('checkout', 'service', 'Checkout'),
      shape('db', 'database', 'Orders DB', { standsAs: 'primary', standsWith: 'r1', succession: 'holds' }),
      shape('standby', 'database', 'Orders DB', { standsAs: 'standby', standsWith: 'r1', succession: 'candidate' }),
    ],
    edges: [
      createEdge({ id: 'buys', source: 'shopper', target: 'checkout', semantic: 'calls' }),
      createEdge({ id: 'writes', source: 'checkout', target: 'db', semantic: 'writes' }),
      { ...createEdge({ id: 'reserve', source: 'checkout', target: 'standby', semantic: 'writes' }), kind: 'failover' },
    ],
    flows: [
      {
        id: 'order',
        title: 'Place an order',
        steps: [
          { id: 's1', edgeId: 'buys' },
          { id: 's2', edgeId: 'writes', caption: 'The primary is lost.', down: ['db'] },
          { id: 's3', edgeId: 'writes' },
        ],
      },
    ],
  };
}

const store = useEditorStore;

function tell(step: number) {
  store.getState().setFlowPlayback({ active: true, flowId: 'order', step, stage: undefined, phase: 'request' });
}

beforeEach(() => {
  __resetInteraction();
  store.getState().setDocument(shop());
  store.getState().setMode('edit');
  store.getState().endOutage();
  store.getState().setFlowPlayback({ active: false, flowId: null, step: 0 });
  useUiStore.setState({ readOnly: null });
});

describe('the step, in the file', () => {
  it('keeps what it takes down through a save and an open, and drops what is no longer there', () => {
    const file = shop();
    const reopened = parseDocument(serializeDocument(file));
    if (!reopened.ok) throw new Error(reopened.error);
    expect(reopened.document.flows[0]!.steps[1]!.down).toEqual(['db']);

    const dangling = { ...file, flows: [{ ...file.flows[0]!, steps: [{ id: 's2', edgeId: 'writes', down: ['db', 'gone', 'db', 7] as unknown as string[] }] }] };
    const parsed = parseDocument(JSON.stringify(dangling));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.document.flows[0]!.steps[0]!.down).toEqual(['db']);
  });

  it('is set and cleared as one edit, of things in the room only, a few at most', () => {
    const file = shop();
    const set = setStepDown(file, 'order', 's3', ['standby', 'nobody', 'standby', 'db']);
    expect(set.flows[0]!.steps[2]!.down).toEqual(['standby', 'db']);
    expect(setStepDown(set, 'order', 's3', ['standby', 'db'])).toBe(set);
    const cleared = setStepDown(set, 'order', 's3', undefined);
    expect(cleared.flows[0]!.steps[2]).toEqual({ id: 's3', edgeId: 'writes' });
    const many = Array.from({ length: LIMITS.maxStepDown + 3 }, (_, index) => shape(`n${index}`, 'service', `N${index}`));
    const wide = { ...file, nodes: [...file.nodes, ...many] };
    expect(setStepDown(wide, 'order', 's3', many.map((node) => node.id)).flows[0]!.steps[2]!.down).toHaveLength(LIMITS.maxStepDown);
  });

  it('loses a shape that is deleted, and keeps both scenarios when two connectors become one', () => {
    const file = shop();
    expect(pruneFlowSteps(file, new Set(), new Set(['db'])).flows[0]!.steps[1]).toEqual({ id: 's2', edgeId: 'writes', caption: 'The primary is lost.' });
    const two = { ...file, flows: [{ ...file.flows[0]!, steps: [{ id: 'a', edgeId: 'writes', down: ['db'] }, { id: 'b', edgeId: 'reserve', down: ['standby'] }] }] };
    const joined = { ...two, edges: [...two.edges, createEdge({ id: 'one', source: 'checkout', target: 'db', semantic: 'writes' })] };
    expect(mergeEdgesInFlows(joined, 'writes', 'reserve', 'one').flows[0]!.steps).toEqual([{ id: 'a', edgeId: 'one', down: ['db', 'standby'] }]);
  });
});

describe('the step, while it is told', () => {
  it('shows the outage a walk would, with no walk open and nothing saved', () => {
    const before = store.getState().document;
    tell(2);
    const state = store.getState();
    expect(state.outage.active).toBe(false);
    expect(outageStagedIn(state)).toBe(true);
    expect(outageShown(state)).toMatchObject({ active: true, down: 'db', whole: true, cut: null, also: [] });
    expect(outageNodeReading(state, 'db')).toBe('down');
    expect(outageNodeReading(state, 'standby')).toBe('standing-in');
    expect(outageNodeReading(state, 'checkout')).toBe('rerouted');
    expect(outageEdgeOf(state, 'reserve')).toBe('recovery');
    expect(outageIn(state)!.headline).toMatch(/^Orders DB \(primary\) is down\. Orders DB \(standby\) stands in, as drawn\./);
    expect(state.document).toBe(before);
    expect(state.history.past).toHaveLength(0);
  });

  it('is the same reading for as long as the step is, and gone with it', () => {
    tell(2);
    const reading = outageIn(store.getState());
    const shown = outageShown(store.getState());
    // A drag hands over new shapes; nothing the outage reads has changed.
    store.getState().updateNodeById('shopper', { x: 300 });
    expect(outageShown(store.getState())).toBe(shown);
    expect(outageIn(store.getState())).toBe(reading);

    tell(3);
    expect(outageStagedIn(store.getState())).toBe(false);
    expect(outageIn(store.getState())).toBeNull();
    expect(outageNodeReading(store.getState(), 'db')).toBeNull();
    tell(2);
    expect(outageStagedIn(store.getState())).toBe(true);
    store.getState().setFlowPlayback({ active: false, flowId: null, step: 0 });
    expect(outageStagedIn(store.getState())).toBe(false);
  });

  it('lights nothing of the flow: no dimming, no signal, no parts picked out', () => {
    tell(1);
    expect(explaining(store.getState())).toBe(true);
    expect(signalForEdge(store.getState(), 'buys')).not.toBeNull();

    tell(2);
    const context = stepContextOf(store.getState())!;
    expect(context.down).toEqual(['db']);
    expect(explaining(store.getState())).toBe(false);
    expect(signalForEdge(store.getState(), 'writes')).toBeNull();
    expect([context.sources.size, context.targets.size, context.signals.size, context.landing.size]).toEqual([0, 0, 0, 0]);
  });

  it('takes several things down together, and only what is still drawn', () => {
    const file = shop();
    store.getState().setDocument({ ...file, flows: [{ ...file.flows[0]!, steps: [{ id: 's1', edgeId: 'writes', down: ['db', 'standby'] }] }] });
    tell(1);
    expect(outageShown(store.getState())).toMatchObject({ down: 'db', also: ['standby'] });
    expect(outageNodeReading(store.getState(), 'standby')).toBe('down');
    expect(outageNodeReading(store.getState(), 'checkout')).toBe('failing');
  });

  it('never takes a walk the person opened over', () => {
    store.getState().takeDown('standby');
    expect(outageStagedIn(store.getState())).toBe(false);
    expect(outageShown(store.getState())).toBe(store.getState().outage);
    // Telling a flow puts the walk away, as it always has; the step's own outage is then shown.
    store.getState().setMode('present');
    tell(2);
    expect(store.getState().outage.active).toBe(false);
    expect(outageShown(store.getState()).down).toBe('db');
    // And while presenting, nothing is taken down by hand under a flow.
    store.getState().takeDown('standby');
    expect(store.getState().outage.active).toBe(false);
  });

  it('is set from the store as one undo step', () => {
    store.getState().setFlowStepDown('order', 's3', ['standby']);
    expect(store.getState().document.flows[0]!.steps[2]!.down).toEqual(['standby']);
    expect(store.getState().history.past).toHaveLength(1);
    store.getState().undo();
    expect(store.getState().document.flows[0]!.steps[2]!.down).toBeUndefined();
  });
});

describe('the step, in words', () => {
  it('resolves what it takes down to the shapes still in the room', () => {
    const file = shop();
    const steps = resolveFlowSteps(file.flows[0]!, file.edges, file.nodes);
    expect(steps.map((step) => step.down?.map((node) => node.id))).toEqual([undefined, ['db'], undefined]);
  });

  it('says the scenario as a scenario: "if", never "is"', () => {
    const file = shop();
    const chips = chipsFor(file.edges[1], 1, [], { proposed: false, technologies: [], down: ['Orders DB'] });
    expect(chips[0]).toEqual({ key: 'down', text: 'if Orders DB is down', tone: 'warn' });
    expect(chipsFor(undefined, 1, [], { proposed: false, technologies: [], down: ['Zone A', 'Zone B'] })).toEqual([{ key: 'down', text: 'if Zone A and Zone B are down', tone: 'warn' }]);
    expect(chipsFor(file.edges[1], 1, [], { proposed: false, technologies: [] }).some((chip) => chip.key === 'down')).toBe(false);
  });
});
