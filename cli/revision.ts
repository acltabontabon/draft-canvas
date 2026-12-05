/**
 * A repository at one of its commits, read as a connected source is: the reader `draftcanvas
 * changes` compares the working tree with.
 *
 * The commit is read straight from the repository's object store with a Git library, as the review
 * does (`review.ts`): no `git` program is run, so no hook, filter or configuration in the
 * repository has any say, nothing is checked out and nothing is fetched.
 *
 * It keeps to the rules every reader of a source keeps to (`repo.ts` read as a source,
 * `src/discovery/refusals.ts`, `src/discovery/ignore.ts`), so the same files give the same reading
 * whether they are on disk or in a commit: version-control metadata, other people's code, names
 * that begin with a dot and files that hold credentials are neither listed nor read; nor is what a
 * `.gitignore` of that commit hides, though Git itself still tracks it; a link is never followed
 * and a submodule never entered; and a file whose text holds a private key is refused whatever it
 * is called. The same limits bound the listing, and a listing that stopped says so.
 */

import * as fs from 'node:fs';
import git from 'isomorphic-git';
import { REPO_LIMITS, type ReadResult, type RepoLimits, type RepoListing, type RepoReader } from '../src/checks/evidence/reader';
import { ignored, LIST_MATCH_WORK, MAX_IGNORE_BYTES, NO_IGNORES, rulesOf, withIgnores, type Ignore, type Ignores, type Spent } from '../src/discovery/ignore';
import { BINARY_SAMPLE, holdsPrivateKey, MAX_ENTRIES, MAX_LISTING_BYTES, MAX_PATH_BYTES, plainName, plainPath, refusedName, utf8Length } from '../src/discovery/refusals';

const REFUSED: ReadResult = { status: 'unreadable', detail: 'refused' };

/** A regular file, executable or not. Anything else in a tree is a link (`120000`) or a submodule. */
const isFile = (mode: string): boolean => mode === '100644' || mode === '100755';

export interface RevisionReader extends RepoReader {
  /** The size in bytes of a listed file, without reading it. */
  size(path: string): Promise<number | undefined>;
}

export interface RevisionOptions {
  /**
   * A path the folder this commit is compared with passes over: a file with a second name there
   * is neither listed nor read by its reader, and Git cannot tell one. Passed over here too, the
   * commit and the folder give one snapshot, and the file never reads as no longer found.
   */
  passOver?: (path: string) => boolean;
}

/** The repository at `dir` as it was at `commit` (a full object id), read as a source. */
export function revisionReader(dir: string, commit: string, limits: RepoLimits = REPO_LIMITS, options: RevisionOptions = {}): RevisionReader {
  const cache = {};
  /** Every file that may be read, by path, to the blob that holds it. */
  const blobs = new Map<string, string>();
  /** Files and folders the rules hide: asked for, they are answered as refused, never as missing. */
  const hiddenFiles = new Set<string>();
  const hiddenFolders: string[] = [];
  let listing: Promise<RepoListing> | undefined;

  const rulesIn = async (entries: readonly { mode: string; path: string; oid: string }[]): Promise<Ignore[]> => {
    const rules: Ignore[] = [];
    for (const entry of entries.filter((candidate) => candidate.path.toLowerCase() === '.gitignore' && isFile(candidate.mode)).sort((a, b) => (a.path < b.path ? -1 : 1))) {
      try {
        const { blob } = await git.readBlob({ fs, dir, oid: entry.oid, cache });
        rules.push(...rulesOf(Buffer.from(blob.subarray(0, MAX_IGNORE_BYTES)).toString('utf8')));
      } catch {
        // Not read: it hides nothing.
      }
    }
    return rules;
  };

  const list = async (): Promise<RepoListing> => {
    const paths: string[] = [];
    let truncated = false;
    let looked = 0;
    let bytes = 0;
    const spent: Spent = { work: 0 };
    const { tree } = await git.readTree({ fs, dir, oid: commit, cache });
    const pending: { entries: typeof tree; relative: string; names: string[][]; ignores: Ignores }[] = [{ entries: tree, relative: '', names: [], ignores: NO_IGNORES }];
    walking: while (pending.length > 0) {
      const level = pending.pop()!;
      // The order a tree lists in must not decide which files a limit keeps.
      const entries = [...level.entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      const ignores = withIgnores(level.ignores, level.names.length, await rulesIn(entries));
      const parent = level.names.length > 0 ? level.names[level.names.length - 1]!.join('') : null;
      const folders: typeof pending = [];
      for (const entry of entries) {
        looked += 1;
        if (looked > MAX_ENTRIES || spent.work > LIST_MATCH_WORK) {
          truncated = true;
          break walking;
        }
        const directory = entry.type === 'tree';
        // A link is neither listed nor entered, wherever it leads; nor is a submodule.
        if ((!directory && (entry.type !== 'blob' || !isFile(entry.mode))) || !plainName(entry.path)) continue;
        const path = level.relative ? `${level.relative}/${entry.path}` : entry.path;
        const names = [...level.names, [...entry.path]];
        if (refusedName(parent, entry.path, directory) !== null || ignored(ignores, names, directory, spent)) {
          if (directory) hiddenFolders.push(`${path}/`);
          else hiddenFiles.add(path);
          continue;
        }
        if (directory) {
          if (names.length > limits.maxDepth) truncated = true;
          else {
            try {
              folders.push({ entries: (await git.readTree({ fs, dir, oid: entry.oid, cache })).tree, relative: path, names, ignores });
            } catch {
              // A folder that can't be read makes the listing incomplete, which a run must know.
              truncated = true;
            }
          }
          continue;
        }
        if (options.passOver?.(path)) continue;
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
        blobs.set(path, entry.oid);
      }
      // Popped last-in first-out, so reversed to walk them in name order.
      for (let i = folders.length - 1; i >= 0; i -= 1) pending.push(folders[i]!);
    }
    paths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return { paths, truncated };
  };
  const listed = (): Promise<RepoListing> => (listing ??= list());

  const read = async (path: string): Promise<ReadResult> => {
    // As it was asked for, with nothing tidied: the answer every reader of a source gives.
    const names = plainPath(path);
    if (!names) return { status: 'outside' };
    await listed();
    const oid = blobs.get(path);
    if (oid === undefined) return hiddenFiles.has(path) || hiddenFolders.some((folder) => path.startsWith(folder)) || names.length > limits.maxDepth + 1 ? REFUSED : { status: 'missing' };
    try {
      const { blob } = await git.readBlob({ fs, dir, oid, cache });
      if (blob.byteLength > limits.maxFileBytes) return { status: 'too-large' };
      const content = Buffer.from(blob);
      if (content.subarray(0, BINARY_SAMPLE).includes(0)) return { status: 'binary' };
      const text = content.toString('utf8');
      if (holdsPrivateKey(text)) return REFUSED;
      return { status: 'ok', text };
    } catch {
      return { status: 'unreadable' };
    }
  };

  const size = async (path: string): Promise<number | undefined> => {
    await listed();
    const oid = blobs.get(path);
    if (oid === undefined) return undefined;
    try {
      return (await git.readBlob({ fs, dir, oid, cache })).blob.byteLength;
    } catch {
      return undefined;
    }
  };

  return { list: listed, read, size };
}
