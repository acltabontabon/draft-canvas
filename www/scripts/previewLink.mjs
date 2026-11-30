import { readFileSync } from 'node:fs';

/**
 * "Try what's next": a link to Draft Canvas Preview, only while Preview is deployed and ahead of
 * Stable. The deploy decides that from its own records and says so in DC_PREVIEW_VERSION
 * (.github/workflows/pages.yml); `www/preview.json` can hide it whatever they say. Without both,
 * there is no link at all: never one to a Preview that isn't there.
 */
export function previewLink(env, override) {
  const version = env.DC_PREVIEW_VERSION ?? '';
  if (override !== 'auto' || !/^\d+\.\d+\.\d+(-(alpha|beta|rc)\.\d+)?$/.test(version)) return '';
  return '<a class="features-preview" href="https://preview.draftcanvas.dev/">Try what’s next <span aria-hidden="true">·</span> Draft Canvas Preview <span aria-hidden="true">↗</span></a>';
}

/** `auto` or `hidden` from `www/preview.json`; anything unreadable hides the link. */
export function readPreviewOverride(url) {
  try {
    const { link } = JSON.parse(readFileSync(url, 'utf8'));
    return link === 'auto' ? 'auto' : 'hidden';
  } catch {
    return 'hidden';
  }
}
