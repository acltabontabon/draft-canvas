import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { overviewOf } from '../../src/agent/discovered';
import type { DesktopApi, PendingSourceDocument } from '../../src/desktop/api';
import { CLOSED_LOOKS, lookAtClosedDiagrams } from '../../src/desktop/closedSources';
import { sourceKeyOf } from '../../src/desktop/sources';
import { PROVIDERS, type Snapshot } from '../../src/discovery';
import type { DraftDocument } from '../../src/document/types';
import { serializeDocument } from '../../src/export/project';
import { __setDiscoveryWorker } from '../../src/sources/discoveryClient';
import { __resetSourcesDbForTests, listAwareness, listBaselines, saveBaseline } from '../../src/sources/storage';
import { __resetSourcesStore } from '../../src/store/sourcesStore';
import { drawn, read, READ_TIMEOUT, SHOP, SOURCE, tokensOf } from '../living/support';
import { inlineWorker } from '../sources/support';

/**
 * Home's look at closed diagrams whose sources changed: the shell names them, each is read and
 * compared without being opened, and what is waiting is told to the library and back to the shell.
 */

const PATH = '/Users/someone/shop/docs/shop.draftcanvas';
const KEY = sourceKeyOf({ kind: 'file', path: PATH });
const BRANCH = 'a'.repeat(32);
const ORDER_EMAILS = 'notifications/src/main/java/com/shop/notifications/email/OrderEmails.java';

const withTopic = (files: Record<string, string>): Record<string, string> => ({
  ...files,
  [ORDER_EMAILS]: files[ORDER_EMAILS]!.replace('    @KafkaListener(topics = "payments.settled"', '    @KafkaListener(topics = "fraud.flagged.v1", groupId = "notifications")\n    public void flagged(String orderId) {\n    }\n\n    @KafkaListener(topics = "payments.settled"'),
});

let base: Snapshot;
let diagram: DraftDocument;

beforeAll(async () => {
  base = await read(SHOP());
  diagram = drawn(base, { facts: overviewOf(base), links: base.links.map((link) => link.id) });
}, READ_TIMEOUT);

type ClosedApi = Pick<DesktopApi, 'sourcePending' | 'peekDocument' | 'sourceObserve' | 'sourceNote' | 'sourceList' | 'sourceRead'>;

/** The shell, with one closed diagram whose folder holds `files` now. */
function shell(files: Record<string, string>, named: PendingSourceDocument[] = [{ doc: 'h_doc', displayPath: PATH, sources: [{ id: SOURCE.id, handle: 'h_src', scope: '', tree: '0'.repeat(32) }] }]) {
  const tokens = tokensOf(files);
  const api = {
    sourcePending: vi.fn(async (_limit: number) => named),
    peekDocument: vi.fn(async (_handle: string) => serializeDocument(diagram) as string | null),
    sourceObserve: vi.fn(async () => ({
      state: 'off',
      root: 'f'.repeat(32),
      tree: 'c'.repeat(32),
      context: { kind: 'branch', token: BRANCH },
      unchanged: false,
      listing: { paths: tokens.map(([path]) => path), truncated: false, tokens: tokens.map(([, token]) => token) },
    })),
    sourceList: vi.fn(async () => ({ paths: Object.keys(files).sort(), truncated: false })),
    sourceRead: vi.fn(async (_doc: unknown, _handle: string, path: string) => (path in files ? { status: 'ok' as const, text: files[path]! } : { status: 'missing' as const })),
    sourceNote: vi.fn(async () => {}),
  };
  return api as typeof api & ClosedApi;
}

const reviewed = () => saveBaseline(KEY, SOURCE.id, { context: BRANCH, origin: 'first-read', at: 1, snapshot: base, files: tokensOf(SHOP()), moves: [] });

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  __resetSourcesDbForTests();
  __resetSourcesStore();
  __setDiscoveryWorker(() => inlineWorker(PROVIDERS));
});

afterEach(() => {
  __setDiscoveryWorker(null);
});

describe('closed diagrams on Home', () => {
  it('reads a closed diagram the shell names and says what is waiting, without opening it', async () => {
    expect(await reviewed()).toBe(true);
    const api = shell(withTopic(SHOP()));
    expect(await lookAtClosedDiagrams(api, () => true)).toBe(true);
    // Asked for by a count alone, looked at and never opened, and the answer kept for the tile.
    expect(api.sourcePending).toHaveBeenCalledWith(CLOSED_LOOKS);
    expect(api.peekDocument).toHaveBeenCalledWith('h_doc');
    expect(api.sourceObserve).toHaveBeenCalledWith({ handle: 'h_doc' }, 'h_src', undefined, undefined);
    expect((await listAwareness()).get(KEY)).toMatchObject({ pending: 1, uncertain: 0 });
    expect(api.sourceNote).toHaveBeenCalledWith({ handle: 'h_doc' }, 'h_src', { tree: 'c'.repeat(32), pending: 1, uncertain: 0 });
    // The baseline is the one that was reviewed, and the only one.
    expect((await listBaselines(KEY, SOURCE.id)).map((info) => [info.context, info.origin])).toEqual([[BRANCH, 'first-read']]);
  });

  it('notes a folder never reviewed on this device, and compares nothing', async () => {
    const api = shell(withTopic(SHOP()));
    expect(await lookAtClosedDiagrams(api, () => true)).toBe(true);
    expect(api.sourceRead).not.toHaveBeenCalled();
    expect(api.sourceNote).toHaveBeenCalledWith({ handle: 'h_doc' }, 'h_src', { tree: 'c'.repeat(32), pending: 0, uncertain: 0 });
    expect(await listBaselines(KEY, SOURCE.id)).toEqual([]);
  });

  it('asks nothing while a diagram is open, and stops reading once one opens', async () => {
    await reviewed();
    const away = shell(withTopic(SHOP()));
    expect(await lookAtClosedDiagrams(away, () => false)).toBe(false);
    expect(away.sourcePending).not.toHaveBeenCalled();

    const api = shell(withTopic(SHOP()));
    let home = true;
    api.sourceRead.mockImplementationOnce(async () => {
      home = false;
      return { status: 'ok' as const, text: '' };
    });
    await lookAtClosedDiagrams(api, () => home);
    // The first file was being read when the diagram opened: nothing after it is read, and nothing is said.
    expect(api.sourceRead).toHaveBeenCalledTimes(1);
    expect(api.sourceNote).not.toHaveBeenCalled();
    expect((await listAwareness()).get(KEY)).toBeUndefined();
  });

  it('has nothing to say when the shell names nothing, fails, or cannot show the diagram', async () => {
    await reviewed();
    expect(await lookAtClosedDiagrams(shell(SHOP(), []), () => true)).toBe(false);
    const failing = shell(SHOP());
    failing.sourcePending.mockRejectedValueOnce(new Error('C:\\Users\\someone\\secret'));
    expect(await lookAtClosedDiagrams(failing, () => true)).toBe(false);
    const gone = shell(withTopic(SHOP()));
    gone.peekDocument.mockResolvedValue(null);
    await lookAtClosedDiagrams(gone, () => true);
    expect(gone.sourceObserve).not.toHaveBeenCalled();
    expect(gone.sourceNote).not.toHaveBeenCalled();
  });

  it('looks at no more than a few in one go, and takes no scope that leads out', async () => {
    await reviewed();
    const many = Array.from({ length: CLOSED_LOOKS + 3 }, (_, index) => ({ doc: `h_doc${index}`, displayPath: `${PATH}.${index}`, sources: [{ id: SOURCE.id, handle: `h_src${index}`, scope: index === 0 ? '../elsewhere' : '', tree: '0'.repeat(32) }] }));
    const api = shell(SHOP(), many);
    await lookAtClosedDiagrams(api, () => true);
    expect(api.peekDocument).toHaveBeenCalledTimes(CLOSED_LOOKS);
    expect(api.sourceObserve).toHaveBeenCalledTimes(CLOSED_LOOKS - 1);
  });
});

describe('when Home looks', () => {
  it('asks the shell at Home, once at a time and not again at once, and never while a diagram is open', async () => {
    const { createHarness, documentText } = await import('./harness');
    const h = createHarness();
    await h.controller.start();
    const asked = () => h.api.sourcePending.mock.calls.length;
    const looked = async () => vi.waitFor(() => expect(asked()).toBeGreaterThan(0));

    h.controller.lookAtClosedSources();
    h.controller.lookAtClosedSources();
    await looked();
    await h.settle();
    expect(asked()).toBe(1);
    // Home shown again a moment later: the folders were just looked at.
    h.controller.lookAtClosedSources();
    await h.settle();
    expect(asked()).toBe(1);
    // The shell says a folder of a closed diagram changed: looked at again, whatever the gap.
    h.hostEvent({ type: 'sources-changed', handles: [], others: true });
    await vi.waitFor(() => expect(asked()).toBe(2));
    await h.settle();

    const handle = h.addFile('/work/open.draftcanvas', documentText('Open'));
    await h.controller.openHandle(handle);
    h.controller.lookAtClosedSources(true);
    h.hostEvent({ type: 'sources-changed', handles: [], others: true });
    await h.settle();
    expect(asked()).toBe(2);
  });
});
