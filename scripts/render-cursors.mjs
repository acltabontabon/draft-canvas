// Writes the canvas's pointers from their drawings (scripts/cursors.mjs): an SVG a cursor and tone,
// the same picture at 2x as a PNG, and the variable sheet that names them.
//   npm run cursors
// The PNGs are drawn by the Chromium Playwright already installs, as the desktop icons are
// (render-desktop-icons.mjs), so nothing new is installed. They are committed: a build draws
// nothing, and tests/cursors.test.ts holds the SVGs and the sheet to the drawings byte for byte and
// the PNGs to their size.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { CURSORS, TONE_NAMES, fileOf, svgOf, variableSheet } from './cursors.mjs';

const styles = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'styles');
const folder = join(styles, 'cursors');

mkdirSync(folder, { recursive: true });
// A cursor that was renamed or dropped leaves no file behind.
for (const name of readdirSync(folder)) rmSync(join(folder, name));

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const cursor of CURSORS) {
    for (const tone of TONE_NAMES) {
      writeFileSync(join(folder, fileOf(cursor, tone)), svgOf(cursor, tone));
      const width = cursor.view[2] * 2;
      const height = cursor.view[3] * 2;
      await page.setViewportSize({ width, height });
      await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${svgOf(cursor, tone, 2)}`);
      writeFileSync(join(folder, fileOf(cursor, tone, 2)), await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width, height } }));
    }
  }
} finally {
  await browser.close();
}

writeFileSync(join(styles, 'cursors.css'), variableSheet());
console.log(`Wrote ${CURSORS.length * TONE_NAMES.length} cursors to src/styles/cursors/ and src/styles/cursors.css`);
