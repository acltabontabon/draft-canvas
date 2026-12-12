/**
 * Intent Continuation — architecture autocomplete: the deterministic next moves Draft Canvas is
 * willing to offer for what the user has already drawn. Not a recommender, not AI. The pieces:
 *
 * - `context.ts` — one node's neighborhood (plus the connectors leaving its neighbors).
 * - `rules.ts` / `families.ts` — authored candidates: one node, or a short chain (`defineChain`).
 * - `role.ts` — what an anchor is evidently doing, from what points at it; reorders its own
 *   alternatives without ever adding or removing one.
 * - `existing.ts` — candidates that connect to a suitable node already drawn nearby.
 * - `compensation.ts` — a saga coordinator's `compensates` connector to a step it can't unwind yet.
 * - `ambiguity.ts` — where no guess is made on purpose, and why; what `]` explains instead of
 *   going quiet. Never changes a candidate.
 * - `engine.ts` — generate → matrix validity → suppression → derived confidence → `rank.ts`.
 *   The capability matrix, never a rule, decides what is technically allowed.
 * - `composition.ts` — how the drawing around an anchor reads: which way its flow runs, the row or
 *   column its branches stand in, the Data Store kind its view already uses, a Queue still waiting
 *   for a worker. Readings only; nothing here moves a shape.
 * - `materialize.ts` (+ `naming.ts`) — one candidate as real, positioned elements, so the preview
 *   and the accepted result are the same objects.
 * - `preview.ts` — what a preview would add, as one comparable string, and the check at accept time
 *   that it still would.
 *
 * Silence is the default outcome: only high confidence shows unprompted; the rest waits to be
 * asked for. This module never learns what a ghost is, or how alternatives are cycled — see
 * `canvas/`. Layering matches the rest of the app: `document/`, `edges/routing`, `edges/clearance`,
 * `render/text` and the outage walk's reading of a connector (`traffic/classify`) only, nothing from
 * `store/` or `canvas/`. See `docs/reference/architecture.md`.
 */

export { AMBIGUOUS, ambiguityFor, ambiguityOf } from './ambiguity';
export { ANCHOR_TYPES, neighborhoodOf } from './context';
export { continuationSets, continuationsFor } from './engine';
export { dismissalKey } from './dismissal';
export { gapForCaption, horizontalAnchorsFor, materialize } from './materialize';
export { previewSignature, revalidateOffer, type Revalidation } from './preview';
export { RULES } from './rules';
export type {
  Continuation,
  ContinuationRule,
  ContinuationTrigger,
  DismissalKey,
  FragmentNodeSpec,
  MaterializedContinuation,
} from './types';
