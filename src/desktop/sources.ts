/**
 * A connected source in the desktop app: a folder the person picks in the system's own dialog,
 * which the shell reads (`src-tauri/src/sources/`).
 *
 * The page never learns where the folder is. It holds a handle the shell made for this run of the
 * app, standing for one document's one source, and names files by their path inside the source.
 * Which document is said with what the page holds for it (`SourceDocument`: the file's own handle,
 * or a draft's id), never with the `metadata.id` inside the file, so a copy of a file made outside
 * the app has none of the original's connections.
 * The shell enforces every limit and refusal itself; what is checked again here is only that an
 * answer has the shape a reader's answer has, so nothing else the shell might say (an error's
 * wording, a field this version does not know) travels on into a run.
 */

import { normalizeRepoPath, normalizeScope, scopedReader, type ReadResult, type RepoListing, type RepoReader } from '../discovery/reader';
import type { CommitHint, SourceAccess } from '../sources/access';
import { setSourceAccess, setSourceDocumentKey } from '../sources/reach';
import { removeSource, writeScope } from '../sources/storage';
import { copyIdOf, type CopyKey } from '../evolution/identity';
import { sha256Hex } from '../lib/sha256';
import type { DesktopApi, Handle, SourceDocument } from './api';

const NOT_LISTED: RepoListing = { paths: [], truncated: true };
const STATUSES: readonly string[] = ['missing', 'too-large', 'binary', 'outside', 'unreadable'];
/** The words the shell may add to a file it did not read. Anything else is dropped. */
const DETAILS: readonly string[] = ['refused', 'revoked', 'limit', 'offline'];

function listingOf(value: unknown): RepoListing {
  const raw = value as Partial<RepoListing> | null;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.paths)) return NOT_LISTED;
  return { paths: raw.paths.filter((path): path is string => typeof path === 'string'), truncated: raw.truncated !== false };
}

function readOf(value: unknown): ReadResult {
  const raw = value as { status?: unknown; text?: unknown; detail?: unknown } | null;
  if (!raw || typeof raw !== 'object') return { status: 'unreadable' };
  if (raw.status === 'ok') return typeof raw.text === 'string' ? { status: 'ok', text: raw.text } : { status: 'unreadable' };
  if (raw.status === 'missing') return { status: 'missing' };
  if (typeof raw.status !== 'string' || !STATUSES.includes(raw.status)) return { status: 'unreadable' };
  const status = raw.status as Exclude<ReadResult['status'], 'ok' | 'missing'>;
  return typeof raw.detail === 'string' && DETAILS.includes(raw.detail) ? { status, detail: raw.detail } : { status };
}

/**
 * `RepoReader` over a source the shell holds, kept to `scope`. It answers with a status and never
 * throws: a handle that stopped working, a folder that moved and a shell that failed are all a
 * listing that is not complete, or a file that was not read, and none of them carries a path.
 */
export function desktopRepoReader(api: Pick<DesktopApi, 'sourceList' | 'sourceRead'>, doc: SourceDocument, handle: Handle, scope = ''): RepoReader {
  const whole: RepoReader = {
    list: async () => {
      try {
        return listingOf(await api.sourceList(doc, handle, scope));
      } catch {
        return NOT_LISTED;
      }
    },
    read: async (path) => {
      const normal = normalizeRepoPath(path);
      if (!normal) return { status: 'outside' };
      try {
        return readOf(await api.sourceRead(doc, handle, normal));
      } catch {
        return { status: 'unreadable' };
      }
    },
  };
  return scopedReader(whole, scope);
}

const HINTS: readonly string[] = ['contains', 'absent', 'unknown'];

type SourceApi = Pick<DesktopApi, 'sourceConnect' | 'sourceReconnect' | 'sourceResolve' | 'sourceSetScope' | 'sourceList' | 'sourceRead' | 'sourceRevision' | 'sourceForget'>;

/**
 * What this device keeps a working copy's sources under (`sources/storage.ts`): the copy, as
 * history knows it (a saved file by its path, a draft by its recovery entry), never the
 * `metadata.id` inside, which a copy of the file made outside the app shares. Hashed: it is a key,
 * and a path has no business being read back out of it.
 */
export function sourceKeyOf(copy: CopyKey): string {
  return `copy_${sha256Hex(copyIdOf(copy)).slice(0, 40)}`;
}

/** The document open now: the key its sources are kept under on the page, and what tells the shell which document it is. */
export interface OpenSourceDocument {
  key: string;
  doc: SourceDocument;
}

/**
 * Sources as the shell reaches them. `open` says which document is open now. Every call is for
 * the document its key names, and one for a document that is no longer the open one reaches
 * nothing: the shell is only ever told about a document the page holds something for.
 */
export function desktopSourceAccess(api: SourceApi, open: () => OpenSourceDocument | null): SourceAccess {
  const docOf = (key: string): SourceDocument | null => {
    const now = open();
    return now && now.key === key ? now.doc : null;
  };
  return {
    connect: async (key, sourceId) => {
      const doc = docOf(key);
      const connected = doc ? await api.sourceConnect(doc, sourceId) : null;
      if (!connected) return null;
      await writeScope(key, sourceId, '');
      return { name: connected.name };
    },
    reconnect: async (key, sourceId, commit) => {
      const doc = docOf(key);
      const connected = doc ? await api.sourceReconnect(doc, sourceId, commit) : null;
      if (!connected) return null;
      await writeScope(key, sourceId, '');
      return { name: connected.name, commit: HINTS.includes(connected.commit) ? (connected.commit as CommitHint) : 'unknown' };
    },
    open: async (key, sourceId, scope) => {
      const normal = normalizeScope(scope);
      const doc = docOf(key);
      const resolved = doc ? await api.sourceResolve(doc, sourceId).catch(() => null) : null;
      if (!doc || !resolved) return { unavailable: 'not-connected' };
      if (!resolved.reachable || normal === null) return { unavailable: 'unreachable' };
      // Nothing runs Git, so whether the tree is clean is not known, and is not said.
      const revision = await api.sourceRevision(doc, resolved.handle).catch(() => ({}) as { commit?: string });
      const commit = typeof revision.commit === 'string' && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(revision.commit) ? revision.commit : undefined;
      return { reader: desktopRepoReader(api, doc, resolved.handle, normal), ...(commit === undefined ? {} : { revision: { commit } }) };
    },
    setScope: async (key, sourceId, scope) => {
      const normal = normalizeScope(scope);
      const doc = docOf(key);
      const resolved = normal === null || !doc ? null : await api.sourceResolve(doc, sourceId).catch(() => null);
      if (!doc || !resolved || normal === null) return false;
      try {
        await api.sourceSetScope(doc, resolved.handle, normal);
      } catch {
        return false;
      }
      return writeScope(key, sourceId, normal);
    },
    forget: async (key, sourceId) => {
      const doc = docOf(key);
      const resolved = doc ? await api.sourceResolve(doc, sourceId).catch(() => null) : null;
      if (doc && resolved) await api.sourceForget(doc, resolved.handle).catch(() => undefined);
      await removeSource(key, sourceId);
    },
  };
}

/**
 * From here on, sources are reached through the shell, and kept on the page under the working
 * copy that is open (`sourceKeyOf`) in place of the diagram's own id. Called once, as the desktop
 * app starts.
 */
export function installDesktopSources(api: SourceApi, open: () => OpenSourceDocument | null): void {
  setSourceAccess(desktopSourceAccess(api, open));
  setSourceDocumentKey(() => open()?.key ?? null);
}
