//! Whether this install already has a workspace from an earlier build, for the 2.0 welcome. Only
//! looked at, never changed: nothing here prunes, sets aside or rewrites a file, and no document is
//! opened. Each answer is one small read or one folder listing.

use serde::Serialize;
use std::fs;
use std::io::Read;
use std::path::Path;

/// `InstallEvidence` in `src/desktop/api.ts`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallEvidence {
    /// `recents.json` lists at least one file or project.
    pub recents: bool,
    /// At least one recovery copy is waiting.
    pub recovery: bool,
    /// At least one diagram history repository exists.
    pub history: bool,
    /// `settings.json` was written by an earlier build (`SettingsStore::written_by_earlier_build`).
    pub earlier_settings: bool,
}

/// Larger than any `recents.json` the app writes (fifty entries), so a file past it is not one.
const RECENTS_LIMIT: u64 = 1024 * 1024;

pub fn gather(config_dir: &Path, local_data_dir: &Path, earlier_settings: bool) -> InstallEvidence {
    InstallEvidence {
        recents: recents_listed(&config_dir.join("recents.json")),
        recovery: recovery_waiting(&local_data_dir.join("recovery")),
        history: history_kept(&local_data_dir.join("history")),
        earlier_settings,
    }
}

/// Read as it is, not through `Recents::list`, which drops entries whose files have gone and writes
/// the file back.
fn recents_listed(file: &Path) -> bool {
    let Ok(file) = fs::File::open(file) else {
        return false;
    };
    let mut bytes = Vec::new();
    if file
        .take(RECENTS_LIMIT + 1)
        .read_to_end(&mut bytes)
        .is_err()
        || bytes.len() as u64 > RECENTS_LIMIT
    {
        return false;
    }
    serde_json::from_slice::<serde_json::Value>(&bytes)
        .ok()
        .and_then(|value| {
            value
                .get("items")?
                .as_array()
                .map(|items| !items.is_empty())
        })
        .unwrap_or(false)
}

/// Listed, not through `Recovery::list`, which sweeps leftovers it finds.
fn recovery_waiting(dir: &Path) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    entries.flatten().any(|entry| {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            return false;
        };
        name.strip_suffix(".draftcanvas")
            .or_else(|| name.strip_suffix(".json"))
            .is_some_and(crate::recovery::is_valid_id)
            && entry.file_type().is_ok_and(|t| t.is_file())
    })
}

/// Listed, not through `History::list`, which sweeps leftovers and reads each repository's metadata.
fn history_kept(dir: &Path) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    entries.flatten().any(|entry| {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            return false;
        };
        name.strip_suffix(".git")
            .is_some_and(crate::history::is_safe_id)
            && entry.file_type().is_ok_and(|t| t.is_dir())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::SettingsStore;
    use tempfile::tempdir;

    #[test]
    fn a_fresh_install_has_none() {
        let dir = tempdir().unwrap();
        let (config, data) = (dir.path().join("config"), dir.path().join("data"));
        assert_eq!(gather(&config, &data, false), InstallEvidence::default());
        // Folders that exist but hold nothing of ours.
        fs::create_dir_all(data.join("recovery")).unwrap();
        fs::create_dir_all(data.join("history").join(".leftover.git")).unwrap();
        fs::create_dir_all(data.join("history").join("not-a-repo")).unwrap();
        fs::write(data.join("recovery").join("notes.txt"), "x").unwrap();
        fs::create_dir_all(&config).unwrap();
        fs::write(config.join("recents.json"), r#"{"v":1,"items":[]}"#).unwrap();
        assert_eq!(gather(&config, &data, false), InstallEvidence::default());
        fs::write(config.join("recents.json"), "not json").unwrap();
        assert!(!gather(&config, &data, false).recents);
    }

    #[test]
    fn each_kind_of_workspace_is_found_on_its_own() {
        let dir = tempdir().unwrap();
        let (config, data) = (dir.path().join("config"), dir.path().join("data"));
        fs::create_dir_all(&config).unwrap();
        fs::write(
            config.join("recents.json"),
            r#"{"v":1,"items":[{"kind":"file","path":"/gone/a.draftcanvas","name":"a","lastOpenedMs":1}]}"#,
        )
        .unwrap();
        let found = gather(&config, &data, false);
        assert!(found.recents && !found.recovery && !found.history);
        // Looked at, not pruned: the entry's file is gone and the list is as it was.
        assert!(fs::read_to_string(config.join("recents.json"))
            .unwrap()
            .contains("/gone/a.draftcanvas"));
        fs::remove_file(config.join("recents.json")).unwrap();

        fs::create_dir_all(data.join("recovery")).unwrap();
        fs::write(
            data.join("recovery")
                .join("q_3f2b8c1e-9d4a-4c55-8a1b-0e7f6d5c4b3a.draftcanvas"),
            "{}",
        )
        .unwrap();
        let found = gather(&config, &data, false);
        assert!(found.recovery && !found.recents && !found.history);
        fs::remove_dir_all(data.join("recovery")).unwrap();

        fs::create_dir_all(data.join("history").join("h_abc123.git")).unwrap();
        let found = gather(&config, &data, false);
        assert!(found.history && !found.recents && !found.recovery);
    }

    #[test]
    fn settings_from_an_earlier_build_count_and_this_builds_do_not() {
        let dir = tempdir().unwrap();
        let config = dir.path().join("config");
        fs::create_dir_all(&config).unwrap();
        fs::write(
            config.join("settings.json"),
            r#"{"v":1,"closeBehavior":"tray"}"#,
        )
        .unwrap();
        let store = SettingsStore::new(&config);
        store.set_app_version("2.0.0");
        let found = gather(&config, dir.path(), store.written_by_earlier_build("2.0.0"));
        assert_eq!(
            found,
            InstallEvidence {
                earlier_settings: true,
                ..InstallEvidence::default()
            }
        );
        assert_eq!(
            serde_json::to_value(found).unwrap(),
            serde_json::json!({"recents": false, "recovery": false, "history": false, "earlierSettings": true})
        );
    }
}
