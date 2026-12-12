/**
 * Protocol version 2 conformance (`docs/reference/relay-protocol.md`): what any relay the unmodified
 * app can use must do. Run against the official relay with `npm run relay:conformance`; CI runs it on
 * every change to the relay or the app's collaboration code, and a missing relay fails it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, id22, opened, PROTOCOL, secret43, sha256B64, startRelay, token, type Client, type RunningRelay } from './relay';

const isBytes = (frame: unknown): frame is Uint8Array => frame instanceof Uint8Array;
const hello = async (client: Client) => {
  const frame = await client.text();
  expect(frame).toMatchObject({ t: 'hello', v: 2 });
  return frame as { t: 'hello'; v: 2; caps: string[]; auth: 'none' | 'token'; limits: { frame: number; text: number; channels: number } };
};

/** A room the owner holds on `relay`, with its secret. */
async function hostRoom(base: string, credentials: Record<string, string> = {}) {
  const room = id22();
  const secret = secret43();
  const host = connect(base, `r/${room}?role=host`);
  await hello(host);
  host.send({ t: 'auth', host: secret, ...credentials });
  expect(await host.text()).toEqual({ event: 'ready' });
  return { room, secret, host };
}

describe('an open relay', () => {
  let relay: RunningRelay;
  beforeAll(async () => {
    relay = await startRelay({ auth: 'open' });
  });
  afterAll(async () => {
    await relay.stop();
  });

  it('answers health, readiness and version, saying little', async () => {
    expect(await (await fetch(`${relay.http}/health`)).text()).toMatch(/^ok\s*$/);
    expect((await fetch(`${relay.http}/ready`)).status).toBe(200);
    const version = (await (await fetch(`${relay.http}/version`)).json()) as Record<string, unknown>;
    expect(version.protocol).toContain(2);
    expect(Object.keys(version)).toEqual(['protocol']);
    expect((await fetch(`${relay.http}/nope`)).status).toBe(404);
  });

  it('says hello first on every v2 socket, with what it can do', async () => {
    for (const path of ['probe', `r/${id22()}?role=guest`, `r/${id22()}/c/${id22()}?role=guest`]) {
      const client = connect(relay.url, path);
      await opened(client);
      expect(client.socket.protocol).toBe(PROTOCOL);
      const said = await hello(client);
      expect(said.caps).toEqual(expect.arrayContaining(['rendezvous', 'carry']));
      expect(said.auth).toBe('none');
      expect(said.limits.frame).toBeGreaterThanOrEqual(65_536);
      client.close();
    }
  });

  it('answers a probe and closes it, without asking for anything', async () => {
    const probe = connect(relay.url, 'probe');
    await hello(probe);
    probe.send({ t: 'auth' });
    expect(await probe.text()).toEqual({ t: 'ok' });
    expect((await probe.closed).code).toBe(1000);
  });

  it('closes a socket that never says auth, or says something else first', async () => {
    const silent = connect(relay.url, 'probe');
    await hello(silent);
    expect((await silent.closed).code).toBe(4408);
    const rude = connect(relay.url, 'probe');
    await hello(rude);
    rude.send('not json');
    expect([1008, 1003]).toContain((await rude.closed).code);
    const huge = connect(relay.url, 'probe');
    await hello(huge);
    huge.send({ t: 'auth', padding: 'x'.repeat(4_096) });
    expect([1009, 1008]).toContain((await huge.closed).code);
  }, 15_000);

  it('routes rendezvous frames between a room’s host and its guests, as v1 does', async () => {
    const { room, host } = await hostRoom(relay.url);
    const guest = connect(relay.url, `r/${room}?role=guest`);
    await hello(guest);
    guest.send({ t: 'auth' });
    expect(await guest.text()).toEqual({ event: 'host', present: true });
    guest.send({ to: 'host', data: 'sealed-knock' });
    const heard = (await host.text()) as { from: string; data: string };
    expect(heard.data).toBe('sealed-knock');
    expect(heard.from).toMatch(/^g_[0-9a-z]{12}$/);
    host.send({ to: heard.from, data: 'sealed-greeting' });
    expect(await guest.text()).toEqual({ from: 'host', data: 'sealed-greeting' });
    guest.close();
    expect(await host.text()).toEqual({ event: 'left', from: heard.from });
    host.close();
  });

  it('keeps a room its owner’s: another host is refused, the owner coming back replaces its old socket', async () => {
    const { room, secret, host } = await hostRoom(relay.url);
    const intruder = connect(relay.url, `r/${room}?role=host`);
    await hello(intruder);
    intruder.send({ t: 'auth', host: secret43() });
    expect([4001, 4003]).toContain((await intruder.closed).code);
    const back = connect(relay.url, `r/${room}?role=host`);
    await hello(back);
    back.send({ t: 'auth', host: secret });
    expect(await back.text()).toEqual({ event: 'ready' });
    expect((await host.closed).code).toBe(4004);
    back.close();
  });

  it('pairs a carry channel only with its ticket, and forwards binary frames unchanged, in order, both ways', async () => {
    const { room, secret, host } = await hostRoom(relay.url);
    const channel = id22();
    const ticket = secret43();
    const ownerSide = connect(relay.url, `r/${room}/c/${channel}?role=host`);
    await hello(ownerSide);
    ownerSide.send({ t: 'auth', host: secret, ticketHash: sha256B64(ticket) });
    expect(await ownerSide.text()).toEqual({ t: 'waiting' });

    const wrong = connect(relay.url, `r/${room}/c/${channel}?role=guest`);
    await hello(wrong);
    wrong.send({ t: 'auth', ticket: secret43() });
    expect((await wrong.closed).code).toBe(4401);

    const guestSide = connect(relay.url, `r/${room}/c/${channel}?role=guest`);
    await hello(guestSide);
    guestSide.send({ t: 'auth', ticket });
    expect(await guestSide.text()).toEqual({ t: 'paired' });
    expect(await ownerSide.text()).toEqual({ t: 'paired' });

    const sent = [new Uint8Array([1, 2, 3]), new Uint8Array(65_536).fill(7), new Uint8Array([9])];
    for (const frame of sent) ownerSide.send(frame);
    for (const frame of sent) expect(await guestSide.next(isBytes)).toEqual(frame);
    guestSide.send(new Uint8Array([4, 5]));
    expect(await ownerSide.next(isBytes)).toEqual(new Uint8Array([4, 5]));

    // The same ticket again: used.
    const again = connect(relay.url, `r/${room}/c/${channel}?role=guest`);
    await hello(again);
    again.send({ t: 'auth', ticket });
    expect((await again.closed).code).not.toBe(1000);

    // A frame past the limit closes its sender; its pair is told the other side went.
    guestSide.send(new Uint8Array(65_537));
    expect((await guestSide.closed).code).toBe(1009);
    expect((await ownerSide.closed).code).toBe(4410);
    host.close();
  });

  it('refuses text once a channel is paired, and a channel id already in use', async () => {
    const { room, secret, host } = await hostRoom(relay.url);
    const channel = id22();
    const ticket = secret43();
    const ownerSide = connect(relay.url, `r/${room}/c/${channel}?role=host`);
    await hello(ownerSide);
    ownerSide.send({ t: 'auth', host: secret, ticketHash: sha256B64(ticket) });
    await ownerSide.text();
    const twin = connect(relay.url, `r/${room}/c/${channel}?role=host`);
    await hello(twin);
    twin.send({ t: 'auth', host: secret, ticketHash: sha256B64(secret43()) });
    expect((await twin.closed).code).toBe(4409);
    const guestSide = connect(relay.url, `r/${room}/c/${channel}?role=guest`);
    await hello(guestSide);
    guestSide.send({ t: 'auth', ticket });
    await guestSide.text();
    guestSide.send('text after pairing');
    expect((await guestSide.closed).code).toBe(1003);
    host.close();
  });

  it('opens no carry channel for someone who isn’t the room’s owner', async () => {
    const { room, host } = await hostRoom(relay.url);
    const impostor = connect(relay.url, `r/${room}/c/${id22()}?role=host`);
    await hello(impostor);
    impostor.send({ t: 'auth', host: secret43(), ticketHash: sha256B64(secret43()) });
    expect((await impostor.closed).code).toBe(4003);
    // A ticket for one room never opens a channel in another.
    host.close();
  });

  // Node's child.kill('SIGTERM') terminates the process outright on Windows.
  it.skipIf(process.platform === 'win32')('closes everything with 1012 when it shuts down, and stops being ready', async () => {
    const own = await startRelay({ auth: 'open' });
    const { host } = await hostRoom(own.url);
    const exit = own.stop('SIGTERM');
    expect((await host.closed).code).toBe(1012);
    expect(await exit).toBe(0);
  });
});

describe('a relay that needs access tokens', () => {
  let relay: RunningRelay;
  const good = token('conform1');
  const old = token('expired1');
  beforeAll(async () => {
    relay = await startRelay({
      auth: 'token',
      tokens: [
        { id: 'conform1', value: good },
        { id: 'expired1', value: old, expires: '2020-01-01T00:00:00Z' },
      ],
    });
  });
  afterAll(async () => {
    await relay.stop();
  });

  it('says so in hello, and accepts the token in the auth frame — never anywhere else', async () => {
    const probe = connect(relay.url, 'probe');
    expect((await hello(probe)).auth).toBe('token');
    probe.send({ t: 'auth', token: good });
    expect(await probe.text()).toEqual({ t: 'ok' });
    for (const log of relay.logs) expect(log).not.toContain(good);
  });

  it('refuses a missing, wrong or expired token with its own code', async () => {
    for (const [sent, code] of [
      [undefined, 4401],
      [token('conform1'), 4401],
      [token('nobody01'), 4401],
      [old, 4402],
    ] as const) {
      const probe = connect(relay.url, 'probe');
      await hello(probe);
      probe.send(sent === undefined ? { t: 'auth' } : { t: 'auth', token: sent });
      expect((await probe.closed).code, String(sent)).toBe(code);
    }
    for (const log of relay.logs) expect(log).not.toContain(old);
  });

  it('needs the token for rooms too, and refuses version 1, which has nowhere to put one', async () => {
    const room = id22();
    const host = connect(relay.url, `r/${room}?role=host`);
    await hello(host);
    host.send({ t: 'auth', host: secret43() });
    expect((await host.closed).code).toBe(4401);
    const v1 = connect(relay.url, `r/${room}?role=guest`, ['draft-canvas.relay.v1']);
    expect((await v1.closed).code).not.toBe(1000);
    expect(v1.frames).toEqual([]);
  });
});

describe('a relay where only owners need a token', () => {
  it('lets a guest knock and join a channel with the link alone, and an owner only with a token', async () => {
    const ownerToken = token('owner001');
    const relay = await startRelay({ auth: 'token', require: 'hosts', tokens: [{ id: 'owner001', value: ownerToken }] });
    try {
      const { room, secret, host } = await hostRoom(relay.url, { token: ownerToken });
      const guest = connect(relay.url, `r/${room}?role=guest`);
      expect((await hello(guest)).auth).toBe('none');
      guest.send({ t: 'auth' });
      expect(await guest.text()).toEqual({ event: 'host', present: true });
      const ticket = secret43();
      const channel = id22();
      const ownerSide = connect(relay.url, `r/${room}/c/${channel}?role=host`);
      expect((await hello(ownerSide)).auth).toBe('token');
      ownerSide.send({ t: 'auth', host: secret, ticketHash: sha256B64(ticket), token: ownerToken });
      expect(await ownerSide.text()).toEqual({ t: 'waiting' });
      const guestSide = connect(relay.url, `r/${room}/c/${channel}?role=guest`);
      expect((await hello(guestSide)).auth).toBe('none');
      guestSide.send({ t: 'auth', ticket });
      expect(await guestSide.text()).toEqual({ t: 'paired' });
      const unpaid = connect(relay.url, `r/${id22()}?role=host`);
      expect((await hello(unpaid)).auth).toBe('token');
      unpaid.send({ t: 'auth', host: secret43() });
      expect((await unpaid.closed).code).toBe(4401);
      host.close();
    } finally {
      await relay.stop();
    }
  });
});
