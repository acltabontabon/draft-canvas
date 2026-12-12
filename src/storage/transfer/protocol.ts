/**
 * Bring to Stable: the messages between Draft Canvas Preview and Stable, tab to tab.
 *
 * Preview (`preview.draftcanvas.dev`) opens Stable (`app.draftcanvas.dev#from-preview`) from the
 * person's click, keeping the opener so the two tabs can talk. Then, each message to the other's
 * exact origin and checked against it and the window it came from:
 *
 *   ready    Stable → Preview  a nonce for this transfer, and the document formats Stable reads
 *   offer    Preview → Stable  what the person chose: per diagram its id, title, format and keys
 *   plan     Stable → Preview  what the person confirmed in Stable (or that they cancelled)
 *   payload  Preview → Stable  the chosen diagrams, histories and styles, as one stored ZIP
 *   ack      Stable → Preview  per diagram and style what happened, sent only after it is stored
 *
 * Not the old-address handoff (`../handoff.ts`): another message type and another address hash, so
 * a Stable build that predates this never answers, and Preview reports that Stable cannot take its
 * diagrams yet. Nothing touches a network or the collaboration relay.
 *
 * Every parser is strict: the right version, no keys beyond the step's own, every field of its type
 * and within its bound, so a message is either exactly one of these or ignored.
 */

export const TRANSFER_TYPE = 'draft-canvas:transfer';
export const TRANSFER_VERSION = 1;
export const TRANSFER_HASH = '#from-preview';

/** Far above any real Library. The sender refuses to post more; the receiver refuses to read more. */
export const TRANSFER_MAX_BYTES = 200 * 1024 * 1024;
export const MAX_ITEMS = 2000;
export const MAX_STYLES = 200;
const MAX_TITLE = 200;
const MAX_NAME = 100;
const MAX_ID = 128;
const MAX_REASON = 200;

const HEX64 = /^[0-9a-f]{64}$/;
const NONCE = /^[0-9a-f]{32}$/;
const VERSION_TEXT = /^[0-9A-Za-z.+-]{1,32}$/;

interface Envelope<Step extends string> {
  type: typeof TRANSFER_TYPE;
  version: typeof TRANSFER_VERSION;
  step: Step;
}

export interface Formats {
  min: number;
  max: number;
}

export interface TransferReady extends Envelope<'ready'> {
  nonce: string;
  /** The document formats this Stable reads: what it can take is decided by these, never by a version name. */
  formats: Formats;
  /** Stable's version, for wording only. */
  app: string;
}

export interface OfferItem {
  /** The sender's handle for this diagram in this transfer. */
  ref: string;
  id: string;
  title: string;
  format: number;
  /** `sha256(origin, id, content)`: this diagram as it is in Preview, for receipts. */
  docKey: string;
  /** `sha256(content)`: whether Stable already holds the same diagram under the same id. */
  contentHash: string;
  bytes: number;
  /** Present when the diagram has a history in Preview. */
  history?: { key: string; revisions: number; bytes: number };
}

export interface OfferStyle {
  key: string;
  name: string;
  bytes: number;
}

export interface TransferOffer extends Envelope<'offer'> {
  nonce: string;
  items: OfferItem[];
  styles: OfferStyle[];
}

export interface TransferPlan extends Envelope<'plan'> {
  nonce: string;
  /** Refs of the diagrams to send; empty with `cancelled` when the person said no. */
  accept: string[];
  /** Refs whose history to send. */
  history: string[];
  /** Keys of the styles to send. */
  styles: string[];
  cancelled?: true;
}

export interface TransferPayload extends Envelope<'payload'> {
  nonce: string;
  bytes: ArrayBuffer;
}

export type DocOutcome = 'added' | 'kept-both' | 'already' | 'too-new' | 'failed';
export type HistoryOutcome = 'added' | 'already' | 'kept' | 'too-new' | 'failed';
export type StyleOutcome = 'added' | 'already' | 'failed';

export interface ItemResult {
  ref: string;
  doc: DocOutcome;
  history?: HistoryOutcome;
  /** What went wrong, in words for the person, never a diagram's content. */
  reason?: string;
}

export interface TransferAck extends Envelope<'ack'> {
  nonce: string;
  items: ItemResult[];
  styles: { key: string; outcome: StyleOutcome }[];
  /** Set when nothing could be taken at all. */
  error?: string;
}

export type TransferMessage = TransferReady | TransferOffer | TransferPlan | TransferPayload | TransferAck;
export type Step = TransferMessage['step'];

export const envelope = <S extends Step>(step: S): Envelope<S> => ({ type: TRANSFER_TYPE, version: TRANSFER_VERSION, step });

/** Whether `data` claims to be one of ours at all; anything else is simply not for us. */
export function isTransferMessage(data: unknown): data is { type: string; version: number; step: string } {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === TRANSFER_TYPE;
}

const KEYS: Record<Step, readonly string[]> = {
  ready: ['nonce', 'formats', 'app'],
  offer: ['nonce', 'items', 'styles'],
  plan: ['nonce', 'accept', 'history', 'styles', 'cancelled'],
  payload: ['nonce', 'bytes'],
  ack: ['nonce', 'items', 'styles', 'error'],
};

type Rec = Record<string, unknown>;
const isRecord = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const only = (value: Rec, keys: readonly string[]) => Object.keys(value).every((key) => keys.includes(key));
const isCount = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
const isId = (value: unknown): value is string => isText(value, MAX_ID) && (value as string).length > 0;
const isArrayBuffer = (value: unknown): value is ArrayBuffer => value instanceof ArrayBuffer || Object.prototype.toString.call(value) === '[object ArrayBuffer]';

function list<T>(value: unknown, max: number, item: (entry: unknown) => T | null): T[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const out: T[] = [];
  for (const entry of value) {
    const parsed = item(entry);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return out;
}

const unique = (values: string[]) => new Set(values).size === values.length;

function offerItem(value: unknown): OfferItem | null {
  if (!isRecord(value) || !only(value, ['ref', 'id', 'title', 'format', 'docKey', 'contentHash', 'bytes', 'history'])) return null;
  const { ref, id, title, format, docKey, contentHash, bytes, history } = value;
  if (!isId(ref) || !isId(id) || !isText(title, MAX_TITLE) || !isCount(format, 100_000) || !isCount(bytes, TRANSFER_MAX_BYTES)) return null;
  if (typeof docKey !== 'string' || !HEX64.test(docKey) || typeof contentHash !== 'string' || !HEX64.test(contentHash)) return null;
  let parsedHistory: OfferItem['history'];
  if (history !== undefined) {
    if (!isRecord(history) || !only(history, ['key', 'revisions', 'bytes'])) return null;
    if (typeof history.key !== 'string' || !HEX64.test(history.key) || !isCount(history.revisions, 1_000_000) || !isCount(history.bytes, TRANSFER_MAX_BYTES)) return null;
    parsedHistory = { key: history.key, revisions: history.revisions, bytes: history.bytes };
  }
  return { ref, id, title, format, docKey, contentHash, bytes, ...(parsedHistory ? { history: parsedHistory } : {}) };
}

function offerStyle(value: unknown): OfferStyle | null {
  if (!isRecord(value) || !only(value, ['key', 'name', 'bytes'])) return null;
  if (typeof value.key !== 'string' || !HEX64.test(value.key) || !isText(value.name, MAX_NAME) || !isCount(value.bytes, TRANSFER_MAX_BYTES)) return null;
  return { key: value.key, name: value.name, bytes: value.bytes };
}

const DOC_OUTCOMES: readonly DocOutcome[] = ['added', 'kept-both', 'already', 'too-new', 'failed'];
const HISTORY_OUTCOMES: readonly HistoryOutcome[] = ['added', 'already', 'kept', 'too-new', 'failed'];
const STYLE_OUTCOMES: readonly StyleOutcome[] = ['added', 'already', 'failed'];

function itemResult(value: unknown): ItemResult | null {
  if (!isRecord(value) || !only(value, ['ref', 'doc', 'history', 'reason'])) return null;
  if (!isId(value.ref) || !DOC_OUTCOMES.includes(value.doc as DocOutcome)) return null;
  if (value.history !== undefined && !HISTORY_OUTCOMES.includes(value.history as HistoryOutcome)) return null;
  if (value.reason !== undefined && typeof value.reason !== 'string') return null;
  return {
    ref: value.ref,
    doc: value.doc as DocOutcome,
    ...(value.history !== undefined ? { history: value.history as HistoryOutcome } : {}),
    ...(typeof value.reason === 'string' ? { reason: value.reason.slice(0, MAX_REASON) } : {}),
  };
}

/** `data` as the message `step` expects, or null. */
export function parseTransfer(data: unknown, step: 'ready'): TransferReady | null;
export function parseTransfer(data: unknown, step: 'offer'): TransferOffer | null;
export function parseTransfer(data: unknown, step: 'plan'): TransferPlan | null;
export function parseTransfer(data: unknown, step: 'payload'): TransferPayload | null;
export function parseTransfer(data: unknown, step: 'ack'): TransferAck | null;
export function parseTransfer(data: unknown, step: Step): TransferMessage | null {
  if (!isTransferMessage(data) || data.version !== TRANSFER_VERSION || data.step !== step) return null;
  const record = data as unknown as Rec;
  if (!only(record, ['type', 'version', 'step', ...KEYS[step]])) return null;
  const nonce = record.nonce;
  if (typeof nonce !== 'string' || !NONCE.test(nonce)) return null;
  switch (step) {
    case 'ready': {
      const formats = record.formats;
      if (!isRecord(formats) || !only(formats, ['min', 'max']) || !isCount(formats.min, 100_000) || !isCount(formats.max, 100_000) || formats.min > formats.max) return null;
      if (typeof record.app !== 'string' || !VERSION_TEXT.test(record.app)) return null;
      return { ...envelope('ready'), nonce, formats: { min: formats.min, max: formats.max }, app: record.app };
    }
    case 'offer': {
      const items = list(record.items, MAX_ITEMS, offerItem);
      const styles = list(record.styles, MAX_STYLES, offerStyle);
      if (!items || !styles || !unique(items.map((i) => i.ref)) || !unique(styles.map((s) => s.key))) return null;
      return { ...envelope('offer'), nonce, items, styles };
    }
    case 'plan': {
      const ids = (value: unknown, max: number) => list(value, max, (entry) => (isId(entry) ? entry : null));
      const accept = ids(record.accept, MAX_ITEMS);
      const history = ids(record.history, MAX_ITEMS);
      const styles = list(record.styles, MAX_STYLES, (entry) => (typeof entry === 'string' && HEX64.test(entry) ? entry : null));
      if (!accept || !history || !styles || !unique(accept) || !unique(history) || !unique(styles)) return null;
      if (record.cancelled !== undefined && record.cancelled !== true) return null;
      if (record.cancelled && (accept.length || history.length || styles.length)) return null;
      return { ...envelope('plan'), nonce, accept, history, styles, ...(record.cancelled ? { cancelled: true as const } : {}) };
    }
    case 'payload': {
      // A buffer, transferred whole: no view of something bigger, nothing past the cap.
      const bytes = record.bytes;
      if (!isArrayBuffer(bytes) || bytes.byteLength === 0 || bytes.byteLength > TRANSFER_MAX_BYTES) return null;
      return { ...envelope('payload'), nonce, bytes };
    }
    case 'ack': {
      const items = list(record.items, MAX_ITEMS, itemResult);
      const styles = list(record.styles, MAX_STYLES, (entry) =>
        isRecord(entry) && only(entry, ['key', 'outcome']) && typeof entry.key === 'string' && HEX64.test(entry.key) && STYLE_OUTCOMES.includes(entry.outcome as StyleOutcome)
          ? { key: entry.key, outcome: entry.outcome as StyleOutcome }
          : null,
      );
      if (!items || !styles) return null;
      if (record.error !== undefined && typeof record.error !== 'string') return null;
      return { ...envelope('ack'), nonce, items, styles, ...(typeof record.error === 'string' ? { error: record.error.slice(0, MAX_REASON) } : {}) };
    }
  }
}

/** A fresh nonce: 128 random bits, hex. */
export function newNonce(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
