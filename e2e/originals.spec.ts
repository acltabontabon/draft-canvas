import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { create } from './canvas';
import { openGallery } from './library';
import { consistent, isV1Body, seedV1, snapshot, v1Document } from './v1Storage';

/**
 * Diagrams from before 2.0, in a real browser. 1.x rows are written past the app (`v1Storage.ts`)
 * into a database shaped the way 1.22.1 left it; the app then opens it at v5. What is asserted is
 * read past the app too: the stored bytes, never the editor's idea of them.
 */

const saved = (page: Page) => expect(page.locator('.dc-save')).toContainText('Saved locally', { timeout: 15_000 });

async function openDiagram(page: Page, id: string, title?: string) {
  await page.goto(`/#doc=${encodeURIComponent(id)}`);
  await expect(page.locator('.dc-editor')).toBeVisible();
  if (title === undefined) return;
  // From one diagram to another the editor never leaves the screen: the diagram being left stays
  // under the opening veil until the next has arrived, and a tool armed on it then is put down by
  // the switch. So wait for the one asked for, drawn and uncovered.
  await expect(page.getByLabel('Diagram title')).toHaveValue(title);
  await expect(page.locator('.dc-opening-veil')).toHaveCount(0);
}

async function editAndSave(page: Page, at = { x: 520, y: 420 }) {
  await create(page, 'Service', at);
  await saved(page);
}

async function backToLibrary(page: Page) {
  await page.getByRole('button', { name: 'Back to your diagrams' }).click();
  await openGallery(page);
}

test('a v34 diagram stays byte-identical through open, backup and rename; the first edit keeps one original', async ({ page }) => {
  await seedV1(page, [{ document: v1Document('main-food-delivery.draftcanvas', 'v34-food', 'Food delivery') }]);
  const before = (await snapshot(page)).bodies['v34-food']!;

  // Open it and look around: nothing is written.
  await openDiagram(page, 'v34-food');
  await page.mouse.move(600, 400);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(2500);
  let now = await snapshot(page);
  expect(now.version).toBe(5);
  expect(now.bodies['v34-food']).toBe(before);
  expect(now.originals).toEqual([]);

  // Back up everything: still nothing written.
  await backToLibrary(page);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Library options' }).click();
  await page.getByRole('menuitem', { name: 'Back up all diagrams' }).click();
  await download;
  now = await snapshot(page);
  expect(now.bodies['v34-food']).toBe(before);
  expect(now.originals).toEqual([]);

  // Rename it: the row is replaced, and the 1.x row is kept exactly.
  await page.locator('.dc-ws-card', { hasText: 'Food delivery' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename…' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('Food delivery 2');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Food delivery 2').first()).toBeVisible();
  now = await snapshot(page);
  expect(isV1Body(now.bodies['v34-food'])).toBe(false);
  expect(now.originals).toHaveLength(1);
  expect(now.originals[0]!.row).toBe(before);
  expect(now.originals[0]!.key).toEqual(['v34-food', 'b_v1_v34-food']);

  // Edits after that keep nothing more: the row is 2.x's now.
  await openDiagram(page, 'v34-food');
  await editAndSave(page);
  expect((await snapshot(page)).originals).toHaveLength(1);
});

test('the first save of a 1.x diagram keeps exactly one original, in the same write', async ({ page }) => {
  await seedV1(page, [{ document: v1Document('main-online-store.draftcanvas', 'v23-store', 'Online store') }]);
  const before = (await snapshot(page)).bodies['v23-store']!;
  await openDiagram(page, 'v23-store');
  await editAndSave(page);
  await editAndSave(page, { x: 760, y: 420 });
  const now = await snapshot(page);
  expect(now.originals).toHaveLength(1);
  expect(now.originals[0]!.row).toBe(before);
  expect(consistent(before, now, 'v23-store')).toBe(true);
});

test('an encrypted 1.x row leaves exactly one ciphertext original, and no new plaintext is kept', async ({ page }) => {
  const document = v1Document('v1.12.0-typical.draftcanvas', 'enc-typical', 'Encrypted typical');
  await seedV1(page, [{ document, encrypt: true }]);
  const before = (await snapshot(page)).bodies['enc-typical']!;
  expect(JSON.parse(before)).toHaveProperty('ciphertext');
  await openDiagram(page, 'enc-typical');
  await editAndSave(page);
  await editAndSave(page, { x: 760, y: 420 });
  const now = await snapshot(page);
  expect(now.originals).toHaveLength(1);
  // The stored ciphertext and IV, byte for byte.
  expect(now.originals[0]!.row).toBe(before);
  expect(String((now.originals[0]!.key as string[])[1])).toMatch(/^iv:[0-9a-f]{24}$/);
  // Plaintext only where 1.12+ already writes it, the live row: not in what was kept, not in web storage.
  const words = (document.nodes as { text?: string }[]).map((node) => node.text).find((text) => text && text.length > 6)!;
  expect(now.originals[0]!.row).not.toContain(words);
  const webStorage = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(webStorage).not.toContain(words);
});

test('two tabs editing the same 1.x diagram keep exactly one original', async ({ context, page }) => {
  await seedV1(page, [{ document: v1Document('main-bff.draftcanvas', 'v34-bff', 'Backend for frontend') }]);
  const before = (await snapshot(page)).bodies['v34-bff']!;
  const other = await context.newPage();
  await openDiagram(page, 'v34-bff');
  await openDiagram(other, 'v34-bff');
  // Clear of every drawn shape: the strip right of the Streaming platform boundary, under any fit.
  await Promise.all([create(page, 'Service', { x: 1150, y: 220 }), create(other, 'Service', { x: 1150, y: 460 })]);
  // One saves; the other finds the row changed and asks.
  await expect
    .poll(async () => (await page.locator('.dc-save-conflict').count()) + (await other.locator('.dc-save-conflict').count()), { timeout: 15_000 })
    .toBe(1);
  const now = await snapshot(page);
  expect(now.originals).toHaveLength(1);
  expect(consistent(before, now, 'v34-bff')).toBe(true);
});

test('a full disk while keeping the original saves nothing, and a reload brings the edit back', async ({ page }) => {
  await page.addInitScript(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
      if (this.name === 'originals' && sessionStorage.getItem('e2e:full') === 'on') {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      }
      return add.apply(this, args);
    };
  });
  await seedV1(page, [{ document: v1Document('main-saga-choreography.draftcanvas', 'v25-saga', 'Saga') }]);
  const before = (await snapshot(page)).bodies['v25-saga']!;
  // By name, so the diagram is drawn and uncovered before its shapes are counted: `count()` does
  // not wait, and read while the diagram was still opening (WebKit, CI) it answered 0, so the
  // reload below was held to one shape where there were thirteen.
  await openDiagram(page, 'v25-saga', 'Saga');
  await expect(page.locator('.react-flow__node')).not.toHaveCount(0);
  const nodes = await page.locator('.react-flow__node').count();
  await page.evaluate(() => sessionStorage.setItem('e2e:full', 'on'));
  await create(page, 'Service', { x: 520, y: 420 });
  const bar = page.locator('.dc-status');
  await expect(bar.locator('.dc-save')).toHaveText('Couldn’t keep the 1.x copy — not saved', { timeout: 15_000 });
  await expect(bar).toContainText('free some space and retry');
  let now = await snapshot(page);
  expect(now.bodies['v25-saga']).toBe(before);
  expect(now.originals).toEqual([]);

  // Room again, and a reload: the edit comes back from the reload stash and is saved, original first.
  await page.evaluate(() => sessionStorage.removeItem('e2e:full'));
  await page.reload();
  await expect(page.locator('.dc-editor')).toBeVisible();
  await expect(page.locator('.react-flow__node')).toHaveCount(nodes + 1);
  await saved(page);
  now = await snapshot(page);
  expect(now.originals).toHaveLength(1);
  expect(now.originals[0]!.row).toBe(before);
});

test('a page closed in the middle of keeping the original leaves the body and its original consistent', async ({ context, page }) => {
  await page.addInitScript(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
      const request = add.apply(this, args);
      if (this.name === 'originals' && sessionStorage.getItem('e2e:kill') === 'on') {
        // Say so, then hold the transaction open while the test closes the page under it.
        console.warn('e2e:original-queued');
        const until = Date.now() + 3000;
        while (Date.now() < until) {
          /* busy: the transaction cannot commit while this runs */
        }
      }
      return request;
    };
  });
  await seedV1(page, [{ document: v1Document('main-ride-hailing.draftcanvas', 'v34-ride', 'Ride hailing') }]);
  const before = (await snapshot(page)).bodies['v34-ride']!;
  await openDiagram(page, 'v34-ride');
  await page.evaluate(() => sessionStorage.setItem('e2e:kill', 'on'));
  const queued = page.waitForEvent('console', { predicate: (message) => message.text() === 'e2e:original-queued', timeout: 20_000 });
  await create(page, 'Service', { x: 520, y: 420 });
  await queued;
  await page.close({ runBeforeUnload: false });

  const after = await context.newPage();
  await after.goto('/src/product.ts');
  const now = await snapshot(after);
  expect(consistent(before, now, 'v34-ride')).toBe(true);
});

test('Settings lists the copies from before 2.0, downloads them protected or plain, and removes them', async ({ page }) => {
  await seedV1(page, [
    { document: v1Document('main-shopify-inventory.draftcanvas', 'v25-shop', 'Shop inventory') },
    { document: v1Document('v1.9.0-payments-empty.draftcanvas', 'enc-pay', 'Payments'), encrypt: true },
  ]);
  for (const [id, title] of [['v25-shop', 'Shop inventory'], ['enc-pay', 'Payments']] as const) {
    await openDiagram(page, id, title);
    await editAndSave(page);
  }
  expect((await snapshot(page)).originals).toHaveLength(2);

  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  await page.keyboard.type('History settings');
  await page.keyboard.press('Enter');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const row = settings.locator('.dc-prefs-row').filter({ hasText: 'Copies from before 2.0' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('2 diagrams');
  const storage = settings.locator('section.dc-prefs-section').filter({ has: page.getByRole('heading', { name: 'Storage', exact: true }) });
  await storage.evaluate((section) => section.scrollIntoView({ block: 'end' }));
  await settings.screenshot({ path: test.info().outputPath('copies-from-before-2.0.png') });

  // Protected is the default, because one of them was stored encrypted.
  await row.getByRole('button', { name: 'Download…' }).click();
  const form = settings.getByRole('group', { name: 'Download copies from before 2.0' });
  await expect(form.getByRole('radio', { name: /Protected/ })).toBeChecked();
  await storage.evaluate((section) => section.scrollIntoView({ block: 'end' }));
  await settings.screenshot({ path: test.info().outputPath('copies-download-protected.png') });
  await form.getByLabel('Passphrase', { exact: true }).fill('correct horse');
  await form.getByLabel('Confirm passphrase').fill('correct horse');
  let download = page.waitForEvent('download');
  await form.getByRole('button', { name: 'Download', exact: true }).click();
  let file = await download;
  expect(file.suggestedFilename()).toMatch(/^draft-canvas-before-2\.0-protected-\d{4}-\d{2}-\d{2}\.zip$/);
  let bytes = readFileSync((await file.path())!).toString('latin1');
  expect(bytes).toContain('diagram-001.dcenc');
  expect(bytes).toContain('diagram-002.dcenc');
  expect(bytes).not.toContain('Shop inventory');
  await expect(settings.getByText('Downloaded 2 diagrams from before 2.0.')).toBeVisible();

  // Plain needs choosing, and says how many were encrypted.
  await row.getByRole('button', { name: 'Download…' }).click();
  await form.getByRole('radio', { name: /Plain backup/ }).check();
  await expect(form).toContainText('1 of these 2 diagrams was stored encrypted in this browser. This backup is not.');
  await storage.evaluate((section) => section.scrollIntoView({ block: 'end' }));
  await settings.screenshot({ path: test.info().outputPath('copies-download-plain.png') });
  download = page.waitForEvent('download');
  await form.getByRole('button', { name: 'Download', exact: true }).click();
  file = await download;
  bytes = readFileSync((await file.path())!).toString('latin1');
  expect(bytes).toContain('diagram-001.draftcanvas');
  expect(bytes).toContain('projects.json');

  // Remove asks first, and leaves the diagrams and the key store alone.
  await row.getByRole('button', { name: 'Remove…' }).click();
  await settings.getByRole('button', { name: 'Remove copies' }).click();
  await expect(settings.getByText('The copies from before 2.0 were removed from this browser.')).toBeVisible();
  await expect(row).toHaveCount(0);
  const after = await snapshot(page);
  expect(after.originals).toEqual([]);
  expect(Object.keys(after.bodies).sort()).toEqual(['enc-pay', 'v25-shop']);
  const keys = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const request = indexedDB.open('draft-canvas-keys');
        request.onsuccess = () => {
          const count = request.result.transaction('keys').objectStore('keys').count();
          count.onsuccess = () => resolve(count.result);
        };
      }),
  );
  expect(keys).toBe(1);
});

test('a conflict between tabs offers Keep both first, and keeps both', async ({ context, page }) => {
  await seedV1(page, [{ document: v1Document('main-bff.draftcanvas', 'both', 'Checkout') }]);
  const other = await context.newPage();
  await openDiagram(page, 'both');
  await openDiagram(other, 'both');
  await editAndSave(page);
  await create(other, 'Service', { x: 760, y: 420 });
  const choices = other.locator('.dc-save-conflict');
  await expect(choices).toBeVisible({ timeout: 15_000 });
  await expect(choices.getByRole('button').first()).toHaveText('Keep both');
  await choices.getByRole('button', { name: 'Keep both' }).click();
  await expect(other.getByLabel('Diagram title')).toHaveValue('Checkout copy');
  await saved(other);
  await backToLibrary(other);
  await expect(other.getByText('Checkout copy').first()).toBeVisible();
  const now = await snapshot(other);
  expect(Object.keys(now.bodies)).toHaveLength(2);
  expect(now.originals).toHaveLength(1);
});
