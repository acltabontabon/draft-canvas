/**
 * One reading of one connected source of the open diagram, set against what was reviewed: what
 * Living Architecture does on its own, and what it does again after the person's own reading.
 *
 * It never changes the diagram. It reads (through the same worker and the same one-at-a-time gate
 * as the Read button), keeps the reading as the source's latest snapshot, chooses the baseline for
 * the line of work the folder is on, and works out the records (`living/drift.ts`). The baseline is
 * kept only as `living/contract.ts` says: the first complete reading, after its references were
 * checked; a branch's own, carried only at the same commit or when the person asks; and moved on
 * only at a session's first comparison of that line of work, when nothing is waiting.
 *
 * Every step checks that its answer is still wanted (`generation`): a result for a diagram that is
 * no longer open, a reading started before a later one, or an observation the folder no longer
 * matches is dropped, never shown.
 */

import { shortHash, type Snapshot } from '../../discovery/contract';
import { CURRENT_READERS } from '../../discovery/sentences';
import type { DraftDocument } from '../../document/types';
import type { ContextStanding, Drift } from '../../living/contract';
import { driftOf } from '../../living/drift';
import { withoutIntent } from '../../living/lens';
import { awarenessOf, laterOf } from '../../living/review';
import type { ObservedSource, OpenedSource } from '../../sources/access';
import { runDiscovery as runOnWorker } from '../../sources/discoveryClient';
import { sourceAccess, sourceDocumentKey } from '../../sources/reach';
import { listBaselines, readBaseline, readSnapshots, readSource, saveBaseline, sourceKey, writeAwareness, type Baseline } from '../../sources/storage';
import { fileOf, isInteracting, useEditorStore } from '../editorStore';
import { useLivingStore, setLivingSource, type LivingSource } from '../livingStore';
import { beginBackgroundRead, endBackgroundRead, keepSnapshot } from '../sourcesStore';
import { livingOff } from './watching';

export { livingOff, WATCH_PREFERENCE, watchingSources } from './watching';

const idOf = (state: { document: DraftDocument; outer: DraftDocument | null }): string => (state.outer ?? state.document).metadata.id;
/** What the open diagram's sources are kept under on this device. */
export const openKey = (): string => sourceDocumentKey(idOf(useEditorStore.getState()));

/** Lines of work compared already in this session, by diagram, source and line: a baseline moves at most once for each. */
const compared = new Set<string>();
const generations = new Map<string, number>();

export function __resetAnalysis(): void {
  compared.clear();
  generations.clear();
}


/** `busy`: the repository is part way through a checkout, merge or rebase. `waiting`: the one reading gate is taken. */
export type Analysed = 'compared' | 'unchanged' | 'off' | 'unavailable' | 'waiting' | 'busy' | 'dropped' | 'failed';

export interface AnalyseOptions {
  /** A reading the person just made: compared as it is, nothing read again. */
  snapshot?: Snapshot;
  /** Read again even when the folder says nothing changed. */
  force?: boolean;
  /** Only the drawing changed: the records are worked out again, and how fresh the reading is stays as it was. */
  rework?: boolean;
}

/** The context a baseline is kept under for an observation, or `null` while the repository is busy. */
export function contextOf(observed: ObservedSource | undefined): string | null {
  if (!observed) return 'unknown';
  if (observed.context.kind === 'busy') return null;
  return observed.context.kind === 'none' ? 'none' : observed.context.token;
}

/** The baseline to compare with on this line of work, and how the reading stands to it. */
async function baselineFor(
  diagramId: string,
  sourceId: string,
  context: string,
  commit: string | undefined,
  now: number,
  current: Snapshot | undefined,
  before: { context?: string; commit?: string },
): Promise<{ baseline?: Baseline; standing: ContextStanding }> {
  const own = await readBaseline(diagramId, sourceId, context);
  if (own) return { baseline: own, standing: own.origin === 'carried' && !own.settled ? 'carried' : 'same' };
  const all = await listBaselines(diagramId, sourceId);
  if (all.length === 0) {
    // A snapshot this device already held, from before: what the person has been looking at. Not the
    // reading being compared, which may already be kept as the latest (a snapshot just brought in).
    const kept = await readSnapshots(diagramId, sourceId);
    const held = current && kept.latest?.revision.content === current.revision.content ? kept.previous : kept.latest;
    if (held?.listing.complete) {
      const baseline: Baseline = { context, origin: 'held', at: now, snapshot: held, files: [], moves: [] };
      await saveBaseline(diagramId, sourceId, baseline);
      return { baseline, standing: 'same' };
    }
    return { standing: 'first-read' };
  }
  // A branch made where the folder stood: the reading just before was on another line of work at
  // this same commit. Only then is it the same source, and what was reviewed carries over. A
  // baseline that merely was kept at this commit once says nothing about where the folder stood.
  const same = commit !== undefined && before.context !== undefined && before.context !== context && before.commit === commit ? all.find((info) => info.context === before.context) : undefined;
  if (same) {
    const from = await readBaseline(diagramId, sourceId, same.context);
    if (from) {
      const baseline: Baseline = { ...from, context, origin: 'carried', at: now };
      delete (baseline as { settled?: true }).settled;
      await saveBaseline(diagramId, sourceId, baseline);
      return { baseline, standing: 'carried' };
    }
  }
  return { standing: 'other' };
}

/**
 * The person's "Compare on this branch": the most recently kept baseline of the source, carried to
 * the line of work the folder is on now. Removals are potential until this branch is reviewed once.
 */
export async function carryBaseline(sourceId: string): Promise<boolean> {
  const diagramId = openKey();
  const held = useLivingStore.getState().bySource[sourceId];
  const context = held?.context;
  if (!context) return false;
  const [latest] = await listBaselines(diagramId, sourceId);
  const from = latest ? await readBaseline(diagramId, sourceId, latest.context) : undefined;
  if (!from) return false;
  const baseline: Baseline = { ...from, context, origin: 'carried', at: Date.now() };
  delete (baseline as { settled?: true }).settled;
  return saveBaseline(diagramId, sourceId, baseline);
}

/** The tokens of the files a reading rests on: what tells a file that moved with its bytes. */
const filesOf = (snapshot: Snapshot, files: readonly [string, string][] | undefined): [string, string][] => {
  if (!files) return [];
  const read = new Set(snapshot.units.map((unit) => unit.path));
  return files.filter(([path]) => read.has(path));
};

/** Whether every file a reading rests on was read to its end: only such a reading is kept as a baseline. */
export const wholly = (snapshot: Snapshot): boolean => snapshot.listing.complete && snapshot.units.every((unit) => unit.state === 'scanned' || unit.state === 'absent' || unit.state === 'unsupported' || unit.state === 'skipped');

/**
 * Reads one source of the open diagram (or takes the person's reading) and works out its records.
 * Never throws: whatever goes wrong is a freshness the interface says plainly.
 */
export async function analyseSource(sourceId: string, options: AnalyseOptions = {}): Promise<Analysed> {
  if (livingOff()) return 'off';
  const diagramId = openKey();
  if (useLivingStore.getState().diagramId !== diagramId) return 'dropped';
  const source = fileOf(useEditorStore.getState()).sources?.find((entry) => entry.id === sourceId);
  if (!source) return 'dropped';
  const generationKey = `${diagramId}\u0000${sourceId}`;
  const generation = (generations.get(generationKey) ?? 0) + 1;
  generations.set(generationKey, generation);
  const stillWanted = (): boolean => generations.get(generationKey) === generation && useLivingStore.getState().diagramId === diagramId && openKey() === diagramId;
  const set = (patch: Partial<LivingSource>): void => {
    if (stillWanted()) setLivingSource(diagramId, sourceId, patch);
  };
  const held = useLivingStore.getState().bySource[sourceId];

  const reach = sourceAccess();
  const record = await readSource(diagramId, sourceId);
  const scope = record?.scope ?? '';
  const now = Date.now();
  /** The reading to compare without reading the folder: the person's, a snapshot brought in, or the latest kept. */
  let inHand = options.snapshot;
  /** The folder could not be reached: what was last kept is compared, and said to be as of then. */
  let unreachable = false;
  const lastKept = async (): Promise<boolean> => {
    const latest = (await readSnapshots(diagramId, sourceId)).latest;
    if (!latest) {
      set({ freshness: 'unavailable' });
      return false;
    }
    inHand = latest;
    unreachable = true;
    return true;
  };
  // No way to the folder (none on this device, a scope that is not known): what was last kept.
  if (!inHand && (!reach || record?.scopeLost) && !(await lastKept())) return 'unavailable';
  let observed: ObservedSource | undefined;
  let opened: OpenedSource | undefined;
  if (!inHand) {
    if (reach!.observe) {
      const answer = await reach!.observe(diagramId, sourceId, scope, options.force ? undefined : held?.drift ? held.tree : undefined);
      if (!stillWanted()) return 'dropped';
      if ('unavailable' in answer) {
        if (!(await lastKept())) return 'unavailable';
      } else {
        observed = answer;
        // The same files on the same line of work: nothing to read. Another branch with the same
        // files is still another baseline, so it is never taken for "unchanged".
        if (answer.unchanged && held?.drift && held.context === contextOf(answer)) {
          set({ freshness: held.current?.listing.complete && answer.state === 'watching' ? 'checked' : 'partial', checkedAt: now });
          return 'unchanged';
        }
        if (answer.unchanged) {
          // Told unchanged for a tree it was asked about, on another line of work: observed again in full.
          const again = await reach!.observe(diagramId, sourceId, scope);
          if (!stillWanted()) return 'dropped';
          if ('unavailable' in again) {
            observed = undefined;
            if (!(await lastKept())) return 'unavailable';
          } else observed = again;
        }
        if (observed?.reader) opened = { reader: observed.reader, ...(observed.revision ? { revision: observed.revision } : {}) };
      }
    }
    if (!opened && !inHand) {
      const answer = await reach!.open(diagramId, sourceId, scope);
      if (!stillWanted()) return 'dropped';
      if ('unavailable' in answer) {
        if (!(await lastKept())) return 'unavailable';
      } else opened = answer;
    }
  }

  // The reading already in hand, worked out again because the drawing changed or the person chose:
  // it is still the line of work it was read on. Calling it unknown would carry the baseline to a
  // line of its own, and let that one move on while the branch's own still waits.
  const again = options.snapshot !== undefined && held?.current === options.snapshot && held.context !== undefined;
  let context = again ? held.context! : contextOf(observed);
  if (!again && options.snapshot && reach?.observe && !record?.scopeLost) {
    // A reading handed in (the Read button, a snapshot brought in) observes nothing of its own, and
    // taking it for "unknown" carried the branch's baseline to a line of its own, or compared
    // nothing at all. It is on the folder's line of work when it was read at the commit the folder
    // stands at now; anything else stays unknown.
    const answer = await reach.observe(diagramId, sourceId, scope);
    if (!stillWanted()) return 'dropped';
    if (!('unavailable' in answer) && answer.revision?.commit === options.snapshot.revision.commit) context = contextOf(answer);
  }
  if (context === null) {
    // Part way through a checkout or a rebase: nothing is read until the folder settles, and the
    // shell says so once it has (`sourcesChanged`). Nothing asks again in the meantime.
    set({ freshness: 'pending', standing: 'busy', ...(observed ? { root: observed.root, tree: observed.tree } : {}) });
    return 'busy';
  }
  const commit = inHand?.revision.commit ?? opened?.revision?.commit;
  const { baseline, standing } = await baselineFor(diagramId, sourceId, context, commit, now, inHand, { ...(held?.context ? { context: held.context } : {}), ...(held?.current?.revision.commit ? { commit: held.current.revision.commit } : {}) });
  if (!stillWanted()) return 'dropped';
  const later = laterOf(record?.decisions ?? {});

  if (standing === 'other') {
    // Another branch at another commit: nothing is read or compared until the person asks.
    const drift = driftOf({ file: fileOf(useEditorStore.getState()), source: sourceId, standing, current: inHand ?? (await readSnapshots(diagramId, sourceId)).latest ?? emptyReading(sourceId, source.name) });
    set({ drift, freshness: 'checked', context, standing, checkedAt: now, ...(observed ? { root: observed.root, tree: observed.tree } : {}) });
    return 'compared';
  }

  let snapshot = inHand;
  if (!snapshot) {
    const control = beginBackgroundRead();
    if (!control) return 'waiting';
    set({ freshness: 'checking' });
    try {
      const previous = (await readSnapshots(diagramId, sourceId)).latest;
      const key = await sourceKey(diagramId, sourceId);
      // Readings of the same files on the same line of work, by the same readers, are one reading.
      const share = observed ? shortHash('living-share', observed.root, observed.tree, context, commit ?? '', JSON.stringify(CURRENT_READERS), source.name) : undefined;
      const outcome = await runOnWorker({
        reader: opened!.reader,
        request: {
          source: { id: source.id, name: source.name },
          scope,
          ...(previous ? { previous } : {}),
          ...(opened!.revision ? { revision: opened!.revision } : {}),
          ...(key ? { key } : {}),
          ...(observed ? { root: observed.root, tokens: 'use' as const, share } : {}),
        },
        signal: control.signal,
        keep: true,
      });
      if (outcome.status !== 'done') {
        set({ freshness: outcome.status === 'cancelled' ? (held?.freshness ?? 'pending') : 'unavailable' });
        return outcome.status === 'cancelled' ? 'dropped' : 'failed';
      }
      snapshot = outcome.snapshot;
    } finally {
      endBackgroundRead(control);
    }
    if (!stillWanted()) return 'dropped';
    await keepSnapshot(diagramId, sourceId, snapshot);
  }

  // Worked out on the file as it is now, between gestures: a drag is never held up by it.
  if (isInteracting()) await settledGesture();
  if (!stillWanted()) return 'dropped';
  const file = fileOf(useEditorStore.getState());
  const files = observed?.files;
  const input: Parameters<typeof driftOf>[0] = {
    file,
    source: sourceId,
    standing,
    current: snapshot,
    ...(files ? { currentFiles: files } : {}),
    ...(baseline ? { baseline: { snapshot: baseline.snapshot, files: baseline.files, moves: baseline.moves } } : {}),
    later,
  };
  const drift = driftOf(input);

  await settleBaseline(diagramId, sourceId, context, baseline, snapshot, filesOf(snapshot, files), drift, now, input);
  if (!stillWanted()) return 'dropped';
  const freshness = unreachable ? 'unavailable' : !wholly(snapshot) ? 'partial' : observed && observed.state !== 'watching' && reach?.watch ? 'partial' : 'checked';
  set({ drift, current: snapshot, freshness: options.rework && held ? held.freshness : freshness, context, standing, checkedAt: now, ...(files ? { files } : {}), ...(observed ? { root: observed.root, tree: observed.tree } : {}) });
  const awareness = awarenessOf([drift], freshness, now);
  await writeAwareness(diagramId, sourceId, awareness);
  if (observed) await reach?.note?.(diagramId, sourceId, { tree: observed.tree, pending: awareness.pending, uncertain: awareness.uncertain });
  return 'compared';
}

/**
 * Keeps or moves the baseline, once a session for each line of work. A first complete reading
 * becomes one after its references were checked (the records say what was off); one compared with
 * nothing waiting and nothing put off moves on to it, taking its quiet resolutions with it.
 */
async function settleBaseline(diagramId: string, sourceId: string, context: string, baseline: Baseline | undefined, snapshot: Snapshot, files: [string, string][], drift: Drift, now: number, input: Parameters<typeof driftOf>[0]): Promise<void> {
  const key = `${diagramId}\u0000${sourceId}\u0000${context}`;
  if (compared.has(key)) return;
  compared.add(key);
  if (!wholly(snapshot)) return;
  if (!baseline) {
    await saveBaseline(diagramId, sourceId, { context, origin: 'first-read', at: now, snapshot, files, moves: [...drift.quiet.relocated] });
    return;
  }
  if (drift.records.length > 0 || drift.quiet.later > 0) return;
  // Intent changes which proposals are raised and nothing else. A difference silenced only by what
  // is kept as drawn or left out still holds the baseline where it was: moving past it took it out
  // of every later comparison, and the Evidence lens could no longer say what intent holds back.
  const lifted = withoutIntent(input.file);
  if (lifted !== input.file && driftOf({ ...input, file: lifted }).records.length > 0) return;
  const superseded = new Set(drift.quiet.relocated.map((move) => `${move.subject.kind}:${move.subject.id}\u0000${move.from.path}\u0000${move.from.symbol ?? ''}`));
  const moves = [...baseline.moves.filter((move) => !superseded.has(`${move.subject.kind}:${move.subject.id}\u0000${move.from.path}\u0000${move.from.symbol ?? ''}`)), ...drift.quiet.relocated];
  const carried = baseline.origin === 'carried';
  await saveBaseline(diagramId, sourceId, { context, origin: carried ? 'carried' : 'reviewed', ...(carried ? { settled: true as const } : {}), at: now, snapshot, files, moves });
}

/** Waits for a drag or a resize to end; bounded, so a gesture that never says it ended cannot hold a reading for ever. */
function settledGesture(): Promise<void> {
  return new Promise((resolve) => {
    let waited = 0;
    const tick = (): void => {
      waited += 1;
      if (!isInteracting() || waited > 120) resolve();
      else setTimeout(tick, 250);
    };
    setTimeout(tick, 250);
  });
}

/** A reading of nothing, for a source with no reading yet on a branch that is not compared. */
function emptyReading(id: string, name: string): Snapshot {
  return { schema: 'draftcanvas.discovery/1', source: { id, name }, scope: '', providers: [], revision: { content: '' }, listing: { complete: false, files: 0 }, units: [], facts: [], links: [], taken: { at: new Date(0).toISOString(), ms: 0 } };
}
