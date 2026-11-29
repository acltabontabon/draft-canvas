import { describe, expect, it, vi } from 'vitest';
import { composeProvider, discover, manifestProvider, memoryReader, type RunProgress } from '../../src/discovery';

/** How far a run is, for whoever is watching. It is told; it decides nothing. */

const SOURCE = { id: 'src_shop', name: 'shop' };
const FILES = { 'docker-compose.yml': 'services:\n  api:\n    image: shop/api\n', 'orders/pom.xml': '<project/>', 'billing/pom.xml': '<project/>', 'README.md': '# Shop' };
const run = (onProgress?: (progress: RunProgress) => void) => discover(memoryReader(FILES), { source: SOURCE, providers: [composeProvider, manifestProvider], now: () => 0, ...(onProgress ? { onProgress } : {}) });

describe('a run says how far it is', () => {
  it('lists, then counts the files its readers chose as each is read', async () => {
    const told: RunProgress[] = [];
    await run((progress) => told.push(progress));
    expect(told).toEqual([
      { phase: 'listing', read: 0, of: 0 },
      { phase: 'reading', read: 0, of: 3 },
      { phase: 'reading', read: 1, of: 3 },
      { phase: 'reading', read: 2, of: 3 },
      { phase: 'reading', read: 3, of: 3 },
    ]);
  });

  it('finds the same whether or not anyone is watching, and whatever the watcher does', async () => {
    const alone = await run();
    expect(await run(() => undefined)).toEqual(alone);
    expect(
      await run(() => {
        throw new Error('the watcher failed');
      }),
    ).toEqual(alone);
  });

  it('asks each reader what it chooses once', async () => {
    const select = vi.fn(manifestProvider.select);
    await discover(memoryReader(FILES), { source: SOURCE, providers: [{ ...manifestProvider, select }], onProgress: () => undefined });
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('says nothing more of reading once the run is stopped before it lists', async () => {
    const stop = new AbortController();
    stop.abort();
    const told: RunProgress[] = [];
    await discover(memoryReader(FILES), { source: SOURCE, providers: [composeProvider], signal: stop.signal, onProgress: (progress) => told.push(progress) });
    expect(told).toEqual([]);
  });
});
