/**
 * When Living Architecture reads on its own, and only then: when a diagram with sources opens, when
 * the shell says a folder may read differently (`sources-changed`), when the window comes back into
 * focus, and after the person's own reading. Never on a timer while nothing happens.
 *
 * One source at a time, through the same gate as the Read button, which comes first. Nothing waits
 * behind a drag: the queue holds until the gesture ends. A browser has no watcher, so it looks again
 * on focus at most once a minute, and only for a folder it is still allowed to read.
 */

import type { DraftDocument } from '../../document/types';
import { sourceAccess } from '../../sources/reach';
import { fileOf, isInteracting, useEditorStore } from '../editorStore';
import { dropLivingSource, resetLiving, useLivingStore } from '../livingStore';
import { onSourceRead } from '../sourcesStore';
import { useUiStore } from '../uiStore';
import { startReview, takeReviewWhenRead } from './review';
import { analyseSource, livingOff, openKey } from './analyse';

/** How soon after a diagram opens its sources are looked at: the canvas draws first. */
const OPEN_DELAY_MS = 1_200;
/** In a browser, the least time between two looks on focus. */
const FOCUS_GAP_MS = 60_000;
/** While the reading gate is taken: the first wait before looking again, doubled each time, and how many times. */
const GATE_RETRY_MS = 1_000;
const GATE_TRIES = 5;

const queue = new Set<string>();
/** How many times in a row each source found the reading gate taken. */
const gateTries = new Map<string, number>();
let running = false;
let timer: ReturnType<typeof setTimeout> | null = null;
/** Sources asked again once the reading gate may be free (`drain`). */
const retries = new Set<ReturnType<typeof setTimeout>>();
let lastFocusLook = 0;
const counters = { analyses: 0, reads: 0 };

/** How many analyses ran (and of them, how many read the source): what tests and benchmarks count. */
export function livingCounters(): Readonly<typeof counters> {
  return counters;
}

export function __resetLivingRuns(): void {
  queue.clear();
  gateTries.clear();
  running = false;
  if (timer) clearTimeout(timer);
  timer = null;
  for (const retry of retries) clearTimeout(retry);
  retries.clear();
  lastFocusLook = 0;
  counters.analyses = 0;
  counters.reads = 0;
}

const sourcesOf = (file: DraftDocument): string[] => (file.sources ?? []).map((source) => source.id);

/** Looks at these sources of the open diagram, one at a time, after `delay`. */
export function scheduleLiving(sourceIds: readonly string[], delay = 0): void {
  if (livingOff()) return;
  for (const id of sourceIds) queue.add(id);
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    void drain();
  }, delay);
}

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.size > 0) {
      if (isInteracting()) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        continue;
      }
      const [next] = queue;
      queue.delete(next!);
      counters.analyses += 1;
      const result = await analyseSource(next!);
      if (result === 'compared') counters.reads += 1;
      if (queue.size === 0 && useLivingStore.getState().pending > 0 && !useUiStore.getState().livingReview && takeReviewWhenRead()) startReview();
      // The gate was taken by the person's own reading: look again once it is done, waiting longer
      // each time, and giving up after a few (the reading that held it ends with a look of its own).
      // A repository part way through a checkout or a rebase (`busy`) is not asked again at all:
      // the shell says when the folder has settled, and the window coming back asks too.
      if (result === 'waiting') {
        const tries = (gateTries.get(next!) ?? 0) + 1;
        if (tries <= GATE_TRIES) {
          gateTries.set(next!, tries);
          // Asked again on a timer of its own, not slept on here: the sources behind it in the queue
          // may not need the gate at all, and waited out every backoff (up to half a minute) first.
          const id = next!;
          const retry = setTimeout(() => {
            retries.delete(retry);
            scheduleLiving([id]);
          }, GATE_RETRY_MS * 2 ** (tries - 1));
          retries.add(retry);
        } else gateTries.delete(next!);
      } else gateTries.delete(next!);
    }
  } finally {
    running = false;
  }
}

/** The shell says a connected folder may read differently: the open diagram's sources are looked at. */
export function sourcesChanged(): void {
  scheduleLiving(sourcesOf(fileOf(useEditorStore.getState())));
}

/** The window is back: on the desktop an observation that finds nothing changed costs a listing; a browser looks at most once a minute. */
export function windowFocused(now = Date.now()): void {
  const reach = sourceAccess();
  if (!reach?.observe) {
    if (now - lastFocusLook < FOCUS_GAP_MS) return;
    lastFocusLook = now;
  }
  sourcesChanged();
}

const idOf = (state: { document: DraftDocument; outer: DraftDocument | null }): string => (state.outer ?? state.document).metadata.id;

/** The sources the shell is asked to watch now, so they can be let go when another diagram opens. */
let watched: { key: string; ids: string[] } | null = null;

function watchFor(key: string, ids: readonly string[]): void {
  const reach = sourceAccess();
  if (watched && (watched.key !== key || watched.ids.join() !== ids.join())) {
    const before = watched;
    for (const id of before.ids) if (before.key !== key || !ids.includes(id)) void reach?.watch?.(before.key, id, false);
  }
  watched = { key, ids: [...ids] };
  if (livingOff()) return;
  for (const id of ids) void reach?.watch?.(key, id, true);
}

/** How long the drawing rests before what is waiting is worked out again. */
const REWORK_MS = 400;
let reworkTimer: ReturnType<typeof setTimeout> | null = null;

/** Works the open diagram's records out again on the reading each source already has. */
function rework(): void {
  if (reworkTimer) clearTimeout(reworkTimer);
  reworkTimer = setTimeout(() => {
    reworkTimer = null;
    if (livingOff()) return;
    // Never over a reading under way: that one works them out when it is done.
    for (const [id, held] of Object.entries(useLivingStore.getState().bySource)) if (held.current && held.drift && held.freshness !== 'checking') void analyseSource(id, { snapshot: held.current, rework: true });
  }, REWORK_MS);
}

/** Starts listening. Called once, as the editor loads. */
export function installLiving(): () => void {
  const opened = (): void => {
    const key = openKey();
    resetLiving(key);
    // A change being reviewed was the last diagram's.
    if (useUiStore.getState().livingReview) useUiStore.getState().setLivingReview(null);
    if (useUiStore.getState().sourceLens) useUiStore.getState().setSourceLens(null);
    const ids = sourcesOf(fileOf(useEditorStore.getState()));
    watchFor(key, ids);
    if (ids.length > 0) scheduleLiving(ids, OPEN_DELAY_MS);
  };
  opened();
  const editor = useEditorStore.subscribe((state, before) => {
    if (idOf(state) !== idOf(before)) {
      queue.clear();
      opened();
      return;
    }
    // The drawing changed (an edit, an undo, a collaborator): what is waiting is worked out again
    // from what was already read, nothing read again, once the edits pause.
    if (fileOf(state) !== fileOf(before)) rework();
    // A source connected or taken off: looked at, or let go.
    const now = (state.outer ?? state.document).sources;
    const was = (before.outer ?? before.document).sources;
    if (now === was) return;
    const ids = (now ?? []).map((source) => source.id);
    const key = openKey();
    for (const id of Object.keys(useLivingStore.getState().bySource)) if (!ids.includes(id)) dropLivingSource(key, id);
    watchFor(key, ids);
    const added = ids.filter((id) => !(was ?? []).some((source) => source.id === id));
    if (added.length > 0) scheduleLiving(added);
  });
  const read = onSourceRead((diagramId, sourceId, snapshot) => {
    if (diagramId !== openKey()) return;
    void analyseSource(sourceId, { snapshot });
  });
  const visible = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') windowFocused();
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visible);
  return () => {
    editor();
    read();
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visible);
  };
}
