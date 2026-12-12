import { cleanup, render, screen } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument, createNode } from '../../src/document/factory';
import { serializeDocument } from '../../src/export/project';
import { DesktopError } from '../../src/desktop/api';
import { __resetAgentWrites } from '../../src/desktop/agentWrites';
import type { DesktopController } from '../../src/desktop/controller';
import { desktopStore, type DesktopDoc } from '../../src/desktop/store';
import { DesktopStatus } from '../../src/desktop/ui/DesktopStatus';
import { setDesktopController } from '../../src/desktop/useDesktop';
import { __resetSourcesDbForTests } from '../../src/sources/storage';
import { createHarness, type Harness } from './harness';

/**
 * Desktop: a recovery copy that can't be written is the only thing between unsaved work and a crash,
 * and for a Quick Draft the only place the work is kept at all. A background write that fails must
 * not interrupt drawing, but it must not be silent either: the corner says so until one lands.
 */
let h: Harness;

beforeEach(() => {
  h = createHarness();
  __resetAgentWrites();
  globalThis.indexedDB = new IDBFactory();
  __resetSourcesDbForTests();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  setDesktopController(null);
  desktopStore.update({ doc: { kind: 'none' } });
});

function edited(title: string, shapes = 1): string {
  const doc = createDocument(title);
  for (let i = 0; i < shapes; i += 1) doc.nodes.push(createNode({ type: 'service', x: i * 200, y: 0 }));
  return serializeDocument(doc);
}

const doc = () => h.store.getSnapshot().doc;
const full = () => new DesktopError('DiskFull', 'The disk is full.');

describe('desktop recovery copies that cannot be written', () => {
  it('says a Quick Draft is not being kept while its recovery copies fail, and tries again without another edit', async () => {
    vi.useFakeTimers();
    await h.controller.newQuickDraft();
    await h.settle();
    h.api.recoveryWrite.mockRejectedValueOnce(full()).mockRejectedValueOnce(full());
    h.edit(edited('Quick Draft'));
    await vi.advanceTimersByTimeAsync(1500);

    expect(h.recovery.size).toBe(0);
    expect(doc()).toEqual({ kind: 'quick', dirty: true, recovery: 'failing' });
    // Nothing interrupted drawing: no dialog, the draft still open.
    expect(h.errors).toEqual([]);

    // Nobody edits again. The copy is still owed, so it is tried again, and again.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.api.recoveryWrite).toHaveBeenCalledTimes(2);
    expect(doc()).toMatchObject({ recovery: 'failing' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.recovery.size).toBe(1);
    expect(doc()).toEqual({ kind: 'quick', dirty: true });
    // And not again once it is written.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.api.recoveryWrite).toHaveBeenCalledTimes(3);
  });

  it('says so for a file’s unsaved changes, until they are saved', async () => {
    vi.useFakeTimers();
    const handle = h.addFile('payments');
    await h.controller.openHandle(handle);
    await h.settle();
    h.api.recoveryWrite.mockRejectedValue(full());
    h.edit(edited('Payments'));
    await vi.advanceTimersByTimeAsync(1500);
    expect(doc()).toMatchObject({ kind: 'file', dirty: true, recovery: 'failing' });

    // Saved to its file: nothing is unsaved, so nothing is unprotected, and nothing is retried.
    await h.controller.save();
    await h.settle();
    expect(doc()).toMatchObject({ kind: 'file', dirty: false });
    expect(doc()).not.toHaveProperty('recovery');
    const tries = h.api.recoveryWrite.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.api.recoveryWrite).toHaveBeenCalledTimes(tries);
  });

  it('does not carry the state over to the next diagram', async () => {
    vi.useFakeTimers();
    await h.controller.newQuickDraft();
    await h.settle();
    h.api.recoveryWrite.mockRejectedValueOnce(full());
    h.edit(edited('Quick Draft'));
    await vi.advanceTimersByTimeAsync(1500);
    expect(doc()).toMatchObject({ recovery: 'failing' });

    // Leaving needs the copy, and gets it this time.
    await h.controller.returnHome();
    await h.settle();
    expect(doc()).toEqual({ kind: 'none' });
    const handle = h.addFile('orders');
    await h.controller.openHandle(handle);
    await h.settle();
    expect(doc()).not.toHaveProperty('recovery');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(doc()).not.toHaveProperty('recovery');
  });

  it('tries again to drop a saved file’s recovery copy that could not be dropped', async () => {
    vi.useFakeTimers();
    const handle = h.addFile('payments');
    await h.controller.openHandle(handle);
    await h.settle();
    h.edit(edited('Payments'));
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.recovery.size).toBe(1);

    // Saved, and the copy can't be removed just then. Left behind, it is older than the file and
    // is offered as "unsaved changes" the next time the file is opened.
    h.api.recoveryDiscard.mockRejectedValueOnce(new DesktopError('Io', 'The disk is busy.'));
    await h.controller.save();
    await h.settle();
    expect(doc()).toMatchObject({ kind: 'file', dirty: false });
    expect(h.recovery.size).toBe(1);

    await h.controller.returnHome();
    await h.settle();
    expect(doc()).toEqual({ kind: 'none' });
    expect(h.recovery.size).toBe(0);
  });
});

describe('the canvas corner while recovery copies fail', () => {
  const show = (doc: DesktopDoc) => {
    setDesktopController({ save: vi.fn() } as unknown as DesktopController);
    desktopStore.update({ doc });
    render(<DesktopStatus />);
  };
  const said = () => screen.queryAllByRole('status').map((status) => status.textContent).join('');

  it('stops calling a Quick Draft kept, and says what does keep it', () => {
    show({ kind: 'quick', dirty: true, recovery: 'failing' });
    expect(screen.getByText('This draft couldn’t be kept on this computer. Save… keeps your work.')).toBeTruthy();
    expect(screen.queryByText(/Kept on this computer until you save it/)).toBeNull();
    expect(said()).toContain('couldn’t be kept');
    // Still only a line in the corner: the way out is the Save it always had.
    expect(screen.getByRole('button', { name: 'Save…' })).toBeTruthy();
  });

  it('says a file’s unsaved changes have no recovery copy', () => {
    show({ kind: 'file', name: 'payments', displayPath: '~/work/payments.draftcanvas', dirty: true, readOnly: false, recovery: 'failing' });
    expect(screen.getByText('No recovery copy could be kept of your unsaved changes. Save keeps them.')).toBeTruthy();
    expect(said()).toContain('payments');
  });

  it('says nothing of it otherwise', () => {
    show({ kind: 'quick', dirty: true });
    expect(screen.queryByText(/couldn’t be kept/)).toBeNull();
    expect(said()).toBe('');
    expect(screen.getAllByText(/Kept on this computer until you save it/).length).toBeGreaterThan(0);
  });
});
