import { describe, expect, it } from 'vitest';
import { installedLine, isPreviewVersion, newerLine, newerOf, versionFace } from '../../src/releases/standing';

describe('the installed version, as About says it', () => {
  it('names the version and its channel', () => {
    expect(installedLine('1.22.1', 'stable')).toEqual({ text: 'Version 1.22.1', channel: 'Stable', spoken: 'Version 1.22.1, Stable channel' });
    expect(installedLine('2.0.0-beta.2', 'preview')).toMatchObject({ text: 'Version 2.0.0-beta.2', channel: 'Preview', spoken: 'Version 2.0.0-beta.2, Preview channel' });
    expect(installedLine('1.22.1', 'self-hosted')).toMatchObject({ channel: 'Self-hosted', spoken: 'Version 1.22.1, a self-hosted copy' });
  });

  it('never says "latest" or "up to date" of the installed version', () => {
    for (const channel of ['stable', 'preview', 'self-hosted'] as const) {
      const line = installedLine('1.22.1', channel);
      expect(`${line.text} ${line.spoken}`).not.toMatch(/latest|up to date|current/i);
    }
  });
});

describe('a version set as a title', () => {
  it('leaves off the digits that carry no news', () => {
    expect(versionFace('2.0.0')).toEqual({ number: '2.0', pre: null, kind: 'major' });
    expect(versionFace('1.22.0')).toEqual({ number: '1.22', pre: null, kind: 'minor' });
    expect(versionFace('1.22.1')).toEqual({ number: '1.22.1', pre: null, kind: 'patch' });
  });

  it('says which prerelease', () => {
    expect(versionFace('2.0.0-beta.2')).toMatchObject({ number: '2.0', pre: 'beta 2' });
    expect(isPreviewVersion('2.0.0-beta.2')).toBe(true);
    expect(isPreviewVersion('2.0.0')).toBe(false);
  });

  it('shows a version it cannot read exactly as written', () => {
    expect(versionFace('nightly').number).toBe('nightly');
  });
});

describe('anything newer', () => {
  it('is unknown, and so unsaid, where nothing has told the app', () => {
    expect(newerOf(false, null)).toBeNull();
    expect(newerLine(null, 'Stable')).toBeNull();
    // An updater that has not checked, is checking, or could not: still nothing known.
    for (const phase of ['idle', 'checking', 'error', 'unsupported']) {
      expect(newerOf(false, { state: { phase } })).toBeNull();
    }
  });

  it('the web app knows only that a newer build is waiting', () => {
    const newer = newerOf(true, null);
    expect(newer).toEqual({ kind: 'web-ready' });
    expect(newerLine(newer, 'Stable')).toEqual({ text: 'A newer version is ready.', action: { kind: 'reload', label: 'Reload to update' } });
  });

  it('the desktop app says what its updater found, by version', () => {
    const available = newerOf(false, { state: { phase: 'available', info: { version: '2.0.0' } } });
    expect(newerLine(available, 'Stable')).toEqual({ text: 'Version 2.0.0 is available.', action: { kind: 'update', label: 'See the update' } });
    expect(newerLine(newerOf(false, { state: { phase: 'ready', info: { version: '2.0.0' } } }), 'Stable')?.action?.label).toBe('Restart to update');
    expect(newerLine(newerOf(false, { state: { phase: 'installing', info: { version: '2.0.0' } } }), 'Stable')?.action).toBeNull();
  });

  it('"nothing newer" is a fact about a channel at a time, and is worded as one', () => {
    const now = Date.UTC(2026, 10, 27, 12, 0);
    const checked = newerOf(false, { state: { phase: 'up-to-date', checkedMs: now - 5 * 60_000 } });
    expect(newerLine(checked, 'Stable', now)?.text).toBe('Nothing newer on Stable, checked 5 min ago.');
    expect(newerLine(checked, 'Preview', now)?.text).toBe('Nothing newer on Preview, checked 5 min ago.');
    expect(newerLine({ kind: 'none-newer', checkedMs: now - 20_000 }, 'Stable', now)?.text).toBe('Nothing newer on Stable, checked just now.');
    expect(newerLine({ kind: 'none-newer', checkedMs: now - 3 * 3_600_000 }, 'Stable', now)?.text).toBe('Nothing newer on Stable, checked 3 hours ago.');
    // Without a time it was checked there is nothing to say.
    expect(newerOf(false, { state: { phase: 'up-to-date' } })).toBeNull();
  });

  it('the updater, where there is one, is the only word on it', () => {
    expect(newerOf(true, { state: { phase: 'idle' } })).toBeNull();
  });
});
