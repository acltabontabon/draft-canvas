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

#[derive(Default)]
pub struct State {
    pub rooms: HashMap<RoomKey, Room>,
    pub claims: HashMap<RoomKey, Claim>,
    pub channels: HashMap<ChannelKey, Channel>,
    pub sockets: HashMap<u64, SocketEntry>,
    connects: HashMap<String, VecDeque<i64>>,
}

impl State {
    /// Whether `client` may open another socket now: at most `limit` a minute (`connectionAllowed`).
    pub fn connection_allowed(&mut self, client: &str, now: i64, limit: usize) -> bool {
        let since = now - 60_000;
        if self.connects.len() > 10_000 {
            self.connects
                .retain(|_, times| times.back().is_some_and(|at| *at > since));
        }
        let times = self.connects.entry(client.to_owned()).or_default();
        while times.front().is_some_and(|at| *at <= since) {
            times.pop_front();
        }
        if times.len() >= limit {
            return false;
        }
        times.push_back(now);
        true
    }

    pub fn channels_in(&self, room: &str) -> usize {
        self.channels.keys().filter(|(r, _)| r == room).count()
    }

    /// Forgets claims that have run out; and if there are still too many, says so.
    pub fn prune_claims(&mut self, now: u64) {
        self.claims.retain(|_, claim| now < claim.until);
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
        let mut rooms: Vec<(String, Close)> = Vec::new();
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
                if let Some((Version::V2, room)) = &entry.room {
                    rooms.push((room.clone(), close));
                }
            }
        }
        for (room, close) in rooms {
            for ((channel_room, _), channel) in &state.channels {
                if *channel_room != room {
                    continue;
                }
                closing.push((channel.host, close));
                if let Some(guest) = channel.guest {
                    closing.push((
                        guest,
                        Close {
                            code: 4410,
                            reason: "peer-closed",
                        },
                    ));
                }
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

    /// Closes rooms that have gone quiet or reached their lifetime, and forgets claims run out.
    pub fn sweep_rooms(&self) {
        let now = self.now();
        let mut state = self.state();
        let mut gone = Vec::new();
        for (key, room) in state.rooms.iter_mut() {
            let closed = room.sweep(now);
            if !closed.is_empty() || room.is_empty() {
                gone.push((key.clone(), closed.len()));
            }
        }
        for (key, closed) in gone {
            state.rooms.remove(&key);
            if closed > 0 {
                self.log.info(
                    "room-close",
                    json!({ "room": self.log.room(&key.1), "version": version_number(key.0), "reason": "swept", "sockets": closed }),
                );
            }
        }
        if state.claims.len() > state.rooms.len() {
            state.prune_claims(now);
        }
        self.update_gauges(&state);
    }
}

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

    #[test]
    fn counts_from_the_first_millisecond() {
        let mut state = State::default();
        assert!(state.connection_allowed("a", 0, 1));
        assert!(!state.connection_allowed("a", 10, 1));
        assert!(state.connection_allowed("a", 60_001, 1));
    }
}
