import { openStarter } from './library';
import { expect, test, type Page } from '@playwright/test';
import { cameraAtRest, presentButton } from './canvas';

/**
 * A presentation's layout across the windows it is given in, from a small laptop to a projector:
 * what is drawn sits in the middle of the window with no column kept aside, and a step's words are
 * never set over the interaction they are about. Where no open place is left they go along the
 * bottom (`lower-third`), which is the one place allowed to share room with the picture.
 *
 * The placement itself is a pure function (`tests/narrative-placement.test.ts`); this holds it to
 * what is really on screen.
 */
const VIEWPORTS = [
  { width: 1024, height: 700 },
  { width: 1280, height: 720 },
  { width: 1280, height: 1024 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1536, height: 864 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
] as const;

async function presentSubmitCommand(page: Page) {
  await page.goto('/');
  await openStarter(page, 'CQRS');
  await expect(page.locator('.dc-editor')).toBeVisible();
  await presentButton(page).click();
  await page.getByRole('menuitemradio', { name: 'Submit command' }).click();
  await expect(page.locator('.dc-present-card[data-kind="opening"]')).toBeVisible();
  await cameraAtRest(page);
}

/** What the step is about, as it stands on screen: its words' box, its lit shapes, points along its connector, its label. */
async function stepOnScreen(page: Page) {
  return page.evaluate(() => {
    const rect = (el: Element) => {
      const box = el.getBoundingClientRect();
      return { x: box.x, y: box.y, w: box.width, h: box.height };
    };
    const caption = document.querySelector<HTMLElement>('.dc-present-caption')!;
    const shapes = [...document.querySelectorAll('.dc-emphasis')].map((el) => rect(el.closest('.react-flow__node')!));
    const line = document.querySelector<SVGPathElement>('.dc-edge[data-active="true"] .dc-edge-line');
    const route: { x: number; y: number }[] = [];
    if (line) {
      const length = line.getTotalLength();
      const matrix = line.getScreenCTM()!;
      for (let index = 0; index <= 40; index += 1) {
        const point = line.getPointAtLength((length * index) / 40);
        route.push({ x: point.x * matrix.a + point.y * matrix.c + matrix.e, y: point.x * matrix.b + point.y * matrix.d + matrix.f });
      }
    }
    // The words themselves, not the soft surface behind them.
    const words = [...caption.children].map(rect).filter((box) => box.w > 0 && box.h > 0);
    const x = Math.min(...words.map((box) => box.x));
    const y = Math.min(...words.map((box) => box.y));
    return {
      region: caption.dataset.region ?? null,
      words: { x, y, w: Math.max(...words.map((box) => box.x + box.w)) - x, h: Math.max(...words.map((box) => box.y + box.h)) - y },
      shapes,
      route,
    };
  });
}

type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const holds = (box: Box, point: { x: number; y: number }) => point.x > box.x && point.x < box.x + box.w && point.y > box.y && point.y < box.y + box.h;

for (const viewport of VIEWPORTS) {
  test(`at ${viewport.width}×${viewport.height} the diagram is in the middle and a step's words are clear of the step`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await presentSubmitCommand(page);

    // The opening: everything drawn, inside the window, with the same room left and right.
    const drawn = await page.evaluate(() =>
      [...document.querySelectorAll('.react-flow__node')].map((node) => {
        const box = node.getBoundingClientRect();
        return [box.left, box.right, box.top, box.bottom];
      }),
    );
    const left = Math.min(...drawn.map((box) => box[0]!));
    const right = Math.max(...drawn.map((box) => box[1]!));
    expect(left).toBeGreaterThan(0);
    expect(right).toBeLessThan(viewport.width);
    expect(Math.min(...drawn.map((box) => box[2]!))).toBeGreaterThan(0);
    expect(Math.max(...drawn.map((box) => box[3]!))).toBeLessThan(viewport.height);
    expect(Math.abs((left + right) / 2 - viewport.width / 2)).toBeLessThan(viewport.width * 0.03);
    // Not a small picture in a large window: it takes most of the width or most of the height.
    const across = (right - left) / viewport.width;
    const down = (Math.max(...drawn.map((box) => box[3]!)) - Math.min(...drawn.map((box) => box[2]!))) / viewport.height;
    expect(Math.max(across, down)).toBeGreaterThan(0.5);

    const regions: string[] = [];
    for (let step = 1; step <= 7; step += 1) {
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('.dc-explain-count')).toContainText(`Step ${step} / 7`);
      await cameraAtRest(page);
      await expect(page.locator('.dc-present-caption')).toBeVisible();
      const told = await stepOnScreen(page);
      expect(told.region, `step ${step}`).not.toBeNull();
      // Something to be clear of: the step's two shapes and its connector are on screen.
      expect(told.shapes.length, `step ${step}`).toBeGreaterThan(0);
      expect(told.route.length, `step ${step}`).toBe(41);
      regions.push(told.region!);
      // The words are in the window.
      expect(told.words.x, `step ${step}`).toBeGreaterThanOrEqual(0);
      expect(told.words.x + told.words.w, `step ${step}`).toBeLessThanOrEqual(viewport.width);
      expect(told.words.y + told.words.h, `step ${step}`).toBeLessThanOrEqual(viewport.height);
      if (told.region === 'lower-third') continue;
      for (const shape of told.shapes) expect(overlaps(told.words, shape), `step ${step}: words over a lit shape`).toBe(false);
      expect(told.route.filter((point) => holds(told.words, point)), `step ${step}: words over the connector`).toEqual([]);
    }
    // They stay where they are unless that place is needed: not a new corner at every step.
    const moves = regions.filter((region, index) => index > 0 && region !== regions[index - 1]).length;
    expect(moves, regions.join(' ')).toBeLessThanOrEqual(3);
  });
}

test('a small pan does not send the words to another corner', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await presentSubmitCommand(page);
  await page.keyboard.press('3');
  await cameraAtRest(page);
  const caption = page.locator('.dc-present-caption');
  await expect(caption).toBeVisible();
  const before = await caption.getAttribute('data-region');
  // A nudge of the canvas by hand, on open canvas.
  await page.mouse.move(720, 60);
  await page.mouse.down();
  await page.mouse.move(736, 72, { steps: 4 });
  await page.mouse.up();
  await cameraAtRest(page);
  await expect(caption).toHaveAttribute('data-region', before!);
});
