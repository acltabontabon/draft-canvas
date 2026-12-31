import { expect, test, type Locator, type Page } from '@playwright/test';
import { cameraAtRest, create, newCanvas, nextFrames } from './canvas';

/**
 * The canvas's own pointers (`src/styles/cursors.css`). A browser test cannot see the pointer on
 * screen, so these hold what decides it: the computed `cursor` on the things a mouse is over.
 */

const cursorOf = (target: Locator, pseudo?: string) => target.evaluate((el, p) => getComputedStyle(el, p ?? undefined).cursor, pseudo);

async function twoServices(page: Page) {
  await newCanvas(page, 'Pointers');
  await create(page, 'Service', { x: 320, y: 320 });
  await create(page, 'Service', { x: 720, y: 320 });
  await page.keyboard.press('Escape');
}

test.describe('pointers on the canvas', () => {
  test('the canvas wears its own and everything else keeps the system pointer', async ({ page }) => {
    await twoServices(page);
    const pane = page.locator('.react-flow__pane');

    // React Flow puts the pane's cursor on a `::before` that covers it: both must agree, or the
    // one a mouse actually meets is the library's.
    for (const cursor of [await cursorOf(pane), await cursorOf(pane, '::before')]) {
      expect(cursor).toContain('url(');
      expect(cursor).toMatch(/, default$/);
    }
    const shape = await cursorOf(page.locator('.react-flow__node').first());
    expect(shape).toContain('url(');
    expect(shape).toMatch(/, pointer$/);

    expect(await cursorOf(page.getByRole('toolbar', { name: 'Create' }).getByRole('button', { name: 'Service', exact: true }))).not.toContain('url(');
    expect(await cursorOf(page.getByLabel('Diagram title'))).not.toContain('url(');
  });

  test('a connector being drawn is marked on the canvas and unmarked when it ends', async ({ page }) => {
    await twoServices(page);
    // A third shape the pointer never crosses: it is told nothing of the drag.
    await create(page, 'Service', { x: 520, y: 600 });
    await page.keyboard.press('Escape');
    const canvas = page.locator('.dc-canvas');
    const source = page.locator('.dc-node').first();
    const target = page.locator('.dc-node').nth(1);
    const bystander = page.locator('.react-flow__node').nth(2);
    const resting = await cursorOf(bystander);

    await page.mouse.move(1, 1);
    await source.hover();
    const grip = source.locator('.dc-handle').nth(1);
    await expect(grip).toBeVisible();
    const handle = (await grip.boundingBox())!;
    const box = (await target.boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
    await nextFrames(page);

    await expect(canvas).toHaveAttribute('data-connecting', '');
    await expect(page.locator('.react-flow__node[data-connect-from]')).toHaveCount(1);
    const travelling = await cursorOf(page.locator('.react-flow__pane'), '::before');
    const landing = await cursorOf(target);
    expect(travelling).toMatch(/, crosshair$/);
    expect(landing).toMatch(/, crosshair$/);
    // Over a shape that could take the connector the pointer says so; over the one it left it
    // stays what it was over open canvas.
    expect(landing).not.toBe(travelling);
    expect(await cursorOf(source)).toBe(travelling);
    // Only what the pointer is over is marked, and only it is restyled: a mark on the canvas with
    // rules beneath it restyled every shape, handle and connector at each end of the drag.
    await expect(page.locator('[data-connect-over]')).toHaveCount(1);
    await expect(page.locator('.react-flow__node').nth(1)).toHaveAttribute('data-connect-over', '');
    expect(await cursorOf(bystander)).toBe(resting);

    // Back over open canvas nothing is under the pointer, and the ring is the pane's own.
    await page.mouse.move(box.x + box.width / 2, box.y - 120, { steps: 4 });
    await nextFrames(page);
    await expect(page.locator('[data-connect-over]')).toHaveCount(0);
    expect(await cursorOf(page.locator('.react-flow__pane'), '::before')).toBe(travelling);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
    await expect(page.locator('[data-connect-over]')).toHaveCount(1);

    await page.mouse.up();
    await expect(canvas).not.toHaveAttribute('data-connecting');
    await expect(page.locator('[data-connecting]')).toHaveCount(0);
    await expect(page.locator('[data-connect-from]')).toHaveCount(0);
    await expect(page.locator('[data-connect-over]')).toHaveCount(0);
    expect(await cursorOf(page.locator('.react-flow__pane'), '::before')).not.toBe(travelling);
  });

  /** The pointer a mouse meets at a place on screen, the pane's own `::before` included. */
  const cursorAt = (page: Page, x: number, y: number) =>
    page.evaluate(([px, py]) => {
      const under = document.elementFromPoint(px!, py!)!;
      return getComputedStyle(under, under.classList.contains('react-flow__pane') ? '::before' : undefined).cursor;
    }, [x, y] as const);

  // Was: the pointer belonged to the grip alone, so it went the moment the shape stopped following
  // the mouse: at its smallest, at its largest, pulled onto a line, or over a panel.
  for (const [grip, keyword, dx, dy] of [
    ['bottom.right', 'nwse-resize', -260, -200],
    ['top.right', 'nesw-resize', -260, 200],
    ['right', 'ew-resize', -260, 0],
    ['bottom', 'ns-resize', 0, -200],
  ] as const) {
    test(`a resize by the ${grip} keeps its pointer where the shape has stopped following`, async ({ page }) => {
      await twoServices(page);
      await page.locator('.react-flow__node').first().click();
      const control = page.locator(`.react-flow__resize-control.${grip}`).first();
      const at = (await control.boundingBox())!;
      // Clear of the dot in the middle of a side.
      const from = { x: at.x + at.width * (grip === 'bottom' ? 0.37 : 0.5), y: at.y + at.height * (grip === 'right' ? 0.37 : 0.5) };
      const own = await cursorOf(control);
      expect(own).toMatch(new RegExp(`, ${keyword}$`));
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + dx / 4, from.y + dy / 4, { steps: 4 });
      await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
      await nextFrames(page);
      expect(await cursorAt(page, from.x + dx, from.y + dy)).toBe(own);
      // Over the toolbar too, which must not light up or offer a hand for what is not being pressed.
      const tool = (await page.getByRole('toolbar', { name: 'Create' }).boundingBox())!;
      await page.mouse.move(tool.x + tool.width / 2, tool.y + tool.height / 2, { steps: 4 });
      expect(await cursorAt(page, tool.x + tool.width / 2, tool.y + tool.height / 2)).toBe(own);
      await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
      await page.mouse.up();
      await nextFrames(page);
      expect(await cursorAt(page, from.x + dx, from.y + dy)).not.toBe(own);
      await expect(page.locator('.dc-gesture-cursor')).toHaveCount(0);
    });
  }

  /** Along one side of a shape, a pixel outside its line: the keyword a mouse meets at each pixel. */
  const alongSide = (page: Page, id: string, side: 'left' | 'right' | 'top' | 'bottom') =>
    page.evaluate(([id, side]) => {
      const box = document.querySelector(`.react-flow__node[data-id="${id}"]`)!.getBoundingClientRect();
      const upright = side === 'left' || side === 'right';
      const met: { x: number; y: number; keyword: string }[] = [];
      for (let p = 1; p < (upright ? box.height : box.width); p += 1) {
        const x = Math.round(side === 'left' ? box.left - 1 : side === 'right' ? box.right + 1 : box.left + p);
        const y = Math.round(side === 'top' ? box.top - 1 : side === 'bottom' ? box.bottom + 1 : box.top + p);
        met.push({ x, y, keyword: getComputedStyle(document.elementFromPoint(x, y)!).cursor.split(',').pop()!.trim() });
      }
      return met;
    }, [id, side] as const);

  async function drawn(page: Page, shapes: Record<string, unknown>[], selected: string) {
    await newCanvas(page, 'Sides');
    await page.evaluate(async ({ shapes, selected }) => {
      const { createNode } = await import('/src/document/factory.ts');
      const { useEditorStore } = await import('/src/store/editorStore.ts');
      const editor = useEditorStore.getState();
      editor.setDocument({ ...editor.document, nodes: shapes.map((shape) => createNode(shape as Parameters<typeof createNode>[0])) });
      useEditorStore.getState().setSelection({ nodes: [selected], edges: [] });
    }, { shapes, selected });
    await cameraAtRest(page);
    await expect(page.locator(`.react-flow__node[data-id="${selected}"] .dc-resize-handle.bottom.right`)).toBeVisible();
  }

  const sizeOf = (page: Page, id: string) =>
    page.evaluate(async (id) => {
      const { useEditorStore } = await import('/src/store/editorStore.ts');
      const { width, height } = useEditorStore.getState().document.nodes.find((node: { id: string }) => node.id === id)!;
      return { width, height, connectors: useEditorStore.getState().document.edges.length };
    }, id);

  // Was: seen at half its size, the dots' targets met and the whole side of a Service offered an arrow.
  test('a side of a selected shape offers the resize between its dots, however far out', async ({ page }) => {
    // Something far enough off that the whole diagram is only seen from about half its size.
    await drawn(page, [
      { id: 'far', type: 'service', x: 900, y: 300, text: 'Orders' },
      { id: 'west', type: 'service', x: 0, y: 0, text: 'Stock' },
      { id: 'east', type: 'service', x: 2000, y: 700, text: 'Billing' },
    ], 'far');
    await page.keyboard.press('Shift+Digit1');
    await cameraAtRest(page);
    const zoom = await page.locator('.react-flow__viewport').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
    expect(zoom).toBeGreaterThan(0.4);
    expect(zoom).toBeLessThan(0.6);
    for (const [side, keyword] of [['left', 'ew-resize'], ['right', 'ew-resize'], ['top', 'ns-resize'], ['bottom', 'ns-resize']] as const) {
      const met = await alongSide(page, 'far', side);
      const middle = met.slice(Math.floor(met.length / 4), Math.ceil((met.length * 3) / 4));
      expect(middle.filter((at) => at.keyword === keyword).length, `${side}, between the outer dots`).toBeGreaterThanOrEqual(4);
      expect(middle.filter((at) => at.keyword === 'crosshair').length, `${side}: the dots still draw`).toBeGreaterThanOrEqual(4);
    }
    // And the pointer tells the truth: a pull from there makes it wider, and draws nothing.
    const met = await alongSide(page, 'far', 'right');
    const from = met.slice(Math.floor(met.length / 4)).find((at, i, rest) => at.keyword === 'ew-resize' && rest[i + 1]?.keyword === 'ew-resize')!;
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y, { steps: 8 });
    await nextFrames(page);
    await page.mouse.up();
    await expect.poll(async () => (await sizeOf(page, 'far')).width).toBeGreaterThan(220);
    expect(await sizeOf(page, 'far')).toMatchObject({ height: 68, connectors: 0 });
  });

  // Was: its grips were drawn beneath the other boundary, and the pointer over them was that one's.
  test('a selected boundary can be resized where another one lies over its edge', async ({ page }) => {
    await drawn(page, [
      { id: 'under', type: 'group', x: 60, y: 60, width: 300, height: 220, text: 'Zone' },
      { id: 'over', type: 'group', x: 260, y: 20, width: 300, height: 320, z: 3, text: 'Region' },
    ], 'under');
    const met = await alongSide(page, 'under', 'right');
    expect(met.filter((at) => at.keyword === 'ew-resize').length).toBeGreaterThan(met.length * 0.7);
    const from = met[Math.floor(met.length * 0.375)]!;
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.keyboard.down('Alt');
    await page.mouse.move(from.x + 50, from.y, { steps: 8 });
    await nextFrames(page);
    await page.mouse.up();
    await page.keyboard.up('Alt');
    await expect.poll(async () => (await sizeOf(page, 'under')).width).toBeGreaterThan(330);
    expect((await sizeOf(page, 'over')).width).toBe(300);
    // Let go of, it is behind the other again.
    await page.keyboard.press('Escape');
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
    const heights = await page.locator('.react-flow__node').evaluateAll((all) => Object.fromEntries(all.map((el) => [(el as HTMLElement).dataset.id, Number((el as HTMLElement).style.zIndex)])));
    expect(heights.under).toBeLessThan(heights.over!);
  });

  test('a resize started where a connector meets the side wears the resize pointer, not the connector’s', async ({ page }) => {
    await twoServices(page);
    await page.locator('.react-flow__node').first().click();
    const side = page.locator('.react-flow__resize-control.right.dc-resize-line').first();
    const own = await cursorOf(side);
    const at = (await side.boundingBox())!;
    const from = { x: at.x + at.width / 2, y: at.y + at.height * 0.37 };
    await page.mouse.move(from.x, from.y);
    await nextFrames(page);
    // As the canvas marks a side whose connector a click would take (`setHover` in `Canvas.tsx`).
    await side.evaluate((el) => el.setAttribute('data-edge-hover', ''));
    expect(await cursorOf(side)).not.toBe(own);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y, { steps: 5 });
    await nextFrames(page);
    expect(await cursorAt(page, from.x + 60, from.y)).toBe(own);
    await page.mouse.up();
  });

  test('a resize given up lets go of the pointer, and a press on a grip never takes it', async ({ page }) => {
    await twoServices(page);
    await page.locator('.react-flow__node').first().click();
    const at = (await page.locator('.dc-resize-handle.bottom.right').first().boundingBox())!;
    const from = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
    const held = page.locator('.dc-gesture-cursor');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    // Only once it moves: a cover under a plain press would take the click and the double click.
    await expect(held).toHaveCount(0);
    await page.mouse.move(from.x + 40, from.y + 30, { steps: 3 });
    await expect(held).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(held).toHaveCount(0);
    await page.mouse.move(from.x + 60, from.y + 40, { steps: 3 });
    await expect(held).toHaveCount(0);
    await page.mouse.up();
  });

  test('asked for the system pointer, the canvas shows it', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('draft-canvas.pointer', 'system'));
    await twoServices(page);

    await expect(page.locator('html')).toHaveAttribute('data-pointer', 'system');
    const pane = page.locator('.react-flow__pane');
    expect(await cursorOf(pane)).toBe('default');
    expect(await cursorOf(pane, '::before')).toBe('default');
    expect(await cursorOf(page.locator('.react-flow__node').first())).toBe('grab');
  });

  test.describe('on a display at twice the density', () => {
    test.use({ deviceScaleFactor: 2 });

    test('takes the picture drawn for it where the browser can choose one', async ({ page }) => {
      await twoServices(page);
      const chooses = await page.evaluate(() => CSS.supports('cursor', "-webkit-image-set(url('x.png') 2x) 0 0, auto"));
      const cursor = await cursorOf(page.locator('.react-flow__pane'), '::before');
      expect(cursor).toMatch(/, default$/);
      // Either way the drawing made for any density is in the list.
      expect(cursor).toContain('data:image/svg+xml');
      if (chooses) expect(cursor).toContain('image-set(');
    });
  });
});
