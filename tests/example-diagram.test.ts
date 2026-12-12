import { describe, expect, it } from 'vitest';
import { roomsOf } from '../src/depth/tree';
import { categoryOf } from '../src/document/connectorSemantics';
import { relationshipCaptionLabel } from '../src/document/edgeSemantics';
import { flowIsPlayable } from '../src/document/flow';
import type { DraftDocument, DraftEdge, DraftNode } from '../src/document/types';
import { parseDocument } from '../src/document/validate';
import { connectorRoutes } from '../src/edges/connectorRoutes';
import { layoutConnectorCaption } from '../src/edges/labelLayout';
import { stepPolyline } from '../src/edges/waypoints';
import { EXAMPLE_TITLE, exampleCanvas, exampleFileDocument } from '../src/gallery/example';
import { buildUpAt } from '../src/presentation/buildUp';
import { resolveFlowSteps } from '../src/presentation/steps';
import { checksOf } from '../src/store/checks';
import exampleFile from '../src/gallery/example/online-store.draftcanvas?raw';

/**
 * "Try an example": the one small diagram that shows what Draft Canvas is for. What it must go on
 * showing, without a word telling the reader what to click: a top view to read at a glance, an
 * application taken apart two views down, one part drawn in two views, a walkthrough that goes
 * inside a shape and comes back out, and two shapes that say where they come from. And it must stay
 * small, tidy and true to the product's own rules.
 */
const file = exampleFileDocument();
const rooms = roomsOf(file);
const room = (path: string[]) => rooms.find((entry) => entry.path.join('/') === path.join('/'))!.graph;
const top = file;
const named = (nodes: readonly DraftNode[], text: string) => nodes.find((node) => node.text === text)!;
const centre = (node: DraftNode) => ({ x: node.x + node.width / 2, y: node.y + node.height / 2 });

describe('the example diagram', () => {
  it('opens as it is written: nothing to repair, at the current format', () => {
    const parsed = parseDocument(exampleFile);
    expect(parsed.ok && parsed.repairs).toEqual([]);
    expect(EXAMPLE_TITLE).toBe('Online store');
    expect(file.metadata.title).toBe('Online store');
  });

  it('is small enough to take in: one top view, two views below it, a dozen or so shapes in all', () => {
    expect(rooms.map((entry) => entry.path.length)).toEqual([0, 1, 2]);
    expect(top.nodes.length).toBeLessThanOrEqual(7);
    expect(rooms.reduce((sum, entry) => sum + entry.graph.nodes.length, 0)).toBeLessThanOrEqual(14);
  });

  it('has a top view of people and outside systems around a few applications and a queue', () => {
    const outside = top.nodes.filter((node) => node.type === 'actor' || node.serviceKind === 'external');
    const applications = top.nodes.filter((node) => node.type === 'service' && node.serviceKind !== 'external');
    expect(outside.map((node) => node.text)).toEqual(['Shopper', 'Payment provider']);
    expect(applications.length).toBeGreaterThanOrEqual(3);
    expect(applications.length).toBeLessThanOrEqual(4);
    expect(top.nodes.some((node) => node.type === 'queue' || node.type === 'database')).toBe(true);
  });

  it('goes two views deep: an application of three or four parts, one of them with components of its own', () => {
    const orders = named(top.nodes, 'Orders');
    expect(orders.inside!.nodes.length).toBeGreaterThanOrEqual(3);
    expect(orders.inside!.nodes.length).toBeLessThanOrEqual(4);
    const checkout = named(orders.inside!.nodes, 'Checkout');
    expect(checkout.inside!.nodes.length).toBeGreaterThanOrEqual(2);
    expect(checkout.inside!.nodes.length).toBeLessThanOrEqual(3);
  });

  it('draws one part in two views', () => {
    const drawings = rooms.flatMap((entry) => entry.graph.nodes.filter((node) => node.same !== undefined).map((node) => ({ view: entry.path.length, text: node.text, same: node.same })));
    expect(drawings).toEqual([
      { view: 0, text: 'Payment provider', same: drawings[0]!.same },
      { view: 1, text: 'Payment provider', same: drawings[0]!.same },
    ]);
  });

  it('tells a walkthrough that crosses two levels and comes back, built up, with notes for the presenter', () => {
    expect(top.flows).toHaveLength(1);
    const flow = top.flows[0]!;
    const steps = resolveFlowSteps(flow, top.edges, top.nodes);
    expect(steps.length).toBe(flow.steps.length);
    expect(steps.length).toBeGreaterThanOrEqual(4);
    expect(steps.length).toBeLessThanOrEqual(6);
    expect(flow.buildUp).toBe(true);
    // Opens and closes on a view of the whole store, with connectors told between.
    expect(steps[0]!.scene && steps.at(-1)!.scene).toBe(true);
    expect(steps.filter((step) => step.edge).length).toBeGreaterThanOrEqual(2);
    // Every step says something, as a person explaining it would.
    for (const step of flow.steps) expect(step.caption?.length ?? 0, step.id).toBeGreaterThan(20);
    expect(flow.steps.filter((step) => step.note).length).toBe(2);

    // One step goes inside Orders and plays its flow; one step of that goes inside Checkout and
    // plays a short flow of its own. Each flow named is there to be played.
    const going = (entries: typeof steps) => entries.filter((step) => step.enter);
    expect(going(steps)).toHaveLength(1);
    const orders = going(steps)[0]!.enter!;
    expect(orders.node.text).toBe('Orders');
    const insideOrders = orders.node.inside!;
    const ordersFlow = insideOrders.flows.find((candidate) => candidate.id === orders.flowId)!;
    const ordersSteps = resolveFlowSteps(ordersFlow, insideOrders.edges, insideOrders.nodes);
    expect(ordersSteps.length).toBe(ordersFlow.steps.length);
    expect(going(ordersSteps)).toHaveLength(1);
    const checkout = going(ordersSteps)[0]!.enter!;
    expect(checkout.node.text).toBe('Checkout');
    const insideCheckout = checkout.node.inside!;
    const checkoutFlow = insideCheckout.flows.find((candidate) => candidate.id === checkout.flowId)!;
    const checkoutSteps = resolveFlowSteps(checkoutFlow, insideCheckout.edges, insideCheckout.nodes);
    expect(checkoutSteps).toHaveLength(2);
    for (const step of [...ordersFlow.steps, ...checkoutFlow.steps]) expect(step.caption?.length ?? 0, step.id).toBeGreaterThan(20);
    for (const inner of [ordersFlow, checkoutFlow]) {
      expect(flowIsPlayable({ ...file, nodes: [], edges: [], flows: [] }, { ...inner, steps: [] })).toBe(false);
      expect(inner.buildUp).toBe(true);
    }
    // Short enough to sit through: from the opening to the end is about ten presses of Next. Each
    // step of every flow is one press, and the closing is one more.
    expect(steps.length + ordersSteps.length + checkoutSteps.length + 1).toBeLessThanOrEqual(10);

    // What the opening shows under build-up is the two things outside the store, and nothing else.
    const told = new Set(steps.flatMap((step) => [...step.edges.flatMap((edge) => [edge.source, edge.target]), ...step.extraNodes.map((node) => node.id)]));
    expect(top.nodes.filter((node) => !told.has(node.id)).map((node) => node.text)).toEqual(['Shopper', 'Payment provider']);
    // No step brings in a chain (a connector leaving a shape that is itself only just arriving on
    // another connector): the order of arrival holds for one link.
    for (const [entries, edges] of [[steps, top.edges], [ordersSteps, insideOrders.edges], [checkoutSteps, insideCheckout.edges]] as const) {
      for (const step of entries) {
        const built = buildUpAt(entries, edges, { step: step.step });
        for (const edge of step.edges) if (built.arrivingEdges.has(edge.id)) expect(built.waitingNodes.has(edge.source), `${edge.id} at step ${step.step}`).toBe(false);
      }
    }
  });

  it('carries made-up references on two shapes, said to be made up, and nothing else about evidence', () => {
    const cited = rooms.flatMap((entry) => entry.graph.nodes.filter((node) => node.evidence?.length));
    expect(cited.map((node) => node.text)).toEqual(['Storefront', 'Orders']);
    for (const node of cited) {
      expect(node.evidence!.length).toBeLessThanOrEqual(2);
      for (const reference of node.evidence!) {
        expect(reference.path).toMatch(/^(apps|services)\/[a-z-]+\/src\/[a-z-/]+\.tsx?$/);
        // No repository stands behind them. `observed` says "seen in the code", which a repository
        // check or an agent reading the file would take for a real anchor.
        expect(reference.basis).toBe('inferred');
        expect(reference.explanation).toBe('Illustrative: this example has no repository behind it.');
      }
    }
    expect(rooms.flatMap((entry) => entry.graph.edges.filter((edge) => edge.evidence?.length))).toEqual([]);
  });

  it('is true to the product’s own rules: Checks has one fair thing to say, and nothing more', () => {
    const { findings } = checksOf(file);
    expect(findings.map((finding) => [finding.severity, finding.rule])).toEqual([['info', 'review/no-dead-letter']]);
  });

  it('stays the same diagram when it becomes a canvas of the person’s own', () => {
    const canvas = exampleCanvas();
    expect(canvas.metadata.title).toBe('Online store');
    const orders = named(canvas.nodes, 'Orders');
    const step = canvas.flows[0]!.steps.find((entry) => entry.enter)!;
    // Its ids are new, and everything that points at one still points at the right thing.
    expect(step.enter).toEqual({ nodeId: orders.id, flowId: orders.inside!.flows[0]!.id });
    const checkout = named(orders.inside!.nodes, 'Checkout');
    expect(orders.inside!.flows[0]!.steps.find((entry) => entry.enter)!.enter).toEqual({ nodeId: checkout.id, flowId: checkout.inside!.flows[0]!.id });
    expect(named(canvas.nodes, 'Payment provider').same).toBe(named(orders.inside!.nodes, 'Payment provider').same);
    expect(canvas.flows[0]!.steps[0]!.frame).toBeDefined();
  });
});

describe('the example diagram, as a drawing', () => {
  const views: [string, Pick<DraftDocument, 'nodes' | 'edges' | 'viewport'>][] = [['the top view', top], ['inside Orders', room(['orders'])], ['inside Checkout', room(['orders', 'checkout'])]];
  const docOf = (view: Pick<DraftDocument, 'nodes' | 'edges'>): DraftDocument => ({ ...file, nodes: view.nodes as DraftNode[], edges: view.edges as DraftEdge[], flows: [] });
  // What a person would notice, not where the arranger happened to put a pixel: neighbours one
  // pitch apart and on one line, to within a few pixels. (That connectors are straight, cross
  // nothing and leave their captions clear is held exactly, further down.)
  const SLACK = 8;
  const close = (value: number, wanted: number, what: string) => expect(Math.abs(value - wanted), what).toBeLessThanOrEqual(SLACK);
  /** Each named shape's centre, in pitches across and rows down from the first: `pitch` and `row` are the drawing's own. */
  const onGrid = (nodes: readonly DraftNode[], cells: Record<string, [number, number]>, pitch: number, row: number) => {
    const [first] = Object.keys(cells);
    const origin = centre(named(nodes, first!));
    for (const [text, [column, line]] of Object.entries(cells)) {
      close(centre(named(nodes, text)).x, origin.x + column * pitch, `${text} across`);
      close(centre(named(nodes, text)).y, origin.y + line * row, `${text} down`);
    }
  };
  const apart = (nodes: readonly DraftNode[], a: string, b: string, axis: 'x' | 'y') => centre(named(nodes, b))[axis] - centre(named(nodes, a))[axis];

  it('the top view is two rows of four columns, read left to right', () => {
    const pitch = apart(top.nodes, 'Shopper', 'Storefront', 'x');
    const row = apart(top.nodes, 'Payment provider', 'Shipping', 'y');
    // Far enough apart for a caption between neighbours, near enough to read as one diagram.
    expect(pitch).toBeGreaterThan(240);
    expect(pitch).toBeLessThan(420);
    expect(row).toBeGreaterThan(160);
    onGrid(top.nodes, { Shopper: [0, 0], Storefront: [1, 0], Orders: [2, 0], 'Payment provider': [3, 0], Shipping: [3, 1] }, pitch, row);
    // The queue stands under Orders. It is drawn as a tube above its name and connectors meet the
    // tube, so its box sits a little lower: it is the tube that is on the second row.
    close(centre(named(top.nodes, 'order-events')).x, centre(named(top.nodes, 'Orders')).x, 'order-events under Orders');
    const tube = stepPolyline(connectorRoutes(top.edges.find((edge) => edge.id === 'packs')!, top, 'canvas')!.request.d)[0]!;
    expect(Math.abs(tube.y - centre(named(top.nodes, 'Shipping')).y)).toBeLessThan(0.5);
    // The shopper holds its place beside the boxes, and the boxes are one size.
    expect(named(top.nodes, 'Shopper').actorFrame).toBe('framed');
    const sizes = ['Storefront', 'Orders', 'Shipping', 'Payment provider'].map((text) => `${named(top.nodes, text).width}x${named(top.nodes, text).height}`);
    expect(new Set(sizes).size).toBe(1);
  });

  it('inside Orders is an L, and inside Checkout one row', () => {
    const orders = room(['orders']).nodes;
    const row = apart(orders, 'Checkout', 'Orders database', 'y');
    expect(row).toBeGreaterThan(160);
    onGrid(orders, { Checkout: [0, 0], 'Payments client': [1, 0], 'Payment provider': [2, 0], 'Orders database': [0, 1] }, apart(orders, 'Checkout', 'Payments client', 'x'), row);
    const checkout = room(['orders', 'checkout']).nodes;
    onGrid(checkout, { 'Basket check': [0, 0], 'Price rules': [1, 0], 'Order writer': [2, 0] }, apart(checkout, 'Basket check', 'Price rules', 'x'), 0);
    // The same pitch in every view: going inside does not change the scale of the drawing.
    for (const pitch of [apart(orders, 'Checkout', 'Payments client', 'x'), apart(checkout, 'Basket check', 'Price rules', 'x')]) close(pitch, apart(top.nodes, 'Shopper', 'Storefront', 'x'), 'pitch');
  });

  for (const [name, view] of views) {
    it(`${name}: nothing overlaps, with room between neighbours`, () => {
      for (const a of view.nodes) for (const b of view.nodes) {
        if (a.id >= b.id) continue;
        const apart = a.x + a.width + 100 <= b.x || b.x + b.width + 100 <= a.x || a.y + a.height + 100 <= b.y || b.y + b.height + 100 <= a.y;
        expect(apart, `${a.text} and ${b.text}`).toBe(true);
      }
    });

    it(`${name}: every connector is one straight line, from the middle of an edge to the middle of an edge`, () => {
      const doc = docOf(view);
      const byId = new Map(view.nodes.map((node) => [node.id, node]));
      const ends: string[] = [];
      for (const edge of view.edges) {
        const points = stepPolyline(connectorRoutes(edge, doc, 'canvas')!.request.d);
        const from = centre(byId.get(edge.source)!);
        const to = centre(byId.get(edge.target)!);
        const xs = points.map((point) => point.x);
        const ys = points.map((point) => point.y);
        const level = Math.max(...ys) - Math.min(...ys) < 0.5;
        const plumb = Math.max(...xs) - Math.min(...xs) < 0.5;
        expect(level || plumb, `${edge.id} bends`).toBe(true);
        // On the two shapes' shared centre line: the middle of the edge it leaves and of the one it reaches.
        // (A queue is met on its tube, which is not the middle of its box: only its other end is held to this.)
        const boxes = [byId.get(edge.source)!, byId.get(edge.target)!].filter((node) => node.type !== 'queue').map(centre);
        if (level) for (const box of boxes) expect(Math.abs(box.y - ys[0]!), edge.id).toBeLessThan(0.5);
        else for (const box of boxes) expect(Math.abs(box.x - xs[0]!), edge.id).toBeLessThan(0.5);
        expect(Math.abs(level ? from.y - to.y : from.x - to.x), edge.id).toBeLessThan(level ? 20 : 0.5);
        const first = points[0]!;
        const last = points.at(-1)!;
        ends.push(`${edge.source}@${Math.round(first.x)},${Math.round(first.y)}`, `${edge.target}@${Math.round(last.x)},${Math.round(last.y)}`);
      }
      // No two connectors meet a shape at the same point.
      expect(new Set(ends).size).toBe(ends.length);
    });

    it(`${name}: no connector crosses another, or runs through a shape it does not join`, () => {
      const doc = docOf(view);
      const lines = view.edges.map((edge) => ({ edge, points: stepPolyline(connectorRoutes(edge, doc, 'canvas')!.request.d) }));
      const segments = lines.flatMap(({ edge, points }) => points.slice(1).map((point, index) => ({ edge, a: points[index]!, b: point })));
      const side = (a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
      for (const p of segments) for (const q of segments) {
        if (p.edge.id >= q.edge.id) continue;
        expect(side(p.a, p.b, q.a) * side(p.a, p.b, q.b) < 0 && side(q.a, q.b, p.a) * side(q.a, q.b, p.b) < 0, `${p.edge.id} crosses ${q.edge.id}`).toBe(false);
      }
      for (const { edge, a, b } of segments) for (const node of view.nodes) {
        if (node.id === edge.source || node.id === edge.target) continue;
        const through = Math.max(a.x, b.x) > node.x && Math.min(a.x, b.x) < node.x + node.width && Math.max(a.y, b.y) > node.y && Math.min(a.y, b.y) < node.y + node.height;
        expect(through, `${edge.id} runs through ${node.text}`).toBe(false);
      }
    });

    it(`${name}: every caption shows whole, clear of the shapes it sits between`, () => {
      const doc = docOf(view);
      const byId = new Map(view.nodes.map((node) => [node.id, node]));
      for (const edge of view.edges) {
        const route = connectorRoutes(edge, doc, 'canvas')!.request;
        const caption = relationshipCaptionLabel(edge.semantic!, { hasResponse: edge.hasResponse, source: categoryOf(byId.get(edge.source)!), target: categoryOf(byId.get(edge.target)!) });
        const layout = layoutConnectorCaption(caption, undefined, route.labelRoom);
        expect(layout.truncated, `${edge.id}: ${caption}`).toBe(false);
        const box = { x: route.labelX - layout.width / 2, y: route.labelY - 12, width: layout.width, height: 24 };
        for (const node of view.nodes) {
          const over = box.x < node.x + node.width && box.x + box.width > node.x && box.y < node.y + node.height && box.y + box.height > node.y;
          expect(over, `${caption} over ${node.text}`).toBe(false);
        }
      }
    });

    it(`${name}: its own camera shows all of it, about centred, at a readable size in a 1280 by 800 window`, () => {
      const pane = { width: 1280, height: 800 };
      const { x, y, zoom } = view.viewport;
      // Never bigger than it is drawn, and not so small the words are hard to read.
      expect(zoom).toBeGreaterThanOrEqual(0.75);
      expect(zoom).toBeLessThanOrEqual(1);
      const left = Math.min(...view.nodes.map((node) => node.x)) * zoom + x;
      const right = Math.max(...view.nodes.map((node) => node.x + node.width)) * zoom + x;
      const up = Math.min(...view.nodes.map((node) => node.y)) * zoom + y;
      const down = Math.max(...view.nodes.map((node) => node.y + node.height)) * zoom + y;
      // All of it on screen, with a margin; and in the middle, give or take a twentieth of the window.
      expect(left).toBeGreaterThan(24);
      expect(right).toBeLessThan(pane.width - 24);
      expect(up).toBeGreaterThan(24);
      expect(down).toBeLessThan(pane.height - 24);
      expect(Math.abs((left + right) / 2 - pane.width / 2)).toBeLessThan(pane.width / 20);
      expect(Math.abs((up + down) / 2 - pane.height / 2)).toBeLessThan(pane.height / 20);
    });
  }
});
