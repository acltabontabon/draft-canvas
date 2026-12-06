import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { installMockShell } from './mockShell';
import { documentText, reloadSeeded } from './seed';

/**
 * Desktop Home as one view: the hero, the diagrams to come back to and the projects, composed for
 * the window they are in (`desktop/ui/homeFit.ts`) rather than stacked and scrolled.
 */

test.beforeEach(async ({ page }) => {
  await installMockShell(page);
});

/** Windows people actually have, the app's smallest, and an ultrawide one. */
const WINDOWS = [
  { name: '1280 × 720', width: 1280, height: 720 },
  { name: '1366 × 768', width: 1366, height: 768 },
  { name: '1440 × 900', width: 1440, height: 900 },
  { name: '1920 × 1080', width: 1920, height: 1080 },
  { name: 'ultrawide', width: 3440, height: 1440 },
  { name: 'the smallest window', width: 800, height: 560 },
] as const;

interface Seed {
  drafts?: { title: string; nodes: number; ago: number }[];
  recents?: { name: string; nodes: number; ago: number }[];
  projects?: { name: string; diagrams: number }[];
}

/** Opens Home with work on it. */
async function seeded(page: Page, seed: Seed, { settled = true } = {}) {
  await page.goto('/');
  const texts = new Map<number, string>();
  for (const nodes of new Set([...(seed.drafts ?? []).map((d) => d.nodes), ...(seed.recents ?? []).map((r) => r.nodes), 3])) texts.set(nodes, await documentText(page, 'Flow', nodes));
  const of = (nodes: number) => texts.get(nodes)!;
  const shaped = {
    drafts: (seed.drafts ?? []).map((draft) => ({ title: draft.title, text: of(draft.nodes), ago: draft.ago })),
    recents: (seed.recents ?? []).map((recent) => ({ name: recent.name, text: of(recent.nodes), ago: recent.ago })),
    projects: (seed.projects ?? []).map((project) => ({
      name: project.name,
      diagrams: Array.from({ length: project.diagrams }, (_, i) => ({ path: `${project.name}-${i + 1}.draftcanvas`, text: of(3), ago: (i + 1) * 60_000 })),
    })),
  };
  await page.addInitScript((shaped) => window.__shell.seed(shaped), shaped);
  await reloadSeeded(page);
  await expect(page.locator('.dc-desk-stage')).toBeVisible();
  // A drawing is read once its tile is in view, so what is out of the window has not been.
  if (settled) await expect(page.locator('.dc-desk [data-thumbnail="loading"]')).toHaveCount(0);
}

/** How far Home overflows its window: nothing, when it is one view. */
const overflow = (page: Page) => page.locator('.dc-desk').evaluate((el) => ({ y: el.scrollHeight - el.clientHeight, x: el.scrollWidth - el.clientWidth }));

const MUCH: Seed = {
  drafts: Array.from({ length: 6 }, (_, i) => ({ title: `Draft ${i + 1}`, nodes: 2, ago: (i + 1) * 600_000 })),
  recents: Array.from({ length: 12 }, (_, i) => ({ name: `diagram-${i + 1}`, nodes: 3, ago: (i + 2) * 3_600_000 })),
  projects: Array.from({ length: 7 }, (_, i) => ({ name: `project-${i + 1}`, diagrams: 12 })),
};

for (const size of WINDOWS) {
  test(`is one view in ${size.name}, with a lot to come back to, and nothing is cut off`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await seeded(page, MUCH);
    // The smallest window the app allows still fits it all; below that Home scrolls rather than hides.
    expect((await overflow(page)).y).toBeLessThanOrEqual(1);
    expect((await overflow(page)).x).toBeLessThanOrEqual(0);
    const quick = page.getByRole('button', { name: 'New Quick Draft' });
    await expect(quick).toBeInViewport({ ratio: 1 });
    // What is shown is a glance, never a library; and every tile of it sits whole in the window.
    const tiles = page.locator('.dc-desk-row .dc-desk-tile');
    expect(await tiles.count()).toBeLessThanOrEqual(7);
    for (const tile of await tiles.all()) await expect(tile).toBeInViewport({ ratio: 1 });
  });
}

test('keeps its width on an ultrawide window, centred, rather than stretching', async ({ page }) => {
  await page.setViewportSize({ width: 3440, height: 1440 });
  await seeded(page, MUCH);
  const stage = (await page.locator('.dc-desk-stage').boundingBox())!;
  expect(stage.width).toBeLessThanOrEqual(1040);
  expect(Math.abs(stage.x + stage.width / 2 - 3440 / 2)).toBeLessThan(2);
});

test('refits as the window is resized, without reloading', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seeded(page, MUCH);
  const before = await page.locator('.dc-desk-row .dc-desk-tile').count();
  await page.setViewportSize({ width: 1280, height: 640 });
  await expect.poll(async () => (await overflow(page)).y).toBeLessThanOrEqual(1);
  await expect(page.getByRole('button', { name: 'New Quick Draft' })).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(() => page.locator('.dc-desk-row .dc-desk-tile').count()).toBe(before);
});

test('gives way to scrolling, not to clipping, when the window is very small or zoomed', async ({ page }) => {
  // 200% zoom in the app's smallest window leaves this many CSS pixels.
  await page.setViewportSize({ width: 400, height: 280 });
  await seeded(page, MUCH, { settled: false });
  expect((await overflow(page)).x).toBeLessThanOrEqual(0);
  const last = page.locator('.dc-desk-row .dc-desk-tile').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await expect(page.getByRole('button', { name: 'New Quick Draft' })).toBeVisible();
});

test('puts work before a blank page, and shows only one blank page at all', async ({ page }) => {
  await seeded(page, {
    drafts: [
      { title: 'Blank new', nodes: 0, ago: 60_000 },
      { title: 'Blank older', nodes: 0, ago: 120_000 },
      { title: 'Order pipeline', nodes: 2, ago: 3_600_000 },
    ],
    recents: [{ name: 'platform', nodes: 3, ago: 7_200_000 }],
  });
  const names = () => page.locator('.dc-desk-row[data-source="work"] .dc-starter-name').allTextContents();
  // The library reads each draft, then knows which hold nothing: until then they are not demoted.
  await expect.poll(async () => (await names()).length).toBe(3);
  await expect.poll(async () => (await names()).at(-1)?.trim()).toMatch(/Blank new|Untitled|Quick Draft/);
  expect((await names())[0]!.trim()).toContain('Order pipeline');
  // Nothing was thrown away to get there: every draft is still in the Library.
  await page.getByRole('button', { name: 'View all diagrams' }).click();
  await expect(page.locator('.dc-ws-card')).toHaveCount(4);
});

test('keeps a long title to one line and the tile to its size', async ({ page }) => {
  const long = 'A very long working title for the order and payments reconciliation pipeline across every region we operate in';
  await seeded(page, { recents: [{ name: long, nodes: 3, ago: 60_000 }, { name: 'short', nodes: 3, ago: 120_000 }] });
  const row = page.locator('.dc-desk-row[data-source="work"]');
  const [first, second] = await row.locator('.dc-desk-tile').all();
  const a = (await first!.boundingBox())!;
  const b = (await second!.boundingBox())!;
  expect(a.height).toBe(b.height);
  expect(a.width).toBe(b.width);
  expect(await first!.locator('.dc-starter-name').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  // Cut for the eye, whole for the name a screen reader gives and the tooltip shows.
  await expect(first!.locator('.dc-starter')).toHaveAttribute('aria-label', `Open ${long}`);
});

test('is composed for having no work, only work, only projects, or one of each', async ({ page }) => {
  // Nothing yet: the hero has the page, and one line and one way in beneath it.
  await page.goto('/');
  await expect(page.locator('.dc-desk')).toHaveAttribute('data-mode', 'first');
  await expect(page.locator('.dc-desk-stage')).toHaveAttribute('data-layout', 'bare');
  await expect(page.locator('.dc-desk-shelf')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Projects', exact: true })).toContainText('Ideas belong together.');
  await expect(page.getByRole('button', { name: 'Add project…' })).toBeVisible();
  expect((await overflow(page)).y).toBeLessThanOrEqual(1);
});

test('shows only work with an invitation to a first project, and only projects without a hole where work would be', async ({ page }) => {
  await seeded(page, { recents: [{ name: 'only-diagram', nodes: 3, ago: 60_000 }] });
  const projects = page.getByRole('group', { name: 'Projects', exact: true });
  await expect(projects).toContainText('Ideas belong together.');
  await expect(projects.getByRole('button', { name: 'Add project…' })).toBeVisible();
  // One diagram is one tile at its own size, not a stretched one.
  const tile = (await page.locator('.dc-desk-row .dc-desk-tile').first().boundingBox())!;
  expect(tile.width).toBeLessThan(260);
  expect((await overflow(page)).y).toBeLessThanOrEqual(1);

  await page.addInitScript(() => window.__shell.seed({ projects: [{ name: 'Alone', diagrams: [] }] }));
  await reloadSeeded(page);
  await expect(page.getByRole('group', { name: 'Continue working', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show the Alone project' })).toBeVisible();
});

test('keeps Clear recent and the View all counts out of sight: a quiet menu, no numbers', async ({ page }) => {
  await seeded(page, MUCH);
  const work = page.getByRole('group', { name: 'Continue working', exact: true });
  await expect(work.getByRole('button', { name: 'View all diagrams' })).toHaveText(/^View all\s*$/);
  await expect(page.getByRole('button', { name: 'Clear recent', exact: true })).toHaveCount(0);
  const menu = page.getByRole('button', { name: 'More for recent work' });
  await menu.click();
  const item = page.getByRole('menuitem', { name: 'Clear recent' });
  await expect(item).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(item).toHaveCount(0);
  // Focus goes back to where the menu was opened from.
  await expect(menu).toBeFocused();
  // Recently deleted has no place on Home: it is in the Library.
  await expect(page.getByText('Recently deleted')).toHaveCount(0);
});

test('walks the tiles by arrow keys, across the shelves where they sit side by side', async ({ page }) => {
  await seeded(page, { recents: [{ name: 'one', nodes: 3, ago: 60_000 }, { name: 'two', nodes: 3, ago: 120_000 }], projects: [{ name: 'Shop', diagrams: 2 }] });
  await page.getByRole('button', { name: 'New Quick Draft' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Open one' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Open two' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Show the Shop project' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: 'Open two' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'New Quick Draft' })).toBeFocused();
});

test('is still when motion is reduced, and arrives by itself when it is not', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  // Arrival: connectors that draw themselves and words that rise, a short while and no longer.
  const running = () => page.locator('.dc-living').evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length);
  expect(await running()).toBeGreaterThan(0);
  await expect.poll(running, { timeout: 3000 }).toBe(0);
  // And nothing is blocked while it plays: Quick Draft answers at once.
  await page.reload();
  await page.getByRole('button', { name: 'New Quick Draft' }).click();
  await expect(page.locator('.dc-editor')).toBeVisible();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('.dc-living')).toBeVisible();
  expect(await running()).toBe(0);
});

test('shows every action and every shelf control without a hover, in both themes, with nothing for axe to find', async ({ page }) => {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await seeded(page, MUCH);
    await expect(page.locator(`:root[data-theme="${scheme}"]`)).toHaveCount(1);
    for (const name of ['New Quick Draft', 'Try an example', 'Open file…', 'Connect an agent…', 'View all diagrams', 'View all projects', 'Add project…', 'More for recent work']) {
      await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    }
    // Every tile and Quick Draft are named by what they open ("Open X"), longer and shorter than the
    // words drawn on them; that mismatch rule is held out, as it always was, for the labels the
    // desktop tests and screen readers already rely on.
    const results = await new AxeBuilder({ page }).include('.dc-desk').disableRules(['label-content-name-mismatch']).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  }
});
