import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { PREVIEW, STABLE, serveHosted } from './hosted';

/**
 * Stable and Draft Canvas Preview are one build at two origins. The editor knows which it is from
 * where it was loaded: Preview says so in its name and About, introduces itself once, and keeps its
 * own storage. Runs against `dist/` (`playwright.dist.config.ts`), served at the real origins.
 */
test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ context }) => {
  await serveHosted(context);
});

const shots = (name: string) => test.info().outputPath(`${name}.png`);

test('Preview names itself and introduces itself once', async ({ page, browserName }) => {
  await page.goto(`${PREVIEW}/`);
  await expect(page.getByRole('heading', { level: 1, name: 'Draft Canvas Preview' })).toBeVisible();
  await expect(page).toHaveTitle('Draft Canvas Preview');

  const intro = page.getByRole('region', { name: 'A little ahead of what’s next.' });
  await expect(intro).toBeVisible();
  await expect(intro).toContainText('Your Preview workspace is separate from your everyday diagrams.');
  await expect(intro.getByRole('link', { name: 'Open Stable' })).toHaveAttribute('href', `${STABLE}/`);
  await expect(intro.getByRole('link', { name: 'Send feedback' })).toHaveAttribute('href', /github\.com\/acltabontabon\/draft-canvas\/issues\/new/);
  await page.screenshot({ path: shots('preview-intro'), animations: 'disabled' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: shots('preview-intro-dark'), animations: 'disabled' });
  await page.emulateMedia({ colorScheme: 'light' });

  // Firefox's page process crashes partway through axe's walk, as in `a11y.spec.ts`.
  if (browserName !== 'firefox') {
    const axe = await new AxeBuilder({ page }).include('.dc-preview-intro').include('.dc-brand').analyze();
    expect(axe.violations).toEqual([]);
  }

  await intro.getByRole('button', { name: 'Start exploring' }).click();
  await expect(intro).toBeHidden();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Draft Canvas Preview' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'A little ahead of what’s next.' })).toHaveCount(0);

  await page.getByRole('button', { name: /^About Draft Canvas Preview/ }).click();
  // Set as a version and a small label, and said as one sentence.
  const about = page.getByRole('dialog', { name: /^About Draft Canvas/ });
  await expect(about.locator('.dc-about-channel')).toHaveText('Preview');
  await expect(about.getByText(/^Version .+, Preview channel$/)).toBeAttached();
  await page.screenshot({ path: shots('preview-about'), animations: 'disabled' });
});

test('Stable stays as it was, and never sees Preview’s storage', async ({ page }) => {
  await page.goto(`${PREVIEW}/`);
  await page.getByRole('button', { name: 'Start exploring' }).click();
  const previewKeys = await page.evaluate(() => Object.keys(localStorage));
  expect(previewKeys).toContain('draft-canvas.preview-intro-seen');

  await page.goto(`${STABLE}/`);
  await expect(page.getByRole('heading', { level: 1, name: 'Draft Canvas' })).toBeVisible();
  await expect(page.getByText('Preview', { exact: true })).toHaveCount(0);
  await expect(page).toHaveTitle('Draft Canvas');
  await expect(page.getByRole('region', { name: 'A little ahead of what’s next.' })).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage))).not.toContain('draft-canvas.preview-intro-seen');
  await page.screenshot({ path: shots('stable-home'), animations: 'disabled' });
});
