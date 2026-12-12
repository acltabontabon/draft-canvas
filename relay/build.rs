//! The relay ships with the app's version: `DCR_BUILD_VERSION` when set (release jobs and
//! container builds, whose context is `relay/` alone), else `../package.json` when built from the
//! repository, else a placeholder that says it is a development build.

use std::path::Path;

fn main() {
    println!("cargo:rerun-if-changed=../package.json");
    println!("cargo:rerun-if-env-changed=DCR_BUILD_VERSION");
    // The variable first: a desktop preview's tag may lead package.json, and a container build
    // has no package.json in its context at all.
    let version = std::env::var("DCR_BUILD_VERSION")
        .ok()
        .filter(|v| valid(v))
        .or_else(|| {
            std::fs::read_to_string(Path::new("../package.json"))
                .ok()
                .and_then(|text| version_of(&text))
        })
        .unwrap_or_else(|| "0.0.0-dev".to_owned());
    println!("cargo:rustc-env=DCR_VERSION={version}");
}

/// The top-level `"version"` string, found without a JSON parser (build scripts keep no dependencies).
fn version_of(text: &str) -> Option<String> {
    let at = text.find("\"version\"")?;
    let rest = text[at + "\"version\"".len()..]
        .trim_start()
        .strip_prefix(':')?;
    let rest = rest.trim_start().strip_prefix('"')?;
    let value = &rest[..rest.find('"')?];
    valid(value).then(|| value.to_owned())
}

fn valid(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'+'))
}
