import { create, newCanvas } from './canvas';
import { openGallery } from './library';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('web saving uses local autosave and portable export/import even when native pickers exist', async ({ page }) => {
  await page.addInitScript(() => {
    const unexpectedPicker = () => { throw new Error('The web editor must not request linked-file access.'); };
    Object.defineProperty(window, 'showOpenFilePicker', { value: unexpectedPicker, configurable: true });
    Object.defineProperty(window, 'showSaveFilePicker', { value: unexpectedPicker, configurable: true });
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Open file…', exact: true })).toHaveCount(0);
  await expect(page.locator('.dc-home-shelf-head')).toBeVisible();
  await page.getByRole('button', { name: 'Try an example', exact: true }).click();
  await page.getByLabel('Diagram title').fill('Portable export');
  await page.getByLabel('Diagram title').blur();
  await expect(page.locator('.dc-save')).toHaveText('Saved locally');
  await expect(page.getByRole('button', { name: 'File', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('Diagram title')).toHaveValue('Portable export');
  await expect(page.locator('.dc-node')).toHaveCount(6);

  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Export/ }).click();
  const dialog = page.getByRole('dialog', { name: /export/i });
  await dialog.locator('[data-mode="document"]').click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export file', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('portable-export.draftcanvas');
  const bytes = readFileSync((await file.path())!);
  const saved = JSON.parse(bytes.toString('utf8'));
  expect(saved.nodes).toHaveLength(6);
  expect(saved.flows).toHaveLength(1);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Back to your diagrams' }).click();
  await openGallery(page);
  await page.locator('input[type="file"][accept*=".draftcanvas"]').setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/json', buffer: bytes });
  // The original is still in the library, so the import is a second diagram with the same id: it comes in
  // as a copy and says so in its title (a clash used to keep the identical title).
  await expect(page.getByLabel('Diagram title')).toHaveValue('Portable export copy');
  await expect(page.locator('.dc-node')).toHaveCount(6);
  await expect(page.getByRole('button', { name: 'File', exact: true })).toHaveCount(0);
});

/**
 * A field puts its words in the diagram when it is left, and a page that goes away never leaves one:
 * a name half typed was gone after a reload, after Back, and with a closed tab, while the corner said
 * "Saved locally".
 */
test('words still being typed outlive a reload, Back and a closed tab', async ({ page, context }) => {
  await newCanvas(page, 'Half a sentence');
  await create(page, 'Service', { x: 420, y: 300 });
  await expect(page.locator('.dc-save')).toHaveText('Saved locally');
  const shape = page.locator('.dc-node').first();
  const address = page.url();

  await shape.dblclick();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Checkout');
  await page.reload();
  await expect(shape).toContainText('Checkout');

  // A card on the shape keeps its words the same way.
  await shape.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Attach note', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Attached note' })).toBeFocused();
  await page.keyboard.type('Asks for the address first');
  await page.goBack();
  await expect(page.locator('.dc-home-shelf-head').first()).toBeVisible();
  await page.goto(address);
  await page.locator('.dc-attachment-badge').click();
  await page.locator('.dc-attachment-chip').click();
  await expect(page.locator('.dc-attachment-note')).toHaveText('Asks for the address first');
  await page.keyboard.press('Escape');

  // A closed tab may be given no time to save anything: what was typed was saved while it was typed.
  await shape.dblclick();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Checkout desk');
  await expect(page.locator('.dc-save')).not.toHaveText('Saved locally');
  await expect(page.locator('.dc-save')).toHaveText('Saved locally');
  const later = await context.newPage();
  await later.goto(address);
  await expect(later.locator('.dc-node').first()).toContainText('Checkout desk');

  // Taken back with Escape, they are taken back everywhere.
  await page.keyboard.press('Escape');
  await expect(shape).toContainText('Checkout');
  await expect(shape).not.toContainText('desk');
  await expect(async () => {
    await later.reload();
    await expect(later.locator('.dc-node').first()).toBeVisible();
    await expect(later.locator('.dc-node').first()).not.toContainText('desk', { timeout: 500 });
  }).toPass();
});
