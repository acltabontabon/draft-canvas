/**
 * What the page keeps of a diagram's derived record (`types.ts`'s `Facts`), worked out as the record
 * arrives and the record let go. Pure and conservative: a trait is said only when the drawing shows
 * it, and a diagram not read yet has no facts, which says nothing about it either way.
 */

import type { Derived, Facts } from './types';

export function factsOf(derived: Derived): Facts {
  return {
    ...(derived.suggestion ? { suggestion: derived.suggestion } : {}),
    contentHash: derived.contentHash,
    architecture: (derived.parts ?? 0) >= 3 && derived.counts.edges >= 2,
    interactions: derived.counts.flows > 0 || derived.kinds.includes('sequence'),
    code: derived.sources.length > 0,
    sources: derived.sources.slice(0, 8),
  };
}
