//! A relay served under a base path, as behind a proxy that forwards `/collab/…` unchanged.

mod common;

use common::*;
use serde_json::json;
use std::time::Duration;

#[tokio::test]
async fn serves_every_route_under_the_base_path_and_nothing_outside_it() {
    let relay = start(|s| s.base_path = "/collab".into()).await;
    assert_eq!(get(relay.addr, "/collab/health").await, (200, "ok".into()));
    assert_eq!(
        get(relay.addr, "/collab/ready").await,
        (200, "ready".into())
    );
    assert_eq!(
        get(relay.addr, "/collab/version").await,
        (200, "{\"protocol\":[1,2]}".into())
    );
    for outside in [
        "/health",
        "/ready",
        "/version",
        "/collab",
        "/collab/",
        "/collabx/health",
        "/other/collab/health",
    ] {
        assert_eq!(get(relay.addr, outside).await.0, 404, "{outside}");
    }
    assert_eq!(
        get(relay.addr, &format!("/collab/r/{}?role=host", id()))
            .await
            .0,
        426
    );
    assert_eq!(
        connect(&relay.url("/probe"), &[V2], Some(ORIGIN))
            .await
            .err(),
        Some(404)
    );
    assert_eq!(
        connect(&relay.url(&rendezvous(&id(), "guest")), &[V2], Some(ORIGIN))
            .await
            .err(),
        Some(404)
    );

    let (mut probe, hello) = v2(&relay, "/collab/probe", json!({})).await;
    assert_eq!(hello["v"], 2);
    assert_eq!(probe.json().await, json!({ "t": "ok" }));

    // Rendezvous, a carry channel and version 1, all under the prefix.
    let room = id();
    let owner = secret();
    let (mut owner_socket, _) = v2(
        &relay,
        &format!("/collab{}", rendezvous(&room, "host")),
        json!({ "host": owner }),
    )
    .await;
    assert_eq!(owner_socket.json().await, json!({ "event": "ready" }));
    let chan = id();
    let ticket = secret();
    let (mut host_side, _) = v2(
        &relay,
        &format!("/collab{}", channel(&room, &chan, "host")),
        json!({ "host": owner, "ticketHash": ticket_hash(&ticket) }),
    )
    .await;
    assert_eq!(host_side.json().await, json!({ "t": "waiting" }));
    let (mut guest_side, _) = v2(
        &relay,
        &format!("/collab{}", channel(&room, &chan, "guest")),
        json!({ "ticket": ticket }),
    )
    .await;
    assert_eq!(guest_side.json().await, json!({ "t": "paired" }));
    assert_eq!(host_side.json().await, json!({ "t": "paired" }));
    guest_side.send_binary(vec![1, 2, 3]).await;
    assert_eq!(host_side.binary().await, vec![1, 2, 3]);
    let mut v1 = connect(
        &relay.url(&format!("/collab{}", rendezvous(&id(), "guest"))),
        &[V1],
        Some(ORIGIN),
    )
    .await
    .unwrap();
    assert_eq!(
        v1.json().await,
        json!({ "event": "host", "present": false })
    );

    let addr = relay.addr;
    let checks = tokio::task::spawn_blocking(move || {
        let wait = Duration::from_secs(2);
        let under = draft_canvas_relay::cli::healthcheck(addr, "/collab", wait).unwrap();
        let outside = draft_canvas_relay::cli::healthcheck(addr, "", wait).unwrap();
        let port = addr.port().to_string();
        let command = draft_canvas_relay::cli::run(
            [
                "draft-canvas-relay",
                "healthcheck",
                "--port",
                &port,
                "--base-path",
                "/collab",
            ]
            .map(std::ffi::OsString::from),
        );
        (under, outside, command)
    })
    .await
    .unwrap();
    assert_eq!(checks, (true, false, 0));
}
