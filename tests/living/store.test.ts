import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { overviewOf } from '../../src/agent/discovered';
import { memoryReader, PROVIDERS, type Snapshot } from '../../src/discovery';
import type { DraftDocument } from '../../src/document/types';
import { serializeDocument } from '../../src/export/project';
import type { ObservedSource, SourceAccess } from '../../src/sources/access';
import { __setDiscoveryWorker } from '../../src/sources/discoveryClient';
import { setSourceAccess } from '../../src/sources/reach';
import { __resetSourcesDbForTests, listBaselines } from '../../src/sources/storage';
import { useCollabStore } from '../../src/store/collabStore';
import { __resetClipboardSync, __resetInteraction, fileOf, useEditorStore } from '../../src/store/editorStore';
import { __resetAnalysis, analyseSource, openKey } from '../../src/store/living/analyse';
import { applyRecords, keepAsDrawn, putOffForLater } from '../../src/store/living/actions';
import { closeEvidenceLens, lensFor, openEvidenceLens } from '../../src/store/living/lens';
import { readLens } from '../../src/store/living/lensRead';
import { resetLiving, useLivingStore } from '../../src/store/livingStore';
import { __resetSourcesStore } from '../../src/store/sourcesStore';
import { useUiStore } from '../../src/store/uiStore';
import { inlineWorker } from '../sources/support';
import { drawn, nodesOf, read, READ_TIMEOUT, SHOP, SOURCE, tokensOf } from './support';

/** Living Architecture on the page: it reads on its own, and changes the diagram only when the person says so. */

const ORDER_EMAILS = 'notifications/src/main/java/com/shop/notifications/email/OrderEmails.java';
const BRANCH_A = 'a'.repeat(32);
const BRANCH_B = 'b'.repeat(32);

let base: Snapshot;
let diagram: DraftDocument;

beforeAll(async () => {
  base = await read(SHOP());
  diagram = drawn(base, { facts: overviewOf(base), links: base.links.map((link) => link.id) });
}, READ_TIMEOUT);

/** A folder as the shell would observe it: tokens from the bytes, a tree of them, and a line of work. */
function shell(initial: Record<string, string>) {
  const state = { files: { ...initial }, branch: BRANCH_A, commit: '1'.repeat(40), busy: false };
  const treeOf = (): string => tokensOf(state.files).map(([path, token]) => `${path}:${token}`).join('|').length.toString(16).padStart(8, '0').repeat(4).slice(0, 24) + (tokensOf(state.files).reduce((sum, [, token]) => (sum + parseInt(token.slice(0, 7), 16)) % 0xffffffff, 0) >>> 0).toString(16).padStart(8, '0');
  const observe = vi.fn(async (_diagram: string, _source: string, _scope: string, known?: string): Promise<ObservedSource> => {
    const tree = treeOf();
    const context = state.busy ? { kind: 'busy' as const, token: '' } : { kind: 'branch' as const, token: state.branch };
    const base = { state: 'watching' as const, root: 'f'.repeat(32), tree, context, revision: { commit: state.commit } };
    if (known === tree) return { ...base, unchanged: true };
    return { ...base, unchanged: false, files: tokensOf(state.files), reader: memoryReader({ ...state.files }) };
  });
  const access: SourceAccess = {
    connect: vi.fn(async () => ({ name: 'shop' })),
    reconnect: vi.fn(async () => ({ name: 'shop', commit: 'unknown' as const })),
    open: vi.fn(async () => ({ reader: memoryReader({ ...state.files }), revision: { commit: state.commit } })),
    setScope: vi.fn(async () => true),
    forget: vi.fn(async () => {}),
    observe,
    note: vi.fn(async () => {}),
  };
  return { state, access, observe };
}

function open(doc: DraftDocument): void {
  __resetInteraction();
  __resetClipboardSync();
  useEditorStore.setState({ document: doc, outer: null, path: [], history: { past: [], future: [] }, selection: { nodes: [], edges: [] }, revision: 0 });
  resetLiving(openKey());
}

const withTopic = (files: Record<string, string>): Record<string, string> => ({
  ...files,
  [ORDER_EMAILS]: files[ORDER_EMAILS]!.replace('    @KafkaListener(topics = "payments.settled"', '    @KafkaListener(topics = "fraud.flagged.v1", groupId = "notifications")\n    public void flagged(String orderId) {\n    }\n\n    @KafkaListener(topics = "payments.settled"'),
});

const records = () => useLivingStore.getState().bySource[SOURCE.id]?.drift?.records ?? [];
const fileBytes = () => serializeDocument(fileOf(useEditorStore.getState()));

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  __resetSourcesDbForTests();
  __resetSourcesStore();
  __resetAnalysis();
  useUiStore.setState({ readOnly: null, sourceLens: null, livingReview: null, livingPreview: null });
  useCollabStore.setState({ role: 'off', status: 'idle' });
  __setDiscoveryWorker(() => inlineWorker(PROVIDERS));
  open(diagram);
});

afterEach(() => {
  __setDiscoveryWorker(null);
  setSourceAccess(null);
});

describe('reading on its own', () => {
  it('keeps the first complete reading as the baseline and changes nothing in the diagram', async () => {
    const { access } = shell(SHOP());
    setSourceAccess(access);
    const before = fileBytes();
    expect(await analyseSource(SOURCE.id)).toBe('compared');
    expect(fileBytes()).toBe(before);
    expect(useEditorStore.getState().revision).toBe(0);
    expect(useEditorStore.getState().history.past).toHaveLength(0);
    const held = useLivingStore.getState().bySource[SOURCE.id]!;
    expect(held.standing).toBe('first-read');
    expect(held.freshness).toBe('checked');
    expect((await listBaselines(openKey(), SOURCE.id)).map((info) => info.origin)).toEqual(['first-read']);
  });

  it('observes cheaply when nothing changed, and reads nothing again', async () => {
    const { access, observe } = shell(SHOP());
    setSourceAccess(access);
    await analyseSource(SOURCE.id);
    expect(await analyseSource(SOURCE.id)).toBe('unchanged');
    expect(observe).toHaveBeenCalledTimes(2);
    expect(access.open).not.toHaveBeenCalled();
  });

  it('says what is new once the source changes, and still changes nothing', async () => {
    const folder = shell(SHOP());
    setSourceAccess(folder.access);
    await analyseSource(SOURCE.id);
    folder.state.files = withTopic(folder.state.files);
    const before = fileBytes();
    await analyseSource(SOURCE.id);
    expect(records().map((record) => record.says)).toEqual(['“fraud.flagged.v1” is new in shop.']);
    expect(useLivingStore.getState().pending).toBe(1);
    expect(fileBytes()).toBe(before);
  });

  it('is off for a collaborator', async () => {
    setSourceAccess(shell(SHOP()).access);
    useCollabStore.setState({ role: 'guest', status: 'live' });
    expect(await analyseSource(SOURCE.id)).toBe('off');
  });

  it('drops a result for a diagram that is no longer open', async () => {
    const folder = shell(SHOP());
    setSourceAccess(folder.access);
    const pending = analyseSource(SOURCE.id);
    open({ ...diagram, metadata: { ...diagram.metadata, id: 'd_another0000' } });
    expect(await pending).toBe('dropped');
    expect(useLivingStore.getState().bySource).toEqual({});
  });
});

describe('the person\'s choices', () => {
  async function withNewTopic() {
    const folder = shell(SHOP());
    setSourceAccess(folder.access);
    await analyseSource(SOURCE.id);
    folder.state.files = withTopic(folder.state.files);
    await analyseSource(SOURCE.id);
    return folder;
  }

  it('applies as one undo step, and undoing brings the same record back', async () => {
    await withNewTopic();
    const record = records()[0]!;
    const outcome = await applyRecords(SOURCE.id, [record.id]);
    expect(outcome).toMatchObject({ done: true });
    expect(useEditorStore.getState().history.past).toHaveLength(1);
    expect(nodesOf(fileOf(useEditorStore.getState())).some((node) => node.text === 'fraud.flagged.v1')).toBe(true);
    expect(records().filter((entry) => entry.id === record.id)).toEqual([]);
    useEditorStore.getState().undo();
    await analyseSource(SOURCE.id, { snapshot: useLivingStore.getState().bySource[SOURCE.id]!.current! });
    expect(records().find((entry) => entry.id === record.id)).toEqual(record);
  });

  it('refuses when the source changed after the change was worked out, and changes nothing', async () => {
    const folder = await withNewTopic();
    const record = records()[0]!;
    folder.state.files = { ...folder.state.files, [ORDER_EMAILS]: `${folder.state.files[ORDER_EMAILS]}\n// edited again\n` };
    const before = fileBytes();
    expect(await applyRecords(SOURCE.id, [record.id])).toEqual({ done: false, refused: 'The source changed while this was open. Nothing was changed.' });
    expect(fileBytes()).toBe(before);
  });

  it('refuses while something is being dragged', async () => {
    await withNewTopic();
    const record = records()[0]!;
    useEditorStore.getState().beginInteraction('Move');
    const before = fileBytes();
    expect(await applyRecords(SOURCE.id, [record.id])).toEqual({ done: false, refused: 'Something is being dragged on the canvas.' });
    useEditorStore.getState().endInteraction();
    expect(fileBytes()).toBe(before);
  });

  it('puts something off for later on this device without changing the diagram, and counts it no more', async () => {
    await withNewTopic();
    const record = records()[0]!;
    const before = fileBytes();
    expect((await putOffForLater(SOURCE.id, record.id)).done).toBe(true);
    expect(fileBytes()).toBe(before);
    expect(useLivingStore.getState().pending).toBe(0);
    expect(records()[0]!.later).toBe(true);
  });

  it('keeps as drawn in the file, as one undo step', async () => {
    const folder = shell(SHOP());
    setSourceAccess(folder.access);
    await analyseSource(SOURCE.id);
    folder.state.files = {
      ...folder.state.files,
      'payments-service/src/main/resources/application.properties': folder.state.files['payments-service/src/main/resources/application.properties']!.replace('spring.application.name=payments-service', 'spring.application.name=payments'),
    };
    await analyseSource(SOURCE.id);
    const record = records().find((entry) => entry.kind === 'part-changed')!;
    expect((await keepAsDrawn(SOURCE.id, record.id)).done).toBe(true);
    expect(useEditorStore.getState().history.past).toHaveLength(1);
    const kept = nodesOf(fileOf(useEditorStore.getState())).find((node) => node.id === record.subjects[0]!.id)!;
    expect(kept.kept).toEqual(['name']);
    expect(records().some((entry) => entry.id === record.id)).toBe(false);
  });
});

describe('the Evidence lens', () => {
  const renamed = async () => {
    const folder = shell(SHOP());
    setSourceAccess(folder.access);
    await analyseSource(SOURCE.id);
    folder.state.files = {
      ...folder.state.files,
      'payments-service/src/main/resources/application.properties': folder.state.files['payments-service/src/main/resources/application.properties']!.replace('spring.application.name=payments-service', 'spring.application.name=payments'),
    };
    await analyseSource(SOURCE.id);
    return records().find((entry) => entry.kind === 'part-changed')!;
  };
  const lensNow = () => lensFor(fileOf(useEditorStore.getState()), useLivingStore.getState().bySource, useLivingStore.getState().lens);

  it('is the person\'s to turn on, shares the bar\'s place with a review, and changes nothing', async () => {
    const record = await renamed();
    const before = fileBytes();
    expect(useUiStore.getState().sourceLens).toBeNull();
    useUiStore.getState().setLivingReview({ sourceId: SOURCE.id, recordId: record.id, show: 'proposed' });
    expect(openEvidenceLens()).toBe(true);
    expect(useUiStore.getState().sourceLens).toEqual({});
    expect(useUiStore.getState().livingReview).toBeNull();
    await readLens();
    const mark = lensNow().marks.find((entry) => entry.subject.id === record.subjects[0]!.id)!;
    expect(mark.reading).toBe('differs');
    expect(mark.says).toEqual([record.says]);
    // A view: the diagram, its history and what is waiting are as they were.
    expect(fileBytes()).toBe(before);
    expect(useEditorStore.getState().history.past).toHaveLength(0);
    expect(useLivingStore.getState().pending).toBe(1);
    useUiStore.getState().setLivingReview({ sourceId: SOURCE.id, recordId: record.id, show: 'proposed' });
    expect(useUiStore.getState().sourceLens).toBeNull();
    closeEvidenceLens();
    expect(useUiStore.getState().sourceLens).toBeNull();
  });

  it('still reads and compares what was kept as drawn, without offering it', async () => {
    const record = await renamed();
    expect((await keepAsDrawn(SOURCE.id, record.id)).done).toBe(true);
    expect(records().some((entry) => entry.id === record.id)).toBe(false);
    openEvidenceLens();
    await readLens();
    const mark = lensNow().marks.find((entry) => entry.subject.id === record.subjects[0]!.id)!;
    // Working the records out again on the reading in hand stays on the line of work it was read on.
    expect(useLivingStore.getState().bySource[SOURCE.id]!.context).toBe(BRANCH_A);
    expect((await listBaselines(openKey(), SOURCE.id)).map((info) => info.context)).toEqual([BRANCH_A]);
    expect(mark.kept).toEqual(['name']);
    expect(mark.says).toEqual([]);
    expect(mark.held).toEqual([record.says]);
    expect(mark.reading).toBe('differs');
    expect(lensNow().heldBack).toBe(1);
    // Held back, never waiting: nothing is counted for it.
    expect(useLivingStore.getState().pending).toBe(0);
    closeEvidenceLens();
  });

  it('works nothing out while it is off, and is not offered where Living Architecture is off', async () => {
    await renamed();
    await readLens();
    expect(useLivingStore.getState().lens).toEqual({});
    useCollabStore.setState({ role: 'guest', status: 'live' });
    expect(openEvidenceLens()).toBe(false);
    expect(useUiStore.getState().sourceLens).toBeNull();
  });

  it('keeps the lens it had through a drag, and lets go of what it read with the diagram', async () => {
    await renamed();
    openEvidenceLens();
    await readLens();
    const lens = lensNow();
    expect(lensNow()).toBe(lens);
    expect(Object.keys(useLivingStore.getState().lens)).toEqual([SOURCE.id]);
    resetLiving(openKey());
    expect(useLivingStore.getState().lens).toEqual({});
    closeEvidenceLens();
  });
});

describe('lines of work', () => {
  it('compares nothing on another branch at another commit, and finds what was waiting on return', async () => {
    const folder = shell(SHOP());
    setSourceAccess(folder.access);
    await analyseSource(SOURCE.id);
    folder.state.files = withTopic(folder.state.files);
    await analyseSource(SOURCE.id);
    const waiting = records().map((record) => record.id);
    expect(waiting).toHaveLength(1);

    // Another branch, at another commit, with a store gone: nothing is said.
    folder.state.branch = BRANCH_B;
    folder.state.commit = '2'.repeat(40);
    folder.state.files = { ...SHOP(), 'payments-service/build.gradle.kts': '' };
    await analyseSource(SOURCE.id);
    expect(useLivingStore.getState().bySource[SOURCE.id]!.standing).toBe('other');
    expect(records()).toEqual([]);
    expect(useLivingStore.getState().pending).toBe(0);

    // Back on the first branch: what was waiting is there again.
    folder.state.branch = BRANCH_A;
    folder.state.commit = '1'.repeat(40);
    folder.state.files = withTopic(SHOP());
    await analyseSource(SOURCE.id);
    expect(records().map((record) => record.id)).toEqual(waiting);
  });

  it('carries the baseline to a branch made at the same commit, and says nothing of it', async () => {
    const folder = shell(SHOP());
    setSourceAccess(folder.access);
    await analyseSource(SOURCE.id);
    folder.state.branch = BRANCH_B;
    await analyseSource(SOURCE.id);
    expect(useLivingStore.getState().bySource[SOURCE.id]!.standing).toBe('carried');
    expect(records().filter((record) => record.certainty !== 'unknown')).toEqual([]);
  });

  it('compares nothing on a branch at the commit an older baseline was kept at, once the first branch moved on', async () => {
    const folder = shell(SHOP());
    setSourceAccess(folder.access);
    await analyseSource(SOURCE.id);
    // The first branch moves on to another commit with something new; its baseline stays where it was.
    folder.state.files = withTopic(folder.state.files);
    folder.state.commit = '2'.repeat(40);
    await analyseSource(SOURCE.id);
    expect(records()).toHaveLength(1);
    // A branch at the old commit: the baseline was kept there once, but the folder did not stand there.
    folder.state.branch = BRANCH_B;
    folder.state.commit = '1'.repeat(40);
    folder.state.files = SHOP();
    await analyseSource(SOURCE.id);
    expect(useLivingStore.getState().bySource[SOURCE.id]!.standing).toBe('other');
    expect(records()).toEqual([]);
  });

  it('waits while the repository is part way through a checkout', async () => {
    const folder = shell(SHOP());
    setSourceAccess(folder.access);
    folder.state.busy = true;
    expect(await analyseSource(SOURCE.id)).toBe('waiting');
    expect(await listBaselines(openKey(), SOURCE.id)).toEqual([]);
  });
});
