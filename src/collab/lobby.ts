/**
 * The waiting room: someone opens the session link and knocks, the owner lets them in or not, and
 * the connection they then need is made without either of them copying anything.
 *
 * Both halves ride the relay (`transport/relay.ts`) with every message sealed (`rendezvous.ts`). The
 * owner's half keeps a list of knocks; letting one in prepares a WebRTC offer exactly as a direct
 * invite does (`connect.ts`), sends it sealed to that one knocker, and attaches the connection their
 * answer opens to the running session. The relay only ever carried what would otherwise have been
 * copied and pasted, unreadably.
 *
 * Someone coming back after a dropped connection knocks as "returning": if the place they name is
 * waiting for them, they are let back in without asking — and the session still makes them prove
 * the place is theirs with its private key before giving it back (`HostSession.attach`'s `requireKey`).
 *
 * A session a custom relay carries (Bring Your Own Relay) knocks the same way on that relay. Letting
 * someone in then opens a carry channel instead of a WebRTC offer: the owner opens its side, hands the
 * person the channel and a one-time ticket sealed under their pair key, and the session runs over the
 * channel once both sides are there, under keys only those two hold (`Exchange.carry`). Nothing in a
 * carried session ever falls back to peer-to-peer, the app's own relay or any other server.
 */
import { REAL_CLOCK } from './clock';
import { followOwner, iceConfig, type ConnectionPreferences } from './connect';
import { MAX_GUEST_MESSAGE_BYTES, readName, type Role } from './protocol';
import {
  greetingStatement,
  newExchange,
  readToGuest,
  readToHost,
  returningProof,
  roomKey,
  sameSecret,
  seal,
  unseal,
  verifyOwner,
  toBase64Url,
  type Exchange,
  type OwnerIdentity,
  type SessionLink,
} from './rendezvous';
import { readCarryInvite } from './rendezvous';
import type { VettedEndpoint } from './relayPolicy';
import { carryTransport } from './transport/carry';
import { openRelay, type RelayChannel } from './transport/relay';
import { openCarrySocket, openRelayV2, RelayError, type RelayFailure } from './transport/relayV2';
import type { CollabTransport } from './transport/types';
import { CONNECT_TIMEOUT_MS, createHostOffer, joinFromInvite, type HostOffer } from './transport/webrtc';

/** Waits between attempts to get the waiting room back on the relay after its connection drops. */
const RECONNECT_MS = [1_000, 2_000, 5_000, 10_000, 20_000, 30_000];

/** `ms`, give or take a fifth: owners and guests who lost a relay together don't all come back at once. */
export function jittered(ms: number, random: () => number = Math.random): number {
  return Math.round(ms * (0.8 + random() * 0.4));
}

/** A custom relay this session runs through, and the access token saved for that exact relay, if any. */
export interface RelayAccess {
  endpoint: VettedEndpoint;
  token?: string;
}

/**
 * A relay's answers that no retry will change: the owner hears why, and the waiting room stops trying.
 * The rest (unreachable, busy, restarting, a timeout) are tried again.
 */
const FINAL_FAILURES = new Set<string>(['not-owner', 'unauthorized', 'token-expired', 'needs-token', 'origin', 'no-carry', 'not-a-relay', 'incompatible', 'not-allowed']);

function randomId(bytes: number): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function ticketHash(ticket: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ticket))));
}

/** Knocks waiting at once; more are told the door is full until some are answered. */
export const MAX_KNOCKS = 12;
/** The relay's budget for one socket (`LIMITS.rateMessages` per `rateWindowMs` in `relay-room.js`). */
const RELAY_BUDGET = 30;
const RELAY_WINDOW_MS = 10_000;
/** Replies waiting at once past which a "busy" is not queued. */
const MAX_QUEUED_REPLIES = 12;
/** Relay tags and returning proofs remembered as spent, at most; past it the oldest are forgotten. */
const MAX_REMEMBERED = 1024;

function remember(set: Set<string>, value: string): void {
  set.add(value);
  if (set.size > MAX_REMEMBERED) set.delete(set.values().next().value!);
}
/** How long a let-in knocker has to answer before the offer is withdrawn. */
export const ANSWER_TIMEOUT_MS = 60_000;
/**
 * How long a knocker who was let in keeps trying to connect: the owner's wait for the answer, then
 * the connection's own. Past it the owner has given up on them too.
 */
export const JOIN_TIMEOUT_MS = ANSWER_TIMEOUT_MS + CONNECT_TIMEOUT_MS;
/** How long a knock waits to be greeted: the owner greets every knock it hears at once (paced, `toGuest`). */
export const GREETING_TIMEOUT_MS = 30_000;

export interface Knocking {
  /** The relay's tag for their socket — how the owner addresses them. */
  id: string;
  /** As they typed it themselves. */
  name: string;
  at: number;
  /** Set while their connection is being made, after the owner let them in. */
  admitting?: Role;
}

export type LobbyStatus = 'connecting' | 'open' | 'unavailable';

export interface HostLobbyEvents {
  /** `problem`, with `unavailable`, is why a custom relay refused for good (`RelayFailure`, or `not-owner`). */
  status(status: LobbyStatus, problem?: string): void;
  knocks(knocks: readonly Knocking[]): void;
  /** A knocker the owner let in is connected: attach them to the session. */
  admitted(transport: CollabTransport, role: Role, reuse?: string): void;
  /** Someone coming back: the role and private resume key of that place, if it is waiting for them. */
  isReturning(peerId: string): { role: Role; key: string } | null;
  failed(name: string, reason: string): void;
}

interface KnockState extends Knocking {
  publicKey: string;
  exchange?: Exchange;
  pair?: CryptoKey;
  offer?: HostOffer;
  /** A carried session's channel being opened for them: cancelled if they go first. */
  carrying?: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  returning?: string;
}

/** The owner's side: keeps the room open on the relay for as long as the session runs. */
export class HostLobby {
  private relay: RelayChannel | null = null;
  /** The owner's own secret on the relay — never in the link — so nobody else can host the room. */
  private readonly hostSecret = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  private attempts = 0;
  private everOpen = false;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private key: CryptoKey | null = null;
  private readonly knocks = new Map<string, KnockState>();
  /** What waits to be said to knockers, and the budget it is paced by (`toGuest`). */
  private outgoing: { id: string; data: string; busy: boolean }[] = [];
  private tokens = RELAY_BUDGET;
  private refilledAt = REAL_CLOCK.now();
  private pacing: ReturnType<typeof setTimeout> | null = null;
  /** Knocks whose key exchange is still being worked out; they count toward the door's limit. */
  private readonly pendingKnocks = new Set<string>();
  /**
   * Relay tags turned away or that walked away: a knock from one again is ignored. A real knocker's
   * page closes its socket when it is refused or cancels, so only someone parking knocks — or
   * knocking and cancelling to make the owner greet them over and over — knocks again on the same one.
   */
  private readonly turnedAway = new Set<string>();
  /**
   * Returning proofs already used to let someone straight back in. A proof doesn't change between
   * knocks, so the relay could otherwise replay a captured one and have the owner open connections
   * to nobody, unasked. Used again, it is an ordinary knock the owner answers.
   */
  private readonly spentProofs = new Set<string>();
  private ended = false;
  private readonly link: SessionLink;
  private readonly identity: OwnerIdentity;
  /** The app's relay that introduces people (peer-to-peer), or the custom relay that carries the session. */
  private readonly relayUrl: string | RelayAccess;
  private readonly owner: string;
  private readonly network: ConnectionPreferences;
  private readonly events: HostLobbyEvents;

  constructor(link: SessionLink, identity: OwnerIdentity, relay: string | RelayAccess, owner: string, network: ConnectionPreferences, events: HostLobbyEvents) {
    if (typeof relay !== 'string' && link.relay !== relay.endpoint) throw new Error('A carried session’s link must name its relay.');
    if (typeof relay === 'string' && link.relay !== undefined) throw new Error('A carried session needs its relay.');
    this.link = link;
    this.identity = identity;
    this.relayUrl = relay;
    // Signed and sent as every knocker reads it back (`readName`), or the greeting never verifies.
    this.owner = readName(owner) ?? owner;
    this.network = network;
    this.events = events;
  }

  async open(): Promise<void> {
    this.events.status('connecting');
    try {
      this.key = await roomKey(this.link);
    } catch {
      return this.events.status('unavailable');
    }
    this.connect();
  }

  /**
   * Puts the room on the relay, and keeps it there: a dropped connection (a laptop waking, a network
   * change) is retried with growing waits for as long as the session runs. Knocks in flight are
   * forgotten on a drop; whoever was waiting knocks again when the relay says the owner is back.
   */
  private connect(): void {
    if (this.ended) return;
    let relay: RelayChannel;
    try {
      relay =
        typeof this.relayUrl === 'string'
          ? openRelay(this.relayUrl, this.link.room, 'host', this.hostSecret)
          : openRelayV2(this.relayUrl.endpoint, this.link.room, 'host', { host: this.hostSecret, token: this.relayUrl.token }, { carry: true });
    } catch (error) {
      return this.events.status('unavailable', error instanceof RelayError ? error.failure : undefined);
    }
    this.relay = relay;
    relay.onState((state, reason) => {
      if (this.ended || this.relay !== relay) return;
      if (state === 'open') {
        this.attempts = 0;
        this.everOpen = true;
        this.events.status('open');
        return;
      }
      if (state !== 'closed') return;
      this.relay = null;
      // Said to knockers the relay no longer holds: they knock again when it is back — and are heard,
      // even one whose refusal was still waiting to go out.
      this.outgoing = [];
      this.turnedAway.clear();
      for (const id of [...this.knocks.keys()]) this.forget(id);
      // Refused as not the owner (someone else's room), or by a custom relay for a reason no retry
      // changes (a token it won't take, an app it doesn't allow): said, and nothing more is tried.
      if (reason && FINAL_FAILURES.has(reason)) return this.events.status('unavailable', reason);
      // Never reached yet: direct invites are the way in for now, while it keeps trying. Reached before:
      // it is only reconnecting, and the session link still works once it's back.
      this.events.status(this.everOpen ? 'connecting' : 'unavailable', this.everOpen ? undefined : reason);
      // Spread out on a custom relay, where a restart sends every owner back at the same moment; the
      // app's own relay keeps its schedule.
      const step = RECONNECT_MS[Math.min(this.attempts, RECONNECT_MS.length - 1)]!;
      const wait = typeof this.relayUrl === 'string' ? step : jittered(step);
      this.attempts += 1;
      this.retry = setTimeout(() => {
        this.retry = null;
        this.connect();
      }, wait);
    });
    relay.onEvent((event) => {
      if (this.ended || this.relay !== relay) return;
      // Whatever a malformed message makes fail stays here, never an unhandled rejection.
      if (event.kind === 'message') void this.receive(event.from, event.data).catch(() => this.forget(event.from));
      else if (event.kind === 'left') this.left(event.from);
    });
  }

  /**
   * A knocker's door socket closed. Gone, unless they were let in to a carried session: then closing
   * the door is how they go to the channel, and it can reach this side before the channel says they
   * are paired — the two arrive on different sockets. Cancelling then dropped the guest from the
   * channel they had just joined, before the welcome, and they knocked again as someone new. The
   * channel's own timer (`carry`) still turns away a knocker who never arrives.
   */
  private left(id: string): void {
    if (this.knocks.get(id)?.carrying) return;
    this.forget(id);
  }

  /**
   * Everything the owner says to a knocker, kept inside the relay's budget for one socket
   * (`RELAY_BUDGET`): past it the relay drops the owner's frames, and a greeting lost there left
   * someone at "Knocking…" for good. A "busy" waits behind any greeting, and is let go when many are
   * already waiting — a knocker who misses one knocks again.
   */
  private toGuest(id: string, data: string, busy = false): void {
    if (busy && this.outgoing.length >= MAX_QUEUED_REPLIES) return;
    this.outgoing.push({ id, data, busy });
    this.pumpOutgoing();
  }

  private pumpOutgoing(): void {
    // On the monotonic clock its pacing timer runs on, and never refilled by less than nothing. On the
    // wall clock, a step back (time sync, a VM resuming, a change by hand) took the budget below zero
    // for as long as the step: greetings, offers and refusals waited that long, and whoever knocked
    // meanwhile was told the door was busy.
    const now = REAL_CLOCK.now();
    this.tokens = Math.min(RELAY_BUDGET, this.tokens + (Math.max(0, now - this.refilledAt) * RELAY_BUDGET) / RELAY_WINDOW_MS);
    this.refilledAt = now;
    while (this.tokens >= 1 && this.outgoing.length > 0) {
      const next = this.outgoing.findIndex((item) => !item.busy);
      const [item] = this.outgoing.splice(next === -1 ? 0 : next, 1);
      this.relay?.send(item!.id, item!.data);
      this.tokens -= 1;
    }
    if (this.outgoing.length > 0 && this.pacing === null && !this.ended) {
      this.pacing = setTimeout(() => {
        this.pacing = null;
        this.pumpOutgoing();
      }, RELAY_WINDOW_MS / RELAY_BUDGET);
    }
  }

  list(): Knocking[] {
    return [...this.knocks.values()].map(({ id, name, at, admitting }) => ({ id, name, at, ...(admitting ? { admitting } : {}) }));
  }

  private changed(): void {
    this.events.knocks(this.list());
  }

  private async receive(from: string, data: string): Promise<void> {
    const message = readToHost(await unseal(this.key!, 'to-host', data));
    if (!message || this.ended) return;
    if (message.t === 'knock') {
      if (this.knocks.has(from) || this.pendingKnocks.has(from) || this.turnedAway.has(from)) return;
      if (this.knocks.size + this.pendingKnocks.size >= MAX_KNOCKS) {
        // Said, not left unanswered: ignored, a knocker waited at "Knocking…" for good. Once per
        // socket: a real knocker's page gives up on hearing it, and answering every knock again let a
        // few link holders spend the owner's relay budget for them.
        remember(this.turnedAway, from);
        this.toGuest(from, await seal(this.key!, 'to-guest', { t: 'busy' }), true);
        return;
      }
      // The exchange is worked out before the knock takes a place at the door: a key that isn't a real
      // point on the curve fails here and leaves nothing behind (it could otherwise fill the door with
      // knocks nobody can see or answer).
      this.pendingKnocks.add(from);
      let exchange: Exchange;
      let pair: CryptoKey;
      let signature: string;
      try {
        exchange = await newExchange();
        pair = await exchange.pairWith(message.publicKey, this.link);
        signature = await this.identity.sign(greetingStatement(this.link, message.publicKey, exchange.publicKey, this.owner));
      } catch {
        return;
      } finally {
        this.pendingKnocks.delete(from);
      }
      if (this.ended || this.knocks.has(from)) return;
      const back = message.returning ? await this.returningRole(message.returning, message.publicKey) : null;
      const knock: KnockState = { id: from, name: message.name, at: Date.now(), publicKey: message.publicKey, exchange, pair };
      if (back && message.returning) knock.returning = message.returning.peer;
      this.knocks.set(from, knock);
      // Tell them they've been seen, and hand over this side of their private exchange — signed, so
      // they know it is the owner the link names and not someone else holding the link.
      this.toGuest(
        from,
        await seal(this.key!, 'to-guest', { t: 'seen', owner: this.owner, publicKey: exchange.publicKey, ownerKey: this.identity.publicKey, signature }),
      );
      if (back) return this.allow(from, back);
      this.changed();
    } else if (message.t === 'answer') {
      const knock = this.knocks.get(from);
      if (!knock?.pair || !knock.offer) return;
      const opened = await unseal(knock.pair, 'to-host', message.box);
      const reply = typeof opened === 'object' && opened !== null ? (opened as { reply?: unknown }).reply : undefined;
      if (typeof reply !== 'string') return;
      const offer = knock.offer;
      const role = knock.admitting ?? 'editor';
      const reuse = knock.returning;
      // Off the door as soon as their answer is in: they are joining, not waiting.
      this.drop(from);
      this.changed();
      try {
        const transport = await offer.acceptReply(reply);
        if (this.ended) return transport.close('ended');
        this.events.admitted(transport, role, reuse);
      } catch {
        // A reply that didn't decode, or answered something else, leaves the offer's connection open.
        offer.cancel();
        this.events.failed(knock.name, 'connect');
      }
    } else if (message.t === 'cancel') {
      remember(this.turnedAway, from);
      this.forget(from);
    }
  }

  /**
   * The role to let a returning collaborator back in with, without asking — only when their place is
   * waiting and their proof was made with that place's private key for this very knock.
   */
  private async returningRole(returning: { peer: string; proof: string }, knockerKey: string): Promise<Role | null> {
    const place = this.events.isReturning(returning.peer);
    if (!place || this.spentProofs.has(returning.proof)) return null;
    const expected = await returningProof(place.key, this.link, knockerKey);
    if (!sameSecret(expected, returning.proof)) return null;
    remember(this.spentProofs, returning.proof);
    return place.role;
  }

  /** Lets a knocker in with `role`: their connection is prepared and sent to them alone. */
  async allow(id: string, role: Role): Promise<void> {
    const knock = this.knocks.get(id);
    if (!knock?.pair || knock.admitting) return;
    knock.admitting = role;
    this.changed();
    if (typeof this.relayUrl !== 'string') return this.carry(id, knock, role, this.relayUrl);
    try {
      const offer = await createHostOffer(iceConfig(this.network), { maxMessageBytes: MAX_GUEST_MESSAGE_BYTES });
      if (this.ended || this.knocks.get(id) !== knock) return offer.cancel();
      knock.offer = offer;
      const box = await seal(knock.pair, 'to-guest', { invite: offer.invitePayload });
      this.toGuest(id, await seal(this.key!, 'to-guest', { t: 'offer', box }));
      knock.timer = setTimeout(() => {
        if (this.knocks.get(id) !== knock) return;
        this.events.failed(knock.name, 'timeout');
        this.forget(id);
        // Told, so they stop waiting for a connection nobody is going to make.
        if (knock.pair) void this.closed(knock.pair, 'timeout').then((data) => this.toGuest(id, data), () => {});
      }, ANSWER_TIMEOUT_MS);
    } catch {
      this.events.failed(knock.name, 'offer');
      this.forget(id);
    }
  }

  /**
   * Lets a knocker in to a session the relay carries: opens the owner's side of a fresh channel, and
   * once the relay holds it, tells them where it is and gives them its one-time ticket — sealed under
   * their pair key, so the relay can neither read nor swap either. The session is theirs once the relay
   * pairs the two sides; it is open once both have confirmed their keys (`transport/carry.ts`).
   */
  private async carry(id: string, knock: KnockState, role: Role, relay: RelayAccess): Promise<void> {
    const channel = randomId(16);
    const ticket = randomId(32);
    const cancel = new AbortController();
    knock.carrying = cancel;
    const fail = (reason: string) => {
      if (this.knocks.get(id) !== knock) return;
      this.events.failed(knock.name, reason);
      this.forget(id);
      if (knock.pair) void this.closed(knock.pair, 'timeout').then((data) => this.toGuest(id, data), () => {});
    };
    knock.timer = setTimeout(() => fail('timeout'), ANSWER_TIMEOUT_MS);
    try {
      const keys = await knock.exchange!.carry(knock.publicKey, this.link, 'owner', channel);
      const hash = await ticketHash(ticket);
      if (this.ended || this.knocks.get(id) !== knock) return;
      const paired = await openCarrySocket(relay.endpoint, this.link.room, channel, 'host', { host: this.hostSecret, ticketHash: hash, token: relay.token }, {
        signal: cancel.signal,
        onWaiting: () => {
          if (this.knocks.get(id) !== knock || !knock.pair) return;
          void seal(knock.pair, 'to-guest', { channel, ticket })
            .then((box) => seal(this.key!, 'to-guest', { t: 'carry', box }))
            .then((data) => this.toGuest(id, data), () => fail('offer'));
        },
      });
      if (this.ended || this.knocks.get(id) !== knock) return paired.socket.close(1000);
      const reuse = knock.returning;
      // Off the door: they are joining now, not waiting.
      this.drop(id);
      this.changed();
      this.events.admitted(carryTransport(paired.socket, keys, { maxMessageBytes: MAX_GUEST_MESSAGE_BYTES }), role, reuse);
    } catch (error) {
      if (cancel.signal.aborted) return;
      const failure: RelayFailure | 'connect' = error instanceof RelayError ? error.failure : 'connect';
      // One person's connection failing is theirs: the room stays open for everyone else.
      fail(failure === 'timeout' ? 'timeout' : 'connect');
    }
  }

  async deny(id: string): Promise<void> {
    const knock = this.knocks.get(id);
    if (!knock) return;
    remember(this.turnedAway, id);
    if (knock.pair) this.toGuest(id, await this.closed(knock.pair, 'denied'));
    this.forget(id);
  }

  /** A refusal or an ending, sealed under that knocker's pair key: nobody else can say it to them. */
  private async closed(pair: CryptoKey, reason: 'denied' | 'ended' | 'timeout'): Promise<string> {
    return seal(this.key!, 'to-guest', { t: 'closed', box: await seal(pair, 'to-guest', { reason }) });
  }

  /** Stops answering: anyone still waiting hears the session is over. */
  async close(): Promise<void> {
    if (this.ended) return;
    const waiting = [...this.knocks.values()];
    const relay = this.relay;
    this.ended = true;
    if (this.retry !== null) clearTimeout(this.retry);
    if (this.pacing !== null) clearTimeout(this.pacing);
    // Greetings still waiting go first, past the budget: without one, a knocker can't read the
    // "ended" sealed for the pair its greeting sets up, and would wait for an owner who has gone.
    for (const item of this.outgoing) if (!item.busy) relay?.send(item.id, item.data);
    this.outgoing = [];
    for (const knock of waiting) {
      // Someone let in who hasn't answered yet: nobody will take their answer now, and the peer
      // connection made for them stayed open after the session, one for each of them.
      knock.offer?.cancel();
      this.drop(knock.id);
    }
    if (this.key && relay) {
      await Promise.all(waiting.map(async (knock) => (knock.pair ? relay.send(knock.id, await this.closed(knock.pair, 'ended')) : false)));
    }
    relay?.close();
  }

  private drop(id: string): void {
    const knock = this.knocks.get(id);
    if (!knock) return;
    if (knock.timer) clearTimeout(knock.timer);
    knock.carrying?.abort();
    this.knocks.delete(id);
  }

  private forget(id: string): void {
    const knock = this.knocks.get(id);
    if (!knock) return;
    knock.offer?.cancel();
    this.drop(id);
    this.changed();
  }
}

/* ------------------------------------------------------------------ guest -- */

export type KnockStatus =
  | { kind: 'connecting' }
  /** At the door, but the owner isn't in the room. */
  | { kind: 'no-owner' }
  /** The owner has seen the knock; waiting for them. */
  | { kind: 'waiting'; owner: string }
  /** Let in: the connection is being made. */
  | { kind: 'joining'; owner: string }
  | { kind: 'denied' }
  | { kind: 'ended' }
  /** The owner's door is full: too many people waiting at once. */
  | { kind: 'busy' }
  /** `problem`: why a custom relay refused for good (`RelayFailure`), when it said. */
  | { kind: 'unavailable'; problem?: string };

/**
 * Knocks once and waits. Resolves with the connection when the owner lets this person in; the status
 * callback says what is happening meanwhile, for the join dialog to show.
 */
export async function knock(
  link: SessionLink,
  /** The app's introducing relay for a peer-to-peer link; the link's own custom relay for a carried one. */
  relayUrl: string | RelayAccess,
  person: { name: string; returning?: { peer: string; key: string } },
  /** The collaborator's own STUN server, if they set one; whether to ask one at all is the owner's call. */
  stunServer: string,
  onStatus: (status: KnockStatus) => void,
): Promise<{ transport: Promise<CollabTransport | null>; cancel(): void }> {
  const name = readName(person.name);
  if (!name) throw new Error('A name is needed to knock.');
  const carried = typeof relayUrl !== 'string';
  if (carried !== (link.relay !== undefined) || (carried && relayUrl.endpoint !== link.relay)) throw new Error('This link and this relay don’t belong together.');
  const key = await roomKey(link);
  const exchange = await newExchange();
  const relay =
    typeof relayUrl === 'string' ? openRelay(relayUrl, link.room, 'guest') : openRelayV2(relayUrl.endpoint, link.room, 'guest', { token: relayUrl.token }, { carry: true });
  let pair: CryptoKey | null = null;
  /** The owner's half of this knock's exchange, from its signed greeting: what a carried channel's keys pair with. */
  let ownerExchange = '';
  let owner = '';
  let knocked = false;
  let settled = false;
  /** Answering an offer: the connection settles it now, not the relay (the owner may already be opening it). */
  let joining = false;
  /** The greeting whose offer the join under way answers, and which join that is (`join`). */
  let joiningWith: CryptoKey | null = null;
  let attempt = 0;
  let cancelJoin: (() => void) | null = null;
  let joinTimer: ReturnType<typeof setTimeout> | null = null;
  let greetTimer: ReturnType<typeof setTimeout> | null = null;
  /** The owner's messages, read one at a time in the order they came. */
  let inbox: Promise<void> = Promise.resolve();
  let resolve!: (transport: CollabTransport | null) => void;
  const transport = new Promise<CollabTransport | null>((done) => (resolve = done));

  const finish = (status: KnockStatus | null, result: CollabTransport | null) => {
    if (settled) return;
    settled = true;
    if (joinTimer !== null) clearTimeout(joinTimer);
    if (greetTimer !== null) clearTimeout(greetTimer);
    // A connection still being made for this knock is nobody's now.
    if (!result) cancelJoin?.();
    if (status) onStatus(status);
    relay.close();
    resolve(result);
  };

  const sendKnock = async () => {
    if (knocked) return;
    knocked = true;
    // Greeted at once by an owner who heard it; nothing back means the owner's door had no room for
    // the answer (a "busy" it couldn't send) — said so, rather than "Knocking…" for good.
    if (greetTimer !== null) clearTimeout(greetTimer);
    greetTimer = setTimeout(() => {
      if (!pair && !settled) finish({ kind: 'busy' }, null);
    }, GREETING_TIMEOUT_MS);
    const returning = person.returning ? { peer: person.returning.peer, proof: await returningProof(person.returning.key, link, exchange.publicKey) } : null;
    relay.send('host', await seal(key, 'to-host', { t: 'knock', name, publicKey: exchange.publicKey, ...(returning ? { returning } : {}) }));
  };

  onStatus({ kind: 'connecting' });
  relay.onState((state, reason) => {
    if (state === 'closed' && !settled && !joining) finish(carried && reason ? { kind: 'unavailable', problem: reason } : { kind: 'unavailable' }, null);
  });
  relay.onEvent((event) => {
    if (settled) return;
    if (event.kind === 'host') {
      if (event.present) void sendKnock();
      else if (!knocked) onStatus({ kind: 'no-owner' });
      else {
        // The owner left (or dropped) before answering: knock again when they're back.
        knocked = false;
        pair = null;
        if (greetTimer !== null) clearTimeout(greetTimer);
        greetTimer = null;
        onStatus({ kind: 'no-owner' });
      }
      return;
    }
    if (event.kind !== 'message' || event.from !== 'host') return;
    // In order: the offer can come right behind the greeting, and must not be read before the
    // greeting's exchange has made the key it is sealed with. Nothing here is left unhandled.
    const data = event.data;
    inbox = inbox.then(() => receive(data)).catch(() => {});
  });

  const receive = async (data: string) => {
    const message = readToGuest(await unseal(key, 'to-guest', data));
    if (!message || settled) return;
    if (message.t === 'seen') {
      // Only the owner the link names may greet: anyone else holding the link is ignored.
      if (!(await verifyOwner(link, message.ownerKey, greetingStatement(link, exchange.publicKey, message.publicKey, message.owner), message.signature))) return;
      owner = message.owner;
      ownerExchange = message.publicKey;
      pair = await exchange.pairWith(message.publicKey, link);
      onStatus({ kind: 'waiting', owner });
    } else if (message.t === 'busy') {
      if (!joining) finish({ kind: 'busy' }, null);
    } else if (message.t === 'closed' && pair) {
      const opened = await unseal(pair, 'to-guest', message.box);
      const reason = typeof opened === 'object' && opened !== null ? (opened as { reason?: unknown }).reason : undefined;
      if (reason === 'denied') finish({ kind: 'denied' }, null);
      else if (reason === 'ended') finish({ kind: 'ended' }, null);
      else if (reason === 'timeout') finish({ kind: 'unavailable' }, null);
    } else if (message.t === 'carry' && pair && carried) {
      const invite = readCarryInvite(await unseal(pair, 'to-guest', message.box));
      // The same greeting's invitation again is the join already under way.
      if (!invite || joiningWith === pair) return;
      void joinCarried(invite, pair, ownerExchange, relayUrl);
    } else if (message.t === 'offer' && pair && !carried) {
      const opened = await unseal(pair, 'to-guest', message.box);
      const invite = typeof opened === 'object' && opened !== null ? (opened as { invite?: unknown }).invite : undefined;
      // The same greeting's offer again (the relay can repeat a frame) is the join already under way.
      if (typeof invite !== 'string' || joiningWith === pair) return;
      // Not awaited: the owner's later messages (a refusal, the session ending) are still read meanwhile.
      void join(invite, pair);
    }
  };

  /**
   * Answers `invite`. An offer from a later greeting replaces a join still under way: the owner's
   * relay dropped before this side's answer reached it, so the owner forgot that offer, greeted the
   * knock again when it was back and let them in anew. Ignored, it left this person connecting to
   * nothing until they were told the owner was unavailable.
   */
  const join = async (invite: string, sealedWith: CryptoKey) => {
    const mine = (attempt += 1);
    const current = () => mine === attempt && !settled;
    cancelJoin?.();
    cancelJoin = null;
    joining = true;
    joiningWith = sealedWith;
    onStatus({ kind: 'joining', owner });
    if (joinTimer !== null) clearTimeout(joinTimer);
    joinTimer = setTimeout(() => finish({ kind: 'unavailable' }, null), JOIN_TIMEOUT_MS);
    try {
      const answer = await joinFromInvite(invite, followOwner(invite, stunServer));
      if (!current()) return answer.cancel();
      cancelJoin = answer.cancel;
      const sealed = await seal(key, 'to-host', { t: 'answer', box: await seal(sealedWith, 'to-host', { reply: answer.replyCode }) });
      if (!current()) return;
      // An answer that never left (the relay dropped meanwhile) is a connection that never comes.
      if (!relay.send('host', sealed)) return finish({ kind: 'unavailable' }, null);
      const connected = await answer.transport;
      // Cancelled, or replaced, while it connected: nobody is waiting for it any more.
      if (!current()) connected.close('cancelled');
      else finish(null, connected);
    } catch {
      if (current()) finish({ kind: 'unavailable' }, null);
    }
  };

  /**
   * Joins the channel the owner opened for this knock. As with `join`, a later greeting's invitation
   * replaces one still under way: the owner's relay dropped and it let them in anew.
   */
  const joinCarried = async (invite: { channel: string; ticket: string }, sealedWith: CryptoKey, ownerKey: string, access: RelayAccess) => {
    const mine = (attempt += 1);
    const current = () => mine === attempt && !settled;
    cancelJoin?.();
    const abort = new AbortController();
    cancelJoin = () => abort.abort();
    joining = true;
    joiningWith = sealedWith;
    onStatus({ kind: 'joining', owner });
    if (joinTimer !== null) clearTimeout(joinTimer);
    joinTimer = setTimeout(() => finish({ kind: 'unavailable' }, null), JOIN_TIMEOUT_MS);
    try {
      const keys = await exchange.carry(ownerKey, link, 'guest', invite.channel);
      if (!current()) return;
      const paired = await openCarrySocket(access.endpoint, link.room, invite.channel, 'guest', { ticket: invite.ticket, token: access.token }, { signal: abort.signal });
      if (!current()) return paired.socket.close(1000);
      finish(null, carryTransport(paired.socket, keys));
    } catch (error) {
      if (current()) finish(error instanceof RelayError ? { kind: 'unavailable', problem: error.failure } : { kind: 'unavailable' }, null);
    }
  };

  return {
    transport,
    cancel() {
      if (settled) return;
      void seal(key, 'to-host', { t: 'cancel' }).then((data) => relay.send('host', data)).finally(() => finish(null, null));
    },
  };
}
