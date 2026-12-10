#!/usr/bin/env node
/*
 * The five pictures on the landing page, taken from the running editor.
 *
 *     npm run dev -- --port 6210            # the editor, from the repository root
 *     node www/scripts/story-captures.mjs   # writes www/public/stories/0N-<theme>-{dark,light}.webp
 *
 * Options:
 *     --app <url>      the editor to drive (default http://localhost:6210)
 *     --out <dir>      where the pictures go (default www/public/stories)
 *     --only <n,n>     some of 1-5 instead of all five
 *     --theme <name>   dark or light instead of both
 *     --png            keep the PNG beside each WebP (for looking at a capture closely)
 *
 * Every picture is the editor itself, driven the way a person would drive it: nothing is drawn over
 * a capture and nothing is hidden from one. Each is 2400 x 1500 (16:10, twice the 1200 CSS pixels it
 * is shown at most), which is what the page's `width` and `height` attributes say.
 *
 *   01 freeform   a Quick Draft part-way drawn, the next shape suggested beside the queue
 *   02 grounded   a diagram drawn from a Spring Boot source that has since changed, under review
 *   03 aware      the bundled Online store, inside Orders, with the map of its levels open
 *   04 present    the same diagram presented, a step of its walkthrough told on the picture
 *   05 yours      the same diagram with Appearance beside it, redrawn in the Sketch style
 *
 * 02 uses the two readings in e2e/fixtures/living/online-store/: the small Spring Boot store the
 * launch film connects (orders, payments and shipping, written for the film), read by
 * `draftcanvas discover` before and after shipping gained a database of its own. A folder picker
 * cannot be driven from a script; a reading can be brought in as a file. The others use the
 * example the editor ships (Try an example).
 *
 * A frame from the launch film can replace any of these: same name, same size.
 *
 * Uses the Chromium Playwright already installs for the app's own tests, and `cwebp` for the WebP
 * (`brew install webp`); without `cwebp` the PNGs are kept and the page's sources need renaming.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';

const www = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(www, '..');

const flag = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
};
const APP = flag('app') ?? 'http://localhost:6210';
const OUT = resolve(flag('out') ?? join(www, 'public', 'stories'));
const ONLY = flag('only')?.split(',').map(Number);
const THEMES = flag('theme') ? [flag('theme')] : ['dark', 'light'];
const KEEP_PNG = process.argv.includes('--png');

/**
 * Every picture is 2400 x 1500. A small window at more device pixels makes the editor's chrome and
 * the shapes read large; a scene that needs room for a panel beside the canvas takes a larger one.
 */
const CLOSE = { width: 960, height: 600 };
const MID = { width: 1040, height: 650 };
const WIDE = { width: 1200, height: 750 };
const PIXELS = 2400;

const log = (line) => process.stdout.write(`${line}\n`);
const box = async (locator) => await locator.boundingBox();
const shape = (page, name) => page.locator('.dc-node').filter({ has: page.getByText(name, { exact: true }) });

/** Waits until the canvas has stopped moving: a picture is of the resting state. */
async function cameraAtRest(page) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const viewport = document.querySelector('.react-flow__renderer .react-flow__viewport');
        if (!viewport) return 'no canvas';
        const transform = viewport.style.transform;
        for (let frame = 0; frame < 6; frame += 1) {
          await new Promise((done) => requestAnimationFrame(() => done()));
          if (viewport.style.transform !== transform) return 'moving';
        }
        return 'at rest';
      }),
    )
    .toBe('at rest');
}

async function palette(page, query) {
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.type(query);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeHidden();
}

/** The pointer over the canvas, then a shape's letter: the shape lands under it, ready to name. */
async function drop(page, key, at, name) {
  await page.mouse.move(at.x, at.y);
  await page.keyboard.press(key);
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
}

async function connect(page, from, to) {
  const source = page.locator('.dc-node').nth(from);
  await page.mouse.move(1, 1);
  await source.hover();
  const handle = await box(source.locator('.dc-handle').nth(1));
  const target = await box(page.locator('.dc-node').nth(to));
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.keyboard.press('Escape');
}

/**
 * Scrolls the canvas, as two fingers on a trackpad would, until a shape's corner is where the
 * picture wants it: `axis` is 'x' or 'y', `to` the corner's place in CSS pixels.
 */
async function panUntil(page, locator, axis, to) {
  const pane = await box(page.locator('.react-flow__pane'));
  await page.mouse.move(pane.x + pane.width * 0.6, pane.y + pane.height * 0.75);
  for (let turn = 0; turn < 60; turn += 1) {
    const off = (await box(locator))[axis] - to;
    if (Math.abs(off) < 4) return;
    const step = Math.sign(off) * Math.min(120, Math.max(8, Math.abs(off)));
    await page.mouse.wheel(axis === 'x' ? step : 0, axis === 'y' ? step : 0);
    await page.waitForTimeout(60);
  }
}

async function openExample(page) {
  await page.goto(APP);
  await page.getByRole('button', { name: /^Try an example\b/ }).first().click();
  await expect(shape(page, 'Storefront')).toBeVisible();
  // The hint about the example is for someone who has just opened it, not for a picture of it.
  await page.getByRole('button', { name: 'Dismiss example hint' }).click();
  await cameraAtRest(page);
}

/** 01: a Quick Draft, three shapes in, with the next one offered beside the queue. */
async function freeform(page) {
  await page.goto(APP);
  await page.getByRole('button', { name: /^Quick Draft\b/ }).first().click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  const title = page.getByLabel('Diagram title');
  await title.fill('Online store');
  await title.blur();
  await drop(page, 'a', { x: 90, y: 170 }, 'Shopper');
  await drop(page, 's', { x: 290, y: 170 }, 'Storefront');
  await drop(page, 's', { x: 520, y: 170 }, 'Orders');
  await expect(page.locator('.dc-node')).toHaveCount(3);
  await connect(page, 0, 1);
  await connect(page, 1, 2);

  // Drag from Orders into empty space: the menu of what could come next. A queue, then its name.
  const orders = page.locator('.dc-node').nth(2);
  await orders.click();
  const below = await box(orders);
  const handles = await orders.locator('.dc-handle').evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).map((r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })));
  const bottom = handles.reduce((lowest, handle) => (handle.y > lowest.y ? handle : lowest));
  await page.mouse.move(bottom.x, bottom.y);
  await page.mouse.down();
  await page.mouse.move(below.x + below.width / 2, below.y + below.height + 110, { steps: 12 });
  await page.mouse.up();
  await page.getByRole('menuitem', { name: /Queue/ }).first().click();
  await page.keyboard.type('order-events');
  await page.keyboard.press('Enter');
  await expect(page.locator('.dc-node')).toHaveCount(4);

  // The queue selected: the worker that would consume it is offered, and Tab would take it.
  await page.locator('.dc-node').nth(3).click();
  await expect(page.locator('.dc-ghost-node')).toBeVisible();
  // The shape's panel would sit over the suggestion; closed, the selection and the suggestion stay.
  // The shape's panel opens over the suggestion. Dragged beside the queue by its grip, both show.
  const queue = await box(page.locator('.dc-node').nth(3));
  const panel = page.locator('.dc-element-inspector');
  const grip = await box(panel.locator('.dc-overlay-head-grip'));
  const from = await box(panel);
  const start = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + (queue.x + queue.width + 28 - from.x), start.y + (queue.y - 24 - from.y), { steps: 14 });
  await page.mouse.up();
  await expect(page.locator('.dc-ghost-node')).toBeVisible();
  await page.mouse.move(120, 520);
}

/**
 * 02: a diagram drawn from a source, then the source read again after it changed: the one thing
 * that is new in it drawn over the diagram, with the bar that asks about it.
 */
async function grounded(page) {
  const reading = (name) => join(repo, 'e2e', 'fixtures', 'living', 'online-store', name);
  await page.goto(APP);
  await page.getByRole('button', { name: /^Quick Draft\b/ }).first().click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  const title = page.getByLabel('Diagram title');
  await title.fill('Online store');
  await title.blur();
  await page.locator('.react-flow__pane').click({ position: { x: 40, y: 560 } });
  await palette(page, 'Connect a source');
  const panel = page.locator('.dc-sources');
  await expect(panel).toBeVisible();
  // The first reading: three applications and the two stores they keep, ticked and added.
  await panel.locator('input[type="file"]').first().setInputFiles(reading('reviewed.json'));
  const row = (group, name) => panel.getByRole('region', { name: group }).getByRole('treeitem', { name }).first().getByRole('checkbox').first();
  for (const name of [/^orders, application/, /^payments, application/, /^shipping, application/]) await row('Applications', name).check();
  for (const name of [/^orders-db/, /^payments-db/]) await row('Stores', name).check();
  await panel.getByRole('button', { name: 'Add to the diagram' }).click();
  await page.locator('.dc-sources-bar').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('.dc-node')).toHaveCount(5);
  await expect(panel).toBeVisible();
  // That reading is kept as what was reviewed; nothing on the page says so.
  await page.waitForFunction(
    () =>
      new Promise((done) => {
        const opening = indexedDB.open('draft-canvas-sources');
        opening.onerror = () => done(false);
        opening.onsuccess = () => {
          const db = opening.result;
          if (!db.objectStoreNames.contains('baselines')) return db.close(), done(false);
          const count = db.transaction('baselines').objectStore('baselines').count();
          count.onsuccess = () => (db.close(), done(count.result > 0));
          count.onerror = () => (db.close(), done(false));
        };
      }),
  );
  // The source moved on: shipping keeps a database of its own now.
  await panel.locator('.dc-sources-block input[type="file"]').first().setInputFiles(reading('current.json'));
  await page.getByRole('button', { name: /1 to review/ }).click();
  const review = page.getByRole('region', { name: 'Review changes from source' });
  await expect(review).toBeVisible();
  await review.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Proposed', exact: true }).click();
  await cameraAtRest(page);
  // The review frames the change closely. Stepped back and centred: the whole diagram the source
  // drew, with the change beside the application it belongs to.
  await palette(page, 'Zoom to 100%');
  await cameraAtRest(page);
  await panUntil(page, shape(page, 'payments'), 'x', 120);
  await panUntil(page, shape(page, 'payments'), 'y', 210);
  await page.mouse.move(40, 300);
}

/** 03: inside Orders, with the map of levels open: the view above, this one, and the one below. */
async function aware(page) {
  await openExample(page);
  await shape(page, 'Orders').click();
  await page.keyboard.press('Control+ArrowDown');
  await expect(shape(page, 'Checkout')).toBeVisible();
  await page.waitForTimeout(1200);
  await cameraAtRest(page);
  await page.locator('.react-flow__pane').click({ position: { x: 40, y: 300 } });
  // One step out and clear of the map, so the view's own frame and its name are not under it.
  await palette(page, 'Zoom out');
  await cameraAtRest(page);
  await panUntil(page, shape(page, 'Checkout'), 'x', 292);
  await panUntil(page, shape(page, 'Checkout'), 'y', 250);
  await page.getByRole('navigation', { name: 'Depth' }).hover();
}

/** 04: the walkthrough, at the step that is about to go inside Orders. */
async function present(page) {
  await openExample(page);
  await page.getByRole('button', { name: 'Present', exact: true }).click();
  await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();
  await page.waitForTimeout(1300); // the opening draws itself in before it takes a key
  const count = page.locator('.dc-explain-count');
  for (const step of [1, 2, 3]) {
    await page.keyboard.press('ArrowRight');
    await expect(count).toHaveText(`Step ${step} / 5`);
  }
  await page.waitForTimeout(1600);
  // The strip recedes while nothing moves; a picture of it wants it there.
  await page.mouse.move(480, 300);
}

/** 05: Appearance beside the canvas, and the diagram redrawn in the style just chosen. */
async function yours(page) {
  await openExample(page);
  await page.locator('.react-flow__pane').click({ position: { x: 40, y: 300 } });
  await page.getByRole('button', { name: 'Appearance', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Appearance', exact: true });
  await expect(panel).toBeVisible();
  await page.waitForTimeout(900);
  await cameraAtRest(page);
  await panel.getByText('Sketch', { exact: true }).click();
  await page.waitForTimeout(900);
  await page.mouse.move(300, 700);
}

const SCENES = [
  { number: 1, name: '01-freeform', run: freeform, viewport: CLOSE },
  { number: 2, name: '02-grounded', run: grounded, viewport: WIDE },
  { number: 3, name: '03-aware', run: aware, viewport: MID },
  { number: 4, name: '04-present', run: present, viewport: CLOSE },
  { number: 5, name: '05-yours', run: yours, viewport: WIDE },
];

function toWebp(png) {
  const webp = png.replace(/\.png$/, '.webp');
  try {
    execFileSync('cwebp', ['-quiet', '-q', '82', '-m', '6', '-sharp_yuv', png, '-o', webp]);
    if (!KEEP_PNG) rmSync(png);
    return webp;
  } catch {
    log(`  cwebp is not installed: kept ${png}`);
    return png;
  }
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  for (const theme of THEMES) {
    for (const scene of SCENES) {
      if (ONLY && !ONLY.includes(scene.number)) continue;
      // A context of its own each time: every picture starts from an empty library.
      const context = await browser.newContext({ viewport: scene.viewport, deviceScaleFactor: PIXELS / scene.viewport.width, colorScheme: theme, reducedMotion: 'no-preference' });
      const page = await context.newPage();
      try {
        await scene.run(page);
        for (const dismiss of await page.locator('.dc-toast-dismiss').all()) await dismiss.click();
        await page.waitForTimeout(1300);
        const png = join(OUT, `${scene.name}-${theme}.png`);
        await page.screenshot({ path: png });
        log(`  ${toWebp(png).slice(OUT.length + 1)}`);
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
