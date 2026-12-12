//! Carry channels: pairing, forwarding, their limits, and a side that stops reading.

mod common;

use common::*;
use futures_util::{SinkExt, StreamExt};
use serde_json::json;
use std::time::Duration;
use tokio_tungstenite::tungstenite::{Bytes, Message};

#[tokio::test]
async fn pairs_and_forwards_binary_both_ways_in_order() {
    let relay = start(|_| {}).await;
    let room = id();
    let owner = secret();
    let _rendezvous = host(&relay, &room, &owner, None).await;
    let (mut host_side, mut guest_side) = pair(&relay, &room, &owner, None).await;
    for i in 0..50u32 {
        host_side.send_binary(i.to_be_bytes().to_vec()).await;
        guest_side
            .send_binary((1000 + i).to_be_bytes().to_vec())
            .await;
    }
    for i in 0..50u32 {
        assert_eq!(guest_side.binary().await, i.to_be_bytes().to_vec());
        assert_eq!(host_side.binary().await, (1000 + i).to_be_bytes().to_vec());
    }
    // A whole 64 KiB frame passes unchanged.
    let frame: Vec<u8> = (0..65_536u32).map(|i| (i % 251) as u8).collect();
    host_side.send_binary(frame.clone()).await;
    assert_eq!(guest_side.binary().await, frame);
    let metrics = relay.server().metrics();
    assert!(
        metrics.contains("dcr_connections{kind=\"carry\"} 2"),
        "{metrics}"
    );
    assert!(metrics.contains("dcr_channels 1"), "{metrics}");
}

// Was: the relay said `paired` to the owner before telling the task serving the owner's socket, so
// the owner's first frame (it answers `paired` at once) could be read as one sent before pairing,
// which closed the channel. It took a thread held up in between: seen in CI, where the person let
// in fell back to knocking again. `after_paired` holds that thread up every time.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn takes_the_owners_first_frame_however_soon_after_paired_it_comes() {
    let relay = start(|s| s.timings.after_paired = Duration::from_millis(200)).await;
    let room = id();
    let owner = secret();
    let _rendezvous = host(&relay, &room, &owner, None).await;
    let chan = id();
    let ticket = secret();
    let fields = json!({ "host": owner, "ticketHash": ticket_hash(&ticket) });
    let (mut a, _) = v2(&relay, &channel(&room, &chan, "host"), fields).await;
    assert_eq!(a.json().await, json!({ "t": "waiting" }));
    let owners = async {
        assert_eq!(a.json().await, json!({ "t": "paired" }));
        a.send_binary(b"first".to_vec()).await;
        a
    };
    let guests = async {
        let (mut b, _) = v2(
            &relay,
            &channel(&room, &chan, "guest"),
            json!({ "ticket": ticket }),
        )
        .await;
        assert_eq!(b.json().await, json!({ "t": "paired" }));
        assert_eq!(b.binary().await, b"first".to_vec());
        b
    };
    let (mut a, mut b) = tokio::join!(owners, guests);
    // And the channel carries on both ways.
    b.send_binary(b"back".to_vec()).await;
    assert_eq!(a.binary().await, b"back".to_vec());
}

#[tokio::test]
async fn refuses_a_frame_past_64_kib_and_text_after_pairing() {
    let relay = start(|_| {}).await;
    let room = id();
    let owner = secret();
    let _rendezvous = host(&relay, &room, &owner, None).await;
    let (mut host_side, mut guest_side) = pair(&relay, &room, &owner, None).await;
    host_side.send_binary(vec![0u8; 65_537]).await;
    assert_eq!(host_side.closed().await, closed(1009, "too-large"));
    assert_eq!(guest_side.closed().await, closed(4410, "peer-closed"));

    let (mut host_side, mut guest_side) = pair(&relay, &room, &owner, None).await;
    guest_side.send_text("hello").await;
    assert_eq!(guest_side.closed().await, closed(1003, "text"));
    assert_eq!(host_side.closed().await, closed(4410, "peer-closed"));
}

#[tokio::test]
async fn closes_the_other_side_with_4410_and_delivers_what_was_sent_first() {
    let relay = start(|_| {}).await;
    let room = id();
    let owner = secret();
    let _rendezvous = host(&relay, &room, &owner, None).await;
    let (mut host_side, mut guest_side) = pair(&relay, &room, &owner, None).await;
    guest_side.send_binary(vec![1]).await;
    guest_side.send_binary(vec![2]).await;
    guest_side.close_with(4000).await;
    assert_eq!(host_side.binary().await, vec![1]);
    assert_eq!(host_side.binary().await, vec![2]);
    // The first side's own reason is not passed on.
    assert_eq!(host_side.closed().await, closed(4410, "peer-closed"));

    let (mut host_side, mut guest_side) = pair(&relay, &room, &owner, None).await;
    host_side.close().await;
    assert_eq!(guest_side.closed().await, closed(4410, "peer-closed"));
}

#[tokio::test]
async fn accepts_only_the_registered_ticket_once() {
    let relay = start(|_| {}).await;
    let room = id();
    let owner = secret();
    let _rendezvous = host(&relay, &room, &owner, None).await;
    let chan = id();
    let ticket = secret();
    let (mut host_side, _) = v2(
        &relay,
        &channel(&room, &chan, "host"),
        json!({ "host": owner, "ticketHash": ticket_hash(&ticket) }),
    )
    .await;
    assert_eq!(host_side.json().await, json!({ "t": "waiting" }));

    // A wrong ticket is refused and the channel keeps waiting for the right one.
    let (mut wrong, _) = v2(
        &relay,
        &channel(&room, &chan, "guest"),
        json!({ "ticket": secret() }),
    )
    .await;
    assert_eq!(wrong.closed().await, closed(4401, "unauthorized"));
    // The hash itself is not the ticket.
    let (mut hash, _) = v2(
        &relay,
        &channel(&room, &chan, "guest"),
        json!({ "ticket": ticket_hash(&ticket) }),
    )
    .await;
    assert_eq!(hash.closed().await, closed(4401, "unauthorized"));
    // The right ticket in another room is no ticket there.
    let (mut elsewhere, _) = v2(
        &relay,
        &channel(&id(), &chan, "guest"),
        json!({ "ticket": ticket }),
    )
    .await;
    assert_eq!(elsewhere.closed().await, closed(4401, "unauthorized"));

    let (mut guest_side, _) = v2(
        &relay,
        &channel(&room, &chan, "guest"),
        json!({ "ticket": ticket }),
    )
    .await;
    assert_eq!(guest_side.json().await, json!({ "t": "paired" }));
    assert_eq!(host_side.json().await, json!({ "t": "paired" }));
    let (mut again, _) = v2(
        &relay,
        &channel(&room, &chan, "guest"),
        json!({ "ticket": ticket }),
    )
    .await;
    assert_eq!(again.closed().await, closed(4401, "unauthorized"));
    // The pair is untouched by the attempts.
    guest_side.send_binary(vec![7]).await;
    assert_eq!(host_side.binary().await, vec![7]);
    assert!(!relay.logs().contains(&ticket));
    assert!(!relay.logs().contains(&ticket_hash(&ticket)));
}

#[tokio::test]
async fn opens_a_channel_only_for_the_rooms_owner() {
    let relay = start(|_| {}).await;
    let room = id();
    let owner = secret();
    // No claim yet: a channel never makes one.
    let (mut early, _) = v2(
        &relay,
        &channel(&room, &id(), "host"),
        json!({ "host": owner, "ticketHash": ticket_hash(&secret()) }),
    )
    .await;
    assert_eq!(early.closed().await, closed(4003, "not-owner"));
    let _rendezvous = host(&relay, &room, &owner, None).await;
    let (mut stranger, _) = v2(
        &relay,
        &channel(&room, &id(), "host"),
        json!({ "host": secret(), "ticketHash": ticket_hash(&secret()) }),
    )
    .await;
    assert_eq!(stranger.closed().await, closed(4003, "not-owner"));
    let (mut ok, _) = v2(
        &relay,
        &channel(&room, &id(), "host"),
        json!({ "host": owner, "ticketHash": ticket_hash(&secret()) }),
    )
    .await;
    assert_eq!(ok.json().await, json!({ "t": "waiting" }));
}

#[tokio::test]
async fn refuses_a_channel_id_already_open_and_too_many_channels() {
    let relay = start(|s| {
        s.limits.channels_per_room = 2;
        s.limits.max_channels = 3;
    })
    .await;
    let room = id();
    let owner = secret();
    let _rendezvous = host(&relay, &room, &owner, None).await;
    let open = |room: String, chan: String, owner: String| {
        let path = channel(&room, &chan, "host");
        let relay = &relay;
        async move {
            v2(
                relay,
                &path,
                json!({ "host": owner, "ticketHash": ticket_hash(&secret()) }),
            )
            .await
            .0
        }
    };
    let chan = id();
    let mut first = open(room.clone(), chan.clone(), owner.clone()).await;
    assert_eq!(first.json().await, json!({ "t": "waiting" }));
    let mut taken = open(room.clone(), chan.clone(), owner.clone()).await;
    assert_eq!(taken.closed().await, closed(4409, "channel-taken"));
    let mut second = open(room.clone(), id(), owner.clone()).await;
    assert_eq!(second.json().await, json!({ "t": "waiting" }));
    let mut third = open(room.clone(), id(), owner.clone()).await;
    assert_eq!(third.closed().await, closed(4429, "busy"));

    // Another room's owner may still open one, up to the relay's total.
    let other = id();
    let other_owner = secret();
    let _other_rendezvous = host(&relay, &other, &other_owner, None).await;
    let mut fourth = open(other.clone(), id(), other_owner.clone()).await;
    assert_eq!(fourth.json().await, json!({ "t": "waiting" }));
    let mut fifth = open(other.clone(), id(), other_owner.clone()).await;
    assert_eq!(fifth.closed().await, closed(4429, "busy"));

    // A channel closed frees its id.
    first.close().await;
    first.closed().await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    let mut reopened = open(room.clone(), chan.clone(), owner.clone()).await;
    assert_eq!(reopened.json().await, json!({ "t": "waiting" }));
}

#[tokio::test]
async fn closes_a_channel_nobody_pairs_with_4408() {
    let relay = start(|s| s.timings.pair = Duration::from_millis(300)).await;
    let room = id();
    let owner = secret();
    let _rendezvous = host(&relay, &room, &owner, None).await;
    let (mut lonely, _) = v2(
        &relay,
        &channel(&room, &id(), "host"),
        json!({ "host": owner, "ticketHash": ticket_hash(&secret()) }),
    )
    .await;
    assert_eq!(lonely.json().await, json!({ "t": "waiting" }));
    assert_eq!(lonely.closed().await, closed(4408, "timeout"));
}

#[tokio::test]
async fn stops_reading_a_sender_whose_receiver_has_stalled_and_closes_both_with_1013() {
    let relay = start(|s| s.timings.stuck = Duration::from_secs(1)).await;
    let room = id();
    let owner = secret();
    let _rendezvous = host(&relay, &room, &owner, None).await;
    let (host_side, guest_side) = pair(&relay, &room, &owner, None).await;
    // The guest stops reading: it is never polled again until the end.
    let stalled = guest_side;

    // Meanwhile another room's channel keeps flowing.
    let other = id();
    let other_owner = secret();
    let _other_rendezvous = host(&relay, &other, &other_owner, None).await;
    let (mut busy_host, mut busy_guest) = pair(&relay, &other, &other_owner, None).await;

    let (mut sink, mut stream) = host_side.ws.split();
    let sender = tokio::spawn(async move {
        let mut sent = 0u32;
        let frame = Bytes::from(vec![0u8; 65_536]);
        while sent < 4000 {
            let send = sink.send(Message::Binary(frame.clone()));
            match tokio::time::timeout(Duration::from_secs(3), send).await {
                Ok(Ok(())) => sent += 1,
                _ => break,
            }
        }
        sent
    });
    let start = tokio::time::Instant::now();
    for i in 0..20u8 {
        busy_host.send_binary(vec![i]).await;
        assert_eq!(busy_guest.binary().await, vec![i]);
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(
        start.elapsed() < Duration::from_secs(3),
        "the other channel was held up"
    );

    let close = tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            match stream.next().await {
                Some(Ok(Message::Close(Some(frame)))) => return Some(u16::from(frame.code)),
                Some(Ok(_)) => continue,
                _ => return None,
            }
        }
    })
    .await
    .expect("the sender is closed in time");
    assert_eq!(close, Some(1013));
    let sent = sender.await.unwrap();
    // 4000 frames would be 250 MiB; what was accepted is what the sockets' own buffers held.
    assert!(sent < 4000, "the relay kept reading: {sent} frames");
    drop(stalled);
    busy_host.send_binary(vec![99]).await;
    assert_eq!(busy_guest.binary().await, vec![99]);
    let metrics = relay.server().metrics();
    assert!(
        metrics.contains("dcr_rejections_total{reason=\"congested\"} 2"),
        "{metrics}"
    );
}

#[tokio::test]
async fn closes_the_rooms_channels_when_the_owners_token_goes() {
    let (relay, token) = start_token(|_| {}).await;
    let room = id();
    let owner = secret();
    let mut rendezvous_host = host(&relay, &room, &owner, Some(&token)).await;
    let (mut guest, _) = v2(
        &relay,
        &rendezvous(&room, "guest"),
        json!({ "token": token }),
    )
    .await;
    guest.json().await;
    let (mut host_side, mut guest_side) = pair(&relay, &room, &owner, Some(&token)).await;
    relay
        .server()
        .set_tokens(draft_canvas_relay::token::TokenSet::default());
    assert_eq!(rendezvous_host.closed().await, closed(4401, "unauthorized"));
    assert_eq!(host_side.closed().await, closed(4401, "unauthorized"));
    // The collaborator's side goes as its other side went; the waiting guest held a token too.
    let guest_close = guest_side.closed().await;
    assert!(
        guest_close == closed(4410, "peer-closed") || guest_close == closed(4401, "unauthorized"),
        "{guest_close:?}"
    );
    assert_eq!(guest.closed().await, closed(4401, "unauthorized"));
}

/// The side that breaks a rule gets its own close; only its pair gets 4410. Repeated on a
/// multi-threaded runtime, where the pair's teardown used to win the race now and then.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn gives_the_side_that_broke_a_rule_its_own_code_and_its_pair_4410() {
    let relay = start(|_| {}).await;
    let room = id();
    let owner = secret();
    let _rendezvous = host(&relay, &room, &owner, None).await;
    for round in 0..40 {
        let guest_breaks = round % 2 == 0;
        let (mut host_side, mut guest_side) = pair(&relay, &room, &owner, None).await;
        let (violator, partner) = if guest_breaks {
            (&mut guest_side, &mut host_side)
        } else {
            (&mut host_side, &mut guest_side)
        };
        let expected = if round % 4 < 2 {
            violator.send_binary(vec![0u8; 65_537]).await;
            closed(1009, "too-large")
        } else {
            violator.send_text("not binary").await;
            closed(1003, "text")
        };
        let (got, other) = tokio::join!(violator.closed(), partner.closed());
        assert_eq!(
            got, expected,
            "round {round}, guest broke it: {guest_breaks}"
        );
        assert_eq!(other, closed(4410, "peer-closed"), "round {round}");
    }
}
