//! What the device remembers between observations of a connected folder, so that a file whose size
//! and times have not moved is not read again: one table a folder, under the app's local data
//! (`sources-cache/`), and the page's notes about what it worked out (`notes.json`).
//!
//! A table holds each listed file's path, size, times, file number and token, never a byte of the
//! file. It is the app's own file and is still read as hostile: a size cap before it is parsed, a
//! version, the folder it is for, no more entries than a listing holds, every path a plain one and
//! every token a token. Anything off and the whole table is thrown away for a fresh one with a new
//! salt: a table can always be made again, at the cost of reading the files once.
//!
//! The notes are the same: bounded, checked whole, and thrown away whole. They say what the page
//! last worked out for a document's source and whether the folder changed since, for the library.

use super::names::plain_path;
use super::reader::LIMITS;
use super::revision::hex32;
use crate::docio::write_private;
use crate::errors::{AppError, Subject};
use crate::settings::{DocKey, SOURCE_GRANTS_CAP};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};

pub const VERSION: u32 = 1;
/// The most of a table that is read. Fifty thousand entries of long paths fit well inside it.
pub const MAX_TABLE_BYTES: u64 = 32 * 1024 * 1024;
/// The most of the notes that is read.
pub const MAX_NOTES_BYTES: u64 = 4 * 1024 * 1024;
const NOTES_FILE: &str = "notes.json";

/// What a file was when its token was worked out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub len: u64,
    pub mtime_ns: i64,
    pub ctime_ns: i64,
    pub ino: u64,
    /// 32 lowercase hex characters, or empty for a file over the size cap.
    pub token: String,
}

impl Entry {
    pub fn of(meta: &super::fsys::Meta, token: String) -> Self {
        Self {
            len: meta.len,
            mtime_ns: meta.mtime_ns,
            ctime_ns: meta.ctime_ns,
            ino: meta.ino,
            token,
        }
    }

    /// Whether `meta` is what the file was when this entry was made.
    pub fn same(&self, meta: &super::fsys::Meta) -> bool {
        self.len == meta.len
            && self.mtime_ns == meta.mtime_ns
            && self.ctime_ns == meta.ctime_ns
            && self.ino == meta.ino
    }
}

/// One folder's table.
pub struct Table {
    root: String,
    salt: [u8; 16],
    /// When the observation that last moved this table began, in nanoseconds since 1970: a file
    /// whose time is as late as that (`observe.rs`'s racy rule) may have changed within the same
    /// tick of its clock after it was read, and is read again.
    pub written_ns: i64,
    entries: HashMap<String, Entry>,
    /// Whether anything changed since the table was last written.
    pub changed: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Stored {
    v: u32,
    root: String,
    salt: String,
    written_ns: i64,
    entries: Vec<(String, u64, i64, i64, u64, String)>,
}

fn is_hex32(text: &str) -> bool {
    text.len() == 32 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn salt_from(text: &str) -> Option<[u8; 16]> {
    if !is_hex32(text) {
        return None;
    }
    let mut salt = [0u8; 16];
    for (i, byte) in salt.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&text[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(salt)
}

impl Table {
    /// An empty table for the folder at `root` (canonical), with a salt of its own.
    pub fn fresh(root: &str) -> Self {
        Self {
            root: root.to_string(),
            salt: *uuid::Uuid::new_v4().as_bytes(),
            written_ns: 0,
            entries: HashMap::new(),
            changed: false,
        }
    }

    /// An empty table with a salt a test chose.
    #[cfg(test)]
    pub fn with_salt(root: &str, salt: [u8; 16]) -> Self {
        Self {
            salt,
            ..Self::fresh(root)
        }
    }

    pub fn salt(&self) -> [u8; 16] {
        self.salt
    }

    pub fn get(&self, path: &str) -> Option<&Entry> {
        self.entries.get(path)
    }

    pub fn put(&mut self, path: &str, entry: Entry) {
        if self.entries.get(path) != Some(&entry) {
            self.entries.insert(path.to_string(), entry);
            self.changed = true;
        }
    }

    pub fn remove(&mut self, path: &str) {
        if self.entries.remove(path).is_some() {
            self.changed = true;
        }
    }

    /// Keeps the entries `keep` says to.
    pub fn retain(&mut self, mut keep: impl FnMut(&str, &Entry) -> bool) {
        let before = self.entries.len();
        self.entries.retain(|path, entry| keep(path, entry));
        self.changed |= self.entries.len() != before;
    }

    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    /// The table as it is written, entries in the one order of paths so the same table is the
    /// same bytes.
    fn text(&self) -> Vec<u8> {
        let mut entries: Vec<_> = self
            .entries
            .iter()
            .map(|(path, e)| {
                (
                    path.clone(),
                    e.len,
                    e.mtime_ns,
                    e.ctime_ns,
                    e.ino,
                    e.token.clone(),
                )
            })
            .collect();
        entries.sort_by(|a, b| a.0.cmp(&b.0));
        serde_json::to_vec(&Stored {
            v: VERSION,
            root: self.root.clone(),
            salt: hex32(&self.salt),
            written_ns: self.written_ns,
            entries,
        })
        .unwrap_or_default()
    }

    /// A table read from `bytes`, for the folder at `root`, or `None` when anything in it is off.
    fn parse(bytes: &[u8], root: &str) -> Option<Self> {
        if bytes.len() as u64 > MAX_TABLE_BYTES {
            return None;
        }
        let stored: Stored = serde_json::from_slice(bytes).ok()?;
        if stored.v != VERSION || stored.root != root || stored.entries.len() > LIMITS.max_files {
            return None;
        }
        let salt = salt_from(&stored.salt)?;
        let mut entries = HashMap::with_capacity(stored.entries.len());
        for (path, len, mtime_ns, ctime_ns, ino, token) in stored.entries {
            if plain_path(&path).is_none() || !(token.is_empty() || is_hex32(&token)) {
                return None;
            }
            let entry = Entry {
                len,
                mtime_ns,
                ctime_ns,
                ino,
                token,
            };
            if entries.insert(path, entry).is_some() {
                return None;
            }
        }
        Some(Self {
            root: root.to_string(),
            salt,
            written_ns: stored.written_ns,
            entries,
            changed: false,
        })
    }
}

/// The file a folder's table is kept in: named by a hash of the folder's canonical path, so the
/// name says nothing of where the folder is.
pub fn table_file(dir: &Path, root: &str) -> PathBuf {
    let digest = Sha256::digest(root.as_bytes());
    dir.join(format!("{}.json", hex32(&digest)))
}

/// Whether `name` is one `table_file` makes.
pub fn is_table_name(name: &str) -> bool {
    name.strip_suffix(".json").is_some_and(is_hex32)
}

/// At most `most` bytes of one of the app's own files, or nothing when it is longer.
pub(crate) fn bounded(path: &Path, most: u64) -> Option<Vec<u8>> {
    let file = std::fs::File::open(path).ok()?;
    if file.metadata().ok()?.len() > most {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(most + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 <= most).then_some(bytes)
}

/// The table kept for the folder at `root`, or a fresh one when there is none or it is off.
pub fn load_table(dir: &Path, root: &str) -> Table {
    bounded(&table_file(dir, root), MAX_TABLE_BYTES)
        .and_then(|bytes| Table::parse(&bytes, root))
        .unwrap_or_else(|| Table::fresh(root))
}

/// Writes a table, swapped in whole, and marks it written.
pub fn save_table(dir: &Path, table: &mut Table) -> Result<(), AppError> {
    std::fs::create_dir_all(dir)
        .map_err(|e| AppError::from_io(&e, crate::errors::Verb::Save, Subject::Preferences))?;
    write_private(
        &table_file(dir, &table.root),
        &table.text(),
        Subject::Preferences,
    )?;
    table.changed = false;
    Ok(())
}

/// What the page worked out for one document's source, and whether the folder changed since.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Note {
    pub tree: String,
    pub pending: u32,
    pub uncertain: u32,
    /// Something under the folder changed since the page worked this out.
    pub stale: bool,
    pub at_ms: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StoredNote {
    doc: DocKey,
    source: String,
    #[serde(flatten)]
    note: Note,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct StoredNotes {
    v: u32,
    notes: Vec<StoredNote>,
}

/// Every note, most recently made first, no more than there are connections.
#[derive(Default)]
pub struct Notes {
    list: Vec<(DocKey, String, Note)>,
}

/// A tree as the page sends one back: a token, or nothing.
pub fn plausible_tree(tree: &str) -> bool {
    tree.is_empty() || is_hex32(tree)
}

fn plausible(doc: &DocKey, source: &str, note: &Note) -> bool {
    let doc = match doc {
        DocKey::File(path) => Path::new(path).is_absolute() && path.len() <= 4096,
        DocKey::Draft(id) => crate::recovery::is_valid_id(id),
    };
    doc && !source.is_empty()
        && source.len() <= 128
        && source.trim() == source
        && !source.chars().any(char::is_control)
        && plausible_tree(&note.tree)
}

impl Notes {
    pub fn get(&self, doc: &DocKey, source: &str) -> Option<&Note> {
        self.list
            .iter()
            .find(|(d, s, _)| d == doc && s == source)
            .map(|(_, _, note)| note)
    }

    pub fn get_mut(&mut self, doc: &DocKey, source: &str) -> Option<&mut Note> {
        self.list
            .iter_mut()
            .find(|(d, s, _)| d == doc && s == source)
            .map(|(_, _, note)| note)
    }

    /// Keeps `note`, first, in place of any for the same document and source.
    pub fn put(&mut self, doc: &DocKey, source: &str, note: Note) {
        self.remove(doc, source);
        self.list.insert(0, (doc.clone(), source.to_string(), note));
        self.list.truncate(SOURCE_GRANTS_CAP);
    }

    pub fn remove(&mut self, doc: &DocKey, source: &str) -> bool {
        let before = self.list.len();
        self.list.retain(|(d, s, _)| !(d == doc && s == source));
        self.list.len() != before
    }

    pub fn remove_document(&mut self, doc: &DocKey) -> bool {
        let before = self.list.len();
        self.list.retain(|(d, _, _)| d != doc);
        self.list.len() != before
    }

    /// The same document under another identity; its notes go with it, in place of any the new
    /// one had for the same sources.
    pub fn rekey(&mut self, from: &DocKey, to: &DocKey) -> bool {
        if from == to || !self.list.iter().any(|(d, _, _)| d == from) {
            return false;
        }
        let moving: Vec<String> = self
            .list
            .iter()
            .filter(|(d, _, _)| d == from)
            .map(|(_, s, _)| s.clone())
            .collect();
        self.list
            .retain(|(d, s, _)| !(d == to && moving.contains(s)));
        for (d, _, _) in self.list.iter_mut().filter(|(d, _, _)| d == from) {
            *d = to.clone();
        }
        true
    }

    /// Keeps only the notes `keep` says to.
    pub fn retain(&mut self, mut keep: impl FnMut(&DocKey, &str) -> bool) -> bool {
        let before = self.list.len();
        self.list.retain(|(d, s, _)| keep(d, s));
        self.list.len() != before
    }

    pub fn iter(&self) -> impl Iterator<Item = (&DocKey, &str, &Note)> {
        self.list.iter().map(|(d, s, n)| (d, s.as_str(), n))
    }

    fn text(&self) -> Vec<u8> {
        serde_json::to_vec(&StoredNotes {
            v: VERSION,
            notes: self
                .list
                .iter()
                .map(|(doc, source, note)| StoredNote {
                    doc: doc.clone(),
                    source: source.clone(),
                    note: note.clone(),
                })
                .collect(),
        })
        .unwrap_or_default()
    }

    fn parse(bytes: &[u8]) -> Option<Self> {
        if bytes.len() as u64 > MAX_NOTES_BYTES {
            return None;
        }
        let stored: StoredNotes = serde_json::from_slice(bytes).ok()?;
        if stored.v != VERSION || stored.notes.len() > SOURCE_GRANTS_CAP {
            return None;
        }
        let mut list: Vec<(DocKey, String, Note)> = Vec::with_capacity(stored.notes.len());
        for StoredNote { doc, source, note } in stored.notes {
            if !plausible(&doc, &source, &note)
                || list.iter().any(|(d, s, _)| *d == doc && *s == source)
            {
                return None;
            }
            list.push((doc, source, note));
        }
        Some(Self { list })
    }
}

pub fn load_notes(dir: &Path) -> Notes {
    bounded(&dir.join(NOTES_FILE), MAX_NOTES_BYTES)
        .and_then(|bytes| Notes::parse(&bytes))
        .unwrap_or_default()
}

pub fn save_notes(dir: &Path, notes: &Notes) -> Result<(), AppError> {
    std::fs::create_dir_all(dir)
        .map_err(|e| AppError::from_io(&e, crate::errors::Verb::Save, Subject::Preferences))?;
    write_private(&dir.join(NOTES_FILE), &notes.text(), Subject::Preferences)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    const T: &str = "0123456789abcdef0123456789abcdef";

    fn entry(token: &str) -> Entry {
        Entry {
            len: 3,
            mtime_ns: 10,
            ctime_ns: 11,
            ino: 12,
            token: token.to_string(),
        }
    }

    fn table(root: &str) -> Table {
        let mut table = Table::fresh(root);
        table.put("a/b.java", entry(T));
        table.put("big.bin", entry(""));
        table.written_ns = 1_700_000_000_000_000_000;
        table
    }

    #[test]
    fn a_table_is_written_whole_and_read_back_as_it_was() {
        let dir = tempdir().unwrap();
        let mut written = table("/work/shop");
        assert!(written.changed);
        save_table(dir.path(), &mut written).unwrap();
        assert!(!written.changed);
        let read = load_table(dir.path(), "/work/shop");
        assert_eq!(read.salt(), written.salt());
        assert_eq!(read.written_ns, written.written_ns);
        assert_eq!(read.len(), 2);
        assert_eq!(read.get("a/b.java"), Some(&entry(T)));
        assert_eq!(read.get("big.bin"), Some(&entry("")));
        // Named by a hash, never by where the folder is; and nothing beside it is left over.
        let names: Vec<String> = std::fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        assert_eq!(names.len(), 1, "{names:?}");
        assert!(is_table_name(&names[0]));
        assert!(!names[0].contains("shop"));
        // The same table is the same bytes.
        assert_eq!(read.text(), written.text());
    }

    #[test]
    fn anything_off_in_a_table_throws_the_whole_of_it_away() {
        let dir = tempdir().unwrap();
        let root = "/work/shop";
        let mut good = table(root);
        save_table(dir.path(), &mut good).unwrap();
        let text: serde_json::Value =
            serde_json::from_slice(&std::fs::read(table_file(dir.path(), root)).unwrap()).unwrap();
        let path = table_file(dir.path(), root);
        let mut cases: Vec<(&str, Vec<u8>)> = Vec::new();
        let with = |change: &dyn Fn(&mut serde_json::Value)| {
            let mut value = text.clone();
            change(&mut value);
            serde_json::to_vec(&value).unwrap()
        };
        cases.push(("another version", with(&|v| v["v"] = 2.into())));
        cases.push((
            "another folder",
            with(&|v| v["root"] = "/work/other".into()),
        ));
        cases.push((
            "a salt that is not one",
            with(&|v| v["salt"] = "xyz".into()),
        ));
        cases.push(("a field nobody wrote", with(&|v| v["extra"] = 1.into())));
        for bad in ["../x", "/etc/passwd", "a//b", "a\\b", "", "C:/x", "a/./b"] {
            cases.push((
                "a path that is not plain",
                with(&|v| v["entries"][0][0] = bad.into()),
            ));
        }
        cases.push((
            "a token that is not one",
            with(&|v| v["entries"][0][5] = "not-a-token".into()),
        ));
        cases.push((
            "the same path twice",
            with(&|v| {
                let first = v["entries"][0].clone();
                v["entries"].as_array_mut().unwrap().push(first);
            }),
        ));
        cases.push((
            "more entries than a listing holds",
            with(&|v| {
                let first = v["entries"][0].clone();
                let many: Vec<serde_json::Value> = (0..=LIMITS.max_files)
                    .map(|i| {
                        let mut e = first.clone();
                        e[0] = format!("f{i}").into();
                        e
                    })
                    .collect();
                v["entries"] = many.into();
            }),
        ));
        cases.push(("not JSON", b"{\"v\":1,".to_vec()));
        let mut oversize = with(&|_| {});
        oversize.resize(MAX_TABLE_BYTES as usize + 1, b' ');
        cases.push(("larger than a table may be", oversize));
        for (why, bytes) in cases {
            std::fs::write(&path, &bytes).unwrap();
            let read = load_table(dir.path(), root);
            assert_eq!(read.len(), 0, "{why}");
            assert_ne!(read.salt(), good.salt(), "{why}: a fresh salt");
            assert_eq!(read.written_ns, 0, "{why}");
        }
        // And the one that was written still reads.
        save_table(dir.path(), &mut good).unwrap();
        assert_eq!(load_table(dir.path(), root).len(), 2);
    }

    #[test]
    fn notes_are_kept_moved_and_let_go_and_thrown_away_whole_when_off() {
        // A document is known by an absolute path, and `/work` is not one on Windows. Forward
        // slashes keep the stored text free of escapes there too.
        const A: &str = if cfg!(windows) {
            "C:/work/a.draftcanvas"
        } else {
            "/work/a.draftcanvas"
        };
        const B: &str = if cfg!(windows) {
            "C:/work/b.draftcanvas"
        } else {
            "/work/b.draftcanvas"
        };
        let dir = tempdir().unwrap();
        let a = DocKey::File(A.into());
        let b = DocKey::File(B.into());
        let note = Note {
            tree: T.into(),
            pending: 2,
            uncertain: 1,
            stale: false,
            at_ms: 5,
        };
        let mut notes = Notes::default();
        notes.put(&a, "src_a", note.clone());
        notes.put(&a, "src_b", note.clone());
        save_notes(dir.path(), &notes).unwrap();
        let mut read = load_notes(dir.path());
        assert_eq!(read.get(&a, "src_a"), Some(&note));
        assert!(read.rekey(&a, &b));
        assert_eq!(read.get(&a, "src_a"), None);
        assert_eq!(read.get(&b, "src_b"), Some(&note));
        assert!(read.remove(&b, "src_a"));
        assert!(read.remove_document(&b));
        assert_eq!(read.iter().count(), 0);

        let text = String::from_utf8(notes.text()).unwrap();
        for bad in [
            text.replace("\"v\":1", "\"v\":9"),
            text.replace(T, "zz"),
            text.replace(A, "relative.draftcanvas"),
            text.replace("\"src_b\"", "\"src_a\""),
            text.replace("\"atMs\"", "\"when\""),
        ] {
            std::fs::write(dir.path().join(NOTES_FILE), &bad).unwrap();
            assert_eq!(load_notes(dir.path()).iter().count(), 0, "{bad}");
        }
        // Never more of them than there are connections.
        let mut many = Notes::default();
        for n in 0..SOURCE_GRANTS_CAP + 5 {
            many.put(&a, &format!("src_{n}"), note.clone());
        }
        assert_eq!(many.iter().count(), SOURCE_GRANTS_CAP);
    }
}
