import { expect, test, type Page } from '@playwright/test';
import { create, newCanvas, nextFrames } from './canvas';

/**
 * The editor's chrome, measured rather than looked at: toasts clear of the toolbar, the status bar
 * holding together at the smallest width the editor has, the canvas showing where keyboard focus is, and the blank-canvas
 * hint reaching assistive technology and getting out of the chooser's way.
 */

/** A toast, without a flow of its own to produce one: pasting prose says "Nothing to paste". */
async function toast(page: Page) {
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', 'graphics are nice, but this is prose');
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('.dc-toast-message')).toContainText('Nothing to paste');
}

/** The smallest window the editor is shown in with a mouse (`capability/policy.ts`). */
const MINIMUM = { width: 713, height: 500 };

test.describe('the smallest window the editor is shown in', () => {
  for (const width of [MINIMUM.width, 760]) {
    test(`the status corners hold together at ${width}px with every chip on them: nothing overflows the window or runs into the other corner`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await newCanvas(page, `Status bar ${width}`);
      // Every chip the bar can carry at once. Stand-ins with exactly the classes the real ones have,
      // so the bar is measured full without drawing a runtime connector, a finding, an open point and
      // a C4 level. The editor is never narrower than this, so nothing is hidden to make room.
      await page.locator('.dc-status-right').evaluate((right) => {
        for (const [name, text] of [['dc-status-outage', 'Try an outage'], ['dc-status-checks', '3 findings'], ['dc-status-open-points', '2 open'], ['dc-status-level', 'Container']] as const) {
          const chip = document.createElement('button');
          chip.className = `dc-button dc-button-quiet ${name}`;
          chip.textContent = text;
          right.prepend(chip);
        }
      });
      for (const name of ['dc-status-outage', 'dc-status-checks', 'dc-status-open-points', 'dc-status-level']) {
        await expect(page.locator(`.dc-status-right > button.${name}`)).toBeVisible();
      }
      const bar = await page.locator('.dc-status').evaluate((element) => {
        const left = element.querySelector('.dc-status-left')!.getBoundingClientRect();
        const right = element.querySelector('.dc-status-right')!.getBoundingClientRect();
        return {
          overflows: element.scrollWidth > element.clientWidth,
          overlap: left.left < right.right && right.left < left.right && left.top < right.bottom && right.top < left.bottom,
          // The corners float over the canvas, inset from its edges: measured against the layer's own box.
          rightEdge: right.right,
          width: element.getBoundingClientRect().right,
        };
      });
      expect(bar.overflows).toBe(false);
      expect(bar.overlap).toBe(false);
      // The right corner stands flush with the layer's edge, and Firefox adds up a box's left and
      // width to a hair past it (701.00002 of 701): a hundredth of a pixel is the same place.
      expect(bar.rightEdge).toBeLessThanOrEqual(bar.width + 0.01);
    });
  }

  test('a toast sits below the toolbar, which is one row', async ({ page, browserName }) => {
    test.skip(browserName === 'firefox', 'Firefox protects the clipboard data of synthetic paste events');
    await page.setViewportSize(MINIMUM);
    await newCanvas(page, 'Toast offset');
    const toolbar = (await page.locator('.dc-toolbar').boundingBox())!;
    expect(toolbar.height).toBeLessThan(60); // one row: the title, the create rail, Present and Share
    await toast(page);
    const box = (await page.locator('.dc-toasts').boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(toolbar.y + toolbar.height);
  });
});

test.describe('a window too small for the editor', () => {
  for (const width of [360, 375]) {
    test(`shows the viewer at ${width}px, with no editor chrome to fold and nothing overflowing`, async ({ page }) => {
      await newCanvas(page, `Viewer ${width}`);
      await create(page, 'Service', { x: 300, y: 300 });
      await page.setViewportSize({ width, height: 700 });
      await expect(page.locator('.dc-editor.dc-shared-reader')).toBeVisible();
      // What used to be folded to fit is not there to fold.
      await expect(page.locator('.dc-toolbar')).toHaveCount(0);
      await expect(page.locator('.dc-status-right')).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const bar = (await page.locator('.dc-reader-header-actions').boundingBox())!;
      expect(bar.x + bar.width).toBeLessThanOrEqual(width);
      // One row of chrome, and the diagram has the rest.
      const canvas = (await page.locator('.dc-editor-canvas').boundingBox())!;
      expect(canvas.y).toBeLessThan(72);
      expect(canvas.width).toBe(width);
    });
  }
});

test.describe('keyboard and assistive technology', () => {
  test('Tab onto the canvas draws no border round it, and moves nothing', async ({ page }) => {
    await newCanvas(page, 'Canvas focus ring');
    const canvas = page.locator('.dc-canvas');
    // From the title field, so the last input was the keyboard and `:focus-visible` applies.
    await page.getByLabel('Diagram title').focus();
    await page.keyboard.press('Shift+Tab');
    // Measured here, with the title field settled and just before the canvas takes focus. Taken any
    // earlier it caught the toolbar still settling by 0.015px on Firefox, which is not focus's doing.
    const before = await canvas.boundingBox();
    await canvas.focus();
    await expect(canvas).toBeFocused();
    // Keyboard focus used to draw an inset ring here. It held for as long as the last input was a
    // key — and tools are keys — so it read as a border round the canvas, and is gone: neither that
    // ring nor the browser's own.
    await expect(canvas).toHaveCSS('outline-style', 'none');
    // Within half a pixel, not exactly.
    const after = (await canvas.boundingBox())!;
    for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(after[key] - before![key]), key).toBeLessThan(0.5);
  });

  test('Shift+F10 with nothing selected opens the canvas menu, reachable and usable by keyboard', async ({ page }) => {
    await newCanvas(page, 'Pane menu by keyboard');
    await page.locator('.dc-canvas').focus();
    await page.keyboard.press('Shift+F10');
    const menu = page.locator('.dc-context-menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Service', exact: true })).toBeVisible();
    // The first row is highlighted at once, so the arrows and Enter work: walk to Service, take it.
    await expect(menu.locator('[data-highlighted="true"]')).toHaveCount(1);
    for (let step = 0; step < 6 && !(await menu.locator('[data-highlighted="true"]').textContent())?.startsWith('Service'); step += 1) {
      await page.keyboard.press('ArrowDown');
    }
    await expect(menu.locator('[data-highlighted="true"]')).toHaveText('Service');
    await page.keyboard.press('Enter');
    await expect(menu).toBeHidden();
    await expect(page.locator('.dc-node')).toHaveCount(1);
  });

  test('the blank-canvas keys are read out, and get out of the way of the chooser they lead to', async ({ page }) => {
    await newCanvas(page, 'Blank canvas hint');
    const hint = page.getByRole('status').filter({ hasText: 'Start drawing' });
    await expect(hint).toBeVisible();
    await expect(hint).toContainText('S');
    await expect(hint).toContainText('D');
    await expect(hint).toContainText('Q');
    await page.locator('.react-flow__pane').dblclick({ position: { x: 600, y: 400 } });
    const chooser = page.locator('.dc-quick-connect-item').first();
    await expect(chooser).toBeVisible();
    await expect(page.locator('.dc-empty-start')).toHaveCSS('visibility', 'hidden');
    // The highlighted row carries an accent bar, not only a tint that is 1.1:1 against the menu.
    await expect(page.locator('.dc-quick-connect-item[data-highlighted="true"]').first()).not.toHaveCSS('box-shadow', 'none');
    await page.keyboard.press('Escape');
    await expect(page.locator('.dc-empty-start')).toHaveCSS('visibility', 'visible');
  });
});

test.describe('a coarse pointer', () => {
  // A tablet's window: touch, with room for the editor. (A phone's shows the viewer.)
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 768 } });

  // Emulated, not a real finger: Chromium reports `(pointer: coarse)` for a touch context, which is
  // what the rules key on. What a thumb really hits is for a device to say.
  test('chrome grows to a 40px target: buttons, status bar, popovers and menu rows', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'WebKit and Firefox contexts here do not report a coarse pointer');
    await newCanvas(page, 'Touch targets');
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type('add service');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+1');
    await nextFrames(page);

    const heights = (selector: string) =>
      page.locator(selector).evaluateAll((elements) =>
        elements.filter((element) => getComputedStyle(element).display !== 'none').map((element) => Math.round(element.getBoundingClientRect().height)),
      );
    // The canvas's right corner: the zoom percentage, Appearance, Help.
    const status = await heights('.dc-status .dc-status-right button');
    expect(status.length).toBeGreaterThanOrEqual(3);
    for (const height of status) expect(height).toBeGreaterThanOrEqual(40);

    // The selected shape's popover: every control in its row.
    await page.locator('.dc-node').first().tap();
    await expect(page.locator('.dc-element-inspector')).toBeVisible();
    const popover = await heights('.dc-element-inspector .dc-element-identity-row .dc-button, .dc-element-inspector .dc-inspector-select-button');
    expect(popover.length).toBeGreaterThanOrEqual(4);
    for (const height of popover) expect(height).toBeGreaterThanOrEqual(40);

    // And a context menu's rows, opened the keyboard way (a long-press needs a real finger).
    await page.locator('.dc-canvas').focus();
    await page.keyboard.press('Shift+F10');
    await expect(page.locator('.dc-context-menu')).toBeVisible();
    const rows = await heights('.dc-context-menu .dc-context-menu-item');
    expect(rows.length).toBeGreaterThan(3);
    for (const height of rows) expect(height).toBeGreaterThanOrEqual(40);
  });
});

test('a mouse keeps the compact chrome in a small window too', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await newCanvas(page, 'Mouse targets');
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(false);
  await create(page, 'Service', { x: 200, y: 300 });
  await page.locator('.dc-node').first().click();
  const zoom = page.locator('.dc-zoom-value');
  expect((await zoom.boundingBox())!.height).toBeLessThan(36);
});

test('the Add to canvas picker stays inside the shortest window the editor has, and the keyboard’s row is always in view', async ({ page }) => {
  // Asked for at the foot of the canvas, where the picker has least room below it.
  await page.setViewportSize(MINIMUM);
  await newCanvas(page, 'Short picker');
  await page.locator('.react-flow__pane').dblclick({ position: { x: 300, y: 380 } });
  const menu = page.locator('.dc-quick-connect');
  await expect(menu).toBeVisible();
  const rows = menu.locator('.dc-quick-connect-item');
  // Wholly in view, give or take the fraction of a pixel the menu's own position is rounded by.
  const SEEN = 0.97;
  // It stays inside the window, wherever it was asked for.
  const box = (await menu.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(MINIMUM.height);

  // End highlights the last row, wholly visible with its label.
  await page.keyboard.press('End');
  await expect(rows.last()).toHaveAttribute('data-highlighted', 'true');
  await expect(rows.last()).toBeInViewport({ ratio: SEEN });
  const last = (await rows.last().boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(box.y + box.height + 0.5);

  await page.keyboard.press('Home');
  await expect(rows.first()).toBeInViewport({ ratio: SEEN });
  // One row at a time keeps up too, wrapping from the first row to the last.
  await page.keyboard.press('ArrowUp');
  await expect(rows.last()).toBeInViewport({ ratio: SEEN });
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(page.locator('.dc-node')).toHaveCount(1);
});
