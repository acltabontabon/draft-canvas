//! The Draft Canvas collaboration relay (`docs/reference/relay-protocol.md`): version 1's
//! rendezvous, and version 2's preamble, rendezvous and carry channels. It keeps everything in
//! memory, sees only ciphertext, and makes no outbound connection of any kind.

pub mod cli;
pub mod clock;
pub mod config;
pub mod conn;
pub mod encoding;
pub mod http;
pub mod log;
pub mod metrics;
pub mod net;
pub mod relay;
pub mod room;
pub mod server;
pub mod token;
pub mod ws;

pub use config::{Settings, Timings};
pub use log::Sink;
pub use server::{Server, StartError};

/// The version this binary was built as.
pub const VERSION: &str = env!("DCR_VERSION");
