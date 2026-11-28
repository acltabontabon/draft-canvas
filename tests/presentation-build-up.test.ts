import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftFlow, DraftNode } from '../src/document/types';
import { crossingPlan } from '../src/edges/crossings';
import { buildUpAt, buildUpOf, edgeBuildUp, firstSteps, nodeBuildUp, nodeRevealWait, pickable, steppedOnInto } from '../src/presentation/buildUp';
import { resolveFlowSteps } from '../src/presentation/steps';
import { seenCrossings } from '../src/presentation/visibleEdges';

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

/**
 * A Boundary is drawn round what it holds. One no step names comes into the picture with the first
 * of its members (a Boundary inside it counts, by its own members); one a step names comes in at
 * that step, alone. The room: a shopper outside; a payments zone holding Pay and a vault Boundary
 * with the ledger in it; an empty Boundary; one round the legend nobody names; and one a step names.
 */
describe('build-up: a Boundary', () => {
  const zone = (id: string, parentId?: string): DraftNode =>
    createNode({ id, type: 'group', x: 0, y: 0, width: 600, height: 400, text: id, ...(parentId ? { parentId } : {}) });
  const held = (id: string, parentId: string, type: 'service' | 'note' = 'service'): DraftNode => createNode({ id, type, x: 0, y: 0, text: id, parentId });
  const room = [
    node('shopper', 0),
    zone('payments'),
    held('pay', 'payments'),
    zone('vault', 'payments'),
    held('ledger', 'vault'),
    zone('empty'),
    zone('notes'),
    held('legend', 'notes', 'note'),
    zone('later'),
    held('refunds', 'later'),
  ];
  const lines = [
    createEdge({ id: 'shopper>pay', source: 'shopper', target: 'pay' }),
    createEdge({ id: 'pay>ledger', source: 'pay', target: 'ledger' }),
    createEdge({ id: 'shopper>refunds', source: 'shopper', target: 'refunds' }),
    // Nobody names it: it waits for the Boundary it points at, as it would for any shape.
    createEdge({ id: 'legend>payments', source: 'legend', target: 'payments' }),
  ];
  const told: DraftFlow = {
    id: 'b',
    title: 'Paying',
    buildUp: true,
    steps: [
      { id: 's1', edgeId: 'shopper>pay' },
      { id: 's2', edgeId: 'pay>ledger' },
      { id: 's3', extraNodeIds: ['later'] },
      { id: 's4', edgeId: 'shopper>refunds' },
    ],
  };
  const entries = resolveFlowSteps(told, lines, room);
  const when = (step: number, stage?: 'opening' | 'closing') => buildUpAt(entries, lines, { step, stage }, room);

  it('is not drawn empty: unseen until the first thing in it is seen', () => {
    const opening = when(0, 'opening');
    expect(sorted(opening.unseenNodes)).toEqual(['later', 'ledger', 'pay', 'payments', 'refunds', 'shopper', 'vault']);
    // A Boundary with nothing in it, or round something nobody names, is context like any other.
    expect(opening.unseenNodes.has('empty')).toBe(false);
    expect(opening.unseenNodes.has('notes')).toBe(false);
    expect(opening.unseenEdges.has('legend>payments')).toBe(true);
  });

  it('comes in with the first of its members, and a Boundary inside it with its own', () => {
    expect(when(1).arrivingNodes.has('payments')).toBe(true);
    expect(when(1).unseenNodes.has('vault')).toBe(true);
    expect(when(1).unseenEdges.has('legend>payments')).toBe(false);
    expect(when(2).arrivingNodes.has('vault')).toBe(true);
    expect(when(2).arrivingNodes.has('payments')).toBe(false);
    expect(when(2).unseenNodes.has('payments')).toBe(false);
  });

  it('waits as long as the member it comes in with does, so it is never there ahead of it', () => {
    // Pay waits for the shopper and then the line; the Boundary round it waits the same.
    expect(when(1).waitingNodes.get('pay')).toBe('source-line');
    expect(when(1).waitingNodes.get('payments')).toBe('source-line');
    // The ledger waits for the line alone: Pay is there already.
    expect(when(2).waitingNodes.get('vault')).toBe('line');
  });

  it('named by a step, it comes in at that step alone: its members follow their own', () => {
    expect(when(2).unseenNodes.has('later')).toBe(true);
    expect(when(3).arrivingNodes.has('later')).toBe(true);
    expect(when(3).unseenNodes.has('refunds')).toBe(true);
    expect(when(3).waitingNodes.has('later')).toBe(false);
    expect(when(4).arrivingNodes.has('refunds')).toBe(true);
    expect(when(4).arrivingNodes.has('later')).toBe(false);
  });

  it('is asked of the room being presented', () => {
    const document = { ...createDocument('Shop'), nodes: room, edges: lines, flows: [told] };
    const state = { document, flowPlayback: { active: true, flowId: 'b', step: 0, stage: 'opening' as const } };
    expect(nodeBuildUp(state, 'payments')).toBe('unseen');
    expect(nodeBuildUp(state, 'empty')).toBeNull();
    const first = { document, flowPlayback: { active: true, flowId: 'b', step: 1 } };
    expect(nodeBuildUp(first, 'payments')).toBe('arriving');
    expect(nodeRevealWait(first, 'payments')).toBe('source-line');
  });
});

/**
 * A line jump is one connector stepping over another. While the one stepped over is not in the
 * picture yet there is nothing to step over: the arc goes, and nothing else about either line does
 * (the plan is the room's own, asked for once; only what is drawn of it changes).
 *
 *            up  up2
 *     left ───┼───┼───> right
 *           down down2
 */
describe('build-up: line jumps', () => {
  const box = (id: string, x: number, y: number) => createNode({ id, type: 'service', x, y, width: 160, height: 80 });
  const shapes = [box('left', 0, 300), box('right', 1200, 300), box('up', 380, 0), box('down', 380, 620), box('up2', 780, 0), box('down2', 780, 620)];
  const lines = [
    createEdge({ id: 'across', source: 'left', target: 'right' }),
    createEdge({ id: 'first', source: 'up', target: 'down' }),
    createEdge({ id: 'second', source: 'up2', target: 'down2' }),
  ];
  const told: DraftFlow = {
    id: 'j',
    title: 'Crossing',
    buildUp: true,
    steps: [
      { id: 's1', edgeId: 'across' },
      { id: 's2', edgeId: 'first' },
      { id: 's3', edgeId: 'second' },
    ],
  };
  const entries = resolveFlowSteps(told, lines, shapes);
  const when = (step: number) => buildUpAt(entries, lines, { step }, shapes);

  it('steps over nothing that is not there yet, and over each line once it is', () => {
    const plan = crossingPlan(shapes, lines);
    const over = plan.crossingsFor('across');
    expect(over.map((crossing) => crossing.over)).toEqual([['first'], ['second']]);

    expect(seenCrossings(over, when(1))).toHaveLength(0);
    expect(seenCrossings(over, when(2)).map((crossing) => crossing.over)).toEqual([['first']]);
    // Everything seen: the plan's own list, untouched.
    expect(seenCrossings(over, when(3))).toBe(over);
    expect(seenCrossings(over, null)).toBe(over);
    // Nothing was planned again on the way: the room's plan is still the one in hand.
    expect(crossingPlan(shapes, lines)).toBe(plan);
    expect(plan.crossingsFor('across')).toBe(over);
  });

  it('gives one answer per step, so a connector asking on every store update is handed the same list', () => {
    const over = crossingPlan(shapes, lines).crossingsFor('across');
    const second = when(2);
    expect(seenCrossings(over, second)).toBe(seenCrossings(over, second));
    const first = when(1);
    expect(seenCrossings(over, first)).toBe(seenCrossings(over, first));
    // A connector that crosses nothing is handed back what it gave, whatever is unseen.
    const none = crossingPlan(shapes, lines).crossingsFor('first');
    expect(seenCrossings(none, first)).toBe(none);
  });
});

/**
 * A walkthrough changes rooms going on (into a shape, or out to the step after the one that went
 * in) and going back (out onto the step that went in). Only going on brings anything in: what the
 * step landed on names for the first time is drawn in once the room is there.
 */
describe('build-up: arriving in a room', () => {
  const outer = { active: true, flowId: 'f', step: 2 };
  const frame = { path: [], flowId: 'f', step: 2 };
  const inner = { active: true, flowId: 'g', step: 1, outer: [frame] };

  it('going inside is a step on', () => {
    expect(steppedOnInto(outer, inner)).toBe(true);
    // The room shown as a whole, when the step names no flow to tell in it.
    expect(steppedOnInto(outer, { active: true, flowId: null, step: 0, outer: [frame] })).toBe(true);
  });

  it('coming out to the step after is a step on; back onto the step that went inside is not', () => {
    const last = { ...inner, step: 3 };
    expect(steppedOnInto(last, { active: true, flowId: 'f', step: 3 })).toBe(true);
    expect(steppedOnInto(inner, { active: true, flowId: 'f', step: 2 })).toBe(false);
    // Out onto the closing: everything is there already, and nothing arrives.
    expect(steppedOnInto(last, { active: true, flowId: 'f', step: 2, stage: 'closing' })).toBe(false);
  });

  it('a step within a room, a telling begun or one put to rest is not a room arrived in', () => {
    expect(steppedOnInto(outer, { ...outer, step: 3 })).toBe(false);
    expect(steppedOnInto({ active: false, flowId: null, step: 0 }, inner)).toBe(false);
    expect(steppedOnInto(outer, { active: false, flowId: null, step: 0 })).toBe(false);
    // A room gone into by some other telling than the one that was waiting.
    expect(steppedOnInto({ active: true, flowId: 'other', step: 2 }, inner)).toBe(false);
  });
});

/** While a built-up telling is followed, what it has not reached is not there to pick either. */
describe('build-up: selecting', () => {
  it('leaves out what is unseen, and hands back the same selection when nothing is', () => {
    const built = at(1);
    expect(pickable(built, { nodes: ['shopper', 'pay', 'legend', 'ledger'], edges: ['shopper>shop', 'pay>ledger'] })).toEqual({
      nodes: ['shopper', 'legend'],
      edges: ['shopper>shop'],
    });
    const seen = { nodes: ['shopper', 'shop'], edges: ['shopper>shop'] };
    expect(pickable(built, seen)).toBe(seen);
    expect(pickable(null, seen)).toBe(seen);
  });
});
