//! A rendezvous room: version 1's rules from `www/cloudflare/relay-room.js`, unchanged. Who may
//! join, the owner's claim, what happens to each frame, and when a room goes quiet or expires.
//! Version 2's rendezvous sockets run exactly these rules after their preamble.

use crate::config::{Limits, MAX_DATA, MAX_TEXT_FRAME};
use crate::encoding::{guest_tag, is_guest_tag, same};
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Close {
    pub code: u16,
    pub reason: &'static str,
}

pub const HOST_TAKEN: Close = Close {
    code: 4001,
    reason: "host-taken",
};
pub const ROOM_FULL: Close = Close {
    code: 4002,
    reason: "room-full",
};
pub const NOT_OWNER: Close = Close {
    code: 4003,
    reason: "not-owner",
};
pub const REPLACED: Close = Close {
    code: 4004,
    reason: "replaced",
};
pub const BINARY: Close = Close {
    code: 1003,
    reason: "binary",
};
pub const TOO_LARGE: Close = Close {
    code: 1009,
    reason: "too-large",
};
pub const RATE: Close = Close {
    code: 1008,
    reason: "rate",
};
pub const CONGESTED: Close = Close {
    code: 1008,
    reason: "congested",
};
pub const INVALID: Close = Close {
    code: 1008,
    reason: "invalid",
};
pub const IDLE: Close = Close {
    code: 1001,
    reason: "idle",
};
pub const EXPIRED: Close = Close {
    code: 1001,
    reason: "expired",
};

/// Where a room's messages go. The relay's is a socket's `Link`; tests record what was sent.
pub trait Outlet: Send + Sync {
    /// Queues a text frame; `false` if the client isn't keeping up.
    fn send(&self, text: String) -> bool;
    fn close(&self, close: Close);
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Host,
    Guest,
}

/// What a room remembers of its owner: the SHA-256 of their secret, until a lifetime after they
/// were last connected.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Claim {
    pub digest: [u8; 32],
    pub until: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Owner {
    /// The claim's owner, with the claim renewed.
    Owner(Claim),
    /// First host, or the old claim ran out.
    Claim(Claim),
    NotOwner,
}

impl Owner {
    pub fn claim(self) -> Option<Claim> {
        match self {
            Owner::Owner(claim) | Owner::Claim(claim) => Some(claim),
            Owner::NotOwner => None,
        }
    }
}

/// Whether a host presenting `digest` owns the room (`checkOwner`).
pub fn check_owner(claim: Option<&Claim>, digest: [u8; 32], now: u64, lifetime: u64) -> Owner {
    match claim {
        Some(claim) if now < claim.until => {
            if same(&claim.digest, &digest) {
                Owner::Owner(renew(claim, now, lifetime))
            } else {
                Owner::NotOwner
            }
        }
        _ => Owner::Claim(Claim {
            digest,
            until: now + lifetime,
        }),
    }
}

/// The claim kept for a lifetime from now: renewed whenever the owner connects and whenever the
/// owner's socket goes, so a session longer than one lifetime keeps its owner.
pub fn renew(claim: &Claim, now: u64, lifetime: u64) -> Claim {
    Claim {
        digest: claim.digest,
        until: now + lifetime,
    }
}

struct Peer {
    id: u64,
    role: Role,
    tag: Option<String>,
    client: Option<String>,
    tokens: f64,
    at: u64,
    bad: u32,
    out: Arc<dyn Outlet>,
}

/// What became of a frame, for the relay's counters.
#[derive(Debug, PartialEq, Eq)]
pub enum Received {
    Delivered(usize),
    Dropped,
    Closed,
}

pub struct Room {
    peers: Vec<Peer>,
    born: u64,
    last: u64,
    rules: Rules,
    /// Guests whose leaving the owner has not been told yet: its queue was full when they went
    /// (`settle`).
    owed: Vec<String>,
    /// Who opened the room (its first socket's client), for the per-client budget of rooms no
    /// owner has claimed.
    pub opened_by: Option<String>,
}

/// The most leavings a room keeps for an owner that isn't keeping up. Past it the oldest goes
/// unsaid, and the owner keeps a knock nobody is behind until it answers it.
const MAX_OWED: usize = 256;

/// The parts of `[limits]` a room reads.
#[derive(Clone, Copy, Debug)]
pub struct Rules {
    pub max_guests: usize,
    pub max_guests_per_client: usize,
    pub rate_messages: u32,
    pub rate_window_ms: u64,
    pub max_bad_frames: u32,
    pub idle_ms: u64,
    pub lifetime_ms: u64,
}

impl From<&Limits> for Rules {
    fn from(l: &Limits) -> Self {
        Rules {
            max_guests: l.max_guests,
            max_guests_per_client: l.max_guests_per_client,
            rate_messages: l.rate_messages,
            rate_window_ms: l.rate_window_ms,
            max_bad_frames: l.max_bad_frames,
            idle_ms: l.idle_ms,
            lifetime_ms: l.lifetime_ms,
        }
    }
}

fn ready() -> String {
    json!({ "event": "ready" }).to_string()
}

fn host_event(present: bool) -> String {
    json!({ "event": "host", "present": present }).to_string()
}

fn left(tag: &str) -> String {
    json!({ "event": "left", "from": tag }).to_string()
}

fn message(from: &str, data: &str) -> String {
    json!({ "from": from, "data": data }).to_string()
}

/// `{ to, data }` with exactly those two string fields, or `None`.
fn read_frame(text: &str) -> Option<(String, String)> {
    let Ok(Value::Object(map)) = serde_json::from_str::<Value>(text) else {
        return None;
    };
    if map.len() != 2 {
        return None;
    }
    let to = map.get("to")?.as_str()?;
    let data = map.get("data")?.as_str()?;
    // Counted as JavaScript counts a string's length, as version 1 does.
    if data.encode_utf16().count() > MAX_DATA {
        return None;
    }
    Some((to.to_owned(), data.to_owned()))
}

impl Room {
    pub fn new(now: u64, rules: Rules) -> Room {
        Room {
            peers: Vec::new(),
            born: now,
            last: now,
            rules,
            owed: Vec::new(),
            opened_by: None,
        }
    }

    /// The room's latest activity.
    pub fn last(&self) -> u64 {
        self.last
    }

    pub fn is_empty(&self) -> bool {
        self.peers.is_empty()
    }

    pub fn len(&self) -> usize {
        self.peers.len()
    }

    pub fn has_host(&self) -> bool {
        self.peers.iter().any(|p| p.role == Role::Host)
    }

    pub fn contains(&self, id: u64) -> bool {
        self.peers.iter().any(|p| p.id == id)
    }

    fn guests(&self) -> impl Iterator<Item = &Peer> {
        self.peers.iter().filter(|p| p.role == Role::Guest)
    }

    pub fn tag_of(&self, id: u64) -> Option<&str> {
        self.peers
            .iter()
            .find(|p| p.id == id)
            .and_then(|p| p.tag.as_deref())
    }

    /// Whether a new guest may join as the room stands: `None`, or the close it gets.
    pub fn admit_guest(&self, client: Option<&str>) -> Option<Close> {
        let guests: Vec<&Peer> = self.guests().collect();
        if guests.len() >= self.rules.max_guests {
            return Some(ROOM_FULL);
        }
        if let Some(client) = client {
            let mine = guests
                .iter()
                .filter(|g| g.client.as_deref() == Some(client))
                .count();
            if mine >= self.rules.max_guests_per_client {
                return Some(ROOM_FULL);
            }
        }
        None
    }

    /// Whether a host may take the room, given `check_owner`'s answer (`admitHost`). The owner
    /// coming back while the relay still holds their previous socket takes the room back: that
    /// socket is closed (4004), and guests hear the host go and come back, so they knock again.
    pub fn admit_host(&mut self, owner: Owner) -> Option<Close> {
        let host = self
            .peers
            .iter()
            .find(|p| p.role == Role::Host)
            .map(|p| p.id);
        if host.is_some() && !matches!(owner, Owner::Owner(_)) {
            return Some(HOST_TAKEN);
        }
        if owner == Owner::NotOwner {
            return Some(NOT_OWNER);
        }
        if let Some(host) = host {
            self.close_peer(host, REPLACED);
        }
        None
    }

    /// Adds an admitted socket and tells the room. Returns the guest's tag.
    pub fn join(
        &mut self,
        id: u64,
        role: Role,
        client: Option<String>,
        out: Arc<dyn Outlet>,
        now: u64,
    ) -> Option<String> {
        let tag = (role == Role::Guest).then(|| loop {
            let tag = guest_tag();
            if !self
                .peers
                .iter()
                .any(|p| p.tag.as_deref() == Some(tag.as_str()))
            {
                break tag;
            }
        });
        if self.peers.is_empty() {
            self.born = now;
        }
        self.peers.push(Peer {
            id,
            role,
            tag: tag.clone(),
            client,
            tokens: f64::from(self.rules.rate_messages),
            at: now,
            bad: 0,
            out: out.clone(),
        });
        // An arrival is activity only where there is a host to meet: guests coming and going in a
        // room nobody has hosted must not keep it, and its place, from ever going idle.
        if self.has_host() {
            self.last = self.last.max(now);
        }
        let mut stalled = Vec::new();
        match role {
            Role::Host => {
                if !out.send(ready()) {
                    stalled.push(id);
                }
                for guest in self.guests() {
                    if !guest.out.send(host_event(true)) {
                        stalled.push(guest.id);
                    }
                }
            }
            Role::Guest => {
                if !out.send(host_event(self.has_host())) {
                    stalled.push(id);
                }
            }
        }
        self.close_stalled(stalled);
        tag
    }

    fn close_stalled(&mut self, mut stalled: Vec<u64>) {
        // A client that isn't reading is closed; telling the room may stall another, so repeat.
        while let Some(id) = stalled.pop() {
            stalled.extend(self.remove(id, Some(CONGESTED)));
        }
    }

    /// Takes a socket out and tells the room; returns sockets found not reading on the way.
    fn remove(&mut self, id: u64, close: Option<Close>) -> Vec<u64> {
        let Some(index) = self.peers.iter().position(|p| p.id == id) else {
            return Vec::new();
        };
        let peer = self.peers.remove(index);
        if let Some(close) = close {
            peer.out.close(close);
        }
        let mut stalled = Vec::new();
        match peer.role {
            Role::Host => {
                // Its door went with it: the next socket starts with nobody to be told about.
                self.owed.clear();
                for guest in self.guests() {
                    if !guest.out.send(host_event(false)) {
                        stalled.push(guest.id);
                    }
                }
            }
            Role::Guest => {
                if let Some(tag) = peer.tag {
                    if self.owed.len() >= MAX_OWED {
                        self.owed.remove(0);
                    }
                    self.owed.push(tag);
                    self.settle();
                }
            }
        }
        stalled
    }

    /// Tells the owner who has left, in the order they went, as far as its queue has room. An
    /// owner that isn't keeping up is never closed for it, as it is never closed past its rate:
    /// closed, every knock at its door was forgotten, and anyone holding the link could bring
    /// that about by filling a slow owner's queue and leaving. What it has no room for waits
    /// until the next frame to or from it; a guest's own frames it has no room for are dropped
    /// (`received`), so a leaving said late is still said after everything of theirs it was sent.
    /// An owner that has really gone stops answering the socket's pings and is closed for that.
    fn settle(&mut self) {
        let Some(host) = self.peers.iter().find(|p| p.role == Role::Host) else {
            self.owed.clear();
            return;
        };
        let told = self
            .owed
            .iter()
            .take_while(|tag| host.out.send(left(tag)))
            .count();
        self.owed.drain(..told);
    }

    /// Closes a socket from the relay's side and tells the room at once (`closePeer`).
    pub fn close_peer(&mut self, id: u64, close: Close) {
        let stalled = self.remove(id, Some(close));
        self.close_stalled(stalled);
    }

    /// A socket closed from the client's side or failed. Safe for a socket already gone.
    pub fn departed(&mut self, id: u64) {
        let stalled = self.remove(id, None);
        self.close_stalled(stalled);
    }

    /// One frame from socket `id`: its text, or `None` for a binary frame. Applies every limit in
    /// order (type, size, rate, shape), then delivers the frame, drops it, or closes the socket.
    pub fn received(&mut self, id: u64, text: Option<&str>, now: u64) -> Received {
        let Some(index) = self.peers.iter().position(|p| p.id == id) else {
            return Received::Dropped;
        };
        let Some(text) = text else {
            self.close_peer(id, BINARY);
            return Received::Closed;
        };
        if text.encode_utf16().count() > MAX_TEXT_FRAME {
            self.close_peer(id, TOO_LARGE);
            return Received::Closed;
        }
        let guests = self.guests().count();
        let rules = self.rules;
        let peer = &mut self.peers[index];
        // The host answers every guest, so its budget is one guest's for each guest in the room.
        let budget = if peer.role == Role::Host {
            f64::from(rules.rate_messages) * guests.max(1) as f64
        } else {
            f64::from(rules.rate_messages)
        };
        let refill = now.saturating_sub(peer.at) as f64 * budget / rules.rate_window_ms as f64;
        let tokens = budget.min(peer.tokens + refill);
        if tokens < 1.0 {
            // The owner past its budget loses the frame, never its socket: closed, every knock at
            // its door was forgotten, which link holders knocking in a burst could repeat at will.
            if peer.role == Role::Host {
                peer.tokens = tokens;
                peer.at = now;
                return Received::Dropped;
            }
            self.close_peer(id, RATE);
            return Received::Closed;
        }
        peer.tokens = tokens - 1.0;
        peer.at = now;

        let frame = read_frame(text);
        let addressed = match (&frame, peer.role) {
            (Some((to, _)), Role::Guest) => to == "host",
            (Some((to, _)), Role::Host) => is_guest_tag(to),
            (None, _) => false,
        };
        let Some((to, data)) = frame.filter(|_| addressed) else {
            peer.bad += 1;
            if peer.bad > rules.max_bad_frames {
                self.close_peer(id, INVALID);
                return Received::Closed;
            }
            return Received::Dropped;
        };
        let role = peer.role;
        let from_tag = peer.tag.clone();
        self.settle();
        // A frame for someone not here is dropped quietly: a guest may knock before the owner
        // arrives, and a guest may leave while the owner's answer is on its way.
        let target = match role {
            Role::Guest => self.peers.iter().find(|p| p.role == Role::Host),
            Role::Host => self
                .guests()
                .find(|g| g.tag.as_deref() == Some(to.as_str())),
        };
        let Some(target) = target else {
            return Received::Dropped;
        };
        let text = match role {
            Role::Guest => message(from_tag.as_deref().unwrap_or(""), &data),
            Role::Host => message("host", &data),
        };
        let len = data.len();
        if target.out.send(text) {
            // Only a frame that reached someone is activity: knocking on an empty room isn't.
            self.last = self.last.max(now);
            Received::Delivered(len)
        } else if target.role == Role::Host {
            // The owner with no room for it loses the frame, never its socket (`settle`). A knock
            // lost this way goes unanswered, which the knocker's page says as a busy door.
            Received::Dropped
        } else {
            let stalled = target.id;
            self.close_stalled(vec![stalled]);
            Received::Dropped
        }
    }

    /// When the room next needs looking at: whichever comes first of going idle and expiring.
    pub fn deadline(&self) -> Option<u64> {
        (!self.peers.is_empty())
            .then(|| (self.last + self.rules.idle_ms).min(self.born + self.rules.lifetime_ms))
    }

    /// Closes the whole room if it has gone idle or reached its lifetime; everyone goes at once, so
    /// nobody is told about anybody else. Returns the ids closed.
    pub fn sweep(&mut self, now: u64) -> Vec<u64> {
        self.sweep_with(now, 0)
    }

    /// `sweep`, counting `activity` (the room's carry channels' latest frame) as the room's too: a
    /// session's traffic moves to its channels, and its rendezvous room must not idle under it.
    pub fn sweep_with(&mut self, now: u64, activity: u64) -> Vec<u64> {
        if self.peers.is_empty() {
            return Vec::new();
        }
        let last = self.last.max(activity);
        let close = if now >= self.born + self.rules.lifetime_ms {
            EXPIRED
        } else if now >= last + self.rules.idle_ms {
            IDLE
        } else {
            return Vec::new();
        };
        self.close_all(close)
    }

    /// Closes every socket at once, telling nobody about anybody else.
    pub fn close_all(&mut self, close: Close) -> Vec<u64> {
        let peers = std::mem::take(&mut self.peers);
        for peer in &peers {
            peer.out.close(close);
        }
        peers.iter().map(|p| p.id).collect()
    }

    pub fn host_id(&self) -> Option<u64> {
        self.peers
            .iter()
            .find(|p| p.role == Role::Host)
            .map(|p| p.id)
    }

    #[cfg(test)]
    fn bad(&self, id: u64) -> u32 {
        self.peers.iter().find(|p| p.id == id).map_or(0, |p| p.bad)
    }

    #[cfg(test)]
    fn born(&self) -> u64 {
        self.born
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[derive(Default)]
    struct Fake {
        sent: Mutex<Vec<Value>>,
        closed: Mutex<Option<Close>>,
    }

    impl Outlet for Fake {
        fn send(&self, text: String) -> bool {
            self.sent
                .lock()
                .unwrap()
                .push(serde_json::from_str(&text).unwrap());
            true
        }
        fn close(&self, close: Close) {
            let mut closed = self.closed.lock().unwrap();
            if closed.is_none() {
                *closed = Some(close);
            }
        }
    }

    impl Fake {
        fn sent(&self) -> Vec<Value> {
            self.sent.lock().unwrap().clone()
        }
        fn last(&self) -> Value {
            self.sent().last().cloned().unwrap_or(Value::Null)
        }
        fn closed(&self) -> Option<Close> {
            *self.closed.lock().unwrap()
        }
    }

    const DEFAULT: Rules = Rules {
        max_guests: 32,
        max_guests_per_client: 4,
        rate_messages: 30,
        rate_window_ms: 10_000,
        max_bad_frames: 20,
        idle_ms: 15 * 60_000,
        lifetime_ms: 12 * 60 * 60_000,
    };
    const MINUTE: u64 = 60_000;

    struct World {
        room: Room,
        next: u64,
        fakes: Vec<(u64, Arc<Fake>)>,
    }

    impl World {
        fn new() -> World {
            World {
                room: Room::new(0, DEFAULT),
                next: 1,
                fakes: Vec::new(),
            }
        }

        fn join(
            &mut self,
            role: Role,
            now: u64,
            client: Option<&str>,
        ) -> Result<(u64, Arc<Fake>), Close> {
            if role == Role::Host {
                if let Some(refused) = self.room.admit_host(Owner::Claim(Claim {
                    digest: [0; 32],
                    until: u64::MAX,
                })) {
                    return Err(refused);
                }
            } else if let Some(refused) = self.room.admit_guest(client) {
                return Err(refused);
            }
            let id = self.next;
            self.next += 1;
            let fake = Arc::new(Fake::default());
            self.room
                .join(id, role, client.map(str::to_owned), fake.clone(), now);
            self.fakes.push((id, fake.clone()));
            Ok((id, fake))
        }

        fn host(&mut self, now: u64) -> (u64, Arc<Fake>) {
            self.join(Role::Host, now, None).unwrap()
        }

        fn guest(&mut self, now: u64) -> (u64, Arc<Fake>) {
            self.join(Role::Guest, now, None).unwrap()
        }

        fn tag(&self, id: u64) -> String {
            self.room.tag_of(id).unwrap().to_owned()
        }

        fn send(&mut self, id: u64, frame: Value, now: u64) -> Received {
            self.room.received(id, Some(&frame.to_string()), now)
        }

        fn raw(&mut self, id: u64, text: &str, now: u64) -> Received {
            self.room.received(id, Some(text), now)
        }
    }

    #[test]
    fn owns_a_room_until_a_lifetime_after_the_owner_was_last_there() {
        let life = DEFAULT.lifetime_ms;
        let first = check_owner(None, [1; 32], 1000, life);
        assert_eq!(
            first,
            Owner::Claim(Claim {
                digest: [1; 32],
                until: 1000 + life
            })
        );
        let claim = first.claim().unwrap();
        assert_eq!(
            check_owner(Some(&claim), [1; 32], 2000, life),
            Owner::Owner(Claim {
                digest: [1; 32],
                until: 2000 + life
            })
        );
        assert_eq!(
            check_owner(Some(&claim), [2; 32], 2000, life),
            Owner::NotOwner
        );
        assert!(matches!(
            check_owner(Some(&claim), [2; 32], 1000 + life, life),
            Owner::Claim(_)
        ));
        // The owner's socket is swept near the end of a lifetime and reconnects a second later;
        // someone holding the link tries to host in between.
        let renewed = renew(
            &check_owner(None, [1; 32], 0, life).claim().unwrap(),
            life - 1,
            life,
        );
        assert_eq!(
            check_owner(Some(&renewed), [2; 32], life + 500, life),
            Owner::NotOwner
        );
        assert!(matches!(
            check_owner(Some(&renewed), [1; 32], life + 1000, life),
            Owner::Owner(_)
        ));
    }

    #[test]
    fn greets_the_host_and_tells_guests_whether_it_is_there() {
        let mut w = World::new();
        let (_, early) = w.guest(0);
        assert_eq!(
            early.sent(),
            vec![json!({ "event": "host", "present": false })]
        );
        let (host, host_out) = w.host(0);
        assert_eq!(host_out.sent(), vec![json!({ "event": "ready" })]);
        assert_eq!(early.last(), json!({ "event": "host", "present": true }));
        let (_, late) = w.guest(0);
        assert_eq!(
            late.sent(),
            vec![json!({ "event": "host", "present": true })]
        );
        w.room.departed(host);
        assert_eq!(early.last(), json!({ "event": "host", "present": false }));
        assert_eq!(late.last(), json!({ "event": "host", "present": false }));
    }

    #[test]
    fn routes_a_guest_to_the_host_and_the_host_to_one_guest() {
        let mut w = World::new();
        let (host, host_out) = w.host(0);
        let (a, a_out) = w.guest(0);
        let (b, b_out) = w.guest(0);
        assert_eq!(
            w.send(a, json!({ "to": "host", "data": "knock" }), 0),
            Received::Delivered(5)
        );
        assert_eq!(
            host_out.last(),
            json!({ "from": w.tag(a), "data": "knock" })
        );
        w.send(host, json!({ "to": w.tag(b), "data": "offer" }), 0);
        assert_eq!(b_out.last(), json!({ "from": "host", "data": "offer" }));
        assert_eq!(
            a_out.sent(),
            vec![json!({ "event": "host", "present": true })]
        );
    }

    #[test]
    fn lets_guests_reach_only_the_host() {
        let mut w = World::new();
        let (_, host_out) = w.host(0);
        let (a, _) = w.guest(0);
        let (b, b_out) = w.guest(0);
        w.send(a, json!({ "to": w.tag(b), "data": "hi" }), 0);
        w.send(a, json!({ "to": w.tag(a), "data": "hi" }), 0);
        assert_eq!(b_out.sent().len(), 1);
        assert_eq!(host_out.sent(), vec![json!({ "event": "ready" })]);
        assert_eq!(w.room.bad(a), 2);
    }

    #[test]
    fn drops_a_frame_for_someone_not_there_without_holding_it_against_the_sender() {
        let mut w = World::new();
        let (guest, _) = w.guest(0);
        assert_eq!(
            w.send(guest, json!({ "to": "host", "data": "knock" }), 0),
            Received::Dropped
        );
        assert_eq!(w.room.bad(guest), 0);
        let (host, host_out) = w.host(0);
        assert_eq!(host_out.sent(), vec![json!({ "event": "ready" })]);
        w.send(host, json!({ "to": "g_000000000000", "data": "answer" }), 0);
        assert_eq!(w.room.bad(host), 0);
        w.send(host, json!({ "to": "host", "data": "loop" }), 0);
        assert_eq!(w.room.bad(host), 1);
    }

    #[test]
    fn tells_the_host_when_a_guest_leaves_however_it_goes() {
        let mut w = World::new();
        let (_, host_out) = w.host(0);
        let (a, _) = w.guest(0);
        let (b, _) = w.guest(0);
        let (tag_a, tag_b) = (w.tag(a), w.tag(b));
        w.room.departed(a);
        assert_eq!(host_out.last(), json!({ "event": "left", "from": tag_a }));
        w.room.close_peer(b, RATE);
        assert_eq!(host_out.last(), json!({ "event": "left", "from": tag_b }));
        // The client's close arriving afterwards is not a second departure.
        w.room.departed(b);
        let lefts = host_out
            .sent()
            .iter()
            .filter(|f| f["event"] == "left")
            .count();
        assert_eq!(lefts, 2);
    }

    #[test]
    fn holds_one_host_at_a_time() {
        let mut w = World::new();
        let (host, _) = w.host(0);
        assert_eq!(
            w.room.admit_host(Owner::Claim(Claim {
                digest: [9; 32],
                until: 1
            })),
            Some(HOST_TAKEN)
        );
        assert_eq!(w.room.admit_host(Owner::NotOwner), Some(HOST_TAKEN));
        w.room.departed(host);
        assert_eq!(w.room.admit_host(Owner::NotOwner), Some(NOT_OWNER));
        assert!(w.join(Role::Host, 0, None).is_ok());
    }

    #[test]
    fn lets_the_owner_replace_its_own_stale_socket() {
        let mut w = World::new();
        let (_, stale) = w.host(0);
        let (_, guest) = w.guest(0);
        let owner = Owner::Owner(Claim {
            digest: [0; 32],
            until: u64::MAX,
        });
        assert_eq!(w.room.admit_host(owner), None);
        assert_eq!(stale.closed(), Some(REPLACED));
        assert_eq!(guest.last(), json!({ "event": "host", "present": false }));
        assert!(!w.room.has_host());
    }

    #[test]
    fn holds_32_guests_then_refuses_with_room_full() {
        let mut w = World::new();
        let guests: Vec<u64> = (0..32).map(|_| w.guest(0).0).collect();
        let tags: std::collections::HashSet<String> = guests.iter().map(|g| w.tag(*g)).collect();
        assert_eq!(tags.len(), 32);
        assert_eq!(w.join(Role::Guest, 0, None).err(), Some(ROOM_FULL));
        w.room.departed(guests[0]);
        assert!(w.join(Role::Guest, 0, None).is_ok());
        assert!(
            w.join(Role::Host, 0, None).is_ok(),
            "the host has its own slot"
        );
    }

    #[test]
    fn closes_on_binary_and_oversized_frames() {
        let mut w = World::new();
        let (guest, out) = w.guest(0);
        assert_eq!(w.room.received(guest, None, 0), Received::Closed);
        assert_eq!(out.closed(), Some(BINARY));

        let mut w = World::new();
        let (_, host_out) = w.host(0);
        let (guest, out) = w.guest(0);
        let data = "x".repeat(MAX_DATA);
        w.send(guest, json!({ "to": "host", "data": data }), 0);
        assert_eq!(
            host_out.last(),
            json!({ "from": w.tag(guest), "data": data })
        );
        w.send(
            guest,
            json!({ "to": "host", "data": format!("{data}x") }),
            0,
        );
        assert_eq!(w.room.bad(guest), 1);
        assert_eq!(out.closed(), None);
        let tag = w.tag(guest);
        w.send(
            guest,
            json!({ "to": "host", "data": "y".repeat(MAX_TEXT_FRAME) }),
            0,
        );
        assert_eq!(out.closed(), Some(TOO_LARGE));
        assert_eq!(host_out.last(), json!({ "event": "left", "from": tag }));
    }

    #[test]
    fn counts_utf16_units_as_version_1_does() {
        let mut w = World::new();
        let (_, host_out) = w.host(0);
        let (guest, _) = w.guest(0);
        // Two UTF-16 units each: 8192 of them is exactly the data limit.
        let data = "😀".repeat(MAX_DATA / 2);
        w.send(guest, json!({ "to": "host", "data": data }), 0);
        assert_eq!(host_out.last()["data"], json!(data));
        w.send(
            guest,
            json!({ "to": "host", "data": format!("{data}x") }),
            0,
        );
        assert_eq!(w.room.bad(guest), 1);
    }

    #[test]
    fn drops_and_counts_malformed_frames() {
        for text in [
            "{\"to\":\"host\",",
            "[\"host\",\"x\"]",
            "\"host\"",
            "null",
            "{\"to\":\"host\"}",
            "{\"to\":\"host\",\"data\":\"x\",\"v\":1}",
            "{\"to\":\"host\",\"data\":1}",
            "{\"to\":1,\"data\":\"x\"}",
        ] {
            let mut w = World::new();
            let (_, host_out) = w.host(0);
            let (guest, out) = w.guest(0);
            w.raw(guest, text, 0);
            assert_eq!(host_out.sent(), vec![json!({ "event": "ready" })], "{text}");
            assert_eq!(w.room.bad(guest), 1, "{text}");
            assert_eq!(out.closed(), None);
        }
    }

    #[test]
    fn closes_after_more_than_20_bad_frames() {
        let mut w = World::new();
        let (guest, out) = w.guest(0);
        for i in 0..20 {
            w.raw(guest, "nope", i * 1000);
        }
        assert_eq!(out.closed(), None);
        w.raw(guest, "nope", 20_000);
        assert_eq!(out.closed(), Some(INVALID));
    }

    #[test]
    fn allows_30_messages_per_10_seconds_refilling_steadily() {
        let mut w = World::new();
        let (_, host_out) = w.host(0);
        let (guest, out) = w.guest(0);
        let tag = w.tag(guest);
        for i in 0..30 {
            w.send(guest, json!({ "to": "host", "data": i.to_string() }), 0);
        }
        assert_eq!(host_out.sent().len(), 31);
        w.send(guest, json!({ "to": "host", "data": "refilled" }), 334);
        assert_eq!(out.closed(), None);
        w.send(guest, json!({ "to": "host", "data": "one too many" }), 335);
        assert_eq!(out.closed(), Some(RATE));
        let sent = host_out.sent();
        assert_eq!(
            sent[sent.len() - 2],
            json!({ "from": tag, "data": "refilled" })
        );
    }

    #[test]
    fn lets_one_client_hold_only_a_few_guest_places() {
        let mut w = World::new();
        for _ in 0..4 {
            assert!(w.join(Role::Guest, 0, Some("203.0.113.9")).is_ok());
        }
        assert_eq!(
            w.join(Role::Guest, 0, Some("203.0.113.9")).err(),
            Some(ROOM_FULL)
        );
        assert!(w.join(Role::Guest, 0, Some("198.51.100.4")).is_ok());
    }

    #[test]
    fn gives_the_host_one_guests_budget_for_every_guest() {
        let mut w = World::new();
        let (host, host_out) = w.host(0);
        let guests: Vec<(u64, Arc<Fake>)> = (0..6).map(|_| w.guest(0)).collect();
        for round in 0..6 {
            for (id, _) in &guests {
                let tag = w.tag(*id);
                w.send(
                    host,
                    json!({ "to": tag, "data": format!("seen {round}") }),
                    10_000,
                );
            }
        }
        assert_eq!(host_out.closed(), None);
        for (_, out) in &guests {
            let seen = out
                .sent()
                .iter()
                .filter(|f| f["data"].as_str().is_some_and(|d| d.starts_with("seen")))
                .count();
            assert_eq!(seen, 6);
        }
    }

    #[test]
    fn drops_what_the_owner_sends_past_its_budget_but_never_closes_it() {
        let mut w = World::new();
        let (host, host_out) = w.host(0);
        let (guest, out) = w.guest(0);
        let tag = w.tag(guest);
        for i in 0..90 {
            w.send(host, json!({ "to": tag, "data": format!("reply {i}") }), 0);
        }
        assert_eq!(host_out.closed(), None);
        let replies = out
            .sent()
            .iter()
            .filter(|f| f["data"].as_str().is_some_and(|d| d.starts_with("reply")))
            .count();
        assert_eq!(replies, 30);
        w.send(host, json!({ "to": tag, "data": "later" }), 10_000);
        assert_eq!(out.last(), json!({ "from": "host", "data": "later" }));
    }

    #[test]
    fn counts_bad_and_undeliverable_frames_against_the_rate() {
        let mut w = World::new();
        let (guest, out) = w.guest(0);
        for _ in 0..20 {
            w.raw(guest, "{}", 0);
        }
        for _ in 20..30 {
            w.send(guest, json!({ "to": "host", "data": "" }), 0);
        }
        assert_eq!(out.closed(), None);
        w.send(guest, json!({ "to": "host", "data": "" }), 0);
        assert_eq!(out.closed(), Some(RATE));
    }

    #[test]
    fn closes_a_room_after_15_quiet_minutes_telling_nobody() {
        let mut w = World::new();
        let (_, host_out) = w.host(0);
        let (guest, guest_out) = w.guest(0);
        assert_eq!(w.room.deadline(), Some(DEFAULT.idle_ms));
        w.send(guest, json!({ "to": "host", "data": "knock" }), 5 * MINUTE);
        assert!(w.room.sweep(DEFAULT.idle_ms).is_empty());
        assert_eq!(w.room.deadline(), Some(5 * MINUTE + DEFAULT.idle_ms));
        assert_eq!(w.room.sweep(5 * MINUTE + DEFAULT.idle_ms).len(), 2);
        assert_eq!(host_out.closed(), Some(IDLE));
        assert_eq!(guest_out.closed(), Some(IDLE));
        assert_eq!(host_out.sent().len(), 2);
        assert!(w.room.is_empty());
    }

    #[test]
    fn keeps_the_room_awake_when_its_last_speaker_leaves() {
        let mut w = World::new();
        let (_, host_out) = w.host(0);
        let (guest, _) = w.guest(0);
        w.send(guest, json!({ "to": "host", "data": "knock" }), 10 * MINUTE);
        w.room.departed(guest);
        assert!(w.room.sweep(DEFAULT.idle_ms).is_empty());
        assert_eq!(w.room.deadline(), Some(10 * MINUTE + DEFAULT.idle_ms));
        assert_eq!(host_out.closed(), None);
    }

    #[test]
    fn counts_a_new_arrival_as_activity() {
        let mut w = World::new();
        w.host(0);
        w.guest(10 * MINUTE);
        assert!(w.room.sweep(DEFAULT.idle_ms).is_empty());
        assert_eq!(w.room.deadline(), Some(10 * MINUTE + DEFAULT.idle_ms));
    }

    #[test]
    fn ends_every_room_after_12_hours_however_busy() {
        let mut w = World::new();
        let (_, host_out) = w.host(0);
        let mut now = 0;
        while now < DEFAULT.lifetime_ms - 10 * MINUTE {
            let (guest, _) = w.guest(now);
            w.send(guest, json!({ "to": "host", "data": "x" }), now);
            w.room.departed(guest);
            assert!(w.room.sweep(now).is_empty());
            now += 10 * MINUTE;
        }
        let (_, last) = w.guest(now);
        assert_eq!(w.room.born(), 0);
        assert_eq!(w.room.deadline(), Some(DEFAULT.lifetime_ms));
        assert_eq!(w.room.sweep(DEFAULT.lifetime_ms).len(), 2);
        assert_eq!(host_out.closed(), Some(EXPIRED));
        assert_eq!(last.closed(), Some(EXPIRED));
    }

    // Was: a guest knocking every few minutes on a room no owner had opened kept it, and its place
    // in max_rooms, for good.
    #[test]
    fn lets_a_room_without_a_host_go_idle_however_often_guests_knock_or_come_back() {
        let mut w = World::new();
        let (guest, _) = w.guest(0);
        for minute in 1..15 {
            assert_eq!(
                w.send(
                    guest,
                    json!({ "to": "host", "data": "knock" }),
                    minute * MINUTE
                ),
                Received::Dropped
            );
            let (again, _) = w.guest(minute * MINUTE);
            w.room.departed(again);
        }
        assert_eq!(w.room.last(), 0);
        assert_eq!(w.room.sweep(DEFAULT.idle_ms).len(), 1);
    }

    #[test]
    fn counts_a_room_s_channels_as_its_activity() {
        let mut w = World::new();
        w.host(0);
        assert!(w.room.sweep_with(DEFAULT.idle_ms, 5 * MINUTE).is_empty());
        assert_eq!(
            w.room
                .sweep_with(5 * MINUTE + DEFAULT.idle_ms, 5 * MINUTE)
                .len(),
            1
        );
    }

    #[test]
    fn has_nothing_to_look_at_in_an_empty_room() {
        let mut room = Room::new(0, DEFAULT);
        assert_eq!(room.deadline(), None);
        assert!(room.sweep(0).is_empty());
    }

    struct Stalled;
    impl Outlet for Stalled {
        fn send(&self, _: String) -> bool {
            false
        }
        fn close(&self, _: Close) {}
    }

    /// A client whose queue takes nothing more while `full` is set.
    #[derive(Default)]
    struct Slow {
        queue: Fake,
        full: std::sync::atomic::AtomicBool,
    }

    impl Slow {
        fn fill(&self, full: bool) {
            self.full.store(full, std::sync::atomic::Ordering::Relaxed);
        }
    }

    impl Outlet for Slow {
        fn send(&self, text: String) -> bool {
            !self.full.load(std::sync::atomic::Ordering::Relaxed) && self.queue.send(text)
        }
        fn close(&self, close: Close) {
            self.queue.close(close);
        }
    }

    fn knock() -> String {
        json!({ "to": "host", "data": "knock" }).to_string()
    }

    #[test]
    fn drops_a_frame_the_owner_has_no_room_for_and_keeps_its_socket() {
        let mut room = Room::new(0, DEFAULT);
        let host = Arc::new(Slow::default());
        room.join(1, Role::Host, None, host.clone(), 0);
        let guest = Arc::new(Fake::default());
        room.join(2, Role::Guest, None, guest.clone(), 0);
        host.fill(true);
        assert_eq!(room.received(2, Some(&knock()), 1), Received::Dropped);
        // Closed, every knock at its door was forgotten: anyone holding the link and able to
        // fill a slow owner's queue could repeat that at will.
        assert!(room.contains(1));
        assert_eq!(host.queue.closed(), None);
        assert_eq!(guest.last(), json!({ "event": "host", "present": true }));
        assert_eq!(guest.closed(), None);
        // The guest's next knock is heard once the owner has caught up.
        host.fill(false);
        assert_eq!(room.received(2, Some(&knock()), 2), Received::Delivered(5));
        assert_eq!(host.queue.last()["data"], "knock");
    }

    #[test]
    fn tells_a_slow_owner_who_left_once_it_has_room_instead_of_closing_it() {
        let mut room = Room::new(0, DEFAULT);
        let host = Arc::new(Slow::default());
        room.join(1, Role::Host, None, host.clone(), 0);
        room.join(2, Role::Guest, None, Arc::new(Fake::default()), 0);
        room.join(3, Role::Guest, None, Arc::new(Fake::default()), 0);
        let gone = room.tag_of(2).unwrap().to_owned();
        let stays = room.tag_of(3).unwrap().to_owned();
        host.fill(true);
        room.departed(2);
        assert!(room.contains(1));
        assert_eq!(host.queue.closed(), None);
        assert_eq!(host.queue.sent().len(), 1);
        // Said before anything else goes to the owner, so a knock nobody is behind doesn't stay.
        host.fill(false);
        assert_eq!(room.received(3, Some(&knock()), 1), Received::Delivered(5));
        assert_eq!(
            host.queue.sent()[1..],
            [
                json!({ "event": "left", "from": gone }),
                json!({ "from": stays, "data": "knock" }),
            ]
        );
        // And once only.
        room.received(3, Some(&knock()), 2);
        assert_eq!(host.queue.sent().len(), 4);
    }

    #[test]
    fn tells_a_slow_owner_who_left_when_the_owner_next_speaks() {
        let mut room = Room::new(0, DEFAULT);
        let host = Arc::new(Slow::default());
        room.join(1, Role::Host, None, host.clone(), 0);
        room.join(2, Role::Guest, None, Arc::new(Fake::default()), 0);
        let stays = Arc::new(Fake::default());
        room.join(3, Role::Guest, None, stays.clone(), 0);
        let gone = room.tag_of(2).unwrap().to_owned();
        let to = room.tag_of(3).unwrap().to_owned();
        host.fill(true);
        room.departed(2);
        host.fill(false);
        let answer = json!({ "to": to, "data": "seen" }).to_string();
        assert_eq!(room.received(1, Some(&answer), 1), Received::Delivered(4));
        assert_eq!(host.queue.last(), json!({ "event": "left", "from": gone }));
        assert_eq!(stays.last()["data"], "seen");
    }

    #[test]
    fn forgets_who_left_with_the_owner_they_were_owed_to() {
        let mut room = Room::new(0, DEFAULT);
        let host = Arc::new(Slow::default());
        room.join(1, Role::Host, None, host.clone(), 0);
        room.join(2, Role::Guest, None, Arc::new(Fake::default()), 0);
        host.fill(true);
        room.departed(2);
        room.departed(1);
        // The owner's next socket starts with nobody at its door: there is nobody to forget.
        let back = Arc::new(Fake::default());
        room.join(4, Role::Host, None, back.clone(), 1);
        room.join(5, Role::Guest, None, Arc::new(Fake::default()), 1);
        room.received(5, Some(&knock()), 2);
        assert_eq!(back.sent().len(), 2);
        assert_eq!(back.sent()[0]["event"], "ready");
        assert_eq!(back.sent()[1]["data"], "knock");
    }

    #[test]
    fn closes_a_client_that_is_not_reading() {
        let mut room = Room::new(0, DEFAULT);
        let host = Arc::new(Fake::default());
        room.join(1, Role::Host, None, host.clone(), 0);
        room.join(2, Role::Guest, None, Arc::new(Stalled), 0);
        // The stalled guest couldn't even be told the host was there.
        assert!(!room.contains(2));
        assert_eq!(host.sent().len(), 2);
        assert_eq!(host.sent()[1]["event"], "left");
    }
}
