import { openGallery, openStarter } from './library';
import { createReaderExample } from './reader-example';
import { cameraAtRest, clickEdge, presentButton } from './canvas';
import { storeWithFlows } from './fixtures/outage';
import { paymentsDocument } from './fixtures/junctions';
import { twoViewStore } from './fixtures/twoViews';

// The guides picture the starters people get today, not the set pinned for the test journeys (`gallery.ts`).
process.env.STARTERS_SNAPSHOT ??= 'current';
/**
 * Regenerates the screenshots the user guides in `docs/guides/` embed (`docs/media/guides/*.png`).
 *
 *   npx tsx e2e/docs-screenshots.ts
 *
 * It is not a test and is not run by `npm test` or `npm run e2e`. It drives the real UI through the
 * same steps the guides describe, so a UI change that breaks a guide's walkthrough fails here
 * instead of leaving a stale picture: nothing is faked and nothing reaches into the store.
 *
 * Runs its own dev server, and the dev collaboration relay (`scripts/dev-relay.mjs`) it points at, on
 * ports of their own (never 5180, which the e2e suite shares, and never
 * a name-based kill), in a light theme, and
 * a clean browser profile, so the Library it captures holds only what this script drew.
 *
 * It saves only the pictures a guide embeds. The walkthrough still takes the steps between them (the
 * Quick Connect menu, the suggested worker, the shortcut sheet, an empty inside view…), because a
 * later picture depends on them and because a step that no longer works should fail here; it just
 * keeps no picture of them. Before saving one that nothing links to, add it to a guide.
 *
 * The same walkthrough can be captured in the dark palette and kept somewhere else — one harness,
 * two palettes, rather than a second script that would drift:
 *
 *   npx tsx e2e/docs-screenshots.ts --theme dark --out <directory>
 *   npx tsx e2e/docs-screenshots.ts --technology-only
 *   npx tsx e2e/docs-screenshots.ts --rich-text-only
 *   npx tsx e2e/docs-screenshots.ts --collab-only
 *   npx tsx e2e/docs-screenshots.ts --empty-canvas-only
 *   npx tsx e2e/docs-screenshots.ts --reader-only
 *   npx tsx e2e/docs-screenshots.ts --reader-only --theme dark   (the guide's `share-*-dark.png` pair)
 *   npx tsx e2e/docs-screenshots.ts --viewer-only   (`viewing.md`: your own diagram in a phone-sized window)
 *   npx tsx e2e/docs-screenshots.ts --outage-only
 *   npx tsx e2e/docs-screenshots.ts --keys-only   (`keyboard-and-commands.md`: recording a key, and the sheet's "Your keys")
 *   npx tsx e2e/docs-screenshots.ts --sequence-only
 *   npx tsx e2e/docs-screenshots.ts --walk-only
 *   npx tsx e2e/docs-screenshots.ts --layout-only
 *   npx tsx e2e/docs-screenshots.ts --appearance-only
 *   npx tsx e2e/docs-screenshots.ts --junctions-only
 *   npx tsx e2e/docs-screenshots.ts --history-only   (the clock's journal, the timeline, comparing, alternatives)
 *   npx tsx e2e/docs-screenshots.ts --quick-look-only (`library.md`: Quick Look with a diagram's versions and what is related)
 *   npx tsx e2e/docs-screenshots.ts --focus-only     (`flows-and-presentation.md`: the Focus menu while presenting)
 *   npx tsx e2e/docs-screenshots.ts --example-only   (asking about one shape, a walkthrough going inside)
 *   npx tsx e2e/docs-screenshots.ts --sources-only   (a Spring Boot source in the Sources panel, and what ticked rows would add)
 *   npx tsx e2e/docs-screenshots.ts --across-only    (a candidate across two connected sources)
 *   npx tsx e2e/docs-screenshots.ts --lens-only      (the Evidence lens over a diagram whose source changed)
 *   npx tsx e2e/docs-screenshots.ts --proposed-only
 *   npx tsx e2e/docs-screenshots.ts --checks-only     (the Checks list, nothing proposed)
 *   npx tsx e2e/docs-screenshots.ts --replies-only    (an open point with replies)
 *   npx tsx e2e/docs-screenshots.ts --same-thing-only (one part drawn in a second view, and its mark)
 *   npx tsx e2e/docs-screenshots.ts --review-only     (a change from a connected source, reviewed on the canvas)
 *   npx tsx e2e/docs-screenshots.ts --connector-only  (a connector's panel beside its connector)
 *   npx tsx e2e/docs-screenshots.ts --shapes-only     (`shapes-and-connectors.md`: the kinds of Service and Artifact, and a system drawn with them)
 *   npx tsx e2e/docs-screenshots.ts --boundaries-only (`shapes-and-connectors.md`: a collapsed cluster, and the same view by its security zones)
 *
 * The guides' own set is what you get with no arguments, unchanged.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, type Browser, type Locator, type Page } from '@playwright/test';

/** Home's start card is "Quick Draft"; the Library's own button for the same thing is "New canvas".
 * Matched as a prefix: since controls are named by the words they show, the card's name carries its
 * line under the title too ("Quick Draft No title needed. Just begin."). */
const START_BUTTON = /^(Quick Draft|New canvas|New diagram)\b/;

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function flag(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

const THEME = flag('theme') === 'dark' ? 'dark' : 'light';
const OUT = join(REPO_ROOT, flag('out') ?? 'docs/media/guides');
const PORT = 5391;
const RELAY_PORT = 8991;
const URL = `http://localhost:${PORT}`;
const VIEWPORT = { width: 1200, height: 640 };

const CANVAS = '.react-flow__pane';

const log = (line: string) => process.stdout.write(`${line}\n`);

async function startServer(): Promise<() => Promise<void>> {
  // On Windows npm is a script, which only a shell can start, and there is no process group to signal.
  const windows = process.platform === 'win32';
  const child: ChildProcess = spawn('npm', ['run', 'dev', '--', '--port', String(PORT), '--strictPort'], {
    cwd: REPO_ROOT,
    stdio: 'pipe',
    detached: !windows,
    shell: windows,
    env: { ...process.env, VITE_COLLAB_RELAY: `ws://localhost:${RELAY_PORT}` },
  });
  let exited = false;
  child.once('exit', () => {
    exited = true;
  });
  const stop = async () => {
    if (child.pid === undefined || exited) return;
    try {
      if (windows) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-child.pid, 'SIGTERM'); // the process group: `npm run dev` wraps vite
    } catch {
      // already gone
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  };
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (exited) throw new Error(`vite exited before it was ready. Is port ${PORT} in use?`);
    try {
      if ((await fetch(URL)).status < 500) return stop;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  await stop();
  throw new Error(`No dev server at ${URL} after 90 s.`);
}

async function shot(page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }) {
  // Import notices are transient feedback, not part of the guide's resting UI.
  for (const dismiss of await page.locator('.dc-toast-dismiss').all()) await dismiss.click();
  // Let motion settle (popovers, ghosts, camera) so the picture is the resting state.
  await page.waitForTimeout(1300);
  await page.screenshot({ path: join(OUT, `${name}.png`), clip });
  log(`  ${name}.png`);
}

/** A dialog on its own, without the dimmed editor behind it: whole pixels only, or a sliver of the
 *  canvas shows along an edge that falls between two. */
async function shotDialog(page: Page, name: string) {
  await page.waitForTimeout(600);
  const at = await box(page.getByRole('dialog'));
  const [x, y] = [Math.ceil(at.x), Math.ceil(at.y)];
  await page.screenshot({ path: join(OUT, `${name}.png`), clip: { x, y, width: Math.floor(at.x + at.width) - x, height: Math.floor(at.y + at.height) - y } });
  log(`  ${name}.png`);
}

const box = async (locator: Locator) => (await locator.boundingBox())!;

async function nodeCentre(page: Page, index: number) {
  const b = await box(page.locator('.dc-node').nth(index));
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** The pointer over the canvas, then a shape letter: the shape lands under it, ready to name. */
async function drop(page: Page, key: string, at: { x: number; y: number }, name: string) {
  await page.mouse.move(at.x, at.y);
  await page.keyboard.press(key);
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
}

/** Where a shape's connectors leave or enter on one side: the middle of that side's three handles. */
async function sideY(page: Page, index: number, side: 'left' | 'right') {
  const dot = await box(page.locator('.dc-node').nth(index).locator(`.dc-handle[data-handleid="${side}@1"]`));
  return dot.y + dot.height / 2;
}

/**
 * Nudges `to` up or down until the connector from `from` runs level. Shapes differ in height (a
 * queue's label hangs below its body), so dropping them at the same y leaves a jog in the line, which
 * reads as sloppy in a picture even though the app is right to draw it.
 */
async function levelWith(page: Page, from: number, to: number) {
  const dy = (await sideY(page, from, 'right')) - (await sideY(page, to, 'left'));
  if (Math.abs(dy) < 1) return;
  const target = page.locator('.dc-node').nth(to);
  await target.click({ position: { x: 8, y: 8 } });
  const key = dy < 0 ? 'ArrowUp' : 'ArrowDown';
  for (let i = 0; i < Math.floor(Math.abs(dy) / 10); i += 1) await page.keyboard.press(`Shift+${key}`);
  for (let i = 0; i < Math.round(Math.abs(dy) % 10); i += 1) await page.keyboard.press(key);
  // No Escape here: it would dismiss the suggestion ghost the selected shape is about to offer.
}

/** Clicks the line between two shapes, a little in from the first one: where a person would. */
async function clickConnector(page: Page, from: number, to: number) {
  const a = await box(page.locator('.dc-node').nth(from));
  const b = await box(page.locator('.dc-node').nth(to));
  const y = a.y + a.height / 2;
  const x = a.x + a.width + Math.min(28, (b.x - a.x - a.width) / 3);
  await page.mouse.click(x, y);
}

/** Drags from one shape's right-hand handle onto another shape. */
async function connectNodes(page: Page, from: number, to: number, level = true) {
  const source = page.locator('.dc-node').nth(from);
  await page.mouse.move(1, 1); // WebKit refreshes hover only on real movement (see e2e/canvas.ts)
  await source.hover();
  const handle = await box(source.locator('.dc-handle').nth(1));
  const target = await nodeCentre(page, to);
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 12 });
  await page.mouse.up();
  await page.keyboard.press('Escape');
  if (level) await levelWith(page, from, to);
}

/** Runs one palette command by name, the way a reader following the docs would. */
async function palette(page: Page, query: string) {
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.type(query);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeHidden();
}

/** The dev relay the session link knocks through, on a port of its own; resolves to its stop. */
async function startRelay(): Promise<() => void> {
  const child = spawn('node', ['scripts/dev-relay.mjs', '--port', String(RELAY_PORT)], { cwd: REPO_ROOT, stdio: 'pipe' });
  await new Promise<void>((resolve, reject) => {
    child.stdout!.on('data', (chunk: Buffer) => chunk.toString().includes('relay listening') && resolve());
    child.once('exit', () => reject(new Error(`The dev relay exited. Is port ${RELAY_PORT} in use?`)));
  });
  return () => void child.kill('SIGTERM');
}

/**
 * Collaborating: the owner starts a session, a second browser knocks with the session link, the owner
 * lets them in, and each sees the other's pointer and selection. A real session between two contexts.
 */
async function collabScreenshots(browser: Browser, page: Page) {
  log('collaborating');
  // Starters are no longer in the app: this one comes from the gallery the way someone who chose
  // Load starters gets it, served from the vendored snapshot (`e2e/gallery.ts`), never the network.
  await openStarter(page, 'Microservices');
  await expect(page.locator('.dc-node').first()).toBeVisible();
  await page.getByLabel('Diagram title').fill('Shop platform');
  await page.keyboard.press('Enter');
  await page.locator(CANVAS).click({ position: { x: 8, y: 8 } });
  await palette(page, 'Fit to view');
  // The owner's own pointer rests on empty canvas, so no shape wears hover handles in the pictures.
  const rest = async () => page.mouse.move(VIEWPORT.width - 60, VIEWPORT.height - 120);

  await page.getByRole('button', { name: 'Share', exact: true }).click();
  // The Share panel with the toolbar above it: every way the diagram reaches someone, spelled out.
  const panel = page.getByRole('menu', { name: 'Share' });
  await expect(panel).toBeVisible();
  await page.getByRole('menuitem', { name: /^Collaborate/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Collaborate' });
  await dialog.getByLabel('Your name').fill('Ada');
  // The dialogs are taller than the guides' usual window: show each whole, unscrolled.
  const tall = { width: VIEWPORT.width, height: 1100 };
  await page.setViewportSize(tall);
  await page.waitForTimeout(900); // the scene draws itself in
  await shotDialog(page, 'collab-start');
  // The privacy seal, opened: what leaves the browser, and the STUN server setting.
  await dialog.getByRole('button', { name: 'How your diagram stays private' }).click();
  // A STUN server nothing answers (TEST-NET-1): the two browsers on this machine need none.
  await dialog.getByText('Use your own STUN server').click();
  await dialog.getByLabel('Server').fill('stun:192.0.2.1:3478');
  await dialog.getByRole('button', { name: 'Start session' }).click();
  const link = dialog.getByRole('textbox', { name: 'Session link' });
  await expect(link).toHaveValue(/#join=2\./, { timeout: 15_000 });
  const sessionLink = await link.inputValue();
  await page.keyboard.press('Escape');
  await page.setViewportSize(VIEWPORT);

  const guestContext = await browser.newContext({ viewport: tall, deviceScaleFactor: 2, colorScheme: THEME });
  const guest = await guestContext.newPage();
  try {
    await guest.goto(sessionLink);
    const join = guest.getByRole('dialog', { name: 'Join a live session' });
    await join.getByLabel('Your name').fill('Grace');
    await guest.waitForTimeout(900);
    await shotDialog(guest, 'collab-join');
    await join.getByRole('button', { name: 'Ask to join' }).click();
    await guest.setViewportSize(VIEWPORT);
    await expect(page.getByRole('group', { name: 'Grace is asking to join' })).toBeVisible({ timeout: 15_000 });
    await rest();
    await shot(page, 'collab-door');

    await page.getByRole('group', { name: 'Grace is asking to join' }).getByRole('button', { name: 'Let in' }).click();
    await expect(guest.locator('.dc-editor')).toBeVisible({ timeout: 30_000 });
    // Framed like the owner's view, so Grace's pointer lands where the picture can show it.
    await guest.locator(CANVAS).click({ position: { x: 8, y: 8 } });
    await palette(guest, 'Fit to view');
    await guest.waitForTimeout(600);
    const held = await box(guest.locator('.dc-node', { hasText: 'Restaurants Service' }));
    await guest.mouse.click(held.x + held.width / 2, held.y + 10);
    await guest.mouse.move(held.x + held.width + 30, held.y + held.height + 24, { steps: 4 });
    await expect(page.locator('.dc-presence-cursor').filter({ hasText: 'Grace' })).toBeVisible({ timeout: 10_000 });
    await rest();
    await shot(page, 'collab-live');

    // The owner ends it: Grace's canvas closes behind the card that says so.
    await page.getByRole('button', { name: /^Live session/ }).click();
    await dialog.getByRole('button', { name: 'End session' }).click();
    await page.keyboard.press('Escape');
    await expect(guest.getByRole('dialog', { name: 'Ada ended the session' })).toBeVisible({ timeout: 15_000 });
    await guest.mouse.move(8, 8);
    await guest.waitForTimeout(1400); // with `shot`'s own wait: the line snips, the seat empties, the postmark lands
    await shot(guest, 'collab-ended');
  } finally {
    await guestContext.close();
  }
}

async function technologyScreenshots(page: Page) {
  await page.getByRole('button', { name: START_BUTTON }).first().click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  const title = page.getByLabel('Diagram title');
  await title.fill('Technology at a glance');
  await title.blur();
  await drop(page, 'd', { x: 420, y: 310 }, 'Orders');
  await page.locator('.dc-element-inspector').getByRole('button', { name: 'Details' }).click();
  const technology = page.getByRole('combobox', { name: 'Technology', exact: true });
  await technology.fill('Postgres');
  await expect(page.getByRole('option', { name: 'PostgreSQL', exact: true })).toBeVisible();
  await shot(page, 'technology-suggestions');
  await page.getByRole('option', { name: 'PostgreSQL', exact: true }).click();
  await page.locator(CANVAS).click({ position: { x: 12, y: 12 } });

  await drop(page, 's', { x: 720, y: 310 }, 'Internal worker');
  await page.locator('.dc-element-inspector').getByRole('button', { name: 'Details' }).click();
  await technology.fill('Private runtime');
  await technology.press('Enter');
  await page.locator(CANVAS).click({ position: { x: 12, y: 12 } });
  const generic = page.getByRole('button', { name: 'Technology: Private runtime', exact: true });
  await generic.click();
  await expect(page.locator('.dc-technology-detail:visible')).toHaveText('Private runtime');
  await generic.press('Escape');
  await page.locator(CANVAS).click({ position: { x: 12, y: 12 } });
}

/** Markdown a developer would put beside an architecture: an API's checklist and latencies, the code
 *  a box stands for, and the warnings that go with it. */
const RICH_TEXT = [
  '## Checkout API\nHandles **payments** with `idempotency keys`.\n\n- [x] Rate limiting\n- [ ] Circuit breaker\n\n| Endpoint | p99 |\n| --- | ---: |\n| `POST /orders` | 120 ms |\n| `GET /orders/:id` | 18 ms |',
  '```ts\nexport async function charge(order: Order) {\n  const key = order.id; // idempotent\n  return stripe.charge({ amount, key });\n}\n```\n\n```diff\n- timeout: 30s\n+ timeout: 5s\n```',
  '> [!WARNING]\n> Never call **Ledger** synchronously from the hot path.\n\n> [!TIP]\n> Publish through the ==outbox== instead.',
];

/** A Text shape dropped at `at`, its Markdown typed in (inserted, so Enter's list continuation stays
 *  out of it), committed, then widened by its corner handle by `widen` pixels. */
async function richText(page: Page, at: { x: number; y: number }, markdown: string, widen: number) {
  await page.mouse.move(at.x, at.y);
  await page.keyboard.press('t');
  await page.keyboard.insertText(markdown);
  await page.keyboard.press('Escape');
  const corner = await box(page.locator('.react-flow__resize-control.handle.bottom.right').first());
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
  await page.mouse.down();
  await page.mouse.move(corner.x + corner.width / 2 + widen, corner.y + corner.height / 2, { steps: 8 });
  await page.mouse.up();
}

async function richTextScreenshots(page: Page) {
  await page.getByRole('button', { name: START_BUTTON }).first().click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  const title = page.getByLabel('Diagram title');
  await title.fill('Checkout notes');
  await title.blur();
  await richText(page, { x: 150, y: 120 }, RICH_TEXT[0]!, 80);
  await richText(page, { x: 470, y: 120 }, RICH_TEXT[1]!, 170);
  await richText(page, { x: 920, y: 120 }, RICH_TEXT[2]!, 30);
  await richText(page, { x: 960, y: 400 }, 'Ship it **Friday**', 0);
  // Its look, from the shape's own Aa panel: a marker-pen note.
  await page.locator('.dc-element-inspector').getByRole('button', { name: 'Text style' }).click();
  await page.getByRole('button', { name: 'Hand font' }).click();
  await page.getByRole('button', { name: 'Marker background' }).click();
  await page.locator(CANVAS).click({ position: { x: 12, y: 12 } });

  // The same shape being edited: its Markdown source, and the format bar in its popover.
  await page.locator('.dc-node').first().dblclick();
  await expect(page.getByRole('toolbar', { name: 'Format text' })).toBeVisible();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
  // Framed on the editor and its bar together, wherever the popover chose to sit.
  await page.waitForTimeout(600);
  const editor = await box(page.locator('.dc-node[data-editing]'));
  const bar = await box(page.locator('.dc-element-inspector'));
  const left = Math.max(0, Math.min(editor.x, bar.x) - 24);
  const top = Math.max(0, Math.min(editor.y, bar.y) - 24);
  const right = Math.max(editor.x + editor.width, bar.x + bar.width) + 24;
  const bottom = Math.max(editor.y + editor.height, bar.y + bar.height) + 24;
  await shot(page, 'rich-text-editing', { x: left, y: top, width: right - left, height: bottom - top });
  await page.keyboard.press('Escape');
}

async function outageScreenshots(page: Page) {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.locator('input[type="file"]').setInputFiles({
    name: 'outage-guide.draftcanvas',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(storeWithFlows())),
  });
  await expect(page.locator('.dc-editor')).toBeVisible();
  const settled = () => expect(page.locator('.dc-outage-note, .dc-outage-actions').last()).toHaveCSS('opacity', '1', { timeout: 10000 });
  const takeDown = async (id: string) => {
    await page.locator(`.react-flow__node[data-id="${id}"] .dc-node`).click();
    await settled();
  };
  await page.locator('.dc-status-outage').click();
  await expect(page.locator('.dc-outage-card[data-listing]')).toBeVisible();
  // Dismissed here, not by `shot`: its click would take the pointer off the row.
  for (const dismiss of await page.locator('.dc-toast-dismiss').all()) await dismiss.click();
  await page.locator('.dc-outage-card summary').click();
  await page.locator('.dc-outage-card ul:not(details ul) button', { hasText: 'Order events' }).hover();
  await expect(page.locator('.dc-outage-point .dc-sketch-loop')).toHaveCSS('opacity', /0\.9/, { timeout: 10000 });
  await shot(page, 'outage-review');
  await page.mouse.move(720, 120);
  await takeDown('payments');
  await shot(page, 'outage-overview');
  const calls = page.locator('button.dc-outage-note', { hasText: 'calls fail' });
  await calls.click();
  await calls.press('Escape');
  await page.getByRole('button', { name: 'Draw the replay route' }).click();
  await expect(page.locator('button.dc-outage-note', { hasText: 'replay from here once' })).toBeVisible();
  await settled();
  await takeDown('checkout');
  await shot(page, 'outage-instances');
  await clickEdge(page, page.locator('.react-flow__edge[data-id="orders-fulfilment"] .dc-edge-line').first());
  await settled();
  await takeDown('cache');
  await page.locator('button.dc-outage-note', { hasText: 'every read falls to' }).click();
  await shot(page, 'outage-cache');
  await clickEdge(page, page.locator('.react-flow__edge[data-id="checkout-orders"] .dc-edge-line').first());
  await settled();
  await expect(page.locator('button.dc-outage-note', { hasText: "can't publish" })).toBeVisible();
}

/**
 * Linked Junctions, on a payment drawn in far-apart parts: resting on one shows where it continues,
 * the Go key lists the places when there are several, and following one arrives at the place with a
 * way back. Driven through the pointer and the keyboard, as the guide describes it.
 */
async function junctionScreenshots(page: Page) {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.locator('input[type="file"]').setInputFiles({
    name: 'payments.draftcanvas',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(paymentsDocument())),
  });
  await expect(page.locator('.dc-editor')).toBeVisible();
  const junction = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  const card = page.locator('.dc-junction-peek');
  for (const dismiss of await page.locator('.dc-toast-dismiss').all()) await dismiss.click();

  // The first part of the flow, at a size its names read at, wherever the import left the camera.
  await junction('orders').click();
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Fit selection');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);

  // Resting on a Junction that continues in one place.
  const b = await box(junction('b-initiation'));
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await expect(card).toBeVisible();
  await expect(card.locator('.dc-junction-picture svg')).toBeVisible();
  await shot(page, 'junction-peek');
  await page.mouse.move(40, 420);
  await expect(card).toHaveCount(0);

  // Asked of one that continues in several.
  await junction('a-initiation').click();
  await page.keyboard.press('g');
  await expect(card.getByRole('option')).toHaveCount(3);
  await page.keyboard.press('ArrowDown');
  await expect(card.locator('.dc-junction-picture')).toContainText('Reconciliation');

  // Followed: the place it continues, and the way back.
  await page.keyboard.press('Enter');
  await expect(junction('ledger')).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('navigation', { name: 'Where you have been' })).toBeVisible();
}

/**
 * Diagram history, on an architecture that grows over a few recorded revisions: a past revision in
 * the timeline's lens, that revision compared with now (overlay, then side by side), and the
 * alternatives an architecture can branch into and bring back together. Recording waits 5 s here
 * instead of 30 (the `history-idle` preference, set before the app loads), so each step is a
 * revision of its own, as in `e2e/history.spec.ts`.
 */
/**
 * The bottom-left corner of the window, up and across far enough to hold what opened from it: a
 * popover is a small thing, and a whole window around it would make the picture about the canvas.
 */
async function aroundCorner(page: Page, popover: Locator) {
  const surface = await box(popover);
  const size = page.viewportSize()!;
  const y = Math.max(0, Math.floor(surface.y - 28));
  return { x: 0, y, width: Math.min(size.width, Math.ceil(surface.x + surface.width + 28)), height: size.height - y };
}

async function historyScreenshots(page: Page) {
  await page.setViewportSize({ width: 1200, height: 760 });
  const clock = page.locator('.dc-history-chip');
  const timeline = page.getByRole('region', { name: 'Timeline' });
  // A change shows as waiting within a moment, and stays waiting for the whole idle wait.
  const recorded = async () => {
    await page.waitForTimeout(1000);
    await expect(clock).toHaveAttribute('aria-label', /Every change is in this diagram’s history/, { timeout: 20_000 });
  };
  const rename = async (from: string, to: string) => {
    await page.locator('.dc-node', { hasText: from }).dblclick();
    const editor = page.locator('.dc-node-editor');
    await editor.fill(to);
    await editor.press('Enter');
    await expect(editor).toBeHidden();
    await page.mouse.click(1100, 120);
  };

  await page.getByRole('button', { name: START_BUTTON }).first().click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  const title = page.getByLabel('Diagram title');
  await title.fill('Checkout');
  await title.blur();

  // The first sketch: a request's way in and where its order is kept.
  await drop(page, 's', { x: 170, y: 170 }, 'API Gateway');
  await page.keyboard.press('Escape');
  await drop(page, 's', { x: 500, y: 170 }, 'Order Service');
  await page.keyboard.press('Escape');
  await drop(page, 'd', { x: 830, y: 170 }, 'PostgreSQL');
  await page.keyboard.press('Escape');
  await connectNodes(page, 0, 1);
  await connectNodes(page, 1, 2);
  await page.mouse.click(1100, 120);
  await recorded();

  // Then the order's events, and billing listening to them: a revision each, and a rename.
  await drop(page, 'q', { x: 500, y: 340 }, 'Order events');
  await page.keyboard.press('Escape');
  await connectNodes(page, 1, 3, false);
  await page.mouse.click(1100, 120);
  await recorded();
  await drop(page, 's', { x: 830, y: 340 }, 'Billing');
  await page.keyboard.press('Escape');
  await connectNodes(page, 3, 4);
  await page.mouse.click(1100, 120);
  await recorded();
  await rename('Order Service', 'Orders');
  await recorded();

  // The clock's journal: where the diagram is now, what is kept from before, and the ways on.
  await clock.click();
  const journal = page.locator('.dc-history-details');
  await expect(journal.locator('.dc-journal')).toBeVisible();
  await page.mouse.move(1100, 120);
  await page.waitForTimeout(400); // the popover's own way in, before it is measured
  await shot(page, 'history-journal', await aroundCorner(page, journal));

  // The timeline, from the journal, and the first sketch shown in its lens.
  await page.getByRole('button', { name: 'Explore timeline' }).click();
  await expect(timeline).toBeVisible();
  await expect(page.locator('.dc-editor')).toHaveAttribute('data-timeline', '');
  const marks = page.locator('.dc-timeline-mark');
  await expect(marks).toHaveCount(4, { timeout: 20_000 });
  await marks.first().click();
  await expect(page.locator('.dc-history-lens')).toHaveCount(1);
  await page.mouse.move(1100, 120);
  await shot(page, 'history-timeline');

  // That sketch against now: every difference marked, then listed.
  const count = page.locator('.dc-compare-bar-row').getByRole('button', { name: /^\d+ added/ });
  await page.getByRole('button', { name: 'Compare with now' }).click();
  await expect(page.locator('.dc-compare-mark[data-mark="added"]')).not.toHaveCount(0);
  await count.click();
  await expect(page.getByRole('list', { name: 'Changes' })).toBeVisible();
  await page.mouse.move(1100, 120);
  await shot(page, 'history-compare');
  await count.click();
  await page.getByRole('radiogroup', { name: 'Show' }).getByText('Side by side').click();
  // Both halves share one camera: drawn smaller, each version fits its own half.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await palette(page, 'Fit to view');
  for (let i = 0; i < 3; i += 1) {
    await palette(page, 'Zoom out');
    await page.waitForTimeout(300); // each step from where the last one finished
  }
  // The fit leaves each version a little left of its half's middle; a nudge right centres them.
  await page.mouse.move(600, 300);
  await page.mouse.wheel(-280, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(1100, 120);
  await shot(page, 'history-side-by-side');
  await palette(page, 'Zoom to 100%');
  await page.getByRole('button', { name: 'Stop comparing' }).click();
  await page.getByRole('option', { name: /^Live/ }).click();
  await expect(page.locator('.dc-history-lens')).toHaveCount(0, { timeout: 5_000 });

  // An alternative, with one change of its own, then back on the main architecture.
  const switcher = page.locator('.dc-timeline-title');
  // The alternatives menu, from the timeline's title.
  const choose = async (name: string | RegExp) => {
    await switcher.click();
    await page.getByRole('menu', { name: 'Alternatives' }).getByRole('menuitem', { name }).click();
  };
  await choose(/^Explore an alternative/);
  await page.getByRole('dialog').getByPlaceholder('e.g. Event-driven payments').fill('Billing as a worker');
  await page.getByRole('dialog').getByRole('button', { name: 'Explore', exact: true }).click();
  await expect(switcher).toContainText('Billing as a worker');
  await rename('Billing', 'Billing worker');
  await recorded();
  await choose(/^Main architecture/);
  await expect(switcher).toContainText('Main architecture');
  await expect(page.locator('.dc-node', { hasText: 'Billing worker' })).toHaveCount(0);

  // Meanwhile the same shape renamed on main: bringing the alternative in asks which name to keep.
  await rename('Billing', 'Invoicing');
  await recorded();
  await choose(/^Bring in/);
  await expect(page.getByRole('list', { name: 'Differences to decide' })).toBeVisible();
  await page.locator('.dc-merge-row .dc-compare-item').first().click();
  await page.mouse.move(1100, 120);
  await shot(page, 'history-alternatives');
  await page.locator('.dc-merge-bar').getByRole('button', { name: 'Cancel' }).click();
}

/** Import a real example and follow the same share-link route as a recipient. */
/**
 * A sequence, made the way the guide says to make one: named participants, then messages taken from
 * the suggestion that follows each. Built by keyboard so the picture is whatever the editor draws,
 * at the size the editor gives it.
 */
async function sequenceScreenshots(page: Page) {
  log('sequence');
  await page.getByRole('button', { name: START_BUTTON }).first().click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  const title = page.getByLabel('Diagram title');
  await title.fill('Checkout');
  await title.blur();
  await page.mouse.move(330, 150);
  await page.keyboard.press('l');
  const heads = page.locator('.dc-seq-head');
  const nameField = page.getByRole('textbox', { name: 'Participant name', exact: true });
  const participants = [['Shopper', 'Actor'], ['Storefront'], ['Checkout API'], ['Orders', 'Data Store']] as const;
  for (const [index, [name, kind]] of participants.entries()) {
    if (index > 0) await page.getByRole('button', { name: 'Add a participant at the end' }).click();
    await heads.nth(index).dblclick();
    await expect(nameField).toBeFocused();
    if (name === 'Orders') {
      // Off the heads, so none of them is drawn hovered.
      await page.mouse.move(900, 560);
      await shot(page, 'sequence-participants');
    }
    await nameField.fill(name);
    if (kind) {
      await nameField.press('ArrowDown');
      await page.getByRole('option', { name: new RegExp(`^${kind}`) }).click();
    } else await nameField.press('Enter');
  }
  await page.keyboard.press('Escape');
  await page.keyboard.press('F2');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Place an order');
  await page.keyboard.press('Enter');
  // Into the sequence, at its first participant. Tab takes the message offered next; ] offers another.
  await page.keyboard.press('ControlOrMeta+ArrowDown');
  const hint = page.locator('.dc-seq-ghost-hint');
  const steps = [
    ['Shopper calls Storefront', 'Place order'],
    ['Storefront calls Checkout API', 'POST /orders'],
    ['Checkout API calls Orders', 'INSERT order'],
    ['Reply to Checkout API', 'order id'],
    ['Reply to Storefront', '201 Created'],
    ['Reply to Shopper', 'Order confirmed'],
  ] as const;
  for (const [offered, label] of steps) {
    await expect(hint).toBeVisible();
    for (let press = 0; press < 6 && !(await hint.innerText()).includes(offered); press += 1) await page.keyboard.press(']');
    await expect(hint).toContainText(offered);
    if (label === 'POST /orders') await shot(page, 'sequence-next');
    await page.keyboard.press('Tab');
    await expect(page.locator('textarea.dc-seq-editor[aria-label="Message"]')).toBeFocused();
    await page.keyboard.type(label);
    await page.keyboard.press('Enter');
  }
  // The database call and its reply, wrapped: a fragment made from a selection, not drawn.
  const messages = page.locator('.dc-seq-message');
  await messages.nth(2).click();
  await messages.nth(3).click({ modifiers: ['Shift'] });
  await page.locator('.dc-element-inspector').getByRole('button', { name: 'Wrap in…' }).click();
  // Off the buttons, so no tooltip covers them.
  await page.mouse.move(900, 600);
  await shot(page, 'sequence-wrap');
  await page.locator('.dc-element-inspector').getByRole('button', { name: 'Optional' }).click();
  await page.keyboard.type('cart is not empty');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+Digit1');
  await shot(page, 'sequence-diagram');

  await page.locator('.dc-node[data-type="sequence"]').click({ position: { x: 28, y: 15 } });
  await page.getByRole('button', { name: 'Present this sequence' }).click();
  for (let step = 0; step < 3; step += 1) await page.keyboard.press('ArrowRight');
  await expect(page.locator('.dc-explain-count')).toContainText('Step 3 / 6');
  await expect(page.locator('.dc-seq-present-lifelines path[stroke-dasharray]')).toHaveCount(4);
  await page.mouse.move(20, 85);
  await shot(page, 'sequence-present');

  await page.keyboard.press('Escape');
  // Leaving Present puts the camera back; a fit asked for before it lands is overtaken by it.
  await cameraAtRest(page);
  await page.keyboard.press('Shift+Digit1');
  await cameraAtRest(page);
  await messages.nth(1).click();
  const inspector = page.locator('.dc-element-inspector');
  await expect(inspector.getByRole('button', { name: 'Reply', exact: true })).toBeVisible();
  await page.mouse.move(20, 85);
  await shot(page, 'sequence-message-actions');
  await messages.nth(1).click({ button: 'right' });
  await page.locator('.dc-context-menu').getByRole('menuitem', { name: /^More…/ }).click();
  await page.keyboard.type('Attach code');
  await page.keyboard.press('Enter');
  const attachment = page.getByRole('toolbar', { name: 'Message attachments' });
  await attachment.getByRole('combobox', { name: 'Code language' }).selectOption('json');
  await attachment.getByRole('textbox', { name: 'Attached code' }).fill('{\n  "cartId": "cart_123",\n  "currency": "USD"\n}');
  await page.mouse.click(50, 116);
  await page.locator('.dc-node[data-type="sequence"]').hover({ position: { x: 28, y: 15 } });
  await messages.nth(1).click();
  await page.getByRole('button', { name: 'View attached code for message 2' }).click();
  await expect(attachment.getByText(/cart_123/)).toBeVisible();
  await page.mouse.move(20, 85);
  await shot(page, 'sequence-attachment');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Back to your diagrams/ }).click();
  await page.getByRole('button', { name: START_BUTTON }).first().click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  await title.fill('Checkout and fulfilment');
  await title.blur();
  const frames = page.locator('.dc-node[data-type="sequence"]');
  const examples = [
    { position: { x: 145, y: 160 }, title: 'Checkout', names: ['Storefront', 'Checkout API'] },
    { position: { x: 730, y: 260 }, title: 'Fulfilment', names: ['Orders worker'] },
  ];
  for (const [frameIndex, example] of examples.entries()) {
    await page.locator(CANVAS).hover({ position: example.position });
    await page.keyboard.press('l');
    const frame = frames.nth(frameIndex);
    await expect(frame).toBeVisible();
    await page.keyboard.press('F2');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(example.title);
    await page.keyboard.press('Enter');
    for (const [index, name] of example.names.entries()) {
      if (index > 0) await page.getByRole('button', { name: 'Add a participant at the end' }).click();
      await frame.locator('.dc-seq-head').nth(index).dblclick();
      await nameField.fill(name);
      await nameField.press('Enter');
    }
    await page.keyboard.press('Escape');
  }

  await frames.first().hover({ position: { x: 30, y: 12 } });
  const start = await box(frames.first().locator('.dc-seq-lifeline').last());
  const end = await box(frames.last().locator('.dc-seq-head'));
  await page.mouse.move(start.x + start.width / 2, start.y + start.height * 0.8);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height + 20, { steps: 14 });
  await expect(frames.last().locator('.dc-seq-lifeline')).toHaveAttribute('data-endpoint-target', 'true');
  await page.mouse.up();
  await expect(page.locator('.react-flow__edge')).toHaveAttribute('aria-label', /Checkout API.*Orders worker/);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+Digit1');
  await page.mouse.move(20, 85);
  await shot(page, 'sequence-cross-frame');

  /** A sequence from Mermaid text, pasted: the frames and the reply are then whatever the editor draws. */
  const pasted = async (name: string, source: string) => {
    await page.getByRole('button', { name: /Back to your diagrams/ }).click();
    await page.getByRole('button', { name: START_BUTTON }).first().click();
    await expect(page.locator('.dc-editor')).toBeVisible();
    await title.fill(name);
    await title.blur();
    await page.evaluate((text) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      document.querySelector('.dc-canvas')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, source);
    await expect(frames).toHaveCount(1);
    await page.keyboard.press('F2');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+Digit1');
    await page.mouse.move(20, 85);
  };

  // Every kind of frame a checkout meets, each in its own colour, with a condition long enough to wrap.
  await page.setViewportSize({ width: VIEWPORT.width, height: 900 });
  await pasted('Pay for an order', `sequenceDiagram
  participant Web as Storefront
  participant API as Checkout API
  participant Pay as Payment provider
  participant DB as Orders
  Web->>API: POST /orders
  loop until the payment settles, or three attempts have been made without success
    API->>Pay: authorize
    Pay-->>API: result
  end
  alt approved
    API->>DB: INSERT order
    DB-->>API: order id
    opt the shopper asked for a receipt
      API->>API: queue the receipt
    end
    API-->>Web: 201 Created
  else declined
    API-->>Web: 402 Payment required
  end
  par
    API->>DB: reserve stock
  and
    API->>Pay: capture
  end
`);
  await shot(page, 'sequence-frames');
  await page.setViewportSize(VIEWPORT);

  // A reply, drawn back to whoever is waiting: photographed with the line still in hand.
  await pasted('Save an order', `sequenceDiagram
  participant Web as Storefront
  participant API as Checkout API
  participant DB as Orders
  Web->>API: POST /orders
  API->>DB: INSERT order
`);
  await frames.first().hover({ position: { x: 30, y: 12 } });
  const lifelines = frames.first().locator('.dc-seq-lifeline');
  const asked = await box(lifelines.nth(2));
  const asker = await box(lifelines.nth(1));
  const at = asked.y + asked.height - 34;
  await page.mouse.move(asked.x + asked.width / 2, at);
  await page.mouse.down();
  await page.mouse.move(asked.x - 40, at + 2, { steps: 6 });
  await page.mouse.move(asker.x + asker.width / 2 + 30, at + 2, { steps: 10 });
  await expect(page.locator('.dc-seq-add-target[data-reply="true"]')).toContainText('Reply to Checkout API');
  await shot(page, 'sequence-reply');
  await page.mouse.up();
  await page.keyboard.press('Escape');
}

/**
 * Present without a flow: a selection that makes a story is what Present walks, and the walk it
 * makes is offered to keep.
 */
async function walkScreenshots(page: Page) {
  await page.getByRole('button', { name: START_BUTTON }).first().click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  const title = page.getByLabel('Diagram title');
  await title.fill('Order processing');
  await title.blur();
  const shapes: [string, { x: number; y: number }, string][] = [
    ['s', { x: 190, y: 230 }, 'Orders API'],
    ['q', { x: 520, y: 230 }, 'orders'],
    ['s', { x: 860, y: 230 }, 'Fulfilment worker'],
    ['d', { x: 520, y: 430 }, 'Orders DB'],
  ];
  for (const [key, at, name] of shapes) {
    await drop(page, key, at, name);
    await page.keyboard.press('Escape');
  }
  await expect(page.locator('.dc-node')).toHaveCount(4);
  await connectNodes(page, 0, 1);
  await connectNodes(page, 1, 2);
  await connectNodes(page, 0, 3, false);
  await page.mouse.click(1000, 520);

  // Two shapes chosen: the button says what it will walk, the way from one to the other.
  await page.locator('.dc-node').nth(0).click();
  await page.locator('.dc-node').nth(2).click({ modifiers: ['Shift'] });
  const present = page.getByRole('button', { name: 'Present selection', exact: true });
  await expect(present).toBeVisible();
  // Wide enough for the toolbar to spell the button out; narrower, it is the glyph in the
  // selection's colour.
  await page.setViewportSize({ width: 1340, height: VIEWPORT.height });
  await shot(page, 'present-selection');

  // The menu beside Present: everything it could walk, and the way to the Flows panel.
  await page.getByRole('button', { name: 'What to present', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'What to present' })).toBeVisible();
  await shot(page, 'present-menu', { x: 700, y: 0, width: 640, height: 330 });
  await page.keyboard.press('Escape');

  await present.click();
  await expect(page.locator('.dc-present-card')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Keep as a flow' })).toBeVisible();
  // The strip recedes while nothing moves; a picture of it wants it there.
  await page.waitForTimeout(900);
  await page.mouse.move(640, 300);
  await shot(page, 'present-walk');
  await page.keyboard.press('Escape');
}

/** A palette command that asks for one more choice before it runs. */
async function paletteChoice(page: Page, query: string, choice: string) {
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toBeVisible();
  const dialog = page.getByRole('dialog');
  await page.keyboard.type(query);
  // Enter takes the first row, so wait for the rows the words narrowed it to.
  await expect(dialog.getByRole('option').first()).toContainText(query);
  await page.keyboard.press('Enter');
  // The second list replaces the first in the same field, under its own prompt.
  await expect(page.getByRole('combobox', { name: 'Search commands' })).toHaveCount(0);
  await page.keyboard.type(choice);
  await expect(dialog.getByRole('option').first()).toContainText(choice);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeHidden();
}

/**
 * The layout tools on a starter with flows in it: Arrange following one of them, then a portal, a
 * position-locked shape and the legend together.
 */
async function layoutScreenshots(page: Page) {
  await page.setViewportSize({ width: 1200, height: 700 });
  await openStarter(page, 'Microservices');
  const shape = (name: string) => page.locator('.dc-node', { hasText: name }).last();
  // A starter arrives selected, a moment after its title is typed; the commands below are offered by
  // what is selected. Wait for it: an Escape pressed first cleared nothing, and the preview then drew
  // a trail and an outline for every one of the shapes still selected.
  await expect(page.locator('.react-flow__node.selected')).not.toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);

  // Order dinner, the starter's longest flow, at the spacing Arrange starts with.
  await paletteChoice(page, 'Arrange around', 'Order dinner');
  await expect(page.getByRole('region', { name: 'Arrange preview' })).toBeVisible();
  const arrange = page.getByRole('region', { name: 'Arrange preview' });
  await expect(arrange.getByRole('button', { name: 'Apply' })).toBeEnabled();
  // Across: the flow's steps in one line along a wide page, where top down is a thin column of it.
  await arrange.getByText('Across →', { exact: true }).click();
  await expect(arrange.getByRole('radio', { name: 'Across, left to right' })).toBeChecked();
  await expect(arrange.getByRole('button', { name: 'Apply' })).toBeEnabled();
  await expect(page.getByRole('region', { name: 'Arranging progress' })).toHaveCount(0);
  // The guide pictures a finished preview: one that ran out of budget says so, and is not it.
  await expect(page.getByText(/Stopped early/)).toHaveCount(0);
  await cameraAtRest(page);
  await shot(page, 'arrange-follow-flow');
  await arrange.getByRole('button', { name: 'Cancel' }).click();

  await expect(page.getByRole('region', { name: 'Arrange preview' })).toBeHidden();
  // Arrange leaves the shapes it would have moved selected; a click on one of many keeps them all.
  await page.mouse.click(60, 300);
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);

  // A connector right across the diagram, drawn as a portal instead.
  await shape('Courier Locations').click();
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
  await paletteChoice(page, 'Connect to', 'API Gateway');
  await palette(page, 'Draw as portal');
  await page.keyboard.press('Escape');
  await shape('Orders Service').click();
  await palette(page, 'Lock position');
  await page.keyboard.press('Escape');
  await palette(page, 'Show legend');
  await palette(page, 'Fit to view');
  // Empty canvas: nothing selected, so the stubs are what the picture shows.
  await page.mouse.click(1080, 180);
  // The palette hands keyboard focus back to the canvas, which rings it; the picture is of the
  // diagram at rest.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  // A locked shape looks like any other until it is pointed at or selected, so it does here.
  await shot(page, 'portal-legend-held');

  // The locked shape right-clicked: its padlock, no handles to resize it by, and Unlock in its menu.
  await shape('Orders Service').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Unlock position' })).toBeVisible();
  await page.mouse.move(1080, 180);
  await shot(page, 'lock-position');
}

/** Appearance, as a person reaches it: the palette button in the status bar. It opens beside the canvas, not over it. */
async function openAppearance(page: Page) {
  await page.getByRole('button', { name: 'Appearance', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Appearance', exact: true });
  await expect(panel).toBeVisible();
  return panel;
}

/** A style of one's own, the canvas it is drawn on, the gallery's packs, and a diagram drawn in seven of them. */
async function appearanceScreenshots(page: Page) {
  await page.setViewportSize({ width: 1360, height: 860 });
  await openStarter(page, 'Microservices');
  // A starter arrives selected; the pictures are of the diagram at rest.
  await page.locator(CANVAS).click({ position: { x: 40, y: 420 } });
  await expect(page.locator('.dc-node.selected, .react-flow__node.selected')).toHaveCount(0);

  let panel = await openAppearance(page);
  // Opening the panel frames the diagram in the canvas it leaves; closing it does not, so the
  // pictures of the whole canvas ask for that themselves.
  const frame = async () => {
    // After the sidebar has gone and the view has gone back to where it was.
    await page.waitForTimeout(900);
    await palette(page, 'Fit to view');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.waitForTimeout(500);
  };
  await shot(page, 'appearance');

  // A canvas of one's own: a colour and a backdrop, seen on the diagram as they are chosen.
  // Chosen through the control itself, wherever the panel is scrolled to.
  const pick = (input: HTMLElement) => input.click();
  const styles = panel.getByRole('group', { name: 'My style' });
  await panel.getByRole('tab', { name: 'Canvas', exact: true }).click();
  await panel.getByRole('radiogroup', { name: 'Canvas colour' }).getByRole('radio', { name: 'Midnight', exact: true }).evaluate(pick);
  await panel.getByRole('radiogroup', { name: 'Brand colour' }).getByRole('radio', { name: 'Amber', exact: true }).evaluate(pick);
  await panel.getByRole('radiogroup', { name: 'Backdrop' }).getByRole('radio', { name: /^Stars/ }).evaluate(pick);
  await expect(page.locator('.dc-canvas-backdrop')).toBeVisible();
  // The pen: each choice drawn as what it does.
  await panel.getByRole('tab', { name: 'Drawing', exact: true }).click();
  // That made a style of one's own; the pictures after it start from Clean again.
  await panel.getByRole('tab', { name: 'Styles', exact: true }).click();
  await panel.getByRole('button', { name: 'Delete style', exact: true }).click();
  await styles.getByRole('radio', { name: /^Clean/ }).evaluate(pick);

  // The gallery is already loaded (the starter came from it), so its packs are listed.
  const pack = (name: string) => panel.locator('.dc-prefs-pack', { hasText: name });
  await expect(pack('Cute').locator('.dc-style-preview svg')).toBeVisible();

  // Every pack can still be added and drawn with, though only the first is pictured.
  for (const name of ['High seas', 'Cyberpunk', 'Arena', 'Cute', 'Weeb', 'Hardwood', 'Match Point']) {
    await pack(name).getByRole('button', { name: `Add ${name} to my styles`, exact: true }).click();
    await expect(styles.getByRole('radio', { name: new RegExp(`^${name}`) })).toBeChecked();
    if (name === 'High seas') {
      // The pack just added, on the diagram, with the packs it came from still beside it.
      await panel.getByRole('heading', { name: 'Style packs', exact: true }).evaluate((heading) => heading.scrollIntoView({ block: 'start' }));
      await shot(page, 'style-packs');
    }
    await panel.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(panel).toBeHidden();
    await frame();
    panel = await openAppearance(page);
    await expect(pack('Cute').locator('.dc-style-preview svg')).toBeVisible();
  }
}

/** The bundled example (`src/gallery/example/online-store.draftcanvas`), opened from Home's own button. */
async function openExample(page: Page) {
  await page.getByRole('button', { name: /^Try an example\b/ }).first().click();
  await expect(exampleShape(page, 'Storefront')).toBeVisible();
  await cameraAtRest(page);
}

/** A shape of the example by its name: a copy opened from the app gets ids of its own. */
const exampleShape = (page: Page, name: string) => page.locator('.dc-node').filter({ has: page.getByText(name, { exact: true }) });

/** Asking about one shape, and a walkthrough that goes inside one, both on the bundled example. */
async function exampleScreenshots(page: Page) {
  await openExample(page);

  // The Storefront's toolbar line, and the answer to "Reaches" lit on the canvas.
  await exampleShape(page, 'Storefront').click();
  const explore = page.locator('.dc-element-inspector:not([data-closing="true"]) .dc-element-explore');
  await explore.getByRole('button', { name: /^Reaches/ }).click();
  await expect(page.locator('.dc-focus-indicator')).toContainText('What Storefront reaches');
  await shot(page, 'explore-reaches');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.locator('.dc-focus-indicator')).toHaveCount(0);

  // The walkthrough: its third step goes inside Orders and plays the flow drawn there.
  await page.getByRole('button', { name: 'Play explanation' }).click();
  await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();
  await page.waitForTimeout(1300); // the opening draws itself in before it takes a key
  const count = page.locator('.dc-explain-count');
  for (const step of [1, 2, 3]) {
    await page.keyboard.press('ArrowRight');
    await expect(count).toHaveText(`Step ${step} / 5`);
  }
  // The step about Orders: its Next control wears the mark of a shape with an inside.
  await expect(page.getByRole('button', { name: 'Next step: inside Orders' })).toBeVisible();
  await page.waitForTimeout(1400);
  // The strip recedes while nothing moves; a picture of it wants it there.
  await page.mouse.move(640, 300);
  await shot(page, 'present-go-inside');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.dc-explain-flow-title')).toHaveText('Inside Orders');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

/** A Spring Boot source brought in as a snapshot: no folder is opened and nothing is run. */
async function sourcesScreenshots(page: Page) {
  await openExample(page);
  await page.mouse.click(40, 560);
  await palette(page, 'Connect a source');
  const panel = page.locator('.dc-sources');
  await expect(panel).toBeVisible();
  // Read from the command line: `draftcanvas discover --repo tests/fixtures/sources/spring/shop`.
  await panel.locator('input[type="file"]').first().setInputFiles(join(REPO_ROOT, 'tests/fixtures/sources/spring/shop.discovery.json'));
  const applications = panel.getByRole('region', { name: 'Applications' });
  await expect(applications.getByRole('treeitem').first()).toBeVisible();
  // One application opened a level, so the picture shows how it is organised.
  await applications.getByRole('treeitem').first().focus();
  await page.keyboard.press('ArrowRight');
  await shot(page, 'sources-spring');

  // An application and the store it keeps, ticked and asked for: drawn on the canvas first, and the
  // bar says what they are. The application's own row: a client inside another carries its name too.
  await applications.getByRole('treeitem', { name: /^payments-service, application/ }).getByRole('checkbox', { name: 'payments-service', exact: true }).first().check();
  await panel.getByRole('checkbox', { name: 'payments-mongo.internal', exact: true }).check();
  await panel.getByRole('button', { name: 'Add to the diagram' }).click();
  await expect(page.locator('.dc-sources-bar')).toContainText('from Shop');
  await cameraAtRest(page);
  await page.mouse.move(40, 300);
  await shot(page, 'sources-add-preview');
  await page.locator('.dc-sources-bar').getByRole('button', { name: 'Cancel' }).click();
}

/**
 * A candidate across sources (`connected-sources.md`): three repositories of an online store, each
 * read from the command line and brought in as a snapshot, and the one row that says where both
 * sides name the same host.
 */
async function acrossScreenshots(page: Page) {
  const snapshot = (name: string) => join(REPO_ROOT, 'e2e/fixtures/sources/across', `${name}.discovery.json`);
  await openDocument(page, twoViewStore(), 'online-store.draftcanvas');
  await palette(page, 'Connect a source');
  const panel = page.locator('.dc-sources');
  await expect(panel).toBeVisible();
  const another = panel.locator('.dc-sources-scroll > input[type="file"]');
  await another.setInputFiles(snapshot('orders'));
  for (const name of ['payments', 'notifications']) {
    await panel.getByRole('button', { name: 'Connect another source…' }).click();
    await another.setInputFiles(snapshot(name));
  }
  await expect(panel.locator('.dc-sources-block')).toHaveCount(3);
  const across = panel.locator('.dc-sources-across');
  await across.getByRole('button', { name: /Across sources/ }).click();
  const calls = across.locator('.dc-sources-across-row').filter({ hasText: 'orders-api calls payments-service' });
  // Opened: where each side says it, and why the two were put side by side.
  await calls.getByRole('button', { name: 'orders-api calls payments-service' }).click();
  await expect(calls).toContainText('payments: openapi.yaml:3');
  await page.mouse.move(40, 300);
  await shot(page, 'sources-across');
}

/**
 * Quick Look in the Library (`library.md`, `history.md`): the example with a few saved versions,
 * beside a second diagram that names two of the same parts.
 */
async function quickLookScreenshots(page: Page) {
  await page.setViewportSize({ width: 1200, height: 760 });
  const clock = page.locator('.dc-history-chip');
  const recorded = async () => {
    await page.waitForTimeout(1000);
    await expect(clock).toHaveAttribute('aria-label', /Every change is in this diagram’s history/, { timeout: 20_000 });
  };
  const rename = async (from: string, to: string) => {
    await exampleShape(page, from).dblclick();
    const editor = page.locator('.dc-node-editor');
    await editor.fill(to);
    await editor.press('Enter');
    await expect(editor).toBeHidden();
    await page.mouse.click(40, 560);
    await recorded();
  };
  await openExample(page);
  await recorded();
  // A name tried and taken back: two more versions, and the drawing ends as it began.
  await rename('Shipping', 'Fulfilment');
  await rename('Fulfilment', 'Shipping');
  await page.getByRole('button', { name: /Back to your diagrams/ }).click();

  // A second diagram of the same store's payments: it names Orders and the Payment provider too.
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'payments.draftcanvas',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'draft-canvas',
        version: 39,
        metadata: { id: 'payments-guide', title: 'Payments', createdAt: 1, updatedAt: 2 },
        nodes: [
          storePart('orders', 'service', 'Orders', 0, 0),
          storePart('payments', 'service', 'Payments', 320, 0),
          storePart('provider', 'service', 'Payment provider', 640, 0, { serviceKind: 'external' }),
          storePart('ledger', 'database', 'Ledger', 320, 220, { databaseKind: 'sql' }),
        ],
        edges: [storeLine('orders-payments', 'orders', 'payments', 'calls'), storeLine('payments-provider', 'payments', 'provider', 'calls'), storeLine('payments-ledger', 'payments', 'ledger', 'writes')],
        viewport: { x: 0, y: 0, zoom: 1 },
      }),
    ),
  });
  await expect(page.locator('.dc-editor')).toBeVisible();
  await page.getByRole('button', { name: /Back to your diagrams/ }).click();
  await openGallery(page);

  // Diagrams are read in the background: asked until this one's related diagrams are known.
  const look = page.getByRole('dialog', { name: 'Quick Look: Online store' });
  const related = look.getByRole('region', { name: 'Related diagrams' });
  await expect(async () => {
    if (await look.isVisible()) await page.keyboard.press('Escape');
    await page.locator('.dc-ws-card-open', { hasText: 'Online store' }).focus();
    await page.keyboard.press('Space');
    await expect(related).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 30_000 });
  await expect(look.getByRole('img', { name: 'The whole of Online store' })).toBeVisible();
  await look.getByRole('button', { name: 'Versions' }).click();
  await expect(look.getByRole('complementary', { name: 'Saved versions' }).getByRole('button')).not.toHaveCount(0);
  await shot(page, 'library-quick-look');
  await page.keyboard.press('Escape');
  await page.setViewportSize(VIEWPORT);
}

/**
 * The Focus menu while presenting (`flows-and-presentation.md`): an online store with a flow that
 * leaves half of it out, told in Isolation, so the picture shows the choice and what it does.
 */
async function focusScreenshots(page: Page) {
  await page.setViewportSize({ width: 1200, height: 720 });
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'online-store.draftcanvas',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(storeWithFlows())),
  });
  await expect(page.locator('.dc-editor')).toBeVisible();
  await presentButton(page).click();
  await page.getByRole('menuitemradio', { name: 'Place an order' }).click();
  await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();
  await page.waitForTimeout(1300); // the opening draws itself in before it takes a key
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await cameraAtRest(page);
  await page.getByRole('button', { name: 'Focus: Spotlight' }).click();
  await page.getByRole('menuitemradio', { name: 'Isolation' }).click();
  // Opened again on the choice just made.
  await page.getByRole('button', { name: 'Focus: Isolation' }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Isolation' })).toBeVisible();
  await shot(page, 'present-focus');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.setViewportSize(VIEWPORT);
}

/**
 * Waits until the first reading is kept as what was reviewed (the device's baseline, in IndexedDB).
 * Nothing on the page says so, and a second reading brought in before it would be the first one.
 */
async function baselineKept(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      new Promise<boolean>((resolve) => {
        const opening = indexedDB.open('draft-canvas-sources');
        opening.onerror = () => resolve(false);
        opening.onsuccess = () => {
          const db = opening.result;
          if (!db.objectStoreNames.contains('baselines')) {
            db.close();
            resolve(false);
            return;
          }
          const count = db.transaction('baselines').objectStore('baselines').count();
          count.onsuccess = () => (db.close(), resolve(count.result > 0));
          count.onerror = () => (db.close(), resolve(false));
        };
      }),
  );
}

/**
 * A diagram drawn from a source, and the source read again (`e2e/fixtures/living/online-store/`: a
 * small Spring Boot store of three applications, read by `draftcanvas discover` before and after
 * shipping gained a database of its own). The rows named are ticked in the first reading and added;
 * the second reading is then compared with it. A reading is brought in as a snapshot file: a folder
 * picker cannot be driven from a script.
 */
async function drawnFromSource(page: Page, first: string, stores: RegExp[], second: string) {
  const reading = (name: string) => join(REPO_ROOT, 'e2e/fixtures/living/online-store', name);
  await page.goto(URL);
  await page.getByRole('button', { name: START_BUTTON }).first().click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  const title = page.getByLabel('Diagram title');
  await title.fill('Online store');
  await title.blur();
  await page.mouse.click(40, 560);
  await palette(page, 'Connect a source');
  const panel = page.locator('.dc-sources');
  await expect(panel).toBeVisible();
  await panel.locator('input[type="file"]').first().setInputFiles(reading(first));
  const row = (group: string, name: RegExp) => panel.getByRole('region', { name: group }).getByRole('treeitem', { name }).first().getByRole('checkbox').first();
  for (const name of [/^orders, application/, /^payments, application/, /^shipping, application/]) await row('Applications', name).check();
  for (const name of stores) await row('Stores', name).check();
  await panel.getByRole('button', { name: 'Add to the diagram' }).click();
  await page.locator('.dc-sources-bar').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('.dc-node')).toHaveCount(3 + stores.length);
  await expect(panel).toBeVisible();
  // The first reading becomes what was reviewed; the second is compared with it.
  await baselineKept(page);
  await panel.locator('.dc-sources-block input[type="file"]').first().setInputFiles(reading(second));
  await expect(page.getByRole('button', { name: /\d to review/ })).toBeVisible();
  return panel;
}

/** Scrolls the canvas sideways, as two fingers on a trackpad would, until a shape's left edge is at `x`. */
async function panShapeTo(page: Page, shape: Locator, x: number) {
  await page.mouse.move(820, 330);
  for (let turn = 0; turn < 60; turn += 1) {
    const off = (await box(shape)).x - x;
    if (Math.abs(off) < 4) break;
    await page.mouse.wheel(Math.sign(off) * Math.min(120, Math.max(8, Math.abs(off))), 0);
    await page.waitForTimeout(60);
  }
  await cameraAtRest(page);
}

/**
 * The Evidence lens over a diagram drawn from a source that has since changed: every shape marked
 * with what it cites, and the one store the newer reading no longer has.
 */
async function evidenceLensScreenshots(page: Page) {
  const panel = await drawnFromSource(page, 'current.json', [/^orders-db/, /^payments-db/, /^shipping-db/], 'reviewed.json');
  await panel.getByRole('button', { name: 'Evidence lens' }).click();
  await expect(page.getByRole('region', { name: 'Evidence lens' })).toBeVisible();
  // The card opens in the bottom-left corner: the diagram is moved clear of where it will be.
  await panShapeTo(page, exampleShape(page, 'shipping'), 450);
  await page.getByRole('button', { name: /shipping-db: Not found/ }).click();
  await page.mouse.move(40, 300);
  await shot(page, 'sources-evidence-lens');
}

/** A proposed change in an online store: two parts and a connector marked, and what Checks says. */
async function proposedScreenshots(page: Page) {
  const part = (id: string, type: string, text: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({ id, type, text, x, y, width: 180, height: 84, z: 0, ...extra });
  const line = (id: string, source: string, target: string, semantic: string) => ({ id, source, target, semantic, semanticsOrigin: 'explicit', directed: true, routing: 'orthogonal' });
  const document = {
    format: 'draft-canvas',
    version: 39,
    metadata: { id: 'docs-proposed', title: 'Online store', createdAt: 1, updatedAt: 1 },
    nodes: [
      part('web', 'service', 'Storefront', 0, 0),
      part('orders', 'service', 'Orders', 320, 0),
      part('stock', 'service', 'Stock', 640, 0),
      part('events', 'queue', 'order-events', 320, 220, { queueKind: 'queue', height: 48 }),
      part('pricing', 'service', 'Pricing', 640, 220),
      // Up and to the right, clear of the Checks list that opens in the bottom corner.
      part('tax', 'service', 'Tax rules', 960, 0),
    ],
    edges: [
      line('e1', 'web', 'orders', 'http'),
      line('e2', 'orders', 'stock', 'calls'),
      line('e3', 'orders', 'events', 'publishes'),
      line('e4', 'orders', 'pricing', 'calls'),
      line('e5', 'pricing', 'tax', 'calls'),
    ],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: {},
  };
  const input = page.locator('input[type="file"]').first();
  await input.waitFor({ state: 'attached' });
  await input.setInputFiles({ name: 'online-store.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(document)) });
  await expect(page.locator('.dc-editor')).toBeVisible();
  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"] .dc-node`);
  // Pricing from its Details, Tax rules from ⌘K: the connectors to them are proposed with them.
  await node('pricing').click();
  await page.locator('.dc-element-inspector').getByRole('button', { name: 'Details' }).click();
  await page.getByRole('button', { name: 'Status: Existing' }).click();
  await page.getByRole('option', { name: 'Proposed' }).click();
  await expect(node('pricing')).toContainText('PROPOSED');
  await page.keyboard.press('Escape');
  await node('tax').click();
  await palette(page, 'Mark as proposed');
  await expect(node('tax')).toContainText('PROPOSED');
  await page.keyboard.press('Escape');
  await palette(page, 'Check this diagram');
  await expect(page.getByRole('complementary', { name: 'Checks' })).toContainText('Proposed');
  await page.mouse.click(40, 300);
  await shot(page, 'proposed-change');
}

/** A diagram brought in as a file from Home, the way a person opens one they were sent. */
async function openDocument(page: Page, document: unknown, name: string) {
  await page.goto(URL);
  const input = page.locator('input[type="file"]').first();
  await input.waitFor({ state: 'attached' });
  await input.setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(document)) });
  await expect(page.locator('.dc-editor')).toBeVisible();
  await cameraAtRest(page);
}

const storePart = (id: string, type: string, text: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({ id, type, text, x, y, width: 180, height: 84, z: 0, ...extra });
const storeLine = (id: string, source: string, target: string, semantic: string) => ({ id, source, target, semantic, semanticsOrigin: 'explicit', directed: true, routing: 'orthogonal' });

/** The picture **Save an image** gives, for a guide that shows shapes and not the editor round them. */
async function exported(page: Page, name: string) {
  await page.keyboard.press('Control+Shift+e');
  const dialog = page.getByRole('dialog');
  await dialog.locator('[data-mode="image"]').click();
  await dialog.locator('[data-value="png"]').click();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export PNG' }).click();
  await (await download).saveAs(join(OUT, `${name}.png`));
  log(`  ${name}.png`);
}

/** Shapes on their own and in use (`shapes-and-connectors.md`), as an exported picture shows them. */
async function shapesScreenshots(page: Page) {
  const file = (id: string, nodes: unknown[], edges: unknown[] = []) => ({
    format: 'draft-canvas',
    version: 43,
    metadata: { id, title: 'Shapes', createdAt: 1, updatedAt: 1 },
    nodes,
    edges,
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: {},
  });
  const glyph = (id: string, type: string, text: string, x: number, y: number, extra: Record<string, unknown>) =>
    storePart(id, type, text, x, y, { width: 120, height: 114, ...extra });
  /** A line into or out of the Internet, which says nothing of its own. */
  const onTheWay = (id: string, source: string, target: string) => ({ id, source, target, directed: true, routing: 'orthogonal' });
  const row = (type: string, field: string, kinds: [kind: string, name: string][], height: number) =>
    kinds.map(([kind, name], at) => glyph(kind, type, name, at * 156, 0, { [field]: kind, height }));

  await openDocument(page, file('docs-service-kinds', row('service', 'serviceKind', [
    ['internet', 'Internet'], ['web-app', 'Storefront'], ['mobile-app', 'Store app'], ['firewall', 'Edge firewall'],
    ['gateway', 'API gateway'], ['load-balancer', 'Load balancer'], ['server', 'Files host'], ['function', 'Resize image'],
  ], 114)), 'service-kinds.draftcanvas');
  await exported(page, 'service-kinds');

  await openDocument(page, file('docs-artifact-kinds', row('artifact', 'artifactKind', [
    ['file', 'orders.csv'], ['config', 'app.yaml'], ['secret', 'Stripe API key'], ['certificate', 'TLS certificate'],
    ['package', 'orders-sdk'], ['schema', 'OrderPlaced'], ['policy', 'payments-role'], ['model', 'recommender'],
  ], 104)), 'artifact-kinds.draftcanvas');
  await exported(page, 'artifact-kinds');

  await openDocument(page, file('docs-shapes-by-name', [
    glyph('shopper', 'actor', 'Shopper', 0, 254, { height: 92, actorKind: 'human', actorFrame: 'borderless' }),
    glyph('storefront', 'service', 'Storefront', 220, 261, { serviceKind: 'web-app', technology: 'React' }),
    glyph('app', 'service', 'Store app', 220, 501, { serviceKind: 'mobile-app' }),
    glyph('internet', 'service', 'Internet', 420, 261, { serviceKind: 'internet' }),
    glyph('firewall', 'service', 'Edge firewall', 620, 261, { serviceKind: 'firewall' }),
    glyph('balancer', 'service', 'Load balancer', 850, 261, { serviceKind: 'load-balancer', technology: 'NGINX' }),
    glyph('api', 'service', 'Orders API', 1070, 261, { serviceKind: 'api', technology: 'Spring Boot', replicas: 3 }),
    glyph('orders', 'database', 'Orders', 1300, 261, { databaseKind: 'sql', technology: 'PostgreSQL' }),
    glyph('certificate', 'artifact', 'TLS certificate', 850, 55, { height: 104, artifactKind: 'certificate' }),
    glyph('config', 'artifact', 'app.yaml', 1070, 55, { height: 104, artifactKind: 'config' }),
    glyph('receipts', 'database', 'Receipts', 1070, 501, { databaseKind: 'object-storage' }),
    glyph('email', 'service', 'Email receipt', 1300, 501, { serviceKind: 'function' }),
  ], [
    storeLine('shopper-storefront', 'shopper', 'storefront', 'uses'),
    storeLine('shopper-app', 'shopper', 'app', 'uses'),
    onTheWay('storefront-internet', 'storefront', 'internet'),
    onTheWay('app-internet', 'app', 'internet'),
    onTheWay('internet-firewall', 'internet', 'firewall'),
    storeLine('firewall-balancer', 'firewall', 'balancer', 'routes'),
    storeLine('balancer-api', 'balancer', 'api', 'routes'),
    storeLine('api-orders', 'api', 'orders', 'readsWrites'),
    storeLine('balancer-certificate', 'balancer', 'certificate', 'reads'),
    storeLine('api-config', 'api', 'config', 'reads'),
    storeLine('api-receipts', 'api', 'receipts', 'writes'),
    storeLine('receipts-email', 'receipts', 'email', 'triggers'),
  ]), 'shapes-by-name.draftcanvas');
  await exported(page, 'shapes-by-name');
}

/** A payments view with its messaging cluster collapsed, then with its security zones shown (`shapes-and-connectors.md`). */
async function boundariesScreenshots(page: Page) {
  const zone = (value: string) => ({ classifications: { 'Security zone': value } });
  const service = (id: string, text: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
    storePart(id, 'service', text, x, y, { width: 176, height: 68, serviceKind: 'generic', parentId: 'vpc', ...extra });
  const pictured = (id: string, type: string, text: string, x: number, y: number, extra: Record<string, unknown>) =>
    storePart(id, type, text, x, y, { width: 120, height: 114, parentId: 'vpc', ...extra });
  const topic = (text: string, x: number, y: number, value: string) =>
    storePart(text, 'queue', text, x, y, { width: 140, height: 92, queueKind: 'stream', parentId: 'msk', ...zone(value) });
  await openDocument(page, {
    format: 'draft-canvas',
    version: 45,
    metadata: { id: 'docs-boundaries', title: 'Harbor payments', createdAt: 1, updatedAt: 1 },
    nodes: [
      storePart('vpc', 'group', 'Harbor VPC', 0, 0, { width: 1180, height: 470, z: -2, boundaryPreset: 'network', accent: 'teal' }),
      pictured('vault', 'database', 'Card Vault', 50, 76, { databaseKind: 'sql', technology: 'PostgreSQL', ...zone('CDE') }),
      service('payments', 'Payments API', 290, 87, { technology: 'Spring Boot', ...zone('CDE') }),
      service('checkout', 'Checkout API', 290, 303, { technology: 'Spring Boot', ...zone('NCDE') }),
      storePart('msk', 'group', 'Amazon MSK', 640, 76, { width: 372, height: 290, z: -1, boundaryPreset: 'cluster', technology: 'Amazon MSK', replicas: 3, accent: 'violet', parentId: 'vpc' }),
      topic('payment.authorized', 670, 124, 'CDE'),
      topic('payment.captured', 842, 124, 'CDE'),
      topic('order.placed', 670, 244, 'NCDE'),
      topic('ledger.changes', 842, 244, 'CDE'),
      pictured('settlement', 'service', 'Settlement', 1030, 60, { serviceKind: 'worker', ...zone('CDE') }),
      pictured('notifications', 'service', 'Notifications', 1030, 190, { serviceKind: 'worker', ...zone('NCDE') }),
      pictured('search', 'service', 'Search Indexer', 1030, 320, { serviceKind: 'worker' }),
    ],
    edges: [
      storeLine('payments-vault', 'payments', 'vault', 'readsWrites'),
      storeLine('checkout-payments', 'checkout', 'payments', 'calls'),
      storeLine('payments-authorized', 'payments', 'payment.authorized', 'publishes'),
      storeLine('payments-captured', 'payments', 'payment.captured', 'publishes'),
      storeLine('checkout-placed', 'checkout', 'order.placed', 'publishes'),
      storeLine('captured-settlement', 'payment.captured', 'settlement', 'delivers'),
      storeLine('placed-notifications', 'order.placed', 'notifications', 'delivers'),
      storeLine('changes-search', 'ledger.changes', 'search', 'delivers'),
    ],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: {},
  }, 'harbor-payments.draftcanvas');

  await page.locator('.react-flow__node', { has: page.locator('[data-type="group"]', { hasText: 'Amazon MSK' }) }).hover();
  await page.getByRole('button', { name: 'Collapse Amazon MSK' }).click();
  await expect(page.getByRole('button', { name: 'Expand Amazon MSK' })).toBeVisible();
  await page.keyboard.press('Shift+Digit1');
  await cameraAtRest(page);
  await exported(page, 'boundary-collapsed');

  // Empty canvas: nothing selected, pointed at or in focus, so the picture is of the diagram and its legend.
  await page.mouse.click(600, 90);
  await palette(page, 'Show classifications');
  await expect(page.getByRole('region', { name: 'Classifications' })).toBeVisible();
  await shot(page, 'classifications');
}

/**
 * The Checks list on its own (`checking-a-diagram.md`): an online store whose drawing has three
 * things to say, and nothing proposed in it.
 */
async function checksScreenshots(page: Page) {
  await openDocument(page, {
    format: 'draft-canvas',
    version: 39,
    metadata: { id: 'docs-checks', title: 'Online store', createdAt: 1, updatedAt: 1 },
    nodes: [
      storePart('web', 'service', 'Storefront', 0, 0),
      storePart('orders', 'service', 'Orders', 320, 0),
      storePart('billing', 'service', 'Billing', 640, 0),
      storePart('db', 'database', 'Orders DB', 322, 240, { width: 176 }),
      storePart('events', 'queue', 'order-events', 0, 258, { queueKind: 'queue', height: 48 }),
    ],
    edges: [
      storeLine('e1', 'web', 'orders', 'http'),
      // Each calls the other: a loop. Both write one database, and nothing consumes the queue.
      storeLine('e2', 'orders', 'billing', 'calls'),
      storeLine('e3', 'billing', 'orders', 'calls'),
      storeLine('e4', 'orders', 'db', 'writes'),
      storeLine('e5', 'billing', 'db', 'writes'),
      storeLine('e6', 'orders', 'events', 'publishes'),
    ],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: {},
  }, 'online-store.draftcanvas');
  await page.mouse.click(40, 300);
  await palette(page, 'Check this diagram');
  const checks = page.getByRole('complementary', { name: 'Checks' });
  await expect(checks).toBeVisible();
  // The list as it reads with nothing proposed: no line about it, and no box to tick.
  await expect(checks.getByRole('checkbox', { name: 'Include proposed' })).toHaveCount(0);
  await page.mouse.move(40, 300);
  await shot(page, 'checks-list');
}

/**
 * An open point being talked over where it is (`collaborating.md`): one reply that came with the
 * file, and one written here, which is the one that offers Edit and Delete.
 */
async function repliesScreenshots(page: Page) {
  await openDocument(page, {
    format: 'draft-canvas',
    version: 39,
    metadata: { id: 'docs-replies', title: 'Online store', createdAt: 1, updatedAt: 1 },
    nodes: [
      storePart('web', 'service', 'Storefront', 0, 0),
      storePart('orders', 'service', 'Orders', 320, 0),
      // Far enough from Orders for the point's card to open between them, over neither.
      storePart('payments', 'service', 'Payment provider', 820, 0, { serviceKind: 'external' }),
    ],
    edges: [storeLine('e1', 'web', 'orders', 'http'), storeLine('e2', 'orders', 'payments', 'calls')],
    openPoints: [{
      id: 'op_retries', kind: 'awaiting', context: 'Who retries when the provider times out?',
      targets: [{ kind: 'node', id: 'payments' }],
      replies: [{ id: 'rp_sam_1', by: 'Sam', text: 'Orders does, three times, then it parks the order.', at: Date.now() - 26 * 60 * 60 * 1000 }],
    }],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: {},
  }, 'online-store.draftcanvas');
  await page.mouse.click(40, 300);
  await page.locator('.dc-open-point-marker').first().click();
  const reply = page.getByRole('textbox', { name: 'Reply to this point' });
  await reply.fill('Then the timeout belongs in this diagram. Adding it to the connector.');
  await reply.press('Enter');
  await expect(page.locator('.dc-open-point-reply')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Edit reply' })).toBeVisible();
  await page.mouse.move(40, 300);
  await shot(page, 'open-point-replies');
}

/**
 * One thing in two views (`depth.md`): Orders, drawn in the overview, picked up with "Draw this in
 * another view…" and put down inside the Storefront, where it wears the mark of a shared drawing.
 */
async function sameThingScreenshots(page: Page) {
  await openDocument(page, twoViewStore(), 'online-store.draftcanvas');
  const shape = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  const inHand = page.locator('.dc-junction-placing');
  await shape('orders').locator('.dc-node').click();
  await palette(page, 'Draw this in another view');
  await expect(inHand).toContainText('Go to the view where Orders should also appear');
  // In its own view a click selects, which is how the way in is chosen.
  await shape('storefront').locator('.dc-node').click();
  await page.keyboard.press('Control+ArrowDown');
  await expect(shape('catalog')).toBeVisible();
  await expect(inHand).toContainText('Click to place Orders here');
  await cameraAtRest(page);
  const basket = await box(shape('basket'));
  const at = { x: basket.x + basket.width + 220, y: basket.y + basket.height / 2 };
  // Where it is about to go, with the bar saying what is in hand.
  await page.mouse.move(at.x, at.y);
  await shot(page, 'same-thing-placing');
  await page.mouse.click(at.x, at.y);
  await expect(inHand).toHaveCount(0);
  await expect(page.locator('.dc-node[data-same]')).toHaveCount(1);
  // The new drawing is selected: its mark, and the toolbar line saying where else the thing is.
  await expect(page.locator('.dc-element-inspector:not([data-closing="true"]) .dc-element-same')).toHaveText('Also drawn at the top level');
  await page.mouse.move(40, 300);
  await shot(page, 'same-thing-mark');
}

/**
 * A change from a connected source, reviewed on the canvas (`connected-sources.md`): the same store
 * and readings as the Evidence lens, with what the source reads now drawn over the diagram.
 */
async function reviewScreenshots(page: Page) {
  // Taller than the other pictures: the change, and the whole diagram beside it.
  await page.setViewportSize({ width: VIEWPORT.width, height: 760 });
  await drawnFromSource(page, 'reviewed.json', [/^orders-db/, /^payments-db/], 'current.json');
  await page.getByRole('button', { name: /1 to review/ }).click();
  const review = page.getByRole('region', { name: 'Review changes from source' });
  await expect(review).toBeVisible();
  await review.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Proposed', exact: true }).click();
  await cameraAtRest(page);
  // The review frames the change closely; stepped back, the diagram it belongs to is in the picture.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await palette(page, 'Zoom to 100%');
  await cameraAtRest(page);
  await panShapeTo(page, exampleShape(page, 'payments'), 120);
  await page.mouse.move(40, 300);
  await shot(page, 'sources-review');
  await page.setViewportSize(VIEWPORT);
}

/**
 * A connector's panel beside the connector it edits (`shapes-and-connectors.md`): a call between two
 * services with its operation and its reply, the panel clear of both ends.
 */
/**
 * Keys of your own (`keyboard-and-commands.md`): a command's row in ⌘K while it records a key, and
 * the shortcuts sheet with the chosen keys listed first. Run from the main walkthrough's keyboard
 * section too; either way it leaves the keys as it found them.
 */
async function chosenKeysShots(page: Page) {
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.type('tidy');
  await expect(page.getByRole('option', { selected: true })).toContainText('Tidy up');
  await page.keyboard.press('Tab');
  await expect(page.locator('.dc-key-recorder')).toBeVisible();
  await shotDialog(page, 'keys-recording');
  await page.keyboard.press('Alt+t');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('fit to view');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Alt+f');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+/');
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(sheet.getByRole('heading', { name: /Your keys/ })).toBeVisible();
  // The filter has focus as the sheet opens; the picture is of the list, not a focus ring.
  await sheet.getByLabel('Filter shortcuts').blur();
  await shotDialog(page, 'keys-yours');
  await sheet.getByRole('button', { name: 'Reset all' }).click();
  await sheet.getByRole('button', { name: /^Put all/ }).click();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
}

async function chosenKeysScreenshots(page: Page) {
  await page.getByRole('button', { name: START_BUTTON }).first().click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  await drop(page, 's', { x: 440, y: 300 }, 'Checkout');
  await drop(page, 'd', { x: 900, y: 300 }, 'Orders');
  await page.keyboard.press('Escape');
  await page.mouse.click(1000, 600);
  await chosenKeysShots(page);
}

async function connectorScreenshots(page: Page) {
  await page.getByRole('button', { name: START_BUTTON }).first().click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  // Clear of the canvas's corners, so the picture holds only the connector and its panel.
  await drop(page, 's', { x: 440, y: 180 }, 'Checkout');
  await drop(page, 's', { x: 900, y: 180 }, 'Customers');
  await connectNodes(page, 0, 1);
  await page.mouse.click(1000, 560);
  await clickConnector(page, 0, 1);
  const inspector = page.locator('.dc-edge-inspector');
  await expect(inspector).toBeVisible();
  await inspector.getByPlaceholder('Place order').fill('Validate customer');
  await inspector.getByRole('button', { name: 'Add reply' }).click();
  await inspector.getByPlaceholder('OK').fill('OK');
  await inspector.getByPlaceholder('OK').blur();
  await page.mouse.move(1000, 560);
  await page.waitForTimeout(600);
  // The connector and its panel together: the picture is of the panel keeping clear of the line.
  const boxes = [await box(page.locator('.dc-node').nth(0)), await box(page.locator('.dc-node').nth(1)), await box(inspector)];
  const left = Math.max(0, Math.min(...boxes.map((b) => b.x)) - 48);
  const top = Math.max(0, Math.min(...boxes.map((b) => b.y)) - 48);
  const right = Math.min(VIEWPORT.width, Math.max(...boxes.map((b) => b.x + b.width)) + 48);
  // Less under the panel than around it: the canvas's corner controls start just below.
  const bottom = Math.min(VIEWPORT.height, Math.max(...boxes.map((b) => b.y + b.height)) + 24);
  await shot(page, 'connector-panel', { x: left, y: top, width: right - left, height: bottom - top });
}

async function readerScreenshots(page: Page) {
  await page.setViewportSize({ width: VIEWPORT.width, height: 760 });
  for (const guided of [true, false]) {
    await page.goto(URL);
    await page.locator('input[type="file"]').setInputFiles({
      name: 'order-processing.draftcanvas', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(createReaderExample(guided))),
    });
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Share read-only link/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Export & share' });
    await dialog.getByRole('checkbox', { name: /Require a passphrase/ }).uncheck();
    await dialog.getByRole('button', { name: 'Copy share link', exact: true }).click();
    const link = dialog.getByRole('textbox', { name: 'Share link', exact: true });
    await expect(link).toBeVisible();
    await page.goto(await link.inputValue());
    await expect(page.locator('.dc-shared-reader')).toBeVisible();
    if (guided) {
      await page.getByRole('button', { name: 'Start walkthrough', exact: true }).click();
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await expect(page.locator('.dc-reader-position')).toHaveText('2 / 3');
    } else {
      await page.getByRole('button', { name: 'Attachments on Orders database', exact: true }).click();
    }
    await expect(page.locator('.dc-reader-attachment-card')).toBeVisible();
    // The share guide shows both palettes side by side, so the dark pair is kept under its own names.
    await shot(page, `${guided ? 'share-guided-reader' : 'share-focus-view'}${THEME === 'dark' ? '-dark' : ''}`);
    await page.getByRole('button', { name: 'Close shared diagram' }).click();
  }
}

/**
 * The viewer, as someone meets it with their own diagram on a phone: the diagram to every edge, one
 * bar, and a shape's details risen from the foot of the screen (`docs/guides/viewing.md`).
 */
async function viewerScreenshots(page: Page) {
  await page.setViewportSize({ width: VIEWPORT.width, height: 760 });
  await page.goto(URL);
  await page.locator('input[type="file"]').setInputFiles({
    name: 'order-processing.draftcanvas', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createReaderExample(true))),
  });
  await expect(page.locator('.dc-editor')).toBeVisible();
  // The window becomes a phone's: the same diagram, read.
  await page.setViewportSize({ width: 390, height: 760 });
  await expect(page.locator('.dc-editor.dc-shared-reader')).toBeVisible();
  await page.getByRole('button', { name: 'Fit diagram' }).click();
  await page.locator('.dc-node', { hasText: 'Fulfilment worker' }).first().click();
  await expect(page.getByRole('region', { name: 'Element details' })).toBeVisible();
  await shot(page, `viewer-phone${THEME === 'dark' ? '-dark' : ''}`);
  await page.setViewportSize({ width: VIEWPORT.width, height: VIEWPORT.height });
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  log(`${THEME} theme -> ${OUT}`);
  const stopRelay = await startRelay();
  // A server that never came up (its port taken, another dev server's lock) must not leave the
  // relay behind holding its port for the next run.
  const stop = await startServer().catch((error: unknown) => {
    stopRelay();
    throw error;
  });
  // Chromium hides this machine's addresses from WebRTC behind mDNS names; the two browsers of the
  // collaboration pictures connect over plain host addresses instead.
  const browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 2,
      colorScheme: THEME,
      acceptDownloads: true,
    });
    const page = await context.newPage();
    // History records after 5 s of quiet instead of 30, so its pictures need no long waits.
    if (process.argv.includes('--history-only') || process.argv.includes('--quick-look-only')) await page.addInitScript(() => localStorage.setItem('draft-canvas.history-idle', '5'));
    await page.goto(URL);

    if (process.argv.includes('--history-only')) {
      await historyScreenshots(page);
      return;
    }

    if (process.argv.includes('--quick-look-only')) {
      await quickLookScreenshots(page);
      return;
    }

    if (process.argv.includes('--focus-only')) {
      await focusScreenshots(page);
      return;
    }

    if (process.argv.includes('--across-only')) {
      await acrossScreenshots(page);
      return;
    }

    if (process.argv.includes('--example-only')) {
      await exampleScreenshots(page);
      return;
    }

    if (process.argv.includes('--sources-only')) {
      await sourcesScreenshots(page);
      return;
    }

    if (process.argv.includes('--lens-only')) {
      await evidenceLensScreenshots(page);
      return;
    }

    if (process.argv.includes('--proposed-only')) {
      await proposedScreenshots(page);
      return;
    }

    if (process.argv.includes('--checks-only')) {
      await checksScreenshots(page);
      return;
    }

    if (process.argv.includes('--replies-only')) {
      await repliesScreenshots(page);
      return;
    }

    if (process.argv.includes('--same-thing-only')) {
      await sameThingScreenshots(page);
      return;
    }

    if (process.argv.includes('--review-only')) {
      await reviewScreenshots(page);
      return;
    }

    if (process.argv.includes('--connector-only')) {
      await connectorScreenshots(page);
      return;
    }

    if (process.argv.includes('--shapes-only')) {
      await shapesScreenshots(page);
      return;
    }

    if (process.argv.includes('--boundaries-only')) {
      await boundariesScreenshots(page);
      return;
    }

    if (process.argv.includes('--reader-only')) {
      await readerScreenshots(page);
      return;
    }

    if (process.argv.includes('--viewer-only')) {
      await viewerScreenshots(page);
      return;
    }

    if (process.argv.includes('--keys-only')) {
      await chosenKeysScreenshots(page);
      return;
    }

    if (process.argv.includes('--outage-only')) {
      await outageScreenshots(page);
      return;
    }

    if (process.argv.includes('--junctions-only')) {
      await junctionScreenshots(page);
      return;
    }

    if (process.argv.includes('--sequence-only')) {
      await sequenceScreenshots(page);
      return;
    }

    if (process.argv.includes('--walk-only')) {
      await walkScreenshots(page);
      return;
    }

    if (process.argv.includes('--layout-only')) {
      await layoutScreenshots(page);
      return;
    }

    if (process.argv.includes('--appearance-only')) {
      await appearanceScreenshots(page);
      return;
    }

    if (process.argv.includes('--empty-canvas-only')) {
      await page.getByRole('button', { name: START_BUTTON }).click();
      await expect(page.locator('.dc-editor')).toBeVisible();
      await shot(page, 'empty-canvas');
      return;
    }
    if (process.argv.includes('--technology-only')) {
      await technologyScreenshots(page);
      return;
    }
    if (process.argv.includes('--rich-text-only')) {
      await richTextScreenshots(page);
      return;
    }
    if (process.argv.includes('--collab-only')) {
      await collabScreenshots(browser, page);
      return;
    }

    // ── Getting started ────────────────────────────────────────────────────────────────────
    log('getting started');
    await page.getByRole('button', { name: START_BUTTON }).first().click();
    await expect(page.locator('.dc-editor')).toBeVisible();
    await shot(page, 'empty-canvas');
    const title = page.getByLabel('Diagram title');
    await title.fill('Order processing');
    await title.blur();

    await drop(page, 's', { x: 200, y: 260 }, 'Orders API');
    await expect(page.locator('.dc-node')).toHaveCount(1);

    // Drag from the service's right-hand handle into empty space: the Quick Connect menu.
    const service = page.locator('.dc-node').first();
    await service.click();
    const handle = await box(service.locator('.dc-handle').nth(1));
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    // Far enough out for the connector's caption ("sends command to") to be read whole.
    await page.mouse.move(540, 260, { steps: 12 });
    await page.mouse.up();
    await page.getByRole('menuitem', { name: /Queue/ }).first().click();
    // A shape made from the drop menu opens ready to name, like any other new shape.
    await page.keyboard.type('orders');
    await page.keyboard.press('Enter');
    await expect(page.locator('.dc-node')).toHaveCount(2);
    await levelWith(page, 0, 1);

    // The ghost worker appears beside the selected queue; Tab takes it.
    await page.locator('.dc-node').nth(1).click();
    await expect(page.locator('.dc-ghost-node')).toHaveAttribute('data-type', 'service');
    await expect(page.locator('.dc-ghost-edges text')).toHaveText('consumed by');
    await page.keyboard.press('Tab');
    await expect(page.locator('.dc-node')).toHaveCount(3);
    await page.keyboard.press('Enter');
    await page.keyboard.type('Fulfilment worker');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await levelWith(page, 1, 2);
    await page.mouse.click(700, 560);
    // Captions are drawn above the lines (`.dc-edge-caption`), shortened only when there is no room:
    // the picture must show both whole.
    await expect(page.locator('.dc-edge-caption')).toHaveText(['sends command to', 'consumed by']);
    await shot(page, 'service-queue-worker');

    // A note, docked on the queue.
    await drop(page, 'n', { x: 420, y: 470 }, 'Buffers order bursts so the API stays fast');
    await page.keyboard.press('Escape');
    const note = page.locator('.dc-node[data-type="note"]').first();
    const noteBox = await box(note);
    const queueBox = await box(page.locator('.dc-node[data-type="queue"]').first());
    await page.mouse.move(noteBox.x + noteBox.width / 2, noteBox.y + 8);
    await page.mouse.down();
    await page.mouse.move(queueBox.x + queueBox.width / 2, queueBox.y + queueBox.height / 2, { steps: 20 });
    await page.waitForTimeout(1200); // held over the queue until it docks
    await page.mouse.up();
    await page.keyboard.press('Escape');
    await expect(page.locator('.dc-attachment-badge')).toHaveCount(1);

    // An open point: raised on the API in two clicks, then the list it can be picked up from.
    await page.locator('.dc-node').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Add open point…' }).click();
    await expect(page.locator('.dc-open-point-popover')).toBeVisible();
    await shot(page, 'open-point-raise');
    await page.getByRole('button', { name: 'Tentative' }).click();
    await page.keyboard.type('We think this call is asynchronous — the fulfilment team still has to confirm.');
    await page.keyboard.press('Escape');
    await page.mouse.click(700, 560);
    await page.locator('.dc-status-open-points').click();
    await expect(page.locator('.dc-open-points')).toBeVisible();
    await shot(page, 'open-point-review');
    await page.keyboard.press('Escape');

    // Two connectors become a flow.
    await clickConnector(page, 0, 1);
    const inspector = page.locator('.dc-edge-inspector');
    await inspector.getByRole('button', { name: /^Details/ }).click();
    await expect(inspector.getByRole('button', { name: 'Add to flow' })).toBeVisible();
    await inspector.getByRole('button', { name: 'Add to flow' }).click();
    // The flow's name field opens with its default selected, so typing replaces it.
    await page.keyboard.type('Place an order');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await page.locator('.dc-edge-caption', { hasText: 'consumed by' }).click({ force: true });
    await inspector.getByRole('button', { name: 'Add to Place an order' }).click();
    // Empty canvas, clear of the connector's popover and the shapes: deselect, leaving the Flows panel open.
    await page.mouse.click(800, 420);
    await expect(page.locator('.dc-edge-inspector')).toHaveCount(0);
    await shot(page, 'flows-panel');

    // Presenting: past the opening, to the first step once its signal has settled.
    await presentButton(page).click();
    await page.waitForTimeout(1300); // the opening draws itself in before it takes a key
    await page.keyboard.press('Space');
    await page.waitForTimeout(1400);
    await shot(page, 'presenting');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // Export.
    await page.setViewportSize({ ...VIEWPORT, height: 900 });
    await page.keyboard.press('Control+Shift+e');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('dialog').locator('[data-mode="document"]').click();
    await shotDialog(page, 'export-document');
    await page.getByRole('dialog').locator('[data-mode="docs"]').click();
    await expect(page.getByRole('dialog').getByLabel('Markdown for this picture')).toBeVisible();
    await shotDialog(page, 'export-docs');
    await page.getByRole('dialog').locator('[data-mode="share"]').click();
    await shotDialog(page, 'export-share');
    await page.keyboard.press('Escape');
    await page.setViewportSize(VIEWPORT);

    // ── Keyboard and the command palette ───────────────────────────────────────────────────
    log('keyboard');
    await page.locator(CANVAS).click({ position: { x: 700, y: 520 } });
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog')).toBeVisible();
    // What it opens on, before anything is typed: a drawn view with nothing selected.
    await shotDialog(page, 'command-palette-suggestions');
    await page.keyboard.type('queue');
    await shotDialog(page, 'command-palette');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+/');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await chosenKeysShots(page);

    // ── Depth ──────────────────────────────────────────────────────────────────────────────
    log('depth');
    await page.getByRole('button', { name: /Back to your diagrams/ }).click();
    await openGallery(page);
    await page.getByRole('button', { name: START_BUTTON }).first().click();
    await expect(page.locator('.dc-editor')).toBeVisible();
    const title2 = page.getByLabel('Diagram title');
    await title2.fill('Shop overview');
    await title2.blur();
    await drop(page, 'a', { x: 120, y: 260 }, 'Customer');
    await drop(page, 's', { x: 440, y: 260 }, 'Shop');
    await drop(page, 's', { x: 780, y: 260 }, 'Payment provider');
    await connectNodes(page, 0, 1);
    await connectNodes(page, 1, 2);
    await page.mouse.click(600, 500);
    await shot(page, 'depth-overview');

    await page.locator('.dc-node').nth(1).click();
    await page.keyboard.press('Control+ArrowDown');
    await expect(page.getByText('What runs inside Shop?')).toBeVisible();
    await drop(page, 's', { x: 200, y: 260 }, 'Shop API');
    await drop(page, 'd', { x: 620, y: 260 }, 'Orders DB');
    await connectNodes(page, 0, 1);
    await page.mouse.click(200, 520);
    await page.getByRole('navigation', { name: 'Depth' }).hover();
    await shot(page, 'depth-map');
    await page.mouse.move(700, 450);

    await page.keyboard.press('Control+k');
    await page.keyboard.type('View level');
    await page.keyboard.press('Enter');
    await expect(page.getByText('This view shows')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+ArrowUp');

    // ── The Library ────────────────────────────────────────────────────────────────────────
    log('library');
    await page.getByRole('button', { name: /Back to your diagrams/ }).click();
    await openGallery(page);
    await expect(page.getByText('Order processing')).toBeVisible();

    // Architecture examples are not captured here: each starter's picture lives beside it in the
    // starters gallery (github.com/acltabontabon/draft-canvas-starters), drawn by
    // `scripts/starters/render.ts`, and the getting-started guide links there.

    await technologyScreenshots(page);
    log('rich text');
    await page.getByRole('button', { name: /Back to your diagrams/ }).click();
    await openGallery(page);
    await richTextScreenshots(page);
    await page.getByRole('button', { name: /Back to your diagrams/ }).click();
    await openGallery(page);
    await sequenceScreenshots(page);
    await page.getByRole('button', { name: /Back to your diagrams/ }).click();
    await openGallery(page);
    await collabScreenshots(browser, page);
    await context.close();
  } finally {
    await browser.close();
    await stop();
    stopRelay();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
