//! JSON lines on stderr: `ts`, `level`, `event`, then the event's fields.
//!
//! What never reaches a log: tokens, owner secrets, tickets and their hashes, frame contents, and
//! URLs with their queries. Room ids appear only as a salted hash that changes every run, and
//! client addresses only when the operator asks for them.

use crate::clock;
use crate::config::LogLevel;
use crate::encoding::{hex, random, sha256};
use serde_json::Value;
use std::io::Write;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};

#[derive(Clone, Debug)]
pub enum Sink {
    Stderr,
    /// Lines kept in memory, for tests that check what was (and wasn't) logged.
    Memory(Arc<Mutex<Vec<String>>>),
}

#[derive(Debug)]
pub struct Logger {
    level: LogLevel,
    client_addresses: bool,
    salt: [u8; 16],
    sink: Sink,
}

impl Logger {
    pub fn new(level: LogLevel, client_addresses: bool, sink: Sink) -> Logger {
        Logger {
            level,
            client_addresses,
            salt: random::<16>(),
            sink,
        }
    }

    pub fn enabled(&self, level: LogLevel) -> bool {
        level <= self.level
    }

    /// A room id as logs show it: the first 8 hex digits of SHA-256(salt ‖ room).
    pub fn room(&self, room: &str) -> String {
        let mut input = Vec::with_capacity(16 + room.len());
        input.extend_from_slice(&self.salt);
        input.extend_from_slice(room.as_bytes());
        hex(&sha256(&input)[..4])
    }

    /// The client's address, if the operator logs them; otherwise nothing.
    pub fn address(&self, ip: IpAddr) -> Option<String> {
        self.client_addresses.then(|| ip.to_string())
    }

    pub fn log(&self, level: LogLevel, event: &str, fields: Value) {
        if !self.enabled(level) {
            return;
        }
        // Written out by hand so `ts`, `level` and `event` lead every line, whatever follows.
        let mut text = format!(
            "{{\"ts\":{},\"level\":{},\"event\":{}",
            Value::String(clock::format_rfc3339_ms(clock::now_unix_ms())),
            Value::String(level.as_str().into()),
            Value::String(event.into()),
        );
        if let Value::Object(fields) = fields {
            for (key, value) in fields {
                if value.is_null() || matches!(key.as_str(), "ts" | "level" | "event") {
                    continue;
                }
                text.push(',');
                text.push_str(&Value::String(key).to_string());
                text.push(':');
                text.push_str(&value.to_string());
            }
        }
        text.push('}');
        match &self.sink {
            Sink::Stderr => {
                let mut err = std::io::stderr().lock();
                let _ = writeln!(err, "{text}");
            }
            Sink::Memory(lines) => {
                if let Ok(mut lines) = lines.lock() {
                    lines.push(text);
                }
            }
        }
    }

    pub fn error(&self, event: &str, fields: Value) {
        self.log(LogLevel::Error, event, fields);
    }

    pub fn warn(&self, event: &str, fields: Value) {
        self.log(LogLevel::Warn, event, fields);
    }

    pub fn info(&self, event: &str, fields: Value) {
        self.log(LogLevel::Info, event, fields);
    }

    pub fn debug(&self, event: &str, fields: Value) {
        self.log(LogLevel::Debug, event, fields);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn writes_one_json_object_per_line() {
        let lines = Arc::new(Mutex::new(Vec::new()));
        let logger = Logger::new(LogLevel::Info, false, Sink::Memory(lines.clone()));
        logger.info(
            "room-open",
            json!({ "room": logger.room("AbCdEfGhIjKlMnOpQrStU_"), "skip": null }),
        );
        logger.debug("hidden", json!({}));
        let lines = lines.lock().unwrap();
        assert_eq!(lines.len(), 1);
        let line: Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(line["level"], "info");
        assert_eq!(line["event"], "room-open");
        assert_eq!(line["room"].as_str().unwrap().len(), 8);
        assert!(line.get("skip").is_none());
        assert!(!lines[0].contains("AbCdEfGhIjKlMnOpQrStU_"));
    }

    #[test]
    fn salts_room_hashes_per_run_and_hides_addresses_by_default() {
        let a = Logger::new(LogLevel::Info, false, Sink::Stderr);
        let b = Logger::new(LogLevel::Info, true, Sink::Stderr);
        assert_eq!(a.room("x"), a.room("x"));
        assert_ne!(a.room("x"), b.room("x"));
        assert_eq!(a.address("192.0.2.1".parse().unwrap()), None);
        assert_eq!(
            b.address("192.0.2.1".parse().unwrap()),
            Some("192.0.2.1".into())
        );
    }
}
