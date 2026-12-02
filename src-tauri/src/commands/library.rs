//! The library's commands (`library/`). Every root is named by a handle (a project's, or `drafts`),
//! and only a project on the person's list is one: the page cannot point the library at a folder.

use super::run_blocking;
use crate::errors::AppError;
use crate::library::{
    CachePut, CacheRecordIn, Cleared, LibraryListing, Linked, MetaUpdated, Patch, Policy, ReadItem,
    Root, RootState, ScanDelta, DRAFTS,
};
use crate::project::Limits;
use crate::state::AppState;
use crate::util::lock;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

/// The projects on the person's list, each with the handle the page knows it by. A folder that is
/// not there now still gets one: its scan says it is unavailable, and its entries stay.
pub(crate) fn linked(state: &AppState) -> Vec<Linked> {
    state
        .settings
        .get()
        .projects
        .into_iter()
        .filter(|project| Path::new(&project.path).is_absolute())
        .filter_map(|project| {
            let handle = state
                .grant_project_unwatched(Path::new(&project.path))
                .ok()
                .unwrap_or_else(|| {
                    lock(&state.grants).insert_project(PathBuf::from(&project.path))
                });
            let path = state.project(&handle).ok()?.root.to_str()?.to_string();
            Some(Linked {
                path,
                handle,
                name: project.name,
            })
        })
        .collect()
}

fn root_of(linked: &[Linked], handle: &str) -> Result<Root, AppError> {
    if handle == DRAFTS {
        return Ok(Root::Drafts);
    }
    linked
        .iter()
        .find(|root| root.handle == handle)
        .cloned()
        .map(Root::Project)
        .ok_or_else(AppError::invalid_handle)
}

#[tauri::command]
pub async fn library_list(app: AppHandle) -> Result<LibraryListing, AppError> {
    run_blocking(&app, |_, state| state.library.list(&linked(state))).await
}

#[tauri::command]
pub async fn library_scan(app: AppHandle, root: String) -> Result<ScanDelta, AppError> {
    run_blocking(&app, move |_, state| {
        let linked = linked(state);
        let root = root_of(&linked, &root)?;
        state
            .library
            .scan(&linked, &root, &state.recovery, &Limits::library())
    })
    .await
}

#[tauri::command]
pub async fn library_read_batch(
    app: AppHandle,
    root: String,
    generation: u64,
    ids: Vec<String>,
) -> Result<Vec<ReadItem>, AppError> {
    run_blocking(&app, move |_, state| {
        let linked = linked(state);
        let root = root_of(&linked, &root)?;
        state
            .library
            .read_batch(&linked, &root, generation, &ids, &state.recovery)
    })
    .await
}

#[tauri::command]
pub async fn library_cache_put(
    app: AppHandle,
    root: String,
    generation: u64,
    epoch: u64,
    records: Vec<CacheRecordIn>,
) -> Result<CachePut, AppError> {
    run_blocking(&app, move |_, state| {
        let linked = linked(state);
        let root = root_of(&linked, &root)?;
        state
            .library
            .cache_put(&linked, &root, generation, epoch, records)
    })
    .await
}

#[tauri::command]
pub async fn library_meta_update(
    app: AppHandle,
    patches: Vec<Patch>,
) -> Result<MetaUpdated, AppError> {
    run_blocking(&app, move |_, state| {
        state.library.update(&linked(state), patches)
    })
    .await
}

#[tauri::command]
pub async fn library_set_policy(
    app: AppHandle,
    root: String,
    policy: Policy,
) -> Result<RootState, AppError> {
    run_blocking(&app, move |_, state| {
        let root = root_of(&linked(state), &root)?;
        state.library.set_policy(&root, policy)
    })
    .await
}

#[tauri::command]
pub async fn library_clear_cache(app: AppHandle) -> Result<Cleared, AppError> {
    run_blocking(&app, |_, state| state.library.clear_cache()).await
}
