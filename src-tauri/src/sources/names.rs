//! Which names a connected source never lists and never reads, and what a path from the page has to
//! look like before any of it reaches the file system.
//!
//! The tables below are data, and `src/discovery/refusals.ts` holds the same ones for the browser's
//! reader and the command line's: `tests/sources/refusals.test.ts` reads this file and fails when
//! the two differ, and `tests/fixtures/source-reader/names.json` is one list of names all are run
//! against.
//!
//! A name is judged in ASCII lower case and nothing cleverer. That is enough only because a file is
//! read under the exact spelling its folder lists it by (`fsys.rs`): a different case, a different
//! Unicode form or a Windows short name is refused there, so none of them is a second way to a
//! name refused here.
//!
//! The list is of names that say what a file holds. It is not a promise that a file with an
//! ordinary name holds nothing: that is why a snapshot keeps no file contents.

/// Version-control metadata. Never source: the one thing read from `.git` is which commit is
/// checked out, by `revision.rs`, which opens the few files that say so and nothing else.
pub const VCS_DIRS: &[&str] = &[".git", ".hg", ".svn", ".bzr", ".jj", "_darcs"];

/// Folders of other people's code and of caches, which a project never wrote and which can be huge.
/// Nothing else is left out by its name alone: build output (`target`, `dist`, `build`) and folders
/// such as `venv` or `Pods` are a project's to declare in its `.gitignore`, and a folder with such
/// a name is as often source.
pub const IGNORED_DIRS: &[&str] = &[
    "node_modules",
    "bower_components",
    "jspm_packages",
    "__pycache__",
];

/// Every other name that begins with a dot is left out: a folder of an editor, a tool or a
/// credential store, or a file of local settings. These folders hold a project's own build and
/// deployment files and are read. Folders only: a file called `.github` is a dot-file like any other.
pub const HIDDEN_DIRS_READ: &[&str] = &[".github", ".gitlab", ".circleci", ".devcontainer"];

/// What a file's name ends with when it is source or prose: code a person wrote about credentials
/// (`CredentialsProvider.java`, `kubeconfig_loader.py`, `secrets.md`) rather than a file of them.
/// A name with one of these is refused only by `SECRET_NAMES` and `SECRET_SUFFIXES`.
pub const CODE_EXTENSIONS: &[&str] = &[
    "go", "java", "kt", "kts", "scala", "groovy", "py", "rb", "rs", "ts", "tsx", "js", "jsx",
    "mjs", "cjs", "cs", "fs", "vb", "c", "h", "cc", "cpp", "hpp", "m", "mm", "swift", "php", "ex",
    "exs", "erl", "clj", "dart", "lua", "pl", "r", "jl", "zig", "hs", "ml", "md", "mdx", "rst",
    "adoc", "html", "htm", "css", "scss", "less", "vue", "svelte", "proto", "graphql", "gql",
];

/// Files that hold credentials, by their whole name, whatever their extension says.
pub const SECRET_NAMES: &[&str] = &[
    ".npmrc",
    ".yarnrc.yml",
    ".pypirc",
    ".netrc",
    "_netrc",
    ".envrc",
    ".dev.vars",
    ".git-credentials",
    ".htpasswd",
    ".pgpass",
    "pgpass.conf",
    ".my.cnf",
    ".vault-token",
    ".vault_pass",
    ".dockercfg",
    ".boto",
    ".s3cfg",
    ".terraformrc",
    "terraform.rc",
    "application_default_credentials.json",
    "accesstokens.json",
    "azureprofile.json",
    "keystore.properties",
    "key.properties",
    "auth.json",
    "token.json",
    "local.settings.json",
    "wp-config.php",
    "admin.conf",
    "secring.gpg",
    "vault.yml",
    "vault.yaml",
];

/// ...by the name before its first dot: `credentials`, `credentials.json`, `secrets.yml`, a folder
/// called `secrets`. Not by how a longer name starts: `secret-santa.yaml` is read.
pub const SECRET_STEMS: &[&str] = &["credentials", "secrets", "secret", "htpasswd", "netrc"];

/// ...by how the name starts, whatever follows: `.env` and every `.env.*`, SSH keys of every
/// algorithm with their `-cert` and backup variants and a host's own, kubeconfig files, Ansible
/// vault passwords, and Terraform state with its workspace folder.
pub const SECRET_PREFIXES: &[&str] = &[
    ".env",
    "id_rsa",
    "id_dsa",
    "id_ecdsa",
    "id_ed25519",
    "ssh_host_",
    "kubeconfig",
    "vault_pass",
    "terraform.tfstate",
];

/// ...by how the name starts when it is a `.json` file: the key files cloud consoles hand out.
/// Only JSON: `serviceaccount.yaml` is a Kubernetes manifest, and holds no key.
pub const SECRET_JSON_PREFIXES: &[&str] = &[
    "service-account",
    "service_account",
    "serviceaccount",
    "client_secret",
    "firebase-adminsdk",
];

/// ...by how the name ends: environment files, private keys and key stores, Terraform state and
/// its inputs, and anything called `…credentials.json`. Not `.pem`: a certificate or a public key
/// is no secret, and a private one is known by what it says (`holds_private_key`).
pub const SECRET_SUFFIXES: &[&str] = &[
    ".env",
    ".key",
    ".p8",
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
    ".tfrc.json",
    ".kubeconfig",
    "credentials.json",
];

/// ...and by how the name ends before its last extension, after a `-`, `_` or `.`:
/// `db-secret.yaml`, `sealed-secrets.yml`, `app.secret.json`, `aws-credentials.ini`.
pub const SECRET_ENDINGS: &[&str] = &["secret", "secrets", "credentials"];

/// Secrets under a name too ordinary to refuse everywhere, known by the folder they are in. The
/// folders begin with a dot, so a source never reaches them; these are for a reader that does
/// (`draftcanvas check --repo`, which reads what a diagram cites wherever it is).
pub const SECRET_IN: &[(&str, &str)] = &[
    (".docker", "config.json"),
    (".kube", "config"),
    (".aws", "config"),
    (".ssh", "config"),
    // A repository's own settings: a remote's address there can carry a token.
    (".git", "config"),
];

/// What a private key says before it says anything else. A file whose text holds one of these is
/// not handed over, whatever it is called. `KEY_WORDS` is looked for after `KEY_OPENING` on the
/// same line, within `KEY_REACH` bytes, in any case and with a dash written as an escape
/// (`KEY_DASHES`): `-----BEGIN OPENSSH PRIVATE KEY-----`, `-----begin pgp private key block-----`.
pub const KEY_OPENING: &str = "-----BEGIN";
pub const KEY_WORDS: &str = "PRIVATE KEY";
pub const KEY_REACH: usize = 256;
/// Ways a `-` is written inside a string of JSON or of code.
pub const KEY_DASHES: &[&str] = &["\\U002D", "\\X2D"];
/// Formats with no such line: PuTTY's own, and an age identity. Looked for in upper case.
pub const KEY_LINES: &[&str] = &["PUTTY-USER-KEY-FILE-", "AGE-SECRET-KEY-1"];
/// A private key's opening line as base64, the way a Kubernetes Secret or a CI variable carries
/// one: plain, RSA, EC, DSA, OpenSSH, encrypted and PGP. A certificate's is not among them.
pub const KEY_BASE64: &[&str] = &[
    "LS0tLS1CRUdJTiBQUklWQVRFIEtF",
    "LS0tLS1CRUdJTiBSU0EgUFJJVkFURSBL",
    "LS0tLS1CRUdJTiBFQyBQUklWQVRFIEtF",
    "LS0tLS1CRUdJTiBEU0EgUFJJVkFURSBL",
    "LS0tLS1CRUdJTiBPUEVOU1NIIFBSSVZBVEUgS0VZ",
    "LS0tLS1CRUdJTiBFTkNSWVBURUQgUFJJVkFURSBL",
    "LS0tLS1CRUdJTiBQR1AgUFJJVkFURSBL",
];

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

/// Whether a name (in lower case) says it holds credentials.
fn secret(parent: Option<&str>, name: &str) -> bool {
    if SECRET_NAMES.contains(&name)
        || SECRET_SUFFIXES.iter().any(|suffix| name.ends_with(suffix))
        || parent.is_some_and(|parent| SECRET_IN.contains(&(lower(parent).as_str(), name)))
    {
        return true;
    }
    let (rest, extension) = name.rsplit_once('.').unwrap_or((name, ""));
    // Source and prose about credentials is not a file of them.
    if !extension.is_empty() && CODE_EXTENSIONS.contains(&extension) {
        return false;
    }
    let stem = name.split('.').next().unwrap_or(name);
    // A name with no extension ends where it ends; one with an extension, before it.
    let before = if rest.is_empty() { name } else { rest };
    SECRET_STEMS.contains(&stem)
        || SECRET_PREFIXES
            .iter()
            .any(|prefix| name.starts_with(prefix))
        || extension == "json"
            && SECRET_JSON_PREFIXES
                .iter()
                .any(|prefix| name.starts_with(prefix))
        || [before, name].iter().any(|whole| {
            SECRET_ENDINGS.iter().any(|ending| {
                whole
                    .strip_suffix(ending)
                    .is_some_and(|start| start.ends_with(['-', '_', '.']))
            })
        })
}

/// Why `name`, in the folder called `parent`, is neither listed nor read; `None` when it may be.
/// The same answer at any depth. `directory` says whether it is a folder, which matters for one
/// thing: the dot-folders that are read are read as folders only.
pub fn refused(parent: Option<&str>, name: &str, directory: bool) -> Option<Refused> {
    let name = lower(name);
    let name = name.as_str();
    if VCS_DIRS.contains(&name) {
        return Some(Refused::Vcs);
    }
    if IGNORED_DIRS.contains(&name) {
        return Some(Refused::Ignored);
    }
    if secret(parent, name) {
        return Some(Refused::Secret);
    }
    if name.starts_with('.') && !(directory && HIDDEN_DIRS_READ.contains(&name)) {
        return Some(Refused::Hidden);
    }
    None
}

/// Whether text holds a private key (`KEY_OPENING`, `KEY_LINES`, `KEY_BASE64`).
pub fn holds_private_key(bytes: &[u8]) -> bool {
    let has = |hay: &[u8], needle: &[u8]| hay.windows(needle.len()).any(|at| at == needle);
    if KEY_BASE64.iter().any(|line| has(bytes, line.as_bytes())) {
        return true;
    }
    // In upper case, with a dash that was written as an escape put back.
    let upper = bytes.to_ascii_uppercase();
    let mut text = Vec::with_capacity(upper.len());
    let mut at = 0;
    while at < upper.len() {
        match KEY_DASHES
            .iter()
            .find(|dash| upper[at..].starts_with(dash.as_bytes()))
        {
            Some(dash) => {
                text.push(b'-');
                at += dash.len();
            }
            None => {
                text.push(upper[at]);
                at += 1;
            }
        }
    }
    if KEY_LINES.iter().any(|line| has(&text, line.as_bytes())) {
        return true;
    }
    let opening = KEY_OPENING.as_bytes();
    let mut from = 0;
    while let Some(found) = text[from..]
        .windows(opening.len())
        .position(|at| at == opening)
    {
        let start = from + found + opening.len();
        let end = text.len().min(start + KEY_REACH);
        let line = &text[start..end];
        let line = &line[..line.iter().position(|b| *b == b'\n').unwrap_or(line.len())];
        if has(line, KEY_WORDS.as_bytes()) {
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

    /// The same names `tests/sources/refusals.test.ts` holds the other readers to.
    #[test]
    fn the_shared_list_of_names_is_refused_and_read_as_it_says() {
        // Refused as a file and as a folder alike.
        for (parent, name) in corpus("refused") {
            for directory in [false, true] {
                assert!(
                    refused(parent.as_deref(), &name, directory).is_some(),
                    "{parent:?} {name} (folder: {directory})"
                );
            }
        }
        for (parent, name) in corpus("read") {
            for directory in [false, true] {
                assert_eq!(
                    refused(parent.as_deref(), &name, directory),
                    None,
                    "{parent:?} {name} (folder: {directory})"
                );
            }
        }
        // The dot-folders that are read are read as folders, and are dot-files otherwise.
        for (_, name) in corpus("readAsFolderOnly") {
            assert_eq!(refused(None, &name, true), None, "{name}");
            assert_eq!(refused(None, &name, false), Some(Refused::Hidden), "{name}");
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
            ("node_modules", Refused::Ignored),
            (".env", Refused::Secret),
            (".env.production", Refused::Secret),
            ("prod.env", Refused::Secret),
            ("ID_RSA.pub", Refused::Secret),
            ("server.KEY", Refused::Secret),
            ("prod.tfvars", Refused::Secret),
            ("terraform.tfstate.d", Refused::Secret),
            ("db-secret.yaml", Refused::Secret),
            ("serviceAccountKey.json", Refused::Secret),
            (".vscode", Refused::Hidden),
            (".gitignore", Refused::Hidden),
        ] {
            assert_eq!(refused(None, name, false), Some(why), "{name}");
        }
        assert_eq!(
            refused(Some(".docker"), "config.json", false),
            Some(Refused::Secret)
        );
        assert_eq!(refused(Some("app"), "config.json", false), None);
        assert_eq!(refused(None, ".github", true), None);
        assert_eq!(refused(None, ".github", false), Some(Refused::Hidden));
    }

    /// Code and prose about credentials is read; a file of them is not. The line between the two
    /// is the name's ending, and the names an exact rule knows stay refused whatever theirs is.
    #[test]
    fn source_that_is_about_credentials_is_not_a_file_of_them() {
        for name in [
            "ServiceAccountController.java",
            "serviceaccount_controller.go",
            "serviceaccount.yaml",
            "client_secret_basic.go",
            "kubeconfig_loader.py",
            "credentials.ts",
            "secrets.md",
            "secret-santa.yaml",
            "public.pem",
            "terraform.tfstate.md",
            "id_rsa.md",
            "pods",
            "venv",
            "cvs",
        ] {
            assert_eq!(refused(None, name, false), None, "{name}");
        }
        for name in [
            "wp-config.php",
            "server.key",
            "prod.env",
            "credentials.json",
            "secrets.yml",
        ] {
            assert_eq!(refused(None, name, false), Some(Refused::Secret), "{name}");
        }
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
            "a/b ",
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
        assert_eq!(refused(None, "server.\u{212a}ey", false), None);
        assert_eq!(refused(None, "server.KEY", false), Some(Refused::Secret));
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
        assert!(holds_private_key(b"-----begin rsa private key-----"));
        assert!(holds_private_key(
            b"-----BEGIN                                        RSA PRIVATE KEY-----"
        ));
        assert!(holds_private_key(b"\"-\\u002d----BEGIN PRIVATE KEY-----\""));
        assert!(holds_private_key(b"AGE-SECRET-KEY-1QQQQQQQQQQQQQQQQ"));
        assert!(holds_private_key(
            b"tls.key: LS0tLS1CRUdJTiBSU0EgUFJJVkFURSBLRVktLS0tLQo="
        ));
        assert!(!holds_private_key(b"-----BEGIN CERTIFICATE-----\nMIID"));
        assert!(!holds_private_key(
            b"tls.crt: LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0tCg=="
        ));
        assert!(!holds_private_key(b"-----BEGIN PUBLIC KEY-----\nMIIB"));
        assert!(!holds_private_key(
            b"-----BEGIN CERTIFICATE-----\nnext line: PRIVATE KEY"
        ));
        assert!(!holds_private_key(b"a private key is kept elsewhere"));
        assert!(!holds_private_key(b""));
        assert!(!holds_private_key(b"-----BEGIN "));
    }
}
