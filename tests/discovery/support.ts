import { expect } from 'vitest';
import { createParseCache, declareReader, discover, KNOWN_READERS, memoryReader, parseSnapshot, snapshotText, type DiscoverOptions, type ParseResult, type Provider, type ProviderContext, type ReadResult, type ReaderDeclaration, type RepoListing, type RepoReader, type Snapshot } from '../../src/discovery';
import { sha256Hex } from '../../src/lib/sha256';

export const SOURCE = { id: 'src_shop', name: 'Shop' };

/** A clock that only moves when it is read, so `taken` is the one thing that differs between runs. */
export function ticking(start = Date.UTC(2026, 0, 1)): () => number {
  let now = start;
  return () => (now += 7);
}

export function run(reader: RepoReader, providers: readonly Provider[], extra: Partial<DiscoverOptions> = {}): Promise<Snapshot> {
  return discover(reader, { source: SOURCE, providers, now: ticking(), ...extra });
}

/** The snapshot as written, with `taken` left out: what two runs over the same files must agree on byte for byte. */
export const textOf = (snapshot: Snapshot): string => snapshotText({ ...snapshot, taken: { at: '', ms: 0 } });

/** A token as an observation lists one: the same while a file's text is, and saying nothing of it. */
export const tokenFor = (text: string, salt = 'test'): string => sha256Hex(`${salt}\u0000${text}`).slice(0, 32);

/**
 * `run`, and then the same run twice more through one parse cache whose every value is frozen:
 * first over the same answers with tokens beside them (the cache learns them), then again (it
 * answers from them without reading). Both must give the cold run's snapshot byte for byte, and a
 * provider that changes a parse it was given back throws. Returns the cold run's snapshot, from the
 * reader as given, so what a test asks of the reader holds as before. A run that is stopped from
 * outside (`signal`) cannot be replayed, and is run once.
 */
export async function runTwice(reader: RepoReader, providers: readonly Provider[], extra: Partial<DiscoverOptions> = {}): Promise<Snapshot> {
  if (extra.signal || extra.cache) return run(reader, providers, extra);
  const cache = createParseCache({ freeze: true });
  let listing: { value?: RepoListing; threw?: unknown } | undefined;
  const results = new Map<string, { value?: ReadResult; threw?: unknown }>();
  const recording: RepoReader = {
    list: async () => {
      try {
        const value = await reader.list();
        listing ??= { value };
        return value;
      } catch (error) {
        listing ??= { threw: error };
        throw error;
      }
    },
    read: async (path) => {
      try {
        const value = await reader.read(path);
        if (!results.has(path)) results.set(path, { value });
        return value;
      } catch (error) {
        if (!results.has(path)) results.set(path, { threw: error });
        throw error;
      }
    },
  };
  const cold = await run(recording, providers, { ...extra, cache });
  const replay: RepoReader = {
    list: async () => {
      if (!listing || listing.threw !== undefined || !listing.value) throw listing?.threw ?? new Error('not listed');
      const { value } = listing;
      if (!Array.isArray(value.paths)) return value;
      const tokens = value.paths.map((path) => {
        const result = results.get(path)?.value;
        return result?.status === 'ok' ? tokenFor(result.text) : '';
      });
      return { ...value, tokens };
    },
    read: async (path) => {
      const result = results.get(path);
      if (!result) return { status: 'unreadable' };
      if (result.threw !== undefined) throw result.threw;
      return result.value!;
    },
  };
  const { onProgress: _onProgress, ...quiet } = extra;
  const warm = await run(replay, providers, { ...quiet, cache, root: 'twice' });
  const hot = await run(replay, providers, { ...quiet, cache, root: 'twice' });
  expect(textOf(warm)).toBe(textOf(cold));
  expect(textOf(hot)).toBe(textOf(cold));
  return cold;
}

/** A reader that records every path it is asked to read, and can list in any order. */
export function watched(files: Record<string, string>, options: { order?: (paths: string[]) => string[]; truncated?: boolean; onRead?: (path: string) => void } = {}): RepoReader & { reads: string[]; lists: number } {
  const inner = memoryReader(files);
  const reads: string[] = [];
  const self = {
    reads,
    lists: 0,
    list: async () => {
      self.lists += 1;
      const listing = await inner.list();
      return { paths: options.order ? options.order([...listing.paths]) : listing.paths, truncated: options.truncated ?? false };
    },
    read: async (path: string) => {
      reads.push(path);
      options.onRead?.(path);
      return inner.read(path);
    },
  };
  return self;
}

/**
 * A provider for tests: every `.svc` file is an application named for the file, and a line
 * `-> other` in it is a call to the application `other.svc` beside it. It says what it made of
 * every file it read, as a provider must.
 */
/** What the test reader writes, declared as a reader's sentences are. One for each version a test uses. */
const LINE_SENTENCES = { nameNotKept: 'Its name was not kept.', named: 'Named in {name}, on line {count}.' };
export const LINES = declareReader('lines', 1, LINE_SENTENCES);
const READERS = new Map<string, ReaderDeclaration>();
/** The declaration for a test reader of this id and version: the lines reader's sentences, under its name. */
export function readerFor(id: string, version: number): ReaderDeclaration {
  const key = `${id}/${version}`;
  if (!READERS.has(key)) READERS.set(key, id === 'lines' && version === 1 ? LINES : declareReader(id, version, LINE_SENTENCES));
  return READERS.get(key)!;
}

/** A snapshot from a file, as a caller that has the test readers as well as the ones that ship reads it. */
export function parse(raw: unknown): ParseResult {
  return parseSnapshot(raw, { readers: [...KNOWN_READERS, LINES, ...READERS.values()] });
}

export function lineProvider(overrides: Partial<Provider> = {}): Provider {
  const id = overrides.id ?? 'lines';
  const version = overrides.version ?? 1;
  return {
    id,
    version,
    reader: readerFor(id, version),
    select: (paths) => paths.filter((path) => path.endsWith('.svc')),
    async discover(context: ProviderContext) {
      const facts = [];
      const links = [];
      const units = [];
      const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1, -'.svc'.length);
      for (const path of context.files) {
        const read = await context.read(path);
        if (read.status === 'stopped') break;
        if (read.status !== 'ok') continue;
        const name = context.sanitize.name(nameOf(path));
        if (!name) {
          units.push({ path, state: 'unresolved' as const, reason: context.because('nameNotKept') });
          continue;
        }
        facts.push({ kind: 'application' as const, key: path, name, origin: 'found' as const, refs: [{ path, line: 1, symbol: name }] });
        for (const [index, line] of read.text.split('\n').entries()) {
          const called = line.startsWith('-> ') ? line.slice(3).trim() : undefined;
          if (!called) continue;
          const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
          const target = `${folder}${called}.svc`;
          const known = context.files.includes(target);
          const key = context.sanitize.key(called);
          if (!known && !key) continue;
          links.push({ kind: 'calls' as const, from: context.factId('application', path), to: known ? context.factId('application', target) : { unresolved: key! }, origin: 'found' as const, refs: [{ path, line: index + 1 }] });
        }
        units.push({ path, state: 'scanned' as const });
      }
      return { facts, links, units };
    },
    ...overrides,
  };
}

export const SHOP: Record<string, string> = {
  'orders.svc': 'orders\n-> billing\n-> stock\n',
  'billing.svc': 'billing\n',
  'stock.svc': 'stock\n-> warehouse\n',
  'README.md': '# Shop\n',
  'docs/notes.txt': 'nothing a provider reads\n',
};

export const stateOf = (snapshot: Snapshot, path: string, provider = 'lines'): string | undefined => snapshot.units.find((unit) => unit.path === path && unit.provider === provider)?.state;
