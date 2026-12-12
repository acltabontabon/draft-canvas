/**
 * What a kept discovery worker saves on a large Spring Boot project: the generated 2,004-file
 * project the Spring reader's own test reads (`tests/discovery/spring-support.ts`), read cold, then
 * warm with 0, 1 and 50 files changed (tokens beside the listing and one parse cache, as the
 * desktop's observation and a kept worker give them), then five connections of the one folder told
 * from one reading (`share`), beside the same five read one by one.
 *
 * Every scenario runs five times; the table shows the median time and heap growth, and the counts,
 * which are the same every time (they are counted, never timed). Times are this machine's only.
 *
 *   npm run perf:living
 */

import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { createParseCache, findingsOf, memoryReader, PROVIDERS, snapshotFrom, type Findings, type ParseCache, type RepoReader } from '../src/discovery';
import type { FromWorker, Port, RunCounts, RunRequest, ToWorker } from '../src/discovery/protocol';
import { serveDiscovery } from '../src/discovery/serve';
import { sha256Hex } from '../src/lib/sha256';
import { generatedSpring } from '../tests/discovery/spring-support';

setFlagsFromString('--expose_gc');
const gc = runInNewContext('gc') as () => void;

const ITERATIONS = 5;
const SOURCE = { id: 'src_shop', name: 'Shop' };
const ROOT = 'f'.repeat(32);

const tokenFor = (text: string): string => sha256Hex(`observed\u0000${text}`).slice(0, 32);

/** A reader over memory that lists a token beside each file, as the desktop's observation does, and counts reads. */
function observed(files: Record<string, string>): RepoReader & { reads: number } {
  const inner = memoryReader(files);
  const self = {
    reads: 0,
    list: async () => {
      const listing = await inner.list();
      return { ...listing, tokens: listing.paths.map((path) => tokenFor(files[path]!)) };
    },
    read: async (path: string) => {
      self.reads += 1;
      return inner.read(path);
    },
  };
  return self;
}

/** `count` controllers given another address. */
function changed(files: Record<string, string>, count: number): Record<string, string> {
  const out = { ...files };
  for (const path of Object.keys(files).filter((name) => name.endsWith('Controller.java')).sort().slice(0, count)) out[path] = files[path]!.replace('@RequestMapping("/api/', '@RequestMapping("/api/v2/');
  return out;
}

interface Sample {
  ms: number;
  heap: number;
  reads: number;
  parses: number;
  cachedParses: number;
  discoveries: number;
}

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

async function measure(name: string, setup: () => Promise<() => Promise<Omit<Sample, 'ms' | 'heap'>>>): Promise<{ name: string } & Sample> {
  const samples: Sample[] = [];
  for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
    const work = await setup();
    gc();
    const heap = process.memoryUsage().heapUsed;
    const started = performance.now();
    const counts = await work();
    const ms = performance.now() - started;
    samples.push({ ...counts, ms, heap: process.memoryUsage().heapUsed - heap });
  }
  const last = samples[samples.length - 1]!;
  return { name, ...last, ms: median(samples.map((sample) => sample.ms)), heap: median(samples.map((sample) => sample.heap)) };
}

const fromFindings = (findings: Findings) => ({ reads: findings.counts.read, parses: findings.counts.parsed, cachedParses: findings.counts.cachedParses, discoveries: 1 });

/** The worker's end on this thread, with a cache of its own, answering from `files` and counting reads. */
function servedWorker(files: Record<string, string>) {
  const reader = observed(files);
  const waiting = new Map<number, (counts: RunCounts) => void>();
  const inside: Port<ToWorker, FromWorker> = {
    onmessage: null,
    postMessage: (message) => {
      if (message.type === 'list') void reader.list().then((listing) => inside.onmessage?.({ data: { type: 'listed', run: message.run, ask: message.ask, listing } }));
      else if (message.type === 'read') void reader.read(message.path).then((result) => inside.onmessage?.({ data: { type: 'file', run: message.run, ask: message.ask, result } }));
      else if (message.type === 'done') waiting.get(message.run)?.(message.counts!);
      else if (message.type === 'failed') throw new Error(message.reason);
    },
  };
  serveDiscovery(inside, PROVIDERS, { cache: createParseCache() });
  let next = 1;
  const ask = (request: RunRequest): Promise<RunCounts> =>
    new Promise((resolve) => {
      const run = next++;
      waiting.set(run, resolve);
      inside.onmessage?.({ data: { type: 'run', run, request } });
    });
  return { ask, reader };
}

async function primed(files: Record<string, string>): Promise<ParseCache> {
  const cache = createParseCache();
  await findingsOf(observed(files), { source: SOURCE, providers: PROVIDERS, cache, root: ROOT });
  return cache;
}

async function main(): Promise<void> {
  const files = generatedSpring();
  const java = Object.keys(files).filter((path) => path.endsWith('.java')).length;
  const bytes = Object.values(files).reduce((sum, text) => sum + text.length, 0);
  console.info(`Generated Spring Boot project: ${Object.keys(files).length} files, ${java} Java, ${(bytes / 1048576).toFixed(1)} MB. All readers (${PROVIDERS.map((provider) => provider.id).join(', ')}). Median of ${ITERATIONS}.\n`);

  const rows = [];
  rows.push(
    await measure('cold', async () => async () => {
      const findings = await findingsOf(observed(files), { source: SOURCE, providers: PROVIDERS });
      snapshotFrom(findings, { source: SOURCE });
      return fromFindings(findings);
    }),
  );
  for (const count of [0, 1, 50]) {
    const after = changed(files, count);
    rows.push(
      await measure(`warm, ${count} changed`, async () => {
        const cache = await primed(files);
        return async () => {
          const findings = await findingsOf(observed(after), { source: SOURCE, providers: PROVIDERS, cache, root: ROOT });
          snapshotFrom(findings, { source: SOURCE });
          return fromFindings(findings);
        };
      }),
    );
  }
  const connections = Array.from({ length: 5 }, (_unused, index) => ({ source: { id: `src_shop_${index}`, name: 'Shop' }, key: `key-of-connection-${index}` }));
  rows.push(
    await measure('5 connections, one by one, cold', async () => async () => {
      let reads = 0;
      let parses = 0;
      for (const connection of connections) {
        const findings = await findingsOf(observed(files), { source: connection.source, providers: PROVIDERS });
        snapshotFrom(findings, connection);
        reads += findings.counts.read;
        parses += findings.counts.parsed;
      }
      return { reads, parses, cachedParses: 0, discoveries: connections.length };
    }),
  );
  rows.push(
    await measure('5 connections, shared findings', async () => {
      const worker = servedWorker(files);
      return async () => {
        let parses = 0;
        let cachedParses = 0;
        let discoveries = 0;
        for (const connection of connections) {
          const counts = await worker.ask({ ...connection, share: 'tree-1', root: ROOT });
          parses += counts.parsed;
          cachedParses += counts.cachedParses;
          if (counts.discovered) discoveries += 1;
        }
        return { reads: worker.reader.reads, parses, cachedParses, discoveries };
      };
    }),
  );

  const table = rows.map((row) => ({ scenario: row.name, 'median ms': Math.round(row.ms), 'heap delta MB': (row.heap / 1048576).toFixed(1), reads: row.reads, parses: row.parses, 'cached parses': row.cachedParses, discoveries: row.discoveries }));
  console.table(table);
}

await main();
