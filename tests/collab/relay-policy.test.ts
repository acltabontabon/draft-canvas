import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertPeerToPeerAllowed,
  assertRelayAllowed,
  collaborationAllowed,
  currentPolicy,
  NO_POLICY,
  onPolicyChange,
  peerToPeerAllowed,
  PolicyRefusal,
  readPolicy,
  resetPolicyForTests,
  setPolicy,
  vetRelay,
  type VettedEndpoint,
} from '../../src/collab/relayPolicy';
import { startLanSharing } from '../../src/collab/lan';
import { openRelay } from '../../src/collab/transport/relay';
import { openSocketTransport } from '../../src/collab/transport/socket';
import { createHostOffer } from '../../src/collab/transport/webrtc';
import { installDesktopRelays } from '../../src/desktop/relay';

const policy = (collaboration: unknown) => JSON.stringify({ schemaVersion: 1, collaboration });

afterEach(() => resetPolicyForTests());

describe('reading a policy', () => {
  it('turns collaboration off when the desktop shell cannot report its policy, and recovers on the next read', async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error('IPC unavailable')).mockResolvedValue({ policy: { state: 'none' }, secrets: false });
    const stop = await installDesktopRelays({ relayPolicyRead: read, relaySecretGet: vi.fn(), relaySecretSet: vi.fn(), relaySecretDelete: vi.fn() });
    try {
      expect(currentPolicy().state.kind).toBe('invalid');
      expect(collaborationAllowed()).toBe(false);
      window.dispatchEvent(new Event('focus'));
      await vi.waitFor(() => expect(currentPolicy()).toEqual(NO_POLICY));
    } finally {
      stop();
    }
  });

  it('distinguishes none, valid and invalid, and an invalid one turns collaboration off', () => {
    expect(currentPolicy()).toEqual(NO_POLICY);
    expect(collaborationAllowed(NO_POLICY)).toBe(true);

    const valid = readPolicy(policy({ peerToPeer: false, unknownRelays: false, relays: [{ name: 'Engineering', endpoint: 'https://relay.corp.internal' }] }), 'device');
    expect(valid.state).toEqual({ kind: 'valid', source: 'device' });
    expect(valid.relays).toEqual([{ name: 'Engineering', endpoint: 'wss://relay.corp.internal' }]);
    expect(peerToPeerAllowed(valid)).toBe(false);

    for (const text of ['not json', '[]', '{}', policy(null), JSON.stringify({ schemaVersion: 2 }), JSON.stringify({ schemaVersion: 1, extra: 1 })]) {
      const invalid = readPolicy(text, 'device');
      expect(invalid.state.kind).toBe('invalid');
      expect(collaborationAllowed(invalid)).toBe(false);
      expect(peerToPeerAllowed(invalid)).toBe(false);
      expect(vetRelay('https://relay.corp.internal', invalid)).toMatchObject({ ok: false, reason: 'policy-invalid' });
    }
  });

  it('refuses a misspelled key rather than ignoring what it meant to forbid', () => {
    expect(readPolicy(policy({ peertopeer: false }), 'device').state).toMatchObject({ kind: 'invalid', problem: expect.stringContaining('peertopeer') });
    expect(readPolicy(policy({ peerToPeer: 'no' }), 'device').state.kind).toBe('invalid');
    expect(readPolicy(policy({ relays: [{ endpoint: 'http://relay.corp.internal' }] }), 'device').state.kind).toBe('invalid');
    expect(readPolicy(policy({ defaultRelay: 'nope nope' }), 'device').state.kind).toBe('invalid');
    expect(readPolicy(JSON.stringify({ schemaVersion: 9 }), 'device').state).toMatchObject({ problem: expect.stringContaining('newer') });
  });

  it('lists its default relay even when the list leaves it out', () => {
    const read = readPolicy(policy({ unknownRelays: false, defaultRelay: 'relay.corp.internal' }), 'device');
    expect(read.defaultRelay).toBe('wss://relay.corp.internal');
    expect(read.relays.map((relay) => relay.endpoint)).toEqual(['wss://relay.corp.internal']);
  });
});

describe('the gate', () => {
  it('vets an endpoint to its canonical form, and refuses what the policy doesn’t allow', () => {
    expect(vetRelay('relay.example.com')).toEqual({ ok: true, endpoint: 'wss://relay.example.com' });
    expect(vetRelay('http://relay.example.com')).toMatchObject({ ok: false, reason: 'address' });
    const managed = readPolicy(policy({ unknownRelays: false, relays: [{ endpoint: 'relay.corp.internal' }] }), 'device');
    expect(vetRelay('https://relay.corp.internal/', managed)).toEqual({ ok: true, endpoint: 'wss://relay.corp.internal' });
    expect(vetRelay('relay.example.com', managed)).toMatchObject({ ok: false, reason: 'not-allowed' });
  });

  it('is asked again at every socket, so a policy that changes stops the next connection', () => {
    const vetted = vetRelay('relay.example.com');
    if (!vetted.ok) throw new Error('vetted');
    expect(() => assertRelayAllowed(vetted.endpoint)).not.toThrow();
    setPolicy(readPolicy(policy({ unknownRelays: false }), 'device'));
    expect(() => assertRelayAllowed(vetted.endpoint)).toThrow(PolicyRefusal);
    // Not canonical: never something the gate made.
    expect(() => assertRelayAllowed('https://relay.example.com' as VettedEndpoint)).toThrow(PolicyRefusal);
  });

  it('tells listeners when the policy changes, and only then', () => {
    const heard = vi.fn();
    onPolicyChange(heard);
    setPolicy(NO_POLICY);
    expect(heard).not.toHaveBeenCalled();
    const managed = readPolicy(policy({ peerToPeer: false }), 'device');
    setPolicy(managed);
    expect(heard).toHaveBeenCalledWith(managed);
  });

  it('keeps every peer-to-peer transport closed while the policy forbids it', async () => {
    setPolicy(readPolicy(policy({ peerToPeer: false }), 'device'));
    expect(() => assertPeerToPeerAllowed()).toThrow(PolicyRefusal);
    expect(() => openRelay('wss://relay.example.test', 'A'.repeat(22), 'guest')).toThrow(PolicyRefusal);
    expect(() => openSocketTransport('ws://192.0.2.1/collab', 'token')).toThrow(PolicyRefusal);
    await expect(createHostOffer({ servers: [], localOnly: true })).rejects.toBeInstanceOf(PolicyRefusal);
    // Local network sharing is peer to peer too, and is asked when it starts, not when its button was drawn.
    const relay = { start: vi.fn(), stop: vi.fn(), send: vi.fn(), onEvent: vi.fn() };
    await expect(startLanSharing(relay as never, {} as never)).rejects.toBeInstanceOf(PolicyRefusal);
    expect(relay.start).not.toHaveBeenCalled();
  });

  it('can only be minted by the gate itself', () => {
    // A `VettedEndpoint` made any other way would skip the policy; only relayPolicy.ts may cast to one.
    const root = join(__dirname, '..', '..', 'src');
    const files = ['collab/lobby.ts', 'collab/transport/relayV2.ts', 'collab/transport/carry.ts', 'collab/connect.ts'];
    for (const file of files) {
      let text = '';
      try {
        text = readFileSync(join(root, file), 'utf8');
      } catch {
        continue;
      }
      expect(text, file).not.toMatch(/as\s+VettedEndpoint/);
    }
    const relayV2 = readFileSync(join(root, 'collab/transport/relayV2.ts'), 'utf8');
    // Every v2 socket is made in one place, which asks the policy first.
    expect(relayV2.match(/\(options\.socket \?\? browserSocket\)/g)).toHaveLength(1);
    expect(relayV2).toMatch(/assertRelayAllowed\(endpoint\);\s*\} catch[\s\S]*?\(options\.socket \?\? browserSocket\)/);
  });
});
