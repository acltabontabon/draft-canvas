/**
 * The sources a diagram is connected to, as the file holds them: an id and a name each, and nothing
 * else (`DocumentSource`).
 *
 * Everything that says where a source is or what was read from it lives beside the device, never
 * here, so a diagram that is shared, exported or committed never carries a path, a remote or a
 * revision of somebody's machine. What the file does carry of a source is the references its shapes
 * and connectors cite (`SourceEvidence`), and `withoutSourceReferences` is the one way to take a
 * copy that carries neither.
 *
 * A source's id means something only inside the diagram that lists it. A diagram that is duplicated,
 * exported and imported, or opened from a link that carried its references, holds the same ids as
 * the one it came from, and is a different diagram. So whoever stores what a connection grants
 * (where the source is, what may be read from it, what was found) must key it by the diagram's id
 * and the source's id together, never by the source's id alone: a copy lists the same names, and
 * inherits no connection.
 */

import { isRecord } from '../lib/isRecord';
import { count } from '../lib/plural';
import { confirmedHolds, withoutJoin } from './evidence';
import { parseLeftOut } from './intent';
import { LIMITS } from './limits';
import { CONTROL_CHARS } from './sanitize';
import type { DocumentSource, DraftDocument, DraftEdge, DraftNode, SourceEvidence } from './types';

/** What a new source's id starts with (`createId`). */
export const SOURCE_ID_PREFIX = 'src';

/** What a source is called when its name is nothing. */
export const DEFAULT_SOURCE_NAME = 'Source';

/** An id as the rest of the file reads one: bounded, nothing around it, nothing hidden in it. */
function sourceId(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > LIMITS.maxIdLength || value.trim() !== value) return null;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return null;
  }
  return value;
}

/** One line, bounded, as typed otherwise. */
export function cleanSourceName(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_SOURCE_NAME;
  // A name is shown wherever the source is: in a list, in a terminal, beside a reference. So it
  // holds nothing a reader does not see: no control character of either range, no mark that turns
  // the direction of the text, no zero-width or other ignorable code point.
  const line = value
    .slice(0, LIMITS.maxSourceNameLength * 8)
    .replace(CONTROL_CHARS, '')
    .replace(/\s+/g, ' ')
    .replace(/[\p{C}\p{Default_Ignorable_Code_Point}]/gu, '')
    .trim();
  const cut = [...line].slice(0, LIMITS.maxSourceNameLength).join('').trimEnd();
  return cut || DEFAULT_SOURCE_NAME;
}

const byId = (a: DocumentSource, b: DocumentSource): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * `raw` as a file's list of sources: each entry rebuilt from its id and name alone, so a path, a
 * remote or anything else written beside them never survives a load. An entry without a readable id
 * is dropped, as is a second one with an id already listed: two entries are two sources, and one id
 * cannot say which. In id order, the one order the list is kept in, so the same sources are the
 * same bytes whoever added them when.
 */
export function normalizeSources(raw: unknown): { sources?: DocumentSource[]; repairs: string[] } {
  if (raw === undefined) return { repairs: [] };
  if (!Array.isArray(raw)) return { repairs: ['Left out a list of connected sources that couldn’t be read.'] };
  const repairs: string[] = [];
  const seen = new Set<string>();
  const sources: DocumentSource[] = [];
  let dropped = 0;
  // Bounded before it is read: a hostile list is not walked to its end.
  for (const candidate of raw.slice(0, LIMITS.maxSources * 4)) {
    const id = isRecord(candidate) ? sourceId(candidate.id) : null;
    if (!id || seen.has(id) || sources.length >= LIMITS.maxSources) {
      dropped += 1;
      continue;
    }
    seen.add(id);
    const leftOut = parseLeftOut((candidate as Record<string, unknown>).leftOut);
    sources.push({ id, name: cleanSourceName((candidate as Record<string, unknown>).name), ...(leftOut ? { leftOut } : {}) });
  }
  dropped += Math.max(0, raw.length - LIMITS.maxSources * 4);
  if (dropped > 0) repairs.push(`Left out ${count(dropped, 'connected source')} (unreadable, listed twice or past the limit).`);
  sources.sort(byId);
  return sources.length > 0 ? { sources, repairs } : { repairs };
}

/** A list of sources as it is written: `id`, `name`, then `leftOut` where there is one, in id order. `undefined` for none. */
export function canonicalSources(sources: readonly DocumentSource[] | undefined): DocumentSource[] | undefined {
  if (!sources || sources.length === 0) return undefined;
  return sources.map(({ id, name, leftOut }) => ({ id, name, ...(leftOut && leftOut.length > 0 ? { leftOut: [...leftOut] } : {}) })).sort(byId);
}

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean =>
  (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((entry, index) => entry === b![index]);

/** `file` listing exactly `sources` (checked as a load checks them), or none. The same file when that is what it lists. */
export function withSources(file: DraftDocument, sources: readonly DocumentSource[] | undefined): DraftDocument {
  const next = normalizeSources(sources ?? []).sources;
  const now = file.sources;
  if (!next) {
    if (now === undefined) return file;
    const { sources: _sources, ...rest } = file;
    return heldJoins(rest);
  }
  if (now && now.length === next.length && now.every((entry, index) => entry.id === next[index]!.id && entry.name === next[index]!.name && sameList(entry.leftOut, next[index]!.leftOut))) return file;
  // A source taken off the list takes with it every join that needed it.
  return heldJoins({ ...file, sources: next });
}

/**
 * An element as a copy without source references carries it: no `evidence`, and no `confirmed`,
 * which is a person's join of two of those references and means nothing without them. The same
 * object when it cites nothing.
 */
export function withoutEvidence<T extends { evidence?: unknown; confirmed?: unknown }>(element: T): T {
  if (element.evidence === undefined && element.confirmed === undefined) return element;
  const { evidence: _evidence, confirmed: _confirmed, ...rest } = element;
  return rest as T;
}

function nodesWithout(nodes: DraftNode[]): DraftNode[] {
  let out: DraftNode[] | undefined;
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]!;
    let next = withoutEvidence(node);
    if (node.inside) {
      const inner = nodesWithout(node.inside.nodes);
      const edges = edgesWithout(node.inside.edges);
      if (inner !== node.inside.nodes || edges !== node.inside.edges) next = { ...next, inside: { ...node.inside, nodes: inner, edges } };
    }
    if (next !== node) (out ??= nodes.slice())[index] = next;
  }
  return out ?? nodes;
}

function edgesWithout(edges: DraftEdge[]): DraftEdge[] {
  let out: DraftEdge[] | undefined;
  for (let index = 0; index < edges.length; index += 1) {
    const next = withoutEvidence(edges[index]!);
    if (next !== edges[index]) (out ??= edges.slice())[index] = next;
  }
  return out ?? edges;
}

/**
 * `file` with every connector's `confirmed` held to what it rests on: references from at least two
 * different sources the file lists. One whose references name fewer (a source taken off the list,
 * ids the file never listed) is not a join any more, and loses the mark. The same file when nothing
 * changes.
 */
export function heldJoins(file: DraftDocument): DraftDocument {
  const known = new Set((file.sources ?? []).map((source) => source.id));
  const holds = (edge: DraftEdge): boolean => confirmedHolds(edge.evidence?.filter((entry) => entry.source !== undefined && known.has(entry.source)));
  const edgesHeld = (edges: DraftEdge[]): DraftEdge[] => {
    let out: DraftEdge[] | undefined;
    edges.forEach((edge, index) => {
      if (edge.confirmed && !holds(edge)) (out ??= edges.slice())[index] = withoutJoin(edge);
    });
    return out ?? edges;
  };
  const nodesHeld = (nodes: DraftNode[]): DraftNode[] => {
    let out: DraftNode[] | undefined;
    nodes.forEach((node, index) => {
      if (!node.inside) return;
      const inner = nodesHeld(node.inside.nodes);
      const edges = edgesHeld(node.inside.edges);
      if (inner !== node.inside.nodes || edges !== node.inside.edges) (out ??= nodes.slice())[index] = { ...node, inside: { ...node.inside, nodes: inner, edges } };
    });
    return out ?? nodes;
  };
  const nodes = nodesHeld(file.nodes);
  const edges = edgesHeld(file.edges);
  return nodes === file.nodes && edges === file.edges ? file : { ...file, nodes, edges };
}

/** One answer per file object: a session asks again for every person who joins. */
const projected = new WeakMap<DraftDocument, DraftDocument>();

/**
 * A copy of `file` that carries no source reference: no `evidence` on any shape or connector, in
 * any room, and no list of sources. What leaves the device unless the person chose to send the
 * references too (a live session, a share link, a copy exported without them). The file handed in
 * is never changed, and is handed back as it is when it cites nothing.
 */
export function withoutSourceReferences(file: DraftDocument): DraftDocument {
  const known = projected.get(file);
  if (known) return known;
  const nodes = nodesWithout(file.nodes);
  const edges = edgesWithout(file.edges);
  let next = file;
  if (nodes !== file.nodes || edges !== file.edges || file.sources !== undefined) {
    const { sources: _sources, ...rest } = file;
    next = { ...rest, nodes, edges };
  }
  projected.set(file, next);
  return next;
}

/** Whether anything in `file` cites a source or lists one: whether sharing its references is a question at all. */
export function hasSourceReferences(file: DraftDocument): boolean {
  return withoutSourceReferences(file) !== file;
}

/** `entries` with `source` taken off every one that names a source not in `known`. The same list when none does. */
function citingOnly(entries: SourceEvidence[] | undefined, known: ReadonlySet<string>): SourceEvidence[] | undefined {
  if (!entries?.some((entry) => entry.source !== undefined && !known.has(entry.source))) return entries;
  return entries.map((entry) => {
    if (entry.source === undefined || known.has(entry.source)) return entry;
    const { source: _source, ...rest } = entry;
    return rest;
  });
}

function nodesCitingOnly(nodes: DraftNode[], known: ReadonlySet<string>): DraftNode[] {
  let out: DraftNode[] | undefined;
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]!;
    let next = node;
    const evidence = citingOnly(node.evidence, known);
    if (evidence !== node.evidence) next = { ...next, evidence: evidence! };
    if (node.inside) {
      const inner = nodesCitingOnly(node.inside.nodes, known);
      const edges = edgesCitingOnly(node.inside.edges, known);
      if (inner !== node.inside.nodes || edges !== node.inside.edges) next = { ...next, inside: { ...node.inside, nodes: inner, edges } };
    }
    if (next !== node) (out ??= nodes.slice())[index] = next;
  }
  return out ?? nodes;
}

function edgesCitingOnly(edges: DraftEdge[], known: ReadonlySet<string>): DraftEdge[] {
  let out: DraftEdge[] | undefined;
  for (let index = 0; index < edges.length; index += 1) {
    const evidence = citingOnly(edges[index]!.evidence, known);
    if (evidence === edges[index]!.evidence) continue;
    const { confirmed, ...edge } = edges[index]!;
    // What a person joined is kept only while the two sources it joined are this diagram's too.
    (out ??= edges.slice())[index] = { ...edge, evidence: evidence!, ...(confirmed && confirmedHolds(evidence) ? { confirmed } : {}) };
  }
  return out ?? edges;
}

/**
 * Shapes and connectors arriving in a diagram from somewhere else (a paste), citing only the
 * sources that diagram is connected to. A reference keeps where in the code it points; what it
 * loses is the id of a source this diagram has no connection to, which here would name nothing, or
 * worse, be taken for one of this diagram's own. A diagram's list of sources never travels with a
 * fragment at all.
 */
export function citingKnownSources<T extends { nodes: DraftNode[]; edges: DraftEdge[] }>(fragment: T, sources: readonly DocumentSource[] | undefined): T {
  const known = new Set((sources ?? []).map((source) => source.id));
  const nodes = nodesCitingOnly(fragment.nodes, known);
  const edges = edgesCitingOnly(fragment.edges, known);
  return nodes === fragment.nodes && edges === fragment.edges ? fragment : { ...fragment, nodes, edges };
}
