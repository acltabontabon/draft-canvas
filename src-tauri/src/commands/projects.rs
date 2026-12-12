//! A project is a folder the person picked: its `.draftcanvas` files are listed and opened through
//! handles, and new canvases can be created in it.

use super::documents::{opened_doc, OpenedDoc, SavedAs};
use super::raw::raw_request;
use super::{last_dir, recents_changed, remember_file, remember_project, run_blocking};
use crate::dialogs;
use crate::docio::{create_new_atomic, ensure_document_size, move_atomic, unique_name};
use crate::errors::{AppError, ErrorKind, Subject, Verb};
use crate::grants::{resolve_in_root, Handle};
use crate::paths::{display_path, file_name, sanitize_stem, DOC_EXT};
use crate::project::{scan, Limits, Scan};
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::ipc::Request;
use tauri::AppHandle;

#[derive(Debug, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
    pub handle: Handle,
    pub name: String,
    pub display_path: String,
}

/// The project as the page sees it, without the side effects of opening it.
pub(crate) fn project_info(state: &AppState, root: &Path) -> Result<ProjectInfo, AppError> {
    project_info_with(state, root, true)
}

/// `project_info` for a list of projects: none of them is watched until it is scanned.
pub(crate) fn project_info_unwatched(
    state: &AppState,
    root: &Path,
) -> Result<ProjectInfo, AppError> {
    project_info_with(state, root, false)
}

fn project_info_with(state: &AppState, root: &Path, watch: bool) -> Result<ProjectInfo, AppError> {
    let handle = if watch {
        state.grant_project(root)?
    } else {
        state.grant_project_unwatched(root)?
    };
    let grant = state.project(&handle)?;
    Ok(ProjectInfo {
        handle,
        display_path: display_path(&grant.root),
        name: grant.name,
    })
}

/// Opening a project is also remembering it: it goes to the front of the project list.
pub(crate) fn open_project_at(state: &AppState, root: &Path) -> Result<ProjectInfo, AppError> {
    let info = project_info(state, root)?;
    remember_project(state, &state.project(&info.handle)?.root, &info.name);
    Ok(info)
}

#[tauri::command]
pub async fn pick_project(app: AppHandle) -> Result<Option<ProjectInfo>, AppError> {
    run_blocking(&app, |app, state| {
        let Some(folder) = dialogs::pick_folder(app, last_dir(state)) else {
            return Ok(None);
        };
        let info = open_project_at(state, &folder)?;
        recents_changed(app);
        Ok(Some(info))
    })
    .await
}

/// Re-opens a project from a Recent entry's handle; it may have been deleted since it was listed.
#[tauri::command]
pub async fn open_project(app: AppHandle, handle: String) -> Result<ProjectInfo, AppError> {
    run_blocking(&app, move |app, state| {
        let root = state.project(&handle)?.root;
        let info = open_project_at(state, &root)?;
        recents_changed(app);
        Ok(info)
    })
    .await
}

/// Takes a project off the list. Only the list: the folder and every file in it are left as they are.
fn forget_project(state: &AppState, handle: &str) -> Result<(), AppError> {
    let root = state.project(handle)?.root;
    let path = root
        .to_str()
        .ok_or_else(AppError::invalid_handle)?
        .to_string();
    state.settings.update(|s| s.forget_project(&path))?;
    if let Some(watches) = crate::util::lock(&state.watches).as_mut() {
        watches.remove_under(&root);
    }
    // What the library derived from it goes; its entries and what was decided about them stay.
    let _ = state.library.forget_root(&path);
    Ok(())
}

#[tauri::command]
pub async fn project_forget(app: AppHandle, handle: String) -> Result<(), AppError> {
    run_blocking(&app, move |_, state| forget_project(state, &handle)).await
}

#[tauri::command]
pub async fn project_scan(app: AppHandle, handle: String) -> Result<Scan, AppError> {
    run_blocking(&app, move |_, state| {
        let root = state.project(&handle)?.root;
        let mut result = scan(&root, &Limits::default())?;
        crate::sources::living_of(state, &root, &mut result.files);
        if let Some(watches) = crate::util::lock(&state.watches).as_mut() {
            let mut folders: Vec<PathBuf> = Vec::new();
            for file in &result.files {
                if let Some(parent) = root.join(&file.rel_path).parent() {
                    if !folders.iter().any(|f| f == parent) {
                        folders.push(parent.to_path_buf());
                    }
                }
            }
            // The root too: it was not watched when the list was handed out. One batch, one restart.
            watches.add_all(
                std::iter::once(root.as_path()).chain(
                    folders
                        .iter()
                        .take(crate::watch::SCAN_SHARE)
                        .map(PathBuf::as_path),
                ),
            );
        }
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn project_open_file(
    app: AppHandle,
    project_handle: String,
    rel_path: String,
) -> Result<OpenedDoc, AppError> {
    run_blocking(&app, move |app, state| {
        let path = state.resolve_in_project(&project_handle, &rel_path)?;
        let doc = opened_doc(state, &path)?;
        recents_changed(app);
        Ok(doc)
    })
    .await
}

/// A handle for a file in a project's scan, without opening it: not read, not added to Recent. What
/// "Rename file…" in Find a Diagram needs for a file it has only ever scanned, never opened.
fn grant_file_in_project(
    state: &AppState,
    project_handle: &str,
    rel_path: &str,
) -> Result<Handle, AppError> {
    let path = state.resolve_in_project(project_handle, rel_path)?;
    state.grant_file(&path)
}

#[tauri::command]
pub async fn project_grant_file(
    app: AppHandle,
    project_handle: String,
    rel_path: String,
) -> Result<Handle, AppError> {
    run_blocking(&app, move |_, state| {
        grant_file_in_project(state, &project_handle, &rel_path)
    })
    .await
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
pub struct MovedFile {
    pub handle: Handle,
    pub name: String,
    pub display_path: String,
}

/// "Move to Project…": moves a file into a project's top folder, keeping its name. A name already
/// taken there is refused (`AlreadyExists`) so the page can ask; `keep_both` answers that question
/// with the next free name ("Checkout 2"). Never an overwrite, never a touch of the document's title.
pub(crate) fn move_file_now(
    state: &AppState,
    handle: &str,
    project_handle: &str,
    keep_both: bool,
) -> Result<MovedFile, AppError> {
    let grant = state.file(handle)?;
    let root = state.project(project_handle)?.root;
    let target = if grant.path.parent() == Some(root.as_path()) {
        // Already there: nothing to move, however the question was asked.
        grant.path.clone()
    } else if keep_both {
        root.join(unique_name(&root, &grant.name, &format!(".{DOC_EXT}")))
    } else {
        root.join(format!("{}.{DOC_EXT}", grant.name))
    };
    if target != grant.path {
        move_atomic(&grant.path, &target)?;
    }
    let new_handle = state.grant_file(&target)?;
    state.retire_file_handle(handle, &new_handle);
    let new_grant = state.file(&new_handle)?;
    // The same document in another folder: what it was connected to stays connected.
    crate::sources::file_moved(state, &grant.path, &new_grant.path);
    // The library's entry goes with it. Best effort, as for Recent below: the move itself is done.
    let _ = state.library.file_moved(&grant.path, &new_grant.path);
    // A Recent entry is best-effort. The caller still needs the new handle after a successful move.
    let _ = state
        .recents
        .rename(&grant.path, &new_grant.path, &new_grant.name);
    Ok(MovedFile {
        handle: new_handle,
        display_path: display_path(&new_grant.path),
        name: new_grant.name,
    })
}

#[tauri::command]
pub async fn project_move_file(
    app: AppHandle,
    handle: String,
    project_handle: String,
    keep_both: bool,
) -> Result<MovedFile, AppError> {
    run_blocking(&app, move |app, state| {
        let moved = move_file_now(state, &handle, &project_handle, keep_both)?;
        recents_changed(app);
        Ok(moved)
    })
    .await
}

/// The file `rel_path` names in a project, for deleting: a plain relative path to a `.draftcanvas`
/// inside the root (`resolve_in_root`), with no link anywhere on the way (what is named is exactly
/// what goes), and a regular file. `send` moves it away; the system's Trash outside tests.
fn trash_in_project(
    state: &AppState,
    project_handle: &str,
    rel_path: &str,
    send: impl FnOnce(&Path) -> Result<(), AppError>,
) -> Result<PathBuf, AppError> {
    let root = state.project(project_handle)?.root;
    let path = resolve_in_root(&root, rel_path)?;
    if !path.components().eq(root.join(rel_path).components()) {
        return Err(AppError::invalid_path(
            "That file is reached through a link, so Draft Canvas won't delete it.",
        ));
    }
    let meta = fs::symlink_metadata(&path)
        .map_err(|e| AppError::from_io(&e, Verb::Save, Subject::Path(&path)))?;
    if !meta.file_type().is_file() {
        return Err(AppError::not_a_document(&path));
    }
    send(&path)?;
    Ok(path)
}

fn to_system_trash(path: &Path) -> Result<(), AppError> {
    #[allow(unused_mut)]
    let mut context = trash::TrashContext::new();
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        // The system's own call. Asking Finder through a script would need permission to control it.
        context.set_delete_method(DeleteMethod::NsFileManager);
    }
    context.delete(path).map_err(|_| {
        AppError::new(
            ErrorKind::Io,
            format!("{} couldn't be moved to the Trash.", file_name(path)),
        )
        .at(Some(display_path(path)))
    })
}

#[tauri::command]
pub async fn project_trash_file(
    app: AppHandle,
    project_handle: String,
    rel_path: String,
) -> Result<(), AppError> {
    run_blocking(&app, move |app, state| {
        let path = trash_in_project(state, &project_handle, &rel_path, to_system_trash)?;
        // Best effort: the file is in the Trash either way. The library's next scan finds it gone and
        // keeps what was decided about it; its connections stay for a file put back where it was.
        let _ = state.recents.remove(&path);
        recents_changed(app);
        Ok(())
    })
    .await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewInProjectMeta {
    project_handle: Handle,
    name: String,
    /// The draft this save is of, when it is one (`SaveAsMeta::draft`).
    #[serde(default)]
    draft: Option<String>,
}

/// Creates a new document in the project folder under the first free name ("Untitled canvas",
/// "Untitled canvas 2", …). The page suggests a name; it never chooses a place.
fn create_in_project(
    state: &AppState,
    project_handle: &str,
    name: &str,
    bytes: &[u8],
) -> Result<SavedAs, AppError> {
    ensure_document_size(bytes.len())?;
    let root = state.project(project_handle)?.root;
    let file = unique_name(&root, &sanitize_stem(name), &format!(".{DOC_EXT}"));
    let target = root.join(file);
    let stamp = create_new_atomic(&target, bytes)?;
    let handle = state.grant_file(&target)?;
    let grant = state.file(&handle)?;
    remember_file(state, &grant.path, &grant.name);
    Ok(SavedAs {
        handle,
        display_path: display_path(&grant.path),
        name: grant.name,
        stamp,
    })
}

#[tauri::command]
pub async fn project_save_new(app: AppHandle, request: Request<'_>) -> Result<SavedAs, AppError> {
    let (meta, bytes) = raw_request::<NewInProjectMeta>(&request)?;
    let bytes = bytes.to_vec();
    run_blocking(&app, move |app, state| {
        let saved = create_in_project(state, &meta.project_handle, &meta.name, &bytes)?;
        if let Some(draft) = meta.draft.as_deref() {
            let path = state.file(&saved.handle)?.path;
            crate::sources::draft_saved(state, draft, &path);
            // The draft's library entry is the file's now; best effort, the save is done.
            let _ = state.library.draft_saved(draft, &path);
        }
        recents_changed(app);
        Ok(saved)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::testing::{doc, test_state};
    use crate::docio::{check_stamp, StampCheck};
    use crate::errors::ErrorKind;
    use serde_json::json;
    use std::fs;

    #[test]
    fn opening_a_project_grants_names_and_remembers_it() {
        let (dir, state) = test_state();
        let folder = dir.path().join("Payments");
        fs::create_dir(&folder).unwrap();
        let info = open_project_at(&state, &folder).unwrap();
        assert_eq!(info.name, "Payments");
        assert!(info.display_path.ends_with("Payments"));
        assert_eq!(
            state.project(&info.handle).unwrap().root,
            dunce::canonicalize(&folder).unwrap()
        );

        // A project lives on the project list; Recent is for files.
        assert!(state.recents.list().unwrap().items.is_empty());
        let settings = state.settings.get();
        assert_eq!(settings.projects[0].name, "Payments");
        assert_eq!(
            settings.last_dir.as_deref(),
            dunce::canonicalize(&folder).unwrap().to_str()
        );
    }

    /// Renamed in Explorer or Finder by case only, a project's stored spelling no longer matched its
    /// canonical path: opening it again listed it twice, and Remove from Home removed nothing.
    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn a_project_renamed_only_in_case_is_listed_once_and_can_be_removed() {
        let (dir, state) = test_state();
        let folder = dir.path().join("Payments");
        fs::create_dir(&folder).unwrap();
        open_project_at(&state, &folder).unwrap();
        let renamed = dir.path().join("payments");
        fs::rename(&folder, &renamed).unwrap();
        let again = open_project_at(&state, &renamed).unwrap();
        assert_eq!(state.settings.get().projects.len(), 1);
        forget_project(&state, &again.handle).unwrap();
        assert!(state.settings.get().projects.is_empty());
    }

    #[test]
    fn several_projects_are_kept_and_one_can_be_let_go_without_touching_it() {
        let (dir, state) = test_state();
        for name in ["Payments", "Search", "Billing"] {
            fs::create_dir(dir.path().join(name)).unwrap();
        }
        let payments = open_project_at(&state, &dir.path().join("Payments")).unwrap();
        open_project_at(&state, &dir.path().join("Search")).unwrap();
        open_project_at(&state, &dir.path().join("Billing")).unwrap();
        let names = |state: &AppState| {
            state
                .settings
                .get()
                .projects
                .iter()
                .map(|p| p.name.clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(names(&state), ["Billing", "Search", "Payments"]);

        // Opening one again brings it to the front.
        open_project_at(&state, &dir.path().join("Payments")).unwrap();
        assert_eq!(names(&state), ["Payments", "Billing", "Search"]);

        forget_project(&state, &payments.handle).unwrap();
        assert_eq!(names(&state), ["Billing", "Search"]);
        assert!(dir.path().join("Payments").is_dir());
        assert_eq!(
            forget_project(&state, "h_unknown").err().unwrap().kind,
            ErrorKind::InvalidHandle
        );
    }

    #[test]
    fn a_file_is_not_a_project() {
        let (dir, state) = test_state();
        let file = doc(&dir, "a.draftcanvas", "{}");
        assert_eq!(
            open_project_at(&state, &file).err().unwrap().kind,
            ErrorKind::InvalidPath
        );
        assert!(state.recents.list().unwrap().items.is_empty());
    }

    /// Moved into a project by the app: the same document, still connected to its sources.
    #[test]
    fn a_moved_file_keeps_what_it_was_connected_to() {
        use crate::sources::{connect, resolve, DocRef};
        let (dir, state) = test_state();
        // Named as a source can be: the default name begins with a dot, which no source does.
        let source = tempfile::Builder::new()
            .prefix("source-")
            .tempdir()
            .unwrap();
        fs::write(source.path().join("pom.xml"), "<project/>").unwrap();
        let diagram = r#"{"format":"draft-canvas","version":15,"metadata":{"id":"d_checkout","title":"x"},"nodes":[],"edges":[]}"#;
        let path = doc(&dir, "inbox/checkout.draftcanvas", diagram);
        fs::create_dir(dir.path().join("Payments")).unwrap();
        let project = open_project_at(&state, &dir.path().join("Payments")).unwrap();
        let handle = state.grant_file(&path).unwrap();
        let connected = connect(
            &state,
            &DocRef::Handle(handle.clone()),
            "src_a",
            source.path(),
        )
        .unwrap();

        let moved = move_file_now(&state, &handle, &project.handle, false).unwrap();
        let after = DocRef::Handle(moved.handle);
        assert_eq!(
            resolve(&state, &after, "src_a").unwrap().unwrap().handle,
            connected.handle
        );
        assert!(resolve(&state, &DocRef::Handle(handle), "src_a").is_err());
        assert_eq!(state.settings.get().sources.len(), 1);
    }

    #[test]
    fn moving_a_file_carries_its_recent_entry_into_the_project() {
        let (dir, state) = test_state();
        let path = doc(&dir, "inbox/checkout.draftcanvas", "{\"x\":1}");
        fs::create_dir(dir.path().join("Payments")).unwrap();
        let project = open_project_at(&state, &dir.path().join("Payments")).unwrap();
        let handle = state.grant_file(&path).unwrap();
        remember_file(&state, &state.file(&handle).unwrap().path, "checkout");

        let moved = move_file_now(&state, &handle, &project.handle, false).unwrap();
        let target = dunce::canonicalize(dir.path().join("Payments"))
            .unwrap()
            .join("checkout.draftcanvas");
        assert_eq!(moved.name, "checkout");
        assert_eq!(state.file(&moved.handle).unwrap().path, target);
        assert!(!path.exists());
        assert_eq!(fs::read_to_string(&target).unwrap(), "{\"x\":1}");
        let recents = state.recents.list().unwrap().items;
        assert_eq!(recents.len(), 1);
        assert_eq!(Path::new(&recents[0].path), target);

        // The handle the file had before the move names nothing now.
        assert_eq!(
            state.file(&handle).err().unwrap().kind,
            ErrorKind::InvalidHandle
        );

        // Asked again, it is already there: nothing moves, nothing is renumbered, and it keeps its handle.
        let again = move_file_now(&state, &moved.handle, &project.handle, true).unwrap();
        assert_eq!(again.handle, moved.handle);
        assert_eq!(state.file(&again.handle).unwrap().path, target);
    }

    #[test]
    fn returns_the_moved_file_even_when_recents_are_unreadable() {
        let (dir, state) = test_state();
        let old = doc(&dir, "inbox/checkout.draftcanvas", "{}");
        let root = dir.path().join("Payments");
        fs::create_dir(&root).unwrap();
        let project = open_project_at(&state, &root).unwrap();
        let handle = state.grant_file(&old).unwrap();
        fs::create_dir_all(dir.path().join("config/recents.json")).unwrap();

        let moved = move_file_now(&state, &handle, &project.handle, false).unwrap();

        assert!(!old.exists());
        let new_path = state.file(&moved.handle).unwrap().path;
        assert!(new_path.ends_with("Payments/checkout.draftcanvas"));
        assert_eq!(fs::read_to_string(new_path).unwrap(), "{}");
    }

    #[test]
    fn a_name_taken_in_the_project_is_refused_unless_both_are_kept() {
        let (dir, state) = test_state();
        let path = doc(&dir, "inbox/checkout.draftcanvas", "mine");
        doc(&dir, "Payments/checkout.draftcanvas", "theirs");
        let project = open_project_at(&state, &dir.path().join("Payments")).unwrap();
        let handle = state.grant_file(&path).unwrap();

        let err = move_file_now(&state, &handle, &project.handle, false)
            .err()
            .unwrap();
        assert_eq!(err.kind, ErrorKind::AlreadyExists);
        assert_eq!(fs::read_to_string(&path).unwrap(), "mine");

        let moved = move_file_now(&state, &handle, &project.handle, true).unwrap();
        assert_eq!(moved.name, "checkout 2");
        assert_eq!(
            fs::read_to_string(dir.path().join("Payments/checkout.draftcanvas")).unwrap(),
            "theirs"
        );
        assert_eq!(
            fs::read_to_string(dir.path().join("Payments/checkout 2.draftcanvas")).unwrap(),
            "mine"
        );
    }

    #[test]
    fn scan_and_open_go_through_the_project_handle() {
        let (dir, state) = test_state();
        doc(&dir, "proj/a.draftcanvas", "{\"a\":1}");
        doc(&dir, "proj/sub/b.draftcanvas", "{\"b\":2}");
        let info = open_project_at(&state, &dir.path().join("proj")).unwrap();

        let listing = scan(
            &state.project(&info.handle).unwrap().root,
            &Limits::default(),
        )
        .unwrap();
        let rels: Vec<&str> = listing.files.iter().map(|f| f.rel_path.as_str()).collect();
        assert_eq!(rels, ["a.draftcanvas", "sub/b.draftcanvas"]);

        let path = state
            .resolve_in_project(&info.handle, "sub/b.draftcanvas")
            .unwrap();
        let opened = opened_doc(&state, &path).unwrap();
        assert_eq!(
            (opened.name.as_str(), opened.text.as_str()),
            ("b", "{\"b\":2}")
        );
        assert!(state
            .resolve_in_project(&info.handle, "../outside.draftcanvas")
            .is_err());
        assert!(state
            .resolve_in_project("h_unknown", "a.draftcanvas")
            .is_err());
    }

    #[test]
    fn grant_file_hands_back_a_handle_without_reading_or_remembering() {
        let (dir, state) = test_state();
        doc(&dir, "proj/a.draftcanvas", "{\"a\":1}");
        let info = open_project_at(&state, &dir.path().join("proj")).unwrap();
        let handle = grant_file_in_project(&state, &info.handle, "a.draftcanvas").unwrap();
        assert_eq!(state.file(&handle).unwrap().name, "a");
        // Granting reuses the same handle `open_project_file`/`opened_doc` would (same canonical path).
        assert_eq!(
            handle,
            state
                .grant_file(
                    &state
                        .resolve_in_project(&info.handle, "a.draftcanvas")
                        .unwrap()
                )
                .unwrap()
        );
        assert!(state.recents.list().unwrap().items.is_empty());
        assert!(
            grant_file_in_project(&state, &info.handle, "../escape.draftcanvas").is_err(),
            "still refuses to leave the project"
        );
    }

    #[test]
    fn new_canvases_take_the_first_free_name_and_never_overwrite() {
        let (dir, state) = test_state();
        fs::create_dir(dir.path().join("proj")).unwrap();
        let info = open_project_at(&state, &dir.path().join("proj")).unwrap();

        let first =
            create_in_project(&state, &info.handle, "Untitled canvas", b"{\"n\":1}").unwrap();
        let second =
            create_in_project(&state, &info.handle, "Untitled canvas", b"{\"n\":2}").unwrap();
        let third = create_in_project(
            &state,
            &info.handle,
            "Untitled canvas.draftcanvas",
            b"{\"n\":3}",
        )
        .unwrap();
        assert_eq!(
            [
                first.name.as_str(),
                second.name.as_str(),
                third.name.as_str()
            ],
            ["Untitled canvas", "Untitled canvas 2", "Untitled canvas 3"]
        );
        assert_eq!(
            fs::read_to_string(dir.path().join("proj/Untitled canvas.draftcanvas")).unwrap(),
            "{\"n\":1}"
        );
        assert_eq!(
            fs::read_to_string(dir.path().join("proj/Untitled canvas 2.draftcanvas")).unwrap(),
            "{\"n\":2}"
        );
        assert_eq!(
            check_stamp(
                &dir.path().join("proj/Untitled canvas 3.draftcanvas"),
                &third.stamp
            ),
            StampCheck::Unchanged
        );
        assert_ne!(first.handle, second.handle);
        assert_eq!(
            state.file(&second.handle).unwrap().name,
            "Untitled canvas 2"
        );
    }

    #[test]
    fn a_project_registered_as_both_parent_and_child_scans_without_error() {
        let (dir, state) = test_state();
        doc(&dir, "parent/child/a.draftcanvas", "{\"a\":1}");
        doc(&dir, "parent/b.draftcanvas", "{\"b\":2}");
        let parent = open_project_at(&state, &dir.path().join("parent")).unwrap();
        let child = open_project_at(&state, &dir.path().join("parent/child")).unwrap();
        assert_ne!(parent.handle, child.handle);

        let parent_scan = scan(
            &state.project(&parent.handle).unwrap().root,
            &Limits::default(),
        )
        .unwrap();
        let parent_rels: Vec<&str> = parent_scan
            .files
            .iter()
            .map(|f| f.rel_path.as_str())
            .collect();
        assert_eq!(parent_rels, ["b.draftcanvas", "child/a.draftcanvas"]);

        let child_scan = scan(
            &state.project(&child.handle).unwrap().root,
            &Limits::default(),
        )
        .unwrap();
        let child_rels: Vec<&str> = child_scan
            .files
            .iter()
            .map(|f| f.rel_path.as_str())
            .collect();
        assert_eq!(child_rels, ["a.draftcanvas"]);

        // Both registrations are kept: neither one is dropped for overlapping the other.
        assert_eq!(state.settings.get().projects.len(), 2);
    }

    #[test]
    fn a_suggested_name_cannot_leave_the_project_folder() {
        let (dir, state) = test_state();
        fs::create_dir(dir.path().join("proj")).unwrap();
        let info = open_project_at(&state, &dir.path().join("proj")).unwrap();
        let saved = create_in_project(&state, &info.handle, "../../escape", b"{}").unwrap();
        let path = state.file(&saved.handle).unwrap().path;
        assert_eq!(
            path.parent().unwrap(),
            dunce::canonicalize(dir.path().join("proj")).unwrap()
        );
        assert!(!dir.path().join("escape.draftcanvas").exists());
    }

    #[test]
    fn creating_needs_a_project_handle() {
        let (dir, state) = test_state();
        let file_handle = state.grant_file(&doc(&dir, "a.draftcanvas", "{}")).unwrap();
        for handle in ["h_unknown", file_handle.as_str()] {
            assert_eq!(
                create_in_project(&state, handle, "x", b"{}")
                    .err()
                    .unwrap()
                    .kind,
                ErrorKind::InvalidHandle
            );
        }
    }

    #[test]
    fn the_wire_shapes_match_the_typescript_types() {
        let info = ProjectInfo {
            handle: "h_1".into(),
            name: "P".into(),
            display_path: "~/P".into(),
        };
        assert_eq!(
            serde_json::to_value(info).unwrap(),
            json!({"handle": "h_1", "name": "P", "displayPath": "~/P"})
        );
        let meta: NewInProjectMeta =
            serde_json::from_value(json!({"projectHandle": "h_2", "name": "Untitled canvas"}))
                .unwrap();
        assert_eq!(
            (meta.project_handle.as_str(), meta.name.as_str()),
            ("h_2", "Untitled canvas")
        );
    }

    #[test]
    fn only_a_plain_diagram_file_inside_the_project_is_sent_to_the_trash() {
        let (dir, state) = test_state();
        let folder = dir.path().join("Payments");
        fs::create_dir(&folder).unwrap();
        let project = open_project_at(&state, &folder).unwrap().handle;
        doc(&dir, "Payments/flows/checkout.draftcanvas", "{}");
        doc(&dir, "Payments/notes.txt", "x");
        doc(&dir, "outside.draftcanvas", "{}");
        fs::create_dir(folder.join("folder.draftcanvas")).unwrap();

        let sent = std::cell::RefCell::new(Vec::new());
        let attempt = |rel: &str| {
            trash_in_project(&state, &project, rel, |p| {
                sent.borrow_mut().push(p.to_path_buf());
                Ok(())
            })
        };
        let kind = |rel: &str| attempt(rel).err().unwrap().kind;

        assert_eq!(kind("../outside.draftcanvas"), ErrorKind::InvalidPath);
        assert_eq!(
            kind("flows/../../outside.draftcanvas"),
            ErrorKind::InvalidPath
        );
        assert_eq!(
            kind(dir.path().join("outside.draftcanvas").to_str().unwrap()),
            ErrorKind::InvalidPath
        );
        assert_eq!(kind("notes.txt"), ErrorKind::InvalidPath);
        assert_eq!(kind(""), ErrorKind::InvalidPath);
        assert_eq!(kind("missing.draftcanvas"), ErrorKind::NotFound);
        assert_eq!(kind("folder.draftcanvas"), ErrorKind::NotADocument);
        assert_eq!(
            trash_in_project(&state, "h_forged", "flows/checkout.draftcanvas", |_| Ok(()))
                .err()
                .unwrap()
                .kind,
            ErrorKind::InvalidHandle
        );
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(
                dir.path().join("outside.draftcanvas"),
                folder.join("link.draftcanvas"),
            )
            .unwrap();
            std::os::unix::fs::symlink(folder.join("flows"), folder.join("linked")).unwrap();
            assert_eq!(kind("link.draftcanvas"), ErrorKind::InvalidPath);
            assert_eq!(kind("linked/checkout.draftcanvas"), ErrorKind::InvalidPath);
            std::os::unix::fs::symlink(
                folder.join("flows/checkout.draftcanvas"),
                folder.join("inner.draftcanvas"),
            )
            .unwrap();
            assert_eq!(
                kind("inner.draftcanvas"),
                ErrorKind::InvalidPath,
                "a link to a diagram inside the project is still a link"
            );
        }
        assert!(
            sent.borrow().is_empty(),
            "nothing refused reached the Trash"
        );

        let path = attempt("flows/checkout.draftcanvas").unwrap();
        assert_eq!(
            *sent.borrow(),
            [dunce::canonicalize(folder.join("flows/checkout.draftcanvas")).unwrap()]
        );
        assert_eq!(path, sent.borrow()[0]);
    }
}
