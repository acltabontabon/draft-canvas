//! Watching connected folders, so the page can be told when one may read differently. This is a
//! watcher of its own, apart from the diagram folders' (`crate::watch`), whose rule that it never
//! subscribes to a tree holds for it alone: a connected folder is a project's source, and what is
//! in it is the point.
//!
//! - **One watch a folder.** Connections are watched by their folder and scope (`RootKey`),
//!   whatever the number of diagrams on it; at most `ROOT_BUDGET` at once, the ones asked for most
//!   recently. Where the platform watches a tree as one stream (macOS, Windows) that is one
//!   recursive watch, and `.git` beside it when the scope is a folder inside the source. Where it
//!   does not (Linux), it is one watch for each folder the last observation walked, under
//!   `DIR_BUDGET` for all of them together, and a folder past it is `partial`.
//! - **Events are hints.** A path is judged by its names alone, by the reader's own rules
//!   (`names.rs`): nothing an event names is opened, and nothing a listing would leave out wakes
//!   anything. What passes is a signal on a bounded channel; a full channel, or a watcher that
//!   says it lost events, means "look again".
//! - **A change is said once the folder is quiet** (`QUIET`; `GIT_QUIET` once `.git` moved), never
//!   while Git is part way through something (`revision::BUSY_MARKERS`, waited on for at most
//!   `SETTLE_MAX`), and only when an observation finds the tree or the line of work is not what it
//!   was. One root is looked at at most once a gap that starts at `MIN_EMIT_GAP` and doubles, up
//!   to `MAX_EMIT_GAP`, while looking finds nothing; it is said again only once the page has
//!   observed what it was told of. Nothing runs on a timer while nothing happens: the thread waits
//!   on its channel.
//!
//! Time decides when a folder is looked at, never what is found there: that is `observe.rs`.

use super::cache::{self, Note, Notes, Table};
use super::names::{plain_name, refused};
use super::observe;
use super::reader::LIMITS;
use super::revision::{self, Context, ContextKind};
use crate::settings::DocKey;
use crate::state::{AppState, HostEvent};
use crate::util::lock;
use notify::{PathOp, RecommendedWatcher, RecursiveMode, WatchPathConfig, Watcher};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, SyncSender};
use std::sync::{Arc, Mutex, RwLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// Folders watched at once. The rest are looked at when the page observes them.
pub const ROOT_BUDGET: usize = 8;
/// Watches held at once where there is one a folder (Linux), over every connected folder.
pub const DIR_BUDGET: usize = 4096;
/// How long a folder must be quiet before it is looked at.
pub const QUIET: Duration = Duration::from_millis(400);
/// The same once `.git` moved: a checkout writes the tree after it writes `HEAD`.
pub const GIT_QUIET: Duration = Duration::from_millis(1200);
/// The longest a folder waits on Git, or on a stream of changes that never goes quiet.
pub const SETTLE_MAX: Duration = Duration::from_secs(10);
/// The shortest time between two looks at one folder, and so between two times it is said.
pub const MIN_EMIT_GAP: Duration = Duration::from_secs(2);
/// The longest that gap grows to while looking finds nothing (a build writing into an ignored
/// folder, say).
pub const MAX_EMIT_GAP: Duration = Duration::from_secs(30);
/// Signals waiting at once. More than that is an overflow: every folder is looked at again.
const SIGNALS: usize = 256;
/// Signals taken in one go before the time is looked at again.
const DRAIN: usize = 4096;
/// Observations remembered for folders that are not watched (for a note's `stale`).
const LATEST_CAP: usize = 512;

/// A connected folder as it is watched: its canonical path and the scope kept to.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct RootKey {
    pub root: PathBuf,
    pub scope: String,
}

impl RootKey {
    /// The folder the scope names. A scope is plain names (`reader::scope_allowed`).
    fn dir(&self) -> PathBuf {
        self.at(&self.scope)
    }

    fn at(&self, rel: &str) -> PathBuf {
        rel.split('/')
            .filter(|name| !name.is_empty())
            .fold(self.root.clone(), |at, name| at.join(name))
    }
}

/// One document's one source, as it asked to be watched.
pub type Subscriber = (DocKey, String);

/// `SourceWatchState`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WatchState {
    Watching,
    Partial,
    Off,
    Unreachable,
}

/// What the last observation of a folder found, the page's or the watcher's.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Latest {
    pub tree: String,
    pub context: Context,
}

/// A watched path and the folder it is watched for.
#[derive(Debug, Clone)]
pub(crate) struct Route {
    id: u64,
    /// The folder the scope names: what is under it is the folder's files.
    dir: PathBuf,
    /// The source's `.git`: what is under it is Git.
    git: PathBuf,
    /// The name of the folder `dir` is, for the reader's rules that look at a parent's name.
    parent: Option<String>,
}

impl Route {
    fn of(id: u64, key: &RootKey) -> Self {
        Self {
            id,
            dir: key.dir(),
            git: key.root.join(".git"),
            parent: key
                .scope
                .rsplit('/')
                .next()
                .filter(|n| !n.is_empty())
                .map(str::to_string),
        }
    }
}

/// What an event's path is a hint of.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Heard {
    Files(u64),
    Git(u64),
}

/// What `path` says, for every folder it is under: judged by its names alone, by the rules a
/// listing holds names to. A name a listing never enters or lists (version control, dependencies,
/// hidden, secrets), a name that is not plain and this app's own temporary files say nothing.
/// Nothing here touches the file system.
pub(crate) fn heard(routes: &[Route], path: &Path, out: &mut Vec<Heard>) {
    for route in routes {
        if path.starts_with(&route.git) {
            out.push(Heard::Git(route.id));
            continue;
        }
        let Ok(rel) = path.strip_prefix(&route.dir) else {
            continue;
        };
        let mut parent = route.parent.as_deref();
        let plain = rel.components().all(|part| {
            let Component::Normal(name) = part else {
                return false;
            };
            let Some(name) = name.to_str() else {
                return false;
            };
            // Folder or file, it is judged as a folder, which is the wider of the two: a renamed
            // `.github` folder takes the files the listing read in it with it.
            let kept = !name.contains(".dctmp-")
                && plain_name(name).is_some()
                && refused(parent, name, true).is_none();
            parent = Some(name);
            kept
        });
        if plain {
            out.push(Heard::Files(route.id));
        }
    }
}

enum Signal {
    Heard(Heard),
    /// Every folder may have changed: the channel overflowed, or the watcher lost events.
    Look,
    Shutdown,
}

fn on_event(
    routes: &RwLock<Vec<Route>>,
    tx: &SyncSender<Signal>,
    overflow: &AtomicBool,
    event: notify::Result<notify::Event>,
) {
    let look = || {
        overflow.store(true, Ordering::SeqCst);
        let _ = tx.try_send(Signal::Look);
    };
    let Ok(event) = event else {
        return look();
    };
    if event.need_rescan() || event.paths.is_empty() {
        return look();
    }
    if matches!(event.kind, notify::EventKind::Access(_)) {
        return;
    }
    let mut out = Vec::new();
    {
        let routes = routes
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        for path in &event.paths {
            heard(&routes, path, &mut out);
        }
    }
    out.dedup();
    for signal in out {
        if tx.try_send(Signal::Heard(signal)).is_err() {
            overflow.store(true, Ordering::SeqCst);
        }
    }
}

/// When one folder is to be looked at. Pure: it is told the time.
#[derive(Debug)]
pub(crate) struct Settle {
    /// The last signal.
    heard: Option<Instant>,
    /// The first signal since the last look.
    since: Option<Instant>,
    git: bool,
    gap: Duration,
    last: Option<Instant>,
}

impl Default for Settle {
    fn default() -> Self {
        Self {
            heard: None,
            since: None,
            git: false,
            gap: MIN_EMIT_GAP,
            last: None,
        }
    }
}

impl Settle {
    fn hear(&mut self, now: Instant, git: bool) {
        self.heard = Some(now);
        self.since.get_or_insert(now);
        self.git |= git;
    }

    /// When to look next; `None` while nothing was heard.
    fn due(&self) -> Option<Instant> {
        let heard = self.heard?;
        let since = self.since.unwrap_or(heard);
        let quiet = heard + if self.git { GIT_QUIET } else { QUIET };
        let at = quiet.min(since + SETTLE_MAX);
        Some(self.last.map_or(at, |last| at.max(last + self.gap)))
    }

    /// Whether to look now, when due. While Git is busy the folder waits as if it had heard
    /// something again, up to `SETTLE_MAX` from the first signal: a lock a killed Git left
    /// behind does not hold it for ever.
    fn ready(&mut self, now: Instant, busy: bool) -> bool {
        let since = self.since.unwrap_or(now);
        if busy && now < since + SETTLE_MAX {
            self.heard = Some(now);
            return false;
        }
        true
    }

    fn looked(&mut self, now: Instant, changed: bool) {
        self.heard = None;
        self.since = None;
        self.git = false;
        self.last = Some(now);
        self.gap = if changed {
            MIN_EMIT_GAP
        } else {
            (self.gap * 2).min(MAX_EMIT_GAP)
        };
    }
}

/// What the settle thread asks of the app.
pub(crate) trait World {
    /// The folders watched now.
    fn live(&self) -> Vec<u64>;
    fn busy(&self, id: u64) -> bool;
    /// Looks at a folder: whether its tree or line of work is not what was last observed.
    /// `None` when it is no longer watched.
    fn look(&self, id: u64) -> Option<bool>;
    fn emit(&self, id: u64);
}

/// Every watched folder's `Settle`.
#[derive(Default)]
pub(crate) struct Settler {
    roots: HashMap<u64, Settle>,
}

impl Settler {
    fn hear(&mut self, id: u64, git: bool, now: Instant) {
        self.roots.entry(id).or_default().hear(now, git);
    }

    fn next(&self) -> Option<Instant> {
        self.roots.values().filter_map(Settle::due).min()
    }

    /// Looks at every folder that is due at `now`, and says what changed.
    fn run(&mut self, now: Instant, world: &dyn World) {
        let mut due: Vec<u64> = self
            .roots
            .iter()
            .filter(|(_, settle)| settle.due().is_some_and(|at| at <= now))
            .map(|(id, _)| *id)
            .collect();
        due.sort_unstable();
        for id in due {
            let busy = world.busy(id);
            let Some(settle) = self.roots.get_mut(&id) else {
                continue;
            };
            if !settle.ready(now, busy) {
                continue;
            }
            match world.look(id) {
                None => {
                    self.roots.remove(&id);
                }
                Some(changed) => {
                    settle.looked(now, changed);
                    if changed {
                        world.emit(id);
                    }
                }
            }
        }
    }
}

fn settle_loop(rx: Receiver<Signal>, overflow: Arc<AtomicBool>, world: Box<dyn World + Send>) {
    let mut settler = Settler::default();
    loop {
        // Nothing heard: wait for something, with no timer.
        let first = match settler.next() {
            None => match rx.recv() {
                Ok(signal) => Some(signal),
                Err(_) => return,
            },
            Some(at) => match rx.recv_timeout(at.saturating_duration_since(Instant::now())) {
                Ok(signal) => Some(signal),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => return,
            },
        };
        let now = Instant::now();
        let mut look = false;
        for signal in first.into_iter().chain(rx.try_iter().take(DRAIN)) {
            match signal {
                Signal::Shutdown => return,
                Signal::Heard(Heard::Files(id)) => settler.hear(id, false, now),
                Signal::Heard(Heard::Git(id)) => settler.hear(id, true, now),
                Signal::Look => look = true,
            }
        }
        if overflow.swap(false, Ordering::SeqCst) || look {
            for id in world.live() {
                settler.hear(id, false, now);
            }
        }
        let live: HashSet<u64> = world.live().into_iter().collect();
        settler.roots.retain(|id, _| live.contains(id));
        settler.run(Instant::now(), world.as_ref());
    }
}

/// A watched folder.
struct Watched {
    id: u64,
    subscribers: Vec<Subscriber>,
    /// When it was last asked for, by a counter: the highest are watched.
    asked: u64,
    state: WatchState,
    /// The folders the last observation walked (for a watch a folder).
    folders: Vec<String>,
    /// Said to the page, which has not observed it since.
    awaiting: bool,
    /// Would have been said, with no page to hear it.
    unsent: bool,
}

#[derive(Default)]
struct Roots {
    next: u64,
    asked: u64,
    map: HashMap<RootKey, Watched>,
    latest: HashMap<RootKey, Latest>,
}

struct Engine {
    watcher: RecommendedWatcher,
    routes: Arc<RwLock<Vec<Route>>>,
    tx: SyncSender<Signal>,
    thread: Option<JoinHandle<()>>,
    held: Held,
}

/// The native watches the watcher may hold, as far as it was told.
#[derive(Default)]
struct Held {
    paths: HashMap<PathBuf, RecursiveMode>,
    /// The last batch left the watcher not running: what it holds is not heard, and every watch
    /// wanted is asked for again so the next batch starts it.
    stopped: bool,
}

impl Held {
    /// Brings `watcher` in line with `want` in one batch, and says which wanted paths are not
    /// heard. A watcher that stops part way still holds what it was given before it stopped (notify
    /// keeps its watches on the watcher), so nothing is forgotten here: a path left out of `paths`
    /// would never be unwatched, and a folder no connection names any more would stay watched
    /// until the app quit. Unwatching a path it turns out not to hold fails and is dropped
    /// (`crate::watch::update_paths`), so keeping too much costs nothing.
    fn apply(
        &mut self,
        watcher: &mut impl Watcher,
        want: &HashMap<PathBuf, RecursiveMode>,
    ) -> HashSet<PathBuf> {
        let stale: Vec<(PathBuf, RecursiveMode)> = self
            .paths
            .iter()
            .filter(|(path, mode)| want.get(*path) != Some(*mode))
            .map(|(path, mode)| (path.clone(), *mode))
            .collect();
        let mut ops = Vec::new();
        for (path, _) in &stale {
            self.paths.remove(path);
            ops.push(PathOp::unwatch(path.clone()));
        }
        let mut adding = Vec::new();
        for (path, mode) in want {
            if !self.stopped && self.paths.contains_key(path) {
                continue;
            }
            ops.push(PathOp::Watch(path.clone(), WatchPathConfig::new(*mode)));
            adding.push((path, *mode));
        }
        let applied = crate::watch::update_paths(watcher, ops);
        let mut failed = HashSet::new();
        for (path, mode) in adding {
            if applied.refused.contains(path) {
                failed.insert(path.clone());
            } else {
                self.paths.insert(path.clone(), mode);
            }
        }
        self.stopped = applied.stopped;
        if applied.stopped {
            // Nothing it holds is heard, so no folder is said to be watched (`pending` then looks
            // by stat). An unwatch after the point it stopped was never applied: keep it to ask
            // again.
            for (path, mode) in stale {
                self.paths.entry(path).or_insert(mode);
            }
            failed.extend(want.keys().cloned());
        }
        failed
    }
}

/// Whether watches here are one a folder: anywhere but macOS and Windows, whose watchers take a
/// tree as one stream.
const PER_FOLDER: bool = !cfg!(any(target_os = "macos", target_os = "windows"));

/// The native watches for `keys` (most recently asked first), and whether each got all it needs.
/// One recursive watch on the scope's folder, and `.git` when that is not the root; or, a watch
/// a folder, the scope's folder, each folder walked and `.git`, until `DIR_BUDGET` is spent.
fn plan(
    keys: &[(&RootKey, &[String])],
    per_folder: bool,
) -> (Vec<(PathBuf, RecursiveMode, usize)>, Vec<bool>) {
    let mut paths: Vec<(PathBuf, RecursiveMode, usize)> = Vec::new();
    let mut whole = vec![true; keys.len()];
    let mut spent = 0usize;
    for (at, (key, folders)) in keys.iter().enumerate() {
        if !per_folder {
            paths.push((key.dir(), RecursiveMode::Recursive, at));
            if !key.scope.is_empty() {
                paths.push((key.root.join(".git"), RecursiveMode::NonRecursive, at));
            }
            continue;
        }
        let mut wanted: Vec<PathBuf> = vec![key.dir(), key.root.join(".git")];
        wanted.extend(
            folders
                .iter()
                .filter(|rel| !rel.is_empty() && **rel != key.scope)
                .map(|rel| key.at(rel)),
        );
        for path in wanted {
            if spent >= DIR_BUDGET {
                whole[at] = false;
                break;
            }
            spent += 1;
            paths.push((path, RecursiveMode::NonRecursive, at));
        }
    }
    (paths, whole)
}

/// Living Architecture's half on the device: tables, notes, watches and the thread that settles.
pub struct Living {
    /// Salts root tokens for this run of the app.
    salt: [u8; 16],
    dir: PathBuf,
    tables: Mutex<HashMap<PathBuf, Arc<Mutex<Table>>>>,
    notes: Mutex<Option<Notes>>,
    roots: Mutex<Roots>,
    engine: Mutex<Option<Engine>>,
    closing: AtomicBool,
}

impl Living {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            salt: *uuid::Uuid::new_v4().as_bytes(),
            dir,
            tables: Mutex::default(),
            notes: Mutex::default(),
            roots: Mutex::default(),
            engine: Mutex::default(),
            closing: AtomicBool::new(false),
        }
    }

    pub fn salt(&self) -> &[u8; 16] {
        &self.salt
    }

    pub fn closing(&self) -> bool {
        self.closing.load(Ordering::SeqCst)
    }

    /// The table for the folder at `root`, read when it is first wanted.
    pub fn table(&self, root: &Path) -> Arc<Mutex<Table>> {
        let mut tables = lock(&self.tables);
        tables
            .entry(root.to_path_buf())
            .or_insert_with(|| {
                Arc::new(Mutex::new(cache::load_table(
                    &self.dir,
                    &root.to_string_lossy(),
                )))
            })
            .clone()
    }

    /// Writes a table that changed. Best effort: a table that is not written is made again.
    pub fn save(&self, table: &mut Table) {
        if table.changed {
            let _ = cache::save_table(&self.dir, table);
        }
    }

    /// Works on the notes, read when first wanted, and writes them when `work` says it changed them.
    pub fn notes<T>(&self, work: impl FnOnce(&mut Notes) -> (T, bool)) -> T {
        let mut held = lock(&self.notes);
        let notes = held.get_or_insert_with(|| cache::load_notes(&self.dir));
        let (out, changed) = work(notes);
        if changed {
            let _ = cache::save_notes(&self.dir, notes);
        }
        out
    }

    /// Lets go of every table whose folder no connection names any more, written or held.
    pub fn prune(&self, in_use: &HashSet<String>) {
        lock(&self.tables).retain(|root, _| in_use.contains(&*root.to_string_lossy()));
        let keep: HashSet<PathBuf> = in_use
            .iter()
            .map(|root| cache::table_file(&self.dir, root))
            .collect();
        let Ok(entries) = std::fs::read_dir(&self.dir) else {
            return;
        };
        // Bounded: never more tables than connections, and a few left by an earlier run.
        for entry in entries
            .take(crate::settings::SOURCE_GRANTS_CAP * 2 + 16)
            .flatten()
        {
            let path = entry.path();
            let ours = entry.file_name().to_str().is_some_and(cache::is_table_name);
            if ours && !keep.contains(&path) {
                let _ = std::fs::remove_file(path);
            }
        }
    }

    /// Watches `key` for `who`, in place of anything `who` was watching.
    pub fn subscribe(&self, key: RootKey, who: Subscriber) -> WatchState {
        {
            let mut roots = lock(&self.roots);
            Self::leave(&mut roots, |sub| *sub == who);
            roots.asked += 1;
            let asked = roots.asked;
            if !roots.map.contains_key(&key) {
                let id = roots.next;
                roots.next += 1;
                roots.map.insert(
                    key.clone(),
                    Watched {
                        id,
                        subscribers: Vec::new(),
                        asked,
                        state: WatchState::Off,
                        folders: Vec::new(),
                        awaiting: false,
                        unsent: false,
                    },
                );
            }
            if let Some(watched) = roots.map.get_mut(&key) {
                watched.asked = asked;
                watched.subscribers.push(who);
            }
        }
        self.rewatch();
        self.state_of(&key)
    }

    /// Takes every subscriber `gone` says out of what it watched, and lets a folder nobody watches go.
    fn leave(roots: &mut Roots, mut gone: impl FnMut(&Subscriber) -> bool) -> Vec<RootKey> {
        let mut emptied = Vec::new();
        for (key, watched) in roots.map.iter_mut() {
            watched.subscribers.retain(|sub| !gone(sub));
            if watched.subscribers.is_empty() {
                emptied.push(key.clone());
            }
        }
        for key in &emptied {
            roots.map.remove(key);
        }
        emptied
    }

    /// Stops watching for every subscriber `gone` says, unwatching and flushing what is left with none.
    pub fn unsubscribe(&self, gone: impl FnMut(&Subscriber) -> bool) {
        let emptied = Self::leave(&mut lock(&self.roots), gone);
        if emptied.is_empty() {
            return;
        }
        self.rewatch();
        let watched: HashSet<PathBuf> = lock(&self.roots)
            .map
            .keys()
            .map(|key| key.root.clone())
            .collect();
        for key in emptied {
            if watched.contains(&key.root) {
                continue;
            }
            let table = lock(&self.tables).remove(&key.root);
            if let Some(table) = table {
                self.save(&mut lock(&table));
            }
        }
    }

    /// The same document under another identity: what it watched goes with it.
    pub fn rekey(&self, from: &DocKey, to: &DocKey, moving: &[String]) {
        self.unsubscribe(|(doc, source)| doc == to && moving.contains(source));
        for watched in lock(&self.roots).map.values_mut() {
            for (doc, _) in watched.subscribers.iter_mut() {
                if doc == from {
                    *doc = to.clone();
                }
            }
        }
    }

    pub fn state_of(&self, key: &RootKey) -> WatchState {
        lock(&self.roots)
            .map
            .get(key)
            .map_or(WatchState::Off, |watched| watched.state)
    }

    pub fn latest(&self, key: &RootKey) -> Option<Latest> {
        lock(&self.roots).latest.get(key).cloned()
    }

    /// Who watches `key`.
    pub fn subscribers(&self, key: &RootKey) -> Vec<Subscriber> {
        lock(&self.roots)
            .map
            .get(key)
            .map(|watched| watched.subscribers.clone())
            .unwrap_or_default()
    }

    fn key_of(&self, id: u64) -> Option<RootKey> {
        lock(&self.roots)
            .map
            .iter()
            .find(|(_, watched)| watched.id == id)
            .map(|(key, _)| key.clone())
    }

    /// Keeps what an observation of `key` found. Whether it differs from the last one, which an
    /// observation nobody made before counts as. `by_page`: the page has seen it, so the folder
    /// may be said to have changed again.
    pub fn observed(
        &self,
        key: &RootKey,
        latest: Latest,
        folders: Vec<String>,
        by_page: bool,
    ) -> bool {
        let (changed, refolder) = {
            let mut roots = lock(&self.roots);
            let changed = roots.latest.get(key) != Some(&latest);
            if roots.latest.len() >= LATEST_CAP && !roots.latest.contains_key(key) {
                let watched: HashSet<RootKey> = roots.map.keys().cloned().collect();
                roots.latest.retain(|key, _| watched.contains(key));
            }
            roots.latest.insert(key.clone(), latest);
            let mut refolder = false;
            if let Some(watched) = roots.map.get_mut(key) {
                if by_page {
                    watched.awaiting = false;
                }
                if PER_FOLDER && watched.folders != folders {
                    watched.folders = folders;
                    refolder = true;
                }
            }
            (changed, refolder)
        };
        if refolder {
            self.rewatch();
        }
        changed
    }

    /// Brings the native watches in line with who watches what.
    fn rewatch(&self) {
        let mut roots = lock(&self.roots);
        let mut engine = lock(&self.engine);
        let mut order: Vec<(&RootKey, &Watched)> = roots.map.iter().collect();
        order.sort_by_key(|entry| std::cmp::Reverse(entry.1.asked));
        let chosen: Vec<(RootKey, u64, Vec<String>)> = order
            .iter()
            .take(ROOT_BUDGET)
            .map(|(key, watched)| ((*key).clone(), watched.id, watched.folders.clone()))
            .collect();
        let Some(engine) = engine.as_mut() else {
            for watched in roots.map.values_mut() {
                watched.state = WatchState::Off;
            }
            return;
        };
        let keys: Vec<(&RootKey, &[String])> = chosen
            .iter()
            .map(|(key, _, folders)| (key, folders.as_slice()))
            .collect();
        let (paths, whole) = plan(&keys, PER_FOLDER);
        let mut want: HashMap<PathBuf, RecursiveMode> = HashMap::new();
        for (path, mode, _) in &paths {
            let mode = match want.get(path) {
                Some(RecursiveMode::Recursive) => RecursiveMode::Recursive,
                _ => *mode,
            };
            want.insert(path.clone(), mode);
        }
        let routes: Vec<Route> = chosen
            .iter()
            .map(|(key, id, _)| Route::of(*id, key))
            .collect();
        // What is no longer watched stops being heard before its watch goes; what is new is
        // heard once its watch is there. Never with the routes held: the watcher's own thread
        // takes them to judge an event, and changing a watch may wait on that thread.
        {
            let mut held = engine
                .routes
                .write()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            held.retain(|route| routes.iter().any(|r| r.id == route.id));
        }
        let failed = engine.held.apply(&mut engine.watcher, &want);
        *engine
            .routes
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = routes;
        let chosen_ids: HashMap<u64, usize> = chosen
            .iter()
            .enumerate()
            .map(|(at, (_, id, _))| (*id, at))
            .collect();
        for watched in roots.map.values_mut() {
            watched.state = match chosen_ids.get(&watched.id) {
                None => WatchState::Off,
                Some(at) => {
                    let own: Vec<&PathBuf> = paths
                        .iter()
                        .filter(|(_, _, of)| of == at)
                        .map(|(path, _, _)| path)
                        .collect();
                    // The folder itself not watched: nothing is. `.git` missing is a folder
                    // with no repository, and is no less watched.
                    if own.first().is_some_and(|dir| failed.contains(*dir)) {
                        WatchState::Off
                    } else if !whole[*at]
                        || own
                            .iter()
                            .skip(1)
                            .any(|path| failed.contains(*path) && !path.ends_with(".git"))
                    {
                        WatchState::Partial
                    } else {
                        WatchState::Watching
                    }
                }
            };
        }
    }

    /// Starts the watcher and the thread that settles what it hears. Without it nothing is
    /// watched and every state is `off`.
    pub(crate) fn start(&self, world: Box<dyn World + Send>) -> bool {
        let (tx, rx) = mpsc::sync_channel(SIGNALS);
        let routes: Arc<RwLock<Vec<Route>>> = Arc::default();
        let overflow = Arc::new(AtomicBool::new(false));
        let watcher = {
            let (routes, tx, overflow) = (routes.clone(), tx.clone(), overflow.clone());
            notify::recommended_watcher(move |event| on_event(&routes, &tx, &overflow, event))
        };
        let Ok(watcher) = watcher else {
            return false;
        };
        let Ok(thread) = std::thread::Builder::new()
            .name("sources-settle".into())
            .spawn(move || settle_loop(rx, overflow, world))
        else {
            return false;
        };
        *lock(&self.engine) = Some(Engine {
            watcher,
            routes,
            tx,
            thread: Some(thread),
            held: Held::default(),
        });
        self.rewatch();
        true
    }

    /// Stops watching, ends the thread once its look is done, and writes what it kept.
    pub fn shutdown(&self) {
        self.closing.store(true, Ordering::SeqCst);
        let engine = lock(&self.engine).take();
        if let Some(mut engine) = engine {
            let _ = engine.tx.send(Signal::Shutdown);
            let thread = engine.thread.take();
            drop(engine);
            if let Some(thread) = thread {
                let _ = thread.join();
            }
        }
        let tables: Vec<Arc<Mutex<Table>>> = lock(&self.tables).values().cloned().collect();
        for table in tables {
            self.save(&mut lock(&table));
        }
    }

    /// Tells the page what it was not there to hear.
    pub fn page_attached(&self, state: &AppState) {
        let unsent: Vec<u64> = lock(&self.roots)
            .map
            .values()
            .filter(|watched| watched.unsent)
            .map(|watched| watched.id)
            .collect();
        for id in unsent {
            self.emit(state, id);
        }
    }

    /// Says `id` may read differently: to the page, for every live handle on it, once until the
    /// page observes it.
    fn emit(&self, state: &AppState, id: u64) {
        let subscribers = {
            let roots = lock(&self.roots);
            let Some(watched) = roots.map.values().find(|watched| watched.id == id) else {
                return;
            };
            if watched.awaiting {
                return;
            }
            watched.subscribers.clone()
        };
        let (handles, others) = {
            let held = lock(&state.sources);
            let mut handles = Vec::new();
            let mut others = false;
            for (doc, source) in &subscribers {
                let mut found = false;
                for (handle, bound) in &held.live {
                    if bound.doc == *doc && bound.source == *source {
                        handles.push(handle.clone());
                        found = true;
                    }
                }
                others |= !found;
            }
            handles.sort();
            (handles, others)
        };
        let sent = state
            .events
            .emit(HostEvent::SourcesChanged { handles, others });
        if let Some(watched) = lock(&self.roots)
            .map
            .values_mut()
            .find(|watched| watched.id == id)
        {
            watched.awaiting = sent;
            watched.unsent = !sent;
        }
    }

    /// Marks every note of `key`'s subscribers whose tree is not `tree` as stale.
    fn stale_notes(&self, key: &RootKey, tree: &str) {
        let subscribers = self.subscribers(key);
        self.notes(|notes| {
            let mut changed = false;
            for (doc, source) in &subscribers {
                if let Some(note) = notes.get_mut(doc, source) {
                    if note.tree != tree && !note.stale {
                        note.stale = true;
                        changed = true;
                    }
                }
            }
            ((), changed)
        });
    }

    /// One look at a folder by stat, as the settle thread takes it. `None` when it is not watched.
    fn look(&self, id: u64) -> Option<bool> {
        let key = self.key_of(id)?;
        let table = self.table(&key.root);
        let found = {
            let mut table = lock(&table);
            let found = observe::observe(
                &key.root,
                &key.scope,
                &LIMITS,
                &mut table,
                &HashSet::new(),
                &|| !self.closing(),
            );
            self.save(&mut table);
            found
        };
        let Ok(found) = found else {
            return Some(false);
        };
        let latest = Latest {
            tree: found.tree.clone(),
            context: revision::context(&key.root),
        };
        let changed = self.observed(&key, latest, found.folders, false);
        if changed {
            self.stale_notes(&key, &found.tree);
        }
        Some(changed)
    }
}

#[cfg(test)]
impl Living {
    /// The native watches held, and whether each is recursive.
    pub(crate) fn held_for_tests(&self) -> Vec<(PathBuf, bool)> {
        let mut held: Vec<(PathBuf, bool)> = lock(&self.engine)
            .as_ref()
            .map(|engine| {
                engine
                    .held
                    .paths
                    .iter()
                    .map(|(path, mode)| (path.clone(), *mode == RecursiveMode::Recursive))
                    .collect()
            })
            .unwrap_or_default();
        held.sort();
        held
    }

    pub(crate) fn tables_for_tests(&self) -> usize {
        lock(&self.tables).len()
    }

    pub(crate) fn dir_for_tests(&self) -> &Path {
        &self.dir
    }
}

/// Something that holds the app's state for the settle thread: the app, or a test's own.
pub(crate) trait HoldsState: Send + 'static {
    fn with(&self, work: &mut dyn FnMut(&AppState));
}

impl HoldsState for tauri::AppHandle {
    fn with(&self, work: &mut dyn FnMut(&AppState)) {
        use tauri::Manager;
        if let Some(state) = self.try_state::<AppState>() {
            work(state.inner());
        }
    }
}

impl HoldsState for Arc<AppState> {
    fn with(&self, work: &mut dyn FnMut(&AppState)) {
        work(self);
    }
}

/// The app as the settle thread sees it.
pub(crate) struct Host<H>(pub H);

impl<H: HoldsState> World for Host<H> {
    fn live(&self) -> Vec<u64> {
        let mut ids = Vec::new();
        self.0.with(&mut |state| {
            ids = lock(&state.living.roots)
                .map
                .values()
                .filter(|watched| watched.state != WatchState::Off)
                .map(|watched| watched.id)
                .collect();
        });
        ids
    }

    fn busy(&self, id: u64) -> bool {
        let mut busy = false;
        self.0.with(&mut |state| {
            busy = state
                .living
                .key_of(id)
                .is_some_and(|key| revision::context(&key.root).kind == ContextKind::Busy);
        });
        busy
    }

    fn look(&self, id: u64) -> Option<bool> {
        let mut changed = None;
        self.0.with(&mut |state| changed = state.living.look(id));
        changed
    }

    fn emit(&self, id: u64) {
        self.0.with(&mut |state| state.living.emit(state, id));
    }
}

/// Starts watching connected folders for the app.
pub fn start(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Some(state) = app.try_state::<AppState>() {
        state.living.start(Box::new(Host(app.clone())));
    }
}

/// What a note says about a note the page sends: `stale` when the folder was last seen otherwise.
pub fn note_from(tree: String, pending: u32, uncertain: u32, latest: Option<&Latest>) -> Note {
    Note {
        stale: latest.is_some_and(|latest| latest.tree != tree),
        tree,
        pending,
        uncertain,
        at_ms: crate::util::now_ms(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    fn route(id: u64, root: &str, scope: &str) -> Route {
        Route::of(
            id,
            &RootKey {
                root: PathBuf::from(root),
                scope: scope.to_string(),
            },
        )
    }

    fn hear(routes: &[Route], path: &str) -> Vec<Heard> {
        let mut out = Vec::new();
        heard(routes, Path::new(path), &mut out);
        out
    }

    #[test]
    fn an_event_is_judged_by_its_names_as_a_listing_judges_them() {
        let routes = [route(1, "/w/shop", ""), route(2, "/w/shop", "orders")];
        assert_eq!(
            hear(&routes, "/w/shop/orders/src/App.java"),
            vec![Heard::Files(1), Heard::Files(2)]
        );
        assert_eq!(hear(&routes, "/w/shop/pom.xml"), vec![Heard::Files(1)]);
        assert_eq!(
            hear(&routes, "/w/shop/.github/workflows/ci.yml"),
            vec![Heard::Files(1)]
        );
        assert_eq!(hear(&routes, "/w/shop/.github"), vec![Heard::Files(1)]);
        assert_eq!(hear(&routes, "/w/shop"), vec![Heard::Files(1)]);
        // Git, for every folder of the source, scoped or not.
        assert_eq!(
            hear(&routes, "/w/shop/.git/HEAD"),
            vec![Heard::Git(1), Heard::Git(2)]
        );
        assert_eq!(
            hear(&routes, "/w/shop/.git/index.lock"),
            vec![Heard::Git(1), Heard::Git(2)]
        );
        for nothing in [
            "/w/shop/node_modules/x/index.js",
            "/w/shop/orders/node_modules/a/b/c.js",
            "/w/shop/.env",
            "/w/shop/orders/.idea/workspace.xml",
            "/w/shop/secrets/db.txt",
            "/w/shop/orders/credentials.json",
            "/w/shop/sub/.git/HEAD",
            "/w/shop/.plan.draftcanvas.dctmp-1-abcd",
            "/w/shop/a:b",
            "/w/shopper/x.java",
            "/w/other/x.java",
            "/elsewhere",
        ] {
            assert_eq!(hear(&routes, nothing), vec![], "{nothing}");
        }
    }

    #[test]
    fn ten_thousand_events_under_a_folder_a_listing_never_enters_signal_nothing() {
        let routes = [route(1, "/w/shop", "")];
        let mut out = Vec::new();
        for n in 0..10_000 {
            heard(
                &routes,
                Path::new(&format!("/w/shop/node_modules/pkg{}/lib/f{n}.js", n % 97)),
                &mut out,
            );
        }
        assert!(out.is_empty());
    }

    #[test]
    fn a_channel_that_is_full_means_look_again() {
        let routes = RwLock::new(vec![route(1, "/w/shop", "")]);
        let (tx, rx) = mpsc::sync_channel(2);
        let overflow = AtomicBool::new(false);
        for n in 0..5 {
            let event = notify::Event::new(notify::EventKind::Any)
                .add_path(PathBuf::from(format!("/w/shop/f{n}.java")));
            on_event(&routes, &tx, &overflow, Ok(event));
        }
        assert!(overflow.load(Ordering::SeqCst));
        assert_eq!(rx.try_iter().count(), 2);
        // A watcher that lost events says so, and that is an overflow too.
        let overflow = AtomicBool::new(false);
        let lost =
            notify::Event::new(notify::EventKind::Other).set_flag(notify::event::Flag::Rescan);
        on_event(&routes, &tx, &overflow, Ok(lost));
        assert!(overflow.load(Ordering::SeqCst));
    }

    /// A world that counts what it was asked, and says what a test tells it to.
    #[derive(Default)]
    struct Counting {
        looks: RefCell<usize>,
        emits: RefCell<usize>,
        busy: RefCell<bool>,
        changes: RefCell<bool>,
    }

    impl World for Counting {
        fn live(&self) -> Vec<u64> {
            vec![1]
        }
        fn busy(&self, _: u64) -> bool {
            *self.busy.borrow()
        }
        fn look(&self, _: u64) -> Option<bool> {
            *self.looks.borrow_mut() += 1;
            Some(*self.changes.borrow())
        }
        fn emit(&self, _: u64) {
            *self.emits.borrow_mut() += 1;
        }
    }

    /// Runs `settler` from `from` to `to` in steps of 10 ms, as the thread would wake.
    fn run_until(settler: &mut Settler, world: &Counting, from: Instant, to: Duration) {
        let mut at = Duration::ZERO;
        while at <= to {
            settler.run(from + at, world);
            at += Duration::from_millis(10);
        }
    }

    #[test]
    fn a_burst_and_a_checkout_are_looked_at_once_and_said_once() {
        let world = Counting::default();
        *world.changes.borrow_mut() = true;
        let mut settler = Settler::default();
        let start = Instant::now();
        for n in 0..500 {
            settler.hear(1, false, start + Duration::from_millis(n));
        }
        settler.hear(1, true, start + Duration::from_millis(500));
        // Quiet for less than `GIT_QUIET` after HEAD moved: nothing yet.
        run_until(&mut settler, &world, start, Duration::from_millis(1500));
        assert_eq!(*world.looks.borrow(), 0);
        run_until(&mut settler, &world, start, Duration::from_millis(5000));
        assert_eq!((*world.looks.borrow(), *world.emits.borrow()), (1, 1));
        assert_eq!(settler.next(), None, "nothing waits, so no timer runs");
    }

    #[test]
    fn a_busy_repository_is_waited_on_and_a_stale_lock_only_so_long() {
        let world = Counting::default();
        *world.changes.borrow_mut() = true;
        *world.busy.borrow_mut() = true;
        let mut settler = Settler::default();
        let start = Instant::now();
        settler.hear(1, true, start);
        run_until(
            &mut settler,
            &world,
            start,
            SETTLE_MAX - Duration::from_millis(100),
        );
        assert_eq!(*world.looks.borrow(), 0, "busy: deferred");
        run_until(&mut settler, &world, start, SETTLE_MAX + GIT_QUIET);
        assert_eq!(
            *world.looks.borrow(),
            1,
            "a lock left behind waits no longer than SETTLE_MAX"
        );

        // Busy, then done: looked at once it is no longer busy.
        let world = Counting::default();
        *world.busy.borrow_mut() = true;
        let mut settler = Settler::default();
        settler.hear(1, true, start);
        run_until(&mut settler, &world, start, Duration::from_secs(3));
        assert_eq!(*world.looks.borrow(), 0);
        *world.busy.borrow_mut() = false;
        settler.run(start + Duration::from_secs(5), &world);
        assert_eq!(*world.looks.borrow(), 1);
    }

    #[test]
    fn looking_and_finding_nothing_backs_off_and_a_change_resets_it() {
        let world = Counting::default();
        let mut settler = Settler::default();
        let start = Instant::now();
        let mut now = start;
        let mut gaps = Vec::new();
        let mut last: Option<Instant> = None;
        // A change every 100 ms, for two minutes: a build writing into a folder nobody reads.
        while now < start + Duration::from_secs(120) {
            settler.hear(1, false, now);
            let before = *world.looks.borrow();
            settler.run(now, &world);
            if *world.looks.borrow() > before {
                if let Some(last) = last {
                    gaps.push((now - last).as_millis() / 100 * 100);
                }
                last = Some(now);
            }
            now += Duration::from_millis(100);
        }
        // A stream that never goes quiet is looked at every `SETTLE_MAX` until the gap, doubling
        // each time nothing is found, is longer; then once a `MAX_EMIT_GAP`.
        assert_eq!(gaps, vec![10_100, 10_100, 16_000, 30_000, 30_000]);
        assert_eq!(*world.emits.borrow(), 0);
        // Finding something resets the gap to the shortest.
        let world = Counting::default();
        let mut settler = Settler::default();
        settler.hear(1, false, start);
        run_until(&mut settler, &world, start, Duration::from_secs(1));
        settler.hear(1, false, start + Duration::from_secs(1));
        run_until(&mut settler, &world, start, Duration::from_secs(10));
        let roots = &settler.roots[&1];
        assert_eq!(roots.gap, MIN_EMIT_GAP * 4, "two looks found nothing");
        *world.changes.borrow_mut() = true;
        settler.hear(1, false, start + Duration::from_secs(10));
        run_until(&mut settler, &world, start, Duration::from_secs(20));
        assert_eq!(settler.roots[&1].gap, MIN_EMIT_GAP);
        assert_eq!(*world.emits.borrow(), 1);
    }

    #[test]
    fn the_gap_doubles_up_to_its_most() {
        let mut settle = Settle::default();
        let start = Instant::now();
        let mut gaps = Vec::new();
        for n in 0..8 {
            settle.looked(start + Duration::from_secs(n), false);
            gaps.push(settle.gap.as_secs());
        }
        assert_eq!(gaps, vec![4, 8, 16, 30, 30, 30, 30, 30]);
        settle.looked(start, true);
        assert_eq!(settle.gap, MIN_EMIT_GAP);
        // And the next look waits for the gap, however quiet the folder is.
        settle.hear(start, false);
        assert_eq!(settle.due(), Some(start + MIN_EMIT_GAP));
    }

    #[test]
    fn watches_are_one_tree_or_one_a_folder_under_a_budget() {
        let a = RootKey {
            root: PathBuf::from("/w/a"),
            scope: String::new(),
        };
        let b = RootKey {
            root: PathBuf::from("/w/b"),
            scope: "svc".into(),
        };
        let none: Vec<String> = Vec::new();
        let (paths, whole) = plan(&[(&a, &none), (&b, &none)], false);
        // Compared as paths: Windows joins with its own separator.
        let shown: Vec<(PathBuf, bool)> = paths
            .iter()
            .map(|(p, m, _)| (p.clone(), *m == RecursiveMode::Recursive))
            .collect();
        assert_eq!(
            shown,
            vec![
                (PathBuf::from("/w/a"), true),
                (Path::new("/w/b").join("svc"), true),
                (Path::new("/w/b").join(".git"), false)
            ]
        );
        assert_eq!(whole, vec![true, true]);
        // One a folder: the folders the last observation walked, until the budget is spent.
        let many: Vec<String> = (0..DIR_BUDGET).map(|n| format!("d{n}")).collect();
        let few = vec!["".to_string(), "x".to_string()];
        let (paths, whole) = plan(&[(&a, &few), (&b, &many)], true);
        assert_eq!(paths.len(), DIR_BUDGET);
        assert!(paths
            .iter()
            .all(|(_, m, _)| *m == RecursiveMode::NonRecursive));
        assert_eq!(whole, vec![true, false]);
        assert_eq!(paths.iter().filter(|(_, _, of)| *of == 0).count(), 3);
    }

    /// A watcher that keeps what it is given, as notify's do, and can be told its next batch stops
    /// it after `stop_after` operations (`origin: None`, as the macOS stream that does not restart).
    #[derive(Default)]
    struct Fake {
        paths: HashSet<PathBuf>,
        stop_after: Option<usize>,
    }

    impl Watcher for Fake {
        fn new<F: notify::EventHandler>(_: F, _: notify::Config) -> notify::Result<Self> {
            Ok(Fake::default())
        }
        fn watch(&mut self, path: &Path, _: RecursiveMode) -> notify::Result<()> {
            self.paths.insert(path.to_path_buf());
            Ok(())
        }
        fn unwatch(&mut self, path: &Path) -> notify::Result<()> {
            if self.paths.remove(path) {
                Ok(())
            } else {
                Err(notify::Error::watch_not_found())
            }
        }
        fn update_paths(&mut self, ops: Vec<PathOp>) -> Result<(), notify::UpdatePathsError> {
            let stop = self.stop_after.take().unwrap_or(usize::MAX);
            let mut ops = ops.into_iter();
            for op in ops.by_ref().take(stop) {
                let result = match &op {
                    PathOp::Watch(path, _) => self.watch(path, RecursiveMode::Recursive),
                    PathOp::Unwatch(path) => self.unwatch(path),
                    _ => Ok(()),
                };
                if let Err(error) = result {
                    return Err(notify::UpdatePathsError::new(
                        error,
                        Some(op),
                        ops.collect(),
                    ));
                }
            }
            if stop == usize::MAX {
                return Ok(());
            }
            Err(notify::UpdatePathsError::new(
                notify::Error::generic("stream did not start"),
                None,
                ops.collect(),
            ))
        }
        fn kind() -> notify::WatcherKind {
            notify::WatcherKind::NullWatcher
        }
    }

    fn wanted(paths: &[&str]) -> HashMap<PathBuf, RecursiveMode> {
        paths
            .iter()
            .map(|path| (PathBuf::from(path), RecursiveMode::Recursive))
            .collect()
    }

    fn holds(watcher: &Fake) -> Vec<PathBuf> {
        let mut paths: Vec<PathBuf> = watcher.paths.iter().cloned().collect();
        paths.sort();
        paths
    }

    #[test]
    fn a_watch_given_to_a_watcher_that_stopped_is_still_let_go_of_once_it_runs() {
        let (mut watcher, mut held) = (Fake::default(), Held::default());
        assert!(held.apply(&mut watcher, &wanted(&["/a", "/b"])).is_empty());
        // `/c` is watched in the batch that then stops the watcher (every operation applied, the
        // stream not restarted): nothing is heard.
        watcher.stop_after = Some(usize::MAX - 1);
        let failed = held.apply(&mut watcher, &wanted(&["/a", "/c"]));
        assert_eq!(failed.len(), 2);
        assert_eq!(
            holds(&watcher),
            vec![PathBuf::from("/a"), PathBuf::from("/c")]
        );
        // Its connection goes before the watcher runs again. It used to be forgotten on the stop,
        // so it was never unwatched.
        assert!(held.apply(&mut watcher, &wanted(&["/a"])).is_empty());
        assert_eq!(holds(&watcher), vec![PathBuf::from("/a")]);
        assert!(!held.stopped);
    }

    #[test]
    fn an_unwatch_a_stopped_watcher_never_applied_is_asked_for_again() {
        let (mut watcher, mut held) = (Fake::default(), Held::default());
        held.apply(&mut watcher, &wanted(&["/a", "/b"]));
        watcher.stop_after = Some(0);
        held.apply(&mut watcher, &wanted(&["/a"]));
        assert_eq!(
            holds(&watcher),
            vec![PathBuf::from("/a"), PathBuf::from("/b")]
        );
        // Running again, `/a` is asked for again (it is what starts the watcher) and `/b` goes.
        assert!(held.apply(&mut watcher, &wanted(&["/a"])).is_empty());
        assert_eq!(holds(&watcher), vec![PathBuf::from("/a")]);
    }

    type Sent = Arc<Mutex<Vec<serde_json::Value>>>;

    fn listening(state: &AppState) -> Sent {
        use tauri::ipc::{Channel, InvokeResponseBody};
        let sent: Sent = Arc::default();
        let sink = sent.clone();
        state.attach_page(Channel::<HostEvent>::new(move |body| {
            let InvokeResponseBody::Json(text) = body else {
                panic!("events are JSON");
            };
            lock(&sink).push(serde_json::from_str(&text).unwrap());
            Ok(())
        }));
        sent
    }

    fn folder() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::Builder::new()
            .prefix("source-")
            .tempdir()
            .unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        std::fs::write(root.join("App.java"), "class App {}").unwrap();
        (dir, root)
    }

    fn id_of(living: &Living, key: &RootKey) -> u64 {
        lock(&living.roots).map[key].id
    }

    #[test]
    fn a_change_is_said_once_until_the_page_observes_and_kept_for_a_page_that_was_not_there() {
        let (_dir, state) = crate::commands::testing::test_state();
        let (_source, root) = folder();
        let key = RootKey {
            root: root.clone(),
            scope: String::new(),
        };
        let doc = DocKey::Draft("q_00000000-0000-4000-8000-000000000001".into());
        let handle = lock(&state.sources).handle_for(&doc, "src_a");
        state
            .living
            .subscribe(key.clone(), (doc.clone(), "src_a".into()));
        let id = id_of(&state.living, &key);
        state.living.notes(|notes| {
            notes.put(&doc, "src_a", note_from("0".repeat(32), 1, 0, None));
            ((), true)
        });
        // Nothing observed before: a change. No page to hear it: kept.
        assert_eq!(state.living.look(id), Some(true));
        state.living.emit(&state, id);
        assert!(lock(&state.living.roots).map[&key].unsent);
        assert!(state
            .living
            .notes(|notes| (notes.get(&doc, "src_a").unwrap().stale, false)));
        let sent = listening(&state);
        state.living.page_attached(&state);
        assert_eq!(
            *lock(&sent),
            vec![
                serde_json::json!({"type": "sources-changed", "handles": [handle], "others": false})
            ]
        );
        // Nothing moved: nothing to say.
        assert_eq!(state.living.look(id), Some(false));
        // Moved again before the page looked: not said again.
        std::fs::write(root.join("App.java"), "class App { int x; }").unwrap();
        assert_eq!(state.living.look(id), Some(true));
        state.living.emit(&state, id);
        assert_eq!(lock(&sent).len(), 1);
        // Once the page has observed, the next change is said.
        let latest = state.living.latest(&key).unwrap();
        state.living.observed(&key, latest, Vec::new(), true);
        std::fs::write(root.join("Order.java"), "class Order {}").unwrap();
        assert_eq!(state.living.look(id), Some(true));
        state.living.emit(&state, id);
        assert_eq!(lock(&sent).len(), 2);
        // A source with no live handle on the folder is said as `others`.
        state
            .living
            .observed(&key, state.living.latest(&key).unwrap(), Vec::new(), true);
        lock(&state.sources).revoke(&doc, "src_a");
        state.living.emit(&state, id);
        assert_eq!(
            lock(&sent)[2],
            serde_json::json!({"type": "sources-changed", "handles": [], "others": true})
        );
        // A folder nobody watches is not looked at.
        state.living.unsubscribe(|_| true);
        assert_eq!(state.living.look(id), None);
    }

    /// The tokens a page would be told, `len` times, for an end-to-end wait.
    fn wait_for(sent: &Sent, count: usize, most: Duration) -> Option<Duration> {
        let start = Instant::now();
        while start.elapsed() < most {
            if lock(sent).len() >= count {
                return Some(start.elapsed());
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        None
    }

    /// End to end with the platform's own watcher: one file written, said once, and how long that
    /// took; then a checkout (500 files rewritten and `HEAD` moved), and how many times it is said.
    /// Timing, so run by hand: `cargo test --release -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn timing_a_write_and_a_checkout_through_the_real_watcher() {
        let (_dir, state) = crate::commands::testing::test_state();
        let state = Arc::new(state);
        assert!(state.living.start(Box::new(Host(state.clone()))));
        let (_source, root) = folder();
        std::fs::create_dir_all(root.join(".git/refs/heads")).unwrap();
        std::fs::write(root.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        for n in 0..500 {
            let dir = root.join(format!("src/p{}", n % 20));
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join(format!("C{n}.java")), format!("class C{n} {{}}")).unwrap();
        }
        let key = RootKey {
            root: root.clone(),
            scope: String::new(),
        };
        let doc = DocKey::Draft("q_00000000-0000-4000-8000-000000000001".into());
        lock(&state.sources).handle_for(&doc, "src_a");
        assert_eq!(
            state.living.subscribe(key.clone(), (doc, "src_a".into())),
            WatchState::Watching
        );
        // The page's first observation, as `source_observe` makes it.
        let page_observes = || {
            let table = state.living.table(&root);
            let found = {
                let mut table = lock(&table);
                observe::observe(&root, "", &LIMITS, &mut table, &HashSet::new(), &|| true).unwrap()
            };
            let latest = Latest {
                tree: found.tree,
                context: revision::context(&root),
            };
            state.living.observed(&key, latest, found.folders, true);
        };
        page_observes();
        let sent = listening(&state);
        // Events from the writes above may still arrive; let them settle and be said.
        std::thread::sleep(Duration::from_secs(4));
        lock(&sent).clear();
        page_observes();
        std::thread::sleep(MIN_EMIT_GAP);

        let started = Instant::now();
        std::fs::write(root.join("App.java"), "class App { int changed; }").unwrap();
        let took = wait_for(&sent, 1, Duration::from_secs(20));
        println!("one-file write to emit: {took:?} (QUIET is {QUIET:?})");
        assert!(took.is_some());
        std::thread::sleep(Duration::from_secs(3));
        println!(
            "emits after the one-file write, 3 s later: {} ({:?} since the write)",
            lock(&sent).len(),
            started.elapsed()
        );
        lock(&sent).clear();
        page_observes();
        std::thread::sleep(MIN_EMIT_GAP);

        // A checkout: every file of a package rewritten, then `HEAD` moved.
        let started = Instant::now();
        for n in 0..500 {
            let dir = root.join(format!("src/p{}", n % 20));
            std::fs::write(
                dir.join(format!("C{n}.java")),
                format!("class C{n} {{ int b; }}"),
            )
            .unwrap();
        }
        std::fs::write(root.join(".git/HEAD"), "ref: refs/heads/feature\n").unwrap();
        let took = wait_for(&sent, 1, Duration::from_secs(20));
        // Whatever comes after the first, while the page keeps observing what it is told.
        let until = Instant::now() + Duration::from_secs(8);
        let mut told = lock(&sent).len();
        while Instant::now() < until {
            let now = lock(&sent).len();
            if now > told {
                told = now;
                page_observes();
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        println!(
            "checkout (500 files + HEAD): first emit after {took:?}, emits in {:?}: {}",
            started.elapsed(),
            lock(&sent).len()
        );
        state.living.shutdown();
    }
}
