//! Recovery copies as the page sees them. The page names a file by handle; the path Rust stores beside
//! the snapshot is resolved here, so the page never supplies (or reads back) one.

use super::raw::raw_request;
use super::run_blocking;
use crate::errors::AppError;
use crate::grants::Handle;
use crate::paths::display_path;
use crate::recovery::StoredOrigin;
use crate::state::AppState;
use crate::util::now_ms;
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::ipc::Request;
use tauri::AppHandle;

#[derive(Debug, PartialEq, Eq, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
enum WriteOrigin {
    Quick,
    File { handle: Handle, base_stamp: String },
}

#[derive(Debug, Deserialize)]
struct WriteMeta {
    id: String,
    origin: WriteOrigin,
    title: String,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum RecoveryOrigin {
    Quick,
    File {
        name: String,
        display_path: String,
        handle: Handle,
        /// The file's stamp when the snapshot's edits began — what "the disk has moved on since" is
        /// judged against when the copy is recovered.
        base_stamp: String,
    },
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryEntry {
    pub id: String,
    pub origin: RecoveryOrigin,
    pub title: String,
    pub updated_at: u64,
    pub bytes: u64,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct RecoveryText {
    pub text: String,
}

fn write_recovery(state: &AppState, meta: WriteMeta, bytes: &[u8]) -> Result<(), AppError> {
    let origin = match meta.origin {
        WriteOrigin::Quick => StoredOrigin::Quick,
        WriteOrigin::File { handle, base_stamp } => {
            let grant = state.file(&handle)?;
            let path = grant
                .path
                .to_str()
                .ok_or_else(|| AppError::invalid_path("That file's location can't be stored."))?
                .to_string();
            StoredOrigin::File { path, base_stamp }
        }
    };
    state
        .recovery
        .write(&meta.id, origin, &meta.title, bytes, now_ms())
}

/// A snapshot of a named file is offered against that file, with a handle so the page can tell whether
/// it is the document already open. If the file has since gone (or can no longer be opened) the
/// snapshot is still worth keeping, so it is offered as a quick draft instead of being hidden.
fn recovery_entries(state: &AppState) -> Result<Vec<RecoveryEntry>, AppError> {
    Ok(state
        .recovery
        .list()?
        .into_iter()
        .map(|e| RecoveryEntry {
            origin: match &e.origin {
                StoredOrigin::Quick => RecoveryOrigin::Quick,
                StoredOrigin::File { path, base_stamp } => {
                    file_origin(state, path, base_stamp).unwrap_or(RecoveryOrigin::Quick)
                }
            },
            id: e.id,
            title: e.title,
            updated_at: e.updated_at,
            bytes: e.bytes,
        })
        .collect())
}

fn file_origin(state: &AppState, path: &str, base_stamp: &str) -> Option<RecoveryOrigin> {
    // Only to name the file and tell whether it is the one open; opening it is what watches it.
    let handle = state.grant_file_unwatched(Path::new(path)).ok()?;
    let grant = state.file(&handle).ok()?;
    Some(RecoveryOrigin::File {
        display_path: display_path(&grant.path),
        name: grant.name,
        handle,
        base_stamp: base_stamp.to_string(),
    })
}

#[tauri::command]
pub async fn recovery_write(app: AppHandle, request: Request<'_>) -> Result<(), AppError> {
    let (meta, bytes) = raw_request::<WriteMeta>(&request)?;
    let bytes = bytes.to_vec();
    run_blocking(&app, move |_, state| write_recovery(state, meta, &bytes)).await
}

#[tauri::command]
pub async fn recovery_list(app: AppHandle) -> Result<Vec<RecoveryEntry>, AppError> {
    run_blocking(&app, |_, state| recovery_entries(state)).await
}

#[tauri::command]
pub async fn recovery_read(app: AppHandle, id: String) -> Result<RecoveryText, AppError> {
    run_blocking(&app, move |_, state| {
        Ok(RecoveryText {
            text: state.recovery.read(&id)?,
        })
    })
    .await
}

#[tauri::command]
pub async fn recovery_discard(app: AppHandle, id: String) -> Result<(), AppError> {
    run_blocking(&app, move |_, state| {
        state.recovery.discard(&id)?;
        // A draft that is gone is connected to nothing. One saved to a file was moved there first
        // (`source_follow`), so there is nothing left under the draft to lose.
        crate::sources::draft_gone(state, &id);
        // Its library entry has nowhere to be; what was decided about it stays.
        let _ = state.library.draft_discarded(&id);
        Ok(())
    })
    .await
}

/// A quick draft in Recently deleted, as the page sees it.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedDraft {
    pub id: String,
    pub title: String,
    pub deleted_at_ms: u64,
    pub expires_at_ms: u64,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct RestoredDraft {
    pub id: String,
}

fn trash_draft(state: &AppState, id: &str) -> Result<(), AppError> {
    state.recovery.trash(id, now_ms())?;
    // Its library entry is unavailable and keeps what was decided, for a restore to bind again. Its
    // connections stay: the draft may come back (`purge` is what lets them go).
    let _ = state.library.draft_discarded(id);
    Ok(())
}

fn deleted_drafts(state: &AppState) -> Result<Vec<DeletedDraft>, AppError> {
    let (entries, expired) = state.recovery.deleted_list_expiring(now_ms())?;
    // Gone for good after 30 days: connected to nothing, as after `purge`.
    for id in &expired {
        crate::sources::draft_gone(state, id);
    }
    Ok(entries
        .into_iter()
        .map(|e| DeletedDraft {
            id: e.id,
            title: e.title,
            deleted_at_ms: e.deleted_at_ms,
            expires_at_ms: e.expires_at_ms,
        })
        .collect())
}

fn restore_draft(state: &AppState, id: &str) -> Result<RestoredDraft, AppError> {
    let to = state.recovery.restore(id)?;
    // Best effort: the draft is back either way, and a scan finds it if this could not.
    let _ = state.library.draft_restored(id, &to);
    Ok(RestoredDraft { id: to })
}

fn purge_draft(state: &AppState, id: &str) -> Result<bool, AppError> {
    let purged = state.recovery.purge(id)?;
    if purged {
        crate::sources::draft_gone(state, id);
    }
    Ok(purged)
}

#[tauri::command]
pub async fn recovery_trash(app: AppHandle, id: String) -> Result<(), AppError> {
    run_blocking(&app, move |_, state| trash_draft(state, &id)).await
}

#[tauri::command]
pub async fn recovery_deleted(app: AppHandle) -> Result<Vec<DeletedDraft>, AppError> {
    run_blocking(&app, |_, state| deleted_drafts(state)).await
}

#[tauri::command]
pub async fn recovery_restore(app: AppHandle, id: String) -> Result<RestoredDraft, AppError> {
    run_blocking(&app, move |_, state| restore_draft(state, &id)).await
}

#[tauri::command]
pub async fn recovery_purge(app: AppHandle, id: String) -> Result<bool, AppError> {
    run_blocking(&app, move |_, state| purge_draft(state, &id)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::testing::{doc, test_state};
    use crate::errors::ErrorKind;
    use serde_json::json;
    use std::fs;

    const Q: &str = "q_3f2b8c1e-9d4a-4c55-8a1b-0e7f6d5c4b3a";
    const F: &str = "f_11111111-2222-4333-8444-555555555555";

    fn meta(id: &str, origin: serde_json::Value) -> WriteMeta {
        serde_json::from_value(json!({"id": id, "origin": origin, "title": "Sketch"})).unwrap()
    }

    #[test]
    fn the_page_describes_origins_the_way_typescript_does() {
        let quick: WriteOrigin = serde_json::from_value(json!({"kind": "quick"})).unwrap();
        assert_eq!(quick, WriteOrigin::Quick);
        let file: WriteOrigin = serde_json::from_value(
            json!({"kind": "file", "handle": "h_1", "baseStamp": "v1:1:1:aa"}),
        )
        .unwrap();
        assert_eq!(
            file,
            WriteOrigin::File {
                handle: "h_1".into(),
                base_stamp: "v1:1:1:aa".into()
            }
        );
        assert!(
            serde_json::from_value::<WriteOrigin>(json!({"kind": "file", "handle": "h_1"}))
                .is_err()
        );
        assert!(
            serde_json::from_value::<WriteOrigin>(
                json!({"kind": "file", "path": "/etc/passwd", "baseStamp": "x"})
            )
            .is_err(),
            "a path is not an accepted way to name a file"
        );
    }

    #[test]
    fn a_quick_draft_round_trips() {
        let (_dir, state) = test_state();
        write_recovery(&state, meta(Q, json!({"kind": "quick"})), b"{\"a\":1}").unwrap();
        let entries = recovery_entries(&state).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].origin, RecoveryOrigin::Quick);
        assert_eq!(
            (
                entries[0].id.as_str(),
                entries[0].title.as_str(),
                entries[0].bytes
            ),
            (Q, "Sketch", 7)
        );
        assert!(entries[0].updated_at > 0);
        assert_eq!(state.recovery.read(Q).unwrap(), "{\"a\":1}");
        state.recovery.discard(Q).unwrap();
        assert!(recovery_entries(&state).unwrap().is_empty());
    }

    #[test]
    fn a_snapshot_of_a_named_file_stores_the_path_rust_resolved_and_lists_the_same_handle() {
        let (dir, state) = test_state();
        let path = doc(&dir, "payment-flow.draftcanvas", "{}");
        let handle = state.grant_file(&path).unwrap();
        write_recovery(
            &state,
            meta(
                F,
                json!({"kind": "file", "handle": handle, "baseStamp": "v1:1:2:aa"}),
            ),
            b"{}",
        )
        .unwrap();

        let stored: serde_json::Value = serde_json::from_slice(
            &fs::read(dir.path().join("data/recovery").join(format!("{F}.json"))).unwrap(),
        )
        .unwrap();
        assert_eq!(
            stored["origin"]["path"],
            dunce::canonicalize(&path).unwrap().to_str().unwrap()
        );
        assert_eq!(stored["origin"]["baseStamp"], "v1:1:2:aa");

        let entries = recovery_entries(&state).unwrap();
        let RecoveryOrigin::File {
            name,
            handle: listed,
            display_path,
            base_stamp,
        } = &entries[0].origin
        else {
            panic!("expected a file origin, got {:?}", entries[0].origin);
        };
        assert_eq!(name, "payment-flow");
        assert_eq!(
            listed, &handle,
            "the same file yields the same handle, so the page can match it to the open document"
        );
        assert!(display_path.ends_with("payment-flow.draftcanvas"));
        assert_eq!(
            base_stamp, "v1:1:2:aa",
            "the page compares it with the disk before recovering over the file"
        );
    }

    #[test]
    fn a_snapshot_of_a_file_that_is_gone_is_still_offered_as_a_quick_draft() {
        let (dir, state) = test_state();
        let path = doc(&dir, "gone.draftcanvas", "{}");
        let handle = state.grant_file(&path).unwrap();
        write_recovery(
            &state,
            meta(
                F,
                json!({"kind": "file", "handle": handle, "baseStamp": "v1:1:2:aa"}),
            ),
            b"{\"kept\":true}",
        )
        .unwrap();
        fs::remove_file(&path).unwrap();
        let entries = recovery_entries(&state).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].origin, RecoveryOrigin::Quick);
        assert_eq!(state.recovery.read(F).unwrap(), "{\"kept\":true}");
    }

    #[test]
    fn a_handle_rust_never_issued_cannot_be_used_to_name_a_file() {
        let (dir, state) = test_state();
        let err = write_recovery(
            &state,
            meta(
                F,
                json!({"kind": "file", "handle": "h_forged", "baseStamp": "x"}),
            ),
            b"{}",
        )
        .err()
        .unwrap();
        assert_eq!(err.kind, ErrorKind::InvalidHandle);
        assert!(!dir.path().join("data/recovery").exists());
    }

    #[test]
    fn a_bad_id_is_refused_before_anything_touches_the_disk() {
        let (dir, state) = test_state();
        let err = write_recovery(&state, meta("../../evil", json!({"kind": "quick"})), b"{}")
            .err()
            .unwrap();
        assert_eq!(err.kind, ErrorKind::InvalidHandle);
        assert!(!dir.path().join("data").exists());
        assert_eq!(
            state.recovery.read("../x").err().unwrap().kind,
            ErrorKind::InvalidHandle
        );
        assert_eq!(
            state.recovery.discard("../x").err().unwrap().kind,
            ErrorKind::InvalidHandle
        );
    }

    #[test]
    fn a_deleted_draft_is_listed_restored_and_purged_through_the_commands() {
        let (_dir, state) = test_state();
        write_recovery(&state, meta(Q, json!({"kind": "quick"})), b"{\"a\":1}").unwrap();
        trash_draft(&state, Q).unwrap();
        assert!(recovery_entries(&state).unwrap().is_empty());
        let deleted = deleted_drafts(&state).unwrap();
        assert_eq!(deleted.len(), 1);
        assert_eq!(
            (deleted[0].id.as_str(), deleted[0].title.as_str()),
            (Q, "Sketch")
        );
        assert_eq!(
            deleted[0].expires_at_ms - deleted[0].deleted_at_ms,
            crate::recovery::RETENTION_MS
        );
        assert_eq!(
            restore_draft(&state, Q).unwrap(),
            RestoredDraft { id: Q.into() }
        );
        assert!(
            !purge_draft(&state, Q).unwrap(),
            "restored: nothing to purge"
        );
        assert_eq!(state.recovery.read(Q).unwrap(), "{\"a\":1}");
        trash_draft(&state, Q).unwrap();
        assert!(purge_draft(&state, Q).unwrap());
        assert!(deleted_drafts(&state).unwrap().is_empty());
        assert_eq!(
            trash_draft(&state, F).err().unwrap().kind,
            ErrorKind::InvalidHandle,
            "a named file's copy is not a quick draft"
        );
        assert_eq!(
            serde_json::to_value(DeletedDraft {
                id: Q.into(),
                title: "t".into(),
                deleted_at_ms: 1,
                expires_at_ms: 2,
            })
            .unwrap(),
            json!({"id": Q, "title": "t", "deletedAtMs": 1, "expiresAtMs": 2})
        );
        assert_eq!(
            serde_json::to_value(RestoredDraft { id: Q.into() }).unwrap(),
            json!({"id": Q})
        );
    }

    #[test]
    fn the_wire_shapes_match_the_typescript_types() {
        let quick = RecoveryEntry {
            id: Q.into(),
            origin: RecoveryOrigin::Quick,
            title: "t".into(),
            updated_at: 5,
            bytes: 7,
        };
        assert_eq!(
            serde_json::to_value(quick).unwrap(),
            json!({"id": Q, "origin": {"kind": "quick"}, "title": "t", "updatedAt": 5, "bytes": 7})
        );
        let file = RecoveryEntry {
            id: F.into(),
            origin: RecoveryOrigin::File {
                name: "n".into(),
                display_path: "~/n.draftcanvas".into(),
                handle: "h_1".into(),
                base_stamp: "v1:1:1:aa".into(),
            },
            title: "t".into(),
            updated_at: 5,
            bytes: 7,
        };
        assert_eq!(
            serde_json::to_value(file).unwrap()["origin"],
            json!({"kind": "file", "name": "n", "displayPath": "~/n.draftcanvas", "handle": "h_1", "baseStamp": "v1:1:1:aa"})
        );
        assert_eq!(
            serde_json::to_value(RecoveryText { text: "x".into() }).unwrap(),
            json!({"text": "x"})
        );
    }
}
