/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** True in the Tauri desktop build (`vite --mode desktop`), and only there: the web build drops the desktop code. */
declare const __DESKTOP__: boolean;

/** The version this build is: package.json's, or a desktop preview's own (see `appVersion` in vite.config.ts). */
declare const __APP_VERSION__: string;

/**
 * Live collaboration's relay: a ws:// or wss:// base URL with no trailing slash
 * (`wss://relay.draftcanvas.dev`, or `ws://localhost:8791` under `npm run dev`), or `''` in a build
 * without one. See `collabRelay` in vite.config.ts. A page on a hosted channel's origin, and the
 * desktop app outside development, use that channel's relay instead (`lib/channel.ts`).
 */
declare const __COLLAB_RELAY__: string;

/**
 * A self-hosted web build's collaboration policy, as JSON, or `''` for none (`VITE_COLLAB_POLICY`; see
 * `collabPolicy` in vite.config.ts and `src/collab/relayPolicy.ts`).
 */
declare const __COLLAB_POLICY__: string;

/** This build's releases, read out of CHANGELOG.md by vite.config.ts — see `releaseHighlights` there. */
declare module 'virtual:release-highlights' {
  const releases: import('./releases/types').ProductRelease[];
  export default releases;
}

/** Each of those releases' notes in full, by version: a module of its own, asked for when one is read. */
declare module 'virtual:release-notes' {
  const notes: import('./releases/types').ReleaseNotes;
  export default notes;
}
