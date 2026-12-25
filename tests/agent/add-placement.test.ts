import { describe, expect, it } from 'vitest';
import { readingDirectionOf } from '../../src/agent/arrange';
import { compose } from '../../src/agent/compile';
import { runJob } from '../../src/agent/jobs';
import { disturbedBy, FAR_ADDED, updateMetrics } from '../../src/agent/metrics';
import { applyUpdate } from '../../src/agent/patch';
import { lineOf } from '../../src/agent/place';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import type { DraftDocument, DraftNode } from '../../src/document/types';
import { deserializeDocument } from '../../src/export/project';

/**
 * Where an edit puts what it adds. It never moves what was there, so the whole of how an added
 * shape reads is where it is set down: beside the shape it belongs with, on that shape's line, and
 * the way the view already reads. And when there was nowhere good, the receipt has to say so.
 */

const build = (raw: Record<string, unknown>): DraftDocument => {
  const parsed = deserializeDocument(compose({ requestId: 'a', title: 'T', ...raw }, 'd_addplace0001').text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
};
const n = (id: string, type: string, label: string, extra: Record<string, unknown> = {}) => ({ id, type, label, ...extra });
const r = (id: string, from: string, to: string, label?: string) => ({ id, from, to, ...(label ? { label } : {}) });
const of = (doc: DraftDocument, id: string) => doc.nodes.find((node) => node.id === id) as DraftNode;
const gap = (a: DraftNode, b: DraftNode) =>
  Math.hypot(Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width)), Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height)));

const row = () =>
  build({
    nodes: [n('web', 'service', 'Storefront'), n('api', 'service', 'Orders'), n('ship', 'service', 'Shipping'), n('db', 'database', 'Orders DB')],
    relationships: [r('a', 'web', 'api', 'Places order'), r('b', 'api', 'ship', 'Books delivery'), r('c', 'ship', 'db', 'Saves')],
  });

describe('where an add puts new shapes', () => {
  it('sets each new shape beside the shape it connects to, not all of them beside one', () => {
    const base = row();
    const { file } = applyUpdate(base, [], [{
      op: 'add',
      nodes: [n('cache', 'cache', 'Sessions'), n('mail', 'external-system', 'Email provider')],
      relationships: [r('x', 'web', 'cache'), r('y', 'ship', 'mail', 'Sends')],
    }], undefined);
    // Each is nearer its own shape than the other's, and near in itself.
    expect(gap(of(file, 'cache'), of(file, 'web'))).toBeLessThan(gap(of(file, 'cache'), of(file, 'ship')));
    expect(gap(of(file, 'mail'), of(file, 'ship'))).toBeLessThan(gap(of(file, 'mail'), of(file, 'web')));
    expect(gap(of(file, 'cache'), of(file, 'web'))).toBeLessThan(FAR_ADDED);
    expect(gap(of(file, 'mail'), of(file, 'ship'))).toBeLessThan(FAR_ADDED);
    // Nothing that was there moved.
    for (const node of base.nodes) expect([of(file, node.id).x, of(file, node.id).y]).toEqual([node.x, node.y]);
  });

  it('puts another target on the end of the row its host\'s targets stand in, level with them', () => {
    const base = build({
      layout: { direction: 'down' },
      nodes: [n('hub', 'service', 'Notifications'), n('email', 'external-system', 'Email'), n('sms', 'external-system', 'SMS')],
      relationships: [r('a', 'hub', 'email', 'Sends email'), r('b', 'hub', 'sms', 'Sends text')],
    });
    expect(readingDirectionOf(base)).toBe('down');
    // The request names no direction: the view's own is read, where `right` used to be assumed and
    // the new target went to the hub's side, across the flow.
    const { file } = applyUpdate(base, [], [{ op: 'add', nodes: [n('push', 'external-system', 'Push')], relationships: [r('c', 'hub', 'push', 'Sends push')] }], undefined);
    const [email, sms, push] = ['email', 'sms', 'push'].map((id) => of(file, id)) as [DraftNode, DraftNode, DraftNode];
    expect(lineOf(push).y).toBe(lineOf(email).y);
    expect(push.x >= Math.max(email.x + email.width, sms.x + sms.width) || push.x + push.width <= Math.min(email.x, sms.x)).toBe(true);
    expect(updateMetrics(base, file, 'down')).toEqual({ farAdded: [], longConnectors: [], backward: [], offPath: [] });
  });

  it.each([['down', 'database'], ['right', 'external-system']] as const)('stands a new shape level with the row it joins, reading %s', (direction, kind) => {
    const services = ['orders', 'payments', 'shipping'];
    const base = build({
      layout: { direction },
      nodes: [n('web', 'service', 'Storefront'), ...services.map((id) => n(id, 'service', id)), n('orders-end', kind, 'Orders end'), n('payments-end', kind, 'Payments end')],
      relationships: [...services.map((id) => r(`web-${id}`, 'web', id, 'Calls')), r('o', 'orders', 'orders-end', 'Reads and writes'), r('p', 'payments', 'payments-end', 'Reads and writes')],
    });
    // Shorter words than the row's own, so its own gap is not the one the row was given.
    const { file } = applyUpdate(base, [], [{ op: 'add', nodes: [n('shipping-end', kind, 'Shipping end')], relationships: [r('s', 'shipping', 'shipping-end', 'Saves')] }], undefined);
    const [shipping, added, beside] = ['shipping', 'shipping-end', 'payments-end'].map((id) => lineOf(of(file, id))) as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
    const [along, across] = direction === 'down' ? (['y', 'x'] as const) : (['x', 'y'] as const);
    expect(Math.abs(added[along] - beside[along])).toBeLessThan(1);
    // Straight ahead of what it connects to all the same.
    expect(Math.abs(added[across] - shipping[across])).toBeLessThan(1);
  });

  it('keeps the room its words need, whatever stands level with it at the other end of the view', () => {
    const base = row();
    const add = (view: DraftDocument) => of(applyUpdate(view, [], [{ op: 'add', nodes: [n('mail', 'service', 'Mailer')], relationships: [r('x', 'db', 'mail', 'Publishes order placed event')] }], undefined).file, 'mail');
    const alone = add(base);
    const far = createNode({ id: 'far', type: 'service', text: 'Something else', x: alone.x - 20, y: 4000 });
    expect(add({ ...base, nodes: [...base.nodes, far] })).toMatchObject({ x: alone.x, y: alone.y });
  });

  it('sets a new caller upstream of what it calls', () => {
    const base = row();
    const { file } = applyUpdate(base, [], [{ op: 'add', nodes: [n('admin', 'person', 'Admin')], relationships: [r('x', 'admin', 'ship', 'Tracks')] }], undefined);
    expect(lineOf(of(file, 'admin')).x).toBeLessThan(lineOf(of(file, 'ship')).x);
    expect(updateMetrics(base, file, 'right').backward).toEqual([]);
  });
});

describe('what an update\'s receipt says of where things landed', () => {
  const update = (file: DraftDocument, ops: unknown[]) => {
    const result = runJob({ kind: 'update', file, path: [], ops, layout: undefined }, Number.POSITIVE_INFINITY);
    if (result.kind !== 'update') throw new Error('expected an update');
    return result;
  };

  it('says nothing more of an add that landed well', () => {
    const result = update(row(), [{ op: 'add', nodes: [n('mail', 'external-system', 'Email provider')], relationships: [r('y', 'ship', 'mail', 'Sends')] }]);
    expect(result.quality.warnings.filter((issue) => ['far-added', 'long-connector', 'backward', 'off-path', 'disturbed'].includes(issue.kind))).toEqual([]);
    expect(result.suggestedOp).toBeUndefined();
  });

  const step = [
    { op: 'add', nodes: [n('gw', 'api-gateway', 'Gateway')], relationships: [r('x', 'web', 'gw', 'Calls'), r('y', 'gw', 'api', 'Routes')] },
    { op: 'remove', ids: ['a'] },
  ];

  it('warns, with the arrange that fixes it, when a step is put into a path and nothing may move for it', () => {
    // A gateway between two shapes that stand a caption apart, with room not to be made: it goes beside.
    const base = row();
    const result = runJob({ kind: 'update', file: base, path: [], ops: step, layout: { makeRoom: false } }, Number.POSITIVE_INFINITY);
    if (result.kind !== 'update') throw new Error('expected an update');
    const warning = result.quality.warnings.find((issue) => issue.kind === 'off-path');
    expect(warning?.ids).toEqual(['gw']);
    expect(warning?.message).toContain('"Gateway"');
    // The change is readable, so it is not refused: it goes in, with what would set it right.
    expect(result.problems).toEqual([]);
    expect(result.suggestedOp).toMatchObject({ op: 'arrange' });
    expect(result.madeRoom).toBeUndefined();
    for (const node of base.nodes) expect([of(result.file, node.id).x, of(result.file, node.id).y]).toEqual([node.x, node.y]);
  });
});

describe('making room for a step put into a path', () => {
  const step = [
    { op: 'add', nodes: [n('gw', 'api-gateway', 'Gateway')], relationships: [r('x', 'web', 'gw', 'Calls'), r('y', 'gw', 'api', 'Routes')] },
    { op: 'remove', ids: ['a'] },
  ];
  const update = (file: DraftDocument, ops: unknown[], layout?: unknown) => {
    const result = runJob({ kind: 'update', file, path: [], ops, layout }, Number.POSITIVE_INFINITY);
    if (result.kind !== 'update') throw new Error('expected an update');
    return result;
  };

  it('slides what is past the gap along the reading direction and sets the step in it, on the line', () => {
    const base = row();
    const result = update(base, step);
    const [web, gw, api] = ['web', 'gw', 'api'].map((id) => of(result.file, id)) as [DraftNode, DraftNode, DraftNode];
    // Between the two, on their line: the path reads straight through it.
    expect(gw.x).toBeGreaterThanOrEqual(web.x + web.width);
    expect(gw.x + gw.width).toBeLessThanOrEqual(api.x);
    // (A glyph's line and a card's meet within a pixel: a glyph's band is not a whole number deep.)
    expect(Math.abs(lineOf(gw).y - lineOf(web).y)).toBeLessThan(1);
    // Nothing before the gap moved; everything past it slid by one distance, and kept its level.
    expect([web.x, web.y]).toEqual([of(base, 'web').x, of(base, 'web').y]);
    const delta = api.x - of(base, 'api').x;
    expect(delta).toBeGreaterThan(0);
    for (const id of ['api', 'ship', 'db']) expect([of(result.file, id).x - of(base, id).x, of(result.file, id).y]).toEqual([delta, of(base, id).y]);
    // Said, since an add otherwise moves nothing, and nothing left to warn of.
    expect(result.madeRoom).toEqual([{ axis: 'x', delta, moved: ['api', 'ship', 'db'] }]);
    expect(result.quality.warnings.filter((issue) => issue.kind === 'off-path')).toEqual([]);
    expect(result.suggestedOp).toBeUndefined();
  });

  it('hangs what the step calls beside it, off the line', () => {
    const result = update(row(), [
      { op: 'add', nodes: [n('gw', 'api-gateway', 'Gateway'), n('auth', 'service', 'Auth')], relationships: [r('x', 'web', 'gw', 'Calls'), r('y', 'gw', 'api', 'Routes'), r('z', 'gw', 'auth', 'Checks token')] },
      { op: 'remove', ids: ['a'] },
    ]);
    const [gw, auth, api] = ['gw', 'auth', 'api'].map((id) => of(result.file, id)) as [DraftNode, DraftNode, DraftNode];
    expect(Math.abs(lineOf(gw).y - lineOf(api).y)).toBeLessThan(1);
    expect(auth.y).toBeGreaterThanOrEqual(gw.y + gw.height);
    expect(auth.x + auth.width).toBeLessThanOrEqual(api.x);
  });

  it('stops at a position-locked shape, and says which', () => {
    const base = row();
    const locked = { ...base, nodes: base.nodes.map((node) => (node.id === 'ship' ? { ...node, held: true as const } : node)) };
    const result = update(locked, step);
    expect(result.madeRoom).toBeUndefined();
    for (const node of locked.nodes) expect([of(result.file, node.id).x, of(result.file, node.id).y]).toEqual([node.x, node.y]);
    expect(result.advisories.join('\n')).toContain('"Shipping" is position-locked');
  });

  it('names only the locked shapes in the way, not every locked shape in the view', () => {
    const base = row();
    const locked = { ...base, nodes: base.nodes.map((node) => (node.id === 'ship' || node.id === 'web' ? { ...node, held: true as const } : node)) };
    const result = update(locked, step);
    expect(result.madeRoom).toBeUndefined();
    const said = result.advisories.find((line) => line.startsWith('No room was made'));
    expect(said).toContain('"Shipping" is position-locked');
    expect(said).not.toContain('"Storefront",');
  });

  it('makes none for what is read from a source, which never moves what is drawn', () => {
    const base = row();
    const result = runJob({ kind: 'update', file: base, path: [], ops: step, layout: undefined, projected: true }, Number.POSITIVE_INFINITY);
    if (result.kind !== 'update') throw new Error('expected an update');
    expect(result.madeRoom).toBeUndefined();
    expect(of(result.file, 'api').x).toBe(of(base, 'api').x);
  });
});

describe('the lines that were already there', () => {
  it('counts a connector an edit sent round or across another, and not one that already was', () => {
    const quiet = { crossings: 0, crossed: [], detours: [], throughBoundaries: [], crossedBoundaries: [], farNotes: [], bundled: 0, length: 0, fill: 1, unresolved: [], crowded: [] };
    const was = new Set(['a', 'b', 'c']);
    expect(disturbedBy(quiet, { ...quiet, detours: ['a'], crossed: [['b', 'c'], ['a', 'new']] }, was).sort()).toEqual(['a', 'b', 'c']);
    // Already the long way round, already crossing: not this edit's doing. Nor is a new connector's own crossing.
    expect(disturbedBy({ ...quiet, detours: ['a'], crossed: [['c', 'b']] }, { ...quiet, detours: ['a'], crossed: [['b', 'c'], ['a', 'new']] }, was)).toEqual([]);
  });
});

describe('the measures of an edit', () => {
  const service = (id: string, x: number, y = 0) => createNode({ id, type: 'service', text: id, x, y });
  const edge = (id: string, source: string, target: string) => createEdge({ id, source, target, semantic: 'calls', kind: 'sync' });
  const view = (nodes: DraftNode[], edges: ReturnType<typeof edge>[]) => ({ ...createDocument(), nodes, edges });
  const before = view([service('a', 0), service('b', 400)], [edge('ab', 'a', 'b')]);

  it('counts a new shape far from everything it connects to, and the long line back to it', () => {
    const after = view([...before.nodes, service('c', 400, 900)], [...before.edges, edge('bc', 'b', 'c')]);
    const change = updateMetrics(before, after, 'right');
    expect(change.farAdded).toEqual(['c']);
    expect(change.longConnectors).toEqual(['bc']);
  });

  it('counts a connector that points back against the reading direction, but only to a new shape', () => {
    const after = view([...before.nodes, service('c', -400)], [...before.edges, edge('bc', 'b', 'c'), edge('ba', 'b', 'a')]);
    // `ba` joins two shapes that were there: where they stand is not this edit's doing.
    expect(updateMetrics(before, after, 'right').backward).toEqual(['bc']);
  });

  it('counts a step added to a path that does not stand between its two ends', () => {
    const beside = view([...before.nodes, service('c', 200, 300)], [edge('ac', 'a', 'c'), edge('cb', 'c', 'b')]);
    expect(updateMetrics(before, beside, 'right').offPath).toEqual([]);
    const past = view([...before.nodes, service('c', 400, 300)], [edge('ac', 'a', 'c'), edge('cb', 'c', 'b')]);
    expect(updateMetrics(before, past, 'right').offPath).toEqual(['c']);
  });
});
