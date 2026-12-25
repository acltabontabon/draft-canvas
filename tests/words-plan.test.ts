import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { addEdges, addNodes, moveNodes, updateNode } from '../src/document/operations';
import type { DraftDocument, DraftEdge, DraftNode } from '../src/document/types';
import { connectorRoutes } from '../src/edges/connectorRoutes';
import { replyLabelPlan } from '../src/edges/replyLabels';
import { flattenPath, segmentCrossesBox, type Rect } from '../src/edges/routing';
import { drawnRoutes, withWords, wordsPlan } from '../src/edges/wordsPlan';
import { visibleEdgesForPlayback } from '../src/presentation/visibleEdges';
import type { FlowPlaybackState } from '../src/store/editorStore';
import { drawnConnectors } from './fixtures/routing/drawn';

/*
 * Where a connector's words go when what is round them is known: beside their own line, with nothing of
 * another connector through them. Judged on what the exporter draws, not on the plan's own boxes.
 */

const service = (id: string, x: number, y: number, width = 100, height = 60) => createNode({ id, type: 'service', x, y, width, height, text: id.toUpperCase() });
const view = (nodes: DraftNode[], edges: DraftEdge[]): DraftDocument => addEdges(addNodes(createDocument('Words'), nodes), edges);

const overlap = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Connectors with another one's line through any of their words, or its words over them. */
function struck({ nodes, edges }: DraftDocument): string[] {
  const all = drawnConnectors(nodes, edges);
  const inside = (box: Rect): Rect => ({ x: box.x + 1, y: box.y + 1, width: box.width - 2, height: box.height - 2 });
  return all
    .filter((one) => one.words.map(inside).some((box) => all.some((other) => other !== one && !other.edge.portal && !(one.spine && one.spine === other.spine) && (
      [other.request.d, other.response?.d].some((d) => d && flattenPath(d).some((point, i, line) => i > 0 && segmentCrossesBox(line[i - 1]!, point, box)))
      || other.words.map(inside).some((words) => overlap(words, box))))))
    .map((one) => one.edge.id);
}

/** A long labelled connector, and lines running straight down across it at these places. */
function crossed(at: number[], over: Partial<DraftEdge> = {}): DraftDocument {
  return view(
    [service('a', 0, 0), service('b', 1000, 0), ...at.flatMap((x, i) => [service(`c${i}`, x - 10, -300, 20, 20), service(`d${i}`, x - 10, 300, 20, 20)])],
    [createEdge({ id: 'e1', source: 'a', target: 'b', label: 'after 3 attempts', ...over }), ...at.map((_, i) => createEdge({ id: `v${i}`, source: `c${i}`, target: `d${i}` }))],
  );
}

const edge = (doc: DraftDocument, id: string) => doc.edges.find((e) => e.id === id)!;
const spot = (doc: DraftDocument, id: string) => wordsPlan(doc.nodes, doc.edges).spotFor(id);

describe('a connector’s words, and what runs across it', () => {
  it('step along their own line, no further than it takes, and the line stays as it was', () => {
    const doc = crossed([550]);
    const routed = connectorRoutes(edge(doc, 'e1'), doc, 'canvas')!.request;
    const drawn = drawnRoutes(edge(doc, 'e1'), doc, 'canvas')!.request;
    expect(struck(doc)).toEqual([]);
    expect(drawn.d).toBe(routed.d);
    expect(drawn.labelY).toBe(routed.labelY);
    // Half the words and a hair: from the middle of the line to just beside what crosses it there.
    expect(Math.abs(drawn.labelX - routed.labelX)).toBeGreaterThan(30);
    expect(Math.abs(drawn.labelX - routed.labelX)).toBeLessThan(80);
  });

  it('cross to the other side of an upright line when that is nearer', () => {
    // A line runs down just to the right of e1's, through words written beside it, on that side only.
    const doc = view(
      [service('a', 0, 0), service('b', 0, 500), service('c', 80, -200, 20, 20), service('d', 80, 800, 20, 20)],
      [createEdge({ id: 'e1', source: 'a', target: 'b', label: 'after 3 attempts' }), createEdge({ id: 'v0', source: 'c', target: 'd' })],
    );
    expect(connectorRoutes(edge(doc, 'e1'), doc, 'canvas')!.request.labelSide).toBe('right');
    expect(spot(doc, 'e1')).toMatchObject({ side: 'left', along: 0 });
    expect(struck(doc)).toEqual([]);
  });

  it('take the condition under them and what is attached along', () => {
    for (const over of [{ condition: 'when it is in stock' }, { label: undefined, condition: 'when it is in stock' }, { attachments: [{ id: 'n', kind: 'note' as const, text: 'Three at most' }] }]) {
      const doc = crossed([550], over as Partial<DraftEdge>);
      expect(spot(doc, 'e1'), JSON.stringify(over)).toBeDefined();
      expect(struck(doc), JSON.stringify(over)).toEqual([]);
    }
  });

  it('stay where they were when nothing crosses them, and when nowhere near is clear', () => {
    expect(spot(crossed([300, 900]), 'e1')).toBeUndefined();
    const hemmed = crossed(Array.from({ length: 16 }, (_, i) => 100 + i * 60));
    expect(spot(hemmed, 'e1')).toBeUndefined();
  });

  it('are given the place other words were in once those have moved', () => {
    // e1's one gap is taken by the words of e2, which runs down through it, with e1's line through them.
    const doc = crossed([150, 210, 270, 330, 390, 550, 600, 660, 720, 780, 840, 900, 960]);
    const both = addEdges(addNodes(doc, [service('p', 410, -250, 60, 40), service('q', 410, 298, 60, 40)]), [createEdge({ id: 'e2', source: 'p', target: 'q', label: 'retry after 30s' })]);
    expect(spot(both, 'e1')).toBeDefined();
    expect(spot(both, 'e2')).toBeDefined();
    expect(struck(both)).toEqual([]);
  });

  it('step off the edge of a boundary, one connector alone too, and stay on it where that would take them far', () => {
    const across = (from: number, label = 'after 3 attempts') => {
      const zone = createNode({ id: 'zone', type: 'group', x: from, y: -200, width: 900, height: 460, text: 'Payments' });
      const shapes = [service('a', 0, 0), service('b', 700, 0)];
      const { x, width } = zone;
      return { ...createDocument('Edge'), nodes: [zone, shapes[0]!, { ...shapes[1]!, parentId: 'zone' }], edges: [createEdge({ id: 'e1', source: 'a', target: 'b', label })], x, width };
    };
    // The line runs from 100 to 700, its words at the middle of it: 400.
    for (const from of [370, 400, 430]) {
      const doc = across(from);
      const [one] = drawnConnectors(doc.nodes, doc.edges);
      const [box] = one!.words;
      expect(box!.x + box!.width <= from || box!.x >= from, String(from)).toBe(true);
      expect(Math.abs(spot(doc, 'e1')!.along)).toBeLessThan(80);
    }
    expect(spot(across(200), 'e1')).toBeUndefined();
    // Another line runs down on each side, just past where they stand: there is nowhere near to go.
    const doc = across(400);
    const lines = [330, 470].flatMap((x, i) => [service(`c${i}`, x - 10, -500, 20, 20), service(`d${i}`, x - 10, 500, 20, 20)]);
    const hemmed = { ...doc, nodes: [...doc.nodes, ...lines], edges: [...doc.edges, ...[0, 1].map((i) => createEdge({ id: `v${i}`, source: `c${i}`, target: `d${i}` }))] };
    expect(spot(hemmed, 'e1')).toBeUndefined();
  });

  it('find the one place that holds them between a shape and the edge of a boundary', () => {
    const across = (from: number): DraftDocument => ({
      ...createDocument('Tight'),
      nodes: [createNode({ id: 'zone', type: 'group', x: from, y: -200, width: 900, height: 460, text: 'Payments' }), service('a', 0, 0), { ...service('b', 250, 0), parentId: 'zone' }],
      edges: [createEdge({ id: 'e1', source: 'a', target: 'b', label: 'after 3 attempts' })],
    });
    const words = (doc: DraftDocument) => drawnConnectors(doc.nodes, doc.edges)[0]!.words[0]!;
    const { width } = words(across(-400));
    // Clear of both by a couple of units, with hardly anything to spare.
    for (let spare = 1; spare <= 4; spare += 0.5) {
      const from = 100 + width + 4 + spare;
      const box = words(across(from));
      expect(box.x, String(spare)).toBeGreaterThanOrEqual(100);
      expect(box.x + box.width, String(spare)).toBeLessThanOrEqual(from);
    }
  });

  it('are looked for a place as long as they are whole, where a short stretch had cut them', () => {
    // On one line they reach a shape that is nowhere near them on two.
    const doc = view(
      [service('a', 540, 140, 120), service('b', 440, 280, 120), service('c', 680, 180, 120), service('d', 280, 180, 120)],
      [createEdge({ id: 'e1', source: 'a', target: 'b', label: 'writes the audit trail of what happened' }), createEdge({ id: 'e2', source: 'c', target: 'd' })],
    );
    expect(spot(doc, 'e1')).toBeDefined();
    const { words } = drawnConnectors(doc.nodes, doc.edges).find((one) => one.edge.id === 'e1')!;
    expect(doc.nodes.filter((node) => words.some((box) => overlap(node, box))).map((node) => node.id)).toEqual([]);
  });

  it('are not moved for a line that is not drawn', () => {
    const doc = crossed([550]);
    const portal = { ...doc, edges: doc.edges.map((e) => (e.id === 'v0' ? { ...e, portal: true } : e)) };
    expect(spot(portal, 'e1')).toBeUndefined();
  });
});

describe('a folded recovery while its step is told', () => {
  it('has its words and its reply planned as though it were always drawn', () => {
    const told = { active: true, flowId: 'f', step: 1 } as FlowPlaybackState;
    // At one of these places the line down crosses both the recovery's own words and its reply's.
    for (let x = 230; x <= 310; x += 10) {
      const make = (compensationVisible: boolean): DraftDocument => ({
        ...view(
          [service('a', 0, 0), service('b', 600, 0), service('c', x, -300), service('d', x, 300)],
          [
            createEdge({ id: 'charge', source: 'a', target: 'b', label: 'charge' }),
            { ...createEdge({ id: 'refund', source: 'b', target: 'a' }), semantic: 'compensates', compensationFor: 'charge', compensationName: 'Refund', compensationVisible, hasResponse: true, response: 'refunded' },
            createEdge({ id: 'v', source: 'c', target: 'd' }),
          ],
        ),
        flows: [{ id: 'f', title: 'Refund', steps: [{ id: 's', edgeId: 'refund' }] }],
      });
      const [folded, drawn] = [make(false), make(true)];
      const shown = visibleEdgesForPlayback(folded, told);
      expect(shown.map((e) => e.id)).toEqual(['charge', 'refund', 'v']);
      for (const id of ['charge', 'refund']) {
        expect(wordsPlan(folded.nodes, shown).spotFor(id)).toEqual(spot(drawn, id));
        expect(replyLabelPlan(folded.nodes, shown).shiftFor(id)).toEqual(replyLabelPlan(drawn.nodes, drawn.edges).shiftFor(id));
      }
    }
  });
});

describe('the one caption of a trunk', () => {
  const hub = () => {
    const ends = [0, 200, 400].map((y, i) => service(`w${i}`, 700, y));
    return view(
      [service('hub', 0, 200), ...ends, service('c', 278, -200, 20, 20), service('d', 278, 700, 20, 20)],
      [...ends.map((end, i) => createEdge({ id: `m${i}`, source: 'hub', target: end.id, semantic: 'calls', semanticsOrigin: 'explicit' })), createEdge({ id: 'v0', source: 'c', target: 'd' })],
    );
  };

  it('moves once, for every member', () => {
    const doc = hub();
    const spots = ['m0', 'm1', 'm2'].map((id) => spot(doc, id));
    expect(spots[0]).toMatchObject({ trunk: true });
    for (const other of spots) expect({ ...other, d: '' }).toEqual({ ...spots[0], d: '' });
    const points = ['m0', 'm1', 'm2'].map((id) => drawnRoutes(edge(doc, id), doc, 'canvas')!.request.trunkLabel);
    expect(new Set(points.map((point) => JSON.stringify(point))).size).toBe(1);
    expect(struck(doc)).toEqual([]);
  });
});

describe('a place on a line', () => {
  it('is handed back as the same object until it changes', () => {
    const doc = crossed([550]);
    const first = spot(doc, 'e1');
    expect(first).toBeDefined();
    expect(spot(updateNode(doc, 'a', { text: 'Orders' }), 'e1')).toBe(first);
    // A shape far from both, moved: nothing here is any different.
    const wide = addNodes(doc, [service('far', 3000, 3000)]);
    const was = spot(wide, 'e1');
    expect(spot(moveNodes(wide, new Map([['far', { x: 3100, y: 3000 }]])), 'e1')).toBe(was);
  });

  it('is looked for again when a shape or a boundary’s title comes to stand there', () => {
    // The line and its label are drawn as they were, so what they were told last time is still at hand.
    const doc = addNodes(crossed([550]), [service('s', 3000, 3000, 60, 20), createNode({ id: 'g', type: 'group', text: 'Payments', x: 3000, y: 4000, width: 300, height: 200 })]);
    const first = spot(doc, 'e1')!;
    const routed = connectorRoutes(edge(doc, 'e1'), doc, 'canvas')!.request;
    const [words] = drawnConnectors(doc.nodes, doc.edges).find((one) => one.edge.id === 'e1')!.words;
    expect(first.x).toBeLessThan(routed.labelX);
    // Over the end of the words their route had not put them near, and with all of them inside the boundary.
    for (const [id, x, y] of [['s', words!.x - 50, words!.y - 14], ['g', words!.x - 20, words!.y - 8]] as const) {
      // A copy, so that it is planned again rather than looked up: the next plan starts from this one.
      const here = { ...doc, nodes: [...doc.nodes] };
      expect(spot(here, 'e1')).toEqual(first);
      const next = moveNodes(here, new Map([[id, { x, y }]]));
      expect(connectorRoutes(edge(next, 'e1'), next, 'canvas')!.request).toEqual(routed);
      expect(spot(next, 'e1'), id).not.toEqual(first);
      expect(spot(next, 'e1'), id).toEqual(wordsPlan([...next.nodes], [...next.edges], 'transient').spotFor('e1'));
    }
  });

  it('is kept as a step along the line a gesture is drawing', () => {
    const doc = crossed([550]);
    const place = spot(doc, 'e1')!;
    const moved = moveNodes(doc, new Map([['b', { x: 1040, y: 0 }]]));
    const live = connectorRoutes(edge(moved, 'e1'), moved, 'transient')!;
    const drawn = withWords(live, place).request;
    expect(drawn.labelX).toBeCloseTo(live.request.labelX + place.along, 3);
    expect(drawn.labelSide).toBe(place.side);
  });
});
