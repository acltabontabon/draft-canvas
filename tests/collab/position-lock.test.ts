import { describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../../src/document/factory';
import { moveNodes, updateNode } from '../../src/document/operations';
import type { DraftDocument, DraftNode } from '../../src/document/types';
import { diffFile } from '../../src/collab/diff';
import { HostCore } from '../../src/collab/hostCore';
import { Replica } from '../../src/collab/replica';
import { sanitizeChanges } from '../../src/collab/sanitize';
import { revertKeys, changeKeys } from '../../src/collab/selective';
import { keepHeldEverywhere } from '../../src/depth/held';
import { sharedContent } from './support';

const start = (): DraftDocument => ({
  ...createDocument('Shared'),
  nodes: [createNode({ id: 'n_api', type: 'service', text: 'API', x: 0, y: 0 }), createNode({ id: 'n_db', type: 'database', text: 'DB', x: 400, y: 0 })],
});
const nodeOf = (file: DraftDocument, id: string): DraftNode => file.nodes.find((node) => node.id === id)!;
const box = (file: DraftDocument, id: string) => {
  const { x, y, width, height } = nodeOf(file, id);
  return { x, y, width, height };
};
const locked = (file: DraftDocument, id: string): DraftDocument => ({ ...file, nodes: file.nodes.map((node) => (node.id === id ? { ...node, held: true } : node)) });
const wire = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const editor = (lastClientSeq = 0) => ({ role: 'editor' as const, lastClientSeq });

describe('a position lock in a shared session', () => {
  it('reaches every collaborator as one field, and unlocking does too', () => {
    const host = new HostCore(start());
    const guest = new Replica(start(), 0);
    const lock = host.commitLocal(locked(host.file, 'n_api'))!;
    expect(lock.changes).toEqual([{ kind: 'fields', target: 'node', id: 'n_api', set: { held: true } }]);
    const read = sanitizeChanges(wire(lock.changes), guest.confirmed, { fromOwner: true });
    expect(read.ok && guest.receiveCommit(lock.seq, read.changes)).toBe('applied');
    expect(nodeOf(guest.local, 'n_api').held).toBe(true);
    // A collaborator who can edit can unlock it: no owner-only rule.
    const unlock = guest.propose(diffFile(guest.local, { ...guest.local, nodes: guest.local.nodes.map(({ held: _held, ...node }) => node as DraftNode) }))!;
    const outcome = host.receivePatch('p', editor(), unlock.clientSeq, wire(unlock.changes));
    expect(outcome.commit).toBeDefined();
    expect('held' in nodeOf(host.file, 'n_api')).toBe(false);
  });

  it('drops a move that arrives after the owner locked the shape, and keeps what else the patch said', () => {
    const host = new HostCore(start());
    const guest = new Replica(start(), 0);
    // The collaborator drags and renames before the lock reaches them.
    const dragged = updateNode(moveNodes(guest.local, new Map([['n_api', { x: 300, y: 300 }]])), 'n_api', { text: 'Gateway' });
    const patch = guest.propose(diffFile(guest.local, dragged))!;
    expect(box(guest.local, 'n_api')).toMatchObject({ x: 300, y: 300 });
    // Meanwhile the owner locks it where it is.
    const lock = host.commitLocal(locked(host.file, 'n_api'))!;
    const outcome = host.receivePatch('p', editor(), patch.clientSeq, wire(patch.changes));
    expect(box(host.file, 'n_api')).toEqual(box(start(), 'n_api'));
    expect(nodeOf(host.file, 'n_api')).toMatchObject({ text: 'Gateway', held: true });
    // Everyone ends on the owner's file: the move is gone from the collaborator's copy too.
    for (const commit of [lock, outcome.commit!]) {
      const read = sanitizeChanges(wire(commit.changes), guest.confirmed, { fromOwner: true });
      expect(read.ok && guest.receiveCommit(commit.seq, read.changes, commit === lock ? undefined : patch.clientSeq)).toBe('applied');
    }
    expect(guest.pending).toHaveLength(0);
    expect(sharedContent(guest.local)).toEqual(sharedContent(host.file));
    expect(box(guest.local, 'n_api')).toEqual(box(start(), 'n_api'));
  });

  it('keeps a move the owner accepted before the lock: nothing is rolled back', () => {
    const host = new HostCore(start());
    const guest = new Replica(start(), 0);
    const patch = guest.propose(diffFile(guest.local, moveNodes(guest.local, new Map([['n_api', { x: 300, y: 300 }]]))))!;
    host.receivePatch('p', editor(), patch.clientSeq, wire(patch.changes));
    host.commitLocal(locked(host.file, 'n_api'));
    expect(nodeOf(host.file, 'n_api')).toMatchObject({ x: 300, y: 300, held: true });
  });

  it('answers a move that changed nothing with an acknowledgement, never a refusal of the patch', () => {
    const host = new HostCore(locked(start(), 'n_api'));
    const outcome = host.receivePatch('p', editor(), 1, [{ kind: 'fields', target: 'node', id: 'n_api', set: { x: 300, y: 300, width: 400, height: 200 } }]);
    expect(outcome.ack?.rejected).toBeUndefined();
    expect(box(host.file, 'n_api')).toEqual(box(start(), 'n_api'));
    // A replay of the same patch is the same nothing.
    host.receivePatch('p', editor(0), 1, [{ kind: 'fields', target: 'node', id: 'n_api', set: { x: 300, y: 300 } }]);
    expect(box(host.file, 'n_api')).toEqual(box(start(), 'n_api'));
  });

  it('takes an unlock and a move sent together, as an unlock then a move would be', () => {
    const host = new HostCore(locked(start(), 'n_api'));
    host.receivePatch('p', editor(), 1, [{ kind: 'fields', target: 'node', id: 'n_api', set: { x: 300, y: 120 }, unset: ['held'] }]);
    expect(nodeOf(host.file, 'n_api')).toMatchObject({ x: 300, y: 120 });
    expect('held' in nodeOf(host.file, 'n_api')).toBe(false);
  });

  it('keeps the box of a locked shape sent whole, and leaves free shapes and the other shape’s moves alone', () => {
    const file = locked(start(), 'n_api');
    const whole = { ...nodeOf(file, 'n_api'), x: 900, y: 900, width: 300, text: 'Whole' };
    const read = sanitizeChanges([{ kind: 'node', id: 'n_api', room: '', value: wire(whole) }, { kind: 'fields', target: 'node', id: 'n_db', set: { x: 640 } }], file);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.changes[0]).toMatchObject({ value: { ...box(file, 'n_api'), text: 'Whole', held: true } });
    expect(read.changes[1]).toMatchObject({ set: { x: 640 } });
  });

  it('is not read into the owner’s own word: what the owner commits is taken as it is', () => {
    const file = locked(start(), 'n_api');
    const moved = [{ kind: 'fields', target: 'node', id: 'n_api', set: { x: 77 } }];
    for (const options of [{ fromOwner: true }, { own: true }]) {
      const read = sanitizeChanges(moved, file, options);
      expect(read.ok && read.changes).toEqual(moved);
    }
  });

  it('does not take a move back through a lock set since, when a step is undone while sharing', () => {
    const before = start();
    const after = moveNodes(updateNode(before, 'n_db', { text: 'Orders DB' }), new Map([['n_api', { x: 300, y: 300 }]]));
    // Somebody locked the moved shape since.
    const current = locked(after, 'n_api');
    const step = revertKeys(current, after, before, changeKeys(before, after));
    const kept = keepHeldEverywhere(current, step.file);
    // The move stays; the rename made in the same step is still taken back.
    expect(box(kept, 'n_api')).toMatchObject({ x: 300, y: 300 });
    expect(nodeOf(kept, 'n_db').text).toBe('DB');
  });
});
