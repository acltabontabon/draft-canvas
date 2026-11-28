//! Listing and reading a connected source: `RepoReader` (`src/discovery/reader.ts`) for a folder on
//! this machine. Every limit a run has is enforced here, whatever the page asks for.
//!
//! Both start again from the folder's canonical path on every call: nothing about an earlier call
//! is trusted, so a folder that was moved, replaced or swapped for a link since is found out where
//! it is used. Reaching a file means opening every folder above it (`fsys.rs`), holding each name
//! to the same rules a listing holds it to (`names.rs`, `ignore.rs`). A file a listing leaves out
//! is therefore one a read refuses, by the same code.

use super::fsys::{self, Dir, Kind, Refusal};
use super::ignore::{rules_of, Ignore, Ignores, MAX_IGNORE_BYTES};
use super::names::{holds_private_key, plain_name, plain_path, refused, MAX_PATH_BYTES};
use serde::Serialize;
use std::io::Read;
use std::path::Path;
use std::rc::Rc;

pub struct Limits {
    /// Files listed before a listing says it is incomplete.
    pub max_files: usize,
    /// Folders deep.
    pub max_depth: usize,
    /// Bytes read from one file.
    pub max_file_bytes: u64,
    /// Files read between one listing and the next.
    pub max_reads: usize,
    /// Entries looked at in one listing, kept or not: what bounds a walk through folders that
    /// list nothing.
    pub max_entries: usize,
    /// Bytes of paths in one listing.
    pub max_listing_bytes: usize,
}

/// `REPO_LIMITS` in `src/discovery/reader.ts`, and two of this side's own.
/// `tests/sources/refusals.test.ts` holds the shared four equal.
pub const LIMITS: Limits = Limits {
    max_files: 50_000,
    max_depth: 24,
    max_file_bytes: 2 * 1024 * 1024,
    max_reads: 5_000,
    max_entries: 400_000,
    max_listing_bytes: 8 * 1024 * 1024,
};

/// Where a file is looked at to tell text from anything else.
const BINARY_SAMPLE: usize = 8 * 1024;

/// `RepoListing`.
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct Listing {
    pub paths: Vec<String>,
    pub truncated: bool,
}

/// `ReadResult`. `detail` is one fixed word, never a path, a name or an error from the system.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum ReadResult {
    Ok {
        text: String,
    },
    Missing,
    TooLarge,
    Binary,
    Outside,
    Unreadable {
        #[serde(skip_serializing_if = "Option::is_none")]
        detail: Option<&'static str>,
    },
}

impl ReadResult {
    /// A name that is never read: hidden, ignored, version control, or a file that holds secrets.
    pub const REFUSED: Self = Self::unreadable("refused");
    /// The grant is gone, or its folder is.
    pub const REVOKED: Self = Self::unreadable("revoked");
    /// Past the reads one run may make, or too many at once.
    pub const LIMIT: Self = Self::unreadable("limit");
    const OFFLINE: Self = Self::unreadable("offline");

    const fn unreadable(detail: &'static str) -> Self {
        Self::Unreadable {
            detail: Some(detail),
        }
    }
}

/// The listing could not be started: the folder is gone, is a link now, or the scope is not a
/// folder in it.
#[derive(Debug, PartialEq, Eq)]
pub enum ListError {
    Gone,
    Scope,
    /// `alive` said the grant was taken back while the listing ran.
    Revoked,
}

fn chars(name: &str) -> Vec<char> {
    name.chars().collect()
}

/// The patterns of the `.gitignore` in `dir`, if it has one that is a regular file. A linked one is
/// never a way to read a second folder, even though its text is not returned.
fn ignore_rules(dir: &Dir) -> Vec<Ignore> {
    let Ok(opened) = dir.open_file(".gitignore") else {
        return Vec::new();
    };
    let mut bytes = Vec::new();
    if opened
        .file
        .take(MAX_IGNORE_BYTES)
        .read_to_end(&mut bytes)
        .is_err()
    {
        return Vec::new();
    }
    rules_of(&String::from_utf8_lossy(&bytes))
}

/// A folder of the walk: opened when it is reached, with the patterns that apply inside it.
struct Level {
    dir: Dir,
    /// From the connected folder down, `/`-separated; empty for the folder itself.
    rel: String,
    names: Vec<Vec<char>>,
    ignores: Ignores,
}

/// A scope from the page as names; `Some(vec![])` for all of the folder.
fn scope_names(scope: &str) -> Option<Vec<&str>> {
    if scope.is_empty() {
        return Some(Vec::new());
    }
    plain_path(scope)
}

/// Whether `scope` is a folder path that could be inside a source: plain names, none of them one
/// that is never read. Says nothing about whether it exists.
pub fn scope_allowed(scope: &str) -> bool {
    scope_names(scope).is_some_and(|names| {
        names.len() <= LIMITS.max_depth
            && names
                .iter()
                .enumerate()
                .all(|(i, name)| refused(i.checked_sub(1).map(|p| names[p]), name).is_none())
    })
}

/// Opens the folders from `root` down to `scope`, reading each one's `.gitignore` on the way and
/// refusing a name those or the name rules leave out.
fn descend(root: &Path, scope: &[&str]) -> Result<Level, ListError> {
    let dir = fsys::open_root(root).map_err(|_| ListError::Gone)?;
    let mut level = Level {
        ignores: Ignores::default().with(0, ignore_rules(&dir)),
        dir,
        rel: String::new(),
        names: Vec::new(),
    };
    for (i, name) in scope.iter().enumerate() {
        if refused(i.checked_sub(1).map(|p| scope[p]), name).is_some() {
            return Err(ListError::Scope);
        }
        level = enter(&level, name).ok_or(ListError::Scope)?;
    }
    Ok(level)
}

/// The folder `name` inside `level`, unless it is ignored or cannot be opened as a folder.
fn enter(level: &Level, name: &str) -> Option<Level> {
    let mut names = level.names.clone();
    names.push(chars(name));
    if level.ignores.ignored(&names, true) {
        return None;
    }
    let dir = level.dir.open_dir(name).ok()?;
    Some(Level {
        ignores: level.ignores.with(names.len(), ignore_rules(&dir)),
        dir,
        rel: if level.rel.is_empty() {
            name.to_string()
        } else {
            format!("{}/{name}", level.rel)
        },
        names,
    })
}

/// Every regular file under `scope` in the folder at `root`: relative to the folder, forward
/// slashes, sorted. Links are neither listed nor entered, so a loop cannot make it wander, and what
/// a `.gitignore` hides, what begins with a dot and what holds secrets are left out.
///
/// `truncated` is set when a limit stopped it, a folder was too deep to enter or could not be
/// read: a file not in the listing may still exist. `alive` is asked now and then, and a listing
/// whose grant was taken back meanwhile returns nothing at all.
pub fn list(
    root: &Path,
    scope: &str,
    limits: &Limits,
    alive: &dyn Fn() -> bool,
) -> Result<Listing, ListError> {
    let scope = scope_names(scope).ok_or(ListError::Scope)?;
    if scope.len() > limits.max_depth {
        return Err(ListError::Scope);
    }
    let start = descend(root, &scope)?;
    let mut listing = Listing::default();
    let (mut looked, mut bytes) = (0usize, 0usize);
    // Depth first, each folder opened when its turn comes: the folders held open at once are the
    // ones on the way down to where the walk is.
    let mut pending: Vec<(Rc<Level>, String)> = Vec::new();
    let mut next = Some(Rc::new(start));
    'walk: loop {
        let level = match next.take() {
            Some(level) => level,
            None => match pending.pop() {
                None => break,
                Some((parent, name)) => match enter(&parent, &name) {
                    Some(level) => Rc::new(level),
                    None => {
                        // Listed as a folder a moment ago, and not one that can be entered now.
                        listing.truncated = true;
                        continue;
                    }
                },
            },
        };
        if !alive() {
            return Err(ListError::Revoked);
        }
        let Ok((mut entries, complete)) = level.dir.entries(limits.max_entries - looked + 1) else {
            // A folder that can't be read makes the listing incomplete, which a run must know.
            listing.truncated = true;
            continue;
        };
        listing.truncated |= !complete;
        // The order a file system lists in must not decide which files a limit keeps.
        entries.sort_by(|a, b| a.0.cmp(&b.0));
        let mut folders = Vec::new();
        let parent: Option<String> = level.names.last().map(|name| name.iter().collect());
        for (name, kind) in entries {
            looked += 1;
            if looked > limits.max_entries {
                listing.truncated = true;
                break 'walk;
            }
            if kind == Kind::Other || plain_name(&name).is_none() {
                continue;
            }
            if refused(parent.as_deref(), &name).is_some() {
                continue;
            }
            let mut names = level.names.clone();
            names.push(chars(&name));
            if level.ignores.ignored(&names, kind == Kind::Dir) {
                continue;
            }
            if kind == Kind::Dir {
                // As the command line's reader counts it: the folder itself is depth 0.
                if names.len() > limits.max_depth {
                    listing.truncated = true;
                } else {
                    folders.push(name);
                }
                continue;
            }
            let path = if level.rel.is_empty() {
                name
            } else {
                format!("{}/{name}", level.rel)
            };
            if path.len() > MAX_PATH_BYTES {
                listing.truncated = true;
                continue;
            }
            if listing.paths.len() >= limits.max_files
                || bytes + path.len() > limits.max_listing_bytes
            {
                listing.truncated = true;
                break 'walk;
            }
            bytes += path.len();
            listing.paths.push(path);
        }
        // Popped last-in first-out, so reversed to walk them in name order.
        pending.extend(folders.into_iter().rev().map(|name| (level.clone(), name)));
    }
    if !alive() {
        return Err(ListError::Revoked);
    }
    listing.paths.sort();
    Ok(listing)
}

/// Opens the file at `path` under `root`, by the rules above. The error is what a read answers.
pub fn open(root: &Path, path: &str, limits: &Limits) -> Result<fsys::Opened, ReadResult> {
    let names = plain_path(path).ok_or(ReadResult::Outside)?;
    // A file a listing could never have held.
    if names.len() > limits.max_depth + 1 {
        return Err(ReadResult::REFUSED);
    }
    let (file, folders) = names.split_last().expect("a plain path has a name");
    let mut level = descend(root, &[]).map_err(|_| ReadResult::REVOKED)?;
    let mut parent: Option<&str> = None;
    for name in folders {
        if refused(parent, name).is_some() {
            return Err(ReadResult::REFUSED);
        }
        let mut names = level.names.clone();
        names.push(chars(name));
        if level.ignores.ignored(&names, true) {
            return Err(ReadResult::REFUSED);
        }
        let dir = level.dir.open_dir(name).map_err(|why| match why {
            // A file where a folder was asked for is a path that names nothing.
            Refusal::Missing | Refusal::Other => ReadResult::Missing,
            Refusal::Link => ReadResult::Outside,
            Refusal::Offline => ReadResult::OFFLINE,
            Refusal::Io => ReadResult::Unreadable { detail: None },
        })?;
        level = Level {
            ignores: level.ignores.with(names.len(), ignore_rules(&dir)),
            dir,
            rel: String::new(),
            names,
        };
        parent = Some(name);
    }
    if refused(parent, file).is_some() {
        return Err(ReadResult::REFUSED);
    }
    let mut names = level.names.clone();
    names.push(chars(file));
    if level.ignores.ignored(&names, false) {
        return Err(ReadResult::REFUSED);
    }
    level.dir.open_file(file).map_err(|why| match why {
        Refusal::Missing => ReadResult::Missing,
        Refusal::Link => ReadResult::Outside,
        Refusal::Offline => ReadResult::OFFLINE,
        Refusal::Other | Refusal::Io => ReadResult::Unreadable { detail: None },
    })
}

/// The text of the file at `path` under `root`, or why it is not read.
pub fn read(root: &Path, path: &str, limits: &Limits) -> ReadResult {
    let opened = match open(root, path, limits) {
        Ok(opened) => opened,
        Err(why) => return why,
    };
    if opened.len > limits.max_file_bytes {
        return ReadResult::TooLarge;
    }
    // One byte past the cap: a file that grew since it was measured is found out, and never held
    // in memory past the cap however fast it grows.
    let mut bytes = Vec::new();
    if opened
        .file
        .take(limits.max_file_bytes + 1)
        .read_to_end(&mut bytes)
        .is_err()
    {
        return ReadResult::Unreadable { detail: None };
    }
    if bytes.len() as u64 > limits.max_file_bytes {
        return ReadResult::TooLarge;
    }
    if bytes[..bytes.len().min(BINARY_SAMPLE)].contains(&0) {
        return ReadResult::Binary;
    }
    if holds_private_key(&bytes) {
        return ReadResult::REFUSED;
    }
    // As the command line's reader decodes it: bytes that are not UTF-8 become U+FFFD, and a
    // byte-order mark stays where it is, so the same file is the same text to either.
    ReadResult::Ok {
        text: String::from_utf8_lossy(&bytes).into_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use tempfile::{tempdir, TempDir};

    fn write(root: &Path, path: &str, contents: impl AsRef<[u8]>) {
        let path = root.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, contents).unwrap();
    }

    fn source() -> (TempDir, PathBuf) {
        let dir = tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        (dir, root)
    }

    fn listed(root: &Path) -> Listing {
        list(root, "", &LIMITS, &|| true).unwrap()
    }

    fn text(root: &Path, path: &str) -> ReadResult {
        read(root, path, &LIMITS)
    }

    fn ok(text: &str) -> ReadResult {
        ReadResult::Ok {
            text: text.to_string(),
        }
    }

    /// One folder, three readers: this one, the browser's and the command line's. The folder, and
    /// what each must list and answer, is `tests/fixtures/source-reader/tree.json`; the other two
    /// are held to it in `tests/sources/three-readers.test.ts`. The same listing and the same
    /// reads are the same snapshot, whichever of them read the folder.
    #[test]
    fn reads_the_shared_folder_as_every_reader_does() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../tests/fixtures/source-reader/tree.json"
        ))
        .unwrap();
        let (_dir, root) = source();
        for (path, text) in fixture["files"].as_object().unwrap() {
            write(&root, path, text.as_str().unwrap());
        }
        #[cfg(unix)]
        for (path, target) in fixture["links"].as_object().unwrap() {
            std::os::unix::fs::symlink(root.join(target.as_str().unwrap()), root.join(path))
                .unwrap();
        }
        let expected: Vec<&str> = fixture["listed"]
            .as_array()
            .unwrap()
            .iter()
            .map(|path| path.as_str().unwrap())
            .collect();
        let listing = listed(&root);
        assert_eq!(listing.paths, expected);
        assert!(!listing.truncated);
        for (path, expected) in fixture["reads"].as_object().unwrap() {
            assert_eq!(
                &serde_json::to_value(text(&root, path)).unwrap(),
                expected,
                "{path}"
            );
        }
        #[cfg(unix)]
        for path in ["linked.txt", "linked/orders/pom.xml"] {
            assert_eq!(text(&root, path), ReadResult::Outside, "{path}");
        }
    }

    #[test]
    fn lists_regular_files_sorted_with_forward_slashes() {
        let (_dir, root) = source();
        for path in [
            "b.txt",
            "a/z.txt",
            "a/b/c.txt",
            "A.txt",
            "docker-compose.yml",
        ] {
            write(&root, path, "x");
        }
        fs::create_dir(root.join("empty")).unwrap();
        assert_eq!(
            listed(&root),
            Listing {
                paths: vec![
                    "A.txt",
                    "a/b/c.txt",
                    "a/z.txt",
                    "b.txt",
                    "docker-compose.yml"
                ]
                .into_iter()
                .map(str::to_string)
                .collect(),
                truncated: false,
            }
        );
        assert_eq!(text(&root, "a/b/c.txt"), ok("x"));
    }

    #[test]
    fn what_is_never_read_is_neither_listed_nor_readable() {
        let (_dir, root) = source();
        let refused = [
            ".git/HEAD",
            ".git/config",
            ".hg/store",
            ".env",
            ".env.production",
            "config/.env.local",
            "deploy/id_rsa",
            "deploy/server.pem",
            "deploy/tls.key",
            "deploy/release.jks",
            "deploy/store.p12",
            "infra/terraform.tfstate",
            "infra/prod.tfvars",
            "k8s/db-secret.yaml",
            "credentials.json",
            "secrets/db.txt",
            ".npmrc",
            "home/.netrc",
            ".aws/credentials",
            ".docker/config.json",
            ".vscode/settings.json",
            "node_modules/pkg/package.json",
            "app/__pycache__/x.pyc",
            ".hidden",
        ];
        for path in refused {
            write(&root, path, "needle");
        }
        let kept = [
            ".devcontainer/docker-compose.yml",
            ".github/workflows/ci.yml",
            "app/config.json",
            "build/package/Dockerfile",
            "src/CredentialsProvider.java",
        ];
        for path in kept {
            write(&root, path, "needle");
        }
        assert_eq!(listed(&root).paths, kept);
        assert!(!listed(&root).truncated);
        for path in refused {
            assert_eq!(text(&root, path), ReadResult::REFUSED, "{path}");
        }
        for path in kept {
            assert_eq!(text(&root, path), ok("needle"), "{path}");
        }
    }

    #[test]
    fn a_key_is_refused_by_what_it_says_whatever_it_is_called() {
        let (_dir, root) = source();
        write(
            &root,
            "notes.txt",
            "see below\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\n",
        );
        write(
            &root,
            "sa.json",
            "{\"private_key\": \"-----BEGIN PRIVATE KEY-----\\n\"}",
        );
        write(&root, "cert.txt", "-----BEGIN CERTIFICATE-----\n");
        assert_eq!(text(&root, "notes.txt"), ReadResult::REFUSED);
        assert_eq!(text(&root, "sa.json"), ReadResult::REFUSED);
        assert!(matches!(text(&root, "cert.txt"), ReadResult::Ok { .. }));
    }

    #[test]
    fn gitignore_hides_from_a_listing_and_from_a_read_at_every_level() {
        let (_dir, root) = source();
        write(&root, ".gitignore", "target/\n*.log\n/local.yml\n");
        write(
            &root,
            "services/orders/.gitignore",
            "/settings.local.json\nout/\n",
        );
        for path in [
            "target/classes/META-INF/pom.xml",
            "service/target/x.jar",
            "run.log",
            "services/orders/deep/trace.log",
            "local.yml",
            "services/orders/settings.local.json",
            "services/orders/out/a.js",
        ] {
            write(&root, path, "hidden");
            assert_eq!(text(&root, path), ReadResult::REFUSED, "{path}");
        }
        let kept = [
            "pom.xml",
            "services/local.yml",
            "services/orders/pom.xml",
            "services/settings.local.json",
        ];
        for path in kept {
            write(&root, path, "kept");
        }
        assert_eq!(listed(&root).paths, kept);
        assert!(!listed(&root).truncated);
        // A scope below the top still answers to the `.gitignore` above it.
        assert_eq!(
            list(&root, "services/orders", &LIMITS, &|| true)
                .unwrap()
                .paths,
            vec!["services/orders/pom.xml"]
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_gitignore_is_not_read() {
        let (_dir, root) = source();
        let outside = tempdir().unwrap();
        fs::write(outside.path().join("rules"), "*.txt\n").unwrap();
        std::os::unix::fs::symlink(outside.path().join("rules"), root.join(".gitignore")).unwrap();
        write(&root, "a.txt", "x");
        assert_eq!(listed(&root).paths, vec!["a.txt"]);
    }

    #[test]
    fn paths_that_lead_out_are_outside_whatever_their_spelling() {
        let (_dir, root) = source();
        write(&root, "a/file.txt", "safe");
        for path in [
            "/etc/passwd",
            "../outside",
            "a/../../outside",
            "a/../a/file.txt",
            "a/./file.txt",
            "a//file.txt",
            "./a/file.txt",
            "C:/Windows/system.ini",
            "c:file.txt",
            "\\\\host\\share\\x",
            "\\\\?\\C:\\x",
            "a\\file.txt",
            "a/file.txt\0.md",
            "a/file.txt:stream",
            "a/file.txt::$DATA",
            "a/file.txt.",
            "a/file.txt ",
            "a/NUL",
            "",
        ] {
            assert_eq!(text(&root, path), ReadResult::Outside, "{path:?}");
            if !path.is_empty() {
                assert_eq!(
                    list(&root, path, &LIMITS, &|| true).err(),
                    Some(ListError::Scope),
                    "{path:?}"
                );
            }
        }
        assert_eq!(text(&root, "a/file.txt"), ok("safe"));
        assert_eq!(text(&root, "a/absent.txt"), ReadResult::Missing);
        assert_eq!(text(&root, "absent/file.txt"), ReadResult::Missing);
        assert_eq!(text(&root, "a/file.txt/more"), ReadResult::Missing);
        assert_eq!(text(&root, "a"), ReadResult::Unreadable { detail: None });
    }

    #[cfg(unix)]
    #[test]
    fn links_are_not_listed_entered_or_read_and_a_loop_ends() {
        use std::os::unix::fs::symlink;
        let (_dir, root) = source();
        let outside = tempdir().unwrap();
        write(outside.path(), "secret.txt", "outside");
        write(&root, "real/a.txt", "inside");
        symlink(outside.path(), root.join("out")).unwrap();
        symlink(outside.path().join("secret.txt"), root.join("out.txt")).unwrap();
        symlink(root.join("real"), root.join("alias")).unwrap();
        symlink(root.join("real/a.txt"), root.join("alias.txt")).unwrap();
        symlink(&root, root.join("real/loop")).unwrap();
        symlink("../real", root.join("real/again")).unwrap();

        let listing = listed(&root);
        assert_eq!(listing.paths, vec!["real/a.txt"]);
        assert!(!listing.truncated);
        for path in [
            "out/secret.txt",
            "out.txt",
            "alias/a.txt",
            "alias.txt",
            "real/loop/real/a.txt",
            "real/again/a.txt",
        ] {
            assert_eq!(text(&root, path), ReadResult::Outside, "{path}");
        }
        assert_eq!(
            list(&root, "out", &LIMITS, &|| true).err(),
            Some(ListError::Scope)
        );
    }

    #[test]
    fn a_file_past_the_cap_is_too_large_measured_or_grown() {
        let (_dir, root) = source();
        let limits = Limits {
            max_file_bytes: 64,
            ..LIMITS
        };
        write(&root, "at.txt", "x".repeat(64));
        write(&root, "over.txt", "x".repeat(65));
        assert_eq!(read(&root, "at.txt", &limits), ok(&"x".repeat(64)));
        assert_eq!(read(&root, "over.txt", &limits), ReadResult::TooLarge);
        // Measured under the cap, longer by the time it is read: what `take` is for.
        let opened = open(&root, "at.txt", &limits).unwrap();
        write(&root, "at.txt", "x".repeat(4096));
        let mut bytes = Vec::new();
        opened
            .file
            .take(limits.max_file_bytes + 1)
            .read_to_end(&mut bytes)
            .unwrap();
        assert_eq!(bytes.len() as u64, limits.max_file_bytes + 1);
        // The real cap is the one a run has.
        write(&root, "big.bin", vec![b'x'; 2 * 1024 * 1024 + 1]);
        assert_eq!(text(&root, "big.bin"), ReadResult::TooLarge);
    }

    #[test]
    fn binary_is_told_from_text_and_text_that_is_not_utf8_is_still_text() {
        let (_dir, root) = source();
        let mut bytes = vec![b'x'; BINARY_SAMPLE];
        bytes[BINARY_SAMPLE - 1] = 0;
        write(&root, "binary.dat", bytes);
        write(&root, "utf16.txt", [0xff, 0xfe, b'a', 0, b'b', 0]);
        write(&root, "latin1.txt", [b'c', b'a', b'f', 0xe9, b'\n']);
        write(&root, "bom.txt", [0xef, 0xbb, 0xbf, b'a']);
        write(&root, "empty.txt", "");
        assert_eq!(text(&root, "binary.dat"), ReadResult::Binary);
        assert_eq!(text(&root, "utf16.txt"), ReadResult::Binary);
        assert_eq!(text(&root, "latin1.txt"), ok("caf\u{fffd}\n"));
        assert_eq!(text(&root, "bom.txt"), ok("\u{feff}a"));
        assert_eq!(text(&root, "empty.txt"), ok(""));
    }

    #[cfg(unix)]
    #[test]
    fn a_name_that_is_not_text_is_left_out_and_the_rest_still_lists() {
        use std::ffi::OsStr;
        use std::os::unix::ffi::OsStrExt;
        let (_dir, root) = source();
        write(&root, "ok.txt", "x");
        // Not every file system takes such a name; where it does not, there is nothing to hold.
        let odd = root.join(OsStr::from_bytes(b"bad-\xff.txt"));
        if fs::write(&odd, "x").is_err() {
            return;
        }
        let listing = listed(&root);
        assert_eq!(listing.paths, vec!["ok.txt"]);
    }

    #[test]
    fn a_listing_stops_at_its_limits_and_says_so() {
        let (_dir, root) = source();
        for n in 0..12 {
            write(&root, &format!("d{n:02}/f.txt"), "x");
        }
        let few = Limits {
            max_files: 5,
            ..LIMITS
        };
        let listing = list(&root, "", &few, &|| true).unwrap();
        assert!(listing.truncated);
        // The first five by name, on any file system.
        assert_eq!(
            listing.paths,
            (0..5).map(|n| format!("d{n:02}/f.txt")).collect::<Vec<_>>()
        );

        let looked = Limits {
            max_entries: 6,
            ..LIMITS
        };
        let listing = list(&root, "", &looked, &|| true).unwrap();
        assert!(listing.truncated && listing.paths.len() < 12);

        let small = Limits {
            max_listing_bytes: 20,
            ..LIMITS
        };
        let listing = list(&root, "", &small, &|| true).unwrap();
        assert!(listing.truncated);
        assert_eq!(listing.paths.len(), 2);
    }

    #[test]
    fn a_folder_past_the_depth_limit_is_not_entered_and_the_listing_says_so() {
        let (_dir, root) = source();
        let limits = Limits {
            max_depth: 3,
            ..LIMITS
        };
        write(&root, "a/b/c/at.txt", "x");
        write(&root, "a/b/c/d/past.txt", "x");
        let listing = list(&root, "", &limits, &|| true).unwrap();
        assert_eq!(listing.paths, vec!["a/b/c/at.txt"]);
        assert!(listing.truncated);
        assert_eq!(
            read(&root, "a/b/c/d/past.txt", &limits),
            ReadResult::REFUSED
        );
        assert_eq!(read(&root, "a/b/c/at.txt", &limits), ok("x"));
        // The limit a run really has.
        let deep = format!("{}f.txt", "d/".repeat(LIMITS.max_depth + 1));
        write(&root, &deep, "x");
        assert!(listed(&root).truncated);
        assert_eq!(text(&root, &deep), ReadResult::REFUSED);
    }

    #[test]
    fn a_scope_keeps_to_one_folder_and_must_be_one() {
        let (_dir, root) = source();
        write(&root, "services/orders/pom.xml", "x");
        write(&root, "services/billing/pom.xml", "x");
        write(&root, "pom.xml", "x");
        write(&root, ".git/HEAD", "x");
        assert_eq!(
            list(&root, "services/orders", &LIMITS, &|| true)
                .unwrap()
                .paths,
            vec!["services/orders/pom.xml"]
        );
        for scope in [
            "absent",
            "pom.xml",
            ".git",
            "services/../services",
            "/services",
        ] {
            assert_eq!(
                list(&root, scope, &LIMITS, &|| true).err(),
                Some(ListError::Scope),
                "{scope}"
            );
        }
        assert!(scope_allowed("") && scope_allowed("services/orders"));
        for scope in [".git", "a/.env", "node_modules/x", "../x", "/x", "a//b"] {
            assert!(!scope_allowed(scope), "{scope}");
        }
    }

    #[test]
    fn a_folder_that_is_gone_or_replaced_fails_closed() {
        let (dir, root) = source();
        let repo = root.join("repo");
        write(&repo, "a.txt", "first");
        assert_eq!(text(&repo, "a.txt"), ok("first"));
        // Another folder under the same path is read as what is there now.
        fs::remove_dir_all(&repo).unwrap();
        write(&repo, "b.txt", "second");
        assert_eq!(text(&repo, "a.txt"), ReadResult::Missing);
        assert_eq!(listed(&repo).paths, vec!["b.txt"]);
        // Gone.
        fs::remove_dir_all(&repo).unwrap();
        assert_eq!(text(&repo, "b.txt"), ReadResult::REVOKED);
        assert_eq!(
            list(&repo, "", &LIMITS, &|| true).err(),
            Some(ListError::Gone)
        );
        // A file where it was.
        fs::write(&repo, "x").unwrap();
        assert_eq!(text(&repo, "b.txt"), ReadResult::REVOKED);
        fs::remove_file(&repo).unwrap();
        // A link where it was, to a folder that has the file.
        #[cfg(unix)]
        {
            let elsewhere = tempdir().unwrap();
            write(elsewhere.path(), "b.txt", "elsewhere");
            std::os::unix::fs::symlink(elsewhere.path(), &repo).unwrap();
            assert_eq!(text(&repo, "b.txt"), ReadResult::REVOKED);
            assert_eq!(
                list(&repo, "", &LIMITS, &|| true).err(),
                Some(ListError::Gone)
            );
        }
        drop(dir);
    }

    #[test]
    fn a_listing_whose_grant_was_taken_back_returns_nothing() {
        let (_dir, root) = source();
        for n in 0..4 {
            write(&root, &format!("d{n}/f.txt"), "x");
        }
        let asked = std::cell::Cell::new(0);
        let alive = || {
            asked.set(asked.get() + 1);
            asked.get() < 3
        };
        assert_eq!(
            list(&root, "", &LIMITS, &alive).err(),
            Some(ListError::Revoked)
        );
    }

    #[test]
    fn nothing_a_read_answers_carries_a_path_or_content() {
        let (_dir, root) = source();
        write(&root, "a.txt", "x");
        write(&root, ".env", "TOKEN=abc");
        let machine = root.to_string_lossy().to_string();
        for path in ["a.txt/x", ".env", "/etc/passwd", "absent", "../x", "big"] {
            let answer = serde_json::to_string(&text(&root, path)).unwrap();
            assert!(!answer.contains(&machine), "{answer}");
            assert!(
                !answer.contains("TOKEN") && !answer.contains(path) || path == "big",
                "{answer}"
            );
        }
        assert_eq!(
            serde_json::to_value(text(&root, ".env")).unwrap(),
            serde_json::json!({"status": "unreadable", "detail": "refused"})
        );
        assert_eq!(
            serde_json::to_value(text(&root, "a.txt")).unwrap(),
            serde_json::json!({"status": "ok", "text": "x"})
        );
        assert_eq!(
            serde_json::to_value(ReadResult::TooLarge).unwrap(),
            serde_json::json!({"status": "too-large"})
        );
        assert_eq!(
            serde_json::to_value(text(&root, "a")).unwrap(),
            serde_json::json!({"status": "missing"})
        );
    }
}
