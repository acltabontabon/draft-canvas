import { expect, test, type Locator, type Page } from '@playwright/test';
import { cameraAtRest, create, newCanvas, nextFrames } from './canvas';
import { serveStarterGallery } from './gallery';

/** The open file's own style, as the store holds it. */
const documentStyle = (page: Page) =>
  page.evaluate(async () => {
    // Browser URLs use Vite's module graph, independently of the test runner's module instances.
    // oxlint-disable-next-line typescript/no-explicit-any
    const { fileOf, useEditorStore } = (await import(/* @vite-ignore */ '/src/store/editorStore.ts' as string)) as any;
    return fileOf(useEditorStore.getState()).style ?? null;
  });

/** How heavy the first shape's outline is drawn on the canvas. */
const outlineWidth = (page: Page) =>
  page
    .locator('.react-flow__node [stroke-width]')
    .first()
    .evaluate((element) => Number(element.getAttribute('stroke-width')));

async function openAppearance(page: Page) {
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
  await page.keyboard.type('Appearance');
  await expect(page.getByRole('option', { selected: true })).toContainText('Appearance');
  await page.keyboard.press('Enter');
  // Beside the canvas, never over it: the diagram is what a style is judged on.
  const settings = page.getByRole('complementary', { name: 'Appearance', exact: true });
  await expect(settings).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  return settings;
}

/** The panel's three short pages: what to draw in, the paper, the pen. */
async function show(settings: Locator, tab: 'Styles' | 'Canvas' | 'Drawing') {
  await settings.getByRole('tab', { name: tab, exact: true }).click();
  await expect(settings.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true');
}

test('Appearance tabs share one tab stop and switch with the arrow keys', async ({ page }) => {
  await newCanvas(page, 'Keyboard appearance');
  const settings = await openAppearance(page);
  await settings.getByRole('button', { name: 'Done', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(settings.getByRole('tab', { name: 'Styles', selected: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(settings.getByRole('tab', { name: 'Canvas', selected: true })).toBeFocused();
  await expect(settings.getByRole('tabpanel', { name: 'Canvas' })).toBeVisible();
  await expect(settings.getByRole('tab', { name: 'Styles' })).toHaveAttribute('tabindex', '-1');
  await expect(settings.getByRole('tab', { name: 'Drawing' })).toHaveAttribute('tabindex', '-1');
  await page.keyboard.press('End');
  await expect(settings.getByRole('tab', { name: 'Drawing', selected: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(settings.getByRole('tab', { name: 'Styles', selected: true })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(settings.getByRole('tab', { name: 'Drawing', selected: true })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(settings.getByRole('tab', { name: 'Styles', selected: true })).toBeFocused();
});

test('a style is made beside the canvas, kept on this device, and the open diagram follows it', async ({ page }) => {
  await newCanvas(page, 'My style');
  await create(page, 'Service', { x: 420, y: 320 });
  await page.keyboard.press('Escape');

  // A new diagram starts with a copy of the style in use: the built-in Clean.
  expect(await documentStyle(page)).toMatchObject({ v: 1, hand: { base: 'clean' } });
  const regular = await outlineWidth(page);

  let settings = await openAppearance(page);
  const mine = settings.getByRole('group', { name: 'My style' });
  await expect(mine.getByRole('radio', { name: /^Clean/ })).toBeChecked();
  await expect(settings.getByText(/following your changes here/)).toBeVisible();

  // The first change makes it a style of the person's own, and the diagram on the canvas, which
  // was drawn in that style, follows at once with the panel still open beside it.
  await show(settings, 'Drawing');
  // One after the other, with nothing between: changes to a style fold into one undo step only
  // while they keep coming (the history's coalesce window), and a look at another tab is a pause.
  await settings.getByRole('radiogroup', { name: 'Line weight', exact: true }).getByText('Bold', { exact: true }).click();
  await settings.getByRole('radiogroup', { name: 'Corners', exact: true }).getByText('Round', { exact: true }).click();
  await expect.poll(() => outlineWidth(page)).toBeGreaterThan(regular);
  await expect.poll(async () => (await documentStyle(page))?.general).toEqual({ weight: 'bold', corners: 'round' });
  await show(settings, 'Styles');
  await expect(mine.getByRole('radio', { name: /^My style/ })).toBeChecked();
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(settings).toBeHidden();

  // Everything changed in that visit is one step, which undo takes back.
  await page.locator('.react-flow__pane').click({ position: { x: 40, y: 40 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => outlineWidth(page)).toBe(regular);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => outlineWidth(page)).toBeGreaterThan(regular);

  // The style is this device's: still there, and still the one in use, after a reload.
  await page.reload();
  await expect(page.locator('.dc-editor')).toBeVisible();
  settings = await openAppearance(page);
  await expect(settings.getByRole('group', { name: 'My style' }).getByRole('radio', { name: /^My style/ })).toBeChecked();
  await expect(settings.getByText(/following your changes here/)).toBeVisible();
});

test('a diagram with a look of its own keeps it until asked', async ({ page }) => {
  await newCanvas(page, 'Its own look');
  await create(page, 'Service', { x: 420, y: 320 });
  await page.keyboard.press('Escape');
  // As it would arrive from someone else: drawn in a style that is not this device's.
  await page.evaluate(async () => {
    // oxlint-disable-next-line typescript/no-explicit-any
    const { useEditorStore } = (await import(/* @vite-ignore */ '/src/store/editorStore.ts' as string)) as any;
    useEditorStore.getState().setDocumentStyle({ v: 1, name: 'Theirs', hand: { base: 'sketch' }, general: { weight: 'fine' } });
  });
  const theirs = await outlineWidth(page);

  const settings = await openAppearance(page);
  await expect(settings.getByText(/Your changes here do not touch it/)).toBeVisible();
  await show(settings, 'Drawing');
  await settings.getByRole('radiogroup', { name: 'Line weight', exact: true }).getByText('Bold', { exact: true }).click();
  expect(await documentStyle(page)).toMatchObject({ name: 'Theirs', general: { weight: 'fine' } });
  expect(await outlineWidth(page)).toBe(theirs);

  await show(settings, 'Styles');
  await settings.getByRole('button', { name: 'Use my style', exact: true }).click();
  // Drawn in it now: that is said, and there is nothing left to press.
  await expect(settings.getByRole('button', { name: 'Use my style', exact: true })).toHaveCount(0);
  await expect(settings.getByText(/following your changes here/)).toBeVisible();
  expect(await documentStyle(page)).toMatchObject({ name: 'My style', general: { weight: 'bold' } });
  await expect.poll(() => outlineWidth(page)).toBeGreaterThan(theirs);
});

test('the diagram is framed again in the canvas the panel leaves it', async ({ page }) => {
  await newCanvas(page, 'Framing');
  await create(page, 'Service', { x: 160, y: 320 });
  await create(page, 'Data Store', { x: 1150, y: 320 });
  await page.keyboard.press('Escape');
  const settings = await openAppearance(page);
  // Both ends of the diagram are on the canvas, clear of the panel beside it. The panel's edge is
  // read each time, and kept only once the diagram is clear of it: read once as the panel appears
  // it is still on its way in, far to the right of where it stops, and a diagram framed flush
  // against the panel (or a pixel under it) passed. And only once the panel has arrived: barely
  // open, it was already clear of a diagram that had not been framed yet, and that edge was kept
  // (Firefox).
  await settings.evaluate((panel) => Promise.all(panel.getAnimations().map((animation) => animation.finished)));
  await expect
    .poll(async () => (await settings.boundingBox())!.x - Math.max(...(await page.locator('.react-flow__node').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().right)))))
    .toBeGreaterThan(8);
  const edge = (await settings.boundingBox())!.x;
  expect(Math.min(...(await page.locator('.react-flow__node').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().left))))).toBeGreaterThan(0);

  // Done puts the view back where it was before the panel took its room.
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(settings).toBeHidden();
  await expect
    .poll(async () => Math.max(...(await page.locator('.react-flow__node').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().right)))))
    .toBeGreaterThan(edge);

  // Unless the view was moved meanwhile: then it is the person's, and stays where they put it.
  const panel = await openAppearance(page);
  await expect
    .poll(async () => Math.max(...(await page.locator('.react-flow__node').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().right)))))
    .toBeLessThan(edge);
  await page.mouse.move(300, 600);
  await page.mouse.wheel(0, 40);
  await panel.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(panel).toBeHidden();
  await page.waitForTimeout(900);
  expect(Math.max(...(await page.locator('.react-flow__node').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().right))))).toBeLessThan(edge);
});

test('the diagram is framed in the canvas that is left even when React Flow measures it late', async ({ page }) => {
  // React Flow frames a fit for the size its own ResizeObserver last reported. A busy WebKit
  // delivered that report after the panel's fallback timer had run: the diagram was framed for the
  // canvas as it was, nothing moved, and it stayed under the panel. Reports held back here make that
  // happen every time.
  await page.addInitScript(() => {
    const Native = window.ResizeObserver;
    const late = window as unknown as { lateResizeMs: number };
    late.lateResizeMs = 0;
    window.ResizeObserver = class extends Native {
      constructor(callback: ResizeObserverCallback) {
        super((entries, observer) => {
          if (late.lateResizeMs > 0) window.setTimeout(() => callback(entries, observer), late.lateResizeMs);
          else callback(entries, observer);
        });
      }
    };
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await newCanvas(page, 'Measured late');
  await create(page, 'Service', { x: 300, y: 240 });
  await page.keyboard.press('Escape');
  // Framed as Fit to view frames it, so a fit for the canvas as it was moves nothing.
  const viewport = () => page.locator('.react-flow__viewport').evaluate((element) => (element as HTMLElement).style.transform);
  const unfitted = await viewport();
  await page.keyboard.press('Shift+1');
  await expect.poll(viewport).not.toBe(unfitted);
  await nextFrames(page);

  await page.evaluate(() => {
    (window as unknown as { lateResizeMs: number }).lateResizeMs = 700;
  });
  const settings = await openAppearance(page);
  await expect
    .poll(async () => (await settings.boundingBox())!.x - (await page.locator('.react-flow__node').first().evaluate((node) => node.getBoundingClientRect().right)))
    .toBeGreaterThan(8);
});

/**
 * Lets a journey hold the Appearance panel part way open: once `holdRoom` is set, the panel's own
 * animations are paused as it is added, barely open, and kept in `room` for the journey to move.
 */
async function holdingRoom(page: Page) {
  await page.addInitScript(() => {
    const held = window as unknown as { holdRoom: boolean; room: Animation[] };
    held.holdRoom = false;
    held.room = [];
    new MutationObserver((records) => {
      if (!held.holdRoom) return;
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement) || !node.classList.contains('dc-style-panel')) continue;
          // Barely open: there to be seen, with nearly all of its room still to take.
          for (const animation of node.getAnimations()) {
            animation.pause();
            animation.currentTime = 1;
            held.room.push(animation);
          }
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

test('the diagram is framed for the room the panel ends with when it was framed part way there', async ({ page }) => {
  // The fit waits for the canvas to stop changing size. A busy WebKit drew nothing for longer than
  // that wait while the canvas was still narrowing, and the wait's timer came first: the diagram was
  // framed for a canvas wider than the one that was left, that was taken for framed, and it stayed
  // part under the panel. The panel held part way open makes that happen every time.
  await holdingRoom(page);
  await newCanvas(page, 'Framed part way');
  await create(page, 'Service', { x: 160, y: 320 });
  await create(page, 'Data Store', { x: 1150, y: 320 });
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    (window as unknown as { holdRoom: boolean }).holdRoom = true;
  });
  const settings = await openAppearance(page);
  const clear = async () => (await settings.boundingBox())!.x - Math.max(...(await page.locator('.react-flow__node').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().right))));
  expect(await page.evaluate(() => (window as unknown as { room: Animation[] }).room.length)).toBeGreaterThan(0);

  // Part way, and staying there long enough to be framed for.
  await page.evaluate(() => {
    for (const animation of (window as unknown as { room: Animation[] }).room) animation.currentTime = 40;
  });
  await expect.poll(clear).toBeGreaterThan(8);
  const partWay = (await settings.boundingBox())!.x;

  // The rest of the way, and only then looked at: framed part way is clear of a panel still part
  // way. Framed again, for the canvas that is left.
  await page.evaluate(async () => {
    const room = (window as unknown as { room: Animation[] }).room;
    for (const animation of room) animation.play();
    await Promise.all(room.map((animation) => animation.finished));
  });
  expect((await settings.boundingBox())!.x).toBeLessThan(partWay);
  await expect.poll(clear).toBeGreaterThan(8);
});

test('a diagram framed twice as the panel opens is no further away than it was', async ({ page }) => {
  // A fit flies in an arc: it draws back a little on the way and comes in again. The second framing
  // took "never closer than it was" from the zoom at that moment, and when the first was still in
  // flight that was the arc's own, a little further out: the diagram was left smaller than the
  // person had it, and stayed so (WebKit, on a CI runner: a 120 px shape came back 119).
  await holdingRoom(page);
  await newCanvas(page, 'Framed twice');
  await create(page, 'Data Store', { x: 420, y: 320 });
  await page.keyboard.press('Escape');
  const node = page.locator('.react-flow__node').first();
  const box = () => node.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return [Math.round(rect.width), Math.round(rect.height)];
  });
  const before = await box();
  const viewport = () => page.locator('.react-flow__viewport').evaluate((element) => (element as HTMLElement).style.transform);
  const resting = await viewport();
  await page.evaluate(() => {
    (window as unknown as { holdRoom: boolean }).holdRoom = true;
  });
  const settings = await openAppearance(page);
  await page.evaluate(() => {
    for (const animation of (window as unknown as { room: Animation[] }).room) animation.currentTime = 40;
  });
  // Framed part way, and on its way: the panel takes the rest of its room at once, so the second
  // framing starts while the first is still in flight.
  await expect.poll(viewport, { intervals: [10] }).not.toBe(resting);
  await page.evaluate(() => {
    for (const animation of (window as unknown as { room: Animation[] }).room) animation.finish();
  });
  await settings.evaluate((panel) => Promise.all(panel.getAnimations().map((animation) => animation.finished)));
  // Long enough for the canvas to have gone quiet and the second framing to have begun.
  await page.waitForTimeout(400);
  await cameraAtRest(page);
  expect(await box()).toEqual(before);
});

test('closing Appearance after changing rooms keeps the current room in view', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await newCanvas(page, 'Appearance across rooms');
  await create(page, 'Service', { x: 300, y: 240 });
  await page.keyboard.press('ControlOrMeta+ArrowDown');
  await expect(page.getByText('What runs inside Service?', { exact: true })).toBeVisible();
  await create(page, 'Data Store', { x: 650, y: 260 });
  await page.keyboard.press('ControlOrMeta+ArrowUp');
  const room = page.locator('.dc-room');
  await expect(room).toHaveCount(0);
  await nextFrames(page);

  const viewport = () => page.locator('.react-flow__viewport').evaluate((element) => (element as HTMLElement).style.transform);
  const rootCamera = await viewport();
  const settings = await openAppearance(page);
  await expect.poll(viewport).not.toBe(rootCamera);
  const panelCamera = await viewport();
  await page.keyboard.press('ControlOrMeta+ArrowDown');
  await expect(room).toBeVisible();
  await expect.poll(viewport).not.toBe(panelCamera);
  const roomCamera = await viewport();
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(settings).toBeHidden();
  await nextFrames(page);
  expect(await viewport()).toBe(roomCamera);
});

test('a style’s colours dress the whole editor, and leave the app outside it alone', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await newCanvas(page, 'Colours');
  await create(page, 'Service', { x: 420, y: 320 });
  await page.keyboard.press('Escape');
  const read = (selector: string, name: string) => page.evaluate(([at, variable]) => getComputedStyle(document.querySelector(at!)!).getPropertyValue(variable!).trim(), [selector, name]);
  const colours = async () => ({
    canvas: await read('.dc-canvas', '--dc-canvas'),
    bar: await read('.dc-status', '--dc-surface'),
    app: await read(':root', '--dc-canvas'),
    appBar: await read(':root', '--dc-surface'),
  });
  const plain = await colours();
  expect(plain.canvas).toBe(plain.app);
  expect(plain.bar).toBe(plain.appBar);

  const settings = await openAppearance(page);
  await show(settings, 'Canvas');
  await settings.locator('.dc-look-palette', { hasText: 'Paper' }).click();
  await expect(settings.getByRole('radio', { name: /^Paper:/ })).toBeChecked();

  // The canvas, and the bars and panels round it: one piece of paper. Home and dialogs are the app's.
  const dressed = await colours();
  expect(dressed.canvas).not.toBe(plain.canvas);
  expect(dressed.bar).not.toBe(plain.bar);
  expect([dressed.app, dressed.appBar]).toEqual([plain.app, plain.appBar]);

  // A brand colour marks what is chosen, in the editor and nowhere else.
  const mark = await read('.dc-status', '--dc-selection');
  await settings.locator('.dc-look-swatch[title="Indigo"]').click();
  await expect.poll(() => read('.dc-status', '--dc-selection')).toBe('#4f46e5');
  expect(await read(':root', '--dc-selection')).toBe(mark);
  // And it stays when the colours under it change.
  await settings.locator('.dc-look-palette', { hasText: 'Blueprint' }).click();
  await expect.poll(() => read('.dc-status', '--dc-selection')).toBe('#4f46e5');
});

test('a canvas colour of the person’s own and a backdrop are seen on the canvas, and travel with the diagram', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await newCanvas(page, 'Canvas');
  await create(page, 'Service', { x: 420, y: 320 });
  await page.keyboard.press('Escape');
  await expect(page.locator('.dc-canvas-backdrop')).toHaveCount(0);

  const settings = await openAppearance(page);
  await show(settings, 'Canvas');
  await settings.locator('.dc-look-swatch[title="Midnight"]').click();
  await expect(settings.getByRole('radiogroup', { name: 'Canvas colour' }).getByRole('radio', { name: 'Midnight', exact: true })).toBeChecked();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('.dc-canvas')!).getPropertyValue('--dc-canvas').trim())).toBe('#10162b');
  // One colour is one scheme: the diagram is drawn on it whatever the device prefers.
  expect(Object.keys((await documentStyle(page)).schemes)).toEqual(['dark']);

  await settings.locator('.dc-look-backdrop', { hasText: 'Stars' }).click();
  await expect(settings.getByRole('radiogroup', { name: 'Backdrop' }).getByRole('radio', { name: /^Stars/ })).toBeChecked();
  const backdrop = page.locator('.dc-canvas-backdrop');
  await expect(backdrop).toBeVisible();
  expect(await backdrop.evaluate((element) => getComputedStyle(element).backgroundImage)).toContain('data:image/svg+xml');
  // Canvas chrome: it never takes a click meant for the diagram.
  expect(await backdrop.evaluate((element) => getComputedStyle(element).pointerEvents)).toBe('none');
  const style = await documentStyle(page);
  expect(style.assets.map((asset: { id: string }) => asset.id)).toEqual([style.backdrop.art]);

  await settings.locator('.dc-look-backdrop', { hasText: 'None' }).click();
  await expect(backdrop).toHaveCount(0);
  expect((await documentStyle(page)).assets).toBeUndefined();
});

test('a shape is drawn with a picture of the person’s own, and stays the shape it was', async ({ page }) => {
  await newCanvas(page, 'Own drawing');
  await create(page, 'Data Store', { x: 420, y: 320 });
  await page.keyboard.press('Escape');
  const node = page.locator('.react-flow__node').first();
  const box = () => node.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return [Math.round(rect.width), Math.round(rect.height)];
  });
  const before = await box();
  const builtIn = await node.locator('path, ellipse, rect').count();
  const name = (await node.textContent()) ?? '';
  expect(name).not.toBe('');

  const settings = await openAppearance(page);
  await show(settings, 'Drawing');
  await settings.locator('.dc-prefs-shape', { hasText: 'Data store' }).click();
  await settings.getByRole('button', { name: 'Paste SVG', exact: true }).click();
  await settings.getByRole('textbox', { name: 'SVG code' }).fill(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" onload="window.__pwned = true"><script>window.__pwned = true</script>' +
      '<path d="M25 10H75Q92 50 75 90H25Q8 50 25 10Z" fill="#f4e2c0" stroke="#5b3413" stroke-width="5"/>' +
      '<path d="M19 30Q50 36 81 30" fill="none" stroke="#5b3413" stroke-width="6"/><image href="https://example.test/x.png" width="5" height="5"/></svg>',
  );
  await settings.getByRole('button', { name: 'Use this', exact: true }).click();
  await expect(settings.getByRole('status')).toContainText('left out');
  await settings.getByRole('button', { name: 'Done', exact: true }).click();

  // Two paths where the cylinder was; the same box; the same name.
  await expect.poll(() => node.locator('path').count()).toBe(2);
  expect(await node.locator('ellipse, rect, image, script').count()).toBe(0);
  expect(builtIn).not.toBe(2);
  expect(await box()).toEqual(before);
  await expect(node).toHaveText(name);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: boolean }).__pwned)).toBeUndefined();
  expect(JSON.stringify(await documentStyle(page))).not.toMatch(/script|onload|https?:|image/);
});

test('a shape saved as my default is how the next one of its type starts', async ({ page }) => {
  await newCanvas(page, 'Defaults');
  await create(page, 'Service', { x: 300, y: 300 });
  await page.keyboard.press('Escape');
  const nodes = () =>
    page.evaluate(async () => {
      // oxlint-disable-next-line typescript/no-explicit-any
      const { useEditorStore } = (await import(/* @vite-ignore */ '/src/store/editorStore.ts' as string)) as any;
      return useEditorStore.getState().document.nodes.map((node: { accent?: string; serviceKind?: string }) => [node.accent ?? null, node.serviceKind ?? null]);
    });
  // Made the way the inspector makes it: a blue gateway.
  await page.evaluate(async () => {
    // oxlint-disable-next-line typescript/no-explicit-any
    const { useEditorStore } = (await import(/* @vite-ignore */ '/src/store/editorStore.ts' as string)) as any;
    const state = useEditorStore.getState();
    state.updateNodeById(state.document.nodes[0].id, { accent: 'blue', serviceKind: 'gateway' }, 'Recolour');
  });

  await page.locator('.react-flow__node').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Save as my default Service' }).click();
  await expect(page.getByText('New Service shapes will start like this one.')).toBeVisible();

  await create(page, 'Service', { x: 620, y: 300 });
  await page.keyboard.press('Escape');
  expect(await nodes()).toEqual([
    ['blue', 'gateway'],
    ['blue', 'gateway'],
  ]);

  // And the way back, from the same menu.
  await page.locator('.react-flow__node').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Reset my default Service' }).click();
  await create(page, 'Service', { x: 460, y: 480 });
  await page.keyboard.press('Escape');
  expect((await nodes())[2]).toEqual([null, 'generic']);
});

test('a style pack is loaded from the gallery on request, added, and draws the open diagram', async ({ page }) => {
  await serveStarterGallery(page, { enabled: false, current: true });
  await newCanvas(page, 'Packs');
  await create(page, 'Data Store', { x: 420, y: 320 });
  await page.keyboard.press('Escape');
  const node = page.locator('.react-flow__node').first();
  const box = () => node.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return [Math.round(rect.width), Math.round(rect.height)];
  });
  const before = await box();
  const name = (await node.textContent()) ?? '';
  const drawing = () => node.locator('path').evaluateAll((paths) => paths.map((path) => path.getAttribute('d')).join(' '));
  const builtIn = await drawing();

  // Nothing is read from the gallery until it is asked for.
  const settings = await openAppearance(page);
  await expect(settings.locator('.dc-prefs-pack')).toHaveCount(0);
  await settings.getByRole('button', { name: 'Load style packs', exact: true }).click();
  const pack = settings.locator('.dc-prefs-pack', { hasText: 'High seas' });
  await expect(pack.locator('.dc-style-preview svg')).toBeVisible();
  expect(await settings.locator('.dc-prefs-pack').count()).toBeGreaterThanOrEqual(7);

  // Added, it is a style of the person's own and the one in use; the diagram was drawn in the style
  // in use, so it goes along.
  await pack.getByRole('button', { name: 'Add High seas to my styles', exact: true }).click();
  await expect(pack.getByRole('button', { name: 'High seas is in your styles', exact: true })).toBeDisabled();
  await expect(settings.getByRole('group', { name: 'My style' }).getByRole('radio', { name: /^High seas/ })).toBeChecked();
  await expect.poll(async () => (await documentStyle(page))?.name).toBe('High seas');
  await settings.getByRole('button', { name: 'Done', exact: true }).click();

  // The barrel where the cylinder was: the same box, the same name, the pack's own canvas.
  await expect.poll(drawing).not.toBe(builtIn);
  expect(await node.locator('path').count()).toBeGreaterThan(0);
  expect(await box()).toEqual(before);
  await expect(node).toHaveText(name);
  const style = await documentStyle(page);
  expect(style.assets.length).toBeGreaterThan(0);
  expect(JSON.stringify(style)).not.toMatch(/script|https?:|<svg/);
});
