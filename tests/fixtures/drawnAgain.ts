/**
 * An online store, for the tests of what reads the architecture model: once with every part drawn
 * once (`plainStore`), and once with Orders drawn in three views (`storeDrawnThrice`).
 *
 * Every id and date is fixed, so what a test pins about one of these files is the same on every run.
 */
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import type { DraftDocument, DraftEdge, DraftNode, DraftNodeType, EdgeSemantic, SourceEvidence } from '../../src/document/types';

type Inside = NonNullable<DraftNode['inside']>;

export const shape = (id: string, type: DraftNodeType, text: string, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type, x: 0, y: 0, text }), ...extra });
export const line = (id: string, source: string, target: string, semantic: EdgeSemantic = 'calls', extra: Partial<DraftEdge> = {}): DraftEdge => ({
  ...createEdge({ id, source, target, semantic, semanticsOrigin: 'explicit' }),
  ...extra,
});
export const room = (nodes: DraftNode[], edges: DraftEdge[] = []): Inside => ({ nodes, edges, flows: [], viewport: { x: 0, y: 0, zoom: 1 } });
export const seen = (path: string, extra: Partial<SourceEvidence> = {}): SourceEvidence => ({ path, basis: 'observed', ...extra });

export function titled(title: string, nodes: DraftNode[], edges: DraftEdge[] = []): DraftDocument {
  const base = createDocument(title);
  return { ...base, metadata: { ...base.metadata, id: title.toLowerCase(), createdAt: 0, updatedAt: 0 }, nodes, edges };
}

/** Every part drawn once: two views, a boundary, a Junction that fans out, a call loop and a line with no arrow. */
export function plainStore(): DraftDocument {
  return titled(
    'Store',
    [
      shape('sys', 'group', 'Store', { boundaryPreset: 'system' }),
      shape('shopper', 'actor', 'Shopper'),
      shape('web', 'service', 'Web', { parentId: 'sys' }),
      shape('orders', 'service', 'Orders', {
        serviceKind: 'api',
        parentId: 'sys',
        technology: 'Spring Boot 3',
        evidence: [seen('src/orders.ts', { symbol: 'OrdersApi' })],
        inside: room([shape('handler', 'component', 'Handler'), shape('repository', 'component', 'Repository')], [line('h-r', 'handler', 'repository')]),
      }),
      shape('db', 'database', 'Orders DB', { databaseKind: 'sql', parentId: 'sys', technology: 'PostgreSQL 16' }),
      shape('billing', 'service', 'Billing', { parentId: 'sys' }),
      shape('stock', 'service', 'Stock', { parentId: 'sys' }),
      shape('events', 'queue', 'Order events'),
      shape('audit', 'service', 'Audit'),
      shape('fan', 'ellipse', ''),
    ],
    [
      line('s-w', 'shopper', 'web', 'http'),
      line('w-o', 'web', 'orders', 'http'),
      line('o-db', 'orders', 'db', 'readsWrites'),
      line('b-db', 'billing', 'db', 'writes'),
      line('o-b', 'orders', 'billing'),
      line('b-s', 'billing', 'stock'),
      line('s-o', 'stock', 'orders'),
      line('o-fan', 'orders', 'fan', 'publishes'),
      line('fan-e', 'fan', 'events'),
      line('fan-a', 'fan', 'audit'),
      line('w-a', 'web', 'audit', 'uses', { directed: false }),
    ],
  );
}

/**
 * Orders drawn three times: at the top (the drawing it was founded from, so the thing is known by
 * `orders`), inside Shop and inside Billing, each beside the same Ledger and each with a line to it.
 * Ledger is drawn in all three views too.
 */
export function storeDrawnThrice(extra: { orders?: Partial<DraftNode>; inShop?: Partial<DraftNode>; inBilling?: Partial<DraftNode> } = {}): DraftDocument {
  return titled(
    'Store',
    [
      shape('orders', 'service', 'Orders', { same: 'orders', technology: 'Spring Boot 3', ...extra.orders }),
      shape('ledger', 'database', 'Ledger', { same: 'ledger', databaseKind: 'sql', x: 400 }),
      shape('shop', 'service', 'Shop', {
        x: 800,
        inside: room(
          [
            shape('cart', 'component', 'Cart'),
            shape('orders-shop', 'service', 'Orders', { same: 'orders', technology: 'Spring Boot 3', x: 400, ...extra.inShop }),
            shape('ledger-shop', 'database', 'Ledger', { same: 'ledger', databaseKind: 'sql', x: 800 }),
          ],
          [line('shop-o-l', 'orders-shop', 'ledger-shop', 'writes'), line('cart-o', 'cart', 'orders-shop')],
        ),
      }),
      shape('billing', 'service', 'Billing', {
        x: 1200,
        inside: room(
          [shape('orders-billing', 'service', 'Orders', { same: 'orders', technology: 'Spring Boot 3', ...extra.inBilling }), shape('ledger-billing', 'database', 'Ledger', { same: 'ledger', databaseKind: 'sql', x: 400 })],
          [line('billing-o-l', 'orders-billing', 'ledger-billing', 'writes')],
        ),
      }),
    ],
    [line('top-o-l', 'orders', 'ledger', 'writes'), line('shop-o', 'shop', 'orders')],
  );
}

/** A shape by id, in whichever view it is. */
export function shapeIn(file: DraftDocument, id: string): DraftNode {
  const walk = (nodes: readonly DraftNode[]): DraftNode | undefined => {
    for (const node of nodes) {
      if (node.id === id) return node;
      const inner = node.inside ? walk(node.inside.nodes) : undefined;
      if (inner) return inner;
    }
    return undefined;
  };
  const found = walk(file.nodes);
  if (!found) throw new Error(`no shape ${id}`);
  return found;
}

/** `file` with `change` made to every shape, in every view. A shape mapped to `null` is removed, with its lines. */
export function reshaped(file: DraftDocument, change: (node: DraftNode) => DraftNode | null): DraftDocument {
  const graph = <T extends { nodes: readonly DraftNode[]; edges: readonly DraftEdge[] }>(view: T): T => {
    const nodes: DraftNode[] = [];
    for (const node of view.nodes) {
      const next = change(node);
      if (!next) continue;
      nodes.push(next.inside ? { ...next, inside: graph(next.inside) } : next);
    }
    const kept = new Set(nodes.map((node) => node.id));
    return { ...view, nodes, edges: view.edges.filter((edge) => kept.has(edge.source) && kept.has(edge.target)) };
  };
  return graph(file);
}
