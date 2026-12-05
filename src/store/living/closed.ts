/**
 * Living Architecture for a diagram that is not open: what Home's tile says of it.
 *
 * The desktop shell tells Home which closed diagrams have a source whose folder changed since it
 * was last noted. Each is looked at here as an open one would be: the folder is observed and read
 * by the same readers, on the same worker and behind the same one-at-a-time gate, and the reading
 * is set against the baseline this device keeps for the line of work the folder is on.
 *
 * What it may do is narrower than for an open diagram, because nobody is looking at this one:
 *
 * - It writes what the library says (`writeAwareness`) and tells the shell what it found, and
 *   nothing else. It never keeps a baseline, a snapshot or a decision, so opening the diagram
 *   compares exactly as it would have: a baseline moves only in a session of that diagram.
 * - Without a baseline for the line of work the folder is on (never read here, or another branch),
 *   nothing is compared. What was known stands, and the folder is noted so it is not read again
 *   until it changes.
 * - A diagram that cannot be read, a folder that cannot be reached and a reading that stopped or
 *   failed are left as they were: nothing unread is counted, and nothing is said to be gone. A
 *   reading that failed notes the folder all the same, so it is not read again until it changes.
 *
 * It takes the diagram and its sources through `ClosedDocument`, so it knows nothing of the shell.
 */

import type { DraftDocument } from '../../document/types';
import { deserializeDocument } from '../../export/project';
import { driftOf } from '../../living/drift';
import { awarenessOf, laterOf } from '../../living/review';
import type { ObservedSource } from '../../sources/access';
import { runDiscovery as runOnWorker } from '../../sources/discoveryClient';
import { readBaseline, readSnapshots, readSource, sourceKey, writeAwareness } from '../../sources/storage';
import { beginBackgroundRead, endBackgroundRead } from '../sourcesStore';
import { contextOf, wholly } from './analyse';
import { watchingSources } from './watching';

export interface ClosedSource {
  id: string;
  scope: string;
  /** The folder as it is now, with a reader over what was listed. `null` when it cannot be reached. */
  observe(): Promise<ObservedSource | null>;
  /** Tells whoever lists closed diagrams what was found for the folder as observed. */
  note(note: { tree: string; pending: number; uncertain: number }): Promise<void>;
}

export interface ClosedDocument {
  /** What this device keeps the copy's sources under (`sourceDocumentKey`). */
  key: string;
  /** The diagram's text, looked at and never opened. `null` when it cannot be. */
  read(): Promise<string | null>;
  sources: readonly ClosedSource[];
  /**
   * Whether the look is still wanted (Home is still what is on screen), asked before each step.
   * A diagram that opened between two file reads aborts nothing by itself, so this is asked too.
   */
  wanted?(): boolean;
}

/**
 * - `compared`: at least one source was read and compared; the library has something new to say.
 * - `noted`: nothing was compared, and the folders are noted so they are not asked about again.
 * - `nothing`: nothing could be done, and nothing was written.
 * - `stopped`: a reading is under way elsewhere, or this one was stopped. Come back later.
 */
export type ClosedLook = 'compared' | 'noted' | 'nothing' | 'stopped';

/** Looks at one closed diagram. Never throws, and never touches a diagram, a baseline or a snapshot. */
export async function lookAtClosed(doc: ClosedDocument, signal: AbortSignal, now = Date.now()): Promise<ClosedLook> {
  if (!watchingSources()) return 'nothing';
  const stopped = (): boolean => signal.aborted || doc.wanted?.() === false;
  /** What was known stands, and the folder as observed is noted: asked about again only once it changes. */
  const noteKnown = async (source: ClosedSource, tree: string): Promise<void> => {
    const known = (await readSource(doc.key, source.id))?.awareness;
    await source.note({ tree, pending: known?.pending ?? 0, uncertain: known?.uncertain ?? 0 });
  };
  let file: DraftDocument;
  try {
    const text = await doc.read();
    const parsed = text === null ? null : deserializeDocument(text);
    if (!parsed?.ok) return 'nothing';
    file = parsed.document;
  } catch {
    return 'nothing';
  }
  let outcome: ClosedLook = 'nothing';
  for (const source of doc.sources) {
    if (stopped()) return 'stopped';
    const listed = file.sources?.find((entry) => entry.id === source.id);
    try {
      const observed = await source.observe();
      if (stopped()) return 'stopped';
      const context = observed ? contextOf(observed) : null;
      // Not reachable, or part way through a checkout: asked again when the folder next changes.
      if (!observed || context === null || !observed.reader) continue;
      if (!listed) {
        // The file no longer lists this source: nothing to compare, and nothing to ask again
        // until the folder changes, or it would be named on every look.
        await noteKnown(source, observed.tree);
        if (outcome === 'nothing') outcome = 'noted';
        continue;
      }
      const baseline = await readBaseline(doc.key, source.id, context);
      if (!baseline) {
        // Never compared on this line of work: that is the person's to start, in the diagram.
        await noteKnown(source, observed.tree);
        if (outcome === 'nothing') outcome = 'noted';
        continue;
      }
      const control = beginBackgroundRead();
      if (!control) return 'stopped';
      const stop = (): void => control.abort();
      signal.addEventListener('abort', stop);
      let read: Awaited<ReturnType<typeof runOnWorker>>;
      try {
        const previous = (await readSnapshots(doc.key, source.id)).latest;
        const key = await sourceKey(doc.key, source.id);
        read = await runOnWorker({
          reader: observed.reader,
          request: {
            source: { id: listed.id, name: listed.name },
            scope: source.scope,
            ...(previous ? { previous } : {}),
            ...(observed.revision ? { revision: observed.revision } : {}),
            ...(key ? { key } : {}),
            root: observed.root,
            tokens: 'use' as const,
          },
          signal: control.signal,
          keep: true,
        });
      } finally {
        signal.removeEventListener('abort', stop);
        endBackgroundRead(control);
      }
      if (read.status === 'cancelled' || stopped()) return 'stopped';
      if (read.status !== 'done') {
        // A reader that failed on this folder fails again until it changes: what was known stands,
        // and the folder is noted, so it is not read again on every look.
        await noteKnown(source, observed.tree);
        if (outcome === 'nothing') outcome = 'noted';
        continue;
      }
      const snapshot = read.snapshot;
      const record = await readSource(doc.key, source.id);
      const drift = driftOf({
        file,
        source: source.id,
        standing: baseline.origin === 'carried' && !baseline.settled ? 'carried' : 'same',
        current: snapshot,
        ...(observed.files ? { currentFiles: observed.files } : {}),
        baseline: { snapshot: baseline.snapshot, files: baseline.files, moves: baseline.moves },
        later: laterOf(record?.decisions ?? {}),
      });
      // Read to its end or not, what was found is as of this look: nothing unread was counted.
      const awareness = awarenessOf([drift], wholly(snapshot) ? 'checked' : 'partial', now);
      if (stopped()) return 'stopped';
      await writeAwareness(doc.key, source.id, awareness, now);
      await source.note({ tree: observed.tree, pending: awareness.pending, uncertain: awareness.uncertain });
      outcome = 'compared';
    } catch {
      // Whatever went wrong for this source says nothing of it: left as it was.
    }
  }
  return outcome;
}
