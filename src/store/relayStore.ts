import { create } from 'zustand';
import { RelayError, testRelay, type ProbeResult, type RelayFailure } from '../collab/connect';
import type { RelayAccess } from '../collab/lobby';
import { endpointHost } from '../collab/relayEndpoint';
import { currentPolicy, onPolicyChange, peerToPeerAllowed, vetRelay, type CollabPolicy } from '../collab/relayPolicy';
import { isRelayProfileId, MAX_RELAY_PROFILES, newRelayProfileId, relayName, type RelayAuthHint, type RelayProfile } from '../collab/relayProfile';
import { readPreference, removePreference, writePreference } from '../lib/preferences';
import { readRelayProfiles, removeRelayProfile, writeRelayProfile } from '../storage/relayProfiles';

export type { RelayProfile } from '../collab/relayProfile';

/**
 * How this device collaborates: directly, peer to peer, or through a custom relay — and which of the
 * person's saved relays (`RelayProfile`) that is. A device preference, like a style: no diagram ever
 * holds a relay address, so opening someone else's file can never choose where your traffic goes.
 *
 * Precedence, highest first: the organization's policy (`collab/relayPolicy.ts`); for someone joining,
 * the relay their invitation names (with their consent when it is new to them); for someone starting,
 * what they pick in Collaborate; and then what is saved here. Changing it never moves a live session.
 *
 * Access tokens are kept apart (`RelaySecretStore`): in the platform's keychain on desktop, and only in
 * memory in a browser, keyed by the relay's exact endpoint — so editing a relay's address can never
 * send its old token somewhere new.
 */

export type ConnectionMethod = 'direct' | 'relay';

export type RelayTest =
  | { state: 'testing' }
  /** Reachable, compatible and ready; `auth` says whether a token was needed (and accepted). */
  | { state: 'ready'; auth: RelayAuthHint; at: number }
  | { state: 'failed'; failure: RelayFailure; detail: string; at: number };

/** Where tokens live. A browser keeps them in memory only; the desktop installs its keychain. */
export interface RelaySecretStore {
  /** True when a token is kept after the app closes. */
  readonly persistent: boolean;
  get(endpoint: string): Promise<string | null>;
  set(endpoint: string, token: string): Promise<void>;
  remove(endpoint: string): Promise<void>;
}

function memorySecrets(): RelaySecretStore {
  const tokens = new Map<string, string>();
  return {
    persistent: false,
    get: async (endpoint) => tokens.get(endpoint) ?? null,
    set: async (endpoint, token) => void tokens.set(endpoint, token),
    remove: async (endpoint) => void tokens.delete(endpoint),
  };
}

let secrets: RelaySecretStore = memorySecrets();

/** The desktop shell's keychain, or with `null` memory again. */
export function setRelaySecretStore(next: RelaySecretStore | null): void {
  secrets = next ?? memorySecrets();
  void useRelayStore.getState().refreshTokens();
}

export const TOKEN_PATTERN = /^[\x21-\x7e]{8,512}$/;

export interface RelayState {
  loaded: boolean;
  /** The person's own relays, then any their organization offers. */
  profiles: readonly RelayProfile[];
  preferredId: string | null;
  method: ConnectionMethod;
  policy: CollabPolicy;
  /** The last connection test of each endpoint, this session. */
  tests: Readonly<Record<string, RelayTest>>;
  /** Which endpoints have a token saved (never the token). */
  tokens: Readonly<Record<string, boolean>>;
  /** Whether tokens outlive this app (the keychain) or only this session. */
  tokensPersist: boolean;
  load: () => Promise<void>;
  /**
   * Uses the relay at `input` (any form people type): vets it, saves it as a profile if it isn't one
   * already (named after its host), and makes it the one new sessions use.
   */
  useRelay: (input: string, name?: string) => Promise<{ ok: true; profile: RelayProfile } | { ok: false; message: string }>;
  /** Keeps a relay someone was invited through, when they ask to. Never changes the preferred one. */
  keep: (endpoint: string) => Promise<void>;
  /** Keeps an imported relay, after the person has seen where it points. Never selects it. */
  addImported: (file: { name: string; endpoint: string; auth: RelayAuthHint }) => Promise<{ ok: true; profile: RelayProfile } | { ok: false; message: string }>;
  rename: (id: string, name: string) => void;
  remove: (id: string) => Promise<void>;
  select: (id: string | null) => void;
  setMethod: (method: ConnectionMethod) => void;
  setToken: (endpoint: string, token: string) => Promise<void>;
  clearToken: (endpoint: string) => Promise<void>;
  test: (endpoint: string, token?: string) => Promise<RelayTest>;
  refreshTokens: () => Promise<void>;
}

const METHOD_KEY = 'collab.method';
const RELAY_KEY = 'collab.relay';

function storedMethod(): ConnectionMethod {
  return readPreference(METHOD_KEY) === 'relay' ? 'relay' : 'direct';
}

function storedPreferred(): string | null {
  const stored = readPreference(RELAY_KEY);
  return isRelayProfileId(stored) ? stored : null;
}

/** A stable id for a relay the policy offers: it is the organization's, not stored, and the same on every read. */
function policyId(endpoint: string): string {
  let hash = 0;
  for (const char of endpoint) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return `r_policy_${hash.toString(36)}`;
}

function merged(own: readonly RelayProfile[], policy: CollabPolicy): RelayProfile[] {
  const offered = policy.relays
    .filter((relay) => !own.some((profile) => profile.endpoint === relay.endpoint))
    .map((relay): RelayProfile => ({ id: policyId(relay.endpoint), name: relay.name, endpoint: relay.endpoint, auth: 'none', source: 'policy', updatedAt: 0 }));
  return [...own, ...offered];
}

const removed = new Set<string>();
/** The one read of storage: actions that change profiles wait for it, so it can't overwrite them. */
let loading: Promise<void> | null = null;
/** The latest test of each endpoint: an older one finishing later doesn't overwrite it. */
const testRuns = new Map<string, number>();

export const useRelayStore = create<RelayState>((set, get) => {
  const ownProfiles = () => get().profiles.filter((profile) => profile.source !== 'policy');
  let tokenWrites = Promise.resolve();
  const writeToken = (write: () => Promise<void>): Promise<void> => {
    const next = tokenWrites.then(write);
    tokenWrites = next.catch(() => {});
    return next;
  };

  return {
    loaded: false,
    profiles: [],
    preferredId: storedPreferred(),
    method: storedMethod(),
    policy: currentPolicy(),
    tests: {},
    tokens: {},
    tokensPersist: false,

    load() {
      loading ??= (async () => {
        const own = (await readRelayProfiles()).filter((profile) => !removed.has(profile.id));
        set({ loaded: true, profiles: merged(own, get().policy) });
        await get().refreshTokens();
      })();
      return loading;
    },

    async useRelay(input, name) {
      await get().load();
      const vetted = vetRelay(input, get().policy);
      if (!vetted.ok) return { ok: false, message: vetted.message };
      const existing = get().profiles.find((profile) => profile.endpoint === vetted.endpoint);
      let profile: RelayProfile;
      if (existing) {
        profile = existing;
      } else {
        if (ownProfiles().length >= MAX_RELAY_PROFILES) return { ok: false, message: `You can keep up to ${MAX_RELAY_PROFILES} relays. Remove one first.` };
        const tested = get().tests[vetted.endpoint];
        profile = { id: newRelayProfileId(), name: relayName(name, vetted.endpoint), endpoint: vetted.endpoint, auth: tested?.state === 'ready' ? tested.auth : 'none', source: 'user', updatedAt: Date.now() };
        await writeRelayProfile(profile);
        set({ profiles: merged([...ownProfiles(), profile], get().policy) });
      }
      get().select(profile.id);
      get().setMethod('relay');
      return { ok: true, profile };
    },

    async keep(endpoint) {
      await get().load();
      const vetted = vetRelay(endpoint, get().policy);
      if (!vetted.ok || get().profiles.some((profile) => profile.endpoint === vetted.endpoint)) return;
      if (ownProfiles().length >= MAX_RELAY_PROFILES) return;
      const profile: RelayProfile = { id: newRelayProfileId(), name: relayName(undefined, vetted.endpoint), endpoint: vetted.endpoint, auth: 'none', source: 'user', updatedAt: Date.now() };
      await writeRelayProfile(profile);
      set({ profiles: merged([...ownProfiles(), profile], get().policy) });
      await get().refreshTokens();
    },

    async addImported(file) {
      await get().load();
      const vetted = vetRelay(file.endpoint, get().policy);
      if (!vetted.ok) return { ok: false, message: vetted.message };
      const existing = get().profiles.find((profile) => profile.endpoint === vetted.endpoint);
      if (existing) return { ok: true, profile: existing };
      if (ownProfiles().length >= MAX_RELAY_PROFILES) return { ok: false, message: `You can keep up to ${MAX_RELAY_PROFILES} relays. Remove one first.` };
      const profile: RelayProfile = { id: newRelayProfileId(), name: relayName(file.name, vetted.endpoint), endpoint: vetted.endpoint, auth: file.auth, source: 'import', updatedAt: Date.now() };
      await writeRelayProfile(profile);
      set({ profiles: merged([...ownProfiles(), profile], get().policy) });
      return { ok: true, profile };
    },

    rename(id, name) {
      const profile = get().profiles.find((candidate) => candidate.id === id);
      if (!profile || profile.source === 'policy') return;
      const next = { ...profile, name: relayName(name, profile.endpoint), updatedAt: Date.now() };
      void writeRelayProfile(next);
      set({ profiles: get().profiles.map((candidate) => (candidate.id === id ? next : candidate)) });
    },

    async remove(id) {
      const profile = get().profiles.find((candidate) => candidate.id === id);
      if (!profile || profile.source === 'policy' || removed.has(id)) return;
      removed.add(id);
      try {
        // Leave the relay in Settings if its token could not be deleted, so forgetting can be retried.
        await get().clearToken(profile.endpoint);
      } catch (error) {
        removed.delete(id);
        throw error;
      }
      await removeRelayProfile(id);
      set({ profiles: merged(ownProfiles().filter((candidate) => candidate.id !== id), get().policy) });
      if (get().preferredId === id) get().select(null);
      // With no relay left to use, new sessions go back to peer to peer rather than to nothing.
      if (!preferredRelay(get()) && get().method === 'relay') get().setMethod('direct');
    },

    select(id) {
      if (id) writePreference(RELAY_KEY, id);
      else removePreference(RELAY_KEY);
      set({ preferredId: id });
    },

    setMethod(method) {
      writePreference(METHOD_KEY, method);
      set({ method });
    },

    setToken(endpoint, token) {
      return writeToken(async () => {
        const vetted = vetRelay(endpoint, get().policy);
        if (!vetted.ok) throw new Error(vetted.message);
        const profile = get().profiles.find((candidate) => candidate.endpoint === vetted.endpoint);
        if (!profile || removed.has(profile.id)) throw new Error('Save the relay before keeping its access token.');
        if (secrets.persistent && profile.source !== 'policy') {
          const saved = await readRelayProfiles();
          if (!saved.some((candidate) => candidate.id === profile.id)) throw new Error('The relay couldn’t be saved on this device.');
        }
        await secrets.set(vetted.endpoint, token);
        set({ tokens: { ...get().tokens, [vetted.endpoint]: true } });
      });
    },

    clearToken(endpoint) {
      return writeToken(async () => {
        await secrets.remove(endpoint);
        const { [endpoint]: _gone, ...tokens } = get().tokens;
        set({ tokens });
      });
    },

    async test(endpoint, token) {
      const vetted = vetRelay(endpoint, get().policy);
      if (!vetted.ok) {
        const failed: RelayTest = { state: 'failed', failure: 'not-allowed', detail: vetted.message, at: Date.now() };
        set({ tests: { ...get().tests, [endpoint]: failed } });
        return failed;
      }
      const run = (testRuns.get(endpoint) ?? 0) + 1;
      testRuns.set(endpoint, run);
      set({ tests: { ...get().tests, [endpoint]: { state: 'testing' } } });
      const saved = token ?? (await secrets.get(vetted.endpoint).catch(() => null)) ?? undefined;
      let result: ProbeResult;
      try {
        result = await testRelay(vetted.endpoint, saved);
      } catch {
        result = { kind: 'failed', error: new RelayError('unreachable') };
      }
      const outcome: RelayTest =
        result.kind === 'ready'
          ? { state: 'ready', auth: result.auth, at: Date.now() }
          : { state: 'failed', failure: result.error.failure, detail: result.error.detail, at: Date.now() };
      // What the relay said about tokens is remembered, so the token field shows only where it's needed.
      const authSeen: RelayAuthHint | null = result.kind === 'ready' ? result.auth : result.hello ? result.hello.auth : null;
      const profiles = authSeen
        ? get().profiles.map((profile) => {
            if (profile.endpoint !== vetted.endpoint || profile.auth === authSeen) return profile;
            const next = { ...profile, auth: authSeen };
            void writeRelayProfile(next);
            return next;
          })
        : get().profiles;
      if (testRuns.get(endpoint) === run) set({ tests: { ...get().tests, [endpoint]: outcome }, profiles });
      return outcome;
    },

    async refreshTokens() {
      const endpoints = [...new Set(get().profiles.map((profile) => profile.endpoint))];
      const entries = await Promise.all(endpoints.map(async (endpoint) => [endpoint, (await secrets.get(endpoint).catch(() => null)) !== null] as const));
      set({ tokens: Object.fromEntries(entries.filter(([, has]) => has)), tokensPersist: secrets.persistent });
    },
  };
});

onPolicyChange((policy) => {
  const state = useRelayStore.getState();
  const own = state.profiles.filter((profile) => profile.source !== 'policy');
  useRelayStore.setState({ policy, profiles: merged(own, policy) });
});

/* ---------------------------------------------------------------- reading -- */

/** The relay new sessions should use, if the method is a relay and one is chosen (and still allowed). */
export function preferredRelay(state: Pick<RelayState, 'profiles' | 'preferredId' | 'policy'> = useRelayStore.getState()): RelayProfile | null {
  const chosen = state.profiles.find((profile) => profile.id === state.preferredId) ?? null;
  if (chosen && vetRelay(chosen.endpoint, state.policy).ok) return chosen;
  const fallback = state.policy.defaultRelay ? state.profiles.find((profile) => profile.endpoint === state.policy.defaultRelay) ?? null : null;
  return fallback;
}

/** How new sessions start, the policy considered: a relay when peer-to-peer isn't allowed. */
export function effectiveMethod(state: Pick<RelayState, 'method' | 'policy'> = useRelayStore.getState()): ConnectionMethod {
  return peerToPeerAllowed(state.policy) ? state.method : 'relay';
}

/** What a session through `endpoint` presents: its vetted address and the token saved for it, if any. */
export async function relayAccess(endpoint: string): Promise<RelayAccess | null> {
  const vetted = vetRelay(endpoint);
  if (!vetted.ok) return null;
  const token = await secrets.get(vetted.endpoint).catch(() => null);
  return token ? { endpoint: vetted.endpoint, token } : { endpoint: vetted.endpoint };
}

/** The saved relay at `endpoint`, if the person has one. */
export function knownRelay(endpoint: string): RelayProfile | null {
  return useRelayStore.getState().profiles.find((profile) => profile.endpoint === endpoint) ?? null;
}

/** How a relay is named to people: its saved name, or its host. */
export function relayLabel(endpoint: string): string {
  return knownRelay(endpoint)?.name ?? endpointHost(endpoint);
}
