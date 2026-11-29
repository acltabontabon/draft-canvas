//! Which commit a connected source has checked out, read from the repository's own files. No program
//! is run, Git least of all: starting it in a folder reads that folder's configuration, hooks and
//! includes, and a source is somebody else's folder as far as this code is concerned.
//!
//! This is the one place `.git` is opened, and it opens a handful of named files: `HEAD`, the ref
//! it names (loose, or in `packed-refs`), and, for `commit_presence`, whether an object of a given
//! name is there. Each is reached the way a source's own files are (`fsys.rs`): by name from the
//! folder, never through a link. So a `.git` that is a file (a linked worktree, a submodule) or a
//! link names a repository somewhere else, and is not followed: the commit is then not known.
//! Nothing is read above the connected folder either, so a folder inside a repository, connected
//! on its own, has no commit.
//!
//! Besides the commit, `context` says which line of work the folder is on as a token, never a
//! name: a hash of the ref `HEAD` names, of the commit a detached `HEAD` is at, or `busy` while a
//! checkout, merge, rebase or the like is part way through, which is told from the names Git puts
//! in `.git` for as long as it is (`BUSY_MARKERS`), looked at and never read. A branch's name is
//! read here and nowhere else, and never leaves this file.
//!
//! What is not worked out is whether the working tree is clean. That takes comparing every tracked
//! file with the index, which is Git's own work and not a thing to imitate; and a wrong "clean" is
//! worse than none. `dirty` is therefore never said.

use super::fsys::{self, Dir, Opened, Refusal};
use super::names::{plain_name, plain_path};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::Path;

const HEAD_BYTES: u64 = 1024;
/// The most of `packed-refs` and of HEAD's log that is read. A repository with more is one whose
/// commit is not known, never one that is read without end.
const PACKED_REFS_BYTES: u64 = 16 * 1024 * 1024;
const REFLOG_BYTES: u64 = 16 * 1024 * 1024;
/// The most of one line of either that is held: an object name, a space and a ref's name; or the
/// two object names a log line starts with. A line may be as long as the file, and is never held
/// whole.
const LINE_BYTES: usize = 512;
/// A ref that names a ref that names a ref. Git stops too.
const REF_HOPS: usize = 4;
const MAX_PACKS: usize = 512;
/// A pack index: its magic and version, then how many objects begin with each byte.
const IDX_HEADER: usize = 8 + 256 * 4;

/// What Git leaves in `.git` while it is part way through changing the working tree or the ref
/// `HEAD` names, and removes when it is done: the index or `HEAD` locked, a merge, rebase,
/// cherry-pick, revert or bisect under way. A lock left behind by a Git that was killed reads as
/// busy until someone removes it; whoever waits on this bounds the wait.
pub const BUSY_MARKERS: &[&str] = &[
    "index.lock",
    "HEAD.lock",
    "MERGE_HEAD",
    "rebase-merge",
    "rebase-apply",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "BISECT_LOG",
];

/// Which line of work a folder is on, as far as its own `.git` says (`SourceContext`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ContextKind {
    /// `HEAD` names a ref: the token is of that ref's name, the same whatever commit it is at.
    Branch,
    /// `HEAD` is a commit: the token is of the commit.
    Detached,
    /// No repository Rust reads here (none, a linked worktree, a submodule, a link, refs that
    /// live elsewhere), or a `HEAD` that says neither.
    None,
    /// Git is part way through something (`BUSY_MARKERS`).
    Busy,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Context {
    pub kind: ContextKind,
    /// 32 lowercase hex characters; empty for `none` and `busy`.
    pub token: String,
}

impl Context {
    fn bare(kind: ContextKind) -> Self {
        Self {
            kind,
            token: String::new(),
        }
    }

    fn of(kind: ContextKind, tag: &str, said: &str) -> Self {
        let digest = Sha256::new()
            .chain_update(tag.as_bytes())
            .chain_update([0])
            .chain_update(said.as_bytes())
            .finalize();
        Self {
            kind,
            token: hex32(&digest),
        }
    }
}

/// The first 16 bytes of a digest as 32 lowercase hex characters.
pub fn hex32(digest: &[u8]) -> String {
    use std::fmt::Write;
    digest
        .iter()
        .take(16)
        .fold(String::with_capacity(32), |mut out, byte| {
            let _ = write!(out, "{byte:02x}");
            out
        })
}

/// Which line of work the folder at `root` is on. Never the name of a branch: a token of it.
pub fn context(root: &Path) -> Context {
    let Some(git) = git_dir(root) else {
        return Context::bare(ContextKind::None);
    };
    if BUSY_MARKERS.iter().any(|name| git.has(name)) {
        return Context::bare(ContextKind::Busy);
    }
    let Some(head) = small(&git, "HEAD", HEAD_BYTES) else {
        return Context::bare(ContextKind::None);
    };
    if is_oid(&head) {
        return Context::of(ContextKind::Detached, "commit", &head);
    }
    match head.strip_prefix("ref: ").map(str::trim) {
        Some(name)
            if name.starts_with("refs/") && name.len() <= 255 && plain_path(name).is_some() =>
        {
            Context::of(ContextKind::Branch, "ref", name)
        }
        _ => Context::bare(ContextKind::None),
    }
}

/// Whether a folder holds a commit, as far as can be told without walking its history.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Presence {
    /// An object of that name is in the repository. It may be on no branch any more.
    Contains,
    /// None is, in a repository that holds all of its own history.
    Absent,
    /// It cannot be said: no repository here, a shallow or partial clone, objects borrowed from
    /// another repository, a commit name that is not a whole one, or a history that once had it.
    Unknown,
}

/// A whole object name as Git writes one: 40 hex digits, or 64 in a SHA-256 repository.
pub fn is_oid(text: &str) -> bool {
    matches!(text.len(), 40 | 64) && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// The repository's own folder, when it is a plain one inside the source.
fn git_dir(root: &Path) -> Option<Dir> {
    let git = fsys::open_root(root).ok()?.open_dir_meta(".git").ok()?;
    // A folder whose refs and objects live in another one.
    if !matches!(git.open_file("commondir").err(), Some(Refusal::Missing)) {
        return None;
    }
    Some(git)
}

/// A small text file, or nothing.
fn small(dir: &Dir, name: &str, most: u64) -> Option<String> {
    let opened = dir.open_file(name).ok()?;
    if opened.len > most {
        return None;
    }
    let mut text = String::new();
    opened.file.take(most).read_to_string(&mut text).ok()?;
    Some(text.trim().to_string())
}

/// The file at a `/`-separated path of plain names under `dir`.
fn open_at(dir: &Dir, path: &str) -> Option<Opened> {
    let names = plain_path(path)?;
    let (file, folders) = names.split_last()?;
    let mut held: Option<Dir> = None;
    for folder in folders {
        held = Some(held.as_ref().unwrap_or(dir).open_dir(folder).ok()?);
    }
    held.as_ref().unwrap_or(dir).open_file(file).ok()
}

/// The commit `name` (a ref, `refs/…`) stands for.
fn resolve(git: &Dir, name: &str, hops: usize) -> Option<String> {
    if hops == 0 || !name.starts_with("refs/") || name.len() > 255 {
        return None;
    }
    if let Some(opened) = open_at(git, name) {
        if opened.len > HEAD_BYTES {
            return None;
        }
        let mut text = String::new();
        opened
            .file
            .take(HEAD_BYTES)
            .read_to_string(&mut text)
            .ok()?;
        return said(git, text.trim(), hops);
    }
    let packed = git.open_file("packed-refs").ok()?;
    if packed.len > PACKED_REFS_BYTES {
        return None;
    }
    let mut found = None;
    short_lines(packed.file, PACKED_REFS_BYTES, |line, whole| {
        let Some((oid, packed_name)) = std::str::from_utf8(line)
            .ok()
            .and_then(|line| line.trim_end_matches('\r').split_once(' '))
        else {
            return false;
        };
        if !whole || packed_name != name {
            return false;
        }
        found = is_oid(oid).then(|| oid.to_string());
        true
    });
    found
}

/// Gives `each` the start of every line of `file`, up to `LINE_BYTES` of it, and whether that was
/// the whole line; stops when `each` says so, at the end, or after `most` bytes. Never holds more
/// than a line's start, however long the line is.
fn short_lines(file: File, most: u64, mut each: impl FnMut(&[u8], bool) -> bool) {
    let mut reader = BufReader::new(file.take(most));
    let mut line: Vec<u8> = Vec::with_capacity(LINE_BYTES);
    let mut whole = true;
    loop {
        let Ok(buffer) = reader.fill_buf() else {
            return;
        };
        if buffer.is_empty() {
            if !line.is_empty() {
                each(&line, whole);
            }
            return;
        }
        let newline = buffer.iter().position(|b| *b == b'\n');
        let content = newline.unwrap_or(buffer.len());
        let keep = content.min(LINE_BYTES - line.len());
        line.extend_from_slice(&buffer[..keep]);
        whole &= keep == content;
        reader.consume(content + usize::from(newline.is_some()));
        if newline.is_some() {
            if each(&line, whole) {
                return;
            }
            line.clear();
            whole = true;
        }
    }
}

/// What `HEAD` or a ref says: a commit, or the ref to ask.
fn said(git: &Dir, text: &str, hops: usize) -> Option<String> {
    if is_oid(text) {
        return Some(text.to_string());
    }
    resolve(git, text.strip_prefix("ref: ")?.trim(), hops - 1)
}

/// The commit checked out in the folder at `root`, when it is the top of a repository that keeps
/// its own `.git` folder. `None` for anything else, and for a branch with no commit yet.
pub fn head_commit(root: &Path) -> Option<String> {
    let git = git_dir(root)?;
    said(&git, &small(&git, "HEAD", HEAD_BYTES)?, REF_HOPS + 1)
}

/// Whether `oid` is in a version 2 pack index. `None` when the file is not one that can be read.
fn in_index(opened: Opened, oid: &[u8; 20]) -> Option<bool> {
    let mut file = opened.file;
    let mut head = [0u8; IDX_HEADER];
    file.read_exact(&mut head).ok()?;
    if head[..8] != [0xff, b't', b'O', b'c', 0, 0, 0, 2] {
        return None;
    }
    let fan = |byte: usize| {
        let at = 8 + byte * 4;
        u64::from(u32::from_be_bytes([
            head[at],
            head[at + 1],
            head[at + 2],
            head[at + 3],
        ]))
    };
    let first = usize::from(oid[0]);
    let (mut low, mut high) = (if first == 0 { 0 } else { fan(first - 1) }, fan(first));
    if low > high || high > fan(255) || opened.len < IDX_HEADER as u64 + fan(255) * 20 {
        return None;
    }
    let mut entry = [0u8; 20];
    while low < high {
        let middle = low + (high - low) / 2;
        file.seek(SeekFrom::Start(IDX_HEADER as u64 + middle * 20))
            .ok()?;
        file.read_exact(&mut entry).ok()?;
        match entry.cmp(oid) {
            std::cmp::Ordering::Equal => return Some(true),
            std::cmp::Ordering::Less => low = middle + 1,
            std::cmp::Ordering::Greater => high = middle,
        }
    }
    Some(false)
}

fn bytes_of(oid: &str) -> Option<[u8; 20]> {
    let mut out = [0u8; 20];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(oid.get(i * 2..i * 2 + 2)?, 16).ok()?;
    }
    Some(out)
}

/// Whether HEAD's own log names `commit`: it was checked out here once, whatever became of it.
fn once_here(git: &Dir, commit: &str) -> bool {
    let Some(log) = open_at(git, "logs/HEAD") else {
        return false;
    };
    if log.len > REFLOG_BYTES {
        return true;
    }
    // Each line begins with the commit it left and the commit it reached: all that is looked at.
    let mut named = false;
    short_lines(log.file, REFLOG_BYTES, |line, _| {
        named = line
            .windows(commit.len())
            .any(|part| part == commit.as_bytes());
        named
    });
    named
}

/// Whether the repository at `root` holds `commit`. Looks an object up by name, in the loose
/// objects and in each pack's index; never reads one, and never follows a parent. So `Contains`
/// says the object is there, not that a branch still leads to it.
pub fn commit_presence(root: &Path, commit: &str) -> Presence {
    if !is_oid(commit) {
        return Presence::Unknown;
    }
    let Some(git) = git_dir(root) else {
        return Presence::Unknown;
    };
    let Ok(objects) = git.open_dir("objects") else {
        return Presence::Unknown;
    };
    if objects
        .open_dir(&commit[..2])
        .is_ok_and(|fan| fan.open_file(&commit[2..]).is_ok())
    {
        return Presence::Contains;
    }
    // Packs of a SHA-256 repository are laid out differently and are not read.
    let Some(oid) = (commit.len() == 40).then(|| bytes_of(commit)).flatten() else {
        return Presence::Unknown;
    };
    let mut whole = true;
    match objects.open_dir("pack") {
        Err(Refusal::Missing) => {}
        Err(_) => whole = false,
        Ok(pack) => match pack.entries(MAX_PACKS * 8) {
            Err(_) => whole = false,
            Ok(found) => {
                whole &= found.complete && found.seen == found.named.len();
                let mut indexes = 0;
                for (name, kind) in found.named {
                    // Only a plain name is ever joined onto the folder, and only a regular file
                    // is an index: anything else in there is not Git's, and the answer is not sure.
                    if plain_name(&name).is_none() || kind != fsys::Kind::File {
                        whole &= !name.ends_with(".idx");
                        continue;
                    }
                    // A partial clone: objects it does not have are fetched when asked for.
                    if name.ends_with(".promisor") {
                        whole = false;
                    }
                    if !name.ends_with(".idx") {
                        continue;
                    }
                    indexes += 1;
                    if indexes > MAX_PACKS {
                        whole = false;
                        break;
                    }
                    match pack
                        .open_file(&name)
                        .ok()
                        .and_then(|idx| in_index(idx, &oid))
                    {
                        Some(true) => return Presence::Contains,
                        Some(false) => {}
                        None => whole = false,
                    }
                }
            }
        },
    }
    // Objects borrowed from another repository; a clone cut short; a history that had it once.
    let borrowed = objects
        .open_dir("info")
        .is_ok_and(|info| !matches!(info.open_file("alternates").err(), Some(Refusal::Missing)));
    let shallow = !matches!(git.open_file("shallow").err(), Some(Refusal::Missing));
    if !whole || borrowed || shallow || once_here(&git, commit) {
        return Presence::Unknown;
    }
    Presence::Absent
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use tempfile::{tempdir, TempDir};

    const A: &str = "1111111111111111111111111111111111111111";
    const B: &str = "2222222222222222222222222222222222222222";
    const C: &str = "00aa000000000000000000000000000000000000";
    const D: &str = "ffee000000000000000000000000000000000000";

    fn write(root: &Path, path: &str, contents: impl AsRef<[u8]>) {
        let path = root.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, contents).unwrap();
    }

    fn repo() -> (TempDir, PathBuf) {
        let dir = tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        write(&root, ".git/HEAD", "ref: refs/heads/main\n");
        fs::create_dir_all(root.join(".git/objects/pack")).unwrap();
        (dir, root)
    }

    /// A version 2 pack index holding `oids`: the part a lookup reads, laid out as Git lays it.
    fn index(oids: &[&str]) -> Vec<u8> {
        let mut oids: Vec<[u8; 20]> = oids.iter().map(|oid| bytes_of(oid).unwrap()).collect();
        oids.sort();
        let mut out = vec![0xff, b't', b'O', b'c', 0, 0, 0, 2];
        for byte in 0..=255u8 {
            let count = oids.iter().filter(|oid| oid[0] <= byte).count() as u32;
            out.extend_from_slice(&count.to_be_bytes());
        }
        for oid in &oids {
            out.extend_from_slice(oid);
        }
        out
    }

    #[test]
    fn reads_the_commit_a_branch_or_a_detached_head_is_at() {
        let (_dir, root) = repo();
        assert_eq!(head_commit(&root), None, "a branch with no commit yet");
        write(&root, ".git/refs/heads/main", format!("{A}\n"));
        assert_eq!(head_commit(&root).as_deref(), Some(A));
        write(&root, ".git/HEAD", format!("{B}\n"));
        assert_eq!(head_commit(&root).as_deref(), Some(B));
        write(&root, ".git/HEAD", "ref: refs/heads/feature/deep/name\n");
        write(&root, ".git/refs/heads/feature/deep/name", A);
        assert_eq!(head_commit(&root).as_deref(), Some(A));
    }

    #[test]
    fn reads_a_packed_ref_and_prefers_the_loose_one() {
        let (_dir, root) = repo();
        write(
            &root,
            ".git/packed-refs",
            format!("# pack-refs with: peeled fully-peeled sorted\n{B} refs/heads/other\n{A} refs/heads/main\n^{B}\n"),
        );
        assert_eq!(head_commit(&root).as_deref(), Some(A));
        write(&root, ".git/refs/heads/main", B);
        assert_eq!(head_commit(&root).as_deref(), Some(B));
    }

    #[test]
    fn a_ref_may_name_a_ref_but_not_for_ever() {
        let (_dir, root) = repo();
        write(&root, ".git/refs/heads/main", "ref: refs/heads/next");
        write(&root, ".git/refs/heads/next", A);
        assert_eq!(head_commit(&root).as_deref(), Some(A));
        write(&root, ".git/refs/heads/next", "ref: refs/heads/main");
        assert_eq!(head_commit(&root), None);
    }

    #[test]
    fn nothing_but_a_commit_name_comes_out_of_a_repository() {
        let (_dir, root) = repo();
        let outside = tempdir().unwrap();
        fs::write(outside.path().join("secret"), A).unwrap();
        for head in [
            "ref: ../../outside",
            "ref: /etc/passwd",
            "ref: refs/../../x",
            "ref: refs/heads/../../../x",
            "ref: refs\\heads\\main",
            "ref: refs/heads/a:b",
            "password=hunter2",
            "1111",
            &D.to_uppercase(),
            &format!("{A}{A}"),
            "",
        ] {
            write(&root, ".git/HEAD", head);
            assert_eq!(head_commit(&root), None, "{head:?}");
        }
        write(&root, ".git/HEAD", "ref: refs/heads/main");
        for value in ["not a commit", "ref: refs/heads/main", &"x".repeat(5000)] {
            write(&root, ".git/refs/heads/main", value);
            assert_eq!(head_commit(&root), None, "{value:?}");
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            // A ref, HEAD or the repository's folder that is a link is not followed.
            fs::remove_file(root.join(".git/refs/heads/main")).unwrap();
            symlink(
                outside.path().join("secret"),
                root.join(".git/refs/heads/main"),
            )
            .unwrap();
            assert_eq!(head_commit(&root), None);
            fs::remove_file(root.join(".git/HEAD")).unwrap();
            symlink(outside.path().join("secret"), root.join(".git/HEAD")).unwrap();
            assert_eq!(head_commit(&root), None);
            let other = tempdir().unwrap();
            write(other.path(), "real/HEAD", A);
            let linked = dunce::canonicalize(other.path()).unwrap().join("work");
            fs::create_dir(&linked).unwrap();
            symlink(other.path().join("real"), linked.join(".git")).unwrap();
            assert_eq!(head_commit(&linked), None);
        }
    }

    #[test]
    fn a_worktree_a_submodule_and_a_folder_inside_a_repository_have_no_commit() {
        let (_dir, root) = repo();
        write(&root, ".git/refs/heads/main", A);
        write(&root, "services/orders/pom.xml", "x");
        assert_eq!(head_commit(&root.join("services/orders")), None);
        let work = root.join("work");
        write(
            &work,
            ".git",
            format!("gitdir: {}", root.join(".git").display()),
        );
        assert_eq!(head_commit(&work), None);
        assert_eq!(commit_presence(&work, A), Presence::Unknown);
        // A repository whose refs live in another folder.
        write(&root, ".git/commondir", "../elsewhere");
        assert_eq!(head_commit(&root), None);
        assert_eq!(commit_presence(&root, A), Presence::Unknown);
    }

    #[test]
    fn a_commit_is_found_loose_or_in_a_pack_and_said_absent_only_from_a_whole_repository() {
        let (_dir, root) = repo();
        assert_eq!(commit_presence(&root, A), Presence::Absent);
        write(&root, &format!(".git/objects/{}/{}", &A[..2], &A[2..]), "x");
        assert_eq!(commit_presence(&root, A), Presence::Contains);
        write(&root, ".git/objects/pack/pack-1.idx", index(&[B, C, D]));
        write(&root, ".git/objects/pack/pack-1.pack", "x");
        for oid in [B, C, D] {
            assert_eq!(commit_presence(&root, oid), Presence::Contains, "{oid}");
        }
        let missing = "3333333333333333333333333333333333333333";
        assert_eq!(commit_presence(&root, missing), Presence::Absent);
        assert_eq!(
            commit_presence(&root, "0000000000000000000000000000000000000000"),
            Presence::Absent
        );
        assert_eq!(
            commit_presence(&root, "ffffffffffffffffffffffffffffffffffffffff"),
            Presence::Absent
        );
        // Not a whole name, or not a name at all.
        for commit in [
            "1111111",
            "",
            "../../etc/passwd",
            &D.to_uppercase(),
            &format!("{A}0"),
        ] {
            assert_eq!(
                commit_presence(&root, commit),
                Presence::Unknown,
                "{commit:?}"
            );
        }
        // No repository.
        let plain = tempdir().unwrap();
        assert_eq!(
            commit_presence(&dunce::canonicalize(plain.path()).unwrap(), A),
            Presence::Unknown
        );
    }

    #[test]
    fn absent_is_not_said_of_a_shallow_partial_borrowing_or_rewritten_repository() {
        let missing = "3333333333333333333333333333333333333333";
        for (path, contents) in [
            (".git/shallow", format!("{A}\n")),
            (
                ".git/objects/info/alternates",
                "/elsewhere/objects\n".to_string(),
            ),
            (".git/objects/pack/pack-1.promisor", String::new()),
            (".git/objects/pack/pack-2.idx", "not an index".to_string()),
            (
                ".git/logs/HEAD",
                format!("{A} {missing} A Person <a@example.com> 1700000000 +0000\tcommit: x\n"),
            ),
        ] {
            let (_dir, root) = repo();
            assert_eq!(
                commit_presence(&root, missing),
                Presence::Absent,
                "before {path}"
            );
            write(&root, path, contents);
            assert_eq!(commit_presence(&root, missing), Presence::Unknown, "{path}");
        }
        // A SHA-256 name is looked up among loose objects only.
        let (_dir, root) = repo();
        let long = "4".repeat(64);
        assert_eq!(commit_presence(&root, &long), Presence::Unknown);
        write(&root, &format!(".git/objects/44/{}", &long[2..]), "x");
        assert_eq!(commit_presence(&root, &long), Presence::Contains);
    }

    #[test]
    fn a_damaged_index_is_not_trusted_and_never_read_out_of_bounds() {
        let (_dir, root) = repo();
        let mut cut = index(&[B, C, D]);
        cut.truncate(IDX_HEADER + 20);
        write(&root, ".git/objects/pack/pack-1.idx", cut);
        assert_eq!(commit_presence(&root, D), Presence::Unknown);
        // A table that counts backwards.
        let mut wrong = index(&[B, C, D]);
        wrong[8 + 0x10 * 4..8 + 0x10 * 4 + 4].copy_from_slice(&9u32.to_be_bytes());
        write(&root, ".git/objects/pack/pack-1.idx", wrong);
        assert_eq!(commit_presence(&root, A), Presence::Unknown);
    }

    #[test]
    fn the_line_of_work_is_a_token_of_the_branch_or_the_commit_and_never_its_name() {
        let (_dir, root) = repo();
        let on_main = context(&root);
        assert_eq!(on_main.kind, ContextKind::Branch);
        assert_eq!(on_main.token.len(), 32);
        assert!(on_main
            .token
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
        // The same branch at another commit, or with no commit yet, is the same line of work.
        write(&root, ".git/refs/heads/main", A);
        assert_eq!(context(&root), on_main);
        write(&root, ".git/refs/heads/main", B);
        assert_eq!(context(&root), on_main);
        // Another branch is another token, and no token spells a name.
        write(
            &root,
            ".git/HEAD",
            "ref: refs/heads/feature/checkout-redesign\n",
        );
        let feature = context(&root);
        assert_eq!(feature.kind, ContextKind::Branch);
        assert_ne!(feature.token, on_main.token);
        let told = serde_json::to_string(&feature).unwrap();
        for word in ["feature", "checkout", "redesign", "refs", "main"] {
            assert!(!told.contains(word), "{told}");
        }
        assert_eq!(
            serde_json::to_value(&feature).unwrap()["kind"],
            serde_json::json!("branch")
        );
        // Detached: a token of the commit, not of a ref.
        write(&root, ".git/HEAD", format!("{A}\n"));
        let detached = context(&root);
        assert_eq!(detached.kind, ContextKind::Detached);
        assert!(!detached.token.contains(&A[..8]));
        write(&root, ".git/HEAD", format!("{B}\n"));
        assert_ne!(context(&root).token, detached.token);
        // What is neither is no line of work Rust can name.
        for head in ["ref: ../../x", "ref: refs/heads/../x", "garbage", ""] {
            write(&root, ".git/HEAD", head);
            assert_eq!(context(&root), Context::bare(ContextKind::None), "{head:?}");
        }
    }

    #[test]
    fn a_checkout_merge_or_rebase_part_way_through_is_busy() {
        for marker in BUSY_MARKERS {
            let (_dir, root) = repo();
            write(&root, ".git/refs/heads/main", A);
            assert_eq!(context(&root).kind, ContextKind::Branch, "before {marker}");
            if marker.starts_with("rebase-") {
                fs::create_dir_all(root.join(".git").join(marker)).unwrap();
            } else {
                write(&root, &format!(".git/{marker}"), "");
            }
            let busy = context(&root);
            assert_eq!(busy, Context::bare(ContextKind::Busy), "{marker}");
            assert_eq!(
                serde_json::to_value(&busy).unwrap(),
                serde_json::json!({"kind": "busy", "token": ""})
            );
        }
    }

    #[test]
    fn no_repository_or_one_kept_elsewhere_is_none() {
        let plain = tempdir().unwrap();
        let plain = dunce::canonicalize(plain.path()).unwrap();
        assert_eq!(context(&plain), Context::bare(ContextKind::None));
        let (_dir, root) = repo();
        write(&root, ".git/refs/heads/main", A);
        // A linked worktree's or a submodule's `.git` is a file.
        let work = root.join("work");
        write(
            &work,
            ".git",
            format!("gitdir: {}", root.join(".git").display()),
        );
        assert_eq!(context(&work).kind, ContextKind::None);
        // Refs that live in another folder.
        write(&root, ".git/commondir", "../elsewhere");
        assert_eq!(context(&root).kind, ContextKind::None);
        #[cfg(unix)]
        {
            let other = tempdir().unwrap();
            write(other.path(), "real/HEAD", "ref: refs/heads/main");
            let linked = plain.join("linked");
            fs::create_dir(&linked).unwrap();
            std::os::unix::fs::symlink(other.path().join("real"), linked.join(".git")).unwrap();
            assert_eq!(context(&linked).kind, ContextKind::None);
        }
    }

    #[test]
    fn the_hint_is_spelled_as_the_page_reads_it() {
        assert_eq!(
            serde_json::to_value(Presence::Contains).unwrap(),
            "contains"
        );
        assert_eq!(serde_json::to_value(Presence::Absent).unwrap(), "absent");
        assert_eq!(serde_json::to_value(Presence::Unknown).unwrap(), "unknown");
    }
}
