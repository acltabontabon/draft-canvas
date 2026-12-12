/**
 * What a kept discovery worker remembers between runs, so a run over a folder that barely changed
 * does not parse again what it parsed a moment ago.
 *
 * Two tables, both bounded and neither ever a source of truth:
 *
 * - Tokens. A reader that keeps a table of its own (the desktop's observation) lists an opaque
 *   token beside each file, the same while the file's bytes are. Once a run has read a file under a
 *   token, the cache knows that token's text hash and length, under that folder only: a token
 *   salted for one folder never resolves under another (`root`). A token is a hint for skipping a
 *   read, never evidence; a run that must be sure ignores them (`DiscoverOptions.tokens`).
 * - Parses. What one reader made of one text, keyed by the reader, its version, what kind of file it
 *   read the text as and the text's SHA-256. A parse is a pure function of its text, so the same
 *   hash gives the same value. Only what a reader of Java and build files makes is kept here:
 *   configuration, Compose files and specifications hold values, and those live in memory for one
 *   run and are never cached.
 *
 * The parse table is bounded by the length of the text its entries were made from (its weight),
 * and gives up the least recently used first. Everything is counted, nothing is timed: the same
 * runs leave the same cache on any machine.
 *
 * Pure and worker-safe: no DOM, no clock, no storage. It lives as long as the worker that holds it.
 */

export interface ParseCache {
  /** The text hash and length last read under `token` in the folder `root`, if any run read it. */
  known(root: string, token: string): { hash: string; length: number } | undefined;
  /** Remembers that, in the folder `root`, the file listed with `token` had this text. */
  learn(root: string, token: string, hash: string, length: number): void;
  /** What `reader` at `version` made of the text with this hash, read as `kind`. */
  parsed<T>(reader: string, version: number, kind: string, hash: string): T | undefined;
  /** Keeps what `reader` at `version` made of a text of `length` characters with this hash, read as `kind`. */
  keep<T>(reader: string, version: number, kind: string, hash: string, value: T, length: number): void;
  stats(): { tokens: number; parses: number; weight: number; hits: number; misses: number };
}

/** Text length the parse table may stand for: what reading that much costs is what is saved. */
export const DEFAULT_CACHE_WEIGHT = 48 * 1024 * 1024;
/** Tokens remembered, across folders. Each is a few dozen characters. */
const MAX_TOKENS = 200_000;

/**
 * A cache to keep for the life of a worker. With `freeze`, every value kept is frozen whole (a
 * `Map` or `Set` in it refuses to change too), so a reader that changes a parse it was given back
 * fails where a test can see it rather than corrupting the next run.
 */
export function createParseCache(limits: { weight?: number; freeze?: boolean } = {}): ParseCache {
  const most = Math.max(0, Math.floor(limits.weight ?? DEFAULT_CACHE_WEIGHT));
  const freeze = limits.freeze === true;
  /** By `root \0 token`, least recently used first. */
  const tokens = new Map<string, { hash: string; length: number }>();
  /** By `reader \0 version \0 kind \0 hash`, least recently used first. */
  const parses = new Map<string, { value: unknown; length: number }>();
  let weight = 0;
  let hits = 0;
  let misses = 0;

  const tokenKey = (root: string, token: string): string => `${root}\u0000${token}`;
  const parseKey = (reader: string, version: number, kind: string, hash: string): string => `${reader}\u0000${version}\u0000${kind}\u0000${hash}`;

  return {
    known(root, token) {
      if (typeof root !== 'string' || typeof token !== 'string' || token === '') return undefined;
      const key = tokenKey(root, token);
      const held = tokens.get(key);
      if (held === undefined) return undefined;
      tokens.delete(key);
      tokens.set(key, held);
      return { hash: held.hash, length: held.length };
    },
    learn(root, token, hash, length) {
      if (typeof root !== 'string' || typeof token !== 'string' || token === '' || !Number.isSafeInteger(length) || length < 0) return;
      const key = tokenKey(root, token);
      tokens.delete(key);
      tokens.set(key, { hash, length });
      while (tokens.size > MAX_TOKENS) tokens.delete(tokens.keys().next().value!);
    },
    parsed<T>(reader: string, version: number, kind: string, hash: string): T | undefined {
      const key = parseKey(reader, version, kind, hash);
      const held = parses.get(key);
      if (held === undefined) {
        misses += 1;
        return undefined;
      }
      hits += 1;
      parses.delete(key);
      parses.set(key, held);
      return held.value as T;
    },
    keep<T>(reader: string, version: number, kind: string, hash: string, value: T, length: number) {
      if (!Number.isSafeInteger(length) || length < 0) return;
      // Weighed as at least one, so a table of empty files is bounded too.
      const cost = Math.max(1, length);
      if (cost > most) return;
      const key = parseKey(reader, version, kind, hash);
      const earlier = parses.get(key);
      if (earlier !== undefined) {
        weight -= earlier.length;
        parses.delete(key);
      }
      parses.set(key, { value: freeze ? deepFreeze(value) : value, length: cost });
      weight += cost;
      while (weight > most) {
        const [oldest, held] = parses.entries().next().value!;
        parses.delete(oldest);
        weight -= held.length;
      }
    },
    stats: () => ({ tokens: tokens.size, parses: parses.size, weight, hits, misses }),
  };
}

const refuse = (): never => {
  throw new TypeError('A cached parse is not to be changed.');
};

/** `value`, frozen all the way down. A `Map` or `Set` keeps working for reading and refuses every change. */
function deepFreeze<T>(value: T, seen = new Set<object>()): T {
  if (value === null || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);
  if (value instanceof Map) {
    for (const [key, item] of value) {
      deepFreeze(key, seen);
      deepFreeze(item, seen);
    }
    for (const name of ['set', 'delete', 'clear']) Object.defineProperty(value, name, { value: refuse });
  } else if (value instanceof Set) {
    for (const item of value) deepFreeze(item, seen);
    for (const name of ['add', 'delete', 'clear']) Object.defineProperty(value, name, { value: refuse });
  } else {
    for (const item of Object.values(value)) deepFreeze(item, seen);
  }
  return Object.freeze(value);
}
