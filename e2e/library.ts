import { expect, type Page } from '@playwright/test';
import { serveStarterGallery } from './gallery';

/** The Library, reached through Home's View all, on Everything. */
export async function openGallery(page: Page) {
  await expect(page.locator('.dc-home, .dc-ws').first()).toBeVisible();
  if (await page.locator('.dc-home').isVisible()) {
    const all = page.getByRole('button', { name: /^View all/ });
    if (await all.isVisible()) await all.click();
  }
  await expect(page.locator('.dc-ws')).toBeVisible();
}

/**
 * An untitled draft, left for Home with one thing on it. A canvas left blank is not kept, so a draft
 * a journey needs to find again holds a Junction, which has no words to name the diagram by.
 * Answers with the address it had while it was open.
 */
export async function leaveUntitledDraft(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Quick Draft' }).click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  const drawn = page.locator('.dc-node');
  await expect(async () => {
    // A key pressed before the editor listens for it draws nothing: pressed again until it does.
    if ((await drawn.count()) === 0) await page.keyboard.press('j');
    await expect(drawn).toHaveCount(1, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  const address = page.url();
  await page.getByRole('button', { name: 'Back to your diagrams' }).click();
  return address;
}

/**
 * A featured starter from the blank editor, the way someone who loaded the starters gallery adds
 * one. The gallery is served from the vendored snapshot and switched on, which takes a reload.
 */
export async function openStarter(page: Page, name: string) {
  await serveStarterGallery(page);
  await page.reload();
  await page.getByRole('button', { name: /^Quick Draft\b/ }).click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  await page.getByRole('group', { name: 'Suggested starters', exact: true }).getByRole('button', { name: `Start from ${name}`, exact: true }).click();
  await page.getByLabel('Diagram title').fill(name);
  await page.getByLabel('Diagram title').blur();
}
