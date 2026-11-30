//! Version 2's preamble, the HTTP endpoints, and input no client should send.

mod common;

use common::*;
use draft_canvas_relay::config::Require;
use draft_canvas_relay::token::{self, TokenEntry, TokenSet};
use serde_json::json;
use std::time::Duration;

#[tokio::test]
async fn says_hello_at_once_with_what_this_socket_needs() {
    let relay = start(|_| {}).await;
    let room = id();
    for path in [
        rendezvous(&room, "host"),
        rendezvous(&room, "guest"),
        channel(&room, &id(), "guest"),
        "/probe".to_owned(),
    ] {
        let mut client = connect(&relay.url(&path), &[V2], Some(ORIGIN))
            .await
            .expect("upgrade");
        let hello = client.json().await;
        assert_eq!(
            hello,
            json!({ "t": "hello", "v": 2, "caps": ["rendezvous", "carry"], "auth": "none",
                    "limits": { "frame": 65536, "text": 17408, "channels": 12 } }),
            "{path}"
        );
    }

    let (relay, _) = start_token(|s| s.require = Require::Hosts).await;
    let auth_of = |path: String| {
        let url = relay.url(&path);
        async move {
            let mut client = connect(&url, &[V2], Some(ORIGIN)).await.expect("upgrade");
            client.json().await["auth"].clone()
        }
    };
    assert_eq!(auth_of(rendezvous(&room, "host")).await, "token");
    assert_eq!(auth_of(rendezvous(&room, "guest")).await, "none");
    assert_eq!(auth_of(channel(&room, &id(), "host")).await, "token");
    assert_eq!(auth_of(channel(&room, &id(), "guest")).await, "none");
    assert_eq!(auth_of("/probe?role=host".into()).await, "token");
    assert_eq!(auth_of("/probe".into()).await, "none");

    let (relay, _) = start_token(|_| {}).await;
    let mut client = connect(&relay.url(&rendezvous(&room, "guest")), &[V2], Some(ORIGIN))
        .await
        .unwrap();
    assert_eq!(client.json().await["auth"], "token");
}

#[tokio::test]
async fn accepts_a_good_token_and_refuses_the_rest() {
    let (relay, token) = start_token(|_| {}).await;
    let (mut probe, _) = v2(&relay, "/probe", json!({ "token": token })).await;
    assert_eq!(probe.json().await, json!({ "t": "ok" }));
    assert_eq!(probe.closed().await, closed(1000, ""));

    let (mut wrong, _) = v2(
        &relay,
        "/probe",
        json!({ "token": token::generate("team") }),
    )
    .await;
    assert_eq!(wrong.closed().await, closed(4401, "unauthorized"));
    let (mut missing, _) = v2(&relay, "/probe", json!({})).await;
    assert_eq!(missing.closed().await, closed(4401, "unauthorized"));
    let (mut junk, _) = v2(
        &relay,
        &rendezvous(&id(), "guest"),
        json!({ "token": "x".repeat(600) }),
    )
    .await;
    assert_eq!(junk.closed().await, closed(4401, "unauthorized"));

    // A guest with its token gets the room.
    let room = id();
    let (mut guest, _) = v2(
        &relay,
        &rendezvous(&room, "guest"),
        json!({ "token": token }),
    )
    .await;
    assert_eq!(
        guest.json().await,
        json!({ "event": "host", "present": false })
    );
    let logs = relay.logs();
    assert!(!logs.contains(&token), "a token reached the log");
    assert!(
        logs.contains("\"token_id\":\"team\""),
        "the failed token's id is logged"
    );
}

#[tokio::test]
async fn refuses_an_expired_token_with_4402() {
    let expired = token::generate("old");
    let relay = start(|s| {
        s.auth_mode = draft_canvas_relay::config::AuthMode::Token;
        s.tokens = TokenSet::new(vec![TokenEntry {
            id: "old".into(),
            sha256: token::hash(&expired),
            expires: Some(1_000),
        }]);
    })
    .await;
    let (mut client, _) = v2(&relay, "/probe", json!({ "token": expired })).await;
    assert_eq!(client.closed().await, closed(4402, "token-expired"));
}

#[tokio::test]
async fn closes_a_socket_that_never_authenticates_with_4408() {
    let relay = start(|s| s.timings.preamble = Duration::from_millis(300)).await;
    let mut client = connect(&relay.url("/probe"), &[V2], Some(ORIGIN))
        .await
        .unwrap();
    assert_eq!(client.json().await["t"], "hello");
    assert_eq!(client.closed().await, closed(4408, "timeout"));
}

#[tokio::test]
async fn reads_at_most_one_small_frame_before_auth() {
    let relay = start(|_| {}).await;
    let mut big = connect(&relay.url("/probe"), &[V2], Some(ORIGIN))
        .await
        .unwrap();
    big.json().await;
    big.send_text(&format!(
        "{{\"t\":\"auth\",\"token\":\"{}\"}}",
        "x".repeat(1100)
    ))
    .await;
    assert_eq!(big.closed().await, closed(1009, "too-large"));

    let mut binary = connect(&relay.url("/probe"), &[V2], Some(ORIGIN))
        .await
        .unwrap();
    binary.json().await;
    binary.send_binary(vec![1, 2, 3]).await;
    assert_eq!(binary.closed().await, closed(1003, "binary"));

    for frame in [
        "not json",
        "{\"t\":\"hello\"}",
        "{\"t\":\"auth\",\"surprise\":\"x\"}",
        "{\"t\":\"auth\",\"host\":7}",
    ] {
        let mut client = connect(&relay.url("/probe"), &[V2], Some(ORIGIN))
            .await
            .unwrap();
        client.json().await;
        client.send_text(frame).await;
        assert_eq!(client.closed().await, closed(1008, "invalid"), "{frame}");
    }
}

#[tokio::test]
async fn wants_exactly_the_fields_each_socket_needs() {
    let relay = start(|_| {}).await;
    let room = id();
    let cases = [
        (rendezvous(&room, "host"), json!({})),
        (rendezvous(&room, "host"), json!({ "host": "short" })),
        (rendezvous(&room, "guest"), json!({ "host": secret() })),
        (channel(&room, &id(), "host"), json!({ "host": secret() })),
        (channel(&room, &id(), "guest"), json!({})),
        (
            channel(&room, &id(), "guest"),
            json!({ "ticket": secret(), "host": secret() }),
        ),
        ("/probe".to_owned(), json!({ "ticket": secret() })),
    ];
    for (path, fields) in cases {
        let (mut client, _) = v2(&relay, &path, fields.clone()).await;
        assert_eq!(
            client.closed().await,
            closed(1008, "invalid"),
            "{path} {fields}"
        );
    }
}

#[tokio::test]
async fn refuses_other_pages_with_4403_but_lets_non_browsers_in() {
    let relay = start(|_| {}).await;
    let mut evil = connect(&relay.url("/probe"), &[V2], Some("https://evil.example"))
        .await
        .expect("upgrade accepted");
    assert_eq!(evil.closed().await, closed(4403, "origin"));
    let mut tool = connect(&relay.url("/probe"), &[V2], None).await.unwrap();
    assert_eq!(tool.json().await["t"], "hello");
    let relay = start(|s| s.allowed_origins = draft_canvas_relay::config::Origins::Any).await;
    let mut any = connect(&relay.url("/probe"), &[V2], Some("https://evil.example"))
        .await
        .unwrap();
    assert_eq!(any.json().await["t"], "hello");
}

#[tokio::test]
async fn serves_its_http_endpoints_and_nothing_else() {
    let relay = start(|_| {}).await;
    assert_eq!(get(relay.addr, "/health").await, (200, "ok".into()));
    assert_eq!(get(relay.addr, "/ready").await, (200, "ready".into()));
    assert_eq!(
        get(relay.addr, "/version").await,
        (200, "{\"protocol\":[1,2]}".into())
    );
    assert_eq!(get(relay.addr, "/").await.0, 404);
    assert_eq!(get(relay.addr, "/metrics").await.0, 404);
    assert_eq!(
        get(relay.addr, &format!("/r/{}?role=host", id())).await.0,
        426
    );
    assert_eq!(get(relay.addr, "/r/short?role=host").await.0, 400);
    let head = String::from_utf8(
        raw(
            relay.addr,
            b"GET /health HTTP/1.1\r\nHost: x\r\n\r\n",
            Duration::from_secs(2),
        )
        .await,
    )
    .unwrap();
    assert!(!head.to_ascii_lowercase().contains("server:"), "{head}");

    let relay = start(|s| s.expose_version = true).await;
    let (status, body) = get(relay.addr, "/version").await;
    assert_eq!(status, 200);
    let body: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(body["protocol"], json!([1, 2]));
    assert_eq!(body["server"], "draft-canvas-relay");
    assert_eq!(body["version"], draft_canvas_relay::VERSION);
    let mut client = connect(&relay.url("/probe"), &[V2], Some(ORIGIN))
        .await
        .unwrap();
    assert!(client.json().await["relay"]
        .as_str()
        .unwrap()
        .starts_with("draft-canvas-relay "));
}

#[tokio::test]
async fn refuses_upgrades_that_are_not_ours_before_upgrading() {
    let relay = start(|_| {}).await;
    let room = id();
    assert_eq!(
        connect(&relay.url(&rendezvous(&room, "host")), &[], Some(ORIGIN))
            .await
            .err(),
        Some(401)
    );
    assert_eq!(
        connect(
            &relay.url(&rendezvous(&room, "host")),
            &[V2, V1],
            Some(ORIGIN)
        )
        .await
        .err(),
        Some(401)
    );
    assert_eq!(
        connect(&relay.url("/probe"), &[V1], Some(ORIGIN))
            .await
            .err(),
        Some(401)
    );
    assert_eq!(
        connect(
            &relay.url(&channel(&room, &id(), "host")),
            &["other"],
            Some(ORIGIN)
        )
        .await
        .err(),
        Some(401)
    );
    assert_eq!(
        connect(
            &relay.url(&format!("/r/{room}?role=owner")),
            &[V2],
            Some(ORIGIN)
        )
        .await
        .err(),
        Some(400)
    );
    assert_eq!(
        connect(&relay.url("/elsewhere"), &[V2], Some(ORIGIN))
            .await
            .err(),
        Some(404)
    );
}

#[tokio::test]
async fn survives_garbage_and_malformed_frames() {
    let relay = start(|_| {}).await;
    let wait = Duration::from_secs(2);
    // Not HTTP at all, a huge header, and a truncated request.
    raw(relay.addr, &[0xff; 4096], wait).await;
    raw(
        relay.addr,
        format!("GET / HTTP/1.1\r\nX: {}\r\n\r\n", "a".repeat(40_000)).as_bytes(),
        wait,
    )
    .await;
    raw(
        relay.addr,
        b"GET /probe HTTP/1.1\r\nUpgr",
        Duration::from_millis(200),
    )
    .await;

    let path = format!("/r/{}?role=guest", id());
    let cases: Vec<(Vec<u8>, u16)> = vec![
        (vec![0x81, 0x02, b'h', b'i'], 1002), // unmasked
        (masked(0xc1, b"{}"), 1002),          // reserved bits
        (masked(0x8f, b""), 1002),            // unknown opcode
        (masked(0x81, &[0xc3, 0x28]), 1007),  // not UTF-8
        (
            {
                let mut f = vec![0x81, 0xff];
                f.extend_from_slice(&u64::MAX.to_be_bytes());
                f
            },
            1002,
        ), // a length with the top bit set
        (
            {
                let mut f = vec![0x81, 0xff];
                f.extend_from_slice(&(1u64 << 40).to_be_bytes());
                f
            },
            1009,
        ), // a terabyte, refused on the header
    ];
    for (frame, code) in cases {
        let mut bytes = upgrade_request(&path, V2).into_bytes();
        bytes.extend_from_slice(&frame);
        let reply = raw(relay.addr, &bytes, wait).await;
        assert_eq!(close_code_in(&reply), Some(code), "{frame:?}");
    }
    // A v1 room gets the same treatment, and the relay still serves afterwards.
    let mut bytes = upgrade_request(&path, V1).into_bytes();
    bytes.extend_from_slice(&masked(0x82, &[0u8; 10]));
    assert_eq!(
        close_code_in(&raw(relay.addr, &bytes, wait).await),
        Some(1003)
    );
    assert_eq!(get(relay.addr, "/health").await.0, 200);
    let (mut probe, _) = v2(&relay, "/probe", json!({})).await;
    assert_eq!(probe.json().await, json!({ "t": "ok" }));
}

#[tokio::test]
async fn answers_pings_and_echoes_a_clients_close() {
    let relay = start(|_| {}).await;
    let mut bytes = upgrade_request(&format!("/r/{}?role=guest", id()), V1).into_bytes();
    bytes.extend_from_slice(&masked(0x89, b"are you there"));
    bytes.extend_from_slice(&masked(0x88, &[0x0f, 0xa0]));
    let reply = raw(relay.addr, &bytes, Duration::from_secs(2)).await;
    let text = String::from_utf8_lossy(&reply);
    assert!(
        text.contains("are you there"),
        "pong carries the ping's payload"
    );
    assert_eq!(close_code_in(&reply), Some(4000));
}

#[tokio::test]
async fn closes_a_socket_that_goes_silent() {
    let relay = start(|s| {
        s.timings.ping = Duration::from_millis(100);
        s.timings.silence = Duration::from_millis(400);
    })
    .await;
    // A raw socket that never answers pings.
    let bytes = upgrade_request(&format!("/r/{}?role=guest", id()), V1).into_bytes();
    let reply = raw(relay.addr, &bytes, Duration::from_secs(3)).await;
    assert_eq!(close_code_in(&reply), Some(1001));
    // A client that answers pings stays.
    let mut client = connect(&relay.url(&rendezvous(&id(), "guest")), &[V1], Some(ORIGIN))
        .await
        .unwrap();
    assert_eq!(
        client.json().await,
        json!({ "event": "host", "present": false })
    );
    assert!(client.quiet(Duration::from_millis(900)).await);
}
