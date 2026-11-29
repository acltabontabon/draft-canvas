import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createParseCache, discover, findingsOf, memoryReader, PROVIDERS, sameFindings, snapshotFrom, springProvider, type DiscoverOptions, type Provider, type RepoReader, type Snapshot } from '../../src/discovery';
import type { FromWorker, Port, RunCounts, RunRequest, ToWorker } from '../../src/discovery/protocol';
import { serveDiscovery } from '../../src/discovery/serve';
import { sha256Hex } from '../../src/lib/sha256';
import { fixture, generatedSpring } from './spring-support';
import { SOURCE, textOf, ticking, tokenFor } from './support';

/**
 * A warm run is a cold run that read less. Whatever the cache answers, the snapshot is the same
 * bytes, the budget binds at the same file and the digest of what was read is the same: only the
 * number of files read and parsed differs, and that is what these count (never how long it took).
 */

/** A reader as the desktop's observation lists: a token beside every file, from its text, and every read counted. */
function observed(files: Record<string, string>, options: { salt?: string; token?: (path: string, text: string) => string } = {}): RepoReader & { reads: string[] } {
  const inner = memoryReader(files);
  const reads: string[] = [];
  return {
    reads,
    list: async () => {
      const listing = await inner.list();
      return { ...listing, tokens: listing.paths.map((path) => options.token?.(path, files[path]!) ?? tokenFor(files[path]!, options.salt)) };
    },
    read: async (path) => {
      reads.push(path);
      return inner.read(path);
    },
  };
}

const ROOT = 'f'.repeat(32);
const SPRING: Provider[] = [springProvider];

/** The generated project with `count` controllers given another address: a change in what is found, not only in the text. */
function changed(files: Record<string, string>, count: number): Record<string, string> {
  const out = { ...files };
  const controllers = Object.keys(files).filter((path) => path.endsWith('Controller.java')).sort().slice(0, count);
  for (const path of controllers) out[path] = files[path]!.replace('@RequestMapping("/api/', '@RequestMapping("/api/v2/');
  return out;
}

const options = (extra: Partial<DiscoverOptions> = {}): DiscoverOptions => ({ source: SOURCE, providers: SPRING, now: ticking(), ...extra });

describe('a warm run gives a cold run’s snapshot', () => {
  const files = generatedSpring();
  const java = Object.keys(files).filter((path) => path.endsWith('.java')).length;
  const build = Object.keys(files).filter((path) => /(^|\/)(build|settings)\.gradle\.kts$/.test(path)).length;
  const config = Object.keys(files).filter((path) => path.endsWith('application.yml')).length;
  /** Texts among the Java and build files: the four modules' build files are the same text, read and parsed once. */
  const distinct = new Set(Object.keys(files).filter((path) => !path.endsWith('application.yml')).map((path) => files[path])).size;

  it.each([0, 1, 50])('with %i files changed, reading only those and the configuration', async (count) => {
    const cache = createParseCache({ freeze: true });
    const primed = await findingsOf(observed(files), { ...options(), cache, root: ROOT });
    // Files of the same text have the same token: once one is read, the rest are answered from it.
    expect(primed.counts).toMatchObject({ read: distinct + config, parsed: distinct, cachedParses: java + build - distinct });
    // Configuration holds values and is never kept: only Java and build files are.
    expect(cache.stats().parses).toBe(distinct);

    const after = changed(files, count);
    const cold = await discover(memoryReader(after), options());
    const reader = observed(after);
    const findings = await findingsOf(reader, { ...options(), cache, root: ROOT });
    const warm = snapshotFrom(findings, { source: SOURCE, now: ticking() });
    expect(textOf(warm)).toBe(textOf(cold));
    expect(sameFindings(warm, cold)).toBe(true);
    expect(warm.revision.content).toBe(cold.revision.content);
    // Read: what changed, and configuration, which is read every time. Parsed: what changed.
    expect(findings.counts).toMatchObject({ read: count + config, parsed: count, cachedParses: java + build - count });
    expect(reader.reads.filter((path) => path.endsWith('.java'))).toHaveLength(count);
    if (count > 0) expect(textOf(cold)).not.toBe(textOf(await discover(memoryReader(files), options())));
  }, 120_000);

  it('stops at the same file under a budget that binds part way', async () => {
    const budget = 2_500;
    const cache = createParseCache({ freeze: true });
    await findingsOf(observed(files), { ...options(), cache, root: ROOT });
    const after = changed(files, 50);
    const cold = await discover(memoryReader(after), options({ budget }));
    const findings = await findingsOf(observed(after), { ...options({ budget }), cache, root: ROOT });
    const warm = snapshotFrom(findings, { source: SOURCE });
    expect(cold.units.some((unit) => unit.state === 'budget')).toBe(true);
    expect(textOf(warm)).toBe(textOf(cold));
    expect(findings.counts.cachedParses).toBeGreaterThan(0);
  }, 120_000);

  it('gives the thread a turn while it answers from the cache, so a cancel is heard between files', async () => {
    const cache = createParseCache({ freeze: true });
    await findingsOf(observed(files), { ...options(), cache, root: ROOT });
    const control = new AbortController();
    let turns = 0;
    const pause = async () => {
      turns += 1;
      control.abort();
    };
    const findings = await findingsOf(observed(files), { ...options(), cache, root: ROOT, signal: control.signal, pause });
    expect(turns).toBe(1);
    expect(findings.stopped).toBe('cancelled');
    // Sixty-three files answered before the turn, and the rest not reached.
    expect(findings.units.filter((unit) => unit.state === 'scanned' && unit.path.endsWith('.java')).length).toBeLessThan(64);
    expect(findings.units.filter((unit) => unit.state === 'cancelled').length).toBeGreaterThan(1_900);
  }, 120_000);
});

describe('tokens are hints, never evidence', () => {
  const files = fixture('shop');
  const javaPath = Object.keys(files).filter((path) => path.endsWith('Controller.java') && files[path]!.includes('@RequestMapping("')).sort()[0]!;
  const edited = { ...files, [javaPath]: files[javaPath]!.replace('@RequestMapping("', '@RequestMapping("/v9') };

  it('finds the fixture changed by the edit', async () => {
    expect(edited[javaPath]).not.toBe(files[javaPath]);
    expect(textOf(await discover(memoryReader(edited), options()))).not.toBe(textOf(await discover(memoryReader(files), options())));
  });

  it('a run that must be sure reads past a token that names another text', async () => {
    const cache = createParseCache({ freeze: true });
    await findingsOf(observed(files), { ...options(), cache, root: ROOT });
    // The edited file listed under the token its old text had: a stale or forged hint.
    const forged = (path: string, text: string) => tokenFor(path === javaPath ? files[path]! : text);
    const cold = await discover(memoryReader(edited), options());
    const trusting = await discover(observed(edited, { token: forged }), options({ cache, root: ROOT }));
    // Taken at its word, the hint answers with the old parse: why a reading that must be sure ignores tokens.
    expect(textOf(trusting)).not.toBe(textOf(cold));
    const reader = observed(edited, { token: forged });
    const sure = await findingsOf(reader, { ...options(), cache, root: ROOT, tokens: 'ignore' });
    expect(textOf(snapshotFrom(sure, { source: SOURCE }))).toBe(textOf(cold));
    expect(reader.reads).toContain(javaPath);
    expect(sure.counts.read).toBe(reader.reads.length);
    // And what it read is learnt again: the token now stands for the text that is there.
    expect(cache.known(ROOT, forged(javaPath, ''))?.hash).toBe(sha256Hex(edited[javaPath]!));
  });

  it('checks the hash whenever it reads: a token whose parse is not kept is read and learnt again', async () => {
    const cache = createParseCache({ freeze: true });
    const token = tokenFor(files[javaPath]!);
    // The token is known for a text whose parse nobody kept: it is read, and the read stands.
    cache.learn(ROOT, token, sha256Hex('some other text'), 15);
    const cold = await discover(memoryReader(edited), options());
    const reader = observed(edited, { token: (path, text) => (path === javaPath ? token : tokenFor(text)) });
    const warm = await discover(reader, options({ cache, root: ROOT }));
    expect(textOf(warm)).toBe(textOf(cold));
    expect(reader.reads).toContain(javaPath);
    expect(cache.known(ROOT, token)).toEqual({ hash: sha256Hex(edited[javaPath]!), length: edited[javaPath]!.length });
  });

  it('never resolves a token under another folder', async () => {
    const cache = createParseCache();
    cache.learn('a', 'b'.repeat(32), 'c'.repeat(64), 10);
    expect(cache.known('a', 'b'.repeat(32))).toEqual({ hash: 'c'.repeat(64), length: 10 });
    expect(cache.known('z', 'b'.repeat(32))).toBeUndefined();
    // A run: the same tokens, under another folder, read everything again.
    await findingsOf(observed(files), { ...options(), cache, root: 'a' });
    const reader = observed(files);
    const other = await findingsOf(reader, { ...options(), cache, root: 'z' });
    expect(other.counts.read).toBe(reader.reads.length);
    expect(other.counts.read).toBeGreaterThan(0);
    // Parses are by text: the folder is not part of what a parse is.
    expect(other.counts.parsed).toBe(0);
  });

  it('uses no token without a folder, or with tokens ignored', async () => {
    const cache = createParseCache();
    await findingsOf(observed(files), { ...options(), cache, root: ROOT });
    for (const extra of [{}, { root: ROOT, tokens: 'ignore' as const }]) {
      const reader = observed(files);
      const findings = await findingsOf(reader, { ...options(), cache, ...extra });
      expect(findings.counts.read).toBe(reader.reads.length);
      expect(findings.counts.parsed).toBe(0);
    }
  });

  it('a provider that changes a parse it was given back fails, and the cache is not changed', async () => {
    const changing: Provider = {
      id: 'changing',
      version: 1,
      select: (paths) => paths.filter((path) => path.endsWith('.java')).slice(0, 1),
      async discover(context) {
        const read = await context.parse(context.files[0]!, 'words', (text) => ({ words: text.split(/\s+/).length }));
        if (read.status === 'ok') (read.value as { words: number }).words += 1;
        return { facts: [], links: [], units: context.files.map((path) => ({ path, state: 'scanned' as const })) };
      },
    };
    const snapshot = await discover(memoryReader(files), { source: SOURCE, providers: [changing], cache: createParseCache({ freeze: true }) });
    expect(snapshot.units.map((unit) => unit.state)).toEqual(['failed']);
  });
});

describe('the cache is bounded by the text it stands for', () => {
  it('lets the least recently used go first', () => {
    const cache = createParseCache({ weight: 100 });
    cache.keep('r', 1, 'k', 'a', 'A', 40);
    cache.keep('r', 1, 'k', 'b', 'B', 40);
    expect(cache.parsed('r', 1, 'k', 'a')).toBe('A');
    cache.keep('r', 1, 'k', 'c', 'C', 40);
    expect(cache.parsed('r', 1, 'k', 'b')).toBeUndefined();
    expect(cache.parsed('r', 1, 'k', 'a')).toBe('A');
    expect(cache.parsed('r', 1, 'k', 'c')).toBe('C');
    expect(cache.stats()).toMatchObject({ parses: 2, weight: 80, hits: 3, misses: 1 });
    cache.keep('r', 1, 'k', 'd', 'D', 101);
    expect(cache.parsed('r', 1, 'k', 'd')).toBeUndefined();
    // Another reader, version or kind is another parse.
    expect(cache.parsed('r', 2, 'k', 'a')).toBeUndefined();
    expect(cache.parsed('s', 1, 'k', 'a')).toBeUndefined();
    expect(cache.parsed('r', 1, 'j', 'a')).toBeUndefined();
  });
});

describe('one reading told to several connections', () => {
  const fixtures = readdirSync(join(import.meta.dirname, '..', 'fixtures', 'sources', 'spring')).filter((name) => statSync(join(import.meta.dirname, '..', 'fixtures', 'sources', 'spring', name)).isDirectory());

  it.each(fixtures)('snapshotFrom(findingsOf(…)) is discover(…) byte for byte on %s', async (name) => {
    const files = fixture(name);
    const previous = await discover(memoryReader({ ...files, 'gone/src/main/java/com/x/Gone.java': 'package com.x;\nclass Gone {}\n' }), { source: SOURCE, providers: PROVIDERS, now: ticking() });
    const connection = { source: SOURCE, key: 'k'.repeat(24), previous, revision: { commit: 'a'.repeat(40) } };
    const whole = await discover(memoryReader(files), { ...connection, providers: PROVIDERS, now: ticking() });
    const halves = snapshotFrom(await findingsOf(memoryReader(files), { source: SOURCE, providers: PROVIDERS }), { ...connection, now: ticking() });
    expect(textOf(halves)).toBe(textOf(whole));
    expect(whole.units.some((unit) => unit.state === 'absent')).toBe(true);
  });

  it('refuses to tell findings under another name than the one they were read for', async () => {
    const findings = await findingsOf(memoryReader(fixture('shop')), { source: SOURCE, providers: PROVIDERS });
    expect(() => snapshotFrom(findings, { source: { id: 'src_other', name: 'Other' } })).toThrow(/called something else/);
    expect(snapshotFrom(findings, { source: { id: 'src_other' } }).source).toEqual({ id: 'src_other', name: SOURCE.name });
  });
});

/** The worker's end on this thread, answering from `files`, with what it sent kept. */
function served(files: Record<string, string>) {
  const reader = memoryReader(files);
  const lists: number[] = [];
  const reads: string[] = [];
  const waiting = new Map<number, (message: FromWorker) => void>();
  const inside: Port<ToWorker, FromWorker> = {
    onmessage: null,
    postMessage: (message) => {
      if (message.type === 'list') {
        lists.push(message.run);
        void reader.list().then((listing) => inside.onmessage?.({ data: { type: 'listed', run: message.run, ask: message.ask, listing: { ...listing, tokens: listing.paths.map((path) => tokenFor(files[path]!)) } } }));
      } else if (message.type === 'read') {
        reads.push(message.path);
        void reader.read(message.path).then((result) => inside.onmessage?.({ data: { type: 'file', run: message.run, ask: message.ask, result } }));
      } else if (message.type === 'done' || message.type === 'failed') waiting.get(message.run)?.(message);
    },
  };
  serveDiscovery(inside, PROVIDERS, { cache: createParseCache({ freeze: true }) });
  let next = 1;
  const ask = (request: RunRequest): Promise<{ snapshot: Snapshot; counts: RunCounts }> =>
    new Promise((resolve, reject) => {
      const run = next++;
      waiting.set(run, (message) => (message.type === 'done' ? resolve({ snapshot: message.snapshot, counts: message.counts! }) : reject(new Error(message.type === 'failed' ? message.reason : 'no'))));
      inside.onmessage?.({ data: { type: 'run', run, request } });
    });
  return { ask, lists, reads };
}

describe('findings shared under one key', () => {
  const files = fixture('modulith');

  it('reads once for five connections, and tells each its own snapshot', async () => {
    const worker = served(files);
    const earlier = await discover(memoryReader({ ...files, 'old/pom.xml': '<project/>' }), { source: { id: 'src_c', name: 'Shop' }, providers: PROVIDERS });
    const requests: RunRequest[] = [
      { source: { id: 'src_a', name: 'Shop' } },
      { source: { id: 'src_b', name: 'Shop' }, key: 'b'.repeat(20) },
      { source: { id: 'src_c', name: 'Shop' }, previous: earlier },
      { source: { id: 'src_d', name: 'Shop' }, revision: { commit: 'd'.repeat(40) }, key: 'd'.repeat(32) },
      { source: { id: 'src_e', name: 'Shop' }, revision: { dirty: true } },
    ];
    const told = [];
    for (const request of requests) told.push(await worker.ask({ ...request, share: 'tree-1', root: ROOT }));
    expect(told.map(({ counts }) => counts.discovered)).toEqual([true, false, false, false, false]);
    expect(worker.lists).toHaveLength(1);
    expect(told.slice(1).every(({ counts }) => counts.read === 0 && counts.parsed === 0)).toBe(true);
    for (const [index, request] of requests.entries()) {
      const direct = await discover(memoryReader(files), { ...request, providers: PROVIDERS } as DiscoverOptions);
      expect(textOf(told[index]!.snapshot)).toBe(textOf(direct));
    }
    expect(told[2]!.snapshot.units.some((unit) => unit.state === 'absent')).toBe(true);
  });

  it('reads again under another key, or when the key is the same and what it stood for is not', async () => {
    const worker = served(files);
    const source = { id: 'src_a', name: 'Shop' };
    await worker.ask({ source, share: 'tree-1', root: ROOT });
    const others: RunRequest[] = [
      { source, share: 'tree-2', root: ROOT },
      { source, share: 'tree-1', root: ROOT, budget: 1_000 },
      { source, share: 'tree-1', root: ROOT, scope: 'shop' },
      { source: { id: 'src_a', name: 'Shop two' }, share: 'tree-1', root: ROOT },
      // A run that must be sure reads for itself.
      { source, share: 'tree-1', root: ROOT, tokens: 'ignore' },
    ];
    for (const request of others) {
      const { counts, snapshot } = await worker.ask(request);
      expect(counts.discovered, JSON.stringify(request)).toBe(true);
      expect(textOf(snapshot)).toBe(textOf(await discover(memoryReader(files), { ...request, providers: PROVIDERS } as DiscoverOptions)));
    }
    // Each was a reading of its own: listed again.
    expect(worker.lists).toHaveLength(1 + others.length);
  });

  it('shares a reading the budget stopped: the budget is part of what it stood for', async () => {
    const worker = served(files);
    const source = { id: 'src_a', name: 'Shop' };
    const first = await worker.ask({ source, share: 'small', budget: 3 });
    const second = await worker.ask({ source, share: 'small', budget: 3 });
    expect([first.counts.discovered, second.counts.discovered]).toEqual([true, false]);
    expect(textOf(second.snapshot)).toBe(textOf(first.snapshot));
  });
});
