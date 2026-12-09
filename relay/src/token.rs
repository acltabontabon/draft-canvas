//! Access tokens: `dcr_<id>_<secret>`, where the secret is 32 random bytes as base64url. The relay
//! keeps only each token's SHA-256 (of the whole string), compares in constant time, and never logs
//! a token or a hash; only the id, which is not secret, appears in logs and `check-config`.

use crate::clock;
use crate::encoding::{base64url, hex, is_base64url, random, same, sha256};

pub const PREFIX: &str = "dcr_";
const SECRET_LEN: usize = 43;
/// Longest token the relay will hash: anything longer is not one of ours.
pub const MAX_TOKEN_LEN: usize = 256;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TokenEntry {
    pub id: String,
    pub sha256: [u8; 32],
    /// Unix milliseconds; `None` never expires.
    pub expires: Option<i64>,
}

impl TokenEntry {
    pub fn expired_at(&self, now_ms: i64) -> bool {
        self.expires.is_some_and(|at| now_ms >= at)
    }
}

/// `^[a-z0-9-]{1,32}$`: no underscore, so the id is always the part before the secret.
pub fn valid_id(id: &str) -> bool {
    (1..=32).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// The id of a token in our format, or `None`. Says nothing about whether the token is valid.
pub fn id_of(token: &str) -> Option<&str> {
    let rest = token.strip_prefix(PREFIX)?;
    if rest.len() < SECRET_LEN + 2 {
        return None;
    }
    // Checked: this is text from the network, read before the token is verified, and a split inside
    // a character panics. The relay is built to abort on a panic, so one frame from anyone who could
    // reach it ended every room it carried.
    let (id, secret) = rest.split_at_checked(rest.len() - SECRET_LEN - 1)?;
    let secret = secret.strip_prefix('_')?;
    (valid_id(id) && is_base64url(secret, SECRET_LEN)).then_some(id)
}

pub fn random_id() -> String {
    hex(&random::<4>())
}

/// A new token for `id`: 32 random bytes.
pub fn generate(id: &str) -> String {
    format!("{PREFIX}{id}_{}", base64url(&random::<32>()))
}

pub fn hash(token: &str) -> [u8; 32] {
    sha256(token.as_bytes())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    Valid,
    Expired,
    Unknown,
}

/// The configured tokens, replaced whole on reload.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TokenSet {
    entries: Vec<TokenEntry>,
}

impl TokenSet {
    pub fn new(entries: Vec<TokenEntry>) -> Self {
        Self { entries }
    }

    pub fn entries(&self) -> &[TokenEntry] {
        &self.entries
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Checks a presented token against every entry, without stopping at the first match, so the
    /// time taken doesn't say which entry (if any) it was. Returns the verdict and the matching hash.
    pub fn verify(&self, token: &str, now_ms: i64) -> (Verdict, Option<[u8; 32]>) {
        if token.is_empty() || token.len() > MAX_TOKEN_LEN {
            return (Verdict::Unknown, None);
        }
        let digest = hash(token);
        let mut found: Option<&TokenEntry> = None;
        for entry in &self.entries {
            if same(&entry.sha256, &digest) {
                found = Some(entry);
            }
        }
        match found {
            None => (Verdict::Unknown, None),
            Some(entry) if entry.expired_at(now_ms) => (Verdict::Expired, Some(digest)),
            Some(_) => (Verdict::Valid, Some(digest)),
        }
    }

    /// Where a token already accepted stands now: still valid, expired, or gone after a reload.
    pub fn status(&self, digest: &[u8; 32], now_ms: i64) -> Verdict {
        let mut found: Option<&TokenEntry> = None;
        for entry in &self.entries {
            if same(&entry.sha256, digest) {
                found = Some(entry);
            }
        }
        match found {
            None => Verdict::Unknown,
            Some(entry) if entry.expired_at(now_ms) => Verdict::Expired,
            Some(_) => Verdict::Valid,
        }
    }

    pub fn all_expired(&self, now_ms: i64) -> bool {
        !self.entries.is_empty() && self.entries.iter().all(|e| e.expired_at(now_ms))
    }
}

/// What `token new` prints: the TOML to paste into the configuration.
pub fn config_snippet(id: &str, token: &str, expires: Option<i64>) -> String {
    let mut out = format!(
        "[[auth.tokens]]\nid = \"{id}\"\nsha256 = \"{}\"\n",
        hex(&hash(token))
    );
    if let Some(at) = expires {
        out.push_str(&format!("expires = \"{}\"\n", clock::format_rfc3339(at)));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn makes_tokens_in_its_own_format() {
        let id = random_id();
        assert_eq!(id.len(), 8);
        assert!(valid_id(&id));
        let token = generate(&id);
        assert_eq!(token.len(), 4 + 8 + 1 + 43);
        assert_eq!(id_of(&token), Some(id.as_str()));
        assert_ne!(generate(&id), token);
    }

    #[test]
    fn reads_the_id_even_when_the_secret_has_underscores() {
        let token = format!("dcr_team-a_{}", "_".repeat(43));
        assert_eq!(id_of(&token), Some("team-a"));
        assert_eq!(id_of("dcr__xyz"), None);
        assert_eq!(id_of(&format!("dcr_UP_{}", "a".repeat(43))), None);
        assert_eq!(id_of(&format!("dcr_ok_{}", "a".repeat(42))), None);
        assert_eq!(id_of(&format!("xyz_ok_{}", "a".repeat(43))), None);
        assert_eq!(id_of(""), None);
        // Anyone can present any text. Where the secret would start can fall inside a character
        // of more than one byte, which is not a place a string can be split.
        assert_eq!(id_of(&format!("dcr_é{}", "a".repeat(43))), None);
        assert_eq!(id_of(&format!("dcr_ok_{}é", "a".repeat(41))), None);
        assert!(!valid_id(""));
        assert!(!valid_id(&"a".repeat(33)));
        assert!(!valid_id("a_b"));
    }

    #[test]
    fn verifies_by_hash_and_expiry() {
        let good = generate("good");
        let old = generate("old");
        let set = TokenSet::new(vec![
            TokenEntry {
                id: "good".into(),
                sha256: hash(&good),
                expires: Some(2_000),
            },
            TokenEntry {
                id: "old".into(),
                sha256: hash(&old),
                expires: Some(1_000),
            },
        ]);
        assert_eq!(
            set.verify(&good, 1_500),
            (Verdict::Valid, Some(hash(&good)))
        );
        assert_eq!(set.verify(&old, 1_500).0, Verdict::Expired);
        assert_eq!(set.verify(&old, 999).0, Verdict::Valid);
        assert_eq!(set.verify(&generate("good"), 0).0, Verdict::Unknown);
        assert_eq!(set.verify("", 0).0, Verdict::Unknown);
        assert_eq!(
            set.verify(&"x".repeat(MAX_TOKEN_LEN + 1), 0).0,
            Verdict::Unknown
        );
        assert_eq!(set.status(&hash(&good), 2_000), Verdict::Expired);
        assert_eq!(set.status(&hash("gone"), 0), Verdict::Unknown);
        assert!(!set.all_expired(1_500));
        assert!(set.all_expired(2_000));
    }

    #[test]
    fn prints_a_snippet_with_the_hash_not_the_token() {
        let token = generate("ab12cd34");
        let snippet = config_snippet("ab12cd34", &token, Some(1_814_313_600_000));
        assert!(snippet.contains(&hex(&hash(&token))));
        assert!(!snippet.contains(&token));
        assert!(snippet.contains("expires = \"2027-06-30T00:00:00Z\""));
        let parsed: toml::Value = toml::from_str(&snippet).expect("snippet is TOML");
        assert!(parsed.get("auth").is_some());
    }
}
