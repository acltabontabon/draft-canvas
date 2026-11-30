//! Limits that hold against a client trying to take more than its share: rooms nobody hosts,
//! claims, channels, connections before their upgrade, and sockets closing before their auth.

mod common;

use common::*;
use draft_canvas_relay::config::Require;
use draft_canvas_relay::token::TokenSet;
use serde_json::json;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

// Was: with require = "hosts", guests opening rooms at random ids took every place in max_rooms,
// and every owner was then refused 4429.
#[tokio::test]
async fn keeps_rooms_nobody_hosts_out_of_the_owners_budget() {
    let (relay, token) = start_token(|s| {
        s.require = Require::Hosts;
        s.limits.max_rooms = 2;
        s.limits.max_lobbies_per_client = 4;
    })
    .await;
    let mut waiting = Vec::new();
    for _ in 0..4 {
        let (mut guest, _) = v2(&relay, &rendezvous(&id(), "guest"), json!({})).await;
        assert_eq!(
            guest.json().await,
            json!({ "event": "host", "present": false })
        );
        waiting.push(guest);
    }
    // This client has opened its share of rooms nobody hosts.
    let (mut fifth, _) = v2(&relay, &rendezvous(&id(), "guest"), json!({})).await;
    assert_eq!(fifth.closed().await, closed(4429, "busy"));
    // Owners still get both places.
    let _a = host(&relay, &id(), &secret(), Some(&token)).await;
    let _b = host(&relay, &id(), &secret(), Some(&token)).await;
    let (mut third, _) = v2(
        &relay,
        &rendezvous(&id(), "host"),
        json!({ "host": secret(), "token": token }),
    )
    .await;
    assert_eq!(third.closed().await, closed(4429, "busy"));
    drop(waiting);
}

#[tokio::test]
async fn closes_the_quietest_waiting_room_to_make_place_for_another() {
    let relay = start(|s| s.limits.max_lobbies = 2).await;
    let (mut first, _) = v2(&relay, &rendezvous(&id(), "guest"), json!({})).await;
    first.json().await;
    tokio::time::sleep(Duration::from_millis(20)).await;
    let (mut second, _) = v2(&relay, &rendezvous(&id(), "guest"), json!({})).await;
    second.json().await;
    let (mut third, _) = v2(&relay, &rendezvous(&id(), "guest"), json!({})).await;
    assert_eq!(
        third.json().await,
        json!({ "event": "host", "present": false })
    );
    assert_eq!(first.closed().await, closed(4429, "busy"));
    assert!(second.quiet(Duration::from_millis(200)).await);
}

// Was: in open mode one client could claim room after room until max_claims was full.
#[tokio::test]
async fn holds_each_client_to_a_few_claims() {
    let relay = start(|s| s.limits.max_claims_per_client = 2).await;
    for _ in 0..2 {
        let mut owner = host(&relay, &id(), &secret(), None).await;
        owner.close().await;
    }
    let (mut third, _) = v2(
        &relay,
        &rendezvous(&id(), "host"),
        json!({ "host": secret() }),
    )
    .await;
    assert_eq!(third.closed().await, closed(4429, "busy"));
    // Coming back to a room it already owns is not a new claim.
    let room = id();
    let owner = secret();
    let relay = start(|s| s.limits.max_claims_per_client = 1).await;
    let mut first = host(&relay, &room, &owner, None).await;
    first.close().await;
    let _back = host(&relay, &room, &owner, None).await;
}

// Was: channels were never swept, so a few self-paired ones held max_channels for good.
#[tokio::test]
async fn holds_each_client_to_a_share_of_the_channels() {
    let relay = start(|s| s.limits.max_channels_per_client = 2).await;
    let room = id();
    let owner = secret();
    let _rendezvous = host(&relay, &room, &owner, None).await;
    let _one = pair(&relay, &room, &owner, None).await;
    let _two = pair(&relay, &room, &owner, None).await;
    let (mut three, _) = v2(
        &relay,
        &channel(&room, &id(), "host"),
        json!({ "host": owner, "ticketHash": ticket_hash(&secret()) }),
    )
    .await;
    assert_eq!(three.closed().await, closed(4429, "busy"));
}

#[tokio::test]
async fn closes_a_channel_that_carries_nothing_for_its_idle_time() {
    let relay = start(|s| s.limits.channel_idle_ms = 600).await;
    let room = id();
    let owner = secret();
    let _rendezvous = host(&relay, &room, &owner, None).await;
    let (mut quiet_host, mut quiet_guest) = pair(&relay, &room, &owner, None).await;
    let (mut busy_host, mut busy_guest) = pair(&relay, &room, &owner, None).await;
    let started = Instant::now();
    while started.elapsed() < Duration::from_millis(1500) {
        busy_host.send_binary(vec![1]).await;
        assert_eq!(busy_guest.binary().await, vec![1]);
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(quiet_host.closed().await, closed(1001, "idle"));
    assert_eq!(quiet_guest.closed().await, closed(1001, "idle"));
    busy_guest.send_binary(vec![2]).await;
    assert_eq!(busy_host.binary().await, vec![2]);
}

#[tokio::test]
async fn keeps_a_room_awake_while_its_channels_carry_and_closes_them_with_it() {
    let relay = start(|s| {
        s.limits.idle_ms = 500;
        s.limits.lifetime_ms = 2_500;
    })
    .await;
    let room = id();
    let owner = secret();
    let mut rendezvous_host = host(&relay, &room, &owner, None).await;
    let (mut host_side, mut guest_side) = pair(&relay, &room, &owner, None).await;
    // Well past the room's idle time, with all the traffic on the channel, until its lifetime.
    let started = Instant::now();
    let room_closed = loop {
        host_side.send_binary(vec![7]).await;
        if let Ok(Some(code)) =
            tokio::time::timeout(Duration::from_millis(100), rendezvous_host.ws_next()).await
        {
            break code;
        }
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "the room outlived its lifetime"
        );
    };
    assert_eq!(room_closed, 1001);
    assert!(
        started.elapsed() >= Duration::from_millis(2_000),
        "the room idled under its channel after {:?}",
        started.elapsed()
    );
    // Its channel went with it.
    assert_eq!(host_side.closed().await, closed(1001, "expired"));
    assert_eq!(guest_side.closed().await, closed(1001, "expired"));
}

#[tokio::test]
async fn closes_a_channel_once_its_rooms_claim_runs_out() {
    let relay = start(|s| {
        s.limits.idle_ms = 60_000;
        s.limits.lifetime_ms = 1_000;
    })
    .await;
    let room = id();
    let owner = secret();
    let mut rendezvous_host = host(&relay, &room, &owner, None).await;
    let (mut host_side, mut guest_side) = pair(&relay, &room, &owner, None).await;
    // The owner leaves; the claim lasts a lifetime from then, and the channel no longer.
    rendezvous_host.close().await;
    let started = Instant::now();
    let closed_at = loop {
        host_side.send_binary(vec![1]).await;
        if let Ok(Some(code)) =
            tokio::time::timeout(Duration::from_millis(200), guest_side.ws_next()).await
        {
            break code;
        }
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "the channel outlived its claim"
        );
    };
    assert_eq!(closed_at, 1001);
    assert_eq!(host_side.closed().await.code, 1001);
}

// Was: a revoked owner's channels closed, but its room stayed open with its guests in it, and the
// claim stayed with the revoked owner.
#[tokio::test]
async fn closes_a_revoked_owners_whole_room_and_drops_its_claim() {
    let (relay, token) = start_token(|s| s.require = Require::Hosts).await;
    let room = id();
    let owner = secret();
    let mut rendezvous_host = host(&relay, &room, &owner, Some(&token)).await;
    let (mut guest, _) = v2(&relay, &rendezvous(&room, "guest"), json!({})).await;
    assert_eq!(
        guest.json().await,
        json!({ "event": "host", "present": true })
    );
    let (mut host_side, mut guest_side) = pair(&relay, &room, &owner, Some(&token)).await;
    relay.server().set_tokens(TokenSet::default());
    assert_eq!(rendezvous_host.closed().await, closed(4401, "unauthorized"));
    assert_eq!(guest.closed().await, closed(4401, "unauthorized"));
    assert_eq!(host_side.closed().await, closed(4401, "unauthorized"));
    assert_eq!(guest_side.closed().await, closed(4401, "unauthorized"));
    // The claim went with the room: an owner with a valid token may host it now.
    let new_token = draft_canvas_relay::token::generate("new");
    relay
        .server()
        .set_tokens(TokenSet::new(vec![draft_canvas_relay::token::TokenEntry {
            id: "new".into(),
            sha256: draft_canvas_relay::token::hash(&new_token),
            expires: None,
        }]));
    let _new_owner = host(&relay, &room, &secret(), Some(&new_token)).await;
}

// Was: a socket refused before its auth could still send 64 KiB frames during the close.
#[tokio::test]
async fn reads_no_more_than_the_preamble_would_while_closing_an_unauthenticated_socket() {
    let relay = start(|s| s.timings.close_grace = Duration::from_secs(5)).await;
    let request = upgrade_request("/probe", V2).replace(ORIGIN, "https://evil.example");
    let mut stream = TcpStream::connect(relay.addr).await.unwrap();
    stream.write_all(request.as_bytes()).await.unwrap();
    // The relay's 4403, then a 50 KB frame's header and its first kilobyte.
    let mut reply = vec![0u8; 4096];
    let mut got = 0;
    while close_code_in(&reply[..got]).is_none() {
        got += tokio::time::timeout(Duration::from_secs(2), stream.read(&mut reply[got..]))
            .await
            .unwrap()
            .unwrap();
    }
    assert_eq!(close_code_in(&reply[..got]), Some(4403));
    let frame = masked(0x81, &vec![b'x'; 50_000]);
    stream.write_all(&frame[..1024]).await.unwrap();
    // Refused on that header: the relay hangs up rather than reading the rest for its close grace.
    let started = Instant::now();
    let mut refused = false;
    for chunk in frame[1024..].chunks(1024) {
        tokio::time::sleep(Duration::from_millis(50)).await;
        if stream.write_all(chunk).await.is_err() {
            refused = true;
            break;
        }
    }
    assert!(
        refused,
        "the relay read all 50 KB of an unauthenticated socket's frame"
    );
    assert!(started.elapsed() < Duration::from_secs(4));
}

// Was: one address could hold every connection permit with requests it never finished.
#[tokio::test]
async fn holds_each_client_to_a_few_connections_before_their_upgrade() {
    let relay = start(|s| s.limits.max_http_per_client = 3).await;
    let mut idle = Vec::new();
    for _ in 0..3 {
        idle.push(TcpStream::connect(relay.addr).await.unwrap());
    }
    tokio::time::sleep(Duration::from_millis(100)).await;
    // The fourth is closed without an answer.
    let mut fourth = TcpStream::connect(relay.addr).await.unwrap();
    let _ = fourth
        .write_all(b"GET /health HTTP/1.1\r\nHost: x\r\n\r\n")
        .await;
    let mut reply = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(2), fourth.read_to_end(&mut reply)).await;
    assert!(reply.is_empty(), "{}", String::from_utf8_lossy(&reply));
    // A place freed is a place to use, and an upgraded socket no longer holds one.
    drop(idle.pop());
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(get(relay.addr, "/health").await.0, 200);
    let mut sockets = Vec::new();
    for _ in 0..3 {
        let mut probe = connect(&relay.url("/probe"), &[V2], Some(ORIGIN))
            .await
            .unwrap();
        probe.json().await;
        sockets.push(probe);
    }
    drop(idle);
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(get(relay.addr, "/health").await.0, 200);
}
