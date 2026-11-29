import { afterEach, describe, expect, it, vi } from 'vitest';
import { createParseCache, discover, manifestProvider, memoryReader, PROVIDERS, type RepoReader, type Snapshot } from '../../src/discovery';
import type { FromWorker, Port, RunProgress, ToWorker } from '../../src/discovery/protocol';
import { serveDiscovery } from '../../src/discovery/serve';
import { endKeptWorker, runDiscovery, type DiscoveryWorker } from '../../src/sources/discoveryClient';
import { COMPOSE, inlineWorker } from './support';

/**
 * A run on the worker, with the real serving code on the other end of the messages and a reader
 * that records what it was asked. What matters most is what happens at Cancel: the worker stops
 * asking, nothing is served from that moment, and the snapshot that comes back is true.
 */

const SOURCE = { id: 'src_shop', name: 'shop' };
const FILES: Record<string, string> = { 'docker-compose.yml': COMPOSE, 'orders/pom.xml': '<project/>', 'billing/pom.xml': '<project/>', 'README.md': '# Shop' };

/** A reader that records every question, and can be held at a file until it is let go. */
function recording(files = FILES, holdAt?: string) {
  const inner = memoryReader(files);
  const asked: string[] = [];
  const served: string[] = [];
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  let reached: (() => void) | undefined;
  const atHold = new Promise<void>((resolve) => (reached = resolve));
  const reader: RepoReader = {
    list: async () => {
      asked.push('(list)');
      return inner.list();
    },
    read: async (path) => {
      asked.push(path);
      if (path === holdAt) {
        reached!();
        await held;
      }
      served.push(path);
      return inner.read(path);
    },
  };
  return { reader, asked, served, release: () => release!(), atHold };
}

const stateOf = (snapshot: Snapshot, path: string): string | undefined => snapshot.units.find((unit) => unit.path === path)?.state;

describe('a discovery run on its worker', () => {
  it('reads through the page and returns the snapshot the pure core makes', async () => {
    const { reader, asked } = recording();
    const worker = inlineWorker(PROVIDERS);
    const progress: RunProgress[] = [];
    const outcome = await runDiscovery({ reader, request: { source: SOURCE }, spawn: () => worker, progress: (report) => progress.push(report) });
    if (outcome.status !== 'done') throw new Error(outcome.status);
    expect(outcome.snapshot.source).toEqual(SOURCE);
    expect(outcome.snapshot.facts.map((fact) => fact.name).sort()).toEqual(expect.arrayContaining(['db', 'orders-api']));
    expect(outcome.snapshot.listing).toMatchObject({ complete: true, files: 4 });
    // Listed once, and only the files a provider chose were asked for: never the README.
    expect(asked.filter((path) => path === '(list)')).toHaveLength(1);
    expect(asked).not.toContain('README.md');
    expect(asked).toEqual(expect.arrayContaining(['docker-compose.yml', 'orders/pom.xml', 'billing/pom.xml']));
    expect(progress[0]).toEqual({ phase: 'listing', read: 0, of: 0 });
    // Three files, five reads: a POM is read by the reader of build files and by the Spring Boot reader, each for its own account.
    expect(progress[1]).toEqual({ phase: 'reading', read: 0, of: 5 });
    expect(progress[progress.length - 1]).toEqual({ phase: 'reading', read: 5, of: 5 });
    // The worker is given no reader and no handle: only the request, and answers.
    expect(worker.sent.map((message) => message.type)).toEqual(['run', 'listed', 'file', 'file', 'file', 'file', 'file']);
    expect(worker.terminated).toBe(true);
  });

  it('gives the same snapshot the pure core gives on its own, apart from when it ran', async () => {
    const { discover } = await import('../../src/discovery');
    const direct = await discover(memoryReader(FILES), { source: SOURCE, providers: PROVIDERS, revision: { commit: 'a'.repeat(40) } });
    const outcome = await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE, revision: { commit: 'a'.repeat(40) } }, spawn: () => inlineWorker(PROVIDERS) });
    if (outcome.status !== 'done') throw new Error(outcome.status);
    expect({ ...outcome.snapshot, taken: undefined }).toEqual({ ...direct, taken: undefined });
  });

  it('stops at once on cancel: no read is served afterwards, and the partial snapshot is true', async () => {
    // Held in the middle of the second of three files.
    const { reader, asked, served, release, atHold } = recording(FILES, 'docker-compose.yml');
    const worker = inlineWorker(PROVIDERS);
    const control = new AbortController();
    const progress: RunProgress[] = [];
    const running = runDiscovery({ reader, request: { source: SOURCE }, signal: control.signal, spawn: () => worker, progress: (report) => progress.push(report) });
    await atHold;
    const askedAtCancel = [...asked];
    const sentAtCancel = worker.sent.length;
    const reportsAtCancel = progress.length;
    control.abort();
    const outcome = await running;
    // The run ended without waiting for the read that was under way.
    expect(served).not.toContain('docker-compose.yml');
    if (outcome.status !== 'cancelled' || !outcome.snapshot) throw new Error('no partial snapshot');
    // Let the held read finish now: its result must go nowhere.
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(asked).toEqual(askedAtCancel);
    expect(worker.sent.slice(sentAtCancel).map((message) => message.type)).toEqual(['cancel']);
    expect(progress).toHaveLength(reportsAtCancel);
    // What it says is what happened: nothing was read to its end, and nothing is said to be found.
    const { snapshot } = outcome;
    expect(stateOf(snapshot, 'docker-compose.yml')).toBe('cancelled');
    for (const unit of snapshot.units) expect(['cancelled', 'scanned'], unit.path).toContain(unit.state);
    expect(snapshot.units.filter((unit) => unit.state === 'cancelled').length).toBeGreaterThan(0);
    expect(snapshot.facts.filter((fact) => fact.by === 'compose')).toEqual([]);
    expect(worker.terminated).toBe(true);
  });

  it('asks the page for nothing more once it is cancelled', async () => {
    // Forty build files, read one after another by the reader of build files.
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, n) => [`m${String(n).padStart(2, '0')}/pom.xml`, '<project/>']));
    const inner = memoryReader(many);
    const control = new AbortController();
    const asked: string[] = [];
    const reader: RepoReader = {
      list: () => inner.list(),
      read: async (path) => {
        asked.push(path);
        if (asked.length === 5) control.abort();
        return inner.read(path);
      },
    };
    const worker = inlineWorker(PROVIDERS);
    const outcome = await runDiscovery({ reader, request: { source: SOURCE }, signal: control.signal, spawn: () => worker });
    expect(outcome.status).toBe('cancelled');
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The fifth read was the last one served, and the last one asked for.
    expect(asked).toHaveLength(5);
    expect(worker.received.filter((message) => message.type === 'read')).toHaveLength(5);
    if (outcome.status !== 'cancelled' || !outcome.snapshot) throw new Error('no partial snapshot');
    expect(outcome.snapshot.units.filter((unit) => unit.state === 'cancelled').length).toBeGreaterThan(30);
  });

  it('is cancelled before it starts when the signal already is', async () => {
    const spawn = vi.fn(() => inlineWorker(PROVIDERS));
    const control = new AbortController();
    control.abort();
    expect(await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE }, signal: control.signal, spawn })).toEqual({ status: 'cancelled' });
    expect(spawn).not.toHaveBeenCalled();
  });

  it('ends a worker that does not answer a cancel, with no snapshot rather than an invented one', async () => {
    const silent = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null };
    const control = new AbortController();
    const running = runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE }, signal: control.signal, spawn: () => silent, graceMs: 5 });
    control.abort();
    expect(await running).toEqual({ status: 'cancelled' });
    expect(silent.terminate).toHaveBeenCalled();
  });

  it('fails, and never runs on the page, where there is no worker', async () => {
    const reader = recording();
    expect(await runDiscovery({ reader: reader.reader, request: { source: SOURCE }, spawn: () => null })).toEqual({ status: 'failed', reason: 'This browser cannot read a source in the background.' });
    expect(reader.asked).toEqual([]);
  });

  it('fails when the worker does', async () => {
    const broken = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null as ((event: unknown) => void) | null };
    const running = runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE }, spawn: () => broken });
    broken.onerror!({ message: 'at /Users/me/app/worker.js' });
    const outcome = await running;
    expect(outcome).toEqual({ status: 'failed', reason: 'The source could not be read.' });
    expect(broken.terminate).toHaveBeenCalled();
  });

  it('says so when the request itself is wrong', async () => {
    const outcome = await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE, scope: '../outside' }, spawn: () => inlineWorker(PROVIDERS) });
    expect(outcome).toEqual({ status: 'failed', reason: 'The scope must be a folder inside the source.' });
  });

  it('holds what the worker sends back to the snapshot contract', async () => {
    const lying = (snapshot: unknown): DiscoveryWorker => {
      const worker: DiscoveryWorker = {
        onmessage: null,
        onerror: null,
        terminate: vi.fn(),
        postMessage: (message) => {
          if (message.type === 'run') queueMicrotask(() => worker.onmessage?.({ data: { type: 'done', run: message.run, snapshot: snapshot as Snapshot } }));
        },
      };
      return worker;
    };
    for (const snapshot of [null, {}, { schema: 'draftcanvas.discovery/1' }, 'text', { schema: 'draftcanvas.discovery/1', source: SOURCE, facts: [{ name: '/Users/me/secret' }] }]) {
      expect(await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE }, spawn: () => lying(snapshot) })).toEqual({ status: 'failed', reason: 'The source could not be read.' });
    }
  });

  /** A worker that answers a run with whatever it likes, having asked for nothing. */
  const answering = (snapshot: unknown): DiscoveryWorker => {
    const worker: DiscoveryWorker = {
      onmessage: null,
      onerror: null,
      terminate: vi.fn(),
      postMessage: (message) => {
        if (message.type === 'run') queueMicrotask(() => worker.onmessage?.({ data: { type: 'done', run: message.run, snapshot: snapshot as Snapshot } }));
      },
    };
    return worker;
  };

  it('holds what the worker sends back to what it was asked, as well as to what a snapshot is', async () => {
    // The worker parses what a source holds. Each of these is a snapshot the contract accepts,
    // made by the real run: of another source, another folder, another commit, by other readers.
    const KEY = 'k'.repeat(64);
    const COMMIT = 'a'.repeat(40);
    const asked = { source: SOURCE, scope: 'orders', revision: { commit: COMMIT, dirty: true }, key: KEY };
    const made = (over: Partial<Parameters<typeof discover>[1]> = {}) => discover(memoryReader(FILES), { source: SOURCE, scope: 'orders', revision: { commit: COMMIT, dirty: true }, key: KEY, providers: PROVIDERS, ...over });
    const run = (snapshot: Snapshot) => runDiscovery({ reader: memoryReader(FILES), request: asked, spawn: () => answering(snapshot) });
    const failed = { status: 'failed', reason: 'The source could not be read.' };

    // What was asked for is taken.
    expect((await run(await made())).status).toBe('done');

    expect(await run(await made({ source: { id: 'src_other', name: 'shop' } })), 'another source').toEqual(failed);
    expect(await run(await made({ source: { id: 'src_shop', name: 'somebody else\'s' } })), 'another name').toEqual(failed);
    expect(await run(await made({ scope: 'billing' })), 'another folder').toEqual(failed);
    expect(await run(await made({ scope: '' })), 'the whole source, when a folder was asked for').toEqual(failed);
    expect(await run(await made({ providers: [manifestProvider] })), 'fewer readers').toEqual(failed);
    expect(await run(await made({ revision: { commit: 'b'.repeat(40), dirty: true } })), 'another commit').toEqual(failed);
    expect(await run(await made({ revision: { dirty: true } })), 'no commit').toEqual(failed);
    expect(await run(await made({ revision: { commit: COMMIT } })), 'said to be clean').toEqual(failed);
    expect(await run(await made({ key: undefined })), 'not keyed').toEqual(failed);
    // And the other way: a commit or a key nobody gave.
    const plain = { source: SOURCE };
    for (const over of [{ revision: { commit: COMMIT } }, { key: KEY }, { scope: 'orders' }]) {
      const snapshot = await discover(memoryReader(FILES), { source: SOURCE, providers: PROVIDERS, ...over });
      expect(await runDiscovery({ reader: memoryReader(FILES), request: plain, spawn: () => answering(snapshot) }), JSON.stringify(Object.keys(over))).toEqual(failed);
    }
  });

  it('gives a stopped run no snapshot when the one it sent is not this request\'s', async () => {
    const other = await discover(memoryReader(FILES), { source: { id: 'src_other', name: 'shop' }, providers: PROVIDERS });
    const control = new AbortController();
    const worker: DiscoveryWorker = {
      onmessage: null,
      onerror: null,
      terminate: vi.fn(),
      postMessage: (message) => {
        if (message.type === 'cancel') queueMicrotask(() => worker.onmessage?.({ data: { type: 'done', run: message.run, snapshot: other } }));
      },
    };
    const running = runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE }, signal: control.signal, spawn: () => worker });
    control.abort();
    expect(await running).toEqual({ status: 'cancelled' });
  });

  it('ends a worker that goes silent, though nobody stopped it', async () => {
    const silent = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null };
    const outcome = await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE }, spawn: () => silent, hangMs: 5 });
    expect(outcome).toEqual({ status: 'failed', reason: 'Reading the source did not finish and was stopped.' });
    expect(silent.terminate).toHaveBeenCalled();
  });

  it('does not take the page being slow to read for the worker being hung', async () => {
    // A folder that takes far longer to list and to read than the worker may be silent for.
    const inner = memoryReader(FILES);
    const slow = <T>(value: () => Promise<T>) => new Promise<T>((resolve) => setTimeout(() => resolve(value()), 40));
    const reader: RepoReader = { list: () => slow(() => inner.list()), read: (path) => slow(() => inner.read(path)) };
    const outcome = await runDiscovery({ reader, request: { source: SOURCE }, spawn: () => inlineWorker(PROVIDERS), hangMs: 10 });
    expect(outcome.status).toBe('done');
  });

  it('ends a worker that asks for more than a run over the listing ever would', async () => {
    const asked: string[] = [];
    const reader: RepoReader = {
      list: async () => ({ paths: ['a.txt'], truncated: false }),
      read: async (path) => {
        asked.push(path);
        return { status: 'ok', text: 'x' };
      },
    };
    // It asks for the listing, then for the same file again each time it is answered, for ever.
    let ask = 0;
    const greedy: DiscoveryWorker = {
      onmessage: null,
      onerror: null,
      terminate: vi.fn(),
      postMessage: (message) => {
        if (message.type === 'run') queueMicrotask(() => greedy.onmessage?.({ data: { type: 'list', run: message.run, ask: ask++ } }));
        else if (message.type === 'listed' || message.type === 'file') queueMicrotask(() => greedy.onmessage?.({ data: { type: 'read', run: message.run, ask: ask++, path: 'a.txt' } }));
      },
    };
    const outcome = await runDiscovery({ reader, request: { source: SOURCE }, spawn: () => greedy });
    expect(outcome).toEqual({ status: 'failed', reason: 'The source could not be read.' });
    expect(greedy.terminate).toHaveBeenCalled();
    // A count, so the same on any machine: a few reads for each file listed, and some to spare.
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.length).toBeLessThan(1000);
    // The same for the listing, asked for over and over.
    let lists = 0;
    const relisting: DiscoveryWorker = {
      onmessage: null,
      onerror: null,
      terminate: vi.fn(),
      postMessage: (message) => {
        if (message.type === 'run' || message.type === 'listed') queueMicrotask(() => relisting.onmessage?.({ data: { type: 'list', run: message.run, ask: ask++ } }));
      },
    };
    const again = await runDiscovery({ reader: { list: async () => ({ paths: [], truncated: (lists += 1) < 0 }), read: reader.read }, request: { source: SOURCE }, spawn: () => relisting });
    expect(again.status).toBe('failed');
    expect(lists).toBeLessThan(20);
  });

  it('drops a message for another run', async () => {
    const worker = inlineWorker(PROVIDERS);
    const first = await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE }, spawn: () => worker });
    expect(first.status).toBe('done');
    const stale = { type: 'done', run: -1, snapshot: {} };
    const second = inlineWorker(PROVIDERS);
    const running = runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE }, spawn: () => second });
    second.onmessage?.({ data: stale as never });
    expect((await running).status).toBe('done');
  });

  it('carries an earlier snapshot to the worker, so a file that is gone can be said to be', async () => {
    const before = await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE }, spawn: () => inlineWorker(PROVIDERS) });
    if (before.status !== 'done') throw new Error(before.status);
    const { 'billing/pom.xml': _gone, ...rest } = FILES;
    const after = await runDiscovery({ reader: memoryReader(rest), request: { source: SOURCE, previous: before.snapshot }, spawn: () => inlineWorker(PROVIDERS) });
    if (after.status !== 'done') throw new Error(after.status);
    expect(stateOf(after.snapshot, 'billing/pom.xml')).toBe('absent');
  });
});

/**
 * The real serving code with a parse cache of its own, as `discovery/worker.ts` starts it, on this
 * thread. It can be made to go silent (`mute`) or to change what it says (`tamper`).
 */
function cachingWorker() {
  const control: { mute: boolean; tamper?: (message: FromWorker) => FromWorker } = { mute: false };
  const later = (work: () => void) => void Promise.resolve().then(work);
  const inside: Port<ToWorker, FromWorker> = { onmessage: null, postMessage: (message) => void later(() => deliver(message)) };
  const worker = {
    control,
    terminated: false,
    onmessage: null as ((event: { data: FromWorker }) => void) | null,
    onerror: null as ((event: unknown) => void) | null,
    postMessage(message: ToWorker) {
      if (control.mute) return;
      later(() => !worker.terminated && inside.onmessage?.({ data: structuredClone(message) }));
    },
    terminate() {
      worker.terminated = true;
    },
  };
  const deliver = (message: FromWorker) => {
    if (worker.terminated) return;
    worker.onmessage?.({ data: structuredClone(control.tamper ? control.tamper(message) : message) });
  };
  serveDiscovery(inside, PROVIDERS, { cache: createParseCache({ freeze: true }) });
  return worker;
}

describe('a worker kept between runs', () => {
  afterEach(() => endKeptWorker());

  it('serves the next run that asks to keep it, with what it found and parsed', async () => {
    const spawn = vi.fn(() => cachingWorker());
    const first = await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE, share: 'tree-1' }, keep: true, spawn });
    if (first.status !== 'done') throw new Error(first.status);
    expect(first.counts).toMatchObject({ discovered: true });
    expect(spawn.mock.results[0]!.value.terminated).toBe(false);
    // Another connection of the same folder, under the same key: told again, nothing read.
    const asked: string[] = [];
    const inner = memoryReader(FILES);
    const counting: RepoReader = { list: () => (asked.push('(list)'), inner.list()), read: (path) => (asked.push(path), inner.read(path)) };
    const second = await runDiscovery({ reader: counting, request: { source: { id: 'src_other', name: 'shop' }, share: 'tree-1', key: 'k'.repeat(20) }, keep: true, spawn });
    if (second.status !== 'done') throw new Error(second.status);
    expect(second.counts).toEqual({ discovered: false, read: 0, parsed: 0, cachedParses: 0 });
    expect(asked).toEqual([]);
    const direct = await discover(memoryReader(FILES), { source: { id: 'src_other', name: 'shop' }, key: 'k'.repeat(20), providers: PROVIDERS });
    expect({ ...second.snapshot, taken: undefined }).toEqual({ ...direct, taken: undefined });
    // Under another key it reads again, and parses nothing it parsed before.
    const third = await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE, share: 'tree-2' }, keep: true, spawn });
    if (third.status !== 'done') throw new Error(third.status);
    expect(third.counts).toMatchObject({ discovered: true, parsed: 0 });
    expect(third.counts!.cachedParses).toBeGreaterThan(0);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('serves two runs at once, each its own answer', async () => {
    const spawn = vi.fn(() => cachingWorker());
    const [a, b] = await Promise.all([
      runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE }, keep: true, spawn }),
      runDiscovery({ reader: memoryReader({ 'pom.xml': '<project/>' }), request: { source: { id: 'src_b', name: 'b' } }, keep: true, spawn }),
    ]);
    if (a.status !== 'done' || b.status !== 'done') throw new Error('not done');
    expect(a.snapshot.source.id).toBe(SOURCE.id);
    expect(b.snapshot.source.id).toBe('src_b');
    expect(b.snapshot.listing.files).toBe(1);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('is ended when it hangs, and the next run starts a cold one', async () => {
    const spawn = vi.fn(() => cachingWorker());
    expect((await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE, share: 'tree-1' }, keep: true, spawn })).status).toBe('done');
    const kept = spawn.mock.results[0]!.value;
    kept.control.mute = true;
    const hung = await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE, share: 'tree-1' }, keep: true, spawn, hangMs: 5 });
    expect(hung).toEqual({ status: 'failed', reason: 'Reading the source did not finish and was stopped.' });
    expect(kept.terminated).toBe(true);
    const next = await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE, share: 'tree-1' }, keep: true, spawn });
    if (next.status !== 'done') throw new Error(next.status);
    // A new worker, holding nothing: it read for itself.
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(next.counts).toMatchObject({ discovered: true });
  });

  it('is ended when its answer is refused, and the next run starts a cold one', async () => {
    const spawn = vi.fn(() => cachingWorker());
    expect((await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE, share: 'tree-1' }, keep: true, spawn })).status).toBe('done');
    const kept = spawn.mock.results[0]!.value;
    // A well-formed snapshot of another source: not this request's answer.
    kept.control.tamper = (message: FromWorker): FromWorker => (message.type === 'done' ? { ...message, snapshot: { ...message.snapshot, source: { id: 'src_else', name: 'shop' } } } : message);
    expect(await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE, share: 'tree-1' }, keep: true, spawn })).toEqual({ status: 'failed', reason: 'The source could not be read.' });
    expect(kept.terminated).toBe(true);
    const next = await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE, share: 'tree-1' }, keep: true, spawn });
    expect(next.status === 'done' && next.counts?.discovered).toBe(true);
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('is ended when a run on it fails, and a run that does not ask to keep one ends its own', async () => {
    const spawn = vi.fn(() => cachingWorker());
    // A request that is wrong: the worker says so, and is not kept.
    expect((await runDiscovery({ reader: memoryReader(FILES), request: { source: { id: '', name: 'x' } }, keep: true, spawn })).status).toBe('failed');
    expect(spawn.mock.results[0]!.value.terminated).toBe(true);
    expect((await runDiscovery({ reader: memoryReader(FILES), request: { source: SOURCE }, spawn })).status).toBe('done');
    expect(spawn.mock.results[1]!.value.terminated).toBe(true);
  });
});
