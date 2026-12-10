/**
 * The library index against its budgets (`LIBRARY_BUDGET`, `budgets.ts`), on a realistic seeded
 * library (`workloads/library.ts`) of 100, 1,000 or 10,000 diagrams:
 *
 * - reading every diagram as the worker does (parse, extract, fingerprint), cold;
 * - building the search index from those records, and loading it warm from a cache;
 * - search latency on an idle index, and again while the worker is busy reading the library, so
 *   a search waits behind real work exactly as it would on a person's machine;
 * - one diagram changed; heap held by the index and by the page's list; bytes a cache keeps.
 *
 * Times are this machine's only; counts are the same everywhere. Run before and after a change to
 * the library and quote the table in the pull request.
 *
 *   npm run perf:library                 # 100 and 1,000
 *   npm run perf:library -- --sizes 10000
 */

import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { LibraryClient, inPagePorts } from '../src/library/client';
import { extract } from '../src/library/extract';
import { serveLibrary } from '../src/library/serve';
import { SearchIndex } from '../src/library/searchIndex';
import type { CatalogRow, Derived, LibraryEntry } from '../src/library/types';
import { LIBRARY_BUDGET } from './budgets';
import { seededLibrary } from './workloads/library';

setFlagsFromString('--expose_gc');
const gc = runInNewContext('gc') as () => void;
const heap = () => {
  gc();
  return process.memoryUsage().heapUsed;
};
const mib = (bytes: number) => bytes / 1024 / 1024;

const QUERIES = ['checkout', 'pay', 'orders flow', 'inventory 7', 'kafka', 'postgres', 'outbox', 'saga', 'gateway', 'k8s', 'shipping deployment', 'zzz-none', 'Cache', 'event', 'loyalty sketch'];

async function digest(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
}

const rowOf = (id: string, name: string, i: number): CatalogRow => ({ id, name, activity: i, pinned: i % 40 === 0 ? i : undefined });

async function measure(size: number) {
  const files = seededLibrary(size);
  const bytes = files.reduce((sum, file) => sum + file.text.length, 0);

  // Cold reading, as the worker does it, one diagram at a time.
  const records: { id: string; row: CatalogRow; derived: Derived }[] = [];
  const perDoc: number[] = [];
  let unreadable = 0;
  const readStart = performance.now();
  for (let i = 0; i < files.length; i += 1) {
    const started = performance.now();
    const outcome = extract(files[i]!.text);
    if (outcome.ok) records.push({ id: `e${i}`, row: rowOf(`e${i}`, files[i]!.name, i), derived: { ...outcome.value.derived, contentHash: await digest(outcome.value.canonical) } });
    else unreadable += 1;
    perDoc.push(performance.now() - started);
  }
  const readMs = performance.now() - readStart;
  const cacheBytes = records.reduce((sum, record) => sum + JSON.stringify(record.derived).length, 0);
  const duplicates = records.length - new Set(records.map((record) => record.derived.contentHash)).size;

  // The page's list: entries without any words read from diagrams.
  const beforeList = heap();
  const entries: LibraryEntry[] = files.map((file, i) => ({ id: `e${i}`, root: 'browser', origin: 'browser', name: file.name, updatedAt: i, available: true, revision: `r${i}`, derivedState: 'fresh', meta: {} }));
  const pageMiB = mib(heap() - beforeList);

  // Index from cached records (warm start), and its heap.
  const beforeIndex = heap();
  const warmStart = performance.now();
  const index = new SearchIndex();
  for (const record of records) index.put(record.row, record.derived);
  const warmMs = performance.now() - warmStart;
  const indexMiB = mib(heap() - beforeIndex);

  // Idle search.
  const idle: number[] = [];
  for (let round = 0; round < 5; round += 1) {
    for (const query of QUERIES) {
      const started = performance.now();
      index.search(query, { limit: 50 });
      idle.push(performance.now() - started);
    }
  }

  // One diagram changed: read again and put back in the index. The index replaces a diagram
  // whatever its words are, so the same text costs what a changed one does.
  const changeStart = performance.now();
  const outcome = extract(files[0]!.text);
  if (outcome.ok) index.putRead(records[0]!.id, { ...outcome.value.derived, contentHash: await digest(outcome.value.canonical) });
  const changeMs = performance.now() - changeStart;

  // Search while the worker is reading: real queue, real units, messages a task apart.
  const client = new LibraryClient(() => {
    const { page, worker } = inPagePorts();
    serveLibrary(worker);
    return page;
  });
  client.rows(records.map((record) => record.row));
  const backlog = files.slice(0, Math.min(files.length, 400)).map((file, i) => ({ id: `e${i}`, revision: 'r', input: file.text }));
  const reading = (async () => {
    for (let i = 0; i < backlog.length; i += 8) await client.read('browser', 0, 0, 3, backlog.slice(i, i + 8));
  })();
  const loaded: number[] = [];
  for (const query of QUERIES) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    const started = performance.now();
    await client.search(query);
    loaded.push(performance.now() - started);
  }
  await reading;
  client.close();

  void entries;
  return {
    size,
    mib: mib(bytes),
    unreadable,
    duplicates,
    readMs,
    readP95: percentile(perDoc, 95),
    warmMs,
    idleP95: percentile(idle, 95),
    loadedP95: percentile(loaded, 95),
    changeMs,
    indexMiB,
    pageMiB,
    cacheMiB: mib(cacheBytes),
  };
}

const sizesArg = process.argv.indexOf('--sizes');
const sizes = sizesArg >= 0 ? process.argv[sizesArg + 1]!.split(',').map(Number) : [100, 1000];

const rows = [];
for (const size of sizes) rows.push(await measure(size));

const budget = LIBRARY_BUDGET;
const fmt = (value: number, digits = 1) => value.toFixed(digits);
console.log('\nLibrary index — seeded from the starters gallery\n');
console.log('docs   | MiB  | bad | copies | cold read ms | read p95 | warm index ms | search p95 idle | search p95 busy | 1 change ms | index MiB | page MiB | cache MiB');
console.log('-------|------|-----|--------|--------------|----------|---------------|-----------------|-----------------|-------------|-----------|----------|----------');
for (const r of rows) {
  console.log(
    [String(r.size).padEnd(6), fmt(r.mib).padStart(4), String(r.unreadable).padStart(3), String(r.duplicates).padStart(6), fmt(r.readMs, 0).padStart(12), fmt(r.readP95).padStart(8), fmt(r.warmMs, 0).padStart(13), fmt(r.idleP95, 2).padStart(15), fmt(r.loadedP95, 1).padStart(15), fmt(r.changeMs).padStart(11), fmt(r.indexMiB).padStart(9), fmt(r.pageMiB).padStart(8), fmt(r.cacheMiB).padStart(9)].join(' | '),
  );
}

const failures: string[] = [];
for (const r of rows) {
  const coldBudget = budget.coldIndexMs[r.size as keyof typeof budget.coldIndexMs];
  if (coldBudget !== undefined && r.readMs > coldBudget) failures.push(`${r.size}: cold read ${fmt(r.readMs, 0)} ms > ${coldBudget}`);
  if (r.idleP95 > budget.searchP95Ms) failures.push(`${r.size}: idle search p95 ${fmt(r.idleP95, 2)} ms > ${budget.searchP95Ms}`);
  if (r.loadedP95 > budget.keystrokeP95Ms) failures.push(`${r.size}: busy search p95 ${fmt(r.loadedP95)} ms > ${budget.keystrokeP95Ms}`);
  if (r.changeMs > budget.incrementalMs) failures.push(`${r.size}: one change ${fmt(r.changeMs)} ms > ${budget.incrementalMs}`);
  if (r.size <= 10_000) {
    if (r.indexMiB > budget.workerHeapMiB) failures.push(`${r.size}: index heap ${fmt(r.indexMiB)} MiB > ${budget.workerHeapMiB}`);
    if (r.pageMiB > budget.pageStateMiB) failures.push(`${r.size}: page list ${fmt(r.pageMiB)} MiB > ${budget.pageStateMiB}`);
    if (r.cacheMiB > budget.derivedMiB) failures.push(`${r.size}: cache ${fmt(r.cacheMiB)} MiB > ${budget.derivedMiB}`);
  }
}
console.log(failures.length === 0 ? '\nWithin budget.' : `\nOver budget:\n  ${failures.join('\n  ')}`);
process.exitCode = failures.length === 0 ? 0 : 1;
