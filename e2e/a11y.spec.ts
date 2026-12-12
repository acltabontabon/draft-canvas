import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { newCanvas, presentButton, toggleFlows } from './canvas';
import { serveStarterGallery } from './gallery';
import { openGallery } from './library';

/**
 * axe over the surfaces people spend their time in: the Library and Home, the editor holding a real
 * diagram, its context menu, Appearance, a presentation, the export dialog, the command palette,
 * the Outline, the Sources panel, a proposed change (its Details, Checks read with it, an open point's
 * replies) and a walkthrough being written and presented with its notes. Serious and critical violations fail the run; moderate and minor ones are reported in
 * the trace, not enforced — the WCAG floor this holds is names, roles, contrast and structure, not
 * every best-practice note. Where a surface was found wanting on target size (WCAG 2.5.8),
 * its scan asks for that too (`targetSize`).
 *
 * Rules disabled, and why:
 * - `color-contrast` inside the diagram itself (`.react-flow__renderer`): a shape's text sits on an
 *   SVG fill axe cannot resolve, so it samples the label against the canvas behind it and reports
 *   contrast that is not what anyone sees. The diagram's own colours are held to their floors in
 *   `tests/theme-contrast.test.ts`, from the tokens. Everything else about the diagram's markup —
 *   names, roles, structure — is still scanned; only that one rule skips that one subtree, which
 *   axe cannot express in a single pass, hence the separate passes below.
 * - `target-size` inside the diagram, likewise: what is drawn there (an attachment chip, a badge)
 *   is as large as the zoom makes it, so the floor is the chrome's to hold.
 *
 * Left out in one engine: Firefox's page process crashes partway through axe's walk of the
 * Appearance panel ("Page crashed": Playwright's Firefox 159 with axe-core 4.14, on Linux CI and on
 * Windows, in most runs, and with axe run inside the page too). No single rule or part of the panel
 * brings it on alone, and nothing in the app throws. So in Firefox that panel sits out its own scan
 * (`skip`) while the rest of the page is scanned; Chromium and WebKit scan the panel, whose markup
 * is the same in every engine. The Sources panel brings on the same crash in Firefox, in every run
 * (found when 2.0's CI first reached Firefox), and sits out the same way; the Sources journeys in
 * `v2-journeys.spec.ts` run it in Firefox and it works there.
 */
const ENFORCED = new Set(['serious', 'critical']);

async function scan(page: Page, where: string, { targetSize = false, skip = [] as string[] } = {}) {
  // Panels and dialogs fade in. Sampled mid-fade, every colour is a blend of the panel and what is
  // behind it, and axe reports contrast failures that exist for 140 ms.
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'];
  const axe = () => skip.reduce((builder, selector) => builder.exclude(selector), new AxeBuilder({ page }));
  const structure = await axe().withTags(tags).disableRules(['color-contrast']).analyze();
  const contrast = await axe().withRules(['color-contrast']).exclude('.react-flow__renderer').analyze();
  // Presentation's step marks were 14 × 18px targets 4px apart.
  const targets = targetSize
    ? (await axe().withRules(['target-size']).exclude('.react-flow__renderer').analyze()).violations
    : [];
  const failing = [...structure.violations, ...contrast.violations, ...targets].filter(
    (violation) => violation.impact && ENFORCED.has(violation.impact),
  );
  // The summary is the assertion, so a failure reads as a list of selectors rather than axe's full
  // result objects.
  const report = failing
    .map(
      (v) =>
        `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes
          .map((node) => `${node.target.join(' ')} — ${node.failureSummary?.split('\n')[1]?.trim() ?? ''}`)
          .join('\n  ')}`,
    )
    .join('\n');
  expect(report, where).toBe('');
}

/** The Arrange preview's card: what it does, its view toggle and the decision, and the tray below. */
async function scanArrange(page: Page, where: string) {
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Commands' });
  await expect(palette).toBeVisible();
  await page.keyboard.type('Arrange diagram');
  await expect(palette.getByRole('option', { selected: true })).toContainText('Arrange diagram');
  await page.keyboard.press('Enter');
  const arrange = page.getByRole('region', { name: 'Arrange preview' });
  await expect(arrange.getByRole('button', { name: 'Apply' })).toBeEnabled();
  await expect(arrange.getByRole('combobox', { name: 'Spacing between shapes' })).toBeVisible();
  await scan(page, where);
  await arrange.getByRole('button', { name: 'Cancel' }).click();
  await expect(arrange).toBeHidden();
}

test.describe('accessibility (axe)', () => {
  test('the Library', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Quick Draft' })).toBeVisible();
    // axe holds `landmark-one-main` only as moderate: Home had none.
    await expect(page.getByRole('main')).toHaveCount(1);
    await scan(page, 'Library');
  });

  test('the Library workspace: sidebar, filters, menus, list and Quick Look', async ({ page }) => {
    await newCanvas(page, 'axe library');
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    await openGallery(page);
    await expect(page.locator('.dc-ws-card')).toHaveCount(1);
    await expect(page.getByRole('navigation', { name: 'Library' })).toBeVisible();
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await scan(page, 'Library with the Filter menu open');
    await page.getByRole('menuitemcheckbox', { name: 'This week' }).click();
    await expect(page.getByRole('group', { name: 'Filters' })).toBeVisible();
    await scan(page, 'Library with sidebar and a filter');
    // The sidebar put away: its control alone, still named.
    await page.getByRole('button', { name: 'Browse', exact: true }).click();
    await expect(page.getByRole('navigation', { name: 'Library' })).toHaveCount(0);
    await scan(page, 'Library with the sidebar put away');
    await page.getByRole('button', { name: 'List', exact: true }).click();
    await scan(page, 'Library as a list');
    await page.locator('.dc-ws-card-open').first().focus();
    await page.keyboard.press('Space');
    await expect(page.getByRole('dialog')).toBeVisible();
    await scan(page, 'Quick Look');
  });

  test('Home with a diagram on its shelf', async ({ page }) => {
    // A card's name left out the "just now" it shows (label-content-name-mismatch).
    await newCanvas(page, 'axe home');
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    await expect(page.locator('.dc-home-draft')).toHaveCount(1);
    await expect(page.getByRole('main')).toHaveCount(1);
    await scan(page, 'Home with a diagram');
  });

  test('the context menu, Appearance and a presentation', async ({ page, browserName }) => {
    await serveStarterGallery(page);
    await newCanvas(page, 'axe surfaces');
    const starters = page.getByRole('group', { name: 'Suggested starters', exact: true });
    await starters.getByRole('button', { name: 'Start from Event-Driven', exact: true }).click();
    await expect(page.locator('.dc-node').first()).toBeVisible();
    await page.locator('.dc-node').first().click();

    // From the keyboard, its first row comes highlighted: that row's shortcut hint is the one read.
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await scan(page, 'context menu');
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();

    await page.keyboard.press('ControlOrMeta+k');
    const palette = page.getByRole('dialog', { name: 'Commands' });
    await expect(palette).toBeVisible();
    await page.keyboard.type('Appearance');
    await expect(palette.getByRole('option', { selected: true })).toContainText('Appearance');
    await page.keyboard.press('Enter');
    const appearance = page.getByRole('complementary', { name: 'Appearance', exact: true });
    await expect(appearance).toBeVisible();
    // Firefox crashes scanning this panel (see the top of this file).
    await scan(page, 'Appearance panel', { skip: browserName === 'firefox' ? ['.dc-style-panel'] : [] });
    await appearance.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(appearance).toBeHidden();

    // Its step marks are targets of their own (WCAG 2.5.8). The starter has several flows: Present
    // asks which.
    await presentButton(page).click();
    await page.getByRole('menu', { name: 'Present which flow?' }).getByRole('menuitemradio').first().click();
    await expect(page.locator('.dc-present-tick').first()).toBeVisible();
    await scan(page, 'presenting a flow', { targetSize: true });
  });

  test('the Starters dialog: asking, browsing and one starter up close', async ({ page }) => {
    await serveStarterGallery(page, { enabled: false });
    await newCanvas(page, 'axe starters');
    await page.getByRole('button', { name: /Browse the starters gallery/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Starters', exact: true });
    await expect(dialog.getByRole('button', { name: 'Load starters', exact: true })).toBeVisible();
    await scan(page, 'Starters, asking');
    await dialog.getByRole('button', { name: 'Load starters', exact: true }).click();
    await expect(dialog.locator('.dc-starters-grid .dc-starter').first()).toBeVisible();
    await scan(page, 'Starters, browsing');
    await dialog.getByRole('button', { name: /^CQRS\b/ }).click();
    await expect(dialog.getByRole('img', { name: 'The CQRS starter' })).toBeVisible();
    await scan(page, 'Starters, one starter');
  });

  test('the editor with a starter, its export dialog, the command palette and the Outline', async ({ page }) => {
    await serveStarterGallery(page);
    await newCanvas(page, 'axe editor');
    const starters = page.getByRole('group', { name: 'Suggested starters', exact: true });
    await expect(starters).toBeVisible();
    await starters.getByRole('button', { name: 'Start from Event-Driven', exact: true }).click();
    await expect(starters).toBeHidden();
    await expect(page.locator('.dc-node').first()).toBeVisible();
    // Select one shape so its popover and handles are up — the editor's busiest state.
    await page.locator('.dc-node').first().click();
    await scan(page, 'editor with a starter');

    await page.keyboard.press('Alt+o');
    await expect(page.getByRole('complementary', { name: 'Outline' })).toBeVisible();
    await scan(page, 'Outline panel');
    await page.keyboard.press('Alt+o');
    await expect(page.getByRole('complementary', { name: 'Outline' })).toBeHidden();

    // The Flows panel is a tree (a treeitem per flow, its steps a group it owns), scanned open on a
    // flow so the nested level is in the page: axe checks the required owned/parent roles.
    await toggleFlows(page);
    const flows = page.getByRole('tree', { name: 'Flows' });
    await expect(flows).toBeVisible();
    await flows.getByRole('treeitem', { level: 1 }).nth(1).locator('.dc-flow-expand').click();
    await expect(flows.getByRole('treeitem', { level: 2 }).first()).toBeVisible();
    await scan(page, 'Flows panel');
    await page.getByRole('region', { name: 'Flows' }).getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('tree', { name: 'Flows' })).toBeHidden();

    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
    await scan(page, 'command palette');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeHidden();

    await scanArrange(page, 'Arrange preview');

    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Export/ }).click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await scan(page, 'export dialog');
  });

  test('the Sources panel', async ({ page, browserName }) => {
    await scanSources(page, 'axe sources', 'Sources panel', browserName);
  });

  test('a proposed change: Details, Checks with what is proposed, and an open point with replies', async ({ page }) => {
    await scanProposed(page, 'proposed design');
  });

  test('a walkthrough being written, and presented with its notes', async ({ page }) => {
    await importDiagram(page, proposedStore());
    await toggleFlows(page);
    const flows = page.getByRole('region', { name: 'Flows' });
    await flows.getByRole('button', { name: 'Expand' }).click();
    // A step's own tools: its note, what it lights, its view, what of the proposal it shows, going inside.
    await flows.getByRole('button', { name: 'More for step 3' }).click();
    await expect(flows.getByRole('button', { name: 'Stay outside', exact: true })).toBeVisible();
    await flows.getByRole('button', { name: 'Note…' }).click();
    const note = flows.getByRole('textbox', { name: 'Note for step 3' });
    await note.fill('Nothing is drawn inside Orders yet: say so.');
    await note.press('ControlOrMeta+Enter');
    // Back to what opened it.
    await expect(flows.getByRole('button', { name: 'Note…' })).toBeFocused();
    // A choice that goes when made leaves the keyboard in the same row.
    await flows.getByRole('button', { name: 'More for step 1' }).click();
    // By keyboard: WebKit does not move focus to a button that is clicked, so a click would not
    // say where the keyboard is left.
    await flows.getByRole('button', { name: 'Show everything', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.dc-flow-step-tools button:focus')).toHaveCount(1);
    await scan(page, 'a walkthrough being written', { targetSize: true });

    await flows.getByRole('button', { name: 'Present Pricing an order' }).click();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.dc-explain-count')).toHaveText('Step 1 / 3');
    await page.keyboard.press('n');
    await expect(page.getByRole('note', { name: 'Your note for this step' })).toBeVisible();
    await scan(page, 'presenting with notes', { targetSize: true });
  });
});

/**
 * The online store with a change proposed in it: two parts and a connector drawn as proposed, an
 * open point about one of them with a reply, and a flow whose steps say what of the proposal they
 * show, carry a note and go inside a part with nothing drawn there yet.
 */
function proposedStore() {
  const part = (id: string, type: string, text: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({ id, type, text, x, y, width: 180, height: 84, z: 0, ...extra });
  const line = (id: string, source: string, target: string, semantic: string, extra: Record<string, unknown> = {}) => ({ id, source, target, semantic, semanticsOrigin: 'explicit', directed: true, routing: 'orthogonal', ...extra });
  return {
    format: 'draft-canvas',
    version: 39,
    metadata: { id: 'axe-proposed', title: 'Online store', createdAt: 1, updatedAt: 1 },
    nodes: [
      part('web', 'service', 'Storefront', 0, 0),
      part('orders', 'service', 'Orders', 320, 0),
      part('stock', 'service', 'Stock', 640, 0),
      part('pricing', 'service', 'Pricing', 640, 260, { proposed: true }),
      part('tax', 'service', 'Tax rules', 960, 260, { proposed: true }),
    ],
    edges: [
      line('e1', 'web', 'orders', 'http'),
      line('e2', 'orders', 'stock', 'calls'),
      line('e4', 'stock', 'pricing', 'calls', { proposed: true }),
      line('e5', 'pricing', 'orders', 'calls'),
      line('e6', 'pricing', 'tax', 'calls'),
    ],
    flows: [
      {
        id: 'f1',
        title: 'Pricing an order',
        steps: [
          { id: 's1', edgeId: 'e2', show: 'existing', note: 'The design as it runs today.' },
          { id: 's2', edgeId: 'e4', show: 'proposed' },
          { id: 's3', extraNodeIds: ['orders'], enter: { nodeId: 'orders' } },
        ],
      },
    ],
    openPoints: [{ id: 'op_tax', kind: 'awaiting', context: 'Who owns the tax tables?', targets: [{ kind: 'node', id: 'tax' }], replies: [{ id: 'rp_other_1', by: 'Sam', text: 'Finance does.', at: 1_700_000_000_000 }] }],
    viewport: { x: 40, y: 40, zoom: 0.8 },
    settings: {},
  };
}

async function importDiagram(page: Page, document: unknown) {
  await page.goto('/');
  const input = page.locator('input[type="file"]');
  await input.waitFor({ state: 'attached' });
  await input.setInputFiles({ name: 'store.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(document)) });
  await expect(page.locator('.dc-editor')).toBeVisible();
}

async function scanProposed(page: Page, where: string) {
  await importDiagram(page, proposedStore());
  await expect(page.locator('.react-flow__node[data-id="tax"] .dc-node')).toContainText('PROPOSED');
  // Details of a proposed part: its context fields, its links and the mark.
  await page.locator('.react-flow__node[data-id="tax"]').click();
  const details = page.locator('.dc-element-inspector:not([data-closing="true"])');
  await details.getByRole('button', { name: 'Details' }).click();
  await expect(details.getByRole('button', { name: 'Mark as existing' })).toBeVisible();
  const link = details.getByRole('textbox', { name: 'Add a link' });
  await link.fill('https://example.com/tax');
  await link.press('Enter');
  await details.getByRole('button', { name: /^Remove link/ }).click();
  // The link went with its button: the keyboard is on the field again, not the page.
  await expect(link).toBeFocused();
  await link.fill('ftp://example.com/tax');
  await link.press('Enter');
  await expect(details.getByRole('alert')).toHaveText('Only web addresses (http or https) can be kept.');
  await scan(page, `${where}, Details`, { targetSize: true });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // Checks, read with what is proposed. What exists has nothing to say, so the status bar has no chip.
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('Check this diagram');
  await page.keyboard.press('Enter');
  const checks = page.getByRole('complementary', { name: 'Checks' });
  await checks.getByRole('checkbox', { name: 'Include proposed' }).check();
  await scan(page, `${where}, Checks with what is proposed`, { targetSize: true });
  await page.keyboard.press('Escape');

  // The open point and its replies, with one written here (which offers Edit and Delete).
  await page.locator('.dc-open-point-marker').first().click();
  const reply = page.getByRole('textbox', { name: 'Reply to this point' });
  await reply.fill('Then Finance reviews this change.');
  await reply.press('Enter');
  await expect(page.locator('.dc-open-point-reply')).toHaveCount(2);
  await page.getByRole('button', { name: 'Edit reply' }).click();
  await page.getByRole('textbox', { name: 'Edit reply' }).press('Enter');
  // Done with Enter: back on Edit.
  await expect(page.getByRole('button', { name: 'Edit reply' })).toBeFocused();
  await scan(page, `${where}, an open point with replies`, { targetSize: true });
}

/**
 * The Sources panel, as it is before anything is connected and as it is holding what a snapshot
 * found, with rows ticked and its foot up: the panel's densest state. The snapshot is the store's,
 * read from the command line (`e2e/fixtures/sources/`).
 */
async function scanSources(page: Page, title: string, where: string, browserName: string) {
  const skip = browserName === 'firefox' ? ['.dc-sources'] : [];
  await newCanvas(page, title);
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('Connect a source');
  await page.keyboard.press('Enter');
  const panel = page.getByRole('complementary', { name: 'Sources' });
  await expect(panel).toBeVisible();
  await scan(page, `${where}, nothing connected`, { targetSize: true, skip });
  await panel.locator('input[type="file"]').setInputFiles({ name: 'shop.discovery.json', mimeType: 'application/json', buffer: readFileSync('e2e/fixtures/sources/shop.discovery.json') });
  const stores = panel.getByRole('region', { name: 'Stores' });
  await stores.getByRole('checkbox', { name: 'orders-db', exact: true }).check();
  await panel.getByRole('button', { name: 'Where orders-db was read' }).click();
  await expect(panel.getByRole('button', { name: 'Add to the diagram' })).toBeVisible();
  await scan(page, `${where}, with what was found`, { targetSize: true, skip });
  // A second source, read by the Spring Boot reader: a tree four levels deep, opened to a module's
  // component candidates and a controller's endpoints, with a row telling where it was read.
  await panel.getByRole('button', { name: 'Connect another source…' }).click();
  // The panel's own input, not one of a source's: each source has one of its own for a later snapshot.
  await panel.locator('.dc-sources-scroll > input[type="file"]').setInputFiles({ name: 'shop.discovery.json', mimeType: 'application/json', buffer: readFileSync('tests/fixtures/sources/spring/shop.discovery.json') });
  // Two sources: Across sources heads the panel, opened for the scan.
  await panel.getByRole('button', { name: /Across sources/ }).click();
  await expect(panel.locator('.dc-sources-across-body')).toBeVisible();
  const controller = panel.getByRole('treeitem', { name: /^OrdersController,/ });
  await expect(controller).toHaveAttribute('aria-level', '3');
  await controller.focus();
  await page.keyboard.press('ArrowRight');
  await expect(panel.getByRole('treeitem', { name: 'GET /api/v1/orders, entry point' })).toHaveAttribute('aria-level', '4');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(panel.getByText('Drawn as part of OrdersController.')).toBeVisible();
  await panel.getByRole('treeitem', { name: 'Show more (3 left)' }).first().click();
  await scan(page, `${where}, a Spring Boot source as a tree`, { targetSize: true, skip });
  // Escape closes it and hands the keyboard back to the canvas.
  await panel.getByRole('button', { name: 'Close sources' }).focus();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page.locator('.dc-canvas')).toBeFocused();
}

test.describe('accessibility (axe), dark theme', () => {
  test.use({ colorScheme: 'dark' });

  test('the Sources panel', async ({ page, browserName }) => {
    await scanSources(page, 'axe sources dark', 'Sources panel, dark', browserName);
  });

  test('a proposed change: Details, Checks and an open point with replies', async ({ page }) => {
    await scanProposed(page, 'proposed design, dark');
  });

  test('the editor with a starter and the Outline', async ({ page }) => {
    await serveStarterGallery(page);
    await newCanvas(page, 'axe editor dark');
    const starters = page.getByRole('group', { name: 'Suggested starters', exact: true });
    await starters.getByRole('button', { name: 'Start from Event-Driven', exact: true }).click();
    await expect(page.locator('.dc-node').first()).toBeVisible();
    await page.locator('.dc-node').first().click();
    await page.keyboard.press('Alt+o');
    await expect(page.getByRole('complementary', { name: 'Outline' })).toBeVisible();
    await scan(page, 'editor, dark');

    // The context menu's highlighted row, where the shortcut hint was 3.7:1 in dark.
    await page.locator('.dc-node').first().click();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu')).toBeVisible();
    await scan(page, 'context menu, dark');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toBeHidden();

    await scanArrange(page, 'Arrange preview, dark');
  });
});
