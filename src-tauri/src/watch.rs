//! Notifications are hints. Stamp checks on focus and before writes remain authoritative.
use crate::grants::Handle;
use crate::state::{AppState, HostEvent};
use crate::util::lock;
use notify::{PathOp, RecommendedWatcher, Watcher};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Manager;

/// Native watches held at once. The folders used most recently keep theirs: a budget that only
/// filled up left every file opened after the 32nd folder without live updates until a restart.
pub const BUDGET: usize = 32;

/// How many of a project's diagram folders one scan may watch, so that a single large project
/// can't take the whole budget from the file that's open.
pub const SCAN_SHARE: usize = 16;

pub struct Watches {
    watcher: RecommendedWatcher,
    /// Least recently used first.
    paths: Vec<PathBuf>,
    /// The open document's folder, never given up to make room: two projects' scans each claiming
    /// their share could otherwise push it out, and the open file stopped hearing about changes.
    pinned: Option<PathBuf>,
}

impl Watches {
    /// Keeps `folder` (the open document's) watched whatever else asks for the budget.
    pub fn pin(&mut self, folder: Option<&Path>) {
        if self.pinned.as_deref() == folder {
            return;
        }
        self.pinned = folder.map(Path::to_path_buf);
        if let Some(folder) = folder {
            self.add(folder);
        }
    }

    pub fn add(&mut self, path: &Path) {
        self.add_all([path]);
    }

    /// Watches every path in one change. On macOS each change to the watched set stops the event stream
    /// and starts it again, so adding folders one at a time (a scan's, or fifty projects' at launch)
    /// paid for a restart each; one batch pays once.
    ///
    /// Never recursively subscribes to a repository's dependency/build trees. Project scans register
    /// only directories containing diagrams, under a fixed native-watch budget.
    pub fn add_all<'a>(&mut self, wanted: impl IntoIterator<Item = &'a Path>) {
        let Watches {
            watcher,
            paths,
            pinned,
        } = self;
        // Folders already watched only move up the recency order. Opening the batch at all restarts
        // the stream, so a grant or scan that adds nothing new — most of them — must not open it.
        let mut fresh: Vec<&Path> = Vec::new();
        for path in wanted {
            if let Some(at) = paths.iter().position(|p| p == path) {
                let used = paths.remove(at);
                paths.push(used);
            } else if !fresh.contains(&path) {
                fresh.push(path);
            }
        }
        if fresh.is_empty() {
            return;
        }
        let mut ops = Vec::new();
        for path in fresh {
            if paths.len() >= BUDGET {
                let at = paths
                    .iter()
                    .position(|p| Some(p) != pinned.as_ref())
                    .unwrap_or(0);
                ops.push(PathOp::unwatch(paths.remove(at)));
            }
            ops.push(PathOp::watch_non_recursive(path));
            paths.push(path.to_path_buf());
        }
        let refused = update_paths(watcher, ops).refused;
        paths.retain(|path| !refused.contains(path));
    }

    /// Stops watching `root` and every folder inside it — a project taken off the list. In one batch,
    /// for the same reason as `add_all`. The open document's folder stays: `pin` would not add it
    /// back while it is still the pinned one, so the open file stopped hearing about changes.
    pub fn remove_under(&mut self, root: &Path) {
        let Watches {
            watcher,
            paths,
            pinned,
        } = self;
        let leaves = |path: &PathBuf| path.starts_with(root) && Some(path) != pinned.as_ref();
        if !paths.iter().any(leaves) {
            return;
        }
        let mut ops = Vec::new();
        paths.retain(|path| {
            let inside = leaves(path);
            if inside {
                ops.push(PathOp::unwatch(path.clone()));
            }
            !inside
        });
        update_paths(watcher, ops);
    }
}

/// What a batch of watch changes came to.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Applied {
    /// The paths a watch was refused for.
    pub refused: Vec<PathBuf>,
    /// The watcher itself could not be run after the batch (`origin: None`): the macOS stream
    /// did not restart, or the inotify loop is gone. Nothing it holds is heard.
    pub stopped: bool,
}

/// Applies `ops` to the watched set as one batch and says which watches were refused.
/// notify stops a batch at the first operation that fails; this skips that one and carries on with
/// the rest, as its batches did before notify 9, so one folder that can't be watched (deleted, or
/// over the system's limit) doesn't leave every folder after it unwatched. Each retry restarts the
/// macOS stream again, but only after a failure. An unwatch that fails is dropped: the folder is
/// already gone from our list. A failure not tied to one operation (`origin: None`) ends the batch:
/// whatever it had not applied is refused, and `stopped` says so. The diagram folders' watcher
/// carries on regardless, as it did with `commit()`'s error. The sources' watcher must not call a
/// folder watched on it.
pub(crate) fn update_paths(watcher: &mut impl Watcher, mut ops: Vec<PathOp>) -> Applied {
    let mut applied = Applied::default();
    while !ops.is_empty() {
        let Err(error) = watcher.update_paths(ops) else {
            break;
        };
        match error.origin {
            Some(PathOp::Watch(path, _)) => applied.refused.push(path),
            Some(_) => {}
            None => {
                applied.stopped = true;
                applied
                    .refused
                    .extend(error.remaining.into_iter().filter_map(|op| match op {
                        PathOp::Watch(path, _) => Some(path),
                        _ => None,
                    }));
                break;
            }
        }
        ops = error.remaining;
    }
    applied
}

/// Whether an event could change what the page shows: a diagram appearing,
/// going or changing, or a folder being created, removed or renamed. A watched folder is whatever the
/// person keeps files in (Downloads, a repository root), so everything else it sees — browser
/// downloads, `.git` lock files, build output, our own temp files — would otherwise wake the page into
/// a stamp check, and on Home a rescan of every project, again and again, even from the tray.
fn relevant(event: &notify::Event) -> bool {
    use notify::event::{CreateKind, ModifyKind, RemoveKind};
    use notify::EventKind::{Access, Create, Modify, Remove};
    if matches!(event.kind, Access(_)) {
        return false;
    }
    if event.paths.is_empty() {
        return true;
    }
    let folder_change = matches!(
        event.kind,
        Create(CreateKind::Folder | CreateKind::Any)
            | Remove(RemoveKind::Folder | RemoveKind::Any)
            | Modify(ModifyKind::Name(_))
    );
    let is_folder_event = matches!(
        event.kind,
        Create(CreateKind::Folder) | Remove(RemoveKind::Folder)
    );
    event.paths.iter().any(|path| {
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            return true;
        };
        if name.contains(".dctmp-") {
            return false;
        }
        let name = name.to_ascii_lowercase();
        let dot = format!(".{}", crate::paths::DOC_EXT);
        if name.ends_with(&dot) {
            return true;
        }
        // A name with no extension is taken for a folder. That missed `v2.0/` or `docs.old/` being
        // removed or renamed, so a backend that says it was a folder, or a renamed path that is one
        // now, is believed instead.
        // Dependency and build folders (`dist/`, `target/`, `node_modules/`) come and go with every
        // build, and the scan never walks them, so their churn can't change what Home lists.
        folder_change
            && !name.starts_with('.')
            && !crate::project::is_skipped_dir(&name)
            && (path.extension().is_none()
                || is_folder_event
                || (matches!(event.kind, Modify(ModifyKind::Name(_))) && path.is_dir()))
    })
}

/// The most changed paths kept between two `DiskChanged` events; past it, any project may have changed.
const MAX_CHANGED: usize = 1024;

/// What changed since the last `DiskChanged`, kept beside the signal that wakes the debouncer.
#[derive(Default)]
struct Changed {
    paths: HashSet<PathBuf>,
    overflow: bool,
}

impl Changed {
    fn note(&mut self, event: &notify::Result<notify::Event>) {
        match event {
            Ok(event) if !event.paths.is_empty() => {
                for path in &event.paths {
                    if self.paths.len() >= MAX_CHANGED {
                        self.overflow = true;
                        break;
                    }
                    self.paths.insert(path.clone());
                }
            }
            // A watcher error or an event without a path: it cannot be put down to any project.
            _ => self.overflow = true,
        }
    }

    /// The linked projects (`(canonical root, handle)`) something changed under, and whether more
    /// may have. Taking them empties the set for the next event.
    fn take(&mut self, roots: &[(String, Handle)]) -> (Vec<Handle>, bool) {
        let paths = std::mem::take(&mut self.paths);
        let overflow = std::mem::take(&mut self.overflow);
        let projects = roots
            .iter()
            .filter(|(root, _)| paths.iter().any(|path| path.starts_with(root)))
            .map(|(_, handle)| handle.clone())
            .collect();
        (projects, overflow)
    }
}

pub fn start(app: &tauri::AppHandle) {
    let (tx, rx) = mpsc::sync_channel(1);
    let changed: Arc<Mutex<Changed>> = Arc::default();
    let noted = changed.clone();
    let Ok(watcher) = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if event.as_ref().map_or(true, relevant) {
            lock(&noted).note(&event);
            let _ = tx.try_send(());
        }
    }) else {
        return;
    };
    *lock(&app.state::<AppState>().watches) = Some(Watches {
        watcher,
        paths: Vec::new(),
        pinned: None,
    });
    let app = app.clone();
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            let started = Instant::now();
            while started.elapsed() < Duration::from_secs(1)
                && rx.recv_timeout(Duration::from_millis(150)).is_ok()
            {}
            let state = app.state::<AppState>();
            let roots: Vec<(String, Handle)> = crate::commands::library::linked(state.inner())
                .into_iter()
                .map(|root| (root.path, root.handle))
                .collect();
            let (projects, overflow) = lock(&changed).take(&roots);
            state
                .events
                .emit(HostEvent::DiskChanged { projects, overflow });
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn watches() -> Watches {
        Watches {
            watcher: notify::recommended_watcher(|_: notify::Result<notify::Event>| {}).unwrap(),
            paths: Vec::new(),
            pinned: None,
        }
    }

    #[test]
    fn the_budget_keeps_the_folders_used_most_recently() {
        let root = tempfile::tempdir().unwrap();
        let dirs: Vec<PathBuf> = (0..BUDGET + 2)
            .map(|i| {
                let dir = root.path().join(format!("d{i}"));
                std::fs::create_dir(&dir).unwrap();
                dir
            })
            .collect();
        let mut watches = watches();
        for dir in &dirs[..BUDGET] {
            watches.add(dir);
        }
        // Using the first folder again keeps it when the budget is full.
        watches.add(&dirs[0]);
        watches.add(&dirs[BUDGET]);
        watches.add(&dirs[BUDGET + 1]);
        assert_eq!(watches.paths.len(), BUDGET);
        assert!(watches.paths.contains(&dirs[0]));
        assert!(watches.paths.contains(&dirs[BUDGET + 1]));
        assert!(!watches.paths.contains(&dirs[1]));
        assert!(!watches.paths.contains(&dirs[2]));
    }

    /// A watcher whose own run fails after the first operation of a batch, as the macOS stream
    /// does when it cannot restart or the inotify loop does once it is gone (`origin: None`).
    struct Stopping;

    impl Watcher for Stopping {
        fn new<F: notify::EventHandler>(_: F, _: notify::Config) -> notify::Result<Self> {
            Ok(Stopping)
        }
        fn watch(&mut self, _: &Path, _: notify::RecursiveMode) -> notify::Result<()> {
            Ok(())
        }
        fn unwatch(&mut self, _: &Path) -> notify::Result<()> {
            Ok(())
        }
        fn update_paths(&mut self, mut ops: Vec<PathOp>) -> Result<(), notify::UpdatePathsError> {
            ops.remove(0);
            Err(notify::UpdatePathsError::new(
                notify::Error::generic("stream did not start"),
                None,
                ops,
            ))
        }
        fn kind() -> notify::WatcherKind {
            notify::WatcherKind::NullWatcher
        }
    }

    #[test]
    fn a_watcher_that_does_not_run_says_so_and_refuses_what_it_had_not_applied() {
        let ops = vec![
            PathOp::watch_non_recursive(PathBuf::from("/a")),
            PathOp::unwatch(PathBuf::from("/b")),
            PathOp::watch_non_recursive(PathBuf::from("/c")),
        ];
        let applied = update_paths(&mut Stopping, ops);
        assert!(applied.stopped);
        assert_eq!(applied.refused, vec![PathBuf::from("/c")]);
    }

    /// notify 9 stops a batch at its first failure; a folder that went away mid-scan must not leave
    /// the folders after it unwatched.
    #[test]
    fn a_folder_that_cannot_be_watched_does_not_stop_the_rest_of_the_batch() {
        let root = tempfile::tempdir().unwrap();
        let before = root.path().join("before");
        let gone = root.path().join("gone");
        let after = root.path().join("after");
        std::fs::create_dir(&before).unwrap();
        std::fs::create_dir(&after).unwrap();
        let mut watches = watches();
        watches.add_all([before.as_path(), gone.as_path(), after.as_path()]);
        assert_eq!(watches.paths, vec![before.clone(), after.clone()]);
        let watched: Vec<PathBuf> = watches
            .watcher
            .watched_paths()
            .unwrap()
            .into_iter()
            .map(|watched| watched.path)
            .collect();
        assert!(watched.contains(&before) && watched.contains(&after));
        assert!(!watched.contains(&gone));
    }

    #[test]
    fn the_open_documents_folder_is_never_given_up() {
        let root = tempfile::tempdir().unwrap();
        let dirs: Vec<PathBuf> = (0..BUDGET + 1)
            .map(|i| {
                let dir = root.path().join(format!("d{i}"));
                std::fs::create_dir(&dir).unwrap();
                dir
            })
            .collect();
        let mut watches = watches();
        watches.pin(Some(&dirs[0]));
        watches.add_all(dirs[1..].iter().map(PathBuf::as_path));
        assert_eq!(watches.paths.len(), BUDGET);
        assert!(watches.paths.contains(&dirs[0]));
        assert!(!watches.paths.contains(&dirs[1]));
    }

    fn event(kind: notify::EventKind, path: &str) -> notify::Event {
        notify::Event::new(kind).add_path(PathBuf::from(path))
    }

    #[test]
    fn only_changes_the_page_could_show_wake_it() {
        use notify::event::{AccessKind, CreateKind, ModifyKind, RemoveKind, RenameMode};
        use notify::EventKind::{Access, Create, Modify, Remove};
        let data = Modify(ModifyKind::Data(notify::event::DataChange::Any));
        // A diagram and a folder appearing, going or being renamed.
        assert!(relevant(&event(data, "/p/plan.draftcanvas")));
        assert!(relevant(&event(
            Create(CreateKind::File),
            "/p/Plan.DraftCanvas"
        )));
        assert!(relevant(&event(Create(CreateKind::Folder), "/p/docs")));
        assert!(relevant(&event(Remove(RemoveKind::Folder), "/p/docs")));
        assert!(relevant(&event(
            Modify(ModifyKind::Name(RenameMode::Any)),
            "/p/old"
        )));
        // A folder whose name has a dot in it.
        assert!(relevant(&event(Remove(RemoveKind::Folder), "/p/v2.0")));
        let dotted = tempfile::tempdir().unwrap();
        let renamed = dotted.path().join("docs.old");
        std::fs::create_dir(&renamed).unwrap();
        assert!(relevant(
            &notify::Event::new(Modify(ModifyKind::Name(RenameMode::To))).add_path(renamed)
        ));
        assert!(!relevant(&event(
            Modify(ModifyKind::Name(RenameMode::Any)),
            "/p/notes.txt"
        )));
        // Everything else a folder like Downloads or a repository root sees.
        assert!(!relevant(&event(
            Create(CreateKind::File),
            "/p/movie.crdownload"
        )));
        assert!(!relevant(&event(data, "/p/.git/index.lock")));
        assert!(!relevant(&event(Create(CreateKind::Folder), "/p/.cache")));
        // Build output and dependencies the scan never walks.
        for skipped in ["/p/dist", "/p/target", "/p/node_modules", "/p/Coverage"] {
            assert!(!relevant(&event(Create(CreateKind::Folder), skipped)));
            assert!(!relevant(&event(Remove(RemoveKind::Folder), skipped)));
        }
        // A diagram inside one still counts: it is in a folder someone opened.
        assert!(relevant(&event(data, "/p/dist/plan.draftcanvas")));
        assert!(!relevant(&event(data, "/p/.plan.draftcanvas.dctmp-1-abcd")));
        assert!(!relevant(&event(
            Access(AccessKind::Any),
            "/p/plan.draftcanvas"
        )));
        // No path to judge by: assume it matters.
        assert!(relevant(&notify::Event::new(data)));
    }

    #[test]
    fn a_batch_of_watches_keeps_the_budget_and_the_order() {
        let root = tempfile::tempdir().unwrap();
        let dirs: Vec<PathBuf> = (0..BUDGET + 3)
            .map(|i| {
                let dir = root.path().join(format!("d{i}"));
                std::fs::create_dir(&dir).unwrap();
                dir
            })
            .collect();
        let mut watches = watches();
        watches.add_all(dirs[..BUDGET].iter().map(PathBuf::as_path));
        watches.add_all(
            std::iter::once(dirs[0].as_path()).chain(dirs[BUDGET..].iter().map(PathBuf::as_path)),
        );
        assert_eq!(watches.paths.len(), BUDGET);
        assert!(watches.paths.contains(&dirs[0]));
        assert!(watches.paths.contains(&dirs[BUDGET + 2]));
        assert!(!watches.paths.contains(&dirs[1]));
    }

    #[test]
    fn a_forgotten_project_stops_being_watched() {
        let root = tempfile::tempdir().unwrap();
        let project = root.path().join("project");
        let inside = project.join("docs");
        let elsewhere = root.path().join("elsewhere");
        for dir in [&inside, &elsewhere] {
            std::fs::create_dir_all(dir).unwrap();
        }
        let mut watches = watches();
        watches.add(&project);
        watches.add(&inside);
        watches.add(&elsewhere);
        watches.remove_under(&project);
        assert_eq!(watches.paths, vec![elsewhere]);
    }

    #[test]
    fn a_change_names_the_projects_it_happened_under() {
        use notify::event::{DataChange, ModifyKind};
        let data = notify::EventKind::Modify(ModifyKind::Data(DataChange::Any));
        let roots = vec![
            ("/w/payments".to_string(), "h_pay".to_string()),
            ("/w/shop".to_string(), "h_shop".to_string()),
        ];
        let mut changed = Changed::default();
        changed.note(&Ok(event(data, "/w/payments/docs/flow.draftcanvas")));
        changed.note(&Ok(event(data, "/elsewhere/open.draftcanvas")));
        assert_eq!(changed.take(&roots), (vec!["h_pay".to_string()], false));
        // Taken once: the next event starts empty.
        assert_eq!(changed.take(&roots), (vec![], false));

        changed.note(&Ok(notify::Event::new(data)));
        assert_eq!(changed.take(&roots), (vec![], true));
        for i in 0..=MAX_CHANGED {
            changed.note(&Ok(event(data, &format!("/w/shop/{i}.draftcanvas"))));
        }
        assert_eq!(changed.take(&roots), (vec!["h_shop".to_string()], true));
    }

    #[test]
    fn forgetting_a_project_keeps_the_open_documents_folder() {
        let root = tempfile::tempdir().unwrap();
        let project = root.path().join("project");
        let open = project.join("docs");
        std::fs::create_dir_all(&open).unwrap();
        let mut watches = watches();
        watches.add(&project);
        watches.pin(Some(&open));
        watches.remove_under(&project);
        assert_eq!(watches.paths, vec![open]);
    }
}
