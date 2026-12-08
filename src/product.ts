import { author } from '../package.json';
import { channelOf } from './lib/channel';

/**
 * Draft Canvas' own identity, in one place.
 *
 * About (`ui/About/`) and the home screen
 * (`ui/Library/LibraryScreen.tsx`) both read from here — keeping it in one
 * place, rather than inline in either, is what stops the name, tagline or
 * version from drifting between them.
 */
export const PRODUCT = {
  name: 'Draft Canvas',
  /** The first-run home screen's one big line. */
  motto: 'Draw it so everyone gets it.',
  tagline: 'Explain software better.',
  /** What About leads with: said together, each sentence on a line of its own where there is room. */
  positioning: ['Nobody reads the docs.', 'They’ll look at this.'],
  /** How it goes about that: said together, in this order, wherever they are said. */
  philosophy: ['Freeform by nature.', 'Grounded by choice.', 'Aware by default.'],
  /**
   * What it stands on, each a fact about how it is built (`docs/reference/privacy.md`,
   * `CONTRIBUTING.md`'s Principles). About lists them; nothing here is a promise about the future.
   */
  principles: [
    { name: 'Open source', detail: 'Free in full, under Apache 2.0.' },
    { name: 'Local-first', detail: 'Your diagrams live on your device.' },
    { name: 'Private by design', detail: 'No server sees a diagram.' },
    { name: 'No account, no telemetry', detail: 'Nothing to sign up for, nothing reported.' },
  ],
  author: author.name,
  version: __APP_VERSION__,
  /**
   * Where Draft Canvas lives on the web. The site and its docs are at the apex; the editor has an
   * origin of its own, so its storage, service worker and security policy are never the site's.
   */
  web: {
    site: 'https://draftcanvas.dev/',
    app: 'https://app.draftcanvas.dev/',
    appOrigin: 'https://app.draftcanvas.dev',
    /**
     * The editor's first home, `https://acltabontabon.com/draft-canvas/editor/`. Diagrams drawn
     * there stay in that origin's storage, where no other address can read them — so the editor
     * still served there offers to hand them to `app` (see `storage/handoff.ts`).
     */
    legacyOrigin: 'https://acltabontabon.com',
  },
  links: {
    /** The product's own repository: its source, its issues and its releases. */
    repository: 'https://github.com/acltabontabon/draft-canvas',
    /** The guides and reference, where the in-app handbook used to be. */
    docs: 'https://draftcanvas.dev/docs/',
    /** Every release as it was published, with its installers. */
    releases: 'https://github.com/acltabontabon/draft-canvas/releases',
    license: 'https://github.com/acltabontabon/draft-canvas/blob/main/LICENSE',
    /** Where Preview sends feedback: a new GitHub issue, with the repository's own templates. */
    feedback: 'https://github.com/acltabontabon/draft-canvas/issues/new/choose',
  },
  /**
   * Where "Support Draft Canvas" leads: the one place a donation destination is set.
   *
   * `paypal` is the whole address of a PayPal donation page (`https://www.paypal.com/donate/?…`
   * or `https://paypal.me/…`), opened in the person's own browser and nowhere else. While it is
   * null About offers nothing: no heading, no button, no gap where one would be. `lib/support.ts`
   * reads it, and refuses anything that is not an https PayPal address, so a slip here shows
   * nothing rather than a link that goes somewhere else.
   */
  support: {
    paypal: 'https://paypal.me/acltabontabon' as string | null,
  },
} as const;

/**
 * The release channel this copy is on (`lib/channel.ts`): Stable, Preview, or on the web a copy
 * someone hosts themselves. Read once: a page never changes origin, nor an app its version.
 */
export const CHANNEL = channelOf(globalThis.location?.origin ?? '', PRODUCT.version, __DESKTOP__);

/** Whether this copy is Draft Canvas Preview: the hosted Preview origin, or a desktop prerelease build. */
export const PREVIEW = CHANNEL === 'preview';

/** The name a window or tab carries: Preview says so wherever the product name stands alone. */
export const APP_TITLE = PREVIEW ? `${PRODUCT.name} Preview` : PRODUCT.name;
