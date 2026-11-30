//! A relay started in-process on port 0, and WebSocket clients that talk to it over real sockets.
#![allow(dead_code)]

use draft_canvas_relay::config::{AuthMode, Settings};
use draft_canvas_relay::encoding::{base64url, random};
use draft_canvas_relay::token::{self, TokenEntry, TokenSet};
use draft_canvas_relay::{Server, Sink};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::{Bytes, Message};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

pub const ORIGIN: &str = "https://app.draftcanvas.dev";
pub const V1: &str = "draft-canvas.relay.v1";
pub const V2: &str = "draft-canvas.relay.v2";
const WAIT: Duration = Duration::from_secs(5);

pub struct Relay {
    pub server: Option<Server>,
    pub addr: SocketAddr,
    pub logs: Arc<Mutex<Vec<String>>>,
}

impl Relay {
    pub fn url(&self, path: &str) -> String {
        format!("ws://{}{path}", self.addr)
    }

    pub fn server(&self) -> &Server {
        self.server.as_ref().expect("server running")
    }

    pub fn logs(&self) -> String {
        self.logs.lock().unwrap().join("\n")
    }
}

/// Open mode with short timings unless `change` says otherwise.
pub async fn start(change: impl FnOnce(&mut Settings)) -> Relay {
    let mut settings = Settings::for_tests();
    settings.log_level = draft_canvas_relay::config::LogLevel::Debug;
    settings.timings.close_grace = Duration::from_millis(500);
    settings.timings.room_sweep = Duration::from_millis(50);
    settings.timings.token_sweep = Duration::from_millis(100);
    settings.shutdown_grace = Duration::from_secs(3);
    change(&mut settings);
    let logs = Arc::new(Mutex::new(Vec::new()));
    let server = Server::start_with(settings, Sink::Memory(logs.clone()))
        .await
        .expect("relay starts");
    let addr = server.local_addr();
    Relay {
        server: Some(server),
        addr,
        logs,
    }
}

/// A token relay holding one token, valid for a long time; returns the token too.
pub async fn start_token(change: impl FnOnce(&mut Settings)) -> (Relay, String) {
    let token = token::generate("team");
    let entry = TokenEntry {
        id: "team".into(),
        sha256: token::hash(&token),
        expires: None,
    };
    let relay = start(|s| {
        s.auth_mode = AuthMode::Token;
        s.tokens = TokenSet::new(vec![entry]);
        change(s);
    })
    .await;
    (relay, token)
}

/// 128 random bits as base64url: a room or channel id.
pub fn id() -> String {
    base64url(&random::<16>())
}

/// 256 random bits as base64url: an owner secret or a ticket.
pub fn secret() -> String {
    base64url(&random::<32>())
}

pub fn ticket_hash(ticket: &str) -> String {
    draft_canvas_relay::conn::ticket_hash(ticket)
}

pub type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

pub struct Client {
    pub ws: Ws,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Closed {
    pub code: u16,
    pub reason: String,
}

pub fn closed(code: u16, reason: &str) -> Closed {
    Closed {
        code,
        reason: reason.into(),
    }
}

/// Opens a WebSocket offering `protocols`, with `origin` if given. Returns the HTTP status on a
/// refused upgrade.
pub async fn connect(url: &str, protocols: &[&str], origin: Option<&str>) -> Result<Client, u16> {
    let mut request = url.into_client_request().unwrap();
    if !protocols.is_empty() {
        request.headers_mut().insert(
            "sec-websocket-protocol",
            HeaderValue::from_str(&protocols.join(", ")).unwrap(),
        );
    }
    if let Some(origin) = origin {
        request
            .headers_mut()
            .insert("origin", HeaderValue::from_str(origin).unwrap());
    }
    let config = WebSocketConfig::default()
        .max_message_size(Some(1 << 24))
        .max_frame_size(Some(1 << 24));
    match tokio::time::timeout(
        WAIT,
        tokio_tungstenite::connect_async_with_config(request, Some(config), false),
    )
    .await
    {
        Ok(Ok((ws, _))) => Ok(Client { ws }),
        Ok(Err(tokio_tungstenite::tungstenite::Error::Http(response))) => {
            Err(response.status().as_u16())
        }
        Ok(Err(other)) => panic!("connect failed: {other}"),
        Err(_) => panic!("connect timed out"),
    }
}

impl Client {
    /// The next data frame, failing on a close.
    pub async fn next(&mut self) -> Message {
        loop {
            let message = tokio::time::timeout(WAIT, self.ws.next())
                .await
                .expect("a frame in time")
                .expect("socket open")
                .expect("a frame");
            match message {
                Message::Ping(_) | Message::Pong(_) => continue,
                other => return other,
            }
        }
    }

    pub async fn json(&mut self) -> Value {
        match self.next().await {
            Message::Text(text) => serde_json::from_str(&text).expect("JSON"),
            other => panic!("expected text, got {other:?}"),
        }
    }

    pub async fn binary(&mut self) -> Vec<u8> {
        match self.next().await {
            Message::Binary(data) => data.to_vec(),
            other => panic!("expected binary, got {other:?}"),
        }
    }

    pub async fn send_json(&mut self, value: Value) {
        self.ws
            .send(Message::text(value.to_string()))
            .await
            .expect("send");
    }

    pub async fn send_text(&mut self, text: &str) {
        self.ws.send(Message::text(text)).await.expect("send");
    }

    pub async fn send_binary(&mut self, data: Vec<u8>) {
        self.ws
            .send(Message::Binary(Bytes::from(data)))
            .await
            .expect("send");
    }

    /// Reads until the relay's close, skipping data; the close's code and reason.
    pub async fn closed(&mut self) -> Closed {
        self.closed_within(WAIT).await
    }

    pub async fn closed_within(&mut self, wait: Duration) -> Closed {
        let deadline = tokio::time::Instant::now() + wait;
        loop {
            let next = tokio::time::timeout_at(deadline, self.ws.next())
                .await
                .expect("a close in time");
            match next {
                Some(Ok(Message::Close(frame))) => {
                    // Reading on sends the client's reply and sees the relay end the stream.
                    let _ = tokio::time::timeout(Duration::from_secs(1), async {
                        while self.ws.next().await.is_some() {}
                    })
                    .await;
                    return match frame {
                        Some(frame) => Closed {
                            code: u16::from(frame.code),
                            reason: frame.reason.to_string(),
                        },
                        None => closed(1005, ""),
                    };
                }
                Some(Ok(_)) => continue,
                Some(Err(_)) | None => return closed(1006, ""),
            }
        }
    }

    /// Whether nothing arrives (and no close) within `wait`.
    pub async fn quiet(&mut self, wait: Duration) -> bool {
        let deadline = tokio::time::Instant::now() + wait;
        loop {
            match tokio::time::timeout_at(deadline, self.ws.next()).await {
                Err(_) => return true,
                Ok(Some(Ok(Message::Ping(_) | Message::Pong(_)))) => continue,
                Ok(_) => return false,
            }
        }
    }

    /// The next frame's close code, or `None` for any other frame (1006 if the stream ended).
    pub async fn ws_next(&mut self) -> Option<u16> {
        match self.ws.next().await {
            Some(Ok(Message::Close(frame))) => Some(frame.map_or(1005, |f| u16::from(f.code))),
            Some(Ok(_)) => None,
            _ => Some(1006),
        }
    }

    pub async fn close(&mut self) {
        let _ = self.ws.close(None).await;
    }

    pub async fn close_with(&mut self, code: u16) {
        let frame = tokio_tungstenite::tungstenite::protocol::CloseFrame {
            code: CloseCode::from(code),
            reason: "".into(),
        };
        let _ = self.ws.close(Some(frame)).await;
    }
}

/// A v2 socket past `hello` (returned) and an `auth` frame with `fields`.
pub async fn v2(relay: &Relay, path: &str, fields: Value) -> (Client, Value) {
    let mut client = connect(&relay.url(path), &[V2], Some(ORIGIN))
        .await
        .expect("upgrade");
    let hello = client.json().await;
    assert_eq!(hello["t"], "hello");
    let mut auth = json!({ "t": "auth" });
    if let (Value::Object(auth), Value::Object(fields)) = (&mut auth, fields) {
        auth.extend(fields);
    }
    client.send_json(auth).await;
    (client, hello)
}

pub fn rendezvous(room: &str, role: &str) -> String {
    format!("/r/{room}?role={role}")
}

pub fn channel(room: &str, channel: &str, role: &str) -> String {
    format!("/r/{room}/c/{channel}?role={role}")
}

/// A v2 rendezvous host of `room` with `owner` as its secret, past its `ready`.
pub async fn host(relay: &Relay, room: &str, owner: &str, token: Option<&str>) -> Client {
    let mut fields = json!({ "host": owner });
    if let Some(token) = token {
        fields["token"] = json!(token);
    }
    let (mut client, _) = v2(relay, &rendezvous(room, "host"), fields).await;
    assert_eq!(client.json().await, json!({ "event": "ready" }));
    client
}

/// A paired carry channel: the host side (owner of `room`) and the guest side.
pub async fn pair(relay: &Relay, room: &str, owner: &str, token: Option<&str>) -> (Client, Client) {
    let chan = id();
    let ticket = secret();
    let mut fields = json!({ "host": owner, "ticketHash": ticket_hash(&ticket) });
    if let Some(token) = token {
        fields["token"] = json!(token);
    }
    let (mut host_side, _) = v2(relay, &channel(room, &chan, "host"), fields).await;
    assert_eq!(host_side.json().await, json!({ "t": "waiting" }));
    let mut fields = json!({ "ticket": ticket });
    if let Some(token) = token {
        fields["token"] = json!(token);
    }
    let (mut guest_side, _) = v2(relay, &channel(room, &chan, "guest"), fields).await;
    assert_eq!(guest_side.json().await, json!({ "t": "paired" }));
    assert_eq!(host_side.json().await, json!({ "t": "paired" }));
    (host_side, guest_side)
}

/// Raw bytes to the relay, and everything it sends back until it closes (or `wait` passes).
pub async fn raw(addr: SocketAddr, bytes: &[u8], wait: Duration) -> Vec<u8> {
    let mut stream = TcpStream::connect(addr).await.unwrap();
    let _ = stream.write_all(bytes).await;
    let mut out = Vec::new();
    let _ = tokio::time::timeout(wait, stream.read_to_end(&mut out)).await;
    out
}

/// A plain HTTP GET: status and body.
pub async fn get(addr: SocketAddr, path: &str) -> (u16, String) {
    let request = format!("GET {path} HTTP/1.1\r\nHost: relay\r\nConnection: close\r\n\r\n");
    let bytes = raw(addr, request.as_bytes(), WAIT).await;
    let text = String::from_utf8_lossy(&bytes).to_string();
    let status = text.get(9..12).and_then(|s| s.parse().ok()).unwrap_or(0);
    let body = text
        .split_once("\r\n\r\n")
        .map(|(_, b)| b.to_owned())
        .unwrap_or_default();
    (status, body)
}

/// The upgrade request a v2 client would send, by hand.
pub fn upgrade_request(path: &str, protocol: &str) -> String {
    format!(
        "GET {path} HTTP/1.1\r\nHost: relay\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\
         Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
         Sec-WebSocket-Protocol: {protocol}\r\nOrigin: {ORIGIN}\r\n\r\n"
    )
}

/// A masked client frame.
pub fn masked(first: u8, payload: &[u8]) -> Vec<u8> {
    let mask = [9u8, 8, 7, 6];
    let mut out = vec![first];
    let len = payload.len();
    if len < 126 {
        out.push(0x80 | len as u8);
    } else if len < 65_536 {
        out.push(0x80 | 126);
        out.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        out.push(0x80 | 127);
        out.extend_from_slice(&(len as u64).to_be_bytes());
    }
    out.extend_from_slice(&mask);
    out.extend(payload.iter().enumerate().map(|(i, b)| b ^ mask[i & 3]));
    out
}

/// The close code in the relay's bytes after a handshake, if it sent one.
pub fn close_code_in(bytes: &[u8]) -> Option<u16> {
    let start = bytes.windows(4).position(|w| w == b"\r\n\r\n")? + 4;
    let mut at = start;
    while at + 2 <= bytes.len() {
        let opcode = bytes[at] & 0x0f;
        let (len, header) = match bytes[at + 1] & 0x7f {
            126 => (
                usize::from(u16::from_be_bytes([bytes[at + 2], bytes[at + 3]])),
                4,
            ),
            127 => return None,
            n => (usize::from(n), 2),
        };
        if opcode == 0x8 && len >= 2 {
            return Some(u16::from_be_bytes([
                bytes[at + header],
                bytes[at + header + 1],
            ]));
        }
        at += header + len;
    }
    None
}
