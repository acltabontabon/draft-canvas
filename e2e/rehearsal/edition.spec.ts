import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { installMockShell } from '../desktop/mockShell';
import { DESKTOP, REHEARSED, WEB } from '../../playwright.rehearsal.config';

/*
 * What a major release shows and no other build does, in the build that release will be
 * (`playwright.rehearsal.config.ts`): What's New opening on its edition, and the welcome on Home
 * for a device arriving from the version before. On the web and in the desktop app's own screens.
 */

const CHAPTERS = ['Start with a thought', 'Ground it in your code', 'See the whole system', 'Tell its story', 'Yours, all the way down'];
const whatsNew = (page: Page) => page.getByRole('dialog', { name: 'What’s New' });
const example = (page: Page) => page.locator('.dc-node').filter({ has: page.getByText('Storefront', { exact: true }) });

/** Home's own palette finds it: nothing has to be open first. */
async function openWhatsNew(page: Page) {
  // Home drawn before the first key: a shortcut pressed as the page appears can be dropped.
  await expect(page.getByRole('button', { name: /Quick Draft/ }).first()).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('What’s new');
  await page.keyboard.press('Enter');
  await expect(whatsNew(page)).toBeVisible();
}

/** A device that last acknowledged 1.x, before this run. Set once: a reload must find what the app wrote. */
async function arrivingFromOne(page: Page) {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('rehearsal-seeded')) return;
    sessionStorage.setItem('rehearsal-seeded', '1');
    localStorage.setItem('draft-canvas.last-seen-product-release', '1.22.1');
  });
}

async function readsAsTheEdition(page: Page) {
  const dialog = whatsNew(page);
  await expect(dialog.getByRole('heading', { name: `What’s new in version ${REHEARSED}` })).toBeVisible();
  // The release's own headline, from the changelog, and its five chapters in order.
  await expect(dialog.getByText('Beyond boxes and arrows.')).toBeVisible();
  await expect(dialog.getByRole('tab')).toHaveText(CHAPTERS.map((name) => new RegExp(name)));
  // A chapter's picture is the bundled example, drawn here: it arrives as its own chunk.
  await expect(dialog.getByRole('tabpanel').getByRole('img').first()).toBeVisible();
}

test.describe('on the web', () => {
  test('What’s New opens on the edition, walks by keyboard, and its action is the real thing', async ({ page }) => {
    await page.goto(WEB);
    // A device with nothing from before is not welcomed back to anything.
    await expect(page.getByRole('button', { name: /^Quick Draft\b/ }).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'A new chapter.' })).toHaveCount(0);

    await openWhatsNew(page);
    await readsAsTheEdition(page);
    const dialog = whatsNew(page);

    // The chapters are one stop for Tab: arrows move between them, and nothing moves by itself.
    await dialog.getByRole('tab', { name: CHAPTERS[0] }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(dialog.getByRole('tab', { name: CHAPTERS[1] })).toHaveAttribute('aria-selected', 'true');
    await expect(dialog.getByRole('tabpanel').getByRole('heading', { name: 'Ground it in your code.' })).toBeVisible();
    await page.keyboard.press('End');
    await expect(dialog.getByRole('tab', { name: CHAPTERS[4] })).toHaveAttribute('aria-selected', 'true');
    await dialog.getByRole('button', { name: 'Previous chapter' }).click();
    await expect(dialog.getByRole('tab', { name: CHAPTERS[3] })).toHaveAttribute('aria-selected', 'true');

    // On Home there is no diagram to connect a source to: that chapter links its guide instead.
    await dialog.getByRole('tab', { name: CHAPTERS[1] }).click();
    await expect(dialog.getByRole('tabpanel').getByRole('link', { name: /Read about connected sources/ })).toBeVisible();
    await expect(dialog.getByRole('tabpanel').getByRole('button', { name: /Connect a source…/ })).toHaveCount(0);

    const scan = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
    expect(scan.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);

    // The thing itself: the example opens, and About has stepped aside.
    await dialog.getByRole('tab', { name: CHAPTERS[2] }).click();
    await dialog.getByRole('tabpanel').getByRole('button', { name: /Open the example/ }).click();
    await expect(whatsNew(page)).toBeHidden();
    await expect(example(page)).toBeVisible();
  });

  test('with motion reduced the edition is all there and nothing draws itself in', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(WEB);
    await openWhatsNew(page);
    await readsAsTheEdition(page);
    const running = await whatsNew(page).evaluate((dialog) => dialog.getAnimations({ subtree: true }).filter((animation) => animation.playState === 'running').length);
    expect(running).toBe(0);
  });

  test('a device arriving from 1.x is welcomed once on Home, and led to what is new', async ({ page }) => {
    await arrivingFromOne(page);
    await page.goto(WEB);
    const welcome = page.getByRole('region', { name: 'A new chapter.' });
    await expect(welcome).toContainText('Draft Canvas 2.0 goes beyond boxes and arrows');
    await welcome.getByRole('button', { name: 'Explore what’s new' }).click();
    await readsAsTheEdition(page);
    await page.keyboard.press('Escape');
    await expect(whatsNew(page)).toBeHidden();
    // Put away for good by either action: gone now, and gone after a reload.
    await expect(welcome).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('button', { name: /^Quick Draft\b/ }).first()).toBeVisible();
    await expect(welcome).toHaveCount(0);
  });
});

test.describe('in the desktop app', () => {
  test.beforeEach(async ({ page }) => {
    await installMockShell(page);
  });

  test('Home welcomes a device arriving from 1.x, and the edition’s action starts a Quick Draft', async ({ page }) => {
    await arrivingFromOne(page);
    await page.goto(DESKTOP);
    const welcome = page.getByRole('region', { name: 'A new chapter.' });
    await expect(welcome).toContainText('Draft Canvas 2.0 goes beyond boxes and arrows');
    await welcome.getByRole('button', { name: 'Explore what’s new' }).click();
    await readsAsTheEdition(page);
    await expect(welcome).toHaveCount(0);

    const dialog = whatsNew(page);
    await dialog.getByRole('tab', { name: CHAPTERS[0] }).click();
    await dialog.getByRole('tabpanel').getByRole('button', { name: /Start a Quick Draft/ }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.dc-editor')).toBeVisible();
    await expect(page.locator('.dc-node')).toHaveCount(0);
  });

  test('What’s new is found from Home, and its example opens through the shell', async ({ page }) => {
    await page.goto(DESKTOP);
    await expect(page.getByRole('heading', { name: 'A new chapter.' })).toHaveCount(0);
    await openWhatsNew(page);
    await readsAsTheEdition(page);
    const dialog = whatsNew(page);
    await dialog.getByRole('tab', { name: CHAPTERS[2] }).click();
    await dialog.getByRole('tabpanel').getByRole('button', { name: /Open the example/ }).click();
    await expect(dialog).toBeHidden();
    await expect(example(page)).toBeVisible();
  });
});
