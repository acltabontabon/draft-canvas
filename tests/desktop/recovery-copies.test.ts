import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument, createNode } from '../../src/document/factory';
import { serializeDocument } from '../../src/export/project';
import { __resetAgentWrites } from '../../src/desktop/agentWrites';
import { __resetSourcesDbForTests } from '../../src/sources/storage';
import { COLLAB_AT_REST, useCollabStore } from '../../src/store/collabStore';
import { createHarness, type Harness } from './harness';

/**
 * Desktop: work that is on screen and unsaved must have a recovery copy on disk, since a crash, a
 * power cut or a logout never reaches the quit conversation.
 */
let h: Harness;

beforeEach(() => {
  h = createHarness();
  __resetAgentWrites();
  globalThis.indexedDB = new IDBFactory();
  __resetSourcesDbForTests();
  useCollabStore.setState(COLLAB_AT_REST);
});

afterEach(() => {
  useCollabStore.setState(COLLAB_AT_REST);
  vi.useRealTimers();
});

function edited(title: string): string {
  const doc = createDocument(title);
  doc.nodes.push(createNode({ type: 'service', x: 0, y: 0 }));
  return serializeDocument(doc);
}

const doc = () => h.store.getSnapshot().doc;

describe('desktop recovery copies', () => {
  it('keeps a recovery copy of a kept copy of a live session at once, not only when it is next edited or left', async () => {
    vi.useFakeTimers();
    await h.controller.start();
    await h.controller.enterGuest();
    useCollabStore.setState({ role: 'guest', status: 'ended', unconfirmed: 1 });
    const copy = createDocument('Owner’s diagram copy');
    copy.nodes.push(createNode({ type: 'service', text: 'Checkout', x: 0, y: 0 }));
    await h.controller.newQuickDraft(copy, { kept: true });
    const loaded = h.loads().at(-1)!;
    h.link.onOpened({ text: loaded.text, seq: loaded.seq });
    expect(doc()).toMatchObject({ kind: 'quick', dirty: true });
    // Longer than any snapshot timer: nothing else is coming unless the person edits or leaves.
    await vi.advanceTimersByTimeAsync(6000);
    expect([...h.recovery.values()].some((held) => held.text.includes('Checkout'))).toBe(true);
  });

  it('keeps unsaved changes recoverable when a switch is cancelled at the next file’s recovery question', async () => {
    vi.useFakeTimers();
    const payments = h.addFile('payments');
    await h.controller.openHandle(payments);
    await h.settle();
    h.edit(edited('Payments'));
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.recovery.size).toBe(1);

    const orders = h.addFile('orders');
    h.recovery.set('f_33333333-3333-4333-8333-333333333333', {
      text: edited('Orders'),
      entry: {
        id: 'f_33333333-3333-4333-8333-333333333333',
        title: 'orders',
        updatedAt: Date.now(),
        bytes: 10,
        origin: { kind: 'file', name: 'orders', displayPath: h.files.get(orders)!.displayPath, handle: orders, baseStamp: 'v1:1' },
      },
    });
    // Don't Save for payments, then Cancel at "Recover unsaved changes?" for orders.
    h.answer(1, 2);
    await h.controller.openHandle(orders);
    await vi.advanceTimersByTimeAsync(5000);

    expect(doc()).toMatchObject({ name: 'payments', dirty: true });
    const kept = [...h.recovery.values()].filter((held) => held.entry.origin.kind === 'file' && held.entry.origin.name === 'payments');
    expect(kept).toHaveLength(1);
  });
});
