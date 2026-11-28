import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftFlow } from '../src/document/types';
import { buildUpAt, buildUpOf, edgeBuildUp, firstSteps, nodeBuildUp } from '../src/presentation/buildUp';
import { resolveFlowSteps } from '../src/presentation/steps';

/**
 * A flow built up as it is told: what a step names is unseen until the telling reaches it, stays
 * once reached, and everything nobody names is there from the start. One pure function of the flow
 * and where the telling is, so forwards, backwards and a jump are the same question.
 *
 * The room: a shopper, a shop, a payments service and a ledger in a row, a legend nobody names, and
 * an audit log wired to the ledger by a connector nobody names either.
 */
const node = (id: string, x: number, type: 'service' | 'note' = 'service') => createNode({ id, type, x, y: 0, text: id });
const nodes = [node('shopper', 0), node('shop', 300), node('pay', 600), node('ledger', 900), node('legend', 0, 'note'), node('audit', 1200)];
const edges = [
  createEdge({ id: 'shopper>shop', source: 'shopper', target: 'shop' }),
  createEdge({ id: 'shop>pay', source: 'shop', target: 'pay' }),
  createEdge({ id: 'pay>ledger', source: 'pay', target: 'ledger' }),
  createEdge({ id: 'ledger>audit', source: 'ledger', target: 'audit' }),
  createEdge({ id: 'shopper>legend', source: 'shopper', target: 'legend' }),
];
const flow: DraftFlow = {
  id: 'f',
  title: 'Paying',
  buildUp: true,
  steps: [
    { id: 's1', edgeId: 'shopper>shop' },
    { id: 's2', extraNodeIds: ['shop'], enter: { nodeId: 'shop' } },
    { id: 's3', edgeId: 'shop>pay', extraNodeIds: ['shopper'] },
    { id: 's4', edgeId: 'pay>ledger', extraEdgeIds: ['shop>pay'] },
    { id: 's5', frame: { x: 0, y: 0, width: 1400, height: 400 } },
  ],
};
const steps = resolveFlowSteps(flow, edges, nodes);
const at = (step: number, stage?: 'opening' | 'closing') => buildUpAt(steps, edges, { step, stage });
const sorted = (set: ReadonlySet<string>) => [...set].sort();

describe('build-up', () => {
  it('names each shape and connector by the first step that reaches it', () => {
    const first = firstSteps(steps);
    expect(Object.fromEntries(first.nodes)).toEqual({ shopper: 1, shop: 1, pay: 3, ledger: 4 });
    expect(Object.fromEntries(first.edges)).toEqual({ 'shopper>shop': 1, 'shop>pay': 3, 'pay>ledger': 4 });
  });

  it('at the opening nothing the flow names is there, and everything it does not name is', () => {
    const opening = at(0, 'opening');
    expect(sorted(opening.unseenNodes)).toEqual(['ledger', 'pay', 'shop', 'shopper']);
    // Context: the legend and the audit log are there from the start. Their connectors are context
    // too, but one cannot be drawn to a shape that is not there yet.
    expect(opening.unseenNodes.has('legend')).toBe(false);
    expect(opening.unseenNodes.has('audit')).toBe(false);
    expect(sorted(opening.unseenEdges)).toEqual(['ledger>audit', 'pay>ledger', 'shop>pay', 'shopper>legend', 'shopper>shop']);
    expect(opening.arrivingNodes.size + opening.arrivingEdges.size).toBe(0);
  });

  it('going forward, each step brings in exactly what it is the first to name', () => {
    expect(sorted(at(1).arrivingNodes)).toEqual(['shop', 'shopper']);
    expect(sorted(at(1).arrivingEdges)).toEqual(['shopper>shop']);
    expect(sorted(at(1).unseenNodes)).toEqual(['ledger', 'pay']);
    // The connector to the legend arrives with the shopper: both its ends are there now.
    expect(at(1).unseenEdges.has('shopper>legend')).toBe(false);

    // A step that goes inside a shape lights that shape: already there, so nothing arrives.
    expect(at(2).arrivingNodes.size).toBe(0);
    expect(sorted(at(2).unseenNodes)).toEqual(['ledger', 'pay']);

    expect(sorted(at(3).arrivingNodes)).toEqual(['pay']);
    expect(sorted(at(3).arrivingEdges)).toEqual(['shop>pay']);
    expect(sorted(at(3).unseenEdges)).toEqual(['ledger>audit', 'pay>ledger']);

    expect(sorted(at(4).arrivingNodes)).toEqual(['ledger']);
    expect(sorted(at(4).arrivingEdges)).toEqual(['pay>ledger']);
    expect(at(4).unseenNodes.size).toBe(0);
    expect(at(4).unseenEdges.size).toBe(0);
  });

  it('a connector never points at nothing: its source first, then the line, then what it reaches', () => {
    // Step 1 brings in both ends and the line: the line waits for its source, the target for both.
    expect(sorted(at(1).lateEdges)).toEqual(['shopper>shop']);
    expect(Object.fromEntries(at(1).waitingNodes)).toEqual({ shop: 'source-line' });
    // Step 3: the shop is there already, so the line starts at once and only Pay waits for it.
    expect(at(3).lateEdges.size).toBe(0);
    expect(Object.fromEntries(at(3).waitingNodes)).toEqual({ pay: 'line' });
    // A step that brings in no connector keeps nothing waiting.
    expect(at(2).waitingNodes.size + at(2).lateEdges.size).toBe(0);
    expect(at(0, 'opening').waitingNodes.size).toBe(0);
  });

  it('what two steps share arrives once, at the first, and stays', () => {
    // `shop>pay` is step 3's connector and lit again by step 4; the shopper is step 1's and step 3's.
    expect(at(4).arrivingEdges.has('shop>pay')).toBe(false);
    expect(at(3).arrivingNodes.has('shopper')).toBe(false);
    expect(at(4).unseenEdges.has('shop>pay')).toBe(false);
  });

  it('a scene brings nothing in and takes nothing away', () => {
    expect(at(5).unseenNodes.size + at(5).unseenEdges.size + at(5).arrivingNodes.size + at(5).arrivingEdges.size).toBe(0);
  });

  it('going back hides what the step being left brought in: the same answer as never having gone on', () => {
    const forward = [1, 2, 3, 4].map((step) => at(step));
    const backward = [4, 3, 2, 1].map((step) => at(step)).reverse();
    expect(backward.map((b) => sorted(b.unseenNodes))).toEqual(forward.map((f) => sorted(f.unseenNodes)));
    expect(backward.map((b) => sorted(b.unseenEdges))).toEqual(forward.map((f) => sorted(f.unseenEdges)));
    // Step 4 to step 3: the ledger and its connector go again.
    expect(sorted(at(3).unseenNodes)).toEqual(['ledger']);
  });

  it('Home is step 1 and End is the last step; the closing shows everything', () => {
    expect(sorted(at(1).unseenNodes)).toEqual(['ledger', 'pay']);
    expect(at(steps.length).unseenNodes.size).toBe(0);
    const closing = at(steps.length, 'closing');
    expect(closing.unseenNodes.size + closing.unseenEdges.size + closing.arrivingNodes.size + closing.arrivingEdges.size).toBe(0);
  });

  it('is asked of the presentation under way, and only of a flow that is built up', () => {
    const document = { ...createDocument('Shop'), nodes, edges, flows: [flow, { ...flow, id: 'plain', buildUp: undefined }] };
    const playing = (flowId: string | null, step: number, active = true) => ({ document, flowPlayback: { active, flowId, step } });
    expect(buildUpOf(playing('f', 1, false))).toBeNull();
    expect(buildUpOf(playing(null, 0))).toBeNull();
    expect(buildUpOf(playing('plain', 1))).toBeNull();
    const state = playing('f', 3);
    expect(nodeBuildUp(state, 'ledger')).toBe('unseen');
    expect(nodeBuildUp(state, 'pay')).toBe('arriving');
    expect(nodeBuildUp(state, 'shop')).toBeNull();
    expect(nodeBuildUp(state, 'legend')).toBeNull();
    expect(edgeBuildUp(state, 'pay>ledger')).toBe('unseen');
    expect(edgeBuildUp(state, 'shop>pay')).toBe('arriving');
    expect(edgeBuildUp(state, 'ledger>audit')).toBe('unseen');
    // One answer per (playback, document): every shape asks, and none of them works it out again.
    expect(buildUpOf(state)).toBe(buildUpOf(state));
    // The editor's lens for the same flow shows everything: nothing is asked when not presenting.
    expect(nodeBuildUp({ document, flowPlayback: { active: false, flowId: null, step: 0 } }, 'ledger')).toBeNull();
  });
});
