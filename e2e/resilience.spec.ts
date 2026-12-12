import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { node, type OutageDocument } from './fixtures/outage';

/**
 * The journey this was built for, by hand and with nothing opened but what the gesture offers:
 * one database, a standby for it in another zone, the path a caller takes to it, the primary and
 * then the whole zone taken down, and the outage presented. Details is never opened.
 */

/** A shopper buys through Checkout, which writes to one database. */
function shop(): OutageDocument {
  return {
    format: 'draft-canvas',
    version: 22,
    metadata: { id: 'resilience-journey', title: 'Orders', createdAt: 1, updatedAt: 2 },
    nodes: [
      node('shopper', 'actor', 'Shopper', 0, 40, { width: 120, height: 110, actorKind: 'human' }),
      node('checkout', 'service', 'Checkout', 260, 50, { serviceKind: 'api' }),
      node('db', 'database', 'Orders DB', 262, 300, { databaseKind: 'sql' }),
    ],
    edges: [
      { id: 'buys', source: 'shopper', target: 'checkout', directed: true, routing: 'smoothstep', semantic: 'calls' },
      { id: 'writes', source: 'checkout', target: 'db', directed: true, routing: 'smoothstep', semantic: 'writes' },
    ],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: { showSequence: true, grid: 'dots', background: { enabled: false, fit: 'cover', dim: 0.55, blur: 0 } },
    flows: [],
  };
}

async function open(page: Page) {
  await page.goto('/');
  const input = page.locator('input[type="file"]');
  await input.waitFor({ state: 'attached' });
  await input.setInputFiles({ name: 'orders.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(shop())) });
  await expect(page.locator('.dc-editor')).toBeVisible();
}

const shape = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"] .dc-node`);
const shapes = (page: Page) => page.locator('.react-flow__node');
const headline = (page: Page) => page.locator('.dc-outage-headline');

/** Runs a command the way a person finds one: ⌘K, its name, Enter. */
async function run(page: Page, title: string) {
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Commands' });
  await expect(palette).toBeVisible();
  await page.keyboard.type(title);
  await expect(palette.getByRole('option', { selected: true })).toContainText(title);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
}

/** Serious and critical axe findings outside the drawing, as `a11y.spec.ts` holds every surface to. */
async function scan(page: Page, where: string) {
  // Panels fade in, and a colour sampled mid-fade is a blend. Only what ends is waited for: a route
  // that carries on in an outage moves for as long as the outage is open.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
  const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'];
  const structure = await new AxeBuilder({ page }).withTags(tags).disableRules(['color-contrast']).analyze();
  const contrast = await new AxeBuilder({ page }).withRules(['color-contrast']).exclude('.react-flow__renderer').analyze();
  const failing = [...structure.violations, ...contrast.violations].filter((violation) => violation.impact === 'serious' || violation.impact === 'critical');
  expect(failing.map((violation) => `${violation.id}: ${violation.nodes.map((entry) => entry.target.join(' ')).join(', ')}`).join('\n'), where).toBe('');
}

test.describe('Replicas, standbys and zones', () => {
  test('adds a standby in another zone, walks the zone it stood in for, and presents it', async ({ page }) => {
    await open(page);
    await expect(shapes(page)).toHaveCount(3);

    // One gesture: a standby for the database, previewed before anything changes.
    await shape(page, 'db').click();
    await run(page, 'Add standby');
    const bar = page.getByRole('region', { name: 'Add standby for Orders DB preview' });
    await expect(bar).toBeVisible();
    await expect(shapes(page)).toHaveCount(3);

    // Where it goes, and the one thing nobody can assume: how Checkout reaches it.
    await bar.getByRole('group', { name: 'Where it goes' }).getByRole('button', { name: 'Another zone' }).click();
    await bar.getByRole('button', { name: 'Path from Checkout' }).click();
    await scan(page, 'the preview of a standby');
    await bar.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(bar).toBeHidden();

    // A zone round the database, one beside it, the standby in that, and a path held in reserve.
    await expect(shapes(page)).toHaveCount(6);
    await expect(page.locator('.react-flow__node', { hasText: 'Zone A' })).toHaveCount(1);
    await expect(page.locator('.react-flow__node', { hasText: 'Zone B' })).toHaveCount(1);
    await expect(page.locator('.react-flow__node', { hasText: 'Orders DB' })).toHaveCount(2);
    await expect(page.locator('.dc-edge[data-reserve="true"]')).toHaveCount(1);
    // Nothing is left selected over what was just drawn, and no panel was opened to get here.
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Details' })).toHaveCount(0);

    // The walk lists what fails together first, and reads the zone as a whole.
    await page.locator('.dc-status-outage').click();
    const card = page.locator('.dc-outage-card');
    await expect(card.getByRole('heading', { name: 'Fails together' })).toBeVisible();
    await card.getByRole('button', { name: /Zone A/ }).click();
    await expect(headline(page)).toContainText('Zone A, the whole zone, is down.');
    await expect(headline(page)).toContainText('stands in');
    await expect(shape(page, 'db')).toHaveAttribute('data-outage', 'down');
    await expect(page.locator('.dc-node[data-outage="standing-in"]')).toHaveCount(1);
    await expect(shape(page, 'checkout')).toHaveAttribute('data-outage', 'rerouted');
    // Service standing in does not settle the data: said apart, and never as a recovery.
    await expect(card.getByRole('heading', { name: "Still open once it's back" })).toBeVisible();
    await expect(card).toContainText('nothing drawn says whether a write waits for the copy');
    await expect(headline(page)).not.toContainText(/recover|fails over/i);
    await scan(page, 'an outage with something standing in');

    // Presenting keeps the outage as it stands, with nothing in it that edits.
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(page.getByRole('button', { name: 'Exit presentation' })).toBeVisible();
    await expect(page.locator('.dc-canvas')).toHaveAttribute('data-outage', 'on');
    await expect(headline(page)).toContainText('Zone A, the whole zone, is down.');
    await expect(page.locator('.dc-outage-actions')).toHaveCount(0);

    // Escape backs out one thing at a time: the outage, then the presentation.
    await page.keyboard.press('Escape');
    await expect(page.locator('.dc-canvas')).not.toHaveAttribute('data-outage', 'on');
    await expect(page.getByRole('button', { name: 'Exit presentation' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Exit presentation' })).toHaveCount(0);

    // All of it was one step.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(shapes(page)).toHaveCount(3);
    await expect(page.locator('.dc-edge[data-reserve="true"]')).toHaveCount(0);
  });

  test('a replica is a copy and nothing more, and cancelling a preview changes nothing', async ({ page }) => {
    await open(page);
    await shape(page, 'db').click();
    await run(page, 'Add replica');
    const bar = page.getByRole('region', { name: 'Add replica for Orders DB preview' });
    await expect(bar).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(bar).toBeHidden();
    await expect(shapes(page)).toHaveCount(3);

    await shape(page, 'db').click();
    await run(page, 'Add replica');
    await page.getByRole('region', { name: 'Add replica for Orders DB preview' }).getByRole('button', { name: 'Add', exact: true }).click();
    await expect(shapes(page)).toHaveCount(4);
    // Nothing takes over from the database: with it down, Checkout fails and nothing stands in.
    await page.locator('.dc-status-outage').click();
    await shape(page, 'db').click();
    await expect(shape(page, 'db')).toHaveAttribute('data-outage', 'down');
    await expect(shape(page, 'checkout')).toHaveAttribute('data-outage', 'failing');
    await expect(page.locator('.dc-node[data-outage="standing-in"]')).toHaveCount(0);
  });
});
