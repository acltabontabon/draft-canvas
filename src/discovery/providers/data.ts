/**
 * A YAML or JSON document read as data: parsed once, bounded, with nothing printed and nothing
 * thrown. The one way a provider here parses such a file: the Compose reader (`compose.ts`) and
 * the specification readers (`openapi.ts`, `asyncapi.ts`) all rest on it.
 *
 * The parse is one step that no budget and no Cancel can interrupt, so what is handed to it is
 * bounded first (`MAX_DATA_LENGTH`). Nothing in the document is followed: no alias is expanded
 * here, no tag is resolved, no `$ref` is read, nothing is fetched. A JSON document is a YAML one,
 * so both are read the same way and both say what line a key is on.
 *
 * What comes back is the parser's own tree. The walks below over it move forward and visit each
 * node once; whoever walks it counts its steps and charges them (`ProviderContext.charge`).
 */

import { LineCounter, isAlias, isMap, isPair, isScalar, isSeq, parseDocument, type Document } from 'yaml';

/**
 * Characters of one file that are parsed. A Compose file is a few thousand, and a specification
 * rarely more than a few hundred thousand; past this a file is left unread and said to be.
 */
export const MAX_DATA_LENGTH = 512 * 1024;

export interface DataDocument {
  /** The parsed document, for a reader that wants it as plain values (`toJS`, with aliases capped). */
  doc: Document;
  /** Its top node: a map for every document these readers read. */
  root: unknown;
  /** The line a node starts on, 1 first; `undefined` for a node with no place in the text. */
  line(node: unknown): number | undefined;
}

/**
 * `text` parsed, or `null` when it is longer than `MAX_DATA_LENGTH`, is not one document, has an
 * error in it, or has the same key twice in one map. A warning from the parser would repeat text
 * from the file (a tag, a key) on a terminal, so none is printed.
 */
export function parseData(text: string): DataDocument | null {
  if (typeof text !== 'string' || text.length > MAX_DATA_LENGTH) return null;
  try {
    const counter = new LineCounter();
    // `error`: nothing is printed, and a second document in the file is still an error. The
    // parser's own check for a key written twice compares every key of a map with every other,
    // which a file of fifty thousand keys turns into minutes; it is made here in one pass.
    const parsed = parseDocument(text, { prettyErrors: false, lineCounter: counter, logLevel: 'error', uniqueKeys: false });
    if (!parsed || parsed.errors.length > 0 || repeatsKey(parsed.contents)) return null;
    return {
      doc: parsed,
      root: parsed.contents,
      line: (node) => {
        const range = (node as { range?: [number, number, number] } | null)?.range;
        return range ? counter.linePos(range[0]).line : undefined;
      },
    };
  } catch {
    return null;
  }
}

/** Whether any map under `root` has the same plain key twice: what the parser refuses when it is left to check. */
function repeatsKey(root: unknown): boolean {
  const pending: unknown[] = [root];
  while (pending.length > 0) {
    const node = pending.pop();
    if (isMap(node)) {
      const seen = new Set<unknown>();
      for (const pair of node.items) {
        const key = isScalar(pair.key) ? pair.key.value : undefined;
        if (key !== undefined) {
          if (seen.has(key)) return true;
          seen.add(key);
        }
        pending.push(pair.key, pair.value);
      }
    } else if (isSeq(node)) {
      for (const item of node.items) pending.push(isPair(item) ? item.value : item);
    }
  }
  return false;
}

/** A key and the node under it, with the key's own node for its line. */
export interface Entry {
  key: string;
  keyNode: unknown;
  value: unknown;
}

/** The entries of a map whose keys are plain strings, in the order written; `[]` for anything else. An alias is not followed. */
export function entriesOf(node: unknown): Entry[] {
  if (!isMap(node)) return [];
  const out: Entry[] = [];
  for (const pair of node.items) {
    if (!isScalar(pair.key) || typeof pair.key.value !== 'string') continue;
    out.push({ key: pair.key.value, keyNode: pair.key, value: pair.value });
  }
  return out;
}

/** The node under `key` in a map, or `undefined`. One pass over the map. */
export function valueAt(node: unknown, key: string): unknown {
  if (!isMap(node)) return undefined;
  for (const pair of node.items) if (isScalar(pair.key) && pair.key.value === key) return pair.value;
  return undefined;
}

/** The items of a sequence; `[]` for anything else. */
export function itemsOf(node: unknown): unknown[] {
  return isSeq(node) ? [...node.items] : [];
}

/** A scalar's text: a string as written, a number as its digits. `undefined` for anything else, an alias included. */
export function textOf(node: unknown): string | undefined {
  if (!isScalar(node)) return undefined;
  if (typeof node.value === 'string') return node.value;
  if (typeof node.value === 'number' && Number.isFinite(node.value)) return String(node.value);
  return undefined;
}

/** Whether a node stands for another one (`*name`): never followed by these readers. */
export const isAliasNode = (node: unknown): boolean => isAlias(node);

export { isMap, isSeq };
