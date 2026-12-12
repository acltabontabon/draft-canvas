/**
 * What is said of change records in a few words: the counts a library tile and the status bar show,
 * the device's "Review later" decisions as `driftOf` takes them, and the short summary of what a
 * source reads differently since it was last reviewed. Derived from records and nothing else.
 */

import { counted, type Awareness, type ChangeRecord, type Drift, type Freshness } from './contract';

/** Where a "Review later" is kept among a source's device decisions (`sources/storage.ts`). */
export const LATER_PREFIX = 'living:';
/** Records put off for later kept a source: the oldest go first. */
export const MAX_LATER = 600;

export interface LaterDecision {
  fingerprint: string;
  at: number;
}

/** A stored "Review later", or `undefined` for anything that is not one. */
export function laterDecisionOf(raw: unknown): LaterDecision | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const { fingerprint, at } = raw as { fingerprint?: unknown; at?: unknown };
  if (typeof fingerprint !== 'string' || !/^[0-9a-f]{16}$/.test(fingerprint)) return undefined;
  return { fingerprint, at: typeof at === 'number' && Number.isFinite(at) ? at : 0 };
}

/** The records put off for later among a source's decisions, as `driftOf` takes them. */
export function laterOf(decisions: Readonly<Record<string, unknown>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(decisions)) {
    if (!key.startsWith(LATER_PREFIX)) continue;
    const decision = laterDecisionOf(value);
    if (decision) out[key.slice(LATER_PREFIX.length)] = decision.fingerprint;
  }
  return out;
}

/** The "Review later" keys to let go so a source keeps `MAX_LATER`, oldest first. */
export function laterToLetGo(decisions: Readonly<Record<string, unknown>>, adding = 1): string[] {
  const held = Object.entries(decisions)
    .filter(([key]) => key.startsWith(LATER_PREFIX))
    .map(([key, value]) => ({ key, at: laterDecisionOf(value)?.at ?? 0 }))
    .sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
  const over = held.length + adding - MAX_LATER;
  return over > 0 ? held.slice(0, over).map((entry) => entry.key) : [];
}

/** What a diagram's sources say together: the records waiting, of them the uncertain ones, and how fresh. */
export function awarenessOf(drifts: readonly Drift[], freshness: Freshness, at: number): Awareness {
  let pending = 0;
  let uncertain = 0;
  for (const drift of drifts) {
    for (const record of drift.records) {
      if (!counted(record)) continue;
      pending += 1;
      if (record.certainty === 'potential') uncertain += 1;
    }
  }
  return { pending, uncertain, freshness, at };
}

/** The records waiting, in the order they are reviewed: the certain ones first, then one at a time. */
export function waiting(drift: Drift): ChangeRecord[] {
  const out = drift.records.filter(counted);
  return [...out.filter((record) => record.certainty === 'confirmed'), ...out.filter((record) => record.certainty !== 'confirmed')];
}

/**
 * Whether a record may be applied with others in one go ("Apply selected"): only a certain record
 * about one drawing, that adds or changes a property. Removals, anything uncertain and anything
 * about more than its own subject are reviewed one at a time.
 */
export function inBulk(record: ChangeRecord): boolean {
  if (record.certainty !== 'confirmed' || record.later) return false;
  if (record.kind === 'part-new' || record.kind === 'link-new') return true;
  return (record.kind === 'part-changed' || record.kind === 'link-changed') && record.subjects.length === 1;
}

/**
 * What a library tile says of a diagram's sources, in a few calm words, or nothing for a diagram
 * with none. "Source matched" only when what was last read is current and nothing is waiting;
 * otherwise what is known, said as of when it was known.
 */
export function awarenessWords(living: { pending: number; uncertain?: number; stale?: boolean; unreachable?: boolean; freshness?: Awareness['freshness'] } | undefined): string | undefined {
  if (!living) return undefined;
  // What can be acted on first: changes already read are there to review, whatever the folder is now.
  if (living.pending > 0) return `${living.pending} ${living.pending === 1 ? 'change' : 'changes'} to review`;
  if (living.unreachable || living.freshness === 'unavailable') return 'Source unavailable';
  if (living.freshness === 'checking') return 'Checking sources';
  if (living.stale || living.freshness === 'pending') return 'Matched when last checked';
  if (living.freshness === 'partial') return 'Partly checked';
  return 'Source matched';
}
