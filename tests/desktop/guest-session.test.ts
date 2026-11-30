import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument, createNode } from '../../src/document/factory';
import { serializeDocument } from '../../src/export/project';
import { __resetAgentWrites } from '../../src/desktop/agentWrites';
import { __resetSourcesDbForTests } from '../../src/sources/storage';
import { COLLAB_AT_REST, useCollabStore } from '../../src/store/collabStore';
import { createHarness, type Harness } from './harness';

/**
 * Joining someone else's live session in the desktop app. The owner's copy must never become, dirty,
 * overwrite or be recovered as any file of this device's — and a file of the person's own must come
 * through joining exactly as leaving it for any other diagram would.
 */

let h: Harness;

beforeEach(async () => {
  h = createHarness();
  __resetAgentWrites();
  globalThis.indexedDB = new IDBFactory();
  __resetSourcesDbForTests();
  useCollabStore.setState(COLLAB_AT_REST);
  await h.controller.start();
});

afterEach(() => {
  useCollabStore.setState(COLLAB_AT_REST);
  vi.useRealTimers();
});

function guestText(): string {
  const doc = createDocument('Owner’s diagram');
  doc.nodes.push(createNode({ type: 'service', text: 'Checkout', x: 0, y: 0 }));
  return serializeDocument(doc);
}

async function openEditedFile() {
  const handle = h.addFile('payments');
  await h.controller.openHandle(handle);
  await h.settle();
  const doc = createDocument('Payments');
  doc.nodes.push(createNode({ type: 'service', text: 'Mine', x: 0, y: 0 }));
  h.edit(serializeDocument(doc));
  return handle;
}

const doc = () => h.store.getSnapshot().doc;

describe('joining a live session in the desktop app', () => {
  it('asks about unsaved changes first, and Cancel keeps the person’s file open, unchanged and still dirty', async () => {
    const handle = await openEditedFile();
    const before = h.files.get(handle)!.text;
    h.answer(2);
    expect(await h.controller.enterGuest()).toBe(false);
    expect(h.asked.at(-1)!.buttons).toEqual(['Save', 'Don’t Save', 'Cancel']);
    expect(doc()).toMatchObject({ kind: 'file', name: 'payments', dirty: true });
    expect(h.files.get(handle)!.text).toBe(before);
  });

  it('saves the person’s file when they say so, then holds nothing of the joined copy', async () => {
    const handle = await openEditedFile();
    h.answer(0);
    expect(await h.controller.enterGuest()).toBe(true);
    expect(h.files.get(handle)!.text).toContain('Mine');
    expect(doc()).toEqual({ kind: 'none' });
    expect(h.api.reportState).toHaveBeenLastCalledWith({ kind: 'none', dirty: false });
  });

  it('never writes, dirties, recovers or saves anything from the joined copy', async () => {
    const handle = await openEditedFile();
    h.answer(1);
    expect(await h.controller.enterGuest()).toBe(true);
    const fileText = h.files.get(handle)!.text;
    const saves = h.api.saveDocument.mock.calls.length;
    const recoveries = h.api.recoveryWrite.mock.calls.length;

    vi.useFakeTimers();
    // The owner's diagram as the canvas would post it — as from the load before, and with no number.
    h.edit(guestText(), 1);
    h.edit(guestText());
    await vi.advanceTimersByTimeAsync(10_000);
    vi.useRealTimers();
    await h.controller.save();
    await h.controller.saveAs();
    await h.settle();

    expect(doc()).toEqual({ kind: 'none' });
    expect(h.files.get(handle)!.text).toBe(fileText);
    expect(h.api.saveDocument.mock.calls.length).toBe(saves);
    expect(h.api.saveAs).not.toHaveBeenCalled();
    expect(h.api.recoveryWrite.mock.calls.length).toBe(recoveries);
    // "Don't Save" discarded the person's own unsaved changes on purpose, as leaving always does — and
    // nothing of the joined copy took their place.
    expect([...h.recovery.values()].some((entry) => JSON.stringify(entry).includes('Checkout'))).toBe(false);
  });

  it('keeps an edited Quick Draft to come back to, as leaving it for any diagram does', async () => {
    await h.controller.newQuickDraft();
    await h.settle();
    const draft = createDocument('Sketch');
    draft.nodes.push(createNode({ type: 'service', text: 'Draft idea', x: 0, y: 0 }));
    h.edit(serializeDocument(draft));
    expect(await h.controller.enterGuest()).toBe(true);
    expect([...h.recovery.values()].some((entry) => JSON.stringify(entry).includes('Draft idea'))).toBe(true);
    expect(h.asked).toEqual([]);
  });

  it('goes back to Home when the joined copy leaves the screen, whatever load it followed', async () => {
    await openEditedFile();
    h.answer(1);
    await h.controller.enterGuest();
    h.link.onMessage({ type: 'draft-canvas:closed', seq: 1 });
    await h.settle();
    expect(doc()).toEqual({ kind: 'none' });
    // And the next diagram opened is an ordinary one again.
    await h.controller.newQuickDraft();
    await h.settle();
    expect(doc()).toMatchObject({ kind: 'quick' });
  });

  it('keeps a copy as a Quick Draft: an independent diagram that edits and recovers like any other', async () => {
    await h.controller.enterGuest();
    useCollabStore.setState({ role: 'guest', status: 'ended', unconfirmed: 1 });
    const copy = createDocument('Owner’s diagram copy');
    copy.nodes.push(createNode({ type: 'service', text: 'Checkout', x: 0, y: 0 }));
    await h.controller.newQuickDraft(copy, { kept: true });
    await h.settle();
    expect(h.asked).toEqual([]);
    expect(doc()).toMatchObject({ kind: 'quick', dirty: true });
    const loaded = h.loads().at(-1)!;
    expect(loaded.text).toContain('Checkout');
    h.link.onOpened({ text: loaded.text, seq: loaded.seq });

    // Kept even untouched: leaving it for Home keeps a recovery copy, as for any draft with work in it.
    await h.controller.returnHome();
    h.link.onMessage({ type: 'draft-canvas:closed', seq: loaded.seq });
    await h.settle();
    expect([...h.recovery.values()].some((entry) => JSON.stringify(entry).includes('Checkout'))).toBe(true);
  });

  it('asks before leaving a copy with changes that haven’t reached the owner, and Cancel stays', async () => {
    await h.controller.enterGuest();
    useCollabStore.setState({ role: 'guest', status: 'live', unconfirmed: 1 });
    h.answer(1);
    await h.controller.newQuickDraft();
    expect(h.asked.at(-1)).toMatchObject({ title: 'Leave the live session’s copy?', buttons: ['Leave', 'Cancel'] });
    expect(doc()).toEqual({ kind: 'none' });
    expect(h.loads().every((load) => !load.title.includes('Quick'))).toBe(true);
  });

  it('goes back to Home when the copy never made it onto the screen', async () => {
    await openEditedFile();
    h.answer(1);
    await h.controller.enterGuest();
    h.controller.abandonGuest();
    await h.settle();
    expect(doc()).toEqual({ kind: 'none' });
    expect(h.delivered.some((message) => (message as { command?: string }).command === 'close')).toBe(true);
  });

  it('quits without a question, unless changes haven’t reached the owner yet', async () => {
    await h.controller.enterGuest();
    h.hostEvent({ type: 'quit-requested' });
    await h.settle();
    expect(h.asked).toEqual([]);
    expect(h.api.quitAck.mock.calls.at(-1)![0]).toBe('ready');

    useCollabStore.setState({ role: 'guest', status: 'live', unconfirmed: 2 });
    h.answer(1);
    h.hostEvent({ type: 'quit-requested' });
    await h.settle();
    expect(h.asked.at(-1)).toMatchObject({ title: 'Leave the live session’s copy?', buttons: ['Leave', 'Cancel'] });
    expect(h.api.quitAck.mock.calls.at(-1)![0]).toBe('cancel');
  });
});
