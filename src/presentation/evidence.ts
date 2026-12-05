/**
 * What a connector's source references say of it, for a step that tells it.
 *
 * A reference is something an author, an agent or a reader of a connected source put on the
 * connector: a place in source text, and whether the relationship was read there or worked out
 * from it (`SourceEvidence.basis`). Both are about source as written. Neither says the place is
 * still there, that anything ran, or that the relationship was verified, and the words here say
 * no more than the reference does: the same two the connector's own list uses.
 *
 * A step that tells such a connector says so, once in its words and once as a small mark on the
 * line, so a designed flow shown working is not taken for more than the drawing knows. What is
 * only proposed is said to be proposed by the same means.
 */
import type { DraftEdge } from '../document/types';

/** How a connector that cites source says it is known: read there, or only worked out from it. */
export type Cited = 'read' | 'inferred';

/** What `edge`'s references say, or `null` when it cites none. One read reference is enough to say read. */
export function citedOf(edge: Pick<DraftEdge, 'evidence'> | undefined): Cited | null {
  const evidence = edge?.evidence;
  if (!evidence || evidence.length === 0) return null;
  return evidence.some((entry) => entry.basis === 'observed') ? 'read' : 'inferred';
}

/** The words for it: the ones a connector's own list of references uses. */
export function citedWords(cited: Cited): string {
  return cited === 'read' ? 'read in source' : 'inferred from source';
}
