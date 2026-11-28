/**
 * `RepoReader` over a folder the person picked in the browser (`showDirectoryPicker`): the same
 * limits and the same refusals as the desktop app's reader (`src-tauri/src/sources/reader.rs`).
 *
 * The browser hands over a handle to the folder and nothing else: no path, and no way above it.
 * Entries come as files and folders only; anything that says it is neither is left alone. What
 * this adds is what the handle does not do by itself:
 *
 * - **Names.** Version-control metadata, other people's code, anything that begins with a dot
 *   and the files that hold credentials are neither listed nor read (`discovery/refusals.ts`, the
 *   same tables the desktop holds), and neither is what a `.gitignore` hides (`ignore.ts`).
 * - **Limits.** `REPO_LIMITS`: files listed, folders deep, bytes of one file, files read.
 * - **Exact names.** A file is read only if this reader listed it, under the spelling its folder
 *   gave. A path that only resembles one (another case, another Unicode form) names nothing, and a
 *   path is taken as it is written: `a//b` or `./a` is not tidied into one that was listed.
 * - **One thing it cannot see.** A browser does not say how many names a file has, so a hard link
 *   is read here, where the desktop app and the command line refuse it.
 * - **Content.** A file past the cap is not read, measured before and again by what arrives; a
 *   file that is not text is said to be binary; one that holds a private key is refused whatever
 *   it is called.
 *
 * One reader serves one run: it lists once and reads what it listed.
 */

import { REPO_LIMITS, type ReadResult, type RepoLimits, type RepoListing, type RepoReader } from '../discovery/reader';
import { ignored, LIST_MATCH_WORK, MAX_IGNORE_BYTES, NO_IGNORES, rulesOf, withIgnores, type Ignores, type Spent } from '../discovery/ignore';
import { BINARY_SAMPLE, holdsPrivateKey, MAX_ENTRIES, MAX_LISTING_BYTES, MAX_PATH_BYTES, plainName, plainPath, refusedName, refusedPath, utf8Length } from '../discovery/refusals';

/** As much of a `File` as is read. */
export interface FileLike {
  readonly size: number;
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

/** As much of a `FileSystemFileHandle` as is used. */
export interface FileHandleLike {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<FileLike>;
}

/** As much of a `FileSystemDirectoryHandle` as is used. Nothing here can write, move or remove. */
export interface DirectoryHandleLike {
  readonly kind: 'directory';
  readonly name: string;
  entries(): AsyncIterable<[string, FileHandleLike | DirectoryHandleLike | { readonly kind: string }]>;
}

export { MAX_ENTRIES, MAX_LISTING_BYTES };

const REFUSED: ReadResult = { status: 'unreadable', detail: 'refused' };
const LIMIT: ReadResult = { status: 'unreadable', detail: 'limit' };

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Text as the other readers decode it: bytes that are not UTF-8 become U+FFFD, and a byte-order mark stays. */
const decode = (bytes: Uint8Array): string => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);

async function bytesOf(handle: FileHandleLike, most: number): Promise<Uint8Array | 'too-large' | null> {
  let file: FileLike;
  try {
    file = await handle.getFile();
  } catch {
    return null;
  }
  if (file.size > most) return 'too-large';
  try {
    // One byte past the cap: a file that grew since it was measured is found out.
    const bytes = new Uint8Array(await file.slice(0, most + 1).arrayBuffer());
    return bytes.byteLength > most ? 'too-large' : bytes;
  } catch {
    return null;
  }
}

/** The start of a file, up to `most` bytes: a `.gitignore` past its limit is read up to there. */
async function headOf(handle: FileHandleLike, most: number): Promise<Uint8Array | null> {
  try {
    const file = await handle.getFile();
    return new Uint8Array(await file.slice(0, most).arrayBuffer());
  } catch {
    return null;
  }
}

interface Level {
  dir: DirectoryHandleLike;
  /** From the picked folder down, `/`-separated; empty for the folder itself. */
  rel: string;
  /** Each name of `rel`, split into characters, for the `.gitignore` matcher. */
  names: string[][];
  ignores: Ignores;
}

export function directoryHandleReader(root: DirectoryHandleLike, limits: RepoLimits = REPO_LIMITS): RepoReader {
  /** Every file the listing kept, by its path: the only files a read can reach. */
  const files = new Map<string, FileHandleLike>();
  /** The `.gitignore` patterns that apply inside each folder the listing walked, by the folder's path. */
  const rulesIn = new Map<string, Ignores>();
  let listing: Promise<RepoListing> | undefined;
  let reads = 0;

  const walk = async (): Promise<RepoListing> => {
    let truncated = false;
    let looked = 0;
    let bytes = 0;
    /** The work spent on `.gitignore` matching: a file written to make it slow ends the listing, not the patience of whoever waits. */
    const spent: Spent = { work: 0 };
    const pending: Level[] = [{ dir: root, rel: '', names: [], ignores: NO_IGNORES }];
    walking: while (pending.length > 0) {
      const level = pending.pop()!;
      const entries: [string, FileHandleLike | DirectoryHandleLike | { readonly kind: string }][] = [];
      try {
        for await (const entry of level.dir.entries()) {
          looked += 1;
          if (looked > MAX_ENTRIES) {
            truncated = true;
            break;
          }
          entries.push(entry);
        }
      } catch {
        // A folder that can't be read makes the listing incomplete, which a run must know.
        truncated = true;
        continue;
      }
      // The order a browser lists in must not decide which files a limit keeps.
      entries.sort((a, b) => compare(a[0], b[0]));

      // This folder's own `.gitignore` speaks for everything under it. In any case of the name:
      // Git reads `.GITIGNORE` on a volume that ignores case, and here it is read on all of them.
      let ignores = level.ignores;
      for (const [name, handle] of entries) {
        if (handle.kind !== 'file' || name.toLowerCase() !== '.gitignore') continue;
        const head = await headOf(handle as FileHandleLike, MAX_IGNORE_BYTES);
        if (head) ignores = withIgnores(ignores, level.names.length, rulesOf(decode(head)));
      }

      rulesIn.set(level.rel, ignores);
      const parent = level.names.length > 0 ? level.names[level.names.length - 1]!.join('') : null;
      const folders: Level[] = [];
      for (const [name, handle] of entries) {
        if (spent.work > LIST_MATCH_WORK) {
          truncated = true;
          break walking;
        }
        if ((handle.kind !== 'file' && handle.kind !== 'directory') || !plainName(name)) continue;
        const directory = handle.kind === 'directory';
        if (refusedName(parent, name, directory) !== null) continue;
        const names = [...level.names, [...name]];
        if (ignored(ignores, names, directory, spent)) continue;
        const path = level.rel === '' ? name : `${level.rel}/${name}`;
        if (directory) {
          // As the command line's reader counts it: the folder itself is depth 0.
          if (names.length > limits.maxDepth) truncated = true;
          else folders.push({ dir: handle as DirectoryHandleLike, rel: path, names, ignores });
          continue;
        }
        const size = utf8Length(path);
        if (size > MAX_PATH_BYTES) {
          truncated = true;
          continue;
        }
        if (files.size >= limits.maxFiles || bytes + size > MAX_LISTING_BYTES) {
          truncated = true;
          break walking;
        }
        bytes += size;
        files.set(path, handle as FileHandleLike);
      }
      // Popped last-in first-out, so reversed to walk them in name order.
      for (let i = folders.length - 1; i >= 0; i -= 1) pending.push(folders[i]!);
      if (looked > MAX_ENTRIES) break;
    }
    return { paths: [...files.keys()].sort(compare), truncated };
  };

  const list = (): Promise<RepoListing> => (listing ??= walk());

  /** Why a path the listing does not hold is not read: a name that is never read, one a `.gitignore` hides, or nothing there. */
  const unlisted = (names: readonly string[]): ReadResult => {
    if (refusedPath(names) !== null || names.length > limits.maxDepth + 1) return REFUSED;
    const chars = names.map((name) => [...name]);
    for (let i = 0; i < names.length; i += 1) {
      // The folder this name is in, if the listing walked it: one it did not walk has nothing to say.
      const rules = rulesIn.get(names.slice(0, i).join('/'));
      if (!rules) break;
      if (ignored(rules, chars.slice(0, i + 1), i + 1 < names.length)) return REFUSED;
    }
    return { status: 'missing' };
  };

  return {
    list: async () => {
      const made = await list();
      return { paths: [...made.paths], truncated: made.truncated };
    },
    read: async (path) => {
      // As it was asked for, with nothing tidied: a path that would need it (`a//b`, `./a`, a
      // backslash, a space after it) is not one any reader's listing gave, and every reader of a
      // source answers it the same.
      const names = plainPath(path);
      if (!names) return { status: 'outside' };
      await list();
      const handle = files.get(path);
      // Ignored by a `.gitignore`, or simply not there: either way nothing this reader listed.
      if (!handle) return unlisted(names);
      if (reads >= limits.maxReads) return LIMIT;
      reads += 1;
      const bytes = await bytesOf(handle, limits.maxFileBytes);
      if (bytes === 'too-large') return { status: 'too-large' };
      if (bytes === null) return { status: 'unreadable' };
      if (bytes.subarray(0, BINARY_SAMPLE).includes(0)) return { status: 'binary' };
      const text = decode(bytes);
      return holdsPrivateKey(text) ? REFUSED : { status: 'ok', text };
    },
  };
}
