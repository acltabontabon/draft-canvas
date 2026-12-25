import { describe, expect, it, vi } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { addEdges, addNodes } from '../src/document/operations';
import { bridgePath } from '../src/edges/bridge';
import { connectorRoutes } from '../src/edges/connectorRoutes';
import * as crossings from '../src/edges/crossings';
import { crossingPlan, withoutMoving } from '../src/edges/crossings';
import { routeEdge } from '../src/edges/routing';
import { stepPolyline } from '../src/edges/waypoints';
import { styledConnectorPath } from '../src/render/connectorStyle';
import { renderDocumentSvg } from '../src/render/svg/document';
import type { DraftEdge, DraftNode } from '../src/document/types';

/**
 * Where connectors cross, and who arcs over whom.
 *
 * The invariant underneath every case here is that this is a *drawing* decision. A crossing never
 * becomes a node, a junction or a relationship — `crossingPlan` reads the document and writes
 * nothing back — so the tests assert on what gets drawn over what, never on the graph.
 */

const box = (id: string, x: number, y: number): DraftNode =>
  createNode({ id, type: 'service', x, y, width: 160, height: 80 });

/**
 * The reference shape: A and B level with each other, C hanging below the gap between them, so the
 * A→B connector runs horizontally straight through the vertical run down to C.
 *
 *     A ────────────> B
 *            │
 *            ▼
 *            C
 */
function crossroads(patch: Partial<DraftEdge> = {}): { nodes: DraftNode[]; edges: DraftEdge[] } {
  return {
    nodes: [box('a', 0, 0), box('b', 600, 0), box('c', 260, 400)],
    edges: [
      createEdge({ id: 'ab', source: 'a', target: 'b', ...patch }),
      createEdge({ id: 'top', source: 'a', target: 'c' }),
    ],
  };
}

/** A tall node above and below a long horizontal run, so the vertical connector between them
 *  crosses it squarely in open canvas — the cleanest possible crossing. */
function squareCrossing(patch: Partial<DraftEdge> = {}): { nodes: DraftNode[]; edges: DraftEdge[] } {
  return {
    nodes: [box('left', 0, 300), box('right', 800, 300), box('up', 380, 0), box('down', 380, 620)],
    edges: [
      createEdge({ id: 'across', source: 'left', target: 'right', ...patch }),
      createEdge({ id: 'down', source: 'up', target: 'down', ...patch }),
    ],
  };
}

describe('a connector crossing another', () => {
  it('gives the arc to the horizontal run, not the vertical one', () => {
    const { nodes, edges } = squareCrossing();
    const plan = crossingPlan(nodes, edges);

    expect(plan.crossingsFor('across')).toHaveLength(1);
    expect(plan.crossingsFor('down')).toHaveLength(0);
  });

  it('bows the arc up and away from the line, in world space', () => {
    const { nodes, edges } = squareCrossing();
    const [crossing] = crossingPlan(nodes, edges).crossingsFor('across');

    expect(crossing).toBeDefined();
    expect({ nx: crossing!.nx, ny: crossing!.ny }).toEqual({ nx: 0, ny: -1 });
  });

  it('names the connector it crosses, so a drag can drop the arc when that one moves', () => {
    const { nodes, edges } = squareCrossing();
    const [crossing] = crossingPlan(nodes, edges).crossingsFor('across');

    expect(crossing!.otherSource).toBe('up');
    expect(crossing!.otherTarget).toBe('down');
  });

  it('leaves the document completely untouched', () => {
    const { nodes, edges } = squareCrossing();
    const before = JSON.stringify({ nodes, edges });
    crossingPlan(nodes, edges);

    expect(JSON.stringify({ nodes, edges })).toBe(before);
  });

  it('draws nothing where connectors merely pass near each other', () => {
    const nodes = [box('left', 0, 0), box('right', 800, 0), box('up', 380, 300), box('down', 380, 620)];
    const edges = [
      createEdge({ id: 'across', source: 'left', target: 'right' }),
      createEdge({ id: 'down', source: 'up', target: 'down' }),
    ];
    const plan = crossingPlan(nodes, edges);

    expect(plan.crossingsFor('across')).toHaveLength(0);
    expect(plan.crossingsFor('down')).toHaveLength(0);
  });

  it('draws nothing between two connectors that meet at the same shape', () => {
    const nodes = [box('hub', 0, 300), box('one', 700, 0), box('two', 700, 600)];
    const edges = [
      createEdge({ id: 'e1', source: 'hub', target: 'one' }),
      createEdge({ id: 'e2', source: 'hub', target: 'two' }),
    ];
    const plan = crossingPlan(nodes, edges);

    expect(plan.crossingsFor('e1')).toHaveLength(0);
    expect(plan.crossingsFor('e2')).toHaveLength(0);
  });

  it('draws nothing for a connector against itself', () => {
    const { nodes, edges } = crossroads();
    const plan = crossingPlan(nodes, edges);
    for (const edge of edges) {
      for (const crossing of plan.crossingsFor(edge.id)) {
        expect([crossing.otherSource, crossing.otherTarget]).not.toEqual([edge.source, edge.target]);
      }
    }
  });
});

describe('connectors that share a corridor rather than crossing', () => {
  /**
   * Four connectors between two columns, each source wired to a different target. Every stepped
   * route turns at the same midway column, so all four want one vertical corridor and leave it at
   * different heights. Each has a track of its own there (`separation.ts`).
   *
   * Where one leaves the corridor its rounded corner sits on top of the next track, but a reader sees
   * a line turning, not two lines meeting. Before the corridor was accounted for, this drew four humps
   * decorating four corners — the busiest arrangement in the app getting the most decoration, for the
   * least reason.
   */
  function corridor(): { nodes: DraftNode[]; edges: DraftEdge[] } {
    const nodes: DraftNode[] = [];
    for (let i = 0; i < 4; i += 1) nodes.push(box(`s${i}`, 0, i * 170));
    for (let i = 0; i < 4; i += 1) nodes.push(box(`t${i}`, 620, i * 170));
    const wiring = [
      [0, 2],
      [1, 0],
      [2, 3],
      [3, 1],
    ];
    return {
      nodes,
      edges: wiring.map(([from, to], i) => createEdge({ id: `e${i}`, source: `s${from!}`, target: `t${to!}` })),
    };
  }

  it('draws no humps on the corners of connectors that turn off beside each other', () => {
    const { nodes, edges } = corridor();
    const plan = crossingPlan(nodes, edges);
    const tracks = edges.map((edge) => {
      const { d } = connectorRoutes(edge, { nodes, edges }, 'canvas')!.request;
      const drawn = styledConnectorPath(d, edge);
      expect(bridgePath(drawn, plan.crossingsFor(edge.id))).toBe(drawn);
      return stepPolyline(d)![1]!.x;
    });
    expect(new Set(tracks).size).toBe(edges.length);
  });
});

describe('which connector draws the arc', () => {
  it('hands it to the solid connector when the other is dashed', () => {
    const { nodes, edges } = squareCrossing();
    // The horizontal one would normally win; dashed, its arc would render as loose fragments.
    edges[0] = { ...edges[0]!, kind: 'event' };
    const plan = crossingPlan(nodes, edges);

    expect(plan.crossingsFor('across')).toHaveLength(0);
    expect(plan.crossingsFor('down')).toHaveLength(1);
  });

  it('draws nothing at all when both connectors are dashed', () => {
    const { nodes, edges } = squareCrossing({ kind: 'event' });
    const plan = crossingPlan(nodes, edges);

    expect(plan.crossingsFor('across')).toHaveLength(0);
    expect(plan.crossingsFor('down')).toHaveLength(0);
  });

  it('does not change hands when something unrelated moves', () => {
    const { nodes, edges } = squareCrossing();
    const before = crossingPlan(nodes, edges).crossingsFor('across');
    const moved = [...nodes, box('elsewhere', 2000, 2000)];
    const after = crossingPlan(moved, [...edges]).crossingsFor('across');

    expect(after).toHaveLength(before.length);
    expect(after[0]!.x).toBeCloseTo(before[0]!.x, 5);
  });

  it('does not change hands when an unrelated connector is added', () => {
    const { nodes, edges } = squareCrossing();
    const before = crossingPlan(nodes, edges).crossingsFor('across');
    const extra = [...nodes, box('x', 2000, 2000), box('y', 2400, 2000)];
    const plan = crossingPlan(extra, [...edges, createEdge({ id: 'zz', source: 'x', target: 'y' })]);

    expect(plan.crossingsFor('across')).toHaveLength(before.length);
    expect(plan.crossingsFor('down')).toHaveLength(0);
  });
});

describe('an exported image', () => {
  function documentWith(nodes: DraftNode[], edges: DraftEdge[]) {
    return addEdges(addNodes(createDocument('Crossing'), nodes), edges);
  }

  it('draws the same humps the canvas does', () => {
    const { nodes, edges } = squareCrossing();
    const svg = renderDocumentSvg(documentWith(nodes, edges)).svg.replace(/<defs>[\s\S]*?<\/defs>/g, '');
    const humped = [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]!).filter((d) => d.includes('C'));

    expect(humped).toHaveLength(1);
    // Two cubics per hump: one easing up to the apex, one easing back down.
    expect(humped[0]!.match(/C/g)).toHaveLength(2);
  });

  it('draws none when no connectors cross', () => {
    const nodes = [box('a', 0, 0), box('b', 600, 0), box('c', 0, 400), box('d', 600, 400)];
    const edges = [
      createEdge({ id: 'top', source: 'a', target: 'b' }),
      createEdge({ id: 'bottom', source: 'c', target: 'd' }),
    ];
    const svg = renderDocumentSvg(documentWith(nodes, edges)).svg.replace(/<defs>[\s\S]*?<\/defs>/g, '');

    // A bridge is a cubic arc (`C`) in a connector's path data; the filter primitives in the defs
    // spell their inputs in capitals too, so only the path data is read.
    const pathData = [...svg.matchAll(/ d="([^"]*)"/g)].map((m) => m[1]).join(' ');
    expect(pathData).not.toContain('C');
  });

  it('leaves the connector path a screen reader reads untouched', () => {
    const { nodes, edges } = squareCrossing();
    const nodeMap = new Map(nodes.map((node) => [node.id, node]));

    // The canonical route is what hit testing, labels, attachment chips, step badges and every
    // semantic export read. A hump lives only in the drawn path, never in here.
    for (const edge of edges) expect(routeEdge(edge, nodeMap)!.d).not.toContain('C');
  });
});

describe('a dense diagram', () => {
  /**
   * Two facing columns of shapes joined by a couple of hundred long, criss-crossing connectors — the
   * densest thing a real diagram grows into. Every connector shares a corridor with every other, so
   * the pair count is enormous: the plan used to hit its work limit on exactly this and draw no
   * bridge anywhere, all at once, with nothing on screen to say why.
   */
  function crisscross(columnSize: number, perNode: number) {
    const nodes: DraftNode[] = [];
    for (let i = 0; i < columnSize; i += 1) {
      nodes.push(box(`l${i}`, 0, i * 120), box(`r${i}`, 3000, i * 120));
    }
    const edges: DraftEdge[] = [];
    for (let i = 0; i < columnSize; i += 1) {
      for (let k = 0; k < perNode; k += 1) {
        const target = (i * 7 + k * 5 + 3) % columnSize;
        edges.push(createEdge({ id: `e${i}-${k}`, source: `l${i}`, target: `r${target}`, routing: 'straight' }));
      }
    }
    return { nodes, edges };
  }

  it('still draws bridges rather than giving up on all of them', () => {
    // 224 connectors: a diagram nobody would call huge, and one the old work limit gave up on
    // entirely — none of them drew a bridge.
    const { nodes, edges } = crisscross(16, 14);
    expect(edges).toHaveLength(224);

    const plan = crossingPlan(nodes, edges);
    const bridged = edges.filter((edge) => plan.crossingsFor(edge.id).length > 0).length;

    expect(bridged).toBeGreaterThan(100);
  });
});

describe('drawing the same diagram more than once', () => {
  it('plans the crossings once, however many exports or animation frames are drawn from it', () => {
    const { nodes, edges } = squareCrossing();
    const doc = addEdges(addNodes(createDocument('Frames'), nodes), edges);
    const spy = vi.spyOn(crossings, 'crossingPlan');
    try {
      renderDocumentSvg(doc, { theme: 'dark' });
      renderDocumentSvg(doc, { theme: 'dark' });
      renderDocumentSvg(doc, { theme: 'dark' });

      const plans = spy.mock.results.map((result) => result.value);
      expect(plans).toHaveLength(3);
      // The same plan object each time: it was memoized on the document's own arrays, not on a
      // filtered copy made per call, which is what an animated export used to pay for on every frame.
      expect(plans[1]).toBe(plans[0]);
      expect(plans[2]).toBe(plans[0]);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('moving a shape', () => {
  it('takes the hump away when the crossing goes, and brings it back when it returns', () => {
    const { nodes, edges } = squareCrossing();
    expect(crossingPlan(nodes, edges).crossingsFor('across')).toHaveLength(1);

    // Slide the vertical pair off to the side: nothing crosses any more.
    const apart = nodes.map((node) => (node.id === 'up' || node.id === 'down' ? { ...node, x: 1600 } : node));
    expect(crossingPlan(apart, [...edges]).crossingsFor('across')).toHaveLength(0);

    // And back.
    const returned = apart.map((node) => (node.id === 'up' || node.id === 'down' ? { ...node, x: 380 } : node));
    expect(crossingPlan(returned, [...edges]).crossingsFor('across')).toHaveLength(1);
  });

  it('keeps the humps of connectors a gesture has not disturbed', () => {
    const { nodes, edges } = squareCrossing();
    const crossings = crossingPlan(nodes, edges).crossingsFor('across');

    expect(withoutMoving(crossings, new Set())).toBe(crossings);
    expect(withoutMoving(crossings, new Set(['somewhere-else']))).toBe(crossings);
    // The crossed connector is on the move, so its crossing is no longer where the plan thinks.
    expect(withoutMoving(crossings, new Set(['up']))).toHaveLength(0);
  });
});

describe('the plan itself', () => {
  it('is not displaced by an export of another diagram', () => {
    const { nodes, edges } = squareCrossing();
    const before = crossingPlan(nodes, edges);
    // An export, its preview, a room of a render of every level: not the canvas. Taking the canvas's
    // slot made its next commit re-plan every connector for nothing.
    const other = crossroads();
    renderDocumentSvg(addEdges(addNodes(createDocument('Other'), other.nodes), other.edges), { theme: 'dark' });
    const renamed = nodes.map((node) => (node.id === 'up' ? { ...node, text: 'Renamed' } : node));
    expect(crossingPlan(renamed, edges)).toBe(before);
  });

  it('hands back the identical result for an unchanged document', () => {
    const { nodes, edges } = squareCrossing();
    expect(crossingPlan(nodes, edges)).toBe(crossingPlan(nodes, edges));
  });

  it('is the very same plan after an edit that moved nothing — a rename, a colour, a note', () => {
    const { nodes, edges } = squareCrossing();
    const far = box('far', 3000, 3000);
    const before = crossingPlan([...nodes, far], edges);

    // A new `nodes` array, and by identity a new plan — for crossings that cannot have changed,
    // because they are a function of where shapes are and nothing has moved. Re-planning here was the
    // cost of every keystroke in a label.
    const after = crossingPlan([...nodes, { ...far, text: 'Renamed', accent: 'rose' as const }], edges);

    expect(after).toBe(before);
  });

  it('plans afresh when a shape moved, and still hands an untouched connector the same list', () => {
    const { nodes, edges } = squareCrossing();
    const far = box('far', 3000, 3000);
    const before = crossingPlan([...nodes, far], edges);

    // A distant shape moves: that is a real change, so a new plan — but the crossing is where it was.
    // A connector subscribes to its list by identity, so if the plan handed back an equal-but-
    // different array here, every crossed connector on the canvas would re-render on every commit,
    // however far from the edit.
    const after = crossingPlan([...nodes, { ...far, x: far.x + 400 }], edges);

    expect(after).not.toBe(before);
    expect(after.crossingsFor('across')).toBe(before.crossingsFor('across'));
    expect(after.crossingsFor('across')).toHaveLength(1);
  });

  it('does hand over a new list when the crossing itself moved', () => {
    const { nodes, edges } = squareCrossing();
    const before = crossingPlan(nodes, edges);

    // The vertical connector's shapes shift sideways, and the crossing goes with them.
    const moved = nodes.map((node) => (node.id === 'up' || node.id === 'down' ? { ...node, x: node.x + 40 } : node));
    const after = crossingPlan(moved, edges);

    expect(after.crossingsFor('across')).not.toBe(before.crossingsFor('across'));
    expect(after.crossingsFor('across')[0]!.x).toBeCloseTo(before.crossingsFor('across')[0]!.x + 40, 0);
  });

  it('hands back the identical empty list for every connector that crosses nothing', () => {
    const nodes = [box('a', 0, 0), box('b', 600, 0), box('c', 0, 400), box('d', 600, 400)];
    const edges = [
      createEdge({ id: 'top', source: 'a', target: 'b' }),
      createEdge({ id: 'bottom', source: 'c', target: 'd' }),
    ];
    const plan = crossingPlan(nodes, edges);

    expect(plan.crossingsFor('top')).toBe(plan.crossingsFor('bottom'));
    expect(plan.crossingsFor('top')).toHaveLength(0);
  });

  it('holds no crossings for a document with a single connector', () => {
    const nodes = [box('a', 0, 0), box('b', 600, 0)];
    const plan = crossingPlan(nodes, [createEdge({ id: 'only', source: 'a', target: 'b' })]);

    expect(plan.crossingsFor('only')).toHaveLength(0);
  });
});

describe('a connector crossing a bundle\'s shared trunk', () => {
  // A hub fanning out to three targets, two of them to the left: both left members ride the same
  // horizontal trunk out from the hub, and a vertical connector cuts across that shared stretch.
  const fan = () => ({
    nodes: [
      box('hub', 300, 0),
      box('t0', -200, 500),
      box('t1', 0, 500),
      box('t2', 600, 500),
      box('up', 100, -300),
      box('down', 100, 900),
    ],
    edges: [
      createEdge({ id: 'h0', source: 'hub', target: 't0' }),
      createEdge({ id: 'h1', source: 'hub', target: 't1' }),
      createEdge({ id: 'h2', source: 'hub', target: 't2' }),
      createEdge({ id: 'cut', source: 'up', target: 'down' }),
    ],
  });

  it('bridges the shared trunk once, instead of every member reading the others as a crowd', () => {
    const { nodes, edges } = fan();
    const plan = crossingPlan(nodes, edges);
    // Both left members ride the trunk at the cut, and both keep the one bridge over it.
    expect(plan.crossingsFor('h0')).toHaveLength(1);
    expect(plan.crossingsFor('h1')).toHaveLength(1);
    expect(plan.crossingsFor('h2')).toHaveLength(0);
  });
});

describe('what a diagram too big for the plan loses', () => {
  /** Eight pairs, each crossed by the same long connector: eight crossings, in a deterministic order. */
  const ladder = () => {
    const nodes: DraftNode[] = [box('top', 0, -300), box('bottom', 0, 1500)];
    const edges: DraftEdge[] = [createEdge({ id: 'down', source: 'top', target: 'bottom' })];
    for (let i = 0; i < 8; i += 1) {
      nodes.push(box(`l${i}`, -700, i * 160), box(`r${i}`, 700, i * 160));
      edges.push(createEdge({ id: `row${i}`, source: `l${i}`, target: `r${i}` }));
    }
    return { nodes, edges };
  };
  const bridges = (plan: ReturnType<typeof crossingPlan>, edges: DraftEdge[]) => edges.reduce((sum, edge) => sum + plan.crossingsFor(edge.id).length, 0);
  const limits = { ...crossings.crossingLimits };
  const restore = () => Object.assign(crossings.crossingLimits, limits);

  it('keeps the bridges it found when it runs out of work, instead of drawing none of them', () => {
    try {
      const whole = ladder();
      const all = bridges(crossingPlan(whole.nodes, whole.edges), whole.edges);
      expect(all).toBeGreaterThan(2);
      // Another array each time: the plan is memoised per edges array.
      const some = ladder();
      crossings.crossingLimits.ops = 10;
      const partial = bridges(crossingPlan(some.nodes, some.edges), some.edges);
      expect(partial).toBeGreaterThan(0);
      expect(partial).toBeLessThan(all);
      // The same limit gives the same bridges: which ones survive is not a matter of timing.
      const again = ladder();
      expect(bridges(crossingPlan(again.nodes, again.edges), again.edges)).toBe(partial);
    } finally {
      restore();
    }
  });

  it('draws none at all past the connector limit: the one cliff, for a diagram this dense', () => {
    try {
      const { nodes, edges } = ladder();
      crossings.crossingLimits.edges = edges.length - 1;
      expect(bridges(crossingPlan(nodes, edges), edges)).toBe(0);
    } finally {
      restore();
    }
  });
});
