import { expect, test, type Page } from '@playwright/test';
import { PREVIEW, STABLE, serveHosted } from './hosted';

/**
 * Bring to Stable between the two real hosted origins (served from `dist/`): Preview opens Stable,
 * the person confirms there, and a retry or a changed diagram never replaces anything. Runs via
 * `playwright.dist.config.ts`.
 */
test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ context }) => {
  await serveHosted(context);
});

const shots = (name: string) => test.info().outputPath(`${name}.png`);

async function drawInPreview(page: Page, title: string) {
  await page.goto(`${PREVIEW}/`);
  await page.getByRole('button', { name: 'Start exploring' }).click();
  await page.getByRole('button', { name: 'Quick Draft' }).click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  await page.getByLabel('Diagram title').fill(title);
  await page.getByLabel('Diagram title').blur();
  await expect(page.locator('.dc-save')).toContainText('Saved locally');
  await page.goto(`${PREVIEW}/`);
}

/** The Library (Home's "View all"), where Bring to Stable is in the page's menu with Back up and Restore. */
async function openLibrary(page: Page) {
  await page.getByRole('button', { name: /^View all/ }).click();
}

/** Stable's Library rows titled `title`, once it has refreshed after the transfer. */
async function stableRows(stable: Page, title: string) {
  const viewAll = stable.getByRole('button', { name: /^View all/ });
  if (await viewAll.isVisible()) await viewAll.click();
  return stable.locator('.dc-library-item', { hasText: title });
}

async function bring(page: Page, label: RegExp) {
  await page.getByRole('button', { name: 'Library options' }).click();
  await page.getByRole('menuitem', { name: 'Bring to Stable…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Bring to Stable' });
  const popup = page.waitForEvent('popup');
  await dialog.getByRole('button', { name: label }).click();
  const stable = await popup;
  await expect(stable).toHaveURL(new RegExp(`^${STABLE}/`));
  return { dialog, stable };
}

test('brings a diagram across, then never twice, and keeps both when it changed', async ({ page }) => {
  await drawInPreview(page, 'Checkout');
  await openLibrary(page);

  // First time: Stable shows the plan, the person confirms there, and the diagram is in Stable's Library.
  const first = await bring(page, /^Bring 1 diagram to Stable$/);
  const plan = first.stable.getByRole('dialog', { name: 'Bring diagrams from Preview' });
  await expect(plan).toContainText('Ready to bring over');
  await expect(plan).toContainText('Checkout');
  await first.stable.screenshot({ path: shots('stable-plan'), animations: 'disabled' });
  await plan.getByRole('button', { name: 'Bring them over' }).click();
  await expect(first.dialog).toContainText('1 diagram brought over');
  await page.screenshot({ path: shots('preview-done'), animations: 'disabled' });
  await expect(first.stable.getByRole('button', { name: /^View all/ })).toBeVisible();
  await expect(await stableRows(first.stable, 'Checkout')).toHaveCount(1);
  // The address is tidied once answered, so a reload doesn't wait for Preview again.
  await expect(first.stable).toHaveURL(`${STABLE}/`);
  await first.dialog.getByRole('button', { name: 'Done' }).click();

  // Again, as after a lost answer: Stable already has it, and nothing is added.
  const again = await bring(page, /^Bring 1 diagram to Stable$/);
  const second = again.stable.getByRole('dialog', { name: 'Bring diagrams from Preview' });
  await expect(second).toContainText('Already in Stable');
  await second.getByRole('button', { name: 'OK' }).click();
  await expect(again.dialog).toContainText('1 diagram already in Stable');
  await expect(again.stable.getByRole('button', { name: /^View all/ })).toBeVisible();
  await expect(await stableRows(again.stable, 'Checkout')).toHaveCount(1);
  await again.dialog.getByRole('button', { name: 'Done' }).click();

  // Changed in Preview: Stable keeps its own and adds Preview's beside it.
  await page.locator('.dc-library-item', { hasText: 'Checkout' }).first().click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  await page.getByLabel('Diagram title').fill('Checkout v2');
  await page.getByLabel('Diagram title').blur();
  await expect(page.locator('.dc-save')).toContainText('Saved locally');
  await page.goto(`${PREVIEW}/`);
  await openLibrary(page);
  const changed = await bring(page, /^Bring 1 diagram to Stable$/);
  const third = changed.stable.getByRole('dialog', { name: 'Bring diagrams from Preview' });
  await expect(third).toContainText('Different version in Stable — both will be kept');
  await changed.stable.screenshot({ path: shots('stable-conflict'), animations: 'disabled' });
  await third.getByRole('button', { name: 'Bring them over' }).click();
  await expect(changed.dialog).toContainText('differed from Stable’s copy: both are kept');
  await expect(changed.stable.getByRole('button', { name: /^View all/ })).toBeVisible();
  await expect(await stableRows(changed.stable, 'Checkout')).toHaveCount(2);
  await expect(changed.stable.locator('.dc-library-item', { hasText: 'Checkout v2 (from Preview)' })).toHaveCount(1);
  await changed.stable.screenshot({ path: shots('stable-after'), animations: 'disabled' });

  // Preview still has its own.
  await expect(page.locator('.dc-library-item', { hasText: 'Checkout v2' })).toHaveCount(1);
});

test('takes nothing when the person cancels in Stable', async ({ page }) => {
  await drawInPreview(page, 'Payments');
  await openLibrary(page);
  const { dialog, stable } = await bring(page, /^Bring 1 diagram to Stable$/);
  await stable.getByRole('dialog', { name: 'Bring diagrams from Preview' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toContainText('Nothing was brought: it was cancelled in Stable.');
  await page.screenshot({ path: shots('preview-cancelled'), animations: 'disabled' });
  await expect(stable.getByText('Payments')).toHaveCount(0);
});
