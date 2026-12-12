//! What the page worked out of each diagram (titles, labels, kinds), kept between sessions so the
//! library does not read every file again: one shard a root under `library-cache/`, named the way
//! `sources/cache.rs` names its tables. Records are the page's, opaque here, and tagged with the
//! root's generation and the store's epoch they were made under.
//!
//! Everything here can be made again by reading the diagrams, so it is treated as disposable: a
//! shard with anything off is dropped whole, a shard past its cap loses its oldest records, and the
//! shards together past theirs lose the least recently written. Metadata is never here.

use super::store::is_entry_id;
use crate::docio::write_private;
use crate::errors::{AppError, Subject, Verb};
use crate::sources::cache::{bounded, is_table_name, table_file};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

pub const VERSION: u32 = 1;
pub const MAX_SHARD_BYTES: u64 = 32 * 1024 * 1024;
pub const MAX_TOTAL_BYTES: u64 = 64 * 1024 * 1024;
pub const MAX_RECORD_BYTES: usize = 64 * 1024;
/// `len:mtime_ns`, with room to spare.
pub const MAX_REVISION_CHARS: usize = 64;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Record {
    pub entry_id: String,
    pub revision: String,
    pub generation: u64,
    pub epoch: u64,
    /// When it was put, in milliseconds: the oldest go first when a shard is full.
    pub at: u64,
    pub record: serde_json::Value,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Stored {
    v: u32,
    root: String,
    records: Vec<Record>,
}

/// One root's records, by entry id.
pub struct Shard {
    root: String,
    pub records: BTreeMap<String, Record>,
    pub changed: bool,
}

pub fn plausible_revision(revision: &str) -> bool {
    !revision.is_empty()
        && revision.len() <= MAX_REVISION_CHARS
        && revision.bytes().all(|b| b.is_ascii_graphic())
}

impl Shard {
    fn fresh(root: &str) -> Self {
        Self {
            root: root.to_string(),
            records: BTreeMap::new(),
            changed: false,
        }
    }

    /// A shard read from `bytes`, keeping only records of this generation and epoch, or `None` when
    /// anything in it is off.
    fn parse(bytes: &[u8], root: &str, generation: u64, epoch: u64) -> Option<Self> {
        let stored: Stored = serde_json::from_slice(bytes).ok()?;
        if stored.v != VERSION || stored.root != root {
            return None;
        }
        let mut shard = Self::fresh(root);
        for record in stored.records {
            if !is_entry_id(&record.entry_id) || !plausible_revision(&record.revision) {
                return None;
            }
            if record.generation != generation || record.epoch != epoch {
                shard.changed = true;
                continue;
            }
            if shard
                .records
                .insert(record.entry_id.clone(), record)
                .is_some()
            {
                return None;
            }
        }
        Some(shard)
    }

    /// The shard as written, trimmed to its cap by dropping the oldest records first.
    fn text(&mut self) -> Vec<u8> {
        let root = self.root.clone();
        let write = |records: &BTreeMap<String, Record>| {
            serde_json::to_vec(&Stored {
                v: VERSION,
                root: root.clone(),
                records: records.values().cloned().collect(),
            })
            .unwrap_or_default()
        };
        let bytes = write(&self.records);
        if bytes.len() as u64 <= MAX_SHARD_BYTES {
            return bytes;
        }
        let mut by_age: Vec<(u64, String, usize)> = self
            .records
            .values()
            .map(|r| {
                let size = serde_json::to_vec(r).map_or(0, |b| b.len() + 1);
                (r.at, r.entry_id.clone(), size)
            })
            .collect();
        by_age.sort();
        let mut size = bytes.len() as u64;
        for (_, id, bytes) in by_age {
            if size <= MAX_SHARD_BYTES {
                break;
            }
            self.records.remove(&id);
            size = size.saturating_sub(bytes as u64);
        }
        write(&self.records)
    }
}

pub struct Shards {
    dir: PathBuf,
}

impl Shards {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    #[cfg(test)]
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// The records kept for `root` under its current generation and the current epoch.
    pub fn load(&self, root: &str, generation: u64, epoch: u64) -> Shard {
        bounded(&table_file(&self.dir, root), MAX_SHARD_BYTES)
            .and_then(|bytes| Shard::parse(&bytes, root, generation, epoch))
            .unwrap_or_else(|| Shard::fresh(root))
    }

    /// Writes a shard that changed, then keeps the shards together under their cap.
    pub fn save(&self, shard: &mut Shard) -> Result<(), AppError> {
        if !shard.changed {
            return Ok(());
        }
        crate::originals::private_folder(&self.dir)
            .map_err(|e| AppError::from_io(&e, Verb::Save, Subject::Preferences))?;
        let file = table_file(&self.dir, &shard.root);
        write_private(&file, &shard.text(), Subject::Preferences)?;
        shard.changed = false;
        self.trim(&file);
        Ok(())
    }

    pub fn remove(&self, root: &str) {
        let _ = fs::remove_file(table_file(&self.dir, root));
    }

    pub fn clear(&self) {
        for (path, _, _) in self.listing() {
            let _ = fs::remove_file(path);
        }
    }

    /// Every shard with its size and when it was written.
    fn listing(&self) -> Vec<(PathBuf, u64, std::time::SystemTime)> {
        let Ok(read_dir) = fs::read_dir(&self.dir) else {
            return Vec::new();
        };
        read_dir
            .flatten()
            .filter(|e| is_table_name(&e.file_name().to_string_lossy()))
            .filter_map(|e| {
                let meta = e.metadata().ok()?;
                Some((e.path(), meta.len(), meta.modified().ok()?))
            })
            .collect()
    }

    /// The least recently written shards go until the rest fit; the one just written stays.
    fn trim(&self, keep: &Path) {
        let mut shards = self.listing();
        let mut total: u64 = shards.iter().map(|(_, len, _)| len).sum();
        shards.sort_by_key(|(_, _, at)| *at);
        for (path, len, _) in shards {
            if total <= MAX_TOTAL_BYTES {
                break;
            }
            if path != keep && fs::remove_file(&path).is_ok() {
                total -= len;
            }
        }
    }
}
