import type { Channel } from '../lib/channel';
import { parseVersion, versionKind, type VersionKind } from '../lib/semver';

/*
 * What About says about the copy that is running, and about anything newer. The first is always
 * known. The second is known only where something has told the app: the web app when its Service
 * Worker has already fetched a newer build, the desktop app from its own updater. Where nothing has,
 * nothing is said: the installed version is never called the latest for want of news.
 */

export interface InstalledLine {
  /** `Version 1.22.1` */
  text: string;
  /** The channel's name where there is one to say, as a person would. */
  channel: 'Stable' | 'Preview' | 'Self-hosted' | null;
  /** The whole of it, for a screen reader. */
  spoken: string;
}

const CHANNEL_NAMES: Record<Channel, InstalledLine['channel']> = { stable: 'Stable', preview: 'Preview', 'self-hosted': 'Self-hosted' };

export function installedLine(version: string, channel: Channel): InstalledLine {
  const name = CHANNEL_NAMES[channel];
  const text = `Version ${version}`;
  return { text, channel: name, spoken: name === 'Self-hosted' ? `${text}, a self-hosted copy` : `${text}, ${name} channel` };
}

export interface VersionFace {
  /** The number as a title sets it: `2.0` for a major, `1.22` for a minor, `1.22.1` for a patch. */
  number: string;
  /** `beta 2`, for a prerelease. */
  pre: string | null;
  kind: VersionKind;
}

/**
 * A version as its own page titles it. The digits that carry no news are left off (`2.0`, not
 * `2.0.0`), and a prerelease says which. A version that can't be read is shown exactly as written.
 */
export function versionFace(version: string): VersionFace {
  const parsed = parseVersion(version);
  const kind = versionKind(version);
  if (!parsed) return { number: version, pre: null, kind };
  const number = kind === 'patch' ? `${parsed.major}.${parsed.minor}.${parsed.patch}` : `${parsed.major}.${parsed.minor}`;
  return { number, pre: parsed.prerelease.length > 0 ? parsed.prerelease.join(' ') : null, kind };
}

/** Whether a version is a prerelease: a Preview build's own number. */
export function isPreviewVersion(version: string): boolean {
  return (parseVersion(version)?.prerelease.length ?? 0) > 0;
}

/**
 * What is known of a newer version, from whichever mechanism this copy has. `none-newer` is said
 * only when the desktop updater compared this copy with its channel and found nothing; it is a
 * fact about that channel at that time, and is worded as one.
 */
export type Newer =
  | { kind: 'web-ready' }
  | { kind: 'available' | 'downloading' | 'ready' | 'installing'; version: string }
  | { kind: 'none-newer'; checkedMs: number };

/** The part of the desktop updater's snapshot this reads (`desktop/api.ts`'s `UpdateSnapshot`). */
export interface UpdaterStanding {
  state: { phase: string; info?: { version: string }; checkedMs?: number };
}

export function newerOf(updateReady: boolean, updater: UpdaterStanding | null): Newer | null {
  if (updater) {
    const { phase, info, checkedMs } = updater.state;
    if ((phase === 'available' || phase === 'downloading' || phase === 'ready' || phase === 'installing') && info) return { kind: phase, version: info.version };
    if (phase === 'up-to-date' && typeof checkedMs === 'number') return { kind: 'none-newer', checkedMs };
    return null;
  }
  return updateReady ? { kind: 'web-ready' } : null;
}

export interface NewerLine {
  text: string;
  /** What a press does about it, when there is something to do. */
  action: { kind: 'reload' | 'update'; label: string } | null;
}

function whenChecked(at: number, now: number): string {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? 'an hour ago' : `${hours} hours ago`;
  return new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** What About says about it. `channel` names what the updater compared against. */
export function newerLine(newer: Newer | null, channel: InstalledLine['channel'], now: number = Date.now()): NewerLine | null {
  if (!newer) return null;
  switch (newer.kind) {
    case 'web-ready':
      return { text: 'A newer version is ready.', action: { kind: 'reload', label: 'Reload to update' } };
    case 'available':
      return { text: `Version ${newer.version} is available.`, action: { kind: 'update', label: 'See the update' } };
    case 'downloading':
      return { text: `Version ${newer.version} is downloading.`, action: { kind: 'update', label: 'See the update' } };
    case 'ready':
      return { text: `Version ${newer.version} is downloaded.`, action: { kind: 'update', label: 'Restart to update' } };
    case 'installing':
      return { text: `Updating to version ${newer.version}.`, action: null };
    case 'none-newer':
      return { text: `Nothing newer on ${channel === 'Preview' ? 'Preview' : 'Stable'}, checked ${whenChecked(newer.checkedMs, now)}.`, action: null };
  }
}
