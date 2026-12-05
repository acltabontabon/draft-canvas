import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { overviewOf } from '../../src/agent/discovered';
import { memoryReader, PROVIDERS, type Snapshot } from '../../src/discovery';
import { withAspect } from '../../src/document/intent';
import { updateNode } from '../../src/document/operations';
import type { DraftDocument } from '../../src/document/types';
import { serializeDocument } from '../../src/export/project';
import type { ObservedSource, SourceAccess } from '../../src/sources/access';
import { __setDiscoveryWorker } from '../../src/sources/discoveryClient';
import { setSourceAccess } from '../../src/sources/reach';
import { __resetSourcesDbForTests, listAwareness, listBaselines, readSnapshots } from '../../src/sources/storage';
import { useCollabStore } from '../../src/store/collabStore';
import { __resetClipboardSync, __resetInteraction, fileOf, useEditorStore } from '../../src/store/editorStore';
import { __resetAnalysis, analyseSource, openKey } from '../../src/store/living/analyse';
import { lookAtClosed, type ClosedDocument } from '../../src/store/living/closed';
import { applyRecords, keepAsDrawn, putOffForLater } from '../../src/store/living/actions';
import { closeEvidenceLens, lensFor, openEvidenceLens } from '../../src/store/living/lens';
import { readLens } from '../../src/store/living/lensRead';
import { resetLiving, useLivingStore } from '../../src/store/livingStore';
import { __resetSourcesStore, beginBackgroundRead, endBackgroundRead } from '../../src/store/sourcesStore';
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

/** The shop with Mongo taken out of the payments service: its starter, and the setting that names it. */
const withoutMongo = (files: Record<string, string>): Record<string, string> => ({
  ...files,
  'payments-service/build.gradle.kts': files['payments-service/build.gradle.kts']!.replace('    implementation("org.springframework.boot:spring-boot-starter-data-mongodb")\n', ''),
  'payments-service/src/main/resources/application.properties': files['payments-service/src/main/resources/application.properties']!.replace('spring.data.mongodb.uri=mongodb://payments-mongo.internal:27017/payments\n', ''),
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

  it('goes on showing what was kept as drawn in a later session, when nothing else is waiting', async () => {
    const record = await renamed();
    expect((await keepAsDrawn(SOURCE.id, record.id)).done).toBe(true);
    const [before] = await listBaselines(openKey(), SOURCE.id);
    // The next session: its first comparison finds nothing waiting, only what is kept as drawn.
    __resetAnalysis();
    resetLiving(openKey());
    await analyseSource(SOURCE.id, { force: true });
    expect(records()).toEqual([]);
    // What intent holds back holds the baseline where it was.
    expect((await listBaselines(openKey(), SOURCE.id))[0]!.at).toBe(before!.at);
    openEvidenceLens();
    await readLens();
    const mark = lensNow().marks.find((entry) => entry.subject.id === record.subjects[0]!.id)!;
    expect(mark.kept).toEqual(['name']);
    expect(mark.held).toEqual([record.says]);
    expect(lensNow().heldBack).toBe(1);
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

describe('a diagram that is not open', () => {
  /** The diagram reviewed once while open, then closed: what Home's look is handed for it. */
  const closed = async (folder: ReturnType<typeof shell>, file: DraftDocument = diagram) => {
    setSourceAccess(folder.access);
    await analyseSource(SOURCE.id);
    const key = openKey();
    const note = vi.fn(async (_note: { tree: string; pending: number; uncertain: number }) => {});
    const doc: ClosedDocument = {
      key,
      read: async () => serializeDocument(file),
      sources: [{ id: SOURCE.id, scope: '', observe: () => folder.observe('', SOURCE.id, ''), note }],
    };
    // Closed: another diagram is what is open now, and nothing is held of this one on the page.
    open({ ...diagram, metadata: { ...diagram.metadata, id: 'd_another0000' } });
    return { key, doc, note };
  };
  const never = new AbortController().signal;
  const kept = async (key: string) => ({ baselines: JSON.stringify(await listBaselines(key, SOURCE.id)), snapshot: (await readSnapshots(key, SOURCE.id)).latest?.revision.content });

  it('says what is waiting, from the baseline this device keeps, and keeps nothing else', async () => {
    const folder = shell(SHOP());
    const { key, doc, note } = await closed(folder);
    folder.state.files = withTopic(folder.state.files);
    const before = await kept(key);
    const editor = fileBytes();

    expect(await lookAtClosed(doc, never)).toBe('compared');
    expect((await listAwareness()).get(key)).toMatchObject({ pending: 1, uncertain: 0, freshness: 'checked' });
    expect(note).toHaveBeenCalledTimes(1);
    expect(note.mock.calls[0]![0]).toMatchObject({ pending: 1, uncertain: 0 });
    // No baseline moved and no snapshot kept: opening the diagram compares exactly as it would have.
    expect(await kept(key)).toEqual(before);
    // And nothing of it reached the page: the open diagram, its records and its history are as they were.
    expect(fileBytes()).toBe(editor);
    expect(useLivingStore.getState().bySource).toEqual({});
    expect(useEditorStore.getState().history.past).toHaveLength(0);
  });

  it('says nothing is waiting once the source reads as it was reviewed', async () => {
    const folder = shell(SHOP());
    const { key, doc, note } = await closed(folder);
    expect(await lookAtClosed(doc, never)).toBe('compared');
    expect((await listAwareness()).get(key)).toMatchObject({ pending: 0 });
    expect(note.mock.calls[0]![0]).toMatchObject({ pending: 0 });
  });

  it('keeps to what the file keeps as drawn', async () => {
    const folder = shell(SHOP());
    const { key, doc } = await closed(folder);
    folder.state.files = withoutMongo(folder.state.files);
    expect(await lookAtClosed(doc, never)).toBe('compared');
    const plain = (await listAwareness()).get(key)!.pending;
    expect(plain).toBeGreaterThan(1);
    // The same folder, and the store kept as drawn in the file: one fewer is waiting.
    const store = nodesOf(diagram).find((node) => node.text === 'payments-mongo.internal')!;
    const keeping = updateNode(diagram, store.id, withAspect(store, 'node', 'presence', true));
    expect(await lookAtClosed({ ...doc, read: async () => serializeDocument(keeping) }, never)).toBe('compared');
    expect((await listAwareness()).get(key)!.pending).toBe(plain - 1);
  });

  it('compares nothing on a line of work never reviewed here, and notes the folder with what was known', async () => {
    const folder = shell(SHOP());
    const { key, doc, note } = await closed(folder);
    folder.state.branch = BRANCH_B;
    folder.state.commit = '2'.repeat(40);
    folder.state.files = withTopic(folder.state.files);
    const before = await kept(key);
    expect(await lookAtClosed(doc, never)).toBe('noted');
    expect(note.mock.calls[0]![0]).toMatchObject({ pending: 0, uncertain: 0 });
    expect((await listAwareness()).get(key)).toMatchObject({ pending: 0 });
    expect(await kept(key)).toEqual(before);
  });

  it('leaves everything as it was while the repository is part way through a checkout, or the folder is out of reach', async () => {
    const folder = shell(SHOP());
    const { key, doc, note } = await closed(folder);
    folder.state.busy = true;
    const before = (await listAwareness()).get(key);
    expect(await lookAtClosed(doc, never)).toBe('nothing');
    expect(await lookAtClosed({ ...doc, sources: [{ ...doc.sources[0]!, observe: async () => null }] }, never)).toBe('nothing');
    expect(await lookAtClosed({ ...doc, read: async () => null }, never)).toBe('nothing');
    expect(await lookAtClosed({ ...doc, read: async () => '{ nope' }, never)).toBe('nothing');
    expect(note).not.toHaveBeenCalled();
    expect((await listAwareness()).get(key)).toEqual(before);
  });

  it('waits for a reading that is under way, and stops when it is no longer wanted', async () => {
    const folder = shell(SHOP());
    const { doc, note } = await closed(folder);
    folder.state.files = withTopic(folder.state.files);
    const reading = beginBackgroundRead()!;
    expect(await lookAtClosed(doc, never)).toBe('stopped');
    endBackgroundRead(reading);
    const gone = new AbortController();
    gone.abort();
    expect(await lookAtClosed(doc, gone.signal)).toBe('stopped');
    expect(note).not.toHaveBeenCalled();
  });

  it('stops once a diagram opens, even between two files read', async () => {
    const folder = shell(SHOP());
    const { key, doc, note } = await closed(folder);
    folder.state.files = withTopic(folder.state.files);
    const before = (await listAwareness()).get(key);
    let open = false;
    const source = doc.sources[0]!;
    // The diagram opens after the folder was observed, before anything else is read.
    const opening: ClosedDocument = { ...doc, wanted: () => !open, sources: [{ ...source, observe: async () => { const seen = await source.observe(); open = true; return seen; } }] };
    expect(await lookAtClosed(opening, never)).toBe('stopped');
    expect(note).not.toHaveBeenCalled();
    expect((await listAwareness()).get(key)).toEqual(before);
  });

  it('notes the folder when its reading fails, so it is not read again on every look', async () => {
    const folder = shell(SHOP());
    const { key, doc, note } = await closed(folder);
    folder.state.files = withTopic(folder.state.files);
    const before = (await listAwareness()).get(key);
    // No worker to read on: the reading fails, as it would again on the next look.
    __setDiscoveryWorker(() => null);
    expect(await lookAtClosed(doc, never)).toBe('noted');
    expect(note).toHaveBeenCalledTimes(1);
    expect(note.mock.calls[0]![0]).toMatchObject({ pending: before?.pending ?? 0 });
    expect((await listAwareness()).get(key)).toEqual(before);
  });

  it('notes a source the file no longer lists, so it is not named again until its folder changes', async () => {
    const folder = shell(SHOP());
    const { doc, note } = await closed(folder);
    expect(await lookAtClosed({ ...doc, read: async () => serializeDocument({ ...diagram, sources: [] }) }, never)).toBe('noted');
    expect(note).toHaveBeenCalledTimes(1);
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
    expect(await analyseSource(SOURCE.id)).toBe('busy');
    expect(await listBaselines(openKey(), SOURCE.id)).toEqual([]);
  });

  it('compares the person\'s own reading on the line of work the folder is on', async () => {
    const folder = shell(SHOP());
    setSourceAccess(folder.access);
    await analyseSource(SOURCE.id);
    folder.state.files = withTopic(folder.state.files);
    // The Read button: a reading made at the commit the folder stands at, handed in as it is.
    const mine = await read(folder.state.files, undefined, { commit: folder.state.commit });
    expect(await analyseSource(SOURCE.id, { snapshot: mine })).toBe('compared');
    const held = useLivingStore.getState().bySource[SOURCE.id]!;
    expect(held.context).toBe(BRANCH_A);
    expect(held.standing).toBe('same');
    expect(records()).toHaveLength(1);
    expect((await listBaselines(openKey(), SOURCE.id)).map((info) => info.context)).toEqual([BRANCH_A]);
  }, READ_TIMEOUT);

  it('keeps a reading brought in from another commit off the folder\'s line of work', async () => {
    const folder = shell(SHOP());
    setSourceAccess(folder.access);
    await analyseSource(SOURCE.id);
    const elsewhere = await read(withTopic(SHOP()), undefined, { commit: '9'.repeat(40) });
    await analyseSource(SOURCE.id, { snapshot: elsewhere });
    expect(useLivingStore.getState().bySource[SOURCE.id]!.context).toBe('unknown');
  }, READ_TIMEOUT);
});
