/**
 * Living Architecture on the page: what the open diagram's connected sources read as now against
 * what was reviewed (`living/drift.ts`), and how fresh that is. Transient like `collabStore`: never
 * saved, undone, shared or exported, and let go whenever another diagram opens. Everything in it is
 * worked out again from the file, the device's baselines and a reading.
 *
 * Small and outside the Sources panel's chunk, so the status bar's chip can read two numbers from
 * it without loading the panel.
 */

import { create } from 'zustand';
import type { Snapshot } from '../discovery/contract';
import { counted, type ContextStanding, type Drift, type Freshness, type Relocated } from '../living/contract';

export interface LivingSource {
  freshness: Freshness;
  drift?: Drift;
  /** The reading the records were worked out from, and the tokens its files had. */
  current?: Snapshot;
  files?: [string, string][];
  /** The observation it was: its folder token, its tree token and its line of work. */
  root?: string;
  tree?: string;
  context?: string;
  standing?: ContextStanding;
  /** When it was last read or observed unchanged (ms since the epoch). */
  checkedAt?: number;
}

/**
 * What the Evidence lens reads of one source beyond its records, worked out only while the lens is
 * on (`store/living/lens.ts`): the records of the file without the person's intent, and the
 * references this device resolved before this reading.
 */
export interface LensHeld {
  /** The records the lifted ones were worked out beside: another reading means they are worked out again. */
  of: Drift;
  lifted?: Drift;
  moves: readonly Relocated[];
}

export interface LivingState {
  diagramId: string | null;
  bySource: Readonly<Record<string, LivingSource>>;
  lens: Readonly<Record<string, LensHeld>>;
  /** Over every source: records waiting, and of them the potential ones. */
  pending: number;
  uncertain: number;
}

const EMPTY = { bySource: {}, lens: {}, pending: 0, uncertain: 0 } as const;

export const useLivingStore = create<LivingState>(() => ({ diagramId: null, ...EMPTY }));

function totals(bySource: Readonly<Record<string, LivingSource>>): { pending: number; uncertain: number } {
  let pending = 0;
  let uncertain = 0;
  for (const source of Object.values(bySource)) {
    for (const record of source.drift?.records ?? []) {
      if (!counted(record)) continue;
      pending += 1;
      if (record.certainty === 'potential') uncertain += 1;
    }
  }
  return { pending, uncertain };
}

/** Sets what is known of one source of the diagram `diagramId`; nothing when another diagram is open now. */
export function setLivingSource(diagramId: string, sourceId: string, patch: Partial<LivingSource>): void {
  const state = useLivingStore.getState();
  if (state.diagramId !== diagramId) return;
  const bySource = { ...state.bySource, [sourceId]: { freshness: 'pending' as Freshness, ...state.bySource[sourceId], ...patch } };
  useLivingStore.setState({ bySource, ...totals(bySource) });
}

/** Lets go of a source (forgotten, taken off the diagram). */
export function dropLivingSource(diagramId: string, sourceId: string): void {
  const state = useLivingStore.getState();
  if (state.diagramId !== diagramId || !(sourceId in state.bySource)) return;
  const { [sourceId]: _gone, ...bySource } = state.bySource;
  useLivingStore.setState({ bySource, ...totals(bySource) });
}

/** Sets what the lens reads of the diagram `diagramId`'s sources; nothing when another diagram is open now. */
export function setLivingLens(diagramId: string, lens: Readonly<Record<string, LensHeld>>): void {
  if (useLivingStore.getState().diagramId === diagramId) useLivingStore.setState({ lens });
}

/** Starts again for the diagram that is open now. */
export function resetLiving(diagramId: string | null): void {
  useLivingStore.setState({ diagramId, ...EMPTY });
}
