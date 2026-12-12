/**
 * A saved relay: a name, an endpoint and whether it asks for an access token — never the token. What
 * someone keeps so they can switch between, say, their company's relay and one at home without typing
 * an address again, and what an administrator hands people as a `.draftrelay` file.
 *
 * A profile is made the moment someone connects to a relay; nobody has to set one up first. Its name
 * starts as the relay's host and can be changed. Everything read — from storage, another tab, or a
 * file someone was sent — is checked here before it is used, and a file is refused whole rather than
 * half-read: a profile that names an address is a profile about where traffic goes.
 */
import { endpointHost, parseEndpoint } from './relayEndpoint';

export const RELAY_FILE_FORMAT = 'draft-canvas-relay';
export const RELAY_FILE_VERSION = 1;
export const RELAY_FILE_EXTENSION = '.draftrelay';
export const MAX_RELAY_FILE_BYTES = 4 * 1024;
export const MAX_RELAY_NAME = 40;
/** Relays one device keeps. A person has a few; this is room for a consultant. */
export const MAX_RELAY_PROFILES = 20;

export type RelayAuthHint = 'none' | 'token';

export interface RelayProfile {
  id: string;
  name: string;
  /** Canonical (`relayEndpoint.ts`). */
  endpoint: string;
  /** What the relay said last time it was tested: whether to expect a token field. The relay's `hello` is the truth. */
  auth: RelayAuthHint;
  /** Where it came from: the person, a file they imported, or their organization's policy. */
  source: 'user' | 'import' | 'policy';
  updatedAt: number;
}

const PROFILE_ID = /^r_[0-9A-Za-z_-]{6,40}$/;

export const isRelayProfileId = (value: unknown): value is string => typeof value === 'string' && PROFILE_ID.test(value);

export function newRelayProfileId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `r_${Array.from(bytes, (byte) => byte.toString(36).padStart(2, '0')).join('').slice(0, 16)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A name as shown: trimmed, one line, short; the relay's host when there is none. */
export function relayName(name: unknown, endpoint: string): string {
  const text = typeof name === 'string' ? [...name].map((char) => (char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f ? ' ' : char)).join('').replace(/\s+/g, ' ').trim().slice(0, MAX_RELAY_NAME) : '';
  return text || endpointHost(endpoint);
}

/** A stored record made safe to use, or `null`. */
export function relayProfileOf(raw: unknown): RelayProfile | null {
  if (!isRecord(raw) || !isRelayProfileId(raw.id) || typeof raw.endpoint !== 'string') return null;
  const parsed = parseEndpoint(raw.endpoint);
  if (!parsed.ok || parsed.endpoint !== raw.endpoint) return null;
  const source = raw.source === 'import' || raw.source === 'policy' ? raw.source : 'user';
  return {
    id: raw.id,
    name: relayName(raw.name, parsed.endpoint),
    endpoint: parsed.endpoint,
    auth: raw.auth === 'token' ? 'token' : 'none',
    source,
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
  };
}

/* ----------------------------------------------------------------- files -- */

/**
 * A profile to hand someone: name, endpoint, and whether to expect a token. Built field by field, so
 * nothing else a profile might one day hold — and never a token — can end up in it.
 */
export function serializeRelayFile(profile: Pick<RelayProfile, 'name' | 'endpoint' | 'auth'>): string {
  return `${JSON.stringify({ format: RELAY_FILE_FORMAT, version: RELAY_FILE_VERSION, name: profile.name, endpoint: profile.endpoint, auth: profile.auth }, null, 2)}\n`;
}

export function relayFileName(name: string): string {
  const base = name.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().replace(/\s+/g, '-').slice(0, 40) || 'relay';
  return `${base}${RELAY_FILE_EXTENSION}`;
}

export type RelayFileResult = { ok: true; name: string; endpoint: string; auth: RelayAuthHint } | { ok: false; error: string };

const FILE_KEYS = new Set(['format', 'version', 'name', 'endpoint', 'auth']);
/** Field names that would mean someone put a secret in the file. Refused, never stored or shown. */
const SECRET_KEYS = /token|secret|password|credential|key|bearer|auth[a-z]/i;

/** Reads a `.draftrelay` file strictly. */
export function readRelayFile(text: string): RelayFileResult {
  if (text.length > MAX_RELAY_FILE_BYTES) return { ok: false, error: 'That file is too large to be a relay profile.' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'That file isn’t a relay profile.' };
  }
  if (!isRecord(raw) || raw.format !== RELAY_FILE_FORMAT) return { ok: false, error: 'That file isn’t a relay profile.' };
  if (!Number.isInteger(raw.version) || (raw.version as number) < 1) return { ok: false, error: 'That relay profile has no version.' };
  if ((raw.version as number) > RELAY_FILE_VERSION) return { ok: false, error: 'That relay profile was made by a newer Draft Canvas. Update to use it.' };
  for (const key of Object.keys(raw)) {
    if (SECRET_KEYS.test(key) && key !== 'auth') return { ok: false, error: 'That relay profile contains a credential. Profiles never hold one; ask for a file without it.' };
    if (!FILE_KEYS.has(key)) return { ok: false, error: `That relay profile has something this version doesn’t know (${key.slice(0, 20)}).` };
  }
  if (typeof raw.endpoint !== 'string') return { ok: false, error: 'That relay profile has no address.' };
  const parsed = parseEndpoint(raw.endpoint);
  if (!parsed.ok) return { ok: false, error: 'That relay profile’s address can’t be used.' };
  if (raw.auth !== undefined && raw.auth !== 'none' && raw.auth !== 'token') return { ok: false, error: 'That relay profile isn’t valid.' };
  return { ok: true, name: relayName(raw.name, parsed.endpoint), endpoint: parsed.endpoint, auth: raw.auth === 'token' ? 'token' : 'none' };
}
