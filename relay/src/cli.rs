//! The command line. Exit codes: 0 done, 1 a runtime failure, 2 a configuration (or usage) error.

use crate::clock;
use crate::config::{self, ConfigError, Flags, DEFAULT_PORT};
use crate::encoding::hex;
use crate::server::Server;
use crate::token;
use clap::{Args, Parser, Subcommand};
use std::ffi::OsString;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::path::PathBuf;
use std::time::Duration;

pub const EXIT_RUNTIME: i32 = 1;
pub const EXIT_CONFIG: i32 = 2;

#[derive(Parser, Debug)]
#[command(
    name = "draft-canvas-relay",
    version = env!("DCR_VERSION"),
    about = "The Draft Canvas collaboration relay: carries live sessions end-to-end encrypted, and keeps nothing.",
    long_about = "The Draft Canvas collaboration relay. An organization runs it, and the app connects to it to \
                  carry live sessions end-to-end encrypted: the relay never sees a diagram.\n\n\
                  Configuration comes from flags, then DCR_* environment variables, then the TOML file \
                  (--config or DCR_CONFIG), then defaults. See relay.example.toml for every field.\n\n\
                  Exit codes: 0 done, 1 runtime failure, 2 configuration error."
)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand, Debug)]
enum Command {
    /// Run the relay.
    Serve(ServeArgs),
    /// Check the configuration, print it as the relay would use it (token ids, never hashes) and
    /// the worst-case buffer memory its limits allow. Exits 0 if it is valid, 2 if not.
    CheckConfig(ServeArgs),
    /// Make or hash access tokens.
    #[command(subcommand)]
    Token(TokenCommand),
    /// GET /ready from a relay on this machine: exit 0 if it answers 200, else 1 (for container
    /// health checks; no HTTP client needed).
    Healthcheck(HealthArgs),
}

#[derive(Args, Debug, Clone, Default)]
struct ServeArgs {
    /// Address to listen on [env: DCR_HOST] [default: 127.0.0.1]
    #[arg(long, value_name = "ADDRESS")]
    host: Option<String>,
    /// Port to listen on, 0 for any free one [env: DCR_PORT] [default: 8080]
    #[arg(long, value_name = "PORT")]
    port: Option<u16>,
    /// TOML configuration file [env: DCR_CONFIG]
    #[arg(long, value_name = "FILE")]
    config: Option<PathBuf>,
    /// Who may connect: "open" (anyone who can reach the relay) or "token" (access tokens) [env: DCR_AUTH] [default: token]
    #[arg(long, value_name = "MODE", value_parser = ["open", "token"])]
    auth: Option<String>,
    /// A page origin allowed to connect; repeat for more, "*" for any [env: DCR_ALLOWED_ORIGINS, comma-separated]
    #[arg(long = "allow-origin", value_name = "ORIGIN")]
    allow_origin: Vec<String>,
    /// Serve /metrics on this address, such as 127.0.0.1:9090; "" for none [env: DCR_ADMIN]
    #[arg(long, value_name = "ADDRESS:PORT")]
    admin: Option<String>,
    /// Serve every route under this path, such as /collab, for a proxy that forwards it unchanged [env: DCR_BASE_PATH] [default: none]
    #[arg(long = "base-path", value_name = "PATH")]
    base_path: Option<String>,
}

impl From<ServeArgs> for Flags {
    fn from(args: ServeArgs) -> Flags {
        Flags {
            host: args.host,
            port: args.port,
            config: args.config,
            auth: args.auth,
            allow_origin: args.allow_origin,
            admin: args.admin,
            base_path: args.base_path,
        }
    }
}

#[derive(Subcommand, Debug)]
enum TokenCommand {
    /// Print a new access token (once) and the lines to add to the configuration file.
    New {
        /// The token's id, shown in logs and check-config: lowercase letters, digits and '-' [default: 8 random hex digits]
        #[arg(long)]
        id: Option<String>,
        /// When it stops working, as RFC 3339, such as 2027-06-30T00:00:00Z
        #[arg(long, value_name = "RFC3339")]
        expires: Option<String>,
    },
    /// Read one token from stdin and print its SHA-256, as the configuration's `sha256` wants it.
    Hash,
}

/// Where `healthcheck` asks: the flags, else the same environment and file `serve` reads.
#[derive(Args, Debug)]
struct HealthArgs {
    /// The relay's port [env: DCR_PORT] [default: the file's, else 8080]
    #[arg(long)]
    port: Option<u16>,
    /// The relay's address; 0.0.0.0 and :: mean this machine [env: DCR_HOST] [default: the file's, else 127.0.0.1]
    #[arg(long)]
    host: Option<String>,
    /// The relay's base path [env: DCR_BASE_PATH] [default: the file's, else none]
    #[arg(long = "base-path", value_name = "PATH")]
    base_path: Option<String>,
    /// The configuration file the relay runs with [env: DCR_CONFIG]
    #[arg(long, value_name = "FILE")]
    config: Option<PathBuf>,
}

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok()
}

/// Runs the command line and returns the process's exit code.
pub fn main() -> i32 {
    run(std::env::args_os())
}

pub fn run(args: impl IntoIterator<Item = OsString>) -> i32 {
    let cli = match Cli::try_parse_from(args) {
        Ok(cli) => cli,
        Err(error) => {
            let _ = error.print();
            return if error.use_stderr() { EXIT_CONFIG } else { 0 };
        }
    };
    match cli.command {
        Command::Serve(args) => serve(args.into()),
        Command::CheckConfig(args) => check_config(&args.into()),
        Command::Token(TokenCommand::New { id, expires }) => token_new(id, expires),
        Command::Token(TokenCommand::Hash) => token_hash(),
        Command::Healthcheck(args) => healthcheck_command(args),
    }
}

fn config_error(error: &ConfigError) -> i32 {
    eprintln!("draft-canvas-relay: configuration error: {error}");
    EXIT_CONFIG
}

fn check_config(flags: &Flags) -> i32 {
    match config::load(flags, &env) {
        Ok(settings) => {
            print!("{}", config::describe(&settings));
            for warning in &settings.warnings {
                println!("# warning: {warning}");
            }
            println!("# configuration is valid");
            0
        }
        Err(error) => config_error(&error),
    }
}

fn token_new(id: Option<String>, expires: Option<String>) -> i32 {
    let id = id.unwrap_or_else(token::random_id);
    if !token::valid_id(&id) {
        eprintln!(
            "draft-canvas-relay: --id {id:?} must be 1 to 32 lowercase letters, digits or '-'"
        );
        return EXIT_CONFIG;
    }
    let expires = match expires {
        None => None,
        Some(text) => match clock::parse_rfc3339(text.trim()) {
            Some(at) => Some(at),
            None => {
                eprintln!("draft-canvas-relay: --expires {text:?} is not an RFC 3339 time such as 2027-06-30T00:00:00Z");
                return EXIT_CONFIG;
            }
        },
    };
    let token = token::generate(&id);
    println!("Access token (shown once; it is not stored anywhere, give it to the people who will use this relay):\n");
    println!("{token}\n");
    println!("Add this to the relay's configuration file, then reload it (SIGHUP) or restart:\n");
    print!("{}", token::config_snippet(&id, &token, expires));
    0
}

fn token_hash() -> i32 {
    let mut input = String::new();
    if std::io::stdin()
        .take(token::MAX_TOKEN_LEN as u64 * 4)
        .read_to_string(&mut input)
        .is_err()
    {
        eprintln!("draft-canvas-relay: couldn't read a token from stdin");
        return EXIT_RUNTIME;
    }
    let token = input.trim();
    if token.is_empty() || token.contains(char::is_whitespace) {
        eprintln!("draft-canvas-relay: give exactly one token on stdin, such as: echo dcr_… | draft-canvas-relay token hash");
        return EXIT_CONFIG;
    }
    if token::id_of(token).is_none() {
        eprintln!("draft-canvas-relay: note: this is not a token `token new` made (dcr_<id>_<secret>); hashing it anyway");
    }
    println!("{}", hex(&token::hash(token)));
    0
}

fn healthcheck_command(args: HealthArgs) -> i32 {
    let (address, base) = match healthcheck_target(args, &env) {
        Ok(target) => target,
        Err(error) => {
            eprintln!("draft-canvas-relay: {error}");
            return EXIT_CONFIG;
        }
    };
    match healthcheck(address, &base, Duration::from_secs(3)) {
        Ok(true) => 0,
        Ok(false) => {
            eprintln!("draft-canvas-relay: the relay is not ready");
            EXIT_RUNTIME
        }
        Err(error) => {
            eprintln!("draft-canvas-relay: no relay answering on {address}: {error}");
            EXIT_RUNTIME
        }
    }
}

/// The address and base path to ask, by flag, then environment, then the configuration file.
fn healthcheck_target(
    args: HealthArgs,
    env: &dyn Fn(&str) -> Option<String>,
) -> Result<(SocketAddr, String), ConfigError> {
    let env = |name: &str| env(name).filter(|value| !value.trim().is_empty());
    let file = match args.config.or_else(|| env("DCR_CONFIG").map(PathBuf::from)) {
        Some(path) => config::read_file(&path)?,
        None => config::FileConfig::default(),
    };
    let host = args
        .host
        .or_else(|| env("DCR_HOST"))
        .or(file.host)
        .unwrap_or_else(|| "127.0.0.1".to_owned());
    let port = match (args.port, env("DCR_PORT")) {
        (Some(port), _) => port,
        (None, Some(text)) => text
            .trim()
            .parse()
            .map_err(|_| ConfigError(format!("DCR_PORT {text:?} is not a port")))?,
        (None, None) => file.port.unwrap_or(DEFAULT_PORT),
    };
    let ip: IpAddr = match host.trim().trim_start_matches('[').trim_end_matches(']') {
        "localhost" => IpAddr::V4(Ipv4Addr::LOCALHOST),
        text => text
            .parse()
            .map_err(|_| ConfigError(format!("host {host:?} is not an IP address")))?,
    };
    let base = args
        .base_path
        .or_else(|| env("DCR_BASE_PATH"))
        .or(file.base_path)
        .unwrap_or_default();
    Ok((SocketAddr::new(ip, port), config::parse_base_path(&base)?))
}

/// `GET <base>/ready` over a plain TCP socket: whether the relay answered 200. An unspecified
/// address (the one a container binds) is asked on loopback.
pub fn healthcheck(address: SocketAddr, base: &str, timeout: Duration) -> std::io::Result<bool> {
    let ip = match address.ip() {
        IpAddr::V4(ip) if ip.is_unspecified() => IpAddr::V4(Ipv4Addr::LOCALHOST),
        IpAddr::V6(ip) if ip.is_unspecified() => IpAddr::V6(std::net::Ipv6Addr::LOCALHOST),
        ip => ip,
    };
    let address = SocketAddr::new(ip, address.port());
    let mut stream = TcpStream::connect_timeout(&address, timeout)?;
    stream.set_read_timeout(Some(timeout))?;
    stream.set_write_timeout(Some(timeout))?;
    write!(
        stream,
        "GET {base}/ready HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n"
    )?;
    let mut head = [0u8; 64];
    let mut read = 0;
    while read < 12 {
        let n = stream.read(&mut head[read..])?;
        if n == 0 {
            break;
        }
        read += n;
    }
    let status = &head[..read];
    Ok(status.starts_with(b"HTTP/1.1 200 ") || status.starts_with(b"HTTP/1.0 200 "))
}

fn serve(flags: Flags) -> i32 {
    let settings = match config::load(&flags, &env) {
        Ok(settings) => settings,
        Err(error) => return config_error(&error),
    };
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            eprintln!("draft-canvas-relay: can't start: {error}");
            return EXIT_RUNTIME;
        }
    };
    runtime.block_on(async move {
        let server = match Server::start(settings).await {
            Ok(server) => server,
            Err(error) => {
                eprintln!("draft-canvas-relay: {error}");
                return EXIT_RUNTIME;
            }
        };
        if signals(&server).await.is_err() {
            eprintln!("draft-canvas-relay: can't listen for signals");
            return EXIT_RUNTIME;
        }
        // A second signal while draining (SIGTERM or SIGINT) stops at once.
        tokio::select! {
            () = server.shutdown() => 0,
            _ = second_signal() => EXIT_RUNTIME,
        }
    })
}

/// Waits for SIGTERM or SIGINT, reloading tokens on each SIGHUP meanwhile.
#[cfg(unix)]
async fn signals(server: &Server) -> std::io::Result<()> {
    use tokio::signal::unix::{signal, SignalKind};
    let mut term = signal(SignalKind::terminate())?;
    let mut interrupt = signal(SignalKind::interrupt())?;
    let mut hangup = signal(SignalKind::hangup())?;
    loop {
        tokio::select! {
            _ = term.recv() => return Ok(()),
            _ = interrupt.recv() => return Ok(()),
            _ = hangup.recv() => server.reload(),
        }
    }
}

#[cfg(not(unix))]
async fn signals(_server: &Server) -> std::io::Result<()> {
    tokio::signal::ctrl_c().await
}

/// Another SIGTERM or SIGINT, once shutdown has begun.
#[cfg(unix)]
async fn second_signal() {
    use tokio::signal::unix::{signal, SignalKind};
    match (
        signal(SignalKind::terminate()),
        signal(SignalKind::interrupt()),
    ) {
        (Ok(mut term), Ok(mut interrupt)) => {
            tokio::select! {
                _ = term.recv() => {}
                _ = interrupt.recv() => {}
            }
        }
        _ => std::future::pending().await,
    }
}

#[cfg(not(unix))]
async fn second_signal() {
    let _ = tokio::signal::ctrl_c().await;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<OsString> {
        std::iter::once("draft-canvas-relay")
            .chain(list.iter().copied())
            .map(OsString::from)
            .collect()
    }

    #[test]
    fn parses_every_command() {
        let cli = Cli::try_parse_from(args(&[
            "serve",
            "--host",
            "0.0.0.0",
            "--port",
            "9000",
            "--auth",
            "open",
            "--allow-origin",
            "https://a",
            "--allow-origin",
            "https://b",
        ]))
        .unwrap();
        let Command::Serve(serve) = cli.command else {
            panic!("serve")
        };
        assert_eq!(serve.allow_origin, vec!["https://a", "https://b"]);
        assert!(Cli::try_parse_from(args(&["serve", "--auth", "maybe"])).is_err());
        assert!(Cli::try_parse_from(args(&["check-config", "--config", "x.toml"])).is_ok());
        assert!(Cli::try_parse_from(args(&[
            "token",
            "new",
            "--id",
            "a",
            "--expires",
            "2027-01-01T00:00:00Z"
        ]))
        .is_ok());
        assert!(Cli::try_parse_from(args(&["token", "hash"])).is_ok());
        assert!(Cli::try_parse_from(args(&["healthcheck", "--port", "1"])).is_ok());
        assert!(Cli::try_parse_from(args(&["nonsense"])).is_err());
    }

    #[test]
    fn finds_what_to_health_check_from_flags_environment_and_file() {
        let health =
            |list: &[&str]| match Cli::try_parse_from(args(&[&["healthcheck"], list].concat()))
                .unwrap()
                .command
            {
                Command::Healthcheck(health) => health,
                _ => unreachable!(),
            };
        let none = |_: &str| None;
        assert_eq!(
            healthcheck_target(health(&[]), &none).unwrap(),
            ("127.0.0.1:8080".parse().unwrap(), String::new())
        );
        let dir = std::env::temp_dir().join(format!("dcr-health-{}", token::random_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("relay.toml");
        std::fs::write(
            &file,
            "host = \"0.0.0.0\"\nport = 9100\nbase_path = \"/collab\"\n",
        )
        .unwrap();
        let path = file.to_string_lossy().to_string();
        assert_eq!(
            healthcheck_target(health(&["--config", &path]), &none).unwrap(),
            ("0.0.0.0:9100".parse().unwrap(), "/collab".to_owned())
        );
        let env = |name: &str| match name {
            "DCR_CONFIG" => Some(path.clone()),
            "DCR_PORT" => Some("9200".to_owned()),
            "DCR_BASE_PATH" => Some("/env".to_owned()),
            _ => None,
        };
        assert_eq!(
            healthcheck_target(health(&["--port", "9300"]), &env).unwrap(),
            ("0.0.0.0:9300".parse().unwrap(), "/env".to_owned())
        );
        assert!(healthcheck_target(health(&["--base-path", "nope"]), &none).is_err());
        assert!(healthcheck_target(health(&["--config", "/nonexistent.toml"]), &none).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn exits_2_on_usage_and_configuration_errors() {
        assert_eq!(run(args(&["serve", "--port", "nope"])), EXIT_CONFIG);
        assert_eq!(run(args(&["token", "new", "--id", "Bad_Id"])), EXIT_CONFIG);
        assert_eq!(
            run(args(&["token", "new", "--expires", "soon"])),
            EXIT_CONFIG
        );
        assert_eq!(
            run(args(&[
                "check-config",
                "--config",
                "/nonexistent/relay.toml"
            ])),
            EXIT_CONFIG
        );
        assert_eq!(run(args(&["--version"])), 0);
        assert_eq!(run(args(&["token", "new", "--id", "ok"])), 0);
    }
}
