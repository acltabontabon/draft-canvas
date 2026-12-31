import { describe, expect, it } from 'vitest';
import { asMeant } from '../../src/agent/accept';
import { runJob } from '../../src/agent/jobs';
import { readEdit, readDiagram, readLookup } from '../../src/agent/read';
import { resolveType, suggestTypes } from '../../src/agent/vocabulary';
import { applyUpdate } from '../../src/agent/patch';
import { deserializeDocument } from '../../src/export/project';
import type { DraftDocument } from '../../src/document/types';

function create(raw: Record<string, unknown>): { file: DraftDocument; receipt: Record<string, unknown> } {
  const result = runJob({ kind: 'compose', raw: asMeant('create_diagram', { requestId: 'r', title: 'Store', ...raw }), diagramId: 'd_accept000001' }, Infinity);
  if (result.kind !== 'compose') throw new Error('not composed');
  const parsed = deserializeDocument(result.composed.text);
  if (!parsed.ok) throw new Error(parsed.error);
  return { file: parsed.document, receipt: result.composed.receipt as Record<string, unknown> };
}

describe('a request in the words agents use', () => {
  it('reads other names for the same fields, and leaves the request as it was', () => {
    const sent = {
      elements: [{ id: 'web', type: 'webapp', name: 'Shop', parent: 'store' }, { id: 'db', type: 'postgresql', name: 'Orders' }],
      edges: [{ source: 'web', target: 'db', name: 'Saves orders', semantic: 'write' }],
      boundaries: [{ id: 'store', name: 'Store' }],
      flows: [{ id: 'f', name: 'Order', steps: ['web-db'] }],
      layout: { direction: 'LR' },
    };
    const before = JSON.stringify(sent);
    const { file } = create(sent);
    expect(JSON.stringify(sent)).toBe(before);
    expect(file.nodes.find((n) => n.id === 'web')).toMatchObject({ text: 'Shop', parentId: 'store' });
    expect(file.edges).toMatchObject([{ id: 'web-db', source: 'web', target: 'db', label: 'Saves orders', semantic: 'writes' }]);
    expect(file.flows[0]).toMatchObject({ title: 'Order' });
  });

  it('never replaces a field that was sent under its own name, and touches no other tool', () => {
    expect(asMeant('create_diagram', { nodes: [{ id: 'a', label: 'A', name: 'B' }], elements: [] })).toEqual({ nodes: [{ id: 'a', label: 'A', name: 'B' }], elements: [] });
    const read = { diagramId: 'd', elements: [] };
    expect(asMeant('read_diagram', read)).toBe(read);
  });

  it('says only near types for a slip, and knows a product by its name', () => {
    expect(resolveType('nginx')?.type).toBe('service');
    expect(suggestTypes('servce')[0]).toBe('service');
    expect(suggestTypes('flibbertigibbet')).toEqual([]);
  });

  it('draws a pooler and a change log sent by the names of what does them', () => {
    const { file } = create({
      nodes: [
        { id: 'api', type: 'api', label: 'Orders API' }, { id: 'pool', type: 'pgbouncer', label: 'Pooler' }, { id: 'db', type: 'postgresql', label: 'Orders' },
        { id: 'cdc', type: 'cdc-connector', label: 'Orders CDC' }, { id: 'changes', type: 'kafka', label: 'orders.changes' },
      ],
      relationships: [{ from: 'api', to: 'pool' }, { from: 'pool', to: 'db' }, { from: 'db', to: 'cdc' }, { from: 'cdc', to: 'changes' }],
    });
    const kind = (id: string) => file.nodes.find((n) => n.id === id)?.serviceKind;
    expect([kind('pool'), kind('cdc')]).toEqual(['database-proxy', 'worker']);
    expect(file.edges.find((e) => e.id === 'db-cdc')?.semantic).toBe('cdc');
    // A product name longer than the one known is still that one, and never an ordinary proxy.
    for (const word of ['Amazon RDS Proxy', 'rds-proxy', 'ProxySQL', 'connection pooler']) expect(resolveType(word), word).toEqual({ type: 'service', serviceKind: 'database-proxy' });
    for (const word of ['Debezium', 'source connector', 'sink-connector']) expect(resolveType(word), word).toEqual({ type: 'service', serviceKind: 'worker' });
  });

  it('gives each relationship without an id one of its own', () => {
    const { file } = create({ nodes: [{ id: 'a', type: 'service', label: 'A' }, { id: 'b', type: 'service', label: 'B' }], relationships: [{ from: 'a', to: 'b' }, { id: 'b-a', from: 'b', to: 'a' }] });
    expect(file.edges.map((e) => e.id).sort()).toEqual(['a-b', 'b-a']);
  });
});

describe('who reads whom', () => {
  const nodes = [{ id: 'billing', type: 'service', label: 'Billing' }, { id: 'orders', type: 'topic', label: 'Orders' }, { id: 'jobs', type: 'queue', label: 'Jobs' }];

  it('draws a service that consumes a topic from the topic, and says so', () => {
    for (const semantic of ['consumes', 'reads', 'subscribes']) {
      const { file, receipt } = create({ nodes, relationships: [{ id: 'r', from: 'billing', to: 'orders', semantic, route: { from: 'bottom' } }] });
      expect(file.edges[0], semantic).toMatchObject({ source: 'orders', target: 'billing', semantic: 'deliversTo' });
      expect(JSON.stringify(receipt.advisories)).toContain('drawn from the topic');
    }
  });

  it('keeps a pull from a queue as it was drawn, and a publish to a topic', () => {
    const { file } = create({ nodes, relationships: [{ id: 'r', from: 'billing', to: 'jobs', semantic: 'reads' }, { id: 'p', from: 'billing', to: 'orders', semantic: 'publishes' }] });
    expect(file.edges.find((e) => e.id === 'r')).toMatchObject({ source: 'billing', target: 'jobs', semantic: 'consumes' });
    expect(file.edges.find((e) => e.id === 'p')).toMatchObject({ source: 'billing', target: 'orders', semantic: 'publishes' });
  });

  it('knows a topic that is already in the diagram', () => {
    const { file } = create({ nodes: [nodes[1]] });
    const after = applyUpdate(file, [], [{ op: 'add', nodes: [nodes[0]], relationships: [{ from: 'billing', to: 'orders', semantic: 'consumes' }] }], undefined).file;
    expect(after.edges[0]).toMatchObject({ source: 'orders', target: 'billing' });
  });
});

describe('reads that say what they left out', () => {
  const { file } = create({
    nodes: [{ id: 'web', type: 'web-app', label: 'Shop' }, { id: 'api', type: 'service', label: 'Orders API' }, { id: 'db', type: 'sql-database', label: 'Orders Database' }, { id: 'mail', type: 'worker', label: 'Mailer' }],
    relationships: [{ id: 'a', from: 'web', to: 'api' }, { id: 'b', from: 'api', to: 'db' }, { id: 'c', from: 'api', to: 'mail' }],
    flows: [{ id: 'order', title: 'Place an order', steps: ['a', 'b'] }, { id: 'tell', title: 'Tell the shopper', steps: ['c'] }],
  });

  it('gives the flows told through what is in focus, and names the others', () => {
    const read = readDiagram(file, { focus: { nodes: ['db'] } }, 'r', 'd') as { flows: { id: string }[]; otherFlows: unknown };
    expect(read.flows.map((f) => f.id)).toEqual(['order']);
    expect(read.otherFlows).toEqual([{ id: 'tell', title: 'Tell the shopper' }]);
    expect(readDiagram(file, {}, 'r', 'd')).not.toHaveProperty('otherFlows');
  });

  it('refuses a focus on nothing, and names the ids it could not find beside the ones it could', () => {
    expect(() => readDiagram(file, { focus: { nodes: ['orders-db'] } }, 'r', 'd')).toThrow(/orders-db/);
    expect(readDiagram(file, { focus: { nodes: ['db', 'gone'] } }, 'r', 'd').notInView).toEqual([{ id: 'gone' }]);
    const ends = readDiagram(file, { focus: { nodes: ['a'] } }, 'r', 'd') as { elements: { id: string }[] };
    expect(ends.elements.map((e) => e.id).sort()).toEqual(['api', 'web']);
  });

  it('finds a name by its words when nothing holds them as given', () => {
    expect(readLookup(file, { query: 'database order' }, 'r', 'd')).toMatchObject({ total: 1, near: true, matches: [{ id: 'db' }] });
    expect(readLookup(file, { query: 'Orders' }, 'r', 'd')).not.toHaveProperty('near');
    expect(readLookup(file, { query: 'nothing here' }, 'r', 'd')).toMatchObject({ total: 0 });
    expect(readEdit(file, { query: 'Place an order' }, 'r', 'd')).toMatchObject({ matches: [{ id: 'order', type: 'flow' }] });
  });
});
