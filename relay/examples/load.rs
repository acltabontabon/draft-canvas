//! Load generator for the relay: rooms × collaborators, each with a carry channel sending binary
//! frames both ways at a set rate and size, optionally slow consumers and a reconnect storm.
//! Reports throughput, latency percentiles and the close codes seen.
//!
//!   cargo run --release --example load -- --rooms 20 --participants 4 --rate 20 --size 4096 --duration 10
//!   cargo run --release --example load -- --url ws://127.0.0.1:8080 --token dcr_… --slow 2 --storm 50
//!
//! Without `--url` it starts a relay in this process (open mode, limits raised to fit the load).

use clap::Parser;
use draft_canvas_relay::config::Settings;
use draft_canvas_relay::conn::ticket_hash;
use draft_canvas_relay::encoding::{base64url, random};
use draft_canvas_relay::{Server, Sink};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::{Bytes, Message};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

#[derive(Parser, Debug, Clone)]
struct Args {
    /// The relay's endpoint; omit to start one in this process.
    #[arg(long)]
    url: Option<String>,
    /// Access token, for a relay in token mode.
    #[arg(long)]
    token: Option<String>,
    #[arg(long, default_value_t = 10)]
    rooms: usize,
    /// Collaborators per room: one carry channel each.
    #[arg(long, default_value_t = 3)]
    participants: usize,
    /// Frames per second each side of each channel sends.
    #[arg(long, default_value_t = 20.0)]
    rate: f64,
    /// Bytes per frame (16 to 65536).
    #[arg(long, default_value_t = 2048)]
    size: usize,
    /// Seconds of traffic.
    #[arg(long, default_value_t = 5)]
    duration: u64,
    /// Extra channels whose guest never reads while its host sends flat out.
    #[arg(long, default_value_t = 0)]
    slow: usize,
    /// Probe connections opened and closed per second throughout.
    #[arg(long, default_value_t = 0)]
    storm: usize,
}

#[derive(Default)]
struct Stats {
    sent: AtomicU64,
    received: AtomicU64,
    bytes: AtomicU64,
    latencies: Mutex<Vec<u64>>,
    closes: Mutex<BTreeMap<u16, u64>>,
    storm_ok: AtomicU64,
    storm_refused: AtomicU64,
}

impl Stats {
    fn closed(&self, code: u16) {
        if let Ok(mut closes) = self.closes.lock() {
            *closes.entry(code).or_insert(0) += 1;
        }
    }
}

fn id() -> String {
    base64url(&random::<16>())
}

fn secret() -> String {
    base64url(&random::<32>())
}

async fn open(base: &str, path: &str) -> Result<Ws, String> {
    let mut request = format!("{base}{path}")
        .into_client_request()
        .map_err(|e| e.to_string())?;
    let headers = request.headers_mut();
    headers.insert(
        "sec-websocket-protocol",
        HeaderValue::from_static("draft-canvas.relay.v2"),
    );
    headers.insert(
        "origin",
        HeaderValue::from_static("https://app.draftcanvas.dev"),
    );
    let (ws, _) = tokio_tungstenite::connect_async(request)
        .await
        .map_err(|e| e.to_string())?;
    Ok(ws)
}

async fn next_json(ws: &mut Ws) -> Result<Value, String> {
    loop {
        match tokio::time::timeout(Duration::from_secs(10), ws.next()).await {
            Ok(Some(Ok(Message::Text(text)))) => {
                return serde_json::from_str(&text).map_err(|e| e.to_string())
            }
            Ok(Some(Ok(Message::Close(frame)))) => {
                return Err(format!(
                    "closed {}",
                    frame.map_or(1005, |f| u16::from(f.code))
                ))
            }
            Ok(Some(Ok(_))) => continue,
            Ok(Some(Err(e))) => return Err(e.to_string()),
            Ok(None) => return Err("ended".into()),
            Err(_) => return Err("timed out".into()),
        }
    }
}

/// A v2 socket past its preamble.
async fn authed(
    base: &str,
    path: &str,
    mut fields: Value,
    token: Option<&str>,
) -> Result<Ws, String> {
    let mut ws = open(base, path).await?;
    let hello = next_json(&mut ws).await?;
    fields["t"] = json!("auth");
    if hello["auth"] == "token" {
        fields["token"] = json!(token.ok_or("the relay wants a token: pass --token")?);
    }
    ws.send(Message::text(fields.to_string()))
        .await
        .map_err(|e| e.to_string())?;
    Ok(ws)
}

async fn channel(
    base: &str,
    room: &str,
    owner: &str,
    token: Option<&str>,
) -> Result<(Ws, Ws), String> {
    let chan = id();
    let ticket = secret();
    let mut host = authed(
        base,
        &format!("/r/{room}/c/{chan}?role=host"),
        json!({ "host": owner, "ticketHash": ticket_hash(&ticket) }),
        token,
    )
    .await?;
    if next_json(&mut host).await?["t"] != "waiting" {
        return Err("no waiting".into());
    }
    let mut guest = authed(
        base,
        &format!("/r/{room}/c/{chan}?role=guest"),
        json!({ "ticket": ticket }),
        token,
    )
    .await?;
    next_json(&mut guest).await?;
    next_json(&mut host).await?;
    Ok((host, guest))
}

/// Sends timestamped frames at `rate` until `stop`, and records the other side's frames' latency.
fn drive(
    ws: Ws,
    args: &Args,
    epoch: Instant,
    stats: Arc<Stats>,
    stop: Arc<AtomicBool>,
) -> tokio::task::JoinHandle<()> {
    let (mut sink, mut stream) = ws.split();
    let size = args.size.clamp(16, 65_536);
    let period = Duration::from_secs_f64(1.0 / args.rate.max(0.001));
    let reader_stats = stats.clone();
    let reader = tokio::spawn(async move {
        while let Some(message) = stream.next().await {
            match message {
                Ok(Message::Binary(data)) if data.len() >= 8 => {
                    let mut stamp = [0u8; 8];
                    stamp.copy_from_slice(&data[..8]);
                    let sent_at = u64::from_be_bytes(stamp);
                    let now = u64::try_from(epoch.elapsed().as_micros()).unwrap_or(u64::MAX);
                    reader_stats.received.fetch_add(1, Ordering::Relaxed);
                    reader_stats
                        .bytes
                        .fetch_add(data.len() as u64, Ordering::Relaxed);
                    if let Ok(mut latencies) = reader_stats.latencies.lock() {
                        latencies.push(now.saturating_sub(sent_at));
                    }
                }
                Ok(Message::Close(frame)) => {
                    reader_stats.closed(frame.map_or(1005, |f| u16::from(f.code)));
                    break;
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
    });
    tokio::spawn(async move {
        let mut ticks = tokio::time::interval(period);
        let mut frame = vec![0u8; size];
        while !stop.load(Ordering::Relaxed) {
            ticks.tick().await;
            let now = u64::try_from(epoch.elapsed().as_micros()).unwrap_or(u64::MAX);
            frame[..8].copy_from_slice(&now.to_be_bytes());
            if sink
                .send(Message::Binary(Bytes::copy_from_slice(&frame)))
                .await
                .is_err()
            {
                break;
            }
            stats.sent.fetch_add(1, Ordering::Relaxed);
        }
        let _ = sink.close().await;
        let _ = tokio::time::timeout(Duration::from_secs(2), reader).await;
    })
}

fn percentile(sorted: &[u64], p: f64) -> u64 {
    if sorted.is_empty() {
        return 0;
    }
    let rank = ((p / 100.0) * (sorted.len() - 1) as f64).round() as usize;
    sorted[rank.min(sorted.len() - 1)]
}

#[tokio::main]
async fn main() {
    let args = Args::parse();
    let mut local = None;
    let base = match &args.url {
        Some(url) => url.trim_end_matches('/').to_owned(),
        None => {
            let mut settings = Settings::for_tests();
            let channels = args.rooms * args.participants + args.slow + 16;
            settings.limits.max_connections = channels * 2 + args.rooms + args.storm * 4 + 64;
            settings.limits.max_pending_auth = settings.limits.max_connections;
            settings.limits.max_rooms = args.rooms + 8;
            settings.limits.max_channels = channels;
            settings.limits.channels_per_room = (args.participants + args.slow).clamp(1, channels);
            settings.limits.connects_per_minute = 100_000;
            // So a short run shows stalled receivers being closed (the protocol's 30 s otherwise).
            settings.timings.stuck = Duration::from_secs(2);
            let server = match Server::start_with(settings, Sink::Memory(Arc::default())).await {
                Ok(server) => server,
                Err(error) => {
                    eprintln!("load: can't start a relay: {error}");
                    std::process::exit(1);
                }
            };
            let url = format!("ws://{}", server.local_addr());
            local = Some(server);
            url
        }
    };
    let token = args.token.clone();
    let stats = Arc::new(Stats::default());
    let stop = Arc::new(AtomicBool::new(false));
    let epoch = Instant::now();

    let mut owners = Vec::new();
    let mut drivers = Vec::new();
    let mut held = Vec::new();
    let mut slow_drivers = Vec::new();
    let slow_stats = Arc::new(Stats::default());
    for _ in 0..args.rooms {
        let room = id();
        let owner = secret();
        let rendezvous = match authed(
            &base,
            &format!("/r/{room}?role=host"),
            json!({ "host": owner }),
            token.as_deref(),
        )
        .await
        {
            Ok(mut ws) => match next_json(&mut ws).await {
                Ok(_) => ws,
                Err(error) => {
                    eprintln!("load: room refused: {error}");
                    continue;
                }
            },
            Err(error) => {
                eprintln!("load: room refused: {error}");
                continue;
            }
        };
        owners.push(rendezvous);
        for _ in 0..args.participants {
            match channel(&base, &room, &owner, token.as_deref()).await {
                Ok((host, guest)) => {
                    drivers.push(drive(host, &args, epoch, stats.clone(), stop.clone()));
                    drivers.push(drive(guest, &args, epoch, stats.clone(), stop.clone()));
                }
                Err(error) => eprintln!("load: channel refused: {error}"),
            }
        }
        if args.slow > 0 && owners.len() == 1 {
            for _ in 0..args.slow {
                if let Ok((host, guest)) = channel(&base, &room, &owner, token.as_deref()).await {
                    // The guest is held and never read; its host sends 64 KiB frames flat out.
                    held.push(guest);
                    let mut fast = args.clone();
                    fast.rate = 10_000.0;
                    fast.size = 65_536;
                    slow_drivers.push(drive(host, &fast, epoch, slow_stats.clone(), stop.clone()));
                }
            }
        }
    }
    let channels = drivers.len() / 2;
    println!(
        "load: {} rooms, {channels} channels, {} B frames at {}/s per side, {} s",
        owners.len(),
        args.size,
        args.rate,
        args.duration
    );

    let storm = if args.storm > 0 {
        let base = base.clone();
        let stats = stats.clone();
        let stop = stop.clone();
        let rate = args.storm;
        let token = token.clone();
        Some(tokio::spawn(async move {
            let mut ticks = tokio::time::interval(Duration::from_secs_f64(1.0 / rate as f64));
            while !stop.load(Ordering::Relaxed) {
                ticks.tick().await;
                let base = base.clone();
                let stats = stats.clone();
                let token = token.clone();
                tokio::spawn(async move {
                    match authed(&base, "/probe", json!({}), token.as_deref()).await {
                        Ok(mut ws) => match next_json(&mut ws).await {
                            Ok(_) => stats.storm_ok.fetch_add(1, Ordering::Relaxed),
                            Err(_) => stats.storm_refused.fetch_add(1, Ordering::Relaxed),
                        },
                        Err(_) => stats.storm_refused.fetch_add(1, Ordering::Relaxed),
                    };
                });
            }
        }))
    } else {
        None
    };

    let started = Instant::now();
    tokio::time::sleep(Duration::from_secs(args.duration)).await;
    let elapsed = started.elapsed().as_secs_f64();
    let received = stats.received.load(Ordering::Relaxed);
    let bytes = stats.bytes.load(Ordering::Relaxed);
    stop.store(true, Ordering::Relaxed);
    for driver in drivers {
        let _ = tokio::time::timeout(Duration::from_secs(5), driver).await;
    }
    if let Some(storm) = storm {
        storm.abort();
    }
    for driver in slow_drivers {
        let _ = tokio::time::timeout(Duration::from_secs(5), driver).await;
    }
    drop(held);

    let mut latencies = stats
        .latencies
        .lock()
        .map(|l| l.clone())
        .unwrap_or_default();
    latencies.sort_unstable();
    let ms = |us: u64| us as f64 / 1000.0;
    println!("sent      {} frames", stats.sent.load(Ordering::Relaxed));
    println!(
        "received  {received} frames in {elapsed:.1} s: {:.0} frames/s, {:.2} MiB/s",
        received as f64 / elapsed,
        bytes as f64 / elapsed / 1_048_576.0
    );
    println!(
        "latency   p50 {:.2} ms  p90 {:.2} ms  p99 {:.2} ms  max {:.2} ms",
        ms(percentile(&latencies, 50.0)),
        ms(percentile(&latencies, 90.0)),
        ms(percentile(&latencies, 99.0)),
        ms(latencies.last().copied().unwrap_or(0))
    );
    if args.storm > 0 {
        println!(
            "storm     {} probes completed, {} refused",
            stats.storm_ok.load(Ordering::Relaxed),
            stats.storm_refused.load(Ordering::Relaxed)
        );
    }
    let closes = stats.closes.lock().map(|c| c.clone()).unwrap_or_default();
    if !closes.is_empty() {
        println!("closes    {closes:?}");
    }
    if args.slow > 0 {
        let slow = slow_stats
            .closes
            .lock()
            .map(|c| c.clone())
            .unwrap_or_default();
        println!(
            "slow      {} frames accepted from senders to stalled guests; their closes {slow:?}",
            slow_stats.sent.load(Ordering::Relaxed)
        );
    }
    if let Some(server) = local {
        println!(
            "relay metrics:\n{}",
            server
                .metrics()
                .lines()
                .filter(|l| !l.starts_with('#'))
                .collect::<Vec<_>>()
                .join("\n")
        );
        server.shutdown().await;
    }
}
