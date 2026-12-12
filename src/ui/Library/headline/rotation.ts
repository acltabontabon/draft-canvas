/**
 * Which headline Home wears today.
 *
 * One a local calendar day, the same all day and across restarts; the next one the next time Home
 * is entered on another day. Drawn without repeats: every headline is seen once before any comes
 * round again, and the first of a new round is never the last of the old. A day the app was not
 * opened uses nothing up. A new user's first is the signature.
 *
 * `advance` is pure and decided by what is stored and the date alone: no clock inside it, no
 * randomness that is not derived from that state, no timer anywhere. What is stored is three tiny
 * preferences on this device (the day, today's id, and which have been seen, as bits by each
 * headline's `no`), never sent anywhere. Anything missing, unreadable or left by another version
 * of the collection is read as "nothing yet" for that part, and the rest carries on.
 */
import { readPreference, writePreference } from '../../../lib/preferences';
import { SIGNATURE, THOUGHTS, thoughtById, type Thought } from './thoughts';

export interface RotationState {
  /** The local day today's headline was chosen on, `YYYY-MM-DD`. */
  day: string;
  /** Today's headline. */
  id: string;
  /** The `no` of every headline shown in this round, today's included. */
  seen: readonly number[];
}

/** The local calendar day, as it is written in what is stored. */
export function dayOf(date: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** A small, stable hash (FNV-1a): the same state and day always choose the same headline. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

/**
 * The state for `today`, given what was stored: unchanged on the same day (while its headline
 * still exists), otherwise the next headline of the round.
 */
export function advance(stored: RotationState | null, today: string, collection: readonly Thought[] = THOUGHTS): RotationState {
  const known = new Set(collection.map((thought) => thought.no));
  // Nothing stored: a first visit, and the signature (or the first there is, should it ever go).
  if (!stored) {
    const first = thoughtById(SIGNATURE, collection) ?? collection[0]!;
    return { day: today, id: first.id, seen: [first.no] };
  }
  const current = thoughtById(stored.id, collection);
  if (stored.day === today && current) return stored;

  // What this round has shown, less anything the collection no longer holds.
  const seen = stored.seen.filter((no) => known.has(no));
  let unseen = collection.filter((thought) => !seen.includes(thought.no) && thought.id !== stored.id);
  let round = seen;
  if (unseen.length === 0) {
    // The round is done: start another, with anything but the one just shown.
    unseen = collection.filter((thought) => thought.id !== stored.id);
    round = [];
    if (unseen.length === 0) unseen = [...collection];
  }
  const next = unseen[hash(`${today}|${stored.id}|${seen.join(',')}`) % unseen.length]!;
  return { day: today, id: next.id, seen: [...round, next.no].sort((a, b) => a - b) };
}

// ---- what is kept on this device ---------------------------------------------------------------

const DAY = 'headline.day';
const ID = 'headline.id';
const SEEN = 'headline.seen';
/** Bits a preference can hold as hex within its length cap: room for 240 headlines. */
const MOST = 240;

/** The seen set as hex, a bit a headline by its `no`. */
export function encodeSeen(seen: readonly number[]): string {
  let bits = 0n;
  for (const no of seen) if (Number.isInteger(no) && no >= 1 && no <= MOST) bits |= 1n << BigInt(no - 1);
  return bits.toString(16);
}

export function decodeSeen(text: string | null): number[] {
  if (!text || !/^[0-9a-f]{1,60}$/.test(text)) return [];
  const bits = BigInt(`0x${text}`);
  const seen: number[] = [];
  for (let no = 1; no <= MOST; no += 1) if (bits & (1n << BigInt(no - 1))) seen.push(no);
  return seen;
}

function read(): RotationState | null {
  const day = readPreference(DAY);
  const id = readPreference(ID);
  if (!day || !id || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  return { day, id, seen: decodeSeen(readPreference(SEEN)) };
}

/**
 * Today's headline, chosen (and remembered) the moment Home asks. Home asks once when it is
 * entered and keeps the answer while it is on screen, so nothing changes under someone's eyes.
 */
export function todaysThought(now: Date = new Date(), collection: readonly Thought[] = THOUGHTS): Thought {
  const stored = read();
  const state = advance(stored, dayOf(now), collection);
  if (state !== stored) {
    writePreference(DAY, state.day);
    writePreference(ID, state.id);
    writePreference(SEEN, encodeSeen(state.seen));
  }
  return thoughtById(state.id, collection) ?? collection[0]!;
}
