import { expect, test, type Page } from '@playwright/test';
import { armTool, cameraAtRest, newCanvas } from './canvas';
import { frames, nestedScene, pullFromHandle } from './nested';

/**
 * A press whose release this page never sees: let go over another window or the browser's own
 * chrome, or swallowed on the way. React Flow goes on waiting for the button to come up, so the
 * gesture stayed open until the next click anywhere, the keyboard held off all the while. The first
 * mouse move with no button down now ends it, with nothing changed. A resize has the same ways out as
 * a drag, Escape and the window losing focus among them.
 */

async function open(page: Page) {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await page.setInputFiles('input[type="file"]', {
    name: 'nested.draftcanvas', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(nestedScene(3))),
  });
  await page.waitForSelector('.dc-editor');
  await expect(page.locator('.dc-node')).toHaveCount(12);
  await frames(page, 3);
}

/** The pointer moving with no button down, as it does once a release has gone missing. */
const moveWithNoButton = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([clientX, clientY]) => {
      const move = { view: window, bubbles: true, cancelable: true, clientX, clientY, buttons: 0 };
      const under = document.elementFromPoint(clientX!, clientY!) ?? document.body;
      under.dispatchEvent(new PointerEvent('pointermove', { ...move, pointerType: 'mouse', pointerId: 1, isPrimary: true }));
      under.dispatchEvent(new MouseEvent('mousemove', move));
    },
    [x, y] as const,
  );

const state = (page: Page) =>
  page.evaluate(async () => {
    const [{ useEditorStore }, { useUiStore }] = await Promise.all([import('/src/store/editorStore.ts'), import('/src/store/uiStore.ts')]);
    const editor = useEditorStore.getState();
    const node = (editor.document.nodes as { id: string; x: number; y: number; width: number; height: number }[]).find((candidate) => candidate.id === 'o2')!;
    return {
      at: `${node.x},${node.y} ${node.width}x${node.height}`,
      connectors: editor.document.edges.length as number,
      undo: editor.history.past.length as number,
      held: useUiStore.getState().interactionActive as boolean,
      dragging: document.querySelectorAll('.react-flow__node.dragging').length,
      connecting: document.querySelector('[data-connecting], [data-connect-from], [data-connect-over]') !== null,
    };
  });

test('a shape drag whose release never arrives is given up at the next move, and nothing is left held', async ({ page }) => {
  await open(page);
  const before = await state(page);
  const box = (await page.locator('.react-flow__node[data-id="o2"]').boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 40, { steps: 4 });
  await page.mouse.move(from.x + 120, from.y + 90, { steps: 4 });
  expect((await state(page)).held).toBe(true);

  await moveWithNoButton(page, from.x + 140, from.y + 100);
  await frames(page, 2);
  // Back where it was, no undo step, and no gesture still open: the keyboard answers again.
  expect(await state(page)).toEqual(before);
  await page.mouse.up();
  await frames(page, 2);
  expect(await state(page)).toEqual(before);

  // And the shape still drags.
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 80, from.y + 60, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).at).not.toBe(before.at);
  expect((await state(page)).held).toBe(false);
});

for (const [way, giveUp] of [
  ['is given up on Escape', async (page: Page) => page.keyboard.press('Escape')],
  ['is given up when the window loses focus', async (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('blur')))],
  ['is given up at the next move when its release never arrives', async (page: Page, at: { x: number; y: number }) => moveWithNoButton(page, at.x, at.y)],
] as const) {
  test(`a resize ${way}, and one that is let go is written where the pointer left it`, async ({ page }) => {
    await open(page);
    const shape = page.locator('.react-flow__node[data-id="o2"]');
    await shape.click();
    await frames(page, 2);
    const before = await state(page);
    const drawn = (await shape.boundingBox())!;
    const box = (await page.locator('.dc-resize-handle.bottom.right').boundingBox())!;
    const grip = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.mouse.move(grip.x + 60, grip.y + 40, { steps: 4 });
    expect((await state(page)).held).toBe(true);
    expect((await shape.boundingBox())!.width).toBeGreaterThan(drawn.width + 40);

    await giveUp(page, { x: grip.x + 90, y: grip.y + 60 });
    // A release that never came is supplied, so the keyboard answers at once. The other two wait for
    // the real one: the button is still down, and React Flow goes on sending frames.
    expect((await state(page)).held).toBe(!way.includes('never arrives'));
    await page.mouse.move(grip.x + 120, grip.y + 80, { steps: 3 });
    await frames(page, 2);
    expect(await shape.boundingBox()).toEqual(drawn);
    await page.mouse.up();
    await frames(page, 2);
    expect(await state(page)).toEqual(before);

    // The release comes in the same breath as the last moves, before any of them is drawn. At half
    // zoom, 80 by 50 on screen is 160 by 100 on the canvas.
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.evaluate(
      ([x, y]) => {
        for (let step = 1; step <= 10; step += 1) {
          window.dispatchEvent(new MouseEvent('mousemove', { view: window, bubbles: true, cancelable: true, clientX: x! + step * 8, clientY: y! + step * 5, buttons: 1, altKey: true }));
        }
        window.dispatchEvent(new MouseEvent('mouseup', { view: window, bubbles: true, cancelable: true, clientX: x! + 80, clientY: y! + 50 }));
      },
      [grip.x, grip.y] as const,
    );
    await page.mouse.up();
    await expect.poll(async () => (await state(page)).undo).toBe(before.undo + 1);
    const [width, height] = (await state(page)).at.split(' ')[1]!.split('x').map(Number);
    expect(width).toBeGreaterThan(170 + 150);
    expect(height).toBeGreaterThan(64 + 90);
  });
}

// Was: the menu opened over the shape in hand, and letting that button go wrote the shape where it was.
for (const gesture of ['drag', 'resize'] as const) {
  test(`another button pressed during a ${gesture} gives it up, with no menu`, async ({ page }) => {
    await open(page);
    const shape = page.locator('.react-flow__node[data-id="o2"]');
    await shape.click();
    await frames(page, 2);
    const before = await state(page);
    const box = (await (gesture === 'drag' ? shape : page.locator('.dc-resize-handle.bottom.right')).boundingBox())!;
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 70, from.y + 50, { steps: 5 });
    expect((await state(page)).held).toBe(true);
    await page.mouse.down({ button: 'right' });
    await page.mouse.up({ button: 'right' });
    await page.mouse.move(from.x + 90, from.y + 70, { steps: 3 });
    await page.mouse.up();
    await frames(page, 2);
    await expect(page.locator('.dc-context-menu')).toHaveCount(0);
    expect(await state(page)).toEqual(before);
    // And the menu is there again for the next press that asks for it.
    const now = (await shape.boundingBox())!;
    await page.mouse.click(now.x + now.width / 2, now.y + now.height / 2, { button: 'right' });
    await expect(page.locator('.dc-context-menu')).toHaveCount(1);
  });
}

// Was: a sketch went on following a mouse with no button down, and the keyboard answered all the while.
for (const [way, giveUp] of [
  ['its release never arrives', (page: Page, x: number, y: number) => moveWithNoButton(page, x, y)],
  ['the window loses focus', (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('blur')))],
] as const) {
  test(`a sketch being dragged is given up when ${way}`, async ({ page }) => {
    await newCanvas(page, 'Sketch in hand');
    const pane = (await page.locator('.react-flow__pane').boundingBox())!;
    const at = (x: number, y: number) => [pane.x + x, pane.y + y] as const;
    await page.keyboard.press('p');
    await page.mouse.move(...at(300, 300));
    await page.mouse.down();
    await page.mouse.move(...at(480, 300), { steps: 12 });
    await page.mouse.up();
    await page.keyboard.press('Escape');
    const ink = () => page.evaluate(async () => {
      const [{ useEditorStore }, { useUiStore }] = await Promise.all([import('/src/store/editorStore.ts'), import('/src/store/uiStore.ts')]);
      const stroke = useEditorStore.getState().document.ink?.[0];
      return { at: `${stroke?.x},${stroke?.y}`, held: useUiStore.getState().interactionActive, drawn: document.querySelector('g[data-ink-id]')?.getAttribute('transform') };
    });
    const before = await ink();
    await page.mouse.move(...at(390, 300));
    await page.mouse.down();
    await page.mouse.move(...at(430, 380), { steps: 5 });
    expect((await ink()).held).toBe(true);
    expect((await ink()).drawn).not.toBe(before.drawn);
    await giveUp(page, ...at(440, 400));
    await frames(page, 2);
    expect(await ink()).toEqual(before);
    await page.mouse.move(...at(460, 420), { steps: 2 });
    await page.mouse.up();
    await frames(page, 2);
    expect(await ink()).toEqual(before);
  });
}

// Was: the menu opened over the drawing, the shape was made all the same, and the two took each other's keys.
test('another button, or the window losing focus, gives up a shape being drawn or carried', async ({ page }) => {
  await newCanvas(page, 'Given up part way');
  const drawn = page.locator('.dc-being-drawn');
  const menu = page.locator('.dc-context-menu');
  const shapes = page.locator('.react-flow__node');
  const pane = (await page.locator('.react-flow__pane').boundingBox())!;
  const from = { x: pane.x + 300, y: pane.y + 260 };
  const draw = async () => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 220, from.y + 140, { steps: 6 });
    await expect(drawn).toHaveCount(1);
  };
  const secondButton = async () => {
    await page.mouse.down({ button: 'right' });
    await page.mouse.up({ button: 'right' });
  };
  const service = page.getByRole('toolbar', { name: 'Create' }).getByRole('button', { name: 'Service', exact: true });

  await armTool(page, 'Service');
  for (const giveUp of [secondButton, () => page.evaluate(() => void window.dispatchEvent(new Event('blur')))]) {
    await draw();
    await giveUp();
    await expect(drawn).toHaveCount(0);
    await page.mouse.up();
    await frames(page, 2);
    expect(await shapes.count()).toBe(0);
    await expect(menu).toHaveCount(0);
    // The drawing is what is given up; the tool is still in hand for another try.
    await expect(service).toHaveAttribute('aria-pressed', 'true');
  }

  await page.keyboard.press('Escape');
  await service.hover();
  await page.mouse.down();
  await page.mouse.move(from.x, from.y, { steps: 8 });
  await expect(drawn).toHaveCount(1);
  await secondButton();
  await expect(drawn).toHaveCount(0);
  await page.mouse.up();
  await frames(page, 2);
  expect(await shapes.count()).toBe(0);
  await expect(menu).toHaveCount(0);

  // And one drawn and let go is made, with the next right-click a menu again.
  await armTool(page, 'Service');
  await draw();
  await page.mouse.up();
  await expect(shapes).toHaveCount(1);
  await page.keyboard.press('Escape');
  await cameraAtRest(page);
  await page.mouse.click(from.x + 20, from.y + 20, { button: 'right' });
  await expect(menu).toHaveCount(1);
});

test('a connector being drawn whose release never arrives is dropped at the next move, and connects nothing', async ({ page }) => {
  await open(page);
  const before = await state(page);
  expect(await pullFromHandle(page, 'o2')).toEqual({ outcome: 'started' });
  const target = (await page.locator('.react-flow__node[data-id="o3"]').boundingBox())!;
  const over = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
  await page.mouse.move(over.x, over.y, { steps: 6 });
  expect((await state(page)).connecting).toBe(true);

  // Over a shape that would have taken the connector, had anyone let go there.
  await moveWithNoButton(page, over.x + 4, over.y + 2);
  await frames(page, 2);
  expect(await state(page)).toEqual(before);
  await page.mouse.up();
  await frames(page, 2);
  expect(await state(page)).toEqual(before);

  // And a connector can be drawn straight after.
  expect(await pullFromHandle(page, 'o2')).toEqual({ outcome: 'started' });
  await page.mouse.move(over.x, over.y, { steps: 6 });
  await frames(page, 1);
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).connectors).toBe(before.connectors + 1);
});

// Was: Backspace deleted the shape the line was being drawn from, a letter put down another one, a
// right-click opened two menus, and letting go over the toolbar offered a shape to put under it.
test('with a connector in hand the keys wait, and another button, or letting go off the canvas or on its own shape, draws nothing', async ({ page }) => {
  await open(page);
  const before = await state(page);
  const shapes = await page.locator('.dc-node').count();
  const own = (await page.locator('.react-flow__node[data-id="o2"]').boundingBox())!;
  const toolbar = (await page.getByRole('toolbar', { name: 'Create' }).boundingBox())!;
  const middle = (box: { x: number; y: number; width: number; height: number }) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  // Bare canvas well inside the window: held near its edge, the canvas pans, and on a slow machine the
  // shape was no longer where the line was let go.
  const aside = { x: own.x + 100, y: own.y - 40 };
  const pull = async (to: { x: number; y: number }) => {
    expect(await pullFromHandle(page, 'o2')).toEqual({ outcome: 'started' });
    await page.mouse.move(to.x, to.y, { steps: 6 });
    expect((await state(page)).connecting).toBe(true);
  };
  const nothingDrawn = async () => {
    await page.mouse.up();
    await frames(page, 2);
    expect(await state(page)).toEqual(before);
    await expect(page.locator('.dc-node')).toHaveCount(shapes);
    await expect(page.locator('.dc-context-menu, .dc-quick-connect')).toHaveCount(0);
  };

  await pull(aside);
  for (const key of ['Backspace', 'Delete', 's']) await page.keyboard.press(key);
  await page.mouse.move(middle(own).x, middle(own).y, { steps: 6 });
  await nothingDrawn();

  await pull(aside);
  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'right' });
  await nothingDrawn();

  await pull(middle(toolbar));
  await nothingDrawn();
});

// Was: only the canvas claimed it, so over a control the browser zoomed the whole page (Firefox and
// Chrome on Linux and Windows), and every place worked out from the pointer was off.
test('the wheel with Control held never zooms the page from the controls over the canvas', async ({ page }) => {
  await open(page);
  await page.locator('.react-flow__node[data-id="s1a"]').click();
  await page.evaluate(() => {
    const said: boolean[] = [];
    Object.assign(window, { __claimed: said });
    window.addEventListener('wheel', (event) => said.push(event.defaultPrevented), { passive: true });
  });
  for (const [index, selector] of ['.dc-element-inspector', '.dc-toolbar', '.dc-title-input'].entries()) {
    const box = (await page.locator(selector).first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    await expect.poll(() => page.evaluate(() => (window as unknown as { __claimed: boolean[] }).__claimed), selector).toEqual(Array(index + 1).fill(true));
  }
});
