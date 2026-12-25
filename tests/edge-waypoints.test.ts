import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import {
  addEdges,
  addNodes,
  extractFragment,
  moveNodes,
  pasteFragment,
  reverseEdge,
  setEdgeWaypoints,
} from '../src/document/operations';
import { normalizeDocument } from '../src/document/validate';
import { CURRENT_VERSION, DRAFT_FORMAT, type DraftPoint } from '../src/document/types';
import { routingPlan } from '../src/edges/bundles';
import { endTangent, flattenPath, routeBetween, type Rect } from '../src/edges/routing';
import {
  bendsOf,
  orthogonalThrough,
  simplifyPolyline,
  slideSegment,
  stepPolyline,
} from '../src/edges/waypoints';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { renderDocumentSvg } from '../src/render/svg/document';

const orthogonal = (points: readonly DraftPoint[]) =>
  points.every((p, i) => i === 0 || p.x === points[i - 1]!.x || p.y === points[i - 1]!.y);

const A: Rect = { x: 0, y: 0, width: 100, height: 60 };
const B: Rect = { x: 300, y: 200, width: 100, height: 60 };

describe('stepped lines through bends', () => {
  it('stays orthogonal and square to both shapes whatever the bends are', () => {
    const points = orthogonalThrough({ x: 100, y: 30 }, 'right', [{ x: 160, y: 120 }], { x: 300, y: 230 }, 'left');
    expect(orthogonal(points)).toBe(true);
    expect(points[0]).toEqual({ x: 100, y: 30 });
    // Leaves the right side going right, arrives on the left side going right.
    expect(points[1]!.y).toBe(30);
    expect(points[1]!.x).toBeGreaterThan(100);
    expect(points[points.length - 2]!.y).toBe(230);
    expect(points[points.length - 2]!.x).toBeLessThan(300);
  });

  it('keeps the elbow going the way the line already was, so no extra jog appears', () => {
    // A bend straight out to the right and down: one corner at (160, 30), one at (160, 230).
    const points = orthogonalThrough({ x: 100, y: 30 }, 'right', [{ x: 160, y: 120 }], { x: 300, y: 230 }, 'left');
    expect(points).toEqual([
      { x: 100, y: 30 },
      { x: 160, y: 30 },
      { x: 160, y: 230 },
      { x: 300, y: 230 },
    ]);
  });

  it('loops out of a shape whose bend sits behind it rather than cutting back through it', () => {
    const points = orthogonalThrough({ x: 100, y: 30 }, 'right', [{ x: 50, y: -40 }], { x: 300, y: 230 }, 'left');
    expect(orthogonal(points)).toBe(true);
    // The first run leaves rightwards before anything turns.
    expect(points[1]!.x).toBeGreaterThan(100);
    expect(points[1]!.y).toBe(30);
  });

  it('stays exactly square when a shape side falls between the whole-unit bends', () => {
    // Bug: an anchor at y 157.25 beside a stored bend at y 157 drew a diagonal into the first corner.
    const bends = [
      { x: 577, y: 157 },
      { x: 577, y: 279 },
      { x: 662, y: 279 },
      { x: 662, y: 190 },
    ];
    const points = orthogonalThrough({ x: 472, y: 157.25 }, 'right', bends, { x: 682, y: 190.25 }, 'left');
    expect(orthogonal(points)).toBe(true);
    expect(points[0]).toEqual({ x: 472, y: 157.25 });
    expect(points[points.length - 1]).toEqual({ x: 682, y: 190.25 });
    const route = routeBetween(
      { x: 312, y: 90.5, width: 160, height: 89 },
      { x: 682, y: 157, width: 160, height: 133 },
      'smoothstep',
      { anchors: { source: { side: 'right', offset: 0.75 }, target: { side: 'left', offset: 0.25 } }, waypoints: bends },
    );
    expect(route.d).not.toMatch(/L577 147/);
    expect(orthogonal(route.points!)).toBe(true);
  });

  it('reads the corners back off a drawn stepped path', () => {
    const route = routeBetween(A, B, 'smoothstep');
    const corners = stepPolyline(route.d);
    expect(orthogonal(corners)).toBe(true);
    expect(corners[0]).toEqual({ x: route.source.x, y: route.source.y });
    expect(corners[corners.length - 1]).toEqual({ x: route.target.x, y: route.target.y });
    expect(corners.length).toBeGreaterThanOrEqual(3);
  });

  it('slides a middle run sideways, stretching its neighbours', () => {
    const line = [
      { x: 100, y: 30 },
      { x: 200, y: 30 },
      { x: 200, y: 230 },
      { x: 300, y: 230 },
    ];
    expect(slideSegment(line, 1, 250)).toEqual([
      { x: 100, y: 30 },
      { x: 250, y: 30 },
      { x: 250, y: 230 },
      { x: 300, y: 230 },
    ]);
  });

  it('keeps an end on its shape when the run touching it is slid, adding a jog instead', () => {
    const line = [
      { x: 100, y: 30 },
      { x: 300, y: 30 },
    ];
    const slid = slideSegment(line, 0, 80);
    expect(slid[0]).toEqual({ x: 100, y: 30 });
    expect(slid[slid.length - 1]).toEqual({ x: 300, y: 30 });
    expect(orthogonal(slid)).toBe(true);
    expect(slid.some((p) => p.y === 80)).toBe(true);
  });

  it('straightens out when a run is slid level with the next one', () => {
    const line = [
      { x: 100, y: 30 },
      { x: 200, y: 30 },
      { x: 200, y: 80 },
      { x: 300, y: 80 },
    ];
    // The last run is the target's; sliding it to y = 30 leaves a stub and a line with no bends
    // beyond the ones that keep the end on its shape.
    const slid = simplifyPolyline(slideSegment(line, 1, 300));
    expect(orthogonal(slid)).toBe(true);
    expect(bendsOf(simplifyPolyline([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }]))).toEqual([]);
  });
});

describe('routing through bends', () => {
  it('draws a stepped connector through every bend', () => {
    const waypoints = [
      { x: 200, y: -60 },
      { x: 450, y: -60 },
    ];
    const route = routeBetween(A, B, 'smoothstep', { waypoints });
    expect(route.points).toBeDefined();
    expect(orthogonal(route.points!)).toBe(true);
    for (const bend of waypoints) expect(route.points!.some((p) => p.x === bend.x && p.y === bend.y)).toBe(true);
  });

  it('keeps a stretch drawn straight into a shape straight when its point there is a few pixels off', () => {
    // The bend was put at the height the connector met the shape then: 4 px from where it does now.
    const waypoints = [{ x: 200, y: 34 }, { x: 200, y: 230 }];
    expect(flattenPath(routeBetween(A, B, 'smoothstep', { waypoints }).d)[0]).toMatchObject({ x: 100, y: 34 });
    // Pinned to the plain edge of a box, it stays on its point.
    expect(flattenPath(routeBetween(A, B, 'smoothstep', { waypoints, anchors: { source: { side: 'right', offset: 0.5 } } }).d)[0]).toMatchObject({ x: 100, y: 30 });
  });

  it('turns each end towards its nearest bend when no anchor was chosen', () => {
    // A bend above both shapes: the line leaves A's top and enters B's top.
    const route = routeBetween(A, B, 'smoothstep', { waypoints: [{ x: 50, y: -80 }, { x: 350, y: -80 }] });
    expect(route.source.side).toBe('top');
    expect(route.target.side).toBe('top');
  });

  it('keeps a persisted anchor even when the bends are elsewhere', () => {
    const route = routeBetween(A, B, 'smoothstep', {
      anchors: { source: { side: 'right', offset: 0.5 } },
      waypoints: [{ x: 50, y: -80 }],
    });
    expect(route.source.side).toBe('right');
  });

  it('draws straight and curved connectors through their bends too', () => {
    const waypoints = [{ x: 200, y: 300 }];
    const straight = routeBetween(A, B, 'straight', { waypoints });
    expect(straight.d).toContain('L200 300');
    // The arrowhead follows the last leg, not the line between the two ends.
    const tangent = endTangent(straight, 'straight', 'target');
    expect(tangent.y).toBeLessThan(0);
    const curved = routeBetween(A, B, 'bezier', { waypoints });
    expect(curved.d).toContain(' 200 300');
  });

  it('leaves a bent connector out of any shared trunk', () => {
    let doc = createDocument('Bundle');
    const hub = createNode({ type: 'service', x: 0, y: 200 });
    const targets = [0, 1, 2].map((i) => createNode({ type: 'service', x: 400, y: i * 160 }));
    doc = addNodes(doc, [hub, ...targets]);
    const edges = targets.map((t) => createEdge({ source: hub.id, target: t.id }));
    doc = addEdges(doc, edges);
    expect(routingPlan(doc.nodes, doc.edges).spineFor(edges[0]!.id)).toBeDefined();
    doc = setEdgeWaypoints(doc, edges[0]!.id, [{ x: 300, y: 40 }]);
    expect(routingPlan(doc.nodes, doc.edges).spineFor(edges[0]!.id)).toBeUndefined();
  });
});

describe('bends in the document', () => {
  function bent() {
    let doc = createDocument('Bends');
    const a = createNode({ type: 'service', x: 0, y: 0 });
    const b = createNode({ type: 'service', x: 400, y: 200 });
    doc = addNodes(doc, [a, b]);
    const edge = createEdge({ source: a.id, target: b.id });
    doc = addEdges(doc, [edge]);
    doc = setEdgeWaypoints(doc, edge.id, [{ x: 250, y: -40 }, { x: 250.4, y: 120 }]);
    return { doc, a, b, edge };
  }

  it('stores rounded bends, and none clears them', () => {
    const { doc, edge } = bent();
    expect(doc.edges[0]!.waypoints).toEqual([{ x: 250, y: -40 }, { x: 250, y: 120 }]);
    expect(setEdgeWaypoints(doc, edge.id, [{ x: 250, y: -40 }, { x: 250, y: 120 }])).toBe(doc);
    expect('waypoints' in setEdgeWaypoints(doc, edge.id, undefined).edges[0]!).toBe(false);
  });

  it('carries bends with both shapes, and leaves them when only one moves', () => {
    const { doc, a, b } = bent();
    const both = moveNodes(doc, new Map([[a.id, { x: 10, y: 20 }], [b.id, { x: 410, y: 220 }]]));
    expect(both.edges[0]!.waypoints).toEqual([{ x: 260, y: -20 }, { x: 260, y: 140 }]);
    const one = moveNodes(doc, new Map([[b.id, { x: 500, y: 200 }]]));
    expect(one.edges[0]!.waypoints).toEqual(doc.edges[0]!.waypoints);
  });

  it('pastes bends where the copied shapes land', () => {
    const { doc, a, b } = bent();
    const pasted = pasteFragment(doc, extractFragment(doc, [a.id, b.id]), { x: 30, y: 30 });
    const copy = pasted.doc.edges.find((e) => e.id === pasted.edgeIds[0]);
    expect(copy?.waypoints).toEqual([{ x: 280, y: -10 }, { x: 280, y: 150 }]);
  });

  it('reverses bends with the connector', () => {
    const { doc, edge } = bent();
    expect(reverseEdge(doc, edge.id).edges[0]!.waypoints).toEqual([{ x: 250, y: 120 }, { x: 250, y: -40 }]);
  });

  it('widens an export to hold bends that run clear of every shape', () => {
    const { doc, edge } = bent();
    const plain = renderDocumentSvg(setEdgeWaypoints(doc, edge.id, undefined));
    const high = renderDocumentSvg(setEdgeWaypoints(doc, edge.id, [{ x: 250, y: -300 }]));
    expect(high.height).toBeGreaterThan(plain.height + 200);
  });

  it('widens an export to hold a curve, which bows far past its bends', () => {
    const { doc, edge } = bent();
    const curved = { ...doc, edges: doc.edges.map((e) => (e.id === edge.id ? { ...e, routing: 'bezier' as const, sourceAnchor: { side: 'left' as const, offset: 0.5 }, waypoints: [{ x: -15, y: 477 }] } : e)) };
    const { svg, width, height } = renderDocumentSvg(curved);
    const [, dx, dy] = /<g transform="translate\((-?[\d.]+) (-?[\d.]+)\)">/.exec(svg)!.map(Number);
    const line = /<path[^>]* d="(M[^"]*C[^"]*)"/.exec(svg.slice(svg.indexOf('</defs>')))![1]!;
    for (const { x, y } of flattenPath(line)) {
      expect(x + dx!).toBeGreaterThan(8);
      expect(y + dy!).toBeGreaterThan(8);
      expect(x + dx!).toBeLessThan(width - 8);
      expect(y + dy!).toBeLessThan(height - 8);
    }
  });

  it('survives a save and load, and drops unreadable points', () => {
    const { doc } = bent();
    const raw = JSON.parse(JSON.stringify(doc));
    raw.edges[0].waypoints.push({ x: 'nope', y: 1 }, null);
    const result = normalizeDocument({ ...raw, format: DRAFT_FORMAT, version: CURRENT_VERSION });
    if (!result.ok) throw new Error(result.error);
    expect(result.document.edges[0]!.waypoints).toEqual([{ x: 250, y: -40 }, { x: 250, y: 120 }]);
  });
});

describe('bend actions', () => {
  const store = useEditorStore;

  beforeEach(() => {
    __resetInteraction();
    store.setState({
      document: createDocument('Bend actions'),
      history: { past: [], future: [] },
      selection: { nodes: [], edges: [] },
      clipboard: null,
      revision: 0,
    });
  });

  it('bends and resets as single undo steps, and Tidy connectors clears bends', () => {
    const a = store.getState().addNode({ type: 'service', x: 0, y: 0 });
    const b = store.getState().addNode({ type: 'service', x: 400, y: 200 });
    const edge = store.getState().connect(a.id, b.id)!;
    store.getState().setEdgeWaypoints(edge.id, [{ x: 250, y: -40 }]);
    expect(store.getState().document.edges[0]!.waypoints).toEqual([{ x: 250, y: -40 }]);
    store.getState().undo();
    expect(store.getState().document.edges[0]!.waypoints).toBeUndefined();
    store.getState().redo();
    store.getState().tidyConnections();
    expect(store.getState().document.edges[0]!.waypoints).toBeUndefined();
  });

  // Was: the bends stayed whatever the connector was pointed at next. One that went over the top of a
  // row came down through the shape it used to end at; one taken the other way set off backwards.
  it('keeps bends on a connector pointed at another shape only while they still take it there', () => {
    const rows: { name: string; at: Record<'a' | 'b' | 'c', [number, number]>; bends: DraftPoint[]; kept: boolean }[] = [
      { name: 'the shape next door', at: { a: [0, 0], b: [500, 200], c: [500, 290] }, bends: [{ x: 400, y: 34 }, { x: 400, y: 234 }], kept: true },
      { name: 'one behind the shape it ended at', at: { a: [0, 200], b: [560, 200], c: [560, 420] }, bends: [{ x: 88, y: 100 }, { x: 648, y: 100 }], kept: false },
      { name: 'one on the other side', at: { a: [300, 0], b: [700, 200], c: [-100, 200] }, bends: [{ x: 600, y: 34 }, { x: 600, y: 234 }], kept: false },
    ];
    for (const { name, at, bends, kept } of rows) {
      store.setState({ document: createDocument('Bends'), history: { past: [], future: [] } });
      const [a, b, c] = (['a', 'b', 'c'] as const).map((key) => store.getState().addNode({ type: 'service', x: at[key][0], y: at[key][1] }));
      const edge = store.getState().connect(a!.id, b!.id)!;
      store.getState().setEdgeWaypoints(edge.id, bends);
      // Another side of the same shape is a choice about the line as it was bent.
      store.getState().reconnectEdge(edge.id, 'target', b!.id, 'bottom');
      expect(store.getState().document.edges[0]!.waypoints, name).toEqual(bends);
      const steps = store.getState().history.past.length;
      store.getState().reconnectEdge(edge.id, 'target', c!.id, undefined);
      expect(store.getState().document.edges[0]!.waypoints, name).toEqual(kept ? bends : undefined);
      expect(store.getState().history.past, name).toHaveLength(steps + 1);
      store.getState().undo();
      expect(store.getState().document.edges[0]).toMatchObject({ target: b!.id, waypoints: bends });
    }
  });

  it('carries bends when one end goes along inside a boundary, however the two are moved', () => {
    // The arrow keys move the boundary and the shape beside it, then what the boundary holds: a line
    // between that shape and one inside had each end moved in a different pass, and kept its bends
    // where they were while both its shapes left them behind.
    const outside = store.getState().addNode({ type: 'service', x: 0, y: 0 });
    const boundary = store.getState().addNode({ type: 'group', x: 400, y: 100, width: 400, height: 300 });
    const inside = store.getState().addNode({ type: 'service', x: 500, y: 200 });
    store.getState().apply('Put inside', (doc) => ({ ...doc, nodes: doc.nodes.map((node) => (node.id === inside.id ? { ...node, parentId: boundary.id } : node)) }));
    const edge = store.getState().connect(outside.id, inside.id)!;
    store.getState().setEdgeWaypoints(edge.id, [{ x: 250, y: -40 }]);
    const bends = () => store.getState().document.edges[0]!.waypoints;

    store.getState().setSelection({ nodes: [outside.id, boundary.id], edges: [] });
    store.getState().nudgeSelection(10, 20);
    expect(bends()).toEqual([{ x: 260, y: -20 }]);
    // Aligned apart, the two move by different amounts: the bends stay where the person put them.
    store.getState().align('top');
    expect(bends()).toEqual([{ x: 260, y: -20 }]);
    // The boundary alone takes one end of the line, and the bends stay.
    store.getState().setSelection({ nodes: [boundary.id], edges: [] });
    store.getState().nudgeSelection(10, 0);
    expect(bends()).toEqual([{ x: 260, y: -20 }]);
  });
});
