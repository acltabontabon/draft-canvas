import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compose } from '../../src/agent/compile';
import { memoryReader, PROVIDERS, type Snapshot } from '../../src/discovery';
import { roomsOf } from '../../src/depth/tree';
import { cloneDocumentAsNew } from '../../src/document/factory';
import type { DraftDocument } from '../../src/document/types';
import { deserializeDocument, serializeDocument } from '../../src/export/project';
import type { SourceAccess } from '../../src/sources/access';
import { __setDiscoveryWorker } from '../../src/sources/discoveryClient';
import { setSourceAccess, setSourceDocumentKey } from '../../src/sources/reach';
import { __resetSourcesDbForTests, importSnapshot, readSnapshots, readSource, sourceKey, writeDecision, writeScope } from '../../src/sources/storage';
import { __resetClipboardSync, __resetInteraction, fileOf, useEditorStore } from '../../src/store/editorStore';
import {
  __resetSourcesStore,
  addFromSnapshot,
  cancelDiscovery,
  connectFolder,
  connectSource,
  exportLatestSnapshot,
  forgetSource,
  importSnapshotText,
  loadSource,
  openSourceReader,
  probeSource,
  reconnectSource,
  removeSourceEntry,
  renameSource,
  runDiscovery,
  useSourcesStore,
} from '../../src/store/sourcesStore';
import { useUiStore } from '../../src/store/uiStore';
import { fixture } from '../discovery/spring-support';
import { COMPOSE, inlineWorker } from './support';

/**
 * The actions the review surface will call. What changes the diagram is one undo step; everything
 * else stays on the device, under the diagram's id and the source's, and never in the file.
 */

const FILES: Record<string, string> = { 'docker-compose.yml': COMPOSE, 'orders/pom.xml': '<project/>' };

function build(id = 'd_sources0001'): DraftDocument {
  const parsed = deserializeDocument(compose({ title: 'Shop', nodes: [{ id: 'web', type: 'service', label: 'Storefront' }] }, id).text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
}

function open(doc: DraftDocument) {
  __resetInteraction();
  __resetClipboardSync();
  useEditorStore.setState({ document: doc, outer: null, path: [], history: { past: [], future: [] }, selection: { nodes: [], edges: [] }, revision: 0 });
}

const file = () => fileOf(useEditorStore.getState());
const everyNode = () => roomsOf(file()).flatMap((room) => room.graph.nodes);

/** A device's way to its sources, in memory: what was picked, what was forgotten, and a folder to read. */
function fakeAccess(files: Record<string, string> = FILES, over: Partial<SourceAccess> = {}) {
  const connected = new Set<string>();
  const forgotten: string[] = [];
  const key = (diagram: string, source: string) => `${diagram}/${source}`;
  const access: SourceAccess = {
    connect: vi.fn(async (diagram, source) => {
      connected.add(key(diagram, source));
      return { name: 'shop' };
    }),
    reconnect: vi.fn(async (diagram, source) => {
      connected.add(key(diagram, source));
      return { name: 'shop', commit: 'unknown' as const };
    }),
    open: vi.fn(async (diagram, source) => (connected.has(key(diagram, source)) ? { reader: memoryReader(files), revision: { commit: 'a'.repeat(40) } } : { unavailable: 'not-connected' as const })),
    setScope: vi.fn(async () => true),
    forget: vi.fn(async (diagram, source) => {
      connected.delete(key(diagram, source));
      forgotten.push(key(diagram, source));
    }),
    ...over,
  };
  return { access, connected, forgotten };
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  __resetSourcesDbForTests();
  __resetSourcesStore();
  useUiStore.setState({ readOnly: null });
  __setDiscoveryWorker(() => inlineWorker(PROVIDERS));
  open(build());
});

afterEach(() => {
  __setDiscoveryWorker(null);
  __resetSourcesStore();
});

describe('listing a source in the diagram', () => {
  it('adds an id and a name, as one undo step', () => {
    const id = connectSource('  shop\n ')!;
    expect(id).toMatch(/^src_/);
    expect(file().sources).toEqual([{ id, name: 'shop' }]);
    expect(useEditorStore.getState().history.past).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(file().sources).toBeUndefined();
    useEditorStore.getState().redo();
    expect(file().sources).toEqual([{ id, name: 'shop' }]);
  });

  it('writes nothing about where the source is', async () => {
    const { access } = fakeAccess();
    setSourceAccess(access);
    const made = await connectFolder();
    expect(made).toEqual({ id: expect.stringMatching(/^src_/), name: 'shop' });
    await runDiscovery(made!.id);
    const saved = serializeDocument(file());
    expect(JSON.parse(saved).sources).toEqual([{ id: made!.id, name: 'shop' }]);
    for (const word of ['handle', 'scope', 'commit', 'snapshot', 'path"', '/Users', 'aaaaaaaa']) expect(saved, word).not.toContain(word);
  });

  it('renames as one undo step, and is the person\'s word', () => {
    const id = connectSource('shop')!;
    expect(renameSource(id, 'Storefront repo')).toBe(true);
    expect(file().sources).toEqual([{ id, name: 'Storefront repo' }]);
    expect(renameSource(id, 'Storefront repo')).toBe(false);
    expect(renameSource('src_nope', 'x')).toBe(false);
    useEditorStore.getState().undo();
    expect(file().sources).toEqual([{ id, name: 'shop' }]);
  });

  it('takes no source on a read-only diagram, and no more than a diagram may list', () => {
    useUiStore.setState({ readOnly: { sharedTitle: 'Shop' } });
    expect(connectSource('shop')).toBeNull();
    useUiStore.setState({ readOnly: null });
    for (let n = 0; n < 24; n += 1) expect(connectSource(`s${n}`)).not.toBeNull();
    expect(connectSource('one too many')).toBeNull();
    expect(file().sources).toHaveLength(24);
  });

  it('lists a folder dropped on the canvas without raising a dialog, and only where a drop can hand one over', async () => {
    const dropped = { kind: 'directory', name: 'shop' };
    const connectDropped = vi.fn(async (_diagram: string, _source: string, folder: unknown) => (folder === dropped ? { name: 'shop' } : null));
    const { access } = fakeAccess(FILES, { connectDropped });
    setSourceAccess(access);
    const made = await connectFolder({ folder: dropped });
    expect(made).toEqual({ id: expect.stringMatching(/^src_/), name: 'shop' });
    expect(access.connect).not.toHaveBeenCalled();
    expect(connectDropped).toHaveBeenCalledWith(expect.any(String), made!.id, dropped);
    expect(file().sources).toEqual([{ id: made!.id, name: 'shop' }]);
    // Not a folder this access can keep: nothing is listed.
    expect(await connectFolder({ folder: 'not a folder' })).toBeNull();
    // An access that takes no drops (the desktop shell's) is never asked to pick one instead.
    const { access: desktop } = fakeAccess();
    setSourceAccess(desktop);
    expect(await connectFolder({ folder: dropped })).toBeNull();
    expect(desktop.connect).not.toHaveBeenCalled();
    expect(file().sources).toHaveLength(1);
  });

  it('lists a picked folder and forgets a pick the diagram cannot list', async () => {
    const { access, forgotten } = fakeAccess();
    setSourceAccess(access);
    useUiStore.setState({ readOnly: { sharedTitle: 'Shop' } });
    expect(await connectFolder()).toBeNull();
    expect(forgotten).toHaveLength(1);
    expect(file().sources).toBeUndefined();
    // Closed without choosing: nothing changes at all.
    useUiStore.setState({ readOnly: null });
    setSourceAccess({ ...access, connect: async () => null });
    expect(await connectFolder()).toBeNull();
    expect(useEditorStore.getState().history.past).toHaveLength(0);
    // Nowhere to pick a folder at all.
    setSourceAccess(null);
    expect(await connectFolder()).toBeNull();
  });
});

describe('reading a source', () => {
  it('goes from listing to done, and keeps the snapshot on the device and out of the file', async () => {
    const { access } = fakeAccess();
    setSourceAccess(access);
    const { id } = (await connectFolder())!;
    const before = file();
    const phases: string[] = [];
    const stop = useSourcesStore.subscribe((state) => phases.push(state.run.phase));
    const outcome = await runDiscovery(id);
    stop();
    expect(outcome.status).toBe('done');
    expect(useSourcesStore.getState().run).toEqual({ phase: 'done', sourceId: id, kept: true });
    expect(phases[0]).toBe('listing');
    expect(phases).toContain('reading');
    const latest = useSourcesStore.getState().snapshots[id]!.latest!;
    expect(latest.revision.commit).toBe('a'.repeat(40));
    expect(latest.revision.dirty).toBeUndefined();
    expect(latest.facts.map((fact) => fact.name)).toEqual(expect.arrayContaining(['orders-api', 'db']));
    // Kept on the device under this diagram and this source...
    expect((await readSnapshots(before.metadata.id, id)).latest).toEqual(latest);
    expect((await readSource(before.metadata.id, id))?.revision).toEqual({ commit: 'a'.repeat(40) });
    // ...and the diagram is exactly as it was: a run adds nothing.
    expect(file()).toBe(before);
    expect(useEditorStore.getState().history.past).toHaveLength(1);
  });

  it('hands the next run the last snapshot, and keeps the one before', async () => {
    const { access } = fakeAccess();
    setSourceAccess(access);
    const { id } = (await connectFolder())!;
    await runDiscovery(id);
    const first = useSourcesStore.getState().snapshots[id]!.latest!;
    await runDiscovery(id);
    expect(useSourcesStore.getState().snapshots[id]).toMatchObject({ previous: first });
    expect((await readSnapshots(file().metadata.id, id)).previous).toEqual(first);
  });

  it('never reads wider than the folder that was chosen when that folder cannot be read back', async () => {
    const { openDB } = await import('idb');
    const { access } = fakeAccess();
    setSourceAccess(access);
    const { id } = (await connectFolder())!;
    const diagram = file().metadata.id;
    await writeScope(diagram, id, 'orders');
    // What this device kept for the source's folder is no longer one: damaged, or written by something else.
    const db = await openDB('draft-canvas-sources', 3);
    await db.put('sources', { ...(await db.get('sources', [diagram, id])), scope: '../../etc' });
    db.close();
    vi.mocked(access.open).mockClear();

    const outcome = await runDiscovery(id);
    expect(outcome).toEqual({ status: 'failed', reason: 'Which folder of this source to read could not be read back on this device. Choose the folder again.' });
    expect(await openSourceReader(id)).toEqual({ unavailable: 'not-connected' });
    // Nothing was opened: not the whole source in place of the folder, not anything.
    expect(access.open).not.toHaveBeenCalled();

    // Chosen again, it is read again, and from that folder.
    await writeScope(diagram, id, 'orders');
    expect((await runDiscovery(id)).status).toBe('done');
    expect(access.open).toHaveBeenLastCalledWith(diagram, id, 'orders');
  });

  it('does not say a source was read at a commit when what was read could not be kept', async () => {
    const { IDBObjectStore } = await import('fake-indexeddb');
    const { access } = fakeAccess();
    setSourceAccess(access);
    const { id } = (await connectFolder())!;
    const put = IDBObjectStore.prototype.put;
    const failing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (this.name === 'snapshots') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return put.apply(this, args);
    });
    try {
      expect((await runDiscovery(id)).status).toBe('done');
    } finally {
      failing.mockRestore();
    }
    expect(useSourcesStore.getState().run).toEqual({ phase: 'done', sourceId: id, kept: false });
    // For this session there is a snapshot. The device has none, and so no revision last seen: a
    // later session is not told the source was already read at this commit.
    expect(useSourcesStore.getState().snapshots[id]?.latest).toBeDefined();
    expect(await readSnapshots(file().metadata.id, id)).toEqual({});
    expect((await readSource(file().metadata.id, id))?.revision).toBeUndefined();
  });

  it('asks how a source stands the cheap way where there is one, and opens nothing for it', async () => {
    const standing = vi.fn(async () => 'connected' as 'connected' | 'unreachable');
    const { access } = fakeAccess(FILES, { standing });
    setSourceAccess(access);
    const { id } = (await connectFolder())!;
    vi.mocked(access.open).mockClear();
    expect(await probeSource(id)).toBe('connected');
    expect(useSourcesStore.getState().standings[id]).toBe('connected');
    standing.mockResolvedValueOnce('unreachable');
    expect(await probeSource(id)).toBe('unreachable');
    standing.mockRejectedValueOnce(new Error('/Users/me'));
    expect(await probeSource(id)).toBe('unreachable');
    expect(access.open).not.toHaveBeenCalled();
    // A source the diagram does not list, or one whose folder cannot be read back, is not asked about.
    const asked = standing.mock.calls.length;
    expect(await probeSource('src_nope')).toBe('not-connected');
    const { openDB } = await import('idb');
    const db = await openDB('draft-canvas-sources', 3);
    await db.put('sources', { diagramId: file().metadata.id, sourceId: id, scope: '/etc', decisions: {}, updatedAt: 1 });
    db.close();
    expect(await probeSource(id)).toBe('not-connected');
    expect(standing).toHaveBeenCalledTimes(asked);
    // Where there is no cheap way, a reader is opened as before.
    const plain = fakeAccess();
    setSourceAccess(plain.access);
    expect(await probeSource(id)).toBe('not-connected');
  });

  it('says why when there is no way to the source', async () => {
    const id = connectSource('shop')!;
    setSourceAccess(null);
    expect(await runDiscovery(id)).toMatchObject({ status: 'failed' });
    expect(useSourcesStore.getState().run).toMatchObject({ phase: 'failed', sourceId: id });
    const { access } = fakeAccess();
    setSourceAccess(access);
    expect(await runDiscovery(id)).toEqual({ status: 'failed', reason: 'No folder is connected for this source on this device.' });
    for (const unavailable of ['unreachable', 'permission'] as const) {
      setSourceAccess({ ...access, open: async () => ({ unavailable }) });
      const outcome = await runDiscovery(id);
      expect(outcome.status).toBe('failed');
      expect(JSON.stringify(outcome)).not.toContain('/');
    }
    expect(await runDiscovery('src_nope')).toEqual({ status: 'failed', reason: 'The diagram does not list that source.' });
  });

  it('stops on cancel, with what was reached', async () => {
    let cancelAt = 0;
    const inner = memoryReader({ ...FILES, ...Object.fromEntries(Array.from({ length: 30 }, (_, n) => [`m${n}/pom.xml`, '<project/>'])) });
    const served: string[] = [];
    const { access } = fakeAccess(FILES, {
      open: async () => ({
        reader: {
          list: () => inner.list(),
          read: async (path) => {
            served.push(path);
            if ((cancelAt += 1) === 4) cancelDiscovery();
            return inner.read(path);
          },
        },
      }),
    });
    setSourceAccess(access);
    const id = connectSource('shop')!;
    const outcome = await runDiscovery(id);
    expect(outcome.status).toBe('cancelled');
    expect(useSourcesStore.getState().run).toEqual({ phase: 'cancelled', sourceId: id, partial: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(served).toHaveLength(4);
    const reached = useSourcesStore.getState().snapshots[id]!.partial!;
    expect(reached.units.some((unit) => unit.state === 'cancelled')).toBe(true);
    // What a stopped run reached is for this session: it is not kept, and displaces nothing.
    expect(useSourcesStore.getState().snapshots[id]!.latest).toBeUndefined();
    expect(await readSnapshots(file().metadata.id, id)).toEqual({});
  });

  it('runs one at a time', async () => {
    const { access } = fakeAccess();
    setSourceAccess(access);
    const { id } = (await connectFolder())!;
    const first = runDiscovery(id);
    expect(await runDiscovery(id)).toEqual({ status: 'failed', reason: 'Another source is being read.' });
    expect((await first).status).toBe('done');
  });

  it('lets go of a run, and of what it held, when another diagram is opened', async () => {
    const { access } = fakeAccess();
    setSourceAccess(access);
    const { id } = (await connectFolder())!;
    await runDiscovery(id);
    expect(useSourcesStore.getState().snapshots[id]).toBeDefined();
    open(build('d_sources0002'));
    expect(useSourcesStore.getState()).toMatchObject({ diagramId: 'd_sources0002', run: { phase: 'idle' }, snapshots: {}, records: {} });
  });

  it('gives a copy of the diagram nothing to read', async () => {
    const { access } = fakeAccess();
    setSourceAccess(access);
    const { id } = (await connectFolder())!;
    await runDiscovery(id);
    const copy = cloneDocumentAsNew(file(), 'Shop copy');
    open(copy);
    // The copy lists the source by the same id and name...
    expect(file().sources).toEqual([{ id, name: 'shop' }]);
    // ...and has no folder, no snapshot and nothing else of the original's.
    await loadSource(id);
    expect(useSourcesStore.getState().snapshots[id]).toEqual({});
    expect(await runDiscovery(id)).toEqual({ status: 'failed', reason: 'No folder is connected for this source on this device.' });
    expect(exportLatestSnapshot(id)).toBeNull();
  });

  it('brings in a snapshot file only for the source it is of', async () => {
    const { access } = fakeAccess();
    setSourceAccess(access);
    const { id } = (await connectFolder())!;
    await runDiscovery(id);
    const text = new TextDecoder().decode(exportLatestSnapshot(id)!);
    const other = connectSource('other')!;
    expect(await importSnapshotText(other, text)).toEqual({ ok: false, error: 'That snapshot is of another source.' });
    expect(await importSnapshotText(id, 'not json')).toMatchObject({ ok: false });
    expect(await importSnapshotText('src_nope', text)).toMatchObject({ ok: false });
    expect(await importSnapshotText(id, text)).toEqual({ ok: true });
  });

  it('says why a snapshot file was refused, in the words the contract gives', async () => {
    const { access } = fakeAccess();
    setSourceAccess(access);
    const { id } = (await connectFolder())!;
    await runDiscovery(id);
    const good = JSON.parse(new TextDecoder().decode(exportLatestSnapshot(id)!)) as Snapshot;
    const refused = async (change: (snapshot: Snapshot) => unknown): Promise<string> => {
      const changed = structuredClone(good);
      const text = JSON.stringify(change(changed) ?? changed);
      const result = await importSnapshotText(id, text);
      if (result.ok) throw new Error('taken');
      // Exactly the reason the parser gave: nothing is swallowed into "could not be read".
      expect(result.error).toBe((importSnapshot(text) as { error: string }).error);
      return result.error;
    };
    // A reader this build does not have, and a version of one it does not have.
    const reader = await refused((snapshot) => void (snapshot.providers[0]!.id = 'mystery'));
    const version = await refused((snapshot) => void (snapshot.providers[0]!.version = 99));
    // Something hidden in a name, and a date that cannot be.
    const hidden = await refused((snapshot) => void (snapshot.source.name = 'shop\u202e'));
    const date = await refused((snapshot) => void (snapshot.taken.at = '2026-13-45T99:00:00.000Z'));
    // A fact that rests on a file no unit says was read.
    const unread = await refused((snapshot) => void (snapshot.units = snapshot.units.filter((unit) => unit.provider !== 'compose')));
    for (const reason of [reader, version, hidden, date, unread]) expect(reason.length).toBeGreaterThan(10);
    expect(new Set([reader, hidden, date, unread]).size).toBe(4);
    // None of which displaced what was held.
    expect(useSourcesStore.getState().snapshots[id]!.latest).toEqual(good);
  });

  it('keys every run with the source\'s own key, which is in nothing that is saved, shown or exported', async () => {
    const workers: ReturnType<typeof inlineWorker>[] = [];
    __setDiscoveryWorker(() => {
      const worker = inlineWorker(PROVIDERS);
      workers.push(worker);
      return worker;
    });
    const { access } = fakeAccess();
    setSourceAccess(access);
    const { id } = (await connectFolder())!;
    await runDiscovery(id);
    await runDiscovery(id);
    // The worker may be kept between runs: every run's request, whichever worker it went to.
    const keys = workers.flatMap((worker) => worker.sent.filter((message) => (message as { request?: unknown }).request !== undefined)).map((message) => (message as { request: { key?: string } }).request.key);
    expect(keys[0]).toMatch(/^[0-9a-f]{64}$/);
    // One key a source, the same on every run, so what it reads next can be told from what it read.
    expect(keys[1]).toBe(keys[0]);
    expect(keys[0]).toBe(await sourceKey(file().metadata.id, id));
    const latest = useSourcesStore.getState().snapshots[id]!;
    expect(latest.latest!.revision.keyed).toBe(true);
    expect(latest.latest!.revision.content).toBe(latest.previous!.revision.content);
    const key = keys[0]!;
    expect(serializeDocument(file())).not.toContain(key);
    expect(JSON.stringify(useSourcesStore.getState())).not.toContain(key);
    expect(new TextDecoder().decode(exportLatestSnapshot(id)!)).not.toContain(key);
    await loadSource(id);
    expect(JSON.stringify(useSourcesStore.getState())).not.toContain(key);
    // Another source of the same diagram has another key.
    const other = (await connectFolder())!;
    await runDiscovery(other.id);
    const requests = workers.flatMap((worker) => worker.sent.filter((message) => (message as { request?: unknown }).request !== undefined));
    expect((requests[2] as { request: { key?: string } }).request.key).not.toBe(key);
  });

  it('on the desktop, keeps a working copy\'s sources under the copy: a file with the same id inside has none', async () => {
    const { access } = fakeAccess();
    setSourceAccess(access);
    // The desktop says which working copy is open; the diagram's own id plays no part.
    let copy = 'copy_original';
    setSourceDocumentKey(() => copy);
    const { id } = (await connectFolder())!;
    await runDiscovery(id);
    expect(useSourcesStore.getState()).toMatchObject({ diagramId: 'copy_original' });
    expect((await readSnapshots('copy_original', id)).latest).toBeDefined();
    expect(await readSnapshots(file().metadata.id, id)).toEqual({});
    // The same document open from another file: a copy made in Finder, same `metadata.id` inside.
    copy = 'copy_duplicate';
    await loadSource(id);
    expect(useSourcesStore.getState()).toMatchObject({ diagramId: 'copy_duplicate', run: { phase: 'idle' } });
    expect(useSourcesStore.getState().snapshots[id]).toEqual({});
    expect(await runDiscovery(id)).toEqual({ status: 'failed', reason: 'No folder is connected for this source on this device.' });
    expect(exportLatestSnapshot(id)).toBeNull();
    expect(await addFromSnapshot(id, { facts: [] })).toMatchObject({ added: false, refused: 'There is nothing read from that source yet.' });
    // Back in the original, everything is where it was.
    copy = 'copy_original';
    await loadSource(id);
    expect(useSourcesStore.getState().snapshots[id]!.latest).toBeDefined();
  });

  it('asks for a folder again with the commit last read, and decides nothing itself', async () => {
    const { access } = fakeAccess();
    setSourceAccess(access);
    const { id } = (await connectFolder())!;
    await runDiscovery(id);
    expect(await reconnectSource(id)).toEqual({ name: 'shop', commit: 'unknown' });
    expect(access.reconnect).toHaveBeenCalledWith(file().metadata.id, id, 'a'.repeat(40));
    expect(await reconnectSource('src_nope')).toBeNull();
  });
});

describe('adding what was chosen from a snapshot', () => {
  const read = async (files?: Record<string, string>): Promise<{ id: string; snapshot: Snapshot }> => {
    const { access } = fakeAccess(files);
    setSourceAccess(access);
    const { id } = (await connectFolder())!;
    await runDiscovery(id);
    return { id, snapshot: useSourcesStore.getState().snapshots[id]!.latest! };
  };

  it('adds shapes that cite the source, as one undo step', async () => {
    const { id, snapshot } = await read();
    const steps = useEditorStore.getState().history.past.length;
    const chosen = snapshot.facts.filter((fact) => fact.by === 'compose').map((fact) => fact.id);
    const result = await addFromSnapshot(id, { facts: chosen });
    expect(result).toEqual({ added: true, skipped: [] });
    expect(useEditorStore.getState().history.past).toHaveLength(steps + 1);
    const added = everyNode().filter((node) => node.id !== 'web');
    expect(added).toHaveLength(chosen.length);
    for (const node of added) {
      expect(node.evidence!.length).toBeGreaterThan(0);
      for (const entry of node.evidence!) expect(entry).toMatchObject({ source: id, path: 'docker-compose.yml', commit: 'a'.repeat(40) });
    }
    // What was there is where it was.
    expect(everyNode().find((node) => node.id === 'web')).toEqual(build().nodes[0]);
    useEditorStore.getState().undo();
    expect(everyNode().map((node) => node.id)).toEqual(['web']);
    useEditorStore.getState().redo();
    expect(everyNode()).toHaveLength(chosen.length + 1);
  });

  it('adds an application with its modules inside it and their controllers inside those, as one undo step', async () => {
    const { id, snapshot } = await read(fixture('shop'));
    const byId = new Map(snapshot.facts.map((fact) => [fact.id, fact]));
    const app = snapshot.facts.find((fact) => fact.kind === 'application' && fact.name === 'orders-api')!;
    const inApp = (within: string | undefined): boolean => within !== undefined && (within === app.id || inApp(byId.get(within)?.within));
    const facts = snapshot.facts.filter((fact) => fact.id === app.id || (inApp(fact.within) && (fact.kind === 'module' || (fact.kind === 'entry-point' && byId.get(fact.within!)?.kind !== 'entry-point')))).map((fact) => fact.id);
    const before = file();
    const steps = useEditorStore.getState().history.past.length;
    const result = await addFromSnapshot(id, { facts });
    expect(result).toEqual({ added: true, skipped: [] });
    // Three views were written to, and it is one step to undo.
    expect(useEditorStore.getState().history.past).toHaveLength(steps + 1);
    const after = file();
    expect(after.nodes.map((node) => node.text)).toEqual(['Storefront', 'orders-api']);
    expect(after.nodes[0]).toEqual(before.nodes[0]);
    const application = after.nodes[1]!;
    expect(application.inside!.nodes.map((node) => node.text).sort()).toEqual(['config', 'domain', 'messaging', 'payments', 'service', 'web']);
    expect(application.inside!.nodes.find((node) => node.text === 'web')!.inside!.nodes.map((node) => node.text).sort()).toEqual(['CatalogController', 'OrdersController']);
    useEditorStore.getState().undo();
    expect(everyNode().map((node) => node.id)).toEqual(['web']);
    useEditorStore.getState().redo();
    expect(everyNode()).toHaveLength(1 + facts.length);
  });

  it('adds nothing twice, and nothing without a snapshot', async () => {
    const { id, snapshot } = await read();
    const chosen = snapshot.facts.filter((fact) => fact.by === 'compose').map((fact) => fact.id);
    await addFromSnapshot(id, { facts: chosen });
    const after = file();
    expect(await addFromSnapshot(id, { facts: chosen })).toMatchObject({ added: false });
    expect(file()).toBe(after);
    expect(await addFromSnapshot('src_nope', { facts: chosen })).toMatchObject({ added: false, refused: 'There is nothing read from that source yet.' });
  });

  it('never writes over an edit made while it was being worked out', async () => {
    const { id, snapshot } = await read();
    const chosen = snapshot.facts.filter((fact) => fact.by === 'compose').map((fact) => fact.id);
    const adding = addFromSnapshot(id, { facts: chosen });
    useEditorStore.getState().applyToFile('rename', (now) => ({ ...now, nodes: now.nodes.map((node) => ({ ...node, text: 'Renamed meanwhile' })) }));
    expect(await adding).toMatchObject({ added: false, refused: 'The diagram changed while this was being worked out. Nothing was added.' });
    expect(everyNode().map((node) => node.text)).toEqual(['Renamed meanwhile']);
  });

  it('keeps on each reference which source it was read from, by which reader, and that the tree was not clean', async () => {
    // A source whose tree is known to hold uncommitted changes.
    const { access } = fakeAccess(FILES, { open: async () => ({ reader: memoryReader(FILES), revision: { commit: 'b'.repeat(40), dirty: true } }) });
    setSourceAccess(access);
    const id = connectSource('shop')!;
    await runDiscovery(id);
    const snapshot = useSourcesStore.getState().snapshots[id]!.latest!;
    const chosen = snapshot.facts.filter((fact) => fact.by === 'compose');
    const version = snapshot.providers.find((provider) => provider.id === 'compose')!.version;
    expect(await addFromSnapshot(id, { facts: chosen.map((fact) => fact.id) })).toMatchObject({ added: true });
    const cited = everyNode().flatMap((node) => node.evidence ?? []);
    expect(cited).toHaveLength(chosen.length);
    // The engine drops these three from anything a tool sends; a projection applied here keeps them.
    for (const entry of cited) expect(entry).toMatchObject({ source: id, via: `compose/${version}`, dirty: true, commit: 'b'.repeat(40) });
    // And they are in the file as it is saved, and still there when it is opened again.
    const reloaded = deserializeDocument(serializeDocument(file()));
    if (!reloaded.ok) throw new Error(reloaded.error);
    for (const entry of roomsOf(reloaded.document).flatMap((room) => room.graph.nodes).flatMap((node) => node.evidence ?? [])) expect(entry).toMatchObject({ source: id, via: `compose/${version}`, dirty: true });
  });

  it('attaches to a shape only when the person named it, through drawnAs', async () => {
    const { id, snapshot } = await read();
    const orders = snapshot.facts.find((fact) => fact.by === 'compose' && fact.name === 'orders-api')!;
    const before = everyNode();
    // Chosen to attach, and no shape named for it: nothing is guessed.
    expect(await addFromSnapshot(id, { attach: [orders.id] })).toMatchObject({ added: false });
    expect(everyNode()).toEqual(before);
    // Named: the references go on that shape, and nothing else about it changes or is drawn.
    expect(await addFromSnapshot(id, { drawnAs: { [orders.id]: 'web' }, attach: [orders.id] })).toMatchObject({ added: true });
    const web = everyNode().find((node) => node.id === 'web')!;
    expect(everyNode()).toHaveLength(1);
    expect(web.evidence).toEqual([expect.objectContaining({ source: id, path: 'docker-compose.yml' })]);
    const { evidence: _evidence, ...rest } = web;
    const { evidence: _was, ...was } = before[0]!;
    expect(rest).toEqual(was);
  });

  it('says what was not written when the snapshot is of a source the diagram does not list', async () => {
    const { id } = await read();
    const text = new TextDecoder().decode(exportLatestSnapshot(id)!);
    removeSourceEntry(id);
    expect(await addFromSnapshot(id, { facts: [] })).toMatchObject({ added: false, refused: 'There is nothing read from that source yet.' });
    // And a snapshot cannot be brought in for a source that is not listed.
    expect(await importSnapshotText(id, text)).toEqual({ ok: false, error: 'The diagram does not list that source.' });
  });

  it('leaves what a shape cites readable after its source is forgotten', async () => {
    const { id, snapshot } = await read();
    const diagram = file().metadata.id;
    await writeScope(diagram, id, 'orders');
    await writeDecision(diagram, id, 'f_1', 'ignored');
    await addFromSnapshot(id, { facts: snapshot.facts.filter((fact) => fact.by === 'compose').map((fact) => fact.id) });
    const cited = () => everyNode().flatMap((node) => node.evidence ?? []);
    const before = cited();
    expect(before.length).toBeGreaterThan(0);
    const { access, forgotten } = fakeAccess();
    setSourceAccess(access);
    const steps = useEditorStore.getState().history.past.length;

    await forgetSource(id);
    // The device has let go of the folder, the snapshots and the decisions...
    expect(forgotten).toEqual([`${diagram}/${id}`]);
    expect(await readSource(diagram, id)).toBeNull();
    expect(await readSnapshots(diagram, id)).toEqual({});
    expect(useSourcesStore.getState().snapshots[id]).toBeUndefined();
    // ...and the diagram is untouched: the source is still listed, and every reference still reads.
    expect(useEditorStore.getState().history.past).toHaveLength(steps);
    expect(file().sources).toEqual([{ id, name: 'shop' }]);
    expect(cited()).toEqual(before);

    // Taking it off the list too is one undo step, and the references still read as files and lines.
    await forgetSource(id, { removeEntry: true });
    expect(file().sources).toBeUndefined();
    expect(useEditorStore.getState().history.past).toHaveLength(steps + 1);
    expect(cited().map(({ path, line }) => ({ path, line }))).toEqual(before.map(({ path, line }) => ({ path, line })));
    // And what was saved is a file that loads, references and all.
    const reloaded = deserializeDocument(serializeDocument(file()));
    if (!reloaded.ok) throw new Error(reloaded.error);
    expect(roomsOf(reloaded.document).flatMap((room) => room.graph.nodes).flatMap((node) => node.evidence ?? []).map((entry) => entry.path)).toEqual(before.map((entry) => entry.path));
    useEditorStore.getState().undo();
    expect(file().sources).toEqual([{ id, name: 'shop' }]);
    expect(removeSourceEntry('src_nope')).toBe(false);
  });

  it('keeps nothing of a run whose source was forgotten while it ran', async () => {
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const inner = memoryReader(FILES);
    const { access } = fakeAccess(FILES, { open: async () => ({ reader: { list: () => inner.list(), read: async (path) => (await held, inner.read(path)) } }) });
    setSourceAccess(access);
    const id = connectSource('shop')!;
    const running = runDiscovery(id);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await forgetSource(id);
    release!();
    expect(await running).toEqual({ status: 'cancelled' });
    expect(useSourcesStore.getState().run).toEqual({ phase: 'idle' });
    expect(useSourcesStore.getState().snapshots[id]).toBeUndefined();
    expect(await readSnapshots(file().metadata.id, id)).toEqual({});
  });
});
