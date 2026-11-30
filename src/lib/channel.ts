import { parseVersion } from './semver.ts';

/**
 * Which release channel this copy of the editor is: Stable at `app.draftcanvas.dev`, Preview at
 * `preview.draftcanvas.dev`, or a copy someone hosts themselves. One web build is deployed to both
 * hosted origins, so the channel is read at runtime from where the page was loaded, never baked in.
 *
 * The desktop app has no origin of its own on the web: it is Preview when its version is a
 * prerelease and Stable otherwise, and its links and relay follow that.
 *
 * Everything here is pure, with no build constants, so the build config can read the hosted relays
 * from the same place (`vite.config.ts`'s CSP). Not to be confused with `host/channel.ts`, the line
 * between the app and the desktop shell.
 */
export type Channel = 'stable' | 'preview' | 'self-hosted';
export type HostedChannel = Exclude<Channel, 'self-hosted'>;

const HOSTED: Record<HostedChannel, { origin: string; app: string; relay: string }> = {
  stable: { origin: 'https://app.draftcanvas.dev', app: 'https://app.draftcanvas.dev/', relay: 'wss://relay.draftcanvas.dev' },
  preview: { origin: 'https://preview.draftcanvas.dev', app: 'https://preview.draftcanvas.dev/', relay: 'wss://relay-preview.draftcanvas.dev' },
};

/** The desktop app's channel: Preview for a prerelease version, Stable otherwise (an unreadable one included). */
export function desktopChannel(version: string): HostedChannel {
  return (parseVersion(version)?.prerelease.length ?? 0) > 0 ? 'preview' : 'stable';
}

/**
 * The channel for a page loaded from `origin`, running `version`. Only the exact hosted origins
 * count; anything else on the web (a self-hosted copy, a dev server, a legacy address) is
 * self-hosted and keeps the relay it was built with.
 */
export function channelOf(origin: string, version: string, desktop: boolean): Channel {
  if (origin === HOSTED.stable.origin) return 'stable';
  if (origin === HOSTED.preview.origin) return 'preview';
  return desktop ? desktopChannel(version) : 'self-hosted';
}

/** The hosted web app for `channel`, where the desktop app's invite, session and share links open. */
export function webAppFor(channel: HostedChannel): string {
  return HOSTED[channel].app;
}

/**
 * The relay for `channel`: the hosted channel's own, or for a self-hosted copy `built`, the relay it
 * was built with (`__COLLAB_RELAY__`), exactly as before channels existed.
 */
export function relayFor(channel: Channel, built: string): string {
  return channel === 'self-hosted' ? built : HOSTED[channel].relay;
}
