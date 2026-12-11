/**
 * Plain requests: what an agent sends when a person says "draw me the order pipeline" and nothing
 * more. Small diagrams, ordinary words, no layout options, no positions. The layout gallery
 * (`gallery.ts`) holds that the result is readable; this holds that it looks made well, which the
 * measures in `src/agent/metrics.ts` put numbers on.
 *
 * `known` names the measures a case fails today, each found by drawing it and looking. The list is a
 * ratchet (`tests/agent/plain-requests.test.ts`): a case may not fail a measure it does not name,
 * and a name whose measure now passes has to be taken out. `drawn` names the ones it fails only
 * with words measured as the canvas draws them (`e2e/agent-proportion.spec.ts`), where a unit
 * test's estimate of their widths happens to lay the shapes out another way. The aim is every list
 * empty.
 */

type Json = Record<string, unknown>;

export interface PlainCreate {
  id: string;
  title: string;
  kind: 'create';
  request: Json;
  known?: string[];
  drawn?: string[];
}

export interface PlainUpdate {
  id: string;
  title: string;
  kind: 'update';
  /** The id of the create case this edits. */
  base: string;
  ops: unknown[];
  known?: string[];
  drawn?: string[];
}

export type PlainCase = PlainCreate | PlainUpdate;

const n = (id: string, type: string, label: string, extra: Json = {}) => ({ id, type, label, ...extra });
const r = (id: string, from: string, to: string, label?: string, extra: Json = {}) => ({ id, from, to, ...(label ? { label } : {}), ...extra });

export const REQUESTS: PlainCase[] = [
  {
    id: 'p01-three-tier',
    title: 'Four shapes in a row, each with a sentence and a technology',
    kind: 'create',
    request: {
      title: 'Online store',
      nodes: [
        n('shopper', 'person', 'Shopper', { description: 'Browses the catalogue and places orders' }),
        n('web', 'web-app', 'Storefront', { technology: 'Next.js', description: 'Server-rendered shop pages and the checkout' }),
        n('api', 'api', 'Orders API', { technology: 'Node.js', description: 'Validates carts, takes payment and creates orders' }),
        n('db', 'database', 'Orders DB', { technology: 'PostgreSQL', description: 'Orders, line items and customers' }),
      ],
      relationships: [r('r1', 'shopper', 'web', 'Shops'), r('r2', 'web', 'api', 'Places order'), r('r3', 'api', 'db', 'Reads and writes')],
    },
  },
  {
    id: 'p02-long-names',
    title: 'Long names, and three targets under one service',
    kind: 'create',
    // The store's glyph stands higher than the two cards it shares a row with.
    known: ['unlevel'],
    request: {
      title: 'Notifications',
      nodes: [
        n('orders', 'service', 'Order Management Service', { technology: 'Spring Boot', description: 'Owns the order lifecycle from checkout to delivery confirmation' }),
        n('bus', 'queue', 'order-events', { technology: 'Apache Kafka' }),
        n('notify', 'service', 'Customer Notification Service', { technology: 'Go', description: 'Decides which channel each customer wants and renders the message' }),
        n('email', 'external-system', 'Transactional Email Provider', { technology: 'SendGrid' }),
        n('sms', 'external-system', 'SMS Gateway', { technology: 'Twilio' }),
        n('prefs', 'database', 'Notification Preferences Database', { technology: 'PostgreSQL' }),
      ],
      relationships: [
        r('r1', 'orders', 'bus', 'Publishes OrderShipped', { async: true }),
        r('r2', 'bus', 'notify', 'Consumes order events', { async: true }),
        r('r3', 'notify', 'prefs', 'Looks up channel preferences'),
        r('r4', 'notify', 'email', 'Sends email'),
        r('r5', 'notify', 'sms', 'Sends text message'),
      ],
    },
  },
  {
    id: 'p03-microservices',
    title: 'A gateway, three services and their stores inside one boundary',
    kind: 'create',
    request: {
      title: 'Online store services',
      groups: [{ id: 'platform', label: 'Store platform', kind: 'system' }],
      nodes: [
        n('shopper', 'person', 'Shopper'),
        n('gw', 'api-gateway', 'API Gateway', { group: 'platform' }),
        n('catalog', 'service', 'Catalog', { group: 'platform' }),
        n('cart', 'service', 'Cart', { group: 'platform' }),
        n('orders', 'service', 'Orders', { group: 'platform' }),
        n('catalogdb', 'database', 'Catalog DB', { group: 'platform' }),
        n('cartcache', 'cache', 'Cart cache', { technology: 'Redis', group: 'platform' }),
        n('ordersdb', 'database', 'Orders DB', { group: 'platform' }),
        n('events', 'queue', 'Order events', { group: 'platform' }),
        n('pay', 'external-system', 'Payment provider'),
      ],
      relationships: [
        r('r0', 'shopper', 'gw', 'Uses'),
        r('r1', 'gw', 'catalog', 'Browse'),
        r('r2', 'gw', 'cart', 'Edit cart'),
        r('r3', 'gw', 'orders', 'Checkout'),
        r('r4', 'catalog', 'catalogdb'),
        r('r5', 'cart', 'cartcache'),
        r('r6', 'orders', 'ordersdb'),
        r('r7', 'orders', 'pay', 'Charges card'),
        r('r8', 'orders', 'events', 'OrderPlaced', { async: true }),
        r('r9', 'cart', 'catalog', 'Prices'),
      ],
    },
  },
  {
    id: 'p04-hub',
    title: 'One service calling seven others',
    kind: 'create',
    // Seven targets in one file, 910 down the page.
    known: ['deepFans'],
    request: {
      title: 'Checkout dependencies',
      nodes: [
        n('checkout', 'service', 'Checkout'),
        n('inv', 'service', 'Inventory'),
        n('price', 'service', 'Pricing'),
        n('tax', 'external-system', 'Tax calculator'),
        n('pay', 'external-system', 'Payments'),
        n('ship', 'service', 'Shipping'),
        n('fraud', 'service', 'Fraud check'),
        n('db', 'database', 'Orders DB'),
      ],
      relationships: [
        r('r1', 'checkout', 'inv', 'Reserve stock'),
        r('r2', 'checkout', 'price', 'Get totals'),
        r('r3', 'checkout', 'tax', 'Calculate tax'),
        r('r4', 'checkout', 'pay', 'Authorise'),
        r('r5', 'checkout', 'ship', 'Quote'),
        r('r6', 'checkout', 'fraud', 'Score order'),
        r('r7', 'checkout', 'db', 'Save order'),
      ],
    },
  },
  {
    id: 'p05-long-text',
    title: 'Descriptions as long as an agent writes them when nobody says how long',
    kind: 'create',
    // The store is drawn twice its usual size, and the app holds its sentence as a six-line column.
    known: ['columnCards', 'largeGlyphs'],
    request: {
      title: 'Delivery tracking',
      nodes: [
        n('app', 'web-app', 'Delivery tracking app', { description: 'Lets customers follow a courier on a live map, reschedule a delivery window, leave instructions for the driver and rate the delivery once it has arrived at the door' }),
        n('api', 'api', 'Tracking API', { description: 'Serves live courier positions, estimated arrival times and delivery status changes to every client, and accepts rescheduling requests on behalf of the customer' }),
        n('db', 'database', 'Courier positions', { technology: 'PostgreSQL with PostGIS', description: 'The last known position of every courier on shift, kept for ninety days for dispute handling and route analysis' }),
        n('q', 'queue', 'position-updates', { description: 'Raw GPS pings from courier phones, one every five seconds per courier' }),
      ],
      relationships: [
        r('r1', 'app', 'api', 'Polls for the courier position every five seconds over HTTPS'),
        r('r2', 'api', 'db', 'Reads the latest position and writes rescheduling requests'),
        r('r3', 'q', 'api', 'Position pings', { async: true }),
      ],
    },
  },
  {
    id: 'p06-pipeline',
    title: 'A six-step pipeline with one branch',
    kind: 'create',
    request: {
      title: 'Order pipeline',
      nodes: [
        n('web', 'web-app', 'Storefront'),
        n('api', 'api', 'Orders API'),
        n('q', 'queue', 'Orders queue'),
        n('w', 'worker', 'Fulfilment worker'),
        n('db', 'database', 'Orders DB'),
        n('wh', 'external-system', 'Warehouse'),
      ],
      relationships: [
        r('r1', 'web', 'api', 'Submit order'),
        r('r2', 'api', 'db', 'Save'),
        r('r3', 'api', 'q', 'Enqueue', { async: true }),
        r('r4', 'q', 'w', 'Deliver', { async: true }),
        r('r5', 'w', 'db', 'Update status'),
        r('r6', 'w', 'wh', 'Request pick'),
      ],
    },
  },
  {
    id: 'p07-two-shapes',
    title: 'Two shapes and one long label',
    kind: 'create',
    request: {
      title: 'Tracking',
      nodes: [
        n('app', 'web-app', 'Courier app', { description: 'The app couriers carry on their rounds' }),
        n('api', 'api', 'Tracking API', { description: 'Serves live courier positions' }),
      ],
      relationships: [r('r1', 'app', 'api', 'Reports its position every five seconds')],
    },
  },
  {
    id: 'p08-peers',
    title: 'Two of a kind side by side, one described and one not',
    kind: 'create',
    // The API with no description is grown to match the one with, and its glyph grows into the room.
    known: ['largeGlyphs'],
    request: {
      title: 'Search',
      nodes: [
        n('web', 'web-app', 'Storefront'),
        n('search', 'api', 'Search API', { description: 'Answers product searches with ranked, filtered results' }),
        n('recs', 'api', 'Recommendations API'),
        n('index', 'search-index', 'Product index'),
        n('model', 'database', 'Taste profiles', { description: 'What each shopper has looked at and bought' }),
      ],
      relationships: [
        r('r1', 'web', 'search', 'Searches'),
        r('r2', 'web', 'recs', 'Asks for picks'),
        r('r3', 'search', 'index', 'Queries'),
        r('r4', 'recs', 'model', 'Reads'),
      ],
    },
  },
  {
    id: 'p09-two-boundaries',
    title: 'Two boundaries with calls between them',
    kind: 'create',
    request: {
      title: 'Shop and warehouse',
      groups: [
        { id: 'shop', label: 'Shop', kind: 'system' },
        { id: 'warehouse', label: 'Warehouse', kind: 'system' },
      ],
      nodes: [
        n('web', 'web-app', 'Storefront', { group: 'shop' }),
        n('orders', 'service', 'Orders', { group: 'shop' }),
        n('ordersdb', 'database', 'Orders DB', { group: 'shop' }),
        n('stock', 'service', 'Stock', { group: 'warehouse' }),
        n('pick', 'worker', 'Picking', { group: 'warehouse' }),
        n('stockdb', 'database', 'Stock DB', { group: 'warehouse' }),
      ],
      relationships: [
        r('r1', 'web', 'orders', 'Places order'),
        r('r2', 'orders', 'ordersdb', 'Saves'),
        r('r3', 'orders', 'stock', 'Reserves items'),
        r('r4', 'stock', 'stockdb', 'Updates'),
        r('r5', 'stock', 'pick', 'Schedules pick'),
      ],
    },
  },
  {
    id: 'p10-event-fanout',
    title: 'One topic, four subscribers',
    kind: 'create',
    request: {
      title: 'Order events',
      nodes: [
        n('orders', 'service', 'Orders'),
        n('topic', 'topic', 'order-events'),
        n('email', 'worker', 'Email sender'),
        n('stock', 'worker', 'Stock updater'),
        n('ledger', 'worker', 'Ledger writer'),
        n('stats', 'worker', 'Analytics loader'),
      ],
      relationships: [
        r('r1', 'orders', 'topic', 'Publishes', { async: true }),
        r('r2', 'topic', 'email', undefined, { async: true }),
        r('r3', 'topic', 'stock', undefined, { async: true }),
        r('r4', 'topic', 'ledger', undefined, { async: true }),
        r('r5', 'topic', 'stats', undefined, { async: true }),
      ],
    },
  },
  {
    id: 'p11-sign-in',
    title: 'A sign-in round trip through an outside provider',
    kind: 'create',
    request: {
      title: 'Sign in',
      nodes: [
        n('user', 'person', 'Customer'),
        n('web', 'web-app', 'Storefront'),
        n('auth', 'service', 'Accounts', { description: 'Sessions and profiles' }),
        n('idp', 'external-system', 'Identity provider', { technology: 'Okta' }),
        n('db', 'database', 'Accounts DB'),
      ],
      relationships: [
        r('r1', 'user', 'web', 'Signs in'),
        r('r2', 'web', 'auth', 'Starts a session'),
        r('r3', 'auth', 'idp', 'Verifies the sign-in'),
        r('r4', 'auth', 'db', 'Stores the session'),
      ],
    },
  },
  {
    id: 'p12-unlisted-technology',
    title: 'Technologies with no logo of their own',
    kind: 'create',
    request: {
      title: 'Billing',
      nodes: [
        n('api', 'service', 'Billing', { technology: 'Kotlin + Ktor', description: 'Raises invoices and takes payment' }),
        n('db', 'database', 'Invoices', { technology: 'In-house ledger store' }),
      ],
      relationships: [r('r1', 'api', 'db', 'Writes invoices')],
    },
  },

  {
    id: 'u01-three-neighbours',
    title: 'Three new shapes, each for a different shape already there',
    kind: 'update',
    // All three are set down in one row, up and to the right of everything, far from their own shapes.
    drawn: ['farAdded', 'longConnectors'],
    base: 'p01-three-tier',
    ops: [
      {
        op: 'add',
        nodes: [n('cache', 'cache', 'Session cache', { technology: 'Redis' }), n('pay', 'external-system', 'Payment provider', { technology: 'Stripe' }), n('mail', 'queue', 'Email queue')],
        relationships: [r('u1', 'web', 'cache', 'Sessions'), r('u2', 'api', 'pay', 'Charges card'), r('u3', 'api', 'mail', 'Order confirmation', { async: true })],
      },
    ],
  },
  {
    id: 'u02-one-more',
    title: 'One more target for a shape that has two',
    kind: 'update',
    base: 'p06-pipeline',
    ops: [{ op: 'add', nodes: [n('mail', 'external-system', 'Email provider')], relationships: [r('u1', 'w', 'mail', 'Send confirmation')] }],
  },
  {
    id: 'u03-insert-between',
    title: 'A gateway put between two shapes that were joined',
    kind: 'update',
    // The gateway lands left of and below the shape that calls it, and its line to the API runs the long way.
    known: ['backward', 'longConnectors'],
    base: 'p06-pipeline',
    ops: [
      {
        op: 'add',
        nodes: [n('gw', 'api-gateway', 'API Gateway'), n('auth', 'service', 'Auth')],
        relationships: [r('u1', 'web', 'gw', 'Calls'), r('u2', 'gw', 'api', 'Routes'), r('u3', 'gw', 'auth', 'Verify token')],
      },
      { op: 'remove', ids: ['r1'] },
    ],
  },
  {
    id: 'u04-into-boundary',
    title: 'A service and its store added inside a boundary',
    kind: 'update',
    base: 'p03-microservices',
    ops: [
      {
        op: 'add',
        nodes: [n('search', 'service', 'Search', { group: 'platform' }), n('searchidx', 'search-index', 'Product index', { group: 'platform' })],
        relationships: [r('u1', 'gw', 'search', 'Search'), r('u2', 'search', 'searchidx')],
      },
    ],
  },
  {
    id: 'u05-upstream',
    title: 'A new caller for the first shape of a row',
    kind: 'update',
    base: 'p01-three-tier',
    ops: [{ op: 'add', nodes: [n('admin', 'person', 'Shop admin')], relationships: [r('u1', 'admin', 'api', 'Manages orders')] }],
  },
  {
    id: 'u06-reads-down',
    title: 'A new target in a view that reads down the page',
    kind: 'update',
    base: 'p02-long-names',
    ops: [{ op: 'add', nodes: [n('push', 'external-system', 'Push notifications')], relationships: [r('u1', 'notify', 'push', 'Sends push')] }],
  },
];
