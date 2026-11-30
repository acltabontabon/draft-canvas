//! Custom relays (Bring Your Own Relay), as far as the shell is concerned: access tokens in the
//! platform's keychain, the organization's collaboration policy, and the webview's `connect-src`.
//!
//! The page does all the networking and all the deciding (`src/collab/relayPolicy.ts`). The shell
//! only keeps a token for an exact relay endpoint, reads a policy file an administrator protected, and
//! — when that policy names the only relays allowed — writes exactly those into the webview's CSP
//! before the window exists, so the list is the webview's to enforce and not only the page's. There
//! is no command here that connects anywhere.

use crate::errors::{AppError, ErrorKind};
use serde::Serialize;

/// Where an administrator puts the policy. Readable by everyone, writable only by an administrator.
#[cfg(target_os = "macos")]
const POLICY_PATH: &str = "/Library/Application Support/Draft Canvas/policy.json";
#[cfg(all(unix, not(target_os = "macos")))]
const POLICY_PATH: &str = "/etc/draft-canvas/policy.json";
/// `HKLM\SOFTWARE\Policies\Draft Canvas`, value `CollaborationPolicy`: where Group Policy and device
/// management write, and only an administrator can.
#[cfg(windows)]
const POLICY_KEY: &str = r"SOFTWARE\Policies\Draft Canvas";
#[cfg(windows)]
const POLICY_VALUE: &str = "CollaborationPolicy";

const MAX_POLICY_BYTES: u64 = 64 * 1024;
const MAX_ENDPOINT: usize = 255;
/// As many relays as the page's `readPolicy` takes.
const MAX_POLICY_RELAYS: usize = 20;
const KEYCHAIN_SERVICE: &str = "Draft Canvas relay access token";

/// What reading the policy found. The page reads the text itself (`readPolicy`); anything but
/// `none` and a readable, protected file turns collaboration off there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase", tag = "state")]
#[ts(rename = "RelayPolicyRead")]
pub enum PolicyRead {
    /// No policy configured: collaboration is the person's to choose.
    None,
    Present {
        text: String,
        location: String,
    },
    /// Present, but someone other than an administrator could change it, so it isn't trusted.
    /// Only a policy file can be; Windows reads the policy from HKLM, which only administrators
    /// write, so it never makes one (the page still reads the same type everywhere).
    #[cfg_attr(windows, allow(dead_code))]
    Unprotected {
        location: String,
    },
    Unreadable {
        location: String,
        problem: String,
    },
}

/* ------------------------------------------------------------- endpoints -- */

fn is_loopback(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]")
}

/// The canonical endpoint for `input`, the same rules as `src/collab/relayEndpoint.ts`'s
/// `parseEndpoint`: `wss://host[:port][/base]`, `ws://` only for this device, no credentials, query or
/// fragment, default port dropped, trailing slashes and a trailing dot on the host dropped.
pub fn canonical_endpoint(input: &str) -> Option<String> {
    let raw = input.trim();
    if raw.is_empty()
        || raw.len() > MAX_ENDPOINT
        || raw.chars().any(|c| c.is_whitespace() || c.is_control())
        || raw.contains(['?', '#'])
    {
        return None;
    }
    let scheme = raw
        .split_once("://")
        .map(|(scheme, _)| scheme.to_ascii_lowercase());
    let with_scheme = if scheme.is_some() {
        raw.to_string()
    } else {
        format!("wss://{raw}")
    };
    let url = url::Url::parse(&with_scheme).ok()?;
    if !url.username().is_empty()
        || url.password().is_some()
        || raw
            .split("//")
            .nth(1)
            .is_some_and(|rest| rest.split('/').next().unwrap_or("").contains('@'))
    {
        return None;
    }
    let host = url.host_str()?.trim_end_matches('.').to_string();
    if host.is_empty() || host.contains('%') {
        return None;
    }
    let secure = match scheme.as_deref().unwrap_or("wss") {
        "wss" | "https" => true,
        "ws" | "http" if is_loopback(&host) => false,
        _ => return None,
    };
    let port = match url.port() {
        Some(port) if port != if secure { 443 } else { 80 } => format!(":{port}"),
        _ => String::new(),
    };
    let path = url.path().trim_end_matches('/');
    let endpoint = format!("{}://{host}{port}{path}", if secure { "wss" } else { "ws" });
    (endpoint.len() <= MAX_ENDPOINT).then_some(endpoint)
}

/// `endpoint` when it is already exactly canonical: what a token may be kept under.
fn exact_endpoint(endpoint: &str) -> Result<&str, AppError> {
    match canonical_endpoint(endpoint) {
        Some(canonical) if canonical == endpoint => Ok(endpoint),
        _ => Err(AppError::new(
            ErrorKind::Invalid,
            "That isn't a relay address.",
        )),
    }
}

fn origin_of(endpoint: &str) -> Option<String> {
    let url = url::Url::parse(endpoint).ok()?;
    let host = url.host_str()?;
    Some(match url.port() {
        Some(port) => format!("{}://{host}:{port}", url.scheme()),
        None => format!("{}://{host}", url.scheme()),
    })
}

/* ---------------------------------------------------------------- policy -- */

/// What the policy allows, as far as the shell needs to know it.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Managed {
    /// `Some` when only these relays may be used (canonical endpoints); `None` when any may.
    pub only: Option<Vec<String>>,
    pub peer_to_peer: bool,
}

/// The parts of a policy's text the shell acts on. Anything it can't read is the page's to refuse;
/// here it means "no relay may be used", the safe reading.
pub fn managed_from(text: &str) -> Managed {
    // Read exactly as the page's `readPolicy` reads it: anything it would refuse, this refuses too, so
    // a policy the page turns collaboration off for never leaves `wss:` open in the webview's CSP.
    let refused = Managed {
        only: Some(Vec::new()),
        peer_to_peer: false,
    };
    let Ok(serde_json::Value::Object(root)) = serde_json::from_str::<serde_json::Value>(text)
    else {
        return refused;
    };
    if root.get("schemaVersion").and_then(|v| v.as_u64()) != Some(1)
        || root
            .keys()
            .any(|key| key != "schemaVersion" && key != "collaboration")
    {
        return refused;
    }
    let empty = serde_json::Map::new();
    let collab = match root.get("collaboration") {
        None => &empty,
        Some(serde_json::Value::Object(collab)) => collab,
        Some(_) => return refused,
    };
    const KNOWN: [&str; 4] = ["peerToPeer", "unknownRelays", "relays", "defaultRelay"];
    if collab.keys().any(|key| !KNOWN.contains(&key.as_str())) {
        return refused;
    }
    let flag = |key: &str| match collab.get(key) {
        None => Some(true),
        Some(serde_json::Value::Bool(value)) => Some(*value),
        Some(_) => None,
    };
    let (Some(peer_to_peer), Some(unknown_relays)) = (flag("peerToPeer"), flag("unknownRelays"))
    else {
        return refused;
    };
    let mut only = Vec::new();
    let mut take = |value: Option<&serde_json::Value>| -> bool {
        match value.and_then(|v| v.as_str()).and_then(canonical_endpoint) {
            Some(endpoint) => {
                if !only.contains(&endpoint) {
                    only.push(endpoint);
                }
                true
            }
            None => false,
        }
    };
    match collab.get("relays") {
        None => {}
        Some(serde_json::Value::Array(listed)) if listed.len() <= MAX_POLICY_RELAYS => {
            for entry in listed {
                if !entry.is_object() || !take(entry.get("endpoint")) {
                    return refused;
                }
            }
        }
        Some(_) => return refused,
    }
    if collab.contains_key("defaultRelay") && !take(collab.get("defaultRelay")) {
        return refused;
    }
    Managed {
        only: (!unknown_relays).then_some(only),
        peer_to_peer,
    }
}

/// The policy as configured on this device.
pub fn read_policy() -> PolicyRead {
    read_policy_from_platform()
}

#[cfg(unix)]
fn read_policy_from_platform() -> PolicyRead {
    read_policy_file(std::path::Path::new(POLICY_PATH))
}

/// Reads a policy file only if an administrator protects it: the file and its folder owned by root,
/// and neither writable by its group or anyone else. A policy anyone could write is no policy.
#[cfg(unix)]
pub(crate) fn read_policy_file(path: &std::path::Path) -> PolicyRead {
    use std::os::unix::fs::MetadataExt;
    let location = path.display().to_string();
    let meta = match std::fs::metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return PolicyRead::None,
        Err(error) => {
            return PolicyRead::Unreadable {
                location,
                problem: error.to_string(),
            }
        }
    };
    if !meta.is_file() {
        return PolicyRead::Unreadable {
            location,
            problem: "It isn't a file.".into(),
        };
    }
    let protected = |meta: &std::fs::Metadata| meta.uid() == 0 && meta.mode() & 0o022 == 0;
    let parent_ok = path
        .parent()
        .and_then(|parent| std::fs::metadata(parent).ok())
        .is_some_and(|parent| protected(&parent));
    if !(protected(&meta) || cfg!(test) && test_owner_ok(&meta)) || !(parent_ok || cfg!(test)) {
        return PolicyRead::Unprotected { location };
    }
    if meta.len() > MAX_POLICY_BYTES {
        return PolicyRead::Unreadable {
            location,
            problem: "It is too large.".into(),
        };
    }
    match std::fs::read_to_string(path) {
        Ok(text) => PolicyRead::Present { text, location },
        Err(error) => PolicyRead::Unreadable {
            location,
            problem: error.to_string(),
        },
    }
}

/// In tests a temporary file can't be root's: one not writable by others stands in for it.
#[cfg(unix)]
fn test_owner_ok(meta: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    meta.mode() & 0o022 == 0
}

#[cfg(windows)]
fn read_policy_from_platform() -> PolicyRead {
    use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
    let location = format!(r"HKEY_LOCAL_MACHINE\{POLICY_KEY}\{POLICY_VALUE}");
    let wide = |text: &str| {
        text.encode_utf16()
            .chain(std::iter::once(0))
            .collect::<Vec<u16>>()
    };
    let (key, value) = (wide(POLICY_KEY), wide(POLICY_VALUE));
    let mut size: u32 = 0;
    // SAFETY: both names are NUL-terminated UTF-16; asking for the size first passes no buffer.
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            key.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut size,
        )
    };
    if status == ERROR_FILE_NOT_FOUND {
        return PolicyRead::None;
    }
    if status != ERROR_SUCCESS {
        return PolicyRead::Unreadable {
            location,
            problem: format!("Windows error {status}"),
        };
    }
    if u64::from(size) > MAX_POLICY_BYTES * 2 {
        return PolicyRead::Unreadable {
            location,
            problem: "It is too large.".into(),
        };
    }
    let mut buffer = vec![0u16; (size as usize).div_ceil(2)];
    // SAFETY: `buffer` holds `size` bytes, as the call above said it needs.
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            key.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            buffer.as_mut_ptr().cast(),
            &mut size,
        )
    };
    if status != ERROR_SUCCESS {
        return PolicyRead::Unreadable {
            location,
            problem: format!("Windows error {status}"),
        };
    }
    let text = String::from_utf16_lossy(&buffer);
    PolicyRead::Present {
        text: text.trim_end_matches('\0').to_string(),
        location,
    }
}

#[cfg(not(any(unix, windows)))]
fn read_policy_from_platform() -> PolicyRead {
    PolicyRead::None
}

/// What a policy read now means for the shell: nothing configured allows everything; anything
/// configured that can't be trusted or read allows nothing.
pub fn managed() -> Managed {
    match read_policy() {
        PolicyRead::None => Managed {
            only: None,
            peer_to_peer: true,
        },
        PolicyRead::Present { text, .. } => managed_from(&text),
        PolicyRead::Unprotected { .. } | PolicyRead::Unreadable { .. } => Managed {
            only: Some(Vec::new()),
            peer_to_peer: false,
        },
    }
}

/// The webview's CSP for this policy, from the one in `tauri.conf.json`: where only listed relays may
/// be used, `wss:` (and this device's loopback) gives way to exactly their origins, and the app's own
/// relay goes too where peer-to-peer is off. Nothing else in the policy is touched.
pub fn managed_csp(csp: &str, managed: &Managed) -> String {
    let Some(only) = &managed.only else {
        return if managed.peer_to_peer {
            csp.to_string()
        } else {
            csp.replace(" wss://relay.draftcanvas.dev", "")
        };
    };
    let origins: Vec<String> = only
        .iter()
        .filter_map(|endpoint| origin_of(endpoint))
        .collect();
    csp.split(';')
        .map(|directive| {
            let trimmed = directive.trim();
            if !trimmed.starts_with("connect-src") {
                return trimmed.to_string();
            }
            let mut sources: Vec<String> = trimmed
                .split_whitespace()
                .filter(|source| {
                    *source != "wss:"
                        && !source.starts_with("ws://localhost")
                        && !source.starts_with("ws://127.0.0.1")
                })
                .filter(|source| managed.peer_to_peer || *source != "wss://relay.draftcanvas.dev")
                .map(str::to_string)
                .collect();
            for origin in &origins {
                if !sources.contains(origin) {
                    sources.push(origin.clone());
                }
            }
            sources.join(" ")
        })
        .collect::<Vec<_>>()
        .join("; ")
}

/// Whether a token may be kept for `endpoint` under the policy in force.
fn allowed(endpoint: &str) -> Result<(), AppError> {
    match managed().only {
        Some(only) if !only.iter().any(|listed| listed == endpoint) => Err(AppError::new(
            ErrorKind::PermissionDenied,
            "Your organization doesn't allow this relay.",
        )),
        _ => Ok(()),
    }
}

/* ---------------------------------------------------------------- tokens -- */

/// The token kept for exactly `endpoint`, if any.
pub fn secret_get(endpoint: &str) -> Result<Option<String>, AppError> {
    let endpoint = exact_endpoint(endpoint)?;
    allowed(endpoint)?;
    keychain::get(endpoint)
}

pub fn secret_set(endpoint: &str, token: &str) -> Result<(), AppError> {
    let endpoint = exact_endpoint(endpoint)?;
    allowed(endpoint)?;
    if token.len() < 8
        || token.len() > 512
        || !token.bytes().all(|byte| (0x21..=0x7e).contains(&byte))
    {
        return Err(AppError::new(
            ErrorKind::Invalid,
            "That isn't an access token.",
        ));
    }
    keychain::set(endpoint, token)
}

/// Removing is always allowed, even for a relay the policy no longer lists.
pub fn secret_delete(endpoint: &str) -> Result<(), AppError> {
    keychain::delete(exact_endpoint(endpoint)?)
}

/// Whether tokens can be kept on this platform at all.
pub fn secrets_supported() -> bool {
    keychain::SUPPORTED
}

#[cfg(target_os = "macos")]
mod keychain {
    use super::KEYCHAIN_SERVICE;
    use crate::errors::{AppError, ErrorKind};
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };

    pub const SUPPORTED: bool = true;
    /// `errSecItemNotFound`.
    const NOT_FOUND: i32 = -25300;

    fn failed(error: security_framework::base::Error) -> AppError {
        AppError::new(
            ErrorKind::Io,
            format!(
                "The keychain refused: {}",
                error.message().unwrap_or_else(|| error.code().to_string())
            ),
        )
    }

    pub fn get(endpoint: &str) -> Result<Option<String>, AppError> {
        match get_generic_password(KEYCHAIN_SERVICE, endpoint) {
            Ok(bytes) => Ok(String::from_utf8(bytes).ok()),
            Err(error) if error.code() == NOT_FOUND => Ok(None),
            Err(error) => Err(failed(error)),
        }
    }

    pub fn set(endpoint: &str, token: &str) -> Result<(), AppError> {
        set_generic_password(KEYCHAIN_SERVICE, endpoint, token.as_bytes()).map_err(failed)
    }

    pub fn delete(endpoint: &str) -> Result<(), AppError> {
        match delete_generic_password(KEYCHAIN_SERVICE, endpoint) {
            Ok(()) => Ok(()),
            Err(error) if error.code() == NOT_FOUND => Ok(()),
            Err(error) => Err(failed(error)),
        }
    }
}

#[cfg(windows)]
mod keychain {
    use super::KEYCHAIN_SERVICE;
    use crate::errors::{AppError, ErrorKind};
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_NOT_FOUND};
    use windows_sys::Win32::Security::Credentials::{
        CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE,
        CRED_TYPE_GENERIC,
    };

    pub const SUPPORTED: bool = true;

    fn target(endpoint: &str) -> Vec<u16> {
        format!("{KEYCHAIN_SERVICE}: {endpoint}")
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect()
    }

    fn failed(code: u32) -> AppError {
        AppError::new(
            ErrorKind::Io,
            format!("Windows Credential Manager refused (error {code})."),
        )
    }

    pub fn get(endpoint: &str) -> Result<Option<String>, AppError> {
        let name = target(endpoint);
        let mut found: *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: `name` is NUL-terminated; on success `found` is freed with `CredFree` below.
        let ok = unsafe { CredReadW(name.as_ptr(), CRED_TYPE_GENERIC, 0, &mut found) };
        if ok == 0 {
            // SAFETY: reads this thread's last error, set by the call above.
            let code = unsafe { GetLastError() };
            return if code == ERROR_NOT_FOUND {
                Ok(None)
            } else {
                Err(failed(code))
            };
        }
        // SAFETY: `found` points at a credential Windows filled in; its blob is `CredentialBlobSize` bytes.
        let token = unsafe {
            let credential = &*found;
            let bytes = std::slice::from_raw_parts(
                credential.CredentialBlob,
                credential.CredentialBlobSize as usize,
            )
            .to_vec();
            CredFree(found.cast());
            bytes
        };
        Ok(String::from_utf8(token).ok())
    }

    pub fn set(endpoint: &str, token: &str) -> Result<(), AppError> {
        let mut name = target(endpoint);
        let mut blob = token.as_bytes().to_vec();
        // SAFETY: zeroed is a valid empty CREDENTIALW; every pointer set below outlives the call.
        let mut credential: CREDENTIALW = unsafe { std::mem::zeroed() };
        credential.Type = CRED_TYPE_GENERIC;
        credential.TargetName = name.as_mut_ptr();
        credential.CredentialBlobSize = blob.len() as u32;
        credential.CredentialBlob = blob.as_mut_ptr();
        credential.Persist = CRED_PERSIST_LOCAL_MACHINE;
        // SAFETY: `credential` is fully initialised for a generic credential.
        if unsafe { CredWriteW(&credential, 0) } == 0 {
            // SAFETY: reads this thread's last error.
            return Err(failed(unsafe { GetLastError() }));
        }
        Ok(())
    }

    pub fn delete(endpoint: &str) -> Result<(), AppError> {
        let name = target(endpoint);
        // SAFETY: `name` is NUL-terminated.
        if unsafe { CredDeleteW(name.as_ptr(), CRED_TYPE_GENERIC, 0) } == 0 {
            // SAFETY: reads this thread's last error.
            let code = unsafe { GetLastError() };
            if code != ERROR_NOT_FOUND {
                return Err(failed(code));
            }
        }
        Ok(())
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod keychain {
    use crate::errors::{AppError, ErrorKind};

    pub const SUPPORTED: bool = false;

    pub fn get(_endpoint: &str) -> Result<Option<String>, AppError> {
        Ok(None)
    }

    pub fn set(_endpoint: &str, _token: &str) -> Result<(), AppError> {
        Err(AppError::new(
            ErrorKind::Unsupported,
            "Tokens can't be kept on this platform.",
        ))
    }

    pub fn delete(_endpoint: &str) -> Result<(), AppError> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_endpoints_match_the_page() {
        // The same table as tests/collab/relay-endpoint.test.ts: a token must be kept under exactly
        // the spelling the page asks for.
        for (input, expected) in [
            ("relay.example.com", "wss://relay.example.com"),
            ("https://relay.example.com/", "wss://relay.example.com"),
            ("WSS://Relay.Example.COM", "wss://relay.example.com"),
            ("https://relay.example.com:443", "wss://relay.example.com"),
            (
                "relay.example.com:8443/collab/",
                "wss://relay.example.com:8443/collab",
            ),
            ("https://relay.example.com.", "wss://relay.example.com"),
            ("https://10.0.0.5:9000", "wss://10.0.0.5:9000"),
            ("https://[FD00:0:0::1]", "wss://[fd00::1]"),
            ("http://localhost:8080", "ws://localhost:8080"),
            ("ws://[::1]:8080", "ws://[::1]:8080"),
            (
                "https://rеlay.example.com",
                "wss://xn--rlay-v4d.example.com",
            ),
        ] {
            assert_eq!(
                canonical_endpoint(input).as_deref(),
                Some(expected),
                "{input}"
            );
        }
        for input in [
            "",
            "http://relay.example.com",
            "ws://10.0.0.5",
            "https://user:pw@relay.example.com",
            "https://t@relay.example.com",
            "https://relay.example.com/?t=1",
            "https://relay.example.com#x",
            "ftp://relay.example.com",
            "https://relay example.com",
        ] {
            assert_eq!(canonical_endpoint(input), None, "{input}");
        }
    }

    #[test]
    fn only_exact_endpoints_hold_tokens() {
        assert!(exact_endpoint("wss://relay.example.com").is_ok());
        assert!(exact_endpoint("https://relay.example.com").is_err());
        assert!(exact_endpoint("wss://relay.example.com/").is_err());
    }

    #[test]
    fn a_policy_listing_its_relays_narrows_the_csp_to_them() {
        let csp = "default-src 'self'; connect-src ipc: http://ipc.localhost wss://relay.draftcanvas.dev wss: ws://localhost:* ws://127.0.0.1:* https://raw.githubusercontent.com; object-src 'none'";
        let open = managed_from(r#"{"schemaVersion":1}"#);
        assert_eq!(managed_csp(csp, &open), csp);

        let listed = managed_from(
            r#"{"schemaVersion":1,"collaboration":{"unknownRelays":false,"peerToPeer":false,"relays":[{"endpoint":"https://relay.corp.internal:8443/collab"}]}}"#,
        );
        assert_eq!(
            listed.only.as_deref(),
            Some(&["wss://relay.corp.internal:8443/collab".to_string()][..])
        );
        let narrowed = managed_csp(csp, &listed);
        assert!(narrowed.contains("connect-src ipc: http://ipc.localhost https://raw.githubusercontent.com wss://relay.corp.internal:8443"));
        assert!(
            !narrowed.contains("wss:;")
                && !narrowed.contains(" wss: ")
                && !narrowed.contains("relay.draftcanvas.dev")
                && !narrowed.contains("ws://localhost")
        );
        assert!(
            narrowed.starts_with("default-src 'self'") && narrowed.ends_with("object-src 'none'")
        );

        // Unreadable or of an unknown version: nothing may be used, the safe reading.
        for text in [
            "nope",
            r#"{"schemaVersion":2}"#,
            r#"{"schemaVersion":1,"collaboration":{"unknownRelays":false,"relays":[{"endpoint":"http://x.example"}]}}"#,
            // Whatever the page's reader refuses, so is it here: the CSP never stays wider than the app.
            r#"[]"#,
            r#"{"schemaVersion":1,"extra":true}"#,
            r#"{"schemaVersion":1,"collaboration":[]}"#,
            r#"{"schemaVersion":1,"collaboration":{"peerToPeer":"no"}}"#,
            r#"{"schemaVersion":1,"collaboration":{"unknownRelays":0}}"#,
            r#"{"schemaVersion":1,"collaboration":{"allowRelays":false}}"#,
            r#"{"schemaVersion":1,"collaboration":{"relays":[{"name":"No address"}]}}"#,
            r#"{"schemaVersion":1,"collaboration":{"relays":["wss://relay.example.com"]}}"#,
            r#"{"schemaVersion":1,"collaboration":{"relays":{}}}"#,
            r#"{"schemaVersion":1,"collaboration":{"defaultRelay":null}}"#,
            r#"{"schemaVersion":1,"collaboration":{"unknownRelays":true,"defaultRelay":"ftp://x.example"}}"#,
        ] {
            let refused = managed_from(text);
            assert_eq!(refused.only.as_deref(), Some(&[][..]), "{text}");
            assert!(!managed_csp(csp, &refused).contains("wss:"), "{text}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_policy_anyone_could_write_is_not_trusted() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("policy.json");
        assert_eq!(read_policy_file(&path), PolicyRead::None);
        std::fs::write(&path, r#"{"schemaVersion":1}"#).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o666)).unwrap();
        assert!(matches!(
            read_policy_file(&path),
            PolicyRead::Unprotected { .. }
        ));
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert!(matches!(
            read_policy_file(&path),
            PolicyRead::Present { .. }
        ));
    }
}
