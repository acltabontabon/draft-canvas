import { describe, expect, it } from 'vitest';
import { amendRequest } from '../../src/agent/amend';

type Json = Record<string, unknown>;
const request = (): Json => ({
  requestId: 'one',
  title: 'Store',
  layout: { direction: 'right' },
  nodes: [
    { id: 'web', type: 'web-app', label: 'Shop' },
    { id: 'pick', type: 'service', label: 'Picking', group: 'fulfil' },
    { id: 'pack', type: 'service', label: 'Packing', group: 'bench' },
    { id: 'post', type: 'external-system', label: 'Courier' },
  ],
  groups: [{ id: 'fulfil', label: 'Fulfilment', parent: 'store' }, { id: 'bench', label: 'Bench', parent: 'fulfil' }, { id: 'store', label: 'Store' }],
  relationships: [{ from: 'web', to: 'pick', label: 'Orders' }, { id: 'inner', from: 'pick', to: 'pack' }, { id: 'out', from: 'pack', to: 'post', route: { from: 'right' } }],
  flows: [{ id: 'floor', title: 'On the floor', steps: ['inner'] }, { id: 'all', title: 'All', steps: ['web-pick', { relationship: 'out' }] }],
  notes: [{ id: 'n', text: 'By hand', about: 'pack' }, { id: 'm', text: 'Paid by weight', about: 'post' }],
});
const amend = (ops: unknown[], over: Json = {}) => amendRequest(request(), { requestId: 'two', title: 'Store', amend: 'one', ops, ...over });

describe('a refused create, amended', () => {
  it('changes only what is named, and leaves what it was given alone', () => {
    const raw = request();
    const out = amendRequest(raw, { requestId: 'two', title: 'Shop', amend: 'one', layout: { direction: 'down' }, ops: [
      { op: 'update', id: 'pick', set: { label: 'Pick', group: null } },
      { op: 'update', id: 'web-pick', set: { label: 'Sends orders' } },
      { op: 'update', id: 'bench', set: { group: null } },
      { op: 'add', nodes: [{ id: 'db', type: 'database', label: 'Stock' }], relationships: [{ from: 'pick', to: 'db' }] },
      { op: 'remove', ids: ['m'] },
    ] });
    expect(raw).toEqual(request());
    expect(out).toMatchObject({ requestId: 'two', title: 'Shop', layout: { direction: 'down' } });
    expect(out).not.toHaveProperty('amend');
    expect(out).not.toHaveProperty('ops');
    expect((out.nodes as Json[]).map((n) => n.id)).toEqual(['web', 'pick', 'pack', 'post', 'db']);
    expect((out.nodes as Json[])[1]).toEqual({ id: 'pick', type: 'service', label: 'Pick' });
    expect((out.groups as Json[])[1]).toEqual({ id: 'bench', label: 'Bench' });
    expect((out.relationships as Json[]).map((r) => r.id)).toEqual(['web-pick', 'inner', 'out', 'pick-db']);
    expect((out.relationships as Json[])[0]).toMatchObject({ label: 'Sends orders' });
    expect((out.notes as Json[]).map((n) => n.id)).toEqual(['n']);
  });

  it('turns a boundary into one element with what it held inside it, dropping nothing', () => {
    const out = amend([{ op: 'moveInside', owner: 'fulfil' }]);
    const nodes = out.nodes as Json[];
    expect(nodes.map((n) => n.id)).toEqual(['web', 'fulfil', 'post']);
    expect(nodes[1]).toMatchObject({ type: 'service', label: 'Fulfilment', group: 'store' });
    const inside = nodes[1]!.inside as Record<string, Json[]>;
    expect(inside.nodes).toEqual([{ id: 'pick', type: 'service', label: 'Picking' }, { id: 'pack', type: 'service', label: 'Packing', group: 'bench' }]);
    expect(inside.groups).toEqual([{ id: 'bench', label: 'Bench' }]);
    expect(inside.relationships!.map((r) => r.id)).toEqual(['inner']);
    expect(inside.flows!.map((f) => f.id)).toEqual(['floor']);
    expect(inside.notes!.map((n) => n.id)).toEqual(['n']);
    expect((out.groups as Json[]).map((g) => g.id)).toEqual(['store']);
    expect(out.relationships).toEqual([{ id: 'web-pick', from: 'web', to: 'fulfil', label: 'Orders' }, { id: 'out', from: 'fulfil', to: 'post' }]);
    expect((out.flows as Json[]).map((f) => f.id)).toEqual(['all']);
  });

  it('keeps what a boundary was declared to be on the element that stands for it', () => {
    const declared = { 'Security zone': 'CDE' };
    const out = amend([{ op: 'update', id: 'fulfil', set: { classifications: declared } }, { op: 'moveInside', owner: 'fulfil' }]);
    expect((out.nodes as Json[]).find((n) => n.id === 'fulfil')).toMatchObject({ type: 'service', classifications: declared });
  });

  it('reaches into an inside view, and adds to one', () => {
    const inside = amendRequest(amend([{ op: 'moveInside', owner: 'fulfil' }]), { requestId: 'three', title: 'Store', amend: 'two', ops: [
      { op: 'update', id: 'pack', set: { label: 'Pack' } },
      { op: 'add', view: { inside: ['fulfil'] }, nodes: [{ id: 'scale', type: 'service', label: 'Scale' }] },
    ] });
    const room = (inside.nodes as Json[]).find((n) => n.id === 'fulfil')!.inside as Record<string, Json[]>;
    expect(room.nodes!.map((n) => n.label)).toEqual(['Picking', 'Pack', 'Scale']);
  });

  it('refuses what it cannot do, naming every op at once', () => {
    expect(() => amend([{ op: 'update', id: 'nope', set: {} }, { op: 'arrange' }, { op: 'remove', ids: [] }])).toThrow(/3 problems/);
    expect(() => amend([{ op: 'moveInside', owner: 'web', ids: ['pack'] }])).toThrow(/boundary "bench"/);
    expect(() => amend([{ op: 'moveInside', owner: 'web' }])).toThrow(/ids/);
    expect(() => amend([{ op: 'update', id: 'web', set: { id: 'shop' } }])).toThrow(/id/);
  });
});
