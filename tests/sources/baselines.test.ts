import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { composeProvider, discover, manifestProvider, memoryReader, type Snapshot } from '../../src/discovery';
import {
  __resetSourcesDbForTests,
  BASELINE_CONTEXTS,
  listAwareness,
  listBaselines,
  moveDiagramSources,
  readBaseline,
  readSnapshots,
  readSource,
  removeDiagramSources,
  removeSource,
  saveBaseline,
  saveSnapshot,
  writeAwareness,
  type Baseline,
} from '../../src/sources/storage';
import { COMPOSE } from './support';

/** What a device keeps of Living Architecture: a baseline a line of work, bounded, and gone with the source. */

const read = (files: Record<string, string> = { 'docker-compose.yml': COMPOSE }, at = 0, commit?: string): Promise<Snapshot> =>
  discover(memoryReader(files), { source: { id: 'src_shop', name: 'shop' }, providers: [composeProvider, manifestProvider], now: () => at, ...(commit ? { revision: { commit } } : {}) });

const BRANCH = (n: number): string => n.toString(16).padStart(32, '0');

const baseline = (snapshot: Snapshot, context: string, at: number, extra: Partial<Baseline> = {}): Baseline => ({
  context,
  origin: 'first-read',
  at,
  snapshot,
  files: [],
  moves: [],
  ...extra,
});

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  __resetSourcesDbForTests();
});

describe('baselines', () => {
  it('keeps one a line of work, and returning to a branch finds its own', async () => {
    const main = await read({ 'docker-compose.yml': COMPOSE }, 1, 'a'.repeat(40));
    const feature = await read({ 'a/pom.xml': 'x' }, 2, 'b'.repeat(40));
    expect(await saveBaseline('d_one', 'src_shop', baseline(main, BRANCH(1), 10))).toBe(true);
    expect(await saveBaseline('d_one', 'src_shop', baseline(feature, BRANCH(2), 20, { origin: 'carried' }))).toBe(true);
    expect((await readBaseline('d_one', 'src_shop', BRANCH(1)))?.snapshot).toEqual(main);
    expect((await readBaseline('d_one', 'src_shop', BRANCH(2)))?.origin).toBe('carried');
    expect(await listBaselines('d_one', 'src_shop')).toEqual([
      { context: BRANCH(2), origin: 'carried', at: 20, commit: 'b'.repeat(40) },
      { context: BRANCH(1), origin: 'first-read', at: 10, commit: 'a'.repeat(40) },
    ]);
  });

  it('is never a partial reading', async () => {
    const partial: Snapshot = { ...(await read()), listing: { complete: false, files: 1 } };
    expect(await saveBaseline('d_one', 'src_shop', baseline(partial, 'none', 1))).toBe(false);
    expect(await readBaseline('d_one', 'src_shop', 'none')).toBeUndefined();
  });

  it('is not moved by keeping snapshots', async () => {
    const snapshot = await read();
    await saveBaseline('d_one', 'src_shop', baseline(snapshot, 'none', 1));
    for (let at = 2; at < 6; at++) await saveSnapshot('d_one', 'src_shop', await read({ 'docker-compose.yml': COMPOSE, [`m${at}/pom.xml`]: 'x' }, at));
    expect((await readBaseline('d_one', 'src_shop', 'none'))?.snapshot).toEqual(snapshot);
  });

  it('keeps the most recent lines of work, and lets the oldest go', async () => {
    const snapshot = await read();
    for (let n = 1; n <= BASELINE_CONTEXTS + 2; n++) await saveBaseline('d_one', 'src_shop', baseline(snapshot, BRANCH(n), n));
    const kept = (await listBaselines('d_one', 'src_shop')).map((info) => info.context);
    expect(kept).toHaveLength(BASELINE_CONTEXTS);
    expect(kept).toEqual([BRANCH(6), BRANCH(5), BRANCH(4), BRANCH(3)]);
  });

  it('refuses a context that is not one, and keeps only well-formed quiet resolutions and tokens', async () => {
    const snapshot = await read();
    expect(await saveBaseline('d_one', 'src_shop', baseline(snapshot, 'main', 1))).toBe(false);
    const moves = [
      { subject: { kind: 'node' as const, id: 'n1', path: [] }, from: { path: 'a/Old.java', symbol: 'Old' }, to: { path: 'b/Old.java', symbol: 'Old' }, because: 'file-moved' as const },
      { subject: { kind: 'node' as const, id: 'n2', path: [] }, from: { path: '/etc/passwd' }, to: { path: 'b.java' }, because: 'file-moved' as const },
    ];
    await saveBaseline('d_one', 'src_shop', baseline(snapshot, 'none', 1, { moves, files: [['docker-compose.yml', 'f'.repeat(32)]] }));
    const back = await readBaseline('d_one', 'src_shop', 'none');
    expect(back?.moves).toEqual([moves[0]]);
    expect(back?.files).toEqual([['docker-compose.yml', 'f'.repeat(32)]]);
  });

  it('goes with the source, the diagram, and moves with the document', async () => {
    const snapshot = await read();
    await saveBaseline('d_one', 'src_shop', baseline(snapshot, 'none', 1));
    await moveDiagramSources('d_one', 'd_moved');
    expect(await readBaseline('d_one', 'src_shop', 'none')).toBeUndefined();
    expect((await readBaseline('d_moved', 'src_shop', 'none'))?.snapshot).toEqual(snapshot);
    await removeSource('d_moved', 'src_shop');
    expect(await readBaseline('d_moved', 'src_shop', 'none')).toBeUndefined();
    await saveBaseline('d_two', 'src_shop', baseline(snapshot, 'none', 1));
    await removeDiagramSources('d_two');
    expect(await listBaselines('d_two', 'src_shop')).toEqual([]);
    expect(await readSnapshots('d_two', 'src_shop')).toEqual({});
  });
});

describe('awareness', () => {
  it('is kept with the source and summed over a diagram for the library', async () => {
    expect(await writeAwareness('d_one', 'src_a', { pending: 2, uncertain: 1, freshness: 'checked', at: 5 })).toBe(true);
    expect(await writeAwareness('d_one', 'src_b', { pending: 1, uncertain: 0, freshness: 'unavailable', at: 9 })).toBe(true);
    expect(await writeAwareness('d_two', 'src_a', { pending: 0, uncertain: 0, freshness: 'checked', at: 3 })).toBe(true);
    expect((await readSource('d_one', 'src_a'))?.awareness).toEqual({ pending: 2, uncertain: 1, freshness: 'checked', at: 5 });
    const all = await listAwareness();
    expect(all.get('d_one')).toEqual({ pending: 3, uncertain: 1, freshness: 'unavailable', at: 9 });
    expect(all.get('d_two')).toEqual({ pending: 0, uncertain: 0, freshness: 'checked', at: 3 });
  });

  it('refuses what is not one', async () => {
    expect(await writeAwareness('d_one', 'src_a', { pending: 1, uncertain: 2, freshness: 'checked', at: 1 })).toBe(false);
    expect(await writeAwareness('d_one', 'src_a', { pending: -1, uncertain: 0, freshness: 'checked', at: 1 })).toBe(false);
    expect(await writeAwareness('d_one', 'src_a', { pending: 1, uncertain: 0, freshness: 'fresh' as never, at: 1 })).toBe(false);
  });
});
