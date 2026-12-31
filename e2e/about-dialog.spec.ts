import { expect, test, type Locator, type Page } from '@playwright/test';

/*
 * About, What's New, a release's notes and Release History are one dialog. This walks it the way
 * a person would, in a real browser: what unit tests cannot see is whether the page really keeps
 * its place, its size and its focus as someone moves through it.
 */

async function openAbout(page: Page): Promise<{ trigger: Locator; dialog: Locator }> {
  await page.goto('/');
  // The loading header is replaced once storage opens; wait before giving its trigger focus.
  await expect(page.getByRole('button', { name: /^Quick Draft\b/ })).toBeVisible();
  const trigger = page.getByRole('button', { name: /^About Draft Canvas/ });
  // Safari mouse clicks do not focus buttons; use keyboard activation to test focus return.
  await trigger.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return { trigger, dialog };
}

const section = (dialog: Locator, name: RegExp) => dialog.getByRole('navigation', { name: 'About', exact: true }).getByRole('button', { name });
const view = (dialog: Locator) => dialog.locator('.dc-about-view');
const scrollTop = (dialog: Locator) => view(dialog).evaluate((node) => node.scrollTop);

test('About says what the product is, links only to the product and its one way to support it', async ({ page }) => {
  const { trigger, dialog } = await openAbout(page);
  await expect(dialog).toHaveAccessibleName('About Draft Canvas');
  await expect(dialog.getByText('Nobody reads the docs. They’ll look at this.')).toBeVisible();
  await expect(dialog.getByText('Drawn by')).toBeVisible();

  const notices = dialog.getByRole('link', { name: /Third-party notices/ });
  await expect(notices).toHaveAttribute('href', './THIRD_PARTY_LICENSES.txt');
  for (const link of await dialog.getByRole('link').all()) {
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noreferrer');
    expect(await link.getAttribute('href')).toMatch(/^(https:\/\/(draftcanvas\.dev|github\.com\/acltabontabon\/draft-canvas|paypal\.me\/)|\.\/THIRD_PARTY_LICENSES\.txt)/);
  }
  // Support is one link out to PayPal's own page, said once: nothing is paid, embedded or asked for here.
  await expect(dialog.getByText('Help keep the canvas open.')).toHaveCount(1);
  await expect(dialog.locator('a[href*="paypal"]')).toHaveCount(1);
  await expect(dialog.getByRole('link', { name: /Support via PayPal/ })).toHaveAttribute('href', /^https:\/\/paypal\.me\/[\w-]+$/);
  await expect(dialog.locator('a[href*="ko-fi"], iframe, form, input')).toHaveCount(0);
  // The version is said as installed, never as the latest.
  await expect(dialog.getByText(/^Version \d+\.\d+\.\d+/).first()).toBeVisible();
  await expect(dialog.getByText(/latest|up to date/i)).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('the sections are a press apart in a dialog that keeps its size', async ({ page }) => {
  const { dialog } = await openAbout(page);
  // The box as it is laid out, not as it is painted: the dialog scales in as it opens, and a
  // measure taken while it does would read small.
  const size = () => dialog.evaluate((el) => ({ width: (el as HTMLElement).offsetWidth, height: (el as HTMLElement).offsetHeight }));
  const about = await size();

  await section(dialog, /What’s New/).click();
  await expect(dialog).toHaveAccessibleName('What’s New');
  await expect(section(dialog, /What’s New/)).toHaveAttribute('aria-current', 'page');
  expect(await size()).toEqual(about);

  await section(dialog, /History/).click();
  await expect(dialog).toHaveAccessibleName('Release History');
  await expect(dialog.getByRole('heading', { name: 'Release History' })).toBeFocused();
  expect(await size()).toEqual(about);

  await dialog.locator('[data-release]').first().click();
  await expect(dialog).toHaveAccessibleName(/^Version .+ release notes$/);
  expect(await size()).toEqual(about);
  // Only ever one dialog.
  await expect(page.getByRole('dialog')).toHaveCount(1);
});

test('a release opened from the history goes back to the same line, search and row', async ({ page }) => {
  const { dialog } = await openAbout(page);
  await section(dialog, /History/).click();

  // Far enough down that getting back to it by hand would be work.
  const row = dialog.locator('[data-release="1.4.0"]');
  await row.scrollIntoViewIfNeeded();
  const left = await scrollTop(dialog);
  expect(left).toBeGreaterThan(200);
  await row.click();

  await expect(dialog).toHaveAccessibleName('Version 1.4.0 release notes');
  expect(await scrollTop(dialog)).toBe(0);
  // The notes are the app's own: they arrive without a network.
  await expect(dialog.locator('.dc-article')).toBeVisible();
  await view(dialog).evaluate((node) => node.scrollTo(0, 300));

  await dialog.getByRole('button', { name: 'Back to Release History' }).click();
  await expect(dialog).toHaveAccessibleName('Release History');
  expect(Math.abs((await scrollTop(dialog)) - left)).toBeLessThanOrEqual(1);
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport();

  // A search is kept through a release and back, with its results.
  const search = dialog.getByRole('searchbox', { name: 'Search releases' });
  await search.fill('sequence');
  await expect(dialog.getByRole('status')).toHaveText(/^\d+ of \d+$/);
  const found = await dialog.locator('[data-release]').count();
  expect(found).toBeGreaterThan(0);
  await dialog.locator('[data-release="1.20.0"]').click();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(search).toHaveValue('sequence');
  await expect(dialog.locator('[data-release]')).toHaveCount(found);
  await expect(dialog.locator('[data-release="1.20.0"]')).toBeFocused();

  // Escape empties the search first; only then does it close About.
  await search.focus();
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('What’s New leads to the full notes and back to where it was', async ({ page }) => {
  const { dialog } = await openAbout(page);
  await dialog.getByRole('button', { name: /^What’s new in/ }).click();
  await expect(dialog).toHaveAccessibleName('What’s New');

  const more = dialog.getByRole('button', { name: /Read the full release notes/ });
  // Left from the foot of the page, so there is a place to come back to. Pressed from the keyboard:
  // a click Playwright has to try again scrolls the page itself, after the place was read.
  await more.focus();
  await view(dialog).evaluate((node) => node.scrollTo(0, node.scrollHeight));
  const left = await scrollTop(dialog);
  expect(left).toBeGreaterThan(0);
  await more.press('Enter');
  await expect(dialog).toHaveAccessibleName(/^Version .+ release notes$/);
  await expect(section(dialog, /What’s New/)).toHaveAttribute('aria-current', 'page');

  await dialog.getByRole('button', { name: 'Back to What’s New' }).click();
  await expect(dialog).toHaveAccessibleName('What’s New');
  expect(Math.abs((await scrollTop(dialog)) - left)).toBeLessThanOrEqual(1);
});

test('fits the smallest desktop window and a phone, and holds still when motion is reduced', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 800, height: 560 });
  const { dialog } = await openAbout(page);
  const fits = async () => {
    const box = (await dialog.boundingBox())!;
    const window = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(window.width);
    expect(box.y + box.height).toBeLessThanOrEqual(window.height);
    // Nothing is wider than the page it is on.
    expect(await view(dialog).evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  };
  await fits();
  await section(dialog, /History/).click();
  await fits();
  // With motion reduced nothing slides in or draws itself.
  expect(await view(dialog).evaluate((node) => getComputedStyle(node).animationName)).toBe('none');
  await section(dialog, /^About$/).click();
  expect(await dialog.locator('.dc-about-sketch-stroke').first().evaluate((node) => getComputedStyle(node).animationName)).toBe('none');

  await page.setViewportSize({ width: 390, height: 780 });
  await fits();
  await section(dialog, /What’s New/).click();
  await fits();
  await section(dialog, /History/).click();
  await fits();
  await dialog.locator('[data-release]').first().click();
  await fits();
});
