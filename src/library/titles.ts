/**
 * What to call a diagram that nobody named (#283). Deterministic: the same drawing gives the same
 * name on every machine, in every run. A name someone wrote always wins; a name worked out here is
 * only ever shown as one ("named from its drawing") or offered, and is never written into a file.
 *
 * In order: a title the drawing itself states (a Text shape with the title or heading role, or one
 * whose first line is a `# heading`); the name of its one flow; the names of the two parts most
 * connected at the top of the diagram; otherwise nothing, and the caller says "Untitled draft" and
 * when it was made.
 */

import type { DraftDocument, DraftNode } from '../document/types';
import { C4_TEXT_TYPES } from '../document/types';
import { sha256Hex } from '../lib/sha256';
import { compareText } from './tokens';

/** At most this long: a name, not a sentence. */
export const SUGGESTION_MAX = 80;

const DEFAULT_NAMES = /^(untitled( diagram| canvas| draft)?|quick draft|new diagram)( copy)?( \d+)?$/i;

/** Whether a name is one the app gave, not one someone chose: nothing to keep over a better one. */
export function isDefaultTitle(name: string): boolean {
  return DEFAULT_NAMES.test(name.trim());
}

const ARCHITECTURE = new Set<string>(C4_TEXT_TYPES);

/** One line, plain, bounded. */
function plainLine(text: string): string {
  const line = text
    .split('\n')
    .map((part) => part.trim())
    .find((part) => part.length > 0) ?? '';
  return line
    .replace(/^#{1,6}\s+/, '')
    .replace(/[*_`~]/g, '')
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, SUGGESTION_MAX);
}

/** A title the drawing states: the first such Text shape at the top, top to bottom, left to right. */
function statedTitle(nodes: readonly DraftNode[]): string | undefined {
  const stated = nodes
    .filter((node) => node.type === 'text' && node.text && (node.textRole === 'title' || node.textRole === 'heading' || /^\s*#{1,2}\s+\S/.test(node.text)))
    .sort((a, b) => a.y - b.y || a.x - b.x || compareText(a.id, b.id));
  for (const node of stated) {
    const line = plainLine(node.text!);
    if (line) return line;
  }
  return undefined;
}

/** The two named parts at the top with the most connectors, in reading order. */
function namedParts(file: DraftDocument): string | undefined {
  const degree = new Map<string, number>();
  for (const edge of file.edges) {
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
  }
  const parts = file.nodes
    .filter((node) => ARCHITECTURE.has(node.type) && node.text && plainLine(node.text))
    .sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || a.y - b.y || a.x - b.x || compareText(a.id, b.id));
  const names: string[] = [];
  for (const node of parts) {
    const name = plainLine(node.text!);
    if (!names.includes(name)) names.push(name);
    if (names.length === 2) break;
  }
  if (names.length === 0) return undefined;
  return names.join(' / ').slice(0, SUGGESTION_MAX);
}

/** A name for a diagram from what it draws at its top, or `undefined` when it draws nothing nameable. */
export function suggestTitle(file: DraftDocument): string | undefined {
  const stated = statedTitle(file.nodes);
  if (stated) return stated;
  const flows = file.flows.filter((flow) => flow.title && plainLine(flow.title));
  if (flows.length === 1) return plainLine(flows[0]!.title!);
  return namedParts(file);
}

/**
 * The name a library entry was given: its own, or the one kept for it here (**Use this name**) while
 * its own is still the app's. A name written on the diagram since stands: kept over it, the old one
 * made renaming look as if it had done nothing.
 */
export function givenName(entry: { name: string; meta: { manualTitle?: string } }): string {
  return isDefaultTitle(entry.name) ? entry.meta.manualTitle ?? entry.name : entry.name;
}

export type TitleKind = 'authored' | 'derived' | 'fallback';

/** How a library entry is called, and whether someone chose that name. */
export function displayTitle(
  entry: { name: string; meta: { manualTitle?: string; dismissed?: readonly string[] }; facts?: { suggestion?: string }; createdAt?: number; updatedAt: number },
  day: (ms: number) => string,
): { text: string; kind: TitleKind; suggestion?: string } {
  if (entry.meta.manualTitle || !isDefaultTitle(entry.name)) return { text: givenName(entry), kind: 'authored' };
  const suggestion = entry.facts?.suggestion;
  if (suggestion && !isTitleDismissed(entry.meta.dismissed, suggestion)) return { text: suggestion, kind: 'derived', suggestion };
  return { text: `Untitled draft · ${day(entry.createdAt ?? entry.updatedAt)}`, kind: 'fallback' };
}

/**
 * The key a dismissed name is kept under (`UserMeta.dismissed`): a digest of the name, never the
 * name itself. The desktop shell takes only short keys of `[A-Za-z0-9_.:-]` (`is_key` in
 * `library/store.rs`), and a name has spaces, punctuation and any script.
 */
export const titleKey = (suggestion: string) => `title:${sha256Hex(suggestion).slice(0, 32)}`;

/** The key a browser kept before keys were digests: still honoured where it was stored. */
const legacyTitleKey = (suggestion: string) => `title:${suggestion}`.slice(0, 120);

/** Whether this name was dismissed, under either form of key. Hashes only when something was dismissed. */
export function isTitleDismissed(dismissed: readonly string[] | undefined, suggestion: string): boolean {
  if (!dismissed || dismissed.length === 0) return false;
  return dismissed.includes(titleKey(suggestion)) || dismissed.includes(legacyTitleKey(suggestion));
}
