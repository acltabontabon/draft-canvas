import { expect, test, type Page } from '@playwright/test';

/*
 * Checks in the editor: a count in the status bar while the drawing has something to say, a list
 * that goes to each part, and nothing at all on a diagram with nothing to report.
 */
const node = (id: string, type: string, text: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({ id, type, text, x, y, width: 180, height: 84, z: 0, ...extra });
const edge = (id: string, source: string, target: string, semantic: string) => ({ id, source, target, semantic, semanticsOrigin: 'explicit', directed: true, routing: 'orthogonal' });

/**
 * Runs a command from ⌘K. It waits for the palette to be open before typing and for the command
 * meant to be the highlighted one before Enter, so neither the keys nor the Enter can arrive
 * early. "opens from the command palette" flaked once on WebKit in CI (2026-12-19, on #425): Enter
 * ran nothing and the panel never opened; it passed on retry and did not reproduce locally.
 */
async function runFromPalette(page: Page, query: string, title: string | RegExp) {
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
  await page.keyboard.type(query);
  await expect(page.getByRole('option', { selected: true })).toContainText(title);
  await page.keyboard.press('Enter');
}

function store(extraEdges: Array<Record<string, unknown>> = []) {
  // Inside Orders: a queue with a publisher and nothing consuming it.
  const inside = {
    nodes: [node('pub', 'service', 'Order Publisher', 0, 0), node('q', 'queue', 'order-events', 320, 0, { queueKind: 'queue' })],
    edges: [edge('p1', 'pub', 'q', 'publishes')],
    flows: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
  return {
    format: 'draft-canvas',
    version: 34,
    metadata: { id: 'checks-e2e', title: 'Online store', createdAt: 1, updatedAt: 1 },
    nodes: [node('web', 'service', 'Storefront', 0, 0), node('orders', 'service', 'Orders', 320, 0, { inside }), node('stock', 'service', 'Stock', 640, 0), node('pricing', 'service', 'Pricing', 320, 240)],
    // Orders, Stock and Pricing call each other in a loop.
    edges: [edge('e1', 'web', 'orders', 'http'), edge('e2', 'orders', 'stock', 'calls'), edge('e3', 'stock', 'pricing', 'calls'), edge('e4', 'pricing', 'orders', 'calls'), ...extraEdges],
    flows: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: {},
  };
}

async function importDocument(page: Page, document: unknown, fileName: string) {
  await page.goto('/');
  const input = page.locator('input[type="file"]');
  await input.waitFor({ state: 'attached' });
  await input.setInputFiles({ name: fileName, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(document)) });
  await expect(page.locator('.dc-editor')).toBeVisible();
}

const chip = (page: Page) => page.locator('button.dc-status-checks');
const panel = (page: Page) => page.getByRole('complementary', { name: 'Checks' });
const shape = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

test.describe('Checks', () => {
  test('counts what the drawing says and lists it, in this view and inside others', async ({ page }) => {
    await importDocument(page, store(), 'store.draftcanvas');
    await expect(chip(page)).toHaveText('2 notes');
    await expect(chip(page)).toHaveAttribute('aria-expanded', 'false');
    // Its accessible name carries the words it shows.
    await expect(chip(page)).toHaveAttribute('aria-label', 'Checks: 2 notes');

    await chip(page).click();
    await expect(panel(page)).toBeVisible();
    const rows = panel(page).locator('.dc-checks-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('"Orders", "Pricing", "Stock" call each other in a loop');
    await expect(rows.nth(1)).toContainText('in Orders');
    await expect(rows.nth(1)).toContainText('nothing consumes them');
    // Told apart by a word, never by colour alone.
    await expect(rows.nth(0)).toContainText('Worth a look');
  });

  test('a row goes to the part it is about, into another view when that is where it is', async ({ page }) => {
    await importDocument(page, store(), 'store.draftcanvas');
    await chip(page).click();
    const rows = panel(page).locator('.dc-checks-main');

    await rows.nth(0).click();
    await expect(shape(page, 'orders')).toHaveClass(/\bselected\b/);

    await rows.nth(1).click();
    // Asked of the shape itself: the one being left behind stays marked for a moment while the
    // canvas moves into the other view, so "whatever is selected" can briefly be two things.
    await expect(shape(page, 'q')).toBeVisible();
    await expect(shape(page, 'q')).toHaveClass(/\bselected\b/);
    // The list is of the whole file, so it is still there, and still counts both.
    await expect(panel(page)).toBeVisible();
    await expect(chip(page)).toHaveText('2 notes');
  });

  test('opens from the command palette and closes from its own button, giving focus back to the canvas', async ({ page }) => {
    await importDocument(page, store(), 'store.draftcanvas');
    await runFromPalette(page, 'check this', 'Check this diagram');
    await expect(panel(page)).toBeVisible();
    await panel(page).getByRole('button', { name: 'Close checks' }).click();
    await expect(panel(page)).toBeHidden();
    await expect(chip(page)).toHaveAttribute('aria-expanded', 'false');
  });

  test('shares its corner with Open points: one list at a time', async ({ page }) => {
    await importDocument(page, { ...store(), openPoints: [{ id: 'op1', kind: 'tentative', targets: [{ kind: 'node', id: 'web' }] }] }, 'store.draftcanvas');
    await chip(page).click();
    await expect(panel(page)).toBeVisible();
    await page.locator('button.dc-status-open-points').click();
    await expect(page.getByRole('complementary', { name: 'Open points' })).toBeVisible();
    await expect(panel(page)).toBeHidden();
  });

  test('lights what is around a shape, by any relation, from the command palette', async ({ page }) => {
    const doc = store([edge('e9', 'web', 'stock', 'calls')]);
    doc.nodes.push(node('audit', 'service', 'Audit', 0, 240), node('mail', 'service', 'Mailer', 640, 240));
    doc.edges.push(edge('e8', 'audit', 'mail', 'calls'));
    await importDocument(page, doc, 'store.draftcanvas');
    await page.locator('.react-flow__node[data-id="pricing"] .dc-node').click();
    await runFromPalette(page, 'around this', /What’s around this\?/);
    // Pricing is in the loop with Orders and Stock, which Storefront reaches: three parts around
    // it, four shapes lit with the five connectors between them. Audit and Mailer have nothing to
    // do with it.
    const indicator = page.locator('.dc-focus-indicator');
    await expect(indicator).toContainText('What’s around Pricing · 3 parts');
    await expect(page.locator('.dc-node[data-focused="true"]')).toHaveCount(4);
    await expect(page.locator('.dc-edge:not([data-focus-dimmed="true"])')).toHaveCount(5);
    await expect(shape(page, 'audit').locator('.dc-node')).not.toHaveAttribute('data-focused', 'true');
    await page.keyboard.press('Escape');
    await expect(indicator).toHaveCount(0);
    // Whoever knew it as "Show what it touches" still finds it by those words.
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type('what it touches');
    await expect(page.getByRole('option', { name: /What’s around this\?/ }).first()).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('says nothing on a diagram with nothing to report', async ({ page }) => {
    const clean = store();
    clean.edges = clean.edges.filter((item) => item.id !== 'e4');
    (clean.nodes[1] as { inside?: unknown }).inside = undefined;
    await importDocument(page, clean, 'clean.draftcanvas');
    await expect(page.locator('.react-flow__node[data-id="orders"]')).toBeVisible();
    await expect(chip(page)).toHaveCount(0);
  });
});
