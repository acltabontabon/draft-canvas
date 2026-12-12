/**
 * What the library reads out of one diagram: its title, the words it is found by and where they
 * are drawn, the kinds of things in it, its silhouette, and a fingerprint of what is drawn.
 *
 * One implementation for both hosts. The desktop shell lists files and hands over their bytes; the
 * browser hands over stored rows; both come through `parseDocument`, which migrates an old format
 * in memory and never writes anything back.
 */

import { historyContent } from '../document/content';
import { libraryShapeOf } from '../document/shape';
import type { DraftDocument, DraftNode } from '../document/types';
import { parseDocument } from '../document/validate';
import { ownerAt, walkGraphs, type DepthPath } from '../depth/tree';
import { fold } from './tokens';
import { suggestTitle } from './titles';
import { DERIVED_LIMITS, EXTRACTOR_VERSION, type Derived, type Label } from './types';
import { C4_TEXT_TYPES } from '../document/types';

const PARTS = new Set<string>(C4_TEXT_TYPES);

/** A diagram read for the library, before its fingerprint is worked out (`contentHash`). */
export interface Extracted {
  derived: Omit<Derived, 'contentHash'>;
  /** The canonical text the fingerprint is the SHA-256 of. */
  canonical: string;
}

export type ExtractOutcome = { ok: true; value: Extracted } | { ok: false; reason: 'unreadable' | 'oversize' };

/** Reads a diagram from its file text or a stored row's document. Never throws. */
export function extract(input: unknown): ExtractOutcome {
  let parsed;
  try {
    parsed = parseDocument(input);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  if (!parsed.ok) return { ok: false, reason: /too large/i.test(parsed.error) ? 'oversize' : 'unreadable' };
  return { ok: true, value: extractDocument(parsed.document) };
}

/** Plain words of a label: Markdown marks and runs of space taken out, cut to the cap. */
function plain(text: string): string {
  return text
    .replace(/[#*_`>|~[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, DERIVED_LIMITS.labelChars);
}

const KIND_FIELDS = ['serviceKind', 'databaseKind', 'queueKind', 'actorKind', 'componentKind', 'artifactKind'] as const;

function kindsOf(node: DraftNode, into: Set<string>): void {
  into.add(node.type);
  for (const field of KIND_FIELDS) {
    const kind = node[field];
    if (typeof kind === 'string') into.add(fold(kind));
  }
}

/** Every room's words, names before details, room by room, until the caps. */
function labelsOf(file: DraftDocument): { labels: Label[]; rooms: DepthPath[]; roomNames: string[] } {
  const rooms: DepthPath[] = [];
  const names: Label[] = [];
  const details: Label[] = [];
  walkGraphs(file, (graph, room) => {
    const at = rooms.length;
    rooms.push(room);
    for (const node of graph.nodes) {
      if (node.text) names.push([node.text, node.id, at, 0]);
      if (node.technology) details.push([node.technology, node.id, at, 1]);
      if (node.description) details.push([node.description, node.id, at, 1]);
    }
    for (const flow of graph.flows) if (flow.title) names.push([flow.title, flow.id, at, 0]);
    for (const edge of graph.edges) if (edge.label) details.push([edge.label, edge.id, at, 1]);
  });
  const kept: Label[] = [];
  let bytes = 0;
  for (const [raw, elementId, room, detail] of [...names, ...details]) {
    const text = plain(raw);
    if (!text) continue;
    if (kept.length >= DERIVED_LIMITS.labels || bytes + text.length > DERIVED_LIMITS.labelBytes) break;
    bytes += text.length;
    kept.push([text, elementId, room, detail]);
  }
  // Only the rooms a kept label is in, renumbered in walking order, with the top first.
  const used = [...new Set([0, ...kept.map((label) => label[2])])].sort((a, b) => a - b);
  const renumber = new Map(used.map((room, i) => [room, i]));
  return {
    labels: kept.map(([text, elementId, room, detail]) => [text, elementId, renumber.get(room)!, detail] as const),
    rooms: used.map((room) => rooms[room]!),
    roomNames: used.map((room) => (rooms[room]!.length === 0 ? '' : plain(ownerAt(file, rooms[room]!)?.text ?? ''))),
  };
}

/**
 * JSON with every object's keys in code-point order and `undefined` left out: the same text for
 * the same content whatever order a writer put the keys in.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

export function extractDocument(file: DraftDocument): Extracted {
  const kinds = new Set<string>();
  let nodes = 0;
  let edges = 0;
  let flows = 0;
  let rooms = 0;
  let parts = 0;
  walkGraphs(file, (graph) => {
    rooms += 1;
    nodes += graph.nodes.length;
    for (const node of graph.nodes) if (PARTS.has(node.type)) parts += 1;
    edges += graph.edges.length;
    flows += graph.flows.length;
    for (const node of graph.nodes) kindsOf(node, kinds);
  });
  const suggestion = suggestTitle(file);
  // What is drawn, without what only names or dates the file: copies and re-imports match.
  const { metadata: _metadata, ...drawn } = historyContent(file);
  return {
    derived: {
      v: EXTRACTOR_VERSION,
      title: file.metadata.title,
      documentId: file.metadata.id,
      ...labelsOf(file),
      kinds: [...kinds].sort().slice(0, DERIVED_LIMITS.kinds),
      counts: { nodes, edges, flows, rooms },
      shape: libraryShapeOf(file.nodes, file.edges),
      sources: (file.sources ?? []).map((source) => source.name).slice(0, DERIVED_LIMITS.sources),
      parts,
      ...(suggestion ? { suggestion } : {}),
    },
    canonical: canonicalJson(drawn),
  };
}
