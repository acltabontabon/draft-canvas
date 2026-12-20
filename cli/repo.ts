/**
 * The repository reader `draftcanvas discover` reads a folder with: one folder, read and never
 * written, exactly as the desktop app and the browser read a connected source
 * (`src-tauri/src/sources/reader.rs`, `src/sources/directoryReader.ts`), by the same rules
 * (`src/discovery/refusals.ts`, `src/discovery/ignore.ts`), so one folder gives one snapshot whichever
 * of the three read it.
 *
 * - Version-control metadata, other people's code, anything that begins with a dot and the files that
 *   hold credentials are neither listed nor read; nor is what a `.gitignore` hides, at any level.
 * - A link is never followed, in or out, and a file with more than one name (a hard link) is not read.
 * - A file whose text holds a private key is refused whatever it is called.
 * - A listing stops at `maxFiles` and `maxDepth` and says it stopped. A file past `maxFileBytes`,
 *   or one that is not text, is reported and not read. Only a regular file is opened, and never
 *   waited on: a named pipe is answered as not a file.
 * - No command is run and nothing is fetched: this module uses the file system and nothing else.
 */

import { constants, lstatSync, openSync, closeSync, readSync, fstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { normalizeRepoPath, REPO_LIMITS, type ReadResult, type RepoLimits, type RepoListing, type RepoReader } from '../src/discovery/reader';
import { ignored, LIST_MATCH_WORK, MAX_IGNORE_BYTES, NO_IGNORES, rulesOf, withIgnores, type Ignore, type Ignores, type Spent } from '../src/discovery/ignore';
import { holdsPrivateKey, MAX_ENTRIES, MAX_LISTING_BYTES, MAX_PATH_BYTES, plainName, plainPath, refusedName, refusedPath, utf8Length } from '../src/discovery/refusals';

export class RepoError extends Error {}

const REFUSED: ReadResult = { status: 'unreadable', detail: 'refused' };

/**
 * Opened for reading and never waited on: a named pipe nobody writes to would hold the open itself
 * until someone did. Where the platform has no such flag (Windows), there are no such pipes either.
 */
const READ_NOW = constants.O_NONBLOCK === undefined ? constants.O_RDONLY : constants.O_RDONLY | constants.O_NONBLOCK;

/**
 * The patterns of every `.gitignore` in `dir`: a regular file of that name in any case (Git reads
 * `.GITIGNORE` on a volume that ignores case; here it is read on all of them, as the other readers
 * of a source do). A linked one is never read.
 */
function ignoreRules(dir: string): Ignore[] {
  const rules: Ignore[] = [];
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.toLowerCase() === '.gitignore').sort();
  } catch {
    return rules;
  }
  for (const name of names) {
    let handle: number | undefined;
    try {
      const path = join(dir, name);
      if (!lstatSync(path).isFile()) continue;
      handle = openSync(path, 'r');
      const bytes = Buffer.alloc(Math.min(fstatSync(handle).size, MAX_IGNORE_BYTES));
      let got = 0;
      while (got < bytes.length) {
        const n = readSync(handle, bytes, got, bytes.length - got, got);
        if (n === 0) break;
        got += n;
      }
      rules.push(...rulesOf(bytes.subarray(0, got).toString('utf8')));
    } catch {
      // Not read: it hides nothing.
    } finally {
      if (handle !== undefined) closeSync(handle);
    }
  }
  return rules;
}

/** Whether the file at `path` has one name only. */
function singleName(path: string): boolean {
  try {
    return lstatSync(path).nlink === 1;
  } catch {
    return false;
  }
}

export function fileSystemReader(folder: string, limits: RepoLimits = REPO_LIMITS): RepoReader {
  let root: string;
  try {
    root = realpathSync(resolve(folder));
    if (!statSync(root).isDirectory()) throw new RepoError(`${folder} is not a folder.`);
  } catch (error) {
    if (error instanceof RepoError) throw error;
    throw new RepoError(`${folder} could not be opened as a folder.`);
  }
  let listing: RepoListing | undefined;

  /** Each folder's `.gitignore` patterns, read once for this reader: a run reads thousands of files under the same few folders. */
  const rules = new Map<string, Ignore[]>();
  const rulesIn = (dir: string): Ignore[] => {
    let known = rules.get(dir);
    if (!known) {
      known = ignoreRules(dir);
      rules.set(dir, known);
    }
    return known;
  };

  /** The listing of a source: by the rules every reader of a source keeps to. */
  const listSource = (): RepoListing => {
    const paths: string[] = [];
    let truncated = false;
    let looked = 0;
    let bytes = 0;
    const spent: Spent = { work: 0 };
    const pending: { dir: string; relative: string; names: string[][]; ignores: Ignores }[] = [{ dir: root, relative: '', names: [], ignores: NO_IGNORES }];
    walking: while (pending.length > 0) {
      const level = pending.pop()!;
      let entries;
      try {
        entries = readdirSync(level.dir, { withFileTypes: true });
      } catch {
        // A folder that can't be read makes the listing incomplete, which a run must know.
        truncated = true;
        continue;
      }
      // The order a file system lists in must not decide which files a limit keeps.
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      const ignores = withIgnores(level.ignores, level.names.length, rulesIn(level.dir));
      const parent = level.names.length > 0 ? level.names[level.names.length - 1]!.join('') : null;
      const folders: typeof pending = [];
      for (const entry of entries) {
        looked += 1;
        if (looked > MAX_ENTRIES || spent.work > LIST_MATCH_WORK) {
          truncated = true;
          break walking;
        }
        const directory = entry.isDirectory();
        // A link is neither listed nor entered, wherever it leads; nor is anything that is not a file or a folder.
        if (entry.isSymbolicLink() || (!directory && !entry.isFile()) || !plainName(entry.name)) continue;
        if (refusedName(parent, entry.name, directory) !== null) continue;
        const names = [...level.names, [...entry.name]];
        if (ignored(ignores, names, directory, spent)) continue;
        const path = level.relative ? `${level.relative}/${entry.name}` : entry.name;
        if (directory) {
          if (names.length > limits.maxDepth) truncated = true;
          else folders.push({ dir: join(level.dir, entry.name), relative: path, names, ignores });
          continue;
        }
        // A file with a second name (a hard link) is not one: the other name may be anywhere.
        if (!singleName(join(level.dir, entry.name))) continue;
        const size = utf8Length(path);
        if (size > MAX_PATH_BYTES) {
          truncated = true;
          continue;
        }
        if (paths.length >= limits.maxFiles || bytes + size > MAX_LISTING_BYTES) {
          truncated = true;
          break walking;
        }
        bytes += size;
        paths.push(path);
      }
      // Popped last-in first-out, so reversed to walk them in name order.
      for (let i = folders.length - 1; i >= 0; i -= 1) pending.push(folders[i]!);
    }
    paths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return { paths, truncated };
  };

  /** Why a file of a source is not read for its name or its place, before anything is opened; `null` when it may be. */
  const refusedAsSource = (names: readonly string[]): ReadResult | null => {
    if (names.length > limits.maxDepth + 1 || refusedPath(names) !== null) return REFUSED;
    const chars = names.map((name) => [...name]);
    let ignores = NO_IGNORES;
    let dir = root;
    for (let i = 0; i < names.length; i += 1) {
      ignores = withIgnores(ignores, i, rulesIn(dir));
      if (ignored(ignores, chars.slice(0, i + 1), i + 1 < names.length)) return REFUSED;
      dir = join(dir, names[i]!);
    }
    return null;
  };

  const list = (): RepoListing => {
    listing ??= listSource();
    return listing;
  };

  const read = (path: string): ReadResult => {
    // As it was asked for, with nothing tidied: `a//b`, `./a`, a backslash or a space after it
    // is not a path any reader's listing gave, and every reader of a source answers it the same.
    // A space before it is a name like any other, and names the file called that or none.
    const parts = plainPath(path);
    if (!parts) return { status: 'outside' };
    const refused = refusedAsSource(parts);
    if (refused) return refused;
    const wanted = join(root, ...parts);
    let real: string;
    try {
      lstatSync(wanted);
      // The native call: it answers with the spelling the file system has, so a name in another
      // case or another Unicode form is not the path that was asked for.
      real = realpathSync.native(wanted);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return code === 'ENOENT' || code === 'ENOTDIR' ? { status: 'missing' } : { status: 'unreadable' };
    }
    // Read without following a link at any step, in or out: what the path resolves to has to be
    // the path itself.
    if (real !== wanted) return { status: 'outside' };
    // Only a regular file is opened at all: a pipe, a socket or a device is answered before it can
    // be waited on. Checked again on the open handle, for one swapped in between.
    try {
      if (!lstatSync(real).isFile()) return { status: 'unreadable' };
    } catch {
      return { status: 'unreadable' };
    }
    let handle: number | undefined;
    try {
      handle = openSync(real, READ_NOW);
      const info = fstatSync(handle);
      if (!info.isFile()) return { status: 'unreadable' };
      // A second name for the file may be anywhere, outside the folder included.
      if (info.nlink > 1) return { status: 'outside' };
      if (info.size > limits.maxFileBytes) return { status: 'too-large' };
      const bytes = Buffer.alloc(info.size);
      let got = 0;
      while (got < bytes.length) {
        const n = readSync(handle, bytes, got, bytes.length - got, got);
        if (n === 0) break;
        got += n;
      }
      const content = bytes.subarray(0, got);
      if (content.subarray(0, 8192).includes(0)) return { status: 'binary' };
      const text = content.toString('utf8');
      // A key in a file of any name: refused by what it says. (A `.pem` is as often
      // a certificate as a key, so its name alone no longer decides.)
      if (holdsPrivateKey(text)) return REFUSED;
      return { status: 'ok', text };
    } catch {
      return { status: 'unreadable' };
    } finally {
      if (handle !== undefined) closeSync(handle);
    }
  };

  return { list: async () => list(), read: async (path) => read(path) };
}

function existsAt(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Where `target` is inside `folder`, as the reader names it (relative, forward slashes), or `null`
 * when it is not inside. Told through every link, so a second spelling of the same place is the
 * same place; `target` need not exist yet, only the folder it would be in.
 */
export function pathInside(folder: string, target: string): string | null {
  try {
    // Spelled as the disk has it (`realpathSync.native`): on a file system that ignores case,
    // `Package.json` typed is `package.json` listed, and a check against the reader's names that
    // kept the typed spelling let an output be written over a file the reader reads.
    const root = realpathSync.native(resolve(folder));
    const wanted = resolve(target);
    const real = existsAt(wanted) ? realpathSync.native(wanted) : join(realpathSync.native(dirname(wanted)), basename(wanted));
    const within = relative(root, real);
    if (within === '' || within.startsWith('..') || resolve(root, within) !== real) return null;
    return normalizeRepoPath(within.split(sep).join('/'));
  } catch {
    return null;
  }
}

/**
 * `reader` without some of its files: not listed, and answered `missing`. For files that are in the
 * folder and are not the repository's: the snapshot a run is about to write there, the earlier one
 * it was handed.
 */
export function excluding(reader: RepoReader, paths: readonly string[]): RepoReader {
  const left = new Set(paths);
  if (left.size === 0) return reader;
  return {
    list: async () => {
      const listing = await reader.list();
      return { paths: listing.paths.filter((path) => !left.has(path)), truncated: listing.truncated };
    },
    read: async (path) => (left.has(normalizeRepoPath(path) ?? '') ? { status: 'missing' } : reader.read(path)),
  };
}
