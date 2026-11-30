/**
 * The payload of a transfer: one stored (uncompressed) ZIP, the same writer and reader a backup
 * uses, so nothing is ever inflated and the archive can never unpack to more than it is.
 *
 *   transfer.json             which file is which item's diagram, history and style
 *   diagrams/<n>.draftcanvas  a diagram as Preview holds it
 *   history/<n>.bundle        its history, as Settings → History exports one
 *   styles/<n>.draftstyle     a style, as Appearance exports one
 *
 * The reader refuses the whole payload only when it cannot be trusted at all (not a ZIP, past the
 * caps, no readable index). One entry that cannot be read fails only the item that names it.
 */
import { unzipFilesLeniently, zipFiles } from '../../export/zip';
import { MAX_ITEMS, MAX_STYLES, TRANSFER_MAX_BYTES } from './protocol';

const INDEX = 'transfer.json';
const MAX_ENTRIES = 1 + 2 * MAX_ITEMS + MAX_STYLES;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export interface OutgoingItem {
  ref: string;
  diagram: string;
  history?: Uint8Array;
}

export interface OutgoingStyle {
  key: string;
  text: string;
}

export function buildPayload(items: OutgoingItem[], styles: OutgoingStyle[]): Uint8Array {
  const entries: { name: string; data: Uint8Array }[] = [];
  const index = {
    items: items.map((item, n) => {
      entries.push({ name: `diagrams/${n}.draftcanvas`, data: encoder.encode(item.diagram) });
      if (item.history) entries.push({ name: `history/${n}.bundle`, data: item.history });
      return { ref: item.ref, diagram: `diagrams/${n}.draftcanvas`, ...(item.history ? { history: `history/${n}.bundle` } : {}) };
    }),
    styles: styles.map((style, n) => {
      entries.push({ name: `styles/${n}.draftstyle`, data: encoder.encode(style.text) });
      return { key: style.key, file: `styles/${n}.draftstyle` };
    }),
  };
  return zipFiles([{ name: INDEX, data: encoder.encode(JSON.stringify(index)) }, ...entries]);
}

export interface IncomingItem {
  ref: string;
  /** The diagram's text, or why it could not be read. */
  diagram: string | { error: string };
  history?: Uint8Array | { error: string };
}

export interface IncomingStyle {
  key: string;
  text: string | { error: string };
}

const DIAGRAM = /^diagrams\/\d{1,4}\.draftcanvas$/;
const HISTORY = /^history\/\d{1,4}\.bundle$/;
const STYLE = /^styles\/\d{1,4}\.draftstyle$/;

/** Reads a payload; throws when the archive as a whole cannot be trusted. */
export function readPayload(bytes: Uint8Array): { items: IncomingItem[]; styles: IncomingStyle[] } {
  if (bytes.byteLength === 0 || bytes.byteLength > TRANSFER_MAX_BYTES) throw new Error('What arrived is larger than a transfer may be.');
  const { entries, unreadable } = unzipFilesLeniently(bytes);
  if (entries.length + unreadable.length > MAX_ENTRIES) throw new Error('What arrived holds more files than a transfer may.');
  const files = new Map(entries.map((entry) => [entry.name, entry.data]));
  const unreadableNames = new Set(unreadable);
  let index: unknown;
  try {
    index = JSON.parse(decoder.decode(files.get(INDEX) ?? new Uint8Array()));
  } catch {
    throw new Error('What arrived has no readable index.');
  }
  const record = index as { items?: unknown; styles?: unknown };
  if (!Array.isArray(record?.items) || !Array.isArray(record?.styles) || record.items.length > MAX_ITEMS || record.styles.length > MAX_STYLES) {
    throw new Error('What arrived has no readable index.');
  }

  const text = (name: unknown, pattern: RegExp): string | { error: string } => {
    if (typeof name !== 'string' || !pattern.test(name)) return { error: 'It was not named as a transfer names it.' };
    if (unreadableNames.has(name)) return { error: 'It could not be read.' };
    const data = files.get(name);
    if (!data) return { error: 'It was missing.' };
    try {
      return decoder.decode(data);
    } catch {
      return { error: 'It is not text.' };
    }
  };
  const binary = (name: string): Uint8Array | { error: string } => {
    if (!HISTORY.test(name)) return { error: 'It was not named as a transfer names it.' };
    if (unreadableNames.has(name)) return { error: 'It could not be read.' };
    return files.get(name) ?? { error: 'It was missing.' };
  };

  const seen = new Set<string>();
  const items: IncomingItem[] = [];
  for (const entry of record.items as unknown[]) {
    const item = entry as { ref?: unknown; diagram?: unknown; history?: unknown };
    if (typeof item?.ref !== 'string' || item.ref.length === 0 || item.ref.length > 128 || seen.has(item.ref)) throw new Error('What arrived has no readable index.');
    seen.add(item.ref);
    items.push({
      ref: item.ref,
      diagram: text(item.diagram, DIAGRAM),
      ...(typeof item.history === 'string' ? { history: binary(item.history) } : {}),
    });
  }
  const styles: IncomingStyle[] = (record.styles as unknown[]).map((entry) => {
    const style = entry as { key?: unknown; file?: unknown };
    if (typeof style?.key !== 'string' || !/^[0-9a-f]{64}$/.test(style.key)) throw new Error('What arrived has no readable index.');
    return { key: style.key, text: text(style.file, STYLE) };
  });
  return { items, styles };
}
