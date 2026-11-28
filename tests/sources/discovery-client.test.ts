import { describe, expect, it, vi } from 'vitest';
import { composeProvider, manifestProvider, memoryReader, type RepoReader, type Snapshot } from '../../src/discovery';
import type { RunProgress } from '../../src/discovery/protocol';
import { runDiscovery, type DiscoveryWorker } from '../../src/sources/discoveryClient';
import { COMPOSE, inlineWorker } from './support';

/**
 * A run on the worker, with the real serving code on the other end of the messages and a reader
 * that records what it was asked. What matters most is what happens at Cancel: the worker stops
 * asking, nothing is served from that moment, and the snapshot that comes back is true.
 */

const SOURCE = { id: 'src_shop', name: 'shop' };
const FILES: Record<string, string> = { 'docker-compose.yml': COMPOSE, 'orders/pom.xml': '<project/>', 'billing/pom.xml': '<project/>', 'README.md': '# Shop' };
const PROVIDERS = [composeProvider, manifestProvider];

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
    expect(progress[1]).toEqual({ phase: 'reading', read: 0, of: 3 });
    expect(progress[progress.length - 1]).toEqual({ phase: 'reading', read: 3, of: 3 });
    // The worker is given no reader and no handle: only the request, and answers.
    expect(worker.sent.map((message) => message.type)).toEqual(['run', 'listed', 'file', 'file', 'file']);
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
    const worker = inlineWorker([manifestProvider]);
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
