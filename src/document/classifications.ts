/**
 * What a shape or a Boundary is declared to be, in the person's own words: a security zone, a compliance
 * scope, how sensitive its data is, how much the business depends on it (`DraftNode.classifications`).
 *
 * Each is a **dimension** ("Security zone") and one **value** in it ("CDE"). Both are names and nothing more:
 * there is no table of them in the file, so there is none to set up first, none to keep in step, and nothing
 * left behind by a paste, a merge or a delete. A dimension exists while something is classified in it.
 *
 * It says nothing about containment, and containment says nothing about it: a service in a Boundary declared
 * "CDE" is not declared anything itself. It is never worked out from a name, a technology, a network or a
 * neighbour, no value means anything to this app ("NCDE" is not "out of scope"), and what has none has none.
 *
 * Pure, and free of the DOM: it runs in validation, in the agent worker and in a collaboration session's
 * sanitizer alike. What a whole file declares, and what is drawn of it, is `src/classifications/`.
 */
import { isArchitecture } from './architectureShapes';
import { LIMITS } from './limits';
import { oneLine } from './partContext';
import type { Classifications, DraftNode } from './types';

/** What can be declared to be something: a part of the architecture, and a Boundary. Never a note about one. */
export function canClassify(node: Pick<DraftNode, 'type'>): boolean {
  return isArchitecture(node) || node.type === 'group';
}

/** A dimension's or a value's name as it is kept: one line, or `undefined` for nothing. */
export function cleanClassName(raw: unknown): string | undefined {
  return typeof raw === 'string' ? oneLine(raw, LIMITS.maxClassificationLength) || undefined : undefined;
}

/** Whether two names are one name: "cde" typed today is the "CDE" of yesterday. */
export function sameClassName(a: string, b: string): boolean {
  return a === b || a.toLocaleLowerCase() === b.toLocaleLowerCase();
}

/** The value `node` has in `dimension`, spelled as it is there. Asked by name, so only of what is its own. */
export function classIn(node: Pick<DraftNode, 'classifications'>, dimension: string): string | undefined {
  const all = node.classifications;
  return all && Object.hasOwn(all, dimension) ? all[dimension] : undefined;
}

/** By name, so one declaration is written one way whatever order it was made in. */
function sorted(entries: Iterable<readonly [string, string]>): Classifications | undefined {
  const list = [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return list.length > 0 ? Object.fromEntries(list) : undefined;
}

/**
 * What anything says an element is classified as, made safe to keep: names of one line, one value in a
 * dimension, at most `LIMITS.maxClassifications`. `undefined` for none, so an empty record is never written.
 */
export function cleanClassifications(raw: unknown): Classifications | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const kept = new Map<string, string>();
  const seen = new Set<string>();
  for (const [key, given] of Object.entries(raw as Record<string, unknown>).slice(0, LIMITS.maxClassifications * 4)) {
    if (kept.size >= LIMITS.maxClassifications) break;
    const dimension = cleanClassName(key);
    const value = cleanClassName(given);
    if (!dimension || !value || seen.has(dimension.toLocaleLowerCase())) continue;
    seen.add(dimension.toLocaleLowerCase());
    kept.set(dimension, value);
  }
  return sorted(kept);
}

export function sameClassifications(a: Classifications | undefined, b: Classifications | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every((name) => Object.hasOwn(b, name) && a[name] === b[name]);
}

/**
 * `node` declared `value` in `dimension`, or nothing in it for `undefined`. The node itself when it already
 * says so, when it is nothing that can be classified, or when it has as many as an element holds.
 */
export function withClass<T extends DraftNode>(node: T, dimension: string, value: string | undefined): T {
  if (!canClassify(node) || classIn(node, dimension) === value) return node;
  const rest = Object.entries(node.classifications ?? {}).filter(([name]) => !sameClassName(name, dimension));
  if (value !== undefined && rest.length >= LIMITS.maxClassifications) return node;
  const classifications = sorted(value === undefined ? rest : [...rest, [dimension, value]]);
  const { classifications: _was, ...bare } = node;
  return (classifications ? { ...bare, classifications } : bare) as T;
}

/** The elements of `doc` named by `ids`, declared `value` in `dimension`; `undefined` takes what they are away. */
export function classify<T extends { nodes: DraftNode[] }>(doc: T, ids: Iterable<string>, dimension: string, value: string | undefined): T {
  const chosen = new Set(ids);
  let changed = false;
  const nodes = doc.nodes.map((node) => {
    const next = chosen.has(node.id) ? withClass(node, dimension, value) : node;
    if (next !== node) changed = true;
    return next;
  });
  return changed ? { ...doc, nodes } : doc;
}
