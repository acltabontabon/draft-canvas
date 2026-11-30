/**
 * Stable's side of Bring to Stable: answer the Preview tab that opened this one, show the person
 * what would happen, and take only what they confirm.
 *
 * Every diagram is decided twice: once from what Preview offers (the plan the person sees) and
 * again from what actually arrives, against Stable as it is then. A diagram and its receipt are
 * stored together or not at all, history and styles each after their own, and the answer goes back
 * only once everything taken is stored. A retry, a reload or a lost answer therefore never brings
 * the same thing twice: the receipts say what is already here.
 *
 * React-free; the page, the storage and the person's answer come in as arguments
 * (`tests/transfer.test.ts`).
 */
import { cloneDocumentAsNew } from '../../document/factory';
import type { DraftDocument } from '../../document/types';
import { parseDocument } from '../../document/validate';
import { historyText } from '../../evolution/snapshot';
import { sha256Hex } from '../../lib/sha256';
import { readPayload } from './archive';
import { contentHashOf, docKeyOf, planTransfer, type ItemPlan, type Receipt } from './plan';
import {
  envelope,
  isTransferMessage,
  newNonce,
  parseTransfer,
  TRANSFER_HASH,
  type Formats,
  type HistoryOutcome,
  type ItemResult,
  type StyleOutcome,
  type TransferAck,
  type TransferOffer,
  type TransferPayload,
  type TransferPlan,
} from './protocol';

/** Stable's storage, as a transfer needs it. */
export interface TransferStore {
  /** Receipts for these keys whose diagram is still in Stable. */
  liveReceipts(keys: string[]): Promise<Map<string, Receipt>>;
  /** For ids Stable also holds, the content hash of its copy. */
  contentHashes(ids: string[]): Promise<Map<string, string>>;
  /** A diagram and its receipt, stored together or not at all. */
  commitDiagram(document: DraftDocument, receipt: Receipt): Promise<void>;
  historyExists(repoId: string): Promise<boolean>;
  /**
   * A history bundle (identified by `key`), imported into a repository of its own, named after the
   * destination and the key so a repeat finds it, and bound to the Stable diagram `destinationId`
   * only. `previous` is what an earlier transfer brought there: replaced only while Stable has added
   * nothing to it, else left as it is (`kept`).
   */
  importHistory(input: {
    bytes: Uint8Array;
    key: string;
    destinationId: string;
    documentId: string;
    title: string;
    previous?: { key: string; repoId: string };
  }): Promise<{ outcome: Exclude<HistoryOutcome, 'failed'>; repoId?: string }>;
  recordHistory(docKey: string, history: NonNullable<Receipt['history']>): Promise<void>;
  styleKeys(keys: string[]): Promise<Set<string>>;
  /** A style added under its key if absent; nothing is overwritten. */
  addStyle(key: string, text: string): Promise<Exclude<StyleOutcome, 'failed'>>;
}

export interface Confirmation {
  items: ItemPlan[];
  styles: { key: string; name: string; plan: 'ready' | 'already' }[];
  /** Whether the person chose to bring history (Preview's choice, offered here again). */
  withHistory: boolean;
}

export interface ReceivePeer {
  postMessage(message: unknown, targetOrigin: string, transfer?: Transferable[]): void;
}

export interface ReceiveHost {
  location: Pick<Location, 'origin' | 'hash' | 'pathname' | 'search'>;
  history: Pick<History, 'state' | 'replaceState'>;
  opener: ReceivePeer | null;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

export type IncomingOutcome =
  | { kind: 'none' }
  | { kind: 'no-opener' }
  | { kind: 'cancelled' }
  | { kind: 'timeout'; stage: 'offer' | 'payload' }
  | { kind: 'failed'; message: string }
  | { kind: 'received'; items: (ItemResult & { title: string })[]; styles: { key: string; name: string; outcome: StyleOutcome }[] };

export interface ReceiveOptions {
  store: TransferStore;
  /** Shows the person the plan; resolves true to go ahead. */
  confirm: (plan: Confirmation) => Promise<boolean>;
  host?: ReceiveHost;
  stableOrigin: string;
  previewOrigin: string;
  formats: Formats;
  app: string;
  offerTimeoutMs?: number;
  payloadTimeoutMs?: number;
  now?: () => number;
}

/** Whether this page was opened by Preview to take its diagrams. */
export function receivesTransfer(host: Pick<ReceiveHost, 'location'>, stableOrigin: string): boolean {
  return host.location.origin === stableOrigin && host.location.hash === TRANSFER_HASH;
}

/** One transfer per page, however many times it is asked for (StrictMode runs effects twice). */
const pages = new WeakMap<object, Promise<IncomingOutcome>>();

export function receiveFromPreview(options: ReceiveOptions): Promise<IncomingOutcome> {
  const host = options.host ?? (window as unknown as ReceiveHost);
  if (!receivesTransfer(host, options.stableOrigin)) return pages.get(host) ?? Promise.resolve({ kind: 'none' });
  const pending = pages.get(host);
  if (pending) return pending;
  const run = receive(host, options);
  pages.set(host, run);
  return run;
}

async function receive(host: ReceiveHost, options: ReceiveOptions): Promise<IncomingOutcome> {
  const { store, previewOrigin, formats, now = Date.now } = options;
  const clearHash = () => {
    if (host.location.hash !== TRANSFER_HASH) return;
    host.history.replaceState(host.history.state, '', `${host.location.pathname}${host.location.search}`);
  };
  const opener = host.opener;
  if (!opener) {
    clearHash();
    return { kind: 'no-opener' };
  }
  const nonce = newNonce();
  const post = (message: unknown) => {
    try {
      opener.postMessage(message, previewOrigin);
    } catch {
      // Preview has gone; this side's outcome stands.
    }
  };

  /** The next `step` from Preview, for this transfer, or what stopped it. */
  const next = <T extends { nonce: string }>(step: 'offer' | 'payload', parse: (data: unknown) => T | null, timeoutMs: number) =>
    new Promise<T | 'invalid' | 'timeout'>((resolve) => {
      const finish = (value: T | 'invalid' | 'timeout') => {
        host.removeEventListener('message', onMessage);
        clearTimeout(timer);
        resolve(value);
      };
      const onMessage = (event: MessageEvent) => {
        if (event.origin !== previewOrigin || event.source !== opener || !isTransferMessage(event.data) || event.data.step !== step) return;
        const parsed = parse(event.data);
        // From the right tab, claiming this step: it is the one accepted, well-formed or not. A
        // message for another transfer (a replay) is ignored.
        if (parsed && parsed.nonce !== nonce) return;
        finish(parsed ?? 'invalid');
      };
      host.addEventListener('message', onMessage);
      const timer = setTimeout(() => finish('timeout'), timeoutMs);
    });

  const offerPromise = next<TransferOffer>('offer', (data) => parseTransfer(data, 'offer'), options.offerTimeoutMs ?? 60_000);
  post({ ...envelope('ready'), nonce, formats, app: options.app });
  const offer = await offerPromise;
  if (offer === 'timeout') {
    clearHash();
    return { kind: 'timeout', stage: 'offer' };
  }
  if (offer === 'invalid') {
    clearHash();
    return { kind: 'failed', message: 'What Preview sent was not a list of diagrams.' };
  }

  const withHistory = offer.items.some((item) => item.history);
  const lookup = async () => {
    const receipts = await store.liveReceipts(offer.items.map((item) => item.docKey));
    const existing = await store.contentHashes(offer.items.map((item) => item.id));
    const styleKeys = await store.styleKeys(offer.styles.map((style) => style.key));
    const repos = new Map<string, boolean>();
    for (const receipt of receipts.values()) {
      if (receipt.history) repos.set(receipt.history.repoId, await store.historyExists(receipt.history.repoId));
    }
    return planTransfer({ items: offer.items, styles: offer.styles, formats, withHistory, receipts, existing, styleKeys, historyExists: (id) => repos.get(id) === true });
  };
  const plan = await lookup();
  const confirmed = await options.confirm({ ...plan, withHistory });
  const send = (message: Omit<TransferPlan, 'type' | 'version' | 'step' | 'nonce'>) => post({ ...envelope('plan'), nonce, ...message });
  if (!confirmed) {
    send({ accept: [], history: [], styles: [], cancelled: true });
    clearHash();
    return { kind: 'cancelled' };
  }
  const accept = plan.items.filter((item) => item.doc === 'ready' || item.doc === 'keep-both' || (item.doc === 'already' && item.history === 'ready'));
  const payloadPromise = next<TransferPayload>('payload', (data) => parseTransfer(data, 'payload'), options.payloadTimeoutMs ?? 180_000);
  send({
    accept: accept.map((item) => item.ref),
    history: plan.items.filter((item) => item.history === 'ready').map((item) => item.ref),
    styles: plan.styles.filter((style) => style.plan === 'ready').map((style) => style.key),
  });
  // What the plan already settled: nothing of it travels, and the answer says so.
  const settled = plan.items
    .filter((item) => !accept.includes(item))
    .map((item): ItemResult & { title: string } => ({ ref: item.ref, title: item.title, doc: item.doc === 'too-new' ? 'too-new' : 'already' }));
  const settledStyles = plan.styles.filter((style) => style.plan === 'already').map((style) => ({ key: style.key, name: style.name, outcome: 'already' as const }));
  if (accept.length === 0 && !plan.styles.some((style) => style.plan === 'ready')) {
    clearHash();
    return finishWith(settled, settledStyles);
  }
  const payload = await payloadPromise;
  if (payload === 'timeout' || payload === 'invalid') {
    clearHash();
    return payload === 'timeout' ? { kind: 'timeout', stage: 'payload' } : { kind: 'failed', message: 'What Preview sent could not be read.' };
  }

  let contents;
  try {
    contents = readPayload(new Uint8Array(payload.bytes));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'What Preview sent could not be read.';
    post({ ...envelope('ack'), nonce, items: [], styles: [], error: message } satisfies TransferAck);
    clearHash();
    return { kind: 'failed', message };
  }

  const offered = new Map(offer.items.map((item) => [item.ref, item]));
  const planned = new Map(plan.items.map((item) => [item.ref, item]));
  const historyRefs = new Set(plan.items.filter((item) => item.history === 'ready').map((item) => item.ref));
  const results: (ItemResult & { title: string })[] = [];

  for (const incoming of contents.items) {
    const item = offered.get(incoming.ref);
    if (!item || !planned.has(incoming.ref)) continue;
    const result: ItemResult & { title: string } = { ref: item.ref, title: item.title, doc: 'failed' };
    results.push(result);
    if (typeof incoming.diagram !== 'string') {
      result.reason = incoming.diagram.error;
      continue;
    }
    const parsed = parseDocument(incoming.diagram);
    if (!parsed.ok) {
      result.doc = parsed.reason === 'newer' ? 'too-new' : 'failed';
      if (parsed.reason !== 'newer') result.reason = 'It is not a diagram Stable can read.';
      continue;
    }
    const document = parsed.document;
    const text = historyText(document);
    // What arrived must be what was offered: the receipt is keyed by what is actually stored.
    if (document.metadata.id !== item.id || contentHashOf(text) !== item.contentHash) {
      result.reason = 'What arrived is not what Preview offered.';
      continue;
    }
    const docKey = docKeyOf(previewOrigin, item.id, text);
    try {
      // Decided again against Stable as it is now: another tab may have taken it meanwhile.
      const receipt = (await store.liveReceipts([docKey])).get(docKey);
      let destinationId: string;
      if (receipt) {
        result.doc = 'already';
        destinationId = receipt.destinationId;
      } else {
        const existing = (await store.contentHashes([item.id])).get(item.id);
        if (existing === item.contentHash) {
          result.doc = 'already';
          destinationId = item.id;
        } else {
          const copy = existing === undefined ? document : cloneDocumentAsNew(document, `${document.metadata.title} (from Preview)`);
          destinationId = copy.metadata.id;
          // The store raises the generation over any earlier receipt whose diagram has since gone.
          await store.commitDiagram(copy, { key: docKey, generation: 1, destinationId, at: now() });
          result.doc = existing === undefined ? 'added' : 'kept-both';
        }
      }
      if (historyRefs.has(item.ref) && incoming.history !== undefined) {
        // History only follows a diagram a transfer put here (a receipt, or this one): never one
        // that merely shares its id.
        const brought = receipt ?? (result.doc === 'added' || result.doc === 'kept-both' ? { destinationId } : null);
        if (!brought) result.history = 'kept';
        else if (!(incoming.history instanceof Uint8Array)) {
          result.history = 'failed';
          result.reason = `Its history: ${incoming.history.error}`;
        } else if (item.history) {
          try {
            const imported = await store.importHistory({
              bytes: incoming.history,
              key: item.history.key,
              destinationId: brought.destinationId,
              documentId: document.metadata.id,
              title: document.metadata.title,
              ...(receipt?.history ? { previous: { key: receipt.history.key, repoId: receipt.history.repoId } } : {}),
            });
            result.history = imported.outcome;
            if (imported.repoId && (imported.outcome === 'added' || imported.outcome === 'already')) {
              await store.recordHistory(docKey, { key: item.history.key, repoId: imported.repoId, at: now() });
            }
          } catch (error) {
            result.history = 'failed';
            result.reason = error instanceof Error ? `Its history: ${error.message}` : 'Its history could not be stored.';
          }
        }
      }
    } catch (error) {
      result.doc = 'failed';
      result.reason = error instanceof Error && /quota/i.test(error.message) ? 'There isn’t enough storage space in this browser.' : 'It could not be stored.';
    }
  }

  const styleNames = new Map(offer.styles.map((style) => [style.key, style.name]));
  const styleResults: { key: string; name: string; outcome: StyleOutcome }[] = [];
  for (const style of contents.styles) {
    if (!styleNames.has(style.key) || typeof style.text !== 'string' || sha256Hex(style.text) !== style.key) {
      styleResults.push({ key: style.key, name: styleNames.get(style.key) ?? '', outcome: 'failed' });
      continue;
    }
    try {
      styleResults.push({ key: style.key, name: styleNames.get(style.key)!, outcome: await store.addStyle(style.key, style.text) });
    } catch {
      styleResults.push({ key: style.key, name: styleNames.get(style.key)!, outcome: 'failed' });
    }
  }
  clearHash();
  return finishWith([...settled, ...results], [...settledStyles, ...styleResults]);

  function finishWith(items: (ItemResult & { title: string })[], styles: { key: string; name: string; outcome: StyleOutcome }[]): IncomingOutcome {
    // Told only now, with everything taken stored.
    post({
      ...envelope('ack'),
      nonce,
      items: items.map(({ title: _title, ...rest }) => rest),
      styles: styles.map(({ name: _name, ...rest }) => rest),
    } satisfies TransferAck);
    return { kind: 'received', items, styles };
  }
}
