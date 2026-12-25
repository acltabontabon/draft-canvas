/**
 * Where Canvas Evolution meets the editor: the only module that subscribes to `editorStore` for
 * history, the way `collabBridge.ts` is for collaboration (AGENTS.md, "Live collaboration").
 *
 * The shells call `attachHistory` when a working copy opens and `detachHistory` when it closes;
 * the desktop shell installs its own backend first (`desktop/history.ts`). Everything else —
 * noticing edits, waiting for gesture boundaries, coalescing agent batches — happens here.
 */
import { totals } from '../../depth/tree';
import { DEFAULT_SCHEDULE, type SchedulerConfig } from '../../evolution/scheduler';
import type { HistoryBackend } from '../../evolution/backend';
import { HistoryError, type RefEntry, type Signature, type VersionStore } from '../../evolution/contracts';
import { copyIdOf, type CopyKey } from '../../evolution/identity';
import { randomId } from '../../evolution/hash';
import { copyLock, hasWebLocks, processLocks, webLocks } from '../../evolution/locks';
import { hostKind } from '../../host/hostInfo';
import { readPreference, writePreference } from '../../lib/preferences';
import { sha256Hex } from '../../lib/sha256';
import { getRepository } from '../../storage';
import { historyKeyOf } from '../../storage/transfer/plan';
import { useCollabStore } from '../collabStore';
import { documentLoadCount, fileOf, isInteracting, useEditorStore } from '../editorStore';
import { useUiStore } from '../uiStore';
import { browserHistoryBackend, historyCompute, historyWorkerComputesOnly } from './client';
import { useEvolutionStore } from './evolutionStore';
import { HistoryService, type Attribution } from './service';

/** Preference keys (`lib/preferences.ts`): device-wide, tiny, never diagram content. */
export const HISTORY_PREFS = {
  enabled: 'history',
  idle: 'history-idle',
  max: 'history-max',
  note: 'history-note',
  name: 'history-name',
  email: 'history-email',
  /** Agents may read past revisions' whole content (off by default: history can hold removed content). */
  agentsRead: 'history-agents-read',
} as const;

export function historyEnabled(): boolean {
  return readPreference(HISTORY_PREFS.enabled) !== 'off';
}

function seconds(key: string, fallback: number, min: number, max: number): number {
  const value = Number(readPreference(key));
  return Number.isFinite(value) && value >= min && value <= max ? value * 1000 : fallback;
}

export function historySchedule(): SchedulerConfig {
  const idleMs = seconds(HISTORY_PREFS.idle, DEFAULT_SCHEDULE.idleMs, 5, 3600);
  const maxMs = Math.max(idleMs, seconds(HISTORY_PREFS.max, DEFAULT_SCHEDULE.maxMs, 10, 7200));
  return { ...DEFAULT_SCHEDULE, idleMs, maxMs };
}

/**
 * Who a revision names. The person's own Git identity when they set one in Settings → History;
 * otherwise this device, said plainly — never a made-up person.
 */
export function historySignature(at: number): Signature {
  const name = readPreference(HISTORY_PREFS.name)?.trim() || 'Draft Canvas';
  const email = readPreference(HISTORY_PREFS.email)?.trim() || 'history@draftcanvas.invalid';
  return { name, email, timestamp: Math.floor(at / 1000), timezoneOffset: new Date(at).getTimezoneOffset() };
}

interface LockManagerLike {
  request(name: string, options: { mode: 'exclusive'; ifAvailable: true }, run: (lock: unknown) => Promise<void> | void): Promise<void>;
}

/**
 * Holds the copy's lock for as long as history records it here. Another tab with the same diagram
 * finds it taken and shows history read-only; a tab that closes or crashes lets it go.
 */
async function holdCopy(copyId: string): Promise<(() => void) | null> {
  const locks = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
  if (!locks) throw new HistoryError('unavailable', 'This browser cannot keep history safe across tabs, so history is off here.');
  return new Promise((resolve) => {
    void locks.request(copyLock(copyId), { mode: 'exclusive', ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve(null);
        return;
      }
      return new Promise<void>((release) => resolve(() => release()));
    });
  });
}

let backendFactory: () => HistoryBackend = browserHistoryBackend;
let attribution: ((changedKeys: string[]) => Attribution) | undefined;
let service: HistoryService | null = null;
let unsubscribe: (() => void) | null = null;
let agentTimer: ReturnType<typeof setTimeout> | null = null;

/** The desktop shell keeps histories itself: called once at startup, before any document opens. */
export function installHistoryBackend(factory: () => HistoryBackend, copyKey?: () => CopyKey | null): void {
  historyWorkerComputesOnly();
  backendFactory = factory;
  hostCopyKeyOf = copyKey ?? null;
}

let hostCopyKeyOf: (() => CopyKey | null) | null = null;

/** This host's histories, for reading only from outside the editor (the Library's Versions). */
export function libraryHistoryBackend(): HistoryBackend {
  return backendFactory();
}

/** The working copy a host shell has open (the desktop's file or draft), when a shell says. */
export function hostCopyKey(): CopyKey | null {
  return hostCopyKeyOf?.() ?? null;
}

/**
 * The same working copy under a new identity: a Quick Draft saved to a file, a file renamed or
 * moved from inside the app. Its history goes with it; nothing is recorded or lost.
 */
export async function rebindHistoryCopy(from: CopyKey, to: CopyKey): Promise<void> {
  const fromId = copyIdOf(from);
  const toId = copyIdOf(to);
  if (fromId === toId) return;
  const backend = backendFactory();
  // A first capture may still be on its way: let it finish so its binding moves too.
  if (useEvolutionStore.getState().copyId === fromId) await service?.flush().catch(() => undefined);
  const binding = await backend.binding(fromId);
  if (!binding) {
    if (useEvolutionStore.getState().copyId === fromId) await attachHistory(to);
    return;
  }
  await backend.putBinding({ ...binding, copyId: toId, at: Date.now() });
  await backend.deleteBinding(fromId);
  if (useEvolutionStore.getState().copyId === fromId) await attachHistory(to);
}

/**
 * "Duplicate with history": the copy gets a history of its own — every revision, alternative and
 * milestone of the original, copied through a standard bundle into a new repository that records
 * where it came from (`lineage`). The two never share a branch afterwards. Returns whether the
 * original had any history to copy.
 */
export async function duplicateHistory(from: CopyKey, to: CopyKey, copy: { documentId: string; title: string }): Promise<boolean> {
  const backend = backendFactory();
  const source = await backend.binding(copyIdOf(from));
  if (!source) return false;
  const store = await backend.open(source.repoId);
  if (!store) return false;
  const refs = [...(await store.listRefs('refs/heads')), ...(await store.listRefs('refs/tags/milestone'))];
  const main = refs.find((entry) => entry.ref === 'refs/heads/main');
  if (!main) return false;
  const original = await store.meta();
  const bytes = await backend.exportBundle(source.repoId, refs);
  const repoId = randomId('r');
  const imported = await backend.importBundle(bytes, {
    repoId,
    documentId: copy.documentId,
    title: copy.title,
    createdAt: Date.now(),
    alternatives: original.alternatives,
    lineage: { repoId: source.repoId, oid: main.oid },
  });
  const created = await backend.open(imported.repoId);
  if (created) await created.writeMeta({ ...(await created.meta()), documentId: copy.documentId, title: copy.title, alternatives: original.alternatives, lineage: { repoId: source.repoId, oid: main.oid } });
  await backend.putBinding({ copyId: copyIdOf(to), repoId: imported.repoId, altId: source.altId, documentId: copy.documentId, lastSeen: null, at: Date.now() });
  return true;
}

/** The refs a history is copied by: its branches and its milestones. */
async function transferRefs(store: VersionStore): Promise<RefEntry[]> {
  return [...(await store.listRefs('refs/heads')), ...(await store.listRefs('refs/tags/milestone'))];
}

/**
 * Bring to Stable, Preview's side: a library diagram's history, identified by where its branches
 * and milestones point (`historyKeyOf`), and read as a bundle only if Stable asks for it.
 */
export async function historyForTransfer(documentId: string): Promise<{ key: string; bytes: () => Promise<Uint8Array> } | null> {
  const backend = backendFactory();
  const binding = await backend.binding(copyIdOf({ kind: 'library', documentId }));
  if (!binding) return null;
  const store = await backend.open(binding.repoId);
  if (!store) return null;
  const refs = await transferRefs(store);
  if (!refs.some((entry) => entry.ref === 'refs/heads/main')) return null;
  return { key: historyKeyOf(refs), bytes: () => backend.exportBundle(binding.repoId, refs) };
}

/**
 * Bring to Stable, Stable's side: a history from Preview, imported into a repository named after the
 * diagram it belongs to and the history's own key, and bound to that diagram only. So:
 *   - a repeat finds the repository it made (and binds it, if a crash came between);
 *   - a history grown in Preview replaces what an earlier transfer brought, but only while Stable has
 *     recorded nothing in it since (its refs still read as `previous.key`);
 *   - a diagram whose history is Stable's own, or was moved on, keeps it (`kept`).
 * Never attached to a diagram by its document id.
 */
export async function importTransferredHistory(input: {
  bytes: Uint8Array;
  key: string;
  destinationId: string;
  documentId: string;
  title: string;
  previous?: { key: string; repoId: string };
}): Promise<{ outcome: 'added' | 'already' | 'kept'; repoId?: string }> {
  const backend = backendFactory();
  const copyId = copyIdOf({ kind: 'library', documentId: input.destinationId });
  const repoId = `xfer_${sha256Hex(`${copyId}\n${input.key}`).slice(0, 32)}`;
  const binding = await backend.binding(copyId);
  const bind = () => backend.putBinding({ copyId, repoId, altId: null, documentId: input.destinationId, lastSeen: null, at: Date.now() });
  const mayReplace = async () => {
    if (!binding) return input.previous === undefined;
    if (!input.previous || binding.repoId !== input.previous.repoId) return binding.repoId === repoId;
    const earlier = await backend.open(input.previous.repoId);
    return !earlier || historyKeyOf(await transferRefs(earlier)) === input.previous.key;
  };
  if (await backend.open(repoId)) {
    if (binding?.repoId !== repoId) {
      if (!(await mayReplace())) return { outcome: 'kept' };
      await bind();
    }
    return { outcome: 'already', repoId };
  }
  if (!(await mayReplace())) return { outcome: 'kept' };
  const imported = await backend.importBundle(input.bytes, { repoId, documentId: input.documentId, title: input.title, createdAt: Date.now(), alternatives: [] });
  if (imported.repoId !== repoId) throw new Error('The history was stored under another name.');
  await bind();
  // The earlier transfer's copy, superseded and untouched: nothing else is bound to it.
  if (input.previous && input.previous.repoId !== repoId && binding?.repoId === input.previous.repoId) {
    await backend.remove(input.previous.repoId).catch(() => undefined);
  }
  return { outcome: 'added', repoId };
}

/** Whether a history repository exists on this device. */
export async function historyExists(repoId: string): Promise<boolean> {
  return (await backendFactory().open(repoId)) !== undefined;
}

/** Whether a working copy has history on this device. */
export async function hasHistory(key: CopyKey): Promise<boolean> {
  return (await backendFactory().binding(copyIdOf(key))) !== undefined;
}

const LIBRARY_COPY = copyIdOf({ kind: 'library', documentId: '' });

/**
 * Whether a working copy is still on this device: a library diagram is while the library holds it.
 * A desktop file or draft is taken to exist, since neither can be checked from here (a file is
 * reached through a grant, and a new draft has no recovery entry until it is first snapshotted).
 *
 * A deleted diagram's binding is kept rather than removed with it: a backup restores the diagram
 * under its own id, and the binding takes it straight back to its history.
 */
export async function historyCopyExists(copyId: string): Promise<boolean> {
  if (hostKind() || !copyId.startsWith(LIBRARY_COPY)) return true;
  return (await getRepository()).has(copyId.slice(LIBRARY_COPY.length));
}

/** Collaboration reports who contributed to what will be captured (`collabBridge.ts`). */
export function setHistoryAttribution(source: ((changedKeys: string[]) => Attribution) | undefined): void {
  attribution = source;
}

export function historyService(): HistoryService {
  service ??= new HistoryService({
    backend: () => backendFactory(),
    compute: historyCompute(),
    editor: {
      file: () => fileOf(useEditorStore.getState()),
      generation: () => useEditorStore.getState().revision,
      atBoundary: () => !isInteracting(),
      // A share link's read-only copy and a guest's copy of someone else's session are never this
      // device's to record, whatever id they carry.
      recordable: () => !useUiStore.getState().readOnly && useCollabStore.getState().role !== 'guest',
    },
    clock: { now: () => Date.now(), setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) },
    schedule: historySchedule,
    enabled: historyEnabled,
    signature: historySignature,
    holdCopy,
    attribution: (keys) => attribution?.(keys) ?? { contributors: [], agents: [] },
    firstUseSeen: () => readPreference(HISTORY_PREFS.note) === 'seen',
    copyExists: historyCopyExists,
    // Every tab and window of this origin, as the worker's ref updates are: two may have copies of one history open.
    lock: hasWebLocks() ? webLocks : processLocks(),
  });
  return service;
}

/**
 * While an outside change is on its way into the editor (`noteExternalChange`): the load count it
 * was reported at. The first load after it is that change, and the one labelled `external`.
 */
let externalAfterLoad: number | null = null;

/** How many shapes gone at once are worth a version of what was there. */
const LARGE_LOSS = 3;

function listen(documentId: string): void {
  unsubscribe?.();
  externalAfterLoad = null;
  let loads = documentLoadCount('all');
  unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (state.revision === previous.revision) return;
    const loaded = documentLoadCount('all');
    const external = externalAfterLoad !== null && loaded > externalAfterLoad;
    if (external) externalAfterLoad = null;
    // Another file opened in this window under the same id (a duplicate made outside the app): the
    // shell's working copy changed, so history follows it rather than the id.
    const replaced = loaded !== loads;
    if (replaced) {
      loads = loaded;
      const key = hostCopyKey();
      if (key && copyIdOf(key) !== useEvolutionStore.getState().copyId) {
        void attachHistory(key);
        return;
      }
    }
    if (state.document.metadata.id !== documentId) return;
    historyService().noteEdit();
    if (external) historyService().requestCapture('external');
    // Another version put in its place (a switch between alternatives) has taken nothing away. Rooms are
    // counted only when one on screen got smaller: this runs for every frame of a drag.
    else if (!replaced && state.document.nodes.length < previous.document.nodes.length) {
      const before = fileOf(previous);
      if (totals(before).nodes - totals(fileOf(state)).nodes >= LARGE_LOSS) historyService().keepFromBefore(before, previous.revision);
    }
  });
}

/** A working copy opened in the editor: record its history from now on. */
export async function attachHistory(key: CopyKey, options: { readOnly?: boolean } = {}): Promise<void> {
  const documentId = useEditorStore.getState().document.metadata.id;
  listen(documentId);
  watchVisibility();
  // A lens open on the previous diagram's history closes with it.
  useUiStore.getState().setHistoryLens(false);
  await historyService().attach(key, options);
  // Anything a crash left half done for this copy is finished, dropped or asked about (ADR-3).
  void import('./operations')
    .then((operations) => operations.recoverOperations())
    .then(() => import('./merging'))
    .then((merging) => merging.resumeMergeSessions())
    .catch(() => undefined);
}

let watchingVisibility = false;

/** Leaving the page is a lifecycle edge: record what is pending, at the next boundary, if there is time. */
function watchVisibility(): void {
  if (watchingVisibility || typeof document === 'undefined') return;
  watchingVisibility = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') service?.requestCapture('auto');
  });
}

/**
 * The working copy is closing: record what is pending (when it can), then stop. Given a copy, only
 * if that copy is still the one attached — a late close never detaches the diagram opened after it.
 */
export async function detachHistory(key?: CopyKey): Promise<void> {
  if (key && useEvolutionStore.getState().copyId !== copyIdOf(key)) return;
  await detachNow();
}

/**
 * The diagram with this id is closing: detach if it is the one attached. By document, not by copy
 * key, so a copy rebound while open (a draft saved to a file) is still let go when it closes.
 */
export async function detachHistoryFor(documentId: string): Promise<void> {
  if (service?.documentId !== documentId) return;
  await detachNow();
}

async function detachNow(): Promise<void> {
  unsubscribe?.();
  unsubscribe = null;
  externalAfterLoad = null;
  await service?.detach();
  // Detaching took the lens away (the evolution store is reset), so the edit lock it held goes too.
  // Only `attachHistory` once cleared it, and a guest's or share link's copy never attaches: a past
  // revision on screen as the person joined a session left the canvas refusing every edit, with
  // nothing on screen saying why. Not when a lens is up again: it belongs to a diagram opened since.
  if (!useEvolutionStore.getState().lens) useUiStore.getState().setHistoryLens(false);
}

/**
 * An agent's reviewed change just landed. Its batch is recorded as one revision once the agent has
 * been quiet for a moment, not one per write.
 */
export function noteAgentCommit(agent: string): void {
  const history = service;
  if (!history) return;
  history.noteEdit(agent);
  if (agentTimer) clearTimeout(agentTimer);
  agentTimer = setTimeout(() => {
    agentTimer = null;
    history.agentSettled();
  }, historySchedule().agentQuietMs);
}

/**
 * The file changed outside the app and was reloaded: what is on disk now becomes its own revision,
 * marked as coming from outside (`initiator: external`), not as the person's own drawing.
 *
 * The shell has only posted the reload when it calls this; the editor takes it in later (the host
 * hook awaits a save and an open first). Capturing at once snapshotted the diagram from before the
 * reload, so edits of the person's own not yet recorded went in labelled `external`, and the outside
 * change after them as `auto`. Now what the editor holds is recorded first under its own label, and
 * the `external` capture waits for the load that brings the change in (`listen`).
 */
export function noteExternalChange(): void {
  const history = service;
  if (!history) return;
  history.requestCapture('auto');
  externalAfterLoad = documentLoadCount('all');
}

/** "Capture now" from the status, the palette or a lifecycle edge. */
export function captureNow(): void {
  service?.requestCapture('manual');
}

/** The first-use note was read: never shown again on this device. */
export function dismissHistoryNote(): void {
  writePreference(HISTORY_PREFS.note, 'seen');
  useEvolutionStore.setState({ firstUse: false });
}
