import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openGallery, openStarter } from './library';

/** The dedicated web Home, browser projects and the full Canvas Gallery. */
test.describe('Home screen', () => {
  test('the web sketchbook fits narrow screens and is accessible in both themes', async ({ page }) => {
    await page.goto('/');
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await expect(page.locator(':root')).toHaveAttribute('data-theme', theme);
      for (const width of [1200, 760, 375, 320]) {
        await page.setViewportSize({ width, height: 800 });
        const scene = page.getByRole('region', { name: 'Start drawing' });
        // A blank diagram is offered where there is room to draw one (`capability/policy.ts`). In a
        // smaller window Home says where drawing happens; opening and importing stay.
        if (width >= 760) {
          await expect(scene.getByRole('button', { name: 'Quick Draft' })).toBeVisible();
        } else {
          await expect(scene.getByText('Made for a larger screen')).toBeVisible();
          await expect(scene.getByRole('button', { name: 'Quick Draft' })).toHaveCount(0);
        }
        await expect(scene.getByRole('button', { name: 'Import a file' })).toBeVisible();
        expect(await page.locator('.dc-home').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
        // A theme switch eases colours over a few frames. Measured mid-ease, a grey sits between its
        // light and dark values and fails contrast in neither theme's real palette (seen on WebKit).
        await page.waitForFunction(() =>
          document.getAnimations().every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity),
        );
        const result = await new AxeBuilder({ page }).include('.dc-home').analyze();
        expect(result.violations).toEqual([]);
      }
    }
  });

  test('an empty Home keeps its separator and invitation, with no starters, tabs, or search', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/');
    await expect(page.locator('.dc-home')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(page.locator('.dc-web-start')).toHaveCSS('background-color', 'rgb(13, 110, 101)');
    await expect(page.locator('.dc-web-start')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(page.getByRole('heading', { name: /A little space.*A clearer picture/ })).toBeVisible();
    await expect(page.getByRole('tablist')).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Starters' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Search the library' })).toHaveCount(0);
    await expect(page.locator('.dc-home-shelf-head')).toHaveCSS('border-bottom-width', '1px');
    await expect(page.getByRole('button', { name: 'New project', exact: true })).toBeVisible();
  });

  test('a browser project can be created before any diagrams, and its single view has no tab or search', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Quick Draft' }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: 'New project' })).toBeFocused();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'New project', exact: true });
    await dialog.getByLabel('Name').fill('Architecture');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Show the Architecture project' })).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Search the library' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show the Architecture project' }).click();
    await expect(page.getByRole('heading', { name: 'Architecture', exact: true })).toBeVisible();
    await expect(page.getByText('No diagrams here yet.')).toBeVisible();
    await page.getByRole('button', { name: 'Home', exact: true }).click();
    await expect(page.locator('.dc-web-scene')).toBeVisible();
  });

  test('the first example brings back Continue working and search; shelf and gallery navigation work by keyboard', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Try an example' }).click();
    await expect(page.locator('.dc-node')).toHaveCount(6);
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    // The work and the projects together, no tabs.
    await expect(page.getByRole('heading', { level: 2 })).toContainText(['Continue working', 'Projects']);
    await expect(page.getByRole('tab')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Search the library' })).toBeVisible();
    await page.getByRole('button', { name: 'Quick Draft' }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: /^Online store\b/ })).toBeFocused();
    // Down to Projects and back up.
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: 'New project', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(page.getByRole('button', { name: /^Online store\b/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.dc-editor')).toBeVisible();
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    await openGallery(page);
    await expect(page.locator('.dc-ws-card')).toHaveCount(1);
    await page.locator('.dc-library-item').click();
    await expect(page.locator('.dc-editor')).toBeVisible();
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    await expect(page.locator('.dc-ws')).toBeVisible();
    await page.getByRole('button', { name: 'Home', exact: true }).click();
    await expect(page.locator('.dc-web-scene')).toBeVisible();
  });

  test('the Library fills the window however little it lists', async ({ page }) => {
    // Its wrapper on the web had no height, so the dotted page and the sidebar's hairline stopped
    // where the last card did and a tall window showed a band of plain colour beneath them.
    await page.setViewportSize({ width: 1280, height: 1400 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Try an example' }).click();
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    await openGallery(page);
    await expect(page.locator('.dc-ws-card')).toHaveCount(1);
    const height = await page.locator('.dc-ws').evaluate((element) => element.getBoundingClientRect().height);
    expect(Math.round(height)).toBe(1400);
  });

  test('search from Home opens the full gallery, searches, clears a miss, and Escape returns Home', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Try an example' }).click();
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    // The header's search is the library's own (⌘K); `/` still opens the gallery's search.
    await page.getByRole('button', { name: 'Search the library' }).click();
    await expect(page.getByRole('dialog', { name: 'Search the library' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Search the library' })).toHaveCount(0);
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('/');
    const search = page.getByRole('searchbox', { name: 'Find in the library' });
    await expect(search).toBeFocused();
    await search.fill('store');
    await expect(page.getByText('1 diagram matches “store”')).toBeVisible();
    await search.fill('zzz');
    await expect(page.getByText(/Nothing here goes by that name/)).toBeVisible();
    // Escape clears a search first, then leaves for Home.
    await page.keyboard.press('Escape');
    await expect(search).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(page.locator('.dc-web-scene')).toBeVisible();
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('/');
    await expect(page.getByRole('searchbox', { name: 'Find in the library' })).toBeFocused();
  });

  test('the gallery reflows real previews and keeps backup details compact in both themes', async ({ page }) => {
    await page.goto('/');
    await openStarter(page, 'Monolith');
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    await openGallery(page);
    for (let index = 0; index < 3; index++) {
      await page.locator('.dc-ws-card').first().click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
      await expect(page.locator('.dc-ws-card')).toHaveCount(index + 2);
    }
    for (const theme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await expect(page.locator(':root')).toHaveAttribute('data-theme', theme);
      // Beside the sidebar at 1200; under 760 the sidebar is a drawer and the page has the window.
      for (const [width, columns] of [[1200, 3], [760, 2], [375, 1]]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => page.locator('.dc-ws-cards-window').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(columns);
        await expect.poll(() => page.locator('.dc-ws-main').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      }
    }
    await expect(page.getByText('No recent backup')).toBeVisible();
    await expect(page.getByText(/Your last backup is missing/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Stored on this device Details' }).click();
    await expect(page.getByText(/Your last backup is missing/)).toBeVisible();
  });

  test('deleting the last draft leaves an empty Home without search or tabs, and Recently deleted brings it back', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Quick Draft' }).click();
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    await openGallery(page);
    await page.locator('.dc-ws-card').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await expect(page.locator('.dc-ws-card')).toHaveCount(0);
    await expect(page.getByText(/to Recently deleted/)).toBeVisible();
    await page.getByRole('button', { name: 'Home', exact: true }).click();
    await expect(page.locator('.dc-web-scene')).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Search the library' })).toHaveCount(0);
    await expect(page.locator('.dc-home-shelf-head')).toBeVisible();

    // Kept 30 days: Restore puts it back on Home.
    await page.getByRole('button', { name: /^Recently deleted/ }).click();
    const deleted = page.getByRole('region', { name: 'Recently deleted' });
    await expect(deleted.getByText(/Untitled/)).toBeVisible();
    await expect(deleted).toContainText(/goes for good on/);
    await deleted.getByRole('button', { name: /^Restore / }).click();
    await expect(deleted.getByText('Nothing has been deleted.')).toBeVisible();
    await page.getByRole('button', { name: 'Home', exact: true }).click();
    await expect(page.locator('.dc-home-draft')).toHaveCount(1);
    await expect(page.getByRole('button', { name: /^Recently deleted/ })).toHaveCount(0);

    // Deleted for good only after asking.
    await openGallery(page);
    await page.locator('.dc-ws-card').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await page.getByRole('navigation', { name: 'Library' }).getByRole('button', { name: /^Recently deleted/ }).click();
    await page.getByRole('button', { name: /^Delete .* now$/ }).click();
    await page.getByRole('dialog', { name: 'Delete for good?' }).getByRole('button', { name: 'Delete for good' }).click();
    // Nothing left anywhere: back to the empty Home.
    await expect(page.locator('.dc-web-scene')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Recently deleted/ })).toHaveCount(0);
    await expect(page.locator('.dc-home-draft')).toHaveCount(0);
  });

  test('the Library names an untitled sketch, lists it among unfinished thoughts and keeps a search as a collection', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Quick Draft' }).click();
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    await openGallery(page);
    // Nobody named it and it draws nothing nameable: "Untitled draft" and the day, said quietly.
    await expect(page.locator('.dc-ws-card-title[data-derived]')).toContainText(/^Untitled draft · \d{1,2} \w{3}$/);
    const rail = page.getByRole('navigation', { name: 'Library' });
    await rail.getByRole('button', { name: /^Unfinished thoughts/ }).click();
    await expect(page.getByText('Diagrams nobody has named yet, in no project.')).toBeVisible();
    await expect(page.locator('.dc-ws-card')).toHaveCount(1);

    await rail.getByRole('button', { name: /^Everything/ }).click();
    await page.getByRole('searchbox', { name: 'Find in the library' }).fill('untitled');
    await page.getByRole('button', { name: 'Save as collection…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Save as collection' });
    await dialog.getByRole('textbox').fill('Sketches');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('heading', { name: 'Sketches' })).toBeVisible();
    await expect(page.getByText(/Lists whatever matches “untitled”, as diagrams change/)).toBeVisible();
    await expect(page.locator('.dc-ws-card')).toHaveCount(1);
  });

  test('Continue working puts a pinned diagram first, and says so', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Older', 'Newer']) {
      await page.getByRole('button', { name: 'Quick Draft' }).click();
      await page.getByLabel('Diagram title').fill(name);
      await page.getByLabel('Diagram title').blur();
      await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    }
    const names = page.locator('.dc-home-draft-name');
    await expect(names).toHaveText(['Newer', 'Older']);
    await openGallery(page);
    await page.locator('.dc-ws-card', { hasText: 'Older' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Pin', exact: true }).click();
    await page.getByRole('button', { name: 'Home', exact: true }).click();
    await expect(names).toHaveText(['Older', 'Newer']);
    await expect(page.locator('.dc-home-draft-meta').first()).toContainText('Pinned');
  });

  test('Quick Look lists diagrams naming the same parts, says which, and forgets one dismissed', async ({ page }, testInfo) => {
    const service = (id: string, text: string, x: number) => ({ id, type: 'service', x, y: 100, width: 160, height: 70, z: 0, text });
    const file = (id: string, title: string, names: string[]) => {
      const path = testInfo.outputPath(`${id}.draftcanvas`);
      writeFileSync(path, JSON.stringify({ format: 'draft-canvas', version: 1, metadata: { id, title, createdAt: 1, updatedAt: 2 }, nodes: names.map((name, i) => service(`${id}-${i}`, name, i * 300)), edges: [], viewport: { x: 0, y: 0, zoom: 1 } }));
      return path;
    };
    await page.goto('/');
    for (const path of [file('checkout', 'Checkout', ['Orders', 'Payments', 'Cart']), file('billing', 'Billing', ['Payments', 'Orders', 'Invoices'])]) {
      await page.locator('input[type="file"]').first().setInputFiles(path);
      await expect(page.locator('.dc-editor')).toBeVisible();
      await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    }
    await openGallery(page);
    // Read in the background on Home and in the Library: asked until it has been.
    await expect(async () => {
      await page.locator('.dc-ws-card-open', { hasText: 'Checkout' }).focus();
      await page.keyboard.press('Space');
      await expect(page.getByRole('region', { name: 'Related diagrams' })).toBeVisible({ timeout: 1_500 });
    }).toPass({ timeout: 20_000 });
    const related = page.getByRole('region', { name: 'Related diagrams' });
    await expect(related).toContainText('Billing');
    await expect(related).toContainText('names 2 of the same parts (Payments, Orders)');
    await related.getByRole('button', { name: 'Not related: Billing' }).click();
    await expect(related).toHaveCount(0);
  });

  test('opens where it left off when asked to, and on Home when that diagram is gone', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Quick Draft' }).click();
    await page.getByLabel('Diagram title').fill('Resume me');
    await page.getByLabel('Diagram title').blur();
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    await page.getByRole('button', { name: 'Search the library' }).click();
    const search = page.getByRole('dialog', { name: 'Search the library' });
    await search.getByRole('combobox').fill('when draft canvas starts');
    await search.getByRole('option', { name: /Open the last diagram when Draft Canvas starts/ }).click();

    await page.goto('/');
    await expect(page.locator('.dc-editor')).toBeVisible();
    await expect(page.getByLabel('Diagram title')).toHaveValue('Resume me');

    // Gone (deleted), it opens on Home and says why.
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    await page.getByRole('button', { name: 'Delete Resume me', exact: true }).click();
    await expect(page.getByText('Moved Resume me to Recently deleted')).toBeVisible();
    await page.goto('/');
    await expect(page.locator('.dc-web-scene')).toBeVisible();
    await expect(page.getByText(/had open last isn’t in this browser any more/)).toBeVisible();
  });

  test('Connections centres one diagram, groups what relates by why, and steps out and back', async ({ page }, testInfo) => {
    const service = (id: string, text: string, x: number) => ({ id, type: 'service', x, y: 100, width: 160, height: 70, z: 0, text });
    const file = (id: string, title: string, names: string[]) => {
      const path = testInfo.outputPath(`${id}.draftcanvas`);
      writeFileSync(path, JSON.stringify({ format: 'draft-canvas', version: 1, metadata: { id, title, createdAt: 1, updatedAt: 2 }, nodes: names.map((name, i) => service(`${id}-${i}`, name, i * 300)), edges: [], viewport: { x: 0, y: 0, zoom: 1 } }));
      return path;
    };
    await page.goto('/');
    for (const path of [file('checkout', 'Checkout', ['Orders', 'Payments', 'Cart']), file('billing', 'Billing', ['Payments', 'Orders', 'Invoices']), file('ledger', 'Ledger', ['Invoices', 'Payments', 'Accounts'])]) {
      await page.locator('input[type="file"]').first().setInputFiles(path);
      await expect(page.locator('.dc-editor')).toBeVisible();
      await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    }
    await openGallery(page);
    const connections = page.getByRole('region', { name: /^Connections of/ });
    await expect(async () => {
      await page.locator('.dc-ws-card', { hasText: 'Checkout' }).click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Show connections' }).click();
      await expect(connections.getByRole('group', { name: /Names the same parts/ }).getByRole('button', { name: /^Billing/ })).toBeVisible({ timeout: 1_500 });
    }).toPass({ timeout: 20_000 });
    await expect(connections).toHaveAccessibleName('Connections of Checkout');
    await expect(connections.getByRole('group', { name: /Names the same parts/ })).toContainText('names 2 of the same parts (Payments, Orders)');

    // One step out: Billing in the middle, and Ledger beside it; Back returns, Back to the list leaves.
    await connections.getByRole('group', { name: /Names the same parts/ }).getByRole('button', { name: /^Billing/ }).click();
    await expect(connections).toHaveAccessibleName('Connections of Billing');
    await expect(connections.getByRole('group', { name: /Names the same parts/ })).toContainText('Ledger');
    const result = await new AxeBuilder({ page }).include('.dc-ws-connections').analyze();
    expect(result.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')).toEqual([]);
    await connections.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(connections).toHaveAccessibleName('Connections of Checkout');
    await connections.getByRole('button', { name: 'Back to the list' }).click();
    await expect(page.locator('.dc-ws-card')).toHaveCount(3);
  });

  test('a diagram is renamed, duplicated and deleted from the Home shelf', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Quick Draft' }).click();
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    const names = page.locator('.dc-home-draft-name');
    await page.locator('.dc-home-card').hover();
    await page.getByRole('button', { name: /^Rename Untitled/ }).click();
    await page.getByRole('dialog').getByRole('textbox').fill('Checkout');
    await page.keyboard.press('Enter');
    await expect(names).toHaveText(['Checkout']);
    await page.getByRole('button', { name: 'Duplicate Checkout', exact: true }).click();
    await expect(names).toHaveCount(2);
    await page.getByRole('button', { name: 'Delete Checkout', exact: true }).click();
    await expect(names).toHaveCount(1);
    // The deleted card's button is gone, so focus lands on the card that took its place.
    await expect(page.locator('.dc-home-draft')).toBeFocused();
  });
});
