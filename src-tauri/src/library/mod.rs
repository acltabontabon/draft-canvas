//! The desktop library: which diagrams there are in the linked project folders and among the app's
//! own drafts, and what a person decided about each (pins, archive, collections, titles, folios).
//!
//! An entry (`e_…`) is minted here the first time a document is seen at a place, and everything a
//! person decides is kept against it, never against a path. A place keeps its entry only while the
//! file there is the same document (`metadata.id`): a different document at a known path is a new
//! entry, and the old one becomes unavailable with its metadata intact. A move is recognised only on
//! evidence (the same id and the same bytes or the same file), from exactly one place to exactly
//! one other; anything less is left for a person, never guessed. The app's own renames and moves
//! carry the entry with them (`file_moved`, `draft_saved`).
//!
//! The page sees handles and project-relative paths, never a path of its own to hand back: files
//! are listed by the project walk (`project::walk`) and read here, in bounded batches, through
//! `grants::resolve_in_root`. What the page works out of the text comes back to `cache.rs`.

pub mod cache;
pub mod store;
#[cfg(test)]
mod tests;

use crate::commands::peek::MAX_PEEK_BYTES;
use crate::errors::{AppError, ErrorKind};
use crate::grants::{resolve_in_root, Handle};
use crate::paths::doc_stem;
use crate::project::{walk, Limits, Walk};
use crate::recovery::{Recovery, StoredOrigin};
use crate::util::{hex, now_ms};
use cache::{plausible_revision, Record, Shards, MAX_RECORD_BYTES};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;
use store::{
    is_entry_id, is_key, is_rel_dir, new_entry_id, plain_text, Binding, Collection, EntryRec,
    Folio, Held, Meta, RootRec, SavedSearch, Store, MAX_COLLECTIONS, MAX_COLLECTION_NAME_CHARS,
    MAX_DISMISSED, MAX_DOCUMENT_ID_CHARS, MAX_EDITED_DAYS, MAX_ENTRIES, MAX_PENDING_DIRS,
    MAX_TITLE_CHARS,
};

/// The root of the app's own drafts, wherever a root's handle is asked for.
pub const DRAFTS: &str = "drafts";
/// The most ids one read answers, and the most text it hands over, whatever the page asks.
pub const MAX_BATCH_IDS: usize = 64;
pub const MAX_BATCH_TEXT: u64 = 8 * 1024 * 1024;
/// How long a root may be out of reach before what was derived from it is dropped.
const UNAVAILABLE_KEEP_MS: u64 = 30 * 24 * 60 * 60 * 1000;

impl Limits {
    /// A library scan: wider than Home's, since it is done once and then kept up incrementally.
    pub fn library() -> Self {
        Self {
            max_depth: 6,
            max_entries: 50_000,
            max_results: 10_000,
            max_duration: Duration::from_secs(3),
        }
    }
}

// --- the wire ------------------------------------------------------------------------------------

/// `full`: read and indexed. `namesOnly`: listed by name, never opened.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(rename = "LibraryPolicy")]
pub enum Policy {
    #[default]
    Full,
    NamesOnly,
}

/// How a scan ended. Only a folder listed to its end can say a diagram is gone: `partial` stopped at
/// a cap (its finished folders still count), `interrupted` ran out of time and concludes nothing,
/// `unavailable` could not reach the root at all.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(rename = "LibraryCoverageState")]
pub enum CoverageState {
    Complete,
    Partial,
    Interrupted,
    Unavailable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(rename = "LibraryCoverage")]
pub struct Coverage {
    pub state: CoverageState,
    pub listed: u32,
    /// Folders not listed to their end, project-relative (`""` is the root).
    pub truncated_dirs: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(rename = "LibraryRootState")]
pub struct RootState {
    /// A project's handle, or `drafts`.
    pub root: Handle,
    pub name: String,
    #[ts(type = "number")]
    pub generation: u64,
    pub policy: Policy,
    pub coverage: Coverage,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(rename = "LibraryLocation")]
pub struct Location {
    pub root: Handle,
    /// Project-relative, `/`-separated. Absent for a draft.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub rel_path: Option<String>,
    /// A draft's recovery id, which the page already uses to open it.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub draft: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[ts(rename = "LibraryStamp")]
pub struct Stamp {
    #[ts(type = "number")]
    pub seq: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[ts(rename = "LibraryTitle")]
pub struct ManualTitle {
    pub text: String,
    #[ts(type = "number")]
    pub seq: u64,
}

/// What a person decided about one entry. Stamps are the store's `seq` at the write that made them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
pub struct UserMeta {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub pinned: Option<Stamp>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub archived: Option<Stamp>,
    /// Collection id → the `seq` it was added at.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[ts(as = "Option<HashMap<String, f64>>", optional)]
    pub collections: BTreeMap<String, u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub manual_title: Option<ManualTitle>,
    /// Milliseconds since 1970.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, as = "Option<f64>")]
    pub opened_at: Option<u64>,
    /// Days since 1970 (UTC) it was edited on, oldest first, the latest fourteen.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<u32>>", optional)]
    pub edited_days: Vec<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<String>>", optional)]
    pub dismissed: Vec<String>,
}

impl UserMeta {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[ts(rename = "LibraryDerived")]
pub struct Derived {
    pub revision: String,
    #[ts(type = "unknown")]
    pub record: serde_json::Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
pub struct DeskEntry {
    pub id: String,
    /// Every linked root it is under; empty when it is unavailable.
    pub locations: Vec<Location>,
    /// The file's name without `.draftcanvas`, or the draft's title.
    pub name: String,
    #[ts(type = "number")]
    pub mtime_ms: u64,
    #[ts(type = "number")]
    pub size: u64,
    /// What a derived record must have been made from to be current (`len:mtime_ns`); empty when
    /// nothing has been listed.
    pub revision: String,
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub document_id: Option<String>,
    pub meta: UserMeta,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub derived: Option<Derived>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(rename = "LibraryCollection")]
pub struct CollectionInfo {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub rule: Option<SavedSearch>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(rename = "LibraryFolio")]
pub struct FolioInfo {
    pub root: Handle,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub entry: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub cover: Option<String>,
    pub pinned: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
pub struct LibraryListing {
    pub read_only: bool,
    #[ts(type = "number")]
    pub epoch: u64,
    #[ts(type = "number")]
    pub seq: u64,
    pub roots: Vec<RootState>,
    pub entries: Vec<DeskEntry>,
    pub collections: Vec<CollectionInfo>,
    pub folios: Vec<FolioInfo>,
}

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
pub struct ScanDelta {
    pub root: Handle,
    #[ts(type = "number")]
    pub generation: u64,
    pub coverage: Coverage,
    pub added: Vec<DeskEntry>,
    /// Listed with another length or time than before: worth reading again, and listed here as they
    /// are now, so a page that kept the old one never shows an older date or reads for a revision
    /// that is gone.
    pub changed: Vec<DeskEntry>,
    pub unavailable: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(rename = "LibraryReadOutcome")]
pub enum ReadOutcome {
    Ok,
    Oversize,
    Unreadable,
    Gone,
    NamesOnly,
    Stale,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(rename = "LibraryRebound")]
pub struct Rebound {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(rename = "LibraryReplaced")]
pub struct Replaced {
    pub old: String,
    pub new: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(rename = "LibraryReadItem")]
pub struct ReadItem {
    /// The id that was asked about.
    pub id: String,
    pub outcome: ReadOutcome,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub revision: Option<String>,
    /// A move was recognised: the text is `to`'s, and `from` (never seen before this read) is gone.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub rebound: Option<Rebound>,
    /// Another document took the place: `old` is unavailable, the text is `new`'s.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub replaced: Option<Replaced>,
}

#[derive(Debug, Clone, Deserialize, ts_rs::TS)]
#[serde(deny_unknown_fields)]
#[ts(rename = "LibraryCacheRecord")]
pub struct CacheRecordIn {
    pub id: String,
    pub revision: String,
    #[ts(type = "unknown")]
    pub record: serde_json::Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(rename = "LibraryCachePut")]
pub struct CachePut {
    pub stored: u32,
    /// The root's generation or the cache's epoch moved on since the job began: nothing was kept.
    pub stale: bool,
}

/// One change to what a person decided. Applied together, in order, in one write.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, ts_rs::TS)]
#[serde(
    tag = "op",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
#[ts(rename = "LibraryPatch")]
pub enum Patch {
    Pin {
        entry: String,
    },
    Unpin {
        entry: String,
    },
    Archive {
        entry: String,
    },
    Unarchive {
        entry: String,
    },
    AddTo {
        entry: String,
        collection: String,
    },
    RemoveFrom {
        entry: String,
        collection: String,
    },
    SetTitle {
        entry: String,
        text: Option<String>,
    },
    Opened {
        entry: String,
    },
    Edited {
        entry: String,
    },
    Dismiss {
        entry: String,
        key: String,
    },
    CreateCollection {
        id: String,
        name: String,
        /// A saved search (`SavedSearch`), when the collection is one.
        #[serde(default)]
        #[ts(optional)]
        rule: Option<SavedSearch>,
    },
    RenameCollection {
        id: String,
        name: String,
    },
    /// Also takes every entry out of it.
    DeleteCollection {
        id: String,
    },
    SetFolio {
        root: Handle,
        #[serde(default, deserialize_with = "present")]
        #[ts(optional)]
        entry: Option<Option<String>>,
        #[serde(default, deserialize_with = "present")]
        #[ts(optional)]
        cover: Option<Option<String>>,
        #[serde(default)]
        #[ts(optional)]
        pinned: Option<bool>,
    },
}

/// A field that is there, `null` or not, as opposed to one left out.
fn present<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(deserializer).map(Some)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(rename = "LibraryMetaUpdated")]
pub struct MetaUpdated {
    #[ts(type = "number")]
    pub seq: u64,
    pub read_only: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(rename = "LibraryCleared")]
pub struct Cleared {
    #[ts(type = "number")]
    pub epoch: u64,
}

// --- roots ---------------------------------------------------------------------------------------

/// A project folder on the person's list, as the library names it.
#[derive(Debug, Clone)]
pub struct Linked {
    /// Canonical.
    pub path: String,
    pub handle: Handle,
    pub name: String,
}

/// The root a command is about.
#[derive(Debug, Clone)]
pub enum Root {
    Project(Linked),
    Drafts,
}

impl Root {
    fn key(&self) -> &str {
        match self {
            Root::Project(linked) => &linked.path,
            Root::Drafts => DRAFTS,
        }
    }

    fn handle(&self) -> Handle {
        match self {
            Root::Project(linked) => linked.handle.clone(),
            Root::Drafts => DRAFTS.to_string(),
        }
    }
}

/// `path` relative to `root`, `/`-separated, when it is inside it.
fn rel_under(root: &str, path: &str) -> Option<String> {
    let rel = Path::new(path).strip_prefix(root).ok()?;
    let names: Vec<&str> = rel
        .components()
        .map(|c| c.as_os_str().to_str())
        .collect::<Option<_>>()?;
    (!names.is_empty()).then(|| names.join("/"))
}

/// `rel` (from a walk, `/`-separated) under `root`, spelled the way the OS spells paths.
fn join_rel(root: &str, rel: &str) -> String {
    let mut path = PathBuf::from(root);
    path.extend(rel.split('/'));
    path.to_string_lossy().into_owned()
}

/// The most restrictive policy of the linked roots a file is under.
fn policy_of(meta: &Meta, linked: &[Linked], path: &str) -> Policy {
    let names_only = linked.iter().any(|root| {
        rel_under(&root.path, path).is_some()
            && meta
                .roots
                .get(&root.path)
                .is_some_and(|r| r.policy == Policy::NamesOnly)
    });
    if names_only {
        Policy::NamesOnly
    } else {
        Policy::Full
    }
}

fn revision_of(stat: Option<(u64, u64)>) -> String {
    stat.map(|(len, mtime_ns)| format!("{len}:{mtime_ns}"))
        .unwrap_or_default()
}

fn capped(text: &str, most: usize) -> String {
    text.chars().take(most).collect()
}

/// The entry no longer has a place. What it was stays, for a move to be recognised by.
fn unbind(binding: &mut Binding) {
    if binding.title.is_none() {
        binding.title = binding
            .path
            .as_deref()
            .map(|p| capped(&doc_stem(Path::new(p)), MAX_TITLE_CHARS));
    }
    binding.path = None;
    if let Some(draft) = binding.draft.take() {
        binding.was_draft = Some(draft);
    }
}

fn coverage_of(rec: &RootRec) -> Coverage {
    Coverage {
        state: rec.state.unwrap_or(CoverageState::Partial),
        listed: rec.listed,
        // Never scanned: nothing of it is known yet.
        truncated_dirs: if rec.state.is_none() {
            vec![String::new()]
        } else {
            rec.pending.iter().chain(&rec.deep).cloned().collect()
        },
    }
}

fn root_state(meta: &Meta, root: &Root) -> RootState {
    let rec = meta.roots.get(root.key()).cloned().unwrap_or_default();
    RootState {
        root: root.handle(),
        name: match root {
            Root::Project(linked) => linked.name.clone(),
            Root::Drafts => "Drafts".to_string(),
        },
        generation: rec.generation,
        policy: rec.policy,
        coverage: coverage_of(&rec),
    }
}

fn locations(binding: &Binding, linked: &[Linked]) -> Vec<Location> {
    if let Some(draft) = &binding.draft {
        return vec![Location {
            root: DRAFTS.to_string(),
            rel_path: None,
            draft: Some(draft.clone()),
        }];
    }
    let Some(path) = &binding.path else {
        return Vec::new();
    };
    linked
        .iter()
        .filter_map(|root| {
            Some(Location {
                root: root.handle.clone(),
                rel_path: Some(rel_under(&root.path, path)?),
                draft: None,
            })
        })
        .collect()
}

fn desk_entry(id: &str, rec: &EntryRec, linked: &[Linked], derived: Option<Derived>) -> DeskEntry {
    let locations = locations(&rec.binding, linked);
    let name = match (&rec.binding.path, &rec.binding.title) {
        (Some(path), _) => doc_stem(Path::new(path)),
        (None, Some(title)) => title.clone(),
        (None, None) => String::new(),
    };
    let (size, mtime_ns) = rec.binding.stat.unwrap_or_default();
    DeskEntry {
        id: id.to_string(),
        available: !locations.is_empty(),
        locations,
        name,
        mtime_ms: mtime_ns / 1_000_000,
        size,
        revision: revision_of(rec.binding.stat),
        document_id: rec.binding.document_id.clone(),
        meta: rec.meta.clone(),
        derived,
    }
}

/// Whether a file is held by a project on the list now. A path no listed folder holds is a place
/// nothing lists any more: its folder was renamed (a case-only rename is one on macOS), moved and
/// linked again from where it went, or disconnected.
fn placed(binding: &Binding, linked: &[Linked]) -> bool {
    binding.path.as_deref().is_some_and(|path| {
        linked
            .iter()
            .any(|root| Path::new(path).starts_with(&root.path))
    })
}

/// Not where anything lists it: unbound, or bound to a path no listed project holds. Such an entry is
/// as unavailable as one a walk unbound, and is looked for in the same ways (`relink`, `make_room`),
/// though it stays bound so that a project taken off the list and added again finds it where it was.
fn unplaced(binding: &Binding, linked: &[Linked]) -> bool {
    binding.draft.is_none() && !placed(binding, linked)
}

/// Room for one more entry: unavailable entries nobody decided anything about go first. Never one
/// with metadata, and never an available one: past that, nothing new is added.
fn make_room(meta: &mut Meta, linked: &[Linked]) -> bool {
    if meta.entries.len() < MAX_ENTRIES {
        return true;
    }
    let spare: Vec<String> = meta
        .entries
        .iter()
        .filter(|(_, e)| unplaced(&e.binding, linked) && e.meta.is_empty())
        .map(|(id, _)| id.clone())
        .filter(|id| !meta.has_meta(id))
        .take(meta.entries.len() + 1 - MAX_ENTRIES)
        .collect();
    for id in spare {
        meta.entries.remove(&id);
    }
    meta.entries.len() < MAX_ENTRIES
}

/// Whether a walk proves `rel` (a file) is not there: the folder it was in was listed to its end, or
/// a folder above it was and the way down is gone. A folder cut off, skipped or unreadable proves
/// nothing about what is in it.
fn walk_proves_gone(walk: &Walk, rel: &str) -> bool {
    let mut child = rel;
    loop {
        let parent = child.rfind('/').map_or("", |at| &child[..at]);
        if walk.complete.contains(parent) {
            return child == rel || !walk.seen_dirs.contains(child);
        }
        if parent.is_empty() {
            return false;
        }
        child = parent;
    }
}

// --- reading -------------------------------------------------------------------------------------

/// What a read made of a file's `metadata.id`, from as little of its JSON as will say.
enum Ident {
    /// Not JSON at all: half-written, or not a diagram. Says nothing about which document it is.
    Malformed,
    Id(Option<String>),
}

fn ident(text: &str) -> Ident {
    #[derive(Deserialize)]
    struct Head {
        format: Option<serde_json::Value>,
        metadata: Option<serde_json::Value>,
    }
    let Ok(head) = serde_json::from_str::<Head>(text) else {
        return Ident::Malformed;
    };
    let id = (head.format.as_ref().and_then(|f| f.as_str()) == Some("draft-canvas"))
        .then(|| head.metadata?.get("id")?.as_str().map(str::to_string))
        .flatten()
        .filter(|id| !id.is_empty() && id.chars().count() <= MAX_DOCUMENT_ID_CHARS);
    Ident::Id(id)
}

/// What one read found, before it is held against the store.
struct Reading {
    id: String,
    /// The place it was bound to when the read was planned: if that moved, the read is stale.
    place: Place,
    result: Result<Bytes, ReadOutcome>,
}

#[derive(Clone, PartialEq, Eq)]
enum Place {
    Path(String),
    Draft(String),
}

struct Bytes {
    text: Option<String>,
    oversize: bool,
    hash: String,
    file_id: Option<(u64, u64)>,
    stat: (u64, u64),
}

fn salted(salt: &str, bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(salt.as_bytes());
    hasher.update(bytes);
    hex(hasher.finalize().as_slice())
}

fn mtime_ns(meta: &std::fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos() as u64)
}

/// Text of a diagram's bytes, a byte-order mark taken off as `read_document` does.
fn text_of(bytes: Vec<u8>) -> Option<String> {
    let mut text = String::from_utf8(bytes).ok()?;
    if text.starts_with('\u{feff}') {
        text.drain(..'\u{feff}'.len_utf8());
    }
    Some(text)
}

/// Reads one file of a project, opened only by its place in the root and only if its real path is
/// the one bound. `budget` is what the batch may still hand over.
fn read_file(root: &str, path: &str, salt: &str, budget: u64) -> Result<Bytes, ReadOutcome> {
    let Some(rel) = rel_under(root, path) else {
        return Err(ReadOutcome::Gone);
    };
    let canonical = resolve_in_root(Path::new(root), &rel).map_err(|e| match e.kind {
        ErrorKind::NotFound => ReadOutcome::Gone,
        _ => ReadOutcome::Unreadable,
    })?;
    // A link now stands where the file was: whatever it names is not what was bound.
    if canonical != Path::new(path) {
        return Err(ReadOutcome::Unreadable);
    }
    let file = std::fs::File::open(&canonical).map_err(|_| ReadOutcome::Unreadable)?;
    let before = file.metadata().map_err(|_| ReadOutcome::Unreadable)?;
    if !before.is_file() {
        return Err(ReadOutcome::Unreadable);
    }
    let file_id = crate::docio::file_id(&file, &canonical);
    if before.len() > MAX_PEEK_BYTES {
        return Ok(Bytes {
            text: None,
            oversize: true,
            hash: String::new(),
            file_id,
            stat: (before.len(), mtime_ns(&before)),
        });
    }
    if before.len() > budget {
        return Err(ReadOutcome::Stale);
    }
    let mut bytes = Vec::with_capacity(before.len() as usize);
    (&file)
        .take(MAX_PEEK_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| ReadOutcome::Unreadable)?;
    // Taken after the read, so the revision belongs to the bytes just read.
    let after = file.metadata().map_err(|_| ReadOutcome::Unreadable)?;
    let stat = (bytes.len() as u64, mtime_ns(&after));
    if bytes.len() as u64 > MAX_PEEK_BYTES {
        return Ok(Bytes {
            text: None,
            oversize: true,
            hash: String::new(),
            file_id,
            stat,
        });
    }
    let hash = salted(salt, &bytes);
    Ok(Bytes {
        text: text_of(bytes),
        oversize: false,
        hash,
        file_id,
        stat,
    })
}

// --- the library ---------------------------------------------------------------------------------

pub struct Library {
    pub store: Store,
    shards: Shards,
}

/// Nothing to say about a root yet.
fn empty_listing(linked: &[Linked], read_only: bool) -> LibraryListing {
    let meta = &Meta {
        v: store::VERSION,
        seq: 0,
        salt: String::new(),
        epoch: 0,
        roots: BTreeMap::new(),
        entries: BTreeMap::new(),
        collections: BTreeMap::new(),
        folios: BTreeMap::new(),
        extra: serde_json::Map::new(),
    };
    LibraryListing {
        read_only,
        epoch: 0,
        seq: 0,
        roots: roots_of(linked)
            .iter()
            .map(|root| root_state(meta, root))
            .collect(),
        entries: Vec::new(),
        collections: Vec::new(),
        folios: Vec::new(),
    }
}

fn roots_of(linked: &[Linked]) -> Vec<Root> {
    linked
        .iter()
        .cloned()
        .map(Root::Project)
        .chain(std::iter::once(Root::Drafts))
        .collect()
}

/// The handle a folio's root (a canonical path, or `drafts`) is known by now.
fn handle_of(linked: &[Linked], key: &str) -> Option<Handle> {
    if key == DRAFTS {
        return Some(DRAFTS.to_string());
    }
    linked
        .iter()
        .find(|root| root.path == key)
        .map(|root| root.handle.clone())
}

impl Library {
    pub fn new(local_data_dir: &Path) -> Self {
        Self {
            store: Store::new(local_data_dir.join("library")),
            shards: Shards::new(local_data_dir.join("library-cache")),
        }
    }

    /// Everything the library knows, from its own files alone: nothing is walked or read.
    pub fn list(&self, linked: &[Linked]) -> Result<LibraryListing, AppError> {
        let held = match self.store.hold() {
            Ok(held) => held,
            Err(_) if self.store.is_read_only() => return Ok(empty_listing(linked, true)),
            Err(e) => return Err(e),
        };
        // A root out of reach for a month: what was derived from it goes; what a person decided stays.
        let now = now_ms();
        for (key, rec) in &held.meta.roots {
            if rec
                .unavailable_since
                .is_some_and(|since| now.saturating_sub(since) > UNAVAILABLE_KEEP_MS)
            {
                self.shards.remove(key);
            }
        }
        let meta = held.into_meta();
        let roots = roots_of(linked);
        let shards: Vec<(String, cache::Shard)> = roots
            .iter()
            .map(|root| {
                let generation = meta.roots.get(root.key()).map_or(0, |r| r.generation);
                let key = root.key().to_string();
                let shard = self.shards.load(&key, generation, meta.epoch);
                (key, shard)
            })
            .collect();
        let derived_of = |id: &str, binding: &Binding| {
            let keys: Vec<&str> = match (&binding.draft, &binding.path) {
                (Some(_), _) => vec![DRAFTS],
                (None, Some(path)) => linked
                    .iter()
                    .filter(|root| rel_under(&root.path, path).is_some())
                    .map(|root| root.path.as_str())
                    .collect(),
                (None, None) => Vec::new(),
            };
            shards
                .iter()
                .filter(|(key, _)| keys.contains(&key.as_str()))
                .find_map(|(_, shard)| shard.records.get(id))
                .map(|r| Derived {
                    revision: r.revision.clone(),
                    record: r.record.clone(),
                })
        };
        let entries = meta
            .entries
            .iter()
            .filter_map(|(id, rec)| {
                let entry = desk_entry(id, rec, linked, derived_of(id, &rec.binding));
                (entry.available || meta.has_meta(id)).then_some(entry)
            })
            .collect();
        let mut collections: Vec<(&String, &Collection)> = meta.collections.iter().collect();
        collections.sort_by_key(|(id, c)| (c.seq, id.as_str()));
        Ok(LibraryListing {
            read_only: false,
            epoch: meta.epoch,
            seq: meta.seq,
            roots: roots.iter().map(|root| root_state(&meta, root)).collect(),
            entries,
            collections: collections
                .into_iter()
                .map(|(id, c)| CollectionInfo {
                    id: id.clone(),
                    name: c.name.clone(),
                    rule: c.rule.clone(),
                })
                .collect(),
            folios: meta
                .folios
                .iter()
                .filter_map(|(key, f)| {
                    Some(FolioInfo {
                        root: handle_of(linked, key)?,
                        entry: f.entry.clone(),
                        cover: f.cover.clone(),
                        pinned: f.pinned,
                    })
                })
                .collect(),
        })
    }

    /// Lists a root and brings the bindings up to date with it: new places get entries, changed ones
    /// are said, and places a listing proves empty make their entries unavailable.
    pub fn scan(
        &self,
        linked: &[Linked],
        root: &Root,
        recovery: &Recovery,
        limits: &Limits,
    ) -> Result<ScanDelta, AppError> {
        match root {
            Root::Project(project) => {
                // The walk can take seconds: the lock is not held across it.
                let pending = {
                    let held = self.store.hold()?;
                    held.meta
                        .roots
                        .get(&project.path)
                        .map(|r| r.pending.clone())
                        .unwrap_or_default()
                };
                let walked = walk(Path::new(&project.path), limits, &pending);
                let held = self.store.hold()?;
                let resumed = !pending.is_empty();
                self.apply_walk(held, linked, root, &project.path, walked.ok(), resumed)
            }
            Root::Drafts => {
                // Listed with the store held, not before it: every change of a draft (`draft_restored`,
                // `draft_saved`, `draft_discarded`) takes the store after changing the recovery folder, so
                // a listing taken first could be older than a change that landed before this applies, and
                // would unbind the entry of a draft that was just put back.
                let held = self.store.hold()?;
                let drafts = recovery.list().ok();
                self.apply_drafts(held, linked, drafts)
            }
        }
    }

    fn apply_walk(
        &self,
        mut held: Held,
        linked: &[Linked],
        root: &Root,
        root_path: &str,
        walked: Option<Walk>,
        resumed: bool,
    ) -> Result<ScanDelta, AppError> {
        let before = held.meta.clone();
        let meta = &mut held.meta;
        let mut added = Vec::new();
        let mut changed = Vec::new();
        let mut unavailable = Vec::new();
        let now = now_ms();
        let coverage = match walked {
            None => {
                // Out of reach: nothing is concluded from it.
                let rec = meta.roots.entry(root_path.to_string()).or_default();
                rec.state = Some(CoverageState::Unavailable);
                rec.unavailable_since.get_or_insert(now);
                Coverage {
                    state: CoverageState::Unavailable,
                    listed: 0,
                    truncated_dirs: rec.pending.clone(),
                }
            }
            Some(walk) => {
                let mut by_path: HashMap<String, String> = meta
                    .entries
                    .iter()
                    .filter_map(|(id, e)| Some((e.binding.path.clone()?, id.clone())))
                    .collect();
                let mut full = false;
                let mut listed = HashSet::with_capacity(walk.found.len());
                for found in &walk.found {
                    let path = join_rel(root_path, &found.file.rel_path);
                    let stat = (found.file.size, found.mtime_ns);
                    listed.insert(path.clone());
                    if let Some(id) = by_path.get(&path) {
                        let binding = &mut meta.entries.get_mut(id).expect("indexed").binding;
                        if binding.stat != Some(stat) {
                            binding.stat = Some(stat);
                            changed.push(id.clone());
                        }
                        if found.file_id.is_some() {
                            binding.file_id = found.file_id;
                        }
                        continue;
                    }
                    if !make_room(meta, linked) {
                        full = true;
                        continue;
                    }
                    let id = new_entry_id();
                    meta.entries.insert(
                        id.clone(),
                        EntryRec {
                            binding: Binding {
                                path: Some(path.clone()),
                                file_id: found.file_id,
                                stat: Some(stat),
                                ..Binding::default()
                            },
                            meta: Default::default(),
                        },
                    );
                    by_path.insert(path, id.clone());
                    added.push(id);
                }
                // Gone only where the walk proves it, and never from a walk the clock stopped.
                if !walk.timed_out {
                    for (id, entry) in meta.entries.iter_mut() {
                        let Some(path) = &entry.binding.path else {
                            continue;
                        };
                        if listed.contains(path) {
                            continue;
                        }
                        if rel_under(root_path, path)
                            .is_some_and(|rel| walk_proves_gone(&walk, &rel))
                        {
                            unbind(&mut entry.binding);
                            unavailable.push(id.clone());
                        }
                    }
                    // What was moved here and read before the place it left was proven empty.
                    for (new, old) in rejoin(meta, &unavailable, linked) {
                        unavailable.retain(|id| *id != old);
                        unavailable.push(new);
                        changed.push(old);
                    }
                }
                let listed = walk.found.len() as u32;
                let rec = meta.roots.entry(root_path.to_string()).or_default();
                // A walk that carried on from the last keeps the too-deep folders that one found.
                let mut deep = if resumed {
                    std::mem::take(&mut rec.deep)
                } else {
                    Vec::new()
                };
                // A folder is kept as the store reads it back: a name this build would refuse (a backslash
                // is a name on macOS and Linux) written down would make the whole file unreadable, and the
                // library read-only until it was deleted by hand. What cannot be kept is not listed, and
                // says so, as one that did not fit does.
                let named = walk.deep.len() + walk.resume.len();
                let walk_deep: Vec<String> = walk
                    .deep
                    .into_iter()
                    .filter(|rel| is_rel_dir(rel))
                    .collect();
                let walk_resume: Vec<String> = walk
                    .resume
                    .into_iter()
                    .filter(|rel| is_rel_dir(rel))
                    .collect();
                if walk_deep.len() + walk_resume.len() != named {
                    full = true;
                }
                // Looked up in a set: a folder of thousands too deep to list is a long list to search for each.
                let mut known: HashSet<String> = deep.iter().cloned().collect();
                for rel in walk_deep {
                    if deep.len() >= MAX_PENDING_DIRS {
                        break;
                    }
                    if known.insert(rel.clone()) {
                        deep.push(rel);
                    }
                }
                deep.truncate(MAX_PENDING_DIRS);
                let mut pending = walk_resume;
                // More folders waiting than the store keeps: the ones that do not fit are never listed, so
                // the walk that finishes the rest has not seen the whole folder. The root itself is kept
                // as a folder left unfinished (`""`, which the store reads back), so coverage stays
                // partial until a walk from the top fits, instead of saying complete.
                let overflowed = pending.len() > MAX_PENDING_DIRS;
                pending.truncate(MAX_PENDING_DIRS);
                if overflowed && !deep.iter().any(String::is_empty) {
                    deep.truncate(MAX_PENDING_DIRS - 1);
                    deep.push(String::new());
                }
                let state = if walk.timed_out {
                    CoverageState::Interrupted
                } else if pending.is_empty() && deep.is_empty() && !full {
                    CoverageState::Complete
                } else {
                    CoverageState::Partial
                };
                rec.state = Some(state);
                rec.listed = listed;
                rec.pending = pending.clone();
                rec.deep = deep.clone();
                rec.unavailable_since = None;
                if state == CoverageState::Complete {
                    rec.last_complete = Some(now);
                }
                let mut truncated_dirs = pending;
                truncated_dirs.extend(deep);
                Coverage {
                    state,
                    listed,
                    truncated_dirs,
                }
            }
        };
        self.finish_scan(
            held,
            before,
            linked,
            root,
            coverage,
            added,
            changed,
            unavailable,
        )
    }

    fn apply_drafts(
        &self,
        mut held: Held,
        linked: &[Linked],
        drafts: Option<Vec<crate::recovery::Entry>>,
    ) -> Result<ScanDelta, AppError> {
        let before = held.meta.clone();
        let meta = &mut held.meta;
        let (mut added, mut changed, mut unavailable) = (Vec::new(), Vec::new(), Vec::new());
        let rec_key = DRAFTS.to_string();
        let coverage = match drafts {
            None => {
                let rec = meta.roots.entry(rec_key).or_default();
                rec.state = Some(CoverageState::Unavailable);
                Coverage {
                    state: CoverageState::Unavailable,
                    listed: 0,
                    truncated_dirs: Vec::new(),
                }
            }
            Some(drafts) => {
                // Quick drafts only: a snapshot of a named file is that file's, already listed there.
                let quick: Vec<_> = drafts
                    .into_iter()
                    .filter(|d| d.id.starts_with("q_") && d.origin == StoredOrigin::Quick)
                    .collect();
                let by_draft: HashMap<String, String> = meta
                    .entries
                    .iter()
                    .filter_map(|(id, e)| Some((e.binding.draft.clone()?, id.clone())))
                    .collect();
                let mut full = false;
                for draft in &quick {
                    let stat = (draft.bytes, draft.updated_at.saturating_mul(1_000_000));
                    let title = capped(&draft.title, MAX_TITLE_CHARS);
                    if let Some(id) = by_draft.get(&draft.id) {
                        let binding = &mut meta.entries.get_mut(id).expect("indexed").binding;
                        if binding.stat != Some(stat) || binding.title.as_ref() != Some(&title) {
                            binding.stat = Some(stat);
                            binding.title = Some(title);
                            changed.push(id.clone());
                        }
                        continue;
                    }
                    if !make_room(meta, linked) {
                        full = true;
                        continue;
                    }
                    let id = new_entry_id();
                    meta.entries.insert(
                        id.clone(),
                        EntryRec {
                            binding: Binding {
                                draft: Some(draft.id.clone()),
                                title: Some(title),
                                stat: Some(stat),
                                ..Binding::default()
                            },
                            meta: Default::default(),
                        },
                    );
                    added.push(id);
                }
                // The recovery folder is listed whole: a draft not in it was discarded.
                let present: HashSet<&str> = quick.iter().map(|d| d.id.as_str()).collect();
                for (id, entry) in meta.entries.iter_mut() {
                    if entry
                        .binding
                        .draft
                        .as_deref()
                        .is_some_and(|d| !present.contains(d))
                    {
                        unbind(&mut entry.binding);
                        unavailable.push(id.clone());
                    }
                }
                let state = if full {
                    CoverageState::Partial
                } else {
                    CoverageState::Complete
                };
                let rec = meta.roots.entry(rec_key).or_default();
                rec.state = Some(state);
                rec.listed = quick.len() as u32;
                if state == CoverageState::Complete {
                    rec.last_complete = Some(now_ms());
                }
                Coverage {
                    state,
                    listed: quick.len() as u32,
                    truncated_dirs: Vec::new(),
                }
            }
        };
        self.finish_scan(
            held,
            before,
            linked,
            &Root::Drafts,
            coverage,
            added,
            changed,
            unavailable,
        )
    }

    /// Writes the store only when the scan changed it: a scan that found everything as it was is
    /// the common case, and need not rewrite a hundred thousand entries.
    #[allow(clippy::too_many_arguments)]
    fn finish_scan(
        &self,
        held: Held,
        before: Meta,
        linked: &[Linked],
        root: &Root,
        coverage: Coverage,
        added: Vec<String>,
        changed: Vec<String>,
        unavailable: Vec<String>,
    ) -> Result<ScanDelta, AppError> {
        let generation = held.meta.roots.get(root.key()).map_or(0, |r| r.generation);
        let entries_of = |ids: &[String]| -> Vec<DeskEntry> {
            ids.iter()
                .filter_map(|id| Some(desk_entry(id, held.meta.entries.get(id)?, linked, None)))
                .collect()
        };
        let added = entries_of(&added);
        let changed = entries_of(&changed);
        let dirty = held.meta.roots != before.roots || held.meta.entries != before.entries;
        if dirty {
            held.commit()?;
        }
        Ok(ScanDelta {
            root: root.handle(),
            generation,
            coverage,
            added,
            changed,
            unavailable,
        })
    }

    /// Reads up to `MAX_BATCH_IDS` entries of one root and holds what was read against their
    /// bindings: a different document where one was bound is a new entry, and a first read may
    /// recognise a move. Ids past the caps are not answered; the page asks again.
    pub fn read_batch(
        &self,
        linked: &[Linked],
        root: &Root,
        generation: u64,
        ids: &[String],
        recovery: &Recovery,
    ) -> Result<Vec<ReadItem>, AppError> {
        let ids = &ids[..ids.len().min(MAX_BATCH_IDS)];
        let item = |id: &str, outcome| ReadItem {
            id: id.to_string(),
            outcome,
            text: None,
            revision: None,
            rebound: None,
            replaced: None,
        };
        let stale = |ids: &[String]| -> Vec<ReadItem> {
            ids.iter().map(|id| item(id, ReadOutcome::Stale)).collect()
        };

        // What to read, decided under the lock; read without it.
        let (plan, salt) = {
            let held = self.store.hold()?;
            let meta = &held.meta;
            if meta.roots.get(root.key()).map_or(0, |r| r.generation) != generation {
                return Ok(stale(ids));
            }
            let plan: Vec<Result<(String, Place), (String, ReadOutcome)>> = ids
                .iter()
                .map(|id| {
                    let entry = meta
                        .entries
                        .get(id)
                        .filter(|_| is_entry_id(id))
                        .ok_or_else(|| (id.clone(), ReadOutcome::Gone))?;
                    let place = match (root, &entry.binding.draft, &entry.binding.path) {
                        (Root::Drafts, Some(draft), _) => Place::Draft(draft.clone()),
                        (Root::Project(project), None, Some(path))
                            if rel_under(&project.path, path).is_some() =>
                        {
                            if policy_of(meta, linked, path) == Policy::NamesOnly {
                                return Err((id.clone(), ReadOutcome::NamesOnly));
                            }
                            Place::Path(path.clone())
                        }
                        _ => return Err((id.clone(), ReadOutcome::Gone)),
                    };
                    Ok((id.clone(), place))
                })
                .collect();
            (plan, meta.salt.clone())
        };

        let drafts: HashMap<String, crate::recovery::Entry> = match root {
            Root::Drafts => recovery
                .list()
                .unwrap_or_default()
                .into_iter()
                .map(|d| (d.id.clone(), d))
                .collect(),
            Root::Project(_) => HashMap::new(),
        };
        let mut budget = MAX_BATCH_TEXT;
        // By the position asked at, so the answer comes back in the order of the question.
        let mut answered: Vec<(usize, ReadItem)> = Vec::new();
        let mut reads = Vec::new();
        let mut read_at = Vec::new();
        for (at, planned) in plan.into_iter().enumerate() {
            let (id, place) = match planned {
                Ok(planned) => planned,
                Err((id, outcome)) => {
                    answered.push((at, item(&id, outcome)));
                    continue;
                }
            };
            let result = match (&place, root) {
                (Place::Path(path), Root::Project(project)) => {
                    read_file(&project.path, path, &salt, budget)
                }
                (Place::Draft(draft), _) => read_draft(recovery, &drafts, draft, &salt, budget),
                _ => Err(ReadOutcome::Gone),
            };
            // Over what the batch may still hand over: this and everything after it waits.
            if matches!(result, Err(ReadOutcome::Stale)) {
                answered.retain(|(earlier, _)| *earlier < at);
                break;
            }
            if let Ok(bytes) = &result {
                budget = budget.saturating_sub(bytes.text.as_ref().map_or(0, |t| t.len() as u64));
            }
            reads.push(Reading { id, place, result });
            read_at.push(at);
        }

        let mut held = self.store.hold()?;
        let items = if held.meta.roots.get(root.key()).map_or(0, |r| r.generation) != generation {
            let asked: Vec<String> = reads.iter().map(|r| r.id.clone()).collect();
            stale(&asked)
        } else {
            let before = held.meta.entries.clone();
            let items = settle(&mut held.meta, reads, linked);
            if held.meta.entries != before {
                held.commit()?;
            }
            items
        };
        answered.extend(read_at.into_iter().zip(items));
        answered.sort_by_key(|(at, _)| *at);
        Ok(answered.into_iter().map(|(_, item)| item).collect())
    }

    /// Keeps the page's derived records for a root, unless the root or the cache moved on since the
    /// job that made them began.
    pub fn cache_put(
        &self,
        linked: &[Linked],
        root: &Root,
        generation: u64,
        epoch: u64,
        records: Vec<CacheRecordIn>,
    ) -> Result<CachePut, AppError> {
        let held = self.store.hold()?;
        let meta = &held.meta;
        let rec = meta.roots.get(root.key()).cloned().unwrap_or_default();
        if rec.generation != generation || meta.epoch != epoch {
            return Ok(CachePut {
                stored: 0,
                stale: true,
            });
        }
        let belongs = |id: &str| {
            let Some(entry) = meta.entries.get(id) else {
                return false;
            };
            match (root, &entry.binding.draft, &entry.binding.path) {
                (Root::Drafts, Some(_), _) => true,
                (Root::Project(project), None, Some(path)) => {
                    rel_under(&project.path, path).is_some()
                        && policy_of(meta, linked, path) == Policy::Full
                }
                _ => false,
            }
        };
        let mut shard = self.shards.load(root.key(), generation, epoch);
        // Records of entries that went elsewhere or were dropped are no longer this root's.
        let before = shard.records.len();
        shard.records.retain(|id, _| belongs(id));
        shard.changed |= shard.records.len() != before;
        let now = now_ms();
        let mut stored = 0;
        for record in records {
            let fits =
                serde_json::to_vec(&record.record).is_ok_and(|b| b.len() <= MAX_RECORD_BYTES);
            if !fits || !plausible_revision(&record.revision) || !belongs(&record.id) {
                continue;
            }
            let record = Record {
                entry_id: record.id.clone(),
                revision: record.revision,
                generation,
                epoch,
                at: now,
                record: record.record,
            };
            if shard
                .records
                .get(&record.entry_id)
                .is_none_or(|r| r.revision != record.revision || r.record != record.record)
            {
                shard.records.insert(record.entry_id.clone(), record);
                shard.changed = true;
            }
            stored += 1;
        }
        self.shards.save(&mut shard)?;
        Ok(CachePut {
            stored,
            stale: false,
        })
    }

    /// Applies a person's changes, all or none, in one write.
    pub fn update(&self, linked: &[Linked], patches: Vec<Patch>) -> Result<MetaUpdated, AppError> {
        let mut held = self.store.hold()?;
        let seq = held.next_seq();
        for patch in patches {
            apply_patch(&mut held.meta, linked, seq, patch)?;
        }
        let seq = held.commit()?;
        Ok(MetaUpdated {
            seq,
            read_only: false,
        })
    }

    /// `full` or `namesOnly` for a project. Whatever was derived from it is dropped either way.
    pub fn set_policy(&self, root: &Root, policy: Policy) -> Result<RootState, AppError> {
        if matches!(root, Root::Drafts) {
            return Err(AppError::bad_request("a policy for drafts"));
        }
        let mut held = self.store.hold()?;
        let rec = held.meta.roots.entry(root.key().to_string()).or_default();
        rec.policy = policy;
        rec.generation += 1;
        self.shards.remove(root.key());
        let state = root_state(&held.meta, root);
        held.commit()?;
        Ok(state)
    }

    /// Drops everything derived, everywhere. What a person decided is untouched.
    pub fn clear_cache(&self) -> Result<Cleared, AppError> {
        let mut held = self.store.hold()?;
        held.meta.epoch += 1;
        self.shards.clear();
        let epoch = held.meta.epoch;
        held.commit()?;
        Ok(Cleared { epoch })
    }

    /// A project taken off the list: what was derived from it goes, and a read still in flight for
    /// it is refused. Its entries and what was decided about them stay, for when it comes back.
    pub fn forget_root(&self, root: &str) -> Result<(), AppError> {
        if !self.store.exists() {
            return Ok(());
        }
        let mut held = self.store.hold()?;
        held.meta
            .roots
            .entry(root.to_string())
            .or_default()
            .generation += 1;
        self.shards.remove(root);
        held.commit().map(|_| ())
    }

    /// The app renamed or moved a file (`rename_file`, `project_move_file`): the same document, the
    /// same entry. Whatever was bound where it went is not there any more.
    pub fn file_moved(&self, from: &Path, to: &Path) -> Result<(), AppError> {
        let (Some(from), Some(to)) = (from.to_str(), to.to_str()) else {
            return Ok(());
        };
        self.rebind(|b| b.path.as_deref() == Some(from), to)
    }

    /// The app saved a draft to a file: the draft's entry is the file's from now on.
    pub fn draft_saved(&self, draft: &str, to: &Path) -> Result<(), AppError> {
        let Some(to) = to.to_str() else {
            return Ok(());
        };
        self.rebind(|b| b.draft.as_deref() == Some(draft), to)
    }

    fn rebind(&self, moving: impl Fn(&Binding) -> bool, to: &str) -> Result<(), AppError> {
        if !self.store.exists() {
            return Ok(());
        }
        let mut held = self.store.hold()?;
        let meta = &mut held.meta;
        let Some(id) = meta
            .entries
            .iter()
            .find(|(_, e)| moving(&e.binding))
            .map(|(id, _)| id.clone())
        else {
            return Ok(());
        };
        for (other, entry) in meta.entries.iter_mut() {
            if *other != id && entry.binding.path.as_deref() == Some(to) {
                unbind(&mut entry.binding);
            }
        }
        let binding = &mut meta.entries.get_mut(&id).expect("found").binding;
        let from_draft = binding.draft.is_some();
        binding.path = Some(to.to_string());
        binding.draft = None;
        binding.was_draft = None;
        binding.title = None;
        // Where the page last heard of it is not where it is: the next scan says so, listing the entry
        // as it is now (a moved file's own length and time would have it say nothing), and a first
        // read keeps the entry (same id).
        binding.stat = None;
        if from_draft {
            // A new file, not one that was moved.
            binding.file_id = None;
        }
        held.commit().map(|_| ())
    }

    /// A draft came back from Recently deleted, as `to` (its own id, or a new one when its own was
    /// taken): the entry it was is bound to it again, with everything decided about it. Should a scan
    /// have found the restored draft first and made it an entry of its own, that one goes, unless
    /// something was already decided about it.
    pub fn draft_restored(&self, was: &str, to: &str) -> Result<(), AppError> {
        if !self.store.exists() {
            return Ok(());
        }
        let mut held = self.store.hold()?;
        let meta = &mut held.meta;
        let Some(id) = meta
            .entries
            .iter()
            .find(|(_, e)| !e.binding.bound() && e.binding.was_draft.as_deref() == Some(was))
            .map(|(id, _)| id.clone())
        else {
            return Ok(());
        };
        let found: Vec<String> = meta
            .entries
            .iter()
            .filter(|(other, e)| **other != id && e.binding.draft.as_deref() == Some(to))
            .map(|(other, _)| other.clone())
            .collect();
        for other in found {
            if meta.has_meta(&other) {
                return Ok(());
            }
            meta.entries.remove(&other);
        }
        let binding = &mut meta.entries.get_mut(&id).expect("found").binding;
        binding.draft = Some(to.to_string());
        binding.was_draft = None;
        held.commit().map(|_| ())
    }

    /// A draft was discarded: its entry has nowhere to be.
    pub fn draft_discarded(&self, draft: &str) -> Result<(), AppError> {
        if !self.store.exists() {
            return Ok(());
        }
        let mut held = self.store.hold()?;
        let mut changed = false;
        for entry in held.meta.entries.values_mut() {
            if entry.binding.draft.as_deref() == Some(draft) {
                unbind(&mut entry.binding);
                changed = true;
            }
        }
        if changed {
            held.commit()?;
        }
        Ok(())
    }
}

fn read_draft(
    recovery: &Recovery,
    drafts: &HashMap<String, crate::recovery::Entry>,
    draft: &str,
    salt: &str,
    budget: u64,
) -> Result<Bytes, ReadOutcome> {
    let entry = drafts.get(draft).ok_or(ReadOutcome::Gone)?;
    let stat = (entry.bytes, entry.updated_at.saturating_mul(1_000_000));
    if entry.bytes > MAX_PEEK_BYTES {
        return Ok(Bytes {
            text: None,
            oversize: true,
            hash: String::new(),
            file_id: None,
            stat,
        });
    }
    if entry.bytes > budget {
        return Err(ReadOutcome::Stale);
    }
    let text = recovery.read(draft).map_err(|e| match e.kind {
        ErrorKind::NotFound => ReadOutcome::Gone,
        _ => ReadOutcome::Unreadable,
    })?;
    Ok(Bytes {
        hash: salted(salt, text.as_bytes()),
        text: Some(text),
        oversize: false,
        file_id: None,
        stat,
    })
}

/// Holds a batch's reads against the store: every identity first, then the moves, so that two
/// copies read together are both seen before either could be taken for the one that moved.
fn settle(meta: &mut Meta, reads: Vec<Reading>, linked: &[Linked]) -> Vec<ReadItem> {
    let mut items = Vec::with_capacity(reads.len());
    // (index into items, entry id to try a move for)
    let mut fresh: Vec<(usize, String)> = Vec::new();
    let mut texts: Vec<Option<String>> = Vec::with_capacity(reads.len());
    for read in reads {
        let mut item = ReadItem {
            id: read.id.clone(),
            outcome: ReadOutcome::Ok,
            text: None,
            revision: None,
            rebound: None,
            replaced: None,
        };
        let still_there = meta
            .entries
            .get(&read.id)
            .is_some_and(|e| match &read.place {
                Place::Path(path) => e.binding.path.as_ref() == Some(path),
                Place::Draft(draft) => e.binding.draft.as_ref() == Some(draft),
            });
        let bytes = match read.result {
            _ if !still_there => Err(ReadOutcome::Stale),
            result => result,
        };
        let mut bytes = match bytes {
            Ok(bytes) => bytes,
            Err(outcome) => {
                item.outcome = outcome;
                items.push(item);
                texts.push(None);
                continue;
            }
        };
        item.revision = Some(revision_of(Some(bytes.stat)));
        let binding = &mut meta.entries.get_mut(&read.id).expect("checked").binding;
        if bytes.oversize {
            binding.stat = Some(bytes.stat);
            item.outcome = ReadOutcome::Oversize;
            items.push(item);
            texts.push(None);
            continue;
        }
        let text = bytes.text.take();
        let id = match text.as_deref().map(ident) {
            // Not text, or not JSON: which document it is cannot be said, so nothing changes hands.
            None | Some(Ident::Malformed) => {
                binding.stat = Some(bytes.stat);
                item.outcome = ReadOutcome::Unreadable;
                items.push(item);
                texts.push(None);
                continue;
            }
            Some(Ident::Id(id)) => id,
        };
        let first = !binding.read();
        // A file with no `metadata.id` has no identity but its place, and the page gives it one when it
        // first saves it: that is the same document gaining an id, not another one taking the place.
        let gained = binding.document_id.is_none() && id.is_some();
        let same = first || binding.document_id == id || gained || read_is_draft(&read.place);
        if same {
            binding.document_id = id;
            binding.hash = Some(bytes.hash);
            binding.file_id = bytes.file_id.or(binding.file_id);
            binding.stat = Some(bytes.stat);
            if first && !read_is_draft(&read.place) {
                fresh.push((items.len(), read.id.clone()));
            }
        } else {
            // Another document took the place: it gets an entry of its own, and the old one keeps
            // its metadata, unavailable, for when its document turns up again.
            let Place::Path(path) = &read.place else {
                unreachable!("drafts are the same document")
            };
            let path = path.clone();
            unbind(binding);
            let new = new_entry_id();
            meta.entries.insert(
                new.clone(),
                EntryRec {
                    binding: Binding {
                        path: Some(path),
                        document_id: id,
                        file_id: bytes.file_id,
                        hash: Some(bytes.hash),
                        stat: Some(bytes.stat),
                        ..Binding::default()
                    },
                    meta: Default::default(),
                },
            );
            item.replaced = Some(Replaced {
                old: read.id.clone(),
                new: new.clone(),
            });
            fresh.push((items.len(), new));
        }
        items.push(item);
        texts.push(text);
    }
    // Nothing unavailable that was ever read: nothing a first read could be a move of.
    let movable = meta
        .entries
        .values()
        .any(|e| unplaced(&e.binding, linked) && e.binding.read());
    for (at, id) in fresh.into_iter().filter(|_| movable) {
        if let Some(old) = relink(meta, &id, linked) {
            let item = &mut items[at];
            match &mut item.replaced {
                Some(replaced) => replaced.new = old,
                None => {
                    item.rebound = Some(Rebound {
                        from: id.clone(),
                        to: old,
                    })
                }
            }
        }
    }
    for (item, text) in items.iter_mut().zip(texts) {
        item.text = text;
    }
    items
}

fn read_is_draft(place: &Place) -> bool {
    matches!(place, Place::Draft(_))
}

/// Whether the entry `id`, just read for the first time at its place, is a document that was
/// somewhere else: exactly one unavailable entry has its id (or, without one, its bytes) and the
/// same bytes or the same file, and nothing else could be that entry's new place. Then that entry
/// takes the place and `id` is dropped, unless something was already decided about `id` itself.
fn relink(meta: &mut Meta, id: &str, linked: &[Linked]) -> Option<String> {
    if meta.has_meta(id) {
        return None;
    }
    let new = meta.entries.get(id)?.binding.clone();
    let same_document = |b: &Binding| match &new.document_id {
        Some(doc) => b.document_id.as_ref() == Some(doc),
        None => b.document_id.is_none() && b.hash == new.hash,
    };
    let mut olds = meta
        .entries
        .iter()
        .filter(|(other, e)| *other != id && unplaced(&e.binding, linked) && e.binding.read())
        .filter(|(_, e)| same_document(&e.binding));
    let (old_id, old) = olds.next()?;
    if olds.next().is_some() {
        return None;
    }
    let same_file = old.binding.file_id.is_some() && old.binding.file_id == new.file_id;
    if old.binding.hash != new.hash && !same_file {
        return None;
    }
    let old_id = old_id.clone();
    let old = old.binding.clone();
    // Anything else that could be where the old entry went: read and alike, or not read yet and
    // possibly alike (the same file, or the same length). Then it is a person's to say.
    let rival = meta.entries.iter().any(|(other, e)| {
        let b = &e.binding;
        if other == id || *other == old_id || !placed(b, linked) {
            return false;
        }
        if b.read() {
            same_document(b)
                && (b.hash == old.hash || (old.file_id.is_some() && b.file_id == old.file_id))
        } else {
            (old.file_id.is_some() && b.file_id == old.file_id)
                || b.stat.map(|s| s.0) == old.stat.map(|s| s.0)
        }
    });
    if rival {
        return None;
    }
    meta.entries.remove(id);
    let binding = &mut meta.entries.get_mut(&old_id)?.binding;
    *binding = Binding { title: None, ..new };
    Some(old_id)
}

/// A move seen from the other end. A file moved to another project is recognised when it is read,
/// but only by an entry that is already unavailable then; where the folder it went to was listed and
/// read before the one it left was proven empty, the old entry was still where it had been. Once
/// the walk that unbound entries (`gone`) has, each is matched with the one read entry of its document
/// that is at a place now, by `relink`'s own rules. Bounded, so a folder of thousands moved across is
/// not a walk of the whole store for each: what is left over stays as it was, for a person.
/// The pairs, new entry first, that were joined.
fn rejoin(meta: &mut Meta, gone: &[String], linked: &[Linked]) -> Vec<(String, String)> {
    const MOST: usize = 256;
    let mut by_document: HashMap<String, Vec<String>> = HashMap::new();
    for (id, entry) in &meta.entries {
        if placed(&entry.binding, linked) && entry.binding.read() {
            if let Some(document) = &entry.binding.document_id {
                by_document
                    .entry(document.clone())
                    .or_default()
                    .push(id.clone());
            }
        }
    }
    let mut joined = Vec::new();
    for old_id in gone.iter().take(MOST) {
        let Some(binding) = meta.entries.get(old_id).map(|e| &e.binding) else {
            continue;
        };
        let Some(document) = binding.document_id.as_ref().filter(|_| binding.read()) else {
            continue;
        };
        let Some([new_id]) = by_document.get(document).map(Vec::as_slice) else {
            continue;
        };
        let new_id = new_id.clone();
        if let Some(old) = relink(meta, &new_id, linked) {
            joined.push((new_id, old));
        }
    }
    joined
}

fn apply_patch(meta: &mut Meta, linked: &[Linked], seq: u64, patch: Patch) -> Result<(), AppError> {
    let user = |meta: &Meta, id: &str| -> Result<(), AppError> {
        if !is_entry_id(id) {
            return Err(AppError::bad_request("an entry id"));
        }
        if meta.entries.contains_key(id) {
            Ok(())
        } else {
            Err(AppError::new(
                ErrorKind::NotFound,
                "That diagram is no longer in the library.",
            ))
        }
    };
    let collection = |meta: &Meta, id: &str| -> Result<(), AppError> {
        if meta.collections.contains_key(id) {
            Ok(())
        } else {
            Err(AppError::new(
                ErrorKind::NotFound,
                "That collection no longer exists.",
            ))
        }
    };
    let name = |name: &str| -> Result<String, AppError> {
        if plain_text(name, MAX_COLLECTION_NAME_CHARS) {
            Ok(name.trim().to_string())
        } else {
            Err(AppError::bad_request("a collection name"))
        }
    };
    macro_rules! meta_of {
        ($id:expr) => {{
            user(meta, $id)?;
            &mut meta.entries.get_mut($id).expect("checked").meta
        }};
    }
    match patch {
        Patch::Pin { entry } => meta_of!(&entry).pinned = Some(Stamp { seq }),
        Patch::Unpin { entry } => meta_of!(&entry).pinned = None,
        Patch::Archive { entry } => meta_of!(&entry).archived = Some(Stamp { seq }),
        Patch::Unarchive { entry } => meta_of!(&entry).archived = None,
        Patch::AddTo {
            entry,
            collection: id,
        } => {
            collection(meta, &id)?;
            meta_of!(&entry).collections.entry(id).or_insert(seq);
        }
        Patch::RemoveFrom {
            entry,
            collection: id,
        } => {
            meta_of!(&entry).collections.remove(&id);
        }
        Patch::SetTitle { entry, text } => {
            let title = match text {
                Some(text) if plain_text(&text, MAX_TITLE_CHARS) => Some(ManualTitle {
                    text: text.trim().to_string(),
                    seq,
                }),
                Some(_) => return Err(AppError::bad_request("a title")),
                None => None,
            };
            meta_of!(&entry).manual_title = title;
        }
        Patch::Opened { entry } => meta_of!(&entry).opened_at = Some(now_ms()),
        Patch::Edited { entry } => {
            let today = (now_ms() / 86_400_000) as u32;
            let days = &mut meta_of!(&entry).edited_days;
            if !days.contains(&today) {
                days.push(today);
                days.sort_unstable();
            }
            let extra = days.len().saturating_sub(MAX_EDITED_DAYS);
            days.drain(..extra);
        }
        Patch::Dismiss { entry, key } => {
            if !is_key(&key) {
                return Err(AppError::bad_request("a suggestion's key"));
            }
            let dismissed = &mut meta_of!(&entry).dismissed;
            if !dismissed.contains(&key) {
                dismissed.push(key);
            }
            let extra = dismissed.len().saturating_sub(MAX_DISMISSED);
            dismissed.drain(..extra);
        }
        Patch::CreateCollection {
            id,
            name: text,
            rule,
        } => {
            if rule.as_ref().is_some_and(|rule| !rule.is_plausible()) {
                return Err(AppError::bad_request("a saved search"));
            }
            if !is_key(&id) {
                return Err(AppError::bad_request("a collection id"));
            }
            let name = name(&text)?;
            if !meta.collections.contains_key(&id) && meta.collections.len() >= MAX_COLLECTIONS {
                return Err(AppError::new(
                    ErrorKind::TooLarge,
                    "The library already has as many collections as it can keep.",
                ));
            }
            meta.collections.insert(id, Collection { name, seq, rule });
        }
        Patch::RenameCollection { id, name: text } => {
            collection(meta, &id)?;
            let name = name(&text)?;
            // A renamed saved search finds what it found before.
            let rule = meta.collections.get(&id).and_then(|c| c.rule.clone());
            meta.collections.insert(id, Collection { name, seq, rule });
        }
        Patch::DeleteCollection { id } => {
            meta.collections.remove(&id);
            for entry in meta.entries.values_mut() {
                entry.meta.collections.remove(&id);
            }
        }
        Patch::SetFolio {
            root,
            entry,
            cover,
            pinned,
        } => {
            let key = if root == DRAFTS {
                DRAFTS.to_string()
            } else {
                linked
                    .iter()
                    .find(|l| l.handle == root)
                    .map(|l| l.path.clone())
                    .ok_or_else(AppError::invalid_handle)?
            };
            for id in [&entry, &cover].into_iter().flatten().flatten() {
                user(meta, id)?;
            }
            let folio = meta.folios.entry(key).or_insert(Folio {
                seq,
                ..Folio::default()
            });
            if let Some(entry) = entry {
                folio.entry = entry;
            }
            if let Some(cover) = cover {
                folio.cover = cover;
            }
            if let Some(pinned) = pinned {
                folio.pinned = pinned;
            }
            folio.seq = seq;
        }
    }
    Ok(())
}
