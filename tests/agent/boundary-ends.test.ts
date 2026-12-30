import { describe, expect, it } from 'vitest';
import { compose } from '../../src/agent/compile';
import { validateToolInput } from '../../src/agent/contract';
import { AgentError } from '../../src/agent/errors';
import { applyUpdate } from '../../src/agent/patch';
import { readDiagram } from '../../src/agent/read';
import { deserializeDocument } from '../../src/export/project';
import type { DraftDocument } from '../../src/document/types';

/*
 * A managed broker is a cluster holding its topics, a network is entered at its edge: an agent draws
 * both with the fields it already knows, and gets the drawing a person gets.
 */

const store = {
  title: 'Online store',
  nodes: [
    { id: 'web', type: 'internet', label: 'Internet' },
    { id: 'alb', type: 'load-balancer', label: 'Store ALB', group: 'public' },
    { id: 'orders', type: 'api', label: 'Orders API', group: 'private' },
    { id: 'placed', type: 'stream', label: 'orders.placed', group: 'msk' },
    { id: 'shipped', type: 'stream', label: 'orders.shipped', group: 'msk' },
    { id: 'mailer', type: 'worker', label: 'Mailer', group: 'private' },
    { id: 'db', type: 'sql-database', label: 'Orders DB', group: 'private' },
  ],
  groups: [
    { id: 'vpc', label: 'Shop VPC', kind: 'network' },
    { id: 'public', label: 'Public subnet', kind: 'public-subnet', parent: 'vpc' },
    { id: 'private', label: 'Private subnet', kind: 'private-subnet', parent: 'vpc' },
    { id: 'msk', label: 'Amazon MSK', kind: 'cluster', technology: 'Amazon MSK', replicas: 3, parent: 'private' },
  ],
  relationships: [
    { id: 'in', from: 'web', to: 'vpc' },
    { id: 'route', from: 'alb', to: 'orders' },
    { id: 'publish', from: 'orders', to: 'placed' },
    { id: 'all', from: 'msk', to: 'mailer' },
    { id: 'save', from: 'orders', to: 'db' },
  ],
};

const build = (raw: Record<string, unknown> = store): DraftDocument => {
  validateToolInput('create_diagram', { requestId: 'r', ...raw });
  const parsed = deserializeDocument(compose(raw, 'd_store0001').text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
};
const update = (file: DraftDocument, ops: unknown[]) => applyUpdate(file, [], ops, undefined).file;
const node = (file: DraftDocument, id: string) => file.nodes.find((n) => n.id === id)!;
const edge = (file: DraftDocument, id: string) => file.edges.find((e) => e.id === id)!;
const refusal = (run: () => unknown): AgentError => {
  try {
    run();
  } catch (error) {
    if (error instanceof AgentError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
};

describe('a cluster and a network, from an agent', () => {
  it('draws them with their product, their members and the colours a person gets', () => {
    const file = build();
    expect(node(file, 'msk')).toMatchObject({ type: 'group', boundaryPreset: 'cluster', technology: 'Amazon MSK', replicas: 3, accent: 'violet', parentId: 'private' });
    expect(['vpc', 'public', 'private'].map((id) => node(file, id).accent)).toEqual(['teal', 'green', 'blue']);
    expect(node(file, 'placed')).toMatchObject({ queueKind: 'stream', parentId: 'msk' });
  });

  it('ends a relationship at a group, saying what it means', () => {
    const file = build();
    expect(edge(file, 'in')).toMatchObject({ source: 'web', target: 'vpc', semantic: 'enters' });
    expect(edge(file, 'all')).toMatchObject({ source: 'msk', target: 'mailer', semantic: 'consumes' });
  });

  it('refuses one between a group and what stands in it, at any depth', () => {
    const inside = { ...store, relationships: [{ id: 'x', from: 'orders', to: 'vpc' }] };
    expect(refusal(() => build(inside)).message).toContain('one end stands inside the other');
    const file = build();
    expect(refusal(() => update(file, [{ op: 'add', relationships: [{ id: 'x', from: 'placed', to: 'private' }] }])).message).toContain('one end stands inside the other');
    expect(refusal(() => update(file, [{ op: 'update', id: 'in', set: { from: 'alb' } }])).message).toContain('one end stands inside the other');
  });

  it('connects a new element to a group already drawn, and moves nothing', () => {
    const file = build();
    const next = update(file, [{ op: 'add', nodes: [{ id: 'erp', type: 'external-system', label: 'Warehouse ERP' }], relationships: [{ id: 'feed', from: 'msk', to: 'erp' }] }]);
    expect(edge(next, 'feed')).toMatchObject({ source: 'msk', target: 'erp', semantic: 'consumes' });
    for (const before of file.nodes) expect([node(next, before.id).x, node(next, before.id).y]).toEqual([before.x, before.y]);
  });

  it('changes a kind with its colour, and what an arrow to it means', () => {
    const file = build();
    const next = update(file, [{ op: 'update', id: 'vpc', set: { kind: 'domain' } }]);
    expect(node(next, 'vpc').accent).toBeUndefined();
    expect(edge(next, 'in').semantic).not.toBe('enters');
  });

  it('never says nothing consumes a topic whose cluster is consumed from', () => {
    const codes = (raw: Record<string, unknown>) => (readDiagram(build(raw), { include: ['review'] }, 'f:1', 'd') as unknown as { review?: { code: string }[] }).review?.map((item) => item.code) ?? [];
    expect(codes(store)).not.toContain('no-consumer');
    expect(codes({ ...store, relationships: store.relationships.filter((item) => item.id !== 'all') })).toContain('no-consumer');
  });

  it('reads back what it wrote', () => {
    const read = readDiagram(build(), {}, 'f:1', 'd') as unknown as { groups: Record<string, unknown>[] };
    expect(read.groups.find((g) => g.id === 'msk')).toMatchObject({ kind: 'cluster', technology: 'Amazon MSK', replicas: 3, parent: 'private' });
  });
});
