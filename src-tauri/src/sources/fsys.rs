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
//!   file reached under another spelling (a different case, another Unicode form). **A read-back
//!   that cannot be had is a refusal**: macOS gives none once a path passes 1,024 bytes, and a
//!   file that deep is not read rather than read unchecked.
//! - **The spelling does not rest on the read-back alone.** A name with any letter outside ASCII
//!   is opened only if its folder lists exactly those bytes (`listed_exactly`). ASCII names need
//!   no such look: every rule about names is blind to ASCII case (`names.rs`, `ignore.rs`), so
//!   another case of the same file is judged the same.
//! - **Windows.** See the top of the Windows half below: it is open-then-verify, and has not been
//!   run.
//! - **Elsewhere on Unix.** `O_NOFOLLOW` at every step and the look in the folder's own listing
//!   for every name, with no read-back.
//!
//! A regular file with more than one name (a hard link) is not read: one of its names may be
//! outside the folder, and nothing about the file says which.
//!
//! A file that lives in a cloud store and is not on the disk (iCloud's dataless files, OneDrive's
//! placeholders) is not opened: reading one makes the system download it.
//!
//! A file's `Meta` (size, times, file number) comes from the look a listing already takes and from
//! the open's own `fstat`: nothing is asked of the file system for it alone. It decides only
//! whether a file's bytes are digested again (`observe.rs`), never what a file is.

use std::fs::File;
use std::path::Path;

/// Why a name was not opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// Nothing is there.
    Missing,
    /// A link, a junction, a file with a second name, or something whose real place is not where
    /// it was asked for (or cannot be told).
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
    /// A link of any kind, a file with more than one name, a device, a pipe, a socket. Never opened.
    Other,
}

/// What the system says of a regular file without reading it: enough to tell that it may have
/// changed. Times are nanoseconds since 1970. Where a platform does not give a field it is 0 on
/// every path that makes one (Windows: `ctime_ns` and `dev`), so two `Meta` of one file compare.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Meta {
    pub len: u64,
    pub mtime_ns: i64,
    pub ctime_ns: i64,
    pub ino: u64,
    pub dev: u64,
}

/// A regular file that was opened, and how long it said it was.
pub struct Opened {
    pub file: File,
    pub len: u64,
    /// As the opened file says it is: `None` where the system would not say.
    pub meta: Option<Meta>,
}

/// A folder's entries, as far as they were read.
pub struct Entries {
    /// The entries whose names are text.
    pub named: Vec<(String, Kind)>,
    /// One for each of `named`, in the same order: a file's `Meta` from the look the listing took,
    /// `None` for anything else, or where the system did not say.
    pub meta: Vec<Option<Meta>>,
    /// Every entry looked at, whatever it is called: a folder of names that are not text is
    /// still a folder that was walked.
    pub seen: usize,
    /// Whether that was all of them.
    pub complete: bool,
}

pub use imp::Dir;

/// `name` as one name and nothing more. Everything below opens by name from a folder already
/// opened, and a name that could step out of it (`..`), stay in it (`.`), carry a path of its own,
/// or mean something else to Windows (a drive or a stream with `:`, a device, a trailing dot or
/// space that is dropped) is not one, whoever passes it.
fn one_name(name: &str) -> Result<&str, Refusal> {
    super::names::plain_name(name).ok_or(Refusal::Missing)
}

/// Opens the folder at `canonical`, which must be where it really is: a folder that was replaced by
/// a link since it was granted is refused.
pub fn open_root(canonical: &Path) -> Result<Dir, Refusal> {
    imp::open_root(canonical)
}

/// Test seam: what the system answers when asked where an open file really is.
#[cfg(test)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum ReadBack {
    /// As the platform answers.
    Real,
    /// It cannot say this time (macOS past 1,024 bytes).
    Fails,
    /// A platform that never says. Only the Unix reader is asked to behave as one; on Windows the
    /// variant would never be built, which `-D warnings` refuses.
    #[cfg(unix)]
    Absent,
}

#[cfg(test)]
thread_local! {
    pub(crate) static READ_BACK: std::cell::Cell<ReadBack> = const { std::cell::Cell::new(ReadBack::Real) };
}

#[cfg(unix)]
mod imp {
    use super::{Entries, Kind, Meta, Opened, Refusal};
    use rustix::fs::{fstat, open, openat, statat, AtFlags, FileType, Mode, OFlags, Stat};
    use rustix::io::Errno;
    use std::fs::File;
    use std::os::fd::OwnedFd;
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

    /// Whether this platform says where an open descriptor really is.
    const SAYS_WHERE: bool = cfg!(any(
        target_vendor = "apple",
        target_os = "linux",
        target_os = "android"
    ));

    /// The path the system has for an open descriptor. `None` when it will not say this time.
    #[cfg(target_vendor = "apple")]
    fn system_path(fd: &OwnedFd) -> Option<PathBuf> {
        use std::os::unix::ffi::OsStringExt;
        let path = rustix::fs::getpath(fd).ok()?;
        Some(PathBuf::from(std::ffi::OsString::from_vec(
            path.into_bytes(),
        )))
    }

    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn system_path(fd: &OwnedFd) -> Option<PathBuf> {
        use std::os::fd::AsRawFd;
        std::fs::read_link(format!("/proc/self/fd/{}", fd.as_raw_fd())).ok()
    }

    #[cfg(not(any(target_vendor = "apple", target_os = "linux", target_os = "android")))]
    fn system_path(_fd: &OwnedFd) -> Option<PathBuf> {
        None
    }

    /// Whether this run reads real paths back: the platform's answer, or a test's.
    fn says_where() -> bool {
        #[cfg(test)]
        if super::READ_BACK.get() == super::ReadBack::Absent {
            return false;
        }
        SAYS_WHERE
    }

    fn real_path(fd: &OwnedFd) -> Option<PathBuf> {
        #[cfg(test)]
        if super::READ_BACK.get() != super::ReadBack::Real {
            return None;
        }
        system_path(fd)
    }

    /// Whether `fd` is at `expected`. Where the system says where a descriptor is, it has to say
    /// so and say exactly that: a read-back that cannot be had is a refusal, never a pass. Where
    /// it never says, the `O_NOFOLLOW` opens that led here and `listed_exactly` are the guarantee.
    fn is_at(fd: &OwnedFd, expected: &Path) -> bool {
        if !says_where() {
            return true;
        }
        real_path(fd).is_some_and(|real| real == expected)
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

    /// The fields of a `stat` that say a file may have changed. Their types differ between
    /// platforms and C libraries, which is what the casts are for.
    #[allow(clippy::unnecessary_cast, clippy::useless_conversion)]
    fn meta_of(stat: &Stat) -> Meta {
        let ns =
            |seconds: i64, nanos: i64| seconds.saturating_mul(1_000_000_000).saturating_add(nanos);
        Meta {
            len: u64::try_from(stat.st_size).unwrap_or(u64::MAX),
            mtime_ns: ns(stat.st_mtime as i64, stat.st_mtime_nsec as i64),
            ctime_ns: ns(stat.st_ctime as i64, stat.st_ctime_nsec as i64),
            ino: stat.st_ino as u64,
            dev: stat.st_dev as u64,
        }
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

        /// Whether this folder lists `name` under exactly these bytes. Asked for a name with any
        /// letter outside ASCII, and for every name where the system does not say where a
        /// descriptor is: a file system that takes one spelling for another (another Unicode
        /// form, a letter that folds to an ASCII one) opens the file all the same, and only the
        /// folder's own listing says what the file is called.
        fn listed_exactly(&self, name: &str) -> bool {
            if name.is_ascii() && says_where() {
                return true;
            }
            let Ok(entries) = rustix::fs::Dir::read_from(&self.fd) else {
                return false;
            };
            entries
                .map_while(Result::ok)
                .any(|entry| entry.file_name().to_bytes() == name.as_bytes())
        }

        #[cfg(test)]
        pub(crate) fn fd_for_tests(&self) -> &OwnedFd {
            &self.fd
        }

        #[cfg(test)]
        pub(crate) fn listed_exactly_for_tests(&self, name: &str) -> bool {
            self.listed_exactly(name)
        }

        pub fn open_dir(&self, name: &str) -> Result<Dir, Refusal> {
            if kind_of(&self.look(name)?) != FileType::Directory {
                return Err(Refusal::Other);
            }
            let fd = openat(&self.fd, name, dir_flags(), Mode::empty()).map_err(refusal)?;
            let path = self.path.join(name);
            if !is_at(&fd, &path) || !self.listed_exactly(name) {
                return Err(Refusal::Link);
            }
            Ok(Dir { fd, path })
        }

        /// `open_dir`, for the one folder a source's own rules hide and `revision.rs` still reads:
        /// `.git`. The same here; on Windows it also takes a folder marked hidden, as `.git` is.
        pub fn open_dir_meta(&self, name: &str) -> Result<Dir, Refusal> {
            self.open_dir(name)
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
            // A second name for the file may be anywhere, outside the folder included.
            if stat.st_nlink > 1 {
                return Err(Refusal::Link);
            }
            if !is_at(&fd, &self.path.join(name)) || !self.listed_exactly(name) {
                return Err(Refusal::Link);
            }
            Ok(Opened {
                file: File::from(fd),
                len: u64::try_from(stat.st_size).unwrap_or(u64::MAX),
                meta: Some(meta_of(&stat)),
            })
        }

        /// Whether anything at all is called `name` here, looked at and not opened: a link, a
        /// folder and a file alike. For names that only say something by being there (`.git`'s
        /// lock files).
        pub fn has(&self, name: &str) -> bool {
            super::one_name(name).is_ok_and(|name| {
                !matches!(
                    statat(&self.fd, name, AtFlags::SYMLINK_NOFOLLOW),
                    Err(Errno::NOENT | Errno::NOTDIR)
                )
            })
        }

        /// Up to `most` entries. A name that is not text is counted and left out: it could not be
        /// sent to the page, or asked for again. A file with more than one name is not a file here.
        pub fn entries(&self, most: usize) -> Result<Entries, Refusal> {
            let mut found = Entries {
                named: Vec::new(),
                meta: Vec::new(),
                seen: 0,
                complete: true,
            };
            for entry in rustix::fs::Dir::read_from(&self.fd).map_err(|_| Refusal::Io)? {
                let entry = entry.map_err(|_| Refusal::Io)?;
                let bytes = entry.file_name().to_bytes();
                if bytes == b"." || bytes == b".." {
                    continue;
                }
                if found.seen == most {
                    found.complete = false;
                    break;
                }
                found.seen += 1;
                let Ok(name) = String::from_utf8(bytes.to_vec()) else {
                    continue;
                };
                let (kind, meta) = match entry.file_type() {
                    FileType::Directory => (Kind::Dir, None),
                    // Looked at, for how many names it has; and for what it is, on a file system
                    // that does not say while listing.
                    FileType::RegularFile | FileType::Unknown => match self.look(&name) {
                        Ok(stat) if kind_of(&stat) == FileType::Directory => (Kind::Dir, None),
                        Ok(stat)
                            if kind_of(&stat) == FileType::RegularFile && stat.st_nlink == 1 =>
                        {
                            (Kind::File, Some(meta_of(&stat)))
                        }
                        _ => (Kind::Other, None),
                    },
                    _ => (Kind::Other, None),
                };
                found.named.push((name, kind));
                found.meta.push(meta);
            }
            Ok(found)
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
/// - **A folder is listed through its own handle** (`GetFileInformationByHandleEx`), never by
///   path, so what is listed is the folder that was opened and verified, whatever its path names
///   by then. After the listing the handle is asked again that it is no link and still where it
///   was; a folder turned into a junction in place while it was held lists nothing.
/// - **It has not been run.** It was written from the documentation on a Mac. It type-checks for
///   `x86_64-pc-windows-msvc`, and its first execution will be this crate's tests on Windows: the
///   ones at the bottom of this file made for it, and `reader.rs` and `mod.rs`, which go through
///   it. Until those have passed, treat every claim here as intended behaviour.
/// - **Not proven even then**, because no test here can show it:
///   - that `GetFinalPathNameByHandleW` (`FILE_NAME_NORMALIZED`) always answers with the long
///     name, so that an 8.3 short name is refused by the comparison (the test for it is skipped
///     on a volume that makes no short names);
///   - what final path a handle opened on `name::$DATA` reports (the name is refused before it
///     gets here, by `one_name`; this is the second line, and it is not shown to hold);
///   - that an ancestor of an open handle cannot be renamed away on every file system. NTFS
///     refuses; SMB shares, ReFS and FAT may not, and there the final-path check is all there is;
///   - which attributes OneDrive and other sync clients put on a file that is not on the disk
///     (`NOT_ON_DISK` is the documented set), and whether refusing every reparse point is too
///     strict for a folder such a client manages;
///   - the cost of holding a folder without `FILE_SHARE_DELETE` while it is walked: for that
///     long it cannot be renamed or removed, and another program that tries (a checkout that
///     removes the folder) is refused by Windows and has to try again.
/// - **A file's `Meta` here is less than elsewhere, and has not been run either.** A listing takes
///   the size, last write time and file id from the folder's own records and an open takes them
///   from the handle (`GetFileInformationByHandle`); neither gives a change time the other does,
///   nor the volume, so `ctime_ns` and `dev` are 0 on both. A file rewritten with the same size and
///   the same last write time, in place, is therefore not digested again until its time moves or
///   the page asks for it (`fresh`). That the record's `FileId` equals the handle's file index on
///   every file system, and that a listing's `EndOfFile` is the size a handle reports, is taken
///   from the documentation and not shown.
#[cfg(windows)]
mod imp {
    use super::{Entries, Kind, Meta, Opened, Refusal};
    use std::ffi::OsString;
    use std::fs::{File, OpenOptions};
    use std::io;
    use std::os::windows::ffi::OsStringExt;
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use std::os::windows::io::AsRawHandle;
    use std::path::{Path, PathBuf};
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, GetFileInformationByHandleEx, GetFinalPathNameByHandleW,
        BY_HANDLE_FILE_INFORMATION, FILE_ID_BOTH_DIR_INFO,
    };

    const FILE_SHARE_READ: u32 = 0x1;
    const FILE_SHARE_WRITE: u32 = 0x2;
    const FILE_SHARE_DELETE: u32 = 0x4;
    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
    const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
    const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
    const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    const FILE_ATTRIBUTE_OFFLINE: u32 = 0x1000;
    const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x0004_0000;
    const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;
    const NOT_ON_DISK: u32 = FILE_ATTRIBUTE_OFFLINE
        | FILE_ATTRIBUTE_RECALL_ON_OPEN
        | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS;
    /// Left out of a listing, as names that begin with a dot are everywhere, and so refused by a
    /// read: a file a listing leaves out is one a read refuses.
    const NOT_SHOWN: u32 = FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM;
    /// `FileIdBothDirectoryInfo` and `FileIdBothDirectoryRestartInfo`: a folder's entries from
    /// where the last call stopped, and from the start.
    const NEXT_ENTRIES: i32 = 10;
    const FIRST_ENTRIES: i32 = 11;
    const ERROR_NO_MORE_FILES: i32 = 18;

    pub struct Dir {
        /// Where this folder really is: checked when it was opened.
        path: PathBuf,
        /// Held open, without sharing delete: the folder cannot be renamed or removed while this
        /// is alive, and its entries are read through it.
        held: File,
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
        #[cfg(test)]
        if super::READ_BACK.get() != super::ReadBack::Real {
            return None;
        }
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

    /// What the system says of an open file's handle. `None` when it will not say.
    fn info(file: &File) -> Option<BY_HANDLE_FILE_INFORMATION> {
        // SAFETY: an all-zero value is a valid one for this plain structure of integers.
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        // SAFETY: the handle is open for the life of `file`, and `info` is ours to write.
        let ok = unsafe { GetFileInformationByHandle(file.as_raw_handle() as _, &mut info) };
        (ok != 0).then_some(info)
    }

    /// A time Windows keeps (100-nanosecond steps since 1601) as nanoseconds since 1970.
    fn unix_ns(ticks: i64) -> i64 {
        const FROM_1601: i64 = 116_444_736_000_000_000;
        ticks.saturating_sub(FROM_1601).saturating_mul(100)
    }

    /// `Meta` from the folder's record of an entry: no change time and no volume, as from a handle.
    fn record_meta(record: &FILE_ID_BOTH_DIR_INFO) -> Meta {
        Meta {
            len: u64::try_from(record.EndOfFile).unwrap_or(0),
            mtime_ns: unix_ns(record.LastWriteTime),
            ctime_ns: 0,
            ino: record.FileId as u64,
            dev: 0,
        }
    }

    /// `Meta` from an open handle's information, laid out as `record_meta` lays a listing's.
    fn handle_meta(info: &BY_HANDLE_FILE_INFORMATION, len: u64) -> Meta {
        let written = (u64::from(info.ftLastWriteTime.dwHighDateTime) << 32)
            | u64::from(info.ftLastWriteTime.dwLowDateTime);
        Meta {
            len,
            mtime_ns: unix_ns(i64::try_from(written).unwrap_or(i64::MAX)),
            ctime_ns: 0,
            ino: (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow),
            dev: 0,
        }
    }

    fn open(path: &Path, share: u32) -> io::Result<File> {
        OpenOptions::new()
            .read(true)
            .share_mode(share)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
    }

    /// The folder at `path`, checked to be a real folder that is where it was asked for. `shown`:
    /// refuse one marked hidden or system, as a listing leaves it out.
    fn open_folder(path: &Path, shown: bool) -> Result<Dir, Refusal> {
        let held = open(path, FILE_SHARE_READ | FILE_SHARE_WRITE).map_err(|e| refusal(&e))?;
        let dir = Dir {
            path: path.to_path_buf(),
            held,
        };
        dir.still_a_folder(shown)?;
        Ok(dir)
    }

    pub fn open_root(canonical: &Path) -> Result<Dir, Refusal> {
        // The folder the person picked is read whatever it is marked: they picked it.
        open_folder(canonical, false)
    }

    impl Dir {
        /// Asked of the held handle: that it is a folder, not a link of any kind, on this disk,
        /// and where it was opened. Asked when it is opened and again after its entries are read.
        fn still_a_folder(&self, shown: bool) -> Result<(), Refusal> {
            let meta = self.held.metadata().map_err(|_| Refusal::Io)?;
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
            if shown && attributes & NOT_SHOWN != 0 {
                return Err(Refusal::Missing);
            }
            if !is_at(&self.held, &self.path) {
                return Err(Refusal::Link);
            }
            Ok(())
        }

        pub fn open_dir(&self, name: &str) -> Result<Dir, Refusal> {
            open_folder(&self.path.join(super::one_name(name)?), true)
        }

        /// `open_dir`, for the one folder a source's own rules hide and `revision.rs` still reads:
        /// `.git`, which Windows marks hidden.
        pub fn open_dir_meta(&self, name: &str) -> Result<Dir, Refusal> {
            open_folder(&self.path.join(super::one_name(name)?), false)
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
            // What a listing leaves out, a read refuses.
            if attributes & NOT_SHOWN != 0 {
                return Err(Refusal::Missing);
            }
            // A second name for the file may be anywhere, outside the folder included.
            let info = info(&file);
            if info.is_none_or(|info| info.nNumberOfLinks > 1) {
                return Err(Refusal::Link);
            }
            if !is_at(&file, &path) {
                return Err(Refusal::Link);
            }
            Ok(Opened {
                meta: info.map(|info| handle_meta(&info, meta.len())),
                len: meta.len(),
                file,
            })
        }

        /// Whether anything at all is called `name` here, looked at and not opened.
        pub fn has(&self, name: &str) -> bool {
            super::one_name(name).is_ok_and(|name| {
                !matches!(
                    std::fs::symlink_metadata(self.path.join(name)),
                    Err(error) if error.kind() == io::ErrorKind::NotFound
                )
            })
        }

        /// Up to `most` entries, read through the held handle. Hidden and system entries are
        /// counted and left out, as names that begin with a dot are everywhere.
        pub fn entries(&self, most: usize) -> Result<Entries, Refusal> {
            let mut found = Entries {
                named: Vec::new(),
                meta: Vec::new(),
                seen: 0,
                complete: true,
            };
            // Words, so that every record in it is aligned as the structure needs.
            let mut buffer = vec![0u64; 8 * 1024];
            let bytes = (buffer.len() * 8) as u32;
            let mut class = FIRST_ENTRIES;
            'reading: loop {
                // SAFETY: the handle is open for the life of `self`, and the buffer is as long as said.
                let ok = unsafe {
                    GetFileInformationByHandleEx(
                        self.held.as_raw_handle() as _,
                        class,
                        buffer.as_mut_ptr().cast(),
                        bytes,
                    )
                };
                if ok == 0 {
                    match io::Error::last_os_error().raw_os_error() {
                        Some(ERROR_NO_MORE_FILES) => break,
                        _ => return Err(Refusal::Io),
                    }
                }
                class = NEXT_ENTRIES;
                let mut offset = 0usize;
                loop {
                    // SAFETY: the system wrote a chain of records into the buffer, each starting
                    // at an aligned offset it gave and each no longer than the buffer; `offset`
                    // is kept inside it below.
                    let record = unsafe {
                        &*buffer
                            .as_ptr()
                            .cast::<u8>()
                            .add(offset)
                            .cast::<FILE_ID_BOTH_DIR_INFO>()
                    };
                    let units = record.FileNameLength as usize / 2;
                    let start = offset + std::mem::offset_of!(FILE_ID_BOTH_DIR_INFO, FileName);
                    if start + units * 2 > bytes as usize {
                        return Err(Refusal::Io);
                    }
                    // SAFETY: the name is `units` 16-bit units from `start`, checked above to lie
                    // inside the buffer; `start` is even, the buffer is of 64-bit words.
                    let wide = unsafe {
                        std::slice::from_raw_parts(
                            buffer.as_ptr().cast::<u8>().add(start).cast::<u16>(),
                            units,
                        )
                    };
                    let attributes = record.FileAttributes;
                    if wide != [u16::from(b'.')] && wide != [u16::from(b'.'); 2] {
                        if found.seen == most {
                            found.complete = false;
                            break 'reading;
                        }
                        found.seen += 1;
                        if let (Ok(name), 0) = (String::from_utf16(wide), attributes & NOT_SHOWN) {
                            let (kind, meta) =
                                if attributes & (FILE_ATTRIBUTE_REPARSE_POINT | NOT_ON_DISK) != 0 {
                                    (Kind::Other, None)
                                } else if attributes & FILE_ATTRIBUTE_DIRECTORY != 0 {
                                    (Kind::Dir, None)
                                } else {
                                    (Kind::File, Some(record_meta(record)))
                                };
                            found.named.push((name, kind));
                            found.meta.push(meta);
                        }
                    }
                    let next = record.NextEntryOffset as usize;
                    if next == 0 {
                        break;
                    }
                    offset += next;
                    if offset + std::mem::size_of::<FILE_ID_BOTH_DIR_INFO>() > bytes as usize {
                        return Err(Refusal::Io);
                    }
                }
            }
            // The folder that was listed has to be, still, the folder that was opened: one made
            // into a junction in place while it was held lists nothing.
            self.still_a_folder(false)?;
            Ok(found)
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

        let Entries {
            named: entries,
            complete,
            ..
        } = opened.entries(100).unwrap();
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
            // What Windows would read as something else is not a name on any platform.
            "C:b",
            "b:s",
            "b::$DATA",
            "b.",
            "b ",
            "NUL",
            "con.txt",
            "b?",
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
        let entries = opened.entries(10).unwrap().named;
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
        let some = opened.entries(3).unwrap();
        assert_eq!((some.named.len(), some.seen, some.complete), (3, 3, false));
        let all = opened.entries(5).unwrap();
        assert_eq!((all.named.len(), all.seen, all.complete), (5, 5, true));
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
        let entries = opened.entries(10).unwrap().named;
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

    /// A hard link gives a file outside the folder a name inside it, with nothing to follow and
    /// nothing about the name to tell (the system reports the name inside). A file with more than
    /// one name is therefore not read, and not listed as a file.
    #[test]
    fn a_file_with_a_second_name_is_neither_opened_nor_listed_as_a_file() {
        let (dir, outside) = (tempdir().unwrap(), tempdir().unwrap());
        let root = root(&dir);
        fs::write(
            outside.path().join("aws-creds.txt"),
            "aws_secret_access_key = OUTSIDE",
        )
        .unwrap();
        fs::write(root.join("own.txt"), "one name").unwrap();
        fs::hard_link(outside.path().join("aws-creds.txt"), root.join("notes.txt")).unwrap();
        // Two names inside the folder are refused the same: nothing says where the other one is.
        fs::write(root.join("a.txt"), "x").unwrap();
        fs::hard_link(root.join("a.txt"), root.join("b.txt")).unwrap();
        let opened = open_root(&root).unwrap();
        for name in ["notes.txt", "a.txt", "b.txt"] {
            assert_eq!(opened.open_file(name).err(), Some(Refusal::Link), "{name}");
        }
        assert!(opened.open_file("own.txt").is_ok());
        let entries = opened.entries(10).unwrap().named;
        let kind = |name: &str| entries.iter().find(|(n, _)| n == name).unwrap().1;
        assert_eq!(kind("own.txt"), Kind::File);
        for name in ["notes.txt", "a.txt", "b.txt"] {
            assert_eq!(kind(name), Kind::Other, "{name}");
        }
    }

    /// Where the system says where an open file is, not being told is a refusal. It was a pass:
    /// macOS answers nothing once a path is past 1,024 bytes, and down there a look-alike name
    /// opened the file it resembled, past every rule about names.
    #[test]
    fn a_read_back_that_cannot_be_had_is_a_refusal() {
        let dir = tempdir().unwrap();
        let root = root(&dir);
        fs::create_dir(root.join("sub")).unwrap();
        fs::write(root.join("sub/a.txt"), "x").unwrap();
        let opened = open_root(&root).unwrap();
        let sub = opened.open_dir("sub").unwrap();
        assert!(sub.open_file("a.txt").is_ok());
        READ_BACK.set(ReadBack::Fails);
        let refused = [
            open_root(&root).err(),
            opened.open_dir("sub").err(),
            sub.open_file("a.txt").err(),
        ];
        READ_BACK.set(ReadBack::Real);
        // On a platform that never says, there is no read-back to fail.
        if cfg!(any(
            target_vendor = "apple",
            target_os = "linux",
            target_os = "android"
        )) {
            assert_eq!(refused, [Some(Refusal::Link); 3]);
        }
    }

    /// The reviewer's case as it is on disk: folders so deep that macOS will not say where they
    /// are. The first one past what the system names is refused, so nothing under it is reached
    /// under any spelling, its own included.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_folder_too_deep_for_the_system_to_say_where_it_is_is_not_entered() {
        let dir = tempdir().unwrap();
        let root = root(&dir);
        let segment = "d".repeat(110);
        let mut at = open_root(&root).unwrap();
        let mut made = root.clone();
        // Made a step at a time from the folder above: the whole path is too long to name.
        for _ in 0..12 {
            rustix::fs::mkdirat(at.fd_for_tests(), &segment, rustix::fs::Mode::RWXU).unwrap();
            made.push(&segment);
            match at.open_dir(&segment) {
                Ok(next) => at = next,
                Err(why) => {
                    assert_eq!(why, Refusal::Link);
                    assert!(
                        made.as_os_str().len() >= 1024,
                        "refused at {} bytes",
                        made.as_os_str().len()
                    );
                    return;
                }
            }
        }
        panic!(
            "a folder {} bytes deep was still opened",
            made.as_os_str().len()
        );
    }

    /// The spelling of a name does not rest on the read-back. On a platform that never says where
    /// a descriptor is, a name is opened only if its folder lists exactly those bytes: a letter
    /// that folds to an ASCII one on this volume is another name, and opens nothing.
    #[test]
    fn a_look_alike_name_is_refused_without_any_read_back() {
        let dir = tempdir().unwrap();
        let root = root(&dir);
        for name in ["server.key", "prod.tfstate", "Notes.txt", "caf\u{e9}.txt"] {
            fs::write(root.join(name), "x").unwrap();
        }
        fs::create_dir(root.join("secrets")).unwrap();
        let opened = open_root(&root).unwrap();
        READ_BACK.set(ReadBack::Absent);
        let look_alikes: Vec<_> = ["server.\u{212a}ey", "prod.tf\u{17f}tate", "cafe\u{301}.txt"]
            .iter()
            .map(|name| (name.to_string(), opened.open_file(name).err()))
            .collect();
        let folder = opened.open_dir("\u{17f}ecrets").err();
        let other_case = opened.open_file("notes.TXT").err();
        let own: Vec<_> = ["server.key", "Notes.txt", "caf\u{e9}.txt"]
            .iter()
            .map(|name| opened.open_file(name).is_ok())
            .collect();
        READ_BACK.set(ReadBack::Real);
        for (name, refused) in look_alikes {
            assert!(refused.is_some(), "{name:?} was opened");
        }
        assert!(folder.is_some());
        // Without a read-back every name is looked for in the folder's listing: another case too.
        assert!(other_case.is_some());
        assert_eq!(own, vec![true, true, true]);
    }

    /// And with the read-back as the platform gives it, a name outside ASCII is still looked for
    /// in the listing, so the two do not stand or fall together.
    #[test]
    fn a_name_outside_ascii_is_looked_for_in_the_folders_own_listing() {
        let dir = tempdir().unwrap();
        let root = root(&dir);
        fs::write(root.join("server.key"), "x").unwrap();
        fs::write(root.join("r\u{e9}sum\u{e9}.txt"), "x").unwrap();
        let opened = open_root(&root).unwrap();
        assert!(!opened.listed_exactly_for_tests("server.\u{212a}ey"));
        assert!(!opened.listed_exactly_for_tests("re\u{301}sume\u{301}.txt"));
        assert!(opened.listed_exactly_for_tests("r\u{e9}sum\u{e9}.txt"));
        assert!(opened.open_file("r\u{e9}sum\u{e9}.txt").is_ok());
    }

    #[test]
    fn names_that_are_not_text_are_counted_though_they_are_not_listed() {
        use std::ffi::OsStr;
        use std::os::unix::ffi::OsStrExt;
        let dir = tempdir().unwrap();
        let root = root(&dir);
        fs::write(root.join("ok.txt"), "x").unwrap();
        // Not every file system takes such a name; where it does not, there is nothing to hold.
        if fs::write(root.join(OsStr::from_bytes(b"bad-\xff.txt")), "x").is_err() {
            return;
        }
        let found = open_root(&root).unwrap().entries(10).unwrap();
        assert_eq!(found.named.len(), 1);
        assert_eq!(found.seen, 2);
        let cut = open_root(&root).unwrap().entries(1).unwrap();
        assert_eq!((cut.seen, cut.complete), (1, false));
    }
}

/// What only Windows can show. None of this has run where it was written: it is here for the
/// Windows job to run, and a failure in it is a finding about the reader above, not about the test.
#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use tempfile::tempdir;

    fn root(dir: &tempfile::TempDir) -> PathBuf {
        dunce::canonicalize(dir.path()).unwrap()
    }

    fn cmd(args: &[&str]) -> Option<String> {
        let output = Command::new("cmd").arg("/C").args(args).output().ok()?;
        output
            .status
            .success()
            .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
    }

    /// A junction at `link` to `target`: a folder that is somewhere else, made without any right
    /// a symbolic link needs.
    fn junction(link: &Path, target: &Path) {
        assert!(
            cmd(&[
                "mklink",
                "/J",
                link.to_str().unwrap(),
                target.to_str().unwrap()
            ])
            .is_some(),
            "mklink /J failed"
        );
    }

    fn names(dir: &Dir) -> Vec<(String, Kind)> {
        let mut found = dir.entries(1000).unwrap().named;
        found.sort_by(|a, b| a.0.cmp(&b.0));
        found
    }

    #[test]
    fn a_folder_is_listed_through_its_handle_with_what_each_entry_is() {
        let dir = tempdir().unwrap();
        let root = root(&dir);
        fs::create_dir(root.join("sub")).unwrap();
        for name in ["a.txt", "b.txt", "c.txt"] {
            fs::write(root.join(name), "x").unwrap();
        }
        let opened = open_root(&root).unwrap();
        assert_eq!(
            names(&opened),
            vec![
                ("a.txt".to_string(), Kind::File),
                ("b.txt".to_string(), Kind::File),
                ("c.txt".to_string(), Kind::File),
                ("sub".to_string(), Kind::Dir),
            ]
        );
        let cut = opened.entries(2).unwrap();
        assert_eq!((cut.named.len(), cut.seen, cut.complete), (2, 2, false));
        // A folder of many entries is read over several calls.
        for n in 0..3000 {
            fs::write(
                root.join("sub")
                    .join(format!("file-with-a-longer-name-{n:05}.txt")),
                "",
            )
            .unwrap();
        }
        let many = opened.open_dir("sub").unwrap().entries(10_000).unwrap();
        assert_eq!((many.named.len(), many.complete), (3000, true));
        assert!(opened
            .open_dir("sub")
            .unwrap()
            .open_file("file-with-a-longer-name-02999.txt")
            .is_ok());
    }

    #[test]
    fn a_junction_is_never_opened_as_a_folder_a_parent_an_ancestor_or_the_root() {
        let (dir, outside) = (tempdir().unwrap(), tempdir().unwrap());
        let (root, outside) = (root(&dir), root(&outside));
        fs::write(outside.join("a.txt"), "outside").unwrap();
        fs::create_dir_all(outside.join("deep/repo")).unwrap();
        fs::write(outside.join("deep/repo/a.txt"), "outside").unwrap();
        fs::create_dir(root.join("real")).unwrap();
        fs::write(root.join("real/a.txt"), "inside").unwrap();
        junction(&root.join("out"), &outside);
        junction(&root.join("in"), &root.join("real"));
        let opened = open_root(&root).unwrap();
        // As a folder, wherever it leads.
        assert_eq!(opened.open_dir("out").err(), Some(Refusal::Link));
        assert_eq!(opened.open_dir("in").err(), Some(Refusal::Link));
        let listed = names(&opened);
        let kind = |name: &str| listed.iter().find(|(n, _)| n == name).unwrap().1;
        assert_eq!(kind("real"), Kind::Dir);
        assert_eq!((kind("out"), kind("in")), (Kind::Other, Kind::Other));
        // As the parent of a file.
        for path in ["out/a.txt", "in/a.txt"] {
            assert!(
                !matches!(
                    crate::sources::reader::read(&root, path, &crate::sources::reader::LIMITS),
                    crate::sources::reader::ReadResult::Ok { .. }
                ),
                "{path}"
            );
        }
        // As an ancestor of the root, and as the root itself: the path given is not where it is.
        assert_eq!(
            open_root(&root.join("out").join("deep").join("repo")).err(),
            Some(Refusal::Link)
        );
        assert_eq!(open_root(&root.join("out")).err(), Some(Refusal::Link));
        assert!(open_root(&outside.join("deep").join("repo")).is_ok());
    }

    /// A folder that is held open and empty, made into a junction to somewhere else while its
    /// entries are read. Whatever the other folder holds is never listed.
    #[test]
    fn an_empty_folder_made_into_a_junction_while_it_is_listed_lists_nothing() {
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::Arc;
        let (dir, outside) = (tempdir().unwrap(), tempdir().unwrap());
        let (root, outside) = (root(&dir), root(&outside));
        fs::write(outside.join("never-listed.txt"), "outside").unwrap();
        fs::create_dir(root.join("sub")).unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let swapper = {
            let (stop, root, outside) = (stop.clone(), root.clone(), outside.clone());
            std::thread::spawn(move || {
                while !stop.load(Ordering::Relaxed) {
                    // Removing the folder fails while it is held; that is the hold doing its work.
                    if fs::remove_dir(root.join("sub")).is_ok() {
                        let _ = cmd(&[
                            "mklink",
                            "/J",
                            root.join("sub").to_str().unwrap(),
                            outside.to_str().unwrap(),
                        ]);
                        std::thread::sleep(std::time::Duration::from_millis(2));
                        let _ = fs::remove_dir(root.join("sub"));
                        let _ = fs::create_dir(root.join("sub"));
                    }
                }
            })
        };
        let opened = open_root(&root).unwrap();
        let until = std::time::Instant::now() + std::time::Duration::from_secs(3);
        let mut listed = 0;
        while std::time::Instant::now() < until {
            let Ok(sub) = opened.open_dir("sub") else {
                continue;
            };
            if let Ok(found) = sub.entries(10) {
                assert!(found.named.is_empty(), "{:?}", found.named);
                listed += 1;
            }
            assert!(sub.open_file("never-listed.txt").is_err());
        }
        stop.store(true, Ordering::Relaxed);
        swapper.join().unwrap();
        assert!(listed > 0, "the folder was never there to list");
    }

    #[test]
    fn a_name_windows_reads_as_something_else_opens_nothing() {
        let dir = tempdir().unwrap();
        let root = root(&dir);
        fs::write(root.join("a.txt"), "x").unwrap();
        fs::create_dir(root.join("sub")).unwrap();
        let opened = open_root(&root).unwrap();
        assert!(opened.open_file("a.txt").is_ok());
        for name in [
            "a.txt::$DATA",
            "a.txt:s",
            "C:a.txt",
            "C:foo",
            "a.txt.",
            "a.txt ",
            "a.txt. .",
            "NUL",
            "nul.txt",
            "CON",
            "COM1",
            "LPT9.txt",
            "..",
            ".",
            "sub\\..\\a.txt",
            "sub/../a.txt",
        ] {
            assert!(opened.open_file(name).is_err(), "{name:?} opened a file");
            assert!(opened.open_dir(name).is_err(), "{name:?} opened a folder");
            assert!(
                opened.open_dir_meta(name).is_err(),
                "{name:?} opened a folder"
            );
        }
        // Another case is another spelling: the file is there, and is not opened under it.
        assert_eq!(opened.open_file("A.TXT").err(), Some(Refusal::Link));
        assert_eq!(opened.open_dir("SUB").err(), Some(Refusal::Link));
    }

    /// The short name Windows keeps for a long one is a second spelling of the file. It is
    /// refused because the handle's final path is the long name. Skipped on a volume that makes
    /// no short names, which is most of them now.
    #[test]
    fn a_short_name_is_not_a_way_to_a_file() {
        let dir = tempdir().unwrap();
        let root = root(&dir);
        let long = "a file with quite a long name.settings.txt";
        fs::write(root.join(long), "x").unwrap();
        let Some(short) = cmd(&[
            "for",
            "%I",
            "in",
            &format!("(\"{}\")", root.join(long).display()),
            "do",
            "@echo",
            "%~nxsI",
        ]) else {
            return;
        };
        let short = short.trim();
        if short.is_empty() || short.eq_ignore_ascii_case(long) || !short.contains('~') {
            return;
        }
        let opened = open_root(&root).unwrap();
        assert!(opened.open_file(long).is_ok());
        assert_eq!(
            opened.open_file(short).err(),
            Some(Refusal::Link),
            "{short}"
        );
    }

    #[test]
    fn what_is_marked_hidden_is_neither_listed_nor_read_and_git_is_still_found() {
        let dir = tempdir().unwrap();
        let root = root(&dir);
        fs::write(root.join("shown.txt"), "x").unwrap();
        fs::write(root.join("hidden.txt"), "x").unwrap();
        fs::create_dir(root.join("hidden-dir")).unwrap();
        fs::write(root.join("hidden-dir").join("a.txt"), "x").unwrap();
        fs::create_dir(root.join(".git")).unwrap();
        fs::write(root.join(".git").join("HEAD"), "ref: refs/heads/main\n").unwrap();
        for name in ["hidden.txt", "hidden-dir", ".git"] {
            assert!(cmd(&["attrib", "+h", root.join(name).to_str().unwrap()]).is_some());
        }
        let opened = open_root(&root).unwrap();
        assert_eq!(names(&opened), vec![("shown.txt".to_string(), Kind::File)]);
        // A file a listing leaves out is one a read refuses.
        assert!(opened.open_file("hidden.txt").is_err());
        assert!(opened.open_dir("hidden-dir").is_err());
        assert!(opened.open_dir(".git").is_err());
        // The one folder that is read although it is hidden, by the one reader that reads it.
        assert!(opened
            .open_dir_meta(".git")
            .unwrap()
            .open_file("HEAD")
            .is_ok());
    }

    #[test]
    fn a_file_with_a_second_name_is_not_read() {
        let (dir, outside) = (tempdir().unwrap(), tempdir().unwrap());
        let (root, outside) = (root(&dir), root(&outside));
        fs::write(outside.join("creds.txt"), "outside").unwrap();
        fs::write(root.join("own.txt"), "x").unwrap();
        if fs::hard_link(outside.join("creds.txt"), root.join("notes.txt")).is_err() {
            return;
        }
        let opened = open_root(&root).unwrap();
        assert_eq!(opened.open_file("notes.txt").err(), Some(Refusal::Link));
        assert!(opened.open_file("own.txt").is_ok());
    }

    #[test]
    fn a_read_back_that_cannot_be_had_is_a_refusal() {
        let dir = tempdir().unwrap();
        let root = root(&dir);
        fs::write(root.join("a.txt"), "x").unwrap();
        let opened = open_root(&root).unwrap();
        READ_BACK.set(ReadBack::Fails);
        let refused = (open_root(&root).err(), opened.open_file("a.txt").err());
        READ_BACK.set(ReadBack::Real);
        assert_eq!(refused, (Some(Refusal::Link), Some(Refusal::Link)));
    }
}
