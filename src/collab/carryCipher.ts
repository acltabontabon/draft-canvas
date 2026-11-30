/**
 * The encryption of one carry channel (`docs/reference/relay-protocol.md#frames`): what a session a
 * custom relay carries looks like on the wire, and why the relay can read, change, replay or reorder
 * none of it.
 *
 * Each direction has its own AES-GCM key (`Exchange.carry`), used for that one connection and never
 * again. The nonce is a counter both ends keep and neither sends: the sender seals frame n under nonce
 * n, the receiver opens the n-th frame it gets under nonce n, so a frame dropped, repeated, reordered or
 * injected fails to open and the connection ends. The frame's type and direction are its associated
 * data, so a confirm can't pass for data, nor one direction's frame for the other's.
 *
 * Every key has hard usage limits well inside AES-GCM's (`CARRY_LIMITS`). Reaching one is not an error:
 * the connection ends as `rekey` and is made again from a fresh exchange, so a counter never restarts
 * under a key it has already used.
 *
 * Pure: no network, no timers of its own. `transport/carry.ts` puts it on a socket.
 */
import { REAL_CLOCK, type Clock } from './clock';
import type { CarryKeys, Direction } from './rendezvous';

export const CARRY_FRAME_CONFIRM = 1;
export const CARRY_FRAME_DATA = 2;
export type CarryFrameType = typeof CARRY_FRAME_CONFIRM | typeof CARRY_FRAME_DATA;

/** The largest plaintext in one frame: with its type byte and tag, a frame fits in 64 KiB. */
export const CARRY_MAX_PLAINTEXT = 61_440;
const TAG_BYTES = 16;
/** The largest frame a relay must carry (`hello.limits.frame`). */
export const CARRY_MAX_FRAME = 65_536;

/**
 * Per key and direction. 2³² bytes keeps an attacker's advantage against AES-GCM below about 2⁻⁷⁰
 * even for full frames; 2²⁴ frames and a day bound the rest. See the protocol reference.
 */
export const CARRY_LIMITS = Object.freeze({ frames: 2 ** 24, bytes: 2 ** 32, lifetimeMs: 24 * 60 * 60_000 });

export type CarryLimits = { frames: number; bytes: number; lifetimeMs: number };

/** Why a carry frame couldn't be sealed or opened. `rekey` is a limit reached; the rest end the connection as `protocol`. */
export class CarryError extends Error {
  readonly reason: 'rekey' | 'protocol';
  constructor(reason: 'rekey' | 'protocol', message: string) {
    super(message);
    this.name = 'CarryError';
    this.reason = reason;
  }
}

const ENCODER = new TextEncoder();

function associatedData(direction: Direction, type: CarryFrameType): Uint8Array {
  return ENCODER.encode(`draft-canvas carry v1|${direction}|${type}`);
}

/** 4 zero bytes, then the counter as a 64-bit big-endian number. */
function nonce(counter: number): Uint8Array {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setBigUint64(4, BigInt(counter));
  return iv;
}

interface Usage {
  frames: number;
  bytes: number;
  readonly since: number;
}

function check(usage: Usage, size: number, limits: CarryLimits, clock: Clock): void {
  if (usage.frames >= limits.frames || usage.bytes + size > limits.bytes || clock.now() - usage.since >= limits.lifetimeMs) {
    throw new CarryError('rekey', 'This connection’s key has been used as much as it may be.');
  }
}

/** Seals what one side sends, in order. The counter is taken when `seal` is called, not when it resolves. */
export class CarrySealer {
  private readonly key: CryptoKey;
  private readonly direction: Direction;
  private readonly limits: CarryLimits;
  private readonly clock: Clock;
  private readonly usage: Usage;

  constructor(keys: Pick<CarryKeys, 'send' | 'sending'>, options: { limits?: CarryLimits; clock?: Clock } = {}) {
    this.key = keys.send;
    this.direction = keys.sending;
    this.limits = options.limits ?? CARRY_LIMITS;
    this.clock = options.clock ?? REAL_CLOCK;
    this.usage = { frames: 0, bytes: 0, since: this.clock.now() };
  }

  /** Frames sealed so far: the next one's counter. */
  get sealed(): number {
    return this.usage.frames;
  }

  seal(type: CarryFrameType, plaintext: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
    if (plaintext.length > CARRY_MAX_PLAINTEXT) throw new RangeError('A carry frame’s plaintext is too long.');
    check(this.usage, plaintext.length, this.limits, this.clock);
    const counter = this.usage.frames;
    this.usage.frames += 1;
    this.usage.bytes += plaintext.length;
    return crypto.subtle
      .encrypt({ name: 'AES-GCM', iv: nonce(counter) as BufferSource, additionalData: associatedData(this.direction, type) as BufferSource }, this.key, plaintext as BufferSource)
      .then((sealed) => {
        const frame = new Uint8Array(1 + sealed.byteLength);
        frame[0] = type;
        frame.set(new Uint8Array(sealed), 1);
        return frame;
      });
  }
}

/**
 * Opens what the other side sends. Frames must be given in the order they arrived; the counter is
 * taken when `open` is called. Any failure is final: the caller ends the connection.
 */
export class CarryOpener {
  private readonly key: CryptoKey;
  private readonly direction: Direction;
  private readonly limits: CarryLimits;
  private readonly clock: Clock;
  private readonly usage: Usage;
  private failed = false;

  constructor(keys: Pick<CarryKeys, 'receive' | 'receiving'>, options: { limits?: CarryLimits; clock?: Clock } = {}) {
    this.key = keys.receive;
    this.direction = keys.receiving;
    this.limits = options.limits ?? CARRY_LIMITS;
    this.clock = options.clock ?? REAL_CLOCK;
    this.usage = { frames: 0, bytes: 0, since: this.clock.now() };
  }

  async open(frame: Uint8Array): Promise<{ type: CarryFrameType; plaintext: Uint8Array }> {
    if (this.failed) throw new CarryError('protocol', 'This connection has already failed.');
    const type = frame[0];
    if ((type !== CARRY_FRAME_CONFIRM && type !== CARRY_FRAME_DATA) || frame.length < 1 + TAG_BYTES || frame.length > CARRY_MAX_FRAME) {
      this.failed = true;
      throw new CarryError('protocol', 'Not a carry frame.');
    }
    const size = frame.length - 1 - TAG_BYTES;
    try {
      check(this.usage, size, this.limits, this.clock);
    } catch (error) {
      this.failed = true;
      throw error;
    }
    const counter = this.usage.frames;
    this.usage.frames += 1;
    this.usage.bytes += size;
    try {
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: nonce(counter) as BufferSource, additionalData: associatedData(this.direction, type) as BufferSource },
        this.key,
        frame.subarray(1) as BufferSource,
      );
      return { type, plaintext: new Uint8Array(plain) };
    } catch {
      this.failed = true;
      throw new CarryError('protocol', 'A carry frame didn’t open: tampered, replayed, reordered or not for this connection.');
    }
  }
}

/** Whether `a` and `b` hold the same bytes, in time that doesn't depend on where they differ. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
