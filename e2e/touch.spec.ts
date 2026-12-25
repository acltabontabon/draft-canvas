import { expect, test, type Page } from '@playwright/test';
import { cameraAtRest, newCanvas } from './canvas';

/**
 * The editor under a finger: a tablet held upright, a touch screen with room for the editor. A tap
 * selects, a hold opens the context menu a right-click would, two fingers zoom, and the create rail —
 * which overflows at this width — pages with its chevrons. (A phone's window shows the viewer, which
 * `viewer.spec.ts` covers.) Not a Playwright project of its own: the touch surface is one spec's
 * concern, not every spec's.
 */
test.use({ hasTouch: true, isMobile: true, viewport: { width: 768, height: 1024 } });

/** A shape via the palette — the one creation path that needs no pointer at all. */
async function addService(page: Page) {
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
  await page.keyboard.type('add service');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.locator('.dc-node-editor')).toHaveCount(0);
  await page.keyboard.press('Shift+1');
  // Fit animates: a gesture sent while that camera move is in flight can be overwritten by its tail.
  await cameraAtRest(page);
}

async function nodeCenter(page: Page) {
  const box = (await page.locator('.dc-node').first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * Holds a finger still at a point. Chromium gets a real touch through CDP; WebKit, which Playwright
 * cannot drive with raw touches, gets the pointer events a held finger produces — the same events the
 * editor listens for. All of them go to the element the finger came down on: a touch pointer is
 * captured by its first target, so the release and its click never land on whatever opened under
 * the finger meanwhile (the context menu a long-press shows — whose row it used to click).
 */
async function hold(page: Page, browserName: string, at: { x: number; y: number }, ms: number) {
  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y }] });
    await page.waitForTimeout(ms);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    return;
  }
  await page.evaluate(
    ([x, y]) => {
      const target = document.elementFromPoint(x, y)!;
      (window as unknown as { __heldTarget?: Element }).__heldTarget = target;
      const init = { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true, pointerId: 7, button: 0, clientX: x, clientY: y };
      target.dispatchEvent(new PointerEvent('pointerdown', init));
    },
    [at.x, at.y],
  );
  await page.waitForTimeout(ms);
  await page.evaluate(
    ([x, y]) => {
      const held = window as unknown as { __heldTarget?: Element };
      const target = held.__heldTarget ?? document.elementFromPoint(x, y)!;
      delete held.__heldTarget;
      const init = { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true, pointerId: 7, button: 0, clientX: x, clientY: y };
      target.dispatchEvent(new PointerEvent('pointerup', init));
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
    },
    [at.x, at.y],
  );
}

async function zoomOf(page: Page) {
  return page.locator('.react-flow__viewport').evaluate((el) => {
    const match = /scale\(([\d.]+)\)/.exec(el.style.transform);
    return match ? Number(match[1]) : 1;
  });
}

test.describe('touch', () => {
  // Playwright emulates a touch device (`isMobile`) only in Chromium and WebKit.
  test.skip(({ browserName }) => browserName === 'firefox', 'mobile emulation is not available for Firefox in Playwright');
  test('a tap selects a shape, and a tap on empty canvas clears it', async ({ page }) => {
    await newCanvas(page, 'Touch tap');
    await addService(page);
    await page.locator('.dc-canvas').click({ position: { x: 5, y: 5 } }); // drop the fresh selection
    await expect(page.locator('.dc-node[data-selected="true"]')).toHaveCount(0);

    const at = await nodeCenter(page);
    await page.touchscreen.tap(at.x, at.y);
    await expect(page.locator('.dc-node[data-selected="true"]')).toHaveCount(1);

    // Empty canvas, well below the shape the fit just centred — and checked to be the pane itself,
    // so a miss reads as "that point is covered", not as a tap that did nothing.
    const pane = (await page.locator('.react-flow__pane').boundingBox())!;
    const empty = { x: pane.x + pane.width / 2, y: pane.y + pane.height - 60 };
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, [empty.x, empty.y])).toContain('react-flow__pane');
    await page.touchscreen.tap(empty.x, empty.y);
    await expect(page.locator('.dc-node[data-selected="true"]')).toHaveCount(0);
  });

  test('a long-press on a shape opens its context menu; a short press does not', async ({ page, browserName }) => {
    await newCanvas(page, 'Touch long-press');
    await addService(page);
    const at = await nodeCenter(page);

    await hold(page, browserName, at, 150);
    await expect(page.locator('.dc-context-menu')).toHaveCount(0);

    await hold(page, browserName, at, 700);
    const menu = page.locator('.dc-context-menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Edit text' })).toBeVisible();
    // The shape the finger was on is what the menu is for.
    await expect(page.locator('.dc-node[data-selected="true"]')).toHaveCount(1);
  });

  test('a long-press on empty canvas opens the Add menu', async ({ page, browserName }) => {
    await newCanvas(page, 'Touch long-press pane');
    await addService(page);
    // Empty canvas below the shape the fit centred, above the corners that float over the pane's foot.
    const pane = (await page.locator('.react-flow__pane').boundingBox())!;
    const corner = (await page.locator('.dc-status-left').boundingBox())!;
    await hold(page, browserName, { x: pane.x + pane.width / 2, y: corner.y - 24 }, 700);
    const menu = page.locator('.dc-context-menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Service', exact: true })).toBeVisible();
  });

  test('two fingers moving apart zoom the canvas in', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'raw multi-touch is only dispatchable through CDP');
    // Headless Chromium on Linux receives the CDP touch points but does not turn two of them into a
    // pinch (the zoom never moves), where the macOS build does; CI's runners are Linux.
    test.skip(process.platform === 'linux', 'headless Chromium on Linux does not synthesize pinch-zoom from CDP touches');
    await newCanvas(page, 'Touch pinch');
    await addService(page);
    await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
    const before = await zoomOf(page);

    const cdp = await page.context().newCDPSession(page);
    // Fit puts the shape at the canvas centre. Pinching there starts a node drag, not a canvas
    // gesture; choose empty canvas below it, with every touch point inside the viewport.
    const pane = (await page.locator('.react-flow__pane').boundingBox())!;
    const cx = pane.x + pane.width / 2;
    const cy = pane.y + pane.height * 0.8;
    expect(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')), { x: cx, y: cy })).toBe(true);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: cx - 30, y: cy, id: 0 },
        { x: cx + 30, y: cy, id: 1 },
      ],
    });
    // A real gesture spans frames. Sending every move and the release in one compositor frame can
    // coalesce away the starting distance, so Chromium never recognizes a pinch.
    const nextFrame = () => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    await nextFrame();
    for (let step = 1; step <= 8; step += 1) {
      const spread = 30 + step * 15;
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          { x: cx - spread, y: cy, id: 0 },
          { x: cx + spread, y: cy, id: 1 },
        ],
      });
      await nextFrame();
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();

    // Closer by a third, or as close as the canvas goes (a lone shape fitted to a tablet is nearly there already).
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(Math.min(before * 1.3, 3.99));
  });

  // Was: the finger the pinch began with went on waiting to draw, so the next arrow made two; a touch
  // the system took away left the line up and the keyboard dead; and a finger held still opened a menu.
  test('one finger draws with the Arrow, and a pinch or a touch taken away leaves no line behind', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'raw touches are only dispatchable through CDP');
    await newCanvas(page, 'Touch arrow');
    await page.evaluate(async () => {
      const { createNode } = await import('/src/document/factory.ts');
      const { useEditorStore } = await import('/src/store/editorStore.ts');
      const editor = useEditorStore.getState();
      const nodes = [['web', 80, 200], ['orders', 480, 200], ['mail', 280, 420]].map(([id, x, y]) => createNode({ id: id as string, type: 'service', x: x as number, y: y as number, text: id as string }));
      editor.setDocument({ ...editor.document, nodes, viewport: { x: 0, y: 0, zoom: 1 } });
    });
    await cameraAtRest(page);
    const state = () => page.evaluate(async () => {
      const [{ useEditorStore }, { useUiStore }] = await Promise.all([import('/src/store/editorStore.ts'), import('/src/store/uiStore.ts')]);
      const { arrow, interactionActive } = useUiStore.getState();
      return { edges: useEditorStore.getState().document.edges.map((e: { source: string; target: string }) => `${e.source} to ${e.target}`), arrow, held: interactionActive, line: document.querySelector('.react-flow__connection') !== null };
    });
    const middle = async (id: string) => {
      const box = (await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const cdp = await page.context().newCDPSession(page);
    const nextFrame = () => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    const send = async (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', ...touchPoints: { x: number; y: number; id: number }[]) => {
      await cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      await nextFrame();
    };
    const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
      for (let step = 1; step <= 6; step += 1) await send('touchMove', { x: from.x + ((to.x - from.x) * step) / 6, y: from.y + ((to.y - from.y) * step) / 6, id: 0 });
    };
    await page.evaluate(async () => (await import('/src/commands/arrowTool.ts')).takeArrow());

    // Held still, then joined by a second finger: the two are the camera's.
    const web = await middle('web');
    await send('touchStart', { ...web, id: 0 });
    await page.waitForTimeout(650);
    await expect(page.locator('.dc-context-menu')).toHaveCount(0);
    const other = { x: web.x + 120, y: web.y + 420, id: 1 };
    await send('touchStart', { ...web, id: 0 }, other);
    for (let step = 1; step <= 5; step += 1) await send('touchMove', { x: web.x - step * 6, y: web.y, id: 0 }, { ...other, x: other.x + step * 6 });
    await send('touchEnd');
    expect(await state()).toEqual({ edges: [], arrow: { from: null }, held: false, line: false });

    // Taken away with the line under way.
    const [start, orders] = [await middle('web'), await middle('orders')];
    await send('touchStart', { ...start, id: 0 });
    await drag(start, orders);
    expect(await state()).toMatchObject({ held: true, line: true });
    await send('touchCancel');
    expect(await state()).toEqual({ edges: [], arrow: { from: null }, held: false, line: false });

    // And the next one is one arrow, from where it was drawn.
    const mail = await middle('mail');
    await send('touchStart', { ...mail, id: 0 });
    await drag(mail, orders);
    await send('touchEnd');
    await expect.poll(state).toEqual({ edges: ['mail to orders'], arrow: null, held: false, line: false });
    await cdp.detach();
  });

  test("the create rail's chevron pages the tools that don't fit", async ({ page }) => {
    await newCanvas(page, 'Touch rail');
    // With a shape drawn Present arrives beside Share and the rail has its least room; an empty
    // canvas leaves it nearly enough, so the page is only a few pixels.
    await addService(page);
    const rail = page.locator('.dc-create-rail');
    await expect(rail).toBeVisible();
    const more = page.getByRole('button', { name: 'Show more tools' });
    await expect(more).toBeVisible();
    expect(await rail.evaluate((el) => el.scrollLeft)).toBe(0);
    const box = (await more.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => rail.evaluate((el) => el.scrollLeft)).toBeGreaterThan(40);
  });
});
