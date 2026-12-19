import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { appearanceIndex, appearancesOf, drawAgain, keepNameHere, readingOf, separate, settleSame, applyEverywhere } from '../../src/appearances/groups';
import { applyChanges } from '../../src/collab/apply';
import { diffFile } from '../../src/collab/diff';
import { HostCore } from '../../src/collab/hostCore';
import { Replica } from '../../src/collab/replica';
import { sanitizeChanges } from '../../src/collab/sanitize';
import { changeKeys, revertKeys } from '../../src/collab/selective';
import { canCreateInside, embed, hasInside, roomsOf, viewOf, type DepthPath } from '../../src/depth/tree';
import { createDocument, createNode } from '../../src/document/factory';
import { addNodes, removeElements, updateNode } from '../../src/document/operations';
import type { DraftDocument, DraftNode, DraftNodeType } from '../../src/document/types';
import { parseDocument } from '../../src/document/validate';
import { isArchitecture } from '../../src/document/architectureShapes';
import { randomEdit, rngFrom, sharedContent, type Rng } from './support';

const shape = (id: string, type: DraftNodeType, text: string, extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type, x: 0, y: 0, text }), ...extra });
const room = (nodes: DraftNode[]): NonNullable<DraftNode['inside']> => ({ nodes, edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } });

/** An online store. With `drawn`, Orders is drawn three times: at the top, in Shop and in Billing. */
function store(drawn = true): DraftDocument {
  const same = drawn ? { same: 'orders' } : {};
  return addNodes(createDocument('Store'), [
    shape('orders', 'service', 'Orders', same),
    shape('shop', 'service', 'Shop', { x: 400, inside: room([shape('cart', 'component', 'Cart'), ...(drawn ? [shape('orders-shop', 'service', 'Orders', { same: 'orders', x: 300 })] : [])]) }),
    shape('billing', 'service', 'Billing', { x: 800, inside: room([shape('ledger', 'database', 'Ledger'), ...(drawn ? [shape('orders-billing', 'service', 'Orders', { same: 'orders', x: 300 })] : [])]) }),
    shape('shipping', 'service', 'Shipping', { x: 1200 }),
  ]);
}

const find = (file: DraftDocument, id: string): DraftNode | undefined => {
  for (const view of roomsOf(file)) {
    const node = view.graph.nodes.find((candidate) => candidate.id === id);
    if (node) return node;
  }
  return undefined;
};

const inRoom = (path: DepthPath, fn: (view: DraftDocument) => DraftDocument) => (file: DraftDocument) => embed(file, path, fn(viewOf(file, path)!));
const rename = (path: DepthPath, id: string, text: string) => inRoom(path, (view) => updateNode(view, id, { text, textOrigin: 'explicit' }));
const texts = (file: DraftDocument, same: string) => appearancesOf(file, same).map((member) => member.node.text);

type Guest = { id: string; ledger: { role: 'editor'; lastClientSeq: number }; replica: Replica; outbox: { clientSeq: number; changes: unknown }[] };

/**
 * An owner and two collaborators, with nothing delivered until a test says so. Every edit is made
 * the way the editor makes one: on the person's own copy, settled there (`settleSame`), and sent as
 * the difference. Everything crosses as JSON, as it does on the wire.
 */
function session(start: DraftDocument) {
  const host = new HostCore(start);
  const guest = (id: string): Guest => ({ id, ledger: { role: 'editor', lastClientSeq: 0 }, replica: new Replica(start, 0), outbox: [] });
  const guests = { a: guest('peer-a'), b: guest('peer-b') };
  const rejected: string[] = [];

  const broadcast = (commit: { seq: number; changes: unknown; origin: string; clientSeq?: number }) => {
    const wire = JSON.parse(JSON.stringify(commit)) as typeof commit;
    for (const each of Object.values(guests)) {
      const changes = sanitizeChanges(wire.changes, each.replica.confirmed);
      if (!changes.ok) throw new Error(changes.reason);
      expect(each.replica.receiveCommit(wire.seq, changes.changes, wire.origin === each.id ? wire.clientSeq : undefined)).toBe('applied');
    }
  };

  return {
    host,
    guests,
    rejected,
    /** One person's edit, on their own copy. Not sent yet. */
    act(who: 'a' | 'b', fn: (file: DraftDocument) => DraftDocument) {
      const one = guests[who];
      const before = one.replica.local;
      const settled = settleSame(before, fn(before)).file;
      const patch = one.replica.propose(diffFile(before, settled));
      expect(sharedContent(one.replica.local)).toEqual(sharedContent(settled));
      if (patch) one.outbox.push({ clientSeq: patch.clientSeq, changes: JSON.parse(JSON.stringify(patch.changes)) });
    },
    /** The owner's own edit: committed and sent at once. */
    own(fn: (file: DraftDocument) => DraftDocument) {
      const commit = host.commitLocal(settleSame(host.file, fn(host.file)).file);
      if (commit) broadcast(commit);
    },
    /** Everything this person has waiting reaches the owner, and the owner's answers reach everyone. */
    deliver(who: 'a' | 'b') {
      const one = guests[who];
      for (const patch of one.outbox.splice(0)) {
        const outcome = host.receivePatch(one.id, one.ledger, patch.clientSeq, patch.changes);
        if (outcome.ack?.rejected) rejected.push(outcome.ack.rejected);
        if (outcome.commit) broadcast(outcome.commit);
        else one.replica.acknowledge(outcome.ack!.clientSeq);
      }
    },
    /** Every copy is the owner's file, nothing was turned down, and the file opens with no repairs. */
    expectAgreed() {
      for (const each of Object.values(guests)) {
        expect(each.replica.pending).toHaveLength(0);
        expect(sharedContent(each.replica.confirmed)).toEqual(sharedContent(host.file));
        expect(sharedContent(each.replica.local)).toEqual(sharedContent(host.file));
      }
      expect(rejected).toEqual([]);
      const parsed = parseDocument(JSON.parse(JSON.stringify(host.file)));
      expect(parsed.ok && parsed.repairs).toEqual([]);
    },
  };
}

const ORDERS = [['a', 'b'], ['b', 'a']] as const;

describe('the same thing drawn again, in a shared session', () => {
  it('sends `same` and `ownName` as part of their shape, and they arrive as sent', () => {
    const base = store(false);
    const drawn = drawAgain(base, 'orders', ['shop'], { x: 300, y: 0 })!;
    const kept = embed(drawn.file, ['shop'], updateNode(viewOf(drawn.file, ['shop'])!, drawn.id, { ownName: true }));
    const wire = JSON.parse(JSON.stringify(diffFile(base, kept)));
    const result = sanitizeChanges(wire, base);
    if (!result.ok) throw new Error(result.reason);
    expect(result.changes).toEqual(wire);
    const received = applyChanges(base, result.changes);
    expect(sharedContent(received)).toEqual(sharedContent(kept));
    expect(find(received, 'orders')!.same).toBe('orders');
    expect(find(received, drawn.id)).toMatchObject({ same: 'orders', ownName: true });
    // What an undo of that edit takes back: the shape that founded the group, and the new drawing.
    expect(changeKeys(base, kept).filter((key) => key.startsWith('node:')).sort()).toEqual(['node:orders', `node:${drawn.id}`].sort());
  });

  it('refuses `same` on anything but a part, and one that is no usable id', () => {
    const base = store();
    const forged = JSON.parse(JSON.stringify(diffFile(base, addNodes(base, [shape('memo', 'note', 'Remember'), shape('pay', 'service', 'Payments', { same: 'pay' })])))) as Array<{ kind: string; id: string; value: Record<string, unknown> }>;
    Object.assign(forged.find((change) => change.id === 'memo')!.value, { same: 'orders', ownName: true });
    Object.assign(forged.find((change) => change.id === 'pay')!.value, { same: 'bad\u0000id', ownName: true });
    const result = sanitizeChanges(forged, base);
    if (!result.ok) throw new Error(result.reason);
    const received = applyChanges(base, result.changes);
    for (const id of ['memo', 'pay']) {
      expect('same' in find(received, id)!).toBe(false);
      expect('ownName' in find(received, id)!).toBe(false);
    }
    expect(appearancesOf(received, 'orders')).toHaveLength(3);
  });

  it('two people rename different drawings of one thing at once: one name, on every copy', () => {
    for (const [first, second] of ORDERS) {
      const s = session(store());
      s.act('a', rename([], 'orders', 'Ordering'));
      s.act('b', rename(['shop'], 'orders-shop', 'Order Service'));
      // Each sees their own name on all three before anything is confirmed.
      expect(texts(s.guests.a.replica.local, 'orders')).toEqual(['Ordering', 'Ordering', 'Ordering']);
      expect(texts(s.guests.b.replica.local, 'orders')).toEqual(['Order Service', 'Order Service', 'Order Service']);
      s.deliver(first);
      s.deliver(second);
      s.expectAgreed();
      // Each rename was written on all three drawings, so the one that reaches the owner last is the
      // name: the drawings never end up split between the two.
      const winner = second === 'a' ? 'Ordering' : 'Order Service';
      expect(texts(s.host.file, 'orders')).toEqual([winner, winner, winner]);
      expect(readingOf(appearancesOf(s.host.file, 'orders'))!.differs).toEqual([]);
    }
  });

  it('a rename and a new drawing at once: both land, and the new drawing’s old name is reported', () => {
    for (const [first, second] of ORDERS) {
      const s = session(store());
      let drawnId = '';
      s.act('a', rename([], 'orders', 'Ordering'));
      s.act('b', (file) => {
        const drawn = drawAgain(file, 'orders-shop', ['shipping'], { x: 0, y: 0 })!;
        drawnId = drawn.id;
        return drawn.file;
      });
      s.deliver(first);
      s.deliver(second);
      s.expectAgreed();
      const members = appearancesOf(s.host.file, 'orders');
      expect(members.map((member) => member.node.id).sort()).toEqual(['orders', 'orders-billing', 'orders-shop', drawnId].sort());
      // The newcomer was drawn while the thing still read "Orders", and nobody's copy rewrote it: a
      // change that arrives from somebody else is not settled again. It is one thing still, and
      // says where it disagrees until somebody settles it.
      expect(find(s.host.file, drawnId)!.text).toBe('Orders');
      for (const id of ['orders', 'orders-shop', 'orders-billing']) expect(find(s.host.file, id)!.text).toBe('Ordering');
      expect(readingOf(members)!.differs).toEqual(['text']);
      // A later, unrelated edit by anybody does not heal it behind their back either.
      s.act('a', inRoom([], (view) => updateNode(view, 'shipping', { x: 1300 })));
      s.deliver('a');
      s.expectAgreed();
      expect(readingOf(appearancesOf(s.host.file, 'orders'))!.differs).toEqual(['text']);
    }
  });

  it('a first second-drawing against a concurrent edit of the shape it was drawn from: both survive, and the tie holds', () => {
    // Drawing a shape again for the first time writes `same` on the shape itself. That is one field
    // of it; a rename or a drag by somebody else at the same moment is another.
    const others: Array<[string, (file: DraftDocument) => DraftDocument, Partial<DraftNode>]> = [
      ['a drag', inRoom([], (view) => updateNode(view, 'orders', { x: 120, y: 240 })), { x: 120, y: 240, text: 'Orders' }],
      ['a rename', rename([], 'orders', 'Ordering'), { x: 0, y: 0, text: 'Ordering' }],
    ];
    for (const [, other, kept] of others) {
      for (const [first, second] of ORDERS) {
        const s = session(store(false));
        let drawnId = '';
        s.act('a', other);
        s.act('b', (file) => {
          const drawn = drawAgain(file, 'orders', ['shop'], { x: 300, y: 0 })!;
          drawnId = drawn.id;
          return drawn.file;
        });
        s.deliver(first);
        s.deliver(second);
        s.expectAgreed();
        expect(find(s.host.file, 'orders')).toMatchObject({ same: 'orders', ...kept });
        expect(find(s.host.file, drawnId)).toMatchObject({ same: 'orders', text: 'Orders' });
        expect(appearancesOf(s.host.file, 'orders')).toHaveLength(2);
        expect(appearanceIndex(s.host.file).strays.size).toBe(0);
        // Drawn while the thing still read "Orders": after a rename that is a disagreement to report,
        // after a drag there is none.
        expect(readingOf(appearancesOf(s.host.file, 'orders'))!.differs).toEqual(kept.text === 'Ordering' ? ['text'] : []);
      }
    }
  });

  it('two people change different shared fields on different drawings at once: both, on every drawing', () => {
    for (const [first, second] of ORDERS) {
      const s = session(store());
      s.act('a', inRoom([], (view) => updateNode(view, 'orders', { technology: 'Kotlin' })));
      s.act('b', inRoom(['shop'], (view) => updateNode(view, 'orders-shop', { replicas: 3 })));
      s.deliver(first);
      s.deliver(second);
      s.expectAgreed();
      // Each edit was carried to all three drawings as the one field it changed, so neither is in
      // the other's way.
      for (const member of appearancesOf(s.host.file, 'orders')) expect(member.node).toMatchObject({ technology: 'Kotlin', replicas: 3 });
      expect(readingOf(appearancesOf(s.host.file, 'orders'))!.differs).toEqual([]);
    }
  });

  it('two people change different fields of the same shape at once: both survive', () => {
    // Field-level, not whole-shape: a change to a shape that is already there names only the fields
    // it changed (`collab/diff.ts`), and is laid over the shape as it is when it arrives.
    for (const [first, second] of ORDERS) {
      const s = session(store());
      s.act('a', inRoom(['billing'], (view) => updateNode(view, 'orders-billing', { x: 640, y: 80 })));
      s.act('b', inRoom(['billing'], (view) => updateNode(view, 'orders-billing', { accent: 'rose' })));
      s.deliver(first);
      s.deliver(second);
      s.expectAgreed();
      expect(find(s.host.file, 'orders-billing')).toMatchObject({ x: 640, y: 80, accent: 'rose' });

      // The same field is still the last writer's: that is one thing two people cannot both have.
      const u = session(store());
      u.act('a', inRoom(['billing'], (view) => updateNode(view, 'orders-billing', { x: 640 })));
      u.act('b', inRoom(['billing'], (view) => updateNode(view, 'orders-billing', { x: 900, y: 80 })));
      u.deliver(first);
      u.deliver(second);
      u.expectAgreed();
      expect(find(u.host.file, 'orders-billing')).toMatchObject({ x: second === 'a' ? 640 : 900, y: 80 });
    }
  });

  it('a rename while somebody moves another drawing of the thing: the name and the move both hold', () => {
    for (const [first, second] of ORDERS) {
      const s = session(store());
      s.act('a', inRoom(['billing'], (view) => updateNode(view, 'orders-billing', { x: 640 })));
      s.act('b', rename(['shop'], 'orders-shop', 'Order Service'));
      s.deliver(first);
      s.deliver(second);
      s.expectAgreed();
      expect(texts(s.host.file, 'orders')).toEqual(['Order Service', 'Order Service', 'Order Service']);
      expect(find(s.host.file, 'orders-billing')!.x).toBe(640);
      expect(readingOf(appearancesOf(s.host.file, 'orders'))!.differs).toEqual([]);
    }
  });

  it('one person separates the first shape while another draws the thing again: valid, then renamed by the next edit that touches it', () => {
    for (const [first, second] of ORDERS) {
      const s = session(store());
      let drawnId = '';
      s.act('a', (file) => separate(file, 'orders'));
      s.act('b', (file) => {
        const drawn = drawAgain(file, 'orders-shop', ['shipping'], { x: 0, y: 0 })!;
        drawnId = drawn.id;
        return drawn.file;
      });
      s.deliver(first);
      s.deliver(second);
      s.expectAgreed();
      // The two that stayed were given a fresh id between them; the new drawing still carries the
      // old one, which is the id of a shape that is no longer in any group.
      const regrouped = find(s.host.file, 'orders-shop')!.same!;
      expect(regrouped).toBe('s_orders-billing');
      expect(find(s.host.file, 'orders-billing')!.same).toBe(regrouped);
      expect('same' in find(s.host.file, 'orders')!).toBe(false);
      expect(find(s.host.file, drawnId)!.same).toBe('orders');
      expect([...appearanceIndex(s.host.file).strays]).toEqual(['orders']);

      // An edit about something else leaves it; the next that touches the drawing renames its group.
      s.own(inRoom([], (view) => updateNode(view, 'billing', { x: 900 })));
      s.expectAgreed();
      expect(find(s.host.file, drawnId)!.same).toBe('orders');
      s.own(inRoom(['shipping'], (view) => updateNode(view, drawnId, { x: 40 })));
      s.expectAgreed();
      // From its members, so whoever makes this repair, and however many do at once, it is this id.
      expect(find(s.host.file, drawnId)!.same).toBe(`s_${drawnId}`);
      // Not back into the group it was drawn from: nothing in the file says which that was. What
      // changing fields one at a time did not change: the two edits never touch the same shape, so
      // both land whole, and what they add up to is still a drawing that names a shape no longer in
      // its group.
      expect(appearanceIndex(s.host.file).strays.size).toBe(0);
      expect('same' in find(s.host.file, 'orders')!).toBe(false);
    }
  });

  it('a rename against a deletion of another drawing: it stays deleted', () => {
    // The rename is carried to every drawing as a change to its name. For the one that is gone by
    // the time it arrives there is nothing to rename, and a change to fields never makes a shape.
    for (const [first, second] of ORDERS) {
      const s = session(store());
      s.act('a', rename([], 'orders', 'Ordering'));
      s.act('b', inRoom(['billing'], (view) => removeElements(view, ['orders-billing'])));
      s.deliver(first);
      s.deliver(second);
      s.expectAgreed();
      expect(appearancesOf(s.host.file, 'orders').map((member) => member.node.id)).toEqual(['orders', 'orders-shop']);
      expect(texts(s.host.file, 'orders')).toEqual(['Ordering', 'Ordering']);
      expect(find(s.host.file, 'orders-billing')).toBeUndefined();
    }
  });

  it('undoing one person’s rename takes back the name, and nothing somebody else has changed since', () => {
    const base = store();
    // A renames the thing: one history entry, touching all three drawings.
    const renamed = settleSame(base, rename([], 'orders', 'Ordering')(base)).file;
    const keys = changeKeys(base, renamed);
    expect(keys.sort()).toEqual(['node:orders', 'node:orders-billing', 'node:orders-shop']);

    // Nobody else touched anything: the rename comes off all three.
    const clean = revertKeys(renamed, renamed, base, keys);
    expect(clean).toMatchObject({ partial: false, blocked: false });
    expect(texts(clean.file, 'orders')).toEqual(['Orders', 'Orders', 'Orders']);

    // B then changes what the thing is built with, on another drawing, which is carried to all
    // three. Another field of the same shapes: the name goes back, and what B did stays.
    const built = settleSame(renamed, inRoom(['shop'], (view) => updateNode(view, 'orders-shop', { technology: 'Kotlin' }))(renamed)).file;
    const afterShared = revertKeys(built, renamed, base, keys);
    expect(afterShared).toMatchObject({ partial: false, blocked: false });
    for (const member of appearancesOf(afterShared.file, 'orders')) expect(member.node).toMatchObject({ text: 'Orders', technology: 'Kotlin' });
    // And redone, over B's change again.
    const redone = revertKeys(afterShared.file, base, renamed, keys);
    for (const member of appearancesOf(redone.file, 'orders')) expect(member.node).toMatchObject({ text: 'Ordering', technology: 'Kotlin' });

    // B moves one drawing instead: the move stands, and the name comes off that drawing too.
    const moved = inRoom(['billing'], (view) => updateNode(view, 'orders-billing', { x: 640 }))(renamed);
    expect(settleSame(renamed, moved).file).toBe(moved);
    const afterLocal = revertKeys(moved, renamed, base, keys);
    expect(afterLocal).toMatchObject({ partial: false, blocked: false });
    expect(find(afterLocal.file, 'orders-billing')).toMatchObject({ x: 640, text: 'Orders' });
    expect(readingOf(appearancesOf(afterLocal.file, 'orders'))!.differs).toEqual([]);

    // B renames the thing again: the name is B's now, on every drawing, and the undo leaves it.
    const theirs = settleSame(renamed, rename(['shop'], 'orders-shop', 'Order Service')(renamed)).file;
    const afterTheirs = revertKeys(theirs, renamed, base, keys);
    expect(afterTheirs).toMatchObject({ file: theirs, partial: true, blocked: false });

    // B deletes one drawing: the other two go back, and the undo does not bring the third along.
    const fewer = inRoom(['billing'], (view) => removeElements(view, ['orders-billing']))(renamed);
    const afterDelete = revertKeys(fewer, renamed, base, keys);
    expect(afterDelete.partial).toBe(true);
    expect(texts(afterDelete.file, 'orders')).toEqual(['Orders', 'Orders']);
  });
});

/** One random edit to the drawings of a thing, made with this layer's own operations. */
function randomAppearanceEdit(file: DraftDocument, rng: Rng): DraftDocument {
  const pick = <T,>(items: readonly T[]): T | undefined => (items.length === 0 ? undefined : items[Math.floor(rng() * items.length)]);
  const rooms = roomsOf(file);
  const parts = rooms.flatMap((view) => view.graph.nodes.filter(isArchitecture).map((node) => ({ node, path: view.path })));
  const member = pick([...appearanceIndex(file).byId.values()]);
  const dice = rng();
  if (dice < 0.4 || !member) {
    // Into a room that has shapes, or one a shape could have: most files here are one room deep.
    const targets: DepthPath[] = rooms.flatMap((view) => [view.path, ...view.graph.nodes.filter((node) => !hasInside(node) && canCreateInside(node)).map((node) => [...view.path, node.id])]);
    const source = pick(parts);
    const target = pick(targets);
    if (!source || !target) return file;
    return drawAgain(file, source.node.id, target, { x: Math.round(rng() * 800), y: Math.round(rng() * 600) })?.file ?? file;
  }
  if (dice < 0.6) return embed(file, member.path, updateNode(viewOf(file, member.path)!, member.node.id, { text: `thing ${Math.floor(rng() * 1e6)}`, textOrigin: 'explicit' }));
  if (dice < 0.7) return embed(file, member.path, updateNode(viewOf(file, member.path)!, member.node.id, { technology: pick(['Kotlin', 'Go', undefined]) }));
  if (dice < 0.8) return separate(file, member.node.id);
  if (dice < 0.9) return keepNameHere(file, member.node.id);
  return applyEverywhere(file, member.node.id);
}

describe('any mix of edits, with things drawn again among them', () => {
  it('is sent unchanged, accepted by the owner, reproduced exactly, and leaves a file that opens with no repairs', () => {
    // Counted, so a change to the random editor that stops things being drawn again fails here
    // rather than leaving this passing over files with nothing in them to settle.
    const seen = { groups: 0, settled: 0 };
    fc.assert(
      fc.property(fc.integer(), fc.integer({ min: 5, max: 40 }), (seed, steps) => {
        const rng = rngFrom(seed);
        // From a file that already has a thing drawn three times: the random editor's own files
        // start empty and stay too sparse for drawings to meet.
        let start = store();
        for (let i = 0; i < 8; i += 1) start = randomEdit(start, rng);
        const host = new HostCore(start);
        const ledger = { role: 'editor' as const, lastClientSeq: 0 };
        let file = start;
        for (let step = 1; step <= steps; step += 1) {
          const edited = rng() < 0.5 ? randomAppearanceEdit(file, rng) : randomEdit(file, rng);
          const { file: next, changed } = settleSame(file, edited);
          // Whatever it wrote on is in the file it returned, and nothing else of the edit was undone.
          for (const entry of changed) expect(viewOf(next, entry.path)!.nodes.some((node) => node.id === entry.id)).toBe(true);
          if (changed.length === 0) expect(next).toBe(edited);
          else seen.settled += 1;
          // Settled is settled: a second pass over the same edit finds nothing more to do.
          expect(settleSame(file, next).file).toBe(next);
          const wire = JSON.parse(JSON.stringify(diffFile(file, next)));
          const sanitized = sanitizeChanges(wire, file);
          expect(sanitized.ok && sanitized.changes).toEqual(wire);
          const outcome = host.receivePatch('peer', ledger, step, wire);
          expect(outcome.ack?.rejected).toBeUndefined();
          expect(sharedContent(host.file)).toEqual(sharedContent(next));
          file = next;
        }
        expect(appearanceIndex(file).strays.size).toBe(0);
        for (const members of appearanceIndex(file).groups.values()) if (members.length > 1) seen.groups += 1;
        const parsed = parseDocument(JSON.parse(JSON.stringify(host.file)));
        expect(parsed.ok && parsed.repairs).toEqual([]);
      }),
      { seed: 20261128, numRuns: 200 },
    );
    expect(seen.groups).toBeGreaterThan(200);
    expect(seen.settled).toBeGreaterThan(200);
  });
});
