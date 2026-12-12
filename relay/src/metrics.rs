//! Counters for `/metrics` (Prometheus text format), on the admin listener only. Labels are fixed
//! sets (socket kind, close reason): nothing per room, token or client.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Rendezvous,
    Carry,
    Probe,
    V1,
}

impl Kind {
    pub const ALL: [Kind; 4] = [Kind::Rendezvous, Kind::Carry, Kind::Probe, Kind::V1];

    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Rendezvous => "rendezvous",
            Kind::Carry => "carry",
            Kind::Probe => "probe",
            Kind::V1 => "v1",
        }
    }

    fn index(self) -> usize {
        self as usize
    }
}

#[derive(Debug, Default)]
pub struct Metrics {
    connections: [AtomicU64; 4],
    pending_auth: AtomicU64,
    rooms: AtomicU64,
    channels: AtomicU64,
    frames: [AtomicU64; 4],
    bytes: [AtomicU64; 4],
    accepted: AtomicU64,
    rejections: Mutex<BTreeMap<&'static str, u64>>,
}

impl Metrics {
    pub fn open(&self, kind: Kind) {
        self.connections[kind.index()].fetch_add(1, Ordering::Relaxed);
        self.accepted.fetch_add(1, Ordering::Relaxed);
    }

    pub fn close(&self, kind: Kind) {
        self.connections[kind.index()].fetch_sub(1, Ordering::Relaxed);
    }

    pub fn connections(&self, kind: Kind) -> u64 {
        self.connections[kind.index()].load(Ordering::Relaxed)
    }

    pub fn pending(&self, delta: i64) {
        if delta >= 0 {
            self.pending_auth
                .fetch_add(delta.unsigned_abs(), Ordering::Relaxed);
        } else {
            self.pending_auth
                .fetch_sub(delta.unsigned_abs(), Ordering::Relaxed);
        }
    }

    pub fn set_rooms(&self, rooms: usize) {
        self.rooms.store(rooms as u64, Ordering::Relaxed);
    }

    pub fn set_channels(&self, channels: usize) {
        self.channels.store(channels as u64, Ordering::Relaxed);
    }

    pub fn forwarded(&self, kind: Kind, bytes: usize) {
        self.frames[kind.index()].fetch_add(1, Ordering::Relaxed);
        self.bytes[kind.index()].fetch_add(bytes as u64, Ordering::Relaxed);
    }

    /// A socket or request the relay turned away or closed, by its close reason.
    pub fn reject(&self, reason: &'static str) {
        if let Ok(mut map) = self.rejections.lock() {
            *map.entry(reason).or_insert(0) += 1;
        }
    }

    pub fn rejections(&self, reason: &str) -> u64 {
        self.rejections
            .lock()
            .ok()
            .and_then(|map| map.get(reason).copied())
            .unwrap_or(0)
    }

    pub fn render(&self) -> String {
        let mut out = String::new();
        let load = |a: &AtomicU64| a.load(Ordering::Relaxed);
        let _ = writeln!(
            out,
            "# HELP dcr_connections Open WebSockets past their preamble, by kind."
        );
        let _ = writeln!(out, "# TYPE dcr_connections gauge");
        for kind in Kind::ALL {
            let _ = writeln!(
                out,
                "dcr_connections{{kind=\"{}\"}} {}",
                kind.as_str(),
                load(&self.connections[kind.index()])
            );
        }
        let _ = writeln!(
            out,
            "# HELP dcr_pending_auth WebSockets waiting for their auth frame."
        );
        let _ = writeln!(out, "# TYPE dcr_pending_auth gauge");
        let _ = writeln!(out, "dcr_pending_auth {}", load(&self.pending_auth));
        let _ = writeln!(
            out,
            "# HELP dcr_rooms Rendezvous rooms with someone in them."
        );
        let _ = writeln!(out, "# TYPE dcr_rooms gauge");
        let _ = writeln!(out, "dcr_rooms {}", load(&self.rooms));
        let _ = writeln!(
            out,
            "# HELP dcr_channels Carry channels, waiting or paired."
        );
        let _ = writeln!(out, "# TYPE dcr_channels gauge");
        let _ = writeln!(out, "dcr_channels {}", load(&self.channels));
        let _ = writeln!(
            out,
            "# HELP dcr_connections_accepted_total WebSockets that passed their preamble."
        );
        let _ = writeln!(out, "# TYPE dcr_connections_accepted_total counter");
        let _ = writeln!(
            out,
            "dcr_connections_accepted_total {}",
            load(&self.accepted)
        );
        let _ = writeln!(
            out,
            "# HELP dcr_forwarded_frames_total Frames passed from one socket to another."
        );
        let _ = writeln!(out, "# TYPE dcr_forwarded_frames_total counter");
        for kind in [Kind::Rendezvous, Kind::Carry, Kind::V1] {
            let _ = writeln!(
                out,
                "dcr_forwarded_frames_total{{kind=\"{}\"}} {}",
                kind.as_str(),
                load(&self.frames[kind.index()])
            );
        }
        let _ = writeln!(
            out,
            "# HELP dcr_forwarded_bytes_total Payload bytes passed from one socket to another."
        );
        let _ = writeln!(out, "# TYPE dcr_forwarded_bytes_total counter");
        for kind in [Kind::Rendezvous, Kind::Carry, Kind::V1] {
            let _ = writeln!(
                out,
                "dcr_forwarded_bytes_total{{kind=\"{}\"}} {}",
                kind.as_str(),
                load(&self.bytes[kind.index()])
            );
        }
        let _ = writeln!(out, "# HELP dcr_rejections_total Requests refused and sockets closed by the relay, by reason.");
        let _ = writeln!(out, "# TYPE dcr_rejections_total counter");
        if let Ok(map) = self.rejections.lock() {
            for (reason, count) in map.iter() {
                let _ = writeln!(out, "dcr_rejections_total{{reason=\"{reason}\"}} {count}");
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_prometheus_text() {
        let metrics = Metrics::default();
        metrics.open(Kind::Carry);
        metrics.forwarded(Kind::Carry, 100);
        metrics.reject("origin");
        metrics.reject("origin");
        metrics.pending(1);
        metrics.pending(-1);
        let text = metrics.render();
        assert!(text.contains("dcr_connections{kind=\"carry\"} 1"));
        assert!(text.contains("dcr_forwarded_bytes_total{kind=\"carry\"} 100"));
        assert!(text.contains("dcr_rejections_total{reason=\"origin\"} 2"));
        assert!(text.contains("dcr_pending_auth 0"));
        metrics.close(Kind::Carry);
        assert_eq!(metrics.connections(Kind::Carry), 0);
    }
}
