/**
 * The one condition the app reads to tell a finger from a mouse: the primary pointer is coarse.
 *
 * The chrome's own sizing reads it in CSS (`@media (pointer: coarse)`: larger buttons, a taller
 * status bar, wider hit rings), the canvas reads it for hit rings (`canvas/hitRings.ts`) and the
 * workspace policy reads it for how much room that chrome takes (`capability/policy.ts`). They
 * must agree, or a laptop with a touch screen and a mouse would be laid out for one and judged for
 * the other; so nothing asks `any-pointer`, `hover` or whether touch exists.
 */
export const COARSE_POINTER = '(pointer: coarse)';

let coarseQuery: MediaQueryList | null | undefined;

/** The cached query itself, for a listener; `null` where there is no window to ask. */
export function coarsePointerQuery(): MediaQueryList | null {
  if (coarseQuery === undefined) {
    coarseQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(COARSE_POINTER) : null;
  }
  return coarseQuery;
}

/** Whether the primary pointer is a finger — read from one cached media query, never per frame. */
export function coarsePointer(): boolean {
  return coarsePointerQuery()?.matches ?? false;
}
