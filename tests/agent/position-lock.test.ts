import { describe, expect, it } from 'vitest';
import { compose } from '../../src/agent/compile';
import { AgentError } from '../../src/agent/errors';
import { applyUpdate } from '../../src/agent/patch';
import { viewOf } from '../../src/depth/tree';
import { deserializeDocument } from '../../src/export/project';
import type { DraftDocument } from '../../src/document/types';

function build(raw: Record<string, unknown>): DraftDocument {
  const parsed = deserializeDocument(compose({ title: 'T', ...raw }, 'd_locktest0000').text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
}

const base = () =>
  build({
    groups: [{ id: 'sys', label: 'Orders', kind: 'system' }],
    nodes: [
      { id: 'api', type: 'service', label: 'Orders API', group: 'sys' },
      { id: 'db', type: 'database', label: 'Orders DB', group: 'sys' },
      { id: 'user', type: 'person', label: 'Customer' },
    ],
    relationships: [
      { id: 'u', from: 'user', to: 'api', label: 'Places orders' },
      { id: 'd', from: 'api', to: 'db' },
    ],
  });

const locked = (file: DraftDocument, ...ids: string[]): DraftDocument => ({ ...file, nodes: file.nodes.map((n) => (ids.includes(n.id) ? { ...n, held: true } : n)) });
const box = (file: DraftDocument, id: string) => {
  const node = file.nodes.find((n) => n.id === id)!;
  return { x: node.x, y: node.y, width: node.width, height: node.height };
};
const refusal = (run: () => unknown): AgentError => {
  try {
    run();
  } catch (error) {
    if (error instanceof AgentError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
};

describe('update_diagram and a position the person locked', () => {
  it('renames and restyles a locked shape without growing or moving it', () => {
    const file = locked(base(), 'api');
    const name = 'Orders and Fulfilment Gateway Service for Every Storefront Region';
    const result = applyUpdate(file, [], [{ op: 'update', id: 'api', set: { label: name, technology: 'Spring Boot' } }], undefined);
    const api = result.file.nodes.find((n) => n.id === 'api')!;
    expect(api).toMatchObject({ text: name, technology: 'Spring Boot', held: true });
    expect(box(result.file, 'api')).toEqual(box(file, 'api'));
    // The same rename does grow a free shape, so it is the lock that kept the box.
    const free = applyUpdate(base(), [], [{ op: 'update', id: 'api', set: { label: name } }], undefined);
    expect(box(free.file, 'api')).not.toEqual(box(file, 'api'));
  });

  it('refuses to place a locked shape, and names the way out', () => {
    const file = locked(base(), 'user');
    const error = refusal(() => applyUpdate(file, [], [{ op: 'update', id: 'user', set: { place: { x: 900, y: 900 } } }], undefined));
    expect(error.code).toBe('LAYOUT_CONSTRAINED');
    expect(error.message).toMatch(/"user" is position-locked by the person/);
    expect(error.message).toMatch(/Unlock position/);
    // A free shape is placed as asked.
    const placed = applyUpdate(base(), [], [{ op: 'update', id: 'user', set: { place: { x: 900, y: 900 } } }], undefined);
    expect(box(placed.file, 'user')).toMatchObject({ x: 900, y: 900 });
  });

  it('adds beside a locked shape and connects to it without disturbing it', () => {
    const file = locked(base(), 'api', 'sys');
    const result = applyUpdate(file, [], [{ op: 'add', nodes: [{ id: 'cache', type: 'database', label: 'Cache' }], relationships: [{ id: 'c', from: 'api', to: 'cache' }] }], undefined);
    expect(result.file.nodes.some((n) => n.id === 'cache')).toBe(true);
    expect(result.file.edges.some((e) => e.id === 'c')).toBe(true);
    for (const id of ['api', 'sys']) expect(box(result.file, id)).toEqual(box(file, id));
    // The new shape is free.
    expect('held' in result.file.nodes.find((n) => n.id === 'cache')!).toBe(false);
  });

  it('keeps a locked boundary’s frame when members are added to it, and says why they do not fit', () => {
    const file = locked(base(), 'sys');
    const nodes = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id: `worker-${id}`, type: 'service', label: `Fulfilment Worker ${id.toUpperCase()}`, group: 'sys' }));
    const free = applyUpdate(base(), [], [{ op: 'add', nodes }], undefined);
    // Unlocked, the boundary grows to hold them: that is what the lock has to stop.
    expect(box(free.file, 'sys')).not.toEqual(box(base(), 'sys'));
    expect(free.quality.errors).toEqual([]);
    const result = applyUpdate(file, [], [{ op: 'add', nodes }], undefined);
    expect(box(result.file, 'sys')).toEqual(box(file, 'sys'));
    // Reported, never applied quietly: the problem is named, and so is the lock behind it.
    expect(result.quality.errors.some((issue) => issue.kind === 'outside-group')).toBe(true);
    expect(result.advisories.join('\n')).toMatch(/"sys" is position-locked by the person and did not grow to hold what this change put inside it/);
  });

  it('does not move a locked shape into or out of a view', () => {
    const start = build({ nodes: [{ id: 'api', type: 'service', label: 'Orders API' }, { id: 'worker', type: 'service', label: 'Worker' }, { id: 'db', type: 'database', label: 'Orders DB' }] });
    const move = [{ op: 'moveInside', owner: 'api', ids: ['worker'] }];
    const error = refusal(() => applyUpdate(locked(start, 'worker'), [], move, undefined));
    expect(error.code).toBe('LAYOUT_CONSTRAINED');
    expect(error.message).toMatch(/"worker" is position-locked by the person and stays in this view/);
    // Free, the same request moves it inside.
    const moved = applyUpdate(start, [], move, undefined);
    expect(viewOf(moved.file, ['api'])?.nodes.some((n) => n.id === 'worker')).toBe(true);
  });

  it('removes a locked shape when asked: a lock is not deletion protection', () => {
    const file = locked(base(), 'user');
    const result = applyUpdate(file, [], [{ op: 'remove', ids: ['user'] }], undefined);
    expect(result.file.nodes.some((n) => n.id === 'user')).toBe(false);
  });
});
