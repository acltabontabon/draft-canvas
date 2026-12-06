import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { installMockShell } from './mockShell';
import { documentText, reloadSeeded } from './seed';
import { THOUGHTS, textOf } from '../../src/ui/Library/headline/thoughts';

/**
 * Desktop Home as one composition: the hero, and under it one shelf of the diagrams to come back to
 * and the projects, as wide as what is in it and fitted to the window (`desktop/ui/homeFit.ts`).
 * Everything else is the Library's, one press away in the header.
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
  await page.getByRole('button', { name: 'Library', exact: true }).click();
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

/** The shelf's own box and the boxes of the things on it. */
async function shelfOf(page: Page) {
  const shelf = (await page.locator('.dc-desk-shelf').boundingBox())!;
  const tiles = await page.locator('.dc-desk-shelf .dc-desk-tile').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as { x: number; y: number; width: number; height: number }));
  return { shelf, tiles };
}

test('with nothing to come back to, the hero stands alone: no shelf, no empty slot, no heading', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.dc-desk')).toHaveAttribute('data-mode', 'first');
  await expect(page.locator('.dc-desk-stage')).toHaveAttribute('data-layout', 'bare');
  await expect(page.locator('.dc-desk-shelf')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Projects' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Continue working' })).toHaveCount(0);
  // The Library is still one press away, and that is where a first project is added.
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add project…', exact: true })).toBeVisible();
});

const SHELVES: { name: string; seed: Seed; work: number; projects: number }[] = [
  { name: 'one diagram', seed: { recents: [{ name: 'checkout', nodes: 3, ago: 60_000 }] }, work: 1, projects: 0 },
  { name: 'one project', seed: { projects: [{ name: 'Storefront', diagrams: 2 }] }, work: 0, projects: 1 },
  { name: 'one diagram and one project', seed: { recents: [{ name: 'checkout', nodes: 3, ago: 60_000 }], projects: [{ name: 'Storefront', diagrams: 2 }] }, work: 1, projects: 1 },
  {
    name: 'several diagrams and one project',
    seed: { recents: Array.from({ length: 6 }, (_, i) => ({ name: `diagram-${i + 1}`, nodes: 3, ago: (i + 1) * 60_000 })), projects: [{ name: 'Storefront', diagrams: 2 }] },
    work: 4,
    projects: 1,
  },
  {
    name: 'several projects and one diagram',
    seed: { recents: [{ name: 'checkout', nodes: 3, ago: 60_000 }], projects: Array.from({ length: 6 }, (_, i) => ({ name: `project-${i + 1}`, diagrams: 3 })) },
    work: 1,
    projects: 3,
  },
  { name: 'a lot of both', seed: MUCH, work: 3, projects: 2 },
];

for (const scenario of SHELVES) {
  test(`the shelf is as wide as what is on it, centred under the hero: ${scenario.name}`, async ({ page }) => {
    await seeded(page, scenario.seed);
    await expect(page.locator('.dc-desk-row[data-source="work"] .dc-desk-tile')).toHaveCount(scenario.work);
    await expect(page.locator('.dc-desk-row[data-source="projects"] .dc-desk-tile')).toHaveCount(scenario.projects);
    // A group with nothing in it is not there at all, heading included.
    await expect(page.getByRole('group', { name: 'Continue working', exact: true })).toHaveCount(scenario.work > 0 ? 1 : 0);
    await expect(page.getByRole('group', { name: 'Projects', exact: true })).toHaveCount(scenario.projects > 0 ? 1 : 0);
    await expect(page.locator('.dc-desk-shelf-rule')).toHaveCount(scenario.work > 0 && scenario.projects > 0 ? 1 : 0);

    const { shelf, tiles } = await shelfOf(page);
    // Every tile is one size, whatever is beside it: nothing stretches to fill a column.
    expect(new Set(tiles.map((tile) => Math.round(tile.width)))).toEqual(new Set([172]));
    // The shelf hugs its tiles, and sits in the middle of the window, under Quick Draft.
    const left = Math.min(...tiles.map((tile) => tile.x));
    const right = Math.max(...tiles.map((tile) => tile.x + tile.width));
    expect(Math.abs(left - shelf.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(right - (shelf.x + shelf.width))).toBeLessThanOrEqual(1);
    expect(Math.abs((left + right) / 2 - 1280 / 2)).toBeLessThanOrEqual(1);
    // One row, and a label over each group it names.
    expect(new Set(tiles.map((tile) => Math.round(tile.y))).size).toBe(1);
    expect((await overflow(page)).y).toBeLessThanOrEqual(1);
  });
}

test('carries no management on Home: one Library entry holds View all, Add project, Clear recent and Recently deleted', async ({ page }) => {
  await seeded(page, MUCH);
  for (const name of [/^View all/, /^Add project/, 'Clear recent', /Recently deleted/, /^More for/]) await expect(page.getByRole('button', { name })).toHaveCount(0);
  const library = page.getByRole('button', { name: 'Library', exact: true });
  await expect(library).toBeVisible();
  await library.click();
  await expect(page.getByRole('heading', { name: 'Everything', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add project…', exact: true })).toBeVisible();
  // Recent is where the files opened lately are listed, so that is where they are cleared.
  // The rail opens when asked for.
  if (!(await page.getByRole('navigation', { name: 'Library' }).isVisible())) await page.getByRole('button', { name: 'Browse', exact: true }).click();
  await page.getByRole('navigation', { name: 'Library' }).getByRole('button', { name: /^Recent(?!ly)/ }).click();
  await expect(page.getByRole('button', { name: 'Clear recent', exact: true })).toBeVisible();
  // Back to Home, the way in is still there and the shelf is as it was.
  await page.keyboard.press('Escape');
  await expect(page.locator('.dc-desk-shelf .dc-desk-tile')).toHaveCount(5);
});

test('the same things are one search away: the Library, adding a project and clearing Recent from ⌘K', async ({ page }) => {
  await seeded(page, { recents: [{ name: 'checkout', nodes: 3, ago: 60_000 }] });
  for (const [typed, title] of [['library', 'Open the Library'], ['add project', 'Add project…'], ['clear recent', 'Clear recent']] as const) {
    await page.keyboard.press('ControlOrMeta+k');
    const search = page.getByRole('dialog').getByRole('combobox').or(page.getByRole('dialog').getByRole('searchbox')).or(page.getByRole('dialog').getByRole('textbox')).first();
    await search.fill(typed);
    await expect(page.getByRole('dialog').getByText(title, { exact: true }).first()).toBeVisible();
    await page.keyboard.press('Escape');
  }
});

test('walks the shelf by arrow keys, diagrams and then projects, and back up to Quick Draft', async ({ page }) => {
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

test('shows every way to begin and the Library without a hover, in both themes, with nothing for axe to find', async ({ page }) => {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await seeded(page, MUCH);
    await expect(page.locator(`:root[data-theme="${scheme}"]`)).toHaveCount(1);
    for (const name of ['New Quick Draft', 'Try an example', 'Open file…', 'Connect an agent…', 'Library', 'Search the library']) {
      await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    }
    // Every tile and Quick Draft are named by what they open ("Open X"), longer and shorter than the
    // words drawn on them; that mismatch rule is held out, as it always was, for the labels the
    // desktop tests and screen readers already rely on.
    const results = await new AxeBuilder({ page }).include('.dc-desk').disableRules(['label-content-name-mismatch']).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  }
});

test.describe('the headline of the day', () => {
  const headline = (page: Page) => page.locator('.dc-living-heading h2');
  const kept = (page: Page) => page.evaluate(() => ['day', 'id', 'seen'].map((key) => localStorage.getItem(`draft-canvas.headline.${key}`)));

  test('is the signature on a first visit, stays all day and across restarts, and is another the next day', async ({ page }) => {
    await page.clock.install({ time: new Date(2026, 11, 6, 9, 0) });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /^It starts with a thought\s*\.$/ })).toBeVisible();
    await expect(headline(page)).toHaveAttribute('data-thought', 'thought');
    expect(await kept(page)).toEqual(['2026-12-06', 'thought', '1']);

    // Later the same day, after a restart: the same.
    await page.clock.setFixedTime(new Date(2026, 11, 6, 23, 30));
    await page.reload();
    await expect(headline(page)).toHaveAttribute('data-thought', 'thought');

    // Past midnight with Home still open: nothing changes under the person's eyes, and no timer runs for it.
    await page.clock.setFixedTime(new Date(2026, 11, 7, 0, 30));
    await page.clock.runFor(60_000);
    await expect(headline(page)).toHaveAttribute('data-thought', 'thought');

    // Entered on another day: another headline, and it is the day's from then on.
    await page.reload();
    await expect(headline(page)).not.toHaveAttribute('data-thought', 'thought');
    const second = await headline(page).getAttribute('data-thought');
    expect((await kept(page))[0]).toBe('2026-12-07');
    await page.reload();
    await expect(headline(page)).toHaveAttribute('data-thought', second!);

    // A week away uses up nothing: one headline on, two seen before it.
    await page.clock.setFixedTime(new Date(2026, 11, 14, 10, 0));
    await page.reload();
    const third = await headline(page).getAttribute('data-thought');
    expect([second, 'thought']).not.toContain(third);
    const seen = BigInt(`0x${(await kept(page))[2]}`);
    expect(seen.toString(2).replaceAll('0', '')).toHaveLength(3);
  });

  test('going to a diagram and back the same day keeps it, without drawing its mark in again', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/');
    await expect(headline(page)).not.toHaveAttribute('data-still', '');
    await page.getByRole('button', { name: 'New Quick Draft' }).click();
    await expect(page.locator('.dc-editor')).toBeVisible();
    await page.getByRole('button', { name: 'Back to your diagrams' }).click();
    await expect(headline(page)).toHaveAttribute('data-thought', 'thought');
    await expect(headline(page)).toHaveAttribute('data-still', '');
    const running = await headline(page).evaluate((el) => el.getAnimations({ subtree: true }).filter((animation) => animation.playState === 'running' && (animation.effect as KeyframeEffect).target?.closest('.dc-mark')).length);
    expect(running).toBe(0);
  });

  test('still fits one view where the type runs wide and a headline wraps: the lines it takes are counted, not assumed', async ({ page }) => {
    // A machine without the serifs the headlines were composed in: far wider letters, so lines wrap.
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = ".dc-living-heading h2 { font-family: 'Courier New', monospace !important; letter-spacing: 0.34em !important; }";
        document.head.append(style);
      });
    });
    for (const [width, height] of [[1280, 720], [1000, 640], [800, 560]] as const) {
      await page.setViewportSize({ width, height });
      await seeded(page, MUCH);
      const lines = await headline(page).evaluate((el) => Math.round((el as HTMLElement).offsetHeight / parseFloat(getComputedStyle(el).lineHeight)));
      // The signature is composed for one line; here it takes more, and Home makes room for them.
      expect(lines, `${width}`).toBeGreaterThan(1);
      expect((await overflow(page)).y, `${width}x${height}`).toBeLessThanOrEqual(1);
      expect((await overflow(page)).x, `${width}x${height}`).toBeLessThanOrEqual(0);
      await expect(page.getByRole('button', { name: 'New Quick Draft' })).toBeInViewport({ ratio: 1 });
      for (const tile of await page.locator('.dc-desk-row .dc-desk-tile').all()) await expect(tile).toBeInViewport({ ratio: 1 });
    }
  });

  test('every headline is one heading of plain words, its mark hidden from assistive technology, and Home still one view', async ({ page }) => {
    const all = THOUGHTS.map((thought) => ({ id: thought.id, text: textOf(thought), lines: thought.lines.length }));
    await page.goto('/');
    // The longest, the two-line ones and one of each mark: set as today's, as storage would have it.
    const picks = ['curiosity', 'extraordinary', 'small-once', 'what-else', 'a-sketch', 'follow', 'anywhere', 'simpler'];
    for (const id of picks) {
      const thought = all.find((candidate) => candidate.id === id)!;
      await page.evaluate(([day, id]) => {
        localStorage.setItem('draft-canvas.headline.day', day!);
        localStorage.setItem('draft-canvas.headline.id', id!);
      }, [await page.evaluate(() => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; }), id]);
      await page.reload();
      await expect(headline(page)).toHaveAttribute('data-thought', id);
      await expect(page.getByRole('heading', { level: 2, name: thought.text, exact: true })).toBeVisible();
      await expect(headline(page).locator('.dc-headline-line')).toHaveCount(thought.lines);
      for (const mark of await headline(page).locator('svg').all()) await expect(mark).toHaveAttribute('aria-hidden', 'true');
      expect((await overflow(page)).y, id).toBeLessThanOrEqual(1);
      await expect(page.getByRole('button', { name: 'New Quick Draft' })).toBeInViewport({ ratio: 1 });
    }
  });
});
