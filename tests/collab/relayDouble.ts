/**
 * An in-memory relay that speaks protocol version 2 (`docs/reference/relay-protocol.md`), for tests that
 * run a whole knock, admission and carried session without a network — and that can be told to
 * misbehave the way a hostile relay operator could: tamper with, drop, duplicate, reorder or splice
 * frames, pair the wrong sockets, or rewrite what passes through rendezvous.
 *
 * It is a test double, not a second relay: the production relay is `relay/`, held to the same
 * behaviour by `tests/relay-conformance/`.
 */
import { createHash } from 'node:crypto';

const PROTOCOL = 'draft-canvas.relay.v2';

type Kind = 'rendezvous' | 'carry' | 'probe';
type Role = 'host' | 'guest';

export interface CarryFrame {
  from: Role;
  room: string;
  channel: string;
  data: Uint8Array;
}

export interface DoubleOptions {
  auth?: 'none' | 'token';
  /** Valid tokens when `auth` is `token`. */
  tokens?: string[];
  /** Tokens that were valid and have expired. */
  expired?: string[];
  caps?: string[];
  /** What the relay forwards for one carry frame: the frame, nothing, or anything else. */
  carry?: (frame: CarryFrame) => Uint8Array[];
  /** What the relay forwards for one rendezvous `data`, or `null` to drop it. */
  rendezvous?: (from: string, to: string, data: string, room: string) => string | null;
  /** Which channel a guest side is paired into (a relay pairing the wrong people). */
  pairInto?: (room: string, channel: string) => string;
  /**
   * How long the owner's channel socket takes to hear it is paired (and anything after) once the
   * guest's has. A real relay tells both at once, but they are different sockets, and what the guest
   * does next (closing its knock, which the owner hears as "left") can reach the owner first.
   */
  pairedToHostAfterMs?: number;
}

interface Room {
  ownerDigest: string | null;
  host: DoubleSocket | null;
  guests: Map<string, DoubleSocket>;
  channels: Map<string, { host: DoubleSocket; ticketHash: string; guest: DoubleSocket | null; used: boolean }>;
}

const sha = (text: string) => createHash('sha256').update(text).digest('base64url');
const hex = (text: string) => createHash('sha256').update(text).digest('hex');

export class DoubleSocket extends EventTarget {
  readyState = 0;
  bufferedAmount = 0;
  protocol = '';
  binaryType: BinaryType = 'blob';
  readonly url: URL;
  readonly protocols: string[];
  kind: Kind | null = null;
  role: Role = 'guest';
  room = '';
  channel = '';
  tag = '';
  authed = false;
  peer: DoubleSocket | null = null;
  private readonly relay: RelayDouble;

  constructor(relay: RelayDouble, url: string, protocols: string[]) {
    super();
    this.relay = relay;
    this.url = new URL(url);
    this.protocols = protocols;
    queueMicrotask(() => relay.accept(this));
  }

  send(data: string | ArrayBufferView): void {
    if (this.readyState !== 1) throw new Error('not open');
    const payload = typeof data === 'string' ? data : new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    queueMicrotask(() => this.relay.receive(this, payload));
  }

  close(code = 1000, reason = ''): void {
    if (this.readyState >= 2) return;
    this.relay.departed(this);
    this.finish(code, reason);
  }

  /** Frames held back by `holdFor`, in the order the relay sent them. */
  private held: (string | Uint8Array)[] | null = null;

  /**
   * Delays everything this socket receives for `ms`, keeping its order: a slow link, not a reordering.
   * Let go one task per frame, as a browser dispatches them.
   */
  holdFor(ms: number): void {
    this.held ??= [];
    const release = () => {
      const next = this.held?.shift();
      if (next === undefined) {
        this.held = null;
        return;
      }
      if (this.readyState === 1) this.dispatchEvent(new MessageEvent('message', { data: typeof next === 'string' ? next : next.slice().buffer }));
      setTimeout(release, 0);
    };
    setTimeout(release, ms);
  }

  /** From the relay's side. */
  deliver(data: string | Uint8Array): void {
    if (this.readyState !== 1) return;
    if (this.held) {
      this.held.push(data);
      return;
    }
    const event = new MessageEvent('message', { data: typeof data === 'string' ? data : data.slice().buffer });
    queueMicrotask(() => {
      if (this.readyState === 1) this.dispatchEvent(event);
    });
  }

  shut(code: number, reason = ''): void {
    if (this.readyState >= 2) return;
    this.relay.departed(this);
    this.finish(code, reason);
  }

  opened(): void {
    this.readyState = 1;
    this.protocol = PROTOCOL;
    this.dispatchEvent(new Event('open'));
  }

  private finish(code: number, reason: string): void {
    this.readyState = 3;
    const event = Object.assign(new Event('close'), { code, reason, wasClean: true });
    queueMicrotask(() => this.dispatchEvent(event));
  }
}

export class RelayDouble {
  readonly sockets: DoubleSocket[] = [];
  /** Every `auth` frame a client sent, as parsed: what a relay operator would see. */
  readonly auths: Record<string, unknown>[] = [];
  /** Every carry frame the relay saw: ciphertext only, if the app is right. */
  readonly carried: CarryFrame[] = [];
  /** Every rendezvous `data` the relay saw. */
  readonly relayed: string[] = [];
  readonly options: DoubleOptions;
  private rooms = new Map<string, Room>();
  private guestCount = 0;

  constructor(options: DoubleOptions = {}) {
    this.options = options;
  }

  readonly factory = (url: string, protocols: string[]): DoubleSocket => {
    const socket = new DoubleSocket(this, url, protocols);
    this.sockets.push(socket);
    return socket;
  };

  /** A `WebSocket` constructor that opens sockets on this relay, for `vi.stubGlobal`. */
  get WebSocket(): unknown {
    const factory = this.factory;
    return class {
      constructor(url: string, protocols: string[]) {
        return factory(url, protocols);
      }
    };
  }

  /** Forgets every room and closes every socket, as a relay restarting does. */
  restart(): void {
    for (const socket of [...this.sockets]) socket.shut(1012, 'restarting');
    this.rooms.clear();
  }

  open(kind: Kind, role?: Role): DoubleSocket[] {
    return this.sockets.filter((socket) => socket.readyState === 1 && socket.kind === kind && (role === undefined || socket.role === role));
  }

  accept(socket: DoubleSocket): void {
    if (socket.protocols.length !== 1 || socket.protocols[0] !== PROTOCOL) return socket.shut(1006);
    const path = socket.url.pathname;
    const role = socket.url.searchParams.get('role');
    let match: RegExpExecArray | null;
    if (path.endsWith('/probe')) socket.kind = 'probe';
    else if ((match = /\/r\/([A-Za-z0-9_-]{22})\/c\/([A-Za-z0-9_-]{22})$/.exec(path))) {
      socket.kind = 'carry';
      socket.room = match[1]!;
      socket.channel = match[2]!;
    } else if ((match = /\/r\/([A-Za-z0-9_-]{22})$/.exec(path))) {
      socket.kind = 'rendezvous';
      socket.room = match[1]!;
    } else return socket.shut(1006);
    if (socket.kind !== 'probe') {
      if (role !== 'host' && role !== 'guest') return socket.shut(1006);
      socket.role = role;
    }
    socket.opened();
    const auth = this.options.auth ?? 'none';
    socket.deliver(JSON.stringify({ t: 'hello', v: 2, caps: this.options.caps ?? ['rendezvous', 'carry'], auth, limits: { frame: 65_536, text: 17_408, channels: 12 } }));
  }

  receive(socket: DoubleSocket, data: string | Uint8Array): void {
    if (socket.readyState !== 1) return;
    if (!socket.authed) {
      if (typeof data !== 'string') return socket.shut(1003, 'binary');
      let auth: Record<string, unknown>;
      try {
        auth = JSON.parse(data) as Record<string, unknown>;
      } catch {
        return socket.shut(1008, 'invalid');
      }
      this.auths.push(auth);
      if (auth.t !== 'auth') return socket.shut(1008, 'invalid');
      if ((this.options.auth ?? 'none') === 'token') {
        if (typeof auth.token === 'string' && this.options.expired?.includes(auth.token)) return socket.shut(4402, 'token-expired');
        if (typeof auth.token !== 'string' || !(this.options.tokens ?? []).includes(auth.token)) return socket.shut(4401, 'unauthorized');
      }
      socket.authed = true;
      return this.admit(socket, auth);
    }
    if (socket.kind === 'carry') {
      if (typeof data === 'string') return socket.shut(1003, 'binary');
      if (!socket.peer) return;
      const frame: CarryFrame = { from: socket.role, room: socket.room, channel: socket.channel, data };
      this.carried.push(frame);
      for (const out of this.options.carry ? this.options.carry(frame) : [data]) socket.peer.deliver(out);
      return;
    }
    if (socket.kind !== 'rendezvous' || typeof data !== 'string') return;
    const { to, data: body } = JSON.parse(data) as { to: string; data: string };
    this.relayed.push(body);
    const room = this.rooms.get(socket.room);
    if (!room) return;
    const from = socket.role === 'host' ? 'host' : socket.tag;
    const passed = this.options.rendezvous ? this.options.rendezvous(from, to, body, socket.room) : body;
    if (passed === null) return;
    const target = socket.role === 'host' ? room.guests.get(to) : room.host;
    target?.deliver(JSON.stringify({ from, data: passed }));
  }

  private room(id: string): Room {
    let room = this.rooms.get(id);
    if (!room) {
      room = { ownerDigest: null, host: null, guests: new Map(), channels: new Map() };
      this.rooms.set(id, room);
    }
    return room;
  }

  private admit(socket: DoubleSocket, auth: Record<string, unknown>): void {
    if (socket.kind === 'probe') {
      socket.deliver(JSON.stringify({ t: 'ok' }));
      return;
    }
    const room = this.room(socket.room);
    if (socket.kind === 'rendezvous') {
      if (socket.role === 'host') {
        const digest = typeof auth.host === 'string' ? hex(auth.host) : '';
        if (!digest) return socket.shut(4401, 'unauthorized');
        if (room.ownerDigest && room.ownerDigest !== digest) return socket.shut(room.host ? 4001 : 4003, room.host ? 'host-taken' : 'not-owner');
        room.ownerDigest = digest;
        room.host?.shut(4004, 'replaced');
        room.host = socket;
        socket.deliver(JSON.stringify({ event: 'ready' }));
        for (const guest of room.guests.values()) guest.deliver(JSON.stringify({ event: 'host', present: true }));
      } else {
        socket.tag = `g_${String(++this.guestCount).padStart(12, '0')}`;
        room.guests.set(socket.tag, socket);
        socket.deliver(JSON.stringify({ event: 'host', present: room.host !== null }));
      }
      return;
    }
    // Carry.
    if (socket.role === 'host') {
      if (typeof auth.host !== 'string' || hex(auth.host) !== room.ownerDigest) return socket.shut(4003, 'not-owner');
      if (typeof auth.ticketHash !== 'string') return socket.shut(1008, 'invalid');
      if (room.channels.has(socket.channel)) return socket.shut(4409, 'channel-taken');
      room.channels.set(socket.channel, { host: socket, ticketHash: auth.ticketHash, guest: null, used: false });
      socket.deliver(JSON.stringify({ t: 'waiting' }));
      return;
    }
    const into = this.options.pairInto ? this.options.pairInto(socket.room, socket.channel) : socket.channel;
    const channel = room.channels.get(into);
    if (!channel || typeof auth.ticket !== 'string') return socket.shut(4401, 'unauthorized');
    // A relay pairing the wrong people still has to get past the ticket — unless it is the one lying.
    if (!this.options.pairInto && (channel.used || sha(auth.ticket) !== channel.ticketHash)) return socket.shut(4401, 'unauthorized');
    channel.used = true;
    channel.guest = socket;
    socket.peer = channel.host;
    channel.host.peer = socket;
    socket.deliver(JSON.stringify({ t: 'paired' }));
    // Late, but in order: nothing the guest sends overtakes "paired" on the owner's socket.
    if (this.options.pairedToHostAfterMs !== undefined) channel.host.holdFor(this.options.pairedToHostAfterMs);
    channel.host.deliver(JSON.stringify({ t: 'paired' }));
  }

  /** Delivers `data` to a room's host as if from guest `from`: a relay replaying what it captured. */
  injectToHost(room: string, from: string, data: string): void {
    this.rooms.get(room)?.host?.deliver(JSON.stringify({ from, data }));
  }

  /** Delivers `data` to one guest as if from the host. */
  injectToGuest(room: string, tag: string, data: string): void {
    this.rooms.get(room)?.guests.get(tag)?.deliver(JSON.stringify({ from: 'host', data }));
  }

  departed(socket: DoubleSocket): void {
    const room = this.rooms.get(socket.room);
    if (!room) return;
    if (socket.kind === 'rendezvous') {
      if (room.host === socket) {
        room.host = null;
        for (const guest of room.guests.values()) guest.deliver(JSON.stringify({ event: 'host', present: false }));
      } else if (room.guests.get(socket.tag) === socket) {
        room.guests.delete(socket.tag);
        room.host?.deliver(JSON.stringify({ event: 'left', from: socket.tag }));
      }
    } else if (socket.kind === 'carry') {
      const peer = socket.peer;
      socket.peer = null;
      if (peer) {
        peer.peer = null;
        peer.shut(4410, 'peer-closed');
      }
      for (const [id, channel] of room.channels) if (channel.host === socket || channel.guest === socket) room.channels.delete(id);
    }
  }
}
