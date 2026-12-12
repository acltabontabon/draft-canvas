/**
 * A custom relay's address, read once and written one way (`docs/reference/relay-protocol.md#endpoints`).
 *
 * People paste what they have: `relay.example.com`, `https://relay.example.com/collab`, a `wss://`
 * address. All of them mean the same relay, so each is turned into one canonical endpoint —
 * `wss://host[:port][/base]` — which is what is saved, what a session link carries, and what a
 * channel's keys are bound to. Two spellings of one address must never disagree about any of those.
 *
 * Nothing is guessed that would change where traffic goes: a path or port the person typed is kept,
 * an address that would be sent unencrypted across a network is refused rather than quietly upgraded,
 * and credentials, queries and fragments are refused rather than stripped (an access token pasted into
 * a URL is a mistake to point out, not to keep). Private names and addresses are normal here: a relay
 * on a company network is the point.
 */

export const MAX_ENDPOINT_LENGTH = 255;

export type EndpointProblem =
  | 'empty'
  | 'not-an-address'
  | 'insecure'
  | 'credentials'
  | 'query'
  | 'too-long';

export type EndpointResult = { ok: true; endpoint: string } | { ok: false; problem: EndpointProblem };

/** What to tell someone whose address can't be used, in words that need no networking. */
export const ENDPOINT_PROBLEMS: Record<EndpointProblem, string> = {
  empty: 'Enter the relay’s address.',
  'not-an-address': 'That doesn’t look like a relay address. It usually starts with https:// or wss://.',
  insecure: 'A relay on another machine needs an encrypted address: https:// or wss://.',
  credentials: 'Leave the access token out of the address. If the relay needs one, you’ll be asked for it.',
  query: 'Remove the part after ? or # from the address.',
  'too-long': 'That address is too long.',
};

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Whether `hostname` (as `URL` writes it) is this device. */
export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

/**
 * The canonical endpoint for what someone typed or pasted, or why it can't be one. Accepts a bare host
 * (`relay.example.com`, `relay.example.com:8443/base`), `https://` and `wss://`, and — only for this
 * device — `http://` and `ws://`.
 */
export function parseEndpoint(input: string): EndpointResult {
  const raw = input.trim();
  if (raw === '') return { ok: false, problem: 'empty' };
  if (raw.length > MAX_ENDPOINT_LENGTH) return { ok: false, problem: 'too-long' };
  // Whitespace or control characters inside an address are never part of it.
  if (/\s/.test(raw) || [...raw].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f)) return { ok: false, problem: 'not-an-address' };
  if (/[?#]/.test(raw)) return { ok: false, problem: 'query' };
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(raw)?.[1]?.toLowerCase();
  let url: URL;
  try {
    url = new URL(scheme ? raw : `wss://${raw}`);
  } catch {
    return { ok: false, problem: 'not-an-address' };
  }
  if (url.username !== '' || url.password !== '' || /^[^/]*\/\/[^/]*@/.test(raw)) return { ok: false, problem: 'credentials' };
  const hostname = url.hostname.replace(/\.$/, '');
  if (hostname === '' || hostname.includes('%')) return { ok: false, problem: 'not-an-address' };
  const loopback = isLoopbackHost(hostname);
  let secure: boolean;
  switch (scheme ?? 'wss') {
    case 'wss':
    case 'https':
      secure = true;
      break;
    case 'ws':
    case 'http':
      if (!loopback) return { ok: false, problem: 'insecure' };
      secure = false;
      break;
    default:
      return { ok: false, problem: 'not-an-address' };
  }
  // The default port says nothing; any other is the person's choice and kept.
  const port = url.port && url.port !== (secure ? '443' : '80') ? `:${url.port}` : '';
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '');
  const endpoint = `${secure ? 'wss' : 'ws'}://${hostname}${port}${path}`;
  if (endpoint.length > MAX_ENDPOINT_LENGTH) return { ok: false, problem: 'too-long' };
  return { ok: true, endpoint };
}

/** The canonical endpoint `text` names, or `null`. Equal to `text` exactly when `text` is already canonical. */
export function canonicalEndpoint(text: string): string | null {
  const parsed = parseEndpoint(text);
  return parsed.ok ? parsed.endpoint : null;
}

/** The host (and port, if not the default) to show for an endpoint: what people recognise. */
export function endpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}

/** Whether an endpoint is on this device, where an unencrypted socket never crosses a network. */
export function endpointIsLocal(endpoint: string): boolean {
  try {
    return isLoopbackHost(new URL(endpoint).hostname);
  } catch {
    return false;
  }
}

/** The address of `path` (`r/<room>`, `probe`, …) on `endpoint`. */
export function endpointUrl(endpoint: string, path: string): string {
  return `${endpoint}/${path}`;
}

/** The page origin `connect-src` needs for `endpoint`: scheme, host and port. */
export function endpointOrigin(endpoint: string): string {
  const url = new URL(endpoint);
  return `${url.protocol}//${url.host}`;
}
