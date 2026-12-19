//! The Recent list: `recents.json` in the app's config folder. Rust owns the file; the page only ever
//! sees entries as handles minted from these paths.

use crate::docio::write_private;
use crate::errors::{AppError, Subject, Verb};
use crate::util::lock;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const CAP: usize = 15;
const VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RecentKind {
    File,
    Project,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentEntry {
    pub kind: RecentKind,
    /// Canonical, absolute. It is never shown as-is; the page gets a handle and a display path.
    pub path: String,
    pub name: String,
    pub last_opened_ms: u64,
}

#[derive(Serialize, Deserialize)]
struct RecentsFile {
    v: u32,
    items: Vec<RecentEntry>,
}

pub struct Listing {
    pub items: Vec<RecentEntry>,
    /// Entries for files that no longer exist were dropped; whoever mirrors the list (the tray) must refresh.
    pub pruned: bool,
}

/// Each method reads, changes and rewrites the file under one lock, so two commands can't interleave
/// and lose an update.
pub struct Recents {
    file: PathBuf,
    guard: Mutex<()>,
}

impl Recents {
    pub fn new(config_dir: &Path) -> Self {
        Self {
            file: config_dir.join("recents.json"),
            guard: Mutex::new(()),
        }
    }

    /// Newest first. Entries whose file (or folder) has gone are removed for good and the file is
    /// rewritten only when something was. An entry on a drive or share that can't be reached right now
    /// is kept (see `gone`).
    pub fn list(&self) -> Result<Listing, AppError> {
        self.list_judging(gone)
    }

    /// `list`, asking `judge` whether an entry is gone. Asked with the lock not held: it looks at the
    /// disk, and a share that has dropped can take many seconds to answer, while every open and every
    /// save of a file adds to this list under the same lock and was made to wait for it.
    fn list_judging(&self, judge: impl Fn(&RecentEntry) -> bool) -> Result<Listing, AppError> {
        // Unreadable right now (a share that dropped): show nothing this time and touch nothing, so the
        // list is still there when the file can be read again.
        let Ok(items) = self.read_listed() else {
            return Ok(Listing {
                items: Vec::new(),
                pruned: false,
            });
        };
        let missing: Vec<(String, u64)> = items
            .iter()
            .filter(|entry| judge(entry))
            .map(|entry| (entry.path.clone(), entry.last_opened_ms))
            .collect();
        if missing.is_empty() {
            return Ok(Listing {
                items,
                pruned: false,
            });
        }
        // Taken out only if it is still the entry that was judged: one opened again meanwhile has a new
        // time, and is back at the front of a list that was not the one that was looked at.
        let _held = lock(&self.guard);
        let Ok(mut now) = self.load() else {
            let items = items
                .into_iter()
                .filter(|entry| !missing.contains(&(entry.path.clone(), entry.last_opened_ms)))
                .collect();
            return Ok(Listing {
                items,
                pruned: false,
            });
        };
        let before = now.len();
        now.retain(|entry| !missing.contains(&(entry.path.clone(), entry.last_opened_ms)));
        let pruned = now.len() != before;
        if pruned {
            self.store(&now)?;
        }
        Ok(Listing { items: now, pruned })
    }

    fn read_listed(&self) -> Result<Vec<RecentEntry>, AppError> {
        let _held = lock(&self.guard);
        self.load()
    }

    /// Moves the entry to the front (adding it if new), keeping at most 15 files and projects together.
    pub fn add(
        &self,
        kind: RecentKind,
        path: &Path,
        name: &str,
        now_ms: u64,
    ) -> Result<(), AppError> {
        let Some(path) = path.to_str() else {
            // A path that isn't Unicode can't be stored in JSON; it just doesn't appear in Recent.
            return Ok(());
        };
        let _held = lock(&self.guard);
        let mut items = self.load()?;
        items.retain(|e| !crate::paths::same_place(&e.path, Path::new(path)));
        items.insert(
            0,
            RecentEntry {
                kind,
                path: path.to_string(),
                name: name.to_string(),
                last_opened_ms: now_ms,
            },
        );
        items.truncate(CAP);
        self.store(&items)
    }

    /// A file's Recent entry, if it has one, keeps its place in the list but takes the renamed path and
    /// name — rewriting it in place rather than removing and re-adding, which would send it to the back.
    pub fn rename(&self, old_path: &Path, new_path: &Path, new_name: &str) -> Result<(), AppError> {
        let Some(new_path) = new_path.to_str() else {
            return Ok(());
        };
        let _held = lock(&self.guard);
        let mut items = self.load()?;
        let mut renamed = None;
        for (at, entry) in items.iter_mut().enumerate() {
            if crate::paths::same_place(&entry.path, old_path) {
                entry.path = new_path.to_string();
                entry.name = new_name.to_string();
                renamed.get_or_insert(at);
            }
        }
        if let Some(kept) = renamed {
            // An entry already at the new path (the file was opened by that name before) is the same
            // file: the list shows it once, at the place the renamed one holds.
            let mut at = 0;
            items.retain(|entry| {
                at += 1;
                at - 1 == kept || !crate::paths::same_place(&entry.path, Path::new(new_path))
            });
            self.store(&items)?;
        }
        Ok(())
    }

    pub fn remove(&self, path: &Path) -> Result<(), AppError> {
        let _held = lock(&self.guard);
        let mut items = self.load()?;
        let before = items.len();
        items.retain(|e| !crate::paths::same_place(&e.path, path));
        if items.len() != before {
            self.store(&items)?;
        }
        Ok(())
    }

    pub fn clear(&self) -> Result<(), AppError> {
        let _held = lock(&self.guard);
        self.store(&[])
    }

    /// A missing file is an empty list. One that can't be understood is set aside as `recents.json.bad`
    /// (so nothing is lost) and replaced by an empty list, rather than failing every command that
    /// touches Recent. One that can't be *read* (a share that dropped, a sharing violation) is an error,
    /// not an empty list: the next write would otherwise replace the real list with it.
    fn load(&self) -> Result<Vec<RecentEntry>, AppError> {
        let bytes = match fs::read(&self.file) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(AppError::from_io(&e, Verb::Open, Subject::Preferences)),
        };
        Ok(match serde_json::from_slice::<RecentsFile>(&bytes) {
            Ok(file) if file.v == VERSION => {
                let mut items = file.items;
                items.sort_by_key(|e| std::cmp::Reverse(e.last_opened_ms));
                items.truncate(CAP);
                items
            }
            _ => self.set_aside(),
        })
    }

    fn set_aside(&self) -> Vec<RecentEntry> {
        let mut bad = self.file.clone().into_os_string();
        bad.push(".bad");
        let _ = fs::rename(&self.file, bad);
        Vec::new()
    }

    fn store(&self, items: &[RecentEntry]) -> Result<(), AppError> {
        if let Some(dir) = self.file.parent() {
            fs::create_dir_all(dir)
                .map_err(|e| AppError::from_io(&e, Verb::Save, Subject::Preferences))?;
        }
        let json = serde_json::to_vec_pretty(&RecentsFile {
            v: VERSION,
            items: items.to_vec(),
        })
        .map_err(|_| AppError::internal())?;
        write_private(&self.file, &json, Subject::Preferences)
    }
}

/// Whether an entry's file (or folder) is gone for good: it isn't there, or isn't the right kind,
/// while the folder it was in is. A USB drive or network share that is offline right now hides the
/// folder too, and says nothing about the file: such an entry is kept, as the project list keeps the
/// same folder. Removing it lost it for good though the drive came back.
fn gone(entry: &RecentEntry) -> bool {
    let path = Path::new(&entry.path);
    match fs::metadata(path) {
        Ok(meta) => match entry.kind {
            RecentKind::File => !meta.is_file(),
            RecentKind::Project => !meta.is_dir(),
        },
        Err(_) => path.parent().is_some_and(|folder| folder.is_dir()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::{tempdir, TempDir};

    struct Fixture {
        _dir: TempDir,
        root: PathBuf,
        recents: Recents,
    }

    fn fixture() -> Fixture {
        let dir = tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        let recents = Recents::new(&root.join("config"));
        Fixture {
            _dir: dir,
            root,
            recents,
        }
    }

    fn file(f: &Fixture, name: &str) -> PathBuf {
        let path = f.root.join(name);
        fs::write(&path, "{}").unwrap();
        path
    }

    fn paths(f: &Fixture) -> Vec<String> {
        f.recents
            .list()
            .unwrap()
            .items
            .into_iter()
            .map(|e| e.name)
            .collect()
    }

    #[test]
    fn a_list_that_cannot_be_read_is_left_alone_and_never_saved_over() {
        let fx = fixture();
        std::fs::create_dir_all(fx.root.join("config").join("recents.json")).unwrap();
        let listing = fx.recents.list().unwrap();
        assert!(listing.items.is_empty() && !listing.pruned);
        assert!(fx
            .recents
            .add(RecentKind::File, &fx.root.join("a.draftcanvas"), "a", 1)
            .is_err());
        assert!(fx.root.join("config").join("recents.json").is_dir());
        assert!(!fx.root.join("config").join("recents.json.bad").exists());
    }

    #[test]
    fn looking_at_the_disk_never_holds_the_lock_that_every_open_and_save_waits_on() {
        use std::sync::{mpsc, Arc};
        let dir = tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        let recents = Arc::new(Recents::new(&root.join("config")));
        let (a, b) = (root.join("a.draftcanvas"), root.join("b.draftcanvas"));
        fs::write(&a, "{}").unwrap();
        fs::write(&b, "{}").unwrap();
        recents.add(RecentKind::File, &a, "a", 1).unwrap();
        let (done, answered) = mpsc::channel();
        let listing = recents.clone();
        std::thread::spawn(move || {
            // A share that takes seconds to answer is a call that takes seconds here: an open of
            // another file in that time must not be waiting behind it.
            let result = listing.list_judging(|entry| {
                if entry.name == "a" {
                    listing.add(RecentKind::File, &b, "b", 2).unwrap();
                }
                false
            });
            done.send(result.map(|l| l.items.len())).unwrap();
        });
        let listed = answered
            .recv_timeout(std::time::Duration::from_secs(10))
            .expect("the list was held while the disk was looked at")
            .unwrap();
        assert_eq!(listed, 1, "what was listed is the list that was looked at");
        assert_eq!(recents.list().unwrap().items.len(), 2);
    }

    #[test]
    fn an_entry_opened_again_while_it_was_judged_gone_is_kept() {
        let fx = fixture();
        let a = file(&fx, "a.draftcanvas");
        fx.recents.add(RecentKind::File, &a, "a", 1).unwrap();
        let listing = fx
            .recents
            .list_judging(|entry| {
                // Opened again, at a later time, while its place was being looked at.
                fx.recents.add(RecentKind::File, &a, "a", 9).unwrap();
                entry.name == "a"
            })
            .unwrap();
        assert!(!listing.pruned);
        assert_eq!(listing.items.len(), 1);
        assert_eq!(listing.items[0].last_opened_ms, 9);
        assert_eq!(paths(&fx), ["a"]);
    }

    #[test]
    fn renaming_onto_a_path_already_listed_shows_the_file_once() {
        let fx = fixture();
        let (a, c) = (file(&fx, "a.draftcanvas"), file(&fx, "c.draftcanvas"));
        fx.recents.add(RecentKind::File, &a, "a", 1).unwrap();
        fx.recents.add(RecentKind::File, &c, "c", 2).unwrap();
        fx.recents.rename(&a, &c, "c").unwrap();
        assert_eq!(paths(&fx), ["c"]);
    }

    #[test]
    fn starts_empty_without_creating_anything() {
        let f = fixture();
        let listing = f.recents.list().unwrap();
        assert!(listing.items.is_empty() && !listing.pruned);
        assert!(!f.root.join("config").exists());
    }

    #[test]
    fn newest_first_and_a_reopened_file_moves_to_the_top_without_duplicating() {
        let f = fixture();
        let (a, b) = (file(&f, "a.draftcanvas"), file(&f, "b.draftcanvas"));
        f.recents.add(RecentKind::File, &a, "a", 1).unwrap();
        f.recents.add(RecentKind::File, &b, "b", 2).unwrap();
        assert_eq!(paths(&f), ["b", "a"]);
        f.recents.add(RecentKind::File, &a, "a", 3).unwrap();
        assert_eq!(paths(&f), ["a", "b"]);
        assert_eq!(f.recents.list().unwrap().items[0].last_opened_ms, 3);
    }

    #[test]
    fn keeps_fifteen_files_and_projects_together() {
        let f = fixture();
        for i in 0..20u64 {
            let path = file(&f, &format!("f{i}.draftcanvas"));
            f.recents
                .add(RecentKind::File, &path, &format!("f{i}"), i)
                .unwrap();
        }
        let folder = f.root.join("proj");
        fs::create_dir(&folder).unwrap();
        f.recents
            .add(RecentKind::Project, &folder, "proj", 100)
            .unwrap();
        let items = f.recents.list().unwrap().items;
        assert_eq!(items.len(), 15);
        assert_eq!(items[0].kind, RecentKind::Project);
        assert_eq!(items[1].name, "f19");
        assert_eq!(items[14].name, "f6");
    }

    #[test]
    fn an_entry_whose_drive_or_share_is_offline_is_kept() {
        let f = fixture();
        // The folder it was in can't be seen at all, as with an unplugged drive or a dropped share.
        let away = f.root.join("unplugged/plan.draftcanvas");
        fs::create_dir(f.root.join("unplugged")).unwrap();
        fs::write(&away, "{}").unwrap();
        f.recents.add(RecentKind::File, &away, "plan", 1).unwrap();
        fs::remove_dir_all(f.root.join("unplugged")).unwrap();
        let listing = f.recents.list().unwrap();
        assert!(!listing.pruned);
        assert_eq!(listing.items.len(), 1);
    }

    #[test]
    fn entries_for_missing_files_and_wrong_kinds_are_pruned_and_the_file_rewritten() {
        let f = fixture();
        let keep = file(&f, "keep.draftcanvas");
        let gone = file(&f, "gone.draftcanvas");
        let folder = f.root.join("folder");
        let other = f.root.join("other");
        fs::create_dir(&folder).unwrap();
        fs::create_dir(&other).unwrap();
        f.recents.add(RecentKind::File, &keep, "keep", 1).unwrap();
        f.recents.add(RecentKind::File, &gone, "gone", 2).unwrap();
        f.recents
            .add(RecentKind::Project, &folder, "folder", 3)
            .unwrap();
        f.recents
            .add(RecentKind::File, &other, "folder-as-file", 4)
            .unwrap();
        fs::remove_file(&gone).unwrap();

        let listing = f.recents.list().unwrap();
        assert!(listing.pruned);
        assert_eq!(
            listing
                .items
                .iter()
                .map(|e| e.name.as_str())
                .collect::<Vec<_>>(),
            ["folder", "keep"]
        );
        let on_disk: RecentsFile =
            serde_json::from_slice(&fs::read(f.root.join("config/recents.json")).unwrap()).unwrap();
        assert_eq!(on_disk.items.len(), 2);
        assert!(!f.recents.list().unwrap().pruned);
    }

    #[test]
    fn a_corrupt_file_is_set_aside_and_replaced_by_an_empty_list() {
        let f = fixture();
        fs::create_dir_all(f.root.join("config")).unwrap();
        fs::write(f.root.join("config/recents.json"), "{ not json").unwrap();
        assert!(f.recents.list().unwrap().items.is_empty());
        assert_eq!(
            fs::read_to_string(f.root.join("config/recents.json.bad")).unwrap(),
            "{ not json"
        );
        assert!(!f.root.join("config/recents.json").exists());

        let a = file(&f, "a.draftcanvas");
        f.recents.add(RecentKind::File, &a, "a", 1).unwrap();
        assert_eq!(paths(&f), ["a"]);
    }

    #[test]
    fn an_unknown_version_or_shape_is_treated_as_corrupt() {
        let f = fixture();
        fs::create_dir_all(f.root.join("config")).unwrap();
        fs::write(f.root.join("config/recents.json"), r#"{"v":2,"items":[]}"#).unwrap();
        assert!(f.recents.list().unwrap().items.is_empty());
        assert!(f.root.join("config/recents.json.bad").exists());
        fs::write(
            f.root.join("config/recents.json"),
            r#"{"v":1,"items":[{"kind":"file"}]}"#,
        )
        .unwrap();
        assert!(f.recents.list().unwrap().items.is_empty());
    }

    #[test]
    fn rename_rewrites_a_matching_entry_in_place_without_losing_its_position() {
        let f = fixture();
        let (a, b) = (file(&f, "a.draftcanvas"), file(&f, "b.draftcanvas"));
        f.recents.add(RecentKind::File, &a, "a", 1).unwrap();
        f.recents.add(RecentKind::File, &b, "b", 2).unwrap();
        assert_eq!(paths(&f), ["b", "a"]);
        let renamed = f.root.join("renamed.draftcanvas");
        fs::rename(&a, &renamed).unwrap();
        f.recents.rename(&a, &renamed, "renamed").unwrap();
        // Still in the same (second) slot, not moved to the front.
        assert_eq!(paths(&f), ["b", "renamed"]);
        assert_eq!(
            f.recents.list().unwrap().items[1].path,
            renamed.to_str().unwrap()
        );
        // Renaming a path with no matching entry is a harmless no-op.
        f.recents
            .rename(&f.root.join("nope"), &f.root.join("also-nope"), "x")
            .unwrap();
        assert_eq!(paths(&f), ["b", "renamed"]);
    }

    #[test]
    fn remove_and_clear() {
        let f = fixture();
        let (a, b) = (file(&f, "a.draftcanvas"), file(&f, "b.draftcanvas"));
        f.recents.add(RecentKind::File, &a, "a", 1).unwrap();
        f.recents.add(RecentKind::File, &b, "b", 2).unwrap();
        f.recents.remove(&b).unwrap();
        assert_eq!(paths(&f), ["a"]);
        f.recents.remove(&b).unwrap();
        f.recents.clear().unwrap();
        assert!(paths(&f).is_empty());
    }

    #[test]
    fn the_file_format_is_the_documented_one() {
        let f = fixture();
        let a = file(&f, "a.draftcanvas");
        f.recents.add(RecentKind::File, &a, "a", 42).unwrap();
        let json: serde_json::Value =
            serde_json::from_slice(&fs::read(f.root.join("config/recents.json")).unwrap()).unwrap();
        assert_eq!(json["v"], 1);
        assert_eq!(json["items"][0]["kind"], "file");
        assert_eq!(json["items"][0]["lastOpenedMs"], 42);
        assert_eq!(json["items"][0]["path"], a.to_str().unwrap());
    }
}
