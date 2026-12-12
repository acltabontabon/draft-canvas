/**
 * The Evidence lens on the page: turning it on and off, and the lens of the open diagram. Only the
 * person turns it on (the Sources panel, `⌘K`); nothing that is detected does. Small: the palette
 * and the canvas import it, so the comparison itself stays in `lensRead.ts`, loaded with the lens.
 */

import { fileOf, isInteracting, useEditorStore } from '../editorStore';
import type { DraftDocument } from '../../document/types';
import { lensOf, type Lens } from '../../living/lens';
import type { LivingSource, LivingState } from '../livingStore';
import { useUiStore } from '../uiStore';
import { livingOff } from './watching';

/** Turns the lens on. `false` where Living Architecture is off, or the diagram has no source. */
export function openEvidenceLens(): boolean {
  if (livingOff() || (fileOf(useEditorStore.getState()).sources ?? []).length === 0) return false;
  const ui = useUiStore.getState();
  if (ui.sourcesPanelOpen) ui.setSourcesPanelOpen(false);
  ui.setSourceLens({});
  return true;
}

export function closeEvidenceLens(): void {
  if (useUiStore.getState().sourceLens) useUiStore.getState().setSourceLens(null);
}

let last: { file: DraftDocument; bySource: LivingState['bySource']; held: LivingState['lens']; lens: Lens } | undefined;

/**
 * The lens of the open diagram. Worked out once for the file and the records in hand, and never in
 * the middle of a drag or a resize: a mark is about what a drawing cites, which a gesture does not
 * change, so the one from before the gesture stands until it ends.
 */
export function lensFor(file: DraftDocument, bySource: LivingState['bySource'], held: LivingState['lens']): Lens {
  if (last && last.bySource === bySource && last.held === held && (last.file === file || isInteracting())) return last.lens;
  const names = new Map((file.sources ?? []).map((source) => [source.id, source.name]));
  const sources = [...names].map(([id, name]) => {
    const source: LivingSource | undefined = bySource[id];
    const beyond = held[id]?.of === source?.drift ? held[id] : undefined;
    return {
      id,
      name,
      ...(source?.freshness ? { freshness: source.freshness } : {}),
      ...(source?.drift ? { drift: source.drift } : {}),
      ...(source?.current ? { current: source.current } : {}),
      ...(beyond?.lifted ? { lifted: beyond.lifted } : {}),
      ...(beyond ? { moves: beyond.moves } : {}),
    };
  });
  const lens = lensOf({ file, sources });
  last = { file, bySource, held, lens };
  return lens;
}

export function __resetLens(): void {
  last = undefined;
}
