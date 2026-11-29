/**
 * What a person said a drawing means, against what its connected source reads as. The file holds
 * this and nothing else of Living Architecture: what is known (readings, baselines, what was put
 * off for later) is the device's.
 *
 * - `kept` on a shape or a connector: aspects the person keeps as drawn. Each aspect silences only
 *   the proposals about itself. `name` keeps a label the source would rename and nothing more: a
 *   new relationship, a technology the source now reads differently, or the thing no longer being
 *   found are still offered. `presence` keeps the drawing when the source no longer has it.
 * - `leftOut` on a source's entry: facts of that source that do not belong on this diagram. A fact
 *   inside one is left out with it.
 *
 * Neither ever changes what is read, compared or checked, only what is offered as a change. Both
 * are the owner's: a collaborator's word on them is not read (`collab/sanitize.ts`), and an agent's
 * input cannot set or clear them (`agent/input.ts`).
 */

import type { DraftEdge, DraftNode, EdgeKept, NodeKept } from './types';

export type { EdgeKept, NodeKept };
export type KeptAspect = NodeKept | EdgeKept;

/** What a shape can be kept as drawn in, in the one order they are written. */
export const NODE_KEPT = ['kind', 'name', 'presence', 'technology'] as const satisfies readonly NodeKept[];
/** What a connector can be kept as drawn in. */
export const EDGE_KEPT = ['meaning', 'presence'] as const satisfies readonly EdgeKept[];

/** Facts one source's entry may leave out of a diagram. */
export const MAX_LEFT_OUT = 500;
/** A fact's id as discovery makes one (`discovery/contract.ts`'s `factId`). */
export const FACT_ID = /^[fl]_[0-9a-f]{16}$/;

/**
 * `raw` as a list of aspects one kind of element can be kept in: only names of the vocabulary, each
 * once, in its order. `undefined` for none, so an element kept in nothing carries no field.
 */
export function parseKept(raw: unknown, kind: 'node'): NodeKept[] | undefined;
export function parseKept(raw: unknown, kind: 'edge'): EdgeKept[] | undefined;
export function parseKept(raw: unknown, kind: 'node' | 'edge'): KeptAspect[] | undefined;
export function parseKept(raw: unknown, kind: 'node' | 'edge'): KeptAspect[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const vocabulary: readonly string[] = kind === 'node' ? NODE_KEPT : EDGE_KEPT;
  const named = new Set(raw.slice(0, vocabulary.length * 4).filter((entry): entry is string => typeof entry === 'string'));
  const out = vocabulary.filter((aspect) => named.has(aspect)) as KeptAspect[];
  return out.length > 0 ? out : undefined;
}

/** `raw` as a source's list of facts left out: fact ids only, each once, sorted, bounded. `undefined` for none. */
export function parseLeftOut(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const ids = new Set<string>();
  for (const entry of raw.slice(0, MAX_LEFT_OUT * 4)) {
    if (typeof entry === 'string' && FACT_ID.test(entry)) ids.add(entry);
    if (ids.size >= MAX_LEFT_OUT) break;
  }
  return ids.size > 0 ? [...ids].sort() : undefined;
}

/** Whether a shape or a connector is kept as drawn in `aspect`. */
export function isKept(element: Pick<DraftNode, 'kept'> | Pick<DraftEdge, 'kept'>, aspect: KeptAspect): boolean {
  return (element.kept as readonly string[] | undefined)?.includes(aspect) === true;
}

/** `element` kept in `aspect` too, or no longer: the same object when that is already so. */
export function withAspect<T extends { kept?: readonly KeptAspect[] }>(element: T, kind: 'node' | 'edge', aspect: KeptAspect, on: boolean): T {
  const now = (element.kept ?? []) as readonly KeptAspect[];
  if (now.includes(aspect) === on) return element;
  const next = parseKept(on ? [...now, aspect] : now.filter((held) => held !== aspect), kind);
  if (next === undefined) {
    const { kept: _kept, ...rest } = element;
    return rest as T;
  }
  return { ...element, kept: next };
}
