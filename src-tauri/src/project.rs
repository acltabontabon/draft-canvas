//! Listing the `.draftcanvas` files under a folder the user opened as a project. Names, modification
//! times and sizes only: a document is never opened or parsed here, so a folder of thousands of
//! diagrams lists in one directory walk.

use crate::errors::{AppError, Subject, Verb};
use crate::paths::{doc_stem, has_doc_ext};
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, UNIX_EPOCH};

/// Directories that are never worth walking: dependencies and build output would swamp the list and
/// spend the scan's budget on files that are not diagrams.
/// (Hidden folders — `.git`, `.venv` — are skipped separately, by their leading dot.)
pub(crate) const SKIPPED_DIRS: [&str; 11] = [
    "node_modules",
    "target",
    "dist",
    "dist-desktop",
    "build",
    "out",
    "vendor",
    "Pods",
    "coverage",
    "venv",
    "__pycache__",
];

pub struct Limits {
    /// Sub-folder levels below the root that are entered.
    pub max_depth: usize,
    /// Directory entries looked at, files and folders alike.
    pub max_entries: usize,
    pub max_results: usize,
    pub max_duration: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_depth: 6,
            max_entries: 20_000,
            max_results: 2_000,
            max_duration: Duration::from_millis(1_500),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFile {
    /// Relative to the project, `/`-separated on every OS.
    pub rel_path: String,
    /// The file name without `.draftcanvas`.
    pub name: String,
    #[ts(type = "number")]
    pub mtime_ms: u64,
    #[ts(type = "number")]
    pub size: u64,
    /// What the page last worked out of the diagram's connected sources (`sources::living_of`);
    /// absent for a diagram with none.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub living: Option<SourceLiving>,
}

/// `SourceLiving`: a diagram's connected sources together, as a library tile says them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
pub struct SourceLiving {
    pub pending: u32,
    pub uncertain: u32,
    /// Something under a folder changed since the page last noted it, or it never did.
    pub stale: bool,
    /// A folder is not where it was.
    pub unreachable: bool,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
pub struct Scan {
    pub files: Vec<ProjectFile>,
    /// The `rel_path` (project-relative, `/`-separated) of every folder whose contents weren't fully
    /// listed because a limit was hit — the root itself is `""`. Empty when nothing was cut off.
    pub truncated_dirs: Vec<String>,
}

pub fn scan(root: &Path, limits: &Limits) -> Result<Scan, AppError> {
    let started = Instant::now();
    let mut files = Vec::new();
    let mut truncated_dirs = Truncated::default();
    let mut visited = 0usize;
    let mut pending = vec![(root.to_path_buf(), String::new(), 0usize)];

    'walk: while let Some((dir, rel, depth)) = pending.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(e) if depth == 0 => {
                return Err(AppError::from_io(&e, Verb::Open, Subject::Path(root)))
            }
            // A sub-folder we may not read is skipped, not fatal: the rest of the project still lists.
            Err(_) => continue,
        };
        for entry in entries {
            let Ok(entry) = entry else { continue };
            visited += 1;
            if visited > limits.max_entries || started.elapsed() >= limits.max_duration {
                mark_cut_off(&mut truncated_dirs, &rel, &pending);
                break 'walk;
            }
            let os_name = entry.file_name();
            // A name that isn't valid Unicode can't travel to the page as JSON, so it isn't listed.
            let Some(name) = os_name.to_str() else {
                continue;
            };
            if name.starts_with('.') {
                continue;
            }
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            // Symlinks are skipped whole: following one could leave the folder the user opened, and a
            // listed file the project can't open would be a dead entry.
            if kind.is_symlink() {
                continue;
            }
            let child_rel = if rel.is_empty() {
                name.to_string()
            } else {
                format!("{rel}/{name}")
            };
            if kind.is_dir() {
                if is_skipped_dir(name) {
                    continue;
                }
                if depth >= limits.max_depth {
                    truncated_dirs.mark(&child_rel);
                    continue;
                }
                pending.push((entry.path(), child_rel, depth + 1));
            } else if kind.is_file() && has_doc_ext(Path::new(name)) {
                if files.len() >= limits.max_results {
                    mark_cut_off(&mut truncated_dirs, &rel, &pending);
                    break 'walk;
                }
                let Ok(meta) = entry.metadata() else { continue };
                files.push(ProjectFile {
                    name: doc_stem(Path::new(name)),
                    rel_path: child_rel,
                    mtime_ms: meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_millis() as u64)
                        .unwrap_or(0),
                    size: meta.len(),
                    living: None,
                });
            }
        }
    }

    files.sort_by(|a, b| {
        a.rel_path
            .to_lowercase()
            .cmp(&b.rel_path.to_lowercase())
            .then_with(|| a.rel_path.cmp(&b.rel_path))
    });
    Ok(Scan {
        files,
        truncated_dirs: truncated_dirs.order,
    })
}

/// A dependency or build folder, never walked (and never worth waking Home for when one comes or goes).
pub(crate) fn is_skipped_dir(name: &str) -> bool {
    SKIPPED_DIRS.iter().any(|s| s.eq_ignore_ascii_case(name))
}

/// Truncated folders in the order they were found, each once. The set keeps marking cheap: a cut-off
/// walks every pending folder up to the root, and checking the list alone made that quadratic.
#[derive(Default)]
struct Truncated {
    order: Vec<String>,
    seen: HashSet<String>,
}

impl Truncated {
    fn mark(&mut self, rel: &str) {
        if !self.seen.contains(rel) {
            self.seen.insert(rel.to_string());
            self.order.push(rel.to_string());
        }
    }
}

/// The walk stopped inside `rel`: that folder, every folder still waiting to be read, and all of their
/// parents (the root is `""`) are incomplete. Marking only the folder it stopped in left the root
/// looking complete, so the browser showed no warning where most of the project was missing.
fn mark_cut_off(truncated_dirs: &mut Truncated, rel: &str, pending: &[(PathBuf, String, usize)]) {
    for rel in std::iter::once(rel).chain(pending.iter().map(|(_, rel, _)| rel.as_str())) {
        let mut at = rel;
        loop {
            truncated_dirs.mark(at);
            match at.rfind('/') {
                Some(slash) => at = &at[..slash],
                None if !at.is_empty() => at = "",
                None => break,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::errors::ErrorKind;
    use tempfile::tempdir;

    fn touch(root: &Path, rel: &str) {
        let path = root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "{}").unwrap();
    }

    fn rels(scan: &Scan) -> Vec<&str> {
        scan.files.iter().map(|f| f.rel_path.as_str()).collect()
    }

    /// The page reads these names as written here. Without `rename_all` on `Scan`, `truncated_dirs`
    /// reached it as-is, `truncatedDirs` was undefined, and Find a Diagram crashed the whole app the
    /// first time it showed a project's folder.
    #[test]
    fn serializes_with_the_names_the_page_reads() {
        let dir = tempdir().unwrap();
        touch(dir.path(), "sub/a b é.draftcanvas");
        let json = serde_json::to_value(scan(dir.path(), &Limits::default()).unwrap()).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "files": [{
                    "relPath": "sub/a b é.draftcanvas",
                    "name": "a b é",
                    "mtimeMs": json["files"][0]["mtimeMs"],
                    "size": 2,
                }],
                "truncatedDirs": [],
            })
        );
    }

    #[test]
    fn lists_documents_sorted_case_insensitively_with_slashes() {
        let dir = tempdir().unwrap();
        for rel in [
            "b.draftcanvas",
            "A.draftcanvas",
            "sub/z.DraftCanvas",
            "sub/deep/c.draftcanvas",
            "notes.txt",
            "sub/readme.md",
        ] {
            touch(dir.path(), rel);
        }
        let scan = scan(dir.path(), &Limits::default()).unwrap();
        assert!(scan.truncated_dirs.is_empty());
        assert_eq!(
            rels(&scan),
            [
                "A.draftcanvas",
                "b.draftcanvas",
                "sub/deep/c.draftcanvas",
                "sub/z.DraftCanvas"
            ]
        );
        assert_eq!(scan.files[0].name, "A");
        assert_eq!(scan.files[0].size, 2);
        assert!(scan.files[0].mtime_ms > 0);
    }

    #[test]
    fn never_parses_a_document() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("garbage.draftcanvas"), [0xff, 0xfe]).unwrap();
        let scan = scan(dir.path(), &Limits::default()).unwrap();
        assert_eq!(rels(&scan), ["garbage.draftcanvas"]);
    }

    #[test]
    fn skips_dot_entries_and_dependency_folders() {
        let dir = tempdir().unwrap();
        for rel in [
            "keep.draftcanvas",
            ".hidden.draftcanvas",
            ".git/x.draftcanvas",
            ".cache/y.draftcanvas",
            "node_modules/a/z.draftcanvas",
            "target/t.draftcanvas",
            "dist/d.draftcanvas",
            "dist-desktop/d.draftcanvas",
            "Build/b.draftcanvas",
            "src/ok.draftcanvas",
        ] {
            touch(dir.path(), rel);
        }
        assert_eq!(
            rels(&scan(dir.path(), &Limits::default()).unwrap()),
            ["keep.draftcanvas", "src/ok.draftcanvas"]
        );
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_are_not_followed_or_listed() {
        let dir = tempdir().unwrap();
        let outside = tempdir().unwrap();
        touch(outside.path(), "secret.draftcanvas");
        touch(dir.path(), "real.draftcanvas");
        std::os::unix::fs::symlink(outside.path(), dir.path().join("linked")).unwrap();
        std::os::unix::fs::symlink(
            outside.path().join("secret.draftcanvas"),
            dir.path().join("alias.draftcanvas"),
        )
        .unwrap();
        let scan = scan(dir.path(), &Limits::default()).unwrap();
        assert_eq!(rels(&scan), ["real.draftcanvas"]);
        assert!(scan.truncated_dirs.is_empty());
    }

    #[test]
    fn depth_is_bounded_and_flags_truncation() {
        let dir = tempdir().unwrap();
        touch(dir.path(), "a/b/c/deep.draftcanvas");
        touch(dir.path(), "a/near.draftcanvas");
        let limits = Limits {
            max_depth: 2,
            ..Limits::default()
        };
        let scan = scan(dir.path(), &limits).unwrap();
        assert_eq!(rels(&scan), ["a/near.draftcanvas"]);
        assert_eq!(scan.truncated_dirs, ["a/b/c"]);

        let roomy = Limits {
            max_depth: 3,
            ..Limits::default()
        };
        let scan = super::scan(dir.path(), &roomy).unwrap();
        assert_eq!(
            rels(&scan),
            ["a/b/c/deep.draftcanvas", "a/near.draftcanvas"]
        );
        assert!(scan.truncated_dirs.is_empty());
    }

    #[test]
    fn depth_truncation_names_the_specific_folder_cut_off_not_a_global_flag() {
        let dir = tempdir().unwrap();
        touch(dir.path(), "a/deep/x.draftcanvas");
        touch(dir.path(), "b/deep/y.draftcanvas");
        touch(dir.path(), "shallow.draftcanvas");
        let limits = Limits {
            max_depth: 1,
            ..Limits::default()
        };
        let scan = scan(dir.path(), &limits).unwrap();
        assert_eq!(rels(&scan), ["shallow.draftcanvas"]);
        let mut truncated = scan.truncated_dirs.clone();
        truncated.sort();
        assert_eq!(truncated, ["a/deep", "b/deep"]);
    }

    #[test]
    fn the_result_count_is_capped_and_flagged() {
        let dir = tempdir().unwrap();
        for i in 0..5 {
            touch(dir.path(), &format!("f{i}.draftcanvas"));
        }
        let scan5 = scan(
            dir.path(),
            &Limits {
                max_results: 5,
                ..Limits::default()
            },
        )
        .unwrap();
        assert_eq!(scan5.files.len(), 5);
        assert!(
            scan5.truncated_dirs.is_empty(),
            "exactly at the cap is not truncated"
        );
        let scan3 = scan(
            dir.path(),
            &Limits {
                max_results: 3,
                ..Limits::default()
            },
        )
        .unwrap();
        assert_eq!(scan3.files.len(), 3);
        assert_eq!(scan3.truncated_dirs, [""]);
    }

    #[test]
    fn the_number_of_entries_visited_is_capped() {
        let dir = tempdir().unwrap();
        for i in 0..10 {
            touch(dir.path(), &format!("n{i}.txt"));
        }
        let scan = scan(
            dir.path(),
            &Limits {
                max_entries: 4,
                ..Limits::default()
            },
        )
        .unwrap();
        assert_eq!(scan.truncated_dirs, [""]);
    }

    #[test]
    fn a_cut_off_walk_marks_every_folder_it_had_not_reached_and_their_parents() {
        let dir = tempdir().unwrap();
        for folder in ["a", "b/inner", "c"] {
            for i in 0..4 {
                touch(dir.path(), &format!("{folder}/n{i}.txt"));
            }
        }
        let scan = scan(
            dir.path(),
            &Limits {
                max_entries: 6,
                ..Limits::default()
            },
        )
        .unwrap();
        let marked: std::collections::BTreeSet<&str> =
            scan.truncated_dirs.iter().map(String::as_str).collect();
        assert!(
            marked.contains(""),
            "the root is incomplete too: {marked:?}"
        );
        // Whichever folders were still waiting are named, not just the one it stopped in.
        assert!(marked.len() >= 3, "{marked:?}");
    }

    #[test]
    fn a_cut_off_names_each_folder_once_in_the_order_it_was_found() {
        let mut marked = Truncated::default();
        marked.mark("x/deep");
        let pending: Vec<(PathBuf, String, usize)> = ["a/b", "a", "a/c", "x/deep"]
            .into_iter()
            .map(|rel| (PathBuf::new(), rel.to_string(), 0))
            .collect();
        mark_cut_off(&mut marked, "a/b/c", &pending);
        assert_eq!(
            marked.order,
            ["x/deep", "a/b/c", "a/b", "a", "", "a/c", "x"]
        );
        assert_eq!(marked.seen.len(), marked.order.len());
    }

    #[test]
    fn the_clock_is_respected() {
        let dir = tempdir().unwrap();
        touch(dir.path(), "a.draftcanvas");
        let scan = scan(
            dir.path(),
            &Limits {
                max_duration: Duration::ZERO,
                ..Limits::default()
            },
        )
        .unwrap();
        assert_eq!(scan.truncated_dirs, [""]);
        assert!(scan.files.is_empty());
    }

    #[test]
    fn an_unreadable_root_is_an_error_but_an_empty_one_is_not() {
        let dir = tempdir().unwrap();
        let empty = scan(dir.path(), &Limits::default()).unwrap();
        assert!(empty.files.is_empty() && empty.truncated_dirs.is_empty());
        let err = scan(&dir.path().join("gone"), &Limits::default())
            .err()
            .unwrap();
        assert_eq!(err.kind, ErrorKind::NotFound);
    }

    #[test]
    fn serializes_with_camel_case_fields() {
        let file = ProjectFile {
            rel_path: "a/b.draftcanvas".into(),
            name: "b".into(),
            mtime_ms: 5,
            size: 7,
            living: None,
        };
        assert_eq!(
            serde_json::to_value(&file).unwrap(),
            serde_json::json!({"relPath": "a/b.draftcanvas", "name": "b", "mtimeMs": 5, "size": 7})
        );
        let living = ProjectFile {
            living: Some(SourceLiving {
                pending: 2,
                uncertain: 1,
                stale: true,
                unreachable: false,
            }),
            ..file
        };
        assert_eq!(
            serde_json::to_value(living).unwrap()["living"],
            serde_json::json!({"pending": 2, "uncertain": 1, "stale": true, "unreachable": false})
        );
    }
}
