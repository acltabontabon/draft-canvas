/**
 * How source is read: through this, and nothing else.
 *
 * Neither a check nor a discovery provider ever touches a file system. Whoever runs them hands over
 * a reader bound to one folder the person chose (the CLI's `--repo`, a connected source on the
 * desktop), and the reader is where the limits live: nothing outside the folder, nothing through a
 * link that leads out of it, no file past the size cap, no listing without an end. A reader answers
 * with a status rather than throwing, so "could not read" is something to report instead of
 * something that stops the run.
 *
 * What is handed over is all there is. A check or a provider never makes a reader, never sees an
 * absolute path, and can only narrow the one it was given (`scopedReader`), never widen it.
 *
 * Source content is data. Nothing read through a reader is ever executed, followed as an
 * instruction, or copied into a finding or a snapshot: those carry locations, never contents.
 */

export type ReadResult =
  | { status: 'ok'; text: string }
  /** Nothing is at that path. */
  | { status: 'missing' }
  /** Something is there, but it is not read: over the size cap, not text, a link or a path that
   *  leaves the folder, or an error from the file system. */
  | { status: 'too-large' | 'binary' | 'outside' | 'unreadable'; detail?: string };

export interface RepoListing {
  /** Regular files, relative to the folder, forward slashes, sorted. */
  paths: string[];
  /** The listing stopped at a limit: a file not in it may still exist. */
  truncated: boolean;
  /**
   * Parallel to `paths`, from a reader that keeps a table of what it has seen (the desktop's
   * `source_observe`): an opaque token per file, 32 lowercase hex characters, the same while the
   * file's bytes are the same and `''` where the reader gave none. Salted per folder, so a token
   * says nothing about the text and means nothing under another folder. A hint for skipping work,
   * never evidence: a run that must be sure reads every file (`RunRequest.tokens: 'ignore'`).
   */
  tokens?: string[];
}

/** A token as a reader gives one: `''`, or 32 lowercase hex characters. */
export const LISTING_TOKEN = /^(?:[0-9a-f]{32})?$/;

/** `tokens` when it is a list of tokens as long as `paths`, else `undefined`: a list that is not is dropped whole. */
export function listingTokens(paths: readonly string[], tokens: unknown): string[] | undefined {
  if (!Array.isArray(tokens) || tokens.length !== paths.length) return undefined;
  for (const token of tokens) if (typeof token !== 'string' || !LISTING_TOKEN.test(token)) return undefined;
  return tokens as string[];
}

export interface RepoReader {
  list(): Promise<RepoListing>;
  read(path: string): Promise<ReadResult>;
}

export interface RepoLimits {
  maxFiles: number;
  maxDepth: number;
  maxFileBytes: number;
  maxReads: number;
}

export const REPO_LIMITS: RepoLimits = {
  /** Files listed before a listing says it is incomplete. */
  maxFiles: 50_000,
  /** Folders deep. */
  maxDepth: 24,
  /** Bytes read from one file. */
  maxFileBytes: 2 * 1024 * 1024,
  /** Files read in one check. */
  maxReads: 5_000,
};

/**
 * A repository-relative path as the checks compare them: forward slashes, no `./`, no empty or
 * dot segments. `null` for anything absolute or leading out of the folder. A reader still has to
 * check what the path resolves to; this only keeps two spellings of one path from differing.
 */
export function normalizeRepoPath(path: string): string | null {
  const text = path.trim().replace(/\\/g, '/');
  if (!text || text.startsWith('/') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(text)) return null;
  const parts: string[] = [];
  for (const part of text.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') return null;
    parts.push(part);
  }
  return parts.length ? parts.join('/') : null;
}

/** A reader over files held in memory: for tests, and for a caller that already has the content. */
export function memoryReader(files: Readonly<Record<string, string>>, options: { truncated?: boolean } = {}): RepoReader {
  const known = new Map<string, string>();
  for (const [path, text] of Object.entries(files)) {
    const normal = normalizeRepoPath(path);
    if (normal) known.set(normal, text);
  }
  return {
    list: async () => ({ paths: [...known.keys()].sort(), truncated: options.truncated ?? false }),
    read: async (path) => {
      const normal = normalizeRepoPath(path);
      if (!normal) return { status: 'outside' };
      const text = known.get(normal);
      if (text === undefined) return { status: 'missing' };
      if (text.length > REPO_LIMITS.maxFileBytes) return { status: 'too-large' };
      return { status: 'ok', text };
    },
  };
}

/**
 * A sub-path of a source as discovery reads it: `''` for all of it, else a normalized folder path.
 * `null` for anything that would lead out.
 */
export function normalizeScope(scope: string): string | null {
  if (scope.trim() === '' || scope.trim() === '.') return '';
  return normalizeRepoPath(scope);
}

/** Whether `path` (normalized) is inside `scope` (normalized, `''` for everything). */
export function inScope(path: string, scope: string): boolean {
  return scope === '' || path.startsWith(`${scope}/`);
}

/**
 * `reader` narrowed to one folder of what it reads. Paths stay as they are, relative to the source,
 * so a location means the same thing whatever the scope was; a listing holds only what is under the
 * folder, and a read of anything else is answered `outside` without reaching the reader behind it.
 */
export function scopedReader(reader: RepoReader, scope: string): RepoReader {
  if (scope === '') return reader;
  return {
    list: async () => {
      const listing = await reader.list();
      // Tokens stay beside their paths: a token kept for another file would be a wrong hint.
      const tokens = listingTokens(listing.paths, listing.tokens);
      const paths: string[] = [];
      const kept: string[] = [];
      for (const [index, path] of listing.paths.entries()) {
        if (!inScope(path, scope)) continue;
        paths.push(path);
        if (tokens) kept.push(tokens[index]!);
      }
      return { paths, truncated: listing.truncated, ...(tokens ? { tokens: kept } : {}) };
    },
    read: async (path) => {
      const normal = normalizeRepoPath(path);
      if (!normal || !inScope(normal, scope)) return { status: 'outside' };
      return reader.read(normal);
    },
  };
}
