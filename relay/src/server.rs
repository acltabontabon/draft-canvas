//! A running relay: its listeners, its sweeps, and how it stops.

use crate::clock;
use crate::config::{self, FileConfig, Settings};
use crate::http;
use crate::log::{Logger, Sink};
use crate::relay::Shared;
use crate::token::TokenSet;
use serde_json::json;
use std::io;
use std::net::SocketAddr;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::{watch, Semaphore};
use tokio::task::JoinHandle;

/// Plain HTTP connections (health checks, refused upgrades) beyond the WebSocket limits.
const HTTP_HEADROOM: usize = 64;
const ADMIN_CONNECTIONS: usize = 16;
/// After a failed accept (out of file descriptors, say), a pause instead of a hot loop.
const ACCEPT_BACKOFF: Duration = Duration::from_millis(100);

#[derive(Debug)]
pub struct StartError {
    pub address: SocketAddr,
    pub what: &'static str,
    pub source: io::Error,
}

impl std::fmt::Display for StartError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let address = self.address;
        let port = address.port();
        match self.source.kind() {
            io::ErrorKind::AddrInUse => write!(
                f,
                "port {port} is in use on {}: stop whatever is using it, or choose another {}",
                address.ip(),
                if self.what == "admin" { "admin address" } else { "port with --port" }
            ),
            io::ErrorKind::PermissionDenied => write!(
                f,
                "not allowed to listen on {address}: ports below 1024 need extra privileges; use a higher port \
                 and let the reverse proxy listen on 443"
            ),
            io::ErrorKind::AddrNotAvailable => write!(
                f,
                "{} is not an address of this machine: use 0.0.0.0 (every interface) or one of its own addresses",
                address.ip()
            ),
            _ => write!(f, "can't listen on {address} ({}): {}", self.what, self.source),
        }
    }
}

impl std::error::Error for StartError {}

pub struct Server {
    shared: Arc<Shared>,
    addr: SocketAddr,
    admin: Option<SocketAddr>,
    stop: watch::Sender<bool>,
    tasks: Vec<JoinHandle<()>>,
    file: Mutex<FileConfig>,
}

async fn bind(address: SocketAddr, what: &'static str) -> Result<TcpListener, StartError> {
    TcpListener::bind(address)
        .await
        .map_err(|source| StartError {
            address,
            what,
            source,
        })
}

async fn stopped(stop: &mut watch::Receiver<bool>) {
    let _ = stop.wait_for(|stopped| *stopped).await;
}

impl Server {
    /// Binds the listeners and starts serving, logging to stderr.
    pub async fn start(settings: Settings) -> Result<Server, StartError> {
        Server::start_with(settings, Sink::Stderr).await
    }

    pub async fn start_with(settings: Settings, sink: Sink) -> Result<Server, StartError> {
        let file = match &settings.config_path {
            Some(path) => config::read_file(path).unwrap_or_default(),
            None => FileConfig::default(),
        };
        let address = SocketAddr::new(settings.host, settings.port);
        let listener = bind(address, "relay").await?;
        let admin_listener = match settings.admin {
            Some(admin) => Some(bind(admin, "admin").await?),
            None => None,
        };
        let logger = Logger::new(settings.log_level, settings.log_client_addresses, sink);
        let shared = Arc::new(Shared::new(settings, logger));
        let addr = listener.local_addr().map_err(|source| StartError {
            address,
            what: "relay",
            source,
        })?;
        let admin = admin_listener.as_ref().and_then(|l| l.local_addr().ok());
        let (stop, _) = watch::channel(false);
        let mut tasks = Vec::new();

        let limits = shared.limits();
        let permits = Arc::new(Semaphore::new(
            limits.max_connections + limits.max_pending_auth + HTTP_HEADROOM,
        ));
        tasks.push(tokio::spawn(accept_loop(
            shared.clone(),
            listener,
            permits,
            stop.subscribe(),
        )));
        if let Some(listener) = admin_listener {
            tasks.push(tokio::spawn(admin_loop(
                shared.clone(),
                listener,
                stop.subscribe(),
            )));
        }
        tasks.push(tokio::spawn(sweeps(shared.clone(), stop.subscribe())));

        for warning in &shared.settings.warnings {
            shared.log.warn("config", json!({ "message": warning }));
        }
        shared.log.info(
            "listening",
            json!({
                "address": addr.to_string(),
                "admin": admin.map(|a| a.to_string()),
                "version": env!("DCR_VERSION"),
                "auth": match shared.settings.auth_mode { config::AuthMode::Open => "open", config::AuthMode::Token => "token" },
                "tokens": shared.tokens().entries().len(),
                "base_path": if shared.settings.base_path.is_empty() { None } else { Some(shared.settings.base_path.clone()) },
            }),
        );
        Ok(Server {
            shared,
            addr,
            admin,
            stop,
            tasks,
            file: Mutex::new(file),
        })
    }

    pub fn local_addr(&self) -> SocketAddr {
        self.addr
    }

    pub fn admin_addr(&self) -> Option<SocketAddr> {
        self.admin
    }

    pub fn metrics(&self) -> String {
        self.shared.metrics.render()
    }

    /// Replaces the token list, then closes at once the sockets whose tokens it no longer holds.
    pub fn set_tokens(&self, tokens: TokenSet) {
        self.shared.set_tokens(tokens);
        self.shared.sweep_tokens(clock::now_unix_ms());
    }

    /// Re-reads the configuration file's token list (SIGHUP). Other changes need a restart.
    pub fn reload(&self) {
        let Some(path) = self.shared.settings.config_path.clone() else {
            self.shared.log.warn(
                "reload",
                json!({ "message": "no configuration file to reload" }),
            );
            return;
        };
        let mut before = self.file.lock().unwrap_or_else(|p| p.into_inner());
        match config::reload_tokens(&path, &before) {
            Ok((tokens, other_changes, file)) => {
                let count = tokens.entries().len();
                self.set_tokens(tokens);
                self.shared.log.info("reload", json!({ "tokens": count }));
                if other_changes {
                    self.shared.log.warn(
                        "reload",
                        json!({ "message": "only [[auth.tokens]] is reloaded; restart the relay to apply the other changes" }),
                    );
                }
                *before = file;
            }
            Err(error) => {
                self.shared.log.error(
                    "reload",
                    json!({ "message": format!("kept the previous tokens: {error}") }),
                );
            }
        }
    }

    /// Stops: `/ready` answers 503 at once, every socket is closed with 1012, new sockets are
    /// refused with 1012, and the listeners close once the sockets have gone or the grace has run
    /// out, whichever is first.
    pub async fn shutdown(mut self) {
        let shared = self.shared.clone();
        let tasks = std::mem::take(&mut self.tasks);
        shared.shutting_down.store(true, Ordering::SeqCst);
        let open = shared.sockets.count();
        shared.log.info("shutdown", json!({ "sockets": open }));
        shared.close_all(1012, "restarting");
        let grace = shared.settings.shutdown_grace;
        let _ = tokio::time::timeout(grace, shared.sockets.zero()).await;
        self.stop.send_replace(true);
        for task in tasks {
            let _ = tokio::time::timeout(Duration::from_secs(1), task).await;
        }
        shared
            .log
            .info("stopped", json!({ "left_open": shared.sockets.count() }));
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.send_replace(true);
    }
}

async fn accept_loop(
    shared: Arc<Shared>,
    listener: TcpListener,
    permits: Arc<Semaphore>,
    mut stop: watch::Receiver<bool>,
) {
    loop {
        let accepted = tokio::select! {
            _ = stopped(&mut stop) => return,
            accepted = listener.accept() => accepted,
        };
        let Ok((stream, peer)) = accepted else {
            tokio::time::sleep(ACCEPT_BACKOFF).await;
            continue;
        };
        // One client holds only a few connections before their upgrade, so it can't take every
        // permit below with sockets that never finish a request. A trusted proxy speaks for many
        // clients and is exempt; the limits after the upgrade still count each of them.
        let Some(pending) = PendingHttp::enter(&shared, peer.ip()) else {
            shared.metrics.reject("http-per-client");
            drop(stream);
            continue;
        };
        // Past every limit at once: dropped before a byte is read, so a flood costs no task.
        let Ok(permit) = permits.clone().try_acquire_owned() else {
            shared.metrics.reject("tcp-full");
            drop(stream);
            continue;
        };
        let shared = shared.clone();
        tokio::spawn(async move {
            http::serve_tcp(shared, stream, peer, permit).await;
            // The upgrade finished serve_tcp: the socket now counts against the WebSocket limits.
            drop(pending);
        });
    }
}

/// A connection before its upgrade, counted against its client's `max_http_per_client`.
struct PendingHttp {
    shared: Arc<Shared>,
    key: Option<String>,
}

impl PendingHttp {
    fn enter(shared: &Arc<Shared>, ip: std::net::IpAddr) -> Option<PendingHttp> {
        let trusted = shared
            .settings
            .trusted_proxies
            .iter()
            .any(|cidr| cidr.contains(ip));
        if trusted {
            return Some(PendingHttp {
                shared: shared.clone(),
                key: None,
            });
        }
        let key = crate::net::client_key_of(ip);
        let mut counts = shared
            .http_clients
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let count = counts.entry(key.clone()).or_insert(0);
        if *count >= shared.limits().max_http_per_client {
            return None;
        }
        *count += 1;
        Some(PendingHttp {
            shared: shared.clone(),
            key: Some(key),
        })
    }
}

impl Drop for PendingHttp {
    fn drop(&mut self) {
        let Some(key) = &self.key else { return };
        let mut counts = self
            .shared
            .http_clients
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if let Some(count) = counts.get_mut(key) {
            *count -= 1;
            if *count == 0 {
                counts.remove(key);
            }
        }
    }
}

async fn admin_loop(shared: Arc<Shared>, listener: TcpListener, mut stop: watch::Receiver<bool>) {
    let permits = Arc::new(Semaphore::new(ADMIN_CONNECTIONS));
    loop {
        let accepted = tokio::select! {
            _ = stopped(&mut stop) => return,
            accepted = listener.accept() => accepted,
        };
        let Ok((stream, _)) = accepted else {
            tokio::time::sleep(ACCEPT_BACKOFF).await;
            continue;
        };
        let Ok(permit) = permits.clone().try_acquire_owned() else {
            continue;
        };
        let shared = shared.clone();
        tokio::spawn(async move {
            let _permit = permit;
            http::serve_admin(shared, stream).await;
        });
    }
}

async fn sweeps(shared: Arc<Shared>, mut stop: watch::Receiver<bool>) {
    let timings = shared.settings.timings.clone();
    let mut rooms = tokio::time::interval(timings.room_sweep);
    let mut tokens = tokio::time::interval(timings.token_sweep);
    rooms.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    tokens.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            _ = stopped(&mut stop) => return,
            _ = rooms.tick() => shared.sweep_rooms(),
            _ = tokens.tick() => shared.sweep_tokens(clock::now_unix_ms()),
        }
    }
}
