//! Recovery copies: what the page keeps of unsaved work so a crash or a quit doesn't lose it. They live
//! in the app's own local-data folder, never beside (or instead of) the person's files, and nothing here
//! ever deletes one on its own: only `discard` and `purge`, which the page calls after a person decides,
//! and Recently deleted's own 30 days, which a person chose to start by deleting a quick draft (`trash`).
//!
//! Each entry is two files, `<id>.draftcanvas` (the document) and `<id>.json` (who it belongs to). A
//! deleted quick draft keeps both in `deleted/`, with `<id>.deleted.json` saying when it was deleted.

use crate::docio::{read_document, sync_dir, write_private_together, MAX_DOC_BYTES};
use crate::errors::{AppError, ErrorKind, Subject, Verb};
use crate::util::lock;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

const VERSION: u32 = 1;
const RECOVERED_TITLE: &str = "Recovered draft";

/// `q_<uuid>` for a quick draft, `f_<uuid>` for a snapshot of a named file. The id becomes part of a
/// file name, so anything else is refused: this is the guard against a page-supplied `../`.
pub fn is_valid_id(id: &str) -> bool {
    let b = id.as_bytes();
    b.len() == 38
        && matches!(b[0], b'q' | b'f')
        && b[1] == b'_'
        && b[2..]
            .iter()
            .all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f' | b'-'))
}

fn checked(id: &str) -> Result<&str, AppError> {
    if is_valid_id(id) {
        Ok(id)
    } else {
        Err(AppError::invalid_handle())
    }
}

/// Where a snapshot came from, as stored. For a named file the path is written by Rust from a handle;
/// the page never supplies one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum StoredOrigin {
    Quick,
    File { path: String, base_stamp: String },
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Meta {
    v: u32,
    id: String,
    origin: StoredOrigin,
    title: String,
    updated_at: u64,
    bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub id: String,
    pub origin: StoredOrigin,
    pub title: String,
    pub updated_at: u64,
    pub bytes: u64,
}

pub struct Recovery {
    dir: PathBuf,
    guard: Mutex<()>,
}

impl Recovery {
    pub fn new(local_data_dir: &Path) -> Self {
        Self {
            dir: local_data_dir.join("recovery"),
            guard: Mutex::new(()),
        }
    }

    fn data_path(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.draftcanvas"))
    }

    fn meta_path(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.json"))
    }

    /// The document first, then who it belongs to: a crash between the two leaves a document without a
    /// label (still recoverable, see `list`). The folder is flushed once, after both, so a crash before
    /// that flush may instead keep the new label over the previous copy (still a whole document) or over
    /// none (a label with nothing to recover, which `list` deletes) — never a half-written file.
    pub fn write(
        &self,
        id: &str,
        origin: StoredOrigin,
        title: &str,
        bytes: &[u8],
        now_ms: u64,
    ) -> Result<(), AppError> {
        checked(id)?;
        if bytes.len() as u64 > MAX_DOC_BYTES {
            return Err(AppError::new(
                ErrorKind::TooLarge,
                format!(
                    "This canvas is too large for Draft Canvas to keep a recovery copy of (the limit is {} MB).",
                    MAX_DOC_BYTES / (1024 * 1024)
                ),
            ));
        }
        let meta = serde_json::to_vec_pretty(&Meta {
            v: VERSION,
            id: id.to_string(),
            origin,
            title: title.to_string(),
            updated_at: now_ms,
            bytes: bytes.len() as u64,
        })
        .map_err(|_| AppError::internal())?;

        let _held = lock(&self.guard);
        fs::create_dir_all(&self.dir)
            .map_err(|e| AppError::from_io(&e, Verb::Save, Subject::RecoveryCopy))?;
        write_private_together(
            &self.dir,
            &[(&self.data_path(id), bytes), (&self.meta_path(id), &meta)],
            Subject::RecoveryCopy,
        )
    }

    /// Newest first. A document with no (or unreadable) label is still offered, as a quick draft called
    /// "Recovered draft", because losing work over a missing label would defeat the point. A label with no
    /// document has nothing to recover and is deleted.
    pub fn list(&self) -> Result<Vec<Entry>, AppError> {
        let _held = lock(&self.guard);
        let read_dir = match fs::read_dir(&self.dir) {
            Ok(read_dir) => read_dir,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(AppError::from_io(&e, Verb::Open, Subject::RecoveryCopy)),
        };

        let mut ids = BTreeSet::new();
        for entry in read_dir.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            // Nobody else writes here, and the guard is held, so a temp file is debris from a crash.
            if name.starts_with('.') && name.contains(".dctmp-") {
                let _ = fs::remove_file(entry.path());
                continue;
            }
            let stem = name
                .strip_suffix(".draftcanvas")
                .or_else(|| name.strip_suffix(".json"));
            if let Some(id) = stem.filter(|s| is_valid_id(s)) {
                ids.insert(id.to_string());
            }
        }

        let mut entries = Vec::new();
        for id in ids {
            let data = fs::metadata(self.data_path(&id))
                .ok()
                .filter(|m| m.is_file());
            let meta = fs::read(self.meta_path(&id))
                .ok()
                .and_then(|b| serde_json::from_slice::<Meta>(&b).ok())
                .filter(|m| m.v == VERSION && m.id == id);
            match (data, meta) {
                (Some(data), Some(meta)) => entries.push(Entry {
                    id,
                    origin: meta.origin,
                    title: meta.title,
                    updated_at: meta.updated_at,
                    bytes: data.len(),
                }),
                (Some(data), None) => entries.push(Entry {
                    id,
                    origin: StoredOrigin::Quick,
                    title: RECOVERED_TITLE.to_string(),
                    updated_at: data
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_millis() as u64)
                        .unwrap_or(0),
                    bytes: data.len(),
                }),
                (None, _) => {
                    let _ = fs::remove_file(self.meta_path(&id));
                }
            }
        }
        entries.sort_by(|a, b| {
            b.updated_at
                .cmp(&a.updated_at)
                .then_with(|| a.id.cmp(&b.id))
        });
        Ok(entries)
    }

    /// Whether there is a copy under `id`: a draft Rust has, as opposed to an id somebody made up.
    pub fn has(&self, id: &str) -> bool {
        is_valid_id(id) && fs::metadata(self.data_path(id)).is_ok_and(|meta| meta.is_file())
    }

    pub fn read(&self, id: &str) -> Result<String, AppError> {
        checked(id)?;
        let _held = lock(&self.guard);
        read_document(&self.data_path(id))
            .map(|doc| doc.text)
            .map_err(|e| match e.kind {
                ErrorKind::NotFound => {
                    AppError::new(ErrorKind::NotFound, "That recovery copy no longer exists.")
                }
                _ => e,
            })
    }

    /// Removes the entry and anything else that starts with its id (a stray temp file, an old label).
    /// Discarding something that isn't there succeeds.
    pub fn discard(&self, id: &str) -> Result<(), AppError> {
        checked(id)?;
        let _held = lock(&self.guard);
        let read_dir = match fs::read_dir(&self.dir) {
            Ok(read_dir) => read_dir,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(AppError::from_io(&e, Verb::Save, Subject::RecoveryCopy)),
        };
        let own = format!("{id}.");
        let own_temp = format!(".{id}.");
        for entry in read_dir.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with(&own) || name.starts_with(&own_temp) {
                match fs::remove_file(entry.path()) {
                    Ok(()) => {}
                    Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                    Err(e) => return Err(AppError::from_io(&e, Verb::Save, Subject::RecoveryCopy)),
                }
            }
        }
        Ok(())
    }

    fn deleted_dir(&self) -> PathBuf {
        self.dir.join(DELETED_DIR)
    }

    /// Moves a quick draft to Recently deleted (`deleted/`), where `list` never looks. The time it was
    /// deleted is written first, then the label is moved, then the document: until the document moves
    /// the draft is still on Home, and a crash part way leaves either a draft still on Home or one in
    /// Recently deleted, never neither.
    pub fn trash(&self, id: &str, now_ms: u64) -> Result<(), AppError> {
        quick(id)?;
        let _held = lock(&self.guard);
        if !fs::metadata(self.data_path(id)).is_ok_and(|m| m.is_file()) {
            return Err(gone());
        }
        let deleted = self.deleted_dir();
        fs::create_dir_all(&deleted).map_err(io_err)?;
        // Whatever an earlier deletion of the same id left is replaced, not mixed with.
        remove_entry_files(&deleted, id)?;
        let stamp = serde_json::to_vec(&Deleted {
            v: VERSION,
            id: id.to_string(),
            deleted_at_ms: now_ms,
        })
        .map_err(|_| AppError::internal())?;
        write_private_together(
            &deleted,
            &[(&deleted.join(format!("{id}{STAMP_SUFFIX}")), &stamp)],
            Subject::RecoveryCopy,
        )?;
        let own = format!("{id}.");
        let own_temp = format!(".{id}.");
        let data_name = format!("{id}.draftcanvas");
        let mut others = Vec::new();
        for entry in fs::read_dir(&self.dir).map_err(io_err)?.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with(&own_temp) {
                // A write that never finished: nothing to keep.
                let _ = fs::remove_file(entry.path());
            } else if name.starts_with(&own) && name != data_name {
                others.push(name);
            }
        }
        for name in others {
            rename_quiet(&self.dir.join(&name), &deleted.join(&name))?;
        }
        rename_quiet(&self.data_path(id), &deleted.join(&data_name))?;
        sync_dir(&self.dir);
        sync_dir(&deleted);
        Ok(())
    }

    /// Recently deleted, newest first. A draft past `RETENTION_MS` is deleted for good on the way; a
    /// label or a time with no document is debris and removed; a document whose label is lost is
    /// listed as "Recovered draft", and one whose time is lost is given a fresh one.
    #[cfg(test)]
    pub fn deleted_list(&self, now_ms: u64) -> Result<Vec<DeletedEntry>, AppError> {
        Ok(self.deleted_list_expiring(now_ms)?.0)
    }

    /// `deleted_list`, and the ids it deleted for good on the way, so what else was kept for those
    /// drafts (their connections) goes too, as after `purge`.
    pub fn deleted_list_expiring(
        &self,
        now_ms: u64,
    ) -> Result<(Vec<DeletedEntry>, Vec<String>), AppError> {
        let _held = lock(&self.guard);
        let mut expired = Vec::new();
        let deleted = self.deleted_dir();
        let read_dir = match fs::read_dir(&deleted) {
            Ok(read_dir) => read_dir,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok((Vec::new(), Vec::new())),
            Err(e) => return Err(AppError::from_io(&e, Verb::Open, Subject::RecoveryCopy)),
        };
        let mut ids = BTreeSet::new();
        for entry in read_dir.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') && (name.contains(".dctmp-") || name.contains(PURGING)) {
                let _ = fs::remove_file(entry.path());
                continue;
            }
            let stem = name
                .strip_suffix(".draftcanvas")
                .or_else(|| name.strip_suffix(STAMP_SUFFIX))
                .or_else(|| name.strip_suffix(".json"));
            if let Some(id) = stem.filter(|s| is_quick_id(s)) {
                ids.insert(id.to_string());
            }
        }

        let mut entries = Vec::new();
        for id in ids {
            let data = deleted.join(format!("{id}.draftcanvas"));
            if !fs::metadata(&data).is_ok_and(|m| m.is_file()) {
                remove_entry_files(&deleted, &id)?;
                continue;
            }
            let stamp_path = deleted.join(format!("{id}{STAMP_SUFFIX}"));
            let stamp = read_small(&stamp_path)
                .and_then(|b| serde_json::from_slice::<Deleted>(&b).ok())
                .filter(|s| s.v == VERSION && s.id == id);
            let deleted_at_ms = match stamp {
                Some(stamp) => stamp.deleted_at_ms,
                None => {
                    // Losing the time must not lose the draft: it starts its 30 days now.
                    if let Ok(bytes) = serde_json::to_vec(&Deleted {
                        v: VERSION,
                        id: id.clone(),
                        deleted_at_ms: now_ms,
                    }) {
                        let _ = write_private_together(
                            &deleted,
                            &[(&stamp_path, &bytes)],
                            Subject::RecoveryCopy,
                        );
                    }
                    now_ms
                }
            };
            let expires_at_ms = deleted_at_ms.saturating_add(RETENTION_MS);
            if expires_at_ms <= now_ms {
                remove_entry_files(&deleted, &id)?;
                expired.push(id);
                continue;
            }
            let title = read_small(&deleted.join(format!("{id}.json")))
                .and_then(|b| serde_json::from_slice::<Meta>(&b).ok())
                .filter(|m| m.v == VERSION && m.id == id)
                .map_or_else(|| RECOVERED_TITLE.to_string(), |m| m.title);
            entries.push(DeletedEntry {
                id,
                title,
                deleted_at_ms,
                expires_at_ms,
            });
        }
        entries.sort_by(|a, b| {
            b.deleted_at_ms
                .cmp(&a.deleted_at_ms)
                .then_with(|| a.id.cmp(&b.id))
        });
        Ok((entries, expired))
    }

    /// Puts a deleted draft back where `list` finds it, and says the id it has there: its own, or a
    /// new one when a draft already has that id (the label is rewritten to match, as `list` asks).
    /// The label goes first and the document last, as in `trash`.
    pub fn restore(&self, id: &str) -> Result<String, AppError> {
        quick(id)?;
        let _held = lock(&self.guard);
        let deleted = self.deleted_dir();
        let data = deleted.join(format!("{id}.draftcanvas"));
        if !fs::metadata(&data).is_ok_and(|m| m.is_file()) {
            return Err(gone());
        }
        let taken = |id: &str| {
            fs::symlink_metadata(self.data_path(id)).is_ok()
                || fs::symlink_metadata(self.meta_path(id)).is_ok()
        };
        let mut to = id.to_string();
        while taken(&to) {
            to = new_quick_id();
        }
        fs::create_dir_all(&self.dir).map_err(io_err)?;
        let label = deleted.join(format!("{id}.json"));
        if to == id {
            rename_quiet(&label, &self.meta_path(&to))?;
        } else if let Some(mut meta) = read_small(&label)
            .and_then(|b| serde_json::from_slice::<Meta>(&b).ok())
            .filter(|m| m.v == VERSION && m.id == id)
        {
            meta.id = to.clone();
            let bytes = serde_json::to_vec_pretty(&meta).map_err(|_| AppError::internal())?;
            write_private_together(
                &self.dir,
                &[(&self.meta_path(&to), &bytes)],
                Subject::RecoveryCopy,
            )?;
        }
        fs::rename(&data, self.data_path(&to)).map_err(io_err)?;
        sync_dir(&self.dir);
        remove_entry_files(&deleted, id)?;
        sync_dir(&deleted);
        Ok(to)
    }

    /// Deletes a draft in Recently deleted for good, and says whether there was one. The document is
    /// first renamed to a name of purge's own: whoever moves it first (a restore, or this) has it,
    /// and a draft restored meanwhile is left alone.
    pub fn purge(&self, id: &str) -> Result<bool, AppError> {
        quick(id)?;
        let _held = lock(&self.guard);
        let deleted = self.deleted_dir();
        let claimed = deleted.join(format!(".{id}{PURGING}{}", uuid::Uuid::new_v4().simple()));
        let existed = match fs::rename(deleted.join(format!("{id}.draftcanvas")), &claimed) {
            Ok(()) => true,
            Err(e) if e.kind() == io::ErrorKind::NotFound => false,
            Err(e) => return Err(io_err(e)),
        };
        if existed {
            fs::remove_file(&claimed).map_err(io_err)?;
        }
        remove_entry_files(&deleted, id)?;
        Ok(existed)
    }
}

/// Recently deleted lives inside the recovery folder, out of `list`'s sight (older builds list only
/// the top folder too).
const DELETED_DIR: &str = "deleted";
const STAMP_SUFFIX: &str = ".deleted.json";
const PURGING: &str = ".purging-";
/// How long a deleted draft is kept: 30 days.
pub const RETENTION_MS: u64 = 30 * 24 * 60 * 60 * 1000;
/// A label or a time is a few hundred bytes; anything far larger is not one this build wrote.
const MAX_SMALL_FILE: u64 = 1024 * 1024;

/// When a draft was deleted: `<id>.deleted.json` beside it in `deleted/`.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Deleted {
    v: u32,
    id: String,
    deleted_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeletedEntry {
    pub id: String,
    pub title: String,
    pub deleted_at_ms: u64,
    pub expires_at_ms: u64,
}

fn is_quick_id(id: &str) -> bool {
    id.starts_with("q_") && is_valid_id(id)
}

/// Only a quick draft goes to Recently deleted: a named file's copy belongs to that file.
fn quick(id: &str) -> Result<&str, AppError> {
    if is_quick_id(id) {
        Ok(id)
    } else {
        Err(AppError::invalid_handle())
    }
}

fn new_quick_id() -> String {
    format!("q_{}", uuid::Uuid::new_v4())
}

fn gone() -> AppError {
    AppError::new(ErrorKind::NotFound, "That draft no longer exists.")
}

fn io_err(e: io::Error) -> AppError {
    AppError::from_io(&e, Verb::Save, Subject::RecoveryCopy)
}

/// A rename where the source not being there is not an error: the label is optional.
fn rename_quiet(from: &Path, to: &Path) -> Result<(), AppError> {
    match fs::rename(from, to) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(io_err(e)),
    }
}

/// Every file in `dir` that is `id`'s (`<id>.…`, or a temp `.<id>.…`).
fn remove_entry_files(dir: &Path, id: &str) -> Result<(), AppError> {
    let read_dir = match fs::read_dir(dir) {
        Ok(read_dir) => read_dir,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(io_err(e)),
    };
    let own = format!("{id}.");
    let own_temp = format!(".{id}.");
    for entry in read_dir.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(&own) || name.starts_with(&own_temp) {
            match fs::remove_file(entry.path()) {
                Ok(()) => {}
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => return Err(io_err(e)),
            }
        }
    }
    Ok(())
}

/// A regular file of at most `MAX_SMALL_FILE` bytes, or nothing.
fn read_small(path: &Path) -> Option<Vec<u8>> {
    use std::io::Read;
    let file = fs::File::open(path).ok()?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(MAX_SMALL_FILE + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 <= MAX_SMALL_FILE).then_some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::{tempdir, TempDir};

    const Q1: &str = "q_3f2b8c1e-9d4a-4c55-8a1b-0e7f6d5c4b3a";
    const Q2: &str = "q_00000000-0000-4000-8000-000000000002";
    const F1: &str = "f_11111111-2222-4333-8444-555555555555";

    fn fixture() -> (TempDir, Recovery) {
        let dir = tempdir().unwrap();
        let recovery = Recovery::new(dir.path());
        (dir, recovery)
    }

    fn file_origin() -> StoredOrigin {
        StoredOrigin::File {
            path: "/w/payment-flow.draftcanvas".into(),
            base_stamp: "v1:1:2:abc".into(),
        }
    }

    #[test]
    fn write_list_read_discard() {
        let (dir, recovery) = fixture();
        assert!(recovery.list().unwrap().is_empty());

        recovery
            .write(Q1, StoredOrigin::Quick, "Sketch", b"{\"a\":1}", 100)
            .unwrap();
        recovery
            .write(F1, file_origin(), "payment-flow", b"{\"b\":2}", 200)
            .unwrap();

        let entries = recovery.list().unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(
            entries[0],
            Entry {
                id: F1.into(),
                origin: file_origin(),
                title: "payment-flow".into(),
                updated_at: 200,
                bytes: 7
            }
        );
        assert_eq!(
            entries[1],
            Entry {
                id: Q1.into(),
                origin: StoredOrigin::Quick,
                title: "Sketch".into(),
                updated_at: 100,
                bytes: 7
            }
        );
        assert_eq!(recovery.read(Q1).unwrap(), "{\"a\":1}");

        recovery.discard(Q1).unwrap();
        assert!(!dir
            .path()
            .join("recovery")
            .join(format!("{Q1}.draftcanvas"))
            .exists());
        assert!(!dir
            .path()
            .join("recovery")
            .join(format!("{Q1}.json"))
            .exists());
        assert_eq!(recovery.list().unwrap().len(), 1);
        recovery.discard(Q1).unwrap();
        assert_eq!(recovery.read(Q1).err().unwrap().kind, ErrorKind::NotFound);
    }

    #[test]
    fn a_second_write_replaces_the_first() {
        let (_dir, recovery) = fixture();
        recovery
            .write(Q1, StoredOrigin::Quick, "one", b"111", 1)
            .unwrap();
        recovery
            .write(Q1, StoredOrigin::Quick, "two", b"22", 2)
            .unwrap();
        let entries = recovery.list().unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(
            (
                entries[0].title.as_str(),
                entries[0].bytes,
                entries[0].updated_at
            ),
            ("two", 2, 2)
        );
        assert_eq!(recovery.read(Q1).unwrap(), "22");
    }

    #[test]
    fn the_label_file_has_the_documented_shape() {
        let (dir, recovery) = fixture();
        recovery
            .write(Q1, StoredOrigin::Quick, "Sketch", b"{}", 5)
            .unwrap();
        recovery.write(F1, file_origin(), "pf", b"{}", 6).unwrap();
        let read = |id: &str| -> serde_json::Value {
            serde_json::from_slice(
                &fs::read(dir.path().join("recovery").join(format!("{id}.json"))).unwrap(),
            )
            .unwrap()
        };
        assert_eq!(
            read(Q1),
            json!({"v": 1, "id": Q1, "origin": {"kind": "quick"}, "title": "Sketch", "updatedAt": 5, "bytes": 2})
        );
        assert_eq!(
            read(F1),
            json!({"v": 1, "id": F1, "origin": {"kind": "file", "path": "/w/payment-flow.draftcanvas", "baseStamp": "v1:1:2:abc"}, "title": "pf", "updatedAt": 6, "bytes": 2})
        );
    }

    #[test]
    fn a_document_without_a_label_is_offered_as_a_recovered_draft() {
        let (dir, recovery) = fixture();
        recovery
            .write(Q1, file_origin(), "named", b"{}", 5)
            .unwrap();
        fs::remove_file(dir.path().join("recovery").join(format!("{Q1}.json"))).unwrap();
        let entries = recovery.list().unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].origin, StoredOrigin::Quick);
        assert_eq!(entries[0].title, "Recovered draft");
        assert_eq!(entries[0].bytes, 2);
        assert!(entries[0].updated_at > 0);
        assert_eq!(recovery.read(Q1).unwrap(), "{}");
    }

    #[test]
    fn a_corrupt_label_is_treated_like_a_missing_one() {
        let (dir, recovery) = fixture();
        recovery
            .write(Q1, StoredOrigin::Quick, "t", b"{}", 5)
            .unwrap();
        fs::write(
            dir.path().join("recovery").join(format!("{Q1}.json")),
            "not json",
        )
        .unwrap();
        assert_eq!(recovery.list().unwrap()[0].title, "Recovered draft");
    }

    #[test]
    fn a_label_without_a_document_is_deleted() {
        let (dir, recovery) = fixture();
        recovery
            .write(Q1, StoredOrigin::Quick, "t", b"{}", 5)
            .unwrap();
        fs::remove_file(
            dir.path()
                .join("recovery")
                .join(format!("{Q1}.draftcanvas")),
        )
        .unwrap();
        assert!(recovery.list().unwrap().is_empty());
        assert!(!dir
            .path()
            .join("recovery")
            .join(format!("{Q1}.json"))
            .exists());
    }

    #[test]
    fn listing_is_newest_first_and_clears_crash_debris() {
        let (dir, recovery) = fixture();
        recovery
            .write(Q1, StoredOrigin::Quick, "old", b"1", 10)
            .unwrap();
        recovery
            .write(Q2, StoredOrigin::Quick, "new", b"2", 20)
            .unwrap();
        let debris = dir
            .path()
            .join("recovery")
            .join(format!(".{Q1}.draftcanvas.dctmp-99-abcd1234"));
        fs::write(&debris, "half").unwrap();
        fs::write(dir.path().join("recovery").join("notes.txt"), "not ours").unwrap();
        let titles: Vec<String> = recovery
            .list()
            .unwrap()
            .into_iter()
            .map(|e| e.title)
            .collect();
        assert_eq!(titles, ["new", "old"]);
        assert!(!debris.exists());
        assert!(
            dir.path().join("recovery").join("notes.txt").exists(),
            "files that aren't ours are left alone"
        );
    }

    #[test]
    fn discard_takes_every_file_of_the_entry_and_nothing_else() {
        let (dir, recovery) = fixture();
        recovery
            .write(Q1, StoredOrigin::Quick, "a", b"1", 1)
            .unwrap();
        recovery
            .write(Q2, StoredOrigin::Quick, "b", b"2", 2)
            .unwrap();
        let stray = dir.path().join("recovery").join(format!("{Q1}.old.json"));
        fs::write(&stray, "x").unwrap();
        recovery.discard(Q1).unwrap();
        assert!(!stray.exists());
        assert_eq!(recovery.list().unwrap().len(), 1);
        assert_eq!(recovery.read(Q2).unwrap(), "2");
    }

    #[test]
    fn ids_must_be_exactly_the_generated_shape() {
        for good in [Q1, Q2, F1] {
            assert!(is_valid_id(good), "{good}");
        }
        for bad in [
            "",
            "q_",
            "../../etc/passwd",
            "q_../../etc/passwd-0000-0000-0000-000000",
            "x_3f2b8c1e-9d4a-4c55-8a1b-0e7f6d5c4b3a",
            "Q_3f2b8c1e-9d4a-4c55-8a1b-0e7f6d5c4b3a",
            "q-3f2b8c1e-9d4a-4c55-8a1b-0e7f6d5c4b3a",
            "q_3F2B8C1E-9D4A-4C55-8A1B-0E7F6D5C4B3A",
            "q_3f2b8c1e-9d4a-4c55-8a1b-0e7f6d5c4b3",
            "q_3f2b8c1e-9d4a-4c55-8a1b-0e7f6d5c4b3aa",
            "q_3f2b8c1e-9d4a-4c55-8a1b-0e7f6d5c4b3/",
            "q_3f2b8c1e-9d4a-4c55-8a1b-0e7f6d5c4b\\a",
        ] {
            assert!(!is_valid_id(bad), "{bad}");
        }
    }

    #[test]
    fn a_bad_id_is_refused_by_every_operation() {
        let (dir, recovery) = fixture();
        for bad in ["../../evil", "q_x", ""] {
            assert_eq!(
                recovery
                    .write(bad, StoredOrigin::Quick, "t", b"{}", 1)
                    .err()
                    .unwrap()
                    .kind,
                ErrorKind::InvalidHandle
            );
            assert_eq!(
                recovery.read(bad).err().unwrap().kind,
                ErrorKind::InvalidHandle
            );
            assert_eq!(
                recovery.discard(bad).err().unwrap().kind,
                ErrorKind::InvalidHandle
            );
        }
        assert!(
            !dir.path().join("recovery").exists(),
            "a refused write creates nothing"
        );
    }

    const DAY: u64 = 24 * 60 * 60 * 1000;

    fn deleted(dir: &TempDir) -> PathBuf {
        dir.path().join("recovery").join("deleted")
    }

    #[test]
    fn trash_list_and_restore_keep_the_text_byte_for_byte() {
        let (dir, recovery) = fixture();
        let text = "{\"a\":\"\u{e9}\\n\"}\r\n  ";
        recovery
            .write(Q1, StoredOrigin::Quick, "Sketch", text.as_bytes(), 100)
            .unwrap();
        recovery
            .write(Q2, StoredOrigin::Quick, "Other", b"2", 200)
            .unwrap();
        recovery.trash(Q1, 5_000).unwrap();

        let home: Vec<String> = recovery.list().unwrap().into_iter().map(|e| e.id).collect();
        assert_eq!(home, [Q2], "a deleted draft is not on Home");
        assert!(!dir
            .path()
            .join("recovery")
            .join(format!("{Q1}.json"))
            .exists());
        assert_eq!(
            recovery.deleted_list(6_000).unwrap(),
            [DeletedEntry {
                id: Q1.into(),
                title: "Sketch".into(),
                deleted_at_ms: 5_000,
                expires_at_ms: 5_000 + RETENTION_MS,
            }]
        );

        assert_eq!(recovery.restore(Q1).unwrap(), Q1);
        assert!(recovery.deleted_list(6_000).unwrap().is_empty());
        assert_eq!(recovery.read(Q1).unwrap(), text);
        let back = recovery.list().unwrap();
        let entry = back.iter().find(|e| e.id == Q1).unwrap();
        assert_eq!((entry.title.as_str(), entry.updated_at), ("Sketch", 100));
        assert!(
            fs::read_dir(deleted(&dir)).unwrap().next().is_none(),
            "nothing of it is left in Recently deleted"
        );
    }

    #[test]
    fn deleted_drafts_are_newest_first() {
        let (_dir, recovery) = fixture();
        recovery
            .write(Q1, StoredOrigin::Quick, "one", b"1", 1)
            .unwrap();
        recovery
            .write(Q2, StoredOrigin::Quick, "two", b"2", 2)
            .unwrap();
        recovery.trash(Q2, 10).unwrap();
        recovery.trash(Q1, 20).unwrap();
        let ids: Vec<String> = recovery
            .deleted_list(30)
            .unwrap()
            .into_iter()
            .map(|e| e.id)
            .collect();
        assert_eq!(ids, [Q1, Q2]);
    }

    #[test]
    fn restoring_over_a_draft_with_the_same_id_gives_it_a_new_one() {
        let (_dir, recovery) = fixture();
        recovery
            .write(Q1, StoredOrigin::Quick, "Deleted", b"old", 1)
            .unwrap();
        recovery.trash(Q1, 10).unwrap();
        recovery
            .write(Q1, StoredOrigin::Quick, "Newer", b"new", 2)
            .unwrap();
        let id = recovery.restore(Q1).unwrap();
        assert_ne!(id, Q1);
        assert!(is_valid_id(&id) && id.starts_with("q_"), "{id}");
        assert_eq!(recovery.read(&id).unwrap(), "old");
        assert_eq!(recovery.read(Q1).unwrap(), "new");
        let entries = recovery.list().unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(
            entries.iter().find(|e| e.id == id).unwrap().title,
            "Deleted",
            "the label is rewritten under the new id, so it still names the draft"
        );
    }

    #[test]
    fn purge_deletes_for_good_and_does_nothing_after_a_restore() {
        let (dir, recovery) = fixture();
        recovery
            .write(Q1, StoredOrigin::Quick, "a", b"1", 1)
            .unwrap();
        recovery
            .write(Q2, StoredOrigin::Quick, "b", b"2", 2)
            .unwrap();
        recovery.trash(Q1, 10).unwrap();
        recovery.trash(Q2, 10).unwrap();

        recovery.restore(Q1).unwrap();
        assert!(
            !recovery.purge(Q1).unwrap(),
            "restored meanwhile: nothing to purge"
        );
        assert_eq!(recovery.read(Q1).unwrap(), "1");

        assert!(recovery.purge(Q2).unwrap());
        assert!(!recovery.purge(Q2).unwrap());
        assert!(recovery.deleted_list(20).unwrap().is_empty());
        assert!(fs::read_dir(deleted(&dir)).unwrap().next().is_none());
        assert_eq!(
            recovery.restore(Q2).err().unwrap().kind,
            ErrorKind::NotFound
        );
    }

    #[test]
    fn drafts_past_thirty_days_are_deleted_while_listing() {
        let (dir, recovery) = fixture();
        recovery
            .write(Q1, StoredOrigin::Quick, "old", b"1", 1)
            .unwrap();
        recovery
            .write(Q2, StoredOrigin::Quick, "new", b"2", 2)
            .unwrap();
        recovery.trash(Q1, 0).unwrap();
        recovery.trash(Q2, 10 * DAY).unwrap();
        let ids: Vec<String> = recovery
            .deleted_list(30 * DAY - 1)
            .unwrap()
            .into_iter()
            .map(|e| e.id)
            .collect();
        assert_eq!(ids, [Q2, Q1], "still inside 30 days");
        let (entries, expired) = recovery.deleted_list_expiring(30 * DAY).unwrap();
        let ids: Vec<String> = entries.into_iter().map(|e| e.id).collect();
        assert_eq!(ids, [Q2]);
        assert_eq!(expired, [Q1], "said, so what was kept for it goes too");
        assert!(!deleted(&dir).join(format!("{Q1}.draftcanvas")).exists());
        assert!(!deleted(&dir).join(format!("{Q1}{STAMP_SUFFIX}")).exists());
    }

    #[test]
    fn crash_debris_in_recently_deleted_is_handled_like_lists() {
        let (dir, recovery) = fixture();
        recovery
            .write(Q1, StoredOrigin::Quick, "t1", b"1", 1)
            .unwrap();
        recovery
            .write(Q2, StoredOrigin::Quick, "t2", b"2", 2)
            .unwrap();
        recovery.trash(Q1, 10).unwrap();
        recovery.trash(Q2, 10).unwrap();
        let d = deleted(&dir);
        // Q1: the document is gone, its label and time are debris.
        fs::remove_file(d.join(format!("{Q1}.draftcanvas"))).unwrap();
        // Q2: label and time lost, the document is still offered.
        fs::write(d.join(format!("{Q2}.json")), "not json").unwrap();
        fs::remove_file(d.join(format!("{Q2}{STAMP_SUFFIX}"))).unwrap();
        let temp = d.join(format!(".{Q2}.draftcanvas.dctmp-1-abcd"));
        let purging = d.join(format!(".{Q2}{PURGING}0123"));
        fs::write(&temp, "half").unwrap();
        fs::write(&purging, "x").unwrap();
        fs::write(d.join("notes.txt"), "not ours").unwrap();

        let listed = recovery.deleted_list(500).unwrap();
        assert_eq!(
            listed,
            [DeletedEntry {
                id: Q2.into(),
                title: "Recovered draft".into(),
                deleted_at_ms: 500,
                expires_at_ms: 500 + RETENTION_MS,
            }]
        );
        assert!(!d.join(format!("{Q1}.json")).exists());
        assert!(!d.join(format!("{Q1}{STAMP_SUFFIX}")).exists());
        assert!(!temp.exists() && !purging.exists());
        assert!(
            d.join("notes.txt").exists(),
            "files that aren't ours are left alone"
        );
        assert_eq!(
            recovery.deleted_list(900).unwrap()[0].deleted_at_ms,
            500,
            "the fresh time was kept"
        );
        assert_eq!(recovery.restore(Q2).unwrap(), Q2);
        assert_eq!(recovery.read(Q2).unwrap(), "2");
    }

    #[test]
    fn a_trash_that_stopped_before_the_document_moved_leaves_it_on_home() {
        let (dir, recovery) = fixture();
        recovery
            .write(Q1, StoredOrigin::Quick, "t", b"1", 1)
            .unwrap();
        recovery.trash(Q1, 10).unwrap();
        // As if the document's move had not happened: it is back at the top, label already moved.
        fs::rename(
            deleted(&dir).join(format!("{Q1}.draftcanvas")),
            dir.path()
                .join("recovery")
                .join(format!("{Q1}.draftcanvas")),
        )
        .unwrap();
        assert_eq!(recovery.list().unwrap()[0].id, Q1);
        assert!(recovery.deleted_list(20).unwrap().is_empty());
        assert!(fs::read_dir(deleted(&dir)).unwrap().next().is_none());
    }

    #[test]
    fn only_quick_drafts_go_to_recently_deleted_and_bad_ids_are_refused() {
        let (_dir, recovery) = fixture();
        recovery.write(F1, file_origin(), "pf", b"{}", 1).unwrap();
        for bad in [
            "../../evil",
            "q_x",
            "",
            F1,
            "q_../../etc/passwd-0000-0000-0000-000000",
        ] {
            assert_eq!(
                recovery.trash(bad, 1).err().unwrap().kind,
                ErrorKind::InvalidHandle,
                "{bad}"
            );
            assert_eq!(
                recovery.restore(bad).err().unwrap().kind,
                ErrorKind::InvalidHandle
            );
            assert_eq!(
                recovery.purge(bad).err().unwrap().kind,
                ErrorKind::InvalidHandle
            );
        }
        assert_eq!(recovery.read(F1).unwrap(), "{}");
        assert_eq!(
            recovery.trash(Q1, 1).err().unwrap().kind,
            ErrorKind::NotFound
        );
    }

    #[test]
    fn an_oversized_snapshot_is_refused_before_anything_is_written() {
        let (dir, recovery) = fixture();
        let err = recovery
            .write(
                Q1,
                StoredOrigin::Quick,
                "t",
                &vec![b'a'; MAX_DOC_BYTES as usize + 1],
                1,
            )
            .err()
            .unwrap();
        assert_eq!(err.kind, ErrorKind::TooLarge);
        assert!(!dir.path().join("recovery").exists());
    }
}
