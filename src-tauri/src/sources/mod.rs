//! Connected sources: a folder a person picked, read for what it holds and never changed.
//!
//! A diagram lists a source by an id and a name. Where that source is on this machine is kept
//! here, in the app's settings (`settings::SourceGrant`), written only after the person picks the
//! folder in the system's own dialog. Nothing matches a folder to a source on its own.
//!
//! A connection belongs to a document as Rust knows it, never to an id the page supplies. The page
//! says which document it means with what it already holds for that document: the opaque handle
//! Rust gave it for the file (`grants.rs`), which Rust takes back to the file's canonical path, or
//! for a diagram with no file yet, its recovery entry's id (`recovery.rs`). So a `.draftcanvas`
//! copied in Finder, or received from someone, is another path and has no folder, whatever
//! `metadata.id` it carries; a file the app renames or moves keeps its connections (`file_moved`),
//! and a draft the app saves to a file takes them with it (`follow`).
//!
//! The page never sees a path to a source and can never name one. It holds a handle, made new
//! each time the app runs, that stands for one document's one source. Every command takes the
//! document and the handle together, back to the stored connection and the folder's canonical
//! path at the moment it is used: a handle shown with another document is refused, and a
//! connection that was forgotten, a folder that moved and a folder that became a link are all
//! found out there. A read that was waiting its turn when the connection went is refused when its
//! turn comes.
//!
//! What may be read is decided below this file: which names (`names.rs`, `ignore.rs`), how a file
//! is reached (`fsys.rs`), how much (`reader.rs`). The one thing read from `.git` is which commit is
//! checked out (`revision.rs`). Nothing is written, run, built or sent anywhere.
//!
//! Agents get nothing from this. Their scope is the project folders a person switched agent
//! access on for (`agent/scope.rs`), which reads `Settings::projects` and never `Settings::sources`,
//! and no tool of theirs reaches a command here.

pub mod editor;
pub mod fsys;
pub mod ignore;
pub mod names;
pub mod reader;
pub mod revision;

use crate::errors::{AppError, ErrorKind};
use crate::grants::Handle;
use crate::paths::file_name;
use crate::settings::{DocKey, SourceGrant};
use crate::state::AppState;
use crate::util::lock;
use reader::{ListError, Listing, ReadResult, LIMITS};
use revision::Presence;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// The longest a source's id may be: `LIMITS.maxIdLength` in `src/document/limits.ts`.
const MAX_ID_BYTES: usize = 128;
/// Reads under way at once, over every source. A run asks for one file at a time; this is room
/// for that and little else, so a page that asks for thousands at once is told to wait.
const MAX_READS_AT_ONCE: usize = 8;

/// The document a page means, said with what it holds for that document and nothing it could
/// make up: the handle of its file, or the id of its draft.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DocRef {
    /// A saved diagram's own handle (`grants::Grants::file`).
    Handle(Handle),
    /// A diagram with no file yet: its recovery entry's id, `q_<uuid>`.
    Draft(String),
}

/// The document `doc` stands for, as Rust knows it. A handle Rust never gave out, or one retired
/// when its file moved on, stands for none.
fn doc_key(state: &AppState, doc: &DocRef) -> Result<DocKey, AppError> {
    match doc {
        DocRef::Handle(handle) => {
            let path = state.file(handle)?.path;
            path.to_str()
                .map(|path| DocKey::File(path.to_string()))
                .ok_or_else(AppError::invalid_handle)
        }
        DocRef::Draft(id) if id.starts_with("q_") && crate::recovery::is_valid_id(id) => {
            Ok(DocKey::Draft(id.clone()))
        }
        DocRef::Draft(_) => Err(AppError::bad_request("a draft's id")),
    }
}

/// The id a saved diagram's file carries, read from the file. Never taken from the page.
fn diagram_on_disk(doc: &DocKey) -> Option<String> {
    let DocKey::File(path) = doc else {
        return None;
    };
    let text = crate::docio::read_document(Path::new(path)).ok()?.text;
    crate::agent::scope::identity_of(&text).map(|(id, _)| id)
}

struct Bound {
    doc: DocKey,
    source: String,
    /// Reads left before the next listing: a run lists once, then reads.
    reads_left: usize,
    /// Which listing is the current one. An earlier one still walking stops when it sees another
    /// has begun.
    listing: u64,
}

/// The handles given out since the app started. Bookkeeping only: what a handle may read is asked
/// of the stored connection each time (`granted`).
#[derive(Default)]
pub struct Handles {
    live: HashMap<Handle, Bound>,
    reading: usize,
}

impl Handles {
    /// The handle for a document's source: the one it has, or a new one.
    fn handle_for(&mut self, doc: &DocKey, source: &str) -> Handle {
        if let Some((handle, _)) = self
            .live
            .iter()
            .find(|(_, bound)| bound.doc == *doc && bound.source == source)
        {
            return handle.clone();
        }
        let handle = format!("s_{}", uuid::Uuid::new_v4());
        self.live.insert(
            handle.clone(),
            Bound {
                doc: doc.clone(),
                source: source.to_string(),
                reads_left: 0,
                listing: 0,
            },
        );
        handle
    }

    fn revoke(&mut self, doc: &DocKey, source: &str) {
        self.live
            .retain(|_, bound| !(bound.doc == *doc && bound.source == source));
    }
}

fn gone() -> AppError {
    AppError::new(
        ErrorKind::InvalidHandle,
        "Draft Canvas no longer has access to that source. Connect it again.",
    )
}

fn unreachable_folder() -> AppError {
    AppError::new(
        ErrorKind::NotFound,
        "That source's folder isn't where it was. Connect it again.",
    )
}

fn not_a_source() -> AppError {
    AppError::new(
        ErrorKind::InvalidPath,
        "That folder can't be connected as a source.",
    )
}

/// A source's id from the page: bounded, with nothing around it and nothing hidden in it. It only
/// tells one of a document's sources from another: it is compared and stored, never made part of
/// a path, and never decides which document is meant.
fn checked_id(id: &str) -> Result<&str, AppError> {
    let plain = !id.is_empty()
        && id.len() <= MAX_ID_BYTES
        && id.trim() == id
        && !id.chars().any(char::is_control);
    plain
        .then_some(id)
        .ok_or_else(|| AppError::bad_request("a source's id"))
}

fn home() -> Option<PathBuf> {
    let var = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var_os(var)
        .filter(|home| !home.is_empty())
        .and_then(|home| dunce::canonicalize(home).ok())
}

/// The folder a person picked, as the place it really is, if it can be a source: a folder that
/// opens, that is not a whole disk, and not the home folder or a folder the home folder is in
/// (each is everything a person has, which is never one project's source).
fn checked_folder(folder: &Path, home: Option<&Path>) -> Result<PathBuf, AppError> {
    let canonical = dunce::canonicalize(folder).map_err(|_| not_a_source())?;
    if canonical.parent().is_none() || home.is_some_and(|home| home.starts_with(&canonical)) {
        return Err(AppError::new(
            ErrorKind::InvalidPath,
            "Choose a project's folder, not a whole disk or your home folder.",
        ));
    }
    // Kept as text in the settings; a path that is not text cannot be kept faithfully.
    if canonical.to_str().is_none() || fsys::open_root(&canonical).is_err() {
        return Err(not_a_source());
    }
    Ok(canonical)
}

/// What the page is told when a folder was picked: a handle, and the folder's own name as a
/// suggestion for what to call the source. Never where it is.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connected {
    pub handle: Handle,
    pub name: String,
}

/// `Connected`, with whether the folder holds the commit the last snapshot was read at.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reconnected {
    pub handle: Handle,
    pub name: String,
    pub commit: Presence,
}

/// A connection this device already has.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Resolved {
    pub handle: Handle,
    pub scope: String,
    /// False when the folder is not where it was: nothing can be read until it is back or the
    /// source is connected again. The handle still lets the connection be forgotten.
    pub reachable: bool,
}

/// What is known of a source's revision. `dirty` is never said: see `revision.rs`.
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct Revision {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
}

/// Connects `folder` to a document's source, in place of any folder it had. Every handle the pair
/// had stops working: what it stood for is not what the source is now.
pub fn connect(
    state: &AppState,
    doc: &DocRef,
    source: &str,
    folder: &Path,
) -> Result<Connected, AppError> {
    let (key, source) = (doc_key(state, doc)?, checked_id(source)?);
    let canonical = checked_folder(folder, home().as_deref())?;
    let grant = SourceGrant {
        diagram: diagram_on_disk(&key),
        doc: key.clone(),
        source: source.to_string(),
        path: canonical.to_string_lossy().into_owned(),
        scope: String::new(),
    };
    state.settings.update(|s| s.grant_source(grant))?;
    let mut handles = lock(&state.sources);
    handles.revoke(&key, source);
    Ok(Connected {
        handle: handles.handle_for(&key, source),
        name: file_name(&canonical),
    })
}

/// `connect`, for a source that was connected before, with the hint a person may want before they
/// trust the new folder. The hint is all that is compared: nothing decides for them.
pub fn reconnect(
    state: &AppState,
    doc: &DocRef,
    source: &str,
    folder: &Path,
    commit: Option<&str>,
) -> Result<Reconnected, AppError> {
    let connected = connect(state, doc, source, folder)?;
    let presence = match (commit, granted(state, doc, &connected.handle)) {
        (Some(commit), Ok(grant)) => revision::commit_presence(&grant.root, commit),
        _ => Presence::Unknown,
    };
    Ok(Reconnected {
        handle: connected.handle,
        name: connected.name,
        commit: presence,
    })
}

/// The connection a document's source has on this device, if it has one. No dialog, nothing
/// matched: only what `connect` stored for exactly this document and this source. A file that
/// carries another diagram's id than the one the folder was picked for is another document that
/// happens to be saved where that one was, and has none.
pub fn resolve(state: &AppState, doc: &DocRef, source: &str) -> Result<Option<Resolved>, AppError> {
    let (key, source) = (doc_key(state, doc)?, checked_id(source)?);
    let Some(grant) = state.settings.get().source_grant(&key, source).cloned() else {
        return Ok(None);
    };
    if grant.diagram.is_some() && diagram_on_disk(&key) != grant.diagram {
        return Ok(None);
    }
    let handle = lock(&state.sources).handle_for(&key, source);
    Ok(Some(Resolved {
        handle,
        scope: grant.scope.clone(),
        reachable: root_of(&grant).is_some(),
    }))
}

/// The folder a stored connection names, if it is still exactly there: a folder, under the same
/// canonical path. One that moved, or that is a link to somewhere else now, is not.
fn root_of(grant: &SourceGrant) -> Option<PathBuf> {
    let stored = PathBuf::from(&grant.path);
    let real = dunce::canonicalize(&stored).ok()?;
    (real == stored && real.is_dir()).then_some(real)
}

/// What a handle stands for right now.
pub struct Granted {
    pub root: PathBuf,
    /// `/`-separated, empty for all of the folder.
    pub scope: String,
    doc: DocKey,
    source: String,
}

/// The document and source `handle` was made for, when `doc` is that document.
fn bound(state: &AppState, doc: &DocRef, handle: &str) -> Result<(DocKey, String), AppError> {
    // A source's handle shown with a document it was not made for stands for nothing: as a
    // handle nobody gave out does, and without saying which.
    let key = doc_key(state, doc).map_err(|_| gone())?;
    let handles = lock(&state.sources);
    let bound = handles.live.get(handle).ok_or_else(gone)?;
    if bound.doc != key {
        return Err(gone());
    }
    Ok((key, bound.source.clone()))
}

/// Takes a document and a handle back to the stored connection and its folder, now. Fails closed
/// at each step: a document the page holds nothing for, a handle never given out or given for
/// another document, a connection since forgotten, a folder that is not where it was.
pub fn granted(state: &AppState, doc: &DocRef, handle: &str) -> Result<Granted, AppError> {
    let (key, source) = bound(state, doc, handle)?;
    let Some(grant) = state.settings.get().source_grant(&key, &source).cloned() else {
        lock(&state.sources).live.remove(handle);
        return Err(gone());
    };
    let root = root_of(&grant).ok_or_else(unreachable_folder)?;
    Ok(Granted {
        root,
        scope: grant.scope,
        doc: key,
        source,
    })
}

/// Whether `handle` still stands for the folder `granted` found. Asked again after anything slow,
/// so a connection forgotten meanwhile gives nothing back.
fn still(state: &AppState, handle: &str, granted: &Granted) -> bool {
    lock(&state.sources)
        .live
        .get(handle)
        .is_some_and(|bound| bound.doc == granted.doc && bound.source == granted.source)
        && state
            .settings
            .get()
            .source_grant(&granted.doc, &granted.source)
            .is_some_and(|grant| Path::new(&grant.path) == granted.root)
}

/// Whether `path` (plain names, `/`-separated) is inside `scope` (the same, or empty for all).
fn inside(path: &str, scope: &str) -> bool {
    scope.is_empty()
        || path == scope
        || path
            .strip_prefix(scope)
            .is_some_and(|rest| rest.starts_with('/'))
}

/// Keeps a source to one folder of what was picked, or widens it again up to all of it. The folder
/// the person picked is the most that is ever read: a scope is a path inside it and nothing else.
pub fn set_scope(
    state: &AppState,
    doc: &DocRef,
    handle: &str,
    scope: &str,
) -> Result<(), AppError> {
    let grant = granted(state, doc, handle)?;
    if !reader::scope_allowed(scope) {
        return Err(AppError::invalid_path(
            "That isn't a folder inside the connected source.",
        ));
    }
    let scope = scope.to_string();
    state.settings.update(|s| {
        if let Some(stored) = s
            .sources
            .iter_mut()
            .find(|g| g.doc == grant.doc && g.source == grant.source)
        {
            stored.scope = scope;
        }
    })?;
    Ok(())
}

/// Lists a source, within `scope` (which must be inside the connection's own). A listing begins a
/// run: it gives the handle its reads, and stops any earlier listing of the same source.
pub fn list(
    state: &AppState,
    doc: &DocRef,
    handle: &str,
    scope: &str,
) -> Result<Listing, AppError> {
    let grant = granted(state, doc, handle)?;
    let scope = if scope.is_empty() {
        grant.scope.as_str()
    } else {
        scope
    };
    if !inside(scope, &grant.scope) {
        return Err(AppError::invalid_path(
            "That isn't a folder inside the connected source.",
        ));
    }
    let turn = {
        let mut handles = lock(&state.sources);
        let bound = handles.live.get_mut(handle).ok_or_else(gone)?;
        bound.listing += 1;
        bound.reads_left = LIMITS.max_reads;
        bound.listing
    };
    let alive = || {
        lock(&state.sources)
            .live
            .get(handle)
            .is_some_and(|bound| bound.listing == turn)
    };
    match reader::list(&grant.root, scope, &LIMITS, &alive) {
        Ok(listing) if still(state, handle, &grant) => Ok(listing),
        Ok(_) | Err(ListError::Revoked) => Err(gone()),
        Err(ListError::Gone) => Err(unreachable_folder()),
        Err(ListError::Scope) => Err(AppError::invalid_path(
            "That isn't a folder inside the connected source.",
        )),
    }
}

/// One read under way, counted until it is dropped, however it ends.
struct Reading<'a>(&'a AppState);

impl Drop for Reading<'_> {
    fn drop(&mut self) {
        let mut handles = lock(&self.0.sources);
        handles.reading = handles.reading.saturating_sub(1);
    }
}

/// Reads one file of a source. Always answers with a status; the page is never told more than
/// which.
pub fn read(state: &AppState, doc: &DocRef, handle: &str, path: &str) -> ReadResult {
    if bound(state, doc, handle).is_err() {
        return ReadResult::REVOKED;
    }
    let _reading = {
        let mut handles = lock(&state.sources);
        if handles.reading >= MAX_READS_AT_ONCE {
            return ReadResult::LIMIT;
        }
        let Some(bound) = handles.live.get_mut(handle) else {
            return ReadResult::REVOKED;
        };
        if bound.reads_left == 0 {
            return ReadResult::LIMIT;
        }
        bound.reads_left -= 1;
        handles.reading += 1;
        Reading(state)
    };
    let Ok(grant) = granted(state, doc, handle) else {
        return ReadResult::REVOKED;
    };
    if !inside(path, &grant.scope) {
        return ReadResult::Outside;
    }
    let result = reader::read(&grant.root, path, &LIMITS);
    // Forgotten while the file was being read: what was read is dropped.
    if still(state, handle, &grant) {
        result
    } else {
        ReadResult::REVOKED
    }
}

pub fn revision(state: &AppState, doc: &DocRef, handle: &str) -> Result<Revision, AppError> {
    let grant = granted(state, doc, handle)?;
    let commit = revision::head_commit(&grant.root);
    if !still(state, handle, &grant) {
        return Err(gone());
    }
    Ok(Revision { commit })
}

/// Forgets a connection: the stored folder, and every handle for it. Nothing on disk is touched.
/// A handle that stands for nothing is already forgotten.
pub fn forget(state: &AppState, doc: &DocRef, handle: &str) -> Result<(), AppError> {
    let Ok((key, source)) = bound(state, doc, handle) else {
        return Ok(());
    };
    lock(&state.sources).revoke(&key, &source);
    state.settings.update(|s| s.forget_source(&key, &source))?;
    Ok(())
}

/// A file the app itself renamed or moved (`rename_file`, `project_move_file`): the same document
/// at another path, so its connections, and the handles for them, go with it. A file moved or
/// copied any other way is not told to Rust, and is another document.
pub fn file_moved(state: &AppState, from: &Path, to: &Path) {
    let (Some(from), Some(to)) = (from.to_str(), to.to_str()) else {
        return;
    };
    let (from, to) = (DocKey::File(from.to_string()), DocKey::File(to.to_string()));
    rekey(state, &from, &to);
}

/// A draft the app saved to a file: the same document, so what the draft was connected to is what
/// the file is connected to, and the draft is connected to nothing. Only ever from a draft to a
/// file whose handle the page holds; one file's connections are never moved to another's by asking.
pub fn follow(state: &AppState, draft: &str, file: &str) -> Result<(), AppError> {
    let from = doc_key(state, &DocRef::Draft(draft.to_string()))?;
    let to = doc_key(state, &DocRef::Handle(file.to_string()))?;
    rekey(state, &from, &to);
    Ok(())
}

fn rekey(state: &AppState, from: &DocKey, to: &DocKey) {
    if from == to {
        return;
    }
    // Nothing connected: nothing to carry, and nothing written.
    if state
        .settings
        .get()
        .sources
        .iter()
        .any(|grant| grant.doc == *from)
    {
        let diagram = diagram_on_disk(to);
        // Remembering is best effort, as for a renamed file's place in Recent: the move itself is done.
        let _ = state
            .settings
            .update(|s| s.rekey_sources(from, to, diagram.as_deref()));
    }
    let mut handles = lock(&state.sources);
    let moving: Vec<String> = handles
        .live
        .values()
        .filter(|bound| bound.doc == *from)
        .map(|bound| bound.source.clone())
        .collect();
    handles
        .live
        .retain(|_, bound| !(bound.doc == *to && moving.contains(&bound.source)));
    for bound in handles.live.values_mut().filter(|bound| bound.doc == *from) {
        bound.doc = to.clone();
    }
}

/// A draft that was discarded: what it was connected to is let go with it.
pub fn draft_gone(state: &AppState, draft: &str) {
    let Ok(key) = doc_key(state, &DocRef::Draft(draft.to_string())) else {
        return;
    };
    if state
        .settings
        .get()
        .sources
        .iter()
        .any(|grant| grant.doc == key)
    {
        let _ = state.settings.update(|s| s.forget_document_sources(&key));
    }
    lock(&state.sources)
        .live
        .retain(|_, bound| bound.doc != key);
}

/// The address that opens a source's file in the editor the person chose, after the file was
/// opened the way a read opens it: a path that could not be read cannot be opened either.
pub fn editor_address(
    state: &AppState,
    doc: &DocRef,
    handle: &str,
    path: &str,
    line: Option<u32>,
) -> Result<String, AppError> {
    let grant = granted(state, doc, handle)?;
    let chosen = state.settings.get().source_editor;
    if chosen.is_none() {
        return Err(AppError::new(
            ErrorKind::Unsupported,
            "Choose an editor in Settings to open source files in it.",
        ));
    }
    let refused = || AppError::invalid_path("That file can't be opened from this source.");
    if !inside(path, &grant.scope) || reader::open(&grant.root, path, &LIMITS).is_err() {
        return Err(refused());
    }
    // Built from the folder's own path and the names `open` just checked, never from the page's
    // text as it came.
    let names = names::plain_path(path).ok_or_else(refused)?;
    let file = names
        .iter()
        .fold(grant.root.clone(), |at, name| at.join(name));
    editor::editor_address(chosen, &file, line).ok_or_else(refused)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::testing::test_state;
    use crate::settings::{LastProject, SettingsPatch};
    use editor::SourceEditor;
    use std::fs;
    use tempfile::{tempdir, TempDir};

    fn write(root: &Path, path: &str, contents: impl AsRef<[u8]>) {
        let path = root.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, contents).unwrap();
    }

    /// A folder with a little source in it, apart from the app's own folders.
    fn shop() -> TempDir {
        let dir = tempdir().unwrap();
        write(dir.path(), "docker-compose.yml", "services: {}\n");
        write(dir.path(), "orders/pom.xml", "<project/>");
        write(dir.path(), "orders/src/App.java", "class App {}\n");
        write(dir.path(), ".env", "TOKEN=abc");
        dir
    }

    fn ok(text: &str) -> ReadResult {
        ReadResult::Ok {
            text: text.to_string(),
        }
    }

    fn draft_id(n: u8) -> String {
        format!("q_00000000-0000-4000-8000-{n:012}")
    }

    /// A diagram with no file yet.
    fn draft(n: u8) -> DocRef {
        DocRef::Draft(draft_id(n))
    }

    fn diagram(id: &str) -> String {
        format!(
            r#"{{"format":"draft-canvas","version":15,"metadata":{{"id":"{id}","title":"x"}},"nodes":[],"edges":[]}}"#
        )
    }

    /// A saved diagram: its file, and the handle the page holds for it.
    fn saved(state: &AppState, folder: &Path, name: &str, id: &str) -> DocRef {
        write(folder, name, diagram(id));
        DocRef::Handle(state.grant_file(&folder.join(name)).unwrap())
    }

    fn key_of(state: &AppState, doc: &DocRef) -> DocKey {
        doc_key(state, doc).unwrap()
    }

    #[test]
    fn connecting_gives_a_handle_and_a_name_and_never_a_path() {
        let (_dir, state) = test_state();
        let (shop, one) = (shop(), draft(1));
        let connected = connect(&state, &one, "src_a", shop.path()).unwrap();
        assert!(connected.handle.starts_with("s_"));
        assert_eq!(connected.name, file_name(shop.path()));
        let told = serde_json::to_string(&connected).unwrap();
        let machine = dunce::canonicalize(shop.path()).unwrap();
        assert!(
            !told.contains(machine.parent().unwrap().to_str().unwrap()),
            "{told}"
        );
        // The folder is in the settings, where the page cannot read, under the document and the source.
        let stored = state.settings.get();
        let grant = stored.source_grant(&key_of(&state, &one), "src_a").unwrap();
        assert_eq!(Path::new(&grant.path), machine);
        assert_eq!(
            serde_json::to_value(stored.public())
                .unwrap()
                .get("sources"),
            None
        );

        let listing = list(&state, &one, &connected.handle, "").unwrap();
        assert_eq!(
            listing.paths,
            vec![
                "docker-compose.yml",
                "orders/pom.xml",
                "orders/src/App.java"
            ]
        );
        assert_eq!(
            read(&state, &one, &connected.handle, "orders/pom.xml"),
            ok("<project/>")
        );
        assert_eq!(
            read(&state, &one, &connected.handle, ".env"),
            ReadResult::REFUSED
        );
    }

    #[test]
    fn a_handle_is_of_one_document_and_one_source() {
        let (_dir, state) = test_state();
        let (shop, other) = (shop(), tempdir().unwrap());
        write(other.path(), "other.txt", "other");
        let (one, two) = (draft(1), draft(2));
        let a = connect(&state, &one, "src_a", shop.path()).unwrap().handle;
        let b = connect(&state, &two, "src_a", other.path()).unwrap().handle;
        assert_ne!(a, b);
        assert_eq!(list(&state, &two, &b, "").unwrap().paths, vec!["other.txt"]);
        // Another document with the same source id has no connection.
        assert_eq!(resolve(&state, &draft(3), "src_a").unwrap(), None);
        assert_eq!(resolve(&state, &one, "src_b").unwrap(), None);
        let again = resolve(&state, &one, "src_a").unwrap().unwrap();
        assert_eq!((again.handle.as_str(), again.reachable), (a.as_str(), true));
        // A handle shown with the other document stands for nothing, and changes nothing.
        assert_eq!(
            list(&state, &two, &a, "").err().unwrap().kind,
            ErrorKind::InvalidHandle
        );
        assert_eq!(
            read(&state, &two, &a, "orders/pom.xml"),
            ReadResult::REVOKED
        );
        forget(&state, &two, &a).unwrap();
        assert_eq!(list(&state, &one, &a, "").unwrap().paths.len(), 3);
        // Forgetting one leaves the other.
        forget(&state, &one, &a).unwrap();
        assert_eq!(list(&state, &two, &b, "").unwrap().paths, vec!["other.txt"]);
        assert_eq!(resolve(&state, &one, "src_a").unwrap(), None);
    }

    /// The case a `metadata.id` cannot tell apart: a `.draftcanvas` copied in Finder, or received
    /// from someone, carries the id of the file it was copied from. It is another file, so it is
    /// another document, and nothing the first one was connected to is its.
    #[test]
    fn a_copy_of_the_file_with_the_same_id_inside_has_no_connection() {
        let (dir, state) = test_state();
        let shop = shop();
        let original = saved(&state, dir.path(), "shop.draftcanvas", "d_same");
        fs::copy(
            dir.path().join("shop.draftcanvas"),
            dir.path().join("shop copy.draftcanvas"),
        )
        .unwrap();
        let copy = DocRef::Handle(
            state
                .grant_file(&dir.path().join("shop copy.draftcanvas"))
                .unwrap(),
        );
        state
            .settings
            .apply(SettingsPatch {
                source_editor: Some(SourceEditor::Zed),
                ..Default::default()
            })
            .unwrap();
        let handle = connect(&state, &original, "src_a", shop.path())
            .unwrap()
            .handle;
        list(&state, &original, &handle, "").unwrap();

        // The copy resolves nothing for the same source id...
        assert_eq!(resolve(&state, &copy, "src_a").unwrap(), None);
        // ...and the original's handle, shown with the copy, lists, reads, revises and opens nothing.
        assert_eq!(
            list(&state, &copy, &handle, "").err().unwrap().kind,
            ErrorKind::InvalidHandle
        );
        assert_eq!(
            read(&state, &copy, &handle, "orders/pom.xml"),
            ReadResult::REVOKED
        );
        assert_eq!(
            revision(&state, &copy, &handle).err().unwrap().kind,
            ErrorKind::InvalidHandle
        );
        assert_eq!(
            editor_address(&state, &copy, &handle, "orders/pom.xml", None)
                .err()
                .unwrap()
                .kind,
            ErrorKind::InvalidHandle
        );
        assert_eq!(
            set_scope(&state, &copy, &handle, "orders")
                .err()
                .unwrap()
                .kind,
            ErrorKind::InvalidHandle
        );
        forget(&state, &copy, &handle).unwrap();
        // None of that touched the original, which reads as before.
        assert_eq!(
            read(&state, &original, &handle, "orders/pom.xml"),
            ok("<project/>")
        );
        assert!(editor_address(&state, &original, &handle, "orders/pom.xml", None).is_ok());
        assert_eq!(state.settings.get().sources.len(), 1);
        // The copy can be connected itself, to a folder of its own: two documents, two connections.
        let other = tempdir().unwrap();
        write(other.path(), "other.txt", "other");
        let own = connect(&state, &copy, "src_a", other.path())
            .unwrap()
            .handle;
        assert_eq!(
            list(&state, &copy, &own, "").unwrap().paths,
            vec!["other.txt"]
        );
        assert_eq!(list(&state, &original, &handle, "").unwrap().paths.len(), 3);
    }

    #[test]
    fn a_document_is_what_rust_holds_for_it_and_never_what_the_page_says() {
        let (dir, state) = test_state();
        let shop = shop();
        let file = saved(&state, dir.path(), "shop.draftcanvas", "d_shop");
        connect(&state, &file, "src_a", shop.path()).unwrap();
        let path = dir.path().join("shop.draftcanvas");
        let project = state.grant_project(dir.path()).unwrap();
        for said in [
            DocRef::Handle(String::new()),
            DocRef::Handle("h_nope".into()),
            DocRef::Handle("d_shop".into()),
            DocRef::Handle(path.to_string_lossy().into_owned()),
            DocRef::Handle(project),
            DocRef::Draft("d_shop".into()),
            DocRef::Draft(String::new()),
            DocRef::Draft("q_../../etc/passwd-0000-0000-0000-000000".into()),
            DocRef::Draft("q_3F2B8C1E-9D4A-4C55-8A1B-0E7F6D5C4B3A".into()),
            // A named file's recovery copy is not a draft.
            DocRef::Draft("f_11111111-2222-4333-8444-555555555555".into()),
            DocRef::Draft(path.to_string_lossy().into_owned()),
        ] {
            assert!(resolve(&state, &said, "src_a").is_err(), "{said:?}");
            assert!(
                connect(&state, &said, "src_a", shop.path()).is_err(),
                "{said:?}"
            );
        }
        assert_eq!(state.settings.get().sources.len(), 1);
        // And the page has two ways to say which document, neither of them a path or an id of a diagram.
        let parse = |value: serde_json::Value| serde_json::from_value::<DocRef>(value);
        assert_eq!(
            parse(serde_json::json!({"handle": "h_1"})).unwrap(),
            DocRef::Handle("h_1".into())
        );
        assert_eq!(
            parse(serde_json::json!({"draft": "q_1"})).unwrap(),
            DocRef::Draft("q_1".into())
        );
        for bad in [
            serde_json::json!({"path": "/x.draftcanvas"}),
            serde_json::json!({"file": "/x.draftcanvas"}),
            serde_json::json!({"diagramId": "d_shop"}),
            serde_json::json!("d_shop"),
            serde_json::json!({"handle": "h_1", "draft": "q_1"}),
            serde_json::json!({}),
        ] {
            assert!(parse(bad.clone()).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_file_the_app_moved_keeps_its_connections_and_one_left_behind_has_none() {
        let (dir, state) = test_state();
        let shop = shop();
        let before = saved(&state, dir.path(), "shop.draftcanvas", "d_shop");
        let handle = connect(&state, &before, "src_a", shop.path())
            .unwrap()
            .handle;
        list(&state, &before, &handle, "").unwrap();
        // What `rename_file` and `project_move_file` do: move the file, give it a new handle,
        // retire the old one, and say so here.
        let (from, to) = (
            dunce::canonicalize(dir.path().join("shop.draftcanvas")).unwrap(),
            dir.path().join("store.draftcanvas"),
        );
        fs::rename(&from, &to).unwrap();
        let DocRef::Handle(old) = &before else {
            unreachable!()
        };
        let new_handle = state.grant_file(&to).unwrap();
        state.retire_file_handle(old, &new_handle);
        file_moved(&state, &from, &dunce::canonicalize(&to).unwrap());
        let after = DocRef::Handle(new_handle);

        // The same source handle goes on working, with the file's new handle.
        assert_eq!(
            read(&state, &after, &handle, "orders/pom.xml"),
            ok("<project/>")
        );
        let resolved = resolve(&state, &after, "src_a").unwrap().unwrap();
        assert_eq!(resolved.handle, handle);
        assert_eq!(state.settings.get().sources.len(), 1);
        // The retired handle stands for no document.
        assert_eq!(
            read(&state, &before, &handle, "orders/pom.xml"),
            ReadResult::REVOKED
        );
        // A file put where the first one was, same id inside, is not it.
        let squatter = saved(&state, dir.path(), "shop.draftcanvas", "d_shop");
        assert_eq!(resolve(&state, &squatter, "src_a").unwrap(), None);
        assert_eq!(
            read(&state, &squatter, &handle, "orders/pom.xml"),
            ReadResult::REVOKED
        );
    }

    #[test]
    fn a_draft_saved_to_a_file_takes_its_connections_and_a_discarded_one_loses_them() {
        let (dir, state) = test_state();
        let shop = shop();
        let one = draft(1);
        let handle = connect(&state, &one, "src_a", shop.path()).unwrap().handle;
        list(&state, &one, &handle, "").unwrap();
        let file = saved(&state, dir.path(), "shop.draftcanvas", "d_shop");
        let DocRef::Handle(file_handle) = &file else {
            unreachable!()
        };
        // Only from a draft, only to a file the page holds a handle for.
        assert!(follow(&state, "d_shop", file_handle).is_err());
        assert!(follow(&state, &draft_id(1), "h_nope").is_err());
        assert!(follow(&state, &draft_id(1), &draft_id(2)).is_err());
        assert_eq!(
            read(&state, &one, &handle, "orders/pom.xml"),
            ok("<project/>")
        );
        follow(&state, &draft_id(1), file_handle).unwrap();
        assert_eq!(
            read(&state, &file, &handle, "orders/pom.xml"),
            ok("<project/>")
        );
        assert_eq!(
            read(&state, &one, &handle, "orders/pom.xml"),
            ReadResult::REVOKED
        );
        assert_eq!(resolve(&state, &one, "src_a").unwrap(), None);
        let grant = state.settings.get().sources[0].clone();
        assert_eq!(grant.doc, key_of(&state, &file));
        assert_eq!(grant.diagram.as_deref(), Some("d_shop"));

        // A draft that is discarded takes its connections with it.
        let two = draft(2);
        let other = connect(&state, &two, "src_a", shop.path()).unwrap().handle;
        draft_gone(&state, &draft_id(2));
        assert_eq!(resolve(&state, &two, "src_a").unwrap(), None);
        assert_eq!(
            list(&state, &two, &other, "").err().unwrap().kind,
            ErrorKind::InvalidHandle
        );
        draft_gone(&state, "not a draft");
        assert_eq!(state.settings.get().sources.len(), 1);
    }

    #[test]
    fn another_diagram_saved_where_one_was_has_no_connection() {
        let (dir, state) = test_state();
        let shop = shop();
        let file = saved(&state, dir.path(), "shop.draftcanvas", "d_shop");
        connect(&state, &file, "src_a", shop.path()).unwrap();
        assert!(resolve(&state, &file, "src_a").unwrap().is_some());
        // Another diagram written over the file: the same path and handle, another document.
        write(dir.path(), "shop.draftcanvas", diagram("d_other"));
        assert_eq!(resolve(&state, &file, "src_a").unwrap(), None);
        // Not a diagram at all.
        write(dir.path(), "shop.draftcanvas", "{}");
        assert_eq!(resolve(&state, &file, "src_a").unwrap(), None);
        // The diagram it was picked for, saved again with more in it, is still that diagram.
        write(
            dir.path(),
            "shop.draftcanvas",
            diagram("d_shop").replace("\"nodes\":[]", "\"nodes\":[],\"sources\":[]"),
        );
        assert!(resolve(&state, &file, "src_a").unwrap().is_some());
    }

    #[test]
    fn a_handle_nobody_gave_out_stands_for_nothing() {
        let (_dir, state) = test_state();
        let (shop, one) = (shop(), draft(1));
        connect(&state, &one, "src_a", shop.path()).unwrap();
        let path = shop.path().to_str().unwrap().to_string();
        for handle in ["", "s_nope", "h_nope", "../../x", path.as_str(), "src_a"] {
            assert_eq!(
                list(&state, &one, handle, "").err().unwrap().kind,
                ErrorKind::InvalidHandle
            );
            assert_eq!(
                read(&state, &one, handle, "orders/pom.xml"),
                ReadResult::REVOKED
            );
            assert_eq!(
                revision(&state, &one, handle).err().unwrap().kind,
                ErrorKind::InvalidHandle
            );
            assert!(editor_address(&state, &one, handle, "orders/pom.xml", None).is_err());
            assert!(set_scope(&state, &one, handle, "orders").is_err());
            forget(&state, &one, handle).unwrap();
        }
        // A file's or a project's handle is not a source's, nor the other way round.
        let project = state.grant_project(shop.path()).unwrap();
        assert_eq!(
            list(&state, &one, &project, "").err().unwrap().kind,
            ErrorKind::InvalidHandle
        );
        let source = resolve(&state, &one, "src_a").unwrap().unwrap().handle;
        assert_eq!(
            state.project(&source).err().unwrap().kind,
            ErrorKind::InvalidHandle
        );
        assert_eq!(
            state.file(&source).err().unwrap().kind,
            ErrorKind::InvalidHandle
        );
        assert!(resolve(&state, &DocRef::Handle(source), "src_a").is_err());
    }

    #[test]
    fn forgetting_fails_closed_for_everything_at_once() {
        let (_dir, state) = test_state();
        let (shop, one) = (shop(), draft(1));
        let handle = connect(&state, &one, "src_a", shop.path()).unwrap().handle;
        list(&state, &one, &handle, "").unwrap();
        state
            .settings
            .apply(SettingsPatch {
                source_editor: Some(SourceEditor::Zed),
                ..Default::default()
            })
            .unwrap();
        assert!(editor_address(&state, &one, &handle, "orders/pom.xml", None).is_ok());
        forget(&state, &one, &handle).unwrap();
        assert!(state.settings.get().sources.is_empty());
        assert_eq!(
            read(&state, &one, &handle, "orders/pom.xml"),
            ReadResult::REVOKED
        );
        assert_eq!(
            list(&state, &one, &handle, "").err().unwrap().kind,
            ErrorKind::InvalidHandle
        );
        assert_eq!(
            revision(&state, &one, &handle).err().unwrap().kind,
            ErrorKind::InvalidHandle
        );
        assert!(set_scope(&state, &one, &handle, "").is_err());
        assert!(editor_address(&state, &one, &handle, "orders/pom.xml", None).is_err());
        // Connecting again is a new handle; the old one stays dead.
        let fresh = connect(&state, &one, "src_a", shop.path()).unwrap().handle;
        assert_ne!(fresh, handle);
        assert_eq!(
            read(&state, &one, &handle, "orders/pom.xml"),
            ReadResult::REVOKED
        );
    }

    /// A read that was waiting its turn when the connection went. The connection is taken away
    /// behind the handle's back, as a forget on another thread does between a read being asked
    /// for and being run: the read looks the connection up when it runs, and finds none.
    #[test]
    fn a_read_already_waiting_when_a_connection_is_forgotten_gets_nothing() {
        let (_dir, state) = test_state();
        let (shop, one) = (shop(), draft(1));
        let handle = connect(&state, &one, "src_a", shop.path()).unwrap().handle;
        list(&state, &one, &handle, "").unwrap();
        let key = key_of(&state, &one);
        state
            .settings
            .update(|s| s.forget_source(&key, "src_a"))
            .unwrap();
        assert_eq!(
            read(&state, &one, &handle, "orders/pom.xml"),
            ReadResult::REVOKED
        );
        assert_eq!(lock(&state.sources).reading, 0);
        // And a listing that finishes after its connection went returns nothing of what it saw.
        let handle = connect(&state, &one, "src_a", shop.path()).unwrap().handle;
        let grant = granted(&state, &one, &handle).unwrap();
        forget(&state, &one, &handle).unwrap();
        assert!(!still(&state, &handle, &grant));
    }

    #[test]
    fn many_threads_reading_and_one_forgetting_never_read_after_the_forget() {
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::Arc;
        let (_dir, state) = test_state();
        let state = Arc::new(state);
        let (shop, one) = (shop(), draft(1));
        let handle = connect(&state, &one, "src_a", shop.path()).unwrap().handle;
        list(&state, &one, &handle, "").unwrap();
        let forgotten = Arc::new(AtomicBool::new(false));
        let readers: Vec<_> = (0..6)
            .map(|_| {
                let (state, handle, forgotten, one) = (
                    state.clone(),
                    handle.clone(),
                    forgotten.clone(),
                    one.clone(),
                );
                std::thread::spawn(move || {
                    for _ in 0..300 {
                        let was_forgotten = forgotten.load(Ordering::SeqCst);
                        let result = read(&state, &one, &handle, "orders/pom.xml");
                        if was_forgotten {
                            assert_eq!(result, ReadResult::REVOKED);
                        }
                    }
                })
            })
            .collect();
        std::thread::sleep(std::time::Duration::from_millis(5));
        forget(&state, &one, &handle).unwrap();
        forgotten.store(true, Ordering::SeqCst);
        for reader in readers {
            reader.join().unwrap();
        }
        assert_eq!(lock(&state.sources).reading, 0);
    }

    #[test]
    fn a_handle_does_not_outlive_the_app_but_the_connection_does() {
        let dir = tempdir().unwrap();
        let (shop, one) = (shop(), draft(1));
        let (config, data) = (dir.path().join("config"), dir.path().join("data"));
        let first = AppState::new(&config, &data);
        let old = connect(&first, &one, "src_a", shop.path()).unwrap().handle;
        drop(first);
        // The app, started again: the same settings on disk, no handles.
        let second = AppState::new(&config, &data);
        assert_eq!(
            read(&second, &one, &old, "orders/pom.xml"),
            ReadResult::REVOKED
        );
        assert_eq!(
            list(&second, &one, &old, "").err().unwrap().kind,
            ErrorKind::InvalidHandle
        );
        let resolved = resolve(&second, &one, "src_a").unwrap().unwrap();
        assert_ne!(resolved.handle, old);
        assert!(resolved.reachable);
        assert_eq!(
            list(&second, &one, &resolved.handle, "")
                .unwrap()
                .paths
                .len(),
            3
        );
    }

    #[test]
    fn reads_are_counted_from_each_listing_and_none_come_before_one() {
        let (_dir, state) = test_state();
        let (shop, one) = (shop(), draft(1));
        let handle = connect(&state, &one, "src_a", shop.path()).unwrap().handle;
        assert_eq!(
            read(&state, &one, &handle, "orders/pom.xml"),
            ReadResult::LIMIT
        );
        list(&state, &one, &handle, "").unwrap();
        lock(&state.sources)
            .live
            .get_mut(&handle)
            .unwrap()
            .reads_left = 2;
        assert_eq!(
            read(&state, &one, &handle, "orders/pom.xml"),
            ok("<project/>")
        );
        // A read that finds nothing is still a read.
        assert_eq!(
            read(&state, &one, &handle, "absent.txt"),
            ReadResult::Missing
        );
        assert_eq!(
            read(&state, &one, &handle, "orders/pom.xml"),
            ReadResult::LIMIT
        );
        list(&state, &one, &handle, "").unwrap();
        assert_eq!(
            lock(&state.sources).live[&handle].reads_left,
            LIMITS.max_reads
        );
        assert_eq!(LIMITS.max_reads, 5_000);
        // Too many at once are told to wait, and take nothing from the count.
        lock(&state.sources).reading = MAX_READS_AT_ONCE;
        assert_eq!(
            read(&state, &one, &handle, "orders/pom.xml"),
            ReadResult::LIMIT
        );
        lock(&state.sources).reading = 0;
        assert_eq!(
            lock(&state.sources).live[&handle].reads_left,
            LIMITS.max_reads
        );
    }

    #[test]
    fn a_new_listing_stops_the_one_before_it() {
        let (_dir, state) = test_state();
        let (shop, one) = (shop(), draft(1));
        let handle = connect(&state, &one, "src_a", shop.path()).unwrap().handle;
        let grant = granted(&state, &one, &handle).unwrap();
        let turn = {
            let mut handles = lock(&state.sources);
            let bound = handles.live.get_mut(&handle).unwrap();
            bound.listing += 1;
            bound.listing
        };
        let alive = || {
            lock(&state.sources)
                .live
                .get(&handle)
                .is_some_and(|b| b.listing == turn)
        };
        assert!(reader::list(&grant.root, "", &LIMITS, &alive).is_ok());
        list(&state, &one, &handle, "").unwrap();
        assert_eq!(
            reader::list(&grant.root, "", &LIMITS, &alive).err(),
            Some(ListError::Revoked)
        );
    }

    #[test]
    fn a_scope_narrows_what_is_listed_and_read_and_never_leaves_the_folder() {
        let (_dir, state) = test_state();
        let (shop, one) = (shop(), draft(1));
        let handle = connect(&state, &one, "src_a", shop.path()).unwrap().handle;
        set_scope(&state, &one, &handle, "orders").unwrap();
        assert_eq!(
            resolve(&state, &one, "src_a").unwrap().unwrap().scope,
            "orders"
        );
        assert_eq!(
            list(&state, &one, &handle, "").unwrap().paths,
            vec!["orders/pom.xml", "orders/src/App.java"]
        );
        assert_eq!(
            list(&state, &one, &handle, "orders/src").unwrap().paths,
            vec!["orders/src/App.java"]
        );
        assert_eq!(
            read(&state, &one, &handle, "orders/pom.xml"),
            ok("<project/>")
        );
        assert_eq!(
            read(&state, &one, &handle, "docker-compose.yml"),
            ReadResult::Outside
        );
        assert_eq!(
            read(&state, &one, &handle, "orders-old/pom.xml"),
            ReadResult::Outside
        );
        // A listing cannot ask for more than the connection's scope.
        for wider in ["other", "order", "orders/../", "/", ".."] {
            assert_eq!(
                list(&state, &one, &handle, wider).err().unwrap().kind,
                ErrorKind::InvalidPath,
                "{wider}"
            );
        }
        for scope in [
            "..",
            "../..",
            "/etc",
            "C:/",
            "orders/../..",
            ".git",
            "orders/.env",
            "a\\b",
            "a//b",
        ] {
            assert_eq!(
                set_scope(&state, &one, &handle, scope).err().unwrap().kind,
                ErrorKind::InvalidPath,
                "{scope}"
            );
        }
        assert_eq!(
            resolve(&state, &one, "src_a").unwrap().unwrap().scope,
            "orders"
        );
        // Back to all of what was picked, and no further.
        set_scope(&state, &one, &handle, "").unwrap();
        assert_eq!(
            read(&state, &one, &handle, "docker-compose.yml"),
            ok("services: {}\n")
        );
        assert!(inside("a/b", "a") && inside("a", "a") && inside("a", ""));
        assert!(!inside("ab", "a") && !inside("", "a") && !inside("b/a", "a"));
    }

    #[test]
    fn a_folder_that_moved_or_became_a_link_is_not_read_until_connected_again() {
        let (_dir, state) = test_state();
        let holder = tempdir().unwrap();
        let repo = holder.path().join("repo");
        write(&repo, "a.txt", "first");
        let one = draft(1);
        let handle = connect(&state, &one, "src_a", &repo).unwrap().handle;
        list(&state, &one, &handle, "").unwrap();
        fs::rename(&repo, holder.path().join("moved")).unwrap();
        assert_eq!(read(&state, &one, &handle, "a.txt"), ReadResult::REVOKED);
        assert_eq!(
            list(&state, &one, &handle, "").err().unwrap().kind,
            ErrorKind::NotFound
        );
        assert_eq!(
            revision(&state, &one, &handle).err().unwrap().kind,
            ErrorKind::NotFound
        );
        let resolved = resolve(&state, &one, "src_a").unwrap().unwrap();
        assert!(!resolved.reachable);
        #[cfg(unix)]
        {
            // A link where the folder was, to a folder with the very same file in it.
            std::os::unix::fs::symlink(holder.path().join("moved"), &repo).unwrap();
            assert_eq!(read(&state, &one, &handle, "a.txt"), ReadResult::REVOKED);
            assert!(!resolve(&state, &one, "src_a").unwrap().unwrap().reachable);
            fs::remove_file(&repo).unwrap();
        }
        // Back where it was: the same connection reads it again.
        fs::rename(holder.path().join("moved"), &repo).unwrap();
        list(&state, &one, &handle, "").unwrap();
        assert_eq!(read(&state, &one, &handle, "a.txt"), ok("first"));
        // A connection whose folder is gone can still be forgotten.
        fs::remove_dir_all(&repo).unwrap();
        let unreachable = resolve(&state, &one, "src_a").unwrap().unwrap().handle;
        forget(&state, &one, &unreachable).unwrap();
        assert!(state.settings.get().sources.is_empty());
    }

    #[test]
    fn only_a_folder_that_is_one_project_can_be_connected() {
        let (_dir, state) = test_state();
        let (shop, one) = (shop(), draft(1));
        let canonical = dunce::canonicalize(shop.path()).unwrap();
        assert!(checked_folder(shop.path(), None).is_ok());
        assert!(
            checked_folder(shop.path(), Some(&canonical)).is_err(),
            "the home folder"
        );
        assert!(
            checked_folder(shop.path(), Some(&canonical.join("me"))).is_err(),
            "a folder the home folder is in"
        );
        assert!(checked_folder(shop.path(), Some(canonical.parent().unwrap())).is_ok());
        let top = canonical.ancestors().last().unwrap();
        assert!(checked_folder(top, None).is_err(), "a whole disk");
        assert!(checked_folder(&shop.path().join("docker-compose.yml"), None).is_err());
        assert!(checked_folder(&shop.path().join("absent"), None).is_err());
        for source in ["", " src_a", "src\na", &"s".repeat(129)] {
            assert!(
                connect(&state, &one, source, shop.path()).is_err(),
                "{source:?}"
            );
            assert!(resolve(&state, &one, source).is_err());
        }
        assert!(state.settings.get().sources.is_empty());
        // Refusals say nothing of where anything is.
        let error = connect(&state, &one, "src_a", &shop.path().join("absent"))
            .err()
            .unwrap();
        assert!(
            error.path.is_none() && !error.message.contains("absent"),
            "{error:?}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_picked_link_is_connected_as_the_folder_it_leads_to() {
        let (_dir, state) = test_state();
        let (shop, one) = (shop(), draft(1));
        let holder = tempdir().unwrap();
        let link = holder.path().join("link");
        std::os::unix::fs::symlink(shop.path(), &link).unwrap();
        let handle = connect(&state, &one, "src_a", &link).unwrap().handle;
        let stored = state.settings.get();
        assert_eq!(
            Path::new(
                &stored
                    .source_grant(&key_of(&state, &one), "src_a")
                    .unwrap()
                    .path
            ),
            dunce::canonicalize(shop.path()).unwrap()
        );
        assert_eq!(list(&state, &one, &handle, "").unwrap().paths.len(), 3);
    }

    #[test]
    fn reconnecting_replaces_the_folder_and_only_hints_at_the_commit() {
        let (_dir, state) = test_state();
        let (shop, other, one) = (shop(), tempdir().unwrap(), draft(1));
        let commit = "1111111111111111111111111111111111111111";
        write(other.path(), ".git/HEAD", commit);
        write(
            other.path(),
            &format!(".git/objects/11/{}", &commit[2..]),
            "x",
        );
        write(other.path(), "moved.txt", "moved");
        let old = connect(&state, &one, "src_a", shop.path()).unwrap().handle;
        let again = reconnect(&state, &one, "src_a", other.path(), Some(commit)).unwrap();
        assert_eq!(again.commit, Presence::Contains);
        assert_ne!(again.handle, old);
        assert_eq!(
            read(&state, &one, &old, "orders/pom.xml"),
            ReadResult::REVOKED
        );
        assert_eq!(
            list(&state, &one, &again.handle, "").unwrap().paths,
            vec!["moved.txt"]
        );
        assert_eq!(
            revision(&state, &one, &again.handle)
                .unwrap()
                .commit
                .as_deref(),
            Some(commit)
        );
        assert_eq!(state.settings.get().sources.len(), 1);
        // A folder without it is connected all the same: the person chose it.
        let back = reconnect(&state, &one, "src_a", shop.path(), Some(commit)).unwrap();
        assert_eq!(back.commit, Presence::Unknown);
        assert_eq!(
            reconnect(&state, &one, "src_a", shop.path(), None)
                .unwrap()
                .commit,
            Presence::Unknown
        );
        let last = reconnect(&state, &one, "src_a", shop.path(), Some("x; rm -rf")).unwrap();
        assert_eq!(last.commit, Presence::Unknown);
        // No repository there: no commit, and nothing said of whether the tree is clean.
        assert_eq!(
            serde_json::to_value(revision(&state, &one, &last.handle).unwrap()).unwrap(),
            serde_json::json!({})
        );
    }

    #[test]
    fn the_editor_opens_only_a_readable_file_of_the_source_and_only_once_chosen() {
        let (_dir, state) = test_state();
        let (shop, one) = (shop(), draft(1));
        let handle = connect(&state, &one, "src_a", shop.path()).unwrap().handle;
        assert_eq!(
            editor_address(&state, &one, &handle, "orders/pom.xml", Some(3))
                .err()
                .unwrap()
                .kind,
            ErrorKind::Unsupported
        );
        state
            .settings
            .apply(SettingsPatch {
                source_editor: Some(SourceEditor::VsCode),
                ..Default::default()
            })
            .unwrap();
        let root = dunce::canonicalize(shop.path()).unwrap();
        let made = editor_address(&state, &one, &handle, "orders/pom.xml", Some(3)).unwrap();
        if cfg!(unix) {
            assert_eq!(
                made,
                format!("vscode://file{}/orders/pom.xml:3", root.to_str().unwrap())
            );
        }
        let outside = tempdir().unwrap();
        write(outside.path(), "x.txt", "x");
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path().join("x.txt"), shop.path().join("link.txt"))
            .unwrap();
        let absolute = outside.path().join("x.txt").to_string_lossy().into_owned();
        for path in [
            "../x.txt",
            "/etc/passwd",
            absolute.as_str(),
            "orders/../../x.txt",
            "vscode://file/etc/passwd",
            "https://example.com/x",
            "file:///etc/passwd",
            "orders/pom.xml?x=1",
            "orders/pom.xml#frag",
            "orders/pom.xml:9",
            "orders/pom.xml\n",
            "orders/absent.xml",
            "orders",
            ".env",
            ".git/config",
            "link.txt",
            "",
        ] {
            let error = editor_address(&state, &one, &handle, path, Some(1))
                .err()
                .unwrap();
            assert_eq!(error.kind, ErrorKind::InvalidPath, "{path:?}");
            assert!(error.path.is_none() && !error.message.contains(root.to_str().unwrap()));
        }
        set_scope(&state, &one, &handle, "orders").unwrap();
        assert!(editor_address(&state, &one, &handle, "docker-compose.yml", None).is_err());
        assert!(editor_address(&state, &one, &handle, "orders/pom.xml", None).is_ok());
    }

    /// Connecting a source gives agents nothing: their scope is still the project folders with
    /// agent access on, and a diagram inside a connected folder is not one they can see.
    #[test]
    fn a_connected_source_is_not_in_any_agents_scope() {
        use crate::agent::scope::{enabled_projects, in_scope, DiagramIndex};
        let (_dir, state) = test_state();
        let (shop, project) = (shop(), tempdir().unwrap());
        write(shop.path(), "docs/shop.draftcanvas", diagram("d_in_source"));
        write(project.path(), "a.draftcanvas", diagram("d_in_project"));
        state
            .settings
            .update(|s| {
                s.agent_access = true;
                s.remember_project(LastProject {
                    path: project.path().to_string_lossy().into_owned(),
                    name: "project".into(),
                    agent: true,
                });
            })
            .unwrap();
        let before = enabled_projects(&state);
        connect(&state, &draft(1), "src_a", shop.path()).unwrap();
        let after = enabled_projects(&state);
        assert_eq!(before, after);
        assert_eq!(after.len(), 1);
        assert!(in_scope(&after, &shop.path().join("docs/shop.draftcanvas")).is_none());
        assert!(in_scope(&after, &shop.path().join("orders/pom.xml")).is_none());
        let ids: Vec<String> = DiagramIndex::default()
            .list(&after)
            .into_iter()
            .map(|diagram| diagram.diagram_id)
            .collect();
        assert_eq!(ids, vec!["d_in_project"]);
        // No tool an agent can call names a source, or the reader of code this replaced.
        let tools = include_str!("../../mcp/tools.json");
        for word in [
            "source_",
            "list_code",
            "read_code",
            "search_code",
            "codeFolder",
        ] {
            assert!(!tools.contains(word), "{word}");
        }
        // And the module that decides an agent's scope never reads a connection.
        let scope = include_str!("../agent/scope.rs");
        assert!(!scope.contains("sources") && !scope.contains("SourceGrant"));
    }
}
