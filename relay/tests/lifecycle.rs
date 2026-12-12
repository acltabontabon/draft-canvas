//! Tokens that run out or are removed, global limits, metrics, health checks and shutdown.

mod common;

use common::*;
use draft_canvas_relay::config::AuthMode;
use draft_canvas_relay::encoding::hex;
use draft_canvas_relay::token::{self, TokenEntry, TokenSet};
use serde_json::json;
use std::time::Duration;

#[tokio::test]
async fn closes_a_socket_whose_token_expires_while_in_use() {
    let soon = token::generate("soon");
    let lasting = token::generate("lasting");
    let expires = draft_canvas_relay::clock::now_unix_ms() + 1_000;
    let relay = start(|s| {
        s.auth_mode = AuthMode::Token;
        s.tokens = TokenSet::new(vec![
            TokenEntry {
                id: "soon".into(),
                sha256: token::hash(&soon),
                expires: Some(expires),
            },
            TokenEntry {
                id: "lasting".into(),
                sha256: token::hash(&lasting),
                expires: None,
            },
        ]);
    })
    .await;
    let room = id();
    let (mut expiring, _) = v2(
        &relay,
        &rendezvous(&room, "guest"),
        json!({ "token": soon }),
    )
    .await;
    assert_eq!(expiring.json().await["event"], "host");
    let (mut staying, _) = v2(
        &relay,
        &rendezvous(&room, "guest"),
        json!({ "token": lasting }),
    )
    .await;
    assert_eq!(staying.json().await["event"], "host");
    assert_eq!(
        expiring.closed_within(Duration::from_secs(4)).await,
        closed(4402, "token-expired")
    );
    assert!(staying.quiet(Duration::from_millis(300)).await);
}

#[tokio::test]
async fn reloads_tokens_from_the_file_and_closes_sockets_of_removed_ones() {
    let kept = token::generate("kept");
    let removed = token::generate("removed");
    let dir = std::env::temp_dir().join(format!("dcr-reload-{}", id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("relay.toml");
    let entry = |id: &str, token: &str| {
        format!(
            "[[auth.tokens]]\nid = \"{id}\"\nsha256 = \"{}\"\n",
            hex(&token::hash(token))
        )
    };
    std::fs::write(
        &path,
        format!(
            "[auth]\nmode = \"token\"\n{}{}",
            entry("kept", &kept),
            entry("removed", &removed)
        ),
    )
    .unwrap();
    let flags = draft_canvas_relay::config::Flags {
        config: Some(path.clone()),
        port: Some(0),
        ..Default::default()
    };
    let settings = draft_canvas_relay::config::load(&flags, &|_| None).unwrap();
    let relay = start(|s| {
        s.auth_mode = settings.auth_mode;
        s.tokens = settings.tokens.clone();
        s.config_path = settings.config_path.clone();
    })
    .await;
    let (mut going, _) = v2(
        &relay,
        "/r/AAAAAAAAAAAAAAAAAAAAAA?role=guest",
        json!({ "token": removed }),
    )
    .await;
    going.json().await;
    let (mut staying, _) = v2(
        &relay,
        "/r/AAAAAAAAAAAAAAAAAAAAAA?role=guest",
        json!({ "token": kept }),
    )
    .await;
    staying.json().await;

    std::fs::write(
        &path,
        format!("[auth]\nmode = \"token\"\n{}", entry("kept", &kept)),
    )
    .unwrap();
    relay.server().reload();
    assert_eq!(going.closed().await, closed(4401, "unauthorized"));
    assert!(staying.quiet(Duration::from_millis(300)).await);
    // A broken file keeps the tokens the relay has, and its text stays out of the log, a token
    // pasted in the wrong place above all.
    std::fs::write(
        &path,
        format!("[auth]\nmode = \"token\"\ntoken = \"{kept}\"\n"),
    )
    .unwrap();
    relay.server().reload();
    assert!(staying.quiet(Duration::from_millis(300)).await);
    let logs = relay.logs();
    assert!(logs.contains("kept the previous tokens"), "{logs}");
    assert!(logs.contains("line 3, column 1"), "{logs}");
    // Without the log: if this fails, the log holds the token.
    assert!(!logs.contains(&kept[4..]), "a token reached the log");
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn refuses_past_the_connection_and_pending_limits_with_4429() {
    let relay = start(|s| {
        s.limits.max_connections = 2;
        s.limits.max_pending_auth = 1;
    })
    .await;
    // One socket waiting in its preamble takes the only pending place.
    let mut waiting = connect(&relay.url("/probe"), &[V2], Some(ORIGIN))
        .await
        .unwrap();
    waiting.json().await;
    let mut second = connect(&relay.url("/probe"), &[V2], Some(ORIGIN))
        .await
        .unwrap();
    assert_eq!(second.closed().await, closed(4429, "busy"));
    let room = id();
    let (mut guest, _) = {
        waiting.send_json(json!({ "t": "auth" })).await;
        waiting.closed().await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        v2(&relay, &rendezvous(&room, "guest"), json!({})).await
    };
    guest.json().await;
    let (mut guest2, _) = v2(&relay, &rendezvous(&room, "guest"), json!({})).await;
    guest2.json().await;
    let mut third = connect(&relay.url("/probe"), &[V2], Some(ORIGIN))
        .await
        .unwrap();
    assert_eq!(third.closed().await, closed(4429, "busy"));
}

#[tokio::test]
async fn serves_metrics_only_on_the_admin_listener() {
    let relay = start(|s| s.admin = Some("127.0.0.1:0".parse().unwrap())).await;
    let admin = relay.server().admin_addr().expect("admin listener");
    let mut evil = connect(&relay.url("/probe"), &[V2], Some("https://evil.example"))
        .await
        .unwrap();
    evil.closed().await;
    let room = id();
    let _host = host(&relay, &room, &secret(), None).await;
    let (status, body) = get(admin, "/metrics").await;
    assert_eq!(status, 200);
    assert!(
        body.contains("dcr_connections{kind=\"rendezvous\"} 1"),
        "{body}"
    );
    assert!(body.contains("dcr_rooms 1"), "{body}");
    assert!(
        body.contains("dcr_rejections_total{reason=\"origin\"} 1"),
        "{body}"
    );
    assert!(!body.contains(&room));
    assert_eq!(get(admin, "/health").await.0, 404);
    assert_eq!(get(relay.addr, "/metrics").await.0, 404);
}

#[tokio::test]
async fn answers_the_healthcheck_command() {
    let relay = start(|_| {}).await;
    let addr = relay.addr;
    let ok = tokio::task::spawn_blocking(move || {
        draft_canvas_relay::cli::healthcheck(addr, "", Duration::from_secs(2))
    })
    .await
    .unwrap()
    .unwrap();
    assert!(ok);
    let port = addr.port().to_string();
    let code = tokio::task::spawn_blocking(move || {
        draft_canvas_relay::cli::run(
            [
                "draft-canvas-relay",
                "healthcheck",
                "--host",
                "0.0.0.0",
                "--port",
                &port,
            ]
            .map(std::ffi::OsString::from),
        )
    })
    .await
    .unwrap();
    assert_eq!(code, 0);
    drop(relay);
    // Nothing listening there now.
    let code = tokio::task::spawn_blocking(move || {
        draft_canvas_relay::cli::run(
            ["draft-canvas-relay", "healthcheck", "--port", "1"].map(std::ffi::OsString::from),
        )
    })
    .await
    .unwrap();
    assert_eq!(code, 1);
}

#[tokio::test]
async fn shuts_down_gracefully() {
    let mut relay = start(|s| s.shutdown_grace = Duration::from_secs(3)).await;
    let room = id();
    let owner = secret();
    let mut rendezvous_host = host(&relay, &room, &owner, None).await;
    let (mut host_side, mut guest_side) = pair(&relay, &room, &owner, None).await;
    let mut v1 = connect(&relay.url(&rendezvous(&id(), "guest")), &[V1], Some(ORIGIN))
        .await
        .unwrap();
    v1.json().await;
    // A client that never answers the close holds the relay up to the grace, and no longer.
    let mut silent = connect(&relay.url("/probe"), &[V2], Some(ORIGIN))
        .await
        .unwrap();
    silent.json().await;

    let server = relay.server.take().unwrap();
    let addr = relay.addr;
    let stopping = tokio::spawn(server.shutdown());
    assert_eq!(rendezvous_host.closed().await, closed(1012, "restarting"));
    assert_eq!(host_side.closed().await, closed(1012, "restarting"));
    assert_eq!(guest_side.closed().await, closed(1012, "restarting"));
    assert_eq!(v1.closed().await, closed(1012, "restarting"));
    // Still answering while it drains: not ready, and new sockets are turned away.
    assert_eq!(get(addr, "/ready").await.0, 503);
    assert_eq!(get(addr, "/health").await.0, 200);
    let mut late = connect(&format!("ws://{addr}/probe"), &[V2], Some(ORIGIN))
        .await
        .unwrap();
    assert_eq!(late.closed().await, closed(1012, "restarting"));
    let started = tokio::time::Instant::now();
    tokio::time::timeout(Duration::from_secs(6), stopping)
        .await
        .expect("stops within the grace")
        .unwrap();
    assert!(started.elapsed() < Duration::from_secs(4));
    drop(silent);
    assert!(
        tokio::net::TcpStream::connect(addr).await.is_err(),
        "listener closed"
    );
}

#[tokio::test]
async fn logs_no_secrets_and_no_addresses_by_default() {
    let (relay, token) = start_token(|_| {}).await;
    let room = id();
    let owner = secret();
    let _rendezvous = host(&relay, &room, &owner, Some(&token)).await;
    let (mut a, mut b) = pair(&relay, &room, &owner, Some(&token)).await;
    a.send_binary(b"secret diagram".to_vec()).await;
    assert_eq!(b.binary().await, b"secret diagram".to_vec());
    a.close().await;
    b.closed().await;
    let (mut bad, _) = v2(&relay, "/probe", json!({ "token": format!("{token}x") })).await;
    bad.closed().await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    let logs = relay.logs();
    assert!(
        !logs.contains("\"client\":"),
        "a client address reached the log"
    );
    // Named, never printed: a failure here must not put the secret into CI's own log.
    for (name, secret) in [
        ("the token", token.as_str()),
        ("the owner secret", owner.as_str()),
        ("the room id", room.as_str()),
        ("diagram content", "secret diagram"),
    ] {
        assert!(!logs.contains(secret), "{name} reached the relay's log");
    }
    for event in [
        "listening",
        "connection",
        "room-open",
        "channel-paired",
        "channel-close",
        "auth-failed",
    ] {
        assert!(
            logs.contains(&format!("\"event\":\"{event}\"")),
            "no {event} event:\n{logs}"
        );
    }
    for line in relay.logs.lock().unwrap().iter() {
        let value: serde_json::Value = serde_json::from_str(line).expect("JSON line");
        assert!(
            value["ts"].is_string() && value["level"].is_string() && value["event"].is_string()
        );
    }
}
