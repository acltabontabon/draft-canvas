/**
 * Which collaboration connections this device may make: the one gate every one of them passes.
 *
 * Most people have no policy at all, and everything is allowed. An organization can set one — a file
 * an administrator places on a managed machine (read by the desktop shell), or a self-hosted web build
 * made with `VITE_COLLAB_POLICY` — to turn peer-to-peer off, limit which custom relays may be used,
 * and offer its own relays ready to pick.
 *
 * Every socket a session opens asks here first, at the moment it opens: `transport/relayV2.ts` will
 * open nothing for an endpoint `allowRelay` refuses, and the peer-to-peer transports nothing while
 * `allowPeerToPeer` says no. So starting, joining, testing, reconnecting and resuming all meet the
 * same rule, and a policy that changes mid-session stops the next connection as well as ending the
 * current one (`onPolicyChange`).
 *
 * A policy that is present but can't be read is not ignored: collaboration is off until it is fixed,
 * because "no policy" and "a policy we failed to read" must never look the same.
 *
 * This is a guard-rail for managed devices, not a boundary against whoever administers the device,
 * and in a browser it is the app's own check unless the build's CSP names the same relays.
 */
// With its extension: vite.config.ts reads this module under Node, which resolves no other way.
import { canonicalEndpoint, parseEndpoint } from './relayEndpoint.ts';

export const POLICY_SCHEMA_VERSION = 1;
const MAX_POLICY_BYTES = 64 * 1024;
const MAX_POLICY_RELAYS = 20;
const MAX_NAME = 40;

export interface PolicyRelay {
  name: string;
  /** Canonical. */
  endpoint: string;
}

export type PolicyState =
  /** Nothing configured: every connection is the person's choice. */
  | { kind: 'none' }
  | { kind: 'valid'; source: PolicySource }
  /** Configured but unreadable, malformed, of an unknown version, or not protected: collaboration is off. */
  | { kind: 'invalid'; source: PolicySource; problem: string };

export type PolicySource = 'device' | 'build';

export interface CollabPolicy {
  state: PolicyState;
  /** Direct peer-to-peer sessions (and the desktop's local network sharing). */
  peerToPeer: boolean;
  /** Custom relays the policy doesn't list. */
  unknownRelays: boolean;
  relays: readonly PolicyRelay[];
  /** The relay new sessions start on, if the policy names one. */
  defaultRelay: string | null;
}

export const NO_POLICY: CollabPolicy = Object.freeze<CollabPolicy>({ state: { kind: 'none' }, peerToPeer: true, unknownRelays: true, relays: [], defaultRelay: null });

/** What an invalid policy leaves: nothing. Also what a policy the shell couldn't trust or read means. */
export function lockedOut(source: PolicySource, problem: string): CollabPolicy {
  return { state: { kind: 'invalid', source, problem }, peerToPeer: false, unknownRelays: false, relays: [], defaultRelay: null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads a policy file's text strictly. Unknown top-level or collaboration keys are refused rather than
 * skipped: a key misspelled by an administrator must not silently allow what they meant to forbid.
 */
export function readPolicy(text: string, source: PolicySource): CollabPolicy {
  if (text.length > MAX_POLICY_BYTES) return lockedOut(source, 'The policy file is too large.');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return lockedOut(source, 'The policy file isn’t valid JSON.');
  }
  if (!isRecord(raw)) return lockedOut(source, 'The policy file isn’t a JSON object.');
  const version = raw.schemaVersion;
  if (version !== POLICY_SCHEMA_VERSION) {
    return lockedOut(source, typeof version === 'number' && version > POLICY_SCHEMA_VERSION ? 'The policy file needs a newer Draft Canvas.' : 'The policy file has no known schemaVersion.');
  }
  for (const key of Object.keys(raw)) if (key !== 'schemaVersion' && key !== 'collaboration') return lockedOut(source, `The policy file has an unknown key: ${key}.`);
  const collab = raw.collaboration === undefined ? {} : raw.collaboration;
  if (!isRecord(collab)) return lockedOut(source, '“collaboration” must be an object.');
  const known = new Set(['peerToPeer', 'unknownRelays', 'relays', 'defaultRelay']);
  for (const key of Object.keys(collab)) if (!known.has(key)) return lockedOut(source, `The policy file has an unknown key: collaboration.${key}.`);
  for (const key of ['peerToPeer', 'unknownRelays'] as const) {
    if (collab[key] !== undefined && typeof collab[key] !== 'boolean') return lockedOut(source, `collaboration.${key} must be true or false.`);
  }
  const relays: PolicyRelay[] = [];
  if (collab.relays !== undefined) {
    if (!Array.isArray(collab.relays) || collab.relays.length > MAX_POLICY_RELAYS) return lockedOut(source, `collaboration.relays must be a list of at most ${MAX_POLICY_RELAYS}.`);
    for (const entry of collab.relays) {
      if (!isRecord(entry) || typeof entry.endpoint !== 'string') return lockedOut(source, 'Each relay needs an endpoint.');
      const parsed = parseEndpoint(entry.endpoint);
      if (!parsed.ok) return lockedOut(source, `A relay endpoint can’t be used: ${entry.endpoint}`);
      const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim().slice(0, MAX_NAME) : new URL(parsed.endpoint).host;
      if (!relays.some((relay) => relay.endpoint === parsed.endpoint)) relays.push({ name, endpoint: parsed.endpoint });
    }
  }
  let defaultRelay: string | null = null;
  if (collab.defaultRelay !== undefined) {
    const parsed = typeof collab.defaultRelay === 'string' ? parseEndpoint(collab.defaultRelay) : null;
    if (!parsed?.ok) return lockedOut(source, 'collaboration.defaultRelay isn’t a relay address.');
    defaultRelay = parsed.endpoint;
    if (!relays.some((relay) => relay.endpoint === defaultRelay)) relays.unshift({ name: new URL(defaultRelay).host, endpoint: defaultRelay });
  }
  return {
    state: { kind: 'valid', source },
    peerToPeer: collab.peerToPeer !== false,
    unknownRelays: collab.unknownRelays !== false,
    relays,
    defaultRelay,
  };
}

/* ------------------------------------------------------------- the gate -- */

declare const VETTED: unique symbol;
/**
 * An endpoint the policy allowed when it was vetted. The only way to make one is `vetRelay`
 * (`tests/collab/relay-gate.test.ts` holds that), and the transport checks it again when it opens.
 */
export type VettedEndpoint = string & { readonly [VETTED]: true };

// Declared here as well as in vite-env.d.ts: vite.config.ts reads this module too, where the define
// doesn't exist, and `typeof` keeps that harmless.
declare const __COLLAB_POLICY__: string | undefined;

let current: CollabPolicy = buildPolicy();
const listeners = new Set<(policy: CollabPolicy) => void>();

/** The policy a self-hosted web build was made with, if any (`VITE_COLLAB_POLICY`). */
function buildPolicy(): CollabPolicy {
  const text = typeof __COLLAB_POLICY__ === 'string' ? __COLLAB_POLICY__.trim() : '';
  return text ? readPolicy(text, 'build') : NO_POLICY;
}

export function currentPolicy(): CollabPolicy {
  return current;
}

/**
 * Replaces the policy in force (the desktop shell's, when it is read or changes). A build's own policy
 * can't be replaced from inside the page: it is the deployment's, not the device's.
 */
export function setPolicy(policy: CollabPolicy): void {
  if (current.state.kind !== 'none' && current.state.source === 'build') return;
  if (samePolicy(current, policy)) return;
  current = policy;
  for (const listener of [...listeners]) listener(policy);
}

/** Called whenever the policy in force changes, so a session it now forbids can end. */
export function onPolicyChange(listener: (policy: CollabPolicy) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function samePolicy(a: CollabPolicy, b: CollabPolicy): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export type RelayVerdict = { ok: true; endpoint: VettedEndpoint } | { ok: false; reason: 'address' | 'not-allowed' | 'policy-invalid'; message: string };

export const POLICY_INVALID_MESSAGE = 'Collaboration is turned off on this device: its organization policy can’t be read.';
export const RELAY_NOT_ALLOWED_MESSAGE = 'Your organization doesn’t allow this relay.';
export const PEER_TO_PEER_NOT_ALLOWED_MESSAGE = 'Your organization allows sessions only through its own relays.';

/** Whether `endpoint` (any form people type) may be used now, as its canonical, vetted form. */
export function vetRelay(endpoint: string, policy: CollabPolicy = current): RelayVerdict {
  const parsed = parseEndpoint(endpoint);
  if (!parsed.ok) return { ok: false, reason: 'address', message: 'That isn’t a relay address.' };
  if (policy.state.kind === 'invalid') return { ok: false, reason: 'policy-invalid', message: POLICY_INVALID_MESSAGE };
  const listed = policy.relays.some((relay) => relay.endpoint === parsed.endpoint);
  if (!listed && !policy.unknownRelays) return { ok: false, reason: 'not-allowed', message: RELAY_NOT_ALLOWED_MESSAGE };
  return { ok: true, endpoint: parsed.endpoint as VettedEndpoint };
}

/** The transport's own check, at the moment a socket opens: throws when the policy now forbids it. */
export function assertRelayAllowed(endpoint: VettedEndpoint): void {
  const verdict = vetRelay(endpoint);
  if (!verdict.ok || verdict.endpoint !== endpoint || canonicalEndpoint(endpoint) !== endpoint) throw new PolicyRefusal(verdict.ok ? RELAY_NOT_ALLOWED_MESSAGE : verdict.message);
}

/** Whether a direct peer-to-peer session (or local network sharing) may be made now. */
export function peerToPeerAllowed(policy: CollabPolicy = current): boolean {
  return policy.state.kind !== 'invalid' && policy.peerToPeer;
}

export function assertPeerToPeerAllowed(): void {
  if (!peerToPeerAllowed()) throw new PolicyRefusal(current.state.kind === 'invalid' ? POLICY_INVALID_MESSAGE : PEER_TO_PEER_NOT_ALLOWED_MESSAGE);
}

/** A connection the policy refused. Its message is for people. */
export class PolicyRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyRefusal';
  }
}

/** Whether collaboration of any kind is possible under `policy`. */
export function collaborationAllowed(policy: CollabPolicy = current): boolean {
  return policy.state.kind !== 'invalid' && (policy.peerToPeer || policy.unknownRelays || policy.relays.length > 0);
}

/** For tests: the policy back to what the build says. */
export function resetPolicyForTests(): void {
  current = buildPolicy();
  listeners.clear();
}
