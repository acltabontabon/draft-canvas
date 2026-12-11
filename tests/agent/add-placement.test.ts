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

  it('warns, with the arrange that fixes it, when a step is put into a path that has no room for it', () => {
    // A gateway between two shapes that stand a caption apart: nothing moves aside, so it goes beside.
    const result = update(row(), [
      { op: 'add', nodes: [n('gw', 'api-gateway', 'Gateway')], relationships: [r('x', 'web', 'gw', 'Calls'), r('y', 'gw', 'api', 'Routes')] },
      { op: 'remove', ids: ['a'] },
    ]);
    const warning = result.quality.warnings.find((issue) => issue.kind === 'off-path');
    expect(warning?.ids).toEqual(['gw']);
    expect(warning?.message).toContain('"Gateway"');
    // The change is readable, so it is not refused: it goes in, with what would set it right.
    expect(result.problems).toEqual([]);
    expect(result.suggestedOp).toMatchObject({ op: 'arrange' });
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
