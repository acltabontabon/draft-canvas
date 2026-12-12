//! Observing a connected folder: the same listing `reader::list` gives, by the same walk, with a
//! token for each file that is the same for as long as the file's bytes are.
//!
//! A token is a digest of the file's bytes salted with its folder's table (`cache.rs`), and is
//! worked out only when it has to be: when the file's size, times or file number are not what the
//! table holds, when the page asks for it (`fresh`), or when the file's time is so close to the
//! last observation that it may have changed again within the same tick of the clock after it was
//! read (Git's "racy" rule, with a slack for file systems whose clock steps in seconds). Time
//! decides only whether a file is read again, never what its token is. A file is read the way
//! every file of a source is (`fsys.rs`), by its one name from its folder, never through `std::fs`.
//!
//! What one observation may read is bounded (`MAX_DIGEST_BYTES`); a file past that, or past the
//! size a read takes (`Limits::max_file_bytes`), has the empty token.

use super::cache::{Entry, Table};
use super::reader::{by_units, walk, Limits, ListError, Seen};
use super::revision::hex32;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::Read;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// The most bytes one observation digests. A first observation of a large folder takes several;
/// what is not reached has the empty token and is digested by the next.
pub const MAX_DIGEST_BYTES: u64 = 256 * 1024 * 1024;
/// How close to an observation a file's time may be and still be trusted to say the file has not
/// changed since: two seconds, the coarsest clock a file system keeps (FAT's).
const RACY_SLACK_NS: i64 = 2_000_000_000;

/// What one observation found.
#[derive(Debug, Default)]
pub struct Observed {
    /// As `reader::list` gives them, in its order.
    pub paths: Vec<String>,
    /// One for each of `paths`: 32 lowercase hex, or empty for a file not digested.
    pub tokens: Vec<String>,
    pub truncated: bool,
    /// A token of every path and its token in order, and of whether the listing is whole.
    pub tree: String,
    /// The folders the walk read, from the connected folder: what a watch per folder watches.
    pub folders: Vec<String>,
    /// How many files were digested.
    pub digested: usize,
    /// How many files that needed a digest did not get one, `MAX_DIGEST_BYTES` having been read.
    pub undigested: usize,
}

pub fn now_ns() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_nanos()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

fn token(salt: &[u8; 16], bytes: &[u8]) -> String {
    hex32(
        &Sha256::new()
            .chain_update(salt)
            .chain_update(bytes)
            .finalize(),
    )
}

/// A token of a whole listing: equal trees are equal paths with equal tokens, in the same order,
/// and equally whole.
pub fn tree_of(salt: &[u8; 16], paths: &[String], tokens: &[String], truncated: bool) -> String {
    let mut digest = Sha256::new().chain_update(salt);
    for (path, token) in paths.iter().zip(tokens) {
        digest.update(path.as_bytes());
        digest.update([0]);
        digest.update(token.as_bytes());
        digest.update(b"\n");
    }
    digest.update(if truncated { b"1" } else { b"0" });
    hex32(&digest.finalize())
}

/// A token of a folder and the scope kept to, salted for this run of the app: two connections to
/// the same folder and scope have the same one, and it means nothing after a restart.
pub fn root_token(run_salt: &[u8; 16], root: &Path, scope: &str) -> String {
    hex32(
        &Sha256::new()
            .chain_update(run_salt)
            .chain_update(root.to_string_lossy().as_bytes())
            .chain_update([0])
            .chain_update(scope.as_bytes())
            .finalize(),
    )
}

/// Whether `path` is `scope` or inside it.
fn inside(path: &str, scope: &str) -> bool {
    scope.is_empty()
        || path
            .strip_prefix(scope)
            .is_some_and(|rest| rest.starts_with('/'))
}

/// Observes the folder at `root` within `scope`: `reader::list`'s listing with a token per file,
/// read and digested only as the rules at the top say, and `table` brought up to date with it.
pub fn observe(
    root: &Path,
    scope: &str,
    limits: &Limits,
    table: &mut Table,
    fresh: &HashSet<String>,
    alive: &dyn Fn() -> bool,
) -> Result<Observed, ListError> {
    let started = now_ns();
    // Files whose time is this late may have changed since the table's last observation read them.
    let racy_from = table.written_ns.saturating_sub(RACY_SLACK_NS);
    let salt = table.salt();
    let mut found = Observed::default();
    let mut seen: Vec<(String, String)> = Vec::new();
    let mut budget = MAX_DIGEST_BYTES;
    let listing = walk(root, scope, limits, alive, &mut |item| match item {
        Seen::Folder(rel) => found.folders.push(rel.to_string()),
        Seen::File {
            dir,
            name,
            path,
            meta,
        } => {
            let known = table.get(path).filter(|entry| {
                meta.as_ref().is_some_and(|meta| entry.same(meta))
                    && entry.mtime_ns <= racy_from
                    && !fresh.contains(path)
            });
            if let Some(entry) = known {
                seen.push((path.to_string(), entry.token.clone()));
                return;
            }
            if let Some(meta) = meta.filter(|meta| meta.len > limits.max_file_bytes) {
                table.put(path, Entry::of(&meta, String::new()));
                seen.push((path.to_string(), String::new()));
                return;
            }
            let digest = dir.open_file(name).ok().and_then(|opened| {
                let meta = opened.meta.or(meta);
                if opened.len > limits.max_file_bytes {
                    return Some((meta, String::new()));
                }
                if opened.len > budget {
                    found.undigested += 1;
                    return None;
                }
                let mut bytes = Vec::new();
                opened
                    .file
                    .take(limits.max_file_bytes.min(budget) + 1)
                    .read_to_end(&mut bytes)
                    .ok()?;
                // Grown since it was measured, past what may be read or what is left to read.
                if bytes.len() as u64 > limits.max_file_bytes.min(budget) {
                    found.undigested += 1;
                    return None;
                }
                budget -= bytes.len() as u64;
                found.digested += 1;
                Some((meta, token(&salt, &bytes)))
            });
            match digest {
                Some((Some(meta), token)) => {
                    table.put(path, Entry::of(&meta, token.clone()));
                    seen.push((path.to_string(), token));
                }
                Some((None, token)) => {
                    table.remove(path);
                    seen.push((path.to_string(), token));
                }
                None => {
                    table.remove(path);
                    seen.push((path.to_string(), String::new()));
                }
            }
        }
    })?;
    let listed: HashSet<&str> = listing.paths.iter().map(String::as_str).collect();
    // Inside the scope the table holds what was listed. Outside it, what this observation did not
    // look at keeps its entry unless it was racy by the time it is measured against now.
    table.retain(|path, entry| {
        if inside(path, scope) {
            listed.contains(path)
        } else {
            entry.mtime_ns <= racy_from
        }
    });
    table.written_ns = started;
    seen.sort_by(|a, b| by_units(&a.0, &b.0));
    found.truncated = listing.truncated;
    let (paths, tokens): (Vec<String>, Vec<String>) = seen.into_iter().unzip();
    found.tree = tree_of(&salt, &paths, &tokens, found.truncated);
    found.paths = paths;
    found.tokens = tokens;
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sources::reader::{list, LIMITS};
    use proptest::prelude::*;
    use std::fs;
    use std::path::PathBuf;
    use std::time::Duration;
    use tempfile::TempDir;

    fn write(root: &Path, path: &str, contents: impl AsRef<[u8]>) {
        let path = root.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, contents).unwrap();
    }

    /// Sets a file's time an hour back: a file written by a test is otherwise racy for two seconds.
    fn age(root: &Path, path: &str) {
        let file = fs::File::options()
            .write(true)
            .open(root.join(path))
            .unwrap();
        file.set_modified(SystemTime::now() - Duration::from_secs(3600))
            .unwrap();
    }

    fn folder(files: &[(&str, &str)]) -> (TempDir, PathBuf) {
        let dir = tempfile::Builder::new()
            .prefix("source-")
            .tempdir()
            .unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        for (path, text) in files {
            write(&root, path, text);
            age(&root, path);
        }
        (dir, root)
    }

    fn look(root: &Path, table: &mut Table) -> Observed {
        observe(root, "", &LIMITS, table, &HashSet::new(), &|| true).unwrap()
    }

    const FILES: &[(&str, &str)] = &[
        ("pom.xml", "<project/>"),
        ("orders/src/App.java", "class App {}"),
        ("orders/src/Order.java", "class Order {}"),
        (".env", "TOKEN=1"),
        ("node_modules/x/index.js", "x"),
    ];

    #[test]
    fn a_file_is_digested_only_when_what_it_is_has_moved() {
        let (_dir, root) = folder(FILES);
        let mut table = Table::fresh(root.to_str().unwrap());
        let first = look(&root, &mut table);
        assert_eq!(first.digested, 3);
        assert!(first.tokens.iter().all(|t| t.len() == 32));
        let again = look(&root, &mut table);
        assert_eq!(again.digested, 0, "nothing moved: nothing is read");
        assert_eq!(again.tree, first.tree);
        assert_eq!(again.tokens, first.tokens);

        // The same bytes written again: read again, and the same token.
        write(&root, "pom.xml", "<project/>");
        age(&root, "pom.xml");
        let same = look(&root, &mut table);
        assert_eq!(same.digested, 1);
        assert_eq!(same.tree, first.tree);
        // Other bytes: another token, and another tree.
        write(&root, "pom.xml", "<project>x</project>");
        age(&root, "pom.xml");
        let other = look(&root, &mut table);
        assert_eq!(other.digested, 1);
        assert_ne!(other.tokens[2], first.tokens[2]);
        assert_eq!(other.tokens[..2], first.tokens[..2]);
        assert_ne!(other.tree, first.tree);
    }

    #[test]
    fn a_file_whose_time_is_close_to_the_last_observation_is_read_again() {
        let (_dir, root) = folder(FILES);
        let mut table = Table::fresh(root.to_str().unwrap());
        look(&root, &mut table);
        // Written just now, so within the slack of the observation that reads it.
        write(&root, "pom.xml", "<project>racy</project>");
        let first = look(&root, &mut table);
        assert_eq!(first.digested, 1);
        // Its size and time have not moved, and still it is read: it may have changed again
        // within the same tick after it was read.
        let racy = look(&root, &mut table);
        assert_eq!(racy.digested, 1);
        assert_eq!(racy.tree, first.tree);
        // Once an observation began well after the file's time, it is trusted again.
        table.written_ns += 3 * RACY_SLACK_NS;
        assert_eq!(look(&root, &mut table).digested, 0);
    }

    #[test]
    fn a_fresh_path_is_digested_whatever_its_time_says() {
        let (_dir, root) = folder(FILES);
        let mut table = Table::fresh(root.to_str().unwrap());
        look(&root, &mut table);
        let fresh: HashSet<String> = ["orders/src/App.java".to_string(), "not/listed".to_string()]
            .into_iter()
            .collect();
        let forced = observe(&root, "", &LIMITS, &mut table, &fresh, &|| true).unwrap();
        assert_eq!(forced.digested, 1);
    }

    #[test]
    fn the_listing_is_the_readers_own() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../tests/fixtures/source-reader/tree.json"
        ))
        .unwrap();
        let (_dir, root) = folder(&[]);
        for (path, text) in fixture["files"].as_object().unwrap() {
            write(&root, path, text.as_str().unwrap());
        }
        #[cfg(unix)]
        for (path, target) in fixture["links"].as_object().unwrap() {
            std::os::unix::fs::symlink(root.join(target.as_str().unwrap()), root.join(path))
                .unwrap();
        }
        let mut table = Table::fresh(root.to_str().unwrap());
        let observed = look(&root, &mut table);
        let listed = list(&root, "", &LIMITS, &|| true).unwrap();
        let expected: Vec<&str> = fixture["listed"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p.as_str().unwrap())
            .collect();
        assert_eq!(observed.paths, listed.paths);
        assert_eq!(observed.paths, expected);
        assert_eq!(observed.truncated, listed.truncated);
        assert_eq!(observed.tokens.len(), observed.paths.len());
        // A limit cuts the observation where it cuts the listing.
        let few = Limits {
            max_files: 3,
            ..LIMITS
        };
        let cut = observe(&root, "", &few, &mut table, &HashSet::new(), &|| true).unwrap();
        let cut_listing = list(&root, "", &few, &|| true).unwrap();
        assert_eq!(cut.paths, cut_listing.paths);
        assert!(cut.truncated && cut_listing.truncated);
        assert_ne!(cut.tree, observed.tree);
    }

    #[test]
    fn nothing_a_listing_leaves_out_is_digested_or_listed() {
        let (_dir, root) = folder(FILES);
        let mut table = Table::fresh(root.to_str().unwrap());
        let observed = look(&root, &mut table);
        assert_eq!(
            observed.paths,
            vec!["orders/src/App.java", "orders/src/Order.java", "pom.xml"]
        );
        assert_eq!(table.len(), 3);
        assert!(observed.folders.iter().all(|f| !f.contains("node_modules")));
        assert_eq!(observed.folders, vec!["", "orders", "orders/src"]);
    }

    #[test]
    fn a_file_over_the_cap_has_no_token_and_is_never_read() {
        let (_dir, root) = folder(&[("a.txt", "a"), ("big.txt", "0123456789")]);
        let small = Limits {
            max_file_bytes: 4,
            ..LIMITS
        };
        let mut table = Table::fresh(root.to_str().unwrap());
        let first = observe(&root, "", &small, &mut table, &HashSet::new(), &|| true).unwrap();
        assert_eq!(first.paths, vec!["a.txt", "big.txt"]);
        assert_eq!(first.tokens[1], "");
        assert_eq!(first.digested, 1);
        let again = observe(&root, "", &small, &mut table, &HashSet::new(), &|| true).unwrap();
        assert_eq!(again.digested, 0);
    }

    #[test]
    fn a_scope_keeps_the_rest_of_the_table() {
        let (_dir, root) = folder(FILES);
        let mut table = Table::fresh(root.to_str().unwrap());
        look(&root, &mut table);
        let scoped = observe(
            &root,
            "orders",
            &LIMITS,
            &mut table,
            &HashSet::new(),
            &|| true,
        )
        .unwrap();
        assert_eq!(scoped.digested, 0);
        assert_eq!(scoped.paths.len(), 2);
        assert_eq!(table.len(), 3, "pom.xml, outside the scope, is kept");
        assert_eq!(look(&root, &mut table).digested, 0);
    }

    #[test]
    fn the_root_token_is_of_the_folder_and_the_scope_for_this_run() {
        let salt = [7u8; 16];
        let root = Path::new("/work/shop");
        assert_eq!(root_token(&salt, root, ""), root_token(&salt, root, ""));
        assert_ne!(
            root_token(&salt, root, ""),
            root_token(&salt, root, "orders")
        );
        assert_ne!(
            root_token(&salt, root, ""),
            root_token(&[8u8; 16], root, "")
        );
        assert!(!root_token(&salt, root, "").contains("shop"));
    }

    #[test]
    fn a_listing_whose_grant_went_while_it_ran_observes_nothing() {
        let (_dir, root) = folder(FILES);
        let mut table = Table::fresh(root.to_str().unwrap());
        assert_eq!(
            observe(&root, "", &LIMITS, &mut table, &HashSet::new(), &|| false).err(),
            Some(ListError::Revoked)
        );
    }

    /// Writes `count` small files under `under`, `per` to a folder.
    fn many(root: &Path, under: &str, count: usize, per: usize, ext: &str) {
        for n in 0..count {
            let dir = root.join(format!("{under}/m{}/p{}", n / (per * 10), n / per));
            if n % per == 0 {
                fs::create_dir_all(&dir).unwrap();
            }
            fs::write(
                dir.join(format!("F{n}.{ext}")),
                format!("class F{n} {{ int v = {n}; }}\n"),
            )
            .unwrap();
        }
    }

    fn timed(root: &Path, table: &mut Table, what: &str) -> Observed {
        let started = std::time::Instant::now();
        let found = look(root, table);
        println!(
            "{what}: {:?} for {} files listed, {} digested, truncated {}",
            started.elapsed(),
            found.paths.len(),
            found.digested,
            found.truncated
        );
        found
    }

    /// Timing, so run by hand: `cargo test --release -- --ignored --nocapture`. A Spring-sized
    /// project with a dependency folder beside it, cold and warm, and a folder of 50,000 files.
    #[test]
    #[ignore]
    fn timing_cold_and_warm_observations() {
        let (_dir, root) = folder(&[]);
        many(&root, "src/main/java", 2_004, 40, "java");
        many(&root, "node_modules", 20_000, 200, "js");
        // Old enough not to be racy, as a folder nobody is writing to is.
        let mut table = Table::fresh(root.to_str().unwrap());
        let cold = timed(&root, &mut table, "2,004 .java + 20,000 node_modules, cold");
        assert_eq!(cold.paths.len(), 2_004);
        assert!(cold.paths.iter().all(|p| !p.contains("node_modules")));
        table.written_ns += 3 * RACY_SLACK_NS;
        let warm = timed(&root, &mut table, "2,004 .java + 20,000 node_modules, warm");
        assert_eq!(warm.digested, 0);
        assert_eq!(warm.tree, cold.tree);

        let (_dir, root) = folder(&[]);
        many(&root, "src", 50_000, 100, "java");
        let mut table = Table::fresh(root.to_str().unwrap());
        let cold = timed(&root, &mut table, "50,000 files, cold");
        table.written_ns += 3 * RACY_SLACK_NS;
        let warm = timed(&root, &mut table, "50,000 files, warm");
        assert_eq!(warm.digested, 0);
        assert_eq!(warm.tree, cold.tree);
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(24))]
        /// What a tree is depends on the files and their bytes, never on the order a table came to
        /// hold them in.
        #[test]
        fn a_tree_is_the_same_whatever_order_the_table_was_filled_in(order in Just((0..6usize).collect::<Vec<_>>()).prop_shuffle()) {
            let files: Vec<(String, String)> =
                (0..6).map(|i| (format!("d{}/f{i}.txt", i % 2), format!("text {i}"))).collect();
            let borrowed: Vec<(&str, &str)> =
                files.iter().map(|(p, t)| (p.as_str(), t.as_str())).collect();
            let (_dir, root) = folder(&borrowed);
            let mut first = Table::fresh(root.to_str().unwrap());
            let reference = look(&root, &mut first);
            // The same entries, put into a table with the same salt in another order.
            let mut table = Table::with_salt(root.to_str().unwrap(), first.salt());
            table.written_ns = first.written_ns;
            for i in order {
                let path = &files[i].0;
                table.put(path, first.get(path).unwrap().clone());
            }
            let observed = look(&root, &mut table);
            prop_assert_eq!(observed.digested, 0);
            prop_assert_eq!(observed.tree, reference.tree);
        }
    }
}
