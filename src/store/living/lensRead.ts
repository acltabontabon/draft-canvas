/**
 * What the Evidence lens reads beyond the records, while it is on. The records are already in
 * `livingStore`. What they leave out is what the person's intent holds back, so the same comparison
 * is run once more on the file with `kept` and `leftOut` taken off (`living/lens.ts`'s
 * `withoutIntent`), against the same baseline and the same reading. It reads the device's baseline
 * and nothing else: no folder is read, nothing is written, and the diagram, its history and a
 * session are never touched.
 */

import type { DraftDocument } from '../../document/types';
import { driftOf } from '../../living/drift';
import { withoutIntent } from '../../living/lens';
import { readBaseline } from '../../sources/storage';
import { fileOf, useEditorStore } from '../editorStore';
import { setLivingLens, useLivingStore, type LensHeld } from '../livingStore';
import { useUiStore } from '../uiStore';
import { openKey } from './analyse';

const hasIntent = (file: DraftDocument, source: string): boolean => file.sources?.find((entry) => entry.id === source)?.leftOut !== undefined || withoutIntent(file) !== file;

let generation = 0;

export function __resetLensRead(): void {
  generation = 0;
}

/**
 * Works out what the lens reads beyond the records, for every source whose records changed since
 * it last did. Never throws, and drops its answer when another diagram opened or it ran again.
 */
export async function readLens(): Promise<void> {
  const diagramId = openKey();
  const state = useLivingStore.getState();
  if (state.diagramId !== diagramId || !useUiStore.getState().sourceLens) return;
  const mine = (generation += 1);
  const file = fileOf(useEditorStore.getState());
  const next: Record<string, LensHeld> = {};
  let changed = Object.keys(state.lens).some((id) => !(id in state.bySource));
  for (const [id, held] of Object.entries(state.bySource)) {
    const drift = held.drift;
    if (!drift || !held.current || !held.context) continue;
    const before = state.lens[id];
    if (before?.of === drift) {
      next[id] = before;
      continue;
    }
    changed = true;
    try {
      const baseline = drift.baseline ? await readBaseline(diagramId, id, held.context) : undefined;
      // The baseline the records were worked out against, or none: another one would say other things.
      const same = baseline?.snapshot.revision.content === drift.baseline?.content ? baseline : undefined;
      const lifted =
        hasIntent(file, id) && (same || !drift.baseline)
          ? driftOf({
              file: withoutIntent(file),
              source: id,
              standing: drift.standing,
              current: held.current,
              ...(held.files ? { currentFiles: held.files } : {}),
              ...(same ? { baseline: { snapshot: same.snapshot, files: same.files, moves: same.moves } } : {}),
            })
          : undefined;
      next[id] = { of: drift, ...(lifted ? { lifted } : {}), moves: same?.moves ?? [] };
    } catch {
      next[id] = { of: drift, moves: [] };
    }
    if (mine !== generation) return;
  }
  if (changed && mine === generation) setLivingLens(diagramId, next);
}

/** Keeps what the lens reads in step with the records while it is on. Returns what stops it. */
export function watchLens(): () => void {
  void readLens();
  return useLivingStore.subscribe((state, before) => {
    if (state.bySource !== before.bySource) void readLens();
  });
}
