import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GREETING_TIMEOUT_MS, HostLobby, knock, type LobbyStatus } from '../../src/collab/lobby';
import { newOwnerIdentity, newSessionLink, type SessionLink } from '../../src/collab/rendezvous';
import type { CollabTransport } from '../../src/collab/transport/types';
import { createHostOffer, joinFromInvite } from '../../src/collab/transport/webrtc';

// The real thing unless a test says otherwise: a knocker's connection is made by it.
vi.mock('../../src/collab/transport/webrtc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/collab/transport/webrtc')>();
  return { ...actual, joinFromInvite: vi.fn(actual.joinFromInvite), createHostOffer: vi.fn(actual.createHostOffer) };
});

/** A WebSocket that records how it was opened and lets the test decide what happens to it. */
class FakeSocket {
  static made: FakeSocket[] = [];
  readonly url: string;
  readonly protocols: string[];
  private readonly listeners = new Map<string, Array<(event: unknown) => void>>();
  constructor(url: string, protocols: string[]) {
    this.url = url;
    this.protocols = protocols;
    FakeSocket.made.push(this);
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  readonly sent: string[] = [];
  send(data: string) {
    this.sent.push(data);
  }
  close() {}
  fire(type: string, event: unknown = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

describe('the owner’s waiting room on the relay', () => {
  let statuses: LobbyStatus[];
  let lobby: HostLobby;
  let link: SessionLink;

  beforeEach(async () => {
    vi.useFakeTimers();
    FakeSocket.made = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    statuses = [];
    const identity = await newOwnerIdentity();
    link = newSessionLink(identity);
    lobby = new HostLobby(link, identity, 'wss://relay.example', 'Olive', { localOnly: true, server: '' }, {
      status: (status) => statuses.push(status),
      knocks: () => {},
      admitted: () => {},
      isReturning: () => null,
      failed: () => {},
    });
    await lobby.open();
  });

  afterEach(async () => {
    await lobby.close();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('presents its own secret in the handshake, never in the address — and the same one when it comes back', async () => {
    const first = FakeSocket.made[0]!;
    expect(first.url).toMatch(/\/r\/[A-Za-z0-9_-]{22}\?role=host$/);
    expect(first.protocols).toHaveLength(2);
    expect(first.protocols[0]).toBe('draft-canvas.relay.v1');
    const secret = first.protocols[1]!;
    expect(secret).toMatch(/^host\.[A-Za-z0-9_-]{43}$/);
    expect(first.url).not.toContain(secret.slice(5));

    first.fire('open');
    expect(statuses.at(-1)).toBe('open');
    // The connection drops: it says it's reconnecting, and tries again on its own.
    first.fire('close', { code: 1006, reason: '' });
    expect(statuses.at(-1)).toBe('connecting');
    await vi.advanceTimersByTimeAsync(1_100);
    const second = FakeSocket.made[1]!;
    expect(second.protocols).toEqual(first.protocols);
    second.fire('open');
    expect(statuses.at(-1)).toBe('open');
  });

  it('closes the connection it was making for someone let in, when the session ends before they answer', async () => {
    const rendezvous = await import('../../src/collab/rendezvous');
    const cancel = vi.fn();
    vi.mocked(createHostOffer).mockResolvedValueOnce({ invitePayload: '1.AAAA', expiresAt: Date.now() + 60_000, acceptReply: vi.fn(), cancel });
    const socket = FakeSocket.made[0]!;
    socket.fire('open');
    socket.fire('message', { data: JSON.stringify({ event: 'ready' }) });
    const knocker = await rendezvous.newExchange();
    const knocked = await rendezvous.seal(await rendezvous.roomKey(link), 'to-host', { t: 'knock', name: 'Gus', publicKey: knocker.publicKey });
    socket.fire('message', { data: JSON.stringify({ from: 'g1', data: knocked }) });
    await vi.waitFor(() => expect(lobby.list()).toHaveLength(1));
    await lobby.allow(lobby.list()[0]!.id, 'editor');
    expect(createHostOffer).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
    // Their answer never comes: the owner stops sharing. The offer's peer connection goes with it.
    await lobby.close();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('offers direct invites at once when the relay can’t be reached, and keeps trying', async () => {
    FakeSocket.made[0]!.fire('close', { code: 1006, reason: '' });
    expect(statuses.at(-1)).toBe('unavailable');
    await vi.advanceTimersByTimeAsync(1_100);
    expect(FakeSocket.made).toHaveLength(2);
    FakeSocket.made[1]!.fire('open');
    expect(statuses.at(-1)).toBe('open');
  });

  it('gives up for good when the relay says the room is someone else’s', async () => {
    FakeSocket.made[0]!.fire('close', { code: 4003, reason: 'not-owner' });
    expect(statuses.at(-1)).toBe('unavailable');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.made).toHaveLength(1);
  });
});

describe('the door, against junk', () => {
  it('turns away a knock whose key isn’t a real curve point, without it taking a place', async () => {
    vi.useFakeTimers();
    FakeSocket.made = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const { roomKey, seal, toBase64Url } = await import('../../src/collab/rendezvous');
    const identity = await newOwnerIdentity();
    const link = newSessionLink(identity);
    const seen: unknown[] = [];
    const lobby = new HostLobby(link, identity, 'wss://relay.example', 'Olive', { localOnly: true, server: '' }, {
      status: () => {},
      knocks: (knocks) => seen.push(knocks),
      admitted: () => {},
      isReturning: () => null,
      failed: () => {},
    });
    await lobby.open();
    const socket = FakeSocket.made[0]!;
    socket.fire('open');
    const key = await roomKey(link);
    // 0x04 and 64 random bytes: the right shape, but not a point on P-256.
    const bogus = new Uint8Array(65);
    bogus[0] = 4;
    for (let i = 1; i < 65; i += 1) bogus[i] = (i * 37) % 251;
    for (let n = 0; n < 15; n += 1) {
      const data = await seal(key, 'to-host', { t: 'knock', name: `Junk ${n}`, publicKey: toBase64Url(bogus) });
      socket.fire('message', { data: JSON.stringify({ from: `g_junk${String(n).padStart(8, '0')}`, data }) });
    }
    await vi.advanceTimersByTimeAsync(50);
    expect(lobby.list()).toEqual([]);
    // A real knock still gets a place at the door.
    const real = await (await import('../../src/collab/rendezvous')).newExchange();
    socket.fire('message', { data: JSON.stringify({ from: 'g_realknocker1', data: await seal(key, 'to-host', { t: 'knock', name: 'Ada', publicKey: real.publicKey }) }) });
    await vi.waitFor(() => expect(lobby.list().map((knock) => knock.name)).toEqual(['Ada']));
    await lobby.close();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});

describe('the knocker’s side', () => {
  it('reads an offer that comes right behind the greeting, not before the greeting’s key exists', async () => {
    FakeSocket.made = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const rendezvous = await import('../../src/collab/rendezvous');
    const identity = await newOwnerIdentity();
    const link = newSessionLink(identity);
    const key = await rendezvous.roomKey(link);
    const statuses: string[] = [];
    await knock(link, 'wss://relay.example', { name: 'Gus' }, '', (status) => statuses.push(status.kind));
    const socket = FakeSocket.made[0]!;
    socket.fire('open');
    socket.fire('message', { data: JSON.stringify({ event: 'host', present: true }) });
    await vi.waitFor(() => expect(socket.sent).toHaveLength(1));
    const knocked = (await rendezvous.unseal(key, 'to-host', (JSON.parse(socket.sent[0]!) as { data: string }).data)) as { publicKey: string };

    const exchange = await rendezvous.newExchange();
    const pair = await exchange.pairWith(knocked.publicKey, link);
    const signature = await identity.sign(rendezvous.greetingStatement(link, knocked.publicKey, exchange.publicKey, 'Olive'));
    const seen = await rendezvous.seal(key, 'to-guest', { t: 'seen', owner: 'Olive', publicKey: exchange.publicKey, ownerKey: identity.publicKey, signature });
    const offer = await rendezvous.seal(key, 'to-guest', { t: 'offer', box: await rendezvous.seal(pair, 'to-guest', { invite: '1.AAAA' }) });
    // Back to back, as a busy page takes them off the socket.
    socket.fire('message', { data: JSON.stringify({ from: 'host', data: seen }) });
    socket.fire('message', { data: JSON.stringify({ from: 'host', data: offer }) });
    await vi.waitFor(() => expect(statuses).toContain('joining'));
    expect(statuses.indexOf('waiting')).toBeLessThan(statuses.indexOf('joining'));
    vi.unstubAllGlobals();
  });

  it('takes the new offer of an owner who lost the relay before hearing the answer, rather than waiting out the old one', async () => {
    FakeSocket.made = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const rendezvous = await import('../../src/collab/rendezvous');
    const identity = await newOwnerIdentity();
    const link = newSessionLink(identity);
    const key = await rendezvous.roomKey(link);
    // The first offer's connection never comes: the owner cancelled it when its relay dropped.
    const abandoned = vi.fn();
    const connected = { close: vi.fn() } as unknown as CollabTransport;
    vi.mocked(joinFromInvite)
      .mockImplementationOnce(async () => ({ replyCode: 'reply-1', transport: new Promise<CollabTransport>(() => {}), cancel: abandoned }))
      .mockImplementationOnce(async () => ({ replyCode: 'reply-2', transport: Promise.resolve(connected), cancel: () => {} }));
    const statuses: string[] = [];
    const knocking = await knock(link, 'wss://relay.example', { name: 'Gus' }, '', (status) => statuses.push(status.kind));
    let joined: CollabTransport | null | undefined;
    void knocking.transport.then((transport) => (joined = transport));
    const socket = FakeSocket.made[0]!;
    socket.fire('open');
    const hostIs = (present: boolean) => socket.fire('message', { data: JSON.stringify({ event: 'host', present }) });
    const fromHost = (data: string) => socket.fire('message', { data: JSON.stringify({ from: 'host', data }) });
    const knocks = async () => {
      const frames = await Promise.all(socket.sent.map(async (text) => rendezvous.unseal(key, 'to-host', (JSON.parse(text) as { data: string }).data)));
      return frames.filter((frame) => (frame as { t?: string }).t === 'knock') as { publicKey: string }[];
    };
    /** The owner greets the knock afresh and lets them in, as it does after a relay drop. */
    const letIn = async (invite: string) => {
      const [knocked] = await knocks();
      const exchange = await rendezvous.newExchange();
      const pair = await exchange.pairWith(knocked!.publicKey, link);
      const signature = await identity.sign(rendezvous.greetingStatement(link, knocked!.publicKey, exchange.publicKey, 'Olive'));
      fromHost(await rendezvous.seal(key, 'to-guest', { t: 'seen', owner: 'Olive', publicKey: exchange.publicKey, ownerKey: identity.publicKey, signature }));
      fromHost(await rendezvous.seal(key, 'to-guest', { t: 'offer', box: await rendezvous.seal(pair, 'to-guest', { invite }) }));
    };

    hostIs(true);
    await vi.waitFor(async () => expect(await knocks()).toHaveLength(1));
    await letIn('1.first');
    // Their answer goes, but the owner's relay drops before it arrives; the owner forgets the offer.
    await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
    hostIs(false);
    hostIs(true);
    await vi.waitFor(async () => expect(await knocks()).toHaveLength(2));
    await letIn('1.second');

    await vi.waitFor(() => expect(joined).toBe(connected));
    expect(abandoned).toHaveBeenCalled();
    expect(statuses).not.toContain('unavailable');
    vi.unstubAllGlobals();
  });
});

describe('the door, against squatters', () => {
  it('tells a knock the door is full rather than leaving it waiting, and ignores knocks from a socket it turned away', async () => {
    FakeSocket.made = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const rendezvous = await import('../../src/collab/rendezvous');
    const identity = await newOwnerIdentity();
    const link = newSessionLink(identity);
    const lobby = new HostLobby(link, identity, 'wss://relay.example', 'Olive', { localOnly: true, server: '' }, {
      status: () => {},
      knocks: () => {},
      admitted: () => {},
      isReturning: () => null,
      failed: () => {},
    });
    await lobby.open();
    const socket = FakeSocket.made[0]!;
    socket.fire('open');
    const key = await rendezvous.roomKey(link);
    const knockFrom = async (tag: string, name: string) => {
      const exchange = await rendezvous.newExchange();
      socket.fire('message', { data: JSON.stringify({ from: tag, data: await rendezvous.seal(key, 'to-host', { t: 'knock', name, publicKey: exchange.publicKey }) }) });
    };
    const tag = (n: number) => `g_${String(n).padStart(12, '0')}`;
    for (let n = 0; n < 12; n += 1) await knockFrom(tag(n), `Squatter ${n}`);
    await vi.waitFor(() => expect(lobby.list()).toHaveLength(12));

    // The thirteenth hears the door is full.
    await knockFrom(tag(12), 'Ada');
    await vi.waitFor(async () => {
      const toAda = socket.sent.map((text) => JSON.parse(text) as { to: string; data: string }).filter((frame) => frame.to === tag(12));
      expect(toAda).toHaveLength(1);
      expect(await rendezvous.unseal(key, 'to-guest', toAda[0]!.data)).toEqual({ t: 'busy' });
    });

    // Turned away, the same socket knocking again is ignored: it can't take its place back at once.
    await lobby.deny(tag(0));
    expect(lobby.list()).toHaveLength(11);
    await knockFrom(tag(0), 'Squatter 0');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(lobby.list()).toHaveLength(11);
    await lobby.close();
    vi.unstubAllGlobals();
  });
});

describe('what the owner says at the door', () => {
  it('stays inside the relay’s budget, so nothing it says is dropped there, and every greeting still goes', async () => {
    vi.useFakeTimers();
    FakeSocket.made = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const identity = await newOwnerIdentity();
    const lobby = new HostLobby(newSessionLink(identity), identity, 'wss://relay.example', 'Olive', { localOnly: true, server: '' }, {
      status: () => {},
      knocks: () => {},
      admitted: () => {},
      isReturning: () => null,
      failed: () => {},
    });
    await lobby.open();
    const socket = FakeSocket.made[0]!;
    socket.fire('open');
    const say = (lobby as unknown as { toGuest(id: string, data: string, busy?: boolean): void }).toGuest.bind(lobby);
    for (let i = 0; i < 20; i += 1) say(`g_busy${i}`, 'busy', true);
    for (let i = 0; i < 25; i += 1) say(`g_greet${i}`, 'seen');
    // At once: no more than the relay allows one socket.
    expect(socket.sent.length).toBeLessThanOrEqual(30);
    await vi.advanceTimersByTimeAsync(20_000);
    const to = socket.sent.map((text) => (JSON.parse(text) as { to: string }).to);
    // Every greeting went, ahead of the "busy" replies, and the excess "busy" replies were let go.
    for (let i = 0; i < 25; i += 1) expect(to).toContain(`g_greet${i}`);
    expect(to.filter((id) => id.startsWith('g_busy')).length).toBeLessThanOrEqual(20);
    await lobby.close();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});

describe('the owner’s door, when the owner’s clock steps back', () => {
  it('still says what it has to at once: the relay budget never refills by less than nothing', async () => {
    // Timers and `performance` run on; `Date` is stepped (time sync, a VM resuming, a change by hand).
    vi.useFakeTimers();
    FakeSocket.made = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const identity = await newOwnerIdentity();
    const lobby = new HostLobby(newSessionLink(identity), identity, 'wss://relay.example', 'Olive', { localOnly: true, server: '' }, {
      status: () => {},
      knocks: () => {},
      admitted: () => {},
      isReturning: () => null,
      failed: () => {},
    });
    await lobby.open();
    const socket = FakeSocket.made[0]!;
    socket.fire('open');
    const say = (lobby as unknown as { toGuest(id: string, data: string, busy?: boolean): void }).toGuest.bind(lobby);
    const to = () => socket.sent.map((text) => (JSON.parse(text) as { to: string }).to);
    say('g_before', 'seen');
    vi.setSystemTime(Date.now() - 60_000);
    // A minute back took the budget to minus 150: the greeting waited the minute, and the knocker
    // gave up on it after 30 s, told the door was busy.
    say('g_after', 'seen');
    expect(to()).toEqual(['g_before', 'g_after']);
    await lobby.close();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});

describe('a knock nobody greets', () => {
  it('says the door is busy after a while, rather than knocking for good', async () => {
    vi.useFakeTimers();
    FakeSocket.made = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const identity = await newOwnerIdentity();
    const statuses: string[] = [];
    await knock(newSessionLink(identity), 'wss://relay.example', { name: 'Gus' }, '', (status) => statuses.push(status.kind));
    const socket = FakeSocket.made[0]!;
    socket.fire('open');
    socket.fire('message', { data: JSON.stringify({ event: 'host', present: true }) });
    await vi.waitFor(() => expect(socket.sent).toHaveLength(1));
    // The owner's answer never comes (its "busy" was let go).
    await vi.advanceTimersByTimeAsync(GREETING_TIMEOUT_MS + 100);
    expect(statuses.at(-1)).toBe('busy');
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});
