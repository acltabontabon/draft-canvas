import { describe, expect, it } from 'vitest';
import { canonicalEndpoint, endpointHost, endpointOrigin, parseEndpoint } from '../../src/collab/relayEndpoint';
import { newOwnerIdentity, newSessionLink, readSessionPayload, sessionPayload } from '../../src/collab/rendezvous';

describe('relay endpoints', () => {
  it.each([
    ['relay.example.com', 'wss://relay.example.com'],
    ['  relay.example.com  ', 'wss://relay.example.com'],
    ['https://relay.example.com', 'wss://relay.example.com'],
    ['https://relay.example.com/', 'wss://relay.example.com'],
    ['wss://relay.example.com', 'wss://relay.example.com'],
    ['WSS://Relay.Example.COM', 'wss://relay.example.com'],
    ['https://relay.example.com:443', 'wss://relay.example.com'],
    ['https://relay.example.com:8443', 'wss://relay.example.com:8443'],
    ['relay.example.com:8443/collab/', 'wss://relay.example.com:8443/collab'],
    ['https://relay.example.com/team/relay', 'wss://relay.example.com/team/relay'],
    ['https://relay.example.com.', 'wss://relay.example.com'],
    // Private names and addresses are what a company relay is.
    ['https://relay.corp.internal', 'wss://relay.corp.internal'],
    ['https://10.0.0.5:9000', 'wss://10.0.0.5:9000'],
    ['https://[fd00::1]:9000', 'wss://[fd00::1]:9000'],
    ['https://[FD00:0:0::1]', 'wss://[fd00::1]'],
    // This device only: unencrypted is allowed, never across a network.
    ['http://localhost:8080', 'ws://localhost:8080'],
    ['ws://127.0.0.1:8080/', 'ws://127.0.0.1:8080'],
    ['ws://[::1]:8080', 'ws://[::1]:8080'],
    // Lookalike names are shown as what they are.
    ['https://rеlay.example.com', 'wss://xn--rlay-v4d.example.com'],
  ])('%s → %s', (input, expected) => {
    expect(parseEndpoint(input)).toEqual({ ok: true, endpoint: expected });
    // Canonical is a fixed point: reading it again changes nothing.
    expect(canonicalEndpoint(expected)).toBe(expected);
  });

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['http://relay.example.com', 'insecure'],
    ['ws://relay.example.com', 'insecure'],
    ['ws://10.0.0.5', 'insecure'],
    ['https://user:secret@relay.example.com', 'credentials'],
    ['https://token@relay.example.com', 'credentials'],
    ['https://relay.example.com/?token=abc', 'query'],
    ['https://relay.example.com/#x', 'query'],
    ['https://relay.example.com?', 'query'],
    ['ftp://relay.example.com', 'not-an-address'],
    ['javascript:alert(1)', 'not-an-address'],
    ['https://relay example.com', 'not-an-address'],
    ['https://relay.example.com/\u0000', 'not-an-address'],
    [`https://${'a'.repeat(260)}.com`, 'too-long'],
  ])('refuses %j (%s)', (input, problem) => {
    expect(parseEndpoint(input)).toEqual({ ok: false, problem });
  });

  it('names a host and an origin people and the CSP can use', () => {
    expect(endpointHost('wss://relay.example.com:8443/collab')).toBe('relay.example.com:8443');
    expect(endpointOrigin('wss://relay.example.com:8443/collab')).toBe('wss://relay.example.com:8443');
  });
});

describe('relay session links', () => {
  it('carry their relay, and round-trip', async () => {
    const link = newSessionLink(await newOwnerIdentity(), 'wss://relay.example.com/collab');
    const payload = sessionPayload(link);
    expect(payload.startsWith('3.')).toBe(true);
    expect(readSessionPayload(payload)).toEqual(link);
  });

  it('refuse a relay that isn’t written canonically, or isn’t a relay address at all', async () => {
    const link = newSessionLink(await newOwnerIdentity(), 'wss://relay.example.com');
    const base = sessionPayload(link).split('.').slice(0, 4).join('.');
    const encode = (text: string) => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(readSessionPayload(`${base}.${encode('https://relay.example.com')}`)).toBeNull();
    expect(readSessionPayload(`${base}.${encode('ws://relay.example.com')}`)).toBeNull();
    expect(readSessionPayload(`${base}.${encode('wss://relay.example.com/?t=1')}`)).toBeNull();
    expect(readSessionPayload(`${base}.!!!!!!!!`)).toBeNull();
    expect(() => newSessionLink({ publicKey: '', fingerprint: 'A'.repeat(43), sign: async () => '' }, 'https://relay.example.com')).toThrow();
  });
});
