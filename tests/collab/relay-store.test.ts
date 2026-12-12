import { afterEach, describe, expect, it, vi } from 'vitest';
import { setRelaySecretStore, useRelayStore, type RelayProfile } from '../../src/store/relayStore';

const profile: RelayProfile = {
  id: 'r_example',
  endpoint: 'wss://relay.example.test',
  name: 'Example relay',
  auth: 'token',
  source: 'user',
  updatedAt: 1,
};

afterEach(() => {
  useRelayStore.setState({ profiles: [], tokens: {} });
  setRelaySecretStore(null);
});

describe('keeping access tokens for saved relays', () => {
  it('refuses to keep a token when there is no saved relay to manage it', async () => {
    const write = vi.fn();
    setRelaySecretStore({ persistent: false, get: async () => null, set: write, remove: vi.fn() });
    await expect(useRelayStore.getState().setToken(profile.endpoint, 'example-token')).rejects.toThrow('Save the relay');
    expect(write).not.toHaveBeenCalled();
  });

  it('keeps transient relay profiles out of the keychain', async () => {
    const write = vi.fn();
    setRelaySecretStore({ persistent: true, get: async () => null, set: write, remove: vi.fn() });
    useRelayStore.setState({ profiles: [profile] });
    await expect(useRelayStore.getState().setToken(profile.endpoint, 'example-token')).rejects.toThrow('The relay couldn’t be saved');
    expect(write).not.toHaveBeenCalled();
  });

  it('keeps the relay and token visible when deleting the token fails, so removal can be retried', async () => {
    const remove = vi.fn().mockRejectedValueOnce(new Error('Keychain unavailable')).mockResolvedValue(undefined);
    setRelaySecretStore({ persistent: false, get: async () => 'example-token', set: vi.fn(), remove });
    useRelayStore.setState({ profiles: [profile] });
    const store = useRelayStore.getState();
    await store.refreshTokens();
    await expect(store.remove(profile.id)).rejects.toThrow('Keychain unavailable');
    expect(useRelayStore.getState().profiles).toEqual([profile]);
    expect(useRelayStore.getState().tokens[profile.endpoint]).toBe(true);

    await store.remove(profile.id);
    expect(useRelayStore.getState().profiles).toEqual([]);
    expect(useRelayStore.getState().tokens[profile.endpoint]).toBeUndefined();
  });
});
