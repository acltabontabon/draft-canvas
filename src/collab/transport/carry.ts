/**
 * A session carried by a custom relay: one collaborator's connection to the owner over a paired carry
 * channel (`relayV2.ts`), end-to-end encrypted (`carryCipher.ts`). To the session above it this is a
 * transport like any other — whole JSON messages in, whole messages out, a state — so peer-to-peer and
 * relay-carried sessions share one engine.
 *
 * Opening is a key confirmation, not a socket event: each side sends its confirm first, and the
 * transport is `open` only once the other side's confirm has opened under the key it expects and
 * matches the transcript. Until then nothing is sent or delivered.
 *
 * Sending keeps two promises. Order: WebCrypto's encryption is asynchronous and its results may resolve
 * out of order, so one pump seals and sends one frame at a time, in the order messages were given.
 * Nothing dropped after sealing: presence is the one thing that may be dropped under backpressure, and
 * it is dropped before it takes a counter — dropping a sealed frame would break every frame after it.
 * Commits are never dropped; a connection that can't keep them moving ends as `congested` or
 * `queue-overflow`, and the session's own recovery (rejoin and resend) takes over.
 *
 * Close reasons: `rekey` (a key's usage limit), `protocol` (a frame didn't open, or wasn't one),
 * `congested`, `queue-overflow`, `too-large`, `connection-lost`, `confirm-timeout`, or the caller's.
 */
import { CARRY_FRAME_CONFIRM, CARRY_FRAME_DATA, CARRY_MAX_FRAME, CARRY_MAX_PLAINTEXT, CarryError, CarryOpener, CarrySealer, sameBytes, type CarryLimits } from '../carryCipher';
import { utf8Bytes } from '../bytes';
import { REAL_CLOCK, type Clock } from '../clock';
import type { CarryKeys } from '../rendezvous';
import { encodeFrames, MAX_MESSAGE_BYTES, Reassembler } from './chunk';
import type { RelaySocket } from './relayV2';
import type { CollabTransport, SendPriority, TransportState } from './types';

/** Presence is dropped once this much waits in the socket's own buffer. */
export const CARRY_LOW_WATERMARK = 256 * 1024;
/** No more frames are handed to the socket past this, so the browser's buffer stays bounded. */
export const CARRY_HIGH_WATERMARK = 1024 * 1024;
/**
 * Unsealed commits one connection may hold: one largest message and room to spare. Past it nothing
 * is getting through, and the session's rejoin recovers better than a longer queue would.
 */
export const CARRY_MAX_QUEUED_BYTES = MAX_MESSAGE_BYTES + 4 * 1024 * 1024;
/** All carry connections of this page together: an owner with many collaborators stays bounded too. */
export const CARRY_MAX_QUEUED_TOTAL = 48 * 1024 * 1024;
/** Received bytes waiting to be decrypted, at most: a peer can't make this page hold more. */
export const CARRY_MAX_UNOPENED_BYTES = MAX_MESSAGE_BYTES + 4 * 1024 * 1024;
export const CARRY_DEGRADE_MS = 5_000;
/** A backlog that hasn't moved at all for this long is a connection that has stopped. */
export const CARRY_STALL_MS = 30_000;
export const CARRY_CONFIRM_TIMEOUT_MS = 10_000;
/** How long `close` waits for what was already sent to leave. */
const CLOSE_DRAIN_MS = 1_000;
const DRAIN_POLL_MS = 50;
const OPEN = 1;

let queuedTotal = 0;

export interface CarryTransportOptions {
  clock?: Clock;
  limits?: CarryLimits;
  /** The largest message accepted from the other side: an owner takes no more from a collaborator than the protocol allows. */
  maxMessageBytes?: number;
}

class CarryTransport implements CollabTransport {
  readonly kind = 'relay';
  readonly binding: string;
  private current: TransportState = 'connecting';
  private readonly socket: RelaySocket;
  private readonly keys: CarryKeys;
  private readonly sealer: CarrySealer;
  private readonly opener: CarryOpener;
  private readonly reassembler: Reassembler;
  private readonly clock: Clock;
  private readonly lifetime = new AbortController();
  private readonly messageListeners = new Set<(message: string) => void>();
  private readonly stateListeners = new Set<(state: TransportState, reason?: string) => void>();
  /** Messages given to `send` and not yet sealed, oldest first. */
  private queue: { text: string; bytes: number }[] = [];
  private queuedBytes = 0;
  private nextId = 0;
  private pumping = false;
  private confirmed = false;
  private sentConfirm = false;
  private unopened = 0;
  private inbox: Promise<void> = Promise.resolve();
  private congested = false;
  private closing: string | null = null;
  private degradeTimer: unknown = null;
  private stallTimer: unknown = null;
  private drainTimer: unknown = null;
  private confirmTimer: unknown = null;
  private closeTimer: unknown = null;

  constructor(socket: RelaySocket, keys: CarryKeys, options: CarryTransportOptions) {
    this.socket = socket;
    this.keys = keys;
    this.binding = keys.binding;
    this.clock = options.clock ?? REAL_CLOCK;
    this.sealer = new CarrySealer(keys, { limits: options.limits, clock: this.clock });
    this.opener = new CarryOpener(keys, { limits: options.limits, clock: this.clock });
    this.reassembler = new Reassembler({
      maxMessageBytes: options.maxMessageBytes ?? MAX_MESSAGE_BYTES,
      onMessage: (text, kind) => {
        if (kind !== 'message' || this.current === 'closed') return;
        for (const listener of [...this.messageListeners]) {
          try {
            listener(text);
          } catch (error) {
            console.error(error);
          }
        }
      },
      onDrop: (reason) => this.close(reason === 'oversize' ? 'too-large' : 'protocol'),
    });
    const listen = { signal: this.lifetime.signal };
    socket.addEventListener('message', (event) => this.onFrame((event as MessageEvent).data), listen);
    // Paired already, so the relay was reached: whatever ends it now is a lost connection.
    socket.addEventListener('close', () => this.finish(this.closing ?? 'connection-lost'), listen);
    this.confirmTimer = this.clock.setTimeout(() => {
      this.confirmTimer = null;
      if (!this.confirmed) this.close('confirm-timeout');
    }, CARRY_CONFIRM_TIMEOUT_MS);
    void this.sendConfirm();
  }

  get state(): TransportState {
    return this.current;
  }

  /** Confirmed and not closed: frames may be sealed and sent. */
  private get live(): boolean {
    return this.current === 'open' || this.current === 'degraded';
  }

  send(message: string, priority: SendPriority): boolean {
    if (this.current === 'closed' || this.closing !== null) return false;
    const bytes = message.length > MAX_MESSAGE_BYTES ? message.length : utf8Bytes(message);
    if (bytes > MAX_MESSAGE_BYTES) throw new RangeError(`A collaboration message may be at most ${MAX_MESSAGE_BYTES} bytes.`);
    if (priority === 'presence') {
      // Dropped here or not at all: once it is sealed it holds a counter, and every frame after it needs
      // it. Only under real backpressure, though — a frame being sealed is not a backlog, and dropping
      // then lost the last pointer position of a burst, leaving a cursor where it no longer was.
      if (this.current !== 'open' || this.queuedBytes > CARRY_LOW_WATERMARK || this.socket.bufferedAmount > CARRY_LOW_WATERMARK) return false;
    }
    if (this.queuedBytes + bytes > CARRY_MAX_QUEUED_BYTES || queuedTotal + bytes > CARRY_MAX_QUEUED_TOTAL) {
      this.close('queue-overflow');
      return false;
    }
    this.queue.push({ text: message, bytes });
    this.queuedBytes += bytes;
    queuedTotal += bytes;
    void this.pump();
    return true;
  }

  onMessage(listener: (message: string) => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  onState(listener: (state: TransportState, reason?: string) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  /** Ends the connection. What is already queued is given up to a second to leave (an `end`, a `bye`). */
  close(reason = 'closed'): void {
    if (this.current === 'closed' || this.closing !== null) return;
    this.closing = reason;
    if (this.queue.length === 0 && !this.pumping) return this.shut();
    this.closeTimer = this.clock.setTimeout(() => this.shut(), CLOSE_DRAIN_MS);
  }

  private shut(): void {
    const reason = this.closing ?? 'closed';
    try {
      this.socket.close(1000);
    } catch {
      /* Already closing. */
    }
    this.finish(reason);
  }

  private async sendConfirm(): Promise<void> {
    try {
      const frame = await this.sealer.seal(CARRY_FRAME_CONFIRM, this.keys.transcript);
      if (this.current === 'closed') return;
      this.socket.send(frame);
      this.sentConfirm = true;
      this.maybeOpen();
    } catch {
      this.close('protocol');
    }
  }

  private maybeOpen(): void {
    if (!this.confirmed || !this.sentConfirm || this.current !== 'connecting' || this.closing !== null) return;
    if (this.confirmTimer !== null) this.clock.clearTimeout(this.confirmTimer);
    this.confirmTimer = null;
    this.setState('open');
    void this.pump();
  }

  private onFrame(data: unknown): void {
    if (this.current === 'closed') return;
    // After pairing a relay passes binary frames only; text is not one of ours.
    if (Object.prototype.toString.call(data) !== '[object ArrayBuffer]') return this.close('protocol');
    const frame = new Uint8Array(data as ArrayBuffer);
    if (frame.length > CARRY_MAX_FRAME) return this.close('too-large');
    if (this.unopened + frame.length > CARRY_MAX_UNOPENED_BYTES) return this.close('congested');
    this.unopened += frame.length;
    // In arrival order, one at a time: the counter is taken when `open` is called.
    const opening = this.opener.open(frame);
    // Handled where it is awaited, in order; this only keeps an early refusal from going unhandled meanwhile.
    opening.catch(() => {});
    this.inbox = this.inbox.then(async () => {
      try {
        const { type, plaintext } = await opening;
        if (this.current === 'closed') return;
        if (!this.confirmed) {
          if (type !== CARRY_FRAME_CONFIRM || !sameBytes(plaintext, this.keys.transcript)) return this.close('protocol');
          this.confirmed = true;
          return this.maybeOpen();
        }
        if (type !== CARRY_FRAME_DATA) return this.close('protocol');
        this.reassembler.push(plaintext);
      } catch (error) {
        this.close(error instanceof CarryError ? error.reason : 'protocol');
      } finally {
        this.unopened -= frame.length;
      }
    });
  }

  /** Seals and sends what is queued, one frame at a time, while the socket's buffer has room. */
  private async pump(): Promise<void> {
    if (this.pumping || !this.live) return;
    this.pumping = true;
    try {
      while (this.queue.length > 0 && this.live) {
        if (this.socket.readyState !== OPEN) return;
        if (this.socket.bufferedAmount > CARRY_HIGH_WATERMARK) return this.watchBacklog();
        const entry = this.queue.shift()!;
        this.queuedBytes -= entry.bytes;
        queuedTotal -= entry.bytes;
        const id = this.nextId;
        this.nextId = (this.nextId + 1) >>> 0;
        for (const chunk of encodeFrames(entry.text, id, 'message', CARRY_MAX_PLAINTEXT)) {
          // A big message pauses between frames for the buffer to drain, never between seal and send.
          // Watched while it waits: a relay that stops reading mid-message is a stall like any other.
          while (this.socket.bufferedAmount > CARRY_HIGH_WATERMARK && this.live) {
            this.watchBacklog();
            await this.wait(DRAIN_POLL_MS);
          }
          if (!this.live) return;
          const sealed = await this.sealer.seal(CARRY_FRAME_DATA, chunk);
          if (!this.live) return;
          this.socket.send(sealed);
          this.progressed();
        }
      }
    } catch (error) {
      this.close(error instanceof CarryError ? error.reason : 'connection-lost');
    } finally {
      this.pumping = false;
      if (this.closing !== null && this.queue.length === 0) this.shut();
      else this.watchBacklog();
    }
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => this.clock.setTimeout(resolve, ms));
  }

  /** Something left: a stall timer starts again from now. */
  private progressed(): void {
    if (this.stallTimer !== null) this.clock.clearTimeout(this.stallTimer);
    this.stallTimer = null;
  }

  private watchBacklog(): void {
    if (this.current === 'closed') return;
    const backedUp = this.queue.length > 0 || this.socket.bufferedAmount > CARRY_HIGH_WATERMARK;
    if (backedUp) {
      if (this.degradeTimer === null && !this.congested) {
        this.degradeTimer = this.clock.setTimeout(() => {
          this.degradeTimer = null;
          this.congested = true;
          if (this.current === 'open') this.setState('degraded', 'congested');
        }, CARRY_DEGRADE_MS);
      }
      if (this.stallTimer === null) {
        this.stallTimer = this.clock.setTimeout(() => {
          this.stallTimer = null;
          this.close('congested');
        }, CARRY_STALL_MS);
      }
      if (this.drainTimer === null) {
        this.drainTimer = this.clock.setTimeout(() => {
          this.drainTimer = null;
          if (this.current === 'degraded' && this.socket.bufferedAmount <= CARRY_HIGH_WATERMARK) this.setState('open');
          void this.pump();
          this.watchBacklog();
        }, DRAIN_POLL_MS);
      }
      return;
    }
    for (const timer of [this.degradeTimer, this.stallTimer]) if (timer !== null) this.clock.clearTimeout(timer);
    this.degradeTimer = this.stallTimer = null;
    if (this.congested) {
      this.congested = false;
      if (this.current === 'degraded') this.setState('open');
    }
  }

  private finish(reason: string): void {
    if (this.current === 'closed') return;
    this.lifetime.abort();
    for (const timer of [this.degradeTimer, this.stallTimer, this.drainTimer, this.confirmTimer, this.closeTimer]) {
      if (timer !== null) this.clock.clearTimeout(timer);
    }
    this.degradeTimer = this.stallTimer = this.drainTimer = this.confirmTimer = this.closeTimer = null;
    queuedTotal -= this.queuedBytes;
    this.queue = [];
    this.queuedBytes = 0;
    this.reassembler.dispose();
    this.setState('closed', reason);
    this.messageListeners.clear();
    this.stateListeners.clear();
  }

  private setState(state: TransportState, reason?: string): void {
    if (state === this.current) return;
    // `degraded` is a state of an open connection; a closed one stays closed.
    if (this.current === 'closed') return;
    this.current = state;
    for (const listener of [...this.stateListeners]) {
      try {
        listener(state, reason);
      } catch (error) {
        console.error(error);
      }
    }
  }
}

/**
 * The session over a paired carry socket, under `keys`. Starts `connecting`; `open` once both sides'
 * keys are confirmed.
 */
export function carryTransport(socket: RelaySocket, keys: CarryKeys, options: CarryTransportOptions = {}): CollabTransport {
  return new CarryTransport(socket, keys, options);
}

/** For tests: what every carry connection of this page holds unsealed. */
export function carryQueuedTotal(): number {
  return queuedTotal;
}
