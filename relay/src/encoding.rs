//! Base64, hex, hashing and randomness: the little the relay needs, without a crate for each.

use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

const STANDARD: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const URL_SAFE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn base64(bytes: &[u8], alphabet: &[u8; 64], pad: bool) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        let digits = chunk.len() + 1;
        for i in 0..4 {
            if i < digits {
                out.push(char::from(alphabet[((n >> (18 - 6 * i)) & 63) as usize]));
            } else if pad {
                out.push('=');
            }
        }
    }
    out
}

/// RFC 4648 base64 with padding (the WebSocket handshake's).
pub fn base64_standard(bytes: &[u8]) -> String {
    base64(bytes, STANDARD, true)
}

/// RFC 4648 base64url without padding (room ids, secrets, tickets).
pub fn base64url(bytes: &[u8]) -> String {
    base64(bytes, URL_SAFE, false)
}

pub fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(char::from(DIGITS[usize::from(byte >> 4)]));
        out.push(char::from(DIGITS[usize::from(byte & 15)]));
    }
    out
}

/// 64 hex digits, either case, as 32 bytes.
pub fn parse_sha256_hex(text: &str) -> Option<[u8; 32]> {
    let bytes = text.as_bytes();
    if bytes.len() != 64 {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, pair) in bytes.chunks(2).enumerate() {
        let high = char::from(pair[0]).to_digit(16)?;
        let low = char::from(pair[1]).to_digit(16)?;
        out[i] = u8::try_from(high * 16 + low).ok()?;
    }
    Some(out)
}

pub fn sha256(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

/// Equal in time that doesn't depend on where the two first differ (lengths are not secret).
pub fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && bool::from(a.ct_eq(b))
}

/// `^[A-Za-z0-9_-]{len}$`: room and channel ids (22), owner secrets, tickets and their hashes (43).
pub fn is_base64url(text: &str, len: usize) -> bool {
    text.len() == len
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Random bytes from the operating system. Without them the relay can't make a secret, so it stops.
pub fn random<const N: usize>() -> [u8; N] {
    let mut out = [0u8; N];
    if let Err(error) = getrandom::fill(&mut out) {
        // Nothing sensible can continue without randomness; abort rather than make guessable tags.
        eprintln!("draft-canvas-relay: the operating system's random source failed: {error}");
        std::process::exit(1);
    }
    out
}

const BASE36: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";

/// `g_` and 12 base36 characters drawn from `next` without modulo bias.
pub fn guest_tag_from(mut next: impl FnMut() -> [u8; 16]) -> String {
    let mut tag = String::from("g_");
    while tag.len() < 14 {
        for byte in next() {
            // 252 = 7 × 36: dropping the four values above it keeps every character equally likely.
            if byte < 252 && tag.len() < 14 {
                tag.push(char::from(BASE36[usize::from(byte % 36)]));
            }
        }
    }
    tag
}

pub fn guest_tag() -> String {
    guest_tag_from(random::<16>)
}

pub fn is_guest_tag(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() == 14
        && text.starts_with("g_")
        && bytes[2..]
            .iter()
            .all(|b| b.is_ascii_digit() || b.is_ascii_lowercase())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_base64_both_ways() {
        assert_eq!(base64_standard(b""), "");
        assert_eq!(base64_standard(b"f"), "Zg==");
        assert_eq!(base64_standard(b"fo"), "Zm8=");
        assert_eq!(base64_standard(b"foo"), "Zm9v");
        assert_eq!(base64url(&[0xfb, 0xff]), "-_8");
        assert_eq!(base64url(&[0u8; 32]).len(), 43);
    }

    #[test]
    fn hashes_and_compares() {
        let digest = sha256(b"abc");
        assert_eq!(
            hex(&digest),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(parse_sha256_hex(&hex(&digest).to_uppercase()), Some(digest));
        assert_eq!(parse_sha256_hex("zz"), None);
        assert_eq!(parse_sha256_hex(&"g".repeat(64)), None);
        assert!(same(b"abc", b"abc"));
        assert!(!same(b"abc", b"abd"));
        assert!(!same(b"abc", b"ab"));
    }

    #[test]
    fn checks_base64url_ids() {
        assert!(is_base64url("AbCdEfGhIjKlMnOpQrStU_", 22));
        assert!(!is_base64url("AbCdEfGhIjKlMnOpQrStU", 22));
        assert!(!is_base64url("AbCdEfGhIjKlMnOpQrSt==", 22));
        assert!(!is_base64url("AbCdEfGhIjKlMnOpQrStU+", 22));
    }

    #[test]
    fn makes_unbiased_guest_tags() {
        let tags: std::collections::HashSet<String> = (0..200).map(|_| guest_tag()).collect();
        assert_eq!(tags.len(), 200);
        assert!(tags.iter().all(|tag| is_guest_tag(tag)));
        // Bytes at 252 and above are skipped, never folded onto the low characters.
        let mut bytes = [255u8; 16];
        bytes[..12].fill(37);
        assert_eq!(guest_tag_from(|| bytes), "g_111111111111");
        assert!(!is_guest_tag("g_ABC000000000"));
        assert!(!is_guest_tag("host"));
    }
}
