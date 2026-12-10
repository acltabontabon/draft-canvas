#!/usr/bin/env node
/*
 * Renders the site's share card and its touch icon.
 *
 *     npm --prefix www run social
 *
 * Uses the Chromium that Playwright already installs for the app's e2e suite, so regenerating them
 * needs nothing new — the same trick scripts/render-desktop-icons.mjs uses for the desktop icons.
 *
 * The share card is the page's own headline over the first of its pictures
 * (public/stories/01-freeform-dark.webp, see story-captures.mjs), so it never shows a diagram the
 * page does not. It says "2.0" and nothing about whether 2.0 is out: the page says that, per build.
 * Both generated files are committed, so deployment needs no browser.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const www = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(www, 'public');

const picture = readFileSync(join(out, 'stories', '01-freeform-dark.webp')).toString('base64');

const card = `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #101217; }
  .card { position: relative; height: 100%; padding: 54px 64px; color: #eff0f1;
    background: radial-gradient(#282e37 0.9px, transparent 0.9px) center / 18px 18px; }
  .brand { margin: 0 0 18px; color: #b8e6de;
    font: 600 17px/1.4 ui-monospace, 'Courier New', monospace; letter-spacing: 0.14em; }
  h1 { margin: 0; font: 400 68px/1.02 'Iowan Old Style', 'New York', ui-serif, Georgia, serif; letter-spacing: -0.03em; }
  em { position: relative; display: inline-block; color: #b8e6de;
    font: 500 0.92em/1 'Bradley Hand', 'Segoe Print', 'Chalkboard SE', cursive; letter-spacing: -0.02em; }
  em svg { position: absolute; inset: auto -0.07em -0.13em; width: 114%; height: 0.17em; overflow: visible;
    fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; opacity: 0.7; }
  /* The picture runs off the foot and the right edge: a window onto the editor, not a thumbnail of it. */
  img { position: absolute; left: 430px; top: 286px; width: 880px; border: 1px solid #526071; border-radius: 12px;
    box-shadow: 0 30px 70px -30px #000; }
</style></head><body>
  <div class="card">
    <p class="brand">DRAFT CANVAS 2.0</p>
    <h1>The architecture diagram<br>you can <em>trust.<svg viewBox="0 0 144 12" preserveAspectRatio="none"><path d="M3 9C39 2 94 2 141 6" /></svg></em></h1>
    <img src="data:image/webp;base64,${picture}" alt="">
  </div>
</body></html>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.setContent(card);
  writeFileSync(join(out, 'og-image.png'), await page.screenshot({ clip: { x: 0, y: 0, width: 1200, height: 630 } }));
  console.log('social-card: og-image.png 1200x630');

  // The Apple touch icon, from the same mark the favicon and the installers use.
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 180, height: 180 });
  await page.setContent(
    `<style>html,body{margin:0}svg{display:block;width:180px;height:180px}</style>${readFileSync(join(out, 'favicon.svg'), 'utf8')}`,
  );
  writeFileSync(join(out, 'icon-180.png'), await page.screenshot({ clip: { x: 0, y: 0, width: 180, height: 180 } }));
  console.log('social-card: icon-180.png 180x180');
} finally {
  await browser.close();
}
