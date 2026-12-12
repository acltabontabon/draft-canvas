/**
 * Preview's side of Bring to Stable: open Stable from the person's click, offer what they chose,
 * and send exactly what Stable's person confirmed. Nothing here changes Preview: its diagrams,
 * histories and styles stay as they are.
 *
 * React-free; windows, timers and what is read from storage come in as arguments
 * (`tests/transfer.test.ts`).
 */
import { buildPayload, type OutgoingItem, type OutgoingStyle } from './archive';
import {
  envelope,
  isTransferMessage,
  parseTransfer,
  TRANSFER_HASH,
  TRANSFER_MAX_BYTES,
  type Formats,
  type ItemResult,
  type OfferItem,
  type OfferStyle,
  type StyleOutcome,
  type TransferAck,
  type TransferOffer,
  type TransferPlan,
  type TransferReady,
} from './protocol';

/** One diagram the person chose, read from Preview. */
export interface Candidate {
  item: Omit<OfferItem, 'history'> & { history?: OfferItem['history'] };
  /** The diagram's file text. */
  diagram: string;
  /** Reads its history bundle; only called when Stable asked for it. */
  history?: () => Promise<Uint8Array>;
}

export interface CandidateStyle {
  style: OfferStyle;
  text: string;
}

export interface SendPeer {
  postMessage(message: unknown, targetOrigin: string, transfer?: Transferable[]): void;
  readonly closed?: boolean;
}

export interface SendTarget {
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

export type SendOutcome =
  | { kind: 'blocked' }
  | { kind: 'closed' }
  | { kind: 'timeout'; stage: 'ready' | 'plan' | 'ack' }
  /** Stable answered as something else, or not at all: it cannot take Preview's diagrams yet. */
  | { kind: 'unsupported' }
  | { kind: 'cancelled' }
  | { kind: 'failed'; message: string }
  | { kind: 'done'; formats: Formats; items: ItemResult[]; styles: { key: string; outcome: StyleOutcome }[] };

export interface SendOptions {
  /** Read only after Stable says what it reads: the person's choice, as candidates. */
  collect: () => Promise<{ items: Candidate[]; styles: CandidateStyle[] }>;
  stableApp: string;
  stableOrigin: string;
  open?: (url: string) => SendPeer | null;
  target?: SendTarget;
  /** Told as soon as Stable says which formats it reads, so Preview can remember it. */
  onReady?: (ready: TransferReady) => void;
  readyTimeoutMs?: number;
  /** The person in Stable is reading the plan: generous. */
  planTimeoutMs?: number;
  ackTimeoutMs?: number;
  closedPollMs?: number;
}

/** Call straight from the click: Stable's tab opens before the first `await`, or a popup blocker refuses it. */
export function bringToStable(options: SendOptions): Promise<SendOutcome> {
  const { stableOrigin, readyTimeoutMs = 60_000, planTimeoutMs = 10 * 60_000, ackTimeoutMs = 180_000, closedPollMs = 500 } = options;
  const target: SendTarget = options.target ?? window;
  const open = options.open ?? ((url: string): SendPeer | null => window.open(url, '_blank'));
  const popup = open(`${options.stableApp}${TRANSFER_HASH}`);
  if (!popup) return Promise.resolve({ kind: 'blocked' });

  const next = <T>(step: 'ready' | 'plan' | 'ack', parse: (data: unknown) => T | null, accept: (value: T) => boolean, timeoutMs: number) => {
    let cancel = () => {};
    const promise = new Promise<T | SendOutcome>((resolve) => {
      const finish = (value: T | SendOutcome) => {
        target.removeEventListener('message', onMessage);
        clearTimeout(timer);
        clearInterval(poll);
        resolve(value);
      };
      const onMessage = (event: MessageEvent) => {
        if (event.origin !== stableOrigin || event.source !== popup || !isTransferMessage(event.data) || event.data.step !== step) return;
        const parsed = parse(event.data);
        if (parsed && accept(parsed)) finish(parsed);
      };
      target.addEventListener('message', onMessage);
      const timer = setTimeout(() => finish(step === 'ready' ? { kind: 'unsupported' } : { kind: 'timeout', stage: step }), timeoutMs);
      const poll = setInterval(() => {
        if (popup.closed) finish({ kind: 'closed' });
      }, closedPollMs);
      cancel = () => finish({ kind: 'closed' });
    });
    return { promise, cancel };
  };

  return (async (): Promise<SendOutcome> => {
    const ready = await next<TransferReady>('ready', (data) => parseTransfer(data, 'ready'), () => true, readyTimeoutMs).promise;
    if ('kind' in ready) return ready;
    options.onReady?.(ready);
    const { nonce } = ready;
    const mine = (value: { nonce: string }) => value.nonce === nonce;

    let chosen;
    try {
      chosen = await options.collect();
    } catch (error) {
      return { kind: 'failed', message: error instanceof Error ? error.message : 'Your diagrams couldn’t be read.' };
    }
    const offer: TransferOffer = { ...envelope('offer'), nonce, items: chosen.items.map((c) => c.item as OfferItem), styles: chosen.styles.map((c) => c.style) };
    const planned = next<TransferPlan>('plan', (data) => parseTransfer(data, 'plan'), mine, planTimeoutMs);
    try {
      popup.postMessage(offer, stableOrigin);
    } catch (error) {
      planned.cancel();
      return { kind: 'failed', message: error instanceof Error ? error.message : 'Your diagrams couldn’t be offered.' };
    }
    const plan = await planned.promise;
    if ('kind' in plan) return plan;
    if (plan.cancelled) return { kind: 'cancelled' };
    // Listening before anything is awaited: with nothing left to send, Stable answers at once.
    const answer = next<TransferAck>('ack', (data) => parseTransfer(data, 'ack'), mine, ackTimeoutMs);

    // Exactly what Stable confirmed, nothing more.
    const byRef = new Map(chosen.items.map((c) => [c.item.ref, c]));
    const histories = new Set(plan.history);
    const items: OutgoingItem[] = [];
    try {
      for (const ref of plan.accept) {
        const candidate = byRef.get(ref);
        if (!candidate) continue;
        const history = histories.has(ref) && candidate.history ? await candidate.history() : undefined;
        items.push({ ref, diagram: candidate.diagram, ...(history ? { history } : {}) });
      }
    } catch (error) {
      answer.cancel();
      return { kind: 'failed', message: error instanceof Error ? error.message : 'A history couldn’t be read.' };
    }
    const wanted = new Set(plan.styles);
    const styles: OutgoingStyle[] = chosen.styles.filter((c) => wanted.has(c.style.key)).map((c) => ({ key: c.style.key, text: c.text }));

    if (items.length > 0 || styles.length > 0) {
      const bytes = buildPayload(items, styles);
      // Refused here, before posting: the receiver would refuse it anyway, after holding it in memory.
      if (bytes.byteLength > TRANSFER_MAX_BYTES) {
        answer.cancel();
        return { kind: 'failed', message: 'That’s too much to bring in one go. Choose fewer diagrams, or leave history out.' };
      }
      const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
      try {
        // Transferred, not copied.
        popup.postMessage({ ...envelope('payload'), nonce, bytes: buffer }, stableOrigin, [buffer]);
      } catch (error) {
        answer.cancel();
        return { kind: 'failed', message: error instanceof Error ? error.message : 'Your diagrams couldn’t be sent.' };
      }
    }
    const ack = await answer.promise;
    if ('kind' in ack) return ack;
    if (ack.error !== undefined) return { kind: 'failed', message: ack.error };
    return { kind: 'done', formats: ready.formats, items: ack.items, styles: ack.styles };
  })();
}
