import { node, type OutageDocument } from './outage';

const edge = (id: string, source: string, target: string, semantic: string) => ({ id, source, target, semantic, semanticsOrigin: 'explicit', directed: true, routing: 'orthogonal' });

/**
 * A small online store in two views: the overview, and what runs inside the Storefront. Every part
 * is drawn once, so the same file serves a journey that draws Orders again inside the Storefront.
 * The Storefront's inside has a queue nothing consumes, so Checks has one thing to say throughout.
 */
export function twoViewStore(): OutageDocument {
  const inside = {
    nodes: [
      node('catalog', 'component', 'Catalog', 0, 0),
      node('basket', 'component', 'Basket', 320, 0),
      node('events', 'queue', 'basket-events', 320, 240, { queueKind: 'queue', width: 200, height: 72 }),
    ],
    edges: [edge('catalog-basket', 'catalog', 'basket', 'calls'), edge('basket-events', 'basket', 'events', 'publishes')],
    flows: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
  return {
    format: 'draft-canvas',
    version: 35,
    metadata: { id: 'two-views', title: 'Online store', createdAt: 1, updatedAt: 2 },
    nodes: [
      node('shopper', 'actor', 'Shopper', 0, 0, { width: 120, height: 110, actorKind: 'human' }),
      node('storefront', 'service', 'Storefront', 240, 13, { inside }),
      node('orders', 'service', 'Orders', 560, 13),
      node('payments', 'service', 'Payment provider', 880, 0, { serviceKind: 'external', height: 114 }),
    ],
    edges: [edge('shopper-storefront', 'shopper', 'storefront', 'http'), edge('storefront-orders', 'storefront', 'orders', 'calls'), edge('orders-payments', 'orders', 'payments', 'calls')],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: { showSequence: false, grid: 'dots', background: { enabled: false, fit: 'cover', dim: 0, blur: 0 } },
    flows: [],
  };
}

/**
 * The same store with two parts already drawn twice: Orders, which is taken apart at the top level
 * (it has an inside) and drawn again inside the Storefront, and the Stock database, at the top
 * level and inside the Storefront. What a journey about going between drawings starts from.
 */
export function drawnTwiceStore(): OutageDocument {
  const store = twoViewStore();
  const storefront = store.nodes.find((entry) => entry.id === 'storefront') as { inside: { nodes: Array<Record<string, unknown>> } };
  storefront.inside.nodes.push(node('orders-again', 'service', 'Orders', 640, 0, { same: 'orders' }), node('stock-again', 'database', 'Stock', 640, 240, { same: 'stock' }));
  const orders = store.nodes.find((entry) => entry.id === 'orders')!;
  orders.same = 'orders';
  orders.inside = { nodes: [node('intake', 'component', 'Intake', 0, 0), node('picking', 'component', 'Picking', 320, 0)], edges: [edge('intake-picking', 'intake', 'picking', 'calls')], flows: [], viewport: { x: 0, y: 0, zoom: 1 } };
  store.nodes.push(node('stock', 'database', 'Stock', 560, 240, { same: 'stock' }));
  store.edges.push(edge('orders-stock', 'orders', 'stock', 'readsWrites'));
  return store;
}

/**
 * The same store three views deep: Checkout is a service inside the Storefront, with nothing
 * drawn in it yet. What a journey that carries a part down through one view into the next starts
 * from.
 */
export function threeLevelStore(): OutageDocument {
  const store = twoViewStore();
  const storefront = store.nodes.find((entry) => entry.id === 'storefront') as { inside: { nodes: Array<Record<string, unknown>> } };
  storefront.inside.nodes.push(node('checkout', 'service', 'Checkout', 640, 0));
  return store;
}

/**
 * The store with a walkthrough across both views already written: a flow over the overview whose
 * second step goes inside the Storefront and plays that room's own flow, then carries on outside.
 * Every step has a caption, two have a presenter's note, and `buildUp` is left for a journey to turn on.
 */
export function walkthroughStore(): OutageDocument {
  const store = twoViewStore();
  const storefront = store.nodes.find((entry) => entry.id === 'storefront') as { inside: { flows: Array<Record<string, unknown>> } };
  storefront.inside.flows = [
    {
      id: 'in-the-basket',
      title: 'Into the basket',
      steps: [
        { id: 'b1', edgeId: 'catalog-basket', caption: 'The catalog hands the item to the basket' },
        { id: 'b2', edgeId: 'basket-events', caption: 'and the basket says so' },
      ],
    },
  ];
  store.flows = [
    {
      id: 'visit',
      title: 'A visit',
      steps: [
        { id: 'v1', edgeId: 'shopper-storefront', caption: 'A shopper opens the store', note: 'Say who the shopper is before going on.' },
        { id: 'v2', extraNodeIds: ['storefront'], enter: { nodeId: 'storefront', flowId: 'in-the-basket' }, caption: 'What the Storefront is made of' },
        { id: 'v3', edgeId: 'storefront-orders', caption: 'The order is placed', note: 'Payments come next: keep it short.' },
        { id: 'v4', edgeId: 'orders-payments' },
      ],
    },
  ];
  return store;
}
