//! `settings.json` in the app's config folder. The page can read and change only `closeBehavior`,
//! `autoCheckUpdates` and `sourceEditor`;
//! the last project and last dialog folder are written by Rust after a dialog, never by the page.

use crate::docio::write_private;
use crate::errors::{AppError, Subject, Verb};
use crate::sources::editor::SourceEditor;
use crate::util::lock;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

const VERSION: u32 = 1;

/// What the window's close button does. `Ask` is the first-run state: the first close explains the
/// tray and stores the answer.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CloseBehavior {
    #[default]
    Ask,
    Tray,
    Quit,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LastProject {
    pub path: String,
    pub name: String,
    /// Whether AI agents may read and change the diagrams in this folder. Off until the person turns
    /// it on for this folder in Settings; a file written before this existed reads as off.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub agent: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub v: u32,
    pub close_behavior: CloseBehavior,
    /// Look for a newer version shortly after launch and once a day. Only ever looks: downloading and
    /// installing are always asked for. A file written before this existed reads as on.
    pub auto_check_updates: bool,
    /// The project folders the person has added, most recently opened first. Written by Rust after a
    /// folder is picked or opened, never by the page.
    pub projects: Vec<LastProject>,
    /// Before there could be several: the one project the last session had open. Read once into
    /// `projects`, and never written again.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_project: Option<LastProject>,
    pub last_dir: Option<String>,
    /// Agent access as a whole (`agent/`). Off by default; turned on in Settings, never by the page's
    /// ordinary settings patch.
    pub agent_access: bool,
    /// The folders a person connected to a diagram as a source (`sources/`), most recently connected
    /// first. Written by Rust after the person picks a folder, never by the page, which is only
    /// ever handed a handle. Nothing else reads the list: not the projects above, and not agents.
    ///
    /// Read leniently: an entry that is not one (a hand-edited file, a kind of document a later
    /// version knows) is left out and the rest are kept, so one bad connection never costs the
    /// project list and each folder's agent permission, as failing the whole file would.
    #[serde(
        skip_serializing_if = "Vec::is_empty",
        deserialize_with = "lenient_sources"
    )]
    pub sources: Vec<SourceGrant>,
    /// The editor a source's file is opened in, when the person chose one. Off until they do.
    #[serde(skip_serializing_if = "SourceEditor::is_none")]
    pub source_editor: SourceEditor,
    /// The version of the app that last wrote the file. 1.x never wrote it, and drops it when it
    /// writes the file, so its absence means an earlier build wrote what is here
    /// (`SettingsStore::written_by_earlier_build`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub written_by: Option<String>,
    /// Everything this version doesn't read, written back exactly as it was found: fields 1.x keeps
    /// that 2.x no longer uses (`codeFolders`, `codeFolderOf`), or a later version's. 1.x and 2.x
    /// share this file, and a 2.x write must not cost a person going back to 1.x what 1.x had.
    /// Never read for meaning, and never shown to the page.
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

/// Which document a connection belongs to, as Rust knows it: never an id the page supplied.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DocKey {
    /// A saved diagram, by the canonical path of its file: what the page's handle for the document
    /// stands for (`grants.rs`). A copy of the file made outside the app is another path, and so
    /// another document, whatever id it carries inside.
    File(String),
    /// A diagram with no file yet, by its recovery entry's id (`recovery.rs`).
    Draft(String),
}

/// One connection: a document, one of the sources it lists, and the folder the person picked for
/// it. Keyed by the document and the source together.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceGrant {
    pub doc: DocKey,
    /// The id the file itself carried when the folder was picked, read from the file by Rust. A
    /// different document later saved under the same path does not carry it, and has no folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diagram: Option<String>,
    pub source: String,
    /// Canonical when it was picked, and checked to still be so every time it is used.
    pub path: String,
    /// A folder inside it to keep to, `/`-separated; empty for all of it.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub scope: String,
}

/// `sources` as stored, with every entry that is not a connection left out, and no more of them
/// than are ever kept. What an entry says is not trusted for being here: where its folder is and
/// what it is kept to are checked again each time it is used (`sources::checked_root`).
fn lenient_sources<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Vec<SourceGrant>, D::Error> {
    // Anything that is not a list at all is no connections.
    let serde_json::Value::Array(entries) = serde_json::Value::deserialize(deserializer)? else {
        return Ok(Vec::new());
    };
    Ok(entries
        .into_iter()
        .filter_map(|entry| serde_json::from_value::<SourceGrant>(entry).ok())
        .filter(SourceGrant::plausible)
        .take(SOURCE_GRANTS_CAP)
        .collect())
}

impl SourceGrant {
    /// Whether a stored entry has the shape of one `sources::connect` wrote: an absolute folder,
    /// a scope that is a folder inside it, ids that are ids. Not whether the folder may be read:
    /// that is asked where it is used.
    fn plausible(&self) -> bool {
        let id = |id: &str| {
            !id.is_empty()
                && id.len() <= 4096
                && id.trim() == id
                && !id.chars().any(char::is_control)
        };
        let doc = match &self.doc {
            DocKey::File(path) => Path::new(path).is_absolute(),
            DocKey::Draft(draft) => crate::recovery::is_valid_id(draft),
        };
        doc && id(&self.source)
            && self.source.len() <= 128
            && Path::new(&self.path).is_absolute()
            && crate::sources::reader::scope_allowed(&self.scope)
    }
}

/// How many connections are remembered. Past this the one connected longest ago is let go; its
/// folder is untouched, and connecting it again brings it back.
pub const SOURCE_GRANTS_CAP: usize = 500;

/// How many projects are remembered. Past this the oldest is let go; its folder is untouched, and adding
/// it again brings it back.
pub const PROJECTS_CAP: usize = 50;

impl Default for Settings {
    fn default() -> Self {
        Self {
            v: VERSION,
            close_behavior: CloseBehavior::default(),
            auto_check_updates: true,
            projects: Vec::new(),
            last_project: None,
            last_dir: None,
            agent_access: false,
            sources: Vec::new(),
            source_editor: SourceEditor::None,
            written_by: None,
            extra: BTreeMap::new(),
        }
    }
}

impl Settings {
    /// Puts a project first, adding it if it's new, and keeps the list within its cap.
    pub fn remember_project(&mut self, mut project: LastProject) {
        let here = Path::new(&project.path).to_path_buf();
        // Opening a project again keeps the person's choice about agents for it.
        if let Some(known) = self
            .projects
            .iter()
            .find(|p| crate::paths::same_place(&p.path, &here))
        {
            project.agent |= known.agent;
        }
        self.projects
            .retain(|p| !crate::paths::same_place(&p.path, &here));
        self.projects.insert(0, project);
        self.projects.truncate(PROJECTS_CAP);
    }

    /// Lets a project go from the list. Only the list: the folder and its files are never touched.
    pub fn forget_project(&mut self, path: &str) {
        self.projects
            .retain(|p| !crate::paths::same_place(&p.path, Path::new(path)));
    }

    /// Connects `grant`'s document and source to its folder, in place of any folder they had.
    pub fn grant_source(&mut self, grant: SourceGrant) {
        self.forget_source(&grant.doc, &grant.source);
        self.sources.insert(0, grant);
        self.sources.truncate(SOURCE_GRANTS_CAP);
    }

    pub fn source_grant(&self, doc: &DocKey, source: &str) -> Option<&SourceGrant> {
        self.sources
            .iter()
            .find(|grant| grant.doc == *doc && grant.source == source)
    }

    /// Lets a connection go. Only the connection: the folder and its files are never touched.
    pub fn forget_source(&mut self, doc: &DocKey, source: &str) {
        self.sources
            .retain(|grant| !(grant.doc == *doc && grant.source == source));
    }

    /// Lets go of every connection of a document that is gone: a draft that was discarded.
    pub fn forget_document_sources(&mut self, doc: &DocKey) {
        self.sources.retain(|grant| grant.doc != *doc);
    }

    /// The same document under a new identity: a file the app renamed or moved, a draft the app
    /// saved to a file. Its connections go with it, in place of any the new identity had for the
    /// same sources. `diagram`: the id the file carries now, when it is a file.
    pub fn rekey_sources(&mut self, from: &DocKey, to: &DocKey, diagram: Option<&str>) {
        if from == to || !self.sources.iter().any(|grant| grant.doc == *from) {
            return;
        }
        let moving: Vec<String> = self
            .sources
            .iter()
            .filter(|grant| grant.doc == *from)
            .map(|grant| grant.source.clone())
            .collect();
        self.sources
            .retain(|grant| !(grant.doc == *to && moving.contains(&grant.source)));
        for grant in self.sources.iter_mut().filter(|grant| grant.doc == *from) {
            grant.doc = to.clone();
            if let Some(diagram) = diagram {
                grant.diagram = Some(diagram.to_string());
            }
        }
    }

    /// A file written when there could only be one project becomes a list of one.
    fn migrate(mut self) -> Self {
        if let Some(last) = self.last_project.take() {
            if !self.projects.iter().any(|p| p.path == last.path) {
                self.projects.insert(0, last);
            }
        }
        self
    }
}

/// The part of the settings the page is allowed to see: exactly `DesktopSettings` in `api.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSettings {
    pub close_behavior: CloseBehavior,
    pub auto_check_updates: bool,
    pub source_editor: SourceEditor,
}

impl Settings {
    /// The part the page may see.
    pub fn public(&self) -> DesktopSettings {
        DesktopSettings {
            close_behavior: self.close_behavior,
            auto_check_updates: self.auto_check_updates,
            source_editor: self.source_editor,
        }
    }
}

/// What `settings_set` accepts. Anything but a whitelisted key is refused rather than ignored, so the
/// page can't write `lastProject` (a path) by naming it. `sourceEditor` is one of a fixed list
/// (`sources/editor.rs`), and is a request, not a change: the person is asked, by the app, before
/// a program is named (`commands::host::settings_set`).
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SettingsPatch {
    pub close_behavior: Option<CloseBehavior>,
    pub auto_check_updates: Option<bool>,
    pub source_editor: Option<SourceEditor>,
}

/// The file is read once and then kept in memory: this app is its only writer, and `get` is called
/// from places (the window's close button, every open) that must not wait on a disk, which on a roaming
/// Windows profile can be a network share.
pub struct SettingsStore {
    file: PathBuf,
    cache: Mutex<Option<Settings>>,
    /// The running app's version, put on the file whenever it is written. Unset in tests.
    app_version: OnceLock<String>,
    /// What the file was when this run first read it, before this run wrote anything.
    first_read: OnceLock<FirstRead>,
}

#[derive(Debug, Clone)]
struct FirstRead {
    existed: bool,
    written_by: Option<String>,
}

impl SettingsStore {
    pub fn new(config_dir: &Path) -> Self {
        Self {
            file: config_dir.join("settings.json"),
            cache: Mutex::new(None),
            app_version: OnceLock::new(),
            first_read: OnceLock::new(),
        }
    }

    /// Every write from now on records `version` as the writer.
    pub fn set_app_version(&self, version: &str) {
        let _ = self.app_version.set(version.to_string());
    }

    /// Whether this run found a `settings.json` that an earlier build wrote: one without a writer
    /// (1.x, or 2.x before it recorded one), or with a writer older than `current`. Answered from
    /// the file as this run first read it, so a write this run already made doesn't hide it. A file
    /// that can't be read at all says nothing either way.
    pub fn written_by_earlier_build(&self, current: &str) -> bool {
        self.read(|_| ());
        let Some(first) = self.first_read.get() else {
            return false;
        };
        first.existed
            && match &first.written_by {
                None => true,
                Some(writer) => is_earlier(writer, current),
            }
    }

    pub fn get(&self) -> Settings {
        let mut cache = lock(&self.cache);
        if cache.is_none() {
            // Unreadable right now: defaults for this call, and not remembered, so the real settings
            // are read again as soon as the file can be.
            match self.load() {
                Ok(settings) => *cache = Some(settings),
                Err(_) => return Settings::default(),
            }
        }
        cache.clone().unwrap_or_default()
    }

    /// Applies `change` to the settings and writes the result back, all under one lock. If the write
    /// fails the in-memory settings are left as they were.
    pub fn update(&self, change: impl FnOnce(&mut Settings)) -> Result<Settings, AppError> {
        let mut cache = lock(&self.cache);
        let mut settings = match cache.clone() {
            Some(settings) => settings,
            None => self.load()?,
        };
        change(&mut settings);
        self.store(&settings)?;
        *cache = Some(settings.clone());
        Ok(settings)
    }

    pub fn apply(&self, patch: SettingsPatch) -> Result<Settings, AppError> {
        self.update(|s| {
            if let Some(behavior) = patch.close_behavior {
                s.close_behavior = behavior;
            }
            if let Some(auto) = patch.auto_check_updates {
                s.auto_check_updates = auto;
            }
            // `source_editor` is not the page's to set by asking: see `set_source_editor`.
        })
    }

    /// Which editor a source's file opens in. Only for whoever asked the person, in a dialog of
    /// the app's own, and was told yes (`commands::host::settings_set`); or to turn it off.
    pub fn set_source_editor(&self, editor: SourceEditor) -> Result<Settings, AppError> {
        self.update(|s| s.source_editor = editor)
    }

    /// One thing read from the settings, without copying all of them: a connection is looked up
    /// for every file that is read.
    pub fn read<T>(&self, read: impl FnOnce(&Settings) -> T) -> T {
        let mut cache = lock(&self.cache);
        if cache.is_none() {
            match self.load() {
                Ok(settings) => *cache = Some(settings),
                Err(_) => return read(&Settings::default()),
            }
        }
        match cache.as_ref() {
            Some(settings) => read(settings),
            None => read(&Settings::default()),
        }
    }

    /// Same recovery rule as Recent: unrecognised settings are kept as `settings.json.bad` and the
    /// defaults apply, so a damaged file can't stop the app from starting. A file that can't be read at
    /// all is an error and is left where it is — saving over it would replace the project list and each
    /// folder's agent permissions with defaults.
    fn load(&self) -> Result<Settings, AppError> {
        let bytes = match fs::read(&self.file) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                self.remember_first_read(false, None);
                return Ok(Settings::default());
            }
            Err(e) => return Err(AppError::from_io(&e, Verb::Open, Subject::Preferences)),
        };
        Ok(match serde_json::from_slice::<Settings>(&bytes) {
            Ok(settings) if settings.v == VERSION => {
                self.remember_first_read(true, settings.written_by.clone());
                settings.migrate()
            }
            _ => {
                self.remember_first_read(true, None);
                self.set_aside()
            }
        })
    }

    fn remember_first_read(&self, existed: bool, written_by: Option<String>) {
        let _ = self.first_read.set(FirstRead {
            existed,
            written_by,
        });
    }

    fn set_aside(&self) -> Settings {
        let mut bad = self.file.clone().into_os_string();
        bad.push(".bad");
        let _ = fs::rename(&self.file, bad);
        Settings::default()
    }

    fn store(&self, settings: &Settings) -> Result<(), AppError> {
        if let Some(dir) = self.file.parent() {
            fs::create_dir_all(dir)
                .map_err(|e| AppError::from_io(&e, Verb::Save, Subject::Preferences))?;
        }
        let json = match self.app_version.get() {
            Some(version) => {
                let mut stamped = settings.clone();
                stamped.written_by = Some(version.clone());
                serde_json::to_vec_pretty(&stamped)
            }
            None => serde_json::to_vec_pretty(settings),
        }
        .map_err(|_| AppError::internal())?;
        write_private(&self.file, &json, Subject::Preferences)
    }
}

/// Whether `writer` is a version before `current`. Versions that aren't semver are only told apart.
fn is_earlier(writer: &str, current: &str) -> bool {
    match (
        semver::Version::parse(writer),
        semver::Version::parse(current),
    ) {
        (Ok(writer), Ok(current)) => writer < current,
        _ => writer != current,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    #[test]
    fn defaults_when_nothing_is_stored() {
        let dir = tempdir().unwrap();
        let store = SettingsStore::new(&dir.path().join("config"));
        assert_eq!(store.get(), Settings::default());
        assert_eq!(store.get().close_behavior, CloseBehavior::Ask);
        assert!(store.get().projects.is_empty() && store.get().last_dir.is_none());
    }

    #[test]
    fn a_file_that_cannot_be_read_is_left_alone_and_never_saved_over() {
        let dir = tempdir().unwrap();
        // A directory where the file should be: reading it fails, and it is not NotFound.
        std::fs::create_dir(dir.path().join("settings.json")).unwrap();
        let store = SettingsStore::new(dir.path());
        assert_eq!(store.get(), Settings::default());
        assert!(store.update(|s| s.last_dir = Some("/x".into())).is_err());
        assert!(dir.path().join("settings.json").is_dir());
        assert!(!dir.path().join("settings.json.bad").exists());
    }

    #[test]
    fn a_patch_changes_only_the_close_behavior_and_persists() {
        let dir = tempdir().unwrap();
        let store = SettingsStore::new(dir.path());
        store
            .update(|s| s.last_dir = Some("/somewhere".into()))
            .unwrap();
        let after = store
            .apply(SettingsPatch {
                close_behavior: Some(CloseBehavior::Tray),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(after.close_behavior, CloseBehavior::Tray);
        assert_eq!(after.last_dir.as_deref(), Some("/somewhere"));

        let reread = SettingsStore::new(dir.path()).get();
        assert_eq!(reread.close_behavior, CloseBehavior::Tray);
        let empty = store.apply(SettingsPatch::default()).unwrap();
        assert_eq!(empty.close_behavior, CloseBehavior::Tray);
    }

    #[test]
    fn the_page_may_only_name_whitelisted_keys_with_valid_values() {
        let ok: SettingsPatch = serde_json::from_value(json!({"closeBehavior": "quit"})).unwrap();
        assert_eq!(ok.close_behavior, Some(CloseBehavior::Quit));
        assert!(serde_json::from_value::<SettingsPatch>(json!({}))
            .unwrap()
            .close_behavior
            .is_none());
        for bad in [
            json!({"lastProject": {"path": "/etc", "name": "x"}}),
            json!({"lastDir": "/etc"}),
            json!({"closeBehavior": "explode"}),
            json!({"closeBehavior": "quit", "v": 9}),
        ] {
            assert!(
                serde_json::from_value::<SettingsPatch>(bad.clone()).is_err(),
                "{bad}"
            );
        }
    }

    #[test]
    fn a_corrupt_file_is_kept_as_bad_and_defaults_apply() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("settings.json"), "][").unwrap();
        let store = SettingsStore::new(dir.path());
        assert_eq!(store.get(), Settings::default());
        assert_eq!(
            fs::read_to_string(dir.path().join("settings.json.bad")).unwrap(),
            "]["
        );
        store
            .apply(SettingsPatch {
                close_behavior: Some(CloseBehavior::Quit),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(store.get().close_behavior, CloseBehavior::Quit);
    }

    #[test]
    fn the_file_is_read_once_and_kept_in_memory() {
        let dir = tempdir().unwrap();
        fs::write(
            dir.path().join("settings.json"),
            r#"{"v":1,"closeBehavior":"tray"}"#,
        )
        .unwrap();
        let store = SettingsStore::new(dir.path());
        assert_eq!(store.get().close_behavior, CloseBehavior::Tray);
        fs::remove_file(dir.path().join("settings.json")).unwrap();
        assert_eq!(store.get().close_behavior, CloseBehavior::Tray);
    }

    #[test]
    fn a_failed_write_leaves_the_settings_as_they_were() {
        let dir = tempdir().unwrap();
        let not_a_folder = dir.path().join("file");
        fs::write(&not_a_folder, "x").unwrap();
        let store = SettingsStore::new(&not_a_folder);
        let err = store
            .apply(SettingsPatch {
                close_behavior: Some(CloseBehavior::Quit),
                ..Default::default()
            })
            .err()
            .unwrap();
        assert!(err.message.contains("your settings"));
        assert_eq!(store.get().close_behavior, CloseBehavior::Ask);
    }

    #[test]
    fn missing_fields_fall_back_to_defaults() {
        let dir = tempdir().unwrap();
        fs::write(
            dir.path().join("settings.json"),
            r#"{"v":1,"closeBehavior":"tray"}"#,
        )
        .unwrap();
        let settings = SettingsStore::new(dir.path()).get();
        assert_eq!(settings.close_behavior, CloseBehavior::Tray);
        assert!(settings.projects.is_empty());
        // Written before the updater existed: it looks for updates, as a new install does.
        assert!(settings.auto_check_updates);
        assert!(!dir.path().join("settings.json.bad").exists());
    }

    #[test]
    fn the_one_project_of_an_older_file_becomes_a_list_of_one() {
        let dir = tempdir().unwrap();
        fs::write(
            dir.path().join("settings.json"),
            r#"{"v":1,"lastProject":{"path":"/work/payments","name":"payments"}}"#,
        )
        .unwrap();
        let store = SettingsStore::new(dir.path());
        let settings = store.get();
        assert_eq!(settings.projects.len(), 1);
        assert_eq!(settings.projects[0].name, "payments");
        assert!(settings.last_project.is_none());
        // Once written back, the old key is gone.
        store.update(|_| {}).unwrap();
        let stored = fs::read_to_string(dir.path().join("settings.json")).unwrap();
        assert!(!stored.contains("lastProject"));
    }

    #[test]
    fn projects_are_most_recent_first_without_duplicates_and_capped() {
        let mut settings = Settings::default();
        let project = |n: usize| LastProject {
            path: format!("/p/{n}"),
            name: format!("p{n}"),
            agent: false,
        };
        for n in 0..PROJECTS_CAP + 5 {
            settings.remember_project(project(n));
        }
        assert_eq!(settings.projects.len(), PROJECTS_CAP);
        assert_eq!(
            settings.projects[0].path,
            format!("/p/{}", PROJECTS_CAP + 4)
        );
        settings.remember_project(project(10));
        assert_eq!(settings.projects[0].path, "/p/10");
        assert_eq!(settings.projects.len(), PROJECTS_CAP);
        settings.forget_project("/p/10");
        assert!(settings.projects.iter().all(|p| p.path != "/p/10"));
    }

    #[test]
    fn checking_for_updates_can_be_turned_off_and_stays_off() {
        let dir = tempdir().unwrap();
        let store = SettingsStore::new(dir.path());
        let patch: SettingsPatch =
            serde_json::from_value(json!({"autoCheckUpdates": false})).unwrap();
        assert!(!store.apply(patch).unwrap().auto_check_updates);
        assert!(!SettingsStore::new(dir.path()).get().auto_check_updates);
        assert!(
            serde_json::from_value::<SettingsPatch>(json!({"autoCheckUpdates": "no"})).is_err()
        );
    }

    #[test]
    fn stored_and_public_shapes() {
        let dir = tempdir().unwrap();
        let store = SettingsStore::new(dir.path());
        let settings = store
            .update(|s| {
                s.remember_project(LastProject {
                    path: "/p".into(),
                    name: "p".into(),
                    agent: false,
                });
            })
            .unwrap();
        let stored: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.path().join("settings.json")).unwrap()).unwrap();
        assert_eq!(
            stored,
            json!({"v": 1, "closeBehavior": "ask", "autoCheckUpdates": true, "projects": [{"path": "/p", "name": "p"}], "lastDir": null, "agentAccess": false})
        );
        assert_eq!(
            serde_json::to_value(settings.public()).unwrap(),
            json!({"closeBehavior": "ask", "autoCheckUpdates": true, "sourceEditor": "none"})
        );
    }

    #[test]
    fn a_connection_is_kept_by_document_and_source_together() {
        let mut settings = Settings::default();
        let file = |path: &str| DocKey::File(path.to_string());
        let grant = |doc: DocKey, source: &str, path: &str| SourceGrant {
            doc,
            diagram: None,
            source: source.into(),
            path: path.into(),
            scope: String::new(),
        };
        let (one, two) = (file("/d/one.draftcanvas"), file("/d/two.draftcanvas"));
        let draft = DocKey::Draft("q_1".into());
        settings.grant_source(grant(one.clone(), "src_a", "/work/shop"));
        settings.grant_source(grant(two.clone(), "src_a", "/work/other"));
        settings.grant_source(grant(draft.clone(), "src_a", "/work/draft"));
        assert_eq!(
            settings.source_grant(&one, "src_a").unwrap().path,
            "/work/shop"
        );
        assert_eq!(
            settings.source_grant(&two, "src_a").unwrap().path,
            "/work/other"
        );
        assert!(settings.source_grant(&one, "src_b").is_none());
        assert!(settings
            .source_grant(&file("/d/copy.draftcanvas"), "src_a")
            .is_none());
        // A draft and a file are never the same document, whatever they are called.
        assert!(settings
            .source_grant(&DocKey::File("q_1".into()), "src_a")
            .is_none());
        // Connecting again replaces the folder; it never adds a second one.
        settings.grant_source(grant(one.clone(), "src_a", "/work/moved"));
        assert_eq!(settings.sources.len(), 3);
        assert_eq!(
            settings.source_grant(&one, "src_a").unwrap().path,
            "/work/moved"
        );
        settings.forget_source(&one, "src_a");
        assert!(settings.source_grant(&one, "src_a").is_none());
        assert!(settings.source_grant(&two, "src_a").is_some());
        settings.forget_document_sources(&draft);
        assert!(settings.source_grant(&draft, "src_a").is_none());
        for n in 0..SOURCE_GRANTS_CAP + 3 {
            settings.grant_source(grant(file(&format!("/d/{n}")), "src_a", "/p"));
        }
        assert_eq!(settings.sources.len(), SOURCE_GRANTS_CAP);
        assert!(settings.source_grant(&two, "src_a").is_none());
    }

    #[test]
    fn a_documents_connections_follow_it_to_a_new_identity_and_no_further() {
        let mut settings = Settings::default();
        let grant = |doc: &DocKey, source: &str, path: &str| SourceGrant {
            doc: doc.clone(),
            diagram: None,
            source: source.into(),
            path: path.into(),
            scope: "orders".into(),
        };
        let (draft, file, other) = (
            DocKey::Draft("q_1".into()),
            DocKey::File("/d/shop.draftcanvas".into()),
            DocKey::File("/d/other.draftcanvas".into()),
        );
        settings.grant_source(grant(&draft, "src_a", "/work/shop"));
        settings.grant_source(grant(&draft, "src_b", "/work/billing"));
        settings.grant_source(grant(&file, "src_a", "/work/stale"));
        settings.grant_source(grant(&other, "src_a", "/work/other"));
        settings.rekey_sources(&draft, &file, Some("d_shop"));
        assert!(settings.source_grant(&draft, "src_a").is_none());
        let moved = settings.source_grant(&file, "src_a").unwrap();
        assert_eq!(
            (moved.path.as_str(), moved.scope.as_str()),
            ("/work/shop", "orders")
        );
        assert_eq!(moved.diagram.as_deref(), Some("d_shop"));
        assert_eq!(
            settings.source_grant(&file, "src_b").unwrap().path,
            "/work/billing"
        );
        assert_eq!(
            settings.source_grant(&other, "src_a").unwrap().path,
            "/work/other"
        );
        assert_eq!(settings.sources.len(), 3);
        // Nothing to move: nothing changes, and nothing at the new identity is lost.
        settings.rekey_sources(&draft, &other, None);
        assert_eq!(
            settings.source_grant(&other, "src_a").unwrap().path,
            "/work/other"
        );
    }

    #[test]
    fn a_connection_is_stored_under_what_rust_knows_the_document_by() {
        let mut settings = Settings::default();
        settings.grant_source(SourceGrant {
            doc: DocKey::File("/d/shop.draftcanvas".into()),
            diagram: Some("d_shop".into()),
            source: "src_a".into(),
            path: "/work/shop".into(),
            scope: String::new(),
        });
        assert_eq!(
            serde_json::to_value(&settings.sources).unwrap(),
            json!([{"doc": {"file": "/d/shop.draftcanvas"}, "diagram": "d_shop", "source": "src_a", "path": "/work/shop"}])
        );
    }

    /// The lists 1.x kept for a reader of code that agents used are not connections: allowing an
    /// agent to read a folder was never a connection of a diagram to it.
    #[test]
    fn folders_once_allowed_to_agents_are_not_connections() {
        let dir = tempdir().unwrap();
        fs::write(
            dir.path().join("settings.json"),
            r#"{"v":1,"codeFolders":["/work/shop"],"codeFolderOf":{"d_one":"/work/shop"}}"#,
        )
        .unwrap();
        let store = SettingsStore::new(dir.path());
        assert!(store.get().sources.is_empty());
        // Kept for 1.x, which still reads them, and nothing else.
        store.update(|_| {}).unwrap();
        let stored: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.path().join("settings.json")).unwrap()).unwrap();
        assert_eq!(stored["codeFolders"], json!(["/work/shop"]));
        assert!(SettingsStore::new(dir.path()).get().sources.is_empty());
    }

    /// A `settings.json` somebody edited by hand, or another program wrote. Nothing in it may
    /// make a connection wider than the dialog allows, and nothing wrong with its connections may
    /// cost the projects and the agent permissions kept beside them.
    #[test]
    fn a_hand_edited_file_keeps_its_projects_and_only_plausible_connections() {
        let dir = tempdir().unwrap();
        // An absolute path on this platform: Windows wants a drive before the slash (found when
        // this test first ran on Windows CI).
        let abs = |path: &str| format!("{}{path}", if cfg!(windows) { "C:" } else { "" });
        let (shop, d) = (abs("/work/shop"), abs("/d/"));
        let good = json!({"doc": {"file": abs("/d/shop.draftcanvas")}, "source": "src_a", "path": shop, "scope": "orders"});
        let mut sources = vec![
            good.clone(),
            json!({"doc": {"file": abs("/d/a.draftcanvas")}, "source": "src_a", "path": "work/relative"}),
            json!({"doc": {"file": "relative.draftcanvas"}, "source": "src_a", "path": shop}),
            json!({"doc": {"file": abs("/d/b.draftcanvas")}, "source": "src_a", "path": shop, "scope": "../.."}),
            json!({"doc": {"file": abs("/d/c.draftcanvas")}, "source": "src_a", "path": shop, "scope": "/etc"}),
            json!({"doc": {"file": abs("/d/d.draftcanvas")}, "source": "src_a", "path": shop, "scope": ".git"}),
            json!({"doc": {"url": "https://example.invalid/x"}, "source": "src_a", "path": shop}),
            json!({"doc": {"draft": "../../etc/passwd"}, "source": "src_a", "path": shop}),
            json!({"doc": {"file": abs("/d/e.draftcanvas")}, "source": "", "path": shop}),
            json!({"doc": {"file": abs("/d/f.draftcanvas")}, "source": "src\na", "path": shop}),
            json!({"diagram": "d_one", "source": "src_a", "path": shop}),
            json!("not an entry"),
            json!(null),
            json!(7),
            json!([]),
        ];
        // And far more of them than are ever kept.
        for n in 0..100_000 {
            sources.push(json!({"doc": {"file": abs(&format!("/d/many-{n}.draftcanvas"))}, "source": "src_a", "path": shop}));
        }
        let file = json!({
            "v": 1,
            "closeBehavior": "tray",
            "agentAccess": true,
            "projects": [{"path": abs("/work/payments"), "name": "payments", "agent": true}],
            "sources": sources,
        });
        fs::write(
            dir.path().join("settings.json"),
            serde_json::to_vec(&file).unwrap(),
        )
        .unwrap();
        let settings = SettingsStore::new(dir.path()).get();
        // What sat beside the connections is all there.
        assert_eq!(settings.close_behavior, CloseBehavior::Tray);
        assert!(settings.agent_access);
        assert_eq!(settings.projects.len(), 1);
        assert!(settings.projects[0].agent);
        assert!(!dir.path().join("settings.json.bad").exists());
        // The one good entry, the plain ones up to the cap, and none of the others.
        assert_eq!(settings.sources.len(), SOURCE_GRANTS_CAP);
        assert_eq!(serde_json::to_value(&settings.sources[0]).unwrap(), good);
        for grant in &settings.sources {
            assert!(Path::new(&grant.path).is_absolute());
            assert!(
                grant.scope.is_empty() || grant.scope == "orders",
                "{}",
                grant.scope
            );
            assert!(matches!(&grant.doc, DocKey::File(path) if path.starts_with(&d)));
        }
        // `sources` that is not a list at all is no connections, and still not a broken file.
        for odd in [json!("x"), json!({"a": 1}), json!(null), json!(3)] {
            fs::write(
                dir.path().join("settings.json"),
                serde_json::to_vec(&json!({"v": 1, "agentAccess": true, "sources": odd})).unwrap(),
            )
            .unwrap();
            let settings = SettingsStore::new(dir.path()).get();
            assert!(settings.agent_access && settings.sources.is_empty());
        }
    }

    /// A `settings.json` exactly as 1.22 writes it, saved by 2.x and read by 1.x again: every field
    /// 1.x knows comes back as it was.
    #[test]
    fn a_1x_settings_file_survives_a_2x_write() {
        let dir = tempdir().unwrap();
        let written_by_1x = json!({
            "v": 1,
            "closeBehavior": "tray",
            "autoCheckUpdates": false,
            "projects": [{"path": "/work/shop", "name": "shop", "agent": true}],
            "lastDir": "/work",
            "agentAccess": true,
            "codeFolders": ["/work/shop", "/work/payments"],
            "codeFolderOf": {"d_one": "/work/shop"},
            "aFieldFromTheFuture": {"nested": [1, 2, 3]},
        });
        fs::write(
            dir.path().join("settings.json"),
            serde_json::to_vec_pretty(&written_by_1x).unwrap(),
        )
        .unwrap();
        let store = SettingsStore::new(dir.path());
        store.set_app_version("2.0.0-beta.1");
        store
            .update(|s| s.last_dir = Some("/work/shop".into()))
            .unwrap();
        let stored: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.path().join("settings.json")).unwrap()).unwrap();
        let mut expected = written_by_1x.clone();
        expected["lastDir"] = json!("/work/shop");
        expected["writtenBy"] = json!("2.0.0-beta.1");
        assert_eq!(stored, expected);
        // And again: nothing doubles or drifts.
        let again = SettingsStore::new(dir.path());
        again.update(|_| {}).unwrap();
        let stored_again: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.path().join("settings.json")).unwrap()).unwrap();
        assert_eq!(stored_again, expected);
        // The page still sees only its three fields.
        assert_eq!(
            serde_json::to_value(again.get().public()).unwrap(),
            json!({"closeBehavior": "tray", "autoCheckUpdates": false, "sourceEditor": "none"})
        );
    }

    #[test]
    fn a_file_from_an_earlier_build_is_told_from_this_ones() {
        let found = |contents: Option<&str>, current: &str| {
            let dir = tempdir().unwrap();
            if let Some(contents) = contents {
                fs::write(dir.path().join("settings.json"), contents).unwrap();
            }
            let store = SettingsStore::new(dir.path());
            store.set_app_version(current);
            // A write this run makes first doesn't change the answer.
            store.update(|s| s.last_dir = Some("/x".into())).unwrap();
            store.written_by_earlier_build(current)
        };
        assert!(!found(None, "2.0.0"));
        assert!(found(Some(r#"{"v":1,"closeBehavior":"tray"}"#), "2.0.0"));
        assert!(found(
            Some(r#"{"v":1,"writtenBy":"2.0.0-beta.2"}"#),
            "2.0.0"
        ));
        assert!(found(
            Some(r#"{"v":1,"writtenBy":"1.22.1"}"#),
            "2.0.0-beta.1"
        ));
        assert!(!found(Some(r#"{"v":1,"writtenBy":"2.0.0"}"#), "2.0.0"));
        assert!(!found(Some(r#"{"v":1,"writtenBy":"2.1.0"}"#), "2.0.0"));
        // A damaged file was still written by someone before this run.
        assert!(found(Some("not json"), "2.0.0"));
        // The file this run wrote says so.
        let dir = tempdir().unwrap();
        let store = SettingsStore::new(dir.path());
        store.set_app_version("2.0.0");
        store.update(|_| {}).unwrap();
        let later = SettingsStore::new(dir.path());
        assert!(!later.written_by_earlier_build("2.0.0"));
        assert!(later.written_by_earlier_build("2.0.1"));
    }

    #[test]
    fn one_thing_is_read_without_copying_the_rest() {
        let dir = tempdir().unwrap();
        let store = SettingsStore::new(dir.path());
        store
            .update(|s| s.last_dir = Some("/somewhere".into()))
            .unwrap();
        assert_eq!(
            store.read(|s| s.last_dir.clone()).as_deref(),
            Some("/somewhere")
        );
        assert_eq!(store.read(|s| s.sources.len()), 0);
    }

    #[test]
    fn the_editor_is_one_of_a_fixed_list_and_off_until_chosen() {
        let dir = tempdir().unwrap();
        let store = SettingsStore::new(dir.path());
        assert_eq!(store.get().source_editor, SourceEditor::None);
        let patch: SettingsPatch = serde_json::from_value(json!({"sourceEditor": "zed"})).unwrap();
        assert_eq!(patch.source_editor, Some(SourceEditor::Zed));
        // The page naming an editor changes nothing by itself.
        assert_eq!(
            store.apply(patch).unwrap().source_editor,
            SourceEditor::None
        );
        assert_eq!(
            store
                .set_source_editor(SourceEditor::Zed)
                .unwrap()
                .source_editor,
            SourceEditor::Zed
        );
        assert_eq!(
            SettingsStore::new(dir.path()).get().source_editor,
            SourceEditor::Zed
        );
        for bad in [
            json!({"sourceEditor": "vim"}),
            json!({"sourceEditor": "vscode://file/etc/passwd"}),
            json!({"sourceEditor": {"url": "x"}}),
            json!({"sources": []}),
        ] {
            assert!(
                serde_json::from_value::<SettingsPatch>(bad.clone()).is_err(),
                "{bad}"
            );
        }
    }
}
