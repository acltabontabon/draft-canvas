import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftDocument, DraftEdge, DraftFlow, DraftNode } from '../src/document/types';
import { arrivalOf, junctionEnd } from '../src/presentation/interaction';
import { stepContextOf } from '../src/presentation/stepContext';
import { arrivalFor, junctionEndOf, signalForEdge } from '../src/presentation/stepSignal';
import type { FlowPlaybackState } from '../src/store/editorStore';

/**
 * What the canvas asks about the step's signal: per connector what kind it is, per shape how it
 * lands. Read from the step's one reading, so each answer is a string and every shape and
 * connector the step does not touch gets `null`.
 */
const node = (id: string, type: DraftNode['type'], extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type, x: 0, y: 0, text: id }), ...extra });
const edge = (id: string, source: string, target: string, extra: Partial<DraftEdge> = {}): DraftEdge => ({ ...createEdge({ id, source, target }), ...extra });

const nodes = [
  node('web', 'service'),
  node('api', 'service'),
  node('orders', 'database'),
  node('topic', 'queue'),
  node('out', 'ellipse', { link: 'j_1' }),
  node('in', 'ellipse', { link: 'j_1' }),
  node('partner', 'service'),
  node('planned', 'service', { proposed: true }),
];
const edges = [
  edge('call', 'web', 'api', { semantic: 'http', hasResponse: true }),
  edge('save', 'api', 'orders', { semantic: 'writes' }),
  edge('tell', 'api', 'topic', { semantic: 'publishes' }),
  edge('leave', 'api', 'out', { semantic: 'http' }),
  edge('arrive', 'in', 'partner', { semantic: 'http' }),
  edge('later', 'api', 'planned', { semantic: 'http' }),
  edge('idle', 'web', 'orders', { semantic: 'reads' }),
];
const flow: DraftFlow = {
  id: 'told',
  title: 'Told',
  steps: ['call', 'save', 'tell', 'leave', 'arrive', 'later'].map((edgeId) => ({ id: `s-${edgeId}`, edgeId })),
};

let document: DraftDocument;
const at = (step: number, extra: Partial<FlowPlaybackState> = {}) => ({
  document,
  path: [],
  outer: null,
  flowPlayback: { active: true, flowId: 'told', step, ...extra } as FlowPlaybackState,
});

beforeEach(() => {
  document = { ...createDocument('Signals'), nodes, edges, flows: [flow] };
});

describe('what a signal does where it lands', () => {
  it('a call or its answer swells, what is let go of or stored lands harder, and the rest does not land', () => {
    expect(arrivalOf('request')).toBe('swell');
    expect(arrivalOf('response')).toBe('swell');
    expect(arrivalOf('event')).toBe('pulse');
    expect(arrivalOf('write')).toBe('pulse');
    expect(arrivalOf('handoff')).toBe('none');
    expect(arrivalOf('trace')).toBe('none');
  });

  it('knows which end of a connector is a Junction', () => {
    const [, api, , , out, into] = nodes;
    expect(junctionEnd(api, out)).toBe('target');
    expect(junctionEnd(into, api)).toBe('source');
    expect(junctionEnd(out, into)).toBe('both');
    expect(junctionEnd(api, api)).toBeNull();
    expect(junctionEnd(undefined, api)).toBeNull();
  });
});

describe('the step, asked by the canvas', () => {
  it('names the kind of signal for the step own connector and nothing for any other', () => {
    expect(signalForEdge(at(1), 'call')).toBe('request');
    expect(signalForEdge(at(1), 'save')).toBeNull();
    expect(signalForEdge(at(1), 'idle')).toBeNull();
    expect(signalForEdge(at(2), 'save')).toBe('write');
    expect(signalForEdge(at(3), 'tell')).toBe('event');
    expect(signalForEdge(at(4), 'leave')).toBe('handoff');
  });

  it('lands on the shape the connector points at, in the way its kind lands', () => {
    expect(arrivalFor(at(1), 'api')).toBe('swell');
    expect(arrivalFor(at(1), 'web')).toBeNull();
    expect(arrivalFor(at(1), 'orders')).toBeNull();
    expect(arrivalFor(at(2), 'orders')).toBe('pulse');
    expect(arrivalFor(at(3), 'topic')).toBe('pulse');
  });

  it('the reply half goes back along the same connector and lands where the call began', () => {
    const replying = at(1, { phase: 'response' });
    expect(signalForEdge(replying, 'call')).toBe('response');
    expect(arrivalFor(replying, 'web')).toBe('swell');
    expect(arrivalFor(replying, 'api')).toBeNull();
  });

  it('nothing arrives at a Junction, and what comes out of one lands on the shape it reaches', () => {
    expect(junctionEndOf(at(4), 'leave')).toBe('target');
    expect(arrivalFor(at(4), 'out')).toBe('none');
    expect(signalForEdge(at(5), 'arrive')).toBe('handoff');
    expect(junctionEndOf(at(5), 'arrive')).toBe('source');
    expect(arrivalFor(at(5), 'partner')).toBe('swell');
    // A connector with a shape at both ends has no such end.
    expect(junctionEndOf(at(1), 'call')).toBeNull();
  });

  it('what is only proposed is traced and does not land, whatever its connector says', () => {
    expect(stepContextOf(at(6))?.signals.get('later')).toBe('request');
    expect(signalForEdge(at(6), 'later')).toBe('trace');
    expect(arrivalFor(at(6), 'planned')).toBe('none');
  });

  it('answers nothing while no step is being told', () => {
    const idle = { document, path: [], outer: null, flowPlayback: { active: false, flowId: null, step: 0 } as FlowPlaybackState };
    expect(signalForEdge(idle, 'call')).toBeNull();
    expect(junctionEndOf(idle, 'call')).toBeNull();
    expect(arrivalFor(idle, 'api')).toBeNull();
  });
});
