//! Which names a connected source never lists and never reads, and what a path from the page has to
//! look like before any of it reaches the file system.
//!
//! The tables below are data, and `src/discovery/refusals.ts` holds the same ones for the browser's
//! reader: `tests/sources/refusals.test.ts` reads this file and fails when the two differ, and
//! `tests/fixtures/source-reader/names.json` is one list of names both sides are run against.
//!
//! A name is judged in ASCII lower case and nothing cleverer. That is enough only because a file is
//! read under the exact spelling its folder lists it by (`fsys.rs` reads the real path of what it
//! opened): a different case, a different Unicode form or a Windows short name is refused there, so
//! none of them is a second way to a name refused here.

/// Version-control metadata. Never source: the one thing read from `.git` is which commit is
/// checked out, by `revision.rs`, which opens the few files that say so and nothing else.
pub const VCS_DIRS: &[&str] = &[".git", ".hg", ".svn", ".bzr", ".jj", "_darcs", "cvs"];

/// Folders of other people's code and of caches, which a project never wrote and which can be huge.
/// Build output (`target`, `dist`, `build`) is not here: a project says what its output is in its
/// `.gitignore`, and a folder called `build` is as often packaging files that are source.
pub const IGNORED_DIRS: &[&str] = &[
    "node_modules",
    "bower_components",
    "jspm_packages",
    "__pycache__",
    "venv",
    "pods",
];

/// Every other name that begins with a dot is left out: a folder of an editor, a tool or a
/// credential store, or a file of local settings. These are the ones that hold a project's own
/// build and deployment files.
pub const HIDDEN_NAMES_READ: &[&str] = &[".github", ".gitlab", ".circleci", ".devcontainer"];

/// Files that hold credentials, by their whole name.
pub const SECRET_NAMES: &[&str] = &[
    ".npmrc",
    ".pypirc",
    ".netrc",
    "_netrc",
    ".envrc",
    ".dev.vars",
    ".git-credentials",
    ".htpasswd",
    ".pgpass",
    ".my.cnf",
    ".vault-token",
    ".dockercfg",
    ".boto",
    ".s3cfg",
    "application_default_credentials.json",
    "accesstokens.json",
    "azureprofile.json",
];

/// ...by how the name starts: `.env` and every `.env.*`, SSH keys of every algorithm with their
/// `-cert` and backup variants, service-account and OAuth client files, and Terraform state with
/// its workspace folder.
pub const SECRET_PREFIXES: &[&str] = &[
    ".env",
    "id_rsa",
    "id_dsa",
    "id_ecdsa",
    "id_ed25519",
    "kubeconfig",
    "service-account",
    "service_account",
    "serviceaccount",
    "client_secret",
    "terraform.tfstate",
];

/// ...by the word it starts with: the word, then the end of the name or anything but a letter.
/// `credentials`, `credentials.json`, `secrets.yml` and a folder called `secrets` are;
/// `CredentialsProvider.java` and `SecretService.java` are classes, and are read.
pub const SECRET_WORD_STARTS: &[&str] = &["credentials", "secrets", "secret"];

/// ...and by how it ends: private keys and key stores, Terraform state and its inputs.
pub const SECRET_SUFFIXES: &[&str] = &[
    ".pem",
    ".key",
    ".p12",
    ".pfx",
    ".pkcs12",
    ".jks",
    ".keystore",
    ".kdbx",
    ".ppk",
    ".ovpn",
    ".tfstate",
    ".tfstate.backup",
    ".tfvars",
    ".tfvars.json",
    ".kubeconfig",
];

/// A manifest that says it is a secret: one of these words standing alone in the name (between
/// `-`, `_` and `.`) of a file with one of `SECRET_WORD_EXTENSIONS`. `db-secret.yaml` and
/// `sealed-secrets.yml` are; `secretary.yaml` and `SecretService.java` are not.
pub const SECRET_WORDS: &[&str] = &["secret", "secrets"];
pub const SECRET_WORD_EXTENSIONS: &[&str] = &["yaml", "yml", "json"];

/// Secrets under a name too ordinary to refuse everywhere, known by the folder they are in.
pub const SECRET_IN: &[(&str, &str)] = &[
    (".docker", "config.json"),
    (".kube", "config"),
    (".aws", "config"),
];

/// What a private key says before it says anything else. A file whose text holds one of these is
/// not handed over, whatever it is called. Each is looked for after `KEY_OPENING`, within
/// `KEY_REACH` bytes: `-----BEGIN OPENSSH PRIVATE KEY-----`, `-----BEGIN PGP PRIVATE KEY BLOCK-----`.
pub const KEY_OPENING: &str = "-----BEGIN ";
pub const KEY_WORDS: &str = "PRIVATE KEY";
pub const KEY_REACH: usize = 48;
/// PuTTY's own format has no such line.
pub const KEY_LINES: &[&str] = &["PuTTY-User-Key-File-"];

/// The longest one name may be, in bytes: what the file systems in question take.
pub const MAX_NAME_BYTES: usize = 255;
/// The longest whole path may be, in bytes.
pub const MAX_PATH_BYTES: usize = 1024;

/// Why a name is left out. Only ever told to a test: the page hears "not read".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    Vcs,
    Ignored,
    Hidden,
    Secret,
}

/// `name` as one name of a path: `None` unless it is a plain name every platform reads the same
/// way. Refused on every platform, so the same folder lists the same on each:
///
/// - `.` and `..`, a separator of either kind, a NUL or any control character;
/// - a `:` — a drive (`C:`), and on NTFS a second stream of a file (`notes.txt:hidden`,
///   `.env::$DATA`), which is other content under a name that passes;
/// - a trailing dot or space, which Windows drops (`.env.` opens `.env`);
/// - a name Windows keeps for a device (`NUL`, `COM1.txt`), which opens the device;
/// - the characters Windows reads as a pattern or refuses (`* ? " < > |`).
pub fn plain_name(name: &str) -> Option<&str> {
    let plain = !name.is_empty()
        && name.len() <= MAX_NAME_BYTES
        && name != "."
        && name != ".."
        && !name.ends_with(['.', ' '])
        && !name.chars().any(|c| {
            c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
        && !crate::paths::is_reserved_device_name(name);
    plain.then_some(name)
}

/// A path from the page as its names, or `None` when it is not a plain relative path: absolute in
/// any spelling (`/x`, `\x`, `C:/x`, `\\host\share`, `\\?\C:\x`), anything with `..`, `.` or an
/// empty name in it, a backslash, or any name `plain_name` refuses. Nothing is normalized: a path
/// that would need it is not one this reader was given by its own listing.
pub fn plain_path(path: &str) -> Option<Vec<&str>> {
    if path.is_empty() || path.len() > MAX_PATH_BYTES {
        return None;
    }
    path.split('/').map(plain_name).collect()
}

fn lower(name: &str) -> String {
    name.to_ascii_lowercase()
}

/// Whether a name says it is a secret manifest (`SECRET_WORDS`).
fn secret_word(name: &str) -> bool {
    let Some((stem, extension)) = name.rsplit_once('.') else {
        return false;
    };
    SECRET_WORD_EXTENSIONS.contains(&extension)
        && stem
            .split(['-', '_', '.'])
            .any(|word| SECRET_WORDS.contains(&word))
}

/// Why `name`, in the folder called `parent`, is neither listed nor read; `None` when it may be.
/// The same answer for a file and a folder, and at any depth.
pub fn refused(parent: Option<&str>, name: &str) -> Option<Refused> {
    let name = lower(name);
    let name = name.as_str();
    if VCS_DIRS.contains(&name) {
        return Some(Refused::Vcs);
    }
    if IGNORED_DIRS.contains(&name) {
        return Some(Refused::Ignored);
    }
    if SECRET_NAMES.contains(&name)
        || SECRET_PREFIXES
            .iter()
            .any(|prefix| name.starts_with(prefix))
        || SECRET_WORD_STARTS.iter().any(|word| {
            name.strip_prefix(word)
                .is_some_and(|rest| !rest.starts_with(|c: char| c.is_ascii_lowercase()))
        })
        || SECRET_SUFFIXES.iter().any(|suffix| name.ends_with(suffix))
        || secret_word(name)
        || parent.is_some_and(|parent| SECRET_IN.contains(&(lower(parent).as_str(), name)))
    {
        return Some(Refused::Secret);
    }
    if name.starts_with('.') && !HIDDEN_NAMES_READ.contains(&name) {
        return Some(Refused::Hidden);
    }
    None
}

/// Whether text holds a private key (`KEY_OPENING`, `KEY_LINES`).
pub fn holds_private_key(bytes: &[u8]) -> bool {
    let has = |hay: &[u8], needle: &[u8]| hay.windows(needle.len()).any(|at| at == needle);
    if KEY_LINES.iter().any(|line| has(bytes, line.as_bytes())) {
        return true;
    }
    let opening = KEY_OPENING.as_bytes();
    let mut from = 0;
    while let Some(found) = bytes[from..]
        .windows(opening.len())
        .position(|at| at == opening)
    {
        let start = from + found + opening.len();
        let end = bytes.len().min(start + KEY_REACH);
        if has(&bytes[start..end], KEY_WORDS.as_bytes()) {
            return true;
        }
        from = start;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    const CORPUS: &str = include_str!("../../../tests/fixtures/source-reader/names.json");

    fn corpus(key: &str) -> Vec<(Option<String>, String)> {
        let json: serde_json::Value = serde_json::from_str(CORPUS).unwrap();
        json[key]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| match entry {
                serde_json::Value::String(name) => (None, name.clone()),
                pair => (
                    Some(pair[0].as_str().unwrap().to_string()),
                    pair[1].as_str().unwrap().to_string(),
                ),
            })
            .collect()
    }

    /// The same names `tests/sources/refusals.test.ts` holds the browser's reader to.
    #[test]
    fn the_shared_list_of_names_is_refused_and_read_as_it_says() {
        for (parent, name) in corpus("refused") {
            assert!(
                refused(parent.as_deref(), &name).is_some(),
                "{parent:?} {name}"
            );
        }
        for (parent, name) in corpus("read") {
            assert_eq!(refused(parent.as_deref(), &name), None, "{parent:?} {name}");
        }
        let json: serde_json::Value = serde_json::from_str(CORPUS).unwrap();
        for name in json["notPlain"].as_array().unwrap() {
            let name = name.as_str().unwrap();
            assert_eq!(plain_name(name), None, "{name:?}");
        }
        for text in json["keys"].as_array().unwrap() {
            assert!(
                holds_private_key(text.as_str().unwrap().as_bytes()),
                "{text}"
            );
        }
        for text in json["notKeys"].as_array().unwrap() {
            assert!(
                !holds_private_key(text.as_str().unwrap().as_bytes()),
                "{text}"
            );
        }
    }

    #[test]
    fn each_kind_of_name_is_refused_for_its_own_reason() {
        for (name, why) in [
            (".git", Refused::Vcs),
            (".GIT", Refused::Vcs),
            ("CVS", Refused::Vcs),
            ("node_modules", Refused::Ignored),
            ("Pods", Refused::Ignored),
            (".env", Refused::Secret),
            (".env.production", Refused::Secret),
            ("ID_RSA.pub", Refused::Secret),
            ("server.PEM", Refused::Secret),
            ("prod.tfvars", Refused::Secret),
            ("terraform.tfstate.d", Refused::Secret),
            ("db-secret.yaml", Refused::Secret),
            (".vscode", Refused::Hidden),
            (".gitignore", Refused::Hidden),
        ] {
            assert_eq!(refused(None, name), Some(why), "{name}");
        }
        assert_eq!(
            refused(Some(".docker"), "config.json"),
            Some(Refused::Secret)
        );
        assert_eq!(refused(Some("app"), "config.json"), None);
        assert_eq!(refused(None, ".github"), None);
    }

    /// Nothing here can run on Windows from a Mac; what can be held is that no spelling Windows
    /// would read as something else gets as far as the file system on any platform.
    #[test]
    fn a_path_is_plain_names_and_nothing_else() {
        assert_eq!(
            plain_path("src/main/App.java"),
            Some(vec!["src", "main", "App.java"])
        );
        for path in [
            "",
            "/etc/passwd",
            "\\Windows\\system.ini",
            "C:/Users/me/.ssh/id_rsa",
            "C:\\Users\\me",
            "c:secret.txt",
            "\\\\host\\share\\x",
            "//host/share/x",
            "\\\\?\\C:\\x",
            "\\\\.\\PhysicalDrive0",
            "../outside",
            "a/../../outside",
            "a/./b",
            "a//b",
            "a/b/",
            "a\\b",
            "a/b\0c",
            "a/b\nc",
            "notes.txt:hidden",
            ".env::$DATA",
            "a/.env.",
            "a/.env ",
            "NUL",
            "a/con.txt",
            "a/COM1",
            "a/lpt9.log",
            "a/what?.md",
            "a/*.md",
        ] {
            assert_eq!(plain_path(path), None, "{path:?}");
        }
        assert_eq!(plain_path(&"a/".repeat(600)), None);
        assert_eq!(plain_name(&"x".repeat(MAX_NAME_BYTES + 1)), None);
        // Letters of any script are names like any other.
        assert!(plain_path("docs/übersicht/設計.md").is_some());
    }

    /// A name judged in ASCII alone: a letter that only looks like one, or folds to one on some
    /// file system, is a different name here, and is refused where the file is opened if it turns
    /// out to be the same file (`fsys::tests`).
    #[test]
    fn a_look_alike_is_another_name() {
        assert_eq!(refused(None, "server.\u{212a}ey"), None);
        assert_eq!(refused(None, "server.KEY"), Some(Refused::Secret));
    }

    #[test]
    fn a_private_key_is_known_by_how_it_opens() {
        assert!(holds_private_key(
            b"x\n-----BEGIN RSA PRIVATE KEY-----\nMIIE"
        ));
        assert!(holds_private_key(
            b"{\"private_key\": \"-----BEGIN PRIVATE KEY-----\\nMIIE\"}"
        ));
        assert!(holds_private_key(b"-----BEGIN PGP PRIVATE KEY BLOCK-----"));
        assert!(holds_private_key(
            b"-----BEGIN X-----BEGIN ENCRYPTED PRIVATE KEY-----"
        ));
        assert!(holds_private_key(b"PuTTY-User-Key-File-3: ssh-ed25519"));
        assert!(!holds_private_key(b"-----BEGIN CERTIFICATE-----\nMIID"));
        assert!(!holds_private_key(b"-----BEGIN PUBLIC KEY-----\nMIIB"));
        assert!(!holds_private_key(b"a private key is kept elsewhere"));
        assert!(!holds_private_key(b""));
        assert!(!holds_private_key(b"-----BEGIN "));
    }
}
