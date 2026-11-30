/**
 * Sockets to a custom relay, protocol version 2 (`docs/reference/relay-protocol.md`).
 *
 * Every socket offers `draft-canvas.relay.v2` alone, reads the relay's `hello`, answers with `auth`, and
 * only then is what it is for: a rendezvous socket (the same `RelayChannel` the hosted relay's sockets
 * are, so the waiting room's code is shared), one side of a carry channel, or a connection test.
 *
 * Nothing secret goes in a URL or the subprotocol list. An access token is sent only when the relay's
 * `hello` asks for one, only to the endpoint it was given for, and never over an unencrypted socket to
 * another machine. Every open asks the policy first (`assertRelayAllowed`), so a reconnect meets the
 * same rule a start did.
 *
 * A relay refuses after accepting the upgrade, with a close code, because a page can't read why an
 * upgrade failed. A socket closed before it ever opened is therefore all a page learns about DNS, TLS,
 * certificates, firewalls and proxies: `unreachable`, and the app says so honestly.
 */
import { endpointIsLocal, endpointUrl } from '../relayEndpoint';
import { assertRelayAllowed, type VettedEndpoint } from '../relayPolicy';
import { readRelayFrame, MAX_RELAY_DATA, type RelayChannel, type RelayEvent, type RelayRole, type RelayState } from './relay';

export const RELAY_V2_PROTOCOL = 'draft-canvas.relay.v2';
/** Opening, reading `hello` and hearing the outcome of `auth`, at most. */
export const RELAY_V2_CONNECT_TIMEOUT_MS = 10_000;
/** How long a carry side waits for its other side before giving up (the relay's own limit is 60 s). */
export const CARRY_PAIR_TIMEOUT_MS = 65_000;

const ROOM = /^[A-Za-z0-9_-]{22}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const MAX_TEXT = 17 * 1024;

/** The parts of a browser WebSocket used here, so tests can pass a fake or a relay that misbehaves. */
export interface RelaySocket extends EventTarget {
  readonly readyState: number;
  readonly bufferedAmount: number;
  readonly protocol: string;
  binaryType: BinaryType;
  send(data: string | ArrayBufferView<ArrayBuffer>): void;
  close(code?: number, reason?: string): void;
}

export type RelaySocketFactory = (url: string, protocols: string[]) => RelaySocket;

const browserSocket: RelaySocketFactory = (url, protocols) => new WebSocket(url, protocols) as RelaySocket;

export interface RelayV2Options {
  socket?: RelaySocketFactory;
}

export type RelayAuth = 'none' | 'token';

export interface RelayHello {
  caps: readonly string[];
  auth: RelayAuth;
  limits: { frame: number; text: number; channels: number };
}

/** What a client presents. Only the fields its socket needs are sent. */
export interface RelayCredentials {
  /** The access token saved for this endpoint, if any. */
  token?: string;
  /** The owner's room secret (host sockets). */
  host?: string;
  /** Carry host side: SHA-256 of the ticket, base64url. */
  ticketHash?: string;
  /** Carry guest side: the ticket itself. */
  ticket?: string;
}

/**
 * Why a v2 socket ended, as the app tells it. `unreachable` covers everything a page can't tell apart:
 * a wrong address, no network or VPN, DNS, a certificate this device doesn't trust, a proxy.
 */
export type RelayFailure =
  | 'unreachable'
  | 'not-a-relay'
  | 'incompatible'
  | 'needs-token'
  | 'unauthorized'
  | 'token-expired'
  | 'origin'
  | 'no-carry'
  | 'busy'
  | 'timeout'
  | 'restarting'
  | 'not-allowed';

const CLOSE_REASONS: Record<number, RelayFailure> = {
  4401: 'unauthorized',
  4402: 'token-expired',
  4403: 'origin',
  4405: 'no-carry',
  4408: 'timeout',
  4429: 'busy',
  1012: 'restarting',
};

export class RelayError extends Error {
  readonly failure: RelayFailure;
  /** The close code and reason the relay gave, for "technical details". Never shown as the message. */
  readonly detail: string;
  constructor(failure: RelayFailure, detail = '') {
    super(failure);
    this.name = 'RelayError';
    this.failure = failure;
    this.detail = detail;
  }
}

/** The relay's `hello`, read strictly enough to tell a v2 relay from anything else that answered. */
export function readHello(text: string): RelayHello | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const hello = value as Record<string, unknown>;
  if (hello.t !== 'hello' || hello.v !== 2) return null;
  if (!Array.isArray(hello.caps) || hello.caps.length > 32 || !hello.caps.every((cap) => typeof cap === 'string' && cap.length <= 32)) return null;
  if (hello.auth !== 'none' && hello.auth !== 'token') return null;
  const limits = (typeof hello.limits === 'object' && hello.limits !== null ? hello.limits : {}) as Record<string, unknown>;
  const count = (value: unknown, fallback: number) => (Number.isInteger(value) && (value as number) > 0 ? (value as number) : fallback);
  return {
    caps: hello.caps as string[],
    auth: hello.auth,
    limits: { frame: count(limits.frame, 65_536), text: count(limits.text, MAX_TEXT), channels: count(limits.channels, 1) },
  };
}

/** The failure a close means, given whether the socket ever opened and whether the relay said hello. */
function failureOf(event: { code: number; reason: string }, opened: boolean, greeted: boolean): RelayError {
  const detail = `${event.code}${event.reason ? ` ${event.reason}` : ''}`;
  if (!opened) return new RelayError('unreachable', detail);
  const known = CLOSE_REASONS[event.code];
  if (known) return new RelayError(known, detail);
  return new RelayError(greeted ? 'unreachable' : 'not-a-relay', detail);
}

/** Opens a v2 socket at `path`, after asking the policy. Throws `RelayError('not-allowed')` when it says no. */
function openSocket(endpoint: VettedEndpoint, path: string, options: RelayV2Options): RelaySocket {
  try {
    assertRelayAllowed(endpoint);
  } catch {
    throw new RelayError('not-allowed');
  }
  const socket = (options.socket ?? browserSocket)(endpointUrl(endpoint, path), [RELAY_V2_PROTOCOL]);
  socket.binaryType = 'arraybuffer';
  return socket;
}

/** The `auth` frame for a relay that said `hello`, or why there can't be one. */
function authFrame(endpoint: string, hello: RelayHello, credentials: RelayCredentials): string | RelayError {
  const frame: Record<string, string> = { t: 'auth' };
  if (hello.auth === 'token') {
    if (!credentials.token) return new RelayError('needs-token');
    // Never across a network unencrypted: `relayEndpoint.ts` only lets `ws:` name this device.
    if (!endpoint.startsWith('wss://') && !endpointIsLocal(endpoint)) return new RelayError('needs-token');
    frame.token = credentials.token;
  }
  if (credentials.host !== undefined) frame.host = credentials.host;
  if (credentials.ticketHash !== undefined) frame.ticketHash = credentials.ticketHash;
  if (credentials.ticket !== undefined) frame.ticket = credentials.ticket;
  return JSON.stringify(frame);
}

/* ------------------------------------------------------------ rendezvous -- */

/**
 * One rendezvous socket into `room` on a custom relay. The same contract as `openRelay`: `open` once
 * the relay has admitted it (its first event after `auth`), and a close reason naming why it ended —
 * one of `RelayFailure`, or the v1 reasons (`not-owner`, `host-taken`, …) a room's rules give.
 */
export function openRelayV2(
  endpoint: VettedEndpoint,
  room: string,
  role: RelayRole,
  credentials: RelayCredentials,
  /** `carry`: refuse a relay that can't carry sessions at once, before anyone is invited to it. */
  options: RelayV2Options & { carry?: boolean } = {},
): RelayChannel {
  if (!ROOM.test(room)) throw new Error('Not a room id.');
  if (role === 'host' && !(credentials.host && SECRET.test(credentials.host))) throw new Error('A host needs its secret.');
  const events = new Set<(event: RelayEvent) => void>();
  const states = new Set<(state: RelayState, reason?: string) => void>();
  let state: RelayState = 'connecting';
  let opened = false;
  let hello: RelayHello | null = null;
  let admitted = false;
  let socket: RelaySocket;

  const setState = (next: RelayState, reason?: string) => {
    if (state === next) return;
    state = next;
    for (const listener of [...states]) listener(next, reason);
  };
  const fail = (error: RelayError) => {
    clearTimeout(timer);
    try {
      socket.close(1000);
    } catch {
      /* Already closing. */
    }
    setState('closed', error.failure);
  };
  const timer = setTimeout(() => {
    if (!admitted) fail(new RelayError(opened ? 'timeout' : 'unreachable'));
  }, RELAY_V2_CONNECT_TIMEOUT_MS);

  try {
    socket = openSocket(endpoint, `r/${room}?role=${role}`, options);
  } catch (error) {
    clearTimeout(timer);
    // Reported as a close on the next turn, as a socket that never opened would be: callers listen first.
    queueMicrotask(() => setState('closed', error instanceof RelayError ? error.failure : 'unreachable'));
    return channel();
  }

  socket.addEventListener('open', () => {
    opened = true;
    if (socket.protocol !== RELAY_V2_PROTOCOL) fail(new RelayError('not-a-relay'));
  });
  socket.addEventListener('close', (event) => {
    clearTimeout(timer);
    const close = event as CloseEvent;
    // After admission a room's own reasons (`not-owner`, `replaced`, …) pass through as the hosted relay's do.
    if (admitted) setState('closed', CLOSE_REASONS[close.code] ?? (close.reason || String(close.code)));
    else setState('closed', failureOf(close, opened, hello !== null).failure);
  });
  socket.addEventListener('message', (event) => {
    const data = (event as MessageEvent).data;
    if (typeof data !== 'string' || data.length > MAX_RELAY_DATA + 1024) return fail(new RelayError(hello ? 'incompatible' : 'not-a-relay'));
    if (!hello) {
      hello = readHello(data);
      if (!hello) return fail(new RelayError('not-a-relay'));
      if (!hello.caps.includes('rendezvous')) return fail(new RelayError('incompatible'));
      if (options.carry && !hello.caps.includes('carry')) return fail(new RelayError('no-carry'));
      const auth = authFrame(endpoint, hello, credentials);
      if (auth instanceof RelayError) return fail(auth);
      socket.send(auth);
      return;
    }
    const relayed = readRelayFrame(data);
    if (!relayed) return;
    if (!admitted) {
      admitted = true;
      clearTimeout(timer);
      setState('open');
    }
    for (const listener of [...events]) listener(relayed);
  });

  return channel();

  function channel(): RelayChannel {
    return {
      get state() {
        return state;
      },
      send(to, data) {
        if (state !== 'open' || data.length > MAX_RELAY_DATA) return false;
        try {
          socket.send(JSON.stringify({ to, data }));
          return true;
        } catch {
          return false;
        }
      },
      onEvent(listener) {
        events.add(listener);
        return () => events.delete(listener);
      },
      onState(listener) {
        states.add(listener);
        return () => states.delete(listener);
      },
      close() {
        clearTimeout(timer);
        events.clear();
        try {
          if (state !== 'closed') socket?.close(1000);
        } catch {
          /* Already closing. */
        }
        setState('closed', 'closed');
        states.clear();
      },
    };
  }
}

/* ----------------------------------------------------------------- carry -- */

/** One side of a carry channel, paired: binary frames from here on, to and from the other side only. */
export interface PairedSocket {
  socket: RelaySocket;
  hello: RelayHello;
}

/**
 * Opens one side of carry `channel` and resolves once the relay has paired it with the other. `onWaiting`
 * is called when the relay has accepted this side and is waiting for the other: the owner sends the
 * invitation then, so the person let in never arrives at a channel that isn't there yet.
 */
export function openCarrySocket(
  endpoint: VettedEndpoint,
  room: string,
  channel: string,
  role: RelayRole,
  credentials: RelayCredentials,
  options: RelayV2Options & { onWaiting?: () => void; signal?: AbortSignal } = {},
): Promise<PairedSocket> {
  if (!ROOM.test(room) || !ROOM.test(channel)) return Promise.reject(new Error('Not a room or channel id.'));
  return new Promise<PairedSocket>((resolve, reject) => {
    let socket: RelaySocket;
    try {
      socket = openSocket(endpoint, `r/${room}/c/${channel}?role=${role}`, options);
    } catch (error) {
      reject(error);
      return;
    }
    let opened = false;
    let hello: RelayHello | null = null;
    let settled = false;
    const lifetime = new AbortController();
    const listen = { signal: lifetime.signal };
    const settle = (error: RelayError | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(connectTimer);
      clearTimeout(pairTimer);
      lifetime.abort();
      if (error) {
        try {
          socket.close(1000);
        } catch {
          /* Already closing. */
        }
        reject(error);
      } else {
        resolve({ socket, hello: hello! });
      }
    };
    const connectTimer = setTimeout(() => settle(new RelayError(opened ? 'timeout' : 'unreachable')), RELAY_V2_CONNECT_TIMEOUT_MS);
    let pairTimer: ReturnType<typeof setTimeout> | undefined;
    options.signal?.addEventListener('abort', () => settle(new RelayError('timeout', 'cancelled')), listen);

    socket.addEventListener(
      'open',
      () => {
        opened = true;
        if (socket.protocol !== RELAY_V2_PROTOCOL) settle(new RelayError('not-a-relay'));
      },
      listen,
    );
    socket.addEventListener('close', (event) => settle(failureOf(event as CloseEvent, opened, hello !== null)), listen);
    socket.addEventListener(
      'message',
      (event) => {
        const data = (event as MessageEvent).data;
        if (typeof data !== 'string' || data.length > MAX_TEXT) return settle(new RelayError(hello ? 'incompatible' : 'not-a-relay'));
        if (!hello) {
          hello = readHello(data);
          if (!hello) return settle(new RelayError('not-a-relay'));
          if (!hello.caps.includes('carry')) return settle(new RelayError('no-carry'));
          if (hello.limits.frame < 65_536) return settle(new RelayError('incompatible'));
          const auth = authFrame(endpoint, hello, credentials);
          if (auth instanceof RelayError) return settle(auth);
          socket.send(auth);
          return;
        }
        let message: unknown;
        try {
          message = JSON.parse(data);
        } catch {
          return settle(new RelayError('incompatible'));
        }
        const t = typeof message === 'object' && message !== null ? (message as { t?: unknown }).t : undefined;
        if (t === 'waiting') {
          clearTimeout(connectTimer);
          pairTimer ??= setTimeout(() => settle(new RelayError('timeout', 'pairing')), CARRY_PAIR_TIMEOUT_MS);
          options.onWaiting?.();
        } else if (t === 'paired') {
          settle(null);
        } else {
          settle(new RelayError('incompatible'));
        }
      },
      listen,
    );
  });
}

/* ------------------------------------------------------------------ probe -- */

export type ProbeResult =
  /** Reachable, speaks version 2, can carry sessions, and — if it asks for one — accepted the token. */
  | { kind: 'ready'; auth: RelayAuth; hello: RelayHello }
  | { kind: 'failed'; error: RelayError; hello?: RelayHello };

/**
 * The connection test: opens `/probe`, reads `hello`, presents the token if the relay wants one, and
 * closes. Sends nothing about any diagram, document or session, and no token to a relay that didn't ask.
 * A relay that is ready here has not yet carried an encrypted session: that is only said of one that has.
 */
export function probeRelay(endpoint: VettedEndpoint, token: string | undefined, options: RelayV2Options = {}): Promise<ProbeResult> {
  return new Promise<ProbeResult>((resolve) => {
    let socket: RelaySocket;
    try {
      socket = openSocket(endpoint, 'probe', options);
    } catch (error) {
      resolve({ kind: 'failed', error: error instanceof RelayError ? error : new RelayError('unreachable') });
      return;
    }
    let opened = false;
    let hello: RelayHello | null = null;
    let done = false;
    const lifetime = new AbortController();
    const listen = { signal: lifetime.signal };
    const finish = (result: ProbeResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      lifetime.abort();
      try {
        socket.close(1000);
      } catch {
        /* Already closing. */
      }
      resolve(result);
    };
    const failed = (error: RelayError) => finish(hello ? { kind: 'failed', error, hello } : { kind: 'failed', error });
    const timer = setTimeout(() => failed(new RelayError(opened ? 'timeout' : 'unreachable')), RELAY_V2_CONNECT_TIMEOUT_MS);
    socket.addEventListener(
      'open',
      () => {
        opened = true;
        if (socket.protocol !== RELAY_V2_PROTOCOL) failed(new RelayError('not-a-relay'));
      },
      listen,
    );
    socket.addEventListener('close', (event) => failed(failureOf(event as CloseEvent, opened, hello !== null)), listen);
    socket.addEventListener(
      'message',
      (event) => {
        const data = (event as MessageEvent).data;
        if (typeof data !== 'string' || data.length > MAX_TEXT) return failed(new RelayError('not-a-relay'));
        if (!hello) {
          hello = readHello(data);
          if (!hello) return failed(new RelayError('not-a-relay'));
          if (!hello.caps.includes('rendezvous')) return failed(new RelayError('incompatible'));
          if (!hello.caps.includes('carry')) return failed(new RelayError('no-carry'));
          const auth = authFrame(endpoint, hello, { token });
          if (auth instanceof RelayError) return failed(auth);
          socket.send(auth);
          return;
        }
        let message: unknown;
        try {
          message = JSON.parse(data);
        } catch {
          return failed(new RelayError('incompatible'));
        }
        if (typeof message === 'object' && message !== null && (message as { t?: unknown }).t === 'ok') finish({ kind: 'ready', auth: hello.auth, hello });
        else failed(new RelayError('incompatible'));
      },
      listen,
    );
  });
}
