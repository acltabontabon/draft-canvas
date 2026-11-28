//! Connected sources, as the page asks for them (`sources/`). The page says which document it
//! means with what it holds for that document (`DocRef`: the file's own handle, or the draft's
//! id), holds a handle for each source, and names files by their path inside the source. Where a
//! source is never crosses this boundary, in an answer or in an error, and no command takes an id
//! of a diagram: which document a connection belongs to is never the page's word.

use super::{last_dir, run_blocking};
use crate::dialogs;
use crate::errors::{AppError, ErrorKind};
use crate::sources::reader::{Listing, ReadResult};
use crate::sources::{self, Connected, DocRef, Reconnected, Resolved, Revision};
use tauri::AppHandle;

/// The person picks the folder for a source, in the system's own dialog. `None` when they close
/// it without choosing.
#[tauri::command]
pub async fn source_connect(
    app: AppHandle,
    doc: DocRef,
    source_id: String,
) -> Result<Option<Connected>, AppError> {
    run_blocking(&app, move |app, state| {
        let Some(folder) = dialogs::pick_folder(app, last_dir(state)) else {
            return Ok(None);
        };
        sources::connect(state, &doc, &source_id, &folder).map(Some)
    })
    .await
}

/// The person picks a folder again for a source its diagram already lists. Nothing is matched for
/// them; the answer only says whether the folder holds `commit`, the one the last snapshot was read
/// at, for the page to show beside the choice already made.
#[tauri::command]
pub async fn source_reconnect(
    app: AppHandle,
    doc: DocRef,
    source_id: String,
    commit: Option<String>,
) -> Result<Option<Reconnected>, AppError> {
    run_blocking(&app, move |app, state| {
        let Some(folder) = dialogs::pick_folder(app, last_dir(state)) else {
            return Ok(None);
        };
        sources::reconnect(state, &doc, &source_id, &folder, commit.as_deref()).map(Some)
    })
    .await
}

/// A handle for the connection this device already has for a document's source, after the app was
/// started again. No dialog, and `None` when there is none.
#[tauri::command]
pub async fn source_resolve(
    app: AppHandle,
    doc: DocRef,
    source_id: String,
) -> Result<Option<Resolved>, AppError> {
    run_blocking(&app, move |_, state| {
        sources::resolve(state, &doc, &source_id)
    })
    .await
}

/// A draft was saved to a file: what the draft was connected to, the file is connected to now.
/// A file the app renames or moves needs no such call: those commands carry its connections
/// themselves.
#[tauri::command]
pub async fn source_follow(app: AppHandle, draft: String, handle: String) -> Result<(), AppError> {
    run_blocking(&app, move |_, state| {
        sources::follow(state, &draft, &handle)
    })
    .await
}

#[tauri::command]
pub async fn source_set_scope(
    app: AppHandle,
    doc: DocRef,
    handle: String,
    scope: String,
) -> Result<(), AppError> {
    run_blocking(&app, move |_, state| {
        sources::set_scope(state, &doc, &handle, &scope)
    })
    .await
}

#[tauri::command]
pub async fn source_list(
    app: AppHandle,
    doc: DocRef,
    handle: String,
    scope: String,
) -> Result<Listing, AppError> {
    run_blocking(&app, move |_, state| {
        sources::list(state, &doc, &handle, &scope)
    })
    .await
}

#[tauri::command]
pub async fn source_read(
    app: AppHandle,
    doc: DocRef,
    handle: String,
    path: String,
) -> Result<ReadResult, AppError> {
    run_blocking(&app, move |_, state| {
        Ok(sources::read(state, &doc, &handle, &path))
    })
    .await
}

#[tauri::command]
pub async fn source_revision(
    app: AppHandle,
    doc: DocRef,
    handle: String,
) -> Result<Revision, AppError> {
    run_blocking(&app, move |_, state| {
        sources::revision(state, &doc, &handle)
    })
    .await
}

#[tauri::command]
pub async fn source_forget(app: AppHandle, doc: DocRef, handle: String) -> Result<(), AppError> {
    run_blocking(&app, move |_, state| sources::forget(state, &doc, &handle)).await
}

/// Opens one of a source's files in the editor chosen in Settings. The address is made in Rust
/// (`sources/editor.rs`); the page gives a path inside the source and a line, and nothing else.
///
/// Nothing in this app's command layer tells a call made from a person's click from any other
/// call the page makes, so none is asked for here: what bounds this is that the editor is one of
/// a fixed list, off until chosen, and the file is one the source's own rules allow to be read.
#[tauri::command]
pub async fn source_open_in_editor(
    app: AppHandle,
    doc: DocRef,
    handle: String,
    path: String,
    line: Option<u32>,
) -> Result<(), AppError> {
    run_blocking(&app, move |_, state| {
        let address = sources::editor_address(state, &doc, &handle, &path, line)?;
        tauri_plugin_opener::open_url(address, None::<&str>)
            .map_err(|_| AppError::new(ErrorKind::Io, "Draft Canvas couldn't open that editor."))
    })
    .await
}
