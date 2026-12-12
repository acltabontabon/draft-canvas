import { describe, expect, it } from 'vitest';
import { createDocument } from '../src/document/factory';
import type { DraftEdge, DraftNode } from '../src/document/types';
import { crossedBoundaries, flowOverviewBounds, roomContentBounds, stepComposition, toldOf } from '../src/presentation/composition';
import { stepContextOf } from '../src/presentation/stepContext';
import type { FlowPlaybackStep } from '../src/presentation/useFlowPlayback';

/**
 * What a step is a picture of: its shapes, the connector as drawn, and — when the interaction
 * leaves one boundary for another — the boundary itself, whole when it fits and by its named
 * header when it doesn't. Nothing here invents architecture: a crossing is read straight from
 * `parentId`, and a step inside one boundary crosses nothing.
 */
function node(id: string, x: number, y: number, extra: Partial<DraftNode> = {}): DraftNode {
  return { id, type: 'service', x, y, width: 176, height: 68, z: 1, ...extra };
}

function boundary(id: string, x: number, y: number, width: number, height: number, parentId?: string): DraftNode {
  return { id, type: 'group', x, y, width, height, z: 0, ...(parentId ? { parentId } : {}) };
}

function edge(id: string, source: string, target: string): DraftEdge {
  return { id, source, target, directed: true, routing: 'smoothstep' };
}

function step(edges: DraftEdge[], extraNodes: DraftNode[] = []): FlowPlaybackStep {
  return { edge: edges[0], edges, extraNodes, index: 0, step: 1, scene: edges.length === 0 && extraNodes.length === 0 };
}

const byId = (nodes: DraftNode[]) => new Map(nodes.map((n) => [n.id, n]));

describe('crossedBoundaries', () => {
  it('finds nothing between two shapes in the same place, including the top level', () => {
    const nodes = byId([node('a', 0, 0), node('b', 400, 0)]);
    expect(crossedBoundaries(nodes, 'a', 'b')).toEqual([]);
    const inside = byId([boundary('g', 0, 0, 800, 300), node('a', 20, 40, { parentId: 'g' }), node('b', 400, 40, { parentId: 'g' })]);
    expect(crossedBoundaries(inside, 'a', 'b')).toEqual([]);
  });

  it('names the boundary being left and the one being entered, outermost first', () => {
    const nodes = byId([
      boundary('outer', 0, 0, 2000, 1000),
      boundary('inner', 20, 20, 600, 400, 'outer'),
      boundary('other', 1000, 20, 600, 400),
      node('a', 40, 60, { parentId: 'inner' }),
      node('b', 1040, 60, { parentId: 'other' }),
    ]);
    expect(crossedBoundaries(nodes, 'a', 'b').map((n) => n.id)).toEqual(['outer', 'inner', 'other']);
  });

  it('survives a cyclic parent chain in a hand-edited file', () => {
    const nodes = byId([boundary('g1', 0, 0, 100, 100, 'g2'), boundary('g2', 0, 0, 100, 100, 'g1'), node('a', 0, 0, { parentId: 'g1' }), node('b', 0, 0)]);
    expect(crossedBoundaries(nodes, 'a', 'b').map((n) => n.id)).toEqual(['g2', 'g1']);
  });
});

describe('stepComposition', () => {
  it('frames the endpoints, and the connector as drawn when the canvas measured it', () => {
    const nodes = [node('a', 0, 0), node('b', 400, 300)];
    const s = step([edge('e', 'a', 'b')]);
    expect(stepComposition(s, byId(nodes))!.bounds).toEqual({ x: 0, y: 0, width: 576, height: 368 });
    const routes = new Map([['e', { x: 100, y: -80, width: 300, height: 100 }]]);
    expect(stepComposition(s, byId(nodes), routes)!.bounds).toEqual({ x: 0, y: -80, width: 576, height: 448 });
  });

  it('takes a small crossed boundary whole, and a large one by its header', () => {
    const small = [boundary('g', 380, 280, 260, 140), node('a', 0, 0), node('b', 420, 320, { parentId: 'g' })];
    const whole = stepComposition(step([edge('e', 'a', 'b')]), byId(small))!;
    expect(whole.crossed).toEqual(['g']);
    expect(whole.bounds).toEqual({ x: 0, y: 0, width: 640, height: 420 });

    const large = [boundary('g', 380, 280, 3000, 2000), node('a', 0, 0), node('b', 420, 320, { parentId: 'g' })];
    const header = stepComposition(step([edge('e', 'a', 'b')]), byId(large))!;
    // The header strip (260 wide, 44 tall from the boundary's corner) joins; the rest does not.
    expect(header.bounds).toEqual({ x: 0, y: 0, width: 640, height: 388 });
  });

  it('leaves a boundary out entirely when even its header would push the camera too far', () => {
    const nodes = [boundary('g', 2000, 2000, 3000, 2000), node('a', 0, 0), node('b', 2100, 2100, { parentId: 'g' })];
    const composed = stepComposition(step([edge('e', 'a', 'b')]), byId(nodes))!;
    expect(composed.crossed).toEqual(['g']);
    expect(composed.bounds).toEqual({ x: 0, y: 0, width: 2276, height: 2168 });
  });

  it('reads sources and targets across a parallel step', () => {
    const nodes = [node('a', 0, 0), node('b', 400, 0), node('c', 400, 200)];
    const composed = stepComposition(step([edge('e1', 'a', 'b'), edge('e2', 'a', 'c')]), byId(nodes))!;
    expect(composed.sources).toEqual(['a', 'a']);
    expect(composed.targets).toEqual(['b', 'c']);
  });

  it('is nothing for a step with nothing on stage', () => {
    expect(stepComposition({ edges: [], extraNodes: [], index: 0, step: 1, scene: true, viewport: { x: 0, y: 0, zoom: 1 } }, byId([]))).toBeNull();
  });
});

describe('stepComposition: the words drawn on a connector', () => {
  it('takes a label that sits outside the two shapes into the frame', () => {
    const nodes = [node('a', 0, 0), node('b', 400, 0)];
    const s = step([edge('e', 'a', 'b')]);
    const bare = stepComposition(s, byId(nodes))!;
    // The label hangs under the line, below both shapes.
    const label = { x: 220, y: 90, width: 140, height: 22 };
    const labelled = stepComposition(s, byId(nodes), undefined, new Map([['e', [label]]]))!;
    expect(bare.bounds).toEqual({ x: 0, y: 0, width: 576, height: 68 });
    expect(labelled.bounds).toEqual({ x: 0, y: 0, width: 576, height: 112 });
  });

  it('ignores labels of connectors the step does not tell', () => {
    const nodes = [node('a', 0, 0), node('b', 400, 0)];
    const s = step([edge('e', 'a', 'b')]);
    const elsewhere = new Map([['other', [{ x: 5000, y: 5000, width: 100, height: 20 }]]]);
    expect(stepComposition(s, byId(nodes), undefined, elsewhere)!.bounds).toEqual(stepComposition(s, byId(nodes))!.bounds);
  });
});

describe('roomContentBounds', () => {
  it('is every shape and boundary in the room, whether or not a flow touches it', () => {
    const nodes = [boundary('g', -40, -40, 700, 300), node('a', 0, 0, { parentId: 'g' }), node('b', 400, 0, { parentId: 'g' }), node('far', 2000, 900)];
    expect(roomContentBounds(nodes)).toEqual({ x: -40, y: -40, width: 2216, height: 1008 });
  });

  it('grows to what the canvas measured: a route that swings wide, a label past the last shape', () => {
    const nodes = [node('a', 0, 0), node('b', 400, 0)];
    const drawn = [
      { x: 100, y: -120, width: 300, height: 120 },
      { x: 560, y: 20, width: 90, height: 22 },
    ];
    expect(roomContentBounds(nodes, drawn)).toEqual({ x: 0, y: -120, width: 650, height: 188 });
  });

  it('is nothing for an empty room, even with something left measured from the room before', () => {
    expect(roomContentBounds([])).toBeNull();
    expect(roomContentBounds([], [{ x: 0, y: 0, width: 10, height: 10 }])).toBeNull();
  });
});

describe('flowOverviewBounds', () => {
  it('spans every member with the boundaries that hold them', () => {
    const nodes = [boundary('g', -40, -40, 800, 300), node('a', 0, 0, { parentId: 'g' }), node('b', 400, 0, { parentId: 'g' }), node('far', 3000, 3000)];
    const edges = [edge('e', 'a', 'b'), edge('unused', 'b', 'far')];
    const flow = { id: 'f', title: 'Flow', steps: [{ id: 's1', edgeId: 'e' }] };
    expect(flowOverviewBounds(nodes, edges, flow)).toEqual({ x: -40, y: -40, width: 800, height: 300 });
  });
});

describe('stepContextOf', () => {
  it('answers who the step leaves from and arrives at, once per document and playback', () => {
    const document = createDocument('Context');
    document.nodes = [boundary('g', 380, 280, 260, 140), node('a', 0, 0), node('b', 420, 320, { parentId: 'g' })];
    document.edges = [edge('e', 'a', 'b')];
    document.flows = [{ id: 'f', title: 'Flow', steps: [{ id: 's1', edgeId: 'e' }] }];
    const flowPlayback = { active: true, flowId: 'f', step: 1 };
    const context = stepContextOf({ document, flowPlayback })!;
    expect([...context.sources]).toEqual(['a']);
    expect([...context.targets]).toEqual(['b']);
    expect([...context.crossed]).toEqual(['g']);
    expect(context.transitionKey).toBe('f:1:request');
    expect(stepContextOf({ document, flowPlayback })).toBe(context);
    // The reply half is its own transition, and it arrives back at the caller.
    const reply = stepContextOf({ document, flowPlayback: { ...flowPlayback, phase: 'response' } })!;
    expect(reply.transitionKey).toBe('f:1:response');
    expect([...reply.sources]).toEqual(['b']);
    expect([...reply.targets]).toEqual(['a']);
    expect([...reply.crossed]).toEqual(['g']);
  });

  it('keeps shared and nested enclosing boundaries without inventing a crossing', () => {
    const document = createDocument('Contained step');
    document.nodes = [
      boundary('outer', 0, 0, 1600, 800),
      boundary('inner', 20, 20, 800, 400, 'outer'),
      boundary('other', 1800, 0, 600, 400),
      node('a', 40, 80, { parentId: 'inner' }),
      node('b', 400, 80, { parentId: 'inner' }),
      node('c', 1840, 80, { parentId: 'other' }),
    ];
    document.edges = [edge('e', 'a', 'b')];
    document.flows = [{ id: 'f', title: 'Flow', steps: [
      { id: 's1', edgeId: 'e' },
      { id: 's2', extraNodeIds: ['c'] },
    ] }];
    const flowPlayback = { active: true, flowId: 'f', step: 1 };
    const context = stepContextOf({ document, flowPlayback })!;
    expect([...context.containing]).toEqual(['inner', 'outer']);
    expect([...context.crossed]).toEqual([]);
    expect(stepContextOf({ document, flowPlayback: { ...flowPlayback, phase: 'response' } })!.containing).toEqual(context.containing);
    const next = stepContextOf({ document, flowPlayback: { ...flowPlayback, step: 2 } })!;
    expect([...next.containing]).toEqual(['other']);
    expect([...next.crossed]).toEqual([]);
  });

  it('has no step context in an overview or with nothing playing', () => {
    const document = createDocument('Context');
    expect(stepContextOf({ document, flowPlayback: { active: false, flowId: null, step: 0 } })).toBeNull();
    expect(stepContextOf({ document, flowPlayback: { active: true, flowId: 'f', step: 0, stage: 'opening' } })).toBeNull();
  });
});

describe('toldOf: what a step\'s words must keep off', () => {
  const a = node('a', 0, 0);
  const b = node('b', 600, 300);
  const ab = edge('ab', 'a', 'b');

  it('is the two shapes and the line between them, straight when nothing has been drawn yet', () => {
    const told = toldOf(step([ab]), byId([a, b]));
    expect(told.shapes).toEqual([
      { x: 0, y: 0, width: 176, height: 68 },
      { x: 600, y: 300, width: 176, height: 68 },
    ]);
    expect(told.labels).toEqual([]);
    // One run, centre to centre, in short boxes: a diagonal's own box would be most of the screen.
    expect(told.route.length).toBeGreaterThan(1);
    const across = { x: Math.min(...told.route.map((box) => box.x)), right: Math.max(...told.route.map((box) => box.x + box.width)) };
    expect(across.x).toBeLessThanOrEqual(88);
    expect(across.right).toBeGreaterThanOrEqual(688);
    const area = told.route.reduce((sum, box) => sum + box.width * box.height, 0);
    expect(area).toBeLessThan(600 * 300 * 0.5);
  });

  it('follows the route as it is drawn, and takes the words on it', () => {
    const paths = new Map([['ab', [{ x: 176, y: 34 }, { x: 400, y: 34 }, { x: 400, y: 334 }, { x: 600, y: 334 }]]]);
    const labels = new Map([['ab', [{ x: 360, y: 150, width: 80, height: 22 }]]]);
    const told = toldOf(step([ab]), byId([a, b]), paths, labels);
    expect(told.labels).toEqual([{ x: 360, y: 150, width: 80, height: 22 }]);
    // An elbow leaves the corner it does not turn through empty: nothing of the route is there.
    const emptyCorner = { x: 0, y: 200, width: 300, height: 200 };
    const touches = (box: { x: number; y: number; width: number; height: number }) =>
      box.x < emptyCorner.x + emptyCorner.width && emptyCorner.x < box.x + box.width && box.y < emptyCorner.y + emptyCorner.height && emptyCorner.y < box.y + box.height;
    expect(told.route.some(touches)).toBe(false);
  });

  it('names each shape once, however many of the step\'s connectors touch it', () => {
    const c = node('c', 600, 0);
    const told = toldOf(step([ab, edge('ac', 'a', 'c')], [a]), byId([a, b, c]));
    expect(told.shapes).toHaveLength(3);
  });

  it('takes a boundary by the strip its name is on, not the whole of what it holds', () => {
    const zone = boundary('zone', -40, -60, 1600, 900);
    const told = toldOf(step([], [zone]), byId([zone]));
    expect(told.shapes).toEqual([{ x: -40, y: -60, width: 260, height: 44 }]);
    expect(told.route).toEqual([]);
  });

  it('takes a boundary the connector crosses by its outline, which is lit while the step is told', () => {
    const zone = boundary('zone', 500, 200, 800, 600);
    const inside = node('b', 600, 300, { parentId: 'zone' });
    const told = toldOf(step([ab]), byId([a, inside, zone]));
    // The two shapes, the name strip, and four sides: nothing of what the boundary holds.
    expect(told.shapes).toHaveLength(2 + 1 + 4);
    const covers = (probe: { x: number; y: number }) =>
      told.shapes.slice(2).some((box) => probe.x >= box.x && probe.x <= box.x + box.width && probe.y >= box.y && probe.y <= box.y + box.height);
    // Each corner of the outline is kept off; the middle of the boundary is free.
    for (const corner of [{ x: 500, y: 200 }, { x: 1300, y: 200 }, { x: 500, y: 800 }, { x: 1300, y: 800 }]) expect(covers(corner)).toBe(true);
    expect(covers({ x: 1000, y: 600 })).toBe(false);
    // A step inside one boundary crosses nothing, and takes nothing of it.
    const within = node('c', 900, 300, { parentId: 'zone' });
    expect(toldOf(step([edge('bc', 'b', 'c')]), byId([inside, within, zone])).shapes).toHaveLength(2);
  });

  it('leaves out an end that is not in this room', () => {
    const told = toldOf(step([edge('ax', 'a', 'gone')]), byId([a]));
    expect(told.shapes).toEqual([{ x: 0, y: 0, width: 176, height: 68 }]);
    expect(told.route).toEqual([]);
  });
});
