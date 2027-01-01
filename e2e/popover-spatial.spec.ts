import { expect, test, type Page } from '@playwright/test';
import { connectAndOpen, create, newCanvas } from './canvas';

/**
 * The connector editor keeps out of the way of the connector it edits: its ends, its bends and its
 * words stay reachable with the editor open, a drag toward the editor makes it give way and come
 * back, and nothing about it — its values, its open sections — is lost on the way.
 */

/** Every control of the selected connector a person may reach for, as screen points. */
async function controlPoints(page: Page): Promise<{ name: string; x: number; y: number }[]> {
  return page.evaluate(() => {
    const centre = (el: Element) => {
      const box = el.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const selected = document.querySelector('.dc-edge[data-selected="true"]')?.closest('[data-id]')?.getAttribute('data-id');
    const overlay = selected ? document.querySelector(`[data-edge-overlay="${selected}"]`) : null;
    const scope = overlay ?? document;
    return [
      ...[...scope.querySelectorAll('.dc-edge-endpoint')].map((el, i) => ({ name: `end ${i}`, ...centre(el) })),
      ...[...scope.querySelectorAll('.dc-edge-bend')].map((el, i) => ({ name: `bend ${i}`, ...centre(el) })),
      ...[...scope.querySelectorAll('.dc-edge-label, .dc-edge-caption')].map((el, i) => ({ name: `words ${i}`, ...centre(el) })),
    ];
  });
}

/** None of the editor's visible parts is the thing under any control. */
async function expectControlsReachable(page: Page) {
  const points = await controlPoints(page);
  expect(points.length).toBeGreaterThan(1);
  for (const point of points) {
    const hit = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return el ? Boolean(el.closest('.dc-edge-inspector')) : false;
    }, point);
    expect(hit, `${point.name} at ${Math.round(point.x)},${Math.round(point.y)} is under the editor`).toBe(false);
  }
}

async function twoCloseServices(page: Page, title: string) {
  await newCanvas(page, title);
  await create(page, 'Service', { x: 360, y: 300 });
  await create(page, 'Service', { x: 600, y: 300 });
  await connectAndOpen(page, 0, 1);
}

test.describe('the connector editor keeps out of the connector’s way', () => {
  test('a short connector between close shapes keeps its ends, bends and words reachable', async ({ page }) => {
    await twoCloseServices(page, 'Short connector');
    await expectControlsReachable(page);
    // The narrowest window the editor has: still clear.
    await page.setViewportSize({ width: 713, height: 640 });
    await expect(page.locator('.dc-edge-inspector')).toBeVisible();
    await expectControlsReachable(page);
  });

  test('an end dragged toward the editor makes it give way, and it comes back on the drop', async ({ page }) => {
    await twoCloseServices(page, 'Drag toward the editor');
    const editor = page.locator('.dc-edge-inspector');
    await expect(editor).toHaveAttribute('data-presentation', 'full');
    // Something half-typed in the editor, to be found again after the drag.
    const operation = page.getByRole('textbox', { name: /operation/i }).first();
    const typed = (await operation.count()) > 0;
    if (typed) await operation.fill('Reserve stock');
    const node = await editor.evaluate((el) => {
      (el as HTMLElement & { marked?: boolean }).marked = true;
      return true;
    });
    expect(node).toBe(true);

    const end = page.locator('.dc-edge-endpoint').last();
    const from = (await end.boundingBox())!;
    const panel = (await editor.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    // Toward the middle of the editor.
    await page.mouse.move(panel.x + panel.width / 2, panel.y + panel.height / 2, { steps: 12 });
    await expect(editor).toHaveAttribute('data-presentation', /retracted|tucked/);
    // The header it folds to keeps clear of the end that stays and of the pointer.
    const head = (await editor.locator(':scope > .dc-overlay-head').boundingBox())!;
    const stays = (await page.locator('.dc-edge-endpoint').first().boundingBox())!;
    const covers = (b: { x: number; y: number; width: number; height: number }, x: number, y: number) =>
      x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height;
    expect(covers(head, stays.x + stays.width / 2, stays.y + stays.height / 2)).toBe(false);
    expect(covers(head, panel.x + panel.width / 2, panel.y + panel.height / 2)).toBe(false);
    // Out of reach of the keyboard while it is retracted, as well as the pointer.
    expect(await page.locator('.dc-edge-inspector .dc-popover-inner').evaluate((el) => (el as HTMLElement).inert)).toBe(true);
    // The pointer is over the canvas, not the editor.
    const under = await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.dc-edge-inspector .dc-popover-inner')), {
      x: panel.x + panel.width / 2,
      y: panel.y + panel.height / 2,
    });
    expect(under).toBe(false);
    // Back to where it came from: nothing reconnected, and the editor is back whole.
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(editor).toHaveAttribute('data-presentation', /full|compact/);
    expect(await editor.evaluate((el) => (el as HTMLElement & { marked?: boolean }).marked === true)).toBe(true);
    expect(await page.locator('.dc-edge-inspector .dc-popover-inner').evaluate((el) => (el as HTMLElement).inert)).toBe(false);
    if (typed) await expect(operation).toHaveValue('Reserve stock');
  });

  test('Escape in the middle of a drag gives the editor back too', async ({ page }) => {
    await twoCloseServices(page, 'Cancelled drag');
    const editor = page.locator('.dc-edge-inspector');
    const end = page.locator('.dc-edge-endpoint').last();
    const from = (await end.boundingBox())!;
    const panel = (await editor.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(panel.x + panel.width / 2, panel.y + panel.height / 2, { steps: 12 });
    await expect(editor).toHaveAttribute('data-presentation', /retracted|tucked/);
    await page.keyboard.press('Escape');
    await expect(editor).toHaveAttribute('data-presentation', /full|compact/);
    await page.mouse.up();
    await expect(editor).toHaveAttribute('data-presentation', /full|compact/);
  });

  test('pin the ends, re-point one and reshape the line without the editor closing or moving off its controls', async ({ page }) => {
    await twoCloseServices(page, 'Continuous editing');
    const editor = page.locator('.dc-edge-inspector');
    await editor.evaluate((el) => {
      (el as HTMLElement & { marked?: boolean }).marked = true;
    });
    // Both ends attach automatically: pinning them is under Details.
    await editor.getByRole('button', { name: /^Details/ }).click();
    await page.getByRole('button', { name: 'Attachment: Auto' }).click();
    await page.getByRole('option', { name: 'Pinned', exact: true }).click();
    await expect(page.locator('.dc-edge-endpoint[data-pinned="true"]')).toHaveCount(2);
    await expectControlsReachable(page);

    // Re-point the target end to the lower side of its shape.
    const target = (await page.locator('.dc-node').nth(1).boundingBox())!;
    const end = (await page.locator('.dc-edge-endpoint').last().boundingBox())!;
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height - 3, { steps: 10 });
    await page.mouse.up();
    await expect(page.locator('.dc-edge[data-selected="true"]')).toHaveCount(1);
    await expect(editor).toHaveCount(1);
    expect(await editor.evaluate((el) => (el as HTMLElement & { marked?: boolean }).marked === true)).toBe(true);
    await expectControlsReachable(page);

    // Slide a run of the line, from a bend handle.
    const bend = page.locator('.dc-edge-bend').first();
    if (await bend.count()) {
      const box = (await bend.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 24, box.y + box.height / 2 + 24, { steps: 6 });
      await page.mouse.up();
      await expect(page.locator('.dc-edge[data-selected="true"]')).toHaveCount(1);
      await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
      expect(await editor.evaluate((el) => (el as HTMLElement & { marked?: boolean }).marked === true)).toBe(true);
      await expectControlsReachable(page);
    }
  });

  test('a moved editor follows its connector through a pan and keeps where it was put', async ({ page }) => {
    await twoCloseServices(page, 'Moved editor');
    const editor = page.locator('.dc-edge-inspector');
    const zone = (await editor.locator('.dc-overlay-head-title').first().boundingBox())!;
    await page.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2);
    await page.mouse.down();
    await page.mouse.move(zone.x + zone.width / 2 + 60, zone.y + zone.height / 2 + 40, { steps: 6 });
    await page.mouse.up();
    await expect(editor).toHaveAttribute('data-placement', 'manual');
    const before = (await editor.boundingBox())!;
    const label = (await controlPoints(page)).find((point) => point.name.startsWith('words'))!;
    // Pan the canvas with the wheel: the editor rides along with its connector.
    await page.mouse.move(80, 600);
    await page.mouse.wheel(0, 80);
    await expect.poll(async () => (await editor.boundingBox())!.y).not.toBe(before.y);
    const after = (await editor.boundingBox())!;
    const labelAfter = (await controlPoints(page)).find((point) => point.name.startsWith('words'))!;
    expect(Math.abs(after.y - before.y - (labelAfter.y - label.y))).toBeLessThanOrEqual(2);
    await expect(editor).toHaveAttribute('data-placement', 'manual');
  });

  // Was: a shape's editor that had been moved was left where it was, off the edge of a smaller window.
  test('a shape’s moved editor stays within reach when the window becomes smaller', async ({ page }) => {
    await newCanvas(page, 'Smaller window');
    await create(page, 'Service', { x: 360, y: 300 });
    const editor = page.locator('.dc-element-inspector');
    const head = (await editor.locator('.dc-overlay-head-title').boundingBox())!;
    const { width, height } = page.viewportSize()!;
    await page.mouse.move(head.x + 10, head.y + head.height / 2);
    await page.mouse.down();
    await page.mouse.move(width - 20, height - 20, { steps: 6 });
    await page.mouse.up();
    await expect(editor).toHaveAttribute('data-moved', 'true');
    expect((await editor.boundingBox())!.x).toBeGreaterThan(width / 2);
    await page.setViewportSize({ width: 760, height: 620 });
    await expect
      .poll(async () => {
        const box = (await editor.boundingBox())!;
        return box.x >= 0 && box.y >= 0 && box.x + box.width <= 760 && box.y + box.height <= 620;
      })
      .toBe(true);
    await editor.locator('.dc-overlay-head-close').click();
    await expect(editor).toHaveCount(0);
  });

  test('every canvas editor wears the same header, and its × puts it away', async ({ page }) => {
    await twoCloseServices(page, 'One header');
    const connector = page.locator('.dc-edge-inspector');
    await expect(connector.locator('.dc-overlay-head-title')).toHaveText(['Service', 'Service']);
    await connector.getByRole('button', { name: 'Close connector options' }).click();
    await expect(connector).toHaveCount(0);
    await expect(page.locator('.react-flow__edge.selected')).toHaveCount(0);

    await page.locator('.dc-node').first().click();
    const shape = page.locator('.dc-element-inspector');
    await expect(shape.locator('.dc-overlay-head-title')).toHaveText('Service');
    await shape.getByRole('button', { name: 'Close element options' }).click();
    await expect(shape).toHaveCount(0);
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
  });

  test('with no room clear of the controls, the editor steps back rather than cover them', async ({ page }) => {
    await twoCloseServices(page, 'No room');
    // The smallest window the editor is shown in (`capability/policy.ts`).
    await page.setViewportSize({ width: 713, height: 500 });
    // Brought into view on the small window, so the connector is there to keep clear of.
    await page.locator('.dc-zoom-value').click();
    await page.getByRole('dialog', { name: 'Zoom' }).getByRole('button', { name: /^Fit to view/ }).click();
    const editor = page.locator('.dc-edge-inspector');
    await expect.poll(async () => (await controlPoints(page)).filter((point) => point.x > 0 && point.x < 713 && point.y > 0 && point.y < 500).length).toBeGreaterThan(1);
    await page.waitForTimeout(400);
    const presentation = await editor.getAttribute('data-presentation');
    expect(presentation).toMatch(/compact|full|docked|retracted|tucked|away/);
    if (presentation === 'away') {
      // Handed to the canvas's corner; opening it there is the person's choice, shown as such.
      await page.getByRole('button', { name: 'Connector options' }).click();
      await expect(editor).toHaveAttribute('data-overriding', 'true');
      await page.keyboard.press('Escape');
      await expect(editor).not.toHaveAttribute('data-overriding', 'true');
    } else {
      await expectControlsReachable(page);
    }
  });
});
