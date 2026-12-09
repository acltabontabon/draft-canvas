import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { cameraAtRest } from './canvas';

/**
 * The Pencil, with a real mouse: sketching over a diagram without touching it, sketches surviving
 * a reload, and ink staying ink. Smart Ink (sketch-to-shape recognition) was removed in 2.0, so a
 * rough box or an arrow is never read, however long the pen rests; this also opens a 1.x file it
 * converted drawings in, with the 1.x preference that had it selected.
 *
 * Keeping a stroke is unit-tested (`tests/ink/`); this checks what only a browser can: pointer
 * capture over React Flow, the live stroke, the rail and the keys.
 */

/** Longer than Smart Ink waited (650 ms) before reading a drawing whose pen had rested. */
const LONGER_THAN_SMART_INK_WAITED_MS = 1100;

/** Written by the 1.x editor, Smart Ink converting: see `tests/fixtures/v1-files/README.md`. */
const SMART_INK_FILE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures', 'v1-files', 'main-smart-ink.draftcanvas'));

function twoServices() {
  const box = (id: string, x: number, text: string) => ({ id, type: 'service', x, y: 200, width: 176, height: 68, z: 0, text });
  return {
    format: 'draft-canvas',
    version: 25,
    metadata: { id: 'sketch-e2e', title: 'Sketching', createdAt: 1, updatedAt: 2 },
    nodes: [box('api', 0, 'API'), box('worker', 520, 'Worker')],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: { showSequence: true, grid: 'dots' },
  };
}

async function open(page: Page) {
  await page.goto('/');
  await page.setInputFiles('input[type="file"]', {
    name: 'sketching.draftcanvas',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(twoServices())),
  });
  await page.waitForSelector('.dc-editor');
  await cameraAtRest(page);
}

/** Drags the mouse through `points`, a little at a time, as a hand would. */
async function stroke(page: Page, points: Array<[number, number]>) {
  await page.mouse.move(points[0]![0], points[0]![1]);
  await page.mouse.down();
  for (let i = 1; i < points.length; i += 1) {
    const [ax, ay] = points[i - 1]!;
    const [bx, by] = points[i]!;
    const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 6));
    for (let k = 1; k <= steps; k += 1) {
      const wobble = Math.sin((i * 7 + k) * 0.9) * 1.2;
      await page.mouse.move(ax + ((bx - ax) * k) / steps + wobble, ay + ((by - ay) * k) / steps - wobble);
    }
  }
  await page.mouse.up();
}

async function box(page: Page, name: string) {
  const found = await page.locator('.react-flow__node', { hasText: name }).first().boundingBox();
  if (!found) throw new Error(`no ${name}`);
  return found;
}

const strokes = (page: Page) => page.locator('.dc-ink-layer > g[data-ink-id]');

test('sketching over a diagram leaves the diagram alone, and survives a reload', async ({ page }) => {
  await open(page);
  await page.locator('.dc-canvas').focus();
  await page.getByRole('button', { name: 'Pencil' }).click();
  // The Pencil unfolds in the rail itself: its tools replace the shapes, no second bar appears.
  await expect(page.locator('[data-family="pencil"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Service' })).toHaveCount(0);

  const api = await box(page, 'API');
  const cx = api.x + api.width / 2;
  const cy = api.y + api.height / 2;
  const circle: Array<[number, number]> = Array.from({ length: 41 }, (_, k) => [cx + Math.cos((k / 40) * Math.PI * 2) * (api.width / 2 + 24), cy + Math.sin((k / 40) * Math.PI * 2) * (api.height / 2 + 20)]);
  await stroke(page, circle);
  await expect(strokes(page)).toHaveCount(1);
  // The shape under the sketch was neither moved nor selected.
  expect(await box(page, 'API')).toEqual(api);
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);

  // The eraser takes it away; undo brings it back.
  await page.keyboard.press('e');
  await stroke(page, [[cx - api.width / 2 - 40, cy], [cx - api.width / 2 - 10, cy]]);
  await expect(strokes(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(strokes(page)).toHaveCount(1);

  await expect(page.getByText('Saved locally')).toBeVisible();
  await page.reload();
  await page.waitForSelector('.dc-editor');
  await expect(strokes(page)).toHaveCount(1);
});

test('a rough box and an arrow stay ink: nothing reads a drawing, with a 1.x preference that had Smart Ink selected', async ({ page }) => {
  // What 1.x saved for someone who last drew with Smart Ink, in red: the mode first, then the inks.
  await page.addInitScript(() => {
    if (!localStorage.getItem('draft-canvas.pencil')) localStorage.setItem('draft-canvas.ink', '1|red|green|l|s');
  });
  await open(page);
  await page.locator('.dc-canvas').focus();
  await page.keyboard.press('p');

  // Three tools, no Smart ink among them, and the ink that was chosen in 1.x still in hand.
  const rail = page.locator('[data-family="pencil"]').first();
  await expect(rail.getByRole('button')).toHaveText([/Sketch/, /Highlight/, /Erase/]);
  await expect(page.getByRole('button', { name: /smart/i })).toHaveCount(0);
  await expect(rail.getByRole('button', { name: 'Sketch' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Ink' }).getByRole('button', { name: 'Red' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Width' }).getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => [localStorage.getItem('draft-canvas.pencil'), localStorage.getItem('draft-canvas.ink')])).toEqual(['red|green|l|s', null]);

  // P again is still the one pen: no second mode behind it, and no notice of one.
  await page.keyboard.press('p');
  await page.keyboard.press('p');
  await expect(rail.getByRole('button', { name: 'Sketch' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/smart ink/i)).toHaveCount(0);

  // A rough box in empty space, then an arrow from API to Worker: the two drawings Smart Ink read.
  const api = await box(page, 'API');
  const worker = await box(page, 'Worker');
  const left = api.x;
  const top = api.y + 220;
  await stroke(page, [[left, top], [left + 200, top + 3], [left + 198, top + 100], [left + 2, top + 98], [left, top + 4]]);
  const from: [number, number] = [api.x + api.width - 6, api.y + api.height / 2];
  const tip: [number, number] = [worker.x + 6, worker.y + worker.height / 2];
  await stroke(page, [from, tip, [tip[0] - 16, tip[1] - 12], tip, [tip[0] - 16, tip[1] + 12]]);
  await expect(strokes(page)).toHaveCount(2);
  await page.waitForTimeout(LONGER_THAN_SMART_INK_WAITED_MS);
  await expect(strokes(page)).toHaveCount(2);
  await expect(page.locator('.react-flow__node')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge')).toHaveCount(0);
  await expect(page.locator('.dc-ink-suggestion')).toHaveCount(0);

  // A box in four strokes, drawn close together, is four strokes.
  const l2 = left + 260;
  await stroke(page, [[l2, top], [l2 + 200, top + 2]]);
  await stroke(page, [[l2 + 200, top + 2], [l2 + 199, top + 90]]);
  await stroke(page, [[l2 + 199, top + 90], [l2 + 1, top + 91]]);
  await stroke(page, [[l2 + 1, top + 91], [l2, top]]);
  await page.waitForTimeout(LONGER_THAN_SMART_INK_WAITED_MS);
  await expect(strokes(page)).toHaveCount(6);
  await expect(page.locator('.react-flow__node')).toHaveCount(2);

  // Each stroke is its own undo step, and undo makes nothing of them either.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(strokes(page)).toHaveCount(5);
  await expect(page.locator('.react-flow__node')).toHaveCount(2);

  // With Select, a stroke's right-click menu erases it and has nothing to convert it with; neither does ⌘K.
  await page.keyboard.press('Escape');
  // On the box's top edge: a stroke is picked by its line, and the middle of a drawn box is empty.
  await page.mouse.click(left + 100, top + 2, { button: 'right' });
  const menu = page.locator('.dc-context-menu');
  await expect(menu.getByRole('menuitem', { name: 'Erase stroke' })).toBeVisible();
  // Erase, then the More… row every menu ends with.
  await expect(menu.getByRole('menuitem')).toHaveCount(2);
  await expect(menu.getByRole('menuitem', { name: /^More…/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('convert to shape');
  await expect(page.getByRole('option', { name: /convert to shape|smart ink/i })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // H and E still pick their tools, and Esc puts the Pencil down.
  await page.locator('.dc-canvas').focus();
  await page.keyboard.press('h');
  await expect(rail.getByRole('button', { name: 'Highlight' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('e');
  await expect(rail.getByRole('button', { name: 'Erase' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-family="pencil"]')).toHaveCount(0);
});

test('a 1.x diagram keeps the shapes Smart Ink made and the sketches it left, and drawing on it converts nothing', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('input[type="file"]', { name: 'smart-ink.draftcanvas', mimeType: 'application/json', buffer: SMART_INK_FILE });
  await page.waitForSelector('.dc-editor');
  await cameraAtRest(page);

  // A Service, a Component, a Data Store and a Boundary that were drawings; three connectors that
  // were lines; five pen strokes and two highlights that were left as ink.
  for (const name of ['API', 'Worker', 'Ledger', 'Mailer', 'Orders', 'Boundary']) await expect(page.locator('.react-flow__node', { hasText: name })).toHaveCount(1);
  await expect(page.locator('.react-flow__node')).toHaveCount(6);
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);
  await expect(strokes(page)).toHaveCount(7);

  // The rough box and arrow among those strokes were never converted in 1.x, and are not now.
  await page.waitForTimeout(LONGER_THAN_SMART_INK_WAITED_MS);
  await expect(page.locator('.react-flow__node')).toHaveCount(6);
  await expect(strokes(page)).toHaveCount(7);

  // A converted shape moves like any other, and undo puts it back: never "back to its drawing".
  const mailer = await box(page, 'Mailer');
  await page.locator('.react-flow__node', { hasText: 'Mailer' }).click();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await box(page, 'Mailer')).x).toBeGreaterThan(mailer.x);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await box(page, 'Mailer')).x).toBe(mailer.x);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('.react-flow__node')).toHaveCount(6);
  await expect(strokes(page)).toHaveCount(7);

  // Saved and reopened, it is all still there.
  await expect(page.getByText('Saved locally')).toBeVisible();
  await page.reload();
  await page.waitForSelector('.dc-editor');
  await expect(page.locator('.react-flow__node')).toHaveCount(6);
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);
  await expect(strokes(page)).toHaveCount(7);
});

test('the wheel still pans while the Pencil is in hand, and Escape puts it down', async ({ page }) => {
  await open(page);
  await page.locator('.dc-canvas').focus();
  await page.keyboard.press('p');
  const before = await box(page, 'API');
  await page.mouse.move(before.x + 300, before.y + 300);
  await page.mouse.wheel(0, 120);
  await expect.poll(async () => (await box(page, 'API')).y).not.toBe(before.y);
  await expect(strokes(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-family="pencil"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Service' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true');
});

test('Escape during a drag leaves a sketch where it was, and releasing the pointer afterwards moves nothing', async ({ page }) => {
  await open(page);
  await page.locator('.dc-canvas').focus();
  await page.keyboard.press('p');
  // A long stroke under the API, drawn with the Pencil and left as ink (a plain line is only ever ink).
  const api = await box(page, 'API');
  const y = api.y + api.height + 60;
  await stroke(page, [[api.x, y], [api.x + 120, y + 3], [api.x + 240, y]]);
  await expect(strokes(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  const at = () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    return (useEditorStore.getState().document.ink ?? []).map((s: { x: number; y: number }) => [s.x, s.y]);
  });
  const before = await at();
  const steps = await page.evaluate(async () => (await import('/src/store/editorStore.ts')).useEditorStore.getState().history.past.length);

  const hit = strokes(page).first().locator('path').last();
  const box0 = (await hit.boundingBox())!;
  const from = { x: box0.x + box0.width / 2, y: box0.y + box0.height / 2 };
  const history = () => page.evaluate(async () => (await import('/src/store/editorStore.ts')).useEditorStore.getState().history.past.length);

  // Control: dragged and let go, the sketch moves, as one step.
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 80, from.y + 70, { steps: 8 });
  await page.mouse.up();
  expect(await at()).not.toEqual(before);
  expect(await history()).toBe(steps + 1);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(at).toEqual(before);

  // Pick it up and drag it a long way, then Escape before letting go: it stays where it was.
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 80, from.y + 70, { steps: 8 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await at()).toEqual(before);
  expect(await history()).toBe(steps);
});
