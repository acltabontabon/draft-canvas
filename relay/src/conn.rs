//! One WebSocket from upgrade to close: the checks after the upgrade, version 2's preamble, then
//! rendezvous, a carry channel, a probe, or a version 1 socket.

use crate::clock;
use crate::config::{
    AuthMode, Require, MAX_AUTH_FRAME, MAX_BINARY_FRAME, MAX_TEXT_BYTES, RENDEZVOUS_QUEUE_BYTES,
    WRITE_BUFFER_BYTES,
};
use crate::encoding::{base64url, is_base64url, same, sha256};
use crate::metrics::Kind;
use crate::net::client_key_of;
use crate::relay::{version_number, Channel, ClaimEntry, RoomKey, Shared, SocketEntry, Version};
use crate::room::{check_owner, renew, Close, Owner, Received, Role, Room, HOST_TAKEN};
use crate::token::{self, Verdict};
use crate::ws::{self, Accept, FrameReader, Link, Msg, Out, ReadError};
use hyper::upgrade::Upgraded;
use hyper_util::rt::TokioIo;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::net::IpAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::ReadHalf;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;
use tokio::time::{sleep_until, Instant};

pub const PROTOCOL_V1: &str = "draft-canvas.relay.v1";
pub const PROTOCOL_V2: &str = "draft-canvas.relay.v2";

const ORIGIN: Close = Close {
    code: 4403,
    reason: "origin",
};
const BUSY: Close = Close {
    code: 4429,
    reason: "busy",
};
const RESTARTING: Close = Close {
    code: 1012,
    reason: "restarting",
};
const TIMEOUT: Close = Close {
    code: 4408,
    reason: "timeout",
};
const UNAUTHORIZED: Close = Close {
    code: 4401,
    reason: "unauthorized",
};
const TOKEN_EXPIRED: Close = Close {
    code: 4402,
    reason: "token-expired",
};
const INVALID: Close = Close {
    code: 1008,
    reason: "invalid",
};
const NOT_OWNER: Close = Close {
    code: 4003,
    reason: "not-owner",
};
const CHANNEL_TAKEN: Close = Close {
    code: 4409,
    reason: "channel-taken",
};
const PEER_CLOSED: Close = Close {
    code: 4410,
    reason: "peer-closed",
};
const CONGESTED: Close = Close {
    code: 1013,
    reason: "congested",
};
const UNRESPONSIVE: Close = Close {
    code: 1001,
    reason: "unresponsive",
};
const RATE: Close = Close {
    code: 1008,
    reason: "rate",
};
const TEXT: Close = Close {
    code: 1003,
    reason: "text",
};

/// Pings one client may send per window before it counts as flooding.
const MAX_PINGS: usize = 30;
const PING_WINDOW: Duration = Duration::from_secs(10);

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Route {
    Rendezvous {
        room: String,
        role: Role,
    },
    Carry {
        room: String,
        channel: String,
        role: Role,
    },
    Probe {
        role: Option<Role>,
    },
}

impl Route {
    fn kind(&self, version: Version) -> Kind {
        match (self, version) {
            (_, Version::V1) => Kind::V1,
            (Route::Rendezvous { .. }, _) => Kind::Rendezvous,
            (Route::Carry { .. }, _) => Kind::Carry,
            (Route::Probe { .. }, _) => Kind::Probe,
        }
    }

    fn role(&self) -> Option<Role> {
        match self {
            Route::Rendezvous { role, .. } | Route::Carry { role, .. } => Some(*role),
            Route::Probe { role } => *role,
        }
    }
}

/// What the HTTP side decided about an upgrade it accepted.
pub struct Upgrade {
    pub route: Route,
    pub origin: Option<String>,
    pub client: IpAddr,
    /// Version 1's host secret (from the subprotocol list), or `None` for version 2.
    pub v1: Option<V1>,
}

pub struct V1 {
    pub secret: Option<String>,
}

fn role_name(role: Option<Role>) -> Value {
    match role {
        Some(Role::Host) => json!("host"),
        Some(Role::Guest) => json!("guest"),
        None => Value::Null,
    }
}

/// Whether this socket must present a token, by `auth.mode` and `auth.require`.
pub fn token_required(shared: &Shared, route: &Route) -> bool {
    match (shared.settings.auth_mode, shared.settings.require) {
        (AuthMode::Open, _) => false,
        (AuthMode::Token, Require::Everyone) => true,
        (AuthMode::Token, Require::Hosts) => route.role() == Some(Role::Host),
    }
}

/// How a socket's preamble or session ended, for its own close and the log.
enum End {
    /// The relay closes it with this.
    Close(Close),
    /// The client closed first (its code, if any); the relay answers.
    ClientClosed(Option<u16>),
    /// The connection is gone.
    Gone,
}

impl From<ReadError> for End {
    fn from(error: ReadError) -> End {
        match error.close() {
            Some((code, reason)) => End::Close(Close { code, reason }),
            None => End::Gone,
        }
    }
}

struct Socket {
    shared: Arc<Shared>,
    id: u64,
    link: Arc<Link>,
    reader: FrameReader<ReadHalf<TokioIo<Upgraded>>>,
    writer: JoinHandle<()>,
    pings: VecDeque<Instant>,
    /// Whether the client's close (or the end of the stream) has been read.
    finished_reading: bool,
    /// Whether the socket got past version 2's preamble (version 1 has none). Until then the
    /// closing handshake reads no more than the preamble would.
    authenticated: bool,
}

impl Socket {
    fn silence_deadline(&self) -> Instant {
        Instant::now() + self.shared.settings.timings.silence
    }

    /// Answers a ping, unless the client sends more than it could need.
    fn ping(&mut self, payload: Vec<u8>) -> Result<(), Close> {
        let now = Instant::now();
        while self
            .pings
            .front()
            .is_some_and(|at| now.duration_since(*at) > PING_WINDOW)
        {
            self.pings.pop_front();
        }
        if self.pings.len() >= MAX_PINGS {
            return Err(RATE);
        }
        self.pings.push_back(now);
        self.link.control(Out::Pong(payload));
        Ok(())
    }

    fn end(&mut self, end: &End) {
        match end {
            End::Close(close) => {
                self.link.close(close.code, close.reason);
            }
            End::ClientClosed(code) => {
                self.finished_reading = true;
                let code = code.filter(|c| ws::sendable(*c)).unwrap_or(1000);
                self.link.close(code, "");
            }
            End::Gone => {
                self.finished_reading = true;
                self.link.gone();
            }
        }
    }

    /// The closing handshake: wait for the client's close (or the end of the stream), and for the
    /// writer to send ours, both within the close grace.
    async fn finish(mut self) {
        if !self.link.is_closing() {
            self.link.close(1000, "");
        }
        let grace = self.shared.settings.timings.close_grace;
        if !self.finished_reading {
            let any = if self.authenticated {
                Accept {
                    text: Some(MAX_TEXT_BYTES),
                    binary: Some(MAX_BINARY_FRAME),
                }
            } else {
                Accept {
                    text: Some(MAX_AUTH_FRAME),
                    binary: Some(MAX_AUTH_FRAME),
                }
            };
            let _ = tokio::time::timeout(grace, async {
                loop {
                    match self.reader.next(any).await {
                        Ok(Msg::Close(_)) | Err(_) => break,
                        Ok(_) => {}
                    }
                }
            })
            .await;
        }
        if tokio::time::timeout(grace, &mut self.writer).await.is_err() {
            self.writer.abort();
        }
    }
}

/// Runs one upgraded socket to the end.
pub async fn serve(shared: Arc<Shared>, io: TokioIo<Upgraded>, upgrade: Upgrade) {
    let _alive = shared.sockets.enter();
    let started = Instant::now();
    let version = if upgrade.v1.is_some() {
        Version::V1
    } else {
        Version::V2
    };
    let kind = upgrade.route.kind(version);
    let carry = matches!(upgrade.route, Route::Carry { .. });
    let id = shared.next_id();
    let (frames, bytes) = if carry {
        (shared.limits().pipe_frames, usize::MAX)
    } else {
        (256, RENDEZVOUS_QUEUE_BYTES)
    };
    let (link, queues) = Link::new(id, frames, bytes);
    let (read, write) = tokio::io::split(io);
    let timings = &shared.settings.timings;
    let writer = tokio::spawn(ws::write_loop(
        write,
        link.clone(),
        queues,
        timings.ping,
        timings.close_grace,
        WRITE_BUFFER_BYTES,
    ));
    shared.state().sockets.insert(
        id,
        SocketEntry {
            link: link.clone(),
            kind,
            token: None,
            room: None,
            channel: None,
            owner: false,
        },
    );
    let mut socket = Socket {
        shared: shared.clone(),
        id,
        link,
        reader: FrameReader::new(read),
        writer,
        pings: VecDeque::new(),
        finished_reading: false,
        authenticated: version == Version::V1,
    };
    let client = client_key_of(upgrade.client);
    let end = run(&mut socket, &upgrade, version, &client).await;
    socket.end(&end);
    // Counted here, once, whoever asked for the close: this socket, its room, its channel
    // partner, a sweep or the shutdown.
    if let (End::Close(_), Some(request)) = (&end, socket.link.close_request()) {
        if request.code != 1000 && request.frame {
            shared.metrics.reject(request.reason);
        }
    }
    let (code, reason) = match (&end, socket.link.close_request()) {
        (End::Gone, _) => (1006, "gone"),
        (_, Some(request)) => (request.code, request.reason),
        _ => (1000, ""),
    };
    {
        let mut state = shared.state();
        state.sockets.remove(&id);
        shared.update_gauges(&state);
    }
    shared.log.info(
        "connection",
        json!({
            "kind": kind.as_str(),
            "role": role_name(upgrade.route.role()),
            "code": code,
            "reason": if reason.is_empty() { Value::Null } else { json!(reason) },
            "by": match end { End::ClientClosed(_) => "client", End::Gone => "network", End::Close(_) => "relay" },
            "ms": u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
            "client": shared.log.address(upgrade.client),
        }),
    );
    socket.finish().await;
}

async fn run(socket: &mut Socket, upgrade: &Upgrade, version: Version, client: &str) -> End {
    let shared = socket.shared.clone();
    let limits = shared.limits().clone();
    if version == Version::V2
        && !shared
            .settings
            .allowed_origins
            .allows(upgrade.origin.as_deref())
    {
        return End::Close(ORIGIN);
    }
    if shared.is_shutting_down() {
        return End::Close(RESTARTING);
    }
    if version == Version::V2 {
        // Version 1's budget is spent before its upgrade, where it can still be refused with 429.
        let allowed = shared.state().connection_allowed(
            client,
            clock::now_unix_ms(),
            limits.connects_per_minute,
        );
        if !allowed {
            return End::Close(BUSY);
        }
    }
    if shared.sockets.count() > limits.max_connections {
        return End::Close(BUSY);
    }
    let kind = upgrade.route.kind(version);
    let auth = if version == Version::V2 {
        let _pending = shared.pending.enter();
        shared.metrics.pending(1);
        let result = if shared.pending.count() > limits.max_pending_auth {
            Err(End::Close(BUSY))
        } else {
            preamble(socket, &upgrade.route).await
        };
        shared.metrics.pending(-1);
        match result {
            Ok(auth) => {
                socket.authenticated = true;
                auth
            }
            Err(end) => return end,
        }
    } else {
        Auth {
            host: upgrade.v1.as_ref().and_then(|v1| v1.secret.clone()),
            ticket_hash: None,
            ticket: None,
            token: None,
        }
    };
    if let Some(digest) = auth.token {
        if let Some(entry) = shared.state().sockets.get_mut(&socket.id) {
            entry.token = Some(digest);
        }
    }
    shared.metrics.open(kind);
    let end = match &upgrade.route {
        Route::Rendezvous { room, role } => {
            rendezvous(
                socket,
                (version, room.clone()),
                *role,
                auth.host.as_deref(),
                client,
            )
            .await
        }
        Route::Carry {
            room,
            channel,
            role: Role::Host,
        } => {
            carry_host(
                socket,
                room,
                channel,
                auth.host.as_deref().unwrap_or(""),
                auth.ticket_hash.unwrap_or_default(),
                client,
            )
            .await
        }
        Route::Carry {
            room,
            channel,
            role: Role::Guest,
        } => carry_guest(socket, room, channel, auth.ticket.as_deref().unwrap_or("")).await,
        Route::Probe { .. } => {
            socket.link.control_text(json!({ "t": "ok" }).to_string());
            End::Close(Close {
                code: 1000,
                reason: "",
            })
        }
    };
    shared.metrics.close(kind);
    end
}

// ── Version 2's preamble ─────────────────────────────────────────────────────────────────────────

struct Auth {
    host: Option<String>,
    ticket_hash: Option<String>,
    ticket: Option<String>,
    /// The SHA-256 of the token accepted, when one was required.
    token: Option<[u8; 32]>,
}

#[derive(Default)]
struct AuthFrame {
    token: Option<String>,
    host: Option<String>,
    ticket_hash: Option<String>,
    ticket: Option<String>,
}

/// `{"t":"auth", …}` with only the fields the protocol names, each a string.
fn parse_auth(text: &str) -> Option<AuthFrame> {
    let Ok(Value::Object(map)) = serde_json::from_str::<Value>(text) else {
        return None;
    };
    let mut frame = AuthFrame::default();
    let mut typed = false;
    for (key, value) in map {
        let Value::String(value) = value else {
            return None;
        };
        match key.as_str() {
            "t" if value == "auth" => typed = true,
            "token" => frame.token = Some(value),
            "host" => frame.host = Some(value),
            "ticketHash" => frame.ticket_hash = Some(value),
            "ticket" => frame.ticket = Some(value),
            _ => return None,
        }
    }
    typed.then_some(frame)
}

fn hello(shared: &Shared, route: &Route) -> String {
    let mut hello = json!({
        "t": "hello",
        "v": 2,
        "caps": ["rendezvous", "carry"],
        "auth": if token_required(shared, route) { "token" } else { "none" },
        "limits": {
            "frame": MAX_BINARY_FRAME,
            "text": crate::config::MAX_TEXT_FRAME,
            "channels": shared.limits().channels_per_room,
        },
    });
    if shared.settings.expose_version {
        hello["relay"] = json!(format!("draft-canvas-relay {}", env!("DCR_VERSION")));
    }
    hello.to_string()
}

async fn preamble(socket: &mut Socket, route: &Route) -> Result<Auth, End> {
    let shared = socket.shared.clone();
    socket.link.control_text(hello(&shared, route));
    let deadline = Instant::now() + shared.settings.timings.preamble;
    let accept = Accept {
        text: Some(MAX_AUTH_FRAME),
        binary: None,
    };
    let msg = tokio::select! {
        msg = socket.reader.next(accept) => msg,
        _ = sleep_until(deadline) => return Err(End::Close(TIMEOUT)),
        _ = socket.link.closed() => return Err(End::Close(RESTARTING)),
    };
    let text = match msg {
        Ok(Msg::Text(text)) => text,
        Ok(Msg::Close(code)) => return Err(End::ClientClosed(code)),
        // One frame, and it is `auth`: not a ping, not a pong.
        Ok(_) => return Err(End::Close(INVALID)),
        Err(error) => return Err(error.into()),
    };
    let fail = |reason: &str, token_id: Option<&str>, close: Close| {
        shared.log.info(
            "auth-failed",
            json!({ "reason": reason, "token_id": token_id, "kind": route.kind(Version::V2).as_str(), "role": role_name(route.role()) }),
        );
        Err(End::Close(close))
    };
    let Some(frame) = parse_auth(&text) else {
        return fail("malformed", None, INVALID);
    };
    let secret = |value: &Option<String>| value.as_deref().is_some_and(|v| is_base64url(v, 43));
    let fields_ok = match route {
        Route::Rendezvous {
            role: Role::Host, ..
        } => secret(&frame.host) && frame.ticket.is_none() && frame.ticket_hash.is_none(),
        Route::Rendezvous {
            role: Role::Guest, ..
        } => frame.host.is_none() && frame.ticket.is_none() && frame.ticket_hash.is_none(),
        Route::Carry {
            role: Role::Host, ..
        } => secret(&frame.host) && secret(&frame.ticket_hash) && frame.ticket.is_none(),
        Route::Carry {
            role: Role::Guest, ..
        } => secret(&frame.ticket) && frame.host.is_none() && frame.ticket_hash.is_none(),
        Route::Probe { .. } => {
            frame.host.is_none() && frame.ticket.is_none() && frame.ticket_hash.is_none()
        }
    };
    if !fields_ok {
        return fail("fields", None, INVALID);
    }
    let mut accepted = None;
    if token_required(&shared, route) {
        let Some(presented) = frame.token.as_deref() else {
            return fail("missing-token", None, UNAUTHORIZED);
        };
        let id = token::id_of(presented);
        match shared.tokens().verify(presented, clock::now_unix_ms()) {
            (Verdict::Valid, digest) => accepted = digest,
            (Verdict::Expired, _) => return fail("token-expired", id, TOKEN_EXPIRED),
            (Verdict::Unknown, _) => return fail("unknown-token", id, UNAUTHORIZED),
        }
    }
    Ok(Auth {
        host: frame.host,
        ticket_hash: frame.ticket_hash,
        ticket: frame.ticket,
        token: accepted,
    })
}

// ── Rendezvous (and all of version 1) ────────────────────────────────────────────────────────────

const RENDEZVOUS: Accept = Accept {
    text: Some(MAX_TEXT_BYTES),
    binary: None,
};

async fn rendezvous(
    socket: &mut Socket,
    key: RoomKey,
    role: Role,
    secret: Option<&str>,
    client: &str,
) -> End {
    let shared = socket.shared.clone();
    let id = socket.id;
    let now = shared.now();
    let lifetime = shared.rules.lifetime_ms;
    let digest = secret.map(|s| sha256(s.as_bytes()));
    {
        let mut state = shared.state();
        let limits = shared.limits();
        let refused = match (role, digest) {
            (Role::Host, Some(digest)) => {
                if state.claims.len() >= limits.max_claims {
                    state.prune_claims(now);
                }
                let owner = check_owner(state.claim(&key, now), digest, now, lifetime);
                let fresh = matches!(owner, Owner::Claim(_));
                if owner == Owner::NotOwner {
                    // Nobody else hosts the room while its claim holds; a host there is host-taken.
                    Some(if state.rooms.get(&key).is_some_and(Room::has_host) {
                        HOST_TAKEN
                    } else {
                        NOT_OWNER
                    })
                } else if fresh && state.claims.len() >= limits.max_claims {
                    Some(BUSY)
                } else if fresh
                    && state.claims_of(client, now, &key) >= limits.max_claims_per_client
                {
                    // One client can't claim room after room until nobody else can host.
                    Some(BUSY)
                } else if !state.hosted(&key, now)
                    && state.hosted_rooms(now, &key) >= limits.max_rooms
                {
                    // Only rooms an owner has claimed take a place in max_rooms.
                    Some(BUSY)
                } else {
                    let refused = match state.rooms.get_mut(&key) {
                        Some(room) => room.admit_host(owner),
                        None => None,
                    };
                    if refused.is_none() {
                        if let Some(claim) = owner.claim() {
                            let entry = ClaimEntry {
                                claim,
                                client: client.to_owned(),
                            };
                            // A renewal keeps who made the claim; a fresh claim is this client's.
                            let entry = match state.claims.get(&key) {
                                Some(old) if !fresh => ClaimEntry {
                                    claim,
                                    client: old.client.clone(),
                                },
                                _ => entry,
                            };
                            state.claims.insert(key.clone(), entry);
                        }
                    }
                    refused
                }
            }
            (Role::Host, None) => Some(INVALID),
            (Role::Guest, _) => match state.rooms.get(&key) {
                Some(room) => room.admit_guest(Some(client)),
                None if state.hosted(&key, now) => {
                    (state.hosted_rooms(now, &key) >= limits.max_rooms).then_some(BUSY)
                }
                // A room nobody has hosted: a lobby, on its own budget.
                None => admit_lobby(&mut state, &shared, client, now),
            },
        };
        if let Some(refused) = refused {
            shared.update_gauges(&state);
            return End::Close(refused);
        }
        if !state.rooms.contains_key(&key) {
            let mut room = Room::new(now, shared.rules);
            room.opened_by = Some(client.to_owned());
            state.rooms.insert(key.clone(), room);
            shared.log.info(
                "room-open",
                json!({ "room": shared.log.room(&key.1), "version": version_number(key.0) }),
            );
        }
        let link: Arc<dyn crate::room::Outlet> = socket.link.clone();
        if let Some(room) = state.rooms.get_mut(&key) {
            room.join(id, role, Some(client.to_owned()), link, now);
        }
        if let Some(entry) = state.sockets.get_mut(&id) {
            entry.room = Some(key.clone());
            entry.owner = role == Role::Host;
        }
        shared.update_gauges(&state);
    }
    let kind = if key.0 == Version::V1 {
        Kind::V1
    } else {
        Kind::Rendezvous
    };
    let mut silence = socket.silence_deadline();
    let end = loop {
        let msg = tokio::select! {
            biased;
            _ = socket.link.closed() => break None,
            msg = socket.reader.next(RENDEZVOUS) => msg,
            _ = sleep_until(silence) => break Some(End::Close(UNRESPONSIVE)),
        };
        silence = socket.silence_deadline();
        match msg {
            Ok(Msg::Text(text)) => {
                let now = shared.now();
                let mut state = shared.state();
                if let Some(room) = state.rooms.get_mut(&key) {
                    if let Received::Delivered(bytes) = room.received(id, Some(&text), now) {
                        shared.metrics.forwarded(kind, bytes);
                    }
                }
            }
            Ok(Msg::Binary(_)) => {}
            Ok(Msg::Ping(payload)) => {
                if let Err(close) = socket.ping(payload) {
                    break Some(End::Close(close));
                }
            }
            Ok(Msg::Pong) => {}
            Ok(Msg::Close(code)) => break Some(End::ClientClosed(code)),
            Err(error) => break Some(error.into()),
        }
    };
    let mut state = shared.state();
    if let Some(room) = state.rooms.get_mut(&key) {
        match &end {
            // Closed by the relay: the room hears it go at once, with the close the client gets.
            Some(End::Close(close)) => room.close_peer(id, *close),
            _ => room.departed(id),
        }
        if room.is_empty() {
            state.rooms.remove(&key);
            shared.log.info("room-close", json!({ "room": shared.log.room(&key.1), "version": version_number(key.0), "reason": "empty" }));
        }
    }
    // As the Durable Object does: the owner's claim runs from the moment their socket goes.
    if role == Role::Host {
        let now = shared.now();
        if let (Some(digest), Some(entry)) = (digest, state.claims.get_mut(&key)) {
            if same(&entry.claim.digest, &digest) {
                entry.claim = renew(&entry.claim, now, lifetime);
            }
        }
    }
    shared.update_gauges(&state);
    drop(state);
    end.unwrap_or(End::Close(Close {
        code: 1000,
        reason: "",
    }))
}

/// Whether a guest may open a room nobody has hosted. Each client opens only a few; when all of
/// them are taken, the quietest is closed to make room, so waiting rooms can never keep owners out.
fn admit_lobby(
    state: &mut crate::relay::State,
    shared: &Shared,
    client: &str,
    now: u64,
) -> Option<Close> {
    let limits = shared.limits();
    let lobbies = state.lobbies(now);
    let mine = lobbies
        .iter()
        .filter(|key| {
            state
                .rooms
                .get(*key)
                .is_some_and(|room| room.opened_by.as_deref() == Some(client))
        })
        .count();
    if mine >= limits.max_lobbies_per_client || limits.max_lobbies == 0 {
        return Some(BUSY);
    }
    if lobbies.len() >= limits.max_lobbies {
        let quietest = lobbies
            .iter()
            .min_by_key(|key| state.rooms.get(*key).map_or(0, Room::last))
            .cloned();
        if let Some(key) = quietest {
            if let Some(mut room) = state.rooms.remove(&key) {
                room.close_all(BUSY);
            }
        }
    }
    None
}

// ── Carry channels ───────────────────────────────────────────────────────────────────────────────

const CARRY: Accept = Accept {
    text: None,
    binary: Some(MAX_BINARY_FRAME),
};

/// base64url(SHA-256(ticket)) over the ticket string as sent.
pub fn ticket_hash(ticket: &str) -> String {
    base64url(&sha256(ticket.as_bytes()))
}

async fn carry_host(
    socket: &mut Socket,
    room: &str,
    channel: &str,
    secret: &str,
    ticket_hash: String,
    client: &str,
) -> End {
    let shared = socket.shared.clone();
    let id = socket.id;
    let key = (room.to_owned(), channel.to_owned());
    let (pair_tx, pair_rx) = oneshot::channel();
    let activity = Arc::new(AtomicU64::new(shared.now()));
    {
        let mut state = shared.state();
        let now = shared.now();
        let room_key: RoomKey = (Version::V2, room.to_owned());
        // The room's current owner only: a channel never makes a claim of its own.
        let owner = match state.claim(&room_key, now) {
            Some(claim) => check_owner(
                Some(claim),
                sha256(secret.as_bytes()),
                now,
                shared.rules.lifetime_ms,
            ),
            None => Owner::NotOwner,
        };
        let Owner::Owner(claim) = owner else {
            return End::Close(NOT_OWNER);
        };
        if let Some(entry) = state.claims.get_mut(&room_key) {
            entry.claim = claim;
        }
        if state.channels.contains_key(&key) {
            return End::Close(CHANNEL_TAKEN);
        }
        let limits = shared.limits();
        if state.channels.len() >= limits.max_channels
            || state.channels_in(room) >= limits.channels_per_room
            // One client can't hold every channel the relay has, however many rooms it owns.
            || state.channels_of(client) >= limits.max_channels_per_client
        {
            return End::Close(BUSY);
        }
        state.channels.insert(
            key.clone(),
            Channel {
                host: id,
                host_link: socket.link.clone(),
                client: client.to_owned(),
                activity: activity.clone(),
                ticket_hash,
                pair: Some(pair_tx),
                guest: None,
            },
        );
        if let Some(entry) = state.sockets.get_mut(&id) {
            entry.channel = Some(key.clone());
            entry.room = Some((Version::V2, room.to_owned()));
        }
        shared.update_gauges(&state);
    }
    socket
        .link
        .control_text(json!({ "t": "waiting" }).to_string());
    let deadline = Instant::now() + shared.settings.timings.pair;
    let mut silence = socket.silence_deadline();
    let mut pair_rx = pair_rx;
    // A frame that arrived together with the pairing: the first to be carried.
    let mut first = None;
    let paired = loop {
        let msg = tokio::select! {
            biased;
            guest = &mut pair_rx => match guest {
                Ok(guest) => break Ok(guest),
                Err(_) => break Err(End::Close(PEER_CLOSED)),
            },
            _ = socket.link.closed() => break Err(End::Close(PEER_CLOSED)),
            msg = socket.reader.next(CARRY) => msg,
            _ = sleep_until(deadline) => break Err(End::Close(TIMEOUT)),
            _ = sleep_until(silence) => break Err(End::Close(UNRESPONSIVE)),
        };
        silence = socket.silence_deadline();
        match msg {
            Ok(Msg::Ping(payload)) => {
                if let Err(close) = socket.ping(payload) {
                    break Err(End::Close(close));
                }
            }
            Ok(Msg::Pong) => {}
            // Nothing is carried before `paired`. This task may only now be learning of it: the
            // guest was handed over before the owner could hear it, so ask again before judging.
            Ok(msg @ (Msg::Binary(_) | Msg::Text(_))) => match pair_rx.try_recv() {
                Ok(guest) => {
                    first = Some(msg);
                    break Ok(guest);
                }
                Err(_) => break Err(End::Close(INVALID)),
            },
            Ok(Msg::Close(code)) => break Err(End::ClientClosed(code)),
            Err(error) => break Err(error.into()),
        }
    };
    let end = match paired {
        Ok(guest) => {
            shared.log.info(
                "channel-paired",
                json!({ "room": shared.log.room(room), "channel": shared.log.room(channel) }),
            );
            let end = pipe(socket, &guest, &activity, first).await;
            // This side's own close first: once the pair hears of it, it closes this side with
            // 4410, and the first close asked for is the one sent.
            socket.end(&end);
            guest.close(PEER_CLOSED.code, PEER_CLOSED.reason);
            end
        }
        Err(end) => {
            // A guest that paired just as this side gave up is told at once.
            pair_rx.close();
            if let Ok(guest) = pair_rx.try_recv() {
                guest.close(PEER_CLOSED.code, PEER_CLOSED.reason);
            }
            end
        }
    };
    let mut state = shared.state();
    if state.channels.get(&key).is_some_and(|c| c.host == id) {
        state.channels.remove(&key);
    }
    shared.update_gauges(&state);
    drop(state);
    shared.log.info(
        "channel-close",
        json!({ "room": shared.log.room(room), "channel": shared.log.room(channel), "side": "host", "code": end_code(&end) }),
    );
    end
}

fn end_code(end: &End) -> u16 {
    match end {
        End::Close(close) => close.code,
        End::ClientClosed(code) => code.unwrap_or(1005),
        End::Gone => 1006,
    }
}

async fn carry_guest(socket: &mut Socket, room: &str, channel: &str, ticket: &str) -> End {
    let shared = socket.shared.clone();
    let key = (room.to_owned(), channel.to_owned());
    let host = {
        let mut state = shared.state();
        let Some(entry) = state.channels.get_mut(&key) else {
            drop(state);
            return guest_refused(&shared, "no-channel");
        };
        // Compared before anything else is looked at, and in constant time.
        let matches = same(ticket_hash(ticket).as_bytes(), entry.ticket_hash.as_bytes());
        if !matches {
            drop(state);
            return guest_refused(&shared, "wrong-ticket");
        }
        let Some(pair) = entry.pair.take() else {
            drop(state);
            return guest_refused(&shared, "ticket-used");
        };
        entry.guest = Some(socket.id);
        entry.activity.store(shared.now(), Ordering::Relaxed);
        let activity = entry.activity.clone();
        let host = entry.host_link.clone();
        // The owner's task has the guest before the owner can hear `paired`: the owner answers at
        // once, and its first frame read by a task still waiting for a guest closed the channel.
        if pair.send(socket.link.clone()).is_err() {
            return End::Close(PEER_CLOSED);
        }
        let paired = json!({ "t": "paired" }).to_string();
        // The guest's first: nothing can be carried to it until the owner has heard its own.
        socket.link.control_text(paired.clone());
        host.control_text(paired);
        if !shared.settings.timings.after_paired.is_zero() {
            let pause = shared.settings.timings.after_paired;
            // In place, so tasks queued behind this one (the owner's `paired` among them) still run.
            tokio::task::block_in_place(|| std::thread::sleep(pause));
        }
        if let Some(entry) = state.sockets.get_mut(&socket.id) {
            entry.channel = Some(key.clone());
            entry.room = Some((Version::V2, room.to_owned()));
        }
        (host, activity)
    };
    let (host, activity) = host;
    let end = pipe(socket, &host, &activity, None).await;
    // As on the host side: the side that broke a rule keeps its own code; only its pair gets 4410.
    socket.end(&end);
    host.close(PEER_CLOSED.code, PEER_CLOSED.reason);
    shared.log.info(
        "channel-close",
        json!({ "room": shared.log.room(room), "channel": shared.log.room(channel), "side": "guest", "code": end_code(&end) }),
    );
    end
}

/// A guest refused on its ticket: the same close whatever was wrong, so nothing is learned by trying.
fn guest_refused(shared: &Shared, reason: &str) -> End {
    shared.log.info(
        "auth-failed",
        json!({ "reason": reason, "kind": "carry", "role": "guest" }),
    );
    End::Close(UNAUTHORIZED)
}

/// Forwards this socket's frames to `other`, in order, unchanged. When `other` can't take more,
/// this side stops reading (the TCP window then stops its sender); stuck for `stuck`, both close.
/// `first` is a message already read from this socket, forwarded before any other.
async fn pipe(
    socket: &mut Socket,
    other: &Arc<Link>,
    activity: &AtomicU64,
    mut first: Option<Msg>,
) -> End {
    let shared = socket.shared.clone();
    let stuck = shared.settings.timings.stuck;
    let mut silence = socket.silence_deadline();
    loop {
        let msg = match first.take() {
            Some(msg) => Ok(msg),
            None => tokio::select! {
                biased;
                _ = socket.link.closed() => return End::Close(PEER_CLOSED),
                msg = socket.reader.next(CARRY) => msg,
                _ = sleep_until(silence) => return End::Close(UNRESPONSIVE),
            },
        };
        match msg {
            Ok(Msg::Binary(frame)) => {
                let len = frame.len();
                let sent = tokio::select! {
                    biased;
                    _ = socket.link.closed() => return End::Close(PEER_CLOSED),
                    sent = tokio::time::timeout(stuck, other.carry(frame)) => sent,
                };
                match sent {
                    Ok(Ok(())) => {
                        shared.metrics.forwarded(Kind::Carry, len);
                        activity.store(shared.now(), Ordering::Relaxed);
                    }
                    // The other side's writer has stopped: it is closing, and so is this side.
                    Ok(Err(ws::WriterStopped)) => return End::Close(PEER_CLOSED),
                    Err(_) => {
                        // Both sides get 1013: this one first, so its pair's 4410 can't overtake it.
                        socket.link.close(CONGESTED.code, CONGESTED.reason);
                        other.close_now(CONGESTED.code, CONGESTED.reason);
                        return End::Close(CONGESTED);
                    }
                }
            }
            Ok(Msg::Text(_)) => return End::Close(TEXT),
            Ok(Msg::Ping(payload)) => {
                if let Err(close) = socket.ping(payload) {
                    return End::Close(close);
                }
            }
            Ok(Msg::Pong) => {}
            Ok(Msg::Close(code)) => return End::ClientClosed(code),
            Err(error) => return error.into(),
        }
        silence = socket.silence_deadline();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes_the_ticket_string_as_sent() {
        let ticket = "A".repeat(43);
        let hash = ticket_hash(&ticket);
        assert_eq!(hash.len(), 43);
        assert!(is_base64url(&hash, 43));
        assert_eq!(hash, base64url(&sha256(ticket.as_bytes())));
        assert_ne!(ticket_hash(&"B".repeat(43)), hash);
    }

    #[test]
    fn reads_only_the_auth_frame_it_expects() {
        assert!(parse_auth(r#"{"t":"auth"}"#).is_some());
        let frame = parse_auth(
            r#"{"t":"auth","token":"dcr_x","host":"h","ticketHash":"th","ticket":"tk"}"#,
        )
        .unwrap();
        assert_eq!(frame.token.as_deref(), Some("dcr_x"));
        assert_eq!(frame.ticket_hash.as_deref(), Some("th"));
        for bad in [
            r#"{"token":"x"}"#,
            r#"{"t":"hello"}"#,
            r#"{"t":"auth","extra":"x"}"#,
            r#"{"t":"auth","token":1}"#,
            r#"["auth"]"#,
            "auth",
            "",
        ] {
            assert!(parse_auth(bad).is_none(), "{bad}");
        }
    }
}
