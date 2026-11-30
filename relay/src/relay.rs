//! The relay's shared state: rooms, owner claims, carry channels and every live socket, all in
//! memory and bounded by `[limits]`. One lock guards it and is never held across an await; carried
//! frames don't take it (they go straight from one socket's task to the other's queue).

use crate::config::{Limits, Settings};
use crate::log::Logger;
use crate::metrics::{Kind, Metrics};
use crate::room::{Claim, Close, Outlet, Room, Rules};
use crate::token::{TokenSet, Verdict};
use crate::ws::Link;
use serde_json::json;
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, RwLock};
use std::time::Instant;
use tokio::sync::{oneshot, watch};

/// Rooms of the two versions never meet, even with the same id.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Version {
    V1,
    V2,
}

pub type RoomKey = (Version, String);
pub type ChannelKey = (String, String);

impl Outlet for Link {
    fn send(&self, text: String) -> bool {
        self.send_text(text)
    }

    fn close(&self, close: Close) {
        Link::close(self, close.code, close.reason);
    }
}

pub struct Channel {
    pub host: u64,
    pub host_link: Arc<Link>,
    /// The host side's client, for the per-client channel budget.
    pub client: String,
    /// When a frame last crossed the channel, either way (the relay's clock).
    pub activity: Arc<AtomicU64>,
    /// base64url(SHA-256(ticket)), as the host registered it.
    pub ticket_hash: String,
    /// Taken when the guest pairs: a channel pairs once.
    pub pair: Option<oneshot::Sender<Arc<Link>>>,
    pub guest: Option<u64>,
}

pub struct SocketEntry {
    pub link: Arc<Link>,
    pub kind: Kind,
    /// The SHA-256 of the access token it presented, for the sweep.
    pub token: Option<[u8; 32]>,
    pub room: Option<RoomKey>,
    pub channel: Option<ChannelKey>,
    /// A rendezvous host: its token going takes the room's channels with it.
    pub owner: bool,
}

/// An owner claim, and the client that made it (for the per-client claim budget).
#[derive(Clone, Debug)]
pub struct ClaimEntry {
    pub claim: Claim,
    pub client: String,
}

/// Clients tracked by the connection rate at most; past it a new client is let through untracked
/// (the connection limits still hold) rather than refused, so a flood of addresses can't lock
/// everyone else out.
const MAX_RATE_CLIENTS: usize = 65_536;
/// Stale clients forgotten per connection, at most: pruning never stalls the lock.
const PRUNE_PER_CONNECT: usize = 8;

/// `connectionAllowed`'s sliding minute per client, with bounded upkeep: each client is queued
/// once, oldest first, and a few are looked at per connection; one still active goes to the back.
#[derive(Default)]
pub struct ConnectRate {
    times: HashMap<String, VecDeque<i64>>,
    order: VecDeque<(i64, String)>,
    cap: Option<usize>,
}

impl ConnectRate {
    pub fn with_cap(cap: usize) -> ConnectRate {
        ConnectRate {
            cap: Some(cap),
            ..ConnectRate::default()
        }
    }

    pub fn clients(&self) -> usize {
        self.times.len()
    }

    pub fn allowed(&mut self, client: &str, now: i64, limit: usize) -> bool {
        let since = now - 60_000;
        for _ in 0..PRUNE_PER_CONNECT {
            if !self.order.front().is_some_and(|(at, _)| *at <= since) {
                break;
            }
            let Some((_, key)) = self.order.pop_front() else {
                break;
            };
            match self.times.get(&key).and_then(|times| times.back().copied()) {
                Some(latest) if latest > since => self.order.push_back((latest, key)),
                _ => {
                    self.times.remove(&key);
                }
            }
        }
        if let Some(times) = self.times.get_mut(client) {
            while times.front().is_some_and(|at| *at <= since) {
                times.pop_front();
            }
            if times.len() >= limit {
                return false;
            }
            times.push_back(now);
            return true;
        }
        if self.times.len() >= self.cap.unwrap_or(MAX_RATE_CLIENTS) {
            return true;
        }
        self.times.insert(client.to_owned(), VecDeque::from([now]));
        self.order.push_back((now, client.to_owned()));
        true
    }
}

#[derive(Default)]
pub struct State {
    pub rooms: HashMap<RoomKey, Room>,
    pub claims: HashMap<RoomKey, ClaimEntry>,
    pub channels: HashMap<ChannelKey, Channel>,
    pub sockets: HashMap<u64, SocketEntry>,
    pub connects: ConnectRate,
}

impl State {
    /// Whether `client` may open another socket now: at most `limit` a minute (`connectionAllowed`).
    pub fn connection_allowed(&mut self, client: &str, now: i64, limit: usize) -> bool {
        self.connects.allowed(client, now, limit)
    }

    pub fn channels_in(&self, room: &str) -> usize {
        self.channels.keys().filter(|(r, _)| r == room).count()
    }

    pub fn channels_of(&self, client: &str) -> usize {
        self.channels
            .values()
            .filter(|c| c.client == client)
            .count()
    }

    pub fn claim(&self, key: &RoomKey, now: u64) -> Option<&Claim> {
        self.claims
            .get(key)
            .map(|entry| &entry.claim)
            .filter(|claim| now < claim.until)
    }

    /// Whether a room counts against `max_rooms`: its owner has claimed it, and the claim holds.
    pub fn hosted(&self, key: &RoomKey, now: u64) -> bool {
        self.claim(key, now).is_some()
    }

    /// Rooms counted against `max_rooms`, besides `except`.
    pub fn hosted_rooms(&self, now: u64, except: &RoomKey) -> usize {
        self.rooms
            .keys()
            .filter(|key| *key != except && self.hosted(key, now))
            .count()
    }

    /// Rooms no owner has claimed: guests waiting, on a budget of their own.
    pub fn lobbies(&self, now: u64) -> Vec<RoomKey> {
        self.rooms
            .keys()
            .filter(|key| !self.hosted(key, now))
            .cloned()
            .collect()
    }

    /// Unexpired claims `client` made, besides `except`.
    pub fn claims_of(&self, client: &str, now: u64, except: &RoomKey) -> usize {
        self.claims
            .iter()
            .filter(|(key, entry)| {
                *key != except && entry.client == client && now < entry.claim.until
            })
            .count()
    }

    /// Forgets claims that have run out.
    pub fn prune_claims(&mut self, now: u64) {
        self.claims.retain(|_, entry| now < entry.claim.until);
    }

    /// Closes both sides of every channel `select` picks with `close`.
    pub fn close_channels(
        &self,
        close: Close,
        select: impl Fn(&ChannelKey, &Channel) -> bool,
    ) -> usize {
        let mut closed = 0;
        for (key, channel) in &self.channels {
            if !select(key, channel) {
                continue;
            }
            channel.host_link.close(close.code, close.reason);
            if let Some(guest) = channel.guest.and_then(|id| self.sockets.get(&id)) {
                guest.link.close(close.code, close.reason);
            }
            closed += 1;
        }
        closed
    }
}

/// Counts live socket tasks so shutdown can wait for the last one.
pub struct Gauge(watch::Sender<usize>);

impl Gauge {
    fn new() -> Gauge {
        Gauge(watch::Sender::new(0))
    }

    pub fn enter(self: &Arc<Self>) -> GaugeGuard {
        self.0.send_modify(|n| *n += 1);
        GaugeGuard(self.clone())
    }

    pub fn count(&self) -> usize {
        *self.0.borrow()
    }

    pub async fn zero(&self) {
        let mut rx = self.0.subscribe();
        let _ = rx.wait_for(|n| *n == 0).await;
    }
}

pub struct GaugeGuard(Arc<Gauge>);

impl Drop for GaugeGuard {
    fn drop(&mut self) {
        self.0 .0.send_modify(|n| *n = n.saturating_sub(1));
    }
}

pub struct Shared {
    pub settings: Settings,
    pub rules: Rules,
    pub tokens: RwLock<Arc<TokenSet>>,
    state: Mutex<State>,
    pub metrics: Metrics,
    pub log: Logger,
    epoch: Instant,
    pub shutting_down: AtomicBool,
    next_id: AtomicU64,
    /// Sockets past the upgrade, of any kind; and of those, the ones still in their preamble.
    pub sockets: Arc<Gauge>,
    pub pending: Arc<Gauge>,
    /// Connections each client holds before their upgrade (by `clientKey`), for
    /// `max_http_per_client`. Its own lock: the accept loop never waits on the state's.
    pub http_clients: Mutex<HashMap<String, usize>>,
}

impl Shared {
    pub fn new(settings: Settings, log: Logger) -> Shared {
        Shared {
            rules: Rules::from(&settings.limits),
            tokens: RwLock::new(Arc::new(settings.tokens.clone())),
            settings,
            state: Mutex::new(State::default()),
            metrics: Metrics::default(),
            log,
            epoch: Instant::now(),
            shutting_down: AtomicBool::new(false),
            next_id: AtomicU64::new(1),
            sockets: Arc::new(Gauge::new()),
            pending: Arc::new(Gauge::new()),
            http_clients: Mutex::new(HashMap::new()),
        }
    }

    pub fn limits(&self) -> &Limits {
        &self.settings.limits
    }

    /// Milliseconds on the relay's own monotonic clock (rooms, claims, rates).
    pub fn now(&self) -> u64 {
        u64::try_from(self.epoch.elapsed().as_millis()).unwrap_or(u64::MAX)
    }

    pub fn next_id(&self) -> u64 {
        self.next_id.fetch_add(1, Ordering::Relaxed)
    }

    /// The state, even if a thread panicked holding it: every change to it is a whole step, and the
    /// relay keeps serving rather than poisoning every later connection.
    pub fn state(&self) -> MutexGuard<'_, State> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn tokens(&self) -> Arc<TokenSet> {
        self.tokens
            .read()
            .map(|t| t.clone())
            .unwrap_or_else(|poisoned| poisoned.into_inner().clone())
    }

    pub fn set_tokens(&self, tokens: TokenSet) {
        let mut current = self
            .tokens
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *current = Arc::new(tokens);
    }

    pub fn is_shutting_down(&self) -> bool {
        self.shutting_down.load(Ordering::SeqCst)
    }

    pub fn update_gauges(&self, state: &State) {
        self.metrics.set_rooms(state.rooms.len());
        self.metrics.set_channels(state.channels.len());
    }

    /// Closes every socket whose token has expired (4402) or is no longer configured (4401). A
    /// rendezvous host's token going closes its room's channels too: owners' with the same code,
    /// collaborators' as their other side going (4410).
    pub fn sweep_tokens(&self, now_unix_ms: i64) {
        let tokens = self.tokens();
        let mut state = self.state();
        let mut closing: Vec<(u64, Close)> = Vec::new();
        let mut rooms: Vec<(RoomKey, Close)> = Vec::new();
        for (id, entry) in &state.sockets {
            let Some(digest) = &entry.token else { continue };
            let close = match tokens.status(digest, now_unix_ms) {
                Verdict::Valid => continue,
                Verdict::Expired => Close {
                    code: 4402,
                    reason: "token-expired",
                },
                Verdict::Unknown => Close {
                    code: 4401,
                    reason: "unauthorized",
                },
            };
            closing.push((*id, close));
            if entry.owner {
                if let Some(key) = &entry.room {
                    rooms.push((key.clone(), close));
                }
            }
        }
        // A room whose owner's token goes closes whole, with all its channels, and its claim is
        // dropped: nobody waits on in a room its owner can no longer open.
        for (key, close) in rooms {
            if let Some(mut room) = state.rooms.remove(&key) {
                room.close_all(close);
            }
            state.claims.remove(&key);
            if key.0 == Version::V2 {
                let closed = state.close_channels(close, |(room, _), _| *room == key.1);
                self.log.info(
                    "room-close",
                    json!({ "room": self.log.room(&key.1), "version": 2, "reason": close.reason, "channels": closed }),
                );
            }
        }
        for (id, close) in closing {
            let Some(entry) = state.sockets.get(&id) else {
                continue;
            };
            let link = entry.link.clone();
            let room = entry.room.clone();
            let kind = entry.kind;
            if link.is_closing() {
                continue;
            }
            self.log.info(
                "token-closed",
                json!({ "kind": kind.as_str(), "code": close.code, "reason": close.reason }),
            );
            // A rendezvous socket leaves its room at once, so the room hears it go.
            match room.and_then(|key| state.rooms.get_mut(&key).map(|room| (room, id))) {
                Some((room, id)) if room.contains(id) => room.close_peer(id, close),
                _ => {
                    link.close(close.code, close.reason);
                }
            }
        }
    }

    /// Closes every socket for a shutdown: everyone at once, nobody told about anybody else.
    pub fn close_all(&self, code: u16, reason: &'static str) {
        let state = self.state();
        for entry in state.sockets.values() {
            entry.link.close(code, reason);
        }
    }

    /// Closes rooms that have gone quiet or reached their lifetime, with their channels; closes
    /// channels whose room's claim has run out or that have carried nothing for
    /// `channel_idle_ms`; and forgets claims run out.
    pub fn sweep_rooms(&self) {
        let now = self.now();
        let mut state = self.state();
        let mut activity: HashMap<&str, u64> = HashMap::new();
        for ((room, _), channel) in &state.channels {
            let at = channel.activity.load(Ordering::Relaxed);
            let latest = activity.entry(room.as_str()).or_insert(0);
            *latest = (*latest).max(at);
        }
        let activity: HashMap<String, u64> = activity
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v))
            .collect();
        let mut gone = Vec::new();
        for (key, room) in state.rooms.iter_mut() {
            let channels = if key.0 == Version::V2 {
                activity.get(&key.1).copied().unwrap_or(0)
            } else {
                0
            };
            let closed = room.sweep_with(now, channels);
            if !closed.is_empty() || room.is_empty() {
                gone.push((key.clone(), closed.len()));
            }
        }
        for (key, closed) in gone {
            state.rooms.remove(&key);
            if closed > 0 {
                let channels = if key.0 == Version::V2 {
                    state.close_channels(EXPIRED_ROOM, |(room, _), _| *room == key.1)
                } else {
                    0
                };
                self.log.info(
                    "room-close",
                    json!({ "room": self.log.room(&key.1), "version": version_number(key.0), "reason": "swept", "sockets": closed, "channels": channels }),
                );
            }
        }
        // A channel lives no longer than its room's claim, and not long once it falls silent.
        let idle = self.limits().channel_idle_ms;
        let orphaned = state.close_channels(EXPIRED_ROOM, |(room, _), _| {
            state.claim(&(Version::V2, room.clone()), now).is_none()
        });
        let quiet = state.close_channels(IDLE_CHANNEL, |_, channel| {
            channel.guest.is_some()
                && now
                    >= channel
                        .activity
                        .load(Ordering::Relaxed)
                        .saturating_add(idle)
        });
        if orphaned + quiet > 0 {
            self.log.info(
                "channels-swept",
                json!({ "unclaimed": orphaned, "idle": quiet }),
            );
        }
        if state.claims.len() > state.rooms.len() {
            state.prune_claims(now);
        }
        self.update_gauges(&state);
    }
}

/// A room swept away takes its channels with it.
const EXPIRED_ROOM: Close = Close {
    code: 1001,
    reason: "expired",
};
const IDLE_CHANNEL: Close = Close {
    code: 1001,
    reason: "idle",
};

pub fn version_number(version: Version) -> u8 {
    match version {
        Version::V1 => 1,
        Version::V2 => 2,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn holds_a_whole_64_to_one_clients_budget() {
        let mut state = State::default();
        let key = |a: &str| crate::net::client_key(a);
        for i in 0..60 {
            assert!(state.connection_allowed(&key(&format!("2001:db8:1:2::{i:x}")), 1000, 60));
        }
        assert!(!state.connection_allowed(&key("2001:db8:1:2:ffff::9"), 1000, 60));
        assert!(state.connection_allowed(&key("2001:db8:1:3::1"), 1000, 60));
        // A minute later the budget is back.
        assert!(state.connection_allowed(&key("2001:db8:1:2::1"), 61_000, 60));
    }

    // Was: past 10,000 clients every connection scanned them all under the global lock.
    #[test]
    fn keeps_its_upkeep_bounded_and_its_size_capped() {
        let mut rate = ConnectRate::with_cap(100);
        for i in 0..100 {
            assert!(rate.allowed(&format!("c{i}"), 0, 1));
        }
        assert_eq!(rate.clients(), 100);
        // Full: a new client is let through untracked, never refused for others' numbers.
        assert!(rate.allowed("new", 0, 1));
        assert!(rate.allowed("new", 1, 1));
        assert_eq!(rate.clients(), 100);
        // A minute on, each connection forgets a few stale clients, never all of them at once.
        assert!(rate.allowed("later", 70_000, 1));
        assert_eq!(rate.clients(), 100 - PRUNE_PER_CONNECT + 1);
        for i in 0..20 {
            rate.allowed(&format!("more{i}"), 70_000, 1);
        }
        assert!(rate.clients() <= 100);
        // A tracked client is still held to its budget.
        assert!(!rate.allowed("later", 70_001, 1));
    }

    #[test]
    fn counts_from_the_first_millisecond() {
        let mut state = State::default();
        assert!(state.connection_allowed("a", 0, 1));
        assert!(!state.connection_allowed("a", 10, 1));
        assert!(state.connection_allowed("a", 60_001, 1));
    }
}
