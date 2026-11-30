import { lockedOut, NO_POLICY, readPolicy, setPolicy, type CollabPolicy } from '../collab/relayPolicy';
import { logDiagnostic } from '../lib/diagnostics';
import { setRelaySecretStore } from '../store/relayStore';
import type { DesktopApi, RelayShellState } from './api';

/**
 * How often the organization's policy is read again while the app runs. A policy that changes reaches
 * a live session within this long (and at once when the window is focused): the session it now
 * forbids ends, and no new connection it forbids is made from then on.
 */
export const POLICY_RECHECK_MS = 60_000;

/** The policy a shell read means. Configured but untrusted or unreadable is never "no policy". */
export function policyOf(read: RelayShellState['policy']): CollabPolicy {
  switch (read.state) {
    case 'none':
      return NO_POLICY;
    case 'present':
      return readPolicy(read.text, 'device');
    case 'unprotected':
      return lockedOut('device', `The organization policy at ${read.location} could be changed by someone other than an administrator, so it isn’t used. Ask your administrator to fix it.`);
    case 'unreadable':
      return lockedOut('device', `The organization policy at ${read.location} can’t be read (${read.problem}). Ask your administrator to fix it.`);
  }
}

/**
 * Custom relays on the desktop: tokens in the platform's keychain (only ever for the exact endpoint
 * they were given for), and the organization's policy, read from the machine at start and kept
 * current. Returns a stop for when the shell goes away.
 */
export async function installDesktopRelays(api: Pick<DesktopApi, 'relayPolicyRead' | 'relaySecretGet' | 'relaySecretSet' | 'relaySecretDelete'>): Promise<() => void> {
  let keychainInstalled = false;
  const read = async () => {
    try {
      const state = await api.relayPolicyRead();
      setPolicy(policyOf(state.policy));
      if (state.secrets && !keychainInstalled) {
        keychainInstalled = true;
        setRelaySecretStore({
          persistent: true,
          get: (endpoint) => api.relaySecretGet(endpoint),
          set: (endpoint, token) => api.relaySecretSet(endpoint, token),
          remove: (endpoint) => api.relaySecretDelete(endpoint),
        });
      }
    } catch (error) {
      logDiagnostic(error, { operation: 'desktop-relay-policy' });
      setPolicy(lockedOut('device', 'Draft Canvas couldn’t read the collaboration policy from the desktop shell.'));
    }
  };
  await read();
  const timer = setInterval(() => void read(), POLICY_RECHECK_MS);
  const onFocus = () => void read();
  window.addEventListener('focus', onFocus);
  return () => {
    clearInterval(timer);
    window.removeEventListener('focus', onFocus);
    setRelaySecretStore(null);
  };
}
