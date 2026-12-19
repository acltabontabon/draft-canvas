//! The library on real folders: identities across scans, reads and moves, partial walks, the
//! store's lock and its refusals, and the derived cache's generations.

use super::store::Meta;
use super::*;
use crate::errors::ErrorKind;
use crate::recovery::{Recovery, StoredOrigin};
use serde_json::json;
use std::fs;
use std::sync::Arc;
use tempfile::{tempdir, TempDir};

struct Fx {
    _dir: TempDir,
    base: PathBuf,
    data: PathBuf,
    root: PathBuf,
    lib: Library,
    recovery: Recovery,
    linked: Vec<Linked>,
}

fn fx() -> Fx {
    let dir = tempdir().unwrap();
    let base = dunce::canonicalize(dir.path()).unwrap();
    let root = base.join("project");
    fs::create_dir(&root).unwrap();
    let data = base.join("data");
    Fx {
        lib: Library::new(&data),
        recovery: Recovery::new(&data),
        linked: vec![linked(&root, "h_project")],
        data,
        root,
        base,
        _dir: dir,
    }
}

fn linked(root: &Path, handle: &str) -> Linked {
    Linked {
        path: root.to_str().unwrap().to_string(),
        handle: handle.to_string(),
        name: crate::paths::file_name(root),
    }
}

fn doc(id: &str, body: &str) -> String {
    json!({"format": "draft-canvas", "metadata": {"id": id, "title": "t"}, "body": body})
        .to_string()
}

impl Fx {
    fn project(&self) -> Root {
        Root::Project(self.linked[0].clone())
    }

    fn path(&self, rel: &str) -> PathBuf {
        PathBuf::from(join_rel(self.root.to_str().unwrap(), rel))
    }

    fn write(&self, rel: &str, text: &str) -> PathBuf {
        let path = self.path(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, text).unwrap();
        path
    }

    /// Rewrites a file where it is, so it stays the same file (inode) with other bytes.
    fn edit_in_place(&self, rel: &str, text: &str) {
        use std::io::Write;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .truncate(true)
            .open(self.path(rel))
            .unwrap();
        file.write_all(text.as_bytes()).unwrap();
    }

    fn scan(&self) -> ScanDelta {
        self.scan_with(&Limits::library())
    }

    fn scan_with(&self, limits: &Limits) -> ScanDelta {
        self.lib
            .scan(&self.linked, &self.project(), &self.recovery, limits)
            .unwrap()
    }

    fn generation(&self) -> u64 {
        self.meta()
            .roots
            .get(self.linked[0].path.as_str())
            .map_or(0, |r| r.generation)
    }

    fn read(&self, ids: &[&str]) -> Vec<ReadItem> {
        let ids: Vec<String> = ids.iter().map(|id| id.to_string()).collect();
        self.lib
            .read_batch(
                &self.linked,
                &self.project(),
                self.generation(),
                &ids,
                &self.recovery,
            )
            .unwrap()
    }

    fn meta(&self) -> Meta {
        self.lib.store.hold().unwrap().meta
    }

    fn id_at(&self, rel: &str) -> Option<String> {
        let path = self.path(rel);
        self.meta()
            .entries
            .iter()
            .find(|(_, e)| e.binding.path.as_deref() == path.to_str())
            .map(|(id, _)| id.clone())
    }

    fn entry(&self, id: &str) -> Option<EntryRec> {
        self.meta().entries.get(id).cloned()
    }

    fn patch(&self, patch: Patch) {
        self.lib.update(&self.linked, vec![patch]).unwrap();
    }

    fn pin(&self, id: &str) {
        self.patch(Patch::Pin {
            entry: id.to_string(),
        });
    }

    /// Scans, reads every new entry, and pins the one at `rel`.
    fn seen_and_pinned(&self, rel: &str) -> String {
        let delta = self.scan();
        let ids: Vec<&str> = delta.added.iter().map(|e| e.id.as_str()).collect();
        self.read(&ids);
        let id = self.id_at(rel).unwrap();
        self.pin(&id);
        id
    }
}

// --- identity ------------------------------------------------------------------------------------

#[test]
fn repeated_scans_and_reads_keep_the_same_entries() {
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    fx.write(
        "docs/b.draftcanvas",
        r#"{"format":"draft-canvas","metadata":{}}"#,
    );
    fx.write("docs/c.draftcanvas", "{}");
    let first = fx.scan();
    assert_eq!(first.added.len(), 3);
    assert_eq!(first.coverage.state, CoverageState::Complete);
    let ids: Vec<Option<String>> = ["a.draftcanvas", "docs/b.draftcanvas", "docs/c.draftcanvas"]
        .iter()
        .map(|rel| fx.id_at(rel))
        .collect();

    for _ in 0..2 {
        let again = fx.scan();
        assert!(again.added.is_empty() && again.changed.is_empty() && again.unavailable.is_empty());
        let asked: Vec<&str> = ids.iter().map(|id| id.as_deref().unwrap()).collect();
        let items = fx.read(&asked);
        assert!(
            items.iter().all(|i| i.outcome == ReadOutcome::Ok),
            "{items:?}"
        );
        assert!(items
            .iter()
            .all(|i| i.replaced.is_none() && i.rebound.is_none()));
        let now: Vec<Option<String>> =
            ["a.draftcanvas", "docs/b.draftcanvas", "docs/c.draftcanvas"]
                .iter()
                .map(|rel| fx.id_at(rel))
                .collect();
        assert_eq!(now, ids);
    }
    assert_eq!(
        fx.entry(ids[0].as_ref().unwrap())
            .unwrap()
            .binding
            .document_id
            .as_deref(),
        Some("d_a")
    );
    assert_eq!(
        fx.entry(ids[2].as_ref().unwrap())
            .unwrap()
            .binding
            .document_id,
        None
    );
}

#[test]
fn a_different_document_at_a_known_path_is_a_new_entry() {
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    let old = fx.seen_and_pinned("a.draftcanvas");
    fx.write("a.draftcanvas", &doc("d_other", "something else entirely"));
    let delta = fx.scan();
    assert_eq!(
        delta
            .changed
            .iter()
            .map(|e| e.id.as_str())
            .collect::<Vec<_>>(),
        [old.as_str()]
    );
    let items = fx.read(&[&old]);
    let replaced = items[0].replaced.clone().expect("replaced");
    assert_eq!(replaced.old, old);
    assert_ne!(replaced.new, old);
    assert!(items[0].text.as_deref().unwrap().contains("d_other"));
    assert_eq!(
        fx.id_at("a.draftcanvas").as_deref(),
        Some(replaced.new.as_str())
    );
    let kept = fx.entry(&old).unwrap();
    assert!(!kept.binding.bound());
    assert!(kept.meta.pinned.is_some(), "its pin stays with it");
    // Listed as unavailable, with what was decided about it.
    let listing = fx.lib.list(&fx.linked).unwrap();
    let listed = listing.entries.iter().find(|e| e.id == old).unwrap();
    assert!(!listed.available && listed.meta.pinned.is_some());
    assert_eq!(listed.name, "a");
}

#[test]
fn a_file_renamed_and_edited_in_place_keeps_its_entry() {
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    let old = fx.seen_and_pinned("a.draftcanvas");
    fs::rename(fx.path("a.draftcanvas"), fx.path("b.draftcanvas")).unwrap();
    fx.edit_in_place("b.draftcanvas", &doc("d_a", "one, then two"));
    let delta = fx.scan();
    assert_eq!(delta.unavailable, std::slice::from_ref(&old));
    let new = delta.added[0].id.clone();
    let items = fx.read(&[&new]);
    assert_eq!(
        items[0].rebound,
        Some(Rebound {
            from: new.clone(),
            to: old.clone()
        })
    );
    assert_eq!(fx.id_at("b.draftcanvas"), Some(old.clone()));
    assert!(fx.entry(&new).is_none());
    assert!(fx.entry(&old).unwrap().meta.pinned.is_some());
}

#[test]
fn a_copy_moved_unedited_keeps_its_entry() {
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    let old = fx.seen_and_pinned("a.draftcanvas");
    fs::create_dir(fx.path("moved")).unwrap();
    fs::copy(fx.path("a.draftcanvas"), fx.path("moved/a.draftcanvas")).unwrap();
    fs::remove_file(fx.path("a.draftcanvas")).unwrap();
    let delta = fx.scan();
    let new = delta.added[0].id.clone();
    let items = fx.read(&[&new]);
    assert_eq!(
        items[0].rebound.as_ref().map(|r| r.to.as_str()),
        Some(old.as_str())
    );
    assert_eq!(fx.id_at("moved/a.draftcanvas"), Some(old));
}

#[test]
fn the_same_id_with_other_bytes_in_another_file_is_left_unresolved() {
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    let old = fx.seen_and_pinned("a.draftcanvas");
    // Written while the first still exists, so it cannot be the same file.
    fx.write("b.draftcanvas", &doc("d_a", "a different body"));
    fs::remove_file(fx.path("a.draftcanvas")).unwrap();
    let delta = fx.scan();
    let new = delta.added[0].id.clone();
    let items = fx.read(&[&new]);
    assert!(items[0].rebound.is_none());
    assert_eq!(fx.id_at("b.draftcanvas"), Some(new));
    assert!(!fx.entry(&old).unwrap().binding.bound());
}

#[test]
fn the_same_file_holding_another_document_never_links() {
    // What a recycled inode looks like: the file the old entry was, now another document.
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    let old = fx.seen_and_pinned("a.draftcanvas");
    fs::rename(fx.path("a.draftcanvas"), fx.path("b.draftcanvas")).unwrap();
    fx.edit_in_place("b.draftcanvas", &doc("d_b", "one"));
    let delta = fx.scan();
    let new = delta.added[0].id.clone();
    assert!(fx.read(&[&new])[0].rebound.is_none());
    assert_eq!(fx.id_at("b.draftcanvas"), Some(new));
    assert!(!fx.entry(&old).unwrap().binding.bound());
}

#[test]
fn two_places_a_document_may_have_gone_are_left_for_a_person() {
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    let old = fx.seen_and_pinned("a.draftcanvas");
    fs::copy(fx.path("a.draftcanvas"), fx.path("b.draftcanvas")).unwrap();
    fs::copy(fx.path("a.draftcanvas"), fx.path("c.draftcanvas")).unwrap();
    fs::remove_file(fx.path("a.draftcanvas")).unwrap();
    let delta = fx.scan();
    let b = fx.id_at("b.draftcanvas").unwrap();
    let c = fx.id_at("c.draftcanvas").unwrap();
    assert_eq!(delta.added.len(), 2);
    // Read one at a time: the other, not read yet, could be it.
    assert!(fx.read(&[&b])[0].rebound.is_none());
    // Read together: both are.
    let items = fx.read(&[&b, &c]);
    assert!(items.iter().all(|i| i.rebound.is_none()));
    assert!(!fx.entry(&old).unwrap().binding.bound());
    assert_eq!(fx.id_at("b.draftcanvas"), Some(b));
    assert_eq!(fx.id_at("c.draftcanvas"), Some(c));
}

#[test]
fn a_new_entry_that_has_metadata_of_its_own_is_not_folded_into_a_move() {
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    let old = fx.seen_and_pinned("a.draftcanvas");
    fs::rename(fx.path("a.draftcanvas"), fx.path("b.draftcanvas")).unwrap();
    let new = fx.scan().added[0].id.clone();
    fx.patch(Patch::Archive { entry: new.clone() });
    assert!(fx.read(&[&new])[0].rebound.is_none());
    assert!(fx.entry(&old).is_some() && fx.entry(&new).is_some());
}

#[test]
fn overlapping_roots_share_one_entry_with_two_locations() {
    let mut fx = fx();
    fx.write("sub/x.draftcanvas", &doc("d_x", "x"));
    let sub = fx.root.join("sub");
    fx.linked.push(linked(&sub, "h_sub"));
    fx.scan();
    let inner = Root::Project(fx.linked[1].clone());
    let delta = fx
        .lib
        .scan(&fx.linked, &inner, &fx.recovery, &Limits::library())
        .unwrap();
    assert!(delta.added.is_empty(), "the file already has its entry");
    let listing = fx.lib.list(&fx.linked).unwrap();
    assert_eq!(listing.entries.len(), 1);
    let mut places: Vec<(String, String)> = listing.entries[0]
        .locations
        .iter()
        .map(|l| (l.root.clone(), l.rel_path.clone().unwrap()))
        .collect();
    places.sort();
    assert_eq!(
        places,
        [
            ("h_project".to_string(), "sub/x.draftcanvas".to_string()),
            ("h_sub".to_string(), "x.draftcanvas".to_string()),
        ]
    );
}

// --- coverage ------------------------------------------------------------------------------------

#[test]
fn partial_scans_conclude_only_from_folders_they_finished_and_carry_on_to_the_end() {
    let fx = fx();
    for folder in ["a", "b", "c"] {
        for i in 0..3 {
            fx.write(
                &format!("{folder}/f{i}.draftcanvas"),
                &doc(&format!("d_{folder}{i}"), "x"),
            );
        }
    }
    assert_eq!(fx.scan().added.len(), 9);
    let tiny = Limits {
        max_entries: 5,
        ..Limits::library()
    };
    let sweep = |expect_gone: &[String]| {
        let mut gone = Vec::new();
        let mut passes = 0;
        loop {
            passes += 1;
            assert!(passes < 20, "never finished");
            let delta = fx.scan_with(&tiny);
            assert!(delta.added.is_empty());
            gone.extend(delta.unavailable);
            match delta.coverage.state {
                CoverageState::Complete => break,
                CoverageState::Partial => assert!(!delta.coverage.truncated_dirs.is_empty()),
                state => panic!("{state:?}"),
            }
        }
        assert!(passes > 1, "the limits were meant to cut it off");
        assert_eq!(gone, expect_gone);
    };
    sweep(&[]);
    let removed = fx.id_at("c/f1.draftcanvas").unwrap();
    fs::remove_file(fx.path("c/f1.draftcanvas")).unwrap();
    sweep(&[removed]);

    // Out of time: nothing is concluded, whatever is missing.
    fs::remove_file(fx.path("a/f0.draftcanvas")).unwrap();
    let late = fx.scan_with(&Limits {
        max_duration: Duration::ZERO,
        ..Limits::library()
    });
    assert_eq!(late.coverage.state, CoverageState::Interrupted);
    assert!(late.unavailable.is_empty());
    assert!(fx.id_at("a/f0.draftcanvas").is_some());
}

#[test]
fn a_root_out_of_reach_marks_nothing_gone() {
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    fx.scan();
    let moved = fx.base.join("elsewhere");
    fs::rename(&fx.root, &moved).unwrap();
    let delta = fx.scan();
    assert_eq!(delta.coverage.state, CoverageState::Unavailable);
    assert!(delta.unavailable.is_empty());
    assert!(fx.id_at("a.draftcanvas").is_some());
}

#[test]
fn too_deep_folders_keep_coverage_partial_and_conclude_nothing() {
    let fx = fx();
    fx.write("a/b/c/deep.draftcanvas", &doc("d_deep", "x"));
    let shallow = Limits {
        max_depth: 1,
        ..Limits::library()
    };
    let delta = fx.scan_with(&shallow);
    assert_eq!(delta.coverage.state, CoverageState::Partial);
    assert_eq!(delta.coverage.truncated_dirs, ["a/b"]);
    assert!(delta.added.is_empty());
}

#[cfg(unix)]
#[test]
fn a_link_out_of_the_root_is_neither_listed_nor_read() {
    let fx = fx();
    let outside = fx.base.join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(
        outside.join("secret.draftcanvas"),
        doc("d_secret", "secret"),
    )
    .unwrap();
    std::os::unix::fs::symlink(
        outside.join("secret.draftcanvas"),
        fx.path("alias.draftcanvas"),
    )
    .unwrap();
    std::os::unix::fs::symlink(&outside, fx.path("linked")).unwrap();
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    let delta = fx.scan();
    assert_eq!(delta.added.len(), 1);
    let id = fx.id_at("a.draftcanvas").unwrap();
    // The file swapped for a link to somewhere else after it was listed.
    fs::remove_file(fx.path("a.draftcanvas")).unwrap();
    std::os::unix::fs::symlink(outside.join("secret.draftcanvas"), fx.path("a.draftcanvas"))
        .unwrap();
    let items = fx.read(&[&id]);
    assert_ne!(items[0].outcome, ReadOutcome::Ok);
    assert!(items[0].text.is_none());
}

// --- reading -------------------------------------------------------------------------------------

#[test]
fn reads_are_bounded_and_say_why_one_was_not() {
    let fx = fx();
    fx.write("big.draftcanvas", &"x".repeat(MAX_PEEK_BYTES as usize + 1));
    fx.write("bad.draftcanvas", "{ not json");
    fx.write("ok.draftcanvas", &doc("d_ok", "fine"));
    fx.scan();
    let (big, bad, ok) = (
        fx.id_at("big.draftcanvas").unwrap(),
        fx.id_at("bad.draftcanvas").unwrap(),
        fx.id_at("ok.draftcanvas").unwrap(),
    );
    let items = fx.read(&[
        &big,
        &bad,
        &ok,
        "e_00000000000000000000000000000000",
        "nonsense",
    ]);
    let outcomes: Vec<ReadOutcome> = items.iter().map(|i| i.outcome).collect();
    assert_eq!(
        outcomes,
        [
            ReadOutcome::Oversize,
            ReadOutcome::Unreadable,
            ReadOutcome::Ok,
            ReadOutcome::Gone,
            ReadOutcome::Gone
        ]
    );
    assert!(items[2].revision.as_deref().unwrap().contains(':'));
    // Asked under a generation that has moved on: nothing is read.
    let stale = fx
        .lib
        .read_batch(
            &fx.linked,
            &fx.project(),
            7,
            std::slice::from_ref(&ok),
            &fx.recovery,
        )
        .unwrap();
    assert_eq!(stale[0].outcome, ReadOutcome::Stale);
    // At most 64 a call, whatever is asked.
    let many: Vec<String> = (0..100).map(|_| ok.clone()).collect();
    let items = fx
        .lib
        .read_batch(
            &fx.linked,
            &fx.project(),
            fx.generation(),
            &many,
            &fx.recovery,
        )
        .unwrap();
    assert_eq!(items.len(), MAX_BATCH_IDS);
}

#[test]
fn drafts_are_listed_read_and_let_go_by_their_recovery_id() {
    let fx = fx();
    let q = "q_00000000-0000-4000-8000-000000000001";
    fx.recovery
        .write(
            q,
            StoredOrigin::Quick,
            "Sketch",
            doc("d_q", "draft").as_bytes(),
            1_000,
        )
        .unwrap();
    // A snapshot of a named file is that file's, not a draft of the library's.
    fx.recovery
        .write(
            "f_00000000-0000-4000-8000-000000000002",
            StoredOrigin::File {
                path: "/x/y.draftcanvas".into(),
                base_stamp: "v1:1:2:abc".into(),
            },
            "y",
            b"{}",
            1_000,
        )
        .unwrap();
    let drafts = fx
        .lib
        .scan(&fx.linked, &Root::Drafts, &fx.recovery, &Limits::library())
        .unwrap();
    assert_eq!(drafts.added.len(), 1);
    let entry = &drafts.added[0];
    assert_eq!(entry.name, "Sketch");
    assert_eq!(entry.locations[0].draft.as_deref(), Some(q));
    let items = fx
        .lib
        .read_batch(
            &fx.linked,
            &Root::Drafts,
            0,
            std::slice::from_ref(&entry.id),
            &fx.recovery,
        )
        .unwrap();
    assert_eq!(items[0].outcome, ReadOutcome::Ok);
    assert_eq!(
        fx.entry(&entry.id).unwrap().binding.document_id.as_deref(),
        Some("d_q")
    );
    fx.recovery.discard(q).unwrap();
    fx.lib.draft_discarded(q).unwrap();
    assert!(!fx.entry(&entry.id).unwrap().binding.bound());
}

#[test]
fn a_draft_deleted_and_put_back_is_the_same_entry_with_what_was_decided() {
    let fx = fx();
    let q = "q_00000000-0000-4000-8000-000000000001";
    let scan_drafts = || {
        fx.lib
            .scan(&fx.linked, &Root::Drafts, &fx.recovery, &Limits::library())
            .unwrap()
    };
    fx.recovery
        .write(
            q,
            StoredOrigin::Quick,
            "Sketch",
            doc("d_q", "draft").as_bytes(),
            1_000,
        )
        .unwrap();
    let id = scan_drafts().added[0].id.clone();
    fx.pin(&id);
    let decided = fx.entry(&id).unwrap().meta;
    assert!(!decided.is_empty());

    // Deleted: the entry is unavailable and keeps what was decided.
    fx.recovery.trash(q, 2_000).unwrap();
    fx.lib.draft_discarded(q).unwrap();
    let gone = fx.entry(&id).unwrap();
    assert!(!gone.binding.bound());
    assert_eq!(gone.binding.was_draft.as_deref(), Some(q));
    assert_eq!(gone.meta, decided);
    assert!(scan_drafts().added.is_empty());

    // Put back under its own id: the same entry, bound again.
    let to = fx.recovery.restore(q).unwrap();
    fx.lib.draft_restored(q, &to).unwrap();
    let back = fx.entry(&id).unwrap();
    assert_eq!(back.binding.draft.as_deref(), Some(q));
    assert_eq!(back.binding.was_draft, None);
    assert_eq!(back.meta, decided);
    let delta = scan_drafts();
    assert!(delta.added.is_empty(), "no second entry for the same draft");
    assert_eq!(fx.meta().entries.len(), 1);

    // Put back under a new id, after a scan already gave it an entry of its own.
    fx.recovery.trash(q, 3_000).unwrap();
    fx.lib.draft_discarded(q).unwrap();
    fx.recovery
        .write(
            q,
            StoredOrigin::Quick,
            "Newer",
            doc("d_new", "x").as_bytes(),
            4_000,
        )
        .unwrap();
    let to = fx.recovery.restore(q).unwrap();
    assert_ne!(to, q);
    let found = scan_drafts();
    assert_eq!(found.added.len(), 2, "the newer draft and the restored one");
    fx.lib.draft_restored(q, &to).unwrap();
    let back = fx.entry(&id).unwrap();
    assert_eq!(back.binding.draft.as_deref(), Some(to.as_str()));
    assert_eq!(back.meta, decided);
    let drafts: Vec<_> = fx
        .meta()
        .entries
        .values()
        .filter_map(|e| e.binding.draft.clone())
        .collect();
    assert_eq!(drafts.len(), 2, "one entry each: {drafts:?}");
    assert!(scan_drafts().added.is_empty());
}

// --- the app's own moves -------------------------------------------------------------------------

#[test]
fn the_apps_own_renames_moves_and_saves_keep_the_entry() {
    use crate::commands::documents::rename_file_now;
    use crate::commands::library::linked as linked_of;
    use crate::commands::projects::{move_file_now, open_project_at};
    use crate::commands::testing::test_state;

    let (dir, state) = test_state();
    let one = dir.path().join("one");
    let two = dir.path().join("two");
    fs::create_dir_all(&one).unwrap();
    fs::create_dir_all(&two).unwrap();
    fs::write(one.join("flow.draftcanvas"), doc("d_flow", "flow")).unwrap();
    let p1 = open_project_at(&state, &one).unwrap().handle;
    let p2 = open_project_at(&state, &two).unwrap().handle;
    let scan = |handle: &str| {
        let linked = linked_of(&state);
        let root = Root::Project(linked.iter().find(|l| l.handle == handle).unwrap().clone());
        state
            .library
            .scan(&linked, &root, &state.recovery, &Limits::library())
            .unwrap()
    };
    let id = scan(&p1).added[0].id.clone();
    state
        .library
        .update(&linked_of(&state), vec![Patch::Pin { entry: id.clone() }])
        .unwrap();
    let place = |id: &str| {
        let listing = state.library.list(&linked_of(&state)).unwrap();
        let entry = listing.entries.into_iter().find(|e| e.id == id).unwrap();
        let location = entry.locations[0].clone();
        (location.root, location.rel_path)
    };

    let handle = state.grant_file(&one.join("flow.draftcanvas")).unwrap();
    let renamed = rename_file_now(&state, &handle, "renamed").unwrap();
    let delta = scan(&p1);
    assert!(delta.added.is_empty());
    // The page that listed it by its old name is told where it is now.
    assert_eq!(
        delta
            .changed
            .iter()
            .map(|e| (e.id.clone(), e.locations[0].rel_path.clone()))
            .collect::<Vec<_>>(),
        [(id.clone(), Some("renamed.draftcanvas".to_string()))]
    );
    assert_eq!(
        place(&id),
        (p1.clone(), Some("renamed.draftcanvas".to_string()))
    );

    move_file_now(&state, &renamed.handle, &p2, false).unwrap();
    let delta = scan(&p2);
    assert!(delta.added.is_empty());
    assert_eq!(
        delta
            .changed
            .iter()
            .map(|e| (e.id.clone(), e.locations[0].root.clone()))
            .collect::<Vec<_>>(),
        [(id.clone(), p2.clone())]
    );
    assert!(scan(&p1).unavailable.is_empty(), "it was moved, not lost");
    assert_eq!(
        place(&id),
        (p2.clone(), Some("renamed.draftcanvas".to_string()))
    );

    // A draft saved to a file is the same entry.
    let q = "q_00000000-0000-4000-8000-000000000009";
    state
        .recovery
        .write(
            q,
            StoredOrigin::Quick,
            "Sketch",
            doc("d_q", "draft").as_bytes(),
            1,
        )
        .unwrap();
    let draft = state
        .library
        .scan(
            &linked_of(&state),
            &Root::Drafts,
            &state.recovery,
            &Limits::library(),
        )
        .unwrap()
        .added[0]
        .id
        .clone();
    let saved = two.join("Sketch.draftcanvas");
    fs::write(&saved, doc("d_q", "draft")).unwrap();
    state
        .library
        .draft_saved(q, &dunce::canonicalize(&saved).unwrap())
        .unwrap();
    let delta = scan(&p2);
    assert!(delta.added.is_empty());
    assert!(delta
        .changed
        .iter()
        .any(|e| e.id == draft && e.locations[0].draft.is_none()));
    assert_eq!(
        place(&draft),
        (p2.clone(), Some("Sketch.draftcanvas".to_string()))
    );
    assert!(state
        .library
        .list(&linked_of(&state))
        .unwrap()
        .entries
        .iter()
        .find(|e| e.id == id)
        .unwrap()
        .meta
        .pinned
        .is_some());
}

// --- the store -----------------------------------------------------------------------------------

/// Two stores on one folder each take the OS lock on a file of their own, as two processes would.
#[test]
fn two_writers_apply_every_independent_change() {
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "a"));
    fx.write("b.draftcanvas", &doc("d_b", "b"));
    fx.scan();
    let (a, b) = (
        fx.id_at("a.draftcanvas").unwrap(),
        fx.id_at("b.draftcanvas").unwrap(),
    );
    let linked = Arc::new(fx.linked.clone());
    let writers: Vec<_> = [("a", a.clone()), ("b", b.clone())]
        .into_iter()
        .map(|(name, entry)| {
            let lib = Library::new(&fx.data);
            let linked = linked.clone();
            std::thread::spawn(move || {
                for i in 0..25 {
                    let id = format!("{name}{i}");
                    lib.update(
                        &linked,
                        vec![
                            Patch::CreateCollection {
                                id: id.clone(),
                                name: format!("Collection {id}"),
                                rule: None,
                            },
                            Patch::AddTo {
                                entry: entry.clone(),
                                collection: id,
                            },
                        ],
                    )
                    .unwrap();
                }
            })
        })
        .collect();
    for writer in writers {
        writer.join().unwrap();
    }
    let meta = fx.meta();
    assert_eq!(meta.collections.len(), 50);
    assert_eq!(meta.entries[&a].meta.collections.len(), 25);
    assert_eq!(meta.entries[&b].meta.collections.len(), 25);
    assert_eq!(
        meta.seq, 51,
        "one scan and fifty updates, each its own write"
    );
}

#[test]
fn of_two_conflicting_changes_the_later_lock_holder_wins() {
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "a"));
    fx.scan();
    let a = fx.id_at("a.draftcanvas").unwrap();
    let other = Library::new(&fx.data);
    fx.pin(&a);
    other
        .update(&fx.linked, vec![Patch::Unpin { entry: a.clone() }])
        .unwrap();
    assert!(fx.entry(&a).unwrap().meta.pinned.is_none());
    let seq = other
        .update(&fx.linked, vec![Patch::Pin { entry: a.clone() }])
        .unwrap()
        .seq;
    assert_eq!(fx.entry(&a).unwrap().meta.pinned, Some(Stamp { seq }));
}

#[test]
fn a_write_that_never_reached_its_swap_is_swept_and_the_store_still_reads() {
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "a"));
    fx.scan();
    let dir = fx.lib.store.dir().to_path_buf();
    let left = dir.join(".meta.json.dctmp-1-deadbeef");
    fs::write(&left, "{ half a store").unwrap();
    let a = fx.id_at("a.draftcanvas").unwrap();
    fx.pin(&a);
    assert!(!left.exists());
    assert!(fx.entry(&a).unwrap().meta.pinned.is_some());
}

#[test]
fn a_store_from_a_newer_version_is_left_exactly_as_it_is() {
    let fx = fx();
    let dir = fx.lib.store.dir().to_path_buf();
    fs::create_dir_all(&dir).unwrap();
    let newer = br#"{"v":2,"seq":9,"whatever":{"comes":"next"}}"#;
    fs::write(dir.join("meta.json"), newer).unwrap();
    let listing = fx.lib.list(&fx.linked).unwrap();
    assert!(listing.read_only);
    let refused = fx.lib.update(&fx.linked, vec![]).err().unwrap();
    assert_eq!(refused.kind, ErrorKind::ReadOnly);
    assert_eq!(fs::read(dir.join("meta.json")).unwrap(), newer);
    assert!(!fs::read_dir(&dir)
        .unwrap()
        .flatten()
        .any(|e| e.file_name().to_string_lossy().contains("unreadable")));
}

#[test]
fn an_unreadable_store_is_set_aside_once_and_left_alone() {
    let fx = fx();
    let dir = fx.lib.store.dir().to_path_buf();
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("meta.json"), "{ not a store").unwrap();
    for _ in 0..2 {
        // A new session each time: the file is looked at again, and still left alone.
        let lib = Library::new(&fx.data);
        assert!(lib.list(&fx.linked).unwrap().read_only);
        assert_eq!(lib.clear_cache().err().unwrap().kind, ErrorKind::ReadOnly);
    }
    assert_eq!(fs::read(dir.join("meta.json")).unwrap(), b"{ not a store");
    let aside: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .flatten()
        .filter(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("meta.json.unreadable-")
        })
        .collect();
    assert_eq!(aside.len(), 1);
    assert_eq!(fs::read(aside[0].path()).unwrap(), b"{ not a store");
}

#[test]
fn patches_are_checked_whole() {
    let pin: Patch =
        serde_json::from_value(json!({"op": "pin", "entry": "e_00000000000000000000000000000000"}))
            .unwrap();
    assert!(matches!(pin, Patch::Pin { .. }));
    assert!(serde_json::from_value::<Patch>(
        json!({"op": "pin", "entry": "e_00000000000000000000000000000000", "also": 1})
    )
    .is_err());
    assert!(serde_json::from_value::<Patch>(json!({"op": "explode"})).is_err());
    let folio: Patch =
        serde_json::from_value(json!({"op": "setFolio", "root": "drafts", "entry": null})).unwrap();
    assert_eq!(
        folio,
        Patch::SetFolio {
            root: "drafts".into(),
            entry: Some(None),
            cover: None,
            pinned: None
        }
    );

    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "a"));
    fx.scan();
    let a = fx.id_at("a.draftcanvas").unwrap();
    // One bad patch and none of them apply.
    let refused = fx.lib.update(
        &fx.linked,
        vec![
            Patch::Pin { entry: a.clone() },
            Patch::SetTitle {
                entry: a.clone(),
                text: Some("x".repeat(store::MAX_TITLE_CHARS + 1)),
            },
        ],
    );
    assert!(refused.is_err());
    assert!(fx.entry(&a).unwrap().meta.pinned.is_none());
    fx.lib
        .update(
            &fx.linked,
            vec![
                Patch::CreateCollection {
                    id: "work".into(),
                    name: " Work ".into(),
                    rule: None,
                },
                Patch::AddTo {
                    entry: a.clone(),
                    collection: "work".into(),
                },
                Patch::Edited { entry: a.clone() },
                Patch::Edited { entry: a.clone() },
                Patch::SetFolio {
                    root: "h_project".into(),
                    entry: Some(Some(a.clone())),
                    cover: None,
                    pinned: Some(true),
                },
            ],
        )
        .unwrap();
    let listing = fx.lib.list(&fx.linked).unwrap();
    assert_eq!(
        listing.collections,
        [CollectionInfo {
            id: "work".into(),
            name: "Work".into(),
            rule: None,
        }]
    );
    assert_eq!(listing.entries[0].meta.edited_days.len(), 1);
    assert_eq!(listing.folios[0].entry.as_deref(), Some(a.as_str()));
    fx.patch(Patch::DeleteCollection { id: "work".into() });
    assert!(fx.entry(&a).unwrap().meta.collections.is_empty());
}

// --- the derived cache ---------------------------------------------------------------------------

#[test]
fn derived_records_are_kept_only_for_the_generation_and_epoch_they_were_made_under() {
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "a"));
    fx.scan();
    let a = fx.id_at("a.draftcanvas").unwrap();
    fx.pin(&a);
    let revision = fx.read(&[&a])[0].revision.clone().unwrap();
    let record = |id: &str| CacheRecordIn {
        id: id.to_string(),
        revision: revision.clone(),
        record: json!({"title": "A"}),
    };
    let put = |generation, epoch| {
        fx.lib
            .cache_put(
                &fx.linked,
                &fx.project(),
                generation,
                epoch,
                vec![record(&a)],
            )
            .unwrap()
    };
    let derived = || fx.lib.list(&fx.linked).unwrap().entries[0].derived.clone();

    assert_eq!(
        put(1, 0),
        CachePut {
            stored: 0,
            stale: true
        }
    );
    assert_eq!(
        put(0, 1),
        CachePut {
            stored: 0,
            stale: true
        }
    );
    assert!(derived().is_none());
    assert_eq!(
        put(0, 0),
        CachePut {
            stored: 1,
            stale: false
        }
    );
    assert_eq!(derived().unwrap().record, json!({"title": "A"}));

    // Names only: what was derived goes, and the file is not read.
    let state = fx.lib.set_policy(&fx.project(), Policy::NamesOnly).unwrap();
    assert_eq!(state.generation, 1);
    assert!(derived().is_none());
    assert_eq!(fx.read(&[&a])[0].outcome, ReadOutcome::NamesOnly);
    assert_eq!(
        put(1, 0),
        CachePut {
            stored: 0,
            stale: false
        }
    );

    fx.lib.set_policy(&fx.project(), Policy::Full).unwrap();
    assert_eq!(
        put(2, 0),
        CachePut {
            stored: 1,
            stale: false
        }
    );
    let cleared = fx.lib.clear_cache().unwrap();
    assert_eq!(cleared.epoch, 1);
    assert!(derived().is_none());
    assert_eq!(
        put(2, 0),
        CachePut {
            stored: 0,
            stale: true
        }
    );
    assert!(
        fx.entry(&a).unwrap().meta.pinned.is_some(),
        "metadata stays"
    );
    assert!(fs::read_dir(fx.lib.shards.dir())
        .map(|d| d.count() == 0)
        .unwrap_or(true));

    // A record too large to keep is not kept.
    let huge = CacheRecordIn {
        record: json!({"labels": "x".repeat(cache::MAX_RECORD_BYTES)}),
        ..record(&a)
    };
    let put = fx
        .lib
        .cache_put(&fx.linked, &fx.project(), 2, 1, vec![huge])
        .unwrap();
    assert_eq!(put.stored, 0);
}

#[test]
fn forgetting_a_project_keeps_what_was_decided_and_drops_what_was_derived() {
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "a"));
    fx.scan();
    let a = fx.id_at("a.draftcanvas").unwrap();
    fx.pin(&a);
    let revision = fx.read(&[&a])[0].revision.clone().unwrap();
    fx.lib
        .cache_put(
            &fx.linked,
            &fx.project(),
            0,
            0,
            vec![CacheRecordIn {
                id: a.clone(),
                revision,
                record: json!(1),
            }],
        )
        .unwrap();
    fx.lib.forget_root(&fx.linked[0].path).unwrap();
    assert_eq!(fx.generation(), 1);
    assert!(fx.entry(&a).unwrap().meta.pinned.is_some());
    let listing = fx.lib.list(&[]).unwrap();
    let entry = listing.entries.iter().find(|e| e.id == a).unwrap();
    assert!(!entry.available && entry.derived.is_none());
}

// --- benchmark -----------------------------------------------------------------------------------

/// `cargo test --release -- --ignored library_bench --nocapture`
#[test]
#[ignore]
fn library_bench() {
    use std::time::Instant;
    let ms = |since: Instant| since.elapsed().as_secs_f64() * 1000.0;
    println!();
    println!(
        "{:>6} | {:>9} | {:>9} | {:>9} | {:>8} | {:>9} | {:>10} | {:>8} | {:>9}",
        "files",
        "scan cold",
        "scan warm",
        "read all",
        "text MB",
        "batch KB",
        "batch max",
        "rescan 1",
        "meta write"
    );
    for count in [100usize, 1_000, 10_000] {
        let fx = fx();
        // Realistic: 5–60 KB, nested a few folders deep, a few too large and a few broken.
        for i in 0..count {
            let rel = format!("p{}/q{}/r{}/d{i}.draftcanvas", i % 7, i % 13, i % 3);
            let text = if i % 997 == 5 {
                "x".repeat(MAX_PEEK_BYTES as usize + 10)
            } else if i % 499 == 3 {
                "{ broken".to_string()
            } else {
                let size = 5_000 + (i * 7_919) % 55_000;
                doc(&format!("d_{i}"), &"lorem ipsum ".repeat(size / 12))
            };
            fx.write(&rel, &text);
        }
        let started = Instant::now();
        let cold = fx.scan();
        let scan_cold = ms(started);
        assert_eq!(cold.added.len(), count, "{:?}", cold.coverage);
        let started = Instant::now();
        let warm = fx.scan();
        let scan_warm = ms(started);
        assert!(warm.added.is_empty() && warm.changed.is_empty());

        let ids: Vec<String> = cold.added.iter().map(|e| e.id.clone()).collect();
        let (mut text_bytes, mut batch_json, mut batch_max, mut batches) =
            (0usize, 0usize, 0usize, 0);
        let started = Instant::now();
        let mut left: &[String] = &ids;
        while !left.is_empty() {
            let asked = &left[..left.len().min(MAX_BATCH_IDS)];
            let items = fx
                .lib
                .read_batch(&fx.linked, &fx.project(), 0, asked, &fx.recovery)
                .unwrap();
            assert!(!items.is_empty());
            let json = serde_json::to_vec(&items).unwrap().len();
            batch_json += json;
            batch_max = batch_max.max(json);
            batches += 1;
            text_bytes += items
                .iter()
                .filter_map(|i| i.text.as_ref())
                .map(String::len)
                .sum::<usize>();
            left = &left[items.len()..];
        }
        let read_all = ms(started);

        let one = fx.root.join("p1/q1/r1/d1.draftcanvas");
        fs::write(&one, doc("d_1", "changed once")).unwrap();
        let started = Instant::now();
        let delta = fx.scan();
        let changed = fx.read(
            &delta
                .changed
                .iter()
                .map(|e| e.id.as_str())
                .collect::<Vec<_>>(),
        );
        let rescan = ms(started);
        assert_eq!(changed.len(), 1);

        let started = Instant::now();
        fx.pin(&ids[0]);
        let meta_write = ms(started);
        let meta_bytes = fs::metadata(fx.lib.store.dir().join("meta.json"))
            .unwrap()
            .len();

        println!(
            "{:>6} | {:>7.1}ms | {:>7.1}ms | {:>7.0}ms | {:>8.1} | {:>9.0} | {:>8.0}KB | {:>6.1}ms | {:>6.1}ms ({:.1} MB)",
            count,
            scan_cold,
            scan_warm,
            read_all,
            text_bytes as f64 / 1e6,
            batch_json as f64 / batches as f64 / 1024.0,
            batch_max as f64 / 1024.0,
            rescan,
            meta_write,
            meta_bytes as f64 / 1e6,
        );
    }
    println!("peak RSS: {}", peak_rss());
}

#[cfg(target_os = "macos")]
fn peak_rss() -> String {
    // SAFETY: `usage` is plain data the call fills in.
    let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
    if unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) } != 0 {
        return "unknown".into();
    }
    // Bytes on macOS.
    format!("{:.0} MB", usage.ru_maxrss as f64 / 1e6)
}

#[cfg(not(target_os = "macos"))]
fn peak_rss() -> String {
    "not measured on this platform".into()
}

#[test]
fn a_saved_search_is_kept_with_its_collection_and_a_strange_one_is_refused() {
    use super::store::SavedSearch;
    let fx = fx();
    let rule = SavedSearch {
        query: "payments".into(),
        projects: vec!["h_project".into()],
        range: "week".into(),
    };
    fx.lib
        .update(
            &fx.linked,
            vec![Patch::CreateCollection {
                id: "saved".into(),
                name: "Payments this week".into(),
                rule: Some(rule.clone()),
            }],
        )
        .unwrap();
    fx.lib
        .update(
            &fx.linked,
            vec![Patch::RenameCollection {
                id: "saved".into(),
                name: "Payments".into(),
            }],
        )
        .unwrap();
    let listing = fx.lib.list(&fx.linked).unwrap();
    assert_eq!(
        listing.collections[0].rule.as_ref(),
        Some(&rule),
        "a rename keeps what it finds"
    );
    let strange = SavedSearch {
        range: "forever".into(),
        ..rule
    };
    assert!(fx
        .lib
        .update(
            &fx.linked,
            vec![Patch::CreateCollection {
                id: "odd".into(),
                name: "Odd".into(),
                rule: Some(strange),
            }],
        )
        .is_err());
}

#[test]
fn a_folder_named_with_a_backslash_never_makes_the_store_unreadable() {
    // A legal name on macOS and Linux that the store refuses to read back: written down by a walk that
    // stopped at it, it left the library read-only for good, with every pin and collection behind it.
    let fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    fx.write("1/2/3/4/5/6/x\\y/deep.draftcanvas", &doc("d_deep", "deep"));
    let delta = fx.scan();
    assert_eq!(delta.coverage.state, CoverageState::Partial);
    // Held again by a fresh store over the same folder, as the next launch would.
    let again = Library::new(&fx.data);
    let listing = again.list(&fx.linked).unwrap();
    assert!(!listing.read_only, "the next launch can still write");
    assert_eq!(listing.entries.len(), 1);
    let rec = fx
        .meta()
        .roots
        .get(fx.root.to_str().unwrap())
        .cloned()
        .unwrap();
    assert!(rec
        .deep
        .iter()
        .chain(&rec.pending)
        .all(|rel| !rel.contains('\\')));
}

#[test]
fn a_file_that_gains_an_id_when_first_saved_is_the_same_entry() {
    // A file made by hand or by a script has no `metadata.id`; the page gives it one the first time it
    // saves it. The pin on it must not end up on an unavailable entry, with a stranger in its place.
    let fx = fx();
    fx.write(
        "a.draftcanvas",
        r#"{"format":"draft-canvas","metadata":{"title":"t"},"body":"one"}"#,
    );
    let id = fx.seen_and_pinned("a.draftcanvas");
    assert_eq!(fx.entry(&id).unwrap().binding.document_id, None);
    fx.write("a.draftcanvas", &doc("d_new", "one, saved"));
    let delta = fx.scan();
    assert!(delta.added.is_empty());
    let items = fx.read(&[&id]);
    assert!(items[0].replaced.is_none() && items[0].rebound.is_none());
    assert_eq!(fx.id_at("a.draftcanvas"), Some(id.clone()));
    let entry = fx.entry(&id).unwrap();
    assert!(entry.meta.pinned.is_some());
    assert_eq!(entry.binding.document_id.as_deref(), Some("d_new"));
    // From then on it is told by its id, like any other.
    fx.write("a.draftcanvas", &doc("d_other", "another document"));
    fx.scan();
    assert!(fx.read(&[&id])[0].replaced.is_some());
}

#[test]
fn more_folders_than_the_store_keeps_never_say_complete() {
    // 950 folders waiting when a walk is cut off, and the store keeps 512: the rest were never listed,
    // so the walk that finishes the 512 has not seen the whole project.
    let fx = fx();
    for i in 0..1000 {
        fx.write(
            &format!("f{i:04}/d.draftcanvas"),
            &doc(&format!("d_{i}"), "x"),
        );
    }
    let limits = Limits {
        max_entries: 1100,
        ..Limits::library()
    };
    for pass in 0..8 {
        let delta = fx.scan_with(&limits);
        assert_ne!(
            delta.coverage.state,
            CoverageState::Complete,
            "pass {pass} claimed to have seen it all"
        );
    }
    // What was kept still reads back: the store is not left unreadable by the sentinel.
    let again = Library::new(&fx.data);
    assert!(!again.list(&fx.linked).unwrap().read_only);
}

#[test]
fn a_project_folder_renamed_gives_what_was_decided_to_the_files_in_it_again() {
    // Renamed in Finder (a case-only rename is one), or moved and linked again from where it went: the
    // entries were bound to places no project holds, so they could never be found again, and the files
    // were listed anew, without the pins.
    let mut fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    fx.write("b.draftcanvas", &doc("d_b", "two"));
    let a = fx.seen_and_pinned("a.draftcanvas");
    let b = fx.id_at("b.draftcanvas").unwrap();
    let renamed = fx.base.join("renamed");
    fs::rename(&fx.root, &renamed).unwrap();
    fx.root = renamed.clone();
    fx.linked = vec![linked(&renamed, "h_project")];

    let delta = fx.scan();
    assert_eq!(
        delta.added.len(),
        2,
        "the files are new entries until they are read"
    );
    let new: Vec<String> = delta.added.iter().map(|e| e.id.clone()).collect();
    let items = fx.read(&new.iter().map(String::as_str).collect::<Vec<_>>());
    assert_eq!(items.iter().filter(|i| i.rebound.is_some()).count(), 2);
    assert_eq!(fx.id_at("a.draftcanvas"), Some(a.clone()));
    assert_eq!(fx.id_at("b.draftcanvas"), Some(b));
    assert!(fx.entry(&a).unwrap().meta.pinned.is_some());
    assert_eq!(fx.meta().entries.len(), 2, "no entry left behind");
}

#[test]
fn a_project_taken_off_the_list_still_finds_its_entries_where_they_were() {
    // The designed way back: nothing was unbound, so the same path is the same entry, with its pin.
    let mut fx = fx();
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    let a = fx.seen_and_pinned("a.draftcanvas");
    let kept = fx.linked.clone();
    fx.linked.clear();
    fx.lib.forget_root(&kept[0].path).unwrap();
    fx.linked = kept;
    let delta = fx.scan();
    assert!(delta.added.is_empty());
    assert_eq!(fx.id_at("a.draftcanvas"), Some(a));
}

#[test]
fn a_file_moved_to_another_project_is_followed_even_when_the_new_place_is_read_first() {
    let mut fx = fx();
    let other = fx.base.join("other");
    fs::create_dir(&other).unwrap();
    fx.linked.push(linked(&other, "h_other"));
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    let old = fx.seen_and_pinned("a.draftcanvas");
    // Dragged in Finder from one project to the other.
    fs::rename(fx.path("a.draftcanvas"), other.join("a.draftcanvas")).unwrap();
    let there = Root::Project(fx.linked[1].clone());
    let scanned = fx
        .lib
        .scan(&fx.linked, &there, &fx.recovery, &Limits::library())
        .unwrap();
    let new = scanned.added[0].id.clone();
    let generation = fx
        .meta()
        .roots
        .get(other.to_str().unwrap())
        .map_or(0, |r| r.generation);
    let items = fx
        .lib
        .read_batch(
            &fx.linked,
            &there,
            generation,
            std::slice::from_ref(&new),
            &fx.recovery,
        )
        .unwrap();
    assert!(
        items[0].rebound.is_none(),
        "as far as anyone knows the old entry is still where it was"
    );

    // Now the project it left is looked at: the move is seen from this end.
    let delta = fx.scan();
    assert!(delta.added.is_empty());
    assert_eq!(
        delta
            .changed
            .iter()
            .map(|e| (e.id.clone(), e.locations[0].root.clone()))
            .collect::<Vec<_>>(),
        [(old.clone(), "h_other".to_string())]
    );
    assert_eq!(delta.unavailable, std::slice::from_ref(&new));
    let entry = fx.entry(&old).unwrap();
    assert_eq!(
        entry.binding.path.as_deref(),
        other.join("a.draftcanvas").to_str()
    );
    assert!(entry.meta.pinned.is_some());
    assert!(
        fx.entry(&new).is_none(),
        "one entry, not a pinned one gone and another new"
    );
}

#[test]
fn a_file_deleted_is_not_taken_for_one_moved_to_a_stranger() {
    let mut fx = fx();
    let other = fx.base.join("other");
    fs::create_dir(&other).unwrap();
    fx.linked.push(linked(&other, "h_other"));
    fx.write("a.draftcanvas", &doc("d_a", "one"));
    let old = fx.seen_and_pinned("a.draftcanvas");
    // Another document, in the other project, read already.
    fs::write(other.join("z.draftcanvas"), doc("d_z", "elsewhere")).unwrap();
    let there = Root::Project(fx.linked[1].clone());
    let scanned = fx
        .lib
        .scan(&fx.linked, &there, &fx.recovery, &Limits::library())
        .unwrap();
    let z = scanned.added[0].id.clone();
    let generation = fx
        .meta()
        .roots
        .get(other.to_str().unwrap())
        .map_or(0, |r| r.generation);
    fx.lib
        .read_batch(
            &fx.linked,
            &there,
            generation,
            std::slice::from_ref(&z),
            &fx.recovery,
        )
        .unwrap();
    fs::remove_file(fx.path("a.draftcanvas")).unwrap();
    let delta = fx.scan();
    assert_eq!(delta.unavailable, std::slice::from_ref(&old));
    assert!(delta.changed.is_empty());
    assert!(!fx.entry(&old).unwrap().binding.bound());
    assert!(fx.entry(&z).is_some());
}
