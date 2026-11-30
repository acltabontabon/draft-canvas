//! The HTTP side: the three plain endpoints, and the checks an upgrade passes before it is accepted.
//! Version 2 refuses after the upgrade, with close codes a browser can read; version 1 refuses
//! before it, with the statuses `relay-room.js` gives.

use crate::clock;
use crate::config::{AuthMode, Origins};
use crate::conn::{self, Route, Upgrade, PROTOCOL_V1, PROTOCOL_V2, V1};
use crate::encoding::is_base64url;
use crate::net::{client_ip, client_key_of};
use crate::relay::Shared;
use crate::room::Role;
use crate::ws;
use hyper::body::Incoming;
use hyper::header::{HeaderMap, HeaderValue};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::convert::Infallible;
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::net::TcpStream;
use tokio::sync::OwnedSemaphorePermit;

/// Request head bytes hyper will buffer; hyper's own floor.
const MAX_HEAD_BYTES: usize = 16 * 1024;

fn text(status: StatusCode, body: &str) -> Response<String> {
    let mut response = Response::new(body.to_owned());
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(
        "content-type",
        HeaderValue::from_static("text/plain; charset=utf-8"),
    );
    headers.insert("cache-control", HeaderValue::from_static("no-store"));
    headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    response
}

fn with(
    mut response: Response<String>,
    name: &'static str,
    value: &'static str,
) -> Response<String> {
    response
        .headers_mut()
        .insert(name, HeaderValue::from_static(value));
    response
}

/// Every value of a header, joined as one list.
fn joined(headers: &HeaderMap, name: &str) -> Option<String> {
    let values: Vec<&str> = headers
        .get_all(name)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .collect();
    (!values.is_empty()).then(|| values.join(","))
}

fn has_token(headers: &HeaderMap, name: &str, token: &str) -> bool {
    joined(headers, name).is_some_and(|value| {
        value
            .split(',')
            .any(|item| item.trim().eq_ignore_ascii_case(token))
    })
}

/// The first `role` in a query, as `URLSearchParams.get` reads it.
fn role_of(query: Option<&str>) -> Option<&str> {
    query?.split('&').find_map(|pair| {
        pair.strip_prefix("role=")
            .or((pair == "role").then_some(""))
    })
}

/// A path the relay serves, but malformed: an id of the wrong shape, or a missing or unknown role.
#[derive(Debug, PartialEq, Eq)]
pub struct BadPath;

fn parse_role(role: Option<&str>) -> Result<Option<Role>, BadPath> {
    match role {
        None => Ok(None),
        Some("host") => Ok(Some(Role::Host)),
        Some("guest") => Ok(Some(Role::Guest)),
        Some(_) => Err(BadPath),
    }
}

/// The path with the base path taken off, or `None` for a path outside it. `/collab/ready` is
/// `/ready` under `/collab`; `/collabx/ready` and `/collab` itself are outside it.
pub fn under_base<'a>(path: &'a str, base: &str) -> Option<&'a str> {
    if base.is_empty() {
        return Some(path);
    }
    path.strip_prefix(base).filter(|rest| rest.starts_with('/'))
}

/// The WebSocket a path names, `Ok(None)` for a path that isn't one, or `Err` for a malformed one.
pub fn route_of(path: &str, query: Option<&str>) -> Result<Option<Route>, BadPath> {
    let role = parse_role(role_of(query))?;
    if path == "/probe" {
        return Ok(Some(Route::Probe { role }));
    }
    let Some(rest) = path.strip_prefix("/r/") else {
        return Ok(None);
    };
    let parts: Vec<&str> = rest.split('/').collect();
    let id = |text: &str| is_base64url(text, 22);
    let route = match parts.as_slice() {
        [room] if id(room) => role.map(|role| Route::Rendezvous {
            room: (*room).to_owned(),
            role,
        }),
        [room, "c", channel] if id(room) && id(channel) => role.map(|role| Route::Carry {
            room: (*room).to_owned(),
            channel: (*channel).to_owned(),
            role,
        }),
        _ => None,
    };
    route.map(Some).ok_or(BadPath)
}

pub async fn serve_tcp(
    shared: Arc<Shared>,
    stream: TcpStream,
    peer: SocketAddr,
    permit: OwnedSemaphorePermit,
) {
    let _ = stream.set_nodelay(true);
    let permit = Arc::new(permit);
    let timings = shared.settings.timings.clone();
    let service = service_fn(move |request| {
        let response = handle(shared.clone(), peer, permit.clone(), request);
        async move { Ok::<_, Infallible>(response) }
    });
    let mut builder = http1::Builder::new();
    builder
        .timer(TokioTimer::new())
        .header_read_timeout(timings.http_header)
        .keep_alive(false)
        .max_buf_size(MAX_HEAD_BYTES);
    let connection = builder
        .serve_connection(TokioIo::new(stream), service)
        .with_upgrades();
    // An upgrade finishes this future (the socket's own task carries on), so only plain HTTP is cut.
    let _ = tokio::time::timeout(timings.http_lifetime, connection).await;
}

fn handle(
    shared: Arc<Shared>,
    peer: SocketAddr,
    permit: Arc<OwnedSemaphorePermit>,
    request: Request<Incoming>,
) -> Response<String> {
    // Everything, the health endpoints included, lives under the base path; nothing outside it.
    let Some(path) = under_base(request.uri().path(), &shared.settings.base_path) else {
        return text(StatusCode::NOT_FOUND, "not found");
    };
    let path = path.to_owned();
    let query = request.uri().query().map(str::to_owned);
    let get = request.method() == Method::GET || request.method() == Method::HEAD;
    match path.as_str() {
        "/health" if get => return text(StatusCode::OK, "ok"),
        "/ready" if get => {
            return if shared.is_shutting_down() {
                text(StatusCode::SERVICE_UNAVAILABLE, "shutting down")
            } else {
                text(StatusCode::OK, "ready")
            };
        }
        "/version" if get => {
            let mut body = serde_json::json!({ "protocol": [1, 2] });
            if shared.settings.expose_version {
                body["server"] = serde_json::json!("draft-canvas-relay");
                body["version"] = serde_json::json!(env!("DCR_VERSION"));
            }
            return with(
                text(StatusCode::OK, &body.to_string()),
                "content-type",
                "application/json",
            );
        }
        _ => {}
    }
    let route = match route_of(&path, query.as_deref()) {
        Ok(Some(route)) => route,
        Ok(None) => return text(StatusCode::NOT_FOUND, "not found"),
        Err(BadPath) => {
            shared.metrics.reject("http-400");
            return text(StatusCode::BAD_REQUEST, "bad request");
        }
    };
    let headers = request.headers();
    let upgrade = request.method() == Method::GET
        && has_token(headers, "upgrade", "websocket")
        && has_token(headers, "connection", "upgrade");
    if !upgrade {
        return with(
            text(StatusCode::UPGRADE_REQUIRED, "websocket upgrade required"),
            "upgrade",
            "websocket",
        );
    }
    let key = headers
        .get("sec-websocket-key")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if headers
        .get("sec-websocket-version")
        .and_then(|v| v.to_str().ok())
        != Some("13")
        || !ws::valid_key(key)
    {
        shared.metrics.reject("http-400");
        return with(
            text(StatusCode::BAD_REQUEST, "bad websocket handshake"),
            "sec-websocket-version",
            "13",
        );
    }
    let accept = ws::accept_key(key);
    let origin = headers
        .get("origin")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let forwarded = joined(headers, "x-forwarded-for");
    let client = client_ip(
        peer.ip(),
        forwarded.as_deref(),
        &shared.settings.trusted_proxies,
    );
    let offered: Vec<String> = joined(headers, "sec-websocket-protocol")
        .unwrap_or_default()
        .split(',')
        .map(|item| item.trim().to_owned())
        .filter(|item| !item.is_empty())
        .collect();

    let (protocol, v1) = if offered.len() == 1 && offered[0] == PROTOCOL_V2 {
        (PROTOCOL_V2, None)
    } else {
        match check_v1(&shared, &route, origin.as_deref(), &offered, client) {
            Ok(v1) => (PROTOCOL_V1, Some(v1)),
            Err(response) => return *response,
        }
    };

    let upgrade = Upgrade {
        route,
        origin,
        client,
        v1,
    };
    let on_upgrade = hyper::upgrade::on(request);
    tokio::spawn(async move {
        let _permit = permit;
        if let Ok(upgraded) = on_upgrade.await {
            conn::serve(shared, TokioIo::new(upgraded), upgrade).await;
        }
    });
    let mut response = Response::new(String::new());
    *response.status_mut() = StatusCode::SWITCHING_PROTOCOLS;
    let h = response.headers_mut();
    h.insert("upgrade", HeaderValue::from_static("websocket"));
    h.insert("connection", HeaderValue::from_static("Upgrade"));
    h.insert("sec-websocket-protocol", HeaderValue::from_static(protocol));
    if let Ok(value) = HeaderValue::from_str(&accept) {
        h.insert("sec-websocket-accept", value);
    }
    response
}

/// Version 1's checks before its upgrade, as `checkRequest` and the dev relay make them.
fn check_v1(
    shared: &Shared,
    route: &Route,
    origin: Option<&str>,
    offered: &[String],
    client: std::net::IpAddr,
) -> Result<V1, Box<Response<String>>> {
    let refuse = |status: StatusCode, body: &str, reason: &'static str| {
        shared.metrics.reject(reason);
        Err(Box::new(text(status, body)))
    };
    let Route::Rendezvous { role, .. } = route else {
        return refuse(StatusCode::UNAUTHORIZED, "unauthorized", "http-401");
    };
    if !offered.iter().any(|item| item == PROTOCOL_V1) {
        return refuse(StatusCode::UNAUTHORIZED, "unauthorized", "http-401");
    }
    // Version 1 has nowhere to put an access token.
    if shared.settings.auth_mode == AuthMode::Token {
        return refuse(StatusCode::UNAUTHORIZED, "unauthorized", "http-401");
    }
    let origin_ok = match (origin, &shared.settings.allowed_origins) {
        (None, _) => false,
        (Some(_), Origins::Any) => true,
        (Some(origin), origins) => origins.allows(Some(origin)),
    };
    if !origin_ok {
        return refuse(StatusCode::FORBIDDEN, "forbidden", "http-403");
    }
    let secrets: Vec<&str> = offered
        .iter()
        .filter_map(|item| item.strip_prefix("host."))
        .filter(|secret| is_base64url(secret, 43))
        .collect();
    let host = *role == Role::Host;
    // A host names exactly one secret; a guest names none. Anything else is not a client of ours.
    if offered.len() != if host { 2 } else { 1 } || secrets.len() != usize::from(host) {
        return refuse(StatusCode::UNAUTHORIZED, "unauthorized", "http-401");
    }
    let allowed = shared.state().connection_allowed(
        &client_key_of(client),
        clock::now_unix_ms(),
        shared.limits().connects_per_minute,
    );
    if !allowed {
        shared.metrics.reject("http-429");
        return Err(Box::new(with(
            text(StatusCode::TOO_MANY_REQUESTS, "too many connections"),
            "retry-after",
            "60",
        )));
    }
    Ok(V1 {
        secret: host.then(|| secrets[0].to_owned()),
    })
}

/// The admin listener: `/metrics` and nothing else.
pub async fn serve_admin(shared: Arc<Shared>, stream: TcpStream) {
    let timings = shared.settings.timings.clone();
    let service = service_fn(move |request: Request<Incoming>| {
        let response = if request.uri().path() == "/metrics" && request.method() == Method::GET {
            with(
                text(StatusCode::OK, &shared.metrics.render()),
                "content-type",
                "text/plain; version=0.0.4; charset=utf-8",
            )
        } else {
            text(StatusCode::NOT_FOUND, "not found")
        };
        async move { Ok::<_, Infallible>(response) }
    });
    let mut builder = http1::Builder::new();
    builder
        .timer(TokioTimer::new())
        .header_read_timeout(timings.http_header)
        .keep_alive(false)
        .max_buf_size(MAX_HEAD_BYTES);
    let _ = tokio::time::timeout(
        timings.http_lifetime,
        builder.serve_connection(TokioIo::new(stream), service),
    )
    .await;
}

#[cfg(test)]
mod tests {
    use super::*;

    const ROOM: &str = "AbCdEfGhIjKlMnOpQrStU_";

    #[test]
    fn routes_the_three_websocket_paths() {
        assert_eq!(
            route_of(&format!("/r/{ROOM}"), Some("role=host")),
            Ok(Some(Route::Rendezvous {
                room: ROOM.into(),
                role: Role::Host
            }))
        );
        assert_eq!(
            route_of(
                &format!("/r/{ROOM}/c/{ROOM}"),
                Some("x=1&role=guest&role=host")
            ),
            Ok(Some(Route::Carry {
                room: ROOM.into(),
                channel: ROOM.into(),
                role: Role::Guest
            }))
        );
        assert_eq!(
            route_of("/probe", None),
            Ok(Some(Route::Probe { role: None }))
        );
        assert_eq!(
            route_of("/probe", Some("role=host")),
            Ok(Some(Route::Probe {
                role: Some(Role::Host)
            }))
        );
        assert_eq!(route_of("/", None), Ok(None));
        assert_eq!(route_of("/favicon.ico", None), Ok(None));
    }

    #[test]
    fn serves_only_under_the_base_path() {
        assert_eq!(under_base("/ready", ""), Some("/ready"));
        assert_eq!(under_base("/collab/ready", "/collab"), Some("/ready"));
        assert_eq!(under_base("/a/b/r/x", "/a/b"), Some("/r/x"));
        assert_eq!(under_base("/ready", "/collab"), None);
        assert_eq!(under_base("/collab", "/collab"), None);
        assert_eq!(under_base("/collabx/ready", "/collab"), None);
        assert_eq!(under_base("/Collab/ready", "/collab"), None);
    }

    #[test]
    fn refuses_malformed_ids_and_roles() {
        for (path, query) in [
            (format!("/r/{}", &ROOM[1..]), "role=host"),
            (format!("/r/{ROOM}A"), "role=host"),
            (format!("/r/{}==", &ROOM[2..]), "role=host"),
            (format!("/r/{}+", &ROOM[1..]), "role=host"),
            (format!("/r/{ROOM}/x"), "role=host"),
            (format!("/r/{ROOM}"), ""),
            (format!("/r/{ROOM}"), "role=owner"),
            (format!("/r/{ROOM}/c/short"), "role=host"),
            ("/probe".to_owned(), "role=owner"),
        ] {
            assert_eq!(route_of(&path, Some(query)), Err(BadPath), "{path}?{query}");
        }
    }
}
