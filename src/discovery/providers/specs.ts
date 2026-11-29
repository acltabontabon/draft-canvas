/**
 * What the two specification readers (`openapi.ts`, `asyncapi.ts`) share: which files are theirs,
 * what a document is called, and how a `$ref` is kept when it is not followed.
 *
 * A specification is read as data (`data.ts`) and never followed anywhere: a `$ref` to another file
 * is not read, nothing is fetched, and the document is said to be read only as far as it goes.
 */

import type { ProviderContext } from '../run';
import type { Kept } from '../sanitize';

/** Specifications read by one reader in one run, shallowest first. */
export const MAX_SPEC_FILES = 32;

/** The folders a specification is looked for under, besides the top of the source. */
export const SPEC_FOLDERS: ReadonlySet<string> = new Set(['api', 'docs', 'spec', 'specs', 'contracts']);

/**
 * Folders whose files are never read as a specification: what a build made or fetched, and tests,
 * whose documents are fixtures and not the source's own.
 */
const NOT_READ: ReadonlySet<string> = new Set(['node_modules', 'target', 'build', 'dist', 'out', 'vendor', '.git', '.gradle', 'test', 'tests', '__tests__', 'testdata', 'test-data', 'fixtures', '__fixtures__', 'e2e']);

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
export const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/** Whether `path` is somewhere a specification is read from: not under a build's or a test's folder. */
function readable(path: string): boolean {
  return !path.split('/').some((part) => NOT_READ.has(part));
}

/** Whether `path` is at the top of the source or anywhere under one of `SPEC_FOLDERS`. */
function atTopOrSpecFolder(path: string): boolean {
  const parts = path.split('/');
  return parts.length === 1 || SPEC_FOLDERS.has(parts[0]!);
}

/**
 * The files a reader takes out of a listing: `anywhere` matches a file's name wherever it is,
 * `placed` only at the top of the source or under one of `SPEC_FOLDERS`. Shallowest first.
 */
export function selectSpecs(paths: readonly string[], anywhere: RegExp | null, placed: RegExp): string[] {
  return paths
    .filter((path) => {
      if (!readable(path)) return false;
      const name = baseName(path);
      return (anywhere !== null && anywhere.test(name)) || (placed.test(name) && atTopOrSpecFolder(path));
    })
    .sort((a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : a > b ? 1 : 0));
}

/** How a document is named, and how that is known: `found` when `info.title` is kept as it is. */
export interface DocumentName {
  name: Kept;
  origin: 'found' | 'inferred';
  /** The key of the sentence that says where an inferred name came from. */
  sentence?: 'titleWithDashes' | 'namedForFolder' | 'namedForSource';
}

/**
 * What a specification is called: its `info.title` as it is written, when that is a name; the
 * title with dashes for its spaces, said to be; its folder's name; or what the person calls the
 * source. Nothing else is made up.
 */
export function documentName(context: ProviderContext, path: string, title: string | undefined): DocumentName | null {
  const exact = context.sanitize.name(title);
  if (exact !== null) return { name: exact, origin: 'found' };
  if (typeof title === 'string' && title.length <= 160) {
    const words = title.trim().split(/[ \t]+/);
    const dashed = words.length > 1 && words.length <= 12 ? context.sanitize.name(words.join('-')) : null;
    if (dashed !== null) return { name: dashed, origin: 'inferred', sentence: 'titleWithDashes' };
  }
  const folder = folderOf(path);
  const named = folder === '' ? null : context.sanitize.name(baseName(folder));
  if (named !== null) return { name: named, origin: 'inferred', sentence: 'namedForFolder' };
  return context.source.name === null ? null : { name: context.source.name, origin: 'inferred', sentence: 'namedForSource' };
}

/**
 * A `$ref` that is not followed, as the key a fact can be named by: the file it points into, or,
 * for a pointer inside this document, its last part. `null` when neither is a key.
 */
export function refKey(context: ProviderContext, ref: string): Kept | null {
  if (ref.length > 400) return null;
  const hash = ref.indexOf('#');
  const file = hash === -1 ? ref : ref.slice(0, hash);
  if (file !== '') return context.sanitize.key(baseName(file));
  const pointer = ref.slice(hash + 1);
  return context.sanitize.key(pointer.slice(pointer.lastIndexOf('/') + 1));
}

/** A host as an address or a bare `host:port` writes it: the scheme, the user, the path and the query are never kept. */
export function hostOf(context: ProviderContext, text: string): { host: Kept; port?: number } | null {
  return text.includes('://') ? context.sanitize.urlHost(text) : context.sanitize.host(text);
}

/** Steps of work, beyond reading, that cost what reading four kilobytes costs. */
export const STEPS_PER_UNIT = 250;
