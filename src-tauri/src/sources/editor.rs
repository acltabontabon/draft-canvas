//! Opening a source's file in the person's own editor, at a line.
//!
//! The page chooses nothing about how. It names a file of a connected source by its relative path
//! and a line; which editor is one of the fixed list below, set in Settings; and the address that
//! is opened is built here, from the folder's canonical path and names that were each checked. The
//! page never supplies an address, a scheme or an absolute path, and `open_external`
//! (`commands/documents.rs`), which takes a link from the page, still opens web and mail links only.
//!
//! Every byte of the path that is not a letter, a digit, `-`, `.`, `_`, `~` or the `/` between two
//! names is percent-encoded, so no name can end the path early, add a query or start another
//! address. Off until an editor is chosen.

use serde::{Deserialize, Serialize};
use std::path::Path;

/// The editors a file can be opened in. A new one is added here, with its address, and nowhere
/// else: `SourceEditor` in `src/desktop/api.ts` lists the same names.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum SourceEditor {
    #[default]
    #[serde(rename = "none")]
    None,
    #[serde(rename = "vscode")]
    VsCode,
    #[serde(rename = "cursor")]
    Cursor,
    #[serde(rename = "idea")]
    IntelliJIdea,
    #[serde(rename = "zed")]
    Zed,
}

impl SourceEditor {
    pub fn is_none(&self) -> bool {
        *self == Self::None
    }

    /// What the program is called, for the one sentence that asks the person about it.
    pub fn program(&self) -> Option<&'static str> {
        match self {
            Self::None => None,
            Self::VsCode => Some("Visual Studio Code"),
            Self::Cursor => Some("Cursor"),
            Self::IntelliJIdea => Some("IntelliJ IDEA"),
            Self::Zed => Some("Zed"),
        }
    }
}

/// Files an editor loads as a project or a workspace instead of showing as text: opening one
/// applies the settings, tasks and run configurations written in it, which is more than looking
/// at a file. By how the name ends, in any case, for a file or a folder on the way to one:
///
/// - `.code-workspace`: a VS Code or Cursor workspace, with its folders, settings and tasks;
/// - `.sublime-project`, `.sublime-workspace`: the same for Sublime Text, which several editors import;
/// - `.ipr`, `.iws`, `.iml`: an IntelliJ project, workspace and module;
/// - `.sln`, `.xcworkspace`, `.xcodeproj`, `.pbxproj`: a Visual Studio solution and an Xcode
///   workspace or project (the last two are folders: nothing inside one is opened either).
///
/// Build files (`pom.xml`, `build.gradle`, `package.json`) are not here: most editors show them as
/// the text they are, and they are what a reference most often points at. A JetBrains IDE imports
/// some of them (`JETBRAINS_BUILD_FILES`), and does not open those.
const PROJECT_FILES: &[&str] = &[
    ".code-workspace",
    ".sublime-project",
    ".sublime-workspace",
    ".ipr",
    ".iws",
    ".iml",
    ".sln",
    ".xcworkspace",
    ".xcodeproj",
    ".pbxproj",
];

/// Build scripts a JetBrains IDE offers to import as a project when one is opened. An import runs
/// the build's own code (a Gradle script is a program; a Maven build loads its extensions), which
/// is more than looking at a file. By the whole name, in any case. Only for those editors: the
/// others show these as the text they are.
const JETBRAINS_BUILD_FILES: &[&str] = &[
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
    "settings.gradle",
    "settings.gradle.kts",
];

/// Whether any name of `path` is one `editor` would treat as a project or a workspace.
pub fn defines_a_project(editor: SourceEditor, path: &str) -> bool {
    let jetbrains = matches!(editor, SourceEditor::IntelliJIdea);
    path.split('/').any(|name| {
        let name = name.to_ascii_lowercase();
        PROJECT_FILES.iter().any(|ending| name.ends_with(ending))
            || (jetbrains && JETBRAINS_BUILD_FILES.contains(&name.as_str()))
    })
}

/// The last line that can be asked for. Past any file that is read, and short of a number an
/// editor might read as something else.
pub const MAX_LINE: u32 = 1_000_000;

fn encoded(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~' | b'/') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// An absolute path as the path of an address, always beginning with `/`. A Windows path with a
/// drive letter becomes `/C:/Users/…`; one on a network share, or spelled any other way, has no
/// address and is not opened.
fn address_path(path: &str, windows: bool) -> Option<String> {
    if !windows {
        return path.starts_with('/').then(|| path.to_string());
    }
    let bytes = path.as_bytes();
    let drive = bytes.len() > 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && bytes[2] == b'\\'
        && !path[3..].contains([':', '/']);
    drive.then(|| format!("/{}", path.replace('\\', "/")))
}

fn address(editor: SourceEditor, path: &str, windows: bool, line: Option<u32>) -> Option<String> {
    let path = encoded(&address_path(path, windows)?);
    let line = line.filter(|line| (1..=MAX_LINE).contains(line));
    let at = line.map(|line| format!(":{line}")).unwrap_or_default();
    Some(match editor {
        SourceEditor::None => return None,
        SourceEditor::VsCode => format!("vscode://file{path}{at}"),
        SourceEditor::Cursor => format!("cursor://file{path}{at}"),
        SourceEditor::Zed => format!("zed://file{path}{at}"),
        SourceEditor::IntelliJIdea => {
            // IntelliJ takes the path as a value, where a `/` is as safe as a letter.
            let line = line.map(|line| format!("&line={line}")).unwrap_or_default();
            format!("idea://open?file={path}{line}")
        }
    })
}

/// The address that opens `file` (absolute, canonical) at `line` in `editor`. `None` when no editor
/// is chosen, or the path is one no address can carry (not text, or a network share).
pub fn editor_address(editor: SourceEditor, file: &Path, line: Option<u32>) -> Option<String> {
    address(editor, file.to_str()?, cfg!(windows), line)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::Url;

    const EDITORS: [(SourceEditor, &str); 4] = [
        (SourceEditor::VsCode, "vscode"),
        (SourceEditor::Cursor, "cursor"),
        (SourceEditor::IntelliJIdea, "idea"),
        (SourceEditor::Zed, "zed"),
    ];

    #[test]
    fn each_editor_has_its_own_address_and_none_has_none() {
        let path = "/Users/me/shop/src/App.java";
        assert_eq!(
            address(SourceEditor::VsCode, path, false, Some(12)).unwrap(),
            "vscode://file/Users/me/shop/src/App.java:12"
        );
        assert_eq!(
            address(SourceEditor::Cursor, path, false, None).unwrap(),
            "cursor://file/Users/me/shop/src/App.java"
        );
        assert_eq!(
            address(SourceEditor::Zed, path, false, Some(1)).unwrap(),
            "zed://file/Users/me/shop/src/App.java:1"
        );
        assert_eq!(
            address(SourceEditor::IntelliJIdea, path, false, Some(7)).unwrap(),
            "idea://open?file=/Users/me/shop/src/App.java&line=7"
        );
        assert_eq!(address(SourceEditor::None, path, false, Some(1)), None);
    }

    /// Whatever a file is called, the address is still that editor's, and its path is still the
    /// file: nothing in a name ends the path, adds a query, or begins another address.
    #[test]
    fn no_name_breaks_out_of_the_address() {
        for name in [
            "a b.txt",
            "a?x=1.txt",
            "a#frag.txt",
            "a&line=1.txt",
            "a%2e%2e%2f.txt",
            "a%00.txt",
            "a;b.txt",
            "a@host.txt",
            "a\"'<>.txt",
            "a\n.txt",
            "a\u{202e}txt.exe",
            "://evil.example/x",
            "file=..",
            "üñí.md",
            "a+b.txt",
            "a=b.txt",
            "a$(id).txt",
            "a`id`.txt",
            "a|b.txt",
        ] {
            let path = format!("/work/shop/{name}");
            for (editor, scheme) in EDITORS {
                let made = address(editor, &path, false, Some(3)).unwrap();
                assert!(
                    made.bytes().all(|b| b.is_ascii_graphic()),
                    "{made:?} holds something that is not plain"
                );
                let url = Url::parse(&made).unwrap_or_else(|e| panic!("{made}: {e}"));
                assert_eq!(url.scheme(), scheme, "{made}");
                assert_eq!(url.fragment(), None, "{made}");
                assert!(
                    url.username().is_empty() && url.password().is_none(),
                    "{made}"
                );
                let decode = |text: &str| {
                    let mut bytes = Vec::new();
                    let raw = text.as_bytes();
                    let mut i = 0;
                    while i < raw.len() {
                        if raw[i] == b'%' {
                            bytes.push(u8::from_str_radix(&text[i + 1..i + 3], 16).unwrap());
                            i += 3;
                        } else {
                            bytes.push(raw[i]);
                            i += 1;
                        }
                    }
                    String::from_utf8(bytes).unwrap()
                };
                if editor == SourceEditor::IntelliJIdea {
                    assert_eq!(url.host_str(), Some("open"), "{made}");
                    let query: Vec<&str> = url.query().unwrap().split('&').collect();
                    assert_eq!(query.len(), 2, "{made}");
                    assert_eq!(
                        decode(query[0].strip_prefix("file=").unwrap()),
                        path,
                        "{made}"
                    );
                    assert_eq!(query[1], "line=3");
                } else {
                    assert_eq!(url.host_str(), Some("file"), "{made}");
                    assert_eq!(url.query(), None, "{made}");
                    assert_eq!(decode(url.path()), format!("{path}:3"), "{made}");
                }
            }
        }
    }

    #[test]
    fn a_line_is_a_small_positive_number_or_left_out() {
        let path = "/work/a.txt";
        for line in [Some(0), Some(MAX_LINE + 1), Some(u32::MAX), None] {
            assert_eq!(
                address(SourceEditor::Zed, path, false, line).unwrap(),
                "zed://file/work/a.txt"
            );
            assert_eq!(
                address(SourceEditor::IntelliJIdea, path, false, line).unwrap(),
                "idea://open?file=/work/a.txt"
            );
        }
        assert_eq!(
            address(SourceEditor::Zed, path, false, Some(MAX_LINE)).unwrap(),
            "zed://file/work/a.txt:1000000"
        );
    }

    /// Windows paths cannot be opened from a Mac, but what becomes of their spellings can be held.
    #[test]
    fn a_windows_path_needs_a_drive_letter_and_nothing_else_odd() {
        assert_eq!(
            address(
                SourceEditor::VsCode,
                r"C:\Users\me\shop\App.java",
                true,
                Some(4)
            )
            .unwrap(),
            "vscode://file/C%3A/Users/me/shop/App.java:4"
        );
        assert_eq!(
            address(SourceEditor::IntelliJIdea, r"D:\work\a b.txt", true, None).unwrap(),
            "idea://open?file=/D%3A/work/a%20b.txt"
        );
        for path in [
            r"\\server\share\x.txt",
            r"\\?\C:\x.txt",
            r"\\?\UNC\server\share\x.txt",
            r"\\.\PhysicalDrive0",
            r"C:x.txt",
            r"C:\",
            r"\x.txt",
            r"x.txt",
            r"C:\a\b.txt:stream",
            r"C:\a/b.txt",
            "/unix/path",
            "",
        ] {
            assert_eq!(
                address(SourceEditor::VsCode, path, true, None),
                None,
                "{path}"
            );
        }
        // And a path that is not absolute has no address on any platform.
        for path in ["relative/x.txt", "", "C:\\x.txt"] {
            assert_eq!(
                address(SourceEditor::VsCode, path, false, None),
                None,
                "{path}"
            );
        }
    }

    #[test]
    fn a_file_an_editor_would_load_as_a_project_is_not_one_to_open() {
        for path in [
            "shop.code-workspace",
            "tools/Shop.CODE-WORKSPACE",
            "shop.sublime-project",
            "shop.sublime-workspace",
            "shop.ipr",
            "shop.iws",
            "orders/orders.iml",
            "Shop.sln",
            "ios/Shop.xcworkspace/contents.xcworkspacedata",
            "ios/Shop.xcodeproj/project.pbxproj",
        ] {
            for (editor, _) in EDITORS {
                assert!(defines_a_project(editor, path), "{path}");
            }
        }
        for path in [
            "pom.xml",
            "build.gradle.kts",
            "package.json",
            "docker-compose.yml",
            "src/Workspace.java",
            "docs/code-workspace.md",
            "solution.md",
        ] {
            assert!(!defines_a_project(SourceEditor::VsCode, path), "{path}");
        }
        for (editor, _) in EDITORS {
            assert!(editor.program().is_some());
        }
        // IntelliJ offers to import a build script as a project, and an import runs the build's
        // own code: for it, the build scripts are project files too.
        for path in [
            "pom.xml",
            "orders/POM.xml",
            "build.gradle",
            "build.gradle.kts",
            "settings.gradle",
            "orders/settings.gradle.kts",
        ] {
            assert!(
                defines_a_project(SourceEditor::IntelliJIdea, path),
                "{path}"
            );
            assert!(!defines_a_project(SourceEditor::Zed, path), "{path}");
        }
        for path in [
            "docs/pom.xml.md",
            "src/build.gradle.txt",
            "gradle.properties",
        ] {
            assert!(
                !defines_a_project(SourceEditor::IntelliJIdea, path),
                "{path}"
            );
        }
        assert_eq!(SourceEditor::None.program(), None);
    }

    #[test]
    fn the_names_the_page_uses_are_the_ones_stored() {
        for (editor, name) in EDITORS {
            assert_eq!(serde_json::to_value(editor).unwrap(), name);
            assert_eq!(
                serde_json::from_value::<SourceEditor>(serde_json::json!(name)).unwrap(),
                editor
            );
        }
        assert_eq!(serde_json::to_value(SourceEditor::None).unwrap(), "none");
        assert!(serde_json::from_value::<SourceEditor>(serde_json::json!("emacs")).is_err());
    }
}
