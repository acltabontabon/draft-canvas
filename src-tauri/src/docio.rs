//! Reading and writing `.draftcanvas` files. Pure functions over paths and bytes, no Tauri types, so
//! everything that can lose a person's work is tested without a window.

use crate::errors::{AppError, Subject, Verb};
use crate::paths::file_name;
use crate::util::{lock, sha256_hex};
use serde::Serialize;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

pub const MAX_DOC_BYTES: u64 = 24 * 1024 * 1024;
// --- stamps ------------------------------------------------------------------------------------

/// Identifies "the file as I last read or wrote it": `v1:<mtime_ns>:<size>:<sha256 of the content>`.
/// The page treats it as opaque and hands it back with the next save.
struct Stamp {
    mtime_ns: u128,
    size: u64,
    hash: String,
}

impl Stamp {
    fn of(meta: &fs::Metadata, bytes: &[u8]) -> Self {
        Self {
            mtime_ns: mtime_ns(meta),
            size: bytes.len() as u64,
            hash: sha256_hex(bytes),
        }
    }

    fn encode(&self) -> String {
        format!("v1:{}:{}:{}", self.mtime_ns, self.size, self.hash)
    }

    fn parse(text: &str) -> Option<Self> {
        let mut parts = text.split(':');
        if parts.next()? != "v1" {
            return None;
        }
        let mtime_ns = parts.next()?.parse().ok()?;
        let size = parts.next()?.parse().ok()?;
        let hash = parts.next()?;
        if parts.next().is_some()
            || hash.len() != 64
            || !hash.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return None;
        }
        Some(Self {
            mtime_ns,
            size,
            hash: hash.to_ascii_lowercase(),
        })
    }
}

fn mtime_ns(meta: &fs::Metadata) -> u128 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

/// Whether the file on disk is still the one `expected` describes. The content is hashed and only the
/// hash decides, so a cloud-sync client touching the mtime is not mistaken for someone else's edit —
/// and an outside edit that kept the same length within the disk's timestamp resolution (1-2 s on
/// exFAT, HFS+ and SMB) is not mistaken for no edit, which let a save silently overwrite it. Only a
/// save pays for this (tens of milliseconds at the 24 MB cap); focus uses `check_stamp`.
pub fn stamp_matches(path: &Path, expected: &str) -> io::Result<bool> {
    let Some(expected) = Stamp::parse(expected) else {
        return Ok(false);
    };
    let meta = match fs::metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e),
    };
    if !meta.is_file() {
        return Ok(false);
    }
    if meta.len() > MAX_DOC_BYTES {
        return Ok(false);
    }
    Ok(sha256_hex(&fs::read(path)?) == expected.hash)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StampCheck {
    Unchanged,
    Changed,
    Missing,
}

/// The cheap check made whenever the window regains focus: no hashing, only mtime and size. A file
/// that can't be compared (unreadable stamp, unreadable file) counts as changed so the page looks again.
pub fn check_stamp(path: &Path, expected: &str) -> StampCheck {
    let meta = match fs::metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return StampCheck::Missing,
        Err(_) => return StampCheck::Changed,
    };
    match Stamp::parse(expected) {
        Some(s) if mtime_ns(&meta) == s.mtime_ns && meta.len() == s.size => StampCheck::Unchanged,
        _ => StampCheck::Changed,
    }
}

// --- reading -----------------------------------------------------------------------------------

pub struct ReadDoc {
    pub text: String,
    pub stamp: String,
}

pub fn read_document(path: &Path) -> Result<ReadDoc, AppError> {
    let (bytes, meta) = read_bounded(path)?;
    let mut text = String::from_utf8(bytes).map_err(|_| AppError::not_a_document(path))?;
    // A byte-order mark (what Notepad and Windows PowerShell 5 put at the front of UTF-8 they save) is
    // not part of the JSON, and `JSON.parse` refuses a document that starts with one. The stamp stays
    // on the bytes as they are on disk, so a save still compares against the real file.
    let stamp = Stamp::of(&meta, text.as_bytes()).encode();
    if text.starts_with('\u{feff}') {
        text.drain(..'\u{feff}'.len_utf8());
    }
    Ok(ReadDoc { text, stamp })
}

/// The stamp of the file as it is now, or `None` when there is none. Taken from the bytes alone, as
/// `stamp_matches` compares them: a file replaced with something that isn't a document is still a
/// change the person can be asked about and overwrite, not an error that stops the save.
pub fn stamp_now(path: &Path) -> Result<Option<String>, AppError> {
    match read_bounded(path) {
        Ok((bytes, meta)) => Ok(Some(Stamp::of(&meta, &bytes).encode())),
        Err(e) if e.kind == crate::errors::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// A file's bytes, refused past the document limit, with its metadata taken after the read so a
/// stamp's mtime belongs to the bytes just read.
fn read_bounded(path: &Path) -> Result<(Vec<u8>, fs::Metadata), AppError> {
    let io_err = |e: io::Error| AppError::from_io(&e, Verb::Open, Subject::Path(path));
    let file = File::open(path).map_err(io_err)?;
    let len = file.metadata().map_err(io_err)?.len();
    if len > MAX_DOC_BYTES {
        return Err(AppError::too_large(path, Verb::Open, MAX_DOC_BYTES));
    }
    let mut bytes = Vec::with_capacity(len as usize);
    // Bounded again on the way in: the file may have grown since the size check.
    (&file)
        .take(MAX_DOC_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(io_err)?;
    if bytes.len() as u64 > MAX_DOC_BYTES {
        return Err(AppError::too_large(path, Verb::Open, MAX_DOC_BYTES));
    }
    let meta = file.metadata().map_err(io_err)?;
    Ok((bytes, meta))
}

// --- writing -----------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WriteOutcome {
    Saved {
        stamp: String,
    },
    /// The file changed (or vanished) since the stamp was taken; nothing was written.
    Conflict,
}

/// Saves `bytes` over `target` without ever leaving a half-written file: a temp file beside the target
/// is written and flushed, then swapped in with a single rename. Whatever goes wrong, the previous
/// contents are still the file's contents. There is deliberately no fallback to a plain overwrite.
/// The bytes are written exactly as given.
pub fn write_atomic(
    target: &Path,
    bytes: &[u8],
    expected_stamp: Option<&str>,
) -> Result<WriteOutcome, AppError> {
    let io_err = |e: io::Error| AppError::from_io(&e, Verb::Save, Subject::Path(target));
    // The editor's save and an agent's background write can reach the same file at once. Without one
    // lock across the check and the swap, both could pass the check against the same stamp and the
    // later swap would silently replace the earlier one's content. Another app writing the file is
    // still only caught by the check itself. The lock is the file's own: one lock for every file made
    // a ⌘S wait behind a 500 MB export to a slow drive.
    let file_lock = writing_lock(target);
    let _writing = lock(&file_lock);
    // Asked first so that a file already known to have changed costs no temp file. This is not the
    // check that decides: writing the temp file takes as long as the disk takes (up to 24 MB,
    // flushed), and what another program writes meanwhile is asked about again right before the
    // swap (`guard_original`).
    if let Some(expected) = expected_stamp {
        if !stamp_matches(target, expected).map_err(io_err)? {
            return Ok(WriteOutcome::Conflict);
        }
    }
    let real = match write_held(target, bytes, expected_stamp) {
        Ok(real) => real,
        // A save that knows what it expects to replace hears about a change as it would from the
        // stamp check: the page then offers what it offers for any outside edit.
        Err(e) if expected_stamp.is_some() && e.reason.as_deref() == Some(CHANGED_WHILE_SAVING) => {
            return Ok(WriteOutcome::Conflict)
        }
        Err(e) => return Err(e),
    };
    let stamp = stamp_after_write(&real, bytes).map_err(io_err)?;
    Ok(WriteOutcome::Saved { stamp })
}

/// `write_unconditional` for a file whose stamp nobody keeps (an export): the stamp hashes every
/// byte written, which for a 500 MB export was a second pass over it for nothing.
pub fn write_unstamped(target: &Path, bytes: &[u8]) -> Result<(), AppError> {
    let file_lock = writing_lock(target);
    let _writing = lock(&file_lock);
    write_held(target, bytes, None).map(drop)
}

/// `write_unstamped` for a file that is never written *through*: the temp file is renamed onto
/// `target` itself, so if a symlink appeared there since the caller looked, it is the link that gets
/// replaced and the file it pointed at is left alone. For a generated file (a docs image) whose
/// place is decided by the app, not a file the person picked and may have linked on purpose.
pub fn write_in_place(target: &Path, bytes: &[u8]) -> Result<(), AppError> {
    let io_err = |e: io::Error| AppError::from_io(&e, Verb::Save, Subject::Path(target));
    let file_lock = writing_lock(target);
    let _writing = lock(&file_lock);
    let is_link = fs::symlink_metadata(target)
        .map(|meta| meta.file_type().is_symlink())
        .unwrap_or(false);
    if !is_link {
        if let Some(block) = write_block(target) {
            return Err(match block {
                WriteBlock::ReadOnly => AppError::read_only(target),
                WriteBlock::Denied(e) => io_err(e),
            });
        }
    }
    replace_contents(target, bytes, Kind::User, true).map_err(|e| save_error(target, &e))
}

/// The swap itself, under `target`'s writing lock. Returns the path actually written. `expected`:
/// the stamp of the file this write means to replace, when it means one in particular.
fn write_held(target: &Path, bytes: &[u8], expected: Option<&str>) -> Result<PathBuf, AppError> {
    let io_err = |e: io::Error| AppError::from_io(&e, Verb::Save, Subject::Path(target));
    // A symlinked document is written through: the link stays a link and the real file is replaced.
    let real = resolve_through_symlink(target).map_err(io_err)?;
    if let Some(block) = write_block(&real) {
        return Err(match block {
            WriteBlock::ReadOnly => AppError::read_only(target),
            WriteBlock::Denied(e) => io_err(e),
        });
    }
    replace_contents_in(&real, bytes, Kind::User, true, true, expected)
        .map_err(|e| save_error(target, &e))?;
    Ok(real)
}

/// The lock `write_atomic` holds for one file, found by its real path so a symlink and its target, or
/// two spellings of one name on a case-insensitive disk, share it.
fn writing_lock(target: &Path) -> std::sync::Arc<Mutex<()>> {
    use std::collections::HashMap;
    use std::sync::{Arc, Weak};
    static LOCKS: Mutex<Option<HashMap<PathBuf, Weak<Mutex<()>>>>> = Mutex::new(None);
    let key = dunce::canonicalize(target).unwrap_or_else(|_| target.to_path_buf());
    let mut locks = lock(&LOCKS);
    let locks = locks.get_or_insert_with(HashMap::new);
    if let Some(held) = locks.get(&key).and_then(Weak::upgrade) {
        return held;
    }
    // Only files being written right now keep an entry alive.
    locks.retain(|_, weak| weak.strong_count() > 0);
    let fresh = Arc::new(Mutex::new(()));
    locks.insert(key, Arc::downgrade(&fresh));
    fresh
}

/// Writes `bytes` over `target` (or creates it) with no conflict check, for a file the person just
/// chose in a save dialog that already asked about replacing it. Returns the new stamp.
pub fn write_unconditional(target: &Path, bytes: &[u8]) -> Result<String, AppError> {
    match write_atomic(target, bytes, None)? {
        WriteOutcome::Saved { stamp } => Ok(stamp),
        // Only a stamp can produce a conflict, and none was given.
        WriteOutcome::Conflict => Err(AppError::internal()),
    }
}

/// A document that couldn't be opened again shouldn't be saved: the same cap as reading.
pub fn ensure_document_size(len: usize) -> Result<(), AppError> {
    if len as u64 > MAX_DOC_BYTES {
        return Err(AppError::new(
            crate::errors::ErrorKind::TooLarge,
            format!(
                "This canvas is too large for Draft Canvas to save (the limit is {} MB).",
                MAX_DOC_BYTES / (1024 * 1024)
            ),
        ));
    }
    Ok(())
}

/// Creates a document that must not exist yet (the Untitled canvas in a project folder).
pub fn create_new_atomic(target: &Path, bytes: &[u8]) -> Result<String, AppError> {
    let io_err = |e: io::Error| AppError::from_io(&e, Verb::Save, Subject::Path(target));
    if fs::symlink_metadata(target).is_ok() {
        return Err(AppError::already_exists(target));
    }
    replace_contents(target, bytes, Kind::User, false).map_err(|e| save_error(target, &e))?;
    stamp_after_write(target, bytes).map_err(io_err)
}

/// Renames `old` to `new` in place: a person-driven "Rename file…", not a move. `new` must not already
/// exist as a *different* file — a rename never silently replaces another document. The one exception is
/// a change of case only (`Plan.draftcanvas` -> `plan.draftcanvas`): on a case-insensitive filesystem
/// (the default on macOS and on Windows) `old` and `new` name the same file, so a plain `fs::rename` can
/// silently no-op there; renaming through a temporary sibling name forces the change through everywhere.
pub fn rename_atomic(old: &Path, new: &Path) -> Result<(), AppError> {
    // Under `old`'s writing lock, like a save: an agent's write landing between the link and the
    // remove of `rename_no_replace` replaced the old name just before it was deleted, losing the edit
    // while the agent was told it was saved.
    let file_lock = writing_lock(old);
    let _writing = lock(&file_lock);
    rename_held(old, new)
}

fn rename_held(old: &Path, new: &Path) -> Result<(), AppError> {
    let io_err = |e: io::Error| AppError::from_io(&e, Verb::Save, Subject::Path(new));
    if old == new {
        return Ok(());
    }
    // Whether `new` already exists is decided by canonicalizing both sides, not by comparing strings: on
    // a case-insensitive filesystem `new` resolving to the same real entry as `old` is the rename's own
    // target, not a collision, however the two names differ in case.
    let same_entry = dunce::canonicalize(old)
        .ok()
        .zip(dunce::canonicalize(new).ok())
        .is_some_and(|(a, b)| a == b);
    if !same_entry && fs::symlink_metadata(new).is_ok() {
        return Err(AppError::already_exists(new));
    }
    if paths_equal_ignoring_case(old, new) {
        // A plain rename can silently no-op when only the case differs, on a filesystem that ignores it
        // (the default on macOS and Windows); hopping through a temporary sibling name forces it through.
        let hop = temp_path(new.parent().unwrap_or(Path::new(".")), new);
        fs::rename(old, &hop).map_err(io_err)?;
        if let Err(e) = fs::rename(&hop, new) {
            // Left at the hop's temporary name the document would vanish from the person's folder
            // (and from Home, which skips our temp files): put it back where it was.
            let _ = fs::rename(&hop, old);
            return Err(io_err(e));
        }
    } else {
        match rename_no_replace(old, new) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                return Err(AppError::already_exists(new))
            }
            Err(e) => return Err(io_err(e)),
        }
    }
    if let Some(dir) = new.parent().filter(|p| !p.as_os_str().is_empty()) {
        sync_dir(dir);
    }
    Ok(())
}

/// "Move to Project…": moves `old` into another folder as `new`. The same promise as `rename_atomic`
/// (never replaces a different file), but the folder may sit on another volume (a project on an
/// external drive) where no rename reaches. There the document is copied and made durable first, and
/// only then is the original removed, so a failure part-way leaves it where it was.
pub fn move_atomic(old: &Path, new: &Path) -> Result<(), AppError> {
    // Held for the same reason as `rename_atomic`.
    let file_lock = writing_lock(old);
    let _writing = lock(&file_lock);
    if old.parent() == new.parent() {
        return rename_held(old, new);
    }
    if fs::symlink_metadata(new).is_ok() {
        return Err(AppError::already_exists(new));
    }
    match rename_no_replace(old, new) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
            return Err(AppError::already_exists(new))
        }
        Err(e) if crosses_devices(&e) => copy_then_remove(old, new)?,
        Err(e) => return Err(AppError::from_io(&e, Verb::Save, Subject::Path(new))),
    }
    for dir in [old.parent(), new.parent()]
        .into_iter()
        .flatten()
        .filter(|p| !p.as_os_str().is_empty())
    {
        sync_dir(dir);
    }
    Ok(())
}

fn crosses_devices(e: &io::Error) -> bool {
    // EXDEV is 18 on Linux and macOS; Windows says ERROR_NOT_SAME_DEVICE (17).
    const CROSS_DEVICE: i32 = if cfg!(windows) { 17 } else { 18 };
    e.kind() == io::ErrorKind::CrossesDevices || e.raw_os_error() == Some(CROSS_DEVICE)
}

fn copy_then_remove(old: &Path, new: &Path) -> Result<(), AppError> {
    let io_err = |e: io::Error| AppError::from_io(&e, Verb::Open, Subject::Path(old));
    let file = File::open(old).map_err(io_err)?;
    let mut bytes = Vec::new();
    // Bounded like `read_document`: the file may have grown since the move was granted.
    (&file)
        .take(MAX_DOC_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(io_err)?;
    if bytes.len() as u64 > MAX_DOC_BYTES {
        return Err(AppError::too_large(old, Verb::Open, MAX_DOC_BYTES));
    }
    create_new_atomic(new, &bytes)?;
    // A plain create gets default permissions, so a private document would turn world-readable on
    // the other volume.
    if let Ok(meta) = file.metadata() {
        let _ = fs::set_permissions(new, meta.permissions());
    }
    if let Err(e) = fs::remove_file(old) {
        // Kept in both places the person would find two copies with no word of which is current.
        let _ = fs::remove_file(new);
        return Err(AppError::from_io(&e, Verb::Save, Subject::Path(old)));
    }
    Ok(())
}

/// Moves `old` to `new`, failing with `AlreadyExists` rather than replacing a file that appeared at
/// `new` after it was checked for — an agent's create picks a free name in the same folder, and a
/// plain `rename` silently replaced that file with this one.
#[cfg(not(windows))]
fn rename_no_replace(old: &Path, new: &Path) -> io::Result<()> {
    // The same atomic claim `install` makes: a hard link to a taken name fails.
    match fs::hard_link(old, new) {
        Ok(()) => fs::remove_file(old).inspect_err(|_| {
            let _ = fs::remove_file(new);
        }),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Err(e),
        // A filesystem without hard links: the check already made is the best available there.
        Err(_) if fs::symlink_metadata(new).is_ok() => {
            Err(io::Error::from(io::ErrorKind::AlreadyExists))
        }
        Err(_) => fs::rename(old, new),
    }
}

/// `path` as the NUL-terminated wide string the raw Win32 file calls below take. std's own file calls
/// add the verbatim `\\?\` prefix themselves once a path nears the legacy 260-character limit, and these
/// calls must be given it: without it a document about 240 characters deep was written to its temp
/// file fine, then the swap failed with "path not found" because the temp file's longer name crossed
/// the limit. Same threshold and prefixes as std's: shorter paths are passed exactly as they were.
#[cfg(windows)]
fn win32_path(path: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    const LEGACY_MAX_PATH: usize = 248;
    const SEP: u16 = b'\\' as u16;
    const COLON: u16 = b':' as u16;
    const QUERY: u16 = b'?' as u16;
    const DOT: u16 = b'.' as u16;
    const VERBATIM: [u16; 4] = [SEP, SEP, QUERY, SEP];
    const UNC: [u16; 8] = [
        SEP,
        SEP,
        QUERY,
        SEP,
        b'U' as u16,
        b'N' as u16,
        b'C' as u16,
        SEP,
    ];
    let wide = |p: &Path| -> Vec<u16> { p.as_os_str().encode_wide().collect() };
    let mut out = wide(path);
    if out.len() >= LEGACY_MAX_PATH && !out.starts_with(&VERBATIM) {
        // `absolute` is GetFullPathNameW: separators unified and `.`/`..` resolved, which a verbatim
        // path no longer does for itself.
        if let Ok(absolute) = std::path::absolute(path) {
            let absolute = wide(&absolute);
            out = match absolute.as_slice() {
                [_, COLON, SEP, ..] => [&VERBATIM[..], &absolute].concat(),
                // Already verbatim, or a device path: as it is.
                [SEP, SEP, QUERY | DOT, SEP, ..] => absolute,
                [SEP, SEP, rest @ ..] => [&UNC[..], rest].concat(),
                _ => absolute,
            };
        }
    }
    out.push(0);
    out
}

#[cfg(windows)]
fn rename_no_replace(old: &Path, new: &Path) -> io::Result<()> {
    use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH};
    const ERROR_FILE_EXISTS: i32 = 80;
    const ERROR_ALREADY_EXISTS: i32 = 183;
    let (old_w, new_w) = (win32_path(old), win32_path(new));
    // Without MOVEFILE_REPLACE_EXISTING the move fails when the name is taken.
    // SAFETY: both buffers are NUL-terminated and outlive the call.
    if unsafe { MoveFileExW(old_w.as_ptr(), new_w.as_ptr(), MOVEFILE_WRITE_THROUGH) } != 0 {
        return Ok(());
    }
    let err = io::Error::last_os_error();
    match err.raw_os_error() {
        Some(ERROR_FILE_EXISTS | ERROR_ALREADY_EXISTS) => {
            Err(io::Error::from(io::ErrorKind::AlreadyExists))
        }
        _ => Err(err),
    }
}

fn paths_equal_ignoring_case(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

/// Writes one of the app's own files (settings, recents, recovery copies): same atomic swap, but
/// private to the account, and `subject` words a failure without exposing an internal file name.
pub fn write_private(target: &Path, bytes: &[u8], subject: Subject<'_>) -> Result<(), AppError> {
    replace_contents(target, bytes, Kind::Private, true)
        .map_err(|e| AppError::from_io(&e, Verb::Save, subject))
}

/// `write_private` for callers that word their own failure (`originals::keep`).
pub(crate) fn write_private_io(target: &Path, bytes: &[u8]) -> io::Result<()> {
    replace_contents(target, bytes, Kind::Private, true)
}

/// `write_private` for files that live in one folder and are written one after the other (a recovery
/// copy and its label): each is swapped in as usual, and the folder is flushed once at the end rather
/// than after each. A crash before that flush can keep any one of the swaps without the others, so a
/// caller must already cope with the files disagreeing.
pub fn write_private_together(
    dir: &Path,
    files: &[(&Path, &[u8])],
    subject: Subject<'_>,
) -> Result<(), AppError> {
    for (target, bytes) in files {
        replace_contents_in(target, bytes, Kind::Private, true, false, None)
            .map_err(|e| AppError::from_io(&e, Verb::Save, subject))?;
    }
    sync_dir(dir);
    Ok(())
}

/// Whether the person may not save over this file. Feeds `OpenedDoc.readOnly` as well as the save path.
pub fn is_read_only(path: &Path) -> bool {
    write_block(path).is_some()
}

enum WriteBlock {
    ReadOnly,
    Denied(io::Error),
}

/// Replacing a file needs write access to its *folder*, not to the file, so a plain atomic save would
/// happily overwrite a read-only file. The file's own writability is checked first.
fn write_block(path: &Path) -> Option<WriteBlock> {
    let meta = fs::metadata(path).ok()?;
    if meta.permissions().readonly() {
        return Some(WriteBlock::ReadOnly);
    }
    denied_to_this_account(path).map(WriteBlock::Denied)
}

/// A file owned by someone else can look writable (mode 0644) yet be closed to this account; the only
/// honest test is to ask the OS to open it for writing.
#[cfg(unix)]
fn denied_to_this_account(path: &Path) -> Option<io::Error> {
    OpenOptions::new()
        .write(true)
        .open(path)
        .err()
        .filter(|e| e.kind() == io::ErrorKind::PermissionDenied)
}

/// On Windows the read-only attribute is the whole story; opening for write would also fail whenever
/// another program merely has the file open.
#[cfg(windows)]
fn denied_to_this_account(_path: &Path) -> Option<io::Error> {
    None
}

fn resolve_through_symlink(target: &Path) -> io::Result<PathBuf> {
    match fs::symlink_metadata(target) {
        Ok(meta) if meta.file_type().is_symlink() => dunce::canonicalize(target),
        Ok(_) => Ok(target.to_path_buf()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(target.to_path_buf()),
        Err(e) => Err(e),
    }
}

fn stamp_after_write(path: &Path, bytes: &[u8]) -> io::Result<String> {
    Ok(Stamp::of(&fs::metadata(path)?, bytes).encode())
}

#[derive(Clone, Copy)]
enum Kind {
    /// A file the person owns: takes the permissions of the file it replaces, or the default ones.
    User,
    /// One of the app's own files: readable by the account only.
    Private,
}

fn replace_contents(target: &Path, bytes: &[u8], kind: Kind, clobber: bool) -> io::Result<()> {
    replace_contents_in(target, bytes, kind, clobber, true, None)
}

fn replace_contents_in(
    target: &Path,
    bytes: &[u8],
    kind: Kind,
    clobber: bool,
    flush_folder: bool,
    expected: Option<&str>,
) -> io::Result<()> {
    let dir = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let existing = fs::metadata(target).ok();
    let temp = temp_path(dir, target);
    let mut swapping = false;
    let result = write_temp(&temp, bytes, kind, existing.as_ref()).and_then(|()| {
        // Every write of a person's file passes here, whoever asked for it: a save, Save As, an
        // export, an agent, a docs image. The app's own files (`Kind::Private`) are never 1.x's.
        if matches!(kind, Kind::User) {
            #[cfg(test)]
            swap_hook::run_while_writing(target);
            guard_original(target, expected)?;
        }
        swapping = true;
        install(&temp, target, existing.is_some(), clobber)
    });
    match &result {
        Ok(()) if flush_folder => sync_dir(dir),
        Ok(()) => {}
        Err(_) => {
            // The temp file holds the only copy of the new contents when the swap took the old file away
            // and then failed (Windows can do that part-way through a replace). Keep it, named as it
            // is: nothing sweeps it, so it stays beside the document for the person to find, and the
            // error reaches the page, which still holds the edits and keeps its recovery copy.
            // Only the swap: a write refused before it (the file was deleted by someone else while
            // it was being saved) took nothing away, and left a temp file behind for each try.
            let target_gone =
                swapping && existing.is_some() && fs::symlink_metadata(target).is_err();
            if !target_gone {
                let _ = fs::remove_file(&temp);
            }
        }
    }
    result
}

// --- keeping the original ----------------------------------------------------------------------

/// Why a write was refused before its swap. Carried inside an `io::Error` up to the caller, which
/// words it (`save_error`); the file is untouched either way.
#[derive(Debug)]
enum Refusal {
    /// The file changed between being read here and the swap.
    Changed,
    /// The file is a 1.x document and its bytes couldn't be kept first.
    NotKept(io::Error),
}

impl std::fmt::Display for Refusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Refusal::Changed => f.write_str("the file changed while it was being saved"),
            Refusal::NotKept(e) => write!(f, "the original couldn't be kept: {e}"),
        }
    }
}

impl std::error::Error for Refusal {}

fn refusal(e: &io::Error) -> Option<&Refusal> {
    e.get_ref()?.downcast_ref::<Refusal>()
}

fn changed() -> io::Error {
    io::Error::other(Refusal::Changed)
}

/// `AppError::reason` for a write refused because the file changed under it.
pub const CHANGED_WHILE_SAVING: &str = "changedWhileSaving";
/// `AppError::reason` for a write refused because a 1.x original couldn't be kept.
pub const ORIGINAL_NOT_KEPT: &str = "originalNotKept";

/// The words for a failed write of a person's file.
fn save_error(target: &Path, e: &io::Error) -> AppError {
    let name = file_name(target);
    let at = Some(crate::paths::display_path(target));
    match refusal(e) {
        Some(Refusal::Changed) => {
            // `Io`, not `Conflict`, which the page reads as a diagram history's refusal; `reason`
            // tells it apart.
            let mut err = AppError::new(
                crate::errors::ErrorKind::Io,
                format!(
                    "{name} changed on disk while Draft Canvas was saving it, so it was not replaced. Save again to replace it."
                ),
            )
            .at(at);
            err.reason = Some(CHANGED_WHILE_SAVING.to_string());
            err
        }
        Some(Refusal::NotKept(inner)) => {
            let mut err = AppError::from_io(inner, Verb::Save, Subject::Path(target));
            err.message = format!(
                "{name} was made with an earlier version of Draft Canvas, and Draft Canvas couldn't keep a copy of it as it was before replacing it, so nothing was changed. Check that the disk has space and try again."
            );
            err.reason = Some(ORIGINAL_NOT_KEPT.to_string());
            err
        }
        None => AppError::from_io(e, Verb::Save, Subject::Path(target)),
    }
}

/// What a file is, as far as a swap can tell: which file (device and inode, or volume and file id),
/// how long, and when it was last written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Identity {
    Absent,
    Present {
        dev: u64,
        ino: u64,
        size: u64,
        mtime_ns: u128,
    },
}

#[cfg(unix)]
fn identity_from(meta: &fs::Metadata, _file: Option<&File>, _path: &Path) -> io::Result<Identity> {
    use std::os::unix::fs::MetadataExt;
    Ok(Identity::Present {
        dev: meta.dev(),
        ino: meta.ino(),
        size: meta.len(),
        mtime_ns: mtime_ns(meta),
    })
}

/// std's `MetadataExt` has no stable file id on Windows; the handle is asked instead. A path is
/// opened without following a link, as `symlink_metadata` reads it.
#[cfg(windows)]
fn identity_from(meta: &fs::Metadata, file: Option<&File>, path: &Path) -> io::Result<Identity> {
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS,
        FILE_FLAG_OPEN_REPARSE_POINT,
    };
    let opened;
    let handle = match file {
        Some(file) => file.as_raw_handle(),
        None => {
            opened = OpenOptions::new()
                .access_mode(0)
                .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
                .open(path)?;
            opened.as_raw_handle()
        }
    };
    // SAFETY: the handle belongs to a `File` that outlives the call; `info` is plain data.
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    if unsafe { GetFileInformationByHandle(handle as _, &mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(Identity::Present {
        dev: u64::from(info.dwVolumeSerialNumber),
        ino: (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow),
        size: meta.len(),
        mtime_ns: mtime_ns(meta),
    })
}

/// Which file an open `file` is (device and inode, or volume and file index), for the library's
/// bindings (`library/`): a file renamed in place keeps it, a copy does not.
pub(crate) fn file_id(file: &File, path: &Path) -> Option<(u64, u64)> {
    match identity_from(&file.metadata().ok()?, Some(file), path).ok()? {
        Identity::Present { dev, ino, .. } => Some((dev, ino)),
        Identity::Absent => None,
    }
}

/// The entry at `path` itself, a link not followed.
fn identity_at(path: &Path) -> io::Result<Identity> {
    match fs::symlink_metadata(path) {
        Ok(meta) => identity_from(&meta, None, path),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Identity::Absent),
        Err(e) => Err(e),
    }
}

struct Seen {
    identity: Identity,
    /// The bytes, when they are a 1.x document.
    v1: Option<(Vec<u8>, u64)>,
}

/// Reads what `target` holds now, to know whether it is a 1.x document. Only a regular file is read:
/// a link at `target` is replaced by the swap and the file it names is left alone, so nothing of it
/// is lost. A file being written while it is read here is a change.
fn read_current(target: &Path) -> io::Result<Seen> {
    let meta = match fs::symlink_metadata(target) {
        Ok(meta) => meta,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return Ok(Seen {
                identity: Identity::Absent,
                v1: None,
            })
        }
        Err(e) => return Err(e),
    };
    let at_path = identity_from(&meta, None, target)?;
    if !meta.file_type().is_file() || !crate::originals::readable_by_v1(meta.len()) {
        return Ok(Seen {
            identity: at_path,
            v1: None,
        });
    }
    let file = match File::open(target) {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Err(changed()),
        Err(e) => return Err(e),
    };
    let before = identity_from(&file.metadata()?, Some(&file), target)?;
    if before != at_path {
        return Err(changed());
    }
    // A diagram is a JSON object: anything else (an image an export replaces) is not read further.
    let mut head = [0u8; 512];
    let mut filled = 0;
    while filled < head.len() {
        match (&file).read(&mut head[filled..])? {
            0 => break,
            n => filled += n,
        }
    }
    let opens_an_object = head[..filled]
        .strip_prefix(b"\xEF\xBB\xBF")
        .unwrap_or(&head[..filled])
        .iter()
        .find(|b| !b.is_ascii_whitespace())
        == Some(&b'{');
    let mut v1 = None;
    if opens_an_object {
        let mut bytes = head[..filled].to_vec();
        (&file)
            .take(MAX_DOC_BYTES + 1 - filled as u64)
            .read_to_end(&mut bytes)?;
        if bytes.len() as u64 <= MAX_DOC_BYTES && crate::originals::is_v1_document(&bytes) {
            let mtime_ms = (mtime_ns(&meta) / 1_000_000) as u64;
            v1 = Some((bytes, mtime_ms));
        }
    }
    let after = identity_from(&file.metadata()?, Some(&file), target)?;
    if after != before {
        return Err(changed());
    }
    Ok(Seen {
        identity: after,
        v1,
    })
}

/// The step every write of a person's file takes inside its writing lock, after the new contents are
/// in their temp file and right before the swap:
/// 1. read what the file holds now;
/// 2. when the write expects one file in particular (`expected`, a save's stamp), check this is it.
///    Here and not only before the temp file was written: that write is the slow part of a save,
///    and a Git checkout or a sync landing during it was read in step 1 as the file to replace,
///    then replaced with no question asked;
/// 3. if it is a 1.x document (v34 or older), keep its exact bytes (`originals::keep`, flushed);
/// 4. check the file is still the one that was read: same file, size and modification time, and, when
///    it was kept, the same bytes;
/// 5. only then does the caller swap.
///
/// A change or a failure refuses the write and leaves the file as it is. Nothing is remembered between
/// writes: a file is read again every time, so a 1.x document that appears at a path later (a Git
/// checkout, a sync) is kept too.
///
/// What this cannot close: a program that doesn't take this lock (an editor, Git, a sync client) can
/// still write the file between step 4 and the rename, and that write is then replaced unkept. The
/// window is a few system calls wide; there is no portable way to make a rename conditional on what
/// it replaces.
fn guard_original(target: &Path, expected: Option<&str>) -> io::Result<()> {
    let seen = read_current(target)?;
    if let Some(expected) = expected {
        // Read between step 1 and step 4, so a write that lands around this read is caught by one
        // or the other.
        if !stamp_matches(target, expected)? {
            return Err(changed());
        }
    }
    if let Some((bytes, mtime_ms)) = &seen.v1 {
        crate::originals::keep(target, bytes, *mtime_ms)
            .map_err(|e| io::Error::other(Refusal::NotKept(e)))?;
    }
    #[cfg(test)]
    swap_hook::run(target);
    if identity_at(target)? != seen.identity {
        return Err(changed());
    }
    if let Some((bytes, _)) = &seen.v1 {
        // Same size and time, other bytes: written within the disk's timestamp resolution.
        match fs::read(target) {
            Ok(now) if now == *bytes => {}
            _ => return Err(changed()),
        }
    }
    Ok(())
}

/// Same folder as the target (a rename across volumes isn't atomic). The name is capped so a long
/// document name can't push the temp name past the filesystem's limit.
fn temp_path(dir: &Path, target: &Path) -> PathBuf {
    let name: String = file_name(target).chars().take(60).collect();
    let rand = uuid::Uuid::new_v4().simple().to_string();
    dir.join(format!(
        ".{name}.dctmp-{}-{}",
        std::process::id(),
        &rand[..8]
    ))
}

fn write_temp(
    temp: &Path,
    bytes: &[u8],
    kind: Kind,
    existing: Option<&fs::Metadata>,
) -> io::Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    restrict_to_owner(&mut options, kind);
    let mut file = options.open(temp)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    // Closed before the swap: Windows can't rename a file that is still open.
    drop(file);
    if let (Kind::User, Some(meta)) = (kind, existing) {
        fs::set_permissions(temp, meta.permissions())?;
    }
    Ok(())
}

#[cfg(unix)]
fn restrict_to_owner(options: &mut OpenOptions, kind: Kind) {
    use std::os::unix::fs::OpenOptionsExt;
    if matches!(kind, Kind::Private) {
        options.mode(0o600);
    }
}

/// Windows files inherit their folder's ACL; there is no mode to set.
#[cfg(windows)]
fn restrict_to_owner(_options: &mut OpenOptions, _kind: Kind) {}

#[cfg(unix)]
fn install(temp: &Path, target: &Path, _existing: bool, clobber: bool) -> io::Result<()> {
    if clobber {
        return fs::rename(temp, target);
    }
    // A new file must never replace one that appeared since it was checked for — two creates, or an
    // agent's create and a person's Save As, landing on the same name. `rename` would overwrite it;
    // a hard link to the target name fails with `AlreadyExists` instead, atomically, and dropping the
    // temp name afterwards leaves exactly the file `rename` would have.
    match fs::hard_link(temp, target) {
        Ok(()) => fs::remove_file(temp),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Err(e),
        // A filesystem without hard links (some network and FAT volumes): the check-then-rename this
        // replaced is the best available there.
        Err(_) if fs::symlink_metadata(target).is_ok() => {
            Err(io::Error::from(io::ErrorKind::AlreadyExists))
        }
        Err(_) => fs::rename(temp, target),
    }
}

/// Sync clients and antivirus briefly hold files open; a sharing violation is retried a few times
/// before it is reported, instead of failing a save the person can't do anything about.
#[cfg(windows)]
fn install(temp: &Path, target: &Path, existing: bool, clobber: bool) -> io::Result<()> {
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, ReplaceFileW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
    };

    const ATTEMPTS: u32 = 5;
    const RETRY_DELAY: std::time::Duration = std::time::Duration::from_millis(50);
    const ERROR_SHARING_VIOLATION: i32 = 32;
    const ERROR_LOCK_VIOLATION: i32 = 33;
    // ReplaceFileW failed part-way: the replaced file is gone or renamed and the new contents sit in
    // the temp file under its own name.
    const ERROR_UNABLE_TO_MOVE_REPLACEMENT: i32 = 1176;
    const ERROR_UNABLE_TO_MOVE_REPLACEMENT_2: i32 = 1177;

    let (temp_w, target_w) = (win32_path(temp), win32_path(target));
    let mut attempt = 1;
    loop {
        // SAFETY: both buffers are NUL-terminated and outlive the call; the optional pointers are null.
        let ok = unsafe {
            if existing {
                ReplaceFileW(
                    target_w.as_ptr(),
                    temp_w.as_ptr(),
                    std::ptr::null(),
                    0,
                    std::ptr::null(),
                    std::ptr::null(),
                )
            } else {
                let flags = MOVEFILE_WRITE_THROUGH
                    | if clobber {
                        MOVEFILE_REPLACE_EXISTING
                    } else {
                        0
                    };
                MoveFileExW(temp_w.as_ptr(), target_w.as_ptr(), flags)
            }
        };
        if ok != 0 {
            return Ok(());
        }
        let err = io::Error::last_os_error();
        if existing
            && matches!(
                err.raw_os_error(),
                Some(ERROR_UNABLE_TO_MOVE_REPLACEMENT | ERROR_UNABLE_TO_MOVE_REPLACEMENT_2)
            )
        {
            // Finish the job by moving the temp file into place, rather than report a failure with the
            // document missing from its path.
            // SAFETY: as above.
            let moved = unsafe {
                MoveFileExW(
                    temp_w.as_ptr(),
                    target_w.as_ptr(),
                    MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
                )
            };
            return if moved != 0 {
                Ok(())
            } else {
                Err(io::Error::last_os_error())
            };
        }
        let busy = matches!(
            err.raw_os_error(),
            Some(ERROR_SHARING_VIOLATION | ERROR_LOCK_VIOLATION)
        );
        if !busy || attempt == ATTEMPTS {
            return Err(err);
        }
        attempt += 1;
        std::thread::sleep(RETRY_DELAY);
    }
}

/// Makes the rename itself durable. Best effort: some filesystems refuse to open a directory.
#[cfg(unix)]
pub(crate) fn sync_dir(dir: &Path) {
    if let Ok(handle) = File::open(dir) {
        let _ = handle.sync_all();
    }
}

#[cfg(windows)]
pub(crate) fn sync_dir(_dir: &Path) {}

/// `Untitled canvas.draftcanvas`, then `Untitled canvas 2.draftcanvas`, and so on. `ext` includes its dot.
pub fn unique_name(dir: &Path, base: &str, ext: &str) -> String {
    let taken = |name: &str| fs::symlink_metadata(dir.join(name)).is_ok();
    let first = format!("{base}{ext}");
    if !taken(&first) {
        return first;
    }
    (2u32..)
        .map(|n| format!("{base} {n}{ext}"))
        .find(|name| !taken(name))
        .expect("an unbounded counter always finds a free name")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::errors::ErrorKind;
    use std::time::{Duration, SystemTime};
    use tempfile::tempdir;

    fn touch(path: &Path, later_by: Duration) {
        let file = OpenOptions::new().write(true).open(path).unwrap();
        file.set_modified(SystemTime::now() + later_by).unwrap();
    }

    fn temp_leftovers(dir: &Path) -> Vec<String> {
        fs::read_dir(dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.contains(".dctmp-"))
            .collect()
    }

    #[test]
    fn reads_text_with_a_versioned_stamp() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.draftcanvas");
        fs::write(&path, "{\"v\":1}").unwrap();
        let doc = read_document(&path).unwrap();
        assert_eq!(doc.text, "{\"v\":1}");
        let parts: Vec<&str> = doc.stamp.split(':').collect();
        assert_eq!(parts.len(), 4);
        assert_eq!(parts[0], "v1");
        assert_eq!(parts[2], "7");
        assert_eq!(parts[3].len(), 64);
    }

    #[test]
    fn a_missing_file_is_not_found() {
        let dir = tempdir().unwrap();
        let err = read_document(&dir.path().join("gone.draftcanvas"))
            .err()
            .unwrap();
        assert_eq!(err.kind, ErrorKind::NotFound);
        assert!(err.message.contains("gone.draftcanvas"));
    }

    #[test]
    fn an_oversized_file_is_refused_without_reading_it() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("big.draftcanvas");
        File::create(&path)
            .unwrap()
            .set_len(MAX_DOC_BYTES + 1)
            .unwrap();
        let err = read_document(&path).err().unwrap();
        assert_eq!(err.kind, ErrorKind::TooLarge);
        assert!(err.message.contains("24 MB"));
    }

    #[test]
    fn a_file_at_the_limit_is_accepted() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("edge.draftcanvas");
        fs::write(&path, vec![b'a'; MAX_DOC_BYTES as usize]).unwrap();
        assert_eq!(
            read_document(&path).unwrap().text.len() as u64,
            MAX_DOC_BYTES
        );
    }

    #[test]
    fn invalid_utf8_is_not_a_document() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("bin.draftcanvas");
        fs::write(&path, [0xff, 0xfe, 0x00, 0x80]).unwrap();
        let err = read_document(&path).err().unwrap();
        assert_eq!(err.kind, ErrorKind::NotADocument);
    }

    #[test]
    fn atomic_write_replaces_the_file_and_returns_the_stamp_a_read_would() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.draftcanvas");
        fs::write(&path, "old").unwrap();
        let stamp = read_document(&path).unwrap().stamp;
        let WriteOutcome::Saved { stamp: new_stamp } =
            write_atomic(&path, b"new contents", Some(&stamp)).unwrap()
        else {
            panic!("expected a save");
        };
        assert_eq!(fs::read_to_string(&path).unwrap(), "new contents");
        assert_eq!(new_stamp, read_document(&path).unwrap().stamp);
        assert!(temp_leftovers(dir.path()).is_empty());
    }

    /// A folder deep enough that a document in it stays under the legacy 260-character limit while its
    /// temp file's name (`.<name>.dctmp-<pid>-<id>`) goes past it: the swap's raw Win32 calls failed
    /// there with "couldn't find" until they were given verbatim paths.
    #[cfg(windows)]
    #[test]
    fn saves_creates_renames_and_moves_past_the_legacy_path_limit() {
        let dir = tempdir().unwrap();
        // Folders deep enough that the file's own path ends at 250 characters, under the legacy limit,
        // while its temp file (the same name with a `.dctmp-…` prefix and suffix) crosses it. Built to
        // that length rather than past a fixed depth: a runner's temp folder is longer than a laptop's,
        // and the file then landed past the limit itself.
        const FILE: &str = "architecture-overview.draftcanvas";
        let folder_length = 250 - FILE.len() - 1;
        let mut deep = dir.path().to_path_buf();
        while deep.as_os_str().len() + 32 <= folder_length {
            deep.push("nested-folder-for-a-long-path");
        }
        let rest = folder_length - deep.as_os_str().len() - 1;
        deep.push("n".repeat(rest));
        fs::create_dir_all(&deep).unwrap();
        let name = |stem: &str| deep.join(format!("{stem}.draftcanvas"));
        let path = name("architecture-overview");
        assert_eq!(path.as_os_str().len(), 250);
        let temp = temp_path(&deep, &path);
        assert!(
            temp.as_os_str().len() > 260,
            "the temp file must cross the limit"
        );

        create_new_atomic(&path, b"first").unwrap();
        let stamp = read_document(&path).unwrap().stamp;
        let WriteOutcome::Saved { .. } = write_atomic(&path, b"second", Some(&stamp)).unwrap()
        else {
            panic!("expected a save");
        };
        assert_eq!(fs::read_to_string(&path).unwrap(), "second");

        let renamed = name("architecture-overview-renamed");
        rename_atomic(&path, &renamed).unwrap();
        assert!(!path.exists());
        let moved_dir = deep.join("moved");
        fs::create_dir(&moved_dir).unwrap();
        let moved = moved_dir.join("architecture-overview.draftcanvas");
        move_atomic(&renamed, &moved).unwrap();
        assert_eq!(fs::read_to_string(&moved).unwrap(), "second");
        assert!(temp_leftovers(&deep).is_empty());
        assert!(temp_leftovers(&moved_dir).is_empty());
    }

    #[test]
    fn bytes_are_written_exactly_as_given() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.draftcanvas");
        let bytes = "line one\r\nline two \u{2014} caf\u{e9}\n\n  {\"k\":1}  ".as_bytes();
        write_atomic(&path, bytes, None).unwrap();
        assert_eq!(fs::read(&path).unwrap(), bytes);
    }

    #[test]
    fn a_new_file_can_be_written_without_a_stamp() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("fresh.draftcanvas");
        assert!(matches!(
            write_atomic(&path, b"x", None).unwrap(),
            WriteOutcome::Saved { .. }
        ));
        assert_eq!(fs::read(&path).unwrap(), b"x");
    }

    #[test]
    fn leftover_temp_files_from_a_crash_do_not_get_in_the_way() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.draftcanvas");
        let stale = dir.path().join(".a.draftcanvas.dctmp-1-deadbeef");
        fs::write(&stale, "half a document").unwrap();
        write_atomic(&path, b"whole", None).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"whole");
        assert!(
            stale.exists(),
            "another process's temp file is not ours to delete"
        );
    }

    #[test]
    fn a_failed_swap_removes_its_temp_file_and_keeps_the_target() {
        let dir = tempdir().unwrap();
        let target = dir.path().join("dir.draftcanvas");
        fs::create_dir(&target).unwrap();
        fs::write(target.join("inside"), "keep").unwrap();
        assert!(write_atomic(&target, b"x", None).is_err());
        assert!(temp_leftovers(dir.path()).is_empty());
        assert_eq!(fs::read_to_string(target.join("inside")).unwrap(), "keep");
    }

    #[test]
    fn a_changed_file_is_a_conflict_and_is_not_touched() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.draftcanvas");
        fs::write(&path, "mine").unwrap();
        let stamp = read_document(&path).unwrap().stamp;
        // Same length, different content, later mtime: only the hash can tell.
        fs::write(&path, "them").unwrap();
        touch(&path, Duration::from_secs(5));
        assert_eq!(
            write_atomic(&path, b"overwrite", Some(&stamp)).unwrap(),
            WriteOutcome::Conflict
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "them");
        assert!(temp_leftovers(dir.path()).is_empty());
    }

    #[test]
    fn touching_only_the_mtime_is_not_a_conflict() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.draftcanvas");
        fs::write(&path, "same").unwrap();
        let stamp = read_document(&path).unwrap().stamp;
        touch(&path, Duration::from_secs(30));
        assert!(matches!(
            write_atomic(&path, b"next", Some(&stamp)).unwrap(),
            WriteOutcome::Saved { .. }
        ));
        assert_eq!(fs::read_to_string(&path).unwrap(), "next");
    }

    #[test]
    fn a_deleted_file_is_a_conflict() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.draftcanvas");
        fs::write(&path, "x").unwrap();
        let stamp = read_document(&path).unwrap().stamp;
        fs::remove_file(&path).unwrap();
        assert_eq!(
            write_atomic(&path, b"y", Some(&stamp)).unwrap(),
            WriteOutcome::Conflict
        );
        assert!(!path.exists());
    }

    #[test]
    fn a_stamp_that_is_not_ours_never_matches() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.draftcanvas");
        fs::write(&path, "x").unwrap();
        for bad in ["", "v2:1:1:abc", "v1:x:1:abc", "garbage", "v1:1:1:zz:extra"] {
            assert!(!stamp_matches(&path, bad).unwrap(), "{bad}");
            assert_eq!(check_stamp(&path, bad), StampCheck::Changed, "{bad}");
        }
    }

    #[test]
    fn a_save_catches_an_outside_edit_that_kept_the_length_and_the_timestamp() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.draftcanvas");
        fs::write(&path, "abcd").unwrap();
        let read = read_document(&path).unwrap();
        let before = fs::metadata(&path).unwrap().modified().unwrap();
        fs::write(&path, "abXd").unwrap();
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(before)
            .unwrap();
        // Same size, same mtime: only the content differs.
        assert_eq!(check_stamp(&path, &read.stamp), StampCheck::Unchanged);
        assert_eq!(
            write_atomic(&path, b"mine", Some(&read.stamp)).unwrap(),
            WriteOutcome::Conflict
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "abXd");
    }

    #[test]
    fn check_stamp_compares_only_mtime_and_size() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.draftcanvas");
        fs::write(&path, "abcd").unwrap();
        let stamp = read_document(&path).unwrap().stamp;
        assert_eq!(check_stamp(&path, &stamp), StampCheck::Unchanged);
        touch(&path, Duration::from_secs(60));
        assert_eq!(check_stamp(&path, &stamp), StampCheck::Changed);
        fs::remove_file(&path).unwrap();
        assert_eq!(check_stamp(&path, &stamp), StampCheck::Missing);
    }

    #[test]
    fn a_read_only_file_is_refused_even_though_its_folder_is_writable() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("locked.draftcanvas");
        fs::write(&path, "original").unwrap();
        let mut perms = fs::metadata(&path).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&path, perms).unwrap();

        assert!(is_read_only(&path));
        let err = write_atomic(&path, b"changed", None).err().unwrap();
        assert_eq!(err.kind, ErrorKind::ReadOnly);
        assert_eq!(
            err.message,
            "Draft Canvas couldn't save locked.draftcanvas because the file is read-only."
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "original");
        assert!(temp_leftovers(dir.path()).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_read_only_folder_is_a_permission_error() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempdir().unwrap();
        let sub = dir.path().join("sub");
        fs::create_dir(&sub).unwrap();
        fs::set_permissions(&sub, fs::Permissions::from_mode(0o555)).unwrap();
        let probe = File::create(sub.join("probe"));
        if probe.is_err() {
            let err = write_atomic(&sub.join("a.draftcanvas"), b"x", None)
                .err()
                .unwrap();
            assert_eq!(err.kind, ErrorKind::PermissionDenied);
            assert!(err.message.contains("permission to write"));
        } // running as root: the folder can't be made unwritable, so there is nothing to assert
        fs::set_permissions(&sub, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_document_is_written_through_and_stays_a_link() {
        let dir = tempdir().unwrap();
        let real = dir.path().join("real.draftcanvas");
        let link = dir.path().join("link.draftcanvas");
        fs::write(&real, "before").unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();
        write_atomic(&link, b"after", None).unwrap();
        assert!(fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(fs::read_to_string(&real).unwrap(), "after");
        assert!(temp_leftovers(dir.path()).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_saved_file_keeps_the_mode_it_had() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.draftcanvas");
        fs::write(&path, "x").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
        write_atomic(&path, b"y", None).unwrap();
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o640
        );
    }

    #[cfg(unix)]
    #[test]
    fn private_files_are_readable_by_the_account_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempdir().unwrap();
        let path = dir.path().join("settings.json");
        write_private(&path, b"{}", Subject::Preferences).unwrap();
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }

    #[test]
    fn create_new_refuses_a_taken_name_and_writes_a_free_one() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("Untitled canvas.draftcanvas");
        let stamp = create_new_atomic(&path, b"first").unwrap();
        assert_eq!(stamp, read_document(&path).unwrap().stamp);
        let err = create_new_atomic(&path, b"second").err().unwrap();
        assert_eq!(err.kind, ErrorKind::AlreadyExists);
        assert_eq!(fs::read(&path).unwrap(), b"first");
    }

    #[cfg(unix)]
    #[test]
    fn installing_a_new_file_never_replaces_one_that_appeared_after_the_check() {
        let dir = tempdir().unwrap();
        let target = dir.path().join("Untitled canvas.draftcanvas");
        let temp = dir.path().join(".temp");
        fs::write(&temp, b"mine").unwrap();
        // Another create landed on the name between `create_new_atomic`'s check and its install.
        fs::write(&target, b"theirs").unwrap();
        let err = install(&temp, &target, false, false).err().unwrap();
        assert_eq!(err.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(&target).unwrap(), b"theirs");
        fs::remove_file(&target).unwrap();
        install(&temp, &target, false, false).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"mine");
        assert!(!temp.exists(), "the temp name is gone once installed");
    }

    #[test]
    fn a_byte_order_mark_is_not_part_of_the_document() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("windows.draftcanvas");
        fs::write(&path, "\u{feff}{\"format\":\"draft-canvas\"}").unwrap();
        let doc = read_document(&path).unwrap();
        assert_eq!(doc.text, "{\"format\":\"draft-canvas\"}");
        // The stamp still describes the bytes on disk, so a save compares against the real file.
        assert_eq!(
            doc.stamp,
            Stamp::of(&fs::metadata(&path).unwrap(), &fs::read(&path).unwrap()).encode()
        );
    }

    #[test]
    fn rename_moves_the_file_on_disk() {
        let dir = tempdir().unwrap();
        let old = dir.path().join("plan.draftcanvas");
        let new = dir.path().join("roadmap.draftcanvas");
        fs::write(&old, "content").unwrap();
        rename_atomic(&old, &new).unwrap();
        assert!(!old.exists());
        assert_eq!(fs::read_to_string(&new).unwrap(), "content");
    }

    #[test]
    fn rename_refuses_to_replace_a_different_existing_file() {
        let dir = tempdir().unwrap();
        let old = dir.path().join("plan.draftcanvas");
        let other = dir.path().join("roadmap.draftcanvas");
        fs::write(&old, "mine").unwrap();
        fs::write(&other, "someone else's").unwrap();
        let err = rename_atomic(&old, &other).err().unwrap();
        assert_eq!(err.kind, ErrorKind::AlreadyExists);
        assert_eq!(fs::read_to_string(&old).unwrap(), "mine");
        assert_eq!(fs::read_to_string(&other).unwrap(), "someone else's");
    }

    #[test]
    fn rename_never_replaces_a_file_that_appeared_after_the_check() {
        let dir = tempdir().unwrap();
        let old = dir.path().join("plan.draftcanvas");
        let new = dir.path().join("roadmap.draftcanvas");
        fs::write(&old, "mine").unwrap();
        // An agent's create landed on the name between `rename_atomic`'s check and its move.
        fs::write(&new, "theirs").unwrap();
        let err = rename_no_replace(&old, &new).err().unwrap();
        assert_eq!(err.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read_to_string(&old).unwrap(), "mine");
        assert_eq!(fs::read_to_string(&new).unwrap(), "theirs");
    }

    #[test]
    fn move_carries_the_file_into_another_folder() {
        let dir = tempdir().unwrap();
        fs::create_dir(dir.path().join("billing")).unwrap();
        let old = dir.path().join("plan.draftcanvas");
        let new = dir.path().join("billing").join("plan.draftcanvas");
        fs::write(&old, "content").unwrap();
        move_atomic(&old, &new).unwrap();
        assert!(!old.exists());
        assert_eq!(fs::read_to_string(&new).unwrap(), "content");
    }

    #[test]
    fn move_refuses_to_replace_a_file_already_in_the_folder() {
        let dir = tempdir().unwrap();
        fs::create_dir(dir.path().join("billing")).unwrap();
        let old = dir.path().join("plan.draftcanvas");
        let new = dir.path().join("billing").join("plan.draftcanvas");
        fs::write(&old, "mine").unwrap();
        fs::write(&new, "theirs").unwrap();
        let err = move_atomic(&old, &new).err().unwrap();
        assert_eq!(err.kind, ErrorKind::AlreadyExists);
        assert_eq!(fs::read_to_string(&old).unwrap(), "mine");
        assert_eq!(fs::read_to_string(&new).unwrap(), "theirs");
    }

    #[test]
    fn a_move_across_volumes_copies_and_then_removes_the_original() {
        let dir = tempdir().unwrap();
        fs::create_dir(dir.path().join("billing")).unwrap();
        let old = dir.path().join("plan.draftcanvas");
        let new = dir.path().join("billing").join("plan.draftcanvas");
        fs::write(&old, "content").unwrap();
        copy_then_remove(&old, &new).unwrap();
        assert!(!old.exists());
        assert_eq!(fs::read_to_string(&new).unwrap(), "content");
        assert!(crosses_devices(&io::Error::from(
            io::ErrorKind::CrossesDevices
        )));
    }

    #[test]
    fn rename_to_the_same_path_is_a_no_op() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("plan.draftcanvas");
        fs::write(&path, "content").unwrap();
        rename_atomic(&path, &path).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "content");
    }

    #[test]
    fn rename_can_change_only_the_case_of_a_name() {
        let dir = tempdir().unwrap();
        let old = dir.path().join("plan.draftcanvas");
        let new = dir.path().join("Plan.draftcanvas");
        fs::write(&old, "content").unwrap();
        rename_atomic(&old, &new).unwrap();
        // On a case-insensitive filesystem `old` and `new` name the same entry; on a case-sensitive one
        // the rename produced exactly `new` and nothing named `old` remains from before the rename either
        // way, since `old` and `new` are the same file with a different name.
        let entries: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries.len(), 1);
        assert_eq!(fs::read_to_string(&new).unwrap(), "content");
    }

    #[test]
    fn unique_names_count_up_from_two() {
        let dir = tempdir().unwrap();
        let ext = ".draftcanvas";
        assert_eq!(
            unique_name(dir.path(), "Untitled canvas", ext),
            "Untitled canvas.draftcanvas"
        );
        fs::write(dir.path().join("Untitled canvas.draftcanvas"), "").unwrap();
        assert_eq!(
            unique_name(dir.path(), "Untitled canvas", ext),
            "Untitled canvas 2.draftcanvas"
        );
        fs::write(dir.path().join("Untitled canvas 2.draftcanvas"), "").unwrap();
        fs::write(dir.path().join("Untitled canvas 4.draftcanvas"), "").unwrap();
        assert_eq!(
            unique_name(dir.path(), "Untitled canvas", ext),
            "Untitled canvas 3.draftcanvas"
        );
    }
}

#[cfg(test)]
mod properties {
    use super::*;
    use proptest::prelude::*;

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(40))]
        #[test]
        fn atomic_replacements_round_trip_and_stale_stamps_cannot_overwrite(
            first in proptest::collection::vec(any::<u8>(), 0..4096),
            second in proptest::collection::vec(any::<u8>(), 0..4096),
        ) {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("diagram.draftcanvas");
            let original = create_new_atomic(&path, &first).unwrap();
            prop_assert_eq!(&fs::read(&path).unwrap(), &first);
            let current = write_unconditional(&path, &second).unwrap();
            prop_assert_eq!(&fs::read(&path).unwrap(), &second);
            prop_assert!(stamp_matches(&path, &current).unwrap());
            let refused = write_atomic(&path, b"unexpected", Some(if first.len() != second.len() { &original } else { "invalid-stamp" })).unwrap();
            prop_assert_eq!(refused, WriteOutcome::Conflict);
            prop_assert!(stamp_matches(&path, &current).unwrap());
            prop_assert!(!original.is_empty());
        }
    }
}

/// Lets a test act as another program in the moment between `guard_original`'s read and the swap,
/// or earlier, while the new contents are still being written to their temp file.
#[cfg(test)]
pub(crate) mod swap_hook {
    use std::cell::RefCell;
    use std::path::Path;

    type Hook = Box<dyn FnOnce(&Path)>;

    thread_local! {
        static NEXT: RefCell<Option<Hook>> = const { RefCell::new(None) };
        static WHILE_WRITING: RefCell<Option<Hook>> = const { RefCell::new(None) };
    }

    /// Runs `hook` once, on this thread's next write of a person's file.
    pub fn once(hook: impl FnOnce(&Path) + 'static) {
        NEXT.with(|next| *next.borrow_mut() = Some(Box::new(hook)));
    }

    /// Runs `hook` once, on this thread's next write of a person's file, after the temp file is
    /// written and before the file is read for the swap: the slow part of a save, on a network disk.
    pub fn once_while_writing(hook: impl FnOnce(&Path) + 'static) {
        WHILE_WRITING.with(|next| *next.borrow_mut() = Some(Box::new(hook)));
    }

    pub(super) fn run(target: &Path) {
        if let Some(hook) = NEXT.with(|next| next.borrow_mut().take()) {
            hook(target);
        }
    }

    pub(super) fn run_while_writing(target: &Path) {
        if let Some(hook) = WHILE_WRITING.with(|next| next.borrow_mut().take()) {
            hook(target);
        }
    }
}

#[cfg(test)]
mod originals_tests {
    use super::*;
    use crate::originals::{testing, Source};
    use tempfile::{tempdir, TempDir};

    const V34: &str =
        r#"{"format":"draft-canvas","version":34,"metadata":{"title":"Shop"},"nodes":[]}"#;
    const V34_OTHER: &str =
        r#"{"format":"draft-canvas","version":34,"metadata":{"title":"Checkout"},"nodes":[1]}"#;
    const V40: &str =
        r#"{"format":"draft-canvas","version":40,"metadata":{"title":"Shop"},"nodes":[]}"#;

    struct Fixture {
        dir: TempDir,
        _guard: testing::Guard,
    }

    impl Fixture {
        fn new() -> Self {
            let dir = tempdir().unwrap();
            let guard = testing::use_folder(&dir.path().join("data").join("originals"));
            fs::create_dir(dir.path().join("work")).unwrap();
            Self { dir, _guard: guard }
        }

        fn work(&self, name: &str) -> PathBuf {
            self.dir.path().join("work").join(name)
        }

        fn originals(&self) -> PathBuf {
            self.dir.path().join("data").join("originals")
        }

        /// Every kept copy: its bytes and where they came from.
        fn kept(&self) -> Vec<(Vec<u8>, Vec<Source>)> {
            let Ok(entries) = fs::read_dir(self.originals()) else {
                return Vec::new();
            };
            let mut out = Vec::new();
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                let Some(hash) = name.strip_suffix(".draftcanvas") else {
                    continue;
                };
                let bytes = fs::read(entry.path()).unwrap();
                assert_eq!(crate::util::sha256_hex(&bytes), hash);
                #[derive(serde::Deserialize)]
                struct List {
                    sources: Vec<Source>,
                }
                let list: List = serde_json::from_slice(
                    &fs::read(self.originals().join(format!("{hash}.json"))).unwrap(),
                )
                .unwrap();
                out.push((bytes, list.sources));
            }
            out
        }

        fn leftovers(&self) -> Vec<String> {
            fs::read_dir(self.dir.path().join("work"))
                .unwrap()
                .flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|n| n.contains(".dctmp-"))
                .collect()
        }
    }

    #[test]
    fn a_save_over_a_v34_file_keeps_its_exact_bytes_first() {
        let fx = Fixture::new();
        let path = fx.work("shop.draftcanvas");
        fs::write(&path, V34).unwrap();
        let read = read_document(&path).unwrap();
        let outcome = write_atomic(&path, V40.as_bytes(), Some(&read.stamp)).unwrap();
        assert!(matches!(outcome, WriteOutcome::Saved { .. }));
        assert_eq!(fs::read_to_string(&path).unwrap(), V40);
        let kept = fx.kept();
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].0, V34.as_bytes());
        let source = &kept[0].1[0];
        assert_eq!(source.path, path.to_string_lossy());
        assert_eq!(source.size, V34.len() as u64);
        assert!(source.mtime > 0 && source.saved_at > 0);
        // The next save replaces a 2.x file: nothing more is kept.
        let read = read_document(&path).unwrap();
        write_atomic(
            &path,
            V40.replace("Shop", "Store").as_bytes(),
            Some(&read.stamp),
        )
        .unwrap();
        assert_eq!(fx.kept().len(), 1);
    }

    /// The agent broker's background write (`agent/broker.rs`, `write_in_background`): the text an
    /// agent's change produced, written over the file `diagram_context` read, against its stamp.
    #[test]
    fn an_agent_broker_write_keeps_the_original() {
        let fx = Fixture::new();
        let path = fx.work("orders.draftcanvas");
        fs::write(&path, V34).unwrap();
        let stamp = read_document(&path).unwrap().stamp;
        let outcome = write_atomic(&path, V40.as_bytes(), Some(&stamp)).unwrap();
        assert!(matches!(outcome, WriteOutcome::Saved { .. }));
        assert_eq!(fx.kept()[0].0, V34.as_bytes());
    }

    #[test]
    fn save_as_over_a_v34_file_keeps_it() {
        let fx = Fixture::new();
        let path = fx.work("older.draftcanvas");
        fs::write(&path, V34).unwrap();
        write_unconditional(&path, V40.as_bytes()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), V40);
        assert_eq!(fx.kept().len(), 1);
        assert_eq!(fx.kept()[0].0, V34.as_bytes());
    }

    #[test]
    fn only_1x_documents_are_kept() {
        let fx = Fixture::new();
        let newer = fx.work("newer.draftcanvas");
        fs::write(&newer, V40).unwrap();
        write_unconditional(&newer, V40.replace("Shop", "S").as_bytes()).unwrap();
        // A new file, an export over an image, a docs image in place.
        write_unconditional(&fx.work("new.draftcanvas"), V40.as_bytes()).unwrap();
        fs::write(fx.work("shot.png"), b"\x89PNG\r\n").unwrap();
        write_unstamped(&fx.work("shot.png"), b"\x89PNG\r\n2").unwrap();
        fs::write(fx.work("a.svg"), "<svg/>").unwrap();
        write_in_place(&fx.work("a.svg"), b"<svg></svg>").unwrap();
        assert!(fx.kept().is_empty());
        assert!(!fx.originals().exists());
    }

    #[test]
    fn identical_bytes_from_two_paths_are_stored_once_with_both_paths() {
        let fx = Fixture::new();
        let (a, b) = (fx.work("a.draftcanvas"), fx.work("b.draftcanvas"));
        fs::write(&a, V34).unwrap();
        fs::write(&b, V34).unwrap();
        write_unconditional(&a, V40.as_bytes()).unwrap();
        write_unconditional(&b, V40.as_bytes()).unwrap();
        let kept = fx.kept();
        assert_eq!(kept.len(), 1);
        let paths: Vec<&str> = kept[0].1.iter().map(|s| s.path.as_str()).collect();
        assert_eq!(paths, [a.to_string_lossy(), b.to_string_lossy()]);
    }

    /// Every race below: another program changes the file after it was read and kept, before the
    /// swap. The write is refused, what the other program wrote stays, and the original is kept.
    fn refused_with_theirs_left(fx: &Fixture, path: &Path, theirs: &str) {
        let stamp = read_document(path).unwrap().stamp;
        let outcome = write_atomic(path, V40.as_bytes(), Some(&stamp)).unwrap();
        assert_eq!(outcome, WriteOutcome::Conflict);
        assert_eq!(fs::read_to_string(path).unwrap(), theirs);
        assert_eq!(fx.kept()[0].0, V34.as_bytes());
        assert!(fx.leftovers().is_empty(), "{:?}", fx.leftovers());
    }

    #[test]
    fn a_git_checkout_between_read_and_swap_refuses_the_write() {
        let fx = Fixture::new();
        let path = fx.work("shop.draftcanvas");
        fs::write(&path, V34).unwrap();
        // Git checks a file out by unlinking it and creating it anew.
        swap_hook::once(|target| {
            fs::remove_file(target).unwrap();
            fs::write(target, V34_OTHER).unwrap();
        });
        refused_with_theirs_left(&fx, &path, V34_OTHER);
        // Saving again now keeps the checked-out bytes too.
        write_unconditional(&path, V40.as_bytes()).unwrap();
        assert_eq!(fx.kept().len(), 2);
    }

    #[test]
    fn an_editors_replace_by_rename_between_read_and_swap_refuses_the_write() {
        let fx = Fixture::new();
        let path = fx.work("shop.draftcanvas");
        fs::write(&path, V34).unwrap();
        let side = fx.work("shop.draftcanvas~");
        swap_hook::once(move |target| {
            fs::write(&side, V34_OTHER).unwrap();
            fs::rename(&side, target).unwrap();
        });
        refused_with_theirs_left(&fx, &path, V34_OTHER);
    }

    #[test]
    fn a_truncate_and_write_between_read_and_swap_refuses_the_write() {
        let fx = Fixture::new();
        let path = fx.work("shop.draftcanvas");
        fs::write(&path, V34).unwrap();
        swap_hook::once(|target| {
            let mut file = OpenOptions::new()
                .write(true)
                .truncate(true)
                .open(target)
                .unwrap();
            file.write_all(V34_OTHER.as_bytes()).unwrap();
        });
        refused_with_theirs_left(&fx, &path, V34_OTHER);
    }

    /// Same file, same length, same modification time: only the bytes differ, as a write within
    /// the disk's timestamp resolution leaves it.
    #[test]
    fn a_same_size_rewrite_within_the_timestamp_is_still_caught() {
        let fx = Fixture::new();
        let path = fx.work("shop.draftcanvas");
        fs::write(&path, V34).unwrap();
        let theirs = V34.replace("Shop", "Shoe");
        let written = theirs.clone();
        swap_hook::once(move |target| {
            let when = fs::metadata(target).unwrap().modified().unwrap();
            let mut file = OpenOptions::new().write(true).open(target).unwrap();
            file.write_all(written.as_bytes()).unwrap();
            file.set_modified(when).unwrap();
        });
        refused_with_theirs_left(&fx, &path, &theirs);
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_swapped_in_between_read_and_swap_refuses_the_write() {
        let fx = Fixture::new();
        let path = fx.work("shop.draftcanvas");
        let elsewhere = fx.work("elsewhere.draftcanvas");
        fs::write(&path, V34).unwrap();
        fs::write(&elsewhere, V34_OTHER).unwrap();
        let to = elsewhere.clone();
        swap_hook::once(move |target| {
            fs::remove_file(target).unwrap();
            std::os::unix::fs::symlink(&to, target).unwrap();
        });
        let stamp = read_document(&path).unwrap().stamp;
        assert_eq!(
            write_atomic(&path, V40.as_bytes(), Some(&stamp)).unwrap(),
            WriteOutcome::Conflict
        );
        assert!(fs::symlink_metadata(&path)
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(fs::read_to_string(&elsewhere).unwrap(), V34_OTHER);
        assert_eq!(fx.kept()[0].0, V34.as_bytes());
        assert!(fx.leftovers().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_document_behind_a_link_is_kept_under_its_real_path() {
        let fx = Fixture::new();
        let real = fx.work("real.draftcanvas");
        let link = fx.work("link.draftcanvas");
        fs::write(&real, V34).unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();
        write_unconditional(&link, V40.as_bytes()).unwrap();
        assert!(fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink());
        let kept = fx.kept();
        assert_eq!(kept[0].0, V34.as_bytes());
        assert_eq!(
            kept[0].1[0].path,
            dunce::canonicalize(&real).unwrap().to_string_lossy()
        );
    }

    /// The window before `guard_original` reads the file: the stamp was compared, and the new
    /// contents are on their way into the temp file (up to 24 MB, flushed; seconds on a network
    /// disk). What another program writes then is what `guard_original` reads as the file, so only
    /// the stamp can tell it from the file the save meant to replace.
    #[test]
    fn a_change_while_the_temp_file_is_written_is_a_conflict() {
        let fx = Fixture::new();
        let path = fx.work("shop.draftcanvas");
        let theirs = V40.replace("Shop", "Checkout");
        // Git, a sync client, the CLI: each of the ways another program replaces a file.
        type Change = fn(&Path, &str);
        let ways: [Change; 3] = [
            |target, theirs| {
                fs::remove_file(target).unwrap();
                fs::write(target, theirs).unwrap();
            },
            |target, theirs| {
                let side = target.with_extension("draftcanvas~");
                fs::write(&side, theirs).unwrap();
                fs::rename(&side, target).unwrap();
            },
            |target, theirs| fs::write(target, theirs).unwrap(),
        ];
        for change in ways {
            fs::write(&path, V40).unwrap();
            let stamp = read_document(&path).unwrap().stamp;
            let written = theirs.clone();
            swap_hook::once_while_writing(move |target| change(target, &written));
            let outcome =
                write_atomic(&path, V40.replace("Shop", "Mine").as_bytes(), Some(&stamp)).unwrap();
            assert_eq!(outcome, WriteOutcome::Conflict);
            assert_eq!(fs::read_to_string(&path).unwrap(), theirs);
            assert!(fx.leftovers().is_empty(), "{:?}", fx.leftovers());
        }
        // A 1.x file changed in that window is not the one the save expected either, and what was
        // not replaced did not need keeping.
        fs::write(&path, V34).unwrap();
        let stamp = read_document(&path).unwrap().stamp;
        swap_hook::once_while_writing(|target| fs::write(target, V34_OTHER).unwrap());
        let outcome = write_atomic(&path, V40.as_bytes(), Some(&stamp)).unwrap();
        assert_eq!(outcome, WriteOutcome::Conflict);
        assert_eq!(fs::read_to_string(&path).unwrap(), V34_OTHER);
        assert!(fx.kept().is_empty());
        // The file deleted in that window is a conflict too, not a file created anew.
        fs::write(&path, V40).unwrap();
        let stamp = read_document(&path).unwrap().stamp;
        swap_hook::once_while_writing(|target| fs::remove_file(target).unwrap());
        let outcome = write_atomic(&path, V40.as_bytes(), Some(&stamp)).unwrap();
        assert_eq!(outcome, WriteOutcome::Conflict);
        assert!(!path.exists());
        assert!(fx.leftovers().is_empty());
    }

    /// A save with no stamp (Save As over a file the dialog asked about) expects nothing of the
    /// file, so a change while its temp file is written is replaced, as the dialog said it would be.
    #[test]
    fn a_write_with_no_stamp_replaces_what_was_written_before_it_read_the_file() {
        let fx = Fixture::new();
        let path = fx.work("shop.draftcanvas");
        fs::write(&path, V40).unwrap();
        swap_hook::once_while_writing(|target| fs::write(target, V34_OTHER).unwrap());
        write_unconditional(&path, V40.as_bytes()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), V40);
        // What it replaced was a 1.x file by then, and is kept.
        assert_eq!(fx.kept()[0].0, V34_OTHER.as_bytes());
    }

    #[test]
    fn a_write_with_no_stamp_hears_about_the_change_as_an_error() {
        let fx = Fixture::new();
        let path = fx.work("shop.draftcanvas");
        fs::write(&path, V34).unwrap();
        swap_hook::once(|target| fs::write(target, V34_OTHER).unwrap());
        let err = write_unconditional(&path, V40.as_bytes()).unwrap_err();
        assert_eq!(err.reason.as_deref(), Some(CHANGED_WHILE_SAVING));
        assert!(err.message.contains("shop.draftcanvas"), "{}", err.message);
        assert_eq!(fs::read_to_string(&path).unwrap(), V34_OTHER);
        assert!(fx.leftovers().is_empty());
    }

    #[test]
    fn a_failure_to_keep_the_original_blocks_the_swap() {
        let fx = Fixture::new();
        // Something that isn't a folder where the folder should be.
        fs::create_dir_all(fx.originals().parent().unwrap()).unwrap();
        fs::write(fx.originals(), "in the way").unwrap();
        let path = fx.work("shop.draftcanvas");
        fs::write(&path, V34).unwrap();
        let stamp = read_document(&path).unwrap().stamp;
        let err = write_atomic(&path, V40.as_bytes(), Some(&stamp)).unwrap_err();
        assert_eq!(err.reason.as_deref(), Some(ORIGINAL_NOT_KEPT));
        assert_eq!(fs::read_to_string(&path).unwrap(), V34);
        assert!(fx.leftovers().is_empty());
        // A 2.x file is not held up by it.
        let newer = fx.work("newer.draftcanvas");
        fs::write(&newer, V40).unwrap();
        write_unconditional(&newer, V40.replace("Shop", "S").as_bytes()).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn kept_copies_are_private_to_the_account() {
        use std::os::unix::fs::PermissionsExt;
        let fx = Fixture::new();
        let path = fx.work("shop.draftcanvas");
        fs::write(&path, V34).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        write_unconditional(&path, V40.as_bytes()).unwrap();
        let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&fx.originals()), 0o700);
        let entries: Vec<_> = fs::read_dir(fx.originals()).unwrap().flatten().collect();
        assert_eq!(entries.len(), 2);
        for entry in entries {
            assert_eq!(mode(&entry.path()), 0o600, "{:?}", entry.file_name());
        }
        // The document keeps its own permissions.
        assert_eq!(mode(&path), 0o644);
    }
}
