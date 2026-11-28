/**
 * SHA-256 and HMAC-SHA-256, for the one place a page has no `crypto.subtle`: a guest's page served
 * by the desktop app over the local network is plain `http://`, an insecure context, where browsers
 * leave it out. The token's proof to the desktop's server (`socket.ts`) needs it there; everywhere
 * else uses WebCrypto. FIPS 180-4, checked against the standard's own vectors and RFC 4231's.
 */

import { sha256 } from '../../lib/sha256';

export { sha256 };

const encoder = new TextEncoder();

/** HMAC-SHA-256 of `message` under `key` (both as UTF-8), as lowercase hex. */
export function hmacSha256Hex(key: string, message: string): string {
  let keyBytes: Uint8Array = encoder.encode(key);
  if (keyBytes.length > 64) keyBytes = sha256(keyBytes);
  const block = new Uint8Array(64);
  block.set(keyBytes);
  const inner = new Uint8Array(64 + encoder.encode(message).length);
  inner.set(block.map((byte) => byte ^ 0x36));
  inner.set(encoder.encode(message), 64);
  const outer = new Uint8Array(64 + 32);
  outer.set(block.map((byte) => byte ^ 0x5c));
  outer.set(sha256(inner), 64);
  return Array.from(sha256(outer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
