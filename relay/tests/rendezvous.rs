//! Rendezvous on the wire, through version 2's preamble and as version 1.

mod common;

use common::*;
use serde_json::json;
use std::time::Duration;

#[tokio::test]
async fn relays_a_knock_and_the_owners_answer() {
    let relay = start(|_| {}).await;
    let room = id();
    let owner = secret();
    let (mut guest, _) = v2(&relay, &rendezvous(&room, "guest"), json!({})).await;
    assert_eq!(
        guest.json().await,
        json!({ "event": "host", "present": false })
    );
    let mut host = host(&relay, &room, &owner, None).await;
    assert_eq!(
        guest.json().await,
        json!({ "event": "host", "present": true })
    );

    guest
        .send_json(json!({ "to": "host", "data": "knock" }))
        .await;
    let knock = host.json().await;
    assert_eq!(knock["data"], "knock");
    let tag = knock["from"].as_str().unwrap().to_owned();
    assert!(tag.starts_with("g_") && tag.len() == 14);
    let answer = "o".repeat(16_384);
    host.send_json(json!({ "to": tag, "data": answer })).await;
    assert_eq!(
        guest.json().await,
        json!({ "from": "host", "data": answer })
    );

    guest.close().await;
    assert_eq!(host.json().await, json!({ "event": "left", "from": tag }));
    let (mut second, _) = v2(&relay, &rendezvous(&room, "guest"), json!({})).await;
    assert_eq!(
        second.json().await,
        json!({ "event": "host", "present": true })
    );
    host.close().await;
    assert_eq!(
        second.json().await,
        json!({ "event": "host", "present": false })
    );
    assert!(
        !relay.logs().contains(&room),
        "room ids are logged only hashed"
    );
}

#[tokio::test]
async fn keeps_the_room_for_its_owner() {
    let relay = start(|_| {}).await;
    let room = id();
    let owner = secret();
    let mut first = host(&relay, &room, &owner, None).await;

    // Someone else while the owner is here: host-taken.
    let (mut other, _) = v2(
        &relay,
        &rendezvous(&room, "host"),
        json!({ "host": secret() }),
    )
    .await;
    assert_eq!(other.closed().await, closed(4001, "host-taken"));

    // The owner coming back over a socket the relay still holds replaces it, and guests hear it.
    let (mut guest, _) = v2(&relay, &rendezvous(&room, "guest"), json!({})).await;
    assert_eq!(
        guest.json().await,
        json!({ "event": "host", "present": true })
    );
    let mut back = host(&relay, &room, &owner, None).await;
    assert_eq!(first.closed().await, closed(4004, "replaced"));
    assert_eq!(
        guest.json().await,
        json!({ "event": "host", "present": false })
    );
    assert_eq!(
        guest.json().await,
        json!({ "event": "host", "present": true })
    );

    // With the owner gone, someone else's secret is still not the owner's.
    back.close().await;
    assert_eq!(
        guest.json().await,
        json!({ "event": "host", "present": false })
    );
    let (mut impostor, _) = v2(
        &relay,
        &rendezvous(&room, "host"),
        json!({ "host": secret() }),
    )
    .await;
    assert_eq!(impostor.closed().await, closed(4003, "not-owner"));
    let _again = host(&relay, &room, &owner, None).await;
}

#[tokio::test]
async fn closes_binary_and_oversized_frames_and_floods() {
    let relay = start(|_| {}).await;
    let room = id();
    let (mut binary, _) = v2(&relay, &rendezvous(&room, "guest"), json!({})).await;
    binary.json().await;
    binary.send_binary(vec![1, 2, 3]).await;
    assert_eq!(binary.closed().await, closed(1003, "binary"));

    let (mut large, _) = v2(&relay, &rendezvous(&room, "guest"), json!({})).await;
    large.json().await;
    large
        .send_json(json!({ "to": "host", "data": "x".repeat(70_000) }))
        .await;
    assert_eq!(large.closed().await, closed(1009, "too-large"));

    // 17,409 characters: within the byte limit a header can be refused on, over the character one.
    let (mut over, _) = v2(&relay, &rendezvous(&room, "guest"), json!({})).await;
    over.json().await;
    over.send_text(&"y".repeat(17_409)).await;
    assert_eq!(over.closed().await, closed(1009, "too-large"));

    let (mut flood, _) = v2(&relay, &rendezvous(&room, "guest"), json!({})).await;
    flood.json().await;
    for i in 0..40 {
        flood
            .send_json(json!({ "to": "host", "data": i.to_string() }))
            .await;
    }
    assert_eq!(flood.closed().await, closed(1008, "rate"));
}

#[tokio::test]
async fn caps_connections_per_client_per_minute() {
    let relay = start(|s| s.limits.connects_per_minute = 3).await;
    for _ in 0..3 {
        let (mut ok, _) = v2(&relay, "/probe", json!({})).await;
        assert_eq!(ok.json().await, json!({ "t": "ok" }));
    }
    let mut refused = connect(&relay.url("/probe"), &[V2], Some(ORIGIN))
        .await
        .unwrap();
    assert_eq!(refused.closed().await, closed(4429, "busy"));
    // Version 1 is refused before its upgrade.
    assert_eq!(
        connect(&relay.url(&rendezvous(&id(), "guest")), &[V1], Some(ORIGIN))
            .await
            .err(),
        Some(429)
    );
}

#[tokio::test]
async fn caps_guests_per_client_and_rooms() {
    let relay = start(|s| {
        s.limits.max_rooms = 1;
        s.limits.max_lobbies_per_client = 1;
    })
    .await;
    let room = id();
    let mut guests = Vec::new();
    for _ in 0..4 {
        let (mut guest, _) = v2(&relay, &rendezvous(&room, "guest"), json!({})).await;
        assert_eq!(guest.json().await["event"], "host");
        guests.push(guest);
    }
    // Everyone here is one client (127.0.0.1): its share of the room is used up.
    let (mut fifth, _) = v2(&relay, &rendezvous(&room, "guest"), json!({})).await;
    assert_eq!(fifth.closed().await, closed(4002, "room-full"));
    // This client may open only one room nobody hosts...
    let (mut elsewhere, _) = v2(&relay, &rendezvous(&id(), "guest"), json!({})).await;
    assert_eq!(elsewhere.closed().await, closed(4429, "busy"));
    // ...and the relay holds only one room an owner has claimed.
    let _owner = host(&relay, &id(), &secret(), None).await;
    let (mut second, _) = v2(
        &relay,
        &rendezvous(&id(), "host"),
        json!({ "host": secret() }),
    )
    .await;
    assert_eq!(second.closed().await, closed(4429, "busy"));
}

#[tokio::test]
async fn speaks_version_1_in_open_mode() {
    let relay = start(|_| {}).await;
    let room = id();
    let owner = secret();
    let host_protocol = format!("host.{owner}");
    let mut guest = connect(&relay.url(&rendezvous(&room, "guest")), &[V1], Some(ORIGIN))
        .await
        .unwrap();
    assert_eq!(
        guest.json().await,
        json!({ "event": "host", "present": false })
    );
    let mut host = connect(
        &relay.url(&rendezvous(&room, "host")),
        &[V1, &host_protocol],
        Some(ORIGIN),
    )
    .await
    .unwrap();
    assert_eq!(host.json().await, json!({ "event": "ready" }));
    assert_eq!(
        guest.json().await,
        json!({ "event": "host", "present": true })
    );
    guest
        .send_json(json!({ "to": "host", "data": "knock" }))
        .await;
    let knock = host.json().await;
    assert_eq!(knock["data"], "knock");
    host.send_json(json!({ "to": knock["from"], "data": "offer" }))
        .await;
    assert_eq!(
        guest.json().await,
        json!({ "from": "host", "data": "offer" })
    );

    // The subprotocol list rules, before the upgrade.
    let url = relay.url(&rendezvous(&room, "host"));
    assert_eq!(connect(&url, &[V1], Some(ORIGIN)).await.err(), Some(401));
    assert_eq!(
        connect(&url, &[V1, &host_protocol, &host_protocol], Some(ORIGIN))
            .await
            .err(),
        Some(401)
    );
    assert_eq!(
        connect(&url, &[V1, "host.short"], Some(ORIGIN)).await.err(),
        Some(401)
    );
    let guest_url = relay.url(&rendezvous(&room, "guest"));
    assert_eq!(
        connect(&guest_url, &[V1, &host_protocol], Some(ORIGIN))
            .await
            .err(),
        Some(401)
    );
    assert_eq!(
        connect(&guest_url, &[V1], Some("https://evil.example"))
            .await
            .err(),
        Some(403)
    );
    assert_eq!(connect(&guest_url, &[V1], None).await.err(), Some(403));

    // A second host with another secret, while the owner is here.
    let other = format!("host.{}", secret());
    let mut second = connect(&url, &[V1, &other], Some(ORIGIN)).await.unwrap();
    assert_eq!(second.closed().await, closed(4001, "host-taken"));

    // Version 1 and version 2 rooms never meet, even with the same id.
    let (mut v2_guest, _) = v2(&relay, &rendezvous(&room, "guest"), json!({})).await;
    assert_eq!(
        v2_guest.json().await,
        json!({ "event": "host", "present": false })
    );
}

#[tokio::test]
async fn refuses_version_1_in_token_mode() {
    let (relay, _) = start_token(|_| {}).await;
    let room = id();
    assert_eq!(
        connect(&relay.url(&rendezvous(&room, "guest")), &[V1], Some(ORIGIN))
            .await
            .err(),
        Some(401)
    );
    let owner = format!("host.{}", secret());
    assert_eq!(
        connect(
            &relay.url(&rendezvous(&room, "host")),
            &[V1, &owner],
            Some(ORIGIN)
        )
        .await
        .err(),
        Some(401)
    );
}

#[tokio::test]
async fn sweeps_a_quiet_room() {
    let relay = start(|s| s.limits.idle_ms = 300).await;
    let room = id();
    let mut host = host(&relay, &room, &secret(), None).await;
    let (mut guest, _) = v2(&relay, &rendezvous(&room, "guest"), json!({})).await;
    guest.json().await;
    assert_eq!(
        host.closed_within(Duration::from_secs(3)).await,
        closed(1001, "idle")
    );
    assert_eq!(
        guest.closed_within(Duration::from_secs(3)).await,
        closed(1001, "idle")
    );
}
