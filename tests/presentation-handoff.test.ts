import { describe, expect, it } from 'vitest';
import type { DraftEdge, DraftFlow, DraftNode } from '../src/document/types';
import { describeFlowStep, routeOf, wayOf, type RouteStop, type StepVoice } from '../src/presentation/flowChrome';
import { resolveFlowSteps } from '../src/presentation/steps';

/**
 * A flow told across a linked pair of Junctions. Its route used to read "… → A → A → …" and its
 * steps "Order Service to A", then "A to Partner Adapter": the label of a drawing aid, twice, where
 * the audience wanted to know where the work went. Told with a voice, the Junction is the way and
 * the two shapes are the names; and where the far side cannot be read, that is what is said.
 */
function shape(id: string, text: string, extra: Partial<DraftNode> = {}): DraftNode {
  return { id, type: 'service', x: 0, y: 0, width: 176, height: 68, z: 1, text, ...extra };
}
function junction(id: string, link?: string, text = 'A'): DraftNode {
  return { id, type: 'ellipse', x: 0, y: 0, width: 40, height: 40, z: 1, text, ...(link ? { link } : {}) };
}
function edge(source: string, target: string): DraftEdge {
  return { id: `${source}>${target}`, source, target, directed: true, routing: 'smoothstep' };
}
function told(nodes: DraftNode[], edges: DraftEdge[], ids: string[], elsewhere?: StepVoice['elsewhere']) {
  const flow: DraftFlow = { id: 'f', title: 'Order', steps: ids.map((edgeId, index) => ({ id: `s${index}`, edgeId })) };
  const steps = resolveFlowSteps(flow, edges, nodes);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const voice: StepVoice = { nodes, edges, steps, elsewhere };
  return { steps, byId, voice };
}

const namesOf = (route: RouteStop[]) => route.map((stop) => stop.name);
/** The route as the opening line shows it. */
const lineOf = (route: RouteStop[]) => route.map(({ name, joined }, index) => (index === 0 ? name : `${joined ? '→' : '·'} ${name}`)).join(' ');

const nodes = [shape('client', 'Client'), shape('orders', 'Order Service'), junction('a1', 'j_1'), junction('a2', 'j_1'), shape('partner', 'Partner Adapter'), shape('billing', 'Billing')];
const edges = [edge('client', 'orders'), edge('orders', 'a1'), edge('a2', 'partner'), edge('a2', 'billing')];

describe('a flow across a linked pair', () => {
  const { steps, byId, voice } = told(nodes, edges, ['client>orders', 'orders>a1', 'a2>partner']);

  it('names the route by its shapes: the pair is the way between two of them, not two stops', () => {
    expect(namesOf(routeOf(steps, byId, voice))).toEqual(['Client', 'Order Service', 'Partner Adapter']);
    // Without a voice it is read as it is labelled, as it always was.
    expect(namesOf(routeOf(steps, byId))).toEqual(['Client', 'Order Service', 'A', 'A', 'Partner Adapter']);
  });

  it('tells the step into the Junction by where the flow goes next', () => {
    const story = describeFlowStep(steps[1]!, byId, voice);
    expect(story).toMatchObject({ headline: 'Order Service to Partner Adapter', from: 'Order Service', to: 'Partner Adapter', via: { label: 'A', leg: 'leaves' } });
    expect(wayOf(story)).toBe('leaves through A');
    // Two ways on are drawn from the counterpart; the flow's own next step is the one believed.
    expect(story.continues).toBeUndefined();
  });

  it('tells the step out of the counterpart by where the flow came from', () => {
    const story = describeFlowStep(steps[2]!, byId, voice);
    expect(story).toMatchObject({ headline: 'Order Service to Partner Adapter', via: { label: 'A', leg: 'arrives' } });
    expect(wayOf(story)).toBe('arrives through A');
  });

  it('leaves a step with no Junction in it exactly as it was', () => {
    expect(describeFlowStep(steps[0]!, byId, voice)).toEqual(describeFlowStep(steps[0]!, byId));
    expect(wayOf(describeFlowStep(steps[0]!, byId, voice))).toBeNull();
  });

  it('keeps the step’s own caption: the words someone wrote are theirs', () => {
    const flow: DraftFlow = { id: 'f', title: 'Order', steps: [{ id: 's', edgeId: 'orders>a1', caption: 'Hands the order to the partner' }, { id: 't', edgeId: 'a2>partner' }] };
    const captioned = resolveFlowSteps(flow, edges, nodes);
    expect(describeFlowStep(captioned[0]!, byId, { ...voice, steps: captioned }).caption).toBe('Hands the order to the partner');
  });
});

describe('a Junction whose far side cannot be named', () => {
  it('says two ways on are two ways on, when the flow stops at the Junction', () => {
    const { steps, byId, voice } = told(nodes, edges, ['client>orders', 'orders>a1']);
    const story = describeFlowStep(steps[1]!, byId, voice);
    expect(story.headline).toBe('Order Service to A');
    expect(story.via).toBeUndefined();
    expect(wayOf(story)).toBe('Continues from A to 2 shapes');
    // The end of what is told here is still a stop on the route, once.
    expect(namesOf(routeOf(steps, byId, voice))).toEqual(['Client', 'Order Service', 'A']);
  });

  it('says where a counterpart in another view is, and never names a shape for it', () => {
    const here = [shape('orders', 'Order Service'), junction('a1', 'j_1')];
    const elsewhere = () => [{ owners: [shape('checkout', 'Checkout')] }];
    const { steps, byId, voice } = told(here, [edge('orders', 'a1')], ['orders>a1'], elsewhere);
    const story = describeFlowStep(steps[0]!, byId, voice);
    expect(story.headline).toBe('Order Service to A');
    expect(wayOf(story)).toBe('Continues at A in Checkout');
    const top = told(here, [edge('orders', 'a1')], ['orders>a1'], () => [{ owners: [] }]);
    expect(wayOf(describeFlowStep(top.steps[0]!, top.byId, top.voice))).toBe('Continues at A at the top of the diagram');
  });

  it('says a linked Junction with no counterpart is drawn nowhere else', () => {
    const here = [shape('orders', 'Order Service'), junction('a1', 'j_1')];
    const { steps, byId, voice } = told(here, [edge('orders', 'a1')], ['orders>a1'], () => []);
    expect(wayOf(describeFlowStep(steps[0]!, byId, voice))).toBe('A is not drawn anywhere else');
  });

  it('a Junction with no label is called what it is', () => {
    const here = [shape('orders', 'Order Service'), junction('a1', 'j_1', ''), junction('a2', 'j_1', ''), shape('partner', 'Partner Adapter')];
    const { steps, byId, voice } = told(here, [edge('orders', 'a1'), edge('a2', 'partner')], ['orders>a1', 'a2>partner']);
    expect(wayOf(describeFlowStep(steps[0]!, byId, voice))).toBe('leaves through a Junction');
  });
});

describe('a plain Junction the flow passes through', () => {
  const plain = [shape('orders', 'Order Service'), junction('j', undefined, ''), shape('partner', 'Partner Adapter')];
  const lines = [edge('orders', 'j'), edge('j', 'partner')];
  const { steps, byId, voice } = told(plain, lines, ['orders>j', 'j>partner']);

  it('is read through the same way', () => {
    expect(describeFlowStep(steps[0]!, byId, voice).headline).toBe('Order Service to Partner Adapter');
    expect(describeFlowStep(steps[1]!, byId, voice).headline).toBe('Order Service to Partner Adapter');
    expect(namesOf(routeOf(steps, byId, voice))).toEqual(['Order Service', 'Partner Adapter']);
  });
});

describe('the line a flow opens and closes on', () => {
  const line = (shapes: DraftNode[], edges: DraftEdge[], ids: string[]) => {
    const { steps, byId, voice } = told(shapes, edges, ids);
    return lineOf(routeOf(steps, byId, voice));
  };

  it('has an arrow only where a step goes from the one to the other', () => {
    const shapes = [shape('shop', 'Shop'), shape('orders', 'Orders'), shape('stock', 'Stock'), shape('mail', 'Mail')];
    const out = [edge('shop', 'orders'), edge('orders', 'stock'), edge('orders', 'mail')];
    // Orders asks Stock and then Mail: Stock has nothing to do with Mail.
    expect(line(shapes, out, ['shop>orders', 'orders>stock', 'orders>mail'])).toBe('Shop → Orders → Stock · Mail');
  });

  it('follows a pair of Junctions, and a plain one, from the shape before to the shape after', () => {
    expect(line(nodes, edges, ['client>orders', 'orders>a1', 'a2>partner'])).toBe('Client → Order Service → Partner Adapter');
    const plain = [shape('orders', 'Orders'), junction('j'), shape('partner', 'Partner')];
    expect(line(plain, [edge('orders', 'j'), edge('j', 'partner')], ['orders>j', 'j>partner'])).toBe('Orders → Partner');
  });

  it('never takes a connector drawn the other way for one that leads on', () => {
    const shapes = [shape('worker', 'Worker'), shape('queue', 'Queue'), shape('store', 'Store')];
    // Told from the queue to the worker, then the store calls the worker.
    expect(line(shapes, [edge('queue', 'worker'), edge('store', 'worker')], ['queue>worker', 'store>worker'])).toBe('Queue → Worker · Store');
  });
});
