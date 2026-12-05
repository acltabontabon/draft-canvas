import { describe, expect, it } from 'vitest';
import type { DraftEdge, DraftNode } from '../src/document/types';
import { HANDOFF_HOPS, handoffAt, passedThrough } from '../src/junctions/narration';

/**
 * What a Junction stands for when a flow is told through one. A linked pair used to be read out by
 * its label, twice ("A → A"); read through, the step names the shapes the connector really joins.
 * And where that cannot be read from the flow or the drawing, it is said, never guessed.
 */
function shape(id: string, extra: Partial<DraftNode> = {}): DraftNode {
  return { id, type: 'service', x: 0, y: 0, width: 176, height: 68, z: 1, text: id, ...extra };
}
function junction(id: string, link?: string, text = 'A'): DraftNode {
  return { id, type: 'ellipse', x: 0, y: 0, width: 40, height: 40, z: 1, text, ...(link ? { link } : {}) };
}
function edge(source: string, target: string, directed = true): DraftEdge {
  return { id: `${source}>${target}`, source, target, directed, routing: 'smoothstep' };
}

describe('handoffAt: a linked pair in one view', () => {
  const nodes = [shape('orders'), junction('a1', 'j_1'), junction('a2', 'j_1'), shape('partner'), shape('billing')];
  const out = edge('orders', 'a1');
  const on = edge('a2', 'partner');

  it('names where the flow goes next: the step after leaves from the counterpart', () => {
    const handoff = handoffAt({ nodes, edges: [out, on], junction: nodes[1]!, side: 'after', hint: on });
    expect(handoff).toMatchObject({ state: 'resolved', told: true });
    expect(handoff?.state === 'resolved' && handoff.node.id).toBe('partner');
    expect(handoff?.via.id).toBe('a1');
  });

  it('names where it came from, for the step that leaves the counterpart', () => {
    const handoff = handoffAt({ nodes, edges: [out, on], junction: nodes[2]!, side: 'before', hint: out });
    expect(handoff).toMatchObject({ state: 'resolved', told: true });
    expect(handoff?.state === 'resolved' && handoff.node.id).toBe('orders');
  });

  it('reads the drawing when the flow stops there, where the drawing says one thing', () => {
    const handoff = handoffAt({ nodes, edges: [out, on], junction: nodes[1]!, side: 'after' });
    expect(handoff).toMatchObject({ state: 'resolved', told: false });
    expect(handoff?.state === 'resolved' && handoff.node.id).toBe('partner');
  });

  it('the flow wins over the drawing: two ways on, and the next step takes one of them', () => {
    const other = edge('a2', 'billing');
    const edges = [out, on, other];
    const handoff = handoffAt({ nodes, edges, junction: nodes[1]!, side: 'after', hint: other });
    expect(handoff?.state === 'resolved' && handoff.node.id).toBe('billing');
  });

  it('never picks a destination: two ways on and no step to say which is two ways on', () => {
    const edges = [out, on, edge('a2', 'billing')];
    expect(handoffAt({ nodes, edges, junction: nodes[1]!, side: 'after' })).toEqual({ state: 'several', via: nodes[1], count: 2 });
    // A step after that goes somewhere else entirely says nothing about this Junction.
    const unrelated = edge('billing', 'partner');
    expect(handoffAt({ nodes, edges: [...edges, unrelated], junction: nodes[1]!, side: 'after', hint: unrelated })?.state).toBe('several');
  });

  it('reads no direction into a line without an arrowhead', () => {
    const plain = edge('a2', 'partner', false);
    // The counterpart is drawn and leads nowhere that can be read: nothing more is said.
    expect(handoffAt({ nodes, edges: [out, plain], junction: nodes[1]!, side: 'after' })).toBeNull();
  });
});

describe('handoffAt: what cannot be read is said', () => {
  it('a Junction whose counterparts are in another view says which', () => {
    const nodes = [shape('orders'), junction('a1', 'j_1')];
    const edges = [edge('orders', 'a1')];
    const inCheckout = { owners: [shape('checkout', { text: 'Checkout' })] };
    const elsewhere = (link: string) => (link === 'j_1' ? [inCheckout, inCheckout] : []);
    expect(handoffAt({ nodes, edges, junction: nodes[1]!, side: 'after', elsewhere, nameOf: (node) => node.text ?? '' })).toEqual({
      state: 'elsewhere',
      via: nodes[1],
      where: 'Checkout',
      views: 1,
    });
    // The top of the file has no shape to be named by.
    expect(handoffAt({ nodes, edges, junction: nodes[1]!, side: 'after', elsewhere: () => [{ owners: [] }] })).toMatchObject({ state: 'elsewhere', where: null });
  });

  it('a linked Junction with no counterpart anywhere is alone', () => {
    const nodes = [shape('orders'), junction('a1', 'j_1')];
    expect(handoffAt({ nodes, edges: [edge('orders', 'a1')], junction: nodes[1]!, side: 'after', elsewhere: () => [] })).toEqual({ state: 'alone', via: nodes[1] });
  });

  it('a plain Junction the flow ends at has nothing more to say', () => {
    const nodes = [shape('orders'), junction('j')];
    expect(handoffAt({ nodes, edges: [edge('orders', 'j')], junction: nodes[1]!, side: 'after' })).toBeNull();
  });

  it('is asked only of Junctions', () => {
    const nodes = [shape('orders'), shape('partner')];
    expect(handoffAt({ nodes, edges: [edge('orders', 'partner')], junction: nodes[1]!, side: 'after' })).toBeNull();
  });
});

describe('handoffAt: a plain Junction, and Junctions in a row', () => {
  it('reads through a Junction a flow passes through', () => {
    const nodes = [shape('orders'), junction('j'), shape('partner')];
    const edges = [edge('orders', 'j'), edge('j', 'partner')];
    const handoff = handoffAt({ nodes, edges, junction: nodes[1]!, side: 'after', hint: edges[1] });
    expect(handoff?.state === 'resolved' && handoff.node.id).toBe('partner');
    expect(handoffAt({ nodes, edges, junction: nodes[1]!, side: 'before', hint: edges[0] })).toMatchObject({ state: 'resolved' });
  });

  it('follows a chain a few Junctions deep, names the first as the way, and stops at the bound', () => {
    const chain = (length: number) => {
      const nodes = [shape('orders'), ...Array.from({ length }, (_, index) => junction(`j${index}`)), shape('partner')];
      const ids = nodes.map((node) => node.id);
      const edges = ids.slice(1).map((id, index) => edge(ids[index]!, id));
      return { nodes, edges };
    };
    const short = chain(HANDOFF_HOPS);
    const handoff = handoffAt({ ...short, junction: short.nodes[1]!, side: 'after' });
    expect(handoff?.state === 'resolved' && handoff.node.id).toBe('partner');
    expect(handoff?.via.id).toBe('j0');
    // Named by the drawing, several hops on: not by the flow.
    expect(handoff).toMatchObject({ told: false });
    const long = chain(HANDOFF_HOPS + 1);
    expect(handoffAt({ ...long, junction: long.nodes[1]!, side: 'after' })).toBeNull();
  });

  it('does not go round a ring of Junctions', () => {
    const nodes = [shape('orders'), junction('j0'), junction('j1')];
    const edges = [edge('orders', 'j0'), edge('j0', 'j1'), edge('j1', 'j0')];
    expect(handoffAt({ nodes, edges, junction: nodes[1]!, side: 'after' })).toBeNull();
  });
});

describe('passedThrough: a Junction that is a way between two stops, not a stop', () => {
  const nodes = [shape('orders'), junction('a1', 'j_1'), junction('a2', 'j_1'), shape('partner')];
  const out = edge('orders', 'a1');
  const on = edge('a2', 'partner');
  const edges = [out, on];

  it('is passed through when the flow arrives at one of the pair and leaves from one', () => {
    expect(passedThrough(nodes, edges, nodes[1]!, [out, on])).toBe(true);
    expect(passedThrough(nodes, edges, nodes[2]!, [out, on])).toBe(true);
  });

  it('is a stop when the flow only arrives there, or only leaves', () => {
    expect(passedThrough(nodes, edges, nodes[1]!, [out])).toBe(false);
    expect(passedThrough(nodes, edges, nodes[2]!, [on])).toBe(false);
    expect(passedThrough(nodes, edges, nodes[0]!, [out, on])).toBe(false);
  });
});
