import { openGallery } from './library';
import { expect, test, type Page } from '@playwright/test';

/**
 * Projects in the browser: a flat grouping of diagrams in the Library. Made from the rail, filled
 * from a card's menu, searched by name, and deleted without losing a diagram.
 */

async function newCanvas(page: Page, title: string) {
  await page.getByRole('button', { name: 'Quick Draft' }).click();
  await expect(page.locator('.dc-editor')).toBeVisible();
  const titleField = page.getByLabel('Diagram title');
  await titleField.fill(title);
  await titleField.blur();
  await expect(page.locator('.dc-save')).toContainText('Saved locally');
  await page.getByRole('button', { name: 'Back to your diagrams' }).click();
  await openGallery(page);
}

const rail = (page: Page) => page.getByRole('navigation', { name: 'Library' });
const card = (page: Page, title: string) => page.locator('.dc-ws-card', { hasText: title });

test.describe('Projects', () => {
  test('create, move, search, and delete without losing the canvas', async ({ page }) => {
    await page.goto('/');
    await newCanvas(page, 'Checkout Flow');

    // In no project, a browser diagram is one of the Drafts.
    await rail(page).getByRole('button', { name: /^Drafts/ }).click();
    await expect(card(page, 'Checkout Flow')).toBeVisible();

    // A new project, from the rail; the Library shows it, empty.
    await rail(page).getByRole('button', { name: 'New project', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New project' });
    await dialog.getByLabel('Name').fill('Payments Platform');
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Payments Platform' })).toBeVisible();
    await expect(page.getByText('No diagrams here yet.')).toBeVisible();

    // Moved in from its card's menu.
    await rail(page).getByRole('button', { name: /^Drafts/ }).click();
    await card(page, 'Checkout Flow').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to project…' }).click();
    await page.getByRole('menu', { name: 'Move to project' }).getByRole('menuitemcheckbox', { name: 'Payments Platform' }).click();
    await expect(card(page, 'Checkout Flow')).toHaveCount(0);
    await rail(page).getByRole('button', { name: /^Payments Platform/ }).click();
    await expect(card(page, 'Checkout Flow')).toBeVisible();

    // Found by its project's name.
    await rail(page).getByRole('button', { name: /^Everything/ }).click();
    await page.getByRole('searchbox', { name: 'Find in the library' }).fill('payments platform');
    await expect(card(page, 'Checkout Flow')).toBeVisible();
    await page.getByRole('searchbox', { name: 'Find in the library' }).fill('');

    // Deleting the project keeps the diagram, in no project again.
    await rail(page).getByRole('button', { name: /^Payments Platform/ }).click();
    // What is done to the project itself is in its menu.
    await page.getByRole('button', { name: 'Project options' }).click();
    await page.getByRole('menuitem', { name: 'Delete project…' }).click();
    await page.getByRole('dialog', { name: 'Delete this project?' }).getByRole('button', { name: 'Delete' }).click();
    await expect(rail(page).getByRole('button', { name: /^Payments Platform/ })).toHaveCount(0);
    await rail(page).getByRole('button', { name: /^Drafts/ }).click();
    await expect(card(page, 'Checkout Flow')).toBeVisible();
  });

  test('a project is a folio: it starts where someone chose, says what it holds, and pins', async ({ page }) => {
    await page.goto('/');
    await newCanvas(page, 'Overview');
    await page.getByRole('button', { name: 'Home', exact: true }).click();
    await newCanvas(page, 'Checkout');
    for (const name of ['Payments', 'Shipping']) {
      await rail(page).getByRole('button', { name: 'New project', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'New project' });
      await dialog.getByLabel('Name').fill(name);
      await dialog.getByRole('button', { name: 'Create' }).click();
    }
    await rail(page).getByRole('button', { name: /^Everything/ }).click();
    for (const name of ['Overview', 'Checkout']) {
      await card(page, name).click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Move to project…' }).click();
      await page.getByRole('menu', { name: 'Move to project' }).getByRole('menuitemcheckbox', { name: 'Shipping' }).click();
    }

    // A plain project says what it holds and asks for nothing.
    await rail(page).getByRole('button', { name: /^Shipping/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Shipping' })).toBeVisible();
    await expect(page.locator('.dc-ws-facts')).toContainText('2 diagrams');
    const about = page.getByRole('region', { name: 'About Shipping' });
    await expect(about).toHaveCount(0);

    // Start here: chosen from a card's menu, opened from the top of the project, the file untouched.
    await card(page, 'Overview').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Start here' }).click();
    await expect(about.getByText('Start here', { exact: true })).toBeVisible();
    await about.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.getByLabel('Diagram title')).toHaveValue('Overview');
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    await expect(page.getByRole('heading', { name: 'Shipping', exact: true })).toBeVisible();

    // Pinned, it comes first among projects, before Payments.
    await page.getByRole('button', { name: 'Project options' }).click();
    await page.getByRole('menuitem', { name: 'Pin project' }).click();
    await page.getByRole('button', { name: 'Project options' }).click();
    await expect(page.getByRole('menuitem', { name: 'Unpin project' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(rail(page).locator('[data-drop-project], .dc-ws-rail-item').filter({ hasText: /^(Payments|Shipping)/ }).first()).toContainText('Shipping');
    await page.getByRole('button', { name: 'Home', exact: true }).click();
    await expect(page.getByRole('group', { name: 'Projects', exact: true }).locator('.dc-home-draft-name').first()).toHaveText('Shipping');
  });
});
