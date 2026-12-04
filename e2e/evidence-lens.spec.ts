import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/*
 * The Evidence lens: what every drawing cites in its connected source and how it stands in what was
 * last read. The diagram and the two readings are made as a person makes them (the shop, drawn from
 * its first reading, then changed; `fixtures/living/regen.ts`) and brought in through "Import a
 * snapshot…": the records are the app's own.
 */
const fixture = (name: string): Buffer => readFileSync(join(import.meta.dirname, 'fixtures', 'living', name));
const work = { document: fixture('shop.draftcanvas'), reviewed: fixture('reviewed.json'), current: fixture('current.json') };
/** Shapes of the diagram that cite the source. */
const CITED = (JSON.parse(work.document.toString('utf8')) as { nodes: { evidence?: unknown[] }[] }).nodes.filter((node) => (node.evidence ?? []).length > 0).length;

const sources = (page: Page) => page.getByRole('complementary', { name: 'Sources' });
const bar = (page: Page) => page.getByRole('region', { name: 'Evidence lens' });
const marks = (page: Page) => page.locator('.dc-lens-mark');

/**
 * Waits until the first reading is kept as what was reviewed (the device's baseline, in IndexedDB).
 * Nothing on the page says so, and a second reading brought in before it would be the first one.
 */
async function baselineKept(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      new Promise<boolean>((resolve) => {
        const opening = indexedDB.open('draft-canvas-sources');
        opening.onerror = () => resolve(false);
        opening.onsuccess = () => {
          const db = opening.result;
          if (!db.objectStoreNames.contains('baselines')) {
            db.close();
            resolve(false);
            return;
          }
          const count = db.transaction('baselines').objectStore('baselines').count();
          count.onsuccess = () => (db.close(), resolve(count.result > 0));
          count.onerror = () => (db.close(), resolve(false));
        };
      }),
  );
}

async function openWithChanges(page: Page): Promise<void> {
  await page.goto('/');
  const input = page.locator('input[type="file"]');
  await input.waitFor({ state: 'attached' });
  await input.setInputFiles({ name: 'shop.draftcanvas', mimeType: 'application/json', buffer: work.document });
  await expect(page.locator('.dc-editor')).toBeVisible();
  await page.getByRole('button', { name: /1 source/ }).click();
  const snapshot = sources(page).locator('input[type="file"]').first();
  // The first reading becomes what was reviewed; the second is compared with it.
  await snapshot.setInputFiles({ name: 'reviewed.json', mimeType: 'application/json', buffer: work.reviewed });
  await expect(sources(page).getByText(/^Read /)).toBeVisible();
  await baselineKept(page);
  await snapshot.setInputFiles({ name: 'current.json', mimeType: 'application/json', buffer: work.current });
  await expect(page.getByRole('button', { name: /3 to review/ })).toBeVisible();
}

test('marks what every drawing cites, and lists a drawing\'s references', async ({ page }) => {
  await openWithChanges(page);
  await sources(page).getByRole('button', { name: 'Evidence lens' }).click();

  await expect(bar(page)).toBeVisible();
  await expect(sources(page)).toBeHidden();
  await expect(bar(page)).toContainText('matched');
  await expect(bar(page)).toContainText('2 not found');
  // Every shape of the view that cites the source has a mark, and the store that went reads as not found.
  await expect(page.locator('.dc-lens-mark[data-kind="node"]')).toHaveCount(CITED);
  const store = page.getByRole('button', { name: /payments-mongo\.internal: Not found/ });
  await expect(store).toHaveAttribute('data-reading', 'not-found');

  await store.click();
  const card = page.getByRole('group', { name: 'What payments-mongo.internal cites' });
  await expect(card).toContainText('“payments-mongo.internal” is no longer found in shop.');
  await expect(card).toContainText('payments-service/build.gradle.kts');
  await expect(store).toHaveAttribute('aria-pressed', 'true');

  // The lens with a drawing's references listed: its marks, its card and its bar, as axe reads them.
  const structure = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']).disableRules(['color-contrast']).analyze();
  expect(structure.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
  const contrast = await new AxeBuilder({ page }).withRules(['color-contrast']).include('.dc-lens-bar').include('.dc-lens-card').include('.dc-lens-marks').analyze();
  expect(contrast.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);

  // Esc lets go of the drawing, then of the lens; its marks and its stylesheet go with it.
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  await expect(bar(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bar(page)).toBeHidden();
  await expect(marks(page)).toHaveCount(0);
  await expect(page.locator('style[data-dc-lens]')).toHaveCount(0);
});

test('shows what is kept as drawn as still read, and gives way to a review', async ({ page }) => {
  await openWithChanges(page);
  // Keep the store that is no longer found, in the review.
  await page.getByRole('button', { name: /3 to review/ }).click();
  const review = page.getByRole('region', { name: 'Review changes from source' });
  await expect(review).toBeVisible();
  // The store itself, not the connector to it, which says the same of its own.
  const GONE = '“payments-mongo.internal” is no longer found in shop.';
  const says = review.locator('.dc-tidy-bar-summary');
  for (let step = 0; step < 3 && (await says.textContent()) !== GONE; step += 1) await review.getByRole('button', { name: 'Next change' }).click();
  await expect(says).toHaveText(GONE);
  await review.getByRole('button', { name: 'Keep as drawn' }).click();
  await expect(says).not.toHaveText(GONE);

  // The lens and a review share the bar's place: one at a time.
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('Evidence lens');
  await page.getByRole('option', { name: /Evidence lens/ }).first().click();
  await expect(bar(page)).toBeVisible();
  await expect(review).toBeHidden();
  await expect(bar(page)).toContainText('1 kept as drawn');

  const store = page.getByRole('button', { name: /payments-mongo\.internal: Not found/ });
  await expect(store).toContainText('kept as drawn');
  await store.click();
  const card = page.getByRole('group', { name: 'What payments-mongo.internal cites' });
  await expect(card).toContainText('Kept as drawn: itself.');
  await expect(card).toContainText('“payments-mongo.internal” is no longer found in shop.');
});
