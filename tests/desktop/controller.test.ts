import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serializeDocument } from '../../src/export/project';
import { createDocument, createNode } from '../../src/document/factory';
import { DesktopError } from '../../src/desktop/api';
import { __resetAgentWrites, confirmWrite, rememberPendingWrite } from '../../src/desktop/agentWrites';
import { __resetSourcesDbForTests, readSource, writeScope } from '../../src/sources/storage';
import { createHarness, decoder, documentText, type Harness } from './harness';

let h: Harness;

beforeEach(() => {
  h = createHarness();
  __resetAgentWrites();
  // A device with nothing kept on it, and no database left half-open by a test that stopped the clock.
  globalThis.indexedDB = new IDBFactory();
  __resetSourcesDbForTests();
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * The text of a document with one more shape in it: an edit as the app would post it. The same
 * title gives the same text, since a new document has a new id and two of them are never equal.
 */
const editedTexts = new Map<string, string>();
function edited(title = 'Payments'): string {
  let text = editedTexts.get(title);
  if (!text) {
    const doc = createDocument(title);
    doc.nodes.push(createNode({ type: 'service', x: 0, y: 0 }));
    text = serializeDocument(doc);
    editedTexts.set(title, text);
  }
  return text;
}

async function openFile(name = 'payments') {
  const handle = h.addFile(name);
  await h.controller.openHandle(handle);
  await h.settle();
  return handle;
}

const doc = () => h.store.getSnapshot().doc;

describe('opening a file', () => {
  it('opens the file explorer without showing a native picker or changing the document', async () => {
    await h.controller.start();
    await h.controller.openFile();
    expect(h.store.getSnapshot().explorerMode).toBe('file');
    expect(doc()).toEqual({ kind: 'none' });
    expect(h.loads()).toHaveLength(0);
  });

  it('sends its text to the app and shows it as clean', async () => {
    const handle = await openFile();

    expect(h.loads()).toHaveLength(1);
    const load = h.loads()[0]!;
    expect(load.text).toBe(h.files.get(handle)!.text);
    expect(load.title).toBe('payments');
    expect(load).toMatchObject({ seq: 1 });
    expect(doc()).toMatchObject({ kind: 'file', name: 'payments', dirty: false, displayPath: '~/work/payments.draftcanvas' });
    expect(h.api.reportState).toHaveBeenLastCalledWith({ kind: 'file', dirty: false, name: 'payments', handle });
  });

  it('is not dirtied by the app opening it, or by the app saying what it already holds', async () => {
    const handle = await openFile();
    h.edit(h.files.get(handle)!.text);
    expect(doc()).toMatchObject({ dirty: false });
  });

  it('turns dirty on an edit, and clean again when the edit is undone', async () => {
    const handle = await openFile();
    h.edit(edited());
    expect(doc()).toMatchObject({ dirty: true });
    h.edit(h.files.get(handle)!.text);
    expect(doc()).toMatchObject({ dirty: false });
  });

  it('drops an edit made to a file it has since replaced', async () => {
    await openFile('one');
    const second = h.addFile('two');
    await h.controller.openHandle(second);
    await h.settle();

    h.edit(edited('one'), 1);
    expect(doc()).toMatchObject({ name: 'two', dirty: false });
  });

  it('refuses a file that is not a diagram, telling the user why, and leaves what is open alone', async () => {
    await openFile();
    const broken = h.addFile('broken', '{ this is not a diagram');
    await h.controller.openHandle(broken);
    await h.settle();

    expect(h.errors).toHaveLength(1);
    expect(h.errors[0]!.title).toContain('broken.draftcanvas');
    expect(h.loads()).toHaveLength(1);
    expect(doc()).toMatchObject({ name: 'payments' });
  });

  it('says so when the shell refuses the file', async () => {
    await h.controller.openHandle('h_missing');
    expect(h.errors).toEqual([{ title: 'Couldn’t open the file', message: 'That file is no longer available.' }]);
  });

  it('opens the file the OS asked for', async () => {
    await h.controller.start();
    const handle = h.addFile('from-finder');
    h.hostEvent({ type: 'open', handle, name: 'from-finder', displayPath: '~/from-finder.draftcanvas' });
    await h.settle();
    expect(doc()).toMatchObject({ name: 'from-finder' });
  });
});

describe('starting up', () => {
  it('says Home may choose its hero only once recents and drafts are listed — even if listing fails', async () => {
    let finish!: () => void;
    h.api.recoveryList.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve([]))));
    h.api.recentsList.mockRejectedValueOnce(new Error('unreadable'));
    const started = h.controller.start();
    await h.settle();
    expect(h.store.getSnapshot()).toMatchObject({ ready: true, listed: false });
    finish();
    await started;
    expect(h.store.getSnapshot().listed).toBe(true);
  });
});

describe('saving', () => {
  it('writes exactly the text the app produced, with the stamp it opened with', async () => {
    const handle = await openFile();
    const text = edited();
    h.edit(text);

    await h.controller.save();

    const [savedHandle, bytes, stamp] = h.api.saveDocument.mock.calls[0]!;
    expect(savedHandle).toBe(handle);
    expect(decoder.decode(bytes)).toBe(text);
    expect(stamp).toBe('v1:1');
    expect(h.files.get(handle)!.text).toBe(text);
    expect(doc()).toMatchObject({ dirty: false });
  });

  it('asks the app to post what is pending before it saves', async () => {
    await openFile();
    h.edit(edited());
    await h.controller.save();
    expect(h.delivered).toContainEqual(expect.objectContaining({ type: 'draft-canvas:command', command: 'flush' }));
  });

  it('has nothing to do for a clean file', async () => {
    await openFile();
    await h.controller.save();
    expect(h.api.saveDocument).not.toHaveBeenCalled();
  });

  describe('the camera', () => {
    /** `text` with the camera somewhere else — what the app posts after a pan rode along with an edit. */
    const panned = (text: string, x = 480): string => {
      const file = JSON.parse(text) as { viewport: { x: number; y: number; zoom: number } };
      file.viewport = { x, y: -120, zoom: 0.75 };
      return `${JSON.stringify(file, null, 2)}\n`;
    };

    it('is not an edit: a text that differs only by where the camera is leaves the file clean and unsaved', async () => {
      const handle = await openFile();
      const before = h.files.get(handle)!.text;

      h.edit(panned(before));
      expect(doc()).toMatchObject({ dirty: false });
      await h.controller.save();

      expect(h.api.saveDocument).not.toHaveBeenCalled();
      expect(h.files.get(handle)!.text).toBe(before);
      expect(h.recovery.size).toBe(0);
    });

    it('is not what keeps a file dirty once the edit it rode along with is undone', async () => {
      const handle = await openFile();
      const before = h.files.get(handle)!.text;

      h.edit(panned(edited()));
      expect(doc()).toMatchObject({ dirty: true });
      h.edit(panned(before));
      expect(doc()).toMatchObject({ dirty: false });
      await h.controller.save();

      expect(h.api.saveDocument).not.toHaveBeenCalled();
      expect(h.files.get(handle)!.text).toBe(before);
    });

    it('does not stop a real edit from saving, and the file then carries it', async () => {
      const handle = await openFile();
      const text = panned(edited());

      h.edit(text);
      expect(doc()).toMatchObject({ dirty: true });
      await h.controller.save();

      expect(h.api.saveDocument).toHaveBeenCalledTimes(1);
      expect(h.files.get(handle)!.text).toBe(text);
      expect(doc()).toMatchObject({ dirty: false });
      // Another pan after the save changes nothing again.
      h.edit(panned(text, 900));
      expect(doc()).toMatchObject({ dirty: false });
    });
  });

  it('answers a second request while one is running with the same save, not a second one', async () => {
    await openFile();
    h.edit(edited());
    await Promise.all([h.controller.save(), h.controller.save()]);
    expect(h.api.saveDocument).toHaveBeenCalledTimes(1);
  });

  it('uses the new stamp for the next save', async () => {
    await openFile();
    h.edit(edited());
    await h.controller.save();
    h.edit(edited('Renamed'));
    await h.controller.save();
    expect(h.api.saveDocument.mock.calls[1]![2]).toBe('v1:2');
  });

  it('leaves another file clean when an earlier save finishes after switching', async () => {
    vi.useFakeTimers();
    const first = await openFile('first');
    h.edit(edited('First edit'));
    const write = h.api.saveDocument.getMockImplementation()!;
    let finish!: () => void;
    h.api.saveDocument.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return write(...args);
    });
    const saving = h.controller.save();
    await vi.advanceTimersByTimeAsync(0);
    h.answer(1);
    await openFile('second');

    finish();
    await saving;

    expect(h.files.get(first)!.text).toBe(edited('First edit'));
    expect(doc()).toMatchObject({ name: 'second', dirty: false });
  });

  it('names the file when it cannot be written', async () => {
    const handle = await openFile('locked');
    h.files.get(handle)!.readOnly = true;
    h.edit(edited());
    await h.controller.save();
    expect(h.errors[0]).toEqual({
      title: 'Couldn’t save locked.draftcanvas',
      message: 'Draft Canvas couldn’t save locked.draftcanvas because the file is read-only.',
    });
    expect(doc()).toMatchObject({ dirty: true });
  });

  describe('when the file changed on disk', () => {
    async function conflicted() {
      const handle = await openFile();
      h.edit(edited());
      const file = h.files.get(handle)!;
      file.text = documentText('Changed elsewhere');
      file.version += 1;
      return handle;
    }

    it('asks before replacing it, and overwrites when told to', async () => {
      const handle = await conflicted();
      h.answer(0);
      await h.controller.save();

      expect(h.asked[0]!.buttons).toEqual(['Overwrite', 'Save As…', 'Cancel']);
      expect(h.api.saveDocument).toHaveBeenCalledTimes(2);
      // Over the version it asked about, which the conflict named.
      expect(h.api.saveDocument.mock.calls[1]![2]).toBe('v1:2');
      expect(decoder.decode(h.api.saveDocument.mock.calls[1]![1])).toBe(edited());
      expect(h.files.get(handle)!.text).toBe(edited());
      expect(doc()).toMatchObject({ dirty: false });
    });

    /** The file changes once more while the first question is up: a sync client, a `git pull`. */
    function changedAgainWhileAsking(handle: string): string {
      const again = documentText('Changed again');
      const ask = h.api.ask.getMockImplementation()!;
      h.api.ask.mockImplementationOnce(async (...args) => {
        const file = h.files.get(handle)!;
        file.text = again;
        file.version += 1;
        return ask(...args);
      });
      return again;
    }

    it('asks again, rather than writing over a change made while it was asking', async () => {
      const handle = await conflicted();
      const again = changedAgainWhileAsking(handle);
      h.answer(0, 2);
      await h.controller.save();

      expect(h.asked).toHaveLength(2);
      expect(h.asked[1]!.message).toContain('changed again while you were deciding');
      expect(h.files.get(handle)!.text).toBe(again);
      expect(doc()).toMatchObject({ dirty: true });
    });

    it('overwrites the newer change once it is the one asked about', async () => {
      const handle = await conflicted();
      changedAgainWhileAsking(handle);
      h.answer(0, 0);
      await h.controller.save();

      expect(h.api.saveDocument.mock.calls.map(([, , stamp]) => stamp)).toEqual(['v1:1', 'v1:2', 'v1:3']);
      expect(h.files.get(handle)!.text).toBe(edited());
      expect(doc()).toMatchObject({ dirty: false });
    });

    it('leaves the file alone and the edit unsaved when cancelled', async () => {
      const handle = await conflicted();
      const before = h.files.get(handle)!.text;
      h.answer(2);
      await h.controller.save();
      expect(h.files.get(handle)!.text).toBe(before);
      expect(doc()).toMatchObject({ dirty: true });
    });

    it('saves a copy elsewhere when told to', async () => {
      await conflicted();
      h.saveAsTo({ name: 'copy', displayPath: '~/work/copy.draftcanvas' });
      h.answer(1);
      await h.controller.save();
      expect(doc()).toMatchObject({ kind: 'file', name: 'copy', dirty: false });
    });
  });
});

describe('Save As', () => {
  it('rebinds the document to the new file', async () => {
    await openFile();
    h.edit(edited());
    h.saveAsTo({ name: 'renamed', displayPath: '~/work/renamed.draftcanvas' });

    await h.controller.saveAs();

    expect(doc()).toMatchObject({ kind: 'file', name: 'renamed', dirty: false });
    expect(decoder.decode(h.api.saveAs.mock.calls[0]![1])).toBe(edited());
  });

  it('keeps edits made while Save As is open dirty after saving its earlier snapshot', async () => {
    const handle = await openFile();
    const original = h.files.get(handle)!.text;
    let complete!: (saved: { handle: string; name: string; displayPath: string; stamp: string }) => void;
    h.api.saveAs.mockImplementationOnce(async () => new Promise(resolve => { complete = resolve; }));
    const saving = h.controller.saveAs();
    await vi.waitFor(() => expect(h.api.saveAs).toHaveBeenCalled());
    h.edit(edited('Newer work'));
    complete({ handle: 'copy', name: 'copy', displayPath: '~/copy.draftcanvas', stamp: 'stamp' });
    await saving;
    expect(doc()).toMatchObject({ name: 'copy', dirty: true });
    expect(decoder.decode(h.api.saveAs.mock.calls[0]![1])).toBe(original);
  });

  it('changes nothing when the dialog is cancelled', async () => {
    await openFile();
    h.edit(edited());
    h.saveAsTo(null);
    await h.controller.saveAs();
    expect(doc()).toMatchObject({ name: 'payments', dirty: true });
  });

  it('suggests the diagram’s title as the file name', async () => {
    await openFile();
    h.edit(edited('Checkout Flow'));
    h.saveAsTo(null);
    await h.controller.saveAs();
    expect(h.api.saveAs.mock.calls[0]![0]).toBe('checkout-flow');
  });
});

describe('connected sources follow the working copy', () => {
  it('says which document is open with what the shell gave for it, never the id inside the file', async () => {
    expect(h.controller.sourceDocument()).toBeNull();
    await openFile('plan');
    const file = h.controller.sourceDocument()!;
    expect(file.doc).toEqual({ handle: expect.stringMatching(/^h_/) });
    expect(file.key).toMatch(/^copy_[0-9a-f]{40}$/);
    await h.controller.newQuickDraft();
    const draft = h.controller.sourceDocument()!;
    expect(draft.doc).toEqual({ draft: expect.stringMatching(/^q_/) });
    expect(draft.key).not.toBe(file.key);
  });

  it('carries a draft\'s connections to the file it is saved to, before the draft is discarded', async () => {
    await h.controller.newQuickDraft();
    const draft = h.controller.sourceDocument()!;
    const draftId = (draft.doc as { draft: string }).draft;
    await writeScope(draft.key, 'src_a', 'orders');
    h.edit(edited());
    h.saveAsTo({ name: 'shop', displayPath: '~/work/shop.draftcanvas' });
    /** What the page kept under the file's key at the moment the draft's recovery entry went. */
    let keptAtDiscard: string | undefined;
    h.api.recoveryDiscard.mockImplementation(async () => {
      keptAtDiscard = (await readSource(h.controller.sourceDocument()!.key, 'src_a'))?.scope;
    });

    await h.controller.saveAs();

    const saved = h.controller.sourceDocument()!;
    // The save itself says which draft became the file: the shell carries the connections inside
    // that one command, and the page has no call of its own that moves them.
    expect(h.api.saveAs.mock.calls[0]![3]).toBe(draftId);
    expect(h.api).not.toHaveProperty('sourceFollow');
    // What the page kept for the draft is the file's now, and was before the draft was discarded.
    expect(keptAtDiscard).toBe('orders');
    expect((await readSource(saved.key, 'src_a'))?.scope).toBe('orders');
    expect(await readSource(draft.key, 'src_a')).toBeNull();
  });

  it('lets go of what the page kept for a draft that is discarded', async () => {
    await h.controller.newQuickDraft();
    const draft = h.controller.sourceDocument()!;
    await writeScope(draft.key, 'src_a', 'orders');
    h.edit(edited('Quick Draft'));
    await h.controller.returnHome();
    await h.settle();
    const [entry] = h.store.getSnapshot().recovery;
    expect((await readSource(draft.key, 'src_a'))?.scope).toBe('orders');

    h.answer(0);
    await h.controller.discardRecovery(entry!.id);

    expect(h.recovery.size).toBe(0);
    expect(await readSource(draft.key, 'src_a')).toBeNull();
  });

  it('gives another diagram saved where one was nothing the first one kept', async () => {
    await openFile('plan');
    const first = h.controller.sourceDocument()!;
    await writeScope(first.key, 'src_a', 'orders');
    expect((await readSource(first.key, 'src_a'))?.scope).toBe('orders');

    // The file is replaced outside the app by another diagram: the same place, another document.
    await openFile('plan');
    const second = h.controller.sourceDocument()!;
    expect(second.key).toBe(first.key);
    expect(await readSource(second.key, 'src_a')).toBeNull();
  });

  it('keeps what a diagram kept when the same diagram is opened again', async () => {
    const handle = await openFile('plan');
    const key = h.controller.sourceDocument()!.key;
    await writeScope(key, 'src_a', 'orders');
    await openFile('other');
    await h.controller.openHandle(handle);
    await h.settle();
    expect(h.controller.sourceDocument()!.key).toBe(key);
    expect((await readSource(key, 'src_a'))?.scope).toBe('orders');
  });

  it('says whether the person agreed to the editor that was asked for', async () => {
    await h.controller.start();
    expect(await h.controller.setSourceEditor('vscode')).toBe('confirmed');
    expect(h.store.getSnapshot().settings?.sourceEditor).toBe('vscode');

    // They said no in the shell's own dialog: the setting comes back as it was.
    h.api.settingsSet.mockImplementationOnce(async () => ({ closeBehavior: 'ask' as const, autoCheckUpdates: true, sourceEditor: 'vscode' as const }));
    expect(await h.controller.setSourceEditor('zed')).toBe('declined');
    expect(h.store.getSnapshot().settings?.sourceEditor).toBe('vscode');
  });

  it('gives a file saved as another file none of the original\'s connections', async () => {
    await openFile('plan');
    const original = h.controller.sourceDocument()!;
    await writeScope(original.key, 'src_a', 'orders');
    h.edit(edited());
    h.saveAsTo({ name: 'copy', displayPath: '~/work/copy.draftcanvas' });

    await h.controller.saveAs();

    const copy = h.controller.sourceDocument()!;
    expect(copy.key).not.toBe(original.key);
    // No draft is named: the shell carries nothing.
    expect(h.api.saveAs.mock.calls[0]![3]).toBeUndefined();
    expect(await readSource(copy.key, 'src_a')).toBeNull();
    expect((await readSource(original.key, 'src_a'))?.scope).toBe('orders');
  });

  // Was: saved over itself, a file was taken for a new copy and everything read from its sources went.
  it('keeps what the page holds for a file saved as itself', async () => {
    await openFile('plan');
    const before = h.controller.sourceDocument()!;
    await writeScope(before.key, 'src_a', 'orders');
    h.edit(edited());
    h.saveAsTo({ name: 'plan', displayPath: '~/work/plan.draftcanvas' });

    await h.controller.saveAs();

    expect(h.controller.sourceDocument()!.key).toBe(before.key);
    expect((await readSource(before.key, 'src_a'))?.scope).toBe('orders');
  });

  it('keeps what the page holds for a file it renames', async () => {
    await openFile('plan');
    const before = h.controller.sourceDocument()!;
    await writeScope(before.key, 'src_a', 'orders');

    await h.controller.renameOpenFile('roadmap');

    const after = h.controller.sourceDocument()!;
    expect(after.key).not.toBe(before.key);
    await vi.waitFor(async () => expect((await readSource(after.key, 'src_a'))?.scope).toBe('orders'));
    expect(await readSource(before.key, 'src_a')).toBeNull();
  });
});

describe('renaming the open file', () => {
  it('updates the handle, name and path without touching text or dirty state', async () => {
    await openFile('plan');
    h.edit(edited('Plan'));

    const renamed = await h.controller.renameOpenFile('roadmap');

    expect(renamed.name).toBe('roadmap');
    expect(doc()).toMatchObject({ kind: 'file', name: 'roadmap', dirty: true });
  });

  it('leaves the original path and state untouched when the target already exists', async () => {
    await openFile('plan');
    h.addFile('roadmap');

    await expect(h.controller.renameOpenFile('roadmap')).rejects.toThrow();

    expect(doc()).toMatchObject({ kind: 'file', name: 'plan' });
  });

  it('refuses when nothing is open to rename', async () => {
    await expect(h.controller.renameOpenFile('roadmap')).rejects.toThrow();
    expect(h.api.renameFile).not.toHaveBeenCalled();
  });

  it('waits for a save already in flight before renaming', async () => {
    await openFile('plan');
    h.edit(edited('Plan'));
    let resolveSave!: (result: { outcome: 'saved'; stamp: string }) => void;
    h.api.saveDocument.mockImplementationOnce(() => new Promise((resolve) => (resolveSave = resolve)));

    const saving = h.controller.save();
    const renaming = h.controller.renameOpenFile('roadmap');
    await h.settle();
    expect(h.api.renameFile).not.toHaveBeenCalled();

    resolveSave({ outcome: 'saved', stamp: 'v1:2' });
    await Promise.all([saving, renaming]);

    expect(h.api.saveDocument.mock.invocationCallOrder[0]!).toBeLessThan(h.api.renameFile.mock.invocationCallOrder[0]!);
    expect(doc()).toMatchObject({ kind: 'file', name: 'roadmap' });
  });

  it('a save that starts during a rename waits for it, so it writes under the new name', async () => {
    await openFile('plan');
    h.edit(edited('Plan'));
    let resolveRename!: (result: { handle: string; name: string; displayPath: string }) => void;
    h.api.renameFile.mockImplementationOnce(() => new Promise((resolve) => (resolveRename = resolve)));

    const renaming = h.controller.renameOpenFile('roadmap');
    const saving = h.controller.save();
    await h.settle();
    expect(h.api.saveDocument).not.toHaveBeenCalled();

    resolveRename({ handle: 'h_renamed', name: 'roadmap', displayPath: '~/work/roadmap.draftcanvas' });
    await Promise.all([renaming, saving]);

    expect(h.api.renameFile.mock.invocationCallOrder[0]!).toBeLessThan(h.api.saveDocument.mock.invocationCallOrder[0]!);
    expect(h.api.saveDocument.mock.calls[0]![0]).toBe('h_renamed');
  });
});

describe('Quick Draft', () => {
  it('opens a blank diagram at once, with no file behind it', async () => {
    await h.controller.newQuickDraft();
    await h.settle();

    const load = h.loads()[0]!;
    expect(JSON.parse(load.text).metadata.title).toBe('Quick Draft');
    expect(doc()).toEqual({ kind: 'quick', dirty: false });
    expect(h.api.saveAs).not.toHaveBeenCalled();
    expect(h.api.recoveryWrite).not.toHaveBeenCalled();
  });

  it('keeps a recoverable copy once it has been drawn on, never before', async () => {
    vi.useFakeTimers();
    await h.controller.newQuickDraft();
    await h.settle();
    h.edit(edited('Quick Draft'));
    expect(h.api.recoveryWrite).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1500);

    expect(h.api.recoveryWrite).toHaveBeenCalledTimes(1);
    const [id, origin, title, bytes] = h.api.recoveryWrite.mock.calls[0]!;
    expect(id).toMatch(/^q_[0-9a-f-]{36}$/);
    expect(origin).toEqual({ kind: 'quick' });
    expect(title).toBe('Quick Draft');
    expect(decoder.decode(bytes)).toBe(edited('Quick Draft'));
  });

  it('snapshots during a steady stream of edits instead of waiting for a pause', async () => {
    vi.useFakeTimers();
    await h.controller.newQuickDraft();
    await h.settle();
    for (let i = 0; i < 12; i += 1) {
      h.edit(edited(`Draft ${i}`));
      await vi.advanceTimersByTimeAsync(800);
    }
    expect(h.api.recoveryWrite.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it('becomes a file on its first Save, and forgets its recovery copy', async () => {
    await h.controller.newQuickDraft();
    await h.settle();
    h.edit(edited('Quick Draft'));
    h.saveAsTo({ name: 'meeting', displayPath: '~/work/meeting.draftcanvas' });

    await h.controller.save();

    expect(doc()).toMatchObject({ kind: 'file', name: 'meeting', dirty: false });
    expect(h.recovery.size).toBe(0);
  });

  it('stays a draft if the Save dialog is cancelled', async () => {
    await h.controller.newQuickDraft();
    await h.settle();
    h.edit(edited('Quick Draft'));
    h.saveAsTo(null);
    await h.controller.save();
    expect(doc()).toEqual({ kind: 'quick', dirty: true });
  });

  it('is kept on Home, without a question, when the user goes back', async () => {
    await h.controller.newQuickDraft();
    await h.settle();
    h.edit(edited('Quick Draft'));

    await h.controller.returnHome();
    await h.settle();

    expect(h.asked).toEqual([]);
    expect(doc()).toEqual({ kind: 'none' });
    expect(h.recovery.size).toBe(1);
    expect(h.store.getSnapshot().recovery).toHaveLength(1);
  });

  it('keeps the draft open when its recovery copy cannot be written', async () => {
    await h.controller.newQuickDraft();
    h.edit(edited('Quick Draft'));
    h.api.recoveryWrite.mockRejectedValueOnce(new DesktopError('DiskFull', 'The disk is full.'));

    await h.controller.returnHome();

    // Said once in a dialog, and in the corner for as long as it stays true (`recovery-failing.test.tsx`).
    expect(doc()).toEqual({ kind: 'quick', dirty: true, recovery: 'failing' });
    expect(h.errors).toEqual([{ title: 'Couldn’t close the document', message: 'The disk is full.' }]);
    await h.controller.returnHome();
    expect(h.recovery.size).toBe(1);
    expect(doc()).toEqual({ kind: 'none' });
  });

  it('leaves nothing behind when it was never drawn on', async () => {
    await h.controller.newQuickDraft();
    await h.settle();
    await h.controller.returnHome();
    await h.settle();
    expect(h.recovery.size).toBe(0);
  });

  it('can be recovered from Home, and carries on being kept', async () => {
    await h.controller.newQuickDraft();
    await h.settle();
    h.edit(edited('Quick Draft'));
    await h.controller.returnHome();
    await h.settle();
    const [entry] = h.store.getSnapshot().recovery;

    await h.controller.recover(entry!.id);
    await h.settle();

    expect(doc()).toEqual({ kind: 'quick', dirty: true });
    expect(h.loads().at(-1)!.text).toBe(edited('Quick Draft'));
  });

  it('can be discarded from Home, after asking', async () => {
    await h.controller.newQuickDraft();
    await h.settle();
    h.edit(edited('Quick Draft'));
    await h.controller.returnHome();
    await h.settle();
    const [entry] = h.store.getSnapshot().recovery;

    h.answer(1);
    await h.controller.discardRecovery(entry!.id);
    expect(h.recovery.size).toBe(1);

    h.answer(0);
    await h.controller.discardRecovery(entry!.id);
    expect(h.recovery.size).toBe(0);
    expect(h.store.getSnapshot().recovery).toEqual([]);
  });
});

describe('leaving a file with unsaved changes', () => {
  async function dirtyFile() {
    const handle = await openFile();
    h.edit(edited());
    return handle;
  }

  it('asks, and stays put when the user cancels', async () => {
    await dirtyFile();
    h.answer(2);
    await h.controller.newQuickDraft();
    expect(h.asked[0]!.buttons).toEqual(['Save', 'Don’t Save', 'Cancel']);
    expect(doc()).toMatchObject({ name: 'payments', dirty: true });
    expect(h.loads()).toHaveLength(1);
  });

  it('saves first when told to', async () => {
    const handle = await dirtyFile();
    h.answer(0);
    await h.controller.newQuickDraft();
    expect(h.files.get(handle)!.text).toBe(edited());
    expect(doc()).toEqual({ kind: 'quick', dirty: false });
  });

  it('does not leave when the save it was asked for did not happen', async () => {
    const handle = await dirtyFile();
    h.files.get(handle)!.readOnly = true;
    h.answer(0);
    await h.controller.newQuickDraft();
    expect(doc()).toMatchObject({ name: 'payments', dirty: true });
  });

  it('drops the changes, and their recovery copy, when told not to save', async () => {
    vi.useFakeTimers();
    await dirtyFile();
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.recovery.size).toBe(1);

    h.answer(1);
    await h.controller.newQuickDraft();
    expect(doc()).toEqual({ kind: 'quick', dirty: false });
    expect(h.recovery.size).toBe(0);
  });

  // Was: Save wrote the new version and then put the old one back on screen, as it had been read
  // before the question. The next save then met a conflict nobody had made.
  it('keeps what was just saved on screen when the open file is opened again', async () => {
    const handle = await dirtyFile();
    h.answer(0);
    await h.controller.openHandle(handle);
    expect(h.asked).toHaveLength(1);
    expect(h.loads()).toHaveLength(1);
    expect(h.files.get(handle)!.text).toBe(edited());
    expect(doc()).toMatchObject({ name: 'payments', dirty: false });
  });

  it('goes back to the saved file when it is opened again and the changes are turned down', async () => {
    const handle = await dirtyFile();
    const saved = h.files.get(handle)!.text;
    h.answer(1);
    await h.controller.openHandle(handle);
    expect(h.asked).toHaveLength(1);
    expect(h.loads()).toHaveLength(2);
    expect(h.files.get(handle)!.text).toBe(saved);
    expect(doc()).toMatchObject({ name: 'payments', dirty: false });
  });

  it('stays as it is when opening the open file again is cancelled', async () => {
    const handle = await dirtyFile();
    h.answer(2);
    await h.controller.openHandle(handle);
    expect(h.asked).toHaveLength(1);
    expect(h.loads()).toHaveLength(1);
    expect(doc()).toMatchObject({ name: 'payments', dirty: true });
  });

  it('takes in what changed on disk when the open file is opened again', async () => {
    const handle = await openFile();
    const file = h.files.get(handle)!;
    file.text = edited('From elsewhere');
    file.version += 1;
    await h.controller.openHandle(handle);
    expect(h.asked).toHaveLength(0);
    expect(h.loads()).toHaveLength(2);
    expect(doc()).toMatchObject({ name: 'payments', dirty: false });
  });

  // Was: the copy still on its way landed after it was dropped, and the next open offered back the
  // very changes that had been turned down.
  it('leaves no recovery copy behind a write still under way when told not to save', async () => {
    vi.useFakeTimers();
    await dirtyFile();
    const write = h.api.recoveryWrite.getMockImplementation()!;
    let land = () => {};
    h.api.recoveryWrite.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => (land = resolve));
      return write(...args);
    });
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.api.recoveryWrite).toHaveBeenCalledTimes(1);
    h.answer(1);
    const left = h.controller.newQuickDraft();
    await vi.advanceTimersByTimeAsync(0);
    land();
    await left;
    await vi.advanceTimersByTimeAsync(5000);
    expect(doc()).toEqual({ kind: 'quick', dirty: false });
    expect(h.recovery.size).toBe(0);
  });

  it('only ever asks once for one switch', async () => {
    await dirtyFile();
    h.answer(1);
    await Promise.all([h.controller.newQuickDraft(), h.controller.newQuickDraft()]);
    expect(h.asked).toHaveLength(1);
  });

  // #171: New File settled the open file, wrote the blank one, then asked the same question again.
  it('asks once for New File, and opens the file it created', async () => {
    await dirtyFile();
    h.saveAsTo({ name: 'follow-up', displayPath: '~/work/follow-up.draftcanvas' });
    h.answer(1);
    await h.controller.newCanvas();
    expect(h.asked).toHaveLength(1);
    expect(doc()).toMatchObject({ name: 'follow-up', dirty: false });
  });

  it('keeps the unsaved changes recoverable when New File is cancelled at its Save dialog', async () => {
    vi.useFakeTimers();
    await dirtyFile();
    await vi.advanceTimersByTimeAsync(1500);
    h.saveAsTo(null);
    h.answer(1);
    await h.controller.newCanvas();
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.asked).toHaveLength(1);
    expect(doc()).toMatchObject({ name: 'payments', dirty: true });
    expect(h.recovery.size).toBe(1);
  });
});

describe('a file’s recovery copy', () => {
  it('is written for unsaved changes, and never touches the file itself', async () => {
    vi.useFakeTimers();
    const handle = await openFile();
    const before = h.files.get(handle)!.text;
    h.edit(edited());

    await vi.advanceTimersByTimeAsync(1500);

    const [id, origin] = h.api.recoveryWrite.mock.calls[0]!;
    expect(id).toMatch(/^f_/);
    expect(origin).toEqual({ kind: 'file', handle, baseStamp: 'v1:1' });
    expect(h.files.get(handle)!.text).toBe(before);
    expect(h.api.saveDocument).not.toHaveBeenCalled();
  });

  it('is removed once the file is saved', async () => {
    vi.useFakeTimers();
    await openFile();
    h.edit(edited());
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.recovery.size).toBe(1);

    await h.controller.save();
    expect(h.recovery.size).toBe(0);
  });

  it('is discarded once the edits are undone back to what is saved', async () => {
    vi.useFakeTimers();
    const handle = await openFile();
    h.edit(edited());
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.recovery.size).toBe(1);

    h.edit(h.files.get(handle)!.text);
    await vi.advanceTimersByTimeAsync(1500);

    expect(doc()).toMatchObject({ dirty: false });
    expect(h.recovery.size).toBe(0);
  });

  it('is kept when more was edited while the save was being written', async () => {
    vi.useFakeTimers();
    await openFile();
    h.edit(edited());
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.recovery.size).toBe(1);

    const write = h.api.saveDocument.getMockImplementation()!;
    let finish!: () => void;
    h.api.saveDocument.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => (finish = resolve));
      return write(...args);
    });
    const saving = h.controller.save();
    await vi.advanceTimersByTimeAsync(0);
    h.edit(edited('Payments, later'));
    finish();
    await saving;

    expect(doc()).toMatchObject({ dirty: true });
    expect(h.recovery.size).toBe(1);
  });

  it.each([0, 1500])('recovers an edit made during save cleanup after a %i ms delay', async (delay) => {
    vi.useFakeTimers();
    const handle = await openFile();
    h.edit(edited());
    await vi.advanceTimersByTimeAsync(1500);
    const discard = h.api.recoveryDiscard.getMockImplementation()!;
    let finish!: () => void;
    h.api.recoveryDiscard.mockImplementationOnce(async (id) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      await discard(id);
    });

    const saving = h.controller.save();
    await vi.advanceTimersByTimeAsync(0);
    const later = edited('Payments, later');
    h.edit(later);
    await vi.advanceTimersByTimeAsync(delay);
    finish();
    await saving;
    await vi.advanceTimersByTimeAsync(1500);

    expect(doc()).toMatchObject({ dirty: true });
    expect(h.files.get(handle)!.text).toBe(edited());
    expect([...h.recovery.values()]).toMatchObject([{ text: later, entry: { origin: { handle, baseStamp: 'v1:2' } } }]);
  });

  it.each(['invalid JSON', 'NotADocument', 'TooLarge'] as const)('recovers as a draft when the original is %s', async (failure) => {
    vi.useFakeTimers();
    const handle = await openFile();
    h.edit(edited());
    await vi.advanceTimersByTimeAsync(1500);
    await h.controller.start();
    h.link.onMessage({ type: 'draft-canvas:closed' });
    await h.settle();
    const [entry] = h.store.getSnapshot().recovery;
    if (failure === 'invalid JSON') {
      h.files.get(handle)!.text = '{broken';
    } else {
      h.api.openHandle.mockRejectedValueOnce(new DesktopError(failure, 'The original could not be read.'));
    }

    await h.controller.recover(entry!.id);
    await h.settle();

    expect(doc()).toEqual({ kind: 'quick', dirty: true });
    expect(h.loads().at(-1)!.text).toBe(edited());
    expect(h.recovery.get(entry!.id)?.text).toBe(edited());
    expect(h.api.saveDocument).not.toHaveBeenCalled();
    expect(h.errors).toEqual([]);
  });

  it('is offered back when the file is opened again, and comes back as unsaved changes', async () => {
    // What a crash leaves behind: a snapshot in the data folder, and no session that knows of it.
    const crashed = createHarness();
    const again = crashed.addFile('payments');
    crashed.recovery.set('f_11111111-1111-4111-8111-111111111111', {
      text: edited(),
      entry: {
        id: 'f_11111111-1111-4111-8111-111111111111',
        title: 'payments',
        updatedAt: Date.now(),
        bytes: 10,
        origin: { kind: 'file', name: 'payments', displayPath: crashed.files.get(again)!.displayPath, handle: again, baseStamp: 'v1:1' },
      },
    });
    crashed.answer(0);

    await crashed.controller.openHandle(again);
    await crashed.settle();

    expect(crashed.asked[0]!.buttons).toEqual(['Recover', 'Discard', 'Cancel']);
    expect(crashed.loads()[0]!.text).toBe(edited());
    expect(crashed.store.getSnapshot().doc).toMatchObject({ name: 'payments', dirty: true });
  });

  it('holds recovered edits to the file as it was, so saving over a file that moved on asks first', async () => {
    const crashed = createHarness();
    const handle = crashed.addFile('payments');
    crashed.files.get(handle)!.version = 2; // pulled, synced or rewritten since the crash
    crashed.recovery.set('f_44444444-4444-4444-8444-444444444444', {
      text: edited(),
      entry: {
        id: 'f_44444444-4444-4444-8444-444444444444',
        title: 'payments',
        updatedAt: Date.now(),
        bytes: 10,
        origin: { kind: 'file', name: 'payments', displayPath: crashed.files.get(handle)!.displayPath, handle, baseStamp: 'v1:1' },
      },
    });
    crashed.answer(0);

    await crashed.controller.openHandle(handle);
    await crashed.settle();

    expect(crashed.asked[0]!.message).toContain('changed on disk since then');
    expect(crashed.store.getSnapshot().doc).toMatchObject({ dirty: true, outside: 'changed' });
  });

  it('is discarded, and the saved file opened, when the user chooses that', async () => {
    const crashed = createHarness();
    const handle = crashed.addFile('payments');
    crashed.recovery.set('f_22222222-2222-4222-8222-222222222222', {
      text: edited(),
      entry: {
        id: 'f_22222222-2222-4222-8222-222222222222',
        title: 'payments',
        updatedAt: Date.now(),
        bytes: 10,
        origin: { kind: 'file', name: 'payments', displayPath: crashed.files.get(handle)!.displayPath, handle, baseStamp: 'v1:1' },
      },
    });
    crashed.answer(1);

    await crashed.controller.openHandle(handle);
    await crashed.settle();

    expect(crashed.recovery.size).toBe(0);
    expect(crashed.loads()[0]!.text).toBe(crashed.files.get(handle)!.text);
    expect(crashed.store.getSnapshot().doc).toMatchObject({ dirty: false });
  });

  /** A copy this version can't read: written by a newer one before a downgrade, say. */
  const newerCopy = (title: string) => JSON.stringify({ ...(JSON.parse(documentText(title)) as object), version: 99 });

  it('opens the file as it is on disk, keeping the copy, when the recovered changes can’t be read', async () => {
    const crashed = createHarness();
    const handle = crashed.addFile('ledger');
    const id = 'f_55555555-5555-4555-8555-555555555555';
    const copy = newerCopy('ledger');
    crashed.recovery.set(id, {
      text: copy,
      entry: { id, title: 'ledger', updatedAt: Date.now(), bytes: 10, origin: { kind: 'file', name: 'ledger', displayPath: crashed.files.get(handle)!.displayPath, handle, baseStamp: 'v1:1' } },
    });
    crashed.answer(0);

    await crashed.controller.openHandle(handle);
    await crashed.settle();

    expect(crashed.errors).toEqual([{ title: 'Couldn’t recover the unsaved changes to ledger.draftcanvas', message: expect.stringContaining('newer version') }]);
    expect(crashed.loads().map((load) => load.text)).toEqual([crashed.files.get(handle)!.text]);
    expect(crashed.store.getSnapshot().doc).toMatchObject({ name: 'ledger', dirty: false });
    expect(crashed.recovery.get(id)?.text).toBe(copy);
  });

  it('says so, and settles nothing, when a draft picked on Home can’t be read', async () => {
    const ledger = h.addFile('ledger');
    const id = 'f_66666666-6666-4666-8666-666666666666';
    h.recovery.set(id, {
      text: newerCopy('ledger'),
      entry: { id, title: 'ledger', updatedAt: Date.now(), bytes: 10, origin: { kind: 'file', name: 'ledger', displayPath: h.files.get(ledger)!.displayPath, handle: ledger, baseStamp: 'v1:1' } },
    });
    await openFile();
    h.edit(edited());
    await h.settle();

    await h.controller.recover(id);
    await h.settle();

    expect(h.errors).toEqual([{ title: 'Couldn’t recover the draft', message: expect.stringContaining('newer version') }]);
    expect(h.asked).toEqual([]);
    expect(doc()).toMatchObject({ name: 'payments', dirty: true });
    expect(h.loads()).toHaveLength(1);
    expect(h.recovery.has(id)).toBe(true);
  });

  it('does not open the file at all when the user cancels', async () => {
    const crashed = createHarness();
    const handle = crashed.addFile('payments');
    crashed.recovery.set('f_33333333-3333-4333-8333-333333333333', {
      text: edited(),
      entry: {
        id: 'f_33333333-3333-4333-8333-333333333333',
        title: 'payments',
        updatedAt: Date.now(),
        bytes: 10,
        origin: { kind: 'file', name: 'payments', displayPath: crashed.files.get(handle)!.displayPath, handle, baseStamp: 'v1:1' },
      },
    });
    crashed.answer(2);

    await crashed.controller.openHandle(handle);

    expect(crashed.loads()).toEqual([]);
    expect(crashed.recovery.size).toBe(1);
  });
});

describe('a file still on its way to the screen', () => {
  /** The editor takes a while to show a large diagram: each load is shown when the test says. */
  function slowEditor() {
    const deliver = h.link.deliver;
    let show = () => {};
    h.link.deliver = (message) => {
      const typed = message as { type?: string; text?: string; seq?: number };
      deliver(typed.type === 'draft-canvas:load' ? { ...typed, type: 'held' } : message);
      if (typed.type === 'draft-canvas:load') show = () => h.link.onOpened({ text: typed.text!, seq: typed.seq });
    };
    return () => show();
  }

  it('is not shown or reported as unsaved, and quitting does not ask about it', async () => {
    const show = slowEditor();
    await h.controller.start();
    const handle = h.addFile('payments');
    const opening = h.controller.openHandle(handle);
    await h.settle();

    expect(doc()).toMatchObject({ kind: 'file', name: 'payments', dirty: false });
    expect(h.api.reportState).toHaveBeenLastCalledWith({ kind: 'file', dirty: false, name: 'payments', handle });
    h.hostEvent({ type: 'quit-requested' });
    await h.settle();
    expect(h.asked).toEqual([]);
    expect(h.api.quitAck.mock.calls.map(([decision]) => decision)).toEqual(['working', 'ready']);

    show();
    await opening;
    expect(doc()).toMatchObject({ dirty: false });
  });

  it('is left without a question while what was reverted to is still on its way', async () => {
    const show = slowEditor();
    const handle = h.addFile('payments');
    const opening = h.controller.openHandle(handle);
    await h.settle();
    show();
    await opening;
    h.edit(edited(), 1);
    h.answer(0);
    await h.controller.revert();

    await h.controller.newQuickDraft();

    expect(h.asked.map((question) => question.title)).toEqual(['Revert to the saved payments?']);
    expect(doc()).toEqual({ kind: 'quick', dirty: false });
  });
});

describe('going back to Home', () => {
  it('asks about unsaved changes before it closes the document', async () => {
    await openFile();
    h.edit(edited());
    h.answer(2);
    await h.controller.returnHome();
    expect(h.delivered).not.toContainEqual(expect.objectContaining({ command: 'close' }));
    expect(doc()).toMatchObject({ kind: 'file' });
  });

  it('closes a clean file at once, and Home refreshes what it lists', async () => {
    await openFile();
    h.api.recentsList.mockClear();
    await h.controller.returnHome();
    await h.settle();
    expect(doc()).toEqual({ kind: 'none' });
    expect(h.api.reportState).toHaveBeenLastCalledWith({ kind: 'none', dirty: false });
    expect(h.api.recentsList).toHaveBeenCalled();
  });

  it('still hears about it when the app closes the document on its own', async () => {
    await openFile();
    h.link.onMessage({ type: 'draft-canvas:closed' });
    expect(doc()).toEqual({ kind: 'none' });
  });

  it('hears a close of the load on screen, not of one it has since replaced', async () => {
    await openFile();
    await h.controller.newQuickDraft();
    await h.settle();

    // Back's close of `payments` (load 1), drawn slowly, arriving after ⌘N sent the Quick Draft (load 2).
    h.link.onMessage({ type: 'draft-canvas:closed', seq: 1 });
    expect(doc()).toEqual({ kind: 'quick', dirty: false });
    h.edit(edited('Quick Draft'), 2);
    expect(doc()).toEqual({ kind: 'quick', dirty: true });

    h.link.onMessage({ type: 'draft-canvas:closed', seq: 2 });
    expect(doc()).toEqual({ kind: 'none' });
  });
});

describe('quitting', () => {
  it('goes ahead when nothing is open or unsaved', async () => {
    await h.controller.start();
    h.hostEvent({ type: 'quit-requested' });
    await h.settle();
    expect(h.api.quitAck).toHaveBeenCalledWith('ready');
  });

  it('says it is working before it flushes, so a slow flush is not taken for a hung page', async () => {
    await h.controller.start();
    h.hostEvent({ type: 'quit-requested' });
    await h.settle();
    expect(h.api.quitAck.mock.calls[0]?.[0]).toBe('working');
  });

  it('never asks about a Quick Draft, and keeps it', async () => {
    await h.controller.newQuickDraft();
    await h.settle();
    h.edit(edited('Quick Draft'));
    await h.controller.start();

    h.hostEvent({ type: 'quit-requested' });
    await h.settle();

    expect(h.asked).toEqual([]);
    expect(h.recovery.size).toBe(1);
    expect(h.api.quitAck).toHaveBeenCalledWith('ready');
  });

  it.each(['quit-requested', 'update-requested'] as const)('cancels %s when its Quick Draft cannot be kept', async (type) => {
    await h.controller.newQuickDraft();
    h.edit(edited('Quick Draft'));
    await h.controller.start();
    h.api.recoveryWrite.mockRejectedValueOnce(new DesktopError('DiskFull', 'The disk is full.'));

    h.hostEvent({ type });
    await h.settle();

    expect(doc()).toEqual({ kind: 'quick', dirty: true, recovery: 'failing' });
    expect(h.api.quitAck.mock.calls.map(([decision]) => decision)).toEqual(['working', 'cancel']);
    expect(h.errors).toEqual([{ title: 'Couldn’t keep the draft', message: 'The disk is full.' }]);
  });

  it('asks about a file with unsaved changes, after keeping a copy of them', async () => {
    await openFile();
    h.edit(edited());
    await h.controller.start();
    h.answer(2);

    h.hostEvent({ type: 'quit-requested' });
    await h.settle();

    expect(h.recovery.size).toBe(1);
    expect(h.api.quitAck.mock.calls.map(([decision]) => decision)).toEqual(['working', 'prompting', 'cancel']);
  });

  it('saves and then quits when told to save', async () => {
    const handle = await openFile();
    h.edit(edited());
    await h.controller.start();
    h.answer(0);

    h.hostEvent({ type: 'quit-requested' });
    await h.settle();

    expect(h.files.get(handle)!.text).toBe(edited());
    expect(h.api.quitAck.mock.calls.map(([decision]) => decision)).toEqual(['working', 'prompting', 'ready']);
  });

  it('quits, dropping the changes and their copy, when told not to save', async () => {
    await openFile();
    h.edit(edited());
    await h.controller.start();
    h.answer(1);

    h.hostEvent({ type: 'quit-requested' });
    await h.settle();

    expect(h.recovery.size).toBe(0);
    expect(h.api.quitAck.mock.calls.map(([decision]) => decision)).toEqual(['working', 'prompting', 'ready']);
  });
});

describe.each(['window-focused', 'disk-changed'] as const)('disk reconciliation on %s', (eventType) => {
  it('reloads a clean file that changed on disk, and says so', async () => {
    const handle = await openFile();
    const file = h.files.get(handle)!;
    file.text = documentText('Edited in another app');
    file.version += 1;
    await h.controller.start();

    h.hostEvent({ type: eventType });
    await h.settle();

    expect(h.loads().at(-1)!.text).toBe(file.text);
    expect(h.notices[0]).toContain('was changed outside Draft Canvas');
  });

  it('adopts a file whose timestamp moved but whose content did not, without reloading or saying so', async () => {
    const handle = await openFile();
    const file = h.files.get(handle)!;
    file.version += 1;
    await h.controller.start();

    h.hostEvent({ type: eventType });
    await h.settle();

    expect(h.loads()).toHaveLength(1);
    expect(h.notices).toHaveLength(0);
    expect(doc()).toMatchObject({ dirty: false });
    expect((doc() as { outside?: string }).outside).toBeUndefined();
    h.edit(edited());
    await h.controller.save();
    expect(h.api.saveDocument.mock.calls[0]![2]).toBe('v1:2');
  });

  it('leaves unsaved work on screen and flags the file instead', async () => {
    const handle = await openFile();
    h.edit(edited());
    const file = h.files.get(handle)!;
    file.text = documentText('Edited in another app');
    file.version += 1;
    await h.controller.start();

    h.hostEvent({ type: eventType });
    await h.settle();

    expect(h.loads()).toHaveLength(1);
    expect(doc()).toMatchObject({ dirty: true, outside: 'changed' });
  });

  it('keeps an edit made while the changed file is being read', async () => {
    const handle = await openFile();
    h.files.get(handle)!.text = documentText('Edited in another app');
    h.files.get(handle)!.version += 1;
    await h.controller.start();
    const open = h.api.openHandle.getMockImplementation()!;
    let finish!: () => void;
    h.api.openHandle.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return open(...args);
    });
    h.hostEvent({ type: eventType });
    await h.settle();
    h.edit(edited('New work'));
    finish();
    await h.settle();
    expect(h.loads()).toHaveLength(1);
    expect(doc()).toMatchObject({ dirty: true, outside: 'changed' });
  });

  it('does not reload the previous file after switching to another one', async () => {
    const handle = await openFile();
    h.files.get(handle)!.version += 1;
    await h.controller.start();
    const open = h.api.openHandle.getMockImplementation()!;
    let finish!: () => void;
    h.api.openHandle.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return open(...args);
    });
    h.hostEvent({ type: eventType });
    await h.settle();
    const other = h.addFile('Other');
    await h.controller.openHandle(other);
    await h.settle();
    finish();
    await h.settle();
    expect(h.loads()).toHaveLength(2);
    expect(h.loads().at(-1)!.text).toBe(h.files.get(other)!.text);
    expect(doc()).toMatchObject({ name: 'Other', dirty: false });
  });

  it('says once when the file has gone', async () => {
    const handle = await openFile();
    h.files.delete(handle);
    await h.controller.start();

    h.hostEvent({ type: eventType });
    await h.settle();
    h.hostEvent({ type: eventType });
    await h.settle();

    expect(doc()).toMatchObject({ outside: 'missing' });
    expect(h.notices.filter((notice) => notice.includes('moved or deleted'))).toHaveLength(1);
  });

  it('asks nothing of the disk while Home is showing a folder', async () => {
    await h.controller.start();
    h.hostEvent({ type: eventType });
    await h.settle();
    expect(h.api.checkStamp).not.toHaveBeenCalled();
  });
});

describe('from the app', () => {
  it('turns ⌘S into a save, and ⌘⇧S into Save As', async () => {
    await openFile();
    h.edit(edited());
    h.saveAsTo(null);

    h.link.onMessage({ type: 'draft-canvas:save', saveAs: false });
    await h.settle();
    expect(h.api.saveDocument).toHaveBeenCalledTimes(1);

    h.edit(edited('Again'));
    h.link.onMessage({ type: 'draft-canvas:save', saveAs: true });
    await h.settle();
    expect(h.api.saveAs).toHaveBeenCalledTimes(1);
  });

  it('opens a link in the browser', async () => {
    h.link.onMessage({ type: 'draft-canvas:open-external', url: 'https://example.com' });
    expect(h.api.openExternal).toHaveBeenCalledWith('https://example.com');
  });

  it('runs the native Edit menu through the app', async () => {
    await h.controller.start();
    h.hostEvent({ type: 'menu', command: 'undo' });
    h.hostEvent({ type: 'menu', command: 'select-all' });
    await h.settle();
    expect(h.ui.editCommand).toHaveBeenNthCalledWith(1, 'undo');
    expect(h.ui.editCommand).toHaveBeenNthCalledWith(2, 'select-all');
  });

  it('runs the diagram’s menu items (Commands, Arrange, Find and Replace, Canvas Settings) only with a diagram open', async () => {
    await h.controller.start();
    h.store.update({ doc: { kind: 'none' } });
    h.hostEvent({ type: 'menu', command: 'arrange' });
    await h.settle();
    expect(h.ui.canvasCommand).not.toHaveBeenCalled();

    await h.controller.newQuickDraft();
    await h.settle();
    for (const command of ['commands', 'arrange', 'find-replace', 'canvas-settings'] as const) h.hostEvent({ type: 'menu', command });
    await h.settle();
    expect(vi.mocked(h.ui.canvasCommand).mock.calls.map(([command]) => command)).toEqual(['commands', 'arrange', 'find-replace', 'canvas-settings']);
  });
});

describe('a setting or a change on Home the shell refuses', () => {
  it('says why, rather than going back without a word', async () => {
    const id = 'q_77777777-7777-4777-8777-777777777777';
    h.recovery.set(id, { text: documentText('Sketch'), entry: { id, title: 'Sketch', updatedAt: Date.now(), bytes: 10, origin: { kind: 'quick' } } });
    await h.controller.start();
    const refusal = () => new DesktopError('Io', 'Draft Canvas couldn’t write to its data folder.');
    h.api.settingsSet.mockRejectedValueOnce(refusal()).mockRejectedValueOnce(refusal());
    h.api.recentsRemove.mockRejectedValueOnce(refusal());
    h.api.recentsClear.mockRejectedValueOnce(refusal());
    h.api.recoveryDiscard.mockRejectedValueOnce(refusal());
    h.answer(0);

    await h.controller.setCloseBehavior('tray');
    await h.controller.setAutoCheckUpdates(false);
    await h.controller.forgetRecent('h_9');
    await h.controller.clearRecents();
    await h.controller.discardRecovery(id);

    expect(h.errors).toEqual(
      [
        'Couldn’t change what closing the window does',
        'Couldn’t change checking for updates',
        'Couldn’t remove it from Recent',
        'Couldn’t clear Recent',
        'Couldn’t discard the draft',
      ].map((title) => ({ title, message: 'Draft Canvas couldn’t write to its data folder.' })),
    );
    expect(h.store.getSnapshot().settings).toEqual({ closeBehavior: 'ask', autoCheckUpdates: true, sourceEditor: 'none' });
    expect(h.store.getSnapshot().recovery.map((entry) => entry.id)).toEqual([id]);
  });
});

describe('start-up', () => {
  it('shows recents and what was left unsaved, and opens nothing on its own', async () => {
    h.api.recentsList.mockResolvedValueOnce([{ handle: 'h_9', kind: 'file', name: 'old', displayPath: '~/old.draftcanvas', lastOpenedMs: 1 }]);
    await h.controller.start();
    expect(h.store.getSnapshot()).toMatchObject({ ready: true, platform: 'macos', recents: [expect.objectContaining({ name: 'old' })] });
    expect(h.loads()).toEqual([]);
  });
});

describe('a file an agent changed while it was closed', () => {
  // Opened, it is shown as it was before the change and the change is applied on top, as one undo
  // step. The file on disk already holds the change the whole time: a ⌘S while the editor was still
  // applying it wrote the "before" over the agent's change, and the screen then showed it as saved.
  it('is not written over by a save made while the change is still being put on screen', async () => {
    await h.controller.start();
    const before = documentText('orders');
    const after = edited('orders');
    const handle = h.addFile('orders', after);
    rememberPendingWrite(1, { title: 'orders', before, after });
    confirmWrite(1, '~/work/orders.draftcanvas', 'v1:1');
    const asked: { id: number; kind: string }[] = [];
    const deliver = h.link.deliver;
    h.link.deliver = (message) => {
      const typed = message as { type?: string; command?: string; id?: number; request?: { kind: string } };
      if (typed.type === 'draft-canvas:command' && typed.command === 'agent') {
        asked.push({ id: typed.id!, kind: typed.request!.kind });
        return;
      }
      deliver(message);
    };
    const opening = h.controller.openHandle(handle);
    await h.settle();
    expect(asked.map((a) => a.kind)).toEqual(['snapshot']);

    await h.controller.save();
    expect(h.api.saveDocument).not.toHaveBeenCalled();
    expect(doc()).toMatchObject({ dirty: false });

    h.link.onMessage({
      type: 'draft-canvas:agent',
      id: asked[0]!.id,
      reply: { kind: 'snapshot', file: createDocument('orders'), revision: 'r1', path: [], selection: { nodes: [], edges: [] } },
    });
    await h.settle();
    expect(asked.map((a) => a.kind)).toEqual(['snapshot', 'commit']);
    h.edit(after);
    h.link.onMessage({ type: 'draft-canvas:agent', id: asked[1]!.id, reply: { kind: 'committed', revision: 'r2' } });
    await opening;
    await h.settle();
    expect(h.files.get(handle)!.text).toBe(after);
    expect(doc()).toMatchObject({ dirty: false });
  });
});
