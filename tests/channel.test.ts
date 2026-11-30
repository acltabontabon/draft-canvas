import { afterEach, describe, expect, it, vi } from 'vitest';
import { channelOf, desktopChannel, relayFor, webAppFor } from '../src/lib/channel';

const STABLE = 'https://app.draftcanvas.dev';
const PREVIEW = 'https://preview.draftcanvas.dev';
const BUILT = 'wss://relay.example.org/draft';

describe('channelOf', () => {
  it('reads the exact hosted origins, whatever the version', () => {
    for (const version of ['2.0.0', '2.0.0-beta.1', 'not a version']) {
      expect(channelOf(STABLE, version, false)).toBe('stable');
      expect(channelOf(PREVIEW, version, false)).toBe('preview');
    }
  });

  it('treats anything else on the web as self-hosted', () => {
    for (const origin of [
      'http://localhost:5180',
      'https://draft.example.org',
      'https://acltabontabon.com',
      'https://draftcanvas.dev',
      // Near misses: another scheme, a port, a subdomain or a trailing slash is not the hosted origin.
      'http://app.draftcanvas.dev',
      'https://app.draftcanvas.dev:8443',
      'https://app.draftcanvas.dev/',
      'https://evil.app.draftcanvas.dev',
      'https://app.draftcanvas.dev.example.org',
      'https://preview.draftcanvas.dev.example.org',
      'null',
      '',
    ]) {
      expect(channelOf(origin, '2.0.0-beta.1', false), origin).toBe('self-hosted');
      expect(channelOf(origin, '2.0.0', false), origin).toBe('self-hosted');
    }
  });

  it('puts a prerelease desktop app on Preview and a release on Stable', () => {
    for (const origin of ['tauri://localhost', 'http://tauri.localhost', '']) {
      expect(channelOf(origin, '2.0.0-beta.1', true)).toBe('preview');
      expect(channelOf(origin, '2.0.0-rc.2', true)).toBe('preview');
      expect(channelOf(origin, '2.1.0-alpha', true)).toBe('preview');
      expect(channelOf(origin, '2.0.0-beta.1+build.7', true)).toBe('preview');
      expect(channelOf(origin, '2.0.0', true)).toBe('stable');
      expect(channelOf(origin, '1.22.1', true)).toBe('stable');
      expect(channelOf(origin, '2.0.0+build.7', true)).toBe('stable');
    }
  });

  it('keeps a desktop app with an unreadable version on Stable', () => {
    expect(channelOf('tauri://localhost', '', true)).toBe('stable');
    expect(channelOf('tauri://localhost', 'beta', true)).toBe('stable');
  });

  it('lets an exact hosted origin win over the desktop flag', () => {
    expect(channelOf(STABLE, '2.0.0-beta.1', true)).toBe('stable');
    expect(channelOf(PREVIEW, '2.0.0', true)).toBe('preview');
  });
});

describe('desktopChannel', () => {
  it('agrees with channelOf for a desktop app', () => {
    for (const version of ['2.0.0', '2.0.0-beta.3', '1.22.1', 'garbage']) {
      expect(desktopChannel(version)).toBe(channelOf('tauri://localhost', version, true));
    }
  });
});

describe('webAppFor', () => {
  it('opens links on the channel’s own web app', () => {
    expect(webAppFor('stable')).toBe('https://app.draftcanvas.dev/');
    expect(webAppFor('preview')).toBe('https://preview.draftcanvas.dev/');
  });
});

describe('relayFor', () => {
  it('gives each hosted channel its own relay', () => {
    expect(relayFor('stable', BUILT)).toBe('wss://relay.draftcanvas.dev');
    expect(relayFor('preview', BUILT)).toBe('wss://relay-preview.draftcanvas.dev');
  });

  it('keeps a self-hosted copy on the relay it was built with, or none', () => {
    expect(relayFor('self-hosted', BUILT)).toBe(BUILT);
    expect(relayFor('self-hosted', 'wss://relay.draftcanvas.dev')).toBe('wss://relay.draftcanvas.dev');
    expect(relayFor('self-hosted', '')).toBe('');
  });
});

describe('relayUrl', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('follows the page’s channel, and keeps the built relay anywhere else', async () => {
    const { relayUrl } = await import('../src/collab/connect');
    vi.stubGlobal('location', { origin: STABLE });
    expect(relayUrl()).toBe('wss://relay.draftcanvas.dev');
    vi.stubGlobal('location', { origin: PREVIEW });
    expect(relayUrl()).toBe('wss://relay-preview.draftcanvas.dev');
    vi.stubGlobal('location', { origin: 'https://draft.example.org' });
    expect(relayUrl()).toBe(__COLLAB_RELAY__ === '' ? null : __COLLAB_RELAY__);
  });
});
