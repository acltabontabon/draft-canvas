//! `library/meta.json`: which document each library entry is, and what a person decided about it.
//! This is the one file in the library that cannot be made again, so it is handled like settings and
//! more carefully: every change is a read, a change and a whole new file swapped in, under an
//! exclusive lock on `meta.lock` held from the read to the swap, so a second process (or a second
//! store in this one) never writes over a change it did not read.
//!
//! The file is the app's own and is still read as hostile: a size cap before it is parsed, a version,
//! and every id, path and string checked. A file this build cannot read, or one a newer build wrote,
//! is left exactly as it is and the library is read-only until the app starts again: replacing it
//! with an empty store would lose every pin, collection and title in it. An unreadable one is also
//! copied aside once, so it survives whatever happens to it next.

use super::{CoverageState, Policy, UserMeta};
use crate::docio::write_private;
use crate::errors::{AppError, ErrorKind, Subject, Verb};
use crate::sources::cache::bounded;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

pub const VERSION: u32 = 1;
/// The most of `meta.json` that is read. A hundred thousand entries fit well inside it.
pub const MAX_META_BYTES: u64 = 64 * 1024 * 1024;
pub const MAX_ENTRIES: usize = 100_000;
pub const MAX_COLLECTIONS: usize = 500;
pub const MAX_TITLE_CHARS: usize = 200;
pub const MAX_COLLECTION_NAME_CHARS: usize = 80;
pub const MAX_EDITED_DAYS: usize = 14;
pub const MAX_DISMISSED: usize = 64;
/// Keys a person dismissed a suggestion by, and collection ids: the page's own short names.
pub const MAX_KEY_CHARS: usize = 64;
/// Folders a cut-off scan left to walk first next time.
pub const MAX_PENDING_DIRS: usize = 512;
const MAX_PATH_BYTES: usize = 4096;
/// `metadata.id` is the page's own (`d_…`, a UUID); anything far longer is not one.
pub const MAX_DOCUMENT_ID_CHARS: usize = 200;

const META_FILE: &str = "meta.json";
const LOCK_FILE: &str = "meta.lock";
/// What `write_private` names its temp file for `meta.json`: one left behind is from a write that
/// never reached its swap, and nobody else writes here while the lock is held.
const TEMP_PREFIX: &str = ".meta.json.dctmp-";
const ASIDE_PREFIX: &str = "meta.json.unreadable-";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    pub v: u32,
    /// Raised by every write. A stamp in the file (`pinned`, a collection) is the `seq` of the write
    /// that made it, so "later" means later in lock order, whatever the clocks say.
    pub seq: u64,
    /// Mixed into every content hash kept here, so the file cannot confirm a guess at a diagram.
    pub salt: String,
    /// The derived cache's epoch: raised when it is cleared, so a record worked out before cannot
    /// be put back.
    pub epoch: u64,
    #[serde(default)]
    pub roots: BTreeMap<String, RootRec>,
    #[serde(default)]
    pub entries: BTreeMap<String, EntryRec>,
    #[serde(default)]
    pub collections: BTreeMap<String, Collection>,
    #[serde(default)]
    pub folios: BTreeMap<String, Folio>,
    /// Whatever a later build of the same version added, kept as it was.
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

impl Meta {
    fn fresh() -> Self {
        Self {
            v: VERSION,
            seq: 0,
            salt: uuid::Uuid::new_v4().simple().to_string(),
            epoch: 0,
            roots: BTreeMap::new(),
            entries: BTreeMap::new(),
            collections: BTreeMap::new(),
            folios: BTreeMap::new(),
            extra: serde_json::Map::new(),
        }
    }

    /// Whether anything a person decided hangs on `id`: its own metadata, or a folio naming it.
    pub fn has_meta(&self, id: &str) -> bool {
        self.entries.get(id).is_some_and(|e| !e.meta.is_empty())
            || self
                .folios
                .values()
                .any(|f| f.entry.as_deref() == Some(id) || f.cover.as_deref() == Some(id))
    }
}

/// One root: a linked project folder (keyed by its canonical path) or `drafts`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RootRec {
    /// Raised whenever what was derived from the root may no longer be trusted (its policy changed,
    /// it was forgotten): a cache write for an older generation is refused.
    pub generation: u64,
    #[serde(default)]
    pub policy: Policy,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_complete: Option<u64>,
    /// Folders the last scan did not reach or finish: the next one carries on with them alone.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pending: Vec<String>,
    /// Folders too deep to enter, found since the last scan that started from the top.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub deep: Vec<String>,
    /// How the last scan ended and how many diagrams it listed, for a listing that walks nothing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<CoverageState>,
    #[serde(default)]
    pub listed: u32,
    /// When a scan first found the folder out of reach; its derived records go after 30 days.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unavailable_since: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryRec {
    pub binding: Binding,
    #[serde(default)]
    pub meta: UserMeta,
}

/// Where an entry's document is and how it was last seen. Rust's only: the page never sees a path.
/// An entry with neither `path` nor `draft` is unavailable; what it was is kept, so a move can be
/// recognised and its metadata stays.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Binding {
    /// Canonical and absolute.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    /// A quick draft's recovery id (`q_…`): a draft is bound by its copy, not by where that lives.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub draft: Option<String>,
    /// The quick draft an unavailable entry was bound to, so a draft put back from Recently deleted
    /// (`Library::draft_restored`) is this entry again. Never set while bound.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub was_draft: Option<String>,
    /// A draft's title, or the file name an unavailable entry last had.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub document_id: Option<String>,
    /// Device and inode, or volume serial and file index.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_id: Option<(u64, u64)>,
    /// Salted SHA-256 of the raw bytes last read; absent until the file has been read once.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hash: Option<String>,
    /// Length and modification time in nanoseconds, as last listed or read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stat: Option<(u64, u64)>,
}

impl Binding {
    pub fn bound(&self) -> bool {
        self.path.is_some() || self.draft.is_some()
    }

    /// Whether the document has been read here at least once.
    pub fn read(&self) -> bool {
        self.hash.is_some()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub name: String,
    pub seq: u64,
    /// A saved search: the collection lists what this finds instead of what was put in it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rule: Option<SavedSearch>,
}

/// What a saved search finds: words, the projects it is held to and how recent. Checked by
/// `SavedSearch::is_plausible` wherever one comes in; the page does the finding.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(rename = "LibrarySavedSearch")]
pub struct SavedSearch {
    pub query: String,
    pub projects: Vec<String>,
    pub range: String,
}

pub const MAX_RULE_QUERY: usize = 200;
pub const MAX_RULE_PROJECTS: usize = 50;
const RANGES: [&str; 5] = ["any", "today", "week", "month", "older"];

impl SavedSearch {
    pub fn is_plausible(&self) -> bool {
        self.query.chars().count() <= MAX_RULE_QUERY
            && !self.query.chars().any(char::is_control)
            && self.projects.len() <= MAX_RULE_PROJECTS
            && self
                .projects
                .iter()
                .all(|p| p.chars().count() <= 512 && !p.chars().any(char::is_control))
            && RANGES.contains(&self.range.as_str())
    }
}

/// A project's folio: the diagram it opens on and the one on its cover.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Folio {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entry: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    pub seq: u64,
}

/// `e_` and 32 lowercase hex digits: the only entry ids Rust makes.
pub fn is_entry_id(id: &str) -> bool {
    id.len() == 34
        && id.starts_with("e_")
        && id[2..]
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn new_entry_id() -> String {
    format!("e_{}", uuid::Uuid::new_v4().simple())
}

/// A page-made key (collection id, dismissed suggestion): short, printable, no spaces.
pub fn is_key(key: &str) -> bool {
    !key.is_empty()
        && key.chars().count() <= MAX_KEY_CHARS
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':'))
}

/// A name a person typed: trimmed, not empty, no control characters, no longer than `most`.
pub fn plain_text(text: &str, most: usize) -> bool {
    !text.trim().is_empty() && text.chars().count() <= most && !text.chars().any(char::is_control)
}

fn is_hex(text: &str, len: usize) -> bool {
    text.len() == len && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn is_hash(text: &str) -> bool {
    is_hex(text, 64)
}

/// A folder a scan left unfinished, as it named it: plain names joined by `/`, or `""` for the root.
pub fn is_rel_dir(rel: &str) -> bool {
    rel.is_empty()
        || (rel.len() <= MAX_PATH_BYTES
            && rel.split('/').all(|name| {
                !name.is_empty() && name != "." && name != ".." && !name.contains('\\')
            }))
}

fn plausible_path(path: &str) -> bool {
    path.len() <= MAX_PATH_BYTES && Path::new(path).is_absolute() && !path.contains('\0')
}

fn plausible_root(key: &str) -> bool {
    key == super::DRAFTS || plausible_path(key)
}

/// Every id, path and string the way this build writes them, or the file is not read as one.
fn plausible(meta: &Meta) -> bool {
    let binding = |b: &Binding| {
        b.path.as_deref().is_none_or(plausible_path)
            && b.draft
                .as_deref()
                .is_none_or(|d| d.starts_with("q_") && crate::recovery::is_valid_id(d))
            && b.was_draft
                .as_deref()
                .is_none_or(|d| d.starts_with("q_") && crate::recovery::is_valid_id(d))
            && b.title
                .as_deref()
                .is_none_or(|t| t.chars().count() <= MAX_TITLE_CHARS)
            && b.document_id
                .as_deref()
                .is_none_or(|d| !d.is_empty() && d.chars().count() <= MAX_DOCUMENT_ID_CHARS)
            && b.hash.as_deref().is_none_or(is_hash)
    };
    let user = |m: &UserMeta| {
        m.collections.len() <= MAX_COLLECTIONS
            && m.collections.keys().all(|k| is_key(k))
            && m.manual_title
                .as_ref()
                .is_none_or(|t| plain_text(&t.text, MAX_TITLE_CHARS))
            && m.edited_days.len() <= MAX_EDITED_DAYS
            && m.dismissed.len() <= MAX_DISMISSED
            && m.dismissed.iter().all(|k| is_key(k))
    };
    meta.v == VERSION
        && is_hex(&meta.salt, 32)
        && meta.entries.len() <= MAX_ENTRIES
        && meta
            .entries
            .iter()
            .all(|(id, e)| is_entry_id(id) && binding(&e.binding) && user(&e.meta))
        && meta.collections.len() <= MAX_COLLECTIONS
        && meta.collections.iter().all(|(id, c)| {
            is_key(id)
                && plain_text(&c.name, MAX_COLLECTION_NAME_CHARS)
                && c.rule.as_ref().is_none_or(SavedSearch::is_plausible)
        })
        && meta.roots.iter().all(|(key, r)| {
            plausible_root(key)
                && r.pending.len() <= MAX_PENDING_DIRS
                && r.deep.len() <= MAX_PENDING_DIRS
                && r.pending.iter().chain(&r.deep).all(|rel| is_rel_dir(rel))
        })
        && meta.folios.iter().all(|(key, f)| {
            plausible_root(key)
                && f.entry.as_deref().is_none_or(is_entry_id)
                && f.cover.as_deref().is_none_or(is_entry_id)
        })
}

/// Why the store is read-only for this session.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Refused {
    Newer,
    Unreadable,
}

pub struct Store {
    dir: PathBuf,
    /// Set once the file was found unreadable or newer, and never cleared while the app runs: the
    /// file is not looked at again until it starts over.
    read_only: AtomicBool,
}

/// The store, locked, with what its file holds. Dropping it releases the lock without writing.
pub struct Held {
    /// Held for as long as this value lives; the OS releases the lock when it is closed.
    _lock: File,
    file: PathBuf,
    pub meta: Meta,
}

impl Held {
    /// What the store holds, the lock let go without writing.
    pub fn into_meta(self) -> Meta {
        self.meta
    }

    /// The `seq` the next commit writes: what a change made now is stamped with.
    pub fn next_seq(&self) -> u64 {
        self.meta.seq + 1
    }

    /// Writes the store, swapped in whole, and releases the lock. Returns the new `seq`.
    pub fn commit(mut self) -> Result<u64, AppError> {
        self.meta.seq += 1;
        let bytes = serde_json::to_vec(&self.meta).map_err(|_| AppError::internal())?;
        // Written past the cap, it would be refused on the next read and the store go read-only.
        if bytes.len() as u64 > MAX_META_BYTES {
            return Err(AppError::new(
                ErrorKind::TooLarge,
                "The library has grown too large to save another change.",
            ));
        }
        write_private(&self.file, &bytes, Subject::Preferences)?;
        Ok(self.meta.seq)
    }
}

fn read_only_error() -> AppError {
    AppError::new(
        ErrorKind::ReadOnly,
        "Draft Canvas left the library's own file as it found it (a newer version wrote it, or it \
         couldn't be read), so pins, collections and titles can't be changed until Draft Canvas \
         starts again.",
    )
}

impl Store {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            read_only: AtomicBool::new(false),
        }
    }

    #[cfg(test)]
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Whether there is a store yet: before the library is first used, a rename has nothing to carry
    /// and no folder is made for it.
    pub fn exists(&self) -> bool {
        self.dir.join(META_FILE).exists()
    }

    pub fn is_read_only(&self) -> bool {
        self.read_only.load(Ordering::SeqCst)
    }

    /// Locks the store and reads it. Refused, with nothing touched, while the store is read-only.
    pub fn hold(&self) -> Result<Held, AppError> {
        if self.is_read_only() {
            return Err(read_only_error());
        }
        let io_err = |e: io::Error| AppError::from_io(&e, Verb::Save, Subject::Preferences);
        crate::originals::private_folder(&self.dir).map_err(io_err)?;
        let lock = open_lock(&self.dir.join(LOCK_FILE)).map_err(io_err)?;
        lock.lock().map_err(io_err)?;
        self.sweep_temps();
        let file = self.dir.join(META_FILE);
        let meta = match self.load(&file) {
            Ok(meta) => meta,
            Err(Some(refused)) => {
                if refused == Refused::Unreadable {
                    self.set_aside(&file);
                }
                self.read_only.store(true, Ordering::SeqCst);
                return Err(read_only_error());
            }
            Err(None) => {
                return Err(AppError::new(
                    ErrorKind::Io,
                    "Draft Canvas couldn't read the library's own file.",
                ))
            }
        };
        Ok(Held {
            _lock: lock,
            file,
            meta,
        })
    }

    /// A temp file left by a write that never reached its swap: the lock is held, so nobody is
    /// still writing it.
    fn sweep_temps(&self) {
        let Ok(read_dir) = fs::read_dir(&self.dir) else {
            return;
        };
        for entry in read_dir.flatten() {
            if entry.file_name().to_string_lossy().starts_with(TEMP_PREFIX) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }

    /// The store, a fresh one when there is no file, `Err(Some(_))` when the file is one to leave
    /// alone, and `Err(None)` when it could not be read at all (tried again next time).
    fn load(&self, file: &Path) -> Result<Meta, Option<Refused>> {
        let len = match fs::metadata(file) {
            Ok(meta) => meta.len(),
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Meta::fresh()),
            Err(_) => return Err(None),
        };
        if len > MAX_META_BYTES {
            return Err(Some(Refused::Unreadable));
        }
        let bytes = bounded(file, MAX_META_BYTES).ok_or(None)?;
        match serde_json::from_slice::<Meta>(&bytes) {
            Ok(meta) if meta.v > VERSION => Err(Some(Refused::Newer)),
            Ok(meta) if plausible(&meta) => Ok(meta),
            Ok(_) => Err(Some(Refused::Unreadable)),
            Err(_) => {
                // A newer build may have changed more than its fields; its version still says so.
                #[derive(Deserialize)]
                struct Version {
                    v: u64,
                }
                match serde_json::from_slice::<Version>(&bytes) {
                    Ok(version) if version.v > u64::from(VERSION) => Err(Some(Refused::Newer)),
                    _ => Err(Some(Refused::Unreadable)),
                }
            }
        }
    }

    /// A copy of an unreadable file, once: the file itself is left where it is, byte for byte.
    fn set_aside(&self, file: &Path) {
        let already = fs::read_dir(&self.dir).is_ok_and(|read_dir| {
            read_dir
                .flatten()
                .any(|e| e.file_name().to_string_lossy().starts_with(ASIDE_PREFIX))
        });
        if !already {
            let aside = self
                .dir
                .join(format!("{ASIDE_PREFIX}{}", yyyymmdd(crate::util::now_ms())));
            let _ = fs::copy(file, aside);
        }
    }
}

#[cfg(unix)]
fn open_lock(path: &Path) -> io::Result<File> {
    use std::os::unix::fs::OpenOptionsExt;
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .open(path)
}

#[cfg(windows)]
fn open_lock(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)
}

/// The UTC date of `ms`, as `yyyymmdd` (the civil-from-days conversion, proleptic Gregorian).
pub fn yyyymmdd(ms: u64) -> String {
    let days = (ms / 86_400_000) as i64 + 719_468;
    let era = days.div_euclid(146_097);
    let doe = days.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}{month:02}{day:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_are_civil() {
        assert_eq!(yyyymmdd(0), "19700101");
        assert_eq!(yyyymmdd(951_782_400_000), "20000229");
        assert_eq!(yyyymmdd(1_798_761_599_000), "20261231");
    }

    #[test]
    fn entry_ids_are_only_what_rust_makes() {
        assert!(is_entry_id(&new_entry_id()));
        for id in [
            "",
            "e_",
            "e_ABCDEF0123456789abcdef0123456789",
            "x_0123456789abcdef0123456789abcdef",
        ] {
            assert!(!is_entry_id(id), "{id}");
        }
    }

    /// The keys the page makes (`titleKey`, `duplicateKey`, `relatedKey`, `newCollectionId`): the
    /// same examples `tests/library/organize.test.ts` checks. One refused fails the whole patch.
    #[test]
    fn page_made_keys_are_keys() {
        for key in [
            "title:93e4367018db66a3279c8fa4c00eb9a6",
            "dup:2d711642b726b04401627ca9fbac32f5c8530fb1",
            "rel:e_0123456789abcdef0123456789abcdef",
            "c_0123456789abcdef0123456789abcdef",
        ] {
            assert!(is_key(key), "{key}");
        }
        // What the page made before: a name as it is, and the whole content hash.
        for key in [
            "title:Orders → Payments · Ünïcode",
            "title:Auth / Token",
            "dup:2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881",
        ] {
            assert!(!is_key(key), "{key}");
        }
    }
}
