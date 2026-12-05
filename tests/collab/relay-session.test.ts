import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuestSession } from '../../src/collab/guestSession';
import { HostSession } from '../../src/collab/hostSession';
import { HostLobby, knock, type KnockStatus, type Knocking, type RelayAccess } from '../../src/collab/lobby';
import type { PeerView, Role } from '../../src/collab/protocol';
import { greetingStatement, newExchange, newOwnerIdentity, newSessionLink, roomKey, seal, unseal, type SessionLink } from '../../src/collab/rendezvous';
import { resetPolicyForTests, vetRelay } from '../../src/collab/relayPolicy';
import type { CollabTransport } from '../../src/collab/transport/types';
import { createDocument, createNode } from '../../src/document/factory';
import { addNodes, updateNode } from '../../src/document/operations';
import type { DraftDocument } from '../../src/document/types';
import { PRODUCT } from '../../src/product';
import { RelayDouble, type CarryFrame, type DoubleOptions } from './relayDouble';

const ENDPOINT = 'wss://relay.example.test';

function access(token?: string): RelayAccess {
  const vetted = vetRelay(ENDPOINT);
  if (!vetted.ok) throw new Error('not vetted');
  return token === undefined ? { endpoint: vetted.endpoint } : { endpoint: vetted.endpoint, token };
}

interface Owner {
  link: SessionLink;
  lobby: HostLobby;
  statuses: [string, string | undefined][];
  knocks: () => Knocking[];
  admitted: { transport: CollabTransport; role: Role; reuse?: string }[];
  failed: [string, string][];
}

let relay: RelayDouble;
let peerConnections = 0;

function startRelay(options: DoubleOptions = {}) {
  relay = new RelayDouble(options);
  vi.stubGlobal('WebSocket', relay.WebSocket);
}

beforeEach(() => {
  peerConnections = 0;
  // Any attempt at a peer-to-peer connection in a carried session is a fallback, and a failure.
  vi.stubGlobal(
    'RTCPeerConnection',
    class {
      constructor() {
        peerConnections += 1;
        throw new Error('A carried session must never make a peer connection.');
      }
    },
  );
  startRelay();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetPolicyForTests();
});

async function openOwner(relayAccess = access(), returning: (peer: string) => { role: Role; key: string } | null = () => null): Promise<Owner> {
  const identity = await newOwnerIdentity();
  const link = newSessionLink(identity, relayAccess.endpoint);
  let current: Knocking[] = [];
  const owner: Owner = { link, lobby: null as unknown as HostLobby, statuses: [], knocks: () => current, admitted: [], failed: [] };
  owner.lobby = new HostLobby(link, identity, relayAccess, 'Olive', { localOnly: true, server: '' }, {
    status: (status, problem) => owner.statuses.push([status, problem]),
    knocks: (knocks) => (current = [...knocks]),
    admitted: (transport, role, reuse) => owner.admitted.push({ transport, role, ...(reuse ? { reuse } : {}) }),
    isReturning: returning,
    failed: (name, reason) => owner.failed.push([name, reason]),
  });
  await owner.lobby.open();
  return owner;
}

async function knockAt(owner: Owner, name = 'Gus', relayAccess = access(), returning?: { peer: string; key: string }) {
  const statuses: KnockStatus[] = [];
  const handle = await knock(owner.link, relayAccess, { name, ...(returning ? { returning } : {}) }, '', (status) => statuses.push(status));
  return { handle, statuses };
}

/** Owner opens, one person knocks and is let in; both ends' transports. */
async function admitOne(options: { name?: string } = {}) {
  const owner = await openOwner();
  await vi.waitFor(() => expect(owner.statuses.at(-1)?.[0]).toBe('open'));
  const guest = await knockAt(owner, options.name);
  await vi.waitFor(() => expect(owner.knocks()).toHaveLength(1));
  await owner.lobby.allow(owner.knocks()[0]!.id, 'editor');
  const guestTransport = await guest.handle.transport;
  await vi.waitFor(() => expect(owner.admitted).toHaveLength(1));
  return { owner, guest, guestTransport: guestTransport!, ownerTransport: owner.admitted[0]!.transport };
}

function stateOf(transport: CollabTransport): Promise<string> {
  return new Promise((resolve) => {
    if (transport.state === 'open' || transport.state === 'closed') return resolve(transport.state);
    const off = transport.onState((state, reason) => {
      if (state === 'open' || state === 'closed') {
        off();
        resolve(state === 'closed' ? `closed:${reason}` : state);
      }
    });
  });
}

function closedReason(transport: CollabTransport): Promise<string | undefined> {
  return new Promise((resolve) => {
    if (transport.state === 'closed') return resolve(undefined);
    transport.onState((state, reason) => {
      if (state === 'closed') resolve(reason);
    });
  });
}

const textOf = (frames: CarryFrame[]) => frames.map((frame) => new TextDecoder('latin1').decode(frame.data)).join('');

describe('a session a custom relay carries', () => {
  it('runs end to end through the relay, encrypted, with nothing readable on the way', async () => {
    // A name long enough not to turn up by chance: ciphertext read as text spells "Gus" in about
    // one run in eighty.
    const { guestTransport, ownerTransport } = await admitOne({ name: 'Gustavo Pereira' });
    expect(guestTransport.kind).toBe('relay');
    expect(await stateOf(guestTransport)).toBe('open');
    expect(await stateOf(ownerTransport)).toBe('open');
    expect(guestTransport.binding).toBe(ownerTransport.binding);

    const heard: string[] = [];
    ownerTransport.onMessage((message) => heard.push(`owner:${message}`));
    guestTransport.onMessage((message) => heard.push(`guest:${message}`));
    guestTransport.send(JSON.stringify({ t: 'hello', secret: 'the guest’s diagram text' }), 'commit');
    ownerTransport.send(JSON.stringify({ t: 'commit', secret: 'the owner’s diagram text' }), 'commit');
    const big = 'x'.repeat(200_000);
    ownerTransport.send(JSON.stringify({ t: 'snapshot', big }), 'commit');
    await vi.waitFor(() => expect(heard).toHaveLength(3));
    // Each direction keeps its own order; the two directions race each other (each side seals on
    // its own, asynchronously), so which one is heard first is not something to assert.
    const ownerHeard = heard.filter((message) => message.startsWith('owner:'));
    const guestHeard = heard.filter((message) => message.startsWith('guest:'));
    expect(ownerHeard).toHaveLength(1);
    expect(ownerHeard[0]).toContain('the guest’s diagram text');
    expect(guestHeard).toHaveLength(2);
    expect(guestHeard[0]).toContain('the owner’s diagram text');
    expect(guestHeard[1]).toContain(big);

    // What the relay saw: ciphertext only — no content, no names, no roles.
    const seen = textOf(relay.carried) + relay.relayed.join('');
    for (const secret of ['diagram text', 'xxxxxxxxxx', 'Gustavo Pereira', 'Olive', 'editor', 'snapshot']) expect(seen).not.toContain(secret);
    // Every socket went to the relay; nothing else was asked, and no peer connection was tried.
    expect(relay.sockets.every((socket) => socket.url.href.startsWith(`${ENDPOINT}/`))).toBe(true);
    expect(peerConnections).toBe(0);
    // No access token was offered to a relay that didn't ask for one.
    expect(relay.auths.every((auth) => !('token' in auth))).toBe(true);
  });

  it('carries the engine’s own session: a copy arrives, and edits travel both ways', async () => {
    const { guestTransport, ownerTransport } = await admitOne();
    let ownerFile: DraftDocument = addNodes(createDocument('Shop'), [createNode({ id: 'n_a', type: 'service', text: 'Checkout', x: 0, y: 0 })]);
    let guestFile: DraftDocument | null = null;
    const host = new HostSession(
      { readFile: () => ownerFile, applyRemote: (next) => ((ownerFile = next), true), isBusy: () => false, appVersion: PRODUCT.version },
      { peers: (_peers: PeerView[]) => {}, presence: () => {} },
      { name: 'Olive' },
    );
    const guest = new GuestSession(
      {
        readFile: () => guestFile!,
        applyRemote: (file) => ((guestFile = file), true),
        isBusy: () => false,
        open: (file) => (guestFile = file),
        setAccess: () => {},
        appVersion: PRODUCT.version,
        name: 'Gus',
      },
      { status: () => {}, joined: () => {}, peers: () => {}, presence: () => {}, presenter: () => {}, rejected: () => {}, unconfirmed: () => {}, tooLarge: () => {} },
    );
    host.attach(ownerTransport, { role: 'editor' });
    guest.connect(guestTransport);
    await vi.waitFor(() => expect(guestFile?.nodes.map((node) => node.text)).toEqual(['Checkout']));

    guestFile = updateNode(guestFile!, 'n_a', { text: 'Checkout service' });
    guest.localChanged();
    await vi.waitFor(() => expect(ownerFile.nodes[0]!.text).toBe('Checkout service'));

    ownerFile = addNodes(ownerFile, [createNode({ id: 'n_b', type: 'database', text: 'Orders', x: 200, y: 0 })]);
    host.commitLocal();
    await vi.waitFor(() => expect(guestFile!.nodes.map((node) => node.text).sort()).toEqual(['Checkout service', 'Orders']));
    expect(textOf(relay.carried)).not.toContain('Orders');
    guest.leave();
    host.end();
  });

  it('lets someone in whose leaving the door reaches the owner before their pairing does', async () => {
    // The guest is paired, closes its knock and is gone from the door before the owner's channel
    // hears "paired". Taken as walking away, that cancelled the channel the guest had just joined:
    // the guest was dropped before the owner's welcome and knocked again as a stranger.
    startRelay({ pairedToHostAfterMs: 50 });
    const owner = await openOwner();
    await vi.waitFor(() => expect(owner.statuses.at(-1)?.[0]).toBe('open'));
    const guest = await knockAt(owner);
    await vi.waitFor(() => expect(owner.knocks()).toHaveLength(1));
    await owner.lobby.allow(owner.knocks()[0]!.id, 'editor');
    const guestTransport = (await guest.handle.transport)!;
    await vi.waitFor(() => expect(owner.admitted).toHaveLength(1));
    expect(await stateOf(guestTransport)).toBe('open');
    expect(await stateOf(owner.admitted[0]!.transport)).toBe('open');
    expect(owner.failed).toEqual([]);
    expect(owner.knocks()).toEqual([]);
    await owner.lobby.close();
  });

  it('asks for an access token only when the relay does, and says why it can’t continue without one', async () => {
    startRelay({ auth: 'token', tokens: ['dcr_good'], expired: ['dcr_old'] });
    const missing = await openOwner(access());
    await vi.waitFor(() => expect(missing.statuses.at(-1)).toEqual(['unavailable', 'needs-token']));

    const wrong = await openOwner(access('dcr_wrong'));
    await vi.waitFor(() => expect(wrong.statuses.at(-1)).toEqual(['unavailable', 'unauthorized']));

    const expired = await openOwner(access('dcr_old'));
    await vi.waitFor(() => expect(expired.statuses.at(-1)).toEqual(['unavailable', 'token-expired']));

    const good = await openOwner(access('dcr_good'));
    await vi.waitFor(() => expect(good.statuses.at(-1)?.[0]).toBe('open'));
    // Nobody retries forever against a relay that said no for good.
    const sockets = relay.sockets.length;
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(relay.sockets.length).toBe(sockets);
    for (const owner of [missing, wrong, expired, good]) await owner.lobby.close();
  });

  it('refuses a relay that can’t carry sessions, or isn’t a relay at all, and never falls back', async () => {
    startRelay({ caps: ['rendezvous'] });
    // The owner hears at once, before a link exists to send anyone.
    const owner = await openOwner();
    await vi.waitFor(() => expect(owner.statuses.at(-1)).toEqual(['unavailable', 'no-carry']));
    expect(owner.statuses.some(([status]) => status === 'open')).toBe(false);
    // Someone holding an old link is told too, and nothing else is tried.
    const guest = await knockAt(owner);
    expect(await guest.handle.transport).toBeNull();
    expect(guest.statuses.at(-1)).toEqual({ kind: 'unavailable', problem: 'no-carry' });
    expect(peerConnections).toBe(0);
    await owner.lobby.close();
  });
});

describe('a hostile relay', () => {
  async function liveWith(carry: DoubleOptions['carry']) {
    startRelay({ carry });
    const both = await admitOne();
    await stateOf(both.guestTransport);
    return both;
  }

  /** The n-th owner → guest data frame (after both confirms), so confirms pass and data is attacked. */
  function afterConfirm(attack: (frame: CarryFrame, held: Uint8Array[]) => Uint8Array[]) {
    let ownerFrames = 0;
    const held: Uint8Array[] = [];
    return (frame: CarryFrame) => {
      if (frame.from !== 'host') return [frame.data];
      ownerFrames += 1;
      return ownerFrames === 1 ? [frame.data] : attack(frame, held);
    };
  }

  async function attacked(carry: DoubleOptions['carry']) {
    const { guestTransport, ownerTransport } = await liveWith(carry);
    const reason = closedReason(guestTransport);
    for (let i = 0; i < 3; i += 1) ownerTransport.send(JSON.stringify({ t: 'commit', n: i }), 'commit');
    return reason;
  }

  it('can’t tamper with a frame', async () => {
    const reason = await attacked(
      afterConfirm((frame) => {
        const tampered = frame.data.slice();
        tampered[10]! ^= 0x40;
        return [tampered];
      }),
    );
    expect(await reason).toBe('protocol');
  });

  it('can’t replay or duplicate a frame', async () => {
    expect(await attacked(afterConfirm((frame) => [frame.data, frame.data]))).toBe('protocol');
  });

  it('can’t drop a frame without the next one failing', async () => {
    let dropped = false;
    expect(
      await attacked(
        afterConfirm((frame) => {
          if (dropped) return [frame.data];
          dropped = true;
          return [];
        }),
      ),
    ).toBe('protocol');
  });

  it('can’t reorder frames', async () => {
    expect(
      await attacked(
        afterConfirm((frame, held) => {
          if (held.length === 0) {
            held.push(frame.data);
            return [];
          }
          return [frame.data, held.shift()!];
        }),
      ),
    ).toBe('protocol');
  });

  it('can’t inject a frame of its own', async () => {
    expect(await attacked(afterConfirm((frame) => [new Uint8Array([2, ...new Array(40).fill(7)]), frame.data]))).toBe('protocol');
  });

  it('can’t pair someone with another person’s channel: neither side ever opens', async () => {
    let firstChannel = '';
    startRelay({ pairInto: (_room, channel) => (firstChannel ||= channel) });
    const owner = await openOwner();
    await vi.waitFor(() => expect(owner.statuses.at(-1)?.[0]).toBe('open'));
    const first = await knockAt(owner, 'Ada');
    await vi.waitFor(() => expect(owner.knocks()).toHaveLength(1));
    await owner.lobby.allow(owner.knocks()[0]!.id, 'editor');
    const firstTransport = (await first.handle.transport)!;
    await stateOf(firstTransport);

    // A second person is let in; the relay pairs them into the first person's channel instead.
    const second = await knockAt(owner, 'Bob');
    await vi.waitFor(() => expect(owner.knocks()).toHaveLength(1));
    // Not awaited: the owner's side of Bob's own channel is never paired, and waits for him until
    // the answer timeout (Bob leaving the door is how he went to a channel, not walking away).
    void owner.lobby.allow(owner.knocks()[0]!.id, 'editor');
    const secondTransport = await second.handle.transport;
    expect(secondTransport).not.toBeNull();
    // Their keys are for their own channel: what reaches the wrong owner side never opens, and the
    // relay's lie ends the connection rather than joining two strangers.
    expect(await stateOf(secondTransport!)).toMatch(/^closed/);
    expect(owner.admitted).toHaveLength(1);
    await owner.lobby.close();
  });

  it('can’t greet a knocker as the owner, even holding the link', async () => {
    // The relay operator has the link, so it can read the knock: it drops the owner's real greeting and
    // sends a perfectly formed one of its own, for the knocker's real key — signed by a key that isn't
    // the owner's. Only the link's owner fingerprint stands in its way.
    let link: SessionLink | null = null;
    let knockerKey = '';
    startRelay({
      rendezvous: (_from, to, data) => {
        if (!link) return data;
        if (to === 'host') {
          void roomKey(link).then(async (key) => {
            const opened = (await unseal(key, 'to-host', data)) as { publicKey?: string } | null;
            if (opened?.publicKey) knockerKey = opened.publicKey;
          });
          return data;
        }
        void (async () => {
          await vi.waitFor(() => expect(knockerKey).not.toBe(''));
          const impostor = await newOwnerIdentity();
          const exchange = await newExchange();
          const key = await roomKey(link!);
          const signature = await impostor.sign(greetingStatement(link!, knockerKey, exchange.publicKey, 'Olive'));
          relay.injectToGuest(link!.room, to, await seal(key, 'to-guest', { t: 'seen', owner: 'Olive', publicKey: exchange.publicKey, ownerKey: impostor.publicKey, signature }));
        })();
        return null;
      },
    });
    const owner = await openOwner();
    link = owner.link;
    await vi.waitFor(() => expect(owner.statuses.at(-1)?.[0]).toBe('open'));
    const guest = await knockAt(owner);
    await vi.waitFor(() => expect(owner.knocks()).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(guest.statuses.some((status) => status.kind === 'waiting' || status.kind === 'joining')).toBe(false);
    guest.handle.cancel();
    await owner.lobby.close();
  });

  it('can’t replay a returning collaborator’s knock to be let straight in again', async () => {
    const place = { role: 'editor' as Role, key: 'k'.repeat(43) };
    const knocks: { from: string; data: string }[] = [];
    startRelay({
      rendezvous: (from, to, data) => {
        if (to === 'host') knocks.push({ from, data });
        return data;
      },
    });
    const owner = await openOwner(access(), (peer) => (peer === 'p_back' ? place : null));
    await vi.waitFor(() => expect(owner.statuses.at(-1)?.[0]).toBe('open'));
    const back = await knockAt(owner, 'Gus', access(), { peer: 'p_back', key: place.key });
    // Let straight back in, without the owner being asked.
    expect(await back.handle.transport).not.toBeNull();
    await vi.waitFor(() => expect(owner.admitted).toHaveLength(1));
    expect(owner.admitted[0]!.reuse).toBe('p_back');

    // The relay replays that captured knock under a fresh tag: it is only an ordinary knock now.
    relay.injectToHost(owner.link.room, 'g_replayed000', knocks[0]!.data);
    await vi.waitFor(() => expect(owner.knocks()).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(owner.admitted).toHaveLength(1);
    await owner.lobby.close();
  });
});

describe('when the relay goes away', () => {
  it('ends the carried connection, gets the room back when the relay returns, and lets people in again', async () => {
    const { owner, guestTransport } = await admitOne();
    await stateOf(guestTransport);
    const lost = closedReason(guestTransport);
    relay.restart();
    expect(await lost).toBe('connection-lost');
    // The owner's waiting room comes back on its own (jittered, about a second) and reclaims the room.
    await vi.waitFor(() => expect(owner.statuses.at(-1)?.[0]).toBe('open'), { timeout: 4_000 });
    const again = await knockAt(owner, 'Gus');
    await vi.waitFor(() => expect(owner.knocks()).toHaveLength(1));
    await owner.lobby.allow(owner.knocks()[0]!.id, 'editor');
    const transport = await again.handle.transport;
    expect(await stateOf(transport!)).toBe('open');
    expect(peerConnections).toBe(0);
    await owner.lobby.close();
  });
});
