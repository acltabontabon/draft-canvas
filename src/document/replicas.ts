/**
 * A Service's replica count — how many instances of it run. Typed as part of its name
 * ("Fulfilment ×3", "Fulfilment x3") and stored apart from it (`DraftNode.replicas`), so the name
 * stays the name and the count is drawn as a small mark and read by an outage walk.
 */

import { LIMITS } from './limits';
import type { ServiceKind } from './types';

/**
 * Kinds nobody runs a number of: a network, an app on other people's phones, and code whose copies
 * its platform makes as they are needed.
 */
const UNCOUNTED: ReadonlySet<ServiceKind> = new Set<ServiceKind>(['internet', 'mobile-app', 'function']);

/** Whether "how many of these run?" is a question about a Service of this kind. One that already
 *  carries a count is asked still, or there would be no taking it off. */
export function countsInstances(node: { serviceKind?: ServiceKind; replicas?: number }): boolean {
  return (node.replicas ?? 1) > 1 || !UNCOUNTED.has(node.serviceKind ?? 'generic');
}

/** "Fulfilment ×3" → name "Fulfilment", count 3. The × may sit against the name; a plain x must
 *  stand apart from it, so a name like "Redux3" or "Box 2" is left alone. `null` when the name
 *  carries no count. A count of 1 is returned as such: typing ×1 is how a count is taken off. */
export function splitReplicaCount(text: string): { name: string; count: number } | null {
  const match = /^(.*?\S)\s*[×✕]\s*(\d{1,3})\s*$/.exec(text) ?? /^(.*?\S)\s+[xX]\s?(\d{1,3})\s*$/.exec(text);
  if (!match) return null;
  const count = Number(match[2]);
  if (!Number.isInteger(count) || count < 1) return null;
  return { name: match[1]!, count: Math.min(count, LIMITS.maxReplicas) };
}

/** The stored form of a count: absent for one instance. */
export function replicasField(count: number | undefined): number | undefined {
  return count !== undefined && count >= 2 ? Math.min(Math.round(count), LIMITS.maxReplicas) : undefined;
}
