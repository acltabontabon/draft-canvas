//! Copies from before 2.0: the exact bytes of every 1.x document (format v34 or older) that this app
//! replaced, kept in `<local data>/originals` before the replacement lands. 1.x is frozen at v34 and
//! refuses anything newer, so without this a person who goes back to 1.x after a 2.x save would find
//! their diagram unreadable.
//!
//! Content-addressed: `<sha256>.draftcanvas` holds the bytes, `<sha256>.json` lists every place they
//! were taken from (`{path, mtime, size, savedAt, appVersion}`), so the same bytes reached from two
//! paths are stored once and both paths are remembered. Nothing here is ever deleted except by the
//! person, from Settings. The one caller that keeps is `docio`, inside a file's writing lock, right
//! before the swap (see `docio::guard_original`).

use crate::docio::{write_private_io, MAX_DOC_BYTES};
use crate::util::{lock, now_ms, sha256_hex};
use serde::de::{self, DeserializeSeed, IgnoredAny, MapAccess, Visitor};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fmt;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// The last document format 1.x reads and writes. Anything at or below it is 1.x's.
pub const LAST_V1_FORMAT: f64 = 34.0;
const FOLDER: &str = "originals";
const DATA_EXT: &str = ".draftcanvas";
const LIST_EXT: &str = ".json";

struct Config {
    root: PathBuf,
    app_version: String,
}

static CONFIG: OnceLock<Config> = OnceLock::new();

/// Held while a copy is kept or the folder is emptied. Two different files (each under its own
/// writing lock) may hold the same bytes, and so share one list.
static KEEPING: Mutex<()> = Mutex::new(());

/// Set once at startup, before any window can ask for a write. Until it is, no 1.x document can be
/// replaced: `keep` refuses, and so does the write.
pub fn configure(local_data_dir: &Path, app_version: &str) {
    let _ = CONFIG.set(Config {
        root: local_data_dir.join(FOLDER),
        app_version: app_version.to_string(),
    });
}

/// The folder copies are kept in, once configured.
pub fn folder() -> Option<PathBuf> {
    #[cfg(test)]
    if let Some(root) = testing::root() {
        return Some(root);
    }
    CONFIG.get().map(|config| config.root.clone())
}

fn app_version() -> String {
    CONFIG
        .get()
        .map(|config| config.app_version.clone())
        .unwrap_or_else(|| "unknown".to_string())
}

// --- telling a 1.x document ---------------------------------------------------------------------

/// Whether `bytes` are a document 1.x would open: `"format": "draft-canvas"` and a `version` that is
/// absent (the oldest files carry none) or at most v34. Only those two keys are read, every other
/// value is skipped without being kept; the caller has already bounded the size. A repeated key is
/// read as `JSON.parse` reads it, the last one counting.
pub fn is_v1_document(bytes: &[u8]) -> bool {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let mut head = Head::default();
    let mut deserializer = serde_json::Deserializer::from_slice(bytes);
    if (&mut head).deserialize(&mut deserializer).is_err() || deserializer.end().is_err() {
        return false;
    }
    if head.format.as_ref().and_then(Value::as_str) != Some("draft-canvas") {
        return false;
    }
    match head.version {
        None => true,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|v| v <= LAST_V1_FORMAT),
        // Present but not a number: no version of the app opens it, 1.x included.
        Some(_) => false,
    }
}

#[derive(Default)]
struct Head {
    format: Option<Value>,
    version: Option<Value>,
}

impl<'de> DeserializeSeed<'de> for &mut Head {
    type Value = ();

    fn deserialize<D: de::Deserializer<'de>>(self, deserializer: D) -> Result<(), D::Error> {
        deserializer.deserialize_map(self)
    }
}

impl<'de> Visitor<'de> for &mut Head {
    type Value = ();

    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("a Draft Canvas document")
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<(), A::Error> {
        while let Some(key) = map.next_key::<std::borrow::Cow<'de, str>>()? {
            match key.as_ref() {
                "format" => self.format = Some(map.next_value()?),
                "version" => self.version = Some(map.next_value()?),
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        Ok(())
    }
}

// --- keeping ------------------------------------------------------------------------------------

/// One place the kept bytes were taken from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub path: String,
    /// The replaced file's modification time, in milliseconds since 1970.
    pub mtime: u64,
    pub size: u64,
    pub saved_at: u64,
    pub app_version: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct SourceList {
    v: u32,
    sources: Vec<Source>,
}

/// Keeps `bytes`, taken from `path`, durably: the copy and its list are each written to a temp file,
/// flushed, renamed into place and the folder flushed (`write_private`), before this returns. An
/// error means the caller must not replace the file.
pub fn keep(path: &Path, bytes: &[u8], mtime: u64) -> io::Result<()> {
    let root = folder().ok_or_else(|| io::Error::other("the originals folder is not set up"))?;
    let _held = lock(&KEEPING);
    private_folder(&root)?;
    let hash = sha256_hex(bytes);
    let data = root.join(format!("{hash}{DATA_EXT}"));
    // Already kept, whole, from another path or an earlier attempt: stored once.
    let present = matches!(fs::metadata(&data), Ok(meta) if meta.len() == bytes.len() as u64)
        && fs::read(&data).is_ok_and(|kept| sha256_hex(&kept) == hash);
    if !present {
        write_private_io(&data, bytes)?;
    }
    let list_path = root.join(format!("{hash}{LIST_EXT}"));
    let mut list = read_list(&list_path)?;
    let source = Source {
        path: path.to_string_lossy().into_owned(),
        mtime,
        size: bytes.len() as u64,
        saved_at: now_ms(),
        app_version: app_version(),
    };
    // The same file at the same moment, kept again after a write that was then refused.
    let known = list
        .sources
        .iter()
        .any(|s| s.path == source.path && s.mtime == source.mtime && s.size == source.size);
    if !known {
        list.v = 1;
        list.sources.push(source);
        let json = serde_json::to_vec_pretty(&list).map_err(io::Error::other)?;
        write_private_io(&list_path, &json)?;
    }
    Ok(())
}

/// A list that can't be read is set aside, not written over: it is the only record of where the
/// bytes came from.
fn read_list(path: &Path) -> io::Result<SourceList> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(SourceList::default()),
        Err(e) => return Err(e),
    };
    match serde_json::from_slice(&bytes) {
        Ok(list) => Ok(list),
        Err(_) => {
            let mut aside = path.as_os_str().to_owned();
            aside.push(format!(".bad-{}", now_ms()));
            fs::rename(path, aside)?;
            Ok(SourceList::default())
        }
    }
}

/// The folder, readable by this account only.
#[cfg(unix)]
pub(crate) fn private_folder(root: &Path) -> io::Result<()> {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(root)?;
    let meta = fs::metadata(root)?;
    if meta.permissions().mode() & 0o777 != 0o700 {
        fs::set_permissions(root, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

/// Windows folders inherit the account's profile ACL; there is no mode to set.
#[cfg(windows)]
pub(crate) fn private_folder(root: &Path) -> io::Result<()> {
    fs::create_dir_all(root)
}

// --- Settings: count, size, remove --------------------------------------------------------------

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    /// How many distinct documents are kept.
    pub count: u64,
    /// Their size on disk, lists included.
    pub bytes: u64,
}

fn is_kept_name(name: &str) -> Option<&str> {
    let hash = name
        .strip_suffix(DATA_EXT)
        .or_else(|| name.strip_suffix(LIST_EXT))?;
    (hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit())).then_some(hash)
}

pub fn summary() -> io::Result<Summary> {
    let Some(root) = folder() else {
        return Ok(Summary::default());
    };
    let _held = lock(&KEEPING);
    let entries = match fs::read_dir(&root) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Summary::default()),
        Err(e) => return Err(e),
    };
    let mut summary = Summary::default();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        if is_kept_name(name).is_none() {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        summary.bytes += meta.len();
        if name.ends_with(DATA_EXT) {
            summary.count += 1;
        }
    }
    Ok(summary)
}

/// Removes every kept copy and its list, after the person confirmed it in Settings. Only names this
/// module writes (and the temp files a crash may have left) are removed; anything else in the folder
/// is left where it is, and so is the folder then.
pub fn remove_all() -> io::Result<()> {
    let Some(root) = folder() else {
        return Ok(());
    };
    let _held = lock(&KEEPING);
    let entries = match fs::read_dir(&root) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let ours = is_kept_name(name).is_some()
            || name.contains(".json.bad-")
            || (name.starts_with('.') && name.contains(".dctmp-"));
        if ours && entry.file_type().is_ok_and(|t| t.is_file()) {
            fs::remove_file(entry.path())?;
        }
    }
    // Left alone if anything else is in it.
    let _ = fs::remove_dir(&root);
    Ok(())
}

/// `MAX_DOC_BYTES` is the most 1.x ever opened: a larger file is not a document it could use.
pub const fn readable_by_v1(len: u64) -> bool {
    len <= MAX_DOC_BYTES
}

#[cfg(test)]
pub mod testing {
    //! Tests keep copies in a folder of their own. A test that sets none (most tests of other
    //! modules, which save documents of every version) shares one folder for the whole run, so a
    //! v34 fixture saved over is still kept, exactly as in the app.

    use std::cell::RefCell;
    use std::path::{Path, PathBuf};
    use std::sync::OnceLock;

    thread_local! {
        static ROOT: RefCell<Option<PathBuf>> = const { RefCell::new(None) };
    }

    pub(super) fn root() -> Option<PathBuf> {
        ROOT.with(|root| root.borrow().clone()).or_else(|| {
            static SHARED: OnceLock<PathBuf> = OnceLock::new();
            Some(
                SHARED
                    .get_or_init(|| {
                        std::env::temp_dir()
                            .join(format!("dc-originals-tests-{}", std::process::id()))
                    })
                    .clone(),
            )
        })
    }

    /// Keeps this thread's copies in `dir` until the guard is dropped.
    pub fn use_folder(dir: &Path) -> Guard {
        ROOT.with(|root| *root.borrow_mut() = Some(dir.to_path_buf()));
        Guard
    }

    pub struct Guard;

    impl Drop for Guard {
        fn drop(&mut self) {
            ROOT.with(|root| *root.borrow_mut() = None);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_v1_document_is_told_by_its_format_and_version_alone() {
        let yes: &[&str] = &[
            r#"{"format":"draft-canvas","version":34,"nodes":[]}"#,
            r#"{"format":"draft-canvas","version":1}"#,
            r#"{"version":12,"metadata":{"title":"x"},"format":"draft-canvas"}"#,
            // The oldest files carry no version.
            r#"{"format":"draft-canvas","nodes":[]}"#,
            // A byte-order mark and whitespace, as Notepad saves it.
            "\u{feff}  {\"format\":\"draft-canvas\",\"version\":3}\n",
            // Read as JSON.parse reads it: the last of a repeated key counts.
            r#"{"format":"draft-canvas","version":40,"version":34}"#,
        ];
        for text in yes {
            assert!(is_v1_document(text.as_bytes()), "{text}");
        }
        let no: &[&str] = &[
            r#"{"format":"draft-canvas","version":35}"#,
            r#"{"format":"draft-canvas","version":40,"nodes":[]}"#,
            r#"{"format":"draft-canvas","version":"34"}"#,
            r#"{"format":"draft-canvas","version":34,"version":41}"#,
            r#"{"format":"something-else","version":3}"#,
            r#"{"version":3}"#,
            r#"[{"format":"draft-canvas"}]"#,
            r#"{"format":"draft-canvas","version":34"#,
            r#"{"format":"draft-canvas","version":34} trailing"#,
            "",
            "\u{89}PNG",
        ];
        for text in no {
            assert!(!is_v1_document(text.as_bytes()), "{text}");
        }
    }

    #[test]
    fn the_folder_lists_only_what_was_kept_and_removes_only_that() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("originals");
        let _guard = testing::use_folder(&root);
        assert_eq!(summary().unwrap(), Summary::default());
        remove_all().unwrap();

        keep(
            Path::new("/a.draftcanvas"),
            b"{\"format\":\"draft-canvas\"}",
            1,
        )
        .unwrap();
        keep(
            Path::new("/b.draftcanvas"),
            b"{\"format\":\"draft-canvas\",\"version\":2}",
            2,
        )
        .unwrap();
        let summary_now = summary().unwrap();
        assert_eq!(summary_now.count, 2);
        assert!(summary_now.bytes > 0);

        fs::write(root.join("notes.txt"), "mine").unwrap();
        remove_all().unwrap();
        assert_eq!(summary().unwrap().count, 0);
        assert!(root.join("notes.txt").exists());
        fs::remove_file(root.join("notes.txt")).unwrap();
        remove_all().unwrap();
        assert!(!root.exists());
    }

    #[test]
    fn a_list_that_cannot_be_read_is_set_aside_not_written_over() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("originals");
        let _guard = testing::use_folder(&root);
        let bytes = b"{\"format\":\"draft-canvas\",\"version\":34}";
        keep(Path::new("/a.draftcanvas"), bytes, 1).unwrap();
        let list = root.join(format!("{}.json", sha256_hex(bytes)));
        fs::write(&list, "not json").unwrap();
        keep(Path::new("/b.draftcanvas"), bytes, 2).unwrap();
        let aside: Vec<_> = fs::read_dir(&root)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().contains(".json.bad-"))
            .collect();
        assert_eq!(aside.len(), 1);
        assert_eq!(fs::read_to_string(aside[0].path()).unwrap(), "not json");
        let kept: SourceList = serde_json::from_slice(&fs::read(&list).unwrap()).unwrap();
        assert_eq!(kept.sources.len(), 1);
        assert_eq!(kept.sources[0].path, "/b.draftcanvas");
    }
}
