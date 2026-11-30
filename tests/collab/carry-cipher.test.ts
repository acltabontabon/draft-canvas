import { describe, expect, it } from 'vitest';
import { CARRY_FRAME_CONFIRM, CARRY_FRAME_DATA, CARRY_MAX_PLAINTEXT, CarryError, CarryOpener, CarrySealer, sameBytes } from '../../src/collab/carryCipher';
import type { Clock } from '../../src/collab/clock';
import { carryTranscript, greetingStatement, newExchange, newOwnerIdentity, newSessionLink, type CarryKeys, type SessionLink } from '../../src/collab/rendezvous';

const RELAY = 'wss://relay.example.test';
const CHANNEL = 'C'.repeat(22);
const bytes = (text: string) => new TextEncoder().encode(text);

/** An owner and a guest who completed a knock: their exchanges, and the keys each derives for `channel`. */
async function pair(link: SessionLink, channel = CHANNEL): Promise<{ owner: CarryKeys; guest: CarryKeys }> {
  const ownerExchange = await newExchange();
  const guestExchange = await newExchange();
  const owner = await ownerExchange.carry(guestExchange.publicKey, link, 'owner', channel);
  const guest = await guestExchange.carry(ownerExchange.publicKey, link, 'guest', channel);
  return { owner, guest };
}

async function relayLink(relay = RELAY): Promise<SessionLink> {
  return newSessionLink(await newOwnerIdentity(), relay);
}

describe('carry keys', () => {
  it('agree between owner and guest, one key per direction, and the binding is the same text at both ends', async () => {
    const { owner, guest } = await pair(await relayLink());
    expect(owner.sending).toBe('to-guest');
    expect(guest.sending).toBe('to-host');
    expect(sameBytes(owner.transcript, guest.transcript)).toBe(true);
    expect(owner.binding).toBe(guest.binding);
    expect(owner.binding).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const toGuest = await new CarrySealer(owner).seal(CARRY_FRAME_DATA, bytes('from the owner'));
    expect(new TextDecoder().decode((await new CarryOpener(guest).open(toGuest)).plaintext)).toBe('from the owner');
    const toHost = await new CarrySealer(guest).seal(CARRY_FRAME_DATA, bytes('from the guest'));
    expect(new TextDecoder().decode((await new CarryOpener(owner).open(toHost)).plaintext)).toBe('from the guest');
  });

  it('are made only for a carried link, and refuse a key that is not a point on the curve', async () => {
    const plain = newSessionLink(await newOwnerIdentity());
    const exchange = await newExchange();
    const other = await newExchange();
    await expect(exchange.carry(other.publicKey, plain, 'owner', CHANNEL)).rejects.toThrow();
    const link = await relayLink();
    // 65 bytes, uncompressed marker, but not on P-256.
    const notOnCurve = btoa(String.fromCharCode(4, ...new Array(64).fill(1))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    await expect(exchange.carry(notOnCurve, link, 'owner', CHANNEL)).rejects.toThrow();
    await expect(exchange.carry(other.publicKey, link, 'owner', 'short')).rejects.toThrow();
  });

  it('differ for another channel, another relay, another room or a swapped key, so nothing splices across', async () => {
    const link = await relayLink();
    const ownerExchange = await newExchange();
    const guestExchange = await newExchange();
    const owner = await ownerExchange.carry(guestExchange.publicKey, link, 'owner', CHANNEL);
    const sealed = await new CarrySealer(owner).seal(CARRY_FRAME_DATA, bytes('x'));

    const otherChannel = await guestExchange.carry(ownerExchange.publicKey, link, 'guest', 'D'.repeat(22));
    await expect(new CarryOpener(otherChannel).open(sealed)).rejects.toBeInstanceOf(CarryError);

    // The relay can't make the two sides disagree about where they are without the keys disagreeing too.
    const elsewhere = { ...link, relay: 'wss://other.example.test' };
    const wrongRelay = await guestExchange.carry(ownerExchange.publicKey, elsewhere, 'guest', CHANNEL);
    await expect(new CarryOpener(wrongRelay).open(sealed)).rejects.toBeInstanceOf(CarryError);

    const otherRoom = { ...link, room: 'R'.repeat(22) };
    const wrongRoom = await guestExchange.carry(ownerExchange.publicKey, otherRoom, 'guest', CHANNEL);
    await expect(new CarryOpener(wrongRoom).open(sealed)).rejects.toBeInstanceOf(CarryError);

    // A relay that swaps in its own exchange key derives nothing the owner's frames open under.
    const intruder = await newExchange();
    const substituted = await guestExchange.carry(intruder.publicKey, link, 'guest', CHANNEL);
    await expect(new CarryOpener(substituted).open(sealed)).rejects.toBeInstanceOf(CarryError);
  });

  it('bind the transcript to every field, each length-prefixed', async () => {
    const link = await relayLink();
    const a = await carryTranscript(link, 'g', 'o', CHANNEL);
    expect(sameBytes(a, await carryTranscript(link, 'g', 'o', CHANNEL))).toBe(true);
    expect(sameBytes(a, await carryTranscript(link, 'go', '', CHANNEL))).toBe(false);
    expect(sameBytes(a, await carryTranscript({ ...link, owner: 'B'.repeat(43) }, 'g', 'o', CHANNEL))).toBe(false);
  });

  it('a carried session’s greeting signs its relay, and never verifies as a peer-to-peer one', async () => {
    const link = await relayLink();
    const carried = greetingStatement(link, 'knock', 'exchange', 'Ada');
    const direct = greetingStatement({ ...link, relay: undefined }, 'knock', 'exchange', 'Ada');
    expect(carried).toContain(RELAY);
    expect(carried).not.toBe(direct);
    expect(greetingStatement({ ...link, relay: 'wss://other.example.test' }, 'knock', 'exchange', 'Ada')).not.toBe(carried);
  });
});

describe('carry frames', () => {
  it('fail on tampering, replay, reordering, duplication and a flipped frame type', async () => {
    const { owner, guest } = await pair(await relayLink());
    const sealer = new CarrySealer(owner);
    const first = await sealer.seal(CARRY_FRAME_DATA, bytes('first'));
    const second = await sealer.seal(CARRY_FRAME_DATA, bytes('second'));

    const tampered = first.slice();
    tampered[tampered.length - 1]! ^= 1;
    await expect(new CarryOpener(guest).open(tampered)).rejects.toMatchObject({ reason: 'protocol' });

    // Reordered: the second frame read as the first.
    await expect(new CarryOpener(guest).open(second)).rejects.toMatchObject({ reason: 'protocol' });

    // Replayed (or duplicated): the same frame twice.
    const replay = new CarryOpener(guest);
    await replay.open(first);
    await expect(replay.open(first)).rejects.toMatchObject({ reason: 'protocol' });

    // A data frame passed off as a confirm: its associated data differs.
    const flipped = first.slice();
    flipped[0] = CARRY_FRAME_CONFIRM;
    await expect(new CarryOpener(guest).open(flipped)).rejects.toMatchObject({ reason: 'protocol' });

    // Once failed, nothing more opens: the connection is over.
    const failed = new CarryOpener(guest);
    await expect(failed.open(second)).rejects.toBeInstanceOf(CarryError);
    await expect(failed.open(first)).rejects.toBeInstanceOf(CarryError);
  });

  it('can’t be reflected back to their sender or opened by the wrong side', async () => {
    const { owner, guest } = await pair(await relayLink());
    const fromGuest = await new CarrySealer(guest).seal(CARRY_FRAME_DATA, bytes('x'));
    // The guest's own frame handed back to the guest.
    await expect(new CarryOpener(guest).open(fromGuest)).rejects.toBeInstanceOf(CarryError);
    expect(await new CarryOpener(owner).open(fromGuest)).toMatchObject({ type: CARRY_FRAME_DATA });
  });

  it('keep a frame within 64 KiB, and refuse anything that is not one', async () => {
    const { owner, guest } = await pair(await relayLink());
    const full = await new CarrySealer(owner).seal(CARRY_FRAME_DATA, new Uint8Array(CARRY_MAX_PLAINTEXT));
    expect(full.length).toBeLessThanOrEqual(65_536);
    expect(() => new CarrySealer(owner).seal(CARRY_FRAME_DATA, new Uint8Array(CARRY_MAX_PLAINTEXT + 1))).toThrow(RangeError);
    await expect(new CarryOpener(guest).open(new Uint8Array([2, 1, 2, 3]))).rejects.toBeInstanceOf(CarryError);
    await expect(new CarryOpener(guest).open(new Uint8Array(70_000).fill(2))).rejects.toBeInstanceOf(CarryError);
    await expect(new CarryOpener(guest).open(new Uint8Array([9, ...new Array(20).fill(0)]))).rejects.toBeInstanceOf(CarryError);
  });

  it('stop at each usage limit with `rekey`, before the limit is passed, on both sides', async () => {
    const { owner, guest } = await pair(await relayLink());
    const frames = new CarrySealer(owner, { limits: { frames: 2, bytes: 1_000, lifetimeMs: 1_000 } });
    await frames.seal(CARRY_FRAME_DATA, bytes('a'));
    await frames.seal(CARRY_FRAME_DATA, bytes('b'));
    expect(() => frames.seal(CARRY_FRAME_DATA, bytes('c'))).toThrow(expect.objectContaining({ reason: 'rekey' }));

    const size = new CarrySealer(owner, { limits: { frames: 10, bytes: 5, lifetimeMs: 1_000 } });
    await size.seal(CARRY_FRAME_DATA, bytes('abcde'));
    expect(() => size.seal(CARRY_FRAME_DATA, bytes('f'))).toThrow(expect.objectContaining({ reason: 'rekey' }));

    let now = 0;
    const clock: Clock = { now: () => now, setTimeout: () => 0, clearTimeout: () => {} };
    const aged = new CarrySealer(owner, { limits: { frames: 10, bytes: 100, lifetimeMs: 1_000 }, clock });
    await aged.seal(CARRY_FRAME_DATA, bytes('a'));
    now = 1_000;
    expect(() => aged.seal(CARRY_FRAME_DATA, bytes('b'))).toThrow(expect.objectContaining({ reason: 'rekey' }));

    // A peer that keeps sending past the limit is refused by the receiving side too.
    const sender = new CarrySealer(owner);
    const opener = new CarryOpener(guest, { limits: { frames: 1, bytes: 1_000, lifetimeMs: 1_000 } });
    await opener.open(await sender.seal(CARRY_FRAME_DATA, bytes('a')));
    await expect(opener.open(await sender.seal(CARRY_FRAME_DATA, bytes('b')))).rejects.toMatchObject({ reason: 'rekey' });
  });
});
