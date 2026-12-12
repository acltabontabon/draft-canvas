import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { buildsReady, serveBuilds, type ServedBuild } from './servedBuild';
import { consistent, isV1Body, snapshot } from '../v1Storage';

/**
 * The 2.0 upgrade fence with the real thing on both sides: released 1.x builds, made from their
 * tags, open in tabs while the origin starts serving this build. What must hold:
 *  - once 2.x has opened storage at v5, nothing a 1.x tab does reaches it: a pending autosave, a
 *    "keep mine" (which saves past every stamp check), a new tab;
 *  - a 1.x tab's unsaved edits come back on reload as a conflict, with Keep both first;
 *  - a tab with no handler for an upgrade (v1.1.0) makes 2.x wait and say why, then 2.x continues;
 *  - no tab reloads itself in a loop, whichever state the service worker is in.
 *
 * Build first: `node scripts/fence-builds.mjs` (or `npm run e2e:fence`, which does).
 */

const PORT = Number(process.env.FENCE_PORT ?? 5293);
let served: ServedBuild;

test.beforeAll(async () => {
  test.skip(!buildsReady(['v1.1.0', 'v1.9.4', 'v1.22.1', 'current']), 'run node scripts/fence-builds.mjs first');
  served = await serveBuilds(PORT);
});

test.afterAll(async () => {
  await served?.close();
});

const diagram = (id: string, title: string) => ({
  format: 'draft-canvas',
  version: 10,
  metadata: { id, title, createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000 },
  nodes: [
    { id: 'a', type: 'service', x: 100, y: 100, width: 160, height: 70, z: 0, text: 'Orders' },
    { id: 'b', type: 'service', x: 420, y: 100, width: 160, height: 70, z: 0, text: 'Payments' },
  ],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  settings: { showSequence: true, grid: 'dots' },
});

/** Imports a diagram through the build's own Import, so the row is written by that build. */
async function importDiagram(page: Page, id: string, title: string) {
  await page.locator('input[type="file"]').first().setInputFiles({
    name: `${id}.draftcanvas`,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(diagram(id, title))),
  });
  await expect(page.locator('.dc-editor')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.dc-save')).toContainText(/Saved/, { timeout: 15_000 });
}

/**
 * A 1.x tab on the origin, running the given release. `controlled`: visited before, so its worker is
 * installed and answers the tab (a first visit is not controlled: 1.x never claims clients) — what
 * the tabs of anyone who has used Draft Canvas look like.
 */
async function openRelease(context: BrowserContext, release: string, path = '/', { controlled = false } = {}): Promise<Page> {
  served.use(release);
  const page = await context.newPage();
  await page.goto(`${served.origin}${path}`);
  if (controlled) {
    expect(await workerActive(page)).toBe(true);
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  }
  return page;
}

/**
 * A 2.x tab. The query keeps the navigation out of a 1.x worker's precache, which only answers `/`:
 * the same request a person's first visit after the deploy, or a hard reload, makes.
 */
async function openCurrent(context: BrowserContext, hash = ''): Promise<Page> {
  served.use('current');
  const page = await context.newPage();
  await page.goto(`${served.origin}/?after-deploy${hash}`);
  return page;
}

async function storageOpen(page: Page) {
  await expect(page.locator('.dc-home, .dc-library-item, .dc-editor').first()).toBeVisible({ timeout: 30_000 });
}

async function databaseVersion(page: Page): Promise<number> {
  return page.evaluate(async () => (await indexedDB.databases()).find((database) => database.name === 'draft-canvas')?.version ?? 0);
}

/** Navigations of the page's own frame from now on: a reload loop shows here. */
function countNavigations(page: Page): () => number {
  let count = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) count += 1;
  });
  return () => count;
}

async function workerActive(page: Page, timeout = 20_000): Promise<boolean> {
  try {
    await expect
      .poll(() => page.evaluate(async () => !!(await navigator.serviceWorker?.getRegistration())?.active), { timeout })
      .toBe(true);
    return true;
  } catch {
    return false;
  }
}

test('v1.22.1: a pending autosave and a "keep mine" write nothing once 2.x has fenced storage', async ({ context }) => {
  const mine = await openRelease(context, 'v1.22.1');
  await importDiagram(mine, 'fenced', 'Fenced');
  const theirs = await openRelease(context, 'v1.22.1', '/#doc=fenced');
  await expect(theirs.locator('.dc-editor')).toBeVisible();

  // `theirs` saves a rename; `mine` then edits and is asked which copy to keep.
  await theirs.getByLabel('Diagram title').fill('Renamed in the other tab');
  await theirs.getByLabel('Diagram title').blur();
  await expect(theirs.locator('.dc-save')).toContainText('Saved', { timeout: 15_000 });
  await mine.getByLabel('Diagram title').fill('Mine');
  await mine.getByLabel('Diagram title').blur();
  const keepMine = mine.locator('.dc-save-conflict').getByRole('button', { name: 'Keep mine' });
  await expect(keepMine).toBeVisible({ timeout: 15_000 });

  // And `theirs` has an autosave still waiting to be written when the fence goes up.
  await theirs.clock.install();
  await theirs.clock.pauseAt(Date.now() + 60_000);
  await theirs.getByLabel('Diagram title').fill('Pending in 1.x');

  const current = await openCurrent(context);
  await storageOpen(current);
  expect(await databaseVersion(current)).toBe(5);
  const fenced = await snapshot(current);
  const body = fenced.bodies['fenced']!;
  expect(body).toContain('Renamed in the other tab');

  // Both 1.x tabs were told; neither can write.
  await expect(theirs.getByText('can’t save any more').first()).toBeVisible({ timeout: 15_000 });
  await theirs.clock.resume();
  await keepMine.click();
  await mine.waitForTimeout(3000);
  await theirs.waitForTimeout(1000);
  const after = await snapshot(current);
  expect(after.bodies['fenced']).toBe(body);
  expect(after.version).toBe(5);

  // A new 1.x tab is refused the database outright: it writes nothing either.
  const late = await openRelease(context, 'v1.22.1', '/?late-1x');
  await late.waitForTimeout(3000);
  expect((await snapshot(current)).bodies['fenced']).toBe(body);
});

test('v1.22.1: a reload brings a fenced tab’s unsaved edits back as a conflict, with Keep both first', async ({ context }) => {
  const old = await openRelease(context, 'v1.22.1', '/', { controlled: true });
  await importDiagram(old, 'reloaded', 'Reloaded');

  // 2.x opens the same diagram and edits it: the 1.x row is kept, and the stamp moves on.
  const before = (await snapshot(old)).bodies['reloaded']!;
  const current = await openCurrent(context, '#doc=reloaded');
  await expect(current.locator('.dc-editor')).toBeVisible({ timeout: 30_000 });
  await current.getByLabel('Diagram title').fill('Edited in 2.x');
  await current.getByLabel('Diagram title').blur();
  await expect(current.locator('.dc-save')).toContainText('Saved locally', { timeout: 15_000 });
  const edited = await snapshot(current);
  expect(consistent(before, edited, 'reloaded')).toBe(true);
  expect(edited.originals).toHaveLength(1);

  // The fenced 1.x tab is still on screen with the diagram. An edit there can't be saved any more;
  // it waits in memory, and the page keeps it as it leaves.
  await expect(old.getByText('can’t save any more').first()).toBeVisible({ timeout: 15_000 });
  await old.getByLabel('Diagram title').fill('Unsaved in 1.x');
  await old.getByLabel('Diagram title').blur();
  await expect(old.locator('.dc-save')).toContainText(/not saved|Couldn’t save/, { timeout: 15_000 });

  // It reloads into this build (its worker took over), and the edits come back as a conflict.
  await old.reload();
  await expect(old.locator('.dc-editor')).toBeVisible({ timeout: 30_000 });
  const choices = old.locator('.dc-save-conflict');
  await expect(choices).toBeVisible({ timeout: 15_000 });
  await expect(choices.getByRole('button').first()).toHaveText('Keep both');
  expect((await snapshot(old)).bodies['reloaded']).toBe(edited.bodies['reloaded']);
  await choices.getByRole('button', { name: 'Keep both' }).click();
  await expect(old.getByLabel('Diagram title')).toHaveValue('Unsaved in 1.x copy');
  await expect(old.locator('.dc-save')).toContainText('Saved locally', { timeout: 15_000 });
  const kept = await snapshot(old);
  expect(kept.bodies['reloaded']).toBe(edited.bodies['reloaded']);
  expect(Object.keys(kept.bodies)).toHaveLength(2);
});

/**
 * The two pre-1.10 cases run with service workers blocked: a 1.1.0 or 1.9.4 worker answers every
 * navigation from its own copy (`navigateFallback`), so a 2.x tab beside a 1.x one is a hard reload,
 * which Playwright cannot do in every engine. Blocking workers gives the same uncontrolled 2.x tab.
 */
test.describe('before 1.10', () => {
  test.use({ serviceWorkers: 'block' });

test('v1.9.4 lets go at once: 2.x does not wait, and the 1.9.4 tab writes nothing more', async ({ context }) => {
  // v1.9.4 has the handler (since v1.2.0): it closes its connection and says it can't save.
  const recent = await openRelease(context, 'v1.9.4');
  await importDiagram(recent, 'from-194', 'From 1.9.4');
  const beforeRecent = (await snapshot(recent)).bodies['from-194']!;
  expect(JSON.parse(beforeRecent)).toHaveProperty('ciphertext');
  const first = await openCurrent(context);
  await storageOpen(first);
  expect(await databaseVersion(first)).toBe(5);
  await expect(first.getByText('running an older version')).toHaveCount(0);
  await recent.getByLabel(/title/i).first().fill('Too late');
  await recent.waitForTimeout(2500);
  expect((await snapshot(first)).bodies['from-194']).toBe(beforeRecent);
  await first.close();
  await recent.close();
});


test('v1.1.0 holds storage open: 2.x waits, says why, and continues on its own once that tab closes', async ({ context }) => {
  const oldest = await openRelease(context, 'v1.1.0');
  await importDiagram(oldest, 'from-110', 'From 1.1.0');
  const before = (await snapshot(oldest)).bodies['from-110']!;
  expect(JSON.parse(before)).toHaveProperty('ciphertext');

  const current = await openCurrent(context);
  await expect(current.getByText('Draft Canvas is open in another tab running an older version. Switch to that tab and export or save your work there, then close it. This tab will continue on its own.')).toBeVisible({ timeout: 20_000 });
  await current.screenshot({ path: test.info().outputPath('blocked-by-older-tab.png') });
  await oldest.close();
  await storageOpen(current);
  expect(await databaseVersion(current)).toBe(5);

  // The real 1.1.0 row is encrypted; the first 2.x edit keeps exactly that ciphertext.
  await current.goto(`${served.origin}/?after-deploy#doc=from-110`);
  await expect(current.locator('.dc-editor')).toBeVisible({ timeout: 30_000 });
  await current.getByLabel('Diagram title').fill('Edited in 2.x');
  await current.getByLabel('Diagram title').blur();
  await expect(current.locator('.dc-save')).toContainText('Saved locally', { timeout: 15_000 });
  const after = await snapshot(current);
  expect(isV1Body(after.bodies['from-110'])).toBe(false);
  expect(after.originals).toHaveLength(1);
  expect(after.originals[0]!.row).toBe(before);
});
});

test('no reload loop: v1.22.1 tabs are told, not reloaded, through waiting, uncontrolled and offline states', async ({ context, browserName }) => {
  const old = await openRelease(context, 'v1.22.1', '/', { controlled: true });
  await importDiagram(old, 'looping', 'Looping');
  const oldNavigations = countNavigations(old);

  // The deploy. The 1.x worker finds this build's and installs it: it waits behind the 1.x tab.
  served.use('current');
  await old.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update());
  await expect
    .poll(() => old.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting), { timeout: 30_000 })
    .toBe(true);

  // Waiting: a new tab on `/` is still answered by the 1.x worker, and runs 1.x. It loads once.
  const waiting = await context.newPage();
  const waitingNavigations = countNavigations(waiting);
  await waiting.goto(`${served.origin}/`);
  await storageOpen(waiting);
  await waiting.waitForTimeout(3000);
  expect(waitingNavigations()).toBe(1);
  await waiting.close();

  // Uncontrolled: a first visit after the deploy (a hard reload, here a navigation the 1.x worker
  // does not answer) runs this build, fences storage and lets its own worker take over.
  const current = await context.newPage();
  const currentNavigations = countNavigations(current);
  await current.goto(`${served.origin}/?after-deploy`);
  await storageOpen(current);
  expect(await databaseVersion(current)).toBe(5);
  await expect
    .poll(() => current.evaluate(async () => { const registration = await navigator.serviceWorker.getRegistration(); return !registration?.waiting && registration?.active?.state === 'activated'; }), { timeout: 30_000 })
    .toBe(true);
  // The 1.x tab is told twice over (its storage, its code), and reloaded by nobody.
  await expect(old.getByText('can’t save any more').first()).toBeVisible({ timeout: 20_000 });
  await current.waitForTimeout(4000);
  expect(currentNavigations()).toBe(1);
  expect(oldNavigations()).toBe(0);

  // The person reloads the fenced tab: it comes back as this build, once, and stays.
  await old.reload();
  await storageOpen(old);
  await expect(old.getByText('can’t save any more')).toHaveCount(0);
  await old.waitForTimeout(4000);
  expect(oldNavigations()).toBe(1);

  // Offline: the reload comes from this build's cache, storage opens, and nothing reloads again.
  // Playwright drives offline service-worker loads only in Chromium (see e2e/offline.spec.ts).
  if (browserName === 'chromium') {
    // On the app's own address, as a tab normally is: the precache answers `/`, not a one-off query.
    await current.goto(`${served.origin}/`);
    await storageOpen(current);
    await context.setOffline(true);
    await current.reload();
    await storageOpen(current);
    await current.waitForTimeout(4000);
    expect(currentNavigations()).toBe(3);
    await context.setOffline(false);
  }
});

test('no reload loop: v1.1.0 tabs reload themselves into 2.x once, and stay', async ({ context, browserName }) => {
  // Not this build's doing: Playwright's WebKit leaves any newer worker "activating" for good over
  // 1.1.0's — v1.22.1's too, the upgrade 1.x users already took — so nothing reloads or loads there.
  test.skip(browserName === 'webkit', 'WebKit never finishes activating a newer worker over v1.1.0’s (v1.22.1’s included)');
  // 1.1.0 left vite-plugin-pwa's default: every tab that saw an update waiting reloads when it activates.
  const first = await openRelease(context, 'v1.1.0', '/', { controlled: true });
  await importDiagram(first, 'oldest', 'Oldest');
  const second = await openRelease(context, 'v1.1.0', '/', { controlled: true });
  await storageOpen(second);
  const firstNavigations = countNavigations(first);
  const secondNavigations = countNavigations(second);

  served.use('current');
  await second.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update());
  await expect
    .poll(() => second.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting), { timeout: 30_000 })
    .toBe(true);
  // 1.1.0's "Reload to update", as its update action sends it.
  await second.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.postMessage({ type: 'SKIP_WAITING' }));

  // The new worker takes over. A 1.1.0 tab that saw it waiting reloads itself into this build, once
  // (Chromium does); one whose worker events came the other way round stays on 1.1.0 (Firefox and
  // WebKit). Either way, none reloads twice.
  await expect
    .poll(
      () =>
        second
          .evaluate(async () => { const registration = await navigator.serviceWorker.getRegistration(); return !registration?.waiting && registration?.active?.state === 'activated'; })
          // The tab reloading under the question is an answer to ask again.
          .catch(() => false),
      { timeout: 30_000 },
    )
    .toBe(true);
  await first.waitForTimeout(6000);
  expect(firstNavigations()).toBeLessThanOrEqual(1);
  expect(secondNavigations()).toBeLessThanOrEqual(1);
  test.info().annotations.push({ type: '1.1.0 tabs reloaded', description: String(firstNavigations() + secondNavigations()) });

  // A tab opened now runs this build. A 1.1.0 tab still on screen holds storage, so it waits and says
  // so; closing that tab lets it go on. It loads once.
  const fresh = await context.newPage();
  const freshNavigations = countNavigations(fresh);
  await fresh.goto(`${served.origin}/`);
  for (const [tab, navigations] of [[first, firstNavigations], [second, secondNavigations]] as const) {
    if (navigations() === 0) await tab.close();
  }
  await storageOpen(fresh);
  await fresh.waitForTimeout(3000);
  expect(freshNavigations()).toBe(1);
  expect(await databaseVersion(fresh)).toBe(5);
  const stored = await snapshot(fresh);
  expect(stored.bodies['oldest']).toContain('ciphertext');
});

test('the copies from before 2.0 download as a backup v1.22.1 restores, and as protected files v1.22.1 opens', async ({ browser }) => {
  // In 2.x: a diagram 1.22.1 wrote, edited once, so its 1.x row is kept.
  const upgraded = await browser.newContext({ acceptDownloads: true });
  const old = await openRelease(upgraded, 'v1.22.1');
  await importDiagram(old, 'kept', 'Kept from 1.22');
  await old.close();
  const current = await openCurrent(upgraded, '#doc=kept');
  await expect(current.locator('.dc-editor')).toBeVisible({ timeout: 30_000 });
  await current.getByLabel('Diagram title').fill('Changed in 2.0');
  await current.getByLabel('Diagram title').blur();
  await expect(current.locator('.dc-save')).toContainText('Saved locally', { timeout: 15_000 });

  await current.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  await current.keyboard.type('History settings');
  await current.keyboard.press('Enter');
  const settings = current.getByRole('dialog', { name: 'Settings' });
  const row = settings.locator('.dc-prefs-row').filter({ hasText: 'Copies from before 2.0' });
  const form = settings.getByRole('group', { name: 'Download copies from before 2.0' });
  await row.getByRole('button', { name: 'Download…' }).click();
  // Nothing was encrypted here (1.22.1 writes plain rows), so the plain backup comes first.
  await expect(form.getByRole('radio', { name: /Plain backup/ })).toBeChecked();
  let download = current.waitForEvent('download');
  await form.getByRole('button', { name: 'Download', exact: true }).click();
  // Kept past this profile: a context's downloads go when it closes.
  const plain = test.info().outputPath('before-2.0-plain.zip');
  await (await download).saveAs(plain);
  await row.getByRole('button', { name: 'Download…' }).click();
  await form.getByRole('radio', { name: /Protected/ }).check();
  await form.getByLabel('Passphrase', { exact: true }).fill('correct horse');
  await form.getByLabel('Confirm passphrase').fill('correct horse');
  download = current.waitForEvent('download');
  await form.getByRole('button', { name: 'Download', exact: true }).click();
  const protectedPath = test.info().outputPath('before-2.0-protected.zip');
  await (await download).saveAs(protectedPath);
  const protectedZip = unzipSync(readFileSync(protectedPath));
  expect(Object.keys(protectedZip)).toEqual(['diagram-001.dcenc']);
  await upgraded.close();

  // In a profile still on v1.22.1: its own Restore takes the plain backup, its own Import the protected file.
  const stable = await browser.newContext();
  const page = await openRelease(stable, 'v1.22.1');
  await page.getByRole('button', { name: 'Quick Draft' }).click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  await page.getByRole('button', { name: 'Back to your diagrams' }).click();
  const all = page.getByRole('button', { name: /^View all/ });
  if (await all.isVisible()) {
    await all.click();
    await page.getByRole('button', { name: 'Recently edited', exact: true }).click();
  }
  await page.setInputFiles('input[aria-label="Backup file"]', plain);
  await expect(page.getByText('Restored 1 diagram.')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.dc-library-item-title').filter({ hasText: 'Kept from 1.22' })).toHaveCount(1);

  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'diagram-001.dcenc',
    mimeType: 'application/json',
    buffer: Buffer.from(protectedZip['diagram-001.dcenc']!),
  });
  const prompt = page.getByRole('dialog', { name: 'Enter passphrase' });
  await prompt.getByLabel('Passphrase').fill('correct horse');
  await prompt.getByRole('button', { name: 'Import' }).click();
  await expect(page.locator('.dc-editor')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Diagram title')).toHaveValue(/^Kept from 1\.22/);
  await stable.close();
});
