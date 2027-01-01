import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { createEdge, createNode } from '../src/document/factory';
import type { DraftEdge, DraftNode } from '../src/document/types';
import { connectorRoutes } from '../src/edges/connectorRoutes';
import { crossingPlan } from '../src/edges/crossings';
import { edgeRoutes, rawRouteInputs } from '../src/edges/edgeRoutes';
import { separationPlan } from '../src/edges/separation';
import { stepPolyline } from '../src/edges/waypoints';
import { boundaryMarks } from '../src/nodes/describe';

/**
 * Connectors that would run on top of each other through one corridor get parallel tracks — only
 * inner runs move, every moved line is checked whole, and lines drawn as one on purpose stay together.
 */

const box = (id: string, x: number, y: number, width = 160, height = 80): DraftNode => createNode({ id, type: 'service', x, y, width, height });
const edge = (id: string, source: string, target: string, extra: Partial<DraftEdge> = {}): DraftEdge => createEdge({ id, source, target, ...extra });

const right = { side: 'right' as const, offset: 0.5 };
const left = { side: 'left' as const, offset: 0.5 };

/** A full collection, where the runtime lets a test ask for one. */
function collector(): (() => void) | undefined {
  try {
    setFlagsFromString('--expose-gc');
    return runInNewContext('gc') as () => void;
  } catch {
    return undefined;
  }
}

/** Two connectors from a left column to a right column, both stepping down through the same midline. */
function corridor(extra: Partial<DraftEdge> = {}) {
  const nodes = [box('l0', 0, 0), box('l1', 0, 100), box('r0', 600, 200), box('r1', 600, 600)];
  const pins = { sourceAnchor: right, targetAnchor: left };
  const edges = [edge('a', 'l0', 'r0', { semantic: 'calls', ...pins, ...extra }), edge('b', 'l1', 'r1', { semantic: 'writes', ...pins, ...extra })];
  return { nodes, edges };
}

/** Each connector's corners as drawn, and before separation. */
function lines(nodes: readonly DraftNode[], edges: readonly DraftEdge[]) {
  return edges.map((e) => {
    const drawn = stepPolyline(connectorRoutes(e, { nodes, edges }, 'transient')!.request.d);
    const raw = stepPolyline(edgeRoutes(rawRouteInputs(e, { nodes, edges }, 'transient')!, 'transient').request.d);
    return { drawn, raw };
  });
}

describe('separating connectors that share a corridor', () => {
  it('moves the shared run of each onto its own track, ten units apart', () => {
    const { nodes, edges } = corridor();
    const [a, b] = lines(nodes, edges);
    // Before: both vertical runs on one x.
    expect(a!.raw[1]!.x).toBe(b!.raw[1]!.x);
    expect(Math.abs(a!.drawn[1]!.x - b!.drawn[1]!.x)).toBeCloseTo(10);
  });

  it('never moves where a line leaves or meets its shapes', () => {
    const { nodes, edges } = corridor();
    for (const { drawn, raw } of lines(nodes, edges)) {
      expect(drawn[0]).toEqual(raw[0]);
      expect(drawn[drawn.length - 1]).toEqual(raw[raw.length - 1]);
    }
  });

  it('adds no crossing', () => {
    const { nodes, edges } = corridor();
    const separated = crossingPlan(nodes, edges, nodes, 'transient');
    const count = edges.reduce((sum, e) => sum + separated.crossingsFor(e.id).length, 0);
    expect(count).toBe(0);
  });

  it('leaves bent, straight and curved lines exactly as they were', () => {
    for (const routing of ['straight', 'bezier'] as const) {
      const { nodes, edges } = corridor({ routing });
      expect(separationPlan(nodes, edges, 'transient').tracksFor('a')).toBeUndefined();
      expect(separationPlan(nodes, edges, 'transient').tracksFor('b')).toBeUndefined();
    }
    const { nodes, edges } = corridor();
    const bent = edges.map((e) => (e.id === 'a' ? { ...e, waypoints: [{ x: 380, y: 40 }, { x: 380, y: 640 }] } : e));
    expect(separationPlan(nodes, bent, 'transient').tracksFor('a')).toBeUndefined();
    const before = edgeRoutes(rawRouteInputs(bent[0]!, { nodes, edges: bent }, 'transient')!, 'transient').request.d;
    expect(connectorRoutes(bent[0]!, { nodes, edges: bent }, 'transient')!.request.d).toBe(before);
  });

  it('keeps a trunk\'s members together', () => {
    const nodes = [box('hub', 0, 300), box('t0', 600, 0), box('t1', 600, 300), box('t2', 600, 600)];
    const edges = ['t0', 't1', 't2'].map((t) => edge(`hub-${t}`, 'hub', t, { semantic: 'calls' }));
    const plan = separationPlan(nodes, edges, 'transient');
    for (const e of edges) expect(plan.tracksFor(e.id)).toBeUndefined();
  });

  it('records a corridor it could not separate rather than forcing it', () => {
    // Shapes so close that each shared run sits between two 20-unit legs: neither can move.
    const nodes = [box('l0', 0, 0), box('l1', 0, 100), box('r0', 200, 300), box('r1', 200, 700)];
    const pins = { sourceAnchor: right, targetAnchor: left };
    const edges = [edge('a', 'l0', 'r0', { semantic: 'calls', ...pins }), edge('b', 'l1', 'r1', { semantic: 'writes', ...pins })];
    const plan = separationPlan(nodes, edges, 'transient');
    expect(plan.tracksFor('a')).toBeUndefined();
    expect(plan.tracksFor('b')).toBeUndefined();
    expect(plan.skipped).toBeGreaterThan(0);
  });

  // AGENTS.md: memoized plans must not keep planner scratch through closures. Undo history holds a
  // plan per step, and a plan that only counted skipped corridors kept every run and line of them.
  it.skipIf(!collector())('keeps none of its working state in a plan that only counts what it skipped', async () => {
    const gc = collector()!;
    // Built out of the test's reach, so only the plan could keep the connectors alive.
    const { plan, connector } = (() => {
      const nodes = [box('l0', 0, 0), box('l1', 0, 100), box('r0', 200, 300), box('r1', 200, 700)];
      const pins = { sourceAnchor: right, targetAnchor: left };
      const edges = [edge('a', 'l0', 'r0', { semantic: 'calls', ...pins }), edge('b', 'l1', 'r1', { semantic: 'writes', ...pins })];
      return { plan: separationPlan(nodes, edges, 'transient'), connector: new WeakRef(edges[0]!) };
    })();
    expect(plan.skipped).toBeGreaterThan(0);
    // A WeakRef holds on to its target until the job that made it is over.
    await new Promise((resolve) => setTimeout(resolve, 0));
    gc();
    expect(connector.deref()).toBeUndefined();
    expect(plan.tracksFor('a')).toBeUndefined();
  });

  /** How far two lines lie on top of each other. */
  const shared = (one: readonly { x: number; y: number }[], other: readonly { x: number; y: number }[]) => {
    let total = 0;
    for (let i = 1; i < one.length; i += 1) for (let j = 1; j < other.length; j += 1) {
      const [p, q, r, t] = [one[i - 1]!, one[i]!, other[j - 1]!, other[j]!];
      for (const [along, across] of [['x', 'y'], ['y', 'x']] as const) {
        if (Math.abs(p[across] - q[across]) > 0.5 || Math.abs(r[across] - t[across]) > 0.5 || Math.abs(p[across] - r[across]) > 4) continue;
        total += Math.max(0, Math.min(Math.max(p[along], q[along]), Math.max(r[along], t[along])) - Math.max(Math.min(p[along], q[along]), Math.min(r[along], t[along])));
      }
    }
    return total;
  };

  describe('two arrows that come at each other along one row', () => {
    const service = (id: string, x: number, y: number) => createNode({ id, type: 'service', x, y, width: 176, height: 68, text: id });
    /** a goes down to b along c's row; c goes along that same row and down to d. */
    const meeting = (b: number) => ({
      nodes: [service('a', 60, 60), service('c', 320, 200), service('b', b, 200), service('d', b, 340)],
      edges: [edge('ab', 'a', 'b'), edge('cd', 'c', 'd')],
    });
    // They were drawn as one line between C and B, which nothing joins.
    it.each([840, 1000])('turns each off the row before they meet (the second pair at %i)', (b) => {
      const { nodes, edges } = meeting(b);
      const [ab, cd] = lines(nodes, edges);
      expect(shared(ab!.raw, cd!.raw)).toBeGreaterThan(20);
      expect(shared(ab!.drawn, cd!.drawn)).toBe(0);
      // Neither end moved: only where each line turns.
      for (const { drawn, raw } of [ab!, cd!]) expect([drawn[0], drawn[drawn.length - 1]]).toEqual([raw[0], raw[raw.length - 1]]);
    });

    // A crossing under the stretch they shared was there all along: showing it is not adding one.
    it('parts them though they then cross where it can be seen', () => {
      const nodes = [service('a', 60, 340), service('c', 320, 200), service('b', 840, 200), service('d', 840, 60)];
      const edges = [edge('ab', 'a', 'b'), edge('cd', 'c', 'd')];
      const [ab, cd] = lines(nodes, edges);
      expect(shared(ab!.raw, cd!.raw)).toBeGreaterThan(20);
      expect(shared(ab!.drawn, cd!.drawn)).toBe(0);
    });
  });

  // Judged one run at a time, neither was a crossing under what the two share: they come together
  // before a corner and part after it, or both.
  it('parts a request from its own reply all the way round a shape between them', () => {
    const nodes = [
      createNode({ id: 'archive', type: 'database', x: 600, y: 0, width: 120, height: 114, text: 'Archive' }),
      createNode({ id: 'buyer', type: 'actor', x: 0, y: 400, width: 120, height: 92, text: 'Buyer' }),
      createNode({ id: 'basket', type: 'database', x: 300, y: 400, width: 120, height: 114, text: 'Basket' }),
      createNode({ id: 'orders', type: 'database', x: 600, y: 400, width: 120, height: 114, text: 'Orders' }),
    ];
    const edges = [edge('there', 'buyer', 'orders', { hasResponse: true }), edge('b', 'basket', 'archive')];
    const { request, response } = connectorRoutes(edges[0]!, { nodes, edges }, 'transient')!;
    expect(shared(stepPolyline(request.d), stepPolyline(response!.d))).toBeLessThan(20);
  });

  it('parts two connectors though one of them then lies along a third for a little', () => {
    const nodes = [
      createNode({ id: 'customer', type: 'actor', x: 300, y: 0, width: 120, height: 92, text: 'Customer' }),
      createNode({ id: 'agent', type: 'actor', actorKind: 'agent', x: 300, y: 200, width: 120, height: 92, text: 'Agent' }),
      createNode({ id: 'proxy', type: 'service', serviceKind: 'proxy', x: 600, y: 200, width: 120, height: 114, text: 'Proxy' }),
      createNode({ id: 'jobs', type: 'queue', x: 600, y: 400, width: 140, height: 72, text: 'Jobs' }),
    ];
    const edges = [edge('answers', 'proxy', 'customer'), edge('works', 'jobs', 'agent'), edge('asks', 'proxy', 'agent'), edge('uses', 'customer', 'proxy')];
    const [answers, , , uses] = lines(nodes, edges);
    expect(shared(answers!.raw, uses!.raw)).toBeGreaterThan(100);
    expect(shared(answers!.drawn, uses!.drawn)).toBeLessThan(20);
  });

  it('hands back the same tracks object while nothing it depends on changes', () => {
    const { nodes, edges } = corridor();
    const first = separationPlan(nodes, edges).tracksFor('a');
    expect(first).toBeDefined();
    const renamed = nodes.map((n) => (n.id === 'r0' ? { ...n, text: 'Renamed' } : n));
    expect(separationPlan(renamed, edges).tracksFor('a')).toBe(first);
  });
});

/**
 * A boundary is no obstacle, and a line drawn on its edge can't be told from the edge: with a cluster in
 * a subnet in a network there is an edge every few pixels for one to land on.
 */
describe('a line beside a boundary\'s edge', () => {
  const frame = (id: string, x: number, y: number, width: number, height: number, extra: Partial<DraftNode> = {}) => createNode({ id, type: 'group', x, y, width, height, ...extra });
  const step = [box('a', 0, 0), box('b', 600, 400)];
  const call = [edge('call', 'a', 'b', { sourceAnchor: right, targetAnchor: left })];
  const drawn = (nodes: readonly DraftNode[], edges: readonly DraftEdge[] = call) => lines(nodes, edges)[0]!.drawn;
  /** Where the line steps down, with nothing for it to stand clear of. */
  const at = drawn(step)[1]!.x;

  it('steps down beside the edge and not on it, one connector alone too', () => {
    const line = drawn([...step, frame('subnet', at, -200, 700, 900)]);
    expect(line.map((p) => p.x)).not.toContain(at);
    expect(Math.abs(line[1]!.x - at)).toBeCloseTo(10);
    // Where it leaves and where it lands are what they were.
    expect([line[0], line.at(-1)]).toEqual([drawn(step)[0], drawn(step).at(-1)]);
  });

  it('stands clear of the second edge a cluster has', () => {
    // The box ends eight past the line, and its front edge three past it.
    const cluster = frame('cluster', at - 400, -200, 408, 900, { boundaryPreset: 'cluster' });
    expect(drawn([...step, { ...cluster, boundaryPreset: 'network' }])[1]!.x).toBe(at);
    const x = drawn([...step, cluster])[1]!.x;
    for (const line of [at + 8, at + 3]) expect(Math.abs(x - line)).toBeGreaterThanOrEqual(6);
  });

  it('leaves a line that only goes through the edge, or turns beside it', () => {
    expect(drawn([...step, frame('around', at - 60, -200, 900, 900)])).toEqual(drawn(step));
    // Its lower edge is level with the start of the step: ten of it lie beside the line.
    expect(drawn([...step, frame('above', at, -200, 700, 250)])).toEqual(drawn(step));
  });

  it('leaves it on the edge when there is no better place beside it', () => {
    const edges = Array.from({ length: 19 }, (_, i) => frame(`f${i}`, at + (i - 9) * 10, -300 - i, 900 - 20 * (i - 9), 1100));
    expect(drawn([...step, ...edges])).toEqual(drawn(step));
  });

  it('goes over or under a title and not through it', () => {
    // Out of the top of one and into the top of the other, along a row that the title is on.
    const pair = [box('a', 0, 200), box('b', 900, 200)];
    const top = { side: 'top' as const, offset: 0.5 };
    const over = [edge('over', 'a', 'b', { sourceAnchor: top, targetAnchor: top })];
    const level = drawn(pair, over)[1]!.y;
    const cluster = frame('cluster', 350, level - 16, 300, 500, { text: 'Amazon MSK' });
    const y = drawn([...pair, cluster], over)[1]!.y;
    expect(y === level).toBe(false);
    const title = boundaryMarks(cluster).title!;
    expect(y < cluster.y + title.y - 5 || y > cluster.y + title.y + title.height + 5).toBe(true);
    // One with its title nowhere on the way is only crossed.
    const aside = { ...cluster, x: -900, width: 1800, text: 'Shop' };
    expect(drawn([...pair, aside], over)[1]!.y).toBe(level);
  });

  it('comes down beside a title and not through it', () => {
    // Over the top of what is between them, and down to the side of the second.
    const pair = [box('a', 0, 400), box('wall', 400, 300, 160, 300), box('b', 900, 400)];
    const over = [edge('over', 'a', 'b', { sourceAnchor: { side: 'top', offset: 0.5 }, targetAnchor: { side: 'left', offset: 0.5 } })];
    const [, , down] = drawn(pair, over);
    const cluster = frame('cluster', down!.x - 40, down!.y + 30, 600, 500, { text: 'Amazon MSK' });
    const title = boundaryMarks(cluster).title!;
    expect([cluster.x + title.x < down!.x, cluster.x + title.x + title.width > down!.x]).toEqual([true, true]);
    const x = drawn([...pair, cluster], over)[2]!.x;
    expect(x < cluster.x + title.x - 5 || x > cluster.x + title.x + title.width + 5).toBe(true);
    expect(Math.abs(x - cluster.x)).toBeGreaterThan(5);
  });

  it('moves a request and its reply off it together', () => {
    const asked = [edge('call', 'a', 'b', { sourceAnchor: right, targetAnchor: left, hasResponse: true })];
    const nodes = [...step, frame('subnet', at, -200, 700, 900)];
    const routes = connectorRoutes(asked[0]!, { nodes, edges: asked }, 'transient')!;
    const [request, reply] = [stepPolyline(routes.request.d)[1]!.x, stepPolyline(routes.response!.d)[1]!.x];
    for (const x of [request, reply]) expect(Math.abs(x - at)).toBeGreaterThanOrEqual(6);
    expect(Math.abs(request - reply)).toBeGreaterThanOrEqual(6);
  });
});
