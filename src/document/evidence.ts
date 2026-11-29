import { LIMITS } from './limits';
import type { SourceEvidence } from './types';

export const EVIDENCE_LIMIT = 8;
export const EVIDENCE_FIELDS = ['path', 'basis', 'symbol', 'commit', 'line', 'explanation', 'source', 'dirty', 'via'] as const;

/** What read an entry: a provider's id and its version, as `compose/1`. Lower case, short, nothing else. */
export const EVIDENCE_VIA = /^[a-z][a-z0-9-]{0,31}\/[1-9][0-9]{0,5}$/;

/** A connected source's id as an entry may name it: an id like any other in the file, with nothing hidden in it. */
function sourceId(value: unknown): boolean {
  // oxlint-disable-next-line no-control-regex -- an id must not contain hidden control characters
  return typeof value === 'string' && value.length > 0 && value.length <= LIMITS.maxIdLength && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
}

/** A reference names code relative to a repository; it grants no filesystem access. */
export function isEvidence(value: unknown): value is SourceEvidence {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  // oxlint-disable-next-line no-control-regex -- references must not contain hidden control characters
  const text = (field: string, max: number, required = false) => item[field] === undefined ? !required : typeof item[field] === 'string' && !!String(item[field]).trim() && [...String(item[field])].length <= max && !/[\u0000-\u001f\u007f]/.test(String(item[field]));
  return Object.keys(item).every((key) => (EVIDENCE_FIELDS as readonly string[]).includes(key)) && text('path', 500, true) && !/^(?:[/\\]|[A-Za-z][A-Za-z0-9+.-]*:)/.test(String(item.path)) && !String(item.path).split(/[/\\]/).includes('..') && (item.basis === 'observed' || item.basis === 'inferred') && text('symbol', 200) && text('commit', 80) && text('explanation', 300) && (item.line === undefined || (Number.isSafeInteger(item.line) && Number(item.line) > 0))
    // Which source, whether its tree was clean, and what read it. `dirty` is only ever `true`: absent is the other answer.
    && (item.source === undefined || sourceId(item.source)) && (item.dirty === undefined || item.dirty === true) && (item.via === undefined || (typeof item.via === 'string' && EVIDENCE_VIA.test(item.via)));
}

/**
 * An evidence entry as text, for telling an entry that is exactly another from one that is not.
 * Which source it was read from is part of it: the same file cited from two sources is two entries.
 */
export function evidenceKey(entry: SourceEvidence): string {
  return JSON.stringify([entry.path, entry.basis, entry.symbol ?? null, entry.commit ?? null, entry.line ?? null, entry.explanation ?? null, entry.source ?? null, entry.dirty ?? null, entry.via ?? null]);
}

/**
 * References written by anybody but Draft Canvas's own reading of a source: an agent's tool input,
 * a collaborator's change. `source`, `via` and `dirty` say that a reader of a connected source found
 * the reference, and they did not read it. So an entry the element already holds (`held`), handed
 * back exactly as it is, keeps them; on any other entry they are left off, and `dropped` says so.
 * The one rule for both (`agent/input.ts`'s `readEvidence`, `collab/sanitize.ts`).
 */
export function provenanceAsHeld(entries: readonly SourceEvidence[], held: readonly SourceEvidence[] | undefined): { entries: SourceEvidence[]; dropped: boolean } {
  const kept = new Set((held ?? []).map(evidenceKey));
  let dropped = false;
  const out = entries.map((entry) => {
    if ((entry.source === undefined && entry.via === undefined && entry.dirty === undefined) || kept.has(evidenceKey(entry))) return { ...entry };
    dropped = true;
    const { source: _source, via: _via, dirty: _dirty, ...written } = entry;
    return written;
  });
  return { entries: out, dropped };
}

export function parseEvidence(value: unknown): SourceEvidence[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const entries = value.filter(isEvidence).slice(0, EVIDENCE_LIMIT).map((entry) => ({ ...entry }));
  return entries.length ? entries : undefined;
}

/**
 * Whether a connector's references can carry a person's join of two of them (`DraftEdge.confirmed`):
 * they name at least two different connected sources. Without that there are not two references
 * to have joined, and the mark is not kept.
 */
export function confirmedHolds(evidence: readonly SourceEvidence[] | undefined): boolean {
  let first: string | undefined;
  for (const entry of evidence ?? []) {
    if (entry.source === undefined) continue;
    if (first === undefined) first = entry.source;
    else if (entry.source !== first) return true;
  }
  return false;
}

/**
 * A connector as it is once what a person joined is no longer what it joins: its ends moved, its
 * references changed, or it is a copy between other shapes. `confirmed` holds only while it is true,
 * and only the code that applies a confirmation sets it (`agent/discovered.ts`'s `withConfirmed`).
 */
export function withoutJoin<T extends { confirmed?: true }>(edge: T): T {
  if (edge.confirmed === undefined) return edge;
  const { confirmed: _confirmed, ...rest } = edge;
  return rest as T;
}
