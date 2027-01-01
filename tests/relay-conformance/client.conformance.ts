/**
 * The app's own collaboration code against the official relay, over real sockets: the knock, the
 * owner letting someone in, the end-to-end encrypted carry channel, the engine's session on top of
 * it, and a relay that restarts under a live session. Nothing here is a double.
 */
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { GuestSession } from '../../src/collab/guestSession';
import { HostSession } from '../../src/collab/hostSession';
import { HostLobby, knock, type Knocking, type RelayAccess } from '../../src/collab/lobby';
import type { Role } from '../../src/collab/protocol';
import { resetPolicyForTests, vetRelay } from '../../src/collab/relayPolicy';
import { newOwnerIdentity, newSessionLink } from '../../src/collab/rendezvous';
import type { CollabTransport } from '../../src/collab/transport/types';
import { createDocument, createNode } from '../../src/document/factory';
import { addNodes, updateNode } from '../../src/document/operations';
import type { DraftDocument } from '../../src/document/types';
import { PRODUCT } from '../../src/product';
import { startRelay, token, type RunningRelay } from './relay';

/**
 * Node's WebSocket, giving each message a task of its own, as every browser does. Node gives all that
 * arrived in one packet at once, so whoever starts listening on hearing one message misses the next:
 * the app's side of a channel never heard the owner's confirm when it came right behind `paired`, and
 * stayed `connecting`. That happened only on a busy machine, and never in a browser.
 */
class BrowserLikeWebSocket extends WebSocket {
  private waiting: Event[] = [];

  override dispatchEvent(event: Event): boolean {
    this.waiting.push(event);
    if (this.waiting.length === 1) setImmediate(() => this.next());
    return true;
  }

  private next(): void {
    super.dispatchEvent(this.waiting[0]!);
    this.waiting.shift();
    if (this.waiting.length > 0) setImmediate(() => this.next());
  }
}
beforeAll(() => {
  vi.stubGlobal('WebSocket', BrowserLikeWebSocket);
});
afterAll(() => {
  vi.unstubAllGlobals();
});

/**
 * The relay behind a network that holds what it sends the one who knocks for a moment, then delivers it
 * all in one packet. Not what it sends the owner, who has then confirmed before the other hears `paired`.
 */
async function inBursts(url: string): Promise<{ url: string; stop: () => void }> {
  const open = new Set<Socket>();
  const server = createServer((near) => {
    const far = connect(Number(new URL(url).port), '127.0.0.1');
    let held: Buffer[] = [];
    let slow = false;
    near.once('data', (request) => (slow = request.toString().includes('role=guest')));
    far.on('data', (chunk) => {
      if (!slow) return void near.write(chunk);
      if (held.push(chunk as Buffer) > 1) return;
      setTimeout(() => {
        near.write(Buffer.concat(held));
        held = [];
      }, 40);
    });
    near.pipe(far);
    for (const socket of [near, far]) {
      open.add(socket.setNoDelay(true));
      socket.on('error', () => {});
      socket.on('close', () => [near, far].forEach((end) => end.destroy()));
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () => {
      server.close();
      for (const socket of open) socket.destroy();
    },
  };
}

let relays: RunningRelay[] = [];
afterEach(async () => {
  for (const relay of relays) await relay.stop().catch(() => {});
  relays = [];
  resetPolicyForTests();
});

function access(url: string, withToken?: string): RelayAccess {
  const vetted = vetRelay(url);
  if (!vetted.ok) throw new Error(vetted.message);
  return withToken ? { endpoint: vetted.endpoint, token: withToken } : { endpoint: vetted.endpoint };
}

async function owner(relayAccess: RelayAccess, returning: (peer: string) => { role: Role; key: string } | null = () => null) {
  const identity = await newOwnerIdentity();
  const link = newSessionLink(identity, relayAccess.endpoint);
  let knocks: Knocking[] = [];
  const statuses: [string, string | undefined][] = [];
  const admitted: { transport: CollabTransport; role: Role; reuse?: string }[] = [];
  const lobby = new HostLobby(link, identity, relayAccess, 'Olive', { localOnly: true, server: '' }, {
    status: (status, problem) => statuses.push([status, problem]),
    knocks: (next) => (knocks = [...next]),
    admitted: (transport, role, reuse) => admitted.push({ transport, role, ...(reuse ? { reuse } : {}) }),
    isReturning: returning,
    failed: () => {},
  });
  await lobby.open();
  await vi.waitFor(() => expect(statuses.at(-1)?.[0]).toBe('open'), { timeout: 10_000 });
  return { link, lobby, statuses, admitted, knocks: () => knocks };
}

function sessions(guestTransport: CollabTransport, ownerTransport: CollabTransport, start: DraftDocument) {
  const files = { owner: start, guest: null as DraftDocument | null };
  const status: string[] = [];
  const host = new HostSession(
    { readFile: () => files.owner, applyRemote: (next) => ((files.owner = next), true), isBusy: () => false, appVersion: PRODUCT.version },
    { peers: () => {}, presence: () => {} },
    { name: 'Olive' },
  );
  const guest = new GuestSession(
    { readFile: () => files.guest!, applyRemote: (next) => ((files.guest = next), true), isBusy: () => false, open: (next) => (files.guest = next), setAccess: () => {}, appVersion: PRODUCT.version, name: 'Gus' },
    { status: (next) => status.push(next), joined: () => {}, peers: () => {}, presence: () => {}, presenter: () => {}, rejected: () => {}, unconfirmed: () => {}, tooLarge: () => {} },
  );
  host.attach(ownerTransport, { role: 'editor' });
  guest.connect(guestTransport);
  return { host, guest, files, status };
}

describe('the app through the official relay', () => {
  it('knocks, is let in, and edits together, end to end encrypted, with a relay that needs a token', async () => {
    const value = token('client01');
    const relay = await startRelay({ auth: 'token', tokens: [{ id: 'client01', value }] });
    relays.push(relay);
    const room = await owner(access(relay.url, value));
    const knocking = await knock(room.link, access(relay.url, value), { name: 'Gus' }, '', () => {});
    await vi.waitFor(() => expect(room.knocks()).toHaveLength(1), { timeout: 10_000 });
    await room.lobby.allow(room.knocks()[0]!.id, 'editor');
    const guestTransport = (await knocking.transport)!;
    await vi.waitFor(() => expect(room.admitted).toHaveLength(1), { timeout: 10_000 });
    expect(guestTransport.kind).toBe('relay');

    const start = addNodes(createDocument('Shop'), [createNode({ id: 'n_a', type: 'service', text: 'Checkout', x: 0, y: 0 })]);
    const live = sessions(guestTransport, room.admitted[0]!.transport, start);
    await vi.waitFor(() => expect(live.files.guest?.nodes[0]?.text).toBe('Checkout'), { timeout: 10_000 });
    expect(guestTransport.binding).toBe(room.admitted[0]!.transport.binding);

    live.files.guest = updateNode(live.files.guest!, 'n_a', { text: 'Checkout service' });
    live.guest.localChanged();
    await vi.waitFor(() => expect(live.files.owner.nodes[0]!.text).toBe('Checkout service'), { timeout: 10_000 });
    // A large change crosses too: a few megabytes of shapes, chunked into dozens of encrypted frames,
    // within the diagram's own limit on shapes.
    live.files.owner = addNodes(live.files.owner, Array.from({ length: 3_000 }, (_, i) => createNode({ id: `n_${i}`, type: 'service', text: `Service ${i} ${'x'.repeat(900)}`, x: i, y: 0 })));
    live.host.commitLocal();
    await vi.waitFor(() => expect(live.files.guest!.nodes.length).toBe(3_001), { timeout: 20_000 });

    // The relay logged nothing it shouldn't have.
    for (const line of relay.logs) {
      expect(line).not.toContain(value);
      expect(line).not.toContain('Checkout');
      expect(line).not.toContain(room.link.room);
      expect(line).not.toContain(room.link.secret);
    }
    live.guest.leave();
    live.host.end();
    await room.lobby.close();
  }, 60_000);

  it('opens when the relay’s messages arrive together', async () => {
    const relay = await startRelay({ auth: 'open' });
    relays.push(relay);
    const network = await inBursts(relay.url);
    try {
      const room = await owner(access(network.url));
      const knocking = await knock(room.link, access(network.url), { name: 'Gus' }, '', () => {});
      await vi.waitFor(() => expect(room.knocks()).toHaveLength(1), { timeout: 10_000 });
      await room.lobby.allow(room.knocks()[0]!.id, 'editor');
      const transport = (await knocking.transport)!;
      await vi.waitFor(() => expect(transport.state).toBe('open'), { timeout: 5_000 });
      await vi.waitFor(() => expect(room.admitted[0]?.transport.state).toBe('open'), { timeout: 5_000 });
      transport.close();
      await room.lobby.close();
    } finally {
      network.stop();
    }
  }, 30_000);

  it('gets the room back after the relay restarts, and lets the returning collaborator straight back in', async () => {
    const first = await startRelay({ auth: 'open' });
    const port = Number(new URL(first.url).port);
    relays.push(first);
    let place: { role: Role; key: string } | null = null;
    const room = await owner(access(first.url), (peer) => (peer === 'p_back' ? place : null));
    const knocking = await knock(room.link, access(first.url), { name: 'Gus' }, '', () => {});
    await vi.waitFor(() => expect(room.knocks()).toHaveLength(1), { timeout: 10_000 });
    await room.lobby.allow(room.knocks()[0]!.id, 'editor');
    const transport = (await knocking.transport)!;
    await vi.waitFor(() => expect(transport.state).toBe('open'), { timeout: 10_000 });
    const lost = new Promise<string | undefined>((done) => transport.onState((state, reason) => state === 'closed' && done(reason)));

    await first.stop();
    expect(await lost).toBe('connection-lost');
    const again = await startRelay({ auth: 'open', port });
    relays.push(again);
    await vi.waitFor(() => expect(room.statuses.at(-1)?.[0]).toBe('open'), { timeout: 15_000 });

    place = { role: 'editor', key: 'k'.repeat(43) };
    const back = await knock(room.link, access(again.url), { name: 'Gus', returning: { peer: 'p_back', key: place.key } }, '', () => {});
    const returned = await back.transport;
    expect(returned).not.toBeNull();
    await vi.waitFor(() => expect(room.admitted.at(-1)?.reuse).toBe('p_back'), { timeout: 10_000 });
    returned!.close();
    await room.lobby.close();
  }, 60_000);

  it('says why when the relay refuses, and stops asking', async () => {
    const relay = await startRelay({ auth: 'token', tokens: [{ id: 'client02', value: token('client02') }] });
    relays.push(relay);
    const identity = await newOwnerIdentity();
    const relayAccess = access(relay.url, token('client02'));
    const statuses: [string, string | undefined][] = [];
    const lobby = new HostLobby(newSessionLink(identity, relayAccess.endpoint), identity, relayAccess, 'Olive', { localOnly: true, server: '' }, {
      status: (status, problem) => statuses.push([status, problem]),
      knocks: () => {},
      admitted: () => {},
      isReturning: () => null,
      failed: () => {},
    });
    await lobby.open();
    await vi.waitFor(() => expect(statuses.at(-1)).toEqual(['unavailable', 'unauthorized']), { timeout: 10_000 });
    await lobby.close();
  });
});
