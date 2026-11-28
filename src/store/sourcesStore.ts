/**
 * Connected sources as the editor acts on them: connecting one, reading it, and bringing what a
 * person chose from a snapshot into the diagram.
 *
 * Two kinds of thing live here and they are kept apart.
 *
 * What changes the diagram is an action over `editorStore`, one undo step each: listing a source
 * (`connectSource`), renaming it (`renameSource`), taking it off the list (`removeSourceEntry`),
 * and adding shapes and connectors from a snapshot (`addFromSnapshot`), which goes through the
 * same `update_diagram` engine an agent's change does (`agent/discovered.ts`, then the agent
 * worker), so placement, validation and review are done one way.
 *
 * Everything else is this device's and is never in the file: where a source is (`sources/access.ts`),
 * its snapshots and the person's decisions (`sources/storage.ts`), and how a run is going
 * (`useSourcesStore`, below). The store is transient, like a collaboration session's: never saved,
 * undone, shared or exported. It is about the diagram that is open, and is cleared when another is.
 *
 * A source is always named by the diagram's id and its own together. Nothing here reads a path.
 */

import { create } from 'zustand';
import { validateToolInput } from '../agent/contract';
import { AgentError } from '../agent/errors';
import { projectDiscovery, type DiscoverySelection, type Projection } from '../agent/discovered';
import { runOffThread } from '../agent/offThread';
import type { Snapshot } from '../discovery/contract';
import type { RunProgress } from '../discovery/protocol';
import { createId } from '../document/ids';
import { LIMITS } from '../document/limits';
import { cleanSourceName, SOURCE_ID_PREFIX, withSources } from '../document/sources';
import type { DocumentSource, DraftDocument } from '../document/types';
import type { CommitHint, Unavailable } from '../sources/access';
import { runDiscovery as runOnWorker, type RunOutcome } from '../sources/discoveryClient';
import { setSourceAccess, setSourceDocumentKey, sourceAccess, sourceDocumentKey } from '../sources/reach';
import { exportSnapshot, importSnapshot, readSnapshots, readSource, removeSource, saveSnapshot, sourceKey, writeRevision, type SourceRecord } from '../sources/storage';
import { fileOf, isInteracting, useEditorStore } from './editorStore';

/** How a run is going, for whatever shows it. `idle` until one is asked for. */
export type SourceRun =
  | { phase: 'idle' }
  | { phase: 'listing'; sourceId: string }
  | { phase: 'reading'; sourceId: string; read: number; of: number }
  /** `kept`: whether the snapshot could be stored on this device, or lives only in this session. */
  | { phase: 'done'; sourceId: string; kept: boolean }
  /** Stopped by the person. `partial`: there is a snapshot of what was reached (`HeldSnapshots.partial`). */
  | { phase: 'cancelled'; sourceId: string; partial: boolean }
  | { phase: 'failed'; sourceId: string; reason: string };

/** The snapshots held for one source of the open diagram. */
export interface HeldSnapshots {
  latest?: Snapshot;
  previous?: Snapshot;
  /**
   * What a run the person stopped had reached. For this session only: it is never kept on the
   * device and never takes the place of what a run that finished found.
   */
  partial?: Snapshot;
}

export interface SourcesState {
  /**
   * The document this is about, as this device knows it (`sources/reach.ts`): the diagram's id in a
   * browser, the working copy on the desktop. Everything below is cleared when another is opened.
   */
  diagramId: string | null;
  run: SourceRun;
  /** By source id: what the last runs found. Loaded from this device when asked for (`loadSource`). */
  snapshots: Readonly<Record<string, HeldSnapshots>>;
  /** By source id: the folder it is kept to, the revision last seen, the person's decisions. */
  records: Readonly<Record<string, SourceRecord>>;
}

const EMPTY: Pick<SourcesState, 'run' | 'snapshots' | 'records'> = { run: { phase: 'idle' }, snapshots: {}, records: {} };

export const useSourcesStore = create<SourcesState>(() => ({ diagramId: null, ...EMPTY }));

/* ------------------------------------------------------- the open file -- */

const openFile = (): DraftDocument => fileOf(useEditorStore.getState());
/** The open file's id, without putting a file together to read it: inside a view, `outer` is the file. */
const idOf = (state: { document: DraftDocument; outer: DraftDocument | null }): string => (state.outer ?? state.document).metadata.id;
/** What this device keeps the open diagram's sources under: its id in a browser, the working copy on the desktop. */
const openId = (): string => sourceDocumentKey(idOf(useEditorStore.getState()));
const sourceOf = (file: DraftDocument, id: string): DocumentSource | undefined => file.sources?.find((source) => source.id === id);

let stop: AbortController | null = null;

/** Brings the store round to the diagram that is open: a run for another one is stopped, and what was held for it is let go. */
function settle(): string {
  const id = openId();
  if (useSourcesStore.getState().diagramId !== id) {
    stop?.abort();
    stop = null;
    useSourcesStore.setState({ diagramId: id, ...EMPTY });
  }
  return id;
}

// Another diagram opened: nothing held for the last one may show against this one.
useEditorStore.subscribe((state, before) => {
  if (idOf(state) !== idOf(before)) settle();
});

/* --------------------------------------------------- document actions -- */

/**
 * Lists a new source in the diagram, as one undo step, and returns its id; `null` when the diagram
 * takes no change or already lists as many as it may. Only the list changes: a source is somewhere
 * to read from once a folder is picked for it (`connectFolder`).
 */
export function connectSource(name: string, id: string = createId(SOURCE_ID_PREFIX)): string | null {
  const file = openFile();
  const listed = file.sources ?? [];
  if (listed.length >= LIMITS.maxSources || listed.some((source) => source.id === id)) return null;
  const changed = useEditorStore.getState().applyToFile('Connect source', (now) => withSources(now, [...(now.sources ?? []), { id, name: cleanSourceName(name) }]));
  return changed ? id : null;
}

/** What a source is called. One undo step. The name is the person's; nothing is read from the source for it. */
export function renameSource(id: string, name: string): boolean {
  if (!sourceOf(openFile(), id)) return false;
  return useEditorStore.getState().applyToFile('Rename source', (now) => withSources(now, (now.sources ?? []).map((source) => (source.id === id ? { id, name: cleanSourceName(name) } : source))));
}

/**
 * Takes a source off the diagram's list, as one undo step. What shapes and connectors cite from it
 * stays as it is: a reference is still a file, a line and a name to read, whether or not the
 * source it came from is listed.
 */
export function removeSourceEntry(id: string): boolean {
  if (!sourceOf(openFile(), id)) return false;
  return useEditorStore.getState().applyToFile('Remove source', (now) => withSources(now, (now.sources ?? []).filter((source) => source.id !== id)));
}

/* ----------------------------------------------------- device actions -- */

/** What this device keeps of a source, read into the store. */
export async function loadSource(sourceId: string): Promise<void> {
  const diagramId = settle();
  const [record, held] = await Promise.all([readSource(diagramId, sourceId), readSnapshots(diagramId, sourceId)]);
  if (useSourcesStore.getState().diagramId !== diagramId) return;
  useSourcesStore.setState((state) => ({
    snapshots: { ...state.snapshots, [sourceId]: { ...state.snapshots[sourceId], ...held } },
    records: record ? { ...state.records, [sourceId]: record } : state.records,
  }));
}

/**
 * The person picks a folder, and the diagram lists it as a new source called after the folder. Both
 * or neither: a pick the diagram cannot list is forgotten again. `null` when nothing was connected.
 */
export async function connectFolder(): Promise<{ id: string; name: string } | null> {
  const reach = sourceAccess();
  if (!reach) return null;
  const diagramId = settle();
  const id = createId(SOURCE_ID_PREFIX);
  const picked = await reach.connect(diagramId, id);
  if (!picked) return null;
  // The dialog was up for as long as the person took: the diagram may be another one by now.
  if (openId() !== diagramId || connectSource(picked.name, id) === null) {
    await reach.forget(diagramId, id);
    return null;
  }
  // Its key is made now, with the connection, and kept with the rest of what this device holds for it.
  await sourceKey(diagramId, id);
  return { id, name: cleanSourceName(picked.name) };
}

/** The person picks a folder again for a source the diagram lists. The hint says whether it holds the commit last read; nothing is decided for them. */
export async function reconnectSource(sourceId: string): Promise<{ name: string; commit: CommitHint } | null> {
  const reach = sourceAccess();
  const diagramId = settle();
  if (!reach || !sourceOf(openFile(), sourceId)) return null;
  const commit = (await readSnapshots(diagramId, sourceId)).latest?.revision.commit;
  const picked = await reach.reconnect(diagramId, sourceId, commit);
  // The same source keeps the key it had, so what it reads next can be told from what it read before.
  if (picked) await sourceKey(diagramId, sourceId);
  return picked;
}

/**
 * Forgets a source on this device: the folder picked for it, its snapshots and the decisions made
 * about them. Asks nothing. The diagram is not touched unless `removeEntry` says to take the source
 * off its list too; what cites it stays readable either way.
 */
export async function forgetSource(sourceId: string, options: { removeEntry?: boolean } = {}): Promise<void> {
  const diagramId = settle();
  const current = useSourcesStore.getState().run;
  if ('sourceId' in current && current.sourceId === sourceId) abandonDiscovery();
  const reach = sourceAccess();
  // The folder first, then the rest, and the rest even when there is no way to a folder here.
  if (reach) await reach.forget(diagramId, sourceId).catch(() => undefined);
  await removeSource(diagramId, sourceId);
  if (useSourcesStore.getState().diagramId === diagramId) {
    useSourcesStore.setState((state) => {
      const { [sourceId]: _snapshots, ...snapshots } = state.snapshots;
      const { [sourceId]: _record, ...records } = state.records;
      const run = 'sourceId' in state.run && state.run.sourceId === sourceId ? ({ phase: 'idle' } as const) : state.run;
      return { snapshots, records, run };
    });
  }
  if (options.removeEntry) removeSourceEntry(sourceId);
}

const WHY: Readonly<Record<Unavailable | 'none', string>> = {
  none: 'A folder cannot be connected in this browser. A snapshot file can be brought in instead.',
  'not-connected': 'No folder is connected for this source on this device.',
  unreachable: 'The folder for this source is not where it was. Connect it again.',
  permission: 'The browser needs you to allow reading this folder again.',
};

const running = (run: SourceRun): boolean => run.phase === 'listing' || run.phase === 'reading';

/** Runs whose source was forgotten while they ran: their snapshot is dropped, not kept. */
const forgotten = new WeakSet<AbortController>();

/** Shows `snapshot` as a source's latest, and keeps it on this device when it can be kept. */
async function hold(diagramId: string, sourceId: string, snapshot: Snapshot): Promise<boolean> {
  const kept = await saveSnapshot(diagramId, sourceId, snapshot);
  if (snapshot.revision.commit !== undefined) await writeRevision(diagramId, sourceId, { commit: snapshot.revision.commit });
  if (useSourcesStore.getState().diagramId === diagramId) {
    useSourcesStore.setState((state) => {
      const before = state.snapshots[sourceId]?.latest;
      return { snapshots: { ...state.snapshots, [sourceId]: { latest: snapshot, ...(before ? { previous: before } : {}) } } };
    });
  }
  return kept;
}

/**
 * Reads a source and keeps what was found as its latest snapshot. One run at a time. Changes
 * nothing in the diagram: what a snapshot holds reaches it only through `addFromSnapshot`.
 */
export async function runDiscovery(sourceId: string): Promise<RunOutcome> {
  const diagramId = settle();
  const set = (run: SourceRun) => useSourcesStore.getState().diagramId === diagramId && useSourcesStore.setState({ run });
  const fail = (reason: string): RunOutcome => {
    set({ phase: 'failed', sourceId, reason });
    return { status: 'failed', reason };
  };
  if (running(useSourcesStore.getState().run)) return { status: 'failed', reason: 'Another source is being read.' };
  const source = sourceOf(openFile(), sourceId);
  if (!source) return fail('The diagram does not list that source.');

  const control = new AbortController();
  stop = control;
  set({ phase: 'listing', sourceId });
  try {
    const reach = sourceAccess();
    if (!reach) return fail(WHY.none);
    const scope = (await readSource(diagramId, sourceId))?.scope ?? '';
    const opened = await reach.open(diagramId, sourceId, scope);
    if ('unavailable' in opened) return fail(WHY[opened.unavailable]);
    const previous = (await readSnapshots(diagramId, sourceId)).latest;
    // The connection's own key, so the digest of what was read is no test of a guess at a file.
    const key = await sourceKey(diagramId, sourceId);
    const progress = (report: RunProgress) => set(report.phase === 'listing' ? { phase: 'listing', sourceId } : { phase: 'reading', sourceId, read: report.read, of: report.of });
    const outcome = await runOnWorker({
      reader: opened.reader,
      request: { source: { id: source.id, name: source.name }, scope, ...(previous ? { previous } : {}), ...(opened.revision ? { revision: opened.revision } : {}), ...(key ? { key } : {}) },
      signal: control.signal,
      progress,
    });
    // Forgotten while it was being read: nothing of the run is kept, and the store was cleared already.
    if (forgotten.has(control)) return { status: 'cancelled' };
    if (outcome.status === 'failed') {
      set({ phase: 'failed', sourceId, reason: outcome.reason });
      return outcome;
    }
    if (outcome.status === 'cancelled') {
      const partial = outcome.snapshot;
      if (partial && useSourcesStore.getState().diagramId === diagramId) {
        useSourcesStore.setState((state) => ({ snapshots: { ...state.snapshots, [sourceId]: { ...state.snapshots[sourceId], partial } } }));
      }
      set({ phase: 'cancelled', sourceId, partial: partial !== undefined });
      return outcome;
    }
    const kept = await hold(diagramId, sourceId, outcome.snapshot);
    // Forgotten while the snapshot was being kept: it is let go again.
    if (forgotten.has(control)) {
      await removeSource(diagramId, sourceId);
      return { status: 'cancelled' };
    }
    set({ phase: 'done', sourceId, kept });
    return outcome;
  } finally {
    if (stop === control) stop = null;
  }
}

/** Stops the run under way. It ends promptly, with a snapshot of what it had reached. */
export function cancelDiscovery(): void {
  stop?.abort();
}

/** Stops a run because its source is being forgotten: what it had is not kept. */
function abandonDiscovery(): void {
  if (stop) forgotten.add(stop);
  stop?.abort();
}

/**
 * A snapshot from a file, as a source's latest: read elsewhere (the command line, another device)
 * and brought in by the person. Held to the contract, and to being a snapshot of this source.
 */
export async function importSnapshotText(sourceId: string, text: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const diagramId = settle();
  if (!sourceOf(openFile(), sourceId)) return { ok: false, error: 'The diagram does not list that source.' };
  const parsed = importSnapshot(text);
  if (!parsed.ok) return parsed;
  // Two connections are two sources: a snapshot of another one says nothing about this one.
  if (parsed.snapshot.source.id !== sourceId) return { ok: false, error: 'That snapshot is of another source.' };
  await hold(diagramId, sourceId, parsed.snapshot);
  return { ok: true };
}

/** A source's latest snapshot as the bytes of a file, for the person to save. Nothing is written here. */
export function exportLatestSnapshot(sourceId: string): Uint8Array | null {
  settle();
  const latest = useSourcesStore.getState().snapshots[sourceId]?.latest;
  return latest ? exportSnapshot(latest) : null;
}

export interface AddedFromSnapshot {
  /** Whether the diagram changed. */
  added: boolean;
  /** What was chosen and not written, each with why. */
  skipped: Projection['skipped'];
  /** Why nothing was added, when it was not for lack of anything to add. */
  refused?: string;
}

/**
 * Adds what a person chose from a source's latest snapshot to the diagram, as one undo step. It
 * only adds, and goes the way an agent's change does: the projection writes `update_diagram`
 * requests, each is held to the published schema and run by the same engine on the agent worker,
 * and the result is put in as one change to the file, on the revision it was worked out from.
 */
export async function addFromSnapshot(sourceId: string, selection: DiscoverySelection): Promise<AddedFromSnapshot> {
  settle();
  const snapshot = useSourcesStore.getState().snapshots[sourceId]?.latest;
  const editor = useEditorStore.getState();
  const before = fileOf(editor);
  if (!snapshot || !sourceOf(before, sourceId)) return { added: false, skipped: [], refused: 'There is nothing read from that source yet.' };
  if (isInteracting()) return { added: false, skipped: [], refused: 'Something is being dragged on the canvas.' };
  const revision = editor.revision;
  const projection = projectDiscovery(before, snapshot, selection);
  let file = before;
  try {
    for (const [index, request] of projection.requests.entries()) {
      validateToolInput(
        'update_diagram',
        { requestId: `discovered-${index}`, diagramId: before.metadata.id, expectedRevision: 'f:1', ops: request.ops, ...(request.view.length ? { view: { inside: request.view } } : {}) },
        { deferUpdateSet: true },
      );
      // `projected`: these ops are the projection's own, so their references may say which source
      // they were read from. Nothing built from a tool's arguments carries it.
      const result = await runOffThread({ kind: 'update', file, path: request.view, ops: request.ops, layout: undefined, projected: true });
      if (result.kind !== 'update') throw new Error('unexpected');
      file = result.file;
    }
  } catch (error) {
    return { added: false, skipped: projection.skipped, refused: error instanceof AgentError ? error.message : 'What was chosen could not be added.' };
  }
  if (file === before) return { added: false, skipped: projection.skipped };
  // As given: the engine settled what it wrote. On the revision it read, so an edit made while it
  // worked is never written over.
  const added = useEditorStore.getState().applyToFile('Add from source', () => file, revision, { asGiven: true });
  return added ? { added, skipped: projection.skipped } : { added, skipped: projection.skipped, refused: 'The diagram changed while this was being worked out. Nothing was added.' };
}

/** Test seam: forget everything held, as a new page would. */
export function __resetSourcesStore(): void {
  stop?.abort();
  stop = null;
  setSourceAccess(undefined);
  setSourceDocumentKey(null);
  useSourcesStore.setState({ diagramId: null, ...EMPTY });
}
