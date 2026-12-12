import { expect, test, type Page } from '@playwright/test';

/** The example diagram, made from Home, then back to Home. */
async function example(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.locator('.react-flow')).toBeVisible();
  await page.getByRole('button', { name: 'Back to your diagrams' }).click();
  await expect(page.getByRole('button', { name: 'Search the library' })).toBeVisible();
  // Diagrams are read in the background on Home, and not while one is open: wait until it has been.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { libraryHost } = await import('/src/host/library.ts');
        const coverage = libraryHost()?.snapshot().coverage[0];
        return coverage ? coverage.read === coverage.listed && coverage.listed > 0 : false;
      }),
    )
    .toBe(true);
}

/** The library's search finds a part once the worker has read the diagram: ask until it does. */
async function searchFor(page: Page, query: string, row: RegExp) {
  const dialog = page.getByRole('dialog', { name: 'Search the library' });
  const input = dialog.getByRole('combobox', { name: 'Search the library' });
  await expect(async () => {
    await input.fill('');
    await input.fill(query);
    await expect(dialog.getByRole('option', { name: row })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  return dialog;
}

test.describe('Searching the library', () => {
  test('⌘K finds a shape inside a diagram and opens it there, selected', async ({ page }) => {
    await example(page);
    await page.keyboard.press('ControlOrMeta+k');
    const dialog = await searchFor(page, 'price rul', /Price rules/);
    await expect(dialog.getByText('Inside diagrams')).toBeVisible();
    await expect(dialog.getByRole('option', { name: /Price rules/ })).toContainText('Name in Online store');
    await dialog.getByRole('option', { name: /Price rules/ }).click();
    await expect(dialog).toHaveCount(0);
    // In the room it is drawn in, and selected.
    await expect(page.locator('.react-flow__node.selected')).toContainText('Price rules');
  });

  test('⌘K finds a flow inside a diagram and opens it in the Flows panel, in its view', async ({ page }) => {
    await example(page);
    await page.keyboard.press('ControlOrMeta+k');
    const dialog = await searchFor(page, 'inside checkout', /Inside Checkout/);
    await dialog.getByRole('option', { name: /Inside Checkout/ }).click();
    await expect(dialog).toHaveCount(0);
    const flows = page.getByRole('tree', { name: 'Flows' });
    await expect(flows.getByRole('treeitem', { name: /Inside Checkout/, selected: true })).toBeVisible();
    // Found where the result said: nothing to say about a shape that isn't there.
    await expect(page.getByText('That shape isn’t in this diagram any more.')).toHaveCount(0);
  });

  test('the editor’s ⌘K reaches other diagrams and leaves a way back', async ({ page }) => {
    await example(page);
    await page.getByRole('button', { name: /Quick Draft/ }).first().click();
    await expect(page.locator('.react-flow')).toBeVisible();
    const palette = page.getByRole('dialog', { name: 'Commands' });
    const input = palette.getByRole('combobox');
    await expect(async () => {
      // ⌘K pressed before the editor listens for it opens nothing: asked again until it does.
      if (!(await palette.isVisible())) await page.keyboard.press('ControlOrMeta+k');
      await input.fill('', { timeout: 1_000 });
      await input.fill('order writ');
      await expect(palette.getByRole('option', { name: /Order writer/ })).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
    // Under its own heading, apart from what this diagram holds, and saying which diagram it is in.
    const found = palette.getByRole('group', { name: 'Other diagrams' }).getByRole('option', { name: /Order writer/ });
    await expect(found).toContainText('Online store');
    await found.click();
    await expect(page.locator('.react-flow__node.selected')).toContainText('Order writer');
    const back = page.getByRole('button', { name: /^Back to Untitled/ });
    await expect(back).toBeVisible();
    await back.click();
    await expect(back).toHaveCount(0);
    await expect(page.locator('.react-flow__node', { hasText: 'Order writer' })).toHaveCount(0);
  });

  test('says nothing goes by a name nobody used, and Escape closes it', async ({ page }) => {
    await example(page);
    await page.keyboard.press('ControlOrMeta+k');
    const dialog = page.getByRole('dialog', { name: 'Search the library' });
    await dialog.getByRole('combobox').fill('zzzqqq');
    await expect(dialog.getByText('Nothing here goes by that name.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });
});
