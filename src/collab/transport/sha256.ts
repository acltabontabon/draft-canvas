/**
 * SHA-256 and HMAC-SHA-256, for the one place a page has no `crypto.subtle`: a guest's page served
 * by the desktop app over the local network is plain `http://`, an insecure context, where browsers
 * leave it out. The token's proof to the desktop's server (`socket.ts`) needs it there; everywhere
 * else uses WebCrypto. FIPS 180-4, checked against the standard's own vectors and RFC 4231's.
 */

export { hmacSha256Hex, sha256 } from '../../lib/sha256';
