//! Everything the running app remembers, in one value managed by Tauri: what has been granted, the
//! stores on disk, the channel to the page, and the small pieces of lifecycle state.

use crate::errors::AppError;
use crate::grants::{
    resolve_folder_in_root, resolve_in_root, validate_file, validate_folder, FileGrant, Grants,
    Handle, ProjectGrant,
};
use crate::paths::display_path;
use crate::quit::QuitMachine;
use crate::recents::Recents;
use crate::recovery::Recovery;
use crate::settings::SettingsStore;
use crate::util::lock;
use serde::Serialize;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::mpsc::Sender;
use std::sync::Mutex;
use tauri::ipc::Channel;

/// The commands the page may be told a menu item ran. Spelled as `MenuCommand` in `api.ts`; `close` is
/// there too but never sent: closing the window is decided in Rust (see `lifecycle`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "kebab-case")]
pub enum MenuCommand {
    Save,
    SaveAs,
    Open,
    OpenProject,
    NewCanvas,
    Reveal,
    Revert,
    Rename,
    /// "Move to Project…" for the open file.
    Move,
    Settings,
    About,
    Shortcuts,
    Undo,
    Redo,
    SelectAll,
    /// The open diagram's own settings (its look and personality), not the app's.
    CanvasSettings,
    FindReplace,
    /// The command palette.
    Commands,
    Arrange,
}

/// What Rust tells the page on its own account (`HostEvent` in `api.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum HostEvent {
    Open {
        handle: Handle,
        name: String,
        display_path: String,
    },
    NewQuickDraft,
    Menu {
        command: MenuCommand,
    },
    QuitRequested,
    /// The same question as `QuitRequested`, asked before an update replaces the app.
    UpdateRequested,
    /// Where an update is now; sent whole on every change.
    Update {
        snapshot: crate::updater::Snapshot,
    },
    WindowFocused,
    /// Something a page could show changed in a watched folder (`watch.rs`). `projects`: the linked
    /// projects it happened under; `overflow`: more changed than was kept, or a change came without a
    /// path, so any project may have. Optional in TypeScript, so a page that ignores them is unchanged.
    DiskChanged {
        #[ts(as = "Option<Vec<Handle>>", optional)]
        projects: Vec<Handle>,
        #[ts(as = "Option<bool>", optional)]
        overflow: bool,
    },
    RecentsChanged,
    Notice {
        message: String,
    },
    /// A request from an AI agent, carried by the bridge (`agent/`). The page acknowledges it
    /// (`agent_ack`), passes the commit gate before changing anything (`agent_gate`), and answers
    /// (`agent_respond`).
    AgentRequest {
        #[ts(type = "number")]
        id: u64,
        tool: String,
        #[ts(type = "unknown")]
        args: serde_json::Value,
        #[ts(type = "unknown")]
        context: serde_json::Value,
    },
    /// An agent's update to a diagram that isn't open was written to its file (request `id`, as sent in
    /// `AgentRequest`), now at `stamp`: the page offers to show it, with the change as one undo step.
    AgentFileWritten {
        #[ts(type = "number")]
        id: u64,
        handle: Option<Handle>,
        display_path: String,
        stamp: String,
        /// A new diagram (nothing to undo); otherwise a change to an existing one.
        created: bool,
    },
    /// Agent access was switched on or off, or its connections changed: Settings looks again. Also
    /// sent when an agent submits a proposal: the review panel lists them again.
    AgentChanged,
    /// A guest on the local network joined the shared canvas (`collab/`). Always before any of its
    /// messages.
    CollabLanOpen {
        conn_id: String,
    },
    /// A guest's text frame, exactly as it arrived.
    CollabLanMessage {
        conn_id: String,
        text: String,
    },
    /// A guest left, once per `CollabLanOpen`: `closed` (by the guest), `timeout`, `congested`,
    /// `too-large`, `binary`, `error`, `token-changed`, `server-stopped`, or the page's own reason.
    CollabLanClose {
        conn_id: String,
        reason: String,
    },
    /// The local network server stopped: `stopped` (asked to), `window-closed` or `reload`. `token`
    /// is the session it was running, which the page made: a stop finishing late (sharing turned off
    /// and straight back on) must not end the session started after it.
    CollabLanStopped {
        reason: String,
        token: String,
    },
    /// Connected folders may read differently (`sources/watch.rs`): a hint, with no paths and no
    /// names. `handles`: the live handles of the sources on them; `others`: a source with no
    /// live handle is on one too (a diagram that is not open: `source_pending` says which).
    SourcesChanged {
        handles: Vec<Handle>,
        others: bool,
    },
}

struct Bus {
    channel: Option<Channel<HostEvent>>,
    /// Files the OS asked us to open before the page was listening.
    pending_opens: VecDeque<Handle>,
}

/// The one channel to the page, and the queue of files waiting for it.
pub struct EventBus {
    inner: Mutex<Bus>,
}

impl Default for EventBus {
    fn default() -> Self {
        Self {
            inner: Mutex::new(Bus {
                channel: None,
                pending_opens: VecDeque::new(),
            }),
        }
    }
}

impl EventBus {
    /// Starts listening (replacing any earlier page: a reload attaches again) and hands back every file
    /// that arrived before now. Attaching and draining are one step, so a file can't slip in between.
    pub fn attach(&self, channel: Channel<HostEvent>) -> Vec<Handle> {
        let mut bus = lock(&self.inner);
        bus.channel = Some(channel);
        bus.pending_opens.drain(..).collect()
    }

    pub fn is_attached(&self) -> bool {
        lock(&self.inner).channel.is_some()
    }

    /// Whether the page was reached. A channel that fails to send is dropped, so later opens queue
    /// until a page attaches again and a quit doesn't wait for one that is gone.
    pub fn emit(&self, event: HostEvent) -> bool {
        let mut bus = lock(&self.inner);
        let Some(channel) = &bus.channel else {
            return false;
        };
        if channel.send(event).is_ok() {
            return true;
        }
        bus.channel = None;
        false
    }

    /// Returns the handles back if the page is listening (send them now), or keeps them for later.
    pub fn open_or_queue(&self, handles: Vec<Handle>) -> Option<Vec<Handle>> {
        let mut bus = lock(&self.inner);
        if bus.channel.is_some() {
            Some(handles)
        } else {
            bus.pending_opens.extend(handles);
            None
        }
    }
}

/// One file is opened per request; the rest are said out loud instead of silently dropped.
fn extra_files_notice(extra: usize) -> Option<String> {
    match extra {
        0 => None,
        1 => Some(
            "Draft Canvas opens one file at a time, so 1 other file was left closed.".to_string(),
        ),
        n => Some(format!(
            "Draft Canvas opens one file at a time, so {n} other files were left closed."
        )),
    }
}

pub struct AppState {
    pub watches: Mutex<Option<crate::watch::Watches>>,
    pub grants: Mutex<Grants>,
    /// Handles for connected sources (`sources/`): apart from `grants`, whose handles name files.
    pub sources: Mutex<crate::sources::Handles>,
    /// What is kept and watched of connected folders (`sources/watch.rs`).
    pub living: crate::sources::watch::Living,
    pub explorer: Mutex<crate::explorer::Explorer>,
    pub recents: Recents,
    pub settings: SettingsStore,
    pub recovery: Recovery,
    /// Canvas Evolution's diagram histories, in the local-data folder beside recovery copies.
    pub history: crate::history::History,
    /// The library's identities, metadata and derived cache (`library/`), in the local-data folder.
    pub library: crate::library::Library,
    /// Where settings and Recent live, and where recovery copies, histories and kept originals do:
    /// read by `install_evidence`, which looks without going through the stores above.
    pub config_dir: PathBuf,
    pub local_data_dir: PathBuf,
    pub events: EventBus,
    pub quit: Mutex<QuitMachine>,
    /// Flipped the first time the window is shown, by `host_ready` or by the fallback timer.
    pub window_shown: AtomicBool,
    /// False when there is no tray icon (a Linux desktop without a status area): closing the window
    /// must then quit, because hiding it would leave nothing to bring it back.
    pub tray_ready: AtomicBool,
    /// Present only under `DRAFT_CANVAS_SMOKE`: fired once by `host_ready`.
    pub smoke_ready: Mutex<Option<Sender<()>>>,
    /// Waiting to hear how the conversation before an update ended (see `quit::request_update`).
    pub update_gate: Mutex<Option<crate::quit::UpdateGate>>,
}

impl AppState {
    pub fn new(config_dir: &Path, local_data_dir: &Path) -> Self {
        Self {
            watches: Mutex::new(None),
            grants: Mutex::default(),
            sources: Mutex::default(),
            living: crate::sources::watch::Living::new(local_data_dir.join("sources-cache")),
            explorer: Mutex::default(),
            recents: Recents::new(config_dir),
            settings: SettingsStore::new(config_dir),
            recovery: Recovery::new(local_data_dir),
            history: crate::history::History::new(local_data_dir.join("history")),
            library: crate::library::Library::new(local_data_dir),
            config_dir: config_dir.to_path_buf(),
            local_data_dir: local_data_dir.to_path_buf(),
            events: EventBus::default(),
            quit: Mutex::default(),
            window_shown: AtomicBool::new(false),
            tray_ready: AtomicBool::new(false),
            smoke_ready: Mutex::new(None),
            update_gate: Mutex::new(None),
        }
    }

    pub fn grant_file(&self, path: &Path) -> Result<Handle, AppError> {
        let canonical = validate_file(path)?;
        if let (Some(watches), Some(parent)) = (lock(&self.watches).as_mut(), canonical.parent()) {
            watches.add(parent);
        }
        Ok(lock(&self.grants).insert_file(canonical))
    }

    /// A file's handle without watching its folder: an agent reading diagrams across a project would
    /// otherwise take a watch, and on macOS a restart of the event stream, for every folder it read.
    pub fn grant_file_unwatched(&self, path: &Path) -> Result<Handle, AppError> {
        let canonical = validate_file(path)?;
        Ok(lock(&self.grants).insert_file(canonical))
    }

    /// After a rename or move: `old` stops naming anything once the file has a handle of its own at the
    /// new path. Renaming a file to the name it already has keeps its one handle.
    pub fn retire_file_handle(&self, old: &str, new: &str) {
        if old != new {
            lock(&self.grants).revoke_file(old);
        }
    }

    pub fn grant_project(&self, path: &Path) -> Result<Handle, AppError> {
        let canonical = validate_folder(path)?;
        if let Some(watches) = lock(&self.watches).as_mut() {
            watches.add(&canonical);
        }
        Ok(lock(&self.grants).insert_project(canonical))
    }

    /// A project's handle without watching its folder. The list at launch hands out up to fifty of
    /// these before the window shows, and every watch is a restart of the native event stream on macOS;
    /// a project is watched, in one batch with its diagram folders, when it is scanned.
    pub fn grant_project_unwatched(&self, path: &Path) -> Result<Handle, AppError> {
        let canonical = validate_folder(path)?;
        Ok(lock(&self.grants).insert_project(canonical))
    }

    pub fn file(&self, handle: &str) -> Result<FileGrant, AppError> {
        lock(&self.grants).file(handle)
    }

    /// A Markdown file the person picked for Use in docs (`docs::validate_markdown` checks it).
    pub fn grant_markdown(&self, path: &Path) -> Result<Handle, AppError> {
        let canonical = crate::docs::validate_markdown(path)?;
        Ok(lock(&self.grants).insert_markdown(canonical))
    }

    pub fn markdown(&self, handle: &str) -> Result<std::path::PathBuf, AppError> {
        lock(&self.grants).markdown(handle)
    }

    pub fn project(&self, handle: &str) -> Result<ProjectGrant, AppError> {
        lock(&self.grants).project(handle)
    }

    pub fn resolve_in_project(&self, project: &str, rel: &str) -> Result<PathBuf, AppError> {
        resolve_in_root(&self.project(project)?.root, rel)
    }

    /// The folder a pending canvas remembers as its destination, resolved fresh each time it's needed
    /// (the project may have been moved or the folder deleted since the canvas was created).
    pub fn resolve_folder_in_project(&self, project: &str, rel: &str) -> Result<PathBuf, AppError> {
        resolve_folder_in_root(&self.project(project)?.root, rel)
    }

    /// The events that tell the page to open `handles`: the first file, and a notice for any others.
    fn open_events(&self, handles: &[Handle]) -> Vec<HostEvent> {
        let mut events = Vec::new();
        let Some((first, rest)) = handles.split_first() else {
            return events;
        };
        if let Ok(grant) = self.file(first) {
            events.push(HostEvent::Open {
                handle: first.clone(),
                display_path: display_path(&grant.path),
                name: grant.name,
            });
            events.extend(
                extra_files_notice(rest.len()).map(|message| HostEvent::Notice { message }),
            );
        }
        events
    }

    /// A file the OS wants opened: sent now if the page is listening, queued until it is.
    pub fn deliver_opens(&self, handles: Vec<Handle>) {
        if let Some(handles) = self.events.open_or_queue(handles) {
            self.send_opens(&handles);
        }
    }

    /// Connects the page and gives it whatever arrived before it was ready.
    pub fn attach_page(&self, channel: Channel<HostEvent>) {
        let queued = self.events.attach(channel);
        self.send_opens(&queued);
    }

    fn send_opens(&self, handles: &[Handle]) {
        for event in self.open_events(handles) {
            self.events.emit(event);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;
    use std::sync::Arc;
    use tauri::ipc::InvokeResponseBody;
    use tempfile::{tempdir, TempDir};

    type Sent = Arc<Mutex<Vec<serde_json::Value>>>;

    fn listening() -> (Channel<HostEvent>, Sent) {
        let sent: Sent = Arc::default();
        let sink = sent.clone();
        let channel = Channel::<HostEvent>::new(move |body| {
            let InvokeResponseBody::Json(text) = body else {
                panic!("events are JSON");
            };
            lock(&sink).push(serde_json::from_str(&text).unwrap());
            Ok(())
        });
        (channel, sent)
    }

    fn state() -> (TempDir, AppState) {
        let dir = tempdir().unwrap();
        let state = AppState::new(&dir.path().join("config"), &dir.path().join("data"));
        (dir, state)
    }

    fn doc(dir: &TempDir, name: &str) -> PathBuf {
        let path = dir.path().join(name);
        fs::write(&path, "{}").unwrap();
        path
    }

    #[test]
    fn events_serialize_exactly_as_the_typescript_union_spells_them() {
        let cases = [
            (
                HostEvent::Open {
                    handle: "h_1".into(),
                    name: "flow".into(),
                    display_path: "~/flow.draftcanvas".into(),
                },
                json!({"type": "open", "handle": "h_1", "name": "flow", "displayPath": "~/flow.draftcanvas"}),
            ),
            (HostEvent::NewQuickDraft, json!({"type": "new-quick-draft"})),
            (
                HostEvent::Menu {
                    command: MenuCommand::SaveAs,
                },
                json!({"type": "menu", "command": "save-as"}),
            ),
            (HostEvent::QuitRequested, json!({"type": "quit-requested"})),
            (HostEvent::WindowFocused, json!({"type": "window-focused"})),
            (
                HostEvent::DiskChanged {
                    projects: vec!["h_1".into()],
                    overflow: false,
                },
                json!({"type": "disk-changed", "projects": ["h_1"], "overflow": false}),
            ),
            (
                HostEvent::RecentsChanged,
                json!({"type": "recents-changed"}),
            ),
            (
                HostEvent::Notice {
                    message: "hi".into(),
                },
                json!({"type": "notice", "message": "hi"}),
            ),
            (
                HostEvent::SourcesChanged {
                    handles: vec!["s_1".into()],
                    others: true,
                },
                json!({"type": "sources-changed", "handles": ["s_1"], "others": true}),
            ),
        ];
        for (event, want) in cases {
            assert_eq!(serde_json::to_value(&event).unwrap(), want);
        }
    }

    #[test]
    fn menu_commands_are_the_typescript_strings() {
        for (command, want) in [
            (MenuCommand::Save, "save"),
            (MenuCommand::SaveAs, "save-as"),
            (MenuCommand::Open, "open"),
            (MenuCommand::OpenProject, "open-project"),
            (MenuCommand::NewCanvas, "new-canvas"),
            (MenuCommand::Reveal, "reveal"),
            (MenuCommand::Revert, "revert"),
            (MenuCommand::Rename, "rename"),
            (MenuCommand::Move, "move"),
            (MenuCommand::Settings, "settings"),
            (MenuCommand::About, "about"),
            (MenuCommand::Shortcuts, "shortcuts"),
            (MenuCommand::Undo, "undo"),
            (MenuCommand::Redo, "redo"),
            (MenuCommand::SelectAll, "select-all"),
        ] {
            assert_eq!(serde_json::to_value(command).unwrap(), json!(want));
        }
    }

    #[test]
    fn events_before_a_page_attaches_are_not_delivered() {
        let (_dir, state) = state();
        assert!(!state.events.is_attached());
        assert!(!state.events.emit(HostEvent::WindowFocused));
    }

    #[test]
    fn files_opened_before_the_page_is_ready_wait_and_arrive_on_attach() {
        let (dir, state) = state();
        let a = state.grant_file(&doc(&dir, "a.draftcanvas")).unwrap();
        let b = state.grant_file(&doc(&dir, "b.draftcanvas")).unwrap();
        state.deliver_opens(vec![a.clone()]);
        state.deliver_opens(vec![b]);

        let (channel, sent) = listening();
        state.attach_page(channel);

        let sent = lock(&sent).clone();
        assert_eq!(
            sent.len(),
            2,
            "the first file, then one notice for the second"
        );
        assert_eq!(sent[0]["type"], "open");
        assert_eq!(sent[0]["handle"], json!(a));
        assert_eq!(sent[0]["name"], "a");
        assert_eq!(sent[1]["type"], "notice");
        assert!(sent[1]["message"]
            .as_str()
            .unwrap()
            .contains("1 other file was left closed"));
    }

    #[test]
    fn once_listening_a_file_is_forwarded_immediately_and_the_queue_stays_empty() {
        let (dir, state) = state();
        let (channel, sent) = listening();
        state.attach_page(channel);
        assert!(lock(&sent).is_empty());

        let a = state.grant_file(&doc(&dir, "a.draftcanvas")).unwrap();
        state.deliver_opens(vec![a]);
        assert_eq!(lock(&sent).len(), 1);

        let (second, sent_second) = listening();
        state.attach_page(second);
        assert!(lock(&sent_second).is_empty(), "nothing was left waiting");
    }

    #[test]
    fn a_batch_opens_the_first_and_names_how_many_were_left() {
        let (dir, state) = state();
        let handles: Vec<Handle> = ["a", "b", "c"]
            .iter()
            .map(|n| {
                state
                    .grant_file(&doc(&dir, &format!("{n}.draftcanvas")))
                    .unwrap()
            })
            .collect();
        let (channel, sent) = listening();
        state.attach_page(channel);
        state.deliver_opens(handles);
        let sent = lock(&sent).clone();
        assert_eq!(sent.len(), 2);
        assert_eq!(sent[0]["name"], "a");
        assert!(sent[1]["message"]
            .as_str()
            .unwrap()
            .contains("2 other files were left closed"));
    }

    #[test]
    fn the_notice_wording_is_singular_and_plural() {
        assert_eq!(extra_files_notice(0), None);
        assert!(extra_files_notice(1).unwrap().contains("1 other file was"));
        assert!(extra_files_notice(5)
            .unwrap()
            .contains("5 other files were"));
    }

    #[test]
    fn a_channel_that_fails_is_dropped_so_later_opens_queue() {
        let (dir, state) = state();
        state.attach_page(Channel::<HostEvent>::new(|_| {
            Err(tauri::Error::WebviewNotFound)
        }));
        assert!(state.events.is_attached());
        assert!(!state.events.emit(HostEvent::WindowFocused));
        assert!(!state.events.is_attached());

        let a = state.grant_file(&doc(&dir, "a.draftcanvas")).unwrap();
        state.deliver_opens(vec![a]);
        let (channel, sent) = listening();
        state.attach_page(channel);
        assert_eq!(lock(&sent).len(), 1);
    }

    #[test]
    fn granting_validates_and_reuses_handles() {
        let (dir, state) = state();
        let a = doc(&dir, "a.draftcanvas");
        let h1 = state.grant_file(&a).unwrap();
        assert_eq!(state.grant_file(&a).unwrap(), h1);
        assert!(state.grant_file(&doc(&dir, "notes.txt")).is_err());
        let project = state.grant_project(dir.path()).unwrap();
        assert_eq!(
            state.resolve_in_project(&project, "a.draftcanvas").unwrap(),
            state.file(&h1).unwrap().path
        );
        assert!(state
            .resolve_in_project(&project, "../a.draftcanvas")
            .is_err());
        assert!(state
            .resolve_in_project("h_unknown", "a.draftcanvas")
            .is_err());
    }
}
