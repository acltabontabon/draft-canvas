//! Configuration: command-line flags over environment over the TOML file over defaults, checked
//! whole before anything listens. Every field is documented in `relay.example.toml`.

use crate::clock;
use crate::encoding::parse_sha256_hex;
use crate::net::Cidr;
use crate::token::{valid_id, TokenEntry, TokenSet};
use serde::Deserialize;
use std::fmt::Write as _;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Where the app is served from: the web editor, and the desktop app's webview on each platform.
pub const DEFAULT_ORIGINS: [&str; 4] = [
    "https://app.draftcanvas.dev",
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
];
pub const DEFAULT_PORT: u16 = 8080;
/// Largest carried binary frame: a whole encrypted chunk (61,440 bytes of plaintext) fits.
pub const MAX_BINARY_FRAME: usize = 65_536;
/// Largest rendezvous text frame, in UTF-16 code units as version 1 counts it.
pub const MAX_TEXT_FRAME: usize = 17 * 1024;
/// Longest `data` a rendezvous frame may carry.
pub const MAX_DATA: usize = 16_384;
/// Largest frame before `auth` is accepted.
pub const MAX_AUTH_FRAME: usize = 1024;

#[derive(Debug)]
pub struct ConfigError(pub String);

impl std::fmt::Display for ConfigError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&redact(&self.0))
    }
}

/// Takes out anything shaped like an access token: an operator who pastes one into the wrong
/// field must not find it in a log, wherever the message came from.
pub fn redact(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(crate::token::PREFIX) {
        out.push_str(&rest[..at]);
        out.push_str("dcr_…");
        let after = &rest[at + crate::token::PREFIX.len()..];
        let end = after
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'))
            .unwrap_or(after.len());
        rest = &after[end..];
    }
    out.push_str(rest);
    out
}

/// A TOML error as its line, column and message only: the error's own text quotes the offending
/// line of the file, which may be a token pasted in the wrong place. Quoted values in the message
/// (serde's "invalid type: string \"…\"") are left out too.
fn toml_error(text: &str, error: &toml::de::Error) -> ConfigError {
    let mut message = String::new();
    let mut quoted = false;
    for c in error.message().chars() {
        if c == '"' {
            if !quoted {
                message.push_str("\"…\"");
            }
            quoted = !quoted;
        } else if !quoted {
            message.push(c);
        }
    }
    let message = message.trim().trim_end_matches('.').to_owned();
    match error.span() {
        Some(span) => {
            let before = &text[..span.start.min(text.len())];
            let line = before.matches('\n').count() + 1;
            let column = before.len() - before.rfind('\n').map_or(0, |at| at + 1) + 1;
            ConfigError(format!("line {line}, column {column}: {message}"))
        }
        None => ConfigError(message),
    }
}

impl std::error::Error for ConfigError {}

fn error<T>(message: impl Into<String>) -> Result<T, ConfigError> {
    Err(ConfigError(message.into()))
}

// ── The file ─────────────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct FileConfig {
    pub host: Option<String>,
    pub port: Option<u16>,
    pub allowed_origins: Option<Vec<String>>,
    pub trusted_proxies: Option<Vec<String>>,
    pub admin: Option<String>,
    pub shutdown_grace_secs: Option<u64>,
    pub expose_version: Option<bool>,
    pub base_path: Option<String>,
    pub auth: Option<FileAuth>,
    pub limits: Option<FileLimits>,
    pub log: Option<FileLog>,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct FileAuth {
    pub mode: Option<String>,
    pub require: Option<String>,
    pub tokens: Option<Vec<FileToken>>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct FileToken {
    pub id: String,
    pub sha256: String,
    pub expires: Option<Expires>,
}

/// An expiry written as a string or as a TOML date-time.
#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum Expires {
    Text(String),
    Date(toml::value::Datetime),
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct FileLimits {
    pub max_connections: Option<usize>,
    pub max_pending_auth: Option<usize>,
    pub max_rooms: Option<usize>,
    pub max_claims: Option<usize>,
    pub max_lobbies: Option<usize>,
    pub max_lobbies_per_client: Option<usize>,
    pub max_claims_per_client: Option<usize>,
    pub max_channels_per_client: Option<usize>,
    pub channel_idle_secs: Option<u64>,
    pub max_http_per_client: Option<usize>,
    pub max_channels: Option<usize>,
    pub channels_per_room: Option<usize>,
    pub pipe_frames: Option<usize>,
    pub connects_per_minute: Option<usize>,
    pub max_guests: Option<usize>,
    pub max_guests_per_client: Option<usize>,
    pub rate_messages: Option<u32>,
    pub rate_window_secs: Option<u64>,
    pub max_bad_frames: Option<u32>,
    pub idle_secs: Option<u64>,
    pub lifetime_secs: Option<u64>,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct FileLog {
    pub level: Option<String>,
    pub client_addresses: Option<bool>,
}

impl FileConfig {
    /// The file with its token list emptied: what a reload must find unchanged to apply in full.
    fn without_tokens(&self) -> FileConfig {
        let mut copy = self.clone();
        if let Some(auth) = copy.auth.as_mut() {
            auth.tokens = None;
        }
        copy
    }
}

/// A configuration file's text, read whole (unknown keys are an error).
pub fn parse_file(text: &str) -> Result<FileConfig, ConfigError> {
    toml::from_str(text).map_err(|e| toml_error(text, &e))
}

pub fn read_file(path: &Path) -> Result<FileConfig, ConfigError> {
    let text = std::fs::read_to_string(path)
        .map_err(|e| ConfigError(format!("can't read {}: {e}", path.display())))?;
    parse_file(&text).map_err(|e| ConfigError(format!("{}: {e}", path.display())))
}

// ── The effective configuration ──────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AuthMode {
    Open,
    Token,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Require {
    Everyone,
    Hosts,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Origins {
    Any,
    List(Vec<String>),
}

impl Origins {
    /// A request without `Origin` is not from a browser page, and is allowed: the origin check
    /// keeps other sites' pages out, it is not how the relay knows who someone is.
    pub fn allows(&self, origin: Option<&str>) -> bool {
        match (self, origin) {
            (_, None) | (Origins::Any, _) => true,
            (Origins::List(list), Some(origin)) => list.iter().any(|allowed| allowed == origin),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum LogLevel {
    Error,
    Warn,
    Info,
    Debug,
}

impl LogLevel {
    pub fn parse(text: &str) -> Option<LogLevel> {
        match text.trim().to_ascii_lowercase().as_str() {
            "error" => Some(LogLevel::Error),
            "warn" | "warning" => Some(LogLevel::Warn),
            "info" => Some(LogLevel::Info),
            "debug" => Some(LogLevel::Debug),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            LogLevel::Error => "error",
            LogLevel::Warn => "warn",
            LogLevel::Info => "info",
            LogLevel::Debug => "debug",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Limits {
    pub max_connections: usize,
    pub max_pending_auth: usize,
    pub max_rooms: usize,
    pub max_claims: usize,
    /// Rooms no owner has claimed yet: guests waiting. A budget of their own, never `max_rooms`.
    pub max_lobbies: usize,
    pub max_lobbies_per_client: usize,
    pub max_claims_per_client: usize,
    pub max_channels_per_client: usize,
    pub channel_idle_ms: u64,
    /// Plain HTTP connections (before any upgrade) one client may hold at once.
    pub max_http_per_client: usize,
    pub max_channels: usize,
    pub channels_per_room: usize,
    pub pipe_frames: usize,
    pub connects_per_minute: usize,
    pub max_guests: usize,
    pub max_guests_per_client: usize,
    pub rate_messages: u32,
    pub rate_window_ms: u64,
    pub max_bad_frames: u32,
    pub idle_ms: u64,
    pub lifetime_ms: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            max_connections: 1024,
            max_pending_auth: 128,
            max_rooms: 256,
            max_claims: 4096,
            max_lobbies: 64,
            // Per address: an office behind one NAT is one client, so these leave room for a
            // team's sessions while still keeping one address from taking a whole budget.
            max_lobbies_per_client: 8,
            max_claims_per_client: 64,
            max_channels_per_client: 64,
            channel_idle_ms: 10 * 60_000,
            max_http_per_client: 16,
            max_channels: 256,
            channels_per_room: 12,
            pipe_frames: 4,
            connects_per_minute: 120,
            max_guests: 32,
            max_guests_per_client: 4,
            rate_messages: 30,
            rate_window_ms: 10_000,
            max_bad_frames: 20,
            idle_ms: 15 * 60_000,
            lifetime_ms: 12 * 60 * 60_000,
        }
    }
}

/// Protocol timings. Fixed in the binary (the protocol states them); tests shorten them.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Timings {
    /// For the `auth` frame after `hello` (4408 after it).
    pub preamble: Duration,
    /// For a carry channel's guest to arrive (4408 after it).
    pub pair: Duration,
    /// A carry direction that can't move a frame for this long closes both sides (1013).
    pub stuck: Duration,
    pub ping: Duration,
    /// A socket that sends nothing (not even a pong) for this long is closed.
    pub silence: Duration,
    /// How often live sockets' tokens are checked for expiry and removal.
    pub token_sweep: Duration,
    /// How often rooms are checked for idleness and lifetime.
    pub room_sweep: Duration,
    /// How long a closing socket may take to finish the closing handshake.
    pub close_grace: Duration,
    /// For a request's headers to arrive.
    pub http_header: Duration,
    /// The longest a plain HTTP connection lives (WebSockets leave it on upgrade).
    pub http_lifetime: Duration,
    /// Nothing but a test's: holds the pairing thread once the owner may have heard `paired`, as a
    /// busy machine can, so that moment is tried every time. Zero everywhere else; not configurable.
    pub after_paired: Duration,
}

impl Default for Timings {
    fn default() -> Self {
        Timings {
            preamble: Duration::from_secs(5),
            pair: Duration::from_secs(60),
            stuck: Duration::from_secs(30),
            ping: Duration::from_secs(25),
            silence: Duration::from_secs(60),
            token_sweep: Duration::from_secs(60),
            room_sweep: Duration::from_secs(1),
            close_grace: Duration::from_secs(2),
            http_header: Duration::from_secs(10),
            http_lifetime: Duration::from_secs(30),
            after_paired: Duration::ZERO,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Settings {
    pub host: IpAddr,
    pub port: u16,
    pub allowed_origins: Origins,
    pub trusted_proxies: Vec<Cidr>,
    pub admin: Option<SocketAddr>,
    pub shutdown_grace: Duration,
    pub expose_version: bool,
    /// Every route is served under this prefix ("" for none, else `/a/b`).
    pub base_path: String,
    pub auth_mode: AuthMode,
    pub require: Require,
    pub tokens: TokenSet,
    pub limits: Limits,
    pub log_level: LogLevel,
    pub log_client_addresses: bool,
    pub timings: Timings,
    /// The file the configuration was read from, re-read for tokens on reload.
    pub config_path: Option<PathBuf>,
    /// Things worth saying once at startup.
    pub warnings: Vec<String>,
}

impl Settings {
    /// Open mode on loopback with the defaults: what tests start from.
    pub fn for_tests() -> Settings {
        Settings {
            host: IpAddr::V4(Ipv4Addr::LOCALHOST),
            port: 0,
            allowed_origins: Origins::List(
                DEFAULT_ORIGINS.iter().map(|o| (*o).to_owned()).collect(),
            ),
            trusted_proxies: Vec::new(),
            admin: None,
            shutdown_grace: Duration::from_secs(10),
            expose_version: false,
            base_path: String::new(),
            auth_mode: AuthMode::Open,
            require: Require::Everyone,
            tokens: TokenSet::default(),
            limits: Limits::default(),
            log_level: LogLevel::Error,
            log_client_addresses: false,
            timings: Timings::default(),
            config_path: None,
            warnings: Vec::new(),
        }
    }
}

/// The flags `serve` and `check-config` take; `None` means "not given".
#[derive(Clone, Debug, Default)]
pub struct Flags {
    pub host: Option<String>,
    pub port: Option<u16>,
    pub config: Option<PathBuf>,
    pub auth: Option<String>,
    pub allow_origin: Vec<String>,
    pub admin: Option<String>,
    pub base_path: Option<String>,
}

/// The configuration from flags, the environment (through `env`) and the file they name.
pub fn load(flags: &Flags, env: &dyn Fn(&str) -> Option<String>) -> Result<Settings, ConfigError> {
    let path = flags.config.clone().or_else(|| {
        env("DCR_CONFIG")
            .filter(|p| !p.trim().is_empty())
            .map(PathBuf::from)
    });
    let file = match &path {
        Some(path) => read_file(path)?,
        None => FileConfig::default(),
    };
    let mut settings = resolve(flags, env, &file)?;
    settings.config_path = path;
    Ok(settings)
}

fn parse_host(text: &str, what: &str) -> Result<IpAddr, ConfigError> {
    let text = text.trim();
    if text.eq_ignore_ascii_case("localhost") {
        return Ok(IpAddr::V4(Ipv4Addr::LOCALHOST));
    }
    text.trim_start_matches('[')
        .trim_end_matches(']')
        .parse()
        .or_else(|_| {
            error(format!(
                "{what} {text:?} is not an IP address (use 127.0.0.1, 0.0.0.0, ::1 or ::)"
            ))
        })
}

fn parse_admin(text: &str) -> Result<Option<SocketAddr>, ConfigError> {
    let text = text.trim();
    if text.is_empty() {
        return Ok(None);
    }
    let localhost = text
        .strip_prefix("localhost:")
        .map(|port| format!("127.0.0.1:{port}"));
    localhost
        .as_deref()
        .unwrap_or(text)
        .parse()
        .map(Some)
        .or_else(|_| {
            error(format!(
                "admin {text:?} is not an address and port such as \"127.0.0.1:9090\""
            ))
        })
}

/// `scheme://host[:port]`, as a browser sends `Origin`: no path, no trailing slash.
fn valid_origin(origin: &str) -> bool {
    let Some((scheme, rest)) = origin.split_once("://") else {
        return false;
    };
    let scheme_ok = scheme
        .bytes()
        .next()
        .is_some_and(|b| b.is_ascii_lowercase())
        && scheme.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'+' | b'-' | b'.')
        });
    scheme_ok
        && !rest.is_empty()
        && rest
            .bytes()
            .all(|b| b.is_ascii_graphic() && !matches!(b, b'/' | b'?' | b'#' | b'@'))
}

fn parse_origins(list: &[String]) -> Result<Origins, ConfigError> {
    let list: Vec<String> = list
        .iter()
        .map(|o| o.trim().to_owned())
        .filter(|o| !o.is_empty())
        .collect();
    if list.iter().any(|o| o == "*") {
        if list.len() > 1 {
            return error("allowed_origins: \"*\" must be the only entry");
        }
        return Ok(Origins::Any);
    }
    if list.is_empty() {
        return error(
            "allowed_origins is empty: list the app's origins, or \"*\" to allow any page",
        );
    }
    for origin in &list {
        if !valid_origin(origin) {
            return error(format!(
                "allowed_origins: {origin:?} is not an origin such as \"https://app.example.com\" (scheme and host, no path)"
            ));
        }
    }
    Ok(Origins::List(list))
}

/// `""`, or `/segment[/segment…]`: what a reverse proxy forwards the relay's routes under.
pub fn parse_base_path(text: &str) -> Result<String, ConfigError> {
    let text = text.trim();
    if text.is_empty() {
        return Ok(String::new());
    }
    let problem = if !text.starts_with('/') {
        Some("must start with '/'")
    } else if text.ends_with('/') {
        Some("must not end with '/'")
    } else if text.len() > 128 {
        Some("must be at most 128 characters")
    } else if text.contains(['?', '#', '%']) {
        Some("must not contain '?', '#' or '%'")
    } else if !text
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'.' | b'_' | b'~'))
    {
        Some("may hold only letters, digits, '/', '-', '.', '_' and '~'")
    } else if text[1..]
        .split('/')
        .any(|segment| segment.is_empty() || segment == "." || segment == "..")
    {
        Some("must not have empty, '.' or '..' segments")
    } else {
        None
    };
    match problem {
        Some(problem) => error(format!("base_path {text:?} {problem}, such as \"/collab\"")),
        None => Ok(text.to_owned()),
    }
}

fn parse_tokens(file: &FileConfig) -> Result<TokenSet, ConfigError> {
    let mut entries: Vec<TokenEntry> = Vec::new();
    let tokens = file.auth.as_ref().and_then(|a| a.tokens.as_ref());
    for (index, token) in tokens.into_iter().flatten().enumerate() {
        let at = format!("auth.tokens[{index}]");
        if !valid_id(&token.id) {
            return error(format!(
                "{at}: id must be 1 to 32 lowercase letters, digits or '-'"
            ));
        }
        let Some(sha256) = parse_sha256_hex(token.sha256.trim()) else {
            return error(format!(
                "{at} ({}): sha256 must be 64 hex digits (`draft-canvas-relay token hash` prints it)",
                token.id
            ));
        };
        let expires = match &token.expires {
            None => None,
            Some(value) => {
                let text = match value {
                    Expires::Text(text) => text.clone(),
                    Expires::Date(date) => date.to_string(),
                };
                match clock::parse_rfc3339(text.trim()) {
                    Some(at) => Some(at),
                    None => {
                        return error(format!(
                            "{at} ({}): expires {text:?} is not an RFC 3339 time with a zone, such as \"2027-06-30T00:00:00Z\"",
                            token.id
                        ))
                    }
                }
            }
        };
        if entries.iter().any(|e| e.id == token.id) {
            return error(format!("{at}: id {:?} is listed twice", token.id));
        }
        if entries.iter().any(|e| e.sha256 == sha256) {
            return error(format!(
                "{at} ({}): the same token is listed twice",
                token.id
            ));
        }
        entries.push(TokenEntry {
            id: token.id.clone(),
            sha256,
            expires,
        });
    }
    Ok(TokenSet::new(entries))
}

/// The token list of a configuration file, for a reload. Also says whether anything else in the
/// file changed since `before`, which a reload doesn't apply.
pub fn reload_tokens(
    path: &Path,
    before: &FileConfig,
) -> Result<(TokenSet, bool, FileConfig), ConfigError> {
    let file = read_file(path)?;
    let tokens = parse_tokens(&file)?;
    let other_changes = file.without_tokens() != before.without_tokens();
    Ok((tokens, other_changes, file))
}

fn resolve_limits(file: Option<&FileLimits>) -> Result<Limits, ConfigError> {
    let d = Limits::default();
    let empty = FileLimits::default();
    let f = file.unwrap_or(&empty);
    let limits = Limits {
        max_connections: f.max_connections.unwrap_or(d.max_connections),
        max_pending_auth: f.max_pending_auth.unwrap_or(d.max_pending_auth),
        max_rooms: f.max_rooms.unwrap_or(d.max_rooms),
        max_claims: f.max_claims.unwrap_or(d.max_claims),
        max_lobbies: f.max_lobbies.unwrap_or(d.max_lobbies),
        max_lobbies_per_client: f.max_lobbies_per_client.unwrap_or(d.max_lobbies_per_client),
        max_claims_per_client: f.max_claims_per_client.unwrap_or(d.max_claims_per_client),
        max_channels_per_client: f
            .max_channels_per_client
            .unwrap_or(d.max_channels_per_client),
        channel_idle_ms: f
            .channel_idle_secs
            .map_or(d.channel_idle_ms, |s| s.saturating_mul(1000)),
        max_http_per_client: f.max_http_per_client.unwrap_or(d.max_http_per_client),
        max_channels: f.max_channels.unwrap_or(d.max_channels),
        channels_per_room: f.channels_per_room.unwrap_or(d.channels_per_room),
        pipe_frames: f.pipe_frames.unwrap_or(d.pipe_frames),
        connects_per_minute: f.connects_per_minute.unwrap_or(d.connects_per_minute),
        max_guests: f.max_guests.unwrap_or(d.max_guests),
        max_guests_per_client: f.max_guests_per_client.unwrap_or(d.max_guests_per_client),
        rate_messages: f.rate_messages.unwrap_or(d.rate_messages),
        rate_window_ms: f
            .rate_window_secs
            .map_or(d.rate_window_ms, |s| s.saturating_mul(1000)),
        max_bad_frames: f.max_bad_frames.unwrap_or(d.max_bad_frames),
        idle_ms: f.idle_secs.map_or(d.idle_ms, |s| s.saturating_mul(1000)),
        lifetime_ms: f
            .lifetime_secs
            .map_or(d.lifetime_ms, |s| s.saturating_mul(1000)),
    };
    let ranges: [(&str, u64, u64, u64); 21] = [
        ("max_lobbies", limits.max_lobbies as u64, 0, 1_000_000),
        (
            "max_lobbies_per_client",
            limits.max_lobbies_per_client as u64,
            1,
            1024,
        ),
        (
            "max_claims_per_client",
            limits.max_claims_per_client as u64,
            1,
            1_000_000,
        ),
        (
            "max_channels_per_client",
            limits.max_channels_per_client as u64,
            1,
            1_000_000,
        ),
        (
            "channel_idle_secs",
            limits.channel_idle_ms / 1000,
            10,
            86_400,
        ),
        (
            "max_http_per_client",
            limits.max_http_per_client as u64,
            1,
            1_000_000,
        ),
        (
            "max_connections",
            limits.max_connections as u64,
            1,
            1_000_000,
        ),
        (
            "max_pending_auth",
            limits.max_pending_auth as u64,
            1,
            1_000_000,
        ),
        ("max_rooms", limits.max_rooms as u64, 1, 1_000_000),
        ("max_claims", limits.max_claims as u64, 1, 10_000_000),
        ("max_channels", limits.max_channels as u64, 0, 1_000_000),
        (
            "channels_per_room",
            limits.channels_per_room as u64,
            0,
            1024,
        ),
        ("pipe_frames", limits.pipe_frames as u64, 1, 256),
        (
            "connects_per_minute",
            limits.connects_per_minute as u64,
            1,
            100_000,
        ),
        ("max_guests", limits.max_guests as u64, 1, 1024),
        (
            "max_guests_per_client",
            limits.max_guests_per_client as u64,
            1,
            1024,
        ),
        ("rate_messages", u64::from(limits.rate_messages), 1, 100_000),
        ("rate_window_secs", limits.rate_window_ms / 1000, 1, 3600),
        (
            "max_bad_frames",
            u64::from(limits.max_bad_frames),
            0,
            100_000,
        ),
        ("idle_secs", limits.idle_ms / 1000, 1, 7 * 86_400),
        ("lifetime_secs", limits.lifetime_ms / 1000, 1, 7 * 86_400),
    ];
    for (name, value, low, high) in ranges {
        if value < low || value > high {
            return error(format!(
                "limits.{name} = {value} is outside {low} to {high}"
            ));
        }
    }
    if limits.max_pending_auth > limits.max_connections {
        return error("limits.max_pending_auth can't be more than limits.max_connections");
    }
    if limits.channels_per_room > limits.max_channels {
        return error("limits.channels_per_room can't be more than limits.max_channels");
    }
    if limits.max_guests_per_client > limits.max_guests {
        return error("limits.max_guests_per_client can't be more than limits.max_guests");
    }
    if limits.idle_ms > limits.lifetime_ms {
        return error("limits.idle_secs can't be more than limits.lifetime_secs");
    }
    Ok(limits)
}

/// Flags over environment over file over defaults, then every rule checked.
pub fn resolve(
    flags: &Flags,
    env: &dyn Fn(&str) -> Option<String>,
    file: &FileConfig,
) -> Result<Settings, ConfigError> {
    let env = |name: &str| env(name).filter(|value| !value.trim().is_empty());
    let mut warnings = Vec::new();

    let host_text = flags
        .host
        .clone()
        .or_else(|| env("DCR_HOST"))
        .or_else(|| file.host.clone());
    let host = match host_text {
        Some(text) => parse_host(&text, "host")?,
        None => IpAddr::V4(Ipv4Addr::LOCALHOST),
    };
    let port = match (flags.port, env("DCR_PORT")) {
        (Some(port), _) => port,
        (None, Some(text)) => text
            .trim()
            .parse()
            .or_else(|_| error(format!("DCR_PORT {text:?} is not a port from 0 to 65535")))?,
        (None, None) => file.port.unwrap_or(DEFAULT_PORT),
    };

    let allowed_origins = if !flags.allow_origin.is_empty() {
        parse_origins(&flags.allow_origin)?
    } else if let Some(text) = env("DCR_ALLOWED_ORIGINS") {
        parse_origins(&text.split(',').map(str::to_owned).collect::<Vec<_>>())?
    } else if let Some(list) = &file.allowed_origins {
        parse_origins(list)?
    } else {
        Origins::List(DEFAULT_ORIGINS.iter().map(|o| (*o).to_owned()).collect())
    };
    if allowed_origins == Origins::Any {
        warnings.push("allowed_origins is \"*\": pages from any site may connect".to_owned());
    }

    let mut trusted_proxies = Vec::new();
    for text in file.trusted_proxies.iter().flatten() {
        match Cidr::parse(text) {
            Some(cidr) => trusted_proxies.push(cidr),
            None => {
                return error(format!(
                    "trusted_proxies: {text:?} is not an address or range such as \"10.0.0.0/8\""
                ))
            }
        }
    }

    let admin_text = flags
        .admin
        .clone()
        .or_else(|| env("DCR_ADMIN"))
        .or_else(|| file.admin.clone());
    let admin = match admin_text {
        Some(text) => parse_admin(&text)?,
        None => None,
    };
    if let Some(admin) = admin {
        if admin.port() != 0
            && admin.port() == port
            && (admin.ip() == host || admin.ip().is_unspecified() || host.is_unspecified())
        {
            return error(format!(
                "admin {admin} uses the relay's own port {port}: give it another port"
            ));
        }
        if !admin.ip().is_loopback() {
            warnings.push(format!(
                "admin listener {admin} is not loopback: /metrics is reachable from the network"
            ));
        }
    }

    let shutdown_grace_secs = file.shutdown_grace_secs.unwrap_or(10);
    if shutdown_grace_secs > 3600 {
        return error("shutdown_grace_secs can't be more than 3600");
    }

    let file_auth = file.auth.as_ref();
    let mode_text = flags
        .auth
        .clone()
        .or_else(|| env("DCR_AUTH"))
        .or_else(|| file_auth.and_then(|a| a.mode.clone()));
    let auth_mode = match mode_text.as_deref().map(|m| m.trim().to_ascii_lowercase()) {
        None => AuthMode::Token,
        Some(m) if m == "token" => AuthMode::Token,
        Some(m) if m == "open" => AuthMode::Open,
        Some(m) => return error(format!("auth mode {m:?} must be \"open\" or \"token\"")),
    };
    let require = match file_auth.and_then(|a| a.require.as_deref()) {
        None | Some("everyone") => Require::Everyone,
        Some("hosts") => Require::Hosts,
        Some(other) => {
            return error(format!(
                "auth.require {other:?} must be \"everyone\" or \"hosts\""
            ))
        }
    };
    let tokens = parse_tokens(file)?;
    match auth_mode {
        AuthMode::Open => {
            if require == Require::Hosts {
                return error("auth.require = \"hosts\" only applies with auth mode \"token\"");
            }
            if !tokens.is_empty() {
                warnings.push(
                    "auth mode is \"open\": the listed access tokens are not checked".to_owned(),
                );
            }
            warnings.push(format!(
                "auth mode is \"open\": anyone who can reach {} may use this relay",
                SocketAddr::new(host, port)
            ));
        }
        AuthMode::Token if tokens.is_empty() => {
            return if host.is_loopback() {
                error(
                    "auth mode is \"token\" but there are no access tokens: add one (`draft-canvas-relay token new`), \
                     or set auth = \"open\" (--auth open, DCR_AUTH=open, or mode = \"open\" under [auth]) to allow anyone on this machine",
                )
            } else {
                error(format!(
                    "binding {host} with no access tokens: set auth = \"open\" (--auth open, DCR_AUTH=open, or mode = \"open\" under [auth]) to allow anyone who can \
                     reach this address, or add tokens (`draft-canvas-relay token new`)"
                ))
            };
        }
        AuthMode::Token => {
            if tokens.all_expired(clock::now_unix_ms()) {
                warnings.push(
                    "every access token has expired: nobody can connect until one is added"
                        .to_owned(),
                );
            }
        }
    }

    let limits = resolve_limits(file.limits.as_ref())?;

    // An empty --base-path is no prefix; a blank DCR_BASE_PATH is unset, as every variable here is.
    let base_path = match flags
        .base_path
        .clone()
        .or_else(|| env("DCR_BASE_PATH"))
        .or_else(|| file.base_path.clone())
    {
        Some(text) => parse_base_path(&text)?,
        None => String::new(),
    };

    let level_text =
        env("DCR_LOG_LEVEL").or_else(|| file.log.as_ref().and_then(|l| l.level.clone()));
    let log_level = match level_text {
        Some(text) => LogLevel::parse(&text).ok_or_else(|| {
            ConfigError(format!(
                "log level {text:?} must be error, warn, info or debug"
            ))
        })?,
        None => LogLevel::Info,
    };

    Ok(Settings {
        host,
        port,
        allowed_origins,
        trusted_proxies,
        admin,
        shutdown_grace: Duration::from_secs(shutdown_grace_secs),
        expose_version: file.expose_version.unwrap_or(false),
        base_path,
        auth_mode,
        require,
        tokens,
        limits,
        log_level,
        log_client_addresses: file
            .log
            .as_ref()
            .and_then(|l| l.client_addresses)
            .unwrap_or(false),
        timings: Timings::default(),
        config_path: None,
        warnings,
    })
}

// ── What check-config prints ─────────────────────────────────────────────────────────────────────

/// A frame as the relay holds it: the payload and the largest header.
const FRAME_BYTES: u64 = MAX_BINARY_FRAME as u64 + 14;
/// What a rendezvous socket's outbound queue may hold before its client counts as not reading.
pub const RENDEZVOUS_QUEUE_BYTES: usize = 128 * 1024;
/// Each socket's write buffer.
pub const WRITE_BUFFER_BYTES: usize = 8 * 1024;
/// The largest rendezvous text frame in bytes: three UTF-8 bytes for each UTF-16 unit counted.
pub const MAX_TEXT_BYTES: usize = MAX_TEXT_FRAME * 3;

/// The relay's own buffers at their fullest, by kind, and in all. Kernel socket buffers are not
/// counted (they are the operating system's, and tunable there).
pub fn worst_case_memory(limits: &Limits) -> Vec<(&'static str, u64)> {
    let carry_side = FRAME_BYTES * (limits.pipe_frames as u64 + 2) + WRITE_BUFFER_BYTES as u64;
    let carry = 2 * limits.max_channels as u64 * carry_side;
    let other_sockets =
        (limits.max_connections as u64).saturating_sub(2 * limits.max_channels as u64);
    let rendezvous_socket =
        (MAX_TEXT_BYTES + 14 + RENDEZVOUS_QUEUE_BYTES + WRITE_BUFFER_BYTES) as u64;
    let rendezvous = other_sockets.max(limits.max_connections as u64 / 2) * rendezvous_socket;
    let pending =
        limits.max_pending_auth as u64 * (MAX_AUTH_FRAME as u64 + 14 + WRITE_BUFFER_BYTES as u64);
    vec![
        ("carry channels", carry),
        ("rendezvous and v1 sockets", rendezvous),
        ("sockets waiting for auth", pending),
        ("total", carry + rendezvous + pending),
    ]
}

fn mib(bytes: u64) -> String {
    format!("{:.1} MiB", bytes as f64 / (1024.0 * 1024.0))
}

pub fn describe(settings: &Settings) -> String {
    let mut out = String::new();
    let quote = |s: &str| format!("{s:?}");
    let _ = writeln!(out, "host = {}", quote(&settings.host.to_string()));
    let _ = writeln!(out, "port = {}", settings.port);
    let origins = match &settings.allowed_origins {
        Origins::Any => "[\"*\"]".to_owned(),
        Origins::List(list) => format!(
            "[{}]",
            list.iter().map(|o| quote(o)).collect::<Vec<_>>().join(", ")
        ),
    };
    let _ = writeln!(out, "allowed_origins = {origins}");
    let proxies: Vec<String> = settings
        .trusted_proxies
        .iter()
        .map(|c| quote(&c.to_string()))
        .collect();
    let _ = writeln!(out, "trusted_proxies = [{}]", proxies.join(", "));
    let _ = writeln!(
        out,
        "admin = {}",
        quote(&settings.admin.map(|a| a.to_string()).unwrap_or_default())
    );
    let _ = writeln!(
        out,
        "shutdown_grace_secs = {}",
        settings.shutdown_grace.as_secs()
    );
    let _ = writeln!(out, "expose_version = {}", settings.expose_version);
    let _ = writeln!(out, "base_path = {}", quote(&settings.base_path));
    let _ = writeln!(out, "\n[auth]");
    let mode = match settings.auth_mode {
        AuthMode::Open => "open",
        AuthMode::Token => "token",
    };
    let require = match settings.require {
        Require::Everyone => "everyone",
        Require::Hosts => "hosts",
    };
    let _ = writeln!(out, "mode = \"{mode}\"");
    let _ = writeln!(out, "require = \"{require}\"");
    let now = clock::now_unix_ms();
    let tokens: Vec<String> = settings
        .tokens
        .entries()
        .iter()
        .map(|t| match t.expires {
            None => format!("{} (no expiry)", t.id),
            Some(at) if at <= now => format!("{} (expired {})", t.id, clock::format_rfc3339(at)),
            Some(at) => format!("{} (expires {})", t.id, clock::format_rfc3339(at)),
        })
        .collect();
    let _ = writeln!(
        out,
        "tokens = [{}]",
        tokens
            .iter()
            .map(|t| quote(t))
            .collect::<Vec<_>>()
            .join(", ")
    );
    let l = &settings.limits;
    let _ = writeln!(out, "\n[limits]");
    for (name, value) in [
        ("max_connections", l.max_connections as u64),
        ("max_pending_auth", l.max_pending_auth as u64),
        ("max_rooms", l.max_rooms as u64),
        ("max_claims", l.max_claims as u64),
        ("max_claims_per_client", l.max_claims_per_client as u64),
        ("max_lobbies", l.max_lobbies as u64),
        ("max_lobbies_per_client", l.max_lobbies_per_client as u64),
        ("max_channels", l.max_channels as u64),
        ("max_channels_per_client", l.max_channels_per_client as u64),
        ("channel_idle_secs", l.channel_idle_ms / 1000),
        ("max_http_per_client", l.max_http_per_client as u64),
        ("channels_per_room", l.channels_per_room as u64),
        ("pipe_frames", l.pipe_frames as u64),
        ("connects_per_minute", l.connects_per_minute as u64),
        ("max_guests", l.max_guests as u64),
        ("max_guests_per_client", l.max_guests_per_client as u64),
        ("rate_messages", u64::from(l.rate_messages)),
        ("rate_window_secs", l.rate_window_ms / 1000),
        ("max_bad_frames", u64::from(l.max_bad_frames)),
        ("idle_secs", l.idle_ms / 1000),
        ("lifetime_secs", l.lifetime_ms / 1000),
    ] {
        let _ = writeln!(out, "{name} = {value}");
    }
    let _ = writeln!(out, "\n[log]");
    let _ = writeln!(out, "level = \"{}\"", settings.log_level.as_str());
    let _ = writeln!(out, "client_addresses = {}", settings.log_client_addresses);
    let _ = writeln!(
        out,
        "\n# Worst-case relay buffer memory implied by [limits]:"
    );
    for (what, bytes) in worst_case_memory(l) {
        let _ = writeln!(out, "#   {what}: {}", mib(bytes));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env_of(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        move |name| map.get(name).cloned()
    }

    const HASH: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    fn with_token(extra: &str) -> FileConfig {
        parse_file(&format!(
            "{extra}\n[auth]\n[[auth.tokens]]\nid = \"ab12cd34\"\nsha256 = \"{HASH}\"\n"
        ))
        .unwrap()
    }

    #[test]
    fn defaults_to_token_mode_on_loopback() {
        let settings = resolve(&Flags::default(), &env_of(&[]), &with_token("")).unwrap();
        assert_eq!(settings.host, IpAddr::V4(Ipv4Addr::LOCALHOST));
        assert_eq!(settings.port, 8080);
        assert_eq!(settings.auth_mode, AuthMode::Token);
        assert_eq!(settings.require, Require::Everyone);
        assert_eq!(settings.limits, Limits::default());
        assert_eq!(settings.log_level, LogLevel::Info);
        assert!(!settings.expose_version);
        assert!(settings
            .allowed_origins
            .allows(Some("https://app.draftcanvas.dev")));
        assert!(settings.allowed_origins.allows(Some("tauri://localhost")));
        assert!(!settings
            .allowed_origins
            .allows(Some("https://evil.example")));
        assert!(settings.allowed_origins.allows(None));
    }

    #[test]
    fn refuses_token_mode_without_tokens() {
        let refused = resolve(&Flags::default(), &env_of(&[]), &FileConfig::default()).unwrap_err();
        assert!(refused.0.contains("no access tokens"), "{refused}");
        let public = FileConfig {
            host: Some("0.0.0.0".into()),
            ..FileConfig::default()
        };
        let refused = resolve(&Flags::default(), &env_of(&[]), &public).unwrap_err();
        assert!(
            refused
                .0
                .starts_with("binding 0.0.0.0 with no access tokens: set auth = \"open\""),
            "{refused}"
        );
        let explicit = parse_file("host = \"0.0.0.0\"\n[auth]\nmode = \"token\"").unwrap();
        assert!(resolve(&Flags::default(), &env_of(&[]), &explicit).is_err());
    }

    #[test]
    fn allows_open_mode_anywhere_when_chosen_with_a_warning() {
        let public = FileConfig {
            host: Some("0.0.0.0".into()),
            ..FileConfig::default()
        };
        let flags = Flags {
            auth: Some("open".into()),
            ..Flags::default()
        };
        let settings = resolve(&flags, &env_of(&[]), &public).unwrap();
        assert_eq!(settings.auth_mode, AuthMode::Open);
        assert!(settings
            .warnings
            .iter()
            .any(|w| w.contains("anyone who can reach 0.0.0.0:8080")));
        let settings =
            resolve(&Flags::default(), &env_of(&[("DCR_AUTH", "open")]), &public).unwrap();
        assert_eq!(settings.auth_mode, AuthMode::Open);
        let file = parse_file("[auth]\nmode = \"open\"\nrequire = \"hosts\"").unwrap();
        assert!(resolve(&Flags::default(), &env_of(&[]), &file).is_err());
    }

    #[test]
    fn puts_flags_over_environment_over_file() {
        let file = with_token("host = \"10.1.2.3\"\nport = 9000\nallowed_origins = [\"https://file.example\"]\nadmin = \"127.0.0.1:9100\"");
        let settings = resolve(&Flags::default(), &env_of(&[]), &file).unwrap();
        assert_eq!(settings.host, "10.1.2.3".parse::<IpAddr>().unwrap());
        assert_eq!(settings.port, 9000);
        assert_eq!(
            settings.allowed_origins,
            Origins::List(vec!["https://file.example".into()])
        );
        assert_eq!(settings.admin, Some("127.0.0.1:9100".parse().unwrap()));

        let env = env_of(&[
            ("DCR_HOST", "10.9.9.9"),
            ("DCR_PORT", "9001"),
            (
                "DCR_ALLOWED_ORIGINS",
                " https://a.example , https://b.example,",
            ),
            ("DCR_ADMIN", "127.0.0.1:9101"),
            ("DCR_LOG_LEVEL", "debug"),
        ]);
        let settings = resolve(&Flags::default(), &env, &file).unwrap();
        assert_eq!(settings.host, "10.9.9.9".parse::<IpAddr>().unwrap());
        assert_eq!(settings.port, 9001);
        assert_eq!(
            settings.allowed_origins,
            Origins::List(vec!["https://a.example".into(), "https://b.example".into()])
        );
        assert_eq!(settings.admin, Some("127.0.0.1:9101".parse().unwrap()));
        assert_eq!(settings.log_level, LogLevel::Debug);

        let flags = Flags {
            host: Some("::1".into()),
            port: Some(9002),
            allow_origin: vec!["https://flag.example".into()],
            admin: Some(String::new()),
            ..Flags::default()
        };
        let settings = resolve(&flags, &env, &file).unwrap();
        assert_eq!(settings.host, "::1".parse::<IpAddr>().unwrap());
        assert_eq!(settings.port, 9002);
        assert_eq!(
            settings.allowed_origins,
            Origins::List(vec!["https://flag.example".into()])
        );
        assert_eq!(settings.admin, None);
        // A blank variable is the same as an unset one.
        let settings = resolve(&Flags::default(), &env_of(&[("DCR_PORT", " ")]), &file).unwrap();
        assert_eq!(settings.port, 9000);
    }

    #[test]
    fn rejects_unknown_keys_and_bad_values() {
        assert!(parse_file("hots = \"0.0.0.0\"")
            .unwrap_err()
            .0
            .contains("hots"));
        assert!(parse_file("[limits]\nmax_conections = 4").is_err());
        assert!(
            parse_file("[auth]\n[[auth.tokens]]\nid = \"a\"\nsha256 = \"x\"\nsecret = \"y\"")
                .is_err()
        );
        let bad = |extra: &str| {
            resolve(&Flags::default(), &env_of(&[]), &with_token(extra))
                .unwrap_err()
                .0
        };
        assert!(bad("host = \"example.com\"").contains("not an IP address"));
        assert!(bad("allowed_origins = [\"https://a.example/\"]").contains("not an origin"));
        assert!(bad("allowed_origins = [\"*\", \"https://a.example\"]").contains("only entry"));
        assert!(bad("allowed_origins = []").contains("empty"));
        assert!(bad("trusted_proxies = [\"10.0.0.0/40\"]").contains("trusted_proxies"));
        assert!(bad("admin = \"nowhere\"").contains("admin"));
        assert!(bad("admin = \"127.0.0.1:8080\"").contains("own port"));
        assert!(bad("shutdown_grace_secs = 99999").contains("shutdown_grace_secs"));
        assert!(bad("[limits]\npipe_frames = 0").contains("pipe_frames"));
        assert!(bad("[limits]\nchannels_per_room = 300").contains("channels_per_room"));
        assert!(bad("[limits]\nmax_pending_auth = 5000").contains("max_pending_auth"));
        assert!(bad("[log]\nlevel = \"loud\"").contains("log level"));
        let env = env_of(&[("DCR_PORT", "70000")]);
        assert!(resolve(&Flags::default(), &env, &with_token("")).is_err());
        let env = env_of(&[("DCR_AUTH", "maybe")]);
        assert!(resolve(&Flags::default(), &env, &with_token("")).is_err());
    }

    #[test]
    fn reads_tokens_and_their_expiry() {
        let file = parse_file(&format!(
            "[auth]\nrequire = \"hosts\"\n[[auth.tokens]]\nid = \"a\"\nsha256 = \"{HASH}\"\nexpires = \"2027-06-30T00:00:00Z\"\n\
             [[auth.tokens]]\nid = \"b\"\nsha256 = \"{}\"\nexpires = 2027-06-30T00:00:00Z\n",
            HASH.replace('b', "c")
        ))
        .unwrap();
        let settings = resolve(&Flags::default(), &env_of(&[]), &file).unwrap();
        assert_eq!(settings.require, Require::Hosts);
        let entries = settings.tokens.entries();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].expires, Some(1_814_313_600_000));
        assert_eq!(entries[1].expires, Some(1_814_313_600_000));
        let token = |id: &str, sha: &str, expires: &str| {
            parse_file(&format!(
                "[auth]\n[[auth.tokens]]\nid = \"{id}\"\nsha256 = \"{sha}\"\n{expires}"
            ))
            .and_then(|file| resolve(&Flags::default(), &env_of(&[]), &file))
            .unwrap_err()
            .0
        };
        assert!(token("A_B", HASH, "").contains("id"));
        assert!(token("a", "abc", "").contains("sha256"));
        assert!(token("a", HASH, "expires = \"tomorrow\"").contains("expires"));
        assert!(token("a", HASH, "expires = 2027-06-30T00:00:00").contains("expires"));
        let twice = parse_file(&format!(
            "[auth]\n[[auth.tokens]]\nid = \"a\"\nsha256 = \"{HASH}\"\n[[auth.tokens]]\nid = \"b\"\nsha256 = \"{HASH}\"\n"
        ))
        .unwrap();
        assert!(resolve(&Flags::default(), &env_of(&[]), &twice)
            .unwrap_err()
            .0
            .contains("twice"));
    }

    #[test]
    fn notices_reloads_that_change_more_than_tokens() {
        let dir = std::env::temp_dir().join(format!("dcr-config-{}", crate::token::random_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("relay.toml");
        let before = with_token("port = 9000");
        std::fs::write(
            &path,
            format!("port = 9000\n[auth]\n[[auth.tokens]]\nid = \"new\"\nsha256 = \"{HASH}\"\n"),
        )
        .unwrap();
        let (tokens, other, _) = reload_tokens(&path, &before).unwrap();
        assert_eq!(tokens.entries()[0].id, "new");
        assert!(!other);
        std::fs::write(
            &path,
            format!("port = 9001\n[auth]\n[[auth.tokens]]\nid = \"new\"\nsha256 = \"{HASH}\"\n"),
        )
        .unwrap();
        assert!(reload_tokens(&path, &before).unwrap().1);
        std::fs::write(&path, "port = [").unwrap();
        assert!(reload_tokens(&path, &before).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn describes_without_secrets_and_with_memory() {
        let settings = resolve(&Flags::default(), &env_of(&[]), &with_token("")).unwrap();
        let text = describe(&settings);
        assert!(text.contains("ab12cd34"));
        assert!(!text.contains(HASH));
        assert!(text.contains("Worst-case relay buffer memory"));
        let memory = worst_case_memory(&Limits::default());
        let total = memory.last().unwrap().1;
        assert_eq!(total, memory[..3].iter().map(|(_, b)| b).sum::<u64>());
        assert!(total > 0);
    }

    #[test]
    fn reads_a_base_path_from_flag_environment_or_file() {
        let file = with_token("base_path = \"/file\"");
        assert_eq!(
            resolve(&Flags::default(), &env_of(&[]), &file)
                .unwrap()
                .base_path,
            "/file"
        );
        let env = env_of(&[("DCR_BASE_PATH", "/env/relay")]);
        assert_eq!(
            resolve(&Flags::default(), &env, &file).unwrap().base_path,
            "/env/relay"
        );
        let flags = Flags {
            base_path: Some("/flag".into()),
            ..Flags::default()
        };
        assert_eq!(resolve(&flags, &env, &file).unwrap().base_path, "/flag");
        let flags = Flags {
            base_path: Some(String::new()),
            ..Flags::default()
        };
        assert_eq!(resolve(&flags, &env, &file).unwrap().base_path, "");
        assert_eq!(
            resolve(&Flags::default(), &env_of(&[]), &with_token(""))
                .unwrap()
                .base_path,
            ""
        );
        assert_eq!(parse_base_path("/collab").unwrap(), "/collab");
        assert_eq!(parse_base_path("/a.b/c_d-e~f").unwrap(), "/a.b/c_d-e~f");
        for bad in [
            "collab", "/collab/", "/", "/a?b", "/a#b", "/a%20b", "/a b", "/a//b", "/a/../b",
            "/./a", "/ünï",
        ] {
            assert!(parse_base_path(bad).is_err(), "{bad}");
        }
        assert!(parse_base_path(&format!("/{}", "a".repeat(127))).is_ok());
        assert!(parse_base_path(&format!("/{}", "a".repeat(128))).is_err());
    }

    #[test]
    fn documents_every_default_in_the_example() {
        let example = include_str!("../relay.example.toml");
        let file = parse_file(example).expect("the example parses");
        // Without a token the example refuses to start, as token mode with none must.
        assert!(resolve(&Flags::default(), &env_of(&[]), &file).is_err());
        let mut file = file;
        file.auth.as_mut().unwrap().tokens = Some(vec![FileToken {
            id: "ab12cd34".into(),
            sha256: HASH.into(),
            expires: None,
        }]);
        let settings = resolve(&Flags::default(), &env_of(&[]), &file).unwrap();
        let defaults = resolve(&Flags::default(), &env_of(&[]), &with_token("")).unwrap();
        assert_eq!(settings.limits, Limits::default());
        assert_eq!(settings.host, defaults.host);
        assert_eq!(settings.port, defaults.port);
        assert_eq!(settings.allowed_origins, defaults.allowed_origins);
        assert_eq!(settings.admin, defaults.admin);
        assert_eq!(settings.shutdown_grace, defaults.shutdown_grace);
        assert_eq!(settings.expose_version, defaults.expose_version);
        assert_eq!(settings.base_path, defaults.base_path);
        assert_eq!(settings.require, defaults.require);
        assert_eq!(settings.log_level, defaults.log_level);
        assert_eq!(settings.log_client_addresses, defaults.log_client_addresses);
    }

    // Was: a parse error quoted the offending line, so a token pasted as `token = "dcr_…"` was
    // logged whole on SIGHUP.
    #[test]
    fn never_repeats_a_token_from_a_broken_file() {
        let token = crate::token::generate("leak");
        for text in [
            format!("[auth]\ntoken = \"{token}\"\n"),
            format!("[auth]\nmode = \"{token}\n"),
            format!("allowed_origins = \"{token}\"\n"),
            format!("port = \"{token}\"\n"),
        ] {
            let error = parse_file(&text).unwrap_err();
            let shown = error.to_string();
            assert!(!shown.contains(&token[4..]), "{shown}");
            assert!(shown.starts_with("line "), "{shown}");
        }
        let error = parse_file(&format!("port = 80\n[auth]\ntoken = \"{token}\"\n")).unwrap_err();
        assert!(
            error.to_string().starts_with("line 3, column 1: "),
            "{error}"
        );
        // Whatever else produced a message, a token in it is taken out.
        assert_eq!(
            ConfigError(format!("bad {token}, rest")).to_string(),
            "bad dcr_…, rest"
        );
        let entry =
            |id: &str| format!("[auth]\n[[auth.tokens]]\nid = \"{id}\"\nsha256 = \"{HASH}\"\n");
        let error = parse_file(&entry(&token))
            .and_then(|f| resolve(&Flags::default(), &env_of(&[]), &f))
            .unwrap_err();
        assert!(!error.to_string().contains(&token[4..]), "{error}");
    }

    #[test]
    fn checks_origins_strictly() {
        assert!(valid_origin("https://app.draftcanvas.dev"));
        assert!(valid_origin("tauri://localhost"));
        assert!(valid_origin("http://localhost:5180"));
        assert!(!valid_origin("https://app.draftcanvas.dev/"));
        assert!(!valid_origin("app.draftcanvas.dev"));
        assert!(!valid_origin("HTTPS://x"));
        assert!(!valid_origin("https://"));
        assert!(!valid_origin("https://user@host"));
    }
}
