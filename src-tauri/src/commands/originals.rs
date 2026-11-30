//! "Copies from before 2.0" in Settings (`originals.rs`), and what the 2.0 welcome asks about the
//! install (`evidence.rs`). The page never sees a path: it gets a count and a size, and asks for the
//! folder to be shown or emptied.

use super::run_blocking;
use crate::errors::{AppError, ErrorKind, Subject, Verb};
use crate::evidence::{self, InstallEvidence};
use crate::originals::{self, Summary};
use tauri::AppHandle;

#[tauri::command]
pub async fn install_evidence(app: AppHandle) -> Result<InstallEvidence, AppError> {
    run_blocking(&app, |app, state| {
        let current = app.package_info().version.to_string();
        let earlier = state.settings.written_by_earlier_build(&current);
        Ok(evidence::gather(
            &state.config_dir,
            &state.local_data_dir,
            earlier,
        ))
    })
    .await
}

#[tauri::command]
pub async fn originals_summary(app: AppHandle) -> Result<Summary, AppError> {
    run_blocking(&app, |_, _| {
        originals::summary().map_err(|e| AppError::from_io(&e, Verb::Open, Subject::Originals))
    })
    .await
}

#[tauri::command]
pub async fn originals_reveal(app: AppHandle) -> Result<(), AppError> {
    run_blocking(&app, |_, _| {
        let folder = originals::folder().ok_or_else(AppError::internal)?;
        if !folder.is_dir() {
            return Err(AppError::new(
                ErrorKind::NotFound,
                "There are no copies from before 2.0 on this computer.",
            ));
        }
        tauri_plugin_opener::open_path(&folder, None::<&str>).map_err(|_| {
            AppError::new(
                ErrorKind::Io,
                "Draft Canvas couldn't show that folder in the file manager.",
            )
        })
    })
    .await
}

/// Only after the person confirmed it in Settings: nothing else ever removes a kept copy.
#[tauri::command]
pub async fn originals_remove(app: AppHandle) -> Result<Summary, AppError> {
    run_blocking(&app, |_, _| {
        originals::remove_all()
            .and_then(|()| originals::summary())
            .map_err(|e| {
                let mut err = AppError::from_io(&e, Verb::Save, Subject::Originals);
                err.message = "Draft Canvas couldn't remove every copy from before 2.0. The ones left are still in the folder.".to_string();
                err
            })
    })
    .await
}
