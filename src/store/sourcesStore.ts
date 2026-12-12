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
import { projectAcross, projectDiscovery, withConfirmed, type AcrossChoice, type DiscoverySelection, type ProjectedRequest, type Projection } from '../agent/discovered';
import { runOffThread } from '../agent/offThread';
import { acrossDecisionOf, decisionFor, isCandidateId, type AcrossDecision, type Candidate } from '../discovery/across';
import type { Snapshot } from '../discovery/contract';
import type { RunProgress } from '../discovery/protocol';
import { createId } from '../document/ids';
import { LIMITS } from '../document/limits';
import { cleanSourceName, SOURCE_ID_PREFIX, withSources } from '../document/sources';
import type { DocumentSource, DraftDocument } from '../document/types';
import type { CommitHint, OpenedSource, Unavailable } from '../sources/access';
import { runDiscovery as runOnWorker, type RunOutcome } from '../sources/discoveryClient';
import { setSourceAccess, setSourceDocumentKey, sourceAccess, sourceDocumentKey } from '../sources/reach';
import { exportSnapshot, importSnapshot, readSnapshots, readSource, removeSource, saveSnapshot, sourceKey, writeDecision, writeRevision, type Decision, type SourceRecord } from '../sources/storage';
import { fileOf, isInteracting, useEditorStore } from './editorStore';
import { useUiStore } from './uiStore';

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

/**
 * How a source stands on this device. `no-reach`: nothing here can be handed a folder (a browser
 * with no folder picker), so a source comes in as a snapshot file only.
 */
export type SourceStanding = 'connected' | Unavailable | 'no-reach';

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
  /** By source id: whether a folder can be read for it here, as last asked (`probeSource`). Absent until asked. */
  standings: Readonly<Record<string, SourceStanding>>;
}

const EMPTY: Pick<SourcesState, 'run' | 'snapshots' | 'records' | 'standings'> = { run: { phase: 'idle' }, snapshots: {}, records: {}, standings: {} };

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

// Another diagram opened: nothing held for the last one may show against this one, and the panel
// that was open on the last one is not open on this one, which may list no source at all.
useEditorStore.subscribe((state, before) => {
  if (idOf(state) === idOf(before)) return;
  settle();
  const ui = useUiStore.getState();
  if (ui.sourcesPanelOpen) ui.setSourcesPanelOpen(false);
  if (ui.sourcePreview) ui.setSourcePreview(null);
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
 * With `dropped`, the folder is one the person dropped on the canvas, as that drop handed it over
 * (`ui/Editor/sourceDrop.ts`), and no dialog is raised.
 */
export async function connectFolder(dropped?: { folder: unknown }): Promise<{ id: string; name: string } | null> {
  const reach = sourceAccess();
  if (!reach || (dropped && !reach.connectDropped)) return null;
  const diagramId = settle();
  const id = createId(SOURCE_ID_PREFIX);
  const picked = dropped ? await reach.connectDropped!(diagramId, id, dropped.folder) : await reach.connect(diagramId, id);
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
      const { [sourceId]: _standing, ...standings } = state.standings;
      const run = 'sourceId' in state.run && state.run.sourceId === sourceId ? ({ phase: 'idle' } as const) : state.run;
      return { snapshots, records, run, standings };
    });
  }
  if (options.removeEntry) removeSourceEntry(sourceId);
}

/** Whether this device can be handed a folder at all: the desktop app, or a browser with a folder picker. */
export function canConnectFolders(): boolean {
  return sourceAccess() !== null;
}

/**
 * A reader over a source's folder, kept to the folder it is read from, for something other than a
 * run: holding a shape's references against it (`store/sourceCheck.ts`). `null` where no folder can
 * be reached here at all.
 */
export async function openSourceReader(sourceId: string): Promise<OpenedSource | { unavailable: Unavailable } | null> {
  const reach = sourceAccess();
  const diagramId = settle();
  if (!reach) return null;
  if (!sourceOf(openFile(), sourceId)) return { unavailable: 'not-connected' };
  const scope = await scopeOf(diagramId, sourceId);
  // Not known: nothing is read until the folder is picked again.
  if (scope === null) return { unavailable: 'not-connected' };
  return reach.open(diagramId, sourceId, scope);
}

/**
 * How a source stands, asked the cheap way where there is one (`SourceAccess.standing`): no folder
 * is listed and no revision read. Otherwise by opening a reader, which is let go unused.
 */
async function standingOf(diagramId: string, sourceId: string): Promise<SourceStanding> {
  const reach = sourceAccess();
  if (!reach) return 'no-reach';
  try {
    if (!reach.standing) {
      const opened = await openSourceReader(sourceId);
      return opened === null ? 'no-reach' : 'unavailable' in opened ? opened.unavailable : 'connected';
    }
    if (!sourceOf(openFile(), sourceId)) return 'not-connected';
    // A folder that cannot be read back is picked again, like one that was never picked.
    if ((await scopeOf(diagramId, sourceId)) === null) return 'not-connected';
    return await reach.standing(diagramId, sourceId);
  } catch {
    return 'unreachable';
  }
}

/** Asks whether a source's folder can be read here, and keeps the answer for whatever shows it. Reads no file. */
export async function probeSource(sourceId: string): Promise<SourceStanding> {
  const diagramId = settle();
  const standing = await standingOf(diagramId, sourceId);
  if (useSourcesStore.getState().diagramId === diagramId && useSourcesStore.getState().standings[sourceId] !== standing) {
    useSourcesStore.setState((state) => ({ standings: { ...state.standings, [sourceId]: standing } }));
  }
  return standing;
}

/** Asks the browser to allow reading a source's folder again. Called from the person's own click. */
export async function allowSourceAgain(sourceId: string): Promise<boolean> {
  const reach = sourceAccess();
  const diagramId = settle();
  if (!reach?.allowAgain) return false;
  const allowed = await reach.allowAgain(diagramId, sourceId).catch(() => false);
  await probeSource(sourceId);
  return allowed;
}

/**
 * Keeps what is read of a source to one folder inside it, `''` for all of it. `false` when that is
 * not a folder of the source, or nothing here reaches one. The next read uses it; what was read
 * before stays as it was read.
 */
export async function setSourceScope(sourceId: string, scope: string): Promise<boolean> {
  const reach = sourceAccess();
  const diagramId = settle();
  if (!reach || !sourceOf(openFile(), sourceId)) return false;
  const kept = await reach.setScope(diagramId, sourceId, scope).catch(() => false);
  if (kept) await loadSource(sourceId);
  return kept;
}

/**
 * A snapshot file, brought in as a source of its own when the diagram does not list the source it
 * is of: the diagram lists it under the snapshot's own id and name (one undo step), since two
 * connections are two sources and nothing matches one to another. Where the diagram already lists
 * that id, the snapshot becomes its latest.
 */
export async function importSnapshotAsSource(text: string): Promise<{ ok: true; sourceId: string } | { ok: false; error: string }> {
  settle();
  const parsed = importSnapshot(text);
  if (!parsed.ok) return parsed;
  const { id, name } = parsed.snapshot.source;
  if (!sourceOf(openFile(), id) && connectSource(name, id) === null) return { ok: false, error: 'The diagram could not list another source.' };
  const held = await importSnapshotText(id, text);
  return held.ok ? { ok: true, sourceId: id } : held;
}

const WHY: Readonly<Record<Unavailable | 'none', string>> = {
  none: 'A folder cannot be connected in this browser. A snapshot file can be brought in instead.',
  'not-connected': 'No folder is connected for this source on this device.',
  unreachable: 'The folder for this source is not where it was. Connect it again.',
  permission: 'The browser needs you to allow reading this folder again.',
};

const SCOPE_LOST = 'Which folder of this source to read could not be read back on this device. Choose the folder again.';

/**
 * The folder a source is kept to. `null` when what this device stored for it is not a folder of
 * the source: that is not known, and is never read as "all of it", which would be wider than what
 * the person chose.
 */
async function scopeOf(diagramId: string, sourceId: string): Promise<string | null> {
  const record = await readSource(diagramId, sourceId);
  return record?.scopeLost ? null : (record?.scope ?? '');
}

const running = (run: SourceRun): boolean => run.phase === 'listing' || run.phase === 'reading';

/**
 * A reading Living Architecture started on its own. One reading at a time all the same: it waits
 * for the person's, and the person's stops it (`runDiscovery`). It shows no progress in the panel.
 */
let background: AbortController | null = null;

/** A signal for a background reading, or `null` while any reading is under way. */
export function beginBackgroundRead(): AbortController | null {
  if (running(useSourcesStore.getState().run) || background) return null;
  background = new AbortController();
  return background;
}

export function endBackgroundRead(control: AbortController): void {
  if (background === control) background = null;
}

type ReadListener = (diagramId: string, sourceId: string, snapshot: Snapshot) => void;
const readListeners = new Set<ReadListener>();

/** Told when the person's own reading of a source was kept: what Living Architecture compares next. */
export function onSourceRead(listener: ReadListener): () => void {
  readListeners.add(listener);
  return () => readListeners.delete(listener);
}

/** Runs whose source was forgotten while they ran: their snapshot is dropped, not kept. */
const forgotten = new WeakSet<AbortController>();

/** Shows `snapshot` as a source's latest, and keeps it on this device when it can be kept. */
export async function keepSnapshot(diagramId: string, sourceId: string, snapshot: Snapshot): Promise<boolean> {
  return hold(diagramId, sourceId, snapshot);
}

async function hold(diagramId: string, sourceId: string, snapshot: Snapshot): Promise<boolean> {
  const kept = await saveSnapshot(diagramId, sourceId, snapshot);
  // The revision last seen is the kept snapshot's. One that could not be kept is gone with the
  // session, and the next session must not be told the source was already read at its commit.
  if (kept && snapshot.revision.commit !== undefined) await writeRevision(diagramId, sourceId, { commit: snapshot.revision.commit });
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
  // The person's reading comes first: one Living Architecture started on its own gives way.
  background?.abort();
  background = null;
  const source = sourceOf(openFile(), sourceId);
  if (!source) return fail('The diagram does not list that source.');

  const control = new AbortController();
  stop = control;
  set({ phase: 'listing', sourceId });
  try {
    const reach = sourceAccess();
    if (!reach) return fail(WHY.none);
    const scope = await scopeOf(diagramId, sourceId);
    if (scope === null) return fail(SCOPE_LOST);
    const opened = await reach.open(diagramId, sourceId, scope);
    if ('unavailable' in opened) return fail(WHY[opened.unavailable]);
    const previous = (await readSnapshots(diagramId, sourceId)).latest;
    // The connection's own key, so the digest of what was read is no test of a guess at a file.
    const key = await sourceKey(diagramId, sourceId);
    const progress = (report: RunProgress) => set(report.phase === 'listing' ? { phase: 'listing', sourceId } : { phase: 'reading', sourceId, read: report.read, of: report.of });
    const outcome = await runOnWorker({
      reader: opened.reader,
      // Read to be sure: every file, whatever a token says. The worker is kept for what comes next.
      request: { source: { id: source.id, name: source.name }, scope, ...(previous ? { previous } : {}), ...(opened.revision ? { revision: opened.revision } : {}), ...(key ? { key } : {}), tokens: 'ignore' },
      signal: control.signal,
      progress,
      keep: true,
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
    for (const listener of readListeners) listener(diagramId, sourceId, outcome.snapshot);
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
  // A source that comes in as snapshots is compared when a new one is brought in.
  for (const listener of readListeners) listener(diagramId, sourceId, parsed.snapshot);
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

interface WorkedOut {
  /** The file it was worked out from, and the revision it was at. */
  before: DraftDocument;
  revision: number;
  /** The file with the choice added: `before` itself when nothing would change. */
  file: DraftDocument;
  skipped: Projection['skipped'];
  /** What would be written another way than asked: a shape beside its whole, a link shown by where a shape is. */
  notes: NonNullable<Projection['notes']>;
  refused?: string;
}

/**
 * What a person's choice from a source's latest snapshot would make of the diagram, without
 * changing it. It goes the way an agent's change does: the projection writes `update_diagram`
 * requests, and each is held to the published schema and run by the same engine on the agent worker.
 */
async function workOut(sourceId: string, selection: DiscoverySelection): Promise<WorkedOut> {
  settle();
  const snapshot = useSourcesStore.getState().snapshots[sourceId]?.latest;
  const editor = useEditorStore.getState();
  const before = fileOf(editor);
  const revision = editor.revision;
  const nothing = (refused: string, skipped: Projection['skipped'] = []): WorkedOut => ({ before, revision, file: before, skipped, notes: [], refused });
  if (!snapshot || !sourceOf(before, sourceId)) return nothing('There is nothing read from that source yet.');
  if (isInteracting()) return nothing('Something is being dragged on the canvas.');
  const projection = projectDiscovery(before, snapshot, selection);
  let file: DraftDocument;
  try {
    file = await applyProjected(before, projection.requests);
  } catch (error) {
    return nothing(error instanceof AgentError ? error.message : 'What was chosen could not be added.', projection.skipped);
  }
  return { before, revision, file, skipped: projection.skipped, notes: projection.notes ?? [] };
}

/**
 * A projection's requests run in order over `before`, each held to the published schema and run
 * by the agent's engine on its worker, as an agent's change is.
 */
export async function applyProjected(before: DraftDocument, requests: readonly ProjectedRequest[]): Promise<DraftDocument> {
  let file = before;
  for (const [index, request] of requests.entries()) {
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
  return file;
}

export interface PreviewedFromSnapshot {
  /** The diagram as it would be, and the revision it was worked out on. Absent when nothing would change. */
  file?: DraftDocument;
  before: DraftDocument;
  revision: number;
  skipped: Projection['skipped'];
  /** What would be placed or shown another way than asked, each with how. Empty when there is none. */
  notes: NonNullable<Projection['notes']>;
  refused?: string;
}

/**
 * What `addFromSnapshot` would do with the same choice, worked out and not applied: for a preview.
 * The diagram, its history and what is saved are untouched.
 */
export async function previewFromSnapshot(sourceId: string, selection: DiscoverySelection): Promise<PreviewedFromSnapshot> {
  const { before, revision, file, skipped, notes, refused } = await workOut(sourceId, selection);
  return { before, revision, skipped, notes, ...(file === before ? {} : { file }), ...(refused === undefined ? {} : { refused }) };
}

/**
 * Adds what a person chose from a source's latest snapshot to the diagram, as one undo step. It
 * only adds, and goes the way an agent's change does (`workOut`); the result is put in as one
 * change to the file, on the revision it was worked out from.
 */
export async function addFromSnapshot(sourceId: string, selection: DiscoverySelection): Promise<AddedFromSnapshot> {
  const { before, revision, file, skipped, refused } = await workOut(sourceId, selection);
  if (refused !== undefined) return { added: false, skipped, refused };
  if (file === before) return { added: false, skipped };
  // As given: the engine settled what it wrote. On the revision it read, so an edit made while it
  // worked is never written over.
  const added = useEditorStore.getState().applyToFile('Add from source', () => file, revision, { asGiven: true });
  return added ? { added, skipped } : { added, skipped, refused: 'The diagram changed while this was being worked out. Nothing was added.' };
}

/* ----------------------------------------------------- across sources -- */

/**
 * What confirming a candidate across two sources would make of the diagram, from the latest
 * snapshot of each: the ends drawn where they are not, one connector between them with both
 * sides' references, and that connector marked as one the person joined (`withConfirmed`). The
 * same engine an agent's change goes through; nothing is written.
 */
async function workOutAcross(choice: AcrossChoice): Promise<WorkedOut> {
  settle();
  const { candidate } = choice;
  const held = useSourcesStore.getState().snapshots;
  const from = held[candidate.from.source]?.latest;
  const to = held[candidate.to.source]?.latest;
  const editor = useEditorStore.getState();
  const before = fileOf(editor);
  const revision = editor.revision;
  const nothing = (refused: string, skipped: Projection['skipped'] = []): WorkedOut => ({ before, revision, file: before, skipped, notes: [], refused });
  if (!from || !to || !sourceOf(before, candidate.from.source) || !sourceOf(before, candidate.to.source)) return nothing('Both sources need a read on this device first.');
  if (isInteracting()) return nothing('Something is being dragged on the canvas.');
  const projection = projectAcross(before, from, to, choice);
  // Nothing to write and nothing to mark: there is no join to make. A connector that already holds
  // it all is the join, and stands as it is.
  if (projection.requests.length === 0 && !projection.confirm) return nothing(projection.skipped[0]?.reason ?? 'Nothing can be joined for this.', projection.skipped);
  let file: DraftDocument;
  try {
    file = await applyProjected(before, projection.requests);
  } catch (error) {
    return nothing(error instanceof AgentError ? error.message : 'This could not be joined.', projection.skipped);
  }
  // The person's join, marked by the code that applies the projection and by nothing an agent sends.
  if (projection.confirm) file = withConfirmed(file, projection.confirm);
  return { before, revision, file, skipped: projection.skipped, notes: projection.notes ?? [] };
}

/** What confirming would do, worked out and not applied: for a preview. */
export async function previewAcross(choice: AcrossChoice): Promise<PreviewedFromSnapshot> {
  const { before, revision, file, skipped, notes, refused } = await workOutAcross(choice);
  return { before, revision, skipped, notes, ...(file === before ? {} : { file }), ...(refused === undefined ? {} : { refused }) };
}

/**
 * Confirms a candidate: what `previewAcross` showed, put in as one undo step on the revision it was
 * worked out on, and the decision kept on this device (`confirmed`, or `chosen` with the other end
 * the person named). A later read of either source never edits the connector it drew.
 */
export async function addAcross(choice: AcrossChoice): Promise<AddedFromSnapshot> {
  const { before, revision, file, skipped, refused } = await workOutAcross(choice);
  if (refused !== undefined) return { added: false, skipped, refused };
  const to = choice.to === undefined ? undefined : useSourcesStore.getState().snapshots[choice.candidate.to.source]?.latest?.facts.find((fact) => fact.id === choice.to);
  // The decision first: one that cannot be kept draws nothing, so the diagram never holds a join
  // this device does not know was decided.
  const previous = useSourcesStore.getState().records[choice.candidate.from.source]?.decisions[choice.candidate.id];
  if (!(await decideAcross(choice.candidate, to ? 'chosen' : 'confirmed', to ? { fact: to.id, name: to.name } : undefined))) {
    return { added: false, skipped, refused: 'The decision could not be kept on this device, so nothing was added.' };
  }
  // Already drawn as asked: no change, and no step in the history for one.
  if (file === before || sameDocument(file, before)) return { added: false, skipped };
  const added = useEditorStore.getState().applyToFile('Join across sources', () => file, revision, { asGiven: true });
  if (added) return { added, skipped };
  // Not drawn after all: the decision goes back to what it was.
  const diagramId = settle();
  await writeDecision(diagramId, choice.candidate.from.source, choice.candidate.id, previous);
  await loadSource(choice.candidate.from.source);
  return { added: false, skipped, refused: 'The diagram changed while this was being worked out. Nothing was added.' };
}

/** Whether two files hold the same: what a confirm that changed nothing worked out. */
function sameDocument(a: DraftDocument, b: DraftDocument): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Decisions about candidates kept for one source, and for one diagram: past this, the oldest go first. */
export const ACROSS_DECISIONS = { perSource: 400, perDiagram: 1_600 } as const;
/** Where a source's record says how many of its decisions about candidates were let go to make room. */
export const ACROSS_LET_GO = 'across-let-go';

/** Keeps what the person decided about a candidate, under the source its first end is in. Changes nothing in the diagram. */
export async function decideAcross(candidate: Candidate, decided: AcrossDecision['decided'], chosen?: { fact: string; name: string }, now = Date.now()): Promise<boolean> {
  const diagramId = settle();
  await makeRoom(diagramId, candidate.from.source, candidate.id);
  const kept = await writeDecision(diagramId, candidate.from.source, candidate.id, decisionFor(candidate, decided, now, chosen) as unknown as Decision, now);
  await loadSource(candidate.from.source);
  return kept;
}

/**
 * Room for one more decision under `sourceId`: past what a source or a diagram keeps, the oldest
 * decisions go first, and the source's record counts how many went, for the panel to say.
 */
async function makeRoom(diagramId: string, sourceId: string, id: string): Promise<void> {
  const records = (await Promise.all((openFile().sources ?? []).map((source) => readSource(diagramId, source.id)))).filter((record): record is SourceRecord => record !== null);
  const all = records.flatMap((record) => Object.entries(record.decisions).filter(([key]) => isCandidateId(key) && key !== id).map(([key, value]) => ({ source: record.sourceId, key, at: acrossDecisionOf(value)?.at ?? 0 })));
  const mine = all.filter((entry) => entry.source === sourceId);
  const over = new Set<string>();
  const oldest = (entries: typeof all, keep: number) => entries.sort((a, b) => a.at - b.at).slice(0, Math.max(0, entries.length - keep + 1));
  for (const entry of oldest([...mine], ACROSS_DECISIONS.perSource)) over.add(`${entry.source}\u0000${entry.key}`);
  for (const entry of oldest(all.filter((entry) => !over.has(`${entry.source}\u0000${entry.key}`)), ACROSS_DECISIONS.perDiagram)) over.add(`${entry.source}\u0000${entry.key}`);
  const bySource = new Map<string, number>();
  for (const held of over) {
    const [source, key] = held.split('\u0000') as [string, string];
    await writeDecision(diagramId, source, key, undefined);
    bySource.set(source, (bySource.get(source) ?? 0) + 1);
  }
  for (const [source, count] of bySource) {
    const before = records.find((record) => record.sourceId === source)?.decisions[ACROSS_LET_GO];
    await writeDecision(diagramId, source, ACROSS_LET_GO, (typeof before === 'number' ? before : 0) + count);
  }
}

/**
 * Withdraws a decision: the candidate is offered again, if it still is. Whatever confirming drew
 * stays in the diagram as it is; taking it out is the person's own edit.
 */
export async function reconsiderAcross(id: string, sourceId: string): Promise<boolean> {
  const diagramId = settle();
  const kept = await writeDecision(diagramId, sourceId, id, undefined);
  await loadSource(sourceId);
  return kept;
}

/** Test seam: forget everything held, as a new page would. */
export function __resetSourcesStore(): void {
  stop?.abort();
  stop = null;
  setSourceAccess(undefined);
  setSourceDocumentKey(null);
  useSourcesStore.setState({ diagramId: null, ...EMPTY });
}
