/**
 * What the landing page may say about Draft Canvas 2.0, decided when the site is built.
 *
 * The page is about 2.0, and can be built before 2.0 is released, while it is only in Preview, or
 * after. It must never say more than is true on the day, so one state is worked out here from what
 * the build knows, and every sentence that depends on it is written here too:
 *
 *   released   the app's own version is a stable 2.0.0 or later. The editor and the download are 2.0.
 *   preview    it is not, and the deploy says a 2.x is live on Draft Canvas Preview
 *              (`DC_PREVIEW_VERSION`, see previewLink.mjs). The way in to 2.0 is Preview; Stable is
 *              still offered, under its own version.
 *   upcoming   neither. 2.0 is on its way, and the ways in are Stable.
 *
 * `www/preview.json` set to `{"link": "hidden"}` takes Preview off the page whatever the deploy
 * says, so `preview` becomes `upcoming`. `DC_SITE_STATE=released|preview|upcoming` picks a state by
 * hand, for looking at each one locally; no deploy sets it.
 */

export const STATES = ['released', 'preview', 'upcoming'];

const VERSION = /^(\d+)\.(\d+)\.(\d+)(-(?:alpha|beta|rc)\.\d+)?$/;

function parse(version) {
  const match = VERSION.exec(version ?? '');
  return match ? { major: Number(match[1]), stable: !match[4] } : null;
}

export function siteState({ version, env = {}, override = 'hidden' }) {
  if (STATES.includes(env.DC_SITE_STATE)) return env.DC_SITE_STATE;
  const app = parse(version);
  if (app && app.stable && app.major >= 2) return 'released';
  const preview = parse(env.DC_PREVIEW_VERSION);
  if (override === 'auto' && preview && preview.major >= 2) return 'preview';
  return 'upcoming';
}

const EDITOR = 'https://app.draftcanvas.dev/';
const PREVIEW = 'https://preview.draftcanvas.dev/';
const arrow = '<span aria-hidden="true">↗</span>';
const dot = '<span aria-hidden="true">·</span>';

const HEADLINE = 'The architecture diagram you can trust';
const PROMISE = 'draw a system the way you’d explain it, then hold it to the code it describes';
const sentence = (text) => text[0].toUpperCase() + text.slice(1);

/**
 * The sentences and links for one state. `version` is the app's own (what Stable is, until 2.0 is):
 * it is named only where the page offers Stable beside something newer, and only if it reads as a
 * version, since it goes into the page as written.
 */
export function launchCopy(state, version) {
  const stable = VERSION.test(version ?? '') ? version : '';
  const named = stable ? ` ${stable}` : '';
  const openEditor = `<a class="features-primary" href="${EDITOR}">Open web editor ${arrow}</a>`;
  const download = '<a class="features-explore" href="#download" data-download>Download desktop app</a>';

  if (state === 'released') {
    return {
      title: `Draft Canvas 2.0 — ${HEADLINE}`,
      description: `${sentence(PROMISE)}. Free, open source and local-first.`,
      eyebrow: 'Draft Canvas 2.0',
      actions: `${openEditor}\n${download}`,
      note: '',
      closing: '',
    };
  }
  if (state === 'preview') {
    return {
      title: `Draft Canvas 2.0, in Preview — ${HEADLINE}`,
      description: `Draft Canvas 2.0 is in Preview: ${PROMISE}. Free, open source and local-first.`,
      eyebrow: `Draft Canvas 2.0 ${dot} in Preview`,
      actions: [
        `<a class="features-primary" href="${PREVIEW}">Try 2.0 in Preview ${arrow}</a>`,
        `<a class="features-explore" href="${EDITOR}">Open Stable${named}</a>`,
        `<a class="features-explore" href="#download" data-download>Download Stable${named}</a>`,
      ].join('\n'),
      note: 'Preview keeps its diagrams apart from Stable.',
      closing: `2.0 is in Preview.${stable ? ` Stable is ${stable}.` : ''}`,
    };
  }
  return {
    title: `Draft Canvas 2.0, coming soon — ${HEADLINE}`,
    description: `Draft Canvas 2.0 is on its way: ${PROMISE}. Today’s release is free, open source and local-first.`,
    eyebrow: `Draft Canvas 2.0 ${dot} coming soon`,
    actions: `${openEditor}\n${download}`,
    note: `2.0 is on its way.${stable ? ` Until then, the editor and the desktop app are ${stable}.` : ''}`,
    closing: `2.0 is on its way.${stable ? ` Today’s release is ${stable}.` : ''}`,
  };
}

/** Writes one state's sentences into the page (`<!-- site:… -->` and `__SITE_…__` in index.html). */
export function fillLaunchCopy(html, copy) {
  const line = (className, text) => (text ? `<p class="${className}">${text}</p>` : '');
  return html
    .replaceAll('__SITE_TITLE__', copy.title)
    .replaceAll('__SITE_DESCRIPTION__', copy.description)
    .replaceAll('<!-- site:eyebrow -->', copy.eyebrow)
    .replaceAll('<!-- site:actions -->', copy.actions)
    .replaceAll('<!-- site:note -->', line('features-note', copy.note))
    .replaceAll('<!-- site:closing -->', line('closing-note', copy.closing));
}
