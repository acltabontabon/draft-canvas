/** What an update says it did, and what it refuses, against a diagram small enough to read. */
import { describe, expect, it } from 'vitest';
import { applyUpdate } from '../../src/agent/patch';
import { runJob } from '../../src/agent/jobs';
import { junctionAdvice } from '../../src/agent/advice';
import { prepareProposal } from '../../src/agent/proposal';
import { compose } from '../../src/agent/compile';
import { deserializeDocument } from '../../src/export/project';
import type { DraftDocument } from '../../src/document/types';

const file: DraftDocument = (() => {
  const parsed = deserializeDocument(compose({
    title: 'Store',
    groups: [{ id: 'sys', label: 'Store platform', kind: 'system' }],
    nodes: [
      { id: 'user', type: 'person', label: 'Shopper' }, { id: 'web', type: 'web-app', label: 'Storefront', group: 'sys' }, { id: 'api', type: 'service', label: 'Orders API', group: 'sys' },
      { id: 'db', type: 'database', label: 'Orders DB', group: 'sys' }, { id: 'pay', type: 'external-system', label: 'Payment provider' },
    ],
    relationships: [{ id: 'r1', from: 'user', to: 'web', label: 'Shops' }, { id: 'r2', from: 'web', to: 'api', label: 'Places order' }, { id: 'r3', from: 'api', to: 'db' }, { id: 'r4', from: 'api', to: 'pay', label: 'Charges card' }],
    flows: [{ id: 'checkout', title: 'Checkout', steps: ['r1', { relationship: 'r2', caption: 'Submits cart' }, 'r4'] }],
  }, 'd_honesty00001').text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
})();
const update = (ops: unknown[], on = file) => {
  const result = runJob({ kind: 'update', file: on, path: [], ops, layout: undefined }, Infinity);
  if (result.kind !== 'update') throw new Error('not an update');
  return result;
};
const replaceDb = [{ op: 'remove', ids: ['db'] }, { op: 'add', nodes: [{ id: 'db', type: 'document-database', label: 'Orders store', group: 'sys' }], relationships: [{ id: 'r3', from: 'api', to: 'db' }] }];

describe('removing', () => {
  it('frees an id for the same request to use again, for an edit and a proposal alike', () => {
    const after = update(replaceDb).file;
    expect(after.nodes.find((n) => n.id === 'db')?.text).toBe('Orders store');
    expect(after.edges.filter((e) => e.id === 'r3')).toHaveLength(1);
    // Under review it reads as the shape changing, which is what the person will see on the canvas.
    expect(prepareProposal(file, [], replaceDb, undefined, undefined).counts).toMatchObject({ added: 0, updated: 1, removed: 0 });
  });

  it('still refuses an id that something else has', () => {
    expect(() => update([{ op: 'remove', ids: ['db'] }, { op: 'add', nodes: [{ id: 'api', type: 'service', label: 'Again' }] }])).toThrow(/api/);
  });

  it('says which steps a flow lost, unless the request tells it again', () => {
    expect(update([{ op: 'remove', ids: ['r2'] }]).advisories.join()).toContain('Flow "checkout" lost step 2 ("Submits cart")');
    expect(update([{ op: 'remove', ids: ['r2'] }, { op: 'update', id: 'checkout', set: { steps: ['r1', 'r4'] } }]).advisories.join()).not.toContain('lost step');
  });

  it('takes a boundary with everything named in it, and something an earlier op took already', () => {
    expect(update([{ op: 'remove', ids: ['web', 'api', 'db', 'sys'] }]).file.nodes.map((n) => n.id).sort()).toEqual(['pay', 'user']);
    expect(() => update([{ op: 'remove', ids: ['web', 'sys'] }])).toThrow(/still holds 2/);
    expect(update([{ op: 'remove', ids: ['pay'] }, { op: 'remove', ids: ['r4'] }]).file.edges.map((e) => e.id)).toEqual(['r1', 'r2', 'r3']);
    expect(() => update([{ op: 'remove', ids: ['pay'] }, { op: 'update', id: 'r4', set: { label: 'x' } }])).toThrow(/went with what ops\/0 removed/);
  });
});

it('sets a shape taken out of a boundary down clear of it', () => {
  const result = update([{ op: 'update', id: 'db', set: { group: null } }]);
  expect(result.problems).toEqual([]);
  const db = result.file.nodes.find((n) => n.id === 'db')!;
  const sys = result.file.nodes.find((n) => n.id === 'sys')!;
  expect(db.parentId).toBeUndefined();
  expect(db.x >= sys.x + sys.width || db.x + db.width <= sys.x || db.y >= sys.y + sys.height || db.y + db.height <= sys.y).toBe(true);
});

it('says an arrange that moved nothing changed nothing', () => {
  const once = update([{ op: 'arrange' }]).file;
  const twice = update([{ op: 'arrange' }], once);
  expect(twice.unchanged).toBe(true);
  expect(twice.counts.arranged).toBe(0);
});

it('names the lock, and suggests no arrange, when a locked shape is too small for its words', () => {
  const locked = { ...file, nodes: file.nodes.map((n) => (n.id === 'api' ? { ...n, held: true as const } : n)) };
  const result = update([{ op: 'update', id: 'api', set: { label: 'Orders and Fulfilment Coordination Service API', description: 'Validates carts, takes payment and creates orders for the whole platform.' } }], locked);
  expect(result.problems.join()).toContain('position-locked');
  expect(result.suggestedOp).toBeUndefined();
  expect(result.noArrange).toBe(true);
});

it('takes an open point about a boundary, and a free note put on a relationship', () => {
  expect(applyUpdate(file, [], [{ op: 'add', openPoints: [{ kind: 'tentative', about: 'sys', context: 'Which region?' }] }], undefined).file.openPoints).toHaveLength(1);
  const noted = update([{ op: 'add', notes: [{ id: 'fn', text: 'Once only' }] }]).file;
  const after = update([{ op: 'update', id: 'fn', set: { about: 'r4' } }], noted).file;
  expect(after.edges.find((e) => e.id === 'r4')?.attachments?.map((a) => a.id)).toEqual(['fn']);
});

it('keeps what a connector says when it offers junctions for it', () => {
  const edge = { id: 'far', from: 'a', to: 'b', label: 'Tells', semantic: 'publishes' as const, condition: 'if paid' };
  const [advice] = junctionAdvice({ relationships: [edge], flows: [] }, { detours: ['far'], crossed: [] });
  expect(advice).toContain('"semantic":"publishes"');
  expect(advice).toContain('"condition":"if paid"');
  expect(junctionAdvice({ relationships: [{ ...edge, response: true }], flows: [] }, { detours: ['far'], crossed: [] })).toEqual([]);
});
