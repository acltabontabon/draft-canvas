import { expect, test, type Page } from '@playwright/test';
import { nearbyServicesDocument } from '../tests/fixtures/connectors/nearby';
import { serializeDocument } from '../src/export/project';
import { cameraAtRest } from './canvas';

async function open(page: Page, pinned = false) {
  await page.goto('/');
  await page.setInputFiles('input[type="file"]', { name: 'nearby.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(serializeDocument(nearbyServicesDocument(pinned))) });
  await expect(page.locator('.dc-editor')).toBeVisible();
  await cameraAtRest(page);
}

const pathFor = (page: Page) => page.locator('.react-flow__edge[data-id="nearby"] .dc-edge-hit').first();

async function ends(page: Page) {
  return pathFor(page).evaluate(element => {
    const path = element as SVGPathElement;
    const length = path.getTotalLength();
    const screen = (at: number) => {
      const p = path.getPointAtLength(at).matrixTransform(path.getScreenCTM()!);
      return { x: p.x, y: p.y };
    };
    return { from: screen(0), to: screen(length), length };
  });
}

test('fixed attachment points are visible and one click switches the old loop to the nearest sides', async ({ page }) => {
  await open(page, true);
  const before = await pathFor(page).getAttribute('d');
  const click = await pathFor(page).evaluate(element => {
    const path = element as SVGPathElement;
    const p = path.getPointAtLength(path.getTotalLength() * 0.25).matrixTransform(path.getScreenCTM()!);
    return { x: p.x, y: p.y };
  });
  await page.mouse.click(click.x, click.y);
  await expect(page.getByRole('button', { name: 'Pinned', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Auto', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Auto', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const routed = await ends(page);
  const source = (await page.locator('.react-flow__node[data-id="source"]').boundingBox())!;
  const target = (await page.locator('.react-flow__node[data-id="near"]').boundingBox())!;
  expect(routed.from.x).toBeCloseTo(source.x + source.width, 1);
  expect(routed.to.x).toBeCloseTo(target.x, 1);
  expect(routed.from.y).toBeCloseTo(routed.to.y, 1);
  expect(routed.length).toBeCloseTo(60, 1);
  const automatic = await pathFor(page).getAttribute('d');
  await page.getByRole('button', { name: 'Pinned', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pinned', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await pathFor(page).getAttribute('d')).toBe(automatic);
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  expect(await pathFor(page).getAttribute('d')).toBe(before);
});

test('an automatic connector uses the shared side band and follows a moved shape onto new sides', async ({ page }) => {
  await open(page);
  expect((await ends(page)).length).toBeCloseTo(60, 1);
  const target = (await page.locator('.react-flow__node[data-id="near"]').boundingBox())!;
  const source = (await page.locator('.react-flow__node[data-id="source"]').boundingBox())!;
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
  await page.mouse.down();
  await page.mouse.move(source.x + source.width / 2, source.y - target.height, { steps: 15 });
  await page.mouse.up();
  await cameraAtRest(page);
  // Until the route settles: the connector re-routes after the drop commits, and WebKit could read
  // it a frame early, still leaving the old sides.
  await expect(async () => {
    const routed = await ends(page);
    const from = (await page.locator('.react-flow__node[data-id="source"]').boundingBox())!;
    const to = (await page.locator('.react-flow__node[data-id="near"]').boundingBox())!;
    expect(routed.from.y).toBeCloseTo(from.y, 1);
    expect(routed.to.y).toBeCloseTo(to.y + to.height, 1);
    expect(routed.from.x).toBeCloseTo(routed.to.x, 1);
  }).toPass({ timeout: 5_000 });
});

test('a shape let go of in the same frame as its last move is saved where it was let go', async ({ page }) => {
  await open(page);
  const near = page.locator('.react-flow__node[data-id="near"]');
  const from = (await near.boundingBox())!;
  const source = (await page.locator('.react-flow__node[data-id="source"]').boundingBox())!;
  const start = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const end = { x: source.x + source.width / 2, y: source.y - from.height };
  // The press, every move and the release in one task, so no frame is drawn between them: what a
  // slow frame does to a quick drag. A drop used to commit the last frame *drawn*, which here is
  // the one before the drag began: the canvas showed the shape moved and the diagram had not.
  await near.evaluate(
    (element, { start, end }) => {
      const mouse = (type: string, x: number, y: number) =>
        new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0, buttons: type === 'mouseup' ? 0 : 1 });
      element.dispatchEvent(mouse('mousedown', start.x, start.y));
      for (let step = 1; step <= 15; step += 1) {
        element.dispatchEvent(mouse('mousemove', start.x + ((end.x - start.x) * step) / 15, start.y + ((end.y - start.y) * step) / 15));
      }
      element.dispatchEvent(mouse('mouseup', end.x, end.y));
    },
    { start, end },
  );
  const saved = () =>
    page.evaluate(async () => {
      const { useEditorStore } = await import('/src/store/editorStore.ts');
      const node = useEditorStore.getState().document.nodes.find((entry: { id: string }) => entry.id === 'near');
      return { x: node.x, y: node.y };
    });
  // Moved all the way but for the first step, which only begins the drag: from 410, 41 to above
  // the other shape, which the diagram has at 0, 0.
  await expect.poll(async () => (await saved()).y).toBeLessThan(-134);
  const at = await saved();
  expect(at.x).toBeLessThan(60);
  // And the canvas agrees with the diagram: the shape is drawn there, with its connector on it.
  await cameraAtRest(page);
  await expect(async () => {
    const drawn = (await near.boundingBox())!;
    expect(drawn.x - source.x).toBeCloseTo(at.x, 0);
    expect(drawn.y - source.y).toBeCloseTo(at.y, 0);
    const routed = await ends(page);
    // Routes are kept on the half pixel (`pathfinder.ts`'s `round`), and a synthetic drag can let go
    // at a fraction of one, so either end may sit up to a quarter of a pixel off the drawn edge. Asking
    // for a twentieth failed this test whenever the drop landed between two half pixels. At the start
    // it failed about half of all Chromium runs, with the route's end 0.1 px above the source's top.
    expect(Math.abs(routed.to.y - (drawn.y + drawn.height))).toBeLessThanOrEqual(0.3);
    expect(Math.abs(routed.from.y - source.y)).toBeLessThanOrEqual(0.3);
  }).toPass({ timeout: 5_000 });
  // One step back puts it where it was.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(saved).toEqual({ x: 410, y: 41 });
});
