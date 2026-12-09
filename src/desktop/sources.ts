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

import { listingTokens, normalizeScope, scopedReader, type ReadResult, type RepoListing, type RepoReader } from '../discovery/reader';
import { plainPath } from '../discovery/refusals';
import type { CommitHint, ObservedSource, SourceAccess } from '../sources/access';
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
      try {
        return readOf(await api.sourceRead(doc, handle, path));
      } catch {
        return { status: 'unreadable' };
      }
    },
  };
  // A path is taken as it is written, as the shell takes it: one that would need tidying
  // (`a//b`, `./a`, a backslash) is not one a listing gave, and is not sent at all.
  const scoped = scopedReader(whole, scope);
  return { list: scoped.list, read: async (path) => (plainPath(path) ? scoped.read(path) : { status: 'outside' }) };
}

const HINTS: readonly string[] = ['contains', 'absent', 'unknown'];

type SourceApi = Pick<DesktopApi, 'sourceConnect' | 'sourceReconnect' | 'sourceResolve' | 'sourceSetScope' | 'sourceList' | 'sourceRead' | 'sourceRevision' | 'sourceForget'> &
  Partial<Pick<DesktopApi, 'sourceWatch' | 'sourceObserve' | 'sourceNote'>>;

const TOKEN = /^[0-9a-f]{32}$/;
const COMMIT_ID = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const WATCH_STATES: readonly string[] = ['watching', 'partial', 'off'];
const CONTEXT_KINDS: readonly string[] = ['branch', 'detached', 'none', 'busy'];

/**
 * An observation as the page takes it from the shell: every field held to its shape, a listing
 * whose tokens do not line up dropped to a listing without them, and anything else (a folder
 * gone, an answer that is not one) `null`. Never a path outside the listing, never the shell's words.
 */
export function observationOf(value: unknown): Omit<ObservedSource, 'reader' | 'revision'> & { commit?: string; listing?: RepoListing } | null {
  const raw = value as Record<string, unknown> | null;
  if (!raw || typeof raw !== 'object' || typeof raw.state !== 'string' || !WATCH_STATES.includes(raw.state)) return null;
  if (typeof raw.root !== 'string' || !TOKEN.test(raw.root) || typeof raw.tree !== 'string' || !TOKEN.test(raw.tree)) return null;
  const context = raw.context as { kind?: unknown; token?: unknown } | null;
  if (!context || typeof context !== 'object' || typeof context.kind !== 'string' || !CONTEXT_KINDS.includes(context.kind)) return null;
  const token = typeof context.token === 'string' && (TOKEN.test(context.token) || (context.token === '' && (context.kind === 'busy' || context.kind === 'none'))) ? context.token : null;
  if (token === null) return null;
  const commit = typeof raw.commit === 'string' && COMMIT_ID.test(raw.commit) ? raw.commit : undefined;
  const base = { state: raw.state as ObservedSource['state'], root: raw.root, tree: raw.tree, context: { kind: context.kind as ObservedSource['context']['kind'], token }, ...(commit ? { commit } : {}) };
  if (raw.unchanged === true) return { ...base, unchanged: true };
  const listing = listingOf(raw.listing);
  const tokens = listingTokens(listing.paths, (raw.listing as { tokens?: unknown } | undefined)?.tokens);
  return { ...base, unchanged: false, listing: tokens ? { ...listing, tokens } : listing, ...(tokens ? { files: listing.paths.map((path, index) => [path, tokens[index]!] as [string, string]).filter(([, held]) => held !== '') } : {}) };
}

/**
 * One observation of a source's folder, as the page reads it: the shell's answer held to its shape,
 * and for a folder that changed a reader that lists exactly what was observed and reads what it
 * listed. `null` when the folder could not be observed. For the open diagram and, on Home, for a
 * closed one the shell said to look at (`closedSources.ts`).
 */
export async function observedSource(
  api: Pick<DesktopApi, 'sourceObserve' | 'sourceList' | 'sourceRead'>,
  doc: SourceDocument,
  handle: Handle,
  scope: string,
  known?: string,
  fresh?: readonly string[],
): Promise<ObservedSource | null> {
  const seen = observationOf(await api.sourceObserve(doc, handle, known, fresh ? [...fresh].filter((path) => plainPath(path)) : undefined).catch(() => null));
  if (!seen) return null;
  const { listing, commit, ...rest } = seen;
  if (rest.unchanged || !listing) return { ...rest, ...(commit ? { revision: { commit } } : {}) };
  // The observation is the listing: its reader lists exactly that, and reads what it listed.
  const reads = desktopRepoReader(api, doc, handle, scope);
  const scoped = scopedReader({ list: async () => listing, read: reads.read }, scope);
  return { ...rest, ...(commit ? { revision: { commit } } : {}), reader: { list: scoped.list, read: reads.read } };
}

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
 * Sources as the shell reaches them. `open` says which document is open now; `prepare` is run
 * before a folder is picked, for a draft the shell has to have a copy of first. Every call is for
 * the document its key names, and one for a document that is no longer the open one reaches
 * nothing: the shell is only ever told about a document the page holds something for. The one
 * exception lets go of something: a watch asked for while its document was open is stopped with
 * what it was asked with, whatever is open by then.
 */
export function desktopSourceAccess(api: SourceApi, open: () => OpenSourceDocument | null, prepare?: () => Promise<void>): SourceAccess {
  const docOf = (key: string): SourceDocument | null => {
    const now = open();
    return now && now.key === key ? now.doc : null;
  };
  /** What each watch was asked with, by document and source: what letting it go has to say again. */
  const watching = new Map<string, { doc: SourceDocument; handle: string }>();
  /** Before a folder is picked: the shell takes no draft it has no copy of (`prepare` sees to there being one). */
  const ready = async (): Promise<void> => {
    try {
      await prepare?.();
    } catch {
      // The shell refuses a draft it has no copy of, and says so: nothing to do about it here.
    }
  };
  return {
    connect: async (key, sourceId) => {
      await ready();
      const doc = docOf(key);
      const connected = doc ? await api.sourceConnect(doc, sourceId) : null;
      if (!connected) return null;
      await writeScope(key, sourceId, '');
      return { name: connected.name };
    },
    reconnect: async (key, sourceId, commit) => {
      await ready();
      const doc = docOf(key);
      const connected = doc ? await api.sourceReconnect(doc, sourceId, commit) : null;
      if (!connected) return null;
      await writeScope(key, sourceId, '');
      return { name: connected.name, commit: HINTS.includes(connected.commit) ? (connected.commit as CommitHint) : 'unknown' };
    },
    // One question to the shell, which looks the connection up and asks whether the folder is
    // still a folder: nothing is listed and no revision is read.
    standing: async (key, sourceId) => {
      const doc = docOf(key);
      const resolved = doc ? await api.sourceResolve(doc, sourceId).catch(() => null) : null;
      if (!doc || !resolved) return 'not-connected';
      return resolved.reachable ? 'connected' : 'unreachable';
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
    ...(api.sourceObserve
      ? {
          observe: async (key: string, sourceId: string, scope: string, known?: string, fresh?: readonly string[]) => {
            const normal = normalizeScope(scope);
            const doc = docOf(key);
            const resolved = doc ? await api.sourceResolve(doc, sourceId).catch(() => null) : null;
            if (!doc || !resolved) return { unavailable: 'not-connected' as const };
            if (!resolved.reachable || normal === null) return { unavailable: 'unreachable' as const };
            return (await observedSource({ ...api, sourceObserve: api.sourceObserve! }, doc, resolved.handle, normal, known, fresh)) ?? { unavailable: 'unreachable' as const };
          },
        }
      : {}),
    ...(api.sourceWatch
      ? {
          watch: async (key: string, sourceId: string, on: boolean) => {
            const held = `${key}\n${sourceId}`;
            if (!on) {
              // Let go with what the watch was asked with. The page lets a diagram's folders go
              // once the next diagram is open, and by then nothing it asks is for the open
              // document: asked that way, the shell was never told, and went on watching (and
              // re-reading on every change) the folders of every diagram opened since launch.
              const asked = watching.get(held);
              watching.delete(held);
              const doc = asked?.doc ?? docOf(key);
              const handle = asked?.handle ?? (doc ? (await api.sourceResolve(doc, sourceId).catch(() => null))?.handle : undefined);
              if (doc && handle) await api.sourceWatch!(doc, handle, false).catch(() => undefined);
              return;
            }
            const doc = docOf(key);
            const resolved = doc ? await api.sourceResolve(doc, sourceId).catch(() => null) : null;
            if (!doc || !resolved) return;
            watching.set(held, { doc, handle: resolved.handle });
            await api.sourceWatch!(doc, resolved.handle, true).catch(() => undefined);
          },
        }
      : {}),
    ...(api.sourceNote
      ? {
          note: async (key: string, sourceId: string, note: { tree: string; pending: number; uncertain: number }) => {
            const doc = docOf(key);
            const resolved = doc ? await api.sourceResolve(doc, sourceId).catch(() => null) : null;
            if (doc && resolved && TOKEN.test(note.tree)) await api.sourceNote!(doc, resolved.handle, note).catch(() => undefined);
          },
        }
      : {}),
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
export function installDesktopSources(api: SourceApi, open: () => OpenSourceDocument | null, prepare?: () => Promise<void>): void {
  setSourceAccess(desktopSourceAccess(api, open, prepare));
  setSourceDocumentKey(() => open()?.key ?? null);
}
