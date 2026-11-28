//! The only code that touches a connected source's files. A folder is opened once, by the canonical
//! path the person's pick resolved to, and everything below it is reached one name at a time from
//! the folder that was opened before it. Nothing here takes a path with a separator in it.
//!
//! What that buys, on each platform:
//!
//! - **macOS and Linux.** Each name is opened relative to its parent's descriptor with
//!   `O_NOFOLLOW` (`openat`), so a link is never followed at any step, and swapping a folder for a
//!   link between a check and an open changes nothing: there is no path to resolve again. The
//!   real path of what was opened is then read back from the descriptor (`F_GETPATH`,
//!   `/proc/self/fd`) and has to be the parent's own path and the name, exactly. That refuses a
//!   file reached under another spelling (a different case, another Unicode form) and, on macOS,
//!   a hard link the system knows by a path elsewhere.
//! - **Windows.** There is no `openat` in `std`, so a name is opened by path with
//!   `FILE_FLAG_OPEN_REPARSE_POINT` (a link or junction is opened as itself, never through), refused
//!   if it is a reparse point, and its final path read back (`GetFinalPathNameByHandleW`) and held
//!   to the same rule: the verified parent's path and the name, exactly. A folder's handle is kept
//!   open, without sharing delete, while its entries are read, so it cannot be renamed away and
//!   replaced meanwhile. Written from the documentation: it compiles for Windows and has not been
//!   run there.
//! - **Elsewhere on Unix.** `O_NOFOLLOW` at every step, without the read-back.
//!
//! A file that lives in a cloud store and is not on the disk (iCloud's dataless files, OneDrive's
//! placeholders) is not opened: reading one makes the system download it.

use std::fs::File;
use std::path::Path;

/// Why a name was not opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// Nothing is there.
    Missing,
    /// A link, a junction, or something whose real place is not where it was asked for.
    Link,
    /// There, and neither a regular file nor a folder as asked: a device, a pipe, a socket, or a
    /// folder where a file was wanted.
    Other,
    /// Kept in a cloud store and not on this disk.
    Offline,
    /// The file system said no.
    Io,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    File,
    Dir,
    /// A link of any kind, a device, a pipe, a socket. Never opened.
    Other,
}

/// A regular file that was opened, and how long it said it was.
pub struct Opened {
    pub file: File,
    pub len: u64,
}

pub use imp::Dir;

/// `name` as one name and nothing more. Everything below opens by name from a folder already
/// opened, and a name that could step out of it (`..`), stay in it (`.`) or carry a path of its own
/// is not one, whoever passes it.
fn one_name(name: &str) -> Result<&str, Refusal> {
    let one = !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', '\0']);
    one.then_some(name).ok_or(Refusal::Missing)
}

/// Opens the folder at `canonical`, which must be where it really is: a folder that was replaced by
/// a link since it was granted is refused.
pub fn open_root(canonical: &Path) -> Result<Dir, Refusal> {
    imp::open_root(canonical)
}

#[cfg(unix)]
mod imp {
    use super::{Kind, Opened, Refusal};
    use rustix::fs::{fstat, open, openat, statat, AtFlags, FileType, Mode, OFlags, Stat};
    use rustix::io::Errno;
    use std::ffi::OsString;
    use std::fs::File;
    use std::os::fd::OwnedFd;
    use std::os::unix::ffi::OsStringExt;
    use std::path::{Path, PathBuf};

    pub struct Dir {
        fd: OwnedFd,
        /// Where this folder really is: checked when it was opened.
        path: PathBuf,
    }

    fn dir_flags() -> OFlags {
        OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC
    }

    /// `NONBLOCK`, so that a pipe someone put where a file was does not hold the open for ever; it
    /// changes nothing about reading a regular file.
    fn file_flags() -> OFlags {
        OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::NONBLOCK | OFlags::NOCTTY
    }

    fn refusal(error: Errno) -> Refusal {
        match error {
            Errno::NOENT | Errno::NOTDIR => Refusal::Missing,
            // What `O_NOFOLLOW` answers for a link (`MLINK` on some BSDs).
            Errno::LOOP => Refusal::Link,
            _ => Refusal::Io,
        }
    }

    /// The path the system has for an open descriptor, where it will say.
    #[cfg(target_vendor = "apple")]
    fn real_path(fd: &OwnedFd) -> Option<PathBuf> {
        let path = rustix::fs::getpath(fd).ok()?;
        Some(PathBuf::from(OsString::from_vec(path.into_bytes())))
    }

    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn real_path(fd: &OwnedFd) -> Option<PathBuf> {
        use std::os::fd::AsRawFd;
        std::fs::read_link(format!("/proc/self/fd/{}", fd.as_raw_fd())).ok()
    }

    #[cfg(not(any(target_vendor = "apple", target_os = "linux", target_os = "android")))]
    fn real_path(_fd: &OwnedFd) -> Option<PathBuf> {
        None
    }

    /// Whether `fd` is at `expected`. Where the system does not say, the `O_NOFOLLOW` opens that led
    /// here are the whole guarantee.
    fn is_at(fd: &OwnedFd, expected: &Path) -> bool {
        real_path(fd).is_none_or(|real| real == expected)
    }

    /// A file whose content is in a cloud store, not on the disk: reading it downloads it.
    #[cfg(target_vendor = "apple")]
    fn offline(stat: &Stat) -> bool {
        const SF_DATALESS: u32 = 0x4000_0000;
        stat.st_flags & SF_DATALESS != 0
    }

    #[cfg(not(target_vendor = "apple"))]
    fn offline(_stat: &Stat) -> bool {
        false
    }

    fn kind_of(stat: &Stat) -> FileType {
        FileType::from_raw_mode(stat.st_mode)
    }

    pub fn open_root(canonical: &Path) -> Result<Dir, Refusal> {
        let fd = open(canonical, dir_flags(), Mode::empty()).map_err(refusal)?;
        if !is_at(&fd, canonical) {
            return Err(Refusal::Link);
        }
        Ok(Dir {
            fd,
            path: canonical.to_path_buf(),
        })
    }

    impl Dir {
        /// What `name` is, looked at without opening it and without following it: a link is said to
        /// be one before anything is opened, and a file in a cloud store is never opened at all.
        fn look(&self, name: &str) -> Result<Stat, Refusal> {
            let name = super::one_name(name)?;
            let stat = statat(&self.fd, name, AtFlags::SYMLINK_NOFOLLOW).map_err(refusal)?;
            if kind_of(&stat) == FileType::Symlink {
                return Err(Refusal::Link);
            }
            if offline(&stat) {
                return Err(Refusal::Offline);
            }
            Ok(stat)
        }

        pub fn open_dir(&self, name: &str) -> Result<Dir, Refusal> {
            if kind_of(&self.look(name)?) != FileType::Directory {
                return Err(Refusal::Other);
            }
            let fd = openat(&self.fd, name, dir_flags(), Mode::empty()).map_err(refusal)?;
            let path = self.path.join(name);
            if !is_at(&fd, &path) {
                return Err(Refusal::Link);
            }
            Ok(Dir { fd, path })
        }

        pub fn open_file(&self, name: &str) -> Result<Opened, Refusal> {
            if kind_of(&self.look(name)?) != FileType::RegularFile {
                return Err(Refusal::Other);
            }
            let fd = openat(&self.fd, name, file_flags(), Mode::empty()).map_err(refusal)?;
            // Asked again of what was opened: the name may be something else by now.
            let stat = fstat(&fd).map_err(|_| Refusal::Io)?;
            if kind_of(&stat) != FileType::RegularFile {
                return Err(Refusal::Other);
            }
            if offline(&stat) {
                return Err(Refusal::Offline);
            }
            if !is_at(&fd, &self.path.join(name)) {
                return Err(Refusal::Link);
            }
            Ok(Opened {
                file: File::from(fd),
                len: u64::try_from(stat.st_size).unwrap_or(u64::MAX),
            })
        }

        /// Up to `most` entries, and whether that was all of them. A name that is not text is left
        /// out: it could not be sent to the page, or asked for again.
        pub fn entries(&self, most: usize) -> Result<(Vec<(String, Kind)>, bool), Refusal> {
            let mut entries = Vec::new();
            for entry in rustix::fs::Dir::read_from(&self.fd).map_err(|_| Refusal::Io)? {
                let entry = entry.map_err(|_| Refusal::Io)?;
                let bytes = entry.file_name().to_bytes();
                if bytes == b"." || bytes == b".." {
                    continue;
                }
                if entries.len() == most {
                    return Ok((entries, false));
                }
                let Ok(name) = String::from_utf8(bytes.to_vec()) else {
                    continue;
                };
                let kind = match entry.file_type() {
                    FileType::RegularFile => Kind::File,
                    FileType::Directory => Kind::Dir,
                    // A file system that does not say what an entry is while listing it.
                    FileType::Unknown => match self.look(&name).map(|stat| kind_of(&stat)) {
                        Ok(FileType::RegularFile) => Kind::File,
                        Ok(FileType::Directory) => Kind::Dir,
                        _ => Kind::Other,
                    },
                    _ => Kind::Other,
                };
                entries.push((name, kind));
            }
            Ok((entries, true))
        }
    }
}

/// The Windows reader. Read this before trusting it.
///
/// - **It is open-then-verify, and that is weaker than what macOS and Linux get.** There a name
///   is opened from its parent's descriptor with `O_NOFOLLOW`, so there is no second resolution
///   of a path for anyone to interfere with. Here a name is opened by path, and only then is the
///   handle asked where it really is (`GetFinalPathNameByHandleW`) and refused unless that is the
///   verified parent's path and the name, exactly. A folder swapped for a junction at the right
///   moment is therefore opened, and found out, before a byte of it is read; it is not prevented.
/// - **It has not been run.** It was written from the documentation on a Mac. It type-checks for
///   `x86_64-pc-windows-msvc` and its first execution will be this crate's tests on Windows
///   (`reader.rs` and `mod.rs` exercise it; the tests at the bottom of this file are Unix-only).
///   Until that has passed, treat every claim below as intended behaviour.
/// - **Not verified at all:** that a OneDrive placeholder is refused rather than downloaded
///   (`NOT_ON_DISK`), that an 8.3 short name is refused by the final-path comparison, and that
///   refusing every reparse point is not too strict for a folder a sync client manages.
/// - While a folder's entries are read its handle is held without `FILE_SHARE_DELETE`, so the
///   folder cannot be renamed or removed for that long. Another program doing so at that moment
///   (a checkout that removes the folder) is refused by Windows and has to try again.
#[cfg(windows)]
mod imp {
    use super::{Kind, Opened, Refusal};
    use std::ffi::OsString;
    use std::fs::{File, OpenOptions};
    use std::io;
    use std::os::windows::ffi::OsStringExt;
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use std::os::windows::io::AsRawHandle;
    use std::path::{Path, PathBuf};
    use windows_sys::Win32::Storage::FileSystem::GetFinalPathNameByHandleW;

    const FILE_SHARE_READ: u32 = 0x1;
    const FILE_SHARE_WRITE: u32 = 0x2;
    const FILE_SHARE_DELETE: u32 = 0x4;
    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
    const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
    const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    const FILE_ATTRIBUTE_OFFLINE: u32 = 0x1000;
    const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x0004_0000;
    const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;
    const NOT_ON_DISK: u32 = FILE_ATTRIBUTE_OFFLINE
        | FILE_ATTRIBUTE_RECALL_ON_OPEN
        | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS;

    pub struct Dir {
        /// Where this folder really is: checked when it was opened.
        path: PathBuf,
        /// Held open, without sharing delete: the folder cannot be renamed or removed, and so not
        /// replaced by a junction, while this is alive.
        _held: File,
    }

    fn refusal(error: &io::Error) -> Refusal {
        match error.kind() {
            io::ErrorKind::NotFound => Refusal::Missing,
            _ => Refusal::Io,
        }
    }

    /// A path with the `\\?\` Windows puts on a final path taken off, so two spellings of one
    /// place compare equal.
    fn plain(path: &Path) -> String {
        let text = path.to_string_lossy();
        if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
            format!(r"\\{rest}")
        } else if let Some(rest) = text.strip_prefix(r"\\?\") {
            rest.to_string()
        } else {
            text.into_owned()
        }
    }

    /// The path the system has for an open handle, links and short names resolved.
    fn real_path(file: &File) -> Option<PathBuf> {
        let mut buffer = vec![0u16; 1024];
        loop {
            // SAFETY: the handle is open for the life of `file`, and the buffer is as long as said.
            let len = unsafe {
                GetFinalPathNameByHandleW(
                    file.as_raw_handle() as _,
                    buffer.as_mut_ptr(),
                    buffer.len() as u32,
                    0,
                )
            } as usize;
            if len == 0 || len > 40_000 {
                return None;
            }
            if len < buffer.len() {
                buffer.truncate(len);
                return Some(PathBuf::from(OsString::from_wide(&buffer)));
            }
            buffer.resize(len + 1, 0);
        }
    }

    /// Whether `file` is at `expected`, exactly: a handle whose real place cannot be read is not.
    fn is_at(file: &File, expected: &Path) -> bool {
        real_path(file).is_some_and(|real| plain(&real) == plain(expected))
    }

    fn open(path: &Path, share: u32) -> io::Result<File> {
        OpenOptions::new()
            .read(true)
            .share_mode(share)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
    }

    fn open_folder(path: &Path) -> Result<Dir, Refusal> {
        let held = open(path, FILE_SHARE_READ | FILE_SHARE_WRITE).map_err(|e| refusal(&e))?;
        let meta = held.metadata().map_err(|_| Refusal::Io)?;
        let attributes = meta.file_attributes();
        if attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err(Refusal::Link);
        }
        if !meta.is_dir() {
            return Err(Refusal::Other);
        }
        if attributes & NOT_ON_DISK != 0 {
            return Err(Refusal::Offline);
        }
        if !is_at(&held, path) {
            return Err(Refusal::Link);
        }
        Ok(Dir {
            path: path.to_path_buf(),
            _held: held,
        })
    }

    pub fn open_root(canonical: &Path) -> Result<Dir, Refusal> {
        open_folder(canonical)
    }

    impl Dir {
        pub fn open_dir(&self, name: &str) -> Result<Dir, Refusal> {
            open_folder(&self.path.join(super::one_name(name)?))
        }

        pub fn open_file(&self, name: &str) -> Result<Opened, Refusal> {
            let path = self.path.join(super::one_name(name)?);
            // Others may go on editing, renaming and deleting a file that is being read.
            let file = open(
                &path,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            )
            .map_err(|e| refusal(&e))?;
            let meta = file.metadata().map_err(|_| Refusal::Io)?;
            let attributes = meta.file_attributes();
            if attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                return Err(Refusal::Link);
            }
            if !meta.is_file() {
                return Err(Refusal::Other);
            }
            if attributes & NOT_ON_DISK != 0 {
                return Err(Refusal::Offline);
            }
            if !is_at(&file, &path) {
                return Err(Refusal::Link);
            }
            Ok(Opened {
                file,
                len: meta.len(),
            })
        }

        /// Up to `most` entries, and whether that was all of them. Hidden and system entries are
        /// left out, as names that begin with a dot are everywhere.
        pub fn entries(&self, most: usize) -> Result<(Vec<(String, Kind)>, bool), Refusal> {
            let mut entries = Vec::new();
            for entry in std::fs::read_dir(&self.path).map_err(|_| Refusal::Io)? {
                let entry = entry.map_err(|_| Refusal::Io)?;
                if entries.len() == most {
                    return Ok((entries, false));
                }
                let Ok(name) = entry.file_name().into_string() else {
                    continue;
                };
                let Ok(meta) = entry.metadata() else {
                    continue;
                };
                let attributes = meta.file_attributes();
                if attributes & (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM) != 0 {
                    continue;
                }
                let kind = if attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                    Kind::Other
                } else if meta.is_dir() {
                    Kind::Dir
                } else if meta.is_file() {
                    Kind::File
                } else {
                    Kind::Other
                };
                entries.push((name, kind));
            }
            Ok((entries, true))
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::symlink;
    use std::path::PathBuf;
    use tempfile::tempdir;

    fn root(dir: &tempfile::TempDir) -> PathBuf {
        dunce::canonicalize(dir.path()).unwrap()
    }

    #[test]
    fn a_link_is_never_opened_whether_it_points_in_or_out() {
        let (dir, outside) = (tempdir().unwrap(), tempdir().unwrap());
        let root = root(&dir);
        fs::write(outside.path().join("secret.txt"), "outside").unwrap();
        fs::create_dir(root.join("real")).unwrap();
        fs::write(root.join("real/a.txt"), "inside").unwrap();
        symlink(outside.path(), root.join("out-dir")).unwrap();
        symlink(outside.path().join("secret.txt"), root.join("out-file")).unwrap();
        symlink(root.join("real"), root.join("in-dir")).unwrap();
        symlink(root.join("real/a.txt"), root.join("in-file")).unwrap();
        symlink(root.join("nowhere"), root.join("dangling")).unwrap();
        symlink(&root, root.join("loop")).unwrap();

        let opened = open_root(&root).unwrap();
        for name in ["out-dir", "in-dir", "loop", "dangling"] {
            assert_eq!(opened.open_dir(name).err(), Some(Refusal::Link), "{name}");
        }
        for name in ["out-file", "in-file", "dangling"] {
            assert_eq!(opened.open_file(name).err(), Some(Refusal::Link), "{name}");
        }
        assert!(opened.open_dir("real").unwrap().open_file("a.txt").is_ok());
        assert_eq!(opened.open_file("absent").err(), Some(Refusal::Missing));
        assert_eq!(opened.open_file("real").err(), Some(Refusal::Other));
        assert_eq!(
            opened.open_dir("real").unwrap().open_dir("a.txt").err(),
            Some(Refusal::Other)
        );

        let (entries, complete) = opened.entries(100).unwrap();
        assert!(complete);
        let kind = |name: &str| entries.iter().find(|(n, _)| n == name).unwrap().1;
        assert_eq!(kind("real"), Kind::Dir);
        for name in [
            "out-dir", "out-file", "in-dir", "in-file", "dangling", "loop",
        ] {
            assert_eq!(kind(name), Kind::Other, "{name}");
        }
    }

    #[test]
    fn nothing_is_opened_by_anything_but_one_name() {
        let dir = tempdir().unwrap();
        let root = root(&dir);
        fs::create_dir_all(root.join("a/b")).unwrap();
        fs::write(root.join("a/b/c.txt"), "x").unwrap();
        fs::write(root.join("top.txt"), "x").unwrap();
        let a = open_root(&root).unwrap().open_dir("a").unwrap();
        for name in [
            "..",
            ".",
            "",
            "b/c.txt",
            "../top.txt",
            "b/..",
            "/etc",
            "b\\c.txt",
            "b\0",
        ] {
            assert_eq!(a.open_file(name).err(), Some(Refusal::Missing), "{name:?}");
            assert_eq!(a.open_dir(name).err(), Some(Refusal::Missing), "{name:?}");
        }
        assert!(a.open_dir("b").unwrap().open_file("c.txt").is_ok());
    }

    #[test]
    fn a_root_that_became_a_link_is_refused() {
        let (dir, elsewhere) = (tempdir().unwrap(), tempdir().unwrap());
        let root = root(&dir).join("repo");
        fs::create_dir(&root).unwrap();
        assert!(open_root(&root).is_ok());
        fs::remove_dir(&root).unwrap();
        symlink(elsewhere.path(), &root).unwrap();
        // Refused as a link or as no folder at all, by whichever the system notices first.
        assert!(matches!(
            open_root(&root).err(),
            Some(Refusal::Link | Refusal::Missing)
        ));
        fs::remove_file(&root).unwrap();
        assert_eq!(open_root(&root).err(), Some(Refusal::Missing));
    }

    /// The window a check-then-open leaves: the folder is looked at, found to be a folder, and is
    /// a link to somewhere else by the time it is opened. Opening by name from the parent's
    /// descriptor has no such window; this swaps it as fast as it can and asks that nothing from
    /// outside is ever read.
    #[test]
    fn swapping_a_folder_for_a_link_while_it_is_read_never_reads_outside() {
        use std::io::Read;
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::Arc;

        let (dir, outside) = (tempdir().unwrap(), tempdir().unwrap());
        let root = root(&dir);
        fs::write(outside.path().join("a.txt"), "outside").unwrap();
        fs::create_dir(root.join("real")).unwrap();
        fs::write(root.join("real/a.txt"), "inside").unwrap();
        fs::rename(root.join("real"), root.join("sub")).unwrap();

        let stop = Arc::new(AtomicBool::new(false));
        let swapper = {
            let (stop, root, outside) = (stop.clone(), root.clone(), outside.path().to_path_buf());
            std::thread::spawn(move || {
                while !stop.load(Ordering::Relaxed) {
                    let _ = fs::rename(root.join("sub"), root.join("real"));
                    let _ = symlink(&outside, root.join("sub"));
                    let _ = fs::remove_file(root.join("sub"));
                    let _ = fs::rename(root.join("real"), root.join("sub"));
                    // Long enough at its own name that a read gets through now and then.
                    std::thread::sleep(std::time::Duration::from_micros(300));
                }
            })
        };
        let opened = open_root(&root).unwrap();
        let mut read_inside = 0;
        let until = std::time::Instant::now() + std::time::Duration::from_secs(4);
        while read_inside < 200 && std::time::Instant::now() < until {
            let Ok(sub) = opened.open_dir("sub") else {
                continue;
            };
            let Ok(mut file) = sub.open_file("a.txt") else {
                continue;
            };
            let mut text = String::new();
            file.file.read_to_string(&mut text).unwrap();
            assert_eq!(text, "inside");
            read_inside += 1;
        }
        stop.store(true, Ordering::Relaxed);
        swapper.join().unwrap();
        assert!(read_inside > 0, "the folder was never there to read");
    }

    #[test]
    fn a_socket_is_not_a_file() {
        let dir = tempdir().unwrap();
        let root = root(&dir);
        // By the shorter spelling of the folder: a socket's path has little room.
        let _listener = std::os::unix::net::UnixListener::bind(dir.path().join("s")).unwrap();
        let opened = open_root(&root).unwrap();
        assert_eq!(opened.open_file("s").err(), Some(Refusal::Other));
        assert_eq!(opened.open_dir("s").err(), Some(Refusal::Other));
        let (entries, _) = opened.entries(10).unwrap();
        assert_eq!(entries, vec![("s".to_string(), Kind::Other)]);
    }

    #[test]
    fn a_listing_stops_at_what_it_was_asked_for() {
        let dir = tempdir().unwrap();
        let root = root(&dir);
        for n in 0..5 {
            fs::write(root.join(format!("f{n}")), "").unwrap();
        }
        let opened = open_root(&root).unwrap();
        let (entries, complete) = opened.entries(3).unwrap();
        assert_eq!((entries.len(), complete), (3, false));
        let (entries, complete) = opened.entries(5).unwrap();
        assert_eq!((entries.len(), complete), (5, true));
    }

    /// macOS volumes take a name in any case and in either Unicode form. A file is read only
    /// under the spelling its folder lists it by, so neither is a second name for a refused file.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_file_is_opened_only_under_the_spelling_it_is_listed_by() {
        let dir = tempdir().unwrap();
        let root = root(&dir);
        fs::write(root.join("Notes.txt"), "x").unwrap();
        // NFC on disk as written here; the decomposed spelling names the same file.
        fs::write(root.join("caf\u{e9}.txt"), "x").unwrap();
        fs::write(root.join("server.key"), "x").unwrap();
        let opened = open_root(&root).unwrap();
        let (entries, _) = opened.entries(10).unwrap();
        for (name, _) in &entries {
            assert!(opened.open_file(name).is_ok(), "{name}");
        }
        let insensitive = fs::metadata(root.join("notes.TXT")).is_ok();
        if insensitive {
            assert_eq!(opened.open_file("notes.TXT").err(), Some(Refusal::Link));
            // The Kelvin sign is `K` to this file system, and `k` once case is ignored.
            assert_eq!(
                opened.open_file("server.\u{212a}ey").err(),
                Some(Refusal::Link)
            );
        }
        let listed = entries
            .iter()
            .find(|(n, _)| n.starts_with("caf"))
            .unwrap()
            .0
            .clone();
        let other = if listed == "caf\u{e9}.txt" {
            "cafe\u{301}.txt"
        } else {
            "caf\u{e9}.txt"
        };
        if fs::metadata(root.join(other)).is_ok() {
            assert_eq!(opened.open_file(other).err(), Some(Refusal::Link));
        }
    }

    /// A hard link gives a file outside the folder a name inside it, with nothing to follow. macOS
    /// may know the file by its other path, and then it is refused; either way what is read is
    /// only ever a regular file's bytes, and a key in it is refused by what it says (`reader.rs`).
    #[test]
    fn a_hard_link_is_opened_as_the_file_it_is_or_refused_never_followed_elsewhere() {
        let (dir, outside) = (tempdir().unwrap(), tempdir().unwrap());
        let root = root(&dir);
        fs::write(outside.path().join("o.txt"), "linked").unwrap();
        if fs::hard_link(outside.path().join("o.txt"), root.join("in.txt")).is_err() {
            return;
        }
        let opened = open_root(&root).unwrap();
        match opened.open_file("in.txt") {
            Ok(_) | Err(Refusal::Link) => {}
            Err(other) => panic!("{other:?}"),
        }
    }
}
