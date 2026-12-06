/**
 * What Continue working puts first: the diagrams worth coming back to, in the order that serves
 * that. Pinned ones lead, then whatever was touched most lately; a draft nothing was ever drawn on
 * waits behind every one that holds work, and only one of them is shown at all, since a second
 * blank page says nothing the first did not. Nothing is removed from the library, a draft is
 * never discarded and no order is stored: this is only how Home looks at what is already there.
 */

export interface Candidate<T> {
  item: T;
  /** The pin's order, later pins first; absent when not pinned. */
  pinned?: number;
  /** When it was last touched: opened or edited. */
  when: number;
  /** Known to hold nothing yet. A diagram not read yet is not known to be, so it is never this. */
  untouched: boolean;
}

export function curate<T>(candidates: readonly Candidate<T>[], room: number): T[] {
  const byRecency = (a: Candidate<T>, b: Candidate<T>) => (b.pinned ?? -1) - (a.pinned ?? -1) || b.when - a.when;
  const held = candidates.filter((candidate) => !candidate.untouched).sort(byRecency);
  const blank = candidates.filter((candidate) => candidate.untouched).sort(byRecency);
  // The newest blank page follows the work, if there is room for it.
  return [...held, ...blank.slice(0, 1)].slice(0, Math.max(0, room)).map((candidate) => candidate.item);
}
