/**
 * Home's look at closed diagrams whose connected sources changed: the shell says which
 * (`sourcePending`: a count in, handles out, never a path the page did not already have), and each
 * is compared by `store/living/closed.ts`, which writes what a tile says and nothing else.
 *
 * It is quiet work for a window nobody is drawing in. One diagram at a time, a few a look, and it
 * stops as soon as a diagram opens: `wanted` is asked before every file is read. It is loaded only
 * when Home asks, so none of the comparison is part of Home's own code.
 */

import { normalizeScope } from '../discovery/reader';
import { lookAtClosed, type ClosedDocument } from '../store/living/closed';
import { watchingSources } from '../store/living/watching';
import type { DesktopApi, PendingSourceDocument, SourceDocument } from './api';
import { observedSource, sourceKeyOf } from './sources';

/** Closed diagrams looked at in one go. The rest wait for the next look. */
export const CLOSED_LOOKS = 4;

const TOKEN = /^[0-9a-f]{32}$/;

type ClosedApi = Pick<DesktopApi, 'sourcePending' | 'peekDocument' | 'sourceObserve' | 'sourceNote' | 'sourceList' | 'sourceRead'>;

/** A closed diagram the shell named, as the comparison takes one. Every read stops once it is no longer wanted. */
function closedDocumentOf(api: ClosedApi, pending: PendingSourceDocument, stop: () => boolean): ClosedDocument {
  const doc: SourceDocument = { handle: pending.doc };
  return {
    key: sourceKeyOf({ kind: 'file', path: pending.displayPath }),
    read: () => api.peekDocument(pending.doc).catch(() => null),
    wanted: () => !stop(),
    sources: pending.sources.flatMap((source) => {
      const scope = normalizeScope(source.scope);
      if (scope === null) return [];
      return [
        {
          id: source.id,
          scope,
          observe: async () => {
            const observed = await observedSource(api, doc, source.handle, scope);
            if (!observed?.reader) return observed;
            const { list, read } = observed.reader;
            // A diagram was opened meanwhile: nothing more is read for this one.
            return { ...observed, reader: { list, read: async (path: string) => (stop() ? { status: 'unreadable' as const } : read(path)) } };
          },
          note: async (note: { tree: string; pending: number; uncertain: number }) => {
            if (TOKEN.test(note.tree)) await api.sourceNote(doc, source.handle, note).catch(() => undefined);
          },
        },
      ];
    }),
  };
}

/**
 * Looks at the closed diagrams the shell says have something to look at. `wanted` says whether
 * Home is still what is on screen. Resolves to whether Home has anything to show again: a diagram
 * was compared, or the shell found a folder changed and says so of it. Never throws.
 */
export async function lookAtClosedDiagrams(api: ClosedApi, wanted: () => boolean): Promise<boolean> {
  if (!watchingSources() || !wanted()) return false;
  let pending: PendingSourceDocument[];
  try {
    pending = await api.sourcePending(CLOSED_LOOKS);
  } catch {
    return false;
  }
  const named = Array.isArray(pending) ? pending.slice(0, CLOSED_LOOKS) : [];
  // Asking is itself news: the shell has marked what it found changed, whatever is compared below.
  let learned = named.length > 0;
  for (const entry of named) {
    if (!wanted()) break;
    const control = new AbortController();
    const stop = (): boolean => {
      if (!wanted()) control.abort();
      return control.signal.aborted;
    };
    const outcome = await lookAtClosed(closedDocumentOf(api, entry, stop), control.signal);
    if (outcome === 'compared') learned = true;
    // A reading is under way elsewhere, or a diagram opened: the rest wait for the next look.
    if (outcome === 'stopped') break;
  }
  return learned;
}
