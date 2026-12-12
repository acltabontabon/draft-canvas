/**
 * Entering and moving through the review of what connected sources read differently. Only the
 * person enters it (the Sources chip, a library tile, `⌘K`); detection never does. Transient: it
 * lives in `uiStore.livingReview` and is cleared with the diagram.
 */

import type { ChangeRecord } from '../../living/contract';
import { waiting } from '../../living/review';
import { useLivingStore } from '../livingStore';
import { useUiStore } from '../uiStore';

export interface Waiting {
  sourceId: string;
  record: ChangeRecord;
}

/** Everything waiting over every source, in the order it is reviewed: certain first, source by source. */
export function waitingRecords(bySource = useLivingStore.getState().bySource): Waiting[] {
  const out: Waiting[] = [];
  for (const [sourceId, held] of Object.entries(bySource).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (held.drift) for (const record of waiting(held.drift)) out.push({ sourceId, record });
  }
  return out;
}

/** Starts reviewing at the first change waiting, or at `recordId`. `false` when nothing is waiting. */
export function startReview(recordId?: string): boolean {
  const all = waitingRecords();
  const first = (recordId ? all.find((entry) => entry.record.id === recordId) : undefined) ?? all[0];
  if (!first) return false;
  const ui = useUiStore.getState();
  if (ui.sourcesPanelOpen) ui.setSourcesPanelOpen(false);
  ui.setLivingReview({ sourceId: first.sourceId, recordId: first.record.id, show: 'proposed' });
  return true;
}

/** Steps to the next or the previous change, or to the one now at the place of one that went. */
export function stepReview(by: 1 | -1 | 0, from?: { sourceId: string; recordId: string; index: number }): boolean {
  const ui = useUiStore.getState();
  const review = ui.livingReview;
  if (!review) return false;
  const all = waitingRecords();
  if (all.length === 0) {
    ui.setLivingReview(null);
    return false;
  }
  const at = all.findIndex((entry) => entry.record.id === review.recordId);
  const index = at === -1 ? Math.min(from?.index ?? 0, all.length - 1) : (at + by + all.length) % all.length;
  const next = all[index]!;
  ui.setLivingReview({ ...review, sourceId: next.sourceId, recordId: next.record.id });
  return true;
}

/** Opened from a library tile that said changes were waiting: review opens once they are read. */
let reviewOnRead = false;

/** The next diagram opened starts reviewing what is waiting, as soon as its sources are read. */
export function reviewWhenRead(): void {
  reviewOnRead = true;
}

/** Whether a review was asked for on opening; asked once. */
export function takeReviewWhenRead(): boolean {
  const asked = reviewOnRead;
  reviewOnRead = false;
  return asked;
}
